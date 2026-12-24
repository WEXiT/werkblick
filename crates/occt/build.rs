use std::path::{Path, PathBuf};

/// Toolkits linked by the bridge. All are shared libraries (LGPL-2.1).
const TOOLKITS: &[&str] = &[
    "TKernel", "TKMath", "TKG2d", "TKG3d", "TKGeomBase", "TKGeomAlgo", "TKBRep", "TKTopAlgo",
    "TKPrim", "TKFillet", "TKBO", "TKBool", "TKShHealing", "TKMesh", "TKXSBase", "TKDE", "TKDESTEP",
    "TKDEIGES", "TKRWMesh", "TKLCAF", "TKCAF", "TKCDF", "TKXCAF",
];

fn main() {
    println!("cargo:rerun-if-env-changed=OCCT_ROOT");
    println!("cargo:rerun-if-changed=cpp/shim.cpp");
    println!("cargo:rerun-if-changed=cpp/shim.h");
    println!("cargo:rerun-if-changed=src/lib.rs");

    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let root = std::env::var("OCCT_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|_| manifest.join("../../vendor/occt"));
    let inc = first_existing(&root, &["inc", "include/opencascade", "include"]);
    let lib = first_existing(&root, &["win64/vc14/lib", "lib"]);
    let wasm = std::env::var("CARGO_CFG_TARGET_OS").is_ok_and(|os| os == "emscripten");
    if !inc.join("Standard_Version.hxx").exists() {
        panic!(
            "Open CASCADE wurde unter '{}' nicht gefunden. Bitte zuerst scripts\\setup-occt.ps1 ausfuehren \
             oder OCCT_ROOT setzen.",
            root.display()
        );
    }

    let mut build = cxx_build::bridge("src/lib.rs");
    build
        .file("cpp/shim.cpp")
        .include("cpp")
        .include(&inc)
        .std("c++17")
        .define("NOMINMAX", None)
        .define("_USE_MATH_DEFINES", None)
        .define("OCCT_NO_DEPRECATED", None);
    if build.get_compiler().is_like_msvc() {
        build.flag("/EHsc").flag("/utf-8").flag("/bigobj").flag("/O2").flag("/MP");
        build.flag("/wd4996").flag("/wd4100").flag("/wd4244").flag("/wd4505");
    }
    if wasm {
        build.flag("-fwasm-exceptions").flag("-O2").flag("-Wno-deprecated-declarations");
    }
    build.compile("werkblick_shim");
    if wasm {
        // scripts/build-browser.ps1 links the module.
        return;
    }

    println!("cargo:rustc-link-search=native={}", lib.display());
    for tk in TOOLKITS {
        println!("cargo:rustc-link-lib=dylib={tk}");
    }
    println!("cargo:root={}", root.display());
}

fn first_existing(root: &Path, candidates: &[&str]) -> PathBuf {
    candidates
        .iter()
        .map(|c| root.join(c))
        .find(|p| p.exists())
        .unwrap_or_else(|| root.join(candidates[0]))
}
