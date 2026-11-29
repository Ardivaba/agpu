# mobile-runtime: handover

Owner: mobile-runtime (platform-neutral support for Android and iOS). Full reference: `docs/mobile.md`. Nothing is
committed (the lead commits).

## What landed

**API (`include/sgpu.h`, section "mobile: files, lifecycle, display")**
- `sg_set_file_system`, `sg_data_dir`
- `SG_CONTEXT_BAKED_ONLY`
- `sg_game_set_suspended`, `sg_game_suspended`
- `sg_context_trim_memory`
- `sg_view_set_display` (`sg_display_desc`, `SG_ORIENTATION_*`)
- `sg_view_set_frame_rate`
- `sg_view_surface_lost`, `sg_view_surface_recreated`
- `SG_FEATURE_BC_TEXTURES` / `ASTC` / `ETC2` / `INT64` / `FLOAT64` / `ATOMIC_INT64` / `DRAW_INDIRECT_COUNT` /
  `MOBILE_LIMITS`
- `sg_context_get_limits` (`sg_context_limits`, including `missing`)

**Internal**
- `core.h`: `sg_vfs_map`, `sg_baked_only`, `sg_view_get_display`, `sg_view_pace`, `sg_bc_*`,
  `sg_pipeline_cache_save_now`.
- `module.h`: `sg_game_display`, and the `sg_module.suspend` callback.

**Files**
- `src/core/vfs.c`: the read-only root plus writable overlay, with callbacks for a lazy extraction and a `version`
  reset.
- Mapping happens in `mac/compat`: CreateFileW, stat, FindFirstFile (merged listing), mkdir, rename, unlink, and
  `fopen` via `sg_compat_fopen` (prelude, `SGPU_BUILD` sources only). On Windows it is in `files.c`.
- External compilers get the overlay paths: glslang, dxc, gsc, c++. The CPU library is `dlopen`ed from the overlay.

**Signed macOS app**
- The player inside a `.app` uses the overlay by itself (`~/Library/Application Support/<bundle id>`); `SGPU_DATA_DIR`
  overrides it.
- `tools/package.mjs` warms with `SGPU_DATA_DIR=0` and verifies with `--baked`. Verification fails if the bundle
  changes by a byte.
- Checked: `codesign --verify --deep --strict` passes before and after a run (ui-kit).

**Baked-only**
- No process is ever spawned.
- A missing module reads `baked: missing <name> (<stage>, <key>.spv) ...`.
- ios saw it work end to end on Catalyst, and an old bake fails cleanly.

**Lifecycle**
- Suspend releases keys, runs each module's suspend hook, drains the GPU and saves the pipeline cache; update and
  render become no-ops and the clock holds.
- Audio: the output device stops and starts again (`sg_audio_suspend`); on iOS the AVAudioSession goes inactive and
  active (Ambient).
- Checked: `--suspend-at 20:15` holds the frame, tick and time; a null-backend device test shows the callbacks stop
  and resume.

**Audio device open is asynchronous**
- The engine runs without a device, and a thread opens and starts it.
- Fixes android's 50 s load on an emulator without audio. The audio-dsp integration test passes.

**Display**
- The uniforms grew from 208 to 240 bytes: `iSafeArea`, `iScreenScale`, `iOrientation`, plus `#define SGPU_SAFE_AREA`.
- GPU#: `Sandbox.Screen` (`Size`, `Aspect`, `SafeArea`, `Insets`, `Scale`, `Orientation`, `IsPortrait`) and
  `Ui.FullScreen`.
- `Ui.Screen` and the top-level layouts are the safe area. `examples/ui-kit`'s backdrop now uses `Ui.FullScreen`.
- Checked: screenshots at 590x1278 with insets 141 / 102.

**Frame pacing**
- `sg_view_begin` sleeps to the cap, and a capped rate forces FIFO.
- Checked: 90 frames at 30 Hz take about 3 s longer than uncapped.

**Surface loss and recreation** (Android `TERM_WINDOW` / `INIT_WINDOW`; android uses it).

**GPU limits**
- BC is decoded to RGBA8 / RG8 one mip down when `textureCompressionBC` is missing (`texfmt.c`, scene textures,
  `.dds`). `SGPU_NO_BC=1` forces it; the frontier town looks identical.
- Pipelines with push constants over the device limit fail clearly.
- Particles and acoustics turn off on devices whose workgroups are under 1024 threads.
- The capability report logs `device: without ...`; `SGPU_MOBILE_LIMITS=1` simulates a phone. The matrix is in
  `docs/mobile.md`.

**mac/compat SRWLOCK is a real `pthread_rwlock`** (the lead asked)
- Condition variables have their own mutex and wake counter.
- Checked: pushover's physics runs.

**sgpu-player (macOS) flags**: `--scale` (alias of input's `--display-scale`), `--orientation`,
`--suspend-at F[:N]`, `--baked`, `--data-dir`, `--frame-rate`. A minimized window suspends the game.

**Builds**: macOS `node build.mjs` is green; the web build is green; the touched C files compile for Windows
(`zig cc -target x86_64-windows-gnu`).

## Round 2 (the lead's steps 1-6)

1. **Vulkan 1.2 drivers**
   - What: the KHR extensions with volk's pointers aliased, and SPIR-V rewritten from 1.6 to 1.5 (`src/core/spv_level.c`).
   - Check: `SGPU_VULKAN_API=1.2 --validation` runs ui-kit and pushover with 0 errors.
2. **ASTC**
   - What: BC1 is rewritten as ASTC 4x4 at upload (`texfmt.c`), with an RGBA8/RG8 fallback.
   - Check: frontier town mean diff 0.28/255 against BC, and the punch-through alpha hole is exact (`alphatest.c` in the
     scratchpad).
3. **512-thread workgroup variants** (`pt_scan`, `acoustics_tlas` / `_sssp`)
   - What: `build.mjs` compiles shader variants from `sgpu-variant:` lines.
   - Check: `SGPU_WG_512=1`: the particles picture matches; acoustics hole + shoebox 27/27.
   - **My bug, fixed:** a dangling `else` after the `PIPE` macro left the 1024-thread pipelines unset, which crashed
     every acoustics game on macOS for about 20 minutes (basedefense-responsive reported it). Fixed and rebuilt.
   - Note: the shoebox "deterministic" check fails sometimes in either mode; it is flaky.
4. **Storage-buffer range**
   - What: bindings are clamped to `maxStorageBufferRange` and logged.
   - Check: no current scene binds over 128 MB; the clamp path ran clean under validation with a 16 MB limit.
5. **CPU components on iOS:** handed to ios at the lead's direction (runtime registry plus export linking).
6. **Windows player:** the phone flags are added and compile for Windows.

Environment: Xcode is installed but its license isn't accepted, so plain `cc` fails. Build with
`DEVELOPER_DIR=/Library/Developer/CommandLineTools` until the developer runs `sudo xcodebuild -license accept`.

## Round 3: progressive scene load

- **What:** `src/core/pipeline_batch.c` creates the pipelines on workers; the scene skips drawing until they're ready;
  `sg_game_loading` and `iLoadDone` / `iLoadTotal` include them.
- **Measured on macOS:** cold, the blocking load returned after 45 s; progressive returns in 1.3 s (the scene follows
  0.7 s later, warm). Details in `docs/mobile.md`.
- **Android emulator** (android, warm host Metal cache): the first frame came at 14.3 s blocking and 8.1 s
  progressive (pipelines ready 5.5 s later). Next: the remaining ~8 s (clips, textures, component discovery) can move
  out of `sg_game_load` the same way.
- **Render scale:** user event 1112 is documented in `sgpu.h`; android and ios apply it in their hosts (Office Blast
  asked for it).

## Web acoustics (fixed, at the lead's direction via blast)

Three causes, all fixed:

1. **spvweb `lower.js`:** a select over a struct or array with a scalar condition (AcNode, SgText) is split member by
   member, and a vector select gets its condition splatted. Before, naga rejected acBlas and UI `Panel` code.
2. **`tools/web/export.mjs`:** the engine's barrier kernels go through `uniformity.js` in headless Chrome during the
   export (`--no-uniformity-fix` skips it).
3. **`acoustics_module.c`:** readback buffers no longer ask for the web's GPU-only atomics arena.

Check: a web export of audio-showcase runs acoustics in Chrome with no shader errors, and Base Defense's cache
translates 981/981 (978 before).

## iOS simulator finding (from ios)

The simulator's GPU allows only 31 buffers per stage and has no argument buffers ("34 were used"). Real iPhones should
be fine. A pipeline-level check that splits or warns on more than 31 storage buffers would help A11-class devices
(Tier 1 argument buffers).

## Big UI programs on the Android emulator (android's UI Kit trace)

**(a) Retry with plain SPIR-V.** This already existed: `pipeline.c` retries with the plain module when a `-O` one is
refused. UI Kit's modules have no other variant: they are glslang's plain output, and no `.plain.spv` or `.alt.spv`
exists. A refusal with nothing to fall back to is now logged with its size: `[pipeline] the driver refused a compute
module (-1000012000, 221 KB of SPIR-V, no other module to fall back to)`, seen on the emulator.

**(b) The load waiting behind the big program.** `components.Copy` is now created before `rebuild` queues the game's
programs. On the emulator (emulator-5582, which I started and stopped myself), `sg_game_load` still returned only when
the GameUi compile failed, 717 s in. gfxstream appears to serialize the guest's Vulkan calls behind one long host
compile, so no ordering inside the runtime avoids it.

**(c) Shrinking the program.**

- The 226 KB GameUi.OnUpdate has 152 functions, all live, and no per-call table copies (0 stores of constant arrays).
- `spirv-opt -O` inlines it to 611 KB.
- Natively, cold (`SGPU_SPIRV_SALT` forces a cold Metal compile), it compiles in:
  - 2.0 s with the stock MoltenVK;
  - 3.7 s with the emulator's own MoltenVK 1.4.0;
  - 2.2 s with gfxstream's `MVK_CONFIG_USE_METAL_ARGUMENT_BUFFERS=1` / `USE_MTLHEAP=1`.
- The 12 minutes are gfxstream's, not the shader's or MoltenVK's.
- `sg_spirv_noinline` (DontInline on shared functions) measured 2.26 s against 2.05 s, so it is opt-in only
  (`SGPU_NOINLINE=1`).
- A real phone's time is the next measurement.

## Next

1. Vulkan 1.1 drivers need a render-pass backend.
2. ASTC for normal maps (dual-plane LA blocks with a swizzled view).
3. A Windows run of the phone flags.

## Team notes
- **android**: uses everything; Android is end to end on the emulator.
- **ios**: Catalyst is end to end with the baked game; it is waiting on Xcode for the simulator.
- **input**: reads `sg_game_display` for the touch controls (`src/game/touch.c`).
- **editor-mobile**: codes against `sg_view_set_display`, `sg_game_set_suspended` and `sg_view_set_frame_rate`.
  `sg_view_set_frame_rate` takes a float.
