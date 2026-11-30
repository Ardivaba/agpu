//! What the editor knows about the open project, shared by its own panels and (through the bus) every plugin:
//! the scene document, the selection, the undo and redo stacks, and the edits waiting to be applied to the running
//! game.
//!
//! The scene document is one of the project's scene files. Every edit goes through [`EditorState`]: it changes the
//! document in memory, records one undo step and queues what the running game needs ([`GameEdit`], applied by the UI
//! thread: the runtime's handles belong to it). Thread-safe: the bus answers plugins from its own threads.
//!
//! Saving is explicit ([`EditorState::save_now`]: Cmd+S, the Save button, `scene.save`): an edit never reaches the
//! scene file by itself. The file is rewritten in its own layout with only the edited values changed
//! (`json_keep`). The document knows whether it differs from the file (the undo stack remembers where the last save
//! was, so undoing back to it is clean again). Unsaved edits are mirrored, a second after the last one, into a
//! recovery file under the project's `.sgpu/recovery/`, offered on the next open after a crash and removed by a
//! save or a discard. Read-only ([`EditorState::set_read_only`]): no file of the project is ever written.
//!
//! Undo: a step is a list of entities with their value before and after (absent = the entity did not exist), so one
//! mechanism covers transforms, properties, components added / removed / reordered, and entities created / deleted /
//! renamed / duplicated. Undo and redo apply a step backwards or forwards and queue the same live edits a fresh edit
//! would. Edits of the same thing within [`COALESCE`] of each other (a scrubbed number, a dragged slider) are one step.
use crate::schema::Schema;
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Edits of the same field that follow each other faster than this are one undo step.
const COALESCE: Duration = Duration::from_millis(600);
/// The recovery file follows unsaved edits this long after the last one.
const RECOVER_AFTER: Duration = Duration::from_millis(1000);

/// A change for the running game, applied on the UI thread.
#[derive(Debug, Clone, PartialEq)]
pub enum GameEdit {
    /// `sg_game_set_component_property`: the `ordinal`-th component of that type on the entity.
    Field { entity: u32, component: String, ordinal: u32, field: String, json: String },
    /// `sg_game_set_entity_transform`; `None` leaves a part alone.
    Transform { entity: u32, position: Option<[f32; 3]>, rotation: Option<[f32; 4]>, scale: Option<[f32; 3]> },
    /// The whole document through `sg_game_set_scene_json` (entities or components added / removed / reordered, a
    /// mesh or material changed): take it with [`EditorState::document_text`].
    Scene,
}

/// One entity's transform edit: the parts that are `Some` change.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TransformEdit {
    pub entity: u64,
    pub position: Option<[f32; 3]>,
    pub rotation: Option<[f32; 4]>,
    pub scale: Option<[f32; 3]>,
}

/// Why an edit was refused; `code` is one of the bus protocol's error codes.
#[derive(Debug, Clone)]
pub struct EditError {
    pub code: &'static str,
    pub message: String,
}

impl std::fmt::Display for EditError {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

pub type Edit<T> = Result<T, EditError>;

fn bad<T>(message: impl Into<String>) -> Edit<T> {
    Err(EditError { code: "bad-params", message: message.into() })
}

fn missing<T>(message: impl Into<String>) -> Edit<T> {
    Err(EditError { code: "not-found", message: message.into() })
}

/// One entity in an undo step. `index`: where it sits in the entity list when it is created or was when deleted.
#[derive(Debug, Clone)]
struct Change {
    id: u64,
    before: Option<Value>,
    after: Option<Value>,
    index: usize,
}

#[derive(Debug, Clone)]
struct Step {
    /// Its own number: the document remembers which step was on top when it was last saved.
    id: u64,
    label: String,
    /// Steps with the same non-empty key that follow each other quickly are merged.
    key: String,
    at: Instant,
    changes: Vec<Change>,
    /// The scene's `meshes` / `materials` lists before and after, when the step changed them.
    tables: Option<(Value, Value)>,
    selection: Option<(Vec<u64>, Vec<u64>)>,
    /// The whole document before and after, for a step that swapped it.
    document: Option<Box<(Value, Value)>>,
}

struct Inner {
    scene: Value,
    path: Option<PathBuf>,
    selection: Vec<u64>,
    pending: Vec<GameEdit>,
    undo: Vec<Step>,
    redo: Vec<Step>,
    scene_revision: u64,
    selection_revision: u64,
    /// Editor commands asked for from another thread (a plugin's commands.run), run on the UI thread.
    commands: Vec<String>,
    schema: Arc<Schema>,
    /// A transform preview in progress (a gizmo drag): the entities' values before it.
    gesture: Option<Vec<(u64, Value)>>,
    /// The file's text as it was read or last written: a save patches it (`json_keep`).
    source_text: Option<String>,
    /// The id of the step on top of the undo stack when the document was last equal to the file (0: none).
    saved_step: u64,
    next_step: u64,
    /// Edits since the recovery file was last written, and when the last one was.
    recovery_due: Option<Instant>,
    recovery_written: bool,
    /// Unsaved edits of an earlier session found at load: (seconds since 1970 when they were written, the document).
    recovery_found: Option<(u64, Value)>,
    read_only: bool,
    saves: u32,
    /// Copied component values: (type, the component object).
    clipboard: Option<Value>,
    /// Who answers `assets.list` / `assets.get` for plugins (the asset browser), when there is one.
    assets: Option<AssetSource>,
}

/// The asset browser's side of the bus: (`"list"` or `"get"`, the params) -> the result or (error code, message).
pub type AssetSource = Arc<dyn Fn(&str, &Value) -> Result<Value, (&'static str, String)> + Send + Sync>;

pub struct EditorState(Mutex<Inner>);

impl Default for EditorState {
    fn default() -> Self {
        EditorState::from_value(json!({ "entities": [] }), None)
    }
}

// ---------------------------------------------------------------------------------------------- document helpers

fn entity_list(scene: &Value) -> &[Value] {
    scene.get("entities").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn entity_list_mut(scene: &mut Value) -> &mut Vec<Value> {
    if !scene.get("entities").is_some_and(Value::is_array) {
        scene["entities"] = json!([]);
    }
    scene["entities"].as_array_mut().unwrap()
}

fn id_of(entity: &Value) -> Option<u64> {
    entity.get("id").and_then(Value::as_u64)
}

fn find(scene: &Value, id: u64) -> Option<&Value> {
    entity_list(scene).iter().find(|e| id_of(e) == Some(id))
}

pub fn components_of(entity: &Value) -> &[Value] {
    entity.get("components").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn components_mut(entity: &mut Value) -> &mut Vec<Value> {
    if !entity.get("components").is_some_and(Value::is_array) {
        entity["components"] = json!([]);
    }
    entity["components"].as_array_mut().unwrap()
}

pub fn type_of(component: &Value) -> &str {
    component.get("type").and_then(Value::as_str).unwrap_or("")
}

/// Which instance of its type the component at `index` is on its entity (0 = the first).
pub fn ordinal_of(entity: &Value, index: usize) -> u32 {
    let list = components_of(entity);
    let ty = list.get(index).map(type_of).unwrap_or("");
    list[..index.min(list.len())].iter().filter(|c| type_of(c) == ty).count() as u32
}

/// The position in the entity's list of the `ordinal`-th component of a type.
pub fn slot_index(entity: &Value, ty: &str, ordinal: u32) -> Option<usize> {
    components_of(entity).iter().enumerate().filter(|(_, c)| type_of(c) == ty).nth(ordinal as usize).map(|(i, _)| i)
}

fn floats<const N: usize>(value: Option<&Value>, default: [f32; N]) -> [f32; N] {
    let mut out = default;
    if let Some(list) = value.and_then(Value::as_array) {
        for (slot, v) in out.iter_mut().zip(list) {
            *slot = v.as_f64().unwrap_or(*slot as f64) as f32;
        }
    }
    out
}

/// A number as a person would write it in the scene file: 3, not 3.0.
fn whole(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 1e15 { json!(n as i64) } else { json!(n) }
}

/// f32 values as the document writes them: no float noise (1.2, not 1.2000000476837158).
fn tidy(values: &[f32]) -> Value {
    // the shortest decimal that is this f32: -23.6079, not -23.607901
    Value::Array(values.iter().map(|v| whole(format!("{v}").parse::<f64>().unwrap_or(*v as f64))).collect())
}

fn transform_of(entity: &Value) -> ([f32; 3], [f32; 4], [f32; 3]) {
    (floats(entity.get("position"), [0.0; 3]), floats(entity.get("rotation"), [0.0, 0.0, 0.0, 1.0]), floats(entity.get("scale"), [1.0; 3]))
}

/// What the running game needs to follow one entity going from `from` to `to`.
fn live_edits(from: Option<&Value>, to: Option<&Value>, out: &mut Vec<GameEdit>) {
    let (Some(from), Some(to)) = (from, to) else {
        out.push(GameEdit::Scene);
        return;
    };
    let Some(id) = id_of(to) else { return };
    let (a, b) = (from.as_object(), to.as_object());
    let keys = a.into_iter().flatten().chain(b.into_iter().flatten()).map(|(k, _)| k.as_str());
    for key in keys {
        // the name is the editor's own; transforms and components have calls of their own below
        if matches!(key, "name" | "position" | "rotation" | "scale" | "components") {
            continue;
        }
        if from.get(key) != to.get(key) {
            out.push(GameEdit::Scene);
            return;
        }
    }
    if ["position", "rotation", "scale"].iter().any(|k| from.get(*k) != to.get(*k)) {
        let (position, rotation, scale) = transform_of(to);
        out.push(GameEdit::Transform { entity: id as u32, position: Some(position), rotation: Some(rotation), scale: Some(scale) });
    }
    let (before, after) = (components_of(from), components_of(to));
    if before == after {
        return;
    }
    // the same components in the same order, with no value taken away: property by property
    let same_shape = before.len() == after.len()
        && before.iter().zip(after).all(|(b, a)| type_of(b) == type_of(a) && b.get("enabled") == a.get("enabled") && b.as_object().is_some_and(|b| b.keys().all(|k| a.get(k).is_some())));
    if !same_shape {
        out.push(GameEdit::Scene);
        return;
    }
    for (index, (b, a)) in before.iter().zip(after).enumerate() {
        for (field, value) in a.as_object().into_iter().flatten() {
            if field != "type" && b.get(field) != Some(value) {
                out.push(GameEdit::Field { entity: id as u32, component: type_of(a).to_string(), ordinal: ordinal_of(to, index), field: field.clone(), json: value.to_string() });
            }
        }
    }
}

impl Inner {
    fn touch(&mut self) {
        self.scene_revision += 1;
        self.recovery_due = Some(Instant::now());
    }

    fn top_step(&self) -> u64 {
        self.undo.last().map_or(0, |s| s.id)
    }

    fn dirty(&self) -> bool {
        self.top_step() != self.saved_step
    }

    /// How many steps the document is away from the file.
    fn unsaved_edits(&self) -> usize {
        if !self.dirty() {
            return 0;
        }
        if let Some(at) = self.undo.iter().position(|s| s.id == self.saved_step) {
            return self.undo.len() - 1 - at;
        }
        // undone past the save: the steps to redo to get back to it
        if let Some(at) = self.redo.iter().position(|s| s.id == self.saved_step) {
            return self.redo.len() - at;
        }
        if self.saved_step == 0 { self.undo.len() } else { self.undo.len().max(1) }
    }

    fn recovery_path(&self) -> Option<PathBuf> {
        let path = self.path.as_ref()?;
        Some(path.parent()?.join(".sgpu").join("recovery").join(format!("{}.recovery.json", path.file_name()?.to_string_lossy())))
    }

    fn remove_recovery(&mut self) {
        self.recovery_due = None;
        self.recovery_found = None;
        if self.recovery_written || self.recovery_path().is_some_and(|p| p.exists()) {
            if let Some(path) = self.recovery_path().filter(|_| !self.read_only) {
                let _ = std::fs::remove_file(path);
            }
        }
        self.recovery_written = false;
    }

    /// The file's text for the document as it is now: the file's own layout with only the edits changed.
    fn text(&self) -> String {
        self.source_text.as_deref().and_then(|text| crate::json_keep::rewrite(text, &self.scene)).unwrap_or_else(|| crate::json_keep::pretty(&self.scene))
    }

    fn queue(&mut self, edits: Vec<GameEdit>) {
        for edit in edits {
            // one whole-document push covers everything queued with it
            if edit == GameEdit::Scene && self.pending.contains(&GameEdit::Scene) {
                continue;
            }
            self.pending.push(edit);
        }
    }

    /// Applies a step's changes to the document, forwards or backwards, and queues the live edits.
    fn apply(&mut self, step: &Step, forward: bool) {
        let mut live = Vec::new();
        if let Some(documents) = &step.document {
            self.scene = if forward { documents.1.clone() } else { documents.0.clone() };
            live.push(GameEdit::Scene);
        }
        if let Some((before, after)) = &step.tables {
            let tables = if forward { after } else { before };
            for key in ["meshes", "materials"] {
                match tables.get(key) {
                    Some(value) => self.scene[key] = value.clone(),
                    None => {
                        self.scene.as_object_mut().map(|o| o.remove(key));
                    }
                }
            }
            live.push(GameEdit::Scene);
        }
        let mut changes: Vec<&Change> = step.changes.iter().collect();
        changes.sort_by_key(|c| c.index);
        for change in changes {
            let (from, to) = if forward { (&change.before, &change.after) } else { (&change.after, &change.before) };
            live_edits(from.as_ref(), to.as_ref(), &mut live);
            let list = entity_list_mut(&mut self.scene);
            let at = list.iter().position(|e| id_of(e) == Some(change.id));
            match (at, to) {
                (Some(at), Some(value)) => list[at] = value.clone(),
                (Some(at), None) => {
                    list.remove(at);
                }
                (None, Some(value)) => list.insert(change.index.min(list.len()), value.clone()),
                (None, None) => {}
            }
        }
        if live.contains(&GameEdit::Scene) {
            live = vec![GameEdit::Scene];
        }
        self.queue(live);
        if let Some((before, after)) = &step.selection {
            let ids = if forward { after } else { before };
            let alive: Vec<u64> = ids.iter().copied().filter(|id| find(&self.scene, *id).is_some()).collect();
            if self.selection != alive {
                self.selection = alive;
                self.selection_revision += 1;
            }
        }
        // a selected entity that is gone is not selected
        let before = self.selection.len();
        let scene = &self.scene;
        self.selection.retain(|id| find(scene, *id).is_some());
        if self.selection.len() != before {
            self.selection_revision += 1;
        }
        self.touch();
    }

    /// Records a step that is not applied yet, applies it, and makes it the top of the undo stack.
    fn commit(&mut self, mut step: Step) {
        step.changes.retain(|c| c.before != c.after);
        if step.changes.is_empty() && step.tables.is_none() && step.document.is_none() {
            return;
        }
        self.apply(&step, true);
        self.redo.clear();
        step.id = self.next_step;
        self.next_step += 1;
        let saved = self.saved_step;
        if let Some(last) = self.undo.last_mut().filter(|last| last.id != saved) {
            let same_ids = last.changes.len() == step.changes.len() && last.changes.iter().zip(&step.changes).all(|(a, b)| a.id == b.id);
            if !step.key.is_empty() && last.key == step.key && same_ids && last.at.elapsed() < COALESCE {
                for (kept, new) in last.changes.iter_mut().zip(step.changes) {
                    kept.after = new.after;
                }
                last.at = step.at;
                return;
            }
        }
        self.undo.push(step);
        let extra = self.undo.len().saturating_sub(500);
        self.undo.drain(..extra);
    }

    /// A step that changes existing entities: `change` edits a copy of each; an error leaves everything as it was.
    fn modify(&mut self, label: &str, key: &str, ids: &[u64], mut change: impl FnMut(&mut Value, &Schema) -> Edit<()>) -> Edit<()> {
        let schema = self.schema.clone();
        let mut changes = Vec::new();
        for id in ids {
            let Some(before) = find(&self.scene, *id) else { return missing(format!("no entity {id}")) };
            let mut after = before.clone();
            change(&mut after, &schema)?;
            changes.push(Change { id: *id, before: Some(before.clone()), after: Some(after), index: 0 });
        }
        self.commit(Step { id: 0, label: label.to_string(), key: key.to_string(), at: Instant::now(), changes, tables: None, selection: None, document: None });
        Ok(())
    }

    fn next_id(&self) -> u64 {
        entity_list(&self.scene).iter().filter_map(id_of).max().unwrap_or(0) + 1
    }
}

/// A component's value as its field's type wants it: numbers typed as text become numbers, a wrong shape is refused
/// with the reason. An unknown type or field passes (the runtime warns about those itself).
fn checked(schema: &Schema, ty: &str, field: &str, value: &Value) -> Edit<Value> {
    if field == "enabled" {
        return match value {
            Value::Bool(_) => Ok(value.clone()),
            _ => bad("`enabled` is true or false"),
        };
    }
    if field == "type" {
        return bad("`type` is not a field");
    }
    let Some(info) = schema.get(ty) else { return Ok(value.clone()) };
    let Some(f) = info.field(field) else {
        let names: Vec<&str> = info.properties().map(|f| f.name.as_str()).collect();
        return bad(format!("{ty} has no property `{field}` (it has: {})", names.join(", ")));
    };
    if !f.property {
        return bad(format!("{ty}.{field} is [State]: the game owns it, it is not authored"));
    }
    let as_number = |v: &Value| v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()));
    if f.array.is_some() {
        return Ok(value.clone());
    }
    if f.is_number() || f.ty == "Entity" {
        let Some(mut n) = as_number(value) else { return bad(format!("{ty}.{field} is a {}: {value} is not a number", f.ty)) };
        if let Some((min, max)) = f.range {
            n = n.clamp(min, max);
        }
        if f.is_integer() || f.ty == "Entity" {
            return Ok(json!(n.round() as i64));
        }
        return Ok(whole(n));
    }
    if f.ty == "bool" {
        return match value {
            Value::Bool(_) => Ok(value.clone()),
            Value::String(s) if s == "true" || s == "false" => Ok(json!(s == "true")),
            Value::Number(n) => Ok(json!(n.as_f64() != Some(0.0))),
            _ => bad(format!("{ty}.{field} is a bool")),
        };
    }
    let n = f.vector_len();
    if n > 0 {
        // a colour may come with or without alpha
        let ok = value.as_array().is_some_and(|a| a.iter().all(Value::is_number) && (a.len() == n || (f.color && (a.len() == 3 || a.len() == 4))));
        return if ok { Ok(value.clone()) } else { bad(format!("{ty}.{field} is a {}: {n} numbers", f.ty)) };
    }
    Ok(value.clone())
}

impl EditorState {
    pub fn load(project: &Path) -> EditorState {
        EditorState::load_file(Some(&project.join("scene.json")))
    }

    /// The scene document of a file (a project names its scene files itself); `None`: an empty document that is
    /// never saved (a project without a scene).
    pub fn load_file(path: Option<&Path>) -> EditorState {
        let Some(path) = path else { return EditorState::from_value(json!({ "entities": [] }), None) };
        let Ok(text) = std::fs::read_to_string(path) else {
            // no file yet: an empty scene that the first save creates
            return EditorState::from_value(json!({ "entities": [] }), Some(path.to_path_buf()));
        };
        if serde_json::from_str::<Value>(&text).is_err() {
            // a file that does not parse is shown as empty and never written over
            eprintln!("agpu-editor: {} is not valid JSON: opened as an empty scene that cannot be saved", path.display());
            return EditorState::from_value(json!({ "entities": [] }), None);
        }
        let state = EditorState::from_text(&text, Some(path.to_path_buf()));
        {
            let mut inner = state.0.lock().unwrap();
            // unsaved edits of a session that did not end well
            let found = inner.recovery_path().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str::<Value>(&t).ok());
            if let Some(found) = found {
                if let (Some(at), Some(document)) = (found.get("written").and_then(Value::as_u64), found.get("document")) {
                    if !crate::json_keep::same(document, &inner.scene) {
                        inner.recovery_found = Some((at, document.clone()));
                    }
                }
            }
        }
        state
    }

    /// A document that is not a file's text (tests, a new scene): `path` = where it is saved, if anywhere.
    pub fn from_value(scene: Value, path: Option<PathBuf>) -> EditorState {
        EditorState(Mutex::new(Inner {
            scene,
            path,
            selection: Vec::new(),
            pending: Vec::new(),
            undo: Vec::new(),
            redo: Vec::new(),
            scene_revision: 0,
            selection_revision: 0,
            commands: Vec::new(),
            schema: Arc::default(),
            gesture: None,
            source_text: None,
            saved_step: 0,
            next_step: 1,
            recovery_due: None,
            recovery_written: false,
            recovery_found: None,
            read_only: false,
            saves: 0,
            clipboard: None,
            assets: None,
        }))
    }

    /// A document from the text of its file (kept: a save patches it); `path` = where it is saved, if anywhere.
    pub fn from_text(text: &str, path: Option<PathBuf>) -> EditorState {
        let scene = serde_json::from_str(text).unwrap_or(json!({ "entities": [] }));
        let state = EditorState::from_value(scene, path);
        state.0.lock().unwrap().source_text = Some(text.to_string());
        state
    }

    /// What a save would write now (`None`: the document has no text and no file).
    pub fn text_to_save(&self) -> Option<String> {
        let inner = self.0.lock().unwrap();
        (inner.source_text.is_some() || inner.path.is_some()).then(|| inner.text())
    }

    pub fn set_asset_source(&self, source: AssetSource) {
        self.0.lock().unwrap().assets = Some(source);
    }

    pub fn asset_source(&self) -> Option<AssetSource> {
        self.0.lock().unwrap().assets.clone()
    }

    /// True when the document is a file of the project (false: a project without a scene).
    pub fn has_file(&self) -> bool {
        self.0.lock().unwrap().path.is_some()
    }

    // ------------------------------------------------------------------------------------------ schema

    pub fn set_schema(&self, schema: Schema) {
        let mut inner = self.0.lock().unwrap();
        inner.schema = Arc::new(schema);
        inner.scene_revision += 1;
    }

    pub fn schema(&self) -> Arc<Schema> {
        self.0.lock().unwrap().schema.clone()
    }

    // ------------------------------------------------------------------------------------------ reads

    /// A copy of the whole scene document.
    pub fn document(&self) -> Value {
        self.0.lock().unwrap().scene.clone()
    }

    /// The document as the runtime reads it (`sg_game_set_scene_json`).
    pub fn document_text(&self) -> String {
        self.0.lock().unwrap().scene.to_string()
    }

    /// The names in one of the scene's tables (`meshes`, `materials`).
    pub fn table_names(&self, table: &str) -> Vec<String> {
        let inner = self.0.lock().unwrap();
        inner.scene.get(table).and_then(Value::as_array).into_iter().flatten().filter_map(|m| m.get("name").and_then(Value::as_str).map(str::to_string)).collect()
    }

    /// `scene.entities`: `{entities: [{id, name, components: ["Spinner", ...]}]}`
    pub fn entities(&self) -> Value {
        let inner = self.0.lock().unwrap();
        let list: Vec<Value> = entity_list(&inner.scene)
            .iter()
            .map(|e| {
                let components: Vec<&str> = components_of(e).iter().map(type_of).collect();
                json!({ "id": e.get("id").cloned().unwrap_or(Value::Null), "name": e.get("name").and_then(Value::as_str).unwrap_or("(unnamed)"), "components": components })
            })
            .collect();
        json!({ "entities": list })
    }

    /// One entity as the document has it (`None`: no such entity).
    pub fn entity_raw(&self, id: u64) -> Option<Value> {
        find(&self.0.lock().unwrap().scene, id).cloned()
    }

    /// `scene.get`: `{id, name, position, components: {Type: {field: value}}}` as in v0 (the first component of each
    /// type), plus v0.1's `rotation`, `scale`, `mesh`, `material`, `visible` and `list` (every component in order:
    /// `[{index, type, ordinal, enabled, values}]`).
    pub fn entity(&self, id: u64) -> Option<Value> {
        let inner = self.0.lock().unwrap();
        let e = find(&inner.scene, id)?;
        let mut by_type = Map::new();
        let mut list = Vec::new();
        for (index, c) in components_of(e).iter().enumerate() {
            let ty = type_of(c);
            let fields: Map<String, Value> = c.as_object().map(|o| o.iter().filter(|(k, _)| *k != "type" && *k != "enabled").map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
            if !by_type.contains_key(ty) {
                by_type.insert(ty.to_string(), Value::Object(fields.clone()));
            }
            list.push(json!({ "index": index, "type": ty, "ordinal": ordinal_of(e, index), "enabled": c.get("enabled").and_then(Value::as_bool).unwrap_or(true), "values": fields }));
        }
        let mut out = json!({
            "id": id,
            "name": e.get("name").and_then(Value::as_str).unwrap_or("(unnamed)"),
            "position": e.get("position").cloned().unwrap_or(json!([0, 0, 0])),
            "rotation": e.get("rotation").cloned().unwrap_or(json!([0, 0, 0, 1])),
            "scale": e.get("scale").cloned().unwrap_or(json!([1, 1, 1])),
            "visible": e.get("visible").and_then(Value::as_bool).unwrap_or(true),
            "components": by_type,
            "list": list,
        });
        for key in ["mesh", "material"] {
            if let Some(value) = e.get(key) {
                out[key] = value.clone();
            }
        }
        Some(out)
    }

    /// `scene.components`: every component of an entity in order, each with its schema's view of it:
    /// `[{index, type, ordinal, enabled, title, runs, values: {property: value (the default when not authored)}}]`.
    pub fn components(&self, id: u64) -> Edit<Value> {
        let inner = self.0.lock().unwrap();
        let Some(e) = find(&inner.scene, id) else { return missing(format!("no entity {id}")) };
        let list: Vec<Value> = components_of(e)
            .iter()
            .enumerate()
            .map(|(index, c)| {
                let ty = type_of(c);
                let info = inner.schema.get(ty);
                let mut values = Map::new();
                for f in info.into_iter().flat_map(|i| i.properties()) {
                    values.insert(f.name.clone(), c.get(&f.name).cloned().unwrap_or(f.default.clone()));
                }
                for (k, v) in c.as_object().into_iter().flatten() {
                    if k != "type" && k != "enabled" && !values.contains_key(k) {
                        values.insert(k.clone(), v.clone());
                    }
                }
                json!({ "index": index, "type": ty, "ordinal": ordinal_of(e, index), "enabled": c.get("enabled").and_then(Value::as_bool).unwrap_or(true),
                    "title": info.map_or(ty, |i| i.title.as_str()), "runs": inner.schema.runs(ty).word(), "values": values })
            })
            .collect();
        Ok(json!({ "entity": id, "components": list }))
    }

    /// The document's transform of an entity: position, rotation (quaternion x, y, z, w), scale; the defaults where
    /// the document says nothing.
    pub fn transform(&self, entity: u64) -> Option<([f32; 3], [f32; 4], [f32; 3])> {
        find(&self.0.lock().unwrap().scene, entity).map(transform_of)
    }

    // ------------------------------------------------------------------------------------------ transforms

    fn transform_change(entity: &mut Value, edit: &TransformEdit) {
        // a number the edit does not change keeps the value (and so the spelling) the document has for it
        fn put<const N: usize>(entity: &mut Value, key: &str, new: &[f32; N], default: [f32; N]) {
            let old = entity.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
            let was: [f32; N] = floats(entity.get(key), default);
            let values = (0..N).map(|i| match old.get(i) {
                Some(kept) if was[i] == new[i] => kept.clone(),
                _ => tidy(&new[i..=i])[0].take(),
            });
            entity[key] = Value::Array(values.collect());
        }
        if let Some(p) = edit.position {
            put(entity, "position", &p, [0.0; 3]);
        }
        if let Some(r) = edit.rotation {
            put(entity, "rotation", &r, [0.0, 0.0, 0.0, 1.0]);
        }
        if let Some(s) = edit.scale {
            put(entity, "scale", &s, [1.0; 3]);
        }
    }

    /// Moves, turns or scales entities: one undo step for the whole slice (after a preview: from the values before the
    /// preview began). The document, the running game and scene.json follow.
    pub fn set_transforms(&self, edits: &[TransformEdit]) -> Edit<()> {
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        let gesture = inner.gesture.take();
        let had_gesture = gesture.is_some();
        let mut changes = Vec::new();
        for edit in edits {
            let Some(now) = find(&inner.scene, edit.entity) else { return missing(format!("no entity {}", edit.entity)) };
            let mut after = now.clone();
            Self::transform_change(&mut after, edit);
            let before = gesture.as_ref().and_then(|g| g.iter().find(|(id, _)| *id == edit.entity)).map(|(_, v)| v.clone()).unwrap_or_else(|| now.clone());
            changes.push(Change { id: edit.entity, before: Some(before), after: Some(after), index: 0 });
        }
        // the entities a preview moved that this call does not mention go back to where they were
        for (id, before) in gesture.into_iter().flatten() {
            if !changes.iter().any(|c| c.id == id) {
                changes.push(Change { id, before: Some(before.clone()), after: Some(before), index: 0 });
            }
        }
        // the document may already hold the previewed values: put the "before" back so the step applies as a whole
        for change in &changes {
            if let (Some(before), Some(slot)) = (&change.before, entity_list_mut(&mut inner.scene).iter_mut().find(|e| id_of(e) == Some(change.id))) {
                *slot = before.clone();
            }
        }
        // typed or scrubbed values merge into one step; a drag that ended is a step of its own
        let mut key = String::new();
        if !had_gesture {
            key.push_str("transform");
            for c in &changes {
                key.push_str(&format!(":{}", c.id));
            }
        }
        inner.commit(Step { id: 0, label: "Transform".into(), key, at: Instant::now(), changes, tables: None, selection: None, document: None });
        Ok(())
    }

    /// A transform change that is not final (a gizmo drag in progress): the document in memory and the running game
    /// follow, nothing is saved and no undo step is made until [`Self::set_transforms`]. Cheap when nothing changed.
    pub fn preview_transforms(&self, edits: &[TransformEdit]) -> Edit<()> {
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        let mut live = Vec::new();
        for edit in edits {
            let Some(at) = entity_list(&inner.scene).iter().position(|e| id_of(e) == Some(edit.entity)) else { return missing(format!("no entity {}", edit.entity)) };
            let before = entity_list(&inner.scene)[at].clone();
            let mut after = before.clone();
            Self::transform_change(&mut after, edit);
            if after == before {
                continue;
            }
            let gesture = inner.gesture.get_or_insert_with(Vec::new);
            if !gesture.iter().any(|(id, _)| *id == edit.entity) {
                gesture.push((edit.entity, before.clone()));
            }
            live_edits(Some(&before), Some(&after), &mut live);
            entity_list_mut(&mut inner.scene)[at] = after;
        }
        if !live.is_empty() {
            inner.queue(live);
            inner.scene_revision += 1;
        }
        Ok(())
    }

    /// Ends a preview without keeping it: the entities go back to their values before it, no undo step.
    pub fn cancel_transform_preview(&self) {
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        let Some(gesture) = inner.gesture.take() else { return };
        let mut live = Vec::new();
        for (id, before) in gesture {
            if let Some(slot) = entity_list_mut(&mut inner.scene).iter_mut().find(|e| id_of(e) == Some(id)) {
                live_edits(Some(slot), Some(&before), &mut live);
                *slot = before;
            }
        }
        inner.queue(live);
        inner.scene_revision += 1;
    }

    // ------------------------------------------------------------------------------------------ entity edits

    /// `scene.set` with its params (`{entity, name?, position?, component?, ordinal?, field?, value?}`): one undo step.
    pub fn set(&self, params: &Value) -> Edit<()> {
        let Some(id) = params.get("entity").and_then(Value::as_u64) else { return bad("scene.set needs `entity` (an id)") };
        let present = |key: &str| params.get(key).filter(|v| !v.is_null());
        let mut key = format!("set:{id}");
        if present("field").is_some() && present("component").is_none() {
            return bad("`field` needs `component`");
        }
        let component = match present("component") {
            Some(c) => {
                let (Some(ty), Some(field)) = (c.as_str(), present("field").and_then(Value::as_str)) else { return bad("`component` needs `field` and `value` (strings for the first two)") };
                let Some(value) = params.get("value") else { return bad("`value` is required with `component`") };
                let ordinal = params.get("ordinal").and_then(Value::as_u64).unwrap_or(0) as u32;
                key.push_str(&format!(":{ty}:{ordinal}:{field}"));
                Some((ty, ordinal, field, value))
            }
            None => None,
        };
        if present("name").is_some() {
            key.push_str(":name");
        }
        if present("position").is_some() {
            key.push_str(":position");
        }
        self.0.lock().unwrap().modify("Edit", &key, &[id], |entity, schema| {
            if let Some(name) = present("name") {
                if !name.is_string() {
                    return bad("`name` must be a string");
                }
                entity["name"] = name.clone();
            }
            if let Some(position) = present("position") {
                if !position.as_array().is_some_and(|a| a.len() == 3 && a.iter().all(Value::is_number)) {
                    return bad("`position` must be [x, y, z]");
                }
                entity["position"] = position.clone();
            }
            if let Some((ty, ordinal, field, value)) = component {
                let Some(index) = slot_index(entity, ty, ordinal) else { return missing(format!("entity {id} has no component `{ty}`{}", if ordinal > 0 { format!(" #{ordinal}") } else { String::new() })) };
                let value = checked(schema, ty, field, value)?;
                components_mut(entity)[index][field] = value;
            }
            Ok(())
        })
    }

    /// Sets one key of the entities themselves (`name`, `mesh`, `material`, `visible`, `castShadows`, `tint`, ...);
    /// `Value::Null` removes the key.
    pub fn set_entity_key(&self, ids: &[u64], key: &str, value: &Value) -> Edit<()> {
        if matches!(key, "id" | "components") {
            return bad(format!("`{key}` is not set this way"));
        }
        let mut inner = self.0.lock().unwrap();
        for (table, what) in [("meshes", "mesh"), ("materials", "material")] {
            if key == what {
                if let Some(name) = value.as_str() {
                    let known = inner.scene.get(table).and_then(Value::as_array).is_some_and(|t| t.iter().any(|m| m.get("name").and_then(Value::as_str) == Some(name)));
                    if !known {
                        return missing(format!("the scene has no {what} `{name}`"));
                    }
                }
            }
        }
        let label = if key == "name" { "Rename" } else { "Edit" };
        let step_key = format!("key:{key}:{ids:?}");
        inner.modify(label, &step_key, ids, |entity, _| {
            match value {
                Value::Null => {
                    entity.as_object_mut().map(|o| o.remove(key));
                }
                value => entity[key] = value.clone(),
            }
            Ok(())
        })
    }

    /// A new entity from a description (`{name?, mesh?, material?, position?, rotation?, scale?, components?}`; `mesh`
    /// may name one of the scene's meshes or a primitive: box, sphere, capsule, cylinder, plane, which is added to the
    /// scene's meshes when it is not there). Returns its id; it becomes the selection.
    pub fn entity_create(&self, description: &Value) -> Edit<u64> {
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        let id = inner.next_id();
        let mut entity = Map::new();
        entity.insert("id".into(), json!(id));
        let mesh = description.get("mesh").and_then(Value::as_str);
        let default_name = match mesh {
            Some(mesh) => {
                let mut chars = mesh.chars();
                chars.next().map(|c| c.to_uppercase().collect::<String>() + chars.as_str()).unwrap_or_default()
            }
            None => "Empty".to_string(),
        };
        entity.insert("name".into(), json!(description.get("name").and_then(Value::as_str).unwrap_or(&default_name)));
        let tables_before = json!({ "meshes": inner.scene.get("meshes"), "materials": inner.scene.get("materials") });
        let mut tables = tables_before.clone();
        if let Some(mesh) = mesh {
            let known = |tables: &Value, table: &str, name: &str| tables[table].as_array().is_some_and(|t| t.iter().any(|m| m.get("name").and_then(Value::as_str) == Some(name)));
            if !known(&tables, "meshes", mesh) {
                let definition = match mesh {
                    "box" | "cube" => json!({ "name": mesh, "primitive": "box", "size": [1, 1, 1] }),
                    "sphere" => json!({ "name": mesh, "primitive": "sphere", "radius": 0.5, "segments": 24 }),
                    "capsule" => json!({ "name": mesh, "primitive": "capsule", "radius": 0.3, "height": 1.2 }),
                    "cylinder" => json!({ "name": mesh, "primitive": "cylinder", "radius": 0.5, "height": 1 }),
                    "plane" => json!({ "name": mesh, "primitive": "plane", "size": [10, 10] }),
                    other => return missing(format!("the scene has no mesh `{other}` and it is not a primitive (box, sphere, capsule, cylinder, plane)")),
                };
                if !tables["meshes"].is_array() {
                    tables["meshes"] = json!([]);
                }
                tables["meshes"].as_array_mut().unwrap().push(definition);
            }
            entity.insert("mesh".into(), json!(mesh));
            let material = match description.get("material").and_then(Value::as_str) {
                Some(material) => {
                    if !known(&tables, "materials", material) {
                        return missing(format!("the scene has no material `{material}`"));
                    }
                    material.to_string()
                }
                None if known(&tables, "materials", "default") => "default".to_string(),
                None => match tables["materials"].as_array().and_then(|m| m.iter().find_map(|m| m.get("name").and_then(Value::as_str))) {
                    Some(first) => first.to_string(),
                    None => {
                        tables["materials"] = json!([{ "name": "default", "color": [0.8, 0.8, 0.8, 1], "roughness": 0.6 }]);
                        "default".to_string()
                    }
                },
            };
            entity.insert("material".into(), json!(material));
        }
        let vector = |key: &str, n: usize| -> Edit<Option<Value>> {
            match description.get(key) {
                None | Some(Value::Null) => Ok(None),
                Some(v) if v.as_array().is_some_and(|a| a.len() == n && a.iter().all(Value::is_number)) => Ok(Some(v.clone())),
                Some(_) => bad(format!("`{key}` must be {n} numbers")),
            }
        };
        entity.insert("position".into(), vector("position", 3)?.unwrap_or(json!([0, 0, 0])));
        for (key, n) in [("rotation", 4), ("scale", 3)] {
            if let Some(v) = vector(key, n)? {
                entity.insert(key.into(), v);
            }
        }
        if let Some(list) = description.get("components").and_then(Value::as_array) {
            for c in list {
                if type_of(c).is_empty() {
                    return bad("every component needs a `type`");
                }
            }
            entity.insert("components".into(), Value::Array(list.clone()));
        }
        let index = entity_list(&inner.scene).len();
        let selection = Some((inner.selection.clone(), vec![id]));
        let tables = (tables != tables_before).then(|| {
            let strip = |t: Value| Value::Object(t.as_object().into_iter().flatten().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.clone(), v.clone())).collect());
            (strip(tables_before), strip(tables))
        });
        inner.commit(Step { id: 0, label: "Create entity".into(), key: String::new(), at: Instant::now(), changes: vec![Change { id, before: None, after: Some(Value::Object(entity)), index }], tables, selection, document: None });
        Ok(id)
    }

    pub fn entity_delete(&self, ids: &[u64]) -> Edit<()> {
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        let mut changes = Vec::new();
        for id in ids {
            let Some(index) = entity_list(&inner.scene).iter().position(|e| id_of(e) == Some(*id)) else { return missing(format!("no entity {id}")) };
            if !changes.iter().any(|c: &Change| c.id == *id) {
                changes.push(Change { id: *id, before: Some(entity_list(&inner.scene)[index].clone()), after: None, index });
            }
        }
        let after: Vec<u64> = inner.selection.iter().copied().filter(|id| !ids.contains(id)).collect();
        let selection = Some((inner.selection.clone(), after));
        inner.commit(Step { id: 0, label: if ids.len() == 1 { "Delete entity".into() } else { format!("Delete {} entities", ids.len()) }, key: String::new(), at: Instant::now(), changes, tables: None, selection, document: None });
        Ok(())
    }

    /// Copies of entities, each right after its original, named "<name> (2)". Returns the new ids; they become the
    /// selection. Entity references inside components keep pointing at the originals.
    pub fn entity_duplicate(&self, ids: &[u64]) -> Edit<Vec<u64>> {
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        let mut next = inner.next_id();
        let mut changes = Vec::new();
        let mut made = Vec::new();
        let names: Vec<String> = entity_list(&inner.scene).iter().filter_map(|e| e.get("name").and_then(Value::as_str).map(str::to_string)).collect();
        for id in ids {
            let Some(index) = entity_list(&inner.scene).iter().position(|e| id_of(e) == Some(*id)) else { return missing(format!("no entity {id}")) };
            let mut copy = entity_list(&inner.scene)[index].clone();
            copy["id"] = json!(next);
            let name = copy.get("name").and_then(Value::as_str).unwrap_or("Entity").to_string();
            // "Box" -> "Box (2)", "Box (2)" -> "Box (3)": the first number no entity has yet
            let base = match name.rsplit_once(" (") {
                Some((base, tail)) if tail.strip_suffix(')').is_some_and(|n| n.parse::<u32>().is_ok()) => base.to_string(),
                _ => name.clone(),
            };
            let mut n = 2;
            while names.contains(&format!("{base} ({n})")) || changes.iter().any(|c: &Change| c.after.as_ref().is_some_and(|a| a["name"] == format!("{base} ({n})"))) {
                n += 1;
            }
            copy["name"] = json!(format!("{base} ({n})"));
            // after the original, counting the copies already going in before it
            changes.push(Change { id: next, before: None, after: Some(copy), index: index + 1 + made.len() });
            made.push(next);
            next += 1;
        }
        let selection = Some((inner.selection.clone(), made.clone()));
        inner.commit(Step { id: 0, label: "Duplicate".into(), key: String::new(), at: Instant::now(), changes, tables: None, selection, document: None });
        Ok(made)
    }

    /// Adds or replaces (by `name`) an entry of one of the scene's tables (`meshes`, `materials`): one undo step.
    pub fn table_put(&self, table: &str, entry: &Value) -> Edit<()> {
        if table != "meshes" && table != "materials" {
            return bad(format!("`{table}` is not a table of the scene (meshes, materials)"));
        }
        let Some(name) = entry.get("name").and_then(Value::as_str) else { return bad("a table entry needs a `name`") };
        let mut inner = self.0.lock().unwrap();
        let before = json!({ "meshes": inner.scene.get("meshes"), "materials": inner.scene.get("materials") });
        let mut after = before.clone();
        if !after[table].is_array() {
            after[table] = json!([]);
        }
        let list = after[table].as_array_mut().unwrap();
        match list.iter_mut().find(|e| e.get("name").and_then(Value::as_str) == Some(name)) {
            Some(slot) => *slot = entry.clone(),
            None => list.push(entry.clone()),
        }
        if after == before {
            return Ok(());
        }
        let strip = |t: Value| Value::Object(t.as_object().into_iter().flatten().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.clone(), v.clone())).collect());
        let key = format!("table:{table}:{name}");
        inner.commit(Step { id: 0, label: format!("Edit {name}"), key, at: Instant::now(), changes: Vec::new(), tables: Some((strip(before), strip(after))), selection: None, document: None });
        Ok(())
    }

    /// [`Self::table_put`] under the name the asset browser uses.
    pub fn ensure_table_entry(&self, table: &str, entry: &Value) -> Edit<()> {
        self.table_put(table, entry)
    }

    /// `scene.replaceGenerated`: what a tool made is swapped for what it made now, everything else stays: one undo step.
    pub fn replace_generated(&self, label: &str, params: &Value) -> Edit<Vec<u64>> {
        let mut inner = self.0.lock().unwrap();     // one lock for both halves: an edit made in between must not be lost
        let (document, ids) = agpu_bus::replace_generated(&inner.scene, params).map_err(|e| EditError { code: "bad-params", message: e.message })?;
        Self::swap_document(&mut inner, label, document);
        Ok(ids)
    }

    /// Swaps the whole scene document: one undo step (an asset renamed, a scene rewritten by a tool). Entities are
    /// matched by id; everything else of the document (camera, environment, tables) is swapped as it is.
    pub fn replace_document(&self, label: &str, document: Value) -> Edit<()> {
        if !document.is_object() {
            return bad("a scene document is a JSON object");
        }
        Self::swap_document(&mut self.0.lock().unwrap(), label, document);
        Ok(())
    }

    fn swap_document(inner: &mut Inner, label: &str, document: Value) {
        let before = std::mem::replace(&mut inner.scene, document);
        if before == inner.scene {
            return;
        }
        inner.redo.clear();
        let after = inner.scene.clone();
        let id = inner.next_step;
        inner.next_step += 1;
        inner.undo.push(Step { id, label: label.to_string(), key: String::new(), at: Instant::now(), changes: Vec::new(), tables: None, selection: None, document: Some(Box::new((before, after))) });
        inner.queue(vec![GameEdit::Scene]);
        let scene = &inner.scene;
        let alive: Vec<u64> = inner.selection.iter().copied().filter(|id| find(scene, *id).is_some()).collect();
        if alive != inner.selection {
            inner.selection = alive;
            inner.selection_revision += 1;
        }
        inner.touch();
    }

    // ------------------------------------------------------------------------------------------ component edits

    /// Adds a component of a type (several of one type are allowed) to each entity, at the end or at `at`; `values`
    /// are its authored properties (the rest are the type's defaults). Returns its index on the first entity.
    pub fn component_add(&self, ids: &[u64], ty: &str, values: Option<&Value>, at: Option<usize>) -> Edit<usize> {
        if ty.is_empty() {
            return bad("a component needs a `type`");
        }
        let mut inner = self.0.lock().unwrap();
        if !inner.schema.types.is_empty() && inner.schema.get(ty).is_none() {
            let names: Vec<&str> = inner.schema.types.iter().map(|t| t.name.as_str()).collect();
            return missing(format!("the project has no component type `{ty}` (it has: {})", names.join(", ")));
        }
        let mut first = None;
        inner.modify(&format!("Add {ty}"), "", ids, |entity, schema| {
            let mut component = Map::new();
            component.insert("type".into(), json!(ty));
            for (field, value) in values.and_then(Value::as_object).into_iter().flatten() {
                if field != "type" {
                    component.insert(field.clone(), checked(schema, ty, field, value)?);
                }
            }
            let list = components_mut(entity);
            let index = at.unwrap_or(list.len()).min(list.len());
            list.insert(index, Value::Object(component));
            first.get_or_insert(index);
            Ok(())
        })?;
        Ok(first.unwrap_or(0))
    }

    /// Removes the `ordinal`-th component of a type from each entity.
    pub fn component_remove(&self, ids: &[u64], ty: &str, ordinal: u32) -> Edit<()> {
        self.0.lock().unwrap().modify(&format!("Remove {ty}"), "", ids, |entity, _| {
            let Some(index) = slot_index(entity, ty, ordinal) else { return missing(format!("entity {} has no component `{ty}` #{ordinal}", id_of(entity).unwrap_or(0))) };
            components_mut(entity).remove(index);
            if components_of(entity).is_empty() {
                entity.as_object_mut().map(|o| o.remove("components"));
            }
            Ok(())
        })
    }

    /// Moves the component at `from` to position `to` in the entity's list (the order components run and show in).
    pub fn component_move(&self, id: u64, from: usize, to: usize) -> Edit<()> {
        self.0.lock().unwrap().modify("Reorder components", "", &[id], |entity, _| {
            let list = components_mut(entity);
            if from >= list.len() {
                return missing(format!("entity {id} has no component at {from}"));
            }
            let component = list.remove(from);
            list.insert(to.min(list.len()), component);
            Ok(())
        })
    }

    /// Sets one property (or `enabled`) of the `ordinal`-th component of a type on each entity.
    pub fn component_set(&self, ids: &[u64], ty: &str, ordinal: u32, field: &str, value: &Value) -> Edit<()> {
        let key = format!("component:{ids:?}:{ty}:{ordinal}:{field}");
        self.0.lock().unwrap().modify(&format!("{ty}.{field}"), &key, ids, |entity, schema| {
            let Some(index) = slot_index(entity, ty, ordinal) else { return missing(format!("entity {} has no component `{ty}` #{ordinal}", id_of(entity).unwrap_or(0))) };
            let value = checked(schema, ty, field, value)?;
            components_mut(entity)[index][field] = value;
            Ok(())
        })
    }

    /// Replaces the authored values of the `ordinal`-th component of a type on each entity: `values` = `{}` puts it
    /// back to the type's defaults, anything else pastes those values. `enabled` is kept.
    pub fn component_replace(&self, ids: &[u64], ty: &str, ordinal: u32, values: &Value, label: &str) -> Edit<()> {
        self.0.lock().unwrap().modify(label, "", ids, |entity, schema| {
            let Some(index) = slot_index(entity, ty, ordinal) else { return missing(format!("entity {} has no component `{ty}` #{ordinal}", id_of(entity).unwrap_or(0))) };
            let mut component = Map::new();
            component.insert("type".into(), json!(ty));
            if let Some(enabled) = components_of(entity)[index].get("enabled") {
                component.insert("enabled".into(), enabled.clone());
            }
            for (field, value) in values.as_object().into_iter().flatten() {
                if field != "type" && field != "enabled" {
                    component.insert(field.clone(), checked(schema, ty, field, value)?);
                }
            }
            components_mut(entity)[index] = Value::Object(component);
            Ok(())
        })
    }

    /// Copies a component (type and authored values) for [`Self::clipboard`].
    pub fn component_copy(&self, id: u64, ty: &str, ordinal: u32) -> Edit<()> {
        let mut inner = self.0.lock().unwrap();
        let Some(entity) = find(&inner.scene, id) else { return missing(format!("no entity {id}")) };
        let Some(index) = slot_index(entity, ty, ordinal) else { return missing(format!("entity {id} has no component `{ty}` #{ordinal}")) };
        inner.clipboard = Some(components_of(entity)[index].clone());
        inner.scene_revision += 1;
        Ok(())
    }

    /// The copied component: `{type, ...values}`.
    pub fn clipboard(&self) -> Option<Value> {
        self.0.lock().unwrap().clipboard.clone()
    }

    // ------------------------------------------------------------------------------------------ undo, redo

    /// Takes back the last step. Returns what it was, `None` when there is nothing to undo.
    pub fn undo(&self) -> Option<String> {
        let mut inner = self.0.lock().unwrap();
        let step = inner.undo.pop()?;
        inner.gesture = None;
        inner.apply(&step, false);
        let label = step.label.clone();
        inner.redo.push(step);
        Some(label)
    }

    /// Does the last undone step again.
    pub fn redo(&self) -> Option<String> {
        let mut inner = self.0.lock().unwrap();
        let mut step = inner.redo.pop()?;
        inner.apply(&step, true);
        let label = step.label.clone();
        // a redone step is not merged with what is typed next
        step.at = Instant::now() - COALESCE;
        inner.undo.push(step);
        Some(label)
    }

    /// (what undo would take back, what redo would do again)
    pub fn history(&self) -> (Option<String>, Option<String>) {
        let inner = self.0.lock().unwrap();
        (inner.undo.last().map(|s| s.label.clone()), inner.redo.last().map(|s| s.label.clone()))
    }

    // ------------------------------------------------------------------------------------------ selection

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

    // ------------------------------------------------------------------------------------------ the UI thread's side

    pub fn queue_command(&self, id: &str) {
        self.0.lock().unwrap().commands.push(id.to_string());
    }

    pub fn take_commands(&self) -> Vec<String> {
        std::mem::take(&mut self.0.lock().unwrap().commands)
    }

    pub fn take_game_edits(&self) -> Vec<GameEdit> {
        std::mem::take(&mut self.0.lock().unwrap().pending)
    }

    /// The running game refused a property edit: send it the whole document instead.
    pub fn queue_scene_push(&self) {
        self.0.lock().unwrap().queue(vec![GameEdit::Scene]);
    }

    // ------------------------------------------------------------------------------------------ saving

    /// Read-only: the scene file, the recovery file and nothing else of the project is ever written; edits still
    /// change the document in memory and the running game.
    pub fn set_read_only(&self, read_only: bool) {
        self.0.lock().unwrap().read_only = read_only;
    }

    pub fn read_only(&self) -> bool {
        self.0.lock().unwrap().read_only
    }

    /// The scene file, when the document is one.
    pub fn file(&self) -> Option<PathBuf> {
        self.0.lock().unwrap().path.clone()
    }

    /// True while the document differs from its file. Undoing back to the last save makes it false again.
    pub fn is_dirty(&self) -> bool {
        self.0.lock().unwrap().dirty()
    }

    /// How many undo steps the document is away from its file (0: saved).
    pub fn unsaved_edits(&self) -> usize {
        self.0.lock().unwrap().unsaved_edits()
    }

    /// Writes the scene file: the only way an edit reaches it. The file keeps its layout; only the edited values
    /// change. `Ok(Some(path))`: written; `Ok(None)`: nothing to write (the text would be the same); `Err`: why not.
    pub fn save_now(&self) -> Result<Option<PathBuf>, String> {
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        if inner.read_only {
            return Err("the project is open read-only: nothing is written".into());
        }
        let Some(path) = inner.path.clone() else { return Err("this scene has no file".into()) };
        let text = inner.text();
        // from here the document is what the file says
        inner.saved_step = inner.top_step();
        if let Some(last) = inner.undo.last_mut() {
            last.key.clear(); // the next edit of the same field is a step of its own
        }
        inner.scene_revision += 1;
        inner.remove_recovery();
        if inner.source_text.as_deref() == Some(text.as_str()) && path.exists() {
            return Ok(None);
        }
        std::fs::write(&path, &text).map_err(|e| format!("{}: {e}", path.display()))?;
        inner.source_text = Some(text);
        inner.saves += 1;
        Ok(Some(path))
    }

    /// A file operation outside the scene's own edits (an asset renamed or moved) changes references in the open
    /// scene: `change` is applied to the scene FILE at once (its layout kept, only those values touched, the
    /// developer's unsaved edits not written) and to the document in memory, without an undo step and without
    /// changing whether the document counts as saved: a clean document stays clean and equal to its file, unsaved
    /// edits stay unsaved. The undo history is patched too, so undoing an older edit does not bring an old path back.
    /// `change` gets a scene document (or a part of one with the same keys) and returns how many values it changed.
    /// Returns the number changed in the document. Read-only: refused, nothing is changed.
    pub fn patch_references(&self, change: &dyn Fn(&mut Value) -> usize) -> Result<usize, String> {
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        if inner.read_only {
            return Err("the project is open read-only: nothing is written".into());
        }
        // the file: what it says now, with the references changed
        if let (Some(path), Some(text)) = (inner.path.clone(), inner.source_text.clone()) {
            let mut on_disk: Value = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
            if change(&mut on_disk) > 0 {
                let patched = crate::json_keep::rewrite(&text, &on_disk).unwrap_or_else(|| crate::json_keep::pretty(&on_disk));
                std::fs::write(&path, &patched).map_err(|e| format!("{}: {e}", path.display()))?;
                inner.source_text = Some(patched);
            }
        }
        // the document, and every value the undo and redo steps would put back
        let changed = change(&mut inner.scene);
        for step in inner.undo.iter_mut().chain(inner.redo.iter_mut()) {
            for entity in step.changes.iter_mut().flat_map(|c| [c.before.as_mut(), c.after.as_mut()]).flatten() {
                let mut wrapped = json!({ "entities": [entity.take()] });
                change(&mut wrapped);
                *entity = wrapped["entities"][0].take();
            }
            if let Some((before, after)) = step.tables.as_mut() {
                change(before);
                change(after);
            }
            if let Some(documents) = step.document.as_mut() {
                change(&mut documents.0);
                change(&mut documents.1);
            }
        }
        if changed > 0 {
            inner.queue(vec![GameEdit::Scene]);
            inner.scene_revision += 1;
            if inner.dirty() {
                inner.recovery_due = Some(Instant::now());
            }
        }
        Ok(changed)
    }

    /// Drops every unsaved edit: the document is read from its file again (undo history included: it starts over).
    pub fn revert(&self) -> Result<(), String> {
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        let Some(path) = inner.path.clone() else { return Err("this scene has no file".into()) };
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        inner.scene = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
        inner.source_text = Some(text);
        inner.undo.clear();
        inner.redo.clear();
        inner.gesture = None;
        inner.saved_step = 0;
        inner.queue(vec![GameEdit::Scene]);
        let scene = &inner.scene;
        let alive: Vec<u64> = inner.selection.iter().copied().filter(|id| find(scene, *id).is_some()).collect();
        if alive != inner.selection {
            inner.selection = alive;
            inner.selection_revision += 1;
        }
        inner.scene_revision += 1;
        inner.remove_recovery();
        Ok(())
    }

    /// The unsaved edits are given up without touching the document (the editor is closing): the recovery file goes.
    pub fn discard_unsaved(&self) {
        self.0.lock().unwrap().remove_recovery();
    }

    /// Mirrors unsaved edits into the recovery file a moment after the last one. Called once a frame. Returns the
    /// file when it was written.
    pub fn recovery_tick(&self) -> Option<PathBuf> {
        let mut inner = self.0.lock().unwrap();
        let inner = &mut *inner;
        if inner.recovery_due?.elapsed() < RECOVER_AFTER {
            return None;
        }
        if inner.recovery_found.is_some() {
            return None; // an earlier session's edits are waiting for an answer: their file is not written over
        }
        inner.recovery_due = None;
        if inner.read_only {
            return None;
        }
        if !inner.dirty() {
            // undone back to the file: nothing to recover
            inner.remove_recovery();
            return None;
        }
        let path = inner.recovery_path()?;
        std::fs::create_dir_all(path.parent()?).ok()?;
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
        let record = json!({ "written": now, "scene": inner.path.as_ref().map(|p| p.display().to_string()), "unsaved_edits": inner.unsaved_edits(), "document": inner.scene });
        std::fs::write(&path, record.to_string()).ok()?;
        inner.recovery_written = true;
        Some(path)
    }

    /// Unsaved edits of an earlier session that did not save or discard them: when they were written (seconds since
    /// 1970). They are in a file beside the project's cache, not in the document, until [`Self::recover`].
    pub fn recovery_found(&self) -> Option<u64> {
        self.0.lock().unwrap().recovery_found.as_ref().map(|(at, _)| *at)
    }

    /// Takes the recovered edits into the document: one undo step, unsaved like any edit.
    pub fn recover(&self) -> Edit<()> {
        let found = self.0.lock().unwrap().recovery_found.take();
        match found {
            Some((_, document)) => self.replace_document("Recover unsaved edits", document),
            None => missing("there are no unsaved edits to recover"),
        }
    }

    /// Forgets the recovered edits and removes their file.
    pub fn ignore_recovery(&self) {
        self.0.lock().unwrap().remove_recovery();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> EditorState {
        EditorState::from_value(
            json!({ "meshes": [{ "name": "box", "primitive": "box" }], "materials": [{ "name": "red" }], "entities": [
                { "id": 1, "name": "Floor", "position": [0, 0, 0] },
                { "id": 2, "name": "Box", "mesh": "box", "material": "red", "position": [1, 2, 3], "components": [{ "type": "Spinner", "Speed": 120 }] }] }),
            None,
        )
    }

    fn types(s: &EditorState, id: u64) -> Vec<String> {
        components_of(&s.entity_raw(id).unwrap()).iter().map(|c| type_of(c).to_string()).collect()
    }

    #[test]
    fn property_edit_is_live_and_undoable() {
        let s = state();
        s.component_set(&[2], "Spinner", 0, "Speed", &json!(480)).unwrap();
        assert_eq!(s.take_game_edits(), [GameEdit::Field { entity: 2, component: "Spinner".into(), ordinal: 0, field: "Speed".into(), json: "480".into() }]);
        assert_eq!(s.undo().as_deref(), Some("Spinner.Speed"));
        assert_eq!(s.entity_raw(2).unwrap()["components"][0]["Speed"], 120);
        assert_eq!(s.take_game_edits(), [GameEdit::Field { entity: 2, component: "Spinner".into(), ordinal: 0, field: "Speed".into(), json: "120".into() }]);
        assert_eq!(s.redo().as_deref(), Some("Spinner.Speed"));
        assert_eq!(s.entity_raw(2).unwrap()["components"][0]["Speed"], 480);
        assert!(s.redo().is_none());
    }

    #[test]
    fn quick_edits_of_one_field_are_one_step() {
        let s = state();
        for speed in [130, 140, 150] {
            s.component_set(&[2], "Spinner", 0, "Speed", &json!(speed)).unwrap();
        }
        s.undo();
        assert_eq!(s.entity_raw(2).unwrap()["components"][0]["Speed"], 120);
        assert!(s.undo().is_none());
    }

    #[test]
    fn components_add_remove_reorder() {
        let s = state();
        assert_eq!(s.component_add(&[2], "Bouncer", Some(&json!({ "Height": 80 })), None).unwrap(), 1);
        assert_eq!(s.take_game_edits(), [GameEdit::Scene]);
        s.component_add(&[2], "Spinner", None, None).unwrap();
        assert_eq!(types(&s, 2), ["Spinner", "Bouncer", "Spinner"]);
        // the second Spinner is ordinal 1
        s.component_set(&[2], "Spinner", 1, "Speed", &json!(5)).unwrap();
        assert_eq!(s.entity_raw(2).unwrap()["components"][2]["Speed"], 5);
        s.component_move(2, 2, 0).unwrap();
        assert_eq!(types(&s, 2), ["Spinner", "Spinner", "Bouncer"]);
        assert_eq!(s.entity_raw(2).unwrap()["components"][0]["Speed"], 5);
        s.component_remove(&[2], "Spinner", 1).unwrap();
        assert_eq!(types(&s, 2), ["Spinner", "Bouncer"]);
        assert_eq!(s.component_remove(&[2], "Nope", 0).unwrap_err().code, "not-found");
        for _ in 0..5 {
            assert!(s.undo().is_some());
        }
        assert!(s.undo().is_none());
        assert_eq!(s.entity_raw(2).unwrap(), state().entity_raw(2).unwrap());
        for _ in 0..5 {
            assert!(s.redo().is_some());
        }
        assert_eq!(types(&s, 2), ["Spinner", "Bouncer"]);
    }

    #[test]
    fn replace_generated_is_one_step_and_leaves_the_rest() {
        let s = state();
        s.component_set(&[2], "Spinner", 0, "Speed", &json!(480)).unwrap();      // an unsaved edit of somebody's own
        let mine = s.entity_raw(2).unwrap();
        let before = s.document();
        let make = |n: usize| json!({ "by": "tool", "meshes": [{ "name": format!("made-{n}"), "gltf": "g.glb" }], "positions": { "1": [0, 7, 0] },
            "entities": (0..n).map(|i| json!({ "name": format!("G{i}"), "mesh": format!("made-{n}") })).collect::<Vec<_>>() });
        assert_eq!(s.replace_generated("Build", &make(3)).unwrap().len(), 3);
        assert_eq!(s.take_game_edits().last(), Some(&GameEdit::Scene));
        let ids = s.replace_generated("Build", &make(2)).unwrap();
        let doc = s.document();
        assert_eq!(doc["entities"].as_array().unwrap().iter().filter(|e| e["generatedBy"] == "tool").count(), 2);
        assert_eq!(doc["meshes"].as_array().unwrap().iter().filter(|m| m["generatedBy"] == "tool").count(), 1);
        assert_eq!(s.entity_raw(2).unwrap(), mine);
        assert_eq!(s.entity_raw(1).unwrap()["position"], json!([0, 7, 0]));
        assert!(ids.iter().all(|id| *id > 2));
        // another tool's work, and names somebody else uses, are safe
        s.replace_generated("Other", &json!({ "by": "other", "entities": [{ "name": "O" }] })).unwrap();
        assert!(s.replace_generated("Bad", &json!({ "by": "other", "meshes": [{ "name": "made-2" }] })).is_err());
        assert!(s.replace_generated("Bad", &json!({ "entities": [] })).is_err());
        assert_eq!(s.document()["entities"].as_array().unwrap().iter().filter(|e| e["generatedBy"] == "tool").count(), 2);
        for _ in 0..3 {
            s.undo();
        }
        assert_eq!(s.document(), before);
        s.redo();
        assert_eq!(s.document()["entities"].as_array().unwrap().iter().filter(|e| e["generatedBy"] == "tool").count(), 3);
    }

    #[test]
    fn entities_create_duplicate_delete() {
        let s = state();
        let id = s.entity_create(&json!({ "mesh": "sphere", "position": [0, 1, 0] })).unwrap();
        assert_eq!(id, 3);
        assert_eq!(s.selection(), [3]);
        assert_eq!(s.document()["meshes"][1]["primitive"], "sphere");
        assert_eq!(s.entity_raw(3).unwrap()["material"], "red");
        let copies = s.entity_duplicate(&[2]).unwrap();
        assert_eq!(copies, [4]);
        let names: Vec<String> = s.entities()["entities"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, ["Floor", "Box", "Box (2)", "Sphere"]);
        s.entity_delete(&[2, 4]).unwrap();
        assert_eq!(s.entities()["entities"].as_array().unwrap().len(), 2);
        assert!(s.selection().is_empty());
        s.undo();
        let names: Vec<String> = s.entities()["entities"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, ["Floor", "Box", "Box (2)", "Sphere"]);
        assert_eq!(s.selection(), [4]);
        s.undo();
        s.undo();
        assert_eq!(s.document(), state().document());
        assert!(s.selection().is_empty());
        s.redo();
        assert_eq!(s.selection(), [3]);
        assert_eq!(s.document()["meshes"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn transforms_preview_then_one_step() {
        let s = state();
        let edit = |x: f32| TransformEdit { entity: 2, position: Some([x, 2.0, 3.0]), rotation: None, scale: None };
        s.preview_transforms(&[edit(2.0)]).unwrap();
        s.preview_transforms(&[edit(3.0)]).unwrap();
        assert_eq!(s.transform(2).unwrap().0, [3.0, 2.0, 3.0]);
        assert!(s.history().0.is_none());
        s.set_transforms(&[edit(4.5)]).unwrap();
        assert_eq!(s.entity_raw(2).unwrap()["position"], json!([4.5, 2, 3]));
        s.undo();
        assert_eq!(s.entity_raw(2).unwrap()["position"], json!([1, 2, 3]));
        assert!(s.undo().is_none());
        s.preview_transforms(&[edit(9.0)]).unwrap();
        s.cancel_transform_preview();
        assert_eq!(s.entity_raw(2).unwrap()["position"], json!([1, 2, 3]));
        assert!(matches!(s.take_game_edits().last(), Some(GameEdit::Transform { position: Some(p), .. }) if p[0] == 1.0));
    }

    #[test]
    fn scene_set_as_in_v0() {
        let s = state();
        s.set(&json!({ "entity": 2, "name": "Top", "component": "Spinner", "field": "Speed", "value": 90 })).unwrap();
        let e = s.entity(2).unwrap();
        assert_eq!((e["name"].as_str(), e["components"]["Spinner"]["Speed"].as_i64()), (Some("Top"), Some(90)));
        assert_eq!(s.set(&json!({ "entity": 2, "component": "Nope", "field": "x", "value": 1 })).unwrap_err().code, "not-found");
        assert_eq!(s.set(&json!({ "entity": 2, "position": [1, 2] })).unwrap_err().code, "bad-params");
        assert_eq!(s.set(&json!({ "entity": 8, "name": "x" })).unwrap_err().code, "not-found");
        s.undo();
        assert_eq!(s.entity(2).unwrap()["name"], "Box");
    }

    #[test]
    fn saving_is_explicit_and_keeps_the_layout() {
        let dir = std::env::temp_dir().join(format!("agpu-state-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("camp.json");
        let text = "{\"schema\": 1, \"camera\": {\"position\": [0.0, 1.1, 0.0], \"fov\": 40.0},\n \"entities\": [\n  {\"id\": 1, \"name\": \"Floor\", \"position\": [0.0, 0.0, 0.0]},\n  {\"id\": 2, \"name\": \"Tent\", \"position\": [1.5, 0.0, -2.0], \"components\": [{\"type\": \"Spinner\", \"Speed\": 120.0}]}\n ]}\n";
        std::fs::write(&path, text).unwrap();
        let s = EditorState::load_file(Some(&path));
        assert!(!s.is_dirty());
        assert_eq!(s.save_now(), Ok(None), "nothing edited: nothing written");

        // an edit is in memory only
        s.component_set(&[2], "Spinner", 0, "Speed", &json!(480)).unwrap();
        s.set_transforms(&[TransformEdit { entity: 2, position: Some([1.5, 2.0, -2.0]), rotation: None, scale: None }]).unwrap();
        assert_eq!((s.is_dirty(), s.unsaved_edits()), (true, 2));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
        // undo back to the file: clean again; redo: dirty again
        s.undo();
        s.undo();
        assert_eq!((s.is_dirty(), s.unsaved_edits()), (false, 0));
        s.redo();
        s.redo();
        assert_eq!(s.unsaved_edits(), 2);

        // the save changes the one line that was edited, in the file's own spelling
        assert_eq!(s.save_now(), Ok(Some(path.clone())));
        let saved = std::fs::read_to_string(&path).unwrap();
        assert_eq!(saved, text.replace("[1.5, 0.0, -2.0]", "[1.5, 2.0, -2.0]").replace("120.0", "480.0"));
        assert!(!s.is_dirty());
        // undone past the save: one step away from the file; saved again: back to the first text, byte for byte
        s.undo();
        s.undo();
        assert_eq!(s.unsaved_edits(), 2);
        s.save_now().unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text);

        // read-only: edits apply in memory, nothing is written, not even the recovery file
        s.set_read_only(true);
        s.entity_create(&json!({ "name": "New" })).unwrap();
        assert!(s.save_now().is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
        s.set_read_only(false);

        // the recovery file: written for unsaved edits, offered by the next load, gone after a save
        s.0.lock().unwrap().recovery_due = Some(Instant::now() - RECOVER_AFTER);
        let recovery = s.recovery_tick().expect("a recovery file");
        assert!(recovery.starts_with(dir.join(".sgpu")) && recovery.exists());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text, "the scene file is not touched by it");
        let again = EditorState::load_file(Some(&path));
        assert!(again.recovery_found().is_some() && !again.is_dirty());
        assert_eq!(again.entities()["entities"].as_array().unwrap().len(), 2);
        again.recover().unwrap();
        assert_eq!((again.entities()["entities"].as_array().unwrap().len(), again.is_dirty()), (3, true));
        again.save_now().unwrap();
        assert!(!recovery.exists());
        assert!(std::fs::read_to_string(&path).unwrap().contains("\n  {\"id\": 3, \"name\": \"New\", \"position\": [0.0, 0.0, 0.0]}\n ]}\n"));
        // an asset renamed: the reference changes on disk and in memory, the unsaved edit stays unsaved
        again.set_entity_key(&[1], "name", &json!("Ground")).unwrap();
        let rename = |doc: &mut Value| {
            let mut n = 0;
            for e in doc["entities"].as_array_mut().into_iter().flatten() {
                if e["name"] == "Tent" {
                    e["name"] = json!("Yurt");
                    n += 1;
                }
            }
            n
        };
        assert_eq!(again.patch_references(&rename), Ok(1));
        let on_disk = std::fs::read_to_string(&path).unwrap();
        assert!(on_disk.contains("\"name\": \"Yurt\"") && on_disk.contains("\"name\": \"Floor\""), "{on_disk}");
        assert_eq!((again.unsaved_edits(), again.entity_raw(2).unwrap()["name"].clone(), again.entity_raw(1).unwrap()["name"].clone()), (1, json!("Yurt"), json!("Ground")));
        again.undo();
        assert!(!again.is_dirty());
        assert_eq!(again.text_to_save().unwrap(), on_disk, "clean again and equal to the file");
        // revert drops unsaved edits
        again.entity_delete(&[1]).unwrap();
        again.revert().unwrap();
        assert_eq!((again.entities()["entities"].as_array().unwrap().len(), again.is_dirty()), (3, false));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
