# Handover: editor-mobile (the editor's mobile testing)

Brief: `editor-rs/handover/mobile-brief.md`. Docs for people: `docs/editor-mobile.md`. Team ids: android
aa66e11daf0a12e5a, ios ad3a8c628f6ff7f79, input aab82030aa4b953ee, mobile-runtime a3a035c3243662fe2.

## What is built (29 Nov)

**Device preview in the Game view** (`crates/agpu-editor/src/device_preview.rs`, about 1100 lines):
- The **Device** chip in the Game view's header turns it on. A two-row bar (a UI tree, view key `editor/device`, so
  `ui:editor/device/<id>:...` works in scripts) has: the device picker (iPhone SE, 14 (notch), 15, 16 Pro, 16 Pro Max,
  iPad mini, iPad Pro 13, Pixel 8, Galaxy S24, Pixel Fold (open), Custom W/H/@scale), Portrait / Landscape, Fit / 100 %,
  Touch, Touch only, Safe area, the fps cap (Uncapped / 120 / 60 / 30), Tilt fwd / Tilt side sliders, Flat, Suspend /
  Resume, Screenshot, All devices.
- The game renders at the device's pixel size (`Shell::target_size` -> `device_target_size`). The native view is
  letterboxed in the panel at a whole-point size whose aspect matches the device, because MoltenVK's swapchain is
  bounds x contentsScale: `DevicePreview::layout` searches the width so the height is within a pixel. The layer gets
  the screen's rounded corners (`Surface::set_corner_radius`, CALayer cornerRadius + masksToBounds) and the native
  view's background is the bezel colour. **GPUI borders do not cover a NativeView; fills do**, so the bezel is a fill
  painted *behind* the view, and the cutouts / home indicator / safe-area tint / finger dots are fills on top.
- Engine calls, looked up with `dlsym` (so the editor runs against an older libsgpu): `sg_view_set_display` (scale,
  insets in pixels, orientation, refresh_hz) on the Game view's view whenever the device / orientation / size changes,
  `sg_input_set_touch_screen` (the engine draws the on-screen controls), `sg_input_touch` (mouse = finger 1;
  Option at the press = finger 2 mirrored around the centre, Option-Shift = finger 2 60 pt to the right),
  `sg_input_motion` (gravity from the tilt sliders, rotation rate from their speed) every frame, `sg_game_set_suspended`
  (fallback: pause), `sg_input_text_requested` (a keyboard panel drawn over the screen).
- No pointer lock in the preview. Touch only also drops keys, wheel and hover.
- `device.screenshot`: `sg_view_screenshot` -> PNG -> framed in Rust (`frame_image`: SDF rounded screen, bezel,
  cutout, home indicator / home button). `device.sheet`: walks the devices (12 frames at each size, then a capture),
  writes a contact sheet with labels in a 5x7 bitmap font, then restores the settings.
- Commands: `device.preview|set|custom|rotate|zoom|touch|touch-only|safe-area|tilt|suspend|resume|fps|screenshot|sheet|report`.
  `device.report` prints `AGPU_DEVICE {json}` (incl. which engine entry points exist). The settings survive a project
  switch (a static).
- Script: `hold:PANEL:BUTTON:down|up:X,Y[:MODS]` now takes mods (scene_view.rs), so `hold:game:left:down:52%,32%:alt`
  then `hover:game:...` steps hold a pinch for a screenshot. `AGPU_DEVICE_DEBUG=1` logs each preview input event.

**Run on a phone** (`crates/agpu-editor/src/mobile_run.rs`, export_panel.rs):
- The Export panel's targets include **Android (APK)** and **iOS (simulator / Catalyst)**. Without Xcode, iOS exports with
  `--sdk catalyst` (ios teammate's stand-in: the same UIKit player as a Mac app opened with `open -g`).
- Preflight with words: no SDK, no NDK (with the sdkmanager line), no adb, an unauthorised phone, no device and no AVD,
  no Xcode / simctl, a missing runner script.
- `mobile.run android|ios` (also the toolbar's **Run on phone**): export, then `node tools/<target>/run.mjs <app>`
  (`--gpu host` for an emulator it boots; `--stop-emulator` in test runs). The runner's `log` lines go to the Console
  (source `android` / `ios`) and the panel's Device section; `export.device-shot` uses `adb exec-out screencap -p` /
  `simctl io screenshot` and shows the picture in the panel (new UI node `{"t":"image","path","height"}` in ui.rs).
  `export.device-stop` SIGTERMs the runner. `mobile.devices` prints `AGPU_MOBILE_DEVICES`.
- `crates/agpu/src/lib.rs`: `View::handle()` / `Game::handle()` (raw pointers for the run-time-looked-up calls).

## Verified (headless, background window, pictures looked at)

- Smoke tour part D (`tools/smoke/tour.py --only d`, examples/touch-lab, ~25 s): 11 / 11 pass. Three device
  screenshots (iPhone SE 750x1334, Pixel 8 landscape 2400x1080 with safe area, iPhone 16 Pro 1206x2622), a two-finger
  pinch that Touch Lab reads as `pinch 2.07x -3 deg`, tilt 30 / -20 -> gravity (-2.91, -4.91, -7.98) and Touch Lab's
  bubble moves, suspend / resume through `sg_game_set_suspended`, a contact sheet of three devices.
- UI Kit contact sheets of all ten devices in portrait and four in landscape: the safe area is honoured (the menu
  clears the Dynamic Island in landscape). They also show a real responsive bug: **UI Kit's title and Touch Lab's
  HUD are cut off on every phone in portrait** (a fixed-width layout). That's for whoever owns those examples.
- Android through the editor (examples/ui-kit, emulator-5554 shared with android, two runs): the Export panel's Android
  target -> `UI Kit.apk` 16.4 MB in 44 s -> `mobile.run` installs, launches `game.agpu.ui_kit`, the app's logcat
  streams into the Console (`[android]` lines), `export.device-shot` shows the emulator's screen in the panel,
  `export.device-stop` ends the runner, the editor exits 0, nothing left running. The game itself showed an ANR (run 1)
  and then a black screen with no frames for 3 min (run 2): reported to android (player load on the emulator).
  Preflight messages checked: no Xcode (`mobile.devices`), and a "No Android NDK" message that turned out to be a
  wrong SDK root (Homebrew's ANDROID_HOME): fixed by looking for each component across all SDK roots, as sdk.mjs does.

## Rerun after the GO (Android player finished, Xcode + iOS 27.2 simulator installed)

Every heavy command under `tools/slot --exclusive`; the scripted runs: `scratchpad/run-phone*.sh NAME PROJECT
android|ios SHOT_AT [UDID]` (export via the panel, `mobile.run`, `export.device-shot`, `export.device-stop`, quit).
- **Android touch-lab**: export 16.5 MB -> install on the emulator (booted by run.mjs, `-gpu host`, headless) -> 720x1600
  frames logged in the Console (`[android] frame 9000 ... gpu 2.08 ms`) -> screencap shows Touch Lab with its stick,
  KEY and menu. Editor exit 0.
- **Android UI Kit**: export, install, launch and log fine; **not runnable on the emulator** (android traced it):
  GameUi.OnUpdate's 226 KB compute shader goes to the host's Metal compiler through gfxstream's bundled MoltenVK,
  compiles for 12.5 min and then fails (-1000012000), holding sg_game_load meanwhile. Native macOS compiles it in
  7.5 s; a real phone's driver compiles it itself (untested: no device). Runtime follow-ups are with the lead (retry a
  failed pipeline, don't block the load on a compiling one). Emulator checks use touch-lab / topdown / pushover /
  animation-playground.
- **iOS touch-lab and UI Kit** on the developer's simulator 4B434831 (iPhone 18 Pro Max, iOS 27.2): export
  (`--sdk simulator`, 14.7 / 15.4 MB), boot headless, install, launch, ~195 log lines each in the Console, the simctl
  screenshot shown in the Export panel's Device section (the picture is in the editor, see i-touch/shot-155.png),
  stop. UI Kit's portrait layout now fits.
- Fixed on the way: the runner is now stopped patiently (SIGTERM, a thread waits up to 60 s) so run.mjs gets to stop
  the app and an emulator / simulator it booted (it was SIGKILLed after 0.5 s); the Run status says "running: N log
  lines" once the app logs (iOS's result line only comes at the end); the "Export + run" button hides while a run is
  pending.

## Next

- Drag a phone gizmo for tilt (sliders only now); device shake (`acceleration`) as a button.
- Keyboard: type into the game through `sg_input_text` while it asks (the panel is drawn; key presses still go as keys).
- iOS simulator once Xcode is installed (the code path is there: `--sdk simulator`, `--udid`, `simctl io`).
