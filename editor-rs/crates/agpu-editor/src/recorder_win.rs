//! The window recorder on Windows: not built yet (recorder.m is Metal + AVFoundation). Same API as recorder.rs; every
//! start says so and the shell shows that as the recording's error.
use std::path::{Path, PathBuf};

const NOT_YET: &str = "the recorder is macOS-only so far (Windows: not built yet)";

pub fn install() {}

pub fn use_screencapturekit() -> bool {
    false
}

pub fn set_use_screencapturekit(_on: bool) -> std::io::Result<()> {
    Err(std::io::Error::new(std::io::ErrorKind::Unsupported, NOT_YET))
}

pub fn ready() -> bool {
    true
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum State {
    Idle,
    Starting,
    Recording,
    Finishing,
}

pub fn permitted() -> bool {
    true
}

pub fn request_permission() -> bool {
    true
}

pub const SETTINGS_URL: &str = "";

pub fn state() -> State {
    State::Idle
}

pub fn frames() -> u64 {
    0
}

pub fn audio_frames() -> u64 {
    0
}

pub fn error() -> String {
    NOT_YET.into()
}

pub fn info() -> String {
    String::new()
}

pub fn start(_window_id: u32, _path: &Path, _fps: i32) -> bool {
    false
}

pub fn set_game_layer(_layer: *mut std::ffi::c_void) {}

pub fn start_game(_window_id: u32, _path: &Path, _fps: i32) -> bool {
    false
}

pub fn stop() {}

pub fn finish_before_quit(_limit: std::time::Duration) -> bool {
    true
}

pub fn screenshot(_window_id: u32, _path: &Path) -> bool {
    false
}

pub fn screenshot_done() -> Option<bool> {
    None
}

pub fn thumbnail(_window_id: u32, _path: &Path) -> bool {
    false
}

pub fn wait_thumbnail(_limit: std::time::Duration) -> bool {
    false
}

/// `~/Desktop/AGPU_editor_<date>_<time>.<extension>` (AGPU_RECORD_DIR overrides the folder).
pub fn output_path(extension: &str) -> PathBuf {
    named_path("editor", extension)
}

/// `~/Desktop/AGPU_<what>_<date>_<time>.<extension>`
pub fn named_path(what: &str, extension: &str) -> PathBuf {
    let folder = std::env::var_os("AGPU_RECORD_DIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join("Desktop"));
    folder.join(format!("AGPU_{what}_{}.{extension}", crate::sys::local_stamp()))
}

impl crate::shell::Shell {
    pub(crate) fn screen_permission_missing(&mut self, what: &str) {
        self.log(crate::shell::EDITOR, "error", format!("{what}: {NOT_YET}"));
    }

    pub(crate) fn open_screen_permission_settings(&mut self) {}
}
