# The A&GPU web playground

A static site where the `cpu-components` demo runs in the browser (the real runtime: WebAssembly + WebGPU) and its
GPU# scripts are edited live: switch a class between `GpuComponent`, `CpuComponent` and `MixedComponent`, see what each
is compiled to, add scripts and objects, follow seven lessons. Who builds which part, and the interfaces between them:
[CONTRACT.md](CONTRACT.md).

## Build the site

```bash
cd web/playground && npm install          # once: esbuild, CodeMirror, puppeteer-core (dev dependencies only)
node web/playground/gsc/build.mjs         # once, and after compiler changes: the GPU# compiler as WebAssembly
node tools/web/playground.mjs --out web/playground/dist
```

`playground.mjs` exports the playground's project (`project/`, a tidied copy of `examples/cpu-components`) with
`tools/web/export.mjs --compile --tools` from a scratch copy, bundles the page into `pg/<hash>/`, and adds the
compiler (`gsc/`) and the CPU side (`cpu/`). It needs the web runtime (`web/build`, or `--runtime <dir>` for a
private `build.mjs --out <dir>`) and the native player (`build/sgpu-player`, or `--player`).
`--page-only` builds the page without the engine (for `?mock`).

## Run it locally

```bash
node web/playground/tools/serve.mjs --root web/playground/dist     # http://localhost:8104/
node web/playground/tools/serve.mjs                                        # the sources: http://localhost:8104/?mock
```

The server never opens a browser. From the sources the page runs with `?mock` (no engine: a 2D stand-in for the game
and generated code from `src/mock-fixtures.json`); the real engine needs the built folder.

## Deploy to Firebase Hosting

```bash
node tools/web/deploy.mjs web/playground/dist --project <firebase project> [--site <hosting site>]
```

The built folder is a web export with another `index.html`, so `deploy.mjs` takes it as it is (`--dry-run` writes
`firebase.json` without deploying). The page's files live under `pg/<hash>/`: `deploy.mjs` serves `.js` and `.wasm` as
immutable, and a changed page gets a new hash, so nobody keeps an old one. Sign in once with
`npx firebase-tools login`.

## Tests

```bash
npm run fixtures     # compiles every lesson step, template and base class switch with the NATIVE compiler
npm test             # headless Chrome, mock engine: every lesson typed and saved, the project functions, screenshots
node test/real.mjs   # headless Chrome with WebGPU, the built folder (dist/): the real engine and compiler
```

* `npm run fixtures` (`tools/fixtures.mjs`) is the check that the lessons' code exists and compiles: it builds every
  state the lessons, the templates and the switch lead to, runs `build/sgpu-player <scratch copy> --headless
  --frames 30 --dump-components` on each, fails on an unexpected error, and writes what was generated (GLSL from gsc,
  the CPU side's JavaScript from `cpu/translate.js`, the compiler's messages for the deliberate errors) to
  `src/mock-fixtures.json` for the mock. Run it after changing a lesson, a template or `project/`.
* `npm test` writes its screenshots to `test/shots/`, `test/real.mjs` to `test/shots-real/`. Both use port 8104 and
  never open a window.

## Screens

The page has four layouts, picked by the window (`src/style.css`, the "responsive" part; `src/layout.js`):

| layout | when | what |
|---|---|---|
| desktop | landscape, 1024 px wide or more | the code panel slides over the game from the left, the dock beside or under the game |
| stack | upright, 700 px wide or more (tablets) | the game with the dock beside it on top, the code panel under them |
| phone | under 700 px wide | the game on top (it folds to a strip), ONE panel under it, picked in a bar at the bottom: Lessons, Code, Output, Scene (and Usage) |
| rail | a phone on its side, or any low or narrow landscape window | the game left, one panel right, the bar of panels as a rail on the left |

Finger sizes (44 px controls, 16 px inputs) come from `(pointer: coarse)` in any layout. On a touch screen the game gets
a walking stick and drag-to-look (`src/touch.js`, feeding the engine's `sgw_key` / `sgw_mouse_delta`), the source gets a
row of editing keys (`src/edit-row.js`), and an on-screen keyboard makes the page as tall as what it leaves
(`visualViewport`). The compiler's download no longer blocks the game for good: if it fails or takes over 45 s the game
starts without it and the code panel offers a retry (`src/engine.js`, `?compiler=fail` / `?compiler=slow` to see it).

```bash
node test/responsive.mjs                          # every size from 360x740 to 2560x1440, mock engine, by touch where the device has it
node test/responsive.mjs --real dist-responsive   # + the real engine (WebGPU) at every size, from a built folder
```

It uses port 8105, never opens a window, and writes `test/shots-responsive/<size>/`.

## Layout

| Path | What |
|---|---|
| `index.html`, `src/style.css` | the page |
| `src/main.js` | the page's logic: panels, files, save, the generated pane, scene objects, dialogs, export / import |
| `src/engine.js` | starts the real engine or the mock; where web-build, gsc-web and cpu-web plug in |
| `src/editor.js` | CodeMirror 6: the source editor (C#, error markers) and the read-only viewers |
| `src/tidy.js` | generated code made readable, as `mac/player/editor.m` does; diagnostics from log text |
| `src/switch.js` | the one-click base class switch: when it is offered, and why not |
| `src/scene-edit.js` | edits of `scene.json` (new object, remove) |
| `src/lessons-ui.js`, `lessons/lessons.js`, `lessons/templates.js` | the lessons panel; the lessons and new-script templates as data |
| `src/reference.js` | the Reference and About texts (from `docs/gsharp.md` and the components README) |
| `src/layout.js`, `src/touch.js`, `src/edit-row.js` | every screen: the layouts, the on-screen keyboard, the status chip; the game under a finger; editing keys for touch |
| `src/mock.js`, `src/mock-fixtures.json` | the mock engine (`?mock`) and what it serves |
| `vendor/codemirror.js` | CodeMirror 6 as one module (`npm run vendor` rebuilds it; no CDN at run time) |
| `project/` | the playground's project: what the site runs and what "Start over" restores |
| `gsc/`, `cpu/` | gsc-web's and cpu-web's parts |

Query options: `?mock` (no engine), `?mock&mockslow` (a slow start, to see the loading screen), `?nowebgpu` (the
screen a browser without WebGPU gets).

## The second demo: Prime finder (`?demo=primes`)

`primes/` is a project of its own: `Code/PrimeFinder.gs` (one source that runs as a `GpuComponent` or a `CpuComponent`)
and `scene.json`, a grid of 4096 finders written by `node tools/primes-scene.mjs`. It is not exported: `tools/demos.mjs`
packs it into `src/demos.json` (run by `npm run fixtures` and by `playground.mjs`), and the page swaps it into the
running engine, which compiles it there. Its readout is `src/usage.js`. `node test/primes.mjs` runs it on the built
folder for 75 s on each side, records the readout (`test/shots-real/primes-samples.json`) and checks every finder's
counters against primes computed in the test.

## The third demo: Demolition (`?demo=demolition`)

`examples/demolition` (its README says what is real in it): four structures of rigid bodies and breakable joints
that the player brings down with charges. Unlike the Prime finder it is **an export of its own**: it needs what only a
project file gives (several scenes, physics capacities, joints), and a project swapped into the running engine keeps the
engine's project. `playground.mjs` exports it into `<out>/demolition/` and `src/engine.js` starts the engine from there
for `?demo=demolition`; the page, the compiler and the CPU side are the same. Its panel is `src/demolition.js` (in the
Usage tab's place, named Demolition; styles under `[demolition]` at the end of `src/style.css`): the switch that moves
the blast logic (`BlastSensor`) between GPU, CPU and Mixed, the levels, the charges, detonate and reset as buttons,
and a readout plus a table of what the page measured per side. `tools/demos.mjs` packs the three builds of
`BlastSensor.gs` and the level list into `src/demos.json`. The levels are loaded with `game.setScene(<scene file>)`:
`Scene.Load` does nothing in the web build yet.

```bash
node test/demolition.mjs --root dist-demolition     # headless Chrome, the real engine, port 8106: stands 10 s, collapses,
                                                    # GPU -> CPU -> Mixed with the page's switch, the buttons; numbers in
                                                    # test/shots-real/demolition-numbers.json
```

## A new deploy while the page is open

`playground.mjs` writes `version.json` as `<engine build>.<page hash>`; the page asks for it every minute and on focus.
An untouched page reloads itself once; a page with edits shows a bar and waits. `node test/update.mjs --a <build 1>
--b <build 2>` (the second made with `--stamp x`) plays that through with the cache headers `deploy.mjs` sets.

## Frontier: what the site opens with

`examples/frontier` (five scenes, one walking player with real collisions) is the site's first screen: no `?demo`
in the address, or `?demo=frontier`. The first demo moved to `?demo=main`; `?demo=primes` and `?demo=demolition` are as
before, and the Project menu leads to all of them. Like Demolition it is **an export of its own** (`<out>/frontier/`),
made for phones by `tools/web/frontier-web.mjs` (its header says how): only the files the five scenes use, every
texture as a ready 1024 px block chain made from the original image by the native player, and one download per scene.
A first visit downloads about 9 MB (engine, shaders, the project and the camp); all five scenes are 22 MB; the folder
is 32 MB because it holds both runtime builds (JSPI and Asyncify), of which a browser takes one.

The screen is `src/frontier.js` (styles under `[frontier]` at the end of `src/style.css`):

* **the game alone**, filling the window (`body.fr-play`), with the stick and drag-to-look of `src/touch.js`, a Jump
  button for fingers, and a legend of the keys for a keyboard. With the mouse taken by the game nothing is over the picture.
* **Scenes**: a button that opens five cards (thumbnail, number, name, what it will download). A pick fetches what that
  scene needs (`game/scenes.json`), writes it into the engine's file system and presses the scene's number key; the
  keys 1 to 5 go through the same pick. `?scene=town` (or `?scene=5`) opens with that scene.
* **Reference picture** (in the picker, off by default, never remembered): the key art the scene recreates, shown as
  tall as the game's picture and centred. Turning it on puts the scene back at its start view, where the two line up;
  a tap flips between the picture and the render. The pictures (`ref/<scene>.jpg`, 1600 px) are fetched at first use.
* **Code**: shows the playground around the game with `Code/FpsCamera.gs` open. The GPU# compiler (about 4 MB on the
  wire) is downloaded then, not before: the game starts from the exported caches (`startEngine({ lazyCompiler })`).
  "Play full screen" on the game goes back. The Scene tab, New object and the scene's live values are hidden: the scene
  files are generated by the project's tools. On a phone the stick and Jump are away while the code has the screen.
* **Details to send** (every demo): when the page cannot start, or the game stops, a block with the browser, the GPU
  as WebGPU describes it (features, limits) and the first errors, with a Copy button.

```bash
node tools/web/playground.mjs --out web/playground/dist-frontier      # the whole site, Frontier included
node test/frontier.mjs [--view desktop|portrait|landscape|missing] [--throttle] [--nofeat subgroups,texture-compression-bc,float32-filterable]
node tools/web/deploy.mjs web/playground/dist-frontier --project <firebase project> --site <site>
```

`test/frontier.mjs` (headless Chrome, port 8107, one browser at a time) plays it on a desktop and on a phone upright
and on its side: the start without the compiler and under 25 MB, the stick, the drag, Jump, every scene from its card,
the compound's drop, the reference toggle, and an edit of the jump in the code panel that makes the jump higher.
Screenshots and numbers go to `test/shots-frontier/`. `--nofeat` takes WebGPU features away, as phones do.
