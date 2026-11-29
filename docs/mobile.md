# A&GPU on phones: the runtime side

Android (`android/`, `docs/android.md` when it lands) and iOS (`ios/`, `docs/ios.md`) are thin hosts. Everything below is
platform-neutral and lives in `include/sgpu.h` ("mobile: files, lifecycle, display"), `src/core`, `src/game` and
`src/audio`. The macOS player can simulate each piece (see "Trying it on a Mac"), so a phone is never needed to see it.

## The host's calls

| When | Call |
|---|---|
| Before `sg_context_create` | `sg_set_file_system(&{game_root, data_dir, cache_dir?, callbacks?, kernel_dir?, version})` |
| Creating the context | `flags \|= SG_CONTEXT_BAKED_ONLY` (no compiler ever runs) |
| Surface ready | `sg_view_create_hwnd(ctx, ANativeWindow* / CAMetalLayer*, w, h)` |
| Every size / inset / rotation change | `sg_view_set_display(view, &{width, height, scale, safe_left/top/right/bottom, orientation, refresh_hz})` |
| Frame pacing | `sg_view_set_frame_rate(view, 30 / 60 / 120 / 0)` |
| Background (onPause, willResignActive) | `sg_game_set_suspended(game, 1)`, then destroy the view or `sg_view_surface_lost(view)` |
| Foreground | new view or `sg_view_surface_recreated(view, window, w, h)`, then `sg_game_set_suspended(game, 0)` |
| onTrimMemory / didReceiveMemoryWarning | `sg_context_trim_memory(ctx, 0 warning / 1 critical)` |
| Saves | write under `sg_data_dir()` |
| Capability report | `sg_context_features(ctx)` (`SG_FEATURE_*`), `sg_context_get_limits(ctx, &limits)` (`limits.missing` lists what the device lacks) |

## Files: a read-only game root

`sg_set_file_system` makes the game's folder read-only and puts a writable overlay beside it (`src/core/vfs.c`):

- a read of `<game_root>/<rel>` takes `<cache_dir>/root/<rel>` when that exists, else the root;
- a write to `<game_root>/<rel>` goes to `<cache_dir>/root/<rel>`, and parent folders are created there;
- a folder listing merges the two;
- with `callbacks` (Android `AAssetManager`), the root needn't be a real folder: a file is fetched once through
  `read_file` into the overlay (a lazy extraction), and folders through `list_dir`;
- `version` (versionCode / CFBundleVersion): when it changes, the overlay starts over.

Every file call of the runtime goes through it: `sg_read_file` / `sg_write_file` and friends (`files.c` maps them on
Windows), and on POSIX the Win32 calls of `mac/compat` plus `fopen` (the prelude routes the runtime's own sources to
`sg_compat_fopen`). That covers miniaudio, cgltf and stb too. External compilers (glslang, dxc, gsc, c++) get the
overlay's real paths.

The shipped cache (`game/.sgpu/cache`: the SPIR-V, the GPU# GLSL, the autotune decisions) is read in place, while
`pipelines.bin` and anything a run makes land in the overlay.

**The macOS app's signature.** The status file listed a known issue: an exported `.app` broke its own signature on
the first run. That is fixed. The player inside a `.app` (game folder under `Contents/Resources`) now uses this mode by
itself, with its data in `~/Library/Application Support/<bundle id>`. `SGPU_DATA_DIR=<dir>` names another folder, and
`SGPU_DATA_DIR=0` restores the old behaviour (the packager's compile step uses that to fill the bundle).
`tools/package.mjs` now verifies with `--baked` and fails if the bundle changes by a single byte. This was checked
with `codesign --verify --deep --strict` before and after a run.

## Baked only

`SG_CONTEXT_BAKED_ONLY` clears `tool_dir` and sets a process-wide switch:

- `sg_find_tool` finds nothing;
- `sg_run_process` returns -1;
- gsc is never looked for, and the machine-wide SPIR-V cache is off.

A module the export didn't bake fails the load with `baked: missing <name> (<stage>, <key>.spv): not in the game's baked
cache; export the game again` in `sg_game_diagnostics`. The cache keys hash the GLSL text, so a runtime newer than the
bake has new keys: re-export after an engine change. For example, the uniforms grew for the safe area, which changed
every key.

The export bakes everything a phone needs, with the same code paths as macOS:

| What | Where it comes from |
|---|---|
| Every pass and component's SPIR-V, the GPU# GLSL, autotune | `tools/package.mjs` warms it by running the packaged player once per scene |
| Physics kernels | `sgpu-shaders/physics/*.spv`, found at `kernel_dir`, else `<game_root>/.sgpu/kernels/physics`, else `<game_root>/../sgpu-shaders/physics` |
| CPU components | a native library; on iOS no `dlopen` of an unsigned library (see "Still to do") |

## Lifecycle

`sg_game_set_suspended(game, 1)`:

- releases every key;
- tells each module through the new `sg_module.suspend` callback: the audio module stops its output device and makes
  the iOS `AVAudioSession` inactive;
- drains the GPU, so the host may destroy the surface;
- writes the pipeline cache, because a phone ends a background app without warning.

While suspended, `sg_game_update` and `sg_game_render` do nothing. The clock holds, so there's no catch-up burst on
resume. The acoustics GPU work is per-frame, so it stops with the frames.

The audio device also opens on a thread of its own now. On an emulator without audio, AAudio's open took around 50 s,
and the load no longer waits for it.

## Display

`sg_view_set_display` reaches the shaders through the `SG_Uniforms` block, which grew from 208 to 240 bytes:

| GLSL | GPU# | Meaning |
|---|---|---|
| `iSafeArea` | `Screen.Insets`, `Screen.SafeArea` (a Rect from the top left) | insets left, top, right, bottom in render pixels (the host's view pixels scaled to `iResolution`) |
| `iScreenScale` | `Screen.Scale` | pixels per point (Android density / 160, iOS nativeScale) |
| `iOrientation` | `Screen.Orientation`, `Screen.IsPortrait` | 0 unknown, 1 portrait, 2 landscape, 3 portrait upside down, 4 landscape right |
| `iResolution.xy` | `Screen.Size`, `Screen.Aspect` | |

The UI module honours the safe area:

- `Ui.Screen`, and the top-level layout of `Ui.BeginColumn` / `Ui.Next`, are the safe area;
- `Ui.FullScreen` is the whole screen, for backgrounds (`examples/ui-kit` shows both);
- on-screen touch controls read the same data through `sg_game_display` (input, `src/game/touch.c`).

`SGPU_SAFE_AREA` is defined in every pass that has these uniforms. `Screen` is GPU-only; CPU components don't have it
yet.

**Frame pacing.** `sg_view_set_frame_rate(view, hz)` makes `sg_view_begin` sleep until the next frame is due. The
schedule advances in whole intervals and resets after a stall. A capped rate presents on FIFO, so frames never tear and
the GPU rests between them. Use 30 on battery or when hot (thermal-friendly), 60 by default, and 120 where the display
has it; 0 means the display's rate.

**Surface loss.** `sg_view_surface_lost` destroys the swapchain and surface but keeps the view's render targets, and
renders return at once. `sg_view_surface_recreated(view, window, w, h)` makes a new surface and swapchain, and the
game's per-view targets survive. Destroying and recreating the view also works.

## Progressive load: the scene's pipelines

**What changes.** `sg_game_load` no longer creates the scene's 26 engine pipelines itself:

- `scene_render_init` queues them in a pipeline batch (`src/core/pipeline_batch.c`). Between `sg_pipe_batch_begin` and
  `_end`, this thread's pipeline creations become jobs.
- 1-4 worker threads create the pipelines into the driver's shared cache, which is persisted as always.
- The scene draws nothing until all of them exist. The game's passes go on, and so do the components' own progressive
  load and UI.
- `iLoadDone` / `iLoadTotal` count the scene's pipelines too, so a loading screen sees them; `sg_game_loading(game,
  &done, &total)` tells the host.
- The log says `scene: N pipelines ready in X ms`.

**Switches.**

- Headless contexts wait for the batch at the first scene render, so a test's frame count still means pictures.
  `SGPU_SCENE_WAIT=0/1` forces either way.
- `SGPU_SCENE_SYNC=1` gives the old blocking load; `SGPU_PIPELINES_SYNC=1` keeps the batch on the calling thread.

**Measured on macOS (animation-playground).**

- With a cold Metal compiler cache (the first run with a MoltenVK setting that changes the generated shaders):
  - the blocking load returned after 45 s;
  - the progressive load returns after 1.3-1.5 s, and the scene arrives about 0.7 s later.

  Metal's cache is shared across processes and can't be emptied for one run, so no second cold run was made for the
  progressive case.
- With a warm Metal cache: 2.3 s blocking against 1.3 s progressive, and the pictures are identical.
- 0 validation errors; `tests/scenes` passes.

**Measured on the Android emulator** (android, emulator-5554, animation-playground; app data cleared before each run;
the host's Metal cache was warm, so this is not the 2.4-minute cold case):

- blocking: `sg_game_load` returned, and the first frame came, 14.3 s after the device was created;
- progressive: 8.1 s, with the 26 scene pipelines ready 5.5 s later in the background.

That is about 6 s off the first frame. The remaining ~8 s happens before the scene pipelines: animation clips,
textures and component discovery.

## The GPU matrix: what the runtime needs, what phones have, what it does

The runtime needs Vulkan 1.3, or **Vulkan 1.2** with the KHR extensions that became 1.3:

- dynamicRendering, synchronization2 and copy commands 2 (core in 1.3; `VK_KHR_dynamic_rendering`,
  `VK_KHR_synchronization2`, `VK_KHR_copy_commands2` on a 1.2 driver, plus `VK_EXT_shader_demote_to_helper_invocation`
  and `VK_KHR_maintenance4` where present);
- bufferDeviceAddress and timelineSemaphore (core in 1.2);
- fragmentStoresAndAtomics;
- subgroup basic, vote, arithmetic and quad in compute (GPU components).

**On a 1.2 driver** (`context.c` `create_device`):

- the features come from the extensions' structs instead of `VkPhysicalDeviceVulkan13Features`;
- volk's 1.3 entry points (`vkCmdBeginRendering`, `vkCmdPipelineBarrier2`, `vkQueueSubmit2`, `vkCmdWriteTimestamp2`,
  `vkCmdBlitImage2`) are pointed at the KHR functions;
- every SPIR-V module is rewritten from 1.6 to 1.5 on its way to `vkCreateShaderModule` (`spv_level.c`):
  - the version word changes;
  - GLSL `discard` (`OpTerminateInvocation`) becomes `OpKill`;
  - capabilities that 1.6 made core get their `OpExtension` back.

  The baked caches stay the same on every device.

`SGPU_VULKAN_API=1.2` drives a desktop GPU this way. Checked with `--validation` (which validates SPIR-V against the
device's version): ui-kit and pushover's physics ran with 0 validation errors.

Drivers below 1.2 are not taken: they predate dynamic rendering and synchronization2.

Typical phone GPUs:

- Adreno 6xx: Vulkan 1.1 on older drivers, 1.3 on recent ones.
- Adreno 7xx: Vulkan 1.3.
- Mali-G7x (Valhall): Vulkan 1.3 with recent drivers. Older Bifrost (G5x, G7x before G77): 1.1/1.2.
- iOS through MoltenVK: 1.2 core plus the 1.3 features as extensions, which MoltenVK exposes (the iOS player runs on
  it).
- The Android emulator with `-gpu host`: gfxstream over this Mac's GPU, Vulkan 1.3. android ran topdown and pushover
  on it.

| Needs / uses | Desktop | Phones | What the runtime does |
|---|---|---|---|
| BC textures (scene materials BC1/BC5 at 1024², `.dds` BC1 in passes) | yes | **no** on Adreno, Mali, PowerVR; Apple GPUs only where Metal has it | `textureCompressionBC` missing: **ASTC** where the device has it, else plain texels (below). `SGPU_NO_BC=1` forces this on a desktop |
| ASTC | no (Apple Silicon: yes) | yes | BC1 base colour and ORM are rewritten block for block as **ASTC 4x4** on upload (`texfmt.c` `sg_bc1_to_astc`, 1 B/texel, full 1024²). This is a bit-level transcode, not a search: one partition, RGB endpoints at 8 bits, 2-bit weights (0, 21, 43, 64, which are BC1's 0, ⅓, ⅔, 1). Punch-through blocks use dual-plane alpha. The frontier town differs from BC by a mean of 0.28/255; an alpha-test quad's hole is exact. `SGPU_NO_ASTC=1` skips it |
| no BC, no ASTC; normal maps (BC5) everywhere | | | decoded to RGBA8 / RG8, one mip down (512²: 1.3 MiB a layer) |
| drawIndirectCount | yes | often no | existing fallback (max plain indirect draws, `sg_cmd_draw_indexed_indirect_count`) |
| push descriptors | yes | often no | android made them optional: transient descriptor sets (`pipeline.c`, as macOS) |
| Workgroups of 1024 threads (particles `pt_scan`, acoustics `acoustics_tlas` / `_sssp`) | yes | Adreno 1024; Mali 384-1024 by generation | below 1024: **512-thread variants** (`pt_scan` with `PT_SCAN_WG=512`, `_wg512` engine shader variants via a `sgpu-variant:` line that `build.mjs` compiles). `SGPU_WG_512=1` forces them. Checked: the particles picture matches; `tests/acoustics` hole and shoebox pass 27/27 |
| Workgroups of 256 / 64 / 8x8 (everything else) | yes | yes | |
| Push constants | 256+ | 128 on Adreno and Mali | creating a pipeline whose push block exceeds the device's limit fails with the sizes in the error |
| Storage buffers per stage (bindings are a 32-slot table) | 1M+ | Adreno/Mali large; MoltenVK 31 | reported. MoltenVK on a Mac also has 31 and runs everything |
| maxStorageBufferRange | 4 GB | 128 MB-4 GB | a larger buffer's binding is clamped to the limit (`pipeline.c`), so the descriptor stays valid. Shaders reach past it through the buffer's device address, which has no such limit. Logged. With `SGPU_MAX_STORAGE_RANGE=134217728`, frontier town, Base Defense and the island never bind a buffer over 128 MB. With a 16 MB limit the clamp ran on the island with 0 validation errors |
| shaderInt64, 64-bit atomics, float16 | yes | patchy | engine shaders use none (audited `shaders/`); GPU# code that asks for int64 needs `SG_FEATURE_INT64` |
| Ray queries | some | Adreno 7xx (8 Gen 2+), Mali-G715+, Apple A17+ | optional already (`SG_FEATURE_RAY_QUERY`) |
| Conditional rendering, pipeline statistics | some | rarely | optional already |
| Compute shared memory | 32-64 KB | 32 KB | engine kernels stay within 32 KB (largest: 1024-word scans) |

`SGPU_MOBILE_LIMITS=1` makes a desktop report itself as a phone, for tests. On a device below the desktop limits,
`SG_FEATURE_MOBILE_LIMITS` is set and the log says `device: without ...`.

## Audio

miniaudio picks the platform backend by itself:

- Android: AAudio, then OpenSL ES, loaded at runtime (nothing to link).
- iOS: CoreAudio (RemoteIO). `MA_NO_AVFOUNDATION`, because `audio.c` sets the `AVAudioSession` itself through the ObjC
  runtime: the Ambient category (mixes with the player's music, follows the silent switch), active while running and
  inactive while suspended.
- macOS-only CoreAudio calls (the overload listener) are compiled out on iOS.

## Trying it on a Mac (`build/sgpu-player`)

```bash
# a phone's screen: 3x scale, notch and home indicator insets, portrait
build/sgpu-player examples/ui-kit --headless --frames 60 --width 590 --height 1278 \
    --scale 3 --safe-area 0,141,0,102 --orientation portrait --screenshot out.png
# background for 15 frames from frame 20: SGPU_SUSPEND / SGPU_RESUME lines (frame, tick and time hold)
build/sgpu-player examples/ui-kit --headless --frames 60 --suspend-at 20:15
# read-only game root + data folder, then baked-only (what a phone runs)
build/sgpu-player <game> --headless --data-dir /tmp/agpu-data
build/sgpu-player <game> --headless --data-dir /tmp/agpu-data --baked
# the phone's texture path
SGPU_NO_BC=1 build/sgpu-player examples/frontier --scene town --headless --frames 20 --screenshot nobc.png
# 30 fps pacing
build/sgpu-player <game> --frame-rate 30
```

Also:

- a minimized window suspends the game;
- `--touch` (input) turns on the on-screen controls;
- the Windows player doesn't have these flags yet; the API is the same.

## Still to do

- **Vulkan 1.1 drivers:** they need a render-pass backend in place of dynamic rendering.
- **ASTC for normal maps:** dual-plane LA blocks with the view swizzled `.ga` to `.rg`. Today normal maps use the
  decoded RG8 path.
- **CPU components on iOS:** ios is doing both sides, a static registration table in `comp_cpu.c` and linking at
  export.
- **The Windows player:** the phone flags (`--scale`, `--safe-area`, `--orientation`, `--suspend-at`, `--baked`,
  `--data-dir`, `--frame-rate`) are in `src/player/main.c` and compile (zig, Windows target), but haven't been run on
  Windows.
