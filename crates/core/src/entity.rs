//! Geometric descriptors of faces, edges and points, and relations between them.

use glam::{DAffine3, DVec3};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Geometry {
    Plane,
    Cylinder,
    Cone,
    Sphere,
    Torus,
    Freeform,
    Line,
    Circle,
    Ellipse,
    Curve,
    Vertex,
    #[default]
    Point,
}

/// Analytic description of a picked element. For B-rep parts the values come
/// from the CAD kernel (`exact == true`), for meshes from fitted primitives.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Entity {
    pub geometry: Geometry,
    pub exact: bool,
    pub area: Option<f64>,
    pub length: Option<f64>,
    pub perimeter: Option<f64>,
    pub radius: Option<f64>,
    pub radius2: Option<f64>,
    /// Arc angle of circles and cylinders, half angle of cones.
    pub angle: Option<f64>,
    pub axial_length: Option<f64>,
    pub point: DVec3,
    pub direction: Option<DVec3>,
    pub centroid: DVec3,
    pub start: Option<DVec3>,
    pub end: Option<DVec3>,
    pub is_hole: bool,
}

impl Entity {
    pub fn at_point(p: DVec3, exact: bool) -> Self {
        Self { geometry: Geometry::Point, exact, point: p, centroid: p, ..Default::default() }
    }

    /// Transforms into world space. Scalars are only scaled for uniform scales.
    pub fn transformed(&self, m: &DAffine3) -> Self {
        let scale = m.matrix3.determinant().abs().cbrt();
        let s = |v: Option<f64>, p: i32| v.map(|v| v * scale.powi(p));
        Self {
            area: s(self.area, 2),
            length: s(self.length, 1),
            perimeter: s(self.perimeter, 1),
            radius: s(self.radius, 1),
            radius2: s(self.radius2, 1),
            axial_length: s(self.axial_length, 1),
            point: m.transform_point3(self.point),
            direction: self.direction.map(|d| m.transform_vector3(d).normalize_or_zero()),
            centroid: m.transform_point3(self.centroid),
            start: self.start.map(|p| m.transform_point3(p)),
            end: self.end.map(|p| m.transform_point3(p)),
            ..self.clone()
        }
    }

    fn is_axial(&self) -> bool {
        self.direction.is_some()
            && matches!(
                self.geometry,
                Geometry::Cylinder | Geometry::Cone | Geometry::Torus | Geometry::Circle | Geometry::Ellipse
            )
    }

    fn is_line_like(&self) -> bool {
        self.geometry == Geometry::Line || self.is_axial()
    }

    fn has_center(&self) -> bool {
        self.is_axial() || matches!(self.geometry, Geometry::Sphere)
    }
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Span {
    pub value: f64,
    pub a: DVec3,
    pub b: DVec3,
}

impl Span {
    pub fn new(a: DVec3, b: DVec3) -> Self {
        Self { value: a.distance(b), a, b }
    }
}

/// Derived quantities between two elements, in world space.
#[derive(Debug, Clone, Serialize, Default)]
pub struct Relation {
    /// Acute angle in radians (0..=π/2) between directions; planes count by normal.
    pub angle: Option<f64>,
    pub parallel: bool,
    pub perpendicular: bool,
    /// Perpendicular distance between parallel planes / plane and parallel line or point.
    pub normal_distance: Option<Span>,
    /// Shortest distance between two axes or lines.
    pub axis_distance: Option<Span>,
    /// Distance between centres (circles, spheres).
    pub center_distance: Option<Span>,
}

const PARALLEL_EPS: f64 = 1e-6;

pub fn relate(a: &Entity, b: &Entity) -> Relation {
    let mut r = Relation::default();
    if let (Some(da), Some(db)) = (a.direction, b.direction) {
        // The angle between a plane and an axis is measured against the plane.
        let sin = da.cross(db).length();
        let cos = da.dot(db).abs();
        let between = sin.atan2(cos);
        let mixed = (a.geometry == Geometry::Plane) != (b.geometry == Geometry::Plane);
        let angle = if mixed { std::f64::consts::FRAC_PI_2 - between } else { between };
        r.angle = Some(angle);
        r.parallel = angle.abs() < PARALLEL_EPS;
        r.perpendicular = (angle - std::f64::consts::FRAC_PI_2).abs() < PARALLEL_EPS;
    }
    let point_like = |e: &Entity| matches!(e.geometry, Geometry::Point | Geometry::Vertex | Geometry::Sphere);
    for (plane, other, swap) in [(a, b, false), (b, a, true)] {
        if plane.geometry != Geometry::Plane || r.normal_distance.is_some() {
            continue;
        }
        if point_like(other) || (r.parallel && (other.geometry == Geometry::Plane || other.is_line_like())) {
            let n = plane.direction.unwrap_or(DVec3::Z);
            let q = if other.geometry == Geometry::Plane { other.centroid } else { other.point };
            let foot = q - n * (q - plane.point).dot(n);
            r.normal_distance = Some(if swap { Span::new(q, foot) } else { Span::new(foot, q) });
        }
    }
    if a.is_line_like() && b.is_line_like() {
        let (da, db) = (a.direction.unwrap(), b.direction.unwrap());
        r.axis_distance = Some(line_line(a.point, da, b.point, db));
    } else if a.is_line_like() && point_like(b) {
        let d = a.direction.unwrap();
        r.axis_distance = Some(Span::new(a.point + d * (b.point - a.point).dot(d), b.point));
    } else if b.is_line_like() && point_like(a) {
        let d = b.direction.unwrap();
        r.axis_distance = Some(Span::new(a.point, b.point + d * (a.point - b.point).dot(d)));
    }
    let centre = |e: &Entity| e.has_center() || point_like(e);
    let anchored = |e: &Entity| {
        matches!(e.geometry, Geometry::Circle | Geometry::Ellipse | Geometry::Sphere | Geometry::Torus)
            || (point_like(e))
    };
    if centre(a) && centre(b) && anchored(a) && anchored(b) && !(is_point(a) && is_point(b)) {
        r.center_distance = Some(Span::new(a.point, b.point));
    }
    r
}

fn is_point(e: &Entity) -> bool {
    matches!(e.geometry, Geometry::Point | Geometry::Vertex)
}

fn line_line(p: DVec3, u: DVec3, q: DVec3, v: DVec3) -> Span {
    let w = p - q;
    let b = u.dot(v);
    let den = 1.0 - b * b;
    if den < 1e-14 {
        // Parallel: drop q's perpendicular onto the first line.
        let s = (q - p).dot(u);
        return Span::new(p + u * s, q);
    }
    let (d, e) = (u.dot(w), v.dot(w));
    let s = (b * e - d) / den;
    let t = (e - b * d) / den;
    Span::new(p + u * s, q + v * t)
}

/// Angle at `apex` spanned by two further points.
pub fn three_point_angle(a: DVec3, apex: DVec3, b: DVec3) -> Option<f64> {
    let (u, v) = (a - apex, b - apex);
    if u.length_squared() < 1e-24 || v.length_squared() < 1e-24 {
        return None;
    }
    Some(u.cross(v).length().atan2(u.dot(v)))
}

/// Circle through three points: (centre, radius, axis).
pub fn circle_through(a: DVec3, b: DVec3, c: DVec3) -> Option<(DVec3, f64, DVec3)> {
    let (u, v) = (b - a, c - a);
    let n = u.cross(v);
    let n2 = n.length_squared();
    if n2 < 1e-20 * u.length_squared() * v.length_squared() || n2 == 0.0 {
        return None;
    }
    let centre = a + (n.cross(u) * v.length_squared() + v.cross(n) * u.length_squared()) / (2.0 * n2);
    Some((centre, centre.distance(a), n / n2.sqrt()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plane(p: DVec3, n: DVec3) -> Entity {
        Entity { geometry: Geometry::Plane, point: p, centroid: p, direction: Some(n), ..Default::default() }
    }
    fn cyl(p: DVec3, d: DVec3) -> Entity {
        Entity { geometry: Geometry::Cylinder, point: p, centroid: p, direction: Some(d), ..Default::default() }
    }

    #[test]
    fn parallel_planes_and_angles() {
        let r = relate(&plane(DVec3::ZERO, DVec3::Z), &plane(DVec3::new(5., 3., 12.5), -DVec3::Z));
        assert!(r.parallel);
        assert!((r.normal_distance.unwrap().value - 12.5).abs() < 1e-12);
        let n = DVec3::new(0., 1., 1.).normalize();
        let r = relate(&plane(DVec3::ZERO, DVec3::Z), &plane(DVec3::ZERO, n));
        assert!((r.angle.unwrap().to_degrees() - 45.0).abs() < 1e-9);
        assert!(r.normal_distance.is_none());
    }

    #[test]
    fn axes() {
        let r = relate(&cyl(DVec3::ZERO, DVec3::Z), &cyl(DVec3::new(30., 40., 99.), DVec3::Z));
        assert!((r.axis_distance.unwrap().value - 50.0).abs() < 1e-12);
        let r = relate(&cyl(DVec3::ZERO, DVec3::Z), &cyl(DVec3::new(7., 0., 0.), DVec3::Y));
        assert!((r.axis_distance.unwrap().value - 7.0).abs() < 1e-12);
        assert!(r.perpendicular);
        // An axis normal to a plane encloses 90° with it.
        let r = relate(&cyl(DVec3::ZERO, DVec3::Z), &plane(DVec3::ZERO, DVec3::Z));
        assert!(r.perpendicular && !r.parallel);
    }

    #[test]
    fn circle_from_points() {
        let (c, r, _) = circle_through(DVec3::X * 3.0, DVec3::Y * 3.0, -DVec3::X * 3.0).unwrap();
        assert!(c.length() < 1e-12 && (r - 3.0).abs() < 1e-12);
        assert!(circle_through(DVec3::ZERO, DVec3::X, DVec3::X * 2.0).is_none());
    }
}
