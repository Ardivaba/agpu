//! The window recorder (src/recorder.m): the editor window into an .mp4 (with the game's sound) or a PNG on the
//! Desktop. Built in by default: the editor composites what it draws itself (GPUI's frame through the patched
//! renderer's frame hook, the game views' presented frames), so macOS asks for no permission. ScreenCaptureKit is the
//! fallback behind the setting `record_with_screencapturekit` (it needs Screen Recording permission). Calls return at
//! once; the shell polls [`state`] each frame.
use std::ffi::{CStr, CString, c_char};
use std::path::{Path, PathBuf};

unsafe extern "C" {
    fn agpu_rec_permission() -> i32;
    fn agpu_rec_request_permission() -> i32;
    fn agpu_rec_state() -> i32;
    fn agpu_rec_frames() -> u64;
    fn agpu_rec_error() -> *const c_char;
    fn agpu_rec_info() -> *const c_char;
    fn agpu_rec_audio_frames() -> u64;
    fn agpu_rec_start(window_id: u32, path: *const c_char, fps: i32, use_sck: i32) -> i32;
    fn agpu_rec_stop();
    fn agpu_rec_set_game_layer(layer: *mut std::ffi::c_void);
    fn agpu_rec_next_is_game(on: i32);
    fn agpu_rec_screenshot(window_id: u32, path: *const c_char, use_sck: i32) -> i32;
    fn agpu_rec_frame_hook(command_buffer: *mut std::ffi::c_void, texture: *mut std::ffi::c_void, layer: *mut std::ffi::c_void);
    fn agpu_capture_layer_new() -> *mut std::ffi::c_void;
    fn agpu_rec_thumbnail(window_id: u32, path: *const c_char) -> i32;
    fn agpu_rec_thumb_state() -> i32;
    fn agpu_rec_thumb_clear();
    fn agpu_rec_shot_state() -> i32;
    fn agpu_rec_shot_clear();
}

/// Installs the recorder's hook into GPUI's Metal renderer (vendor/gpui-pre-apple): it sees every window frame. Once,
/// before the window opens; it does nothing while nothing is recorded.
pub fn install() {
    gpui_apple::metal_renderer::set_frame_hook(Some(agpu_rec_frame_hook));
}

/// A new CAMetalLayer for a game view whose presented frames the recorder can composite (recorder.m AgpuCaptureLayer).
pub fn capture_layer() -> objc2::rc::Retained<objc2::runtime::AnyObject> {
    // SAFETY: agpu_capture_layer_new returns a +1 retained CAMetalLayer subclass instance
    unsafe { objc2::rc::Retained::from_raw(agpu_capture_layer_new().cast()) }.expect("a CAMetalLayer")
}

/// The fallback: record through ScreenCaptureKit (the window as the window server composites it; needs the Screen
/// Recording permission). Off by default; `record_with_screencapturekit: true` in the editor's settings.json (per user,
/// project::data_dir) or AGPU_RECORD_SCREENCAPTUREKIT=1 turns it on, `editor.record-source` toggles it.
pub fn use_screencapturekit() -> bool {
    if let Some(v) = std::env::var_os("AGPU_RECORD_SCREENCAPTUREKIT") {
        return v == "1";
    }
    settings().get("record_with_screencapturekit").and_then(|v| v.as_bool()).unwrap_or(false)
}

fn settings_file() -> PathBuf {
    crate::project::data_dir().join("settings.json")
}

fn settings() -> serde_json::Map<String, serde_json::Value> {
    std::fs::read_to_string(settings_file()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// Switches the fallback on or off and keeps it in settings.json.
pub fn set_use_screencapturekit(on: bool) -> std::io::Result<()> {
    let mut all = settings();
    all.insert("record_with_screencapturekit".into(), serde_json::Value::Bool(on));
    let file = settings_file();
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(file, serde_json::to_string_pretty(&all).unwrap_or_default())
}

/// Whether recording may start: always for the built-in path; with the fallback, when macOS granted the permission.
pub fn ready() -> bool {
    !use_screencapturekit() || permitted()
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

/// (The ScreenCaptureKit fallback only.) Whether this process may capture the screen (System Settings > Privacy & Security > Screen & System Audio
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

/// Sample frames of sound (48 kHz) in the running or last recording.
pub fn audio_frames() -> u64 {
    unsafe { agpu_rec_audio_frames() }
}

/// The last failure ("" = none).
pub fn error() -> String {
    text(unsafe { agpu_rec_error() })
}

/// "3000x1876 @ 60 fps, built in, with sound" of the running or last recording.
pub fn info() -> String {
    text(unsafe { agpu_rec_info() })
}

pub fn start(window_id: u32, path: &Path, fps: i32) -> bool {
    let path = CString::new(path.to_string_lossy().as_bytes()).unwrap_or_default();
    unsafe { agpu_rec_start(window_id, path.as_ptr(), fps, use_screencapturekit() as i32) == 0 }
}

/// The Game view's layer: what [`start_game`] records. Main thread.
pub fn set_game_layer(layer: *mut std::ffi::c_void) {
    unsafe { agpu_rec_set_game_layer(layer) }
}

/// The game's picture alone, without the editor round it (built in: no permission, whatever the setting says).
pub fn start_game(window_id: u32, path: &Path, fps: i32) -> bool {
    let path = CString::new(path.to_string_lossy().as_bytes()).unwrap_or_default();
    // SAFETY: main thread; the flag is read by the start that follows
    unsafe {
        agpu_rec_next_is_game(1);
        let started = agpu_rec_start(window_id, path.as_ptr(), fps, 0) == 0;
        agpu_rec_next_is_game(0);
        started
    }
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
    unsafe { agpu_rec_screenshot(window_id, path.as_ptr(), use_screencapturekit() as i32) == 0 }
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

/// The project list's picture: a built-in screenshot of the window's next frame into `path` (PNG), separate from the
/// camera button's. No permission. Main thread. False: one is already being made.
pub fn thumbnail(window_id: u32, path: &Path) -> bool {
    let path = CString::new(path.to_string_lossy().as_bytes()).unwrap_or_default();
    unsafe { agpu_rec_thumbnail(window_id, path.as_ptr()) == 0 }
}

/// Waits (any thread) up to `limit` for the picture asked for by [`thumbnail`]: true when it was saved.
pub fn wait_thumbnail(limit: std::time::Duration) -> bool {
    let started = std::time::Instant::now();
    loop {
        match unsafe { agpu_rec_thumb_state() } {
            2 | -1 => {
                let saved = unsafe { agpu_rec_thumb_state() } == 2;
                unsafe { agpu_rec_thumb_clear() };
                return saved;
            }
            _ if started.elapsed() > limit => return false,
            _ => std::thread::sleep(std::time::Duration::from_millis(20)),
        }
    }
}

/// `~/Desktop/AGPU_editor_<date>_<time>.<extension>` (AGPU_RECORD_DIR overrides the folder).
pub fn output_path(extension: &str) -> PathBuf {
    named_path("editor", extension)
}

/// `~/Desktop/AGPU_<what>_<date>_<time>.<extension>`
pub fn named_path(what: &str, extension: &str) -> PathBuf {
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
    folder.join(format!("AGPU_{what}_{}.{extension}", String::from_utf8_lossy(&stamp[..n])))
}

/// The system's dialog is put up once per run at most.
static ASKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

impl crate::shell::Shell {
    /// (The ScreenCaptureKit fallback only.) Record or screenshot without Screen Recording permission: never silent. On a person's click macOS is asked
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
                "{what} needs Screen Recording permission.\nSystem Settings > Privacy & Security > Screen & System Audio Recording: switch on the app you start the editor with (A&GPU Editor, or Terminal), then restart the editor. Or switch the ScreenCaptureKit fallback off (command editor.record-source): the built-in recorder needs no permission."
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
