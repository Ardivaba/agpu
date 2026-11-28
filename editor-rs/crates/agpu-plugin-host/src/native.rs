//! The native transport, editor side: a plugin as a child process (`agpu-plugin-runner <library>`) that answers the
//! plugin API's calls on a pipe (`agpu_plugin_sdk::wire`).
//!
//! No sandbox: the process has the user's rights. What the process boundary gives is isolation from crashes and
//! hangs: a plugin that panics, aborts or does not answer in time is killed and disabled, and nothing else is.
//! The capabilities of `agpu.toml` still gate the editor's own API (scene, assets), as for a component.
use crate::{Manifest, PluginError, Services, SharedLog, SwapTimes, UiNode, ms};
use agpu_plugin_sdk::wire::{self, Reader, Writer};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

struct Process {
    child: Child,
    to_plugin: ChildStdin,
    /// Frames from the plugin, read by a thread (a pipe read has no timeout of its own).
    frames: Receiver<Vec<u8>>,
    library: PathBuf,
}

impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_file(&self.library);
    }
}

pub struct NativePlugin {
    pub dir: PathBuf,
    pub manifest: Manifest,
    pub generation: u32,
    runner: PathBuf,
    process: Option<Process>,
    disabled: Option<String>,
    services: Services,
    pub log: SharedLog,
}

impl NativePlugin {
    /// Starts the plugin's process from its built library and calls `init`.
    pub fn load(runner: &Path, plugin_dir: &Path, library: &Path, services: Services) -> Result<NativePlugin, String> {
        let manifest = Manifest::read(plugin_dir)?;
        let log: SharedLog = Arc::default();
        let mut process = start(runner, library, 1, &log)?;
        call(&mut process, &manifest, &services, &log, Writer::tag(wire::INIT))?;
        Ok(NativePlugin { dir: plugin_dir.to_path_buf(), manifest, generation: 1, runner: runner.to_path_buf(), process: Some(process), disabled: None, services, log })
    }

    pub fn disabled(&self) -> Option<&str> {
        self.disabled.as_deref()
    }

    /// The plugin process's id (to look at its memory).
    pub fn pid(&self) -> Option<u32> {
        self.process.as_ref().map(|p| p.child.id())
    }

    fn run(&mut self, request: Writer) -> Result<Vec<u8>, PluginError> {
        let Some(process) = self.process.as_mut() else {
            return Err(PluginError::Disabled(self.disabled.clone().unwrap_or_default()));
        };
        call(process, &self.manifest, &self.services, &self.log, request).map_err(|why| {
            self.process = None; // dropping it kills the process
            self.disabled = Some(why.clone());
            PluginError::Stopped(why)
        })
    }

    pub fn render(&mut self) -> Result<UiNode, PluginError> {
        let reply = self.run(Writer::tag(wire::RENDER))?;
        let tree = Reader::new(&reply).tree().map_err(str::to_string).and_then(|nodes| UiNode::from_flat(&nodes));
        tree.map_err(|why| {
            self.process = None;
            self.disabled = Some(format!("render returned a bad tree: {why}"));
            PluginError::Stopped(self.disabled.clone().unwrap())
        })
    }

    pub fn event(&mut self, id: &str) -> Result<(), PluginError> {
        let mut request = Writer::tag(wire::ON_EVENT);
        request.str(id);
        self.run(request).map(|_| ())
    }

    /// Swaps in a new build: save-state from the running process, a new process from `library`, init, restore-state,
    /// then the old process is killed. On any failure the running process is left as it is.
    pub fn reload(&mut self, library: &Path) -> Result<SwapTimes, String> {
        let manifest = Manifest::read(&self.dir)?;
        let begin = Instant::now();
        let mut new = start(&self.runner, library, self.generation + 1, &self.log)?;
        call(&mut new, &manifest, &self.services, &self.log, Writer::tag(wire::INIT)).map_err(|why| format!("init of the new build: {why}"))?;
        let started = Instant::now();

        let state = match self.process.as_mut() {
            Some(old) => match call(old, &self.manifest, &self.services, &self.log, Writer::tag(wire::SAVE_STATE)) {
                Ok(reply) => Reader::new(&reply).bytes().ok().map(|b| b.to_vec()),
                Err(why) => {
                    self.process = None;
                    self.disabled = Some(format!("save-state: {why}"));
                    None
                }
            },
            None => None,
        };
        let state_bytes = state.as_ref().map_or(0, |s| s.len());
        if let Some(state) = state {
            let mut request = Writer::tag(wire::RESTORE_STATE);
            request.bytes(&state);
            call(&mut new, &manifest, &self.services, &self.log, request).map_err(|why| format!("restore-state of the new build: {why}"))?;
        }
        self.process = Some(new); // the old process is killed here
        self.manifest = manifest;
        self.disabled = None;
        self.generation += 1;
        Ok(SwapTimes { compile_ms: ms(started - begin), swap_ms: ms(started.elapsed()), state_bytes })
    }

    pub fn apply_manifest(&mut self) -> Result<(), String> {
        self.manifest = Manifest::read(&self.dir)?;
        Ok(())
    }
}

/// Starts the runner on a private copy of the library: cargo replaces the built file on the next build, while this
/// process still has it mapped.
fn start(runner: &Path, library: &Path, generation: u32, log: &SharedLog) -> Result<Process, String> {
    let extension = library.extension().and_then(|e| e.to_str()).unwrap_or("dylib");
    let stem = library.file_stem().and_then(|s| s.to_str()).unwrap_or("plugin");
    let live = library.with_file_name(format!("{stem}.live-{}-{generation}.{extension}", std::process::id()));
    std::fs::copy(library, &live).map_err(|e| format!("{}: {e}", library.display()))?;
    let mut child = Command::new(runner)
        .arg(&live)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("{}: {e} (build it: cargo build -p agpu-plugin-runner)", runner.display()))?;
    let to_plugin = child.stdin.take().unwrap();
    let mut from_plugin = child.stdout.take().unwrap();
    let errors = child.stderr.take().unwrap();
    let (tx, frames) = channel();
    std::thread::spawn(move || {
        while let Ok(frame) = wire::read_frame(&mut from_plugin) {
            if tx.send(frame).is_err() {
                break;
            }
        }
    });
    // what the plugin prints (stdout is pointed at stderr by the runner; a panic message too) joins its log
    let log = log.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(errors).lines().map_while(Result::ok) {
            log.lock().unwrap().push(format!("[stdio] {line}"));
        }
    });
    Ok(Process { child, to_plugin, frames, library: live })
}

/// One request: sent, then the plugin's host calls are answered until its DONE arrives. An error is the reason the
/// plugin has to stop: it did not answer in time, or its process ended.
fn call(process: &mut Process, manifest: &Manifest, services: &Services, log: &SharedLog, request: Writer) -> Result<Vec<u8>, String> {
    let deadline = Instant::now() + Duration::from_millis(manifest.limits.call_timeout_ms);
    let log_before = log.lock().unwrap().len();
    let gone = |process: &mut Process| {
        // give the stderr thread a moment to deliver a panic message, then say how the process ended
        let status = process.child.wait().map(|s| s.to_string()).unwrap_or_else(|e| e.to_string());
        std::thread::sleep(Duration::from_millis(20));
        let panic = log.lock().unwrap().iter().skip(log_before).rev().find(|l| l.contains("panicked")).map(|l| format!(" ({})", l.trim_start_matches("[stdio] ").trim())).unwrap_or_default();
        format!("the plugin's process ended: {status}{panic}")
    };
    if wire::write_frame(&mut process.to_plugin, &request.0).is_err() {
        return Err(gone(process));
    }
    loop {
        let frame = match process.frames.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(frame) => frame,
            Err(RecvTimeoutError::Timeout) => {
                let _ = process.child.kill();
                return Err(format!("no answer in {} ms: the call did not return, the process was killed", manifest.limits.call_timeout_ms));
            }
            Err(RecvTimeoutError::Disconnected) => return Err(gone(process)),
        };
        let mut message = Reader::new(&frame);
        let mut reply = Writer::tag(wire::HOST_REPLY);
        let bad = |_| "a malformed message from the plugin".to_string();
        match message.u8().map_err(bad)? {
            wire::DONE => return Ok(frame[1..].to_vec()),
            wire::LOG => {
                log.lock().unwrap().push(message.str().map_err(bad)?);
                continue;
            }
            wire::SCENE_NAMES => match services.entity_names(manifest) {
                Ok(names) => {
                    reply.u8(0).u32(names.len() as u32);
                    for name in &names {
                        reply.str(name);
                    }
                }
                Err(why) => {
                    reply.u8(1).str(&why);
                }
            },
            wire::SCENE_RENAME => {
                let index = message.u32().map_err(bad)?;
                let name = message.str().map_err(bad)?;
                match services.rename_entity(manifest, index, &name) {
                    Ok(()) => {
                        reply.u8(0);
                    }
                    Err(why) => {
                        reply.u8(1).str(&why);
                    }
                }
            }
            wire::ASSET_READ => match services.read_asset(manifest, &message.str().map_err(bad)?) {
                Ok(bytes) => {
                    reply.u8(0).bytes(&bytes);
                }
                Err(why) => {
                    reply.u8(1).str(&why);
                }
            },
            other => return Err(format!("an unknown message {other} from the plugin")),
        }
        if wire::write_frame(&mut process.to_plugin, &reply.0).is_err() {
            return Err(gone(process));
        }
    }
}
