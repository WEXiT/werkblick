//! Minimal enclosing box of a point set.

use glam::{DMat3, DVec2, DVec3};
use rayon::prelude::*;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize)]
pub struct OrientedBox {
    pub center: DVec3,
    /// Orthonormal axes, longest extent first.
    pub axes: [DVec3; 3],
    pub size: [f64; 3],
    pub volume: f64,
}

/// Smallest box having one side flush with a face of the convex hull. For
/// machined parts this is the true minimum; in general it is within a few
/// percent of it.
pub fn minimal_box(points: &[DVec3]) -> Option<OrientedBox> {
    let mut pts = reduce(points);
    if pts.is_empty() {
        return None;
    }
    let centre = pts.iter().copied().sum::<DVec3>() / pts.len() as f64;
    pts.iter_mut().for_each(|p| *p -= centre);
    let mut dirs = vec![DVec3::X, DVec3::Y, DVec3::Z];
    let hull = convex_hull(&pts);
    if let Some((verts, normals)) = &hull {
        let mut seen = HashSet::new();
        for n in normals {
            let n = if n.x < 0.0 || (n.x == 0.0 && (n.y < 0.0 || (n.y == 0.0 && n.z < 0.0))) { -*n } else { *n };
            if seen.insert((n * 2000.0).round().as_i64vec3().to_array()) {
                dirs.push(n);
            }
        }
        pts = verts.clone();
    }
    let rank = |b: &OrientedBox| (b.volume, b.size.iter().sum::<f64>());
    let best = if pts.len() <= 1000 {
        dirs.par_iter().map(|n| box_along(&pts, *n)).min_by(|a, b| rank(a).partial_cmp(&rank(b)).unwrap())?
    } else {
        // Rounded shapes have as many directions as points. A box around a few
        // of the points is never larger than the one around all: only where it
        // is smaller than the best one so far, all points have to be looked at.
        let few = outermost(&pts, 600);
        let mut order: Vec<(f64, DVec3)> = dirs.par_iter().map(|n| (box_along(&few, *n).volume, *n)).collect();
        order.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut best: Option<OrientedBox> = None;
        // On something like a sphere all are the same; there the first ones do.
        let most = (10_000_000 / pts.len()).max(100);
        for (least, n) in order.into_iter().take(most) {
            if best.as_ref().is_some_and(|b| least > b.volume) {
                break;
            }
            let b = box_along(&pts, n);
            if best.as_ref().is_none_or(|x| rank(&b) < rank(x)) {
                best = Some(b);
            }
        }
        best?
    };
    Some(OrientedBox { center: best.center + centre, ..best })
}

/// The points farthest out in evenly spread directions
fn outermost(pts: &[DVec3], count: usize) -> Vec<DVec3> {
    let found: HashSet<usize> = (0..count)
        .into_par_iter()
        .filter_map(|i| {
            let z = 1.0 - (2 * i + 1) as f64 / count as f64;
            let (a, s) = (i as f64 * 2.399_963_229_728_653, (1.0 - z * z).sqrt());
            let d = DVec3::new(s * a.cos(), s * a.sin(), z);
            (0..pts.len()).max_by(|x, y| pts[*x].dot(d).total_cmp(&pts[*y].dot(d)))
        })
        .collect();
    found.into_iter().map(|i| pts[i]).collect()
}

fn reduce(points: &[DVec3]) -> Vec<DVec3> {
    let mut seen = HashSet::with_capacity(points.len());
    points.iter().copied().filter(|p| p.is_finite() && seen.insert(p.to_array().map(f64::to_bits))).collect()
}

fn box_along(pts: &[DVec3], n: DVec3) -> OrientedBox {
    let u = n.any_orthonormal_vector();
    let v = n.cross(u);
    let flat: Vec<DVec2> = pts.iter().map(|p| DVec2::new(p.dot(u), p.dot(v))).collect();
    let (lo, hi) = pts.iter().map(|p| p.dot(n)).fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), x| (a.min(x), b.max(x)));
    let hull = hull_2d(flat);
    let mut best = (f64::INFINITY, DVec2::X, DVec2::ZERO, DVec2::ZERO);
    for i in 0..hull.len().max(1) {
        let d = if hull.len() < 2 { DVec2::X } else { (hull[(i + 1) % hull.len()] - hull[i]).normalize_or(DVec2::X) };
        let e = d.perp();
        let (mut min, mut max) = (DVec2::INFINITY, DVec2::NEG_INFINITY);
        for p in &hull {
            let q = DVec2::new(p.dot(d), p.dot(e));
            min = min.min(q);
            max = max.max(q);
        }
        let area = (max - min).element_product();
        if area < best.0 {
            best = (area, d, min, max);
        }
    }
    let (_, d, min, max) = best;
    let (a, b) = (u * d.x + v * d.y, u * -d.y + v * d.x);
    let mid = (min + max) * 0.5;
    let mut sides = [(max.x - min.x, a), (max.y - min.y, b), (hi - lo, n)];
    sides.sort_by(|x, y| y.0.total_cmp(&x.0));
    let size = sides.map(|s| s.0);
    let mut axes = sides.map(|s| s.1);
    if DMat3::from_cols(axes[0], axes[1], axes[2]).determinant() < 0.0 {
        axes[2] = -axes[2];
    }
    OrientedBox { center: a * mid.x + b * mid.y + n * ((lo + hi) * 0.5), axes, size, volume: size.iter().product() }
}

/// Andrew's monotone chain.
pub fn hull_2d(mut p: Vec<DVec2>) -> Vec<DVec2> {
    p.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
    p.dedup();
    if p.len() < 3 {
        return p;
    }
    let mut h: Vec<DVec2> = Vec::with_capacity(p.len());
    for pass in 0..2 {
        let base = h.len();
        let mut push = |q: DVec2| {
            while h.len() >= base + 2 && (h[h.len() - 1] - h[h.len() - 2]).perp_dot(q - h[h.len() - 1]) <= 0.0 {
                h.pop();
            }
            h.push(q);
        };
        if pass == 0 {
            p.iter().copied().for_each(&mut push);
        } else {
            p.iter().rev().copied().for_each(&mut push);
        }
        h.pop();
    }
    h
}

/// Incremental hull with conflict lists. Returns hull vertices and face
/// normals, or `None` for degenerate (flat) input.
fn convex_hull(p: &[DVec3]) -> Option<(Vec<DVec3>, Vec<DVec3>)> {
    struct Face {
        v: [usize; 3],
        n: DVec3,
        d: f64,
        out: Vec<usize>,
        alive: bool,
    }
    let extent = p.iter().fold(0.0f64, |m, q| m.max(q.abs().max_element()));
    let eps = extent * 1e-9;
    let far = |f: &dyn Fn(DVec3) -> f64| (0..p.len()).max_by(|&a, &b| f(p[a]).total_cmp(&f(p[b])));
    let a = far(&|q| q.x)?;
    let b = far(&|q| q.distance_squared(p[a]))?;
    let ab = (p[b] - p[a]).normalize_or_zero();
    let c = far(&|q| (q - p[a]).cross(ab).length_squared())?;
    let n = (p[b] - p[a]).cross(p[c] - p[a]).normalize_or_zero();
    let d = far(&|q| (q - p[a]).dot(n).abs())?;
    let h = (p[d] - p[a]).dot(n);
    if h.abs() <= eps * 10.0 {
        return None;
    }
    let make = |v: [usize; 3]| {
        let n = (p[v[1]] - p[v[0]]).cross(p[v[2]] - p[v[0]]).normalize_or_zero();
        Face { v, n, d: n.dot(p[v[0]]), out: Vec::new(), alive: true }
    };
    let (b, c) = if h > 0.0 { (c, b) } else { (b, c) };
    let mut faces: Vec<Face> = [[a, b, c], [a, d, b], [b, d, c], [c, d, a]].into_iter().map(make).collect();
    let mut edge: HashMap<(usize, usize), usize> = HashMap::new();
    for (i, f) in faces.iter().enumerate() {
        for k in 0..3 {
            edge.insert((f.v[k], f.v[(k + 1) % 3]), i);
        }
    }
    for i in 0..p.len() {
        if let Some(f) = faces.iter_mut().find(|f| f.n.dot(p[i]) - f.d > eps) {
            f.out.push(i);
        }
    }
    let mut queue: Vec<usize> = (0..4).collect();
    while let Some(fi) = queue.pop() {
        if !faces[fi].alive || faces[fi].out.is_empty() {
            continue;
        }
        let (n, dd) = (faces[fi].n, faces[fi].d);
        let apex = *faces[fi].out.iter().max_by(|&&x, &&y| (n.dot(p[x]) - dd).total_cmp(&(n.dot(p[y]) - dd))).unwrap();
        let mut visible = vec![fi];
        faces[fi].alive = false;
        let mut horizon = Vec::new();
        let mut orphans = Vec::new();
        let mut k = 0;
        while k < visible.len() {
            let f = visible[k];
            k += 1;
            orphans.append(&mut faces[f].out);
            for e in 0..3 {
                let (x, y) = (faces[f].v[e], faces[f].v[(e + 1) % 3]);
                let &nb = edge.get(&(y, x))?;
                if !faces[nb].alive {
                    continue;
                }
                if faces[nb].n.dot(p[apex]) - faces[nb].d > eps {
                    faces[nb].alive = false;
                    visible.push(nb);
                } else {
                    horizon.push((x, y));
                }
            }
        }
        let first = faces.len();
        for (x, y) in horizon {
            let id = faces.len();
            faces.push(make([x, y, apex]));
            for (s, t) in [(x, y), (y, apex), (apex, x)] {
                edge.insert((s, t), id);
            }
        }
        for o in orphans {
            if o != apex {
                if let Some(f) = faces[first..].iter_mut().find(|f| f.n.dot(p[o]) - f.d > eps) {
                    f.out.push(o);
                }
            }
        }
        queue.extend(first..faces.len());
    }
    let mut verts = HashSet::new();
    let mut normals = Vec::new();
    for f in faces.iter().filter(|f| f.alive && f.n != DVec3::ZERO) {
        verts.extend(f.v);
        normals.push(f.n);
    }
    Some((verts.into_iter().map(|i| p[i]).collect(), normals))
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::DQuat;

    #[test]
    fn rotated_box_is_recovered() {
        let q = DQuat::from_euler(glam::EulerRot::XYZ, 0.3, 0.7, -1.1);
        let mut pts = Vec::new();
        for i in 0..8 {
            let s = |b: usize, l: f64| if i >> b & 1 == 0 { 0.0 } else { l };
            pts.push(q * DVec3::new(s(0, 100.), s(1, 40.), s(2, 7.)) + DVec3::splat(500.0));
        }
        // interior points must not matter
        pts.push(q * DVec3::new(50., 20., 3.) + DVec3::splat(500.0));
        let b = minimal_box(&pts).unwrap();
        for (a, e) in b.size.iter().zip([100., 40., 7.]) {
            assert!((a - e).abs() < 1e-6, "{:?}", b.size);
        }
    }

    /// Looking at few points first must lead to the same box as looking at all.
    #[test]
    fn shortcut_for_rounded_shapes_changes_nothing() {
        let q = DQuat::from_euler(glam::EulerRot::XYZ, 0.4, -0.2, 0.9);
        let pts: Vec<DVec3> = (0..4000)
            .map(|i| {
                let z = 1.0 - 2.0 * (i as f64 + 0.5) / 4000.0;
                let (a, s) = (i as f64 * 2.399963, (1.0 - z * z).sqrt());
                q * DVec3::new(s * a.cos() * 60.0, s * a.sin() * 25.0, z * 40.0)
            })
            .collect();
        let (hull, normals) = convex_hull(&pts).unwrap();
        assert!(hull.len() > 1000);
        let all = normals.iter().chain(&[DVec3::X, DVec3::Y, DVec3::Z]).map(|n| box_along(&hull, *n).volume).fold(f64::INFINITY, f64::min);
        let b = minimal_box(&pts).unwrap();
        assert!((b.volume / all - 1.0).abs() < 2e-3, "{} instead of {all}", b.volume);
    }

    #[test]
    fn sphere_and_flat_inputs() {
        let pts: Vec<DVec3> = (0..2000)
            .map(|i| {
                let z = 1.0 - 2.0 * (i as f64 + 0.5) / 2000.0;
                let a = i as f64 * 2.399963;
                DVec3::new((1.0 - z * z).sqrt() * a.cos(), (1.0 - z * z).sqrt() * a.sin(), z) * 10.0
            })
            .collect();
        let b = minimal_box(&pts).unwrap();
        assert!(b.size.iter().all(|s| (s - 20.0).abs() < 0.1), "{:?}", b.size);
        let flat = [DVec3::ZERO, DVec3::X * 3.0, DVec3::Y * 2.0, DVec3::new(3., 2., 0.)];
        let b = minimal_box(&flat).unwrap();
        assert!((b.size[0] - 3.0).abs() < 1e-9 && (b.size[1] - 2.0).abs() < 1e-9 && b.size[2] < 1e-9);
        assert!(minimal_box(&[]).is_none());
    }
}
