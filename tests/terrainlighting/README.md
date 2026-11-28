# Cached terrain lighting

`PlanetTerrainLighting` stores neighbouring diffuse reflectance in RGB and cosine-weighted sky visibility in A. Terrain shading uses one lookup for broad ambient occlusion and a bounded, terrain-coloured sunlight bounce. Direct lighting is unchanged; night-time bounce is zero.

The active body's 256² cache reads completed detailed geography only. Baking is bounded to 4,096 texels per frame for sixteen frames, then the completed map fades in over 0.25 seconds. Twelve projected icosahedral directions use continuous tangent-length weighting; six horizon distances cover 0.004–0.128 body radii. Physical directions and radius-scaled distances work on tiny moons and remain independent of render projection or orbital translation. Sun motion never triggers a bake.

Body identity, geometry generation and relevant geometry/material configuration invalidate the cache. Incomplete, disabled or mismatched queries return neutral `(0,0,0,1)` without reading the map. `IndirectStrength=0` keeps a warm cache but bypasses its shading lookup; `Active=false` disables baking too.

Prepare with no GPU player, then run when the GPU lane is available:

```powershell
node tests/terrainlighting/run.mjs --prepare-only
node tests/terrainlighting/run.mjs --run
```

`SGPU_TEST_PLAYER` overrides the native player. `--case=flat`, `earth`, `home-authored`, `rock`, `tiny`, or `switch-config` runs one case. Outputs and source hashes are written under ignored `out/`.

The fixture uses the actual cache implementation and production material reflectance helper, with a small cached height source. It verifies completion before sampling, bounded slices, finite values, neutral fallbacks, incorrect-body rejection, material/source changes, disabling/re-enabling, concavity response and scale invariance. Its switch sequence must produce exactly five bakes; static cases must bake once. Direction probes cross poles, fixed-direction alignments, and the previous ±0.9 tangent-basis threshold. The authored-home case extracts the actual island height function and home-to-seabed transition.

The initial five-case GPU validation passed 131,072 samples with no Vulkan validation errors, invalid values or stale/partial reads. Flat visibility was exactly one; scaled rocky surfaces at radii 1,300 m and 2.25 m differed by at most 2.15e-6. Direct horizon evaluations differed by at most 0.00317 over ±1e-5 direction perturbations. The fixture's maximum bake dispatch was 0.04506 ms on an RTX A4500 with a 128² height source; this is not a full-scene performance measurement.

The tracked fixture also includes the authored-home case and an additional finer continuity measurement, which were CPU-prepared after those GPU captures. They still require the next coordinated GPU run.

## Full-scene measurements

The [asset-completeness audit](../../examples/island-gs/docs/performance-evidence.md) verified all 54 glTF paths in
this saved lighting project and found no empty-mesh warnings in its ten comparison logs. The later isolated
material experiments' missing-model problem does not apply to these measurements.

Matched ON/OFF captures on the RTX A4500 used the actual 2048² production geography map, 1600×900 output, 480 frames and 120 warmup frames. `IndirectStrength=0` disables the shading lookup while retaining the same cache bake. These are single paired runs, so small differences include ordinary timing variation.

| View | ON median / p95, ms | OFF median / p95, ms | Mean absolute RGB image difference, 0–255 |
| --- | ---: | ---: | ---: |
| Authored Earth island | 28.503 / 30.071 | 28.410 / 29.911 | 0.00980 |
| Mars low hover | 15.251 / 16.027 | 14.875 / 15.995 | 0.03551 |
| Ganymede low hover | 14.141 / 14.894 | 13.856 / 14.745 | 0.50801 |
| Mars grounded | 13.458 / 14.099 | 13.362 / 14.018 | 0.01945 |
| Ganymede grounded | 11.448 / 12.060 | 11.407 / 12.030 | 1.72303 |

Every final cache was ready, fully blended and matched the active body, with one completed bake. The open Earth/Mars views show only a small lighting change; this does not establish a substantial visual improvement there. The concave Ganymede ground view shows a more visible warm response on the darker slope while retaining the original ice texture. No lighting strength was increased for these comparisons. The measured intervals do not meet the 8.33 ms target for 120 FPS.

In the first 120-frame profile window, ON-cache bake dispatch maxima were 0.04915 ms on Earth, 0.06656 ms on Mars and 0.06554 ms on Ganymede. An OFF Ganymede run had a 0.60928 ms startup dispatch outlier. Once completed, zero-count dispatch scopes still cost about 0.0095–0.0106 ms. Startup GPU frame hitches of 82.9–124.4 ms occurred with both settings; existing terrain-height and biome bake scopes reached 25.8 ms and 17.3 ms respectively. This cache is not the main startup hitch, but the complete game still has startup hitches.

Evidence is under ignored [`../out/terrain-material/lighting-acceptance/`](../out/terrain-material/lighting-acceptance/): source hashes in `manifest.json`, timings and state in each case directory, `audit.json`, and per-view `*-diff.json`. [`run.mjs`](../out/terrain-material/lighting-acceptance/run.mjs) and [`run-foot.mjs`](../out/terrain-material/lighting-acceptance/run-foot.mjs) preserve the invocation. The frozen user-tested project exactly matched production terrain, ocean and cache shaders, including the original ice material; it predates the separate disabled sun-lens component. All six hover loads used the warm shader cache and took approximately 1.18 seconds, which is not a cold-compilation measurement.

These are static body bootstraps with frozen orbits, not a same-process interplanetary transfer or sustained traversal test. Full-scene transition hitches and moving-cache appearance remain separate acceptance checks. The focused fixture above verifies invalidation and neutral fallback across body/material/source changes.
