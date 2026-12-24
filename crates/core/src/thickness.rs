//! Wall thickness and clearance at a point, on tessellated geometry.

use crate::bvh::Bvh;
use glam::DVec3;

/// Distance from surface point `p` with outward normal `n` to the opposite
/// wall. Only exits count: the opposite wall faces away from the ray origin.
pub fn wall(bvh: &Bvh, p: DVec3, n: DVec3) -> Option<f64> {
    let eps = bvh.bounds().diagonal() * 1e-7;
    bvh.ray(p, -n, eps, f64::INFINITY, |h| h.normal.dot(-n) > 1e-6).map(|h| h.t)
}

/// Free space in front of the surface point until the next surface.
pub fn clearance(bvh: &Bvh, p: DVec3, n: DVec3) -> Option<f64> {
    let eps = bvh.bounds().diagonal() * 1e-7;
    bvh.ray(p, n, eps, f64::INFINITY, |h| h.normal.dot(n) < -1e-6).map(|h| h.t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bvh::tests::cuboid;

    #[test]
    fn plate_and_gap() {
        let mut t = cuboid(DVec3::ZERO, DVec3::new(100., 100., 3.));
        t.extend(cuboid(DVec3::new(0., 0., 8.), DVec3::new(100., 100., 9.)));
        let b = Bvh::new(t);
        let p = DVec3::new(50., 51., 3.);
        assert!((wall(&b, p, DVec3::Z).unwrap() - 3.0).abs() < 1e-9);
        assert!((clearance(&b, p, DVec3::Z).unwrap() - 5.0).abs() < 1e-9);
        assert!(clearance(&b, DVec3::new(50., 51., 9.), DVec3::Z).is_none());
    }
}
