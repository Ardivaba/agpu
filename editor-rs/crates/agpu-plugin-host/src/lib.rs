//! The editor's plugin host: WebAssembly components on Wasmtime, bound to `wit/agpu-editor.wit`.
//!
//! - [`Host`]: the engine and the linker, one per editor.
//! - [`Plugin`]: one plugin as a WebAssembly component: its manifest (`agpu.toml`), its store with a fuel and a memory
//!   budget, and the instance. A trap or a hang disables that plugin and nothing else. [`Plugin::reload`] swaps in a
//!   new build and carries the plugin's state over; when the new build cannot be loaded, the old instance keeps running.
//! - [`native::NativePlugin`]: the same plugin API with the plugin as a native child process on a pipe.
//! - [`AnyPlugin`]: either of the two behind one set of calls.
//! - [`Builder`], [`Watcher`], [`DevLoop`]: the edit loop: watch the sources, run cargo, reload.
use std::collections::BTreeMap;
use std::fmt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde::Deserialize;
use wasmtime::component::{Component, HasSelf, Linker, ResourceTable};
use wasmtime::{Config, Engine, OptLevel, Store, StoreLimits, StoreLimitsBuilder, Trap};
use wasmtime_wasi::p2::pipe::MemoryOutputPipe;
use wasmtime_wasi::{WasiCtx, WasiCtxView, WasiView};

pub mod bus;
pub mod native;
pub use native::NativePlugin;

pub mod bindings {
    wasmtime::component::bindgen!({ path: "../../wit", world: "tool" });
}
use agpu_plugin_sdk::wire;
use bindings::agpu::editor::ui as wit_ui;

// ------------------------------------------------------------------ manifest

/// `agpu.toml`, beside the plugin's `Cargo.toml`.
#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    pub plugin: PluginInfo,
    #[serde(default)]
    pub capabilities: CapabilityList,
    #[serde(default)]
    pub limits: Limits,
    #[serde(default)]
    pub services: ServiceList,
}

/// Services on the bus: what this plugin offers other plugins, and which of theirs it calls.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct ServiceList {
    #[serde(default)]
    pub provides: Vec<String>,
    #[serde(default)]
    pub uses: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PluginInfo {
    pub name: String,
    #[serde(default)]
    pub version: String,
    /// "rust" (the default) or "python": which extension host runs it on the bus.
    #[serde(default)]
    pub runtime: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct CapabilityList {
    /// "read" and / or "write"
    #[serde(default)]
    pub scene: Vec<String>,
    /// "read": files of the project
    #[serde(default)]
    pub assets: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Limits {
    /// The fuel one call into the plugin may burn. A call that runs out is a hang: the plugin is disabled.
    #[serde(default = "default_fuel")]
    pub fuel_per_call: u64,
    #[serde(default = "default_memory")]
    pub memory_mb: u64,
    /// Native plugins: a call that has not answered after this long is a hang, and the process is killed.
    #[serde(default = "default_timeout")]
    pub call_timeout_ms: u64,
}

fn default_fuel() -> u64 {
    50_000_000
}
fn default_memory() -> u64 {
    64
}
fn default_timeout() -> u64 {
    2000
}
impl Default for Limits {
    fn default() -> Self {
        Limits { fuel_per_call: default_fuel(), memory_mb: default_memory(), call_timeout_ms: default_timeout() }
    }
}

impl Manifest {
    pub fn read(plugin_dir: &Path) -> Result<Manifest, String> {
        let path = plugin_dir.join("agpu.toml");
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        toml::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))
    }

    pub fn can(&self, capability: &str) -> bool {
        match capability {
            "scene.read" => self.capabilities.scene.iter().any(|c| c == "read"),
            "scene.write" => self.capabilities.scene.iter().any(|c| c == "write"),
            "assets.read" => self.capabilities.assets.iter().any(|c| c == "read"),
            _ => false,
        }
    }
}

// ------------------------------------------------------------------ what plugins reach in the editor

/// The scene as plugins see it. The editor implements it over its scene model.
pub trait SceneAccess: Send {
    fn entity_names(&self) -> Vec<String>;
    fn rename_entity(&mut self, index: u32, name: &str) -> Result<(), String>;
}

/// A scene read from a scene JSON file (the `entities[].name` of `scene.json`): what the spikes use.
/// The C API has no entity query; `sg_game_get_scene_json` returns the same document from a running game.
pub struct SceneFile {
    pub names: Vec<String>,
}

impl SceneFile {
    pub fn from_json(json: &str) -> Result<SceneFile, String> {
        let doc: serde_json::Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
        let entities = doc.get("entities").and_then(|e| e.as_array()).ok_or("the scene has no entities array")?;
        Ok(SceneFile { names: entities.iter().map(|e| e.get("name").and_then(|n| n.as_str()).unwrap_or("(unnamed)").to_string()).collect() })
    }

    pub fn load(path: &Path) -> Result<SceneFile, String> {
        SceneFile::from_json(&std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?)
    }
}

impl SceneAccess for SceneFile {
    fn entity_names(&self) -> Vec<String> {
        self.names.clone()
    }
    fn rename_entity(&mut self, index: u32, name: &str) -> Result<(), String> {
        let slot = self.names.get_mut(index as usize).ok_or_else(|| format!("no entity {index}"))?;
        *slot = name.to_string();
        Ok(())
    }
}

pub type SharedScene = Arc<Mutex<dyn SceneAccess>>;

/// What the editor offers its plugins. Both transports answer a plugin's host calls from here, after checking the
/// capability in its manifest.
#[derive(Clone)]
pub struct Services {
    pub scene: SharedScene,
    /// The project folder `assets.read` reads from.
    pub assets_root: Option<PathBuf>,
}

impl Services {
    pub fn new(scene: SharedScene) -> Services {
        Services { scene, assets_root: None }
    }

    pub fn entity_names(&self, manifest: &Manifest) -> Result<Vec<String>, String> {
        if !manifest.can("scene.read") {
            return Err("scene.read is not granted in agpu.toml".into());
        }
        Ok(self.scene.lock().unwrap().entity_names())
    }

    pub fn rename_entity(&self, manifest: &Manifest, index: u32, name: &str) -> Result<(), String> {
        if !manifest.can("scene.write") {
            return Err("scene.write is not granted in agpu.toml".into());
        }
        self.scene.lock().unwrap().rename_entity(index, name)
    }

    pub fn read_asset(&self, manifest: &Manifest, path: &str) -> Result<Vec<u8>, String> {
        if !manifest.can("assets.read") {
            return Err("assets.read is not granted in agpu.toml".into());
        }
        let root = self.assets_root.as_ref().ok_or("no project is open")?;
        let relative = Path::new(path);
        if relative.is_absolute() || relative.components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
            return Err(format!("{path}: a path inside the project, without `..`"));
        }
        std::fs::read(root.join(relative)).map_err(|e| format!("{path}: {e}"))
    }
}
/// Lines the plugin logged (and what it wrote to stdout / stderr, a panic message included).
pub type SharedLog = Arc<Mutex<Vec<String>>>;

// ------------------------------------------------------------------ the UI tree

/// A plugin's panel, as the host renders it: the flat WIT list turned back into a tree and checked.
#[derive(Debug, Clone, PartialEq)]
pub enum UiNode {
    Column(Vec<UiNode>),
    Row(Vec<UiNode>),
    Label(String),
    Button { id: String, text: String },
}

const MAX_NODES: usize = 20_000;

impl UiNode {
    /// From the nested JSON the bus carries: {"type": "column", "children": [...]}.
    pub fn from_json(value: &serde_json::Value) -> Result<UiNode, String> {
        fn build(value: &serde_json::Value, budget: &mut usize) -> Result<UiNode, String> {
            *budget = budget.checked_sub(1).ok_or(format!("the tree has more than {MAX_NODES} nodes"))?;
            let text = |key: &str| value.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let children = |budget: &mut usize| value.get("children").and_then(|c| c.as_array()).map(|c| c.iter().map(|v| build(v, budget)).collect::<Result<Vec<_>, _>>()).unwrap_or(Ok(Vec::new()));
            match value.get("type").and_then(|t| t.as_str()) {
                Some("column") => Ok(UiNode::Column(children(budget)?)),
                Some("row") => Ok(UiNode::Row(children(budget)?)),
                Some("label") => Ok(UiNode::Label(text("text"))),
                Some("button") => Ok(UiNode::Button { id: text("id"), text: text("text") }),
                other => Err(format!("an unknown widget {other:?}")),
            }
        }
        build(value, &mut MAX_NODES.clone())
    }

    /// From the flat list a plugin returned (either transport), checked: node 0 is the root, every other node has one parent before it.
    pub fn from_flat(nodes: &[wire::Node]) -> Result<UiNode, String> {
        if nodes.is_empty() {
            return Err("the tree is empty".into());
        }
        if nodes.len() > MAX_NODES {
            return Err(format!("the tree has {} nodes (the limit is {MAX_NODES})", nodes.len()));
        }
        let mut used = vec![false; nodes.len()];
        Self::build(nodes, 0, &mut used)
    }

    fn build(nodes: &[wire::Node], index: usize, used: &mut [bool]) -> Result<UiNode, String> {
        let node = &nodes[index];
        let mut children = Vec::with_capacity(node.children.len());
        for &child in &node.children {
            let child = child as usize;
            // a child comes after its parent and belongs to one parent: a tree, never a cycle
            if child <= index || child >= nodes.len() || used[child] {
                return Err(format!("node {index} names child {child}, which is not a node after it that is still free"));
            }
            used[child] = true;
            children.push(Self::build(nodes, child, used)?);
        }
        Ok(match &node.widget {
            wire::Widget::Column => UiNode::Column(children),
            wire::Widget::Row => UiNode::Row(children),
            wire::Widget::Label(text) => UiNode::Label(text.clone()),
            wire::Widget::Button(b) => UiNode::Button { id: b.id.clone(), text: b.text.clone() },
        })
    }

    fn from_wit(nodes: Vec<wit_ui::Node>) -> Result<UiNode, String> {
        let flat: Vec<wire::Node> = nodes
            .into_iter()
            .map(|n| wire::Node {
                widget: match n.widget {
                    wit_ui::Widget::Column => wire::Widget::Column,
                    wit_ui::Widget::Row => wire::Widget::Row,
                    wit_ui::Widget::Label(text) => wire::Widget::Label(text),
                    wit_ui::Widget::Button(b) => wire::Widget::Button(wire::Button { id: b.id, text: b.text }),
                },
                children: n.children,
            })
            .collect();
        UiNode::from_flat(&flat)
    }

    pub fn count(&self) -> usize {
        match self {
            UiNode::Column(children) | UiNode::Row(children) => 1 + children.iter().map(|c| c.count()).sum::<usize>(),
            _ => 1,
        }
    }

    /// The tree as indented text (the headless view of a panel).
    pub fn to_text(&self) -> String {
        let mut out = String::new();
        self.write(&mut out, 0);
        out
    }

    fn write(&self, out: &mut String, depth: usize) {
        out.push_str(&"  ".repeat(depth));
        match self {
            UiNode::Column(children) | UiNode::Row(children) => {
                out.push_str(if matches!(self, UiNode::Column(_)) { "column\n" } else { "row\n" });
                for child in children {
                    child.write(out, depth + 1);
                }
            }
            UiNode::Label(text) => out.push_str(&format!("label \"{text}\"\n")),
            UiNode::Button { id, text } => out.push_str(&format!("button #{id} \"{text}\"\n")),
        }
    }
}

// ------------------------------------------------------------------ the host

/// What compiles a component to machine code when it is loaded.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Compiler {
    /// Cranelift without optimisation: the fastest load of the two Cranelift settings; plugin code runs slower.
    CraneliftFast,
    /// Cranelift optimising for speed (Wasmtime's default).
    CraneliftSpeed,
    /// Winch, Wasmtime's single-pass baseline compiler.
    Winch,
}

pub struct Host {
    engine: Engine,
    linker: Linker<State>,
    pub compiler: Compiler,
}

struct State {
    wasi: WasiCtx,
    table: ResourceTable,
    limits: StoreLimits,
    manifest: Manifest,
    services: Services,
    log: SharedLog,
}

impl WasiView for State {
    fn ctx(&mut self) -> WasiCtxView<'_> {
        WasiCtxView { ctx: &mut self.wasi, table: &mut self.table }
    }
}

impl bindings::ToolImports for State {
    fn log(&mut self, message: String) {
        self.log.lock().unwrap().push(message);
    }
}

impl wit_ui::Host for State {}

impl bindings::agpu::editor::scene::Host for State {
    fn entity_names(&mut self) -> Result<Vec<String>, String> {
        self.services.entity_names(&self.manifest)
    }

    fn rename_entity(&mut self, index: u32, name: String) -> Result<(), String> {
        self.services.rename_entity(&self.manifest, index, &name)
    }
}

impl bindings::agpu::editor::assets::Host for State {
    fn read(&mut self, path: String) -> Result<Vec<u8>, String> {
        self.services.read_asset(&self.manifest, &path)
    }
}

impl Host {
    pub fn new(compiler: Compiler) -> Result<Host, String> {
        let mut config = Config::new();
        config.wasm_component_model(true);
        config.consume_fuel(true);
        match compiler {
            Compiler::CraneliftFast => {
                config.cranelift_opt_level(OptLevel::None);
            }
            Compiler::CraneliftSpeed => {
                config.cranelift_opt_level(OptLevel::Speed);
            }
            Compiler::Winch => {
                config.strategy(wasmtime::Strategy::Winch);
            }
        }
        let engine = Engine::new(&config).map_err(|e| format!("{e:#}"))?;
        let mut linker = Linker::<State>::new(&engine);
        // WASI 0.2 for the plugin's std (clocks, random, stdio into the log); the context below grants no files,
        // no environment and no network.
        wasmtime_wasi::p2::add_to_linker_sync(&mut linker).map_err(|e| format!("{e:#}"))?;
        bindings::Tool::add_to_linker::<State, HasSelf<State>>(&mut linker, |state| state).map_err(|e| format!("{e:#}"))?;
        Ok(Host { engine, linker, compiler })
    }
}

// ------------------------------------------------------------------ a plugin

#[derive(Debug, Clone, PartialEq)]
pub enum PluginError {
    /// The plugin was stopped earlier and has not been reloaded since.
    Disabled(String),
    /// This call stopped it: it ran out of fuel (a hang), trapped (a panic, out of memory) or returned a bad tree.
    Stopped(String),
}

impl fmt::Display for PluginError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PluginError::Disabled(why) => write!(f, "disabled: {why}"),
            PluginError::Stopped(why) => write!(f, "stopped: {why}"),
        }
    }
}

struct Live {
    store: Store<State>,
    tool: bindings::Tool,
    stdio: MemoryOutputPipe,
    /// How much of the plugin's stdout / stderr is in the log already.
    stdio_seen: usize,
}

/// The parts of one reload, in milliseconds.
#[derive(Debug, Clone, Copy, Default)]
pub struct SwapTimes {
    /// WebAssembly: reading the .wasm and compiling it to machine code. Native: copying the library, starting the
    /// process and loading it.
    pub compile_ms: f64,
    /// save-state on the old instance, instantiating the new one, init and restore-state.
    pub swap_ms: f64,
    pub state_bytes: usize,
}

pub struct Plugin {
    pub dir: PathBuf,
    pub manifest: Manifest,
    /// How many builds have been swapped in (1 after the first load).
    pub generation: u32,
    live: Option<Live>,
    disabled: Option<String>,
    services: Services,
    pub log: SharedLog,
}

impl Plugin {
    /// Loads the manifest from `plugin_dir` and the component from `wasm`, and calls `init`.
    pub fn load(host: &Host, plugin_dir: &Path, wasm: &Path, services: Services) -> Result<Plugin, String> {
        let manifest = Manifest::read(plugin_dir)?;
        let log: SharedLog = Arc::default();
        let component = Component::from_file(&host.engine, wasm).map_err(|e| format!("{e:#}"))?;
        let mut live = instantiate(host, &component, &manifest, &services, &log)?;
        call(&mut live, &manifest, &log, |tool, store| tool.call_init(store))?;
        Ok(Plugin { dir: plugin_dir.to_path_buf(), manifest, generation: 1, live: Some(live), disabled: None, services, log })
    }

    pub fn disabled(&self) -> Option<&str> {
        self.disabled.as_deref()
    }

    fn run<T>(&mut self, f: impl FnOnce(&bindings::Tool, &mut Store<State>) -> wasmtime::Result<T>) -> Result<T, PluginError> {
        let Some(live) = self.live.as_mut() else {
            return Err(PluginError::Disabled(self.disabled.clone().unwrap_or_default()));
        };
        match call(live, &self.manifest, &self.log, f) {
            Ok(value) => Ok(value),
            Err(why) => {
                // a store that trapped is not entered again: the instance goes, the plugin stays listed as disabled
                self.live = None;
                self.disabled = Some(why.clone());
                Err(PluginError::Stopped(why))
            }
        }
    }

    /// The plugin's panel.
    pub fn render(&mut self) -> Result<UiNode, PluginError> {
        let nodes = self.run(|tool, store| tool.call_render(store))?;
        UiNode::from_wit(nodes).map_err(|why| {
            self.live = None;
            self.disabled = Some(format!("render returned a bad tree: {why}"));
            PluginError::Stopped(self.disabled.clone().unwrap())
        })
    }

    /// The user used the widget with this id.
    pub fn event(&mut self, id: &str) -> Result<(), PluginError> {
        self.run(|tool, store| tool.call_on_event(store, id))
    }

    /// Swaps in a new build: save-state on the running instance, a new instance from `wasm`, init, restore-state.
    /// On any failure (the file does not load, the new instance traps) the running instance is left as it is.
    /// A disabled plugin comes back with this, without its state.
    pub fn reload(&mut self, host: &Host, wasm: &Path) -> Result<SwapTimes, String> {
        let manifest = Manifest::read(&self.dir)?;
        let start = Instant::now();
        let component = Component::from_file(&host.engine, wasm).map_err(|e| format!("{e:#}"))?;
        let compiled = Instant::now();

        // the old instance is only asked for its state: it stays usable if the new one fails
        let state = match self.live.as_mut() {
            Some(old) => match call(old, &self.manifest, &self.log, |tool, store| tool.call_save_state(store)) {
                Ok(bytes) => Some(bytes),
                Err(why) => {
                    self.live = None;
                    self.disabled = Some(format!("save-state: {why}"));
                    None
                }
            },
            None => None,
        };
        let mut new = instantiate(host, &component, &manifest, &self.services, &self.log)?;
        call(&mut new, &manifest, &self.log, |tool, store| tool.call_init(store)).map_err(|why| format!("init of the new build: {why}"))?;
        let state_bytes = state.as_ref().map_or(0, |s| s.len());
        if let Some(state) = state {
            call(&mut new, &manifest, &self.log, |tool, store| tool.call_restore_state(store, &state)).map_err(|why| format!("restore-state of the new build: {why}"))?;
        }
        self.live = Some(new);
        self.manifest = manifest;
        self.disabled = None;
        self.generation += 1;
        Ok(SwapTimes { compile_ms: ms(compiled - start), swap_ms: ms(compiled.elapsed()), state_bytes })
    }

    /// agpu.toml changed and the code did not: the running instance gets the new capabilities and limits.
    pub fn apply_manifest(&mut self) -> Result<(), String> {
        let manifest = Manifest::read(&self.dir)?;
        if let Some(live) = self.live.as_mut() {
            live.store.data_mut().manifest = manifest.clone();
            live.store.data_mut().limits = limits(&manifest);
        }
        self.manifest = manifest;
        Ok(())
    }
}

pub(crate) fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

fn limits(manifest: &Manifest) -> StoreLimits {
    StoreLimitsBuilder::new().memory_size((manifest.limits.memory_mb as usize) << 20).instances(64).tables(64).memories(16).build()
}

fn instantiate(host: &Host, component: &Component, manifest: &Manifest, services: &Services, log: &SharedLog) -> Result<Live, String> {
    let stdio = MemoryOutputPipe::new(64 << 10);
    let wasi = WasiCtx::builder().stdout(stdio.clone()).stderr(stdio.clone()).build();
    let state = State { wasi, table: ResourceTable::new(), limits: limits(manifest), manifest: manifest.clone(), services: services.clone(), log: log.clone() };
    let mut store = Store::new(&host.engine, state);
    store.limiter(|state| &mut state.limits);
    store.set_fuel(manifest.limits.fuel_per_call).map_err(|e| format!("{e:#}"))?;
    let tool = bindings::Tool::instantiate(&mut store, component, &host.linker).map_err(|e| format!("instantiate: {e:#}"))?;
    Ok(Live { store, tool, stdio, stdio_seen: 0 })
}

/// One call into the plugin with a fresh fuel budget. An error is the reason the plugin has to stop.
fn call<T>(live: &mut Live, manifest: &Manifest, log: &SharedLog, f: impl FnOnce(&bindings::Tool, &mut Store<State>) -> wasmtime::Result<T>) -> Result<T, String> {
    live.store.set_fuel(manifest.limits.fuel_per_call).map_err(|e| format!("{e:#}"))?;
    let result = f(&live.tool, &mut live.store);
    // what the plugin printed (a panic message goes to stderr) joins its log
    let printed = live.stdio.contents();
    let printed = String::from_utf8_lossy(&printed).into_owned();
    if printed.len() > live.stdio_seen {
        let mut log = log.lock().unwrap();
        for line in printed[live.stdio_seen..].lines() {
            log.push(format!("[stdio] {line}"));
        }
        live.stdio_seen = printed.len();
    }
    result.map_err(|e| match e.downcast_ref::<Trap>() {
        Some(Trap::OutOfFuel) => format!("ran out of fuel ({} units): the call did not return", manifest.limits.fuel_per_call),
        Some(trap) => {
            let panic = printed.lines().rev().find(|l| l.contains("panicked")).map(|l| format!(" ({})", l.trim())).unwrap_or_default();
            format!("trap: {trap}{panic}")
        }
        None => format!("{:#}", e).lines().next().unwrap_or("error").to_string(),
    })
}

// ------------------------------------------------------------------ either transport

/// How a plugin runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Transport {
    /// A WebAssembly component in the editor's process (Wasmtime): sandboxed, fuel and memory limits.
    Wasm,
    /// A native child process on a pipe: no sandbox, the whole ecosystem, a call timeout.
    Native,
}

pub enum AnyPlugin {
    Wasm(Plugin),
    Native(NativePlugin),
}

macro_rules! either {
    ($self:expr, $p:ident => $body:expr) => {
        match $self {
            AnyPlugin::Wasm($p) => $body,
            AnyPlugin::Native($p) => $body,
        }
    };
}

impl AnyPlugin {
    /// Loads a built plugin: `artifact` is the component (.wasm) or the plugin's dynamic library.
    pub fn load(host: &Host, builder: &Builder, transport: Transport, plugin_dir: &Path, artifact: &Path, services: Services) -> Result<AnyPlugin, String> {
        Ok(match transport {
            Transport::Wasm => AnyPlugin::Wasm(Plugin::load(host, plugin_dir, artifact, services)?),
            Transport::Native => AnyPlugin::Native(NativePlugin::load(&builder.runner, plugin_dir, artifact, services)?),
        })
    }
    pub fn transport(&self) -> Transport {
        match self {
            AnyPlugin::Wasm(_) => Transport::Wasm,
            AnyPlugin::Native(_) => Transport::Native,
        }
    }
    pub fn render(&mut self) -> Result<UiNode, PluginError> {
        either!(self, p => p.render())
    }
    pub fn event(&mut self, id: &str) -> Result<(), PluginError> {
        either!(self, p => p.event(id))
    }
    pub fn reload(&mut self, host: &Host, artifact: &Path) -> Result<SwapTimes, String> {
        match self {
            AnyPlugin::Wasm(p) => p.reload(host, artifact),
            AnyPlugin::Native(p) => p.reload(artifact),
        }
    }
    pub fn apply_manifest(&mut self) -> Result<(), String> {
        either!(self, p => p.apply_manifest())
    }
    pub fn disabled(&self) -> Option<&str> {
        either!(self, p => p.disabled())
    }
    pub fn generation(&self) -> u32 {
        either!(self, p => p.generation)
    }
    pub fn dir(&self) -> &Path {
        either!(self, p => &p.dir)
    }
    pub fn manifest(&self) -> &Manifest {
        either!(self, p => &p.manifest)
    }
    pub fn log(&self) -> SharedLog {
        either!(self, p => p.log.clone())
    }
}

// ------------------------------------------------------------------ building

/// Runs cargo for a plugin crate: `cargo build --target wasm32-wasip2` (a component) or `cargo build` (a native library).
pub struct Builder {
    /// The toolchain's bin folder (cargo, rustc): one that has the wasm32-wasip2 target.
    pub toolchain_bin: PathBuf,
    pub jobs: u32,
    /// One target folder for every plugin (shared dependencies are built once), or None for `<plugin>/target`.
    pub target_dir: Option<PathBuf>,
    pub extra_env: Vec<(String, String)>,
    /// Cargo features of the plugin crate to turn on.
    pub features: Vec<String>,
    /// `agpu-plugin-runner`, the process native plugins run in (default: beside the running executable).
    pub runner: PathBuf,
}

#[derive(Debug, Clone)]
pub struct BuildError {
    /// The compiler's messages.
    pub output: String,
}

impl Builder {
    /// `AGPU_PLUGIN_TOOLCHAIN` (a toolchain's bin folder), else the folder of `rustup which cargo --toolchain stable`:
    /// the first cargo on PATH may be one without the WebAssembly target (Homebrew's).
    pub fn detect() -> Result<Builder, String> {
        let toolchain_bin = match std::env::var_os("AGPU_PLUGIN_TOOLCHAIN") {
            Some(dir) => PathBuf::from(dir),
            None => {
                let out = Command::new("rustup").args(["which", "cargo", "--toolchain", "stable"]).output().map_err(|e| format!("rustup: {e}"))?;
                if !out.status.success() {
                    return Err(format!("rustup which cargo: {}", String::from_utf8_lossy(&out.stderr)));
                }
                PathBuf::from(String::from_utf8_lossy(&out.stdout).trim()).parent().ok_or("rustup printed no path")?.to_path_buf()
            }
        };
        let runner = std::env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join("agpu-plugin-runner"))).unwrap_or_else(|| PathBuf::from("agpu-plugin-runner"));
        Ok(Builder { toolchain_bin, jobs: 4, target_dir: None, extra_env: Vec::new(), features: Vec::new(), runner })
    }

    pub fn target_dir(&self, plugin_dir: &Path) -> PathBuf {
        self.target_dir.clone().unwrap_or_else(|| plugin_dir.join("target"))
    }

    /// Builds the crate in `plugin_dir` for a transport; returns the component or the dynamic library.
    pub fn build(&self, plugin_dir: &Path, transport: Transport) -> Result<PathBuf, BuildError> {
        let fail = |output: String| BuildError { output };
        let cargo_toml = std::fs::read_to_string(plugin_dir.join("Cargo.toml")).map_err(|e| fail(format!("Cargo.toml: {e}")))?;
        let doc: toml::Table = toml::from_str(&cargo_toml).map_err(|e| fail(format!("Cargo.toml: {e}")))?;
        let name = doc.get("package").and_then(|p| p.get("name")).and_then(|n| n.as_str()).ok_or_else(|| fail("Cargo.toml has no package.name".into()))?;
        let target_dir = self.target_dir(plugin_dir);
        let path = format!("{}:{}", self.toolchain_bin.display(), std::env::var("PATH").unwrap_or_default());
        let mut cmd = Command::new(self.toolchain_bin.join("cargo"));
        cmd.current_dir(plugin_dir).args(["build", "--message-format", "short", "-j", &self.jobs.to_string()]);
        if transport == Transport::Wasm {
            cmd.args(["--target", "wasm32-wasip2"]);
        }
        if !self.features.is_empty() {
            cmd.args(["--features", &self.features.join(",")]);
        }
        cmd.env("PATH", path)
            .env("RUSTC", self.toolchain_bin.join("rustc"))
            .env("CARGO_TARGET_DIR", &target_dir)
            .env_remove("RUSTUP_TOOLCHAIN")
            .env_remove("RUSTFLAGS")
            .env_remove("CARGO_ENCODED_RUSTFLAGS");
        for (k, v) in &self.extra_env {
            cmd.env(k, v);
        }
        let out = cmd.output().map_err(|e| fail(format!("cargo: {e}")))?;
        if !out.status.success() {
            return Err(fail(String::from_utf8_lossy(&out.stderr).into_owned()));
        }
        let lib = name.replace('-', "_");
        let artifact = match transport {
            Transport::Wasm => target_dir.join("wasm32-wasip2/debug").join(format!("{lib}.wasm")),
            Transport::Native => target_dir.join("debug").join(format!("{}{lib}.{}", std::env::consts::DLL_PREFIX, std::env::consts::DLL_EXTENSION)),
        };
        if !artifact.exists() {
            return Err(fail(format!("cargo succeeded but {} is missing (is the crate a cdylib?)", artifact.display())));
        }
        Ok(artifact)
    }
}

// ------------------------------------------------------------------ watching

/// Notices changes under a plugin's `src/`, and to its `Cargo.toml` and `agpu.toml`, by modification time and size.
/// Polled by the caller (the editor's frame loop, the test's loop): no thread, no platform API.
pub struct Watcher {
    dir: PathBuf,
    seen: BTreeMap<PathBuf, (SystemTime, u64)>,
    flat: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Change {
    None,
    /// Only agpu.toml: no build needed.
    Manifest,
    Sources,
}

impl Watcher {
    /// Also watches the files directly in the folder (a Python plugin's .py files).
    pub fn flat(plugin_dir: &Path) -> Watcher {
        let mut w = Watcher { dir: plugin_dir.to_path_buf(), seen: BTreeMap::new(), flat: true };
        w.seen = w.scan();
        w
    }

    pub fn new(plugin_dir: &Path) -> Watcher {
        let mut w = Watcher { dir: plugin_dir.to_path_buf(), seen: BTreeMap::new(), flat: false };
        w.seen = w.scan();
        w
    }

    fn scan(&self) -> BTreeMap<PathBuf, (SystemTime, u64)> {
        let mut found = BTreeMap::new();
        let mut note = |path: PathBuf| {
            if let Ok(meta) = std::fs::metadata(&path) {
                found.insert(path, (meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), meta.len()));
            }
        };
        note(self.dir.join("Cargo.toml"));
        note(self.dir.join("agpu.toml"));
        if self.flat {
            for entry in std::fs::read_dir(&self.dir).into_iter().flatten().flatten() {
                if entry.path().extension().is_some_and(|e| e == "py") {
                    note(entry.path());
                }
            }
        }
        let mut folders = vec![self.dir.join("src")];
        while let Some(folder) = folders.pop() {
            let Ok(entries) = std::fs::read_dir(&folder) else { continue };
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    folders.push(path);
                } else {
                    note(path);
                }
            }
        }
        found
    }

    pub fn poll(&mut self) -> Change {
        let now = self.scan();
        if now == self.seen {
            return Change::None;
        }
        let manifest = self.dir.join("agpu.toml");
        let only_manifest = now.len() == self.seen.len() && now.iter().all(|(path, stamp)| *path == manifest || self.seen.get(path) == Some(stamp));
        self.seen = now;
        if only_manifest { Change::Manifest } else { Change::Sources }
    }
}

// ------------------------------------------------------------------ the edit loop

/// What one pass of the loop did after a change.
#[derive(Debug, Clone)]
pub struct ReloadOutcome {
    /// None: the new build is live. Some: why it is not (the old instance kept running).
    pub error: Option<String>,
    pub build_ms: f64,
    pub swap: SwapTimes,
    pub manifest_only: bool,
}

/// A plugin under development: its sources are watched, a change is built and swapped in.
pub struct DevLoop {
    pub plugin: AnyPlugin,
    pub watcher: Watcher,
}

impl DevLoop {
    /// Builds the plugin in `plugin_dir` and loads it.
    pub fn start(host: &Host, builder: &Builder, transport: Transport, plugin_dir: &Path, services: Services) -> Result<DevLoop, String> {
        let watcher = Watcher::new(plugin_dir);
        let artifact = builder.build(plugin_dir, transport).map_err(|e| e.output)?;
        let plugin = AnyPlugin::load(host, builder, transport, plugin_dir, &artifact, services)?;
        Ok(DevLoop { plugin, watcher })
    }

    /// Call often. When the sources changed: builds (this blocks for the build) and reloads.
    pub fn poll(&mut self, host: &Host, builder: &Builder) -> Option<ReloadOutcome> {
        match self.watcher.poll() {
            Change::None => None,
            Change::Manifest => Some(ReloadOutcome { error: self.plugin.apply_manifest().err(), build_ms: 0.0, swap: SwapTimes::default(), manifest_only: true }),
            Change::Sources => {
                let start = Instant::now();
                let built = builder.build(self.plugin.dir(), self.plugin.transport());
                let build_ms = ms(start.elapsed());
                Some(match built {
                    Err(e) => ReloadOutcome { error: Some(format!("build failed:\n{}", e.output.trim_end())), build_ms, swap: SwapTimes::default(), manifest_only: false },
                    Ok(artifact) => match self.plugin.reload(host, &artifact) {
                        Ok(swap) => ReloadOutcome { error: None, build_ms, swap, manifest_only: false },
                        Err(why) => ReloadOutcome { error: Some(why), build_ms, swap: SwapTimes::default(), manifest_only: false },
                    },
                })
            }
        }
    }
}
