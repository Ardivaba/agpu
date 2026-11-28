//! The plugin spike's evidence, headless: builds plugins/hello, presses its button, edits its source, reloads it and
//! prints the panel after each step; then breaks it in four ways; then times the edit-to-live loop.
//!
//!   cargo build -j 4 -p agpu-plugin-runner && cargo run -j 4 -p agpu-plugin-host --bin plugin_test -- \
//!       [--transport wasm|native] [--runs N] [--compiler fast|speed|winch] [--cold] [--plugin DIR] [--env KEY=VALUE]...
//!
//! --transport wasm (the default): the plugin as a WebAssembly component. native: the same plugin as a child process.
//!
//! It works on a copy of the plugin under target/spike2/, so the plugin in the tree is not touched. Exit code 0 = every
//! check passed.
use agpu_plugin_host::{Builder, Compiler, DevLoop, Host, PluginError, ReloadOutcome, SceneFile, Services, SharedScene, Transport};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

struct Test {
    host: Host,
    builder: Builder,
    dev: DevLoop,
    source: PathBuf,
    failures: u32,
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

impl Test {
    fn check(&mut self, what: &str, ok: bool) {
        println!("  {} {what}", if ok { "ok  " } else { "FAIL" });
        if !ok {
            self.failures += 1;
        }
    }

    fn panel(&mut self) -> String {
        match self.dev.plugin.render() {
            Ok(tree) => tree.to_text(),
            Err(e) => format!("({e})\n"),
        }
    }

    fn show(&mut self) -> String {
        let text = self.panel();
        for line in text.lines() {
            println!("    | {line}");
        }
        text
    }

    fn press(&mut self, id: &str) -> Result<(), PluginError> {
        self.dev.plugin.event(id)
    }

    /// Waits for the loop to notice a change and finish with it. Returns the outcome and the time from `since` until
    /// the plugin answered a render after it.
    fn wait(&mut self, since: Instant) -> (ReloadOutcome, f64) {
        loop {
            if let Some(outcome) = self.dev.poll(&self.host, &self.builder) {
                let _ = self.dev.plugin.render();
                return (outcome, ms(since.elapsed()));
            }
            assert!(since.elapsed() < Duration::from_secs(300), "the change was never noticed");
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    /// Saves `text` as the plugin's source and waits for the reload.
    fn save(&mut self, text: &str) -> (ReloadOutcome, f64) {
        let since = Instant::now();
        std::fs::write(&self.source, text).expect("write the plugin source");
        self.wait(since)
    }
}

fn replace(text: &str, from: &str, to: &str) -> String {
    assert!(text.contains(from), "the plugin source no longer has `{from}`");
    text.replacen(from, to, 1)
}

fn copy_plugin(from: &Path, to: &Path) {
    let _ = std::fs::remove_dir_all(to);
    std::fs::create_dir_all(to.join("src")).unwrap();
    // the copy lives elsewhere: its relative path dependencies become absolute
    let cargo = std::fs::read_to_string(from.join("Cargo.toml")).unwrap();
    let base = from.canonicalize().unwrap();
    let cargo = cargo.replace("path = \"../", &format!("path = \"{}/../", base.display()));
    std::fs::write(to.join("Cargo.toml"), cargo).unwrap();
    // read and write, not fs::copy: a copy keeps the file's old modification time, and cargo would take a target
    // folder built from a later edit as up to date
    std::fs::write(to.join("agpu.toml"), std::fs::read(from.join("agpu.toml")).unwrap()).unwrap();
    for entry in std::fs::read_dir(from.join("src")).unwrap().flatten() {
        std::fs::write(to.join("src").join(entry.file_name()), std::fs::read(entry.path()).unwrap()).unwrap();
    }
}

fn main() {
    let editor_rs = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().unwrap();
    let repo = editor_rs.join("..").canonicalize().unwrap();
    let mut runs = 8usize;
    let mut compiler = Compiler::CraneliftFast;
    let mut cold = false;
    let mut transport = Transport::Wasm;
    let mut plugin_dir = editor_rs.join("plugins/hello");
    let mut extra_env = Vec::new();
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--runs" => runs = args.next().and_then(|v| v.parse().ok()).expect("--runs N"),
            "--compiler" => {
                compiler = match args.next().as_deref() {
                    Some("fast") => Compiler::CraneliftFast,
                    Some("speed") => Compiler::CraneliftSpeed,
                    Some("winch") => Compiler::Winch,
                    _ => panic!("--compiler fast|speed|winch"),
                }
            }
            "--cold" => cold = true,
            "--transport" => {
                transport = match args.next().as_deref() {
                    Some("wasm") => Transport::Wasm,
                    Some("native") => Transport::Native,
                    _ => panic!("--transport wasm|native"),
                }
            }
            "--plugin" => plugin_dir = PathBuf::from(args.next().expect("--plugin DIR")),
            "--env" => {
                let pair = args.next().expect("--env KEY=VALUE");
                let (k, v) = pair.split_once('=').expect("--env KEY=VALUE");
                extra_env.push((k.to_string(), v.to_string()));
            }
            other => panic!("unknown option {other}"),
        }
    }

    let native = transport == Transport::Native;
    let work = editor_rs.join("target/spike2").join(format!("{}-{}", plugin_dir.file_name().unwrap().to_string_lossy(), if native { "native" } else { "wasm" }));
    copy_plugin(&plugin_dir, &work);
    let mut builder = Builder::detect().expect("a toolchain with wasm32-wasip2");
    builder.target_dir = Some(editor_rs.join("target/spike2/plugin-target"));
    builder.extra_env = extra_env;
    if cold {
        let _ = std::fs::remove_dir_all(builder.target_dir.as_ref().unwrap());
    }
    println!("toolchain: {}", builder.toolchain_bin.display());
    println!("transport: {transport:?}{}", if native { String::new() } else { format!(" ({compiler:?})") });

    let scene_path = repo.join("examples/cpu-components/scene.json");
    let scene: SharedScene = Arc::new(Mutex::new(SceneFile::load(&scene_path).expect("the example's scene")));
    let start = Instant::now();
    let host = Host::new(compiler).expect("the Wasmtime engine");
    let engine_ms = ms(start.elapsed());

    let start = Instant::now();
    let wasm = builder.build(&work, transport).unwrap_or_else(|e| panic!("the first build failed:\n{}", e.output));
    let first_build_ms = ms(start.elapsed());
    let wasm_bytes = std::fs::metadata(&wasm).unwrap().len();
    let start = Instant::now();
    let dev = DevLoop::start(&host, &builder, transport, &work, Services::new(scene.clone())).expect("load the plugin");
    let first_load_ms = ms(start.elapsed());
    println!("engine {engine_ms:.0} ms, {} build {first_build_ms:.0} ms, artifact {} ({wasm_bytes} bytes), no-op build + load + init {first_load_ms:.0} ms",
        if cold { "cold" } else { "first" }, wasm.file_name().unwrap().to_string_lossy());

    let source = work.join("src/lib.rs");
    let original = std::fs::read_to_string(&source).unwrap();
    let mut t = Test { host, builder, dev, source, failures: 0 };

    println!("\n1. the panel, then three presses");
    let text = t.show();
    t.check("the counter starts at 0", text.contains("label \"Count: 0\""));
    t.check("the entity names come from the scene JSON", text.contains("label \"6 entities\"") && text.contains("label \"Spinner (CPU, GPU#)\""));
    for _ in 0..3 {
        t.press("count").unwrap();
    }
    let text = t.show();
    t.check("three presses: Count: 3", text.contains("label \"Count: 3\""));
    let log = t.dev.plugin.log().lock().unwrap().clone();
    t.check("the plugin's log line reached the host", log.iter().any(|l| l == "hello: ready"));

    println!("\n2. edit the source (a label and the increment), save: hot reload with state");
    let edited = replace(&replace(&original, "Hello from a plugin", "Hello again, reloaded"), "const INCREMENT: u64 = 1;", "const INCREMENT: u64 = 10;");
    let (outcome, total) = t.save(&edited);
    println!("  reload: {} (build {:.0} ms, compile {:.0} ms, swap {:.1} ms, state {} bytes, edit to live {total:.0} ms)",
        outcome.error.as_deref().unwrap_or("live"), outcome.build_ms, outcome.swap.compile_ms, outcome.swap.swap_ms, outcome.swap.state_bytes);
    let text = t.show();
    t.check("the reload succeeded", outcome.error.is_none() &&  t.dev.plugin.generation() == 2);
    t.check("the counter is still 3", text.contains("label \"Count: 3\""));
    t.check("the new label shows", text.contains("label \"Hello again, reloaded\"") && text.contains("\"Add 10\""));
    t.press("count").unwrap();
    let text = t.panel();
    t.check("the next press uses the new increment: Count: 13", text.contains("label \"Count: 13\""));

    println!("\n3. break the source (a compile error), save: the old plugin keeps answering");
    let broken = replace(&edited, "self.counter += INCREMENT;", "self.counter += INCREMENT\n            this is not rust");
    let (outcome, total) = t.save(&broken);
    let error = outcome.error.clone().unwrap_or_default();
    println!("  reload: failed in {total:.0} ms; the compiler said:");
    for line in error.lines().filter(|l| l.contains("error")).take(3) {
        println!("    > {line}");
    }
    t.check("the reload failed with the compiler's error", error.starts_with("build failed") && error.contains("src/lib.rs"));
    t.press("count").unwrap();
    let text = t.show();
    t.check("the old instance still answers: Count: 23, generation 2", text.contains("label \"Count: 23\"") &&  t.dev.plugin.generation() == 2);

    println!("\n4. a build that panics in restore-state: the old plugin keeps answering");
    let bad_restore = replace(&edited, "fn restore_state(&mut self, state: &[u8]) {", "fn restore_state(&mut self, state: &[u8]) {\n        if !state.is_empty() { panic!(\"cannot read the old state\"); }");
    let (outcome, _) = t.save(&bad_restore);
    let error = outcome.error.clone().unwrap_or_default();
    println!("  reload: {error}");
    t.check("the reload was refused (the new build failed in restore-state)", error.starts_with("restore-state of the new build") && error.contains("cannot read the old state") || error.contains("panicked"));
    t.press("count").unwrap();
    let text = t.panel();
    t.check("the old instance still answers: Count: 33", text.contains("label \"Count: 33\"") && t.dev.plugin.disabled().is_none());

    println!("\n5. a write without the capability, then with it");
    let (outcome, _) = t.save(&edited);
    t.check("back to the good source", outcome.error.is_none());
    t.press("rename").unwrap();
    let text = t.show();
    t.check("rename-entity is refused: scene.write is not granted", text.contains("scene.write is not granted") && scene.lock().unwrap().entity_names()[0] == "Floor");
    let manifest_path = t.dev.plugin.dir().join("agpu.toml");
    let manifest = std::fs::read_to_string(&manifest_path).unwrap();
    let since = Instant::now();
    std::fs::write(&manifest_path, replace(&manifest, "scene = [\"read\"]", "scene = [\"read\", \"write\"]")).unwrap();
    let (outcome, total) = t.wait(since);
    t.check(&format!("agpu.toml changed: applied without a build in {total:.0} ms"), outcome.manifest_only && outcome.error.is_none());
    t.press("rename").unwrap();
    let text = t.show();
    t.check("with scene.write the entity is renamed (the host's scene changed)", text.contains("label \"Renamed by hello\"") && scene.lock().unwrap().entity_names()[0] == "Renamed by hello");

    println!("\n6. a plugin that loops forever: stopped ({}), disabled, the host goes on", if native { "the call's timeout, the process is killed" } else { "by fuel" });
    let looping = replace(&edited, "self.counter += INCREMENT;", "loop { self.counter = self.counter.wrapping_add(std::hint::black_box(1)); }");
    let (outcome, _) = t.save(&looping);
    t.check("the looping build loads (nothing is wrong until it is called)", outcome.error.is_none());
    let start = Instant::now();
    let result = t.press("count");
    let stopped_ms = ms(start.elapsed());
    println!("  press: {} (after {stopped_ms:.0} ms)", result.as_ref().err().map(|e| e.to_string()).unwrap_or("returned".into()));
    t.check("the call was stopped", matches!(&result, Err(PluginError::Stopped(why)) if why.contains(if native { "no answer" } else { "fuel" })));
    let again = t.dev.plugin.render();
    t.check("the plugin is disabled, and the host is still here", matches!(again, Err(PluginError::Disabled(_))) && t.dev.plugin.disabled().is_some());

    println!("\n7. a panic, an abort{}", if native { "" } else { ", and a plugin that takes memory forever" });
    let panicking = replace(&edited, "self.counter += INCREMENT;", "panic!(\"the counter is broken\");");
    let (outcome, _) = t.save(&panicking);
    t.check("a reload brings a disabled plugin back", outcome.error.is_none() && t.dev.plugin.disabled().is_none());
    let result = t.press("count");
    println!("  panic: {}", result.as_ref().err().map(|e| e.to_string()).unwrap_or("returned".into()));
    t.check("a panic stops the plugin, with its message", matches!(&result, Err(PluginError::Stopped(why)) if why.contains("panicked")) && t.dev.plugin.disabled().is_some());
    let aborting = replace(&edited, "self.counter += INCREMENT;", "std::process::abort();");
    let (outcome, _) = t.save(&aborting);
    let result = t.press("count");
    println!("  abort: {}", result.as_ref().err().map(|e| e.to_string()).unwrap_or("returned".into()));
    t.check("an abort stops the plugin only", outcome.error.is_none() && matches!(&result, Err(PluginError::Stopped(_))) && t.dev.plugin.disabled().is_some());
    if !native {
        // a native plugin has no memory limit (it is a process with the user's rights), so this is not run for it
        let hog = replace(&edited, "self.counter += INCREMENT;", "let mut hoard: Vec<Vec<u8>> = Vec::new(); loop { hoard.push(Vec::with_capacity(16 << 20)); }");
        let (outcome, _) = t.save(&hog);
        let result = t.press("count");
        println!("  memory: {}", result.as_ref().err().map(|e| e.to_string()).unwrap_or("returned".into()));
        t.check("the memory limit stops it (a trap, not fuel)", outcome.error.is_none() && matches!(&result, Err(PluginError::Stopped(why)) if why.contains("trap")));
    }
    let (outcome, _) = t.save(&edited);
    let text = t.panel();
    t.check("the fixed source loads again (a stopped plugin has no state to carry: Count: 0)", outcome.error.is_none() && text.contains("label \"Count: 0\""));

    println!("\n8. edit-to-live, {runs} incremental edits (save -> the new instance answers a render)");
    println!("  run   total   detect+other   cargo   {}   swap", if native { "  start" } else { "compile" });
    let mut totals = Vec::new();
    let mut builds = Vec::new();
    let mut compiles = Vec::new();
    for run in 0..runs {
        t.press("count").unwrap();
        let text = replace(&edited, "Hello again, reloaded", &format!("Edit number {run}"));
        let (outcome, total) = t.save(&text);
        let panel = t.panel();
        let ok = outcome.error.is_none() && panel.contains(&format!("Edit number {run}")) && panel.contains(&format!("Count: {}", (run + 1) * 10));
        if !ok {
            t.check(&format!("run {run}: the edit is live with its state"), false);
        }
        let other = total - outcome.build_ms - outcome.swap.compile_ms - outcome.swap.swap_ms;
        println!("  {run:>3} {total:>7.0} {other:>14.1} {:>7.0} {:>9.1} {:>6.2}", outcome.build_ms, outcome.swap.compile_ms, outcome.swap.swap_ms);
        totals.push(total);
        builds.push(outcome.build_ms);
        compiles.push(outcome.swap.compile_ms);
    }
    let median = |v: &mut Vec<f64>| {
        v.sort_by(|a, b| a.partial_cmp(b).unwrap());
        v[v.len() / 2]
    };
    if runs > 0 {
        let (min, max) = (totals.iter().cloned().fold(f64::MAX, f64::min), totals.iter().cloned().fold(0.0, f64::max));
        println!("  edit-to-live: median {:.0} ms (min {min:.0}, max {max:.0}); cargo median {:.0} ms; {} median {:.1} ms",
            median(&mut totals), median(&mut builds), if native { "process start + load" } else { "component compile" }, median(&mut compiles));
    }

    println!("\n9. one call with a large tree, and memory");
    t.press("big").unwrap();
    let nodes = t.dev.plugin.render().map(|tree| tree.count()).unwrap_or(0);
    let mut render_us: Vec<f64> = (0..2000)
        .map(|_| {
            let start = Instant::now();
            let _ = t.dev.plugin.render();
            start.elapsed().as_secs_f64() * 1e6
        })
        .collect();
    let mut event_us: Vec<f64> = (0..2000)
        .map(|_| {
            let start = Instant::now();
            let _ = t.dev.plugin.event("nothing");
            start.elapsed().as_secs_f64() * 1e6
        })
        .collect();
    render_us.sort_by(|a, b| a.partial_cmp(b).unwrap());
    event_us.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!("  render() of {nodes} nodes (with one scene read inside): median {:.0} us, p99 {:.0} us", render_us[1000], render_us[1980]);
    println!("  on-event (an id the plugin ignores): median {:.1} us, p99 {:.1} us", event_us[1000], event_us[1980]);
    let rss = |pid: u32| -> f64 {
        let out = std::process::Command::new("ps").args(["-o", "rss=", "-p", &pid.to_string()]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().parse::<f64>().unwrap_or(0.0) / 1024.0
    };
    match &t.dev.plugin {
        agpu_plugin_host::AnyPlugin::Native(p) => println!("  memory: the plugin's process {:.1} MB resident (this host process: {:.1} MB)", p.pid().map(rss).unwrap_or(0.0), rss(std::process::id())),
        agpu_plugin_host::AnyPlugin::Wasm(_) => {
            // what one more instance of the same component costs the host process
            let before = rss(std::process::id());
            let extra: Vec<_> = (0..20).filter_map(|_| agpu_plugin_host::Plugin::load(&t.host, t.dev.plugin.dir(), &wasm, Services::new(scene.clone())).ok()).collect();
            let after = rss(std::process::id());
            println!("  memory: this host process {before:.1} MB resident; {} more instances (each compiled again) add {:.2} MB each", extra.len(), (after - before) / extra.len().max(1) as f64);
        }
    }

    println!("\n{}", if t.failures == 0 { "PASS: every check passed".to_string() } else { format!("FAIL: {} check(s) failed", t.failures) });
    std::process::exit(if t.failures == 0 { 0 } else { 1 });
}
