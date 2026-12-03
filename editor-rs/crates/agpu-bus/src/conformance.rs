//! The conformance run of the contract: one plugin, its host, a stub scene and stub services, a fixed list of checks.
//!
//! The plugin must be a `hello-<lang>` of the contract (node ids `inc`, `say`, `shout`, a text `count: N`, a list of
//! entity names, a `.reset` command, an echo service with `shout`). One check appends a syntax error to the file
//! named by plugin.json `entry` and puts the original bytes back afterwards (also on Ctrl-C, through
//! [`restore_source`]).

use crate::hub::{BusEvent, HostStatus, Hub, HubConfig};
use crate::manifest::{HostMode, HostsConfig, Plugin};
use crate::protocol::BusError;
use crate::services::{EditorServices, JsonScene};
use crate::ui;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub struct Options {
    pub plugin_dir: PathBuf,
    /// The key in hosts.json. Default: the nearest parent folder whose name is one (`.../rust/demo/hello-rust`).
    pub eco: Option<String>,
    pub hosts_json: PathBuf,
    pub trace: bool,
}

pub struct Check {
    pub name: &'static str,
    pub ok: bool,
    pub detail: String,
    pub ms: f64,
}

pub struct Report {
    pub plugin: String,
    pub eco: String,
    pub mode: HostMode,
    pub checks: Vec<Check>,
    /// Every log line of the run (host stderr, `log.write`, the hub).
    pub log: Vec<String>,
}

impl Report {
    pub fn passed(&self) -> bool {
        self.checks.iter().all(|c| c.ok)
    }

    pub fn render(&self) -> String {
        let mode = if self.mode == HostMode::Shared { "shared" } else { "per-plugin" };
        let mut out = format!("conformance: {} ({}, {mode} host)\n", self.plugin, self.eco);
        for c in &self.checks {
            out.push_str(&format!("  {} {:<26} {:>7.0} ms  {}\n", if c.ok { "ok  " } else { "FAIL" }, c.name, c.ms, c.detail));
        }
        let passed = self.checks.iter().filter(|c| c.ok).count();
        out.push_str(&format!("{passed}/{} checks passed\n", self.checks.len()));
        out
    }
}

/// The names the stub scene's entity list must show.
pub const STUB_ENTITIES: [&str; 3] = ["Ground", "Player", "Spinner A"];
const GARBAGE: &str = "\n@@@ agpu-bus conformance: a deliberate syntax error ((( [[[ {{{ \"\n";

static MODIFIED: Mutex<Option<(PathBuf, Vec<u8>)>> = Mutex::new(None);

/// Puts back the source file the syntax-error check changed, if it is changed right now. For signal handlers' threads.
pub fn restore_source() {
    if let Some((path, bytes)) = MODIFIED.lock().unwrap().take() {
        let _ = std::fs::write(path, bytes);
    }
}

struct Restore;
impl Drop for Restore {
    fn drop(&mut self) {
        restore_source();
    }
}

fn stub_scene() -> Value {
    json!({ "entities": [
        { "id": 1, "name": STUB_ENTITIES[0], "position": [0, 0, 0] },
        { "id": 2, "name": STUB_ENTITIES[1], "position": [0, 1, 0], "components": [{ "type": "CubeController", "enabled": true, "Speed": 300 }] },
        { "id": 3, "name": STUB_ENTITIES[2], "position": [2, 1, 0], "components": [{ "type": "Spinner", "enabled": true, "Speed": 120 }] } ] })
}

fn show(e: BusError) -> String {
    e.to_string()
}

pub fn run(options: &Options) -> Result<Report, String> {
    let hosts = HostsConfig::load(&options.hosts_json)?;
    let dir = options.plugin_dir.canonicalize().map_err(|e| format!("{}: {e}", options.plugin_dir.display()))?;
    let eco = match &options.eco {
        Some(eco) => eco.clone(),
        None if Plugin::load(&dir, "?").is_ok_and(|p| p.manifest.host.is_some()) => Plugin::load(&dir, "?")?.manifest.host.unwrap(),
        None => dir
            .ancestors()
            .skip(1)
            .filter_map(|a| a.file_name().map(|n| n.to_string_lossy().into_owned()))
            .find(|name| hosts.hosts.contains_key(name))
            .ok_or_else(|| format!("cannot tell the ecosystem of {} from its path: pass --eco (known: {})", dir.display(), hosts.hosts.keys().cloned().collect::<Vec<_>>().join(", ")))?,
    };
    let Some(def) = hosts.hosts.get(&eco) else {
        return Err(hosts.detect(&eco).message.unwrap_or_default());
    };
    let plugin = Plugin::load(&dir, &eco)?;
    let manifest = plugin.manifest.clone();
    let id = plugin.id.as_str();
    let scene = Arc::new(JsonScene::from_value(stub_scene()));
    let mut config = HubConfig::new(project_of(&dir).or(dir.parent()).unwrap_or(&dir), scene.clone());
    config.hosts_json = options.hosts_json.clone();
    config.plugins = Some(vec![plugin.clone()]);
    config.trace |= options.trace;
    let hub = Hub::start(config)?;

    // Every service the plugin uses (and does not provide itself) is a stub: shout answers "<TEXT> (stub)", after
    // 1.2 s when the text is "slow"; any other method echoes its params.
    let calls: Arc<Mutex<Vec<(Option<String>, String, Value)>>> = Arc::default();
    for service in manifest.uses.iter().filter(|u| !manifest.provides.iter().any(|p| &p.service == *u)) {
        let calls = calls.clone();
        hub.register_service(service, Arc::new(move |caller: Option<&str>, method: &str, params: &Value| {
            calls.lock().unwrap().push((caller.map(str::to_string), method.to_string(), params.clone()));
            if method != "shout" {
                return Ok(params.clone());
            }
            let text = params.get("text").and_then(Value::as_str).ok_or_else(|| BusError::bad_params("shout needs {text}"))?;
            if text == "slow" {
                std::thread::sleep(Duration::from_millis(1200));
            }
            Ok(json!({ "text": format!("{} (stub)", text.to_uppercase()) }))
        }));
    }

    let mut report = Report { plugin: plugin.id.clone(), eco: eco.clone(), mode: def.mode, checks: Vec::new(), log: Vec::new() };
    let mut check = |name: &'static str, body: &mut dyn FnMut() -> Result<String, String>| -> bool {
        let started = Instant::now();
        let result = body();
        let ms = started.elapsed().as_secs_f64() * 1e3;
        let ok = result.is_ok();
        report.checks.push(Check { name, ok, detail: result.unwrap_or_else(|e| e), ms });
        ok
    };

    check("toolchain", &mut || {
        let status = hosts.detect(&eco);
        match status.message {
            Some(message) => Err(message),
            None => Ok(status.tools.iter().map(|t| t.version.clone().unwrap_or_else(|| t.name.clone())).collect::<Vec<_>>().join(", ")),
        }
    });
    let up = check("init", &mut || {
        hub.wait_started();
        let host = hub.hosts().into_iter().next().ok_or("no host")?;
        match host.status {
            HostStatus::Running => {}
            HostStatus::Failed(m) | HostStatus::Disabled(m) => return Err(m),
            other => return Err(format!("{other:?}")),
        }
        let info = hub.plugins().into_iter().next().ok_or("no plugin")?;
        if let Some(error) = info.error {
            return Err(format!("host.init reported {{ok: false}}: {error}"));
        }
        if host.runtime.is_empty() || host.sdk.is_empty() {
            return Err(format!("host.init must return `runtime` and `sdk` strings (got {:?}, {:?})", host.runtime, host.sdk));
        }
        Ok(format!("{}, sdk {}", host.runtime, host.sdk))
    });
    let view = manifest.views.first().map(|v| v.id.clone()).unwrap_or_else(|| "main".into());
    let view = view.as_str();
    let render = || hub.render(id, view).map_err(show);
    let count_is = |tree: &Value, n: u32| match ui::texts(tree).iter().any(|t| t.trim() == format!("count: {n}")) {
        true => Ok(()),
        false => Err(format!("expected a text `count: {n}`; the texts are {:?}", ui::texts(tree))),
    };
    let click = |node: &str| hub.event(id, view, node, "click", Value::Null).map_err(|e| format!("click on `{node}`: {e}"));
    let type_say = |text: &str| hub.event(id, view, "say", "change", text.into()).map_err(|e| format!("change of `say`: {e}"));
    let say_is = |tree: &Value, text: &str| match ui::find(tree, "say").and_then(|n| n.get("value")).and_then(Value::as_str) {
        Some(value) if value == text => Ok(()),
        other => Err(format!("expected field `say` with value {text:?}, got {other:?}")),
    };

    if up {
        check("ping", &mut || {
            let took = hub.ping(id).map_err(show)?;
            if took > Duration::from_secs(2) { Err(format!("{took:?}: must be under 2 s")) } else { Ok(format!("{:.2} ms", took.as_secs_f64() * 1e3)) }
        });
        check("render shape", &mut || {
            if manifest.views.is_empty() {
                return Err("plugin.json declares no view".into());
            }
            let tree = render()?;
            let problems = ui::validate(&tree);
            if !problems.is_empty() {
                return Err(problems.join("; "));
            }
            for (node, t) in [("inc", "button"), ("say", "field"), ("shout", "button")] {
                match ui::find(&tree, node).and_then(|n| n.get("t")).and_then(Value::as_str) {
                    Some(found) if found == t => {}
                    other => return Err(format!("expected a {t} with id `{node}`, found {other:?}")),
                }
            }
            count_is(&tree, 0)?;
            let mut lists = Vec::new();
            ui::walk(&tree, &mut |n| if n.get("t").and_then(Value::as_str) == Some("list") { lists.push(n.get("items").cloned().unwrap_or_default()) });
            if !lists.iter().any(|items| *items == json!(STUB_ENTITIES)) {
                return Err(format!("expected a list with the scene's entity names {STUB_ENTITIES:?}, got {lists:?}"));
            }
            if ui::ids(&render()?) != ui::ids(&tree) {
                return Err("node ids changed between two renders".into());
            }
            Ok(format!("{} nodes, view `{view}`", ui::count(&tree)))
        });
        check("inc x3 -> count: 3", &mut || {
            for _ in 0..3 {
                click("inc")?;
            }
            count_is(&render()?, 3).map(|_| String::new())
        });
        check("reset command", &mut || {
            let command = manifest.commands.iter().find(|c| c.id.ends_with(".reset")).ok_or("plugin.json declares no `<id>.reset` command")?;
            hub.command(&command.id).map_err(show)?;
            count_is(&render()?, 0)?;
            for _ in 0..3 {
                click("inc")?;
            }
            count_is(&render()?, 3).map(|_| command.id.clone())
        });
        check("field change", &mut || {
            type_say("hello")?;
            say_is(&render()?, "hello").map(|_| String::new())
        });
        check("list select -> selection", &mut || {
            let tree = render()?;
            let mut list = None;
            ui::walk(&tree, &mut |n| if list.is_none() && n.get("t").and_then(Value::as_str) == Some("list") { list = n.get("id").and_then(Value::as_str) });
            let list = list.ok_or("no list with an id")?;
            hub.event(id, view, list, "select", json!(1)).map_err(show)?;
            match scene.selection_get().as_slice() {
                [2] => Ok("selection.set [2]".into()),
                other => Err(format!("selecting row 1 (`{}`, id 2) must call selection.set [2]; the selection is {other:?}", STUB_ENTITIES[1])),
            }
        });
        check("echo service", &mut || {
            let provided = manifest.provides.first().ok_or("plugin.json provides no service")?;
            let answer = hub.call_service(&provided.service, "shout", json!({ "text": "hello" })).map_err(show)?;
            match answer.get("text").and_then(Value::as_str) {
                Some(text) if text.starts_with("HELLO (") && text.ends_with(')') => Ok(format!("{}.shout -> {text:?}", provided.service)),
                _ => Err(format!("{}.shout {{text: \"hello\"}} must return {{text: \"HELLO (<lang>)\"}}, got {answer}", provided.service)),
            }
        });
        check("bus.call to a stub", &mut || {
            if manifest.uses.is_empty() {
                return Err("plugin.json `uses` is empty: the hello plugin calls the next language's echo service".into());
            }
            type_say("hello")?;
            calls.lock().unwrap().clear();
            click("shout")?;
            let seen = calls.lock().unwrap().clone();
            if !seen.iter().any(|(caller, method, params)| caller.as_deref() == Some(id) && method == "shout" && params.get("text") == Some(&json!("hello"))) {
                return Err(format!("the click on `shout` must bus.call {}.shout {{text: \"hello\"}}; the stub saw {seen:?}", manifest.uses[0]));
            }
            let texts = ui::texts(&render()?);
            match texts.iter().find(|t| t.contains("HELLO (stub)")) {
                Some(text) => Ok(format!("{} -> shown as {text:?}", manifest.uses[0])),
                None => Err(format!("the answer \"HELLO (stub)\" must be shown in a text; the texts are {texts:?}")),
            }
        });
        check("ping during a slow call", &mut || {
            type_say("slow")?;
            let started = Instant::now();
            let waiting = hub.request_async(id, "plugin.event", json!({ "view": view, "id": "shout", "kind": "click" }));
            std::thread::sleep(Duration::from_millis(150));
            let early = waiting.try_recv().ok();
            let ping = hub.ping(id).map_err(|e| format!("no answer to host.ping while a plugin call was running: {e}"))?;
            let outcome = match early {
                Some(outcome) => outcome,
                None => waiting.recv_timeout(Duration::from_secs(15)).map_err(|_| "the slow call never returned")?,
            };
            let call = started.elapsed();
            outcome.map_err(|e| format!("the slow call failed: {e}"))?;
            type_say("hello")?;
            if ping > Duration::from_secs(2) {
                return Err(format!("host.ping took {ping:?} while a call was running: must be under 2 s"));
            }
            let note = if call < Duration::from_millis(1000) { " (the click returned before the service answered: asynchronous plugin)" } else { "" };
            Ok(format!("ping {:.2} ms while the call took {:.0} ms{note}", ping.as_secs_f64() * 1e3, call.as_secs_f64() * 1e3))
        });
        check("reload keeps state", &mut || {
            type_say("hello")?;
            let state = hub.request(id, "plugin.saveState", json!({})).map_err(show)?.get("state").cloned().unwrap_or(Value::Null);
            if state.is_null() {
                return Err("plugin.saveState returned no state (the hello plugin keeps its count and its text)".into());
            }
            let reload = hub.reload_plugin(id);
            if let Some(error) = reload.error {
                return Err(format!("reload failed: {error}"));
            }
            let tree = render()?;
            count_is(&tree, 3)?;
            say_is(&tree, "hello")?;
            Ok(format!("state {state}, reload {:.0} ms", reload.ms))
        });
        let mut broke = false;
        check("broken source keeps old code", &mut || {
            let entry = manifest.entry.as_deref().map(|e| dir.join(e)).filter(|p| p.is_file()).ok_or("plugin.json `entry` must name the plugin's main source file")?;
            let original = std::fs::read(&entry).map_err(|e| e.to_string())?;
            *MODIFIED.lock().unwrap() = Some((entry.clone(), original.clone()));
            let _restore = Restore;
            let mut broken = original.clone();
            broken.extend_from_slice(GARBAGE.as_bytes());
            std::fs::write(&entry, broken).map_err(|e| e.to_string())?;
            broke = true;
            let reload = hub.reload_plugin(id);
            if reload.ok {
                return Err(format!("the reload accepted {} with a syntax error appended", entry.display()));
            }
            count_is(&render().map_err(|e| format!("the old code stopped answering: {e}"))?, 3)?;
            click("inc")?;
            count_is(&render()?, 4)?;
            let first = reload.error.unwrap_or_default().lines().next().unwrap_or("").chars().take(90).collect::<String>();
            Ok(format!("refused ({first}), old code still counts"))
        });
        if broke {
            check("reload after the fix", &mut || {
                let reload = hub.reload_plugin(id);
                if let Some(error) = reload.error {
                    return Err(format!("reload of the restored source failed: {error}"));
                }
                count_is(&render()?, 4).map(|_| format!("reload {:.0} ms", reload.ms))
            });
        }
    }
    check("shutdown exits 0", &mut || {
        let reports = hub.shutdown();
        match reports.first() {
            _ if !up => Err("the host never ran".into()),
            Some(r) if r.exit_code == Some(0) => Ok(String::new()),
            Some(r) if r.exit_code.is_none() => Err("the host did not exit within 2 s of host.shutdown (it was killed)".into()),
            Some(r) => Err(format!("exit code {}", r.exit_code.unwrap())),
            None => Err("no host was running at the end".into()),
        }
    });
    for event in hub.poll() {
        if let BusEvent::Log { source, level, text } = event {
            report.log.push(format!("[{source}] {level}: {text}"));
        }
    }
    Ok(report)
}

/// The plugin folder's project when it sits in `<project>/Editor/<part>`.
pub fn project_of(plugin_dir: &Path) -> Option<&Path> {
    let editor = plugin_dir.parent()?;
    (editor.file_name()? == "Editor").then(|| editor.parent()).flatten()
}
