# input (mobile team): touch and mobile input

Owner of fingers, gestures, device motion, the on-screen keyboard request and the engine-drawn on-screen controls.
The reference is [docs/touch.md](../../docs/touch.md). Written 29 Nov 2026.

## Landed (verified headless on macOS, screenshots in `out/touch/`)

- **sgpu.h** (end of file, "input: touch, motion, on-screen keyboard"): `sg_input_touch(game, uint64 id, phase, x, y,
  pressure, radius)` (view px, bottom-left), `sg_input_set_touch_screen`, `sg_motion` + `sg_input_motion`,
  `sg_input_text_requested`, `sg_input_text`, `SG_EVENT_KEYBOARD = 34`. DPI + safe area are mobile-runtime's
  `sg_view_set_display` (agreed: one call; touch.c reads `sg_view_get_display` each frame).
- **src/game/touch.c / touch.h**: finger owners (stick, buttons, menu, look area, game), mouse emulation from the
  first game finger (pointer this frame, press next frame, release a frame after: UI taps work — ui-kit Settings opens
  from a tap), gestures (tap / double tap, swipe, long press, pan, pinch scale + rotation), typed characters as key
  presses, the 40-texel touch block in the local player's `sg_players` row (texels 2..41), the overlay
  (`shaders/engine/touch_overlay.frag`, drawn in `frame.c present()` after the present draw: stick, knob, buttons with
  5x7 labels, menu, optional finger dots). Gesture timing runs on the game's frame clock (deterministic under `--dt`).
- **GLSL / CPU**: `sgTouch*`, `sgTap*`, `sgSwipe*`, `sgPan*`, `sgPinch*`, `sgLongPress*`, `sgGravity/Tilt/...`,
  `sgShowKeyboard` in `shaders/include/sgpu.glsl` and `sgpu_cpu.hpp` (`SgCpuFrame` grew `touch`, `host`, `keyboard`:
  136 -> 160 bytes, comp_cpu.c asserts it).
- **GPU#** (`Services.cs`): `Input.Touches` (`Count`, `Get(i)` -> `Touch`), `Input.Tap/Swipe/Pinch/Pan/LongPress`,
  `Input.Tilt/RotationRate/Acceleration/HasMotion`, `Input.Stick`, `Input.HasTouchScreen`, `Input.TouchControlsVisible`,
  `Input.ShowKeyboard`, `Input.KeyboardVisible`, `Input.TypedChar`. gsc rebuilt.
- **project.json** `sgpu.touch` (same schema as `sgpu.web.touch`, which still works; plus `look`, `mouse`, `size`,
  `opacity`, `show`, `showTouches`, `stick.mode: floating`). Web export falls back to `sgpu.touch`.
- **Players**: macOS `--touch --display-scale S --safe-area L,T,R,B`, `--input` `F:T:id:b|m|e|c:x:y` (top-left px),
  `F:g:gx:gy:gz`, `F:t:text`, `F:p:x:y`, and mouse buttons 1000-1002 (as Windows; tests/ui needed it on macOS).
  Windows player: `--touch` and `F:T:...` (not compiled here: no Windows toolchain on this Mac; read twice).
- **Web**: `web_main.c` `sgw_touch` / `sgw_motion` (exported in tools/web/build.mjs); `web/js/touch.js` forwards
  canvas fingers + devicemotion when the module has them (engine mouse emulation off there: touch.js keeps its own DOM
  controls and mouse). A private web build (`--out` scratch) compiled and linked; the shared `web/build` was not rebuilt.
- **Examples**: `examples/touch-lab` (new, GPU#), `topdown` (stick + RUN), `frontier` and `audio-town` (stick + look +
  JUMP/RUN(/DUCK) + menu), all through project.json only.

Screenshots: `out/touch/touch-lab.png`, `touch-lab-gestures.png`, `topdown-still.png` / `topdown-moved.png`,
`frontier-still.png` / `frontier-touch.png` (look drag turned the camera, JUMP held), `uikit-tap-settings.png`.

## Round 2 (lead's list, closed)

- **Web**: shared `web/build` rebuilt (sgw_touch, sgw_motion, sgw_display, sgw_touch_screen). Playground `test/run.mjs`
  138/138, `test/real.mjs` 23/23 on a fresh playground build. touch-lab web export in headless Chrome as a phone
  (844x390 @2x, CDP Input.dispatchTouchEvent): tap -> Taps 1, pinch -> Zoom 1.76, DOM stick + KEY + menu, "touch screen
  1", no console errors. Fixed on the way: touch.js didn't take the `{ "keys": [...] }` stick form; the web never set
  the touch screen. On the web, the engine's own controls and mouse emulation stay off (touch.js does them), and
  player.js reports the display (scale, safe-area insets, orientation) and `(pointer: coarse)` live.
- **Touch-read flag at build time**: tools/package.mjs writes `game/.sgpu/touch.json {"readsTouches": bool}` (native,
  Android, iOS exports all go through it); touch.c reads it before scanning. Seen in the touch-lab APK
  (`assets/game/dot-sgpu/touch.json`).
- **Keyboard from UI text fields**: ui_module.c `sg_ui_text_focus` (the context readback, shared with
  sg_game_ui_modal); `sg_input_text_requested` = the game asked || a text field has the focus. Verified: ui-kit tap on
  the name field -> "keyboard shown" (frame 44), "Ab" typed (Shift reaches the field now: it is released a frame later),
  Enter -> "keyboard hidden". The macOS player logs the request with --touch.
- **Web tilt**: gravity = -accelerationIncludingGravity except iOS WebKit (already gravity's sign), turned by the
  screen angle; iOS `DeviceMotionEvent.requestPermission()` on the first touchend.
- **Android emulator** (emulator-5554, android's NativeActivity host): touch-lab APK with scripted touches: tap 1,
  pinch 1.76x / 6 deg, floating stick 0.74 / 0.67, touch screen 1, engine-drawn controls. Emulator stopped afterwards.
  The Android host doesn't call sg_input_motion or the soft keyboard yet (android's next items).
- **ui-kit responsive** + engine `Ui.FitText` / `Ui.FitFontSize`, a fitting TitleCard, slider labels that shrink
  (docs/gsx.md "Phones: responsive layout"). Shots: out/touch/uikit-se-menu.png, uikit-se-settings.png,
  uikit-i15-menu.png, uikit-i15-hud.png, uikit-pixel-menu.png.
- Floating stick zone smaller (40 % wide, lower 55 %), touch-lab HUD in short lines (editor-mobile's findings).

- **Pushover by touch** (lead via android): sgpu.touch (stick, look, PUSH = key 1 / CHRG = key 2 / JUMP / RUN, menu),
  `sgpu.android.orientation: sensorLandscape`, HUD in iSafeArea + width-scaled, no key hints under touch controls; the
  engine's button row now wraps upward when it would reach the stick (portrait). Shots: out/touch/pushover-landscape.png,
  pushover-portrait.png.

- **Web Escape** (basedefense-responsive): player.js used to drop Esc entirely; now the keydown stays the browser's
  (pointer-lock release) and the keyup sends a whole press held two animation frames. Checked on a ui-kit web export
  in headless Chrome: HUD (page 2) -> Escape -> menu (page 0).

- **Web: Metal "Compute function exceeds available stack space"** (Base Defense's TechTree and one more GSX pipeline):
  GPU# `static readonly` tables indexed at run time became one naga "indexable" function variable per ACCESS (47 in
  TechTree, three 9.5 KB string tables); Metal inlines every call and keeps them all on the thread's stack. Fix:
  web/spvweb/translate.js `hoistConstInits`: such a never-written, constant-initialised local becomes one shared module
  `const`. Both failing pipelines create in headless Chrome; Base Defense web export (298 shaders, 0 failures) opens the
  Research tree (Started / Open / Shown) with 0 WebGPU errors; playground 138/138 + 23/23.

- **Web: a quick finger tap lost** (Base Defense RESEARCH in device mode): touch.js pressed two animation frames after
  the finger landed and dropped the press when the finger had already lifted; a 10-15 fps game also saw pointer and
  press in one frame. Now counted in the game's frames (game.frame): pointer, press 2 frames later, release 2 frames
  after the press, whatever the finger's timing. CDP tap at RESEARCH (844x390 @3): old 0 ms hold Open false, new 0 ms /
  90 ms Open true; playground 138/138. (basedefense's web-shot.mjs phoneL tap hit the open build sheet: in landscape
  an open sheet covers the dock; not a scale problem, per basedefense-responsive.)

- **Big UIs compile in parts** (gsc, `tools/gsharp/GSharp.Compiler/UiParts.cs`, source to source before compiling): an
  OnUpdate ending `... if ( Page == 2 ) Hud(); else Menu(); Ui.End();` becomes the event plus one
  [Kernel(Threads 1, Stage Frame)] program per screen, recursively for a page a screen ends with (args in hidden [Local]
  fields; a Rect as a Vector4); the UI state (SgUiState, 105 words) travels in a hidden [Local] stash
  (`SG_UI_STASH_SAVE/LOAD`, sgpu_ui.glsl). Rules.cs lets those kernels use Ui. UI Kit: 226 KB in one program -> event
  27-65 KB + parts 98 / 115 / 142 / 143 KB. macOS pictures pixel-identical with SGPU_UI_PARTS=0 vs on (menu, HUD,
  settings + typing, scoreboard, phone portrait); Base Defense compiles (no split there); playground 138/138 + 23/23.
  Android: the 2-part version went live on the emulator (menu shown); the final 4-part cold run was stopped when the
  developer moved focus to iOS. Only a big UI splits (code OnUpdate reaches >= 4 500 chars, about 128 KB
  SPIR-V; GameUi 8 100) or `[UiParts]`; `[UiParts( false )]` never. Of gsx, ui-kit, animation-playground, audio-showcase,
  audio-town, demolition, hypercube, island-gs and basedefense only ui-kit's GameUi splits. (Correction: the gsharp
  output was never stale across gsc builds: compiler.stamp, a hash of gsc and its assemblies, regenerates it; the stamp
  now also covers SGPU_UI_PARTS.)

- **Controls vs UI** (blast): the floating stick no longer claims a finger that lands on interactive UI (the finger is
  pending until the UI's readback says: SG_UI_SCREEN_HOT via `sg_ui_pointer_state`, ui_module.c); the controls step aside
  while `sg_game_ui_modal`; `Input.SetTouchControls(bool)` / `SetTouchControl(TouchControl, bool)` (event 35, flags bits
  32-256). Checked on a scratch ui-kit with a floating stick: a tap on Settings in the stick's zone opens it, the modal
  Settings page hides the controls, a drag on the HUD's empty lower left is the stick; touch-lab hides its KEY button
  during a pinch (out/touch/blast-*.png, touch-lab-hidebuttons.png).

## Next

- The Android host: sg_input_motion (ASensorManager) and the soft keyboard (sg_input_text_requested) — android's list.
- iOS simulator run of the same touch scripts once Xcode is installed.
- Touches for remote players (networked touch) are not sent: the block is the local player's only.
