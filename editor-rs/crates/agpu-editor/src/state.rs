//! What the editor knows about the open project, shared by its own panels and (through the bus) every plugin:
//! the scene document, the selection, and the edits waiting to be applied to the running game.
//!
//! The scene document is the project's `scene.json`: `sgpu.h` has no query for entities, components and fields, so
//! reads come from the document. A write changes the document and queues an edit that the UI thread applies to the
//! running game (`sg_game_set_component_property`, `sg_game_set_entity_transform`). Thread-safe: the bus answers
//! plugins from its own thread.
use serde_json::{Value, json};
use std::path::Path;
use std::sync::Mutex;

/// A change for the running game, applied on the UI thread (the runtime's handles belong to it).
#[derive(Debug, Clone)]
pub enum GameEdit {
    Field { entity: u32, component: String, field: String, json: String },
    Position { entity: u32, position: [f32; 3] },
}

#[derive(Default)]
struct Inner {
    scene: Value,
    selection: Vec<u64>,
    pending: Vec<GameEdit>,
    /// (the scene.set that undoes a step, as its params)
    undo: Vec<Value>,
    scene_revision: u64,
    selection_revision: u64,
    /// Editor commands asked for from another thread (a plugin's commands.run), run on the UI thread.
    commands: Vec<String>,
}

#[derive(Default)]
pub struct EditorState(Mutex<Inner>);

fn entity_mut(scene: &mut Value, id: u64) -> Option<&mut Value> {
    scene.get_mut("entities")?.as_array_mut()?.iter_mut().find(|e| e.get("id").and_then(Value::as_u64) == Some(id))
}

impl EditorState {
    pub fn load(project: &Path) -> EditorState {
        let scene = std::fs::read_to_string(project.join("scene.json")).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or(json!({ "entities": [] }));
        EditorState(Mutex::new(Inner { scene, ..Default::default() }))
    }

    /// `scene.entities`: `{entities: [{id, name, components: ["Spinner", ...]}]}`
    pub fn entities(&self) -> Value {
        let inner = self.0.lock().unwrap();
        let list: Vec<Value> = inner
            .scene
            .get("entities")
            .and_then(Value::as_array)
            .map(|entities| {
                entities
                    .iter()
                    .map(|e| {
                        let components: Vec<&str> = e.get("components").and_then(Value::as_array).map(|c| c.iter().filter_map(|c| c.get("type").and_then(Value::as_str)).collect()).unwrap_or_default();
                        json!({ "id": e.get("id").cloned().unwrap_or(Value::Null), "name": e.get("name").and_then(Value::as_str).unwrap_or("(unnamed)"), "components": components })
                    })
                    .collect()
            })
            .unwrap_or_default();
        json!({ "entities": list })
    }

    /// `scene.get`: `{id, name, position, components: {Type: {field: value}}}`
    pub fn entity(&self, id: u64) -> Option<Value> {
        let inner = self.0.lock().unwrap();
        let e = inner.scene.get("entities")?.as_array()?.iter().find(|e| e.get("id").and_then(Value::as_u64) == Some(id))?;
        let mut components = serde_json::Map::new();
        for c in e.get("components").and_then(Value::as_array).into_iter().flatten() {
            let Some(name) = c.get("type").and_then(Value::as_str) else { continue };
            let fields: serde_json::Map<String, Value> = c.as_object().map(|o| o.iter().filter(|(k, _)| *k != "type" && *k != "enabled").map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
            components.insert(name.to_string(), Value::Object(fields));
        }
        Some(json!({ "id": id, "name": e.get("name").and_then(Value::as_str).unwrap_or("(unnamed)"), "position": e.get("position").cloned().unwrap_or(json!([0, 0, 0])), "components": components }))
    }

    /// `scene.set` with its params (`{entity, name?, position?, component?, field?, value?}`): one undoable step.
    pub fn set(&self, params: &Value) -> Result<(), String> {
        self.apply(params, true)
    }

    fn apply(&self, params: &Value, record_undo: bool) -> Result<(), String> {
        let id = params.get("entity").and_then(Value::as_u64).ok_or("scene.set needs an entity id")?;
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        let entity = entity_mut(&mut inner.scene, id).ok_or(format!("no entity {id}"))?;
        let mut undo = json!({ "entity": id });
        if let Some(name) = params.get("name").and_then(Value::as_str) {
            undo["name"] = entity.get("name").cloned().unwrap_or(Value::Null);
            entity["name"] = json!(name);
        }
        if let Some(position) = params.get("position").and_then(Value::as_array) {
            let p: Vec<f32> = position.iter().filter_map(Value::as_f64).map(|v| v as f32).collect();
            if p.len() != 3 {
                return Err("position is [x, y, z]".into());
            }
            undo["position"] = entity.get("position").cloned().unwrap_or(json!([0, 0, 0]));
            entity["position"] = json!(position);
            inner.pending.push(GameEdit::Position { entity: id as u32, position: [p[0], p[1], p[2]] });
        }
        if let (Some(component), Some(field), Some(value)) = (params.get("component").and_then(Value::as_str), params.get("field").and_then(Value::as_str), params.get("value")) {
            let slot = entity
                .get_mut("components")
                .and_then(Value::as_array_mut)
                .and_then(|list| list.iter_mut().find(|c| c.get("type").and_then(Value::as_str) == Some(component)))
                .ok_or(format!("entity {id} has no {component}"))?;
            undo["component"] = json!(component);
            undo["field"] = json!(field);
            undo["value"] = slot.get(field).cloned().unwrap_or(Value::Null);
            slot[field] = value.clone();
            inner.pending.push(GameEdit::Field { entity: id as u32, component: component.to_string(), field: field.to_string(), json: value.to_string() });
        }
        if record_undo {
            inner.undo.push(undo);
        }
        inner.scene_revision += 1;
        Ok(())
    }

    /// Takes back the last `scene.set`. False when there is nothing to undo.
    pub fn undo(&self) -> bool {
        let step = self.0.lock().unwrap().undo.pop();
        step.is_some_and(|step| self.apply(&step, false).is_ok())
    }

    pub fn selection(&self) -> Vec<u64> {
        self.0.lock().unwrap().selection.clone()
    }

    pub fn select(&self, ids: Vec<u64>) {
        let mut inner = self.0.lock().unwrap();
        if inner.selection != ids {
            inner.selection = ids;
            inner.selection_revision += 1;
        }
    }

    /// (scene revision, selection revision): they go up with every change, whoever made it.
    pub fn revisions(&self) -> (u64, u64) {
        let inner = self.0.lock().unwrap();
        (inner.scene_revision, inner.selection_revision)
    }

    pub fn queue_command(&self, id: &str) {
        self.0.lock().unwrap().commands.push(id.to_string());
    }

    pub fn take_commands(&self) -> Vec<String> {
        std::mem::take(&mut self.0.lock().unwrap().commands)
    }

    pub fn take_game_edits(&self) -> Vec<GameEdit> {
        std::mem::take(&mut self.0.lock().unwrap().pending)
    }
}
