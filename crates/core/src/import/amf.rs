use super::*;
use glam::{DMat3, EulerRot};
use roxmltree::{Document, Node as Xml};
use std::collections::HashMap;

fn child<'a, 'i>(n: Xml<'a, 'i>, name: &str) -> Option<Xml<'a, 'i>> {
    n.children().find(|c| c.tag_name().name().eq_ignore_ascii_case(name))
}
fn all<'a, 'i>(n: Xml<'a, 'i>, name: &'static str) -> impl Iterator<Item = Xml<'a, 'i>> {
    n.children().filter(move |c| c.tag_name().name().eq_ignore_ascii_case(name))
}
fn num(n: Xml, name: &str) -> Option<f64> {
    child(n, name)?.text()?.trim().parse().ok()
}
fn color(n: Xml) -> Option<[f32; 4]> {
    let c = child(n, "color")?;
    Some([num(c, "r")? as f32, num(c, "g")? as f32, num(c, "b")? as f32, num(c, "a").unwrap_or(1.0) as f32])
}
fn label(n: Xml) -> Option<String> {
    all(n, "metadata").find(|m| m.attribute("type") == Some("name")).and_then(|m| m.text()).map(|s| s.trim().to_owned())
}

pub fn read(bytes: &[u8], name: &str) -> Result<RawScene> {
    let inflated;
    let bytes = if bytes.starts_with(b"PK") {
        inflated = inflate(bytes)?;
        &inflated
    } else {
        bytes
    };
    let text = String::from_utf8_lossy(bytes);
    let doc = Document::parse(&text).context("Die AMF-Datei enthält fehlerhaftes XML")?;
    let root = doc.root_element();
    let scale = unit_scale(root.attribute("unit").unwrap_or("millimeter"));
    let materials: HashMap<&str, [f32; 4]> =
        all(root, "material").filter_map(|m| Some((m.attribute("id")?, color(m)?))).collect();
    let mut scene = RawScene::default();
    // object id -> (name, [(mesh, colour)])
    let mut objects: HashMap<&str, (String, Vec<(u32, Option<[f32; 4]>)>)> = HashMap::new();
    let mut order = Vec::new();
    for o in all(root, "object") {
        let id = o.attribute("id").unwrap_or("");
        let mut volumes = Vec::new();
        for mesh in all(o, "mesh") {
            let points: Vec<DVec3> = child(mesh, "vertices")
                .into_iter()
                .flat_map(|v| all(v, "vertex"))
                .map(|v| {
                    let c = child(v, "coordinates").context("AMF-Eckpunkt ohne Koordinaten")?;
                    Ok(DVec3::new(
                        num(c, "x").context("AMF-Koordinate fehlt")?,
                        num(c, "y").context("AMF-Koordinate fehlt")?,
                        num(c, "z").context("AMF-Koordinate fehlt")?,
                    ) * scale)
                })
                .collect::<Result<_>>()?;
            for v in all(mesh, "volume") {
                let mut s = Soup { positions: points.clone(), ..Default::default() };
                for t in all(v, "triangle") {
                    let i = |k| num(t, k).map(|x| x as u32).context("Ungültiges AMF-Dreieck");
                    s.triangles.push([i("v1")?, i("v2")?, i("v3")?]);
                    s.colors.push(color(t).unwrap_or([0., 0., 0., -1.]));
                }
                if s.colors.iter().all(|c| c[3] < 0.0) {
                    s.colors.clear();
                }
                let c = color(v).or_else(|| materials.get(v.attribute("materialid")?).copied()).or_else(|| color(o));
                volumes.push((scene.mesh(s), c));
            }
        }
        objects.insert(id, (label(o).unwrap_or_else(|| format!("Objekt {id}")), volumes));
        order.push(id);
    }
    let mut placed: Vec<(&str, DAffine3)> = Vec::new();
    for c in all(root, "constellation") {
        for i in all(c, "instance") {
            let v = |k| num(i, k).unwrap_or(0.0);
            let r = DMat3::from_euler(EulerRot::ZYX, v("rz").to_radians(), v("ry").to_radians(), v("rx").to_radians());
            let t = DVec3::new(v("deltax"), v("deltay"), v("deltaz")) * scale;
            placed.push((i.attribute("objectid").unwrap_or(""), DAffine3 { matrix3: r, translation: t }));
        }
    }
    placed.retain(|p| objects.contains_key(p.0));
    if placed.is_empty() {
        placed = order.into_iter().map(|id| (id, DAffine3::IDENTITY)).collect();
    }
    let root_id = (placed.len() > 1).then(|| scene.group(None, name, DAffine3::IDENTITY));
    for (id, t) in placed {
        let (label, volumes) = &objects[id];
        if let [(mesh, c)] = volumes[..] {
            scene.leaf(root_id, label.clone(), mesh, t, c);
            continue;
        }
        let g = scene.group(root_id, label.clone(), t);
        for (k, (mesh, c)) in volumes.iter().enumerate() {
            scene.leaf(Some(g), format!("{label} – Volumen {}", k + 1), *mesh, DAffine3::IDENTITY, *c);
        }
    }
    Ok(scene)
}
