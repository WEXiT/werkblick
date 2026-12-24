//! Writes STEP, IGES and BREP, and finer meshes of exact geometry.

use crate::occt;
use anyhow::{bail, ensure, Context, Result};
use std::collections::HashMap;
use std::path::Path;
use werkblick_core::export::{facets, items, Body, Item, Options, Rgba};
use werkblick_core::model::{affine, rows, RawPart};
use werkblick_core::{DAffine3, Document, Part};

/// Above this the kernel would run out of memory in a browser.
const MAX_FACES: usize = 60_000;
const IDENTITY: [f64; 12] = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0.];

fn fail(e: occt::cxx::Exception) -> anyhow::Error {
    anyhow::anyhow!("{}", e.what())
}

fn rgba(c: Option<Rgba>) -> [f32; 4] {
    c.map_or([0., 0., 0., -1.], |c| c.map(|v| v as f32 / 255.0))
}

fn rigid(t: &DAffine3) -> bool {
    let m = t.matrix3;
    let unit = (m.transpose() * m - werkblick_core::DMat3::IDENTITY).to_cols_array().iter().all(|v| v.abs() < 1e-9);
    unit && m.determinant() > 0.0
}

/// Replaces the display meshes of exact parts by ones fit for manufacturing.
pub fn refine(doc: &mut Document, shapes: &[u8], used: &[u32]) -> Result<()> {
    occt::silence_kernel_output();
    let mut parts: Vec<usize> = used.iter().filter_map(|&n| doc.scene.nodes.get(n as usize)?.part).map(|p| p as usize).collect();
    parts.sort();
    parts.dedup();
    let mut ranges = Vec::new();
    for &p in &parts {
        let (at, len) = doc.scene.parts[p].brep.context("CAD-Körper fehlt")?;
        ranges.extend([at, len]);
    }
    let fine = occt::document_from_shapes(shapes, &ranges).map_err(fail)?;
    occt::document_tessellate(&fine, &occt::ImportOptions { relative_deflection: 0.0002, angular_deflection: 0.12 }).map_err(fail)?;
    for (i, p) in parts.into_iter().enumerate() {
        let m = occt::document_part_mesh(&fine, i).map_err(fail)?;
        let old = &doc.parts[p];
        if m.face_start.len() != old.face_start.len() || m.indices.len() < old.indices.len() / 2 {
            continue; // better coarse than incomplete
        }
        let face_colors = old.face_colors.clone();
        doc.parts[p] = Part {
            face_colors,
            ..Part::build(RawPart { positions: m.positions, normals: m.normals, indices: m.indices, face_start: m.face_start, ..Default::default() })
        };
    }
    Ok(())
}

/// Writes the visible parts as `step`, `iges` or `brep` to `path`.
/// `doc` needs its recognised shapes if it holds meshes.
pub fn export(doc: &Document, shapes: &[u8], o: &Options, path: &Path) -> Result<()> {
    occt::silence_kernel_output();
    let mut list = items(doc, o)?;
    let mut nodes = doc.scene.nodes.clone();
    let mut title = doc.scene.name.rsplit_once('.').map_or(doc.scene.name.as_str(), |n| n.0).to_owned();
    if o.format == "igs" {
        // IGES knows no other characters.
        for name in list.iter_mut().map(|i| &mut i.name).chain(nodes.iter_mut().map(|n| &mut n.name)).chain([&mut title]) {
            *name = ascii(name);
        }
    }
    let mut out = occt::new_exporter().map_err(fail)?;
    // Locations inside a CAD file can only move and turn.
    let keep = nodes.iter().all(|n| rigid(&affine(&n.transform)));
    let mut faces = 0;

    // Equal parts with equal colours become one product.
    type Key = (usize, String, Option<Rgba>, Vec<Option<Rgba>>, Option<[u64; 12]>);
    let mut products: HashMap<Key, Option<u32>> = HashMap::new();
    let mut leaf: HashMap<u32, u32> = HashMap::new();
    for i in &list {
        let bake = if keep { DAffine3::IDENTITY } else { i.world };
        let key = (i.part, i.name.clone(), i.color, i.faces.clone(), (!keep).then(|| rows(&bake).map(f64::to_bits)));
        let id = match products.get(&key) {
            Some(id) => *id,
            None => {
                let id = product(doc, shapes, i, &bake, &mut out, &mut faces)?;
                products.insert(key, id);
                id
            }
        };
        leaf.extend(id.map(|id| (i.node, id)));
    }
    ensure!(!leaf.is_empty(), "Das Modell enthält keine Flächen");

    // Assemblies with something visible inside
    let mut children: Vec<Vec<u32>> = vec![vec![]; nodes.len()];
    let mut roots = Vec::new();
    let mut seen = vec![false; nodes.len()];
    for i in list.iter().filter(|i| leaf.contains_key(&i.node)) {
        let mut n = i.node;
        while !std::mem::replace(&mut seen[n as usize], true) {
            match nodes[n as usize].parent.filter(|_| keep) {
                Some(p) => {
                    children[p as usize].push(n);
                    n = p;
                }
                None => {
                    roots.push(n);
                    break;
                }
            }
        }
    }
    let place = |n: u32| if keep { nodes[n as usize].transform } else { IDENTITY };
    let mut pending: Vec<(u32, u32)> = Vec::new(); // assembly node, its number
    let single = roots.len() == 1 && place(roots[0]) == IDENTITY;
    let mut top = None;
    if !single {
        top = Some(out.pin_mut().add_assembly(&title).map_err(fail)?);
    }
    let enter = |n: u32, parent: Option<u32>, out: &mut occt::cxx::UniquePtr<occt::Exporter>, pending: &mut Vec<(u32, u32)>| -> Result<()> {
        let id = match leaf.get(&n) {
            Some(id) => *id,
            None => {
                let id = out.pin_mut().add_assembly(&nodes[n as usize].name).map_err(fail)?;
                pending.push((n, id));
                id
            }
        };
        if let Some(p) = parent {
            out.pin_mut().add_component(p, id, &place(n)).map_err(fail)?;
        }
        Ok(())
    };
    for r in roots {
        enter(r, top, &mut out, &mut pending)?;
    }
    while let Some((n, id)) = pending.pop() {
        for &c in &children[n as usize] {
            enter(c, Some(id), &mut out, &mut pending)?;
        }
    }

    let format = match o.format.as_str() {
        "step" => "step",
        "igs" => "iges",
        "brep" => "brep",
        f => bail!("In das Format .{f} kann nicht gespeichert werden"),
    };
    out.pin_mut().write(format, &path.to_string_lossy()).map_err(fail)?;
    if format == "step" {
        let text = std::fs::read(path)?;
        if !text.is_ascii() {
            std::fs::write(path, plain(&String::from_utf8_lossy(&text)))?;
        }
    }
    Ok(())
}

fn product(doc: &Document, shapes: &[u8], i: &Item, bake: &DAffine3, out: &mut occt::cxx::UniquePtr<occt::Exporter>, faces: &mut usize) -> Result<Option<u32>> {
    let part = &doc.parts[i.part];
    let color = rgba(i.color);
    if let Some((at, len)) = doc.scene.parts[i.part].brep {
        let bytes = shapes.get(at as usize..(at + len) as usize).context("CAD-Körper fehlt")?;
        let colors: Vec<f32> = i.faces.iter().flat_map(|c| rgba(*c)).collect();
        return out.pin_mut().add_brep(bytes, &rows(bake), &i.name, &color, &colors).map(Some).map_err(fail);
    }
    let body = Body::new(part, bake);
    if body.tris.is_empty() {
        return Ok(None);
    }
    let f = facets::build(&body, &part.mesh_faces);
    *faces += f.facets.len();
    ensure!(*faces <= MAX_FACES, "Das Netz ist zu fein für STEP, IGES und BREP. Speichere es als STL, 3MF oder OBJ.");
    let mut m = occt::Polyhedron {
        points: body.points.iter().flat_map(|p| p.to_array()).collect(),
        solid: f.shells.clone(),
        tolerance: f.tolerance,
        ..Default::default()
    };
    let mut colors = Vec::new();
    for x in &f.facets {
        m.planes.extend(x.point.to_array().into_iter().chain(x.normal.to_array()));
        m.loops.push(x.loops.len() as u32);
        for (l, copies) in x.loops.iter().zip(&x.copies) {
            m.loops.push(l.len() as u32);
            m.loops.extend(l);
            m.loops.extend(copies);
        }
        m.shell.push(x.shell);
        if !i.faces.is_empty() {
            colors.extend(rgba(i.faces[x.source as usize]));
        }
    }
    out.pin_mut().add_mesh(&m, &i.name, &color, &colors).map(Some).map_err(fail)
}

fn ascii(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        match c {
            'ä' => out.push_str("ae"),
            'ö' => out.push_str("oe"),
            'ü' => out.push_str("ue"),
            'Ä' => out.push_str("Ae"),
            'Ö' => out.push_str("Oe"),
            'Ü' => out.push_str("Ue"),
            'ß' => out.push_str("ss"),
            '–' => out.push('-'),
            c => out.push(if c == ' ' || c.is_ascii_graphic() { c } else { '_' }),
        }
    }
    out
}

/// STEP files are ASCII: other characters stand between `\X2\` and `\X0\`.
fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 64);
    let mut open = "";
    for c in text.chars() {
        let kind = if c.is_ascii() { "" } else if (c as u32) < 0x10000 { "\\X2\\" } else { "\\X4\\" };
        if kind != open {
            if !open.is_empty() {
                out.push_str("\\X0\\");
            }
            out.push_str(kind);
            open = kind;
        }
        match kind {
            "" => out.push(c),
            "\\X2\\" => out.push_str(&format!("{:04X}", c as u32)),
            _ => out.push_str(&format!("{:08X}", c as u32)),
        }
    }
    out
}
