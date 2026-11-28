//! The window recorder (src/recorder.m): the whole editor window as the window server composites it, into an .mp4
//! or a PNG on the Desktop. Calls return at once; the shell polls [`state`] each frame.
use std::ffi::{CStr, CString, c_char};
use std::path::{Path, PathBuf};

unsafe extern "C" {
    fn agpu_rec_permission() -> i32;
    fn agpu_rec_state() -> i32;
    fn agpu_rec_frames() -> u64;
    fn agpu_rec_error() -> *const c_char;
    fn agpu_rec_info() -> *const c_char;
    fn agpu_rec_start(window_id: u32, path: *const c_char, fps: i32) -> i32;
    fn agpu_rec_stop();
    fn agpu_rec_screenshot(window_id: u32, path: *const c_char) -> i32;
    fn agpu_rec_shot_state() -> i32;
    fn agpu_rec_shot_clear();
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum State {
    Idle,
    Starting,
    Recording,
    Finishing,
}

fn text(p: *const c_char) -> String {
    if p.is_null() { String::new() } else { unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned() }
}

/// Whether this process may capture the screen (System Settings > Privacy & Security > Screen Recording).
/// Only looks: it never puts up the system's dialog.
pub fn permitted() -> bool {
    unsafe { agpu_rec_permission() == 1 }
}

pub fn state() -> State {
    match unsafe { agpu_rec_state() } {
        1 => State::Starting,
        2 => State::Recording,
        3 => State::Finishing,
        _ => State::Idle,
    }
}

pub fn frames() -> u64 {
    unsafe { agpu_rec_frames() }
}

/// The last failure ("" = none).
pub fn error() -> String {
    text(unsafe { agpu_rec_error() })
}

/// "3000x1898 @ 60 fps" of the running or last recording.
pub fn info() -> String {
    text(unsafe { agpu_rec_info() })
}

pub fn start(window_id: u32, path: &Path, fps: i32) -> bool {
    let path = CString::new(path.to_string_lossy().as_bytes()).unwrap_or_default();
    unsafe { agpu_rec_start(window_id, path.as_ptr(), fps) == 0 }
}

pub fn stop() {
    unsafe { agpu_rec_stop() }
}

pub fn screenshot(window_id: u32, path: &Path) -> bool {
    let path = CString::new(path.to_string_lossy().as_bytes()).unwrap_or_default();
    unsafe { agpu_rec_screenshot(window_id, path.as_ptr()) == 0 }
}

/// Some(true) saved, Some(false) failed, None: nothing finished since the last call.
pub fn screenshot_done() -> Option<bool> {
    let done = match unsafe { agpu_rec_shot_state() } {
        2 => Some(true),
        -1 => Some(false),
        _ => None,
    };
    if done.is_some() {
        unsafe { agpu_rec_shot_clear() };
    }
    done
}

/// `~/Desktop/AGPU_editor_<date>_<time>.<extension>` (AGPU_RECORD_DIR overrides the folder).
pub fn output_path(extension: &str) -> PathBuf {
    let mut now: libc::time_t = 0;
    let mut parts: libc::tm = unsafe { std::mem::zeroed() };
    let mut stamp = [0u8; 32];
    // SAFETY: plain libc time calls with buffers of the right size
    let n = unsafe {
        libc::time(&mut now);
        libc::localtime_r(&now, &mut parts);
        libc::strftime(stamp.as_mut_ptr().cast(), stamp.len(), c"%Y-%m-%d_%H-%M-%S".as_ptr(), &parts)
    };
    let folder = std::env::var_os("AGPU_RECORD_DIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join("Desktop"));
    folder.join(format!("AGPU_editor_{}.{extension}", String::from_utf8_lossy(&stamp[..n])))
}
