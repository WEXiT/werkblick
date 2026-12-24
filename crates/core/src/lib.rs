//! Geometry core of Werkblick.
//!
//! Pure Rust, no I/O besides reading import files, no knowledge of HTTP or of
//! the CAD kernel. Lengths are millimetres, angles radians unless noted.

pub mod assemble;
pub mod bvh;
pub mod container;
pub mod entity;
pub mod export;
pub mod import;
pub mod mass;
pub mod model;
pub mod obb;
pub mod section;
pub mod segment;
pub mod thickness;
pub mod words;

pub use entity::{Entity, Geometry};
pub use glam::{DAffine3, DMat3, DVec2, DVec3};
pub use model::{Document, Node, Part, SceneFile};

