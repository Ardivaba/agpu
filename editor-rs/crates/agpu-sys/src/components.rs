//! Bindings for the component and scene-document calls of `include/sgpu.h` (owner: the inspector).
use crate::{sg_game, sg_result};
use std::ffi::c_char;

unsafe extern "C" {
    /// Every component file under a folder: `{ "components": [schema...], "ok", "diagnostics" }`. Free with `sg_free`.
    /// GPU# (.gs) sources need their generated GLSL in the project's cache: call it after the game has loaded.
    pub fn sg_components_schema_json(dir: *const c_char, out_json: *mut *mut c_char) -> sg_result;
    /// The built-in ParticleEmitter component's schema. Free with `sg_free`.
    pub fn sg_particles_schema_json(out_json: *mut *mut c_char) -> sg_result;
    /// Every component instance's values as JSON, written to a file (a blocking GPU readback, 2 to 4 ms).
    pub fn sg_game_dump_components(game: *mut sg_game, path: *const c_char) -> sg_result;
    /// One component type's instances as JSON (no [Buffer] fields): two small blocking readbacks. Free with `sg_free`.
    pub fn sg_game_component_json(game: *mut sg_game, type_name: *const c_char, out_json: *mut *mut c_char) -> sg_result;
    /// A [Property] or [State] value before the first frame.
    pub fn sg_game_initialize_component_value(game: *mut sg_game, entity_id: u32, type_name: *const c_char, ordinal: u32, field: *const c_char, json_value: *const c_char) -> sg_result;
    /// Components of an entity made with `sg_scene_set_entities`. A scene-file entity ignores it (the runtime reads
    /// its components from the scene document): use `sg_game_set_scene_json` for those.
    pub fn sg_game_set_entity_components(game: *mut sg_game, entity_id: u32, components_json: *const c_char) -> sg_result;
}
