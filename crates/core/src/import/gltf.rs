use super::*;
use crate::words::word;
use base64::Engine;
use glam::{DMat4, DQuat};
use serde_json::Value;

struct Gltf<'a> {
    json: &'a Value,
    buffers: Vec<Vec<u8>>,
}

pub fn read(bytes: &[u8], name: &str, dir: &Path) -> Result<RawScene> {
    let mut embedded = None;
    let json: Value = if bytes.starts_with(b"glTF") {
        let mut at = 12;
        let mut doc = None;
        while let Some(h) = bytes.get(at..at + 8) {
            let len = u32::from_le_bytes(h[..4].try_into()?) as usize;
            let data = bytes.get(at + 8..at + 8 + len).context("The GLB file is incomplete")?;
            match &h[4..8] {
                b"JSON" => doc = Some(serde_json::from_slice(data)?),
                b"BIN\0" => embedded = Some(data.to_vec()),
                _ => {}
            }
            at += 8 + len.next_multiple_of(4);
        }
        doc.context("The GLB file contains no scene")?
    } else {
        serde_json::from_slice(bytes).context("The glTF file contains faulty JSON")?
    };
    for ext in json["extensionsRequired"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        ensure!(
            !matches!(ext, "KHR_draco_mesh_compression" | "EXT_meshopt_compression"),
            "Compressed glTF geometry ({ext}) is not supported"
        );
    }
    let mut buffers = Vec::new();
    for b in json["buffers"].as_array().into_iter().flatten() {
        buffers.push(match b["uri"].as_str() {
            None => embedded.take().context("Eingebettete glTF-Daten fehlen")?,
            Some(uri) if uri.starts_with("data:") => {
                let data = uri.split_once(";base64,").context("Unbekannte Daten-URI")?.1;
                base64::engine::general_purpose::STANDARD.decode(data)?
            }
            Some(uri) => std::fs::read(companion(dir, &uri.replace("%20", " "))?)?,
        });
    }
    let g = Gltf { json: &json, buffers };
    let mut scene = RawScene::default();
    let mut meshes: Vec<Vec<(u32, Option<[f32; 4]>)>> = Vec::new();
    for m in json["meshes"].as_array().into_iter().flatten() {
        let mut prims = Vec::new();
        for p in m["primitives"].as_array().into_iter().flatten() {
            if let Some(soup) = g.primitive(p)? {
                prims.push((soup, g.color(p)));
            }
        }
        meshes.push(scene.merged(prims).into_iter().collect());
    }
    let roots: Vec<u64> = match json["scenes"][json["scene"].as_u64().unwrap_or(0) as usize]["nodes"].as_array() {
        Some(n) => n.iter().filter_map(Value::as_u64).collect(),
        None => (0..json["nodes"].as_array().map_or(0, Vec::len) as u64).collect(),
    };
    let top = scene.group(None, name, y_up());
    for r in roots {
        g.node(r as usize, top, &meshes, &mut scene, 0)?;
    }
    Ok(scene)
}

impl Gltf<'_> {
    fn node(&self, index: usize, parent: u32, meshes: &[Vec<(u32, Option<[f32; 4]>)>], scene: &mut RawScene, depth: usize) -> Result<()> {
        ensure!(depth < 256, "Zu tief verschachtelte glTF-Szene");
        let n = &self.json["nodes"][index];
        let list = |k: &str| -> Option<Vec<f64>> { n[k].as_array().map(|a| a.iter().filter_map(Value::as_f64).collect()) };
        let mut t = match list("matrix").filter(|m| m.len() == 16) {
            Some(m) => DAffine3::from_mat4(DMat4::from_cols_slice(&m)),
            None => {
                let s = list("scale").filter(|v| v.len() == 3).map_or(DVec3::ONE, |v| DVec3::from_slice(&v));
                let r = list("rotation").filter(|v| v.len() == 4).map_or(DQuat::IDENTITY, |v| DQuat::from_slice(&v).normalize());
                let p = list("translation").filter(|v| v.len() == 3).map_or(DVec3::ZERO, |v| DVec3::from_slice(&v));
                DAffine3::from_scale_rotation_translation(s, r, p)
            }
        };
        // Vertices are converted to millimetres in `positions`.
        t.translation *= 1000.0;
        let prims: &[_] = n["mesh"].as_u64().and_then(|m| meshes.get(m as usize)).map_or(&[], Vec::as_slice);
        let name = n["name"]
            .as_str()
            .or_else(|| self.json["meshes"][n["mesh"].as_u64()? as usize]["name"].as_str())
            .map_or_else(|| format!("Knoten {}", index + 1), str::to_owned);
        let children: Vec<u64> = n["children"].as_array().into_iter().flatten().filter_map(Value::as_u64).collect();
        if let ([(mesh, color)], true) = (prims, children.is_empty()) {
            scene.leaf(Some(parent), name, *mesh, t, *color);
            return Ok(());
        }
        if prims.is_empty() && children.is_empty() {
            return Ok(());
        }
        let id = scene.group(Some(parent), name.clone(), t);
        for (k, (mesh, color)) in prims.iter().enumerate() {
            scene.leaf(Some(id), format!("{name} – {} {}", word("Mesh", "Netz"), k + 1), *mesh, DAffine3::IDENTITY, *color);
        }
        for c in children {
            self.node(c as usize, id, meshes, scene, depth + 1)?;
        }
        Ok(())
    }

    fn color(&self, prim: &Value) -> Option<[f32; 4]> {
        let m = &self.json["materials"][prim["material"].as_u64()? as usize];
        let f = m["pbrMetallicRoughness"]["baseColorFactor"].as_array()?;
        let c: Vec<f32> = f.iter().filter_map(Value::as_f64).map(|v| v as f32).collect();
        let alpha = if m["alphaMode"] == "BLEND" { *c.get(3)? } else { 1.0 };
        Some([to_srgb(*c.first()?), to_srgb(*c.get(1)?), to_srgb(*c.get(2)?), alpha])
    }

    fn primitive(&self, p: &Value) -> Result<Option<Soup>> {
        let mode = p["mode"].as_u64().unwrap_or(4);
        let Some(pos) = p["attributes"]["POSITION"].as_u64() else { return Ok(None) };
        if !(4..=6).contains(&mode) {
            return Ok(None);
        }
        let v = self.accessor(pos as usize, 3)?;
        let positions: Vec<DVec3> = v.chunks_exact(3).map(|p| DVec3::from_slice(p) * 1000.0).collect();
        let idx: Vec<u32> = match p["indices"].as_u64() {
            Some(i) => self.accessor(i as usize, 1)?.into_iter().map(|x| x as u32).collect(),
            None => (0..positions.len() as u32).collect(),
        };
        let triangles = match mode {
            4 => idx.chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect(),
            5 => idx.windows(3).enumerate().map(|(i, t)| if i % 2 == 0 { [t[0], t[1], t[2]] } else { [t[1], t[0], t[2]] }).collect(),
            _ => idx.windows(2).skip(1).map(|t| [idx[0], t[0], t[1]]).collect(),
        };
        Ok(Some(Soup { positions, triangles, colors: vec![] }))
    }

    fn accessor(&self, index: usize, comps: usize) -> Result<Vec<f64>> {
        let a = &self.json["accessors"][index];
        ensure!(a.is_object(), "Invalid glTF reference");
        ensure!(a["sparse"].is_null(), "Sparse glTF data is not supported");
        let ty = a["componentType"].as_u64().unwrap_or(0);
        let size = match ty {
            5120 | 5121 => 1,
            5122 | 5123 => 2,
            5125 | 5126 => 4,
            _ => bail!("Unbekannter glTF-Datentyp"),
        };
        let view = &self.json["bufferViews"][a["bufferView"].as_u64().context("glTF data block missing")? as usize];
        let buffer = self.buffers.get(view["buffer"].as_u64().unwrap_or(0) as usize).context("glTF buffer missing")?;
        let start = (view["byteOffset"].as_u64().unwrap_or(0) + a["byteOffset"].as_u64().unwrap_or(0)) as usize;
        let stride = view["byteStride"].as_u64().map_or(size * comps, |s| s as usize);
        let count = a["count"].as_u64().unwrap_or(0) as usize;
        let normalized = a["normalized"].as_bool().unwrap_or(false);
        let last = count.checked_sub(1).and_then(|n| n.checked_mul(stride)?.checked_add(start + size * comps)).unwrap_or(0);
        ensure!(last <= buffer.len(), "The glTF file is incomplete");
        let mut out = Vec::with_capacity(count * comps);
        for i in 0..count {
            for c in 0..comps {
                let b = &buffer[start + i * stride + c * size..][..size];
                let (v, max) = match ty {
                    5120 => (b[0] as i8 as f64, 127.0),
                    5121 => (b[0] as f64, 255.0),
                    5122 => (i16::from_le_bytes([b[0], b[1]]) as f64, 32767.0),
                    5123 => (u16::from_le_bytes([b[0], b[1]]) as f64, 65535.0),
                    5125 => (u32::from_le_bytes(b.try_into()?) as f64, 1.0),
                    _ => (f32::from_le_bytes(b.try_into()?) as f64, 1.0),
                };
                out.push(if normalized { (v / max).max(-1.0) } else { v });
            }
        }
        Ok(out)
    }
}
