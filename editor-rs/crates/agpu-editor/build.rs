// The binary finds build/libsgpu.dylib of this checkout through an rpath (a packaged editor ships the library beside
// itself), and links src/recorder.m (the recorder: Metal + AVFoundation, ScreenCaptureKit as its fallback; Objective-C compiled here with clang).
// Windows: no rpath and no recorder; sgpu.dll is copied beside the exe instead.
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    let dir = std::env::var("DEP_AGPU_LIBDIR").expect("the agpu crate passes libsgpu's folder on");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        windows(Path::new(&dir));
        return;
    }
    println!("cargo:rustc-link-arg-bins=-Wl,-rpath,{dir}");

    println!("cargo:rerun-if-changed=src/recorder.m");
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let object = out.join("recorder.o");
    let library = out.join("libagpu_recorder.a");
    let run = |command: &mut Command| {
        let status = command.status().unwrap_or_else(|e| panic!("{command:?}: {e}"));
        assert!(status.success(), "{command:?} failed");
    };
    // sgpu.h (the engine's API: sg_audio_set_tap) from this checkout's include/
    let include = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../../include");
    println!("cargo:rerun-if-changed={}", include.join("sgpu.h").display());
    run(Command::new("clang").args(["-c", "-fobjc-arc", "-O2", "-Wall", "-mmacosx-version-min=14.0", "src/recorder.m", "-o"]).arg(&object).arg("-I").arg(&include));
    let _ = std::fs::remove_file(&library);
    run(Command::new("ar").arg("rcs").arg(&library).arg(&object));
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=agpu_recorder");
    for framework in ["ScreenCaptureKit", "AVFoundation", "CoreMedia", "CoreVideo", "CoreGraphics", "ImageIO", "Foundation", "Metal", "QuartzCore", "AppKit"] {
        println!("cargo:rustc-link-lib=framework={framework}");
    }
}

/// Copies sgpu.dll into the profile folder (target/<profile>/, the parent of OUT_DIR's `build` ancestor) so the exe
/// finds it.
fn windows(dir: &Path) {
    let dll = dir.join("sgpu.dll");
    println!("cargo:rerun-if-changed={}", dll.display());
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let Some(profile) = out.ancestors().find(|a| a.file_name().is_some_and(|n| n == "build")).and_then(Path::parent) else { return };
    if let Err(e) = std::fs::copy(&dll, profile.join("sgpu.dll")) {
        println!("cargo:warning=copying {} to {}: {e}", dll.display(), profile.display());
    }
}
