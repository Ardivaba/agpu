# src/ui — the GPU UI kit's runtime

The `ui` module (`ui_module.c`, order 24) runs the UI that GPU# code writes with `Ui.*`
([docs/gsharp.md](../../docs/gsharp.md) "UI"), or that GLSL components write with `#include "sgpu_ui.glsl"`.
UI state, layout, input handling and drawing all happen on the GPU. The CPU never reads anything back.

| File | What |
|---|---|
| `ui_module.c` | the UI buffer (binding 25; particles use 26), fonts → SDF atlas + glyph table, the per-frame header, the text kernel, the world and screen passes |
| `shaders/components/sgpu_ui.glsl` | the API component code calls: text values (`SgText`), styles, rects, layout, widgets, contexts |
| `shaders/components/sgpu_gsx.glsl` | GSX ([docs/gsx.md](../../docs/gsx.md)): element trees built by `.gsx` components, flexbox layout, hit test and paint into the same records |
| `shaders/engine/ui_text.comp` | text runs → glyph records (lines, word wrap, alignment, letter spacing, outline / shadow) |
| `shaders/engine/ui.vert`, `ui.frag` | records → pixels: rounded boxes, borders, gradients, soft shadows, SDF glyphs, images, camera feeds, grids of lines |
| `examples/ui-kit`, `tests/ui` | the example (menu, settings, HUD, scoreboard, minimap, world kiosk), `node tests/ui/run.mjs` |

## A frame

1. **`pre_frame`** (before the components' `OnUpdate`) writes the 128-byte header with one `vkCmdUpdateBuffer`. It
   holds the empty draw lists, the pointer (render pixels, pointer-lock flag), the wheel (notches turned this frame, word 19:
   `sg_input_mouse_wheel`, the player's WM_MOUSEWHEEL and `--input "F:w:N"`), the render size and the frame number.
2. **Components' `OnUpdate`**: each `Ui.Begin()` loads a **context** record (keyed by type and entity, claimed with
   a CAS among 64). It holds hot / active / focus ids, the focus count, keyboard-navigation and modal flags, 16
   eased values and 4 text fields. Widgets hit-test against the pointer and the context, then append **records** (16
   words: rect, clip, colours, kind, params, panel). Text appends a **run** (64 words: rect, style, up to 128
   characters) and reserves one record per character in drawing order. Records and runs are reserved 32 / 8 at a
   time per thread (one atomic each), and `Ui.End()` blanks what is left and stores the context.
3. **The scene's `prepare`** (first render of the frame): `ui_text.comp` turns runs into glyph records, and the header
   and the contexts are copied to a host-visible buffer: `sg_game_ui_modal` reads it a frame later and reports a
   context that ran within the last frames with its modal flag set (the player drops the pointer lock for it).
4. **`post`** (after the translucent pass, before the composite): world records draw into the HDR image, depth tested.
   Their sRGB colours are converted to the HDR value that exposure + ACES map back to them.
5. **`final`** (a scene hook after the composite): screen records draw into the tonemapped image in sRGB and blend
   like a browser. This runs on the game's own renders and on game views (`SG_RENDER_HIDE_EDITOR_ONLY`), not in the
   editor's Scene view or in view-camera renders.

Both passes are one `vkCmdDrawIndirect` of 6 vertices per record, with vertex pulling and no CPU count.

## Buffer layout (words)

`[0..63]` header (and a spare GSX node up to word 159) (`SG_UI_*` in sgpu_ui.glsl). After it come: glyph tables (8 fonts × 256 × 8), contexts (64 × 256),
world panels (256 × 16: corner, axes, normal, size), screen records (16384 × 16), world records (8192 × 16) and runs
(2048 × 64), then the GSX arenas (5.4 MB). 7.3 MB in all. It is allocated with `SG_BUFFER_USAGE_WEB_ATOMICS` (spvweb `ARENA_NAMES`: `SgUiBuffer`).
Lists that overflow drop records and count them in header word 15.

## GSX

GSX trees live in the same buffer, after the runs: 16 arenas of 84,784 words, claimed per mounting context like the
contexts are (header word 30 is their offset). An arena holds 96 words of interaction state (the hovered and the
pressed element paths, the element the keyboard pressed), 1024 persistent records of 12 words keyed by identity (hook
values, eased hover amounts, input values, where a tracked element was painted), the 769 nodes of this frame (80
words: a header, sparse style words, the layout's results) and 320 texts. Header words 60..64 of an arena are the
drag: its state, the dragged element's key, its payload and where the pointer went down. Words 64..159 of the buffer are a spare node: what code builds without an arena
lands there and is never read. `sgGsxMount` reserves a tree's records and runs with one atomic each, after
flushing what the kit drew before it, so GSX and kit widgets of one context draw in call order.
`node tests/gsx/run.mjs` drives the example with input through the player.

## Fonts

Font 0 is the built-in Roboto (`sg_builtin_font_ttf`, scene_text.c). The rest come from project.json
`"sgpu": { "ui": { "fonts": [...] } }`, and GPU#'s `Ui.Font( path )` resolves the index at compile time. Each font is
built once with stb_truetype: an R8 signed-distance-field atlas layer (1024², em 48 px, spread 7 px, mipmapped) and
a glyph table (box, uv, advance). Byte codes cover ASCII and Latin-1, and 128.. are a few symbols (`k_extra`, kept in
step with the GPU# compiler's `TextExtras`).

## Cost

- **Idle:** nothing until a `.gs` file in the components folder calls `Ui.` (or a `.glsl` file includes
  `sgpu_ui.glsl`). The folder is scanned once per components folder, so adding UI to a running project without it
  needs a reload. Binding 26 is always in the pass layout (a dummy is bound while idle).
- **On, at 1920×1080 on an RTX A4500** (`SGPU_UI_PROFILE=1` logs these):
  - text kernel 0.02–0.05 ms
  - world pass ~0.02 ms
  - screen pass ~0.03 ms
- **The UI code itself:** single-threaded per instance.
  - The example's menu: ~0.06 ms of `OnUpdate`.
  - HUD + scoreboard + world kiosk: ~0.15 ms.
  - Split a large UI over several components to run them in parallel.

## Shared hooks it relies on

- `sg_scene_hook.final` and `sg_scene_hook_info.color` / `.overlays` (scene.h, scene_render.c).
- `sg_components_textures` and `sg_components_dir` (comp_module.c).
- `sg_builtin_font_ttf` (scene_text.c).
- The player's `--input "F:p:X:Y"` (an absolute pointer, for tests) and the web player's equivalent.
