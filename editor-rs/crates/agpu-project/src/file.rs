//! `agpu.json`: the one file of a project or a library. Read and written here and nowhere else.

use crate::json::{self, Json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const FILE_NAME: &str = "agpu.json";

/// `[a-z0-9][a-z0-9._-]*`: a library's name, a source's id.
pub fn is_slug(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
        && !name.contains("..")
}

/// Where a library comes from: the value of a `libraries` member.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Spec {
    /// `path:<dir>`: used in place. Relative to the folder of the `agpu.json` that says it, absolute, or `~/`.
    Path(String),
    /// Only a name (`*`, or an entry of a list): the nearest copy of it (crate::shelf).
    Named,
    /// `git:<url>[#<tag | branch | commit>]`: fetched into the per-user cache and pinned in `agpu.lock`.
    Git { url: String, rev: Option<String> },
}

impl Spec {
    pub fn parse(text: &str) -> Result<Spec, String> {
        let text = text.trim();
        if text == "*" {
            return Ok(Spec::Named);
        }
        if let Some(path) = text.strip_prefix("path:") {
            if path.is_empty() {
                return Err("`path:` needs a folder".into());
            }
            return Ok(Spec::Path(path.to_string()));
        }
        if let Some(rest) = text.strip_prefix("git:") {
            let (url, rev) = match rest.rsplit_once('#') {
                Some((url, rev)) if !rev.is_empty() => (url, Some(rev.to_string())),
                Some((url, _)) => (url, None),
                None => (rest, None),
            };
            if url.is_empty() {
                return Err("`git:` needs a repository URL".into());
            }
            return Ok(Spec::Git { url: url.to_string(), rev });
        }
        Err(format!("`{text}` is not a library source: write `*` (a library of this machine, by name), `path:<folder>` or `git:<url>[#<tag, branch or commit>]`"))
    }
}

impl std::fmt::Display for Spec {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Spec::Named => write!(f, "*"),
            Spec::Path(path) => write!(f, "path:{path}"),
            Spec::Git { url, rev: Some(rev) } => write!(f, "git:{url}#{rev}"),
            Spec::Git { url, rev: None } => write!(f, "git:{url}"),
        }
    }
}

/// One entry of `sources` (owner: the asset-source registry). Members this crate does not know stay in `extra`.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct SourceMount {
    pub id: String,
    pub kind: String,
    /// As written: a path (absolute, `~/`, relative to the project) or a URL.
    pub location: String,
    pub options: Option<serde_json::Value>,
    pub license: Option<serde_json::Value>,
    pub extra: serde_json::Map<String, serde_json::Value>,
}

impl SourceMount {
    fn from_json(entry: &Json) -> Option<SourceMount> {
        let text = |key: &str| entry.get(key).and_then(Json::as_str).unwrap_or("").to_string();
        let mut mount = SourceMount { id: text("id"), kind: text("kind"), location: text("location"), ..Default::default() };
        for (key, value) in entry.as_object()? {
            match key.as_str() {
                "id" | "kind" | "location" => {}
                "options" => mount.options = Some(value.to_value()),
                "license" => mount.license = Some(value.to_value()),
                other => drop(mount.extra.insert(other.to_string(), value.to_value())),
            }
        }
        Some(mount)
    }

    fn to_json(&self) -> Json {
        let mut members = vec![("id".to_string(), json::str(&self.id)), ("kind".to_string(), json::str(&self.kind)), ("location".to_string(), json::str(&self.location))];
        if let Some(options) = &self.options {
            members.push(("options".into(), Json::from_value(options)));
        }
        if let Some(license) = &self.license {
            members.push(("license".into(), Json::from_value(license)));
        }
        members.extend(self.extra.iter().map(|(k, v)| (k.clone(), Json::from_value(v))));
        Json::Obj(members)
    }
}

/// An `agpu.json`, of a project or of a library. Changes keep member order and members this crate does not know.
#[derive(Debug, Clone)]
pub struct ProjectFile {
    /// The folder that holds (or will hold) the file.
    pub dir: PathBuf,
    /// False when there is no file on disk: an empty document that `save` creates.
    pub exists: bool,
    doc: Json,
}

impl ProjectFile {
    pub fn path(&self) -> PathBuf {
        self.dir.join(FILE_NAME)
    }

    /// Reads `<dir>/agpu.json`. A missing file is an empty document (a project without one keeps working).
    pub fn load(dir: &Path) -> Result<ProjectFile, String> {
        let path = dir.join(FILE_NAME);
        let text = match std::fs::read_to_string(&path) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(ProjectFile { dir: dir.to_path_buf(), exists: false, doc: Json::Obj(Vec::new()) }),
            Err(e) => return Err(format!("{}: {e}", path.display())),
        };
        Self::parse(dir, &text).map_err(|e| format!("{}: {e}", path.display()))
    }

    pub fn parse(dir: &Path, text: &str) -> Result<ProjectFile, String> {
        let doc = Json::parse(text.trim_start_matches('\u{feff}'))?;
        if doc.as_object().is_none() {
            return Err("the document must be an object".into());
        }
        if doc.get("libraries").is_some_and(|v| v.as_object().is_none() && !v.as_array().is_some_and(|a| a.iter().all(|e| e.as_str().is_some()))) {
            return Err("`libraries` must be a list of names, or an object of name: source".into());
        }
        for (key, what) in [("importers", "an object of format: service")] {
            if doc.get(key).is_some_and(|v| v.as_object().is_none()) {
                return Err(format!("`{key}` must be {what}"));
            }
        }
        if doc.get("sources").is_some_and(|v| v.as_array().is_none()) {
            return Err("`sources` must be an array".into());
        }
        Ok(ProjectFile { dir: dir.to_path_buf(), exists: true, doc })
    }

    /// Writes the file when its text differs from what is on disk.
    pub fn save(&mut self) -> Result<(), String> {
        let path = self.path();
        let text = self.doc.pretty();
        if std::fs::read_to_string(&path).is_ok_and(|old| old == text) {
            return Ok(());
        }
        std::fs::write(&path, text).map_err(|e| format!("{}: {e}", path.display()))?;
        self.exists = true;
        Ok(())
    }

    pub fn text(&self) -> String {
        self.doc.pretty()
    }

    fn string(&self, key: &str) -> Option<&str> {
        self.doc.get(key).and_then(Json::as_str)
    }

    /// `name`, or `None` when the file has none.
    pub fn name(&self) -> Option<&str> {
        self.string("name").filter(|n| !n.is_empty())
    }

    /// `name`, else the folder's name.
    pub fn display_name(&self) -> String {
        match self.name() {
            Some(name) => name.to_string(),
            None => self.dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "project".into()),
        }
    }

    pub fn version(&self) -> &str {
        self.string("version").unwrap_or("")
    }

    pub fn description(&self) -> &str {
        self.string("description").unwrap_or("")
    }

    pub fn license(&self) -> &str {
        self.string("license").unwrap_or("")
    }

    pub fn set_string(&mut self, key: &str, value: &str) {
        self.doc.set(key, json::str(value));
    }

    /// `libraries` in the file's order: name and the source as written (not yet checked).
    pub fn libraries(&self) -> Vec<(String, String)> {
        if let Some(names) = self.doc.get("libraries").and_then(Json::as_array) {
            return names.iter().filter_map(|n| Some((n.as_str()?.to_string(), "*".to_string()))).collect();
        }
        let members = self.doc.get("libraries").and_then(Json::as_object).unwrap_or(&[]);
        members.iter().map(|(name, spec)| (name.clone(), spec.as_str().unwrap_or("").to_string())).collect()
    }

    pub fn library(&self, name: &str) -> Option<String> {
        self.libraries().into_iter().find(|(n, _)| n == name).map(|(_, spec)| spec)
    }

    /// Adds or replaces one library.
    pub fn set_library(&mut self, name: &str, spec: &Spec) {
        let listed: Option<Vec<String>> = self.doc.get("libraries").and_then(Json::as_array).map(|a| a.iter().filter_map(|n| n.as_str().map(str::to_string)).collect());
        let listed = if listed.is_none() && self.libraries().is_empty() && *spec == Spec::Named { Some(Vec::new()) } else { listed };
        if let Some(mut names) = listed {
            if *spec == Spec::Named {
                if !names.iter().any(|n| n == name) {
                    names.push(name.to_string());
                }
                return self.doc.set("libraries", Json::Arr(names.iter().map(json::str).collect()));
            }
            self.doc.set("libraries", Json::Obj(names.into_iter().map(|n| (n, json::str("*"))).collect()));
        }
        self.doc.entry("libraries", Json::Obj(Vec::new())).set(name, json::str(spec.to_string()));
    }

    pub fn remove_library(&mut self, name: &str) -> bool {
        if let Some(names) = self.doc.get("libraries").and_then(Json::as_array) {
            let left: Vec<Json> = names.iter().filter(|n| n.as_str() != Some(name)).cloned().collect();
            let removed = left.len() != names.len();
            self.doc.set("libraries", Json::Arr(left));
            return removed;
        }
        self.doc.entry("libraries", Json::Obj(Vec::new())).remove(name).is_some()
    }

    // ---- sources and importer overrides (owner: the asset-source registry) ----

    pub fn sources(&self) -> Vec<SourceMount> {
        self.doc.get("sources").and_then(Json::as_array).unwrap_or(&[]).iter().filter_map(SourceMount::from_json).collect()
    }

    /// Appends a source. Fails when the id is not a slug or is taken.
    pub fn add_source(&mut self, mount: SourceMount) -> Result<(), String> {
        if !is_slug(&mount.id) {
            return Err(format!("`{}` is not a source id: lowercase letters, digits, `.`, `_`, `-`", mount.id));
        }
        if self.sources().iter().any(|s| s.id == mount.id) {
            return Err(format!("the project already has a source `{}`", mount.id));
        }
        let Json::Arr(list) = self.doc.entry("sources", Json::Arr(Vec::new())) else { return Err("`sources` must be an array".into()) };
        list.push(mount.to_json());
        Ok(())
    }

    /// Replaces the entry with the same id (its place kept), or appends.
    pub fn set_source(&mut self, mount: SourceMount) {
        if let Json::Arr(list) = self.doc.entry("sources", Json::Arr(Vec::new())) {
            match list.iter_mut().find(|e| e.get("id").and_then(Json::as_str) == Some(&mount.id)) {
                Some(entry) => *entry = mount.to_json(),
                None => list.push(mount.to_json()),
            }
        }
    }

    pub fn remove_source(&mut self, id: &str) -> bool {
        match self.doc.entry("sources", Json::Arr(Vec::new())) {
            Json::Arr(list) => {
                let before = list.len();
                list.retain(|e| e.get("id").and_then(Json::as_str) != Some(id));
                list.len() != before
            }
            _ => false,
        }
    }

    pub fn set_sources(&mut self, mounts: &[SourceMount]) {
        self.doc.set("sources", Json::Arr(mounts.iter().map(SourceMount::to_json).collect()));
    }

    /// `importers`: format -> importer service.
    pub fn importers(&self) -> BTreeMap<String, String> {
        let members = self.doc.get("importers").and_then(Json::as_object).unwrap_or(&[]);
        members.iter().filter_map(|(format, service)| Some((format.clone(), service.as_str()?.to_string()))).collect()
    }

    /// Sets the importer of a format; `None` removes the override.
    pub fn set_importer(&mut self, format: &str, service: Option<&str>) {
        let importers = self.doc.entry("importers", Json::Obj(Vec::new()));
        match service {
            Some(service) => importers.set(format, json::str(service)),
            None => drop(importers.remove(format)),
        }
    }

    /// Any other member, for readers with needs of their own.
    pub fn get(&self, key: &str) -> Option<serde_json::Value> {
        self.doc.get(key).map(Json::to_value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn specs() {
        assert_eq!(Spec::parse("path:../lib").unwrap(), Spec::Path("../lib".into()));
        assert_eq!(Spec::parse("git:https://x/y.git#v1").unwrap(), Spec::Git { url: "https://x/y.git".into(), rev: Some("v1".into()) });
        assert_eq!(Spec::parse("git:/tmp/repo").unwrap(), Spec::Git { url: "/tmp/repo".into(), rev: None });
        assert_eq!(Spec::parse("git:https://x/y.git#v1").unwrap().to_string(), "git:https://x/y.git#v1");
        assert!(Spec::parse("npm:left-pad").unwrap_err().contains("path:<folder>"));
        assert!(is_slug("agpu-unitypackage") && is_slug("a.b_c-1") && !is_slug("My Lib") && !is_slug("") && !is_slug("-x") && !is_slug("a/b") && !is_slug("a..b"));
    }

    #[test]
    fn edits_keep_the_rest_of_the_file() {
        let text = r#"{
  "custom": {
    "z": 1,
    "a": 2
  },
  "name": "my-game",
  "sources": [
    {
      "id": "city",
      "kind": "unitypackage",
      "location": "~/City.unitypackage",
      "future": true
    }
  ],
  "libraries": {
    "zed": "path:../zed"
  }
}
"#;
        let mut file = ProjectFile::parse(Path::new("/p"), text).unwrap();
        assert_eq!(file.text(), text);
        assert_eq!(file.name(), Some("my-game"));
        file.set_library("alpha", &Spec::parse("git:https://x/alpha.git#v2").unwrap());
        file.add_source(SourceMount { id: "pack".into(), kind: "folder".into(), location: "../pack".into(), options: Some(serde_json::json!({ "deep": true })), ..Default::default() }).unwrap();
        assert!(file.add_source(SourceMount { id: "pack".into(), ..Default::default() }).unwrap_err().contains("already"));
        file.set_importer("fbx", Some("fbx-importer"));
        let out = file.text();
        assert!(out.starts_with("{\n  \"custom\": {\n    \"z\": 1,\n    \"a\": 2\n  },\n  \"name\": \"my-game\""));
        assert!(out.contains("\"future\": true"));
        assert_eq!(file.libraries(), [("zed".to_string(), "path:../zed".to_string()), ("alpha".to_string(), "git:https://x/alpha.git#v2".to_string())]);
        let sources = file.sources();
        assert_eq!(sources.len(), 2);
        assert_eq!(sources[0].extra["future"], serde_json::json!(true));
        assert_eq!(sources[1].options, Some(serde_json::json!({ "deep": true })));
        assert_eq!(file.importers()["fbx"], "fbx-importer");
        assert!(file.remove_source("city") && !file.remove_source("city") && file.remove_library("zed") && !file.remove_library("zed"));
        file.set_importer("fbx", None);
        assert!(file.importers().is_empty() && file.sources().len() == 1 && file.libraries().len() == 1);
    }

    #[test]
    fn a_missing_file_is_an_empty_project() {
        let dir = std::env::temp_dir().join(format!("agpu-project-nofile-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = ProjectFile::load(&dir).unwrap();
        assert!(!file.exists && file.libraries().is_empty() && file.sources().is_empty());
        assert!(ProjectFile::parse(&dir, "{ \"libraries\": [1] }").unwrap_err().contains("libraries"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
