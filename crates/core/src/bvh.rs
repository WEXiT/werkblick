//! Triangle bounding volume hierarchy with ray, closest-point and pair queries.

use glam::{DAffine3, DVec3};

#[derive(Clone, Copy, Debug)]
pub struct Aabb {
    pub min: DVec3,
    pub max: DVec3,
}

impl Aabb {
    pub const EMPTY: Self = Self { min: DVec3::INFINITY, max: DVec3::NEG_INFINITY };

    pub fn add(&mut self, p: DVec3) {
        self.min = self.min.min(p);
        self.max = self.max.max(p);
    }
    pub fn union(&self, o: &Self) -> Self {
        Self { min: self.min.min(o.min), max: self.max.max(o.max) }
    }
    pub fn center(&self) -> DVec3 {
        (self.min + self.max) * 0.5
    }
    pub fn diagonal(&self) -> f64 {
        if self.min.x > self.max.x { 0.0 } else { self.min.distance(self.max) }
    }
    pub fn grow(&self, d: f64) -> Self {
        Self { min: self.min - d, max: self.max + d }
    }
    pub fn overlaps(&self, o: &Self) -> bool {
        self.min.cmple(o.max).all() && o.min.cmple(self.max).all()
    }
    pub fn dist2_point(&self, p: DVec3) -> f64 {
        (self.min - p).max(p - self.max).max(DVec3::ZERO).length_squared()
    }
    pub fn dist2(&self, o: &Self) -> f64 {
        (self.min - o.max).max(o.min - self.max).max(DVec3::ZERO).length_squared()
    }
    pub fn transformed(&self, m: &DAffine3) -> Self {
        let c = m.transform_point3(self.center());
        let h = (self.max - self.min) * 0.5;
        let a = m.matrix3;
        let e = a.x_axis.abs() * h.x + a.y_axis.abs() * h.y + a.z_axis.abs() * h.z;
        Self { min: c - e, max: c + e }
    }
    fn ray(&self, o: DVec3, inv: DVec3, tmax: f64) -> Option<f64> {
        let a = (self.min - o) * inv;
        let b = (self.max - o) * inv;
        let (mut near, mut far) = (0.0f64, tmax);
        for k in 0..3 {
            if inv[k].is_infinite() {
                // Parallel to the slab: 0 · ∞ would yield NaN on its border.
                if o[k] < self.min[k] || o[k] > self.max[k] {
                    return None;
                }
                continue;
            }
            near = near.max(a[k].min(b[k]));
            far = far.min(a[k].max(b[k]));
        }
        (near <= far).then_some(near)
    }
}

struct Node {
    bounds: Aabb,
    /// Leaf: first triangle; inner node: index of the right child (left = self + 1).
    start: u32,
    count: u32,
}

pub struct Bvh {
    nodes: Vec<Node>,
    pub tris: Vec<[DVec3; 3]>,
    /// Original triangle index.
    pub ids: Vec<u32>,
}

#[derive(Clone, Copy, Debug)]
pub struct Hit {
    pub t: f64,
    pub tri: u32,
    /// Unit normal of the hit triangle.
    pub normal: DVec3,
}

#[derive(Clone, Copy, Debug)]
pub struct Closest {
    pub point: DVec3,
    pub dist2: f64,
    pub normal: DVec3,
}

const LEAF: usize = 4;

pub fn tri_normal(t: &[DVec3; 3]) -> DVec3 {
    (t[1] - t[0]).cross(t[2] - t[0]).normalize_or_zero()
}

impl Bvh {
    pub fn new(tris: impl IntoIterator<Item = [DVec3; 3]>) -> Self {
        let source: Vec<[DVec3; 3]> = tris.into_iter().collect();
        let mut order: Vec<(u32, DVec3)> = source
            .iter()
            .enumerate()
            .filter(|(_, t)| t.iter().all(|p| p.is_finite()))
            .map(|(i, t)| (i as u32, (t[0] + t[1] + t[2]) / 3.0))
            .collect();
        let mut nodes = Vec::with_capacity(source.len() / 2 + 1);
        if !order.is_empty() {
            build(&mut nodes, &source, &mut order, 0);
        }
        let ids: Vec<u32> = order.iter().map(|o| o.0).collect();
        let tris = ids.iter().map(|&i| source[i as usize]).collect();
        Self { nodes, tris, ids }
    }

    pub fn is_empty(&self) -> bool {
        self.nodes.is_empty()
    }

    pub fn bounds(&self) -> Aabb {
        self.nodes.first().map_or(Aabb::EMPTY, |n| n.bounds)
    }

    /// Nearest hit with `tmin < t < tmax` that satisfies `accept`.
    pub fn ray(&self, o: DVec3, d: DVec3, tmin: f64, tmax: f64, accept: impl Fn(&Hit) -> bool) -> Option<Hit> {
        let inv = d.recip();
        let mut best: Option<Hit> = None;
        let mut limit = tmax;
        let mut stack = vec![0u32];
        while let Some(i) = stack.pop() {
            let Some(n) = self.nodes.get(i as usize) else { break };
            if n.bounds.ray(o, inv, limit).is_none() {
                continue;
            }
            if n.count == 0 {
                stack.push(n.start);
                stack.push(i + 1);
                continue;
            }
            for k in n.start..n.start + n.count {
                let t = &self.tris[k as usize];
                if let Some(dist) = ray_triangle(o, d, t) {
                    if dist > tmin && dist < limit {
                        let hit = Hit { t: dist, tri: self.ids[k as usize], normal: tri_normal(t) };
                        if accept(&hit) {
                            limit = dist;
                            best = Some(hit);
                        }
                    }
                }
            }
        }
        best
    }

    /// Closest surface point within `sqrt(max2)`. Among equally close triangles
    /// the one facing the query point most directly supplies the normal, which
    /// makes the side test at edges and corners reliable.
    pub fn closest(&self, p: DVec3, max2: f64) -> Option<Closest> {
        let mut best: Option<Closest> = None;
        let mut limit = max2;
        let mut facing = -1.0;
        let mut stack: Vec<(f64, u32)> = Vec::with_capacity(48);
        if let Some(n) = self.nodes.first() {
            stack.push((n.bounds.dist2_point(p), 0));
        }
        while let Some((d2, i)) = stack.pop() {
            if d2 > limit {
                continue;
            }
            let n = &self.nodes[i as usize];
            if n.count == 0 {
                let (l, r) = (i + 1, n.start);
                let dl = self.nodes[l as usize].bounds.dist2_point(p);
                let dr = self.nodes[r as usize].bounds.dist2_point(p);
                if dl < dr {
                    stack.push((dr, r));
                    stack.push((dl, l));
                } else {
                    stack.push((dl, l));
                    stack.push((dr, r));
                }
                continue;
            }
            for k in n.start..n.start + n.count {
                let t = &self.tris[k as usize];
                let q = closest_on_triangle(p, t);
                let d2 = q.distance_squared(p);
                if d2 > limit {
                    continue;
                }
                let normal = tri_normal(t);
                let f = (p - q).normalize_or_zero().dot(normal).abs();
                let tie = best.as_ref().is_some_and(|b| (b.dist2 - d2).abs() <= 1e-12 * (1.0 + d2));
                if best.is_none() || !tie || f > facing {
                    best = Some(Closest { point: q, dist2: d2, normal });
                    facing = f;
                }
                limit = d2 + 1e-12 * (1.0 + d2);
            }
        }
        best
    }

    /// Signed distance: negative inside a closed mesh with outward normals.
    pub fn signed_distance(&self, p: DVec3) -> Option<f64> {
        let c = self.closest(p, f64::INFINITY)?;
        let d = c.dist2.sqrt();
        Some(if (p - c.point).dot(c.normal) < 0.0 { -d } else { d })
    }

    /// Parity test, robust for closed meshes regardless of triangle orientation.
    pub fn contains(&self, p: DVec3) -> bool {
        let b = self.bounds();
        if b.dist2_point(p) > 0.0 {
            return false;
        }
        let mut votes = 0;
        for d in [DVec3::new(0.577, 0.211, 0.789), DVec3::new(-0.311, 0.853, 0.419), DVec3::new(0.137, -0.473, 0.871)] {
            let mut count = 0u32;
            let hits = std::cell::RefCell::new(Vec::new());
            self.ray(p, d, 0.0, f64::INFINITY, |h| {
                hits.borrow_mut().push(h.t);
                false
            });
            let mut ts = hits.into_inner();
            ts.sort_by(f64::total_cmp);
            let mut last = f64::NEG_INFINITY;
            for t in ts {
                // A ray through a shared edge reports both triangles.
                if t - last > 1e-9 * (1.0 + t.abs()) {
                    count += 1;
                }
                last = t;
            }
            votes += count % 2;
        }
        votes >= 2
    }

    /// Visits triangle pairs whose bounds (B expressed in A's space through
    /// `b_to_a`) are closer than the current limit. `visit` returns the new
    /// limit (distance); return a negative value to stop.
    pub fn pairs(&self, other: &Bvh, b_to_a: &DAffine3, limit: f64, mut visit: impl FnMut(&[DVec3; 3], &[DVec3; 3]) -> f64) {
        if self.is_empty() || other.is_empty() {
            return;
        }
        let mut limit = limit;
        let mut stack = vec![(0.0f64, 0u32, 0u32)];
        while let Some((d2, i, j)) = stack.pop() {
            if limit < 0.0 {
                return;
            }
            if d2 > limit * limit {
                continue;
            }
            let (a, b) = (&self.nodes[i as usize], &other.nodes[j as usize]);
            if a.count > 0 && b.count > 0 {
                for l in b.start..b.start + b.count {
                    let tb = other.tris[l as usize].map(|p| b_to_a.transform_point3(p));
                    for k in a.start..a.start + a.count {
                        limit = visit(&self.tris[k as usize], &tb);
                        if limit < 0.0 {
                            return;
                        }
                    }
                }
                continue;
            }
            let split_a = b.count > 0 || (a.count == 0 && a.bounds.diagonal() >= b.bounds.diagonal());
            let mut next = if split_a {
                let bb = b.bounds.transformed(b_to_a);
                [(i + 1, j), (a.start, j)].map(|(x, y)| (self.nodes[x as usize].bounds.dist2(&bb), x, y))
            } else {
                [(i, j + 1), (i, b.start)]
                    .map(|(x, y)| (a.bounds.dist2(&other.nodes[y as usize].bounds.transformed(b_to_a)), x, y))
            };
            if next[0].0 < next[1].0 {
                next.swap(0, 1);
            }
            stack.extend(next.into_iter().filter(|n| n.0 <= limit * limit));
        }
    }

    /// Minimum distance to another mesh (points in A's space), if below `limit`.
    pub fn distance(&self, other: &Bvh, b_to_a: &DAffine3, limit: f64) -> Option<(f64, DVec3, DVec3)> {
        let mut best: Option<(f64, DVec3, DVec3)> = None;
        self.pairs(other, b_to_a, limit, |a, b| {
            let current = best.map_or(limit, |b| b.0);
            let r = triangle_distance(a, b);
            if r.0 < current || (best.is_none() && r.0 <= current) {
                best = Some(r);
            }
            match best {
                Some(b) if b.0 <= 0.0 => -1.0,
                Some(b) => b.0,
                None => limit,
            }
        });
        best
    }
}

fn build(nodes: &mut Vec<Node>, tris: &[[DVec3; 3]], order: &mut [(u32, DVec3)], offset: u32) {
    let mut bounds = Aabb::EMPTY;
    let mut centers = Aabb::EMPTY;
    for (i, c) in order.iter() {
        for p in tris[*i as usize] {
            bounds.add(p);
        }
        centers.add(*c);
    }
    let me = nodes.len();
    nodes.push(Node { bounds, start: offset, count: order.len() as u32 });
    if order.len() <= LEAF {
        return;
    }
    let size = centers.max - centers.min;
    let axis = if size.x >= size.y && size.x >= size.z { 0 } else if size.y >= size.z { 1 } else { 2 };
    let mid = order.len() / 2;
    order.select_nth_unstable_by(mid, |a, b| a.1[axis].total_cmp(&b.1[axis]));
    let (l, r) = order.split_at_mut(mid);
    build(nodes, tris, l, offset);
    let right = nodes.len() as u32;
    build(nodes, tris, r, offset + mid as u32);
    nodes[me].start = right;
    nodes[me].count = 0;
}

pub fn ray_triangle(o: DVec3, d: DVec3, t: &[DVec3; 3]) -> Option<f64> {
    let (e1, e2) = (t[1] - t[0], t[2] - t[0]);
    let p = d.cross(e2);
    let det = e1.dot(p);
    if det.abs() < 1e-18 {
        return None;
    }
    let inv = det.recip();
    let s = o - t[0];
    let u = s.dot(p) * inv;
    const E: f64 = 1e-9;
    if !(-E..=1.0 + E).contains(&u) {
        return None;
    }
    let q = s.cross(e1);
    let v = d.dot(q) * inv;
    if v < -E || u + v > 1.0 + E {
        return None;
    }
    Some(e2.dot(q) * inv)
}

pub fn closest_on_triangle(p: DVec3, t: &[DVec3; 3]) -> DVec3 {
    // Ericson, Real-Time Collision Detection, 5.1.5
    let [a, b, c] = *t;
    let (ab, ac, ap) = (b - a, c - a, p - a);
    let (d1, d2) = (ab.dot(ap), ac.dot(ap));
    if d1 <= 0.0 && d2 <= 0.0 {
        return a;
    }
    let bp = p - b;
    let (d3, d4) = (ab.dot(bp), ac.dot(bp));
    if d3 >= 0.0 && d4 <= d3 {
        return b;
    }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 && d1 != d3 {
        return a + ab * (d1 / (d1 - d3));
    }
    let cp = p - c;
    let (d5, d6) = (ab.dot(cp), ac.dot(cp));
    if d6 >= 0.0 && d5 <= d6 {
        return c;
    }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 && d2 != d6 {
        return a + ac * (d2 / (d2 - d6));
    }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0 && (d4 - d3) + (d5 - d6) != 0.0 {
        return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)));
    }
    let sum = va + vb + vc;
    if sum == 0.0 {
        return a;
    }
    a + ab * (vb / sum) + ac * (vc / sum)
}

pub fn segment_segment(p1: DVec3, q1: DVec3, p2: DVec3, q2: DVec3) -> (DVec3, DVec3) {
    let (d1, d2, r) = (q1 - p1, q2 - p2, p1 - p2);
    let (a, e, f) = (d1.length_squared(), d2.length_squared(), d2.dot(r));
    let (s, t);
    if a <= 1e-30 && e <= 1e-30 {
        return (p1, p2);
    }
    if a <= 1e-30 {
        s = 0.0;
        t = (f / e).clamp(0.0, 1.0);
    } else {
        let c = d1.dot(r);
        if e <= 1e-30 {
            t = 0.0;
            s = (-c / a).clamp(0.0, 1.0);
        } else {
            let b = d1.dot(d2);
            let den = a * e - b * b;
            let s0 = if den > 1e-14 * a * e { ((b * f - c * e) / den).clamp(0.0, 1.0) } else { 0.0 };
            let t0 = (b * s0 + f) / e;
            if t0 < 0.0 {
                t = 0.0;
                s = (-c / a).clamp(0.0, 1.0);
            } else if t0 > 1.0 {
                t = 1.0;
                s = ((b - c) / a).clamp(0.0, 1.0);
            } else {
                t = t0;
                s = s0;
            }
        }
    }
    (p1 + d1 * s, p2 + d2 * t)
}

/// Point where segment `p`–`q` pierces the triangle.
pub fn segment_triangle(p: DVec3, q: DVec3, t: &[DVec3; 3]) -> Option<DVec3> {
    let d = q - p;
    ray_triangle(p, d, t).filter(|s| (0.0..=1.0).contains(s)).map(|s| p + d * s)
}

pub fn triangle_distance(a: &[DVec3; 3], b: &[DVec3; 3]) -> (f64, DVec3, DVec3) {
    let mut best = (f64::INFINITY, a[0], b[0]);
    for k in 0..3 {
        if let Some(x) = segment_triangle(a[k], a[(k + 1) % 3], b).or_else(|| segment_triangle(b[k], b[(k + 1) % 3], a)) {
            return (0.0, x, x);
        }
        let q = closest_on_triangle(a[k], b);
        let d = q.distance_squared(a[k]);
        if d < best.0 {
            best = (d, a[k], q);
        }
        let q = closest_on_triangle(b[k], a);
        let d = q.distance_squared(b[k]);
        if d < best.0 {
            best = (d, q, b[k]);
        }
        for l in 0..3 {
            let (x, y) = segment_segment(a[k], a[(k + 1) % 3], b[l], b[(l + 1) % 3]);
            let d = x.distance_squared(y);
            if d < best.0 {
                best = (d, x, y);
            }
        }
    }
    (best.0.sqrt(), best.1, best.2)
}

/// Minimum distance between two sets of triangles in a common space. Points
/// and segments may be passed as degenerate triangles.
pub fn mesh_distance(a: &[[DVec3; 3]], b: &[[DVec3; 3]]) -> Option<(f64, DVec3, DVec3)> {
    if a.len() * b.len() <= 256 {
        return a
            .iter()
            .flat_map(|x| b.iter().map(move |y| triangle_distance(x, y)))
            .min_by(|x, y| x.0.total_cmp(&y.0));
    }
    Bvh::new(a.iter().copied()).distance(&Bvh::new(b.iter().copied()), &DAffine3::IDENTITY, f64::INFINITY)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Axis-aligned box with outward triangles.
    pub fn cuboid(min: DVec3, max: DVec3) -> Vec<[DVec3; 3]> {
        let p = |i: usize| {
            DVec3::new(
                if i & 1 == 0 { min.x } else { max.x },
                if i & 2 == 0 { min.y } else { max.y },
                if i & 4 == 0 { min.z } else { max.z },
            )
        };
        [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]]
            .iter()
            .map(|t| t.map(p))
            .collect()
    }

    #[test]
    fn ray_and_closest() {
        let b = Bvh::new(cuboid(DVec3::ZERO, DVec3::new(10., 20., 30.)));
        let h = b.ray(DVec3::new(5., 5., 100.), -DVec3::Z, 0.0, 1e9, |_| true).unwrap();
        assert!((h.t - 70.0).abs() < 1e-9 && h.normal.z > 0.99);
        assert!((b.signed_distance(DVec3::new(5., 5., 28.)).unwrap() + 2.0).abs() < 1e-9);
        // Axis-parallel rays running exactly along the border of a bounding box
        for y in [0.0, 10.0, 20.0] {
            assert!(b.ray(DVec3::new(-1., y, 15.), DVec3::X, 0.0, 1e9, |_| true).is_some(), "{y}");
        }
        // Outside a corner, where a single face normal would give the wrong sign.
        assert!((b.signed_distance(DVec3::new(-3., -4., -1e-9)).unwrap() - 5.0).abs() < 1e-6);
        assert!(b.contains(DVec3::splat(5.0)) && !b.contains(DVec3::splat(11.0)));
    }

    #[test]
    fn mesh_distance_uses_transform() {
        let a = Bvh::new(cuboid(DVec3::ZERO, DVec3::ONE));
        let m = DAffine3::from_translation(DVec3::new(4.0, 0.5, 0.5));
        assert!((a.distance(&a, &m, f64::INFINITY).unwrap().0 - 3.0).abs() < 1e-12);
        assert!(a.distance(&a, &m, 2.0).is_none());
        let m = DAffine3::from_translation(DVec3::splat(0.5));
        assert_eq!(a.distance(&a, &m, f64::INFINITY).unwrap().0, 0.0);
    }
}
