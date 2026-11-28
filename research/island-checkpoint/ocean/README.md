# Unfinished exact shader optimization experiments

Saved on 2026-11-01 at the user's shutdown checkpoint. **None of these patches is applied to production.** They preserve work for later evaluation, not accepted improvements. Base island source was commit `54eff0df6`, with `CaveShelter.CacheRenderProfile=false`.

## Source patches

- `ocean-zero.patch`: skip swash evaluation when its wave-scale weight is exactly zero; skip foam noise/lighting when all corresponding weights are zero; skip fine foam noise at its zero distance weight. No wave resolution, geometry, lighting or foam-pattern reduction.
- `sky-zero.patch`: skip cloud light-march noise outside the cloud layer when density is exactly zero; skip the lightning noise contribution when lightning is zero.
- `weather-endpoints.patch`: avoid evaluating the unused day or night lighting path at exact `Env.Night` endpoints. Intermediate transition values retain both original paths. Changes only `Light.SkyRadiance` and `Light.SkyIrradiance`.
- `sky-opaque-depth.patch`: let `Sky.DrawSky` reject pixels already covered by opaque geometry using the new `Render.OpaqueDistance` API. Requires the corresponding compiler/native API checkpoint. Keep separate from the other sky experiment until measured.

The patches contain source only and can be inspected with `git apply --stat <patch>`. Apply to an isolated checkout or fixture after `git apply --check <patch>`; do not apply blindly to changed production source. The two Sky patches change separate methods.

## Evidence and limits

The ocean experiment completed a 1080p arrival ABBA run, 360 frames per run with the first 240 excluded. Ocean pass means were reference **1.18587 / 1.19842 ms**, candidate **1.17065 / 1.14437 ms**. The average difference was only **0.03464 ms (2.9%)**. Whole-frame medians were reference 10.5665 / 10.5865 ms and candidate 10.393 / 10.3785 ms, but unrelated scopes also drifted; **do not attribute that whole-frame difference to this patch**. Root explicitly left it isolated pending stronger repeated evidence.

Matched 1280x768 clear-day, automatic-weather and moonlit-wake images completed with Vulkan validation zero. RGB byte RMS differences were 0.00661 / 0.00900 / 0.00602 respectively; more than 99.995% of channels were identical. Maximum individual channel differences were 2 / 8 / 4. The initially named `storm` image was actually automatic weather (key4); it is **not storm coverage**. Storm is key3. These image checks do not establish a frame-budget win.

Sky cloud gates, combined cloud plus Weather endpoint gates, and the separate opaque-depth Sky guard all passed CPU GSharp and native shader precompilation. **They have not had island GPU equivalence captures or timing comparisons.** The renderer agent separately validated the underlying opaque-depth API, including cutouts, orthographic projection, resize, continuation infinity and a distant rotated case; that does not replace an island check of this patch.

Later terrain baseline/step/ray/combined timing assistance was provisional and contaminated by a concurrent managed Engine worker. Unchanged short passes inflated several-fold in the last run. No traversal winner was selected. Those runs were **cave-entry View7**, not interior View8. Do not combine their numbers with the ocean ABBA or call them clean acceptance.

## Resume

1. Keep the current production scene and all assets unchanged. Prepare identical isolated fixtures using the existing `tests/lighting/run.mjs --prepare-only` workflow, then apply candidate patches only to copies of `Code`.
2. Pin the same player, DLL, compiler, assets and source snapshot for every comparison. Re-precompile both controls and candidates after compiler/API changes. Last source-only candidate compiler hash was `f0ed6c728b29e0fe0e45ce0e69d48a8dc722586a99cbca7daf2047d35a24e7ff`; the early ocean runs used the preceding compiler. Do not mix those binaries within a pair.
3. Coordinate the sole GPU lane with the root/render agent. The user's preview became active again at the checkpoint. Do not start timing while it or managed engine/content workers are running. Never stop the user's preview without coordination.
4. Prioritize the larger opaque-depth and analytic cave-normal candidates first. For this work, compare baseline / cloud-gates / cloud-plus-endpoints in a symmetric order, retaining named pass timings as well as GPU and wall distributions. Existing exploratory runner parameters were 1920x1080 arrival, 360 frames, warmup240; final acceptance needs the longer existing profiler-off harness.
5. Before promotion, compare clear daylight, true storm (key3), settled night (N or `Weather.StartAtNight`) and an intermediate night transition. Check water foam and wakes, cloud silhouettes, terrain/prop lighting and bloom. The opaque Sky guard additionally needs foliage/cutout and grove views. Cave-entry is View7; cave-interior is View8.
6. Keep only repeatable wins with visual/numerical equivalence. No 120 FPS or AAA parity claim is supported by these unfinished experiments. The earlier small ocean gain may reasonably be rejected as insufficient.

Large ignored outputs under `tests/lighting/out/{ocean-zero,sky-zero,sky-depth,traversal-priority}` may still exist locally, but they are not required source artifacts and are deliberately excluded from this checkpoint.
