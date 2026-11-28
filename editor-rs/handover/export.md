# Handover: export (web export, native packaging, party on the web)

## export2 (28 Nov evening; agent a6d14ff90a691d2e4; took over from export)

Team ids: lead `main`, polish2 aef65969391a859f7 (has the Export command), engine2 ac880defd270dfab4, ragdoll2
a3360aab6d367a666, playground2 a82fd2169d80d4363.

**Plan change from the developer (via lead): the party game on the web is DROPPED.** `tools/web/party-web.mjs`,
`party-test.mjs`, `web/js/stream.js` and the streamed-asset runtime calls stay as they are, PARKED (never built or run by
export2; no Firebase deploy was made; the party native frame rate was not measured). The job became: web export as a
first-class option of the general Export, for any project.

### Verified
- **A2 macOS package** on the current build (libsgpu 19:54): `node tools/export.mjs <copy of examples/scenes> --target
  macos --out $TMPDIR/export2/pkg` -> Scenes.app 27.1 MB (14.3 MB of it warmed cache incl. pipelines.bin), both scenes
  passed the tool's no-compiler check (0.46 s, 2.75 ms GPU). Then the source copy moved away and the launcher run from
  another directory with `env -i HOME=$HOME PATH=/usr/bin:/bin <app>/Contents/MacOS/scenes --headless --frames 120
  --screenshot x.png`: 120 frames, 0 validation errors, right picture. otool: system libs + @rpath/libsgpu only.
  After a run `codesign --verify --deep` fails (the cache is written inside the bundle: engine change request, see
  export's trap 2 below). Not verified: Windows, Intel Mac, Finder launch, notarisation.
- **A3** `tools/export.mjs` run end to end for macos and web; command + JSON format sent to polish2 (and the web
  additions below).

### Web export as a general option (changed files)
- `tools/web/export.mjs`: physics kernels ship only when the game uses physics (JSON keys physics/body/bodies/ragdoll...
  or physics API names in code; `--physics` forces, `--no-physics` never; the runtime makes its world lazily, checked:
  classic runs clean without kernels); `.sgpu/editor-*` and `.sgpu/thumbs/` never ship; URLs of dot folders are
  `dot-<name>` (game/dot-sgpu/cache/...; the manifest maps them to the real /game/.sgpu paths) because GitHub Pages /
  some upload tools skip dot folders; `.nojekyll`; README.md (how to host on any static host, one-liners) written into
  every export; default touch controls when project.json has no `sgpu.web.touch` (finger = mouse, plus a stick / buttons
  / menu derived from `sgpu.web.controls`; `"touch": false` turns it off).
- `tools/web/browser.mjs` `serve(..., { compress, host })`: gzip like a static host (used by serve.mjs, site-test.mjs,
  export --serve), so measured sizes are what a host sends. `serve.mjs --lan`.
- `tools/export.mjs --serve [--port N] [--open]` (web): after the result prints `{"event":"serve","url"}` and serves
  until SIGINT/SIGTERM; `--open` opens the default browser (never in tests). `--physics` passed through.
- `tools/web/site-test.mjs` (new): any export in headless Chrome: desktop (load time, first-load bytes per folder, plays
  W/A/S/D/arrows/Space + mouse for --play s, picture not blank, console / WebGPU errors, 404s), phone 844x390 with touch
  (canvas fills, no scroll, a tap reaches the game as a click), no-WebGPU message. `SGPU_SITE_TEST {json}`.
- Batch used: scratchpad `one.sh <example>` = copy to $TMPDIR/export2/web/<ex>-src (APFS clone, .sgpu/cache emptied),
  `tools/export.mjs --target web`, `site-test.mjs`; one locked command per example.

- `web/spvweb/lower.js`: (1) `gl_HelperInvocation` (BuiltIn 23; naga: UnsupportedBuiltIn(23)) -> its loads are
  `false` and the variable is deleted (GPU# trace components' render code, comp_codegen.c, uses it; on WebGPU helper
  lanes' stores have no effect anyway; only a helper elected by subgroupElect could delay a level by a frame).
  (2) a subgroup op whose operand is an OpPhi result goes through an OpCopyObject: naga's SPIR-V reader panics
  ("RuntimeError: unreachable") on spirv-opt's output of the same shaders (bisected on the lowered module:
  `subgroupAny(<phi>)`; with a copy it parses, validates and writes WGSL).
- Stale runtime guard in `tools/web/export.mjs`: stops when any engine source (src, include, shaders, web/src,
  web/vkweb, web/compat) is newer than web/build/sgpu.wasm or (with --compile) build/libsgpu.dylib. Found because
  the web runtime of 19:26 vs native of 19:54 made every GPU# / GLSL component of a web export missing ("no
  precompiled SPIR-V (hash) and no glslang"). With nine teammates editing the engine the guard trips within minutes:
  for team testing build a private consistent set (scratchpad `privbuild.sh`, 28 s: `node build.mjs --build-dir P/native`,
  `node tools/web/build.mjs --jobs 4 --out P/web --gen P/native/gen`, `SGPU_JOBS=4 node tools/web/kernels.mjs --out
  P/kernels`) and export with `--player P/native/sgpu-player --runtime P/web --kernels P/kernels` (tools/export.mjs
  passes all three).
- Open, not mine: physics `RagdollTick.spv` does not translate (InvalidId(6082), also in fresh kernels): ragdoll2.

- CPU components on the web: `tools/web/export.mjs` translates the native game.cpp to JavaScript at export
  (web/playground/cpu/export.mjs -> .sgpu/cache/cpu/<hash>/game.js), ships js/cpu/runtime.js + lib.js and index.html
  passes `cpu: createCpuRuntime()` to startGame (config.cpu). Before: "CPU components need the page's tools".
- Physics detection also counts skinned glTF (`"skins"`): the runtime gives every skinned entity a ragdoll in the
  physics world. HLSL-compiled SPIR-V in the game's own cache (the kernels the native player compiles per game on
  macOS, 67 files / 4 MB) never ships and is not translated: the page reads kernels from sgpu-shaders/ only.
- **The engine an export runs with is always current** (`tools/engine-runtime.mjs`, lead's request after polish2's
  failing export): a hash of the engine sources (src, include, shaders, third_party, mac, web/src, web/vkweb,
  web/compat; 20 ms) picks the repository's builds when they are of those sources (web/build/sources.json is now
  written by tools/web/build.mjs; native + kernels by file times), else `build/export-runtime/<hash>/{native,web,
  kernels}`, built on the spot when missing (35 s native + web, +8 s kernels; the three newest sets are kept). Used by
  tools/web/export.mjs (web) and tools/package.mjs (native, kernels). Progress: step "engine" in the JSON format. No
  nested lock (the caller holds the build lock for the whole export; lockf inside would wait for itself). If the
  sources do not compile (a teammate mid-edit) the export fails with the compiler's error lines. Not covered: the GPU#
  compiler build/gsharp/gsc (tools/gsharp) is used as built.

### Task C: the web playground's tests (web/playground in THIS repo is the current one: newer than sgpu-public's copy)
Setup done once (all locked): `cd web/playground && npm install` (esbuild's postinstall is held by npm's install-script
policy; esbuild works anyway through its platform package), `node web/playground/gsc/build.mjs` (41 s, 5.4 MB gzip),
`node tools/web/build-glslang.mjs` (web/build/glslang was missing), `node tools/web/playground.mjs --out
web/playground/dist` (78 MB with Frontier; ~4 min). playground.mjs and frontier-web.mjs now take player + runtime from
tools/engine-runtime.mjs when no --player/--runtime is given (they forced build/sgpu-player before, which could pair a
stale native player with a current web runtime). Runner: scratchpad pgtest.sh / pgall.sh (build, mock, real, gsc, cpu,
primes, demolition, frontier, responsive, responsive-real; logs in $TMPDIR/export2/pg/). Not run: `npm run fixtures`
(it rewrites src/mock-fixtures.json in the repository).

Results, 28 Nov 22:00-23:00 (engine of ~22:00 sources, site built with it):
| test | result |
|---|---|
| npm test (mock page) | 138 checks, 0 problems |
| test/real.mjs (real engine + compiler) | 23 checks, 0 problems |
| gsc/test/run.mjs (gsc in the page vs native) | ok: same output and diagnostics |
| cpu/test/run.mjs | first FAILED 2: only `sgCpuMoved` differed (engine2 made it a per-part mask natively: 1 pos, 2 rot, 4 scale; cpu/test/harness.mjs, the test's JS copy of the native loop, still wrote 1; the page runs the shared C, so shipped games were fine). Harness updated: all passed (probe worst 5 float32 steps) |
| test/primes.mjs | 17 checks, 0 problems (2.2 M primes, 0 wrong) |
| test/demolition.mjs --root dist | REGRESSION found, 24 ok / 5 failed: Reset (setScene of the same level = sg_game_set_scene_json + sg_game_reset) left the rubble where it fell. engine2 confirmed natively (715 entities off, worst 34.6 m) and fixed src/scene/scene.c load_entity. Rerun on a site rebuilt from the fixed sources (23:30): 29 passed, 0 problems |
| test/frontier.mjs --root dist | 137 checks, 0 problems (desktop, portrait, landscape) |
| test/responsive.mjs (mock, 14 sizes) | 2447 checks, 0 problems (550 s in one run: now run per size) |
| test/responsive.mjs --real dist --skip-mock --only WxH, 14 sizes one slot each | 500 checks, 0 problems (13-18 s a size) |
| fixtures (npm run fixtures) | not run (rewrites src/mock-fixtures.json) |
NO redeploy of sgpucpu.web.app (nothing was deployed anywhere).
Tests write their screenshots / numbers into tracked files (test/shots-real/*.json, test/shots*/): those changes are
test output of these runs, left as they are.

### Open / next (export2, 28 Nov 23:45)
- polish2: Export panel rerun with the "engine" step (they have the format; README.md / --serve in it).
- Not verified: Windows package and web export on Windows; Intel Mac; Finder launch of the .app; notarisation; a phone
  with a real GPU (only emulated touch / viewport in headless Chrome); a deployed copy on a real static host (Netlify /
  GitHub Pages one-liners in the exported README are untested; Firebase deploy.mjs is the old tested path).
- gsharp showcase: 22 fps in headless Chrome on M1 Pro (heavy scene); not compared with native.
- Size floor 2.0 MB (runtime 1.2 + naga/js 0.8, gzip). Next trims worth measuring: one wasm build per browser is
  already the case (asyncify only on demand); naga could load lazily on adapters whose limits match the export's.
- Parked: party on the web (tools/web/party-web.mjs, party-test.mjs, web/js/stream.js, sg_game_file_changed); engine2
  has the five cases a native test of streamed assets should cover.
- The .app's code seal breaks after its first run (cache written inside the bundle): engine change request (read-only
  shipped cache + per-user writable one) still open.

### Lock and time caps (lead, 28 Nov 23:00)
- Heavy commands: `editor-rs/tools/slot perl -e 'alarm 300; exec @ARGV' <cmd>` (3 slots; `--exclusive` for anything that
  rewrites build/ or web/build). One locked command at a time per teammate. The export's own engine build writes only
  build/export-runtime/<hash>/ (no --exclusive); two exports of the same sources meet at <hash>.building (the second
  waits, max 5 min); sets used in the last hour are never pruned.
- Long browser suites run in pieces: responsive.mjs `--only WxH` per command (~40 s each; the whole suite is 550 s and
  held the single lock for 11 min once). site-test.mjs has `--max` (default 240 s: prints "gave up after N s while
  <step>", kills its browser, exit 1); browser.mjs `launch({ protocolTimeout })` (tests pass 60 s; the default 30 min is
  for long tools).
- `tools/web/emenv.mjs` resolves the toolchain's REAL path: emscripten wipes its whole cache when reached through another
  path, and the .toolchain symlink vs its target did exactly that at 23:00 (a build running meanwhile lost a port file).

### Results per example (final run 21:30-22:20 on the sources of that time, headless Chrome 158, M1 Pro; tools/web/site-test.mjs: desktop play + phone with touch + no-WebGPU message; first load = network bytes until the first frames, gzip as a host sends)
ALL 12 PASS every check (loads, keeps running, picture not blank, 0 console errors, 0 WebGPU errors, 0 404s, phone canvas
fills / no scroll / tap reaches the game, no-WebGPU message).
| example | kind | first load | ready s | notes |
|---|---|---|---|---|
| classic | Shadertoy, 1 pass | 2.05 MB | 0.46 | was 7.1 MB before the trims |
| feedback | Shadertoy, buffers | 2.06 MB | 0.46 | |
| sound | Shadertoy + sound pass | 2.06 MB | 0.64 | |
| scene-gltf | scene + glTF | 2.2 MB | 0.62 | |
| ui-kit | UI components, fonts | 2.43 MB | 6.3 | 6 s = font atlases |
| cpu-components | CPU + Mixed + GPU components | 2.45 MB | 0.73 | CPU runtime fix (was: components missing) |
| gsx | GPU# UI (.gsx/.css) | 2.59 MB | 1.2 | |
| scenes | physics, 2 scenes | 3.6 MB | 2.3 | RagdollTick fix |
| particles | particles + physics | 3.7 MB | 2.9 | engine2's aliasing fix (672 WebGPU errors before) |
| skinning | skinned glTF (ragdolls) | 4.0 MB | 2.7 | was 5.0 MB |
| demolition | physics, 720 bricks | 4.45 MB | 2.8 | was 6.5 MB |
| gsharp | GPU# showcase, physics | 5.0 MB | 2.7 | was 6.9 MB; 22 fps headless (heavy; not compared natively) |
`--serve` checked (scratchpad serve-test.sh): serve event, index.html + sgpu.wasm (gzip 1.35 MB, application/wasm) +
README.md served, SIGINT -> exit 0, no server left. macOS package re-verified on the current build (above).
Floor of every export: sgpu.wasm 1.2 MB + js (naga 0.75 MB, spvweb, player) 0.81 MB = 2.0 MB gzipped. naga stays:
the engine's own shaders are translated in the page (Metal has 10 storage buffers per stage, the export assumes 16).

Agent id a2aaf252fa8fbdeeb. Coordinating with: lead (`main`); **sources** a189ec93d2c89528a (export-set rules, done);
**engine** a113902917ac52e0e (runtime change requests below; reviews the native side of streamed assets);
**polish** a6e279733fca11fe0 (editor UI: gets the Export command line, see "A3"). The tree builds; nothing is mid-edit.

Every heavy command goes through the lock, e.g.
`lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock perl -e 'alarm 900; exec @ARGV' <cmd>`.
Web builds need `export SGPU_TOOLCHAIN=/Users/ardivaba/sgpu-public/native/.toolchain` (`.toolchain` is a symlink).

## Done and verified

### A1. Web export ships the export set by default
- `tools/export-set.mjs` (new): runs `agpu-assets export-set <project> --json` and adds what the runtime reads by
  itself (kept as a safety net; **sources** has since put the same rules into `crates/agpu-assets/src/export.rs`).
  `node tools/export-set.mjs <project> [--json]` prints it.
- `tools/web/export.mjs`: `--game` uses the export set ALWAYS (decision: the rule is about what a game ships; unused
  files exist without an assets.lock too). `--all` = everything, `--only FILE` = explicit list,
  `--allow-non-redistributable` lifts the licence stop (exit 3, nothing written). Prints left-out + attribution, writes
  `CREDITS.txt`, adds `exportSet` to the `SGPU_WEB_EXPORT` json. No agpu-assets binary = error (no silent fallback).
- `tools/web/party-web.mjs`, `frontier-web.mjs`, `playground.mjs` pass `--all` (they pack their own derived copies).
- `tools/web/build.mjs --jobs N`; `SGPU_JOBS` for `tools/web/kernels.mjs`. `web/build/` was rebuilt from the current
  sources (28 Nov evening); `web/build/sgpu-shaders` (physics kernels for web exports on macOS) was built.
- Verify (fixtures are remade by these commands; T=$TMPDIR/export-work):
  `cp -R examples/scene-gltf $T/small; cp $T/small/Duck.glb $T/small/Unused.glb`
  `node tools/web/export.mjs --game $T/small --out $T/web-set --compile` (3 game files; Unused.glb, *.md absent)
  `node tools/web/run.mjs $T/web-set --frames 90 --shot $T/set.png` (ok, 0 WebGPU errors, duck + box)
  Same with `--all` (11 game files). examples/gsx copy: default export runs (menu renders); with the OLD raw list it
  logged "no generated GLSL for the GPU# sources" (a missing Code/*.css changes the GPU# cache key).
  Licence gate: a fake `assets.lock` entry with `"license": {"redistributable": false}` on a shipped file -> exit 3.
- Trap: `tools/web/run.mjs` prints ok:true even when the runtime logs `[error]` lines: grep the console output.

### A2. Native packaging: `tools/package.mjs` (new)
`node tools/package.mjs <project> --out <dir> [--layout app|folder] [--name N] [--all] [--allow-non-redistributable] [--no-physics] [--json]`
- macOS: `<out>/<Name>.app` (Contents/MacOS/<slug> launcher script + sgpu-player, Frameworks/libsgpu.dylib +
  libMoltenVK.dylib, Resources/game + sgpu-shaders) or `--layout folder`. Game files = the export set. The PACKAGED
  player compiles the PACKAGED game once per scene with the compilers (fills game/.sgpu/cache: SPIR-V, generated GLSL,
  CPU component dylib, pipelines.bin), then the tool runs it without compilers, from os.tmpdir(), shared cache off, and
  fails if anything errors or a new cache file appears.
- Verified 28 Nov: copies of examples/scenes (two scenes, physics; .app, 26.9 MB) and examples/cpu-components (CPU +
  mixed + GPU components; folder, 14.4 MB): packaged, the source folder renamed away, run from another directory with
  `env -i HOME=$HOME PATH=/usr/bin:/bin <launcher> --headless --frames 120 --screenshot x.png`: exit 0, 120 frames, the
  picture is right (two blue balls on the floor).
- NOT verified: the Windows branch (written after examples/ringgate/tools/package.mjs: sgpu-player.exe, sgpu.dll,
  build/sgpu-shaders, game/, run.bat; never run); a second Mac; an Intel Mac (the package is the build machine's
  architecture, arm64); opening the .app from Finder (no window may take focus here); notarisation.
- Traps / limits (change requests for **engine**, not yet sent as of this file unless noted below):
  1. `src/physics/physics.c module_dir()` is empty on macOS, so kernels are not found next to the runtime; the
     launcher sets `SGPU_PHYSICS_SHADER_DIR`. Wanted: dladdr on __APPLE__.
  2. The game's cache (`<game>/.sgpu/cache`, pipelines.bin, autotune) is written inside the bundle: a run breaks the
     bundle's code-signature seal (`codesign --verify --deep` fails after the first run) and fails on a read-only
     volume. Wanted: a read-only shipped cache + a writable per-user one.
  3. Libraries with game code: `.sgpu/libraries.json` holds absolute paths, so such a package only runs on the
     machine that built it (package.mjs prints a note). Wanted: paths relative to the project. The web export ships
     dot folders whole, so that file (with machine paths) would go into a web bundle too: not handled yet.
  4. pipelines.bin is 14 MB for a tiny physics game (MoltenVK's cache of every kernel); whether it pays for itself
     was being measured when this was written (see "Half-done").

### A3. Editor entry point: `tools/export.mjs` (new; syntax-checked, NOT yet run end to end)
`node tools/export.mjs <project> --target web|macos|windows --out <dir> [--name N] [--all] [--allow-non-redistributable]`
stdout lines prefixed `AGPU_EXPORT `: `{"event":"progress","step","fraction","message"}`, `{"event":"log","message"}`,
last `{"event":"result","ok":true|false,...}`; exit 0 / 1 / 2 usage / 3 non-redistributable. The format is documented
at the top of the file. Not yet sent to **polish**.

## Half-done
- Measuring start time of a package with / without pipelines.bin (decides whether package.mjs keeps shipping it).
- `tools/export.mjs`: run it once for `--target web` and `--target macos`, then send the command + format to polish.
- Docs: web/README.md and docs/libraries-and-asset-sources.md still say `--only` is opt-in; CONTRACT.md Status line
  not yet appended.

## Next, in order
1. Finish the two half-done items; message lead (milestone "macOS package verified") and polish; change requests to engine.
2. Task B, the party game on the web. NOT STARTED beyond reading `tools/web/party-web.mjs`. Order: (a) measure
   examples/party natively, headless, steady state (`build/sgpu-player examples/party --headless --frames 600`, look at
   gpu_ms; an old single reading said 192 ms a frame: if it really is ~5 fps natively, tell the lead before any web
   work); (b) read the unfinished streamed-assets work: `tools/web/party-web.mjs`, `web/js/touch.js`,
   `web/js/player.js`, `web/index.html`, `web/src/web_main.c` (`sgw_assets_changed`, `sg_game_file_changed`); note
   `web/js/stream.js` is named in party-web.mjs but does not exist; (c) build with
   `node tools/web/party-web.mjs --out <dir>` (works on a derived copy in build/party-web; never writes examples/party),
   test locally headless (first screen, a few seconds of play, console errors, a phone-sized viewport, touch,
   the no-WebGPU message), (d) deploy.
   Hosting rules from the lead: Firebase project `terryball-391bf`, hosting SITE `asdawdsdasd` ONLY
   (`node tools/web/deploy.mjs <dir> --project terryball-391bf --site asdawdsdasd`); the project's main site
   `terryball-391bf` serves another game: never deploy to it. First `firebase hosting:sites:list --project
   terryball-391bf`; stop and tell the lead if the site is missing or the CLI is not logged in; no interactive login.
   No Firebase web config or keys in the repo. Multiplayer is out of scope: say so on the page if the game shows it.
   NO DEPLOY HAS BEEN MADE. https://sgpucpu.web.app (project sboxmultiplatform) must not be touched.
3. Task C: rerun the playground's tests (`web/playground/test/*.mjs`) against the current engine; report regressions;
   do not redeploy the playground.

## Task B progress (written 28 Nov, later the same evening)
Decided: pipelines.bin stays in packages (start 0.13 s with it, 0.73 s without on the first run; it is rewritten anyway).
Written, NOT yet built or run (the web runtime must be rebuilt: `node tools/web/build.mjs --jobs 4`):
- `web/src/web_main.c`: `sgw_file_changed(path)` ("" ends a batch) and `sgw_component_json(type)`; both added to
  the exports and JSPI exports in `tools/web/build.mjs`.
- `web/js/stream.js` (new): downloads the packs of `game/stream.json` in the background, the pack of the level the game
  is on first (`follow: {component: "Party", field: "Floor"}`, polled every 2.5 s through `game.component()`), writes the
  files, calls `game.filesChanged()`; keeps ONE tutorial film in the game's memory and swaps it per level.
- `web/js/player.js`: manifest `pending` files are created empty before the start; `game.component(type)`,
  `game.filesChanged(paths)`, `game.startStream(onProgress)`.
- `web/index.html`: touch (`js/touch.js`, project.json sgpu.web.touch) is now wired; `sgpu.web.minAspect` letterboxes a
  portrait phone with a "turn your phone" line; `sgpu.web.notice` (a line shown 9 s after the start); the WebGPU-missing
  text names Chrome on Android and Safari 26; viewport-fit=cover, no zoom; the stream's corner note in #busy.
- `tools/web/party-web.mjs`: `--src DIR` (pack a copy: the native player writes caches into the source), stream entries
  carry `stored`, `follow`, `minAspect` 1.5, passes `--all` to export.mjs.
- Source copy for all party runs: `cp -c -R -p examples/party $TMPDIR/party-copy` (an APFS clone; -p keeps file times so
  build/party-web/converted stays fresh: 49 MB films, 36 MB sounds, 10 MB stubs are already converted there).
Next: native fps of the party copy (queued), rebuild web runtime, `node tools/web/party-web.mjs --src $TMPDIR/party-copy
--out $TMPDIR/party-site`, headless tests (desktop, phone viewport with touch emulation, ?nofeat, no-WebGPU), deploy.

## Scratch
$TMPDIR/export-work (fixtures, exports, packages, screenshots): everything there is remade by the commands above;
nothing worth keeping.
