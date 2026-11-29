# A&GPU on Android

The same C runtime as on Windows and macOS, built with the Android NDK's clang, running on the phone's own Vulkan driver.
A game ships as an APK: a NativeActivity (no Java, `android:hasCode="false"`) with `libsgpu.so`, the player
`libsgpu-player.so`, and the game with its code already compiled to SPIR-V on the Mac that exports it (a phone has no
gsc, glslang or dxc).

## Export a game

```bash
node tools/export.mjs examples/pushover --target android --out out/          # → out/Pushover.apk
node tools/android/run.mjs out/Pushover.apk --gpu host --screenshot shot.png  # install, start, stream the log
```

The editor's Export panel does the same (Android target, "run on device / emulator").

`tools/export.mjs --target android` (→ `tools/android/export.mjs`) takes `--abi arm64-v8a|x86_64|all` (default arm64-v8a),
`--orientation landscape|portrait|sensorLandscape|...`, `--package game.agpu.x`, `--version`, `--version-code`,
`--name`, `--all`, `--no-physics`, and for a store build `--release --keystore F --ks-pass P --key-alias A --key-pass P`
(the keystore stays outside the repository; `--ks-pass env:VAR` or `file:PATH` keeps the password off the command line;
`--release` without a keystore is refused, and a release APK is not debuggable). The launcher icon is project.json
`"sgpu": { "icon": "icon.png" }` (a square PNG), else a picture of the game rendered once by the baked macOS player.
The same settings can live in project.json: `"sgpu": { "android": { "orientation": "landscape", "package": "...",
"abi": "all", "versionCode": 3 } }`. It:

1. builds the Android runtime and player for the ABIs (`node build.mjs --android`, incremental),
2. bakes the game exactly like the macOS export (`tools/package.mjs`: the export set, every scene compiled once by the
   packaged macOS player, then checked to run without compilers). The SPIR-V cache keys hash the GLSL the runtime
   generates, so the Android libraries and the baking player must come from the same engine sources: the export hashes
   the sources before the Android build and after the bake, and does both again (up to three times) when a teammate
   changed the tree meanwhile,
3. compiles the game's CPU components (C++): each baked library's `game.cpp` (kept by `package.mjs --keep-cpu-source`)
   goes through the NDK's clang++ for every ABI (`-std=c++20 -O2 -shared -fPIC -static-libstdc++`) into
   `lib/<abi>/libsgcpu_<hash>.so`; on Android `comp_cpu.c` dlopens that name from the app's library folder,
4. packs `game/` (without the Mac driver's `pipelines.bin` and the CPU components' macOS folder) and every physics
   kernel as assets, links with aapt2, stores the libraries uncompressed and 16 KB page aligned (zipalign -P 16), and signs with
   apksigner (`~/.android/debug.keystore`, created when missing; never in the repository).

The result line has `"apk"`, `"package"`, `"activity": "android.app.NativeActivity"` and `"abis"`.

`tools/android/run.mjs <apk>` picks the one attached device (or `--serial`), or boots a headless emulator (`-no-window
-no-audio`, `--avd`, `--gpu`), installs, starts, and turns the game's logcat lines into `AGPU_EXPORT {"event":"log"}`
lines until the game stops, `--seconds` pass, or SIGINT/SIGTERM. `--args "..."` passes the player's extras,
`--screenshot f.png --after S` grabs the screen, `--stop-emulator` stops an emulator it started itself.

## Build the runtime by hand

```bash
sdkmanager --sdk_root=~/Library/Android/sdk "ndk;30.0.16248370"    # once (latest stable NDK)
node build.mjs --android [--abi arm64-v8a|x86_64|all]              # → build/android/<abi>/libsgpu.so, libsgpu-player.so
node tools/android/apk.mjs --assets DIR --out x.apk --name N       # DIR: game/ (baked) + sgpu-shaders/physics/
```

The SDK pieces are looked up in `$ANDROID_HOME`, `$ANDROID_SDK_ROOT`, `~/Library/Android/sdk` and `~/Android/Sdk`
(Homebrew's `android-commandlinetools` points `ANDROID_HOME` at a folder with only the command-line tools; the
components are in `~/Library/Android/sdk`), the newest build-tools / platform of any of them (`tools/android/sdk.mjs`).
Minimum Android 9 (API 28: `posix_spawn`, AAudio); the device needs a Vulkan 1.3 driver.

## The player (android/player/main.c)

- **Two threads.** The activity's thread only pumps the looper (input, lifecycle); the game (extracting, loading,
  frames) runs on its own thread. Input becomes queued events, and losing the window waits until the game thread has
  let go of it. So a long load (40 s on the emulator) or a slow frame never leaves input waiting long enough for
  Android's "isn't responding" dialog.
- **Files.** The APK's assets are extracted once into `<files>/sgpu/` (`game/`, `sgpu-shaders/`), again when the APK's
  build stamp (a hash of its contents) changes. `assets/sgpu-files.txt` lists them (AAssetManager can't list folders;
  aapt2 drops names starting with `.`, so `.sgpu` is stored as `dot-sgpu`, and a file ending in `.bc` anywhere in an APK
  makes the package manager treat the app as RenderScript bitcode and refuse 64-bit ABIs
  (`INSTALL_FAILED_NO_MATCHING_ABIS`), so the texture cache's `.bc` entries are stored as `.bc.asset`; the list maps
  every such name back). Then
  `sg_set_file_system` (game root read-only, `<files>/data` for saves, caches and the pipeline cache, the kernels
  folder, the build as `version`) and `SG_CONTEXT_BAKED_ONLY`: nothing ever tries to compile; a shader that isn't baked
  fails the load with a list of what is missing.
- **Lifecycle.** The context and the game are made at the first window and live with the activity. Losing the window
  (home, screen off, another app): `sg_game_set_suspended(1)` (clock held, audio device stopped, GPU idle), then
  `sg_view_surface_lost`; a new window: `sg_view_surface_recreated` and resume. onPause suspends; low memory calls
  `sg_context_trim_memory`. Rotation, split screen and resizes are read from the window every frame
  (`configChanges` keeps the activity alive) and passed on with `sg_view_set_display` (scale = density / 160, the
  content rect as safe-area insets, the orientation).
- **Presenting.** The swapchain keeps the identity transform and lets the compositor turn the picture on a rotated
  display; `VK_SUBOPTIMAL_KHR` is therefore not a reason to recreate it on Android (a size change still is).
- **Input.** Fingers go to `sg_input_touch` (the engine draws the on-screen controls of `sgpu.touch` and turns the first
  free finger into the mouse; `docs/touch.md`); a mouse (emulator, Chromebook, DeX) and hardware keys / gamepads as
  JavaScript key codes. Back is Escape for the game; holding Back half a second leaves. Volume keys stay the system's.
- **Render scale.** The game renders at a fraction of the window and the compositor scales it up
  (`ANativeWindow_setBuffersGeometry`): automatic by default (the long side at most 1600 pixels: 2400x1080 renders
  1600x720), `"sgpu": { "mobile": { "renderScale": 0.75 } }` in project.json (1 = every pixel), or `--render-scale`.
  Touch, the safe area and the display scale are given in view pixels.
- **Device motion.** When the game reads it (the export's `.sgpu/touch.json` `"readsMotion"`, found in its code:
  `Input.Tilt`, `sgGravity()`, ...; or project.json `"sgpu": { "motion": true }`), the gravity, linear acceleration and
  gyroscope sensors run while the app is resumed (60 Hz) and go to `sg_input_motion` in the screen's axes (turned by
  `Display.getRotation`, gravity pointing down as on iOS). Without a gravity sensor the accelerometer is low-passed.
- **The soft keyboard** comes up while `sg_input_text_requested` is 1 and goes when it is 0
  (`InputMethodManager.toggleSoftInput` through JNI: `ANativeActivity_showSoftInput` is ignored by current Android, as
  NativeActivity's view is no text editor); the player looks at the real state (`WindowInsets.isVisible(ime)`) so a
  rotation that puts it away brings it back. While it is up, printable keys become `sg_input_text` characters
  (`KeyEvent.getUnicodeChar`), Backspace and Enter stay keys.
- **Safe area.** The theme draws into a display cutout's short edges (`windowLayoutInDisplayCutoutMode`), and the
  cutout and the system bars (`WindowInsets`, through JNI) plus the content rect go to `sg_view_set_display` as insets.
- **Render scale from the game:** a user event 1112 (x = 0.25..1, a settings menu) changes it while running.
- **Audio.** miniaudio picks AAudio (OpenSL ES before Android 8.1); the device opens on its own thread, so a slow open
  never holds the load.
- **Logs.** logcat tag `sgpu`; stdout and stderr of the runtime go there too.
- **Extras for tests** (`adb shell am start -n <pkg>/android.app.NativeActivity --es args "'...'"`, or `run.mjs --args`):
  `--scene NAME`, `--frames N` (then a `SGPU_RESULT {json}` line and the activity finishes), `--dt S`,
  `--screenshot F:name.png;...` (into `<files>/shots/`, read with `adb exec-out run-as <pkg> cat files/shots/name.png`),
  `--input "F:KEY:DOWN;..."`, `--dump-components NAME` (the components' values when `--frames` ends, into
  `<files>/shots/`), `--render-scale S`, `--touch "F:ID:PHASE:X:Y;..."`, `--pause-at F:SECONDS`, `--env NAME=VALUE`, `--no-vfs`.

## What changed in the runtime for it

- `mac/compat` (Win32 on POSIX) builds for Android too: `st_mtim`, `gettid`, timed waits on `CLOCK_REALTIME`, no mach.
- Push descriptors are optional (`core->has_push_descriptor`): without them, or with fewer than a binding table needs
  (32), bindings go through descriptor sets from per-command-buffer pools, the path macOS always takes
  (`sg_pipeline_set_transient_sets`; `SGPU_TRANSIENT_SETS=1/0` forces either).
- `VK_KHR_android_surface` (`sg_view_create_hwnd` takes the `ANativeWindow*`), the platform's `libvulkan.so` through volk.
- Physics finds its kernels through `sg_set_file_system`'s `kernel_dir`.

## The emulator

Vulkan 1.3 reaches the guest only with a current emulator and the host GPU: emulator 37.3.10 with `-gpu host` gives
"Apple M1 Pro (Vulkan 1.3.0)" through gfxstream on MoltenVK. Emulator 35.2 gives 1.2 with `-gpu host` and SwiftShader
(`-gpu swiftshader_indirect`) is 1.2 without dynamic rendering or buffer device addresses: neither runs the engine.

```bash
sdkmanager --sdk_root=~/Library/Android/sdk "emulator"        # 37.3.10 or newer
ANDROID_SDK_ROOT=~/Library/Android/sdk ~/Library/Android/sdk/emulator/emulator -avd Medium_Phone_API_35 \
    -no-window -no-audio -gpu host -no-snapshot -no-boot-anim &
adb exec-out screencap -p > shot.png
adb shell settings put system accelerometer_rotation 0; adb shell settings put system user_rotation 1   # landscape
adb emu kill
```

## What runs (checked on the emulator, Medium_Phone_API_35, emulator 37.3.10, -gpu host)

- `examples/topdown`: 60 fps at 1080x2400; the engine's on-screen stick moves the character (`input swipe`).
- `examples/pushover` (GPU# components, GPU physics with 221 bodies, acoustics): physics kernels precompiled, ~10-17 fps
  at full resolution on the emulator (gfxstream), rotation to landscape and back, home + resume (surface lost and
  recreated, the clock held).
- `examples/cpu-components` (CPU components from `libsgcpu_<hash>.so`): after 120 frames at a fixed 1/60 s, every
  component's values (`--dump-components`) equal the macOS player's within 1e-3.
- `examples/animation-playground` (68 MB of Synty characters and clips, GPU# components, UI, particles, physics,
  `--orientation landscape`): skinned soldiers marching on the GPU, the UI panel answers taps (Cheer), keys from
  `adb shell input keyevent` reach the game, home + resume, no ANR while loading; V moves the drill squad to its CPU
  component (MarcherCpu): "marching on the CPU".

- Mobile API checks on `examples/touch-lab`: tilt via `adb emu sensor set acceleration 6.9:6.9:0` turns the reading
  from (0, -1, 0) to (-0.69, -0.72, 0) and the spirit level follows; a double tap brings the keyboard up
  (`mInputShown=true`), a key typed on it reaches the game (`typed 106`, "j"), it survives a rotation, a second double
  tap puts it away; with `cmd overlay enable com.android.internal.display.cutout.emulation.tall` the insets read
  126 px on top (84 view pixels) and the menu button moves below the cutout; a release APK signed with a scratch keystore
  installs and is not debuggable; the icon is in the APK (`aapt2 dump badging`).

## Not there yet

- `examples/ui-kit` does not run on the emulator: its one big UI compute shader (GameUi, 226 KB of SPIR-V) keeps the
  host's Metal compiler busy for 12.5 minutes through the emulator's MoltenVK and then fails
  (`vkCreateComputePipelines` -1000012000), and every other pipeline of the app waits behind it meanwhile (Metal compiles
  one at a time per process). Natively on the Mac it compiles in 7.5 s cold; a phone's own driver compiles it (not yet
  run on a device). Runtime follow-ups: retry a failed component pipeline with the plain SPIR-V; don't let
  `sg_game_load` wait behind queued component pipelines.

- The first start of a game on a device builds every driver pipeline inside `sg_game_load` before the first frame
  (physics kernels already build in the background). On the emulator that is the host compiling Metal: 2-3 minutes cold
  for animation-playground, ~11 s once the pipeline cache in `<files>/data/cache` is warm (a `-read-only` emulator
  starts cold every boot). Next: progressive scene pipelines in the runtime, a loading picture meanwhile.
- A Windows or Linux host for the export (the bake uses the macOS player).
