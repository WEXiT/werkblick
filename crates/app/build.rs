fn main() {
    println!("cargo:rerun-if-changed=res/werkblick.ico");
    println!("cargo:rerun-if-changed=../../web/dist");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut r = winresource::WindowsResource::new();
        r.set_icon("res/werkblick.ico").set("ProductName", "Werkblick").set("FileDescription", "Werkblick");
        r.set_language(0x0407);
        r.compile().expect("Windows-Ressourcen konnten nicht erstellt werden");
    }
}
