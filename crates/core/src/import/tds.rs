use super::*;
use std::collections::HashMap;

/// 3D Studio chunk: (id, payload), yielding siblings.
struct Chunks<'a>(&'a [u8]);

impl<'a> Iterator for Chunks<'a> {
    type Item = (u16, &'a [u8]);
    fn next(&mut self) -> Option<Self::Item> {
        let id = u16::from_le_bytes(self.0.get(..2)?.try_into().ok()?);
        let len = u32::from_le_bytes(self.0.get(2..6)?.try_into().ok()?) as usize;
        let len = len.clamp(6, self.0.len());
        let body = &self.0[6..len];
        self.0 = &self.0[len..];
        Some((id, body))
    }
}

fn find(data: &[u8], id: u16) -> Option<&[u8]> {
    Chunks(data).find(|c| c.0 == id).map(|c| c.1)
}

fn cstr(data: &[u8]) -> (String, &[u8]) {
    let n = data.iter().position(|&b| b == 0).unwrap_or(data.len());
    (data[..n].iter().map(|&b| b as char).collect(), data.get(n + 1..).unwrap_or(&[]))
}

fn u16_at(d: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(d.get(at..at + 2)?.try_into().ok()?))
}

pub fn read(bytes: &[u8], name: &str) -> Result<RawScene> {
    let (id, main) = Chunks(bytes).next().context("Die 3DS-Datei ist leer")?;
    ensure!(id == 0x4D4D, "Die Datei ist keine 3DS-Datei");
    let edit = find(main, 0x3D3D).context("Die 3DS-Datei enthält keine Geometrie")?;
    let mut materials: HashMap<String, [f32; 4]> = HashMap::new();
    for (_, m) in Chunks(edit).filter(|c| c.0 == 0xAFFF) {
        let label = find(m, 0xA000).map(|d| cstr(d).0).unwrap_or_default();
        if let Some(d) = find(m, 0xA020) {
            let c = if let Some(b) = find(d, 0x0011).filter(|b| b.len() >= 3) {
                [b[0], b[1], b[2]].map(|v| v as f32 / 255.0)
            } else if let Some(b) = find(d, 0x0010).filter(|b| b.len() >= 12) {
                [0, 4, 8].map(|k| f32::from_le_bytes(b[k..k + 4].try_into().unwrap()))
            } else {
                continue;
            };
            materials.insert(label, [c[0], c[1], c[2], 1.0]);
        }
    }
    let mut scene = RawScene::default();
    let mut parts = Vec::new();
    for (_, o) in Chunks(edit).filter(|c| c.0 == 0x4000) {
        let (label, rest) = cstr(o);
        for (_, mesh) in Chunks(rest).filter(|c| c.0 == 0x4100) {
            let mut s = Soup::default();
            if let Some(v) = find(mesh, 0x4110) {
                let n = u16_at(v, 0).unwrap_or(0) as usize;
                for p in v[2..].chunks_exact(12).take(n) {
                    let f = |k: usize| f32::from_le_bytes(p[k..k + 4].try_into().unwrap()) as f64;
                    s.positions.push(DVec3::new(f(0), f(4), f(8)));
                }
            }
            let mut color = None;
            if let Some(v) = find(mesh, 0x4120) {
                let n = u16_at(v, 0).unwrap_or(0) as usize;
                s.triangles.extend(v[2..].chunks_exact(8).take(n).map(|t| [0, 2, 4].map(|k| u16_at(t, k).unwrap_or(0) as u32)));
                let groups: Vec<_> = Chunks(v.get(2 + n * 8..).unwrap_or(&[]))
                    .filter(|c| c.0 == 0x4130)
                    .filter_map(|(_, g)| {
                        let (label, list) = cstr(g);
                        Some((*materials.get(&label)?, list))
                    })
                    .collect();
                if let [(c, _)] = groups[..] {
                    color = Some(c);
                } else if !groups.is_empty() {
                    s.colors = vec![[0., 0., 0., -1.]; s.triangles.len()];
                    for (c, list) in groups {
                        for k in 0..u16_at(list, 0).unwrap_or(0) as usize {
                            if let Some(slot) = u16_at(list, 2 + k * 2).and_then(|i| s.colors.get_mut(i as usize)) {
                                *slot = c;
                            }
                        }
                    }
                }
            }
            if !s.triangles.is_empty() {
                parts.push((label.clone(), s, color));
            }
        }
    }
    let parent = (parts.len() > 1).then(|| scene.group(None, name, DAffine3::IDENTITY));
    for (label, s, color) in parts {
        let m = scene.mesh(s);
        scene.leaf(parent, if label.is_empty() { name.to_owned() } else { label }, m, DAffine3::IDENTITY, color);
    }
    Ok(scene)
}
