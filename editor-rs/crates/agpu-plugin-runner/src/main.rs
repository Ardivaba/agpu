//! The process a native plugin runs in: `agpu-plugin-runner <plugin.dylib>`.
//!
//! The editor starts it with the protocol on stdin / stdout. Those two are moved to private descriptors first and
//! stdout is pointed at stderr, so a plugin's `println!` lands in the editor's log instead of in the protocol. Then
//! the plugin's library is loaded and its `agpu_plugin_main(in, out)` runs until the editor closes the pipe.
use std::ffi::CString;

fn main() {
    let Some(path) = std::env::args().nth(1) else {
        eprintln!("usage: agpu-plugin-runner <plugin library>");
        std::process::exit(2);
    };
    // SAFETY: plain descriptor calls at start-up, before any other thread exists; the library is a plugin built
    // against the SDK, whose entry point has this signature.
    let code = unsafe {
        let from_editor = libc::dup(0);
        let to_editor = libc::dup(1);
        libc::dup2(2, 1);
        let null = libc::open(c"/dev/null".as_ptr(), libc::O_RDONLY);
        libc::dup2(null, 0);
        let c_path = CString::new(path.clone()).unwrap();
        let library = libc::dlopen(c_path.as_ptr(), libc::RTLD_NOW);
        if library.is_null() {
            eprintln!("agpu-plugin-runner: {path}: {}", std::ffi::CStr::from_ptr(libc::dlerror()).to_string_lossy());
            std::process::exit(2);
        }
        let entry = libc::dlsym(library, c"agpu_plugin_main".as_ptr());
        if entry.is_null() {
            eprintln!("agpu-plugin-runner: {path} has no agpu_plugin_main (does it end with `plugin!(Type);`?)");
            std::process::exit(2);
        }
        let entry: extern "C" fn(i32, i32) -> i32 = std::mem::transmute(entry);
        entry(from_editor, to_editor)
    };
    std::process::exit(code);
}
