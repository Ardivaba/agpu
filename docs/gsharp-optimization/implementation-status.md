# Archived optimization attempt — removed at user request

**Current status (2 November 2026): the user requested removal of the optimization layer.** The compiler passes, native entry guards, constant-emission change, preflight/startup changes, timing additions and experimental tools from `7d66f92ac` have been removed. Gameplay HUD/terrain work and the independent mesh pixel-footprint correctness fix are retained. The compiler source is restored to the pre-optimizer baseline.

This document is historical research evidence, not an active implementation plan or a maintained optimizer. No major cold-start speedup was demonstrated. A direct baseline Terrain driver call took 262.95 seconds; recreating it with the same cache took 68.19 milliseconds. The candidate comparison was stopped at the user's request and provides no completed speedup result.

The sections below describe the now-reverted experiment and its historical checks.

The research baseline was committed and pushed as `85d79dac7` on `feature/island-spaceflight` before optimizer work. The subsequently reverted optimization implementation was committed as `7d66f92ac`. The original research document records the earlier snapshot.

## First implementation

- Component and buffer-length identifiers now use unsigned preprocessor literals instead of global constant declarations. Appending an unused type or buffer no longer changes unrelated SPIR-V merely by leaving unused constants in it. Referenced layout changes still invalidate artifacts. Alphabetical insertion that renumbers component types still invalidates artifacts: a stable registry has **not** been implemented.
- Graphics entry reachability guards remove unreachable generated GSharp functions before GLSL parsing. Validation still sees the original complete program, and unaudited native builders retain the old graph. Unsupported raw includes fall back conservatively.
- All component stages are assembled and compiled to SPIR-V before creating any component driver pipelines. A broken late component therefore fails before an expensive terrain/ocean driver warmup. The second phase reuses the SPIR-V cache.
- Standalone startup rejects logged module errors instead of launching a partial game and reporting success. Runtime error counts are included in the result record.
- Opt-in timing diagnostics distinguish cache lookup, compiler child process, pipeline setup, the exact Vulkan pipeline creation call and checkpoint persistence. Optional source dumps retain exact inputs without changing cache keys or compiler flags.
- A CPU-only A/B harness freezes a fixture, hashes compilers and artifacts, compares schemas/interfaces, and verifies warm-cache immutability. Its report explicitly does not claim GPU equivalence.

## Verified results

| Check | Result |
| --- | --- |
| Native build | Passed, isolated `optimization-build`; existing nested-comment warnings only |
| Component identity regression | Passed: unrelated appended type/buffer and unused buffer edits keep exact SPIR-V; used layout changes invalidate |
| Pipeline cache lifecycle | Passed mocked lifecycle, concurrency and restart regression |
| Full frozen island, old native/compiler vs candidate | 98/98 stages compile; schemas, inspected interfaces and capabilities agree |
| Same new native, old vs reachability-only compiler | **All 98 SPIR-V artifacts byte-identical** |
| GPU render parity | Bit-identical raw HDR, reverse-Z depth and entity IDs in the focused single/multi/capped and continuation fixtures |
| Preflight failure/repair | Broken late shader rejects startup before any component pipeline; repaired fixture executes both components cleanly |
| GPU GSharp player, interop, kernels and diagnostics | 41/41 checks passed, validation clean |
| Solar physical-scale audit | 192 checks across 32 bodies; catalogue, orbit metadata, scene and float32 orbit texture agree |

The full-project native change removes 1,814 SPIR-V instructions across 98 stages (about 0.30%). The reachability-only pass leaves final SPIR-V identical: glslang already removed those unreachable functions. It is a frontend/code-size improvement, **not a demonstrated solution to the long driver calls**.

Single-order frontend runs were approximately 32–36 seconds. They do not establish a speedup. No full-scene cold-driver improvement or 120 FPS claim follows from these checks.

Local evidence (ignored build output, not committed binaries):

- `tests/out/shaderoptimization/1793641825816-14404/result.json`
- `tests/out/shaderoptimization/1793642042835-13852/result.json`
- `tests/opaquedistance/out/pipeline-compare-1793641761333/result.json`
- `tests/componentpreflight/out/run-1793641912658-17008/`
- `tests/shaderidentity/out/run-1793641514030-18828/results.json`

The final default-off release candidate was also compared against the frozen reachability-only compiler with the same native DLL: **98/98 SPIR-V artifacts byte-identical**, matching schemas/interfaces and unchanged warm caches. Evidence: `tests/out/shaderoptimization/1793644332076-11876/result.json`. Cold frontend runs were 32.43/31.47 seconds and warm runs 0.755/0.760 seconds; these single-order results are not a measured speedup.

## Rejected experiment

Blanket glslang `-Os` and `-O` are not enabled. For the captured Ocean vertex stage they increased instructions from 9,825 to 29,177 / 28,027, artifact size from 164.6 KB to 560.1 / 537.1 KB, and compiler time from about 0.28 to 2.48 / 2.44 seconds. The Ocean pixel experiment spent 28–34 seconds and reported SPIRV-Tools ID overflow, despite returning exit code zero and an unoptimized artifact. The experimental harness now rejects error diagnostics even when the process returns zero.

Evidence: `tests/out/shaderoptimization-backend/1793642132035-15512/`.

## Experimental boolean specialization

Bounded specialization of immutable boolean parameters is available behind `sgpu.gsharp.specializeBooleans: true` in `project.json`. It is **off by default**, including in the island project. The option participates in the managed input hash; the native generated-source cache already hashes the entire project configuration. The default path avoids candidate analysis and the additional emission pass.

It retains all call arguments and original validation, limits cloning to 32 functions per component, four per method and 16,000 source operations, and falls back for assigned/ref/out parameters, user GLSL templates and opaque macro includes. All 24 compiler tests pass; compiler, CLI and analyzer build with no warnings or errors.

The initial full-island experiment reduced Terrain from 29,230 to 28,884 instructions and PlanetTerrain from 23,898 to 23,777, but grew Ocean pixel from 22,316 to 22,526 and the total from 610,310 to 610,926. Shared SkyRadiance and ProtectHome helpers acquired additional specialized definitions while their dynamic originals remained live. A future profitability model must account for **all live call patterns**, rather than counting only eliminated branches. No driver-speed improvement is claimed; this experiment is not enabled automatically.

The focused raw rendering comparison also passed for the always-enabled experimental build (`tests/opaquedistance/out/pipeline-compare-1793642905578`). The dedicated opt-in test against the final release candidate passed four frames of exact component state, HDR, depth and entity IDs, with independent assertions of five Next calls, five Tick calls and 24 value/effect checks per frame. Validation and runtime errors were zero. Evidence: `tests/booleanspecialization/out/run-1793643361342-19496/results.json`.

Persistent component IDs, whole-program typed/effect IR, cross-stage GPU reuse, pipeline parallelism changes and direct SPIR-V generation remain proposals, not delivered features.

## Follow-up visuals

After the optimizer checkpoint: hold-right-mouse celestial overview, coherent non-Earth relief across terrain representations, and a scale audit. The Moon already has radius **354.515307 m**, Earth **1,300 m**, ratio **0.27270408245**. This follows [JPL Earth's mean radius](https://ssd.jpl.nasa.gov/planets/phys_par.html) and [NASA's lunar mean radius](https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html). Do not enlarge it to improve discoverability.

Repository-wide managed build and formatting were attempted at the baseline checkpoint. Build was blocked by the missing compatible public native artifact manifest; format verification reported pre-existing repository-wide whitespace/line-ending issues. The isolated native/compiler checks above are the applicable validation evidence, not a claim that those broad checks pass.

The standard `SboxBuild test` command was also run with the GSharp test filter. Its concurrent test-project builds collided on shared Release output files. It additionally caught a missing explicit generic-collection import in the new tests (hidden by the small harness's implicit imports); that import was fixed. A serial run of the **real** `Sandbox.Test.Unit` project then passed all **24 GSharp tests**, with no failures or skips. Logs: `tests/out/hud-checkpoint/optimizer-sboxbuild-test.log` and `optimizer-unit-test.log`.

Operational limits: preflight adds a second assembly/cache-read sweep; it prevents wasted driver warmup on invalid programs, not the cold driver work for a valid shader. Artifact dumping performs durable file writes before per-stage timing starts, so artifact-enabled wall times are not pure compiler timings. Validation errors logged during final context destruction are counted as runtime errors and still fail the process, although the separate validation counter is sampled just before context destruction.
