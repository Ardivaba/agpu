//! The same pipeline over the real bus: the reference plugin (`tests/refplugin`, Python on the hub's reference
//! host) driven by the registry, and by the conformance run that plugin authors use.
mod common;

use agpu_assets::conformance;
use agpu_assets::hub::start_hub;
use agpu_assets::{Config, Registry};
use common::Scratch;
use serde_json::json;
use std::path::{Path, PathBuf};

fn plugin_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/refplugin/Editor/ref/ref-assets")
}

fn python() -> bool {
    agpu_bus::manifest::which("python3").is_some()
}

#[test]
fn the_reference_plugin_on_the_bus() {
    if !python() {
        eprintln!("skipped: python3 is not installed");
        return;
    }
    let s = Scratch::new("bus");
    std::fs::create_dir_all(s.0.join("project")).unwrap();
    let plugin = agpu_bus::Plugin::load(&plugin_dir(), "ref").unwrap();
    let hub = start_hub(&s.0.join("project"), None, Some(vec![plugin]), false).unwrap();
    let registry = Registry::new(Config::new(s.0.join("project")).with_cache(s.0.join("cache")), hub.clone());
    assert_eq!(registry.offers().kinds[0].kind, "textfolder");
    let pack = plugin_dir().join("fixture/pack");
    registry.add_source("textfolder", &pack.to_string_lossy(), Some("pack"), json!({}), None, true).unwrap();
    assert_eq!(registry.browse("pack", "", None, &[], None, None).unwrap().items[0].id, "hello.txt");

    // import with dependencies and a pending fetch (slow.txt), over JSON lines to a Python process
    let report = registry.import("pack", &["notes/readme.txt".to_string(), "notes/slow.txt".to_string()], json!({}), false).unwrap();
    assert!(report.ok(), "{report:?}");
    assert_eq!(report.imported.len(), 4);
    assert_eq!(s.read("project/Assets/pack/hello.txt"), "HELLO WORLD\n");
    assert!(s.read("project/Assets/pack/notes/readme.txt").ends_with("DEP Assets/pack/notes/extra.txt"));
    assert_eq!(s.read("project/Assets/pack/notes/slow.txt"), "TAKES A WHILE\n");

    // a clean checkout restores from the lock
    std::fs::remove_dir_all(s.0.join("project/Assets")).unwrap();
    std::fs::remove_dir_all(s.0.join("cache")).unwrap();
    registry.close_all();
    let restored = registry.restore(false).unwrap();
    assert!(restored.ok() && restored.restored.len() == 4, "{restored:?}");
    assert!(registry.status(true).unwrap().iter().all(|st| st.state == "ok"));
    assert_eq!(registry.where_from("Assets/pack/hello.txt").unwrap()[0].license.as_ref().unwrap().id, "CC0-1.0");

    drop(registry);
    assert!(hub.shutdown().iter().all(|r| r.exit_code == Some(0)));
}

#[test]
fn the_reference_plugin_passes_conformance() {
    if !python() {
        eprintln!("skipped: python3 is not installed");
        return;
    }
    let report = conformance::run(&conformance::Options { plugin_dir: plugin_dir(), eco: Some("ref".into()), ..Default::default() }).unwrap();
    assert!(report.passed(), "{}\n{}", report.render(), report.log.join("\n"));
    assert!(!report.checks.iter().any(|c| c.state == "skip" || c.state == "warn"), "{}", report.render());
    assert!(report.checks.len() >= 25, "{}", report.render());
}
