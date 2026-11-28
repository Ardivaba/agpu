# S&GPU web playground: who builds what, and the interfaces between the parts

Goal: a static site (Firebase Hosting) where anyone with a WebGPU browser runs the `examples/cpu-components` demo
(Spinner, Bouncer, Follower, Comet, the walk-around camera), edits the GPU# (`.gs`) scripts live, switches a class
between `GpuComponent`, `CpuComponent` and `MixedComponent`, sees what each is transpiled to, adds new scripts and
objects, and follows tutorials. No server: everything runs in the page.

It is the REAL runtime: `native/web/` already runs the C runtime in the browser (emscripten + vkweb, Vulkan on WebGPU;
read `native/web/README.md` fully first). That build is "shipped mode": no compilers in the page, so nothing can be
edited, and CPU components (which natively are C++ compiled with the system compiler and dlopen'ed) don't exist there.
The playground adds the three missing pieces and a page around them:

    edit .gs in the page
      -> gsc, the real GPU# compiler (.NET in WebAssembly)             [gsc-web]
      -> component GLSL (the same text as native)
           GPU side -> glslang (WebAssembly) -> SPIR-V -> spvweb + naga (already in the page) -> WGSL -> WebGPU   [web-build]
           CPU side -> JavaScript working on the records in the wasm heap (natively this step is C++)            [cpu-web]
      -> the runtime's own hot reload picks the change up, state kept                                            [web-build]

Background reading: `native/src/components/README.md` (component model; "CPU components", "Mixed components"),
`native/docs/gsharp.md`, `native/mac/README.md` (this branch is the macOS port; the web build was developed on
Windows and has not been built on this Mac or from this branch yet), `native/examples/cpu-components/`
(`Code/*.gs`, `scene.json`; generated GLSL in `.sgpu/cache/gsharp/<newest>/`, generated C++ in
`.sgpu/cache/cpu/<newest>/game.cpp`), `native/mac/player/editor.m` (the native in-game editor the page mirrors).
Native build on this Mac: `node native/build.mjs` -> `native/build/sgpu-player` (already built; do NOT rebuild into
`native/build`, others are using it: private builds go to `--build-dir <your scratch dir>`).

## Parts and owners

| part | owner | where |
|---|---|---|
| The web toolchain and build on macOS from this branch; export + run of cpu-components in headless Chrome; compilers in the page (glslang as WebAssembly, the runtime's process and gsc calls routed to the page's tools); hot reload on the web; the page bridge (below) | **web-build** | `native/tools/web/`, `native/tools/fetch-toolchain.mjs`, `native/web/{vkweb,compat,src,js}`, `#ifdef __EMSCRIPTEN__` parts of `native/src/**` except comp_cpu.c |
| gsc in the page | **gsc-web** | `engine/Tools/GSharp/gsc.web/` (new project; the compiler sources stay shared, don't fork them), output + loader in `native/web/playground/gsc/` |
| CPU and Mixed components on the web | **cpu-web** | `native/web/playground/cpu/` (translator, library, tests), the `__EMSCRIPTEN__` backend in `native/src/components/comp_cpu.c` (+ what `comp_module.c`'s cpu_* functions need) |
| The page: editor, transpiled panes, tutorials, new script / new object, bundle script, Firebase notes | **playground-ui** | `native/web/playground/{index.html,src/,lessons/,vendor/}`, `native/tools/web/playground.mjs` |

## Interfaces

### Tools the page gives the runtime (`Module.sgpuTools`, set before the runtime starts)

```js
Module.sgpuTools = {
  // gsc-web. Synchronous (the runtime calls it from C). files: every .gs of the project, path -> text.
  gsc(filesJson /* {"Code/Spinner.gs": "..."} */) -> json string
      // { ok, outputs: [{ type, source, glsl }], diagnostics: [{ file, line, column, severity, message }] }
  // web-build. A process on the web: argv as the runtime would spawn natively (glslang ...). Files are in the
  // runtime's virtual file system. Returns { code, output }.
  run(argv) -> { code, output },
  // cpu-web. source: the project's generated CPU-side code as the native backend gets it. Returns a handle, or
  // throws an Error whose message is the diagnostics (file:line: message).
  cpu: { load(source, typesJson) -> handle, call(handle, fn /* index or name */, framePtr, recordsPtr, count), free(handle),
         text(handle) -> the generated JavaScript, readable (the page shows it) }
};
```
Without `Module.sgpuTools` the runtime behaves exactly as today (shipped mode). With it, the components module
believes compilers are available: hot reload polls the files, compile errors keep the previous version running.

`gsc-web` exports `loadCompiler({ base, onProgress }) -> { compileSync(files) -> result, version }` from
`native/web/playground/gsc/gsc.js`; the GLSL must be byte-identical to native gsc's for the same sources
(test against `native/examples/cpu-components` and `native/examples/scenes`).

`cpu-web`: the translator takes exactly what native `comp_cpu.c` feeds the C++ compiler minus the C++ shim (decide the
split with the code: read comp_cpu.c), and produces JavaScript that reads and writes the records in place in the wasm
heap (`HEAPF32`/`HEAP32`/`DataView`; same std430 bytes as the GPU's copy, as native) and the frame block
(`SgCpuFrame`, 136 bytes). float32 semantics where results are stored. Readable output matters: people will read it
next to the C# they wrote. Correctness test: the same components and inputs natively and through the translator in
node give the same field values (`sgpu-player --headless --dump-components`).

### The page bridge (web-build, `native/web/js/player.js` `startGame(...)` result, extended)

```js
const game = await startGame({ canvas, base, tools /* -> Module.sgpuTools */, onLog(level, text), ... });
game.fs.read(path) -> text | null     // paths relative to the project folder: "Code/Spinner.gs", "scene.json",
game.fs.write(path, text)             //   ".sgpu/cache/gsharp/<hash>/Spinner.glsl"
game.fs.list(dir) -> [names]; game.fs.remove(path)
game.setScene(jsonText)               // replace the scene and start it over (new objects, new component uses)
game.reset()                          // start the scene over
game.pause(bool); game.captureInput(bool)
game.dumpComponents() -> [{ type, entity, ...fields }]
```
Transpiled output is read from the project's caches through `game.fs`, as the native editor does: the GLSL of a type
from the newest `.sgpu/cache/gsharp/*/<Type>.glsl`; the CPU side's JavaScript from the newest
`.sgpu/cache/cpu/*/game.js` (cpu-web writes it there; natively it is `game.cpp`). web-build also exposes the WGSL of
a type's compute program if that is cheap (`game.wgsl(type)`), else not.

## Rules for everyone

- Test in headless Chrome only (`native/tools/web/run.mjs`, `browser.mjs`: puppeteer-core with the system Chrome,
  headless, WebGPU on). NEVER open a visible browser window, the native player in a window, or anything else that can
  take the keyboard focus: the developer is working on this machine. `serve.mjs` opens the default browser: don't use
  it; use a plain static server. Ports: web-build 8101, gsc-web 8102, cpu-web 8103, playground-ui 8104; stop servers
  when done.
- The emscripten toolchain goes to `native/.toolchain/emsdk` (web-build installs it first and writes
  "TOOLCHAIN READY" + how to use it at the end of this file). Private web builds: `build.mjs --out <dir>`.
  Never run two emscripten builds against the same out dir.
- Stay in your part. If an interface here does not fit, append to "Change requests" below (your name, what, why),
  carry on with your best version; the lead integrates. Shared file you must touch outside your part: smallest
  possible edit, under `#ifdef __EMSCRIPTEN__` if it is C, and say so in your report.
- Windows must keep building: nothing mac-only in shared scripts (keep the win32 branches working).
- Don't touch `native/examples/frontier*` (three other teammates work there). Don't commit, don't deploy, don't
  `firebase login`.
- Report plainly at the end: what works, how it was tested, what is missing, and the exact commands to reproduce.

## Status notes (append: name, date-time, one line)

- web-build, 2026-11-27: toolchain ready (see "TOOLCHAIN READY" at the end); building the runtime next.
- web-build, 2026-11-27: the runtime builds from this branch (`build.mjs --out`, 22 s) and the demo (an all-GPU copy) runs in headless Chrome on this Mac: same picture and same component dump as native at frame 120. comp_cpu_frame is padded to 136 bytes on wasm32 (keys at 96 + 4 pad, mouse at 104, log at 128 + 4 pad). Next: compilers in the page.
- web-build, 2026-11-27: compilers in the page work for .glsl components: glslang 16.6.0 as WebAssembly (2.3 MB, SPIR-V byte-identical to native, ~5-40 ms a program), `startGame({ tools, onLog })` and the bridge are in `native/web/js/player.js` (`tools: {}` is enough: `run` defaults to glslang from `<base>glslang/`, `export.mjs --tools`). Hot reload round trip in headless Chrome 0.55 s, state kept, errors as `file:line: error:` in onLog with the old version running (`node native/tools/web/dev-test.mjs`). setScene / reset / dumpComponents return promises (they run between two frames). `tools.gsc` is called with `{ "Code/X.gs": text, ..., "project.json", "?": { code: "Code" } }` and its `manifest` / `diagnosticsText` / `outputs` are written as native gsc's output folder. Next: the real gsc, then cpu.
- web-build, 2026-11-27: the real gsc works in the page end to end (edit Code/Spinner.gs through `game.fs.write` -> gsc.web -> glslang.wasm -> naga -> WebGPU; first compile ~0.65 s, later ~0.1 s; a C# error arrives in onLog as `Code/Spinner.gs:14:14: error: ...` and the old version runs on). `native/web/build/` now holds the runtime, `glslang/` and `sgpu-shaders/` (physics kernels), so `node native/tools/web/export.mjs --game <dir> --out <dir> --compile --tools` works without extra flags. cpu-web: `comp_cpu.c` still has my placeholder error in the `__EMSCRIPTEN__` branch of comp_cpu_load; `sgw_tools_have("cpu")` (web/compat/tools_web.c) tells whether the page gave `tools.cpu`.
- web-build, 2026-11-27: ALL THREE PARTS RUN TOGETHER. The real `examples/cpu-components` (Spinner on the CPU, Comet mixed, the rest on the GPU) in headless Chrome with gsc.web + glslang.wasm + cpu/tools.js: component dump at frame 120 identical to native's, same picture, zero WebGPU errors (spvweb now also translates the `[Draw]` bounds program, which the browser rejected before). Hot reload of the CPU Spinner: 0.5-1.3 s, state kept, C# errors with the old version running. Reproduce: `node native/tools/web/export.mjs --game native/examples/cpu-components --out <dir> --compile --tools`, then `node native/tools/web/run.mjs <dir> --frames 120 --dt 0.0166667 --tools-module <tools.js> --mount /pg=native/web/playground` with tools.js = `import { loadCompiler } from "/pg/gsc/gsc.js"; import { createCpuTools } from "/pg/cpu/tools.js"; export default async () => ({ gsc: (await loadCompiler()).compileJson, cpu: createCpuTools() });` (`dev-test.mjs` takes the same two options). `startGame` also takes `cpu` (-> `Module.sgpuCpu`, cpu/runtime.js) for shipped bundles. `native/web/build` is rebuilt with cpu-web's backend.
- web-build, 2026-11-27: done; for playground-ui: (1) `tools.gsc` must be there when `startGame` is called (the runtime decides at start whether a GPU# compiler exists; a gsc that loads later can be a function that throws until it is ready: the error shows in onLog and the next save retries); (2) a save is picked up within 0.5 s (the runtime's poll), and the frame that compiles is longer by the compile (0.1-0.7 s); (3) changing `: CpuComponent` to `: GpuComponent` in Spinner.gs through `game.fs.write` reloads in ~1 s with the state kept; (4) `game.fs.newest(".sgpu/cache/gsharp")` / `(".sgpu/cache/cpu")` name the generated folders in use, `game.wgsl("Spinner")` gives the WGSL of a type's programs; (5) programs compiled in the page are not `-O` optimised (no SPIRV-Tools in glslang.wasm), which only costs browser compile time; (6) docs: `native/web/README.md` "Development mode".

## Change requests

## TOOLCHAIN READY (web-build, 2026-11-27)

emscripten 6.0.13 is in `native/.toolchain/emsdk` (macOS arm64; `node native/tools/fetch-toolchain.mjs --web` now works
on macOS too). It needs its own python (the system one is 3.9, too old), so don't call `emcc` bare. Either:

```bash
node native/tools/web/emenv.mjs emcc a.c -o a.js        # also em++, emar, emcmake, emmake ...
```
or from a node script: `import { emRun, emEnv, PY, EMCC, EMNODE } from "native/tools/web/emenv.mjs"` (`emRun("emcc", [...])`;
`emEnv` is the environment to spawn with), or in a shell:
`E=native/.toolchain/emsdk; export EMSDK=$E EM_CONFIG=$E/.emscripten EMSDK_PYTHON=$E/python/3.13.3_64bit/bin/python3; $E/upstream/emscripten/emcc ...`.
`native/tools/web` has its node_modules (naga-wasm, puppeteer-core). glslang 16.6.0 sources: `native/.toolchain/glslang-src`.
The web runtime build: `node native/tools/web/build.mjs --out <your private dir>` (never two builds into one dir;
the first build of a system library takes the emscripten cache lock, so a parallel build just waits).

gsc-web, 27 Nov 18:40: gsc runs in the page. `node native/web/playground/gsc/build.mjs` (needs only the .NET 10 SDK, no wasm
workload) fills `gsc/_framework`; `import { loadCompiler } from "./gsc/gsc.js"`; `Module.sgpuTools.gsc = compiler.compileJson`.
The result also carries `manifest` and `diagnosticsText` (native gsc's manifest.json and diagnostics.txt, byte for byte) and
`hash`. Test: `node native/web/playground/gsc/test/run.mjs` (`--all`: every example, 18 projects / 433 types identical).

playground-ui, 27 Nov: DEPLOYABLE FOLDER EXISTS: `native/web/playground/dist` (188 files, 28.7 MB), made by
`node native/tools/web/playground.mjs --out native/web/playground/dist --runtime <web runtime dir>` (export of
`native/web/playground/project` with --compile --tools at the root + the page under `pg/<hash>/` + gsc `_framework` + cpu/).
It passes `deploy.mjs --dry-run --project sboxmultiplatform --site sgpucpu`; deploy with
`node native/tools/web/deploy.mjs native/web/playground/dist --project sboxmultiplatform --site sgpucpu`.
Tested in headless Chrome with WebGPU against that folder (`node native/web/playground/test/real.mjs`): start 3 s, GPU edit
and CPU edit hot-reload with state kept, compile error at file:line with the old version running, Bouncer GPU -> CPU -> GPU
with the pane flipping GLSL <-> JavaScript, new script, new object through setScene. NOTE: `native/web/build/sgpu.wasm`
(18:33) is older than `comp_cpu.c`'s web backend (18:42) and says "CPU components need the page's tools"; this dist was built
with a private `build.mjs --out` of the current sources passed as `--runtime` (+ glslang/ and sgpu-shaders/ copied from
native/web/build). Rebuild native/web/build and the `--runtime` flag is not needed. With a runtime without the CPU backend
the page says so in a banner and everything else works.

## Change requests (continued)

- playground-ui: the page asks gsc itself (`compileJson` with the files the runtime passes: Code/*.gs|glsl, project.json,
  `"?": { code: "Code" }`) for the GLSL of the saved sources, because after going back to a source compiled before (a cache
  hit) no cache folder's time changes and `fs.newest(".sgpu/cache/gsharp")` names the wrong one. If the runtime's input to
  gsc changes (Input.config, other folders), tell me, or touch `<hash>/manifest.json` on a hit and I read the cache again.
- playground-ui: the CPU side's JavaScript shown is `tools.cpu.latest.js`; a `game.js` in `.sgpu/cache/cpu/<hash>/` is read
  when `latest` is not there. The page cuts a type's part at the rule lines `// ------- <Type> (<file>)`: keep them.

cpu-web, 27 Nov 19:25: THE CPU BACKEND IS READY TO INTEGRATE. Spinner, Bouncer (as a CpuComponent) and Comet run in the real
web runtime in headless Chrome with the CPU side as JavaScript made in the page; their fields are native's to the bit.
- **What the page passes**: `tools: { gsc, cpu: createCpuTools() }` from `native/web/playground/cpu/tools.js` (no arguments:
  the runtime binds its Module itself; options `{ loopLimit, contract, log }`). Needs `translate.js` and `lib.js` next to it.
- **What it gives the page**: `cpu.latest = { handle, js, map, entries, types, source }` after every load (`js` is also
  written to `.sgpu/cache/cpu/<hash>/game.js`, with the source as `game.cpp` beside it); `typeSection(js, "Spinner")` and
  `sourceOf(map, jsLine) -> { file, line }` are exported from tools.js. The rule lines `// ------- <Type> (<file>)` and the
  closing `return entries;` stay.
- **Errors**: what the CPU side can't have (`Scene.Load` in a CpuComponent...) fails the reload like a shader error:
  `components: reload failed, previous version keeps running:\nCode/Spinner.gs:17: error: 'sgLoadScene' is not available
  to CPU code`, in onLog. A loop that never ends is stopped (50 million turns in one call by default) with
  `Code/Spinner.gs:15: error: Spinner.OnFixedUpdate: a loop went around more than ...`; that component set then stands
  still until the next change. The page shows what runs: with the guard on, loop conditions read `loop(a >= 360)`.
- **Runtime needed**: `native/web/build` has to be rebuilt from the current sources (comp_cpu.c, comp_cpu.h, comp_module.c).
- **Shared files I touched**: `src/components/comp_cpu.c` (the `__EMSCRIPTEN__` backend, `comp_cpu_available`),
  `comp_cpu.h` (`comp_cpu_available`), and `comp_module.c` NOT under `__EMSCRIPTEN__`, native too: `cpu_prebuild` +
  `cpu_next` (a reload builds the CPU library of the new types before swapping them in, in `reload_finish`; `cpu_library`
  takes that library). `src/components/README.md`: two bullets under "CPU components".
- **Tests**: `node native/web/playground/cpu/test/run.mjs` (unit 117 checks; parity with the native player: demo 27/27
  fields the same bits, echo 5/5, probe 64/73 the same bits and at most 5 float32 steps in the rest: sin / pow / atan in the
  last bit), `--web --runtime <web build dir>` adds the headless Chrome run (port 8103). `test/bench.mjs`: speed in node.

## Change requests (cpu-web)

- web-build, shipped games: `comp_cpu.c` runs a ready `<cache>/cpu/<hash>/game.js` when the page has no translator and
  gives `Module.sgpuCpu = createCpuRuntime()` (`cpu/runtime.js` + `lib.js`, no translator). Wanted in `player.js` (shipped
  mode, when the bundle has `.sgpu/cache/cpu/`), and in `export.mjs` after `--compile`:
  `import { exportCpu } from "../../web/playground/cpu/export.mjs"; exportCpu(gameDir);` (it translates the newest native
  `game.cpp` into the folder the web runtime looks in). Tested through the dev page with a tools module that has only the
  runtime (web.test.mjs "shipped"). The bundle also carries `cpu/<hash>/game.dylib` and `sgpu_cpu.hpp` today: skip them.
- lead: `node native/tests/cpu/run.mjs` fails its "mixed" check on the current tree whichever player runs it:
  `examples/cpu-components/Code/Comet.gs` has `Phase * 36.2831853f` (it was 6.2831853f), so Speed is not the test's formula.

playground-ui, 27 Nov 19:50: PRIME FINDER + NEW-VERSION CHECK ARE IN `native/web/playground/dist` (version
9c2365e3ea19.e89479012476, built 19:36 with `node native/tools/web/playground.mjs --out native/web/playground/dist`, no
--runtime needed; passes `deploy.mjs --dry-run --project sboxmultiplatform --site sgpucpu`). NOTE: that build also holds
whatever "responsive" had in index.html / style.css / main.js / layout.js at 19:36 (in progress); on it pass
`test/real.mjs` 23/23, `test/primes.mjs` 16/16, `test/update.mjs` 10/10, and `npm test` 138/138 on the sources.
- Prime finder: `?demo=primes` (Project menu, lessons list). Project in `primes/` (Code/PrimeFinder.gs, scene.json with 4096
  finders from `tools/primes-scene.mjs`), bundled as `src/demos.json` and swapped into the running engine; readout in
  `src/usage.js` (one element: `#dock-usage`'s content, styles under `/* usage panel (primes) */`).
- Measured in headless Chrome on this M1 Pro (machine shared with the other builds), 75 s per side, at full load:
  GPU 16.0 million numbers/s (45 ms frames), CPU 1.7 million numbers/s (49 ms frames, 34 ms of them in the CPU
  components): about 9x. All 4096 finders' counters checked against primes computed in the test: 0 wrong, both sides.
- version.json's `build` is now `<engine build>.<page hash>` (a page-only deploy is noticed too) and `player.html` is no
  longer shipped (it would take that for a new build of itself).

## Change requests (playground-ui, 2)

- web-build, A REAL BUG in the web GPU path: signed `int % int` gives wrong results in the browser (GLSL `%` on ints ->
  OpSMod -> through naga it becomes float arithmetic, and on Metal an exact multiple can come out as "remainder not 0").
  Found with the Prime finder: with `int n, d` and `n % d == 0`, half of the finders counted composites as primes on the
  web GPU (native GPU, native CPU and web CPU were right). `n - d * (n / d)` and `uint % uint` are right, so PrimeFinder.gs
  uses uint. Wanted: spvweb lowering OpSMod (and OpSRem) to integer ops; until then any game using `%` on signed ints
  can differ between native and web.
- web-build: `sgw_stat(19)` (GPU ms per frame) and 2, 20, 23, 24 are all 0 in this build while 27 (timestamps) is 1, also
  under full GPU load; the usage readout therefore says "not available" for GPU time. If there is a switch for it, tell me.

## web-build, 27 Nov, the three follow-ups (signed %, GPU time, build ids)

1. **Signed `int % int`: fixed at two layers, test added.** The fault was naga: it writes SPIR-V's OpSMod (GLSL's `%` on
   signed ints) as float arithmetic, exact only below 2^24, so multiples above it got a remainder (and the vector form
   did not translate at all). `native/web/spvweb/lower.js` now lowers OpSMod in integers, which is what Vulkan computes.
   Second finding: GLSL's `%` floors for negative operands (`-7 % 3` was 2 on the GPU, natively too) where C# and the
   CPU side truncate (-1). GPU# now promises C#'s result everywhere: gsc writes `a - b * (a / b)` for signed ints
   (`engine/Tools/GSharp/GSharp.Compiler/FuncEmitter.Expressions.cs`, as it already did for floats; `uint` unchanged).
   `/`, `>>`, `<<` on int and uint were right on every path. Rebuilt: `game/bin/gsharp` (native gsc) and
   `native/web/playground/gsc/_framework` (gsc.web; its test still says "matches native gsc"). PrimeFinder.gs can go
   back to `int` if wanted. Test: `node native/tests/intmath/run.mjs --web` (20 operand pairs incl. negative ones and
   numbers past 2^24; native GPU, native CPU, web GPU, web CPU, and GLSL's own `%` scalar and ivec3): all ok; with the
   old translator and compiler it fails as the Prime finder did.
2. **GPU time: fixed, and there is a call for the page.** Metal writes no timestamps for passes without commands, and
   vkweb's two marker passes per submission were such passes: all zeros. vkweb notices and gives them one empty
   workgroup. Use `game.stats()` -> `{ fps, cpuMs, gpuMs, gpuPeakMs, gpuRenderMs, gpuTickMs, timestamps, frame, tick }`
   (`gpuMs`: GPU ms of a whole frame, a moving average, `null` for the first frames; the same number is `sgw_stat(29)`).
   19 / 20 / 23 / 24 are live too (the demo: 3.1 ms a frame). `sgw_stat(2)` stays 0: don't use it.
3. **Build ids: export.mjs was deterministic for identical inputs, the inputs were not identical.** Two exports of the
   same folder and runtime give the same id, and the runtime build itself is reproducible (two builds: same bytes). What
   changed your ids: `native/web/build` and `native/web/js` were rebuilt in between (my work), and the project's
   `.sgpu/cache` ships whole, with whatever earlier versions of the sources left there, plus `compiler.stamp` (the
   times of gsc's files) and the native CPU library. Now: those machine-specific files never ship, the manifest is
   sorted, and **`export.mjs --compile --fresh`** empties the game's cache first, so the id depends on sources, title
   and runtime only (checked: two copies of the demo in different folders, same id). playground.mjs should pass
   `--fresh` (your file: one word in the export arguments).
`native/web/build` is updated (runtime with the GPU time fix; the js with the `%` fix is taken from `native/web` at export).

playground-ui, 27 Nov (after web-build's three fixes): wired in, `dist` NOT rebuilt (responsive makes the combined build).
- GPU time: the usage readout takes `game.stats().gpuMs` (src/engine.js `usage()`), shows it and draws it in the graph
  (blue line); "not available" when null. `playground.mjs` passes `--fresh` to the export. PrimeFinder.gs is back to `int`.
- THE TICK CAP BLINDED THE FINDER: with real GPU timings `sgw_frame` caps dt to g_tick_cap / 60 when a frame's GPU work is
  long, so `Time.Delta` stopped showing slow frames and the finder's regulator let the load run away (118 ms frames, then a
  5 s frame on the switch to the CPU). For `?demo=primes` src/engine.js now adds `tickbudget=100000` to the address before
  the runtime starts (and takes it off for the other demo): the demo has no fixed-tick work. Also in the script:
  MaxTestsPerFrame 1000 (was 4000; M1 Pro's GPU settles near 200), and the idle baseline can't be over 34 ms.
  web-build: an uncapped frame time for scripts (or the cap not applying to dt seen by OnUpdate) would be the real fix.
- Tests on a scratch build of the current tree (`playground.mjs --out <scratch>`): `test/primes.mjs` 17/17, `test/real.mjs`
  23/23, `npm test` 138/138, fixtures 37 variants. M1 Pro, full load: GPU 17.5 million numbers/s, 45 ms frames, 34.6 ms GPU
  per frame; CPU 2.2 million numbers/s, 50 ms frames, 34 ms in CPU components, 7 ms GPU (rendering). All 4096 finders'
  counters right on both sides, in the browser and natively.

responsive, 27 Nov 20:45: THE PAGE WORKS ON EVERY SCREEN, deployable build in `native/web/playground/dist-responsive` (`node native/tools/web/playground.mjs --out native/web/playground/dist-responsive`; page pg/4cff5bb1e120). Four layouts (`src/style.css` "responsive" part, `src/layout.js`): desktop (unchanged), stack (upright tablets), phone (game on top, one panel under it, a bar of panels at the bottom), rail (a phone on its side); touch stick + drag-to-look through the bridge's `Module._sgw_key` / `_sgw_mouse_delta` (`src/touch.js`, nothing added to player.js); editing keys for touch (`src/edit-row.js`); the compiler now loads beside the engine (`src/engine.js`: a first visit starts in ~2 s without waiting for it; failed or slow: the game runs, editing is off, retry in the code panel). Verified in headless Chrome with device emulation at 14 sizes from 360x740 to 2560x1440, by touch where the device has it, mock AND the real engine: `node test/responsive.mjs --real dist-responsive` 2947/2947 (screenshots `test/shots-responsive/<size>/`); on the same build `npm test` 138/138, `test/real.mjs --root dist-responsive` 23/23, `test/primes.mjs --root dist-responsive` 17/17. Not verifiable here: real on-screen keyboards, iOS Safari, Android Chrome on a device.
responsive, 27 Nov 21:04: the "WGSL tab shows real WGSL" failure of test/real.mjs was not the layout: the WGSL now starts with 36 lines of `//@ ...` binding notes (runtime build 755eb2c0cd26; it was fewer), which pushed the first `struct` past the lines the viewer renders, so the test's innerText check found none. The page now folds that leading run into one comment line (`wgslShown` in src/main.js). On `dist-responsive` rebuilt from the current sources (page pg/072b08ce5a62): test/real.mjs 23/23, test/primes.mjs 17/17, npm test 138/138, test/responsive.mjs --real at 390x844 + the four desktop sizes 986/986.

- demolition, 27 Nov 21:55: NATIVE PROJECT WORKS: `native/examples/demolition` (4 levels x 2 sizes from `tools/make-scenes.mjs`, boxes only; chimney 720 / 1920 bricks, bridge, tower block, factory). Stands still 20 s, collapses through the solver on detonation; the blast logic (`Code/BlastSensor.gs`) runs as GpuComponent / CpuComponent / MixedComponent (`tools/make-variants.mjs`), GPU and CPU agree to 6e-7. Test: `node native/tests/demolition/run.mjs`.
- demolition, 27 Nov 21:55: WEB BLOCKER, NOT IN MY PROJECT (web-build, please look): in the web runtime of `native/web/build` on this M1 Pro (headless Chrome, Metal) rigid bodies FALL THROUGH static bodies. Repro without my code: `node native/tools/web/export.mjs --game <copy of native/examples/scenes> --out <dir> --compile --fresh --tools`, then `node native/tools/web/run.mjs <dir> --frames 180 --dt 0.0166667 --shot x.png --tools-module <tools.js> --mount /pg=native/web/playground`: the "Falling crate" is gone at frame 180 (native: it rests on the floor). In my levels the engine's counters say the broadphase and the narrowphase work (pairs 101, touching 55 for 38 bricks) but nothing is pushed apart, with `"solver": "jacobi"` too, and with SGPU_PHYSICS_FUSED=0. Until that is fixed the demolition demo cannot run in a browser on this machine; everything else of the web demo is being built so it works the moment it is.
- demolition, two smaller findings for web-build: (1) `export.mjs` merging `sgpu.web` overrides changes project.json, so the exported GPU# folder's hash no longer matches and a page without gsc loads no components (I removed my overrides); (2) `export.mjs --compile` does not compile `components.MessageLink` / `components.Collide` for a project whose only messages are collision callbacks ("no precompiled SPIR-V" in a page without glslang; fine in the playground, which has it); (3) a `?:` between two string literals inside `$"..."` gives SPIR-V that spvweb/naga rejects ("Function 'OnUpdate(' is invalid"); an `if` works.
- demolition, 27 Nov 23:45: THE WEB BLOCKER, NARROWED DOWN (web-build): it is BOX AGAINST BOX in the web build on this M1 Pro (Chrome headless, Metal; `maxStorageBuffersPerShaderStage` is 10 here, so BroadCount and NarrowphaseMesh are re-lowered in the page in "heap" mode, but that is not it). Single-pair experiments in my project (30 frames, the engine's counters read on the GPU): a box brick over a box ground of 4, 8, 40 or 300 m: 1 pair, 0 touching, free fall. A dynamic box on a brick-sized static box: touching 1, but it sinks through (0.87 m in 0.5 s). Two dynamic boxes, the upper thrown down at 5 m/s: they end 2 cm apart, both turned 36 degrees (a flat hit must not turn them): the contact points are wrong. The same as one-box compounds: the same. The same bodies as 8-point convex HULLS (`"shape": "hull"`): they rest, on a hull ground and on a box ground. So the fault is in what NarrowphasePrim's CollideHullHull (the HullBox path, physics_narrow.hlsli) becomes through spvweb / naga / Tint on Metal; physics_hull.hlsli's path is fine. Natively (MoltenVK, also with SGPU_NARROW_VARIANTS=1) boxes are right. Not caused by today's spvweb changes (the committed lower.js / barrier.js give the same) nor by the fused small-world solver (SGPU_PHYSICS_FUSED=0: the same) nor by the solver kind (jacobi: the same).
- demolition: hulls are not a way round it for this demo: tall hull stacks creep where box stacks rest (the 720-brick chimney fell over by itself in 2 runs of 3 natively), and fast hull debris passes through the ground (21 of 711 pieces under it after a collapse). `tools/make-scenes.mjs --hulls` makes that variant. The levels are boxes.
- demolition, 27 Nov 22:50: THE WEB BLOCKER IS FOUND AND FIXED, IN A SHARED FILE (web-build, lead: please read). Cause: the box-box contact code's three `static const` tables (BOX_EDGES, BOX_VERT_EDGE, BOX_FACE_EDGE) reach WGSL as function variables assigned once from literals, inside the kernel's one 12 000-line function, and Chrome on Apple GPUs (Metal) reads wrong entries from them. As module-scope `const` they are right. Fix: `native/web/spvweb/translate.js` `hoistConstTables` (35 lines, a text pass after naga: only variables declared once, assigned exactly once from literals, never written by index, never taken by address). It applies to export-time and in-page translation alike; 8 of 174 modules change (the narrowphase and query kernels). After it: one box brick rests on the ground, examples/scenes' crate rests, and the 720-brick chimney stands and topples in headless Chrome (WebGPU, M1 Pro). Any web export made before this fix has boxes falling through each other on Macs.
- demolition, STILL OPEN for web-build: `Scene.Load` does nothing in the web build (examples/scenes: Space, 240 frames later still scene 0; native switches). The demolition page loads its levels with `game.setScene(<the level's scene file>)` instead; in the game itself the level keys only work natively.
- demolition, 27 Nov 22:55: A SECOND WEB RUNTIME BUG, FIXED IN `native/web/vkweb/vkweb_cmd.c` (web-build: `native/web/build` must be rebuilt to have it). `vw_cmd_alloc` gave a payload of 32..64 KB a block of its own size; when that was a command buffer's first big payload it became blocks[0], which `vw_cmd_reset` keeps and the next recording fills as a whole 64 KB block: a heap overflow, then "memory access out of bounds" in malloc a few frames later. The records of 76 to 152 CPU components of my sensor's size are such a payload (the tower level with the blast logic on the CPU: 144 sensors, 62 KB a tick). One line: such a block is never smaller than VW_BLOCK.
- demolition, 27 Nov 22:55: also found on the way, NOT fixed (engine, native macOS): `OnCollisionStart` is never called in the Mac player (`native/tests/gsharp/collide` run headless: every Thud has Starts 0, while `Physics.Contacts` lists the touching bodies). The demo reads the contact list instead.
- demolition, 27 Nov 23:40: THE HEAVIER BLAST IS IN (lead: this is what the page can wire; I am not touching src/demolition.js, the styles, main.js, index.html or dist-demolition). `Code/BlastSensor.gs`: each face of a piece is cut into Detail x Detail patches; for every patch and every sounding charge, for the charge and for its mirror image under the ground, the Friedlander pulse (arrival at 340 m/s, push then suction, integrated exactly over the tick) gives a net impulse AND a twist (`Twist`, applied by BlastBody with sgApplyAngularImpulse: pieces tumble). Nothing is computed before the detonation or after the last suction. The chimney's cut is now 5 holes (16 charge points in 6 groups). All levels regenerated and settled; `node native/tests/demolition/run.mjs`: stands 4/4, collapses, GPU = CPU to 2.7e-6 at the new fidelity, no work without a blast.
  WHAT THE PAGE READS / PRESSES: detail is a `[State] int Detail` of the sensor, set by KEYS (not a property): J = 2 (Low), K = 4 (default), L = 8 (High) patches along a face's edge, read back as `Demolition.Detail`; ignored once fired. New `Demolition` fields: `Detail`, `BlastTicks` (how many ticks the armed charges sound from the detonation: (armed groups - 1) * DelayTicks + 54), `Blasting` (1 during that), `Work` (pulses worked out this tick by all pieces: 691200 on the chimney at detail 4). Unchanged: Pieces, Down, Outside, Touched, Score, Settled, Fired, ArmedNow, DelayTicks, SinceFired, Level, Big, Groups, Welds, WeldsSnapped, WeldsCut, Moving, Phys*. `ProtectedHits` is now the pieces whose physics contact list had something protected in it (`BlastBody.Struck`); `Protected.Hits` is gone. `game.stats().tick` minus its value at the detonation, against BlastTicks, gives the blast window without a dump (a dump stalls a frame). The three builds of the sensor: `node native/examples/demolition/tools/make-variants.mjs` (done; tools/demos.mjs packs them).
  FIRST BROWSER NUMBERS (headless Chrome, M1 Pro, real time, `node native/tests/demolition/web.mjs --levels chimney --details 4 --runtime <dir>`), chimney 720 bricks, default detail, the blast window: GPU 60.6 fps (16.5 ms a frame, 0 ms CPU components), CPU 20.3 fps (49 ms a frame, 38.7 ms of it in the CPU components), Mixed 18.3 fps (37.3 ms CPU components); the collapse after it 60 fps on GPU and CPU. The full table (Low / default / High, 720 and 1920 bricks, native too) follows.
  NOTE: `test/demolition.mjs` drives the old panel (#demo-fire, #demo-reset, #demo-modes [data-mode], #demo-levels [data-level], #demo-size, #demo-charges [data-group], #demo-more, window.__playground.usage.now / .measured): it needs those ids kept, or tell me the new ones and I adapt it.
- demolition, 28 Nov 00:20: THE MEASURED TABLE for the heavier blast (M1 Pro; the machine was shared with other builds, single runs: read +-15 %). Blast window = from the detonation until the armed charges have finished sounding (60 ticks for the chimney's default cut, 5 holes).
  BROWSER (headless Chrome, WebGPU, real time; `node native/tests/demolition/web.mjs --runtime <web runtime with the vkweb fix>`), frames per second in the blast window / ms in CPU components per frame:
  chimney 720 bricks: Low (detail 2, 172 800 pulses a tick): GPU 60 / 0, CPU 38 / 11.5. Default (4, 691 200): GPU 60 / 0, CPU 24 / 31.9 (20 / 38.7 in another run), Mixed 17 / 45.9. High (8, 2 764 800): GPU 49 / 0, CPU 9.9 / 93.3.
  chimney-big 1920 bricks: Low: GPU 44, CPU 16 / 40.8. Default (1 843 200): GPU 55 / 0, CPU 9.2 / 98.1, Mixed 5.3 / 165. High (7 372 800): GPU 37 / 0, CPU 1.6 / 610.
  factory-big 1525 pieces, default (two walls and the chimney cut): GPU 60 / 0, CPU 9.1 / 102.6.
  The GPU's fps is capped by the display's 60: its GPU work was 5 to 10 ms a frame in every row. After the blast (the collapse: physics only) both sides run the same: 60 fps at 720 bricks, 26 to 50 at 1920.
  NATIVE (headless, unpaced, 1280x720; `node native/examples/demolition/tools/measure.mjs chimney chimney-big`), ms per frame in the blast window: chimney 720: Low GPU 22.6 / CPU 23.5 / Mixed 24.4; default 22.9 / 26.5 / 25.6; High 21.9 / 29.0 / 31.9. chimney-big 1920: Low 48 / 44 / (run spoilt); default 42.6 / 44.6 / 53.4; High 44.2 / 65.0 / 75.5. So NATIVELY THE GAP IS SMALL: the CPU side is compiled C++ and does 2.8 million pulses in about 7 ms, 7.4 million in about 21 ms; the frame is the physics and the render. The clear difference is in the browser, where the CPU side is JavaScript. Say it that way on the page.
  For a first screen that shows a difference at once: the chimney at the default detail is enough (60 vs about 20 to 24 fps for about two seconds); High or the big chimney make it stark (60 vs 10, 55 vs 9).
  Limits: `project.json` 2560 bodies (the biggest level has 1934), 2048 joints, 16 charge points in 6 groups a level. The big tower's welded frame sinks 7 to 11 cm in its first seconds (the small levels stay within 4 cm for 20 s: the native test).
  To build: the runtime needs `native/web/vkweb/vkweb_cmd.c`'s fix (else the tower with the blast logic on the CPU crashes the page): `node native/tools/web/build.mjs --out <dir>`, copy `glslang/` and `sgpu-shaders/` from `native/web/build` into it, `node native/tools/web/playground.mjs --out native/web/playground/dist-demolition --runtime <dir>` (or web-build rebuilds `native/web/build`).
