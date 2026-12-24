//! Writers for all formats that hold triangles, and what the CAD kernel needs
//! to write the others. Everything is written in millimetres with Z up unless
//! the format demands something else.

pub mod facets;
mod formats;
#[cfg(test)]
mod tests;

use crate::model::{Document, Part};
use anyhow::{bail, ensure, Result};
use glam::{DAffine3, DVec3};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

pub type Rgba = [u8; 4];
/// For uncoloured faces beside coloured ones
const GREY: Rgba = [176, 184, 192, 255];

/// What the user sees: chosen colours and visible parts.
#[derive(Deserialize, Default)]
pub struct Options {
    /// File extension without dot
    pub format: String,
    /// Visible parts
    pub nodes: Vec<u32>,
    /// `#rrggbb` by node; covers the colours of the file
    #[serde(default)]
    pub paint: HashMap<u32, String>,
    /// `#rrggbb` by node and face; covers `paint`
    #[serde(default)]
    pub faces: HashMap<u32, HashMap<u32, String>>,
    /// Parts cut along areas coloured on their own, by node
    #[serde(default)]
    pub cuts: HashMap<u32, Cut>,
    /// ISO 8601, for formats that demand a date
    #[serde(default)]
    pub date: String,
}

/// Triangles that replace some of a part's, so that areas inside faces can have
/// colours; made by `split` in `web/src/viewer/lasso.ts`.
#[derive(Deserialize, Default)]
pub struct Cut {
    pub skip: Vec<u32>,
    /// New vertices behind those of the part, relative to its origin
    pub points: Vec<f64>,
    pub normals: Vec<f64>,
    /// Three vertices and the face; areas count on after the faces
    pub tris: Vec<[u32; 4]>,
    pub colors: Vec<String>,
}

/// One part at its place.
pub struct Item {
    pub node: u32,
    pub name: String,
    pub part: usize,
    pub world: DAffine3,
    pub color: Option<Rgba>,
    /// Colour of every face, empty if they all have `color`
    pub faces: Vec<Option<Rgba>>,
}

fn hex(s: &str) -> Option<Rgba> {
    let v = u32::from_str_radix(s.strip_prefix('#').filter(|h| h.len() == 6)?, 16).ok()?;
    Some([(v >> 16) as u8, (v >> 8) as u8, v as u8, 255])
}

/// The visible parts with the colours shown on screen.
pub fn items(doc: &Document, o: &Options) -> Result<Vec<Item>> {
    let nodes = &doc.scene.nodes;
    let mut out = Vec::new();
    for &node in &o.nodes {
        let (part, p, world) = doc.part_of(node)?;
        let painted = o.paint.get(&node).and_then(|s| hex(s));
        let inherited = std::iter::successors(Some(node), |&n| nodes[n as usize].parent)
            .find_map(|n| nodes[n as usize].color)
            .map(|c| c.map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8));
        let color = painted.or(inherited);
        let own = o.faces.get(&node);
        let mut faces: Vec<Option<Rgba>> = (0..p.face_count())
            .map(|f| {
                if let Some(c) = own.and_then(|m| hex(m.get(&(f as u32))?)) {
                    return Some(c);
                }
                let file = p.face_colors.get(f * 4..f * 4 + 4).filter(|c| c[3] > 0 && painted.is_none());
                file.map(|c| [c[0], c[1], c[2], c[3]]).or(color)
            })
            .collect();
        if let Some(cut) = o.cuts.get(&node) {
            faces.extend(cut.colors.iter().map(|c| hex(c)));
        }
        let mut color = color;
        if let Some(&first) = faces.first() {
            if faces.iter().all(|c| *c == first) {
                color = first;
                faces.clear();
            }
        }
        out.push(Item { node, name: nodes[node as usize].name.clone(), part, world: *world, color, faces });
    }
    ensure!(!out.is_empty(), "Es ist kein Bauteil sichtbar, das gespeichert werden kann");
    Ok(out)
}

/// Closed triangle mesh: faces share the vertices along their edges.
#[derive(Default)]
pub struct Body {
    pub points: Vec<DVec3>,
    pub tris: Vec<[u32; 3]>,
    /// Face of every triangle
    pub face: Vec<u32>,
    /// Vertices and normals as displayed, separate for every face
    pub raw: Vec<DVec3>,
    pub normals: Vec<DVec3>,
    pub corners: Vec<[u32; 3]>,
}

impl Body {
    pub fn new(part: &Part, world: &DAffine3) -> Self {
        Self::with(part, world, None)
    }

    pub fn with(part: &Part, world: &DAffine3, cut: Option<&Cut>) -> Self {
        let n = part.positions.len() as u32 / 3;
        let turn = world.matrix3.inverse().transpose();
        let mirrored = world.matrix3.determinant() < 0.0;
        let mut raw: Vec<DVec3> = (0..n).map(|i| world.transform_point3(part.point(i))).collect();
        let mut normals: Vec<DVec3> = (0..n).map(|i| (turn * part.normal(i)).normalize_or(DVec3::Z)).collect();
        if let Some(cut) = cut {
            raw.extend(cut.points.chunks_exact(3).map(|p| world.transform_point3(part.origin + DVec3::from_slice(p))));
            normals.extend(cut.normals.chunks_exact(3).map(|p| (turn * DVec3::from_slice(p)).normalize_or(DVec3::Z)));
        }
        let skip: HashSet<usize> = cut.iter().flat_map(|c| &c.skip).map(|t| *t as usize).collect();
        let (points, map) = weld(&raw);
        let mut b = Self { points, raw, normals, ..Default::default() };
        let mut add = |mut c: [u32; 3], face: u32| {
            if mirrored {
                c.swap(1, 2);
            }
            let v = c.map(|i| map[i as usize]);
            if v[0] != v[1] && v[1] != v[2] && v[2] != v[0] {
                b.tris.push(v);
                b.face.push(face);
                b.corners.push(c);
            }
        };
        for (f, w) in part.face_start.windows(2).enumerate() {
            for t in w[0] as usize..w[1] as usize {
                if !skip.contains(&t) {
                    add([0, 1, 2].map(|k| part.indices[t * 3 + k]), f as u32);
                }
            }
        }
        for t in cut.iter().flat_map(|c| &c.tris) {
            add([t[0], t[1], t[2]], t[3]);
        }
        b
    }

    /// Vertices that carry one colour each, and the triangles using them.
    fn colored(&self, item: &Item) -> (Vec<(DVec3, Option<Rgba>)>, Vec<[u32; 3]>) {
        if item.faces.is_empty() {
            return (self.points.iter().map(|p| (*p, item.color)).collect(), self.tris.clone());
        }
        let mut ids: HashMap<(u32, Option<Rgba>), u32> = HashMap::new();
        let mut points = Vec::new();
        let tris = self.tris.iter().zip(&self.face).map(|(t, &f)| {
            let c = item.at(f);
            t.map(|i| {
                *ids.entry((i, c)).or_insert_with(|| {
                    points.push((self.points[i as usize], c));
                    points.len() as u32 - 1
                })
            })
        });
        let tris = tris.collect();
        (points, tris)
    }
}

impl Item {
    /// Colour of a face; among coloured ones every face has one.
    pub fn at(&self, face: u32) -> Option<Rgba> {
        match self.faces.get(face as usize) {
            Some(c) => c.or(Some(GREY)),
            None => self.color,
        }
    }

    /// Triangles by colour
    fn groups(&self, b: &Body) -> Vec<(Option<Rgba>, Vec<usize>)> {
        let mut out: Vec<(Option<Rgba>, Vec<usize>)> = Vec::new();
        let mut at: HashMap<Option<Rgba>, usize> = HashMap::new();
        for (t, &f) in b.face.iter().enumerate() {
            let c = self.at(f);
            let k = *at.entry(c).or_insert_with(|| {
                out.push((c, vec![]));
                out.len() - 1
            });
            out[k].1.push(t);
        }
        out
    }
}

/// Joins points closer than a millionth of the size.
fn weld(raw: &[DVec3]) -> (Vec<DVec3>, Vec<u32>) {
    let (lo, hi) = raw.iter().fold((DVec3::INFINITY, DVec3::NEG_INFINITY), |(a, b), p| (a.min(*p), b.max(*p)));
    let tol = ((hi - lo).length() * 1e-6).max(1e-9);
    let cell = tol * 4.0;
    let mut grid: HashMap<[i64; 3], Vec<u32>> = HashMap::with_capacity(raw.len());
    let mut points: Vec<DVec3> = Vec::new();
    let map = raw
        .iter()
        .map(|p| {
            let q = (*p - lo) / cell;
            let base = q.floor();
            let key = base.to_array().map(|v| v as i64);
            // Neighbouring cells matter only near their border.
            let near = (q - base).to_array().map(|f| if f < 0.25 { -1 } else if f > 0.75 { 1 } else { 0 });
            for m in 0..8 {
                if (0..3).any(|k| m >> k & 1 == 1 && near[k] == 0) {
                    continue;
                }
                let k = [0, 1, 2].map(|k| key[k] + if m >> k & 1 == 1 { near[k] } else { 0 });
                if let Some(&i) = grid.get(&k).and_then(|l| l.iter().find(|&&i| points[i as usize].distance(*p) <= tol)) {
                    return i;
                }
            }
            let i = points.len() as u32;
            points.push(*p);
            grid.entry(key).or_default().push(i);
            i
        })
        .collect();
    (points, map)
}

/// Writes one of the triangle formats.
pub fn write(doc: &Document, o: &Options) -> Result<Vec<u8>> {
    let items = items(doc, o)?;
    let bodies: Vec<(Item, Body)> = items
        .into_iter()
        .map(|i| {
            let b = Body::with(&doc.parts[i.part], &i.world, o.cuts.get(&i.node));
            (i, b)
        })
        .filter(|(_, b)| !b.tris.is_empty())
        .collect();
    ensure!(!bodies.is_empty(), "Das Modell enthält keine Flächen");
    let list = &bodies;
    Ok(match o.format.as_str() {
        "stl" => formats::stl(list),
        "obj" => formats::obj(list).into_bytes(),
        "3mf" => formats::threemf(list)?,
        "amf" => formats::amf(list).into_bytes(),
        "ply" => formats::ply(list),
        "off" => formats::off(list).into_bytes(),
        "glb" => formats::glb(list, doc.scene.name.rsplit_once('.').map_or(&doc.scene.name, |n| n.0))?,
        "dae" => formats::dae(list, &o.date).into_bytes(),
        "3ds" => formats::tds(list)?,
        "wrl" => formats::vrml(list).into_bytes(),
        f => bail!("In das Format .{f} kann nicht gespeichert werden"),
    })
}
