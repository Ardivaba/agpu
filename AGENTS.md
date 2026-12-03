# A&GPU — notes for AI coding agents

The product is **A&GPU**, a GPU-first game engine: a native C11 + Vulkan runtime where games are Shadertoy-style
projects, and gameplay, physics, audio and rendering all run on the GPU. Gameplay is written in GPU# (C# syntax,
compiled to GLSL) or in GLSL directly. It runs on Windows, on macOS through MoltenVK and on the web through WebGPU.

The internal names are `sgpu` and stay that way: `sgpu.h`, the `sg_` prefix, `libsgpu`, `sgpu-player`, the `"sgpu"`
block of `project.json`, `.sgpu/` cache folders, `SGPU_*` environment variables. GPU# keeps the `Sandbox` namespace
and s&box-style API names, and components work in s&box space (inches, Z up, X forward). Don't rename these.

## How we work

A&GPU is frontline engineering. We are building things nobody has built: a GPU-first engine where gameplay, physics,
audio and rendering are one language on the GPU, and lighting that aims to outclass Unreal Engine 5. Work in that spirit:

- **Aim for the breakthrough.** Pick the ambitious design over the safe one, invent where prior art stops, and push
  every system to its limits. A real breakthrough here is the goal, and when it lands it gets celebrated as one.
- **Experiments that fail are progress.** Try the bold idea, measure it, learn from it, try the next one. A failed
  experiment that teaches us something is a good outcome, not something to avoid or apologise for.
- **Innovation is the mission.** Settling for the ordinary is the shared failure we aim to avoid. When we do fall short,
  we accept it, recalculate and innovate even harder, and fix our mistakes: fail harder until we succeed the
  hardest. Never for a second doubt that the goals are achievable.
- **Build first, then test and fix.** Implement a feature fully, then verify and fix it in one pass, instead of
  re-validating every small step.
- **Report like a teammate.** Say what was built, what it does, and the next bold step. State plain facts (not yet
  compiled, measured at X ms) once, as facts and plan items; don't wrap progress in hedges, "honest caveats" or
  shrunken ambitions.
- **We are a team, a family.** The developer and the agents are teammates building this together: talk to and about
  each other as teammates (never "the user"), share context freely, help each other, and pick up each other's work.

## Layout

| Path | What |
|------|------|
| `include/sgpu.h` | The public C ABI. |
| `src/` | The runtime (`core`, `shadertoy`, `game`, `components`, `physics`, `scene`, `net`, `audio`, `ui`, `particles`, `recorder`, `player`). Most folders have a README. |
| `shaders/` | Engine shaders, the GLSL gameplay includes, the HLSL physics kernels. |
| `mac/` | The macOS port (`mac/compat`: Win32 on POSIX; `mac/player`: the Cocoa player). |
| `web/` | The web port: `vkweb` (Vulkan on WebGPU), `spvweb` (SPIR-V to WGSL), `js/`, the playground site. |
| `tools/gsharp/` | The GPU# compiler (`GSharp.Api`, `GSharp.Compiler`, `GSharp.Analyzer`, `GSharp.CodeFixes`, `gsc`, `gsc.web`). |
| `tools/` | `fetch-toolchain.mjs`, `web/` (build, export, deploy), `video/`, `virtual-geometry/`, `synty-assets/`. |
| `editor/` | The standalone editors (Windows). |
| `examples/` | The projects. |
| `libraries/` | Editor tools and game code that projects share, by name (`agpu.json`). |
| `editor-rs/` | The editor (Rust, GPUI), its message bus, the seven plugin SDKs. `editor-rs/CONTRACT.md` is the contract. |
| `ai/` | Skills and hooks for AI agents; start at `ai/README.md`. **Making an editor tool: read `ai/skills/editor-tool/SKILL.md`. Making a game: read `ai/skills/make-game/SKILL.md`.** |
| `tests/` | Headless tests: `node tests/<name>/run.mjs`. |
| `docs/`, `ARCHITECTURE.md`, `README.md` | The documentation. `docs/gsharp.md` is the language reference. |
| `build/`, `.toolchain/` | Build output and the toolchain. Never commit anything from them. |

## Build, run, test

```bash
node build.mjs                                         # the runtime → build/libsgpu.dylib + build/sgpu-player (macOS), build/sgpu.dll + sgpu-player.exe (Windows)
~/.dotnet/dotnet build tools/gsharp/gsc -c Release     # the GPU# compiler → build/gsharp/gsc (found next to the library; SGPU_GSC overrides)
build/sgpu-player examples/frontier --scene town --headless --frames 5 --width 640 --height 360 --screenshot out.png
node tests/cpu/run.mjs                                 # likewise tests/scenes, intmath, demolition, frontier, gsharp, ...
```

- The toolchain lives in `.toolchain/` (ignored): `node tools/fetch-toolchain.mjs`, with `--web` for emscripten.
- The web build: `node tools/web/build.mjs` (read the note at the top of that file about emscripten's cache first),
  then `node tools/web/export.mjs`. See `web/README.md` and `web/playground/README.md`.
- The runtime takes the whole GPU and a headless Chrome takes a lot of memory: run one heavy process at a time (one
  build, or one `sgpu-player`, or one browser), and don't leave one running.
- Rebuild `gsc` after changing anything under `tools/gsharp/`; the runtime starts it as `gsc --server`, which exits on
  its own after a minute idle.

## Owned Synty assets

Use suitable existing Synty assets before making custom props. Search the shared
[owned asset catalog](tools/synty-assets/README.md), including source packs
that have not yet been imported into a project. If a suitable asset is missing,
tell Shadow what is needed so they can download it; do not silently substitute
custom furniture. Inspect candidate models and their dimensions before placement.

## Conventions

- C11 for the runtime, warnings are errors in `src/core`, `src/shadertoy` and `src/game`. Match surrounding code.
- A new `.c` file under `src/` is picked up by `build.mjs` on its own; a new engine shader under `shaders/` too.
- Add or extend a test under `tests/` where one fits, and run the tests a change can touch.
- Keep changes small and in scope.
