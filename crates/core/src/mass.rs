//! Area, volume and centre of mass of triangle meshes.

use crate::model::Part;
use glam::DVec3;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Properties in part coordinates; masses follow from the density.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MassProps {
    pub volume: f64,
    pub area: f64,
    pub centroid: DVec3,
    /// Inertia matrix about the centroid for density 1, row-major.
    pub inertia: [f64; 9],
    /// Whether the body is watertight, i.e. the volume is meaningful.
    pub closed: bool,
    pub exact: bool,
}

pub fn mesh_props(part: &Part) -> MassProps {
    let o = part.origin;
    let (mut area, mut vol) = (0.0, 0.0);
    let (mut ca, mut cv) = (DVec3::ZERO, DVec3::ZERO);
    // Second moments ∫xx, ∫yy, ∫zz, ∫xy, ∫yz, ∫zx.
    let mut m = [0.0f64; 6];
    for t in 0..part.triangle_count() {
        let [a, b, c] = part.triangle(t).map(|p| p - o);
        let n = (b - a).cross(c - a);
        let s = n.length() * 0.5;
        area += s;
        ca += (a + b + c) * (s / 3.0);
        let v = a.dot(b.cross(c)) / 6.0;
        vol += v;
        cv += (a + b + c) * (v / 4.0);
        let q = a + b + c;
        let f = |i: usize, j: usize| v / 20.0 * (a[i] * a[j] + b[i] * b[j] + c[i] * c[j] + q[i] * q[j]);
        for (k, (i, j)) in [(0, 0), (1, 1), (2, 2), (0, 1), (1, 2), (2, 0)].into_iter().enumerate() {
            m[k] += f(i, j);
        }
    }
    let closed = is_closed(part);
    let mut r = MassProps { area, closed, ..Default::default() };
    if vol < 0.0 {
        vol = -vol;
        cv = -cv;
        m = m.map(|x| -x);
    }
    if closed && vol > 0.0 {
        let c = cv / vol;
        r.volume = vol;
        r.centroid = c + o;
        let (xx, yy, zz) = (m[0] - vol * c.x * c.x, m[1] - vol * c.y * c.y, m[2] - vol * c.z * c.z);
        let (xy, yz, zx) = (m[3] - vol * c.x * c.y, m[4] - vol * c.y * c.z, m[5] - vol * c.z * c.x);
        r.inertia = [yy + zz, -xy, -zx, -xy, xx + zz, -yz, -zx, -yz, xx + yy];
    } else if area > 0.0 {
        r.centroid = ca / area + o;
    }
    r
}

/// Every welded edge must be used once in each direction.
pub fn is_closed(part: &Part) -> bool {
    if part.indices.is_empty() {
        return false;
    }
    let (min, max) = part.bounds();
    let cell = (max - min).length().max(1e-9) * 1e-6;
    let mut ids: HashMap<[i64; 3], u32> = HashMap::new();
    let weld: Vec<u32> = part
        .positions
        .chunks_exact(3)
        .map(|p| {
            let key = [0, 1, 2].map(|k| (p[k] as f64 / cell).round() as i64);
            let next = ids.len() as u32;
            *ids.entry(key).or_insert(next)
        })
        .collect();
    let mut edges: HashMap<(u32, u32), i32> = HashMap::with_capacity(part.indices.len());
    for t in part.indices.chunks_exact(3) {
        let v = [0, 1, 2].map(|k| weld[t[k] as usize]);
        if v[0] == v[1] || v[1] == v[2] || v[2] == v[0] {
            continue;
        }
        for k in 0..3 {
            let (a, b) = (v[k], v[(k + 1) % 3]);
            *edges.entry((a.min(b), a.max(b))).or_default() += if a < b { 1 } else { -1 };
        }
    }
    !edges.is_empty() && edges.values().all(|&n| n == 0)
}
