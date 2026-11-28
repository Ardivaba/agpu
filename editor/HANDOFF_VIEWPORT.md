# Native viewport implementation and validation

`editor_viewport.h/.cpp` owns the Win32 Vulkan child and a dedicated native context
thread. Every sgpu API call, including load, render, pick, screenshot and shutdown,
runs on that context thread. The CPU document, input and camera stay on the UI
thread. Initial loading is asynchronous and placement previews use a cached
asynchronous ray query (`surfaceAtAsync`); committed placement uses `surfaceAt`.

The viewport renders the actual complete Palm Island pipeline, including ocean,
night illumination, volumetrics and post-processing. Edit mode explicitly permits
only SyntyLights and SyntyVolumetrics visual callbacks; gameplay and physics
simulation remain off. The native scene module mirrors the editor camera into the
GPU Camera.Main buffer before preview callbacks, so reflections and light binning
use the same camera as the rendered scene. Full-render edit overlays include gizmo
handles. Day/night does not rewrite the authored document.

Transforms and component property changes synchronize incrementally. Structural
changes replace scene data, preserving compiled programs. Bounds refresh when mesh
definitions change. Scene-authored collider changes synchronize before queries and
on gizmo release. Grouped gizmos, placement and grounding use atomic document
transforms; grounding keeps the group's relative heights. Locked objects are
excluded from transformations and deletion. Native child shortcuts include
Ctrl+Shift+Z redo; movement keys take precedence while flying. RMB look recenters
the pointer continuously and restores it on release/focus loss.

Play starts the FlatWalker from the edit camera using live property values (the
bootstrap-only initialization API cannot be used after frames have run). Stop
restores the authored scene; selected runtime transforms can be explicitly applied
through the document's component-aware transformation path. Runtime scene state is
never automatically saved into the authoring layer.

Live authoring now continues in Play. Player mouse capture is separate from Play:
`setPlayerControl(false)` / `releaseMouse()` releases control without stopping
simulation. Tab, Q and Escape are reserved for the host when `builderEnabled` is
true; F11 is always reserved. While placing, LMB does not reach gameplay input.
The host subclasses the child for overlay hit testing, then calls the original
viewport procedure for world interaction.

Structural author edits merge unchanged TRS fields from the runtime snapshot;
the component rebuild preserves State/Local/Buffer by ID and ordinal. Native
`sg_game_patch_scene_physics` changes only affected body slots, retaining unrelated
velocities and state. Removed editor slots can be reused without conflicting with
GPU allocation. Mesh collider data is deduplicated by geometry hash. Authoring
patches mark broadphase queries dirty so paused Play placement queries see changes
immediately. Ordinary edits never call reset or compile shaders.

`sg_game_get_render_camera` uses three timeline-fenced readback slots to expose
the last completed GPU camera without waiting. Play rays use that actual view,
position and field of view. `previewAsset` renders the exact multipart GLB geometry
with a translucent override. Its bodyless live entities are unpickable, survive
author scene reloads, and remain outside serialization. `clearPreview` releases
the transient mesh/entity resources. Preview pose changes reuse loaded geometry.

Selected objects in Play use their live GPU poses for bounds, pivot and local axes.
`sg_game_get_entity_poses` performs one sparse readback containing only the selected
64-byte instance records, using reusable staging memory. The UI consumes a cached
result and refreshes the drag baseline on click. Selecting or clicking a handle
does not write runtime movement to the document; the first deliberate transform
creates the undo checkpoint. Grounding and cursor placement use the same live pose.

UI elapsed time accumulates while a native frame is pending, then is submitted
once to the game; the native engine retains its catch-up limit. Unchanged child
window rectangles and visibility do not issue Win32 resize/show calls.
`renderedFrames` includes paused renders, `renderSeconds` measures worker render
work, and `frameMilliseconds` / `maxFrameMilliseconds` measure the last 120 frame
completion intervals, including UI/queue delays rather than only GPU timings.

## Verification

Build runtime with `node build.mjs`, then editor with
`node editor/build.mjs`.

Run `node editor/tests/viewport_smoke.mjs --input` for a hidden Win32 Vulkan
child and actual window-message interaction. Omit `--input` for headless rendering.
The test modifies only its in-memory scene; screenshots and report go to ignored
`build/editor-viewport-input` or `editor-viewport-smoke`.

Verified on the full Palm Island scene:
- Full day/night captures; Play spawn and Stop restoration.
- Live property-coupled lamp translation.
- Actual center-pixel picking, and move/rotate/scale handle drags through Win32.
- Authored collider hit and collision update after an object moves.
- Locked deletion preserves the object.
- Zero Vulkan validation errors and no native runtime errors.
- Shader cache timestamps are compared before/after ordinary editing operations.
- Live Play placement/deletion/undo retain the camera and an unrelated falling
  body's pose; collider queries work while paused and falling resumes afterward.
- Translucent model previews remain outside document/runtime serialization and
  allow pixel picking and physics rays to reach the object behind them.
- Captured W input moves the real player, Escape does not stop Play, and child
  Delete refuses objects referenced from outside the selected assembly.
- A moving/rotating physics probe uses its live pose as the gizmo baseline;
  clicking its handle without moving does not author motion, while dragging
  retains its simulated height and changes the intended position.

Use the compiler configured by SGPU_GSC. The existing Palm Island launcher uses
`C:/w/gsc-skin/gsc.exe`; the old installed build/gsharp compiler lacks
SkinnedModelRenderer.ReleaseJoints. The smoke runner honors SGPU_GSC and otherwise
matches that existing launcher when the compiler is available.

C++ include trap: use `-iquote third_party/cjson` and `-iquote` for stb;
their VERSION files shadow C++ `<version>` on case-insensitive Windows.
