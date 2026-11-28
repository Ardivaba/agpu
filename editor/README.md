# A&GPU World Editor

The current frontend is the **[RmlUi Game Builder](GAME_BUILDER.md)**: run
`editor/launch-rml.ps1` or the **Palm Island Builder - RmlUi** shortcut.
It opens fullscreen with Select, Move, Rotate, Scale and Place tools, contextual Synty assets,
optional saving and recording of the game plus UI. Its controls are documented
in that guide; Tab toggles cursor/FPS interaction and F toggles flight.

The documentation below describes the preserved **Dear ImGui fallback**, launched
with `editor/launch.ps1` / **Palm Island Editor**. Its controls differ.
The fallback checkpoint is tag `editor-imgui-fallback-2026-11-09`, commit
`974082facd0f4768ff01486d3894228777326a16`. Both frontends share the native renderer,
asset catalog and authoring document.

## Dear ImGui fallback

A standalone scene editor for Palm Island and the owned Synty library. The interface
runs on the CPU using Dear ImGui/Win32 and D3D11. A transparent DirectComposition
layer draws movable tools above the full-window native Vulkan game renderer.
Object edits update scene data; moving a chair does not rebuild GPU# gameplay
shaders. The controls use sprites from the owned Synty INTERFACE Modern Menus pack.

## Open the island

Run `editor/launch.ps1`, or use the **Palm Island Editor** desktop shortcut.
Create the shortcut with `editor/create-shortcut.ps1`.

The launcher opens `examples/palm-island/project.json`. Pass `-Project PATH`
to open another native project and `-Build` to rebuild the editor first. The native
runtime must already be built. On this workstation the launcher uses
`C:/w/gsc-skin/gsc.exe` when `SGPU_GSC` is unset; an explicitly configured compiler
takes precedence. Palm Island requires the compiler with skinned joint support.

## Navigation and editing

| Action | Control |
| --- | --- |
| Fullscreen / restore window | F11 |
| Player control / editor tools | Tab during Play |
| Show / hide tools | Tab in Edit |
| Asset palette | Q (outside RMB flight) |
| Fly | Hold right mouse, then WASD; Q/E down/up; Shift faster |
| Adjust flight speed | Mouse wheel |
| Orbit selection | Alt + left mouse |
| Pan | Middle mouse |
| Frame selection | F or Focus |
| Move / rotate / scale | W / E / R and the axis handles |
| Add/remove selection | Ctrl + click |
| Duplicate | Ctrl + D |
| Delete | Delete |
| Undo / redo | Ctrl + Z / Ctrl + Y or Ctrl + Shift + Z |
| Save | Ctrl + S or Save changes |
| Ground selection | End |
| Cancel placement / release mouse | Escape |

The hierarchy groups objects by their authored names. Search for a room, prop or
section. **Select assemblies** picks linked source pieces together. Right-click an
object for focus, whole-assembly selection, visibility, locking and deletion.
Locked objects cannot be moved or deleted accidentally.

The inspector edits transforms, appearance, physics and existing gameplay component
properties. World/local axes and snapping are available in the toolbar. Component
aware transforms keep measured door hinges and window planes aligned with meshes;
unsupported operations, such as tilting a scripted door, report an error and leave
the selection unchanged.

The game always fills the window. Move, resize, collapse or close the tool panels;
their layout is saved locally. The gear menu changes UI size and resets the layout.
Text and controls follow Windows display scaling without shrinking the game.

## Place Synty assets

The library combines the project's imported catalog with the shared owned asset
catalog in `tools/synty-assets/`. Filter by name, pack or type and star
frequently used pieces. Thumbnails are rendered from the real imported models in
background jobs and cached per project.

Double-click an imported asset or choose **Place in scene**, then click a supporting
surface. A translucent model previews the exact placement. Auto mounting detects
walls, floors and ceilings; walls keep the model upright and put its measured
backing face against the surface. Set rotation, scale, gap, root burial and physics
before placement. The front-axis override handles differently authored models.
Mouse wheel rotates the preview, positive burial sinks roots, Shift repeats and
Escape cancels.

For a wall clock: enter Play, walk into a room, press Q and search **Clock**. Choose
the imported Office clock, double-click it, aim at the wall and click. Tab returns
to player control. You can move or undo the clock while the game keeps running.
Only Save persists the deliberate scene changes.

Physics options are none, static and dynamic. Multipart dynamic assets have one
body and linked visual pieces. Existing scripted furniture and doors can be
duplicated as assemblies to preserve their behavior and remap their references.
Replacing an asset preserves its transform and supporting height, and refuses
assemblies with gameplay wiring that replacement would break.

Disable the imported-only filter to browse other owned packs. Select one and choose
**Import to project**. Import requests queue ahead of thumbnail work. Palm Island's
importer converts the original FBX and textures using the shared pack metadata.
Archive-only source packs must be extracted before import. No custom substitute
is created for a missing Synty asset.

## Preview the game

**Edit** keeps gameplay physics stopped while the native renderer previews the
scene. **Walk** provides ground-following navigation. **Play** starts the island
from the editor camera using the island's real player controller. Tab switches
between controlling the player and using the builder cursor while simulation
continues. Placing, deleting, moving and undoing objects updates the live world
without resetting the player or unrelated physics bodies. Pause and single-step
remain available. Stop keeps intentional scene edits and discards runtime movement;
applying selected simulated transforms is an explicit action and can be undone.

Placement rays follow the actual rendered player camera. The preview shows the
selected Synty model as translucent geometry with its exact placement rotation.
Preview models have no physics, do not block selection, and never enter the saved
scene or undo history.

Day/night preview uses Palm Island's existing lighting controller. Camera, panel
sizes, navigation preferences and favorites are local editor preferences rather
than authored scene changes.

## Saving and rebuilding

Three files have different responsibilities:

| File beside the project | Purpose |
| --- | --- |
| `scene.generated.json` | Clean output of the procedural island generator |
| `editor.scene.json` | Intentional additions, removals, transforms and property edits |
| `scene.json` | Materialized scene read by the game |

Save writes the edit layer and materialized scene atomically with backups. Closing
a dirty editor asks whether to save, discard the session, or keep editing. Play
snapshots never replace the authoring layer.

Rebuild the island with `node examples/palm-island/tools/build-island.mjs`.
It reapplies saved edits using persistent identities and remaps known entity
references when generated numeric IDs change. If both the generator and editor
changed the same value, the editor shows a conflict instead of silently overwriting
it. Review the conflicting entries; accepting generated values archives the original
layer, retains compatible edits, and requires a subsequent Save. External edits to
scene files are detected before saving.

The document API's `saveAs()` exports a layer without changing the active project's
save destination. The normal project always opens its own `editor.scene.json`.

## Build and verification

```powershell
node build.mjs
node editor/build.mjs
node editor/tests/run-document.mjs
node editor/tests/run-assets.mjs
node editor/tests/integration.mjs
node editor/tests/viewport_smoke.mjs --input
```

The integration test launches the actual editor against a disposable native scene
under `build/editor/`; it exercises asset placement, transforms, duplication,
undo/redo, saving, reopening, play isolation and generator merging. It records UI
and native viewport screenshots and checks Vulkan validation. It never saves Palm
Island. Tests and build outputs stay outside tracked source content.

The viewport harness tests actual Win32 picking and move/rotate/scale handle events,
collider synchronization, locked deletion, day/night and play/stop restoration.
Live Play checks verify that placement, deletion and undo preserve the player
camera and an unrelated falling body, including immediate collider queries while
paused and continued physics afterward. Translucent model previews remain outside
serialization and do not block picking or physics rays. The harness also requires
zero Vulkan validation errors and unchanged shader-cache timestamps during edits.

For reproducible visual checks:

```powershell
build/sgpu-editor.exe --project examples/palm-island/project.json `
  --frames 120 --validation --screenshot build/editor/ui.png `
  --viewport-screenshot build/editor/viewport.png `
  --report build/editor/report.json
```

`--automation FILE` accepts an array of frame-indexed actions. See
`tests/integration.mjs` for examples. Bounded runs count frames after the viewport
is ready. Reports include runtime errors, validation errors, authoring state,
selection, camera, mode and screenshot status.

## Source map

| File | Responsibility |
| --- | --- |
| `main.cpp` | Composition overlay, input, preferences and automation |
| `editor_panels.h` | Floating hierarchy, inspector and asset palette |
| `editor_icons.h`, `editor_skin.h` | Synty sprite skin, icons and shared controls |
| `editor_viewport.*` | Vulkan child window, native worker, camera, picking and gizmos |
| `editor_document.*` | Authoring document, atomic transforms, undo, persistence and conflicts |
| `editor_assets.*` | Catalog browsing, placement, replacement, favorites and background jobs |
| `tools/asset-worker.mjs` | Native thumbnails and owned source import |
| `tools/authoring.mjs` | Generator-side edit-layer application |

All native context calls belong to the viewport worker thread. The UI owns the
authoring document and queues copies for runtime synchronization. Ordinary
transforms use live setters; structural edits update scene data and colliders.
GPU gameplay source remains in the project's `Code` directory. Vendor sources
and licensing are documented in `third_party/README.md`.
