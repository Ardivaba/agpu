//! The window recorder (src/recorder.m): the whole editor window as the window server composites it, into an .mp4
//! or a PNG on the Desktop. Calls return at once; the shell polls [`state`] each frame.
use std::ffi::{CStr, CString, c_char};
use std::path::{Path, PathBuf};

unsafe extern "C" {
    fn agpu_rec_permission() -> i32;
    fn agpu_rec_request_permission() -> i32;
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

/// Whether this process may capture the screen (System Settings > Privacy & Security > Screen & System Audio
/// Recording; macOS grants it to the app that launched the editor: Terminal, or the Desktop launcher). Only looks: it
/// never puts up the system's dialog. AGPU_FAKE_NO_SCREEN_PERMISSION=1 says no (tests of the missing-permission path).
pub fn permitted() -> bool {
    if std::env::var_os("AGPU_FAKE_NO_SCREEN_PERMISSION").is_some_and(|v| v == "1") {
        return false;
    }
    unsafe { agpu_rec_permission() == 1 }
}

/// Asks macOS for the permission (its dialog; the launching app shows up in System Settings' list). Only on a
/// person's click, never in a test run. True: granted already.
pub fn request_permission() -> bool {
    if std::env::var_os("AGPU_FAKE_NO_SCREEN_PERMISSION").is_some_and(|v| v == "1") {
        return false;
    }
    unsafe { agpu_rec_request_permission() == 1 }
}

/// Where the permission is switched on.
pub const SETTINGS_URL: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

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

/// At quit: a recording that is still running is stopped and its file finished (waits up to `limit`), so quitting
/// never leaves a broken .mp4 behind. True: nothing was running or it was finished in time.
pub fn finish_before_quit(limit: std::time::Duration) -> bool {
    let started = std::time::Instant::now();
    loop {
        match state() {
            State::Idle => return true,
            State::Recording => stop(),
            State::Starting | State::Finishing => {}
        }
        if started.elapsed() > limit {
            eprintln!("agpu-editor: the recording was not finished in time: {}", error());
            return false;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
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

/// The system's dialog is put up once per run at most.
static ASKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

impl crate::shell::Shell {
    /// Record or screenshot without Screen Recording permission: never silent. On a person's click macOS is asked
    /// once (its dialog, and the launching app joins the list in System Settings); then a question over the window
    /// says what to switch on, with a button that opens that pane of System Settings.
    pub(crate) fn screen_permission_missing(&mut self, what: &str) {
        if !crate::project::scripted() && !ASKED.swap(true, std::sync::atomic::Ordering::Relaxed) && request_permission() {
            // granted at once (it can be, when the app was in the list switched off and on again)
            return;
        }
        self.log(crate::shell::EDITOR, "error", format!("{what}: no Screen Recording permission for the app that started the editor"));
        self.ask(
            format!(
                "{what} needs Screen Recording permission.\nSystem Settings > Privacy & Security > Screen & System Audio Recording: switch on the app you start the editor with (A&GPU Editor, or Terminal), then restart the editor."
            ),
            vec![("Open System Settings".into(), "editor.screen-permission-settings".into()), ("Later".into(), String::new())],
        );
    }

    /// `editor.screen-permission-settings`: the Screen Recording pane of System Settings (a test run prints it).
    pub(crate) fn open_screen_permission_settings(&mut self) {
        if crate::project::scripted() {
            println!("AGPU_OPEN {SETTINGS_URL}");
            return;
        }
        let _ = std::process::Command::new("/usr/bin/open").arg(SETTINGS_URL).spawn().and_then(|mut c| c.wait());
    }
}
