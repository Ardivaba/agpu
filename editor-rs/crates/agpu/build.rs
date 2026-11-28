// Passes libsgpu's folder on: binaries that use this crate read DEP_AGPU_LIBDIR in their build script and add the rpath.
// This crate's own examples and tests get it here.
fn main() {
    let dir = std::env::var("DEP_SGPU_LIBDIR").expect("agpu-sys sets its lib folder");
    println!("cargo:libdir={dir}");
    println!("cargo:rustc-link-arg-examples=-Wl,-rpath,{dir}");
}
