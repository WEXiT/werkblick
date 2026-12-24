use super::*;
use crate::words::word;

pub fn read(bytes: &[u8], name: &str) -> Result<RawScene> {
    let mut scene = RawScene::default();
    let count = bytes.get(80..84).map(|b| u32::from_le_bytes(b.try_into().unwrap()) as usize);
    // Many binary files start with "solid", so the size decides first.
    let binary = count.is_some_and(|n| bytes.len() == 84 + n * 50) || !looks_ascii(bytes);
    if binary {
        let n = count.context("The STL file is incomplete")?;
        let available = (bytes.len() - 84) / 50;
        if available < n {
            scene.warnings.push(format!("The file is cut off: {available} of {n} triangles read."));
        }
        let mut s = Soup::default();
        for r in bytes[84..].chunks_exact(50).take(n) {
            let f = |i: usize| f32::from_le_bytes(r[i..i + 4].try_into().unwrap()) as f64;
            let base = s.positions.len() as u32;
            for k in 0..3 {
                let o = 12 + k * 12;
                s.positions.push(DVec3::new(f(o), f(o + 4), f(o + 8)));
            }
            s.triangles.push([base, base + 1, base + 2]);
        }
        let m = scene.mesh(s);
        scene.leaf(None, name, m, DAffine3::IDENTITY, None);
        return Ok(scene);
    }
    let text = String::from_utf8_lossy(bytes);
    let mut solids: Vec<(String, Soup)> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        let mut words = line.split_ascii_whitespace();
        match words.next().map(str::to_ascii_lowercase).as_deref() {
            Some("solid") => solids.push((line[5..].trim().to_owned(), Soup::default())),
            Some("vertex") => {
                if solids.is_empty() {
                    solids.push((String::new(), Soup::default()));
                }
                let v: Vec<f64> = words.filter_map(|w| w.parse().ok()).collect();
                ensure!(v.len() >= 3, "Invalid vertex in the STL file: '{line}'");
                let s = &mut solids.last_mut().unwrap().1;
                s.positions.push(DVec3::from_slice(&v));
                if s.positions.len() % 3 == 0 {
                    let n = s.positions.len() as u32;
                    s.triangles.push([n - 3, n - 2, n - 1]);
                }
            }
            _ => {}
        }
    }
    solids.retain(|s| !s.1.triangles.is_empty());
    let parent = (solids.len() > 1).then(|| scene.group(None, name, DAffine3::IDENTITY));
    for (i, (label, soup)) in solids.into_iter().enumerate() {
        let label = match (label.is_empty(), parent) {
            (false, _) => label,
            (true, None) => name.to_owned(),
            (true, Some(_)) => format!("{} {}", word("Body", "Körper"), i + 1),
        };
        let m = scene.mesh(soup);
        scene.leaf(parent, label, m, DAffine3::IDENTITY, None);
    }
    Ok(scene)
}

fn looks_ascii(b: &[u8]) -> bool {
    let head = &b[..b.len().min(2048)];
    head.trim_ascii_start().starts_with(b"solid") && !head.contains(&0)
}
