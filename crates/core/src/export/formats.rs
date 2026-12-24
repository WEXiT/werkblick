use super::*;
use serde_json::json;
use std::fmt::Write as _;
use std::io::Write as _;

type List = [(Item, Body)];

/// Shortest notation, to a millionth of a millimetre
struct N(f64);
impl std::fmt::Display for N {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "{}", (self.0 * 1e6).round() / 1e6 + 0.0)
    }
}
struct P(DVec3);
impl std::fmt::Display for P {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "{} {} {}", N(self.0.x), N(self.0.y), N(self.0.z))
    }
}
/// Red, green, blue as fractions
struct C(Rgba);
impl std::fmt::Display for C {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        let [r, g, b] = [0, 1, 2].map(|k| N(self.0[k] as f64 / 255.0));
        write!(f, "{r} {g} {b}")
    }
}

fn xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c if c < ' ' => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

fn line(s: &str) -> String {
    let s: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let s = s.trim();
    if s.is_empty() { crate::words::word("Part", "Bauteil").into() } else { s.into() }
}

/// Distinct colours in order of appearance
fn palette(list: &List) -> Vec<Rgba> {
    let mut seen = std::collections::HashSet::new();
    let all = list.iter().flat_map(|(i, b)| i.groups(b)).filter_map(|g| g.0);
    all.filter(|c| seen.insert(*c)).collect()
}
fn index(p: &[Rgba], c: Rgba) -> usize {
    p.iter().position(|x| *x == c).unwrap_or(0)
}

fn floats(out: &mut Vec<u8>, p: DVec3) {
    for v in p.to_array() {
        out.extend((v as f32).to_le_bytes());
    }
}

pub fn stl(list: &List) -> Vec<u8> {
    let n: usize = list.iter().map(|(_, b)| b.tris.len()).sum();
    let mut out = Vec::with_capacity(84 + n * 50);
    out.extend(b"Werkblick, unit millimetre");
    out.resize(80, b' ');
    out.extend((n as u32).to_le_bytes());
    for (_, b) in list {
        for t in &b.tris {
            let [p, q, r] = t.map(|i| b.points[i as usize]);
            floats(&mut out, (q - p).cross(r - p).normalize_or_zero());
            [p, q, r].into_iter().for_each(|v| floats(&mut out, v));
            out.extend([0; 2]);
        }
    }
    out
}

/// Colours stand behind the coordinates, so that one file is enough.
pub fn obj(list: &List) -> String {
    let mut s = String::from("# Werkblick, unit millimetre\n");
    let (mut v, mut n) = (1, 1);
    for (item, b) in list {
        let (points, tris) = b.colored(item);
        let _ = writeln!(s, "o {}", line(&item.name));
        for (p, c) in &points {
            let _ = match c {
                Some(c) => writeln!(s, "v {} {}", P(*p), C(*c)),
                None => writeln!(s, "v {}", P(*p)),
            };
        }
        for p in &b.normals {
            let _ = writeln!(s, "vn {}", P(*p));
        }
        for (t, c) in tris.iter().zip(&b.corners) {
            let [x, y, z] = [0, 1, 2].map(|k| (t[k] + v, c[k] + n));
            let _ = writeln!(s, "f {}//{} {}//{} {}//{}", x.0, x.1, y.0, y.1, z.0, z.1);
        }
        v += points.len() as u32;
        n += b.normals.len() as u32;
    }
    s
}

pub fn threemf(list: &List) -> Result<Vec<u8>> {
    let colors = palette(list);
    let mut s = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<model unit=\"millimeter\" xml:lang=\"de\" xmlns=\"http://schemas.microsoft.com/3dmanufacturing/core/2015/02\">\n<metadata name=\"Application\">Werkblick</metadata>\n<resources>\n");
    if !colors.is_empty() {
        s.push_str("<basematerials id=\"1\">\n");
        for c in &colors {
            let hex: String = c.iter().map(|v| format!("{v:02X}")).collect();
            let _ = writeln!(s, "<base name=\"Farbe {}\" displaycolor=\"#{hex}\"/>", &hex[..6]);
        }
        s.push_str("</basematerials>\n");
    }
    for (k, (item, b)) in list.iter().enumerate() {
        let _ = write!(s, "<object id=\"{}\" type=\"model\" name=\"{}\"", k + 2, xml(&item.name));
        if let Some(c) = item.at(0) {
            let _ = write!(s, " pid=\"1\" pindex=\"{}\"", index(&colors, c));
        }
        s.push_str("><mesh><vertices>\n");
        for p in &b.points {
            let _ = writeln!(s, "<vertex x=\"{}\" y=\"{}\" z=\"{}\"/>", N(p.x), N(p.y), N(p.z));
        }
        s.push_str("</vertices><triangles>\n");
        for (t, &f) in b.tris.iter().zip(&b.face) {
            let _ = write!(s, "<triangle v1=\"{}\" v2=\"{}\" v3=\"{}\"", t[0], t[1], t[2]);
            if let Some(c) = item.at(f).filter(|_| !item.faces.is_empty()) {
                let _ = write!(s, " pid=\"1\" p1=\"{}\"", index(&colors, c));
            }
            s.push_str("/>\n");
        }
        s.push_str("</triangles></mesh></object>\n");
    }
    s.push_str("</resources>\n<build>\n");
    for k in 0..list.len() {
        let _ = writeln!(s, "<item objectid=\"{}\"/>", k + 2);
    }
    s.push_str("</build>\n</model>\n");
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, text) in [
        ("[Content_Types].xml", "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"model\" ContentType=\"application/vnd.ms-package.3dmanufacturing-3dmodel+xml\"/></Types>"),
        ("_rels/.rels", "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Target=\"/3D/3dmodel.model\" Id=\"rel0\" Type=\"http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel\"/></Relationships>"),
        ("3D/3dmodel.model", &s),
    ] {
        zip.start_file(name, o)?;
        zip.write_all(text.as_bytes())?;
    }
    Ok(zip.finish()?.into_inner())
}

pub fn amf(list: &List) -> String {
    let color = |c: Rgba| {
        let [r, g, b, a] = c.map(|v| N(v as f64 / 255.0));
        format!("<color><r>{r}</r><g>{g}</g><b>{b}</b><a>{a}</a></color>")
    };
    let mut s = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<amf unit=\"millimeter\" version=\"1.1\">\n<metadata type=\"producer\">Werkblick</metadata>\n");
    for (k, (item, b)) in list.iter().enumerate() {
        let _ = write!(s, "<object id=\"{}\"><metadata type=\"name\">{}</metadata>", k + 1, xml(&item.name));
        s.extend(item.color.map(color));
        s.push_str("<mesh><vertices>\n");
        for p in &b.points {
            let _ = writeln!(s, "<vertex><coordinates><x>{}</x><y>{}</y><z>{}</z></coordinates></vertex>", N(p.x), N(p.y), N(p.z));
        }
        s.push_str("</vertices><volume>\n");
        for (t, &f) in b.tris.iter().zip(&b.face) {
            s.push_str("<triangle>");
            if !item.faces.is_empty() {
                s.extend(item.at(f).map(color));
            }
            let _ = writeln!(s, "<v1>{}</v1><v2>{}</v2><v3>{}</v3></triangle>", t[0], t[1], t[2]);
        }
        s.push_str("</volume></mesh></object>\n");
    }
    s.push_str("</amf>\n");
    s
}

pub fn ply(list: &List) -> Vec<u8> {
    let parts: Vec<_> = list.iter().map(|(i, b)| b.colored(i)).collect();
    let colored = parts.iter().any(|p| p.0.iter().any(|v| v.1.is_some()));
    let (v, f) = parts.iter().fold((0, 0), |a, p| (a.0 + p.0.len(), a.1 + p.1.len()));
    let rgb = if colored { "property uchar red\nproperty uchar green\nproperty uchar blue\n" } else { "" };
    let mut out = format!("ply\nformat binary_little_endian 1.0\ncomment Werkblick, unit millimetre\nelement vertex {v}\nproperty float x\nproperty float y\nproperty float z\n{rgb}element face {f}\nproperty list uchar int vertex_indices\nend_header\n").into_bytes();
    for (p, c) in parts.iter().flat_map(|p| &p.0) {
        floats(&mut out, *p);
        if colored {
            out.extend(&c.unwrap_or(GREY)[..3]);
        }
    }
    let mut base = 0;
    for (points, tris) in &parts {
        for t in tris {
            out.push(3);
            t.iter().for_each(|i| out.extend((i + base).to_le_bytes()));
        }
        base += points.len() as u32;
    }
    out
}

pub fn off(list: &List) -> String {
    let (v, f) = list.iter().fold((0, 0), |a, (_, b)| (a.0 + b.points.len(), a.1 + b.tris.len()));
    let colored = list.iter().any(|(i, _)| i.color.is_some() || !i.faces.is_empty());
    let mut s = format!("OFF\n{v} {f} 0\n");
    for p in list.iter().flat_map(|(_, b)| &b.points) {
        let _ = writeln!(s, "{}", P(*p));
    }
    let mut base = 0;
    for (item, b) in list {
        for (t, &f) in b.tris.iter().zip(&b.face) {
            let _ = write!(s, "3 {} {} {}", t[0] + base, t[1] + base, t[2] + base);
            if colored {
                let c = item.at(f).unwrap_or(GREY);
                let _ = write!(s, " {} {} {}", c[0], c[1], c[2]);
            }
            s.push('\n');
        }
        base += b.points.len() as u32;
    }
    s
}

/// glTF demands metres, Y up and linear colours.
pub fn glb(list: &List, name: &str) -> Result<Vec<u8>> {
    let colors = palette(list);
    let linear = |v: u8| {
        let c = v as f64 / 255.0;
        if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    };
    let materials: Vec<_> = colors
        .iter()
        .map(|c| {
            let mut m = json!({"pbrMetallicRoughness": {"baseColorFactor": [linear(c[0]), linear(c[1]), linear(c[2]), c[3] as f64 / 255.0], "metallicFactor": 0.1, "roughnessFactor": 0.6}, "doubleSided": true});
            if c[3] < 255 {
                m["alphaMode"] = "BLEND".into();
            }
            m
        })
        .collect();
    let mut bin: Vec<u8> = Vec::new();
    let (mut views, mut accessors, mut meshes) = (vec![], vec![], vec![]);
    let mut nodes = vec![json!({"name": name, "rotation": [-std::f64::consts::FRAC_1_SQRT_2, 0.0, 0.0, std::f64::consts::FRAC_1_SQRT_2], "children": (1..=list.len()).collect::<Vec<_>>()})];
    for (item, b) in list {
        let (lo, hi) = b.raw.iter().fold((DVec3::INFINITY, DVec3::NEG_INFINITY), |(a, c), p| (a.min(*p), c.max(*p)));
        let center = (lo + hi) * 0.5;
        let (mut min, mut max) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
        let first = accessors.len();
        let start = bin.len();
        for p in &b.raw {
            let q = ((*p - center) / 1000.0).to_array().map(|v| v as f32);
            for k in 0..3 {
                min[k] = min[k].min(q[k]);
                max[k] = max[k].max(q[k]);
                bin.extend(q[k].to_le_bytes());
            }
        }
        accessors.push(json!({"bufferView": views.len(), "componentType": 5126, "count": b.raw.len(), "type": "VEC3", "min": min, "max": max}));
        views.push(json!({"buffer": 0, "byteOffset": start, "byteLength": bin.len() - start, "target": 34962}));
        let start = bin.len();
        b.normals.iter().for_each(|n| floats(&mut bin, *n));
        accessors.push(json!({"bufferView": views.len(), "componentType": 5126, "count": b.raw.len(), "type": "VEC3"}));
        views.push(json!({"buffer": 0, "byteOffset": start, "byteLength": bin.len() - start, "target": 34962}));
        let mut prims = vec![];
        for (c, tris) in item.groups(b) {
            let start = bin.len();
            tris.iter().flat_map(|&t| b.corners[t]).for_each(|i| bin.extend(i.to_le_bytes()));
            let mut p = json!({"attributes": {"POSITION": first, "NORMAL": first + 1}, "indices": accessors.len()});
            if let Some(c) = c {
                p["material"] = index(&colors, c).into();
            }
            prims.push(p);
            accessors.push(json!({"bufferView": views.len(), "componentType": 5125, "count": tris.len() * 3, "type": "SCALAR"}));
            views.push(json!({"buffer": 0, "byteOffset": start, "byteLength": bin.len() - start, "target": 34963}));
        }
        nodes.push(json!({"name": item.name, "mesh": meshes.len(), "translation": (center / 1000.0).to_array()}));
        meshes.push(json!({"name": item.name, "primitives": prims}));
    }
    let mut doc = json!({"asset": {"version": "2.0", "generator": "Werkblick"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": nodes, "meshes": meshes, "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": bin.len()}]});
    if !materials.is_empty() {
        doc["materials"] = materials.into();
    }
    let mut text = serde_json::to_vec(&doc)?;
    text.resize(text.len().next_multiple_of(4), b' ');
    let total = 28 + text.len() + bin.len();
    ensure!(total < u32::MAX as usize, "The model is too large for a glTF file");
    let mut out = Vec::with_capacity(total);
    out.extend(b"glTF");
    out.extend([2, total as u32].iter().flat_map(|v: &u32| v.to_le_bytes()));
    for (kind, data) in [(b"JSON", &text), (b"BIN\0", &bin)] {
        out.extend((data.len() as u32).to_le_bytes());
        out.extend(kind);
        out.extend(data);
    }
    Ok(out)
}

pub fn dae(list: &List, date: &str) -> String {
    let date = if date.is_empty() { "2000-01-01T00:00:00Z" } else { date };
    let colors = palette(list);
    let mut s = format!("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<COLLADA xmlns=\"http://www.collada.org/2005/11/COLLADASchema\" version=\"1.4.1\">\n<asset><contributor><authoring_tool>Werkblick</authoring_tool></contributor><created>{0}</created><modified>{0}</modified><unit name=\"millimeter\" meter=\"0.001\"/><up_axis>Z_UP</up_axis></asset>\n", xml(date));
    if !colors.is_empty() {
        s.push_str("<library_effects>\n");
        for (k, c) in colors.iter().enumerate() {
            let a = N(c[3] as f64 / 255.0);
            let _ = writeln!(s, "<effect id=\"effekt{k}\"><profile_COMMON><technique sid=\"common\"><lambert><diffuse><color>{} {a}</color></diffuse><transparent opaque=\"A_ONE\"><color>1 1 1 {a}</color></transparent><transparency><float>1</float></transparency></lambert></technique></profile_COMMON></effect>", C(*c));
        }
        s.push_str("</library_effects>\n<library_materials>\n");
        for k in 0..colors.len() {
            let _ = writeln!(s, "<material id=\"material{k}\" name=\"Farbe {}\"><instance_effect url=\"#effekt{k}\"/></material>", k + 1);
        }
        s.push_str("</library_materials>\n");
    }
    s.push_str("<library_geometries>\n");
    let source = |s: &mut String, id: String, list: &[DVec3]| {
        let _ = write!(s, "<source id=\"{id}\"><float_array id=\"{id}-werte\" count=\"{}\">", list.len() * 3);
        for (k, p) in list.iter().enumerate() {
            let _ = write!(s, "{}{}", if k > 0 { "\n" } else { "" }, P(*p));
        }
        let _ = writeln!(s, "</float_array><technique_common><accessor source=\"#{id}-werte\" count=\"{}\" stride=\"3\"><param name=\"X\" type=\"float\"/><param name=\"Y\" type=\"float\"/><param name=\"Z\" type=\"float\"/></accessor></technique_common></source>", list.len());
    };
    for (k, (item, b)) in list.iter().enumerate() {
        let _ = writeln!(s, "<geometry id=\"netz{k}\" name=\"{}\"><mesh>", xml(&item.name));
        source(&mut s, format!("netz{k}-punkte"), &b.points);
        source(&mut s, format!("netz{k}-normalen"), &b.normals);
        let _ = writeln!(s, "<vertices id=\"netz{k}-ecken\"><input semantic=\"POSITION\" source=\"#netz{k}-punkte\"/></vertices>");
        for (c, tris) in item.groups(b) {
            let _ = write!(s, "<triangles count=\"{}\"", tris.len());
            if let Some(c) = c {
                let _ = write!(s, " material=\"farbe{}\"", index(&colors, c));
            }
            let _ = write!(s, "><input semantic=\"VERTEX\" source=\"#netz{k}-ecken\" offset=\"0\"/><input semantic=\"NORMAL\" source=\"#netz{k}-normalen\" offset=\"1\"/><p>");
            for t in tris {
                for j in 0..3 {
                    let _ = write!(s, "{} {} ", b.tris[t][j], b.corners[t][j]);
                }
            }
            s.push_str("</p></triangles>\n");
        }
        s.push_str("</mesh></geometry>\n");
    }
    s.push_str("</library_geometries>\n<library_visual_scenes><visual_scene id=\"szene\">\n");
    for (k, (item, b)) in list.iter().enumerate() {
        let _ = write!(s, "<node id=\"teil{k}\" name=\"{}\"><instance_geometry url=\"#netz{k}\">", xml(&item.name));
        let used: Vec<usize> = item.groups(b).into_iter().filter_map(|g| g.0).map(|c| index(&colors, c)).collect();
        if !used.is_empty() {
            s.push_str("<bind_material><technique_common>");
            for m in used {
                let _ = write!(s, "<instance_material symbol=\"farbe{m}\" target=\"#material{m}\"/>");
            }
            s.push_str("</technique_common></bind_material>");
        }
        s.push_str("</instance_geometry></node>\n");
    }
    s.push_str("</visual_scene></library_visual_scenes>\n<scene><instance_visual_scene url=\"#szene\"/></scene>\n</COLLADA>\n");
    s
}

pub fn vrml(list: &List) -> String {
    let mut s = String::from("#VRML V2.0 utf8\n# Werkblick, unit millimetre\n");
    let mut names = std::collections::HashSet::new();
    for (item, b) in list {
        let c = item.at(0).unwrap_or(GREY);
        // Names must not contain blanks or control characters.
        let mut name: String = item.name.chars().map(|c| if c.is_alphanumeric() { c } else { '_' }).collect();
        if !name.starts_with(char::is_alphabetic) {
            name.insert_str(0, "Teil_");
        }
        if !names.insert(name.clone()) {
            name = format!("{name}_{}", item.node);
            names.insert(name.clone());
        }
        let _ = write!(s, "DEF {name} Shape {{\nappearance Appearance {{ material Material {{ diffuseColor {} transparency {} }} }}\ngeometry IndexedFaceSet {{\ncreaseAngle 0.5\ncoord Coordinate {{ point [\n", C(c), N(1.0 - c[3] as f64 / 255.0));
        for p in &b.points {
            let _ = writeln!(s, "{},", P(*p));
        }
        s.push_str("] }\ncoordIndex [\n");
        for t in &b.tris {
            let _ = writeln!(s, "{},{},{},-1,", t[0], t[1], t[2]);
        }
        s.push_str("]\n");
        if !item.faces.is_empty() {
            let mut own: Vec<Rgba> = Vec::new();
            let mut list = String::new();
            for &f in &b.face {
                let c = item.at(f).unwrap_or(GREY);
                let k = own.iter().position(|x| *x == c).unwrap_or_else(|| {
                    own.push(c);
                    own.len() - 1
                });
                let _ = write!(list, "{k} ");
            }
            let colors: String = own.iter().map(|c| format!("{},", C(*c))).collect();
            let _ = writeln!(s, "colorPerVertex FALSE\ncolor Color {{ color [ {colors} ] }}\ncolorIndex [ {list}]");
        }
        s.push_str("} }\n");
    }
    s
}

/// 3DS counts vertices and triangles with 16 bits: larger parts are divided.
pub fn tds(list: &List) -> Result<Vec<u8>> {
    const MAX: usize = 65_000;
    let chunk = |id: u16, body: &[u8]| {
        let mut c = id.to_le_bytes().to_vec();
        c.extend((body.len() as u32 + 6).to_le_bytes());
        c.extend(body);
        c
    };
    let colors = palette(list);
    let mut edit = chunk(0x3D3E, &3u32.to_le_bytes());
    let label = |k: usize| format!("Farbe{k}\0").into_bytes();
    for (k, c) in colors.iter().enumerate() {
        let rgb = chunk(0x0011, &c[..3]);
        let clear = chunk(0x0030, &(((255 - c[3]) as u16 * 100 + 127) / 255).to_le_bytes());
        let m = [chunk(0xA000, &label(k)), chunk(0xA010, &rgb), chunk(0xA020, &rgb), chunk(0xA050, &clear), chunk(0xA081, &[])];
        edit.extend(chunk(0xAFFF, &m.concat()));
    }
    edit.extend(chunk(0x0100, &1f32.to_le_bytes()));
    let mut count = 0;
    for (item, b) in list {
        let mut at = 0;
        while at < b.tris.len() {
            let mut ids: HashMap<u32, u16> = HashMap::new();
            let mut points = Vec::new();
            let from = at;
            let mut tris: Vec<[u16; 3]> = Vec::new();
            while at < b.tris.len() && tris.len() < MAX && ids.len() + 3 < MAX {
                tris.push(b.tris[at].map(|i| {
                    *ids.entry(i).or_insert_with(|| {
                        floats(&mut points, b.points[i as usize]);
                        (points.len() / 12 - 1) as u16
                    })
                }));
                at += 1;
            }
            let mut vertices = (ids.len() as u16).to_le_bytes().to_vec();
            vertices.extend(&points);
            let mut faces = (tris.len() as u16).to_le_bytes().to_vec();
            for t in &tris {
                t.iter().for_each(|i| faces.extend(i.to_le_bytes()));
                faces.extend(7u16.to_le_bytes()); // all three edges visible
            }
            for (c, group) in item.groups(b) {
                let own: Vec<u16> = group.iter().filter(|&&t| t >= from && t < at).map(|&t| (t - from) as u16).collect();
                if let (Some(c), false) = (c, own.is_empty()) {
                    let mut g = label(index(&colors, c));
                    g.extend((own.len() as u16).to_le_bytes());
                    own.iter().for_each(|t| g.extend(t.to_le_bytes()));
                    faces.extend(chunk(0x4130, &g));
                }
            }
            // Smooth inside each face, sharp between them
            let smooth: Vec<u8> = b.face[from..at].iter().flat_map(|f| (1u32 << (f % 31)).to_le_bytes()).collect();
            faces.extend(chunk(0x4150, &smooth));
            let unit: Vec<u8> = [1f32, 0., 0., 0., 1., 0., 0., 0., 1., 0., 0., 0.].iter().flat_map(|v| v.to_le_bytes()).collect();
            let mesh = [chunk(0x4110, &vertices), chunk(0x4160, &unit), chunk(0x4120, &faces)].concat();
            count += 1;
            // At most ten plain characters, and unique
            let number = count.to_string();
            let plain: String = item.name.chars().filter(char::is_ascii_alphanumeric).take(10usize.saturating_sub(number.len())).collect();
            let mut object = format!("{plain}{number}\0").into_bytes();
            object.extend(chunk(0x4100, &mesh));
            edit.extend(chunk(0x4000, &object));
        }
    }
    let main = [chunk(0x0002, &3u32.to_le_bytes()), chunk(0x3D3D, &edit)].concat();
    ensure!(main.len() < u32::MAX as usize - 6, "The model is too large for a 3DS file");
    Ok(chunk(0x4D4D, &main))
}
