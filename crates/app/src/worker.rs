//! Child process entry points. All untrusted file parsing and every call into
//! the CAD kernel happens here, so a crash never takes the server down.

use crate::kernel::MARK;
use werkblick_core::assemble::{describe, fitted, from_soups};
use werkblick_measure::protocol::{Reply, Request};
use anyhow::{bail, Context, Result};
use std::io::{BufRead, Read, Seek, SeekFrom, Write};
use std::path::Path;
use werkblick_core::model::{self, CACHE_VERSION};
use werkblick_core::{import as mesh, Part, SceneFile};
#[cfg(debug_assertions)]
use werkblick_cad::occt;

/// The kernel recurses deeply on nested shapes.
const STACK: usize = 256 << 20;

fn emit(value: &impl serde::Serialize) {
    let mut out = std::io::stdout().lock();
    // Leading newline: kernel libraries may have printed an unfinished line.
    let _ = writeln!(out, "\n{MARK}{}", serde_json::to_string(value).unwrap_or_default());
    let _ = out.flush();
}

fn progress(stage: &str, fraction: f64) {
    emit(&serde_json::json!({"stage": stage, "progress": fraction}));
}

fn on_big_stack(f: impl FnOnce() -> Result<()> + Send + 'static) -> Result<()> {
    std::thread::Builder::new().stack_size(STACK).spawn(f)?.join().map_err(|_| anyhow::anyhow!("Interner Fehler"))?
}

/// `<input> <output dir> <display name>`
pub fn import(args: &[String]) -> Result<()> {
    let [input, output, name] = args else { bail!("Ungültiger Aufruf") };
    let (input, output, name) = (input.clone(), output.clone(), name.clone());
    // Quit together with the server: its end closes our stdin.
    std::thread::spawn(|| {
        let _ = std::io::stdin().read_to_end(&mut Vec::new());
        std::process::exit(3);
    });
    let result = on_big_stack(move || run_import(Path::new(&input), Path::new(&output), &name));
    if let Err(e) = &result {
        emit(&serde_json::json!({"error": format!("{e:#}")}));
        std::process::exit(2);
    }
    result
}

fn run_import(input: &Path, output: &Path, name: &str) -> Result<()> {
    let format = mesh::format_of(input).context("Dieses Dateiformat wird nicht unterstützt")?;
    std::fs::create_dir_all(output)?;
    progress("read", 0.0);
    let mut scene = SceneFile {
        version: CACHE_VERSION,
        name: name.to_owned(),
        format: format.name.into(),
        exact: format.exact,
        nodes: vec![],
        parts: vec![],
        warnings: vec![],
    };
    let parts: Vec<Part> = match format.reader {
        mesh::Reader::Mesh => {
            let raw = mesh::read_mesh_file(input)?;
            scene.warnings = raw.warnings;
            progress("tessellate", 0.0);
            from_soups(raw.nodes, &raw.meshes, &mut scene)?
        }
        mesh::Reader::Kernel(kind) => {
            let mut shapes = std::io::BufWriter::new(std::fs::File::create(output.join("shapes.bin"))?);
            let parts = werkblick_cad::import(input, kind, output, &mut scene, &mut shapes, progress)?;
            shapes.flush()?;
            parts
        },
    };
    progress("write", 0.0);
    describe(&mut scene, &parts);
    if !scene.exact {
        std::fs::write(output.join("fitted.json"), fitted(&parts)?)?;
    }
    std::fs::write(output.join("mesh.bin"), model::write_parts(&parts))?;
    // Written last: its presence marks a complete cache entry.
    std::fs::write(output.join("scene.json"), serde_json::to_vec(&scene)?)?;
    Ok(())
}

// ---------------------------------------------------------------- kernel

pub fn kernel() -> Result<()> {
    on_big_stack(|| {
        let mut shapes = werkblick_cad::Shapes::new(|r| {
            let mut f = std::fs::File::open(Path::new(&r.dir).join("shapes.bin"))?;
            f.seek(SeekFrom::Start(r.offset))?;
            let mut bytes = vec![0; r.len as usize];
            f.read_exact(&mut bytes)?;
            Ok(bytes)
        });
        for line in std::io::stdin().lock().lines() {
            let reply = serde_json::from_str::<Request>(&line?)
                .map_err(Into::into)
                .and_then(|r| shapes.answer(&r))
                .unwrap_or_else(|e| Reply::Error(format!("{e:#}")));
            emit(&reply);
        }
        Ok(())
    })
}

#[cfg(debug_assertions)]
/// `<kind> <path> <count>` – generates CAD files for tests and samples.
pub fn fixture(args: &[String]) -> Result<()> {
    let [kind, path, count] = args else { bail!("Aufruf: write-fixture <art> <pfad> <anzahl>") };
    let (kind, path, count) = (kind.clone(), path.clone(), count.parse()?);
    on_big_stack(move || {
        occt::silence_kernel_output();
        occt::write_fixture(&kind, &path, count).map_err(|e| anyhow::anyhow!("{}", e.what()))
    })
}
