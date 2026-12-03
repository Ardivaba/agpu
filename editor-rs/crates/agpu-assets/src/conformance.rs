//! `agpu-assets conformance <plugin dir>`: drives one plugin's source kinds and importers through the contract
//! (`editor-rs/CONTRACT.md`, "Asset sources and importers (v0.1)") on the real bus, with its host started alone.
//!
//! A kind needs a location to open: `--location`, or `"conformance": {"location": "<relative to the plugin>"}` in
//! its `assetSources` entry. An importer needs one raw file per format: `--fixture <dir>` (the first file with that
//! extension), or `"conformance": {"files": {"<format>": "<relative path>"}}` in its `importers` entry.

use crate::contract::{Backend, Fetched, ImporterDecl, Item, KindDecl, Listing, Opened, is_token};
use crate::hash;
use crate::hub::start_hub;
use crate::registry::Offers;
use agpu_bus::{BusError, Hub};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub const TYPES: &[&str] = &["model", "texture", "material", "sound", "scene", "shader", "component", "font", "text", "other"];

#[derive(Debug, Clone, Default)]
pub struct Options {
    pub plugin_dir: PathBuf,
    pub eco: Option<String>,
    pub hosts_json: Option<PathBuf>,
    pub location: Option<String>,
    pub fixture: Option<PathBuf>,
    pub trace: bool,
}

#[derive(Debug, Clone)]
pub struct Check {
    pub name: String,
    /// `pass`, `FAIL`, `warn` (allowed, but read the note), `skip`.
    pub state: &'static str,
    pub note: String,
}

#[derive(Debug, Clone, Default)]
pub struct Report {
    pub plugin: String,
    pub checks: Vec<Check>,
    pub log: Vec<String>,
}

impl Report {
    pub fn passed(&self) -> bool {
        !self.checks.is_empty() && self.checks.iter().all(|c| c.state != "FAIL")
    }

    pub fn render(&self) -> String {
        let mut out = format!("conformance of `{}` (asset sources and importers v0.1)\n", self.plugin);
        for c in &self.checks {
            out.push_str(&format!("  {:<4} {}{}\n", c.state, c.name, if c.note.is_empty() { String::new() } else { format!(": {}", c.note) }));
        }
        let count = |s: &str| self.checks.iter().filter(|c| c.state == s).count();
        out.push_str(&format!("{} passed, {} failed, {} warnings, {} skipped\n", count("pass"), count("FAIL"), count("warn"), count("skip")));
        out
    }

    fn add(&mut self, name: impl Into<String>, result: Result<String, String>) -> bool {
        let ok = result.is_ok();
        let (state, note) = match result {
            Ok(note) => ("pass", note),
            Err(note) => ("FAIL", note),
        };
        self.checks.push(Check { name: name.into(), state, note });
        ok
    }

    fn note(&mut self, name: impl Into<String>, state: &'static str, note: impl Into<String>) {
        self.checks.push(Check { name: name.into(), state, note: note.into() });
    }
}

struct Driver<'a> {
    hub: &'a Hub,
    /// Services that answered `pending` at least once.
    pending: std::cell::RefCell<HashSet<String>>,
}

impl Driver<'_> {
    /// A call, with a pending job polled to its end.
    fn call(&self, service: &str, method: &str, params: Value) -> Result<Value, BusError> {
        let answer = self.hub.call_service(service, method, params)?;
        if answer.get("pending").and_then(Value::as_bool) != Some(true) {
            return Ok(answer);
        }
        self.pending.borrow_mut().insert(service.to_string());
        let job = answer.get("job").cloned().filter(|j| !j.is_null()).ok_or_else(|| BusError::plugin_error("`pending: true` without a `job`"))?;
        let started = Instant::now();
        loop {
            std::thread::sleep(Duration::from_millis(100));
            let mut polled = self.hub.call_service(service, "poll", json!({ "job": job }))?;
            match polled.get("done").and_then(Value::as_bool) {
                Some(true) => return Ok(polled.get_mut("result").map(Value::take).unwrap_or(Value::Null)),
                Some(false) => {}
                None => return Err(BusError::plugin_error("`poll` must answer `done: true` or `done: false`")),
            }
            if started.elapsed() > Duration::from_secs(120) {
                let _ = self.hub.call_service(service, "cancel", json!({ "job": job }));
                return Err(BusError::timeout("the job did not finish in 120 s"));
            }
        }
    }
}

fn show(e: BusError) -> String {
    format!("{}: {}", e.code, e.message)
}

fn typed<T: serde::de::DeserializeOwned>(what: &str, value: Value) -> Result<T, String> {
    serde_json::from_value(value.clone()).map_err(|e| format!("{what} answered a wrong shape ({e}): {}", clip(&value)))
}

fn clip(value: &Value) -> String {
    let text = value.to_string();
    if text.len() > 300 { format!("{}...", text.chars().take(300).collect::<String>()) } else { text }
}

fn check_item(item: &Item) -> Result<(), String> {
    if item.id.is_empty() {
        return Err("an item has an empty `id`".into());
    }
    if item.name.is_empty() {
        return Err(format!("item `{}` has no `name`", item.id));
    }
    if !TYPES.contains(&item.kind.as_str()) {
        return Err(format!("item `{}` has the type `{}`; the types are {}", item.id, item.kind, TYPES.join(", ")));
    }
    if !is_token(&item.format, ".+-") {
        return Err(format!("item `{}` has the format `{}`: a format is a lower-case token ([a-z0-9][a-z0-9.+-]*)", item.id, item.format));
    }
    Ok(())
}

/// Under `dir`, relative, existing.
fn inside(dir: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    if p.is_absolute() || p.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(format!("`{rel}` must be a path relative to `into`, without `..`"));
    }
    let full = dir.join(p);
    if !full.is_file() {
        return Err(format!("`{rel}` was named but not written"));
    }
    Ok(full)
}

fn scratch(root: &Path, name: &str) -> PathBuf {
    let dir = root.join(name);
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("the scratch folder can be made");
    dir
}

fn tree_hash(dir: &Path) -> String {
    fn walk(dir: &Path, root: &Path, out: &mut Vec<String>) {
        let mut entries: Vec<PathBuf> = std::fs::read_dir(dir).map(|rd| rd.flatten().map(|e| e.path()).collect()).unwrap_or_default();
        entries.sort();
        for path in entries {
            if path.is_dir() {
                walk(&path, root, out);
            } else {
                out.push(format!("{}:{}", path.strip_prefix(root).unwrap_or(&path).display(), hash::file(&path).unwrap_or_default()));
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    hash::key(&out.join("\n"))
}

pub fn run(options: &Options) -> Result<Report, String> {
    let dir = options.plugin_dir.canonicalize().map_err(|e| format!("{}: {e}", options.plugin_dir.display()))?;
    let eco = match &options.eco {
        Some(eco) => eco.clone(),
        None if agpu_bus::Plugin::load(&dir, "?").is_ok_and(|p| p.manifest.host.is_some()) => agpu_bus::Plugin::load(&dir, "?")?.manifest.host.unwrap(),
        None => dir.parent().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned()).ok_or("cannot tell the ecosystem from the path: pass --eco")?,
    };
    let plugin = agpu_bus::Plugin::load(&dir, &eco)?;
    let root = std::env::temp_dir().join(format!("agpu-assets-conformance-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("project")).map_err(|e| e.to_string())?;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let mut report = Report { plugin: plugin.id.clone(), ..Report::default() };
    let hub = start_hub(&root.join("project"), options.hosts_json.clone(), Some(vec![plugin.clone()]), options.trace)?;
    let result = drive(&hub, &plugin, options, &root, &mut report);
    for event in hub.poll() {
        if let agpu_bus::BusEvent::Log { source, level, text } = event {
            report.log.push(format!("[{source}] {level}: {text}"));
        }
    }
    let clean = hub.shutdown().iter().all(|r| r.exit_code == Some(0));
    report.add("the host exits cleanly on shutdown", if clean { Ok(String::new()) } else { Err("it had to be killed or exited with an error".into()) });
    let _ = std::fs::remove_dir_all(&root);
    result.map(|_| report)
}

fn drive(hub: &Hub, plugin: &agpu_bus::Plugin, options: &Options, root: &Path, report: &mut Report) -> Result<(), String> {
    let loaded = Hub::plugins(hub).into_iter().find(|p| p.id == plugin.id);
    let load = match &loaded {
        Some(p) if p.loaded => Ok(String::new()),
        Some(p) => Err(p.error.clone().unwrap_or_else(|| format!("its host did not start: {:?}", hub.hosts().first().map(|h| h.status.clone())))),
        None => Err("the hub does not know the plugin".into()),
    };
    if !report.add("the plugin loads in its host", load) {
        return Ok(());
    }
    let offers = Offers::read(&Backend::plugins(hub));
    report.add("declarations (assetSources, importers, provides)", if offers.problems.is_empty() { Ok(format!("{} source kind(s), {} importer(s)", offers.kinds.len(), offers.importers.len())) } else { Err(offers.problems.join("; ")) });
    if offers.kinds.is_empty() && offers.importers.is_empty() {
        report.add("offers something", Err("plugin.json declares no `assetSources` and no `importers`".into()));
        return Ok(());
    }
    let driver = Driver { hub, pending: Default::default() };
    let provided = |service: &str| -> Vec<String> { plugin.manifest.provides.iter().find(|p| p.service == service).map(|p| p.methods.clone()).unwrap_or_default() };
    for kind in &offers.kinds {
        let label = format!("source `{}`", kind.kind);
        let methods = provided(&kind.service);
        let missing: Vec<&str> = ["open", "list", "describe", "thumbnail", "fetch", "close"].into_iter().filter(|m| !methods.is_empty() && !methods.iter().any(|x| x == m)).collect();
        report.add(format!("{label}: `provides` lists the six methods"), if missing.is_empty() { Ok(String::new()) } else { Err(format!("missing in `{}`: {}", kind.service, missing.join(", "))) });
        let location = options.location.clone().or_else(|| kind.conformance.get("location").and_then(Value::as_str).map(|l| if l.contains("://") { l.to_string() } else { plugin.dir.join(l).to_string_lossy().into_owned() }));
        let Some(location) = location else {
            report.note(format!("{label}: methods"), "skip", "no location to open: pass --location, or put \"conformance\": {\"location\": \"fixture\"} into the assetSources entry");
            continue;
        };
        source_checks(&driver, kind, &location, root, report, &label);
        if driver.pending.borrow().contains(&kind.service) {
            let missing: Vec<&str> = ["poll", "cancel"].into_iter().filter(|m| !methods.is_empty() && !methods.iter().any(|x| x == m)).collect();
            report.add(format!("{label}: answers `pending`, so `provides` lists poll and cancel"), if missing.is_empty() { Ok(String::new()) } else { Err(format!("missing: {}", missing.join(", "))) });
        }
    }
    for importer in &offers.importers {
        let label = format!("importer `{}`", importer.id);
        let bad: Vec<&String> = importer.formats.iter().filter(|f| !is_token(f, ".+-")).collect();
        let declared = if !bad.is_empty() { Err(format!("not format tokens: {bad:?}")) } else if importer.version.is_empty() { Err("`version` is empty: without it a changed importer cannot be told from the old one".into()) } else { Ok(format!("{} -> {}, version {}", importer.formats.join(" "), importer.produces, importer.version)) };
        report.add(format!("{label}: declaration"), declared);
        for format in &importer.formats {
            let file = importer.conformance.get("files").and_then(|f| f.get(format)).and_then(Value::as_str).map(|f| plugin.dir.join(f)).or_else(|| {
                let tail = format.rsplit('.').next().unwrap_or(format);
                let mut found: Vec<PathBuf> = std::fs::read_dir(options.fixture.as_ref()?).ok()?.flatten().map(|e| e.path()).filter(|p| p.is_file() && p.extension().is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case(tail))).collect();
                found.sort();
                found.into_iter().next()
            });
            match file {
                Some(file) if file.is_file() => importer_checks(&driver, importer, format, &file, root, report, &format!("{label} [{format}]")),
                Some(file) => report.note(format!("{label} [{format}]"), "FAIL", format!("the fixture {} does not exist", file.display())),
                None => report.note(format!("{label} [{format}]"), "skip", format!("no raw `{format}` file: pass --fixture <dir>, or put \"conformance\": {{\"files\": {{\"{format}\": \"fixture/x.{format}\"}}}} into the importers entry")),
            }
        }
    }
    Ok(())
}

fn source_checks(driver: &Driver, kind: &KindDecl, location: &str, root: &Path, report: &mut Report, label: &str) {
    let service = kind.service.as_str();
    let cache = scratch(root, &format!("cache-{}", kind.kind));
    let open = |location: &str| -> Result<Opened, String> {
        let answer = driver.call(service, "open", json!({ "kind": kind.kind, "location": location, "options": {}, "cache": cache })).map_err(show)?;
        let opened: Opened = typed("open", answer)?;
        if opened.handle.is_empty() {
            return Err("`handle` is empty".into());
        }
        Ok(opened)
    };
    let opened = match open(location) {
        Ok(opened) => {
            report.add(format!("{label}: open"), Ok(format!("\"{}\"{}", opened.title, opened.revision.as_ref().map(|r| format!(", revision {r}")).unwrap_or_default())));
            opened
        }
        Err(e) => {
            report.add(format!("{label}: open {location}"), Err(e));
            return;
        }
    };
    let handle = opened.handle.clone();
    if let Some(license) = &opened.license {
        let ok = crate::contract::License::from_value(license).filter(|l| !l.id.is_empty());
        report.add(format!("{label}: licence"), match ok {
            Some(l) => Ok(format!("{}{}", l.id, match l.redistributable { Some(true) => ", redistributable", Some(false) => ", NOT redistributable", None => ", redistributable not stated" })),
            None => Err(format!("`license` must be {{id, name?, url?, text?, redistributable, attribution?}}: {}", clip(license))),
        });
    }
    let list = |params: Value| -> Result<Listing, String> {
        let mut params = params;
        params["handle"] = json!(handle);
        params["kind"] = json!(kind.kind);
        typed("list", driver.call(service, "list", params).map_err(show)?)
    };

    // ---- the whole tree, folder by folder (at most 60 folders, 500 items)
    let mut items: Vec<Item> = Vec::new();
    let mut folders = vec![String::new()];
    let mut visited = 0;
    let walked = (|| -> Result<String, String> {
        while let Some(path) = folders.pop() {
            visited += 1;
            let mut cursor: Option<String> = None;
            loop {
                let mut params = json!({ "path": path, "limit": 200 });
                if let Some(c) = &cursor {
                    params["cursor"] = json!(c);
                }
                let page = list(params)?;
                for item in &page.items {
                    check_item(item)?;
                    if item.path != path {
                        return Err(format!("item `{}` listed in `{path}` says its path is `{}`", item.id, item.path));
                    }
                }
                items.extend(page.items);
                if cursor.is_none() && visited < 60 {
                    folders.extend(page.folders.iter().map(|f| f.path.clone()));
                }
                cursor = page.next;
                if cursor.is_none() || items.len() >= 500 {
                    break;
                }
            }
            if items.len() >= 500 || visited >= 60 {
                break;
            }
        }
        let unique: HashSet<&str> = items.iter().map(|i| i.id.as_str()).collect();
        if unique.len() != items.len() {
            return Err("two items have the same id".into());
        }
        if items.is_empty() {
            return Err("the source lists no items: the fixture must hold at least one".into());
        }
        Ok(format!("{} item(s) in {visited} folder(s)", items.len()))
    })();
    if !report.add(format!("{label}: list (items, folders, ids unique, types, formats)"), walked) {
        let _ = driver.call(service, "close", json!({ "handle": handle }));
        return;
    }
    let first = items[0].clone();

    // ---- paging
    let busiest = items.iter().map(|i| i.path.clone()).max_by_key(|p| items.iter().filter(|i| &i.path == p).count()).unwrap_or_default();
    let expected: Vec<String> = items.iter().filter(|i| i.path == busiest).map(|i| i.id.clone()).collect();
    if expected.len() >= 2 {
        let paged = (|| -> Result<String, String> {
            let (mut got, mut cursor, mut pages) = (Vec::new(), None::<String>, 0);
            loop {
                let mut params = json!({ "path": busiest, "limit": 1 });
                if let Some(c) = &cursor {
                    params["cursor"] = json!(c);
                }
                let page = list(params)?;
                if page.items.len() > 1 {
                    return Err(format!("`limit: 1` answered {} items", page.items.len()));
                }
                got.extend(page.items.into_iter().map(|i| i.id));
                pages += 1;
                cursor = page.next;
                if cursor.is_none() || pages > expected.len() + 2 {
                    break;
                }
            }
            if got != expected {
                return Err(format!("pages of 1 gave {got:?}, one page gave {expected:?}: paging must give the same items in the same order"));
            }
            Ok(format!("{pages} pages of 1 in `{busiest}`"))
        })();
        report.add(format!("{label}: paging (limit, next, cursor, stable order)"), paged);
    } else {
        report.note(format!("{label}: paging"), "skip", "no folder of the fixture has two items");
    }

    // ---- query and types
    let queried = list(json!({ "path": "", "query": first.name.to_uppercase() })).and_then(|page| {
        if !page.items.iter().any(|i| i.id == first.id) {
            return Err(format!("query `{}` from the root did not find the item `{}` (match the name, case-insensitive, at any depth)", first.name.to_uppercase(), first.id));
        }
        if !page.folders.is_empty() {
            return Err("a query answers no folders".into());
        }
        Ok(format!("\"{}\" -> {} item(s)", first.name.to_uppercase(), page.items.len()))
    });
    report.add(format!("{label}: list with query"), queried);
    let filtered = list(json!({ "path": first.path, "types": [first.kind] })).and_then(|page| match page.items.iter().find(|i| i.kind != first.kind) {
        Some(other) => Err(format!("types [{}] answered `{}` of type {}", first.kind, other.id, other.kind)),
        None if page.items.is_empty() => Err(format!("types [{}] answered nothing in `{}`", first.kind, first.path)),
        None => Ok(String::new()),
    });
    report.add(format!("{label}: list with types"), filtered);

    // ---- describe
    let known: HashSet<&str> = items.iter().map(|i| i.id.as_str()).collect();
    let described = (|| -> Result<String, String> {
        let mut deps = 0;
        for item in items.iter().take(8) {
            let answer = driver.call(service, "describe", json!({ "handle": handle, "kind": kind.kind, "id": item.id })).map_err(show)?;
            let d: Item = typed("describe", answer)?;
            check_item(&d)?;
            if d.id != item.id {
                return Err(format!("describe of `{}` answered the id `{}`", item.id, d.id));
            }
            for dep in &d.depends_on {
                deps += 1;
                if !known.contains(dep.as_str()) && items.len() < 500 {
                    driver.call(service, "describe", json!({ "handle": handle, "kind": kind.kind, "id": dep })).map_err(|e| format!("`{}` depends on `{dep}`, which cannot be described ({})", item.id, show(e)))?;
                }
            }
        }
        Ok(format!("{} item(s), {deps} dependenc{}", items.len().min(8), if deps == 1 { "y" } else { "ies" }))
    })();
    report.add(format!("{label}: describe (same id, dependsOn are items)"), described);
    let unknown = match driver.call(service, "describe", json!({ "handle": handle, "kind": kind.kind, "id": "agpu-conformance/no-such-item" })) {
        Err(e) if e.code == "not-found" => Ok(String::new()),
        Err(e) => Err(format!("an unknown id must answer `not-found`, not {}", show(e))),
        Ok(v) => Err(format!("an unknown id must answer `not-found`, not {}", clip(&v))),
    };
    report.add(format!("{label}: describe of an unknown id is not-found"), unknown);

    // ---- thumbnail
    let thumbs = (|| -> Result<String, String> {
        let mut pictures = 0;
        for (n, item) in items.iter().filter(|i| i.thumbnail != Some(false)).take(4).enumerate() {
            let into = scratch(root, &format!("thumb-{n}"));
            let answer = driver.call(service, "thumbnail", json!({ "handle": handle, "kind": kind.kind, "id": item.id, "size": 128, "into": into })).map_err(show)?;
            match answer.get("path") {
                Some(Value::Null) => {}
                Some(Value::String(path)) => {
                    let full = if Path::new(path).is_absolute() { PathBuf::from(path) } else { into.join(path) };
                    if !full.is_file() || !full.starts_with(&into) {
                        return Err(format!("thumbnail of `{}` answered {path}: it must be a file written under `into`", item.id));
                    }
                    let head = std::fs::read(&full).unwrap_or_default();
                    if !(head.starts_with(b"\x89PNG") || head.starts_with(b"\xff\xd8")) {
                        return Err(format!("thumbnail of `{}` is neither a PNG nor a JPEG", item.id));
                    }
                    pictures += 1;
                }
                _ => return Err(format!("thumbnail must answer {{path}} or {{path: null}}: {}", clip(&answer))),
            }
        }
        Ok(format!("{pictures} picture(s)"))
    })();
    report.add(format!("{label}: thumbnail"), thumbs);

    // ---- fetch
    let wanted: Vec<String> = items.iter().take(3).map(|i| i.id.clone()).collect();
    let fetch = |into: &Path| -> Result<Vec<Fetched>, String> {
        let answer = driver.call(service, "fetch", json!({ "handle": handle, "kind": kind.kind, "ids": wanted, "into": into })).map_err(show)?;
        typed("fetch", answer.get("files").cloned().unwrap_or(Value::Null))
    };
    let into = scratch(root, "fetch-1");
    let fetched = fetch(&into).and_then(|files| {
        for id in &wanted {
            let mine: Vec<&Fetched> = files.iter().filter(|f| &f.id == id).collect();
            if mine.is_empty() {
                return Err(format!("no file for the item `{id}`"));
            }
            if mine.iter().filter(|f| f.role == "main").count() != 1 {
                return Err(format!("the item `{id}` needs exactly one file with the role `main` (the others are `sidecar`)"));
            }
        }
        for f in &files {
            if !wanted.contains(&f.id) {
                return Err(format!("a file for `{}`, which was not asked for (dependencies are not fetched implicitly)", f.id));
            }
            inside(&into, &f.path)?;
            if !is_token(&f.format, ".+-") {
                return Err(format!("`{}` has the format `{}`: not a format token", f.path, f.format));
            }
            if f.role != "main" && f.role != "sidecar" {
                return Err(format!("`{}` has the role `{}`: main or sidecar", f.path, f.role));
            }
        }
        Ok(format!("{} file(s) for {} item(s)", files.len(), wanted.len()))
    });
    let fetched_ok = report.add(format!("{label}: fetch (files under `into`, one main per item, formats)"), fetched);
    if fetched_ok {
        let again = scratch(root, "fetch-2");
        let same = fetch(&again).map(|_| tree_hash(&again) == tree_hash(&into));
        match same {
            Ok(true) => report.note(format!("{label}: fetch twice gives the same bytes"), "pass", ""),
            Ok(false) => report.note(format!("{label}: fetch twice gives the same bytes"), "warn", "the raw files differ between two fetches: every restore will report `source-changed`"),
            Err(e) => report.note(format!("{label}: fetch twice gives the same bytes"), "FAIL", e),
        }
    }
    let unknown = match driver.call(service, "fetch", json!({ "handle": handle, "kind": kind.kind, "ids": ["agpu-conformance/no-such-item"], "into": scratch(root, "fetch-3") })) {
        Err(e) if e.code == "not-found" => Ok(String::new()),
        Err(e) => Err(format!("an unknown id must answer `not-found`, not {}", show(e))),
        Ok(v) => Err(format!("an unknown id must answer `not-found`, not {}", clip(&v))),
    };
    report.add(format!("{label}: fetch of an unknown id is not-found"), unknown);

    // ---- close, stale handles, stable ids
    let closed = driver.call(service, "close", json!({ "handle": handle, "kind": kind.kind })).map(|_| String::new()).map_err(show);
    report.add(format!("{label}: close"), closed);
    let stale = match driver.call(service, "list", json!({ "handle": handle, "kind": kind.kind, "path": "" })) {
        Err(e) if e.code == "not-found" => Ok(String::new()),
        Err(e) => Err(format!("a closed handle must answer `not-found`, not {}", show(e))),
        Ok(_) => Err("a closed handle still answers: it must answer `not-found`".into()),
    };
    report.add(format!("{label}: a closed handle is not-found"), stale);
    let stable = open(location).and_then(|second| {
        if second.revision != opened.revision {
            return Err(format!("the revision changed between two opens of an unchanged source ({:?} -> {:?})", opened.revision, second.revision));
        }
        let page: Listing = typed("list", driver.call(service, "list", json!({ "handle": second.handle, "kind": kind.kind, "path": first.path, "limit": 200 })).map_err(show)?)?;
        let _ = driver.call(service, "close", json!({ "handle": second.handle }));
        if !page.items.iter().any(|i| i.id == first.id) {
            return Err(format!("after opening again the item `{}` has another id: ids must be stable", first.id));
        }
        Ok(String::new())
    });
    report.add(format!("{label}: ids and revision are the same after opening again"), stable);
    if !location.contains("://") {
        let gone = match driver.call(service, "open", json!({ "kind": kind.kind, "location": format!("{location}-agpu-conformance-missing"), "options": {}, "cache": cache })) {
            Err(e) if e.code == "unavailable" || e.code == "not-found" => Ok(e.message),
            Err(e) => Err(format!("a location that does not exist must answer `unavailable`, not {}", show(e))),
            Ok(_) => Err("a location that does not exist opened".into()),
        };
        report.add(format!("{label}: open of a missing location is unavailable"), gone);
    }
}

fn importer_checks(driver: &Driver, importer: &ImporterDecl, format: &str, file: &Path, root: &Path, report: &mut Report, label: &str) {
    let service = importer.service.as_str();
    let raw_dir = scratch(root, "raw");
    let raw = raw_dir.join(file.file_name().unwrap_or_default());
    if let Err(e) = std::fs::copy(file, &raw) {
        report.note(format!("{label}: fixture"), "FAIL", format!("{}: {e}", file.display()));
        return;
    }
    // sidecars of the fixture: files beside it that share its stem
    let stem = file.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let mut siblings = Vec::new();
    for entry in std::fs::read_dir(file.parent().unwrap_or(Path::new("."))).into_iter().flatten().flatten() {
        let path = entry.path();
        if path != file && path.is_file() && path.file_stem().is_some_and(|s| s.to_string_lossy() == stem) {
            let to = raw_dir.join(path.file_name().unwrap_or_default());
            if std::fs::copy(&path, &to).is_ok() {
                siblings.push(json!({ "path": to, "format": path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default(), "role": "sidecar" }));
            }
        }
    }
    let before = tree_hash(&raw_dir);

    let probed = driver.call(service, "probe", json!({ "importer": importer.id, "file": raw, "format": format })).map_err(show).and_then(|answer| match answer.get("ok").and_then(Value::as_bool) {
        Some(true) => Ok(answer.get("type").and_then(Value::as_str).map(|t| format!("type {t}")).unwrap_or_default()),
        Some(false) => Err(format!("the fixture was refused: {}", answer.get("reason").and_then(Value::as_str).unwrap_or("no reason given"))),
        None => Err(format!("probe must answer {{ok: bool, ...}}: {}", clip(&answer))),
    });
    report.add(format!("{label}: probe accepts the fixture"), probed);
    let garbage = raw_dir.join(format!("garbage.{}", format.rsplit('.').next().unwrap_or(format)));
    let _ = std::fs::write(&garbage, [0u8, 159, 146, 150, 1, 2, 3, 255, 254, 0, 7]);
    let refused = match driver.call(service, "probe", json!({ "importer": importer.id, "file": garbage, "format": format })) {
        Ok(answer) if answer.get("ok").and_then(Value::as_bool).is_some() => Ok(if answer["ok"] == true { "it says ok to 11 bytes of noise".to_string() } else { String::new() }),
        Ok(answer) => Err(format!("probe must answer {{ok: bool}}, also for a file it cannot read: {}", clip(&answer))),
        Err(e) => Err(format!("probe of an unreadable file must answer {{ok: false, reason}}, not an error ({})", show(e))),
    };
    report.add(format!("{label}: probe answers for a broken file"), refused);
    let _ = std::fs::remove_file(&garbage);

    let item_name = stem.clone();
    let import = |into: &Path| -> Result<Vec<(String, String)>, String> {
        let params = json!({ "importer": importer.id, "file": raw, "format": format, "into": into, "target": "Assets/conformance/fixture", "options": {},
            "item": { "id": format!("fixture/{item_name}"), "name": item_name, "path": "fixture", "type": importer.produces }, "source": { "id": "conformance", "kind": "conformance" }, "siblings": siblings, "deps": [] });
        let answer = driver.call(service, "import", params).map_err(show)?;
        let assets = answer.get("assets").and_then(Value::as_array).ok_or_else(|| format!("import must answer {{assets: [...], warnings: [...]}}: {}", clip(&answer)))?;
        if assets.is_empty() {
            return Err("`assets` is empty".into());
        }
        if answer.get("warnings").is_some_and(|w| !w.as_array().is_some_and(|a| a.iter().all(Value::is_string))) {
            return Err("`warnings` must be an array of strings".into());
        }
        let mut out = Vec::new();
        for asset in assets {
            let path = asset.get("path").and_then(Value::as_str).ok_or("an asset has no `path`")?;
            inside(into, path)?;
            let kind = asset.get("type").and_then(Value::as_str).ok_or_else(|| format!("the asset `{path}` has no `type`"))?;
            if !TYPES.contains(&kind) {
                return Err(format!("the asset `{path}` has the type `{kind}`; the types are {}", TYPES.join(", ")));
            }
            out.push((path.to_string(), kind.to_string()));
        }
        if assets.iter().filter(|a| a.get("main").and_then(Value::as_bool) == Some(true)).count() > 1 {
            return Err("more than one asset has `main: true`".into());
        }
        Ok(out)
    };
    let into = scratch(root, "import-1");
    let imported = import(&into);
    let ok = report.add(format!("{label}: import (assets written under `into`, types)"), imported.clone().map(|assets| assets.iter().map(|(p, t)| format!("{p} ({t})")).collect::<Vec<_>>().join(", ")));
    if ok {
        let assets = imported.unwrap_or_default();
        let named = assets.iter().all(|(p, _)| Path::new(p).file_name().is_some_and(|n| n.to_string_lossy().starts_with(&item_name)));
        report.note(format!("{label}: produced files are named after the item"), if named { "pass" } else { "warn" }, if named { String::new() } else { format!("name files `{item_name}.<ext>` or `{item_name}.<part>.<ext>`: several items share one folder") });
        report.add(format!("{label}: the raw file and its folder are left as they were"), if tree_hash(&raw_dir) == before { Ok(String::new()) } else { Err("the importer changed or added files beside the raw file: write under `into` only".into()) });
        let again = scratch(root, "import-2");
        match import(&again).map(|_| tree_hash(&again) == tree_hash(&into)) {
            Ok(true) => report.note(format!("{label}: importing twice gives the same bytes"), "pass", ""),
            Ok(false) => report.note(format!("{label}: importing twice gives the same bytes"), "warn", "the output differs between two runs (a timestamp? an unordered map?): `asset restore` will report these files as differing from the lock"),
            Err(e) => report.note(format!("{label}: importing twice gives the same bytes"), "FAIL", e),
        }
    }
    let missing = match driver.call(service, "import", json!({ "importer": importer.id, "file": raw_dir.join("no-such-file"), "format": format, "into": scratch(root, "import-3"), "target": "Assets/conformance/fixture", "options": {},
        "item": { "id": "x", "name": "x", "path": "", "type": importer.produces }, "source": { "id": "conformance", "kind": "conformance" }, "siblings": [], "deps": [] }))
    {
        Err(e) => Ok(e.code),
        Ok(v) => Err(format!("importing a file that does not exist must answer an error, not {}", clip(&v))),
    };
    report.add(format!("{label}: import of a missing file is an error"), missing);
    if driver.pending.borrow().contains(service) {
        let methods: Vec<String> = Hub::plugins(driver.hub).into_iter().flat_map(|p| p.manifest.provides).find(|p| p.service == service).map(|p| p.methods).unwrap_or_default();
        let missing: Vec<&str> = ["poll", "cancel"].into_iter().filter(|m| !methods.is_empty() && !methods.iter().any(|x| x == m)).collect();
        report.add(format!("{label}: answers `pending`, so `provides` lists poll and cancel"), if missing.is_empty() { Ok(String::new()) } else { Err(format!("missing: {}", missing.join(", "))) });
    }
}
