# Performance evidence: asset completeness audit

On 2026-11-03, a new isolated runtime snapshot failed to resolve its relative glTF paths. The native scene loader left those meshes empty and emitted warnings, although the game could continue. Component texture/data paths use the project's assets-root fallback; scene glTF paths require files relative to the scene or an explicit absolute path. An assets-root argument alone did not repair this snapshot.

The subsequent CPU audit checked recorded native logs and every glTF path in the corresponding saved gallery plans. It found **eight affected material captures**, each missing the same 54 meshes, including the ocean grid, island props and remote vegetation. These were the two Ganymede views in each of `nonrepeating/{baseline,candidate, candidate-compact,candidate-packed}`. Their numerical history is retained below, qualified as experiments with missing scene assets:

| Material variant | Ganymede hover median / p95 | Ganymede foot median / p95 |
|---|---:|---:|
| Previous material | 13.715 / 14.739 ms | 11.273 / 12.056 ms |
| Initial replacement | 16.290 / 17.029 ms | 13.552 / 14.412 ms |
| Compact patch support | 15.753 / 16.472 ms | 12.886 / 13.539 ms |
| Packed channels | 15.419 / 16.139 ms | 12.470 / 13.388 ms |

These matched partial-scene results show the cost of those material variants in the recorded configuration. They do not establish complete-runtime frame time or the cost of the final combined geometry/material/cache changes. Terrain-only image observations remain useful within the captured views; absent objects, ocean coverage and their occlusion cannot be accepted from them. The interrupted `standalone-updated-20261103-145604` launch had the same defect and supplied no accepted runtime result.

The issue does **not** invalidate every older snapshot. The audit found no empty-glTF warnings in all eight lattice-normal profiles, twenty Sun lens comparisons, ten terrain-lighting comparisons, sixty earlier terrain-motion runtime logs, or the three terrain readback runs. Their saved scenes resolve all declared glTF files; older snapshots used existing absolute paths or retained their complete project directory. The earlier refinement/ocean-order captures likewise resolve their declared 53 or 54 meshes. Their documented timing and parity evidence retains its original scope and limitations. The synthetic compute/HDR fixtures are independent of this missing-model issue.

The corrected combined snapshot resolves all 54 glTF meshes and external buffer/image dependencies. Its separate asset audit found 327 file references, 98 unique files, and no missing files or undefined mesh/material names.

The first complete-scene profile of the integrated wide terrain, preparation cache and new materials was recorded from commit `16f938186` on 2026-11-03. On the RTX A4500 at 1600×900, each case ran 480 frames with 120 excluded as warmup, fixed 60 Hz simulation and frozen orbital tracks. Weather and waves remained animated. All four cases passed the glTF preflight and post-log guards, with zero native warnings/errors and correct final body/grounding state. Their final screenshots were inspected.

| Complete-scene view | GPU median / p95 | Near terrain draw, final window | Point preparation, final window |
|---|---:|---:|---:|
| Earth landing area | 30.9745 / 32.565 ms | 5.99562 ms | 0.14225 ms |
| Ganymede low hover | 17.217 / 17.925 ms | 5.53049 ms | 0.10787 ms |
| Mars on foot | 14.924 / 15.814 ms | 7.63387 ms | 0.13938 ms |
| Ganymede on foot | 15.0445 / 15.708 ms | 8.08113 ms | 0.10361 ms |

These timings include profiler instrumentation. Named scopes are inclusive and must not be summed; the final scope window covers frames 360–479, while medians cover all 360 measured frames. Earth's ocean draw ranged from 8.77 to 9.94 ms between the final two windows as waves evolved. These static captures do not establish motion stability or the 120 FPS target. The complete plan, source/binary hashes, timing samples and every profile window are under `tests/out/terrain-motion-current/fullscene-baseline/`.

A subsequent isolated experiment decoded each terrain cell once per vertex and reused its existing values, without changing topology, materials or GPU storage. Its six cache parity cases had exactly zero position/normal/span/weight errors and its Ganymede foot PNG was byte-identical. However, the matched GPU median changed only from 14.996 to 14.968 ms, while the final terrain draw scope changed from 8.11961 to 8.16278 ms. This provides no useful speedup beyond noise, so the candidate was not promoted. Its evidence remains under `tests/out/terrain-motion-current/decoded-cell/`.

A separate diagnostic kept the same vertex, ownership, discard and depth paths but replaced the near patch's final shading call with constant grey. Ganymede foot then measured 6.840 / 7.616 ms median / p95, with the patch draw at 0.39275 ms and point preparation at 0.10283 ms in the final window. All asset and source guards passed. This strongly directs further optimization toward terrain material/lighting rather than additional geometry preparation. The driver may eliminate unused normal/UV varying work when linking this simpler fragment shader, so the difference is attribution evidence, not a separately measured fragment-stage duration. The deliberately unshaded diagnostic is not a visual improvement or promotion candidate; its records are under `tests/out/terrain-motion-current/fragment-attribution/`.

The gallery runner now checks scene glTF dependencies before execution and rejects mesh-loading failures in the resulting log. A future benchmark must pass those checks before its timing is treated as complete-scene evidence. Preserve failed logs rather than silently replacing their recorded numbers.

Local asset-audit records are `tests/out/terrain-motion-current/timing-asset-audit.{mjs,json}` and `asset-audit.{mjs,json}`. Material logs and numerical comparisons remain under `tests/out/terrain-material/nonrepeating/`. The asset audit itself was CPU-only; the separately documented complete-scene baseline and rejected decoding experiment subsequently used the GPU.

## Terrain receiver component query (2026-11-03)

The generated terrain shader repeatedly resolved the same `PlanetBody` entity for individual material and lighting
properties. The accepted change reads one transient `PlanetSurfaceBody` value and reuses its exact fields within
the existing shading invocation. It changes no texture samples, arithmetic, component storage, simulation or update
stage. `HasOcean` and `HasVegetation` retain their actual property results, including false defaults for a missing
component. This is a local gameplay-shader refactor, not a compiler optimization layer.

Complete-asset Ganymede foot captures used the RTX A4500 at 1600x900, 480 frames with 120 excluded, fixed 60 Hz
simulation, frozen orbital tracks and normal animated weather/waves. The frozen source includes the ship lights
but predates the later ship render-interpolation change. Native asset/state/log guards passed throughout.

| Adjacent comparison | GPU median / p95 | Near terrain draw, final window |
|---|---:|---:|
| Intermediate style/tint-only query, reverse control | 14.768 / 15.567 ms | 7.85900 ms |
| Accepted material-and-lighting receiver query | 13.556 / 14.281 ms | 6.65301 ms |

The accepted query saved **1.212 ms (8.2%)** against its adjacent warmed control. Across all three complete profile
windows, the terrain draw fell from 7.861/7.926/7.859 ms to 6.589/6.692/6.653 ms. These scopes are inclusive and
must not be summed. The original baseline, intermediate query, accepted query and reverse controls all produced
byte-identical PNGs. The actual-source GPU accessor fixture also passed 38 bodies, six material styles and
invalid-handle defaults with zero mismatches or Vulkan validation errors. A reproducible preparation/optional GPU
runner is checked in at `tests/planetsurfacebody/run.mjs`.

Earlier runs measured the original source at 14.7315/14.588 ms and the intermediate query at 13.8005 ms. Unchanged
scopes subsequently became slower as well, so those older total-frame values must not be mixed with the later
pair or added into a cumulative improvement percentage. The adjacent control and consistent draw-scope reduction
support the accepted optimization. This single static view does not establish whole-game performance or 120 FPS;
combined Earth/Moon/Ganymede checks and moving-camera acceptance are separate.

A narrower diagnostic replaced only scanned material evaluation with the initialized constant material, retaining
position/normal reconstruction and lighting. It measured 9.1205 ms median and a 3.04964 ms final terrain draw,
versus roughly 8.1 ms for that draw in the original source. This identifies substantial material evaluation cost,
but changed roughness/albedo/normals can also affect lighting work. It is attribution evidence, not an independent
fragment-stage timer or an acceptable visual change. Both constant-material and earlier final-grey diagnostics
remain excluded from production. Frozen source hashes, all profile windows, parity results and comparison images
are under `tests/out/terrain-shading-current/`, summarized by `README.md` and `summary.json` there.

## Rejected zero-contribution ocean foam skip (2026-11-03)

An isolated candidate skipped foam noise and lighting only where the existing foam factor is exactly zero.
The actual-source GPU proof passed 524,288 cases with zero differing values, and all three complete-scene PNGs
were pixel-identical. Full-asset Earth day captures on the RTX A4500 at 1600x900 (480 frames, 120 excluded)
measured **30.2075 ms baseline, 30.2515 ms candidate, 30.288 ms reverse baseline** GPU medians. Corresponding
Ocean draw windows were 9.032/8.805/10.234 ms, 9.034/8.788/9.955 ms and 9.078/9.010/10.148 ms. The result did
not establish a useful repeatable improvement, so the candidate was rejected without changing production Ocean
code or adding a maintained test layer. Night/storm runs were unnecessary after this result. Frozen source,
proof results, native logs, profile windows and image comparisons remain locally under
`tests/out/terrain-motion-current/ocean-zero-foam/`; the candidate's cold startup took about 18.5 minutes.

## Near terrain sun shadows (2026-11-03)

Only near-patch entity 29 gains shadow casting; all planetary globes remain noncasting. Terrain receivers reuse
the native map with a project-local receiver-plane PCF filter. Each of the 36 gathered texels is compared against
its own plane depth, using the geometric raster plane before varying lighting/distance branches. The native
0.025 m depth bias and 0.035 m physical normal bias remain; other materials retain their existing filter. An earlier
constant-depth filter produced visible periodic acne on Earth and Moon and was rejected. No native shader or
exposure settings changed, and Ocean's generated GLSL/SPIR-V remained byte-identical.

The complete-asset RTX A4500 captures below used 1600x900, 480 frames with 120 excluded, fixed 60 Hz simulation,
frozen orbits, animated weather/waves, and no profiler or validation-layer overhead. Baseline and reverse-control
PNGs were byte-identical. Both sides include the accepted terrain receiver query and ship lights.

| View | Baseline median / p95 | Corrected shadows median / p95 | Reverse baseline median / p95 |
|---|---:|---:|---:|
| Earth landing area | 30.359 / 31.964 ms | 29.283 / 31.616 ms | 30.1795 / 31.833 ms |
| Ganymede on foot | 13.4185 / 14.110 ms | 14.2725 / 14.975 ms | 13.3745 / 14.136 ms |

This is a visual feature with a scene-dependent cost: Ganymede gains a legible wall-cast foreground shadow for
about 0.90 ms against the warmed reverse control. Earth is about 0.90 ms faster in this view; its new receiver also
reuses the prepared planet frame instead of the old repeated frame conversions. That explanation is an inference,
not an isolated timing measurement. These figures do not establish 120 FPS or a universal speedup.

The local approximation fades over `100..160 * min(1, Radius/1300)` metres, with no lower scale floor. Moon's
range is 27.27..43.63 m and Ganymede's is 41.30..66.08 m. Phobos and Deimos end at only 0.278 m and 0.156 m:
normal standing/ship views there retain existing planetary daylight/indirect lighting, rather than applying the
unchanged 180 m map across an entire tiny body. The transported uniform Sun is a local approximation during
unfolding, not physically exact global planetary terrain visibility. The low-Sun Moon test darkens most of its
foreground; weak airless indirect light and fixed exposure remain a presentation limitation. It was not used as
the attractive comparison or altered with an exposure override.

The final combined snapshot includes the accepted ship interpolation, receiver query and lights. Before promotion,
it differed from production only by the three intended shadow code files and entity 29's caster flag; integrated
production now matches the validated snapshot's code bytes and scene JSON exactly. Validation-enabled Ganymede
walking ran 961 render frames / 480 physics ticks; descent ran 2401 / 1200, both at 120 Hz render updates with
60 Hz physics and zero Vulkan validation errors. Recorded motion/contact sheets showed coherent terrain movement,
the projection transition and no periodic shadow stripes in these bounded routes. Recording/validation timings
are not performance evidence. Static performance runs only reported native error counts; they did not enable VVL.

The CPU oracle in `tests/terrainshadows/run.mjs` checks the analytic transform, gather ordering, reverse-Z
and body-scaled range; it does not execute the shader. Local source hashes, controls, images, validation logs and
videos are under `tests/out/terrain-shadow-current/`, with accepted captures in `corrected/`. The complete
motion-to-production source comparison is recorded in `integration-check.json`.
