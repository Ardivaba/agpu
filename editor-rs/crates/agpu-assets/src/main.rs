//! `agpu-assets`: asset sources, imports and the export set of a project, headless. See `agpu-assets help`.

use agpu_assets::conformance;
use agpu_assets::contract::Backend;
use agpu_assets::export::export_set;
use agpu_assets::hub::start_hub;
use agpu_assets::registry::{Config, ImportReport, Registry};
use agpu_bus::{BusEvent, Hub};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const HELP: &str = "agpu-assets: asset sources, imports and the export set of an A&GPU project, headless
(design: docs/libraries-and-asset-sources.md; contract: editor-rs/CONTRACT.md, \"Asset sources and importers\")

  agpu-assets source kinds   <project>                      the source kinds and importers the project's plugins offer
  agpu-assets source add     <project> <kind> <location> [id] [--option k=v]... [--license ID] [--no-check]
  agpu-assets source remove  <project> <id> [--purge] [--force]      --purge: also remove what was imported from it
  agpu-assets source list    <project>                      mounted sources (agpu.json \"sources\") and their state
  agpu-assets source browse  <project> <id> [path] [query] [--types a,b] [--limit n] [--cursor c]
  agpu-assets source describe <project> <id> <item id>
  agpu-assets source thumbnail <project> <id> <item id> [--size 256]  prints the picture's path in the cache

  agpu-assets asset import   <project> <source id> <item id>... [--option k=v]... [--force]
  agpu-assets asset reimport <project> [path | source id] [--force]   again from the source (all, when nothing is named)
  agpu-assets asset restore  <project> [--force]            make every missing imported file again from assets.lock
  agpu-assets asset status   <project> [--check-sources]    ok / missing / edited / source-missing / source-changed /
                                                            importer-changed per imported item
  agpu-assets asset where    <project> <path>               where a project file comes from: source, item, licence
  agpu-assets asset remove   <project> <path> | <source id> <item id>  [--force]

  agpu-assets export-set     <project> [--files | --left-out | --attribution]
                                                            the files a build needs (what the scenes reference,
                                                            transitively) and what is left out; --files: one path
                                                            per line, for an exporter
  agpu-assets conformance    <plugin dir> [--location <path|url>] [--fixture <dir>] [--eco E]
                                                            the contract's checks for a source / importer plugin

  everywhere: --json (the answer as JSON), --verbose (plugin logs), --trace (every bus message),
              --hosts <hosts.json>, --cache <dir> (default: AGPU_CACHE_DIR, else the per-user cache),
              --offline (start no plugin hosts: only what the files say; for list, status, where)
  Commands that talk to a source start the hosts of the plugins that offer sources or importers (the project's own
  Editor/ and its libraries'), as `agpu-bus run` does: run them through the team's build lock.
  Exit codes: 0 fine, 1 something failed or is not ok, 2 bad usage.";

static INTERRUPTED: AtomicBool = AtomicBool::new(false);

extern "C" fn on_signal(_: libc::c_int) {
    INTERRUPTED.store(true, Ordering::SeqCst);
}

/// Ctrl-C and SIGTERM never leave a host running.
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
                agpu_bus::kill_all_hosts();
                std::process::exit(130);
            }
        }
    });
}

#[derive(Default)]
struct Args {
    words: Vec<String>,
    flags: Vec<String>,
    options: Vec<(String, String)>,
}

impl Args {
    fn parse(raw: Vec<String>) -> Result<Args, String> {
        const VALUED: &[&str] = &["--hosts", "--cache", "--option", "--license", "--types", "--limit", "--cursor", "--size", "--location", "--fixture", "--eco"];
        const FLAGS: &[&str] = &["--json", "--verbose", "--trace", "--offline", "--force", "--purge", "--no-check", "--check-sources", "--files", "--left-out", "--attribution"];
        let mut args = Args::default();
        let mut it = raw.into_iter();
        while let Some(word) = it.next() {
            if VALUED.contains(&word.as_str()) {
                let value = it.next().ok_or(format!("{word} needs a value"))?;
                args.options.push((word, value));
            } else if FLAGS.contains(&word.as_str()) || word == "-v" {
                args.flags.push(if word == "-v" { "--verbose".into() } else { word });
            } else if word.starts_with("--") {
                return Err(format!("unknown option {word}"));
            } else {
                args.words.push(word);
            }
        }
        Ok(args)
    }
    fn flag(&self, name: &str) -> bool {
        self.flags.iter().any(|f| f == name)
    }
    fn option(&self, name: &str) -> Option<&str> {
        self.options.iter().rev().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
    fn word(&self, at: usize, what: &str) -> Result<&str, String> {
        self.words.get(at).map(String::as_str).ok_or(format!("missing: {what}"))
    }
    /// `--option k=v` pairs as an object; a value that parses as JSON is that value, else a string.
    fn option_object(&self) -> Result<Value, String> {
        let mut map = serde_json::Map::new();
        for (_, pair) in self.options.iter().filter(|(k, _)| k == "--option") {
            let (key, value) = pair.split_once('=').ok_or(format!("--option {pair}: write key=value"))?;
            map.insert(key.to_string(), serde_json::from_str(value).unwrap_or_else(|_| json!(value)));
        }
        Ok(Value::Object(map))
    }
}

/// A backend without plugins, for `--offline`.
struct Nobody;

impl Backend for Nobody {
    fn plugins(&self) -> Vec<agpu_assets::PluginDecl> {
        Vec::new()
    }
    fn call(&self, service: &str, _method: &str, _params: Value) -> agpu_assets::contract::Result<Value> {
        Err(agpu_bus::BusError::unavailable(format!("--offline: no plugin host is running (asked for `{service}`)")))
    }
}

struct Session {
    registry: Registry,
    hub: Option<Arc<Hub>>,
    verbose: bool,
}

impl Session {
    /// The registry of a project. With `hosts`, the hosts of the plugins that offer sources or importers are started.
    fn open(args: &Args, project: &str, hosts: bool) -> Result<Session, String> {
        let project = PathBuf::from(project);
        if !project.is_dir() {
            return Err(format!("{}: not a folder", project.display()));
        }
        let mut config = Config::new(&project);
        if let Some(cache) = args.option("--cache") {
            config.cache = PathBuf::from(cache);
        }
        if !hosts || args.flag("--offline") {
            config.offline = true;
            return Ok(Session { registry: Registry::new(config, Arc::new(Nobody)), hub: None, verbose: false });
        }
        // Only the plugins that have something to do with assets: a project's other plugins (and their builds) stay down.
        let (found, problems) = agpu_bus::discover(&config.project);
        for problem in problems {
            eprintln!("problem: {problem}");
        }
        // ... and the plugins whose services those call (`uses`), transitively.
        let mut keep: Vec<bool> = found.iter().map(|p| p.raw.get("assetSources").is_some() || p.raw.get("importers").is_some()).collect();
        loop {
            let used: Vec<String> = found.iter().zip(&keep).filter(|(_, k)| **k).flat_map(|(p, _)| p.manifest.uses.clone()).collect();
            let before = keep.iter().filter(|k| **k).count();
            for (i, p) in found.iter().enumerate() {
                keep[i] |= p.manifest.provides.iter().any(|s| used.contains(&s.service));
            }
            if keep.iter().filter(|k| **k).count() == before {
                break;
            }
        }
        let relevant: Vec<agpu_bus::Plugin> = found.into_iter().zip(keep).filter(|(_, k)| *k).map(|(p, _)| p).collect();
        let hub = start_hub(&config.project, args.option("--hosts").map(PathBuf::from), Some(relevant), args.flag("--trace"))?;
        for host in hub.hosts() {
            if host.status != agpu_bus::HostStatus::Running {
                eprintln!("host {}: {:?}", host.host, host.status);
            }
        }
        for plugin in Hub::plugins(&hub) {
            if let Some(error) = plugin.error {
                eprintln!("plugin {} did not load: {error}", plugin.id);
            }
        }
        Ok(Session { registry: Registry::new(config, hub.clone()), hub: Some(hub), verbose: args.flag("--verbose") })
    }

    fn close(self) {
        self.registry.close_all();
        if let Some(hub) = &self.hub {
            for event in hub.poll() {
                if let BusEvent::Log { source, level, text } = event {
                    if self.verbose || level != "info" {
                        eprintln!("[{source}] {level}: {text}");
                    }
                }
            }
            hub.shutdown();
        }
    }
}

fn show<T: serde::Serialize>(args: &Args, value: &T, text: impl FnOnce() -> String) {
    if args.flag("--json") {
        println!("{}", serde_json::to_string_pretty(value).unwrap_or_default());
    } else {
        print!("{}", text());
    }
}

fn bytes(n: u64) -> String {
    match n {
        n if n >= 1 << 20 => format!("{:.1} MB", n as f64 / (1 << 20) as f64),
        n if n >= 1 << 10 => format!("{:.1} KB", n as f64 / 1024.0),
        n => format!("{n} B"),
    }
}

fn import_text(report: &ImportReport) -> String {
    let mut out = String::new();
    for i in &report.imported {
        out.push_str(&format!("imported  {}:{}{}\n", i.source, i.item, if i.requested { "" } else { "  (dependency)" }));
        i.files.iter().for_each(|f| out.push_str(&format!("            {f}\n")));
        i.warnings.iter().for_each(|w| out.push_str(&format!("            warning: {w}\n")));
    }
    for s in &report.skipped {
        out.push_str(&format!("skipped   {}:{}  {}\n", s.source, s.item, s.message));
    }
    for f in &report.failed {
        out.push_str(&format!("FAILED    {}:{}  {}: {}\n", f.source, f.item, f.code, f.message));
    }
    report.warnings.iter().for_each(|w| out.push_str(&format!("warning: {w}\n")));
    out.push_str(&format!("{} imported, {} skipped, {} failed\n", report.imported.len(), report.skipped.len(), report.failed.len()));
    out
}

fn source(args: &Args) -> Result<bool, String> {
    let verb = args.word(1, "source kinds | add | remove | list | browse | describe | thumbnail")?;
    let project = args.word(2, "<project>")?;
    let e = |e: agpu_bus::BusError| e.to_string();
    match verb {
        "kinds" => {
            let session = Session::open(args, project, true)?;
            let offers = session.registry.offers();
            let value = json!({ "kinds": offers.kinds, "importers": offers.importers, "problems": offers.problems });
            show(args, &value, || {
                let mut out = String::from("source kinds:\n");
                offers.kinds.iter().for_each(|k| out.push_str(&format!("  {:<16} {:<28} locations: {:<24} plugin {}\n", k.kind, k.title, k.locations.join(", "), k.plugin)));
                out.push_str("importers:\n");
                offers.importers.iter().for_each(|i| out.push_str(&format!("  {:<32} {:<24} -> {:<10} version {}  {}\n", i.name(), i.formats.join(" "), i.produces, i.version, i.title)));
                out.push_str(&format!("  {:<32} {:<24}    {:<10} built in: copies a raw file unchanged\n", "copy", "(any without an importer)", ""));
                offers.problems.iter().for_each(|p| out.push_str(&format!("problem: {p}\n")));
                out
            });
            session.close();
            Ok(offers.problems.is_empty())
        }
        "add" => {
            let (kind, location) = (args.word(3, "<kind>")?, args.word(4, "<location>")?);
            let check = !args.flag("--no-check") && !args.flag("--offline");
            let session = Session::open(args, project, check)?;
            let license = args.option("--license").map(|id| json!({ "id": id }));
            let result = session.registry.add_source(kind, location, args.words.get(5).map(String::as_str), args.option_object()?, license, check);
            let opened = result.as_ref().ok().filter(|_| check).and_then(|m| session.registry.open(&m.id).ok());
            session.close();
            let mount = result.map_err(e)?;
            show(args, &json!({ "mount": mount.to_value(), "opened": opened }), || match &opened {
                Some(o) => format!("mounted `{}` ({kind}): \"{}\"{}\n", mount.id, o.title, o.counts.as_ref().and_then(|c| c.get("items")).map(|n| format!(", {n} items")).unwrap_or_default()),
                None => format!("mounted `{}` ({kind}), not opened\n", mount.id),
            });
            Ok(true)
        }
        "remove" => {
            let session = Session::open(args, project, false)?;
            let removed = session.registry.remove_source(args.word(3, "<id>")?, args.flag("--purge"), args.flag("--force")).map_err(e)?;
            show(args, &json!({ "removed": removed }), || format!("unmounted; {} imported file(s) removed\n", removed.len()));
            Ok(true)
        }
        "list" => {
            let session = Session::open(args, project, true)?;
            let list = session.registry.list_sources();
            session.close();
            let list = list.map_err(e)?;
            show(args, &list, || {
                if list.is_empty() {
                    return "no sources are mounted (agpu-assets source add <project> <kind> <location>)\n".into();
                }
                list.iter().map(|m| format!("{:<18} {:<14} {:<15} {:>3} imported  {}{}\n", m.id, m.kind, m.state, m.imported, m.location, if m.detail.is_empty() { String::new() } else { format!("  ({})", m.detail) })).collect()
            });
            Ok(list.iter().all(|m| m.state == "ok"))
        }
        "browse" => {
            let id = args.word(3, "<source id>")?;
            let session = Session::open(args, project, true)?;
            let types: Vec<String> = args.option("--types").map(|t| t.split(',').map(str::to_string).collect()).unwrap_or_default();
            let limit = args.option("--limit").map(|l| l.parse::<u64>().map_err(|_| "--limit needs a number")).transpose()?;
            let listing = session.registry.browse(id, args.words.get(4).map(String::as_str).unwrap_or(""), args.words.get(5).map(String::as_str), &types, args.option("--cursor"), limit);
            session.close();
            let listing = listing.map_err(e)?;
            show(args, &listing, || {
                let mut out = String::new();
                if listing.cached {
                    out.push_str("(the source cannot be reached: this is the listing remembered from last time)\n");
                }
                listing.folders.iter().for_each(|f| out.push_str(&format!("  {:<9} {}/\n", "folder", f.path)));
                for i in &listing.items {
                    out.push_str(&format!("  {:<9} {:<44} {:<8} {:>10}  {}\n", i.kind, i.id, i.format, i.size.map(bytes).unwrap_or_default(), i.imported.as_ref().map(|p| format!("imported: {p}")).unwrap_or_default()));
                }
                if let Some(next) = &listing.next {
                    out.push_str(&format!("more: --cursor {next}\n"));
                }
                out
            });
            Ok(true)
        }
        "describe" => {
            let session = Session::open(args, project, true)?;
            let item = session.registry.describe(args.word(3, "<source id>")?, args.word(4, "<item id>")?);
            session.close();
            println!("{}", serde_json::to_string_pretty(&item.map_err(e)?).unwrap_or_default());
            Ok(true)
        }
        "thumbnail" => {
            let session = Session::open(args, project, true)?;
            let size = args.option("--size").and_then(|s| s.parse().ok()).unwrap_or(256);
            let path = session.registry.thumbnail(args.word(3, "<source id>")?, args.word(4, "<item id>")?, size);
            session.close();
            let path = path.map_err(e)?;
            show(args, &json!({ "path": path }), || path.as_ref().map(|p| format!("{}\n", p.display())).unwrap_or_else(|| "no picture\n".into()));
            Ok(path.is_some())
        }
        other => Err(format!("unknown: source {other}")),
    }
}

fn asset(args: &Args) -> Result<bool, String> {
    let verb = args.word(1, "asset import | reimport | restore | status | where | remove")?;
    let project = args.word(2, "<project>")?;
    let e = |e: agpu_bus::BusError| e.to_string();
    match verb {
        "import" => {
            let id = args.word(3, "<source id>")?;
            if args.words.len() < 5 {
                return Err("asset import needs <project> <source id> <item id>...".into());
            }
            let session = Session::open(args, project, true)?;
            let report = session.registry.import(id, &args.words[4..], args.option_object()?, args.flag("--force"));
            session.close();
            let report = report.map_err(e)?;
            show(args, &report, || import_text(&report));
            Ok(report.ok())
        }
        "reimport" => {
            let session = Session::open(args, project, true)?;
            let report = session.registry.reimport(args.words.get(3).map(String::as_str), args.flag("--force"));
            session.close();
            let report = report.map_err(e)?;
            show(args, &report, || import_text(&report));
            Ok(report.ok())
        }
        "restore" => {
            let session = Session::open(args, project, true)?;
            let report = session.registry.restore(args.flag("--force"));
            session.close();
            let report = report.map_err(e)?;
            show(args, &report, || {
                let mut out = String::new();
                for r in &report.restored {
                    r.files.iter().for_each(|f| out.push_str(&format!("restored  {f}\n")));
                }
                report.differs.iter().for_each(|f| out.push_str(&format!("DIFFERS   {f}  (restored, but not the bytes the lock recorded)\n")));
                report.kept.iter().for_each(|k| out.push_str(&format!("kept      {}\n", k.message)));
                report.failed.iter().for_each(|f| out.push_str(&format!("FAILED    {}:{}  {}: {}\n", f.source, f.item, f.code, f.message)));
                out.push_str(&format!("{} item(s) intact, {} restored, {} kept as edited, {} could not be restored\n", report.intact, report.restored.len(), report.kept.len(), report.failed.len()));
                out
            });
            Ok(report.ok())
        }
        "status" => {
            let session = Session::open(args, project, true)?;
            let status = session.registry.status(args.flag("--check-sources"));
            session.close();
            let status = status.map_err(e)?;
            show(args, &status, || {
                if status.is_empty() {
                    return "nothing is imported (no assets.lock)\n".into();
                }
                status.iter().map(|s| format!("{:<17} {:<9} {}:{}  {}{}\n", s.state, s.kind, s.source, s.item, s.main.as_deref().unwrap_or(""), if s.detail.is_empty() { String::new() } else { format!("  ({})", s.detail) })).collect()
            });
            Ok(status.iter().all(|s| s.state == "ok"))
        }
        "where" => {
            let session = Session::open(args, project, true)?;
            let found = session.registry.where_from(args.word(3, "<path>")?);
            session.close();
            let found = found.map_err(e)?;
            show(args, &found, || {
                if found.is_empty() {
                    return "not an imported file: it belongs to the project itself\n".into();
                }
                let mut out = String::new();
                for p in &found {
                    out.push_str(&format!("{}\n  source    {} ({} at {})\n  item      {} \"{}\" ({}){}\n  state     {}{}\n", p.file, p.source, p.kind, p.location, p.item.id, p.item.name, p.item.kind, if p.requested { "" } else { ", imported as a dependency" }, p.state, if p.detail.is_empty() { String::new() } else { format!(" ({})", p.detail) }));
                    match &p.license {
                        Some(l) => out.push_str(&format!("  licence   {}{}{}{}\n", l.id, match l.redistributable { Some(false) => ", NOT redistributable", Some(true) => ", redistributable", None => "" }, l.url.as_ref().map(|u| format!(", {u}")).unwrap_or_default(), l.attribution.as_ref().map(|a| format!("\n            credit: {a}")).unwrap_or_default())),
                        None => out.push_str("  licence   not stated by the source\n"),
                    }
                    for r in &p.raw {
                        out.push_str(&format!("  raw       {} ({}, {}, sha256 {}){}\n", r.path, r.format, bytes(r.size), &r.sha256[..12.min(r.sha256.len())], r.importer.as_ref().map(|i| format!(" -> {i} {}", r.importer_version.as_deref().unwrap_or(""))).unwrap_or_default()));
                    }
                    if !p.depends_on.is_empty() {
                        out.push_str(&format!("  needs     {}\n", p.depends_on.join(", ")));
                    }
                }
                out
            });
            Ok(!found.is_empty())
        }
        "remove" => {
            let session = Session::open(args, project, false)?;
            let removed = session.registry.remove_import(args.word(3, "<path> or <source id> <item id>")?, args.words.get(4).map(String::as_str), args.flag("--force")).map_err(e)?;
            show(args, &json!({ "removed": removed }), || removed.iter().map(|f| format!("removed   {f}\n")).collect());
            Ok(true)
        }
        other => Err(format!("unknown: asset {other}")),
    }
}

fn export(args: &Args) -> Result<bool, String> {
    let project = args.word(1, "<project>")?;
    if !Path::new(project).is_dir() {
        return Err(format!("{project}: not a folder"));
    }
    let set = export_set(Path::new(project)).map_err(|e| e.to_string())?;
    if args.flag("--json") {
        println!("{}", serde_json::to_string_pretty(&set).unwrap_or_default());
    } else if args.flag("--files") {
        set.files.iter().for_each(|f| println!("{}", f.path));
    } else if args.flag("--left-out") {
        set.left_out.iter().for_each(|f| println!("{}", f.path));
    } else if args.flag("--attribution") {
        print!("{}", set.attribution_text());
    } else {
        println!("ships: {} files, {}", set.files.len(), bytes(set.bytes));
        for f in &set.files {
            println!("  {:<10} {:<56} {:>10}  {}{}", f.kind, f.path, bytes(f.size), f.why, f.from.as_ref().map(|s| format!("  [{s}]")).unwrap_or_default());
        }
        let unused: Vec<_> = set.left_out.iter().filter(|f| f.why != "not-game").collect();
        println!("left out: {} unused or excluded asset files, {}; {} other files that are not part of the game", unused.len(), bytes(unused.iter().map(|f| f.size).sum()), set.left_out.len() - unused.len());
        for f in unused {
            println!("  {:<10} {:<56} {:>10}  {}{}", f.kind, f.path, bytes(f.size), f.why, f.from.as_ref().map(|s| format!("  [{s}]")).unwrap_or_default());
        }
        if !set.attribution.is_empty() {
            println!("credits:");
            set.attribution_text().lines().for_each(|l| println!("  {l}"));
        }
    }
    set.warnings.iter().for_each(|w| eprintln!("warning: {w}"));
    Ok(true)
}

fn conformance_command(args: &Args) -> Result<bool, String> {
    let options = conformance::Options {
        plugin_dir: PathBuf::from(args.word(1, "<plugin dir>")?),
        eco: args.option("--eco").map(str::to_string),
        hosts_json: args.option("--hosts").map(PathBuf::from),
        location: args.option("--location").map(str::to_string),
        fixture: args.option("--fixture").map(PathBuf::from),
        trace: args.flag("--trace"),
    };
    let report = conformance::run(&options)?;
    print!("{}", report.render());
    if args.flag("--verbose") || !report.passed() {
        println!("log:");
        report.log.iter().for_each(|line| println!("  {line}"));
    }
    Ok(report.passed())
}

fn main() -> ExitCode {
    let args = match Args::parse(std::env::args().skip(1).collect()) {
        Ok(args) => args,
        Err(e) => {
            eprintln!("agpu-assets: {e}\n\n{HELP}");
            return ExitCode::from(2);
        }
    };
    guard_signals();
    let result = match args.words.first().map(String::as_str) {
        Some("source") => source(&args),
        Some("asset") => asset(&args),
        Some("export-set") => export(&args),
        Some("conformance") => conformance_command(&args),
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
            eprintln!("agpu-assets: {e}");
            ExitCode::from(2)
        }
    }
}
