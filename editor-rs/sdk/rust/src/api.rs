//! Typed access to the editor: the same methods on a handler's [`crate::Cx`] and on a free [`Editor`] handle.
use crate::assets::Job;
use crate::conn::Conn;
use crate::{BusError, Result};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// An entity's id, as the editor gave it (a number or a string: plugins hold ids, never pointers).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct EntityId(pub Value);

impl std::fmt::Display for EntityId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.0 {
            Value::String(s) => f.write_str(s),
            other => write!(f, "{other}"),
        }
    }
}
impl Default for EntityId {
    fn default() -> Self {
        EntityId(Value::Null)
    }
}
impl From<u64> for EntityId {
    fn from(id: u64) -> Self {
        EntityId(id.into())
    }
}
impl From<&str> for EntityId {
    fn from(id: &str) -> Self {
        EntityId(id.into())
    }
}

/// `null` where a value is expected reads as the type's default (the editor leaves some members empty).
fn nullable<'de, D: Deserializer<'de>, T: Default + Deserialize<'de>>(d: D) -> std::result::Result<T, D::Error> {
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

fn yes() -> bool {
    true
}

/// A row of `scene.entities`.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct EntitySummary {
    pub id: EntityId,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub components: Vec<String>,
}

/// The answer of `scene.get`.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Entity {
    pub id: EntityId,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub position: [f64; 3],
    /// Component name -> its fields (the first component of each type).
    #[serde(default)]
    pub components: Map<String, Value>,
    /// A quaternion x, y, z, w.
    #[serde(default)]
    pub rotation: Option<[f64; 4]>,
    #[serde(default)]
    pub scale: Option<[f64; 3]>,
    #[serde(default)]
    pub mesh: Option<String>,
    #[serde(default)]
    pub material: Option<String>,
    #[serde(default)]
    pub visible: Option<bool>,
    /// Every component in order (v0.1).
    #[serde(default)]
    pub list: Vec<ComponentInfo>,
    /// The answer as the editor sent it.
    #[serde(skip)]
    pub raw: Value,
}

/// One component of an entity (`scene.components`).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct ComponentInfo {
    /// Its position in the entity's list.
    #[serde(default)]
    pub index: usize,
    #[serde(rename = "type", default)]
    pub type_name: String,
    /// Which instance of its type on this entity (0 = the first).
    #[serde(default)]
    pub ordinal: usize,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default, deserialize_with = "nullable")]
    pub title: String,
    /// `GPU`, `CPU`, `Mixed` or `?`.
    #[serde(default, deserialize_with = "nullable")]
    pub runs: String,
    /// Property -> value (the authored ones, the type's default where nothing is authored).
    #[serde(default, deserialize_with = "nullable")]
    pub values: Map<String, Value>,
    #[serde(skip)]
    pub raw: Value,
}

/// A component type of the project (`scene.componentTypes`).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct ComponentType {
    #[serde(rename = "type", default)]
    pub type_name: String,
    #[serde(default, deserialize_with = "nullable")]
    pub title: String,
    #[serde(default, deserialize_with = "nullable")]
    pub category: String,
    #[serde(default, deserialize_with = "nullable")]
    pub runs: String,
    #[serde(default, deserialize_with = "nullable")]
    pub description: String,
    #[serde(default, deserialize_with = "nullable")]
    pub file: String,
    #[serde(default, deserialize_with = "nullable")]
    pub events: Vec<Value>,
    #[serde(default, deserialize_with = "nullable")]
    pub fields: Vec<Field>,
    #[serde(skip)]
    pub raw: Value,
}

/// A field of a component type.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct Field {
    #[serde(default)]
    pub name: String,
    #[serde(rename = "type", default, deserialize_with = "nullable")]
    pub type_name: String,
    /// `property` or `state`.
    #[serde(default, deserialize_with = "nullable")]
    pub kind: String,
    #[serde(default)]
    pub default: Value,
    #[serde(default, deserialize_with = "nullable")]
    pub title: String,
    #[serde(default)]
    pub min: Option<f64>,
    #[serde(default)]
    pub max: Option<f64>,
    #[serde(default)]
    pub step: Option<f64>,
    #[serde(default)]
    pub color: Value,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
}

/// The answer of `scene.save`.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct SaveResult {
    /// False when the file already says the same.
    #[serde(default)]
    pub saved: bool,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(skip)]
    pub raw: Value,
}

/// The answer of `scene.isDirty`.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct DirtyState {
    #[serde(default)]
    pub dirty: bool,
    #[serde(rename = "unsavedEdits", default)]
    pub unsaved_edits: u64,
    #[serde(rename = "readOnly", default)]
    pub read_only: bool,
    #[serde(skip)]
    pub raw: Value,
}

/// One file of the project as the asset browser sees it (`assets.list`, `assets.get`). What `assets.get` adds by
/// type (`usedByList`, `scene`, `component`, `plugin`, `definition`, `subAssets`) is in `raw`.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct AssetEntry {
    #[serde(default)]
    pub path: String,
    #[serde(default, deserialize_with = "nullable")]
    pub name: String,
    #[serde(rename = "type", default, deserialize_with = "nullable")]
    pub type_name: String,
    #[serde(default, deserialize_with = "nullable")]
    pub size: u64,
    /// Seconds since 1970.
    #[serde(default, deserialize_with = "nullable")]
    pub modified: f64,
    #[serde(rename = "usedBy", default, deserialize_with = "nullable")]
    pub used_by: u64,
    #[serde(default)]
    pub runs: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(skip)]
    pub raw: Value,
}

/// The answer of `assets.list`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct AssetList {
    pub assets: Vec<AssetEntry>,
    pub total: u64,
    pub raw: Value,
}

/// What `assets.list` is asked: `AssetQuery::new().of_type("model").folder("Assets").query("crate wood").limit(10)`.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct AssetQuery {
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    type_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    folder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    query: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    limit: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hidden: Option<bool>,
}

impl AssetQuery {
    pub fn new() -> AssetQuery {
        AssetQuery::default()
    }
    /// `folder scene component model mesh material texture sound shader plugin font project text other`.
    pub fn of_type(mut self, type_name: impl Into<String>) -> Self {
        self.type_name = Some(type_name.into());
        self
    }
    /// Everything under this folder.
    pub fn folder(mut self, folder: impl Into<String>) -> Self {
        self.folder = Some(folder.into());
        self
    }
    /// Words that must all be in the path.
    pub fn query(mut self, query: impl Into<String>) -> Self {
        self.query = Some(query.into());
        self
    }
    /// Default 500.
    pub fn limit(mut self, limit: u64) -> Self {
        self.limit = Some(limit);
        self
    }
    pub fn hidden(mut self, hidden: bool) -> Self {
        self.hidden = Some(hidden);
        self
    }
}

/// Which component of an entity: its index in the entity's list, or its type with an ordinal (which instance of
/// that type, 0 = the first). `1.into()`, `"Spinner".into()`, `Component::at(1)`, `Component::of("Spinner", 1)`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Component {
    Index(usize),
    Type { name: String, ordinal: usize },
}

impl Component {
    pub fn at(index: usize) -> Component {
        Component::Index(index)
    }
    pub fn of(type_name: impl Into<String>, ordinal: usize) -> Component {
        Component::Type { name: type_name.into(), ordinal }
    }
    fn put(&self, params: &mut Map<String, Value>) {
        match self {
            Component::Index(index) => {
                params.insert("index".into(), (*index).into());
            }
            Component::Type { name, ordinal } => {
                params.insert("type".into(), name.clone().into());
                if *ordinal > 0 {
                    params.insert("ordinal".into(), (*ordinal).into());
                }
            }
        }
    }
}
impl From<usize> for Component {
    fn from(index: usize) -> Component {
        Component::Index(index)
    }
}
impl From<&str> for Component {
    fn from(name: &str) -> Component {
        Component::of(name, 0)
    }
}
impl From<String> for Component {
    fn from(name: String) -> Component {
        Component::of(name, 0)
    }
}
impl From<&ComponentInfo> for Component {
    fn from(info: &ComponentInfo) -> Component {
        Component::Index(info.index)
    }
}

/// What `scene.createEntity` is given:
/// `NewEntity::new().name("Crate").mesh("box").position([0.0, 1.0, 0.0]).component("Spinner", json!({"Speed": 90}))`.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct NewEntity {
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mesh: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    material: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    position: Option<[f64; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rotation: Option<[f64; 4]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scale: Option<[f64; 3]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    components: Vec<Value>,
}

impl NewEntity {
    pub fn new() -> NewEntity {
        NewEntity::default()
    }
    pub fn name(mut self, name: impl Into<String>) -> Self {
        self.name = Some(name.into());
        self
    }
    /// A mesh of the scene or a primitive: `box`, `sphere`, `capsule`, `cylinder`, `plane`.
    pub fn mesh(mut self, mesh: impl Into<String>) -> Self {
        self.mesh = Some(mesh.into());
        self
    }
    pub fn material(mut self, material: impl Into<String>) -> Self {
        self.material = Some(material.into());
        self
    }
    pub fn position(mut self, position: [f64; 3]) -> Self {
        self.position = Some(position);
        self
    }
    /// A quaternion x, y, z, w.
    pub fn rotation(mut self, rotation: [f64; 4]) -> Self {
        self.rotation = Some(rotation);
        self
    }
    pub fn scale(mut self, scale: [f64; 3]) -> Self {
        self.scale = Some(scale);
        self
    }
    /// A component with its values (an object, or `Value::Null` for the defaults).
    pub fn component(mut self, type_name: &str, values: Value) -> Self {
        let mut made = match values {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        made.insert("type".into(), type_name.into());
        self.components.push(Value::Object(made));
        self
    }
}

// ---- topics ----

/// `scene.changed`
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct SceneChanged {
    #[serde(default)]
    pub entity: Option<EntityId>,
    #[serde(default)]
    pub plugin: Option<String>,
    /// The method that made the change.
    #[serde(default)]
    pub what: Option<String>,
}

/// `selection.changed`
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct SelectionChanged {
    #[serde(default)]
    pub entities: Vec<EntityId>,
}

/// `scene.saved`
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct SceneSaved {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub plugin: Option<String>,
}

/// One entry of `assets.changed`; `kind` is `added`, `modified` or `removed`.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct AssetChange {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub kind: String,
}

/// `assets.changed` (at most 500 entries per message; `total` counts them all).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct AssetsChanged {
    #[serde(default)]
    pub changes: Vec<AssetChange>,
    #[serde(default)]
    pub total: u64,
}

/// `assets/progress`, from the registry: `op` is `import`, `restore`, `reimport` or `browse`; `stage` is
/// `describe`, `fetch`, `import`, `write`, `done` or `failed`.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct AssetsProgress {
    #[serde(default)]
    pub op: String,
    #[serde(default, deserialize_with = "nullable")]
    pub source: String,
    #[serde(default)]
    pub item: Option<String>,
    #[serde(default)]
    pub stage: String,
    #[serde(default, deserialize_with = "nullable")]
    pub done: f64,
    #[serde(default, deserialize_with = "nullable")]
    pub total: f64,
    #[serde(default)]
    pub message: Option<String>,
}

// ---- where the plugin lives ----

/// What the editor said about this plugin in `host.init`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PluginInfo {
    /// The id on the bus; a library's plugin is `<library>/<plugin.json id>`.
    pub id: String,
    /// The plugin's folder.
    pub dir: PathBuf,
    /// The open project's folder (from `host.init`, else `AGPU_PROJECT`; empty outside an editor).
    pub project: PathBuf,
    /// The plugin's plugin.json.
    pub manifest: Value,
}

impl PluginInfo {
    /// The library this plugin came with, or `None` for a plugin of the project itself.
    pub fn library(&self) -> Option<&str> {
        self.id.rsplit_once('/').map(|(library, _)| library)
    }
    /// The id as plugin.json says it, without the library.
    pub fn local_id(&self) -> &str {
        self.id.rsplit_once('/').map_or(self.id.as_str(), |(_, local)| local)
    }
    /// A project-relative path made absolute (an absolute one is returned as it is).
    pub fn project_path(&self, relative: impl AsRef<Path>) -> PathBuf {
        let relative = relative.as_ref();
        if relative.is_absolute() || self.project.as_os_str().is_empty() {
            return relative.to_path_buf();
        }
        self.project.join(relative)
    }
    /// A folder of this plugin's own inside the project, `<project>/.sgpu/plugins/<plugin id>/` (each `/`-part of
    /// the id a folder; made on first use, ignored by version control, safe to delete).
    pub fn cache_dir(&self) -> Result<PathBuf> {
        let mut path = if self.project.as_os_str().is_empty() {
            let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
            home.join(".cache").join("agpu").join("detached")
        } else {
            self.project.clone()
        };
        path.push(".sgpu");
        path.push("plugins");
        for part in self.id.split('/') {
            let safe: String = part.chars().map(|c| if c.is_ascii_alphanumeric() || "._-".contains(c) { c } else { '_' }).collect();
            path.push(if safe.is_empty() || safe == "." || safe == ".." { "_".to_string() } else { safe });
        }
        std::fs::create_dir_all(&path)?;
        Ok(path)
    }
}

fn decode<T: DeserializeOwned>(what: &str, value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|e| BusError::new("bad-params", format!("{what}: unexpected answer: {e}")))
}

fn field<T: DeserializeOwned>(what: &str, mut value: Value, key: &str) -> Result<T> {
    let inner = value.get_mut(key).map(Value::take).unwrap_or(Value::Null);
    decode(what, inner)
}

fn encode(value: impl Serialize) -> Result<Value> {
    serde_json::to_value(value).map_err(|e| BusError::new("bad-params", e.to_string()))
}

/// The typed structs that keep the editor's JSON beside their fields.
trait Raw {
    fn keep(&mut self, raw: Value);
}
macro_rules! raw {
    ($($name:ident),*) => {$(
        impl Raw for $name {
            fn keep(&mut self, raw: Value) {
                self.raw = raw;
            }
        }
    )*};
}
raw!(ComponentInfo, ComponentType, SaveResult, DirtyState, AssetEntry);

impl Raw for Entity {
    fn keep(&mut self, raw: Value) {
        if let Some(list) = raw.get("list").and_then(Value::as_array) {
            for (info, one) in self.list.iter_mut().zip(list) {
                info.raw = one.clone();
            }
        }
        self.raw = raw;
    }
}

fn typed<T: DeserializeOwned + Raw>(what: &str, value: Value) -> Result<T> {
    let mut made: T = decode(what, value.clone())?;
    made.keep(value);
    Ok(made)
}

fn typed_list<T: DeserializeOwned + Raw>(what: &str, mut value: Value, key: &str) -> Result<Vec<T>> {
    match value.get_mut(key).map(Value::take) {
        Some(Value::Array(rows)) => rows.into_iter().map(|row| typed(what, row)).collect(),
        Some(Value::Null) | None => Ok(Vec::new()),
        Some(_) => Err(BusError::new("bad-params", format!("{what}: unexpected answer: \"{key}\" is not an array"))),
    }
}

/// One argument of an editor command, as text: strings as they are, numbers and booleans as written, anything else
/// as compact JSON.
fn argument(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

/// Calls into the editor. Implemented by [`crate::Cx`] (inside a handler) and by [`Editor`] (anywhere, any thread).
/// Requests block the calling thread until the editor answers; the SDK keeps reading and serving meanwhile.
pub trait Api {
    /// A raw request: `request("scene.entities", json!({}))`, for methods newer than this SDK. The plugin's id is
    /// added to the params.
    fn request(&mut self, method: &str, params: Value) -> Result<Value>;
    /// A raw notification (no answer).
    fn send(&mut self, method: &str, params: Value);

    /// `editor.log.info / warn / error`: lines in the editor's console.
    fn log(&mut self) -> Log<'_>
    where
        Self: Sized,
    {
        Log(self)
    }
    /// `editor.scene`: entities and their components (needs `scene.read`; `scene.write` for what edits).
    fn scene(&mut self) -> Scene<'_>
    where
        Self: Sized,
    {
        Scene(self)
    }
    /// `editor.selection.get / set`.
    fn selection(&mut self) -> Selection<'_>
    where
        Self: Sized,
    {
        Selection(self)
    }
    /// `editor.commands.run`.
    fn commands(&mut self) -> Commands<'_>
    where
        Self: Sized,
    {
        Commands(self)
    }
    /// `editor.assets.list / get`: the project's files as the asset browser sees them (needs `assets.read`).
    fn assets(&mut self) -> Assets<'_>
    where
        Self: Sized,
    {
        Assets(self)
    }
    /// Calls a service another plugin provides (in any language); it must be listed under `uses` in plugin.json.
    fn call<R: DeserializeOwned>(&mut self, service: &str, method: &str, params: impl Serialize) -> Result<R>
    where
        Self: Sized,
    {
        let params = encode(params)?;
        let answer = self.request("bus.call", json!({"service": service, "method": method, "params": params}))?;
        decode(&format!("{service}.{method}"), answer)
    }
    /// The same for a method that may answer `{"pending": true, "job"}` (an asset source's `fetch`, an importer's
    /// `import`): waits for its result as the registry does, polling until it is done (at most ten minutes). With
    /// `job` (the job this code itself runs in) the other side's progress is passed on and a cancel is forwarded.
    fn call_job(&mut self, service: &str, method: &str, params: impl Serialize, job: Option<&Job>) -> Result<Value>
    where
        Self: Sized,
    {
        let answer: Value = self.call(service, method, params)?;
        if answer.get("pending").and_then(Value::as_bool) != Some(true) {
            return Ok(answer);
        }
        let theirs = answer.get("job").cloned().unwrap_or(Value::Null);
        let (started, mut pause) = (Instant::now(), Duration::from_millis(100));
        loop {
            let stop = if job.map_or(false, Job::cancelled) {
                Some(BusError::cancelled())
            } else if started.elapsed() > CALL_JOB_TIMEOUT {
                Some(BusError::new("timeout", format!("{service}.{method} did not finish in {} s", CALL_JOB_TIMEOUT.as_secs())))
            } else {
                None
            };
            if let Some(error) = stop {
                let _ = self.call::<Value>(service, "cancel", json!({"job": theirs}));
                return Err(error);
            }
            std::thread::sleep(pause);
            if started.elapsed() > Duration::from_secs(2) {
                pause = Duration::from_millis(500);
            }
            let polled: Value = self.call(service, "poll", json!({"job": theirs}))?;
            if polled.get("done").and_then(Value::as_bool) == Some(true) {
                return Ok(polled.get("result").cloned().unwrap_or(Value::Null));
            }
            if let (Some(job), Some(progress)) = (job, polled.get("progress").filter(|p| p.is_object())) {
                let number = |key: &str| progress.get(key).and_then(Value::as_f64).unwrap_or(0.0) as u64;
                job.progress(number("done"), number("total"), progress.get("message").and_then(Value::as_str).unwrap_or(""));
            }
        }
    }
    /// Publishes to a topic (plugin topics contain a `/`).
    fn publish(&mut self, topic: &str, data: impl Serialize)
    where
        Self: Sized,
    {
        let data = serde_json::to_value(data).unwrap_or(Value::Null);
        self.send("bus.publish", json!({"topic": topic, "data": data}));
    }
    /// Subscribes at run time; deliveries go to the handler registered with `Plugin::subscribe` for that topic.
    fn subscribe(&mut self, topic: &str) -> Result<()> {
        self.request("bus.subscribe", json!({"topic": topic})).map(drop)
    }
    /// Asks the editor to render a view again.
    fn invalidate(&mut self, view: &str) {
        self.send("ui.invalidate", json!({"view": view}));
    }
}

const CALL_JOB_TIMEOUT: Duration = Duration::from_secs(600);

pub struct Log<'a>(&'a mut dyn Api);
impl Log<'_> {
    pub fn info(&mut self, text: impl AsRef<str>) {
        self.write("info", text.as_ref());
    }
    pub fn warn(&mut self, text: impl AsRef<str>) {
        self.write("warn", text.as_ref());
    }
    pub fn error(&mut self, text: impl AsRef<str>) {
        self.write("error", text.as_ref());
    }
    fn write(&mut self, level: &str, text: &str) {
        self.0.send("log.write", json!({"level": level, "text": text}));
    }
}

/// Needs the `scene.read` capability (`scene.write` for everything that edits) in plugin.json. Every edit is one
/// undo step, applies to the running game and stays unsaved until [`Scene::save`].
pub struct Scene<'a>(&'a mut dyn Api);
impl Scene<'_> {
    pub fn entities(&mut self) -> Result<Vec<EntitySummary>> {
        let answer = self.0.request("scene.entities", json!({}))?;
        field("scene.entities", answer, "entities")
    }
    pub fn get(&mut self, entity: &EntityId) -> Result<Entity> {
        let answer = self.0.request("scene.get", json!({"entity": entity}))?;
        typed("scene.get", answer)
    }
    /// `changes` holds any of `name`, `position`, `component` + `field` + `value` (+ `ordinal`):
    /// `scene().set(&id, json!({"name": "Cube 2"}))`. One undoable step.
    pub fn set(&mut self, entity: &EntityId, changes: Value) -> Result<()> {
        let mut params = match changes {
            Value::Object(map) => map,
            _ => return Err(BusError::new("bad-params", "scene.set takes an object of changes")),
        };
        params.insert("entity".into(), entity.0.clone());
        self.0.request("scene.set", Value::Object(params)).map(drop)
    }
    pub fn rename(&mut self, entity: &EntityId, name: &str) -> Result<()> {
        self.set(entity, json!({"name": name}))
    }
    pub fn set_position(&mut self, entity: &EntityId, position: [f64; 3]) -> Result<()> {
        self.set(entity, json!({"position": position}))
    }
    /// One field of the first component of a type (v0's `scene.set`).
    pub fn set_field(&mut self, entity: &EntityId, component: &str, field: &str, value: impl Serialize) -> Result<()> {
        self.set(entity, json!({"component": component, "field": field, "value": encode(value)?}))
    }
    /// The same for the `ordinal`-th component of that type.
    pub fn set_field_of(&mut self, entity: &EntityId, component: &str, ordinal: usize, field: &str, value: impl Serialize) -> Result<()> {
        self.set(entity, json!({"component": component, "field": field, "ordinal": ordinal, "value": encode(value)?}))
    }

    /// Every component of an entity, in order.
    pub fn components(&mut self, entity: &EntityId) -> Result<Vec<ComponentInfo>> {
        let answer = self.0.request("scene.components", json!({"entity": entity}))?;
        typed_list("scene.components", answer, "components")
    }
    /// Every component type of the project.
    pub fn component_types(&mut self) -> Result<Vec<ComponentType>> {
        let answer = self.0.request("scene.componentTypes", json!({}))?;
        typed_list("scene.componentTypes", answer, "types")
    }
    /// Adds a component with the type's defaults at the end of the entity's list; returns its index.
    pub fn add_component(&mut self, entity: &EntityId, type_name: &str) -> Result<usize> {
        self.add_component_with(entity, type_name, Value::Null, None)
    }
    /// The same with `values` (an object: property -> value) and a place in the list.
    pub fn add_component_with(&mut self, entity: &EntityId, type_name: &str, values: Value, index: Option<usize>) -> Result<usize> {
        let mut params = Map::new();
        params.insert("entity".into(), entity.0.clone());
        params.insert("type".into(), type_name.into());
        if values.as_object().map_or(false, |v| !v.is_empty()) {
            params.insert("values".into(), values);
        }
        if let Some(index) = index {
            params.insert("index".into(), index.into());
        }
        let answer = self.0.request("scene.addComponent", Value::Object(params))?;
        field("scene.addComponent", answer, "index")
    }
    /// `component`: the index (`1`), the type (`"Spinner"`), or [`Component::of`] with an ordinal.
    pub fn remove_component(&mut self, entity: &EntityId, component: impl Into<Component>) -> Result<()> {
        let mut params = Map::new();
        params.insert("entity".into(), entity.0.clone());
        component.into().put(&mut params);
        self.0.request("scene.removeComponent", Value::Object(params)).map(drop)
    }
    /// `set_component(&id, "Spinner", "Speed", 480)`. The field `"enabled"` turns the component on / off.
    pub fn set_component(&mut self, entity: &EntityId, component: impl Into<Component>, field: &str, value: impl Serialize) -> Result<()> {
        let mut params = Map::new();
        params.insert("entity".into(), entity.0.clone());
        component.into().put(&mut params);
        params.insert("field".into(), field.into());
        params.insert("value".into(), encode(value)?);
        self.0.request("scene.setComponent", Value::Object(params)).map(drop)
    }
    /// Several fields at once: `set_component_values(&id, 0, json!({"Speed": 1, "enabled": false}))`.
    pub fn set_component_values(&mut self, entity: &EntityId, component: impl Into<Component>, values: Value) -> Result<()> {
        if !values.is_object() {
            return Err(BusError::new("bad-params", "values: an object is needed"));
        }
        let mut params = Map::new();
        params.insert("entity".into(), entity.0.clone());
        component.into().put(&mut params);
        params.insert("values".into(), values);
        self.0.request("scene.setComponent", Value::Object(params)).map(drop)
    }
    pub fn move_component(&mut self, entity: &EntityId, index: usize, to: usize) -> Result<()> {
        self.0.request("scene.moveComponent", json!({"entity": entity, "index": index, "to": to})).map(drop)
    }
    /// Returns the new entity's id.
    pub fn create_entity(&mut self, entity: NewEntity) -> Result<EntityId> {
        let answer = self.0.request("scene.createEntity", encode(entity)?)?;
        field("scene.createEntity", answer, "id")
    }
    pub fn delete_entity(&mut self, entity: &EntityId) -> Result<()> {
        self.0.request("scene.deleteEntity", json!({"entity": entity})).map(drop)
    }
    pub fn delete_entities(&mut self, entities: &[EntityId]) -> Result<()> {
        self.0.request("scene.deleteEntity", json!({"entities": entities})).map(drop)
    }
    /// Returns the copy's id.
    pub fn duplicate_entity(&mut self, entity: &EntityId) -> Result<EntityId> {
        let answer = self.0.request("scene.duplicateEntity", json!({"entity": entity}))?;
        field("scene.duplicateEntity", answer, "id")
    }
    /// Writes the scene file.
    pub fn save(&mut self) -> Result<SaveResult> {
        let answer = self.0.request("scene.save", json!({}))?;
        typed("scene.save", answer)
    }
    pub fn is_dirty(&mut self) -> Result<DirtyState> {
        let answer = self.0.request("scene.isDirty", json!({}))?;
        typed("scene.isDirty", answer)
    }
}

/// Needs the `assets.read` capability in plugin.json.
pub struct Assets<'a>(&'a mut dyn Api);
impl Assets<'_> {
    pub fn list(&mut self, query: AssetQuery) -> Result<AssetList> {
        let answer = self.0.request("assets.list", encode(query)?)?;
        let total = answer.get("total").and_then(Value::as_u64).unwrap_or(0);
        Ok(AssetList { assets: typed_list("assets.list", answer.clone(), "assets")?, total, raw: answer })
    }
    /// One asset by its project-relative path; `not-found` otherwise.
    pub fn get(&mut self, path: &str) -> Result<AssetEntry> {
        let answer = self.0.request("assets.get", json!({"path": path}))?;
        typed("assets.get", answer)
    }
}

pub struct Selection<'a>(&'a mut dyn Api);
impl Selection<'_> {
    pub fn get(&mut self) -> Result<Vec<EntityId>> {
        let answer = self.0.request("selection.get", json!({}))?;
        field("selection.get", answer, "entities")
    }
    pub fn set(&mut self, entities: &[EntityId]) -> Result<()> {
        self.0.request("selection.set", json!({"entities": entities})).map(drop)
    }
}

pub struct Commands<'a>(&'a mut dyn Api);
impl Commands<'_> {
    /// A plugin's command by its id, or one of the editor's own with its arguments after the id.
    pub fn run(&mut self, command: &str) -> Result<()> {
        self.0.request("commands.run", json!({"command": command})).map(drop)
    }
    /// The arguments are joined to the id with spaces:
    /// `run_with("component.set", [json!(2), json!("Spinner"), json!("Speed"), json!(480)])`.
    pub fn run_with(&mut self, command: &str, arguments: impl IntoIterator<Item = Value>) -> Result<()> {
        let mut line = command.to_string();
        for one in arguments {
            line.push(' ');
            line.push_str(&argument(&one));
        }
        self.run(&line)
    }
}

/// A handle to the editor that is not tied to a handler: clone it into threads the plugin starts.
#[derive(Clone)]
pub struct Editor {
    pub(crate) conn: Arc<Conn>,
}

impl Editor {
    /// Who this plugin is and where it lives.
    pub fn plugin(&self) -> PluginInfo {
        self.conn.plugin()
    }
}

impl Api for Editor {
    fn request(&mut self, method: &str, params: Value) -> Result<Value> {
        self.conn.request(method, params)
    }
    fn send(&mut self, method: &str, params: Value) {
        self.conn.notify(method, params);
    }
}
