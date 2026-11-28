//! The bus, editor side, in its simplest form: the hub every extension host connects to.
//!
//! One Unix socket; each plugin process connects once. Messages are JSON, one per line, shaped like JSON-RPC 2.0:
//! requests with an id, responses with the same id, notifications without. The editor calls plugins
//! (`plugin.render`, ...); plugins call the editor's services (`scene.entityNames`, `editor.log`) and each other's
//! (`text-tools.shout`): the hub looks up who provides the service and forwards the request and its answer, so
//! plugins never connect to each other and need not share a language.
//!
//! This spike's hub is synchronous: [`Hub::request`] sends and then serves every connection until its answer is in,
//! which is what lets a plugin, while it answers the editor, call a second plugin through the editor. The real one is
//! an async router; the messages are the same.
use crate::{Manifest, Services, SharedLog, UiNode, ms};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

/// How a plugin's process is started.
#[derive(Clone)]
pub enum Launch {
    /// `agpu-plugin-runner <library>`: a Rust plugin built as a native library.
    Rust { runner: PathBuf, library: PathBuf },
    /// `python3 agpu_host.py <plugin folder>`.
    Python { python: PathBuf, host_script: PathBuf },
}

struct Peer {
    serial: u64,
    child: Child,
    to_plugin: UnixStream,
    /// The private copy of a Rust plugin's library this process runs.
    library: Option<PathBuf>,
}

impl Drop for Peer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(library) = &self.library {
            let _ = std::fs::remove_file(library);
        }
    }
}

pub struct BusPlugin {
    pub dir: PathBuf,
    pub manifest: Manifest,
    pub generation: u32,
    peer: Option<Peer>,
    pub disabled: Option<String>,
}

/// A plugin on the hub, by its index.
pub type PluginId = usize;

pub struct Hub {
    pub socket: PathBuf,
    listener: UnixListener,
    plugins: Vec<BusPlugin>,
    incoming: Receiver<(u64, Option<Value>)>,
    sender: Sender<(u64, Option<Value>)>,
    services: Services,
    next_serial: u64,
    next_id: u64,
    /// Requests forwarded to a provider: (provider's serial, the hub's id) -> (caller's serial, the caller's id).
    forwards: HashMap<(u64, u64), (u64, Value)>,
    pub log: SharedLog,
    pub timeout: Duration,
}

impl Hub {
    pub fn new(services: Services) -> Result<Hub, String> {
        let socket = std::env::temp_dir().join(format!("agpu-bus-{}.sock", std::process::id()));
        let _ = std::fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket).map_err(|e| format!("{}: {e}", socket.display()))?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let (sender, incoming) = channel();
        Ok(Hub { socket, listener, plugins: Vec::new(), incoming, sender, services, next_serial: 0, next_id: 0, forwards: HashMap::new(), log: SharedLog::default(), timeout: Duration::from_secs(2) })
    }

    pub fn plugin(&self, id: PluginId) -> &BusPlugin {
        &self.plugins[id]
    }

    pub fn pid(&self, id: PluginId) -> Option<u32> {
        self.plugins[id].peer.as_ref().map(|p| p.child.id())
    }

    /// Starts a plugin's process, waits for it to connect, and calls `plugin.init`.
    pub fn start(&mut self, plugin_dir: &Path, launch: &Launch) -> Result<PluginId, String> {
        let manifest = Manifest::read(plugin_dir)?;
        let peer = self.spawn(plugin_dir, launch, 1)?;
        self.plugins.push(BusPlugin { dir: plugin_dir.to_path_buf(), manifest, generation: 1, peer: Some(peer), disabled: None });
        let id = self.plugins.len() - 1;
        self.request(id, "plugin.init", Value::Null).map_err(|why| format!("init: {why}"))?;
        Ok(id)
    }

    fn spawn(&mut self, plugin_dir: &Path, launch: &Launch, generation: u32) -> Result<Peer, String> {
        let (mut command, library) = match launch {
            Launch::Rust { runner, library } => {
                // a private copy: cargo replaces the built file while this process has it mapped
                let live = library.with_file_name(format!("{}.bus-{}-{}-{generation}.dylib", library.file_stem().and_then(|s| s.to_str()).unwrap_or("plugin"), std::process::id(), self.plugins.len()));
                std::fs::copy(library, &live).map_err(|e| format!("{}: {e}", library.display()))?;
                let mut command = Command::new(runner);
                command.arg(&live);
                (command, Some(live))
            }
            Launch::Python { python, host_script } => {
                let mut command = Command::new(python);
                command.arg(host_script).arg(plugin_dir).env("PYTHONDONTWRITEBYTECODE", "1");
                (command, None)
            }
        };
        let mut child = command.env("AGPU_BUS", &self.socket).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("starting the plugin: {e}"))?;
        // what the process prints joins the log
        for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn std::io::Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn std::io::Read + Send>)].into_iter().flatten() {
            let log = self.log.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(stream).lines().map_while(Result::ok) {
                    log.lock().unwrap().push(format!("[stdio] {line}"));
                }
            });
        }
        // it connects back: the next connection on the socket is this process (plugins are started one at a time)
        let deadline = Instant::now() + Duration::from_secs(10);
        let stream = loop {
            match self.listener.accept() {
                Ok((stream, _)) => break stream,
                Err(_) if Instant::now() < deadline && child.try_wait().ok().flatten().is_none() => std::thread::sleep(Duration::from_millis(1)),
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    std::thread::sleep(Duration::from_millis(20));
                    let said = self.log.lock().unwrap().iter().rev().take(3).cloned().collect::<Vec<_>>().join(" / ");
                    return Err(format!("the plugin's process did not connect to the bus ({said})"));
                }
            }
        };
        stream.set_nonblocking(false).map_err(|e| e.to_string())?;
        self.next_serial += 1;
        let serial = self.next_serial;
        let reader = stream.try_clone().map_err(|e| e.to_string())?;
        let sender = self.sender.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(reader).lines().map_while(Result::ok) {
                if let Ok(message) = serde_json::from_str::<Value>(&line) {
                    if sender.send((serial, Some(message))).is_err() {
                        return;
                    }
                }
            }
            let _ = sender.send((serial, None)); // the connection closed
        });
        Ok(Peer { serial, child, to_plugin: stream, library })
    }

    fn by_serial(&self, serial: u64) -> Option<PluginId> {
        self.plugins.iter().position(|p| p.peer.as_ref().is_some_and(|peer| peer.serial == serial))
    }

    fn write(&mut self, serial: u64, message: &Value) -> bool {
        let Some(id) = self.by_serial(serial) else { return false };
        let mut line = message.to_string();
        line.push('\n');
        self.plugins[id].peer.as_mut().unwrap().to_plugin.write_all(line.as_bytes()).is_ok()
    }

    fn disable(&mut self, id: PluginId, why: &str) {
        let plugin = &mut self.plugins[id];
        if let Some(peer) = plugin.peer.take() {
            // whoever waits for an answer from this process gets an error instead
            let waiting: Vec<(u64, u64)> = self.forwards.keys().filter(|(serial, _)| *serial == peer.serial).cloned().collect();
            let name = plugin.manifest.plugin.name.clone();
            plugin.disabled = Some(why.to_string());
            drop(peer);
            for key in waiting {
                if let Some((caller, caller_id)) = self.forwards.remove(&key) {
                    self.write(caller, &json!({ "id": caller_id, "error": { "message": format!("{name} stopped: {why}") } }));
                }
            }
        }
    }

    /// A message from a plugin that is not the answer being waited for: a call of an editor service, a call of
    /// another plugin's service (forwarded), or the answer to a forwarded call (passed back).
    fn serve(&mut self, serial: u64, message: Value) {
        let Some(from) = self.by_serial(serial) else { return };
        let id = message.get("id").cloned();
        let Some(method) = message.get("method").and_then(Value::as_str) else {
            // an answer: to a call this hub forwarded for another plugin?
            if let Some(key) = id.as_ref().and_then(Value::as_u64) {
                if let Some((caller, caller_id)) = self.forwards.remove(&(serial, key)) {
                    let mut reply = message.clone();
                    reply["id"] = caller_id;
                    self.write(caller, &reply);
                }
            }
            return;
        };
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        let manifest = self.plugins[from].manifest.clone();
        let result: Result<Value, String> = match method {
            "editor.log" => {
                self.log.lock().unwrap().push(params.get("message").and_then(Value::as_str).unwrap_or("").to_string());
                Ok(Value::Null)
            }
            "scene.entityNames" => self.services.entity_names(&manifest).map(|names| json!(names)),
            "scene.renameEntity" => self
                .services
                .rename_entity(&manifest, params.get("index").and_then(Value::as_u64).unwrap_or(u64::MAX) as u32, params.get("name").and_then(Value::as_str).unwrap_or(""))
                .map(|_| Value::Null),
            _ => {
                // "<service>.<method>": some plugin's service
                let service = method.rsplit_once('.').map_or(method, |(service, _)| service);
                let provider = self.plugins.iter().position(|p| p.peer.is_some() && p.manifest.services.provides.iter().any(|s| s == service));
                match provider {
                    _ if !manifest.services.uses.iter().any(|s| s == service) => Err(format!("{service} is not listed under [services] uses in agpu.toml")),
                    None => Err(format!("no running plugin provides {service}")),
                    Some(provider) => {
                        let provider_serial = self.plugins[provider].peer.as_ref().unwrap().serial;
                        self.next_id += 1;
                        let hub_id = self.next_id;
                        if let Some(caller_id) = id.clone() {
                            self.forwards.insert((provider_serial, hub_id), (serial, caller_id));
                        }
                        self.write(provider_serial, &json!({ "id": hub_id, "method": method, "params": params }));
                        return; // the provider's answer is passed back when it comes
                    }
                }
            }
        };
        if let Some(id) = id {
            let reply = match result {
                Ok(value) => json!({ "id": id, "result": value }),
                Err(why) => json!({ "id": id, "error": { "message": why } }),
            };
            self.write(serial, &reply);
        }
    }

    /// Serves whatever the plugins sent without waiting (call once a frame).
    pub fn pump(&mut self) {
        while let Ok((serial, message)) = self.incoming.try_recv() {
            match message {
                Some(message) => self.serve(serial, message),
                None => {
                    if let Some(id) = self.by_serial(serial) {
                        self.disable(id, "its process ended");
                    }
                }
            }
        }
    }

    /// A request from the editor to a plugin. While it waits, the calls of every plugin are served. A plugin that
    /// does not answer in time is killed and disabled; so is one whose process ends.
    pub fn request(&mut self, id: PluginId, method: &str, params: Value) -> Result<Value, String> {
        let Some(serial) = self.plugins[id].peer.as_ref().map(|p| p.serial) else {
            return Err(format!("disabled: {}", self.plugins[id].disabled.clone().unwrap_or_default()));
        };
        self.request_peer(serial, method, params).map_err(|(why, fatal)| {
            if fatal {
                self.disable(id, &why);
            }
            why
        })
    }

    /// (the error, whether the plugin has to stop)
    fn request_peer(&mut self, serial: u64, method: &str, params: Value) -> Result<Value, (String, bool)> {
        self.next_id += 1;
        let request_id = self.next_id;
        if !self.write(serial, &json!({ "id": request_id, "method": method, "params": params })) {
            return Err(("its process ended".into(), true));
        }
        let deadline = Instant::now() + self.timeout;
        loop {
            match self.incoming.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok((from, Some(message))) => {
                    if from == serial && message.get("method").is_none() && message.get("id").and_then(Value::as_u64) == Some(request_id) {
                        return match message.get("error") {
                            Some(error) => Err((error.get("message").and_then(Value::as_str).unwrap_or("error").to_string(), false)),
                            None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
                        };
                    }
                    self.serve(from, message);
                }
                Ok((from, None)) if from == serial => {
                    std::thread::sleep(Duration::from_millis(20));
                    let panic = self.log.lock().unwrap().iter().rev().take(8).find(|l| l.contains("panicked") || l.contains("Error")).cloned().unwrap_or_default();
                    return Err((format!("its process ended {panic}").trim().to_string(), true));
                }
                Ok((from, None)) => {
                    if let Some(other) = self.by_serial(from) {
                        self.disable(other, "its process ended");
                    }
                }
                Err(RecvTimeoutError::Timeout) => return Err((format!("no answer to {method} in {} ms: killed", self.timeout.as_millis()), true)),
                Err(RecvTimeoutError::Disconnected) => return Err(("the hub is closed".into(), true)),
            }
        }
    }

    pub fn render(&mut self, id: PluginId) -> Result<UiNode, String> {
        let tree = self.request(id, "plugin.render", Value::Null)?;
        UiNode::from_json(&tree)
    }

    pub fn event(&mut self, id: PluginId, widget: &str) -> Result<(), String> {
        self.request(id, "plugin.event", json!({ "id": widget })).map(|_| ())
    }

    /// Kills a plugin's process without asking (a test's crash).
    pub fn kill(&mut self, id: PluginId) {
        if let Some(peer) = self.plugins[id].peer.as_mut() {
            let _ = peer.child.kill();
        }
    }

    /// Hot reload of a compiled plugin: a new process from the new build, the old one's state handed over, the old
    /// one stopped. If the new process fails to start, init or restore, the old one stays. Returns (start ms, swap ms).
    pub fn reload_process(&mut self, id: PluginId, launch: &Launch) -> Result<(f64, f64), String> {
        let manifest = Manifest::read(&self.plugins[id].dir)?;
        let begin = Instant::now();
        let dir = self.plugins[id].dir.clone();
        let new = self.spawn(&dir, launch, self.plugins[id].generation + 1)?;
        let new_serial = new.serial;
        // the new process joins as a plugin of its own until it has taken over, so the hub can talk to both
        self.plugins.push(BusPlugin { dir, manifest: manifest.clone(), generation: 0, peer: Some(new), disabled: None });
        let staged = self.plugins.len() - 1;
        let handed_over = (|| {
            self.request_peer(new_serial, "plugin.init", Value::Null).map_err(|(why, _)| format!("init of the new build: {why}"))?;
            let started = Instant::now();
            if self.plugins[id].peer.is_some() {
                if let Ok(state) = self.request(id, "plugin.saveState", Value::Null) {
                    self.request_peer(new_serial, "plugin.restoreState", json!({ "state": state })).map_err(|(why, _)| format!("restore-state of the new build: {why}"))?;
                }
            }
            Ok::<Instant, String>(started)
        })();
        let new = self.plugins.remove(staged).peer.take();
        let started = handed_over?; // on a failure the new process is dropped (killed) here, the old one untouched
        let plugin = &mut self.plugins[id];
        plugin.peer = new; // the old process is killed here
        plugin.manifest = manifest;
        plugin.disabled = None;
        plugin.generation += 1;
        Ok((ms(started - begin), ms(started.elapsed())))
    }

    /// Hot reload inside a long-lived host (Python): the host runs the plugin's code again and hands the state over
    /// itself. If the new code fails, the host keeps the old plugin and this returns its error.
    pub fn reload_in_host(&mut self, id: PluginId) -> Result<(), String> {
        let manifest = Manifest::read(&self.plugins[id].dir)?;
        self.request(id, "host.reload", Value::Null)?;
        self.plugins[id].manifest = manifest;
        self.plugins[id].generation += 1;
        Ok(())
    }
}

impl Drop for Hub {
    fn drop(&mut self) {
        self.plugins.clear();
        let _ = std::fs::remove_file(&self.socket);
    }
}
