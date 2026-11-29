# Handover: android (Android port)

Status 2026-11-29: Android runs end to end on the emulator. Read docs/android.md first (build, export, run, what works).

## What is there
- `node build.mjs --android [--abi arm64-v8a|x86_64|all]` → build/android/<abi>/libsgpu.so + libsgpu-player.so (NDK
  30.0.16248370 in ~/Library/Android/sdk/ndk, API 28 minimum). Both ABIs compile and link; only arm64 was run.
- android/player/main.c: NativeActivity player (two threads: activity thread pumps input/lifecycle, game thread loads and
  renders), asset extraction keyed by build stamp, sg_set_file_system + SG_CONTEXT_BAKED_ONLY, suspend / surface
  lost+recreated / display / trim memory (mobile-runtime's API), sg_input_touch + set_touch_screen (input's API), keys
  + gamepad as JS key codes, Back = Escape (held 0.5 s = leave), test extras (--frames, --scene, --screenshot, --input,
  --touch, --pause-at, --env, --dt, --no-vfs).
- tools/android/: sdk.mjs (finds SDK/NDK/build-tools across ANDROID_HOME (Homebrew's, nearly empty) and
  ~/Library/Android/sdk), apk.mjs (aapt2 link, libs stored + zipalign -P 16, apksigner with ~/.android/debug.keystore),
  export.mjs (Android libs + macOS bake from the same source hash, retried up to 3x when teammates edit src/ mid-export),
  run.mjs (device or headless emulator, install, start, per-pid logcat as AGPU_EXPORT lines, screencap).
- tools/export.mjs --target android wired (editor-mobile's Export panel uses it and run.mjs; their end-to-end run passed).
- Runtime changes (mine): push descriptors optional + runtime transient-set choice (context.c, pipeline.c, core.h),
  VK_KHR_android_surface + SUBOPTIMAL ignored on Android (view.c), mac/compat builds for Android (st_mtim, gettid,
  timed waits), physics.c includes compat on Android.

## Emulator
- Needs emulator 37.3.10+ with `-gpu host` (Vulkan 1.3 via gfxstream/MoltenVK). I updated the SDK's emulator from
  35.2.10. 35.2 host = Vulkan 1.2, swiftshader = 1.2 without dynamic rendering/BDA: unusable.
- Start: `ANDROID_SDK_ROOT=~/Library/Android/sdk ~/Library/Android/sdk/emulator/emulator -avd Medium_Phone_API_35 -no-window -no-audio -gpu host -no-snapshot -no-boot-anim`
  (ANDROID_SDK_ROOT must be overridden: the shell's points at Homebrew's folder, and the emulator panics).

## Verified (screenshots in the scratchpad of the android session)
- topdown 60 fps; engine stick via `input swipe` moves the player.
- pushover: physics 221 bodies, rotation, home/resume.
- animation-playground: landscape, UI tap, keys, home/resume, no ANR during load.

- CPU components: export compiles cpu/<hash>/game.cpp per ABI → lib/<abi>/libsgcpu_<hash>.so; comp_cpu.c (__ANDROID__)
  dlopens it by name. cpu-components values == macOS within 1e-3; animation-playground MarcherCpu runs.
- Render scale: automatic (long side <= 1600), sgpu.mobile.renderScale, --render-scale (setBuffersGeometry).
- The lead runs a visible read-only emulator emulator-5560: never touch it. Mine is emulator-5554 (-read-only too, since
  the AVD is shared); start it with ANDROID_SDK_ROOT and ANDROID_HOME both = ~/Library/Android/sdk.

## Next
- First-start load: scene/engine pipelines inside sg_game_load (2-3 min cold on the emulator: host Metal compiles);
  progressive scene pipelines + a loading picture. Physics kernels are already async.
- Done since: device motion (ASensorManager → sg_input_motion, screen axes via Display.getRotation, only when the game
  reads motion: touch.json readsMotion from package.mjs), soft keyboard (JNI toggleSoftInput + WindowInsets ime check,
  getUnicodeChar → sg_input_text), cutout/system-bar insets (JNI WindowInsets + shortEdges theme), icon (sgpu.icon or a
  rendered picture), release signing (--release requires --keystore; env:/file: passwords), user event 1112 render scale.
- On a real phone: check Mali/Adreno (maxPushDescriptors, BC textures absent → mobile-runtime's decode path, ASTC).
