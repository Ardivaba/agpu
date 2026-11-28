//! The scenes of a project's game (`sgpu.scenes` in project.json): which one runs, and loading another.
//! (Its own file so it does not collide with edits of lib.rs; the declarations mirror include/sgpu.h.)
use crate::{Game, Result, check, sys, text};
use std::ffi::{CString, c_char};

unsafe extern "C" {
    fn sg_game_load_scene(game: *mut sys::sg_game, name: *const c_char) -> sys::sg_result;
    fn sg_game_scene(game: *mut sys::sg_game) -> i32;
    fn sg_game_scene_count(game: *mut sys::sg_game) -> u32;
    fn sg_game_scene_name(game: *mut sys::sg_game, index: u32) -> *const c_char;
}

impl Game {
    /// Asks for a scene by its name in `sgpu.scenes` (or its index as text): at the start of the next update the
    /// scene is replaced and the game starts over in it.
    pub fn load_scene(&mut self, name: &str) -> Result<()> {
        let name = CString::new(name).unwrap_or_default();
        check(unsafe { sg_game_load_scene(self.raw, name.as_ptr()) })
    }

    /// The loaded scene's index.
    pub fn scene_index(&self) -> i32 {
        unsafe { sg_game_scene(self.raw) }
    }

    /// The names of the project's scenes, in index order ("" for a scene without a name).
    pub fn scene_names(&self) -> Vec<String> {
        (0..unsafe { sg_game_scene_count(self.raw) }).map(|i| text(unsafe { sg_game_scene_name(self.raw, i) })).collect()
    }

    /// Replaces the running scene with a scene document (a scene file that project.json does not list).
    pub fn replace_scene_json(&mut self, json: &str) -> Result<()> {
        let json = CString::new(json).unwrap_or_default();
        check(unsafe { sys::sg_game_set_scene_json(self.raw, json.as_ptr()) })
    }
}
