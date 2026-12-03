//! A test's file drop (`drop:` script verb): macOS drives AppKit's drag session (drop_test.rs). Not built on Windows
//! yet: the drop is not delivered and the script's report says so.
use std::path::Path;

pub fn enter(_view: usize, _x: f64, _y: f64, path: &Path) -> usize {
    eprintln!("agpu-editor: drop test: not supported on Windows yet ({})", path.display());
    0
}

pub fn over(_view: usize, _info: usize) {}

pub fn end(_view: usize, _info: usize) {}
