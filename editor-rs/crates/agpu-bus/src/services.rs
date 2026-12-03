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

    // ---- protocol v0.1 (components and entities). The defaults answer `unknown-method`, so an application written
    // against v0 still compiles and tells plugins plainly what it lacks. Every write is one undoable step.

    /// `scene.components`: `{"entity", "components": [{"index", "type", "ordinal", "enabled", "title", "runs",
    /// "values": {property: value}}]}`, in the entity's order. `ordinal` = which instance of its type it is.
    fn scene_components(&self, _entity: u64) -> Result<Value, BusError> {
        Err(BusError::unknown_method("this editor has no scene.components"))
    }
    /// `scene.componentTypes`: `{"types": [{"type", "title", "category", "runs": "GPU"|"CPU"|"Mixed"|"?",
    /// "description", "fields": [{"name", "type", "kind": "property"|"state", "default", "min"?, "max"?, ...}]}]}`.
    fn scene_component_types(&self) -> Result<Value, BusError> {
        Err(BusError::unknown_method("this editor has no scene.componentTypes"))
    }
    /// `scene.addComponent` `{entity, type, values?, index?}` -> `{"index"}`. Several of one type are allowed.
    fn scene_add_component(&self, _params: &Value) -> Result<Value, BusError> {
        Err(BusError::unknown_method("this editor has no scene.addComponent"))
    }
    /// `scene.removeComponent` `{entity, index}` or `{entity, type, ordinal?}`.
    fn scene_remove_component(&self, _params: &Value) -> Result<(), BusError> {
        Err(BusError::unknown_method("this editor has no scene.removeComponent"))
    }
    /// `scene.setComponent` `{entity, index | type + ordinal?, field, value}` (one property, or `enabled`) or
    /// `{..., values: {field: value}}` (several at once).
    fn scene_set_component(&self, _params: &Value) -> Result<(), BusError> {
        Err(BusError::unknown_method("this editor has no scene.setComponent"))
    }
    /// `scene.moveComponent` `{entity, index, to}`: the order components show and run in.
    fn scene_move_component(&self, _params: &Value) -> Result<(), BusError> {
        Err(BusError::unknown_method("this editor has no scene.moveComponent"))
    }
    /// `scene.createEntity` `{name?, mesh?, material?, position?, rotation?, scale?, components?}` -> `{"id"}`.
    fn scene_create_entity(&self, _params: &Value) -> Result<Value, BusError> {
        Err(BusError::unknown_method("this editor has no scene.createEntity"))
    }
    /// `scene.replaceGenerated` (see [`replace_generated`]) -> `{"ids": [...]}`: one undoable step.
    fn scene_replace_generated(&self, _params: &Value) -> Result<Value, BusError> {
        Err(BusError::unknown_method("this editor has no scene.replaceGenerated"))
    }
    /// `scene.deleteEntity` `{entity}` or `{entities: [id]}`.
    fn scene_delete_entity(&self, _params: &Value) -> Result<(), BusError> {
        Err(BusError::unknown_method("this editor has no scene.deleteEntity"))
    }
    /// `scene.duplicateEntity` `{entity}` -> `{"id"}` (the copy).
    fn scene_duplicate_entity(&self, _params: &Value) -> Result<Value, BusError> {
        Err(BusError::unknown_method("this editor has no scene.duplicateEntity"))
    }

    /// `scene.save`: writes the scene file (edits only change the document in memory until then).
    /// `{"saved": bool, "path"?}`; `denied` when the project is open read-only.
    fn scene_save(&self) -> Result<Value, BusError> {
        Err(BusError::unknown_method("this editor has no scene.save"))
    }
    /// `scene.isDirty`: `{"dirty": bool, "unsavedEdits": n, "readOnly": bool}`.
    fn scene_is_dirty(&self) -> Result<Value, BusError> {
        Err(BusError::unknown_method("this editor has no scene.isDirty"))
    }

    /// `assets.list` `{type?, folder?, query?, limit?}` -> `{"assets": [{"path", "name", "type", "size", "modified",
    /// "usedBy"}], "total"}`.
    fn assets_list(&self, _params: &Value) -> Result<Value, BusError> {
        Err(BusError::new("unavailable", "this editor has no asset index"))
    }
    /// `assets.get` `{path}` -> one asset with its details; `not-found` otherwise.
    fn assets_get(&self, _params: &Value) -> Result<Value, BusError> {
        Err(BusError::new("unavailable", "this editor has no asset index"))
    }

    /// A command owned by the editor (plugin commands are routed by the hub and never arrive here).
    fn command_run(&self, id: &str) -> Result<(), BusError> {
        Err(BusError::not_found(format!("no command `{id}`")))
    }
    /// Every log line (`log.write`, host stderr, the hub's own). They also arrive as `BusEvent::Log`.
    fn log(&self, _source: &str, _level: &str, _text: &str) {}
}

struct SceneState {
    document: Value,
    /// The document as of the last `scene_save` (the stand-in never writes a file).
    saved: Value,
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
        JsonScene { state: Mutex::new(SceneState { saved: document.clone(), document, undo: Vec::new(), selection: Vec::new() }) }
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

fn find(document: &Value, id: u64) -> Result<&Value, BusError> {
    entities(document).iter().find(|e| e.get("id").and_then(Value::as_u64) == Some(id)).ok_or_else(|| BusError::not_found(format!("no entity {id}")))
}

fn entity_param(params: &Value) -> Result<u64, BusError> {
    params.get("entity").and_then(Value::as_u64).ok_or_else(|| BusError::bad_params("`entity` (an id) is required"))
}

fn components_mut(entity: &mut Value) -> &mut Vec<Value> {
    if !entity.get("components").is_some_and(Value::is_array) {
        entity["components"] = json!([]);
    }
    entity["components"].as_array_mut().unwrap()
}

/// What `scene.replaceGenerated` does to a document: everything the tool `by` made before goes, what it made now comes in.
/// `{by, entities?: [...], meshes?: [...], materials?: [...], environment?, camera?, positions?: {"<entity id>": [x, y, z]}}`.
/// A list that is left out stays as it is. Entities and table entries are marked `"generatedBy": by`; nothing without that mark is removed, a table name somebody
/// else already uses is refused, and entities get ids of their own. `environment` and `camera` replace the scene's,
/// `ensure` lists entities the scene must have, by name (a player): made once, nobody's, afterwards only moved.
/// `assign` `{"<entity id>": {mesh?, material?, component?}}` gives entities of others a mesh or a material, and a
/// component to those that have none; `positions` moves them (a player's start). Returns the new document and the new entities' ids.
pub fn replace_generated(document: &Value, params: &Value) -> Result<(Value, Vec<u64>), BusError> {
    let by = params.get("by").and_then(Value::as_str).filter(|s| !s.is_empty()).ok_or_else(|| BusError::bad_params("`by` (the tool's name) is required"))?;
    let list = |key: &str| -> Result<Vec<Value>, BusError> {
        match params.get(key) {
            None | Some(Value::Null) => Ok(Vec::new()),
            Some(Value::Array(a)) if a.iter().all(Value::is_object) => Ok(a.clone()),
            Some(_) => Err(BusError::bad_params(format!("`{key}` is a list of objects"))),
        }
    };
    let theirs = |v: &Value| v.get("generatedBy").and_then(Value::as_str) != Some(by);
    let mut doc = document.clone();
    let given = |key: &str| params.get(key).is_some_and(|v| !v.is_null());
    for table in ["meshes", "materials"].into_iter().filter(|t| given(t)) {
        let mut keep: Vec<Value> = doc.get(table).and_then(Value::as_array).into_iter().flatten().filter(|v| theirs(v)).cloned().collect();
        for mut entry in list(table)? {
            let name = entry.get("name").and_then(Value::as_str).filter(|s| !s.is_empty()).ok_or_else(|| BusError::bad_params(format!("every entry of `{table}` needs a `name`")))?.to_string();
            if keep.iter().any(|k| k.get("name").and_then(Value::as_str) == Some(&name)) {
                return Err(BusError::bad_params(format!("`{table}` already has `{name}`")));
            }
            entry["generatedBy"] = json!(by);
            keep.push(entry);
        }
        doc[table] = Value::Array(keep);
    }
    let mut keep: Vec<Value> = entities(&doc).iter().filter(|v| theirs(v) || !given("entities")).cloned().collect();
    if let Some(moves) = params.get("positions").filter(|v| !v.is_null()) {
        for (id, position) in moves.as_object().ok_or_else(|| BusError::bad_params("`positions` is {id: [x, y, z]}"))? {
            let entity = keep.iter_mut().find(|e| e.get("id").and_then(Value::as_u64).is_some_and(|n| n.to_string() == *id)).ok_or_else(|| BusError::new("not-found", format!("no entity {id}")))?;
            if !position.as_array().is_some_and(|a| a.len() == 3 && a.iter().all(Value::is_number)) {
                return Err(BusError::bad_params("a position is 3 numbers"));
            }
            entity["position"] = position.clone();
        }
    }
    if let Some(changes) = params.get("assign").filter(|v| !v.is_null()) {
        for (id, change) in changes.as_object().ok_or_else(|| BusError::bad_params("`assign` is {id: {mesh?, material?}}"))? {
            let entity = keep.iter_mut().find(|e| e.get("id").and_then(Value::as_u64).is_some_and(|n| n.to_string() == *id)).ok_or_else(|| BusError::new("not-found", format!("no entity {id}")))?;
            for key in ["mesh", "material"] {
                match change.get(key) {
                    Some(v) if v.is_string() => entity[key] = v.clone(),
                    None | Some(Value::Null) => {}
                    Some(_) => return Err(BusError::bad_params(format!("`{key}` is a name"))),
                }
            }
            if let Some(component) = change.get("component").and_then(Value::as_str) {
                // only for a thing that has none: what it has draws it already
                if components(entity).is_empty() {
                    components_mut(entity).push(json!({ "type": component }));
                }
            }
        }
    }
    let mut next = keep.iter().filter_map(|e| e.get("id").and_then(Value::as_u64)).max().unwrap_or(0) + 1;
    for wanted in list("ensure")? {
        // a thing the scene must have, and that is nobody's: by name, made once, afterwards only moved
        let name = wanted.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()).ok_or_else(|| BusError::bad_params("every entry of `ensure` needs a `name`"))?;
        match keep.iter_mut().find(|e| e.get("name").and_then(Value::as_str) == Some(name)) {
            Some(there) => {
                if let Some(position) = wanted.get("position") {
                    there["position"] = position.clone();
                }
            }
            None => {
                let mut entity = wanted.clone();
                entity["id"] = json!(next);
                next += 1;
                keep.push(entity);
            }
        }
    }
    let mut next = keep.iter().filter_map(|e| e.get("id").and_then(Value::as_u64)).max().unwrap_or(0) + 1;
    let mut made = Vec::new();
    for mut entity in list("entities")? {
        entity["id"] = json!(next);
        entity["generatedBy"] = json!(by);
        made.push(next);
        next += 1;
        keep.push(entity);
    }
    doc["entities"] = Value::Array(keep);
    for key in ["environment", "camera"] {
        if let Some(value) = params.get(key).filter(|v| v.is_object()) {
            doc[key] = value.clone();
        }
    }
    Ok((doc, made))
}

/// Which component of an entity `{index}` or `{type, ordinal?}` (v0.1 params) means: its position in the list.
pub fn component_index(entity: &Value, params: &Value) -> Result<usize, BusError> {
    let list = components(entity);
    if let Some(index) = params.get("index").and_then(Value::as_u64) {
        return if (index as usize) < list.len() { Ok(index as usize) } else { Err(BusError::not_found(format!("the entity has no component at index {index} (it has {})", list.len()))) };
    }
    let ty = params.get("type").or(params.get("component")).and_then(Value::as_str).ok_or_else(|| BusError::bad_params("`index`, or `type` (+ `ordinal`), is required"))?;
    let ordinal = params.get("ordinal").and_then(Value::as_u64).unwrap_or(0) as usize;
    list.iter().enumerate().filter(|(_, c)| component_type(c) == ty).nth(ordinal).map(|(i, _)| i).ok_or_else(|| BusError::not_found(format!("the entity has no component `{ty}` #{ordinal}")))
}

impl JsonScene {
    /// One undoable change of one entity; an error leaves the document as it was.
    fn edit<T>(&self, id: u64, change: impl FnOnce(&mut Value) -> Result<T, BusError>) -> Result<T, BusError> {
        let mut state = self.state.lock().unwrap();
        let before = state.document.clone();
        let entity = state
            .document
            .get_mut("entities")
            .and_then(Value::as_array_mut)
            .and_then(|list| list.iter_mut().find(|e| e.get("id").and_then(Value::as_u64) == Some(id)))
            .ok_or_else(|| BusError::not_found(format!("no entity {id}")))?;
        let result = change(entity);
        match result {
            Ok(_) => state.undo.push(before),
            Err(_) => state.document = before,
        }
        result
    }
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

    fn scene_components(&self, entity: u64) -> Result<Value, BusError> {
        let state = self.state.lock().unwrap();
        let e = find(&state.document, entity)?;
        let list = components(e);
        let out: Vec<Value> = list
            .iter()
            .enumerate()
            .map(|(index, c)| {
                let mut values = c.as_object().cloned().unwrap_or_default();
                values.remove("type");
                let enabled = values.remove("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
                let ty = component_type(c);
                let ordinal = list[..index].iter().filter(|o| component_type(o) == ty).count();
                json!({ "index": index, "type": ty, "ordinal": ordinal, "enabled": enabled, "title": ty, "runs": "?", "values": values })
            })
            .collect();
        Ok(json!({ "entity": entity, "components": out }))
    }

    /// Without a project's sources the types are what the scene uses, with the fields seen on them.
    fn scene_component_types(&self) -> Result<Value, BusError> {
        let state = self.state.lock().unwrap();
        let mut types: Vec<(String, Map<String, Value>)> = Vec::new();
        for c in entities(&state.document).iter().flat_map(|e| components(e)) {
            let ty = component_type(c).to_string();
            let at = types.iter().position(|(t, _)| *t == ty).unwrap_or_else(|| {
                types.push((ty.clone(), Map::new()));
                types.len() - 1
            });
            for (k, v) in c.as_object().into_iter().flatten().filter(|(k, _)| *k != "type" && *k != "enabled") {
                types[at].1.entry(k.clone()).or_insert_with(|| v.clone());
            }
        }
        let out: Vec<Value> = types
            .into_iter()
            .map(|(ty, fields)| {
                let fields: Vec<Value> = fields.into_iter().map(|(name, default)| json!({ "name": name, "type": "", "kind": "property", "default": default })).collect();
                json!({ "type": ty, "title": ty, "category": "", "runs": "?", "description": "", "fields": fields })
            })
            .collect();
        Ok(json!({ "types": out }))
    }

    fn scene_add_component(&self, params: &Value) -> Result<Value, BusError> {
        let ty = params.get("type").and_then(Value::as_str).filter(|t| !t.is_empty()).ok_or_else(|| BusError::bad_params("`type` (a component type) is required"))?.to_string();
        let mut component = match params.get("values") {
            None | Some(Value::Null) => Map::new(),
            Some(Value::Object(values)) => values.clone(),
            Some(_) => return Err(BusError::bad_params("`values` must be an object")),
        };
        component.remove("type");
        let mut with_type = Map::new();
        with_type.insert("type".into(), json!(ty));
        with_type.extend(component);
        let at = params.get("index").and_then(Value::as_u64);
        self.edit(entity_param(params)?, |entity| {
            let list = components_mut(entity);
            let index = at.map_or(list.len(), |i| (i as usize).min(list.len()));
            list.insert(index, Value::Object(with_type));
            Ok(json!({ "index": index }))
        })
    }

    fn scene_remove_component(&self, params: &Value) -> Result<(), BusError> {
        self.edit(entity_param(params)?, |entity| {
            let index = component_index(entity, params)?;
            components_mut(entity).remove(index);
            Ok(())
        })
    }

    fn scene_set_component(&self, params: &Value) -> Result<(), BusError> {
        let mut changes = match params.get("values") {
            None | Some(Value::Null) => Map::new(),
            Some(Value::Object(values)) => values.clone(),
            Some(_) => return Err(BusError::bad_params("`values` must be an object")),
        };
        if let Some(field) = params.get("field").filter(|v| !v.is_null()) {
            let field = field.as_str().ok_or_else(|| BusError::bad_params("`field` must be a string"))?;
            changes.insert(field.to_string(), params.get("value").cloned().ok_or_else(|| BusError::bad_params("`value` is required with `field`"))?);
        }
        if changes.is_empty() {
            return Err(BusError::bad_params("`field` + `value`, or `values`, is required"));
        }
        if changes.contains_key("type") {
            return Err(BusError::bad_params("`type` is not a field"));
        }
        self.edit(entity_param(params)?, |entity| {
            let index = component_index(entity, params)?;
            for (field, value) in changes {
                components_mut(entity)[index][field] = value;
            }
            Ok(())
        })
    }

    fn scene_move_component(&self, params: &Value) -> Result<(), BusError> {
        let to = params.get("to").and_then(Value::as_u64).ok_or_else(|| BusError::bad_params("`to` (a position) is required"))? as usize;
        self.edit(entity_param(params)?, |entity| {
            let index = component_index(entity, params)?;
            let list = components_mut(entity);
            let component = list.remove(index);
            list.insert(to.min(list.len()), component);
            Ok(())
        })
    }

    fn scene_create_entity(&self, params: &Value) -> Result<Value, BusError> {
        let mut state = self.state.lock().unwrap();
        let before = state.document.clone();
        let id = entities(&state.document).iter().filter_map(|e| e.get("id").and_then(Value::as_u64)).max().unwrap_or(0) + 1;
        let mut entity = Map::new();
        entity.insert("id".into(), json!(id));
        entity.insert("name".into(), json!(params.get("name").and_then(Value::as_str).unwrap_or("Empty")));
        entity.insert("position".into(), json!([0, 0, 0]));
        for (key, n) in [("position", 3), ("rotation", 4), ("scale", 3)] {
            match params.get(key) {
                None | Some(Value::Null) => {}
                Some(v) if v.as_array().is_some_and(|a| a.len() == n && a.iter().all(Value::is_number)) => {
                    entity.insert(key.into(), v.clone());
                }
                Some(_) => return Err(BusError::bad_params(format!("`{key}` must be {n} numbers"))),
            }
        }
        for key in ["mesh", "material"] {
            if let Some(v) = params.get(key).filter(|v| v.is_string()) {
                entity.insert(key.into(), v.clone());
            }
        }
        if let Some(list) = params.get("components").filter(|v| !v.is_null()) {
            if !list.as_array().is_some_and(|l| l.iter().all(|c| !component_type(c).is_empty())) {
                return Err(BusError::bad_params("`components` is a list of objects with a `type`"));
            }
            entity.insert("components".into(), list.clone());
        }
        if !state.document.get("entities").is_some_and(Value::is_array) {
            state.document["entities"] = json!([]);
        }
        state.document["entities"].as_array_mut().unwrap().push(Value::Object(entity));
        state.undo.push(before);
        Ok(json!({ "id": id }))
    }

    fn scene_replace_generated(&self, params: &Value) -> Result<Value, BusError> {
        let mut state = self.state.lock().unwrap();
        let (document, ids) = replace_generated(&state.document, params)?;
        let before = std::mem::replace(&mut state.document, document);
        state.undo.push(before);
        Ok(json!({ "ids": ids }))
    }

    fn scene_delete_entity(&self, params: &Value) -> Result<(), BusError> {
        let ids: Vec<u64> = match params.get("entities").and_then(Value::as_array) {
            Some(list) => list.iter().map(Value::as_u64).collect::<Option<_>>().ok_or_else(|| BusError::bad_params("`entities` is an array of ids"))?,
            None => vec![entity_param(params)?],
        };
        let mut state = self.state.lock().unwrap();
        for id in &ids {
            find(&state.document, *id)?;
        }
        let before = state.document.clone();
        if let Some(list) = state.document.get_mut("entities").and_then(Value::as_array_mut) {
            list.retain(|e| !e.get("id").and_then(Value::as_u64).is_some_and(|id| ids.contains(&id)));
        }
        state.selection.retain(|id| !ids.contains(id));
        state.undo.push(before);
        Ok(())
    }

    fn scene_duplicate_entity(&self, params: &Value) -> Result<Value, BusError> {
        let source = entity_param(params)?;
        let mut state = self.state.lock().unwrap();
        let mut copy = find(&state.document, source)?.clone();
        let before = state.document.clone();
        let id = entities(&state.document).iter().filter_map(|e| e.get("id").and_then(Value::as_u64)).max().unwrap_or(0) + 1;
        copy["id"] = json!(id);
        copy["name"] = json!(format!("{} (2)", copy.get("name").and_then(Value::as_str).unwrap_or("Entity")));
        let list = state.document["entities"].as_array_mut().unwrap();
        let at = list.iter().position(|e| e.get("id").and_then(Value::as_u64) == Some(source)).map_or(list.len(), |i| i + 1);
        list.insert(at, copy);
        state.undo.push(before);
        Ok(json!({ "id": id }))
    }

    fn scene_save(&self) -> Result<Value, BusError> {
        let mut state = self.state.lock().unwrap();
        let saved = state.saved != state.document;
        state.saved = state.document.clone();
        Ok(json!({ "saved": saved }))
    }

    fn scene_is_dirty(&self) -> Result<Value, BusError> {
        let state = self.state.lock().unwrap();
        Ok(json!({ "dirty": state.saved != state.document, "unsavedEdits": if state.saved != state.document { state.undo.len().max(1) } else { 0 }, "readOnly": false }))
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
    #[test]
    fn components_and_entities() {
        let s = scene();
        assert_eq!(s.scene_add_component(&json!({"entity": 3, "type": "Bouncer", "values": {"Height": 80}})).unwrap(), json!({"index": 1}));
        assert_eq!(s.scene_add_component(&json!({"entity": 3, "type": "Spinner", "index": 0})).unwrap(), json!({"index": 0}));
        let list = s.scene_components(3).unwrap();
        let types: Vec<(&str, u64)> = list["components"].as_array().unwrap().iter().map(|c| (c["type"].as_str().unwrap(), c["ordinal"].as_u64().unwrap())).collect();
        assert_eq!(types, [("Spinner", 0), ("Spinner", 1), ("Bouncer", 0)]);
        // the second Spinner is the one that was there: by index, and by type + ordinal
        s.scene_set_component(&json!({"entity": 3, "index": 1, "field": "Speed", "value": 45})).unwrap();
        s.scene_set_component(&json!({"entity": 3, "type": "Spinner", "ordinal": 1, "values": {"enabled": false}})).unwrap();
        assert_eq!(s.scene_components(3).unwrap()["components"][1], json!({"index": 1, "type": "Spinner", "ordinal": 1, "enabled": false, "title": "Spinner", "runs": "?", "values": {"Speed": 45}}));
        s.scene_move_component(&json!({"entity": 3, "index": 2, "to": 0})).unwrap();
        assert_eq!(s.scene_components(3).unwrap()["components"][0]["type"], "Bouncer");
        s.scene_remove_component(&json!({"entity": 3, "type": "Spinner"})).unwrap();
        assert_eq!(s.scene_entities().unwrap()["entities"][1]["components"], json!(["Bouncer", "Spinner"]));
        assert_eq!(s.scene_remove_component(&json!({"entity": 3, "index": 7})).unwrap_err().code, "not-found");
        assert_eq!(s.scene_set_component(&json!({"entity": 3, "type": "Nope", "field": "x", "value": 1})).unwrap_err().code, "not-found");
        assert_eq!(s.scene_add_component(&json!({"entity": 3})).unwrap_err().code, "bad-params");
        assert!(s.scene_component_types().unwrap()["types"].as_array().unwrap().iter().any(|t| t["type"] == "Bouncer"));

        let id = s.scene_create_entity(&json!({"name": "New", "position": [1, 2, 3], "components": [{"type": "Spinner"}]})).unwrap()["id"].as_u64().unwrap();
        assert_eq!(id, 4);
        let copy = s.scene_duplicate_entity(&json!({"entity": id})).unwrap()["id"].as_u64().unwrap();
        assert_eq!(s.scene_get(copy).unwrap()["name"], "New (2)");
        s.selection_set(vec![id, 1]);
        s.scene_delete_entity(&json!({"entities": [id, copy]})).unwrap();
        assert_eq!(s.scene_entities().unwrap()["entities"].as_array().unwrap().len(), 2);
        assert_eq!(s.selection_get(), [1]);
        assert_eq!(s.scene_delete_entity(&json!({"entity": 99})).unwrap_err().code, "not-found");
        assert!(s.undo());
        assert_eq!(s.scene_entities().unwrap()["entities"].as_array().unwrap().len(), 4);
        // edits are unsaved until scene.save
        assert_eq!(s.scene_is_dirty().unwrap()["dirty"], true);
        assert_eq!(s.scene_save().unwrap(), json!({"saved": true}));
        assert_eq!(s.scene_is_dirty().unwrap(), json!({"dirty": false, "unsavedEdits": 0, "readOnly": false}));
    }
}
