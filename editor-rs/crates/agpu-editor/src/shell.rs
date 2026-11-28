//! The editor's window: the game's viewport, the docks, the top bar, the palette, and the frame loop that ties the
//! game, the extensions and the UI together.
use crate::ext::{CommandInfo, ExtEvent, Extensions, Gallery, HostStatus, ViewInfo, ViewKey};
use crate::state::{EditorState, GameEdit};
use crate::ui::WidgetStates;
use crate::{Mode, Options};
use gpui::{
    AnyElement, Bounds, Context, FocusHandle, KeyDownEvent, KeyUpEvent, MouseButton, MouseMoveEvent, NativeView, Pixels, RenderImage, SharedString, Window, canvas,
    deferred, div, img, prelude::*, px, rgb, size,
};
use objc2::encode::{Encode, Encoding};
use objc2::rc::{Allocated, Retained};
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use serde_json::{Value, json};
use std::cell::Cell;
use std::collections::HashMap;
use std::ffi::c_void;
use std::path::PathBuf;
use std::ptr::NonNull;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Instant;

#[link(name = "QuartzCore", kind = "framework")]
unsafe extern "C" {}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct CGSize {
    width: f64,
    height: f64,
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct CGPoint {
    x: f64,
    y: f64,
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct CGRect {
    origin: CGPoint,
    size: CGSize,
}
unsafe impl Encode for CGSize {
    const ENCODING: Encoding = Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]);
}
unsafe impl Encode for CGPoint {
    const ENCODING: Encoding = Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
}
unsafe impl Encode for CGRect {
    const ENCODING: Encoding = Encoding::Struct("CGRect", &[CGPoint::ENCODING, CGSize::ENCODING]);
}

// the palette of the shell
pub const BG: u32 = 0x14161a;
pub const PANEL: u32 = 0x1b1e24;
pub const RAISED: u32 = 0x262b33;
pub const LINE: u32 = 0x2c313a;
pub const TEXT: u32 = 0xe6edf3;
pub const DIM: u32 = 0x8b949e;
pub const ACCENT: u32 = 0x2f6fed;
pub const GOOD: u32 = 0x2da44e;
pub const BAD: u32 = 0xff7b72;
pub const WARN: u32 = 0xd29922;

/// The game's surface in native mode: an NSView that hosts a CAMetalLayer.
struct Surface {
    view: Retained<AnyObject>,
    layer: Retained<AnyObject>,
    element: NativeView,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Side {
    Left,
    Right,
    Bottom,
}

struct Dock {
    tabs: Vec<ViewKey>,
    active: usize,
    /// width (left, right) or height (bottom) in points
    size: f32,
    /// Every view at once, side by side (bottom) or stacked (left, right), instead of one behind tabs.
    tiled: bool,
}

struct LogLine {
    source: String,
    level: String,
    text: String,
}

struct HostRow {
    name: String,
    status: HostStatus,
    runtime: String,
}

#[derive(Default)]
struct Numbers {
    intervals_ms: Vec<f64>,
    step_ms: Vec<f64>,
    readback_ms: Vec<f64>,
    gpu_ms: Vec<f64>,
}

pub struct Shell {
    options: Options,
    name: SharedString,
    // view, game: dropped in this order, each keeps the context alive
    view: agpu::View,
    game: agpu::Game,
    surface: Option<Surface>,
    /// texture mode: the viewport element's bounds as of the last paint, and the frame shown
    viewport: Rc<Cell<Option<Bounds<Pixels>>>>,
    frame: Option<Arc<RenderImage>>,
    pixels: Vec<u8>,
    playing: bool,
    pub focus: FocusHandle,
    started: Instant,
    last_frame: Option<Instant>,
    next_action: usize,
    numbers: Numbers,
    shown: String,
    shown_at: Instant,
    frames_since_shown: u32,
    cpu_start: f64,

    pub state: Arc<EditorState>,
    pub extensions: Box<dyn Extensions>,
    views: Vec<ViewInfo>,
    plugin_commands: Vec<CommandInfo>,
    pub trees: HashMap<ViewKey, Value>,
    docks: HashMap<Side, Dock>,
    dragging: Option<Side>,
    /// Views the user put in another dock than their plugin asked for.
    moved: HashMap<ViewKey, String>,
    console: Vec<LogLine>,
    hosts: Vec<HostRow>,
    pub widgets: WidgetStates,
    palette: Option<String>,
    ui_events: u32,
    reloads: u32,
    /// The recording in progress: when it started and its file.
    recording: Option<(Instant, PathBuf)>,
    /// The file being finished, and the screenshot being written.
    finishing: Option<PathBuf>,
    shot: Option<PathBuf>,
    recorded: u32,
    /// The frame count when the recording started (for the frame rate while recording).
    recording_from: usize,
}

fn cpu_seconds() -> f64 {
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
    let t = |tv: libc::timeval| tv.tv_sec as f64 + tv.tv_usec as f64 / 1e6;
    t(usage.ru_utime) + t(usage.ru_stime)
}

fn percentile(values: &[f64], p: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut v = values.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[((v.len() - 1) as f64 * p).round() as usize]
}

fn mean(values: &[f64]) -> f64 {
    if values.is_empty() { 0.0 } else { values.iter().sum::<f64>() / values.len() as f64 }
}

/// GPUI key name -> JavaScript keyCode (the runtime's convention).
fn js_key(key: &str) -> Option<u32> {
    Some(match key {
        "left" => 37,
        "up" => 38,
        "right" => 39,
        "down" => 40,
        "space" => 32,
        "enter" => 13,
        "escape" => 27,
        "tab" => 9,
        "shift" => 16,
        k if k.len() == 1 => {
            let c = k.chars().next()?.to_ascii_uppercase();
            if c.is_ascii_alphanumeric() { c as u32 } else { return None }
        }
        _ => return None,
    })
}

const EDITOR: &str = "editor";

/// The window's CGWindowID (what the recorder captures), set once the window exists.
pub static WINDOW_NUMBER: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

impl Shell {
    pub fn new(options: Options, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..").canonicalize().expect("the repository");
        let context = agpu::Context::new(&agpu::ContextOptions { headless: options.mode == Mode::Texture, tool_dir: Some(repo.join(".toolchain")), log: true, ..Default::default() })
            .unwrap_or_else(|e| panic!("{e}"));
        let game = agpu::Game::load(&context, &options.project, false).unwrap_or_else(|e| panic!("{e}"));
        // the toolbar carries the editor's name, not the project's
        let name: SharedString = "A&GPU".into();

        let (view, surface) = match options.mode {
            Mode::Native => {
                // SAFETY: plain AppKit / QuartzCore calls on the main thread; the view is new and in no hierarchy.
                let (ns_view, layer) = unsafe {
                    let layer: Retained<AnyObject> = msg_send![class!(CAMetalLayer), layer];
                    let _: () = msg_send![&*layer, setOpaque: true];
                    let ns_view: Allocated<AnyObject> = msg_send![class!(NSView), alloc];
                    let ns_view: Retained<AnyObject> = msg_send![ns_view, init];
                    // a layer-hosting view: the layer is set before wantsLayer, and AppKit sizes it with the view
                    let _: () = msg_send![&*ns_view, setLayer: &*layer];
                    let _: () = msg_send![&*ns_view, setWantsLayer: true];
                    (ns_view, layer)
                };
                let element = unsafe { NativeView::new(NonNull::from(&*ns_view).cast(), window, cx) }.expect("GPUI composites native views on macOS");
                element.set_background(rgb(0x101216), cx);
                // the drawable gets its real size on the first frame, when GPUI has laid the view out
                let mut view = unsafe { agpu::View::for_surface(&context, Retained::as_ptr(&layer) as *mut c_void, 64, 64) }.unwrap_or_else(|e| panic!("{e}"));
                // GPUI's frame callback paces the loop; a present that waits for the display would hold the UI thread
                view.set_vsync(false).unwrap_or_else(|e| eprintln!("agpu-editor: vsync off: {e}"));
                (view, Some(Surface { view: ns_view, layer, element }))
            }
            Mode::Texture => (agpu::View::offscreen(&context, 64, 64).unwrap_or_else(|e| panic!("{e}")), None),
        };

        let state = Arc::new(EditorState::load(&options.project));
        let extensions: Box<dyn Extensions> = if options.gallery { Box::new(Gallery::new()) } else { crate::ext::connect(&options.project, state.clone()).unwrap_or_else(|| Box::new(crate::ext::NoExtensions)) };

        // the editor's own views
        let views = vec![
            ViewInfo { key: ViewKey::new(EDITOR, "hierarchy"), title: "Hierarchy".into(), dock: "left".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "inspector"), title: "Inspector".into(), dock: "right".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "console"), title: "Console".into(), dock: "bottom".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "hosts"), title: "Hosts".into(), dock: "bottom".into(), host: String::new() },
        ];
        let mut docks = HashMap::new();
        docks.insert(Side::Left, Dock { tabs: Vec::new(), active: 0, size: 280.0, tiled: false });
        docks.insert(Side::Right, Dock { tabs: Vec::new(), active: 0, size: 300.0, tiled: false });
        docks.insert(Side::Bottom, Dock { tabs: Vec::new(), active: 0, size: 190.0, tiled: false });

        let mut shell = Shell {
            options,
            name,
            view,
            game,
            surface,
            viewport: Rc::default(),
            frame: None,
            pixels: Vec::new(),
            playing: true,
            focus: cx.focus_handle(),
            started: Instant::now(),
            last_frame: None,
            next_action: 0,
            numbers: Numbers::default(),
            shown: String::new(),
            shown_at: Instant::now(),
            frames_since_shown: 0,
            cpu_start: cpu_seconds(),
            state,
            extensions,
            views: Vec::new(),
            plugin_commands: Vec::new(),
            trees: HashMap::new(),
            docks,
            dragging: None,
            moved: HashMap::new(),
            console: Vec::new(),
            hosts: Vec::new(),
            widgets: WidgetStates::default(),
            palette: None,
            ui_events: 0,
            reloads: 0,
            recording: None,
            finishing: None,
            shot: None,
            recorded: 0,
            recording_from: 0,
        };
        shell.set_views(EDITOR, views);
        shell.log(EDITOR, "info", format!("opened {}", shell.options.project.display()));
        if !crate::recorder::permitted() {
            shell.log(EDITOR, "warn", "no Screen Recording permission: the record and screenshot buttons will not work".into());
        }
        eprintln!("agpu-editor: screen recording permission: {}", crate::recorder::permitted());
        shell
    }

    pub fn log(&mut self, source: &str, level: &str, text: String) {
        for line in text.lines() {
            self.console.push(LogLine { source: source.to_string(), level: level.to_string(), text: line.to_string() });
        }
        let extra = self.console.len().saturating_sub(2000);
        self.console.drain(..extra);
    }

    /// Replaces the views that come from one source (the editor itself, or the plugins) and files them into docks.
    fn set_views(&mut self, source: &str, views: Vec<ViewInfo>) {
        let builtin = source == EDITOR;
        self.views.retain(|v| (v.key.plugin == EDITOR) != builtin);
        self.views.extend(views);
        for view in &mut self.views {
            if let Some(dock) = self.moved.get(&view.key) {
                view.dock = dock.clone();
            }
        }
        for (side, name) in [(Side::Left, "left"), (Side::Right, "right"), (Side::Bottom, "bottom")] {
            let dock = self.docks.get_mut(&side).unwrap();
            let active = dock.tabs.get(dock.active).cloned();
            let wanted: Vec<ViewKey> = self.views.iter().filter(|v| v.dock == name || (side == Side::Left && !["left", "right", "bottom"].contains(&v.dock.as_str()))).map(|v| v.key.clone()).collect();
            // tabs keep their order; new views go to the end
            dock.tabs.retain(|t| wanted.contains(t));
            for key in wanted {
                if !dock.tabs.contains(&key) {
                    dock.tabs.push(key);
                }
            }
            dock.active = active.and_then(|a| dock.tabs.iter().position(|t| *t == a)).unwrap_or(0);
        }
        let open: Vec<ViewKey> = self.views.iter().filter(|v| v.key.plugin != EDITOR).map(|v| v.key.clone()).collect();
        for key in open {
            self.extensions.open_view(&key);
        }
    }

    fn set_playing(&mut self, playing: bool) {
        self.playing = playing;
        self.game.set_paused(!playing);
    }

    /// The commands of the palette: the editor's own, then every plugin's.
    fn commands(&self) -> Vec<CommandInfo> {
        let mut all = vec![
            CommandInfo { id: "editor.play".into(), title: "Editor: Play / Pause".into() },
            CommandInfo { id: "editor.stop".into(), title: "Editor: Stop (start the scene over, paused)".into() },
            CommandInfo { id: "editor.undo".into(), title: "Editor: Undo the last scene edit".into() },
            CommandInfo { id: "editor.record".into(), title: "Editor: Record the window to a video (start / stop)".into() },
            CommandInfo { id: "editor.screenshot".into(), title: "Editor: Screenshot of the window".into() },
        ];
        for host in &self.hosts {
            all.push(CommandInfo { id: format!("editor.restart-host.{}", host.name), title: format!("Editor: Restart the {} host", host.name) });
        }
        all.extend(self.plugin_commands.iter().cloned());
        all
    }

    pub fn run_command(&mut self, id: &str) {
        self.log(EDITOR, "info", format!("command {id}"));
        match id {
            "editor.play" => self.set_playing(!self.playing),
            "editor.stop" => {
                if let Err(e) = self.game.reset() {
                    self.log(EDITOR, "error", e.to_string());
                }
                self.set_playing(false);
            }
            "editor.record" => self.toggle_recording(),
            "editor.screenshot" => {
                let window = WINDOW_NUMBER.load(std::sync::atomic::Ordering::Relaxed);
                let path = crate::recorder::output_path("png");
                if !crate::recorder::permitted() {
                    self.log(EDITOR, "error", "screenshot: this process has no Screen Recording permission (System Settings > Privacy & Security > Screen Recording)".into());
                } else if self.shot.is_none() && crate::recorder::screenshot(window, &path) {
                    self.shot = Some(path);
                }
            }
            "editor.undo" => {
                let before = self.state.revisions();
                if !self.state.undo() {
                    self.log(EDITOR, "warn", "nothing to undo".into());
                }
                self.publish_own_changes(before);
            }
            _ => match id.strip_prefix("editor.restart-host.") {
                Some(host) => self.extensions.restart_host(host),
                None => self.extensions.run_command(id),
            },
        }
    }

    /// The record button: starts a recording of the whole window, or stops the running one and saves it.
    fn toggle_recording(&mut self) {
        use crate::recorder::{self, State};
        match recorder::state() {
            State::Recording => {
                recorder::stop();
                self.finishing = self.recording.take().map(|(_, path)| path);
                // the editor's own frame rate with the capture running, against the frames just before it
                let all = &self.numbers.intervals_ms;
                let from = self.recording_from.min(all.len());
                let (during, before) = (mean(&all[from..]), mean(&all[from.saturating_sub(300)..from]));
                if during > 0.0 && before > 0.0 {
                    let line = format!("editor frame rate while recording: {:.1} fps (p99 interval {:.1} ms); before: {:.1} fps", 1000.0 / during, percentile(&all[from..], 0.99), 1000.0 / before);
                    eprintln!("agpu-editor: {line}");
                    self.log(EDITOR, "info", line);
                }
            }
            State::Idle => {
                if !recorder::permitted() {
                    // never ask: the system's dialog would come to the front
                    self.log(EDITOR, "error", "record: this process has no Screen Recording permission (System Settings > Privacy & Security > Screen Recording)".into());
                    return;
                }
                let path = recorder::output_path("mp4");
                if recorder::start(WINDOW_NUMBER.load(std::sync::atomic::Ordering::Relaxed), &path, 60) {
                    self.log(EDITOR, "info", format!("recording the window to {}", path.display()));
                    self.recording = Some((Instant::now(), path));
                    self.recording_from = self.numbers.intervals_ms.len();
                }
            }
            State::Starting | State::Finishing => {}
        }
    }

    /// What the recorder did since the last frame: a start that failed, a file that is written, a screenshot.
    fn poll_recorder(&mut self) {
        use crate::recorder::{self, State};
        let state = recorder::state();
        if state == State::Idle {
            if let Some(path) = self.finishing.take() {
                let error = recorder::error();
                if error.is_empty() {
                    self.recorded += 1;
                    self.log(EDITOR, "info", format!("saved {} ({} frames, {})", path.display(), recorder::frames(), recorder::info()));
                    eprintln!("agpu-editor: saved {}", path.display());
                } else {
                    self.log(EDITOR, "error", format!("recording {}: {error}", path.display()));
                }
            }
            if let Some((_, path)) = self.recording.take() {
                // it never started, or the capture stopped by itself
                self.log(EDITOR, "error", format!("recording {}: {}", path.display(), recorder::error()));
                eprintln!("agpu-editor: recording failed: {}", recorder::error());
            }
        }
        if let Some(saved) = recorder::screenshot_done() {
            if let Some(path) = self.shot.take() {
                if saved {
                    self.log(EDITOR, "info", format!("saved {}", path.display()));
                    eprintln!("agpu-editor: saved {}", path.display());
                } else {
                    self.log(EDITOR, "error", format!("screenshot {}: {}", path.display(), recorder::error()));
                }
            }
        }
    }

    fn filtered_commands(&self) -> Vec<CommandInfo> {
        let query = self.palette.clone().unwrap_or_default().to_lowercase();
        self.commands().into_iter().filter(|c| query.split_whitespace().all(|word| c.title.to_lowercase().contains(word) || c.id.contains(word))).collect()
    }

    /// What the extensions said since the last frame.
    fn poll_extensions(&mut self) {
        for event in self.extensions.poll() {
            match event {
                ExtEvent::Host { host, status, runtime } => {
                    let line = match &status {
                        HostStatus::Starting => "starting".to_string(),
                        HostStatus::Running => format!("running ({runtime})"),
                        HostStatus::Restarting => "restarting".to_string(),
                        HostStatus::Disabled(why) => format!("disabled: {why}"),
                    };
                    self.log(&host, if matches!(status, HostStatus::Disabled(_)) { "error" } else { "info" }, format!("host {line}"));
                    match self.hosts.iter_mut().find(|h| h.name == host) {
                        Some(row) => {
                            row.status = status;
                            if !runtime.is_empty() {
                                row.runtime = runtime;
                            }
                        }
                        None => self.hosts.push(HostRow { name: host, status, runtime }),
                    }
                }
                ExtEvent::Views(views) => self.set_views("plugins", views),
                ExtEvent::Commands(commands) => self.plugin_commands = commands,
                ExtEvent::Tree { key, tree } => {
                    self.trees.insert(key, tree);
                }
                ExtEvent::Log { source, level, text } => self.log(&source, &level, text),
                ExtEvent::Reload { plugin, ok, ms, error } => {
                    self.reloads += ok as u32;
                    let text = if ok { format!("reloaded in {ms:.0} ms, state kept") } else { format!("reload failed, the old code keeps running: {}", error.unwrap_or_default()) };
                    self.log(&plugin, if ok { "info" } else { "error" }, text);
                }
            }
        }
        for (level, line) in agpu::drain_log() {
            let level = match level {
                agpu::LogLevel::Info => "info",
                agpu::LogLevel::Warn => "warn",
                agpu::LogLevel::Error => "error",
            };
            self.log("engine", level, line);
        }
        // edits made through the services (the inspector, a plugin's scene.set) reach the running game here
        for edit in self.state.take_game_edits() {
            let result = match &edit {
                GameEdit::Field { entity, component, field, json } => self.game.set_component_property(*entity, component, field, json),
                GameEdit::Position { entity, position } => self.game.set_entity_position(*entity, *position),
            };
            if let Err(e) = result {
                self.log("engine", "warn", format!("{edit:?}: {}", e.message));
            }
        }
        for command in self.state.take_commands() {
            self.run_command(&command);
        }
    }

    /// After the editor itself changed the scene or the selection (its panels, undo): the plugins that subscribed
    /// hear of it. What a plugin changes through the bus, the bus announces.
    fn publish_own_changes(&mut self, before: (u64, u64)) {
        let now = self.state.revisions();
        if now.0 != before.0 {
            self.extensions.publish("scene.changed", json!({}));
        }
        if now.1 != before.1 {
            self.extensions.publish("selection.changed", json!({ "entities": self.state.selection() }));
        }
    }

    /// An event from a widget of a view: the editor's own views handle it here, a plugin's goes over the bus.
    pub fn ui_event(&mut self, key: &ViewKey, id: &str, kind: &str, value: Value) {
        self.ui_events += 1;
        if key.plugin != EDITOR {
            self.extensions.ui_event(key, id, kind, value);
            return;
        }
        let before = self.state.revisions();
        self.editor_view_event(key, id, kind, value);
        self.publish_own_changes(before);
    }

    fn editor_view_event(&mut self, key: &ViewKey, id: &str, kind: &str, value: Value) {
        match (key.view.as_str(), id) {
            ("hierarchy", "entities") => {
                let ids: Vec<u64> = self.state.entities()["entities"].as_array().map(|a| a.iter().filter_map(|e| e["id"].as_u64()).collect()).unwrap_or_default();
                if let Some(id) = value.as_u64().and_then(|i| ids.get(i as usize)) {
                    self.state.select(vec![*id]);
                }
            }
            ("inspector", id) => {
                let Some(entity) = self.state.selection().first().copied() else { return };
                let params = if id == "name" {
                    if kind != "submit" {
                        return;
                    }
                    json!({ "entity": entity, "name": value })
                } else if let Some(axis) = id.strip_prefix("position.").and_then(|a| a.parse::<usize>().ok()) {
                    let mut position = self.state.entity(entity).map(|e| e["position"].clone()).unwrap_or(json!([0, 0, 0]));
                    position[axis] = value;
                    json!({ "entity": entity, "position": position })
                } else if let Some((component, field)) = id.strip_prefix("c.").and_then(|rest| rest.split_once('.')) {
                    // "c.Spinner.Speed", or "c.Spinner.Axis.1" for one number of an array
                    match field.rsplit_once('.').and_then(|(f, i)| i.parse::<usize>().ok().map(|i| (f, i))) {
                        Some((field, index)) => {
                            let mut array = self.state.entity(entity).map(|e| e["components"][component][field].clone()).unwrap_or(Value::Null);
                            array[index] = value;
                            json!({ "entity": entity, "component": component, "field": field, "value": array })
                        }
                        None => json!({ "entity": entity, "component": component, "field": field, "value": value }),
                    }
                } else {
                    return;
                };
                if let Err(why) = self.state.set(&params) {
                    self.log(EDITOR, "error", format!("inspector: {why}"));
                }
            }
            ("hosts", id) => {
                if let Some(host) = id.strip_prefix("restart.") {
                    self.extensions.restart_host(host);
                }
            }
            _ => {}
        }
    }

    /// The tree of one of the editor's own views, built from the same services plugins use.
    fn builtin_tree(&self, view: &str) -> Value {
        match view {
            "hierarchy" => {
                let entities = self.state.entities();
                let list = entities["entities"].as_array().cloned().unwrap_or_default();
                let selected = self.state.selection().first().and_then(|id| list.iter().position(|e| e["id"].as_u64() == Some(*id)));
                let items: Vec<String> = list.iter().map(|e| e["name"].as_str().unwrap_or("").to_string()).collect();
                json!({ "t": "column", "children": [
                    { "t": "text", "text": format!("{} entities", items.len()), "style": "dim" },
                    { "t": "list", "id": "entities", "items": items, "selected": selected }
                ] })
            }
            "inspector" => {
                let Some(entity) = self.state.selection().first().and_then(|id| self.state.entity(*id)) else {
                    return json!({ "t": "text", "text": "Nothing selected. Pick an entity in the Hierarchy.", "style": "dim" });
                };
                let mut rows = vec![
                    json!({ "t": "text", "text": format!("Entity {}", entity["id"]), "style": "dim" }),
                    json!({ "t": "field", "id": "name", "label": "Name", "value": entity["name"] }),
                    json!({ "t": "text", "text": "Position", "style": "title" }),
                ];
                for (axis, label) in ["X", "Y", "Z"].iter().enumerate() {
                    rows.push(json!({ "t": "number", "id": format!("position.{axis}"), "label": label, "value": entity["position"][axis], "step": 0.25 }));
                }
                for (component, fields) in entity["components"].as_object().into_iter().flatten() {
                    rows.push(json!({ "t": "separator" }));
                    rows.push(json!({ "t": "text", "text": component, "style": "title" }));
                    for (field, value) in fields.as_object().into_iter().flatten() {
                        let id = format!("c.{component}.{field}");
                        match value {
                            Value::Bool(_) => rows.push(json!({ "t": "toggle", "id": id, "text": field, "value": value })),
                            Value::Number(n) => rows.push(json!({ "t": "number", "id": id, "label": field, "value": value, "step": if n.as_f64().unwrap_or(0.0).abs() >= 10.0 { 5.0 } else { 0.1 } })),
                            Value::String(_) => rows.push(json!({ "t": "field", "id": id, "label": field, "value": value })),
                            Value::Array(items) if items.iter().all(Value::is_number) => {
                                rows.push(json!({ "t": "text", "text": field, "style": "dim" }));
                                for (i, item) in items.iter().enumerate() {
                                    rows.push(json!({ "t": "number", "id": format!("{id}.{i}"), "label": format!("[{i}]"), "value": item, "step": 0.1 }));
                                }
                            }
                            other => rows.push(json!({ "t": "text", "text": format!("{field}: {other}"), "style": "mono" })),
                        }
                    }
                }
                json!({ "t": "column", "gap": 4, "children": rows })
            }
            "hosts" => {
                let mut rows = Vec::new();
                for host in &self.hosts {
                    let status = match &host.status {
                        HostStatus::Starting => "starting".to_string(),
                        HostStatus::Running => "running".to_string(),
                        HostStatus::Restarting => "restarting".to_string(),
                        HostStatus::Disabled(why) => format!("disabled ({why})"),
                    };
                    // the first line beside the name; the rest (a build error, an install hint) under it
                    let (first, rest) = status.split_once('\n').unwrap_or((&status, ""));
                    rows.push(json!({ "t": "row", "children": [
                        { "t": "button", "id": format!("restart.{}", host.name), "text": "Restart" },
                        { "t": "text", "text": host.name, "style": "title" },
                        { "t": "text", "text": first },
                        { "t": "text", "text": host.runtime, "style": "dim" }
                    ] }));
                    for line in rest.lines().filter(|l| !l.trim().is_empty()).take(8) {
                        rows.push(json!({ "t": "text", "text": line, "style": "mono" }));
                    }
                }
                if rows.is_empty() {
                    rows.push(json!({ "t": "text", "text": "No extension hosts.", "style": "dim" }));
                }
                json!({ "t": "column", "gap": 4, "children": rows })
            }
            _ => json!({ "t": "text", "text": "?" }),
        }
    }

    /// The viewport's size in the pixels the game renders: from the native view's bounds, or the element's.
    fn target_size(&self, window: &Window) -> Option<(u32, u32, f32)> {
        let scale = if self.options.points { 1.0 } else { window.scale_factor() };
        let (w, h) = match &self.surface {
            Some(surface) => {
                let bounds: CGRect = unsafe { msg_send![&*surface.view, bounds] };
                (bounds.size.width as f32, bounds.size.height as f32)
            }
            None => {
                let bounds = self.viewport.get()?;
                (f32::from(bounds.size.width), f32::from(bounds.size.height))
            }
        };
        let (w, h) = ((w * scale).round() as u32, (h * scale).round() as u32);
        (w >= 8 && h >= 8).then_some((w, h, scale))
    }

    /// One frame of the game: resize when the viewport changed, advance, render (and read back, in texture mode).
    fn step(&mut self, window: &mut Window) {
        let now = Instant::now();
        let dt = self.last_frame.map_or(1.0 / 60.0, |last| (now - last).as_secs_f64());
        if let Some(last) = self.last_frame {
            self.numbers.intervals_ms.push((now - last).as_secs_f64() * 1000.0);
        }
        self.last_frame = Some(now);

        let Some((w, h, scale)) = self.target_size(window) else { return };
        if self.view.size() != (w, h) {
            if let Some(surface) = &self.surface {
                unsafe {
                    let _: () = msg_send![&*surface.layer, setContentsScale: scale as f64];
                    let _: () = msg_send![&*surface.layer, setDrawableSize: CGSize { width: w as f64, height: h as f64 }];
                }
            }
            if let Err(e) = self.view.resize(w, h) {
                eprintln!("agpu-editor: resize: {e}");
                return;
            }
        }

        let start = Instant::now();
        let result = self.game.update(dt.min(0.25)).and_then(|_| self.game.render(&mut self.view));
        if let Err(e) = result {
            eprintln!("agpu-editor: {e}");
            return;
        }
        self.numbers.step_ms.push(start.elapsed().as_secs_f64() * 1000.0);

        if self.surface.is_none() {
            // the fallback path: a blocking readback into CPU memory, then an upload into GPUI's atlas at paint
            let start = Instant::now();
            self.pixels.resize(w as usize * h as usize * 4, 0);
            if self.view.read_pixels(&mut self.pixels).is_ok() {
                let mut bgra = self.pixels.clone();
                for p in bgra.chunks_exact_mut(4) {
                    p.swap(0, 2); // GPUI's images are BGRA
                }
                if let Some(buffer) = image::RgbaImage::from_raw(w, h, bgra) {
                    let frame = Arc::new(RenderImage::new(smallvec::smallvec![image::Frame::new(buffer)]));
                    if let Some(old) = self.frame.replace(frame) {
                        let _ = window.drop_image(old); // or every frame stays in the atlas
                    }
                }
            }
            self.numbers.readback_ms.push(start.elapsed().as_secs_f64() * 1000.0);
        }
        let stats = self.game.stats();
        if stats.gpu_ms > 0.0 {
            self.numbers.gpu_ms.push(stats.gpu_ms);
        }

        self.frames_since_shown += 1;
        let since = self.shown_at.elapsed().as_secs_f64();
        if since >= 0.5 {
            let recent = &self.numbers.step_ms[self.numbers.step_ms.len().saturating_sub(self.frames_since_shown as usize)..];
            self.shown = format!("{:.0} fps   game {:.2} ms   frame {}   {}x{}", self.frames_since_shown as f64 / since, mean(recent), stats.frame, w, h);
            self.shown_at = Instant::now();
            self.frames_since_shown = 0;
        }
    }

    fn run_script(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let t = self.started.elapsed().as_secs_f64();
        while self.next_action < self.options.script.len() && self.options.script[self.next_action].0 <= t {
            let action = self.options.script[self.next_action].1.clone();
            self.next_action += 1;
            eprintln!("agpu-editor: {t:.2} s: {action}");
            let (verb, rest) = action.split_once(':').unwrap_or((&action, ""));
            let view_key = |text: &str| text.split_once('/').map(|(p, v)| ViewKey::new(p, v));
            match verb {
                "pause" => self.set_playing(false),
                "play" => self.set_playing(true),
                "stop" => self.run_command("editor.stop"),
                "command" => self.run_command(rest),
                "palette" => self.palette = if self.palette.is_some() { None } else { Some(String::new()) },
                "palette-type" => self.palette = Some(rest.to_string()),
                "palette-run" => {
                    if let Some(command) = self.filtered_commands().first().cloned() {
                        self.palette = None;
                        self.run_command(&command.id);
                    }
                }
                "ui" => {
                    // ui:PLUGIN/VIEW/ID:KIND[:VALUE]
                    let mut parts = rest.splitn(3, ':');
                    let (target, kind, value) = (parts.next().unwrap_or(""), parts.next().unwrap_or("click"), parts.next());
                    let mut path = target.splitn(3, '/');
                    if let (Some(plugin), Some(view), Some(id)) = (path.next(), path.next(), path.next()) {
                        let value = value.map(|v| serde_json::from_str(v).unwrap_or(Value::String(v.to_string()))).unwrap_or(Value::Null);
                        self.ui_event(&ViewKey::new(plugin, view), id, kind, value);
                    }
                }
                "type" => {
                    // type:PLUGIN/VIEW/ID:TEXT: the keys go through the field's own editing code
                    let (target, text) = rest.split_once(':').unwrap_or((rest, ""));
                    let mut path = target.splitn(3, '/');
                    if let (Some(plugin), Some(view), Some(id)) = (path.next(), path.next(), path.next()) {
                        let key = ViewKey::new(plugin, view);
                        for c in text.chars() {
                            self.field_key(&key, id, "", Some(&c.to_string()));
                        }
                    }
                }
                "tab" => {
                    if let Some(key) = view_key(rest) {
                        for dock in self.docks.values_mut() {
                            if let Some(index) = dock.tabs.iter().position(|t| *t == key) {
                                dock.active = index;
                            }
                        }
                    }
                }
                "dock" => {
                    if let Some((side, pixels)) = rest.split_once(':') {
                        let side = match side {
                            "left" => Side::Left,
                            "right" => Side::Right,
                            _ => Side::Bottom,
                        };
                        self.docks.get_mut(&side).unwrap().size = pixels.parse().unwrap_or(240.0);
                    }
                }
                "move" => {
                    if let Some((target, dock)) = rest.rsplit_once(':') {
                        if let (Some(key), true) = (view_key(target), ["left", "right", "bottom"].contains(&dock)) {
                            self.moved.insert(key, dock.to_string());
                            let plugins: Vec<ViewInfo> = self.views.iter().filter(|v| v.key.plugin != EDITOR).cloned().collect();
                            self.set_views("plugins", plugins);
                        }
                    }
                }
                "tile" => {
                    let side = match rest {
                        "left" => Side::Left,
                        "right" => Side::Right,
                        _ => Side::Bottom,
                    };
                    let dock = self.docks.get_mut(&side).unwrap();
                    dock.tiled = !dock.tiled;
                }
                "select" => {
                    let before = self.state.revisions();
                    self.state.select(rest.parse().map(|id| vec![id]).unwrap_or_default());
                    self.publish_own_changes(before);
                }
                "kill" => self.extensions.kill_host(rest),
                "restart" => self.extensions.restart_host(rest),
                "resize" => {
                    let (w, h) = crate::parse_size(rest);
                    if self.options.background {
                        // a background window shows only as a sliver at the screen's right edge, and macOS stops
                        // drawing a window that is fully covered: keep its right edge where it is
                        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
                        if let Ok(RawWindowHandle::AppKit(handle)) = HasWindowHandle::window_handle(window).map(|h| h.as_raw()) {
                            // SAFETY: the window's live NSView, on the main thread
                            unsafe {
                                let ns_window: *mut AnyObject = msg_send![handle.ns_view.as_ptr() as *mut AnyObject, window];
                                let frame: CGRect = msg_send![ns_window, frame];
                                let _: () = msg_send![ns_window, setFrameOrigin: CGPoint { x: frame.origin.x + frame.size.width - w as f64, y: frame.origin.y }];
                            }
                        }
                    }
                    window.resize(size(px(w), px(h)));
                }
                "quit" => {
                    self.report();
                    cx.quit();
                }
                other => eprintln!("agpu-editor: unknown script action {other}"),
            }
        }
    }

    fn report(&self) {
        let n = &self.numbers;
        let wall = self.started.elapsed().as_secs_f64();
        // the first frames include the first resize and pipeline warm-up: leave them out of the frame numbers
        let skip = |v: &[f64]| v[v.len().min(30)..].to_vec();
        let (intervals, steps, readbacks) = (skip(&n.intervals_ms), skip(&n.step_ms), skip(&n.readback_ms));
        println!(
            "AGPU_RESULT {{\"mode\":\"{:?}\",\"seconds\":{:.2},\"frames\":{},\"fps\":{:.1},\"interval_ms\":{{\"mean\":{:.2},\"p50\":{:.2},\"p99\":{:.2},\"max\":{:.2}}},\"game_step_ms\":{{\"mean\":{:.2},\"p99\":{:.2}}},\"readback_ms\":{{\"mean\":{:.2},\"p99\":{:.2}}},\"gpu_ms\":{:.2},\"cpu_percent\":{:.0},\"view\":[{},{}],\"views\":{},\"hosts\":{},\"ui_events\":{},\"plugin_reloads\":{},\"console_lines\":{},\"recordings\":{}}}",
            self.options.mode,
            wall,
            n.step_ms.len(),
            if intervals.is_empty() { 0.0 } else { 1000.0 / mean(&intervals) },
            mean(&intervals),
            percentile(&intervals, 0.5),
            percentile(&intervals, 0.99),
            percentile(&intervals, 1.0),
            mean(&steps),
            percentile(&steps, 0.99),
            mean(&readbacks),
            percentile(&readbacks, 0.99),
            mean(&n.gpu_ms),
            (cpu_seconds() - self.cpu_start) / wall * 100.0,
            self.view.size().0,
            self.view.size().1,
            self.views.len(),
            self.hosts.len(),
            self.ui_events,
            self.reloads,
            self.console.len(),
            self.recorded,
        );
    }

    // ------------------------------------------------------------------ drawing

    fn render_console(&self) -> AnyElement {
        // the newest lines, anchored to the bottom (scrolling back through the rest is not built yet)
        let lines = self.console.iter().rev().take(60).collect::<Vec<_>>();
        div()
            .id("console")
            .size_full()
            .overflow_hidden()
            .p_2()
            .flex()
            .flex_col()
            .justify_end()
            .text_xs()
            .font_family("Menlo")
            .children(lines.into_iter().rev().map(|line| {
                let color = match line.level.as_str() {
                    "error" => BAD,
                    "warn" => WARN,
                    _ => TEXT,
                };
                div().flex().flex_row().gap_2().child(div().flex_none().w(px(110.)).text_color(rgb(DIM)).child(SharedString::from(line.source.clone()))).child(div().text_color(rgb(color)).child(SharedString::from(line.text.clone())))
            }))
            .into_any_element()
    }

    fn render_dock(&mut self, side: Side, window: &mut Window, cx: &mut Context<Self>) -> gpui::Div {
        let dock = &self.docks[&side];
        let (tabs, active, dock_size) = (dock.tabs.clone(), dock.active.min(dock.tabs.len().saturating_sub(1)), dock.size);
        let titles: HashMap<ViewKey, String> = self.views.iter().map(|v| (v.key.clone(), v.title.clone())).collect();
        let tiled = self.docks[&side].tiled && tabs.len() > 1;
        // more tabs than fit in one row go on to the next
        let mut strip = div().flex_none().min_h(px(28.)).flex().flex_row().flex_wrap().items_center().bg(rgb(PANEL)).border_b_1().border_color(rgb(LINE));
        for (index, key) in tabs.iter().enumerate() {
            let title = titles.get(key).cloned().unwrap_or_else(|| key.view.clone());
            strip = strip.child(
                div()
                    .id(SharedString::from(format!("tab-{}-{}", key.plugin, key.view)))
                    .flex_none()
                    .h(px(28.))
                    .px_3()
                    .flex()
                    .items_center()
                    .text_xs()
                    .cursor_pointer()
                    .when(index == active, |d| d.bg(rgb(BG)).border_b_2().border_color(rgb(ACCENT)))
                    .when(index != active, |d| d.text_color(rgb(DIM)))
                    .child(SharedString::from(title))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.docks.get_mut(&side).unwrap().active = index;
                        cx.notify();
                    })),
            );
        }
        let one = |shell: &mut Shell, key: Option<&ViewKey>, window: &mut Window, cx: &mut Context<Self>| -> AnyElement {
            match key {
                None => div().p_3().text_color(rgb(DIM)).text_sm().child("(empty)").into_any_element(),
                Some(key) if key.plugin == EDITOR && key.view == "console" => shell.render_console(),
                Some(key) => {
                    let tree = if key.plugin == EDITOR { Some(shell.builtin_tree(&key.view)) } else { shell.trees.get(key).cloned() };
                    let content = match tree {
                        Some(tree) => shell.render_tree(key, &tree, window, cx),
                        None => div().text_color(rgb(DIM)).child("waiting for the plugin...").into_any_element(),
                    };
                    // a view whose host is down shows its last tree, marked: nothing answers its buttons
                    let host = shell.views.iter().find(|v| v.key == *key).map(|v| v.host.clone()).unwrap_or_default();
                    let down = shell.hosts.iter().find(|h| h.name == host).and_then(|h| match &h.status {
                        HostStatus::Disabled(why) => Some(format!("The {host} host is not running: {} (Restart it in Hosts.)", why.lines().next().unwrap_or(""))),
                        HostStatus::Restarting | HostStatus::Starting => Some(format!("The {host} host is starting...")),
                        HostStatus::Running => None,
                    });
                    let content = match down {
                        Some(message) => div().flex().flex_col().gap_2().child(div().p_2().rounded_sm().bg(rgb(0x3d1f1f)).text_color(rgb(BAD)).child(SharedString::from(message))).child(div().opacity(0.45).child(content)).into_any_element(),
                        None => content,
                    };
                    div().id(SharedString::from(format!("body-{}-{}", key.plugin, key.view))).size_full().overflow_y_scroll().p_3().text_sm().child(content).into_any_element()
                }
            }
        };
        let body: AnyElement = if tiled {
            // every view of the dock at once, each under its title
            let mut all = div().size_full().flex().when(side == Side::Bottom, |d| d.flex_row()).when(side != Side::Bottom, |d| d.flex_col());
            for key in &tabs {
                let title = titles.get(key).cloned().unwrap_or_else(|| key.view.clone());
                let content = one(self, Some(key), window, cx);
                all = all.child(
                    div().flex_1().min_w_0().min_h_0().flex().flex_col().border_r_1().border_color(rgb(LINE)).child(div().flex_none().px_3().py_1().text_xs().text_color(rgb(DIM)).bg(rgb(PANEL)).child(SharedString::from(title))).child(div().flex_1().min_h_0().child(content)),
                );
            }
            all.into_any_element()
        } else {
            one(self, tabs.get(active), window, cx)
        };
        let panel = div().flex().flex_col().bg(rgb(BG)).overflow_hidden().when(!tiled, |d| d.child(strip)).child(div().flex_1().min_h_0().child(body));
        match side {
            Side::Left | Side::Right => panel.flex_none().w(px(dock_size)).h_full(),
            Side::Bottom => panel.flex_none().h(px(dock_size)).w_full(),
        }
    }

    fn splitter(&self, side: Side, cx: &mut Context<Self>) -> gpui::Stateful<gpui::Div> {
        let bar = div().id(SharedString::from(format!("split-{side:?}"))).flex_none().bg(rgb(LINE)).on_mouse_down(
            MouseButton::Left,
            cx.listener(move |this, _, _, cx| {
                this.dragging = Some(side);
                cx.notify();
            }),
        );
        match side {
            Side::Left | Side::Right => bar.w(px(4.)).h_full().cursor_col_resize(),
            Side::Bottom => bar.h(px(4.)).w_full().cursor_row_resize(),
        }
    }

    fn render_palette(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let query = self.palette.clone().unwrap_or_default();
        let commands = self.filtered_commands();
        let mut list = div().flex().flex_col().max_h(px(320.)).overflow_hidden();
        for (index, command) in commands.iter().take(12).enumerate() {
            let id = command.id.clone();
            list = list.child(
                div()
                    .id(SharedString::from(format!("palette-{}", command.id)))
                    .px_3()
                    .py_1()
                    .flex()
                    .flex_row()
                    .justify_between()
                    .cursor_pointer()
                    .when(index == 0, |d| d.bg(rgb(ACCENT)))
                    .hover(|d| d.bg(rgb(RAISED)))
                    .child(SharedString::from(command.title.clone()))
                    .child(div().text_xs().text_color(rgb(DIM)).child(SharedString::from(command.id.clone())))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.palette = None;
                        this.run_command(&id);
                        cx.notify();
                    })),
            );
        }
        deferred(
            div().absolute().top(px(70.)).left_0().w_full().flex().justify_center().child(
                div()
                    .occlude()
                    .w(px(560.))
                    .flex()
                    .flex_col()
                    .rounded_lg()
                    .shadow_xl()
                    .bg(rgb(PANEL))
                    .border_1()
                    .border_color(rgb(LINE))
                    .text_sm()
                    .child(div().px_3().py_2().border_b_1().border_color(rgb(LINE)).child(SharedString::from(if query.is_empty() { "> type a command".to_string() } else { format!("> {query}") })))
                    .child(list)
                    .child(div().px_3().py_1().text_xs().text_color(rgb(DIM)).child(SharedString::from(format!("{} commands   Enter runs the first   Esc closes", commands.len())))),
            ),
        )
        .with_priority(2)
        .into_any_element()
    }
}

impl Render for Shell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // one frame: the test script, what the extensions said, the game, then the window's elements
        self.run_script(window, cx);
        self.poll_extensions();
        self.poll_recorder();
        self.step(window);
        window.request_animation_frame();

        let viewport = match &self.surface {
            Some(surface) => div().flex_1().min_w_0().h_full().child(surface.element.clone()),
            None => {
                let bounds = self.viewport.clone();
                let mut area = div().flex_1().min_w_0().h_full().relative().bg(rgb(0x101216));
                // the element's bounds, for the next frame's render size
                area = area.child(canvas(move |b, _, _| bounds.set(Some(b)), |_, _, _, _| {}).absolute().size_full());
                if let Some(frame) = &self.frame {
                    area = area.child(img(frame.clone()).absolute().size_full());
                }
                area
            }
        };

        let button = |id: &'static str, label: &'static str, color: u32| div().id(id).px_3().py_1().rounded_md().bg(rgb(color)).cursor_pointer().text_sm().child(label);
        let top = div()
            .flex_none()
            .h(px(40.))
            .px_3()
            .flex()
            .items_center()
            .gap_2()
            .bg(rgb(0x1f2329))
            .border_b_1()
            .border_color(rgb(LINE))
            .child(div().font_weight(gpui::FontWeight::BOLD).mr_2().child(self.name.clone()))
            .child(button("play", if self.playing { "Pause" } else { "Play" }, if self.playing { ACCENT } else { GOOD }).on_click(cx.listener(|this, _, _, cx| {
                this.run_command("editor.play");
                cx.notify();
            })))
            .child(button("stop", "Stop", RAISED).on_click(cx.listener(|this, _, _, cx| {
                this.run_command("editor.stop");
                cx.notify();
            })))
            .child({
                // record: a red dot; while recording, a stop square and the elapsed time
                let elapsed = self.recording.as_ref().map(|(since, _)| since.elapsed().as_secs());
                let busy = self.finishing.is_some();
                let mut record = div().id("record").h(px(28.)).px_2().flex().items_center().gap_2().rounded_md().bg(rgb(RAISED)).cursor_pointer().text_sm();
                record = match elapsed {
                    Some(seconds) => record.child(div().size(px(12.)).rounded_sm().bg(rgb(BAD))).child(SharedString::from(format!("{:02}:{:02}", seconds / 60, seconds % 60))),
                    None => record.child(div().size(px(14.)).rounded_full().bg(rgb(if busy { DIM } else { 0xe5484d }))),
                };
                record.on_click(cx.listener(|this, _, _, cx| {
                    this.run_command("editor.record");
                    cx.notify();
                }))
            })
            .child(
                // screenshot: a camera drawn from boxes (body, viewfinder bump, lens)
                div()
                    .id("screenshot")
                    .h(px(28.))
                    .px_2()
                    .flex()
                    .items_center()
                    .rounded_md()
                    .bg(rgb(RAISED))
                    .cursor_pointer()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .items_center()
                            .child(div().w(px(7.)).h(px(3.)).rounded_t_sm().bg(rgb(TEXT)))
                            .child(div().w(px(20.)).h(px(13.)).rounded_sm().bg(rgb(TEXT)).flex().items_center().justify_center().child(div().size(px(8.)).rounded_full().bg(rgb(RAISED)).border_1().border_color(rgb(TEXT)))),
                    )
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.run_command("editor.screenshot");
                        cx.notify();
                    })),
            )
            .child(div().ml_2().text_sm().text_color(rgb(DIM)).child(SharedString::from(self.shown.clone())))
            .child(div().flex_1())
            .child(button("palette", "Commands  Cmd+Shift+P", RAISED).on_click(cx.listener(|this, _, _, cx| {
                this.palette = if this.palette.is_some() { None } else { Some(String::new()) };
                cx.notify();
            })));

        let mut status = div().flex_none().h(px(24.)).px_3().flex().items_center().gap_4().bg(rgb(0x1f2329)).border_t_1().border_color(rgb(LINE)).text_xs().text_color(rgb(DIM));
        for host in &self.hosts {
            let (color, word) = match &host.status {
                HostStatus::Running => (GOOD, "running"),
                HostStatus::Starting => (WARN, "starting"),
                HostStatus::Restarting => (WARN, "restarting"),
                HostStatus::Disabled(_) => (BAD, "disabled"),
            };
            status = status.child(div().flex().items_center().gap_1().child(div().size(px(8.)).rounded_full().bg(rgb(color))).child(SharedString::from(format!("{} {word}", host.name))));
        }
        status = status.child(div().flex_1()).child(SharedString::from(match self.state.selection().first() {
            Some(id) => format!("selected: entity {id}"),
            None => "nothing selected".to_string(),
        }));

        let left = self.render_dock(Side::Left, window, cx);
        let right = self.render_dock(Side::Right, window, cx);
        let bottom = self.render_dock(Side::Bottom, window, cx);
        let palette = self.palette.is_some().then(|| self.render_palette(cx));
        let dragging = self.dragging;

        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(rgb(BG))
            .text_color(rgb(TEXT))
            .track_focus(&self.focus)
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, _, cx| {
                let stroke = &event.keystroke;
                if stroke.modifiers.platform && stroke.modifiers.shift && stroke.key == "p" {
                    this.palette = if this.palette.is_some() { None } else { Some(String::new()) };
                } else if let Some(query) = this.palette.as_mut() {
                    // the palette has the keyboard while it is open
                    match stroke.key.as_str() {
                        "escape" => this.palette = None,
                        "backspace" => {
                            query.pop();
                        }
                        "enter" => {
                            if let Some(command) = this.filtered_commands().first().cloned() {
                                this.palette = None;
                                this.run_command(&command.id);
                            }
                        }
                        _ => {
                            if let Some(text) = &stroke.key_char {
                                query.push_str(text);
                            }
                        }
                    }
                } else if let Some(key) = js_key(&stroke.key) {
                    this.game.key(key, true);
                }
                cx.notify();
            }))
            .on_key_up(cx.listener(|this, event: &KeyUpEvent, _, _| {
                if let Some(key) = js_key(&event.keystroke.key) {
                    this.game.key(key, false);
                }
            }))
            .child(top)
            .child(div().flex_1().min_h_0().flex().flex_row().child(left).child(self.splitter(Side::Left, cx)).child(viewport).child(self.splitter(Side::Right, cx)).child(right))
            .child(self.splitter(Side::Bottom, cx))
            .child(bottom)
            .child(status)
            .children(palette)
            // a drag of a split is followed by an element over everything: the native viewport takes the mouse otherwise
            .when_some(dragging, |root, side| {
                root.child(
                    div()
                        .absolute()
                        .inset_0()
                        .occlude()
                        .on_mouse_move(cx.listener(move |this, event: &MouseMoveEvent, window, cx| {
                            let area = window.viewport_size();
                            let (x, y) = (f32::from(event.position.x), f32::from(event.position.y));
                            let new = match side {
                                Side::Left => x,
                                Side::Right => f32::from(area.width) - x,
                                Side::Bottom => f32::from(area.height) - y - 24.0,
                            };
                            this.docks.get_mut(&side).unwrap().size = new.clamp(120.0, 700.0);
                            cx.notify();
                        }))
                        .on_mouse_up(
                            MouseButton::Left,
                            cx.listener(|this, _, _, cx| {
                                this.dragging = None;
                                cx.notify();
                            }),
                        ),
                )
            })
    }
}
