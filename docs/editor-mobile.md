# Mobile testing in the editor

The editor checks a game on phones and tablets without one in your hand, and runs it on a real phone, the
Android emulator or the iOS simulator in one click. The runtime side (touch, safe area, lifecycle, the Android and
iOS builds) is in `include/sgpu.h`, [mobile.md](mobile.md) and [touch.md](touch.md). This page covers the editor
(`editor-rs/crates/agpu-editor/src/device_preview.rs`, `mobile_run.rs`).

## Device preview (Game view)

Click **Device** in the Game view's header (or run `device.preview`). The game then renders at the device's own pixel
size, letterboxed in the panel inside a drawn device: rounded corners, the notch / Dynamic Island / punch-hole, the
home indicator or gesture bar, and the iPhone SE's home button.

| Control | What it does | Command |
|---|---|---|
| Device picker | iPhone SE, iPhone 14 (notch), iPhone 15, iPhone 16 Pro, iPhone 16 Pro Max, iPad mini, iPad Pro 13, Pixel 8, Galaxy S24, Pixel Fold (open), Custom W x H @ scale | `device.set ID`, `device.custom W H SCALE` |
| Portrait / Landscape | turns the device (the game gets the new size, the rotated insets and the orientation) | `device.rotate [portrait\|landscape]` |
| Fit / 100 % | fit in the panel, or one device point per editor point | `device.zoom fit\|100` |
| Touch | the mouse is a finger | `device.touch on\|off` |
| Touch only | only touches reach the game: no keys, wheel or hover, as on a phone | `device.touch-only on\|off` |
| Safe area | tints the insets the game must keep its UI out of | `device.safe-area on\|off` |
| Frame rate | Uncapped / 120 / 60 / 30 fps (mobile pacing) | `device.fps N` |
| Tilt fwd / Tilt side, Flat | device motion: gravity in screen axes, the rotation rate from how fast the sliders move | `device.tilt PITCH ROLL` |
| Suspend / Resume | what backgrounding the app does (`sg_game_set_suspended`: audio stops, the clock holds) | `device.suspend`, `device.resume` |
| Screenshot | the game's frame at the device's resolution, inside its frame, to a PNG | `device.screenshot [PATH]` |
| All devices | a labelled contact sheet of every device: the game lays itself out for each size in turn | `device.sheet [portrait\|landscape\|both] [ID,ID,...] [PATH.png]` |

What the engine is told, per device: `sg_view_set_display` with the scale (pixels per point), the safe-area insets in
pixels and the orientation (GLSL `iSafeArea`, `iScreenScale`, `iOrientation`; GPU# `Screen.*`; the UI module lays
out in `Ui.Screen`), and `sg_input_set_touch_screen` while Touch is on, so the engine draws the on-screen controls
from project.json `sgpu.touch`.

**Fingers.** A press in the screen is finger 1 (`sg_input_touch`; the engine turns the first finger into the mouse
for older games). **Option-drag** adds finger 2 mirrored around the screen's centre: a pinch, or a rotation when you
drag around the centre. **Option-Shift-drag** puts finger 2 beside finger 1, for a two-finger pan. The fingers are
drawn as white dots. There is no pointer lock in the preview, as there is none on a phone.

Screenshots and sheets go to `$AGPU_RECORD_DIR` (default the Desktop) as `AGPU_device_<id>_<orientation>_<time>.png` /
`AGPU_devices_<time>.png`. `device.report` prints the state as an `AGPU_DEVICE {json}` line, including which of the
engine's mobile entry points the loaded library has.

Test scripts drive it like the rest of the Game view: `click:game:50%,50%`, `sweep:game:30%,50%:70%,50%:left:alt`
(a pinch), `ui:editor/device/<id>:change:VALUE` for the bar's widgets.

## Run on a phone

The Export panel has two more targets, **Android (APK)** and **iOS (simulator app)** (`tools/export.mjs --target
android|ios`). A finished mobile export gets **Run on device / emulator** (or **Run in simulator**), which calls
`tools/android/run.mjs` / `tools/ios/run.mjs`: they install, launch and stream the app's log into the editor's
Console (the panel keeps the last lines too). **Device screenshot** grabs the phone's screen (`adb exec-out
screencap`, `simctl io screenshot`) and shows it in the panel. The toolbar's **Run on phone** (`mobile.run
[android|ios]`) does all of it in one click: export, install, launch, log.

Before a long build the editor checks the toolchain and says what is missing in words: no Android SDK, no NDK (with the
`sdkmanager` line to install it), no adb, no device and no emulator, a phone that has not allowed USB debugging; no
Xcode (only the Command Line Tools) or no simctl. `mobile.devices` prints what is connected (`AGPU_MOBILE_DEVICES`).
The device field picks one by serial / UDID; empty runs on the first, and the runners start a headless emulator or
simulator when nothing is there.

The Android emulator compiles shaders through the host's Metal (gfxstream): a very large compute shader can take
minutes there or fail (examples/ui-kit's UI shader does). Check such a game on a phone, or on the iOS simulator.
