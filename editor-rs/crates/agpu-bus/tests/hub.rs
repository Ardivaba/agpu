//! The hub against the reference host (tests/refhost): every test works on its own copy of the reference project.

use agpu_bus::{BusEvent, EditorServices, HostStatus, Hub, HubConfig, JsonScene, ui};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap().flatten() {
        let target = to.join(entry.file_name());
        if entry.path().is_dir() { copy_dir(&entry.path(), &target) } else { std::fs::copy(entry.path(), target).unwrap(); }
    }
}

struct Fixture {
    project: PathBuf,
    scene: Arc<JsonScene>,
    hub: Hub,
}

/// A copy of the reference project and a hosts.json for it; `tune` may edit the copy and the configuration.
fn fixture(name: &str, tune: impl FnOnce(&Path, &mut HubConfig)) -> Fixture {
    let refhost = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/refhost");
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    copy_dir(&refhost.join("project"), &project);
    let host = refhost.join("host.py");
    let hosts = json!({
        "ref": { "command": ["python3", host], "mode": "shared" },
        "refproc": { "command": ["python3", host], "mode": "per-plugin",
                     "build": ["python3", "-c", "import ast; ast.parse(open('main.py').read(), 'main.py')"] },
        "ghost": { "command": ["agpu-no-such-runtime"], "toolchain": [{ "name": "agpu-no-such-runtime", "hint": "`brew install ghost`" }] },
    });
    std::fs::write(root.join("hosts.json"), hosts.to_string()).unwrap();
    let scene = Arc::new(JsonScene::open(&project).unwrap());
    let mut config = HubConfig::new(&project, scene.clone());
    config.hosts_json = root.join("hosts.json");
    tune(&project, &mut config);
    let hub = Hub::start(config).unwrap();
    hub.wait_started();
    Fixture { project, scene, hub }
}

fn status(hub: &Hub, host: &str) -> HostStatus {
    hub.hosts().into_iter().find(|h| h.host == host).unwrap().status
}

fn pid(hub: &Hub, host: &str) -> Option<u32> {
    hub.hosts().into_iter().find(|h| h.host == host).unwrap().pid
}

fn wait_for<T>(what: &str, mut probe: impl FnMut() -> Option<T>) -> T {
    let until = Instant::now() + Duration::from_secs(20);
    loop {
        if let Some(value) = probe() {
            return value;
        }
        assert!(Instant::now() < until, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

fn count(hub: &Hub, plugin: &str) -> String {
    ui::texts(&hub.render(plugin, "main").unwrap())[1].clone()
}

fn click(hub: &Hub, plugin: &str, id: &str) {
    hub.event(plugin, "main", id, "click", Value::Null).unwrap();
}

fn edit(path: &Path, from: &str, to: &str) {
    let text = std::fs::read_to_string(path).unwrap();
    assert!(text.contains(from));
    std::fs::write(path, text.replace(from, to)).unwrap();
}

#[test]
fn starts_renders_routes_and_shuts_down() {
    let f = fixture("basic", |_, _| {});
    let hub = &f.hub;
    assert_eq!(hub.hosts().len(), 3, "one shared host and two per-plugin hosts");
    assert!(hub.hosts().iter().all(|h| h.status == HostStatus::Running && h.runtime.starts_with("python") && h.pid.is_some()));
    assert!(hub.plugins().iter().all(|p| p.loaded));
    assert_eq!(hub.views().len(), 4);
    assert_eq!(hub.commands().len(), 2);
    assert!(hub.toolchains().iter().all(|t| t.ok));

    // render, events, a command
    let tree = hub.render("hello-ref", "main").unwrap();
    assert!(ui::validate(&tree).is_empty());
    assert_eq!(ui::find(&tree, "entities").unwrap()["items"], json!(["Ground", "Player", "Spinner A"]));
    (0..3).for_each(|_| click(hub, "hello-ref", "inc"));
    assert_eq!(count(hub, "hello-ref"), "count: 3");
    hub.command("hello-ref.reset").unwrap();
    assert_eq!(count(hub, "hello-ref"), "count: 0");
    assert_eq!(ui::count(&hub.render("bench-ref", "big").unwrap()), 200);

    // the ring across processes, both ways, and a plugin calling a plugin of its own host
    hub.event("hello-ref", "main", "say", "change", json!("hi")).unwrap();
    click(hub, "hello-ref", "shout");
    assert!(ui::texts(&hub.render("hello-ref", "main").unwrap()).contains(&"HI (refproc)".to_string()));
    hub.event("hello-refproc", "main", "say", "change", json!("yo")).unwrap();
    click(hub, "hello-refproc", "shout");
    assert!(ui::texts(&hub.render("hello-refproc", "main").unwrap()).contains(&"YO (ref)".to_string()));
    let same_host = hub.call_service("bench-ref", "drive", json!({"n": 20, "service": "echo-ref", "method": "shout", "params": {"text": "a"}})).unwrap();
    assert_eq!(same_host["us"].as_array().unwrap().len(), 20);
    let itself = hub.call_service("bench-ref", "drive", json!({"n": 5, "service": "bench-ref", "method": "echo"})).unwrap();
    assert_eq!(itself["us"].as_array().unwrap().len(), 5);

    // errors
    assert_eq!(hub.call_service("nobody", "x", json!({})).unwrap_err().code, "not-found");
    assert_eq!(hub.call_service("echo-ref", "whisper", json!({})).unwrap_err().code, "not-found");
    assert_eq!(hub.render("ghost", "main").unwrap_err().code, "not-found");
    assert_eq!(hub.command("no.such.command").unwrap_err().code, "not-found");
    let denied = hub.call_service("bench-ref", "drive", json!({"n": 1, "service": "not-in-uses", "method": "x"})).unwrap_err();
    assert_eq!(denied.code, "denied", "{denied}");
    assert_eq!(hub.request("hello-ref", "plugin.nonsense", json!({})).unwrap_err().code, "unknown-method");

    // selection through a list, a scene edit by a plugin, and the notification that follows it
    hub.open_view("hello-ref", "main");
    hub.event("hello-ref", "main", "entities", "select", json!(2)).unwrap();
    assert_eq!(f.scene.selection_get(), [3]);
    hub.poll();
    hub.call_service("bench-ref", "rename", json!({"entity": 2, "name": "Hero"})).unwrap();
    assert_eq!(f.scene.scene_get(2).unwrap()["name"], "Hero");
    wait_for("the tree after scene.changed", || {
        hub.poll().into_iter().find_map(|e| match e {
            BusEvent::Tree { plugin, tree, .. } if plugin == "hello-ref" => (ui::find(&tree, "entities")?["items"][1] == "Hero").then_some(()),
            _ => None,
        })
    });
    // the editor's own change reaches subscribers too
    hub.publish("scene.changed", json!({}));
    wait_for("a tree after the editor's publish", || hub.poll().into_iter().find(|e| matches!(e, BusEvent::Tree { .. })));
    // ui_event: event, then a Tree
    hub.ui_event("hello-ref", "main", "inc", "click", Value::Null);
    wait_for("the tree after ui_event", || {
        hub.poll().into_iter().find_map(|e| match e {
            BusEvent::Tree { tree, .. } => ui::texts(&tree).contains(&"count: 1".to_string()).then_some(()),
            _ => None,
        })
    });

    hub.ui_event("hello-ref", "main", "shout", "click", Value::Null);
    wait_for("the answer of the other host in the tree", || {
        hub.poll().into_iter().find_map(|e| match e {
            BusEvent::Tree { tree, .. } => (ui::texts(&tree).contains(&"HI (refproc)".to_string()) && ui::find(&tree, "entities")?["selected"] == 2).then_some(()),
            _ => None,
        })
    });
    // the editor's own selection change shows in the plugin's list
    f.scene.selection_set(vec![1]);
    hub.publish("selection.changed", json!({"entities": [1]}));
    wait_for("the selected row after the editor's change", || {
        hub.poll().into_iter().find_map(|e| match e {
            BusEvent::Tree { plugin, tree, .. } if plugin == "hello-ref" => (ui::find(&tree, "entities")?["selected"] == 0).then_some(()),
            _ => None,
        })
    });

    let pids: Vec<u32> = hub.hosts().iter().filter_map(|h| h.pid).collect();
    let reports = hub.shutdown();
    assert_eq!(reports.len(), 3);
    assert!(reports.iter().all(|r| r.exit_code == Some(0)), "{reports:?}");
    assert!(pids.iter().all(|p| !alive(*p)), "no host process is left");
    assert_eq!(hub.render("hello-ref", "main").unwrap_err().code, "unavailable");
}

/// Protocol v0.1: a plugin lists, adds, sets, moves and removes components and creates / deletes entities.
#[test]
fn a_plugin_edits_components_and_entities() {
    let f = fixture("components", |_, _| {});
    let hub = &f.hub;
    let ask = |method: &str, params: Value| hub.call_service("bench-ref", "editor", json!({ "method": method, "params": params }));
    assert_eq!(ask("scene.components", json!({"entity": 3})).unwrap()["components"][0]["type"], "Spinner");
    assert_eq!(ask("scene.addComponent", json!({"entity": 3, "type": "Bouncer", "values": {"Height": 80}})).unwrap(), json!({"index": 1}));
    ask("scene.setComponent", json!({"entity": 3, "index": 1, "field": "Height", "value": 200})).unwrap();
    ask("scene.moveComponent", json!({"entity": 3, "index": 1, "to": 0})).unwrap();
    let list = ask("scene.components", json!({"entity": 3})).unwrap();
    assert_eq!((list["components"][0]["type"].as_str(), list["components"][0]["values"]["Height"].as_i64()), (Some("Bouncer"), Some(200)));
    ask("scene.removeComponent", json!({"entity": 3, "type": "Spinner"})).unwrap();
    assert_eq!(f.scene.scene_entities().unwrap()["entities"][2]["components"], json!(["Bouncer"]));
    assert!(ask("scene.componentTypes", json!({})).unwrap()["types"].as_array().unwrap().iter().any(|t| t["type"] == "Bouncer"));
    let id = ask("scene.createEntity", json!({"name": "Made by a plugin", "position": [0, 2, 0]})).unwrap()["id"].as_u64().unwrap();
    let copy = ask("scene.duplicateEntity", json!({"entity": id})).unwrap()["id"].as_u64().unwrap();
    assert_eq!(f.scene.scene_get(copy).unwrap()["name"], "Made by a plugin (2)");
    ask("scene.deleteEntity", json!({"entities": [id, copy]})).unwrap();
    assert_eq!(f.scene.scene_entities().unwrap()["entities"].as_array().unwrap().len(), 3);
    assert_eq!(ask("scene.removeComponent", json!({"entity": 3, "index": 9})).unwrap_err().code, "not-found");
    // all of that is unsaved until the plugin (or the developer) saves
    assert_eq!(ask("scene.isDirty", json!({})).unwrap()["dirty"], true);
    assert_eq!(ask("scene.save", json!({})).unwrap()["saved"], true);
    assert_eq!(ask("scene.isDirty", json!({})).unwrap()["dirty"], false);
}

#[test]
fn capabilities_and_missing_runtime() {
    let f = fixture("caps", |project, _| {
        edit(&project.join("Editor/hello-ref/plugin.json"), r#"["scene.read", "scene.write"]"#, "[]");
        edit(&project.join("Editor/bench-ref/plugin.json"), r#"["scene.write", "scene.read"]"#, "[]");
        let ghost = project.join("Editor/spooky");
        std::fs::create_dir_all(&ghost).unwrap();
        std::fs::write(ghost.join("plugin.json"), r#"{"id": "spooky", "host": "ghost", "views": [{"id": "main"}]}"#).unwrap();
        std::fs::create_dir_all(project.join("Editor/old")).unwrap();
        std::fs::write(project.join("Editor/old/plugin.json"), r#"{"id": "old", "host": "cobol"}"#).unwrap();
        std::fs::create_dir_all(project.join("Editor/broken")).unwrap();
        std::fs::write(project.join("Editor/broken/plugin.json"), "{ not json").unwrap();
    });
    let hub = &f.hub;
    // hello-ref subscribes in its constructor (allowed) but may not read the scene
    let error = hub.render("hello-ref", "main").unwrap_err();
    assert!(error.message.contains("scene.read"), "{error}");
    assert_eq!(hub.call_service("bench-ref", "rename", json!({"entity": 2, "name": "x"})).unwrap_err().code, "denied");
    assert_eq!(f.scene.scene_get(2).unwrap()["name"], "Player");
    // a missing runtime and an unknown ecosystem fail with a message; the rest runs
    match status(hub, "ghost") {
        HostStatus::Failed(message) => assert!(message.contains("agpu-no-such-runtime") && message.contains("brew install ghost"), "{message}"),
        other => panic!("{other:?}"),
    }
    assert!(matches!(status(hub, "cobol"), HostStatus::Failed(m) if m.contains("no host is registered")));
    assert_eq!(hub.render("spooky", "main").unwrap_err().code, "unavailable");
    assert_eq!(status(hub, "ref"), HostStatus::Running);
    assert!(hub.problems().iter().any(|p| p.contains("broken")), "{:?}", hub.problems());
    assert!(hub.toolchains().iter().any(|t| t.eco == "ghost" && !t.ok));
}

#[test]
fn a_crashed_host_restarts_once_then_is_disabled() {
    let f = fixture("crash", |_, _| {});
    let hub = &f.hub;
    click(hub, "hello-ref", "inc");
    let first = pid(hub, "ref").unwrap();
    hub.kill_host("ref");
    let second = wait_for("the restart", || pid(hub, "ref").filter(|p| *p != first && status(hub, "ref") == HostStatus::Running));
    assert!(!alive(first) && alive(second));
    assert_eq!(count(hub, "hello-ref"), "count: 0", "a crash loses the state, the plugin answers again");
    assert_eq!(status(hub, "refproc:hello-refproc"), HostStatus::Running, "other hosts are untouched");
    click(hub, "hello-refproc", "shout"); // the ring through the restarted host
    hub.kill_host("ref");
    wait_for("the host to be disabled", || matches!(status(hub, "ref"), HostStatus::Disabled(_)).then_some(()));
    assert_eq!(hub.render("hello-ref", "main").unwrap_err().code, "unavailable");
    assert_eq!(hub.event("hello-refproc", "main", "shout", "click", Value::Null).unwrap_err().code, "unavailable", "the provider's host is off");
    let events = hub.poll();
    assert!(events.iter().any(|e| matches!(e, BusEvent::HostStatus { host, status: HostStatus::Restarting, .. } if host == "ref")));
    assert!(events.iter().any(|e| matches!(e, BusEvent::Log { level, text, .. } if level == "error" && text.contains("disabled"))));
    hub.restart_host("ref");
    wait_for("the manual restart", || (status(hub, "ref") == HostStatus::Running).then_some(()));
    assert_eq!(count(hub, "hello-ref"), "count: 0");
}

#[test]
fn a_hung_host_is_restarted_and_a_slow_call_times_out() {
    let f = fixture("hang", |_, config| {
        config.ping_interval = Duration::from_millis(100);
        config.ping_timeout = Duration::from_millis(600);
        config.call_timeout = Duration::from_millis(400);
    });
    let hub = &f.hub;
    // A service that answers too late: the caller gets `timeout`, the host stays up.
    hub.register_service("echo-refproc", Arc::new(|_: Option<&str>, _: &str, _: &Value| {
        std::thread::sleep(Duration::from_millis(1500));
        Ok(json!({"text": "late"}))
    }));
    let started = Instant::now();
    let error = hub.event("hello-ref", "main", "shout", "click", Value::Null).unwrap_err();
    assert_eq!(error.code, "timeout", "{error}");
    assert!(started.elapsed() < Duration::from_millis(1200));
    assert!(hub.ping("hello-ref").unwrap() < Duration::from_millis(500));
    assert_eq!(status(hub, "ref"), HostStatus::Running);
    std::thread::sleep(Duration::from_millis(1300)); // let the late answer pass
    // A stopped process answers no ping: restarted.
    let first = pid(hub, "ref").unwrap();
    unsafe { libc::kill(first as i32, libc::SIGSTOP) };
    let second = wait_for("the restart of the hung host", || pid(hub, "ref").filter(|p| *p != first && status(hub, "ref") == HostStatus::Running));
    assert!(!alive(first) && alive(second));
    assert_eq!(count(hub, "hello-ref"), "count: 0");
}

#[test]
fn reload_keeps_state_and_a_broken_edit_keeps_the_old_code() {
    let f = fixture("reload", |_, config| config.watch_interval = Duration::from_millis(60));
    let hub = &f.hub;
    for (plugin, host, file) in [("hello-ref", "ref", "Editor/hello-ref/main.py"), ("hello-refproc", "refproc:hello-refproc", "Editor/hello-refproc/main.py")] {
        let source = f.project.join(file);
        (0..3).for_each(|_| click(hub, plugin, "inc"));
        hub.event(plugin, "main", "say", "change", json!("kept")).unwrap();
        let before = pid(hub, host).unwrap();

        // by hand: new code, old state
        edit(&source, r#""text": "+1""#, r#""text": "plus one""#);
        let report = hub.reload_plugin(plugin);
        assert!(report.ok, "{:?}", report.error);
        let tree = hub.render(plugin, "main").unwrap();
        assert_eq!(ui::find(&tree, "inc").unwrap()["text"], "plus one", "{plugin}: the new code runs");
        assert_eq!(ui::texts(&tree)[1], "count: 3", "{plugin}: the state survived");
        assert_eq!(ui::find(&tree, "say").unwrap()["value"], "kept");
        let after = pid(hub, host).unwrap();
        if host == "ref" {
            assert_eq!(before, after, "a shared host reloads in place");
        } else {
            assert!(before != after && !alive(before) && alive(after), "a per-plugin host is replaced");
        }

        // a broken edit is refused and the old code keeps counting
        let good = std::fs::read_to_string(&source).unwrap();
        std::fs::write(&source, format!("{good}\n((( broken\n")).unwrap();
        let report = hub.reload_plugin(plugin);
        assert!(!report.ok && report.error.is_some());
        assert_eq!(pid(hub, host), Some(after));
        click(hub, plugin, "inc");
        assert_eq!(count(hub, plugin), "count: 4");
        std::fs::write(&source, &good).unwrap();

        // the watcher does the same on its own, and open views get the new tree
        hub.open_view(plugin, "main");
        hub.watch(true);
        std::thread::sleep(Duration::from_millis(200)); // its first look at the folder
        hub.poll();
        edit(&source, "plus one", "one more");
        let mut reloaded = false;
        wait_for("the watcher's reload and the new tree", || {
            hub.poll().into_iter().find_map(|e| match e {
                BusEvent::Reload { plugin: p, ok, error, .. } if p == plugin => {
                    assert!(ok, "{error:?}");
                    reloaded = true;
                    None
                }
                BusEvent::Tree { plugin: p, tree, .. } if p == plugin && reloaded => {
                    (ui::find(&tree, "inc")?["text"] == "one more" && ui::texts(&tree)[1] == "count: 4").then_some(())
                }
                _ => None,
            })
        });
        hub.watch(false);
        std::thread::sleep(Duration::from_millis(150));
    }
    assert_eq!(hub.shutdown().len(), 3);
}

#[test]
fn a_plugin_broken_at_start_loads_after_the_fix() {
    let mut good = String::new();
    let f = fixture("broken-start", |project, _| {
        let source = project.join("Editor/hello-ref/main.py");
        good = std::fs::read_to_string(&source).unwrap();
        std::fs::write(&source, format!("{good}\n((( broken\n")).unwrap();
        std::fs::write(project.join("Editor/hello-refproc/main.py"), format!("{good}\n((( broken\n")).unwrap();
    });
    let hub = &f.hub;
    assert_eq!(status(hub, "ref"), HostStatus::Running, "the host runs; one of its plugins did not load");
    let broken = hub.plugins().into_iter().find(|p| p.id == "hello-ref").unwrap();
    assert!(!broken.loaded && broken.error.unwrap().contains("SyntaxError"));
    assert_eq!(hub.render("hello-ref", "main").unwrap_err().code, "unavailable");
    assert_eq!(ui::count(&hub.render("bench-ref", "big").unwrap()), 200, "its neighbour in the same host works");
    assert!(matches!(status(hub, "refproc:hello-refproc"), HostStatus::Failed(m) if m.contains("build failed")));
    for (plugin, file) in [("hello-ref", "Editor/hello-ref/main.py"), ("hello-refproc", "Editor/hello-refproc/main.py")] {
        std::fs::write(f.project.join(file), &good).unwrap();
        let report = hub.reload_plugin(plugin);
        assert!(report.ok, "{:?}", report.error);
        assert_eq!(count(hub, plugin), "count: 0");
    }
}

#[test]
fn conformance_passes_on_the_reference_host() {
    let f = fixture("conformance", |_, _| {});
    f.hub.shutdown();
    for dir in ["Editor/hello-ref", "Editor/hello-refproc"] {
        let options = agpu_bus::conformance::Options {
            plugin_dir: f.project.join(dir),
            eco: None,
            hosts_json: f.project.parent().unwrap().join("hosts.json"),
            trace: false,
        };
        let source = std::fs::read(f.project.join(dir).join("main.py")).unwrap();
        let report = agpu_bus::conformance::run(&options).unwrap();
        assert!(report.passed(), "{}\n{}", report.render(), report.log.join("\n"));
        assert_eq!(report.checks.len(), 15);
        assert_eq!(std::fs::read(f.project.join(dir).join("main.py")).unwrap(), source, "the source is back as it was");
    }
}

/// Plugins of a library (`agpu.json` -> `path:`): found under the library's `Editor/`, on the bus as
/// `<library>/<plugin id>`, in host processes of its own, hot-reloaded by the watcher.
#[test]
fn plugins_come_from_libraries_too() {
    let f = fixture("libraries", |project, config| {
        config.watch_interval = Duration::from_millis(60);
        // a library beside the project, holding copies of the two hello plugins (so the plugin.json ids clash on purpose)
        let library = project.parent().unwrap().join("tools-lib");
        for part in ["hello-ref", "hello-refproc"] {
            copy_dir(&project.join("Editor").join(part), &library.join("Editor").join(part));
        }
        std::fs::write(library.join("agpu.json"), r#"{ "name": "tools", "version": "0.3.0" }"#).unwrap();
        std::fs::write(project.join("agpu.json"), r#"{ "name": "game", "libraries": { "tools": "path:../tools-lib" } }"#).unwrap();
    });
    let hub = &f.hub;
    assert_eq!(hub.problems(), Vec::<String>::new());
    let plugin = |id: &str| hub.plugins().into_iter().find(|p| p.id == id).unwrap_or_else(|| panic!("no plugin {id}"));
    let library_dir = f.project.parent().unwrap().join("tools-lib").canonicalize().unwrap();
    assert_eq!(plugin("tools/hello-ref").host, "ref:tools", "a tool has its own process");
    assert_eq!(plugin("tools/hello-ref").dir, library_dir.join("Editor/hello-ref"));
    assert_eq!(plugin("tools/hello-refproc").host, "refproc:tools/hello-refproc");
    assert!(plugin("tools/hello-ref").loaded && plugin("tools/hello-refproc").loaded && plugin("hello-ref").loaded);
    assert_ne!(pid(hub, "ref"), hub.hosts().into_iter().find(|h| h.plugins.contains(&"tools/hello-ref".to_string())).unwrap().pid);
    assert!(hub.views().iter().any(|v| v.plugin == "tools/hello-ref" && v.view == "main"));

    // the library's plugin and the project's plugin of the same plugin.json id are two plugins with their own state
    for id in ["tools/hello-ref", "tools/hello-refproc"] {
        (0..2).for_each(|_| click(hub, id, "inc"));
        assert_eq!(count(hub, id), "count: 2");
    }
    assert_eq!(count(hub, "hello-ref"), "count: 0");
    assert_eq!(count(hub, "hello-refproc"), "count: 0");

    // an edit inside the path: library reloads its plugin and keeps the state
    for (id, file) in [("tools/hello-ref", "Editor/hello-ref/main.py"), ("tools/hello-refproc", "Editor/hello-refproc/main.py")] {
        hub.open_view(id, "main");
        hub.watch(true);
        std::thread::sleep(Duration::from_millis(200));
        hub.poll();
        edit(&library_dir.join(file), r#""text": "+1""#, r#""text": "from the library""#);
        let mut reloaded = false;
        wait_for("the watcher's reload of a library plugin", || {
            hub.poll().into_iter().find_map(|e| match e {
                BusEvent::Reload { plugin: p, ok, error, .. } if p == id => {
                    assert!(ok, "{error:?}");
                    reloaded = true;
                    None
                }
                BusEvent::Tree { plugin: p, tree, .. } if p == id && reloaded => (ui::find(&tree, "inc")?["text"] == "from the library" && ui::texts(&tree)[1] == "count: 2").then_some(()),
                _ => None,
            })
        });
        hub.watch(false);
        std::thread::sleep(Duration::from_millis(150));
    }
    assert_eq!(ui::find(&hub.render("hello-ref", "main").unwrap(), "inc").unwrap()["text"], "+1", "the project's own plugin is untouched");
    assert_eq!(hub.shutdown().len(), 5); // ref of the project and of the library, and three per-plugin processes
    assert!(f.project.join("agpu.lock").is_file());
}

/// Two libraries with a service of the same name: a part calls its own tool's, another's only by name and when it is
/// exported, and nothing is ever picked silently.
#[test]
fn calls_stay_inside_a_tool_unless_they_name_another() {
    let f = fixture("scoped", |project, _| {
        for (library, export) in [("open", true), ("closed", false)] {
            let dir = project.parent().unwrap().join(library);
            copy_dir(&project.join("Editor/bench-ref"), &dir.join("Editor/bench-ref"));
            if export {
                edit(&dir.join("Editor/bench-ref/plugin.json"), r#""service": "bench-ref","#, r#""service": "bench-ref", "export": true,"#);
            }
            std::fs::write(dir.join("agpu.json"), format!(r#"{{ "name": "{library}" }}"#)).unwrap();
        }
        edit(&project.join("Editor/bench-ref/plugin.json"), r#""uses": ["#, r#""uses": ["open/bench-ref", "closed/bench-ref", "#);
        std::fs::write(project.join("agpu.json"), r#"{ "libraries": { "open": "path:../open", "closed": "path:../closed" } }"#).unwrap();
    });
    let hub = &f.hub;
    assert_eq!(hub.problems(), Vec::<String>::new());
    let from = |caller: &str, service: &str| hub.call_service(caller, "editor", json!({ "method": "bus.call", "params": { "service": service, "method": "echo", "params": { "x": 1 } } }));
    // its own tool's, whoever else has one of that name
    assert!(from("bench-ref", "bench-ref").is_ok(), "{:?}", from("bench-ref", "bench-ref"));
    for caller in ["open/bench-ref", "closed/bench-ref"] {
        assert!(from(caller, "bench-ref").is_ok(), "{:?}", from(caller, "bench-ref"));
        assert!(from(caller, "echo-ref").unwrap_err().message.contains("no part of this tool"));
    }
    // another tool's, by name: listed in `uses` and exported
    assert_eq!(from("open/bench-ref", "closed/bench-ref").unwrap_err().code, "denied", "not in `uses`");
    assert!(from("bench-ref", "open/bench-ref").is_ok(), "{:?}", from("bench-ref", "open/bench-ref"));
    assert!(from("bench-ref", "closed/bench-ref").unwrap_err().message.contains("not exported"));
    assert!(hub.call_service("closed/bench-ref", "echo", json!({})).is_ok(), "the editor itself may call anything by name");
}
