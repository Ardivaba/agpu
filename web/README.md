# sgpu on the web (WebGPU)

Published A&GPU games running in the browser, hosted on Firebase. WebGL can't run this engine: everything is
compute shaders and storage buffers. The target is **WebGPU** (Chrome/Edge 113+, Firefox 141+ on Windows, Safari 26);
browsers without it get a clear "this game needs WebGPU" screen.

## Architecture

```
 project (as exported for the player: project.json, scene, SPIR-V cache, assets)
      │  tools/web/export.mjs
      ▼
 web bundle  index.html · sgpu.js/sgpu.wasm (the C runtime) · game/ (files, gzipped) · shaders/*.wgsl
      │  browser
      ▼
 sgpu C runtime (unchanged sources, emscripten)
   └─ calls Vulkan as usual ──▶ vkweb: the Vulkan subset sgpu uses, implemented on WebGPU (C, webgpu.h / emdawnwebgpu)
                                 └─ shaders: SPIR-V ──▶ spvweb lowering (JS) ──▶ naga ──▶ WGSL
```

**The runtime is the same C code as `sgpu.dll`** (src/core, game, shadertoy, scene, components, physics, audio, net),
compiled with emscripten. It keeps calling Vulkan through volk's function pointers; on the web those pointers are
filled by **vkweb** (`web/vkweb/`), which implements the ~105 Vulkan entry points sgpu uses on top of
WebGPU. No module had to be rewritten for the web, so the web build follows the native runtime automatically
(new features work in the browser as soon as they only use the Vulkan subset vkweb covers).

- Command buffers are recorded into a list and replayed into a `GPUCommandEncoder` at `vkQueueSubmit2`; that is
  where look-ahead fixes are possible (indirect arguments copied out before a pass, unaligned copies repacked).
- Barriers and image layouts are dropped (WebGPU synchronises itself).
- Push descriptors, push constants and descriptor sets become bind groups made at replay (cached).
- Host-visible memory is a CPU shadow. Upload memory: the ranges a submit reads are written with
  `queue.writeBuffer` before it (small allocations, which shaders may read through addresses: the span that changed
  since they were last sent). Readback memory: the ranges a submit writes are copied to mappable buffers and
  mapped; the submit's fence signals when they are back in the shadow. Shader stores through a buffer address are
  invisible to vkweb: the runtime names those ranges with `vkweb_cmd_wrote` (GPU component audio blocks and uploads;
  without it the web build's component audio was silent).
- Waits (`vkWaitSemaphores`, `vkDeviceWaitIdle`, `sg_immediate_*`) wait only for submissions that read back: the
  CPU sees GPU results only through readbacks, and whatever it does next to GPU memory is a queue operation ordered
  after them (WebGPU also keeps destroyed objects alive for queued work). The others count as done at once; waiting
  for them stalled loading by seconds while the browser compiled pipelines. Real waits use JSPI (JavaScript Promise
  Integration, `-sJSPI`) so C code can block on a promise without blocking the page. An Asyncify build of the same
  sources is the fallback for browsers without JSPI.
- Compute pipelines are created in batches, the most expensive first (at the end of loading, every frame, or when a
  submission needs one): browsers compile them on a few threads roughly in order.
- The swapchain is the canvas (`getCurrentTexture` at acquire); present is implicit.
- Platform bits: `web/compat/windows.h` provides the handful of Win32 calls the runtime uses on POSIX/
  emscripten (files, timers, locks). A process is a tool the page gives the runtime (`compat/tools_web.c`,
  `Module.sgpuTools`); without tools there are none and the web build is in shipped mode (no compilers). See
  "Development mode" below.

## Shaders: SPIR-V → WGSL

Published games carry SPIR-V only (the cache the export fills); engine shaders are embedded SPIR-V. vkweb hands
every `vkCreateShaderModule` to **spvweb** (`web/spvweb/`, JS, runs in the browser and at export), which
rewrites the SPIR-V into something WGSL can express, then **naga** (naga-wasm) writes WGSL. The export translates
everything it can see ahead of time (to fail early and to ship the WGSL); anything else is translated in the page.

### Feature inventory (what the runtime and its shaders rely on) and how it maps

| Vulkan / SPIR-V feature | used by | WebGPU / WGSL mapping |
|---|---|---|
| Buffer device address (`GL_EXT_buffer_reference`, `vk::RawBufferLoad`), `uvec2` / `uint64_t` pointers | scene, components, GPU#, audio, comp_merge, ragdoll physics | **unified heap**: every VkBuffer is a range of one big `GPUBuffer`; an address is a byte offset into it. spvweb lowers pointer loads/stores/atomics to word accesses `heap[addr >> 2]` (composites decomposed with their Offset/ArrayStride/MatrixStride layout); 64-bit address arithmetic is demoted to 32-bit (heap < 4 GB). |
| Storage buffers per stage (physics binds ~30) | physics, components | lowered to the heap too, so a shader binds one storage buffer whatever it uses (limit 8–16 per stage doesn't matter); per-dispatch base offsets come from the dispatch table. |
| Uniform buffers | Shadertoy uniforms, physics params | lowered to heap reads as well (std140 offsets are honoured by the layout walk). |
| Push constants (≤ 128 B) | everywhere | the **dispatch table**: a uniform buffer slot per draw/dispatch (256-B aligned, dynamic offset) holding the push bytes followed by the base offset + size of each lowered buffer binding. |
| Push descriptors (`VK_KHR_push_descriptor`) | everywhere | bind groups made at replay from the recorded writes, cached by contents. |
| Combined image samplers | Shadertoy channels, scene materials | split into texture (binding b) + sampler (binding b + 512). |
| Descriptor arrays of samplers (`sampler2D t[N]`, set 1, `nonuniformEXT`) | components (Texture properties) | expanded into N texture bindings in group 1; dynamic indices become a switch. `NonUniform` decorations are dropped. |
| Storage images, `imageStore` | scene composite, Shadertoy compute passes | storage textures; read-write access needs `texture-formats-tier2` (present on desktop Chrome/Edge) for rgba32f. |
| `rgba32f` render targets sampled with linear filtering | Shadertoy buffers | `float32-filterable`, `float32-blendable` features (requested; widely available). |
| Atomics on buffer words (`atomicAdd/Max/Min/Or/And/CompSwap`, HLSL `Interlocked*`) | physics, cull, components | `atomic<u32>` only where atomics reach (spvweb `lower.js`, `meta.atomicMode`): **slots** (compute shaders without buffer addresses, i.e. physics): every buffer binding gets its own binding at its exact range, atomic only for the buffers atomics touch; **arena** (shaders with buffer addresses, i.e. GPU components): memory that atomics touch lives in the arena, heap bytes [0, arena size), bound atomic on its own while the plain heap binding starts after it (the size is in the dispatch table: project.json `sgpu.web.arenaMB`, else a sixteenth of the largest heap within 16-64 MB; a full arena stops the game with a message naming the setting). What is arena memory is decided by name (`ARENA_NAMES`: `SgCompMsgBuf`, `SG_EventBuffer`, `SgPhysCmds`, ...) and the runtime allocates those buffers there (`SG_BUFFER_USAGE_WEB_ATOMICS`, 0 natively; vkweb memory type 4); vkweb logs a buffer bound against that rule. **heap** (anything else, e.g. fragment shaders): the whole heap `array<atomic<u32>>`, every access `atomicLoad/atomicStore`. No float/64-bit atomics are used. |
| Subgroup ops (`WaveActiveCountBits`) | physics broadphase / narrowphase | `subgroups` feature (`subgroupBallot` + `countOneBits`, rewritten by spvweb since naga lacks BallotBitCount). |
| `OpDemoteToHelperInvocation` | scene forward/grid/overlay | WGSL `discard` *is* demote: rewritten to a guarded `OpKill`. |
| `OpCopyLogical` | Shadertoy code (struct copies) | rewritten to extract + construct. |
| Indirect dispatches with a bound (`vkweb_dispatch_bound`, physics) | physics | a direct dispatch: a 1-thread dispatch copies the counts into the dispatch table (words 124..127, spvweb `TABLE_IND_WORD`) and every compute shader loops over them (spvweb `addIndirectLoop`: the entry calls the shader once per virtual workgroup x = wid.x, wid.x + n.x, ... < count.x), so any dispatch size is right. The size comes from what the GPU asked for: the copy dispatch keeps a high-water mark of each argument slot's count, read back every few submissions without waiting, and the dispatch runs that (a power of two, 64 at least, the runtime's bound at most). A sudden rise only costs speed until the next read back. Chrome validates each real indirect dispatch (~40 us of GPU-process time against ~4 us for a direct one); with ~160 per physics tick that held the Cube at 7 fps. Running the bound (the capacity: Terryball's 131072 pairs = 2048 workgroups per pair kernel) cost every tick as much as a full scene. |
| Indirect draws/dispatches; `vkCmdDrawIndexedIndirectCount` | scene, physics | `drawIndexedIndirect`/`dispatchWorkgroupsIndirect`; the argument (and index) ranges are copied out of the heap into a scratch buffer before the pass (a buffer can't be indirect/index *and* writable storage in one usage scope). The *count* variant becomes `maxDrawCount` indirect draws whose arguments a small compute pass zeroes past the GPU count. |
| Index buffers | scene meshes | as above (copied to scratch before the render pass). |
| Dynamic rendering, clears, load/store | everywhere | render passes. `vkCmdClearColorImage` → a render pass with `clear`. |
| `vkCmdBlitImage` (mips, view → swapchain with swizzle/scale/flip) | core, view | a blit render pass (fullscreen triangle, linear/nearest). |
| `vkCmdCopyBufferToImage`/`ImageToBuffer` with tight rows | uploads, readbacks, Sound pass | WebGPU needs 256-B row pitch: rows are repacked (CPU for upload memory, mapped staging for readbacks). |
| `vkCmdFillBuffer`/`vkCmdUpdateBuffer` | everywhere | `clearBuffer` (zero) / staging copies in the encoder. |
| Timestamp queries | GPU ms stat | `timestamp-query` where available, else 0. vkweb also times every submission itself (below). |
| Timeline semaphores, fences | frame pacing, readbacks | promise-backed counters (JSPI waits). |
| Pipeline cache, validation layer, debug utils | dev | no-ops. |

Adapter limits seen on this machine (Chrome/Edge 156, RTX A4500): maxStorageBufferBindingSize and maxBufferSize
2 GiB, 16 storage buffers / 48 textures / 16 samplers / 8 storage textures per stage, 64 B immediates, features
`subgroups shader-f16 float32-filterable float32-blendable texture-formats-tier2 timestamp-query`, JSPI present.
The device is requested with the adapter's own limits (not the defaults).

### Known limits of the web build

- First visit: the browser compiles every pipeline (D3D12 on Windows; vkweb creates pipelines asynchronously so they
  compile in parallel). The Cube: ~20-35 s to playable. DXC inlines every call, so a GPU# kernel compiles in time that
  grows with its fully inlined size: the Prisoner's OnFixedUpdate calls each helper from one place (13 s -> 7 s).
  Chrome's shader cache keeps only part of a game this size across visits (~13 MB of compiled pipelines), so repeat
  visits recompile the biggest ones.
- Browsers without JSPI (JavaScript Promise Integration) get the Asyncify build (sgpu-asyncify.wasm), ~35% bigger.
- Shaders WebGPU rejects (validation, compile) are skipped with a console message instead of failing the frame.
- WGSL barrier uniformity: compute shaders whose barriers follow branches on buffer data get those conditions through
  workgroupUniformLoad (spvweb/barrier.js; skipped for modules over ~1.2 MB, which browsers can't analyse).
- Descriptor arrays (GPU component Texture properties) are cut to what the per-stage limits leave (16 samplers).
- Constant tables of a function become module constants (spvweb/translate.js `hoistConstTables`): an HLSL `static const`
  array is a function variable assigned once from literals in the WGSL, and in Chrome on Apple GPUs (Metal) the box-box
  contact code read wrong entries from its three tables inside the narrowphase's one huge function, so boxes fell
  through each other and the ground (found with examples/demolition and examples/scenes on an M1 Pro, 27 Nov 2026).

- First-visit cost is Chrome's DXC compiling pipelines, and it grows faster than shader size. What keeps it down:
  - Atomics only where they reach (the slots / arena modes above): with the whole heap atomic, every access is an
    interlocked operation and DXC takes 7-10x longer (the Cube's GPU# kernel: 92 s atomic heap, 14 s arena). Binding the
    heap twice (plain + atomic view of the same bytes) is rejected by WebGPU (writable storage aliasing), hence the
    separate arena range. `?atomics=heap` forces the old lowering (translated in the page) for comparisons.
  - Smaller physics kernels on the web (physics.c, `narrow_variants`): the narrowphase per pair class
    (`NarrowphasePrim/Hull/Mesh/Vox`, 38 s all-in-one vs at most 8 s each), `CcdClampWeb` and the query variants
    with one call site for the shape tests (DXC inlines a function at every call: QueryRunCast 92 s -> 7 s).
    Natively the all-in-one kernels run; `SGPU_NARROW_VARIANTS=1` / `SGPU_QUERY_VARIANTS=1` run the web set (the
    physics tests run both).
  - Kernel names must not end in a digit: naga renames such entry points (`NarrowphaseC1` -> `NarrowphaseC1_`).
  Measure with `?profile=1` / the "slow pipeline compile" console lines (their times include waiting for Chrome's
  compile threads).
- **Long GPU work and device loss.** Windows resets a GPU when one submission runs over ~2 s (TDR) and Chrome then
  restarts its GPU process: every WebGPU page gets `device lost: unknown` ("A valid external Instance reference no
  longer exists"). The limit is per submission, not per dispatch (measured: 2.4 s of 0.4 ms dispatches in one submit is
  lost, the same work in 40 submits isn't). Terryball hit it on weaker GPUs: a frame records all its fixed ticks (8
  physics substeps each) and the render into one submission, slow frames made more ticks due, and each frame grew.
  What prevents it now:
  - vkweb times every submission (timestamp queries, read back without waiting; else submit-to-done wall time) and
    splits a long one into chunks of ~40 ms (`?chunkms=`), estimated from the measured GPU time per command;
  - web_main.c runs at most as many ticks a frame as fit 50 ms of GPU time (`?tickbudget=`, 1..6, from the measured
    cost of rendering and of a tick): the game slows down instead of spiralling;
  - the page keeps at most two frames of GPU work queued, and lowers the resolution (down to half) while a frame needs
    more than ~40 ms (`?quality=full` turns that off);
  - a lost device reloads the page once per session into safe mode (shorter chunks, a lower tick budget and
    resolution); the console names the adapter and the GPU times when it happens.
  `?gpuslow=k` simulates a GPU k times slower (after each chunk one invocation spins for k - 1 times its GPU time), and
  `?stats` shows the measured times. With `?gpuslow=20&chunkms=0` the old behaviour loses the device on this machine.
- **GPUs that lack optional features (phones).** The page asks for the features the adapter has; `?nofeat=a,b` takes
  some away (tests). Without `subgroups`, every invocation is a subgroup of its own, written into the WGSL
  (`spvweb/translate.js` `withoutSubgroups`: broadcasts and votes are the value itself, a ballot has one bit).
  Without `texture-compression-bc`, block-compressed images are plain texels: vkweb decodes BC1 / BC4 / BC5 blocks at
  upload and keeps a 1024 px chain from 512 px down (`vw_image.bc_soft`, `mip_shift`; plain texels take 8 times a BC1
  block's memory). Without `float32-filterable`, every float texture binding is unfilterable and every sampler nearest
  (a binding can't know that a 32-bit float texture will be bound to it: the scene's depth, Shadertoy buffers), so
  textures are sampled unfiltered. Without `texture-formats-tier2` the bloom's upsample (a read-write rgba16f storage
  image) is skipped with a console message: no bloom. `indirect-first-instance` has no stand-in: without it the scene
  draws every object with the first one's data. `timestamp-query` and the others are optional.
- **Web settings.** project.json `sgpu.web` holds the web player's own settings (`pointerLock`, `controls`, `arenaMB`)
  and overrides of any other `sgpu` setting for the web, merged into the exported project.json by export.mjs (objects
  key by key, anything else replaced), e.g. `"web": { "physics": { "maxBodies": 3072, "maxPairs": 32768 },
  "gpuInstances": 2048 }`. They must not change shader sources (the export compiles with the native project). In GPU#,
  `Platform.IsWeb` (GLSL `iPlatform == 1`; `SGPU_PLATFORM` is defined where the uniform exists) scales effects down.
- Updates always reach players, past their browser cache:
  - **Build id.** It is a content hash of the bundle (export.mjs, `version.json`, shown small in the page's corner
    and as `window.__sgpu.build`). Every URL the page loads carries it as `?v=<build>`: the runtime, the js/ modules
    (export.mjs rewrites their static imports), naga, manifests, game files and shaders.
  - **no-cache everywhere.** deploy.mjs serves every path `no-cache` (one `"**"` rule; a 304 when unchanged), so
    index.html is always the newest.
  - **Open pages.** They check `version.json` every 15 s while loading, then every 60 s and on focus. A page that
    isn't playing (still loading, or stopped by an error) reloads into the new build once; a running game shows a
    "New version available" banner. No service worker is used, and the page unregisters any it finds.
  - **Manifest guard.** Files named `.*` (`.gitignore`, ...) aren't exported, because Firebase doesn't upload them.
    deploy.mjs refuses a manifest that lists a file it wouldn't upload, and the loader treats a 404 as a warning.
- The shape cast / overlap query kernels don't hold frames back while they compile (physics.c, web build): until
  they're ready those queries find nothing; rays always run.
- A render pass can't both read the heap as vertex input and write it from the fragment stage (WebGPU forbids a
  writable storage buffer in vertex shaders and mixing read-only/writable use in one pass).
- Floating-point builtins aren't bit-identical across drivers: `sin`/`cos` of large arguments are off by ~1e-3
  (Vulkan and WGSL only bound them on [-pi, pi]), and natively and on the web they differ. Gameplay randomness must not
  come from a sin hash (`fract(sin(x) * 43758.5)` amplifies that into a different number): the Cube's rooms moved on
  different ticks in the browser until `Cube.Random` (an integer hash) replaced it. Contact-heavy physics (the dicing
  pile) isn't bit-repeatable even natively, and physics body ids come from atomics whose order differs on the web.
- Without tools (the default) there are no shader compilers in the page: what the export didn't compile (an edit
  after export) isn't there, exactly like the shipped native player. With them: "Development mode" below.
- Signed `%` in GLSL is SPIR-V's OpSMod, which naga writes as float arithmetic (`x - y * floor(x / y)`): wrong past
  2^24 (an exact multiple got a remainder: the playground's Prime finder counted composites) and rejected for vectors.
  spvweb lowers it in integers (`lower.js`, `Op.SMod`: the truncated remainder plus the divisor where the signs
  differ), which is what Vulkan computes. GPU# doesn't use it for ints any more (docs/gsharp.md); hand-written GLSL
  does. `node tests/intmath/run.mjs --web` checks both.
- GPU time. vkweb times every submission between two marker passes; Metal writes no timestamps for passes without
  commands (all zeros: every GPU time read 0), which vkweb notices and then gives the markers one empty workgroup.
  `sgw_stat(29)` / `game.stats().gpuMs` is the GPU time of a whole frame (a moving average).
- Barriers and early exits. WGSL wants `workgroupBarrier` / `storageBarrier` in uniform control flow, and the browser
  counts everything after a `return` taken under a varying condition as non-uniform, even past a block that always
  returns. spvweb (`barrier.js`) therefore gives a top-level `if` whose body always exits an else branch holding the
  rest of the function (`exitsIntoElse`: the virtual geometry selection of `[Draw]` components' bounds programs,
  `scene_vg_select.glsl` `sgVgRun`), and drops memory barriers that only some invocations reach
  (`if (gl_LocalInvocationIndex != 0u) return; memoryBarrierBuffer();`).

## Development mode: compilers in the page (the web playground)

`startGame({ ..., tools, onLog })` (`js/player.js`) puts `tools` in `Module.sgpuTools` before the runtime starts, and
the runtime is then what the native player is with `--tools`: the components module polls the project's files (in the
page's virtual file system) twice a second, compiles what changed and swaps it in with the state kept; a compile error
is logged as `file:line: error: ...` and the previous version keeps running.

```
game.fs.write("Code/Spinner.gs", text)                          (the page: an editor)
  -> comp_gsharp.c: the inputs' hash has no generated folder    -> tools.gsc(filesJson)        gsc as WebAssembly (.NET)
       writes .sgpu/cache/gsharp/<hash>/{manifest.json, <Type>.glsl, diagnostics.txt}  (compat/tools_web.c sgw_gsc)
  -> comp_codegen.c: the programs of every type, as natively; sg_compile_glsl_ex: a cache miss
       -> sg_run_process("glslang -V --target-env vulkan1.3 -S comp -o x.spv x.comp")
       -> tools.run(argv)                                       glslang 16.6.0 as WebAssembly (js/tools.js)
  -> vkCreateShaderModule: spvweb + naga -> WGSL -> the browser's pipeline, as for any shader
  -> "components: reloaded N type(s)"                           onLog(1, ...)
```

| tool | what | from |
|---|---|---|
| `run(argv) -> { code, output }` | a process, as the runtime would spawn it natively. Files are the runtime's (`Module.FS`). Default: `processRunner` over glslang (`js/tools.js`, loaded from `<base>glslang/` when `tools.run` is missing), so `tools: {}` is enough for `.glsl` components | `export.mjs --tools` |
| `gsc(filesJson) -> json` | the GPU# compiler: `{ "Code/X.gs": text, ..., "project.json": text, "?": { "code": "Code" } }` in; `{ ok, outputs: [{ type, source, glsl }], diagnostics, diagnosticsText, manifest }` out, written as native gsc's output folder | `web/playground/gsc/gsc.js` (`loadCompiler().compileJson`) |
| `cpu` | CPU and Mixed components: the project's CPU-side source (what native compiles as `game.cpp`) translated to JavaScript that works on the records in the wasm heap (`comp_cpu.c`, the `__EMSCRIPTEN__` part) | `web/playground/cpu/tools.js` (`createCpuTools()`); a shipped bundle: `startGame({ cpu })` -> `Module.sgpuCpu` (`cpu/runtime.js`) |

- **glslang** (`tools/web/build-glslang.mjs` -> `web/build/glslang/glslang.js` + `.wasm`, 2.3 MB, 0.6 MB gzipped): the
  standalone command-line compiler of the version the native build uses, compiled from its sources
  (`.toolchain/glslang-src`) with emscripten, so the runtime's command lines work unchanged and the SPIR-V is byte for
  byte the native compiler's (checked on the demo's 15 programs). It has its own virtual file system: the files a
  command names are copied in and the `-o` file out. One instance serves every run: its memory is put back as it was
  before the first run, so each `main()` starts as in a new process, with the built-in symbol tables of the versions
  and stages the runtime compiles already built (`web/glslang/warm.cpp`; 200 ms a run without that, 5-40 ms with it).
  No SPIRV-Tools optimizer: an `-O` run fails at once and the runtime keeps the plain module (as it does natively when
  `-O` fails), so programs compiled in the page are the unoptimised ones; what the export compiled keeps its `-O`
  modules.
- **Physics kernels** are HLSL (dxc), which a page doesn't have: they always come from the export
  (`sgpu-shaders/physics`, `tools/web/kernels.mjs` builds them where the native build has no such folder). The runtime
  never tries to compile them on the web (no `physics.hlsl` there).
- **What the export generated is used as it is**: a project's `.sgpu/cache/gsharp/<hash>/` from the native compiler is
  taken for sources with that hash (natively a folder from another compiler build is regenerated), so starting costs no
  compile; the page's compilers only run for what changed. The folder in use becomes the newest one
  (`game.fs.newest(".sgpu/cache/gsharp")`).
- No threads in the page: a reload compiles on the frame that found the change (the frame is that much longer), and
  the compile pool is off (`SGPU_COMPILE_ASYNC=0`).

### The page bridge

```js
const game = await startGame({ canvas, base, tools: { gsc, cpu }, onLog(level, text) { ... } });
game.fs.read(path) -> text | null      // paths relative to the project folder: "Code/Spinner.gs", "scene.json"
game.fs.write(path, text); game.fs.list(dir) -> [names]; game.fs.remove(path)
game.fs.stat(path) -> { size, mtime, dir } | null; game.fs.newest(dir) -> name
await game.setScene(jsonText)          // replaces the scene and starts the game over in it
await game.reset()                     // starts the scene over
game.pause(bool); game.captureInput(bool)   // false: the page has the keyboard and the mouse (an editor)
await game.dumpComponents() -> [{ type, entity, alive, enabled, started, ...fields }]
game.wgsl(type) -> { "Spinner.OnFixedUpdate": wgsl, ... }       // what the browser compiles for a type's programs
game.stats() -> { fps, cpuMs, gpuMs, gpuPeakMs, gpuRenderMs, gpuTickMs, timestamps, frame, tick }   // per frame, ms
```
`setScene`, `reset` and `dumpComponents` enter the runtime and may wait for the GPU: they run between two frames and
return a promise. `index.html?dev` starts the stock page in development mode (`window.__sgpuTools` /
`window.__sgpuToolsModule` name a page's own tools; `window.__sgpuLog` collects the log lines): the tests use it.

```bash
node tools/web/build-glslang.mjs               # once: web/build/glslang (40 s)
node tools/web/kernels.mjs                     # once, macOS: web/build/sgpu-shaders (30 s, needs dxc)
node tools/web/export.mjs --game examples/cpu-components --out out/demo --compile --tools
node tools/web/dev-test.mjs out/demo --file Code/Spinner.gs --edit "Speed * Time.Delta;=>3 * Speed * Time.Delta;" \
     --break "int laps = 0;=>int laps = ;" --tools-module tools.js --mount /gsc=web/playground/gsc
```
`run.mjs` and `parity.mjs`' web side take the same page: `run.mjs <dir> --dev` (glslang only) or
`--tools-module tools.js --mount /pg=web/playground` (a page's own gsc and cpu, served next to the bundle).
`export.mjs --compile --fresh` empties the game's `.sgpu/cache` first: a cache also holds what earlier versions of the
sources compiled to, which would ship and change the build id. With it (and without the machine-specific files a
native run leaves there, which never ship) the same sources, title and runtime always give the same build id.
`dev-test.mjs` is the hot reload test (headless Chrome): an edit through `game.fs.write` must log "reloaded", keep the
state and change the behaviour; a syntax error must log the error once and leave the old version running; the fix
must reload. `--tools-module` is an ES module whose default export is `async () => tools` (the real gsc:
`import { loadCompiler } from "/gsc/gsc.js"; export default async () => ({ gsc: (await loadCompiler()).compileJson });`).

Measured (M1 Pro, headless Chrome 158, a local server, `examples/cpu-components` as it is: Spinner on the CPU, Comet
mixed, three GPU components): page to frame 30 in 1.7-3.4 s with gsc.web and the CPU translator loaded (1.2 s with
glslang only); a `.gs` edit to "reloaded" 0.2-0.55 s (up to 0.5 s of it is the poll), the first one 0.9-1.3 s (gsc's
first real compile, 0.65 s); glslang 5-40 ms a program. At frame 120 of a fixed-step run every component's state is
the native player's, bit for bit, and the picture is the same. The bundle: 13.6 MB for the demo (runtime 2 x 4 MB:
JSPI and Asyncify builds, glslang 2.4 MB, js + naga 2.4 MB, physics kernels and their WGSL 1.7 MB, the game 0.4 MB),
plus gsc.web's 14.4 MB (`playground/gsc/_framework`).

## Phones, touch and a staged download

- **Touch** (`js/touch.js`, project.json `sgpu.web.touch`: `{ "stick": [87, 65, 83, 68], "buttons": [{ "label": "ACT",
  "key": 32, "main": true }], "menu": 27, "pointer": true }`): an on-screen stick and buttons that press the game's keys
  and taps that are its mouse, through the same entry points as the keyboard and the mouse. They appear with the first
  touch (at once where the main pointer is a finger). `sgpu.web.minAspect` keeps the picture at least that wide for its
  height on a phone held upright (letterboxed, with a "turn your phone" line); `sgpu.web.notice` is a line the page
  shows for nine seconds after the start.
- **Staged download** (`js/stream.js`): `game/manifest.json` may carry `"pending": [paths]`: files that are not part of
  the start. The page creates them EMPTY, which the runtime takes as "on its way" (a model shows nothing, a sound plays
  nothing, a component texture is black; `sg_game_file_changed` in sgpu.h), and after the start downloads the packs of
  `game/stream.json` in the background, the pack of the level the game is on first (`follow: { component, field }`,
  read with `game.component(type)` = `sg_game_component_json` every 2.5 s), writes each file and calls
  `game.filesChanged(paths)` (`sgw_file_changed`, "" ends a batch). A corner note says what is arriving.
  `tools/web/party-web.mjs` builds such a bundle for examples/party; `tools/web/party-test.mjs <dir> | --url U` checks one
  in headless Chrome (desktop, a phone with touch, a phone held upright, a browser without WebGPU).

## Networking

The runtime's transport (`src/net/net.c`: handshake, inputs, delta-compressed snapshots, reliable messages) is
unchanged. On the web its UDP socket calls go to a virtual datagram layer (`compat/net_web.h`, force-included into
net.c; `compat/net_web.c`) carried by **WebRTC data channels** (unordered, no retransmits — UDP semantics) by
`js/net.js`. The host is a browser: `?host` opens a room and shows a share link (`?join=CODE`). Signalling only
sets up the peer connections:

- **Firebase Realtime Database** (REST + EventSource, no SDK) of the same Firebase project, room records under
  `sgpu-rooms/<code>`. `deploy.mjs --with-net` writes `net.json` (the database URL) and deploys rules that allow
  nothing else. Create the database once in the Firebase console (it has a free tier).
- `?net=local`: BroadcastChannel between pages of one browser (tests).

ICE uses Google's public STUN server and no TURN server, so players behind symmetric NATs can't connect.

## Toolchain

`node tools/fetch-toolchain.mjs --web` adds, under `.toolchain/`: an embeddable Python (Windows; only to
bootstrap emsdk: on macOS / Linux a system python3 of 3.10 or newer does it, `$SGPU_PYTHON` names one), **emsdk** with
emscripten 6.0.13 (its `emdawnwebgpu` port provides `webgpu.h`), **SPIRV-Headers** (the grammar spvweb's tables are
generated from) and **glslang's sources** (`glslang-src`, for the page's compiler). On macOS / Linux the Windows
binaries of the native toolchain are skipped. `tools/web` holds the node tools (`npm install` there: naga-wasm,
puppeteer-core for headless tests). emscripten needs its own python and environment: `tools/web/emenv.mjs` has them
(`node tools/web/emenv.mjs emcc ...`, or `import { emRun, emEnv } from "./emenv.mjs"`).

macOS: the native build has no `sgpu-shaders` folder (its physics kernels are compiled on first use into the user's
cache), so `node tools/web/kernels.mjs` compiles them for the exports (`web/build/sgpu-shaders`, needs dxc at
`.toolchain/dxc/bin/x64/dxc`). Headless Chrome runs WebGPU on Metal there; it has 10 storage buffers per stage where
the export assumes 16, so the page translates most shaders again (150 ms for the demo).

## Build, export, run

```bash
node tools/fetch-toolchain.mjs --web          # once: emsdk, SPIRV-Headers
(cd tools/web && npm install)                 # once: naga-wasm, puppeteer-core
node build.mjs --shaders                      # the engine shader header the runtime embeds
node tools/web/build.mjs [--jobs 4]           # -> web/build/sgpu.js + sgpu.wasm (~3.3 MB)

# pack a game (a folder with project.json / scene.json and its .sgpu/cache SPIR-V; --compile fills the cache with
# the native player first), a native export (--from), or a Shadertoy JSON (--project f.json --assets-root dir)
node tools/web/export.mjs --game examples/cube --out out/cube --compile
#   a --game folder ships its EXPORT SET (tools/export-set.mjs: what `agpu-assets export-set` finds the scenes to use,
#   plus what the runtime reads by itself) and its .sgpu/cache; the export prints what stays out and the credits, and
#   stops (exit 3) when a shipped asset's source says it is not redistributable (--allow-non-redistributable).
#   --all ships every file of the folder; --only FILE an explicit list. Needs editor-rs/target/{release,debug}/agpu-assets.
#   The editor's entry point for every target: node tools/export.mjs <project> --target web|macos|windows --out <dir>
node tools/web/serve.mjs out/cube              # http://localhost:8090/ in the default browser
node tools/web/run.mjs out/cube --frames 120 --shot cube.png [--dt 0.0166667 --input "F:KEY:DOWN;F:m:DX:DY;..."]
                                                      #   [--compare native.png] [--query "&profile=1"] [--dump state.json]
node tools/web/run.mjs --url https://my-game.web.app --frames 300 --shot live.png   # a deployed page
node tools/web/deploy.mjs out/cube --project my-firebase-id [--with-net]
```

In the editor: **Export…** on an A&GPU project, Target **Web (WebGPU, Firebase Hosting)**. The export writes the
native export to `<folder>/native` and the web bundle to `<folder>/web`; the last page has **Preview in Browser**,
**Deploy to Firebase** (project id, optional multiplayer; nothing is uploaded before the click) and **Sign in…**
(`firebase-tools login`, once per user).

The page: a loading bar by stage (download, then the pipelines the browser compiles, weighted by estimated cost),
then the game starts by itself once its first frames are done; a click takes the mouse (projects with
`sgpu.web.pointerLock`) and starts the audio. `sgpu.web.controls` in project.json (`[["W / A / S / D", "move"], ...]`)
is the corner legend. The tools prefer Google Chrome (the target browser), then Edge (`SGPU_BROWSER` overrides).
`export.mjs --player <sgpu-player.exe>` compiles with a private native build; `build.mjs --profiling` keeps function
names for CPU profiles.

Page options: `?scale=0.5`, `?stats`, `?windowed`, `?profile=1` (GPU time per pipeline, run.mjs prints it),
`?gpuslow=k`, `?chunkms=n`, `?tickbudget=ms`, `?indbound=cap|n`, `?quality=full` (see "Long GPU work" above),
`?atomics=heap` (the old whole-heap atomics, translated in the page), `?debugwaits` (C stacks of waits over 200 ms),
`?host` / `?join=CODE` (multiplayer).

Tests and tools: `spvweb-test.mjs` (translate a folder of .spv), `wgsl-check.mjs` (compile WGSL in the browser),
`gen-spirv-grammar.mjs` (regenerates `spvweb/grammar.js`).
`parity.mjs` runs a game in lockstep natively and on the web (fixed dt, the same input, e.g. a video timeline's run with
`--run tools/video/timelines/cube.mjs:death`) and compares every component's state at the last frame.
