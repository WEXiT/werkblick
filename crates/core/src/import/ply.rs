use super::*;

#[derive(Clone, Copy)]
enum Ty { I8, U8, I16, U16, I32, U32, F32, F64 }

impl Ty {
    fn parse(s: &str) -> Result<Self> {
        Ok(match s {
            "char" | "int8" => Ty::I8,
            "uchar" | "uint8" => Ty::U8,
            "short" | "int16" => Ty::I16,
            "ushort" | "uint16" => Ty::U16,
            "int" | "int32" => Ty::I32,
            "uint" | "uint32" => Ty::U32,
            "float" | "float32" => Ty::F32,
            "double" | "float64" => Ty::F64,
            _ => bail!("Unbekannter PLY-Datentyp '{s}'"),
        })
    }
}

struct Prop { name: String, list: Option<Ty>, ty: Ty }
struct Element { name: String, count: usize, props: Vec<Prop> }

enum Source<'a> {
    Ascii(std::str::SplitAsciiWhitespace<'a>),
    Binary { data: &'a [u8], big: bool },
}

impl Source<'_> {
    fn next(&mut self, ty: Ty) -> Result<f64> {
        match self {
            Source::Ascii(w) => w.next().context("Die PLY-Datei ist unvollständig")?.parse().context("Ungültige Zahl in der PLY-Datei"),
            Source::Binary { data, big } => {
                macro_rules! take {
                    ($t:ty) => {{
                        const N: usize = std::mem::size_of::<$t>();
                        let b: [u8; N] = data.get(..N).context("Die PLY-Datei ist unvollständig")?.try_into()?;
                        *data = &data[N..];
                        (if *big { <$t>::from_be_bytes(b) } else { <$t>::from_le_bytes(b) }) as f64
                    }};
                }
                Ok(match ty {
                    Ty::I8 => take!(i8),
                    Ty::U8 => take!(u8),
                    Ty::I16 => take!(i16),
                    Ty::U16 => take!(u16),
                    Ty::I32 => take!(i32),
                    Ty::U32 => take!(u32),
                    Ty::F32 => take!(f32),
                    Ty::F64 => take!(f64),
                })
            }
        }
    }
}

pub fn read(bytes: &[u8], name: &str) -> Result<RawScene> {
    ensure!(bytes.starts_with(b"ply"), "Die Datei ist keine PLY-Datei");
    let mark = b"end_header";
    let end = bytes.windows(mark.len()).position(|w| w == mark).context("PLY-Dateikopf ist unvollständig")?;
    let body = end + bytes[end..].iter().position(|&b| b == b'\n').context("PLY-Dateikopf ist unvollständig")? + 1;
    let header = String::from_utf8_lossy(&bytes[..end]);
    let mut elements: Vec<Element> = Vec::new();
    let mut format = "ascii".to_owned();
    for line in header.lines() {
        let w: Vec<&str> = line.split_ascii_whitespace().collect();
        match w.as_slice() {
            ["format", f, ..] => format = f.to_string(),
            ["element", n, c] => elements.push(Element { name: n.to_string(), count: c.parse()?, props: vec![] }),
            ["property", "list", c, t, n] => {
                let e = elements.last_mut().context("Ungültiger PLY-Dateikopf")?;
                e.props.push(Prop { name: n.to_string(), list: Some(Ty::parse(c)?), ty: Ty::parse(t)? });
            }
            ["property", t, n] => {
                let e = elements.last_mut().context("Ungültiger PLY-Dateikopf")?;
                e.props.push(Prop { name: n.to_string(), list: None, ty: Ty::parse(t)? });
            }
            _ => {}
        }
    }
    let text;
    let mut src = match format.as_str() {
        "ascii" => {
            text = String::from_utf8_lossy(&bytes[body..]);
            Source::Ascii(text.split_ascii_whitespace())
        }
        "binary_little_endian" => Source::Binary { data: &bytes[body..], big: false },
        "binary_big_endian" => Source::Binary { data: &bytes[body..], big: true },
        f => bail!("Unbekanntes PLY-Format '{f}'"),
    };
    let mut s = Soup::default();
    let mut rgb: Vec<[f32; 3]> = Vec::new();
    let mut poly: Vec<u32> = Vec::new();
    for e in &elements {
        let colored = e.name == "vertex" && e.props.iter().any(|p| p.name == "red" || p.name == "diffuse_red");
        for _ in 0..e.count {
            let mut p = DVec3::ZERO;
            let mut c = [0.8f32; 3];
            for prop in &e.props {
                if let Some(ct) = prop.list {
                    let n = src.next(ct)? as usize;
                    let is_face = e.name == "face" && prop.name.starts_with("vertex_ind");
                    poly.clear();
                    for _ in 0..n {
                        let v = src.next(prop.ty)?;
                        if is_face {
                            poly.push(v as u32);
                        }
                    }
                    if is_face {
                        polygon(&s.positions, &poly, &mut s.triangles);
                    }
                    continue;
                }
                let v = src.next(prop.ty)?;
                let scale = if matches!(prop.ty, Ty::U8) { 255.0 } else { 1.0 };
                match prop.name.as_str() {
                    "x" => p.x = v,
                    "y" => p.y = v,
                    "z" => p.z = v,
                    "red" | "diffuse_red" => c[0] = (v / scale) as f32,
                    "green" | "diffuse_green" => c[1] = (v / scale) as f32,
                    "blue" | "diffuse_blue" => c[2] = (v / scale) as f32,
                    _ => {}
                }
            }
            if e.name == "vertex" {
                s.positions.push(p);
                if colored {
                    rgb.push(c);
                }
            }
        }
    }
    ensure!(!s.triangles.is_empty(), "Die PLY-Datei enthält nur Punkte, keine Flächen");
    let mut scene = RawScene::default();
    let mut color = None;
    if let Some(first) = rgb.first() {
        if rgb.iter().all(|c| c == first) {
            color = Some([first[0], first[1], first[2], 1.0]);
        } else if s.triangles.iter().all(|t| t.iter().all(|&i| rgb.get(i as usize) == rgb.get(t[0] as usize))) {
            // Facet-coloured CAD export. Continuous scan colours would turn
            // every triangle into its own face and are not used.
            s.colors = s.triangles.iter().map(|t| rgb.get(t[0] as usize).map_or([0., 0., 0., -1.], |c| [c[0], c[1], c[2], 1.0])).collect();
        } else {
            scene.warnings.push("Verlaufende Eckpunktfarben der PLY-Datei werden nicht dargestellt.".into());
        }
    }
    let m = scene.mesh(s);
    scene.leaf(None, name, m, DAffine3::IDENTITY, color);
    Ok(scene)
}
