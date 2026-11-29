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

## Virtual geometry on the simulator (written, NOT verified)

Same pattern as the scene's lists: scene_vg.c / scene_vg_render.inl keep draw_info_prev / draw_aux_prev on emulation
devices (core->emulate_indirect), copied from the live buffers before the frame's first selection (vg->prev_epoch), and
the draws read them (scene_vg_bindings binding 18, sg_scene_get_virtual_draw_data). Builds on macOS. Unverified: the
check (island-gs headless with SGPU_NO_BC=1 SGPU_EMULATE_INDIRECT=1 SGPU_EMULATE_BASE=1 SGPU_SPLIT_IMAGES=1
SGPU_TRIM_LAYOUTS=1 against a reference) was stopped at the developer's request (Mac kept quiet). Also unverified: VG
selects several times a frame (shadow, camera, corrective post pass); the copy is of the state after last frame's final
pass, so draws of earlier passes may use later passes' records (overdraw, not wrong materials). Run that comparison next.

## Simulator: wrong textures on scene meshes (fixed)

Office Blast's floor showed other textures (an atlas) on the simulator. Cause: the scene's draw records set
firstInstance = draw index d and the vertex shader reads draw_info[d] = (instance slot, material), which the cull writes
in atomic-append order. Emulated indirect draws (indirect_emu.c) use last frame's records, but draw_info was this
frame's: a record got another draw's material. Fix: on emulation devices the scene keeps draw_info_prev (copied from
draw_info before the frame's cull, scene_render.c cull_dispatch / the main cull), and the draws read it; and
sg_view_begin waits for everything submitted (view.c) so the records read are complete. Reproduced and checked on macOS
(office-blast tools/shot.mjs --play with SGPU_NO_BC=1 SGPU_EMULATE_INDIRECT=1), then on the iPhone 17 simulator.
Not covered: virtual geometry's own draw_info (scene_vg) — same pattern if a game uses it on the simulator.
Debug switches left in: SGPU_EMU_SKIP=plain|indexed, SGPU_EMU_NOHOOK=1 (macOS bisecting).

## Office Blast on the simulator (lead's bug, fixed)

"cannot reserve 'texture'/'sampler' resource locations ... array<..., 256> sg_comp_textures" came while the context was
created: MoltenVK reloading the driver pipeline cache (pipelines.bin in Library/Caches) written by an older build, whose
MSL had the 256/64 arrays (before the 12-slot cap). The cache file now has its own name where modules are rewritten
(context.c: pipelines-rw2.bin; bump it when the rewrites change). Re-exported Office Blast: iPhone 17 and iPhone 18 Pro
Max simulators show the menu and a match (--tap "F:X:Y" in the iOS player presses PLAY), no such errors. Silenced runs:
SGPU_AUDIO_BACKEND=null SGPU_AUDIO_SILENT=1 (run.mjs passes SGPU_* on).

## Latest (measured with slot --exclusive, nothing else on the GPU)

- Office Blast "slowdown": none. macOS headless 3000 frames flat at ~12 ms GPU (with and without the audio mix); the
  Catalyst app 100 s at 60 fps, 12.3-12.9 ms GPU. The earlier 2 s/frame came from other jobs on the GPU at the same time.
- Simulator, iPhone 18 Pro Max: touch-lab 60 fps with its UI text (texture arrays shortened to 12 on the simulator:
  pipeline.c spirv_clamp_image_arrays + comp_module.c comp_tex_slots); frontier 60 fps, view correct (the odd camera
  earlier was a frame caught during the contended 0.4 fps run); pushover 8-25 fps; cpu-components values check.
- examples/touch-lab: the last stats line split in two (it ran off the right edge in portrait).
- Launch screen black: tools/ios/package.mjs compiles a one-colour asset catalog (LaunchBlack) with actool into
  Assets.car and names it in UILaunchScreen.UIColorName (device + simulator). Checked: launch screenshot black with the
  loading spinner.
- MoltenVK's "Blending is enabled for attachment with format R32G32_UINT" warning: a MoltenVK 1.4.2 false positive (it
  warns for any non-blendable attachment whatever blendEnable says; pipeline.c format_blends already keeps blending off
  on integer targets). Dropped in context.c debug_callback; tests/components: 0 of them (was 68), all pass.
- tools/ios/run.mjs passes SGPU_* env vars to the app (Catalyst: open --env; simulator: SIMCTL_CHILD_).

## Simulator: the full engine (2026-11-29 evening; paused at the developer's request)

The simulator's Metal is GPU family Apple 2. Four fallbacks, all OFF on real devices (TARGET_OS_SIMULATOR, or env):
- `core->trim_layouts` (pipeline.c, TARGET_OS_IPHONE; SGPU_TRIM_LAYOUTS=0/1): set-0 layouts hold only the bindings the
  modules use (SPIR-V entry-point interface, -O and plain twins included).
- `core->split_image_set` (pipeline.c, simulator; SGPU_SPLIT_IMAGES): set 0's images move to set 3 (SPIR-V decoration
  rewrite in create_module, a second set layout, sg_cmd_bind binds both) so set 0 stays one argument buffer; sets 1/2
  that the modules never use are left out of the layout and their binds dropped (vkCmdBindDescriptorSets hook).
- `core->emulate_indirect` (src/core/indirect_emu.c, simulator; SGPU_EMULATE_INDIRECT): indirect-usage buffers live in
  host-visible memory and indirect draws are read on the CPU at record time (a frame late) and issued plainly.
- `core->emulate_base` (src/core/base_emu.c, simulator; SGPU_EMULATE_BASE): vertex modules get base instance / base
  vertex as push constants at offset 256 (SPIR-V patch), every draw pushes them and draws from 0.
- physics: `shaders/physics/physics.hlsl` SGPU_NO_WAVE; tools/ios/package.mjs (--sdk simulator) recompiles the kernels
  that use subgroups (BroadCount, Narrowphase) with it.
All four forced on, on macOS: tests/cpu all pass (validation on, 0 errors), pushover and frontier render the same.
On the iPhone 18 Pro Max simulator: cpu-components runs with no errors and its values check (Spun 636 = 120 x 318 / 60,
Follower.Seen 636, Comet started/moved); pushover runs (physics, scene, controls; picture looked at) but at 0.4-5 fps
(GPU-bound: the main thread waits on the frame fence); frontier renders but slow (0.4 fps); touch-lab: scene and controls,
its UI text missing: the components' texture array (set 1, 64 samplers) exceeds Apple 2's 16 samplers per stage
("cannot reserve 'sampler' resource locations") — next: a smaller texture array on the simulator.
The four example apps (fresh builds) are installed on the developer's simulator (4B434831...).

Office Blast on Catalyst (lead's ask): NOT iOS-specific. It runs 60 fps / 9 ms GPU for ~30 s, then degrades to ~2 s GPU
a frame (measured with --log-fps). The macOS headless player degrades too (4000 frames took > 3 min instead of ~40 s),
so it's something in the game / engine growing over time, not the iOS player. Next: find what grows (draw / dispatch
counts per frame over time). Player A/B env added: SGPU_TOUCH_SCREEN=0, SGPU_SET_DISPLAY=0, SGPU_DISPLAY_SCALE,
SGPU_DISPLAY_HZ.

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
