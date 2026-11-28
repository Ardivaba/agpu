# A&GPU Game Builder

The RmlUi builder opens Palm Island fullscreen, with the native Vulkan game filling
the window and a compact Synty-styled tool strip at the top left. Walk around,
move objects and place owned Synty assets directly in the scene. The contextual
palette and optional properties panel open when needed. Scene edits stay in the
session until explicitly saved.

## Launch

```powershell
editor/launch-rml.ps1
# Rebuild the frontend first:
editor/launch-rml.ps1 -Build
# Create its separate desktop shortcut:
editor/create-rml-shortcut.ps1
```

The shortcut is **Palm Island Builder - RmlUi**. The launcher runs
`build/sgpu-builder.exe` with
`examples/palm-island/project.json`; `-Project PATH` opens another native
project. Build the native runtime first with `node build.mjs` if needed.
The frontend build is `node editor/build-game.mjs`. It bootstraps pinned
RmlUi and FreeType sources into the ignored `.toolchain/` directory using
the existing Zig toolchain. See [renderer integration](rmlui/README.md).

Palm Island needs a GPU# compiler with skinned-joint support. The launcher respects
`SGPU_GSC`; when unset on this workstation, it uses `C:/w/gsc-skin/gsc.exe` if present.

## Controls

These are the RmlUi controls, not the older ImGui editor's gizmo shortcuts.
Tool shortcuts operate while controlling the world; text fields keep normal text
input while panels are open. Escape, Ctrl+Shift+R and Ctrl+Enter remain available
with panels open. Tab closes an open panel and returns directly to FPS control.
No function keys are required.

| Action | Control |
| --- | --- |
| Look / move | Mouse / WASD |
| Run | Hold Shift |
| Jump while walking | Space |
| Fly up / down | Space / Ctrl |
| Toggle FPS interaction / cursor with transform gizmos | Tab |
| Select / Move / Rotate / Scale / Place tool | 1 / 2 / 3 / 4 / 5 |
| Change world selection | Shift+click: crosshair in FPS, pointer in cursor mode |
| Preview the object that will be selected | Hold Shift; eligible objects highlight in gold |
| Open assets for the aimed surface | Q |
| Quick asset search at the pointer/crosshair | Shift+right-click |
| Toggle Surface / Free carry | B |
| Toggle walking / flight | F |
| Open advanced object properties | I |
| Open lighting tools / edit the selected light | L or the bulb button |
| Cancel placement or transforms, release the mouse; close a panel; otherwise open Options | Escape |
| Toggle fullscreen | Ctrl+Enter |
| Start / stop video recording | Ctrl+Shift+R |
| Save deliberate scene edits | Ctrl+S, or Save in the released-cursor strip |
| Undo / redo | Ctrl+Z / Ctrl+Y or Ctrl+Shift+Z |

**Build** is the default. Its authoring controller walks, jumps, handles steps and
collides against native scene geometry while gameplay simulation is stopped.
Walking is independent of the active tool. In FPS interaction, walk and look with
the normal controls; in cursor mode, hold the right mouse button to look and move.
**Test game** in Options starts the project's gameplay simulation;
toggle it off to return to Build and edit. Options also provides day/night preview.

## Place an object

1. Aim at a supporting surface, select **Place** with 5, and click. Q also opens
   the palette for the surface you are aiming at.
2. Search by name or filter by pack/type. The cards use actual model thumbnails
   and catalog dimensions. Choosing an owned source asset imports it in the background.
3. Click a card once to close the palette and arm its model preview.
   Aim where it belongs and click to place. Alternatively, drag the card into the
   scene: the palette hides, the model follows the pointer, and releasing places it.
4. In FPS interaction, rotate the preview with the wheel; Ctrl+wheel changes its
   uniform scale. In cursor mode, aim the preview with the pointer and use the
   inspection fields for rotation/scale. Escape cancels without creating an object.
   Each placement selects the newly created assembly for immediate manipulation.

In the full Q palette, **Shift-click** a card to inspect it without immediately arming placement. The
details pane offers dimensions, rotation, uniform scale, surface gap and physics
(none, static or dynamic), followed by **Place object**. Suitable owned source
assets can be imported from this pane; import and thumbnail work run in the
background. A missing Synty asset should be acquired rather than replaced with
an invented prop.

Auto mounting uses the actual hit point and surface normal. Floors support the
model's bottom, walls support its back and keep it upright, and ceilings support
its upper extent. The translucent preview and committed object use the same pose
calculation. For example, search **Clock**, select the imported Office clock,
aim at a wall and place it; its back faces the wall with the configured clearance.

**Shift+right-click** opens a compact search palette beside the pointer or
crosshair. Type several words or abbreviated letter sequences to find assets;
closer matches rank first. Click a result to arm it or drag it onto the scene.
Completing or cancelling quick placement returns to Select. The placed object
stays selected, and subsequent clicks do not open the full asset browser.
While dragging, the model preview follows delivered pointer coordinates even if
remote input leaves the desktop cursor position unchanged.
Button-down coordinates also update the UI hit target, so dragging does not
depend on receiving a separate mouse-move event before pressing a card.
Holding Shift while choosing a quick-search result still starts placement. Quick
search never opens the full browser automatically. Source-only results import in
the background; if you release before import finishes, aim and click once the
preview appears. Escape cancels placement even while the import is running.

## Select, transform and inspect

**Shift+click** selects the object under the crosshair in FPS interaction, or under
the pointer in cursor mode. Its highlight and name identify the selection.
Holding Shift previews the eligible assembly in gold before clicking, without
changing the current selection. Locked terrain is excluded from the preview.
Hover and click use the same current rendered ID buffer. Hover continues during
camera motion. Cursor selection uses the position at button-down, so moving the
pointer before the next editor tick cannot change which object that click selects.
Only assembly membership is cached, with invalidation whenever the document changes.
Selection stays fixed while you look around, change tools or click somewhere else.
An explicit choice in the advanced object list can also change selection, and
creating or duplicating an object selects the new result.
Linked pieces form one selected assembly. Terrain and locked objects cannot be
transformed.

**Tab** switches between FPS interaction and cursor/gizmo interaction. It does not
change the selected tool. Use 1 for Select, 2 for Move, 3 for Rotate, 4 for Scale
and 5 for Place.

In FPS interaction:

- **Move:** hold left click to carry the selected assembly while walking and aiming.
  The wheel adjusts distance, Shift+wheel rotates, and Ctrl+wheel scales about the
  assembly pivot. Release to set it down; Escape restores the original transform.
- **Rotate:** left-drag to rotate the selected assembly in place and release to
  apply. The camera stays still during the drag. The wheel also adjusts rotation
  while holding left click; Escape cancels it.
- **Scale:** left-drag to scale the selection in place and release to apply. The
  wheel also adjusts scale while holding left click; Escape cancels it.

In cursor mode, drag the X/Y/Z handles for the active Move, Rotate or Scale tool.
Hold the right mouse button to look and walk, then release it to use the handles
again. Shift+click still explicitly changes selection; ordinary handle interaction
does not pick another object behind the gizmo.

Gizmo movement is continuous by default. Hold Ctrl while dragging to snap movement
to 0.25 m, rotation to 15 degrees, or scale to 0.1 steps. The center handle moves in
the screen plane, freely rotates, or scales uniformly for the respective tool.
Escape cancels a gizmo drag. Hold Alt for finer camera look sensitivity.
Tab resets the mouse-motion baseline. Escape always releases FPS capture, and
switching to another application cancels active drags and leaves the cursor free.
Absolute remote pointers are decoded without recentering the desktop cursor;
continuous unlimited look requires relative-pointer support in the remote client.

With FPS Move active, **Surface** (B) changes carrying from free distance to
following the aimed ground or wall. The builder measures the original assembly's
supporting surface and preserves its signed offset: a wall gap stays a gap, and
buried roots stay buried. The full assembly aligns to the new surface normal,
including a perpendicular wall. Shift+wheel twists about that normal; Ctrl+wheel
scales while maintaining the measured offset. The ray ignores the carried assembly.
Doors and window collision planes remain upright, following wall direction in yaw
instead of tilting. Lift assemblies retain their orientation and scale. These
constraints apply during preview so release commits the pose shown on screen.
If the aim misses all supporting surfaces, the last preview stays visible while
holding. Releasing without a surface cancels the move and restores the original
pose. Escape also restores the original pose.
Surface is off by default and only changes FPS Move; cursor gizmos remain free.

I opens advanced object properties for the current selection. Search the paginated
scene list, edit position/rotation/scale, or duplicate/delete the selected object.
Apply commits a transform to the document. Unsupported scripted transforms and
deletions that would break external references report an error. Close the panel
with its control or Escape to return to walking.

**L** or the toolbar bulb opens dedicated lighting tools in projects with the
Synty lighting system. Choose Point or Spot, Warm/White/Cool, brightness and reach.
**Place** closes the panel and previews a bulb at the aimed surface; click to
create it or Escape to cancel. Spotlights include a direction guide.
Select a prop first to **Attach** a light, with a named target and adjustable local
offset. Attached lights follow the prop's authored rotation and scale.
Nearby bulb markers appear while working with lights or holding Shift, so lights
without meshes can be selected. Batched visibility checks exclude markers behind
colliders from picking; the selected handle remains visible during its own edits.
Select a light and press L to adjust it, then
Apply. Fine tuning exposes RGB color, aim, offset, source radius, shadows and
night-only behavior. Detach retains world position and direction.
Created lights and attachment settings use the normal optional scene save.
Spotlight aim follows authored parent rotations. During gameplay simulation,
attached light positions follow moving parents, but spotlight aim currently stays
in world space if physics spins the parent.

## Save only what you intend to keep

Placement and movement update the live native scene without compiling gameplay
shaders. They also enter document undo history. They do not automatically rewrite
the island files. Save commits a pending transform preview and persists deliberate
changes; exiting with unsaved changes offers Save, Discard and Keep editing.
Simulated movement during Test game does not
become an authored transform merely by saving.

| Project file | Responsibility |
| --- | --- |
| `scene.generated.json` | Procedural generator baseline |
| `editor.scene.json` | Saved authoring additions, removals and changes |
| `scene.json` | Materialized scene loaded by the native runtime |

Saved edits survive `node examples/palm-island/tools/build-island.mjs`.
Persistence detects external file changes and generator conflicts instead of
silently overwriting them. Save failures remain visible and prevent Save-and-exit.
The existing document API and ImGui fallback expose the detailed conflict review
workflow; the RmlUi frontend currently reports those conflicts rather than exposing
that full resolver. See [saving and rebuilding](README.md#saving-and-rebuilding).

## Record game and UI

Ctrl+Shift+R or the Record button starts/stops a video of the complete builder window,
including the native game and RmlUi overlay. Choose quality in Options before
starting:

| Preset | Maximum size | Frame rate | Target video bitrate |
| --- | --- | --- | --- |
| Compact | 1920 x 1080 | 30 fps | 6 Mbps |
| High | 1920 x 1080 | 60 fps | 12 Mbps |

Recording is video-only. Files go to the Windows **Videos/A&GPU** folder, with
project-local `.sgpu/recordings` as the fallback. **Open recordings** opens that
folder. The elapsed indicator remains visible while walking. Stopping shows
**Finishing** until the MP4 is flushed; exiting also waits for this finalization.
Existing recordings are never overwritten.

Capture targets this window through Windows.Graphics.Capture, so an application
covering it does not replace the recorded picture. A minimized window may stop
supplying new frames. Hardware H.264 encoding is preferred, with hardware/CPU
fallbacks when needed. At the target bitrate, Compact is roughly 45 MB/minute and
High 90 MB/minute; static views can be much smaller. See [recording details and
tests](RECORDING.md).

## Implementation and verification

| Source | Role |
| --- | --- |
| `game_editor.cpp` | RmlUi host, input routing, contextual tools, automation |
| `ui/editor.rml`, `ui/editor.rcss` | Retained layout, responsive styling and state classes |
| `rmlui/renderer.*`, `rmlui/capture.*` | D3D11 UI rendering and composed screenshots |
| `editor_viewport.*`, `editor_controller.*` | Vulkan child, native worker and Build navigation |
| `editor_pointer.h` | Shared relative/absolute motion decoding and capture baselines |
| `editor_document.*`, `tools/authoring.mjs` | Undo, persistence and generated-scene merging |
| `editor_lights.*` | Point/spot editing, parent-local attachments and validation |
| `editor_assets.*`, `tools/asset-worker.mjs` | Synty catalog, surface placement, imports and thumbnails |
| `recording.*` | Asynchronous window recording and MP4 finalization |

RmlUi runs on the CPU and renders through D3D11/DirectComposition above the Vulkan
child. Opening tools does not resize the game surface. The UI uses owned Synty
Modern Menus sprites and the pinned Lucide icon font; asset provenance stays in
`assets/modern-menus/manifest.json`. The [UI contract](ui/README.md) documents
actions and responsive layouts, including 200% DPI on small windows.

```powershell
node editor/rmlui/tests/run.mjs
node editor/rmlui/tests/run.mjs --ui
node editor/tests/run-document.mjs
node editor/tests/run-assets.mjs
node editor/tests/run-controller.mjs
node editor/tests/run-lights.mjs
node editor/tests/run-builder-math.mjs
node editor/tests/run-pointer.mjs
node editor/tests/builder-surface.mjs
node editor/tests/builder-door-surface.mjs
node editor/tests/builder-door-surface.mjs --wall
node editor/tests/builder-hover.mjs
node editor/tests/builder-drag-preview.mjs
node editor/tests/builder-drag-preview.mjs --window-events
node editor/tests/builder-drag-preview.mjs --window-events --cursor
node editor/tests/builder-island-interaction.mjs
node editor/tests/builder-quick-workflow.mjs
node editor/tests/builder-selection-preview.mjs
node editor/tests/builder-lights.mjs
node editor/tests/builder-integration.mjs
node editor/tests/viewport_smoke.mjs --input
node editor/tests/run-recording.mjs
```

For real pointer/keyboard regression coverage, prepare a disposable fixture with
`node editor/tests/builder-integration.mjs --prepare-only`, then pass its
printed directory to `editor/tests/run-builder-drag.ps1 -FixtureDirectory PATH`.
This test shows its own window and drives the pointer: asset drag/drop, Shift-click
selection, FPS rotation without camera drift, scaling, Tab cursor switching, and
ordinary clicks preserving selection. Avoid using the pointer during this test.
Pass `-QuickPalette` to exercise real Shift+right-click, fuzzy `clok` search and
dragging out of the compact menu with Shift still held. It checks ten Tab cycles,
800 injected absolute movements, 480 stationary echoes, 200 one-count relative
movements, Escape and real application focus loss. These exercise Windows input;
they do not substitute for testing the particular Mac remote client.
The drag-preview test sends pointer events without moving the desktop
cursor and checks pixels in the rendered ghost at two positions before release.
Quick-workflow coverage includes same-frame release, cancellation before the drag
is processed, real owned-source imports, release-before-ready, cancellation and
import failure. Selection-preview coverage uses GPU picking in both FPS and
cursor modes and checks that hover never changes the current selection.

Hover coverage checks actual rendered glyph bounds for every toolbar tooltip,
including nested recording text, and captures all 13 labels over the native scene
at the workstation's display scaling. Surface coverage checks generic burial,
90/180-degree wall changes, upright orientation, undo and preview cancellation.
The light frontend test uses Palm Island without saving, covers preview/create,
invalid input, Apply, attachment, detach/undo, parent movement and cancellation,
and verifies that neither the authored scene nor its authoring layer changed on
disk. The viewport test also checks batched marker visibility, occluding walls,
mounting tolerances and cache invalidation after movement and undo.

The November 9 checkpoint passed these real input checks, native Move/Rotate/Scale
gizmo checks, and save/reopen integration with zero Vulkan validation errors. Palm
Island at 2400 by 1500 measured 16.665 ms per frame, with 0.195 ms of UI work. Its
composed recording was H.264, 1728 by 1080 at 30 fps: 3.72 MB for 6.83 seconds.
These are measurements from this workstation, not performance guarantees.

The RmlUi rendering tests use CPU WARP. Builder integration launches the real
binary on a disposable scene, places a Synty clock, exercises undo/redo/save/reopen,
and captures the composed result. Recording tests create their own window and
verify video properties and capture under occlusion. Run native GPU tests one at
a time. Generated reports, images, videos and binaries belong under ignored build
directories, not source control.

Input regressions to preserve: quick search always chooses a card even with Shift
held; source imports never route into the full browser; thumbnail refreshes cannot
replace a pressed card; a completed or canceled quick gesture returns to Select.
The host owns the press-distance/release lifecycle, including events delivered in
one frame and focus loss before release. RmlUi's pressed state must be cleared on
cancellation without generating a new click. Camera and object manipulation use
the same decoded pointer deltas; neither path recenters or restores cursor position
with `SetCursorPos`.

## Preserved ImGui fallback

`editor/launch.ps1` and the **Palm Island Editor** shortcut still launch
`sgpu-editor.exe`. Its floating hierarchy/inspector and W/E/R gizmo controls are
documented in [README.md](README.md). The preserved checkpoint is annotated tag
`editor-imgui-fallback-2026-11-09`, resolving to
`974082facd0f4768ff01486d3894228777326a16`. Both frontends share project files and
persistence code; use one frontend at a time when editing the same project.
