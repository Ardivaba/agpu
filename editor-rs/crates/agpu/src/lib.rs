//! A thin safe wrapper over libsgpu (`include/sgpu.h`): a context, a game loaded from a project folder, a view
//! (a window surface or an offscreen image), update/render and input.
//!
//! The runtime is single-threaded: every handle belongs to the thread that made the context. The types here are
//! `!Send` and `!Sync` (they hold raw pointers and an `Rc`), which is that rule in the type system. A game and a view
//! keep their context alive, so drop order cannot go wrong.
mod acoustics;
mod animation;
pub use acoustics::{AcousticPath, AcousticsDebug};
mod components;
mod scenes;
pub use components::{components_schema_json, particles_schema_json};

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

    /// The `sg_view*`, for calls into newer parts of the C API this crate does not wrap yet (looked up at run time).
    pub fn handle(&self) -> *mut c_void {
        self.raw.cast()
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

/// An entity's transform on the GPU: meters, Y up, rotation as a quaternion x, y, z, w.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pose {
    pub position: [f32; 3],
    pub rotation: [f32; 4],
    pub scale: [f32; 3],
}

/// The camera of a finished frame: column-major matrices, world position, vertical field of view in degrees.
#[derive(Clone, Copy, Debug)]
pub struct RenderCamera {
    pub view: [f32; 16],
    pub projection: [f32; 16],
    pub position: [f32; 3],
    pub field_of_view: f32,
}

/// A text label in view pixels (top-left origin); `color` is RGBA8 with r in the low byte.
#[derive(Clone, Debug)]
pub struct ScreenLabel {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub size: f32,
    pub color: u32,
    pub centered: bool,
}

pub use sys::{sg_line as Line, sg_overlay_batch as OverlayBatch, sg_overlay_vertex as OverlayVertex};
pub const RENDER_GRID: u32 = sys::SG_RENDER_GRID;
pub const RENDER_OUTLINE: u32 = sys::SG_RENDER_OUTLINE;
pub const RENDER_LINES: u32 = sys::SG_RENDER_LINES;
pub const RENDER_GIZMOS: u32 = sys::SG_RENDER_GIZMOS;
pub const RENDER_OVERLAY: u32 = sys::SG_RENDER_OVERLAY;
pub const OVERLAY_LINES: u32 = sys::SG_OVERLAY_LINES;
pub const OVERLAY_TRIANGLES: u32 = sys::SG_OVERLAY_TRIANGLES;
pub const OVERLAY_ON_TOP: u32 = sys::SG_OVERLAY_ON_TOP;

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

    /// One frame of the simulation without drawing the scene (ticks, frame passes, the modules' frame work) through an
    /// offscreen view of any size: for a hidden Game panel while the Scene view draws the game.
    pub fn simulate(&mut self, view: &mut View) -> Result<()> {
        check(unsafe { sys::sg_game_simulate(self.raw, view.raw) })
    }

    /// The answer to [`Game::pick_view_async`] with the surface under the pixel: `Some((entity, position))` once
    /// (entity 0 = none; position in native metres, `None` where nothing was drawn), `None` while it is not there yet.
    pub fn pick_view_poll_hit(&mut self, view: &View) -> Option<(u32, Option<[f32; 3]>)> {
        let mut hit = sys::sg_pick_hit { size: size_of::<sys::sg_pick_hit>() as u32, ..Default::default() };
        (unsafe { sys::sg_game_pick_view_poll_hit(self.raw, view.raw, &mut hit) } == sys::SG_OK).then_some((hit.id, (hit.hit != 0).then_some(hit.position)))
    }

    /// Asks for one entity's component values without waiting for the GPU. False: a request is still out.
    pub fn request_component_values(&mut self, entity: u32) -> bool {
        unsafe { sys::sg_game_component_values_request(self.raw, entity) == sys::SG_OK }
    }

    /// The answer to [`Game::request_component_values`] for that entity, once: a JSON array of its component instances
    /// (`{"type","entity","index","runs","alive","enabled","started", fields...}`, no [Buffer] fields).
    pub fn poll_component_values(&mut self, entity: u32) -> Option<String> {
        let mut out: *mut std::ffi::c_char = std::ptr::null_mut();
        if unsafe { sys::sg_game_component_values_poll(self.raw, entity, &mut out) } != sys::SG_OK {
            return None;
        }
        let json = text(out);
        if !out.is_null() {
            unsafe { sys::sg_free(out.cast()) };
        }
        Some(json)
    }

    /// How loud each voice slot (Sound.Loop / PlayVoice) reaches the listener now: index k = slot k, 0 = not heard.
    /// Empty when the game has no audio.
    pub fn voice_levels(&self) -> Vec<f32> {
        let mut out = vec![0.0f32; 256];
        let n = unsafe { sys::sg_game_voice_levels(self.raw, out.as_mut_ptr(), out.len() as u32) } as usize;
        out.truncate(n.min(256));
        out
    }

    /// How loud each sound of the game's list reaches the listener now (index = sound id), the loudest of everything
    /// that plays it: one-shots and loops, flat or placed. Empty without audio.
    pub fn sound_levels(&self) -> Vec<f32> {
        let mut out = vec![0.0f32; 1024];
        let n = unsafe { sys::sg_game_sound_levels(self.raw, out.as_mut_ptr(), out.len() as u32) } as usize;
        out.truncate(n.min(1024));
        out
    }

    /// Tunes a sound of the game's list (by id) while the game runs: its volume and pitch as made, times these.
    pub fn tune_sound(&mut self, sound: u32, volume: f32, pitch: f32) {
        unsafe { sys::sg_game_sound_tune(self.raw, sound, volume, pitch) }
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

    /// Moves, turns and scales an entity (meters, Y up; rotation is a quaternion x, y, z, w); `None` leaves a part alone.
    pub fn set_entity_transform(&mut self, entity: u32, position: Option<[f32; 3]>, rotation: Option<[f32; 4]>, scale: Option<[f32; 3]>) -> Result<()> {
        let p = |v: &Option<[f32; 3]>| v.as_ref().map_or(ptr::null(), |v| v.as_ptr());
        check(unsafe { sys::sg_game_set_entity_transform(self.raw, entity, p(&position), rotation.as_ref().map_or(ptr::null(), |v| v.as_ptr()), p(&scale)) })
    }

    /// The raw handle, for the other modules of this crate.
    #[allow(dead_code)]
    pub(crate) fn raw(&self) -> *mut sys::sg_game {
        self.raw
    }

    /// The `sg_game*`, for calls into newer parts of the C API this crate does not wrap yet (looked up at run time).
    pub fn handle(&self) -> *mut c_void {
        self.raw.cast()
    }

    /// The scene from a camera of the caller's (column-major view and projection, world -> eye looking down -Z, clip y
    /// up, depth 0..1 or reverse-Z) into a view of its own. No simulation step: [`Game::render`] does that.
    pub fn render_view(&mut self, view: &mut View, view16: &[f32; 16], proj16: &[f32; 16], flags: u32) -> Result<()> {
        check(unsafe { sys::sg_game_render_view(self.raw, view.raw, view16.as_ptr(), proj16.as_ptr(), flags) })
    }

    /// Frees what [`Game::render_view`] keeps for a view; call before that view is dropped.
    pub fn release_view(&mut self, view: &mut View) {
        unsafe { sys::sg_game_release_view(self.raw, view.raw) }
    }

    /// The entity under a pixel (top-left origin) of the view's last [`Game::render_view`]. Blocking.
    pub fn pick_view(&mut self, view: &View, x: u32, y: u32) -> Result<Option<u32>> {
        let mut id = 0u32;
        check(unsafe { sys::sg_game_pick_view(self.raw, view.raw, x, y, &mut id) })?;
        Ok((id != 0).then_some(id))
    }

    /// Asks for the entity under a pixel without waiting; [`Game::pick_view_poll`] has it two renders later.
    pub fn pick_view_async(&mut self, view: &View, x: u32, y: u32) -> Result<()> {
        check(unsafe { sys::sg_game_pick_view_async(self.raw, view.raw, x, y) })
    }

    /// `None`: not there yet. `Some(None)`: nothing under the pixel.
    pub fn pick_view_poll(&mut self, view: &View) -> Option<Option<u32>> {
        let mut id = 0u32;
        (unsafe { sys::sg_game_pick_view_poll(self.raw, view.raw, &mut id) } == sys::SG_OK).then_some((id != 0).then_some(id))
    }

    /// The entities with a pixel inside the rectangle [x0, x1) x [y0, y1) of the view's last render. Blocking.
    pub fn pick_rect(&mut self, view: &View, x0: u32, y0: u32, x1: u32, y1: u32) -> Result<Vec<u32>> {
        let mut ids = vec![0u32; 4096];
        let mut count = 0u32;
        check(unsafe { sys::sg_game_pick_rect(self.raw, view.raw, x0, y0, x1, y1, ids.as_mut_ptr(), ids.len() as u32, &mut count) })?;
        ids.truncate(count as usize);
        Ok(ids)
    }

    /// Where entities are right now on the GPU (one small blocking readback). An id the scene does not have: `None`.
    pub fn entity_poses(&mut self, ids: &[u32]) -> Result<Vec<Option<Pose>>> {
        let mut out = vec![sys::sg_entity_pose { size: size_of::<sys::sg_entity_pose>() as u32, ..Default::default() }; ids.len()];
        check(unsafe { sys::sg_game_get_entity_poses(self.raw, ids.as_ptr(), ids.len() as u32, out.as_mut_ptr()) })?;
        Ok(out.iter().map(|p| (p.valid != 0).then_some(Pose { position: p.position, rotation: p.rotation, scale: p.scale })).collect())
    }

    /// The local box (min, max) of each entity's mesh in the mesh's own space; `None` for an unknown id, an entity
    /// without a mesh or a mesh not loaded yet. CPU only: never waits for the GPU.
    pub fn entity_bounds(&mut self, ids: &[u32]) -> Result<Vec<Option<([f32; 3], [f32; 3])>>> {
        let mut out = vec![sys::sg_entity_bounds { size: size_of::<sys::sg_entity_bounds>() as u32, ..Default::default() }; ids.len()];
        check(unsafe { sys::sg_game_get_entity_bounds(self.raw, ids.as_ptr(), ids.len() as u32, out.as_mut_ptr()) })?;
        Ok(out.iter().map(|b| (b.valid != 0).then_some((b.min, b.max))).collect())
    }

    /// Asks where entities are without waiting for the GPU; [`Game::poll_entity_poses`] has the answer a frame or two
    /// later. False: an earlier request is still out (it is kept; ask again later).
    pub fn request_entity_poses(&mut self, ids: &[u32]) -> bool {
        unsafe { sys::sg_game_request_entity_poses(self.raw, ids.as_ptr(), ids.len() as u32) == sys::SG_OK }
    }

    /// The answer to the last [`Game::request_entity_poses`], once: the poses in the order of its ids (`None` for an
    /// id the scene does not have), as they were when it was asked. `None` while it is not there yet.
    pub fn poll_entity_poses(&mut self, max: usize) -> Option<Vec<Option<Pose>>> {
        let mut out = vec![sys::sg_entity_pose { size: size_of::<sys::sg_entity_pose>() as u32, ..Default::default() }; max.max(1)];
        let mut count = 0u32;
        if unsafe { sys::sg_game_poll_entity_poses(self.raw, out.as_mut_ptr(), max as u32, &mut count) } != sys::SG_OK {
            return None;
        }
        out.truncate(count as usize);
        Some(out.iter().map(|p| (p.valid != 0).then_some(Pose { position: p.position, rotation: p.rotation, scale: p.scale })).collect())
    }

    /// The camera the game's own last finished frame was drawn with (the first call starts the capture).
    pub fn render_camera(&mut self) -> Option<RenderCamera> {
        let mut c = sys::sg_render_camera { size: size_of::<sys::sg_render_camera>() as u32, ..Default::default() };
        let code = unsafe { sys::sg_game_get_render_camera(self.raw, &mut c) };
        (code == sys::SG_OK && c.valid != 0).then_some(RenderCamera { view: c.view, projection: c.projection, position: c.position, field_of_view: c.field_of_view })
    }

    /// World-space lines, depth tested (the hidden part at a quarter of the alpha). Replaces the list.
    pub fn set_lines(&mut self, lines: &[sys::sg_line]) -> Result<()> {
        check(unsafe { sys::sg_game_set_lines(self.raw, lines.as_ptr(), lines.len() as u32) })
    }

    /// The editor overlay of [`Game::render_view`] with `RENDER_OVERLAY`: batches of lines (pixel width), triangles
    /// or sprites over one vertex list, drawn in order, each depth tested or on top. Replaces the overlay.
    pub fn set_overlay(&mut self, vertices: &[sys::sg_overlay_vertex], batches: &[sys::sg_overlay_batch]) -> Result<()> {
        check(unsafe { sys::sg_game_set_overlay(self.raw, vertices.as_ptr(), vertices.len() as u32, batches.as_ptr(), batches.len() as u32) })
    }

    /// Text labels of the overlay, in view pixels (top-left origin). Replaces the list.
    pub fn set_overlay_text(&mut self, labels: &[ScreenLabel]) -> Result<()> {
        let strings: Vec<CString> = labels.iter().map(|l| CString::new(l.text.as_str()).unwrap_or_default()).collect();
        let texts: Vec<sys::sg_overlay_text> = labels
            .iter()
            .zip(&strings)
            .map(|(l, s)| sys::sg_overlay_text {
                size: size_of::<sys::sg_overlay_text>() as u32,
                flags: sys::SG_OVERLAY_ON_TOP | sys::SG_TEXT_SCREEN | if l.centered { sys::SG_TEXT_ALIGN_CENTER | sys::SG_TEXT_VALIGN_CENTER } else { 0 },
                text: s.as_ptr(),
                position: [l.x, l.y, 0.0],
                offset: [0.0, 0.0],
                color: l.color,
                outline_color: 0xff00_0000,
                font_size: l.size,
                outline: 1.5,
                angle: 0.0,
                weight: 600.0,
                axis_x: [1.0, 0.0, 0.0],
                axis_y: [0.0, 1.0, 0.0],
            })
            .collect();
        check(unsafe { sys::sg_game_set_overlay_text(self.raw, texts.as_ptr(), texts.len() as u32) })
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

    /// Pointer lock: the host captured the mouse (cursor hidden, raw motion through [`Game::mouse_delta`]); iMouse
    /// becomes an endless drag, like the player's mouse look.
    pub fn set_pointer_lock(&mut self, locked: bool) {
        unsafe { sys::sg_input_set_pointer_lock(self.raw, locked as i32) }
    }

    /// True while a modal screen UI (a pause menu) is up: the host gives the pointer back so it can be clicked.
    pub fn ui_modal(&self) -> bool {
        unsafe { sys::sg_game_ui_modal(self.raw) != 0 }
    }
}

impl Drop for Game {
    fn drop(&mut self) {
        unsafe { sys::sg_game_destroy(self.raw) }
    }
}
