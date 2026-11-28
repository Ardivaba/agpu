# Handover: export (web export, native packaging, party on the web)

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
