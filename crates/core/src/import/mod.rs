//! Readers for tessellated formats. B-rep formats are read by the CAD kernel.

mod amf;
mod dae;
mod gltf;
mod obj;
mod off;
mod ply;
mod stl;
mod tds;
mod threemf;
mod vrml;

use crate::model::Node;
pub use crate::segment::Soup;
use anyhow::{bail, ensure, Context, Result};
use glam::{DAffine3, DVec3};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

/// Upper limit for decompressed archive members (protection against bombs).
const MAX_INFLATED: u64 = 4 << 30;

#[derive(Default)]
pub struct RawScene {
    pub nodes: Vec<Node>,
    pub meshes: Vec<Soup>,
    pub warnings: Vec<String>,
}

impl RawScene {
    pub fn group(&mut self, parent: Option<u32>, name: impl Into<String>, transform: DAffine3) -> u32 {
        self.push(parent, name.into(), None, transform, None)
    }

    pub fn mesh(&mut self, soup: Soup) -> u32 {
        self.meshes.push(soup);
        self.meshes.len() as u32 - 1
    }

    /// Joins the differently coloured pieces of one object.
    fn merged(&mut self, pieces: Vec<(Soup, Option<[f32; 4]>)>) -> Option<(u32, Option<[f32; 4]>)> {
        let first = pieces.first()?.1;
        let uniform = pieces.iter().all(|p| p.1 == first);
        let mut all = Soup::default();
        for (s, c) in pieces {
            let base = all.positions.len() as u32;
            all.positions.extend(s.positions);
            all.triangles.extend(s.triangles.into_iter().map(|t| t.map(|i| i.saturating_add(base))));
            if !uniform {
                all.colors.resize(all.triangles.len(), c.unwrap_or([0., 0., 0., -1.]));
            }
        }
        Some((self.mesh(all), first.filter(|_| uniform)))
    }

    pub fn leaf(&mut self, parent: Option<u32>, name: impl Into<String>, mesh: u32, transform: DAffine3, color: Option<[f32; 4]>) {
        self.push(parent, name.into(), Some(mesh), transform, color);
    }

    fn push(&mut self, parent: Option<u32>, name: String, part: Option<u32>, transform: DAffine3, color: Option<[f32; 4]>) -> u32 {
        self.nodes.push(Node { parent, name, part, transform: crate::model::rows(&transform), color });
        self.nodes.len() as u32 - 1
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reader {
    /// Read by the CAD kernel under the given format name.
    Kernel(&'static str),
    Mesh,
}

pub struct Format {
    pub name: &'static str,
    pub extensions: &'static [&'static str],
    pub reader: Reader,
    pub exact: bool,
}

pub const FORMATS: &[Format] = &[
    Format { name: "STEP", extensions: &["step", "stp", "p21", "stpz", "stepz"], reader: Reader::Kernel("step"), exact: true },
    Format { name: "IGES", extensions: &["iges", "igs"], reader: Reader::Kernel("iges"), exact: true },
    Format { name: "BREP", extensions: &["brep", "brp", "rle", "bbrep"], reader: Reader::Kernel("brep"), exact: true },
    Format { name: "STL", extensions: &["stl"], reader: Reader::Mesh, exact: false },
    Format { name: "OBJ", extensions: &["obj"], reader: Reader::Mesh, exact: false },
    Format { name: "3MF", extensions: &["3mf"], reader: Reader::Mesh, exact: false },
    Format { name: "AMF", extensions: &["amf"], reader: Reader::Mesh, exact: false },
    Format { name: "PLY", extensions: &["ply"], reader: Reader::Mesh, exact: false },
    Format { name: "OFF", extensions: &["off"], reader: Reader::Mesh, exact: false },
    Format { name: "glTF", extensions: &["gltf", "glb"], reader: Reader::Mesh, exact: false },
    Format { name: "COLLADA", extensions: &["dae"], reader: Reader::Mesh, exact: false },
    Format { name: "3DS", extensions: &["3ds"], reader: Reader::Mesh, exact: false },
    Format { name: "VRML 2.0", extensions: &["wrl", "vrml"], reader: Reader::Mesh, exact: false },
];

/// Files that accompany a model but are not models themselves.
pub const COMPANIONS: &[&str] = &["mtl", "bin"];

pub fn extension(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase()
}

pub fn format_of(path: &Path) -> Option<&'static Format> {
    let ext = extension(path);
    FORMATS.iter().find(|f| f.extensions.contains(&ext.as_str()))
}

pub fn read_mesh_file(path: &Path) -> Result<RawScene> {
    read_mesh(path, &std::fs::read(path).context("The file cannot be opened for reading")?)
}

/// `path` names the format and the place of companion files.
pub fn read_mesh(path: &Path, bytes: &[u8]) -> Result<RawScene> {
    let ext = extension(path);
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let dir = path.parent().unwrap_or(Path::new("."));
    let scene = match ext.as_str() {
        "stl" => stl::read(bytes, &stem),
        "obj" => obj::read(bytes, &stem, dir),
        "ply" => ply::read(bytes, &stem),
        "off" => off::read(bytes, &stem),
        "3mf" => threemf::read(bytes, &stem),
        "amf" => amf::read(bytes, &stem),
        "gltf" | "glb" => gltf::read(bytes, &stem, dir),
        "dae" => dae::read(bytes, &stem),
        "3ds" => tds::read(bytes, &stem),
        "wrl" | "vrml" => vrml::read(bytes, &stem),
        _ => bail!("The format .{ext} is not supported"),
    }?;
    ensure!(scene.meshes.iter().any(|m| !m.triangles.is_empty()), "The file contains no triangles");
    for m in &scene.meshes {
        let n = m.positions.len() as u32;
        ensure!(m.triangles.iter().flatten().all(|&i| i < n), "The file refers to vertices that do not exist");
    }
    Ok(scene)
}

/// Unpacks gzip- or ZIP-compressed STEP files (`.stpz`).
pub fn inflate(bytes: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    if bytes.starts_with(&[0x1f, 0x8b]) {
        flate2::read::MultiGzDecoder::new(bytes).take(MAX_INFLATED).read_to_end(&mut out)?;
    } else if bytes.starts_with(b"PK") {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes))?;
        let index = (0..zip.len())
            .find(|&i| zip.by_index(i).is_ok_and(|f| f.is_file()))
            .context("The archive is empty")?;
        zip.by_index(index)?.take(MAX_INFLATED).read_to_end(&mut out)?;
    } else {
        bail!("Unbekannte Komprimierung");
    }
    ensure!((out.len() as u64) < MAX_INFLATED, "The unpacked file is too large");
    Ok(out)
}

/// Resolves a file reference from inside a model; never leaves `dir`.
fn companion(dir: &Path, reference: &str) -> Result<PathBuf> {
    let rel = PathBuf::from(reference.replace('\\', "/"));
    let direct = dir.join(&rel);
    if rel.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir)) && direct.is_file() {
        return Ok(direct);
    }
    let name = rel.file_name().context("Invalid file reference")?;
    let flat = dir.join(name);
    ensure!(flat.is_file(), "Companion file '{}' is missing", name.to_string_lossy());
    Ok(flat)
}

/// Fan triangulation of a polygon; concave planar polygons use ear clipping.
fn polygon(positions: &[DVec3], poly: &[u32], out: &mut Vec<[u32; 3]>) {
    if poly.len() < 3 {
        return;
    }
    if poly.len() == 3 {
        out.push([poly[0], poly[1], poly[2]]);
        return;
    }
    let p: Option<Vec<DVec3>> = poly.iter().map(|&i| positions.get(i as usize).copied()).collect();
    if let Some(p) = p {
        let mut n = DVec3::ZERO;
        for i in 0..p.len() {
            n += (p[i] - p[0]).cross(p[(i + 1) % p.len()] - p[0]);
        }
        let n = n.normalize_or_zero();
        let convex = (0..p.len()).all(|i| {
            let (a, b, c) = (p[i], p[(i + 1) % p.len()], p[(i + 2) % p.len()]);
            (b - a).cross(c - b).dot(n) >= 0.0
        });
        if n != DVec3::ZERO && !convex {
            let u = n.any_orthonormal_vector();
            let v = n.cross(u);
            let flat: Vec<f64> = p.iter().flat_map(|q| [(*q - p[0]).dot(u), (*q - p[0]).dot(v)]).collect();
            if let Ok(t) = earcutr::earcut(&flat, &[], 2) {
                if !t.is_empty() {
                    for k in t.chunks_exact(3) {
                        let mut tri = [poly[k[0]], poly[k[1]], poly[k[2]]];
                        let [a, b, c] = [p[k[0]], p[k[1]], p[k[2]]];
                        if (b - a).cross(c - a).dot(n) < 0.0 {
                            tri.swap(1, 2);
                        }
                        out.push(tri);
                    }
                    return;
                }
            }
        }
    }
    for k in 1..poly.len() - 1 {
        out.push([poly[0], poly[k], poly[k + 1]]);
    }
}

fn to_srgb(c: f32) -> f32 {
    if c <= 0.0031308 { c * 12.92 } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 }
}

/// `#RRGGBB` or `#RRGGBBAA`
fn hex_color(s: &str) -> Option<[f32; 4]> {
    let h = s.trim().strip_prefix('#')?;
    let b = |i: usize| h.get(i..i + 2).and_then(|x| u8::from_str_radix(x, 16).ok()).map(|v| v as f32 / 255.0);
    Some([b(0)?, b(2)?, b(4)?, if h.len() >= 8 { b(6)? } else { 1.0 }])
}

/// Millimetres per unit name.
fn unit_scale(unit: &str) -> f64 {
    match unit.to_ascii_lowercase().as_str() {
        "micron" => 1e-3,
        "centimeter" => 10.0,
        "meter" => 1000.0,
        "inch" => 25.4,
        "foot" | "feet" => 304.8,
        _ => 1.0,
    }
}

fn floats(s: &str) -> impl Iterator<Item = f64> + '_ {
    s.split_ascii_whitespace().map_while(|t| t.parse().ok())
}

fn affine_columns(m: &[f64]) -> Option<DAffine3> {
    (m.len() == 12).then(|| DAffine3::from_cols_slice(m))
}

fn y_up() -> DAffine3 {
    DAffine3::from_rotation_x(std::f64::consts::FRAC_PI_2)
}

#[cfg(test)]
mod tests;
