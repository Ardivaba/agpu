# agpu-editor-sdk (Rust)

Write an A&GPU editor plugin as an ordinary Rust program. `main` builds a `Plugin` and calls `run()`, which speaks
bus protocol v0 (`../../CONTRACT.md`) with the editor on stdin / stdout. One process per plugin (hosts.json mode
`per-plugin`). Owner: **compiled** (SDK 0.2: **sdk2**). Version 0.2.0.

```rust
use agpu_editor_sdk::{json, ui, Api, Plugin};
use serde::{Deserialize, Serialize};

#[derive(Default, Serialize, Deserialize)]
struct Hello { count: u64 }

fn main() {
    Plugin::new(Hello::default())
        .view("main", |cx| ui::column([
            ui::text(format!("count: {}", cx.state().count)),
            ui::button("inc", "+1"),
        ]))
        .on_click("inc", |cx, _| cx.state().count += 1)
        .command("hello.reset", |cx| { cx.state().count = 0; cx.invalidate("main"); })
        .service("echo", "shout", |_cx, p: serde_json::Value| Ok(json!({ "text": p["text"] })))
        .subscribe("scene.changed", |cx, _| cx.invalidate("main"))
        .run()
}
```

The full demo is `../../hosts/rust/demo/hello-rust`.

## Surface (CONTRACT.md, "SDK 0.2", in Rust's casing)

SDK 0.2.0: bus protocol v0 and its v0.1 additions; `host.init` reports the version.

| | |
|---|---|
| define | `Plugin::new(state)`, `.view(id, render)`, `.on(id, f)` / `.on_click` / `.on_change` / `.on_select` / `.on_submit` / `.on_toggle`, `.on_prefix(prefix, f)` (ids made at run time: `c0.Speed`, split with `ui::indexed(&event.id, "c")`), `.on_event(f)` (fallback), `.command(id, f)`, `.service(name, method, f)`, `.subscribe(topic, f)`, `.init(f)`, `.save_state(f)` / `.restore_state(f)` (overrides), `.source(x)`, `.importer(x)`, `.quick(duration)`, `.declarations()`, `.run()` |
| where it lives (on `cx`) | `plugin_id()`, `library()` (a library's plugin has the id `<library>/<plugin.json id>`; `None` for the project's own), `local_id()`, `project()`, `project_path(relative)`, `cache_dir()` (`<project>/.sgpu/plugins/<plugin id>/`, made on first use), `plugin_dir()`, `manifest()` |
| UI | `ui::column row scroll text button toggle field number slider dropdown list separator`, id first then the main prop; modifiers `.gap .label .title .dim .mono .style .min .max .step .selected .child .children .prop`; `ui::node(t)` for anything newer |
| v0.1 UI | `ui::section(id, title, children).open(bool).header([nodes])`, `ui::badge(text).color(c)`, `ui::vector(id, [x, y, z]).labels(..).step(..).mixed_each(..)`, `ui::color(id, [r, g, b])`, `ui::picker(id, text, options).search(bool).placeholder(..).wide()` with `ui::option(value).text(..).detail(..).badge(..).color(..)`, `ui::value(label, text).live() / .warn() / .dim() / .badge(..)`, `ui::spacer()`; on the v0 nodes `.slider() .integer() .mixed(bool)`, `.width(points)` (a slider in a row, v0.2), `.placeholder(..)`, `.ghost() .danger()`, `ui::list(id, [ui::item(text).detail(..).badge(..).color(..).badges([..])]).selected_many([..]).multi()` |
| scene (`Api`, on `cx` and on `cx.editor()`) | `scene().entities / get / set / rename / set_position / set_field / set_field_of` (v0 + ordinal); v0.1: `components(entity)` (`ComponentInfo`), `component_types()` (`ComponentType`, `Field`), `add_component(entity, type)` / `add_component_with(entity, type, values, index)` (the new index), `remove_component(entity, component)`, `set_component(entity, component, field, value)`, `set_component_values(entity, component, values)`, `move_component(entity, index, to)`, `create_entity(NewEntity::new().name(..).mesh(..).position(..).component(type, values))` (the new id), `delete_entity` / `delete_entities`, `duplicate_entity`, `save()` (`SaveResult`), `is_dirty()` (`DirtyState`). A component is a `usize` (the index), a `&str` (the type), `Component::at(i)` or `Component::of(type, ordinal)`; every typed answer keeps `raw` |
| editor | `log().info/warn/error`, `selection().get/set`, `assets().list(AssetQuery::new().of_type(..).folder(..).query(..).limit(..))` (`AssetList`) / `get(path)` (`AssetEntry`; needs `assets.read`), `call(service, method, params)`, `call_job(service, method, params, job)` (a call that may answer `{pending, job}`: polled to its result, progress passed on to `job`, cancel forwarded), `publish(topic, data)`, `subscribe(topic)`, `invalidate(view)`, `commands().run(id)` / `run_with(id, args)` (joined with spaces), raw `request(method, params)` / `send(method, params)` |
| topics | `SCENE_CHANGED SELECTION_CHANGED SCENE_SAVED ASSETS_CHANGED ASSETS_PROGRESS`, payloads `SceneChanged SelectionChanged SceneSaved AssetsChanged AssetsProgress` (serde) |
| assets | `assets::Source`, `assets::Importer` (traits with defaults), `Session`, `Job`, `Jobs`, `ImportJob`, `Dep`, `item`, `license`, `CC0`, `type_of`, `format_of`, `browse`, `page`, `missing`: see below |
| errors | `BusError { code, message }` (`cancelled` too); a handler returns `()` or `Result<()>`; `?` on any `std::error::Error` gives `plugin-error`, on an `io::Error` of kind NotFound `not-found` |
| tests | `agpu_editor_sdk::testing`: `plugin.harness()` plays the editor in memory (`answer`, `render`, `event`, `call`, `notify`, `sent`, `with`) |

Difference from the script SDKs: handlers are registered on the plugin by widget id, not inline on nodes (a tree is
plain data here); `on_prefix` covers rows made at run time, and a section's header needs nothing special.

## The v0.1 scene methods and nodes: a components panel

```rust
// A components panel: the selected entity's components, with the v0.1 scene methods and nodes.
use agpu_editor_sdk::{ui, Api, BusError, Cx, EntityId, Node, Plugin, SCENE_CHANGED, SCENE_SAVED, SELECTION_CHANGED};

#[derive(Default, serde::Serialize, serde::Deserialize)]
pub struct Panel {
    #[serde(skip)]
    entity: Option<EntityId>, // the entity on screen
}

pub fn panel() -> Plugin<Panel> {
    Plugin::new(Panel::default())
        .view("components", |cx| {
            let mut rows = Vec::new();
            if let Err(error) = draw(cx, &mut rows) {
                rows.push(ui::value("Scene", error.message).warn());
            }
            ui::column(rows).gap(6)
        })
        .on_click("save", |cx, _| cx.scene().save().map(drop))
        .on_change("add", |cx, event| match cx.state().entity.clone() {
            Some(entity) => cx.scene().add_component(&entity, event.text()).map(drop),
            None => Ok(()),
        })
        // ids made at run time: c<index>.<field>, c<index>.enabled, c<index>.remove
        .on_prefix("c", |cx, event| {
            let (Some((index, field)), Some(entity)) = (ui::indexed(&event.id, "c"), cx.state().entity.clone()) else {
                return Ok(());
            };
            match (field, event.kind.as_str()) {
                ("remove", "click") => cx.scene().remove_component(&entity, index),
                (field, "change") if !field.is_empty() => cx.scene().set_component(&entity, index, field, event.value.clone()),
                _ => Ok(()),
            }
        })
        .subscribe(SCENE_CHANGED, |cx, _| cx.invalidate("components"))
        .subscribe(SELECTION_CHANGED, |cx, _| cx.invalidate("components"))
        .subscribe(SCENE_SAVED, |cx, _| cx.invalidate("components"))
}

fn draw(cx: &mut Cx<Panel>, rows: &mut Vec<Node>) -> Result<(), BusError> {
    let dirty = cx.scene().is_dirty()?;
    rows.push(ui::row([
        ui::text("Components").title(),
        ui::spacer(),
        if dirty.dirty { ui::badge(format!("{} unsaved", dirty.unsaved_edits)).color("yellow") } else { ui::badge("saved").color("green") },
        ui::button("save", "Save").ghost(),
    ]));
    cx.state().entity = cx.selection().get()?.first().cloned();
    let Some(entity) = cx.state().entity.clone() else {
        rows.push(ui::value("Entity", "none selected").dim());
        return Ok(());
    };
    for c in cx.scene().components(&entity)? {
        let i = c.index;
        let mut fields: Vec<Node> = c.values.iter()
            .map(|(field, value)| match value.as_f64() {
                Some(number) => ui::number(&format!("c{i}.{field}"), number).label(field.as_str()),
                None => ui::value(field.as_str(), value.to_string()),
            })
            .collect();
        fields.push(ui::button(&format!("c{i}.remove"), "Remove").danger());
        let color = match c.runs.as_str() { "GPU" => "green", "CPU" => "blue", "Mixed" => "purple", _ => "gray" };
        rows.push(ui::section(&format!("c{i}"), c.title.clone(), fields)
            .header([ui::badge(c.runs.clone()).color(color), ui::toggle(&format!("c{i}.enabled"), "", c.enabled)]));
    }
    let types = cx.scene().component_types()?;
    rows.push(ui::picker("add", "Add component",
        types.into_iter().map(|t| ui::option(t.type_name).text(t.title).detail(t.category).badge(t.runs))));
    Ok(())
}

fn main() {
    panel().run()
}
```

plugin.json needs `"capabilities": ["scene.read", "scene.write"]` and the view. `hosts/rust/demo/hello-rust` has this
view beside its `main` one (a toggle, number, vector / colour or field per value).

## Write an asset source in 20 lines

A source is something to browse and import from: a folder, an archive, a website (CONTRACT.md, "Asset sources and
importers (v0.1)"). Implement `assets::Source`, say what the items are and how to get one:

```rust
// An asset source in 20 lines: a folder of .txt notes.
use agpu_editor_sdk::assets::{self, Fetched, Item, Job, Session, Source};
use agpu_editor_sdk::{BusError, Plugin, Result};
use std::path::Path;

struct Notes;

impl Source for Notes {
    fn kind(&self) -> &str { "notes" }                          // unique among running plugins
    fn title(&self) -> String { "Folder of notes".into() }      // locations(): "folder" unless you say "file:.zip" or "url"
    fn open(&self, session: &mut Session) -> Result<()> {       // optional: check the location, say what it is
        if !session.path().is_dir() { return Err(BusError::unavailable(format!("{} is not a folder", session.location))); }
        session.license = Some(assets::CC0.clone());            // or assets::license("CC-BY-4.0").attribution("...")
        Ok(())
    }
    fn items(&self, session: &mut Session) -> Result<Vec<Item>> {   // every item; the id must be stable everywhere
        let mut items = Vec::new();
        for entry in std::fs::read_dir(session.path())? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".txt") { items.push(assets::item(name).size(entry.metadata()?.len()).thumbnail(false)); }
        }
        Ok(items)
    }
    fn fetch_item(&self, session: &mut Session, item: &Item, into: &Path, job: &Job) -> Result<Fetched> {   // write it under `into`
        let target = job.wrote(into.join(&item.id));
        std::fs::copy(session.path().join(&item.id), &target)?;
        Ok(target.into())
    }
}

pub fn plugin() -> Plugin<()> {
    Plugin::new(()).source(Notes)
}

fn main() {
    plugin().run()
}
```

That is the whole source. The SDK answers the contract's eight methods from it:

- **handles**: `open` makes one per call; a method called with one the plugin does not know answers `not-found`
  (after a hot reload or a restart the registry opens again by itself);
- **`list`**: folders (with counts) come from the items' `path`s (`assets::item("models/crate.glb")` is listed in
  `models`), a query matches every word in the name at any depth, `types` filters, paging is by `cursor` / `limit`
  (200 by default) in a stable order;
- **`describe`**, **`thumbnail`**, **`close`**: defaults (the item as listed, no picture, nothing); implement
  `describe` to add `metadata` / `files` (`item.with(key, value)`) or a complete `depends_on`, `thumbnail` to write a
  PNG or JPEG under `into` and return its path;
- **`fetch`**: unknown ids fail before anything is written; paths are checked to be under `into` and answered
  relative to it with `format` and `role` (`fetch_item` may return several paths: the first is the main file, the
  others sidecars);
- **errors**: a `BusError` goes out as it is; an `io::Error` of kind NotFound is `unavailable` in `open`,
  `not-found` elsewhere; a missing member of the params is `bad-params`;
- **long work**: every hook runs as a job on a thread of its own. One that takes more than 1.5 s
  (`Plugin::quick`) answers `{pending: true, job}` and is polled; `job.progress(done, total, message)` reports,
  `job.check()?` returns `cancelled` once the job was cancelled, files named with `job.wrote(path)` are removed on a
  cancel. In `open`, the job is `session.job()`.

A source with an index of its own overrides `list(session, path, query, types)` (return `(items, folders)` unpaged,
the SDK pages; `assets::browse` is the default) and `item(session, id)`; one that must see a whole batch at once
overrides `fetch(session, items, into, job)`. Keep per-mount files in `session.cache`
(`session.cache_file("index.json")?`): that folder survives sessions; anything else for one mount goes on the session
(`session.set(value)`, `session.get::<T>()`).

plugin.json must list what the code offers; the plugin prints the exact entries that are missing when it loads, and
the built binary started with `--declarations` prints them all:

```json
{ "provides":     [{ "service": "source-notes", "methods": ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"] }],
  "assetSources": [{ "kind": "notes", "title": "Folder of notes", "service": "source-notes", "locations": ["folder"],
                     "conformance": { "location": "fixture" } }] }
```

Check it: `agpu-assets conformance <plugin folder>` (the `conformance` member names a small fixture shipped with the
plugin; implement `conformance()` to have it in the declarations too). A working one with a crate from crates.io:
`examples/sources-in-seven/Editor/rust/tar-source` (tar archives, read with `tar`).

## Write an importer

An importer turns one foreign format into files the engine reads:

```rust
// An importer: upper-cases text files.
use agpu_editor_sdk::assets::{ImportJob, Importer, Probe};
use agpu_editor_sdk::{Plugin, Result};
use std::path::Path;

struct Upper;

impl Importer for Upper {
    fn id(&self) -> &str { "upper" }                             // its full name is "<plugin id>/upper"
    fn title(&self) -> String { "Upper-case text".into() }
    fn formats(&self) -> Vec<String> { vec!["txt".into()] }     // file extensions, or "<family>.<ext>"
    fn produces(&self) -> String { "text".into() }               // the main asset type
    fn version(&self) -> String { "1".into() }                   // change it and old imports are offered again

    fn probe(&self, file: &Path, _format: &str) -> Result<Probe> {   // optional and cheap: is this a file for me?
        Ok((!std::fs::read(file)?.iter().take(512).any(|byte| *byte == 0)).into())
    }

    fn import_file(&self, job: &mut ImportJob) -> Result<()> {
        let text = std::fs::read_to_string(&job.file)?;
        job.write_as(".txt", text.to_uppercase(), "text", true)?;   // <into>/<item name>.txt, named in the answer
        if text.is_empty() {
            job.warn("the file is empty");
        }
        Ok(())
    }
}

pub fn plugin() -> Plugin<()> {
    Plugin::new(()).importer(Upper)
}

fn main() {
    plugin().run()
}
```

`job` (an `ImportJob`) carries the call: `job.file`, `job.format`, `job.into`, `job.target` (the project folder
`into` stands for), `job.options` / `job.option(name)`, `job.item`, `job.name`, `job.source`, `job.siblings` /
`job.sibling(format, role)` (the item's sidecar files), `job.deps` / `job.dep(id, name, type)` (`dep_by_id`,
`dep_named`, `dep_of_type`; what its dependencies became: `dep.asset(Some("texture"))` is the imported file's
project path, `dep.raw("main")` the fetched raw file). It builds the answer: `job.write(name, data)`,
`write_main(name, data)`, `write_as(name, data, type, main)`; `job.path(name)` / `path_as(name, type, main)` for a
converter that writes the file itself (removed if the job is cancelled); `job.asset(path, type, main)` to name a file
written some other way; `job.warn(text)`; `job.target_path("wood.png")` for a produced file that names another one. A
name that starts with a dot is an extension: `".png"` is `<item name>.png`. A `probe` error is a "no" with its text
as the reason; a missing raw file answers `not-found` before your code runs.

```json
{ "provides":  [{ "service": "import-upper", "methods": ["probe", "import", "poll", "cancel"] }],
  "importers": [{ "id": "upper", "title": "Upper-case text", "service": "import-upper", "version": "1",
                  "formats": ["txt"], "produces": "text", "priority": 0,
                  "conformance": { "files": { "txt": "fixture/hello.txt" } } }] }
```

## How it works

- **Blocking, with threads; no async runtime** (decided: nothing to compile or link, and an editor panel's traffic
  is small). The main thread reads; `host.ping` and `host.shutdown` are answered on it. Every other message runs a
  handler on its own thread, **one handler at a time, in the order the messages arrived** (events sent back to back
  are applied in order); a handler gives its turn up only while it waits for the editor.
- **Calling the editor from a handler** blocks that thread until the answer arrives; the reader keeps serving, so a
  handler can call a service whose provider calls back into this plugin (tested).
- **State** is one value behind a lock. `cx.state()` takes the lock; a request to the editor through `cx` releases
  it until the handler next touches the state (the borrow checker guarantees no reference into the state is alive
  across the call). So a call to the editor is an `.await` point: the state may have changed when it returns.
- **Hot reload**: `plugin.saveState` = the state through serde (JSON); `plugin.restoreState` reads it back. When
  the new code's type no longer reads the saved value (field added, removed, retyped), every saved field that still
  fits is kept, the rest keep the new code's values, and a warning names them. `#[serde(skip)]` = not kept.
- **Panics** in a handler are caught: the editor gets `plugin-error` with the panic's text, the process serves on.
- **stdout** is taken away at start (the protocol moves to private descriptors, fd 1 is pointed at stderr), so
  `println!` in the plugin or a dependency shows up in the editor's console and cannot corrupt the protocol.
- **Shutdown**: `host.shutdown` is answered and the process exits 0 at once (1-2 ms measured); a closed stdin exits 0.
- Framing is two functions in `src/conn.rs` (`write_message`, `read_message`).

## A plugin's files

```
Editor/rust/
  .cargo/config.toml        where the SDK is, until it is on crates.io (below)
  target/                   shared by all Rust plugins of the project (the SDK and serde compile once)
  <plugin>/plugin.json      "entry": "src/main.rs"
  <plugin>/Cargo.toml       package name = the plugin's id (it names the binary); agpu-editor-sdk = "0.2"; [workspace]
  <plugin>/Cargo.lock       pins the crates
  <plugin>/src/main.rs
```

`Editor/rust/.cargo/config.toml` (the path is absolute, or relative to the folder that holds `.cargo`):

```toml
[patch.crates-io]
agpu-editor-sdk = { path = "/abs/path/to/editor-rs/sdk/rust" }
```

For `examples/editor-demo/Editor/rust/` that path is `../../../../editor-rs/sdk/rust`. The plugin's `Cargo.toml`
then reads as it will once the SDK is published, with no machine paths. `hosts/rust/demo/.cargo/config.toml` is this
file for the demo.

hosts.json: build `cargo build -j 4 --target-dir {plugin}/../target` in the plugin folder, run
`{plugin}/../target/debug/{id}`. cargo replaces the binary file, so the old process keeps running through a rebuild.

## Build, test

```bash
L="lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock"
(cd sdk/rust && $L cargo test -j 4)                    # unit, doc and tests/sdk.rs (builders, wire shapes, sources, importers, the README)
$L python3 hosts/rust/test/drive.py rust --runs 10     # 39 protocol checks against hello-rust + reload timing
$L target/debug/agpu-bus conformance hosts/rust/demo/hello-rust
```

The driver works on a copy under `target/compiled-test/rust/`, laid out like a project's `Editor/rust/`.
Every ```rust block of this file is one of `examples/*.rs` (compiled by `cargo test`); `tests/sdk.rs` checks that
and loads the components panel, the source and the importer through the harness, so the examples cannot rot.

## Numbers (M1 Pro, cargo 1.99, `-j 4`, dev profile)

- Cold build of hello-rust with every dependency: 7.4 s (serde_derive's proc-macro stack is most of it; the SDK
  itself needs no proc macros). Binary 1.65 MB.
- One-line edit to live, state kept: median 524 ms over 10 edits (444-546) = build 293 ms + swap 210 ms.
  - build: rustc 205 ms (link 70, incremental session set-up 50, codegen 40, front end the rest), cargo 40-60 ms.
    `debug = false` does not help; `line-tables-only` is kept so panics have line numbers.
  - swap: about 135 ms of it is macOS checking the new binary's code signature on its first start (the same file
    starts in 4 ms the second time; a fresh dylib pays the same on `dlopen`). The protocol part (saveState, init,
    restoreState, render) is a few ms. This is what dominates and it is outside the SDK.
- `host.ping` answered in 0.1 ms while a handler waits; shutdown 1-2 ms.

## Missing

- Windows: the stdout hand-over is Unix-only (falls back to plain stdin/stdout); never built there.
- No cancellation of a running handler; requests to the editor time out after 30 s.
- Inline handlers on nodes, `bind:`, patches instead of whole trees: not in protocol v0.
