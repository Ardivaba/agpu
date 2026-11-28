//! The reference source and importer of the tests, in process: a folder of files as the source, an importer that
//! upper-cases `.txt` files. The same two exist as a bus plugin in `tests/refplugin` (Python, reference host).
//!
//! The source: every file under the folder is an item (id = its path relative to the folder; `LICENSE.json` and
//! dot files are not items). A text file whose first line is `#needs a.txt b.txt` depends on those items. A file
//! whose name contains `slow` is fetched as a pending job that needs three polls.
#![allow(dead_code)]

use agpu_assets::contract::{Backend, PluginDecl, Result};
use agpu_bus::BusError;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Default)]
pub struct RefBackend {
    handles: Mutex<HashMap<String, PathBuf>>,
    jobs: Mutex<HashMap<String, (u32, Value, bool)>>,
    next: AtomicU64,
    /// The importer's declared version (change it to see `importer-changed`).
    pub version: Mutex<String>,
    /// The plugin's own version (change it to see per-item caches such as thumbnails asked again).
    pub plugin_version: Mutex<String>,
    /// Every call as `service.method`.
    pub calls: Mutex<Vec<String>>,
    /// Topics published by the registry.
    pub published: Mutex<Vec<Value>>,
    /// False: the plugin is "not running" (no kinds, no importers).
    pub offline: Mutex<bool>,
}

impl RefBackend {
    pub fn new() -> RefBackend {
        RefBackend { version: Mutex::new("1".into()), plugin_version: Mutex::new("0.1.0".into()), ..RefBackend::default() }
    }

    pub fn count(&self, call: &str) -> usize {
        self.calls.lock().unwrap().iter().filter(|c| *c == call).count()
    }

    fn root(&self, params: &Value) -> Result<PathBuf> {
        let handle = params["handle"].as_str().unwrap_or("");
        self.handles.lock().unwrap().get(handle).cloned().ok_or_else(|| BusError::not_found(format!("unknown handle `{handle}`")))
    }

    fn item(root: &Path, id: &str) -> Result<Value> {
        let path = root.join(id);
        if !path.is_file() {
            return Err(BusError::not_found(format!("no item `{id}`")));
        }
        let name = path.file_stem().unwrap().to_string_lossy().into_owned();
        let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        let folder = id.rsplit_once('/').map(|(f, _)| f).unwrap_or("");
        let mut depends: Vec<String> = Vec::new();
        if ext == "txt" {
            if let Some(needs) = std::fs::read_to_string(&path).unwrap_or_default().lines().next().and_then(|l| l.strip_prefix("#needs ")) {
                depends = needs.split_whitespace().map(str::to_string).collect();
            }
        }
        let kind = match ext.as_str() {
            "txt" => "text",
            "png" => "texture",
            _ => "other",
        };
        Ok(json!({ "id": id, "name": name, "path": folder, "type": kind, "format": ext, "size": path.metadata().map(|m| m.len()).unwrap_or(0), "dependsOn": depends }))
    }

    fn walk(root: &Path, dir: &Path, deep: bool, items: &mut Vec<String>, folders: &mut Vec<String>) {
        let mut entries: Vec<PathBuf> = std::fs::read_dir(dir).map(|rd| rd.flatten().map(|e| e.path()).collect()).unwrap_or_default();
        entries.sort();
        for path in entries {
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            let rel = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            if name.starts_with('.') || name == "LICENSE.json" {
                continue;
            }
            if path.is_dir() {
                folders.push(rel);
                if deep {
                    Self::walk(root, &path, deep, items, folders);
                }
            } else {
                items.push(rel);
            }
        }
    }

    fn revision(root: &Path) -> String {
        let (mut items, mut folders) = (Vec::new(), Vec::new());
        Self::walk(root, root, true, &mut items, &mut folders);
        let text: String = items.iter().map(|i| format!("{i}:{}\n", agpu_assets::hash::file(&root.join(i)).unwrap_or_default())).collect();
        agpu_assets::hash::key(&text)
    }

    fn source(&self, method: &str, p: &Value) -> Result<Value> {
        match method {
            "open" => {
                let root = PathBuf::from(p["location"].as_str().ok_or_else(|| BusError::bad_params("`location` is required"))?);
                if !root.is_dir() {
                    return Err(BusError::unavailable(format!("{} is not a folder", root.display())));
                }
                if !Path::new(p["cache"].as_str().unwrap_or("")).is_dir() {
                    return Err(BusError::bad_params("`cache` must be an existing folder"));
                }
                let handle = format!("h{}", self.next.fetch_add(1, Ordering::Relaxed));
                self.handles.lock().unwrap().insert(handle.clone(), root.clone());
                let (mut items, mut folders) = (Vec::new(), Vec::new());
                Self::walk(&root, &root, true, &mut items, &mut folders);
                let mut answer = json!({ "handle": handle, "title": root.file_name().unwrap().to_string_lossy(), "revision": Self::revision(&root), "counts": { "items": items.len() } });
                if let Ok(text) = std::fs::read_to_string(root.join("LICENSE.json")) {
                    answer["license"] = serde_json::from_str(&text).unwrap();
                }
                Ok(answer)
            }
            "list" => {
                let root = self.root(p)?;
                let path = p["path"].as_str().unwrap_or("");
                let query = p["query"].as_str().map(str::to_ascii_lowercase);
                let (mut ids, mut folders) = (Vec::new(), Vec::new());
                Self::walk(&root, &root.join(path), query.is_some(), &mut ids, &mut folders);
                let mut items: Vec<Value> = ids.iter().map(|id| Self::item(&root, id)).collect::<Result<_>>()?;
                if let Some(query) = &query {
                    items.retain(|i| i["name"].as_str().unwrap().to_ascii_lowercase().contains(query));
                    folders.clear();
                }
                if let Some(types) = p["types"].as_array() {
                    items.retain(|i| types.contains(&i["type"]));
                }
                let start: usize = p["cursor"].as_str().and_then(|c| c.parse().ok()).unwrap_or(0);
                let limit = p["limit"].as_u64().unwrap_or(200) as usize;
                let end = (start + limit).min(items.len());
                let mut answer = json!({ "items": items[start.min(end)..end], "folders": folders.iter().map(|f| json!({ "path": f, "name": f.rsplit('/').next() })).collect::<Vec<_>>() });
                if end < items.len() {
                    answer["next"] = json!(end.to_string());
                }
                Ok(answer)
            }
            "describe" => {
                let root = self.root(p)?;
                let mut item = Self::item(&root, p["id"].as_str().unwrap_or(""))?;
                item["metadata"] = json!({ "from": "reference" });
                Ok(item)
            }
            "thumbnail" => {
                let root = self.root(p)?;
                let id = p["id"].as_str().unwrap_or("");
                if !id.ends_with(".png") {
                    Self::item(&root, id)?;
                    return Ok(json!({ "path": null }));
                }
                let out = Path::new(p["into"].as_str().unwrap()).join("thumb.png");
                std::fs::copy(root.join(id), &out).map_err(|e| BusError::plugin_error(e.to_string()))?;
                Ok(json!({ "path": out }))
            }
            "fetch" => {
                let root = self.root(p)?;
                let into = PathBuf::from(p["into"].as_str().unwrap());
                let mut files = Vec::new();
                let mut slow = false;
                for id in p["ids"].as_array().unwrap() {
                    let id = id.as_str().unwrap();
                    Self::item(&root, id)?;
                    slow |= id.contains("slow");
                    let dest = into.join(id);
                    std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
                    std::fs::copy(root.join(id), &dest).unwrap();
                    files.push(json!({ "id": id, "path": id, "format": id.rsplit('.').next().unwrap().to_ascii_lowercase(), "role": "main" }));
                    // a file `x.txt` brings `x.txt.note` along as a sidecar when there is one (dot files are not items)
                    let side = format!(".{}.note", id.rsplit('/').next().unwrap());
                    if id == "pair.bin" {
                        // the same written file is named for two items when both are asked (see the test)
                        std::fs::copy(root.join("twin.dat"), into.join("twin.dat")).unwrap();
                        files.push(json!({ "id": id, "path": "twin.dat", "format": "dat", "role": "sidecar" }));
                    }
                    let side_src = root.join(id).with_file_name(&side);
                    if side_src.is_file() {
                        let side_rel = match id.rsplit_once('/') {
                            Some((folder, _)) => format!("{folder}/{side}"),
                            None => side.clone(),
                        };
                        std::fs::copy(&side_src, into.join(&side_rel)).unwrap();
                        files.push(json!({ "id": id, "path": side_rel, "format": "note", "role": "sidecar" }));
                    }
                }
                let result = json!({ "files": files });
                if slow {
                    let job = format!("job{}", self.next.fetch_add(1, Ordering::Relaxed));
                    self.jobs.lock().unwrap().insert(job.clone(), (0, result, false));
                    return Ok(json!({ "pending": true, "job": job }));
                }
                Ok(result)
            }
            "poll" => {
                let mut jobs = self.jobs.lock().unwrap();
                let job = p["job"].as_str().unwrap_or("");
                let Some(state) = jobs.get_mut(job) else { return Err(BusError::not_found(format!("no job `{job}`"))) };
                if state.2 {
                    return Err(BusError::new("cancelled", "cancelled"));
                }
                state.0 += 1;
                if state.0 < 3 {
                    return Ok(json!({ "done": false, "progress": { "done": state.0, "total": 3, "message": "fetching slowly" } }));
                }
                let result = jobs.remove(job).unwrap().1;
                Ok(json!({ "done": true, "result": result }))
            }
            "cancel" => {
                if let Some(state) = self.jobs.lock().unwrap().get_mut(p["job"].as_str().unwrap_or("")) {
                    state.2 = true;
                }
                Ok(json!({}))
            }
            "close" => {
                self.handles.lock().unwrap().remove(p["handle"].as_str().unwrap_or(""));
                Ok(json!({}))
            }
            other => Err(BusError::unknown_method(other)),
        }
    }

    fn importer(&self, method: &str, p: &Value) -> Result<Value> {
        let file = Path::new(p["file"].as_str().ok_or_else(|| BusError::bad_params("`file` is required"))?);
        match method {
            "probe" => Ok(match std::fs::read(file).ok().and_then(|b| String::from_utf8(b).ok()) {
                Some(text) => json!({ "ok": true, "type": "text", "details": { "lines": text.lines().count() } }),
                None => json!({ "ok": false, "reason": "not UTF-8 text" }),
            }),
            "import" => {
                let text = std::fs::read_to_string(file).map_err(|e| BusError::plugin_error(e.to_string()))?;
                let mut out = text.to_uppercase();
                if let Some(suffix) = p["options"]["suffix"].as_str() {
                    out.push_str(suffix);
                }
                // what the dependencies became is written out, so tests see `deps`
                for dep in p["deps"].as_array().into_iter().flatten() {
                    for asset in dep["assets"].as_array().into_iter().flatten() {
                        out.push_str(&format!("\nDEP {}", asset["path"].as_str().unwrap_or("?")));
                    }
                }
                let name = format!("{}.txt", p["item"]["name"].as_str().unwrap_or("item"));
                std::fs::write(Path::new(p["into"].as_str().unwrap()).join(&name), out).map_err(|e| BusError::plugin_error(e.to_string()))?;
                let mut warnings = Vec::new();
                if text.is_empty() {
                    warnings.push("the file is empty");
                }
                Ok(json!({ "assets": [{ "path": name, "type": "text", "main": true }], "warnings": warnings }))
            }
            other => Err(BusError::unknown_method(other)),
        }
    }
}

impl Backend for RefBackend {
    fn plugins(&self) -> Vec<PluginDecl> {
        if *self.offline.lock().unwrap() {
            return Vec::new();
        }
        let manifest = json!({
            "id": "ref-assets",
            "version": *self.plugin_version.lock().unwrap(),
            "provides": [{ "service": "source-text", "methods": ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"] },
                         { "service": "import-upper", "methods": ["probe", "import"] }],
            "assetSources": [{ "kind": "textfolder", "title": "Folder of text files", "service": "source-text", "locations": ["folder"] }],
            "importers": [{ "id": "upper", "title": "Upper-case text", "service": "import-upper", "version": *self.version.lock().unwrap(), "formats": ["txt"], "produces": "text" }]
        });
        vec![PluginDecl { id: "ref-assets".into(), dir: PathBuf::new(), manifest }]
    }

    fn call(&self, service: &str, method: &str, params: Value) -> Result<Value> {
        self.calls.lock().unwrap().push(format!("{service}.{method}"));
        match service {
            "source-text" => self.source(method, &params),
            "import-upper" => self.importer(method, &params),
            other => Err(BusError::not_found(format!("no plugin provides the service `{other}`"))),
        }
    }

    fn publish(&self, topic: &str, data: &Value) {
        assert_eq!(topic, "assets/progress");
        self.published.lock().unwrap().push(data.clone());
    }
}

/// A scratch folder under the system's temporary folder, removed on drop.
pub struct Scratch(pub PathBuf);

impl Scratch {
    pub fn new(name: &str) -> Scratch {
        static N: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!("agpu-assets-{name}-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Scratch(dir.canonicalize().unwrap())
    }

    pub fn write(&self, rel: &str, text: &str) -> PathBuf {
        let path = self.0.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }

    pub fn read(&self, rel: &str) -> String {
        std::fs::read_to_string(self.0.join(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"))
    }

    pub fn has(&self, rel: &str) -> bool {
        self.0.join(rel).exists()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A scratch with `project/`, `pack/` (the source: a few files) and `cache/`.
pub fn world(name: &str) -> Scratch {
    let s = Scratch::new(name);
    std::fs::create_dir_all(s.0.join("project")).unwrap();
    std::fs::create_dir_all(s.0.join("cache")).unwrap();
    s.write("pack/hello.txt", "hello world\n");
    s.write("pack/notes/readme.txt", "#needs hello.txt notes/extra.txt\nread me\n");
    s.write("pack/notes/extra.txt", "extra\n");
    s.write("pack/notes/unused.txt", "never imported\n");
    s.write("pack/art/dot.png", "\u{89}PNG not really");
    s.write("pack/LICENSE.json", r#"{ "id": "CC-BY-4.0", "url": "https://creativecommons.org/licenses/by/4.0/", "redistributable": true, "attribution": "Text pack by the reference source" }"#);
    s
}
