//! Turns triangle soups (STL, OBJ, …) into parts with selectable faces and
//! edges. Planes, cylinders and spheres are recovered by fitting, so that
//! radii and angles can be measured on meshes, too.

use crate::entity::{Entity, Geometry};
use crate::model::{Part, RawPart};
use glam::{DMat3, DVec3};
use std::collections::HashMap;

/// Dihedral angle up to which neighbouring triangles belong to one smooth face.
const SMOOTH: f64 = 28.0;

#[derive(Default, Clone)]
pub struct Soup {
    pub positions: Vec<DVec3>,
    pub triangles: Vec<[u32; 3]>,
    /// Optional RGBA per triangle.
    pub colors: Vec<[f32; 4]>,
}

struct Dsu(Vec<u32>);
impl Dsu {
    fn new(n: usize) -> Self {
        Self((0..n as u32).collect())
    }
    fn find(&mut self, mut i: u32) -> u32 {
        while self.0[i as usize] != i {
            self.0[i as usize] = self.0[self.0[i as usize] as usize];
            i = self.0[i as usize];
        }
        i
    }
    fn join(&mut self, a: u32, b: u32) {
        let (a, b) = (self.find(a), self.find(b));
        self.0[a.max(b) as usize] = a.min(b);
    }
}

pub fn build_part(soup: &Soup) -> Option<Part> {
    // --- weld
    let mut min = DVec3::INFINITY;
    let mut max = DVec3::NEG_INFINITY;
    for t in &soup.triangles {
        for &i in t {
            let p = *soup.positions.get(i as usize)?;
            if p.is_finite() {
                min = min.min(p);
                max = max.max(p);
            }
        }
    }
    let diag = (max - min).length();
    if !diag.is_finite() || diag <= 0.0 {
        return None;
    }
    let cell = diag * 1e-7;
    let mut ids: HashMap<[i64; 3], u32> = HashMap::with_capacity(soup.positions.len());
    let mut pts: Vec<DVec3> = Vec::new();
    let mut remap = vec![u32::MAX; soup.positions.len()];
    let mut tris: Vec<[u32; 3]> = Vec::with_capacity(soup.triangles.len());
    let mut colors = Vec::new();
    for (ti, t) in soup.triangles.iter().enumerate() {
        if t.iter().any(|&i| !soup.positions[i as usize].is_finite()) {
            continue;
        }
        let v = t.map(|i| {
            if remap[i as usize] == u32::MAX {
                let p = soup.positions[i as usize];
                let key = ((p - min) / cell).round().to_array().map(|x| x as i64);
                remap[i as usize] = *ids.entry(key).or_insert_with(|| {
                    pts.push(p);
                    pts.len() as u32 - 1
                });
            }
            remap[i as usize]
        });
        if v[0] != v[1] && v[1] != v[2] && v[2] != v[0] {
            tris.push(v);
            if let Some(c) = soup.colors.get(ti) {
                colors.push(*c);
            }
        }
    }
    if tris.is_empty() {
        return None;
    }
    let n = tris.len();
    let raw_normal: Vec<DVec3> = tris
        .iter()
        .map(|t| (pts[t[1] as usize] - pts[t[0] as usize]).cross(pts[t[2] as usize] - pts[t[0] as usize]))
        .collect();
    let mut normal: Vec<DVec3> = raw_normal.iter().map(|n| n.normalize_or_zero()).collect();
    let area: Vec<f64> = raw_normal.iter().map(|n| n.length() * 0.5).collect();

    // --- adjacency over manifold edges
    let mut edges: HashMap<(u32, u32), [u32; 3]> = HashMap::with_capacity(n * 3 / 2);
    for (i, t) in tris.iter().enumerate() {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            let e = edges.entry((a.min(b), a.max(b))).or_insert([u32::MAX, u32::MAX, 0]);
            if e[2] < 2 {
                e[e[2] as usize] = i as u32;
            }
            e[2] += 1;
        }
    }
    let mut links: Vec<(u32, u32)> = edges.values().filter(|e| e[2] == 2).map(|e| (e[0], e[1])).collect();
    links.sort_unstable();
    let given = normal.clone();
    let needles = level_needles(&tris, &pts, &edges, &area, &mut normal, 3e-6 * diag);
    let same_color = |a: u32, b: u32| colors.is_empty() || colors[a as usize] == colors[b as usize];

    // --- coplanar clusters; colours do not matter for the shape of a surface
    let cos_flat = 0.2f64.to_radians().cos();
    let cluster = |normal: &[DVec3]| {
        let mut flat = Dsu::new(n);
        let sliver = |i: u32| normal[i as usize] == DVec3::ZERO;
        for &(a, b) in &links {
            if sliver(a) || sliver(b) || normal[a as usize].dot(normal[b as usize]) > cos_flat {
                flat.join(a, b);
            }
        }
        flat
    };
    let cos_smooth = SMOOTH.to_radians().cos();
    let smooth = |normal: &[DVec3], a: u32, b: u32| {
        let (p, q) = (normal[a as usize], normal[b as usize]);
        p == DVec3::ZERO || q == DVec3::ZERO || p.dot(q) > cos_smooth
    };
    // A cluster is a genuine plane if it dwarfs its smoothly attached
    // neighbours; otherwise it is one facet of a curved surface.
    let planes = |normal: &[DVec3], flat: &mut Dsu| -> Vec<bool> {
        let mut flat_area = vec![0.0; n];
        for i in 0..n as u32 {
            flat_area[flat.find(i) as usize] += area[i as usize];
        }
        let mut around: HashMap<u32, (f64, u32)> = HashMap::new();
        for &(a, b) in &links {
            let (fa, fb) = (flat.find(a), flat.find(b));
            if fa != fb && smooth(normal, a, b) {
                for (x, y) in [(fa, fb), (fb, fa)] {
                    let e = around.entry(x).or_default();
                    e.0 += flat_area[y as usize];
                    e.1 += 1;
                }
            }
        }
        (0..n as u32)
            .map(|i| {
                let f = flat.find(i);
                around.get(&f).map_or(true, |(sum, cnt)| flat_area[f as usize] > 5.0 * sum / *cnt as f64)
            })
            .collect()
    };
    let mut flat = cluster(&normal);
    let mut genuine = planes(&normal, &mut flat);
    if needles {
        // Needles also part surfaces that only seem to be one now that they
        // are levelled: a plane most of which was one before remains one.
        let given: Vec<DVec3> = (0..n).map(|i| if given[i] == DVec3::ZERO { normal[i] } else { given[i] }).collect();
        let before = planes(&given, &mut cluster(&given));
        let mut share: HashMap<u32, f64> = HashMap::new();
        for i in 0..n as u32 {
            *share.entry(flat.find(i)).or_default() += if before[i as usize] { area[i as usize] } else { -area[i as usize] };
        }
        for i in 0..n as u32 {
            genuine[i as usize] |= share[&flat.find(i)] > 0.0;
        }
    }
    let mut region = Dsu::new(n);
    for &(a, b) in &links {
        let same_flat = flat.find(a) == flat.find(b);
        if same_color(a, b) && (same_flat || (smooth(&normal, a, b) && !genuine[a as usize] && !genuine[b as usize])) {
            region.join(a, b);
        }
    }

    let mesh = Mesh { tris: &tris, pts: &pts, normal: &normal, area: &area };
    let label = split_smooth(&mesh, &links, &mut region, diag);

    // --- number regions, sort triangles by region
    let mut number: HashMap<u32, u32> = HashMap::new();
    let face_of: Vec<u32> = (0..n as u32)
        .map(|i| {
            let r = label[i as usize];
            let next = number.len() as u32;
            *number.entry(r).or_insert(next)
        })
        .collect();
    let faces = number.len();
    let mut order: Vec<u32> = (0..n as u32).collect();
    order.sort_by_key(|&i| face_of[i as usize]);

    let mut raw = RawPart { face_start: vec![0], ..Default::default() };
    let mut local: HashMap<u32, u32> = HashMap::new();
    let mut at = 0;
    for f in 0..faces as u32 {
        let begin = at;
        while at < n && face_of[order[at] as usize] == f {
            at += 1;
        }
        let members = &order[begin..at];
        local.clear();
        let base = raw.positions.len() / 3;
        let mut sums: Vec<DVec3> = Vec::new();
        for &t in members {
            let tri = tris[t as usize];
            for k in 0..3 {
                let p = pts[tri[k] as usize];
                let next = local.len() as u32;
                let id = *local.entry(tri[k]).or_insert_with(|| {
                    raw.positions.extend(p.to_array());
                    sums.push(DVec3::ZERO);
                    next
                });
                let (u, v) = (pts[tri[(k + 1) % 3] as usize] - p, pts[tri[(k + 2) % 3] as usize] - p);
                sums[id as usize] += normal[t as usize] * u.angle_between(v);
                raw.indices.push(base as u32 + id);
            }
        }
        raw.normals.extend(sums.iter().flat_map(|n| n.normalize_or_zero().as_vec3().to_array()));
        raw.face_start.push(raw.indices.len() as u32 / 3);
        raw.face_colors.extend(colors.get(members[0] as usize).copied().unwrap_or([0., 0., 0., -1.]));
        let verts: Vec<DVec3> = raw.positions[base * 3..].chunks_exact(3).map(DVec3::from_slice).collect();
        raw.mesh_faces.push(fit_face(&verts, members, &normal, &area, &tris, &pts));
    }

    build_edges(&mut raw, &edges, &face_of, faces, &pts, diag);
    Some(Part::build(raw))
}

/// Triangles thinner than the rounding of the file's coordinates: their corners
/// lie on a line, so that they face anywhere, even backwards, and would join
/// or tear the faces around them. They take over the normal of the surface
/// they lie on, which is the one beyond their longest side. Returns whether
/// there were any.
fn level_needles(tris: &[[u32; 3]], pts: &[DVec3], edges: &HashMap<(u32, u32), [u32; 3]>, area: &[f64], normal: &mut [DVec3], noise: f64) -> bool {
    /// Sides of a triangle, longest first
    fn sides(t: &[u32; 3], pts: &[DVec3]) -> [(f64, u32, u32); 3] {
        let mut s = [0, 1, 2].map(|k| {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            (pts[a as usize].distance(pts[b as usize]), a.min(b), a.max(b))
        });
        s.sort_by(|x, y| y.0.total_cmp(&x.0).then((x.1, x.2).cmp(&(y.1, y.2))));
        s
    }
    let needle: Vec<bool> = tris
        .iter()
        .zip(area)
        .map(|(t, a)| {
            let longest = sides(t, pts)[0].0;
            let altitude = 2.0 * a / longest.max(1e-300);
            altitude < noise && altitude < 0.01 * longest
        })
        .collect();
    let beyond = |i: u32, side: usize| {
        let (_, a, b) = sides(&tris[i as usize], pts)[side];
        edges.get(&(a, b)).filter(|e| e[2] == 2).map(|e| if e[0] == i { e[1] } else { e[0] })
    };
    let original = normal.to_vec();
    let mut any = false;
    for i in (0..tris.len() as u32).filter(|&i| needle[i as usize]) {
        let own = original[i as usize];
        // Needles often lie side by side: on to the first real triangle.
        let mut path = vec![i];
        let mut found = None;
        while let Some(next) = beyond(path[path.len() - 1], 0) {
            if !needle[next as usize] {
                found = Some(next);
                break;
            }
            if path.contains(&next) {
                break;
            }
            path.push(next);
        }
        // Two needles sharing their longest side are a narrow strip, which may
        // well be a surface of its own unless it is folded back or has no area.
        if found.is_none() {
            found = path.iter().flat_map(|&n| [beyond(n, 1), beyond(n, 2)]).flatten().find(|&n| {
                !needle[n as usize] && (own == DVec3::ZERO || own.dot(original[n as usize]) < -0.9)
            });
        }
        if let Some(n) = found {
            normal[i as usize] = original[n as usize];
            any = true;
        }
    }
    any
}

struct Mesh<'a> {
    tris: &'a [[u32; 3]],
    pts: &'a [DVec3],
    normal: &'a [DVec3],
    area: &'a [f64],
}

struct Cylinder {
    axis: DVec3,
    at: DVec3,
    r: f64,
}

impl Mesh<'_> {
    fn corners(&self, t: u32) -> [DVec3; 3] {
        self.tris[t as usize].map(|i| self.pts[i as usize])
    }

    fn vertices(&self, members: &[u32]) -> Vec<DVec3> {
        let mut ids: Vec<u32> = members.iter().flat_map(|&t| self.tris[t as usize]).collect();
        ids.sort_unstable();
        ids.dedup();
        ids.iter().map(|&i| self.pts[i as usize]).collect()
    }

    /// Cylinder with the given axis direction through the corners of `members`.
    fn cylinder(&self, axis: DVec3, members: &[u32]) -> Option<(Cylinder, Vec<[f64; 2]>)> {
        let o = self.corners(members[0])[0];
        let u = axis.any_orthonormal_vector();
        let v = axis.cross(u);
        let flat: Vec<[f64; 2]> = self.vertices(members).iter().map(|p| [(*p - o).dot(u), (*p - o).dot(v)]).collect();
        let (x, y, r) = fit_circle(&flat)?;
        let centred = flat.iter().map(|p| [p[0] - x, p[1] - y]).collect();
        Some((Cylinder { axis, at: o + u * x + v * y, r }, centred))
    }

    fn normal_covariance(&self, members: &[u32], mean: DVec3) -> DMat3 {
        let (mut m, mut total) = (DMat3::ZERO, 0.0);
        for &t in members {
            let (n, a) = (self.normal[t as usize] - mean, self.area[t as usize]);
            m += DMat3::from_cols(n * n.x, n * n.y, n * n.z) * a;
            total += a;
        }
        m * (1.0 / total.max(1e-300))
    }
}

/// Bores and bosses usually run tangentially into fillets, so that smoothness
/// alone does not separate them. Grows cylinders inside such mixed regions and
/// returns the final region id of every triangle.
fn split_smooth(m: &Mesh, links: &[(u32, u32)], region: &mut Dsu, diag: f64) -> Vec<u32> {
    let n = m.tris.len();
    let mut out: Vec<u32> = (0..n as u32).map(|i| region.find(i)).collect();
    let mut around = vec![[u32::MAX; 3]; n];
    let mut pairs: HashMap<u32, Vec<(u32, u32)>> = HashMap::new();
    let mut members: HashMap<u32, Vec<u32>> = HashMap::new();
    for i in 0..n as u32 {
        members.entry(out[i as usize]).or_default().push(i);
    }
    let axial = 0.5f64.to_radians().cos();
    for &(a, b) in links {
        if out[a as usize] != out[b as usize] {
            continue;
        }
        for (x, y) in [(a, b), (b, a)] {
            if let Some(s) = around[x as usize].iter_mut().find(|s| **s == u32::MAX) {
                *s = y;
            }
        }
        if m.normal[a as usize].dot(m.normal[b as usize]) < axial {
            pairs.entry(out[a as usize]).or_default().push((a, b));
        }
    }
    let mut roots: Vec<u32> = pairs.keys().copied().collect();
    roots.sort_unstable();
    // 0: free, otherwise number of the cylinder
    let mut owner = vec![0u32; n];
    let mut found: Vec<(Cylinder, Vec<u32>)> = Vec::new();
    for root in roots {
        let all = &members[&root];
        if all.len() < 12 || fit_face(&m.vertices(all), all, m.normal, m.area, m.tris, m.pts).geometry != Geometry::Freeform {
            continue;
        }
        let mut seeds = pairs.remove(&root).unwrap_or_default();
        // Long facets first: they belong to cylinders rather than to fillets.
        seeds.sort_by(|a, b| {
            let w = |p: &(u32, u32)| m.area[p.0 as usize] + m.area[p.1 as usize];
            w(b).total_cmp(&w(a)).then(a.cmp(b))
        });
        let mut dead: std::collections::HashSet<(u32, u32)> = Default::default();
        for s in seeds {
            if owner[s.0 as usize] != 0 || owner[s.1 as usize] != 0 || dead.contains(&s) {
                continue;
            }
            match grow_cylinder(m, s, &around, &owner, diag) {
                Ok((c, list)) => {
                    found.push((c, list.clone()));
                    list.iter().for_each(|&t| owner[t as usize] = found.len() as u32);
                }
                Err(list) => {
                    // The same facets would only lead to the same failure.
                    let set: std::collections::HashSet<u32> = list.into_iter().collect();
                    for &a in &set {
                        for b in around[a as usize] {
                            if set.contains(&b) {
                                dead.insert((a.min(b), a.max(b)));
                            }
                        }
                    }
                }
            }
        }
    }
    // Strips of bends and fillets look like short cylinders whose neighbours
    // have the same radius but a slightly turned axis.
    let length: Vec<f64> = found
        .iter()
        .map(|(c, list)| {
            let s = list.iter().flat_map(|&t| m.corners(t)).map(|p| (p - c.at).dot(c.axis));
            let (lo, hi) = s.fold((f64::MAX, f64::MIN), |(a, b), x| (a.min(x), b.max(x)));
            hi - lo
        })
        .collect();
    let mut bend = vec![false; found.len()];
    for &(a, b) in links {
        let (x, y) = (owner[a as usize], owner[b as usize]);
        if x != y && x != 0 && y != 0 {
            let (p, q) = (&found[x as usize - 1].0, &found[y as usize - 1].0);
            let d = p.axis.dot(q.axis).abs();
            if (p.r - q.r).abs() < 0.05 * p.r && d < 1f64.to_radians().cos() && d > 35f64.to_radians().cos() {
                // Straight pipes next to a bend are long and stay.
                for (x, y) in [(x as usize - 1, y as usize - 1), (y as usize - 1, x as usize - 1)] {
                    bend[x] |= length[x] < 1.5 * length[y] && length[x] < 2.0 * p.r;
                }
            }
        }
    }
    for o in owner.iter_mut() {
        if *o != 0 && bend[*o as usize - 1] {
            *o = 0;
        }
    }
    // What remains of a split region may have fallen apart.
    let mut rest = Dsu::new(n);
    for &(a, b) in links {
        if out[a as usize] == out[b as usize] && owner[a as usize] == owner[b as usize] {
            rest.join(a, b);
        }
    }
    let mut split = vec![false; n];
    for i in 0..n {
        split[out[i] as usize] |= owner[i] != 0;
    }
    for i in 0..n as u32 {
        if split[out[i as usize] as usize] {
            // Ids beyond the triangle range never collide with region roots.
            out[i as usize] = n as u32 + rest.find(i);
        }
    }
    out
}

/// Grows a cylinder from two neighbouring facets, or returns the failed set.
fn grow_cylinder(m: &Mesh, seed: (u32, u32), around: &[[u32; 3]], owner: &[u32], diag: f64) -> Result<(Cylinder, Vec<u32>), Vec<u32>> {
    let start = vec![seed.0, seed.1];
    let axis = m.normal[seed.0 as usize].cross(m.normal[seed.1 as usize]).normalize_or_zero();
    let Some((mut c, _)) = (axis != DVec3::ZERO).then(|| m.cylinder(axis, &start)).flatten() else { return Err(start) };
    let mut members = start.clone();
    for round in 0..5 {
        // Real cylinder facets are inscribed up to rounding of the file's
        // coordinates; pieces of fillets are not.
        let noise = 3e-6 * diag;
        let tol = 3e-4 * c.r + noise;
        let fits = |t: u32| {
            let q = m.corners(t);
            let longest = q[0].distance(q[1]).max(q[1].distance(q[2])).max(q[2].distance(q[0]));
            let altitude = 2.0 * m.area[t as usize] / longest.max(1e-300);
            m.normal[t as usize].dot(c.axis).abs() < (0.003 + 2.0 * noise / altitude.max(1e-300)).min(0.2)
                && q.iter().all(|p| ((*p - c.at).reject_from_normalized(c.axis).length() - c.r).abs() < tol)
        };
        if c.r > 2.0 * diag || !start.iter().all(|&t| fits(t)) {
            return Err(members);
        }
        let mut seen: std::collections::HashSet<u32> = start.iter().copied().collect();
        let mut next = start.clone();
        let mut i = 0;
        while i < next.len() {
            for t in around[next[i] as usize] {
                if t != u32::MAX && owner[t as usize] == 0 && !seen.contains(&t) && fits(t) {
                    seen.insert(t);
                    next.push(t);
                }
            }
            i += 1;
        }
        let stable = next.len() == members.len();
        members = next;
        if members.len() < 6 {
            return Err(members);
        }
        let axis = eigen(m.normal_covariance(&members, DVec3::ZERO)).1[0];
        let Some((better, flat)) = m.cylinder(axis, &members) else { return Err(members) };
        c = better;
        if stable || round == 4 {
            let mut a: Vec<f64> = flat.iter().map(|p| p[1].atan2(p[0])).collect();
            a.sort_by(f64::total_cmp);
            a.dedup_by(|x, y| (*x - *y).abs() < 1e-3);
            // Short partial pieces are strips of doubly curved fillets.
            let covered = covered_angle(&flat, 0.0, 0.0);
            let along = m.vertices(&members).iter().map(|p| (*p - c.at).dot(c.axis)).fold((f64::MAX, f64::MIN), |(a, b), x| (a.min(x), b.max(x)));
            let ok = a.len() >= 5 && covered > 25f64.to_radians() && (covered > 4.7 || along.1 - along.0 > 0.75 * c.r);
            // Its own fit must confirm the result.
            let e = fit_face(&m.vertices(&members), &members, m.normal, m.area, m.tris, m.pts);
            return if ok && e.geometry == Geometry::Cylinder { Ok((c, members)) } else { Err(members) };
        }
    }
    Err(members)
}

fn fit_face(verts: &[DVec3], members: &[u32], normal: &[DVec3], area: &[f64], tris: &[[u32; 3]], pts: &[DVec3]) -> Entity {
    let total: f64 = members.iter().map(|&t| area[t as usize]).sum();
    let mut centroid = DVec3::ZERO;
    let mut mean = DVec3::ZERO;
    for &t in members {
        let [a, b, c] = tris[t as usize].map(|i| pts[i as usize]);
        centroid += (a + b + c) / 3.0 * area[t as usize];
        mean += normal[t as usize] * area[t as usize];
    }
    centroid = if total > 0.0 { centroid / total } else { verts[0] };
    let mut e = Entity {
        geometry: Geometry::Freeform,
        area: Some(total),
        centroid,
        point: centroid,
        ..Default::default()
    };
    let size = verts.iter().fold(0.0f64, |m, p| m.max(p.distance(centroid)));
    let n = mean.normalize_or_zero();
    if n != DVec3::ZERO && verts.iter().all(|p| (*p - centroid).dot(n).abs() < 1e-3 * size) && mean.length() > 0.999 * total {
        e.geometry = Geometry::Plane;
        e.direction = Some(n);
        return e;
    }
    // Normals of a cylinder are perpendicular to its axis: the axis is the
    // eigenvector of the normal covariance with vanishing eigenvalue.
    let mut cov = DMat3::ZERO;
    for &t in members {
        let n = normal[t as usize];
        cov += DMat3::from_cols(n * n.x, n * n.y, n * n.z) * area[t as usize];
    }
    let (vals, vecs) = eigen(cov * (1.0 / total.max(1e-300)));
    let axis = vecs[0];
    let turned_inwards = |dir: &dyn Fn(DVec3) -> DVec3| {
        let s: f64 = members
            .iter()
            .map(|&t| {
                let [a, b, c] = tris[t as usize].map(|i| pts[i as usize]);
                dir((a + b + c) / 3.0).dot(normal[t as usize]) * area[t as usize]
            })
            .sum();
        s < 0.0
    };
    if vals[0] < 1e-4 && vals[1] > 1e-3 && members.len() >= 4 {
        let u = axis.any_orthonormal_vector();
        let v = axis.cross(u);
        let flat: Vec<[f64; 2]> = verts.iter().map(|p| [(*p - centroid).dot(u), (*p - centroid).dot(v)]).collect();
        if let Some((cx, cy, r)) = fit_circle(&flat) {
            let err = flat.iter().fold(0.0f64, |m, p| m.max(((p[0] - cx).hypot(p[1] - cy) - r).abs()));
            if err < 0.01 * r && r < 50.0 * size {
                let c = centroid + u * cx + v * cy;
                let (lo, hi) = verts.iter().map(|p| (*p - c).dot(axis)).fold((f64::MAX, f64::MIN), |(a, b), x| (a.min(x), b.max(x)));
                e.geometry = Geometry::Cylinder;
                e.radius = Some(r);
                e.point = c + axis * lo;
                e.direction = Some(axis);
                e.axial_length = Some(hi - lo);
                e.angle = Some(covered_angle(&flat, cx, cy));
                e.is_hole = turned_inwards(&|p| (p - c).reject_from_normalized(axis).normalize_or_zero());
                return e;
            }
        }
    }
    if let Some(cone) = fit_cone(verts, members, normal, area, tris, pts) {
        e.geometry = Geometry::Cone;
        let axis = cone.axis;
        let (lo, hi) = verts.iter().map(|p| (*p - cone.apex).dot(axis)).fold((f64::MAX, f64::MIN), |(a, b), x| (a.min(x), b.max(x)));
        e.angle = Some(cone.half);
        e.radius = Some(lo * cone.half.tan());
        e.radius2 = Some(hi * cone.half.tan());
        e.axial_length = Some(hi - lo);
        e.point = cone.apex + axis * lo;
        e.direction = Some(axis);
        e.is_hole = turned_inwards(&|p| (p - e.point).reject_from_normalized(axis).normalize_or_zero());
        return e;
    }
    if vals[0] > 1e-3 && verts.len() >= 8 {
        if let Some((c, r)) = fit_sphere(verts, centroid) {
            let err = verts.iter().fold(0.0f64, |m, p| m.max((p.distance(c) - r).abs()));
            if err < 0.01 * r && r < 50.0 * size {
                e.geometry = Geometry::Sphere;
                e.radius = Some(r);
                e.point = c;
                e.is_hole = turned_inwards(&|p| (p - c).normalize_or_zero());
            }
        }
    }
    e
}

struct Cone {
    apex: DVec3,
    axis: DVec3,
    half: f64,
}

/// All facets of a cone touch its apex and make the same angle with its axis.
fn fit_cone(verts: &[DVec3], members: &[u32], normal: &[DVec3], area: &[f64], tris: &[[u32; 3]], pts: &[DVec3]) -> Option<Cone> {
    if members.len() < 6 {
        return None;
    }
    let m = Mesh { tris, pts, normal, area };
    let total: f64 = members.iter().map(|&t| area[t as usize]).sum();
    let mean = members.iter().map(|&t| normal[t as usize] * area[t as usize]).sum::<DVec3>() / total.max(1e-300);
    let (vals, vecs) = eigen(m.normal_covariance(members, mean));
    if vals[0] > 1e-6 || vals[1] < 1e-3 {
        return None;
    }
    let mut axis = vecs[0];
    let sin = mean.dot(axis).abs();
    // Shallower than 2 degrees is a cylinder, steeper than 88 a plane.
    if !(0.035..0.9994).contains(&sin) {
        return None;
    }
    let o = verts[0];
    let mut a = [[0.0; 4]; 3];
    for &t in members {
        let (n, w) = (normal[t as usize], area[t as usize]);
        let d = n.dot(m.corners(t)[0] - o);
        for i in 0..3 {
            for j in 0..3 {
                a[i][j] += w * n[i] * n[j];
            }
            a[i][3] += w * n[i] * d;
        }
    }
    let apex = o + DVec3::from(solve(a)?);
    let half = sin.asin();
    let height: f64 = verts.iter().map(|p| (*p - apex).dot(axis)).sum();
    if height < 0.0 {
        axis = -axis;
    }
    let size = verts.iter().fold(0.0f64, |s, p| s.max(p.distance(o)));
    // Facets are inscribed: corners lie slightly outside their tangent cone.
    let slope: Vec<f64> = verts
        .iter()
        .filter(|p| p.distance(apex) > 1e-3 * size)
        .map(|p| ((*p - apex).reject_from_normalized(axis).length()).atan2((*p - apex).dot(axis)))
        .collect();
    let average = slope.iter().sum::<f64>() / slope.len().max(1) as f64;
    let fits = slope.len() >= 4 && slope.iter().all(|s| (s - average).abs() < 0.01) && (average - half).abs() < 0.06;
    fits.then_some(Cone { apex, axis, half: average })
}

fn covered_angle(p: &[[f64; 2]], cx: f64, cy: f64) -> f64 {
    let mut a: Vec<f64> = p.iter().map(|q| (q[1] - cy).atan2(q[0] - cx)).collect();
    a.sort_by(f64::total_cmp);
    a.dedup_by(|x, y| (*x - *y).abs() < 1e-6);
    let tau = std::f64::consts::TAU;
    if a.len() < 2 {
        return 0.0;
    }
    let mut gaps: Vec<f64> = a.windows(2).map(|w| w[1] - w[0]).collect();
    gaps.push(a[0] + tau - a[a.len() - 1]);
    gaps.sort_by(f64::total_cmp);
    let (largest, second) = (gaps[gaps.len() - 1], gaps[gaps.len() - 2]);
    // All gaps alike: the facets close the full circle.
    if largest < 1.5 * second + 1e-6 { tau } else { tau - largest }
}

/// Algebraic least-squares circle; exact if the points lie on a circle.
pub fn fit_circle(p: &[[f64; 2]]) -> Option<(f64, f64, f64)> {
    let mut m = [[0.0; 4]; 3];
    for q in p {
        let row = [q[0], q[1], 1.0];
        let rhs = q[0] * q[0] + q[1] * q[1];
        for i in 0..3 {
            for j in 0..3 {
                m[i][j] += row[i] * row[j];
            }
            m[i][3] += row[i] * rhs;
        }
    }
    let x = solve(m)?;
    let (cx, cy) = (x[0] / 2.0, x[1] / 2.0);
    let r2 = x[2] + cx * cx + cy * cy;
    (r2 > 0.0).then(|| (cx, cy, r2.sqrt()))
}

fn fit_sphere(p: &[DVec3], o: DVec3) -> Option<(DVec3, f64)> {
    let mut m = [[0.0; 5]; 4];
    for q in p {
        let q = *q - o;
        let row = [q.x, q.y, q.z, 1.0];
        let rhs = q.length_squared();
        for i in 0..4 {
            for j in 0..4 {
                m[i][j] += row[i] * row[j];
            }
            m[i][4] += row[i] * rhs;
        }
    }
    let x = solve(m)?;
    let c = DVec3::new(x[0], x[1], x[2]) / 2.0;
    let r2 = x[3] + c.length_squared();
    (r2 > 0.0).then(|| (c + o, r2.sqrt()))
}

/// Gaussian elimination with partial pivoting on an N x (N+1) system.
fn solve<const N: usize, const M: usize>(mut m: [[f64; M]; N]) -> Option<[f64; N]> {
    let scale = m.iter().flatten().fold(0.0f64, |a, b| a.max(b.abs()));
    for c in 0..N {
        let p = (c..N).max_by(|&a, &b| m[a][c].abs().total_cmp(&m[b][c].abs()))?;
        if m[p][c].abs() <= scale * 1e-14 {
            return None;
        }
        m.swap(c, p);
        for r in 0..N {
            if r != c {
                let f = m[r][c] / m[c][c];
                for k in c..M {
                    m[r][k] -= f * m[c][k];
                }
            }
        }
    }
    let mut x = [0.0; N];
    for i in 0..N {
        x[i] = m[i][M - 1] / m[i][i];
    }
    Some(x)
}

/// Jacobi eigenvalue iteration for symmetric matrices, ascending eigenvalues.
pub fn eigen(m: DMat3) -> ([f64; 3], [DVec3; 3]) {
    let mut a = m;
    let mut v = DMat3::IDENTITY;
    for _ in 0..32 {
        let (mut p, mut q, mut big) = (0, 1, 0.0);
        for (i, j) in [(0, 1), (0, 2), (1, 2)] {
            if a.col(j)[i].abs() > big {
                (p, q, big) = (i, j, a.col(j)[i].abs());
            }
        }
        if big < 1e-18 {
            break;
        }
        let th = 0.5 * (2.0 * a.col(q)[p]).atan2(a.col(q)[q] - a.col(p)[p]);
        let (s, c) = th.sin_cos();
        let mut r = DMat3::IDENTITY;
        r.col_mut(p)[p] = c;
        r.col_mut(q)[q] = c;
        r.col_mut(q)[p] = s;
        r.col_mut(p)[q] = -s;
        a = r.transpose() * a * r;
        v *= r;
    }
    let mut e = [(a.x_axis.x, v.x_axis), (a.y_axis.y, v.y_axis), (a.z_axis.z, v.z_axis)];
    e.sort_by(|x, y| x.0.total_cmp(&y.0));
    (e.map(|x| x.0), e.map(|x| x.1.normalize_or_zero()))
}

fn build_edges(
    raw: &mut RawPart,
    edges: &HashMap<(u32, u32), [u32; 3]>,
    face_of: &[u32],
    faces: usize,
    pts: &[DVec3],
    diag: f64,
) {
    // Feature segments grouped by the pair of faces they separate.
    let mut groups: HashMap<(u32, u32), Vec<(u32, u32)>> = HashMap::new();
    for (&(a, b), e) in edges {
        let fa = face_of[e[0] as usize];
        let fb = if e[2] == 1 { u32::MAX } else { face_of[e[1] as usize] };
        if fa != fb || e[2] > 2 {
            groups.entry((fa.min(fb), fa.max(fb))).or_default().push((a, b));
        }
    }
    let mut keys: Vec<_> = groups.keys().copied().collect();
    keys.sort_unstable();
    raw.edge_start.push(0);
    let mut face_edges: Vec<Vec<u32>> = vec![Vec::new(); faces];
    let mut corner: HashMap<u32, ()> = HashMap::new();
    for key in keys {
        let mut segs = groups.remove(&key).unwrap_or_default();
        segs.sort_unstable();
        for (line, entity) in chain(&segs, pts).into_iter().flat_map(|l| split_line(l, pts, diag)) {
            let id = raw.edge_start.len() as u32 - 1;
            let p: Vec<DVec3> = line.iter().map(|&i| pts[i as usize]).collect();
            raw.mesh_edges.push(entity);
            raw.edge_points.extend(p.iter().flat_map(|p| p.to_array()));
            raw.edge_start.push(raw.edge_points.len() as u32 / 3);
            for f in [key.0, key.1] {
                if f != u32::MAX && !face_edges[f as usize].contains(&id) {
                    face_edges[f as usize].push(id);
                }
            }
            if line.first() != line.last() {
                corner.insert(line[0], ());
                corner.insert(line[line.len() - 1], ());
            }
        }
    }
    let mut corners: Vec<u32> = corner.into_keys().collect();
    corners.sort_unstable();
    raw.vertices = corners.iter().flat_map(|&i| pts[i as usize].to_array()).collect();
    raw.face_edge_start.push(0);
    for f in face_edges {
        raw.face_edges.extend(f);
        raw.face_edge_start.push(raw.face_edges.len() as u32);
    }
}

/// Joins segments to polylines, splitting at junctions and sharp corners.
fn chain(segs: &[(u32, u32)], pts: &[DVec3]) -> Vec<Vec<u32>> {
    let mut at: HashMap<u32, Vec<usize>> = HashMap::new();
    for (i, s) in segs.iter().enumerate() {
        at.entry(s.0).or_default().push(i);
        at.entry(s.1).or_default().push(i);
    }
    let other = |s: usize, v: u32| if segs[s].0 == v { segs[s].1 } else { segs[s].0 };
    let cos = 35f64.to_radians().cos();
    let is_break = |v: u32| {
        let l = &at[&v];
        if l.len() != 2 {
            return true;
        }
        let p = pts[v as usize];
        let (a, b) = (pts[other(l[0], v) as usize], pts[other(l[1], v) as usize]);
        (p - a).normalize_or_zero().dot((b - p).normalize_or_zero()) < cos
    };
    let mut used = vec![false; segs.len()];
    let mut out = Vec::new();
    let mut walk = |start: u32, first: usize, used: &mut Vec<bool>| {
        let mut line = vec![start];
        let (mut v, mut s) = (start, first);
        loop {
            used[s] = true;
            v = other(s, v);
            line.push(v);
            if v == start || is_break(v) {
                break;
            }
            match at[&v].iter().find(|&&n| !used[n]) {
                Some(&n) => s = n,
                None => break,
            }
        }
        out.push(line);
    };
    let mut starts: Vec<u32> = at.keys().copied().filter(|&v| is_break(v)).collect();
    starts.sort_unstable();
    for v in starts {
        for &s in &at[&v] {
            if !used[s] {
                walk(v, s, &mut used);
            }
        }
    }
    for s in 0..segs.len() {
        if !used[s] {
            walk(segs[s].0, s, &mut used);
        }
    }
    out
}

/// Cuts a smooth polyline where straight stretches and arcs meet, as a CAD
/// system would: `chain` only stops at corners, tangential transitions pass.
fn split_line(line: Vec<u32>, pts: &[DVec3], diag: f64) -> Vec<(Vec<u32>, Entity)> {
    let at = |l: &[u32]| -> Vec<DVec3> { l.iter().map(|&i| pts[i as usize]).collect() };
    let whole = fit_edge(&at(&line), 5);
    if whole.geometry == Geometry::Line || is_arc(&at(&line), diag, NOISE) {
        return vec![(line, whole)];
    }
    let closed = line.first() == line.last();
    let mut l = line.clone();
    let mut pieces = straight_and_curved(&at(&l), diag);
    if closed {
        // Begin at a transition: the chain may start amid an arc.
        if let Some(first) = pieces.first().map(|p| p.1).filter(|_| pieces.len() > 1) {
            l.pop();
            l.rotate_left(first);
            l.push(l[0]);
            pieces = straight_and_curved(&at(&l), diag);
        }
    }
    let out: Vec<(Vec<u32>, Entity)> = pieces
        .iter()
        .map(|&(a, b)| {
            let p = at(&l[a..=b]);
            (l[a..=b].to_vec(), fit_edge(&p, if is_arc(&p, diag, NOISE) { 4 } else { 5 }))
        })
        .collect();
    // A coarse or damaged circle must not fall apart into chords.
    let clean = |(i, e): &(Vec<u32>, Entity)| e.geometry == Geometry::Line || is_arc(&at(i), diag, NOISE);
    if out.len() < 2 || (whole.geometry == Geometry::Circle && !out.iter().all(clean)) {
        return vec![(line, whole)];
    }
    out
}

/// Vertices of a tessellated arc lie on it but for rounding. Approximations of
/// other curves are followed up to `GROW` and then show as not being `NOISE`.
const NOISE: f64 = 2e-5;
const GROW: f64 = 2e-4;

/// At least three chords bending the same way, on a circle within `tolerance`.
fn is_arc(p: &[DVec3], diag: f64, tolerance: f64) -> bool {
    if p.len() < 4 {
        return false;
    }
    let o = p[0];
    let bends = p.windows(3).map(|w| (w[1] - w[0]).cross(w[2] - w[1]));
    let n = bends.clone().sum::<DVec3>().normalize_or_zero();
    if n == DVec3::ZERO || bends.clone().any(|b| b.dot(n) <= 0.0) {
        return false;
    }
    let u = n.any_orthonormal_vector();
    let v = n.cross(u);
    let flat: Vec<[f64; 2]> = p.iter().map(|q| [(*q - o).dot(u), (*q - o).dot(v)]).collect();
    let Some((cx, cy, r)) = fit_circle(&flat) else { return false };
    let limit = tolerance * r.min(diag) + 1e-6 * diag;
    r < 100.0 * diag
        && p.iter().all(|q| (*q - o).dot(n).abs() < limit)
        && flat.iter().all(|q| ((q[0] - cx).hypot(q[1] - cy) - r).abs() < limit)
}

/// Index ranges (inclusive, sharing their ends) of straight and curved pieces.
fn straight_and_curved(p: &[DVec3], diag: f64) -> Vec<(usize, usize)> {
    // Collinear segments first
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut a = 0;
    while a + 1 < p.len() {
        let mut b = a + 1;
        while b + 1 < p.len() {
            let d = p[b + 1] - p[a];
            let limit = (1e-6 * diag).min(1e-3 * d.length()).max(1e-4 * d.length());
            let axis = d.normalize_or_zero();
            if axis == DVec3::ZERO || p[a + 1..=b].iter().any(|q| (*q - p[a]).reject_from_normalized(axis).length() > limit) {
                break;
            }
            b += 1;
        }
        runs.push((a, b));
        a = b;
    }
    let closed = p[0] == p[p.len() - 1];
    let length: Vec<f64> = runs.iter().map(|r| p[r.0].distance(p[r.1])).collect();
    // A straight stretch stands out from the chords of the arcs next to it.
    let straight = |i: usize| {
        let n = runs.len();
        let before = if i > 0 { length[i - 1] } else if closed { length[n - 1] } else { 0.0 };
        let after = if i + 1 < n { length[i + 1] } else if closed { length[0] } else { 0.0 };
        n == 1 || length[i] > 2.5 * before.max(after)
    };
    let mut out = Vec::new();
    let mut open: Option<usize> = None;
    for (i, r) in runs.iter().enumerate() {
        if straight(i) {
            if let Some(from) = open.take() {
                arcs(p, from, r.0, diag, &mut out);
            }
            out.push(*r);
        } else {
            open.get_or_insert(r.0);
        }
    }
    if let Some(from) = open {
        arcs(p, from, p.len() - 1, diag, &mut out);
    }
    out
}

/// Divides a curved stretch into arcs with at most single chords in between.
/// Anything else is one free curve.
fn arcs(p: &[DVec3], from: usize, to: usize, diag: f64, out: &mut Vec<(usize, usize)>) {
    // Even chords that bend like one circle are one, if only roughly exported.
    let mut chords: Vec<f64> = p[from..=to].windows(2).map(|w| w[0].distance(w[1])).collect();
    chords.sort_by(f64::total_cmp);
    if chords[chords.len() - 1] < 1.3 * chords[chords.len() / 2] && is_arc(&p[from..=to], diag, 0.005) {
        out.push((from, to));
        return;
    }
    let mut found: Vec<(usize, usize)> = Vec::new();
    let (mut a, mut loose) = (from, 0);
    while a < to {
        let mut b = a + 3;
        if b <= to && is_arc(&p[a..=b], diag, GROW) {
            while b < to && is_arc(&p[a..=b + 1], diag, GROW) {
                b += 1;
            }
            // The last chord may belong to what follows: a tangent hardly leaves the circle.
            while b > a + 3 && !is_arc(&p[a..=b], diag, NOISE) && is_arc(&p[a..b], diag, NOISE) {
                b -= 1;
            }
            if !is_arc(&p[a..=b], diag, NOISE) {
                out.push((from, to));
                return;
            }
        } else {
            b = a + 1;
            loose += 1;
        }
        found.push((a, b));
        a = b;
    }
    let single = |r: &(usize, usize)| r.1 == r.0 + 1;
    let lone = found.windows(2).all(|w| !(single(&w[0]) && single(&w[1])));
    if lone && loose < found.len() {
        out.extend(found);
    } else {
        out.push((from, to));
    }
}

/// `min`: vertices needed to call it a circle.
fn fit_edge(p: &[DVec3], min: usize) -> Entity {
    let length: f64 = p.windows(2).map(|w| w[0].distance(w[1])).sum();
    let (start, end) = (p[0], p[p.len() - 1]);
    let centroid = p.windows(2).map(|w| (w[0] + w[1]) * 0.5 * w[0].distance(w[1])).sum::<DVec3>() / length.max(1e-300);
    let mut e = Entity {
        geometry: Geometry::Curve,
        length: Some(length),
        centroid,
        point: centroid,
        start: Some(start),
        end: Some(end),
        ..Default::default()
    };
    let d = (end - start).normalize_or_zero();
    if d != DVec3::ZERO && p.iter().all(|q| (*q - start).reject_from_normalized(d).length() < 1e-4 * length) {
        e.geometry = Geometry::Line;
        e.direction = Some(d);
        return e;
    }
    if p.len() >= min {
        let mut n = DVec3::ZERO;
        for w in p.windows(2) {
            n += (w[0] - centroid).cross(w[1] - centroid);
        }
        let n = n.normalize_or_zero();
        if n != DVec3::ZERO && p.iter().all(|q| (*q - centroid).dot(n).abs() < 1e-3 * length) {
            let u = n.any_orthonormal_vector();
            let v = n.cross(u);
            let flat: Vec<[f64; 2]> = p.iter().map(|q| [(*q - centroid).dot(u), (*q - centroid).dot(v)]).collect();
            if let Some((cx, cy, r)) = fit_circle(&flat) {
                let err = flat.iter().fold(0.0f64, |m, q| m.max(((q[0] - cx).hypot(q[1] - cy) - r).abs()));
                if err < 0.005 * r && r < 20.0 * length {
                    e.geometry = Geometry::Circle;
                    e.radius = Some(r);
                    e.point = centroid + u * cx + v * cy;
                    e.direction = Some(n);
                    let closed = start == end;
                    let angle = if closed { std::f64::consts::TAU } else { covered_angle(&flat, cx, cy) };
                    e.angle = Some(angle);
                    // The polygon is inscribed: report the arc length.
                    e.length = Some(r * angle);
                }
            }
        }
    }
    e
}

#[cfg(test)]
mod tests {
    use super::*;

    fn soup(tris: Vec<[DVec3; 3]>) -> Soup {
        Soup {
            positions: tris.iter().flatten().copied().collect(),
            triangles: (0..tris.len() as u32).map(|i| [i * 3, i * 3 + 1, i * 3 + 2]).collect(),
            colors: vec![],
        }
    }

    fn cylinder(r: f64, h: f64, n: usize) -> Vec<[DVec3; 3]> {
        let p = |i: usize, z: f64| {
            let a = i as f64 / n as f64 * std::f64::consts::TAU;
            DVec3::new(r * a.cos(), r * a.sin(), z)
        };
        (0..n)
            .flat_map(|i| {
                [
                    [p(i, 0.), p(i + 1, 0.), p(i + 1, h)],
                    [p(i, 0.), p(i + 1, h), p(i, h)],
                    [DVec3::ZERO, p(i + 1, 0.), p(i, 0.)],
                    [DVec3::Z * h, p(i, h), p(i + 1, h)],
                ]
            })
            .collect()
    }

    #[test]
    fn box_has_six_planes_and_twelve_lines() {
        let p = build_part(&soup(crate::bvh::tests::cuboid(DVec3::ZERO, DVec3::new(1., 2., 3.)))).unwrap();
        assert_eq!(p.face_count(), 6);
        assert!(p.mesh_faces.iter().all(|f| f.geometry == Geometry::Plane));
        assert_eq!(p.mesh_edges.len(), 12);
        assert_eq!(p.vertices.len(), 8 * 3);
        let m = crate::mass::mesh_props(&p);
        assert!(m.closed && (m.volume - 6.0).abs() < 1e-5 && (m.area - 22.0).abs() < 1e-5);
        // I_xx = m/12 (b² + c²)
        assert!((m.inertia[0] - 6.0 / 12.0 * 13.0).abs() < 1e-4);
    }

    /// Rounded coordinates turn thin triangles at a rim over or leave them
    /// without area. The plate is still one plane on either side.
    #[test]
    fn needles_neither_tear_nor_join_faces() {
        // Points along one side of a 100 × 60 × 2 plate, slightly off the line
        for off in [[0.0, 0.0, 0.0], [3e-5, -3e-5, 0.0], [-3e-5, 3e-5, 3e-5]] {
            let mut rim = vec![[0.0, 0.0]];
            rim.extend(off.iter().enumerate().map(|(i, d)| [25.0 * (i + 1) as f64, *d]));
            rim.extend([[100.0, 0.0], [100.0, 60.0], [0.0, 60.0]]);
            let p = |i: usize, z: f64| DVec3::new(rim[i % rim.len()][0], rim[i % rim.len()][1], z);
            // All points of the side hang on needles between its two ends.
            let cap = [[0, 4, 5], [0, 5, 6], [0, 1, 4], [1, 2, 4], [2, 3, 4]];
            let mut t = Vec::new();
            for [a, b, c] in cap {
                t.push([p(a, 2.0), p(b, 2.0), p(c, 2.0)]);
                t.push([p(a, 0.0), p(c, 0.0), p(b, 0.0)]);
            }
            for i in 0..rim.len() {
                t.push([p(i, 0.0), p(i + 1, 0.0), p(i + 1, 2.0)]);
                t.push([p(i, 0.0), p(i + 1, 2.0), p(i, 2.0)]);
            }
            let part = build_part(&soup(t)).unwrap();
            assert!(part.mesh_faces.iter().all(|f| f.geometry == Geometry::Plane), "{off:?}");
            let caps = part.mesh_faces.iter().filter(|f| f.direction.unwrap().z.abs() > 0.99).count();
            assert_eq!((caps, part.face_count()), (2, 6), "{off:?}");
        }
    }

    #[test]
    fn cylinder_is_recognised() {
        let p = build_part(&soup(cylinder(7.5, 20.0, 48))).unwrap();
        assert_eq!(p.face_count(), 3);
        let c = p.mesh_faces.iter().find(|f| f.geometry == Geometry::Cylinder).unwrap();
        assert!((c.radius.unwrap() - 7.5).abs() < 1e-9);
        assert!((c.axial_length.unwrap() - 20.0).abs() < 1e-9);
        assert!((c.angle.unwrap() - std::f64::consts::TAU).abs() < 1e-9);
        assert!(!c.is_hole);
        assert_eq!(p.mesh_edges.iter().filter(|e| e.geometry == Geometry::Circle).count(), 2);
    }

    /// Hollow boss: bore and outside run tangentially into quarter-round fillets.
    #[test]
    fn cylinders_are_separated_from_fillets() {
        // Profile (radius, z): bore r = 5, outside r = 12, 2 mm fillets on top.
        let mut profile = vec![[5.0, 0.0], [5.0, 18.0]];
        profile.extend((1..=6).map(|i| {
            let a = i as f64 / 6.0 * std::f64::consts::FRAC_PI_2;
            [7.0 - 2.0 * a.cos(), 18.0 + 2.0 * a.sin()]
        }));
        profile.extend((0..=6).map(|i| {
            let a = i as f64 / 6.0 * std::f64::consts::FRAC_PI_2;
            [10.0 + 2.0 * a.sin(), 18.0 + 2.0 * a.cos()]
        }));
        profile.push([12.0, 0.0]);
        let k = 48;
        let p = |i: usize, j: usize| {
            let (a, [r, z]) = (i as f64 / k as f64 * std::f64::consts::TAU, profile[j % profile.len()]);
            DVec3::new(r * a.cos(), r * a.sin(), z)
        };
        let mut t = Vec::new();
        for i in 0..k {
            for j in 0..profile.len() {
                t.push([p(i, j), p(i + 1, j + 1), p(i + 1, j)]);
                t.push([p(i, j), p(i, j + 1), p(i + 1, j + 1)]);
            }
        }
        let part = build_part(&soup(t)).unwrap();
        let mut c: Vec<_> = part.mesh_faces.iter().filter(|f| f.geometry == Geometry::Cylinder).collect();
        c.sort_by(|a, b| a.radius.unwrap().total_cmp(&b.radius.unwrap()));
        assert_eq!(c.len(), 2, "{:?}", part.mesh_faces.iter().map(|f| (f.geometry, f.radius, f.axial_length, f.angle)).collect::<Vec<_>>());
        for (c, r) in c.iter().zip([5.0, 12.0]) {
            assert!((c.radius.unwrap() - r).abs() < 1e-9 && (c.axial_length.unwrap() - 18.0).abs() < 1e-9);
        }
    }

    #[test]
    fn torus_is_not_mistaken_for_cylinders() {
        let (k, l) = (36, 24);
        let p = |i: usize, j: usize| {
            let (a, b) = (i as f64 / k as f64 * std::f64::consts::TAU, j as f64 / l as f64 * std::f64::consts::TAU);
            let r = 20.0 + 5.0 * b.cos();
            DVec3::new(r * a.cos(), r * a.sin(), 5.0 * b.sin())
        };
        let t = (0..k).flat_map(|i| (0..l).flat_map(move |j| [(i, j, 0), (i, j, 1)])).map(|(i, j, h)| {
            if h == 0 { [p(i, j), p(i + 1, j), p(i + 1, j + 1)] } else { [p(i, j), p(i + 1, j + 1), p(i, j + 1)] }
        });
        let part = build_part(&soup(t.collect())).unwrap();
        assert!(part.mesh_faces.iter().all(|f| f.geometry == Geometry::Freeform));
    }

    #[test]
    fn cone_is_recognised() {
        let k = 48;
        let p = |i: usize, r: f64, z: f64| {
            let a = i as f64 / k as f64 * std::f64::consts::TAU;
            DVec3::new(r * a.cos(), r * a.sin(), z)
        };
        let mut t = Vec::new();
        for i in 0..k {
            t.push([p(i, 5., 0.), p(i + 1, 5., 0.), p(i + 1, 8., 3.)]);
            t.push([p(i, 5., 0.), p(i + 1, 8., 3.), p(i, 8., 3.)]);
            t.push([DVec3::ZERO, p(i + 1, 5., 0.), p(i, 5., 0.)]);
            t.push([DVec3::Z * 3., p(i, 8., 3.), p(i + 1, 8., 3.)]);
        }
        let part = build_part(&soup(t)).unwrap();
        let c = part.mesh_faces.iter().find(|f| f.geometry == Geometry::Cone).expect("cone");
        let mut r = [c.radius.unwrap(), c.radius2.unwrap()];
        r.sort_by(f64::total_cmp);
        assert!((c.angle.unwrap().to_degrees() - 45.0).abs() < 1e-6, "{:?}", c.angle);
        assert!((r[0] - 5.0).abs() < 1e-6 && (r[1] - 8.0).abs() < 1e-6 && !c.is_hole);
    }

    /// Prism over a closed outline, without its caps' diagonals mattering.
    fn prism(outline: &[[f64; 2]], h: f64) -> Part {
        let n = outline.len();
        let p = |i: usize, z: f64| DVec3::new(outline[i % n][0], outline[i % n][1], z);
        let t = (0..n)
            .flat_map(|i| {
                [
                    [p(i, 0.), p(i + 1, 0.), p(i + 1, h)],
                    [p(i, 0.), p(i + 1, h), p(i, h)],
                    [DVec3::ZERO, p(i + 1, 0.), p(i, 0.)],
                    [DVec3::Z * h, p(i, h), p(i + 1, h)],
                ]
            })
            .collect();
        build_part(&soup(t)).unwrap()
    }

    fn arc(c: [f64; 2], r: f64, from: f64, to: f64, n: usize) -> impl Iterator<Item = [f64; 2]> {
        (0..=n).map(move |i| {
            let a = (from + (to - from) * i as f64 / n as f64).to_radians();
            // Single precision, as in an STL file
            [(c[0] + r * a.cos()) as f32 as f64, (c[1] + r * a.sin()) as f32 as f64]
        })
    }

    fn top_edges(p: &Part, h: f64) -> Vec<&Entity> {
        p.mesh_edges.iter().filter(|e| (e.centroid.z - h).abs() < 1e-6).collect()
    }

    /// The straight stretches between the fillets are edges of their own,
    /// however short and wherever the chain happens to begin.
    #[test]
    fn edges_end_where_lines_meet_arcs() {
        for shift in [0, 5, 17] {
            let (x, y, r) = (10.0, 1.6, 3.0);
            let mut o: Vec<[f64; 2]> = Vec::new();
            for (c, a) in [([x, y], 0.0), ([-x, y], 90.0), ([-x, -y], 180.0), ([x, -y], 270.0)] {
                o.extend(arc(c, r, a, a + 90.0, 12));
            }
            o.rotate_left(shift);
            let p = prism(&o, 4.0);
            let e = top_edges(&p, 4.0);
            let mut lines: Vec<f64> = e.iter().filter(|e| e.geometry == Geometry::Line).map(|e| e.length.unwrap()).collect();
            lines.sort_by(f64::total_cmp);
            assert_eq!(lines.len(), 4, "{:?}", e.iter().map(|e| (e.geometry, e.length)).collect::<Vec<_>>());
            for (l, want) in lines.iter().zip([3.2, 3.2, 20.0, 20.0]) {
                assert!((l - want).abs() < 1e-5);
            }
            let arcs: Vec<_> = e.iter().filter(|e| e.geometry == Geometry::Circle).collect();
            assert_eq!((arcs.len(), e.len()), (4, 8));
            assert!(arcs.iter().all(|a| (a.radius.unwrap() - r).abs() < 1e-4 && (a.angle.unwrap().to_degrees() - 90.0).abs() < 0.01));
        }
    }

    /// Arcs of different radius that touch each other without a line between.
    #[test]
    fn edges_end_where_arcs_meet() {
        // Four-centre oval: radii 15 and 5, common tangents
        let a = (10f64 / 10.0).atan().to_degrees();
        let big = 10.0 * 2f64.sqrt() + 5.0;
        let mut o: Vec<[f64; 2]> = Vec::new();
        for (c, r, from, to) in [
            ([10.0, 0.0], 5.0, -a, a),
            ([0.0, -10.0], big, a, 180.0 - a),
            ([-10.0, 0.0], 5.0, 180.0 - a, 180.0 + a),
            ([0.0, 10.0], big, 180.0 + a, 360.0 - a),
        ] {
            o.extend(arc(c, r, from, to, 18).take(18));
        }
        let p = prism(&o, 4.0);
        let e = top_edges(&p, 4.0);
        assert_eq!(e.len(), 4, "{:?}", e.iter().map(|e| (e.geometry, e.radius)).collect::<Vec<_>>());
        let mut r: Vec<f64> = e.iter().filter_map(|e| e.radius).collect();
        r.sort_by(f64::total_cmp);
        assert!((r[0] - 5.0).abs() < 1e-3 && (r[3] - big).abs() < 1e-3, "{r:?}");
    }

    #[test]
    fn rough_arcs_stay_whole() {
        // Quarter round with 0.2 % error, and one of two chords only
        let mut o: Vec<[f64; 2]> = arc([0.0, 0.0], 2.0, 0.0, 90.0, 8).collect();
        for (i, q) in o.iter_mut().enumerate().skip(1).take(7) {
            let k = if i % 2 == 0 { 1.002 } else { 0.999 };
            *q = [q[0] * k, q[1] * k];
        }
        o.extend([[-6.0, 2.0], [-6.0, -4.0], [2.0, -4.0]]);
        let p = prism(&o, 4.0);
        let e = top_edges(&p, 4.0);
        let round: Vec<_> = e.iter().filter(|e| e.geometry == Geometry::Circle).collect();
        assert!(round.len() == 1 && (round[0].radius.unwrap() - 2.0).abs() < 0.01, "{e:?}");
        assert_eq!(split_line(vec![0, 1, 2], &[DVec3::ZERO, DVec3::X, DVec3::new(1.9, 0.4, 0.0)], 10.0).len(), 1);
    }

    #[test]
    fn free_curves_and_circles_stay_whole() {
        let ellipse: Vec<[f64; 2]> = (0..72).map(|i| (i as f64 * 5f64.to_radians()).sin_cos()).map(|(s, c)| [20.0 * c, 12.0 * s]).collect();
        let p = prism(&ellipse, 4.0);
        assert_eq!(top_edges(&p, 4.0).len(), 1);
        let p = prism(&arc([0.0, 0.0], 9.0, 0.0, 355.0, 71).collect::<Vec<_>>(), 4.0);
        let e = top_edges(&p, 4.0);
        assert!(e.len() == 1 && e[0].geometry == Geometry::Circle);
    }

    #[test]
    fn degenerate_input_is_rejected() {
        assert!(build_part(&Soup::default()).is_none());
        assert!(build_part(&soup(vec![[DVec3::ONE; 3]])).is_none());
        assert!(build_part(&soup(vec![[DVec3::NAN; 3]])).is_none());
    }
}
