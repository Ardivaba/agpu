# A&GPU editor: plan v2, a polyglot editor

Status: proposal, 28 Nov 2026. Supersedes the plugin design in `editor-plan.md` (WebAssembly-first); the rest of that
document (goal, viewport, libraries, what we keep) still applies. Nothing here is built yet.

## The idea

A project's `Editor/` folder can hold editor code in any of seven ecosystems, each with its package manager, so
editor tooling can draw on what already exists:

| ecosystem | languages | packages from | lives in |
|---|---|---|---|
| npm | TypeScript, JavaScript | `package.json` | `Editor/node/` |
| PyPI | Python | `pyproject.toml` | `Editor/python/` |
| crates.io | Rust | `Cargo.toml` | `Editor/rust/` |
| NuGet | C#, F# | `.csproj` | `Editor/dotnet/` |
| Maven | Java, Kotlin, Scala | `build.gradle.kts` / `pom.xml` | `Editor/jvm/` |
| Go modules | Go | `go.mod` | `Editor/go/` |
| LuaRocks | Lua | `.rockspec` | `Editor/lua/` |

Every one of them can add editor UI, commands, importers, inspectors and gizmos, and they can call each other.
Game code stays GPU# (`Code/`); this is about the editor only.

## Shape

```
                         ┌──────────────── agpu-editor (Rust + GPUI, one process) ────────────────┐
                         │  shell · docking · viewport (libsgpu via sgpu.h) · project model · undo │
                         │  UI renderer: draws every extension's UI tree with native GPUI widgets  │
                         │  BUS: registry of services, request routing, events, permissions        │
                         └───▲────────▲────────▲────────▲────────▲────────▲────────▲──────────▲────┘
        one connection per  │        │        │        │        │        │        │          │
        extension host      │        │        │        │        │        │        │          │
                         node    python   dotnet     jvm      rust       go      lua     (mcp: AI agents,
                         host     host     host      host    plugin    plugin    host     same bus)
                        (all TS  (all Py  (all C#   (all JVM  (one process each:
                        plugins) plugins) plugins)  plugins)   compiled binaries)
```

- **The core stays Rust + GPUI.** It owns the window, the viewport, the documents (scenes, assets, settings), undo,
  and all drawing. Extensions never draw; they describe.
- **Extension hosts are separate processes**, as in VS Code: one long-lived host per interpreted or managed runtime
  (Node, Python, .NET, JVM, Lua) that loads all of the project's and its libraries' plugins of that language; one
  process per plugin for compiled languages (Rust, Go). A crash or hang takes down one host; the editor restarts it.
- **No sandbox.** Extension code runs with the user's rights, like editor code in Unity or s&box and like any build
  script. Opening a project asks once whether to trust its editor code (as VS Code's workspace trust does). A
  WebAssembly host can be added later as an eighth, sandboxed runtime for untrusted, pre-built plugins: it is just
  another host on the bus.

## Central communication: the bus

One protocol, spoken by every host. The editor is the hub; hosts never connect to each other directly.

- **Transport**: a local socket per host (Unix domain socket; named pipe on Windows). Stdio as the fallback.
- **Messages**: request / response / notification with ids, in the style of JSON-RPC 2.0 (what LSP and MCP use), so
  an implementation exists or is an afternoon's work in every language. Encoding: MessagePack by default (same data
  model as JSON, smaller and faster), JSON when debugging (`AGPU_BUS_TRACE=1` logs readable traffic).
- **One schema, generated SDKs.** The whole API (editor services, UI vocabulary, events) is described once in an
  interface language; a generator emits the client library for each of the seven languages plus the Rust server
  side, so the SDKs cannot drift. Candidates to decide in a spike: WIT (we already have it from the WebAssembly
  work, and it keeps that host possible), Protobuf/Buf (best multi-language tooling), TypeSpec/JSON Schema.
- **Bulk data never goes through messages.** Meshes, textures, audio: the sender writes a blob into a shared
  memory-mapped region or a temp file owned by the editor and passes a handle; the receiver maps it. Messages stay
  small.
- **What the bus offers**
  - *Editor services* (implemented by the core): `scene` (query, transactions that are undoable as one step),
    `assets` (import, read, write, dependency graph), `project`, `selection`, `commands`, `ui`, `log`, `tasks`
    (long jobs with progress and cancel), `process` (run a tool), `viewport` (gizmos, picking, overlays).
  - *Extension services*: a plugin declares a service in its manifest with a schema (`provides: mesh-tools@1`); any
    other plugin, in any language, declares `uses: mesh-tools@1` and gets a generated, typed stub. Calls are routed
    by the editor: Lua can call a Python library's wrapper, C# can call a Rust importer.
  - *Events*: publish / subscribe by topic (`scene.changed`, `asset.imported`, `selection.changed`, plus topics
    plugins define). Delivery is asynchronous and ordered per topic.
- **Rules that keep it sane**: all calls are asynchronous; no shared memory semantics between plugins, only
  messages and blob handles; the documents live in the core and are the single source of truth (plugins hold ids,
  never pointers); every request has a timeout and is cancellable; schema versions are negotiated at connect.
- **AI agents** connect to the same bus through an MCP server in the editor: an agent is one more client that can
  query the scene, run commands and call plugin services.

## UI from any language

The same model for all seven languages, because the wire format is the model:

- A plugin contributes **views** (panels, inspectors for a component type, dialogs, toolbar items, context menus).
  A view is a function from the plugin's state to a **UI tree** in a fixed vocabulary: layout (row, column, grid,
  split, scroll, tabs), content (text, icon, image), input (button, toggle, field, number drag, slider, dropdown,
  colour, vector, asset picker, entity picker), data (list, tree, table with virtualisation, property grid) and
  `canvas` (a retained list of draw commands with hit regions, for node graphs, timelines, curve editors).
- The host SDK diffs successive trees and sends **patches**; the core applies them to real GPUI elements. So the
  look, theming, keyboard navigation, accessibility and docking are native and uniform whatever language wrote it.
- **Idiomatic per language, same tree underneath**: JSX/TSX components in TypeScript, functions and `with` blocks in
  Python, a fluent builder in C#, a Kotlin DSL, struct literals and builder functions in Go and Rust, tables in
  Lua.
- **Avoiding a round trip per frame.** Interaction that must feel instant is handled in the core: a field or slider
  can be *bound* to a document property (`bind: scene/entity/42/Spinner.Speed`), so dragging edits the document in
  the core with undo coalescing and the plugin is only notified; lists virtualise in the core and ask the plugin
  for rows by range; canvases keep their draw list and pan/zoom in the core. Plugin code runs on events, not per
  frame.
- Built-in tools (hierarchy, inspector, asset browser, console) are written against the same vocabulary (in Rust,
  in-process, through the same service interfaces), which is the proof that it is sufficient.
- Escape hatch for UI the vocabulary cannot express: `canvas` first; an embedded web view is an open question
  (whether GPUI can host one is not verified).

## Hot reload

One contract for every language: `save_state() -> bytes`, then the new code, then `restore_state(bytes, from_version)`;
if the new code fails to load or restore, the old one keeps running and the error is shown. What "new code" means:

| runtime | reload |
|---|---|
| Node | re-import the changed module graph in the host (fresh module instances); restart the host if native addons changed |
| Python | drop and re-import the plugin's modules; restart the host when dependencies change |
| Lua | reload the chunk in a fresh environment |
| .NET | collectible `AssemblyLoadContext` per plugin: build, unload, load |
| JVM | a class loader per plugin: build, swap the loader |
| Rust, Go | rebuild the binary, start the new process, hand over state, stop the old one |

Dependency changes (a new package) trigger the ecosystem's install (`npm ci`, `uv sync`, `cargo fetch`, `dotnet restore`,
`gradle`, `go mod download`, `luarocks`) as an editor task with progress, then a host restart.

## Toolchains

The support burden of this design is here, so it is explicit:

- The editor **detects** each runtime, reports what is missing per project, and can **provision** pinned versions into
  its own cache where that is practical (Node, Python via `uv`, Lua bundled in the Lua host; .NET, JDK, Go and Rust
  through their standard installers, on request).
- A project only pays for what it uses: no `Editor/jvm/`, no JVM.
- Lock files of each ecosystem are the source of truth; the editor never invents its own package format for them.
- Libraries (see `editor-plan.md`) carry their own `Editor/<ecosystem>/` folders; the resolver merges them per host.

## What this costs

- Seven SDKs. Generated from one schema, but each still needs an idiomatic UI layer, packaging, docs, tests and
  someone who knows the language. This is the largest ongoing cost.
- Startup: seven possible runtimes; hosts start lazily (on first use of a view or command) and in parallel.
- Debugging: each host must be attachable by its language's debugger; the editor shows which host a view belongs to
  and offers "restart host".
- Message design discipline: chatty APIs across a process boundary are slow; the binding and virtualisation rules
  above are what keep UI fluid.
- Windows: sockets, process management and toolchain discovery differ; nothing here has been tried there.

## Order of work

1. **Core + bus + two languages.** Rust/GPUI shell with the viewport; the bus; the schema and generator; the UI
   renderer; hosts for **TypeScript and Python** (largest ecosystems, instant reload); hierarchy and inspector on
   the same services. A plugin in each that calls the other.
2. **Compiled and managed**: Rust and C#. Hot reload with state for both.
3. **The rest**: Go, JVM, Lua. Toolchain provisioning. MCP server for agents.
4. **Libraries** across ecosystems, a plugin template per language, CI on three platforms, the optional WebAssembly
   host.

## To decide by experiment

- GPUI embedding of the engine's view (running now).
- The schema language and generator (WIT vs Protobuf vs TypeSpec): generate a TypeScript and a Python client from
  each and compare.
- Round-trip latency and throughput of the bus on this machine with a 200-node UI tree and a 10,000-row list.
- Whether one plugin's code can stay identical across transports (native process and WebAssembly) in Rust.

## Spike results (28 Nov 2026, M1 Pro, macOS, 120 Hz display, cargo -j 4)

Code and evidence: `editor-rs/` (`PROGRESS.md`, `shots/`). Facts and numbers only.

**The game inside a GPUI window**

- GPUI: crate `gpui-pre` 0.3.14 from crates.io (Apache-2.0; a snapshot of zed-industries/zed published by the author
  of gpui-component, which pins exactly this version; Zed's own `gpui` on crates.io is 0.2.2). Cold build of the
  editor's dependencies: 125 s (307 crates); with Wasmtime added 113 s more. Debug binary 16 MB.
- Path (a), a native child surface: works. `gpui::NativeView` composites an NSView beneath GPUI's content, shown
  where its element is; GPUI elements painted after it draw over it. The view hosts a CAMetalLayer handed to
  `sg_view_create_hwnd`; the drawable follows the view's bounds each frame; vsync off, GPUI's frame callback paces.
  examples/cpu-components at 1680x1320: 116 fps (frame interval p50 8.33 ms, p99 16.7 ms), game update + render
  2.5 ms mean on the UI thread, GPU 3.8 ms, 53 % of one core. A programmatic window resize is followed.
- Path (b), offscreen view + `sg_view_read_pixels` + a GPUI image per frame: works, costs 8.9 ms per frame at
  1680x1320 (blocking readback and RGBA->BGRA on the UI thread, then an atlas upload): 78 fps mean, 60 at that size.
  GPUI's zero-copy surface element takes only NV12 CVPixelBuffers. The C API has no way to export the image.
- The window took no focus in any run (accessory activation policy, shown with `orderBack:`, frontmost application
  checked). macOS stops GPUI's frames for a window that is fully covered.
- Windows: not built. From the source: `NativeView` is macOS-only (every other platform returns an error); GPUI's
  Windows renderer is Direct3D 11 on a DirectComposition swap chain (HWND swap chain as fallback), the HWND is
  available through raw-window-handle. The equivalent is a `WS_CHILD` window given to `sg_view_create_hwnd` and moved
  to the viewport element's bounds; unknown: whether it composes with GPUI's DirectComposition visual, and GPUI
  popups cannot draw over a child window there.
- gpui-component 0.11.0 (Apache-2.0, crates.io, repository longbridge/gpui-kit): has dock / panel / tab panel,
  resizable, input with a code editor (tree-sitter), table, tree, virtual list, menus, command, settings. Not yet
  compiled here.

**Plugins: three transports for one plugin source** (Rust; `sdk/agpu-plugin-sdk`: one trait, `plugin!(Type)`)

| | WebAssembly component (Wasmtime 51, WASI 0.2) | native process, binary pipe | native process, JSON bus (Unix socket) |
|---|---|---|---|
| edit-to-live, median (save -> new code answers) | 260 ms | 309 ms | 365 ms |
| of which cargo | 243 ms (rustc 65, wasm-component-ld 140, cargo 45) | 157 ms | 206 ms (links serde_json) |
| of which load | 14 ms (Cranelift, no optimisation; Winch 7 ms) | 147 ms (first exec of a new binary on macOS) | 150 ms |
| state hand-over | 0.3 ms | 0.6 ms | 0.7 ms |
| cold build of the plugin | 26 s (wit-bindgen's macro dependencies) | 0.5 s | not measured |
| `render()` of a ~206-node tree, median | 100 us | 51 us | 296 us |
| a small call, median | 0.4 us | 7 us | 10 us |
| memory | +0.8 MB per instance in the editor (35 MB host) | 2.5 MB process | 3.0 MB process |
| infinite loop | stopped by fuel in ~10 ms, plugin disabled | call timeout (2 s), process killed, disabled | same |
| panic / abort | trap, plugin disabled, message kept | SIGABRT, plugin disabled, message kept | same |
| memory hog | stopped by the store's memory limit | no limit | no limit |
| build error / failure in restore-state | old instance keeps running | old process keeps running | old process keeps running |

The plugin's source is identical for all three (22, 21 and 14 automated checks: `plugin_test --transport wasm|native`,
`bus_test`). Not done: the rayon / ureq / C-dependency check and the .tar.gz + YAML workload.

**Two languages on one bus** (a throwaway hub in Rust; JSON lines over a Unix socket; `bus_test`)

- Rust plugin (own process) and Python plugin (a 90-line standard-library host) each draw a panel, read the scene
  through the editor, and the Rust plugin calls the Python plugin's `text-tools.shout` through the hub.
- Round trips, median / p99: editor -> Rust 10 / 39 us; editor -> Python 16 / 52 us; Rust -> hub -> Python -> back
  30 / 78 us; Python -> editor 18 / 54 us; a ~205-node tree 0.30 ms from either (including one scene read inside).
- Hot reload with state: Python (code run again inside the host) 0.7 ms median headless, 2 ms in the editor; Rust
  (cargo + process swap) 365 ms median, 385 ms in the editor. A Python syntax error and a Rust build error keep the
  old code answering. Killing the Python host disables only it; the Rust plugin gets an error for the service.
- In the GPUI shell: both panels drawn by GPUI beside the viewport at 114 fps, presses round-trip, both reloaded
  live (`editor-rs/shots/bus-8.5.png`). The process swap ran on the UI thread there: one 160 ms frame.
- Python host memory 11.5 MB; start 82 ms (Rust process 179 ms).

**Requests to the runtime (`sgpu.h`)**

- A scene query that is not a JSON dump: entity ids, names, component types and field values (the spikes read
  `scene.json`; `sg_game_get_scene_json` is a blocking readback of the whole scene).
- A view whose image another renderer can import without a readback (IOSurface / MTLTexture on macOS, a DXGI shared
  handle on Windows), for the platforms where a child surface does not compose.
- A log callback per game or a way to tell which game a line belongs to (the callback is per context; fine for now).
