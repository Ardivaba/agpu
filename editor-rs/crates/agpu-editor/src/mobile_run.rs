//! Run on a phone: the Export panel's Android and iOS targets, then install + launch on a connected device, the
//! Android emulator or the iOS simulator, the app's log streamed into the console, and screenshots of the device.
//!
//! The builds are teammates' tools: `node tools/export.mjs <project> --target android|ios --out DIR` (android: an
//! APK, result `out` / `package` / `activity`; ios: a simulator `.app`, result `out` / `bundleId`), and the runners
//! `node tools/android/run.mjs <apk> [--serial S]` / `node tools/ios/run.mjs <app> [--udid U]`, which install, launch
//! and stream the app's log as `AGPU_EXPORT {"event":"log"}` lines until they are stopped (SIGTERM).
//!
//! Before anything runs, the editor checks what it can and says what is missing in words: no Android SDK, no NDK, no
//! adb, no device and no emulator, a phone that has not allowed USB debugging; no Xcode, no simulator runtime.
//!
//! Commands: `mobile.run android|ios` (export, then run once it is done), `export.device-run` (run the finished
//! export), `export.device-stop`, `export.device-shot` (a screenshot of the device, shown in the panel),
//! `mobile.devices` (what is connected: AGPU_MOBILE_DEVICES).
use crate::shell::Shell;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Instant;

#[derive(Default)]
pub struct DeviceRun {
    /// `mobile.run`: run as soon as the export that is going finishes well.
    pub pending: bool,
    /// The device to use ("" = the first one; the runner boots an emulator / simulator when there is none).
    pub serial: String,
    job: Option<(Child, mpsc::Receiver<String>, Instant, String)>,
    /// The runner's last result line (`udid`, `serial`, `device`, `pid`, ...), and its exit.
    info: Option<Value>,
    exit: Option<i32>,
    pub(crate) log: Vec<String>,
    /// A screenshot being taken (the child and its file), and the last one taken.
    shot_job: Option<(Child, PathBuf)>,
    pub(crate) shot: Option<PathBuf>,
    status: String,
}

impl Drop for DeviceRun {
    fn drop(&mut self) {
        if let Some((child, ..)) = self.job.as_mut() {
            stop_patiently(child);
        }
        if let Some((child, _)) = self.shot_job.as_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// A runner is asked to stop (SIGTERM) and given time: it stops the app and an emulator / simulator it booted
/// itself, which takes seconds. A thread waits for it (killed after 60 s); the editor never blocks on it, and a
/// runner outlives an editor that quits meanwhile, finishing its own clean-up.
fn stop_patiently(child: &mut Child) {
    unsafe extern "C" {
        fn kill(pid: i32, signal: i32) -> i32;
    }
    unsafe { kill(child.id() as i32, 15) };
    // the Child moves to the thread (a placeholder that has exited stays behind)
    let mut owned = std::mem::replace(child, Command::new("/usr/bin/true").spawn().expect("/usr/bin/true"));
    std::thread::spawn(move || {
        for _ in 0..600 {
            if matches!(owned.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        let _ = owned.kill();
        let _ = owned.wait();
    });
    let _ = child.wait();
}

// ------------------------------------------------------------------------------------------ the toolchains

fn home() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").unwrap_or_default())
}

/// The SDK folders to look in, in order (as tools/android/sdk.mjs: Homebrew's android-commandlinetools sets
/// ANDROID_HOME to a folder with only some components; the rest are often in ~/Library/Android/sdk).
fn sdk_roots() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = ["ANDROID_HOME", "ANDROID_SDK_ROOT"].iter().filter_map(std::env::var_os).map(PathBuf::from).collect();
    roots.push(home().join("Library/Android/sdk"));
    roots.push(home().join("Android/Sdk"));
    roots.dedup();
    roots.into_iter().filter(|r| r.is_dir()).collect()
}

/// The first SDK folder that has this component (a folder or file under it).
fn sdk_with(component: &str) -> Option<PathBuf> {
    sdk_roots().into_iter().find(|r| r.join(component).exists())
}

pub fn android_sdk() -> Option<PathBuf> {
    sdk_with("platform-tools").or_else(|| sdk_with("build-tools"))
}

fn android_ndk() -> Option<PathBuf> {
    if let Some(ndk) = ["ANDROID_NDK_HOME", "ANDROID_NDK_ROOT"].iter().filter_map(std::env::var_os).map(PathBuf::from).find(|p| p.join("source.properties").exists()) {
        return Some(ndk);
    }
    for sdk in sdk_roots() {
        let mut versions: Vec<PathBuf> = std::fs::read_dir(sdk.join("ndk")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.join("source.properties").exists()).collect();
        versions.sort();
        if let Some(found) = versions.pop().or_else(|| Some(sdk.join("ndk-bundle")).filter(|p| p.join("source.properties").exists())) {
            return Some(found);
        }
    }
    None
}

fn adb() -> Option<PathBuf> {
    sdk_with("platform-tools/adb").map(|s| s.join("platform-tools/adb"))
}

fn output(program: &std::path::Path, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).to_string())
}

/// Xcode (not only the Command Line Tools) with simctl: Ok, or what to do.
fn xcode() -> Result<(), String> {
    let dir = output(std::path::Path::new("/usr/bin/xcode-select"), &["-p"]).unwrap_or_default();
    if !dir.contains(".app/Contents/Developer") {
        return Err(format!(
            "No Xcode: only the Command Line Tools are selected ({}).\nInstall Xcode from the App Store, open it once to install the iOS simulator, then run\n  sudo xcode-select -s /Applications/Xcode.app",
            if dir.trim().is_empty() { "nothing".to_string() } else { dir.trim().to_string() }
        ));
    }
    if output(std::path::Path::new("/usr/bin/xcrun"), &["--find", "simctl"]).is_none() {
        return Err("Xcode is there but simctl is not: open Xcode once (it installs its components), then try again.".into());
    }
    Ok(())
}

/// What an Android or iOS export needs before it starts. Other targets: Ok.
pub fn preflight_export(target: &str) -> Result<(), String> {
    match target {
        "android" => {
            let Some(_) = android_sdk() else {
                return Err("No Android SDK: install it with Android Studio, or `brew install --cask android-commandlinetools` and `sdkmanager \"platform-tools\" \"platforms;android-35\" \"build-tools;35.0.0\"` (set ANDROID_HOME if it is not in ~/Library/Android/sdk).".into());
            };
            if android_ndk().is_none() {
                return Err(format!("No Android NDK (looked in {}): install one with\n  sdkmanager --sdk_root=~/Library/Android/sdk \"ndk;30.0.16248370\"\n(or set ANDROID_NDK_HOME). The runtime is built for the phone with it.", sdk_roots().iter().map(|r| r.display().to_string()).collect::<Vec<_>>().join(", ")));
            }
            Ok(())
        }
        // without Xcode the iOS export builds the same UIKit player as a Mac Catalyst app (teammate ios): a stand-in
        // that runs on this Mac until Xcode is installed
        "ios" => Ok(()),
        _ => Ok(()),
    }
}

/// The iOS export's `--sdk`: the simulator with Xcode, else Mac Catalyst.
pub fn ios_sdk() -> &'static str {
    if xcode().is_ok() { "simulator" } else { "catalyst" }
}

/// Connected Android devices (serial, state) and the emulator images there are.
fn android_devices() -> (Vec<(String, String)>, Vec<String>) {
    let devices = adb()
        .and_then(|adb| output(&adb, &["devices"]))
        .map(|text| text.lines().skip(1).filter_map(|l| l.split_once('\t')).map(|(s, st)| (s.trim().to_string(), st.trim().to_string())).collect())
        .unwrap_or_default();
    let avds = sdk_with("emulator/emulator")
        .map(|s| s.join("emulator/emulator"))
        .and_then(|e| output(&e, &["-list-avds"]))
        .map(|t| t.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("INFO")).map(str::to_string).collect())
        .unwrap_or_default();
    (devices, avds)
}

/// Booted iOS simulators (udid, name); empty without Xcode.
fn ios_booted() -> Vec<(String, String)> {
    let Some(text) = output(std::path::Path::new("/usr/bin/xcrun"), &["simctl", "list", "devices", "booted", "-j"]) else { return Vec::new() };
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    v["devices"].as_object().into_iter().flat_map(|m| m.values()).flat_map(|l| l.as_array().cloned().unwrap_or_default()).map(|d| (d["udid"].as_str().unwrap_or("").to_string(), d["name"].as_str().unwrap_or("").to_string())).collect()
}

/// What a run on this target needs: Ok, or what to do (no device and no emulator, an unauthorised phone, no Xcode).
fn preflight_run(target: &str) -> Result<(), String> {
    let repo = crate::project::repo();
    match target {
        "android" => {
            if adb().is_none() {
                return Err("No adb: install the Android platform tools (`sdkmanager \"platform-tools\"`).".into());
            }
            let (devices, avds) = android_devices();
            if let Some((serial, _)) = devices.iter().find(|(_, st)| st == "unauthorized") {
                return Err(format!("The phone {serial} has not allowed USB debugging yet: unlock it and accept the \"Allow USB debugging?\" question, then run again."));
            }
            if !devices.iter().any(|(_, st)| st == "device") && avds.is_empty() {
                return Err("No device: connect an Android phone with USB debugging on (Settings > Developer options), or create an emulator (Android Studio's Device Manager, or `avdmanager create avd`).".into());
            }
            if !repo.join("tools/android/run.mjs").exists() {
                return Err("tools/android/run.mjs (install + launch + log, teammate android) is not in this checkout yet.".into());
            }
            Ok(())
        }
        "ios" => {
            if ios_sdk() == "simulator" {
                xcode()?;
            }
            if !repo.join("tools/ios/run.mjs").exists() {
                return Err("tools/ios/run.mjs (simulator install + launch + log, teammate ios) is not in this checkout yet.".into());
            }
            Ok(())
        }
        other => Err(format!("{other} has no device run")),
    }
}

// ------------------------------------------------------------------------------------------ the shell's side

impl Shell {
    /// `mobile.*` and `export.device-*`. False: not one of them.
    pub(crate) fn mobile_command(&mut self, id: &str, rest: &str) -> bool {
        match id {
            "mobile.run" => {
                let target = if rest.is_empty() { if self.export.target == "ios" { "ios" } else { "android" } } else { rest };
                if target != "android" && target != "ios" {
                    self.log("mobile", "error", format!("mobile.run: {target}? (android or ios)"));
                    return true;
                }
                // say what is missing before a long export
                if let Err(why) = preflight_export(target).and_then(|_| preflight_run(target)) {
                    self.mobile_fail(target, &why);
                    return true;
                }
                self.export.device.pending = true;
                self.run_command(&format!("export.run {target}"));
            }
            "export.device-run" => self.mobile_run_start(),
            "export.device-stop" => {
                if let Some((mut child, _, _, target)) = self.export.device.job.take() {
                    stop_patiently(&mut child);
                    self.export.device.status = "stopped".into();
                    self.log("mobile", "info", format!("{target} run stopped"));
                }
            }
            "export.device-shot" => self.mobile_shot(),
            "mobile.devices" => {
                let (devices, avds) = android_devices();
                let report = json!({ "android": { "sdk": android_sdk(), "ndk": android_ndk(), "devices": devices, "avds": avds }, "ios": { "xcode": xcode().err().unwrap_or_else(|| "ok".into()), "booted": ios_booted() } });
                self.log("mobile", "info", format!("devices: {report}"));
                println!("AGPU_MOBILE_DEVICES {report}");
            }
            _ => return false,
        }
        true
    }

    fn mobile_fail(&mut self, target: &str, why: &str) {
        let d = &mut self.export.device;
        d.pending = false;
        d.status = why.lines().next().unwrap_or("").to_string();
        d.info = Some(json!({ "ok": false, "target": target, "error": why }));
        self.log("mobile", "error", format!("{target}: {}", why.replace('\n', " ")));
        println!("AGPU_MOBILE {}", json!({ "event": "error", "target": target, "error": why }));
    }

    /// The export ended: a `mobile.run` goes on with the run when it went well.
    pub(crate) fn mobile_export_finished(&mut self) {
        if !std::mem::take(&mut self.export.device.pending) {
            return;
        }
        if self.export.result.as_ref().is_some_and(|r| r["ok"] == true) {
            self.mobile_run_start();
        } else {
            let target = self.export.target.clone();
            self.mobile_fail(&target, "the export did not finish: see the Export panel");
        }
    }

    fn mobile_run_start(&mut self) {
        let Some(result) = self.export.result.clone().filter(|r| r["ok"] == true && (r["target"] == "android" || r["target"] == "ios")) else {
            self.log("mobile", "error", "export.device-run: export the project for Android or iOS first".into());
            return;
        };
        let target = result["target"].as_str().unwrap_or("").to_string();
        if let Err(why) = preflight_run(&target) {
            self.mobile_fail(&target, &why);
            return;
        }
        if let Some((mut child, ..)) = self.export.device.job.take() {
            stop_patiently(&mut child);
        }
        let app = result["out"].as_str().unwrap_or("").to_string();
        let repo = crate::project::repo();
        let mut command = Command::new("node");
        command.arg(repo.join(format!("tools/{target}/run.mjs"))).arg(&app);
        let serial = self.export.device.serial.trim().to_string();
        if !serial.is_empty() {
            command.args([if target == "ios" { "--udid" } else { "--serial" }, &serial]);
        }
        if target == "android" {
            // an emulator the runner boots: the host GPU (Vulkan 1.3 on this Mac; SwiftShader's 1.2 is not enough)
            command.args(["--gpu", "host"]);
        }
        if target == "android" && crate::project::scripted() {
            // a test run leaves no emulator behind (the runner stops only one it started itself)
            command.arg("--stop-emulator");
        }
        // a multiplayer session runs: the app joins it (LAN address; the player's --join)
        if let Some(address) = self.net_join_address() {
            if target == "ios" {
                command.args(["--", "--join", &address]);
            } else {
                command.args(["--args", &format!("--join {address}")]);
            }
            self.log("mobile", "info", format!("{target}: the app joins the editor's session at {address}"));
        }
        command.current_dir(&repo).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        match command.spawn() {
            Ok(mut child) => {
                let lines = crate::export_panel::read_lines(&mut child);
                let d = &mut self.export.device;
                d.job = Some((child, lines, Instant::now(), target.clone()));
                d.log.clear();
                d.info = None;
                d.exit = None;
                d.status = format!("installing and launching on {}", if target == "ios" { "the simulator" } else { "the device / emulator" });
                self.log("mobile", "info", format!("{target}: run {app}"));
            }
            Err(e) => self.mobile_fail(&target, &format!("node could not start: {e}")),
        }
    }

    fn mobile_shot(&mut self) {
        let target = self.export.result.as_ref().and_then(|r| r["target"].as_str().map(str::to_string)).unwrap_or_else(|| self.export.target.clone());
        let dir = std::env::temp_dir().join("agpu-mobile-shots");
        let _ = std::fs::create_dir_all(&dir);
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let path = dir.join(format!("{target}-{stamp}.png"));
        let info = self.export.device.info.clone().unwrap_or(Value::Null);
        let child = match target.as_str() {
            "android" => {
                let Some(adb) = adb() else {
                    self.mobile_fail("android", "No adb: install the Android platform tools.");
                    return;
                };
                let serial = Some(self.export.device.serial.trim().to_string()).filter(|s| !s.is_empty()).or_else(|| info["serial"].as_str().map(str::to_string));
                let Ok(file) = std::fs::File::create(&path) else { return };
                let mut c = Command::new(adb);
                if let Some(s) = &serial {
                    c.args(["-s", s]);
                }
                c.args(["exec-out", "screencap", "-p"]).stdin(Stdio::null()).stdout(file).stderr(Stdio::null()).spawn()
            }
            "ios" if info["udid"].as_str().is_none() && info["screenshot"].as_str().is_some() => {
                // the Mac Catalyst stand-in: the runner's own screenshot is the device's
                self.export.device.shot = info["screenshot"].as_str().map(PathBuf::from);
                return;
            }
            "ios" => {
                if let Err(why) = xcode() {
                    self.mobile_fail("ios", &why);
                    return;
                }
                let udid = info["udid"].as_str().map(str::to_string).unwrap_or_else(|| "booted".into());
                Command::new("/usr/bin/xcrun").args(["simctl", "io", &udid, "screenshot"]).arg(&path).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()
            }
            other => {
                self.log("mobile", "error", format!("export.device-shot: {other} is not a device target"));
                return;
            }
        };
        match child {
            Ok(child) => self.export.device.shot_job = Some((child, path)),
            Err(e) => self.log("mobile", "error", format!("device screenshot: {e}")),
        }
    }

    /// Once a frame: the runner's lines (log -> the console), its end, a screenshot that finished.
    pub(crate) fn mobile_tick(&mut self) {
        let mut said = Vec::new();
        let mut ended = None;
        if let Some((child, lines, _, target)) = self.export.device.job.as_mut() {
            while let Ok(line) = lines.try_recv() {
                said.push((target.clone(), line));
            }
            if let Ok(Some(status)) = child.try_wait() {
                ended = Some((target.clone(), status.code().unwrap_or(-1)));
            }
        }
        for (target, line) in said {
            match line.strip_prefix("AGPU_EXPORT ").and_then(|j| serde_json::from_str::<Value>(j).ok()) {
                Some(event) => match event["event"].as_str().unwrap_or("") {
                    "log" => {
                        let text = event["message"].as_str().or(event["line"].as_str()).unwrap_or("").to_string();
                        let level = event["level"].as_str().unwrap_or("info").to_string();
                        self.log(&target, &level, text.clone());
                        self.export.device.log.push(text);
                        // the app talks: it runs (the runner's result line may only come when it ends)
                        if self.export.device.info.is_none() && self.export.device.log.len() > 4 {
                            self.export.device.status = format!("running: {} log lines", self.export.device.log.len());
                        }
                    }
                    "error" => {
                        let text = event["message"].as_str().unwrap_or("").to_string();
                        self.log("mobile", "error", format!("{target}: {text}"));
                        self.export.device.status = text.lines().next().unwrap_or("").to_string();
                    }
                    "progress" => self.export.device.status = format!("{}  {}", event["step"].as_str().unwrap_or(""), event["message"].as_str().unwrap_or("")),
                    "result" => {
                        let ok = event["ok"] == true;
                        self.export.device.status = if ok { format!("running on {}", event["device"].as_str().or(event["serial"].as_str()).or(event["udid"].as_str()).unwrap_or("the device")) } else { event["error"].as_str().unwrap_or("failed").lines().next().unwrap_or("").to_string() };
                        self.log("mobile", if ok { "info" } else { "error" }, format!("{target}: {}", self.export.device.status));
                        if let Some(shot) = event["screenshot"].as_str().filter(|s| !s.is_empty()) {
                            self.export.device.shot = Some(PathBuf::from(shot));
                        }
                        println!("AGPU_MOBILE {}", json!({ "event": "result", "target": target, "result": event }));
                        self.export.device.info = Some(event);
                    }
                    _ => {}
                },
                None if !line.trim().is_empty() => self.export.device.log.push(line),
                None => {}
            }
        }
        if let Some((target, code)) = ended {
            self.export.device.job = None;
            self.export.device.exit = Some(code);
            if code != 0 && self.export.device.info.as_ref().is_none_or(|i| i["ok"] == true) {
                self.export.device.status = format!("the {target} run ended (exit {code})");
            }
            println!("AGPU_MOBILE {}", json!({ "event": "exit", "target": target, "exit": code }));
        }
        let extra = self.export.device.log.len().saturating_sub(400);
        self.export.device.log.drain(..extra);
        let done = match self.export.device.shot_job.as_mut() {
            Some((child, _)) => matches!(child.try_wait(), Ok(Some(_))),
            None => false,
        };
        if done {
            let (mut child, path) = self.export.device.shot_job.take().unwrap();
            let ok = child.wait().is_ok_and(|s| s.success()) && std::fs::metadata(&path).is_ok_and(|m| m.len() > 100);
            if ok {
                self.log("mobile", "info", format!("device screenshot: {}", path.display()));
                println!("AGPU_MOBILE {}", json!({ "event": "screenshot", "path": path }));
                self.export.device.shot = Some(path);
            } else {
                self.log("mobile", "error", "device screenshot failed: is the device / emulator / simulator running?".into());
            }
        }
    }

    /// The result row's buttons of a finished Android / iOS export.
    pub(crate) fn mobile_buttons(&self, target: &str) -> Vec<Value> {
        let running = self.export.device.job.is_some();
        let mut b = vec![json!({ "t": "button", "id": if running { "device-stop" } else { "device-run" }, "text": if running { "Stop".to_string() } else if target == "ios" { "Run in simulator".to_string() } else { "Run on device / emulator".to_string() }, "style": if running { "danger" } else { "primary" } })];
        b.push(json!({ "t": "button", "id": "device-shot", "text": "Device screenshot", "style": "ghost" }));
        b
    }

    /// The panel's "Device" section: the target device, the run's state, its log, the last device screenshot.
    pub(crate) fn mobile_section(&self) -> Option<Value> {
        let d = &self.export.device;
        let mobile = self.export.target == "android" || self.export.target == "ios";
        if !mobile && d.job.is_none() && d.info.is_none() && d.shot.is_none() {
            return None;
        }
        let mut rows = vec![json!({ "t": "field", "id": "device-serial", "label": if self.export.target == "ios" { "Simulator UDID" } else { "Device serial" }, "value": d.serial, "placeholder": "empty: the first device (an emulator / simulator is started when none is there)" })];
        if d.pending && self.export.running() {
            rows.push(json!({ "t": "value", "label": "Run", "text": "after the export: install, launch, log", "style": "dim" }));
        }
        if !d.status.is_empty() {
            let failed = d.info.as_ref().is_some_and(|i| i["ok"] == false);
            rows.push(json!({ "t": "value", "label": "Run", "text": d.status, "style": if failed { "warn" } else if d.job.is_some() { "live" } else { "" } }));
        }
        if let Some(why) = d.info.as_ref().filter(|i| i["ok"] == false).and_then(|i| i["error"].as_str()) {
            for line in why.lines().skip(1).take(6) {
                rows.push(json!({ "t": "text", "style": "mono", "text": line }));
            }
        }
        if self.export.target == "ios" && ios_sdk() == "catalyst" {
            rows.push(json!({ "t": "text", "style": "dim", "text": "No Xcode: the iOS build runs as a Mac Catalyst app (the same UIKit player) until Xcode is installed; the simulator needs Xcode." }));
        }
        if d.job.is_none() && d.info.is_none() && !d.pending && !self.export.running() {
            rows.push(json!({ "t": "row", "gap": 6, "children": [{ "t": "button", "id": "device-run", "text": if self.export.target == "ios" { "Export + run in simulator" } else { "Export + run on device" }, "style": "primary" }, { "t": "text", "style": "dim", "text": "or the toolbar's Run on phone (mobile.run)" }] }));
        }
        if let Some(shot) = &d.shot {
            rows.push(json!({ "t": "image", "path": shot, "height": 320 }));
            rows.push(json!({ "t": "text", "style": "dim", "text": shot.display().to_string() }));
        }
        if !d.log.is_empty() {
            let lines: Vec<Value> = d.log.iter().rev().take(80).rev().map(|l| json!({ "t": "text", "style": "mono", "text": l })).collect();
            rows.push(json!({ "t": "section", "id": "device-log", "title": format!("Device log ({} lines)", d.log.len()), "children": [{ "t": "scroll", "id": "device-log-scroll", "children": lines }] }));
        }
        Some(json!({ "t": "section", "id": "device", "title": "Device", "children": rows }))
    }
}
