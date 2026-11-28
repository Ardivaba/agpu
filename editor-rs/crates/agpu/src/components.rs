//! Components and the scene document of a running game (owner: the inspector).
use crate::{Game, Result, check, sys, text};
use std::ffi::{CString, c_char};
use std::path::Path;
use std::ptr;

fn take(out: *mut c_char) -> String {
    let json = text(out);
    if !out.is_null() {
        unsafe { sys::sg_free(out.cast()) };
    }
    json
}

/// The schema of every component type in a project's `Code` folder: `{ "components": [...], "ok", "diagnostics" }`
/// (fields, kinds, defaults, attributes such as Range and Title). Call it after the project's game has loaded: GPU#
/// sources are read through their generated GLSL in the project's cache. About 30 ms the first time, under 1 ms after.
pub fn components_schema_json(code_dir: &Path) -> Result<String> {
    let dir = CString::new(code_dir.to_string_lossy().as_bytes()).unwrap_or_default();
    let mut out: *mut c_char = ptr::null_mut();
    check(unsafe { sys::components::sg_components_schema_json(dir.as_ptr(), &mut out) })?;
    Ok(take(out))
}

/// The schema of the built-in ParticleEmitter component (one schema object).
pub fn particles_schema_json() -> Result<String> {
    let mut out: *mut c_char = ptr::null_mut();
    check(unsafe { sys::components::sg_particles_schema_json(&mut out) })?;
    Ok(take(out))
}

impl Game {
    /// Replaces the scene document (the format of `scene.json`). Entities, their meshes, materials and components
    /// follow it: component instances are kept by (entity, type, ordinal) with their [State]; new ones start. Under
    /// 1 ms for a small scene. Transforms go back to the document's values.
    pub fn set_scene_json(&mut self, json: &str) -> Result<()> {
        let json = CString::new(json).unwrap_or_default();
        check(unsafe { sys::sg_game_set_scene_json(self.raw(), json.as_ptr()) })
    }

    /// Sets one [Property] of the `ordinal`-th component of a type on an entity while the game runs.
    pub fn set_component_property_at(&mut self, entity: u32, component: &str, ordinal: u32, field: &str, json_value: &str) -> Result<()> {
        let (c, f, v) = (CString::new(component).unwrap_or_default(), CString::new(field).unwrap_or_default(), CString::new(json_value).unwrap_or_default());
        check(unsafe { sys::sg_game_set_component_property(self.raw(), entity, c.as_ptr(), ordinal, f.as_ptr(), v.as_ptr()) })
    }

    /// Every component instance's current values ([Property] and [State]), in s&box units, as a JSON array of
    /// `{ "type", "entity", "enabled", "started", ...fields }` in instance order per type. A blocking GPU readback
    /// (2 to 4 ms): a few times a second at most. The runtime writes a file; `scratch` is where.
    /// One type's instances in the format of [`Game::components_json`], without [Buffer] fields: two small blocking
    /// readbacks of that type's blocks instead of every type's with their buffers (a 1000-soldier crowd dumps 69 MiB).
    pub fn component_json(&mut self, type_name: &str) -> Result<String> {
        let name = CString::new(type_name).unwrap_or_default();
        let mut out: *mut c_char = ptr::null_mut();
        check(unsafe { sys::components::sg_game_component_json(self.raw(), name.as_ptr(), &mut out) })?;
        Ok(take(out))
    }

    pub fn components_json(&mut self, scratch: &Path) -> Result<String> {
        let path = CString::new(scratch.to_string_lossy().as_bytes()).unwrap_or_default();
        check(unsafe { sys::components::sg_game_dump_components(self.raw(), path.as_ptr()) })?;
        std::fs::read_to_string(scratch).map_err(|e| crate::Error { code: sys::SG_ERROR_IO, message: format!("{}: {e}", scratch.display()), diagnostics: String::new() })
    }
}
