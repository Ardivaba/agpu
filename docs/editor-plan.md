# A&GPU editor: plan

Status: proposal, 28 Nov 2026. Nothing here is built yet.

## Goal

An editor people can contribute to and extend, with what s&box gets right:

- **Libraries**: shareable packages a project depends on.
- **Game code and editor code per project**: a project (or library) can carry code that extends the editor.
- **Hot reload of both**: save a file, see it live, without restarting the editor or losing state.

Decisions already made: the runtime stays C (`include/sgpu.h` is the boundary); game code stays GPU#; the editor is a
new application in Rust, on GPUI (the toolkit Zed is built on), with editor extensions as WebAssembly components.

## What the research says

**Hot-reloading native Rust is not ready to be the plugin mechanism.** The two routes:

- *Dynamic libraries* (Fyrox's code hot reloading, `hot-lib-reloader`, Bevy community tools). Fyrox ships it but tells
  users to fall back to static linking when the game behaves strangely after a reload; `hot-lib-reloader` warns that
  code relying on `TypeId` breaks because types get new ids after a reload. Rust has no stable ABI, so host and plugin
  must be built by the same compiler with the same dependency versions.
- *Hot-patching* (Subsecond, from Dioxus 0.7; integrated in Bevy 0.17). It patches functions in a running binary in
  well under a second, but it is a development tool by its own description: struct layouts cannot change, only the
  "tip" crate is tracked, and Bevy's integration is limited to systems in the binary crate.

So: Subsecond is useful to us for developing the editor itself. It is not a way to load other people's code.

**WebAssembly components are the proven way to load third-party code into a Rust editor.** Zed does exactly this:
extensions are Rust compiled to WebAssembly components, run in Wasmtime, with the interface defined in WIT and
versioned per release. Zed's stated reason is the one that matters here: a native shared library that crashes takes
the editor with it, and WebAssembly is built for running untrusted code. Wasmtime's component-model host support
(typed bindings generated from WIT with `bindgen!`, WASI 0.2, fuel and memory limits) is the standard stack. VS Code
supports WebAssembly extensions too.

What the research did not establish: a ready-made pattern for *stateful* hot reload of components. Reloading is
"instantiate the new component and swap it in"; carrying state across the swap is ours to design (below).

**UI toolkit.** No toolkit was confirmed for embedding our own Vulkan/Metal view; that needs a spike. Candidates:
egui (+ `egui_dock`, the most mature docking, immediate mode, easy to expose to plugins as a command list), GPUI
(what Zed is built on; production-proven for an editor, a code-editor component exists, thin documentation), Iced
(least proven at this scale). The earlier C++ editor notes in `editor/DESIGN.md` reached "RmlUi, or Rust + Slint if
Rust is a priority" for a game-like, full-screen "world-first" editor rather than a panel workspace.

## Architecture

```
 agpu-editor (Rust, one binary)
 ├─ shell            windows, docking, menus, command palette, settings          [UI toolkit]
 ├─ viewport         the game, rendered by libsgpu into a native surface         [sgpu.h via FFI]
 ├─ project model    project.json, scenes, assets, libraries, undo/redo, file watching
 ├─ build service    gsc (GPU# -> GLSL), plugin builds (cargo -> wasm32-wasip2), diagnostics
 ├─ plugin host      Wasmtime + component model; one instance per plugin; capability-checked host API (WIT)
 └─ built-in tools   hierarchy, inspector, asset browser, console: written AGAINST THE SAME plugin API
```

Three kinds of code, three reload paths:

| code | language | runs in | hot reload |
|---|---|---|---|
| game code (`Code/*.gs`) | GPU# | the runtime (GPU, or CPU components) | exists today: the components module reloads on save, state kept by field name |
| editor extensions (`Editor/`) | Rust (any language that targets WASI 0.2 components) | the plugin host, sandboxed | new: rebuild to .wasm, swap the instance, restore its saved state |
| the editor itself | Rust | native | development only: Subsecond hot-patching for UI iteration; otherwise restart |

### The plugin API (WIT)

One WIT package, `agpu:editor`, versioned (`@0.1.0`, ...). The host keeps old versions loadable as Zed does. Worlds:

- `tool`: contributes panels, commands, menu items, gizmos, inspectors for component types, asset importers.
- Host imports, each a capability a plugin must declare in its manifest: `scene` (read/modify entities and
  components, always through undoable transactions), `assets` (read, import, write inside the project), `project`
  (settings, libraries), `ui` (below), `log`, `tasks` (run a build step), and nothing else: no ambient file system or
  network unless the manifest asks and the user allowed it.

UI from plugins is the hard design problem. Plugins cannot call the UI toolkit directly across the WebAssembly
boundary. Plan: a retained description. Each frame (or on change) the plugin returns a tree of widgets from a fixed
vocabulary (rows, columns, labels, buttons, fields, lists, trees, property grids, canvases with draw commands) plus
handlers by id; the host renders it natively and sends events back. This keeps plugins toolkit-independent, makes
them testable headless, and is what lets built-in tools and third-party tools look the same. Cost: the vocabulary
limits what plugins can draw; a `canvas` widget is the escape hatch.

### Stateful hot reload of a plugin

1. A file under a plugin's source changes; the build service runs `cargo build --target wasm32-wasip2` for that crate.
2. On success the host calls the old instance's `save-state() -> list<u8>` (plugins serialise what they want to keep;
   a derive macro makes that one line), drops the instance, instantiates the new component, calls
   `restore-state(bytes, from-version)`.
3. On a build error or a trap in `restore-state`, the old instance keeps running and the error shows in the console,
   the same contract game-code reload has today.
4. Each plugin runs with a fuel and memory budget; a trap or a hang disables that plugin and nothing else.

Reload time is dominated by `cargo`; an incremental build of a small plugin crate is the target of the first spike
(under ~2 s on this machine or the design needs a faster path: pre-built host shims, `wasm-opt` off in dev,
a shared target dir).

### Libraries

A library is a folder (a git repository, later a registry entry) with a manifest:

```
my-library/
  agpu.toml          name, version, dependencies, which capabilities its editor code needs
  Code/              GPU# game code: compiled into every project that depends on it
  Editor/            a Rust crate -> one WebAssembly component of editor extensions
  Assets/            models, textures, sounds, scenes, prefabs
```

A project is the same shape plus `project.json`; its own `Editor/` is just a plugin that ships with it. Dependencies
are listed in the project (`"libraries": { "name": "git url or path @ version" }`), resolved into a lock file, fetched
into a cache. Engine work this needs: the GPU# compiler reads one code folder per project today
(`tools/gsharp/GSharp.Compiler/Project.cs`); it must take several roots with their own `#line` prefixes, and assets
need a search path with library namespaces.

### The viewport

The editor owns a native child surface (HWND on Windows, CAMetalLayer on macOS) and hands it to
`sg_view_create_hwnd`; the runtime renders the game into it, as both players do now. Editor overlays (gizmos,
selection outlines) go through the runtime's existing overlay and scene APIs first; a shared-texture path
(`sg_view_create_offscreen` + import into the UI's renderer) is the fallback if a child surface does not compose with
the chosen toolkit. This is spike number one because it decides the toolkit.

## What we keep

- The runtime, unchanged, behind `sgpu.h` (a `agpu-sys` crate generated with bindgen, a safe `agpu` wrapper on top).
- `gsc` as the GPU# compiler, run as its existing server process. (Longer term: its WebAssembly build,
  `tools/gsharp/gsc.web`, could run inside the editor's own Wasmtime and remove the .NET dependency from the editor.)
- From the existing C++ editor (`editor/`, about 3,300 lines, ImGui and RmlUi): the tested backends its notes name:
  persistence, asset placement, undo, selected-pose readback: ported or kept behind the C boundary; and its
  product direction ("world-first": a playable full-screen world with contextual tools, panels optional).

## Phases

0. **Spikes (decide before building).** (a) Viewport: libsgpu rendering inside an egui window and inside a GPUI
   window on macOS and Windows; pick the toolkit. (b) Plugin loop: a hello-world panel as a WASI 0.2 component,
   edited and hot-reloaded with state kept; measure the edit-to-live time. (c) `gsc.web` under Wasmtime: does it run,
   how fast.
1. **Shell.** Open a project, viewport, play/stop, console with compile errors, GPU# hot reload as today.
2. **Scene editing.** Hierarchy, inspector driven by component metadata the compiler already emits (properties,
   ranges, titles), transform gizmos, undo/redo, save.
3. **Plugin host.** The WIT API v0.1, capability manifests, stateful reload; move hierarchy and inspector onto it to
   prove the API is sufficient.
4. **Libraries.** Manifest, resolver, lock file, multi-root compile, asset namespaces; one real library extracted
   from an example (the Frontier player controller and colliders tool are candidates).
5. **Contributor readiness.** API docs generated from WIT, a plugin template (`cargo generate`), CI on three
   platforms, a headless plugin test harness.

## Risks and open questions

- Viewport embedding is unverified for every toolkit; it may force the shared-texture path.
- The UI vocabulary may prove too narrow for rich tools (node graphs, timelines); the canvas escape hatch must be
  good enough.
- Plugin authors need the Rust toolchain and the `wasm32-wasip2` target; build time is the hot-reload budget.
- `TypeId`-style identity does not cross a reload: the API must be data (ids, strings, serialised values), never
  host pointers.
- Windows has not been built from this repository since the extraction.
- Licence of the repository is undecided, which matters before inviting contributors.

## Sources

- Zed, "Life of a Zed Extension: Rust, WIT, Wasm": https://zed.dev/blog/zed-decoded-extensions
- Zed, developing extensions: https://zed.dev/docs/extensions/developing-extensions.md
- VS Code and WebAssembly extensions: https://code.visualstudio.com/blogs/2024/05/08/wasm
- Subsecond: https://docs.rs/subsecond/latest/subsecond/ ; Dioxus 0.7: https://dioxuslabs.com/blog/release-070/
- Bevy 0.17 (hot-patching integration and its limits): https://bevy.org/news/bevy-0-17/
- Fyrox, code hot reloading: https://fyrox-book.github.io/beginning/hot_reloading.html
- wasmtime-wasi: https://docs.rs/wasmtime-wasi/ ; a plugin system on the component model:
  https://dev.to/topheman/webassembly-component-model-building-a-plugin-system-58o0
- egui_dock: https://docs.rs/crate/egui_dock/0.21.0 ; gpui-component: https://github.com/Simek/gpui-component
