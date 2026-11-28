# Retained game UI contract

`editor.rml` and `editor.rcss` are the game-first RmlUi interface. The game always fills the client area. Tools overlay it; they never move or resize the Vulkan surface. No hierarchy, inspector, asset browser, or pause menu opens by default.

Load Segoe UI regular and bold from the Windows fonts directory and `../third_party/lucide/lucide.ttf` (font family `lucide`) before loading `editor.rml`. Set `Context::SetDensityIndependentPixelRatio(dpi / 96.f * userZoom)` and pass the physical client dimensions to the context. RCSS uses `dp` for logical layout and font sizes. Sprite-sheet coordinates use `px` because those describe the original PNG canvas. Do not additionally scale input coordinates or geometry.

## Interaction

- Select is the default tool. Tab toggles cursor/FPS control, including gizmo/carry manipulation. Keys 1?5 choose Select, Move, Rotate, Scale, Place outside text fields. Shift-click selects under the mouse pointer in cursor mode or under the crosshair in FPS mode. Escape opens Options; Back to island resumes control.
- Place: click the aimed surface to capture its world point and normal, release the cursor, and open the contextual palette. Its title names the mounting surface, for example **Place on wall**.
- Asset card click arms the real object immediately and returns to the world preview. Dragging an asset hides the palette, previews it on the world, and commits on release. Shift-click inspects dimensions and placement settings instead. The optional **Place object** button appears only in inspection mode. Escape cancels. The placement pose is calculated by the shared surface API, so preview and commit agree.
- Move, Rotate and Scale operate on the selected object. Cursor mode exposes on-object gizmos; FPS mode uses camera carry for Move and left-drag manipulation for Rotate/Scale. FPS Rotate locks the camera while rotating the object in place; FPS Scale changes its scale during the drag. Selection remains stable across tools. Terrain and locked objects cannot be manipulated.
- I opens advanced object properties, Ctrl+Enter toggles fullscreen, and Ctrl+Shift+R starts/stops recording. No function keys are required. In FPS mode, Ctrl+wheel scales a placement preview and plain wheel rotates it.
- Escape opens Options or closes the foremost open panel. **Test game** is optional; ordinary authoring starts in the playable Build mode.
- A single compact top-left strip contains project state and Select/Move/Rotate/Scale/Place icons. Only the active tool shows its small label. Save, undo, redo, recording and Options extend this same strip while the cursor is released. There is no bottom-center toolbelt. Relevant short instructions appear below the strip; idle Select has no persistent instruction bar. No broad full-screen mouse target may cover the world.

## State classes

Apply classes through `SetClass` so 150ms RCSS transitions run; do not repeatedly replace all class names every frame. Body element ID is `editor`. Body classes:

| Class | Meaning |
| --- | --- |
| `tool-select`, `tool-move`, `tool-rotate`, `tool-scale`, `tool-place` | Exactly one active tool; controls highlighted toolbelt and reticle color. |
| `cursor-released` | Top action strip visible. |
| `has-target` | Reticle ring visible when a support surface is hit. |
| `has-world-selection` | Selected object name visible in feedback stack. Surface hits alone must not show an empty label. |
| `palette-open` | Asset palette visible and interactive. |
| `quick-palette` | Compact Shift+right-click search popover using the same palette and catalog rows. Host supplies clamped pointer/crosshair position. |
| `surface-enabled` | Highlights the Move tool's Surface toggle; preserves the object's original surface gap/burial during supported FPS movement. |
| `settings-open` | Options panel visible and interactive. |
| `advanced-open` | Optional object-properties panel visible. |
| `exit-pending` | Unsaved-changes exit confirmation; other tool panels are hidden. |
| `recording` | Shows elapsed recording indicator and active Record button. |
| `asset-dragging` | Hides palette and normal tool HUD while dragging into the world; shows only the drag instruction and recording state. |
| `asset-inspect` | Optional Shift-click asset inspection; exposes the Place action in the details sidebar. Normal card selection does not require it. |
| `has-selection` | Palette details replace its empty state. This means selected catalog asset, not world selection. |
| `source-selected` | Selected catalog entry needs import; swaps Place for Import. |
| `no-results` | Shows `asset-empty`. Set its title/message appropriately for filtered or empty catalogs. |
| `dirty`, `error` | Project status indicator amber/red. |

Alternatively the host can set `open` directly on `asset-palette` or `settings-panel`; body classes are preferred because they also dim the reticle. `toast` takes `visible` and optional `error` classes; the host owns its lifetime. `asset-favorites` takes `active`. Asset cards take `selected` and `source`. Disable unavailable undo/redo/pagination buttons using their `disabled` attribute. Disabled controls must not dispatch actions.

Root body has `pointer-events: none`, interactive islands override it. Hidden panels are `visibility: hidden; pointer-events: none`, preserving layout for animated transitions. The host still owns whether the captured game or released UI receives input. Modal routing must prevent scene placement through an open panel.

## DOM IDs and updates

Update text only when its value changes. Escape dynamic text/attribute values when constructing RML. Never insert raw catalog names into markup.

| ID | Host update |
| --- | --- |
| `project-name`, `status` | Project title and concise save/load state. |
| `reticle`, `target-name`, `context-hint` | Target state, human-readable object/surface name, tool-specific instruction. |
| `feedback` | One top-left flow stack beneath the tool strip. Target name, contextual hint, toast and drag hint all occupy this stack; empty/hidden entries reserve no space. Only the reticle remains centered. |
| `input-hint-text` | `Cursor / FPS`, matching Tab behavior. |
| `unified-tools`, `toolbelt` | Top-left strip and mode-icon group; tool buttons are `tool-select`, `tool-move`, `tool-rotate`, `tool-scale`, `tool-place`. IDs persist despite the previous bottom layout being removed. |
| `manipulation-label` | Host sets `Cursor` or `FPS`; button action `toggle-manipulation`, keyboard Tab. |
| `surface-button`, `surface-mode-label` | Move-only button, action `toggle-surface`, keyboard B. Host sets `Surface` or `Free`. Narrow windows use its magnet icon and active tint. |
| `drag-hint` | Short drag-to-world instruction. |
| `toast` | Short operation result; use visible/error classes. |
| `asset-palette`, `palette-title`, `surface-label` | Contextual title and optional mounting label. |
| `asset-search` | Text input: query change resets page to zero and filters. |
| `asset-category`, `asset-pack` | Select controls populated from catalog; empty option value means all. |
| `asset-grid` | Replace only the current page of real asset cards. Six cards per page. |
| `asset-empty` | Empty results message. Hidden unless `no-results`. |
| `asset-count`, `palette-page` | Example `128 objects` and `1 / 22`. |
| `palette-prev`, `palette-next` | Disable at page boundaries. |
| `selected-name`, `selected-dimensions`, `selected-pack` | Actual catalog metadata. Dimensions in meters with axis order explained by host, e.g. `W 0.39 · H 0.37 · D 0.05 m`. |
| `selected-preview` | Set `src` to real square thumbnail; omit src if none yet, use crate fallback. |
| `placement-yaw`, `placement-scale`, `placement-gap` | Text inputs parsed and validated by host; decimal degrees, uniform scale, meters. Restore valid value on invalid entry. |
| `placement-physics` | Select values `0` none, `1` static, `2` dynamic. |
| `selected-status` | Import/preview readiness or a concise validation error. |
| `settings-panel` | Options menu. |
| `test-game-state`, `night-state`, `advanced-state` | Optional play state, Day/Night, advanced panel state. |
| `advanced-panel`, `advanced-content` | Optional world selection properties, populated by host. |
| `exit-confirm` | Host opens only when Exit encounters unsaved changes. Save must succeed before exiting; Keep editing leaves the document intact. |
| `record-label` | Record/Stop label in released-cursor top actions. |
| `record-time` | Recording elapsed time, e.g. `00:42` or `1:02:08`. Indicator stays visible while the cursor is captured; its Stop action accepts pointer input only while released. |
| `record-quality` | Select values `compact` (1080p30, target 6 Mbps) or `high` (1080p60, target 12 Mbps). Host handles `change`; disable during recording/finalizing. |
| `record-output` | Concise saved filename, finalizing state, or recording error. Full path can be a tooltip. |

`selected-preview`, asset thumbnails and sprites are square by design. Other thumbnail aspect ratios should be letterboxed in the thumbnail producer, preserving true object proportions. Use a crate image while a thumbnail is pending; do not invent preview imagery.

## Actions

Use one delegated click listener. Walk ancestors from `event.GetTargetElement()` to the nearest element carrying `data-action`; icons/spans within a button may be the original event target. The action values are:

`tool-select`, `tool-move`, `tool-rotate`, `tool-scale`, `tool-place`, `toggle-manipulation`, `toggle-surface`, `save`, `undo`, `redo`, `open-settings`, `close-settings`, `resume`, `test-game`, `toggle-night`, `toggle-fullscreen`, `toggle-advanced`, `close-advanced`, `close-palette`, `palette-prev`, `palette-next`, `toggle-favorites`, `place-selected`, `import-selected`, `exit`, `save-exit`, `discard-exit`, and `asset:ID`.

Recording adds `toggle-recording` and `open-recordings`. Ctrl+Shift+R toggles recording globally, including when the game captures the mouse. This shortcut is independent of typing focus. Record captures the builder window's UI + game as video only. Starting/stopping and finalizing remain asynchronous in the host; keep the stop state visible until capture has actually stopped and report failures through `record-output` and a toast.

The host populates `advanced-content` with `scene-search`, a `.scene-list` of `.object-row` buttons, and a `.transform-grid`. Each `.transform-row` contains its label plus three inputs: translation IDs `tx/ty/tz`, rotation IDs `rx/ry/rz`, scale IDs `sx/sy/sz`. An `.axis-labels` row can label X/Y/Z. `.object-actions` contains Apply, Duplicate and Delete. The scene list scrolls within 200dp; the overall panel also scrolls so every control remains reachable on short displays.

The asset `ID` is the stable catalog ID, **not its sorted array index**. Remap selection after imports through the source asset ID. Filters and placement fields use `change` listeners on the input/select IDs, not `data-action`. The host starts a drag from card `mousedown` plus a pointer-distance threshold; cards deliberately do not use RmlUi `drag: drag`. All card children have `pointer-events: none` so the pressed card is stable. Capture the catalog ID at press time, since async catalog refreshes can replace its DOM node. The host owns preview movement/release. Do not interpret the release after a drag as another ordinary card click.

Quick palette positioning: set `left`/`top` inline in physical pixels, and `right: auto`. Clamp using `min(340 * density, 0.94 * clientWidth)` by `min(374 * density, 0.88 * clientHeight)` with an 8dp margin. The CSS uses six 44dp list rows and a 34dp search field. Remove inline positioning when opening the normal Q palette. Dragging uses the existing `asset-dragging` state to hide the whole popover and show the world preview.

Toolbar tooltips are explicit block boxes with bounded widths and wrapped text because RmlUi's automatic absolute inline sizing can collapse a nested-label tooltip to the icon button's width. Tooltips on trailing actions anchor to their right edge. Tests must generate real hover using `Context::ProcessMouseMove`, render, and check each generated text line against the tooltip background; ordinary DOM box assertions miss raw text overflow.

Current-page card markup:

```html
<button class="asset-card selected" data-action="asset:editor_cca0db62f983b861" title="Clock">
  <div class="asset-card-inner">
    <img class="asset-thumbnail" src="ABSOLUTE_OR_HOST_RESOLVED_THUMBNAIL_PATH" />
    <span class="asset-name">Clock</span>
    <span class="asset-type">Props</span>
  </div>
</button>
```

Source-only assets use `class="asset-card source"` and a readable `Owned source` type. Queue imports and thumbnails on the existing background worker. Replace image `src` only on completion; do not rebuild every DOM node every frame. At narrow logical widths the grid becomes two columns and scrolls within its own region; pagination still limits resident cards to six.

## Dedicated light panel

`open-lights` (toolbar bulb or L) opens `#light-panel` with body class `lights-open` and releases the cursor. Close other transient panels. The panel is a retained form: never regenerate its controls during pointer interaction or overwrite a field while it is being edited. Its scroll area is separate from the pinned placement/apply footer, keeping actions reachable at 200% DPI.

The host supports `light-type-point`, `light-type-spot`, `light-preset-warm`, `light-preset-white`, `light-preset-cool`, `place-light`, `attach-light`, `apply-light-panel`, `light-new`, `close-lights`, `toggle-light-advanced`, and `light-detach`. `place-light` dismisses the form and starts a cancellable world preview; it must not immediately create a light at an arbitrary camera offset. `attach-light` uses the selected prop and its displayed name, never a raw entity ID.

State classes: `light-spot` shows beam angle and direction, `light-editing` replaces placement actions with Apply and reveals New, `light-attached` shows the current parent, `light-has-selection` enables the available attachment offset fields, and `light-advanced-open` expands Fine tuning. Set or remove the actual `disabled` attribute on `light-attach` according to a valid attachment target. Apply `active` to the matching preset button if desired.

| IDs | Meaning |
| --- | --- |
| `light-panel-title`, `light-status` | Short title and current action/error guidance. Escape text from scene names. |
| `light-selection-name`, `light-parent-name` | Friendly selected attachment target / existing parent name. |
| `lp-intensity`, `lp-range`, `lp-angle` | Brightness multiplier, reach in metres, spot half-angle in degrees. |
| `lp-tint-x/y/z` | RGB channels, 0–1. Presets update these retained fields. |
| `lp-offset-x/y/z` | Parent-local offset in local units, before parent scale. |
| `lp-direction-x/y/z` | Spot direction: parent-local for attached lights, world for standalone lights. |
| `lp-radius` | Source radius in metres. |
| `lp-enabled`, `lp-shadows`, `lp-night-only` | Select controls with string values `1` / `0`. |

Validate numbers before committing, retain unsupported light settings such as flicker when editing existing lights, and report invalid values in `light-status`. Light creation and attachment are one undoable action each. Editing an attached prop should move its light with it; detaching preserves the light's world transform.

`#light-markers` is a fullscreen, pointer-transparent projection layer. The host populates `.light-marker` spans with the Lucide lightbulb glyph `&#xe1c2;`, projected physical-pixel left/top coordinates and the light tint. `selected` and `hovered` classes distinguish state. Markers center on their projected coordinates; the host does hit testing and limits marker generation to nearby visible lights while lighting or selection is active.

Marker picking uses cached batched native visibility queries, so hidden lights do not intercept Shift-clicks on visible props. A selected marker stays drawn during its own document changes, but cannot intercept picking until visibility is verified. Shift previews use the same eligible assembly rules as selection, with gold bounds; neither hover nor an ordinary click changes selection. Undo/redo reloads an open light panel from the restored document rather than retaining stale attachment fields.

## Visual sources and supported rendering

The panel outline is the verbatim owned Synty Modern Menus Small04 frame, referenced from `../assets/modern-menus`. The `ninepatch` outer rectangle is the full 256-square canvas; the inner rectangle is `(56,56,144,144)`, with explicit 8dp destination edges. This preserves the authored alpha and all four corners without the previous overstretched frame. Selected tools use flat teal/gold state fills; native RmlUi geometry handles aligned controls. Detailed Stroke icons reuse existing source copies. No copied source texture is modified. Provenance and SHA-256 records remain in `../assets/modern-menus/manifest.json`.

The stylesheet uses no custom render shaders, blur, browser JavaScript, SVG dependency, unsupported object-fit, or HTML canvas. Textures, native borders, opacity and transforms work through the RmlUi renderer. The game rendering remains independent.

Official references used for the implementation:

- [RmlUi lengths and DPI](https://mikke89.github.io/RmlUiDoc/pages/rcss/syntax.html)
- [Ninepatch decorator](https://mikke89.github.io/RmlUiDoc/pages/rcss/decorators/ninepatch.html)
- [Sprite sheets](https://mikke89.github.io/RmlUiDoc/pages/rcss/sprite_sheets.html)
- [Transitions and transforms](https://mikke89.github.io/RmlUiDoc/pages/rcss/animations_transitions_transforms.html)
- [Pointer routing and keyboard navigation](https://mikke89.github.io/RmlUiDoc/pages/rcss/user_interface.html)

## Validation

The host screenshot suite should cover captured Select with no panel, released cursor, surface-anchored palette with six real cards and a selected asset, source import, empty search, Move target/held-object hint, Options, recording, and narrow/DPI-scaled windows. Include **1280x850 at density 2**, which is only 640x425 logical pixels. Below 600dp height the palette fills the screen with 8dp margins, hides background HUD, and reserves at least 200dp for usable content. Check both actual desktop composition and renderer capture: transparent pixels must leave the complete game visible, and every target must remain within its visible control. Assert useful content/settings heights and inspect actual screenshots, not only outer bounds. Inspect RmlUi parse warnings before accepting a visual pass.
