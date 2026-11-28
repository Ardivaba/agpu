# agpu-editor-sdk (Rust)

Write an A&GPU editor plugin as an ordinary Rust program. `main` builds a `Plugin` and calls `run()`, which speaks
bus protocol v0 (`../../CONTRACT.md`) with the editor on stdin / stdout. One process per plugin (hosts.json mode
`per-plugin`). Owner: **compiled**.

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

## Surface (the names agreed in CONTRACT.md Status, in Rust's casing)

| | |
|---|---|
| define | `Plugin::new(state)`, `.view(id, render)`, `.on(id, f)` / `.on_click` / `.on_change` / `.on_select` / `.on_submit`, `.on_event(f)` (fallback), `.command(id, f)`, `.service(name, method, f)`, `.subscribe(topic, f)`, `.init(f)`, `.save_state(f)` / `.restore_state(f)` (overrides), `.run()` |
| UI | `ui::column row scroll text button toggle field number slider dropdown list separator`, id first then the main prop; modifiers `.gap .label .title .dim .mono .style .min .max .step .selected .child .children .prop`; `ui::node(t)` for anything newer |
| editor (`Api`, on `cx` and on `cx.editor()`) | `log().info/warn/error`, `scene().entities/get/set/rename/set_position/set_field`, `selection().get/set`, `call(service, method, params)`, `publish(topic, data)`, `subscribe(topic)`, `invalidate(view)`, `commands().run(id)`, raw `request(method, params)` / `send(method, params)` |
| errors | `BusError { code, message }`; a handler returns `()` or `Result<()>`; `?` on any `std::error::Error` gives `plugin-error` |

Difference from the script SDKs: handlers are registered on the plugin by widget id, not inline on nodes (a tree is
plain data here).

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
  <plugin>/Cargo.toml       package name = the plugin's id (it names the binary); agpu-editor-sdk = "0.1"; [workspace]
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
(cd sdk/rust && $L cargo test -j 4)                    # unit + doc tests
$L python3 hosts/rust/test/drive.py rust --runs 10     # 39 protocol checks against hello-rust + reload timing
$L target/debug/agpu-bus conformance hosts/rust/demo/hello-rust
```

The driver works on a copy under `target/compiled-test/rust/`, laid out like a project's `Editor/rust/`.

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
