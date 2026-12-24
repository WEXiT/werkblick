//! Measurement requests: exact answers from the CAD kernel for B-rep parts,
//! fitted or tessellated ones for meshes.

pub mod protocol;

use protocol::{Kernel, Placed, Reply, Request, ShapeRef};
use anyhow::{bail, ensure, Context, Result};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use werkblick_core::bvh::{self, Aabb, Bvh};
use werkblick_core::container::Writer;
use werkblick_core::entity::{self, relate, Entity, Geometry, Relation, Span};
use werkblick_core::mass::{mesh_props, MassProps};
use werkblick_core::model::{read_parts, rows};
use werkblick_core::section::{cut, Plane};
use werkblick_core::{obb, thickness, DAffine3, DMat3, DVec3, Document, SceneFile};

const QUICK: Duration = Duration::from_secs(20);
const LONG: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Face,
    Edge,
    Vertex,
    Point,
}

/// Something the user picked.
#[derive(Debug, Clone, Deserialize)]
pub struct Pick {
    pub doc: String,
    pub node: u32,
    pub kind: Kind,
    #[serde(default)]
    pub index: u32,
    /// World position of the click.
    pub point: DVec3,
    #[serde(default)]
    pub normal: Option<DVec3>,
    /// Edge or face a free point was picked on.
    #[serde(default)]
    pub on: Option<On>,
    /// The point lies on exact geometry; set by the server only.
    #[serde(skip)]
    snapped: bool,
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct On {
    pub kind: Kind,
    pub index: u32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NodeRef {
    pub doc: String,
    pub node: u32,
}

/// Access to opened documents.
pub trait Library: Send + Sync {
    fn load(&self, id: &str) -> Result<Arc<Loaded>>;
}

pub struct Loaded {
    pub doc: Document,
    /// Location of the exact geometry, passed on to the kernel.
    dir: String,
    bvhs: Vec<OnceLock<Bvh>>,
}

impl Loaded {
    /// From the cached form; `fitted` is only read for meshes.
    pub fn new(id: &str, scene: SceneFile, mesh: &[u8], fitted: impl FnOnce() -> Result<Vec<u8>>, dir: String) -> Result<Self> {
        let mut parts = read_parts(mesh)?;
        if !scene.exact {
            werkblick_core::assemble::restore(&mut parts, &fitted()?)?;
        }
        let bvhs = parts.iter().map(|_| OnceLock::new()).collect();
        Ok(Self { doc: Document::new(id.to_owned(), scene, parts)?, dir, bvhs })
    }

    pub fn bvh(&self, part: usize) -> &Bvh {
        self.bvhs[part].get_or_init(|| {
            let p = &self.doc.parts[part];
            Bvh::new((0..p.triangle_count()).map(|t| p.triangle(t)))
        })
    }

    fn shape(&self, part: usize) -> Option<ShapeRef> {
        let (offset, len) = self.doc.scene.parts[part].brep?;
        Some(ShapeRef { dir: self.dir.clone(), offset, len })
    }
}

pub struct Measurer {
    pub store: Arc<dyn Library>,
    pub kernel: Box<dyn Kernel>,
}

struct Target {
    doc: Arc<Loaded>,
    part: usize,
    world: DAffine3,
}

#[derive(Serialize)]
pub struct Pair {
    pub a: Entity,
    pub b: Entity,
    pub relation: Relation,
    /// Shortest distance between the picked elements.
    pub minimum: Option<Span>,
    pub exact: bool,
}

#[derive(Serialize)]
pub struct Wall {
    pub thickness: Option<Span>,
    pub clearance: Option<Span>,
    pub exact: bool,
}

fn vertices(targets: &[Target]) -> Vec<DVec3> {
    targets
        .par_iter()
        .flat_map_iter(|t| {
            let p = &t.doc.doc.parts[t.part];
            (0..p.positions.len() as u32 / 3).map(move |i| t.world.transform_point3(p.point(i)))
        })
        .collect()
}

/// Coordinate system the user has defined: origin and perpendicular unit axes
#[derive(Deserialize)]
pub struct Frame {
    origin: DVec3,
    axes: [DVec3; 3],
}
impl Frame {
    fn inverse(&self) -> DAffine3 {
        let [x, y, z] = self.axes;
        DAffine3::from_cols(x, y, z, self.origin).inverse()
    }
}
#[derive(Deserialize)]
pub struct Selection {
    pub nodes: Vec<NodeRef>,
    pub frame: Option<Frame>,
}

impl Measurer {
    fn target(&self, doc: &str, node: u32) -> Result<Target> {
        let l = self.store.load(doc)?;
        let (part, _, world) = l.doc.part_of(node)?;
        let world = *world;
        Ok(Target { doc: l, part, world })
    }

    /// Moves a free point from the tessellation onto the exact edge or face.
    fn resolve(&self, p: &Pick) -> Result<Pick> {
        let mut out = p.clone();
        let Some(on) = p.on.filter(|on| p.kind == Kind::Point && matches!(on.kind, Kind::Face | Kind::Edge)) else {
            return Ok(out);
        };
        let host = Pick { kind: on.kind, index: on.index, on: None, ..p.clone() };
        if let Some(s) = self.exact_distance(p, &host)? {
            (out.point, out.snapped) = (s.b, true);
        }
        Ok(out)
    }

    pub fn entity(&self, p: &Pick) -> Result<Entity> {
        self.resolved_entity(&self.resolve(p)?)
    }

    fn resolved_entity(&self, p: &Pick) -> Result<Entity> {
        let t = self.target(&p.doc, p.node)?;
        if p.kind == Kind::Point {
            return Ok(Entity::at_point(p.point, p.snapped));
        }
        let local = match t.doc.shape(t.part) {
            Some(shape) => {
                let kind = match p.kind {
                    Kind::Face => protocol::KIND_FACE,
                    Kind::Edge => protocol::KIND_EDGE,
                    _ => protocol::KIND_VERTEX,
                };
                match self.kernel.call(&Request::Entity { shape, kind, index: p.index }, QUICK)? {
                    Reply::Entity(e) => e,
                    _ => bail!("Unexpected answer from the CAD kernel"),
                }
            }
            None => {
                let part = &t.doc.doc.parts[t.part];
                let i = p.index as usize;
                match p.kind {
                    Kind::Face => part.mesh_faces.get(i).cloned(),
                    Kind::Edge => part.mesh_edges.get(i).cloned(),
                    _ => part.vertices.get(i * 3..i * 3 + 3).map(|v| Entity {
                        geometry: Geometry::Vertex,
                        ..Entity::at_point(part.origin + DVec3::new(v[0] as f64, v[1] as f64, v[2] as f64), false)
                    }),
                }
                .context("The geometry element does not exist")?
            }
        };
        Ok(local.transformed(&t.world))
    }

    pub fn pair(&self, a: &Pick, b: &Pick) -> Result<Pair> {
        let (a, b) = (&self.resolve(a)?, &self.resolve(b)?);
        let (ea, eb) = (self.resolved_entity(a)?, self.resolved_entity(b)?);
        let relation = relate(&ea, &eb);
        let point = |k: Kind| matches!(k, Kind::Point | Kind::Vertex);
        let (minimum, exact) = if point(a.kind) && point(b.kind) {
            (Some(Span::new(ea.point, eb.point)), ea.exact && eb.exact)
        } else {
            match self.exact_distance(a, b)? {
                Some(s) => (Some(s), ea.exact && eb.exact),
                None => {
                    let d = bvh::mesh_distance(&self.triangles(a)?, &self.triangles(b)?);
                    (d.map(|(value, a, b)| Span { value, a, b }), false)
                }
            }
        };
        Ok(Pair { a: ea, b: eb, relation, minimum, exact })
    }

    /// `None` if one side has no exact geometry or the kernel gives up.
    fn exact_distance(&self, a: &Pick, b: &Pick) -> Result<Option<Span>> {
        let (ta, tb) = (self.target(&a.doc, a.node)?, self.target(&b.doc, b.node)?);
        let place = |p: &Pick, t: &Target, other: &Target| {
            let (kind, world) = match p.kind {
                Kind::Face => (protocol::KIND_FACE, t.world),
                Kind::Edge => (protocol::KIND_EDGE, t.world),
                Kind::Vertex => (protocol::KIND_VERTEX, t.world),
                Kind::Point => (protocol::KIND_POINT, DAffine3::from_translation(p.point)),
            };
            // A free point needs no geometry of its own.
            let shape = t.doc.shape(t.part).or_else(|| (p.kind == Kind::Point).then(|| other.doc.shape(other.part))?)?;
            Some(Placed { shape, kind, index: p.index, world: rows(&world) })
        };
        let (Some(pa), Some(pb)) = (place(a, &ta, &tb), place(b, &tb, &ta)) else { return Ok(None) };
        Ok(match self.kernel.call(&Request::Distance { a: pa, b: pb }, QUICK) {
            Ok(Reply::Distance(value, a, b)) => Some(Span { value, a: a.into(), b: b.into() }),
            _ => None,
        })
    }

    fn triangles(&self, p: &Pick) -> Result<Vec<[DVec3; 3]>> {
        let t = self.target(&p.doc, p.node)?;
        let part = &t.doc.doc.parts[t.part];
        let w = |q: DVec3| t.world.transform_point3(q);
        let i = p.index as usize;
        Ok(match p.kind {
            Kind::Point => vec![[p.point; 3]],
            Kind::Vertex => vec![[self.entity(p)?.point; 3]],
            Kind::Edge => part.edge_polyline(i).windows(2).map(|s| [w(s[0]), w(s[1]), w(s[1])]).collect(),
            Kind::Face => {
                ensure!(i < part.face_count(), "The geometry element does not exist");
                (part.face_start[i]..part.face_start[i + 1]).map(|k| part.triangle(k as usize).map(w)).collect()
            }
        })
    }

    /// Three points: enclosed angle at the second one and circumscribed circle.
    pub fn three_points(&self, p: &[Pick]) -> Result<Value> {
        ensure!(p.len() == 3, "Exactly three points are needed");
        let e: Vec<Entity> = p.iter().map(|p| self.entity(p)).collect::<Result<_>>()?;
        let q: Vec<DVec3> = e.iter().map(|e| e.point).collect();
        let circle = entity::circle_through(q[0], q[1], q[2])
            .map(|(center, radius, axis)| json!({"center": center, "radius": radius, "axis": axis}));
        Ok(json!({
            "points": q,
            "angle": entity::three_point_angle(q[0], q[1], q[2]),
            "circle": circle,
            "exact": e.iter().all(|e| e.exact),
        }))
    }

    /// Wall thickness below and free space above a surface point.
    pub fn wall(&self, p: &Pick, visible: &[NodeRef]) -> Result<Wall> {
        ensure!(p.kind == Kind::Face, "Please choose a spot on a face");
        let t = self.target(&p.doc, p.node)?;
        let e = self.entity(p)?;
        let picked = p.normal.unwrap_or(DVec3::ZERO);
        let radial = |v: DVec3| if v.dot(picked) < 0.0 { -v } else { v }; // towards the outside
        // Use the analytic normal and foot point where the surface has one.
        let (n, at) = match (e.geometry, e.direction, e.radius) {
            (Geometry::Plane, Some(d), _) => (d, p.point - d * (p.point - e.point).dot(d)),
            (Geometry::Cylinder, Some(d), Some(r)) => {
                let foot = e.point + d * (p.point - e.point).dot(d);
                let v = (p.point - foot).normalize_or_zero();
                (radial(v), foot + v * r)
            }
            (Geometry::Sphere, _, Some(r)) => {
                let v = (p.point - e.point).normalize_or_zero();
                (radial(v), e.point + v * r)
            }
            _ => (picked.normalize_or_zero(), p.point),
        };
        ensure!(n != DVec3::ZERO, "There is no unique surface normal at this spot");
        let mut exact = true;
        let thick = {
            let inv = t.world.inverse();
            let (o, d) = (inv.transform_point3(at), inv.transform_vector3(n).normalize());
            thickness::wall(t.doc.bvh(t.part), o, d).map(|s| self.refine(&t, at, -n, s, &mut exact))
        };
        let mut best: Option<(f64, Target)> = None;
        for r in visible {
            let u = self.target(&r.doc, r.node)?;
            let inv = u.world.inverse();
            let b = u.doc.bvh(u.part);
            if let Some(s) = thickness::clearance(b, inv.transform_point3(at), inv.transform_vector3(n).normalize()) {
                // Coincident surfaces of touching parts mean no clearance at all.
                if best.as_ref().is_none_or(|b| s < b.0) {
                    best = Some((s, u));
                }
            }
        }
        let clear = best.map(|(s, u)| self.refine(&u, at, n, s, &mut exact));
        let span = |s: f64, d: DVec3| Span { value: s, a: at, b: at + d * s };
        Ok(Wall { thickness: thick.map(|s| span(s, -n)), clearance: clear.map(|s| span(s, n)), exact })
    }

    /// Replaces a distance found on the tessellation by the exact one.
    fn refine(&self, t: &Target, at: DVec3, dir: DVec3, approx: f64, exact: &mut bool) -> f64 {
        let inv = t.world.inverse();
        let found = t.doc.shape(t.part).and_then(|shape| {
            let origin = inv.transform_point3(at).to_array();
            let direction = inv.transform_vector3(dir).normalize().to_array();
            match self.kernel.call(&Request::Ray { shape, origin, direction }, QUICK) {
                Ok(Reply::Ray(hits)) => hits.into_iter().min_by(|a, b| (a - approx).abs().total_cmp(&(b - approx).abs())),
                _ => None,
            }
        });
        match found.filter(|v| (v - approx).abs() < approx.abs() * 0.05 + 0.1) {
            Some(v) => v,
            None => {
                *exact = false;
                approx
            }
        }
    }

    /// Volume, surface, centre of mass, axis-aligned and minimal box.
    /// With a coordinate system of the user's own, the box follows its axes and is counted from its origin.
    pub fn properties(&self, nodes: &[NodeRef], frame: Option<&Frame>) -> Result<Value> {
        ensure!(!nodes.is_empty(), "No part selected");
        let targets: Vec<Target> = nodes.iter().map(|n| self.target(&n.doc, n.node)).collect::<Result<_>>()?;
        let props = self.mass(&targets)?;
        let (mut volume, mut area, mut moment, mut surface_moment) = (0.0, 0.0, DVec3::ZERO, DVec3::ZERO);
        let (mut closed, mut exact) = (true, true);
        for (t, p) in targets.iter().zip(&props) {
            let s = t.world.matrix3.determinant().abs();
            let c = t.world.transform_point3(p.centroid);
            volume += p.volume * s;
            area += p.area * s.powf(2.0 / 3.0);
            moment += c * p.volume * s;
            surface_moment += c * p.area;
            closed &= p.closed;
            exact &= p.exact;
        }
        let centroid = if volume > 0.0 { moment / volume } else { surface_moment / area.max(1e-300) };

        let points = vertices(&targets);
        let (bounds, exact_box) = self.bounds(&targets, &points, frame.map_or(DAffine3::IDENTITY, Frame::inverse));
        let minimal = obb::minimal_box(&points);
        Ok(json!({
            "parts": targets.len(),
            "volume": closed.then_some(volume),
            "area": area,
            "centroid": centroid,
            "closed": closed,
            "exact": exact,
            "box": {"min": bounds.min, "max": bounds.max, "size": bounds.max - bounds.min, "exact": exact_box},
            "minimalBox": minimal,
        }))
    }

    /// Box along the axes of `view`, and whether it comes from exact geometry.
    fn bounds(&self, targets: &[Target], points: &[DVec3], view: DAffine3) -> (Aabb, bool) {
        let exact = || {
            let mut b = Aabb::EMPTY;
            for t in targets {
                match self.kernel.call(&Request::Bounds { shape: t.doc.shape(t.part)?, world: rows(&(view * t.world)) }, QUICK) {
                    Ok(Reply::Bounds(lo, hi)) => {
                        b.add(lo.into());
                        b.add(hi.into());
                    }
                    _ => return None,
                }
            }
            Some(b)
        };
        if let Some(b) = (targets.len() <= 200).then(exact).flatten() {
            return (b, true);
        }
        let mut b = Aabb::EMPTY;
        points.iter().for_each(|p| b.add(view.transform_point3(*p)));
        (b, false)
    }

    fn mass(&self, targets: &[Target]) -> Result<Vec<MassProps>> {
        let mut unique: BTreeMap<(&str, usize), &Target> = BTreeMap::new();
        for t in targets {
            unique.entry((t.doc.doc.id.as_str(), t.part)).or_insert(t);
        }
        let (solid, mesh): (Vec<_>, Vec<_>) = unique.into_iter().partition(|(_, t)| t.doc.shape(t.part).is_some());
        let mut out: HashMap<(&str, usize), MassProps> =
            mesh.into_par_iter().map(|(k, t)| (k, mesh_props(&t.doc.doc.parts[t.part]))).collect();
        for chunk in solid.chunks(500) {
            let shapes = chunk.iter().filter_map(|(_, t)| t.doc.shape(t.part)).collect();
            match self.kernel.call(&Request::Mass { shapes }, LONG)? {
                Reply::Mass(m) => out.extend(chunk.iter().map(|c| c.0).zip(m)),
                _ => bail!("Unexpected answer from the CAD kernel"),
            }
        }
        Ok(targets.iter().map(|t| out[&(t.doc.doc.id.as_str(), t.part)].clone()).collect())
    }

    /// Filled section caps and contours for all given parts.
    pub fn section(&self, plane: Plane, nodes: &[NodeRef]) -> Result<Vec<u8>> {
        ensure!(plane.normal.length() > 1e-9 && plane.offset.is_finite(), "Invalid section plane");
        let targets: Vec<Target> = nodes.iter().map(|n| self.target(&n.doc, n.node)).collect::<Result<_>>()?;
        let (u, v, n) = plane.frame();
        let o = n * (plane.offset / plane.normal.length());
        let place = |p: &werkblick_core::DVec2| o + DMat3::from_cols(u, v, n) * p.extend(0.0);
        let cuts: Vec<_> = targets.par_iter().map(|t| cut(&t.doc.doc.parts[t.part], &t.world, &plane)).collect();
        let (mut cap, mut idx, mut line, mut starts, mut ranges) = (vec![], vec![], vec![], vec![0u32], vec![]);
        for (k, s) in cuts.iter().enumerate() {
            if s.contours.is_empty() {
                continue;
            }
            let base = cap.len() as u32 / 3;
            let first = idx.len();
            cap.extend(s.cap_points.iter().flat_map(|p| place(p).as_vec3().to_array()));
            idx.extend(s.cap_indices.iter().map(|i| i + base));
            let contour = starts.len() - 1;
            for c in &s.contours {
                line.extend(c.points.iter().chain(c.closed.then(|| &c.points[0])).flat_map(|p| place(p).as_vec3().to_array()));
                starts.push(line.len() as u32 / 3);
            }
            ranges.push(json!({
                "doc": nodes[k].doc, "node": nodes[k].node, "area": s.area,
                "index": [first, idx.len() - first], "contours": [contour, starts.len() - 1 - contour],
            }));
        }
        let mut w = Writer::default();
        w.add::<f32>("cap", &cap);
        w.add::<u32>("indices", &idx);
        w.add::<f32>("lines", &line);
        w.add::<u32>("line_start", &starts);
        Ok(w.finish(json!({"parts": ranges, "area": cuts.iter().map(|c| c.area).sum::<f64>()})))
    }
}
