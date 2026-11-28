//! The SDK's tests (a port of sdk/python/tests/test_sdk.py): builders, the editor wrappers' wire shapes, the asset
//! source and importer helper (jobs, cancel, errors), and the README's examples: every ```rust block of README.md is
//! one of examples/*.rs (compiled by `cargo test`), and the ones below are loaded and called.
//!
//!     (cd sdk/rust && lockf -k ../../.build.lock cargo test -j 4)
use agpu_editor_sdk::assets::{self, Fetched, ImportJob, Importer, Item, Job, Jobs, Probe, Session, Source};
use agpu_editor_sdk::testing::Setup;
use agpu_editor_sdk::{json, ui, Api, AssetQuery, BusError, Component, EntityId, NewEntity, Plugin, Result, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[allow(dead_code)]
mod components {
    include!("../examples/components.rs");
}
#[allow(dead_code)]
mod notes_source {
    include!("../examples/notes_source.rs");
}
#[allow(dead_code)]
mod upper_importer {
    include!("../examples/upper_importer.rs");
}

fn code<T: std::fmt::Debug>(result: Result<T>) -> String {
    match result {
        Ok(value) => format!("no error: {value:?}"),
        Err(error) => error.code,
    }
}

/// A temporary folder, removed when dropped.
struct Temp(PathBuf);
impl Temp {
    fn new() -> Temp {
        let path = std::env::temp_dir().join(format!("agpu-rust-sdk-{}-{}", std::process::id(), rand()));
        std::fs::create_dir_all(&path).unwrap();
        Temp(path)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn rand() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
}

// ---- builders ----

#[test]
fn v01_nodes_and_the_extended_v0_nodes() {
    let section = ui::section("s", "Spinner", [
        ui::vector("v", [1.0, 2.0, 3.0]).label("Axis").labels(["A", "B", "C"]).step(0.1).min(-1.0).max(1.0).mixed_each([false, true, false]),
        ui::color("c", [1.0, 0.5, 0.0]).label("Tint"),
        ui::picker("p", "Add", [ui::option("Spinner").text("Spinner").detail("Motion").badge("GPU").color("green"), ui::option("Bouncer")])
            .label("Type").search(false).placeholder("Find").wide(),
        ui::value("Entity", "Cube").live().badge("GPU").color("green"),
        ui::spacer(),
        ui::node("meter").prop("value", 0.5),
    ])
    .open(false)
    .header([ui::badge("GPU").color("green"), ui::toggle("s.enabled", "", true)]);
    let tree = section.to_value();
    assert_eq!(tree["header"], json!([{"t": "badge", "text": "GPU", "color": "green"}, {"t": "toggle", "id": "s.enabled", "text": "", "value": true}]));
    assert_eq!(tree["open"], json!(false));
    let children = tree["children"].as_array().unwrap();
    assert_eq!(children[0], json!({"t": "vector", "id": "v", "value": [1.0, 2.0, 3.0], "label": "Axis", "labels": ["A", "B", "C"],
                                   "step": 0.1, "min": -1.0, "max": 1.0, "mixed": [false, true, false]}));
    assert_eq!(children[1], json!({"t": "color", "id": "c", "value": [1.0, 0.5, 0.0], "label": "Tint"}));
    assert_eq!(children[2]["options"][0], json!({"value": "Spinner", "text": "Spinner", "detail": "Motion", "badge": "GPU", "color": "green"}));
    assert_eq!((children[2]["search"].clone(), children[2]["wide"].clone(), children[2]["placeholder"].clone()), (json!(false), json!(true), json!("Find")));
    assert_eq!(children[3], json!({"t": "value", "label": "Entity", "text": "Cube", "style": "live", "badge": "GPU", "color": "green"}));
    assert_eq!(children[4], json!({"t": "spacer"}));
    assert_eq!(children[5], json!({"t": "meter", "value": 0.5}));

    let v0 = ui::column([
        ui::number("n", 2.0).slider().integer().mixed(true),
        ui::slider("w", 0.5, 0.0, 1.0).width(120.0),
        ui::toggle("t", "On", false).mixed(true),
        ui::field("f", "").placeholder("type here"),
        ui::button("g", "Ghost").ghost(),
        ui::button("d", "Delete").danger(),
        ui::list("l", [ui::item("Cube").detail("box").badge("GPU").color("green").badges([ui::badge("2").color("blue")]), ui::item("Sun")])
            .selected_many([0, 1]).multi(),
    ])
    .to_value();
    let c = v0["children"].as_array().unwrap();
    assert_eq!((c[0]["slider"].clone(), c[0]["integer"].clone(), c[0]["mixed"].clone()), (json!(true), json!(true), json!(true)));
    assert_eq!(c[1]["width"], json!(120.0));
    assert_eq!(c[2]["mixed"], json!(true));
    assert_eq!(c[3]["placeholder"], json!("type here"));
    assert_eq!((c[4]["style"].clone(), c[5]["style"].clone()), (json!("ghost"), json!("danger")));
    assert_eq!(c[6]["items"][0], json!({"text": "Cube", "detail": "box", "badge": "GPU", "color": "green", "badges": [{"text": "2", "color": "blue"}]}));
    assert_eq!((c[6]["selected"].clone(), c[6]["multi"].clone()), (json!([0, 1]), json!(true)));
    assert_eq!(ui::indexed("c3.Speed", "c"), Some((3, "Speed")));
    assert_eq!(ui::indexed("c3", "c"), Some((3, "")));
    assert_eq!(ui::indexed("count", "c"), None);
}

#[test]
fn handlers_in_a_header_the_toggle_event_and_prefixes() {
    let editor = Plugin::new(Vec::<String>::new())
        .view("main", |_| {
            ui::column([ui::section("s", "S", [ui::number("c0.Speed", 1.0)]).header([ui::toggle("h", "", true)]),
                        ui::list("l", ["a", "b"]).multi()])
        })
        .on_change("h", |cx, event| cx.state().push(format!("h={}", event.bool())))
        .on_toggle("s", |cx, event| cx.state().push(format!("open={}", event.bool())))
        .on_select("l", |cx, event| cx.state().push(format!("l={}:{}", event.index(), event.value.get("mode").and_then(Value::as_str).unwrap_or(""))))
        .on_prefix("c", |cx, event| {
            let (index, field) = ui::indexed(&event.id, "c").unwrap();
            let line = format!("c{index}.{field}={}", event.number());
            cx.state().push(line);
        })
        .harness();
    editor.render("main").unwrap();
    editor.event("main", "h", "change", json!(false)).unwrap();
    editor.event("main", "s", "toggle", json!(true)).unwrap();
    editor.event("main", "c0.Speed", "change", json!(3)).unwrap();
    editor.event("main", "l", "select", json!(1)).unwrap();
    editor.event("main", "l", "select", json!({"index": 0, "mode": "toggle"})).unwrap();
    assert_eq!(editor.save_state().unwrap(), json!(["h=false", "open=true", "c0.Speed=3", "l=1:", "l=0:toggle"]));
}

// ---- editor wrappers ----

#[test]
fn scene_wrappers_wire_shapes_and_typed_answers() {
    let editor = Plugin::new(()).harness();
    editor
        .answer("scene.addComponent", json!({"index": 1}))
        .answer("scene.createEntity", json!({"id": 7}))
        .answer("scene.duplicateEntity", json!({"id": 8}))
        .answer("scene.save", json!({"saved": true, "path": "/p/scene.json"}))
        .answer("scene.isDirty", json!({"dirty": true, "unsavedEdits": 2, "readOnly": false}))
        .answer("scene.components", json!({"entity": 2, "components": [{"index": 0, "type": "Spinner", "ordinal": 0, "enabled": true,
            "title": "Spinner", "runs": "GPU", "values": {"Speed": 120}}]}))
        .answer("scene.componentTypes", json!({"types": [{"type": "Spinner", "title": "Spinner", "category": "Motion", "runs": "GPU",
            "description": "", "file": "Code/Spinner.gs", "events": [], "fields": [{"name": "Speed", "type": "float", "kind": "property",
            "default": 90, "title": "Speed", "min": 0, "max": 720}]}]}));
    let last = |method: &str| editor.sent().into_iter().rev().find(|(m, _)| m == method).map(|(_, p)| p).unwrap();
    let e3 = EntityId(json!(3));
    editor.with(|cx| {
        cx.scene().set_component(&e3, "Spinner", "Speed", 480).unwrap();
        cx.scene().set_component_values(&e3, Component::of("Spinner", 1), json!({"Speed": 1, "enabled": false})).unwrap();
    });
    assert_eq!(editor.sent()[editor.sent().len() - 2].1, json!({"plugin": "test", "entity": 3, "type": "Spinner", "field": "Speed", "value": 480}));
    assert_eq!(last("scene.setComponent"), json!({"plugin": "test", "entity": 3, "type": "Spinner", "ordinal": 1, "values": {"Speed": 1, "enabled": false}}));
    editor.with(|cx| cx.scene().set_component(&e3, 0usize, "enabled", false).unwrap());
    assert_eq!(last("scene.setComponent"), json!({"plugin": "test", "entity": 3, "index": 0, "field": "enabled", "value": false}));
    editor.with(|cx| cx.scene().remove_component(&e3, Component::at(2)).unwrap());
    assert_eq!(last("scene.removeComponent"), json!({"plugin": "test", "entity": 3, "index": 2}));
    assert_eq!(editor.with(|cx| cx.scene().add_component_with(&e3, "Bouncer", json!({"Height": 2}), Some(1))).unwrap(), 1);
    assert_eq!(last("scene.addComponent"), json!({"plugin": "test", "entity": 3, "type": "Bouncer", "values": {"Height": 2}, "index": 1}));
    editor.with(|cx| cx.scene().move_component(&e3, 0, 2).unwrap());
    assert_eq!(last("scene.moveComponent"), json!({"plugin": "test", "entity": 3, "index": 0, "to": 2}));
    let made = editor.with(|cx| cx.scene().create_entity(NewEntity::new().name("Crate").mesh("box").position([0.0, 1.0, 0.0]).component("Spinner", json!({"Speed": 90})))).unwrap();
    assert_eq!(made, EntityId(json!(7)));
    assert_eq!(last("scene.createEntity"), json!({"plugin": "test", "name": "Crate", "mesh": "box", "position": [0.0, 1.0, 0.0], "components": [{"type": "Spinner", "Speed": 90}]}));
    editor.with(|cx| cx.scene().delete_entity(&EntityId(json!(4))).unwrap());
    assert_eq!(last("scene.deleteEntity"), json!({"plugin": "test", "entity": 4}));
    editor.with(|cx| cx.scene().delete_entities(&[EntityId(json!(4)), EntityId(json!(5))]).unwrap());
    assert_eq!(last("scene.deleteEntity"), json!({"plugin": "test", "entities": [4, 5]}));
    assert_eq!(editor.with(|cx| cx.scene().duplicate_entity(&EntityId(json!(4)))).unwrap(), EntityId(json!(8)));
    let saved = editor.with(|cx| cx.scene().save()).unwrap();
    assert!(saved.saved && saved.path.as_deref() == Some("/p/scene.json"));
    let dirty = editor.with(|cx| cx.scene().is_dirty()).unwrap();
    assert!(dirty.dirty && dirty.unsaved_edits == 2 && !dirty.read_only);
    editor.with(|cx| cx.scene().set_field_of(&EntityId(json!(2)), "Spinner", 1, "Speed", 3).unwrap());
    assert_eq!(last("scene.set"), json!({"plugin": "test", "entity": 2, "component": "Spinner", "ordinal": 1, "field": "Speed", "value": 3}));
    let c = editor.with(|cx| cx.scene().components(&EntityId(json!(2)))).unwrap().remove(0);
    assert!(c.index == 0 && c.type_name == "Spinner" && c.runs == "GPU" && c.enabled && c.values["Speed"] == json!(120));
    let t = editor.with(|cx| cx.scene().component_types()).unwrap().remove(0);
    assert!(t.category == "Motion" && t.fields[0].name == "Speed" && t.fields[0].max == Some(720.0) && t.raw["file"] == json!("Code/Spinner.gs"));
}

#[test]
fn assets_selection_commands_topics() {
    let editor = Plugin::new(()).harness();
    editor
        .answer("assets.list", json!({"assets": [{"path": "Assets/a.png", "name": "a", "type": "texture", "size": 12, "modified": 1.5, "usedBy": 2}], "total": 40}))
        .answer("assets.get", json!({"path": "Assets/a.png", "name": "a", "type": "texture", "size": 12, "modified": 1.5, "usedBy": 2, "usedByList": []}))
        .answer("selection.get", json!({"entities": [3, "x"]}))
        .fail("commands.run", BusError::not_found("no command"));
    let list = editor.with(|cx| cx.assets().list(AssetQuery::new().of_type("texture").limit(10))).unwrap();
    assert_eq!(editor.sent().last().unwrap().1, json!({"plugin": "test", "type": "texture", "limit": 10}));
    assert!(list.total == 40 && list.assets[0].path == "Assets/a.png" && list.assets[0].used_by == 2);
    assert!(editor.with(|cx| cx.assets().get("Assets/a.png")).unwrap().raw.get("usedByList").is_some());
    assert_eq!(editor.with(|cx| cx.selection().get()).unwrap(), vec![EntityId(json!(3)), EntityId(json!("x"))]);
    let failed = editor.with(|cx| cx.commands().run_with("component.set", [json!(2), json!("Spinner"), json!("Speed"), json!(480), json!(true), json!(0.5)]));
    assert_eq!(code(failed), "not-found");
    assert_eq!(editor.sent().last().unwrap().1, json!({"plugin": "test", "command": "component.set 2 Spinner Speed 480 true 0.5"}));
    assert_eq!(
        [agpu_editor_sdk::SCENE_CHANGED, agpu_editor_sdk::SELECTION_CHANGED, agpu_editor_sdk::SCENE_SAVED, agpu_editor_sdk::ASSETS_CHANGED, agpu_editor_sdk::ASSETS_PROGRESS],
        ["scene.changed", "selection.changed", "scene.saved", "assets.changed", "assets/progress"]
    );
    let changed: agpu_editor_sdk::SceneChanged = serde_json::from_value(json!({"entity": 2, "plugin": "other", "what": "scene.setComponent"})).unwrap();
    assert!(changed.entity == Some(EntityId(json!(2))) && changed.what.as_deref() == Some("scene.setComponent"));
}

#[test]
fn library_project_and_cache_folder_of_an_id_with_a_slash() {
    let project = Temp::new();
    let editor = Plugin::new(()).harness_with(Setup { id: "hello-library/hello notes".into(), project: project.0.clone(), ..Setup::default() });
    let (library, local, cache, path) =
        editor.with(|cx| (cx.library(), cx.local_id(), cx.cache_dir().unwrap(), cx.project_path("Assets/a.png")));
    assert_eq!(library.as_deref(), Some("hello-library"));
    assert_eq!(local, "hello notes");
    assert_eq!(cache, project.0.join(".sgpu/plugins/hello-library/hello_notes"));
    assert!(cache.is_dir());
    assert_eq!(path, project.0.join("Assets/a.png"));
    let own = Plugin::new(()).harness_with(Setup { id: "mine".into(), project: project.0.clone(), ..Setup::default() });
    assert_eq!(own.with(|cx| (cx.library(), cx.local_id())), (None, "mine".to_string()));
    assert_eq!(editor.init["sdk"], json!("0.2.0"));
}

#[test]
fn call_job_polls_passes_progress_on_and_forwards_a_cancel() {
    let editor = Plugin::new(()).harness();
    let polls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counted = polls.clone();
    editor.answer_with("bus.call", move |p| {
        Ok(match p["method"].as_str() {
            Some("fetch") => json!({"pending": true, "job": "j1"}),
            Some("poll") if counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst) < 1 => json!({"done": false, "progress": {"done": 1, "total": 2}}),
            Some("poll") => json!({"done": true, "result": {"files": []}}),
            _ => json!({}),
        })
    });
    assert_eq!(editor.with(|cx| cx.call_job("source-x", "fetch", json!({"ids": ["a"]}), None)).unwrap(), json!({"files": []}));
    assert_eq!(polls.load(std::sync::atomic::Ordering::SeqCst), 2);

    editor.answer_with("bus.call", |p| {
        Ok(match p["method"].as_str() {
            Some("fetch") => json!({"pending": true, "job": "j2"}),
            Some("poll") => json!({"done": false, "progress": {"done": 1, "total": 2, "message": "half"}}),
            _ => json!({}),
        })
    });
    let ours = Job::new();
    ours.cancel();
    let result = editor.with(|cx| cx.call_job("source-x", "fetch", json!({}), Some(&ours)));
    assert_eq!(code(result), "cancelled");
    assert!(editor.sent().iter().any(|(m, p)| m == "bus.call" && p["method"] == json!("cancel") && p["params"]["job"] == json!("j2")));
}

// ---- the asset helper ----

#[test]
fn helpers_item_formats_types_licence_browse_page() {
    assert_eq!(assets::format_of("a/B.PNG"), "png");
    assert_eq!(assets::format_of("Makefile"), "bin");
    assert_eq!(assets::format_of(".txt"), "bin");
    assert_eq!((assets::type_of("png"), assets::type_of("unity.mat"), assets::type_of("xyz")), ("texture", "material", "other"));
    assert_eq!(assets::item("models/crate.glb").to_value(), json!({"id": "models/crate.glb", "name": "crate", "path": "models", "type": "model", "format": "glb"}));
    assert_eq!(assets::item("a.txt").depends_on(["b"]).to_value()["dependsOn"], json!(["b"]));
    assert_eq!(serde_json::to_value(assets::license("CC-BY-4.0").attribution("me")).unwrap(), json!({"id": "CC-BY-4.0", "redistributable": true, "attribution": "me"}));
    assert_eq!(assets::CC0.id, "CC0-1.0");
    let items = [assets::item("a.txt"), assets::item("t/wood.png"), assets::item("t/old/wood dark.png"), assets::item("s/hit.wav")];
    let (here, folders) = assets::browse(&items, "", None, None);
    assert_eq!(here.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["a.txt"]);
    assert_eq!(folders.iter().map(|f| format!("{}:{}", f.path, f.count.unwrap_or(0))).collect::<Vec<_>>(), ["s:1", "t:2"]);
    let (found, none) = assets::browse(&items, "t", Some("WOOD"), None);
    assert_eq!((found.len(), none.len()), (2, 0));
    assert!(assets::browse(&items, "t", None, Some(&["sound".to_string()])).0.is_empty());
    let (page, next) = assets::page(&items, &json!(1), &json!(2)).unwrap();
    assert_eq!((page.len(), next.as_deref()), (2, Some("3")));
    assert_eq!(assets::page(&items, &json!(2), &json!(2)).unwrap().1, None);
    assert_eq!(code(assets::page(&items, &json!(-1), &json!(2))), "bad-params");
}

/// A pack of files on disk as a source; `slow_ms` makes each fetch take a while (for jobs and cancel).
struct Pack {
    slow_ms: u64,
}
impl Source for Pack {
    fn kind(&self) -> &str {
        "pack"
    }
    fn conformance(&self) -> Option<Value> {
        Some(json!({"location": "fixture"}))
    }
    fn open(&self, session: &mut Session) -> Result<()> {
        if !session.path().is_dir() {
            Err(std::io::Error::new(std::io::ErrorKind::NotFound, format!("{} is gone", session.location)))?;
        }
        session.license = Some(assets::license("CC-BY-4.0").attribution("the test"));
        Ok(())
    }
    fn items(&self, session: &mut Session) -> Result<Vec<Item>> {
        fn walk(root: &Path, below: &Path, out: &mut Vec<Item>) {
            for entry in std::fs::read_dir(root.join(below)).unwrap() {
                let entry = entry.unwrap();
                let relative = below.join(entry.file_name());
                if entry.file_type().unwrap().is_dir() {
                    walk(root, &relative, out);
                } else {
                    let id = relative.to_string_lossy().replace('\\', "/");
                    let item = assets::item(id.clone()).size(entry.metadata().unwrap().len());
                    out.push(if id.ends_with(".txt") { item.thumbnail(false) } else { item });
                }
            }
        }
        let mut out = Vec::new();
        walk(session.path(), Path::new(""), &mut out);
        Ok(out)
    }
    fn describe(&self, _session: &mut Session, item: &Item) -> Result<Item> {
        Ok(item.clone().with("metadata", json!({"from": "the test"})))
    }
    fn fetch_item(&self, session: &mut Session, item: &Item, into: &Path, job: &Job) -> Result<Fetched> {
        let target = job.wrote(into.join(&item.id));
        std::fs::create_dir_all(target.parent().unwrap())?;
        std::fs::copy(session.path().join(&item.id), &target)?;
        for _ in 0..self.slow_ms / 20 {
            std::thread::sleep(Duration::from_millis(20));
            job.check()?;
        }
        Ok(target.into())
    }
}

/// Writes outside `into`: the SDK must refuse it.
struct Escaping;
impl Source for Escaping {
    fn kind(&self) -> &str {
        "escaping"
    }
    fn items(&self, _session: &mut Session) -> Result<Vec<Item>> {
        Ok(vec![assets::item("a.txt")])
    }
    fn fetch_item(&self, _session: &mut Session, _item: &Item, into: &Path, _job: &Job) -> Result<Fetched> {
        let outside = into.join("..").join("escaped.txt");
        std::fs::write(&outside, "x")?;
        Ok(outside.into())
    }
}

struct Shout;
impl Importer for Shout {
    fn id(&self) -> &str {
        "shout"
    }
    fn formats(&self) -> Vec<String> {
        vec!["txt".into()]
    }
    fn produces(&self) -> String {
        "text".into()
    }
    fn import_file(&self, job: &mut ImportJob) -> Result<()> {
        let text = std::fs::read_to_string(&job.file)?;
        job.write_main(".txt", text.to_uppercase() + "!")?;
        let dep = job.dep_of_type("texture").and_then(|d| d.asset(None)).unwrap_or("").to_string();
        let line = format!("{dep} {}", job.target_path("x.png"));
        job.write(".deps.txt", line)?;
        if job.option("loud").and_then(Value::as_bool) == Some(true) {
            job.warn("loud");
        }
        Ok(())
    }
}

struct Nothing;
impl Importer for Nothing {
    fn id(&self) -> &str {
        "nothing"
    }
    fn formats(&self) -> Vec<String> {
        vec!["txt".into()]
    }
    fn probe(&self, _file: &Path, _format: &str) -> Result<Probe> {
        Err(BusError::new("plugin-error", "unreadable"))
    }
    fn import_file(&self, _job: &mut ImportJob) -> Result<()> {
        Ok(())
    }
}

struct Pack0 {
    root: Temp,
}
impl Pack0 {
    fn new() -> Pack0 {
        let root = Temp::new();
        for (file, text) in [("crate.obj", "o crate"), ("readme.txt", "hello"), ("textures/wood.png", "\u{89}PNG"), ("textures/old/wood dark.png", "\u{89}PNG"), ("sounds/hit.wav", "RIFF")] {
            let path = root.0.join("pack").join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        std::fs::create_dir_all(root.0.join("cache")).unwrap();
        std::fs::create_dir_all(root.0.join("into")).unwrap();
        Pack0 { root }
    }
    fn p(&self, relative: &str) -> String {
        self.root.0.join(relative).to_string_lossy().into_owned()
    }
}

fn pack_plugin(slow_ms: u64) -> Plugin<()> {
    Plugin::new(()).source(Pack { slow_ms }).importer(Shout).quick(Duration::from_millis(100))
}

#[test]
fn declarations_and_what_plugin_json_lacks() {
    let plugin = pack_plugin(0);
    let wanted = plugin.declarations();
    assert_eq!(wanted["provides"], json!([{"service": "source-pack", "methods": ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"]},
                                          {"service": "import-shout", "methods": ["probe", "import", "poll", "cancel"]}]));
    assert_eq!(wanted["assetSources"], json!([{"kind": "pack", "title": "pack", "service": "source-pack", "locations": ["folder"], "conformance": {"location": "fixture"}}]));
    assert_eq!(wanted["importers"][0]["id"], json!("shout"));
    let lacking = pack_plugin(0).harness_with(Setup { manifest: json!({"id": "test"}), ..Setup::default() }).problems();
    assert_eq!(lacking.len(), 4, "{lacking:?}");
    let mut full = wanted.clone();
    full["id"] = json!("test");
    assert!(pack_plugin(0).harness_with(Setup { manifest: full, ..Setup::default() }).problems().is_empty());
}

#[test]
fn source_open_list_describe_thumbnail_fetch() {
    let pack = Pack0::new();
    let editor = pack_plugin(0).harness();
    let opened = editor.call("source-pack", "open", json!({"kind": "pack", "location": pack.p("pack"), "options": {}, "cache": pack.p("cache")})).unwrap();
    let handle = opened["handle"].clone();
    assert_eq!((opened["title"].clone(), opened["license"]["id"].clone()), (json!("pack"), json!("CC-BY-4.0")));
    let root = editor.call("source-pack", "list", json!({"handle": handle, "path": ""})).unwrap();
    assert_eq!(root["folders"], json!([{"path": "sounds", "name": "sounds", "count": 1}, {"path": "textures", "name": "textures", "count": 2}]));
    let ids = |listing: &Value| listing["items"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(ids(&root), ["crate.obj", "readme.txt"]);
    let query = editor.call("source-pack", "list", json!({"handle": handle, "path": "", "query": "WOOD"})).unwrap();
    assert_eq!((ids(&query).len(), query["folders"].as_array().unwrap().len()), (2, 0));
    assert!(ids(&editor.call("source-pack", "list", json!({"handle": handle, "path": "textures", "types": ["sound"]})).unwrap()).is_empty());
    let first = editor.call("source-pack", "list", json!({"handle": handle, "path": "", "limit": 1})).unwrap();
    let second = editor.call("source-pack", "list", json!({"handle": handle, "path": "", "limit": 1, "cursor": first["next"]})).unwrap();
    assert_eq!((ids(&first), ids(&second), second.get("next").is_none()), (vec!["crate.obj".to_string()], vec!["readme.txt".to_string()], true));
    let described = editor.call("source-pack", "describe", json!({"handle": handle, "id": "readme.txt"})).unwrap();
    assert_eq!((described["dependsOn"].clone(), described["metadata"]["from"].clone()), (json!([]), json!("the test")));
    let into = pack.p("into");
    assert_eq!(editor.call("source-pack", "thumbnail", json!({"handle": handle, "id": "readme.txt", "size": 64, "into": into})).unwrap(), json!({"path": null}));
    assert_eq!(editor.call("source-pack", "fetch", json!({"handle": handle, "ids": ["textures/wood.png"], "into": into})).unwrap(),
               json!({"files": [{"id": "textures/wood.png", "path": "textures/wood.png", "format": "png", "role": "main"}]}));
    assert!(Path::new(&into).join("textures/wood.png").is_file());
    assert_eq!(editor.call("source-pack", "close", json!({"handle": handle})).unwrap(), json!({}));
}

#[test]
fn source_errors() {
    let pack = Pack0::new();
    let editor = pack_plugin(0).harness();
    let cache = pack.p("cache");
    let into = pack.p("into");
    let handle = editor.call("source-pack", "open", json!({"kind": "pack", "location": pack.p("pack"), "options": {}, "cache": cache})).unwrap()["handle"].clone();
    for (want, method, params) in [
        ("not-found", "list", json!({"handle": "nope", "path": ""})),
        ("not-found", "describe", json!({"handle": handle, "id": "nope"})),
        ("not-found", "fetch", json!({"handle": handle, "ids": ["readme.txt", "nope"], "into": into})),
        ("not-found", "poll", json!({"job": "nope"})),
        ("bad-params", "list", json!({})),
        ("bad-params", "open", json!({"kind": "pack", "options": {}, "cache": cache})),
        ("bad-params", "open", json!({"kind": "pack", "location": "x", "options": {}, "cache": "/no/such/folder"})),
        ("bad-params", "open", json!({"kind": "other", "location": "x", "options": {}, "cache": cache})),
        ("unavailable", "open", json!({"kind": "pack", "location": pack.p("gone"), "options": {}, "cache": cache})),
    ] {
        assert_eq!(code(editor.call("source-pack", method, params.clone())), want, "{method} {params}");
    }
    assert!(!Path::new(&into).join("readme.txt").exists(), "an unknown id fails before anything is written");
}

#[test]
fn source_a_fetch_outside_into_is_refused() {
    let root = Temp::new();
    let into = root.0.join("into");
    std::fs::create_dir_all(&into).unwrap();
    let editor = Plugin::new(()).source(Escaping).harness();
    let handle = editor.call("source-escaping", "open", json!({"kind": "escaping", "location": root.0, "options": {}, "cache": root.0})).unwrap()["handle"].clone();
    assert_eq!(code(editor.call("source-escaping", "fetch", json!({"handle": handle, "ids": ["a.txt"], "into": into}))), "plugin-error");
}

#[test]
fn source_a_long_fetch_is_a_job_cancel_removes_its_files() {
    let pack = Pack0::new();
    let editor = pack_plugin(400).harness();
    let into = pack.p("into");
    let handle = editor.call("source-pack", "open", json!({"kind": "pack", "location": pack.p("pack"), "options": {}, "cache": pack.p("cache")})).unwrap()["handle"].clone();
    let pending = editor.call("source-pack", "fetch", json!({"handle": handle, "ids": ["crate.obj", "readme.txt"], "into": into})).unwrap();
    assert_eq!(pending["pending"], json!(true), "{pending}");
    let job = pending["job"].clone();
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(editor.call("source-pack", "poll", json!({"job": job})).unwrap(), json!({"done": false, "progress": {"done": 1, "total": 2, "message": "readme"}}));
    assert_eq!(editor.call("source-pack", "cancel", json!({"job": job})).unwrap(), json!({}));
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(code(editor.call("source-pack", "poll", json!({"job": job}))), "cancelled");
    assert!(!Path::new(&into).join("crate.obj").exists() && !Path::new(&into).join("readme.txt").exists(), "what it wrote is removed");
}

#[test]
fn jobs_by_themselves() {
    let jobs = Jobs::new();
    jobs.set_quick(Duration::from_millis(50));
    assert_eq!(jobs.run(|_| Ok(json!(1))).unwrap(), json!(1));
    let pending = jobs.run(|job| {
        for _ in 0..50 {
            std::thread::sleep(Duration::from_millis(10));
            job.check()?;
        }
        Ok(json!("late"))
    })
    .unwrap();
    assert_eq!(pending["pending"], json!(true));
    std::thread::sleep(Duration::from_millis(700));
    assert_eq!(jobs.poll(&json!({"job": pending["job"]})).unwrap(), json!({"done": true, "result": "late"}));
    assert_eq!(code(jobs.poll(&json!({"job": pending["job"]}))), "not-found", "a finished job is dropped after its first done");
}

#[test]
fn importer_probe_import_helpers_errors() {
    let pack = Pack0::new();
    let editor = pack_plugin(0).importer(Nothing).harness();
    let raw = pack.p("pack/readme.txt");
    let into = pack.p("into");
    assert_eq!(editor.call("import-shout", "probe", json!({"importer": "shout", "file": raw, "format": "txt"})).unwrap(), json!({"ok": true, "type": "text"}));
    assert_eq!(editor.call("import-shout", "probe", json!({"importer": "shout", "file": format!("{raw}.gone"), "format": "txt"})).unwrap()["ok"], json!(false));
    let result = editor.call("import-shout", "import", json!({"importer": "shout", "file": raw, "format": "txt", "into": into, "target": "Assets/pack",
        "options": {"loud": true}, "item": {"id": "readme.txt", "name": "readme", "path": "", "type": "text"}, "source": {"id": "pack", "kind": "pack"},
        "siblings": [], "deps": [{"id": "textures/wood.png", "name": "wood", "type": "texture", "assets": [{"path": "Assets/pack/textures/wood.png", "type": "texture"}], "raw": []}]})).unwrap();
    assert_eq!(result, json!({"assets": [{"path": "readme.txt", "type": "text", "main": true}, {"path": "readme.deps.txt", "type": "text"}], "warnings": ["loud"]}));
    assert_eq!(std::fs::read_to_string(Path::new(&into).join("readme.txt")).unwrap(), "HELLO!");
    assert_eq!(std::fs::read_to_string(Path::new(&into).join("readme.deps.txt")).unwrap(), "Assets/pack/textures/wood.png Assets/pack/x.png");
    assert_eq!(code(editor.call("import-shout", "import", json!({"importer": "shout", "file": format!("{raw}.gone"), "into": into}))), "not-found");
    assert_eq!(code(editor.call("import-shout", "import", json!({"importer": "nope", "file": raw, "into": into}))), "bad-params");
    assert_eq!(code(editor.call("import-nothing", "import", json!({"importer": "nothing", "file": raw, "into": into, "item": {"name": "r"}}))), "plugin-error");
    assert_eq!(editor.call("import-nothing", "probe", json!({"importer": "nothing", "file": raw})).unwrap()["ok"], json!(false));
}

// ---- README ----

#[test]
fn readme_blocks_are_the_examples_and_they_answer() {
    let sdk = Path::new(env!("CARGO_MANIFEST_DIR"));
    let readme = std::fs::read_to_string(sdk.join("README.md")).unwrap();
    let blocks: Vec<&str> = readme.split("```rust\n").skip(1).map(|rest| rest.split("```").next().unwrap()).collect();
    assert!(blocks.len() >= 4, "only {} rust blocks", blocks.len());
    let mut examples: Vec<(String, String)> = std::fs::read_dir(sdk.join("examples")).unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().map_or(false, |x| x == "rs"))
        .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), std::fs::read_to_string(&p).unwrap()))
        .collect();
    examples.sort();
    for block in &blocks {
        assert!(examples.iter().any(|(_, text)| text == block), "a README block is none of examples/*.rs:\n{block}");
    }
    for (name, text) in &examples {
        assert!(blocks.contains(&text.as_str()), "examples/{name} is not in the README");
    }

    // the components panel
    let panel = components::panel().harness();
    panel.answer("selection.get", json!({"entities": [1]}))
        .answer("scene.isDirty", json!({"dirty": false, "unsavedEdits": 0, "readOnly": false}))
        .answer("scene.components", json!({"entity": 1, "components": [{"index": 0, "type": "Spinner", "ordinal": 0, "enabled": true, "title": "Spinner", "runs": "GPU", "values": {"Speed": 2, "Axis": [0, 1, 0]}}]}))
        .answer("scene.componentTypes", json!({"types": [{"type": "Spinner", "title": "Spinner", "category": "Motion", "runs": "GPU"}]}))
        .answer("scene.addComponent", json!({"index": 1}));
    let tree = panel.render("components").unwrap();
    assert_eq!(tree["children"][1]["header"][0], json!({"t": "badge", "text": "GPU", "color": "green"}));
    let last = |method: &str| panel.sent().into_iter().rev().find(|(m, _)| m == method).map(|(_, p)| p).unwrap();
    panel.event("components", "c0.Speed", "change", json!(9)).unwrap();
    assert_eq!(last("scene.setComponent"), json!({"plugin": "test", "entity": 1, "index": 0, "field": "Speed", "value": 9}));
    panel.event("components", "add", "change", json!("Spinner")).unwrap();
    assert_eq!(last("scene.addComponent"), json!({"plugin": "test", "entity": 1, "type": "Spinner"}));
    panel.event("components", "c0.enabled", "change", json!(false)).unwrap();
    assert_eq!(last("scene.setComponent")["field"], json!("enabled"));

    // the source
    let root = Temp::new();
    std::fs::write(root.0.join("a.txt"), "hi").unwrap();
    std::fs::create_dir_all(root.0.join("c")).unwrap();
    std::fs::create_dir_all(root.0.join("out")).unwrap();
    let notes = notes_source::plugin().harness();
    let handle = notes.call("source-notes", "open", json!({"kind": "notes", "location": root.0, "options": {}, "cache": root.0.join("c")})).unwrap()["handle"].clone();
    assert_eq!(notes.call("source-notes", "list", json!({"handle": handle, "path": ""})).unwrap()["items"][0]["id"], json!("a.txt"));
    assert_eq!(notes.call("source-notes", "fetch", json!({"handle": handle, "ids": ["a.txt"], "into": root.0.join("out")})).unwrap(),
               json!({"files": [{"id": "a.txt", "path": "a.txt", "format": "txt", "role": "main"}]}));

    // the importer
    let upper = upper_importer::plugin().harness();
    assert_eq!(upper.call("import-upper", "import", json!({"importer": "upper", "file": root.0.join("a.txt"), "format": "txt", "into": root.0.join("out"), "item": {"name": "a"}})).unwrap(),
               json!({"assets": [{"path": "a.txt", "type": "text", "main": true}], "warnings": []}));
    assert_eq!(std::fs::read_to_string(root.0.join("out/a.txt")).unwrap(), "HI");
    assert_eq!(upper.call("import-upper", "probe", json!({"importer": "upper", "file": root.0.join("a.txt"), "format": "txt"})).unwrap()["ok"], json!(true));
}
