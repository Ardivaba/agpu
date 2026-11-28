# The editor application (teammate **core**): crates/agpu-editor, agpu, agpu-sys

How to build, run and test; what works; what is next. Newest facts first. The spike history is at the end.

## Build and run (always through the team's build lock, cargo -j 4)

```bash
L="lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock"
$L cargo build -j 4 -p agpu-editor
$L target/debug/agpu-editor [project]                 # default project: examples/polyglot-editor
$L tools/shoot.py shots/NAME 3,6 -- --script "1:ui:editor/hierarchy/entities:select:1;...;8:quit"
```

`tools/shoot.py` starts the editor with `--background` (no Dock icon, ordered behind every window, never key; it sits
at the right edge of the screen because macOS does not draw a fully covered window), takes `screencapture -l` shots
of the window only, and prints `AGPU_RESULT`. `--script` actions are listed at the top of `src/main.rs`.
`tools/winlist.m` lists windows through CGWindowList.

Needs `build/libsgpu.dylib` (`node build.mjs` at the repository root). cargo/rustc: Homebrew 1.99.

## What exists

- `crates/agpu-sys`: hand-written bindings for the part of `include/sgpu.h` in use. `crates/agpu`: the safe wrapper
  (Context, Game, View, update / render, input, stats, scene JSON, pick, `set_component_property`,
  `set_entity_position`, reset, `drain_log()` for the runtime's log lines).
- `crates/agpu-editor`:
  - `main.rs`: options, the window (no-focus mode), the script's watchdog.
  - `shell.rs`: the frame loop (script, extensions, game, draw); the viewport (`gpui::NativeView` + CAMetalLayer;
    `--mode texture` is the readback fallback); top bar (project, Play / Pause, Stop, fps); three docks (left, right,
    bottom) with tabs and draggable splits around the viewport; status bar (hosts, selection); command palette
    (Cmd+Shift+P; the editor's commands, a restart command per host, every plugin's commands); console (engine log,
    host and plugin log lines, reload results); the editor's own views (hierarchy, inspector, hosts), built as UI
    trees from the same services plugins use.
  - `ui.rs`: the UI renderer for the contract's v0 vocabulary: column, row, scroll, text (title / dim / mono), button,
    toggle, field, number, slider, dropdown, list, separator; an unknown `t` is drawn as a labelled placeholder with
    its children. Events go back as `plugin.event` (click, change, select, submit). State that must survive a new
    tree lives outside it, keyed by view + node id: a field's text, cursor and focus (the text being typed wins over
    the plugin's value while the field has the keyboard), the open dropdown, slider tracks.
  - `state.rs`: `EditorState` (thread-safe): the scene document (`scene.json`), selection, undo, and the edits queued
    for the running game. `scene.set` changes the document and the game (`sg_game_set_component_property`,
    `sg_game_set_entity_transform`).
  - `ext.rs`: the `Extensions` trait the shell talks to (non-blocking calls, events drained per frame) and `Gallery`,
    an in-process view with every widget, behind `--gallery`.
  - `bus.rs` (feature `bus`, on by default): the adapter onto `agpu_bus::Hub` (its threads; the shell only calls
    non-blocking methods and drains `poll()` per frame; `watch(true)` for hot reload on save) and the
    `EditorServices` implementation over `EditorState`. A project with `Editor/<eco>/<plugin>/plugin.json` gets the
    bus; one without has no extensions.
- Text input is hand-written (one line, cursor, insert / delete, Enter = submit; no selection, clipboard or IME).
  gpui-component 0.11.0 (Apache-2.0, crates.io, github.com/longbridge/gpui-kit, pins gpui-pre =0.3.14) has a full
  Input, a dock area with draggable tabs, select, slider, table and virtual list: the upgrade path. It is NOT a
  dependency today; when it becomes one its licence note goes here.
- GPUI: `gpui-pre` 0.3.14 and `gpui-pre-platform` 0.3.14 (Apache-2.0, crates.io).

## Verified (28 Nov, shots/shell-*.png, shots/shell.log)

examples/polyglot-editor in the docked shell at 117 fps (interval p50 8.33 ms, p99 17.3 ms; game step 2.4 ms; 59 %
of a core): hierarchy selection -> inspector; Spinner.Speed set to 480 and position Y to 2.5 through `scene.set`
(applied to the running game), then undone; gallery events (button, typed text, toggle, slider, dropdown, list);
palette filtered by typing and a command run; host killed -> status bar and Hosts tab show it disabled with a
Restart button; dock resized; tabs switched. The window never became frontmost.

### With real hosts, examples/polyglot-editor (hello-rust and hello-go; shots/poly-*.png, shots/poly.log)

One 24 s run, 114.6 fps, longest frame 21 ms (builds and process starts are the hub's, off the UI thread):

- both panels docked and drawn by GPUI beside the viewport (poly-5.png);
- press round trip: three clicks -> "count: 3"; "hi" typed into the field arrives in the plugin;
- Shout through another language: hello-rust -> echo-go -> "HI (go)" (poly-5.png);
- selecting an entity in the plugin's list -> `selection.set` -> the inspector shows it (Bouncer, entity 3);
- hot reload on save, count and field kept: hello-rust in 529 ms, hello-go in 584 ms (poly-12.png, console);
- a broken edit of hello-rust: the compiler's error in the console, the old process keeps answering (poly-19.png);
- the Rust host killed while its source was still broken: the restart's build fails, the host is disabled with the
  build error in Hosts and the status bar, the Go host and the editor go on (poly-22.5.png).

A host killed and restarted with a good source: shown with the bus's reference hosts (shots/restart-5.5.png: running
again within 1.5 s, state gone). A host whose runtime is missing (a made-up `nolang` ecosystem beside the reference
ones, `AGPU_HOSTS_JSON`): its row in Hosts carries the install hint, its view says the same, the others run
(shots/missing-4.png). A view whose host is down is dimmed under a banner.

NOT captured: a Go/Rust host kill + restart on the demo project itself, and the banner on the demo project. The
developer's browser now covers the whole screen, and macOS gives a fully covered window no frames (GPUI's display
link stops with the window's occlusion state; there is no fallback), so the background window cannot run until a
strip of the screen is free again. The run that tried it stopped drawing at 3.4 s and was ended by the script.
(The earlier "window at full size" incident was most likely the same thing.)

```bash
$L tools/shoot.py shots/poly 5,12 -- --script "1.5:tab:hello-rust/main;2:ui:hello-rust/main/inc:click;3:ui:hello-rust/main/shout:click;13:quit"
AGPU_SHOOT_EDITS="6|<file>|<from>|<to>" ...      # an edit while it runs (restore the file afterwards)
target/debug/agpu-editor --gallery               # the in-process widget gallery instead of the project's plugins
```

### All seven ecosystems, examples/polyglot-editor (shots/all-hosts.png, shots/seven-*.png)

Rust, Go, Node, Python, Lua, .NET and JVM hosts at once, 113-116 fps, longest frame 47 ms in one run, 21-27 ms in
the others. Layout by script: `move:<plugin>/main:bottom` for each, `tile:bottom` (a dock shows all its views side
by side), console and hosts moved to the right dock; the window at `--origin 6,0` (see below).

- shots/all-hosts.png: the Hierarchy, the Hosts panel with seven hosts running and their runtimes, seven plugin
  panels, each after typing "ring" and pressing Shout.
- The ring, as answered in the panels: rust -> "RING (go)", go -> "(node)", node -> "RING (python)", python ->
  "RING (lua)", lua -> "RING (dotnet)", dotnet -> "RING (jvm)", jvm -> "RING (rust)". Go's (and once Rust's) answer
  read "RI (node)": the Rust and Go SDKs applied four quick field events out of order in some runs (reported to
  **compiled**); the hub sent them in order. **compiled** fixed both SDKs; the retake (shots/seven-fixed.log,
  now shots/all-hosts.png) has all seven answers complete, go -> "RING (node)" included.
- Hot reload with the count kept: Python 2 ms, Node 71 ms, .NET (roslyn in its host) build 51 ms + swap 2.3 ms.
- Python host killed: restarted by the bus, running again, count from 0, a press counts; the other six untouched.
- In the first run hello-dotnet did not load (MSB4012 in sdk/dotnet/Agpu.Plugin.props; its panel and Lua's shout
  showed the error, everything else ran); it loaded in the later runs and headless. Not reproduced since.

The screen was fully covered by the developer's browser; a window at the top-left corner (`--origin 6,0`) still gets
frames (its title bar reaches under the menu bar), stays behind the browser and never became frontmost.

### The window recorder (src/recorder.m, src/recorder.rs; toolbar buttons right of Pause / Stop)

- Record button (a red dot; while recording a red stop square and mm:ss) and a camera button; palette commands
  `editor.record` (start / stop) and `editor.screenshot`; in tests `command:editor.record`, `command:editor.screenshot`.
- What is recorded: the whole window as the window server composites it (GPUI's layer and the game's Metal layer),
  through ScreenCaptureKit (`SCContentFilter` with `desktopIndependentWindow`; it also works while the window is
  covered), encoded by AVAssetWriter: H.264 High, .mp4, the window's pixel size, 60 fps asked for, no transform.
  Files: `~/Desktop/AGPU_editor_<date>_<time>.mp4` / `.png` (`AGPU_RECORD_DIR` overrides the folder); the console
  names each file. The screenshot goes through `SCScreenshotManager`.
- Screen Recording permission is only checked (`CGPreflightScreenCaptureAccess`), never asked for: without it the
  buttons log an error. Started from the terminal it was granted with no dialog.
- Measured (seven hosts, 3000x1898): 5.44 s -> 310 frames (57 fps average in the file), 2.8 MB, rotation 0, video
  only; the editor ran at 108.8 fps while recording against 113.6 fps just before. A frame taken from the file shows
  the toolbar with the stop square and 00:04, the plugin panels after the script's presses and the game.
- Not in it: sound (the player's recorder mixes the game's audio inside libsgpu's own recorder, which has no outlet
  for another writer; ScreenCaptureKit's `capturesAudio` is the route to try), pause / resume (the player's P),
  the cursor. Quitting while a recording runs loses that file (it is never finished). macOS shows its own capture
  indicator in the window's title bar while recording, and that is in the video.
- The player's keys, for reference: P starts and pauses / resumes, O stops and saves; it has no screenshot key.

## Not done yet (in order)

1. The remaining ecosystems as they land in examples/polyglot-editor (they need nothing from the editor: views,
   commands and hosts come from the bus), and the kill + restart shot on the demo project when the screen allows.
   A way to run GUI tests that does not depend on a visible strip of screen (GPUI has no frame source for a covered
   window on macOS).
2. Clicking in the viewport to select (`sg_game_pick`): mouse events over the native view go to the NSView, not to
   GPUI; it needs an NSView subclass or GPUI's "press outside every element" path. Game input from the viewport too.
3. Dock: drag a tab to another dock, close / reopen views, remember the layout.
4. A floating dropdown menu; text selection / clipboard / IME in fields (or gpui-component's Input).
5. A selection highlight in the viewport: the runtime has an outline only for scenes built through the live scene
   API (see runtime requests).

## Runtime requests (also under "Change requests" in CONTRACT.md)

- A scene query: entity ids, names, component types and field values of the running game without the blocking
  whole-scene JSON readback (the editor reads `scene.json` and mirrors its own edits).
- A selection outline for a project's game (`SG_ENTITY_SELECTED` exists only for `sg_scene_set_entities` scenes).
- Component property edits by name work (`sg_game_set_component_property`); a rename has no runtime call (names are
  editor-side only).
- A view image another renderer can import (IOSurface / DXGI shared handle) for platforms where a child surface does
  not compose (Windows is untested).

## Spike history (closed; numbers in docs/editor-plan-v2.md, "Spike results")

- The game inside a GPUI window: native child surface works at display rate; the readback path costs 8.9 ms a frame.
- Plugins: one Rust plugin source over three transports (WebAssembly component, native process on a binary pipe,
  native process on a JSON bus); Rust + Python plugins on a throwaway hub calling each other. Those crates
  (`agpu-plugin-host`, `agpu-plugin-runner`, `sdk/agpu-plugin-sdk`, `plugins/`) now belong to **compiled**.
- Toolchain notes: plugins build with the rustup toolchain (`stable`, has wasm32-wasip2 and wasm32-unknown-unknown);
  Homebrew's cargo has no wasm targets.
