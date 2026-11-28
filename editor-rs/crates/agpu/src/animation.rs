//! Animation debug data of a running game (owner: the editor's Animation panel; runtime side: anim-core).
use crate::{Game, Result, check, sys, text};
use std::ffi::c_char;
use std::ptr;

fn take(out: *mut c_char) -> String {
    let json = text(out);
    if !out.is_null() {
        unsafe { sys::sg_free(out.cast()) };
    }
    json
}

impl Game {
    /// Says which entity a debugger watches (a hint: the runtime records every Animate anyway).
    pub fn anim_debug_watch(&mut self, entity: u32, on: bool) -> Result<()> {
        check(unsafe { sys::animation::sg_game_anim_debug_watch(self.raw, entity, on as i32) })
    }

    /// The calls of the entity's last `Animate` (`{"animated", "nodes": [...], "ik": [...], ...}`; `{"animated":
    /// false}` for an entity no Animate drives). One blocking readback, about 1 ms.
    pub fn anim_debug_json(&self, entity: u32) -> Result<String> {
        let mut out: *mut c_char = ptr::null_mut();
        check(unsafe { sys::animation::sg_game_anim_debug_json(self.raw, entity, &mut out) })?;
        Ok(take(out))
    }

    /// The entity's skeleton: `{"joints":[{"name","parent"}]}` in joint order.
    pub fn anim_debug_skeleton_json(&self, entity: u32) -> Result<String> {
        let mut out: *mut c_char = ptr::null_mut();
        check(unsafe { sys::animation::sg_game_anim_debug_skeleton_json(self.raw, entity, &mut out) })?;
        Ok(take(out))
    }

    /// The entity's bones as the GPU has them now: 8 floats per joint (position xyz, rotation xyzw, scale), world
    /// space, metres, +Y up. Works for any skinned entity. About 1 ms.
    pub fn anim_debug_bones(&self, entity: u32, max_joints: usize) -> Result<Vec<[f32; 8]>> {
        let mut out = vec![[0f32; 8]; max_joints];
        let mut count = 0u32;
        check(unsafe { sys::animation::sg_game_anim_debug_bones(self.raw, entity, out.as_mut_ptr().cast(), max_joints as u32, &mut count) })?;
        out.truncate(count as usize);
        Ok(out)
    }

    /// Asks for the entity's debug data without waiting (answer: [`Game::anim_debug_poll`]). False: an earlier
    /// request is still on the GPU.
    pub fn anim_debug_request(&mut self, entity: u32) -> Result<bool> {
        match unsafe { sys::animation::sg_game_anim_debug_request(self.raw, entity) } {
            1 => Ok(false),
            r => check(r).map(|_| true),
        }
    }

    /// The answer to [`Game::anim_debug_request`] once it has landed: the JSON and up to `max_joints` bones.
    /// `None`: not yet.
    pub fn anim_debug_poll(&mut self, entity: u32, max_joints: usize) -> Result<Option<(String, Vec<[f32; 8]>)>> {
        let mut out: *mut c_char = ptr::null_mut();
        let mut bones = vec![[0f32; 8]; max_joints];
        let mut count = 0u32;
        let r = unsafe { sys::animation::sg_game_anim_debug_poll(self.raw, entity, &mut out, if max_joints > 0 { bones.as_mut_ptr().cast() } else { ptr::null_mut() }, max_joints as u32, &mut count) };
        if r == 1 {
            return Ok(None);
        }
        check(r)?;
        bones.truncate(count as usize);
        Ok(Some((take(out), bones)))
    }

    /// How fast game time runs: 1 = the clock, 0.25 = slow motion, 0 holds time while frames go on.
    pub fn set_time_scale(&mut self, scale: f64) {
        unsafe { sys::animation::sg_game_set_time_scale(self.raw, scale) }
    }

    /// Advances a paused game by `ticks` fixed ticks.
    pub fn step_ticks(&mut self, ticks: u32) -> Result<()> {
        check(unsafe { sys::sg_game_step(self.raw, ticks) })
    }
}
