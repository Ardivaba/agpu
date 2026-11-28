//! Raw bindings for the subset of `include/sgpu.h` the editor spikes use: context, views, a game from a project
//! folder, update/render, input, stats and the scene JSON. Written by hand against the header (the plan's bindgen
//! step needs libclang at build time; the full header is 941 lines and bindgen is the next step when more is used).
//!
//! ABI rules of the header that matter here: every struct starts with `size` (the caller's sizeof), strings are
//! UTF-8 and nul-terminated, handles are opaque, and nothing is thread-safe: call from the thread that made the context.
#![allow(non_camel_case_types)]

use std::ffi::{c_char, c_void};

pub type sg_result = i32;
pub const SG_OK: sg_result = 0;
pub const SG_ERROR: sg_result = -1;
pub const SG_ERROR_INVALID_ARG: sg_result = -2;
pub const SG_ERROR_NO_DEVICE: sg_result = -3;
pub const SG_ERROR_COMPILE: sg_result = -4;
pub const SG_ERROR_IO: sg_result = -5;
pub const SG_ERROR_INCOMPATIBLE: sg_result = -6;

pub const SG_API_VERSION: u32 = 1;

pub const SG_CONTEXT_VALIDATION: u32 = 1 << 0;
pub const SG_CONTEXT_HEADLESS: u32 = 1 << 1;

pub const SG_GAME_EDITOR: u32 = 1 << 0;
pub const SG_GAME_PAUSED: u32 = 1 << 1;

#[repr(C)]
pub struct sg_context {
    _opaque: [u8; 0],
}
#[repr(C)]
pub struct sg_view {
    _opaque: [u8; 0],
}
#[repr(C)]
pub struct sg_game {
    _opaque: [u8; 0],
}

pub type sg_log_fn = Option<unsafe extern "C" fn(user: *mut c_void, level: i32, message: *const c_char)>;

#[repr(C)]
pub struct sg_context_desc {
    pub size: u32,
    pub flags: u32,
    pub log: sg_log_fn,
    pub log_user: *mut c_void,
    pub tool_dir: *const c_char,
    pub cache_dir: *const c_char,
}

#[repr(C)]
pub struct sg_game_desc {
    pub size: u32,
    pub flags: u32,
    pub player_slot: u32,
    pub reserved: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct sg_game_stats {
    pub size: u32,
    pub reserved: u32,
    pub frame: u64,
    pub tick: u64,
    pub time: f64,
    pub gpu_ms: f64,
    pub body_count: u32,
    pub player_count: u32,
    pub net_role: i32,
    pub net_rtt_ms: u32,
    pub sound_frames: u64,
}

unsafe extern "C" {
    pub fn sg_api_version() -> u32;
    pub fn sg_last_error() -> *const c_char;
    pub fn sg_context_create(desc: *const sg_context_desc, out: *mut *mut sg_context) -> sg_result;
    pub fn sg_context_destroy(ctx: *mut sg_context);
    pub fn sg_context_device_name(ctx: *mut sg_context) -> *const c_char;

    /// `hwnd`: the HWND on Windows, the `CAMetalLayer*` on macOS (width/height = its drawable size).
    pub fn sg_view_create_hwnd(ctx: *mut sg_context, hwnd: *mut c_void, width: u32, height: u32, out: *mut *mut sg_view) -> sg_result;
    pub fn sg_view_create_offscreen(ctx: *mut sg_context, width: u32, height: u32, out: *mut *mut sg_view) -> sg_result;
    pub fn sg_view_resize(view: *mut sg_view, width: u32, height: u32) -> sg_result;
    pub fn sg_view_set_vsync(view: *mut sg_view, vsync: i32) -> sg_result;
    pub fn sg_view_destroy(view: *mut sg_view);
    pub fn sg_view_screenshot(view: *mut sg_view, png_path: *const c_char) -> sg_result;
    pub fn sg_view_read_pixels(view: *mut sg_view, pixels: *mut c_void, bytes: usize) -> sg_result;

    pub fn sg_game_load(ctx: *mut sg_context, project_path: *const c_char, desc: *const sg_game_desc, out: *mut *mut sg_game) -> sg_result;
    pub fn sg_game_destroy(game: *mut sg_game);
    pub fn sg_game_reload(game: *mut sg_game) -> sg_result;
    pub fn sg_game_reset(game: *mut sg_game) -> sg_result;
    pub fn sg_game_diagnostics(game: *mut sg_game) -> *const c_char;
    pub fn sg_game_set_paused(game: *mut sg_game, paused: i32);
    pub fn sg_game_update(game: *mut sg_game, dt_seconds: f64) -> sg_result;
    pub fn sg_game_render(game: *mut sg_game, view: *mut sg_view) -> sg_result;
    pub fn sg_game_get_stats(game: *mut sg_game, out: *mut sg_game_stats) -> sg_result;
    pub fn sg_game_name(game: *mut sg_game) -> *const c_char;
    pub fn sg_game_get_scene_json(game: *mut sg_game, out_json: *mut *mut c_char) -> sg_result;
    pub fn sg_game_set_scene_json(game: *mut sg_game, json: *const c_char) -> sg_result;
    pub fn sg_free(p: *mut c_void);

    /// Entity id under a view pixel of the last render (0 = none).
    pub fn sg_game_pick(game: *mut sg_game, view: *mut sg_view, x: u32, y: u32, entity_id: *mut u32) -> sg_result;
    /// One component instance's [Property] field while the game runs; the value is JSON text.
    pub fn sg_game_set_component_property(game: *mut sg_game, entity_id: u32, type_name: *const c_char, ordinal: u32, field: *const c_char, json_value: *const c_char) -> sg_result;
    /// Moves an entity; any of the three may be null.
    pub fn sg_game_set_entity_transform(game: *mut sg_game, entity_id: u32, position3: *const f32, rotation4: *const f32, scale3: *const f32) -> sg_result;

    pub fn sg_input_key(game: *mut sg_game, key_code: u32, down: i32);
    pub fn sg_input_mouse_move(game: *mut sg_game, x: f32, y: f32);
    pub fn sg_input_mouse_button(game: *mut sg_game, button: i32, down: i32);
    pub fn sg_input_mouse_wheel(game: *mut sg_game, notches: f32);
    pub fn sg_input_mouse_delta(game: *mut sg_game, dx: f32, dy: f32);
    pub fn sg_input_focus_lost(game: *mut sg_game);
}
