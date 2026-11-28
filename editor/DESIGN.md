# World-first editor: research and implementation design

## Latest direction: contextual builder, not a panel workspace

Shadow clarified that the default is a fullscreen playable editor world. A dedicated
editor controller owns movement/build keys without gameplay bindings. Walk, Move
and Place are contextual tools: aim at a bench and grab it; aim at ground or a
wall to open the asset picker at that chosen surface. Hierarchy/inspector become
optional advanced tools. Short, purposeful animations and feedback should make
this feel like a polished sandbox game.

The ImGui panel implementation below is a tested backend checkpoint, not the final
interaction design. UI-framework research recommends RmlUi for its game-oriented
layout/animation model and direct native rendering integration. Rust + Slint is
the alternative if adopting Rust is itself a priority. The rendering, persistence,
asset placement and undo backends can be retained either way.

- [RmlUi](https://github.com/mikke89/RmlUi): HTML/CSS-inspired native layout,
  transitions/animations, renderer integration, Win32/DX11 and Vulkan backends.
- [RmlUi render interface](https://mikke89.github.io/RmlUiDoc/pages/cpp_manual/interfaces/render.html):
  the application owns input, updates and draw submission; basic rendering is
  sufficient for textured layouts, while blur/masks need additional backend support.
- [Slint GPU integration](https://slint.dev/blog/slint-1.12-released): declarative
  UI, transitions, Rust/C++ integration and WGPU interop. Our raw Vulkan backend
  still needs explicit integration; it is not a drop-in WGPU scene.
- [Iced](https://github.com/iced-rs/iced): Rust reactive desktop GUI with responsive
  layout and custom widgets; a candidate, but no automatic advantage for this
  bespoke game HUD over the two options above.

Measured fixes before migration: process-wide DPI awareness (worker Vulkan
virtualization made the world occupy a quarter of a 200% DPI window), accumulated
simulation dt instead of discarding busy-frame time, sparse selected-pose GPU
readback, cached hierarchy/filter data, skipped redundant HWND resize/show calls,
and bounded UI frame production. Actual Play-button stability and comparative
frame-time measurement remain acceptance items; do not claim them from a backend
harness alone.

## Original overlay product direction

Shadow's requirement is a full-screen, playable island with editor tools overlaid
on the game. Walk into a room, aim at a wall, choose a clock, preview its mounting,
and place it without restarting the player or simulation. Hierarchy, inspector,
asset library, transforms, undo and optional saves remain real editor tools.

This supersedes the earlier fixed three-column workspace. The game always occupies
the entire client area. Tool panels are movable/resizable overlays that can be
closed individually or hidden together. Opening tools does not resize the world
or change the camera aspect ratio.

## Audit of the current implementation

The supplied 2048x1186 screenshot gives the scene about 20% of the window. A 126px
brand toolbar, 390px permanent asset shelf, large subtitles, 22px body type and
18px vertical button padding consume the rest. Fixed offsets and global Fit
scaling conceal overflow without creating a usable layout.

Concrete defects:

- The inspector emits text and a field inside each table cell; baseline changes
  between columns produce staggered X/Y/Z fields. Use one aligned property row.
- Card text at y=131 plus a 22px font exceeds a 150px card. Footer reservations
  also assume a fixed height regardless of the number of controls.
- Object paths are exposed in narrow fields without a short name/breadcrumb model.
- Undo, transforms, modes, navigation, settings and branding share a giant toolbar
  with no clear separation between tasks.
- Fixed NoMove panels have no useful close, maximize, restore or layout recovery.
- UI display scaling mutates internal event queues and draw vertices; window size
  silently overrides the chosen scale. Use physical coordinates and scaled style.
- A Vulkan child HWND occludes parent D3D UI. Hiding the entire game for popups is
  an architectural workaround that makes an overlay workflow impossible.
- Play disables authoring. Structural edits reapply original transforms to the
  running world, and full collider rebuilds clear unrelated simulation state.
- Placement assumes world-up floor support. A clock needs a wall mounting frame,
  measured backing bounds, a small gap, in-plane rotation and a useful preview.

## Research and decisions

- [Unreal editor interface](https://dev.epicgames.com/documentation/unreal-engine/unreal-editor-interface?lang=en-US):
  separate global commands, viewport tools, outliner and properties. Its on-demand
  content drawer is a better fit here than a permanent asset shelf.
- [Unreal Play/Simulate](https://dev.epicgames.com/documentation/en-us/unreal-engine/ineditor-testing-play-and-simulate-in-unreal-engine):
  simulation and player possession are independent. Adapt this to a captured
  player cursor versus authoring cursor, with simulation continuing in both.
- [Unreal immersive viewport](https://dev.epicgames.com/documentation/en-us/unreal-engine/using-editor-viewports-in-unreal-engine):
  use an explicit immersive toggle and reliable restoration. Here the world is
  already full client size; Tab hides tools, F11 changes the OS window to borderless.
- [Unity workspace](https://docs.unity.cn/Manual/CustomizingYourWorkspace.html) and
  [Godot interface customization](https://docs.godotengine.org/en/stable/tutorials/editor/customizing_editor.html):
  movable/resizable panels, persisted layout, and reset-to-default are essential.
  Start with floating/pinned overlays inside one application window; multi-monitor
  undocked windows are outside this iteration.
- [Dear ImGui docking](https://github.com/ocornut/imgui/wiki/Docking): true docking
  exists as a maintained branch, but a permanent dockspace is not the primary
  layout for the clarified full-game overlay requirement. Native ImGui windows
  provide movable/resizable tool overlays without a vendor migration.
- [Lucide font](https://lucide.dev/guide/static/font), [license](https://lucide.dev/license):
  pin the official icon font and retain its license. Use a small set of consistent
  outline icons with tooltips and state indication; keep readable names for menus,
  properties and primary Play/Stop actions. Do not replace every label with a glyph.
- [DirectComposition target layers](https://learn.microsoft.com/en-us/windows/win32/api/dcomp/nf-dcomp-idcompositiondevice-createtargetforhwnd):
  a topmost composition target explicitly renders above child HWNDs. Use a
  premultiplied-alpha D3D11 composition swapchain over the native Vulkan child.
  The CPU still owns layout and input; no gameplay shader UI or per-frame scene
  readback is required. [Composition swapchain](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/nf-dxgi1_2-idxgifactory2-createswapchainforcomposition).

## Interaction model

1. **Edit**: free camera with compact tool strip, optional hierarchy and inspector.
   Empty screen remains the game. Asset palette opens on demand.
2. **Play**: actual FlatWalker and gameplay continue. Player capture and builder
   cursor are separate from the simulation mode. Tab switches between them;
   Escape cancels a tool or releases the cursor, and never silently stops play.
3. **Build while playing**: Q opens the asset palette when builder tools are enabled.
   UI focus clears held gameplay input. Closing the palette returns to placement
   or controller input. Disabling builder shortcuts gives keys back to gameplay.
4. **Intentional edits**: placement, transforms, property changes, deletion and undo
   update the authoring document and patch the running world. Stop keeps those
   authored edits. Physics movement is runtime-only unless explicitly captured.
5. **Wall placement**: raycast from the actual rendered camera; create an upright
   frame from the surface normal; place the model backing face against the wall
   with a small offset; show a preview before committing. Floor props remain upright.
   Expose mounting axis override for differently authored source models.

## Visual/layout rules

- Original Synty Modern Menus panel housings, beveled controls and card frames;
  dark translucent navy fills, mint labels and gold selection. No giant banners.
  See [source inspection and sprite guidance](MODERN_MENUS.md).
- 16px logical body text, 18px semibold panel titles, 28-32px controls, 4/8/12px
  spacing. Respect OS DPI directly; no whole-canvas fit scaling.
- Compact global controls; icon transforms and panel toggles with tooltips.
- Inspector: short object name, full path tooltip, consistent property table.
  Position/rotation/scale each occupies one aligned row with colored X/Y/Z prefixes.
- Asset palette: search first; pack/type filters; imported/favorites controls;
  measured thumbnail grid; selected-asset details and placement settings only when
  relevant. Search can find owned clocks without a hidden Furniture-only filter.
- Panel title controls provide close/collapse; saved positions are clamped on
  monitor/window changes. Reset Layout always recovers hidden/offscreen tools.
- Status is short, actionable, and fades. No permanent paragraph over the game.

## Runtime work

Existing component rebuild preserves State/Local/Buffer by entity ID and ordinal.
Keep Play running, avoid reset calls during edits, merge authoring changes onto
runtime poses, and patch only changed scene bodies. Add actual GPU camera readback
for reliable player-camera rays and selection. The saved document never absorbs
unrelated simulation changes.

## Acceptance checks

- Fullscreen world remains visible behind movable panels and every popup/tooltip.
- Tab/tools visibility and F11 fullscreen restore correctly without losing edits.
- Panels and inspector remain aligned at multiple window sizes and 100%/200% DPI.
- Play controller can enter a room, release cursor, edit, and resume at the same pose.
- Clock preview aligns to a wall, then commits to document and live world; undo,
  redo, save/reopen and procedural regeneration retain intentional changes.
- Placing/deleting props while playing preserves unrelated body state and player
  position. Stop restores runtime-only movement without discarding explicit edits.
- No shader compilation for ordinary edits; Vulkan validation remains clean.
