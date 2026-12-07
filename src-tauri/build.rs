fn main() {
    // Optional first-run keys for local builds (git-ignored); an empty object when absent.
    let src = "defaults.local.json";
    println!("cargo:rerun-if-changed={src}");
    let data = std::fs::read_to_string(src).map(|s| s.trim_start_matches('\u{feff}').to_string()).unwrap_or_else(|_| "{}".into());
    let out = std::env::var("OUT_DIR").unwrap();
    std::fs::write(format!("{out}/defaults.keys.json"), data).unwrap();
    // The app's OAuth registrations: from oauth.local.json (git-ignored) or, in CI, environment variables.
    println!("cargo:rerun-if-changed=oauth.local.json");
    let oauth = std::fs::read_to_string("oauth.local.json").unwrap_or_default();
    for name in ["NEXUS_GITHUB_CLIENT_ID", "NEXUS_GITHUB_CLIENT_SECRET"] {
        println!("cargo:rerun-if-env-changed={name}");
        // Minimal lookup of "NAME": "value" so no extra build dependency is needed.
        let from_file = oauth.split(&format!("\"{name}\"")).nth(1).and_then(|r| r.split('"').nth(1)).map(str::trim).filter(|v| !v.is_empty());
        let value = from_file.map(String::from).or_else(|| std::env::var(name).ok()).unwrap_or_default();
        println!("cargo:rustc-env={name}={value}");
    }
    tauri_build::build()
}
