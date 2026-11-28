//! The editor's view of its extensions: what the shell calls and what it hears back. The shell never blocks on a
//! plugin: every call returns at once and results arrive as events, drained once a frame.
//!
//! [`Gallery`] is an in-process stand-in with one view that uses every widget of the UI vocabulary: the renderer's
//! test, and what the editor shows when a project has no plugins yet. The bus adapter implements the same trait.
use serde_json::{Value, json};

#[derive(Debug, Clone, PartialEq, Eq, Hash, serde::Serialize, serde::Deserialize)]
pub struct ViewKey {
    pub plugin: String,
    pub view: String,
}

impl ViewKey {
    pub fn new(plugin: &str, view: &str) -> ViewKey {
        ViewKey { plugin: plugin.to_string(), view: view.to_string() }
    }
}

#[derive(Debug, Clone)]
pub struct ViewInfo {
    pub key: ViewKey,
    pub title: String,
    /// "left", "right" or "bottom"
    pub dock: String,
    /// The host that runs it ("" for the editor's own views).
    pub host: String,
}

#[derive(Debug, Clone)]
pub struct CommandInfo {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum HostStatus {
    Starting,
    Running,
    Restarting,
    Disabled(String),
}

#[derive(Debug, Clone)]
pub enum ExtEvent {
    Host { host: String, status: HostStatus, runtime: String },
    /// The views of one source (a host or the bus as a whole) as they are now.
    Views(Vec<ViewInfo>),
    Commands(Vec<CommandInfo>),
    Tree { key: ViewKey, tree: Value },
    Log { source: String, level: String, text: String },
    Reload { plugin: String, ok: bool, ms: f64, error: Option<String> },
}

pub trait Extensions {
    fn poll(&mut self) -> Vec<ExtEvent>;
    /// The view is on screen: render it now and again whenever it changes.
    fn open_view(&mut self, key: &ViewKey);
    /// `plugin.event`, then a new tree arrives as an event.
    fn ui_event(&mut self, key: &ViewKey, id: &str, kind: &str, value: Value);
    fn run_command(&mut self, id: &str);
    fn restart_host(&mut self, host: &str);
    fn kill_host(&mut self, host: &str);
    /// The scene or the selection changed in the editor: tell the subscribers.
    fn publish(&mut self, _topic: &str, _data: Value) {}
    /// The bus's hub, when the project's plugins run through one.
    #[cfg(feature = "bus")]
    fn hub(&self) -> Option<std::sync::Arc<agpu_bus::Hub>> {
        None
    }
}

/// The extensions of a project: its `Editor/` plugins through the bus. `None` when the project has no plugins.
pub fn connect(project: &std::path::Path, state: std::sync::Arc<crate::state::EditorState>) -> Option<Box<dyn Extensions>> {
    let has_plugins = std::fs::read_dir(project.join("Editor")).into_iter().flatten().flatten().any(|eco| std::fs::read_dir(eco.path()).into_iter().flatten().flatten().any(|p| p.path().join("plugin.json").exists()));
    // a library the project uses may bring plugins too (the bus scans each resolved library's Editor/)
    let has_plugins = has_plugins || !agpu_project::resolve_with(project, &agpu_project::Options { offline: true, write: false, ..Default::default() }).editor_roots().is_empty();
    if !has_plugins {
        return None;
    }
    #[cfg(feature = "bus")]
    return crate::bus::connect(project, state);
    #[cfg(not(feature = "bus"))]
    {
        let _ = state;
        eprintln!("agpu-editor: the project has plugins, but this build has no bus (build with --features bus)");
        None
    }
}

/// A project without plugins.
pub struct NoExtensions;

impl Extensions for NoExtensions {
    fn poll(&mut self) -> Vec<ExtEvent> {
        Vec::new()
    }
    fn open_view(&mut self, _key: &ViewKey) {}
    fn ui_event(&mut self, _key: &ViewKey, _id: &str, _kind: &str, _value: Value) {}
    fn run_command(&mut self, _id: &str) {}
    fn restart_host(&mut self, _host: &str) {}
    fn kill_host(&mut self, _host: &str) {}
}

/// The widget gallery: one "plugin" that lives in the editor's process (`--gallery`).
pub struct Gallery {
    events: Vec<ExtEvent>,
    count: u64,
    say: String,
    snap: bool,
    speed: f64,
    volume: f64,
    mode: String,
    picked: Option<usize>,
    alive: bool,
}

impl Gallery {
    pub fn new() -> Gallery {
        let mut g = Gallery { events: Vec::new(), count: 0, say: "hello".into(), snap: true, speed: 120.0, volume: 0.4, mode: "Local".into(), picked: None, alive: true };
        g.announce();
        g
    }

    fn announce(&mut self) {
        self.events.push(ExtEvent::Host { host: "gallery".into(), status: HostStatus::Running, runtime: "in the editor's process".into() });
        self.events.push(ExtEvent::Views(vec![ViewInfo { key: ViewKey::new("gallery", "main"), title: "Widgets".into(), dock: "left".into(), host: "gallery".into() }]));
        self.events.push(ExtEvent::Commands(vec![CommandInfo { id: "gallery.reset".into(), title: "Widgets: Reset counter".into() }]));
        self.events.push(ExtEvent::Log { source: "gallery".into(), level: "info".into(), text: "the widget gallery is running (no project plugins loaded)".into() });
    }

    fn tree(&self) -> Value {
        json!({ "t": "column", "gap": 6, "children": [
            { "t": "text", "text": "Every widget of UI v0", "style": "title" },
            { "t": "row", "children": [ { "t": "text", "text": format!("count: {}", self.count) }, { "t": "button", "id": "inc", "text": "Add 1" } ] },
            { "t": "field", "id": "say", "label": "Say", "value": self.say },
            { "t": "text", "text": format!("you said: {}", self.say.to_uppercase()), "style": "dim" },
            { "t": "toggle", "id": "snap", "text": "Snap to grid", "value": self.snap },
            { "t": "number", "id": "speed", "label": "Speed", "value": self.speed, "min": 0, "max": 720, "step": 15 },
            { "t": "slider", "id": "volume", "label": "Volume", "value": self.volume, "min": 0, "max": 1 },
            { "t": "dropdown", "id": "mode", "label": "Space", "options": ["Local", "World", "View"], "value": self.mode },
            { "t": "separator" },
            { "t": "list", "id": "items", "items": ["First", "Second", "Third"], "selected": self.picked },
            { "t": "text", "text": "mono: 0xC0FFEE", "style": "mono" },
            { "t": "section", "id": "v01", "title": "UI v0.1", "header": [{ "t": "badge", "text": "GPU", "color": "green" }, { "t": "badge", "text": "CPU", "color": "blue" }, { "t": "badge", "text": "Mixed", "color": "purple" }], "children": [
                { "t": "vector", "id": "vec", "label": "Position", "value": [1, 2.5, -3] },
                { "t": "color", "id": "tint", "label": "Tint", "value": [0.9, 0.5, 0.1] },
                { "t": "number", "id": "ranged", "label": "Ranged", "value": 40, "min": 0, "max": 100, "slider": true },
                { "t": "picker", "id": "pick", "label": "Pick", "text": "Bouncer", "options": [{ "value": "Bouncer", "text": "Bouncer", "detail": "bounces", "badge": "GPU", "color": "green" }, { "value": "Spinner", "text": "Spinner", "detail": "turns", "badge": "CPU", "color": "blue" }] },
                { "t": "value", "label": "Live", "text": "1954", "style": "live", "badge": "live", "color": "green" }
            ] },
            { "t": "sparkline", "id": "future", "values": [1, 2, 3] }
        ] })
    }

    fn push_tree(&mut self) {
        let tree = self.tree();
        self.events.push(ExtEvent::Tree { key: ViewKey::new("gallery", "main"), tree });
    }
}

impl Extensions for Gallery {
    fn poll(&mut self) -> Vec<ExtEvent> {
        std::mem::take(&mut self.events)
    }

    fn open_view(&mut self, _key: &ViewKey) {
        if self.alive {
            self.push_tree();
        }
    }

    fn ui_event(&mut self, _key: &ViewKey, id: &str, _kind: &str, value: Value) {
        if !self.alive {
            return;
        }
        match id {
            "inc" => self.count += 1,
            "say" => self.say = value.as_str().unwrap_or("").to_string(),
            "snap" => self.snap = value.as_bool().unwrap_or(false),
            "speed" => self.speed = value.as_f64().unwrap_or(self.speed),
            "volume" => self.volume = value.as_f64().unwrap_or(self.volume),
            "mode" => self.mode = value.as_str().unwrap_or("").to_string(),
            "items" => self.picked = value.as_u64().map(|i| i as usize),
            _ => {}
        }
        self.push_tree();
    }

    fn run_command(&mut self, id: &str) {
        if id == "gallery.reset" && self.alive {
            self.count = 0;
            self.events.push(ExtEvent::Log { source: "gallery".into(), level: "info".into(), text: "counter reset".into() });
            self.push_tree();
        }
    }

    fn restart_host(&mut self, host: &str) {
        if host == "gallery" {
            self.alive = true;
            self.events.push(ExtEvent::Host { host: "gallery".into(), status: HostStatus::Restarting, runtime: String::new() });
            self.announce();
            self.push_tree();
        }
    }

    fn kill_host(&mut self, host: &str) {
        if host == "gallery" {
            self.alive = false;
            self.events.push(ExtEvent::Host { host: "gallery".into(), status: HostStatus::Disabled("killed".into()), runtime: String::new() });
            self.events.push(ExtEvent::Log { source: "gallery".into(), level: "error".into(), text: "host killed".into() });
        }
    }
}
