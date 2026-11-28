//! The whole pipeline on the in-process reference source and importer: mount, browse, import with dependencies,
//! the lock, states, restore, re-import, provenance, removal, pending jobs and cancelling.
mod common;

use agpu_assets::lock::Lock;
use agpu_assets::{Config, Registry};
use common::{RefBackend, Scratch, world};
use serde_json::json;
use std::sync::Arc;

fn setup(name: &str) -> (Scratch, Arc<RefBackend>, Registry) {
    let s = world(name);
    let backend = Arc::new(RefBackend::new());
    let registry = Registry::new(Config::new(s.0.join("project")).with_cache(s.0.join("cache")), backend.clone());
    registry.add_source("textfolder", "../pack", None, json!({}), None, true).unwrap();
    (s, backend, registry)
}

fn ids(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

fn state_of(registry: &Registry, item: &str, check: bool) -> String {
    registry.status(check).unwrap().into_iter().find(|s| s.item == item).unwrap().state
}

#[test]
fn kinds_mounts_and_browsing() {
    let (s, backend, registry) = setup("browse");
    let offers = registry.offers();
    assert_eq!(offers.kinds.len(), 1);
    assert_eq!(offers.kinds[0].kind, "textfolder");
    assert_eq!(offers.importers[0].name(), "ref-assets/upper");
    assert!(offers.problems.is_empty());

    // the mount is in agpu.json with an id made from the location
    assert!(s.read("project/agpu.json").contains("\"id\": \"pack\""));
    assert_eq!(registry.source_ids(), vec!["pack"]);
    let sources = registry.list_sources().unwrap();
    assert_eq!((sources[0].state.as_str(), sources[0].title.as_str()), ("ok", "Folder of text files"));
    assert!(registry.add_source("nope", "../pack", None, json!({}), None, true).is_err(), "an unknown kind is refused");
    assert!(registry.add_source("textfolder", "../missing", None, json!({}), None, true).is_err(), "a source that does not open is refused");
    assert_eq!(registry.add_source("textfolder", "../pack", None, json!({}), None, true).unwrap().id, "pack-2");
    assert!(registry.remove_source("pack-2", false, false).unwrap().is_empty());

    let opened = registry.open("pack").unwrap();
    assert_eq!(opened.title, "pack");
    assert!(opened.revision.is_some());
    let root = registry.browse("pack", "", None, &[], None, None).unwrap();
    assert_eq!(root.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["hello.txt"]);
    assert_eq!(root.folders.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["art", "notes"]);
    assert!(root.items[0].imported.is_none());

    // paging, search, types
    let page = registry.browse("pack", "notes", None, &[], None, Some(2)).unwrap();
    assert_eq!(page.items.len(), 2);
    let rest = registry.browse("pack", "notes", None, &[], page.next.as_deref(), Some(2)).unwrap();
    assert_eq!((rest.items.len(), rest.next.is_none()), (1, true));
    let found = registry.browse("pack", "", Some("EXTRA"), &[], None, None).unwrap();
    assert_eq!(found.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["notes/extra.txt"]);
    let textures = registry.browse("pack", "", Some(""), &ids(&["texture"]), None, None).unwrap();
    assert!(textures.items.is_empty(), "types filter applies to the folder listed");
    assert_eq!(registry.browse("pack", "art", None, &ids(&["texture"]), None, None).unwrap().items.len(), 1);

    // one open served all of it; describe gives dependencies
    assert_eq!(backend.count("source-text.open"), 2, "one open per mount (pack, pack-2) served everything; the missing folder was never asked");
    assert_eq!(registry.describe("pack", "notes/readme.txt").unwrap().depends_on, ["hello.txt", "notes/extra.txt"]);

    // thumbnails: asked once, then from the cache; none is remembered too
    let thumb = registry.thumbnail("pack", "art/dot.png", 128).unwrap().unwrap();
    assert!(thumb.starts_with(s.0.join("cache")) && thumb.is_file());
    assert_eq!(registry.thumbnail("pack", "art/dot.png", 128).unwrap().unwrap(), thumb);
    assert!(registry.thumbnail("pack", "hello.txt", 128).unwrap().is_none());
    assert!(registry.thumbnail("pack", "hello.txt", 128).unwrap().is_none());
    assert_eq!(backend.count("source-text.thumbnail"), 2);
    // another version of the plugin may give a picture where the old one gave none: asked again
    *backend.plugin_version.lock().unwrap() = "0.2.0".into();
    assert!(registry.thumbnail("pack", "hello.txt", 128).unwrap().is_none());
    assert_eq!(backend.count("source-text.thumbnail"), 3);
    *backend.plugin_version.lock().unwrap() = "0.1.0".into();

    // a source that went away answers the remembered page
    std::fs::rename(s.0.join("pack"), s.0.join("pack-away")).unwrap();
    registry.close("pack");
    let remembered = registry.browse("pack", "", None, &[], None, None).unwrap();
    assert!(remembered.cached && remembered.items.len() == 1);
    assert_eq!(registry.list_sources().unwrap()[0].state, "source-missing");
}

#[test]
fn import_lock_states_restore() {
    let (s, backend, registry) = setup("import");
    let report = registry.import("pack", &ids(&["notes/readme.txt", "art/dot.png"]), json!({}), false).unwrap();
    assert!(report.ok(), "{report:?}");
    // dependencies first, then what was asked
    assert_eq!(report.imported.iter().map(|i| i.item.as_str()).collect::<Vec<_>>(), ["hello.txt", "notes/extra.txt", "notes/readme.txt", "art/dot.png"]);
    assert_eq!(report.imported.iter().map(|i| i.requested).collect::<Vec<_>>(), [false, false, true, true]);
    assert_eq!(backend.count("source-text.fetch"), 1, "one fetch for the whole import");

    // the importer ran (upper case), got its dependencies' project paths, and the png was copied unchanged
    assert_eq!(s.read("project/Assets/pack/hello.txt"), "HELLO WORLD\n");
    assert_eq!(s.read("project/Assets/pack/notes/readme.txt"), "#NEEDS HELLO.TXT NOTES/EXTRA.TXT\nREAD ME\n\nDEP Assets/pack/hello.txt\nDEP Assets/pack/notes/extra.txt");
    assert_eq!(s.read("project/Assets/pack/art/dot.png"), "\u{89}PNG not really");
    assert!(!s.has("project/Assets/pack/notes/unused.txt"));
    assert!(!s.has("project/.sgpu/assets/staging"), "staging is cleaned up");

    // the lock
    let lock = Lock::load(&s.0.join("project")).unwrap();
    assert_eq!(lock.imports.len(), 4);
    let readme = lock.find("pack", "notes/readme.txt").unwrap();
    assert_eq!((readme.kind.as_str(), readme.location.as_str(), readme.requested), ("textfolder", "../pack", true));
    assert_eq!(readme.depends_on, ["hello.txt", "notes/extra.txt"]);
    assert_eq!(readme.raw[0].importer.as_deref(), Some("ref-assets/upper"));
    assert_eq!(readme.raw[0].sha256, agpu_assets::hash::file(&s.0.join("pack/notes/readme.txt")).unwrap());
    assert_eq!(readme.files[0].sha256, agpu_assets::hash::file(&s.0.join("project/Assets/pack/notes/readme.txt")).unwrap());
    assert_eq!(readme.license.as_ref().unwrap().id, "CC-BY-4.0");
    assert!(readme.revision.is_some());
    assert_eq!(lock.find("pack", "art/dot.png").unwrap().raw[0].importer.as_deref(), Some("copy"));

    // progress went to the topic
    let stages: Vec<String> = backend.published.lock().unwrap().iter().map(|p| p["stage"].as_str().unwrap().to_string()).collect();
    for stage in ["describe", "fetch", "import", "done"] {
        assert!(stages.iter().any(|s| s == stage), "no `{stage}` in {stages:?}");
    }

    // imported marks while browsing, provenance, importing again
    assert_eq!(registry.browse("pack", "", None, &[], None, None).unwrap().items[0].imported.as_deref(), Some("Assets/pack/hello.txt"));
    let origin = registry.where_from("Assets/pack/notes/readme.txt").unwrap();
    assert_eq!((origin[0].source.as_str(), origin[0].item.id.as_str(), origin[0].state.as_str()), ("pack", "notes/readme.txt", "ok"));
    assert_eq!(origin[0].license.as_ref().unwrap().attribution.as_deref(), Some("Text pack by the reference source"));
    assert_eq!(registry.where_from("Assets/pack/notes").unwrap().len(), 2);
    assert!(registry.where_from("agpu.json").unwrap().is_empty());
    let again = registry.import("pack", &ids(&["notes/readme.txt", "hello.txt"]), json!({}), false).unwrap();
    assert!(again.imported.is_empty() && again.skipped.len() == 2);
    assert!(Lock::load(&s.0.join("project")).unwrap().find("pack", "hello.txt").unwrap().requested, "asking for a dependency makes it requested");

    // ---- states
    assert!(registry.status(true).unwrap().iter().all(|st| st.state == "ok"));
    std::fs::remove_file(s.0.join("project/Assets/pack/hello.txt")).unwrap();
    s.write("project/Assets/pack/notes/extra.txt", "EDITED HERE\n");
    assert_eq!(state_of(&registry, "hello.txt", false), "missing");
    assert_eq!(state_of(&registry, "notes/extra.txt", false), "edited");
    assert_eq!(state_of(&registry, "notes/readme.txt", false), "ok");

    // ---- restore: the missing file comes back identical, the edited one is kept
    let fetches = backend.count("source-text.fetch");
    let restored = registry.restore(false).unwrap();
    assert_eq!(restored.restored.iter().map(|r| r.item.as_str()).collect::<Vec<_>>(), ["hello.txt"]);
    assert_eq!((restored.intact, restored.kept.len(), restored.failed.len(), restored.differs.len()), (2, 1, 0, 0), "{restored:?}");
    assert_eq!(backend.count("source-text.fetch"), fetches, "raw files still in the cache need no fetch");
    assert_eq!(s.read("project/Assets/pack/hello.txt"), "HELLO WORLD\n");
    assert_eq!(s.read("project/Assets/pack/notes/extra.txt"), "EDITED HERE\n");
    // raw files fetched by another version of the plugin count as not cached (a newer plugin may fetch more)
    *backend.plugin_version.lock().unwrap() = "0.2.0".into();
    std::fs::remove_file(s.0.join("project/Assets/pack/hello.txt")).unwrap();
    let refetched = registry.restore(false).unwrap();
    assert_eq!((refetched.restored.len(), refetched.failed.len()), (1, 0), "{refetched:?}");
    assert_eq!(backend.count("source-text.fetch"), fetches + 1, "another plugin version fetches again");
    let forced = registry.restore(true).unwrap();
    assert_eq!(forced.restored.len(), 1);
    assert_eq!(s.read("project/Assets/pack/notes/extra.txt"), "EXTRA\n");
    assert!(registry.status(false).unwrap().iter().all(|st| st.state == "ok"));

    // ---- a clean checkout: no imported files, no cache; restore makes all of them from the lock
    std::fs::remove_dir_all(s.0.join("project/Assets")).unwrap();
    std::fs::remove_dir_all(s.0.join("cache")).unwrap();
    registry.close_all();
    let lock_before = s.read("project/assets.lock");
    let all = registry.restore(false).unwrap();
    assert!(all.ok() && all.restored.len() == 4, "{all:?}");
    assert_eq!(s.read("project/assets.lock"), lock_before, "restore does not rewrite the lock");
    assert!(registry.status(true).unwrap().iter().all(|st| st.state == "ok"));
    assert_eq!(s.read("project/Assets/pack/notes/readme.txt").lines().last().unwrap(), "DEP Assets/pack/notes/extra.txt");

    // ---- the source changed
    s.write("pack/hello.txt", "hello again\n");
    registry.close_all();
    assert_eq!(state_of(&registry, "hello.txt", true), "source-changed");
    assert_eq!(state_of(&registry, "hello.txt", false), "ok", "unchecked sources say nothing");
    std::fs::remove_file(s.0.join("project/Assets/pack/hello.txt")).unwrap();
    std::fs::remove_dir_all(s.0.join("cache")).unwrap();
    registry.close_all();
    let changed = registry.restore(false).unwrap();
    assert_eq!(changed.failed[0].code, "source-changed", "{changed:?}");
    assert!(!s.has("project/Assets/pack/hello.txt"), "a changed source is not restored silently");
    let re = registry.reimport(Some("Assets/pack/hello.txt"), false).unwrap();
    assert!(re.ok() && re.imported.len() == 1, "{re:?}");
    assert_eq!(s.read("project/Assets/pack/hello.txt"), "HELLO AGAIN\n");
    registry.close_all();
    assert_eq!(state_of(&registry, "hello.txt", true), "ok");
    assert_eq!(state_of(&registry, "notes/readme.txt", true), "source-changed", "others of the source still carry the old revision");
    assert!(registry.reimport(Some("pack"), false).unwrap().ok());
    assert!(registry.status(true).unwrap().iter().all(|st| st.state == "ok"));

    // ---- an edited file stops a re-import unless forced
    s.write("project/Assets/pack/hello.txt", "mine\n");
    let refused = registry.reimport(Some("Assets/pack/hello.txt"), false).unwrap();
    assert_eq!(refused.failed[0].code, "edited");
    assert_eq!(s.read("project/Assets/pack/hello.txt"), "mine\n");
    assert!(registry.reimport(Some("Assets/pack/hello.txt"), true).unwrap().ok());
    assert_eq!(s.read("project/Assets/pack/hello.txt"), "HELLO AGAIN\n");

    // ---- the importer changed
    *backend.version.lock().unwrap() = "2".into();
    let st = registry.status(false).unwrap();
    assert_eq!(st.iter().find(|x| x.item == "hello.txt").unwrap().state, "importer-changed");
    assert_eq!(st.iter().find(|x| x.item == "art/dot.png").unwrap().state, "ok", "copied files have no plugin importer");
    assert!(registry.reimport(None, false).unwrap().ok());
    assert!(registry.status(false).unwrap().iter().all(|x| x.state == "ok"));

    // ---- the source is missing: unmounted, or its plugin is not running
    *backend.offline.lock().unwrap() = true;
    assert_eq!(state_of(&registry, "hello.txt", false), "source-missing");
    *backend.offline.lock().unwrap() = false;
    registry.remove_source("pack", false, false).unwrap();
    let status = registry.status(false).unwrap();
    assert!(status.iter().all(|x| x.state == "source-missing" && x.files_state == "ok"));
    std::fs::remove_file(s.0.join("project/Assets/pack/hello.txt")).unwrap();
    std::fs::remove_dir_all(s.0.join("cache")).unwrap();
    let lost = registry.restore(false).unwrap();
    assert_eq!(lost.failed[0].code, "source-missing");
    assert!(lost.failed[0].message.contains("textfolder") && lost.failed[0].message.contains("../pack"), "{}", lost.failed[0].message);
    // mounted again under the same id, it restores
    registry.add_source("textfolder", "../pack", Some("pack"), json!({}), None, true).unwrap();
    assert!(registry.restore(false).unwrap().ok());
    assert_eq!(s.read("project/Assets/pack/hello.txt"), "HELLO AGAIN\n");
}

#[test]
fn options_overrides_removal_and_conflicts() {
    let (s, _backend, registry) = setup("options");
    // options go to the importer, are recorded, and are used again by reimport and restore
    assert!(registry.import("pack", &ids(&["hello.txt"]), json!({ "suffix": "!" }), false).unwrap().ok());
    assert_eq!(s.read("project/Assets/pack/hello.txt"), "HELLO WORLD\n!");
    assert!(registry.reimport(None, false).unwrap().ok());
    assert_eq!(s.read("project/Assets/pack/hello.txt"), "HELLO WORLD\n!");
    std::fs::remove_file(s.0.join("project/Assets/pack/hello.txt")).unwrap();
    assert!(registry.restore(false).unwrap().ok());
    assert_eq!(s.read("project/Assets/pack/hello.txt"), "HELLO WORLD\n!");

    // the project gives txt to the built-in copy
    agpu_assets::project_file::set_importer(&s.0.join("project"), "txt", Some("copy")).unwrap();
    assert_eq!(registry.status(false).unwrap()[0].state, "ok", "an override does not change what was imported by name");
    assert!(registry.import("pack", &ids(&["notes/extra.txt"]), json!({}), false).unwrap().ok());
    assert_eq!(s.read("project/Assets/pack/notes/extra.txt"), "extra\n");
    agpu_assets::project_file::set_importer(&s.0.join("project"), "txt", Some("someone/else")).unwrap();
    let missing = registry.import("pack", &ids(&["notes/unused.txt"]), json!({}), false).unwrap();
    assert_eq!(missing.failed[0].code, "unavailable");
    agpu_assets::project_file::set_importer(&s.0.join("project"), "txt", None).unwrap();

    // a file in the way that no import made is not overwritten
    s.write("project/Assets/pack/notes/unused.txt", "my own file\n");
    let conflict = registry.import("pack", &ids(&["notes/unused.txt"]), json!({}), false).unwrap();
    assert_eq!(conflict.failed[0].code, "conflict");
    assert_eq!(s.read("project/Assets/pack/notes/unused.txt"), "my own file\n");
    std::fs::remove_file(s.0.join("project/Assets/pack/notes/unused.txt")).unwrap();

    // an unknown item fails alone
    let mixed = registry.import("pack", &ids(&["nope.txt", "notes/unused.txt"]), json!({}), false).unwrap();
    assert_eq!((mixed.failed.len(), mixed.imported.len()), (1, 1));
    assert_eq!(mixed.failed[0].code, "not-found");

    // removal: a dependency others need is refused; a folder goes whole; empty folders go too
    assert!(registry.import("pack", &ids(&["notes/readme.txt"]), json!({}), false).unwrap().ok());
    assert_eq!(registry.remove_import("Assets/pack/hello.txt", None, false).unwrap_err().code, "conflict");
    s.write("project/Assets/pack/notes/readme.txt", "edited");
    assert_eq!(registry.remove_import("pack", Some("notes/readme.txt"), false).unwrap_err().code, "edited");
    let removed = registry.remove_import("Assets/pack/notes", None, true).unwrap();
    assert_eq!(removed.len(), 3);
    assert!(!s.has("project/Assets/pack/notes"));
    assert_eq!(registry.remove_import("Assets/pack/hello.txt", None, false).unwrap(), ["Assets/pack/hello.txt"]);
    assert!(!s.has("project/Assets"), "nothing imported, no folder left");
    assert!(!s.has("project/assets.lock"), "an empty lock is no file");

    // unmounting with purge removes what came from the source
    assert!(registry.import("pack", &ids(&["hello.txt"]), json!({}), false).unwrap().ok());
    assert_eq!(registry.remove_source("pack", true, false).unwrap(), ["Assets/pack/hello.txt"]);
    assert!(registry.source_ids().is_empty() && !s.has("project/assets.lock"));
}

#[test]
fn sidecars_and_the_copy_importer() {
    let (s, _backend, registry) = setup("sidecar");
    s.write("pack/data.bin", "raw bytes");
    s.write("pack/.data.bin.note", "beside it");
    let report = registry.import("pack", &ids(&["data.bin"]), json!({}), false).unwrap();
    assert!(report.ok(), "{report:?}");
    assert_eq!(report.imported[0].files, ["Assets/pack/data.bin", "Assets/pack/.data.bin.note"]);
    assert_eq!(report.imported[0].main.as_deref(), Some("Assets/pack/data.bin"));
    assert!(report.imported[0].warnings[0].contains("does not read"), "{:?}", report.imported[0].warnings);
    let lock = Lock::load(&s.0.join("project")).unwrap();
    assert_eq!(lock.imports[0].raw.iter().map(|r| r.role.as_str()).collect::<Vec<_>>(), ["main", "sidecar"]);

    // one fetched file named for two items: `twin.txt` is an item of its own and the sidecar of `pair.bin`
    s.write("pack/pair.bin", "pair");
    s.write("pack/twin.dat", "twin\n");
    let both = registry.import("pack", &ids(&["twin.dat", "pair.bin"]), json!({}), false).unwrap();
    assert!(both.ok(), "{both:?}");
    assert_eq!(s.read("project/Assets/pack/twin.dat"), "twin\n");
    // the same bytes at the same place: the item that came first keeps owning the file
    let lock = Lock::load(&s.0.join("project")).unwrap();
    assert_eq!(lock.owner("Assets/pack/twin.dat").unwrap().item.id, "twin.dat");
    assert_eq!(lock.find("pack", "pair.bin").unwrap().files.len(), 1);
}

#[test]
fn pending_jobs_progress_and_cancel() {
    let (s, backend, registry) = setup("jobs");
    s.write("pack/slow.txt", "takes a while\n");
    let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
    let sink = seen.clone();
    registry.set_listener(move |p| sink.lock().unwrap().push(p.clone()));
    let report = registry.import("pack", &ids(&["slow.txt"]), json!({}), false).unwrap();
    assert!(report.ok(), "{report:?}");
    assert_eq!(s.read("project/Assets/pack/slow.txt"), "TAKES A WHILE\n");
    assert_eq!(backend.count("source-text.poll"), 3);
    assert!(seen.lock().unwrap().iter().any(|p| p["message"] == "fetching slowly" && p["total"] == 3), "the job's progress is passed on");

    // cancelling from another thread stops the job and tells the plugin
    registry.remove_import("Assets/pack/slow.txt", None, false).unwrap();
    let registry = Arc::new(registry);
    let canceller = registry.clone();
    let sink = seen.clone();
    registry.set_listener(move |p| {
        sink.lock().unwrap().push(p.clone());
        if p["message"] == "fetching slowly" {
            canceller.cancel();
        }
    });
    let cancelled = registry.import("pack", &ids(&["slow.txt"]), json!({}), false).unwrap();
    assert_eq!(cancelled.failed[0].code, "cancelled", "{cancelled:?}");
    assert_eq!(backend.count("source-text.cancel"), 1);
    assert!(!s.has("project/Assets/pack/slow.txt") && !s.has("project/assets.lock"));
    // and the next operation runs normally
    assert!(registry.import("pack", &ids(&["hello.txt"]), json!({}), false).unwrap().ok());
}

#[test]
fn export_set_ships_only_what_scenes_use() {
    let (s, _backend, registry) = setup("export");
    s.write("pack/models/duck.glb", "glTF pretend");
    s.write("pack/tex/wood.png", "png one");
    s.write("pack/tex/unused.png", "png two");
    s.write("pack/LICENSE.json", r#"{ "id": "store-eula", "redistributable": false, "attribution": "Models by Someone" }"#);
    registry.close_all(); // the licence is read when the source opens
    let report = registry.import("pack", &ids(&["models/duck.glb", "tex/wood.png", "tex/unused.png", "hello.txt"]), json!({}), false).unwrap();
    assert!(report.ok(), "{report:?}");
    s.write(
        "project/scene.json",
        r#"{ "schema": 1,
             "materials": [ { "name": "wood", "texture": "Assets/pack/tex/wood.png" } ],
             "meshes": [ { "name": "duck", "gltf": "Assets/pack/models/duck.glb" }, { "name": "floor", "primitive": "plane" } ],
             "entities": [ { "id": 1, "name": "Duck", "mesh": "duck", "material": "wood", "components": [ { "type": "Spinner" } ] },
                           { "id": 2, "name": "Floor", "mesh": "floor" } ] }"#,
    );
    s.write("project/Code/Spinner.gs", "public class Spinner : GpuComponent { }\n");
    s.write("project/Editor/python/tool/plugin.json", r#"{ "id": "tool" }"#);
    s.write("project/notes.md", "not part of the game\n");
    s.write("project/Data/levels.csv", "1,2,3\n");

    let set = agpu_assets::export::export_set(&s.0.join("project")).unwrap();
    let shipped: Vec<&str> = set.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(shipped, ["Assets/pack/models/duck.glb", "Assets/pack/tex/wood.png", "Code/Spinner.gs", "scene.json"], "{set:#?}");
    assert_eq!(set.files[0].from.as_deref(), Some("pack:models/duck.glb"));
    let left = |path: &str| set.left_out.iter().find(|f| f.path == path).unwrap_or_else(|| panic!("{path} is not in left_out")).why.clone();
    assert_eq!(left("Assets/pack/tex/unused.png"), "unused");
    assert_eq!(left("Assets/pack/hello.txt"), "unused", "imported and unused is left out whatever its type");
    assert_eq!(left("notes.md"), "not-game");
    assert_eq!(left("Data/levels.csv"), "not-game");
    assert_eq!(left("assets.lock"), "not-game");
    assert!(set.left_out.iter().any(|f| f.path.starts_with("Editor/")));

    // credits and the licence warning cover what ships, not what was imported
    assert_eq!(set.attribution.len(), 1);
    assert_eq!(set.attribution[0].items, ["duck", "wood"]);
    assert!(set.attribution_text().contains("Models by Someone"));
    assert_eq!(set.warnings.iter().filter(|w| w.contains("not redistributable")).count(), 2, "{:?}", set.warnings);

    // agpu.json can add what no scene names, and take things out
    let mut doc: serde_json::Value = serde_json::from_str(&s.read("project/agpu.json")).unwrap();
    doc["export"] = json!({ "include": ["Data/"], "exclude": ["*.glb"] });
    s.write("project/agpu.json", &serde_json::to_string_pretty(&doc).unwrap());
    let set = agpu_assets::export::export_set(&s.0.join("project")).unwrap();
    assert!(set.files.iter().any(|f| f.path == "Data/levels.csv" && f.why == "included"));
    assert!(set.left_out.iter().any(|f| f.path == "Assets/pack/models/duck.glb" && f.why == "excluded"));
    assert!(set.warnings.iter().any(|w| w.contains("duck.glb is referenced")));

    // what the runtime reads without a reference, and what shipped files name outside the index
    s.write("project/project.json", r#"{ "sgpu": { "components": { "dir": "Game" }, "scene": "scene.json" }, "renderpass": [ { "file": "image.glsl", "inputs": [ { "src": "data:table.bin" } ] } ] }"#);
    s.write("project/Game/Player.gs", "public class Player : GpuComponent { }\n");
    s.write("project/Game/ui/hud.css", ".hud { }\n");
    s.write("project/Game/extra.glsl", "void extra() {}\n");
    s.write("project/Game/component-ids.json", "{}\n");
    s.write("project/Game/readme.md", "notes\n");
    s.write("project/ProjectSettings/Input.config", "{}\n");
    s.write("project/image.glsl", "#include \"common/noise.glsl\"\n  #  include <sky.glsl>\nvoid main() {}\n");
    s.write("project/common/noise.glsl", "#include \"hash.glsl\"\n");
    s.write("project/common/hash.glsl", "// leaf\n");
    s.write("project/sky.glsl", "// sky\n");
    s.write("project/table.bin", "bytes");
    s.write("project/orphan.glsl", "// nobody includes this\n");
    let set = agpu_assets::export::export_set(&s.0.join("project")).unwrap();
    let why = |path: &str| set.files.iter().find(|f| f.path == path).unwrap_or_else(|| panic!("{path} does not ship: {:#?}", set.files)).why.clone();
    for code in ["Game/Player.gs", "Game/ui/hud.css", "Game/extra.glsl"] {
        assert!(["runtime: code", "root", "referenced"].contains(&why(code).as_str()), "{code}: {}", why(code));
    }
    assert_eq!(why("Game/ui/hud.css"), "runtime: code");
    assert_eq!(why("Game/component-ids.json"), "runtime: component ids");
    assert_eq!(why("ProjectSettings/Input.config"), "runtime: input bindings");
    assert!(set.files.iter().any(|f| f.path == "common/noise.glsl") && set.files.iter().any(|f| f.path == "sky.glsl"));
    assert_eq!(why("common/hash.glsl"), "named by common/noise.glsl", "includes are followed from the including file's folder, transitively");
    assert!(set.files.iter().any(|f| f.path == "table.bin"), "a data: channel names a file");
    assert!(set.left_out.iter().any(|f| f.path == "orphan.glsl") && set.left_out.iter().any(|f| f.path == "Game/readme.md"));
    assert!(set.left_out.iter().any(|f| f.path == "Assets/pack/models/duck.glb" && f.why == "excluded"), "excluded files stay out");
    assert_eq!(set.bytes, set.files.iter().map(|f| f.size).sum::<u64>());

    // a missing imported file is said before the export, not found out in the game
    std::fs::remove_file(s.0.join("project/Assets/pack/tex/wood.png")).unwrap();
    let set = agpu_assets::export::export_set(&s.0.join("project")).unwrap();
    assert!(set.warnings.iter().any(|w| w.contains("wood.png") && w.contains("asset restore")), "{:?}", set.warnings);
}

#[test]
fn the_ui_handle_and_command_lines() {
    use agpu_assets::{SourceEvent, Sources};
    let s = world("ui");
    let sources = Sources::start(Config::new(s.0.join("project")).with_cache(s.0.join("cache")), Arc::new(RefBackend::new()));
    let wait = |want: u64| -> SourceEvent {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        loop {
            for event in sources.poll() {
                let request = match &event {
                    SourceEvent::Sources { request, .. } | SourceEvent::Listing { request, .. } | SourceEvent::Thumbnail { request, .. } | SourceEvent::Imported { request, .. } | SourceEvent::Restored { request, .. } | SourceEvent::Status { request, .. } | SourceEvent::Command { request, .. } | SourceEvent::Failed { request, .. } => *request,
                    SourceEvent::Progress(_) => 0,
                };
                if request == want {
                    return event;
                }
            }
            assert!(std::time::Instant::now() < deadline, "request {want} never answered");
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    };
    // command lines: the same words the palette and agents use
    let SourceEvent::Command { result, .. } = wait(sources.command(r#"source.add textfolder "../pack" city"#)) else { panic!() };
    assert_eq!(result.unwrap()["id"], "city");
    assert!(sources.handles("asset.import city hello.txt"));
    assert!(!sources.handles("asset.import /some/file.png"), "file paths belong to the asset browser's asset.import");
    assert!(sources.handles("asset.restore") && !sources.handles("entity.create box"));
    let SourceEvent::Sources { sources: mounted, .. } = wait(sources.refresh()) else { panic!() };
    assert_eq!((mounted[0].id.as_str(), mounted[0].state.as_str()), ("city", "ok"));

    let SourceEvent::Listing { listing, path, .. } = wait(sources.browse("city", "notes", None, None)) else { panic!() };
    assert_eq!((path.as_str(), listing.items.len()), ("notes", 3));
    let SourceEvent::Thumbnail { path, .. } = wait(sources.thumbnail("city", "art/dot.png", 96)) else { panic!() };
    assert!(path.unwrap().is_file());
    let SourceEvent::Imported { report, .. } = wait(sources.import("city", ids(&["notes/readme.txt"]))) else { panic!() };
    assert_eq!(report.imported.last().unwrap().main.as_deref(), Some("Assets/city/notes/readme.txt"));
    let SourceEvent::Listing { listing, .. } = wait(sources.browse("city", "notes", None, None)) else { panic!() };
    assert_eq!(listing.items.iter().filter(|i| i.imported.is_some()).count(), 2, "imported marks");
    let SourceEvent::Failed { error, .. } = wait(sources.browse("nope", "", None, None)) else { panic!() };
    assert_eq!(error.code, "not-found");

    std::fs::remove_file(s.0.join("project/Assets/city/hello.txt")).unwrap();
    let SourceEvent::Status { status, .. } = wait(sources.status(false)) else { panic!() };
    assert_eq!(status.iter().find(|x| x.item == "hello.txt").unwrap().state, "missing");
    let SourceEvent::Command { result, .. } = wait(sources.command("asset.restore")) else { panic!() };
    assert_eq!(result.unwrap()["restored"][0]["item"], "hello.txt");
    let SourceEvent::Command { result, .. } = wait(sources.command("asset.where Assets/city/hello.txt")) else { panic!() };
    assert_eq!(result.unwrap()["files"][0]["license"]["id"], "CC-BY-4.0");
    let SourceEvent::Command { result, .. } = wait(sources.command("export.set")) else { panic!() };
    assert!(result.unwrap()["leftOut"].as_array().unwrap().iter().any(|f| f["path"] == "Assets/city/hello.txt" && f["why"] == "unused"));
    let SourceEvent::Command { result, .. } = wait(sources.command("asset.import city")) else { panic!() };
    assert_eq!(result.unwrap_err().code, "bad-params");
}
