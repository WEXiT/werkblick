use super::*;
use roxmltree::{Document, Node as Xml};
use std::collections::HashMap;

enum Object {
    Mesh { mesh: u32, color: Option<[f32; 4]> },
    Group(Vec<((String, String), DAffine3)>),
}

/// Objects are keyed by (model file, id) – the production extension spreads
/// them over several files.
type Objects = HashMap<(String, String), (String, Object)>;

pub fn read(bytes: &[u8], name: &str) -> Result<RawScene> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).context("Die Datei ist kein gültiges 3MF-Archiv")?;
    let mut files: Vec<(String, String)> = Vec::new();
    for i in 0..zip.len() {
        let f = zip.by_index(i)?;
        if f.name().to_ascii_lowercase().ends_with(".model") {
            let path = format!("/{}", f.name().trim_start_matches('/'));
            let mut s = String::new();
            f.take(MAX_INFLATED).read_to_string(&mut s)?;
            files.push((path, s));
        }
    }
    ensure!(!files.is_empty(), "Das 3MF-Archiv enthält kein Modell");
    let mut scene = RawScene::default();
    let mut objects = Objects::new();
    let mut items: Vec<((String, String), DAffine3)> = Vec::new();
    let mut scale = 1.0;
    for (path, xml) in &files {
        let doc = Document::parse(xml).with_context(|| format!("Fehlerhaftes XML in {path}"))?;
        let root = doc.root_element();
        collect(&root, path, &mut scene, &mut objects)?;
        let own = children(&root, "build").flat_map(|b| children(&b, "item").collect::<Vec<_>>());
        let list: Vec<_> = own
            .filter_map(|i| Some(((ref_path(&i, path), i.attribute("objectid")?.to_owned()), transform(&i))))
            .collect();
        if !list.is_empty() || files.len() == 1 {
            scale = unit_scale(root.attribute("unit").unwrap_or("millimeter"));
        }
        items.extend(list);
    }
    if items.is_empty() {
        let mut keys: Vec<_> = objects.keys().cloned().collect();
        keys.sort();
        items = keys.into_iter().map(|k| (k, DAffine3::IDENTITY)).collect();
    }
    let s = DAffine3::from_scale(DVec3::splat(scale));
    // Scale vertices rather than transforms so that nodes stay rigid.
    if scale != 1.0 {
        scene.meshes.iter_mut().flat_map(|m| &mut m.positions).for_each(|p| *p *= scale);
    }
    let rescale = |t: &DAffine3| s * *t * s.inverse();
    let parent = (items.len() > 1).then(|| scene.group(None, name, DAffine3::IDENTITY));
    for (key, t) in &items {
        place(&mut scene, &objects, key, parent, rescale(t), &rescale, name, 0)?;
    }
    Ok(scene)
}

#[allow(clippy::too_many_arguments)]
fn place(
    scene: &mut RawScene,
    objects: &Objects,
    key: &(String, String),
    parent: Option<u32>,
    t: DAffine3,
    rescale: &dyn Fn(&DAffine3) -> DAffine3,
    fallback: &str,
    depth: usize,
) -> Result<()> {
    ensure!(depth < 64, "Zu tief verschachtelte 3MF-Objekte");
    let Some((label, object)) = objects.get(key) else {
        scene.warnings.push(format!("3MF-Objekt {} fehlt.", key.1));
        return Ok(());
    };
    let label = if label.is_empty() { format!("{fallback} {}", key.1) } else { label.clone() };
    match object {
        Object::Mesh { mesh, color } => scene.leaf(parent, label, *mesh, t, *color),
        Object::Group(list) => {
            let id = scene.group(parent, label.clone(), t);
            for (k, m) in list {
                place(scene, objects, k, Some(id), rescale(m), rescale, &label, depth + 1)?;
            }
        }
    }
    Ok(())
}

fn children<'a, 'i>(n: &Xml<'a, 'i>, name: &'static str) -> impl Iterator<Item = Xml<'a, 'i>> {
    n.children().filter(move |c| c.tag_name().name() == name)
}

fn ref_path(n: &Xml, own: &str) -> String {
    n.attributes().find(|a| a.name() == "path").map_or(own.to_owned(), |a| a.value().to_owned())
}

fn transform(n: &Xml) -> DAffine3 {
    n.attribute("transform").and_then(|t| affine_columns(&floats(t).collect::<Vec<_>>())).unwrap_or(DAffine3::IDENTITY)
}

fn collect(root: &Xml, path: &str, scene: &mut RawScene, objects: &mut Objects) -> Result<()> {
    let mut palette: HashMap<&str, Vec<Option<[f32; 4]>>> = HashMap::new();
    for res in children(root, "resources") {
        for r in res.children() {
            let (item, attr) = match r.tag_name().name() {
                "basematerials" => ("base", "displaycolor"),
                "colorgroup" => ("color", "color"),
                _ => continue,
            };
            if let Some(id) = r.attribute("id") {
                palette.insert(id, children(&r, item).map(|c| c.attribute(attr).and_then(hex_color)).collect());
            }
        }
        for o in children(&res, "object") {
            let Some(id) = o.attribute("id") else { continue };
            let lookup = |pid: Option<&str>, index: Option<&str>| {
                palette.get(pid?)?.get(index.unwrap_or("0").parse::<usize>().ok()?).copied().flatten()
            };
            let base = lookup(o.attribute("pid"), o.attribute("pindex"));
            let object = if let Some(mesh) = children(&o, "mesh").next() {
                let mut s = Soup::default();
                for v in children(&mesh, "vertices").flat_map(|v| children(&v, "vertex").collect::<Vec<_>>()) {
                    let c = |k| v.attribute(k).and_then(|x: &str| x.trim().parse::<f64>().ok());
                    s.positions.push(DVec3::new(
                        c("x").context("3MF-Eckpunkt ohne x")?,
                        c("y").context("3MF-Eckpunkt ohne y")?,
                        c("z").context("3MF-Eckpunkt ohne z")?,
                    ));
                }
                let mut any = false;
                for t in children(&mesh, "triangles").flat_map(|v| children(&v, "triangle").collect::<Vec<_>>()) {
                    let c = |k| t.attribute(k).and_then(|x: &str| x.trim().parse::<u32>().ok()).context("Ungültiges 3MF-Dreieck");
                    s.triangles.push([c("v1")?, c("v2")?, c("v3")?]);
                    let own = t
                        .attribute("p1")
                        .and_then(|p1| lookup(t.attribute("pid").or(o.attribute("pid")), Some(p1)));
                    any |= own.is_some();
                    s.colors.push(own.or(base).unwrap_or([0., 0., 0., -1.]));
                }
                if !any {
                    s.colors.clear();
                }
                Object::Mesh { mesh: scene.mesh(s), color: base }
            } else {
                Object::Group(
                    children(&o, "components")
                        .flat_map(|c| children(&c, "component").collect::<Vec<_>>())
                        .filter_map(|c| Some(((ref_path(&c, path), c.attribute("objectid")?.to_owned()), transform(&c))))
                        .collect(),
                )
            };
            let label = o.attribute("name").unwrap_or("").to_owned();
            objects.insert((path.to_owned(), id.to_owned()), (label, object));
        }
    }
    Ok(())
}
