//! `<project>/assets.lock`: what was imported, from where, through what, and what it produced. Commit it; with it
//! and the mounted sources every imported file can be made again (`asset restore`).

use crate::contract::{License, Result};
use agpu_bus::BusError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub const VERSION: u32 = 1;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct LockItem {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub path: String,
    #[serde(default, rename = "type")]
    pub kind: String,
}

/// A raw file as the source gave it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct RawFile {
    /// Relative to the item's raw folder in the cache.
    pub path: String,
    pub format: String,
    pub role: String,
    pub sha256: String,
    pub size: u64,
    /// Main files: the importer that handled it (`<plugin>/<id>` or `copy`) and its version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub importer: Option<String>,
    #[serde(default, rename = "importerVersion", skip_serializing_if = "Option::is_none")]
    pub importer_version: Option<String>,
}

/// A file the import produced in the project.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct OutFile {
    /// Project-relative, `/` separators.
    pub path: String,
    #[serde(default, rename = "type")]
    pub kind: String,
    pub sha256: String,
    pub size: u64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub main: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Entry {
    /// The mount's id, kind and location (as written in agpu.json) when the item was imported.
    pub source: String,
    pub kind: String,
    pub location: String,
    pub item: LockItem,
    /// False for an item that came in only because another one depends on it.
    #[serde(default)]
    pub requested: bool,
    #[serde(default, rename = "dependsOn", skip_serializing_if = "Vec::is_empty")]
    pub depends_on: Vec<String>,
    /// The source's revision at import time, when it gives one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    /// The item's own revision at import time, when the source gives one per item.
    #[serde(default, rename = "itemRevision", skip_serializing_if = "Option::is_none")]
    pub item_revision: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license: Option<License>,
    pub raw: Vec<RawFile>,
    /// The options the importers got.
    #[serde(default, skip_serializing_if = "is_empty_object")]
    pub options: Value,
    pub files: Vec<OutFile>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

fn is_empty_object(v: &Value) -> bool {
    v.is_null() || v.as_object().is_some_and(|o| o.is_empty())
}

impl Entry {
    /// The file that stands for the item (placed when the item is dragged into a scene).
    pub fn main_file(&self) -> Option<&OutFile> {
        self.files.iter().find(|f| f.main).or_else(|| self.files.first())
    }

    pub fn is(&self, source: &str, item: &str) -> bool {
        self.source == source && self.item.id == item
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Lock {
    pub version: u32,
    #[serde(default)]
    pub imports: Vec<Entry>,
}

pub fn file_of(project: &Path) -> PathBuf {
    project.join("assets.lock")
}

impl Lock {
    /// A project without the file has an empty lock.
    pub fn load(project: &Path) -> Result<Lock> {
        let path = file_of(project);
        match std::fs::read_to_string(&path) {
            Ok(text) => {
                let lock: Lock = serde_json::from_str(&text).map_err(|e| BusError::bad_params(format!("{}: {e}", path.display())))?;
                if lock.version > VERSION {
                    return Err(BusError::bad_params(format!("{}: version {} is newer than this editor understands ({VERSION})", path.display(), lock.version)));
                }
                Ok(lock)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Lock { version: VERSION, imports: Vec::new() }),
            Err(e) => Err(BusError::plugin_error(format!("{}: {e}", path.display()))),
        }
    }

    /// Entries sorted by source then item id, so the file diffs well. An empty lock removes the file.
    pub fn save(&mut self, project: &Path) -> Result<()> {
        let path = file_of(project);
        self.version = VERSION;
        self.imports.sort_by(|a, b| (&a.source, &a.item.id).cmp(&(&b.source, &b.item.id)));
        if self.imports.is_empty() {
            let _ = std::fs::remove_file(&path);
            return Ok(());
        }
        let mut text = serde_json::to_string_pretty(self).map_err(|e| BusError::plugin_error(e.to_string()))?;
        text.push('\n');
        let tmp = project.join(".assets.lock.tmp");
        std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, &path)).map_err(|e| BusError::plugin_error(format!("{}: {e}", path.display())))
    }

    pub fn find(&self, source: &str, item: &str) -> Option<&Entry> {
        self.imports.iter().find(|e| e.is(source, item))
    }

    /// The entry that produced a project file.
    pub fn owner(&self, rel: &str) -> Option<&Entry> {
        self.imports.iter().find(|e| e.files.iter().any(|f| f.path == rel))
    }

    pub fn put(&mut self, entry: Entry) {
        match self.imports.iter_mut().find(|e| e.is(&entry.source, &entry.item.id)) {
            Some(slot) => *slot = entry,
            None => self.imports.push(entry),
        }
    }

    pub fn remove(&mut self, source: &str, item: &str) -> Option<Entry> {
        let at = self.imports.iter().position(|e| e.is(source, item))?;
        Some(self.imports.remove(at))
    }

    /// Entries of other items that depend on this one.
    pub fn dependents(&self, source: &str, item: &str) -> Vec<&Entry> {
        self.imports.iter().filter(|e| e.source == source && e.item.id != item && e.depends_on.iter().any(|d| d == item)).collect()
    }
}
