//! Writes a plate with a hole, a cavity body and colours in every format and
//! reads it back: size, volume and colours must stay the same.

use super::*;
use crate::{assemble, import, mass::mesh_props, model::SceneFile, segment::Soup};
use std::path::Path;

fn cuboid(lo: DVec3, hi: DVec3, inward: bool, s: &mut Soup) {
    let base = s.positions.len() as u32;
    for k in 0..8 {
        s.positions.push(DVec3::new(if k & 1 == 1 { hi.x } else { lo.x }, if k & 2 == 2 { hi.y } else { lo.y }, if k & 4 == 4 { hi.z } else { lo.z }));
    }
    for q in [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [1, 3, 7, 5], [3, 2, 6, 7], [2, 0, 4, 6]] {
        for mut t in [[q[0], q[1], q[2]], [q[0], q[2], q[3]]] {
            if inward {
                t.swap(1, 2);
            }
            s.triangles.push(t.map(|i| i + base));
        }
    }
}

pub fn sample() -> Document {
    let mut raw = import::RawScene::default();
    let mut a = Soup::default();
    cuboid(DVec3::ZERO, DVec3::new(10., 20., 30.), false, &mut a);
    a.colors = (0..12).map(|t| if t < 2 { [1., 0., 0., 1.] } else { [0., 0., 1., 1.] }).collect();
    let mut b = Soup::default();
    cuboid(DVec3::ZERO, DVec3::splat(10.), false, &mut b);
    cuboid(DVec3::splat(4.), DVec3::splat(6.), true, &mut b);
    let (a, b) = (raw.mesh(a), raw.mesh(b));
    let top = raw.group(None, "Baugruppe <&>", DAffine3::from_translation(DVec3::new(100., 0., 0.)));
    raw.leaf(Some(top), "Größe \"1\"", a, DAffine3::IDENTITY, None);
    // Mirrored
    raw.leaf(Some(top), "Hohl", b, DAffine3::from_translation(DVec3::new(50., 0., 0.)) * DAffine3::from_scale(DVec3::new(-1., 1., 1.)), Some([0., 1., 0., 1.]));
    let (scene, parts) = assemble::mesh_scene(raw, "muster", "STL").unwrap();
    Document::new("x".into(), scene, parts).unwrap()
}

fn options(doc: &Document, format: &str) -> Options {
    let nodes = (0..doc.scene.nodes.len() as u32).filter(|&n| doc.scene.nodes[n as usize].part.is_some()).collect();
    Options { format: format.into(), nodes, ..Default::default() }
}

fn load(bytes: &[u8], ext: &str) -> Document {
    let raw = import::read_mesh(Path::new(&format!("a.{ext}")), bytes).unwrap_or_else(|e| panic!("{ext}: {e:#}"));
    let (scene, parts): (SceneFile, _) = assemble::mesh_scene(raw, "a", ext).unwrap();
    Document::new("y".into(), scene, parts).unwrap()
}

#[test]
fn every_format_round_trips() {
    let doc = sample();
    for ext in ["stl", "obj", "3mf", "amf", "ply", "off", "glb", "dae", "3ds", "wrl"] {
        let back = load(&write(&doc, &options(&doc, ext)).unwrap(), ext);
        let all = items(&back, &options(&back, ext)).unwrap();
        let (mut volume, mut lo, mut hi) = (0.0, DVec3::INFINITY, DVec3::NEG_INFINITY);
        let mut colors: HashMap<Rgba, f64> = HashMap::new();
        for i in &all {
            let p = mesh_props(&back.parts[i.part]);
            assert!(p.closed, "{ext}");
            volume += p.volume;
            let b = Body::new(&back.parts[i.part], &i.world);
            for q in &b.points {
                (lo, hi) = (lo.min(*q), hi.max(*q));
            }
            for (t, &f) in b.tris.iter().zip(&b.face) {
                let [p, q, r] = t.map(|k| b.points[k as usize]);
                if let Some(c) = i.at(f) {
                    *colors.entry(c).or_default() += (q - p).cross(r - p).length() / 2.0;
                }
            }
        }
        assert!((volume - 6992.0).abs() < 0.05, "{ext}: {volume}");
        assert!(lo.distance(DVec3::new(100., 0., 0.)) < 1e-3 && hi.distance(DVec3::new(150., 20., 30.)) < 1e-3, "{ext}: {lo} {hi}");
        if ext != "stl" {
            for (c, area) in [([255, 0, 0, 255], 200.0), ([0, 0, 255, 255], 2000.0), ([0, 255, 0, 255], 624.0)] {
                assert!((colors.get(&c).copied().unwrap_or(0.0) - area).abs() < 0.1, "{ext}: {colors:?}");
            }
        }
        if matches!(ext, "obj" | "3mf" | "amf" | "glb" | "dae") {
            let names: Vec<_> = all.iter().map(|i| i.name.as_str()).collect();
            assert_eq!(names, ["Größe \"1\"", "Hohl"], "{ext}");
        }
    }
}

#[test]
fn chosen_colours_cover_the_files() {
    let doc = sample();
    let mut o = options(&doc, "3mf");
    o.paint.insert(1, "#102030".into());
    o.faces.insert(1, [(0, "#ffffff".to_owned())].into());
    let i = &items(&doc, &o).unwrap()[0];
    assert_eq!((i.at(0), i.at(1)), (Some([255; 4]), Some([16, 32, 48, 255])));
    o.nodes.clear();
    assert!(write(&doc, &o).is_err());
}

#[test]
fn flat_areas_become_single_faces() {
    let doc = sample();
    let f = |k: usize| facets::build(&Body::new(&doc.parts[k], &DAffine3::IDENTITY), &doc.parts[k].mesh_faces);
    let (a, b) = (f(0), f(1));
    assert_eq!((a.facets.len(), a.shells.as_slice()), (6, &[0][..]));
    assert!(a.facets.iter().all(|f| f.loops.len() == 1 && f.loops[0].len() == 4));
    // The cavity belongs to the same solid.
    assert_eq!((b.facets.len(), b.shells.as_slice()), (12, &[0, 0][..]));
}

#[test]
fn bodies_touching_along_an_edge_stay_apart() {
    let mut s = Soup::default();
    cuboid(DVec3::ZERO, DVec3::splat(10.), false, &mut s);
    cuboid(DVec3::new(10., 10., 0.), DVec3::new(20., 20., 10.), false, &mut s);
    let part = crate::segment::build_part(&s).unwrap();
    let f = facets::build(&Body::new(&part, &DAffine3::IDENTITY), &part.mesh_faces);
    assert_eq!((f.facets.len(), f.shells.as_slice()), (12, &[0, 1][..]));
}
