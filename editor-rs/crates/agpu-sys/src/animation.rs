//! Animation as code: what a debugger reads (include/sgpu.h, "Animation as code: what a debugger reads"; owner of
//! the runtime side: anim-core; of this file: the editor's Animation panel).
use crate::{sg_game, sg_result};
use std::ffi::c_char;

unsafe extern "C" {
    /// A hint only (recording is always on): which entity a host watches.
    pub fn sg_game_anim_debug_watch(game: *mut sg_game, entity_id: u32, on: i32) -> sg_result;
    /// The calls of the entity's last Animate as a node list. Free with `sg_free`.
    pub fn sg_game_anim_debug_json(game: *mut sg_game, entity_id: u32, out_json: *mut *mut c_char) -> sg_result;
    /// `{"joints":[{"name","parent"}]}` in joint order. Free with `sg_free`.
    pub fn sg_game_anim_debug_skeleton_json(game: *mut sg_game, entity_id: u32, out_json: *mut *mut c_char) -> sg_result;
    /// 8 floats per joint (position xyz, rotation xyzw, scale), world space, scene units.
    pub fn sg_game_anim_debug_bones(game: *mut sg_game, entity_id: u32, out_world: *mut f32, max: u32, out_count: *mut u32) -> sg_result;
    /// How fast game time runs (1 = the clock, 0 holds time while frames go on).
    pub fn sg_game_set_time_scale(game: *mut sg_game, scale: f64);
}
