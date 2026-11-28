//! The bus spike's evidence, headless: the hub with two plugins in two languages on it: plugins/hello (Rust, a
//! native process) and plugins/pytools (Python, in the Python host). They call the editor and each other, both are
//! hot-reloaded with their state, and the round trips are timed.
//!
//!   cargo build -j 4 -p agpu-plugin-runner && cargo run -j 4 -p agpu-plugin-host --bin bus_test -- [--runs N]
//!
//! Works on copies under target/spike2/. Exit code 0 = every check passed.
use agpu_plugin_host::bus::{Hub, Launch};
use agpu_plugin_host::{Builder, SceneFile, Services, SharedScene, Transport, Watcher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

fn replace(text: &str, from: &str, to: &str) -> String {
    assert!(text.contains(from), "the source no longer has `{from}`");
    text.replacen(from, to, 1)
}

fn copy_dir(from: &Path, to: &Path) {
    let _ = std::fs::remove_dir_all(to);
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap().flatten() {
        let (path, target) = (entry.path(), to.join(entry.file_name()));
        if path.is_dir() {
            if entry.file_name() != "target" && entry.file_name() != "__pycache__" {
                copy_dir(&path, &target);
            }
        } else {
            let mut bytes = std::fs::read(&path).unwrap();
            if entry.file_name() == "Cargo.toml" {
                // the copy lives elsewhere: its relative path dependencies become absolute
                bytes = String::from_utf8(bytes).unwrap().replace("path = \"../", &format!("path = \"{}/../", from.canonicalize().unwrap().display())).into_bytes();
            }
            std::fs::write(target, bytes).unwrap(); // written, not copied: a fresh modification time for cargo
        }
    }
}

fn micros(mut samples: Vec<f64>) -> (f64, f64) {
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    (samples[samples.len() / 2], samples[samples.len() * 99 / 100])
}

fn timed(n: usize, mut f: impl FnMut()) -> (f64, f64) {
    micros((0..n).map(|_| { let start = Instant::now(); f(); start.elapsed().as_secs_f64() * 1e6 }).collect())
}

fn main() {
    let editor_rs = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().unwrap();
    let repo = editor_rs.join("..").canonicalize().unwrap();
    let mut runs = 8usize;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--runs" => runs = args.next().and_then(|v| v.parse().ok()).expect("--runs N"),
            other => panic!("unknown option {other}"),
        }
    }
    let mut failures = 0;
    let mut check = |what: &str, ok: bool| {
        println!("  {} {what}", if ok { "ok  " } else { "FAIL" });
        if !ok {
            failures += 1;
        }
    };

    let rust_dir = editor_rs.join("target/spike2/bus-hello");
    let python_dir = editor_rs.join("target/spike2/bus-pytools");
    copy_dir(&editor_rs.join("plugins/hello"), &rust_dir);
    copy_dir(&editor_rs.join("plugins/pytools"), &python_dir);
    let mut builder = Builder::detect().expect("a Rust toolchain");
    builder.target_dir = Some(editor_rs.join("target/spike2/plugin-target"));
    let python = PathBuf::from("/usr/bin/python3");
    let python_launch = Launch::Python { python: python.clone(), host_script: editor_rs.join("hosts/python/agpu_host.py") };

    let scene: SharedScene = Arc::new(Mutex::new(SceneFile::load(&repo.join("examples/cpu-components/scene.json")).expect("the example's scene")));
    let mut hub = Hub::new(Services::new(scene.clone())).expect("the hub");
    println!("bus: {}", hub.socket.display());

    let library = builder.build(&rust_dir, Transport::Native).unwrap_or_else(|e| panic!("the Rust plugin did not build:\n{}", e.output));
    let rust_launch = |library: &Path| Launch::Rust { runner: builder.runner.clone(), library: library.to_path_buf() };
    let start = Instant::now();
    let rust = hub.start(&rust_dir, &rust_launch(&library)).expect("start the Rust plugin");
    let rust_start = start.elapsed().as_secs_f64() * 1000.0;
    let start = Instant::now();
    let py = hub.start(&python_dir, &python_launch).expect("start the Python plugin");
    println!("started: hello (Rust process) in {rust_start:.0} ms, pytools (Python host) in {:.0} ms", start.elapsed().as_secs_f64() * 1000.0);

    let show = |hub: &mut Hub, id| {
        let text = hub.render(id).map(|t| t.to_text()).unwrap_or_else(|e| format!("({e})\n"));
        for line in text.lines().take(14) {
            println!("    | {line}");
        }
        text
    };

    println!("\n1. two panels from two languages, each reading the scene through the editor");
    let text = show(&mut hub, rust);
    check("the Rust panel: counter 0 and the scene's six entities", text.contains("label \"Count: 0\"") && text.contains("label \"6 entities\""));
    let text = show(&mut hub, py);
    check("the Python panel: a label, a button, the entity list", text.contains("label \"Python tools\"") && text.contains("button #press") && text.contains("label \"FPS Camera\""));
    let log = hub.log.lock().unwrap().clone();
    check("both plugins' log lines reached the editor", log.iter().any(|l| l == "hello: ready") && log.iter().any(|l| l == "pytools: ready"));

    println!("\n2. presses, and Rust calling Python's service through the editor");
    for _ in 0..3 {
        hub.event(rust, "count").unwrap();
    }
    hub.event(py, "press").unwrap();
    hub.event(py, "press").unwrap();
    hub.event(rust, "shout").unwrap();
    let text = show(&mut hub, rust);
    check("Rust shows what Python's text-tools.shout answered: COUNT IS 3!", text.contains("label \"COUNT IS 3!\"") && text.contains("label \"Count: 3\""));
    let text = hub.render(py).unwrap().to_text();
    check("Python counted its presses and the call it served", text.contains("Pressed 2 times") && text.contains("shout() served 1 times"));

    println!("\n3. hot reload of the Python plugin: {runs} edits (save -> the new code answers a render)");
    let py_source_path = python_dir.join("plugin.py");
    let py_source = std::fs::read_to_string(&py_source_path).unwrap();
    let mut watcher = Watcher::flat(&python_dir);
    let mut totals = Vec::new();
    for run in 0..runs {
        let edited = replace(&replace(&py_source, "\"Python tools\"", &format!("\"Python tools, edit {run}\"")), "text.upper() + \"!\"", &format!("text.upper() + \"!!{run}\""));
        let since = Instant::now();
        std::fs::write(&py_source_path, edited).unwrap();
        while watcher.poll() == agpu_plugin_host::Change::None {
            std::thread::sleep(std::time::Duration::from_micros(500));
        }
        let reloaded = hub.reload_in_host(py);
        let text = hub.render(py).map(|t| t.to_text()).unwrap_or_default();
        totals.push(since.elapsed().as_secs_f64() * 1000.0);
        if reloaded.is_err() || !text.contains(&format!("edit {run}")) || !text.contains("Pressed 2 times") {
            check(&format!("run {run}: the edit is live with its state ({reloaded:?})"), false);
        }
    }
    let (median, _) = micros(totals.clone());
    println!("  edit-to-live: median {median:.1} ms (min {:.1}, max {:.1})", totals.iter().cloned().fold(f64::MAX, f64::min), totals.iter().cloned().fold(0.0, f64::max));
    hub.event(rust, "shout").unwrap();
    let text = hub.render(rust).unwrap().to_text();
    check("the state survived, and Rust now gets the edited service's answer", text.contains(&format!("COUNT IS 3!!{}", runs - 1)));
    std::fs::write(&py_source_path, replace(&py_source, "def render(self):", "def render(self) this is not python:")).unwrap();
    watcher.poll();
    let refused = hub.reload_in_host(py);
    println!("  a syntax error: {}", refused.as_ref().err().cloned().unwrap_or_default());
    let text = hub.render(py).map(|t| t.to_text()).unwrap_or_default();
    check("broken Python is refused and the old plugin keeps answering", refused.is_err() && text.contains("Pressed 2 times") && hub.plugin(py).disabled.is_none());
    std::fs::write(&py_source_path, &py_source).unwrap();
    hub.reload_in_host(py).unwrap();

    println!("\n4. hot reload of the Rust plugin: {runs} edits (save -> cargo -> new process -> state -> a render)");
    let rust_source_path = rust_dir.join("src/lib.rs");
    let rust_source = std::fs::read_to_string(&rust_source_path).unwrap();
    let mut watcher = Watcher::new(&rust_dir);
    println!("  run   total   cargo   start   handover");
    let mut totals = Vec::new();
    let mut builds = Vec::new();
    for run in 0..runs {
        let since = Instant::now();
        std::fs::write(&rust_source_path, replace(&rust_source, "Hello from a plugin", &format!("Hello, edit {run}"))).unwrap();
        while watcher.poll() == agpu_plugin_host::Change::None {
            std::thread::sleep(std::time::Duration::from_micros(500));
        }
        let build_start = Instant::now();
        let library = builder.build(&rust_dir, Transport::Native).unwrap_or_else(|e| panic!("{}", e.output));
        let build_ms = build_start.elapsed().as_secs_f64() * 1000.0;
        let swapped = hub.reload_process(rust, &rust_launch(&library));
        let text = hub.render(rust).map(|t| t.to_text()).unwrap_or_default();
        let total = since.elapsed().as_secs_f64() * 1000.0;
        let (start_ms, swap_ms) = swapped.clone().unwrap_or((0.0, 0.0));
        println!("  {run:>3} {total:>7.0} {build_ms:>7.0} {start_ms:>7.0} {swap_ms:>10.1}");
        if swapped.is_err() || !text.contains(&format!("edit {run}")) || !text.contains("Count: 3") {
            check(&format!("run {run}: the edit is live with its state ({swapped:?})"), false);
        }
        totals.push(total);
        builds.push(build_ms);
    }
    println!("  edit-to-live: median {:.0} ms (cargo median {:.0} ms)", micros(totals).0, micros(builds).0);
    std::fs::write(&rust_source_path, replace(&rust_source, "self.counter += INCREMENT;", "self.counter += INCREMENT\n this is not rust")).unwrap();
    let broken = builder.build(&rust_dir, Transport::Native);
    hub.event(rust, "count").unwrap();
    let text = hub.render(rust).unwrap().to_text();
    check("a build error keeps the old Rust process: Count: 4", broken.is_err() && text.contains("Count: 4"));
    hub.event(rust, "shout").unwrap();
    check("the reloaded Rust process still reaches Python's service", hub.render(rust).unwrap().to_text().contains("COUNT IS 4!"));

    println!("\n5. round trips on the bus (JSON lines over a Unix socket), microseconds: median / p99");
    let (m, p) = timed(2000, || { hub.event(rust, "nothing").unwrap(); });
    println!("  editor -> Rust plugin, a small request:            {m:>7.0} / {p:>5.0}");
    let (m, p) = timed(2000, || { hub.event(py, "nothing").unwrap(); });
    println!("  editor -> Python plugin, a small request:          {m:>7.0} / {p:>5.0}");
    hub.event(rust, "big").unwrap();
    hub.event(py, "big").unwrap();
    let nodes_rust = hub.render(rust).unwrap().count();
    let nodes_py = hub.render(py).unwrap().count();
    let (m, p) = timed(1000, || { hub.render(rust).unwrap(); });
    println!("  editor -> Rust plugin, render of {nodes_rust} nodes:        {m:>7.0} / {p:>5.0}   (the plugin reads the scene inside: 1 more round trip)");
    let (m, p) = timed(1000, || { hub.render(py).unwrap(); });
    println!("  editor -> Python plugin, render of {nodes_py} nodes:      {m:>7.0} / {p:>5.0}   (same)");
    hub.event(rust, "bench-shout").unwrap();
    hub.event(py, "bench-scene").unwrap();
    let log = hub.log.lock().unwrap().clone();
    let line = |key: &str| log.iter().rev().find(|l| l.starts_with(key)).cloned().unwrap_or_else(|| format!("{key}: (no result)"));
    println!("  Rust plugin -> hub -> Python plugin -> back (text-tools.shout): {}", line("bench-shout").trim_start_matches("bench-shout "));
    println!("  Python plugin -> editor (scene.entityNames):                    {}", line("bench-scene").trim_start_matches("bench-scene "));
    check("the plugin-to-plugin and plugin-to-editor timings came back", log.iter().any(|l| l.starts_with("bench-shout")) && log.iter().any(|l| l.starts_with("bench-scene")));
    let rss = |pid: Option<u32>| -> f64 {
        let Some(pid) = pid else { return 0.0 };
        let out = std::process::Command::new("ps").args(["-o", "rss=", "-p", &pid.to_string()]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().parse::<f64>().unwrap_or(0.0) / 1024.0
    };
    println!("  memory: Rust plugin process {:.1} MB, Python host {:.1} MB, this hub process {:.1} MB", rss(hub.pid(rust)), rss(hub.pid(py)), rss(Some(std::process::id())));

    println!("\n6. the Python host is killed: only it stops");
    hub.kill(py);
    let dead = hub.render(py);
    println!("  render: {}", dead.as_ref().err().cloned().unwrap_or_default());
    hub.event(rust, "shout").unwrap();
    let text = hub.render(rust).unwrap().to_text();
    check("Python is disabled; Rust keeps running and is told its service is gone", dead.is_err() && hub.plugin(py).disabled.is_some() && text.contains("no running plugin provides text-tools"));
    let back = hub.start(&python_dir, &python_launch);
    hub.event(rust, "shout").unwrap();
    check("a restarted Python host serves the service again", back.is_ok() && hub.render(rust).unwrap().to_text().contains("COUNT IS 4!"));

    drop(hub);
    println!("\n{}", if failures == 0 { "PASS: every check passed".to_string() } else { format!("FAIL: {failures} check(s) failed") });
    std::process::exit(if failures == 0 { 0 } else { 1 });
}
