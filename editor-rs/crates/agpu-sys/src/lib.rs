//! Raw bindings for the subset of `include/sgpu.h` the editor spikes use: context, views, a game from a project
//! folder, update/render, input, stats and the scene JSON. Written by hand against the header (the plan's bindgen
//! step needs libclang at build time; the full header is 941 lines and bindgen is the next step when more is used).
//!
//! ABI rules of the header that matter here: every struct starts with `size` (the caller's sizeof), strings are
//! UTF-8 and nul-terminated, handles are opaque, and nothing is thread-safe: call from the thread that made the context.
#![allow(non_camel_case_types)]

use std::ffi::{c_char, c_void};

pub mod animation;
pub mod components;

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
    /// Pointer lock (mouse captured): iMouse becomes an endless drag driven by sg_input_mouse_delta.
    pub fn sg_input_set_pointer_lock(game: *mut sg_game, locked: i32);
    /// 1 while a modal screen UI ran within the last frames (a host releases the pointer lock then).
    pub fn sg_game_ui_modal(game: *mut sg_game) -> i32;
}

// ---------------------------------------------------------------- editor: camera, views, picking, drawing (scene view)

pub const SG_RENDER_GRID: u32 = 1 << 0;
pub const SG_RENDER_OUTLINE: u32 = 1 << 1;
pub const SG_RENDER_LINES: u32 = 1 << 2;
pub const SG_RENDER_GIZMOS: u32 = 1 << 3;
pub const SG_RENDER_HIDE_EDITOR_ONLY: u32 = 1 << 4;
pub const SG_RENDER_GAME_CAMERA: u32 = 1 << 5;
pub const SG_RENDER_OVERLAY: u32 = 1 << 6;

pub const SG_OVERLAY_LINES: u32 = 0;
pub const SG_OVERLAY_TRIANGLES: u32 = 1;
pub const SG_OVERLAY_SPRITES: u32 = 2;
pub const SG_OVERLAY_ON_TOP: u32 = 1 << 0;
pub const SG_OVERLAY_SPRITE_PIXELS: u32 = 1 << 3;

pub const SG_TEXT_SCREEN: u32 = 1 << 4;
pub const SG_TEXT_ALIGN_CENTER: u32 = 1 << 8;
pub const SG_TEXT_VALIGN_CENTER: u32 = 1 << 10;

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct sg_render_camera {
    pub size: u32,
    pub valid: u32,
    pub frame: u64,
    pub view: [f32; 16],
    pub projection: [f32; 16],
    pub position: [f32; 3],
    pub field_of_view: f32,
}

/// What is under a pixel of a view's last render (`sg_game_pick_view_poll_hit`).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct sg_pick_hit {
    pub size: u32,
    pub id: u32,
    pub hit: u32,
    pub depth: f32,
    pub position: [f32; 3],
    pub world: [f32; 3],
}

/// The local box of an entity's mesh (native metres / Y-up, the mesh's own space; a skinned mesh's bind pose).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct sg_entity_bounds {
    pub size: u32,
    pub id: u32,
    pub valid: u32,
    pub min: [f32; 3],
    pub max: [f32; 3],
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct sg_entity_pose {
    pub size: u32,
    pub id: u32,
    pub valid: u32,
    pub position: [f32; 3],
    pub rotation: [f32; 4],
    pub scale: [f32; 3],
}

/// Colours are RGBA8 sRGB, bytes r, g, b, a (0xAABBGGRR as a little-endian u32).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct sg_line {
    pub a: [f32; 3],
    pub color_a: u32,
    pub b: [f32; 3],
    pub color_b: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct sg_overlay_vertex {
    pub position: [f32; 3],
    pub color: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct sg_overlay_batch {
    pub size: u32,
    pub primitive: u32,
    pub first: u32,
    pub count: u32,
    pub flags: u32,
    pub line_width: f32,
    pub depth_bias: f32,
    pub texture: i32,
    pub sprite_size: f32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct sg_overlay_text {
    pub size: u32,
    pub flags: u32,
    pub text: *const c_char,
    pub position: [f32; 3],
    pub offset: [f32; 2],
    pub color: u32,
    pub outline_color: u32,
    pub font_size: f32,
    pub outline: f32,
    pub angle: f32,
    pub weight: f32,
    pub axis_x: [f32; 3],
    pub axis_y: [f32; 3],
}

unsafe extern "C" {
    pub fn sg_game_set_playing(game: *mut sg_game, playing: i32);
    pub fn sg_game_step(game: *mut sg_game, ticks: u32) -> sg_result;
    /// Used by `sg_game_render` only while the game is in edit mode (SG_GAME_EDITOR at load and not playing).
    pub fn sg_game_set_editor_camera(game: *mut sg_game, view16: *const f32, proj16: *const f32);
    pub fn sg_game_get_render_camera(game: *mut sg_game, camera: *mut sg_render_camera) -> sg_result;
    pub fn sg_game_get_entity_poses(game: *mut sg_game, ids: *const u32, count: u32, poses: *mut sg_entity_pose) -> sg_result;
    /// CPU only, never waits. valid = 0: unknown id, no mesh, or a mesh without geometry (yet).
    pub fn sg_game_get_entity_bounds(game: *mut sg_game, ids: *const u32, count: u32, bounds: *mut sg_entity_bounds) -> sg_result;
    pub fn sg_game_set_authoring_overlay(game: *mut sg_game, enabled: i32);
    /// Poses without waiting for the GPU: SG_OK, or 1 while an earlier request is still out (it is kept).
    pub fn sg_game_request_entity_poses(game: *mut sg_game, ids: *const u32, count: u32) -> sg_result;
    /// 1 until the answer is there, then SG_OK once with the poses in the order of the request's ids.
    pub fn sg_game_poll_entity_poses(game: *mut sg_game, poses: *mut sg_entity_pose, max: u32, count: *mut u32) -> sg_result;

    /// The scene from any camera into a view of its own, without a simulation step. flags: SG_RENDER_*.
    pub fn sg_game_render_view(game: *mut sg_game, view: *mut sg_view, view16: *const f32, proj16: *const f32, flags: u32) -> sg_result;
    pub fn sg_game_release_view(game: *mut sg_game, view: *mut sg_view);
    pub fn sg_game_pick_view(game: *mut sg_game, view: *mut sg_view, x: u32, y: u32, entity_id: *mut u32) -> sg_result;
    pub fn sg_game_pick_view_async(game: *mut sg_game, view: *mut sg_view, x: u32, y: u32) -> sg_result;
    /// SG_OK with the id once it is there, 1 before.
    pub fn sg_game_pick_view_poll(game: *mut sg_game, view: *mut sg_view, entity_id: *mut u32) -> sg_result;
    /// sg_game_pick_view_poll with the surface point under the pixel (same request, same timing; use one or the other).
    pub fn sg_game_pick_view_poll_hit(game: *mut sg_game, view: *mut sg_view, hit: *mut sg_pick_hit) -> sg_result;
    /// sg_game_render without drawing the scene: ticks, frame passes and module frame work, for a hidden Game panel.
    pub fn sg_game_simulate(game: *mut sg_game, view: *mut sg_view) -> sg_result;
    /// One entity's component values without waiting: SG_OK, or 1 while an earlier request is out (one per game).
    pub fn sg_game_component_values_request(game: *mut sg_game, entity_id: u32) -> sg_result;
    /// 1 until it landed (or nothing was asked for this entity), then SG_OK once with JSON (free with sg_free).
    pub fn sg_game_component_values_poll(game: *mut sg_game, entity_id: u32, out_json: *mut *mut std::ffi::c_char) -> sg_result;
    /// How loud each voice slot reaches the listener now (out[k] for slot k, 0 silent); returns the number of voice slots.
    pub fn sg_game_voice_levels(game: *mut sg_game, out: *mut f32, count: u32) -> u32;
    /// The same for every sound of the game's list (out[k] = sound id k); returns the list's size.
    pub fn sg_game_sound_levels(game: *mut sg_game, out: *mut f32, count: u32) -> u32;
    /// A sound of the game's list tuned while it runs: its volume and pitch as made, times these.
    pub fn sg_game_sound_tune(game: *mut sg_game, sound: u32, volume: f32, pitch: f32);
    pub fn sg_game_pick_rect(game: *mut sg_game, view: *mut sg_view, x0: u32, y0: u32, x1: u32, y1: u32, ids: *mut u32, max_ids: u32, count: *mut u32) -> sg_result;

    pub fn sg_game_set_lines(game: *mut sg_game, lines: *const sg_line, count: u32) -> sg_result;
    pub fn sg_game_set_overlay(game: *mut sg_game, vertices: *const sg_overlay_vertex, vertex_count: u32, batches: *const sg_overlay_batch, batch_count: u32) -> sg_result;
    pub fn sg_game_set_overlay_text(game: *mut sg_game, texts: *const sg_overlay_text, count: u32) -> sg_result;
}
