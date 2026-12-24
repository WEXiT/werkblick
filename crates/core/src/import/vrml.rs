use super::*;
use std::collections::HashMap;
use std::f64::consts::TAU;
use std::rc::Rc;

/// Parsed field or node
#[derive(Clone)]
enum Value {
    Words(Vec<String>),
    Nodes(Vec<Rc<Vrml>>),
}
struct Vrml {
    kind: String,
    name: String,
    fields: HashMap<String, Value>,
}

impl Vrml {
    fn words(&self, k: &str) -> &[String] {
        match self.fields.get(k) {
            Some(Value::Words(w)) => w,
            _ => &[],
        }
    }
    fn numbers(&self, k: &str) -> Vec<f64> {
        self.words(k).iter().filter_map(|w| w.parse().ok()).collect()
    }
    fn vector(&self, k: &str, default: DVec3) -> DVec3 {
        let v = self.numbers(k);
        if v.len() == 3 { DVec3::from_slice(&v) } else { default }
    }
    fn number(&self, k: &str, default: f64) -> f64 {
        self.numbers(k).first().copied().unwrap_or(default)
    }
    fn is(&self, k: &str, default: bool) -> bool {
        self.words(k).first().map_or(default, |w| w == "TRUE")
    }
    fn nodes(&self, k: &str) -> &[Rc<Vrml>] {
        match self.fields.get(k) {
            Some(Value::Nodes(n)) => n,
            _ => &[],
        }
    }
    fn node(&self, k: &str) -> Option<&Rc<Vrml>> {
        self.nodes(k).first()
    }
}

fn tokens(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let b = text.as_bytes();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'#' => i += b[i..].iter().position(|c| *c == b'\n').unwrap_or(b.len() - i),
            b'{' | b'}' | b'[' | b']' => {
                out.push(&text[i..i + 1]);
                i += 1;
            }
            b'"' => {
                let from = i;
                i += 1;
                while i < b.len() && b[i] != b'"' {
                    i += if b[i] == b'\\' { 2 } else { 1 };
                }
                i = (i + 1).min(b.len());
                out.push(text.get(from..i).unwrap_or("\"\""));
            }
            c if c.is_ascii_whitespace() || c == b',' => i += 1,
            _ => {
                let from = i;
                while i < b.len() && !b[i].is_ascii_whitespace() && !b"{}[],#\"".contains(&b[i]) {
                    i += 1;
                }
                out.push(&text[from..i]);
            }
        }
    }
    out
}

struct Parser<'a> {
    list: Vec<&'a str>,
    at: usize,
    named: HashMap<String, Rc<Vrml>>,
}

impl<'a> Parser<'a> {
    fn peek(&self, k: usize) -> &'a str {
        self.list.get(self.at + k).copied().unwrap_or("")
    }
    fn next(&mut self) -> &'a str {
        self.at += 1;
        self.list.get(self.at - 1).copied().unwrap_or("")
    }

    /// Skips a bracketed block.
    fn skip(&mut self) {
        let mut depth = 0;
        while self.at < self.list.len() {
            match self.next() {
                "{" | "[" => depth += 1,
                "}" | "]" => depth -= 1,
                _ => {}
            }
            if depth <= 0 {
                break;
            }
        }
    }

    fn node(&mut self, depth: usize) -> Result<Option<Rc<Vrml>>> {
        ensure!(depth < 256, "Zu tief verschachtelte VRML-Szene");
        let mut name = String::new();
        let mut kind = self.next();
        match kind {
            "USE" => {
                let name = self.next();
                return Ok(self.named.get(name).cloned());
            }
            "NULL" => return Ok(None),
            "DEF" => {
                name = self.next().to_owned();
                kind = self.next();
            }
            _ => {}
        }
        ensure!(self.next() == "{", "Die VRML-Datei ist fehlerhaft bei '{kind}'");
        let mut n = Vrml { kind: kind.to_owned(), name, fields: HashMap::new() };
        loop {
            let field = self.next();
            match field {
                "}" => break,
                "" => bail!("Die VRML-Datei ist unvollständig"),
                "ROUTE" => self.at += 3,
                _ => {
                    let v = self.value(depth)?;
                    n.fields.insert(field.to_owned(), v);
                }
            }
        }
        let n = Rc::new(n);
        if !n.name.is_empty() {
            self.named.insert(n.name.clone(), n.clone());
        }
        Ok(Some(n))
    }

    fn starts_node(&self) -> bool {
        matches!(self.peek(0), "DEF" | "USE" | "NULL") || self.peek(1) == "{"
    }

    fn value(&mut self, depth: usize) -> Result<Value> {
        if self.starts_node() {
            return Ok(Value::Nodes(self.node(depth + 1)?.into_iter().collect()));
        }
        let mut words = Vec::new();
        if self.peek(0) == "[" {
            self.at += 1;
            let mut nodes = Vec::new();
            while self.peek(0) != "]" {
                ensure!(self.at < self.list.len(), "Die VRML-Datei ist unvollständig");
                if self.starts_node() {
                    nodes.extend(self.node(depth + 1)?);
                } else {
                    words.push(self.next().to_owned());
                }
            }
            self.at += 1;
            return Ok(if nodes.is_empty() { Value::Words(words) } else { Value::Nodes(nodes) });
        }
        // Numbers, strings and truth values; anything else is the next field.
        words.push(self.next().to_owned());
        while self.peek(0).starts_with(|c: char| c.is_ascii_digit() || matches!(c, '-' | '+' | '.' | '"')) {
            words.push(self.next().to_owned());
        }
        Ok(Value::Words(words))
    }
}

pub fn read(bytes: &[u8], name: &str) -> Result<RawScene> {
    let inflated;
    let bytes = if bytes.starts_with(&[0x1f, 0x8b]) {
        inflated = inflate(bytes)?;
        &inflated
    } else {
        bytes
    };
    let text = String::from_utf8_lossy(bytes);
    ensure!(!text.starts_with("#VRML V1.0"), "VRML 1.0 wird nicht unterstützt, nur VRML 2.0");
    ensure!(text.starts_with("#VRML V2.0") || text.starts_with("#X3D"), "Die Datei ist keine VRML-2.0-Datei");
    let mut p = Parser { list: tokens(&text), at: 0, named: HashMap::new() };
    let mut scene = RawScene::default();
    let mut roots = Vec::new();
    while p.at < p.list.len() {
        match p.peek(0) {
            "PROTO" | "EXTERNPROTO" => {
                let body = p.peek(0) == "PROTO";
                p.at += 2;
                p.skip();
                p.skip(); // body or addresses
                if body {
                    scene.warnings.push("Eigene Bausteine (PROTO) der VRML-Datei werden nicht dargestellt.".into());
                }
            }
            "ROUTE" => p.at += 4,
            "PROFILE" | "COMPONENT" => p.at += 2,
            "META" => p.at += 3,
            _ => roots.extend(p.node(0)?),
        }
    }
    let mut r = Reader { scene, missing: Vec::new() };
    let top = r.scene.group(None, name, DAffine3::IDENTITY);
    for n in &roots {
        r.place(n, top, name, 0)?;
    }
    for kind in r.missing {
        r.scene.warnings.push(format!("VRML-Element {kind} wird nicht dargestellt."));
    }
    let mut scene = r.scene;
    // A single part needs no group around it.
    if scene.nodes.len() == 2 && scene.nodes[1].part.is_some() {
        scene.nodes.remove(0);
        scene.nodes[0].parent = None;
    }
    Ok(scene)
}

struct Reader {
    scene: RawScene,
    missing: Vec<String>,
}

impl Reader {
    fn place(&mut self, n: &Vrml, parent: u32, name: &str, depth: usize) -> Result<()> {
        ensure!(depth < 256, "Zu tief verschachtelte VRML-Szene");
        let name = if n.name.is_empty() { name } else { &n.name };
        match n.kind.as_str() {
            "Shape" => {
                let material = n.node("appearance").and_then(|a| a.node("material"));
                let color = material.map(|m| {
                    let c = m.vector("diffuseColor", DVec3::splat(0.8));
                    [c.x as f32, c.y as f32, c.z as f32, 1.0 - m.number("transparency", 0.0) as f32]
                });
                if let Some((soup, own)) = n.node("geometry").map(|g| self.geometry(g)).transpose()?.flatten() {
                    let mesh = self.scene.mesh(soup);
                    self.scene.leaf(Some(parent), name, mesh, DAffine3::IDENTITY, own.or(color));
                }
            }
            "Transform" => {
                let turn = |k: &str| {
                    let r = n.numbers(k);
                    if r.len() == 4 { DAffine3::from_axis_angle(DVec3::from_slice(&r).normalize_or(DVec3::Z), r[3]) } else { DAffine3::IDENTITY }
                };
                let center = DAffine3::from_translation(n.vector("center", DVec3::ZERO));
                let skew = turn("scaleOrientation");
                let t = DAffine3::from_translation(n.vector("translation", DVec3::ZERO)) * center * turn("rotation") * skew
                    * DAffine3::from_scale(n.vector("scale", DVec3::ONE)) * skew.inverse() * center.inverse();
                let id = self.scene.group(Some(parent), name, t);
                for c in n.nodes("children") {
                    self.place(c, id, name, depth + 1)?;
                }
            }
            "Group" | "Anchor" | "Collision" | "Billboard" => {
                let id = if n.name.is_empty() { parent } else { self.scene.group(Some(parent), name, DAffine3::IDENTITY) };
                for c in n.nodes("children") {
                    self.place(c, id, name, depth + 1)?;
                }
            }
            // The finest level or the visible choice
            "LOD" => {
                if let Some(c) = n.nodes("level").first() {
                    self.place(c, parent, name, depth + 1)?;
                }
            }
            "Switch" => {
                let k = n.number("whichChoice", -1.0);
                if let Some(c) = (k >= 0.0).then(|| n.nodes("choice").get(k as usize)).flatten() {
                    self.place(c, parent, name, depth + 1)?;
                }
            }
            "Inline" => self.unknown("Inline"),
            _ => {} // lights, viewpoints, sensors
        }
        Ok(())
    }

    fn unknown(&mut self, kind: &str) {
        if !self.missing.iter().any(|m| m == kind) {
            self.missing.push(kind.to_owned());
        }
    }

    /// Mesh and, if it has one, its uniform colour
    fn geometry(&mut self, g: &Vrml) -> Result<Option<(Soup, Option<[f32; 4]>)>> {
        let mut s = Soup::default();
        match g.kind.as_str() {
            "IndexedFaceSet" => {
                let Some(points) = g.node("coord").map(|c| c.numbers("point")) else { return Ok(None) };
                s.positions = points.chunks_exact(3).map(DVec3::from_slice).collect();
                let palette: Vec<[f32; 4]> = g.node("color").map(|c| c.numbers("color")).unwrap_or_default().chunks_exact(3).map(|c| [c[0] as f32, c[1] as f32, c[2] as f32, 1.0]).collect();
                let by_face = !palette.is_empty() && !g.is("colorPerVertex", true);
                let chosen: Vec<usize> = g.numbers("colorIndex").into_iter().map(|v| v as usize).collect();
                let index: Vec<i64> = g.numbers("coordIndex").into_iter().map(|v| v as i64).collect();
                let forward = g.is("ccw", true);
                for (f, poly) in index.split(|i| *i < 0).filter(|p| !p.is_empty()).enumerate() {
                    let mut poly: Vec<u32> = poly.iter().map(|i| *i as u32).collect();
                    ensure!(poly.iter().all(|i| (*i as usize) < s.positions.len()), "Die VRML-Datei verweist auf nicht vorhandene Eckpunkte");
                    if !forward {
                        poly.reverse();
                    }
                    polygon(&s.positions, &poly, &mut s.triangles);
                    if by_face {
                        let k = if chosen.is_empty() { f } else { chosen.get(f).copied().unwrap_or(usize::MAX) };
                        s.colors.resize(s.triangles.len(), palette.get(k).copied().unwrap_or([0., 0., 0., -1.]));
                    }
                }
                if let Some(&first) = s.colors.first() {
                    if s.colors.iter().all(|c| *c == first) {
                        s.colors.clear();
                        return Ok(Some((s, (first[3] >= 0.0).then_some(first))));
                    }
                }
            }
            "Box" => {
                let h = g.vector("size", DVec3::splat(2.0)) * 0.5;
                s.positions = (0..8).map(|k| h * DVec3::new(if k & 1 == 1 { 1. } else { -1. }, if k & 2 == 2 { 1. } else { -1. }, if k & 4 == 4 { 1. } else { -1. })).collect();
                for q in [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [1, 3, 7, 5], [3, 2, 6, 7], [2, 0, 4, 6]] {
                    s.triangles.extend([[q[0], q[1], q[2]], [q[0], q[2], q[3]]]);
                }
            }
            "Cylinder" => {
                let (r, h) = (g.number("radius", 1.0), g.number("height", 2.0) / 2.0);
                let (top, bottom) = (g.is("top", true), g.is("bottom", true));
                turned(&[(0., h), (r, h), (r, -h), (0., -h)], &[top, g.is("side", true), bottom], &mut s);
            }
            "Cone" => {
                let (r, h) = (g.number("bottomRadius", 1.0), g.number("height", 2.0) / 2.0);
                turned(&[(0., h), (r, -h), (0., -h)], &[g.is("side", true), g.is("bottom", true)], &mut s);
            }
            "Sphere" => {
                let r = g.number("radius", 1.0);
                let profile: Vec<(f64, f64)> = (0..=36).map(|k| TAU / 72.0 * k as f64).map(|a| (r * a.sin(), r * a.cos())).collect();
                turned(&profile, &[true; 36], &mut s);
            }
            "IndexedLineSet" | "PointSet" => return Ok(None),
            other => {
                self.unknown(other);
                return Ok(None);
            }
        }
        Ok(Some((s, None)))
    }
}

/// Turns a profile of radius and height, top first, around the Y axis.
fn turned(profile: &[(f64, f64)], show: &[bool], s: &mut Soup) {
    const N: u32 = 72;
    for (r, y) in profile {
        s.positions.extend((0..N).map(|k| TAU / N as f64 * k as f64).map(|a| DVec3::new(r.max(0.0) * a.sin(), *y, r.max(0.0) * a.cos())));
    }
    for (k, _) in show.iter().enumerate().filter(|s| *s.1) {
        for i in 0..N {
            let j = (i + 1) % N;
            let (a, b) = (k as u32 * N, (k as u32 + 1) * N);
            s.triangles.extend([[a + i, b + i, b + j], [a + i, b + j, a + j]]);
        }
    }
}
