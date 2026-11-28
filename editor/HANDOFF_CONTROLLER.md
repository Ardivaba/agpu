# Dedicated editor controller and context transforms

`EditorMode::Build` renders the native island while editor-owned navigation uses
the authored collision world. It does not start gameplay callbacks or forward raw
keys/mouse buttons to gameplay. `Play` remains explicit Test Game; the legacy
viewport default remains Edit, and the new frontend explicitly enters Build.

`editor_controller.h/.cpp` contains no UI, Win32, ImGui, RmlUi or scene-document
dependency. Its action input is forward/right/vertical, look degrees, jump and run.
`EditorNavigation::Walk` applies gravity, floor snap, slope limits, wall sliding,
head clearance and 0.32m steps. `Fly` permits collision-free navigation. A standing
human envelope uses seven overlapping sphere sweeps, with conservative interior
radii covering the gaps between sample centers. No controller state is authored
into the scene.

The viewport owns the controller on its native worker. The frontend can use
`setControllerInput`, or the embedded native window translates captured raw mouse
movement and WASD/Shift/Space/Ctrl into the same actions. `releaseMouse` clears held
actions and any explicit-input override. Raw relative mouse input keeps cursor
recentering warps out of camera look. Capture should occur after UI mouse-up;
capturing inside an active UI click can immediately lose capture to the UI backend.

`sg_game_raycast_batch` runs rays and sphere casts in batches of at most 64 GPU
requests. Its query command uploads requests, dispatches and copies results in one
submission, using persistent readback storage. Queries run on the native worker,
never as a separate UI roundtrip for each ray. The controller predicts its usual
movement/floor/step requests together, then consumes cached results. Unexpected
contact paths can issue another batch. It avoids fixed substeps that multiply
readback stalls during a delayed frame. Grounded idle does no collision work until
an authored collider change invalidates support.

Performance APIs: `controllerQueryBatches`, `controllerQuerySeconds`, and
`controllerMilliseconds` (the latest controller update). Native render timing uses
`renderedFrames`, `renderSeconds`, `frameMilliseconds` and `maxFrameMilliseconds`.

## Context Move API

- `pickEntity(x,y)` returns the exact GPU-picked entity ID.
- `previewTransforms(...)` coalesces renderer-only per-entity transforms, including
  independent partial updates. It never edits the document, undo history or bodies.
- `clearTransformPreview()` restores current document poses. Cancel by calling it;
  commit by checkpointing and applying document transforms, synchronizing, then
  clearing. Collider changes occur only on the authored commit.
- Build does not run the legacy LMB gizmo interaction. The host owns Walk/Move/Place.

## Collision coverage and tests

Palm Island's ground is mesh collider entity 15170. All 59 PalmDoor and 53
PalmWindow entities have bodies. Decorative floor tiles and trim rely on their
underlying structural slabs; adding colliders to every visual tile is unnecessary.
Build uses these physical bodies directly, while the game's FlatWalker also uses
Scene.Trace and PalmDoor/PalmWindow/PalmLift helpers. Build does not run lifts,
swimming, door interaction or vehicle mounting; those remain Test Game behaviors.

`node editor/tests/run-controller.mjs` verifies deterministic grounding,
walk speed, closed door/wall sliding, jump/landing, ceiling clearance, stairs,
oversized-step refusal and fly. It requires zero query batches across 120 grounded
idle frames and exactly one batch per frame for ordinary flat walking.

The actual GPU viewport harness additionally verifies Build stairs, door collision,
low-ceiling jumping, fly, gameplay-key isolation, transient Move preview/cancel,
and collider updates on commit, alongside the existing live Play tests. Fixtures
are in-memory only; project assets and authored scenes are not modified.

`node editor/tests/run-controller-perf.mjs` renders the full Palm Island at
3024×1759, warms the controller and measures 180 idle frames with 60Hz pacing. The
verified result was 60.005 FPS, 16.670ms mean / 19.766ms maximum over the last 120
completion intervals, 7.009ms GPU, zero controller query batches during measurement,
and zero Vulkan validation errors. This is the native viewport benchmark; frontend
composition and interaction are verified separately. Report output is ignored
`build/editor/controller-perf.json`.
