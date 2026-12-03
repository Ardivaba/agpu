//! The registry: which source kinds and importers the running plugins offer, which sources the project has
//! mounted, and the operations on them: browse, import, re-import, restore, state, provenance, removal.
//!
//! Every method blocks until done (call them from a worker thread or a tool, never a UI thread; the editor uses
//! [`crate::sources::Sources`], which wraps one in a thread). Nothing here knows about a GUI or about how plugins
//! are reached: that is [`Backend`].

use crate::contract::*;
use crate::hash::{self, HashCache};
use crate::lock::{Entry, Lock, LockItem, OutFile, RawFile};
use crate::project_file::{self, Mount};
use agpu_bus::BusError;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Where things are. `Config::new` reads the per-user cache from `AGPU_CACHE_DIR`; tests pass their own folder.
#[derive(Debug, Clone)]
pub struct Config {
    pub project: PathBuf,
    /// Fetched raw files, thumbnails, listings and the plugins' own scratch, per mount. Safe to delete.
    pub cache: PathBuf,
    /// How long one pending job of a plugin may run.
    pub job_timeout: Duration,
    /// No plugin host is running on purpose (a tool started with --offline): states say what the files say, and a
    /// mounted source is `unchecked` instead of `source-missing`.
    pub offline: bool,
}

impl Config {
    pub fn new(project: impl Into<PathBuf>) -> Config {
        let project: PathBuf = project.into();
        let project = project.canonicalize().map(crate::plain_path).unwrap_or(project);
        Config { project, cache: default_cache(), job_timeout: Duration::from_secs(1800), offline: false }
    }

    pub fn with_cache(mut self, cache: impl Into<PathBuf>) -> Config {
        self.cache = cache.into();
        self
    }
}

/// `AGPU_CACHE_DIR`, else `~/Library/Caches/agpu` (macOS) or `$XDG_CACHE_HOME/agpu` / `~/.cache/agpu`.
pub fn default_cache() -> PathBuf {
    if let Some(dir) = std::env::var_os("AGPU_CACHE_DIR").filter(|d| !d.is_empty()) {
        return PathBuf::from(dir);
    }
    let home = PathBuf::from(std::env::var_os("HOME").unwrap_or_default());
    if cfg!(target_os = "macos") {
        return home.join("Library/Caches/agpu");
    }
    match std::env::var_os("XDG_CACHE_HOME").filter(|d| !d.is_empty()) {
        Some(dir) => PathBuf::from(dir).join("agpu"),
        None => home.join(".cache/agpu"),
    }
}

/// An importer chosen for a format.
#[derive(Debug, Clone, PartialEq)]
pub enum Chosen {
    Copy,
    Plugin(ImporterDecl),
}

impl Chosen {
    pub fn name(&self) -> String {
        match self {
            Chosen::Copy => COPY.to_string(),
            Chosen::Plugin(decl) => decl.name(),
        }
    }
    pub fn version(&self) -> String {
        match self {
            Chosen::Copy => "1".to_string(),
            Chosen::Plugin(decl) => decl.version.clone(),
        }
    }
}

/// What the running plugins offer.
#[derive(Debug, Clone, Default)]
pub struct Offers {
    pub kinds: Vec<KindDecl>,
    pub importers: Vec<ImporterDecl>,
    /// Declarations that were skipped, and why.
    pub problems: Vec<String>,
}

impl Offers {
    pub fn read(plugins: &[PluginDecl]) -> Offers {
        let mut offers = Offers::default();
        for plugin in plugins {
            let provided: HashSet<&str> = plugin.manifest.get("provides").and_then(Value::as_array).into_iter().flatten().filter_map(|p| p.get("service").and_then(Value::as_str)).collect();
            for entry in plugin.manifest.get("assetSources").and_then(Value::as_array).into_iter().flatten() {
                match serde_json::from_value::<KindDecl>(entry.clone()) {
                    Err(e) => offers.problems.push(format!("{}: assetSources: {e}", plugin.id)),
                    Ok(decl) if !is_token(&decl.kind, "-") => offers.problems.push(format!("{}: assetSources: `{}` is not a kind name ([a-z0-9][a-z0-9-]*)", plugin.id, decl.kind)),
                    Ok(decl) if !provided.contains(decl.service.as_str()) => offers.problems.push(format!("{}: source kind `{}` names the service `{}`, which is not in `provides`", plugin.id, decl.kind, decl.service)),
                    Ok(decl) => match offers.kinds.iter().find(|k| k.kind == decl.kind) {
                        Some(first) => offers.problems.push(format!("{}: source kind `{}` is already offered by `{}`, skipped", plugin.id, decl.kind, first.plugin)),
                        None => offers.kinds.push(KindDecl { plugin: plugin.id.clone(), ..decl }),
                    },
                }
            }
            for entry in plugin.manifest.get("importers").and_then(Value::as_array).into_iter().flatten() {
                match serde_json::from_value::<ImporterDecl>(entry.clone()) {
                    Err(e) => offers.problems.push(format!("{}: importers: {e}", plugin.id)),
                    Ok(decl) if decl.id.is_empty() || decl.formats.is_empty() => offers.problems.push(format!("{}: importers: an importer needs an `id` and at least one format", plugin.id)),
                    Ok(decl) if !provided.contains(decl.service.as_str()) => offers.problems.push(format!("{}: importer `{}` names the service `{}`, which is not in `provides`", plugin.id, decl.id, decl.service)),
                    Ok(mut decl) => {
                        decl.formats.iter_mut().for_each(|f| *f = f.to_ascii_lowercase());
                        offers.importers.push(ImporterDecl { plugin: plugin.id.clone(), ..decl })
                    }
                }
            }
        }
        offers
    }

    pub fn kind(&self, kind: &str) -> Option<&KindDecl> {
        self.kinds.iter().find(|k| k.kind == kind)
    }

    pub fn importer(&self, name: &str) -> Option<&ImporterDecl> {
        self.importers.iter().find(|i| i.name() == name)
    }

    /// The importer of a format: the project's override, else the highest priority among those that name the exact
    /// format, else among those that name the part after its last dot, else the built-in copy.
    pub fn choose(&self, format: &str, overrides: &BTreeMap<String, String>) -> Result<Chosen> {
        let format = format.to_ascii_lowercase();
        let tail = format.rsplit('.').next().unwrap_or(&format).to_string();
        for key in [&format, &tail] {
            if let Some(name) = overrides.get(key) {
                if name == COPY {
                    return Ok(Chosen::Copy);
                }
                return self.importer(name).cloned().map(Chosen::Plugin).ok_or_else(|| BusError::unavailable(format!("agpu.json gives `{key}` to the importer `{name}`, which no running plugin offers")));
            }
        }
        for key in [&format, &tail] {
            let mut found: Vec<&ImporterDecl> = self.importers.iter().filter(|i| i.formats.iter().any(|f| f == key)).collect();
            found.sort_by(|a, b| b.priority.cmp(&a.priority).then(a.plugin.cmp(&b.plugin)).then(a.id.cmp(&b.id)));
            if let Some(first) = found.first() {
                return Ok(Chosen::Plugin((*first).clone()));
            }
        }
        Ok(Chosen::Copy)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct MountInfo {
    pub id: String,
    pub kind: String,
    pub location: String,
    /// The location as plugins get it.
    pub resolved: String,
    /// `ok`, or `source-missing` with `detail` saying why (no plugin offers the kind, the path is gone).
    pub state: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub detail: String,
    /// The kind's title, when a plugin offers it.
    pub title: String,
    pub imported: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license: Option<Value>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Imported {
    pub source: String,
    pub item: String,
    pub name: String,
    pub requested: bool,
    /// Project-relative files, the main one also in `main`.
    pub files: Vec<String>,
    pub main: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Problem {
    pub source: String,
    pub item: String,
    /// `already-imported`, `edited`, `source-missing`, `source-changed`, `importer-missing`, `conflict`, or a bus code.
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct ImportReport {
    pub imported: Vec<Imported>,
    /// Left as they are (already imported and intact).
    pub skipped: Vec<Problem>,
    pub failed: Vec<Problem>,
    pub warnings: Vec<String>,
}

impl ImportReport {
    pub fn ok(&self) -> bool {
        self.failed.is_empty()
    }
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct RestoreReport {
    /// Items whose files were all there and unchanged.
    pub intact: usize,
    pub restored: Vec<Imported>,
    /// Files that differ from the lock and were kept (use force to overwrite).
    pub kept: Vec<Problem>,
    /// Items that could not be restored, each with the reason.
    pub failed: Vec<Problem>,
    /// Restored files whose content is not what the lock recorded (the importer answered differently this time).
    pub differs: Vec<String>,
}

impl RestoreReport {
    pub fn ok(&self) -> bool {
        self.failed.is_empty() && self.differs.is_empty()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct FileStatus {
    pub path: String,
    /// `ok`, `missing`, `edited`.
    pub state: String,
}

/// The state of one imported item.
#[derive(Debug, Clone, Serialize)]
pub struct Status {
    pub source: String,
    pub item: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub requested: bool,
    /// The one word to show: the source's state when it is not fine, else the files'.
    pub state: String,
    /// `ok`, `missing` (a produced file is gone), `edited` (a produced file differs from the lock).
    #[serde(rename = "filesState")]
    pub files_state: String,
    /// `ok`, `source-missing`, `source-changed`, `importer-changed`, or `unchecked` (the source was not opened).
    #[serde(rename = "sourceState")]
    pub source_state: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub detail: String,
    pub main: Option<String>,
    pub files: Vec<FileStatus>,
}

/// Where a project file comes from.
#[derive(Debug, Clone, Serialize)]
pub struct Provenance {
    pub file: String,
    pub source: String,
    pub kind: String,
    pub location: String,
    pub item: LockItem,
    pub requested: bool,
    #[serde(rename = "dependsOn")]
    pub depends_on: Vec<String>,
    pub license: Option<License>,
    pub raw: Vec<RawFile>,
    pub files: Vec<String>,
    pub state: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub detail: String,
}

#[derive(Clone)]
struct Session {
    service: String,
    opened: Opened,
}

struct Work {
    item: Item,
    requested: bool,
    options: Value,
    /// Restore: the lock entry to reproduce.
    pinned: Option<Entry>,
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Import,
    Restore,
}

type Listener = Box<dyn Fn(&Value) + Send + Sync>;

pub struct Registry {
    config: Config,
    backend: Arc<dyn Backend>,
    sessions: Mutex<HashMap<String, Session>>,
    cancel: AtomicBool,
    listener: Mutex<Option<Listener>>,
}

static UNIQUE: AtomicU64 = AtomicU64::new(0);

fn unique(prefix: &str) -> String {
    format!("{prefix}-{}-{}", std::process::id(), UNIQUE.fetch_add(1, Ordering::Relaxed))
}

fn io(what: impl std::fmt::Display, e: std::io::Error) -> BusError {
    BusError::plugin_error(format!("{what}: {e}"))
}

/// A relative path with only normal parts, `/`-joined; `None` when it is absolute or climbs out.
fn clean_rel(path: &str) -> Option<String> {
    let mut parts = Vec::new();
    for part in Path::new(path).components() {
        match part {
            Component::Normal(p) => parts.push(p.to_string_lossy().into_owned()),
            Component::CurDir => {}
            _ => return None,
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

/// An item's folder as a project folder: no empty, `.` or `..` parts, no characters a file system refuses.
fn clean_folder(path: &str) -> String {
    path.split(['/', '\\']).map(clean_name).filter(|p| !p.is_empty() && p != "." && p != "..").collect::<Vec<_>>().join("/")
}

fn clean_name(name: &str) -> String {
    name.trim().chars().map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() { '_' } else { c }).collect()
}

fn move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    if let Some(dir) = to.parent() {
        std::fs::create_dir_all(dir)?;
    }
    if std::fs::rename(from, to).is_err() {
        std::fs::copy(from, to)?;
        let _ = std::fs::remove_file(from);
    }
    Ok(())
}

/// A second name for the same bytes where the file system can (instant for large files), else a copy.
fn link_or_copy(from: &Path, to: &Path) -> std::io::Result<()> {
    if let Some(dir) = to.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let _ = std::fs::remove_file(to);
    match std::fs::hard_link(from, to) {
        Ok(()) => Ok(()),
        Err(_) => std::fs::copy(from, to).map(drop),
    }
}

/// Removes now-empty folders from `dir` upwards, stopping at `stop`.
fn prune_empty(mut dir: &Path, stop: &Path) {
    while dir.starts_with(stop) && dir != stop && std::fs::remove_dir(dir).is_ok() {
        match dir.parent() {
            Some(parent) => dir = parent,
            None => break,
        }
    }
}

impl Registry {
    pub fn new(config: Config, backend: Arc<dyn Backend>) -> Registry {
        Registry { config, backend, sessions: Mutex::new(HashMap::new()), cancel: AtomicBool::new(false), listener: Mutex::new(None) }
    }

    pub fn project(&self) -> &Path {
        &self.config.project
    }

    pub fn config(&self) -> &Config {
        &self.config
    }

    /// Progress of every operation (the same objects that go to the topic `assets/progress`).
    pub fn set_listener(&self, listener: impl Fn(&Value) + Send + Sync + 'static) {
        *self.listener.lock().unwrap() = Some(Box::new(listener));
    }

    /// Stops the operation that is running (from another thread): it ends with the error `cancelled`, the plugin's
    /// pending job is told to stop, and what was finished before stays.
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    fn begin(&self) {
        self.cancel.store(false, Ordering::SeqCst);
    }

    fn check_cancel(&self) -> Result<()> {
        match self.cancel.load(Ordering::SeqCst) {
            true => Err(BusError::new(CANCELLED, "cancelled")),
            false => Ok(()),
        }
    }

    fn announce(&self, value: Value) {
        if let Some(listener) = &*self.listener.lock().unwrap() {
            listener(&value);
        }
        self.backend.publish("assets/progress", &value);
    }

    // ------------------------------------------------------------------------------------ kinds and mounts

    pub fn offers(&self) -> Offers {
        Offers::read(&self.backend.plugins())
    }

    pub fn mounts(&self) -> Result<Vec<Mount>> {
        project_file::mounts(&self.config.project)
    }

    /// The ids of the mounted sources, from the file (no plugin is asked).
    pub fn source_ids(&self) -> Vec<String> {
        self.mounts().map(|m| m.into_iter().map(|m| m.id).collect()).unwrap_or_default()
    }

    fn mount(&self, id: &str) -> Result<Mount> {
        self.mounts()?.into_iter().find(|m| m.id == id).ok_or_else(|| BusError::not_found(format!("no source `{id}` is mounted (agpu.json `sources`)")))
    }

    /// Why a mount cannot be used right now, without asking its plugin: nobody offers the kind, or its path is gone.
    fn mount_problem(&self, mount: &Mount, offers: &Offers) -> Option<String> {
        if offers.kind(&mount.kind).is_none() {
            return Some(format!("no running plugin offers the source kind `{}`", mount.kind));
        }
        let resolved = mount.resolved(&self.config.project);
        if !mount.is_url() && !Path::new(&resolved).exists() {
            return Some(format!("{resolved} does not exist"));
        }
        None
    }

    pub fn list_sources(&self) -> Result<Vec<MountInfo>> {
        let (offers, lock) = (self.offers(), Lock::load(&self.config.project)?);
        Ok(self
            .mounts()?
            .into_iter()
            .map(|mount| {
                let problem = if self.config.offline { None } else { self.mount_problem(&mount, &offers) };
                MountInfo {
                    resolved: mount.resolved(&self.config.project),
                    state: if problem.is_some() { "source-missing".into() } else if self.config.offline { "unchecked".into() } else { "ok".into() },
                    detail: problem.unwrap_or_default(),
                    title: offers.kind(&mount.kind).map(|k| k.title.clone()).unwrap_or_default(),
                    imported: lock.imports.iter().filter(|e| e.source == mount.id).count(),
                    license: mount.license.clone(),
                    id: mount.id,
                    kind: mount.kind,
                    location: mount.location,
                }
            })
            .collect())
    }

    /// Mounts a source: writes it into agpu.json. `id`: default from the location's name. With `check`, the kind
    /// must be offered and the source must open; without, the entry is written as given (for offline setups).
    pub fn add_source(&self, kind: &str, location: &str, id: Option<&str>, options: Value, license: Option<Value>, check: bool) -> Result<Mount> {
        let existing = self.mounts()?;
        let id = match id {
            Some(id) => id.to_string(),
            None => {
                let stem = location.trim_end_matches('/').rsplit('/').next().unwrap_or(kind);
                let stem = stem.rsplit_once('.').map(|(s, _)| s).filter(|s| !s.is_empty()).unwrap_or(stem);
                let mut slug: String = stem.to_ascii_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
                slug = slug.trim_matches('-').to_string();
                while slug.contains("--") {
                    slug = slug.replace("--", "-");
                }
                if slug.is_empty() {
                    slug = kind.to_string();
                }
                let mut candidate = slug.clone();
                let mut n = 2;
                while existing.iter().any(|m| m.id == candidate) {
                    candidate = format!("{slug}-{n}");
                    n += 1;
                }
                candidate
            }
        };
        if !is_token(&id, "._-") {
            return Err(BusError::bad_params(format!("`{id}` is not a source id ([a-z0-9][a-z0-9._-]*)")));
        }
        let mount = Mount { id, kind: kind.to_string(), location: location.to_string(), options: if options.is_object() { options } else { json!({}) }, license };
        if check {
            let offers = self.offers();
            if offers.kind(kind).is_none() {
                let known: Vec<&str> = offers.kinds.iter().map(|k| k.kind.as_str()).collect();
                return Err(BusError::unavailable(format!("no running plugin offers the source kind `{kind}` (offered: {})", if known.is_empty() { "none".to_string() } else { known.join(", ") })));
            }
            self.open_session(&mount)?;
        }
        project_file::add_mount(&self.config.project, &mount)?;
        Ok(mount)
    }

    /// Unmounts a source. Its imported assets stay in the project and the lock (state `source-missing`) unless
    /// `purge`, which removes them too (edited files are kept unless `force`).
    pub fn remove_source(&self, id: &str, purge: bool, force: bool) -> Result<Vec<String>> {
        let mut removed = Vec::new();
        if purge {
            let lock = Lock::load(&self.config.project)?;
            let items: Vec<String> = lock.imports.iter().filter(|e| e.source == id).map(|e| e.item.id.clone()).collect();
            for item in items {
                removed.extend(self.remove_entry(id, &item, true, force)?);
            }
        }
        self.close(id);
        if !project_file::remove_mount(&self.config.project, id)? {
            return Err(BusError::not_found(format!("no source `{id}` is mounted")));
        }
        Ok(removed)
    }

    // ------------------------------------------------------------------------------------ talking to plugins

    /// `<plugin id> <plugin version>` of the plugin that offers a source kind: part of every per-item cache key.
    fn plugin_stamp(&self, kind: &str) -> String {
        let plugins = self.backend.plugins();
        let offers = Offers::read(&plugins);
        let Some(plugin) = offers.kind(kind).map(|k| k.plugin.clone()) else { return String::new() };
        let version = plugins.iter().find(|p| p.id == plugin).and_then(|p| p.manifest.get("version").and_then(Value::as_str).map(str::to_string)).unwrap_or_default();
        format!("{plugin} {version}")
    }

    /// Where an item's fetched raw files are kept. The folder also records the plugin that fetched them
    /// (`plugin`): files fetched by another version count as not cached (a newer plugin may fetch more, such as a
    /// sidecar it now needs), but stay readable as the raw files of an already imported dependency.
    fn raw_dir(&self, mount: &Mount, item: &str) -> PathBuf {
        self.mount_cache(mount).join("raw").join(hash::key(item))
    }

    fn mount_cache(&self, mount: &Mount) -> PathBuf {
        self.config.cache.join("sources").join(hash::key(&format!("{}\n{}", mount.kind, mount.resolved(&self.config.project))))
    }

    /// Calls a method that may answer `{pending, job}`: polls until it is done, cancelled or too old.
    fn call_long(&self, service: &str, method: &str, params: Value, progress: &dyn Fn(u64, u64, &str)) -> Result<Value> {
        self.check_cancel()?;
        let answer = self.backend.call(service, method, params)?;
        if answer.get("pending").and_then(Value::as_bool) != Some(true) {
            return Ok(answer);
        }
        let job = answer.get("job").cloned().filter(|j| !j.is_null()).ok_or_else(|| BusError::plugin_error(format!("{service}.{method} answered pending without a job")))?;
        let started = Instant::now();
        let mut wait = Duration::from_millis(20);
        loop {
            std::thread::sleep(wait);
            wait = if started.elapsed() > Duration::from_secs(2) { Duration::from_millis(500) } else { Duration::from_millis(100) };
            let stop = if self.cancel.load(Ordering::SeqCst) {
                Some(BusError::new(CANCELLED, "cancelled"))
            } else if started.elapsed() > self.config.job_timeout {
                Some(BusError::timeout(format!("{service}.{method} did not finish in {:.0} s", self.config.job_timeout.as_secs_f64())))
            } else {
                None
            };
            if let Some(error) = stop {
                let _ = self.backend.call(service, "cancel", json!({ "job": job }));
                return Err(error);
            }
            let mut polled = self.backend.call(service, "poll", json!({ "job": job }))?;
            if polled.get("done").and_then(Value::as_bool) == Some(true) {
                return Ok(polled.get_mut("result").map(Value::take).unwrap_or(Value::Null));
            }
            if let Some(p) = polled.get("progress") {
                progress(p.get("done").and_then(Value::as_u64).unwrap_or(0), p.get("total").and_then(Value::as_u64).unwrap_or(0), p.get("message").and_then(Value::as_str).unwrap_or(""));
            }
        }
    }

    fn open_session(&self, mount: &Mount) -> Result<Session> {
        if let Some(session) = self.sessions.lock().unwrap().get(&mount.id) {
            return Ok(session.clone());
        }
        let offers = self.offers();
        if let Some(problem) = self.mount_problem(mount, &offers) {
            return Err(BusError::unavailable(format!("source `{}`: {problem}", mount.id)));
        }
        let decl = offers.kind(&mount.kind).expect("checked by mount_problem");
        let cache = self.mount_cache(mount);
        let scratch = cache.join("plugin");
        std::fs::create_dir_all(&scratch).map_err(|e| io(scratch.display(), e))?;
        let params = json!({ "kind": mount.kind, "location": mount.resolved(&self.config.project), "options": mount.options, "cache": scratch });
        let id = mount.id.clone();
        let answer = self.call_long(&decl.service, "open", params, &|done, total, message| self.announce(progress("browse", &id, None, "open", done, total, message)))?;
        let opened: Opened = parse(&format!("{}.open", decl.service), answer)?;
        // A new revision, or another version of the plugin that offers the kind, makes remembered listings and
        // thumbnails stale (a fixed plugin may now give a picture where it gave none).
        let stamp = cache.join("revision");
        let revision = format!("{}\n{}", opened.revision.clone().unwrap_or_default(), self.plugin_stamp(&mount.kind));
        if std::fs::read_to_string(&stamp).unwrap_or_default() != revision {
            let _ = std::fs::remove_dir_all(cache.join("thumbs"));
            let _ = std::fs::remove_dir_all(cache.join("listings"));
            let _ = std::fs::write(&stamp, &revision);
        }
        let session = Session { service: decl.service.clone(), opened };
        self.sessions.lock().unwrap().insert(mount.id.clone(), session.clone());
        Ok(session)
    }

    /// Opens a mounted source (or answers from the open one): its title, revision, licence and counts.
    pub fn open(&self, id: &str) -> Result<Opened> {
        Ok(self.open_session(&self.mount(id)?)?.opened)
    }

    /// Closes a source's handle, if it is open.
    pub fn close(&self, id: &str) {
        if let Some(session) = self.sessions.lock().unwrap().remove(id) {
            let _ = self.backend.call(&session.service, "close", json!({ "handle": session.opened.handle }));
        }
    }

    pub fn close_all(&self) {
        let ids: Vec<String> = self.sessions.lock().unwrap().keys().cloned().collect();
        ids.iter().for_each(|id| self.close(id));
    }

    /// A source method with the handle filled in. A handle the plugin forgot (its host restarted) is opened again once.
    fn source_call(&self, mount: &Mount, method: &str, mut params: Value, progress: &dyn Fn(u64, u64, &str)) -> Result<Value> {
        let mut again = true;
        loop {
            let session = self.open_session(mount)?;
            params["handle"] = json!(session.opened.handle);
            params["kind"] = json!(mount.kind);
            match self.call_long(&session.service, method, params.clone(), progress) {
                Err(e) if e.code == "not-found" && again => {
                    again = false;
                    self.close(&mount.id);
                }
                other => return other,
            }
        }
    }

    // ------------------------------------------------------------------------------------ browsing

    fn mark_imported(&self, source: &str, items: &mut [Item]) {
        if let Ok(lock) = Lock::load(&self.config.project) {
            for item in items {
                item.imported = lock.find(source, &item.id).and_then(|e| e.main_file()).map(|f| f.path.clone());
            }
        }
    }

    /// One page of a mounted source. Each item's `imported` is the project file it became, if it was imported.
    /// When the source cannot be reached, the page remembered from last time is answered with `cached: true`.
    pub fn browse(&self, id: &str, path: &str, query: Option<&str>, types: &[String], cursor: Option<&str>, limit: Option<u64>) -> Result<Listing> {
        let mount = self.mount(id)?;
        let mut params = json!({ "path": path, "limit": limit.unwrap_or(200) });
        if let Some(query) = query.filter(|q| !q.is_empty()) {
            params["query"] = json!(query);
        }
        if !types.is_empty() {
            params["types"] = json!(types);
        }
        if let Some(cursor) = cursor {
            params["cursor"] = json!(cursor);
        }
        let remembered = self.mount_cache(&mount).join("listings").join(format!("{}.json", hash::key(&params.to_string())));
        let source = id.to_string();
        let answer = self.source_call(&mount, "list", params, &|done, total, message| self.announce(progress("browse", &source, None, "list", done, total, message)));
        let mut listing: Listing = match answer {
            Ok(value) => {
                let listing: Listing = parse("list", value)?;
                if let Some(dir) = remembered.parent() {
                    let _ = std::fs::create_dir_all(dir);
                }
                let _ = std::fs::write(&remembered, serde_json::to_string(&listing).unwrap_or_default());
                listing
            }
            Err(e) if e.code == "unavailable" || e.code == "timeout" => match std::fs::read_to_string(&remembered).ok().and_then(|t| serde_json::from_str::<Listing>(&t).ok()) {
                Some(listing) => Listing { cached: true, ..listing },
                None => return Err(e),
            },
            Err(e) => return Err(e),
        };
        self.mark_imported(id, &mut listing.items);
        Ok(listing)
    }

    /// One item with its dependencies and metadata.
    pub fn describe(&self, id: &str, item: &str) -> Result<Item> {
        let mount = self.mount(id)?;
        let mut described = self.describe_item(&mount, item)?;
        self.mark_imported(id, std::slice::from_mut(&mut described));
        Ok(described)
    }

    fn describe_item(&self, mount: &Mount, item: &str) -> Result<Item> {
        let answer = self.source_call(mount, "describe", json!({ "id": item }), &|_, _, _| {})?;
        let mut described: Item = parse("describe", answer)?;
        if described.id.is_empty() {
            described.id = item.to_string();
        }
        if described.name.is_empty() {
            described.name = item.rsplit('/').next().unwrap_or(item).to_string();
        }
        Ok(described)
    }

    /// The picture of an item, from the cache or asked from the plugin once. `None`: it has none.
    pub fn thumbnail(&self, id: &str, item: &str, size: u32) -> Result<Option<PathBuf>> {
        let mount = self.mount(id)?;
        let thumbs = self.mount_cache(&mount).join("thumbs");
        let stem = format!("{}-{size}", hash::key(&format!("{item}\n{}", self.plugin_stamp(&mount.kind))));
        for ext in ["png", "jpg", "jpeg"] {
            let path = thumbs.join(format!("{stem}.{ext}"));
            if path.is_file() {
                return Ok(Some(path));
            }
        }
        if thumbs.join(format!("{stem}.none")).exists() {
            return Ok(None);
        }
        let into = thumbs.join(unique("tmp"));
        std::fs::create_dir_all(&into).map_err(|e| io(into.display(), e))?;
        let answer = self.source_call(&mount, "thumbnail", json!({ "id": item, "size": size, "into": into }), &|_, _, _| {});
        let result = (|| {
            let answer = answer?;
            let Some(path) = answer.get("path").and_then(Value::as_str) else {
                let _ = std::fs::write(thumbs.join(format!("{stem}.none")), "");
                return Ok(None);
            };
            let written = if Path::new(path).is_absolute() { PathBuf::from(path) } else { into.join(path) };
            if !written.is_file() {
                return Err(BusError::plugin_error(format!("thumbnail answered {path}, which is not a file")));
            }
            let ext = written.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).filter(|e| e == "jpg" || e == "jpeg").unwrap_or_else(|| "png".into());
            let kept = thumbs.join(format!("{stem}.{ext}"));
            move_file(&written, &kept).map_err(|e| io(kept.display(), e))?;
            Ok(Some(kept))
        })();
        let _ = std::fs::remove_dir_all(&into);
        result
    }

    // ------------------------------------------------------------------------------------ import

    fn hashes(&self) -> HashCache {
        HashCache::load(&self.config.project.join(".sgpu/assets/hashes.json"))
    }

    fn file_states(&self, entry: &Entry, hashes: &mut HashCache) -> Vec<FileStatus> {
        entry
            .files
            .iter()
            .map(|f| {
                let state = match hashes.get(&self.config.project.join(&f.path)) {
                    None => "missing",
                    Some((sha, _)) if sha == f.sha256 => "ok",
                    Some(_) => "edited",
                };
                FileStatus { path: f.path.clone(), state: state.into() }
            })
            .collect()
    }

    /// The items to import in order, dependencies first: `(item, was asked for)`. A dependency cycle is cut.
    fn plan(&self, mount: &Mount, ids: &[String], warnings: &mut Vec<String>, failed: &mut Vec<Problem>) -> Vec<(Item, bool)> {
        fn visit(reg: &Registry, mount: &Mount, id: &str, asked: bool, state: &mut HashMap<String, u8>, order: &mut Vec<(Item, bool)>, warnings: &mut Vec<String>, failed: &mut Vec<Problem>, total: usize) -> bool {
            match state.get(id) {
                Some(2) => {
                    if asked {
                        if let Some(slot) = order.iter_mut().find(|(item, _)| item.id == id) {
                            slot.1 = true;
                        }
                    }
                    return true;
                }
                Some(1) => {
                    warnings.push(format!("a dependency cycle goes through `{id}`: cut there"));
                    return true;
                }
                Some(_) => return false,
                None => {}
            }
            state.insert(id.to_string(), 1);
            reg.announce(progress("import", &mount.id, Some(id), "describe", order.len() as u64, total as u64, ""));
            let item = match reg.check_cancel().and_then(|_| reg.describe_item(mount, id)) {
                Ok(item) => item,
                Err(e) => {
                    failed.push(Problem { source: mount.id.clone(), item: id.to_string(), code: e.code, message: e.message });
                    state.insert(id.to_string(), 3);
                    return false;
                }
            };
            for dep in &item.depends_on {
                if dep != id && !visit(reg, mount, dep, false, state, order, warnings, failed, total) {
                    failed.push(Problem { source: mount.id.clone(), item: id.to_string(), code: "not-found".into(), message: format!("its dependency `{dep}` could not be described") });
                    state.insert(id.to_string(), 3);
                    return false;
                }
            }
            state.insert(id.to_string(), 2);
            order.push((item, asked));
            true
        }
        let (mut state, mut order) = (HashMap::new(), Vec::new());
        for id in ids {
            visit(self, mount, id, true, &mut state, &mut order, warnings, failed, ids.len());
        }
        order
    }

    /// Imports items of a mounted source, with everything they depend on. An item that is already imported and
    /// intact is skipped unless `force`. `options`: passed to the importers and recorded in the lock.
    pub fn import(&self, id: &str, items: &[String], options: Value, force: bool) -> Result<ImportReport> {
        self.begin();
        self.import_as("import", id, items, options, force)
    }

    fn import_as(&self, op: &str, id: &str, items: &[String], options: Value, force: bool) -> Result<ImportReport> {
        let mount = self.mount(id)?;
        let mut report = ImportReport::default();
        let mut lock = Lock::load(&self.config.project)?;
        let mut hashes = self.hashes();
        self.open_session(&mount)?;
        let planned = self.plan(&mount, items, &mut report.warnings, &mut report.failed);
        let mut works = Vec::new();
        for (item, requested) in planned {
            if let Some(entry) = lock.find(id, &item.id) {
                let intact = self.file_states(entry, &mut hashes).iter().all(|f| f.state == "ok");
                // A dependency that is already there is used as it is; so is an asked item unless forced.
                if intact && (!force || !requested) {
                    if requested {
                        report.skipped.push(Problem { source: id.into(), item: item.id.clone(), code: "already-imported".into(), message: format!("already imported as {}", entry.main_file().map(|f| f.path.as_str()).unwrap_or("?")) });
                        if !entry.requested {
                            let mut entry = entry.clone();
                            entry.requested = true;
                            lock.put(entry);
                            lock.save(&self.config.project)?;
                        }
                    }
                    continue;
                }
            }
            let options = if options.as_object().is_some_and(|o| !o.is_empty()) { options.clone() } else { lock.find(id, &item.id).map(|e| e.options.clone()).filter(Value::is_object).unwrap_or_else(|| json!({})) };
            let requested = requested || lock.find(id, &item.id).is_some_and(|e| e.requested);
            works.push(Work { item, requested, options, pinned: None });
        }
        let mut differs = Vec::new();
        self.materialize(op, &mount, works, Mode::Import, force, &mut lock, &mut hashes, &mut report.imported, &mut report.failed, &mut differs);
        hashes.save();
        let cancelled = self.cancel.load(Ordering::SeqCst);
        self.announce(progress(op, id, None, if report.failed.is_empty() && !cancelled { "done" } else { "failed" }, report.imported.len() as u64, (report.imported.len() + report.failed.len()) as u64, ""));
        Ok(report)
    }

    fn read_raw_manifest(dir: &Path) -> Option<Vec<RawFile>> {
        serde_json::from_str(&std::fs::read_to_string(dir.join("manifest.json")).ok()?).ok()
    }

    /// True when the cache still holds exactly the raw files a lock entry names.
    fn raw_cached(&self, mount: &Mount, dir: &Path, pinned: &Entry) -> bool {
        std::fs::read_to_string(dir.join("plugin")).unwrap_or_default() == self.plugin_stamp(&mount.kind)
            && pinned.raw.iter().all(|r| hash::file(&dir.join("files").join(&r.path)).is_ok_and(|sha| sha == r.sha256))
    }

    /// Fetches, imports and writes the given items in order. In `Restore` the lock is the truth: the same raw files,
    /// the same importers, and nothing is recorded.
    #[allow(clippy::too_many_arguments)]
    fn materialize(&self, op: &str, mount: &Mount, works: Vec<Work>, mode: Mode, force: bool, lock: &mut Lock, hashes: &mut HashCache, done: &mut Vec<Imported>, failed: &mut Vec<Problem>, differs: &mut Vec<String>) {
        if works.is_empty() {
            return;
        }
        let project = &self.config.project;
        let source = mount.id.clone();
        let cache = self.mount_cache(mount);
        let raw_dir = |item: &str| self.raw_dir(mount, item);
        let stamp = self.plugin_stamp(&mount.kind);
        let fail = |failed: &mut Vec<Problem>, item: &str, e: BusError| failed.push(Problem { source: source.clone(), item: item.to_string(), code: e.code, message: e.message });
        let total = works.len() as u64;
        let mut broken: HashSet<String> = HashSet::new();

        // ---- 1. the raw files, in one fetch
        let wanted: Vec<String> = works.iter().filter(|w| !w.pinned.as_ref().is_some_and(|p| self.raw_cached(mount, &raw_dir(&w.item.id), p))).map(|w| w.item.id.clone()).collect();
        if !wanted.is_empty() {
            let into = cache.join("tmp").join(unique("fetch"));
            let fetched = (|| -> Result<Vec<Fetched>> {
                std::fs::create_dir_all(&into).map_err(|e| io(into.display(), e))?;
                self.announce(progress(op, &source, None, "fetch", 0, wanted.len() as u64, ""));
                let answer = self.source_call(mount, "fetch", json!({ "ids": wanted, "into": into }), &|d, t, m| self.announce(progress(op, &source, None, "fetch", d, t, m)))?;
                parse("fetch", answer.get("files").cloned().unwrap_or(Value::Null))
            })();
            match fetched {
                Err(e) => {
                    for id in &wanted {
                        fail(failed, id, e.clone());
                        broken.insert(id.clone());
                    }
                }
                Ok(files) => {
                    for id in &wanted {
                        let stored = (|| -> Result<()> {
                            let mine: Vec<&Fetched> = files.iter().filter(|f| &f.id == id).collect();
                            if mine.is_empty() {
                                return Err(BusError::plugin_error("fetch wrote no file for it"));
                            }
                            let dir = raw_dir(id);
                            let _ = std::fs::remove_dir_all(&dir);
                            let mut manifest = Vec::new();
                            for f in &mine {
                                let rel = clean_rel(&f.path).ok_or_else(|| BusError::plugin_error(format!("fetch named `{}`: paths must be relative to `into`", f.path)))?;
                                let kept = dir.join("files").join(&rel);
                                // Linked, not moved: one written file may be named for two items (a .bin that is an item of
                                // its own and the sidecar of a .gltf). The whole `into` folder is removed afterwards.
                                link_or_copy(&into.join(&rel), &kept).map_err(|e| BusError::plugin_error(format!("fetch named `{rel}`, which it did not write: {e}")))?;
                                let sha = hash::file(&kept).map_err(|e| io(kept.display(), e))?;
                                let size = std::fs::metadata(&kept).map(|m| m.len()).unwrap_or(0);
                                let format = if f.format.is_empty() { rel.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default() } else { f.format.to_ascii_lowercase() };
                                manifest.push(RawFile { path: rel, format, role: if f.role == "sidecar" { "sidecar".into() } else { "main".into() }, sha256: sha, size, importer: None, importer_version: None });
                            }
                            if !manifest.iter().any(|r| r.role == "main") {
                                manifest[0].role = "main".into();
                            }
                            let _ = std::fs::write(dir.join("plugin"), &stamp);
                            std::fs::write(dir.join("manifest.json"), serde_json::to_string_pretty(&manifest).unwrap_or_default()).map_err(|e| io(dir.display(), e))
                        })();
                        if let Err(e) = stored {
                            fail(failed, id, e);
                            broken.insert(id.clone());
                        }
                    }
                }
            }
            let _ = std::fs::remove_dir_all(&into);
        }

        // ---- 2. item by item, dependencies first
        let offers = self.offers();
        let overrides = project_file::importer_overrides(project).unwrap_or_default();
        // What each item of this run (and of the lock) became, for `deps`.
        let mut produced: HashMap<String, Vec<OutFile>> = lock.imports.iter().filter(|e| e.source == source).map(|e| (e.item.id.clone(), e.files.clone())).collect();
        for (n, work) in works.into_iter().enumerate() {
            let id = work.item.id.clone();
            if broken.contains(&id) {
                continue;
            }
            if let Err(e) = self.check_cancel() {
                fail(failed, &id, e);
                continue;
            }
            if let Some(dep) = work.item.depends_on.iter().find(|d| broken.contains(*d)) {
                fail(failed, &id, BusError::plugin_error(format!("its dependency `{dep}` was not imported")));
                broken.insert(id);
                continue;
            }
            self.announce(progress(op, &source, Some(&id), "import", n as u64, total, &work.item.name));
            let staging = project.join(".sgpu/assets/staging").join(unique("import"));
            let result = self.import_one(mount, &work, mode, force, &raw_dir(&id), &staging, &offers, &overrides, &produced, lock, hashes, differs);
            let _ = std::fs::remove_dir_all(&staging);
            match result {
                Ok(entry) => {
                    produced.insert(id.clone(), entry.files.clone());
                    done.push(Imported { source: source.clone(), item: id, name: entry.item.name.clone(), requested: entry.requested, files: entry.files.iter().map(|f| f.path.clone()).collect(), main: entry.main_file().map(|f| f.path.clone()), warnings: entry.warnings.clone() });
                    if mode == Mode::Import {
                        lock.put(entry);
                        if let Err(e) = lock.save(project) {
                            fail(failed, "", e);
                        }
                    }
                }
                Err(e) => {
                    fail(failed, &id, e);
                    broken.insert(id);
                }
            }
        }
        let _ = std::fs::remove_dir(project.join(".sgpu/assets/staging"));
    }

    #[allow(clippy::too_many_arguments)]
    fn import_one(&self, mount: &Mount, work: &Work, mode: Mode, force: bool, raw_dir: &Path, staging: &Path, offers: &Offers, overrides: &BTreeMap<String, String>, produced: &HashMap<String, Vec<OutFile>>, lock: &Lock, hashes: &mut HashCache, differs: &mut Vec<String>) -> Result<Entry> {
        let project = &self.config.project;
        let item = &work.item;
        let mut raw = Self::read_raw_manifest(raw_dir).ok_or_else(|| BusError::plugin_error("its raw files are not in the cache"))?;
        if let Some(pinned) = &work.pinned {
            let key = |files: &[RawFile]| -> Vec<(String, String)> {
                let mut k: Vec<(String, String)> = files.iter().map(|r| (r.path.clone(), r.sha256.clone())).collect();
                k.sort();
                k
            };
            if key(&raw) != key(&pinned.raw) {
                return Err(BusError::new("source-changed", "the source's files are not the ones the lock recorded: re-import it (asset reimport) to take the new ones"));
            }
        }
        let folder = clean_folder(&item.path);
        let target = if folder.is_empty() { format!("Assets/{}", mount.id) } else { format!("Assets/{}/{folder}", mount.id) };
        std::fs::create_dir_all(staging).map_err(|e| io(staging.display(), e))?;
        let abs = |r: &RawFile| raw_dir.join("files").join(&r.path);
        let deps: Vec<Value> = item
            .depends_on
            .iter()
            .map(|dep| {
                let files = produced.get(dep).cloned().unwrap_or_default();
                let entry = lock.find(&mount.id, dep);
                let dep_raw: Vec<Value> = Self::read_raw_manifest(&self.raw_dir(mount, dep))
                    .unwrap_or_default()
                    .iter()
                    .map(|r| json!({ "path": self.raw_dir(mount, dep).join("files").join(&r.path), "format": r.format, "role": r.role }))
                    .collect();
                json!({ "id": dep, "name": entry.map(|e| e.item.name.clone()).unwrap_or_default(), "type": entry.map(|e| e.item.kind.clone()).unwrap_or_default(),
                        "assets": files.iter().map(|f| json!({ "path": f.path, "type": f.kind })).collect::<Vec<_>>(), "raw": dep_raw })
            })
            .collect();

        // (path in staging, type, main)
        let mut assets: Vec<(String, String, bool)> = Vec::new();
        let mut warnings = Vec::new();
        for i in 0..raw.len() {
            if raw[i].role != "main" {
                continue;
            }
            let chosen = match work.pinned.as_ref().and_then(|p| p.raw.iter().find(|r| r.path == raw[i].path)).and_then(|r| r.importer.clone()) {
                Some(name) if name == COPY => Chosen::Copy,
                Some(name) => Chosen::Plugin(offers.importer(&name).cloned().ok_or_else(|| BusError::new("importer-missing", format!("it was imported with `{name}`, which no running plugin offers")))?),
                None => offers.choose(&raw[i].format, overrides)?,
            };
            let file = abs(&raw[i]);
            match &chosen {
                Chosen::Copy => {
                    let ext = Path::new(&raw[i].path).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_else(|| raw[i].format.rsplit('.').next().unwrap_or("").to_string());
                    let base = clean_name(&item.name);
                    let name = if ext.is_empty() || base.to_ascii_lowercase().ends_with(&format!(".{}", ext.to_ascii_lowercase())) { base } else { format!("{base}.{ext}") };
                    std::fs::copy(&file, staging.join(&name)).map_err(|e| io(file.display(), e))?;
                    assets.push((name, if item.kind.is_empty() { "other".into() } else { item.kind.clone() }, true));
                    for side in raw.iter().filter(|r| r.role != "main") {
                        let side_name = Path::new(&side.path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                        if !assets.iter().any(|a| a.0 == side_name) {
                            std::fs::copy(abs(side), staging.join(&side_name)).map_err(|e| io(side.path.clone(), e))?;
                            assets.push((side_name, "other".into(), false));
                        }
                    }
                    if !NATIVE_FORMATS.contains(&raw[i].format.rsplit('.').next().unwrap_or("")) {
                        warnings.push(format!("no importer handles `{}`: {} was copied unchanged, and the engine does not read that format", raw[i].format, raw[i].path));
                    }
                }
                Chosen::Plugin(decl) => {
                    let siblings: Vec<Value> = raw.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, r)| json!({ "path": abs(r), "format": r.format, "role": r.role })).collect();
                    let params = json!({ "importer": decl.id, "file": file, "format": raw[i].format, "into": staging, "target": target, "options": work.options,
                        "item": { "id": item.id, "name": item.name, "path": item.path, "type": item.kind }, "source": { "id": mount.id, "kind": mount.kind }, "siblings": siblings, "deps": deps });
                    let (source, id) = (mount.id.clone(), item.id.clone());
                    let answer = self.call_long(&decl.service, "import", params, &|d, t, m| self.announce(progress("import", &source, Some(&id), "import", d, t, m)))?;
                    let listed = answer.get("assets").and_then(Value::as_array).cloned().unwrap_or_default();
                    if listed.is_empty() {
                        return Err(BusError::plugin_error(format!("the importer `{}` produced no asset from {}", decl.name(), raw[i].path)));
                    }
                    let any_main = listed.iter().any(|a| a.get("main").and_then(Value::as_bool) == Some(true));
                    for (k, asset) in listed.iter().enumerate() {
                        let path = asset.get("path").and_then(Value::as_str).and_then(clean_rel).ok_or_else(|| BusError::plugin_error(format!("the importer `{}` named an asset without a relative `path`", decl.name())))?;
                        let main = assets.iter().all(|a| !a.2) && if any_main { asset.get("main").and_then(Value::as_bool) == Some(true) } else { k == 0 };
                        if !assets.iter().any(|a| a.0 == path) {
                            assets.push((path, asset.get("type").and_then(Value::as_str).unwrap_or(&decl.produces).to_string(), main));
                        }
                    }
                    warnings.extend(answer.get("warnings").and_then(Value::as_array).into_iter().flatten().filter_map(|w| w.as_str().map(str::to_string)));
                }
            }
            raw[i].importer = Some(chosen.name());
            raw[i].importer_version = Some(chosen.version());
        }
        if assets.is_empty() {
            return Err(BusError::plugin_error("nothing was produced"));
        }

        // ---- check, then move into the project
        let old = lock.find(&mount.id, &item.id).cloned();
        let mut files = Vec::new();
        // Files another item of this source already put there with the same bytes (a .bin that is an item of its own
        // and comes again beside its .gltf): that item keeps owning them.
        let mut shared: HashSet<String> = HashSet::new();
        for (rel, _, _) in &assets {
            if !staging.join(rel).is_file() {
                return Err(BusError::plugin_error(format!("the importer named `{rel}`, which it did not write")));
            }
            let dest_rel = format!("{target}/{rel}");
            let dest = project.join(&dest_rel);
            if let Some(owner) = lock.owner(&dest_rel).filter(|o| !o.is(&mount.id, &item.id)) {
                let recorded = owner.files.iter().find(|f| f.path == dest_rel).map(|f| f.sha256.clone()).unwrap_or_default();
                if hash::file(&staging.join(rel)).is_ok_and(|sha| sha == recorded) {
                    shared.insert(rel.clone());
                    continue;
                }
            }
            if mode == Mode::Import && dest.exists() {
                match lock.owner(&dest_rel) {
                    Some(owner) if !owner.is(&mount.id, &item.id) => return Err(BusError::new("conflict", format!("{dest_rel} belongs to the imported item `{}`: two items of one folder produce the same file name", owner.item.id))),
                    Some(owner) => {
                        let recorded = owner.files.iter().find(|f| f.path == dest_rel).map(|f| f.sha256.clone()).unwrap_or_default();
                        if !force && hashes.get(&dest).is_some_and(|(sha, _)| sha != recorded) {
                            return Err(BusError::new("edited", format!("{dest_rel} was edited in the project: force overwrites it")));
                        }
                    }
                    None if !force => return Err(BusError::new("conflict", format!("{dest_rel} exists and does not come from an import: move it away, or force overwrites it"))),
                    None => {}
                }
            }
        }
        for (rel, kind, main) in assets.iter().filter(|a| !shared.contains(&a.0)) {
            let dest_rel = format!("{target}/{rel}");
            let dest = project.join(&dest_rel);
            let staged = staging.join(rel);
            let (sha, size) = (hash::file(&staged).map_err(|e| io(staged.display(), e))?, std::fs::metadata(&staged).map(|m| m.len()).unwrap_or(0));
            if mode == Mode::Restore {
                let recorded = work.pinned.as_ref().and_then(|p| p.files.iter().find(|f| f.path == dest_rel)).map(|f| f.sha256.clone());
                match hashes.get(&dest) {
                    // A file that is there is left alone unless it is the edited one and force was asked.
                    Some((now, _)) if Some(&now) == recorded.as_ref() || !force => {
                        files.push(OutFile { path: dest_rel, kind: kind.clone(), sha256: sha, size, main: *main });
                        continue;
                    }
                    _ => {}
                }
                if recorded.as_ref() != Some(&sha) {
                    differs.push(dest_rel.clone());
                }
            }
            move_file(&staged, &dest).map_err(|e| io(dest.display(), e))?;
            hashes.forget(&dest);
            files.push(OutFile { path: dest_rel, kind: kind.clone(), sha256: sha, size, main: *main });
        }
        // Files the earlier import produced and this one does not: gone, unless they were edited.
        if let (Mode::Import, Some(old)) = (mode, &old) {
            for f in old.files.iter().filter(|f| !files.iter().any(|n| n.path == f.path)) {
                let path = project.join(&f.path);
                if force || hashes.get(&path).is_some_and(|(sha, _)| sha == f.sha256) {
                    let _ = std::fs::remove_file(&path);
                    if let Some(dir) = path.parent() {
                        prune_empty(dir, project);
                    }
                }
            }
        }
        let session = self.sessions.lock().unwrap().get(&mount.id).cloned();
        let license = [mount.license.as_ref(), item.license.as_ref(), session.as_ref().and_then(|s| s.opened.license.as_ref())].into_iter().flatten().find_map(License::from_value).or_else(|| work.pinned.as_ref().and_then(|p| p.license.clone()));
        Ok(Entry {
            source: mount.id.clone(),
            kind: mount.kind.clone(),
            location: mount.location.clone(),
            item: LockItem { id: item.id.clone(), name: item.name.clone(), path: item.path.clone(), kind: item.kind.clone() },
            requested: work.requested,
            depends_on: item.depends_on.clone(),
            item_revision: item.revision.clone().or_else(|| work.pinned.as_ref().and_then(|p| p.item_revision.clone())),
            revision: session.and_then(|s| s.opened.revision).or_else(|| work.pinned.as_ref().and_then(|p| p.revision.clone())),
            license,
            raw,
            options: work.options.clone(),
            files,
            warnings,
        })
    }

    /// Imports again what is in the lock: everything, one source (`source id`), or what lies at / under a project
    /// path. Edited files are overwritten only with `force`.
    pub fn reimport(&self, filter: Option<&str>, force: bool) -> Result<ImportReport> {
        self.begin();
        let lock = Lock::load(&self.config.project)?;
        let chosen = self.select(&lock, filter)?;
        let mut by_source: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for entry in chosen {
            by_source.entry(entry.source.clone()).or_default().push(entry.item.id.clone());
        }
        let mut report = ImportReport::default();
        for (source, items) in by_source {
            // Edited files stop an item unless forced: the pipeline's own check does that. "Already imported" must not.
            match self.reimport_source(&source, &items, force) {
                Ok(part) => {
                    report.imported.extend(part.imported);
                    report.skipped.extend(part.skipped);
                    report.failed.extend(part.failed);
                    report.warnings.extend(part.warnings);
                }
                Err(e) => report.failed.extend(items.iter().map(|item| Problem { source: source.clone(), item: item.clone(), code: if e.code == "unavailable" || e.code == "not-found" { "source-missing".into() } else { e.code.clone() }, message: e.message.clone() })),
            }
        }
        Ok(report)
    }

    fn reimport_source(&self, id: &str, items: &[String], force: bool) -> Result<ImportReport> {
        let mount = self.mount(id)?;
        let mut report = ImportReport::default();
        let mut lock = Lock::load(&self.config.project)?;
        let mut hashes = self.hashes();
        self.open_session(&mount)?;
        let planned = self.plan(&mount, items, &mut report.warnings, &mut report.failed);
        let asked: HashSet<&String> = items.iter().collect();
        let mut works = Vec::new();
        for (item, _) in planned {
            let entry = lock.find(id, &item.id);
            if !asked.contains(&item.id) && entry.is_some_and(|e| self.file_states(e, &mut hashes).iter().all(|f| f.state == "ok")) {
                continue; // a dependency outside the selection that is fine
            }
            let requested = entry.map(|e| e.requested).unwrap_or(false);
            let options = entry.map(|e| e.options.clone()).filter(Value::is_object).unwrap_or_else(|| json!({}));
            works.push(Work { item, requested, options, pinned: None });
        }
        let mut differs = Vec::new();
        self.materialize("reimport", &mount, works, Mode::Import, force, &mut lock, &mut hashes, &mut report.imported, &mut report.failed, &mut differs);
        hashes.save();
        self.announce(progress("reimport", id, None, if report.failed.is_empty() { "done" } else { "failed" }, report.imported.len() as u64, (report.imported.len() + report.failed.len()) as u64, ""));
        Ok(report)
    }

    /// Entries by filter: none = all; a mounted or recorded source id; else a project path (a file or a folder).
    fn select<'a>(&self, lock: &'a Lock, filter: Option<&str>) -> Result<Vec<&'a Entry>> {
        let Some(filter) = filter.filter(|f| !f.is_empty()) else { return Ok(lock.imports.iter().collect()) };
        if lock.imports.iter().any(|e| e.source == filter) && !self.config.project.join(filter).exists() {
            return Ok(lock.imports.iter().filter(|e| e.source == filter).collect());
        }
        let rel = self.rel(filter);
        let prefix = format!("{}/", rel.trim_end_matches('/'));
        let found: Vec<&Entry> = lock.imports.iter().filter(|e| e.files.iter().any(|f| f.path == rel || f.path.starts_with(&prefix))).collect();
        if found.is_empty() {
            return Err(BusError::not_found(format!("nothing imported at `{filter}` (a source id, or a project path of an imported file or folder)")));
        }
        Ok(found)
    }

    /// A path as the lock writes it: project-relative with `/`.
    pub fn rel(&self, path: &str) -> String {
        let p = Path::new(path);
        let p = if p.is_absolute() { p.canonicalize().map(crate::plain_path).unwrap_or_else(|_| p.to_path_buf()) } else { p.to_path_buf() };
        let rel = p.strip_prefix(&self.config.project).unwrap_or(&p);
        rel.components().filter_map(|c| if let Component::Normal(n) = c { Some(n.to_string_lossy().into_owned()) } else { None }).collect::<Vec<_>>().join("/")
    }

    // ------------------------------------------------------------------------------------ restore, state

    /// Makes every imported file that is missing again, from the lock and the mounted sources: the same raw files
    /// (checked by hash), the same importers. Files that are there are not touched; a file that differs from the
    /// lock is kept unless `force`. The report says what could not be restored and why.
    pub fn restore(&self, force: bool) -> Result<RestoreReport> {
        self.begin();
        let lock = Lock::load(&self.config.project)?;
        let mut hashes = self.hashes();
        let mut report = RestoreReport::default();
        let mounts = self.mounts()?;
        let mut by_source: BTreeMap<String, Vec<Entry>> = BTreeMap::new();
        for entry in &lock.imports {
            let states = self.file_states(entry, &mut hashes);
            let (missing, edited) = (states.iter().any(|f| f.state == "missing"), states.iter().any(|f| f.state == "edited"));
            if edited && !force {
                for f in states.iter().filter(|f| f.state == "edited") {
                    report.kept.push(Problem { source: entry.source.clone(), item: entry.item.id.clone(), code: "edited".into(), message: format!("{} differs from the lock and was kept", f.path) });
                }
            }
            if missing || (edited && force) {
                by_source.entry(entry.source.clone()).or_default().push(entry.clone());
            } else if !edited {
                report.intact += 1;
            }
        }
        for (source, entries) in by_source {
            let all_failed = |report: &mut RestoreReport, code: &str, message: String| report.failed.extend(entries.iter().map(|e| Problem { source: source.clone(), item: e.item.id.clone(), code: code.into(), message: message.clone() }));
            let Some(mount) = mounts.iter().find(|m| m.id == source) else {
                all_failed(&mut report, "source-missing", format!("the source `{source}` is not mounted any more (it was {} at {}): mount it again with that id", entries[0].kind, entries[0].location));
                continue;
            };
            if mount.kind != entries[0].kind {
                all_failed(&mut report, "source-changed", format!("the source `{source}` is now of kind `{}`, the lock recorded `{}`", mount.kind, entries[0].kind));
                continue;
            }
            // Raw files still in the cache need no source at all; otherwise it must open.
            let need_source = entries.iter().any(|e| !self.raw_cached(mount, &self.raw_dir(mount, &e.item.id), e));
            if need_source {
                if let Err(e) = self.open_session(mount) {
                    all_failed(&mut report, if e.code == "unavailable" { "source-missing" } else { &e.code }, e.message.clone());
                    continue;
                }
            }
            // Dependencies first.
            let mut ordered: Vec<Entry> = Vec::new();
            let mut left = entries.clone();
            while !left.is_empty() {
                let ready = left.iter().position(|e| e.depends_on.iter().all(|d| !left.iter().any(|o| &o.item.id == d && o.item.id != e.item.id))).unwrap_or(0);
                ordered.push(left.remove(ready));
            }
            let works: Vec<Work> = ordered
                .into_iter()
                .map(|e| Work { item: Item { id: e.item.id.clone(), name: e.item.name.clone(), path: e.item.path.clone(), kind: e.item.kind.clone(), depends_on: e.depends_on.clone(), revision: e.item_revision.clone(), ..Item::default() }, requested: e.requested, options: if e.options.is_object() { e.options.clone() } else { json!({}) }, pinned: Some(e) })
                .collect();
            let mut scratch = lock.clone();
            self.materialize("restore", mount, works, Mode::Restore, force, &mut scratch, &mut hashes, &mut report.restored, &mut report.failed, &mut report.differs);
        }
        hashes.save();
        self.announce(progress("restore", "", None, if report.ok() { "done" } else { "failed" }, report.restored.len() as u64, (report.restored.len() + report.failed.len()) as u64, ""));
        Ok(report)
    }

    /// The state of every imported item. Without `check_sources` nothing is asked from a plugin: files are compared
    /// with the lock, and a source is `source-missing` when it is not mounted, nobody offers its kind or its path is
    /// gone. With it each source is opened and its revision compared (`source-changed`).
    pub fn status(&self, check_sources: bool) -> Result<Vec<Status>> {
        let lock = Lock::load(&self.config.project)?;
        let mut hashes = self.hashes();
        let (mounts, offers) = (self.mounts()?, self.offers());
        // Per source: (state, detail, revision now)
        let mut sources: HashMap<String, (String, String, Option<String>)> = HashMap::new();
        let mut out = Vec::new();
        for entry in &lock.imports {
            let (source_state, detail, revision) = sources
                .entry(entry.source.clone())
                .or_insert_with(|| {
                    let Some(mount) = mounts.iter().find(|m| m.id == entry.source) else { return ("source-missing".into(), format!("the source `{}` is not mounted", entry.source), None) };
                    if self.config.offline {
                        return ("unchecked".into(), String::new(), None);
                    }
                    if let Some(problem) = self.mount_problem(mount, &offers) {
                        return ("source-missing".into(), problem, None);
                    }
                    if !check_sources {
                        return ("unchecked".into(), String::new(), None);
                    }
                    match self.open_session(mount) {
                        Ok(session) => ("ok".into(), String::new(), session.opened.revision),
                        Err(e) => ("source-missing".into(), e.message, None),
                    }
                })
                .clone();
            let files = self.file_states(entry, &mut hashes);
            let files_state = if files.iter().any(|f| f.state == "missing") { "missing" } else if files.iter().any(|f| f.state == "edited") { "edited" } else { "ok" };
            let (mut source_state, mut detail) = (source_state, detail);
            if source_state == "ok" || source_state == "unchecked" {
                if let (Some(then), Some(now)) = (&entry.revision, &revision) {
                    if then != now {
                        // The source changed somewhere. An item that carries a revision of its own is asked about itself.
                        let item_now = entry.item_revision.as_ref().and_then(|_| mounts.iter().find(|m| m.id == entry.source)).map(|mount| self.describe_item(mount, &entry.item.id));
                        match (&entry.item_revision, item_now) {
                            (Some(was), Some(Ok(item))) if item.revision.as_ref() == Some(was) => {}
                            (Some(_), Some(Err(e))) if e.code == "not-found" => {
                                source_state = "source-changed".into();
                                detail = "the source no longer has this item".into();
                            }
                            (Some(was), Some(Ok(item))) => {
                                source_state = "source-changed".into();
                                detail = format!("the item's revision is {}, it was {was} at import", item.revision.unwrap_or_else(|| "not given".into()));
                            }
                            _ => {
                                source_state = "source-changed".into();
                                detail = format!("the source's revision is {now}, it was {then} at import (the source gives no revision per item: reimport tells whether this one changed)");
                            }
                        }
                    }
                }
                if source_state != "source-changed" && !self.config.offline {
                    for r in entry.raw.iter().filter(|r| r.role == "main") {
                        let now = match r.importer.as_deref() {
                            Some(COPY) | None => offers.choose(&r.format, &project_file::importer_overrides(&self.config.project).unwrap_or_default()).ok(),
                            Some(name) => offers.importer(name).cloned().map(Chosen::Plugin),
                        };
                        let (was, was_version) = (r.importer.clone().unwrap_or_default(), r.importer_version.clone().unwrap_or_default());
                        match now {
                            Some(now) if now.name() == was && now.version() == was_version => {}
                            Some(now) => {
                                source_state = "importer-changed".into();
                                detail = format!("imported with {was} {was_version}; now {} {}", now.name(), now.version());
                            }
                            None => {
                                source_state = "importer-changed".into();
                                detail = format!("imported with {was}, which no running plugin offers");
                            }
                        }
                    }
                }
            }
            let state = if source_state == "ok" || source_state == "unchecked" { files_state.to_string() } else { source_state.clone() };
            out.push(Status { source: entry.source.clone(), item: entry.item.id.clone(), name: entry.item.name.clone(), kind: entry.item.kind.clone(), requested: entry.requested, state, files_state: files_state.into(), source_state, detail, main: entry.main_file().map(|f| f.path.clone()), files });
        }
        hashes.save();
        Ok(out)
    }

    /// Where a project file (or everything under a folder) comes from: source, item, licence, raw files, state.
    /// An empty answer: the path is not an imported file.
    pub fn where_from(&self, path: &str) -> Result<Vec<Provenance>> {
        let lock = Lock::load(&self.config.project)?;
        let rel = self.rel(path);
        let prefix = format!("{}/", rel.trim_end_matches('/'));
        let states = self.status(false)?;
        let mut out = Vec::new();
        for entry in &lock.imports {
            for f in entry.files.iter().filter(|f| f.path == rel || f.path.starts_with(&prefix)) {
                let status = states.iter().find(|s| s.source == entry.source && s.item == entry.item.id);
                let file_state = status.and_then(|s| s.files.iter().find(|x| x.path == f.path)).map(|x| x.state.clone()).unwrap_or_default();
                let source_state = status.map(|s| s.source_state.clone()).unwrap_or_default();
                out.push(Provenance {
                    file: f.path.clone(),
                    source: entry.source.clone(),
                    kind: entry.kind.clone(),
                    location: entry.location.clone(),
                    item: entry.item.clone(),
                    requested: entry.requested,
                    depends_on: entry.depends_on.clone(),
                    license: entry.license.clone(),
                    raw: entry.raw.clone(),
                    files: entry.files.iter().map(|x| x.path.clone()).collect(),
                    state: if source_state == "ok" || source_state == "unchecked" { file_state } else { source_state },
                    detail: status.map(|s| s.detail.clone()).unwrap_or_default(),
                });
            }
        }
        Ok(out)
    }

    /// Removes imports: by project path (a file or a folder), or `<source id>` + item id. The files are deleted
    /// (an edited one only with `force`) and the lock entries dropped. An item others depend on needs `force`.
    pub fn remove_import(&self, target: &str, item: Option<&str>, force: bool) -> Result<Vec<String>> {
        let lock = Lock::load(&self.config.project)?;
        let chosen: Vec<(String, String)> = match item {
            Some(item) => vec![(target.to_string(), item.to_string())],
            None => self.select(&lock, Some(target))?.into_iter().map(|e| (e.source.clone(), e.item.id.clone())).collect(),
        };
        let mut removed = Vec::new();
        for (source, item) in &chosen {
            let others: Vec<String> = lock.dependents(source, item).iter().filter(|e| !chosen.iter().any(|(s, i)| e.is(s, i))).map(|e| e.item.name.clone()).collect();
            if !others.is_empty() && !force {
                return Err(BusError::new("conflict", format!("`{item}` is needed by {}: remove those too, or force", others.join(", "))));
            }
        }
        for (source, item) in &chosen {
            removed.extend(self.remove_entry(source, item, true, force)?);
        }
        Ok(removed)
    }

    fn remove_entry(&self, source: &str, item: &str, delete_files: bool, force: bool) -> Result<Vec<String>> {
        let project = &self.config.project;
        let mut lock = Lock::load(project)?;
        let mut hashes = self.hashes();
        let entry = lock.find(source, item).cloned().ok_or_else(|| BusError::not_found(format!("`{item}` of `{source}` is not imported")))?;
        let mut removed = Vec::new();
        if delete_files {
            if !force {
                if let Some(f) = self.file_states(&entry, &mut hashes).iter().find(|f| f.state == "edited") {
                    return Err(BusError::new("edited", format!("{} was edited in the project: force removes it anyway", f.path)));
                }
            }
            for f in &entry.files {
                let path = project.join(&f.path);
                if std::fs::remove_file(&path).is_ok() {
                    removed.push(f.path.clone());
                }
                hashes.forget(&path);
                if let Some(dir) = path.parent() {
                    prune_empty(dir, project);
                }
            }
        }
        lock.remove(source, item);
        lock.save(project)?;
        hashes.save();
        Ok(removed)
    }
}

impl Drop for Registry {
    fn drop(&mut self) {
        self.close_all();
    }
}
