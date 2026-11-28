# A&GPU

A GPU-first game engine. A game is a Shadertoy-style project: its gameplay, physics, audio and rendering are
programs that run on the GPU, and the CPU only samples input, moves bytes over the network, plays the sound the GPU
asked for and presents frames.

- **The runtime** (`sgpu`): C11 + Vulkan 1.3, a flat C ABI (`include/sgpu.h`), a player executable. No managed code
  and no compilers in a shipped game.
- **GPU#**: gameplay in C# syntax, compiled to GLSL by `gsc` (`tools/gsharp`, .NET + Roslyn). A component is a
  `GpuComponent` (runs on the GPU), a `CpuComponent` (the same source compiled for the CPU) or a mixed one. The API
  keeps the `Sandbox` namespace and s&box-style names (`Component`, `[Property]`, `Vector3`, inches, Z up).
- **Platforms**: Windows (Vulkan), macOS (MoltenVK), the web (WebGPU: SPIR-V translated to WGSL, the runtime as
  WebAssembly).

The internal names are `sgpu`: `sgpu.h`, `sg_` prefixes, `libsgpu` / `sgpu.dll`, `sgpu-player`, the `"sgpu"` block of
`project.json`, `.sgpu/` cache folders and `SGPU_*` environment variables.

## Layout

| Path | What |
|------|------|
| `include/sgpu.h` | The public C ABI |
| `src/` | The runtime: core (Vulkan), shadertoy (projects, passes), game (ticks, state), components, physics, scene, net, audio, ui, particles, recorder, the Windows player |
| `shaders/` | Engine shaders, the GLSL that gameplay includes, the physics kernels (HLSL) |
| `mac/` | The macOS port: the Win32 calls the runtime uses, on POSIX, and the Cocoa player |
| `web/` | The web port (WebGPU), the SPIR-V to WGSL translator, the playground site |
| `tools/gsharp/` | The GPU# compiler: `GSharp.Api`, `GSharp.Compiler`, `GSharp.Analyzer`, `GSharp.CodeFixes`, `gsc`, `gsc.web` |
| `tools/` | `fetch-toolchain.mjs`, the web build and export (`tools/web`), the video pipeline, virtual geometry, the Synty asset catalog |
| `editor/` | The standalone scene editors (Win32: Dear ImGui and RmlUi front ends on the runtime) |
| `examples/` | The projects: from `classic` (a plain Shadertoy) to `frontier`, `party`, `palm-island`, `synty` |
| `tests/` | Headless tests, one folder each, run with `node tests/<name>/run.mjs` |
| `docs/`, `ARCHITECTURE.md` | The language reference (`docs/gsharp.md`), writing games, the design of each system |
| `research/`, `experiments/` | Research notes and opt-in experiments |
| `third_party/` | volk, cJSON, stb, miniaudio, fonts (each with its licence) |
| `build/` | Build output (ignored): `libsgpu.dylib` / `sgpu.dll`, `sgpu-player`, `gsharp/gsc` |
| `.toolchain/` | The toolchain (ignored): `node tools/fetch-toolchain.mjs` |

## Quick start (macOS)

```bash
brew install molten-vk vulkan-loader vulkan-headers glslang   # once; dxc for the physics kernels: see mac/README.md
node build.mjs                                                # → build/libsgpu.dylib, build/sgpu-player
~/.dotnet/dotnet build tools/gsharp/gsc -c Release            # → build/gsharp/gsc (the .NET 10 SDK), found by the runtime
build/sgpu-player examples/frontier                           # a window
build/sgpu-player examples/frontier --scene town --headless --frames 5 --width 640 --height 360 --screenshot town.png
node tests/cpu/run.mjs                                        # one test; the others: tests/<name>/run.mjs
```

Windows (`node tools/fetch-toolchain.mjs`, then `node build.mjs` → `build/sgpu.dll`, `build/sgpu-player.exe`; `--copy DIR`
copies them elsewhere) and the web (`node tools/fetch-toolchain.mjs --web`, `node build.mjs --shaders`,
`node tools/web/build.mjs`, `node tools/web/export.mjs --game examples/cube --out out/cube --compile`; see
[web/README.md](web/README.md)) are as documented below and in their READMEs. They were not run again after the engine
moved into this repository; the macOS commands above were.

The toolchain folder `.toolchain/` is not in the repository. `node tools/fetch-toolchain.mjs` (add `--web` for
emscripten and the glslang sources) downloads it; on macOS `build.mjs` links the Homebrew compilers into it.

A&GPU began inside a fork of s&box and was extracted from it: nothing of s&box is needed to build or run it. Some
examples still carry the project files of the s&box editor they were authored in (`*.sbproj`, `Assets/scenes/*.scene`),
and a few lost their character model in the move (the s&box Citizen): `examples/citizen`, `cube`, `flood-lab`,
`hypercube` and `island-gs` need another skinned model before they run again.

[ARCHITECTURE.md](ARCHITECTURE.md) is the spec. The rest of this file is the practical guide to the runtime.

# The runtime

`sgpu.dll` / `libsgpu.dylib` (C ABI in `include/sgpu.h`) is used by `sgpu-player`, the shipped game executable, and by
the editors.

## Build

Needs only the downloaded toolchain in `.toolchain/` (zig, glslang, dxc, Vulkan headers, validation layer)
and node.

```bash
node build.mjs              # incremental, parallel; → build/
node build.mjs --shaders    # only regenerate build/gen/sg_engine_shaders.h (engine SPIR-V + embedded includes)
node build.mjs --clean      # from scratch
node build.mjs --release    # -O2 without debug info
```

On macOS the same command builds `build/libsgpu.dylib` and `build/sgpu-player` with the system clang, on MoltenVK: see
[mac/README.md](mac/README.md).

Outputs: `sgpu.dll`, `sgpu.lib` (import library), `sgpu-player.exe` (+ `.pdb`s). Every `.c` under `src/` except
`src/player/` goes into the DLL, so new modules are picked up automatically. Warnings are errors in `src/core`,
`src/shadertoy` and `src/game`. Engine shaders in `shaders/engine/` are compiled to SPIR-V and embedded; every
`.glsl` under `shaders/` is embedded as an include (see [Includes](#includes)). Both binaries import only system DLLs
and the UCRT; `vulkan-1.dll` is loaded at run time (volk).

## Run

```bash
sgpu-player examples/extension                       # a window; click to capture the mouse, Esc releases
sgpu-player path/to/project.json --fullscreen
sgpu-player C:/.../shaders/Assets/shadertoy/ringgate.json --assets-root C:/.../shaders/Assets
sgpu-player examples/classic --headless --frames 60 --width 640 --height 360 --screenshot out.png --validation
```

| option | |
|---|---|
| `project` | a folder with `project.json`, or a `.json` file. Default: `<exe dir>/game` (a published game) |
| `--validation` | enable `VK_LAYER_KHRONOS_validation` (set `VK_ADD_LAYER_PATH=.toolchain/vvl`); exit code 3 on any error |
| `--width/--height` | window client size or offscreen size (default 1280x720) |
| `--fullscreen` | borderless window on the primary monitor |
| `--headless --frames N` | offscreen rendering, N frames at a fixed `--dt` (default 1/60) |
| `--screenshot out.png` | PNG of the last frame |
| `--input "F:KEY:DOWN;..."` | scripted keys for tests (`5:39:1` = right arrow down at frame 5; keys 1000-1002 = mouse buttons) |
| `--assets-root DIR` | where texture/data paths resolve when they aren't next to the project (s&box exports use `Assets/`-relative paths; the project folder's parents are searched too) |
| `--tools DIR` | glslang/dxc folder (default `%SGPU_TOOL_DIR%`, or `.toolchain` above the exe) |
| `--cache DIR` | SPIR-V + pipeline cache (default `<project>/.sgpu/cache`) |
| `--no-pointer-lock` | keep the cursor: classic Shadertoys that are dragged with the mouse |
| `--host [port]` | host a networked session (default port: `sgpu.net.port`, else 27015) |
| `--join host[:port]` | join a host (`127.0.0.1:27015`, `[::1]:27015`, a name) |
| `--name NAME` | player name sent to the session |
| `--realtime` | headless runs keep wall-clock pace (implied by `--host`/`--join` with `--headless`): frames never run ahead of the clock, but a frame slower than `--dt` still advances the game by `--dt`, so a slow peer's game clock falls behind (warned once when it is 1 s behind) |
| `--catch-up` | with `--realtime`: while frames take longer than `--dt` (screenshots every frame, a busy GPU), each advances the game by the time it took, so a slow headless host keeps its clients' clock |
| `--pace S` | headless frames start every S wall seconds with fixed `--dt` steps (a slowed `--realtime` for recording networked runs; no catching up) |
| `--gpu-times FILE` | headless: one line per frame, `frame gpu_ms wall_ms`: the GPU ms of the newest finished frame, and the wall ms this frame took (input, update, render, recording; not the `--realtime` wait) |
| `--record-dir DIR` | where recordings go (default: the Desktop, see below) |
| `--record-start F` / `--record-stop F` | headless: record frames F.. (stop at F, or at the end) on the `--dt` clock, waiting for the encoder instead of dropping; prints `SGPU_RECORD {...}` |
| `--record-realtime` | headless recordings use the wall clock and drop frames the encoder can't keep up with, as a window does |

### Video recorder

**P** starts recording the window, sound included, into
`<Desktop>\<Project>_YYYY-MM-DD_HH-MM-SS.mp4` (`SHGetKnownFolderPath(FOLDERID_Desktop)`, so a OneDrive desktop too).
Pressing **P** again pauses and resumes the same file, and **O** saves it. A paused stretch is cut out: video timestamps
continue from the pause point, and the audio is re-anchored to them at each resume with a 5 ms fade out / in, so
the file plays as one clean cut of the recorded parts (record a level, pause through the spoilers, resume). The
presses go to the recorder, not the game (Ctrl/Alt+P/O still reach the game). The top right shows a red **● REC mm:ss**
(recorded time) while recording, an amber **❚❚ PAUSED mm:ss** while paused and a **Saved: <path>** toast after O.
They are drawn onto the swapchain image after the frame was captured, so none of them is in the video. Everything
else the player sees (UI, subtitles) is.

- Format: H.264 High (BT.709, limited range) + AAC-LC 48 kHz stereo 192 kbps in a fragmented MP4, written by
  Windows Media Foundation, so nothing to install. MF picks the GPU's hardware encoder (NVENC, AMF, QuickSync) when
  there is one, else Microsoft's software encoder. Unconstrained VBR around ~0.065 bits per pixel per frame: about
  5 Mbps at 1500x860@60 (~38 MB/min) and 8 Mbps at 1080p60 (~60 MB/min), with a 2 s GOP. Odd window sizes lose their
  last column / row.
- Cost: one compute pass converts the presented frame to NV12 straight into one of 8 host-visible buffers. A worker
  thread waits for each buffer's timeline value, then encodes it; the game never waits for it. The audio is tapped
  after the master limiter into a lock-free ring and timestamped from the same start.
- Constant 60 fps: each present takes the next slot of a 1/60 s grid of the present clock (up to 3/4 of a slot early,
  so presents jittering around 60 Hz don't skip one slot and leave the next empty). A slot no present reaches (the game
  was late, or the rare frame the recorder had no free buffer for) repeats the previous frame, so the file plays
  smoothly and stays in sync with the audio. Each recording logs where its frames went: presents, captured, faster
  than 60 fps, dropped by the recorder, repeated, and a histogram of the game's frame times, which shows whether the
  game was slow or the recorder dropped frames.
- It stops and finalizes on O, on closing or quitting, on a window resize (no size changes mid-file) and on a failed
  submission (device lost). Fragmented MP4 means a crash leaves a file that plays up to its last fragment. Each
  recording is its own new file.
- `project.json`: `"sgpu": { "recorder": { "key": "P", "saveKey": "O", "enabled": true, "dir": "..." } }`: the keys are a
  letter, a digit or `F1`..`F24` (`"none"` = off), `dir` is absolute, relative to the project, or uses `%VARS%`. `--record-dir` overrides it.
- API: `sg_view_record_start / _pause / _stop / _status` (`sgpu.h`); tests: `node tests/recorder/run.mjs`.

Headless runs print `SGPU_RESULT {...}` (frames, ticks, events by type, Sound pass frames, GPU ms, validation errors). Window title:
project name + " — A&GPU". Input: JS key codes (Windows virtual keys), mouse with a bottom-left origin, raw mouse
deltas (`WM_INPUT`) → `iMouseDelta`; with the pointer locked, `iMouse` is an endless drag (as in the s&box runtime
and the web player).

## Test

```bash
node tests/run.mjs                  # core: examples, API, shipped mode, deps, scene, Ringgate
node tests/run.mjs classic api      # some of them
node tests/run-all.mjs              # every module's suite
```

All runs use the validation layer and fail on any validation error. Screenshots land in `tests/out/`.

| test | checks |
|---|---|
| `deps` | player and DLL import only system DLLs |
| `classic` | single Image pass: fragCoord origin bottom-left, exact Shadertoy colours (UNORM, no sRGB) |
| `shipped` | runs with no compiler from the SPIR-V cache; an uncompiled edit fails with a clear message |
| `feedback` | Buffer A reads itself: frame counter == iFrame + 1 every frame, trail |
| `extension` | tick clock, compute pass, `sg_state`, fixed-size tick buffer, keyboard-driven dot (exact position), events |
| `api` | C ABI like the editor: reload keeping state, compile errors mapped to `image.glsl:4`, incompatible reload + reset, pause/step, resize, events, `sg_compile_project` |
| `net` | two real-time headless players (`examples/net-dots`): the host sees the client's input, the client sees the host's replicated state |
| `sound` | Sound pass blocks rendered and streamed up to the look-ahead (no audio device headless); GPU timestamps |
| `channels` | generated project: 6-face cubemap (Shadertoy `_1`..`_5` naming) and a `state` channel |
| `scene` | `examples/scene-basic` (scene module, no Image pass) |
| `pushover` | physics example (skipped until a physics module is registered) |
| `ringgate` | acceptance: the real game, referenced in place (`../shaders/Assets`, `--shaders-root` to override); 3 huge passes, data texture, atlas, mipmapped buffers |

## Projects

A folder with only `scene.json` (no `project.json`), or a project with `"sgpu":{"scene":...}` / `"components"` and no
(or an empty) `renderpass`, runs the scene (and components) and presents the scene's colour target.
`sg_game_create_scene` makes such a game in memory for the editor's live scene mirror.


### Scenes

A project can have several scenes: `"sgpu": { "scenes": { "menu": "menu.json", "level1": "levels/1.json" }, "scene": "menu" }`.
`scenes` names the scene files (their order is their index), `scene` the one the game starts in (default: the first); a
project with only `"scene": "scene.json"` has one. Game code loads another with `sgLoadScene(index)` (GPU#:
`Scene.Load( "level1" )`), the host with `sg_game_load_scene(game, "level1")`. The request reaches the CPU through
the event ring, so the switch is two or three frames after the call, between frames: the scene is replaced and the game
starts over in it (every component starts again with its scene values, physics is rebuilt from the new bodies, `iTick`
and `iFrame` restart at 0). `iScene` (`Scene.Index`) is the loaded scene's index, in every pass, so one Image pass can
dress each scene differently. Nothing is carried across a switch yet, and meshes and textures load when the scene does
(a hitch on big scenes). The Mac player starts in a named scene with `--scene level1`. Examples: `examples/scenes` (Space loads the other scene),
`examples/frontier` (three scenes, one shared walk-around camera component; 1, 2 and 3 switch); test: `node tests/scenes/run.mjs`.

A project is a Shadertoy export (`renderpass[]`), parsed like the s&box runtime (`ShadertoyDocument.FromJson`):
output ids map buffers, `"Buffer A".."Buffer D"` names, legacy numeric ids, `inputs` with `sampler` (filter
`nearest|linear|mipmap`, wrap `clamp|repeat`, `vflip`). Pass code is inline `"code"` or `"file": "x.glsl"`
(relative to the project). Unsupported inputs (music, webcam) become noise, with a warning.

Execution per frame: due ticks (tick-rate passes in project order, then module `tick`), frame-rate passes (buffers
always A→D), module `frame`, Image, then presentation. Buffers are ping-pong: a buffer reading itself sees the last
frame; passes after it see this frame's result. Buffers are `rgba32f` at the render resolution
(view × `resolutionScale`), cleared on start, reset and resize; mips are generated when any reader samples them with
`mipmap`. Image renders to `rgba16f` and is presented clamped, bilinearly scaled and flipped into a UNORM target, so
colours are exactly what shadertoy.com's 8-bit canvas shows.

Memory convention: texture row 0 is the bottom (GL). `fragCoord = gl_FragCoord.xy` needs no flip; images with
`vflip` are flipped on upload; `noise:` and `data:` never are; only presentation flips.

Channels: `buffer`, `keyboard` (256×3 R8: held, pressed, toggled), `texture` (png/jpg, `data:file.bin` = int32 w, h +
w·h RGBA float32, `noise:rgba:256` / `noise:gray:N` byte-exact with the s&box generator, `/media/...` → noise),
`volume` (`noise3d:rgba:32`), `cubemap` (`"src": "sky.png"` is face +X; `sky_1.png` .. `sky_5.png` are -X, +Y, -Y,
+Z, -Z as on shadertoy.com; `/media/...` paths are black), and the extensions `players`, `scene`, `scene_depth` and
`state` (`sg_state` as RGBA32F texels, 4 words each, 256 per row, refreshed before the ticks and the frame passes).

Sound pass (`"type": "sound"`, `vec2 mainSound(int samp, float time)` or the older `mainSound(float time)`): blocks
of 512x8 samples (44.1 kHz) are rendered on the GPU into an RG32F target, copied into the frame's readback slot and
pushed in order to the audio module's stream once the GPU is done; at most 2 blocks a frame while less than half a
second is queued or in flight. `iTime`/uniforms are the frame's; the sample's own time is the `time` argument.

Uniforms: `iResolution, iTime, iTimeDelta, iFrameRate, iFrame, iChannelTime[4], iChannelResolution[4], iMouse,
iDate, iSampleRate` + `iTick, iTickDelta, iMouseDelta, iPlayer, iPlayerCount, iNetRole, iEditor`. `HW_PERFORMANCE`
is defined (1) as on shadertoy.com. GLSL is compiled as `#version 450`; ES identifiers that are desktop keywords
(`sample`, `filter`, `input`, `output`, `common`, `partition`, `active`, `resource`, `sampler`, `precise`, and
`buffer` in fragment passes) are renamed transparently.

## Networking

Host-authoritative snapshots (src/net, transport by the net module). `"sgpu":{"net":{"replicate":["state","Buffer A"],
"rate":20,"port":27015}}`. Clients send their input every frame; the host feeds all players' input to the `players`
texture (`sgInput(p)`, `sgPlayerKey(p, code)`) and `iPlayerCount`/`iNetRole`; every 1/rate s it copies the
replicated resources into a readback ring inside the frame and sends them when the GPU is done (no waits). Clients
copy the newest snapshot into an upload ring and apply it at the start of a frame, before its ticks, and keep
simulating locally in between. `sg_net_host`, `sg_net_join`, `sg_net_leave`, `sg_net_set_name`; example:
`examples/net-dots`.

Modules replicate through the same snapshots when named in `replicate` (`"physics"`): `snapshot_size` /
`snapshot_record` copy their GPU state into the host readback ring, `restore_record` copies it back on the client
(module.h). Physics sends its counters, free-slot stack, joints and the bodies up to the slot high-water mark (not the
contact warm-start cache); scene instances follow from the per-tick body export. Test: `netphysics` (Pushover).

Owner-predicted component fields (`[Owner]` / `[Predicted]`, see `src/components/README.md`) keep a client's own player
smooth: snapshots don't overwrite them on the owner's machine. Test: `predict` (two Pushover processes with simulated
latency, plus a control without prediction). Debug: `SGPU_NET_SIM_LATENCY_MS`, `SGPU_NET_SIM_JITTER_MS`,
`SGPU_NET_SIM_LOSS` simulate a real network on what each endpoint sends.

`sg_game_stats.gpu_ms` is the GPU time of the last finished frame: timestamps at the start and end of each frame's
command buffer, read without waiting 2–3 frames later.

## Extensions (brief)

```jsonc
"sgpu": {
  "tickRate": 60,               // fixed clock for "rate":"tick" passes (1..1000)
  "tickCatchup": 8,             // max ticks run in one frame; older backlog is dropped
  "tickBacklog": 4,             // a frame more than this many ticks behind runs one tick and drops the rest, so one
                                // slow frame can't spiral the frame rate down (0 = off: catch up to tickCatchup; networked
                                // games always catch up)
  "state": { "bytes": 65536 },  // sg_state SSBO, zeroed on reset, kept across resizes and compatible reloads
  "events": { "capacity": 256 },// GPU→CPU event ring per frame
  "players": 8,                 // rows in the players texture
  "physics": {...}, "scene": "scene.json", "net": {...}      // read by modules
}
```

Per pass `"sgpu"`: `"rate": "tick" | "frame"`, `"size": [w, h]` (fixed resolution), `"format"`: `rgba32f` (default),
`rgba16f`, `rgba8`, `rg32f`, `rg16f`, `r32f`, `r16f`, `r8`. Compute passes (`"type": "compute"`) define
`void mainCompute(uvec3 id)` (`id` = `gl_GlobalInvocationID`); `"local": [x, y, z]` (default 64,1,1) and
`"dispatch": [gx, gy, gz]` workgroups, or `"threads": [x, y, z]`, or the default: one thread per pixel of the
render resolution. In tick passes `iTime = iTick / tickRate`, `iTimeDelta = 1 / tickRate`, and keyboard "pressed"
means since the previous tick. The top-level legacy `"events": { "buffer", "row", "slots", "sounds" }` sound rows
of `../shaders` are read back asynchronously and turned into `SG_EVENT_SOUND` events (one-shots) and module
`sound_slots` calls (loops).

GPU→CPU events: `sgEmit(...)` appends 32-byte records to the ring; each frame the ring is copied to a per-slot
host buffer and emptied; the CPU parses a slot once the context timeline passes it (2–3 frames later, never a stall)
and queues the events for `sg_game_poll_events` and module `events` callbacks.

## Binding table

Set 0, push descriptors, identical for every pass (see `shaders/include/sgpu.glsl`):

| binding | resource | declared by |
|---|---|---|
| 0 | `SG_Uniforms` UBO (std140, 192 B) | pass header |
| 1–4 | `iChannel0..3` (`sampler2D` / `samplerCube` / `sampler3D`) | pass header |
| 5 | `sg_state[]` (uint SSBO) | sgpu.glsl |
| 6 | `sg_events` ring (count, capacity, dropped, records) | sgpu.glsl |
| 7 | `sg_keyboard` (local keyboard, 256×3 R8) | sgpu.glsl |
| 8 | `sg_players` (RGBA32F 256 × 4·players: 3 keyboard rows + input row per player) | sgpu.glsl |
| 9–15 | physics module | module GLSL |
| 16–23 | scene module (16..21 used) | `scene/sgpu_scene.glsl` |
| 24–31 | other modules | module GLSL |

`sgpu.glsl` helpers: `sgStateF/I/U/V2/V3/V4`, `sgSetF/I/U/V2/V3/V4`, `sgEmit`, `sgSound`, `sgSound2D`, `sgLog`,
`sgKey`, `sgKeyPressed`, `sgKeyToggled`, `sgKeyDown`, `sgInput(player)`, `sgPlayerKey*`, `sgIsTick`, `SG_KEY_*`.

## Includes

`#include "x"` / `<x>` in Common, pass code and module GLSL is expanded by sgpu (not glslang), searched in: the
including file's folder, the project folder, then the engine includes embedded in sgpu.dll (every `.glsl` under
`shaders/`, by path relative to `shaders/include` or `shaders/`, or by file name: `"sgpu_text.glsl"`,
`"scene/sgpu_scene.glsl"`). Each file is included once per pass. Because the expanded text is what gets hashed, the
SPIR-V cache key covers every included file, and shipped games (no shader folder) produce identical keys. Error
messages name the included file and its own line (`hud.glsl:12: error: ...`).

`sgpu_text.glsl`: bitmap HUD text (`sgChar`, `sgPrintInt`, `sgPrintFloat`, `SG_PRINT`).

## Shaders, caching, diagnostics

Passes are assembled as: header (uniforms, channels) → Common → `sgpu.glsl` → module GLSL → pass code → entry point,
with `#line N "file"` markers, so glslang errors read `file:line: error: message` in the pass's own file. glslang
runs out of process (one thread per pass, pipelines created in parallel); SPIR-V is cached under
`<cache>/<hash>.spv` where the hash covers the expanded source, stage and compiler arguments; HLSL (dxc) keys cover
the source's whole `#include` closure. With a context cache directory, the driver `VkPipelineCache` is checkpointed
to `<cache>/pipelines.bin` after the first successful pipeline creation, then after successful creations at most
once every two seconds; completing startup or hot reload, and normal shutdown, flush any pending changes. Each
checkpoint flushes a unique sibling temporary file before atomically replacing the previous cache. A failed write
keeps that previous cache and retries on a later checkpoint. Interrupted launches can reuse the last completed
checkpoint on a compatible GPU/driver; work since that checkpoint, including a pipeline still compiling, may need
to repeat. This does not resume a driver
compiler mid-pipeline, and independent processes sharing the same cache use last-writer-wins snapshots. Without a
tool dir (shipped games) only the cache is used.

`node tests/pipelinecache/run.mjs` checks checkpoint persistence, interrupted-process restart, concurrent
pipeline completion, and failure recovery using the real core/file code with mocked Vulkan calls (no GPU work).

## Module interface (physics, scene, audio, net)

`src/game/module.h`: a module is a static `sg_module` table registered with `SG_MODULE_REGISTER(var)`:
`glsl(project)` / `layout(project)` (pure: GLSL + binding kinds for every pass), `precompile` (publish),
`create/destroy/reset`, `bind` (resources for its bindings), `tick(cmd, tick)` after each tick's passes,
`frame(cmd)` before Image, `begin_frame(cmd)` before the ticks, `pre_tick(cmd, tick)` / `pre_frame(cmd)` before the
project's tick / frame passes, `update(dt)` on the CPU, `events(list)` and `sound_slots(rows)` after readback,
`sound_pcm`/`sound_queued` (Sound pass output). `glsl_dir(project, project_dir)` adds GLSL that depends on project files to every
project pass (the components module returns its generated structs/accessors, so an Image HUD can call
`PushoverRound_Get_Phase(0)` etc.); `snapshot_size`/`snapshot_record`/`restore_record` replicate module state
(physics, components). `sg_game_dispatch` records a compute dispatch with the exact binds of a
pass (components); `sg_game_st_project` + `st_pass_source` build programs exactly like passes.
Public entry points that modules own (`sg_net_*`, `sg_game_pick`, scene JSON, editor camera) forward to
`sg_api_hooks` registered by the module. Accessors for modules: context, project JSON/dir, assets root, state and
events buffers, Buffer A–D images, tick index/delta, render size, edit mode, local input, remote player input,
net status, CPU event injection.

## Layout

```
include/sgpu.h          public C ABI
src/core/               gpu.h contract: context, memory, pipelines, compile (+ cache), files, views (swapchain/offscreen)
src/shadertoy/          project.c (JSON → passes, GLSL assembly, includes, diagnostics), textures.c (noise/data/images)
src/game/               game.c (API, clock, input, events), frame.c (resources, recording, readbacks), program.c (compile), module.h
src/player/main.c       sgpu-player.exe (+ player.rc, sgpu.ico)
src/{physics,scene,audio,net}/   modules
shaders/engine/         present + fullscreen (embedded SPIR-V)    shaders/include/   sgpu.glsl, sgpu_text.glsl
examples/               classic, feedback, extension (+ scene-basic, pushover, scene-gltf from the modules)
tests/run.mjs           core tests (+ api_test.c); tests/<module>/run.mjs per module; tests/run-all.mjs
third_party/            volk, cJSON 1.7.18, stb_image(+_write), miniaudio 0.11.21
```

## Left out of this repository

Some example content is not here because it derives from another engine's assets: the Citizen character model and its
ragdoll data (examples cube, flood-lab, hypercube, island-gs, citizen), the Synty character models carrying animation
clips retargeted from it (`models/synty-chr` in examples synty and palm-island, with their `ragdoll/synty-*` files),
and the rp-town example. Those examples need their own character models and clips before they run as they were made.

Synty assets (models, textures, key art and sprite sheets from the POLYGON and INTERFACE packs) are licensed and are
not in this repository either: they are git-ignored and stay on the machine that converted them. The examples that
use them (frontier, frontier-outpost, synty, palm-island, party, basedefense, ringgate, parts of island-gs) need the
packs converted locally with each example's tools; `tools/synty-assets` lists what they use.
