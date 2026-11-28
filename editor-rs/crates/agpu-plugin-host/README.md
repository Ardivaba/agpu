# agpu-plugin-host: the WebAssembly plugin host (optional, kept building, not extended)

The spike of `docs/editor-plan.md`: plugins as WebAssembly components (`wit/agpu-editor.wit`, world `tool`) run in
Wasmtime with fuel, a memory limit and capabilities from `agpu.toml`. Owner: **compiled**. The editor no longer
depends on this crate; the main line is the bus (`crates/agpu-bus`) with one process per host.

What is here: `src/lib.rs` (Host, Plugin, Builder, Watcher, DevLoop, the manifest), `src/native.rs` + the
`agpu-plugin-runner` crate (the spike's native transport: a cdylib loaded by a runner process over a private binary
pipe protocol), `src/bus.rs` (the spike's JSON hub on a Unix socket). The last two are not bus protocol v0 and are
superseded by `sdk/rust` (a plugin is its own binary speaking v0); they stay only because `plugin_test` and
`bus_test` exercise them.

```bash
L="lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock"
$L cargo run -j 4 -p agpu-plugin-host --bin plugin_test -- --runs 3                      # WebAssembly: passes
$L cargo run -j 4 -p agpu-plugin-host --bin plugin_test -- --runs 3 --transport native   # runner + dylib: passes
```

Last run (28 Nov): both pass; WebAssembly edit-to-live median 208 ms (cargo 189, component compile 18, swap 0.3).
Plugins build with the rustup `stable` toolchain (it has `wasm32-wasip2`), see `../../PROGRESS.md` "Toolchain".

## Offering it as an eighth, sandboxed host on the bus (not built)

A program `agpu-wasm-host` (hosts.json: `"wasm": { "command": ["{hosts}/../target/debug/agpu-wasm-host"], "mode":
"shared" }`) that speaks protocol v0 on stdio towards the editor and the WIT world towards each component:

1. **The v0 side**: reuse `sdk/rust/src/conn.rs` (framing, pending calls, the reader that answers `host.ping`); a
   shared host, so `plugin.reload` = this crate's `Plugin::reload` (already save-state / swap / restore-state, 0.3 ms)
   and a failed compile keeps the old instance. About 300 lines.
2. **Grow the WIT world to the v0 surface.** Today it has column / row / label / button, `on-event(id)`, scene
   names and rename, assets. Needed: the twelve node types (a flat node list with a variant per type, as now),
   `on-event(view, id, kind, value)`, `command`, `call(service, method, params-json) -> result<json>`, `notify`,
   views by id; imports for `scene.entities/get/set`, `selection`, `bus.call`, `publish`, `subscribe`,
   `invalidate`, `commands.run`. JSON values cross as strings (WIT has no recursive types).
3. **Imports that call the editor block**: a host import does a v0 request and waits; the store is single-threaded,
   so a call back into the same component while it waits must be refused (`unavailable`) or the host moves to
   Wasmtime's async support with one fiber per call. Refusing first is the cheap, honest option.
4. **Capabilities** move from `agpu.toml` to `plugin.json` (the editor already enforces them on the bus; the host
   can additionally not link what is not granted). Fuel per call and the memory limit stay: this host can stop a
   spinning plugin in about 10 ms, which no process host can.
5. **The guest SDK**: `sdk/agpu-plugin-sdk` regenerated from the new WIT with the same author-facing names as
   `sdk/rust` (ideally `agpu-editor-sdk` itself with a `wasm32-wasip2` backend, so one plugin source builds both
   ways: its builder API has nothing process-specific in it except threads).
6. Demo `hello-wasm` and conformance. Pre-built components need no toolchain on the user's machine: discovery
   takes `plugin.json` + a `.wasm` file.

Estimate: the adapter and the WIT growth are a few days; the open design point is 3.
