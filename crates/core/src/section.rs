//! Planar sections of tessellated parts: contours and filled caps.

use crate::model::Part;
use glam::{DAffine3, DVec2, DVec3};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct Plane {
    pub normal: DVec3,
    /// Signed distance from the origin: `normal · p = offset`.
    pub offset: f64,
}

impl Plane {
    pub fn frame(&self) -> (DVec3, DVec3, DVec3) {
        let n = self.normal.normalize_or(DVec3::Z);
        // Keep "up" recognisable for the usual X/Y/Z planes.
        let up = if n.z.abs() > 0.9 { DVec3::Y } else { DVec3::Z };
        let v = (up - n * up.dot(n)).normalize();
        (v.cross(n), v, n)
    }
}

#[derive(Debug, Clone, Default)]
pub struct Section {
    /// Closed (or, for open bodies, open) contours in plane coordinates.
    pub contours: Vec<Contour>,
    /// Triangulated cap, plane coordinates.
    pub cap_points: Vec<DVec2>,
    pub cap_indices: Vec<u32>,
    pub area: f64,
}

#[derive(Debug, Clone)]
pub struct Contour {
    pub points: Vec<DVec2>,
    pub closed: bool,
}

pub fn cut(part: &Part, world: &DAffine3, plane: &Plane) -> Section {
    let (u, v, n) = plane.frame();
    let offset = plane.offset / plane.normal.length().max(1e-300);
    let count = part.positions.len() / 3;
    let pos: Vec<DVec3> = (0..count as u32).map(|i| world.transform_point3(part.point(i))).collect();
    let dist: Vec<f64> = pos.iter().map(|p| p.dot(n) - offset).collect();
    let (lo, hi) = dist.iter().fold((f64::MAX, f64::MIN), |(a, b), &x| (a.min(x), b.max(x)));
    if count == 0 || lo >= 0.0 || hi < 0.0 {
        return Section::default();
    }
    let mut segments: Vec<(DVec2, DVec2)> = Vec::new();
    for t in part.indices.chunks_exact(3) {
        let side = [0, 1, 2].map(|k| dist[t[k] as usize] >= 0.0);
        if side[0] == side[1] && side[1] == side[2] {
            continue;
        }
        let mut hit = [DVec2::ZERO; 2];
        let mut m = 0;
        for k in 0..3 {
            let (a, b) = (t[k] as usize, t[(k + 1) % 3] as usize);
            if dist[a] >= 0.0 && dist[b] < 0.0 || dist[a] < 0.0 && dist[b] >= 0.0 {
                // Always interpolate from the positive side: adjacent
                // triangles then produce bit-identical points.
                let (a, b) = if dist[a] >= 0.0 { (a, b) } else { (b, a) };
                let s = dist[a] / (dist[a] - dist[b]);
                let p = pos[a] + (pos[b] - pos[a]) * s;
                let q = DVec2::new(p.dot(u), p.dot(v));
                // Orientation: material left of the direction of travel.
                hit[if dist[t[k] as usize] >= 0.0 { 0 } else { 1 }] = q;
                m += 1;
            }
        }
        if m == 2 && hit[0] != hit[1] {
            segments.push((hit[0], hit[1]));
        }
    }
    let size = part.bounds().0.distance(part.bounds().1).max(1e-9);
    let contours = link(&segments, size * 1e-5);
    let mut s = Section { contours, ..Default::default() };
    fill(&mut s);
    s
}

/// Connects segments whose end points coincide within `tol`.
fn link(segs: &[(DVec2, DVec2)], tol: f64) -> Vec<Contour> {
    let key = |p: DVec2| ((p.x / tol).floor() as i64, (p.y / tol).floor() as i64);
    let mut grid: HashMap<(i64, i64), Vec<(u32, bool)>> = HashMap::with_capacity(segs.len() * 2);
    for (i, s) in segs.iter().enumerate() {
        grid.entry(key(s.0)).or_default().push((i as u32, false));
        grid.entry(key(s.1)).or_default().push((i as u32, true));
    }
    let mut used = vec![false; segs.len()];
    let nearest = |p: DVec2, used: &[bool]| {
        let (x, y) = key(p);
        let mut best: Option<(f64, u32, bool)> = None;
        for dx in -1..=1 {
            for dy in -1..=1 {
                for &(i, end) in grid.get(&(x + dx, y + dy)).into_iter().flatten() {
                    if used[i as usize] {
                        continue;
                    }
                    let q = if end { segs[i as usize].1 } else { segs[i as usize].0 };
                    // Prefer continuing in the segment's own direction.
                    let d = q.distance(p) + if end { tol * 0.01 } else { 0.0 };
                    if d <= tol && best.is_none_or(|b| d < b.0) {
                        best = Some((d, i, end));
                    }
                }
            }
        }
        best.map(|b| (b.1, b.2))
    };
    let mut out = Vec::new();
    for i in 0..segs.len() {
        if used[i] {
            continue;
        }
        used[i] = true;
        let mut pts = std::collections::VecDeque::from([segs[i].0, segs[i].1]);
        for front in [false, true] {
            loop {
                let (tip, tail) = if front { (pts[0], pts[pts.len() - 1]) } else { (pts[pts.len() - 1], pts[0]) };
                if pts.len() > 3 && tip.distance(tail) <= tol {
                    break;
                }
                let Some((s, end)) = nearest(tip, &used) else { break };
                used[s as usize] = true;
                let q = if end { segs[s as usize].0 } else { segs[s as usize].1 };
                if front { pts.push_front(q) } else { pts.push_back(q) }
            }
        }
        let mut points: Vec<DVec2> = pts.into();
        let closed = points.len() > 3 && points[0].distance(points[points.len() - 1]) <= tol;
        if closed {
            points.pop();
        }
        simplify(&mut points, closed, tol * 0.01);
        if points.len() >= if closed { 3 } else { 2 } {
            out.push(Contour { points, closed });
        }
    }
    out
}

/// Removes points in the middle of straight runs (triangle diagonals).
fn simplify(p: &mut Vec<DVec2>, closed: bool, tol: f64) {
    if p.len() < 4 {
        return;
    }
    let n = p.len();
    let mut out: Vec<DVec2> = Vec::with_capacity(n);
    for i in 0..n {
        if !closed && (i == 0 || i == n - 1) {
            out.push(p[i]);
            continue;
        }
        let a = out.last().copied().unwrap_or(p[(i + n - 1) % n]);
        let b = p[(i + 1) % n];
        let d = b - a;
        let len = d.length();
        let straight = len > 0.0 && (d.perp_dot(p[i] - a) / len).abs() < tol && (p[i] - a).dot(d) >= 0.0;
        if !straight {
            out.push(p[i]);
        }
    }
    *p = out;
}

pub fn signed_area(p: &[DVec2]) -> f64 {
    (0..p.len()).map(|i| p[i].perp_dot(p[(i + 1) % p.len()])).sum::<f64>() * 0.5
}

fn inside(q: DVec2, p: &[DVec2]) -> bool {
    let mut c = false;
    let mut j = p.len() - 1;
    for i in 0..p.len() {
        if (p[i].y > q.y) != (p[j].y > q.y) && q.x < (p[j].x - p[i].x) * (q.y - p[i].y) / (p[j].y - p[i].y) + p[i].x {
            c = !c;
        }
        j = i;
    }
    c
}

fn fill(s: &mut Section) {
    let mut loops: Vec<(f64, &[DVec2])> = s
        .contours
        .iter()
        .filter(|c| c.closed)
        .map(|c| (signed_area(&c.points).abs(), c.points.as_slice()))
        .collect();
    loops.sort_by(|a, b| b.0.total_cmp(&a.0));
    let bounds: Vec<(DVec2, DVec2)> = loops
        .iter()
        .map(|l| l.1.iter().fold((DVec2::INFINITY, DVec2::NEG_INFINITY), |(a, b), p| (a.min(*p), b.max(*p))))
        .collect();
    // Nesting depth decides between material and hole; loops are sorted by
    // area, so the direct parent is the last enclosing one.
    let mut depth = vec![0usize; loops.len()];
    let mut parent = vec![usize::MAX; loops.len()];
    for i in 0..loops.len() {
        // A point slightly off an edge midpoint avoids shared vertices.
        let probe = (loops[i].1[0] + loops[i].1[1]) * 0.5;
        for j in (0..i).rev() {
            let (a, b) = bounds[j];
            if probe.cmpge(a).all() && probe.cmple(b).all() && inside(probe, loops[j].1) {
                parent[i] = j;
                depth[i] = depth[j] + 1;
                break;
            }
        }
    }
    let mut points = Vec::new();
    let mut indices = Vec::new();
    let mut area = 0.0;
    for i in (0..loops.len()).filter(|&i| depth[i] % 2 == 0) {
        let base = points.len() as u32;
        let mut flat: Vec<f64> = Vec::new();
        let mut holes = Vec::new();
        let mut add = |l: &[DVec2]| {
            for p in l {
                flat.extend(p.to_array());
                points.push(*p);
            }
        };
        add(loops[i].1);
        area += loops[i].0;
        let mut n = loops[i].1.len();
        for j in (i + 1..loops.len()).filter(|&j| parent[j] == i) {
            holes.push(n);
            n += loops[j].1.len();
            add(loops[j].1);
            area -= loops[j].0;
        }
        if let Ok(t) = earcutr::earcut(&flat, &holes, 2) {
            indices.extend(t.into_iter().map(|k| base + k as u32));
        }
    }
    s.cap_points = points;
    s.cap_indices = indices;
    s.area = area;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::segment::{build_part, Soup};

    fn part(boxes: &[(DVec3, DVec3, bool)]) -> Part {
        let mut s = Soup::default();
        for &(a, b, hollow) in boxes {
            for mut t in crate::bvh::tests::cuboid(a, b) {
                if hollow {
                    t.swap(1, 2);
                }
                let i = s.positions.len() as u32;
                s.positions.extend(t);
                s.triangles.push([i, i + 1, i + 2]);
            }
        }
        build_part(&s).unwrap()
    }

    #[test]
    fn hollow_box() {
        let p = part(&[(DVec3::ZERO, DVec3::splat(10.), false), (DVec3::splat(2.), DVec3::splat(8.), true)]);
        for n in [DVec3::X, DVec3::Y, -DVec3::Z] {
            let s = cut(&p, &DAffine3::IDENTITY, &Plane { normal: n, offset: 5.0 * n.element_sum() });
            assert_eq!(s.contours.len(), 2);
            assert!(s.contours.iter().all(|c| c.closed && c.points.len() == 4), "{:?}", s.contours);
            assert!((s.area - 64.0).abs() < 1e-4, "{}", s.area);
            let tri: f64 = s
                .cap_indices
                .chunks(3)
                .map(|t| signed_area(&[0, 1, 2].map(|k| s.cap_points[t[k] as usize])).abs())
                .sum();
            assert!((tri - 64.0).abs() < 1e-4);
        }
    }

    #[test]
    fn oblique_cut_and_miss() {
        let p = part(&[(DVec3::ZERO, DVec3::ONE, false)]);
        // Diagonal hexagon through the unit cube: area 3√3/4
        let s = cut(&p, &DAffine3::IDENTITY, &Plane { normal: DVec3::ONE, offset: 1.5 });
        assert_eq!(s.contours[0].points.len(), 6);
        assert!((s.area - 0.75 * 3f64.sqrt()).abs() < 1e-6);
        assert!(cut(&p, &DAffine3::IDENTITY, &Plane { normal: DVec3::X, offset: 3.0 }).contours.is_empty());
        // Plane exactly on a face must not produce garbage.
        let s = cut(&p, &DAffine3::IDENTITY, &Plane { normal: DVec3::X, offset: 0.0 });
        assert!(s.contours.is_empty());
    }
}
