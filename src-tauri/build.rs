fn main() {
    let mut attributes = tauri_build::Attributes::new();
    // Tauri gives its Windows manifest to the app only. The test program needs
    // it as well, or Windows can't load the dialogs it links to and ends it
    // before the first test, so the linker adds it to both.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        attributes = attributes
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        let manifest =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
    tauri_build::try_build(attributes).expect("Unable to prepare the desktop build");
}
