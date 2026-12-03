// Links build/libsgpu.dylib of the repository this crate lives in (SGPU_LIB_DIR overrides the folder).
// Dependents read the folder from DEP_SGPU_LIBDIR and add it as an rpath to their binaries (a library's link
// arguments do not reach the binaries that use it).
use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-env-changed=SGPU_LIB_DIR");
    let dir = std::env::var_os("SGPU_LIB_DIR").map(PathBuf::from).unwrap_or_else(|| {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../build").canonicalize().expect("build/ of the repository: run `node build.mjs` first");
        // Windows: canonicalize gives a verbatim path (\\?\C:\...), which the linker does not take
        match dir.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
            Some(plain) => PathBuf::from(plain),
            None => dir,
        }
    });
    println!("cargo:rustc-link-search=native={}", dir.display());
    println!("cargo:rustc-link-lib=dylib=sgpu");
    println!("cargo:libdir={}", dir.display());
}
