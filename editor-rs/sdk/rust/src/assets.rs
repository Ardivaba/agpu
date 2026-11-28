//! Asset sources and importers (CONTRACT.md, "Asset sources and importers (v0.1)"): write only your logic.
//!
//! A source is a type with [`Source`]: say its `kind`, what its `items` are and how to `fetch_item` one; register it
//! with `Plugin::source`. The SDK does the rest of the contract: handles (`not-found` for one it does not know),
//! `list` with folders derived from the items' paths, the query, the `types` filter and paging, `describe`, the
//! shape of `fetch`'s answer, the licence object, params checks (`bad-params`), a missing location (`unavailable`),
//! and long work: every call runs as a job on a thread of its own that answers in place when it is quick and
//! `{pending, job}` when it is not, with `poll` and `cancel`.
//!
//! An importer is a type with [`Importer`]: its `id`, its `formats` and `import_file`; register it with
//! `Plugin::importer`.
//!
//! plugin.json must list what the code offers; the SDK checks it when the plugin loads and prints the exact entries
//! that are missing (`Plugin::declarations` returns them all; a built plugin prints them with `--declarations`).
use crate::{BusError, Editor, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::any::Any;
use std::collections::{BTreeMap, HashMap};
use std::path::{Component as PathPart, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, LazyLock, Mutex, RwLock};
use std::time::Duration;

/// The asset browser's words for what an item is.
pub const TYPES: [&str; 10] = ["model", "texture", "material", "sound", "scene", "shader", "component", "font", "text", "other"];
pub const SOURCE_METHODS: [&str; 8] = ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"];
pub const IMPORTER_METHODS: [&str; 4] = ["probe", "import", "poll", "cancel"];
/// Items per `list` answer when the caller gives no limit.
pub const PAGE: usize = 200;
/// A call that takes longer answers `{pending, job}`; well under the bus timeout (10 s).
pub const QUICK: Duration = Duration::from_millis(1500);

/// The same table in every A&GPU SDK (`sdk/python/agpu/assets.py`, `_BY_TYPE`).
const BY_TYPE: [(&str, &str); 9] = [
    ("model", "glb gltf fbx obj dae blend ply stl 3ds usd usda usdc usdz abc"),
    ("texture", "png jpg jpeg tga bmp gif psd hdr exr tif tiff webp dds ktx ktx2 svg"),
    ("sound", "wav mp3 ogg flac aiff aif m4a opus"),
    ("material", "mtl mat"),
    ("scene", "prefab unity scene"),
    ("shader", "glsl vert frag comp hlsl wgsl shader"),
    ("component", "gs"),
    ("font", "ttf otf woff woff2"),
    ("text", "txt md json yaml yml xml csv"),
];

fn last_part(name: &str) -> &str {
    name.rsplit(['/', '\\']).next().unwrap_or(name)
}

/// The format token of a file name: its extension in lower case without the dot (`bin` when it has none).
pub fn format_of(name: &str) -> String {
    let base = last_part(name);
    if base.trim_matches('.').contains('.') {
        base.rsplit('.').next().unwrap_or("").to_lowercase()
    } else {
        "bin".to_string()
    }
}

/// The asset type usual for a format or a file name (`png` -> `texture`), `other` when unknown.
pub fn type_of(format: &str) -> &'static str {
    let format = format.to_lowercase();
    let find = |token: &str| BY_TYPE.iter().find(|(_, formats)| formats.split(' ').any(|f| f == token)).map(|(kind, _)| *kind);
    find(&format).or_else(|| find(format.rsplit('.').next().unwrap_or(""))).unwrap_or("other")
}

/// A licence. `id`: an SPDX id where one exists (`CC0-1.0`, `CC-BY-4.0`), else a name of your own.
/// `redistributable: false`: the files may ship inside a built game but must not be passed on as assets.
/// `attribution`: the line a credits list must show.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct License {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default)]
    pub redistributable: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attribution: Option<String>,
}

impl License {
    /// A redistributable licence with this id.
    pub fn new(id: impl Into<String>) -> License {
        License { id: id.into(), redistributable: true, ..License::default() }
    }
    pub fn redistributable(mut self, redistributable: bool) -> License {
        self.redistributable = redistributable;
        self
    }
    pub fn name(mut self, name: impl Into<String>) -> License {
        self.name = Some(name.into());
        self
    }
    pub fn url(mut self, url: impl Into<String>) -> License {
        self.url = Some(url.into());
        self
    }
    pub fn text(mut self, text: impl Into<String>) -> License {
        self.text = Some(text.into());
        self
    }
    pub fn attribution(mut self, attribution: impl Into<String>) -> License {
        self.attribution = Some(attribution.into());
        self
    }
}

/// `assets::license("CC-BY-4.0").attribution("Wood by A. Carpenter")`.
pub fn license(id: impl Into<String>) -> License {
    License::new(id)
}

/// Creative Commons Zero: `session.license = Some(assets::CC0.clone())`.
pub static CC0: LazyLock<License> =
    LazyLock::new(|| License::new("CC0-1.0").name("Creative Commons Zero 1.0").url("https://creativecommons.org/publicdomain/zero/1.0/"));

/// One item of a source. Only the id is required (stable: a path inside the pack, a GUID; never a counter). Left
/// out: `format` = the id's extension, `type` = the usual one for that format, `name` = the id's last part without
/// its extension, `path` (the folder it is listed in) = the id's folder.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub path: String,
    #[serde(rename = "type", default)]
    pub type_name: String,
    #[serde(default)]
    pub format: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(rename = "dependsOn", default, skip_serializing_if = "Option::is_none")]
    pub depends_on: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license: Option<License>,
    /// `Some(false)`: do not ask for a thumbnail.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<bool>,
    /// Anything else (`metadata`, `files` in a `describe` answer): the raw JSON members.
    #[serde(flatten)]
    pub more: Map<String, Value>,
}

impl Item {
    pub fn new(id: impl Into<String>) -> Item {
        let id = id.into();
        let unix = id.replace('\\', "/");
        let last = last_part(&unix);
        let format = format_of(last);
        let name = if last.trim_matches('.').contains('.') { last.rsplit_once('.').map_or(last, |(stem, _)| stem) } else { last };
        Item {
            name: name.to_string(),
            path: unix.rsplit_once('/').map_or("", |(folder, _)| folder).to_string(),
            type_name: type_of(&format).to_string(),
            format,
            id,
            ..Item::default()
        }
    }
    /// The display name (also the default file name: keep the extension off).
    pub fn name(mut self, name: impl Into<String>) -> Item {
        self.name = name.into();
        self
    }
    /// One of [`TYPES`].
    pub fn of_type(mut self, type_name: impl Into<String>) -> Item {
        self.type_name = type_name.into();
        self
    }
    /// The format of its main raw file; the type follows unless it was set after.
    pub fn format(mut self, format: impl Into<String>) -> Item {
        self.format = format.into();
        self.type_name = type_of(&self.format).to_string();
        self
    }
    /// The folder it is listed in.
    pub fn path(mut self, path: impl Into<String>) -> Item {
        self.path = path.into();
        self
    }
    /// Bytes of its raw files.
    pub fn size(mut self, size: u64) -> Item {
        self.size = Some(size);
        self
    }
    /// Ids of other items of the same source that it needs.
    pub fn depends_on<T: Into<String>>(mut self, ids: impl IntoIterator<Item = T>) -> Item {
        self.depends_on = Some(ids.into_iter().map(Into::into).collect());
        self
    }
    /// A string that changes when this item's content changes.
    pub fn revision(mut self, revision: impl Into<String>) -> Item {
        self.revision = Some(revision.into());
        self
    }
    /// Only when it differs from the source's.
    pub fn license(mut self, license: License) -> Item {
        self.license = Some(license);
        self
    }
    /// `thumbnail(false)`: do not ask for one.
    pub fn thumbnail(mut self, thumbnail: bool) -> Item {
        self.thumbnail = Some(thumbnail);
        self
    }
    /// Any other member: `metadata`, `files`.
    pub fn with(mut self, key: &str, value: Value) -> Item {
        self.more.insert(key.to_string(), value);
        self
    }
    /// The item as JSON (what goes on the wire).
    pub fn to_value(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}

/// `assets::item("models/crate.glb").size(1024)`.
pub fn item(id: impl Into<String>) -> Item {
    Item::new(id)
}

/// A folder of a source's own tree.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Folder {
    pub path: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u64>,
}

impl Folder {
    pub fn new(path: impl Into<String>) -> Folder {
        let path = path.into();
        Folder { name: path.rsplit('/').next().unwrap_or("").to_string(), path, count: None }
    }
    pub fn count(mut self, count: u64) -> Folder {
        self.count = Some(count);
        self
    }
}

/// One raw file a fetch wrote: `path` under `into` (absolute or relative to it), `format` (default: the
/// extension), `role` (`main` or `sidecar`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SourceFile {
    #[serde(default)]
    pub id: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
}

impl SourceFile {
    /// The main file of the item `id`.
    pub fn main(id: impl Into<String>, path: impl AsRef<Path>) -> SourceFile {
        SourceFile { id: id.into(), path: text(path.as_ref()), format: None, role: Some("main".into()) }
    }
    /// A file the main one needs beside it (an `.mtl`, a `.bin`).
    pub fn sidecar(id: impl Into<String>, path: impl AsRef<Path>) -> SourceFile {
        SourceFile { id: id.into(), path: text(path.as_ref()), format: None, role: Some("sidecar".into()) }
    }
    pub fn format(mut self, format: impl Into<String>) -> SourceFile {
        self.format = Some(format.into());
        self
    }
}

/// What `fetch_item` returns: one path (`path.into()`), several (the first is the main file, the others sidecars),
/// or [`SourceFile`]s.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Fetched(pub Vec<SourceFile>);

fn loose(path: &Path) -> SourceFile {
    SourceFile { id: String::new(), path: text(path), format: None, role: None }
}
impl From<PathBuf> for Fetched {
    fn from(path: PathBuf) -> Fetched {
        Fetched(vec![loose(&path)])
    }
}
impl From<&Path> for Fetched {
    fn from(path: &Path) -> Fetched {
        Fetched(vec![loose(path)])
    }
}
impl From<Vec<PathBuf>> for Fetched {
    fn from(paths: Vec<PathBuf>) -> Fetched {
        Fetched(paths.iter().map(|p| loose(p)).collect())
    }
}
impl From<SourceFile> for Fetched {
    fn from(file: SourceFile) -> Fetched {
        Fetched(vec![file])
    }
}
impl From<Vec<SourceFile>> for Fetched {
    fn from(files: Vec<SourceFile>) -> Fetched {
        Fetched(files)
    }
}

fn text(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

// ---- long work: {pending, job}, poll, cancel ----

struct JobState {
    finished: Option<Result<Value>>,
    progress: Option<Value>,
    files: Vec<PathBuf>,
}

struct JobShared {
    id: String,
    stop: AtomicBool,
    state: Mutex<JobState>,
    done: Condvar,
    editor: Mutex<Option<Editor>>,
}

/// What long work is given: report with `progress`, look at `cancelled()` (or `check()?`) between steps, and name
/// the files it writes with `wrote(path)` so that a cancel removes them. Cheap to clone (the clones are one job).
#[derive(Clone)]
pub struct Job(Arc<JobShared>);

fn token(length: usize) -> String {
    use std::hash::{BuildHasher, Hasher};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let mut made = String::new();
    while made.len() < length {
        let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
        hasher.write_u64(NEXT.fetch_add(1, Ordering::Relaxed));
        hasher.write_u32(std::process::id());
        made.push_str(&format!("{:016x}", hasher.finish()));
    }
    made.truncate(length);
    made
}

impl Default for Job {
    fn default() -> Job {
        Job::new()
    }
}

impl Job {
    pub fn new() -> Job {
        Job(Arc::new(JobShared {
            id: token(12),
            stop: AtomicBool::new(false),
            state: Mutex::new(JobState { finished: None, progress: None, files: Vec::new() }),
            done: Condvar::new(),
            editor: Mutex::new(None),
        }))
    }
    fn state(&self) -> std::sync::MutexGuard<'_, JobState> {
        self.0.state.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn id(&self) -> &str {
        &self.0.id
    }
    /// What `poll` shows while the job runs. An empty message is left out. Records only: call `check()?` to stop
    /// when the job was cancelled.
    pub fn progress(&self, done: u64, total: u64, message: &str) {
        let mut made = json!({"done": done, "total": total});
        if !message.is_empty() {
            made["message"] = message.into();
        }
        self.state().progress = Some(made);
    }
    /// The last progress reported, as `poll` gives it.
    pub fn reported(&self) -> Option<Value> {
        self.state().progress.clone()
    }
    pub fn cancelled(&self) -> bool {
        self.0.stop.load(Ordering::SeqCst)
    }
    /// `job.check()?` between steps: the error `cancelled` once the job was cancelled.
    pub fn check(&self) -> Result<()> {
        if self.cancelled() {
            Err(BusError::cancelled())
        } else {
            Ok(())
        }
    }
    /// Names a file this job wrote (or is about to write): removed if the job is cancelled. Returns the path.
    pub fn wrote(&self, path: impl Into<PathBuf>) -> PathBuf {
        let path = path.into();
        self.state().files.push(path.clone());
        path
    }
    /// Asks the job to stop (what the service's `cancel` does).
    pub fn cancel(&self) {
        self.0.stop.store(true, Ordering::SeqCst);
    }
    /// The editor, when the job runs inside a connected plugin: for `call_job` to another plugin's service.
    pub fn editor(&self) -> Option<Editor> {
        self.0.editor.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
    pub(crate) fn with_editor(self, editor: Option<Editor>) -> Job {
        *self.0.editor.lock().unwrap_or_else(|e| e.into_inner()) = editor;
        self
    }
    fn finish(&self, result: Result<Value>) {
        self.state().finished = Some(result);
        self.0.done.notify_all();
    }
}

/// Runs work on a thread of its own (so a long import never blocks `probe` or `poll` of the same plugin).
/// `run(work)` answers the work's result when it finishes within `quick`, else `{pending, job}`; `poll` and
/// `cancel` are the two service methods of the contract. Usable by itself for a service of your own.
pub struct Jobs {
    quick: Mutex<Duration>,
    jobs: Mutex<HashMap<String, Job>>,
}

impl Default for Jobs {
    fn default() -> Jobs {
        Jobs::new()
    }
}

impl Jobs {
    pub fn new() -> Jobs {
        Jobs { quick: Mutex::new(QUICK), jobs: Mutex::new(HashMap::new()) }
    }
    /// How long a call may take before it answers `{pending, job}` (default 1.5 s).
    pub fn set_quick(&self, quick: Duration) {
        *self.quick.lock().unwrap_or_else(|e| e.into_inner()) = quick;
    }
    pub fn run(&self, work: impl FnOnce(&Job) -> Result<Value> + Send + 'static) -> Result<Value> {
        self.run_job(Job::new(), work)
    }
    /// The same with a job made by the caller.
    pub fn run_job(&self, job: Job, work: impl FnOnce(&Job) -> Result<Value> + Send + 'static) -> Result<Value> {
        let theirs = job.clone();
        std::thread::spawn(move || {
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(&theirs)));
            let mut result = outcome.unwrap_or_else(|payload| Err(BusError::new("plugin-error", format!("panic: {}", crate::panic_text(payload)))));
            if result.is_ok() && theirs.cancelled() {
                result = Err(BusError::cancelled());
            }
            if let Err(error) = &result {
                if error.code == "cancelled" {
                    let files = std::mem::take(&mut theirs.state().files);
                    for path in files {
                        let _ = std::fs::remove_file(path); // remove what was half written
                    }
                } else if error.code == "plugin-error" {
                    eprintln!("agpu-editor-sdk: a job failed: {}", error.message);
                }
            }
            theirs.finish(result);
        });
        let quick = *self.quick.lock().unwrap_or_else(|e| e.into_inner());
        let state = job.state();
        let (mut state, _) = job.0.done.wait_timeout_while(state, quick, |s| s.finished.is_none()).unwrap_or_else(|e| e.into_inner());
        if let Some(result) = state.finished.take() {
            return result;
        }
        drop(state);
        self.jobs.lock().unwrap_or_else(|e| e.into_inner()).insert(job.id().to_string(), job.clone());
        Ok(json!({"pending": true, "job": job.id()}))
    }
    fn find(&self, params: &Value) -> Result<Job> {
        let id = params.get("job").unwrap_or(params);
        let found = id.as_str().and_then(|id| self.jobs.lock().unwrap_or_else(|e| e.into_inner()).get(id).cloned());
        found.ok_or_else(|| BusError::new("not-found", format!("unknown job {id}")))
    }
    /// `{done: false, progress?}`, or `{done: true, result}`, or the work's error. `params`: `{job}` or the id.
    pub fn poll(&self, params: &Value) -> Result<Value> {
        let job = self.find(params)?;
        let mut state = job.state();
        let Some(result) = state.finished.take() else {
            return Ok(match &state.progress {
                Some(progress) => json!({"done": false, "progress": progress}),
                None => json!({"done": false}),
            });
        };
        drop(state);
        self.jobs.lock().unwrap_or_else(|e| e.into_inner()).remove(job.id());
        Ok(json!({"done": true, "result": result?}))
    }
    /// The job stops at its next `check()`, removes what it half wrote, and its next `poll` answers `cancelled`.
    pub fn cancel(&self, params: &Value) -> Result<Value> {
        self.find(params)?.cancel();
        Ok(json!({}))
    }
}

fn need<'v>(params: &'v Value, name: &str) -> Result<&'v str> {
    match params.get(name) {
        None | Some(Value::Null) => Err(BusError::new("bad-params", format!("{name}: is missing"))),
        Some(Value::String(text)) if !text.is_empty() => Ok(text),
        Some(_) => Err(BusError::new("bad-params", format!("{name}: has the wrong type"))),
    }
}

/// `path` without `.` and `..` parts, links below its deepest existing folder resolved.
fn resolved(path: &Path) -> PathBuf {
    let mut plain = PathBuf::new();
    for part in path.components() {
        match part {
            PathPart::CurDir => {}
            PathPart::ParentDir => {
                plain.pop();
            }
            other => plain.push(other.as_os_str()),
        }
    }
    let mut rest = Vec::new();
    let mut existing = plain.clone();
    loop {
        if let Ok(real) = existing.canonicalize() {
            return rest.iter().rev().fold(real, |made, part| made.join(part));
        }
        match (existing.file_name().map(|name| name.to_os_string()), existing.parent().map(Path::to_path_buf)) {
            (Some(name), Some(parent)) => {
                rest.push(name);
                existing = parent;
            }
            _ => return plain,
        }
    }
}

/// `path` (absolute, or relative to `base`) as a `/` path relative to `base`; refuses one outside it.
fn inside(base: &Path, path: &Path, what: &str) -> Result<String> {
    let full = if path.is_absolute() { path.to_path_buf() } else { base.join(path) };
    match resolved(&full).strip_prefix(resolved(base)) {
        Ok(relative) if !relative.as_os_str().is_empty() => Ok(text(relative)),
        _ => Err(BusError::new("plugin-error", format!("{what} wrote outside its folder: {}", path.display()))),
    }
}

// ---- sources ----

/// One opened location: what `open` was given, what it answers, and anything your source keeps for it
/// (`session.set(index)`, `session.get::<Index>()`).
pub struct Session {
    pub handle: String,
    pub kind: String,
    /// As the registry resolved it: an absolute path or a URL.
    pub location: String,
    /// The mount's options (`{}` when none).
    pub options: Map<String, Value>,
    /// A folder that belongs to this mount on this machine and survives sessions.
    pub cache: PathBuf,
    /// Default: the location's last part.
    pub title: Option<String>,
    /// Changes when the source's content may have changed.
    pub revision: Option<String>,
    pub license: Option<License>,
    /// `{items: n, byType?: {...}}`; default: counted from `items` when they are known.
    pub counts: Option<Value>,
    job: Option<Job>,
    state: Option<Box<dyn Any + Send>>,
    items: Option<Vec<Item>>,
    index: HashMap<String, usize>,
}

impl Session {
    /// A session by hand (the SDK makes them in `open`): for a source's own tests.
    pub fn new(kind: &str, location: impl Into<String>, options: Map<String, Value>, cache: impl Into<PathBuf>) -> Session {
        Session {
            handle: format!("{kind}-{}", token(16)),
            kind: kind.to_string(),
            location: location.into(),
            options,
            cache: cache.into(),
            title: None,
            revision: None,
            license: None,
            counts: None,
            job: None,
            state: None,
            items: None,
            index: HashMap::new(),
        }
    }
    /// The location as a path.
    pub fn path(&self) -> &Path {
        Path::new(&self.location)
    }
    /// One of the mount's options (`None` when it is not set or null).
    pub fn option(&self, name: &str) -> Option<&Value> {
        self.options.get(name).filter(|value| !value.is_null())
    }
    /// A path inside this mount's cache folder (it survives sessions); its folders are made.
    pub fn cache_file(&self, relative: impl AsRef<Path>) -> Result<PathBuf> {
        let path = self.cache.join(relative);
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        Ok(path)
    }
    /// Keeps a value of your own for this session (an index, an archive, a client).
    pub fn set<T: Any + Send>(&mut self, state: T) {
        self.state = Some(Box::new(state));
    }
    pub fn get<T: Any + Send>(&self) -> Option<&T> {
        self.state.as_ref().and_then(|state| state.downcast_ref())
    }
    pub fn get_mut<T: Any + Send>(&mut self) -> Option<&mut T> {
        self.state.as_mut().and_then(|state| state.downcast_mut())
    }
    /// Set while `open` runs: progress for a long open.
    pub fn job(&self) -> Option<&Job> {
        self.job.as_ref()
    }
}

/// An asset source kind. Give `kind` and what your source needs:
///
/// - `open(session)`: check the location, set `session.title / revision / license / counts`, keep what you need on
///   the session. Return `BusError::unavailable(..)` when the location cannot be reached (a missing file passed on
///   with `?` becomes that by itself) and `BusError::denied(..)` when credentials are missing.
/// - `items(session)`: every item ([`item`]), for sources small enough to list whole; the SDK keeps the list for the
///   session and answers `list` and `describe` from it. A source with an index of its own writes `list` (and
///   `item`) instead and still gets the SDK's paging.
/// - `describe(session, item)`: the item in full (`dependsOn` complete, `metadata`, `files`); default: as listed.
/// - `thumbnail(session, item, size, into)`: write a PNG or JPEG under `into`, return its path; default: none.
/// - `fetch_item(session, item, into, job)`: write the item's raw files under `into`; return the path
///   (`path.into()`), several (the first is the main file, the others sidecars) or [`SourceFile`]s. A source that
///   must see the whole batch at once (one pass over an archive, one download queue) writes `fetch` instead.
/// - `close(session)`.
///
/// One call at a time runs per session; calls of different sessions run side by side.
pub trait Source: Send + Sync + 'static {
    /// `[a-z0-9][a-z0-9-]*`, unique among running plugins.
    fn kind(&self) -> &str;
    fn title(&self) -> String {
        self.kind().to_string()
    }
    /// What a location is: `"folder"`, `"file:.<ext>"`, `"url"`.
    fn locations(&self) -> Vec<String> {
        vec!["folder".to_string()]
    }
    /// The mount's options: `[{"name", "type", "default", "title"}]`.
    fn options(&self) -> Vec<Value> {
        Vec::new()
    }
    /// The bus service that serves this kind (several kinds may share one).
    fn service(&self) -> String {
        format!("source-{}", self.kind())
    }
    /// `{"location": "<relative to the plugin folder>"}`: the fixture for `agpu-assets conformance`.
    fn conformance(&self) -> Option<Value> {
        None
    }

    fn open(&self, session: &mut Session) -> Result<()> {
        if !self.locations().iter().any(|l| l == "url") && !session.path().exists() {
            return Err(BusError::unavailable(format!("{} does not exist", session.location)));
        }
        Ok(())
    }
    fn items(&self, _session: &mut Session) -> Result<Vec<Item>> {
        Err(BusError::new("plugin-error", format!("source {}: write items(session), or list(..) and item(..)", self.kind())))
    }
    /// (items, folders) for one folder of the source, unpaged, in a stable order. Without `query`: the items
    /// directly in `path` and its sub-folders; with it: every match at any depth under `path`, no folders.
    fn list(&self, session: &mut Session, path: &str, query: Option<&str>, types: Option<&[String]>) -> Result<(Vec<Item>, Vec<Folder>)> {
        listed(self, session)?;
        Ok(browse(session.items.as_deref().unwrap_or(&[]), path, query, types))
    }
    /// The item with this id as `list` gives it; `not-found` otherwise.
    fn item(&self, session: &mut Session, id: &str) -> Result<Item> {
        listed(self, session)?;
        let found = session.index.get(id).and_then(|at| session.items.as_ref().and_then(|items| items.get(*at)));
        found.cloned().ok_or_else(|| BusError::new("not-found", format!("no item \"{id}\" in this source")))
    }
    fn describe(&self, _session: &mut Session, item: &Item) -> Result<Item> {
        Ok(item.clone())
    }
    fn thumbnail(&self, _session: &mut Session, _item: &Item, _size: u32, _into: &Path) -> Result<Option<PathBuf>> {
        Ok(None)
    }
    fn fetch_item(&self, _session: &mut Session, _item: &Item, _into: &Path, _job: &Job) -> Result<Fetched> {
        Err(BusError::new("plugin-error", format!("source {}: write fetch_item(session, item, into, job)", self.kind())))
    }
    fn fetch(&self, session: &mut Session, items: &[Item], into: &Path, job: &Job) -> Result<Vec<SourceFile>> {
        let mut files = Vec::new();
        for (done, one) in items.iter().enumerate() {
            job.progress(done as u64, items.len() as u64, &one.name);
            job.check()?;
            for (position, mut file) in self.fetch_item(session, one, into, job)?.0.into_iter().enumerate() {
                if file.id.is_empty() {
                    file.id = one.id.clone();
                }
                file.role.get_or_insert_with(|| if position == 0 { "main" } else { "sidecar" }.to_string());
                files.push(file);
            }
        }
        Ok(files)
    }
    fn close(&self, _session: &mut Session) -> Result<()> {
        Ok(())
    }

    /// This kind's entry of `assetSources` in plugin.json.
    fn declaration(&self) -> Value {
        let mut made = json!({"kind": self.kind(), "title": self.title(), "service": self.service(), "locations": self.locations()});
        if !self.options().is_empty() {
            made["options"] = Value::Array(self.options());
        }
        if let Some(conformance) = self.conformance() {
            made["conformance"] = conformance;
        }
        made
    }
}

/// The whole list of a session, asked once and kept in the contract's order (path, name, id).
fn listed<S: Source + ?Sized>(source: &S, session: &mut Session) -> Result<()> {
    if session.items.is_none() {
        let mut found = source.items(session)?;
        found.sort_by(|a, b| (&a.path, a.name.to_lowercase(), &a.id).cmp(&(&b.path, b.name.to_lowercase(), &b.id)));
        session.index = found.iter().enumerate().map(|(at, one)| (one.id.clone(), at)).collect();
        session.items = Some(found);
    }
    Ok(())
}

/// The contract's `list` over a whole list of items: (items, folders) for the folder `path`. Folders come from the
/// items' `path`s, each with the number of items below it; a query matches every word in the name, at any depth.
pub fn browse(items: &[Item], path: &str, query: Option<&str>, types: Option<&[String]>) -> (Vec<Item>, Vec<Folder>) {
    let path = path.trim_matches('/');
    let prefix = if path.is_empty() { String::new() } else { format!("{path}/") };
    let wanted = |one: &Item| types.map_or(true, |types| types.is_empty() || types.contains(&one.type_name));
    let words: Vec<String> = query.unwrap_or("").to_lowercase().split_whitespace().map(str::to_string).collect();
    let below = items.iter().filter(|one| one.path == path || one.path.starts_with(&prefix));
    if !words.is_empty() {
        let found = below.filter(|one| wanted(one) && words.iter().all(|word| one.name.to_lowercase().contains(word)));
        return (found.cloned().collect(), Vec::new());
    }
    let mut counts: BTreeMap<String, u64> = BTreeMap::new();
    let mut here = Vec::new();
    for one in below {
        if one.path == path {
            if wanted(one) {
                here.push(one.clone());
            }
        } else {
            let first = one.path[prefix.len()..].split('/').next().unwrap_or("");
            *counts.entry(first.to_string()).or_default() += 1;
        }
    }
    let folders = counts.into_iter().map(|(name, count)| Folder { path: format!("{prefix}{name}"), name, count: Some(count) });
    (here, folders.collect())
}

/// One page of a stable list: the cursor is the number of items already given (a number or its text; null = 0),
/// `limit` defaults to [`PAGE`]. Returns the page and the next cursor (`None` = the end).
pub fn page<T: Clone>(items: &[T], cursor: &Value, limit: &Value) -> Result<(Vec<T>, Option<String>)> {
    fn number(value: &Value, default: i64) -> Result<i64> {
        let read = match value {
            Value::Null => Some(default),
            Value::Bool(false) => Some(default),
            Value::String(text) if text.is_empty() => Some(default),
            Value::String(text) => text.trim().parse().ok(),
            Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
            _ => None,
        };
        match read {
            Some(0) => Ok(default),
            Some(n) => Ok(n),
            None => Err(BusError::new("bad-params", "cursor / limit: not a number")),
        }
    }
    let (start, size) = (number(cursor, 0)?, number(limit, PAGE as i64)?);
    if start < 0 || size < 1 {
        return Err(BusError::new("bad-params", "cursor / limit: out of range"));
    }
    let (start, end) = ((start as usize).min(items.len()), (start as usize).saturating_add(size as usize));
    let next = (end < items.len()).then(|| end.to_string());
    Ok((items[start..end.min(items.len())].to_vec(), next))
}

type Opened = (Arc<dyn Source>, Arc<Mutex<Session>>);

/// The bus service of one or more source kinds (every call carries `kind`).
pub(crate) struct SourceService {
    name: String,
    jobs: Arc<Jobs>,
    kinds: RwLock<Vec<Arc<dyn Source>>>,
    sessions: Mutex<HashMap<String, Opened>>,
}

fn locked<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

impl SourceService {
    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn call(self: &Arc<Self>, method: &str, params: Value, editor: Option<Editor>) -> Result<Value> {
        let params = if params.is_object() { params } else { json!({}) };
        let this = self.clone();
        let job = Job::new().with_editor(editor);
        match method {
            "poll" => self.jobs.poll(&params),
            "cancel" => self.jobs.cancel(&params),
            "open" => self.jobs.run_job(job, move |job| this.open(&params, job)),
            "list" => self.jobs.run_job(job, move |_| this.list(&params)),
            "describe" => self.jobs.run_job(job, move |_| this.describe(&params)),
            "thumbnail" => self.jobs.run_job(job, move |_| this.thumbnail(&params)),
            "fetch" => self.jobs.run_job(job, move |job| this.fetch(&params, job)),
            "close" => self.jobs.run_job(job, move |_| this.close(&params)),
            other => Err(BusError::new("unknown-method", format!("{} has no method \"{other}\"", self.name))),
        }
    }

    fn session(&self, params: &Value) -> Result<Opened> {
        let handle = need(params, "handle")?;
        locked(&self.sessions).get(handle).cloned().ok_or_else(|| BusError::new("not-found", format!("unknown handle \"{handle}\"")))
    }

    fn open(&self, params: &Value, job: &Job) -> Result<Value> {
        let kinds = self.kinds.read().unwrap_or_else(|e| e.into_inner()).clone();
        let source = match params.get("kind").filter(|kind| !kind.is_null()) {
            Some(kind) => kinds.iter().find(|source| Some(source.kind()) == kind.as_str()).cloned(),
            None if kinds.len() == 1 => kinds.first().cloned(),
            None => None,
        };
        let Some(source) = source else {
            let offered: Vec<&str> = kinds.iter().map(|source| source.kind()).collect();
            let asked = params.get("kind").unwrap_or(&Value::Null);
            return Err(BusError::new("bad-params", format!("kind: {} offers {}, not {asked}", self.name, offered.join(", "))));
        };
        let location = need(params, "location")?;
        let options = match params.get("options") {
            None | Some(Value::Null) => Map::new(),
            Some(Value::Object(options)) => options.clone(),
            Some(_) => return Err(BusError::new("bad-params", "options: an object is needed")),
        };
        let cache = need(params, "cache")?;
        if !Path::new(cache).is_dir() {
            return Err(BusError::new("bad-params", "cache: must be an existing folder"));
        }
        let mut session = Session::new(source.kind(), location, options, cache);
        session.job = Some(job.clone()); // for progress while a long open runs
        source.open(&mut session).map_err(|mut error| {
            if error.code == "not-found" {
                error.code = "unavailable".into(); // a missing file here is a location that cannot be reached
            }
            error
        })?;
        session.job = None;
        job.check()?;
        let mut result = Map::new();
        result.insert("handle".into(), session.handle.clone().into());
        let title = session.title.clone().filter(|title| !title.is_empty()).unwrap_or_else(|| {
            let last = last_part(location.trim_end_matches('/'));
            (if last.is_empty() { location } else { last }).to_string()
        });
        result.insert("title".into(), title.into());
        if let Some(revision) = &session.revision {
            result.insert("revision".into(), revision.clone().into());
        }
        if let Some(license) = &session.license {
            result.insert("license".into(), serde_json::to_value(license)?);
        }
        if let Some(counts) = &session.counts {
            result.insert("counts".into(), counts.clone());
        } else if let Some(items) = &session.items {
            let mut by_type: BTreeMap<&str, u64> = BTreeMap::new();
            for one in items {
                *by_type.entry(&one.type_name).or_default() += 1;
            }
            result.insert("counts".into(), json!({"items": items.len(), "byType": by_type}));
        }
        locked(&self.sessions).insert(session.handle.clone(), (source, Arc::new(Mutex::new(session))));
        Ok(Value::Object(result))
    }

    fn list(&self, params: &Value) -> Result<Value> {
        let (source, session) = self.session(params)?;
        let path = match params.get("path") {
            None | Some(Value::Null) => "",
            Some(Value::String(path)) => path.trim_matches('/'),
            Some(_) => return Err(BusError::new("bad-params", "path: a string, types: an array")),
        };
        let types: Option<Vec<String>> = match params.get("types") {
            None | Some(Value::Null) => None,
            Some(Value::Array(types)) if types.is_empty() => None,
            Some(Value::Array(types)) => Some(types.iter().filter_map(|t| t.as_str().map(str::to_string)).collect()),
            Some(_) => return Err(BusError::new("bad-params", "path: a string, types: an array")),
        };
        let query = params.get("query").and_then(Value::as_str).filter(|query| !query.is_empty());
        let (items, folders) = source.list(&mut locked(&session), path, query, types.as_deref())?;
        let (items, following) = page(&items, params.get("cursor").unwrap_or(&Value::Null), params.get("limit").unwrap_or(&Value::Null))?;
        let mut answer = json!({"items": items, "folders": folders});
        if let Some(following) = following {
            answer["next"] = following.into();
        }
        Ok(answer)
    }

    fn describe(&self, params: &Value) -> Result<Value> {
        let (source, session) = self.session(params)?;
        let session = &mut *locked(&session);
        let found = source.item(session, need(params, "id")?)?;
        let mut described = source.describe(session, &found)?;
        described.depends_on.get_or_insert_with(Vec::new);
        Ok(described.to_value())
    }

    fn thumbnail(&self, params: &Value) -> Result<Value> {
        let (source, session) = self.session(params)?;
        let session = &mut *locked(&session);
        let found = source.item(session, need(params, "id")?)?;
        let into = Path::new(need(params, "into")?);
        if found.thumbnail == Some(false) {
            return Ok(json!({"path": null}));
        }
        let size = params.get("size").and_then(Value::as_f64).map_or(256, |size| size as u32);
        let Some(path) = source.thumbnail(session, &found, size, into)? else {
            return Ok(json!({"path": null}));
        };
        let full = into.join(path);
        inside(into, &full, "thumbnail")?;
        Ok(json!({"path": text(&full)}))
    }

    fn fetch(&self, params: &Value, job: &Job) -> Result<Value> {
        let (source, session) = self.session(params)?;
        let session = &mut *locked(&session);
        let ids = match params.get("ids") {
            None | Some(Value::Null) => return Err(BusError::new("bad-params", "ids: is missing")),
            Some(Value::Array(ids)) => ids,
            Some(_) => return Err(BusError::new("bad-params", "ids: has the wrong type")),
        };
        let into = Path::new(need(params, "into")?);
        let mut items = Vec::new();
        for id in ids {
            // an unknown id fails before anything is written
            items.push(source.item(session, id.as_str().ok_or_else(|| BusError::new("bad-params", "ids: has the wrong type"))?)?);
        }
        std::fs::create_dir_all(into)?;
        let mut files = Vec::new();
        for entry in source.fetch(session, &items, into, job)? {
            let relative = inside(into, Path::new(&entry.path), "fetch")?;
            job.wrote(into.join(&relative));
            files.push(json!({
                "id": entry.id,
                "format": entry.format.filter(|f| !f.is_empty()).unwrap_or_else(|| format_of(&relative)),
                "role": entry.role.filter(|r| !r.is_empty()).unwrap_or_else(|| "main".to_string()),
                "path": relative,
            }));
        }
        Ok(json!({"files": files}))
    }

    fn close(&self, params: &Value) -> Result<Value> {
        let found = params.get("handle").and_then(Value::as_str).and_then(|handle| locked(&self.sessions).remove(handle));
        if let Some((source, session)) = found {
            source.close(&mut locked(&session))?;
        }
        Ok(json!({}))
    }
}

// ---- importers ----

/// A raw file beside the imported one, or of a dependency: absolute `path`, `format`, `role`.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct RawFile {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub format: String,
    #[serde(default)]
    pub role: Option<String>,
}

/// A file of the project that a dependency became: project-relative `path`, `type`.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct DepAsset {
    #[serde(default)]
    pub path: String,
    #[serde(rename = "type", default)]
    pub type_name: String,
}

/// What one dependency of the imported item became.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct Dep {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(rename = "type", default)]
    pub type_name: String,
    #[serde(default)]
    pub assets: Vec<DepAsset>,
    #[serde(rename = "raw", default)]
    pub raws: Vec<RawFile>,
}

impl Dep {
    /// The project-relative path of its imported file of this type (`None`: the first of any type).
    pub fn asset(&self, type_name: Option<&str>) -> Option<&str> {
        self.assets.iter().find(|one| type_name.map_or(true, |t| one.type_name == t)).map(|one| one.path.as_str())
    }
    /// Its fetched raw file with this role (`main`, `sidecar`): absolute, in the cache.
    pub fn raw(&self, role: &str) -> Option<&str> {
        self.raws.iter().find(|one| one.role.as_deref().unwrap_or("main") == role).map(|one| one.path.as_str())
    }
}

/// What `import_file` is given: the contract's params as fields, and helpers that build the answer. It is also the
/// [`Job`] the import runs in (`job.progress(..)`, `job.check()?`).
pub struct ImportJob {
    job: Job,
    /// The call's params as they came.
    pub params: Value,
    pub importer: String,
    /// The raw file (read-only: it lives in the cache).
    pub file: PathBuf,
    pub format: String,
    /// Write the engine files here.
    pub into: PathBuf,
    /// The project-relative folder `into` stands for.
    pub target: String,
    /// The project's options for this importer.
    pub options: Map<String, Value>,
    /// `{id, name, path, type}`.
    pub item: Value,
    /// The item's name: every produced file is named after it.
    pub name: String,
    /// `{id, kind}`.
    pub source: Value,
    /// The item's other raw files (sidecars).
    pub siblings: Vec<RawFile>,
    pub deps: Vec<Dep>,
    assets: Vec<Value>,
    warnings: Vec<String>,
}

impl std::ops::Deref for ImportJob {
    type Target = Job;
    fn deref(&self) -> &Job {
        &self.job
    }
}

fn members<T: serde::de::DeserializeOwned>(params: &Value, key: &str) -> Vec<T> {
    let rows = params.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    rows.into_iter().filter_map(|row| serde_json::from_value(row).ok()).collect()
}

impl ImportJob {
    /// From the contract's `import` params (the SDK makes it; public for an importer's own tests).
    pub fn new(params: Value) -> Result<ImportJob> {
        let file = PathBuf::from(need(&params, "file")?);
        let into = PathBuf::from(need(&params, "into")?);
        let word = |key: &str| params.get(key).and_then(Value::as_str).unwrap_or("");
        let item = params.get("item").filter(|item| item.is_object()).cloned().unwrap_or_else(|| json!({}));
        let name = match item.get("name").and_then(Value::as_str).filter(|name| !name.is_empty()) {
            Some(name) => name.to_string(),
            None => file.file_stem().map(|stem| stem.to_string_lossy().into_owned()).unwrap_or_default(),
        };
        Ok(ImportJob {
            job: Job::new(),
            importer: word("importer").to_string(),
            format: if word("format").is_empty() { format_of(&text(&file)) } else { word("format").to_lowercase() },
            target: word("target").trim_matches('/').to_string(),
            options: params.get("options").and_then(Value::as_object).cloned().unwrap_or_default(),
            source: params.get("source").filter(|source| source.is_object()).cloned().unwrap_or_else(|| json!({})),
            siblings: members(&params, "siblings"),
            deps: members(&params, "deps"),
            assets: Vec::new(),
            warnings: Vec::new(),
            file,
            into,
            item,
            name,
            params,
        })
    }
    /// One of the project's options for this importer (`None` when it is not set or null).
    pub fn option(&self, name: &str) -> Option<&Value> {
        self.options.get(name).filter(|value| !value.is_null())
    }
    /// The absolute path of a file to write: `path(".png")` is `<into>/<item name>.png` (every produced file is
    /// named after the item), `path("textures/a.png")` a name of your own. Its folders are made; it is removed if
    /// the job is cancelled. Not named in the answer: see `path_as`, `asset`.
    pub fn path(&mut self, name: &str) -> Result<PathBuf> {
        Ok(self.place(name)?.1)
    }
    /// `path(name)`, also named in the answer with its type (`main`: the asset that stands for the item).
    pub fn path_as(&mut self, name: &str, type_name: &str, main: bool) -> Result<PathBuf> {
        let (relative, full) = self.place(name)?;
        self.asset(&relative, type_name, main)?;
        Ok(full)
    }
    fn place(&mut self, name: &str) -> Result<(String, PathBuf)> {
        let relative = if name.starts_with('.') { format!("{}{name}", self.name) } else { name.to_string() };
        let full = self.into.join(&relative);
        inside(&self.into, &full, "import")?;
        if let Some(folder) = full.parent() {
            std::fs::create_dir_all(folder)?;
        }
        self.job.wrote(full.clone());
        Ok((relative, full))
    }
    /// Writes bytes or text as `path(name)` and names it in the answer; the type is the usual one for the extension.
    pub fn write(&mut self, name: &str, data: impl AsRef<[u8]>) -> Result<PathBuf> {
        let type_name = type_of(&format_of(&format!("x{name}")));
        self.write_as(name, data, type_name, false)
    }
    /// `write` for the asset that stands for the item.
    pub fn write_main(&mut self, name: &str, data: impl AsRef<[u8]>) -> Result<PathBuf> {
        let type_name = type_of(&format_of(&format!("x{name}")));
        self.write_as(name, data, type_name, true)
    }
    /// `write` with the type said.
    pub fn write_as(&mut self, name: &str, data: impl AsRef<[u8]>, type_name: &str, main: bool) -> Result<PathBuf> {
        let full = self.path_as(name, type_name, main)?;
        std::fs::write(&full, data)?;
        Ok(full)
    }
    /// Names a produced file (absolute, or relative to `into`) in the answer.
    pub fn asset(&mut self, path: impl AsRef<Path>, type_name: &str, main: bool) -> Result<()> {
        let relative = inside(&self.into, path.as_ref(), "import")?;
        let mut entry = json!({"path": relative, "type": type_name});
        if main {
            entry["main"] = true.into();
        }
        self.assets.retain(|one| one["path"] != entry["path"]);
        self.assets.push(entry);
        Ok(())
    }
    pub fn warn(&mut self, text: impl Into<String>) {
        self.warnings.push(text.into());
    }
    /// How a produced file names another one: project-relative (`<target>/wood.png`).
    pub fn target_path(&self, relative: &str) -> String {
        let relative = relative.trim_start_matches('/');
        if self.target.is_empty() {
            relative.to_string()
        } else {
            format!("{}/{relative}", self.target)
        }
    }
    /// The path of a sibling raw file by format and / or role (`None` = any).
    pub fn sibling(&self, format: Option<&str>, role: Option<&str>) -> Option<&str> {
        let fits = |one: &&RawFile| format.map_or(true, |f| one.format == f) && role.map_or(true, |r| one.role.as_deref() == Some(r));
        self.siblings.iter().find(fits).map(|one| one.path.as_str())
    }
    /// The dependency with this item id, name (case-insensitive) and type (`None` = any).
    pub fn dep(&self, id: Option<&str>, name: Option<&str>, type_name: Option<&str>) -> Option<&Dep> {
        self.deps.iter().find(|one| {
            id.map_or(true, |id| one.id == id)
                && type_name.map_or(true, |t| one.type_name == t)
                && name.map_or(true, |name| one.name.to_lowercase() == name.to_lowercase())
        })
    }
    pub fn dep_by_id(&self, id: &str) -> Option<&Dep> {
        self.dep(Some(id), None, None)
    }
    pub fn dep_named(&self, name: &str) -> Option<&Dep> {
        self.dep(None, Some(name), None)
    }
    pub fn dep_of_type(&self, type_name: &str) -> Option<&Dep> {
        self.dep(None, None, Some(type_name))
    }
    /// The answer so far: `{assets, warnings}`; no `main` named = the first asset.
    pub fn answer(&self) -> Value {
        let mut assets = self.assets.clone();
        if !assets.iter().any(|one| one["main"] == true) {
            if let Some(first) = assets.first_mut() {
                first["main"] = true.into();
            }
        }
        json!({"assets": assets, "warnings": self.warnings})
    }
}

/// The answer of `probe`.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Probe {
    pub ok: bool,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub type_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl Probe {
    /// A file for this importer.
    pub fn yes() -> Probe {
        Probe { ok: true, ..Probe::default() }
    }
    /// The same with details (free, shown to the user).
    pub fn yes_with(details: Value) -> Probe {
        Probe { ok: true, details: Some(details), ..Probe::default() }
    }
    pub fn no(reason: impl Into<String>) -> Probe {
        Probe { ok: false, reason: Some(reason.into()), ..Probe::default() }
    }
}

impl From<bool> for Probe {
    fn from(ok: bool) -> Probe {
        Probe { ok, ..Probe::default() }
    }
}

/// An importer: one foreign format into engine files. Give `id` and `formats`, write `import_file(job)` (see
/// [`ImportJob`]) and, where the extension does not say enough, `probe(file, format)`.
pub trait Importer: Send + Sync + 'static {
    /// Unique within the plugin; its full name is `<plugin id>/<id>`.
    fn id(&self) -> &str;
    fn title(&self) -> String {
        self.id().to_string()
    }
    /// The formats it takes: file extensions, or `<family>.<ext>`.
    fn formats(&self) -> Vec<String>;
    /// The main asset type.
    fn produces(&self) -> String {
        "other".to_string()
    }
    /// Change it and assets imported with the old one are offered for re-import.
    fn version(&self) -> String {
        "1".to_string()
    }
    fn priority(&self) -> i64 {
        0
    }
    /// The bus service that serves it (several importers may share one).
    fn service(&self) -> String {
        format!("import-{}", self.id())
    }
    /// `{"files": {"<format>": "<relative to the plugin folder>"}}`: the fixtures for `agpu-assets conformance`.
    fn conformance(&self) -> Option<Value> {
        None
    }
    /// Cheap: look at the header, do not convert. `Ok(true.into())`, [`Probe::no`], [`Probe::yes_with`]. An error
    /// (a file that does not read) is a "no" with the error's text as the reason.
    fn probe(&self, _file: &Path, _format: &str) -> Result<Probe> {
        Ok(Probe::yes())
    }
    fn import_file(&self, job: &mut ImportJob) -> Result<()>;

    /// This importer's entry of `importers` in plugin.json.
    fn declaration(&self) -> Value {
        let mut made = json!({"id": self.id(), "title": self.title(), "service": self.service(), "version": self.version(),
                              "formats": self.formats(), "produces": self.produces(), "priority": self.priority()});
        if let Some(conformance) = self.conformance() {
            made["conformance"] = conformance;
        }
        made
    }
}

pub(crate) struct ImporterService {
    name: String,
    jobs: Arc<Jobs>,
    importers: RwLock<Vec<Arc<dyn Importer>>>,
}

impl ImporterService {
    pub fn call(self: &Arc<Self>, method: &str, params: Value, editor: Option<Editor>) -> Result<Value> {
        let params = if params.is_object() { params } else { json!({}) };
        match method {
            "poll" => self.jobs.poll(&params),
            "cancel" => self.jobs.cancel(&params),
            "probe" => self.probe(&params),
            "import" => self.import(params, editor),
            other => Err(BusError::new("unknown-method", format!("{} has no method \"{other}\"", self.name))),
        }
    }

    fn pick(&self, params: &Value) -> Result<Arc<dyn Importer>> {
        let importers = self.importers.read().unwrap_or_else(|e| e.into_inner()).clone();
        let found = match params.get("importer").filter(|id| !id.is_null()) {
            Some(id) => importers.iter().find(|one| Some(one.id()) == id.as_str()).cloned(),
            None if importers.len() == 1 => importers.first().cloned(),
            None => None,
        };
        found.ok_or_else(|| {
            let offered: Vec<&str> = importers.iter().map(|one| one.id()).collect();
            let asked = params.get("importer").unwrap_or(&Value::Null);
            BusError::new("bad-params", format!("importer: {} offers {}, not {asked}", self.name, offered.join(", ")))
        })
    }

    fn probe(&self, params: &Value) -> Result<Value> {
        let importer = self.pick(params)?;
        let file = need(params, "file")?;
        if !Path::new(file).is_file() {
            return Ok(json!({"ok": false, "reason": format!("no such file: {file}")}));
        }
        let format = params.get("format").and_then(Value::as_str).filter(|f| !f.is_empty()).map_or_else(|| format_of(file), str::to_lowercase);
        let mut answer = match importer.probe(Path::new(file), &format) {
            Ok(answer) => answer,
            // a file the importer cannot read is a "no", not a failure
            Err(error) if error.code == "plugin-error" || error.code == "not-found" => Probe::no(error.message),
            Err(error) => return Err(error),
        };
        if answer.ok {
            answer.type_name.get_or_insert_with(|| importer.produces());
        } else {
            answer.reason.get_or_insert_with(|| "not a file this importer reads".to_string());
        }
        Ok(serde_json::to_value(answer)?)
    }

    fn import(&self, params: Value, editor: Option<Editor>) -> Result<Value> {
        let importer = self.pick(&params)?;
        let (file, into) = (need(&params, "file")?.to_string(), need(&params, "into")?.to_string());
        if !Path::new(&file).is_file() {
            return Err(BusError::new("not-found", format!("no such file: {file}")));
        }
        std::fs::create_dir_all(&into)?;
        let mut import = ImportJob::new(params)?;
        import.job = import.job.with_editor(editor);
        self.jobs.run_job(import.job.clone(), move |_| {
            importer.import_file(&mut import)?;
            if import.assets.is_empty() {
                return Err(BusError::new("plugin-error", format!("importer {} produced no asset", importer.id())));
            }
            Ok(import.answer())
        })
    }
}

// ---- registering on a plugin, and plugin.json ----

/// The sources and importers registered on one plugin, by service.
pub(crate) struct Registry {
    pub jobs: Arc<Jobs>,
    pub sources: Vec<Arc<SourceService>>,
    pub importers: Vec<Arc<ImporterService>>,
}

impl Registry {
    pub fn new() -> Registry {
        Registry { jobs: Arc::new(Jobs::new()), sources: Vec::new(), importers: Vec::new() }
    }

    /// The service of this source (made on its first kind) and whether it is new.
    pub fn source(&mut self, source: Arc<dyn Source>) -> (Arc<SourceService>, bool) {
        assert!(!source.kind().is_empty(), "a source needs a kind");
        let name = source.service();
        let found = self.sources.iter().find(|service| service.name == name).cloned();
        let fresh = found.is_none();
        let service = found.unwrap_or_else(|| {
            let made = Arc::new(SourceService { name, jobs: self.jobs.clone(), kinds: RwLock::new(Vec::new()), sessions: Mutex::new(HashMap::new()) });
            self.sources.push(made.clone());
            made
        });
        let mut kinds = service.kinds.write().unwrap_or_else(|e| e.into_inner());
        kinds.retain(|one| one.kind() != source.kind());
        kinds.push(source);
        drop(kinds);
        (service, fresh)
    }

    pub fn importer(&mut self, importer: Arc<dyn Importer>) -> (Arc<ImporterService>, bool) {
        assert!(!importer.id().is_empty() && !importer.formats().is_empty(), "an importer needs an id and formats");
        let name = importer.service();
        let found = self.importers.iter().find(|service| service.name == name).cloned();
        let fresh = found.is_none();
        let service = found.unwrap_or_else(|| {
            let made = Arc::new(ImporterService { name, jobs: self.jobs.clone(), importers: RwLock::new(Vec::new()) });
            self.importers.push(made.clone());
            made
        });
        let mut importers = service.importers.write().unwrap_or_else(|e| e.into_inner());
        importers.retain(|one| one.id() != importer.id());
        importers.push(importer);
        drop(importers);
        (service, fresh)
    }

    /// What plugin.json must hold: `{"provides": [...], "assetSources": [...], "importers": [...]}`.
    pub fn declarations(&self) -> Value {
        let (mut provides, mut sources, mut importers) = (Vec::new(), Vec::new(), Vec::new());
        for service in &self.sources {
            provides.push(json!({"service": service.name, "methods": SOURCE_METHODS}));
            sources.extend(service.kinds.read().unwrap_or_else(|e| e.into_inner()).iter().map(|one| one.declaration()));
        }
        for service in &self.importers {
            provides.push(json!({"service": service.name, "methods": IMPORTER_METHODS}));
            importers.extend(service.importers.read().unwrap_or_else(|e| e.into_inner()).iter().map(|one| one.declaration()));
        }
        json!({"provides": provides, "assetSources": sources, "importers": importers})
    }
}

/// What a plugin.json lacks or says differently from `declarations` (see `Plugin::declarations`), one line each
/// with the missing entry as JSON (empty = it matches).
pub fn missing(declarations: &Value, manifest: &Value) -> Vec<String> {
    let rows = |value: &Value, key: &str| -> Vec<Value> {
        value.get(key).and_then(Value::as_array).map(|rows| rows.iter().filter(|row| row.is_object()).cloned().collect()).unwrap_or_default()
    };
    let words = |value: &Value| -> Vec<String> {
        value.as_array().map(|all| all.iter().filter_map(|one| one.as_str().map(str::to_string)).collect()).unwrap_or_default()
    };
    let mut problems = Vec::new();
    let provided = rows(manifest, "provides");
    for entry in rows(declarations, "provides") {
        match provided.iter().find(|have| have["service"] == entry["service"]) {
            None => problems.push(format!("\"provides\" needs {entry}")),
            Some(have) => {
                let methods = words(&have["methods"]);
                let lacking: Vec<String> = words(&entry["methods"]).into_iter().filter(|m| !methods.contains(m)).collect();
                if !lacking.is_empty() {
                    problems.push(format!("\"provides\": service {} needs the methods {}", entry["service"].as_str().unwrap_or(""), lacking.join(", ")));
                }
            }
        }
    }
    let declared = rows(manifest, "assetSources");
    for entry in rows(declarations, "assetSources") {
        match declared.iter().find(|have| have["kind"] == entry["kind"]) {
            None => problems.push(format!("\"assetSources\" needs {entry}")),
            Some(have) if have["service"] != entry["service"] => problems.push(format!(
                "\"assetSources\": kind {} must name the service {}",
                entry["kind"].as_str().unwrap_or(""),
                entry["service"].as_str().unwrap_or("")
            )),
            Some(_) => {}
        }
    }
    let declared = rows(manifest, "importers");
    for entry in rows(declarations, "importers") {
        let Some(have) = declared.iter().find(|have| have["id"] == entry["id"]) else {
            problems.push(format!("\"importers\" needs {entry}"));
            continue;
        };
        for key in ["service", "version", "formats", "produces"] {
            let same = match key {
                "version" => have.get(key).map_or(true, |version| version == &entry[key]),
                "formats" => {
                    let (mut ours, mut theirs) = (words(&entry[key]), words(&have[key]));
                    ours.sort();
                    theirs.sort();
                    ours == theirs
                }
                _ => have[key] == entry[key],
            };
            if !same {
                problems.push(format!("\"importers\": {} must say \"{key}\": {}", entry["id"].as_str().unwrap_or(""), entry[key]));
            }
        }
    }
    problems
}
