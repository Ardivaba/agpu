//! Typed access to the editor: the same methods on a handler's [`crate::Cx`] and on a free [`Editor`] handle.
use crate::conn::Conn;
use crate::{BusError, Result};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::sync::Arc;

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
    /// Component name -> its fields.
    #[serde(default)]
    pub components: Map<String, Value>,
}

fn decode<T: DeserializeOwned>(what: &str, value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|e| BusError::new("bad-params", format!("{what}: unexpected answer: {e}")))
}

fn field<T: DeserializeOwned>(what: &str, mut value: Value, key: &str) -> Result<T> {
    let inner = value.get_mut(key).map(Value::take).unwrap_or(Value::Null);
    decode(what, inner)
}

/// Calls into the editor. Implemented by [`crate::Cx`] (inside a handler) and by [`Editor`] (anywhere, any thread).
/// Requests block the calling thread until the editor answers; the SDK keeps reading and serving meanwhile.
pub trait Api {
    /// A raw request: `request("scene.entities", json!({}))`. The plugin's id is added to the params.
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
    /// `editor.scene.entities / get / set`.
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
    /// Calls a service another plugin provides (in any language); it must be listed under `uses` in plugin.json.
    fn call<R: DeserializeOwned>(&mut self, service: &str, method: &str, params: impl Serialize) -> Result<R>
    where
        Self: Sized,
    {
        let params = serde_json::to_value(params).map_err(|e| BusError::new("bad-params", e.to_string()))?;
        let answer = self.request("bus.call", json!({"service": service, "method": method, "params": params}))?;
        decode(&format!("{service}.{method}"), answer)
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

pub struct Scene<'a>(&'a mut dyn Api);
impl Scene<'_> {
    /// Needs the `scene.read` capability.
    pub fn entities(&mut self) -> Result<Vec<EntitySummary>> {
        let answer = self.0.request("scene.entities", json!({}))?;
        field("scene.entities", answer, "entities")
    }
    /// Needs `scene.read`.
    pub fn get(&mut self, entity: &EntityId) -> Result<Entity> {
        let answer = self.0.request("scene.get", json!({"entity": entity}))?;
        decode("scene.get", answer)
    }
    /// Needs `scene.write`. `changes` holds any of `name`, `position`, `component` + `field` + `value`:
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
    pub fn set_field(&mut self, entity: &EntityId, component: &str, field: &str, value: impl Serialize) -> Result<()> {
        let value = serde_json::to_value(value).map_err(|e| BusError::new("bad-params", e.to_string()))?;
        self.set(entity, json!({"component": component, "field": field, "value": value}))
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
    pub fn run(&mut self, command: &str) -> Result<()> {
        self.0.request("commands.run", json!({"command": command})).map(drop)
    }
}

/// A handle to the editor that is not tied to a handler: clone it into threads the plugin starts.
#[derive(Clone)]
pub struct Editor {
    pub(crate) conn: Arc<Conn>,
}

impl Api for Editor {
    fn request(&mut self, method: &str, params: Value) -> Result<Value> {
        self.conn.request(method, params)
    }
    fn send(&mut self, method: &str, params: Value) {
        self.conn.notify(method, params);
    }
}
