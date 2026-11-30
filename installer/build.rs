fn main() {
    let manifest = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("assets").join("app.manifest");
    println!("cargo:rerun-if-changed=assets/app.manifest");
    println!("cargo:rerun-if-changed=assets/setup.rc");
    println!("cargo:rustc-link-arg-bin=aurum-setup=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg-bin=aurum-setup=/MANIFESTINPUT:{}", manifest.display());
    embed_resource::compile_for("assets/setup.rc", ["aurum-setup"], embed_resource::NONE).manifest_optional().unwrap();
}
