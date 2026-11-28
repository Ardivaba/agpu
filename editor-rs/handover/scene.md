# Handover: teammate **scene** (Scene view, viewport input, gizmos; then the editor's frame-time work)

Tree state when written: builds (`cargo build -j 4 -p agpu-editor`), nothing of mine half-edited. If a later note at
the bottom says otherwise, trust the later note.

## 1. The "Scene view goes to 1 fps" report: what was measured (28 Nov, evening)

NOT reproduced as a steady state. What each part of a frame costs, measured with the per-section timers I added
(`crates/agpu-editor/src/perf.rs`, `Shell::perf`; script actions `perf-reset`, `perf`; `AGPU_PERF {json}` at quit) on
copies of examples/animation-playground with N soldiers (`node examples/animation-playground/tools/make-scene.mjs
--small N --out <copy>`, `models` symlinked), background window, M1 Pro. Mean ms per frame, game playing, Scene tab
in front, nothing selected, BEFORE my fixes:

| | N=10 (40 entities) | N=200 (230) | N=1000 (1030) |
|---|---|---|---|
| frame interval | 13.2 (77 fps) | 18.3 (57 fps) | 41.4 (24 fps) |
| sg_game_update + sg_game_render into the hidden-Game 128x72 offscreen view (needed: ticks only run in sg_game_render) | 5.0 | 5.5 | 6.5 |
| sg_game_render_view (Scene) | 4.1 | 4.8 | 8.8 (16 when nothing else syncs with the GPU) |
| sg_game_get_entity_poses, per call (was: all entities, every 30th frame; every 2nd with a selection) | 7-8 | 29-30 | 72-80 |
| my overlay build + upload (was: a collider wire per body, a transform lookup per entity) | 0.09 | 0.84 | 5.3 |
| building the panels' elements in render() | 0.27 | 0.73 | 2.3 |
| GPUI layout + paint after render() (+ wait) | 3.4 | 5.7 | 15.9 |
| inspector live readback (one entity selected; sg_game_dump_components + sg_game_get_scene_json, 4x a second), per round | 11-15 | 23 | 52-101 |

Ablations at N=1000: Game panel alone, Hierarchy closed: 22.6 ms a frame (GPU-bound; the player's own figure).
Scene in front: 38.9 ms (the scene is rendered twice: `sg_game_render_view` redoes animation, skinning and the whole
scene render for its view; engine confirmed). Game PAUSED, nothing rendering but the editor: 17.1 ms a frame, of which
14.7 ms is GPUI laying out and painting the Hierarchy's 1030 rows and 2.2 ms building them (0.15 + 1.5 ms with the
Hierarchy closed): the `list` widget in ui.rs is not virtualised. A hot reload of Soldier.gs: 3 frames of 80-150 ms.
Every run: 2 frames of 80-250 ms inside sg_game_update+render in the first seconds (physics kernels being adopted).

What the 1 fps reports most likely were (evidence, not proof):
- anim-game's "1 fps, game 1805 ms" was the FIRST played frame of a cold load (shot 3.4 s after Play, quit never ran),
  with the developer's editor and a cargo build running at the same time. Not a steady state.
- The developer's sessions: (a) before 19:12 the shipped scene.json had 1000 soldiers, so Scene in front = 24 fps at
  best plus 50-100 ms readback frames with a selection; (b) anim-game rewrote Code/*.gs and scene.json inside the
  shipped example at 19:15:55 and 19:18:10 while the developer had it open (each write hot-reloads their game; the
  log's "components: reloaded 4 type(s)" sits in the slow stretch); (c) teammates' scripted editors (mine included:
  1000-soldier runs at 19:14-19:22) were rendering on the same GPU at those minutes; (d) the old log lines
  ("assets: a N ms frame") measure the gap between frames, which is also long when macOS gives an occluded or
  inactive window no frames. To tell these apart next time, every frame whose own work is over 100 ms or that comes
  over 250 ms late now logs one line: `agpu-editor: slow frame at T s: ... this frame's own work N ms [section ms,
  ...]; M ms outside render() ...; window active: ..., panels: scene .. game .., selected .., playing ..`
  (`Perf::frame_end`). Read ~/Library/Logs/agpu-editor.log for those lines after the next real session.

## 2. What I changed for frame time (all in crates/agpu-editor/src/scene_view.rs unless said)

- Poses: only the selection's (at most 256), through the new non-blocking `sg_game_request_entity_poses` /
  `sg_game_poll_entity_poses` (engine added them 28 Nov; wrappers `Game::request_entity_poses` /
  `poll_entity_poses` in crates/agpu). Asked in `Shell::scene_prepare`, which runs BEFORE sg_game_update / render
  (hook in shell.rs `step`). Everything not selected is drawn where the document has it (`Entity::pose` cache).
- Overlay: no loop over all entities. Selection: boxes for the first 256, names for the first 12 ("N selected: names
  for the first 12" label), colliders for the first 32 selected only; markers for the nearest 48 entities without a
  mesh. `SceneView::index` (id -> entity) replaces linear searches; `read_document` is skipped during a gizmo drag
  (the drag bumps the scene revision every frame; it used to clone the document every frame).
- Swapchain resize of the Scene surface waits until the new size has held 4 frames (`pending_size`).
- `perf.rs`: section timers + the slow-frame line. Sections are set in shell.rs `Render::render` and `step`, and in
  scene_view.rs `scene_prepare` / `scene_draw`.
After (N=1000, nothing selected): my Scene-view CPU outside sg_game_render_view is under 0.1 ms a frame.
The async-pose numbers with a selection were being measured when this was written: see section 6.

## 3. What is NOT mine and still open (told to the owners)

- **inspector** (a73a252301cd8b57e): virtualise `list` in ui.rs (15-16 ms a frame at 1000 rows); `hierarchy_tree()`
  clones the cached 1030-item JSON every frame; the live readback (ops.rs `inspector_tick`: 52-101 ms a round at
  1000, 4x a second) should run before `self.step(window)`, use `Game::request_entity_poses` for transforms and a
  per-type / per-entity readback. I offered to do the list virtualisation if they are busy: no answer yet.
- **engine** (a113902917ac52e0e): a tick-only `sg_game_render` (or skipping animation / skinning when it already ran
  this game frame) so a hidden Game panel does not cost a second full scene render; then entity bounds,
  `sg_game_set_selected` + outline, pick depth (my change requests in CONTRACT.md).
- **anim-game** (adcfdf8a99f0945e2): now develops in a scratch copy, not in the shipped example.
- Not measured yet: plugin panels listing entities over the bus at 1000 (the hello plugins), the asset index on a
  big project, `sg_game_set_scene_json` of a 300 KB document (entity add / delete pushes the whole document), the
  layout save. Open the project vs the player: editor 0.95-1.6 s, player's own load 0.7-0.8 s of it.

## 4. The Scene view itself (done earlier; details in PROGRESS.md, "The Scene view")

Files: scene_view.rs, gizmo.rs, camera.rs, math.rs, native_input.rs, perf.rs; FFI in crates/agpu-sys/src/lib.rs and
crates/agpu/src/lib.rs; hooks in shell.rs (`scene` and `perf` fields, `step`, commands / run_command /
script_action / report, toolbar chips, `typed_command`), docks.rs (`view_body`: the two panels), layout.rs (Scene is
the first tab of the Game's dock). Two panels: Scene = `sg_game_render_view` + overlay, Game = `sg_game_render`.
Decisions and why: PROGRESS.md. Traps:
- ticks only run inside `sg_game_render`; `sg_game_set_editor_camera` only works in edit mode: not used.
- gizmo drags start from the DOCUMENT's transform, not the live pose (else a running game's positions get saved).
- macOS has no `timeout`: use `perl -e 'alarm shift; exec @ARGV' SECONDS command...` inside the lock.
- tools/shoot.py kills the editor 8 s after its last screenshot: the script's `quit` must come before that.
- the scratchpad is shared by all teammates: use your own subfolder (another agent overwrote my run.sh once).
- never test gizmo drags on a shipped example (they write scene.json): use a copy.
- real pointer / keyboard delivery by AppKit was never exercised (scripts inject NSEvents into the view's methods).

## 5. How to verify (from editor-rs/, each under the lock; scripts in handover/scene-tools/)

The scripts use my scratch folder `.../scratchpad/scene-team` (variable T inside them): change T if it was wiped.
Fixtures: `proj/` = copy of examples/polyglot-editor (Code + scene.json; `scene.orig.json` beside it to restore),
`anim10|200|1000/` = project.json + Code + `models` symlink + `make-scene.mjs --small N --out`.
- Gizmo regression (expects document = live after each step, and SAME at the end):
  `run.sh regress 3 "0.8:command:scene.camera 5 4 9 0 1 0;0.9:pause;1:select:2;2:gizmo-drag:x:100,0;3.5:scene-state;3.7:click-entity:4:shift;4.2:command:scene.rotate 0 90 0;4.6:scene-state;4.8:command:editor.undo;5:command:editor.undo;5.4:scene-state;5.6:quit"; cmp scene.orig.json proj/scene.json`
- Frame time: `perf.sh NAME <project> "7:perf-reset;13:quit" 9` prints each section's mean / p99 / max / frames over
  50 ms. With a selection: add `7.2:select:100`. Ablations: `command:view.close.editor/hierarchy`,
  `command:scene.mode game`, `pause`.
- Screenshots of the Scene view work: editor-rs/shots/scene-*.png (listed in PROGRESS.md).

## 6. Later notes (newest last)

