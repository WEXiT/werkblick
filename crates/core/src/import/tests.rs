//! Every reader gets the same 10×20×30 mm box in its own notation and must
//! deliver identical volume, bounds and – where supported – colour.

use super::*;
use crate::{mass::mesh_props, model::affine, segment::build_part};
use std::io::Write;

const V: [[f64; 3]; 8] = [
    [0., 0., 0.], [10., 0., 0.], [10., 20., 0.], [0., 20., 0.], [0., 0., 30.], [10., 0., 30.], [10., 20., 30.], [0., 20., 30.],
];
const Q: [[usize; 4]; 6] = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];

fn tris() -> Vec<[usize; 3]> {
    Q.iter().flat_map(|q| [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]).collect()
}

struct Dir(PathBuf);
impl Dir {
    fn new(name: &str) -> Self {
        let p = std::env::temp_dir().join(format!("wb-import-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&p).unwrap();
        Self(p)
    }
    fn write(&self, name: &str, data: impl AsRef<[u8]>) -> PathBuf {
        let p = self.0.join(name);
        std::fs::write(&p, data).unwrap();
        p
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn check(path: &Path, color: Option<[f32; 3]>) -> RawScene {
    let s = read_mesh_file(path).unwrap();
    let mut world: Vec<DAffine3> = Vec::new();
    for n in &s.nodes {
        world.push(n.parent.map_or(DAffine3::IDENTITY, |p| world[p as usize]) * affine(&n.transform));
    }
    let (i, leaf) = s.nodes.iter().enumerate().find(|n| n.1.part.is_some()).unwrap();
    let part = build_part(&s.meshes[leaf.part.unwrap() as usize]).unwrap();
    let p = mesh_props(&part);
    assert!(p.closed, "{path:?} not closed");
    assert!((p.volume - 6000.0).abs() < 1e-2, "{path:?}: {}", p.volume);
    assert_eq!(part.face_count(), 6, "{path:?}");
    let (mut lo, mut hi) = (DVec3::INFINITY, DVec3::NEG_INFINITY);
    for k in 0..part.positions.len() as u32 / 3 {
        let q = world[i].transform_point3(part.point(k));
        lo = lo.min(q);
        hi = hi.max(q);
    }
    assert!(lo.distance(DVec3::ZERO) < 1e-4 && hi.distance(DVec3::new(10., 20., 30.)) < 1e-4, "{path:?}: {lo} {hi}");
    if let Some(c) = color {
        let got = leaf.color.unwrap_or_else(|| panic!("{path:?}: no colour"));
        assert!((0..3).all(|k| (got[k] - c[k]).abs() < 0.01), "{path:?}: {got:?}");
    }
    s
}

fn binary_stl() -> Vec<u8> {
    let mut b = b"solid looks like ascii".to_vec();
    b.resize(80, b' ');
    b.extend(12u32.to_le_bytes());
    for t in tris() {
        b.extend([0u8; 12]);
        for i in t {
            for c in V[i] {
                b.extend((c as f32).to_le_bytes());
            }
        }
        b.extend([0u8; 2]);
    }
    b
}

#[test]
fn stl() {
    let d = Dir::new("stl");
    check(&d.write("a.stl", binary_stl()), None);
    let facet = |t: &[usize; 3]| {
        let v: String = t.iter().map(|&i| format!("vertex {:e} {} {}\n", V[i][0], V[i][1], V[i][2])).collect();
        format!("facet normal 0 0 0\nouter loop\n{v}endloop\nendfacet\n")
    };
    let body: String = tris().iter().map(facet).collect();
    let s = check(&d.write("b.stl", format!("solid eins\n{body}endsolid\nsolid zwei\n{body}endsolid\n")), None);
    assert_eq!(s.meshes.len(), 2);
    assert_eq!(s.nodes[2].name, "zwei");
    let mut cut = binary_stl();
    cut.truncate(84 + 50 * 7);
    assert!(!read_mesh_file(&d.write("c.stl", cut)).unwrap().warnings.is_empty());
    assert!(read_mesh_file(&d.write("d.stl", b"")).is_err());
    assert!(read_mesh_file(&d.write("e.stl", b"PK\x03\x04 kein STL")).is_err());
}

#[test]
fn obj() {
    let d = Dir::new("obj");
    d.write("m.mtl", "newmtl rot\nKd 1 0 0\nd 0.5\n");
    let v: String = V.iter().map(|v| format!("v {} {} {}\n", v[0], v[1], v[2])).collect();
    let f: String = Q.iter().map(|q| format!("f {}/1/1 {}//2 {} {}\n", q[0] + 1, q[1] + 1, q[2] as i32 - 8, q[3] + 1)).collect();
    let s = check(&d.write("a.obj", format!("mtllib m.mtl\n{v}usemtl rot\n{f}")), Some([1., 0., 0.]));
    assert_eq!(s.nodes[0].color.unwrap()[3], 0.5);
    assert!(read_mesh_file(&d.write("b.obj", "v 0 0 0\nf 1 2 3\n")).is_err());
    let s = read_mesh_file(&d.write("c.obj", format!("mtllib ../../geheim.mtl\n{v}{f}"))).unwrap();
    assert_eq!(s.warnings.len(), 1);
}

#[test]
fn off_and_ply() {
    let d = Dir::new("ply");
    let v: String = V.iter().map(|v| format!("{} {} {}\n", v[0], v[1], v[2])).collect();
    let f: String = Q.iter().map(|q| format!("4 {} {} {} {}\n", q[0], q[1], q[2], q[3])).collect();
    check(&d.write("a.off", format!("OFF\n# Kommentar\n8 6 12\n{v}{f}")), None);
    let head = |fmt: &str| {
        format!("ply\nformat {fmt} 1.0\nelement vertex 8\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 6\nproperty list uchar int vertex_indices\nend_header\n")
    };
    let vc: String = V.iter().map(|v| format!("{} {} {} 0 255 0\n", v[0], v[1], v[2])).collect();
    check(&d.write("b.ply", format!("{}{vc}{f}", head("ascii"))), Some([0., 1., 0.]));
    for big in [false, true] {
        let mut b = head(if big { "binary_big_endian" } else { "binary_little_endian" }).into_bytes();
        for v in V {
            for c in v {
                b.extend(if big { (c as f32).to_be_bytes() } else { (c as f32).to_le_bytes() });
            }
            b.extend([0, 255, 0]);
        }
        for q in Q {
            b.push(4);
            for i in q {
                b.extend(if big { (i as i32).to_be_bytes() } else { (i as i32).to_le_bytes() });
            }
        }
        check(&d.write(&format!("c{big}.ply"), &b), Some([0., 1., 0.]));
        assert!(read_mesh_file(&d.write("cut.ply", &b[..b.len() - 9])).is_err());
    }
}

#[test]
fn threemf_with_component_and_inch() {
    let d = Dir::new("3mf");
    let v: String = V.iter().map(|v| format!(r#"<vertex x="{}" y="{}" z="{}"/>"#, v[0] / 25.4 - 1.0, v[1] / 25.4, v[2] / 25.4)).collect();
    let t: String = tris().iter().map(|t| format!(r#"<triangle v1="{}" v2="{}" v3="{}"/>"#, t[0], t[1], t[2])).collect();
    let xml = format!(
        r##"<?xml version="1.0"?><model unit="inch" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>
        <basematerials id="5"><base name="x" displaycolor="#0000FFFF"/></basematerials>
        <object id="1" name="Quader" pid="5" pindex="0"><mesh><vertices>{v}</vertices><triangles>{t}</triangles></mesh></object>
        <object id="2" name="Gruppe"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 1 0 0"/></components></object>
        </resources><build><item objectid="2"/></build></model>"##
    );
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    z.start_file("3D/3dmodel.model", zip::write::SimpleFileOptions::default()).unwrap();
    z.write_all(xml.as_bytes()).unwrap();
    let s = check(&d.write("a.3mf", z.finish().unwrap().into_inner()), Some([0., 0., 1.]));
    assert_eq!(s.nodes[0].name, "Gruppe");
    assert_eq!(s.nodes[1].name, "Quader");
}

#[test]
fn amf() {
    let d = Dir::new("amf");
    let v: String = V
        .iter()
        .map(|v| format!("<vertex><coordinates><x>{}</x><y>{}</y><z>{}</z></coordinates></vertex>", v[0] / 1000., v[1] / 1000., v[2] / 1000.))
        .collect();
    let t: String = tris().iter().map(|t| format!("<triangle><v1>{}</v1><v2>{}</v2><v3>{}</v3></triangle>", t[0], t[1], t[2])).collect();
    let xml = format!(
        "<amf unit=\"meter\"><object id=\"1\"><mesh><vertices>{v}</vertices><volume><color><r>1</r><g>1</g><b>0</b></color>{t}</volume></mesh></object></amf>"
    );
    check(&d.write("a.amf", xml), Some([1., 1., 0.]));
}

fn gltf_json(uri: Option<&str>) -> String {
    let buffer = uri.map_or("{\"byteLength\":168}".into(), |u| format!("{{\"byteLength\":168,\"uri\":\"{u}\"}}"));
    format!(
        r#"{{"asset":{{"version":"2.0"}},"scene":0,"scenes":[{{"nodes":[0]}}],"nodes":[{{"name":"Box","mesh":0}}],
        "materials":[{{"pbrMetallicRoughness":{{"baseColorFactor":[0.2140411,0,0,1]}}}}],
        "meshes":[{{"primitives":[{{"attributes":{{"POSITION":0}},"indices":1,"material":0}}]}}],
        "accessors":[{{"bufferView":0,"componentType":5126,"count":8,"type":"VEC3"}},{{"bufferView":1,"componentType":5123,"count":36,"type":"SCALAR"}}],
        "bufferViews":[{{"buffer":0,"byteOffset":0,"byteLength":96}},{{"buffer":0,"byteOffset":96,"byteLength":72}}],"buffers":[{buffer}]}}"#
    )
}

#[test]
fn gltf_variants() {
    let d = Dir::new("gltf");
    let mut bin = Vec::new();
    for v in V {
        // metres, Y up
        for c in [v[0] / 1000., v[2] / 1000., -v[1] / 1000.] {
            bin.extend((c as f32).to_le_bytes());
        }
    }
    for i in tris().iter().flatten() {
        bin.extend((*i as u16).to_le_bytes());
    }
    d.write("a.bin", &bin);
    let red = Some([0.5, 0., 0.]);
    check(&d.write("a.gltf", gltf_json(Some("a.bin"))), red);
    let data = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bin);
    check(&d.write("b.gltf", gltf_json(Some(&format!("data:application/octet-stream;base64,{data}")))), red);
    let mut json = gltf_json(None).into_bytes();
    json.resize(json.len().next_multiple_of(4), b' ');
    let mut glb = b"glTF".to_vec();
    glb.extend(2u32.to_le_bytes());
    glb.extend((28 + json.len() as u32 + bin.len() as u32).to_le_bytes());
    glb.extend((json.len() as u32).to_le_bytes());
    glb.extend(b"JSON");
    glb.extend(&json);
    glb.extend((bin.len() as u32).to_le_bytes());
    glb.extend(b"BIN\0");
    glb.extend(&bin);
    check(&d.write("c.glb", &glb), red);
    assert!(read_mesh_file(&d.write("d.glb", &glb[..glb.len() - 40])).is_err());
    assert!(read_mesh_file(&d.write("e.gltf", gltf_json(Some("fehlt.bin")))).is_err());
}

#[test]
fn collada() {
    let d = Dir::new("dae");
    let v: String = V.iter().map(|v| format!("{} {} {} ", v[0] / 10., v[1] / 10., v[2] / 10.)).collect();
    let p: String = Q.iter().flatten().map(|i| format!("{i} 0 ")).collect();
    let xml = format!(
        r##"<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><unit meter="0.01"/><up_axis>Z_UP</up_axis></asset>
        <library_effects><effect id="e"><profile_COMMON><technique><phong><diffuse><color>0 1 1 1</color></diffuse></phong></technique></profile_COMMON></effect></library_effects>
        <library_materials><material id="m"><instance_effect url="#e"/></material></library_materials>
        <library_geometries><geometry id="g"><mesh><source id="s"><float_array count="24">{v}</float_array><technique_common><accessor stride="3"/></technique_common></source>
        <vertices id="v"><input semantic="POSITION" source="#s"/></vertices>
        <polylist material="sym" count="6"><input semantic="VERTEX" source="#v" offset="0"/><input semantic="NORMAL" source="#s" offset="1"/><vcount>4 4 4 4 4 4</vcount><p>{p}</p></polylist></mesh></geometry></library_geometries>
        <library_visual_scenes><visual_scene id="vs"><node name="Box"><translate>0 0 0</translate><instance_geometry url="#g"><bind_material><technique_common><instance_material symbol="sym" target="#m"/></technique_common></bind_material></instance_geometry></node></visual_scene></library_visual_scenes>
        <scene><instance_visual_scene url="#vs"/></scene></COLLADA>"##
    );
    check(&d.write("a.dae", xml), Some([0., 1., 1.]));
}

#[test]
fn studio_3ds() {
    fn chunk(id: u16, body: Vec<u8>) -> Vec<u8> {
        let mut o = id.to_le_bytes().to_vec();
        o.extend((body.len() as u32 + 6).to_le_bytes());
        o.extend(body);
        o
    }
    let d = Dir::new("3ds");
    let mut verts = 8u16.to_le_bytes().to_vec();
    for c in V.iter().flatten() {
        verts.extend((*c as f32).to_le_bytes());
    }
    let mut faces = 12u16.to_le_bytes().to_vec();
    for t in tris() {
        for i in t {
            faces.extend((i as u16).to_le_bytes());
        }
        faces.extend([0, 0]);
    }
    let mut group = b"rot\0".to_vec();
    group.extend(12u16.to_le_bytes());
    (0..12u16).for_each(|i| group.extend(i.to_le_bytes()));
    faces.extend(chunk(0x4130, group));
    let mat = chunk(0xAFFF, [chunk(0xA000, b"rot\0".to_vec()), chunk(0xA020, chunk(0x0011, vec![255, 0, 0]))].concat());
    let mesh = chunk(0x4100, [chunk(0x4110, verts), chunk(0x4120, faces)].concat());
    let object = chunk(0x4000, [b"Box\0".to_vec(), mesh].concat());
    let file = chunk(0x4D4D, chunk(0x3D3D, [mat, object].concat()));
    check(&d.write("a.3ds", &file), Some([1., 0., 0.]));
    assert!(read_mesh_file(&d.write("b.3ds", &file[..90])).is_err());
}

#[test]
fn concave_polygon() {
    let p = [[0., 0.], [4., 0.], [4., 4.], [2., 1.], [0., 4.]].map(|q| DVec3::new(q[0], q[1], 0.));
    let mut t = Vec::new();
    polygon(&p, &[0, 1, 2, 3, 4], &mut t);
    let area: f64 = t.iter().map(|t| (p[t[1] as usize] - p[t[0] as usize]).cross(p[t[2] as usize] - p[t[0] as usize]).z * 0.5).sum();
    assert_eq!(t.len(), 3);
    assert!((area - 10.0).abs() < 1e-9 && t.iter().all(|t| (p[t[1] as usize] - p[t[0] as usize]).cross(p[t[2] as usize] - p[t[0] as usize]).z > 0.0));
}

#[test]
fn compressed_step() {
    let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    e.write_all(b"ISO-10303-21;").unwrap();
    assert_eq!(inflate(&e.finish().unwrap()).unwrap(), b"ISO-10303-21;");
    assert!(inflate(b"ISO-10303-21;").is_err());
}

#[test]
fn vrml_scenes() {
    let d = Dir::new("vrml");
    let red = "appearance Appearance { material DEF Rot Material { diffuseColor 1 0 0 } }";
    let p = d.write("a.wrl", format!("#VRML V2.0 utf8\n# x\nWorldInfo {{ title \"a }} b\" info [\"c\", \"d\"] }}\nDEF Kiste Transform {{ translation 5 10 15 children [ Shape {{ {red} geometry Box {{ size 10 20 30 }} }} ] }}\nViewpoint {{ position 0 0 10 }}\n"));
    check(&p, Some([1., 0., 0.]));
    let volume = |g: &str| {
        let s = read_mesh_file(&d.write("b.wrl", format!("#VRML V2.0 utf8\nShape {{ geometry {g} }}"))).unwrap();
        let p = mesh_props(&build_part(&s.meshes[0]).unwrap());
        assert!(p.closed, "{g}");
        p.volume
    };
    let pi = std::f64::consts::PI;
    for (g, v) in [("Cylinder { radius 2 height 5 }", 20. * pi), ("Cone { bottomRadius 3 height 4 }", 12. * pi), ("Sphere { radius 3 }", 36. * pi)] {
        assert!((volume(g) / v - 1.0).abs() < 5e-3, "{g}: {}", volume(g));
    }
    for bad in ["", "#VRML V1.0 ascii", "#VRML V2.0 utf8\nShape {", "#VRML V2.0 utf8\nShape { geometry IndexedFaceSet { coord Coordinate { point [0 0 0] } coordIndex [0 1 2 -1] } }"] {
        assert!(read_mesh_file(&d.write("c.wrl", bad)).is_err(), "{bad}");
    }
}
