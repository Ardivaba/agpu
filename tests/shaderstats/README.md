# shaderstats — why a shader is slow, from the driver and back to G#

Per-pass GPU time (`SGPU_GPU_PROFILE=1`) tells you *which* program is slow. These tools tell you *why*: the NVIDIA
driver's own statistics for every pipeline (registers, spills, SASS size), the occupancy that follows from them, and a
liveness model of the optimised SPIR-V that says which G# call stack holds the registers.

## 1. Capture (engine: `SGPU_SHADER_STATS`)

`SGPU_SHADER_STATS=<file>` (src/core/shader_stats.c) enables `VK_KHR_pipeline_executable_properties`, creates every
pipeline with `VK_PIPELINE_CREATE_CAPTURE_STATISTICS_BIT_KHR` and appends one JSON line per pipeline: label + variant
(the component pass, as in the pipeline dump), the SPIR-V hash of each stage (same hash as `SGPU_PIPELINE_DUMP`),
creation feedback (`cache_hit`), compute `local_size`, and every statistic of every executable. Unset: one cached
`getenv`, the extension stays disabled. `SGPU_SHADER_STATS_IR=1` also asks for internal representations (NVIDIA
565.90 offers none).

NVIDIA reports per executable (`VS`, `FS`, `CS`): `Register Count`, `Binary Size` (bytes of SASS; /16 = instructions),
`Stack Size`, `Local Memory Size` (bytes per thread: spills and local arrays; the high 32 bits are garbage, use the low
word), `Input Count`, `Output Count` / `Output Colors`, `Shared Memory Size`. Statistics come back on a
`VkPipelineCache` / driver-disk-cache hit too, so a warm launch is enough.

## 2. Run + report

```bash
node build.mjs --no-copy --build-dir C:/w/stats-build
node tests/shaderstats/run.mjs --out OUT --build C:/w/stats-build --cache CACHE [--project DIR] [--gsc PATH] [--frames 600] [--dump]
node tests/shaderstats/report.mjs --stats OUT/stats.jsonl --profile OUT/player.log --build C:/w/stats-build --window all --markdown OUT/report.md
```

`run.mjs` runs the island (a private snapshot of `examples/island-gs`, or `--project`) headless at 1280x720 with
`SGPU_SHADER_STATS` + `SGPU_GPU_PROFILE` (and `SGPU_PIPELINE_DUMP` with `--dump`), then runs `report.mjs`. The report joins
profile scopes to pipelines (`mesh:C` -> `C.Draw*` mesh-forward FS, `shadow:` / `depth:` likewise, `kernel:` / `event:` ->
compute, `trace:C[i]` -> `C.OnRenderPixel`), names engine pipelines by SPIR-V, computes theoretical occupancy and ranks
by `ms x (1 - occupancy + 0.5 if spilling)`.

Occupancy model, Ampere GA10x (sm_86, RTX A4500: 56 SMs): 4 sub-partitions x 16384 registers and 12 warp slots each;
a warp allocates `ceil(regs/8)*8*32` registers. Fragment: `warps/SM = 4 * min(12, floor(16384 / (ceil(r/8)*8*32)))` —
168 regs = 12 warps (25 %), 128 = 16 (33 %), 96 = 20, 80 = 24, 64 = 32, <= 40 = 48. Compute also caps at 16 blocks/SM
(a 64-thread workgroup can never exceed 32 warps) and 100 KB shared memory.

## 3. Back to G#: `spvlive.mjs`

```bash
SGPU_SPIRV_OPT=<SPIRV-Tools>/spirv-opt.exe node tests/shaderstats/spvlive.mjs --glsl OUT/dump/glsl/<hash>.frag-O.glsl \
    --stage frag --keep prog.O.spv --markdown prog.live.md      # or: spvlive.mjs prog.O.spv
```

Compiles the dumped GLSL with `glslang -gV` (NonSemantic.Shader.DebugInfo: DebugScope / DebugInlinedAt / DebugLine,
which gsc's `#line` directives point at `.gs` files), optimises with `spirv-opt -O --max-id-bound=268435455` (glslang's
own `-O` silently gives up on Ocean-sized modules plus debug info), and runs SSA liveness over the inlined module:
32-bit components per live value (bools apart; pointers / images transparent; leftover Function variables live from
store to load). The report:

- **The peak, by call-stack frame** — at the highest-pressure instruction, every live value is assigned to the deepest
  frame of the peak's inlined call stack that also contains its definition: what each caller is holding while it calls
  inward, and which callee produced it (`Ocean_PrepareFrame:599 33` = 33 components returned by the PrepareFrame call
  at line 599, still live).
- live values at the peak by top-level call and by defining function, memoized (`_sgeval`) values at the peak and their
  register x instruction area, max / mean pressure while executing each G# function, the stack at each function's own
  peak, and the hottest `.gs` lines.

glslang `-gV` declares `SPV_KHR_relaxed_extended_instruction` (for its forward-referencing debug types), and
spirv-opt's scalar-replacement / mem2reg passes skip any module with an extension they do not list: the debug build
then keeps thousands of Function variables the shipped module does not have. spvlive drops that extension (writing
the forward-ref instructions as `OpExtInst`) and the `DebugDeclare` / `DebugValue` instructions before running
`spirv-opt -O --skip-validation`, so the analysed code is the shipped code with its scopes and lines. Fragment inputs,
uniform-buffer / push-constant loads and vectors built only from them cost nothing in the model (the driver re-reads
them at use), and the frame-decomposition lists the defining line and opcode of every held value.

The model is not the driver's allocator (it reorders, rematerialises and spills to a target of 128 / 168 / 255), but it
says where the pressure is and what holds it. Peaks on the island: Ocean 240 (driver 168 + 384 B spill), PlanetTerrainPatch
252 (168 + 160 B), Prop 182 (128 + 64 B).

## 4. A/B

- `variant.mjs IN.glsl OUT.spv [--memo off] [--loops dont_unroll] [--opt none|glslang|spirv-opt] [--stub FUNC] [--define X]`
  builds one shader variant from a dumped GLSL.
- `ab.mjs --cache CACHE --key KEY --label Ocean.Draw1 --scope mesh:Ocean --out DIR NAME=FILE.spv ... base` swaps that
  program's SPIR-V in the player's cache (KEY = `glsl.jsonl` "key"), runs the game, restores it, and prints registers,
  spills, SASS size and the program's GPU time. The first launch of a variant pays its cold driver compile (Ocean ~80-200 s).
- `pipelinebench` replays carry the stats when `SGPU_SHADER_STATS` is set (`"stats":{"FS":{...}}` per result).
- `SGPU_COMPILE_KEEP_O=1` (src/core/compile.c) keeps glslang's `-O` module even when it is larger (own cache keys).

## 5. Autotune (src/core/autotune.c)

For every `-O` stage, compile.c keeps the plain module (`<key>.spv`) and the spirv-opt one (`<key>.alt.spv`).
pipeline.c creates the pipeline from both (the -O one on a second thread), compares the FS / CS statistics and keeps
the cheaper one by

    cost = SASS instructions x max(1, W / warps) x (1 + 0.003 x local bytes per thread)     W = 24 frag, 16 compute

and caches the decision twice in `<cache>/autotune/`: exact (both module hashes + driver version + device) and
portable (the module pair only). Warm starts create only the winner; a game shipped with its `.sgpu/cache` uses the
portable decision on any other driver or GPU (`SGPU_AUTOTUNE_VERIFY=1` re-tunes those instead).

Modes (`SGPU_AUTOTUNE_MODE`):
- `background` (default): without a decision the pipeline is created from the old rule's module, as fast as with
  autotune off, and the other module is compiled on one low-priority thread with its own copy of the create infos and
  its own pipeline layout. The decision applies from the next launch (the winner is already in the VkPipelineCache).
  At exit the queue is dropped after the job in progress; `SGPU_AUTOTUNE_FINISH=1` drains it instead.
- `race`: create both now and keep the winner in this run (twice the cold driver time).

Reproducibility: the plain and -O modules compute the same values but not always bit for bit, and background mode
switches a program's module between a developer's early launches (old rule first, the winner once decided). Output can
therefore differ by an LSB in a few pixels until every decision has settled; two runs after that are byte-identical.
Image comparisons should run after one settling launch, with `SGPU_AUTOTUNE_MODE=race`, or with `SGPU_O_AUTOTUNE=0`.

Exports: run the packaging launch with `SGPU_AUTOTUNE_FINISH=1` (examples/ringgate/tools/package*.mjs do) so
`.sgpu/cache/autotune` ships complete; `node tests/shaderstats/tune-cache.mjs <cache>` lists the decisions.
`SGPU_O_AUTOTUNE=0` restores the old rule (-O only when smaller); `SGPU_AUTOTUNE_TRACE=1` logs every decision.

Calibration (island 720p, ae9a512e6, plain vs -O measured in the same session): -O wins where it removes instructions
at equal occupancy (Ocean 2.15 -> 1.69 ms, PlanetTerrainPatch 2.96 -> 2.62, TerrainRadiance.TraceRays 0.96 -> 0.88) and
loses where it costs an occupancy step even when it removes a small spill (Prop 96 regs + 64 B 0.69 ms vs 124 regs
0.92; PlanetBodiesDraw 168 + 64 B 0.41 vs 239 regs 0.49). One occupancy step outweighs 64 B of spill. Over the 25 pairs
that differ, the model's picks sum to 9.195 ms against 9.170 for the oracle, 10.108 all-plain and 9.613 all -O; it
mispredicts only pairs within 0.007 ms of each other.

## 6. What we learned (island, RTX A4500, driver 565.90)

- The driver snaps fragment shaders to 255 / 168 / 128 / 96... registers (8 / 12 / 16 / 20 warps) and spills the rest.
- UBO and push-constant operands cost no registers (constant bank). Readonly SSBO and `buffer_reference` loads do not
  rematerialise: a value loaded early is held until its last use (synthetic test: 54 regs -> 150 regs for 24 vec4).
- A runtime-selected UBO offset (`sgViewUnrolled ? 24u : 9u`) turns every field into an OpSelect or a dynamically
  indexed UBO read, which lives in registers again.
- Memoised values in traced programs become loop-carried phis across the draw loop and raise their register counts
  (Ocean.OnRenderPixel 168 -> 255); frame-level hoisting removes them.
- spirv-opt pass order does not matter once a module is inlined and SSA (-O, -Os, -O -O and a minimal inline +
  ssa-rewrite all give the driver the same 168 regs / 55k SASS on Ocean); what matters is plain vs inlined.

### Island validation (230dd6fc7 frame constants in the UBO, 720p, RTX A4500; 2-3 other players shared the GPU)

| | autotune | old rule (SGPU_O_AUTOTUNE=0) |
|---|---:|---:|
| PlanetTerrainPatch pixel | 2.52 / 2.58 ms (-O: 168 regs, 29.9k SASS) | 2.88 / 2.90 ms (plain: 167 regs, 34.5k) |
| Ocean pixel | 1.90 / 1.92 ms (-O: 168 regs + 16 B, 52.2k) | 2.22 / 2.22 ms (plain: 168, 59.7k) |
| TerrainRadiance.TraceRays | 0.43 / 0.44 ms (-O: 80 regs, 19.9k) | 0.53 / 0.53 ms (plain: 64, 36.8k) |
| Sky trace | 0.24 / 0.25 ms | 0.26 / 0.26 ms |
| sum of all profiled programs | 10.69 / 10.73 ms | 11.49 / 11.63 ms (-0.85 ms) |
| warm start: pipelines created | 208 (no races, decisions cached) | 208 |
| cold start: 155 pipelines, SPIR-V warm, no VkPipelineCache, NVIDIA disk cache off | 94.5 s (117 s launch) | 45.7 s (69 s launch) |

Validation layers: 0 errors in both modes. The 600-frame screenshots are byte-identical between modes (and between
repeats); at frame 120, 251 of 921,600 pixels differ by at most 8/255 (the old rule is deterministic run to run, so
those come from the -O modules' different floating-point code).

`remat.mjs` writes the synthetic register test behind the constant-bank finding.

### Cold start by mode (nanite 553189e61 + abd9967f7, 156 pipelines; SPIR-V warm, no VkPipelineCache, NVIDIA disk cache off)

| mode | pipeline creation | launch (30 frames) | decisions after the run |
|---|---:|---:|---|
| old rule (`SGPU_O_AUTOTUNE=0`) | 61.3 s | 84 s | - |
| `race` | 89.4 s | 115 s | all 158 |
| `background` (default) | 55.7 s | 84 s | 15 (the rest on later launches) |
| `background` + `SGPU_AUTOTUNE_FINISH=1` (export) | 56.3 s | 112 s | all 158 |
| shipped decisions (player's first launch) | 31.5-34.4 s | 50 s | (all, no tuning) |

Background decisions equal the race decisions for all 158 programs (52 -O, 106 plain).

## 7. Handover (register work on the island, 2026-11-05)

State on nanite 7cc524816: PlanetGlobeTerrain pixel 128 regs (16 warps), Ocean resolve 128 + 0 B, Prop 72 (28 warps).
Both remaining peaks (spvlive models: globe 137, ocean resolve 147) sit inside the traced GI reflection:
Gi.Reflection -> TerrainRadiance.TraceScene -> LeafRadiance (CloudShadow -> Fbm noise, an SH probe read, the
emitters) evaluated inside the march loop (loop state ~28 values), while the caller holds 58-66.

Done since (2026-11-05, second session):
1. TraceScene's leaf light is baked (a509b42b0): BakeLeaf writes LeafRadiance at each canopy cell's mid-crown into
   gi-leaf (256x256, every other frame) and the march reads LeafLightAt. Island noon/night look the same side by side.
   SASS: TraceRays 9328 -> 7912 instr, Ocean resolve 51784 -> 50376, PlanetGlobeTerrain 37576 -> 36192; registers stay at
   128 (the autotune's cap: the model peaks move, the driver count doesn't). BakeLeaf 0.01 ms.
2. gsc frame-invariant expressions (FuncEmitter.Hoist.cs), opt-in: project.json sgpu.gsharp.hoistExpressions or
   GSC_HOIST=1/0. Maximal pure subexpressions whose leaves are frame invariants (parameterless static calls, locals
   assigned once from one, their unwritten struct fields, constants) become sgx_<hash> frame slots; call sites are the
   macro sgx_<hash>(original), which loads the slot where frame constants are bound and is the original expression
   elsewhere (compute keeps per-thread semantics). Calls passing invariants (Weather.Read(), also partly written structs:
   e.Night = ... keeps the parameter, the other fields stay invariant) call specialized clones F_sgs (graphics only,
   SG_SPEC(clone, original)), including gs_callr_ resolved remotes (TraceScene). Slots go to the existing calls first,
   then hoists used in loops, then vectors. Deterministic. Measured on the island (race autotune, A/B alternated):
   Ocean resolve -224 SASS, PlanetGlobeTerrain -456, Grass forward -136 (0.28 -> 0.26 ms), Sky -160, Prop 64r+48B spill
   -> 72r no spill; but the Prelude kernels grow 6k -> 16-30k instr and cost +0.25 ms per frame in total (0.32 -> 0.58),
   so it ships off. Fixed alongside (always on): a local whose fields are written (var e = Weather.Read(); e.Night = 0)
   is no longer treated as Weather.Read() by InvariantCall (PlanetRadiance / globe / patch sun colour for other bodies).

Third session (2026-11-05):
- Two-phase Prelude (Unit.WritePrelude): sg_prelude fills the existing slots; sg_prelude2, a second Prelude dispatch
  the scheduler orders after it (it reads the window the first writes), computes the hoisted expressions with every
  phase-one call they name replaced by a load (sgfc_at_T), so each job is a few operations. Island, three alternated
  A/B pairs (hoist off vs on): phase one stays 0.31-0.45 ms, phase two adds 0.145-0.171 ms per frame (the extra
  dispatch per type, not the jobs); the pixel programs gain <= 1 % SASS (globe 36192 -> 35736) and their ms are inside
  the noise (frame pairs +0.38 / -0.37 / +1.05 ms under sharing). Decision: hoistExpressions stays off.
- Sun-colour fix check (Mars fixture, rvt's b1-mars view; base gsc vs fixed, home weather day and night): the frames
  look identical. That view never takes the changed path visibly; the fix is still the right semantics.
- Register cap: we set none. No maxrregcount-like option exists in our pipeline creation (pipeline.c / compile.c /
  autotune.c); the 128 comes from the driver for the -O module (PlanetGlobeTerrain -O: 128r + 32 B spill, plain: 156r
  no spill) and the autotune then prefers it by cost (16 warps vs 12).

Next: if hoisting is to pay, the phase-two dispatch has to go: run the hoist jobs in the same dispatch as phase one
(a global flag + spin on the slots they read, or evaluate them in the Frame stage's last kernel), or only hoist values
held across loops (HoistRank 2+) so the window stays small. The bigger register lever is still TraceScene's loop state
(~28 values) under Gi.Reflection: spvlive the globe/ocean -O modules after a509b42b0 to see where the peak moved.

How to measure (see the sections above): build a private player (`node build.mjs --no-copy --build-dir`), a
private gsc (`dotnet build tools/gsharp/gsc/gsc.csproj -c Release -p:OutputPath=...`), copy the island to a
snapshot (run.mjs --snapshot, or copy Code + junction models/textures), `SGPU_PIPELINE_DUMP_STUB=1 run.mjs --dump` for
a fast GLSL dump, spvlive.mjs on the dumped `<hash>.frag-O.glsl` (with SGPU_SPIRV_OPT) for the model, then one
run.mjs with `SGPU_AUTOTUNE_MODE=race` per variant for registers and timings, plus the north globe view
(tests/islandspaceflight/world-views.mjs north --prepare-only; copy the fixture without following its junctions).
One race-mode island launch segfaulted right after pipeline creation (not reproduced in three reruns).
