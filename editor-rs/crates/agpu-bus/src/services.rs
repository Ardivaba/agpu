//! The editor's own services, as the hub sees them, and a default implementation over a scene JSON file.

use crate::protocol::BusError;
use serde_json::{Map, Value, json};
use std::path::Path;
use std::sync::Mutex;

/// What the editor answers for `scene.*`, `selection.*` and `commands.run`. The app implements this over its real
/// documents; [`JsonScene`] is the stand-in. Methods are called on hub threads (one worker per host, never the
/// thread that reads the host's pipe), so they may take a moment but must not wait for a plugin.
///
/// The hub does the capability checks before calling, and after a successful `scene_set` / `selection_set` made by
/// a plugin it publishes `scene.changed` / `selection.changed` to subscribed plugins itself.
pub trait EditorServices: Send + Sync {
    /// `{"entities": [{"id", "name", "components": ["Spinner", ...]}]}`.
    fn scene_entities(&self) -> Result<Value, BusError>;
    /// `{"id", "name", "position": [x, y, z], "components": {"Spinner": {"Speed": 120, ...}}}`.
    fn scene_get(&self, entity: u64) -> Result<Value, BusError>;
    /// The params of `scene.set` as they came: `{entity, name?, position?, component?, field?, value?}`.
    /// One undoable step.
    fn scene_set(&self, params: &Value) -> Result<(), BusError>;
    fn selection_get(&self) -> Vec<u64>;
    fn selection_set(&self, ids: Vec<u64>);
    /// A command owned by the editor (plugin commands are routed by the hub and never arrive here).
    fn command_run(&self, id: &str) -> Result<(), BusError> {
        Err(BusError::not_found(format!("no command `{id}`")))
    }
    /// Every log line (`log.write`, host stderr, the hub's own). They also arrive as `BusEvent::Log`.
    fn log(&self, _source: &str, _level: &str, _text: &str) {}
}

struct SceneState {
    document: Value,
    undo: Vec<Value>,
    selection: Vec<u64>,
}

/// [`EditorServices`] over a scene in the runtime's JSON format (`{"entities": [{"id", "name", "position",
/// "components": [{"type", ...fields}]}]}`). Edits change an in-memory copy; the file is never written.
pub struct JsonScene {
    state: Mutex<SceneState>,
}

impl JsonScene {
    /// `<project>/scene.json`; an empty scene when the project has none.
    pub fn open(project: &Path) -> Result<JsonScene, String> {
        let path = project.join("scene.json");
        if !path.is_file() {
            return Ok(Self::from_value(json!({ "entities": [] })));
        }
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        Ok(Self::from_value(serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?))
    }

    pub fn from_value(document: Value) -> JsonScene {
        JsonScene { state: Mutex::new(SceneState { document, undo: Vec::new(), selection: Vec::new() }) }
    }

    /// The scene as it is now, edits included.
    pub fn document(&self) -> Value {
        self.state.lock().unwrap().document.clone()
    }

    /// Takes back the last `scene_set`. False when there is nothing to undo.
    pub fn undo(&self) -> bool {
        let mut state = self.state.lock().unwrap();
        match state.undo.pop() {
            Some(previous) => {
                state.document = previous;
                true
            }
            None => false,
        }
    }
}

fn entities(document: &Value) -> &[Value] {
    document.get("entities").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn components(entity: &Value) -> &[Value] {
    entity.get("components").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn component_type(component: &Value) -> &str {
    component.get("type").and_then(Value::as_str).unwrap_or("")
}

impl EditorServices for JsonScene {
    fn scene_entities(&self) -> Result<Value, BusError> {
        let state = self.state.lock().unwrap();
        let list: Vec<Value> = entities(&state.document)
            .iter()
            .map(|e| {
                let types: Vec<&str> = components(e).iter().map(component_type).collect();
                json!({ "id": e.get("id"), "name": e.get("name").and_then(Value::as_str).unwrap_or(""), "components": types })
            })
            .collect();
        Ok(json!({ "entities": list }))
    }

    fn scene_get(&self, entity: u64) -> Result<Value, BusError> {
        let state = self.state.lock().unwrap();
        let e = entities(&state.document)
            .iter()
            .find(|e| e.get("id").and_then(Value::as_u64) == Some(entity))
            .ok_or_else(|| BusError::not_found(format!("no entity {entity}")))?;
        let mut by_type = Map::new();
        for component in components(e) {
            let mut fields = component.as_object().cloned().unwrap_or_default();
            fields.remove("type");
            by_type.insert(component_type(component).to_string(), Value::Object(fields));
        }
        Ok(json!({
            "id": entity,
            "name": e.get("name").and_then(Value::as_str).unwrap_or(""),
            "position": e.get("position").cloned().unwrap_or_else(|| json!([0, 0, 0])),
            "components": by_type,
        }))
    }

    fn scene_set(&self, params: &Value) -> Result<(), BusError> {
        let id = params.get("entity").and_then(Value::as_u64).ok_or_else(|| BusError::bad_params("`entity` (an id) is required"))?;
        let mut state = self.state.lock().unwrap();
        let before = state.document.clone();
        let entity = state
            .document
            .get_mut("entities")
            .and_then(Value::as_array_mut)
            .and_then(|list| list.iter_mut().find(|e| e.get("id").and_then(Value::as_u64) == Some(id)))
            .ok_or_else(|| BusError::not_found(format!("no entity {id}")))?;
        let result = apply(entity, params);
        match result {
            Ok(()) => state.undo.push(before),
            Err(_) => state.document = before,
        }
        result
    }

    fn selection_get(&self) -> Vec<u64> {
        self.state.lock().unwrap().selection.clone()
    }

    fn selection_set(&self, ids: Vec<u64>) {
        self.state.lock().unwrap().selection = ids;
    }
}

fn apply(entity: &mut Value, params: &Value) -> Result<(), BusError> {
    let present = |key: &str| params.get(key).filter(|v| !v.is_null());
    if let Some(name) = present("name") {
        if !name.is_string() {
            return Err(BusError::bad_params("`name` must be a string"));
        }
        entity["name"] = name.clone();
    }
    if let Some(position) = present("position") {
        if !position.as_array().is_some_and(|a| a.len() == 3 && a.iter().all(Value::is_number)) {
            return Err(BusError::bad_params("`position` must be [x, y, z]"));
        }
        entity["position"] = position.clone();
    }
    if let Some(component) = present("component") {
        let (Some(component), Some(field)) = (component.as_str(), present("field").and_then(Value::as_str)) else {
            return Err(BusError::bad_params("`component` needs `field` and `value` (strings for the first two)"));
        };
        let value = params.get("value").ok_or_else(|| BusError::bad_params("`value` is required with `component`"))?;
        if field == "type" {
            return Err(BusError::bad_params("`type` is not a field"));
        }
        let target = entity
            .get_mut("components")
            .and_then(Value::as_array_mut)
            .and_then(|list| list.iter_mut().find(|c| component_type(c) == component))
            .ok_or_else(|| BusError::not_found(format!("the entity has no component `{component}`")))?;
        target[field] = value.clone();
    } else if present("field").is_some() {
        return Err(BusError::bad_params("`field` needs `component`"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene() -> JsonScene {
        JsonScene::from_value(json!({"entities": [
            {"id": 1, "name": "Ground", "position": [0, 0, 0]},
            {"id": 3, "name": "Spinner A", "position": [1, 2, 3], "components": [{"type": "Spinner", "enabled": true, "Speed": 90}]}]}))
    }

    #[test]
    fn reads() {
        let s = scene();
        assert_eq!(s.scene_entities().unwrap()["entities"][1], json!({"id": 3, "name": "Spinner A", "components": ["Spinner"]}));
        assert_eq!(s.scene_get(3).unwrap()["components"]["Spinner"], json!({"enabled": true, "Speed": 90}));
        assert_eq!(s.scene_get(9).unwrap_err().code, "not-found");
    }

    #[test]
    fn edits_and_undo() {
        let s = scene();
        s.scene_set(&json!({"entity": 3, "name": "Top", "component": "Spinner", "field": "Speed", "value": 120})).unwrap();
        let e = s.scene_get(3).unwrap();
        assert_eq!((e["name"].as_str(), e["components"]["Spinner"]["Speed"].as_i64()), (Some("Top"), Some(120)));
        assert_eq!(s.scene_set(&json!({"entity": 3, "name": "Half", "component": "Nope", "field": "x", "value": 1})).unwrap_err().code, "not-found");
        assert_eq!(s.scene_get(3).unwrap()["name"], "Top", "a failed edit changes nothing");
        assert_eq!(s.scene_set(&json!({"entity": 3, "position": [1, 2]})).unwrap_err().code, "bad-params");
        assert_eq!(s.scene_set(&json!({"entity": 8, "name": "x"})).unwrap_err().code, "not-found");
        assert!(s.undo());
        assert_eq!(s.scene_get(3).unwrap()["name"], "Spinner A");
        assert!(!s.undo());
        s.selection_set(vec![3]);
        assert_eq!(s.selection_get(), [3]);
    }
}
