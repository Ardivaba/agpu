//! Write an A&GPU editor plugin as an ordinary Rust program: `main` builds a [`Plugin`] and calls [`Plugin::run`],
//! which speaks bus protocol v0 with the editor on stdin / stdout (see `editor-rs/CONTRACT.md`).
//!
//! ```no_run
//! use agpu_editor_sdk::{ui, Api, Plugin};
//! use serde::{Deserialize, Serialize};
//!
//! #[derive(Default, Serialize, Deserialize)]
//! struct Hello { count: u64 }
//!
//! fn main() {
//!     Plugin::new(Hello::default())
//!         .view("main", |cx| ui::column([
//!             ui::text(format!("count: {}", cx.state().count)),
//!             ui::button("inc", "+1"),
//!         ]))
//!         .on_click("inc", |cx, _| cx.state().count += 1)
//!         .command("hello.reset", |cx| { cx.state().count = 0; cx.invalidate("main"); })
//!         .run()
//! }
//! ```
//!
//! How it runs. The main thread reads the editor's messages. `host.ping` is answered there, so it is answered while
//! plugin code runs. Every other message runs a handler on its own thread, one handler at a time, in arrival order.
//! Handlers are plain blocking code: a call to the editor (`cx.scene().entities()`, `cx.call(..)`) waits for the
//! answer while the reader keeps serving, so a handler can call a service that calls back into this plugin.
//!
//! State. The plugin's state is one value behind a lock. `cx.state()` takes the lock; any call to the editor through
//! `cx` gives it up until the handler touches the state again, exactly like an `.await` point: other handlers may
//! have changed the state in between. The state is what a hot reload carries over (serde, as JSON): the editor asks
//! the old process for it, starts the new build, and hands it over.
//!
//! Blocking, not async: no runtime to compile or link, and threads are enough for an editor panel's traffic.
mod api;
pub mod assets;
mod conn;
pub mod testing;
pub mod ui;

pub use api::{
    Api, AssetChange, AssetEntry, AssetList, AssetQuery, Assets, AssetsChanged, AssetsProgress, Commands, Component, ComponentInfo,
    ComponentType, DirtyState, Editor, Entity, EntityId, EntitySummary, Field, Log, NewEntity, PluginInfo, SaveResult, Scene,
    SceneChanged, SceneSaved, Selection, SelectionChanged,
};
pub use assets::{Importer, Source};
pub use serde_json::{json, Value};
pub use ui::Node;

use conn::Conn;
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::collections::BTreeSet;
use std::sync::{mpsc, Arc, Condvar, Mutex, MutexGuard};

/// This SDK's version, reported in `host.init`.
pub const SDK_VERSION: &str = env!("CARGO_PKG_VERSION");

/// The editor's own topics (`Plugin::subscribe`); plugin topics are anything containing a `/`. Payloads:
/// [`SceneChanged`], [`SelectionChanged`], [`SceneSaved`], [`AssetsChanged`], [`AssetsProgress`] (`Deserialize`).
pub const SCENE_CHANGED: &str = "scene.changed";
pub const SELECTION_CHANGED: &str = "selection.changed";
pub const SCENE_SAVED: &str = "scene.saved";
pub const ASSETS_CHANGED: &str = "assets.changed";
/// From the asset registry: every import, restore, re-import and browse.
pub const ASSETS_PROGRESS: &str = "assets/progress";

/// An error on the bus: one of the protocol's codes (`unknown-method`, `bad-params`, `not-found`, `denied`,
/// `plugin-error`, `timeout`, `unavailable`, `cancelled`) and a text.
/// Returned by calls into the editor; returned from a handler it becomes the error the editor sees.
#[derive(Clone, Debug, PartialEq)]
pub struct BusError {
    pub code: String,
    pub message: String,
}

impl BusError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> BusError {
        BusError { code: code.into(), message: message.into() }
    }
    pub fn not_found(message: impl Into<String>) -> BusError {
        BusError::new("not-found", message)
    }
    pub fn bad_params(message: impl Into<String>) -> BusError {
        BusError::new("bad-params", message)
    }
    /// The location or service cannot be reached now.
    pub fn unavailable(message: impl Into<String>) -> BusError {
        BusError::new("unavailable", message)
    }
    /// A capability or a credential is missing: say which.
    pub fn denied(message: impl Into<String>) -> BusError {
        BusError::new("denied", message)
    }
    /// What a cancelled job answers.
    pub fn cancelled() -> BusError {
        BusError::new("cancelled", "the job was cancelled")
    }
}

impl std::fmt::Display for BusError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.message.is_empty() {
            f.write_str(&self.code)
        } else {
            write!(f, "{}: {}", self.code, self.message)
        }
    }
}

/// So `?` works in handlers on any ordinary error: it becomes a `plugin-error` carrying the error's text. A
/// `std::io::Error` for a file that does not exist becomes `not-found`.
impl<E: std::error::Error + 'static> From<E> for BusError {
    fn from(error: E) -> BusError {
        let any: &(dyn std::error::Error + 'static) = &error;
        match any.downcast_ref::<std::io::Error>() {
            Some(io) if io.kind() == std::io::ErrorKind::NotFound => BusError::new("not-found", error.to_string()),
            _ => BusError::new("plugin-error", error.to_string()),
        }
    }
}

pub type Result<T> = std::result::Result<T, BusError>;

/// What a handler may return: nothing, or a [`Result`] whose error is reported to the editor.
pub trait Outcome {
    fn into_result(self) -> Result<()>;
}
impl Outcome for () {
    fn into_result(self) -> Result<()> {
        Ok(())
    }
}
impl Outcome for Result<()> {
    fn into_result(self) -> Result<()> {
        self
    }
}

/// A widget event: `kind` is `click`, `change`, `select`, `submit` or `toggle`.
#[derive(Clone, Debug)]
pub struct Event {
    pub view: String,
    pub id: String,
    pub kind: String,
    pub value: Value,
}

impl Event {
    /// A `field`'s or `dropdown`'s text.
    pub fn text(&self) -> &str {
        self.value.as_str().unwrap_or("")
    }
    /// A `toggle`'s value; whether a `section` is now open.
    pub fn bool(&self) -> bool {
        self.value.as_bool().unwrap_or(false)
    }
    /// A `number`'s or `slider`'s value.
    pub fn number(&self) -> f64 {
        self.value.as_f64().unwrap_or(0.0)
    }
    /// A `list`'s selected row (also of a `multi` list's `{index, mode}`).
    pub fn index(&self) -> usize {
        self.value.as_u64().or_else(|| self.value.get("index").and_then(Value::as_u64)).unwrap_or(0) as usize
    }
    /// A `vector`'s or `color`'s numbers.
    pub fn numbers(&self) -> Vec<f64> {
        self.value.as_array().map(|all| all.iter().map(|n| n.as_f64().unwrap_or(0.0)).collect()).unwrap_or_default()
    }
}

/// What a handler works with: the plugin's state and the editor (all of [`Api`]).
pub struct Cx<'a, S> {
    conn: &'a Arc<Conn>,
    turns: &'a Turns,
    ticket: u64,
    cell: &'a Mutex<S>,
    guard: Option<MutexGuard<'a, S>>,
}

impl<'a, S> Cx<'a, S> {
    /// The plugin's state. Holds the state's lock from here until the handler returns or calls the editor.
    pub fn state(&mut self) -> &mut S {
        let cell = self.cell;
        self.guard.get_or_insert_with(|| cell.lock().unwrap_or_else(|e| e.into_inner()))
    }
    /// A handle to the editor for threads the plugin starts itself.
    pub fn editor(&self) -> Editor {
        Editor { conn: self.conn.clone() }
    }
    /// The plugin's id on the bus (a library's plugin is `<library>/<plugin.json id>`).
    pub fn plugin_id(&self) -> String {
        self.conn.info().id
    }
    /// Who this plugin is and where it lives: id, folder, project, manifest.
    pub fn plugin(&self) -> PluginInfo {
        self.conn.plugin()
    }
    /// The open project's folder (from `host.init`, else `AGPU_PROJECT`).
    pub fn project(&self) -> PathBuf {
        self.conn.plugin().project
    }
    /// A project-relative path made absolute (an absolute one is returned as it is).
    pub fn project_path(&self, relative: impl AsRef<std::path::Path>) -> PathBuf {
        self.conn.plugin().project_path(relative)
    }
    /// A folder of this plugin's own inside the project, `<project>/.sgpu/plugins/<plugin id>/` (made on first use).
    pub fn cache_dir(&self) -> Result<PathBuf> {
        self.conn.plugin().cache_dir()
    }
    /// The library this plugin came with, or `None` for a plugin of the project itself.
    pub fn library(&self) -> Option<String> {
        self.conn.plugin().library().map(str::to_string)
    }
    /// The id as plugin.json says it, without the library.
    pub fn local_id(&self) -> String {
        self.conn.plugin().local_id().to_string()
    }
    /// Runs something slow that is not a call to the editor (a wait, a big computation) the way a call to the
    /// editor runs: the state's lock and this handler's turn are given up meanwhile, so other calls into the plugin
    /// are served.
    pub fn blocking<R>(&mut self, work: impl FnOnce() -> R) -> R {
        self.guard = None;
        self.turns.leave();
        let result = work();
        self.turns.enter(self.ticket, true);
        result
    }
    /// The plugin's folder.
    pub fn plugin_dir(&self) -> PathBuf {
        self.conn.info().dir
    }
    /// The project's folder.
    pub fn project_dir(&self) -> PathBuf {
        self.conn.info().project
    }
    /// The plugin's plugin.json.
    pub fn manifest(&self) -> Value {
        self.conn.info().manifest
    }
}

impl<S> Api for Cx<'_, S> {
    fn request(&mut self, method: &str, params: Value) -> Result<Value> {
        // Give up the state while waiting: the answer may depend on another handler of this plugin running.
        // The turn too: handlers that arrived later may run meanwhile; this one continues when it is its turn again.
        self.guard = None;
        self.turns.leave();
        let answer = self.conn.request(method, params);
        self.turns.enter(self.ticket, true);
        answer
    }
    fn send(&mut self, method: &str, params: Value) {
        self.conn.notify(method, params);
    }
}

type RenderFn<S> = Box<dyn Fn(&mut Cx<S>) -> Node + Send + Sync>;
type EventFn<S> = Box<dyn Fn(&mut Cx<S>, &Event) -> Result<()> + Send + Sync>;
type CommandFn<S> = Box<dyn Fn(&mut Cx<S>) -> Result<()> + Send + Sync>;
type ServiceFn<S> = Box<dyn Fn(&mut Cx<S>, Value) -> Result<Value> + Send + Sync>;
type NotifyFn<S> = Box<dyn Fn(&mut Cx<S>, &Value) -> Result<()> + Send + Sync>;
type SaveFn<S> = Box<dyn Fn(&mut Cx<S>) -> Result<Value> + Send + Sync>;

struct EventHandler<S> {
    id: String,
    /// `None`: every kind.
    kind: Option<&'static str>,
    run: EventFn<S>,
}

/// A plugin's definition: its state and what it answers to. Build it in `main`, then [`Plugin::run`].
pub struct Plugin<S> {
    state: S,
    def: Definition<S>,
}

/// Everything of a plugin but its state.
struct Definition<S> {
    views: HashMap<String, RenderFn<S>>,
    events: Vec<EventHandler<S>>,
    prefixes: Vec<(String, EventFn<S>)>,
    any_event: Option<EventFn<S>>,
    assets: assets::Registry,
    commands: HashMap<String, CommandFn<S>>,
    services: HashMap<String, HashMap<String, ServiceFn<S>>>,
    topics: Vec<(String, NotifyFn<S>)>,
    init: Option<CommandFn<S>>,
    save: Option<SaveFn<S>>,
    restore: Option<ServiceFn<S>>,
}

impl<S: Serialize + DeserializeOwned + Send + 'static> Plugin<S> {
    /// A plugin whose state starts as `state`. The state is saved and restored across hot reloads with serde; use
    /// `()` for none, and `#[serde(skip)]` on what should not survive a reload.
    pub fn new(state: S) -> Plugin<S> {
        Plugin {
            state,
            def: Definition {
                views: HashMap::new(),
                events: Vec::new(),
                prefixes: Vec::new(),
                any_event: None,
                assets: assets::Registry::new(),
                commands: HashMap::new(),
                services: HashMap::new(),
                topics: Vec::new(),
                init: None,
                save: None,
                restore: None,
            },
        }
    }

    /// A view (declared under `views` in plugin.json): a function from the state to a UI tree.
    pub fn view(mut self, id: &str, render: impl Fn(&mut Cx<S>) -> Node + Send + Sync + 'static) -> Self {
        self.def.views.insert(id.to_string(), Box::new(render));
        self
    }

    /// A handler for every event of the widget with this id.
    pub fn on<R: Outcome>(self, id: &str, handler: impl Fn(&mut Cx<S>, &Event) -> R + Send + Sync + 'static) -> Self {
        self.on_kind(id, None, handler)
    }
    /// A `button` was clicked.
    pub fn on_click<R: Outcome>(self, id: &str, handler: impl Fn(&mut Cx<S>, &Event) -> R + Send + Sync + 'static) -> Self {
        self.on_kind(id, Some("click"), handler)
    }
    /// A `toggle`, `field`, `number`, `slider` or `dropdown` changed.
    pub fn on_change<R: Outcome>(self, id: &str, handler: impl Fn(&mut Cx<S>, &Event) -> R + Send + Sync + 'static) -> Self {
        self.on_kind(id, Some("change"), handler)
    }
    /// A `list` row was selected.
    pub fn on_select<R: Outcome>(self, id: &str, handler: impl Fn(&mut Cx<S>, &Event) -> R + Send + Sync + 'static) -> Self {
        self.on_kind(id, Some("select"), handler)
    }
    /// Enter in a `field`.
    pub fn on_submit<R: Outcome>(self, id: &str, handler: impl Fn(&mut Cx<S>, &Event) -> R + Send + Sync + 'static) -> Self {
        self.on_kind(id, Some("submit"), handler)
    }
    /// A `section` was opened or closed (`event.bool()`: now open).
    pub fn on_toggle<R: Outcome>(self, id: &str, handler: impl Fn(&mut Cx<S>, &Event) -> R + Send + Sync + 'static) -> Self {
        self.on_kind(id, Some("toggle"), handler)
    }
    /// A handler for the events of every widget whose id starts with `prefix` and has no handler of its own: for
    /// ids made at run time (`c0.Speed`, `c1.enabled`, ...). The handler reads `event.id` and `event.kind`;
    /// `ui::indexed(&event.id, "c")` splits `c<index>.<field>`. The longest matching prefix wins.
    pub fn on_prefix<R: Outcome>(mut self, prefix: &str, handler: impl Fn(&mut Cx<S>, &Event) -> R + Send + Sync + 'static) -> Self {
        self.def.prefixes.push((prefix.to_string(), Box::new(move |cx, event| handler(cx, event).into_result())));
        self.def.prefixes.sort_by(|a, b| b.0.len().cmp(&a.0.len()));
        self
    }
    /// A handler for events no other handler took.
    pub fn on_event<R: Outcome>(mut self, handler: impl Fn(&mut Cx<S>, &Event) -> R + Send + Sync + 'static) -> Self {
        self.def.any_event = Some(Box::new(move |cx, event| handler(cx, event).into_result()));
        self
    }
    fn on_kind<R: Outcome>(
        mut self,
        id: &str,
        kind: Option<&'static str>,
        handler: impl Fn(&mut Cx<S>, &Event) -> R + Send + Sync + 'static,
    ) -> Self {
        let run: EventFn<S> = Box::new(move |cx, event| handler(cx, event).into_result());
        self.def.events.push(EventHandler { id: id.to_string(), kind, run });
        self
    }

    /// A command (declared under `commands` in plugin.json).
    pub fn command<R: Outcome>(mut self, id: &str, handler: impl Fn(&mut Cx<S>) -> R + Send + Sync + 'static) -> Self {
        self.def.commands.insert(id.to_string(), Box::new(move |cx| handler(cx).into_result()));
        self
    }

    /// One method of a service this plugin provides (declared under `provides`). Params and result are anything
    /// serde can read and write: `Value`, or your own types.
    pub fn service<P: DeserializeOwned, R: Serialize>(
        mut self,
        service: &str,
        method: &str,
        handler: impl Fn(&mut Cx<S>, P) -> Result<R> + Send + Sync + 'static,
    ) -> Self {
        let name = format!("{service}.{method}");
        let run: ServiceFn<S> = Box::new(move |cx, params| {
            let params = serde_json::from_value(params).map_err(|e| BusError::new("bad-params", format!("{name}: {e}")))?;
            let result = handler(cx, params)?;
            serde_json::to_value(result).map_err(|e| BusError::new("plugin-error", format!("{name}: {e}")))
        });
        self.def.services.entry(service.to_string()).or_default().insert(method.to_string(), run);
        self
    }

    /// Offers an asset source kind (see [`assets::Source`]): the SDK serves `open list describe thumbnail fetch
    /// close poll cancel` of its service from it. List the service and the kind in plugin.json ([`Plugin::declarations`]).
    pub fn source(mut self, source: impl Source) -> Self {
        let (service, fresh) = self.def.assets.source(Arc::new(source));
        if fresh {
            for method in assets::SOURCE_METHODS {
                let name = service_name(&self.def.assets, &service);
                let service = service.clone();
                let run: ServiceFn<S> = Box::new(move |cx, params| {
                    let editor = cx.editor();
                    cx.blocking(|| service.call(method, params, Some(editor)))
                });
                self.def.services.entry(name).or_default().insert(method.to_string(), run);
            }
        }
        self
    }

    /// Offers an importer (see [`assets::Importer`]): the SDK serves `probe import poll cancel` of its service.
    pub fn importer(mut self, importer: impl Importer) -> Self {
        let name = importer.service();
        let (service, fresh) = self.def.assets.importer(Arc::new(importer));
        if fresh {
            for method in assets::IMPORTER_METHODS {
                let service = service.clone();
                let run: ServiceFn<S> = Box::new(move |cx, params| {
                    let editor = cx.editor();
                    cx.blocking(|| service.call(method, params, Some(editor)))
                });
                self.def.services.entry(name.clone()).or_default().insert(method.to_string(), run);
            }
        }
        self
    }

    /// What plugin.json must hold for the sources and importers registered so far:
    /// `{"provides": [...], "assetSources": [...], "importers": [...]}`. The SDK prints what is missing when the
    /// plugin loads; a built plugin prints all of it when started with `--declarations`.
    pub fn declarations(&self) -> Value {
        self.def.assets.declarations()
    }

    /// How long a source's or importer's call may take before it answers `{pending, job}` (default 1.5 s).
    pub fn quick(self, quick: std::time::Duration) -> Self {
        self.def.assets.jobs.set_quick(quick);
        self
    }

    /// Subscribes to a topic once the editor is connected ([`SCENE_CHANGED`], [`SELECTION_CHANGED`],
    /// [`SCENE_SAVED`], [`ASSETS_CHANGED`], or a plugin topic containing a `/`) and runs the handler for each
    /// delivery, in order.
    pub fn subscribe<R: Outcome>(mut self, topic: &str, handler: impl Fn(&mut Cx<S>, &Value) -> R + Send + Sync + 'static) -> Self {
        self.def.topics.push((topic.to_string(), Box::new(move |cx, data| handler(cx, data).into_result())));
        self
    }

    /// Runs once the editor is connected (after `host.init`).
    pub fn init<R: Outcome>(mut self, handler: impl Fn(&mut Cx<S>) -> R + Send + Sync + 'static) -> Self {
        self.def.init = Some(Box::new(move |cx| handler(cx).into_result()));
        self
    }

    /// Replaces the default state save (the whole state through serde).
    pub fn save_state(mut self, save: impl Fn(&mut Cx<S>) -> Result<Value> + Send + Sync + 'static) -> Self {
        self.def.save = Some(Box::new(save));
        self
    }
    /// Replaces the default state restore.
    pub fn restore_state(mut self, restore: impl Fn(&mut Cx<S>, Value) -> Result<()> + Send + Sync + 'static) -> Self {
        self.def.restore = Some(Box::new(move |cx, state| restore(cx, state).map(|()| Value::Null)));
        self
    }

    /// Serves the editor until it says `host.shutdown` or closes the pipe. Never returns. Started by hand with
    /// `--declarations`, the program prints [`Plugin::declarations`] and exits instead.
    pub fn run(self) -> ! {
        if std::env::args().any(|argument| argument == "--declarations") {
            println!("{}", serde_json::to_string_pretty(&self.declarations()).unwrap_or_default());
            std::process::exit(0);
        }
        let (input, output) = conn::take_stdio();
        let conn = Arc::new(Conn::new(output));
        let runtime = Arc::new(Runtime { turns: Turns::new(), def: self.def, state: Mutex::new(self.state), conn });
        runtime.serve(input)
    }
}

/// Whose turn it is. Plugin code runs one handler at a time, in the order the editor's messages arrived (four
/// `change` events sent back to back must leave the last value in the state); a handler gives its turn up while it
/// waits for the editor and takes it back, oldest first, when the answer is there.
struct Turns {
    /// (a handler is running, the tickets waiting to run)
    state: Mutex<(bool, BTreeSet<u64>)>,
    wake: Condvar,
}

impl Turns {
    fn new() -> Turns {
        Turns { state: Mutex::new((false, BTreeSet::new())), wake: Condvar::new() }
    }
    /// Called by the reader as a message arrives, so tickets are in arrival order whatever the threads do next.
    fn ticket(&self) -> u64 {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        let ticket = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.state.lock().unwrap_or_else(|e| e.into_inner()).1.insert(ticket);
        ticket
    }
    /// Waits for this ticket's turn. `again`: the ticket gave its turn up earlier and queues once more.
    fn enter(&self, ticket: u64, again: bool) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if again {
            state.1.insert(ticket);
        }
        while state.0 || state.1.first() != Some(&ticket) {
            state = self.wake.wait(state).unwrap_or_else(|e| e.into_inner());
        }
        state.1.remove(&ticket);
        state.0 = true;
    }
    fn leave(&self) {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).0 = false;
        self.wake.notify_all();
    }
}

pub(crate) struct Runtime<S> {
    turns: Turns,
    def: Definition<S>,
    state: Mutex<S>,
    conn: Arc<Conn>,
}

fn service_name(_registry: &assets::Registry, service: &Arc<assets::SourceService>) -> String {
    service.name().to_string()
}

fn param<'v>(params: &'v Value, key: &str) -> Result<&'v str> {
    params.get(key).and_then(Value::as_str).ok_or_else(|| BusError::new("bad-params", format!("missing \"{key}\"")))
}

fn panic_text(payload: Box<dyn std::any::Any + Send>) -> String {
    if let Some(text) = payload.downcast_ref::<&str>() {
        text.to_string()
    } else if let Some(text) = payload.downcast_ref::<String>() {
        text.clone()
    } else {
        "the plugin panicked".to_string()
    }
}

impl<S: Serialize + DeserializeOwned + Send + 'static> Runtime<S> {

    fn serve(self: Arc<Self>, input: Box<dyn std::io::Read + Send>) -> ! {
        // Notifications keep their order: one thread takes them one at a time.
        let (notes, queue) = mpsc::channel::<(u64, Value)>();
        let this = self.clone();
        std::thread::spawn(move || {
            for (ticket, params) in queue {
                this.guarded(ticket, |cx| this.notification(cx, &params).map(|()| Value::Null)).ok();
            }
        });

        let mut input = std::io::BufReader::new(input);
        while let Some(message) = conn::read_message(&mut input) {
            let Some(method) = message.get("method").and_then(Value::as_str) else {
                self.conn.resolve(&message);
                continue;
            };
            let params = message.get("params").cloned().unwrap_or(Value::Null);
            let Some(id) = message.get("id").filter(|id| !id.is_null()).cloned() else {
                if method == "plugin.notify" {
                    let _ = notes.send((self.turns.ticket(), params));
                }
                continue;
            };
            match method {
                // Answered here, on the reader, whatever plugin code is doing.
                "host.ping" => self.conn.respond(&id, Ok(json!({}))),
                "host.shutdown" => {
                    self.conn.respond(&id, Ok(json!({})));
                    std::process::exit(0);
                }
                "host.init" => {
                    let answer = self.host_init(&params);
                    self.conn.respond(&id, answer);
                    let this = self.clone();
                    std::thread::spawn(move || this.connected());
                }
                _ => {
                    let this = self.clone();
                    let method = method.to_string();
                    let ticket = self.turns.ticket();
                    std::thread::spawn(move || {
                        let answer = this.guarded(ticket, |cx| this.dispatch(cx, &method, params));
                        this.conn.respond(&id, answer);
                    });
                }
            }
        }
        // The editor closed the pipe (or died): do not linger.
        std::process::exit(0)
    }

    /// Runs plugin code when it is this ticket's turn; a panic becomes `plugin-error` and the process carries on.
    fn guarded(&self, ticket: u64, work: impl FnOnce(&mut Cx<S>) -> Result<Value>) -> Result<Value> {
        self.turns.enter(ticket, false);
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut cx = Cx { conn: &self.conn, turns: &self.turns, ticket, cell: &self.state, guard: None };
            work(&mut cx)
        }));
        self.turns.leave();
        match outcome {
            Ok(result) => result,
            Err(payload) => Err(BusError::new("plugin-error", format!("panic: {}", panic_text(payload)))),
        }
    }

    fn host_init(&self, params: &Value) -> Result<Value> {
        let protocol = params.get("protocol").and_then(Value::as_u64).unwrap_or(0);
        if protocol != 0 {
            return Err(BusError::new("bad-params", format!("this SDK speaks bus protocol 0, the editor asked for {protocol}")));
        }
        let plugins = params.get("plugins").and_then(Value::as_array).cloned().unwrap_or_default();
        let mut answers = Vec::new();
        for (index, plugin) in plugins.iter().enumerate() {
            let id = plugin.get("id").and_then(Value::as_str).unwrap_or("").to_string();
            if index == 0 {
                let mut info = self.conn.info.write().unwrap_or_else(|e| e.into_inner());
                info.id = id.clone();
                info.dir = plugin.get("dir").and_then(Value::as_str).unwrap_or("").into();
                info.project = match params.get("project").and_then(Value::as_str).filter(|project| !project.is_empty()) {
                    Some(project) => project.into(),
                    None => std::env::var_os("AGPU_PROJECT").map(PathBuf::from).unwrap_or_default(),
                };
                info.manifest = plugin.get("manifest").cloned().unwrap_or(Value::Null);
                // plugin.json must list what the code offers: say exactly what is missing (the host log).
                if info.manifest.is_object() {
                    for line in assets::missing(&self.def.assets.declarations(), &info.manifest) {
                        eprintln!("[agpu] plugin {id}: plugin.json {line}");
                    }
                }
                answers.push(json!({"id": id, "ok": true}));
            } else {
                answers.push(json!({"id": id, "ok": false, "error": "a compiled plugin's process serves one plugin"}));
            }
        }
        Ok(json!({
            "runtime": format!("rust {}", env!("AGPU_RUSTC_VERSION")),
            "sdk": SDK_VERSION,
            "plugins": answers,
        }))
    }

    /// After `host.init` is answered: the subscriptions, then the plugin's own start-up code.
    fn connected(&self) {
        let mut topics: Vec<&str> = self.def.topics.iter().map(|(topic, _)| topic.as_str()).collect();
        topics.dedup();
        for topic in topics {
            if let Err(error) = self.conn.request("bus.subscribe", json!({"topic": topic})) {
                eprintln!("agpu-editor-sdk: subscribing to {topic} failed: {} ({})", error.message, error.code);
            }
        }
        if let Some(init) = &self.def.init {
            let outcome = self.guarded(self.turns.ticket(), |cx| init(cx).map(|()| Value::Null));
            if let Err(error) = outcome {
                Editor { conn: self.conn.clone() }.log().error(format!("init failed: {}", error.message));
            }

        }
    }

    fn notification(&self, cx: &mut Cx<S>, params: &Value) -> Result<()> {
        let topic = param(params, "topic")?;
        let data = params.get("data").cloned().unwrap_or(Value::Null);
        for (_, handler) in self.def.topics.iter().filter(|(name, _)| name == topic) {
            if let Err(error) = handler(cx, &data) {
                cx.log().error(format!("handler of {topic} failed: {}", error.message));
            }
        }
        Ok(())
    }

    fn dispatch(&self, cx: &mut Cx<S>, method: &str, params: Value) -> Result<Value> {
        let ours = self.conn.info().id;
        if let Some(plugin) = params.get("plugin").and_then(Value::as_str) {
            if !ours.is_empty() && plugin != ours {
                return Err(BusError::new("not-found", format!("this process serves {ours}, not {plugin}")));
            }
        }
        match method {
            "plugin.render" => {
                let view = param(&params, "view")?;
                let render = self.def.views.get(view).ok_or_else(|| BusError::new("not-found", format!("no view \"{view}\"")))?;
                Ok(json!({"tree": render(cx)}))
            }
            "plugin.event" => {
                let event = Event {
                    view: params.get("view").and_then(Value::as_str).unwrap_or("").to_string(),
                    id: param(&params, "id")?.to_string(),
                    kind: param(&params, "kind")?.to_string(),
                    value: params.get("value").cloned().unwrap_or(Value::Null),
                };
                let mut taken = false;
                for handler in &self.def.events {
                    if handler.id == event.id && handler.kind.map_or(true, |kind| kind == event.kind) {
                        taken = true;
                        (handler.run)(cx, &event)?;
                    }
                }
                if !taken {
                    if let Some((_, handler)) = self.def.prefixes.iter().find(|(prefix, _)| event.id.starts_with(prefix.as_str())) {
                        handler(cx, &event)?;
                    } else if let Some(handler) = &self.def.any_event {
                        handler(cx, &event)?;
                    }
                }
                Ok(json!({}))
            }
            "plugin.command" => {
                let command = param(&params, "command")?;
                let handler = self.def.commands.get(command).ok_or_else(|| BusError::new("not-found", format!("no command \"{command}\"")))?;
                handler(cx)?;
                Ok(json!({}))
            }
            "plugin.call" => {
                let service = param(&params, "service")?;
                let name = param(&params, "method")?;
                let methods = self.def.services.get(service).ok_or_else(|| BusError::new("not-found", format!("no service \"{service}\"")))?;
                let handler = methods.get(name).ok_or_else(|| BusError::new("unknown-method", format!("{service} has no method \"{name}\"")))?;
                handler(cx, params.get("params").cloned().unwrap_or(Value::Null))
            }
            "plugin.saveState" => {
                let state = match &self.def.save {
                    Some(save) => save(cx)?,
                    None => serde_json::to_value(&*cx.state()).map_err(|e| BusError::new("plugin-error", format!("the state does not serialise: {e}")))?,
                };
                Ok(json!({"state": state}))
            }
            "plugin.restoreState" => {
                let saved = params.get("state").cloned().unwrap_or(Value::Null);
                if saved.is_null() {
                    return Ok(json!({}));
                }
                match &self.def.restore {
                    Some(restore) => {
                        restore(cx, saved)?;
                    }
                    None => {
                        let dropped = restore_into(cx.state(), saved)?;
                        if !dropped.is_empty() {
                            cx.log().warn(format!("state restored without {} (no longer fits the new code)", dropped.join(", ")));
                        }
                    }
                }
                Ok(json!({}))
            }
            "plugin.reload" => Err(BusError::new("unknown-method", "a compiled plugin reloads by a rebuild and a new process")),
            other => Err(BusError::new("unknown-method", format!("unknown method \"{other}\""))),
        }
    }
}

/// Puts a saved state into `state`. When the new code's type no longer reads the saved value as a whole (a field was
/// added, removed or changed type), every saved field that still fits is carried over and the rest keep the new
/// code's values; the names of the dropped fields are returned.
fn restore_into<S: Serialize + DeserializeOwned>(state: &mut S, saved: Value) -> Result<Vec<String>> {
    let whole = serde_json::from_value::<S>(saved.clone());
    let error = match whole {
        Ok(value) => {
            *state = value;
            return Ok(Vec::new());
        }
        Err(error) => error,
    };
    let fresh = serde_json::to_value(&*state).unwrap_or(Value::Null);
    let (Value::Object(mut merged), Value::Object(saved)) = (fresh, saved) else {
        return Err(BusError::new("plugin-error", format!("the saved state does not fit the new code: {error}")));
    };
    let mut dropped = Vec::new();
    for (key, value) in saved {
        let before = merged.insert(key.clone(), value);
        if serde_json::from_value::<S>(Value::Object(merged.clone())).is_err() {
            match before {
                Some(before) => merged.insert(key.clone(), before),
                None => merged.remove(&key),
            };
            dropped.push(key);
        }
    }
    *state = serde_json::from_value(Value::Object(merged)).map_err(|e| BusError::new("plugin-error", format!("the saved state does not fit the new code: {e}")))?;
    Ok(dropped)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Serialize, serde::Deserialize, Default, Debug, PartialEq)]
    struct New {
        count: u32,
        say: String,
        extra: Vec<u8>,
    }

    #[test]
    fn restore_whole() {
        let mut state = New::default();
        let dropped = restore_into(&mut state, json!({"count": 3, "say": "hi", "extra": [1]})).unwrap();
        assert!(dropped.is_empty());
        assert_eq!(state, New { count: 3, say: "hi".into(), extra: vec![1] });
    }

    #[test]
    fn restore_after_the_type_changed() {
        // `extra` is new (missing in the saved state), `say` changed type, `gone` was removed.
        let mut state = New { count: 0, say: "default".into(), extra: vec![9] };
        let dropped = restore_into(&mut state, json!({"count": 3, "say": 5, "gone": true})).unwrap();
        assert_eq!(dropped, vec!["say".to_string()]);
        assert_eq!(state, New { count: 3, say: "default".into(), extra: vec![9] });
    }
}
