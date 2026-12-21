use std::{env, fs, path::Path};

fn main() {
    println!("cargo:rerun-if-env-changed=LOOP_DESKTOP_DEV_NODE");
    println!("cargo:rerun-if-changed=Info.plist");
    let development = env::var_os("LOOP_DESKTOP_DEV_NODE").is_some()
        && env::var("PROFILE").as_deref() == Ok("debug");
    let source = Path::new(if development {
        "../.tools/browser-scripts"
    } else {
        "../dist/browser-scripts"
    });
    let output = env::var_os("OUT_DIR").expect("Cargo output directory");
    for name in ["browser_use.js", "browser_dom_query.js"] {
        let script = source.join(name);
        println!("cargo:rerun-if-changed={}", script.display());
        fs::copy(&script, Path::new(&output).join(name)).unwrap_or_else(|error| {
            panic!("Unable to copy {}: {error}. Run pnpm desktop:build first.", script.display());
        });
    }
    tauri_build::build();
}
