//! A thin safe wrapper over libsgpu (`include/sgpu.h`): a context, a game loaded from a project folder, a view
//! (a window surface or an offscreen image), update/render and input.
//!
//! The runtime is single-threaded: every handle belongs to the thread that made the context. The types here are
//! `!Send` and `!Sync` (they hold raw pointers and an `Rc`), which is that rule in the type system. A game and a view
//! keep their context alive, so drop order cannot go wrong.
use agpu_sys as sys;
use std::ffi::{CStr, CString, c_char, c_void};
use std::fmt;
use std::path::Path;
use std::ptr;
use std::rc::Rc;

/// An error of the runtime: the result code and the thread's `sg_last_error` text, plus the compiler diagnostics of a
/// game when loading it failed.
#[derive(Debug, Clone)]
pub struct Error {
    pub code: i32,
    pub message: String,
    pub diagnostics: String,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "sgpu error {}: {}", self.code, self.message)?;
        if !self.diagnostics.is_empty() {
            write!(f, "\n{}", self.diagnostics)?;
        }
        Ok(())
    }
}
impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

fn text(p: *const c_char) -> String {
    if p.is_null() { String::new() } else { unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned() }
}

fn check(code: sys::sg_result) -> Result<()> {
    if code == sys::SG_OK { Ok(()) } else { Err(Error { code, message: text(unsafe { sys::sg_last_error() }), diagnostics: String::new() }) }
}

fn c_path(p: &Path) -> CString {
    CString::new(p.to_string_lossy().as_bytes()).expect("a path without nul bytes")
}

/// How a context is made.
#[derive(Default, Clone)]
pub struct ContextOptions {
    /// No surface extensions: offscreen views only.
    pub headless: bool,
    pub validation: bool,
    /// The folder with glslang / dxc (`.toolchain`): without it only cached SPIR-V loads.
    pub tool_dir: Option<std::path::PathBuf>,
    pub cache_dir: Option<std::path::PathBuf>,
    /// Print the runtime's log lines (info and above) to stderr.
    pub log: bool,
}

struct ContextInner(*mut sys::sg_context);
impl Drop for ContextInner {
    fn drop(&mut self) {
        unsafe { sys::sg_context_destroy(self.0) }
    }
}

/// The device: Vulkan instance, device, queues and shared caches.
#[derive(Clone)]
pub struct Context(Rc<ContextInner>);

/// The runtime's log lines (info and above) since the last [`drain_log`], when a context was made with `log: true`.
static LOG: std::sync::Mutex<Vec<(LogLevel, String)>> = std::sync::Mutex::new(Vec::new());

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LogLevel {
    Info,
    Warn,
    Error,
}

/// Takes the runtime's log lines collected so far (a host shows them in its console).
pub fn drain_log() -> Vec<(LogLevel, String)> {
    std::mem::take(&mut *LOG.lock().unwrap())
}

unsafe extern "C" fn log_to_stderr(_user: *mut c_void, level: i32, message: *const c_char) {
    if level >= 1 {
        let line = text(message);
        eprintln!("[sgpu {}] {}", ["debug", "info", "warn", "error"][level.clamp(0, 3) as usize], line);
        let mut log = LOG.lock().unwrap();
        if log.len() < 10_000 {
            log.push((if level >= 3 { LogLevel::Error } else if level == 2 { LogLevel::Warn } else { LogLevel::Info }, line));
        }
    }
}

impl Context {
    pub fn new(options: &ContextOptions) -> Result<Context> {
        let tools = options.tool_dir.as_deref().map(c_path);
        let cache = options.cache_dir.as_deref().map(c_path);
        let desc = sys::sg_context_desc {
            size: size_of::<sys::sg_context_desc>() as u32,
            flags: if options.headless { sys::SG_CONTEXT_HEADLESS } else { 0 } | if options.validation { sys::SG_CONTEXT_VALIDATION } else { 0 },
            log: if options.log { Some(log_to_stderr) } else { None },
            log_user: ptr::null_mut(),
            tool_dir: tools.as_ref().map_or(ptr::null(), |s| s.as_ptr()),
            cache_dir: cache.as_ref().map_or(ptr::null(), |s| s.as_ptr()),
        };
        let mut raw = ptr::null_mut();
        check(unsafe { sys::sg_context_create(&desc, &mut raw) })?;
        Ok(Context(Rc::new(ContextInner(raw))))
    }

    pub fn device_name(&self) -> String {
        text(unsafe { sys::sg_context_device_name(self.0.0) })
    }

    pub fn api_version() -> u32 {
        unsafe { sys::sg_api_version() }
    }
}

/// Where frames go: a window surface or an offscreen image.
pub struct View {
    raw: *mut sys::sg_view,
    width: u32,
    height: u32,
    _context: Context,
}

impl View {
    /// A view that presents into a native surface: the `CAMetalLayer*` on macOS, the `HWND` on Windows.
    ///
    /// # Safety
    /// `surface` must be a live surface of that kind and outlive the view.
    pub unsafe fn for_surface(context: &Context, surface: *mut c_void, width: u32, height: u32) -> Result<View> {
        let mut raw = ptr::null_mut();
        check(unsafe { sys::sg_view_create_hwnd(context.0.0, surface, width, height, &mut raw) })?;
        Ok(View { raw, width, height, _context: context.clone() })
    }

    pub fn offscreen(context: &Context, width: u32, height: u32) -> Result<View> {
        let mut raw = ptr::null_mut();
        check(unsafe { sys::sg_view_create_offscreen(context.0.0, width, height, &mut raw) })?;
        Ok(View { raw, width, height, _context: context.clone() })
    }

    pub fn size(&self) -> (u32, u32) {
        (self.width, self.height)
    }

    pub fn resize(&mut self, width: u32, height: u32) -> Result<()> {
        check(unsafe { sys::sg_view_resize(self.raw, width, height) })?;
        self.width = width;
        self.height = height;
        Ok(())
    }

    /// `true`: present at the display's refresh rate (the render call waits). `false`: never wait.
    pub fn set_vsync(&mut self, vsync: bool) -> Result<()> {
        check(unsafe { sys::sg_view_set_vsync(self.raw, vsync as i32) })
    }

    /// The last frame as RGBA8, `width * height * 4` bytes, rows top to bottom. Waits for the GPU.
    pub fn read_pixels(&self, pixels: &mut [u8]) -> Result<()> {
        assert!(pixels.len() >= self.width as usize * self.height as usize * 4, "read_pixels needs width * height * 4 bytes");
        check(unsafe { sys::sg_view_read_pixels(self.raw, pixels.as_mut_ptr().cast(), pixels.len()) })
    }

    pub fn screenshot(&self, png: &Path) -> Result<()> {
        check(unsafe { sys::sg_view_screenshot(self.raw, c_path(png).as_ptr()) })
    }
}

impl Drop for View {
    fn drop(&mut self) {
        unsafe { sys::sg_view_destroy(self.raw) }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Stats {
    pub frame: u64,
    pub tick: u64,
    pub time: f64,
    /// GPU time of the newest finished frame, 0 when the device has no timestamps.
    pub gpu_ms: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MouseButton {
    Left = 0,
    Right = 1,
    Middle = 2,
}

/// One loaded project.
pub struct Game {
    raw: *mut sys::sg_game,
    _context: Context,
}

impl Game {
    /// Loads `<project>/project.json` (or the folder's scene, or a `.json` file).
    pub fn load(context: &Context, project: &Path, start_paused: bool) -> Result<Game> {
        let desc = sys::sg_game_desc { size: size_of::<sys::sg_game_desc>() as u32, flags: if start_paused { sys::SG_GAME_PAUSED } else { 0 }, player_slot: 0, reserved: 0 };
        let mut raw = ptr::null_mut();
        let code = unsafe { sys::sg_game_load(context.0.0, c_path(project).as_ptr(), &desc, &mut raw) };
        if code != sys::SG_OK {
            // the runtime still hands out a game (it renders black) so the diagnostics can be read: take them, drop it
            let mut error = check(code).unwrap_err();
            if !raw.is_null() {
                error.diagnostics = text(unsafe { sys::sg_game_diagnostics(raw) });
                unsafe { sys::sg_game_destroy(raw) };
            }
            return Err(error);
        }
        Ok(Game { raw, _context: context.clone() })
    }

    /// The project's `info.name` ("" when it has none).
    pub fn name(&self) -> String {
        text(unsafe { sys::sg_game_name(self.raw) })
    }

    /// Advances wall time: runs the fixed ticks that are due.
    pub fn update(&mut self, dt_seconds: f64) -> Result<()> {
        check(unsafe { sys::sg_game_update(self.raw, dt_seconds) })
    }

    /// Renders the frame into the view and presents it.
    pub fn render(&mut self, view: &mut View) -> Result<()> {
        check(unsafe { sys::sg_game_render(self.raw, view.raw) })
    }

    pub fn set_paused(&mut self, paused: bool) {
        unsafe { sys::sg_game_set_paused(self.raw, paused as i32) }
    }

    /// Re-reads the sources (hot reload). On an error the previous version keeps running.
    pub fn reload(&mut self) -> Result<()> {
        check(unsafe { sys::sg_game_reload(self.raw) }).map_err(|mut e| {
            e.diagnostics = text(unsafe { sys::sg_game_diagnostics(self.raw) });
            e
        })
    }

    pub fn stats(&self) -> Stats {
        let mut s = sys::sg_game_stats { size: size_of::<sys::sg_game_stats>() as u32, ..Default::default() };
        unsafe { sys::sg_game_get_stats(self.raw, &mut s) };
        Stats { frame: s.frame, tick: s.tick, time: s.time, gpu_ms: s.gpu_ms }
    }

    /// The current GPU scene as JSON (a blocking readback).
    pub fn scene_json(&self) -> Result<String> {
        let mut out: *mut c_char = ptr::null_mut();
        check(unsafe { sys::sg_game_get_scene_json(self.raw, &mut out) })?;
        let json = text(out);
        unsafe { sys::sg_free(out.cast()) };
        Ok(json)
    }

    /// Clears all state and starts the game over (frame and tick 0).
    pub fn reset(&mut self) -> Result<()> {
        check(unsafe { sys::sg_game_reset(self.raw) })
    }

    /// The id of the entity under a pixel of the view's last frame (top-left origin), if any.
    pub fn pick(&mut self, view: &View, x: u32, y: u32) -> Result<Option<u32>> {
        let mut id = 0u32;
        check(unsafe { sys::sg_game_pick(self.raw, view.raw, x, y, &mut id) })?;
        Ok((id != 0).then_some(id))
    }

    /// Sets a component's [Property] field on a running game. `json_value`: "180", "[0,0,1]", "true".
    pub fn set_component_property(&mut self, entity: u32, component: &str, field: &str, json_value: &str) -> Result<()> {
        let (c, f, v) = (CString::new(component).unwrap_or_default(), CString::new(field).unwrap_or_default(), CString::new(json_value).unwrap_or_default());
        check(unsafe { sys::sg_game_set_component_property(self.raw, entity, c.as_ptr(), 0, f.as_ptr(), v.as_ptr()) })
    }

    /// Moves an entity (meters, Y up). A dynamic physics body keeps simulating from its own state.
    pub fn set_entity_position(&mut self, entity: u32, position: [f32; 3]) -> Result<()> {
        check(unsafe { sys::sg_game_set_entity_transform(self.raw, entity, position.as_ptr(), ptr::null(), ptr::null()) })
    }

    /// A key by its JavaScript keyCode (the runtime's convention, as Shadertoy).
    pub fn key(&mut self, key_code: u32, down: bool) {
        unsafe { sys::sg_input_key(self.raw, key_code, down as i32) }
    }

    /// The pointer in view pixels, origin bottom left.
    pub fn mouse_move(&mut self, x: f32, y: f32) {
        unsafe { sys::sg_input_mouse_move(self.raw, x, y) }
    }

    pub fn mouse_button(&mut self, button: MouseButton, down: bool) {
        unsafe { sys::sg_input_mouse_button(self.raw, button as i32, down as i32) }
    }

    pub fn mouse_wheel(&mut self, notches: f32) {
        unsafe { sys::sg_input_mouse_wheel(self.raw, notches) }
    }

    pub fn mouse_delta(&mut self, dx: f32, dy: f32) {
        unsafe { sys::sg_input_mouse_delta(self.raw, dx, dy) }
    }

    /// Releases every key (the window lost the keyboard).
    pub fn focus_lost(&mut self) {
        unsafe { sys::sg_input_focus_lost(self.raw) }
    }
}

impl Drop for Game {
    fn drop(&mut self) {
        unsafe { sys::sg_game_destroy(self.raw) }
    }
}
