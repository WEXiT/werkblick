//! Safe Rust interface to the Open CASCADE Technology (OCCT) kernel.
//!
//! The kernel may crash hard on malformed input, so this crate is only ever
//! used inside worker processes – never in the HTTP server itself.

#[cxx::bridge(namespace = "wb")]
pub mod ffi {
    #[derive(Debug, Clone)]
    struct ImportOptions {
        /// Linear deflection relative to the part's bounding-box diagonal.
        relative_deflection: f64,
        /// Angular deflection in radians.
        angular_deflection: f64,
        /// Language for parts without a name
        german: bool,
    }

    #[derive(Debug, Clone)]
    struct Node {
        parent: i32,
        part: i32,
        name: String,
        /// Row-major 3x4 matrix, local -> parent.
        transform: [f64; 12],
        /// RGBA; alpha < 0 means "no colour assigned".
        color: [f32; 4],
    }

    #[derive(Debug, Clone, Default)]
    struct PartMesh {
        positions: Vec<f64>,
        normals: Vec<f32>,
        indices: Vec<u32>,
        /// Triangle offsets, one entry per face plus a terminator.
        face_start: Vec<u32>,
        /// RGBA per face; alpha < 0 means "inherit".
        face_colors: Vec<f32>,
        edge_points: Vec<f64>,
        /// Point offsets into `edge_points`, one per edge plus a terminator.
        edge_start: Vec<u32>,
        face_edge_start: Vec<u32>,
        face_edges: Vec<u32>,
        vertices: Vec<f64>,
        failed_faces: u32,
    }

    #[derive(Debug, Clone, Default)]
    struct Entity {
        /// plane, cylinder, cone, sphere, torus, freeform, line, circle, ellipse, curve, vertex
        geometry: String,
        /// Area for faces, length for edges, 0 for vertices.
        size: f64,
        radius: f64,
        radius2: f64,
        /// Half angle (cones) or arc angle (circles), radians.
        angle: f64,
        /// Reference point: plane location, axis location, circle centre, vertex.
        point: [f64; 3],
        /// Plane normal (outward), axis or line direction.
        direction: [f64; 3],
        has_direction: bool,
        /// Centre of mass of the entity.
        centroid: [f64; 3],
        start: [f64; 3],
        end: [f64; 3],
        /// Cylinder/cone whose material lies outside: a hole.
        is_hole: bool,
        /// Perimeter of the outer boundary for faces.
        perimeter: f64,
        axial_length: f64,
    }

    #[derive(Debug, Clone, Default)]
    struct Distance {
        value: f64,
        p1: [f64; 3],
        p2: [f64; 3],
    }

    #[derive(Debug, Clone, Default)]
    struct MassProps {
        volume: f64,
        area: f64,
        centroid: [f64; 3],
        /// Volume inertia matrix about the centroid (density 1), row-major.
        inertia: [f64; 9],
        closed: bool,
    }

    #[derive(Debug, Clone, Default)]
    struct Bounds {
        min: [f64; 3],
        max: [f64; 3],
    }

    /// Flat faces that share the vertices along their edges.
    #[derive(Debug, Clone, Default)]
    struct Polyhedron {
        points: Vec<f64>,
        /// Point and normal, six values per face
        planes: Vec<f64>,
        /// For every face the number of loops, then each with its length, vertices and
        /// for the side after each vertex, which edge between the two it uses
        loops: Vec<u32>,
        shell: Vec<u32>,
        /// Solid of every shell, -1 for open ones
        solid: Vec<i32>,
        tolerance: f64,
    }

    extern "Rust" {
        fn on_progress(fraction: f64);
    }

    unsafe extern "C++" {
        include!("shim.h");

        type Document;
        type KernelShape;

        fn import_document(path: &str, format: &str, opt: &ImportOptions) -> Result<UniquePtr<Document>>;
        fn document_nodes(doc: &Document) -> Vec<Node>;
        fn document_part_count(doc: &Document) -> usize;
        fn document_part_is_mesh(doc: &Document, index: usize) -> bool;
        fn document_tessellate(doc: &Document, opt: &ImportOptions) -> Result<()>;
        fn document_part_mesh(doc: &Document, index: usize) -> Result<PartMesh>;
        fn document_part_brep(doc: &Document, index: usize) -> Result<Vec<u8>>;

        fn load_shape(bytes: &[u8]) -> Result<UniquePtr<KernelShape>>;
        fn entity_info(s: &KernelShape, kind: u8, index: u32) -> Result<Entity>;
        #[allow(clippy::too_many_arguments)]
        fn min_distance(
            a: &KernelShape,
            ka: u8,
            ia: u32,
            xa: &[f64; 12],
            b: &KernelShape,
            kb: u8,
            ib: u32,
            xb: &[f64; 12],
        ) -> Result<Distance>;
        fn mass_props(s: &KernelShape) -> Result<MassProps>;
        fn exact_bounds(s: &KernelShape, xf: &[f64; 12]) -> Result<Bounds>;
        fn ray_hits(s: &KernelShape, origin: &[f64; 3], dir: &[f64; 3]) -> Result<Vec<f64>>;

        fn document_from_shapes(bytes: &[u8], ranges: &[u64]) -> Result<UniquePtr<Document>>;

        type Exporter;
        fn new_exporter() -> Result<UniquePtr<Exporter>>;
        /// RGBA as everywhere, alpha < 0 for none; `face_colors` may be empty.
        fn add_brep(self: Pin<&mut Exporter>, bytes: &[u8], xf: &[f64; 12], name: &str, color: &[f32; 4], face_colors: &[f32]) -> Result<u32>;
        fn add_mesh(self: Pin<&mut Exporter>, mesh: &Polyhedron, name: &str, color: &[f32; 4], face_colors: &[f32]) -> Result<u32>;
        fn add_assembly(self: Pin<&mut Exporter>, name: &str) -> Result<u32>;
        fn add_component(self: Pin<&mut Exporter>, assembly: u32, child: u32, xf: &[f64; 12]) -> Result<()>;
        fn write(self: Pin<&mut Exporter>, format: &str, path: &str) -> Result<()>;

        fn write_fixture(kind: &str, path: &str, count: u32) -> Result<()>;

        fn kernel_version() -> String;
        fn silence_kernel_output();
    }
}

pub use cxx;
pub use ffi::*;

/// Entity kinds understood by [`entity_info`] and [`min_distance`].
pub const KIND_FACE: u8 = 0;
pub const KIND_EDGE: u8 = 1;
pub const KIND_VERTEX: u8 = 2;
/// The whole part.
pub const KIND_BODY: u8 = 3;

type ProgressFn = Box<dyn Fn(f64) + Send + Sync>;
static PROGRESS: std::sync::Mutex<Option<ProgressFn>> = std::sync::Mutex::new(None);

/// Registers the callback that receives import progress (0..=1).
pub fn set_progress_handler(handler: impl Fn(f64) + Send + Sync + 'static) {
    *PROGRESS.lock().unwrap_or_else(|e| e.into_inner()) = Some(Box::new(handler));
}

fn on_progress(fraction: f64) {
    if let Ok(guard) = PROGRESS.lock() {
        if let Some(handler) = guard.as_ref() {
            handler(fraction);
        }
    }
}

/// A free point at the origin; position it through the transform.
pub const KIND_POINT: u8 = 4;

// SAFETY: a loaded shape is never modified after construction. OCCT's handles
// use atomic reference counts, so read-only queries may run on any thread.
unsafe impl Send for KernelShape {}
unsafe impl Sync for KernelShape {}
