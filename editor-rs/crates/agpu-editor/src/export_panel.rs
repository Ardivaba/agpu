//! The Export panel (`editor/export`) and the `export.*` commands: the open project as a website, a macOS app or a
//! macOS folder, through the repository's `tools/export.mjs` (teammate **export**; its JSON lines are documented at the
//! top of that file). The export runs as a child process; its `AGPU_EXPORT {json}` lines are read on a thread and
//! applied once a frame: a progress bar with the step and its message, a log, and the result (files, size, what was
//! left out and why, credits, notes). A finished web export can be served (`tools/web/serve.mjs`, one server per
//! project, stopped with the project) and opened in the browser; a finished macOS export can be run or revealed.
//!
//! Commands (palette, `--script command:`, a plugin's `commands.run`):
//!   export.run [web|macos|macos-folder|android|ios] [OUT]   start (no target: the panel's; OUT: the panel's folder or the default)
//!   export.target web|macos|macos-folder|android|ios        export.out <folder>         export.cancel
//!   mobile.run android|ios, export.device-run / -stop / -shot, mobile.devices: run on a phone (mobile_run.rs)
//!   export.anyway        run again with --allow-non-redistributable (after exit code 3 named what is not redistributable)
//!   export.serve         serve a finished web export (prints AGPU_EXPORT_SERVE {"url"}); export.stop-serve
//!   export.open          open the served page in the browser / run the macOS app / reveal the folder (never in tests)
//!   export.reveal        show the output in Finder (never in tests)      export.report   prints AGPU_EXPORT_STATE {json}
//!
//! Default output: `<project>/.sgpu/export/<target>` (ignored by git); a read-only session (an example) exports to
//! `$TMPDIR/agpu-export/<project>/<target>`; AGPU_EXPORT_DIR overrides the folder the target folders go in.
use crate::ext::CommandInfo;
use crate::shell::Shell;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Instant;

const TARGETS: [(&str, &str); 5] = [("web", "Web (static website)"), ("macos", "macOS app"), ("macos-folder", "macOS folder"), ("android", "Android (APK)"), ("ios", "iOS (simulator / Catalyst)")];

struct Job {
    child: Child,
    lines: mpsc::Receiver<String>,
    started: Instant,
}

struct Server {
    child: Child,
    lines: mpsc::Receiver<String>,
    url: Option<String>,
    /// served with --lan: the address other devices open (https with --https)
    lan: Option<String>,
}

pub struct ExportState {
    pub(crate) target: String,
    /// The folder typed into the panel ("" = the default).
    out: String,
    job: Option<Job>,
    progress: f64,
    step: String,
    message: String,
    log: Vec<String>,
    pub(crate) result: Option<Value>,
    exit: Option<i32>,
    seconds: f64,
    /// The folder of the last run.
    last_out: Option<PathBuf>,
    server: Option<Server>,
    runs: u32,
    /// The phone / emulator / simulator run of a finished Android or iOS export (mobile_run.rs).
    pub(crate) device: crate::mobile_run::DeviceRun,
}

impl Default for ExportState {
    fn default() -> Self {
        ExportState { target: "web".into(), out: String::new(), job: None, progress: 0.0, step: String::new(), message: String::new(), log: Vec::new(), result: None, exit: None, seconds: 0.0, last_out: None, server: None, runs: 0, device: Default::default() }
    }
}

impl ExportState {
    /// An export is running.
    /// The URL of the served web export, while one is served (multiplayer.rs: web clients, the join link).
    pub(crate) fn served_url(&self) -> Option<String> {
        self.server.as_ref().and_then(|s| s.url.clone())
    }

    /// The served export's address for other devices (`export.serve lan`: https on the LAN IP), when there is one.
    pub(crate) fn served_lan_url(&self) -> Option<String> {
        self.server.as_ref().and_then(|s| s.lan.clone())
    }

    /// Whether a web export is being served.
    pub(crate) fn serving(&self) -> bool {
        self.server.is_some()
    }

    pub(crate) fn running(&self) -> bool {
        self.job.is_some()
    }
}

impl Drop for ExportState {
    /// Nothing is left running when the project closes: the export and the server end with it.
    fn drop(&mut self) {
        if let Some(job) = self.job.as_mut() {
            let _ = job.child.kill();
            let _ = job.child.wait();
        }
        if let Some(server) = self.server.as_mut() {
            stop(&mut server.child);
        }
    }
}

/// SIGTERM (the server exits 0 on it), then a kill if it is still there.
pub(crate) fn stop(child: &mut Child) {
    unsafe {
        libc_kill(child.id() as i32, 15);
    }
    for _ in 0..20 {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    let _ = child.kill();
    let _ = child.wait();
}

unsafe extern "C" {
    #[link_name = "kill"]
    fn libc_kill(pid: i32, signal: i32) -> i32;
}

/// Each line of the child's stdout (and stderr) into a channel.
pub(crate) fn read_lines(child: &mut Child) -> mpsc::Receiver<String> {
    let (tx, rx) = mpsc::channel();
    if let Some(out) = child.stdout.take() {
        let tx = tx.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
    }
    if let Some(err) = child.stderr.take() {
        std::thread::spawn(move || {
            for line in BufReader::new(err).lines().map_while(Result::ok) {
                if tx.send(format!("stderr: {line}")).is_err() {
                    break;
                }
            }
        });
    }
    rx
}

fn size_text(bytes: f64) -> String {
    if bytes >= 1e6 { format!("{:.1} MB", bytes / 1e6) } else { format!("{:.0} KB", bytes / 1e3) }
}

impl Shell {
    pub(crate) fn export_commands(&self) -> Vec<CommandInfo> {
        let c = |id: &str, title: &str| CommandInfo { id: id.into(), title: title.into() };
        vec![
            c("export.run", "Export: Export the project [web | macos | macos-folder] [folder]"),
            c("export.run web", "Export: As a website (static, any host)"),
            c("export.run macos", "Export: As a macOS app"),
            c("export.cancel", "Export: Cancel the running export"),
            c("export.anyway", "Export: Export again including assets that are not redistributable"),
            c("export.serve", "Export: Serve the exported website on localhost"),
            c("export.stop-serve", "Export: Stop the local web server"),
            c("export.open", "Export: Open the result (browser / app)"),
            c("export.reveal", "Export: Show the exported files in Finder"),
            c("export.report", "Export: Print the export's state (AGPU_EXPORT_STATE)"),
            c("export.run android", "Export: As an Android app (APK)"),
            c("export.run ios", "Export: As an iOS app (simulator)"),
            c("mobile.run android", "Mobile: Run on an Android phone / the emulator (export, install, launch, log)"),
            c("mobile.run ios", "Mobile: Run in the iOS simulator (export, install, launch, log)"),
            c("export.device-run", "Mobile: Install and launch the finished Android / iOS export"),
            c("export.device-stop", "Mobile: Stop the app's run (and its log stream)"),
            c("export.device-shot", "Mobile: Screenshot of the phone / emulator / simulator"),
            c("mobile.devices", "Mobile: List connected devices, emulators and simulators"),
        ]
    }

    pub(crate) fn export_default_out(&self, target: &str) -> PathBuf {
        let base = match std::env::var_os("AGPU_EXPORT_DIR") {
            Some(dir) => PathBuf::from(dir),
            None if agpu_project::read_only() => std::env::temp_dir().join("agpu-export").join(&self.project.name),
            None => self.project.root.join(".sgpu").join("export"),
        };
        base.join(target)
    }

    /// Runs `export.*`. False: not one of them.
    pub(crate) fn export_command(&mut self, command: &str) -> bool {
        let (id, rest) = command.split_once(char::is_whitespace).unwrap_or((command, ""));
        let rest = rest.trim();
        match id {
            "export.run" | "export.anyway" => {
                let mut words = rest.splitn(2, char::is_whitespace);
                if let Some(target) = words.next().filter(|t| !t.is_empty()) {
                    if TARGETS.iter().any(|(t, _)| *t == target) {
                        self.export.target = target.to_string();
                    } else {
                        self.log("export", "error", format!("export.run: no target {target} (web, macos, macos-folder, android, ios)"));
                        return true;
                    }
                }
                if let Some(out) = words.next().map(str::trim).filter(|o| !o.is_empty()) {
                    self.export.out = out.trim_matches('"').to_string();
                }
                self.export_start(id == "export.anyway");
            }
            "export.target" => {
                if TARGETS.iter().any(|(t, _)| *t == rest) {
                    self.export.target = rest.to_string();
                }
            }
            "export.out" => self.export.out = rest.trim_matches('"').to_string(),
            "export.cancel" => {
                if let Some(mut job) = self.export.job.take() {
                    let _ = job.child.kill();
                    let _ = job.child.wait();
                    self.export.step = "cancelled".into();
                    self.export.message = "cancelled: the output folder is incomplete".into();
                    self.log("export", "warn", "export cancelled".into());
                }
            }
            // export.serve [lan] [DIR]: lan = reachable from phones on the network (also while a multiplayer session
            // runs); DIR = an existing web export folder instead of this session's last one
            "export.serve" => {
                let lan = rest.split_whitespace().any(|w| w == "lan") || self.net.on;
                let dir = rest.split_whitespace().find(|w| *w != "lan").map(PathBuf::from);
                self.export_serve(lan, dir);
            }
            "export.stop-serve" => {
                if let Some(mut server) = self.export.server.take() {
                    stop(&mut server.child);
                    self.log("export", "info", "web server stopped".into());
                }
            }
            "export.open" | "export.reveal" => {
                let target = if id == "export.reveal" {
                    self.export.last_out.clone().filter(|p| p.exists()).map(|p| ("-R".to_string(), p.to_string_lossy().to_string()))
                } else if let Some(url) = self.export.server.as_ref().and_then(|s| s.url.clone()) {
                    Some((String::new(), url))
                } else {
                    // a finished export only: its launcher, or its folder
                    let done = self.export.result.as_ref().filter(|r| r["ok"] == true);
                    let launcher = done.and_then(|r| r["launcher"].as_str().map(str::to_string));
                    launcher.or_else(|| done.and_then(|r| r["out"].as_str().map(str::to_string))).map(|p| (String::new(), p))
                };
                match target {
                    None => self.log("export", "error", format!("{id}: nothing exported yet")),
                    Some((_, what)) if crate::project::scripted() => {
                        // tests never open windows or browsers
                        println!("AGPU_EXPORT_OPEN {}", json!({ "what": what, "reveal": id == "export.reveal" }));
                    }
                    Some((flag, what)) => {
                        let mut open = Command::new("/usr/bin/open");
                        if !flag.is_empty() {
                            open.arg(flag);
                        }
                        let _ = open.arg(&what).spawn().and_then(|mut c| c.wait());
                    }
                }
            }
            "export.report" => self.export_report(),
            _ if self.mobile_command(id, rest) => {}
            _ => return false,
        }
        true
    }

    fn export_start(&mut self, anyway: bool) {
        if self.export.job.is_some() {
            self.log("export", "error", "an export is running: cancel it first (export.cancel)".into());
            return;
        }
        if self.project.root.as_os_str().is_empty() {
            self.log("export", "error", "export: no project is open".into());
            return;
        }
        let target = self.export.target.clone();
        let out = if self.export.out.trim().is_empty() { self.export_default_out(&target) } else { PathBuf::from(self.export.out.trim()) };
        // an export empties its output folder: never the project itself or a folder above it
        let canonical = |p: &PathBuf| std::fs::canonicalize(p).unwrap_or_else(|_| p.clone());
        let (project, out_c) = (canonical(&self.project.root), canonical(&out));
        if out_c == project || project.starts_with(&out_c) || out.as_os_str().is_empty() {
            self.log("export", "error", format!("export: {} would be emptied and holds the project: choose another folder", out.display()));
            return;
        }
        // Android / iOS: the toolchain is there, or a message that says what to install (mobile_run.rs)
        if let Err(why) = crate::mobile_run::preflight_export(&target) {
            self.export.step = "start".into();
            self.export.message = why.lines().next().unwrap_or("").to_string();
            self.export.exit = Some(1);
            self.export.result = Some(json!({ "event": "result", "ok": false, "target": target, "step": "start", "error": why }));
            self.export.device.pending = false;
            self.log("export", "error", format!("export {target}: {}", why.lines().next().unwrap_or("")));
            println!("AGPU_EXPORT_DONE {}", json!({ "exit": 1, "seconds": 0, "result": self.export.result }));
            return;
        }
        let repo = crate::project::repo();
        let mut command = Command::new("node");
        command.arg(repo.join("tools/export.mjs")).arg(&self.project.root);
        match target.as_str() {
            "macos-folder" => command.args(["--target", "macos", "--layout", "folder"]),
            "ios" => command.args(["--target", "ios", "--sdk", crate::mobile_run::ios_sdk()]),
            other => command.args(["--target", other]),
        };
        command.arg("--out").arg(&out).arg("--name").arg(&self.project.name);
        if anyway {
            command.arg("--allow-non-redistributable");
        }
        if target == "web" && std::env::var_os("SGPU_TOOLCHAIN").is_none() {
            let toolchain = PathBuf::from("/Users/ardivaba/sgpu-public/native/.toolchain");
            if toolchain.is_dir() {
                command.env("SGPU_TOOLCHAIN", toolchain);
            }
        }
        command.current_dir(&repo).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        match command.spawn() {
            Ok(mut child) => {
                let lines = read_lines(&mut child);
                self.export.job = Some(Job { child, lines, started: Instant::now() });
                self.export.progress = 0.0;
                self.export.step = "starting".into();
                self.export.message = format!("{} -> {}", TARGETS.iter().find(|t| t.0 == target).map_or("", |t| t.1), out.display());
                self.export.log.clear();
                self.export.result = None;
                self.export.exit = None;
                self.export.last_out = Some(out.clone());
                self.export.runs += 1;
                if let Some(mut server) = self.export.server.take() {
                    stop(&mut server.child);
                }
                self.log("export", "info", format!("export started: {target} -> {}", out.display()));
            }
            Err(e) => self.log("export", "error", format!("export: node could not start: {e}")),
        }
    }

    fn export_serve(&mut self, lan: bool, dir: Option<PathBuf>) {
        let dir = dir.filter(|d| d.join("index.html").exists());
        let Some(out) = dir.or_else(|| self.export.last_out.clone().filter(|_| self.export.result.as_ref().is_some_and(|r| r["ok"] == true && r["target"] == "web"))) else {
            self.log("export", "error", "export.serve: export the project as a website first".into());
            return;
        };
        if self.export.server.is_some() {
            return;
        }
        let repo = crate::project::repo();
        let mut command = Command::new("node");
        command.arg(repo.join("tools/web/serve.mjs")).arg(&out).arg("--no-open");
        if lan {
            // https: a browser on another device gets WebGPU only in a secure context (self-signed, accepted once;
            // tools/web/serve.mjs keeps it in ~/.sgpu/lan-tls)
            command.args(["--lan", "--https"]);
        }
        command.current_dir(&repo).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        match command.spawn() {
            Ok(mut child) => {
                let lines = read_lines(&mut child);
                self.export.server = Some(Server { child, lines, url: None, lan: None });
            }
            Err(e) => self.log("export", "error", format!("export.serve: {e}")),
        }
    }

    /// Once a frame: what the export and the server said.
    pub(crate) fn export_tick(&mut self) {
        let mut said = Vec::new();
        if let Some(job) = self.export.job.as_mut() {
            while let Ok(line) = job.lines.try_recv() {
                said.push(line);
            }
            self.export.seconds = job.started.elapsed().as_secs_f64();
        }
        for line in said {
            let Some(event) = line.strip_prefix("AGPU_EXPORT ").and_then(|j| serde_json::from_str::<Value>(j).ok()) else {
                if !line.trim().is_empty() {
                    self.export.log.push(line);
                }
                continue;
            };
            match event["event"].as_str().unwrap_or("") {
                "progress" => {
                    self.export.progress = event["fraction"].as_f64().unwrap_or(self.export.progress);
                    self.export.step = event["step"].as_str().unwrap_or("").to_string();
                    self.export.message = event["message"].as_str().unwrap_or("").to_string();
                }
                "log" => self.export.log.push(event["message"].as_str().unwrap_or("").to_string()),
                "result" => {
                    let ok = event["ok"] == true;
                    let text = if ok { format!("export done: {} files, {} in {}", event["files"], size_text(event["bytes"].as_f64().unwrap_or(0.0)), event["out"].as_str().unwrap_or("")) } else { format!("export failed at {}: {}", event["step"].as_str().unwrap_or("?"), event["error"].as_str().unwrap_or("").lines().next().unwrap_or("")) };
                    self.log("export", if ok { "info" } else { "error" }, text);
                    if ok {
                        self.export.progress = 1.0;
                    }
                    self.export.result = Some(event);
                }
                _ => {}
            }
        }
        if self.export.log.len() > 400 {
            let extra = self.export.log.len() - 400;
            self.export.log.drain(..extra);
        }
        if let Some(job) = self.export.job.as_mut() {
            if let Ok(Some(status)) = job.child.try_wait() {
                // the last lines may still be in the channel: take them on the next frame
                let done = self.export.job.take().unwrap();
                let code = status.code().unwrap_or(-1);
                self.export.exit = Some(code);
                while let Ok(line) = done.lines.try_recv() {
                    if let Some(event) = line.strip_prefix("AGPU_EXPORT ").and_then(|j| serde_json::from_str::<Value>(j).ok()) {
                        if event["event"] == "result" {
                            self.export.result = Some(event);
                        }
                    } else if !line.trim().is_empty() {
                        self.export.log.push(line);
                    }
                }
                if code == 3 {
                    self.log("export", "warn", "export stopped: some assets are not redistributable (see the Export panel; export.anyway ships them)".into());
                }
                println!("AGPU_EXPORT_DONE {}", json!({ "exit": code, "seconds": (self.export.seconds * 10.0).round() / 10.0, "result": self.export.result }));
                self.mobile_export_finished();
            }
        }
        self.mobile_tick();
        if let Some(server) = self.export.server.as_mut() {
            while let Ok(line) = server.lines.try_recv() {
                if let Some(event) = line.strip_prefix("SGPU_WEB_SERVE ").and_then(|j| serde_json::from_str::<Value>(j).ok()) {
                    server.url = event["url"].as_str().map(str::to_string);
                    server.lan = event["lan"].as_str().map(str::to_string);
                    println!("AGPU_EXPORT_SERVE {}", json!({ "url": server.url, "lan": server.lan }));
                    eprintln!("agpu-editor: export: serving {}", server.url.clone().unwrap_or_default());
                }
            }
            if let Ok(Some(_)) = server.child.try_wait() {
                self.export.server = None;
                self.log("export", "warn", "the web server ended".into());
            }
        }
    }

    pub(crate) fn export_report(&self) {
        let e = &self.export;
        println!(
            "AGPU_EXPORT_STATE {}",
            json!({ "target": e.target, "running": e.job.is_some(), "progress": e.progress, "step": e.step, "message": e.message, "exit": e.exit, "seconds": e.seconds, "log_lines": e.log.len(),
                "ok": e.result.as_ref().map(|r| r["ok"].clone()), "out": e.last_out, "serving": e.server.as_ref().and_then(|s| s.url.clone()), "runs": e.runs })
        );
    }

    pub(crate) fn export_event(&mut self, id: &str, kind: &str, value: Value) {
        match (id, kind) {
            ("target", "change") => self.export.target = value.as_str().unwrap_or("web").to_string(),
            ("out", "change") => self.export.out = value.as_str().unwrap_or("").to_string(),
            ("run", _) | ("out", "submit") => self.run_command("export.run"),
            ("cancel", _) => self.run_command("export.cancel"),
            ("anyway", _) => self.run_command("export.anyway"),
            ("serve", _) => {
                if self.export.server.is_some() {
                    self.run_command("export.stop-serve");
                } else {
                    self.run_command("export.serve");
                }
            }
            ("open", _) => self.run_command("export.open"),
            ("reveal", _) => self.run_command("export.reveal"),
            ("device-run", _) => {
                let finished = self.export.result.as_ref().is_some_and(|r| r["ok"] == true && (r["target"] == "android" || r["target"] == "ios"));
                if finished {
                    self.run_command("export.device-run");
                } else {
                    let target = if self.export.target == "ios" { "ios" } else { "android" };
                    self.run_command(&format!("mobile.run {target}"));
                }
            }
            ("device-stop", _) => self.run_command("export.device-stop"),
            ("device-shot", _) => self.run_command("export.device-shot"),
            ("device-serial", "change") => self.export.device.serial = value.as_str().unwrap_or("").to_string(),
            _ => {}
        }
    }

    /// The panel as a UI tree.
    pub(crate) fn export_tree(&self) -> Value {
        let e = &self.export;
        let running = e.job.is_some();
        let target_text = TARGETS.iter().find(|t| t.0 == e.target).map_or("Web", |t| t.1);
        let default_out = self.export_default_out(&e.target).to_string_lossy().to_string();
        let mut children = vec![
            json!({ "t": "row", "gap": 6, "children": [
                { "t": "text", "text": "Target", "style": "dim" },
                { "t": "picker", "id": "target", "text": target_text, "options": TARGETS.iter().map(|(v, t)| json!({ "value": v, "text": t })).collect::<Vec<_>>() },
                { "t": "button", "id": if running { "cancel" } else { "run" }, "text": if running { "Cancel" } else { "Export" }, "style": if running { "danger" } else { "primary" } }
            ] }),
            json!({ "t": "field", "id": "out", "label": "Folder", "value": e.out, "placeholder": default_out }),
        ];
        if running || e.exit.is_some() || !e.step.is_empty() {
            children.push(json!({ "t": "row", "gap": 6, "children": [
                { "t": "meter", "value": e.progress, "text": format!("{:.0} %", e.progress * 100.0), "color": if e.exit.is_some_and(|c| c != 0) { "#b62324" } else { "#2f6fed" }, "width": 220 },
                { "t": "text", "text": format!("{}  {}", e.step, e.message), "style": "dim" },
                { "t": "spacer" },
                { "t": "text", "style": "dim", "text": format!("{:.0} s", e.seconds) }
            ] }));
        }
        if let Some(r) = &e.result {
            let ok = r["ok"] == true;
            if ok {
                let mut lines = vec![json!({ "t": "value", "label": "Done", "text": format!("{} files, {}", r["files"], size_text(r["bytes"].as_f64().unwrap_or(0.0))), "style": "live" }), json!({ "t": "value", "label": "Output", "text": r["out"].as_str().unwrap_or("") })];
                if r["target"] == "web" {
                    let failures = r["shaderFailures"].as_array().map_or(0, Vec::len);
                    lines.push(json!({ "t": "value", "label": "Shaders", "text": format!("{} compiled{}", r["shaders"], if failures > 0 { format!(", {failures} failed (see the log)") } else { String::new() }), "style": if failures > 0 { "warn" } else { "" } }));
                }
                for note in r["notes"].as_array().into_iter().flatten() {
                    lines.push(json!({ "t": "text", "style": "dim", "text": note.as_str().unwrap_or("") }));
                }
                let mut buttons = vec![json!({ "t": "button", "id": "reveal", "text": "Show in Finder", "style": "ghost" })];
                if r["target"] == "web" {
                    let serving = e.server.as_ref().and_then(|s| s.url.clone());
                    buttons.push(json!({ "t": "button", "id": "serve", "text": if e.server.is_some() { "Stop server" } else { "Serve on localhost" }, "style": "ghost" }));
                    if let Some(url) = &serving {
                        buttons.push(json!({ "t": "button", "id": "open", "text": "Open in browser", "style": "primary" }));
                        buttons.push(json!({ "t": "text", "style": "mono", "text": url }));
                    }
                    buttons.push(json!({ "t": "text", "style": "dim", "text": "README.md in the folder: how to host it (Netlify, Cloudflare Pages, GitHub Pages, itch.io)" }));
                } else if r["target"] == "android" || r["target"] == "ios" {
                    buttons.extend(self.mobile_buttons(r["target"].as_str().unwrap_or("")));
                } else {
                    buttons.push(json!({ "t": "button", "id": "open", "text": "Run", "style": "primary" }));
                }
                lines.push(json!({ "t": "row", "gap": 6, "children": buttons }));
                children.push(json!({ "t": "section", "id": "result", "title": "Result", "children": lines }));
            } else {
                let mut lines = vec![json!({ "t": "value", "label": "Failed", "text": format!("at {}", r["step"].as_str().unwrap_or("?")), "style": "warn" })];
                for line in r["error"].as_str().unwrap_or("").lines().take(12) {
                    lines.push(json!({ "t": "text", "style": "mono", "text": line }));
                }
                children.push(json!({ "t": "section", "id": "result", "title": "Result", "children": lines }));
            }
            if let Some(set) = r.get("exportSet").filter(|s| s.is_object()) {
                let mut rows = vec![json!({ "t": "value", "label": "Shipped", "text": format!("{} files, {}", set["files"], size_text(set["bytes"].as_f64().unwrap_or(0.0))) })];
                let left: Vec<&Value> = set["leftOut"].as_array().map(|l| l.iter().collect()).unwrap_or_default();
                if !left.is_empty() {
                    rows.push(json!({ "t": "value", "label": "Left out", "text": format!("{} files, {}", left.len(), size_text(set["leftOutBytes"].as_f64().unwrap_or(0.0))) }));
                    for item in left.iter().take(20) {
                        rows.push(json!({ "t": "text", "style": "dim", "text": format!("{}   {}", item["path"].as_str().unwrap_or(""), item["why"].as_str().unwrap_or("")) }));
                    }
                }
                for credit in set["attribution"].as_array().into_iter().flatten() {
                    rows.push(json!({ "t": "text", "style": "dim", "text": format!("{}  ({}): {} items", credit["source"].as_str().unwrap_or(""), credit["license"].as_str().unwrap_or(""), credit["items"]) }));
                }
                let blocked: Vec<&Value> = set["nonRedistributable"].as_array().map(|l| l.iter().collect()).unwrap_or_default();
                if !blocked.is_empty() {
                    for item in &blocked {
                        rows.push(json!({ "t": "value", "label": "Not redistributable", "text": format!("{}: {} items", item["source"].as_str().unwrap_or(""), item["items"]), "style": "warn" }));
                    }
                    if e.exit == Some(3) {
                        rows.push(json!({ "t": "row", "gap": 6, "children": [{ "t": "button", "id": "anyway", "text": "Export anyway", "style": "danger" }, { "t": "text", "style": "dim", "text": "only when you may give these files to others" }] }));
                    }
                }
                children.push(json!({ "t": "section", "id": "set", "title": "What ships", "open": false, "children": rows }));
            }
        }
        if let Some(section) = self.mobile_section() {
            children.push(section);
        }
        if !e.log.is_empty() {
            let lines: Vec<Value> = e.log.iter().rev().take(60).rev().map(|l| json!({ "t": "text", "style": "mono", "text": l })).collect();
            children.push(json!({ "t": "section", "id": "log", "title": format!("Log ({} lines)", e.log.len()), "open": false, "children": [{ "t": "scroll", "id": "log-scroll", "children": lines }] }));
        }
        if e.job.is_none() && e.result.is_none() && e.step.is_empty() {
            children.push(json!({ "t": "text", "style": "dim", "text": "Exports the open project with its shipped assets: a website any static host can serve, or a macOS app with the player and the runtime inside. Assets that may not be given to others stop the export until you say so." }));
        }
        json!({ "t": "column", "gap": 6, "children": children })
    }
}
