# pipelinebench — cold driver pipeline creation, in isolation

Records every pipeline a project creates, then recreates any of them on a real device, timing **only**
`vkCreate*Pipelines`, with no `VkPipelineCache` and with the driver's own caches defeated. One shader A/B
experiment takes as long as that one pipeline's compile, not a whole cold launch.

## 1. Record a dump (engine: `SGPU_PIPELINE_DUMP`)

Any sgpu process with `SGPU_PIPELINE_DUMP=<dir>` writes, at every `sg_compute_pipeline_create_ex` /
`sg_graphics_pipeline_create` (src/core/pipeline_dump.c; one cached `getenv` when unset):

| file | content |
|---|---|
| `pipelines.jsonl` | one `{"event":"pipeline"}` line per creation, written *before* the driver call: label (component pass name + variant: `compute`, `opaque`, `accumulator`, `mesh-forward`, `mesh-shadow`, `mesh-depth`, `screen`, `pass-image`...), set 0 layout (push descriptors), set 1 layout (the component texture array, with binding flags), push range, stages (entry, SPIR-V hash/size), and for graphics every create-info value: topology, raster, cull, depth, blend attachments, dynamic states, colour/depth formats. Then `{"event":"created","seq","ms","result"}`. |
| `spv/<hash>.spv` | SPIR-V of each stage, content addressed (`sg_hash64`) |
| `glsl/<hash>.<stage>.glsl` | the fully assembled GLSL that produced it (module GLSL + generated prefix + entry code) |
| `glsl.jsonl` | every GLSL compile request: name, stage, SPIR-V hash, SPIR-V cache hit, glslang ms |

`SGPU_PIPELINE_DUMP_STUB=1` additionally creates every pipeline from a trivial stub shader after recording it, so a
project that takes an hour to launch cold dumps in ~20 s (2 min with a cold SPIR-V cache). The game renders nothing
meaningful in that mode. Engine pipelines (scene, ui, particles) are unlabeled in the dump; `report.mjs` names them by
matching their SPIR-V against the embedded shader headers; physics kernels (HLSL) show their entry name.

For the island project there is a wrapper that builds a private snapshot (copies Code/scene/project/present/solar,
junctions models/ and textures/ and ../island/textures from the main checkout, so the source project's `.sgpu` is never
touched) and runs a private player headless:

```bash
node build.mjs --no-copy --build-dir tests/out/bench-build        # private build, never build/
# gsc from this checkout (the main checkout's build/gsharp can be older than the Code/ it compiles):
DOTNET_ROOT=<repo>/sgpu/.tools/dotnet <repo>/sgpu/.tools/dotnet/dotnet build tools/gsharp/gsc/gsc.csproj -c Release \
  -p:OutputPath=<native>/tests/out/pipelinebench/gsc/
node tests/pipelinebench/dump.mjs --out tests/out/pipelinebench/dumps/island            # stub mode
node tests/pipelinebench/dump.mjs --out DIR --project <any project> [--real] [--frames N] [--gsc PATH]
```

## 2. Replay

```bash
node tests/pipelinebench/run.mjs build                      # links tests/out/pipelinebench/pipelinebench.exe
node tests/pipelinebench/run.mjs replay DUMP -- --out results.jsonl --glslang-time       # everything, sequential
node tests/pipelinebench/run.mjs replay DUMP -- --match "Ocean.Draw1 (mesh-forward)"
node tests/pipelinebench/run.mjs replay DUMP -- --seq 79 --repeat 3
node tests/pipelinebench/run.mjs replay DUMP -- --seq 79 --glsl comp=my_edit.comp.glsl   # A/B one shader from GLSL
node tests/pipelinebench/run.mjs replay DUMP -- --seq 79 --from-glsl --glslang-args "-O" # SPIRV-Tools optimised
node tests/pipelinebench/run.mjs replay DUMP -- --jobs 4 --out j4.jsonl                   # parallel creation
node tests/pipelinebench/report.mjs DUMP results.jsonl --markdown table.md --json table.json
```

The device is created by the engine's own `sg_context_create` (same features/extensions as the game, so the driver
compiles the same code). Each result line has the create time, `VK_EXT_pipeline_creation_feedback` totals and
per-stage durations, SPIR-V / GLSL sizes, and with `--glslang-time` the glslang time of each stage (the engine's
command line, process start included) and whether recompiling the dumped GLSL reproduces the dumped SPIR-V byte
for byte. A trivial warm-up pipeline absorbs the driver's one-time initialisation before timing starts.

To experiment on a shader: copy `glsl/<hash>.<stage>.glsl` from the dump, edit it, and pass it with `--glsl STAGE=FILE`.

## Coldness

Measured on RTX A4500 / driver 565.90 with `NuclearWarhead.OnUpdate` (~2.5 s cold):

| setup | 1st | 2nd |
|---|---:|---:|
| driver disk cache enabled in a private folder (`__GL_SHADER_DISK_CACHE_PATH`), no nonce, two processes | 3191 ms | **1.3 ms** |
| `__GL_SHADER_DISK_CACHE=0`, no nonce, two processes | 3399 ms | 2490 ms |
| no nonce, same process `--repeat 3` (no VkPipelineCache at all) | 2328 ms | **1.1 ms**, 1.3 ms |
| cache enabled, `--nonce string` / `const`, same `--run-id` twice | 2254 / 2461 ms | **1.0 / 1.3 ms** |
| cache enabled, `--nonce string` / `const`, new run id | 2298 / 3141 ms | |
| cache enabled, nonce, same process `--repeat 3` | 2424, 2292, 2217 ms (string) / 2569, 3448, 2201 ms (const) | |

So on Windows the NVIDIA driver honours `__GL_SHADER_DISK_CACHE` and `__GL_SHADER_DISK_CACHE_PATH`, it also keeps an
**in-process** cache keyed on the SPIR-V bytes (a second identical create in one process is ~1 ms even without a
VkPipelineCache), and either nonce (an `OpString`, or an unused `OpConstant`) changes that key. `run.mjs` therefore
always disables the disk cache and points it at a fresh empty folder, and bench.c gives every create a unique nonce
(run id + seq + iteration + stage; default `const`). `--driver-cache` (system cache) and `--driver-cache-dir DIR` exist
for cache experiments; `--nonce none` reproduces cache hits.

## More replay options

- `--spv STAGE=FILE` — replay with a prepared SPIR-V module for one stage (spirv-opt variants, patched modules).
- `--nonce-scope module` — the nonce follows the SPIR-V content, so stages shared by several pipelines of one run stay
  identical to the driver (tests whether it reuses a stage compile across pipelines).
- `--glslang-args "-O"` — extra glslang options for `--from-glsl` / `--glsl` / `--glslang-time`.
- `loop-attr.mjs in.glsl out.glsl [dont_unroll|unroll] [--const-only]` — marks every loop of a dumped GLSL with a
  GL_EXT_control_flow_attributes attribute.
- Every result records `peak_private_mb`, the process's peak private bytes during that create (meaningful with
  `--jobs 1`); the largest island pipelines need ~20 GB.

Results of the first island baseline and A/B experiments: [BASELINE.md](BASELINE.md).
