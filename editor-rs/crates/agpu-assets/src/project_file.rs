//! What this crate reads and writes in the project's `agpu.json`: `sources` (the mounts), `importers` (which
//! importer handles a format) and `export` (extra include / exclude patterns of the export set).
//!
//! The file and its parser belong to **libraries** (`crates/agpu-project`: member order and unknown members are
//! kept on every write). This module is the only place of the crate that touches it.

use crate::contract::Result;
use agpu_bus::BusError;
use agpu_project::{ProjectFile, SourceMount};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// One entry of `sources`.
#[derive(Debug, Clone, PartialEq)]
pub struct Mount {
    pub id: String,
    pub kind: String,
    /// As written in the file (`~/...`, project-relative, absolute, or a URL).
    pub location: String,
    pub options: Value,
    pub license: Option<Value>,
}

impl Mount {
    pub fn to_value(&self) -> Value {
        let mut v = json!({ "id": self.id, "kind": self.kind, "location": self.location });
        if self.options.as_object().is_some_and(|o| !o.is_empty()) {
            v["options"] = self.options.clone();
        }
        if let Some(license) = &self.license {
            v["license"] = license.clone();
        }
        v
    }

    /// The location as a plugin gets it: a URL as it is, a path made absolute (`~/` = home, relative = from the project).
    pub fn resolved(&self, project: &Path) -> String {
        resolve_location(&self.location, project)
    }

    pub fn is_url(&self) -> bool {
        self.location.contains("://")
    }
}

pub fn resolve_location(location: &str, project: &Path) -> String {
    if location.contains("://") {
        return location.to_string();
    }
    let path = match (location.strip_prefix("~/"), std::env::var_os("HOME")) {
        (Some(rest), Some(home)) => PathBuf::from(home).join(rest),
        _ if Path::new(location).is_absolute() => PathBuf::from(location),
        _ => project.join(location),
    };
    // Tidied by its parts, not by the file system: the answer (and the cache key made from it) must be the same
    // whether or not the location exists right now.
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            std::path::Component::ParentDir => drop(out.pop()),
            std::path::Component::CurDir => {}
            other => out.push(other),
        }
    }
    out.to_string_lossy().into_owned()
}

pub fn file_of(project: &Path) -> PathBuf {
    project.join(agpu_project::FILE_NAME)
}

fn bad(project: &Path, message: impl std::fmt::Display) -> BusError {
    let message = message.to_string();
    let file = file_of(project).display().to_string();
    BusError::bad_params(if message.contains(&file) { message } else { format!("{file}: {message}") })
}

/// The document; a project without the file has an empty one.
fn load(project: &Path) -> Result<ProjectFile> {
    ProjectFile::load(project).map_err(|e| bad(project, e))
}

/// Every mount, in the file's order. A broken entry is an error that names it.
pub fn mounts(project: &Path) -> Result<Vec<Mount>> {
    let mut out: Vec<Mount> = Vec::new();
    for (i, m) in load(project)?.sources().into_iter().enumerate() {
        for (key, value) in [("id", &m.id), ("kind", &m.kind), ("location", &m.location)] {
            if value.is_empty() {
                return Err(bad(project, format!("sources[{i}]: `{key}` (a string) is required")));
            }
        }
        if out.iter().any(|o| o.id == m.id) {
            return Err(bad(project, format!("sources[{i}]: the id `{}` is used twice", m.id)));
        }
        out.push(Mount { id: m.id, kind: m.kind, location: m.location, options: m.options.unwrap_or_else(|| json!({})), license: m.license });
    }
    Ok(out)
}

pub fn add_mount(project: &Path, mount: &Mount) -> Result<()> {
    let mut file = load(project)?;
    let options = Some(mount.options.clone()).filter(|o| o.as_object().is_some_and(|o| !o.is_empty()));
    file.add_source(SourceMount { id: mount.id.clone(), kind: mount.kind.clone(), location: mount.location.clone(), options, license: mount.license.clone(), extra: Default::default() }).map_err(BusError::bad_params)?;
    file.save().map_err(|e| bad(project, e))
}

/// True when there was such a mount.
pub fn remove_mount(project: &Path, id: &str) -> Result<bool> {
    let mut file = load(project)?;
    if !file.remove_source(id) {
        return Ok(false);
    }
    file.save().map_err(|e| bad(project, e))?;
    Ok(true)
}

/// `"importers": { "<format>": "<plugin id>/<importer id>" | "copy" }`.
pub fn importer_overrides(project: &Path) -> Result<BTreeMap<String, String>> {
    Ok(load(project)?.importers().into_iter().map(|(format, importer)| (format.to_ascii_lowercase(), importer)).collect())
}

/// `None` removes the override.
pub fn set_importer(project: &Path, format: &str, importer: Option<&str>) -> Result<()> {
    let mut file = load(project)?;
    file.set_importer(&format.to_ascii_lowercase(), importer);
    file.save().map_err(|e| bad(project, e))
}

/// `"export": { "include": [pattern], "exclude": [pattern] }`: project-relative paths, `*` matches any run of
/// characters (also `/`); a pattern ending in `/` covers the folder.
pub fn export_patterns(project: &Path) -> Result<(Vec<String>, Vec<String>)> {
    let export = load(project)?.get("export").unwrap_or(Value::Null);
    let list = |key: &str| -> Vec<String> { export.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(|v| v.as_str().map(str::to_string)).collect() };
    Ok((list("include"), list("exclude")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mounts_round_trip_and_keep_the_rest() {
        let dir = std::env::temp_dir().join(format!("agpu-assets-pf-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(mounts(&dir).unwrap().is_empty(), "no file = no mounts");
        std::fs::write(file_of(&dir), "{ \"name\": \"g\", \"zeta\": 1, \"libraries\": { \"b\": \"path:../b\", \"a\": \"path:../a\" } }").unwrap();
        let mount = Mount { id: "pack".into(), kind: "folder".into(), location: "../pack".into(), options: json!({}), license: Some(json!({ "id": "CC0-1.0" })) };
        add_mount(&dir, &mount).unwrap();
        assert!(add_mount(&dir, &mount).is_err(), "a duplicate id is refused");
        assert_eq!(mounts(&dir).unwrap(), vec![mount.clone()]);
        set_importer(&dir, "txt", Some("p/upper")).unwrap();
        assert_eq!(importer_overrides(&dir).unwrap()["txt"], "p/upper");
        let text = std::fs::read_to_string(file_of(&dir)).unwrap();
        let order: Vec<usize> = ["\"name\"", "\"zeta\"", "\"libraries\"", "\"b\"", "\"a\"", "\"sources\"", "\"importers\""].iter().map(|k| text.find(k).unwrap()).collect();
        assert!(order.windows(2).all(|w| w[0] < w[1]), "member order is kept: {text}");
        assert!(text.ends_with("}\n"));
        assert!(remove_mount(&dir, "pack").unwrap());
        assert!(!remove_mount(&dir, "pack").unwrap());
        assert!(resolve_location("https://x/y", &dir).starts_with("https://"));
        assert!(Path::new(&resolve_location("sub/x", &dir)).is_absolute());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
