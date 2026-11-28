//! The words of the contract (`editor-rs/CONTRACT.md`, "Asset sources and importers (v0.1)") as Rust types, and
//! [`Backend`]: the one thing the registry needs from a bus.

use agpu_bus::BusError;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::PathBuf;

pub type Result<T> = std::result::Result<T, BusError>;

/// The error code of a cancelled job or operation.
pub const CANCELLED: &str = "cancelled";

/// Raw formats the engine reads as they are: the built-in `copy` importer warns on anything else.
pub const NATIVE_FORMATS: &[&str] = &["glb", "gltf", "obj", "png", "jpg", "jpeg", "tga", "bmp", "psd", "gif", "hdr", "wav", "mp3", "flac", "ogg", "sound", "glsl", "gs", "json"];

/// The name of the built-in importer that copies a raw file unchanged.
pub const COPY: &str = "copy";

/// A plugin as the registry sees it: its id and `plugin.json` with every member.
#[derive(Debug, Clone)]
pub struct PluginDecl {
    pub id: String,
    pub dir: PathBuf,
    pub manifest: Value,
}

/// What the registry needs from a bus: who is there, and a way to call a service and wait for the answer.
/// Implemented for the hub ([`crate::hub::HubBackend`]) and by in-process test doubles.
pub trait Backend: Send + Sync {
    fn plugins(&self) -> Vec<PluginDecl>;
    fn call(&self, service: &str, method: &str, params: Value) -> Result<Value>;
    /// Announces on a bus topic (`assets/progress`). Default: nobody listens.
    fn publish(&self, _topic: &str, _data: &Value) {}
}

/// One entry of a plugin's `assetSources`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct KindDecl {
    pub kind: String,
    #[serde(default)]
    pub title: String,
    pub service: String,
    #[serde(default)]
    pub locations: Vec<String>,
    #[serde(default)]
    pub options: Value,
    #[serde(default)]
    pub conformance: Value,
    /// The plugin that offers it (filled by the registry).
    #[serde(default)]
    pub plugin: String,
}

/// One entry of a plugin's `importers`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ImporterDecl {
    pub id: String,
    #[serde(default)]
    pub title: String,
    pub service: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub formats: Vec<String>,
    #[serde(default)]
    pub produces: String,
    #[serde(default)]
    pub priority: i64,
    #[serde(default)]
    pub conformance: Value,
    #[serde(default)]
    pub plugin: String,
}

impl ImporterDecl {
    /// `<plugin id>/<importer id>`: the name in `agpu.json` overrides and in the lock.
    pub fn name(&self) -> String {
        format!("{}/{}", self.plugin, self.id)
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct License {
    #[serde(default)]
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// Absent = not stated (treated as redistributable, shown as "not stated").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub redistributable: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attribution: Option<String>,
}

impl License {
    pub fn from_value(v: &Value) -> Option<License> {
        match v {
            Value::String(id) if !id.is_empty() => Some(License { id: id.clone(), ..License::default() }),
            Value::Object(_) => serde_json::from_value(v.clone()).ok(),
            _ => None,
        }
    }
}

/// An item of a source, as `list` and `describe` give it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Item {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub path: String,
    #[serde(default, rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub format: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(default, rename = "dependsOn", skip_serializing_if = "Vec::is_empty")]
    pub depends_on: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<Value>,
    /// Filled by the registry: the project file this item was imported as (its main asset).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub imported: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Folder {
    pub path: String,
    #[serde(default)]
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u64>,
}

/// The answer of `list`, with the registry's marks.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Listing {
    #[serde(default)]
    pub items: Vec<Item>,
    #[serde(default)]
    pub folders: Vec<Folder>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
    /// True when the source could not be reached and this is the listing remembered from last time.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cached: bool,
}

/// The answer of `open`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Opened {
    pub handle: String,
    #[serde(default)]
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub counts: Option<Value>,
}

/// One raw file a `fetch` wrote.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Fetched {
    pub id: String,
    pub path: String,
    #[serde(default)]
    pub format: String,
    #[serde(default = "main_role")]
    pub role: String,
}

fn main_role() -> String {
    "main".into()
}

/// Checks a token of the contract: a kind, a format.
pub fn is_token(s: &str, extra: &str) -> bool {
    let mut chars = s.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit()) && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || extra.contains(c))
}

/// Reads a typed answer, naming the method when the shape is wrong.
pub fn parse<T: serde::de::DeserializeOwned>(what: &str, value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|e| BusError::plugin_error(format!("{what} answered a wrong shape: {e}")))
}

pub fn progress(op: &str, source: &str, item: Option<&str>, stage: &str, done: u64, total: u64, message: &str) -> Value {
    let mut v = json!({ "op": op, "source": source, "stage": stage, "done": done, "total": total });
    if let Some(item) = item {
        v["item"] = json!(item);
    }
    if !message.is_empty() {
        v["message"] = json!(message);
    }
    v
}
