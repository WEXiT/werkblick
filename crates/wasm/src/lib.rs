//! Mesh import and measuring for the browser version. The page passes byte
//! buffers in, calls `run` and fetches byte buffers; see `web/src/backend/`.
//!
//! There are two modules: a small one for meshes and, with the feature `cad`,
//! a large one that also handles exact geometry.

use anyhow::{bail, ensure, Context, Result};
use serde::Deserialize;
use serde_json::{json, to_vec};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use werkblick_core::section::Plane;
use werkblick_core::{assemble, import, model, SceneFile};
use werkblick_measure::protocol::{Kernel, Reply, Request};
use werkblick_measure::{Library, Loaded, Measurer, NodeRef, Pick, Selection};

/// Meshes carry no exact geometry, so nothing ever asks for the kernel.
#[cfg(not(feature = "cad"))]
#[derive(Default)]
struct Exact;
#[cfg(not(feature = "cad"))]
impl Exact {
    fn add(&self, _: &str, _: &[u8]) -> Result<()> {
        bail!("Exact CAD geometry is not available here")
    }
    fn remove(&self, _: &str) {}
}
#[cfg(not(feature = "cad"))]
impl Kernel for Shared {
    fn call(&self, _: &Request, _: Duration) -> Result<Reply> {
        bail!("Exact CAD geometry is not available here")
    }
}

/// Exact geometry of the opened documents.
#[cfg(feature = "cad")]
struct Exact {
    stored: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    shapes: Mutex<werkblick_cad::Shapes>,
}
#[cfg(feature = "cad")]
impl Default for Exact {
    fn default() -> Self {
        // No threads here: do parallel work on the spot.
        let _ = rayon::ThreadPoolBuilder::new().num_threads(1).use_current_thread().build_global();
        let stored = Arc::new(Mutex::new(HashMap::<String, Vec<u8>>::new()));
        let source = stored.clone();
        let shapes = Mutex::new(werkblick_cad::Shapes::new(move |r| {
            let all = source.lock().unwrap();
            let range = r.offset as usize..(r.offset + r.len) as usize;
            Ok(all.get(&r.dir).and_then(|b| b.get(range)).context("The model is no longer available")?.to_vec())
        }));
        Self { stored, shapes }
    }
}
#[cfg(feature = "cad")]
impl Exact {
    fn add(&self, id: &str, shapes: &[u8]) -> Result<()> {
        self.stored.lock().unwrap().insert(id.to_owned(), shapes.to_vec());
        Ok(())
    }
    fn remove(&self, id: &str) {
        self.stored.lock().unwrap().remove(id);
        self.shapes.lock().unwrap().forget(id);
    }
}
#[cfg(feature = "cad")]
impl Kernel for Shared {
    fn call(&self, request: &Request, _: Duration) -> Result<Reply> {
        self.0.shapes.lock().unwrap().answer(request)
    }
}

struct Shared(#[cfg_attr(not(feature = "cad"), allow(dead_code))] Arc<Exact>);

#[derive(Default)]
struct Documents(Mutex<HashMap<String, Arc<Loaded>>>);
impl Library for Documents {
    fn load(&self, id: &str) -> Result<Arc<Loaded>> {
        self.0.lock().unwrap().get(id).cloned().context("The model is no longer available")
    }
}

pub struct Session {
    documents: Arc<Documents>,
    exact: Arc<Exact>,
    measure: Measurer,
}

impl Default for Session {
    fn default() -> Self {
        let (documents, exact) = (Arc::new(Documents::default()), Arc::new(Exact::default()));
        Self { measure: Measurer { store: documents.clone(), kernel: Box::new(Shared(exact.clone())) }, documents, exact }
    }
}

#[derive(Deserialize)]
struct Pair {
    a: Pick,
    b: Pick,
}
#[derive(Deserialize)]
struct Wall {
    pick: Pick,
    visible: Vec<NodeRef>,
}
#[derive(Deserialize)]
struct Section {
    plane: Plane,
    nodes: Vec<NodeRef>,
}

impl Session {
    /// The first input names the operation.
    pub fn run(&self, input: &[Vec<u8>]) -> Result<Vec<Vec<u8>>> {
        let arg = |i: usize| input.get(i).map(Vec::as_slice).context("Invalid call");
        let text = |i: usize| Ok::<_, anyhow::Error>(std::str::from_utf8(arg(i)?)?);
        let m = &self.measure;
        let one = |v: Vec<u8>| Ok(vec![v]);
        match text(0)? {
            "formats" => {
                let list: Vec<_> = import::FORMATS
                    .iter()
                    .map(|f| {
                        json!({"name": f.name, "extensions": f.extensions, "exact": f.exact, "kernel": !matches!(f.reader, import::Reader::Mesh)})
                    })
                    .collect();
                one(to_vec(&json!({"version": env!("CARGO_PKG_VERSION"), "formats": list, "companions": []}))?)
            }
            "import" => {
                let (name, bytes) = (text(1)?, arg(2)?);
                werkblick_core::words::set_german(text(3)? == "de");
                let format = import::format_of(Path::new(name)).context("This file format is not supported")?;
                #[cfg(feature = "cad")]
                if let import::Reader::Kernel(kind) = format.reader {
                    return import_cad(name, bytes, kind, format);
                }
                let (scene, parts) = assemble::mesh_scene(import::read_mesh(Path::new(name), bytes)?, name, format.name)?;
                Ok(vec![to_vec(&scene)?, model::write_parts(&parts), assemble::fitted(&parts)?])
            }
            // Scene, mesh, recognised shapes and exact geometry of a document, then what to write
            "export" => {
                let scene: SceneFile = serde_json::from_slice(arg(1)?)?;
                let mut parts = model::read_parts(arg(2)?)?;
                if !scene.exact {
                    assemble::restore(&mut parts, arg(3)?)?;
                }
                let options: werkblick_core::export::Options = serde_json::from_slice(arg(5)?)?;
                #[allow(unused_mut)]
                let mut doc = werkblick_core::Document::new(String::new(), scene, parts)?;
                #[cfg(feature = "cad")]
                if matches!(options.format.as_str(), "step" | "igs" | "brep") {
                    return one(export_cad(&doc, arg(4)?, &options)?);
                } else if doc.scene.exact {
                    // Areas belong to the triangles on screen.
                    let part = |n: &u32| doc.scene.nodes.get(*n as usize).and_then(|n| n.part);
                    let cut: Vec<_> = options.cuts.keys().map(part).collect();
                    let nodes: Vec<u32> = options.nodes.iter().copied().filter(|n| !cut.contains(&part(n))).collect();
                    werkblick_cad::refine(&mut doc, arg(4)?, &nodes)?;
                }
                one(werkblick_core::export::write(&doc, &options)?)
            }
            "add" => {
                let scene: SceneFile = serde_json::from_slice(arg(2)?)?;
                ensure!(scene.version == model::CACHE_VERSION, "Invalid call");
                if scene.exact {
                    self.exact.add(text(1)?, arg(5)?)?;
                }
                let l = Loaded::new(text(1)?, scene, arg(3)?, || Ok(arg(4)?.to_vec()), text(1)?.to_owned())?;
                self.documents.0.lock().unwrap().insert(text(1)?.to_owned(), Arc::new(l));
                Ok(vec![])
            }
            // The scene of a document already added, with parts moved
            "place" => {
                let scene: SceneFile = serde_json::from_slice(arg(2)?)?;
                let mut documents = self.documents.0.lock().unwrap();
                let l = documents.get_mut(text(1)?).context("The model is no longer available")?;
                Arc::get_mut(l).context("The model is in use at the moment")?.doc.place(scene)?;
                Ok(vec![])
            }
            "remove" => {
                self.documents.0.lock().unwrap().remove(text(1)?);
                self.exact.remove(text(1)?);
                Ok(vec![])
            }
            "entity" => one(to_vec(&m.entity(&serde_json::from_slice(arg(1)?)?)?)?),
            "pair" => {
                let p: Pair = serde_json::from_slice(arg(1)?)?;
                one(to_vec(&m.pair(&p.a, &p.b)?)?)
            }
            "points" => one(to_vec(&m.three_points(&serde_json::from_slice::<Vec<Pick>>(arg(1)?)?)?)?),
            "wall" => {
                let w: Wall = serde_json::from_slice(arg(1)?)?;
                one(to_vec(&m.wall(&w.pick, &w.visible)?)?)
            }
            "properties" => {
                let s: Selection = serde_json::from_slice(arg(1)?)?;
                one(to_vec(&m.properties(&s.nodes, s.frame.as_ref())?)?)
            }
            "section" => {
                let s: Section = serde_json::from_slice(arg(1)?)?;
                one(m.section(s.plane, &s.nodes)?)
            }
            other => bail!("Unknown call '{other}'"),
        }
    }
}

/// Scene, mesh, nothing recognised as it is exact, and the geometry.
#[cfg(feature = "cad")]
fn import_cad(name: &str, bytes: &[u8], kind: &str, format: &import::Format) -> Result<Vec<Vec<u8>>> {
    // The kernel reads from the in-memory file system.
    let work = Path::new("/work");
    std::fs::create_dir_all(work)?;
    // Parts without a name of their own are called like the file.
    let file = work.join(name.replace(['/', '\\'], "_"));
    std::fs::write(&file, bytes)?;
    let mut scene = SceneFile {
        version: model::CACHE_VERSION,
        name: name.to_owned(),
        format: format.name.into(),
        exact: format.exact,
        nodes: vec![],
        parts: vec![],
        warnings: vec![],
    };
    let mut shapes = Vec::new();
    let parts = werkblick_cad::import(&file, kind, work, &mut scene, &mut shapes, progress);
    let _ = std::fs::remove_file(&file);
    let parts = parts?;
    assemble::describe(&mut scene, &parts);
    Ok(vec![to_vec(&scene)?, model::write_parts(&parts), vec![], shapes])
}

#[cfg(feature = "cad")]
fn export_cad(doc: &werkblick_core::Document, shapes: &[u8], options: &werkblick_core::export::Options) -> Result<Vec<u8>> {
    let work = Path::new("/work");
    std::fs::create_dir_all(work)?;
    let file = work.join("output");
    werkblick_cad::export(doc, shapes, options, &file)?;
    let bytes = std::fs::read(&file)?;
    let _ = std::fs::remove_file(&file);
    Ok(bytes)
}

#[cfg(all(feature = "cad", target_arch = "wasm32"))]
fn progress(stage: &str, fraction: f64) {
    extern "C" {
        fn report_progress(tessellating: i32, fraction: f64); // web/src/backend/cad.js
    }
    unsafe { report_progress((stage == "tessellate") as i32, fraction) }
}
#[cfg(all(feature = "cad", not(target_arch = "wasm32")))]
fn progress(_: &str, _: f64) {}

#[cfg(target_arch = "wasm32")]
mod exports {
    use super::Session;
    use std::cell::RefCell;

    #[derive(Default)]
    struct State {
        session: Session,
        input: Vec<Vec<u8>>,
        output: Vec<Vec<u8>>,
    }
    thread_local!(static STATE: RefCell<State> = RefCell::default());

    /// Appends an input buffer of the given size and returns its address.
    #[no_mangle]
    pub extern "C" fn input(len: usize) -> *mut u8 {
        STATE.with_borrow_mut(|s| {
            s.input.push(vec![0; len]);
            s.input.last_mut().unwrap().as_mut_ptr()
        })
    }

    /// Number of output buffers, or -1 with the error text as only output.
    #[no_mangle]
    pub extern "C" fn run() -> i32 {
        STATE.with_borrow_mut(|s| {
            let input = std::mem::take(&mut s.input);
            s.output.clear();
            match s.session.run(&input) {
                Ok(o) => {
                    s.output = o;
                    s.output.len() as i32
                }
                Err(e) => {
                    s.output = vec![format!("{e:#}").into_bytes()];
                    -1
                }
            }
        })
    }

    #[no_mangle]
    pub extern "C" fn output(i: usize) -> *const u8 {
        STATE.with_borrow(|s| s.output[i].as_ptr())
    }

    #[no_mangle]
    pub extern "C" fn output_len(i: usize) -> usize {
        STATE.with_borrow(|s| s.output[i].len())
    }

    #[no_mangle]
    pub extern "C" fn clear() {
        STATE.with_borrow_mut(|s| s.output = Vec::new());
    }
}
