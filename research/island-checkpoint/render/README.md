# Renderer checkpoint ? 1 November 2026

Verified engine/API changes are committed in `06ee8b65f`. The island still uses
the prepared analytic cave, with `CacheRenderProfile:false`. No experiment here
has been promoted. The 120 FPS / 8.333 ms target is **not achieved**.

## Resume safely

The user preview was last seen as PID 18056. Do not stop it implicitly. Coordinate
an isolated GPU lane before any timings; native tests and managed content workers
also cause contention. All research scripts run from the repository root.

1. Build the current native player and GSharp compiler. The fixed
   `sg_compile_project` API can now prewarm cold GS projects without Vulkan.
2. Run the tracked `tests/opaquedistance/run.mjs` regression against the
   selected build. It already passed perspective, ortho, resize, native/custom
   cutouts, HDR/depth/IDs, continuations and an 18 km translated/rotated camera,
   with zero validation errors. CPU-only precompile regression also passed.
3. Prepare a **fresh** immutable snapshot with
   `node tests/lighting/run.mjs resume --prepare-only --no-validation`.
   Set `SGPU_TEST_PLAYER` beforehand if selecting a private build.
4. Pass its printed path to either research runner using
   `--manifest=<path>`. `profile-opaque-ab.mjs` prepares only by default;
   add `--run` to prewarm and measure its eight arrival/cave, 1280/1080 cases.
   `profile-baseline.mjs` immediately measures three baseline profiles.
5. Use the tracked lighting harness's 720-frame `--accept` mode for final budget
   decisions, profiling OFF and validation OFF after correctness passes. It
   rejects player/native-test/managed-test contention and pins all binaries,
   compiler assemblies, scene settings and sources.

## Unmeasured opaque-distance island experiment

`opaque-distance-island.patch` is a reviewable patch only; **do not apply blindly**
if the terrain marcher has changed. It reads `Render.OpaqueDistance` into Terrain's
`tmax`. The march must also evaluate its final clamped endpoint, or a step that
crosses terrain just before the mesh bound could leave an edge hole. The A/B
runner generates this candidate only in an ignored copied fixture; baseline code
remains unchanged. Both use the same native binary/compiler and all island
features. The island A/B has **not run yet**.

The optional native API renders opaque meshes before traced accumulation, then
resolves with LOAD semantics. It has no duplicate geometry prepass. It reports
sbox-unit camera-ray distance, infinity for sky and continuation rays. Its focused
regression is tracked; source review found no current correctness blocker.

## Last trustworthy timings

Source `54eff0df6`, RTX A4500, driver 565.90, no competing player:

- 1280x768 cave entry, 720 frames, warm 240..719, profiler OFF: GPU median
  8.611 ms / p95 9.201 / p99 9.324; wall 8.635 / 9.253 / 9.494. Budget failed.
- Short profiler ON: 1080p arrival median 10.467 ms, Terrain 4.522 ms,
  Ocean 1.157, Prop .578, Sky.March .514, bloom .232.
- Short profiler ON: 1080p cave entry median 14.079 ms, Terrain 8.339 ms,
  Ocean 1.128, Sky.March .723, Prop .397, bloom .215.

Nested scene scopes must not be added to their children. GPU-time rows contain
latest-completed samples, not synchronous timestamps of the current wall frame.

The cave texture profile cache was slower (10.388 ms median versus analytic
8.177 in a matched short run); sampler hoisting did not establish a whole-frame
win. Do not repeat or enable it by default. Later traversal variant timings were
contaminated by a managed content worker (even though sampled idle); **do not use
those whole-frame results to select a winner**. Terrain's step/ray/analytic-normal
experiments and Ocean/Sky experiments are separate work, pending clean timing.
