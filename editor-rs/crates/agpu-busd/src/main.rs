//! `agpu-bus`: the editor's hub without the editor. See `agpu-bus help`.

use agpu_bus::conformance;
use agpu_bus::{BusEvent, HostStatus, HostsConfig, Hub, HubConfig, JsonScene, ui};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const HELP: &str = "agpu-bus: the A&GPU editor's message hub, headless (bus protocol v0)

  agpu-bus run <project> [--watch]            start every host of <project>/Editor, print every view's tree;
                                              --watch: stay up, reload plugins on edits, print what changes (Ctrl-C ends)
  agpu-bus conformance <plugin dir> [--eco E] the contract's checks for one hello plugin, with a stub scene and stub
                                              services; exit code 0 when all pass; --verbose prints the host's log
  agpu-bus call <project> <service> <method> [params JSON]     call a plugin's service as the editor, print the answer
  agpu-bus event <project> <plugin> <view> <id> <kind> [value JSON]   send one UI event, print the tree after it
  agpu-bus play <project> <step>...           one run with every view open, the steps in order:
                                                <plugin>/<view>/<id>:<kind>[:<value JSON>]   a UI event; several joined
                                                                with `+` are sent at the same moment
                                                reload:<plugin> hot reload, as after an edit
                                                command:<id>    run a command          wait:<ms>   let messages settle
                                                kill:<host>     kill a host's process and wait until it runs again
                                                show            every view's texts, one line per view
  agpu-bus bench [<project>] [--n 1000]       round-trip times; default project: the reference host's
  agpu-bus toolchains [<project>]             which runtimes are present (all of hosts.json, or the project's)

  everywhere: --hosts <hosts.json> (default: AGPU_HOSTS_JSON, else the source tree's hosts/hosts.json),
              --trace (every message on stderr; also AGPU_BUS_TRACE=1)
  Hosts may build (cargo, dotnet, gradle, go): run agpu-bus through the team's build lock.";

static INTERRUPTED: AtomicBool = AtomicBool::new(false);
static GRACEFUL: AtomicBool = AtomicBool::new(false);

extern "C" fn on_signal(_: libc::c_int) {
    INTERRUPTED.store(true, Ordering::SeqCst);
}

/// Ctrl-C and SIGTERM never leave a host running or a source file changed.
fn guard_signals() {
    // SAFETY: the handler only stores to an atomic.
    unsafe {
        libc::signal(libc::SIGINT, on_signal as extern "C" fn(libc::c_int) as libc::sighandler_t);
        libc::signal(libc::SIGTERM, on_signal as extern "C" fn(libc::c_int) as libc::sighandler_t);
    }
    std::thread::spawn(|| {
        loop {
            std::thread::sleep(Duration::from_millis(50));
            if INTERRUPTED.load(Ordering::SeqCst) {
                if GRACEFUL.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_secs(5)); // the main loop is shutting the hosts down
                }
                conformance::restore_source();
                agpu_bus::kill_all_hosts();
                std::process::exit(130);
            }
        }
    });
}

struct Args {
    words: Vec<String>,
    hosts: PathBuf,
    trace: bool,
    watch: bool,
    verbose: bool,
    eco: Option<String>,
    n: usize,
}

fn parse(raw: Vec<String>) -> Result<Args, String> {
    let mut args = Args { words: Vec::new(), hosts: HostsConfig::default_path(), trace: false, watch: false, verbose: false, eco: None, n: 1000 };
    let mut it = raw.into_iter();
    while let Some(word) = it.next() {
        let mut value = |name: &str| it.next().ok_or(format!("{name} needs a value"));
        match word.as_str() {
            "--hosts" => args.hosts = PathBuf::from(value("--hosts")?),
            "--eco" => args.eco = Some(value("--eco")?),
            "--n" => args.n = value("--n")?.parse().map_err(|_| "--n needs a number")?,
            "--trace" => args.trace = true,
            "--watch" => args.watch = true,
            "--verbose" | "-v" => args.verbose = true,
            _ if word.starts_with("--") => return Err(format!("unknown option {word}")),
            _ => args.words.push(word),
        }
    }
    Ok(args)
}

fn open(project: &str, args: &Args) -> Result<Hub, String> {
    let project = PathBuf::from(project);
    if !project.is_dir() {
        return Err(format!("{}: not a folder", project.display()));
    }
    let scene = Arc::new(JsonScene::open(&project)?);
    let mut config = HubConfig::new(project, scene);
    config.hosts_json = args.hosts.clone();
    config.trace |= args.trace;
    let hub = Hub::start(config)?;
    hub.wait_started();
    Ok(hub)
}

fn json_arg(text: Option<&String>, default: Value) -> Result<Value, String> {
    match text {
        Some(text) => serde_json::from_str(text).map_err(|e| format!("`{text}` is not JSON: {e}")),
        None => Ok(default),
    }
}

fn print_logs(hub: &Hub, all: bool) {
    for event in hub.poll() {
        if let BusEvent::Log { source, level, text } = event {
            if all || level != "info" {
                eprintln!("[{source}] {level}: {text}");
            }
        }
    }
}

fn status_text(status: &HostStatus) -> String {
    match status {
        HostStatus::Failed(m) => format!("FAILED: {m}"),
        HostStatus::Disabled(m) => format!("DISABLED: {m}"),
        other => format!("{other:?}").to_lowercase(),
    }
}

fn toolchains(args: &Args) -> Result<bool, String> {
    let config = HostsConfig::load(&args.hosts)?;
    let ecos: Vec<String> = match args.words.get(1) {
        Some(project) => {
            let mut ecos: Vec<String> = agpu_bus::discover(&PathBuf::from(project)).0.into_iter().map(|p| p.eco).collect();
            ecos.dedup();
            ecos
        }
        None => config.hosts.keys().cloned().collect(),
    };
    let mut ok = true;
    for eco in ecos {
        let status = config.detect(&eco);
        ok &= status.ok;
        let tools: Vec<String> = status.tools.iter().filter(|t| t.found).map(|t| t.version.clone().unwrap_or_else(|| t.name.clone())).collect();
        match status.message {
            None => println!("{eco:<10} ok       {}", tools.join(", ")),
            Some(message) => println!("{eco:<10} MISSING  {message}"),
        }
    }
    Ok(ok)
}

fn run(args: &Args) -> Result<bool, String> {
    let project = args.words.get(1).ok_or("run needs a project folder")?;
    let hub = open(project, args)?;
    let mut ok = true;
    for problem in hub.problems() {
        println!("problem: {problem}");
        ok = false;
    }
    println!("hosts:");
    for host in hub.hosts() {
        ok &= host.status == HostStatus::Running;
        let what = match &host.status {
            HostStatus::Running => format!("{}, sdk {}, pid {}", host.runtime, host.sdk, host.pid.unwrap_or(0)),
            other => status_text(other),
        };
        println!("  {:<22} {what}  [{}]", host.host, host.plugins.join(", "));
    }
    for plugin in hub.plugins() {
        if let Some(error) = plugin.error {
            println!("  plugin {} did not load: {error}", plugin.id);
            ok = false;
        }
    }
    let views = hub.views();
    if views.is_empty() {
        println!("no views: {project}/Editor/<ecosystem>/<plugin>/plugin.json declares none");
    }
    for view in &views {
        println!("\n== {} / {}  \"{}\"  ({}, dock {})", view.plugin, view.view, view.title, view.host, view.dock.as_deref().unwrap_or("-"));
        match hub.render(&view.plugin, &view.view) {
            Ok(tree) => {
                print!("{}", ui::outline(&tree));
                for problem in ui::validate(&tree) {
                    println!("   shape: {problem}");
                    ok = false;
                }
            }
            Err(e) => {
                println!("   render failed: {e}");
                ok = false;
            }
        }
    }
    print_logs(&hub, args.verbose);
    if args.watch {
        GRACEFUL.store(true, Ordering::SeqCst);
        println!("\nwatching {project}/Editor (Ctrl-C to stop)");
        hub.watch(true);
        for view in &views {
            hub.open_view(&view.plugin, &view.view);
        }
        let mut first: std::collections::BTreeSet<(String, String)> = views.iter().map(|v| (v.plugin.clone(), v.view.clone())).collect();
        while !INTERRUPTED.load(Ordering::SeqCst) {
            for event in hub.poll() {
                match event {
                    BusEvent::Tree { plugin, view, .. } if first.remove(&(plugin.clone(), view.clone())) => {} // printed above
                    BusEvent::Tree { plugin, view, tree } => print!("\n== {plugin} / {view}\n{}", ui::outline(&tree)),
                    BusEvent::RenderError { plugin, view, code, message } => println!("\n== {plugin} / {view}: render failed: {code}: {message}"),
                    BusEvent::Log { source, level, text } => println!("[{source}] {level}: {text}"),
                    BusEvent::Reload { plugin, ok, ms, error } => println!("reload {plugin}: {} in {ms:.0} ms {}", if ok { "ok" } else { "FAILED" }, error.unwrap_or_default()),
                    BusEvent::HostStatus { host, status, .. } => println!("host {host}: {}", status_text(&status)),
                    BusEvent::Views(_) | BusEvent::Commands(_) => {}
                }
            }
            std::thread::sleep(Duration::from_millis(30));
        }
        println!();
    }
    for report in hub.shutdown() {
        if report.exit_code != Some(0) {
            println!("host {} did not exit cleanly ({:?})", report.host, report.exit_code);
            ok = false;
        }
    }
    Ok(ok)
}

fn conformance_command(args: &Args) -> Result<bool, String> {
    let options = conformance::Options {
        plugin_dir: PathBuf::from(args.words.get(1).ok_or("conformance needs a plugin folder")?),
        eco: args.eco.clone(),
        hosts_json: args.hosts.clone(),
        trace: args.trace,
    };
    let report = conformance::run(&options)?;
    print!("{}", report.render());
    if args.verbose || !report.passed() {
        println!("log:");
        report.log.iter().for_each(|line| println!("  {line}"));
    }
    Ok(report.passed())
}

fn call(args: &Args) -> Result<bool, String> {
    let [_, project, service, method, ..] = args.words.as_slice() else { return Err("call needs <project> <service> <method> [params JSON]".into()) };
    let params = json_arg(args.words.get(4), json!({}))?;
    let hub = open(project, args)?;
    let result = hub.call_service(service, method, params);
    print_logs(&hub, args.verbose);
    hub.shutdown();
    match result {
        Ok(value) => println!("{value}"),
        Err(e) => return Err(e.to_string()),
    }
    Ok(true)
}

fn event(args: &Args) -> Result<bool, String> {
    let [_, project, plugin, view, id, kind, ..] = args.words.as_slice() else { return Err("event needs <project> <plugin> <view> <id> <kind> [value JSON]".into()) };
    let value = json_arg(args.words.get(6), Value::Null)?;
    let hub = open(project, args)?;
    let result = hub.event(plugin, view, id, kind, value).and_then(|_| hub.render(plugin, view));
    print_logs(&hub, args.verbose);
    hub.shutdown();
    match result {
        Ok(tree) => print!("{}", ui::outline(&tree)),
        Err(e) => return Err(e.to_string()),
    }
    Ok(true)
}

/// Several steps against one running hub, with every view open as in the editor (so `ui.invalidate` renders).
fn play(args: &Args) -> Result<bool, String> {
    let project = args.words.get(1).ok_or("play needs <project> <step>...")?;
    let hub = open(project, args)?;
    let views = hub.views();
    for view in &views {
        hub.open_view(&view.plugin, &view.view);
    }
    let settle = |ms: u64| std::thread::sleep(Duration::from_millis(ms));
    settle(500);
    let mut ok = true;
    for step in &args.words[2..] {
        println!("> {step}");
        let outcome: Result<(), String> = if step == "show" {
            for view in &views {
                match hub.render(&view.plugin, &view.view) {
                    Ok(tree) => println!("  {:<14} {}", view.plugin, ui::texts(&tree).iter().filter(|t| !t.is_empty()).cloned().collect::<Vec<_>>().join(" | ")),
                    Err(e) => {
                        println!("  {:<14} render failed: {e}", view.plugin);
                        ok = false;
                    }
                }
            }
            Ok(())
        } else if let Some(ms) = step.strip_prefix("wait:") {
            ms.parse().map(settle).map_err(|_| "wait:<ms>".to_string())
        } else if let Some(command) = step.strip_prefix("command:") {
            hub.command(command).map_err(|e| e.to_string())
        } else if let Some(host) = step.strip_prefix("kill:") {
            let before = hub.hosts().into_iter().find(|h| h.host == host).and_then(|h| h.pid).ok_or(format!("no running host `{host}`"))?;
            hub.kill_host(host);
            let deadline = Instant::now() + Duration::from_secs(120);
            loop {
                settle(50);
                match hub.hosts().into_iter().find(|h| h.host == host) {
                    Some(h) if h.status == HostStatus::Running && h.pid.is_some() && h.pid != Some(before) => break Ok(println!("  {host}: pid {before} killed, runs again as pid {}", h.pid.unwrap_or(0))),
                    Some(h) if matches!(h.status, HostStatus::Failed(_) | HostStatus::Disabled(_)) => break Err(status_text(&h.status)),
                    _ if Instant::now() > deadline => break Err(format!("{host} did not come back")),
                    _ => {}
                }
            }
        } else if let Some(plugin) = step.strip_prefix("reload:") {
            let reload = hub.reload_plugin(plugin);
            println!("  {plugin}: {} in {:.0} ms", if reload.ok { "reloaded" } else { "NOT reloaded" }, reload.ms);
            reload.error.map_or(Ok(()), Err)
        } else {
            let send = |event: &str| -> Result<(), String> {
                let (address, rest) = event.split_once(':').ok_or("a step is <plugin>/<view>/<id>:<kind>[:<value JSON>], command:<id>, reload:<plugin>, kill:<host>, wait:<ms> or show")?;
                let (kind, value) = rest.split_once(':').map_or((rest, None), |(k, v)| (k, Some(v.to_string())));
                // a library plugin's id has a `/` in it (`<library>/<plugin>`): match the known views first
                let known = views.iter().find_map(|v| Some((v.plugin.as_str(), v.view.as_str(), address.strip_prefix(&format!("{}/{}/", v.plugin, v.view))?)));
                let (plugin, view, id) = match (known, &address.splitn(3, '/').collect::<Vec<_>>()[..]) {
                    (Some(found), _) => found,
                    (None, [plugin, view, id]) => (*plugin, *view, *id),
                    _ => return Err(format!("`{address}` is not <plugin>/<view>/<id>")),
                };
                hub.event(plugin, view, id, kind, json_arg(value.as_ref(), Value::Null)?).map_err(|e| e.to_string())
            };
            std::thread::scope(|scope| {
                let sent: Vec<_> = step.split('+').map(|event| scope.spawn(move || send(event))).collect();
                sent.into_iter().map(|thread| thread.join().unwrap_or(Err("the sender panicked".into()))).collect()
            })
        };
        if let Err(e) = outcome {
            println!("  FAILED: {e}");
            ok = false;
        }
        settle(150);
    }
    print_logs(&hub, args.verbose);
    hub.shutdown();
    Ok(ok)
}

/// Microseconds: median, 95th percentile, mean, minimum.
fn stats(mut us: Vec<f64>) -> String {
    if us.is_empty() {
        return "no samples".into();
    }
    us.sort_by(|a, b| a.total_cmp(b));
    let mean = us.iter().sum::<f64>() / us.len() as f64;
    format!("median {:>8.1} us   p95 {:>8.1}   mean {:>8.1}   min {:>8.1}   (n={})", us[us.len() / 2], us[us.len() * 95 / 100], mean, us[0], us.len())
}

fn time(n: usize, mut body: impl FnMut() -> Result<(), String>) -> Result<Vec<f64>, String> {
    for _ in 0..n.min(50) {
        body()?; // warm up
    }
    let mut us = Vec::with_capacity(n);
    for _ in 0..n {
        let started = Instant::now();
        body()?;
        us.push(started.elapsed().as_secs_f64() * 1e6);
    }
    Ok(us)
}

fn bench(args: &Args) -> Result<bool, String> {
    let default = concat!(env!("CARGO_MANIFEST_DIR"), "/../agpu-bus/tests/refhost/project").to_string();
    let project = args.words.get(1).unwrap_or(&default);
    let hub = open(project, args)?;
    let n = args.n;
    let row = |name: String, result: Result<Vec<f64>, String>| match result {
        Ok(us) => println!("  {name:<58} {}", stats(us)),
        Err(e) => println!("  {name:<58} failed: {e}"),
    };
    let show = |e: agpu_bus::BusError| e.to_string();
    println!("bench: {project}, {n} round trips each (after a warm-up)");
    for host in hub.hosts() {
        println!("  host {:<20} {}", host.host, match &host.status { HostStatus::Running => host.runtime.clone(), other => status_text(other) });
    }
    let plugins = hub.plugins();
    let provider_of = |service: &str, method: &str| plugins.iter().find(|p| p.manifest.provides.iter().any(|s| s.service == service && s.methods.iter().any(|m| m == method)));
    println!("editor <-> plugin");
    for plugin in plugins.iter().filter(|p| p.loaded) {
        let id = &plugin.id;
        row(format!("{id}: host.ping"), time(n, || hub.ping(id).map(drop).map_err(show)));
        for service in &plugin.manifest.provides {
            if let Some(method) = ["echo", "shout"].iter().find(|m| service.methods.iter().any(|x| x == *m)) {
                row(format!("{id}: {}.{method} (small request)", service.service), time(n, || hub.call_service(&service.service, method, json!({ "text": "hello" })).map(drop).map_err(show)));
            }
        }
        if let Some(view) = plugin.manifest.views.first() {
            let nodes = hub.render(id, &view.id).map(|t| ui::count(&t)).unwrap_or(0);
            row(format!("{id}: render `{}` ({nodes} nodes)", view.id), time(n, || hub.render(id, &view.id).map(drop).map_err(show)));
        }
    }
    println!("plugin -> hub -> plugin (bus.call, timed inside the calling plugin)");
    for plugin in plugins.iter().filter(|p| p.loaded) {
        let Some(driver) = plugin.manifest.provides.iter().find(|s| s.methods.iter().any(|m| m == "drive")) else { continue };
        for target in &plugin.manifest.uses {
            for (method, what) in [("echo", "small request"), ("shout", "small request"), ("tree", "200-node tree")] {
                let Some(provider) = provider_of(target, method) else { continue };
                let place = if provider.host == plugin.host { "same host" } else { "other host" };
                let mut samples = Vec::new();
                let mut result = Ok(());
                for chunk in [n.min(50), n] {
                    // The driver loops inside the plugin, in pieces short enough for the call timeout.
                    samples.clear();
                    let mut left = chunk;
                    while left > 0 && result.is_ok() {
                        let piece = left.min(500);
                        left -= piece;
                        match hub.call_service(&driver.service, "drive", json!({ "n": piece, "service": target, "method": method, "params": { "text": "hello" } })) {
                            Ok(answer) => samples.extend(answer["us"].as_array().into_iter().flatten().filter_map(Value::as_f64)),
                            Err(e) => result = Err(e.to_string()),
                        }
                    }
                }
                row(format!("{} -> {target}.{method} ({what}, {place})", plugin.id), result.map(|_| samples));
            }
        }
    }
    println!("plugin -> hub -> plugin, seen from the editor (a click on `shout` minus a click on `inc`)");
    for plugin in plugins.iter().filter(|p| p.loaded) {
        let (id, Some(view)) = (&plugin.id, plugin.manifest.views.first()) else { continue };
        let Ok(tree) = hub.render(id, &view.id) else { continue };
        if ui::find(&tree, "inc").is_none() || ui::find(&tree, "shout").is_none() {
            continue;
        }
        let click = |node: &str| time(n, || hub.event(id, &view.id, node, "click", Value::Null).map_err(show));
        match (click("inc"), click("shout")) {
            (Ok(inc), Ok(shout)) => {
                let median = |mut v: Vec<f64>| { v.sort_by(|a, b| a.total_cmp(b)); v[v.len() / 2] };
                row(format!("{id}: click `inc`"), Ok(inc.clone()));
                row(format!("{id}: click `shout` (-> {})", plugin.manifest.uses.first().map(String::as_str).unwrap_or("?")), Ok(shout.clone()));
                println!("  {:<58} median {:>8.1} us", format!("{id}: the bus.call inside it"), median(shout) - median(inc));
            }
            (Err(e), _) | (_, Err(e)) => println!("  {id}: failed: {e}"),
        }
    }
    print_logs(&hub, args.verbose);
    hub.shutdown();
    Ok(true)
}

fn main() -> ExitCode {
    let args = match parse(std::env::args().skip(1).collect()) {
        Ok(args) => args,
        Err(e) => {
            eprintln!("agpu-bus: {e}\n\n{HELP}");
            return ExitCode::from(2);
        }
    };
    guard_signals();
    let result = match args.words.first().map(String::as_str) {
        Some("run") => run(&args),
        Some("conformance") => conformance_command(&args),
        Some("call") => call(&args),
        Some("event") => event(&args),
        Some("play") => play(&args),
        Some("bench") => bench(&args),
        Some("toolchains") => toolchains(&args),
        Some("help") | None => {
            println!("{HELP}");
            return ExitCode::SUCCESS;
        }
        Some(other) => Err(format!("unknown command `{other}`\n\n{HELP}")),
    };
    match result {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(e) => {
            eprintln!("agpu-bus: {e}");
            ExitCode::from(2)
        }
    }
}
