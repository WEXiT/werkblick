use super::*;

pub fn read(bytes: &[u8], name: &str) -> Result<RawScene> {
    let text = String::from_utf8_lossy(bytes);
    let mut lines = text.lines().map(|l| l.split('#').next().unwrap_or("").trim()).filter(|l| !l.is_empty());
    let first = lines.next().context("Die OFF-Datei ist leer")?;
    let head = first.trim_start_matches(|c: char| c.is_ascii_alphabetic()).trim();
    ensure!(first.contains("OFF"), "Die Datei ist keine OFF-Datei");
    let counts = if head.is_empty() { lines.next().unwrap_or("") } else { head };
    let c: Vec<usize> = counts.split_ascii_whitespace().filter_map(|w| w.parse().ok()).collect();
    ensure!(c.len() >= 2, "Ungültiger OFF-Dateikopf");
    let mut s = Soup::default();
    for _ in 0..c[0] {
        let v: Vec<f64> = floats(lines.next().context("Die OFF-Datei ist unvollständig")?).collect();
        ensure!(v.len() >= 3, "Ungültiger Eckpunkt in der OFF-Datei");
        s.positions.push(DVec3::from_slice(&v));
    }
    for _ in 0..c[1] {
        let v: Vec<u32> = lines
            .next()
            .context("Die OFF-Datei ist unvollständig")?
            .split_ascii_whitespace()
            .map_while(|w| w.parse().ok())
            .collect();
        let n = *v.first().context("Ungültige Fläche in der OFF-Datei")? as usize;
        polygon(&s.positions, v.get(1..=n).context("Ungültige Fläche in der OFF-Datei")?, &mut s.triangles);
        // Optional colour, 0 to 255
        let c = match v.get(n + 1..) {
            Some([r, g, b, ..]) => [*r as f32 / 255.0, *g as f32 / 255.0, *b as f32 / 255.0, 1.0],
            _ => [0., 0., 0., -1.],
        };
        s.colors.resize(s.triangles.len(), c);
    }
    let first = s.colors.first().copied().filter(|c| c[3] >= 0.0);
    let uniform = s.colors.iter().all(|c| Some(*c) == first);
    if uniform || s.colors.iter().all(|c| c[3] < 0.0) {
        s.colors.clear();
    }
    let mut scene = RawScene::default();
    let m = scene.mesh(s);
    scene.leaf(None, name, m, DAffine3::IDENTITY, first.filter(|_| uniform));
    Ok(scene)
}
