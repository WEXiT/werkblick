//! Requests to the CAD kernel, which owns the exact geometry.

use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use werkblick_core::entity::Entity;
use werkblick_core::mass::MassProps;

/// Same values as in the kernel bridge.
pub const KIND_FACE: u8 = 0;
pub const KIND_EDGE: u8 = 1;
pub const KIND_VERTEX: u8 = 2;
pub const KIND_POINT: u8 = 4;

pub trait Kernel: Send + Sync {
    fn call(&self, request: &Request, timeout: Duration) -> Result<Reply>;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShapeRef {
    pub dir: String,
    pub offset: u64,
    pub len: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Placed {
    pub shape: ShapeRef,
    pub kind: u8,
    pub index: u32,
    pub world: [f64; 12],
}

#[derive(Debug, Serialize, Deserialize)]
pub enum Request {
    Entity { shape: ShapeRef, kind: u8, index: u32 },
    Distance { a: Placed, b: Placed },
    Mass { shapes: Vec<ShapeRef> },
    Bounds { shape: ShapeRef, world: [f64; 12] },
    Ray { shape: ShapeRef, origin: [f64; 3], direction: [f64; 3] },
}

#[derive(Debug, Serialize, Deserialize)]
pub enum Reply {
    Entity(Entity),
    Distance(f64, [f64; 3], [f64; 3]),
    Mass(Vec<MassProps>),
    Bounds([f64; 3], [f64; 3]),
    Ray(Vec<f64>),
    Error(String),
}
