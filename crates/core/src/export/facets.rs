//! Prepares triangle meshes for formats that only know exact geometry: flat
//! areas become one face each, everything else one face per triangle.

use super::Body;
use crate::entity::{Entity, Geometry};
use glam::DVec3;
use std::collections::HashMap;

pub struct Facet {
    /// Face of the mesh it comes from
    pub source: u32,
    pub point: DVec3,
    pub normal: DVec3,
    /// Outer boundary and holes, material on the left
    pub loops: Vec<Vec<u32>>,
    /// Which of several edges between the same vertices each side of a loop uses
    pub copies: Vec<Vec<u32>>,
    pub shell: u32,
}

#[derive(Default)]
pub struct Facets {
    pub facets: Vec<Facet>,
    /// Solid that each shell bounds, or -1 if the shell is open
    pub shells: Vec<i32>,
    /// Largest distance of a vertex from its faces
    pub tolerance: f64,
}

pub fn build(b: &Body, fitted: &[Entity]) -> Facets {
    let (lo, hi) = bounds(b.points.iter().copied());
    // What rounding to single precision does to coordinates of this size
    let tolerance = (lo.abs().max(hi.abs()).max_element() * 3e-7).max(1e-7);
    let mut out = Facets { tolerance, ..Default::default() };
    let mut k = 0;
    while k < b.tris.len() {
        // Triangles are sorted by face.
        let source = b.face[k];
        let n = b.face[k..].iter().take_while(|f| **f == source).count();
        let tris = &b.tris[k..k + n];
        k += n;
        let flat = fitted.get(source as usize).is_some_and(|e| e.geometry == Geometry::Plane);
        match flat.then(|| outline(b, tris, tolerance)).flatten() {
            Some((point, normal, loops)) => out.facets.push(Facet { source, point, normal, loops, copies: vec![], shell: 0 }),
            None => out.facets.extend(tris.iter().map(|t| {
                let [p, q, r] = t.map(|i| b.points[i as usize]);
                let longest = [q - p, r - q, p - r].into_iter().max_by(|a, b| a.length_squared().total_cmp(&b.length_squared())).unwrap();
                let normal = (q - p).cross(r - p).normalize_or(longest.normalize_or(DVec3::X).any_orthonormal_vector());
                Facet { source, point: p, normal, loops: vec![t.to_vec()], copies: vec![], shell: 0 }
            })),
        }
    }
    absorb_slivers(b, &mut out);
    separate(b, &mut out);
    connect(b, &mut out);
    // The kernel joins what lies closer than this, so state no more than needed.
    let off = |f: &Facet| f.loops.iter().flatten().map(|&i| (b.points[i as usize] - f.point).dot(f.normal).abs()).fold(0.0, f64::max);
    out.tolerance = (out.facets.iter().map(off).fold(0.0, f64::max) * 1.01).max(1e-7);
    out
}

/// Triangles without height only fill the gap where a vertex lies on the edge
/// of a neighbour. They have no plane: the neighbour takes over the vertex.
fn absorb_slivers(b: &Body, out: &mut Facets) {
    let at = |i: u32| b.points[i as usize];
    let mut owner: HashMap<(u32, u32), usize> = HashMap::new();
    for (f, facet) in out.facets.iter().enumerate() {
        for l in &facet.loops {
            owner.extend(l.iter().enumerate().map(|(k, &p)| ((p, l[(k + 1) % l.len()]), f)));
        }
    }
    let mut gone = vec![false; out.facets.len()];
    for f in 0..out.facets.len() {
        let [l] = out.facets[f].loops.as_slice() else { continue };
        let &[p, q, r] = l.as_slice() else { continue };
        let [(a, b, c), ..] = {
            let mut e = [(p, q, r), (q, r, p), (r, p, q)];
            e.sort_by(|x, y| at(y.0).distance_squared(at(y.1)).total_cmp(&at(x.0).distance_squared(at(x.1))));
            e
        };
        let along = at(b) - at(a);
        if along.cross(at(c) - at(a)).length() > out.tolerance * along.length() {
            continue;
        }
        let Some(&n) = owner.get(&(b, a)).filter(|&&n| n != f && !gone[n]) else { continue };
        let Some(l) = out.facets[n].loops.iter_mut().find(|l| (0..l.len()).any(|k| l[k] == b && l[(k + 1) % l.len()] == a)) else { continue };
        if l.contains(&c) {
            continue;
        }
        let k = l.iter().position(|&i| i == b).unwrap();
        l.insert(k + 1, c);
        gone[f] = true;
        for e in [(b, a), (a, b)] {
            owner.remove(&e);
        }
        owner.insert((b, c), n);
        owner.insert((c, a), n);
    }
    let mut k = 0;
    out.facets.retain(|_| {
        k += 1;
        !gone[k - 1]
    });
}

fn bounds(p: impl Iterator<Item = DVec3>) -> (DVec3, DVec3) {
    p.fold((DVec3::INFINITY, DVec3::NEG_INFINITY), |(a, b), p| (a.min(p), b.max(p)))
}

/// Boundary of a flat face, unless it is not really flat or touches itself.
fn outline(b: &Body, tris: &[[u32; 3]], tolerance: f64) -> Option<(DVec3, DVec3, Vec<Vec<u32>>)> {
    let at = |i: u32| b.points[i as usize];
    let normal = tris.iter().map(|t| (at(t[1]) - at(t[0])).cross(at(t[2]) - at(t[0]))).sum::<DVec3>().try_normalize()?;
    let (lo, hi) = tris.iter().flatten().map(|&i| at(i).dot(normal)).fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), v| (a.min(v), b.max(v)));
    if hi - lo > tolerance * 2.0 {
        return None;
    }
    let p = at(tris[0][0]);
    let point = p + normal * ((lo + hi) * 0.5 - p.dot(normal));
    let edges = |t: &[u32; 3]| [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])];
    let mut all = std::collections::HashSet::new();
    if !tris.iter().flat_map(edges).all(|e| all.insert(e)) {
        return None;
    }
    let mut next: HashMap<u32, u32> = HashMap::new();
    let mut starts = Vec::new();
    for (p, q) in tris.iter().flat_map(edges).filter(|(p, q)| !all.contains(&(*q, *p))) {
        if next.insert(p, q).is_some() {
            return None;
        }
        starts.push(p);
    }
    let mut loops = Vec::new();
    for s in starts {
        let mut l = Vec::new();
        let mut i = s;
        while let Some(n) = next.remove(&i) {
            l.push(i);
            i = n;
        }
        if !l.is_empty() {
            if i != s || l.len() < 3 {
                return None;
            }
            loops.push(l);
        }
    }
    (!loops.is_empty()).then_some((point, normal, loops))
}

/// Where bodies touch along an edge, more than two facets meet there. Each pair
/// with material in between gets an edge of its own.
fn separate(b: &Body, out: &mut Facets) {
    let at = |i: u32| b.points[i as usize];
    let mut edges: HashMap<(u32, u32), Vec<(usize, usize, usize)>> = HashMap::new();
    for (f, facet) in out.facets.iter_mut().enumerate() {
        facet.copies = facet.loops.iter().map(|l| vec![0; l.len()]).collect();
        for (n, l) in facet.loops.iter().enumerate() {
            for (k, &p) in l.iter().enumerate() {
                let q = l[(k + 1) % l.len()];
                edges.entry((p.min(q), p.max(q))).or_default().push((f, n, k));
            }
        }
    }
    for ((lo, hi), uses) in edges.into_iter().filter(|e| e.1.len() > 2) {
        let axis = (at(hi) - at(lo)).normalize_or(DVec3::Z);
        let (u, v) = (axis.any_orthonormal_vector(), axis.cross(axis.any_orthonormal_vector()));
        // Direction from the edge into each facet
        let mut around: Vec<(f64, bool, (usize, usize, usize))> = uses
            .iter()
            .map(|&(f, n, k)| {
                let facet = &out.facets[f];
                let forward = facet.loops[n][k] == lo;
                let w = facet.normal.cross(if forward { axis } else { -axis });
                (w.dot(v).atan2(w.dot(u)), forward, (f, n, k))
            })
            .collect();
        if around.iter().filter(|a| a.1).count() * 2 != around.len() {
            continue;
        }
        around.sort_by(|a, b| a.0.total_cmp(&b.0));
        // Turning round the edge, material begins at a backward use and ends at the next forward one.
        let n = around.len();
        let mut used = vec![false; n];
        let mut copy = 0;
        for i in (0..n).filter(|&i| !around[i].1) {
            let Some(j) = (1..n).map(|d| (i + d) % n).find(|&j| around[j].1 && !used[j]) else { continue };
            used[j] = true;
            for (f, n, k) in [around[i].2, around[j].2] {
                out.facets[f].copies[n][k] = copy;
            }
            copy += 1;
        }
    }
}

/// Finds shells and the solids they bound.
fn connect(b: &Body, out: &mut Facets) {
    let mut group: Vec<u32> = (0..out.facets.len() as u32).collect();
    fn find(g: &mut [u32], mut i: u32) -> u32 {
        while g[i as usize] != i {
            g[i as usize] = g[g[i as usize] as usize];
            i = g[i as usize];
        }
        i
    }
    // Edge -> first facet, uses along minus uses against
    let mut edges: HashMap<(u32, u32, u32), (u32, i32)> = HashMap::new();
    for (f, facet) in out.facets.iter().enumerate() {
        for (l, copies) in facet.loops.iter().zip(&facet.copies) {
            for (k, &p) in l.iter().enumerate() {
                let q = l[(k + 1) % l.len()];
                let e = edges.entry((p.min(q), p.max(q), copies[k])).or_insert((f as u32, 0));
                e.1 += if p < q { 1 } else { -1 };
                let (x, y) = (find(&mut group, e.0), find(&mut group, f as u32));
                group[x.max(y) as usize] = x.min(y);
            }
        }
    }
    let mut shell_of: HashMap<u32, u32> = HashMap::new();
    for f in 0..out.facets.len() {
        let root = find(&mut group, f as u32);
        let next = shell_of.len() as u32;
        out.facets[f].shell = *shell_of.entry(root).or_insert(next);
    }
    let n = shell_of.len();
    let mut closed = vec![true; n];
    for (f, balance) in edges.values() {
        closed[out.facets[*f as usize].shell as usize] &= *balance == 0;
    }
    let mut volume = vec![0.0; n];
    let mut boxes = vec![(DVec3::INFINITY, DVec3::NEG_INFINITY); n];
    for f in &out.facets {
        let s = f.shell as usize;
        for l in &f.loops {
            let p: Vec<DVec3> = l.iter().map(|&i| b.points[i as usize] - b.points[0]).collect();
            volume[s] += p.windows(2).skip(1).map(|w| p[0].dot(w[0].cross(w[1]))).sum::<f64>();
            let (lo, hi) = bounds(p.into_iter());
            boxes[s] = (boxes[s].0.min(lo), boxes[s].1.max(hi));
        }
    }
    // Two facets back to back, left over between touching bodies, enclose nothing.
    let empty: Vec<bool> = (0..n).map(|s| closed[s] && volume[s].abs() <= (boxes[s].1 - boxes[s].0).length().powi(3) * 1e-9).collect();
    if empty.contains(&true) && empty.contains(&false) {
        out.facets.retain(|f| !empty[f.shell as usize]);
        return connect(b, out);
    }
    out.shells = vec![-1; n];
    let solid: Vec<usize> = (0..n).filter(|&s| closed[s] && volume[s] > 0.0).collect();
    for (k, &s) in solid.iter().enumerate() {
        out.shells[s] = k as i32;
    }
    let mut count = solid.len() as i32;
    for s in (0..n).filter(|&s| closed[s] && volume[s] <= 0.0) {
        // A cavity belongs to the smallest solid around it.
        let around = solid
            .iter()
            .filter(|&&o| boxes[o].0.cmple(boxes[s].0).all() && boxes[o].1.cmpge(boxes[s].1).all())
            .min_by(|a, b| volume[**a].total_cmp(&volume[**b]));
        if let Some(&o) = around {
            out.shells[s] = out.shells[o];
            continue;
        }
        // Inside out: turn it round.
        for f in out.facets.iter_mut().filter(|f| f.shell as usize == s) {
            f.normal = -f.normal;
            f.loops.iter_mut().for_each(|l| l.reverse());
        }
        out.shells[s] = count;
        count += 1;
    }
}
