//! The asset browser: what the project has on disk, what each thing is, where it is used and what changed.
//!
//! - `index.rs`: the project's files, the sub-assets inside scene files, the reference index, the watcher.
//! - `thumbs.rs`, `model.rs`: thumbnails off the UI thread (images, software-rendered models, material spheres,
//!   waveforms), cached under `.sgpu/thumbs`.
//! - `actions.rs`: the Trash, copies, templates, rewriting references after a rename.
//! - `view.rs`: the panel (folder tree, grid / list, details, menus), native GPUI.
//! - this file: the browser's state, its commands (`asset.*`, `assets.*`: every action is one), the test script's
//!   verbs, dragging assets onto other panels, and what plugins see of it (`assets.list`, `assets.get`).
//!
//! One [`Browser`] per open project, a field of the shell: its threads stop when it is dropped.
pub mod actions;
pub mod code;
pub mod index;
pub mod model;
#[cfg(feature = "bus")]
pub mod sources;
pub mod thumbs;
mod view;

use crate::ext::{CommandInfo, ViewKey};
use crate::shell::Shell;
use gpui::{Bounds, Pixels, Point, point, px};
use index::{Asset, CHIPS, Index, Indexer, Kind, Runs, name_of, parent_of};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::cell::Cell;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const EDITOR: &str = "editor";
type Rect = Rc<Cell<Bounds<Pixels>>>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Prefs {
    pub folder: String,
    pub list: bool,
    pub tile: f32,
    pub chips: Vec<String>,
    /// name, type, modified, size, used
    pub sort: String,
    pub descending: bool,
    pub show_hidden: bool,
    pub favourites: Vec<String>,
    pub expanded: Vec<String>,
    pub recent_minutes: u32,
    pub details: bool,
    /// The command that opens source files (`asset.editor code`): empty = $VISUAL / $EDITOR if it is a windowed
    /// editor, then the system's text editor.
    pub editor: String,
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs { folder: String::new(), list: false, tile: 84.0, chips: Vec::new(), sort: "name".into(), descending: false, show_hidden: false, favourites: Vec::new(), expanded: Vec::new(), recent_minutes: 15, details: true, editor: String::new() }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Special {
    None,
    Unused,
    Recent,
    Favourites,
}

#[derive(Debug, Clone, PartialEq)]
pub enum InputKind {
    Search,
    Rename(String),
    NewFolder,
    NewComponent(Runs),
    NewScene,
}

/// A text box of the browser that is open: the search box, or the line a name is typed into. The typing itself is
/// done by a [`crate::text_input::TextInput`] (`Browser::search_box` / `prompt_box`); `text` follows it.
pub struct Input {
    pub kind: InputKind,
    pub text: String,
    /// Where the cursor starts (for a rename: before the extension, the name before it selected).
    pub cursor: usize,
    /// Just opened: the box takes the text and the keyboard on the next frame.
    pub begun: bool,
    /// The box had the keyboard: losing it closes the input (a rename is done, the search box is left).
    pub had_focus: bool,
}

pub struct Menu {
    pub at: Point<Pixels>,
    /// The asset it is for; `None`: the folder's background.
    pub rel: Option<String>,
}

pub struct Confirm {
    pub title: String,
    pub lines: Vec<String>,
    pub yes: String,
    /// The command that runs on yes.
    pub command: String,
}

pub struct Drag {
    pub rel: String,
    start: Point<Pixels>,
    pub pos: Point<Pixels>,
    pub active: bool,
}

enum Undo {
    Rename { from: String, to: String },
    Created(Vec<PathBuf>),
    Trashed(Vec<(PathBuf, PathBuf)>),
}

#[derive(Default)]
pub struct Counters {
    /// Source items built in the last frame (the grid is virtualised).
    pub source_built: usize,
    pub first_index_ms: f64,
    pub index_updates: u32,
    pub changes_seen: u32,
    pub actions: u32,
    pub rows_ms_max: f64,
    /// The longest the browser's own per-frame work took on the UI thread: polling its workers, drawing its panel.
    pub tick_ms_max: f64,
    pub draw_ms_max: f64,
    pub draws: u32,
    pub draw_ms_sum: f64,
    pub last_tick: Option<Instant>,
}

/// An import being copied on its worker thread.
pub(crate) struct ImportJob {
    folder: String,
    started: Instant,
    cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
    progress: std::sync::Arc<std::sync::Mutex<String>>,
    result: std::sync::mpsc::Receiver<Result<Vec<PathBuf>, String>>,
}

/// `actions::copy_recursive` that stops between files (and between 4 MB pieces of a large one) when asked.
fn copy_cancellable(from: &Path, to: &Path, cancel: &std::sync::atomic::AtomicBool) -> std::io::Result<()> {
    use std::io::{Read, Write};
    let stopped = || std::io::Error::new(std::io::ErrorKind::Interrupted, "cancelled");
    if cancel.load(std::sync::atomic::Ordering::SeqCst) {
        return Err(stopped());
    }
    let meta = std::fs::symlink_metadata(from)?;
    if meta.is_dir() {
        std::fs::create_dir_all(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            if entry.file_name() != ".DS_Store" {
                copy_cancellable(&entry.path(), &to.join(entry.file_name()), cancel)?;
            }
        }
    } else if meta.is_file() {
        let (mut input, mut output) = (std::fs::File::open(from)?, std::fs::File::create(to)?);
        let mut buffer = vec![0u8; 4 << 20];
        loop {
            let n = input.read(&mut buffer)?;
            if n == 0 {
                break;
            }
            output.write_all(&buffer[..n])?;
            if cancel.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(stopped());
            }
        }
    }
    Ok(())
}

pub struct Browser {
    pub root: PathBuf,
    /// The import being copied (asset.import, a Finder drop).
    import: Option<ImportJob>,
    /// A test run: nothing leaves the editor (no `open`, no Finder, no clipboard): it is logged instead.
    dry: bool,
    /// `AGPU_ASSETS_READONLY=1` (test runs on the shipped examples): the browser changes no file and no scene,
    /// whoever asks: a command, a script, or a real pointer that strays onto the test window.
    read_only: bool,
    pub index: Arc<Index>,
    indexer: Indexer,
    pub thumbs: thumbs::Thumbs,
    pub prefs: Prefs,
    prefs_file: PathBuf,
    prefs_dirty: Option<Instant>,
    history: Vec<String>,
    history_at: usize,
    pub query: String,
    pub special: Special,
    pub selected: Vec<String>,
    pub scroll: f32,
    pub tree_scroll: f32,
    /// What the content area shows now, and what it was computed from.
    pub rows: Vec<u32>,
    rows_key: String,
    pub input: Option<Input>,
    /// The search box and the name line (text_input.rs), made on first draw.
    pub search_box: Option<gpui::Entity<crate::text_input::TextInput>>,
    pub prompt_box: Option<gpui::Entity<crate::text_input::TextInput>>,
    /// Keys from a test's script for the open box: (key name as the box knows it, typed text).
    pub field_keys: Vec<(String, Option<String>)>,
    /// The file dialog of `asset.import` without files: asked for (`Some(None)`), then open (`Some(Some(task))`).
    pub import_dialog: Option<Option<gpui::Task<()>>>,
    /// What the dialog chose, taken on the next frame.
    import_chosen: Rc<std::cell::RefCell<Option<Vec<PathBuf>>>>,
    pub menu: Option<Menu>,
    pub confirm: Option<Confirm>,
    pub drag: Option<Drag>,
    scripted_drop: Option<(Instant, Point<Pixels>)>,
    /// The image shown large over the window.
    pub zoom: Option<String>,
    /// Files that changed on disk while the editor ran: when, and how.
    pub changed: HashMap<String, (Instant, &'static str)>,
    undo: Vec<Undo>,
    pub status: Option<(String, bool, Instant)>,
    /// The panel had the last click: it takes the keyboard.
    pub focused: bool,
    pub turn: f32,
    pub turning: bool,
    turn_shown: Option<f32>,
    opened: Instant,
    pub counters: Counters,
    pub(crate) content: Rect,
    pub(crate) tree: Rect,
    pub(crate) slider: Rect,
    pub(crate) sliding: bool,
    /// What opening a file outside the editor came to: (what to say, is it an error). Filled by a short-lived thread.
    opens: (std::sync::mpsc::Sender<(String, bool)>, std::sync::mpsc::Receiver<(String, bool)>),
    /// The coloured source of the selected text file: (path, its stamp, the lines).
    pub(crate) preview: Option<(String, (f64, u64), Arc<Vec<code::Line>>)>,
    /// The project's mounted asset sources (sources.rs), when it has a bus.
    #[cfg(feature = "bus")]
    pub sources: Option<sources::SourceView>,
}

fn now_seconds() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

/// 1536 -> "1.5 KB"
pub fn size_text(bytes: u64) -> String {
    match bytes {
        b if b < 1024 => format!("{b} B"),
        b if b < 1 << 20 => format!("{:.1} KB", b as f64 / 1024.0),
        b if b < 1 << 30 => format!("{:.1} MB", b as f64 / (1 << 20) as f64),
        b => format!("{:.2} GB", b as f64 / (1u64 << 30) as f64),
    }
}

/// How long ago a time (seconds since the epoch) was: "just now", "4 min ago", "3 h ago", "12 d ago".
pub fn ago_text(modified: f64) -> String {
    let d = (now_seconds() - modified).max(0.0);
    match d {
        d if d < 60.0 => "just now".into(),
        d if d < 3600.0 => format!("{:.0} min ago", d / 60.0),
        d if d < 86400.0 => format!("{:.0} h ago", d / 3600.0),
        d => format!("{:.0} d ago", d / 86400.0),
    }
}

/// What plugins ask through the bus (`assets.list`, `assets.get`): answered from the newest index on any thread.
#[derive(Clone)]
pub struct Service {
    shared: Arc<Mutex<Arc<Index>>>,
}

impl Service {
    fn index(&self) -> Arc<Index> {
        self.shared.lock().unwrap().clone()
    }

    /// `{type?, folder?, query?, limit?, hidden?}` -> `{assets: [{path, name, type, size, modified, usedBy}], total}`
    pub fn list(&self, params: &Value) -> Result<Value, (&'static str, String)> {
        let index = self.index();
        let kind = match params.get("type").and_then(Value::as_str) {
            Some(word) => Some(Kind::from_word(word).ok_or(("bad-params", format!("no asset type `{word}`")))?),
            None => None,
        };
        let folder = params.get("folder").and_then(Value::as_str).map(|f| f.trim_matches('/').to_string());
        let query = params.get("query").and_then(Value::as_str).unwrap_or("").to_lowercase();
        let limit = params.get("limit").and_then(Value::as_u64).unwrap_or(500) as usize;
        let hidden = params.get("hidden").and_then(Value::as_bool).unwrap_or(false);
        let matches = |a: &&Asset| {
            (hidden || !a.hidden)
                && kind.is_none_or(|k| a.kind == k)
                && folder.as_ref().is_none_or(|f| f.is_empty() || a.rel.strip_prefix(f.as_str()).is_some_and(|rest| rest.starts_with('/') || rest.starts_with('#')))
                && query.split_whitespace().all(|word| a.rel.to_lowercase().contains(word))
        };
        let all: Vec<&Asset> = index.assets.iter().filter(matches).collect();
        let assets: Vec<Value> = all.iter().take(limit).map(|a| index.asset_json(a)).collect();
        Ok(json!({ "assets": assets, "total": all.len() }))
    }

    /// `{path}` -> the asset with its details and users; `not-found` otherwise.
    pub fn get(&self, params: &Value) -> Result<Value, (&'static str, String)> {
        let path = params.get("path").and_then(Value::as_str).ok_or(("bad-params", "assets.get needs `path`".to_string()))?;
        let index = self.index();
        let asset = index.get(path.trim_matches('/')).ok_or(("not-found", format!("no asset `{path}`")))?;
        Ok(index.details_json(asset))
    }
}

impl Browser {
    pub fn new(root: &Path, dry: bool) -> Browser {
        let prefs_file = std::env::var_os("AGPU_ASSETS_FILE").map(PathBuf::from).unwrap_or_else(|| root.join(".sgpu/editor-assets.json"));
        let mut prefs: Prefs = std::fs::read_to_string(&prefs_file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        prefs.tile = prefs.tile.clamp(48.0, 220.0);
        if !prefs.folder.is_empty() && !prefs.folder.starts_with("source:") && !root.join(prefs.folder.split('#').next().unwrap_or("")).exists() {
            prefs.folder.clear();
        }
        let indexer = Indexer::start(root, prefs.show_hidden);
        let history = vec![prefs.folder.clone()];
        Browser {
            root: root.to_path_buf(),
            dry,
            read_only: std::env::var_os("AGPU_ASSETS_READONLY").is_some_and(|v| v == "1"),
            index: Arc::new(Index::default()),
            indexer,
            import: None,
            thumbs: thumbs::Thumbs::start(root),
            prefs,
            prefs_file,
            prefs_dirty: None,
            history,
            history_at: 0,
            query: String::new(),
            special: Special::None,
            selected: Vec::new(),
            scroll: 0.0,
            tree_scroll: 0.0,
            rows: Vec::new(),
            rows_key: String::new(),
            input: None,
            search_box: None,
            prompt_box: None,
            field_keys: Vec::new(),
            import_dialog: None,
            import_chosen: Rc::default(),
            menu: None,
            confirm: None,
            drag: None,
            scripted_drop: None,
            zoom: None,
            changed: HashMap::new(),
            undo: Vec::new(),
            status: None,
            focused: false,
            turn: 0.62,
            turning: true,
            turn_shown: None,
            opened: Instant::now(),
            counters: Counters::default(),
            content: Rect::default(),
            tree: Rect::default(),
            slider: Rect::default(),
            sliding: false,
            opens: std::sync::mpsc::channel(),
            preview: None,
            #[cfg(feature = "bus")]
            sources: None,
        }
    }

    pub fn service(&self) -> Service {
        Service { shared: self.indexer.shared.clone() }
    }

    pub fn touch_prefs(&mut self) {
        self.prefs_dirty = Some(Instant::now());
    }

    fn save_prefs(&mut self) {
        self.prefs_dirty = None;
        if let Some(dir) = self.prefs_file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(&self.prefs_file, serde_json::to_string_pretty(&self.prefs).unwrap_or_default());
    }

    pub fn say(&mut self, text: impl Into<String>, error: bool) {
        self.status = Some((text.into(), error, Instant::now()));
    }

    pub fn abs(&self, rel: &str) -> PathBuf {
        self.root.join(rel.split('#').next().unwrap_or(rel))
    }

    /// Shows a folder (or a scene file's sub-assets) and remembers where it came from.
    pub fn go(&mut self, folder: &str) {
        let folder = folder.trim_matches('/').to_string();
        if self.prefs.folder != folder {
            self.history.truncate(self.history_at + 1);
            self.history.push(folder.clone());
            self.history_at = self.history.len() - 1;
        }
        self.show(folder);
    }

    fn show(&mut self, folder: String) {
        // the folders above it open in the tree
        let mut at = parent_of(&folder).to_string();
        while !at.is_empty() {
            if !self.prefs.expanded.contains(&at) {
                self.prefs.expanded.push(at.clone());
            }
            at = parent_of(&at).to_string();
        }
        self.prefs.folder = folder;
        self.scroll = 0.0;
        self.query.clear();
        if matches!(self.input, Some(Input { kind: InputKind::Search, .. })) {
            self.input = None;
        }
        self.touch_prefs();
    }

    pub fn back(&mut self) {
        if self.history_at > 0 {
            self.history_at -= 1;
            self.show(self.history[self.history_at].clone());
        }
    }

    pub fn forward(&mut self) {
        if self.history_at + 1 < self.history.len() {
            self.history_at += 1;
            self.show(self.history[self.history_at].clone());
        }
    }

    pub fn up(&mut self) {
        if !self.prefs.folder.is_empty() {
            self.go(&parent_of(&self.prefs.folder.clone()).to_string());
        }
    }

    pub fn can_back(&self) -> bool {
        self.history_at > 0
    }

    pub fn can_forward(&self) -> bool {
        self.history_at + 1 < self.history.len()
    }

    /// The whole project is searched (or a subtree filtered) instead of one folder being listed.
    pub fn recursive(&self) -> bool {
        !self.query.trim().is_empty() || !self.prefs.chips.is_empty() || self.special != Special::None
    }

    /// Recomputes what the content area lists when anything it depends on changed.
    pub fn refresh_rows(&mut self) {
        let recent_bucket = if self.special == Special::Recent { (now_seconds() / 10.0) as u64 } else { 0 };
        let key = format!("{}|{}|{}|{:?}|{:?}|{}|{}|{}|{}|{}|{:?}", self.index.revision, self.prefs.folder, self.query, self.prefs.chips, self.special, self.prefs.sort, self.prefs.descending, self.prefs.show_hidden, self.changed.len(), recent_bucket, self.prefs.favourites.len());
        if key == self.rows_key {
            return;
        }
        let started = Instant::now();
        self.rows_key = key;
        let index = self.index.clone();
        let mut names: Vec<String> = Vec::new();
        let mut kinds: Vec<Kind> = Vec::new();
        let mut exts: Vec<String> = Vec::new();
        let mut unused = self.special == Special::Unused;
        for word in self.query.to_lowercase().split_whitespace() {
            if let Some(kind) = word.strip_prefix("type:").or_else(|| word.strip_prefix("t:")) {
                kinds.extend(Kind::from_word(kind));
                if Kind::from_word(kind).is_none() {
                    kinds.push(Kind::Folder); // an unknown type matches nothing useful, not everything
                }
            } else if let Some(ext) = word.strip_prefix("ext:") {
                exts.push(ext.trim_start_matches('.').to_string());
            } else if word == "unused" || word == "used:0" {
                unused = true;
            } else {
                names.push(word.to_string());
            }
        }
        for chip in &self.prefs.chips {
            if let Some((_, list)) = CHIPS.iter().find(|(name, _)| name == chip) {
                kinds.extend(list.iter().copied());
            }
        }
        let recursive = self.recursive();
        let folder = self.prefs.folder.clone();
        let searching = !self.query.trim().is_empty();
        let wants_subs = kinds.iter().any(|k| matches!(k, Kind::Material | Kind::Mesh)) || !names.is_empty();
        let cutoff = now_seconds() - self.prefs.recent_minutes as f64 * 60.0;
        let mut rows: Vec<u32> = if !recursive {
            index.children.get(&folder).cloned().unwrap_or_default()
        } else {
            (0..index.assets.len() as u32)
                .filter(|i| {
                    let a = &index.assets[*i as usize];
                    // a search covers the project; chips and the special filters cover what is under the folder
                    if !searching && !matches!(self.special, Special::Favourites | Special::Recent) && !folder.is_empty() && !a.rel.strip_prefix(folder.as_str()).is_some_and(|r| r.starts_with('/') || r.starts_with('#')) {
                        return false;
                    }
                    if a.sub && !wants_subs {
                        return false;
                    }
                    if !kinds.is_empty() && !kinds.contains(&a.kind) {
                        return false;
                    }
                    if kinds.is_empty() && a.kind == Kind::Folder && (unused || self.special == Special::Recent) {
                        return false;
                    }
                    if !exts.is_empty() && !exts.iter().any(|e| a.ext().eq_ignore_ascii_case(e)) {
                        return false;
                    }
                    if !names.is_empty() {
                        let hay = a.rel.to_lowercase();
                        let title = a.info.title.to_lowercase();
                        if !names.iter().all(|n| hay.contains(n) || title.contains(n)) {
                            return false;
                        }
                    }
                    if unused && (index.uses(&a.rel) > 0 || matches!(a.kind, Kind::Project | Kind::Plugin) || (a.kind == Kind::Scene && a.info.start)) {
                        return false;
                    }
                    match self.special {
                        Special::Recent => a.modified >= cutoff || self.changed.contains_key(&a.rel),
                        Special::Favourites => self.prefs.favourites.contains(&a.rel),
                        _ => true,
                    }
                })
                .collect()
        };
        if !self.prefs.show_hidden {
            rows.retain(|i| !index.assets[*i as usize].hidden);
        }
        let a = |i: &u32| &index.assets[*i as usize];
        let folders_first = |i: &u32| !matches!(a(i).kind, Kind::Folder | Kind::Plugin);
        let recent = self.special == Special::Recent;
        let changed_at = |i: &u32| self.changed.get(&a(i).rel).map(|(at, _)| at.elapsed().as_secs_f64());
        match (recent, self.prefs.sort.as_str()) {
            (true, _) => rows.sort_by(|x, y| {
                // what changed while the editor ran comes first, newest first; then by modification time
                match (changed_at(x), changed_at(y)) {
                    (Some(p), Some(q)) => p.partial_cmp(&q).unwrap(),
                    (Some(_), None) => std::cmp::Ordering::Less,
                    (None, Some(_)) => std::cmp::Ordering::Greater,
                    (None, None) => a(y).modified.partial_cmp(&a(x).modified).unwrap(),
                }
            }),
            (_, "type") => rows.sort_by_key(|i| (a(i).kind, a(i).ext().to_lowercase(), a(i).name.to_lowercase())),
            (_, "modified") => rows.sort_by(|x, y| a(y).modified.partial_cmp(&a(x).modified).unwrap()),
            (_, "size") => rows.sort_by_key(|i| std::cmp::Reverse(a(i).size)),
            (_, "used") => rows.sort_by_key(|i| (std::cmp::Reverse(index.uses(&a(i).rel)), a(i).name.to_lowercase())),
            _ => rows.sort_by_key(|i| (folders_first(i), a(i).name.to_lowercase())),
        }
        if self.prefs.descending && !recent {
            rows.reverse();
        }
        self.rows = rows;
        self.counters.rows_ms_max = self.counters.rows_ms_max.max(started.elapsed().as_secs_f64() * 1000.0);
    }

    pub fn is_favourite(&self, rel: &str) -> bool {
        self.prefs.favourites.iter().any(|f| f == rel)
    }

    /// Tile geometry of the grid: (columns, tile width, row height).
    pub fn grid(&self) -> (usize, f32, f32) {
        let width = f32::from(self.content.get().size.width).max(120.0);
        let tile = self.prefs.tile + 12.0;
        (((width - 8.0) / tile).floor().max(1.0) as usize, tile, self.prefs.tile + 36.0)
    }

    pub const LIST_ROW: f32 = 24.0;
    pub const LIST_HEAD: f32 = 22.0;

    pub fn content_height(&self) -> f32 {
        if self.prefs.list {
            self.rows.len() as f32 * Self::LIST_ROW
        } else {
            let (cols, _, row) = self.grid();
            self.rows.len().div_ceil(cols) as f32 * row + 8.0
        }
    }

    pub fn clamp_scroll(&mut self) {
        let view = f32::from(self.content.get().size.height) - if self.prefs.list { Self::LIST_HEAD } else { 0.0 };
        self.scroll = self.scroll.clamp(0.0, (self.content_height() - view).max(0.0));
    }

    /// Where an asset's tile or row is in the window (its middle), if it is listed.
    pub fn point_of(&self, rel: &str) -> Option<Point<Pixels>> {
        let at = self.rows.iter().position(|i| self.index.assets[*i as usize].rel == rel)?;
        let b = self.content.get();
        let (x, y) = if self.prefs.list {
            (120.0, Self::LIST_HEAD + at as f32 * Self::LIST_ROW + Self::LIST_ROW * 0.5 - self.scroll)
        } else {
            let (cols, tile, row) = self.grid();
            (4.0 + (at % cols) as f32 * tile + tile * 0.5, 4.0 + (at / cols) as f32 * row + row * 0.4 - self.scroll)
        };
        Some(point(b.origin.x + px(x), b.origin.y + px(y)))
    }

    /// The asset whose tile or row is under a point of the window.
    pub fn asset_at(&self, at: Point<Pixels>) -> Option<&Asset> {
        let b = self.content.get();
        if !b.contains(&at) {
            return None;
        }
        let (x, y) = (f32::from(at.x - b.origin.x), f32::from(at.y - b.origin.y) + self.scroll);
        let slot = if self.prefs.list {
            if y < Self::LIST_HEAD + self.scroll {
                return None;
            }
            ((y - Self::LIST_HEAD) / Self::LIST_ROW) as usize
        } else {
            let (cols, tile, row) = self.grid();
            let col = ((x - 4.0) / tile).floor();
            if col < 0.0 || col as usize >= cols || y < 4.0 {
                return None;
            }
            ((y - 4.0) / row) as usize * cols + col as usize
        };
        self.rows.get(slot).map(|i| &self.index.assets[*i as usize])
    }

    /// Scrolls so that an asset is in view.
    pub fn reveal(&mut self, rel: &str) {
        let Some(at) = self.rows.iter().position(|i| self.index.assets[*i as usize].rel == rel) else { return };
        let view = f32::from(self.content.get().size.height);
        let (top, height) = if self.prefs.list {
            (at as f32 * Self::LIST_ROW, Self::LIST_ROW + Self::LIST_HEAD)
        } else {
            let (cols, _, row) = self.grid();
            ((at / cols) as f32 * row, row + 8.0)
        };
        if top < self.scroll {
            self.scroll = top;
        } else if top + height > self.scroll + view {
            self.scroll = top + height - view;
        }
        self.clamp_scroll();
    }

    /// The folder new things go into: the folder shown (the project root while a scene's sub-assets are shown).
    pub fn target_folder(&self) -> String {
        let folder = &self.prefs.folder;
        if folder.contains('#') || self.index.get(folder).is_some_and(|a| !matches!(a.kind, Kind::Folder | Kind::Plugin)) { parent_of(folder).to_string() } else { folder.clone() }
    }
}

/// A key as the browser takes it: from the keyboard or from a test's script.
pub struct Key<'a> {
    pub key: &'a str,
    pub typed: Option<&'a str>,
    pub cmd: bool,
    pub shift: bool,
}

impl Shell {
    pub(crate) fn assets_key() -> ViewKey {
        ViewKey::new(EDITOR, "assets")
    }

    /// The scene that is open, as a project-relative path.
    pub(crate) fn open_scene_rel(&self) -> Option<String> {
        let file = self.project.scene_file()?;
        Some(file.strip_prefix(&self.assets.root).unwrap_or(file).to_string_lossy().replace('\\', "/"))
    }

    fn asset_note(&mut self, text: impl Into<String>) {
        let text = text.into();
        self.log("assets", "info", text.clone());
        self.assets.say(text, false);
    }

    fn asset_error(&mut self, text: impl Into<String>) {
        let text = text.into();
        self.log("assets", "error", text.clone());
        self.assets.say(text, true);
    }

    /// Once a frame: what the index thread and the thumbnail workers finished, a scripted drop, saving preferences.
    pub(crate) fn assets_tick(&mut self, window: &mut gpui::Window) {
        let started = Instant::now();
        self.import_tick();
        if let Some(last) = self.assets.counters.last_tick.replace(started) {
            let gap = (started - last).as_secs_f64() * 1000.0;
            if gap > 150.0 {
                eprintln!("agpu-editor: assets: a {gap:.0} ms frame at {:.2} s (the browser's own share of a frame so far: tick {:.2} ms, draw {:.2} ms at most)", self.assets.opened.elapsed().as_secs_f64(), self.assets.counters.tick_ms_max, self.assets.counters.draw_ms_max);
            }
        }
        if let Some(update) = self.assets.indexer.poll() {
            let first = self.assets.index.revision == 0;
            self.assets.index = update.index;
            self.assets.counters.index_updates += 1;
            if first {
                self.assets.counters.first_index_ms = self.assets.opened.elapsed().as_secs_f64() * 1000.0;
                let i = &self.assets.index;
                let line = format!("indexed {} files, {} assets with sub-assets, {} referenced: walk {:.1} ms, build {:.1} ms, ready {:.0} ms after open", i.files, i.assets.len(), i.used_by.len(), i.scan_ms, i.build_ms, self.assets.counters.first_index_ms);
                eprintln!("agpu-editor: assets: {line}");
                self.log("assets", "info", line);
            }
            if !update.changes.is_empty() {
                let now = Instant::now();
                self.assets.counters.changes_seen += update.changes.len() as u32;
                for change in &update.changes {
                    if change.kind == "removed" {
                        self.assets.changed.remove(&change.rel);
                    } else {
                        self.assets.changed.insert(change.rel.clone(), (now, change.kind));
                    }
                }
                let words: Vec<String> = update.changes.iter().take(6).map(|c| format!("{}{}", match c.kind { "added" => "+", "removed" => "-", _ => "~" }, c.rel)).collect();
                let more = update.changes.len().saturating_sub(6);
                let line = format!("on disk: {}{}", words.join("  "), if more > 0 { format!("  and {more} more") } else { String::new() });
                self.log("assets", "info", line.clone());
                self.assets.say(line, false);
                let list: Vec<Value> = update.changes.iter().take(500).map(|c| json!({ "path": c.rel, "kind": c.kind })).collect();
                self.extensions.publish("assets.changed", json!({ "changes": list, "total": update.changes.len() }));
            }
            let index = self.assets.index.clone();
            self.assets.selected.retain(|rel| index.get(rel).is_some() || rel.starts_with("source:"));
            let folder = self.assets.prefs.folder.clone();
            if !folder.is_empty() && !folder.starts_with("source:") && index.get(&folder).is_none() {
                self.assets.prefs.folder = String::new();
            }
        }
        #[cfg(feature = "bus")]
        self.sources_tick();
        while let Ok((said, error)) = self.assets.opens.1.try_recv() {
            if error { self.asset_error(said) } else { self.asset_note(said) }
        }
        self.assets.thumbs.poll();
        for image in std::mem::take(&mut self.assets.thumbs.dropped) {
            let _ = window.drop_image(image);
        }
        if let Some((due, at)) = self.assets.scripted_drop {
            if Instant::now() >= due {
                self.assets.scripted_drop = None;
                self.asset_drag_end(at);
            }
        }
        if self.assets.prefs_dirty.is_some_and(|at| at.elapsed() > Duration::from_millis(400)) {
            self.assets.save_prefs();
        }
        if self.assets.status.as_ref().is_some_and(|(_, _, at)| at.elapsed() > Duration::from_secs(12)) {
            self.assets.status = None;
        }
        let c = &mut self.assets.counters;
        c.tick_ms_max = c.tick_ms_max.max(started.elapsed().as_secs_f64() * 1000.0);
    }

    pub(crate) fn assets_report(&self) {
        let a = &self.assets;
        let t = a.thumbs.stats;
        #[cfg(feature = "bus")]
        println!("AGPU_SOURCES {}", self.sources_report());
        println!(
            "AGPU_ASSETS {{\"files\":{},\"assets\":{},\"referenced\":{},\"walk_ms\":{:.1},\"build_ms\":{:.1},\"first_index_ms\":{:.0},\"index_updates\":{},\"changes_seen\":{},\"rows\":{},\"rows_ms_max\":{:.2},\"tick_ms_max\":{:.2},\"draw_ms_mean\":{:.2},\"draw_ms_max\":{:.2},\"thumbs_made\":{},\"thumbs_from_disk\":{},\"thumbs_failed\":{},\"thumb_ms_mean\":{:.1},\"thumb_ms_max\":{:.1},\"thumbs_pending\":{},\"actions\":{},\"max_rss_mb\":{:.0},\"folder\":{:?},\"selected\":{:?},\"status\":{:?}}}",
            a.index.files,
            a.index.assets.len(),
            a.index.used_by.len(),
            a.index.scan_ms,
            a.index.build_ms,
            a.counters.first_index_ms,
            a.counters.index_updates,
            a.counters.changes_seen,
            a.rows.len(),
            a.counters.rows_ms_max,
            a.counters.tick_ms_max,
            if a.counters.draws > 0 { a.counters.draw_ms_sum / a.counters.draws as f64 } else { 0.0 },
            a.counters.draw_ms_max,
            t.made,
            t.from_disk,
            t.failed,
            if t.made > 0 { t.made_ms / t.made as f64 } else { 0.0 },
            t.slowest_ms,
            a.thumbs.pending(),
            a.counters.actions,
            {
                // the process's peak resident memory (bytes on macOS)
                let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
                unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
                usage.ru_maxrss as f64 / (1 << 20) as f64
            },
            a.prefs.folder,
            a.selected,
            a.status.as_ref().map(|s| s.0.clone()).unwrap_or_default(),
        );
    }

    // ------------------------------------------------------------------------------------------ commands

    /// The palette's asset commands. The ones that take arguments run as typed (`asset.rename a.png b.png`); without
    /// arguments they act on the browser's selection.
    pub(crate) fn asset_commands(&self) -> Vec<CommandInfo> {
        let c = |id: &str, title: &str| CommandInfo { id: id.into(), title: title.into() };
        #[allow(unused_mut)]
        let mut all = vec![
            c("asset.open", "Asset: Open <path> (scene: load it; image: preview; source: the system's editor)"),
            c("asset.open-in-editor", "Asset: Open <path> in the text editor (asset.editor; else $VISUAL / $EDITOR, the system's text editor, Finder)"),
            c("asset.editor", "Asset: Set the editor command for source files <command> (code, zed, cursor, subl, ...; empty: the system's)"),
            c("asset.reveal", "Asset: Reveal <path> in Finder"),
            c("asset.copy-path", "Asset: Copy the path of <path>"),
            c("asset.copy-relative-path", "Asset: Copy the project-relative path of <path>"),
            c("asset.rename", "Asset: Rename <path> <new name> (references in scene files follow)"),
            c("asset.move", "Asset: Move <path> <folder> (references follow)"),
            c("asset.duplicate", "Asset: Duplicate <path>"),
            c("asset.delete", "Asset: Move <path> to the Trash"),
            c("asset.new-folder", "Asset: New folder <path>"),
            c("asset.new-component", "Asset: New component <Name> [gpu|cpu|mixed] (a .gs file in Code/)"),
            c("asset.new-scene", "Asset: New scene <path.json> [name: adds it to project.json]"),
            c("asset.import", "Asset: Import <files...> (copies them into the folder shown; no files: a file dialog)"),
            c("asset.cancel", "Asset: Cancel the import that is copying"),
            c("asset.place", "Asset: Place <model or mesh> in the scene [x y z]"),
            c("asset.assign", "Asset: Assign <material | mesh | model | component> to <entity id> (default: the selection)"),
            c("asset.favourite", "Asset: Pin / unpin <path> as a favourite"),
            c("asset.undo", "Asset: Undo the last file action (rename, move, delete, duplicate, new, import)"),
            c("assets.show", "Assets: Show folder <path>"),
            c("assets.select", "Assets: Select <path>"),
            c("assets.search", "Assets: Search the project for <text> (type:model, ext:png, unused)"),
            c("assets.filter", "Assets: Toggle a filter <models|textures|materials|scenes|components|sounds|shaders|plugins|other|unused|recent|favourites|none>"),
            c("assets.mode", "Assets: Grid or list <grid|list>"),
            c("assets.sort", "Assets: Sort by <name|type|modified|size|used> [desc]"),
            c("assets.hidden", "Assets: Show or hide caches and build output <on|off>"),
            c("assets.rescan", "Assets: Read the project folder again now"),
        ];
        #[cfg(feature = "bus")]
        all.extend(self.source_commands());
        all
    }

    /// The assets a command means: its path arguments, or the selection when it has none.
    fn asset_targets(&self, args: &[String]) -> Vec<String> {
        if args.is_empty() { self.assets.selected.clone() } else { args.iter().filter_map(|a| self.asset_rel(a)).collect() }
    }

    /// A path as someone gives it (project-relative, absolute inside the project, or a bare name that is unique in
    /// the project) -> the asset's path in the index.
    fn asset_rel(&self, text: &str) -> Option<String> {
        let index = &self.assets.index;
        let text = text.trim();
        let rel = Path::new(text).strip_prefix(&self.assets.root).map(|p| p.to_string_lossy().to_string()).unwrap_or_else(|_| text.trim_start_matches("./").trim_end_matches('/').to_string());
        if index.get(&rel).is_some() {
            return Some(rel);
        }
        let mut named = index.assets.iter().filter(|a| a.name == rel || a.info.title == rel);
        match (named.next(), named.next()) {
            (Some(one), None) => Some(one.rel.clone()),
            _ => None,
        }
    }

    pub(crate) fn asset_command(&mut self, id: &str) -> bool {
        // the registry's own command lines (source.*, asset.reimport, asset.import <mounted source> ...)
        #[cfg(feature = "bus")]
        if self.source_command(id) {
            return true;
        }
        let (name, rest) = id.split_once(char::is_whitespace).unwrap_or((id, ""));
        if !name.starts_with("asset.") && !name.starts_with("assets.") {
            return false;
        }
        let args = actions::split_args(rest);
        let started = Instant::now();
        let writes_files = matches!(name, "asset.rename" | "asset.move" | "asset.duplicate" | "asset.delete" | "asset.new-folder" | "asset.new-component" | "asset.new-scene" | "asset.import" | "asset.undo");
        if writes_files && self.state.read_only() {
            self.asset_error(format!("{name}: not done, the editor is read-only (--read-only): nothing on disk changes"));
            return true;
        }
        if self.assets.read_only && (writes_files || matches!(name, "asset.place" | "asset.assign")) {
            self.asset_error(format!("{name}: not done, the browser is read-only in this run (AGPU_ASSETS_READONLY)"));
            return true;
        }
        self.assets.counters.actions += 1;
        let need = |args: &[String], n: usize, usage: &str| -> Result<(), String> { if args.len() < n { Err(format!("usage: {usage}")) } else { Ok(()) } };
        let result: Result<(), String> = (|| {
            match name {
                "asset.editor" => {
                    self.assets.prefs.editor = rest.trim().to_string();
                    self.assets.touch_prefs();
                    let said = if rest.trim().is_empty() { "source files open in $VISUAL / $EDITOR when it is a windowed editor, else in the system's text editor".to_string() } else { format!("source files open with `{}`", rest.trim()) };
                    self.asset_note(said);
                }
                "asset.open" | "asset.open-in-editor" | "asset.reveal" | "asset.copy-path" | "asset.copy-relative-path" | "asset.duplicate" | "asset.favourite" => {
                    let targets = self.asset_targets(&args);
                    if targets.is_empty() {
                        return Err(format!("{name}: no such asset {}", if args.is_empty() { "(nothing is selected)".to_string() } else { args.join(" ") }));
                    }
                    for rel in targets {
                        match name {
                            "asset.open" => self.asset_open(&rel)?,
                            "asset.open-in-editor" => self.asset_outside(&rel, false),
                            "asset.reveal" => self.asset_outside(&rel, true),
                            "asset.copy-path" => self.asset_copy(self.assets.abs(&rel).to_string_lossy().to_string()),
                            "asset.copy-relative-path" => self.asset_copy(rel),
                            "asset.duplicate" => self.asset_duplicate(&rel)?,
                            _ => {
                                let prefs = &mut self.assets.prefs;
                                let pinned = match prefs.favourites.iter().position(|f| *f == rel) {
                                    Some(at) => {
                                        prefs.favourites.remove(at);
                                        false
                                    }
                                    None => {
                                        prefs.favourites.push(rel.clone());
                                        true
                                    }
                                };
                                self.assets.touch_prefs();
                                self.asset_note(format!("{} {rel}", if pinned { "pinned" } else { "unpinned" }));
                            }
                        }
                    }
                }
                "asset.rename" | "asset.move" => {
                    need(&args, 2, &format!("{name} <path> <{}>", if name == "asset.move" { "folder" } else { "new name" }))?;
                    let from = self.asset_rel(&args[0]).ok_or(format!("no asset `{}`", args[0]))?;
                    let to = if name == "asset.move" {
                        let folder = actions::clean_rel(&args[1])?;
                        if folder.is_empty() { name_of(&from).to_string() } else { format!("{folder}/{}", name_of(&from)) }
                    } else if args[1].contains('/') {
                        actions::clean_rel(&args[1])?
                    } else if let Some((scene, rest)) = from.split_once('#') {
                        format!("{scene}#{}/{}", rest.split('/').next().unwrap_or(""), args[1])
                    } else {
                        let parent = parent_of(&from);
                        if parent.is_empty() { args[1].clone() } else { format!("{parent}/{}", args[1]) }
                    };
                    let said = self.asset_rename(&from, &to, true)?;
                    self.asset_note(said);
                }
                "asset.delete" => {
                    let targets = self.asset_targets(&args);
                    if targets.is_empty() {
                        return Err("asset.delete: no such asset".into());
                    }
                    self.asset_delete(&targets)?;
                }
                "asset.new-folder" => {
                    need(&args, 1, "asset.new-folder <path>")?;
                    let rel = self.in_target_folder(&args[0])?;
                    let path = self.assets.abs(&rel);
                    if path.exists() {
                        return Err(format!("{rel} already exists"));
                    }
                    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
                    self.asset_created(vec![path], &rel, format!("new folder {rel}"));
                }
                "asset.new-component" => {
                    need(&args, 1, "asset.new-component <Name> [gpu|cpu|mixed] [folder]")?;
                    let class = actions::class_name(&args[0])?;
                    let runs = match args.get(1).map(|s| s.to_lowercase()).as_deref() {
                        None | Some("gpu") => Runs::Gpu,
                        Some("cpu") => Runs::Cpu,
                        Some("mixed") => Runs::Mixed,
                        Some(other) => return Err(format!("`{other}`: a component is gpu, cpu or mixed")),
                    };
                    // the runtime compiles the project's Code folder: that is where components live
                    let folder = match args.get(2) {
                        Some(folder) => actions::clean_rel(folder)?,
                        None => {
                            let shown = self.assets.target_folder();
                            if shown == "Code" || shown.starts_with("Code/") { shown } else { "Code".to_string() }
                        }
                    };
                    if let Some(file) = self.assets.index.component_files.get(&class) {
                        return Err(format!("a component class {class} already exists in {file}"));
                    }
                    let rel = format!("{folder}/{class}.gs");
                    let path = self.assets.abs(&rel);
                    if path.exists() {
                        return Err(format!("{rel} already exists"));
                    }
                    std::fs::create_dir_all(self.assets.abs(&folder)).map_err(|e| e.to_string())?;
                    std::fs::write(&path, actions::component_template(&class, runs)).map_err(|e| e.to_string())?;
                    self.assets.go(&folder);
                    self.asset_created(vec![path], &rel, format!("new {} component {class} in {rel}: the game compiles it and it can be added to entities", runs.word()));
                }
                "asset.new-scene" => {
                    need(&args, 1, "asset.new-scene <path.json> [name]")?;
                    let mut rel = self.in_target_folder(&args[0])?;
                    if !rel.ends_with(".json") {
                        rel.push_str(".json");
                    }
                    let path = self.assets.abs(&rel);
                    if path.exists() {
                        return Err(format!("{rel} already exists"));
                    }
                    if let Some(dir) = path.parent() {
                        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                    }
                    std::fs::write(&path, actions::scene_template()).map_err(|e| e.to_string())?;
                    let mut said = format!("new scene {rel}");
                    if let Some(scene_name) = args.get(1) {
                        crate::project::add_scene(&self.assets.root, scene_name, &path)?;
                        said.push_str(&format!(", added to project.json as `{scene_name}`"));
                    }
                    self.asset_created(vec![path], &rel, said);
                }
                "asset.cancel" => match &self.assets.import {
                    Some(job) => job.cancel.store(true, std::sync::atomic::Ordering::SeqCst),
                    None => return Err("asset.cancel: no import is running".into()),
                },
                "asset.import" if args.is_empty() => {
                    // no files named: the system's file dialog (never in a test run: those name the files)
                    if crate::project::scripted() {
                        return Err("asset.import: the file dialog is not opened in a test run; name the files: asset.import <files...>".into());
                    }
                    self.assets.import_dialog = Some(None);
                }
                "asset.import" => self.asset_import(&args.iter().map(PathBuf::from).collect::<Vec<_>>(), None)?,
                "asset.place" => {
                    need(&args, 1, "asset.place <model or mesh> [x y z]")?;
                    let rel = self.asset_rel(&args[0]).ok_or(format!("no asset `{}`", args[0]))?;
                    let position = if args.len() >= 4 {
                        let p: Vec<f32> = args[1..4].iter().filter_map(|a| a.parse().ok()).collect();
                        if p.len() != 3 {
                            return Err("asset.place: the position is three numbers".into());
                        }
                        [p[0], p[1], p[2]]
                    } else {
                        self.viewport_spawn_point()
                    };
                    self.asset_place(&rel, position)?;
                }
                "asset.assign" => {
                    need(&args, 1, "asset.assign <asset> [entity id]")?;
                    let rel = self.asset_rel(&args[0]).ok_or(format!("no asset `{}`", args[0]))?;
                    let entities = match args.get(1) {
                        Some(id) => vec![id.parse::<u64>().map_err(|_| format!("`{id}` is not an entity id"))?],
                        None => self.state.selection(),
                    };
                    self.asset_assign(&rel, &entities)?;
                }
                "asset.undo" => self.asset_undo()?,
                "assets.show" => {
                    let folder = if args.is_empty() { String::new() } else { self.asset_rel(&args[0]).or_else(|| args[0].trim_matches('/').is_empty().then(String::new)).ok_or(format!("no folder `{}`", args[0]))? };
                    self.assets.go(&folder);
                    self.show_assets_panel();
                }
                "assets.select" => {
                    need(&args, 1, "assets.select <path>")?;
                    let rel = self.asset_rel(&args[0]).ok_or(format!("no asset `{}`", args[0]))?;
                    self.asset_select_in_place(&rel);
                    self.show_assets_panel();
                }
                "assets.search" => {
                    self.assets.query = rest.trim().to_string();
                    self.assets.scroll = 0.0;
                    self.show_assets_panel();
                }
                "assets.filter" => {
                    need(&args, 1, "assets.filter <name>")?;
                    self.asset_filter(&args[0])?;
                }
                "assets.mode" => {
                    self.assets.prefs.list = args.first().map(String::as_str) == Some("list");
                    self.assets.scroll = 0.0;
                    self.assets.touch_prefs();
                }
                "assets.sort" => {
                    need(&args, 1, "assets.sort <name|type|modified|size|used> [desc]")?;
                    if !["name", "type", "modified", "size", "used"].contains(&args[0].as_str()) {
                        return Err(format!("`{}`: sort by name, type, modified, size or used", args[0]));
                    }
                    self.assets.prefs.sort = args[0].clone();
                    self.assets.prefs.descending = args.get(1).is_some_and(|d| d.starts_with("desc"));
                    self.assets.touch_prefs();
                }
                "assets.hidden" => {
                    let on = args.first().map(String::as_str) != Some("off");
                    self.assets.prefs.show_hidden = on;
                    self.assets.indexer.show_hidden(on);
                    self.assets.touch_prefs();
                }
                "assets.rescan" => self.assets.indexer.rescan(),
                other => return Err(format!("no command {other}")),
            }
            Ok(())
        })();
        if let Err(why) = result {
            self.asset_error(why);
        }
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        if ms > 4.0 {
            eprintln!("agpu-editor: assets: {name} took {ms:.1} ms on the UI thread");
        }
        true
    }

    fn show_assets_panel(&mut self) {
        let key = Shell::assets_key();
        if self.docks.layout.closed.contains(&key) || !self.docks.layout.contains(&key) {
            self.layout_command("view.show.editor/assets");
        } else if let Some(dock) = self.docks.layout.dock_of(&key).and_then(|d| self.docks.layout.dock_mut(d)) {
            dock.active = dock.tabs.iter().position(|t| *t == key).unwrap_or(0);
        }
    }

    pub(crate) fn asset_filter(&mut self, name: &str) -> Result<(), String> {
        let word = name.to_lowercase();
        self.assets.scroll = 0.0;
        match word.as_str() {
            "none" | "all" => {
                self.assets.prefs.chips.clear();
                self.assets.special = Special::None;
            }
            "unused" | "recent" | "favourites" | "favorites" => {
                let special = match word.as_str() {
                    "unused" => Special::Unused,
                    "recent" => Special::Recent,
                    _ => Special::Favourites,
                };
                self.assets.special = if self.assets.special == special { Special::None } else { special };
            }
            _ => {
                let chip = CHIPS.iter().map(|(n, _)| *n).find(|n| n.to_lowercase().starts_with(&word) || (word == "plugins" && *n == "Editor plugins")).ok_or(format!("no filter `{name}`"))?;
                let chips = &mut self.assets.prefs.chips;
                match chips.iter().position(|c| c == chip) {
                    Some(at) => {
                        chips.remove(at);
                    }
                    None => chips.push(chip.to_string()),
                }
            }
        }
        self.assets.touch_prefs();
        Ok(())
    }

    /// A name or path a person typed for something new -> its path under the folder shown.
    fn in_target_folder(&self, text: &str) -> Result<String, String> {
        let rel = actions::clean_rel(text)?;
        if rel.is_empty() {
            return Err("a name is needed".into());
        }
        let folder = self.assets.target_folder();
        Ok(if rel.contains('/') || folder.is_empty() { rel } else { format!("{folder}/{rel}") })
    }

    fn asset_created(&mut self, paths: Vec<PathBuf>, select: &str, said: String) {
        self.assets.undo.push(Undo::Created(paths));
        self.assets.changed.insert(select.to_string(), (Instant::now(), "added"));
        self.assets.selected = vec![select.to_string()];
        self.assets.indexer.rescan();
        self.asset_note(said);
    }

    /// Selects an asset where it is: shows its folder (or its scene's sub-assets) and scrolls to it.
    pub(crate) fn asset_select_in_place(&mut self, rel: &str) {
        let parent = parent_of(rel).to_string();
        if self.assets.prefs.folder != parent || self.assets.recursive() {
            self.assets.special = Special::None;
            self.assets.prefs.chips.clear();
            self.assets.go(&parent);
        }
        self.assets.selected = vec![rel.to_string()];
        self.assets.refresh_rows();
        self.assets.reveal(rel);
    }

    // ------------------------------------------------------------------------------------------ actions

    /// The ways to show a file outside the editor, in the order they are tried: (what it is, the command).
    /// `reveal`: only Finder. Source files: the configured editor, then $VISUAL / $EDITOR when it is a windowed editor
    /// found on this machine (with the project folder where the tool takes one), then the system's text editor
    /// (`open -t`: macOS has no application for .gs or .glsl, so plain `open` fails on them), then Finder.
    fn open_chain(&self, rel: &str, reveal: bool, background: bool) -> Vec<(String, Vec<String>)> {
        let file = self.assets.abs(rel).to_string_lossy().to_string();
        let root = self.assets.root.to_string_lossy().to_string();
        let open = |flags: &[&str]| -> Vec<String> {
            let mut command = vec!["open".to_string()];
            if background {
                command.push("-g".into()); // do not bring the other application forward
            }
            command.extend(flags.iter().map(|f| f.to_string()));
            command.push(file.clone());
            command
        };
        let mut chain = Vec::new();
        if !reveal && !background {
            let windowed = ["code", "code-insiders", "codium", "cursor", "windsurf", "zed", "subl", "mate", "bbedit", "nova", "idea", "rider", "fleet"];
            let takes_folder = ["code", "code-insiders", "codium", "cursor", "windsurf", "zed", "subl"];
            let on_path = |program: &str| -> Option<String> {
                if program.contains('/') {
                    return Path::new(program).exists().then(|| program.to_string());
                }
                let home = std::env::var("HOME").unwrap_or_default();
                // an application started from Finder has a short PATH: the usual places are looked at too
                let extra = format!("/opt/homebrew/bin:/usr/local/bin:{home}/.local/bin:{home}/bin");
                let path = format!("{}:{extra}", std::env::var("PATH").unwrap_or_default());
                path.split(':').map(|dir| Path::new(dir).join(program)).find(|p| p.is_file()).map(|p| p.to_string_lossy().to_string())
            };
            let mut candidates: Vec<(String, String, bool)> = Vec::new(); // (what, command line, must be a windowed editor)
            if !self.assets.prefs.editor.trim().is_empty() {
                candidates.push(("the configured editor".into(), self.assets.prefs.editor.clone(), false));
            }
            for var in ["VISUAL", "EDITOR"] {
                if let Ok(value) = std::env::var(var) {
                    if !value.trim().is_empty() {
                        candidates.push((format!("${var}"), value, true));
                    }
                }
            }
            for (what, line, must_be_windowed) in candidates {
                let mut words = actions::split_args(&line);
                if words.is_empty() {
                    continue;
                }
                let name = name_of(&words[0]).to_string();
                if must_be_windowed && !windowed.contains(&name.as_str()) {
                    continue; // vim, nano: nothing to show them in
                }
                match on_path(&words[0]) {
                    Some(program) => words[0] = program,
                    // $VISUAL / $EDITOR that is not here: skipped; a configured editor that is not here is tried
                    // as written, so its failure is reported instead of passing in silence
                    None if must_be_windowed => continue,
                    None => {}
                }
                if takes_folder.contains(&name.as_str()) {
                    words.push(root.clone());
                }
                words.push(file.clone());
                chain.push((format!("{what} ({name})"), words));
            }
            chain.push(("the system's text editor".into(), open(&["-t"])));
        } else if !reveal {
            chain.push(("the system's text editor, in the background".into(), open(&["-t"])));
        }
        chain.push(("Finder".into(), open(&["-R"])));
        chain
    }

    /// Shows a file outside the editor: in a text editor, or in Finder. Never silent: what happened, and every
    /// failure on the way, arrives in the Console and the panel's status line. In a `--background` test run the
    /// chain is only reported (`AGPU_ASSETS_OPEN=background` runs `open -g` for real, without bringing it forward).
    fn asset_outside(&mut self, rel: &str, reveal: bool) {
        let real_in_test = self.assets.dry && std::env::var_os("AGPU_ASSETS_OPEN").is_some_and(|v| v == "background");
        let chain = self.open_chain(rel, reveal, real_in_test);
        if self.assets.dry && !real_in_test {
            let steps: Vec<String> = chain.iter().map(|(what, command)| format!("{what}: `{}`", command.join(" "))).collect();
            self.asset_note(format!("{} {rel} (not run: this is a background test window); it would try, in order: {}", if reveal { "reveal" } else { "open" }, steps.join("  then  ")));
            return;
        }
        let (send, rel) = (self.assets.opens.0.clone(), rel.to_string());
        self.assets.say(format!("opening {rel}..."), false);
        // off the UI thread: `open` and editor launchers take tens of milliseconds, a wrong one can hang
        let _ = std::thread::Builder::new().name("assets open".into()).spawn(move || {
            let mut failures: Vec<String> = Vec::new();
            for (what, command) in chain {
                let started = Instant::now();
                let child = std::process::Command::new(&command[0]).args(&command[1..]).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::piped()).spawn();
                let outcome: Result<(), String> = match child {
                    Err(e) => Err(e.to_string()),
                    Ok(mut child) => loop {
                        match child.try_wait() {
                            Ok(Some(status)) if status.success() => break Ok(()),
                            Ok(Some(status)) => {
                                let mut text = String::new();
                                if let Some(mut stderr) = child.stderr.take() {
                                    use std::io::Read;
                                    let _ = stderr.read_to_string(&mut text);
                                }
                                break Err(if text.trim().is_empty() { status.to_string() } else { text.trim().lines().last().unwrap_or("").to_string() });
                            }
                            // a launcher that stays (an editor started with --wait, a terminal editor): it is running
                            Ok(None) if started.elapsed() > Duration::from_secs(3) => break Ok(()),
                            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
                            Err(e) => break Err(e.to_string()),
                        }
                    },
                };
                match outcome {
                    Ok(()) => {
                        let before = if failures.is_empty() { String::new() } else { format!(" (before that: {})", failures.join("; ")) };
                        let _ = send.send((format!("{rel}: shown in {what}{before}"), false));
                        return;
                    }
                    Err(why) => failures.push(format!("{what} failed: {why}")),
                }
            }
            let _ = send.send((format!("{rel} could not be opened: {}", failures.join("; ")), true));
        });
    }

    fn asset_copy(&mut self, text: String) {
        if self.assets.dry {
            self.asset_note(format!("copied (not really: a background test window leaves the clipboard alone): {text}"));
            return;
        }
        use std::io::Write;
        let done = std::process::Command::new("pbcopy").stdin(std::process::Stdio::piped()).spawn().and_then(|mut child| {
            child.stdin.take().map(|mut stdin| stdin.write_all(text.as_bytes())).transpose()?;
            child.wait()
        });
        match done {
            Ok(_) => self.asset_note(format!("copied {text}")),
            Err(e) => self.asset_error(format!("copy: {e}")),
        }
    }

    pub(crate) fn asset_open(&mut self, rel: &str) -> Result<(), String> {
        let asset = self.assets.index.get(rel).ok_or(format!("no asset `{rel}`"))?.clone();
        match asset.kind {
            Kind::Folder | Kind::Plugin => self.assets.go(rel),
            Kind::Scene => {
                if self.open_scene_rel().as_deref() == Some(rel) {
                    // already open: show what is inside it
                    self.assets.go(rel);
                } else {
                    self.asset_note(format!("opening scene {rel}"));
                    self.run_command(&format!("scene.open {rel}"));
                }
            }
            Kind::Texture => self.assets.zoom = Some(rel.to_string()),
            Kind::Material | Kind::Mesh => {
                // inside a scene: its users are the thing to see
                self.asset_select_in_place(rel);
            }
            _ => self.asset_outside(rel, false),
        }
        Ok(())
    }

    fn asset_duplicate(&mut self, rel: &str) -> Result<(), String> {
        if rel.contains('#') {
            return Err("materials and meshes inside a scene are duplicated in the Inspector".into());
        }
        let from = self.assets.abs(rel);
        let name = name_of(rel);
        let copy_name = match name.rsplit_once('.') {
            Some((stem, ext)) if !stem.is_empty() && from.is_file() => format!("{stem} copy.{ext}"),
            _ => format!("{name} copy"),
        };
        let to = actions::unique(from.parent().ok_or("no folder")?, &copy_name);
        let files = actions::copy_recursive(&from, &to).map_err(|e| e.to_string())?;
        let new_rel = to.strip_prefix(&self.assets.root).unwrap_or(&to).to_string_lossy().to_string();
        self.asset_created(vec![to], &new_rel, format!("duplicated {rel} as {new_rel} ({files} file{})", if files == 1 { "" } else { "s" }));
        Ok(())
    }

    /// Copies files from anywhere into a folder of the project (default: the one shown).
    pub(crate) fn asset_import(&mut self, paths: &[PathBuf], folder: Option<&str>) -> Result<(), String> {
        if self.assets.read_only || self.state.read_only() {
            return Err("import: not done, the editor is read-only in this run".into());
        }
        let folder = folder.map(str::to_string).unwrap_or_else(|| self.assets.target_folder());
        let dir = self.assets.abs(&folder);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        if self.assets.import.is_some() {
            return Err("import: another import is still copying (asset.cancel stops it)".into());
        }
        // what goes where is decided here; the copying (files of any size, whole folders) is a worker thread's
        let mut pairs = Vec::new();
        for from in paths {
            let Some(name) = from.file_name().map(|n| n.to_string_lossy().to_string()) else { continue };
            if !from.exists() {
                return Err(format!("import: {} does not exist", from.display()));
            }
            if from.starts_with(&dir) && from.parent() == Some(dir.as_path()) {
                continue; // already here
            }
            let mut to = actions::unique(&dir, &name);
            let mut n = 2;
            while pairs.iter().any(|(_, taken): &(PathBuf, PathBuf)| *taken == to) {
                to = actions::unique(&dir, &format!("{n} {name}"));
                n += 1;
            }
            pairs.push((from.clone(), to));
        }
        if pairs.is_empty() {
            return Err("import: nothing to copy".into());
        }
        let job = ImportJob { folder, started: Instant::now(), cancel: Default::default(), progress: Default::default(), result: std::sync::mpsc::channel().1 };
        let (send, result) = std::sync::mpsc::channel();
        let (cancel, progress) = (job.cancel.clone(), job.progress.clone());
        std::thread::Builder::new()
            .name("asset import".into())
            .spawn(move || {
                let mut made = Vec::new();
                let mut error = None;
                for (index, (from, to)) in pairs.iter().enumerate() {
                    *progress.lock().unwrap() = format!("{} of {}: {}", index + 1, pairs.len(), from.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default());
                    made.push(to.clone());
                    if let Err(e) = copy_cancellable(from, to, &cancel) {
                        error = Some(if cancel.load(std::sync::atomic::Ordering::SeqCst) { "cancelled".to_string() } else { format!("import {}: {e}", from.display()) });
                        break;
                    }
                }
                if error.is_some() {
                    // nothing half-imported stays behind
                    for path in &made {
                        let _ = if path.is_dir() { std::fs::remove_dir_all(path) } else { std::fs::remove_file(path) };
                    }
                }
                let _ = send.send(match error {
                    Some(error) => Err(error),
                    None => Ok(made),
                });
            })
            .map_err(|e| format!("import: no worker thread: {e}"))?;
        self.assets.import = Some(ImportJob { result, ..job });
        Ok(())
    }

    /// Once a frame: the import that finished.
    fn import_tick(&mut self) {
        let Some(job) = &self.assets.import else { return };
        let result = match job.result.try_recv() {
            Ok(result) => result,
            Err(std::sync::mpsc::TryRecvError::Empty) => return,
            Err(std::sync::mpsc::TryRecvError::Disconnected) => Err("import: the worker thread ended without an answer".to_string()),
        };
        let job = self.assets.import.take().unwrap();
        match result {
            Ok(made) => {
                let names: Vec<String> = made.iter().map(|to| to.strip_prefix(&self.assets.root).unwrap_or(to).to_string_lossy().to_string()).collect();
                for rel in &names {
                    self.assets.changed.insert(rel.clone(), (Instant::now(), "added"));
                }
                self.assets.selected = names.clone();
                self.assets.undo.push(Undo::Created(made));
                self.assets.indexer.rescan();
                self.asset_note(format!("imported {} into {} in {:.1} s: {}", names.len(), if job.folder.is_empty() { "the project root" } else { &job.folder }, job.started.elapsed().as_secs_f64(), names.join(", ")));
            }
            Err(why) => self.asset_error(why),
        }
    }

    /// The import being copied, for the status bar: (what, progress, seconds).
    pub(crate) fn import_busy(&self) -> Option<(String, String, f64)> {
        self.assets.import.as_ref().map(|job| ("asset.import".to_string(), job.progress.lock().unwrap().clone(), job.started.elapsed().as_secs_f64()))
    }

    /// Renames or moves a file, a folder, or a material / mesh of the open scene, and rewrites what refers to it.
    /// Returns what it did, in words.
    fn asset_rename(&mut self, from: &str, to: &str, undoable: bool) -> Result<String, String> {
        if from == to {
            return Err("that is its name already".into());
        }
        let open = self.open_scene_rel();
        if let Some((scene, rest)) = from.split_once('#') {
            // a material or a mesh: a name in the scene's table, and in every entity that uses it
            let (table, old_name) = rest.split_once('/').ok_or("not a sub-asset")?;
            let new_name = to.rsplit_once('/').map(|(_, n)| n).unwrap_or(to);
            let (table_key, entity_key) = if table == "material" { ("materials", "material") } else { ("meshes", "mesh") };
            if open.as_deref() != Some(scene) {
                // a scene that is not open: its file is patched on disk (its own text kept: json_keep)
                if self.state.read_only() {
                    return Err("the editor is read-only (--read-only): nothing was renamed".into());
                }
                let path = self.assets.abs(scene);
                let clash = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).is_some_and(|d| d[table_key].as_array().is_some_and(|e| e.iter().any(|e| e.get("name").and_then(Value::as_str) == Some(new_name))));
                if clash {
                    return Err(format!("{scene} already has a {table} named {new_name}"));
                }
                let (old, new) = (old_name.to_string(), new_name.to_string());
                let changed = crate::json_keep::patch_file(&path, &|document: &mut Value| {
                    let mut n = 0;
                    for entry in document.get_mut(table_key).and_then(Value::as_array_mut).into_iter().flatten() {
                        if entry.get("name").and_then(Value::as_str) == Some(old.as_str()) {
                            entry["name"] = json!(new);
                            n += 1;
                        }
                    }
                    if n == 0 {
                        return 0;
                    }
                    for entity in document.get_mut("entities").and_then(Value::as_array_mut).into_iter().flatten() {
                        if entity.get(entity_key).and_then(Value::as_str) == Some(old.as_str()) {
                            entity[entity_key] = json!(new);
                            n += 1;
                        }
                    }
                    n
                })
                .map_err(|e| format!("{scene}: {e}"))?;
                if changed == 0 {
                    return Err(format!("{scene} has no {table} named {old_name}"));
                }
                let new_rel = format!("{scene}#{table}/{new_name}");
                self.assets.selected = vec![new_rel.clone()];
                if undoable {
                    self.assets.undo.push(Undo::Rename { from: new_rel, to: from.to_string() });
                }
                return Ok(format!("renamed {table} {old_name} to {new_name} in {scene} (not open: the file was changed, {} entit{} updated)", changed - 1, if changed == 2 { "y" } else { "ies" }));
            }
            let mut document = self.state.document();
            let entries = document.get_mut(table_key).and_then(Value::as_array_mut).ok_or("the scene has no such table")?;
            if entries.iter().any(|e| e.get("name").and_then(Value::as_str) == Some(new_name)) {
                return Err(format!("the scene already has a {table} named {new_name}"));
            }
            let entry = entries.iter_mut().find(|e| e.get("name").and_then(Value::as_str) == Some(old_name)).ok_or(format!("the scene has no {table} named {old_name}"))?;
            entry["name"] = json!(new_name);
            let mut users = 0;
            for entity in document.get_mut("entities").and_then(Value::as_array_mut).into_iter().flatten() {
                if entity.get(entity_key).and_then(Value::as_str) == Some(old_name) {
                    entity[entity_key] = json!(new_name);
                    users += 1;
                }
            }
            let before = self.state.revisions();
            self.state.replace_document(&format!("Rename {table} {old_name}"), document).map_err(|e| e.to_string())?;
            self.publish_own_changes(before);
            let new_rel = format!("{scene}#{table}/{new_name}");
            self.assets.selected = vec![new_rel.clone()];
            if undoable {
                self.assets.undo.push(Undo::Rename { from: new_rel, to: from.to_string() });
            }
            return Ok(format!("renamed {table} {old_name} to {new_name}: {users} entit{} updated (one undo step in the scene)", if users == 1 { "y" } else { "ies" }));
        }
        let to = actions::clean_rel(to)?;
        actions::valid_name(name_of(&to))?;
        if Some(from) == open.as_deref() {
            return Err("that is the open scene: open another scene before renaming or moving its file".into());
        }
        if to.strip_prefix(from).is_some_and(|rest| rest.starts_with('/')) {
            return Err("a folder cannot move into itself".into());
        }
        let (source, target) = (self.assets.abs(from), self.assets.abs(&to));
        if !source.exists() {
            return Err(format!("{from} does not exist"));
        }
        if target.exists() {
            return Err(format!("{to} already exists"));
        }
        let folder = source.is_dir();
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::rename(&source, &target).map_err(|e| e.to_string())?;
        // the references, at once and on disk in every file that names the path. The open scene goes through the
        // editor's state: its file is patched in its own layout (unsaved edits are not written), the document in
        // memory and the undo history get the same change with no undo step, and the game gets the document.
        let mut changed = actions::rewrite_references(&self.assets.root, &self.assets.index, from, &to, folder, open.as_deref());
        if self.state.has_file() {
            let (old, new) = (from.to_string(), to.clone());
            match self.state.patch_references(&move |doc: &mut Value| actions::rewrite_value(doc, &old, &new, folder)) {
                Ok(0) => {}
                Ok(n) => changed.push((format!("{} (open)", open.clone().unwrap_or_default()), n)),
                Err(why) => self.log("assets", "error", format!("the open scene's references to {from} were not updated: {why}")),
            }
        }
        // what the browser itself remembers under the old path
        let moved = |rel: &str| -> Option<String> {
            if rel == from {
                Some(to.clone())
            } else if rel.strip_prefix(from).is_some_and(|rest| rest.starts_with('/') || rest.starts_with('#')) {
                Some(format!("{to}{}", &rel[from.len()..]))
            } else {
                None
            }
        };
        for list in [&mut self.assets.prefs.favourites, &mut self.assets.prefs.expanded, &mut self.assets.selected] {
            for rel in list.iter_mut() {
                if let Some(new) = moved(rel) {
                    *rel = new;
                }
            }
        }
        if let Some(new) = moved(&self.assets.prefs.folder) {
            self.assets.prefs.folder = new;
        }
        self.assets.selected = vec![to.clone()];
        self.assets.changed.insert(to.clone(), (Instant::now(), "modified"));
        self.assets.touch_prefs();
        self.assets.indexer.rescan();
        if undoable {
            self.assets.undo.push(Undo::Rename { from: to.clone(), to: from.to_string() });
        }
        let verb = if parent_of(from) == parent_of(&to) { "renamed" } else { "moved" };
        let references = if changed.is_empty() { "nothing referred to it".to_string() } else { format!("references updated: {}", changed.iter().map(|(file, n)| format!("{n} in {file}")).collect::<Vec<_>>().join(", ")) };
        Ok(format!("{verb} {from} -> {to}; {references}"))
    }

    fn asset_delete(&mut self, targets: &[String]) -> Result<(), String> {
        let open = self.open_scene_rel();
        let mut trashed = Vec::new();
        let mut said = Vec::new();
        for rel in targets {
            if let Some((scene, rest)) = rel.split_once('#') {
                // an unused material or mesh of the open scene leaves its table (one undo step in the scene)
                let (table, name) = rest.split_once('/').ok_or("not a sub-asset")?;
                if open.as_deref() != Some(scene) {
                    return Err(format!("{scene} is not the open scene: open it to remove its {table}s"));
                }
                let users = self.assets.index.uses(rel);
                if users > 0 {
                    return Err(format!("{table} {name} is used by {users} entit{}: assign something else first", if users == 1 { "y" } else { "ies" }));
                }
                let mut document = self.state.document();
                let key = if table == "material" { "materials" } else { "meshes" };
                if let Some(entries) = document.get_mut(key).and_then(Value::as_array_mut) {
                    entries.retain(|e| e.get("name").and_then(Value::as_str) != Some(name));
                }
                let before = self.state.revisions();
                self.state.replace_document(&format!("Remove {table} {name}"), document).map_err(|e| e.to_string())?;
                self.publish_own_changes(before);
                said.push(format!("removed {table} {name} from the scene (undo in the scene's history)"));
                continue;
            }
            if Some(rel.as_str()) == open.as_deref() {
                return Err("that is the open scene: open another scene before deleting its file".into());
            }
            let path = self.assets.abs(rel);
            let there = actions::trash(&path)?;
            said.push(rel.clone());
            trashed.push((there, path));
        }
        if !trashed.is_empty() {
            self.assets.undo.push(Undo::Trashed(trashed));
        }
        self.assets.selected.clear();
        self.assets.indexer.rescan();
        self.asset_note(format!("moved to the Trash: {} (asset.undo puts it back)", said.join(", ")));
        Ok(())
    }

    fn asset_undo(&mut self) -> Result<(), String> {
        match self.assets.undo.pop().ok_or("no file action to undo")? {
            Undo::Rename { from, to } => {
                let said = self.asset_rename(&from, &to, false)?;
                self.asset_note(format!("undone: {said}"));
            }
            Undo::Created(paths) => {
                let mut names = Vec::new();
                for path in paths.iter().filter(|p| p.exists()) {
                    actions::trash(path)?;
                    names.push(path.file_name().unwrap_or_default().to_string_lossy().to_string());
                }
                self.assets.indexer.rescan();
                self.asset_note(format!("undone: {} moved to the Trash", names.join(", ")));
            }
            Undo::Trashed(items) => {
                let mut names = Vec::new();
                for (there, back) in &items {
                    if back.exists() {
                        return Err(format!("{} exists again: not restored over it", back.display()));
                    }
                    std::fs::rename(there, back).map_err(|e| format!("restore {}: {e}", back.display()))?;
                    let rel = back.strip_prefix(&self.assets.root).unwrap_or(back).to_string_lossy().to_string();
                    self.assets.changed.insert(rel.clone(), (Instant::now(), "added"));
                    names.push(rel);
                }
                self.assets.selected = names.clone();
                self.assets.indexer.rescan();
                self.asset_note(format!("undone: restored from the Trash: {}", names.join(", ")));
            }
        }
        Ok(())
    }

    /// The scene's mesh for a model file or a mesh sub-asset: its name, after making sure the open scene has it.
    fn asset_mesh_name(&mut self, asset: &Asset) -> Result<String, String> {
        if !self.state.has_file() {
            return Err("the project has no scene open".into());
        }
        let entry = match asset.kind {
            Kind::Model => {
                let key = match asset.ext().to_ascii_lowercase().as_str() {
                    "glb" | "gltf" => "gltf",
                    "obj" => "obj",
                    other => return Err(format!("the runtime does not load .{other} models (glb, gltf, obj)")),
                };
                // a mesh made from this file may be there already, under any name
                let document = self.state.document();
                let existing = document.get("meshes").and_then(Value::as_array).into_iter().flatten().find(|m| m.get(key).and_then(Value::as_str) == Some(asset.rel.as_str()) && m.get("node").is_none());
                if let Some(name) = existing.and_then(|m| m.get("name")).and_then(Value::as_str) {
                    return Ok(name.to_string());
                }
                let stem = asset.name.rsplit_once('.').map(|(s, _)| s).unwrap_or(&asset.name);
                let taken = self.state.table_names("meshes");
                let name = if taken.iter().any(|n| n == stem) { (2..).map(|n| format!("{stem}_{n}")).find(|n| !taken.contains(n)).unwrap() } else { stem.to_string() };
                json!({ "name": name, key: asset.rel })
            }
            Kind::Mesh => {
                if self.open_scene_rel().as_deref() == Some(asset.parent.as_str()) {
                    return Ok(asset.name.clone());
                }
                // a mesh of another scene: its definition comes along
                (**asset.info.json.as_ref().ok_or("no definition")?).clone()
            }
            _ => return Err(format!("{} is a {}, not a model or a mesh", asset.rel, asset.kind.word())),
        };
        let name = entry["name"].as_str().unwrap_or("").to_string();
        self.state.ensure_table_entry("meshes", &entry).map_err(|e| e.to_string())?;
        Ok(name)
    }

    /// A new entity with this model or mesh at a position (metres, y up). It becomes the selection.
    pub(crate) fn asset_place(&mut self, rel: &str, position: [f32; 3]) -> Result<(), String> {
        let asset = self.assets.index.get(rel).ok_or(format!("no asset `{rel}`"))?.clone();
        let before = self.state.revisions();
        let mesh = self.asset_mesh_name(&asset)?;
        let stem = asset.name.rsplit_once('.').map(|(s, _)| s).unwrap_or(&asset.name);
        let label = stem.trim_start_matches("SM_").replace('_', " ");
        let id = self.state.entity_create(&json!({ "name": label, "mesh": mesh, "position": position })).map_err(|e| e.to_string())?;
        self.publish_own_changes(before);
        self.asset_note(format!("placed {rel} as entity {id} `{label}` (mesh {mesh}) at {:.2} {:.2} {:.2}", position[0], position[1], position[2]));
        Ok(())
    }

    /// Gives entities a material, a mesh / model, or a component.
    pub(crate) fn asset_assign(&mut self, rel: &str, entities: &[u64]) -> Result<(), String> {
        if entities.is_empty() {
            return Err("no entity is selected: select one, or name its id".into());
        }
        let asset = self.assets.index.get(rel).ok_or(format!("no asset `{rel}`"))?.clone();
        let before = self.state.revisions();
        let said = match asset.kind {
            Kind::Component => {
                if asset.info.title.is_empty() {
                    return Err(format!("{rel} has no component class"));
                }
                self.state.component_add(entities, &asset.info.title, None, None).map_err(|e| e.to_string())?;
                format!("added component {}", asset.info.title)
            }
            Kind::Material => {
                // a material of another scene, or a .material.json file: its definition comes into the open scene
                let mut name = asset.name.clone();
                if asset.sub == false || self.open_scene_rel().as_deref() != Some(asset.parent.as_str()) {
                    let mut entry = (**asset.info.json.as_ref().ok_or("no definition")?).clone();
                    if entry.get("name").and_then(Value::as_str).is_none() {
                        entry["name"] = json!(asset.name.trim_end_matches(".material.json"));
                    }
                    name = entry["name"].as_str().unwrap_or("").to_string();
                    self.state.ensure_table_entry("materials", &entry).map_err(|e| e.to_string())?;
                }
                self.state.set_entity_key(entities, "material", &json!(name)).map_err(|e| e.to_string())?;
                format!("material {name}")
            }
            Kind::Model | Kind::Mesh => {
                let mesh = self.asset_mesh_name(&asset)?;
                self.state.set_entity_key(entities, "mesh", &json!(mesh)).map_err(|e| e.to_string())?;
                format!("mesh {mesh}")
            }
            other => return Err(format!("a {} cannot be assigned to an entity (materials, meshes, models and components can)", other.word())),
        };
        self.publish_own_changes(before);
        self.asset_note(format!("{said} -> entit{} {}", if entities.len() == 1 { "y" } else { "ies" }, entities.iter().map(u64::to_string).collect::<Vec<_>>().join(", ")));
        Ok(())
    }

    /// For the inspector's pickers: what a field of this kind can be set to. `value` is what goes into scene.json;
    /// an option with `entry` needs that entry in the scene's table first (`state.ensure_table_entry`).
    pub(crate) fn asset_options(&self, kind: &str) -> Vec<Value> {
        let index = &self.assets.index;
        let open = self.open_scene_rel().unwrap_or_default();
        let mut out = Vec::new();
        let visible = index.assets.iter().filter(|a| !a.hidden);
        match kind {
            "mesh" | "model" => {
                if kind == "mesh" {
                    for a in visible.clone().filter(|a| a.kind == Kind::Mesh && a.parent == open) {
                        out.push(json!({ "value": a.name, "text": a.name, "detail": if a.info.file.is_empty() { a.info.note.clone() } else { a.info.file.clone() }, "badge": "scene" }));
                    }
                }
                let have: Vec<&str> = index.assets.iter().filter(|a| a.kind == Kind::Mesh && a.parent == open).map(|a| a.info.file.as_str()).collect();
                for a in visible.filter(|a| a.kind == Kind::Model && matches!(a.ext().to_ascii_lowercase().as_str(), "glb" | "gltf" | "obj") && !have.contains(&a.rel.as_str())) {
                    let stem = a.name.rsplit_once('.').map(|(s, _)| s).unwrap_or(&a.name);
                    let key = if a.ext().eq_ignore_ascii_case("obj") { "obj" } else { "gltf" };
                    out.push(json!({ "value": stem, "text": stem, "detail": a.rel, "badge": a.ext(), "entry": { "name": stem, key: a.rel } }));
                }
            }
            "material" => {
                for a in visible.filter(|a| a.kind == Kind::Material) {
                    if a.sub && a.parent == open {
                        out.push(json!({ "value": a.name, "text": a.name, "detail": a.info.file, "badge": "scene" }));
                    } else if let (false, Some(entry)) = (a.sub, &a.info.json) {
                        // a .material.json file: its entry goes into the scene's table when it is picked
                        let name = entry.get("name").and_then(Value::as_str).unwrap_or(a.name.trim_end_matches(".material.json")).to_string();
                        let mut entry = (**entry).clone();
                        entry["name"] = json!(name);
                        out.push(json!({ "value": name, "text": name, "detail": a.rel, "badge": "file", "entry": entry }));
                    }
                }
            }
            "component" => {
                for a in visible.filter(|a| a.kind == Kind::Component && !a.info.title.is_empty()) {
                    out.push(json!({ "value": a.info.title, "text": a.info.title, "detail": a.rel, "badge": a.info.runs.map(Runs::word) }));
                }
            }
            other => {
                let Some(wanted) = Kind::from_word(other) else { return out };
                for a in visible.filter(|a| a.kind == wanted && !a.sub) {
                    out.push(json!({ "value": a.rel, "text": a.name, "detail": a.rel, "badge": a.ext() }));
                }
            }
        }
        out
    }

    /// A click on a row of "Used by": an entity of the open scene becomes the editor's selection; anything else is
    /// shown in the browser (the scene file an entity lives in, the mesh or material, the source file).
    pub(crate) fn asset_user_open(&mut self, user: &index::Ref) {
        let open = self.open_scene_rel().unwrap_or_default();
        match &user.entity {
            Some((id, name)) if !user.scene.is_empty() && user.scene == open => {
                let before = self.state.revisions();
                self.state.select(vec![*id]);
                self.publish_own_changes(before);
                self.asset_note(format!("selected entity {id} `{name}`"));
            }
            Some((_, name)) => {
                self.assets.say(format!("{name} is in {}: open that scene to select it", user.scene), false);
                let scene = user.scene.clone();
                self.asset_select_in_place(&scene);
            }
            None => {
                let from = user.from.clone();
                self.asset_select_in_place(&from);
            }
        }
    }

    // ------------------------------------------------------------------------------------------ dragging assets

    pub(crate) fn asset_drag_begin(&mut self, rel: &str, at: Point<Pixels>) {
        self.assets.drag = Some(Drag { rel: rel.to_string(), start: at, pos: at, active: false });
    }

    pub(crate) fn asset_drag_move(&mut self, at: Point<Pixels>) {
        if let Some(drag) = &mut self.assets.drag {
            drag.pos = at;
            if f32::from(at.x - drag.start.x).abs() + f32::from(at.y - drag.start.y).abs() > 5.0 {
                drag.active = true;
            }
        }
    }

    /// Where a dragged asset would land: the panel under the pointer, what would happen there, and the rectangle to
    /// light up. `None`: nothing happens here.
    pub(crate) fn asset_drop_target(&self, rel: &str, at: Point<Pixels>) -> Option<(String, Bounds<Pixels>)> {
        if rel.starts_with("source:") {
            // an item of a mounted source: imported first, then placed
            let (view, bounds) = self.docks.view_at(at, &self.views)?;
            return (view.plugin == EDITOR && matches!(view.view.as_str(), "scene" | "hierarchy")).then(|| ("Import it and create an entity with it".to_string(), bounds));
        }
        let asset = self.assets.index.get(rel)?;
        let (view, bounds) = self.docks.view_at(at, &self.views)?;
        let placeable = matches!(asset.kind, Kind::Model | Kind::Mesh);
        let assignable = matches!(asset.kind, Kind::Model | Kind::Mesh | Kind::Material | Kind::Component);
        let selection = self.state.selection().len();
        let onto_selection = |what: &str| if selection == 0 { None } else { Some((format!("{what} the selected entit{}", if selection == 1 { "y" } else { "ies" }), bounds)) };
        match (view.plugin.as_str(), view.view.as_str()) {
            (EDITOR, "assets") => {
                // onto a folder: move there
                let folder = self.assets.asset_at(at).filter(|a| a.kind == Kind::Folder && a.rel != rel)?;
                (!asset.sub).then(|| (format!("Move into {}", folder.rel), bounds))
            }
            (EDITOR, "scene") | (EDITOR, "hierarchy") if placeable => Some(("Create an entity with it".to_string(), bounds)),
            // onto the Scene view: the entity under the pointer (the selection when the pointer is over nothing)
            (EDITOR, "scene") if matches!(asset.kind, Kind::Component | Kind::Material) => Some((format!("{} the entity under the pointer", if asset.kind == Kind::Component { "Add to" } else { "Set the material of" }), bounds)),
            (EDITOR, "scene") | (EDITOR, "hierarchy") | (EDITOR, "inspector") if assignable => match asset.kind {
                Kind::Component => onto_selection("Add to"),
                Kind::Material => onto_selection("Set the material of"),
                _ => onto_selection("Set the mesh of"),
            },
            _ => None,
        }
    }

    pub(crate) fn asset_drag_end(&mut self, at: Point<Pixels>) {
        self.asset_drag_move(at);
        let Some(drag) = self.assets.drag.take() else { return };
        if !drag.active {
            return;
        }
        let Some((view, _)) = self.docks.view_at(at, &self.views) else { return };
        if self.assets.read_only {
            self.asset_error(format!("{} was not dropped: the browser is read-only in this run (AGPU_ASSETS_READONLY)", drag.rel));
            return;
        }
        #[cfg(feature = "bus")]
        if drag.rel.starts_with("source:") {
            if self.asset_drop_target(&drag.rel, at).is_some() {
                let position = if view.view == "scene" { self.viewport_ground_point(at) } else { None }.unwrap_or_else(|| self.viewport_spawn_point());
                self.source_import(&drag.rel, Some(position));
            }
            return;
        }
        if self.asset_drop_target(&drag.rel, at).is_none() {
            self.asset_note(format!("{} cannot be dropped on {}", drag.rel, view.view));
            return;
        }
        self.assets.counters.actions += 1;
        let kind = self.assets.index.get(&drag.rel).map(|a| a.kind);
        if view.view == "assets" && self.state.read_only() {
            self.asset_error(format!("{} was not moved: the editor is read-only (--read-only)", drag.rel));
            return;
        }
        let result = match (view.view.as_str(), kind) {
            ("assets", _) => {
                let folder = self.assets.asset_at(at).map(|a| a.rel.clone()).unwrap_or_default();
                let to = format!("{folder}/{}", name_of(&drag.rel));
                self.asset_rename(&drag.rel, &to, true).map(|said| self.asset_note(said))
            }
            ("scene", Some(Kind::Model | Kind::Mesh)) => {
                let position = self.viewport_ground_point(at).unwrap_or_else(|| self.viewport_spawn_point());
                self.asset_place(&drag.rel, position)
            }
            ("hierarchy", Some(Kind::Model | Kind::Mesh)) => {
                let position = self.viewport_spawn_point();
                self.asset_place(&drag.rel, position)
            }
            ("scene", Some(Kind::Component | Kind::Material)) => {
                // the entity under the pointer gets it (and becomes the selection); over nothing: the selection
                let under = self.scene_entity_at(at);
                let targets = match under {
                    Some(id) => {
                        self.state.select(vec![id]);
                        vec![id]
                    }
                    None => self.state.selection(),
                };
                eprintln!("agpu-editor: assets: {} dropped on the Scene view: entity under the pointer {:?}", drag.rel, under);
                if targets.is_empty() { Err(format!("{} was dropped on nothing: drop it on an entity, or select one first", drag.rel)) } else { self.asset_assign(&drag.rel, &targets) }
            }
            _ => {
                let selection = self.state.selection();
                self.asset_assign(&drag.rel, &selection)
            }
        };
        if let Err(why) = result {
            self.asset_error(why);
        }
    }

    // ------------------------------------------------------------------------------------------ keyboard

    fn asset_input_begin(&mut self, kind: InputKind, text: &str) {
        self.assets.focused = true;
        self.assets.menu = None;
        // renaming a file: the cursor waits before the extension
        let cursor = match (&kind, text.rsplit_once('.')) {
            (InputKind::Rename(rel), Some((stem, _))) if !stem.is_empty() && !rel.contains('#') => stem.chars().count(),
            _ => text.chars().count(),
        };
        self.assets.input = Some(Input { kind, cursor, text: text.to_string(), begun: true, had_focus: false });
        self.assets.field_keys.clear();
    }

    /// Once a frame, before the panel is drawn: the open box (search or name line) takes a new input's text and the
    /// keyboard, a script's keys, and its edits come back into `assets.input` (live into the search).
    pub(crate) fn assets_field_sync(&mut self, window: &mut gpui::Window, cx: &mut gpui::Context<Self>) {
        use crate::text_input::{InputEvent, TextInput};
        use gpui::AppContext;
        let make = |placeholder: &str, cx: &mut gpui::Context<Self>| {
            let placeholder = placeholder.to_string();
            cx.new(move |cx| {
                let mut input = TextInput::new(&placeholder, cx);
                input.height = 22.0;
                input
            })
        };
        if self.assets.search_box.is_none() {
            self.assets.search_box = Some(make("Search the project   type:model  ext:png  unused", cx));
        }
        if self.assets.prompt_box.is_none() {
            self.assets.prompt_box = Some(make("", cx));
        }
        // the import dialog: opened here (it needs the app), its answer imported on a later frame
        if matches!(self.assets.import_dialog, Some(None)) {
            let paths = cx.prompt_for_paths(gpui::PathPromptOptions { files: true, directories: true, multiple: true, prompt: Some("Import".into()) });
            let chosen = self.assets.import_chosen.clone();
            self.assets.import_dialog = Some(Some(cx.spawn(async move |_, _| {
                if let Ok(Ok(Some(paths))) = paths.await {
                    *chosen.borrow_mut() = Some(paths);
                }
            })));
        }
        let chosen = self.assets.import_chosen.borrow_mut().take();
        if let Some(paths) = chosen {
            self.assets.import_dialog = None;
            if let Err(why) = self.asset_import(&paths, None) {
                self.asset_error(why);
            }
        }
        let search = self.assets.search_box.clone().unwrap();
        let Some(input) = self.assets.input.as_mut() else {
            // no box open: the search box shows the query
            let query = self.assets.query.clone();
            search.update(cx, |b, _| {
                if b.text() != query {
                    b.set_text(&query);
                }
                b.take_events();
            });
            return;
        };
        let target = if input.kind == InputKind::Search { search } else { self.assets.prompt_box.clone().unwrap() };
        if input.begun {
            input.begun = false;
            let (text, cursor, rename) = (input.text.clone(), input.cursor, matches!(input.kind, InputKind::Rename(_)));
            let fresh = !matches!(input.kind, InputKind::Search);
            target.update(cx, |b, _| {
                if b.text() != text || fresh {
                    b.set_text(&text);
                }
                // a rename selects the name before the extension, a new name all of it (typing replaces it)
                let byte = text.char_indices().nth(cursor).map(|(i, _)| i).unwrap_or(text.len());
                if rename {
                    b.set_selection(0..byte);
                } else if fresh {
                    b.set_selection(0..text.len());
                }
                b.take_events();
            });
            let handle = target.read(cx).focus();
            window.focus(&handle, cx);
        }
        let keys = std::mem::take(&mut self.assets.field_keys);
        let focused = target.read(cx).focus().is_focused(window);
        let events = target.update(cx, |b, _| {
            for (key, typed) in &keys {
                match typed {
                    Some(text) => b.insert(text),
                    None => {
                        b.press(key);
                    }
                }
            }
            b.take_events()
        });
        let Some(input) = self.assets.input.as_mut() else { return };
        let left = input.had_focus && !focused;
        input.had_focus |= focused;
        let mut end = None;
        for event in events {
            match event {
                InputEvent::Change(text) => {
                    if input.kind == InputKind::Search && self.assets.query != text {
                        self.assets.query = text.clone();
                        self.assets.scroll = 0.0;
                    }
                    input.text = text;
                }
                InputEvent::Submit(text) => {
                    input.text = text;
                    end = Some(true);
                }
                InputEvent::Cancel => end = Some(false),
            }
        }
        match end {
            Some(true) => self.asset_input_commit(),
            Some(false) => {
                if matches!(self.assets.input.take(), Some(Input { kind: InputKind::Search, .. })) {
                    self.assets.query.clear();
                }
            }
            // the box lost the keyboard (a click elsewhere): a name is taken as typed, the search stays
            None if left => self.asset_input_commit(),
            None => {}
        }
        if end.is_some() || left {
            // the keyboard goes back to the window (the browser keeps its shortcuts)
            window.focus(&self.focus, cx);
        }
    }

    fn asset_input_commit(&mut self) {
        let Some(input) = self.assets.input.take() else { return };
        let text = input.text.trim().to_string();
        let quoted = |s: &str| format!("\"{s}\"");
        match input.kind {
            InputKind::Search => {
                // the search is live: Enter only leaves the box
                self.assets.query = input.text;
            }
            _ if text.is_empty() => {}
            InputKind::Rename(rel) => self.run_command(&format!("asset.rename {} {}", quoted(&rel), quoted(&text))),
            InputKind::NewFolder => self.run_command(&format!("asset.new-folder {}", quoted(&text))),
            InputKind::NewComponent(runs) => self.run_command(&format!("asset.new-component {} {}", quoted(&text), runs.word().to_lowercase())),
            InputKind::NewScene => self.run_command(&format!("asset.new-scene {}", quoted(&text))),
        }
    }

    /// A key for the browser. True when it took it (the panel had the last click, or a text box of it is open).
    pub(crate) fn assets_key_down(&mut self, key: &Key) -> bool {
        if self.assets.confirm.is_some() {
            match key.key {
                "enter" => self.asset_confirm(true),
                "escape" => self.asset_confirm(false),
                _ => {}
            }
            return true;
        }
        if self.assets.input.is_some() {
            // the open box does the editing (text_input.rs); a real key went to it already, a script's goes there
            // on the next frame (`assets_field_sync`)
            let name = match (key.cmd, key.shift) {
                (true, true) => format!("cmd-shift-{}", key.key),
                (true, false) => format!("cmd-{}", key.key),
                (false, true) if key.typed.is_none() => format!("shift-{}", key.key),
                _ => key.key.to_string(),
            };
            let typed = key.typed.filter(|t| !t.is_empty() && !t.chars().any(char::is_control)).map(str::to_string);
            self.assets.field_keys.push(if typed.is_some() && !key.cmd { (String::new(), typed) } else { (name, None) });
            return true;
        }
        if self.assets.zoom.is_some() && matches!(key.key, "escape" | "space" | "enter") {
            self.assets.zoom = None;
            return true;
        }
        if self.assets.menu.is_some() && key.key == "escape" {
            self.assets.menu = None;
            return true;
        }
        if !self.assets.focused {
            return false;
        }
        let first = self.assets.selected.first().cloned();
        match (key.key, key.cmd) {
            ("f", true) => {
                let query = self.assets.query.clone();
                self.asset_input_begin(InputKind::Search, &query);
            }
            ("z", true) if !key.shift && !self.assets.undo.is_empty() => self.run_command("asset.undo"),
            ("d", true) if first.is_some() => self.run_command("asset.duplicate"),
            ("n", true) if key.shift => self.asset_input_begin(InputKind::NewFolder, "New Folder"),
            ("backspace", true) | ("delete", _) if first.is_some() => self.asset_ask_delete(),
            ("up", true) => self.assets.up(),
            ("[", true) => self.assets.back(),
            ("]", true) => self.assets.forward(),
            ("enter", false) | ("down", true) if first.is_some() => self.run_command("asset.open"),
            ("f2", _) if first.is_some() => {
                let rel = first.unwrap();
                let name = self.assets.index.get(&rel).map(|a| a.name.clone()).unwrap_or_default();
                self.asset_input_begin(InputKind::Rename(rel), &name);
            }
            ("space", false) if first.is_some() => {
                let rel = first.unwrap();
                if self.assets.index.get(&rel).is_some_and(|a| a.kind == Kind::Texture) {
                    self.assets.zoom = Some(rel);
                }
            }
            ("escape", _) => {
                if !self.assets.query.is_empty() {
                    self.assets.query.clear();
                } else {
                    self.assets.selected.clear();
                }
            }
            ("left" | "right" | "up" | "down", false) => {
                let step: isize = match (key.key, self.assets.prefs.list) {
                    ("left", false) => -1,
                    ("right", false) => 1,
                    ("up", true) => -1,
                    ("down", true) => 1,
                    ("up", false) => -(self.assets.grid().0 as isize),
                    ("down", false) => self.assets.grid().0 as isize,
                    _ => 0,
                };
                let rows = &self.assets.rows;
                if rows.is_empty() || step == 0 {
                    return true;
                }
                let index = &self.assets.index;
                let at = first.and_then(|rel| rows.iter().position(|i| index.assets[*i as usize].rel == rel));
                let next = match at {
                    Some(at) => (at as isize + step).clamp(0, rows.len() as isize - 1) as usize,
                    None => 0,
                };
                let rel = index.assets[rows[next] as usize].rel.clone();
                self.assets.selected = vec![rel.clone()];
                self.assets.reveal(&rel);
            }
            _ => return false,
        }
        true
    }

    /// Delete from the panel (menu, keyboard): asks first, saying who uses what is about to go.
    pub(crate) fn asset_ask_delete(&mut self) {
        let targets = self.assets.selected.clone();
        if targets.is_empty() {
            return;
        }
        let index = &self.assets.index;
        let mut lines = Vec::new();
        for rel in targets.iter().take(8) {
            let uses = index.uses(rel);
            lines.push(if uses > 0 { format!("{rel}   (used by {uses})") } else { rel.clone() });
        }
        if targets.len() > 8 {
            lines.push(format!("and {} more", targets.len() - 8));
        }
        let used: u32 = targets.iter().map(|r| index.uses(r)).sum();
        lines.push(if used > 0 { format!("{used} reference{} will point at nothing. The files go to the Trash; asset.undo restores them.", if used == 1 { "" } else { "s" }) } else { "Nothing refers to them. They go to the Trash; asset.undo restores them.".to_string() });
        let command = format!("asset.delete {}", targets.iter().map(|t| format!("\"{t}\"")).collect::<Vec<_>>().join(" "));
        self.assets.confirm = Some(Confirm { title: format!("Move {} to the Trash?", if targets.len() == 1 { name_of(&targets[0]).to_string() } else { format!("{} items", targets.len()) }), lines, yes: "Move to Trash".into(), command });
    }

    pub(crate) fn asset_confirm(&mut self, yes: bool) {
        if let Some(confirm) = self.assets.confirm.take() {
            if yes {
                self.run_command(&confirm.command);
            }
        }
    }

    /// The context menu's entries for an asset (or the folder's background): (label, command or action).
    pub(crate) fn asset_menu_items(&self, rel: Option<&str>) -> Vec<(String, String)> {
        let item = |label: &str, action: &str| (label.to_string(), action.to_string());
        let mut out = Vec::new();
        #[cfg(feature = "bus")]
        if let Some(rel) = rel.filter(|r| r.starts_with("source:")) {
            // an item of a mounted source
            let imported = sources::source_item(rel).and_then(|(_, item)| self.assets.sources.as_ref()?.shown.items.iter().find(|i| i.id == item)?.imported.clone());
            match &imported {
                Some(main) => {
                    out.push(item("Show the imported file", &format!("!source-show {main}")));
                    out.push(item("Import again", &format!("!source-import {rel}")));
                }
                None => out.push(item("Import into the project", &format!("!source-import {rel}"))),
            }
            out.push(item("Import and place in the scene", &format!("!source-place {rel}")));
            return out;
        }
        if let Some(asset) = rel.and_then(|r| self.assets.index.get(r)) {
            let q = format!("\"{}\"", asset.rel);
            out.push(item(
                match asset.kind {
                    Kind::Scene => "Open scene",
                    Kind::Texture => "Preview",
                    Kind::Folder | Kind::Plugin | Kind::Material | Kind::Mesh => "Open",
                    _ => "Open in the system's editor",
                },
                &format!("asset.open {q}"),
            ));
            if matches!(asset.kind, Kind::Scene) {
                out.push(item("Show its materials and meshes", &format!("assets.show {q}")));
            }
            if matches!(asset.kind, Kind::Model | Kind::Mesh) {
                out.push(item("Place in the scene", &format!("asset.place {q}")));
            }
            if matches!(asset.kind, Kind::Model | Kind::Mesh | Kind::Material | Kind::Component) {
                out.push(item(if asset.kind == Kind::Component { "Add to the selected entity" } else { "Assign to the selected entity" }, &format!("asset.assign {q}")));
            }
            out.push(item("-", ""));
            if !asset.sub {
                out.push(item("Reveal in Finder", &format!("asset.reveal {q}")));
                out.push(item("Copy path", &format!("asset.copy-path {q}")));
            }
            out.push(item("Copy relative path", &format!("asset.copy-relative-path {q}")));
            out.push(item("-", ""));
            out.push(item("Rename...", "!rename"));
            if !asset.sub {
                out.push(item("Duplicate", &format!("asset.duplicate {q}")));
            }
            out.push(item(if asset.sub { "Remove from the scene..." } else { "Move to Trash..." }, "!delete"));
            out.push(item("-", ""));
            out.push(item(if self.assets.is_favourite(&asset.rel) { "Unpin from favourites" } else { "Pin to favourites" }, &format!("asset.favourite {q}")));
        } else {
            out.push(item("New folder...", "!new-folder"));
            out.push(item("New GPU component...", "!new-gpu"));
            out.push(item("New CPU component...", "!new-cpu"));
            out.push(item("New Mixed component...", "!new-mixed"));
            out.push(item("New scene...", "!new-scene"));
            out.push(item("-", ""));
            out.push(item("Import files...", "!import"));
            out.push(item("Reveal this folder in Finder", &format!("asset.reveal \"{}\"", self.assets.target_folder())));
            out.push(item("Read the folder again", "assets.rescan"));
            if !self.assets.undo.is_empty() {
                out.push(item("Undo the last file action", "asset.undo"));
            }
        }
        out
    }

    pub(crate) fn asset_menu_run(&mut self, action: &str) {
        let rel = self.assets.menu.take().and_then(|m| m.rel);
        match action {
            "!rename" => {
                if let Some(rel) = rel {
                    let name = self.assets.index.get(&rel).map(|a| a.name.clone()).unwrap_or_default();
                    self.asset_input_begin(InputKind::Rename(rel), &name);
                }
            }
            "!delete" => {
                if let Some(rel) = rel {
                    if !self.assets.selected.contains(&rel) {
                        self.assets.selected = vec![rel];
                    }
                    self.asset_ask_delete();
                }
            }
            "!new-folder" => self.asset_input_begin(InputKind::NewFolder, "New Folder"),
            "!new-gpu" => self.asset_input_begin(InputKind::NewComponent(Runs::Gpu), "NewComponent"),
            "!new-cpu" => self.asset_input_begin(InputKind::NewComponent(Runs::Cpu), "NewComponent"),
            "!new-mixed" => self.asset_input_begin(InputKind::NewComponent(Runs::Mixed), "NewComponent"),
            "!new-scene" => self.asset_input_begin(InputKind::NewScene, "new-scene.json"),
            "!import" => self.run_command("asset.import"),
            #[cfg(feature = "bus")]
            other if other.starts_with("!source-") => {
                let (what, arg) = other.split_once(' ').unwrap_or((other, ""));
                match what {
                    "!source-import" => self.source_import(arg, None),
                    "!source-place" => {
                        let at = self.viewport_spawn_point();
                        self.source_import(arg, Some(at));
                    }
                    "!source-show" => self.asset_select_in_place(arg),
                    _ => {}
                }
            }
            "" => {}
            command => self.run_command(command),
        }
    }

    // ------------------------------------------------------------------------------------------ the test script

    /// `assets:VERB[:ARGS]` of `--script`. Verbs that stand for the pointer or the keyboard go through the same
    /// functions the handlers call; everything else is a command (`command:asset...`).
    pub(crate) fn assets_script(&mut self, verb: &str, rest: &str) -> bool {
        if verb != "assets" {
            return false;
        }
        let (what, arg) = rest.split_once(':').unwrap_or((rest, ""));
        #[cfg(feature = "bus")]
        if self.sources_script(what, arg) {
            return true;
        }
        match what {
            "folder" => self.assets.go(arg),
            "back" => self.assets.back(),
            "forward" => self.assets.forward(),
            "up" => self.assets.up(),
            "click" => {
                // a click on a tile: selects it (and the panel takes the keyboard)
                self.assets.focused = true;
                self.assets.refresh_rows();
                match self.asset_rel(arg) {
                    Some(rel) => {
                        if self.assets.rows.iter().any(|i| self.assets.index.assets[*i as usize].rel == rel) {
                            self.assets.selected = vec![rel.clone()];
                            self.assets.reveal(&rel);
                        } else {
                            self.asset_select_in_place(&rel);
                        }
                    }
                    None => eprintln!("agpu-editor: assets:click: no asset {arg}"),
                }
            }
            "double-click" => {
                self.assets.focused = true;
                match self.asset_rel(arg) {
                    Some(rel) => {
                        self.assets.selected = vec![rel];
                        self.run_command("asset.open");
                    }
                    None => eprintln!("agpu-editor: assets:double-click: no asset {arg}"),
                }
            }
            "focus-search" => {
                let query = self.assets.query.clone();
                self.asset_input_begin(InputKind::Search, &query);
            }
            "type" => {
                for c in arg.chars() {
                    let text = c.to_string();
                    self.assets_key_down(&Key { key: &text, typed: Some(&text), cmd: false, shift: false });
                }
            }
            "key" => {
                // key:NAME, key:cmd+NAME, key:shift+cmd+NAME
                let name = arg.rsplit('+').next().unwrap_or(arg);
                self.assets.focused = true;
                let took = self.assets_key_down(&Key { key: name, typed: None, cmd: arg.contains("cmd+"), shift: arg.contains("shift+") });
                if !took {
                    eprintln!("agpu-editor: assets:key:{arg}: not taken");
                }
            }
            "scroll" => {
                self.assets.scroll += arg.parse::<f32>().unwrap_or(0.0);
                self.assets.clamp_scroll();
            }
            "size" => {
                self.assets.prefs.tile = arg.parse::<f32>().unwrap_or(84.0).clamp(48.0, 220.0);
                self.assets.touch_prefs();
            }
            "expand" => {
                let rel = arg.to_string();
                match self.assets.prefs.expanded.iter().position(|e| *e == rel) {
                    Some(at) => {
                        self.assets.prefs.expanded.remove(at);
                    }
                    None => self.assets.prefs.expanded.push(rel),
                }
            }
            "menu" => {
                self.assets.refresh_rows();
                // a source item (`source:<id>#<item>`) is not in the project's index
                let rel = if arg.starts_with("source:") { Some(arg.to_string()) } else { self.asset_rel(arg) };
                let at = rel.as_deref().and_then(|r| self.assets.point_of(r)).unwrap_or_else(|| {
                    let b = self.assets.content.get();
                    point(b.origin.x + b.size.width * 0.6, b.origin.y + b.size.height * 0.3)
                });
                if let Some(rel) = &rel {
                    self.assets.selected = vec![rel.clone()];
                }
                self.assets.menu = Some(Menu { at, rel });
            }
            "menu-pick" => {
                let rel = self.assets.menu.as_ref().and_then(|m| m.rel.clone());
                match self.asset_menu_items(rel.as_deref()).into_iter().find(|(label, _)| label.to_lowercase().starts_with(&arg.to_lowercase())) {
                    Some((_, action)) => self.asset_menu_run(&action),
                    None => eprintln!("agpu-editor: assets:menu-pick: no entry {arg}"),
                }
            }
            "confirm" => self.asset_confirm(arg != "no"),
            "user" => {
                // user:N: a click on the N-th row of "Used by" of the selected asset
                let users = self.assets.selected.first().map(|rel| self.assets.index.users(rel)).unwrap_or_default();
                match users.get(arg.parse::<usize>().unwrap_or(0)) {
                    Some(user) => self.asset_user_open(&user.clone()),
                    None => eprintln!("agpu-editor: assets:user: the selected asset has no user {arg}"),
                }
            }
            "zoom" => self.assets.zoom = self.asset_rel(arg),
            "turn" => self.assets.turning = arg != "off",
            "drag" => {
                // drag:ASSET:TARGET  (TARGET: a view such as editor/scene, or a folder shown in the browser)
                // (a source item is `source:ID#ITEM`: the target is what follows the last colon)
                let (asset, target) = if arg.starts_with("source:") { arg.rsplit_once(':').unwrap_or((arg, "")) } else { arg.split_once(':').unwrap_or((arg, "")) };
                self.assets.refresh_rows();
                let Some(rel) = asset.starts_with("source:").then(|| asset.to_string()).or_else(|| self.asset_rel(asset)) else {
                    eprintln!("agpu-editor: assets:drag: no asset {asset}");
                    return true;
                };
                let to = match target.split_once('/').filter(|(plugin, _)| *plugin == EDITOR) {
                    Some((plugin, view)) => self.docks.view_bounds(&ViewKey::new(plugin, view), &self.views).map(|b| point(b.origin.x + b.size.width * 0.5, b.origin.y + b.size.height * 0.6)),
                    None => self.asset_rel(target).and_then(|folder| self.assets.point_of(&folder)),
                };
                let Some(to) = to else {
                    eprintln!("agpu-editor: assets:drag: no target {target} on screen");
                    return true;
                };
                let from = self.assets.point_of(&rel).unwrap_or(to);
                self.asset_drag_begin(&rel, from);
                self.asset_drag_move(to);
                if let Some(drag) = &mut self.assets.drag {
                    drag.active = true;
                }
                // held for a moment (a screenshot can show the ghost and the target), then released
                self.assets.scripted_drop = Some((Instant::now() + Duration::from_millis(900), to));
            }
            "report" => self.assets_report(),
            other => eprintln!("agpu-editor: unknown assets script verb {other}"),
        }
        true
    }
}
