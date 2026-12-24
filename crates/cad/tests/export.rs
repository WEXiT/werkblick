//! Saves exact and triangulated models as CAD files and reads them back.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use werkblick_cad::{export, import, occt, refine};
use werkblick_core::export::{items, write, Options};
use werkblick_core::{assemble, mass::mesh_props, model::CACHE_VERSION, DVec3, Document, SceneFile};

// The kernel keeps global settings.
static ONE: Mutex<()> = Mutex::new(());

struct Dir(PathBuf);
impl Dir {
    fn new(name: &str) -> Self {
        let p = std::env::temp_dir().join(format!("wb-export-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&p).unwrap();
        Self(p)
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn open(path: &Path, kind: &str, work: &Path) -> (Document, Vec<u8>) {
    let mut scene = SceneFile { version: CACHE_VERSION, name: "modell.step".into(), format: kind.into(), exact: true, nodes: vec![], parts: vec![], warnings: vec![] };
    let mut shapes = Vec::new();
    let parts = import(path, kind, work, &mut scene, &mut shapes, |_, _| {}).unwrap();
    assert!(scene.warnings.is_empty(), "{:?}", scene.warnings);
    assemble::describe(&mut scene, &parts);
    (Document::new("x".into(), scene, parts).unwrap(), shapes)
}

fn options(doc: &Document, format: &str) -> Options {
    let nodes = (0..doc.scene.nodes.len() as u32).filter(|&n| doc.scene.nodes[n as usize].part.is_some()).collect();
    Options { format: format.into(), nodes, ..Default::default() }
}

/// Exact volume, faces, and bounds of the display mesh
fn figures(doc: &Document, shapes: &[u8]) -> (f64, usize, DVec3, DVec3, bool) {
    let mut solid = true;
    let (mut v, mut f, mut lo, mut hi) = (0.0, 0, DVec3::INFINITY, DVec3::NEG_INFINITY);
    for i in items(doc, &options(doc, "")).unwrap() {
        let p = &doc.parts[i.part];
        v += match doc.scene.parts[i.part].brep {
            Some((a, n)) => {
                let m = occt::mass_props(&occt::load_shape(&shapes[a as usize..(a + n) as usize]).unwrap()).unwrap();
                solid &= m.closed;
                m.volume
            }
            None => {
                solid &= mesh_props(p).closed;
                mesh_props(p).volume
            }
        };
        f += p.face_count();
        for k in 0..p.positions.len() as u32 / 3 {
            let q = i.world.transform_point3(p.point(k));
            (lo, hi) = (lo.min(q), hi.max(q));
        }
    }
    (v, f, lo, hi, solid)
}

#[test]
fn exact_assembly() {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let d = Dir::new("exact");
    let source = d.0.join("a.step");
    occt::write_fixture("assembly", &source.to_string_lossy(), 4).unwrap();
    let (doc, shapes) = open(&source, "step", &d.0);
    let want = figures(&doc, &shapes);
    for (ext, kind) in [("step", "step"), ("igs", "iges"), ("brep", "brep")] {
        let mut o = options(&doc, ext);
        // One bolt gets a colour of its own, one face of the plate too.
        let bolt = *o.nodes.last().unwrap();
        o.paint.insert(bolt, "#ff0000".into());
        o.faces.insert(o.nodes[0], [(2, "#00ff00".to_owned())].into());
        let path = d.0.join(format!("b.{ext}"));
        export(&doc, &shapes, &o, &path).unwrap();
        let (back, s) = open(&path, kind, &d.0);
        let got = figures(&back, &s);
        assert!((got.0 / want.0 - 1.0).abs() < 1e-6, "{ext}: {} {}", got.0, want.0);
        assert_eq!((got.1, got.4), (want.1, true), "{ext}");
        assert!(got.2.distance(want.2) < 1e-3 && got.3.distance(want.3) < 1e-3, "{ext}: {got:?}");
        let all = items(&back, &options(&back, "")).unwrap();
        assert_eq!(all.len(), 5, "{ext}");
        println!("{ext}: {} Bytes, {:?}", std::fs::metadata(&path).unwrap().len(), back.scene.nodes.iter().map(|n| (&n.name, n.parent, n.part, n.color)).collect::<Vec<_>>());
        if ext == "brep" {
            continue; // knows neither names nor colours
        }
        assert_eq!(all.iter().filter(|i| i.color == Some([255, 0, 0, 255])).count(), 1, "{ext}");
        assert_eq!(all.iter().filter(|i| i.faces.contains(&Some([0, 255, 0, 255]))).count(), 1, "{ext}");
        assert_eq!(all[0].name, if ext == "step" { "Grundplatte Ä" } else { "Grundplatte Ae" });
        if ext == "step" {
            assert!(std::fs::read(&path).unwrap().is_ascii());
            assert!(back.scene.nodes.iter().any(|n| n.name == "Schrauben"));
            // Three of the four bolts still share one part.
            assert_eq!(back.parts.len(), 3);
        }
    }
    // Finer mesh for printing
    let mut fine = Document::new("y".into(), doc.scene.clone(), doc.parts.clone()).unwrap();
    let o = options(&doc, "stl");
    refine(&mut fine, &shapes, &o.nodes).unwrap();
    let volume = |d: &Document| items(d, &o).unwrap().iter().map(|i| mesh_props(&d.parts[i.part]).volume).sum::<f64>();
    let error = |d| (volume(d) / want.0 - 1.0).abs();
    println!("Abweichung {} -> {}", error(&doc), error(&fine));
    assert!(error(&fine) < 2e-4 && error(&fine) < error(&doc));
    assert!(items(&fine, &o).unwrap().iter().all(|i| mesh_props(&fine.parts[i.part]).closed));
}

#[test]
fn meshes_become_solids() {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let d = Dir::new("mesh");
    let mut files: Vec<PathBuf> = std::env::var("WB_MESHES").map(|v| v.split(';').map(Into::into).collect()).unwrap_or_default();
    // A plate with a hole, a mirrored body and one with a cavity
    let source = d.0.join("p.step");
    occt::write_fixture("plate", &source.to_string_lossy(), 1).unwrap();
    let (doc, _) = open(&source, "step", &d.0);
    let dae = d.0.join("p.dae");
    let text = String::from_utf8(write(&doc, &options(&doc, "dae")).unwrap()).unwrap();
    std::fs::write(&dae, text.replace("<instance_geometry", "<scale>-1 1 2</scale><instance_geometry")).unwrap();
    files.push(dae);
    for file in files {
        let raw = werkblick_core::import::read_mesh_file(&file).unwrap();
        let (scene, parts) = assemble::mesh_scene(raw, "netz.stl", "STL").unwrap();
        let doc = Document::new("m".into(), scene, parts).unwrap();
        let want = items(&doc, &options(&doc, "")).unwrap().iter().map(|i| mesh_props(&doc.parts[i.part]).volume * i.world.matrix3.determinant().abs()).sum::<f64>();
        let (_, _, lo, hi, solid) = figures(&doc, &[]);
        for (ext, kind) in [("step", "step"), ("igs", "iges"), ("brep", "brep")] {
            let path = d.0.join(format!("m.{ext}"));
            let t = std::time::Instant::now();
            export(&doc, &[], &options(&doc, ext), &path).unwrap();
            let t = t.elapsed();
            let (back, s) = open(&path, kind, &d.0);
            let got = figures(&back, &s);
            println!("{file:?} {ext}: {} Flächen, {} Bytes, {t:?}, Volumen {} statt {want}, geschlossen {} statt {solid}", got.1, std::fs::metadata(&path).unwrap().len(), got.0, got.4);
            assert_eq!(got.4, solid, "{ext}");
            assert!((got.0 / want - 1.0).abs() < 1e-4, "{ext}");
            assert!(got.2.distance(lo) < 1e-2 && got.3.distance(hi) < 1e-2, "{ext}: {got:?}");
        }
    }
}
