use super::*;
use std::collections::HashMap;

/// From the material and from the vertices
type Colors = (Option<[f32; 4]>, Option<[f32; 4]>);

pub fn read(bytes: &[u8], name: &str, dir: &Path) -> Result<RawScene> {
    let text = String::from_utf8_lossy(bytes);
    let mut scene = RawScene::default();
    let mut points: Vec<DVec3> = Vec::new();
    // Colours behind the coordinates; used if they do not blend inside faces
    let mut rgb: Vec<Option<[f32; 4]>> = Vec::new();
    let mut blended = false;
    let mut materials: HashMap<String, [f32; 4]> = HashMap::new();
    let mut color: Option<[f32; 4]> = None;
    // Triangles with global indices, per object/group
    let mut groups: Vec<(String, Vec<[u32; 3]>, Vec<Colors>)> = vec![(name.into(), vec![], vec![])];
    let mut poly = Vec::new();
    let mut pending = String::new();
    for raw in text.lines() {
        let line = if let Some(part) = raw.trim_end().strip_suffix('\\') {
            pending.push_str(part);
            pending.push(' ');
            continue;
        } else if pending.is_empty() {
            std::borrow::Cow::Borrowed(raw.trim())
        } else {
            let l = std::mem::take(&mut pending) + raw;
            std::borrow::Cow::Owned(l.trim().to_owned())
        };
        let (key, rest) = line.split_once(char::is_whitespace).unwrap_or((&line, ""));
        match key {
            "v" => {
                let v: Vec<f64> = floats(rest).take(6).collect();
                ensure!(v.len() >= 3, "Ungültiger Eckpunkt in der OBJ-Datei: '{line}'");
                points.push(DVec3::from_slice(&v));
                rgb.push((v.len() == 6).then(|| [v[3] as f32, v[4] as f32, v[5] as f32, 1.0]));
            }
            "f" => {
                poly.clear();
                for w in rest.split_ascii_whitespace() {
                    let i: i64 = w.split('/').next().unwrap_or("").parse().with_context(|| format!("Ungültige Fläche: '{line}'"))?;
                    let i = if i < 0 { points.len() as i64 + i } else { i - 1 };
                    ensure!((0..points.len() as i64).contains(&i), "Fläche verweist auf unbekannten Eckpunkt: '{line}'");
                    poly.push(i as u32);
                }
                let g = groups.last_mut().unwrap();
                polygon(&points, &poly, &mut g.1);
                let own = poly.first().and_then(|&i| rgb[i as usize]);
                blended |= poly.iter().any(|&i| rgb[i as usize] != own);
                g.2.resize(g.1.len(), (color, own));
            }
            "o" | "g" => groups.push((if rest.is_empty() { name } else { rest.trim() }.to_owned(), vec![], vec![])),
            "usemtl" => color = materials.get(rest.trim()).copied(),
            "mtllib" => match companion(dir, rest.trim()).and_then(|p| Ok(std::fs::read(p)?)) {
                Ok(b) => read_mtl(&String::from_utf8_lossy(&b), &mut materials),
                Err(_) => scene.warnings.push(format!("Materialdatei '{}' wurde nicht gefunden; Farben fehlen.", rest.trim())),
            },
            _ => {}
        }
    }
    let groups = groups.into_iter().map(|(n, t, c)| (n, t, c.into_iter().map(|(m, v)| m.or(v.filter(|_| !blended))).collect::<Vec<_>>()));
    let mut groups: Vec<_> = groups.collect();
    groups.retain(|g| !g.1.is_empty());
    let parent = (groups.len() > 1).then(|| scene.group(None, name, DAffine3::IDENTITY));
    for (label, tris, colors) in groups {
        let mut map: HashMap<u32, u32> = HashMap::new();
        let mut s = Soup::default();
        for t in &tris {
            s.triangles.push(t.map(|i| {
                *map.entry(i).or_insert_with(|| {
                    s.positions.push(points[i as usize]);
                    s.positions.len() as u32 - 1
                })
            }));
        }
        let uniform = colors.iter().all(|c| *c == colors[0]);
        if !uniform {
            s.colors = colors.iter().map(|c| c.unwrap_or([0., 0., 0., -1.])).collect();
        }
        let m = scene.mesh(s);
        scene.leaf(parent, label, m, DAffine3::IDENTITY, if uniform { colors[0] } else { None });
    }
    Ok(scene)
}

fn read_mtl(text: &str, out: &mut HashMap<String, [f32; 4]>) {
    let mut current = String::new();
    for line in text.lines() {
        let (key, rest) = line.trim().split_once(char::is_whitespace).unwrap_or((line.trim(), ""));
        let v: Vec<f32> = floats(rest).map(|v| v as f32).collect();
        match key {
            "newmtl" => {
                current = rest.trim().to_owned();
                out.insert(current.clone(), [0.8, 0.8, 0.8, 1.0]);
            }
            "Kd" if v.len() >= 3 => {
                if let Some(m) = out.get_mut(&current) {
                    m[..3].copy_from_slice(&v[..3]);
                }
            }
            "d" | "Tr" if !v.is_empty() => {
                if let Some(m) = out.get_mut(&current) {
                    m[3] = if key == "d" { v[0] } else { 1.0 - v[0] };
                }
            }
            _ => {}
        }
    }
}
