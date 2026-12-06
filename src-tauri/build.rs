fn main() {
    // Optional first-run keys for local builds (git-ignored); an empty object when absent.
    let src = "defaults.local.json";
    println!("cargo:rerun-if-changed={src}");
    let data = std::fs::read_to_string(src).map(|s| s.trim_start_matches('\u{feff}').to_string()).unwrap_or_else(|_| "{}".into());
    let out = std::env::var("OUT_DIR").unwrap();
    std::fs::write(format!("{out}/defaults.keys.json"), data).unwrap();
    tauri_build::build()
}
