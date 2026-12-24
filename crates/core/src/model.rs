//! Scene graph and tessellated parts, plus their on-disk cache format.

use crate::container::{Reader, Writer};
use crate::entity::Entity;
use anyhow::{ensure, Context, Result};
use glam::{DAffine3, DMat3, DVec3};
use serde::{Deserialize, Serialize};

pub const CACHE_VERSION: u32 = 5;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Node {
    pub parent: Option<u32>,
    pub name: String,
    /// Index into the part list; `None` for assemblies.
    pub part: Option<u32>,
    /// Row-major 3x4 matrix, local → parent.
    pub transform: [f64; 12],
    /// sRGB + alpha.
    pub color: Option<[f32; 4]>,
}

pub fn affine(m: &[f64; 12]) -> DAffine3 {
    DAffine3 {
        matrix3: DMat3::from_cols(
            DVec3::new(m[0], m[4], m[8]),
            DVec3::new(m[1], m[5], m[9]),
            DVec3::new(m[2], m[6], m[10]),
        ),
        translation: DVec3::new(m[3], m[7], m[11]),
    }
}

pub fn rows(a: &DAffine3) -> [f64; 12] {
    let (x, y, z, t) = (a.matrix3.x_axis, a.matrix3.y_axis, a.matrix3.z_axis, a.translation);
    [x.x, y.x, z.x, t.x, x.y, y.y, z.y, t.y, x.z, y.z, z.z, t.z]
}

/// Contents of `scene.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SceneFile {
    pub version: u32,
    pub name: String,
    pub format: String,
    /// True when parts carry exact B-rep geometry in `shapes.bin`.
    pub exact: bool,
    pub nodes: Vec<Node>,
    pub parts: Vec<PartInfo>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PartInfo {
    pub faces: u32,
    pub edges: u32,
    pub triangles: u32,
    /// Bounds in part coordinates.
    pub min: DVec3,
    pub max: DVec3,
    /// Byte range inside `shapes.bin`.
    pub brep: Option<(u64, u64)>,
}

/// Tessellated part. Positions are stored relative to `origin` so that single
/// precision is sufficient even far away from the coordinate origin.
#[derive(Debug, Clone, Default)]
pub struct Part {
    pub origin: DVec3,
    pub positions: Vec<f32>,
    pub normals: Vec<i16>,
    pub indices: Vec<u32>,
    pub face_start: Vec<u32>,
    /// RGBA per face, empty if no face has a colour; alpha 0 = inherit.
    pub face_colors: Vec<u8>,
    pub edge_points: Vec<f32>,
    pub edge_start: Vec<u32>,
    pub face_edge_start: Vec<u32>,
    pub face_edges: Vec<u32>,
    pub vertices: Vec<f32>,
    /// Fitted primitives; only filled for mesh formats.
    pub mesh_faces: Vec<Entity>,
    pub mesh_edges: Vec<Entity>,
}

/// Double precision input for [`Part::build`].
#[derive(Default)]
pub struct RawPart {
    pub positions: Vec<f64>,
    pub normals: Vec<f32>,
    pub indices: Vec<u32>,
    pub face_start: Vec<u32>,
    pub face_colors: Vec<f32>,
    pub edge_points: Vec<f64>,
    pub edge_start: Vec<u32>,
    pub face_edge_start: Vec<u32>,
    pub face_edges: Vec<u32>,
    pub vertices: Vec<f64>,
    pub mesh_faces: Vec<Entity>,
    pub mesh_edges: Vec<Entity>,
}

impl Part {
    pub fn build(raw: RawPart) -> Self {
        let mut min = DVec3::INFINITY;
        let mut max = DVec3::NEG_INFINITY;
        for p in raw.positions.chunks_exact(3).chain(raw.edge_points.chunks_exact(3)) {
            let p = DVec3::new(p[0], p[1], p[2]);
            min = min.min(p);
            max = max.max(p);
        }
        let origin = if min.is_finite() && max.is_finite() { (min + max) * 0.5 } else { DVec3::ZERO };
        let rel = |v: &[f64]| -> Vec<f32> {
            v.iter().enumerate().map(|(i, x)| (x - origin[i % 3]) as f32).collect()
        };
        let mut normals = Vec::with_capacity(raw.normals.len() / 3 * 4);
        for n in raw.normals.chunks_exact(3) {
            normals.extend(n.iter().map(|v| (v.clamp(-1.0, 1.0) * 32767.0).round() as i16));
            normals.push(0);
        }
        let face_colors = if raw.face_colors.chunks_exact(4).any(|c| c[3] >= 0.0) {
            raw.face_colors
                .chunks_exact(4)
                .flat_map(|c| {
                    if c[3] < 0.0 {
                        [0; 4]
                    } else {
                        let b = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
                        // alpha 0 is reserved for "inherit"
                        [b(c[0]), b(c[1]), b(c[2]), b(c[3]).max(1)]
                    }
                })
                .collect()
        } else {
            Vec::new()
        };
        Self {
            origin,
            positions: rel(&raw.positions),
            normals,
            indices: raw.indices,
            face_start: raw.face_start,
            face_colors,
            edge_points: rel(&raw.edge_points),
            edge_start: raw.edge_start,
            face_edge_start: raw.face_edge_start,
            face_edges: raw.face_edges,
            vertices: rel(&raw.vertices),
            mesh_faces: raw.mesh_faces,
            mesh_edges: raw.mesh_edges,
        }
    }

    pub fn point(&self, i: u32) -> DVec3 {
        let i = i as usize * 3;
        let p = &self.positions[i..i + 3];
        self.origin + DVec3::new(p[0] as f64, p[1] as f64, p[2] as f64)
    }

    pub fn normal(&self, i: u32) -> DVec3 {
        let i = i as usize * 4;
        let n = &self.normals[i..i + 3];
        DVec3::new(n[0] as f64, n[1] as f64, n[2] as f64).normalize_or_zero()
    }

    pub fn triangle_count(&self) -> usize {
        self.indices.len() / 3
    }

    pub fn triangle(&self, t: usize) -> [DVec3; 3] {
        [0, 1, 2].map(|k| self.point(self.indices[t * 3 + k]))
    }

    pub fn face_count(&self) -> usize {
        self.face_start.len().saturating_sub(1)
    }

    pub fn edge_polyline(&self, e: usize) -> Vec<DVec3> {
        let (Some(&a), Some(&b)) = (self.edge_start.get(e), self.edge_start.get(e + 1)) else { return Vec::new() };
        self.edge_points[a as usize * 3..b as usize * 3]
            .chunks_exact(3)
            .map(|p| self.origin + DVec3::new(p[0] as f64, p[1] as f64, p[2] as f64))
            .collect()
    }

    pub fn bounds(&self) -> (DVec3, DVec3) {
        let mut min = DVec3::INFINITY;
        let mut max = DVec3::NEG_INFINITY;
        for p in self.positions.chunks_exact(3).chain(self.edge_points.chunks_exact(3)) {
            let p = DVec3::new(p[0] as f64, p[1] as f64, p[2] as f64);
            min = min.min(p);
            max = max.max(p);
        }
        if min.x > max.x {
            return (self.origin, self.origin);
        }
        (min + self.origin, max + self.origin)
    }

    fn bytes(&self) -> usize {
        self.positions.len() * 4 + self.normals.len() * 2 + self.indices.len() * 4 + self.edge_points.len() * 4
    }
}

/// Serialises all parts into one container that is also sent to the browser.
pub fn write_parts(parts: &[Part]) -> Vec<u8> {
    let mut w = Writer::default();
    let mut table = Vec::<u32>::with_capacity(parts.len() * COLS + COLS);
    let mut at = [0usize; COLS];
    for p in parts {
        table.extend(at.iter().map(|v| *v as u32));
        for (a, n) in at.iter_mut().zip(lengths(p)) {
            *a += n;
        }
    }
    table.extend(at.iter().map(|v| *v as u32));
    w.add("table", &table);
    w.add("origins", &parts.iter().flat_map(|p| p.origin.to_array()).collect::<Vec<f64>>());
    macro_rules! blob {
        ($($f:ident),*) => {$( w.add(stringify!($f), &parts.iter().flat_map(|p| p.$f.iter().copied()).collect::<Vec<_>>()); )*};
    }
    blob!(positions, normals, indices, face_start, face_colors, edge_points, edge_start, face_edge_start, face_edges, vertices);
    w.finish(serde_json::json!({"parts": parts.len(), "columns": COLUMN_NAMES}))
}

const COLS: usize = 10;
/// Element offsets per part, in this column order.
const COLUMN_NAMES: [&str; COLS] = [
    "positions", "normals", "indices", "face_start", "face_colors", "edge_points", "edge_start", "face_edge_start",
    "face_edges", "vertices",
];

fn lengths(p: &Part) -> [usize; COLS] {
    [
        p.positions.len(),
        p.normals.len(),
        p.indices.len(),
        p.face_start.len(),
        p.face_colors.len(),
        p.edge_points.len(),
        p.edge_start.len(),
        p.face_edge_start.len(),
        p.face_edges.len(),
        p.vertices.len(),
    ]
}

pub fn read_parts(bytes: &[u8]) -> Result<Vec<Part>> {
    let r = Reader::new(bytes)?;
    let n = r.meta["parts"].as_u64().context("Teileanzahl fehlt")? as usize;
    let table = r.get::<u32>("table")?;
    let origins = r.get::<f64>("origins")?;
    ensure!(table.len() == (n + 1) * COLS && origins.len() == n * 3, "Cache ist beschädigt");
    let mut parts: Vec<Part> = (0..n)
        .map(|i| Part { origin: DVec3::from_slice(&origins[i * 3..]), ..Default::default() })
        .collect();
    macro_rules! blob {
        ($($col:literal $f:ident),*) => {$(
            let all = r.get(stringify!($f))?;
            for (i, p) in parts.iter_mut().enumerate() {
                let (a, b) = (table[i * COLS + $col] as usize, table[(i + 1) * COLS + $col] as usize);
                p.$f = all.get(a..b).context("Cache ist beschädigt")?.to_vec();
            }
        )*};
    }
    blob!(0 positions, 1 normals, 2 indices, 3 face_start, 4 face_colors, 5 edge_points, 6 edge_start,
          7 face_edge_start, 8 face_edges, 9 vertices);
    Ok(parts)
}

/// Fully loaded document.
pub struct Document {
    pub id: String,
    pub scene: SceneFile,
    pub parts: Vec<Part>,
    pub world: Vec<DAffine3>,
}

impl Document {
    pub fn new(id: String, scene: SceneFile, parts: Vec<Part>) -> Result<Self> {
        ensure!(scene.parts.len() == parts.len(), "Cache ist beschädigt");
        let world = Self::world(&scene)?;
        Ok(Self { id, scene, parts, world })
    }

    /// The same parts in other places.
    pub fn place(&mut self, scene: SceneFile) -> Result<()> {
        ensure!(scene.parts.len() == self.parts.len() && scene.nodes.len() == self.scene.nodes.len(), "Ungültiger Aufruf");
        self.world = Self::world(&scene)?;
        self.scene = scene;
        Ok(())
    }

    fn world(scene: &SceneFile) -> Result<Vec<DAffine3>> {
        let mut world: Vec<DAffine3> = Vec::with_capacity(scene.nodes.len());
        for (i, n) in scene.nodes.iter().enumerate() {
            let local = affine(&n.transform);
            world.push(match n.parent {
                Some(p) => *world.get(p as usize).filter(|_| (p as usize) < i).context("Ungültiger Baugruppenbaum")? * local,
                None => local,
            });
            ensure!(n.part.map_or(true, |p| (p as usize) < scene.parts.len()), "Ungültige Bauteilreferenz");
        }
        Ok(world)
    }

    pub fn part_of(&self, node: u32) -> Result<(usize, &Part, &DAffine3)> {
        let n = self.scene.nodes.get(node as usize).context("Bauteil existiert nicht")?;
        let part = n.part.context("Das Element ist eine Baugruppe")? as usize;
        Ok((part, &self.parts[part], &self.world[node as usize]))
    }

    pub fn memory(&self) -> usize {
        self.parts.iter().map(Part::bytes).sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parts_round_trip_keeps_precision_far_from_origin() {
        let raw = RawPart {
            positions: vec![1e6, 0., 0., 1e6 + 1.001, 0., 0., 1e6, 1., 0.],
            normals: vec![0., 0., 1., 0., 0., 1., 0., 0., 1.],
            indices: vec![0, 1, 2],
            face_start: vec![0, 1],
            face_colors: vec![1., 0., 0., 1.],
            ..Default::default()
        };
        let bytes = write_parts(&[Part::build(raw), Part::default()]);
        let parts = read_parts(&bytes).unwrap();
        assert_eq!(parts.len(), 2);
        assert!((parts[0].point(1).x - (1e6 + 1.001)).abs() < 1e-6);
        assert_eq!(parts[0].face_colors, [255, 0, 0, 255]);
        assert_eq!(parts[0].normal(0), DVec3::Z);
    }

    #[test]
    fn affine_rows_round_trip() {
        let m = [0., -1., 0., 5., 1., 0., 0., 6., 0., 0., 1., 7.];
        assert_eq!(rows(&affine(&m)), m);
        assert_eq!(affine(&m).transform_point3(DVec3::X), DVec3::new(5., 7., 7.));
    }
}
