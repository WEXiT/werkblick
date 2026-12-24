//! Import and measuring requests on exact CAD geometry. May crash hard on
//! malformed files: run it in a process or web worker of its own.

mod export;

use anyhow::Result;
use rayon::prelude::*;
use std::collections::HashMap;
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use werkblick_core::entity::{Entity, Geometry};
use werkblick_core::mass::MassProps;
use werkblick_core::model::{PartInfo, RawPart};
use werkblick_core::{import as mesh, Node, Part, SceneFile};
pub use export::{export, refine};
use werkblick_measure::protocol::{Reply, Request, ShapeRef};
pub use werkblick_occt as occt;

/// Reads a CAD file into `scene` and writes its exact geometry to `shapes`.
/// `work` is a folder for temporary files.
pub fn import(
    input: &Path,
    kind: &str,
    work: &Path,
    scene: &mut SceneFile,
    shapes: &mut dyn Write,
    progress: impl Fn(&str, f64) + Send + Sync + 'static,
) -> Result<Vec<Part>> {
    occt::silence_kernel_output();
    let progress = Arc::new(progress);
    let report = progress.clone();
    let stage = Arc::new(Mutex::new(("transfer", Instant::now())));
    let shared = stage.clone();
    occt::set_progress_handler(move |f| {
        let mut s = shared.lock().unwrap_or_else(|e| e.into_inner());
        if s.1.elapsed() > Duration::from_millis(100) {
            s.1 = Instant::now();
            report(s.0, f);
        }
    });
    let mut file = input.to_path_buf();
    if matches!(mesh::extension(input).as_str(), "stpz" | "stepz") {
        file = work.join("unpacked.step");
        std::fs::write(&file, mesh::inflate(&std::fs::read(input)?)?)?;
    }
    let opt = occt::ImportOptions { relative_deflection: 0.0008, angular_deflection: 0.25, german: werkblick_core::words::german() };
    let imported = occt::import_document(&file.to_string_lossy(), kind, &opt);
    if file != input {
        let _ = std::fs::remove_file(&file);
    }
    let doc = imported.map_err(|e| anyhow::anyhow!("{}", e.what()))?;
    let nodes: Vec<Node> = occt::document_nodes(&doc)
        .into_iter()
        .map(|n| Node {
            parent: u32::try_from(n.parent).ok(),
            part: u32::try_from(n.part).ok(),
            name: n.name,
            transform: n.transform,
            color: (n.color[3] >= 0.0).then_some(n.color),
        })
        .collect();
    stage.lock().unwrap_or_else(|e| e.into_inner()).0 = "tessellate";
    progress("tessellate", 0.0);
    occt::document_tessellate(&doc, &opt).map_err(|e| anyhow::anyhow!("{}", e.what()))?;

    let count = occt::document_part_count(&doc);
    let mesh_of = |i: usize| occt::document_part_mesh(&doc, i).map_err(|e| anyhow::anyhow!("{}", e.what()));
    scene.nodes = nodes;
    let (mut at, mut failed) = (0u64, 0);
    let mut parts = Vec::with_capacity(count);
    for i in 0..count {
        let m = mesh_of(i)?;
        failed += m.failed_faces;
        let brep = occt::document_part_brep(&doc, i).map_err(|e| anyhow::anyhow!("{}", e.what()))?;
        shapes.write_all(&brep)?;
        scene.parts.push(PartInfo { brep: Some((at, brep.len() as u64)), ..Default::default() });
        at += brep.len() as u64;
        parts.push(Part::build(RawPart {
            positions: m.positions,
            normals: m.normals,
            indices: m.indices,
            face_start: m.face_start,
            face_colors: m.face_colors,
            edge_points: m.edge_points,
            edge_start: m.edge_start,
            face_edge_start: m.face_edge_start,
            face_edges: m.face_edges,
            vertices: m.vertices,
            ..Default::default()
        }));
    }
    shapes.flush()?;
    if failed > 0 {
        scene.warnings.push(format!("{failed} faulty face(s) could not be displayed."));
    }
    Ok(parts)
}

// ------------------------------------------------------------- measuring

type Shape = Arc<occt::cxx::UniquePtr<occt::KernelShape>>;
type Read = Box<dyn Fn(&ShapeRef) -> Result<Vec<u8>> + Send>;

/// Answers measuring requests; `read` fetches the stored geometry.
pub struct Shapes {
    loaded: HashMap<(String, u64), Shape>,
    read: Read,
}

impl Shapes {
    pub fn new(read: impl Fn(&ShapeRef) -> Result<Vec<u8>> + Send + 'static) -> Self {
        occt::silence_kernel_output();
        Self { loaded: HashMap::new(), read: Box::new(read) }
    }

    pub fn forget(&mut self, dir: &str) {
        self.loaded.retain(|k, _| k.0 != dir);
    }

    fn load(&mut self, r: &ShapeRef) -> Result<Shape> {
        let key = (r.dir.clone(), r.offset);
        if let Some(s) = self.loaded.get(&key) {
            return Ok(s.clone());
        }
        if self.loaded.len() > 4000 {
            self.loaded.clear();
        }
        let bytes = (self.read)(r)?;
        let s = Arc::new(occt::load_shape(&bytes).map_err(|e| anyhow::anyhow!("{}", e.what()))?);
        self.loaded.insert(key, s.clone());
        Ok(s)
    }

    pub fn answer(&mut self, request: &Request) -> Result<Reply> {
        let fail = |e: occt::cxx::Exception| anyhow::anyhow!("{}", e.what());
        Ok(match *request {
            Request::Entity { ref shape, kind, index } => {
                Reply::Entity(entity(occt::entity_info(self.load(shape)?.as_ref().as_ref().unwrap(), kind, index).map_err(fail)?))
            }
            Request::Distance { ref a, ref b } => {
                let (sa, sb) = (self.load(&a.shape)?, self.load(&b.shape)?);
                let d = occt::min_distance(
                    sa.as_ref().as_ref().unwrap(), a.kind, a.index, &a.world,
                    sb.as_ref().as_ref().unwrap(), b.kind, b.index, &b.world,
                )
                .map_err(fail)?;
                Reply::Distance(d.value, d.p1, d.p2)
            }
            Request::Mass { shapes: ref list } => {
                let loaded: Vec<_> = list.iter().map(|r| self.load(r)).collect::<Result<_>>()?;
                let props = loaded
                    .par_iter()
                    .map(|s| {
                        let m = occt::mass_props(s.as_ref().as_ref().unwrap()).map_err(fail)?;
                        Ok(MassProps {
                            volume: m.volume,
                            area: m.area,
                            centroid: m.centroid.into(),
                            inertia: m.inertia,
                            closed: m.closed,
                            exact: true,
                        })
                    })
                    .collect::<Result<Vec<_>>>()?;
                Reply::Mass(props)
            }
            Request::Bounds { ref shape, ref world } => {
                let b = occt::exact_bounds(self.load(shape)?.as_ref().as_ref().unwrap(), world).map_err(fail)?;
                Reply::Bounds(b.min, b.max)
            }
            Request::Ray { ref shape, ref origin, ref direction } => {
                Reply::Ray(occt::ray_hits(self.load(shape)?.as_ref().as_ref().unwrap(), origin, direction).map_err(fail)?)
            }
        })
    }
}

fn entity(e: occt::Entity) -> Entity {
    let geometry = match e.geometry.as_str() {
        "plane" => Geometry::Plane,
        "cylinder" => Geometry::Cylinder,
        "cone" => Geometry::Cone,
        "sphere" => Geometry::Sphere,
        "torus" => Geometry::Torus,
        "line" => Geometry::Line,
        "circle" => Geometry::Circle,
        "ellipse" => Geometry::Ellipse,
        "curve" => Geometry::Curve,
        "vertex" => Geometry::Vertex,
        _ => Geometry::Freeform,
    };
    use Geometry::*;
    let some = |v: f64, on: bool| on.then_some(v);
    let face = matches!(geometry, Plane | Cylinder | Cone | Sphere | Torus | Freeform);
    let edge = matches!(geometry, Line | Circle | Ellipse | Curve);
    Entity {
        geometry,
        exact: true,
        area: some(e.size, face),
        length: some(e.size, edge),
        perimeter: some(e.perimeter, face),
        radius: some(e.radius, matches!(geometry, Cylinder | Cone | Sphere | Torus | Circle | Ellipse)),
        radius2: some(e.radius2, matches!(geometry, Cone | Torus | Ellipse)),
        angle: some(e.angle, matches!(geometry, Cylinder | Cone | Circle | Ellipse)),
        axial_length: some(e.axial_length, matches!(geometry, Cylinder | Cone)),
        point: e.point.into(),
        direction: e.has_direction.then(|| e.direction.into()),
        centroid: e.centroid.into(),
        start: edge.then(|| e.start.into()),
        end: edge.then(|| e.end.into()),
        is_hole: e.is_hole,
    }
}
