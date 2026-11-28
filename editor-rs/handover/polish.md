# Handover: polish2 (agent aef65969391a859f7), 28 Nov evening (took over from polish below)

## STATE (newest first; the crate builds at every point listed)

- Pointer hold of the Scene view's look hardened (lead's report: Cmd+Tab dead after a stuck hold): native_input.rs
  capture / release_because / watchdog thread / AGPUPointerGuard notification observer / panic hook; Shell Drop and
  Root quit release; `pointer-check:PATH` verb; tour part C 8/8.
- Heavy commands go through tools/slot now (three slots); tour.py uses it.

- Full slow recording of the tour (lead's request): /Users/ardivaba/Desktop/AGPU_editor_2026-11-28_21-52-52.mp4,
  75.8 s, 3000x1898, upright (frames in scratchpad/polish2/frames). recorder::finish_before_quit finishes a running
  recording at quit (it used to leave an .mp4 without moov). editor.record needs an open project.
- Export panel: web export of a scratch copy OK through the panel (116 files, 12.7 MB, 21-41 s; export2's export now
  builds its own engine when sources changed: step "engine"); serve + HTTP GET test: scratchpad/polish2/t6.sh.
- Smoke tour: part A 25/25, part B 6/6 (tools/smoke/tour.py). All item-6 pieces exercised there.

- Item 5 DONE: tools/smoke/tour.py (in the repo; PROGRESS.md "The smoke tour"). Part A (editor, examples/scenes
  copy) + part B (bus + asset sources, examples/sources-in-seven copy); --slow / --record-all (to ~/Desktop).
  Found + fixed: shoot.py with no project arg adds --read-only (tour passes --writable); `project::scripted()` now
  gates every external open (--ask runs counted as attended); AGPU_CONSOLE_STDERR=1; verbs divider:, caption:.
- Item 6 built: default layout puts editor bottom views as tabs in the Assets dock (layout.rs place_new); toolbar
  scene picker (ui.rs toolbar_scene_picker / toolbar_event); asset.import with no files = system file dialog
  (assets_field_sync opens it; refused when scripted); sub-asset rename in a scene that is not open patches the file
  (json_keep::patch_file); component / material dropped on the Scene view -> scene2's scene_entity_at; source grid
  virtualised (SourceView.scroll) + right-click menu on source items (!source-import / !source-place / !source-show).
  Export panel: export_panel.rs (web run failed cleanly: stale web runtime from an engine edit; not yet a green run).

- Lead's bug, DONE: Record / screenshot without Screen Recording permission (Desktop launcher app) were silent. Now
  recorder.rs `screen_permission_missing`: CGRequestScreenCaptureAccess once per run on a person's click (never
  unattended), then a modal with "Open System Settings" (`editor.screen-permission-settings`) / "Later".
  recorder.m makes the .mp4 only at the first frame and deletes it on failure. `AGPU_FAKE_NO_SCREEN_PERMISSION=1`
  for tests. Verified: scratchpad polish2/perm-2.6.png (prompt), polish2/rec/*.mp4 446 KB + PNG.
- Item 6 Export: NEW src/export_panel.rs (view `editor/export`, commands export.run|target|out|cancel|anyway|serve|
  stop-serve|open|reveal|report) runs `node tools/export.mjs` (export2's JSON lines) on a child process, read on a
  thread, applied in `export_tick`; serve.mjs for web; nothing left running (Drop). Wired in shell.rs. NOT RUN YET.
- Item 4 Animation: anim_panel.rs reads with anim-core2's `sg_game_anim_debug_request / _poll` (FFI added to
  agpu-sys / agpu animation.rs): one request in flight, polled each frame, re-requested while playing or after a
  step / pause / entity change; skeleton names once per entity. Look-back slider + `anim.scrub <0..1|live>` over the
  frames read in the last 5 s (pauses the game). Skeleton / IK drawn through scene2's hook (`scene.extra_lines`,
  `extra_labels`, pushed in `anim_draw_skeleton`). Slider node takes `width` now (ui.rs).
  Test: polish2/t4.sh (animation-basics fox + playground crowd of 1001).
- Item 3: text_input.rs: undo groups only plain typing / plain deleting (cut, paste, replace = own step),
  double-click word, triple-click line, Cmd+Backspace, `arrows_out` (palette), unfocused boxes scroll to the start,
  script clipboard for cmd-c/x/v in `field-key:` (never the system clipboard in tests), `set_selection`, `word_at`.
  ui.rs: anchors use the visible part of the head (a head scrolled out anchors at its panel's edge); palette is a
  TextInput (`palette_sync`, `palette_key`, `palette_run`, script verb `palette-key:up|down`); `field-key` / `type`
  print `agpu-editor: field V/ID: "text" selection a..b` to the log. assets: the search box and the name line are
  TextInputs (`assets_field_sync` in assets/mod.rs; `assets:type` / `assets:key` go into the box), rename selects the
  stem. Verified by polish2/t3.sh (shots t3-*.png read): add-component popup + filter, colour picker (box turned
  green), hierarchy filter, palette over the native viewport, asset search, F2 rename blue.json -> green.json,
  popup in a moved panel, time scale picked from it.
- Still to do: item 5 (smoke tour), item 6 rest (drop onto entity, import file dialog, material/mesh rename across
  scenes, toolbar scene dropdown, virtualised source grid + menu, confirm source.* / asset.import dispatch); tell sdk2
  about `meter` / `spark` and slider `width`; CONTRACT.md vocabulary table.
- Traps: scratchpad/p2 belongs to someone else (dev300 / tour420 files); mine is scratchpad/polish2. My first run
  used p2/layout.json as AGPU_LAYOUT_FILE (it may have been rewritten with the same content).

# Handover: polish (agent a6e279733fca11fe0), 28 Nov

Backlog (from the lead, in order): 1 quit / prompts, 2 nothing blocks the window, 3 popup layer + colour picker +
one text input, 4 Animation debugger panel, 5 smoke tour, 6 small items. Notes for 1 and 2 are in PROGRESS.md
("Polish pass") and CONTRACT.md Status.

## STATE OF THE TREE (read first)

- Items 1 and 2: built, verified, documented.
- Items 3 and 4 are MID-EDIT and NOT YET COMPILED TOGETHER (a build was queued behind the team lock when this was
  written). If `cargo build -p agpu-editor` fails, the errors are mine, in these files:
  - `crates/agpu-editor/src/text_input.rs` (new: the one text box; from GPUI's examples/input.rs),
  - `crates/agpu-editor/src/ui.rs` (text boxes are `Entity<TextInput>`; popup layer: `popup`, `popup_list`,
    `popup_key`, `toggle_popup`; colour picker: `color_drag`, `color_hex`, the "color" arm; new nodes `meter`, `spark`),
  - `crates/agpu-editor/src/welcome.rs` (`inputs`, `sync_fields`, `text_field`, `key`),
  - `crates/agpu-editor/src/anim_panel.rs` (new: the Animation panel, commands `anim.*`, `skeleton_drawing`),
  - `crates/agpu-sys/src/animation.rs`, `crates/agpu/src/animation.rs` (new FFI),
  - shell.rs: `anim` field, view `editor/animation`, `anim_tick`, `flush_field_events`, script verbs `field-key`,
    `popup-key`, `color`; main.rs: `mod text_input; mod anim_panel;`, `text_input::bind_keys(cx)`.
- Nothing of item 3 / 4 has been run in the GUI yet. First test to run once it builds (scratch copy of
  examples/polyglot-editor or scenes): `ui:editor/inspector/add:open`, `type:editor/inspector/add#search:cou`,
  `popup-key:enter`; a colour: `ui:editor/inspector/<colour id>:open`, `color:editor/inspector/<id>:hue:0.3`;
  text: `type:editor/hierarchy/filter:abc`, `field-key:editor/hierarchy/filter:cmd-a`, `...:backspace`;
  animation: `tab:editor/animation`, `command:anim.sample <abs path>/tools/polish/anim-debug-sample.json`,
  `select:<any entity>`, `command:anim.bone 15`, `command:anim.report` (expects nodes 3, joints 24).
- Still to do for item 3: the asset browser's search / rename boxes (assets/view.rs, hand-written) and the palette
  query onto TextInput; double-click word selection in TextInput; tell **sdk** about `meter` / `spark` (v0.2) and add
  them to CONTRACT.md's vocabulary table and `agpu_bus::ui::VOCABULARY`.
- Item 4 still to do: the Scene view overlay (asked **scene** a7c7f6d498ed78781 for a hook: lines + labels per
  frame; `Shell::skeleton_drawing()` returns them), a live test on tests/animation/compare (entities 10..22) and
  examples/animation-playground.

## Done and verified

1. Quit / prompts. Files: main.rs (`Quit` action, `guard_terminate`, `--ask`), welcome.rs (`may_leave`,
   `should_close`, script verbs close-button / menu-quit / terminate / crash), ops.rs (`ask`, `prompt_pick`,
   `prompt_key`, `render_prompt`), shell.rs (`Prompt`, verbs prompt / prompt-key), project.rs (`unattended()`,
   `DIRTY`, `TERMINATE_OK`, `NewProject::to_command`).
   Verify: a scratch copy of examples/scenes without .sgpu and Editor at $T/scenes, then under the lock
   `AGPU_DATA_DIR=$T/user AGPU_LAYOUT_FILE=$T/layout.json tools/shoot.py OUT 3.5,6.5,13.5,20,22.5 -- $T/scenes --ask --origin 6,0 --size 1400x900 --script "2:command:entity.create box Crate;3:command:scene.revert;4:prompt-key:escape;4.5:command:scene.revert;5:prompt:Revert;5.5:command:entity.create box A;6:command:scene.open blue;7:prompt:Cancel;7.5:command:scene.open blue;8:prompt-key:enter;12:command:entity.create box B;12.5:command:project.open;13:command:project.close;14:prompt:Discard;15:command:project.open $T/scenes;19:command:entity.create box C;19.5:close-button;20.5:prompt-key:escape;21:menu-quit;21.8:prompt:Cancel;22:terminate;23:prompt:Discard;30:quit"`
   Expect in OUT.log: "asking" / "answered" pairs, "quit held back", exit code 0, "A" in red.json.
   Recover: tools/polish/recover.sh (paths inside are this session's $TMPDIR: adjust).
   Shots: shots/polish-prompt-scene.png, shots/polish-prompt-page.png.
2. Background work. Files: crates/agpu-project/src/resolve.rs (`Task`, `with_task`, cancellable `git`,
   `set_read_only`), lib.rs exports; libraries_panel.rs (`Job`, `poll_libraries`, `rescan_plugins`, `library.cancel`);
   assets/mod.rs (`ImportJob`, `import_tick`, `asset.cancel`); welcome.rs (`creating`, `created`); shell.rs status bar.
   Verify: tools/polish/lib.sh (a bare repo of libraries/hello-library without its Go plugin; see the script).
   Expect "started on a worker thread", "cancelled", the view hello-library/hello-notes/main, AGPU_LIBRARIES with
   2 rescans. Shots: shots/polish-library-working.png, shots/polish-library-added.png.
   NOT yet run: `cargo test -j 4 -p agpu-project` after my change to `git()`; a GUI run of threaded project
   creation and of asset import.

## Item 3 plan (what remains, in ui.rs unless said)

- `WidgetStates.fields` becomes `HashMap<(ViewKey, String), Entity<TextInput>>`; `text_box` creates the entity,
  calls `sync(value, focused)`, moves `take_events()` into a pending list flushed at the top of `Shell::render`
  (Change -> `field_commit(.., "change")`, Submit -> "submit", Cancel -> focus back to the shell). `field_key`
  (script verb `type:`) drives `TextInput::insert` / `press`. Shell's and Root's `on_key_down` must return early when
  `text_input::typing()` is true (the input cannot stop propagation or the IME loses the key), except Cmd+Shift+P, Cmd+S.
- Popup layer: `open_dropdown` stays the single open popup; add `popup_query`, `popup_cursor`, `popup_values`,
  anchors (head bounds captured by a `canvas`), drawn as `deferred(anchored().position(..))` with priority above
  panels (deferred elements draw over native views, as the palette does); flip above the head when it would leave the
  window; `on_mouse_down_out` closes (remember the slot + time so the head's click does not reopen it); keys in
  `Shell::popup_key` (Escape, Up / Down, Enter, Backspace, typed text filters), called from `on_key_down` after
  `prompt_key`. Script: `type:VIEW/ID#search:text` must keep working (append to `popup_query`).
- Colour popup: SV square (two stacked linear gradients over the hue), hue strip (six gradient segments), alpha
  strip, hex field (`ID#hex`), RGBA boxes; keep HSV per slot so hue survives grey; script verb `color:VIEW/ID:sv:S,V`
  / `hue:H` / `alpha:A` / `hex:#rrggbb` through the same function the pointer uses.
- Then: welcome.rs page fields, the asset browser's search / rename boxes (assets/view.rs, hand-written), the
  palette's query onto TextInput. Tell **sdk** (ad7b4d19a45b62072) only if vocabulary props change (none planned).

## Item 4 (Animation debugger): agreed with anim-core (a6313bc72ea5ecb3a), nothing built yet

- sgpu.h has `sg_game_anim_debug_watch / _json / _skeleton_json / _bones` (documented there before "Streamed
  assets"); libsgpu is rebuilt. Shape: {"animated", "entity", "component", "backend", "joints", "truncated",
  "nodes": [{id, parent, op, label, pose, clip, time, duration, phase, weight, args}], "ik": [{bone, op, node,
  target, pole, weight}], "dt"}; bones = 8 floats per joint (pos xyz, quat xyzw, scale), world, metres, +Y up.
  A real sample: tools/polish/anim-debug-sample.json ({"json", "skeleton", "bones", "ms"}). More samples:
  `build/sgpu-player tests/animation/compare --tools .toolchain --headless --frames 60 --dt 0.016666 --anim-debug <entity>:<file>`
  (entities 10..22, one operation each), under the lock. Cost about 1 ms per call each: poll at frame rate for
  the selected entity only.
- Clock: `sg_game_set_paused`, `sg_game_set_time_scale`, `sg_game_step(game, ticks)` exist; no rewind.
- To do: FFI in crates/agpu-sys + crates/agpu; a native panel `editor/animation` (call tree with weight bars,
  5 s weight history keyed by id + op, bone list with filter, pause / step / time scale); the skeleton overlay in
  the Scene view needs a hook from **scene** (a7c7f6d498ed78781): not asked yet.

## Item 5 / 6: not started. **export** (a2aaf252fa8fbdeeb) will hand over an Export command line + JSON progress
format to put behind a toolbar / palette command with a result panel: nothing received yet.

## Traps

- editor-rs is not tracked by git here: there is no diff to look at; files of other teammates change under you
  (scene edits shell.rs, scene_view.rs, main.rs): patch with exact-match replacements, never whole-file rewrites.
- A `--background` / `--script` run refuses prompts unless `--ask`.
- The lock can take minutes; put the time cap inside it (`lockf -k .build.lock perl -e 'alarm 110; exec @ARGV' cmd`).
- GPUI: key bindings (actions) are dispatched before `on_key_down` listeners; a key whose propagation is stopped
  never reaches the input method.
