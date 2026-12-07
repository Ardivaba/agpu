//! The hub: starts the hosts of a project, routes every message between the editor and the plugins and between
//! plugins, drives reloads, and tells the application what to react to.

use crate::host::{Callback, HostConn};
use crate::manifest::{HostDef, HostMode, HostsConfig, Manifest, Plugin, ToolchainStatus, discover};
use crate::protocol::{BusError, PROTOCOL, RpcResult};
use crate::services::EditorServices;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, RwLock, Weak, mpsc};
use std::time::{Duration, Instant, SystemTime};

/// Topics the editor itself publishes; plugin topics contain a `/`.
pub const EDITOR_TOPICS: &[&str] = &["scene.changed", "selection.changed", "assets.changed", "scene.saved", "scene.drop", "audio.heard"];

/// How to start a [`Hub`]. `HubConfig::new` fills everything but the project and the services.
pub struct HubConfig {
    /// The project folder (the one that holds `Editor/`).
    pub project: PathBuf,
    /// The host registry. Default: `AGPU_HOSTS_JSON`, else `editor-rs/hosts/hosts.json` of the source tree.
    pub hosts_json: PathBuf,
    pub services: Arc<dyn EditorServices>,
    /// `Some`: use exactly these plugins instead of looking under `<project>/Editor`.
    pub plugins: Option<Vec<Plugin>>,
    /// render, event, command, service calls, saveState, restoreState.
    pub call_timeout: Duration,
    /// `host.init` (managed hosts may build inside it).
    pub init_timeout: Duration,
    /// `plugin.reload` (shared hosts may build inside it).
    pub reload_timeout: Duration,
    pub ping_interval: Duration,
    /// A host that leaves a ping unanswered this long is restarted.
    pub ping_timeout: Duration,
    /// How long a host gets to exit after `host.shutdown` before it is killed.
    pub shutdown_grace: Duration,
    /// A host that ran this long without failing gets its one restart back.
    pub restart_window: Duration,
    pub watch_interval: Duration,
    /// Send `host.ping` regularly. Off only in tests.
    pub heartbeat: bool,
    /// Print every message to stderr. Default: on when `AGPU_BUS_TRACE` is set.
    pub trace: bool,
}

impl HubConfig {
    pub fn new(project: impl Into<PathBuf>, services: Arc<dyn EditorServices>) -> HubConfig {
        HubConfig {
            project: project.into(),
            hosts_json: HostsConfig::default_path(),
            services,
            plugins: None,
            call_timeout: Duration::from_secs(10),
            init_timeout: Duration::from_secs(180),
            reload_timeout: Duration::from_secs(180),
            ping_interval: Duration::from_secs(1),
            ping_timeout: Duration::from_secs(5),
            shutdown_grace: Duration::from_secs(2),
            restart_window: Duration::from_secs(30),
            watch_interval: Duration::from_millis(250),
            heartbeat: true,
            trace: std::env::var_os("AGPU_BUS_TRACE").is_some(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostStatus {
    Starting,
    Running,
    /// It failed once and is being started again.
    Restarting,
    /// It never started (runtime missing, build failed, init failed). The message says what to do.
    Failed(String),
    /// It failed twice: its plugins are off until `restart_host` or a reload.
    Disabled(String),
    Stopped,
}

#[derive(Debug, Clone)]
pub struct HostInfo {
    /// The ecosystem (shared) or `<eco>:<plugin>` (per-plugin).
    pub host: String,
    pub eco: String,
    pub mode: HostMode,
    pub status: HostStatus,
    /// From `host.init`, e.g. `python 3.9.12`.
    pub runtime: String,
    pub sdk: String,
    pub pid: Option<u32>,
    pub plugins: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ViewInfo {
    pub plugin: String,
    pub view: String,
    pub title: String,
    pub dock: Option<String>,
    pub eco: String,
    pub host: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CommandInfo {
    pub id: String,
    pub title: String,
    pub plugin: String,
}

#[derive(Debug, Clone)]
pub struct PluginInfo {
    pub id: String,
    pub eco: String,
    pub host: String,
    pub dir: PathBuf,
    pub manifest: Manifest,
    /// False until its host loaded it, and when loading failed.
    pub loaded: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ReloadReport {
    pub plugin: String,
    pub ok: bool,
    pub ms: f64,
    /// Why the old code is still running.
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ShutdownReport {
    pub host: String,
    /// The exit code when the host ended by itself after `host.shutdown`; `None` when it had to be killed.
    pub exit_code: Option<i32>,
}

/// What the application reacts to. Drain with [`Hub::poll`] or [`Hub::events`].
#[derive(Debug, Clone)]
pub enum BusEvent {
    HostStatus { host: String, status: HostStatus, runtime: String, pid: Option<u32> },
    /// The set of views (after a host's init, after a reload).
    Views(Vec<ViewInfo>),
    Commands(Vec<CommandInfo>),
    /// A fresh tree of an open view (opened, after an event, after `ui.invalidate`, after a reload or restart).
    Tree { plugin: String, view: String, tree: Value },
    RenderError { plugin: String, view: String, code: String, message: String },
    /// `source` is a plugin id, a host, or `bus`. `level`: `info`, `warn`, `error`.
    Log { source: String, level: String, text: String },
    Reload { plugin: String, ok: bool, ms: f64, error: Option<String> },
}

/// A service implemented inside the editor process (built-in tools, test stubs). Called on a hub thread.
pub trait LocalService: Send + Sync {
    fn call(&self, caller: Option<&str>, method: &str, params: &Value) -> RpcResult;
}

impl<F: Fn(Option<&str>, &str, &Value) -> RpcResult + Send + Sync> LocalService for F {
    fn call(&self, caller: Option<&str>, method: &str, params: &Value) -> RpcResult {
        self(caller, method, params)
    }
}

struct PluginEntry {
    plugin: Arc<Plugin>,
    host: String,
    loaded: bool,
    error: Option<String>,
}

struct Slot {
    eco: String,
    mode: HostMode,
    plugins: Vec<String>,
    conn: Option<Arc<HostConn>>,
    status: HostStatus,
    failures: u32,
    started: Instant,
    runtime: String,
    sdk: String,
}

#[derive(Default)]
struct Flight {
    in_flight: bool,
    again: bool,
}

struct Launched {
    conn: Arc<HostConn>,
    runtime: String,
    sdk: String,
    /// Per plugin: `None` = loaded, `Some(error)` = the host could not load it.
    plugins: Vec<(String, Option<String>)>,
}

pub(crate) struct Inner {
    me: Weak<Inner>,
    project: PathBuf,
    config: HubConfig,
    hosts_cfg: HostsConfig,
    plugins: RwLock<BTreeMap<String, PluginEntry>>,
    slots: Mutex<BTreeMap<String, Slot>>,
    local: RwLock<HashMap<String, Arc<dyn LocalService>>>,
    subs: Mutex<HashMap<String, BTreeSet<String>>>,
    open: Mutex<HashMap<(String, String), Flight>>,
    conns: Mutex<Vec<Weak<HostConn>>>,
    events: Mutex<mpsc::Sender<BusEvent>>,
    events_rx: Mutex<Option<mpsc::Receiver<BusEvent>>>,
    problems: Vec<String>,
    build_lock: Mutex<()>,
    reload_lock: Mutex<()>,
    started: (Mutex<bool>, Condvar),
    shutting_down: AtomicBool,
    watching: AtomicBool,
}

fn empty() -> Value {
    json!({})
}

fn str_param<'a>(params: &'a Value, name: &str) -> Result<&'a str, BusError> {
    params.get(name).and_then(Value::as_str).ok_or_else(|| BusError::bad_params(format!("`{name}` (a string) is required")))
}

impl Inner {
    fn arc(&self) -> Arc<Inner> {
        self.me.upgrade().expect("the hub is alive while its methods run")
    }

    fn emit(&self, event: BusEvent) {
        let _ = self.events.lock().unwrap().send(event);
    }

    pub(crate) fn log(&self, source: &str, level: &str, text: &str) {
        self.config.services.log(source, level, text);
        self.emit(BusEvent::Log { source: source.into(), level: level.into(), text: text.into() });
    }

    fn stopping(&self) -> bool {
        self.shutting_down.load(Ordering::SeqCst)
    }

    // ---- lookups ----

    fn plugin(&self, id: &str) -> Result<(Arc<Plugin>, String), BusError> {
        let plugins = self.plugins.read().unwrap();
        let entry = plugins.get(id).ok_or_else(|| BusError::not_found(format!("no plugin `{id}`")))?;
        Ok((entry.plugin.clone(), entry.host.clone()))
    }

    /// The connection that serves a plugin, or why there is none.
    fn conn_of(&self, plugin: &str) -> Result<Arc<HostConn>, BusError> {
        let host = {
            let plugins = self.plugins.read().unwrap();
            let entry = plugins.get(plugin).ok_or_else(|| BusError::not_found(format!("no plugin `{plugin}`")))?;
            if let Some(error) = &entry.error {
                return Err(BusError::unavailable(format!("plugin `{plugin}` did not load: {error}")));
            }
            entry.host.clone()
        };
        let slots = self.slots.lock().unwrap();
        let slot = &slots[&host];
        slot.conn.clone().ok_or_else(|| {
            BusError::unavailable(match &slot.status {
                HostStatus::Failed(m) | HostStatus::Disabled(m) => format!("host `{host}` is not running: {m}"),
                other => format!("host `{host}` is not running ({other:?})"),
            })
        })
    }

    fn host_is_coming(&self, plugin: &str) -> bool {
        let Ok((_, host)) = self.plugin(plugin) else { return false };
        matches!(self.slots.lock().unwrap()[&host].status, HostStatus::Starting | HostStatus::Restarting)
    }

    fn views(&self) -> Vec<ViewInfo> {
        let plugins = self.plugins.read().unwrap();
        let mut out = Vec::new();
        for entry in plugins.values() {
            for v in &entry.plugin.manifest.views {
                out.push(ViewInfo {
                    plugin: entry.plugin.id.clone(),
                    view: v.id.clone(),
                    title: if v.title.is_empty() { v.id.clone() } else { v.title.clone() },
                    dock: v.dock.clone(),
                    eco: entry.plugin.eco.clone(),
                    host: entry.host.clone(),
                });
            }
        }
        out
    }

    fn commands(&self) -> Vec<CommandInfo> {
        let plugins = self.plugins.read().unwrap();
        let mut out = Vec::new();
        for entry in plugins.values() {
            for c in &entry.plugin.manifest.commands {
                out.push(CommandInfo { id: c.id.clone(), title: c.title.clone(), plugin: entry.plugin.id.clone() });
            }
        }
        out
    }

    fn host_info(key: &str, slot: &Slot) -> HostInfo {
        HostInfo {
            host: key.to_string(),
            eco: slot.eco.clone(),
            mode: slot.mode,
            status: slot.status.clone(),
            runtime: slot.runtime.clone(),
            sdk: slot.sdk.clone(),
            pid: slot.conn.as_ref().map(|c| c.pid),
            plugins: slot.plugins.clone(),
        }
    }

    fn emit_host(&self, key: &str) {
        let info = Self::host_info(key, &self.slots.lock().unwrap()[key]);
        self.emit(BusEvent::HostStatus { host: info.host, status: info.status, runtime: info.runtime, pid: info.pid });
    }

    fn emit_contributions(&self) {
        self.emit(BusEvent::Views(self.views()));
        self.emit(BusEvent::Commands(self.commands()));
    }

    // ---- requests to hosts ----

    /// A request to a host, waiting for the answer. Never call from a host's reader thread.
    fn call(&self, conn: &HostConn, method: &str, params: Value, timeout: Duration) -> RpcResult {
        let (tx, rx) = mpsc::channel();
        conn.request(method, params, timeout, Box::new(move |r| drop(tx.send(r))));
        rx.recv().unwrap_or_else(|_| Err(BusError::unavailable(format!("host `{}` went away", conn.key))))
    }

    /// A request to the host of `plugin`; the callback gets the answer (or why there is none) without anyone waiting.
    fn plugin_request(&self, plugin: &str, method: &str, params: Value, timeout: Duration, callback: Callback) {
        match self.conn_of(plugin) {
            Ok(conn) => conn.request(method, params, timeout, callback),
            Err(e) => callback(Err(e)),
        }
    }

    fn plugin_call(&self, plugin: &str, method: &str, params: Value, timeout: Duration) -> RpcResult {
        self.call(&*self.conn_of(plugin)?, method, params, timeout)
    }

    // ---- messages from hosts ----

    pub(crate) fn incoming(&self, conn: &Arc<HostConn>, id: Option<Value>, method: String, params: Value) {
        let reply = {
            let conn = conn.clone();
            move |result: RpcResult| {
                if let Some(id) = id {
                    conn.respond(id, result);
                }
            }
        };
        let caller = match params.get("plugin").and_then(Value::as_str) {
            Some(id) => id.to_string(),
            None => return reply(Err(BusError::bad_params(format!("{method}: `plugin` (the caller's id) is required")))),
        };
        let plugin = match self.plugin(&caller) {
            Ok((plugin, host)) if host == conn.key => plugin,
            Ok(_) => return reply(Err(BusError::denied(format!("plugin `{caller}` does not live in host `{}`", conn.key)))),
            Err(e) => return reply(Err(e)),
        };
        let need = |capability: &str| match plugin.has_capability(capability) {
            true => Ok(()),
            false => Err(BusError::denied(format!("{method} needs the capability `{capability}` in plugin.json of `{caller}`"))),
        };
        match method.as_str() {
            "log.write" => {
                let level = params.get("level").and_then(Value::as_str).unwrap_or("info");
                let text = params.get("text").and_then(Value::as_str).unwrap_or("");
                self.log(&caller, level, text);
                reply(Ok(empty()))
            }
            "ui.invalidate" => {
                match params.get("view").and_then(Value::as_str) {
                    Some(view) => self.render_view(&caller, view),
                    None => plugin.manifest.views.iter().for_each(|v| self.render_view(&caller, &v.id)),
                }
                reply(Ok(empty()))
            }
            "bus.subscribe" => reply(str_param(&params, "topic").and_then(|topic| {
                if !EDITOR_TOPICS.contains(&topic) && !topic.contains('/') {
                    return Err(BusError::bad_params(format!("`{topic}`: plugin topics contain a `/`; editor topics are {EDITOR_TOPICS:?}")));
                }
                self.subs.lock().unwrap().entry(topic.to_string()).or_default().insert(caller.clone());
                Ok(empty())
            })),
            "bus.publish" => reply(str_param(&params, "topic").and_then(|topic| {
                if !topic.contains('/') {
                    return Err(BusError::denied(format!("`{topic}`: plugins publish only topics that contain a `/`")));
                }
                self.publish(topic, params.get("data").cloned().unwrap_or(Value::Null));
                Ok(empty())
            })),
            "bus.call" => {
                let (service, service_method) = match (str_param(&params, "service"), str_param(&params, "method")) {
                    (Ok(s), Ok(m)) => (s, m),
                    (Err(e), _) | (_, Err(e)) => return reply(Err(e)),
                };
                // the parts of one tool call each other freely; anything else is listed
                let own = !service.contains('/') && self.provider_in(plugin.library(), service).is_some();
                if !own && !plugin.manifest.uses.iter().any(|u| u == service) {
                    return reply(Err(BusError::denied(format!("`{service}` is not in `uses` of plugin.json of `{caller}`"))));
                }
                let inner = params.get("params").cloned().unwrap_or_else(empty);
                self.route_call(Some((conn, &caller)), service, service_method, inner, Box::new(reply));
            }
            "commands.run" => match str_param(&params, "command") {
                Err(e) => reply(Err(e)),
                Ok(command) => match self.command_owner(command) {
                    Some(owner) => {
                        let params = json!({ "plugin": owner, "command": command });
                        self.plugin_request(&owner, "plugin.command", params, self.config.call_timeout, Box::new(|r| reply(r.map(|_| empty()))));
                    }
                    None => {
                        let (me, command) = (self.arc(), command.to_string());
                        conn.job(Box::new(move || reply(me.guarded(|s| s.command_run(&command).map(|_| empty())))));
                    }
                },
            },
            "scene.entities" | "scene.get" | "scene.set" | "selection.get" | "selection.set" | "scene.components" | "scene.componentTypes" | "scene.addComponent" | "scene.removeComponent" | "scene.setComponent"
            | "scene.moveComponent" | "scene.createEntity" | "scene.replaceGenerated" | "scene.deleteEntity" | "scene.duplicateEntity" | "scene.save" | "scene.isDirty" => {
                let reads = matches!(method.as_str(), "scene.entities" | "scene.get" | "scene.components" | "scene.componentTypes" | "selection.get" | "selection.set" | "scene.isDirty");
                if let Err(e) = need(if reads { "scene.read" } else { "scene.write" }) {
                    return reply(Err(e));
                }
                let me = self.arc();
                conn.job(Box::new(move || reply(me.editor_service(&method, &params, &caller))));
            }
            "assets.list" | "assets.get" => {
                if let Err(e) = need("assets.read") {
                    return reply(Err(e));
                }
                let me = self.arc();
                conn.job(Box::new(move || reply(me.guarded(|s| if method == "assets.list" { s.assets_list(&params) } else { s.assets_get(&params) }))));
            }
            _ => reply(Err(BusError::unknown_method(format!("the editor has no method `{method}`")))),
        }
    }

    /// Runs a call into the application's services; a panic there becomes an error instead of a dead worker.
    fn guarded(&self, call: impl FnOnce(&dyn EditorServices) -> RpcResult) -> RpcResult {
        catch_unwind(AssertUnwindSafe(|| call(&*self.config.services)))
            .unwrap_or_else(|_| Err(BusError::plugin_error("the editor service panicked")))
    }

    fn editor_service(&self, method: &str, params: &Value, caller: &str) -> RpcResult {
        let ids = |v: Option<&Value>| -> Result<Vec<u64>, BusError> {
            v.and_then(Value::as_array)
                .and_then(|a| a.iter().map(Value::as_u64).collect::<Option<Vec<u64>>>())
                .ok_or_else(|| BusError::bad_params("`entities` (an array of ids) is required"))
        };
        match method {
            "scene.entities" => self.guarded(|s| s.scene_entities()),
            "scene.get" => {
                let entity = params.get("entity").and_then(Value::as_u64).ok_or_else(|| BusError::bad_params("`entity` (an id) is required"))?;
                self.guarded(|s| s.scene_get(entity))
            }
            "scene.set" => {
                self.guarded(|s| s.scene_set(params).map(|_| empty()))?;
                self.publish("scene.changed", json!({ "entity": params.get("entity"), "plugin": caller }));
                Ok(empty())
            }
            // ---- v0.1: components and entities; every successful write is announced as `scene.changed`
            "scene.components" => {
                let entity = params.get("entity").and_then(Value::as_u64).ok_or_else(|| BusError::bad_params("`entity` (an id) is required"))?;
                self.guarded(|s| s.scene_components(entity))
            }
            "scene.componentTypes" => self.guarded(|s| s.scene_component_types()),
            "scene.isDirty" => self.guarded(|s| s.scene_is_dirty()),
            "scene.save" => {
                let result = self.guarded(|s| s.scene_save())?;
                if result.get("saved") == Some(&Value::Bool(true)) {
                    self.publish("scene.saved", json!({ "path": result.get("path"), "plugin": caller }));
                }
                Ok(result)
            }
            "scene.addComponent" | "scene.removeComponent" | "scene.setComponent" | "scene.moveComponent" | "scene.createEntity" | "scene.replaceGenerated" | "scene.deleteEntity" | "scene.duplicateEntity" => {
                let result = self.guarded(|s| match method {
                    "scene.addComponent" => s.scene_add_component(params),
                    "scene.removeComponent" => s.scene_remove_component(params).map(|_| empty()),
                    "scene.setComponent" => s.scene_set_component(params).map(|_| empty()),
                    "scene.moveComponent" => s.scene_move_component(params).map(|_| empty()),
                    "scene.createEntity" => s.scene_create_entity(params),
                    "scene.replaceGenerated" => s.scene_replace_generated(params),
                    "scene.deleteEntity" => s.scene_delete_entity(params).map(|_| empty()),
                    _ => s.scene_duplicate_entity(params),
                })?;
                let entity = result.get("id").cloned().or(params.get("entity").cloned());
                self.publish("scene.changed", json!({ "entity": entity, "plugin": caller, "what": method }));
                Ok(result)
            }
            "selection.get" => self.guarded(|s| Ok(json!({ "entities": s.selection_get() }))),
            "selection.set" => {
                let entities = ids(params.get("entities"))?;
                self.guarded(|s| {
                    s.selection_set(entities.clone());
                    Ok(empty())
                })?;
                self.publish("selection.changed", json!({ "entities": entities, "plugin": caller }));
                Ok(empty())
            }
            _ => Err(BusError::unknown_method(method)),
        }
    }

    fn command_owner(&self, command: &str) -> Option<String> {
        let plugins = self.plugins.read().unwrap();
        plugins.values().find(|e| e.plugin.manifest.commands.iter().any(|c| c.id == command)).map(|e| e.plugin.id.clone())
    }

    /// The part of one tool (`None` = the project's own) that provides a service.
    fn provider_in(&self, tool: Option<&str>, service: &str) -> Option<String> {
        let plugins = self.plugins.read().unwrap();
        plugins.values().find(|e| e.plugin.library() == tool && e.plugin.manifest.provides.iter().any(|p| p.service == service)).map(|e| e.plugin.id.clone())
    }

    /// Who answers a call, and whether it has the method. `surfaces` is a part of the caller's own tool; `lab/surfaces`
    /// is the tool `lab`'s, when it exports it. A bare name from the editor itself is the project's own, else the only one.
    fn find_provider(&self, caller: Option<&str>, service: &str, method: &str) -> Result<(String, bool), BusError> {
        let plugins = self.plugins.read().unwrap();
        let (tool, name) = match service.rsplit_once('/') {
            Some((tool, name)) => (Some(tool), name),
            None => (None, service),
        };
        let all: Vec<_> = plugins.values().filter_map(|e| Some((e, e.plugin.manifest.provides.iter().find(|p| p.service == name)?))).collect();
        let has = |p: &crate::manifest::ProvideDecl| p.methods.is_empty() || p.methods.iter().any(|m| m == method);
        let mine = caller.map(|id| id.rsplit_once('/').map(|(tool, _)| tool));
        let places = |list: &[&(&PluginEntry, &crate::manifest::ProvideDecl)]| list.iter().map(|(e, _)| format!("`{}{name}`", e.plugin.library().map_or(String::new(), |t| format!("{t}/")))).collect::<Vec<_>>().join(", ");
        if tool.is_some() {
            let Some((e, p)) = all.iter().find(|(e, _)| e.plugin.library() == tool) else {
                return Err(BusError::not_found(format!("`{}` has no service `{name}`", tool.unwrap())));
            };
            if !p.export && mine.is_some_and(|m| m != tool) {
                return Err(BusError::denied(format!("`{service}` is not exported: only the parts of `{}` can call it", tool.unwrap())));
            }
            return Ok((e.plugin.id.clone(), has(p)));
        }
        match mine {
            Some(mine) => match all.iter().find(|(e, _)| e.plugin.library() == mine) {
                Some((e, p)) => Ok((e.plugin.id.clone(), has(p))),
                None => {
                    let others: Vec<_> = all.iter().filter(|(_, p)| p.export).collect();
                    let hint = if others.is_empty() { String::new() } else { format!(" (another tool exports {}: list it in `uses` and call it by that name)", places(&others)) };
                    Err(BusError::not_found(format!("no part of this tool provides the service `{name}`{hint}")))
                }
            },
            None => match all.iter().filter(|(e, _)| e.plugin.library().is_none()).chain(all.iter().filter(|(e, _)| e.plugin.library().is_some() && !all.iter().any(|(e, _)| e.plugin.library().is_none()))).collect::<Vec<_>>().as_slice() {
                [] => Err(BusError::not_found(format!("no plugin provides the service `{name}`"))),
                [(e, p)] => Ok((e.plugin.id.clone(), has(p))),
                several => Err(BusError::bad_params(format!("several tools provide `{name}`: say which, {}", places(several)))),
            },
        }
    }

    /// Routes a service call to whoever provides the service. `caller`: the plugin that asked and its connection
    /// (`None` = the editor itself). Nothing waits: the callback runs when the provider answers.
    fn route_call(&self, caller: Option<(&Arc<HostConn>, &str)>, service: &str, method: &str, params: Value, callback: Callback) {
        if let Some(local) = self.local.read().unwrap().get(service).cloned() {
            let (method, by) = (method.to_string(), caller.map(|(_, id)| id.to_string()));
            let run = move || {
                let result = catch_unwind(AssertUnwindSafe(|| local.call(by.as_deref(), &method, &params)));
                callback(result.unwrap_or_else(|_| Err(BusError::plugin_error("the service panicked"))))
            };
            return match caller {
                Some((conn, _)) => conn.job(Box::new(run)),
                None => run(),
            };
        }
        let provider = match self.find_provider(caller.map(|(_, id)| id), service, method) {
            Ok(provider) => Some(provider),
            Err(e) => return callback(Err(e)),
        };
        // what the provider is asked for is its own name of the service
        let service = service.rsplit_once('/').map_or(service, |(_, name)| name);
        match provider {
            None => {}
            Some((provider, false)) => callback(Err(BusError::not_found(format!("`{service}` of `{provider}` has no method `{method}`")))),
            Some((provider, true)) => {
                let message = json!({ "plugin": provider, "service": service, "method": method, "params": params });
                self.plugin_request(&provider, "plugin.call", message, self.config.call_timeout, callback);
            }
        }
    }

    /// Delivers a topic to every subscribed plugin as `plugin.notify`.
    fn publish(&self, topic: &str, data: Value) {
        let subscribers: Vec<String> = self.subs.lock().unwrap().get(topic).map(|s| s.iter().cloned().collect()).unwrap_or_default();
        for plugin in subscribers {
            if let Ok(conn) = self.conn_of(&plugin) {
                conn.notify("plugin.notify", json!({ "plugin": plugin, "topic": topic, "data": data }));
            }
        }
    }

    // ---- views ----

    /// Renders an open view and emits `Tree`. Renders of one view never overlap: a request during one in flight
    /// causes exactly one more afterwards.
    fn render_view(&self, plugin: &str, view: &str) {
        let key = (plugin.to_string(), view.to_string());
        {
            let mut open = self.open.lock().unwrap();
            let Some(flight) = open.get_mut(&key) else { return };
            if flight.in_flight {
                flight.again = true;
                return;
            }
            flight.in_flight = true;
        }
        let me = self.arc();
        let params = json!({ "plugin": plugin, "view": view });
        self.plugin_request(plugin, "plugin.render", params, self.config.call_timeout, Box::new(move |result| {
            let (plugin, view) = key.clone();
            let again = {
                let mut open = me.open.lock().unwrap();
                open.get_mut(&key).map(|f| {
                    f.in_flight = false;
                    std::mem::take(&mut f.again)
                })
            };
            let Some(again) = again else { return }; // closed meanwhile
            match result.and_then(tree_of) {
                Ok(tree) => me.emit(BusEvent::Tree { plugin: plugin.clone(), view: view.clone(), tree }),
                Err(e) if e.code == crate::protocol::code::UNAVAILABLE && me.host_is_coming(&plugin) => {} // rendered when it is up
                Err(e) => me.emit(BusEvent::RenderError { plugin: plugin.clone(), view: view.clone(), code: e.code, message: e.message }),
            }
            if again {
                me.render_view(&plugin, &view);
            }
        }));
    }

    fn render_open_views(&self, of: impl Fn(&str) -> bool) {
        let keys: Vec<(String, String)> = self.open.lock().unwrap().keys().filter(|(p, _)| of(p)).cloned().collect();
        for (plugin, view) in keys {
            self.render_view(&plugin, &view);
        }
    }

    // ---- host life cycle ----

    fn run_build(&self, def: &HostDef, plugin: &Plugin) -> Result<(), String> {
        let Some(build) = &def.build else { return Ok(()) };
        let _one_at_a_time = self.build_lock.lock().unwrap();
        let words: Vec<String> = build.iter().map(|w| self.hosts_cfg.expand(w, &self.project, Some(plugin))).collect();
        let shown = words.join(" ");
        for (path, text) in &def.files {
            let path = PathBuf::from(self.hosts_cfg.expand(path, &self.project, Some(plugin)));
            let text = self.hosts_cfg.expand(text, &self.project, Some(plugin));
            if std::fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
                let write = path.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|_| std::fs::write(&path, &text));
                write.map_err(|e| format!("{}: {e}", path.display()))?;
            }
        }
        let env: Vec<(String, String)> = def.env.iter().map(|(k, v)| (k.clone(), self.hosts_cfg.expand(v, &self.project, Some(plugin)))).collect();
        let out = crate::manifest::program(&words[0])
            .args(&words[1..])
            .envs(env)
            .current_dir(&plugin.dir)
            .stdin(Stdio::null())
            .output()
            .map_err(|e| format!("cannot run the build `{shown}`: {e}"))?;
        if out.status.success() {
            return Ok(());
        }
        let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        let lines: Vec<&str> = text.lines().collect();
        let tail = lines[lines.len().saturating_sub(40)..].join("\n");
        Err(format!("build failed (`{shown}` in {}):\n{tail}", plugin.dir.display()))
    }

    /// Installs what a part's lock files name, unless that is done already. Waits; one at a time.
    fn run_setup(&self, def: &HostDef, plugin: &Plugin) -> Result<(), String> {
        for (n, step) in def.setup.iter().enumerate() {
            let expand = |w: &String| self.hosts_cfg.expand(w, &self.project, Some(plugin));
            let lock = match &step.when {
                Some(file) => match std::fs::read_to_string(plugin.dir.join(file)) {
                    Ok(text) => text,
                    Err(_) => continue,
                },
                None => String::new(),
            };
            let words: Vec<String> = step.run.iter().map(expand).collect();
            let stamp = plugin.cache().join(format!("setup/{}-{n}", plugin.local_id()));
            let text = format!("{}\n{lock}", words.join(" "));
            let there = || step.needs.as_ref().is_none_or(|p| Path::new(&expand(p)).exists());
            let done = || there() && (step.when.is_none() || std::fs::read_to_string(&stamp).ok().as_deref() == Some(text.as_str()));
            if done() {
                continue;
            }
            let _one_at_a_time = self.build_lock.lock().unwrap();
            if done() {
                continue;
            }
            self.log(&plugin.id, "info", &format!("setting up {}: {}", plugin.id, words.join(" ")));
            let fail = |e: String| format!("setting up `{}` failed (`{}`): {e}", plugin.id, words.join(" "));
            std::fs::create_dir_all(stamp.parent().unwrap()).map_err(|e| fail(e.to_string()))?;
            let cwd = step.cwd.as_ref().map(expand).map(PathBuf::from).unwrap_or(plugin.dir.clone());
            let out = crate::manifest::program(&words[0]).args(&words[1..]).current_dir(cwd).stdin(Stdio::null()).output().map_err(|e| fail(e.to_string()))?;
            if !out.status.success() {
                let all = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
                let lines: Vec<&str> = all.lines().collect();
                return Err(fail(lines[lines.len().saturating_sub(25)..].join("\n")));
            }
            std::fs::write(&stamp, &text).map_err(|e| fail(e.to_string()))?;
        }
        Ok(())
    }

    /// Starts the process of a host and initialises it. Does not touch the slot: the caller decides what the new
    /// process replaces.
    fn launch(&self, key: &str, build: bool) -> Result<Launched, String> {
        let (eco, mode, ids) = {
            let slots = self.slots.lock().unwrap();
            let slot = &slots[key];
            (slot.eco.clone(), slot.mode, slot.plugins.clone())
        };
        let toolchain = self.hosts_cfg.detect(&eco);
        if let Some(message) = toolchain.message {
            return Err(message);
        }
        let def = &self.hosts_cfg.hosts[&eco];
        let plugins: Vec<Arc<Plugin>> = ids.iter().filter_map(|id| self.plugin(id).ok().map(|(p, _)| p)).collect();
        let single = (mode == HostMode::PerPlugin).then(|| plugins[0].clone());
        for plugin in &plugins {
            self.run_setup(def, plugin)?;
        }
        if let (true, Some(plugin)) = (build, &single) {
            self.run_build(def, plugin)?;
        }
        // the parts of one process share an Editor/ folder, so any of them names the cache
        let some = plugins.first().cloned();
        let expand = |w: &String| self.hosts_cfg.expand(w, &self.project, some.as_deref());
        let words: Vec<String> = def.command.iter().map(expand).collect();
        let mut command = crate::manifest::program(&words[0]);
        command.args(&words[1..]);
        command.env("AGPU_PROJECT", &self.project).env("AGPU_HOST", &eco).env("AGPU_BUS_PROTOCOL", PROTOCOL.to_string());
        for (name, value) in &def.env {
            command.env(name, expand(value));
        }
        match (&def.cwd, &single) {
            (Some(cwd), _) => drop(command.current_dir(expand(cwd))),
            (None, Some(plugin)) => drop(command.current_dir(&plugin.dir)),
            (None, None) => {}
        }
        let conn = HostConn::spawn(key, command, self.me.clone(), self.config.trace)
            .map_err(|e| format!("cannot start the {eco} host (`{}`): {e}", words.join(" ")))?;
        self.conns.lock().unwrap().push(Arc::downgrade(&conn));
        let give_up = |conn: &HostConn, why: String| {
            conn.closing.store(true, Ordering::SeqCst);
            conn.kill();
            Err(why)
        };
        let list: Vec<Value> = plugins.iter().map(|p| json!({ "id": p.id, "dir": p.dir, "manifest": p.raw })).collect();
        let params = json!({ "protocol": PROTOCOL, "project": self.project, "plugins": list });
        let result = match self.call(&conn, "host.init", params, self.config.init_timeout) {
            Ok(result) => result,
            Err(e) => return give_up(&conn, format!("host.init failed: {e}")),
        };
        let text = |name: &str| result.get(name).and_then(Value::as_str).unwrap_or("").to_string();
        let mut loaded = Vec::new();
        for plugin in &plugins {
            let reported = result.get("plugins").and_then(Value::as_array).and_then(|a| a.iter().find(|r| r.get("id").and_then(Value::as_str) == Some(&plugin.id)));
            let error = match reported {
                Some(r) if r.get("ok").and_then(Value::as_bool) == Some(false) => {
                    Some(r.get("error").and_then(Value::as_str).unwrap_or("the host gave no reason").to_string())
                }
                Some(_) => None,
                None => Some("host.init did not report this plugin".to_string()),
            };
            loaded.push((plugin.id.clone(), error));
        }
        if let (Some(_), Some((id, Some(error)))) = (&single, loaded.first()) {
            return give_up(&conn, format!("plugin `{id}` did not load: {error}"));
        }
        Ok(Launched { conn, runtime: text("runtime"), sdk: text("sdk"), plugins: loaded })
    }

    fn adopt(&self, key: &str, launched: Launched) {
        {
            let mut plugins = self.plugins.write().unwrap();
            for (id, error) in &launched.plugins {
                if let Some(entry) = plugins.get_mut(id) {
                    entry.loaded = error.is_none();
                    entry.error = error.clone();
                }
            }
        }
        {
            let mut slots = self.slots.lock().unwrap();
            let slot = slots.get_mut(key).unwrap();
            slot.conn = Some(launched.conn);
            slot.status = HostStatus::Running;
            slot.started = Instant::now();
            slot.runtime = launched.runtime;
            slot.sdk = launched.sdk;
        }
        self.emit_host(key);
        for (id, error) in launched.plugins {
            if let Some(error) = error {
                self.log("bus", "error", &format!("plugin `{id}` did not load: {error}"));
            }
        }
    }

    /// Starts (or starts again) a host. On failure the slot says why.
    fn start_host(&self, key: &str, restarting: bool) -> bool {
        if !restarting {
            self.slots.lock().unwrap().get_mut(key).unwrap().status = HostStatus::Starting;
            self.emit_host(key);
        }
        let started = Instant::now();
        match self.launch(key, true) {
            Ok(launched) if self.stopping() => {
                launched.conn.closing.store(true, Ordering::SeqCst);
                launched.conn.kill();
                false
            }
            Ok(launched) => {
                let what = format!("host `{key}` is running: {}, sdk {}, pid {}, {:.0} ms", launched.runtime, launched.sdk, launched.conn.pid, started.elapsed().as_secs_f64() * 1e3);
                self.adopt(key, launched);
                self.log("bus", "info", &what);
                self.emit_contributions();
                let ids = self.slots.lock().unwrap()[key].plugins.clone();
                self.render_open_views(|p| ids.iter().any(|id| id == p));
                true
            }
            Err(why) => {
                let status = if restarting { HostStatus::Disabled(format!("it failed and could not be restarted: {why}")) } else { HostStatus::Failed(why.clone()) };
                self.slots.lock().unwrap().get_mut(key).unwrap().status = status;
                self.emit_host(key);
                self.log("bus", "error", &format!("host `{key}` did not start: {why}"));
                false
            }
        }
    }

    /// A host's process ended or stopped answering. First time: restart it. Second time: disable its plugins.
    pub(crate) fn host_down(&self, conn: &Arc<HostConn>, why: &str) {
        if conn.closing.load(Ordering::SeqCst) || self.stopping() {
            conn.down.store(true, Ordering::SeqCst);
            return conn.fail_all();
        }
        if conn.down.swap(true, Ordering::SeqCst) {
            return;
        }
        conn.kill();
        conn.fail_all();
        let key = conn.key.clone();
        let (restart, ids) = {
            let mut slots = self.slots.lock().unwrap();
            let Some(slot) = slots.get_mut(&key) else { return };
            if !slot.conn.as_ref().is_some_and(|c| Arc::ptr_eq(c, conn)) {
                return; // a process that was already replaced
            }
            slot.conn = None;
            if slot.started.elapsed() > self.config.restart_window {
                slot.failures = 0;
            }
            slot.failures += 1;
            let restart = slot.failures < 2;
            slot.status = match restart {
                true => HostStatus::Restarting,
                false => HostStatus::Disabled(format!("it failed twice ({why}); its plugins are off until the host is restarted")),
            };
            (restart, slot.plugins.clone())
        };
        {
            let mut subs = self.subs.lock().unwrap();
            subs.values_mut().for_each(|s| s.retain(|p| !ids.contains(p)));
        }
        let then = if restart { "restarting it" } else { "second failure: its plugins are disabled" };
        self.log("bus", "error", &format!("host `{key}`: {why}; {then}"));
        self.emit_host(&key);
        if restart {
            let me = self.arc();
            std::thread::spawn(move || me.start_host(&key, true));
        }
    }

    /// `host.shutdown`, then the grace period, then a kill. Returns the exit code of a clean exit.
    fn stop_conn(&self, conn: &HostConn) -> Option<i32> {
        conn.closing.store(true, Ordering::SeqCst);
        let _ = self.call(conn, "host.shutdown", empty(), self.config.shutdown_grace);
        let code = conn.wait_exit(self.config.shutdown_grace);
        conn.kill();
        code
    }

    fn ping_all(&self) {
        let conns: Vec<Arc<HostConn>> = self.slots.lock().unwrap().values().filter_map(|s| s.conn.clone()).collect();
        for conn in conns {
            if conn.ping_in_flight.swap(true, Ordering::SeqCst) {
                continue;
            }
            let (me, pinged) = (self.me.clone(), conn.clone());
            conn.request("host.ping", empty(), self.config.ping_timeout, Box::new(move |result| {
                pinged.ping_in_flight.store(false, Ordering::SeqCst);
                if let (Err(e), Some(me)) = (result, me.upgrade()) {
                    if e.code == crate::protocol::code::TIMEOUT {
                        let why = format!("it did not answer host.ping for {:.0} s", me.config.ping_timeout.as_secs_f64());
                        // Off the timer thread: stopping a process waits for it.
                        std::thread::spawn(move || me.host_down(&pinged, &why));
                    }
                }
            }));
        }
    }

    fn timer(me: Weak<Inner>) {
        let mut last_ping = Instant::now();
        loop {
            std::thread::sleep(Duration::from_millis(20));
            let Some(hub) = me.upgrade() else { return };
            if hub.stopping() {
                return;
            }
            let now = Instant::now();
            let conns: Vec<Arc<HostConn>> = {
                let mut conns = hub.conns.lock().unwrap();
                conns.retain(|c| c.strong_count() > 0);
                conns.iter().filter_map(Weak::upgrade).collect()
            };
            conns.iter().for_each(|c| c.sweep(now));
            if hub.config.heartbeat && last_ping.elapsed() >= hub.config.ping_interval {
                last_ping = now;
                hub.ping_all();
            }
        }
    }

    // ---- reload ----

    fn refresh_manifest(&self, id: &str) -> Result<Arc<Plugin>, String> {
        let (old, _) = self.plugin(id).map_err(|e| e.message)?;
        let mut fresh = Plugin::load(&old.dir, &old.eco)?;
        if fresh.id != old.local_id() {
            return Err(format!("plugin.json changed its id from `{}` to `{}`: reopen the project", old.local_id(), fresh.id));
        }
        fresh.id = old.id.clone(); // a library plugin keeps its `<library>/` prefix
        let fresh = Arc::new(fresh);
        self.plugins.write().unwrap().get_mut(id).unwrap().plugin = fresh.clone();
        Ok(fresh)
    }

    fn reload_steps(&self, id: &str) -> Result<(), String> {
        let (plugin, key) = self.plugin(id).map_err(|e| e.message)?;
        let (mode, conn) = {
            let slots = self.slots.lock().unwrap();
            (slots[&key].mode, slots[&key].conn.clone())
        };
        let timeout = self.config.call_timeout;
        let who = json!({ "plugin": id });
        let Some(conn) = conn else {
            // The host is not running (it never started, or was disabled): the edit may be the fix, so start it.
            self.refresh_manifest(id)?;
            self.slots.lock().unwrap().get_mut(&key).unwrap().failures = 0;
            return match self.start_host(&key, false) {
                true => Ok(()),
                false => Err(match &self.slots.lock().unwrap()[&key].status {
                    HostStatus::Failed(m) | HostStatus::Disabled(m) => m.clone(),
                    other => format!("{other:?}"),
                }),
            };
        };
        let saved = |conn: &HostConn| match self.call(conn, "plugin.saveState", who.clone(), timeout) {
            Ok(result) => result.get("state").cloned().unwrap_or(Value::Null),
            Err(e) => {
                self.log("bus", "warn", &format!("`{id}`: saveState failed ({e}); reloading without state"));
                Value::Null
            }
        };
        let restore = |conn: &HostConn, state: Value| match state {
            Value::Null => Ok(()),
            state => self.call(conn, "plugin.restoreState", json!({ "plugin": id, "state": state }), timeout).map(drop).map_err(|e| format!("restoreState failed: {e}")),
        };
        match mode {
            HostMode::Shared => {
                let state = saved(&conn);
                let answer = self.call(&conn, "plugin.reload", who.clone(), self.config.reload_timeout).map_err(|e| e.to_string())?;
                if answer.get("ok").and_then(Value::as_bool) != Some(true) {
                    return Err(answer.get("error").and_then(Value::as_str).unwrap_or("the host refused the reload").to_string());
                }
                if let Some(entry) = self.plugins.write().unwrap().get_mut(id) {
                    entry.loaded = true;
                    entry.error = None;
                }
                if let Err(e) = self.refresh_manifest(id) {
                    self.log("bus", "warn", &format!("`{id}`: {e}"));
                }
                restore(&conn, state)?;
            }
            HostMode::PerPlugin => {
                self.run_build(&self.hosts_cfg.hosts[&plugin.eco], &plugin)?;
                self.refresh_manifest(id)?;
                let state = saved(&conn);
                let launched = self.launch(&key, false)?;
                if let Err(e) = restore(&launched.conn, state) {
                    launched.conn.closing.store(true, Ordering::SeqCst);
                    launched.conn.kill();
                    return Err(e);
                }
                conn.closing.store(true, Ordering::SeqCst);
                self.adopt(&key, launched);
                self.stop_conn(&conn);
            }
        }
        Ok(())
    }

    fn reload(&self, id: &str) -> ReloadReport {
        let _one_at_a_time = self.reload_lock.lock().unwrap();
        let started = Instant::now();
        let result = self.reload_steps(id);
        let ms = started.elapsed().as_secs_f64() * 1e3;
        let report = ReloadReport { plugin: id.to_string(), ok: result.is_ok(), ms, error: result.err() };
        match &report.error {
            None => self.log("bus", "info", &format!("reloaded `{id}` in {ms:.0} ms")),
            Some(e) => self.log("bus", "error", &format!("reload of `{id}` failed, the old code keeps running: {e}")),
        }
        self.emit(BusEvent::Reload { plugin: report.plugin.clone(), ok: report.ok, ms, error: report.error.clone() });
        if report.ok {
            self.emit_contributions();
            self.render_open_views(|p| p == id);
        }
        report
    }

    fn watcher(me: Weak<Inner>) {
        let mut seen: HashMap<String, Snapshot> = HashMap::new();
        let mut dirty: BTreeSet<String> = BTreeSet::new();
        loop {
            let Some(hub) = me.upgrade() else { return };
            if hub.stopping() || !hub.watching.load(Ordering::SeqCst) {
                return;
            }
            let interval = hub.config.watch_interval;
            let plugins: Vec<Arc<Plugin>> = hub.plugins.read().unwrap().values().map(|e| e.plugin.clone()).collect();
            for plugin in plugins {
                let ignore = hub.hosts_cfg.hosts.get(&plugin.eco).map(|d| d.watch_ignore.as_slice()).unwrap_or(&[]);
                let now = snapshot(&plugin.dir, ignore);
                match seen.get(&plugin.id) {
                    None => drop(seen.insert(plugin.id.clone(), now)),
                    Some(before) if *before != now => {
                        seen.insert(plugin.id.clone(), now);
                        dirty.insert(plugin.id.clone());
                    }
                    // Changed earlier and quiet for one interval: the editor has finished writing.
                    Some(_) if dirty.remove(&plugin.id) => {
                        hub.reload(&plugin.id);
                        seen.insert(plugin.id.clone(), snapshot(&plugin.dir, ignore)); // what the build wrote is not an edit
                    }
                    Some(_) => {}
                }
            }
            drop(hub);
            std::thread::sleep(interval);
        }
    }
}

fn tree_of(result: Value) -> RpcResult {
    match result {
        Value::Object(mut o) if o.get("tree").is_some_and(Value::is_object) => Ok(o.remove("tree").unwrap()),
        _ => Err(BusError::plugin_error("plugin.render did not return {tree: node}")),
    }
}

type Snapshot = BTreeMap<PathBuf, (SystemTime, u64)>;

/// Folders that hold build output or packages, never sources a person edits.
const WATCH_IGNORE: &[&str] = &["target", "node_modules", "bin", "obj", "build", "dist", "out", "__pycache__", "lua_modules", "vendor"];

/// Modification time and size of every file under a plugin's folder (hidden entries and build folders skipped).
fn snapshot(dir: &Path, ignore: &[String]) -> Snapshot {
    fn visit(dir: &Path, ignore: &[String], out: &mut Snapshot) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || name.ends_with('~') || WATCH_IGNORE.contains(&name.as_str()) || ignore.contains(&name) {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                visit(&entry.path(), ignore, out);
            } else if let Ok(modified) = meta.modified() {
                out.insert(entry.path(), (modified, meta.len()));
            }
        }
    }
    let mut out = Snapshot::new();
    visit(dir, ignore, &mut out);
    out
}

/// The hub. One per open project. Every method without "waits" in its description returns at once and is safe on a
/// UI thread; results arrive as [`BusEvent`]s.
pub struct Hub {
    inner: Arc<Inner>,
}

impl Hub {
    /// Reads hosts.json and the project's plugins, then starts every host on background threads and returns.
    /// Fails only when hosts.json cannot be read.
    pub fn start(config: HubConfig) -> Result<Hub, String> {
        let hosts_cfg = HostsConfig::load(&config.hosts_json)?;
        let project = config.project.canonicalize().map(crate::manifest::plain).unwrap_or_else(|_| config.project.clone());
        let (found, mut problems) = match &config.plugins {
            Some(list) => (list.clone(), Vec::new()),
            None => discover(&project),
        };
        problems.extend(hosts_cfg.problems.iter().cloned());
        let (mut plugins, mut slots) = (BTreeMap::new(), BTreeMap::<String, Slot>::new());
        for plugin in found {
            let mode = hosts_cfg.hosts.get(&plugin.eco).map(|d| d.mode).unwrap_or_default();
            let key = match mode {
                // every tool has its own process: its packages and its crashes are its own
                HostMode::Shared => plugin.library().map_or(plugin.eco.clone(), |tool| format!("{}:{tool}", plugin.eco)),
                HostMode::PerPlugin => format!("{}:{}", plugin.eco, plugin.id),
            };
            let slot = slots.entry(key.clone()).or_insert_with(|| Slot {
                eco: plugin.eco.clone(),
                mode,
                plugins: Vec::new(),
                conn: None,
                status: HostStatus::Starting,
                failures: 0,
                started: Instant::now(),
                runtime: String::new(),
                sdk: String::new(),
            });
            slot.plugins.push(plugin.id.clone());
            plugins.insert(plugin.id.clone(), PluginEntry { plugin: Arc::new(plugin), host: key, loaded: false, error: None });
        }
        let (events, events_rx) = mpsc::channel();
        let inner = Arc::new_cyclic(|me| Inner {
            me: me.clone(),
            project,
            config,
            hosts_cfg,
            plugins: RwLock::new(plugins),
            slots: Mutex::new(slots),
            local: RwLock::new(HashMap::new()),
            subs: Mutex::new(HashMap::new()),
            open: Mutex::new(HashMap::new()),
            conns: Mutex::new(Vec::new()),
            events: Mutex::new(events),
            events_rx: Mutex::new(Some(events_rx)),
            problems,
            build_lock: Mutex::new(()),
            reload_lock: Mutex::new(()),
            started: (Mutex::new(false), Condvar::new()),
            shutting_down: AtomicBool::new(false),
            watching: AtomicBool::new(false),
        });
        for problem in &inner.problems {
            inner.log("bus", "warn", problem);
        }
        inner.emit_contributions();
        let timer = Arc::downgrade(&inner);
        std::thread::Builder::new().name("bus timer".into()).spawn(move || Inner::timer(timer)).map_err(|e| e.to_string())?;
        let starter = inner.clone();
        std::thread::Builder::new()
            .name("bus start".into())
            .spawn(move || {
                let keys: Vec<String> = starter.slots.lock().unwrap().keys().cloned().collect();
                std::thread::scope(|scope| {
                    for key in &keys {
                        let hub = &starter;
                        scope.spawn(move || hub.start_host(key, false));
                    }
                });
                *starter.started.0.lock().unwrap() = true;
                starter.started.1.notify_all();
            })
            .map_err(|e| e.to_string())?;
        Ok(Hub { inner })
    }

    // ---- events ----

    /// Everything that happened since the last call. Use this or [`Hub::events`], not both.
    pub fn poll(&self) -> Vec<BusEvent> {
        match &*self.inner.events_rx.lock().unwrap() {
            Some(rx) => rx.try_iter().collect(),
            None => Vec::new(),
        }
    }

    /// Takes the event queue itself, to block on from a thread of your own. `None` the second time.
    pub fn events(&self) -> Option<mpsc::Receiver<BusEvent>> {
        self.inner.events_rx.lock().unwrap().take()
    }

    // ---- snapshots ----

    pub fn hosts(&self) -> Vec<HostInfo> {
        self.inner.slots.lock().unwrap().iter().map(|(key, slot)| Inner::host_info(key, slot)).collect()
    }

    pub fn plugins(&self) -> Vec<PluginInfo> {
        let plugins = self.inner.plugins.read().unwrap();
        plugins
            .values()
            .map(|e| PluginInfo {
                id: e.plugin.id.clone(),
                eco: e.plugin.eco.clone(),
                host: e.host.clone(),
                dir: e.plugin.dir.clone(),
                manifest: e.plugin.manifest.clone(),
                loaded: e.loaded,
                error: e.error.clone(),
            })
            .collect()
    }

    pub fn views(&self) -> Vec<ViewInfo> {
        self.inner.views()
    }

    pub fn commands(&self) -> Vec<CommandInfo> {
        self.inner.commands()
    }

    /// What could not be read when the project was opened (bad plugin.json, duplicate ids, bad hosts.json entries).
    pub fn problems(&self) -> Vec<String> {
        self.inner.problems.clone()
    }

    /// Looks for the runtime of every ecosystem the project uses. Runs each runtime's version command: waits.
    pub fn toolchains(&self) -> Vec<ToolchainStatus> {
        let ecos: BTreeSet<String> = self.inner.slots.lock().unwrap().values().map(|s| s.eco.clone()).collect();
        ecos.iter().map(|eco| self.inner.hosts_cfg.detect(eco)).collect()
    }

    // ---- for the UI thread: nothing here waits ----

    /// Marks a view open and renders it: a `Tree` event follows now and after every change, until `close_view`.
    pub fn open_view(&self, plugin: &str, view: &str) {
        self.inner.open.lock().unwrap().entry((plugin.to_string(), view.to_string())).or_default();
        self.inner.render_view(plugin, view);
    }

    pub fn close_view(&self, plugin: &str, view: &str) {
        self.inner.open.lock().unwrap().remove(&(plugin.to_string(), view.to_string()));
    }

    /// Sends `plugin.event`, then renders the view (a `Tree` event). `value`: `Value::Null` for a click.
    pub fn ui_event(&self, plugin: &str, view: &str, id: &str, kind: &str, value: Value) {
        let (me, plugin_id, view_id) = (self.inner.clone(), plugin.to_string(), view.to_string());
        let params = event_params(plugin, view, id, kind, value);
        self.inner.plugin_request(plugin, "plugin.event", params, self.inner.config.call_timeout, Box::new(move |result| {
            if let Err(e) = result {
                me.log(&plugin_id, "error", &format!("event failed: {e}"));
            }
            me.render_view(&plugin_id, &view_id);
        }));
    }

    /// Runs a command: a plugin's (routed to it) or the editor's own (`EditorServices::command_run`, called here).
    /// Failures arrive as an error `Log`.
    pub fn run_command(&self, command: &str) {
        let (me, name) = (self.inner.clone(), command.to_string());
        let report = move |result: RpcResult| {
            if let Err(e) = result {
                me.log("bus", "error", &format!("command `{name}` failed: {e}"));
            }
        };
        match self.inner.command_owner(command) {
            Some(owner) => {
                let params = json!({ "plugin": owner, "command": command });
                self.inner.plugin_request(&owner, "plugin.command", params, self.inner.config.call_timeout, Box::new(report));
            }
            None => report(self.inner.guarded(|s| s.command_run(command).map(|_| empty()))),
        }
    }

    /// Tells subscribed plugins about a change the editor made (`scene.changed`, `selection.changed`, or any topic).
    pub fn publish(&self, topic: &str, data: Value) {
        self.inner.publish(topic, data);
    }

    /// Makes a service of the editor process callable by plugins (`bus.call`) and by `call_service`.
    pub fn register_service(&self, service: &str, implementation: Arc<dyn LocalService>) {
        self.inner.local.write().unwrap().insert(service.to_string(), implementation);
    }

    /// Stops a host's process and starts it again, in the background. Also brings back a disabled host.
    pub fn restart_host(&self, host: &str) {
        let (me, key) = (self.inner.clone(), host.to_string());
        std::thread::spawn(move || {
            let conn = {
                let mut slots = me.slots.lock().unwrap();
                let Some(slot) = slots.get_mut(&key) else { return };
                slot.failures = 0;
                slot.conn.take()
            };
            if let Some(conn) = conn {
                me.stop_conn(&conn);
            }
            me.start_host(&key, false);
        });
    }

    /// Kills a host's process as a crash would (SIGKILL). The hub notices and restarts it.
    pub fn kill_host(&self, host: &str) {
        let conn = self.inner.slots.lock().unwrap().get(host).and_then(|s| s.conn.clone());
        if let Some(conn) = conn {
            conn.crash();
        }
    }

    /// Reloads a plugin in the background; a `Reload` event reports the outcome.
    pub fn reload(&self, plugin: &str) {
        let (me, id) = (self.inner.clone(), plugin.to_string());
        std::thread::spawn(move || me.reload(&id));
    }

    /// Turns the file watcher on or off: an edit under a plugin's folder reloads that plugin.
    pub fn watch(&self, on: bool) {
        if self.inner.watching.swap(on, Ordering::SeqCst) == on || !on {
            return;
        }
        let me = Arc::downgrade(&self.inner);
        let _ = std::thread::Builder::new().name("bus watcher".into()).spawn(move || Inner::watcher(me));
    }

    // ---- for tools and tests: these wait for the answer; keep them off the UI thread ----

    /// Waits until every host has started or failed to.
    pub fn wait_started(&self) {
        let mut done = self.inner.started.0.lock().unwrap();
        while !*done {
            done = self.inner.started.1.wait(done).unwrap();
        }
    }

    /// `plugin.render`: waits for the tree.
    pub fn render(&self, plugin: &str, view: &str) -> RpcResult {
        self.request(plugin, "plugin.render", json!({ "view": view })).and_then(tree_of)
    }

    /// `plugin.event`: waits until the plugin handled it. If the view is open a `Tree` event follows.
    pub fn event(&self, plugin: &str, view: &str, id: &str, kind: &str, value: Value) -> Result<(), BusError> {
        let params = event_params(plugin, view, id, kind, value);
        self.inner.plugin_call(plugin, "plugin.event", params, self.inner.config.call_timeout)?;
        self.inner.render_view(plugin, view);
        Ok(())
    }

    /// Runs a command and waits for it.
    pub fn command(&self, command: &str) -> Result<(), BusError> {
        match self.inner.command_owner(command) {
            Some(owner) => self.request(&owner, "plugin.command", json!({ "command": command })).map(drop),
            None => self.inner.guarded(|s| s.command_run(command).map(|_| empty())).map(drop),
        }
    }

    /// Calls a service as the editor (no `uses` needed) and waits for the provider's answer.
    pub fn call_service(&self, service: &str, method: &str, params: Value) -> RpcResult {
        let (tx, rx) = mpsc::channel();
        self.inner.route_call(None, service, method, params, Box::new(move |r| drop(tx.send(r))));
        rx.recv().unwrap_or_else(|_| Err(BusError::unavailable("the provider went away")))
    }

    /// Any editor -> host method for one plugin (`plugin.saveState`, ...): `plugin` is added to `params`. Waits.
    pub fn request(&self, plugin: &str, method: &str, mut params: Value, ) -> RpcResult {
        params["plugin"] = plugin.into();
        self.inner.plugin_call(plugin, method, params, self.inner.config.call_timeout)
    }

    /// As [`Hub::request`] without waiting: the receiver gets the answer.
    pub fn request_async(&self, plugin: &str, method: &str, mut params: Value) -> mpsc::Receiver<RpcResult> {
        let (tx, rx) = mpsc::channel();
        params["plugin"] = plugin.into();
        self.inner.plugin_request(plugin, method, params, self.inner.config.call_timeout, Box::new(move |r| drop(tx.send(r))));
        rx
    }

    /// `host.ping` to the host of a plugin: how long the answer took.
    pub fn ping(&self, plugin: &str) -> Result<Duration, BusError> {
        let started = Instant::now();
        self.inner.call(&*self.inner.conn_of(plugin)?, "host.ping", empty(), self.inner.config.ping_timeout)?;
        Ok(started.elapsed())
    }

    /// Reloads a plugin as the contract says (shared: saveState, reload, restoreState; per-plugin: build, saveState,
    /// new process, restoreState, old process shut down) and waits for the outcome.
    pub fn reload_plugin(&self, plugin: &str) -> ReloadReport {
        self.inner.reload(plugin)
    }

    /// `host.shutdown` to every host, a grace period, then a kill. Waits (at most about twice the grace period).
    /// Returns what each host did; empty when the hub was already shut down. Also runs when the hub is dropped.
    pub fn shutdown(&self) -> Vec<ShutdownReport> {
        if self.inner.shutting_down.swap(true, Ordering::SeqCst) {
            return Vec::new();
        }
        self.inner.watching.store(false, Ordering::SeqCst);
        let running: Vec<(String, Arc<HostConn>)> = {
            let mut slots = self.inner.slots.lock().unwrap();
            slots.iter_mut().filter_map(|(key, slot)| {
                slot.status = HostStatus::Stopped;
                slot.conn.take().map(|c| (key.clone(), c))
            }).collect()
        };
        let reports = std::thread::scope(|scope| {
            let handles: Vec<_> = running
                .iter()
                .map(|(key, conn)| {
                    let inner = &self.inner;
                    scope.spawn(move || ShutdownReport { host: key.clone(), exit_code: inner.stop_conn(conn) })
                })
                .collect();
            handles.into_iter().filter_map(|h| h.join().ok()).collect()
        });
        // Anything still alive (a host that was starting, a process being replaced).
        let rest: Vec<Arc<HostConn>> = self.inner.conns.lock().unwrap().iter().filter_map(Weak::upgrade).collect();
        for conn in rest {
            conn.closing.store(true, Ordering::SeqCst);
            conn.kill();
            conn.fail_all();
        }
        for key in self.inner.slots.lock().unwrap().keys() {
            self.inner.emit(BusEvent::HostStatus { host: key.clone(), status: HostStatus::Stopped, runtime: String::new(), pid: None });
        }
        reports
    }
}

impl Drop for Hub {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn event_params(plugin: &str, view: &str, id: &str, kind: &str, value: Value) -> Value {
    let mut params = json!({ "plugin": plugin, "view": view, "id": id, "kind": kind });
    if !value.is_null() {
        params["value"] = value;
    }
    params
}
