//! End-to-end tests: real CAD files, real server process, HTTP requests.
//! Expected values are the nominal dimensions the fixtures were built with.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const EXE: &str = env!("CARGO_BIN_EXE_werkblick");

fn command() -> Command {
    let root = std::env::var("OCCT_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|_| Path::new(env!("CARGO_MANIFEST_DIR")).join("../../vendor/occt"));
    let mut paths = vec![root.join("win64/vc14/bin")];
    paths.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()));
    let mut c = Command::new(EXE);
    c.env("PATH", std::env::join_paths(paths).unwrap());
    c
}

struct Server {
    child: Child,
    base: String,
    token: String,
    dir: PathBuf,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn agent() -> &'static ureq::Agent {
    static A: OnceLock<ureq::Agent> = OnceLock::new();
    A.get_or_init(|| ureq::Agent::config_builder().http_status_as_error(false).build().into())
}

impl Server {
    fn start(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("wb-http-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let child = command()
            .args(["--server", "--port", "0", "--data-dir"])
            .arg(dir.join("data"))
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let end = Instant::now() + Duration::from_secs(20);
        loop {
            let v = std::fs::read(dir.join("data/instance.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
            if let Some(v) = v {
                let base = format!("http://127.0.0.1:{}", v["port"]);
                return Self { child, base, token: v["token"].as_str().unwrap().into(), dir };
            }
            assert!(Instant::now() < end, "server did not start");
            std::thread::sleep(Duration::from_millis(30));
        }
    }

    fn fixture(&self, kind: &str, file: &str, count: u32) -> PathBuf {
        let p = self.dir.join(file);
        assert!(command().args(["write-fixture", kind]).arg(&p).arg(count.to_string()).status().unwrap().success());
        p
    }

    fn get(&self, path: &str) -> (u16, Value) {
        let mut r = agent().get(format!("{}{path}", self.base)).call().unwrap();
        (r.status().as_u16(), r.body_mut().read_json().unwrap_or_default())
    }

    fn post(&self, path: &str, body: Value) -> (u16, Value) {
        let mut r = agent().post(format!("{}{path}", self.base)).send_json(body).unwrap();
        (r.status().as_u16(), r.body_mut().read_json().unwrap_or_default())
    }

    fn ok(&self, path: &str, body: Value) -> Value {
        let (s, v) = self.post(path, body);
        assert_eq!(s, 200, "{path}: {v}");
        v
    }

    fn upload(&self, files: &[&Path]) -> Value {
        let mut b = Vec::new();
        for f in files {
            let n = f.file_name().unwrap().to_string_lossy();
            b.extend(format!("--XX\r\nContent-Disposition: form-data; name=\"f\"; filename=\"{n}\"\r\n\r\n").into_bytes());
            b.extend(std::fs::read(f).unwrap());
            b.extend(b"\r\n");
        }
        b.extend(b"--XX--\r\n");
        let mut r = agent()
            .post(format!("{}/api/import", self.base))
            .header("content-type", "multipart/form-data; boundary=XX")
            .send(&b[..])
            .unwrap();
        r.body_mut().read_json().unwrap()
    }

    fn wait(&self, job: &str) -> Result<String, String> {
        let end = Instant::now() + Duration::from_secs(90);
        while Instant::now() < end {
            let j = self.get(&format!("/api/jobs/{job}")).1;
            match j["stage"].as_str().unwrap() {
                "done" => return Ok(j["document"].as_str().unwrap().into()),
                "failed" => return Err(j["error"].as_str().unwrap().into()),
                _ => std::thread::sleep(Duration::from_millis(30)),
            }
        }
        panic!("import timed out");
    }

    fn import(&self, f: &Path) -> Result<String, String> {
        let v = self.upload(&[f]);
        self.wait(v["jobs"][0]["id"].as_str().unwrap())
    }

    fn scene(&self, doc: &str) -> Value {
        self.get(&format!("/api/documents/{doc}/scene")).1
    }

    /// All faces or edges of a node with their descriptors.
    fn entities(&self, doc: &str, node: usize, kind: &str) -> Vec<Value> {
        let s = self.scene(doc);
        let part = s["nodes"][node]["part"].as_u64().unwrap() as usize;
        let n = s["parts"][part][if kind == "face" { "faces" } else { "edges" }].as_u64().unwrap();
        (0..n).map(|i| self.ok("/api/measure/entity", pick(doc, node, kind, i as usize, [0.; 3]))).collect()
    }
}

fn pick(doc: &str, node: usize, kind: &str, index: usize, point: [f64; 3]) -> Value {
    json!({"doc": doc, "node": node, "kind": kind, "index": index, "point": point})
}

#[track_caller]
fn near(v: &Value, expected: f64, tol: f64) {
    let x = v.as_f64().unwrap_or_else(|| panic!("no number: {v}"));
    assert!((x - expected).abs() <= tol, "{x} != {expected}");
}

fn find(list: &[Value], f: impl Fn(&Value) -> bool) -> usize {
    list.iter().position(f).expect("entity not found")
}

fn is_plane(v: &Value, axis: usize, at: f64) -> bool {
    v["geometry"] == "plane"
        && v["direction"][axis].as_f64().unwrap().abs() > 0.999
        && (v["centroid"][axis].as_f64().unwrap() - at).abs() < 1e-4
}

/// 100 × 60 × 20 plate with a Ø10 through hole at (50, 30).
fn check_plate(s: &Server, doc: &str, exact: bool) {
    let tol = if exact { 1e-9 } else { 1e-4 };
    let faces = s.entities(doc, 0, "face");
    assert_eq!(faces.len(), 7);
    let hole = find(&faces, |f| f["geometry"] == "cylinder");
    near(&faces[hole]["radius"], 5.0, tol);
    near(&faces[hole]["axial_length"], 20.0, tol);
    assert_eq!(faces[hole]["is_hole"], true);
    assert_eq!(faces[hole]["exact"], exact);
    let (bottom, top) = (find(&faces, |f| is_plane(f, 2, 0.)), find(&faces, |f| is_plane(f, 2, 20.)));
    let (left, front) = (find(&faces, |f| is_plane(f, 0, 0.)), find(&faces, |f| is_plane(f, 1, 0.)));
    let area = 6000.0 - 25.0 * std::f64::consts::PI;
    near(&faces[top]["area"], area, if exact { 1e-6 } else { 1.0 });

    let face = |i: usize| pick(doc, 0, "face", i, [0.; 3]);
    let r = s.ok("/api/measure/pair", json!({"a": face(bottom), "b": face(top)}));
    near(&r["minimum"]["value"], 20.0, tol);
    near(&r["relation"]["normal_distance"]["value"], 20.0, tol);
    assert_eq!((r["relation"]["parallel"].clone(), r["exact"].clone()), (json!(true), json!(exact)));
    let r = s.ok("/api/measure/pair", json!({"a": face(left), "b": face(front)}));
    near(&r["relation"]["angle"], std::f64::consts::FRAC_PI_2, 1e-9);
    // Edge of the plate to the hole wall: 50 - 5
    let r = s.ok("/api/measure/pair", json!({"a": face(left), "b": face(hole)}));
    // Facets of the mesh lie slightly inside the true cylinder.
    near(&r["minimum"]["value"], 45.0, if exact { tol } else { 0.02 });
    near(&r["relation"]["normal_distance"]["value"], 50.0, tol);

    let edges = s.entities(doc, 0, "edge");
    let circles: Vec<_> = edges.iter().filter(|e| e["geometry"] == "circle").collect();
    assert_eq!(circles.len(), 2);
    circles.iter().for_each(|c| near(&c["length"], 10.0 * std::f64::consts::PI, if exact { 1e-6 } else { 1e-3 }));
    let lines: f64 = edges.iter().filter(|e| e["geometry"] == "line").map(|e| e["length"].as_f64().unwrap()).sum();
    // Twelve box edges (the seam of the hole is a further line on B-reps).
    near(&json!(lines), 720.0 + if exact { 20.0 } else { 0.0 }, 1e-3);

    let mut p = pick(doc, 0, "face", top, [10., 10., 20.]);
    p["normal"] = json!([0, 0, 1]);
    let w = s.ok("/api/measure/wall", json!({"pick": p, "visible": [{"doc": doc, "node": 0}]}));
    near(&w["thickness"]["value"], 20.0, tol);
    assert!(w["clearance"].is_null());
    // Inside the hole the opposite wall is 10 mm away.
    let mut p = pick(doc, 0, "face", hole, [45., 30., 10.]);
    p["normal"] = json!([1, 0, 0]);
    let w = s.ok("/api/measure/wall", json!({"pick": p, "visible": [{"doc": doc, "node": 0}]}));
    near(&w["clearance"]["value"], 10.0, if exact { 1e-9 } else { 0.02 });
    near(&w["thickness"]["value"], 45.0, tol);
    near(&w["clearance"]["a"][0], 45.0, tol);

    let m = s.ok("/api/properties", json!({"nodes": [{"doc": doc, "node": 0}]}));
    near(&m["volume"], area * 20.0, if exact { 1e-5 } else { 25.0 });
    near(&m["centroid"][0], 50.0, 1e-4);
    for (k, v) in [100.0, 60.0, 20.0].into_iter().enumerate() {
        near(&m["box"]["size"][k], v, 1e-5);
        near(&m["minimalBox"]["size"][k], v, 1e-3);
    }
    // Coordinate system at the middle of the plate with X along its short side
    let own = s.ok("/api/properties", json!({"nodes": [{"doc": doc, "node": 0}], "frame": {"origin": [50, 30, 0], "axes": [[0, 1, 0], [-1, 0, 0], [0, 0, 1]]}}));
    for (k, (lo, hi)) in [(-30.0, 30.0), (-50.0, 50.0), (0.0, 20.0)].into_iter().enumerate() {
        near(&own["box"]["min"][k], lo, 1e-5);
        near(&own["box"]["max"][k], hi, 1e-5);
    }
    assert_eq!((m["exact"].clone(), m["closed"].clone()), (json!(exact), json!(true)));
}

#[test]
fn step_and_brep_plate() {
    let s = Server::start("plate");
    for name in ["platte.step", "Prüfstück ä.stp", "platte.brep", "platte.bbrep"] {
        let doc = s.import(&s.fixture("plate", name, 0)).unwrap();
        let scene = s.scene(&doc);
        assert_eq!(scene["exact"], true);
        if name.ends_with("p") && name.contains(".st") {
            assert_eq!(scene["nodes"][0]["name"], "Lochplatte");
            near(&scene["nodes"][0]["color"][0], 0.8, 0.01);
        }
        check_plate(&s, &doc, true);
    }
    // IGES has no solids: the faces are sewn back together.
    let doc = s.import(&s.fixture("plate", "platte.igs", 0)).unwrap();
    let m = s.ok("/api/properties", json!({"nodes": [{"doc": doc, "node": 0}]}));
    near(&m["volume"], 20.0 * (6000.0 - 25.0 * std::f64::consts::PI), 1e-2);
}

/// Exports the tessellation of a STEP import as STL and 3MF, then measures it.
#[test]
fn stl_and_3mf_plate() {
    let s = Server::start("mesh");
    let doc = s.import(&s.fixture("plate", "p.step", 0)).unwrap();
    let raw = std::fs::read(s.dir.join("data/cache").join(&doc).join("mesh.bin")).unwrap();
    let part = &werkblick_core::model::read_parts(&raw).unwrap()[0];
    let mut stl = vec![0u8; 80];
    stl.extend((part.triangle_count() as u32).to_le_bytes());
    let (mut v, mut t) = (String::new(), String::new());
    for i in 0..part.triangle_count() {
        stl.extend([0; 12]);
        for p in part.triangle(i) {
            p.to_array().iter().for_each(|c| stl.extend((*c as f32).to_le_bytes()));
            v += &format!("<vertex x=\"{}\" y=\"{}\" z=\"{}\"/>", p.x as f32, p.y as f32, p.z as f32);
        }
        stl.extend([0; 2]);
        t += &format!("<triangle v1=\"{}\" v2=\"{}\" v3=\"{}\"/>", i * 3, i * 3 + 1, i * 3 + 2);
    }
    let f = s.dir.join("p.stl");
    std::fs::write(&f, stl).unwrap();
    check_plate(&s, &s.import(&f).unwrap(), false);

    let xml = format!("<model unit=\"millimeter\"><resources><object id=\"1\" name=\"Platte\"><mesh><vertices>{v}</vertices><triangles>{t}</triangles></mesh></object></resources><build><item objectid=\"1\"/></build></model>");
    let f = s.dir.join("p.3mf");
    std::fs::write(&f, stored_zip("3D/3dmodel.model", xml.as_bytes())).unwrap();
    let doc = s.import(&f).unwrap();
    assert_eq!(s.scene(&doc)["nodes"][0]["name"], "Platte");
    check_plate(&s, &doc, false);
}

/// Minimal uncompressed ZIP archive with one member.
fn stored_zip(name: &str, data: &[u8]) -> Vec<u8> {
    let crc = !data.iter().fold(!0u32, |c, b| (0..8).fold(c ^ *b as u32, |c, _| (c >> 1) ^ (0xEDB8_8320 & (c & 1).wrapping_neg())));
    let mut common = vec![20, 0, 0, 0, 0, 0, 0, 0, 0x21, 0];
    common.extend(crc.to_le_bytes());
    common.extend((data.len() as u32).to_le_bytes());
    common.extend((data.len() as u32).to_le_bytes());
    common.extend((name.len() as u16).to_le_bytes());
    common.extend([0, 0]);
    let mut z = [b"PK\x03\x04".to_vec(), common.clone(), name.into(), data.to_vec()].concat();
    let at = z.len() as u32;
    let mut dir = [b"PK\x01\x02\x14\x00".to_vec(), common, vec![0; 14], name.into()].concat();
    let n = dir.len() as u32;
    z.append(&mut dir);
    z.extend(b"PK\x05\x06\0\0\0\0\x01\0\x01\0");
    z.extend(n.to_le_bytes());
    z.extend(at.to_le_bytes());
    z.extend([0, 0]);
    z
}

#[test]
fn assembly_placement_and_section() {
    let s = Server::start("asm");
    let doc = s.import(&s.fixture("assembly", "baugruppe.step", 4)).unwrap();
    let scene = s.scene(&doc);
    let names: Vec<&str> = scene["nodes"].as_array().unwrap().iter().map(|n| n["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["Testbaugruppe", "Grundplatte Ä", "Schrauben", "Bolzen", "Bolzen", "Bolzen", "Bolzen"]);
    assert_eq!(scene["parts"].as_array().unwrap().len(), 2, "instances share geometry");
    // Bolts: r = 4, at x = 10 + 12 i, y = 10, z from 20 + 5
    let bolt = s.entities(&doc, 3, "face");
    let shaft = find(&bolt, |f| f["geometry"] == "cylinder");
    assert_eq!(bolt[shaft]["is_hole"], false);
    let r = s.ok(
        "/api/measure/pair",
        json!({"a": pick(&doc, 3, "face", shaft, [0.; 3]), "b": pick(&doc, 6, "face", shaft, [0.; 3])}),
    );
    near(&r["relation"]["axis_distance"]["value"], 36.0, 1e-9);
    near(&r["minimum"]["value"], 28.0, 1e-7);
    let plate = s.entities(&doc, 1, "face");
    let top = find(&plate, |f| is_plane(f, 2, 20.));
    let foot = find(&bolt, |f| is_plane(f, 2, 25.));
    let r = s.ok(
        "/api/measure/pair",
        json!({"a": pick(&doc, 1, "face", top, [0.; 3]), "b": pick(&doc, 3, "face", foot, [0.; 3])}),
    );
    near(&r["minimum"]["value"], 5.0, 1e-7);
    // Free point against exact geometry
    let r = s.ok(
        "/api/measure/pair",
        json!({"a": pick(&doc, 1, "face", top, [0.; 3]), "b": pick(&doc, 1, "point", 0, [10., 20., 27.5])}),
    );
    near(&r["minimum"]["value"], 7.5, 1e-9);

    let mut r = agent()
        .post(format!("{}/api/section", s.base))
        .send_json(json!({"plane": {"normal": [0, 0, 1], "offset": 10}, "nodes": ([1, 3, 4, 5, 6].map(|n| json!({"doc": doc, "node": n})))}))
        .unwrap();
    let bytes = r.body_mut().read_to_vec().unwrap();
    let c = werkblick_core::container::Reader::new(&bytes).unwrap();
    assert_eq!(c.meta["parts"].as_array().unwrap().len(), 1);
    near(&c.meta["area"], 6000.0 - 25.0 * std::f64::consts::PI, 1.0);

    let m = s.ok("/api/properties", json!({"nodes": (3..7).map(|n| json!({"doc": doc, "node": n})).collect::<Vec<_>>()}));
    near(&m["volume"], 4.0 * 16.0 * std::f64::consts::PI * 30.0, 1e-5);
    near(&m["box"]["size"][0], 44.0, 1e-5);
}

#[test]
fn points_circle_and_angle() {
    let s = Server::start("points");
    let doc = s.import(&s.fixture("sphere", "kugel.step", 0)).unwrap();
    let f = &s.entities(&doc, 0, "face")[0];
    assert_eq!(f["geometry"], "sphere");
    near(&f["radius"], 10.0, 1e-12);
    let p = |x: f64, y: f64| pick(&doc, 0, "point", 0, [x, y, 0.]);
    let r = s.ok("/api/measure/points", json!([p(6., 0.), p(0., 0.), p(0., 6.)]));
    near(&r["angle"], std::f64::consts::FRAC_PI_2, 1e-12);
    near(&r["circle"]["radius"], 18f64.sqrt(), 1e-12);
    assert!(s.ok("/api/measure/points", json!([p(0., 0.), p(1., 0.), p(2., 0.)]))["circle"].is_null());
    // Points picked on the tessellation are moved onto the exact surface.
    let on = |x: f64, y: f64| {
        let mut v = p(x, y);
        v["on"] = json!({"kind": "face", "index": 0});
        v
    };
    let r = s.ok("/api/measure/points", json!([on(9.9, 0.), on(0., 9.8), on(-9.95, 0.)]));
    near(&r["circle"]["radius"], 10.0, 1e-7);
    assert_eq!(r["exact"], true);
}

#[test]
fn bad_input_and_foreign_requests() {
    let s = Server::start("bad");
    for (name, data) in [
        ("leer.step", &b""[..]),
        ("kaputt.step", b"ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=GARBAGE(;\nENDSEC;\n"),
        ("kaputt.igs", b"nicht iges"),
        ("kaputt.brep", b"DBRep_DrawableShape\nkaputt"),
        ("kaputt.stl", b"solid x\nvertex 1 2\n"),
        ("kaputt.3mf", b"PK\x03\x04"),
    ] {
        let f = s.dir.join(name);
        std::fs::write(&f, data).unwrap();
        assert!(s.import(&f).is_err(), "{name}");
    }
    let f = s.dir.join("notiz.txt");
    std::fs::write(&f, "x").unwrap();
    assert_eq!(s.upload(&[&f])["skipped"][0], "notiz.txt");

    let status = |k: &str, v: &str| agent().get(format!("{}/api/info", s.base)).header(k, v).call().unwrap().status().as_u16();
    assert_eq!(status("accept", "*/*"), 200);
    assert_eq!(status("host", "boese.example"), 403);
    assert_eq!(status("origin", "https://boese.example"), 403);
    assert_eq!(status("sec-fetch-site", "cross-site"), 403);
    assert_eq!(s.post("/api/open", json!({"paths": ["C:/x.stl"]})).0, 403);
    let good = agent()
        .post(format!("{}/api/open", s.base))
        .header("x-werkblick-token", &s.token)
        .send_json(json!({"paths": []}))
        .unwrap();
    assert_eq!(good.status().as_u16(), 200);
    assert_ne!(s.get("/api/documents/..%2F..%2Fx/scene").0, 200);
    assert_eq!(s.post("/api/properties", json!({"nodes": [{"doc": "00", "node": 0}]})).0, 422);
}

#[test]
fn large_assembly() {
    let s = Server::start("large");
    let f = s.fixture("many", "gross.step", 500);
    let t = Instant::now();
    let doc = s.import(&f).unwrap();
    println!("import of 500 distinct parts: {:?}", t.elapsed());
    let scene = s.scene(&doc);
    assert_eq!(scene["parts"].as_array().unwrap().len(), 500);
    let t = Instant::now();
    assert_eq!(s.import(&f).unwrap(), doc);
    assert!(t.elapsed() < Duration::from_secs(2), "cache is used");
    let nodes: Vec<Value> = scene["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .filter(|n| !n.1["part"].is_null())
        .map(|n| json!({"doc": doc, "node": n.0}))
        .collect();
    let t = Instant::now();
    let m = s.ok("/api/properties", json!({"nodes": nodes}));
    println!("exact mass properties of 500 parts: {:?}", t.elapsed());
    assert_eq!((m["closed"].clone(), m["exact"].clone()), (json!(true), json!(true)));
}
