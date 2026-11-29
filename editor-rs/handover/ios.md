# Handover: ios (iPhone / iPad, device and simulator)

Brief: `mobile-brief.md`. Docs: `docs/ios.md` (everything below in more words).

## State (2026-11-29)

Xcode 27.2 is installed in /Applications but its license is not accepted yet (`sudo xcodebuild -license accept`, the
developer's): until then the SDKs and simctl refuse, and builds need DEVELOPER_DIR=/Library/Developer/CommandLineTools. Everything above the SDK was built and run as **Mac Catalyst** (the same UIKit player, `-target
arm64-apple-ios16.0-macabi` against the macOS SDK's iOSSupport), which needs no Xcode:

- `examples/topdown`: packaged with `tools/ios/package.mjs --sdk catalyst`, run baked-only (SG_CONTEXT_BAKED_ONLY) through
  UIKit, CAMetalLayer, CADisplayLink: 2048x1536, ~90 fps. Picture looked at.
- `examples/pushover` (GPU# + physics, 230 bodies): runs, 27 fps at 2048x1536 (37 ms GPU) on the M1 Pro. A cold launch
  spent 18 s compiling Metal pipelines (fresh Metal cache for a new bundle id), so the load now runs on a background
  queue with a spinner (iOS kills apps that block didFinishLaunching ~20 s). Picture looked at.
- `examples/touch-lab`: input's on-screen controls (stick, look pad, KEY button, menu) drawn through the UIKit player
  with sg_input_set_touch_screen(1). Picture looked at.
- `examples/frontier` (247 MB app, Synty town): 88 fps at 2048x1536 after loading, touch controls (stick, RUN, JUMP).
  Picture looked at.
- macOS `node build.mjs` + topdown headless still fine after the shared changes.

Screenshots: the scratchpad of this session (`.../scratchpad/ios/{topdown-catalyst,pushover2,touchlab,frontier}.png`);
An app baked by an older runtime fails with "baked: missing ..." on screen (and exits under --quit-after): export
again after engine changes. Re-make with `node tools/ios/run.mjs <App> --screenshot f.png -- --quit-after N`.

## Simulator results (Xcode 27.2, iOS 27.2 runtime, iPhone 18 Pro, headless)

- iOS 27 requires the UIScene life cycle: the player now has SgSceneDelegate + UIApplicationSceneManifest (package.mjs).
- run.mjs: the app's stdout/stderr go to files in the app's data container (the simulator won't write elsewhere),
  followed and streamed; "container" in the result; an app that ends without SGPU_RESULT is ok:false.
- topdown: 60 fps 804x1748, rotation at frame 180 → 1748x804 with the controls in the safe area, background at 7 s:
  "suspended at frame 217" / "resumed at frame 217", back to 60 fps. Screenshots looked at.
- pushover / frontier / touch-lab / cpu-components: the simulator's Metal is GPU family Apple 2 (31 buffers per stage,
  no indirect draws, no subgroups): compute pipelines and indirect draws are refused (logged by MoltenVK / the
  engine). Not a phone limit (iOS 16 devices are Apple 4+). These ran fully as Mac Catalyst (above). A real device run
  is the next check.
- Launch screen is white (UILaunchScreen without a color asset); a black one needs an asset catalog (actool) — later.

## CpuComponent on iOS (lead's ask: "Do mobile games support CpuComponent?" — yes)

Compiled into the app at export and registered by hash (docs/ios.md "CPU components"): `sg_cpu_register_static`
(sgpu.h, comp_cpu.c registry checked first everywhere), `tools/package.mjs --keep-cpu-source`, `build/<target>/link.json`,
`tools/ios/package.mjs` compiles + `ld -r` + relinks. Checked on Catalyst with examples/cpu-components: Spun 324 = 120 x
162 ticks / 60, Follower.Seen 324, Comet started/moved; tests/cpu/run.mjs on macOS all passed. Player: `--dump-components
FILE` (written when --quit-after ends the run) for value checks.

## What exists

- `tools/fetch-toolchain.mjs --ios` → `.toolchain/moltenvk` (MoltenVK 1.4.2 static xcframework, ios-arm64 +
  ios-arm64_x86_64-simulator, headers, LICENSE; sha256 pinned).
- `build.mjs --ios | --ios-sim | --ios-catalyst` → `build/<target>/libsgpu.a` (prelinked `ld -r`, only `sg_*` global,
  `-fvisibility=hidden -fno-common` so volk's vk* pointers never meet MoltenVK's vk* functions) + `sgpu-player`.
  `-DSGPU_STATIC_VULKAN` → `init_vulkan_loader` uses `vk_icdGetInstanceProcAddr` (src/core/context.c).
- `src/audio/audio.c`: `MA_NO_AVFOUNDATION` + no AudioObject listener under TARGET_OS_IPHONE; build.mjs compiles audio.c
  as Objective-C on iOS targets (miniaudio's iOS half includes AVFoundation).
- `ios/player/main.m`: UIKit player (touch → sg_input_touch, UIPress keys, soft keyboard via UIKeyInput, CoreMotion when
  `sgpu.motion`, sg_view_set_display on every layout, suspend/resume on resign/become active, memory warnings,
  sg_set_file_system bundle → Caches / Application Support, async load, test args --screenshot/--quit-after/--log-fps/
  --orientation/--rotate-at). `ios/player/pending.c`: weak stubs of the mobile API (the runtime's strong ones win; can be
  deleted once nobody needs them).
- `tools/ios/package.mjs` (+ `tools/export.mjs --target ios`): bake through tools/package.mjs (macOS folder), assemble
  .app, Info.plist (UILaunchScreen, orientations), icons (sgpu.icon or a headless render), sign (ad hoc / identity +
  profile for devices).
- `tools/ios/run.mjs <App.app>`: simulator booted headless (simctl), install, launch --console-pty, screenshot,
  --background-at (Settings and back), shuts down what it booted; Catalyst via `open -g` (LSUIElement: never takes focus).

Contract agreed with editor-mobile (export / run flags and JSON lines), input (touch API) and mobile-runtime (files,
baked-only, suspend, display, frame rate, trim memory).

## Next, when Xcode is in

1. `node build.mjs --ios-sim` (expect small SDK differences: UIKit-only APIs, IOSurface dlopen path).
2. `node tools/ios/run.mjs $(export topdown) --screenshot ...`, then pushover, then frontier; `--rotate-at 120` and
   `--background-at 4` for rotation and the lifecycle; check the log for "suspended" / "resumed".
3. examples/touch-lab for the on-screen controls (input's).
4. Device: `--sdk device --team ...` needs the developer's account in Xcode.

## Findings for others

- (fixed by mobile-runtime: mac/compat SRWLOCK is now a pthread_rwlock; the AVAudioSession is theirs, in audio.c.)
- build.mjs staleness: an object compiled in the same instant a teammate saved the source stayed stale once
  (view.o, same mtime); a rebuild after deleting it fixed it.
