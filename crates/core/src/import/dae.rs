use super::*;
use glam::DMat4;
use roxmltree::{Document, Node as Xml};
use std::collections::HashMap;

type Bindings = HashMap<String, [f32; 4]>;

struct Dae<'a, 'i> {
    ids: HashMap<&'a str, Xml<'a, 'i>>,
    scale: f64,
    /// By address and colours
    geometry: HashMap<String, Option<(u32, Option<[f32; 4]>)>>,
}

fn all<'a, 'i>(n: Xml<'a, 'i>, name: &'static str) -> impl Iterator<Item = Xml<'a, 'i>> {
    n.children().filter(move |c| c.tag_name().name() == name)
}
fn deep<'a, 'i>(n: Xml<'a, 'i>, name: &'static str) -> impl Iterator<Item = Xml<'a, 'i>> {
    n.descendants().filter(move |c| c.tag_name().name() == name)
}
fn ints(n: Xml) -> Vec<usize> {
    n.text().unwrap_or("").split_ascii_whitespace().filter_map(|t| t.parse().ok()).collect()
}

pub fn read(bytes: &[u8], name: &str) -> Result<RawScene> {
    let text = String::from_utf8_lossy(bytes);
    let doc = Document::parse(&text).context("Die COLLADA-Datei enthält fehlerhaftes XML")?;
    let root = doc.root_element();
    ensure!(root.tag_name().name() == "COLLADA", "Die Datei ist keine COLLADA-Datei");
    let asset = all(root, "asset").next();
    let meter: f64 = asset
        .and_then(|a| all(a, "unit").next())
        .and_then(|u| u.attribute("meter"))
        .and_then(|m| m.parse().ok())
        .unwrap_or(1.0);
    let up = asset.and_then(|a| all(a, "up_axis").next()).and_then(|u| u.text()).unwrap_or("Y_UP").trim().to_owned();
    let mut d = Dae {
        ids: root.descendants().filter_map(|n| Some((n.attribute("id")?, n))).collect(),
        scale: meter * 1000.0,
        geometry: HashMap::new(),
    };
    let mut scene = RawScene::default();
    let axis = match up.as_str() {
        "Z_UP" => DAffine3::IDENTITY,
        "X_UP" => DAffine3::from_rotation_y(-std::f64::consts::FRAC_PI_2),
        _ => y_up(),
    };
    let top = scene.group(None, name, axis);
    let visual = all(root, "scene")
        .flat_map(|s| all(s, "instance_visual_scene"))
        .next()
        .and_then(|i| d.get(i.attribute("url")?))
        .or_else(|| deep(root, "visual_scene").next());
    if let Some(v) = visual {
        for n in all(v, "node") {
            d.node(n, top, &mut scene, 0)?;
        }
    }
    Ok(scene)
}

impl<'a, 'i> Dae<'a, 'i> {
    fn get(&self, reference: &str) -> Option<Xml<'a, 'i>> {
        self.ids.get(reference.strip_prefix('#').unwrap_or(reference)).copied()
    }

    fn node(&mut self, n: Xml<'a, 'i>, parent: u32, scene: &mut RawScene, depth: usize) -> Result<()> {
        ensure!(depth < 256, "Zu tief verschachtelte COLLADA-Szene");
        let mut t = DAffine3::IDENTITY;
        for c in n.children() {
            let v: Vec<f64> = floats(c.text().unwrap_or("")).collect();
            t = t * match (c.tag_name().name(), v.len()) {
                ("matrix", 16) => DAffine3::from_mat4(DMat4::from_cols_slice(&v).transpose()),
                ("translate", 3) => DAffine3::from_translation(DVec3::from_slice(&v)),
                ("scale", 3) => DAffine3::from_scale(DVec3::from_slice(&v)),
                ("rotate", 4) => {
                    DAffine3::from_axis_angle(DVec3::from_slice(&v).normalize_or(DVec3::Z), v[3].to_radians())
                }
                _ => continue,
            };
        }
        t.translation *= self.scale;
        let name = n.attribute("name").or(n.attribute("id")).unwrap_or("Knoten").to_owned();
        // A node that only holds one geometry is the part itself.
        let only = all(n, "instance_geometry").count() == 1 && all(n, "node").chain(all(n, "instance_node")).next().is_none();
        let (id, t) = if only { (parent, t) } else { (scene.group(Some(parent), name.clone(), t), DAffine3::IDENTITY) };
        for g in all(n, "instance_geometry") {
            let Some(url) = g.attribute("url") else { continue };
            let colors = self.bindings(g);
            let mut key: Vec<_> = colors.iter().collect();
            key.sort_by_key(|c| c.0);
            let key = format!("{url} {key:?}");
            if !self.geometry.contains_key(&key) {
                let list = self.get(url).map(|x| self.load(x)).transpose()?.unwrap_or_default();
                let list = list.into_iter().map(|(s, symbol)| (s, colors.get(&symbol).copied())).collect();
                self.geometry.insert(key.clone(), scene.merged(list));
            }
            if let Some((mesh, color)) = self.geometry[&key] {
                scene.leaf(Some(id), name.clone(), mesh, t, color);
            }
        }
        for c in all(n, "node") {
            self.node(c, id, scene, depth + 1)?;
        }
        for i in all(n, "instance_node") {
            if let Some(c) = i.attribute("url").and_then(|u| self.get(u)) {
                self.node(c, id, scene, depth + 1)?;
            }
        }
        Ok(())
    }

    fn bindings(&self, g: Xml<'a, 'i>) -> Bindings {
        deep(g, "instance_material")
            .filter_map(|m| {
                let material = self.get(m.attribute("target")?)?;
                let effect = self.get(all(material, "instance_effect").next()?.attribute("url")?)?;
                let c = deep(effect, "diffuse").next().and_then(|d| all(d, "color").next())?;
                let v: Vec<f64> = floats(c.text()?).collect();
                (v.len() >= 3).then(|| (m.attribute("symbol").unwrap_or("").to_owned(), [v[0] as f32, v[1] as f32, v[2] as f32, 1.0]))
            })
            .collect()
    }

    fn load(&self, geometry: Xml<'a, 'i>) -> Result<Vec<(Soup, String)>> {
        let mut out = Vec::new();
        for mesh in all(geometry, "mesh") {
            for prim in mesh.children() {
                let kind = prim.tag_name().name();
                if !matches!(kind, "triangles" | "polylist" | "polygons" | "tristrips" | "trifans") {
                    continue;
                }
                let inputs: Vec<_> = all(prim, "input").collect();
                let offset = |i: &Xml| i.attribute("offset").and_then(|o| o.parse::<usize>().ok()).unwrap_or(0);
                let stride = inputs.iter().map(offset).max().unwrap_or(0) + 1;
                let Some(vertex) = inputs.iter().find(|i| i.attribute("semantic") == Some("VERTEX")) else { continue };
                let at = offset(vertex);
                let positions = self.positions(vertex.attribute("source").unwrap_or("")).context("COLLADA-Eckpunkte fehlen")?;
                let mut s = Soup { positions, ..Default::default() };
                let corners = |p: Xml| -> Vec<u32> { ints(p).chunks_exact(stride).map(|c| c[at] as u32).collect() };
                let lists: Vec<Vec<u32>> = all(prim, "p").map(corners).collect();
                match kind {
                    "triangles" => {
                        s.triangles.extend(lists.iter().flat_map(|l| l.chunks_exact(3).map(|t| [t[0], t[1], t[2]])));
                    }
                    "polylist" => {
                        let counts = all(prim, "vcount").next().map(ints).unwrap_or_default();
                        let list = lists.first().context("COLLADA-Polygonliste ist leer")?;
                        let mut k = 0;
                        for c in counts {
                            let poly = list.get(k..k + c).context("COLLADA-Polygonliste ist unvollständig")?;
                            polygon(&s.positions, poly, &mut s.triangles);
                            k += c;
                        }
                    }
                    "polygons" => lists.iter().for_each(|l| polygon(&s.positions, l, &mut s.triangles)),
                    "tristrips" => {
                        for l in &lists {
                            s.triangles.extend(l.windows(3).enumerate().map(|(i, t)| {
                                if i % 2 == 0 { [t[0], t[1], t[2]] } else { [t[1], t[0], t[2]] }
                            }));
                        }
                    }
                    _ => lists.iter().for_each(|l| {
                        s.triangles.extend(l.windows(2).skip(1).map(|t| [l[0], t[0], t[1]]));
                    }),
                }
                if !s.triangles.is_empty() {
                    out.push((s, prim.attribute("material").unwrap_or("").to_owned()));
                }
            }
        }
        Ok(out)
    }

    fn positions(&self, reference: &str) -> Option<Vec<DVec3>> {
        let mut n = self.get(reference)?;
        if n.tag_name().name() == "vertices" {
            n = self.get(all(n, "input").find(|i| i.attribute("semantic") == Some("POSITION"))?.attribute("source")?)?;
        }
        let data: Vec<f64> = floats(all(n, "float_array").next()?.text()?).collect();
        let stride = deep(n, "accessor").next().and_then(|a| a.attribute("stride")?.parse().ok()).unwrap_or(3).max(3);
        Some(data.chunks_exact(stride).map(|p| DVec3::from_slice(p) * self.scale).collect())
    }
}
