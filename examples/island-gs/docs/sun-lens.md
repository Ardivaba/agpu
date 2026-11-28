# Sun lens

`WorldSunLens` is attached to entity 1 and enabled with **`SunFlareStrength: 0.3`**. The staggered five-tap implementation has passed GPU occlusion and visual checks. Its current cost remains material for the scene's 120-FPS target; optimization continues with the validated effect enabled. Set the strength to zero for the validated bypass. It adds a subtle short warm streak, small halo and two faint ghosts sourced by the physical Sun. Weather applies its contribution inside the existing screen pass; there is no additional fullscreen pass.

The new component holds strength and the cached Sun entity. It sorts after `WorldNavigationHud`, preserving all 28 existing native component type IDs and layouts. Native discovery confirmed Weather remains type 26 with a 64-byte replicated struct and no local struct; `WorldSunLens` is appended as type 28. Keeping this optional state separate avoids changing Weather's storage layout in every shader that reads the weather. This does not guarantee that every existing driver binary remains reusable.

Visibility uses the actual render camera and the same rigid Sun projection as distant celestial bodies. Five texel-centred source taps require stellar HDR and raw reverse-Z matching the Sun's analytic front surface within a small relative float tolerance. This rejects nearby opaque geometry and distant eclipsing bodies without relying on reconstructed scene depth: its reverse-Z floor limits reconstruction to approximately the near-plane distance divided by `1e-7`. This is about 500 km for the scene-file/fixture camera's 0.05 m near plane, and 127 km for the ship/walker camera's 0.5-inch near plane. Project-local wrappers expose existing renderer data; the effect remains authored in GSharp and changes no shared engine shader headers.

The existing view-correct cloud cache supplies transmission. Night, behind-camera and screen-edge cases suppress the effect. Because gas atmosphere composites after Weather, proximity to the active gas deck conservatively fades out the flare; its partial transition is subsequently attenuated by the volume. Five taps approximate partial disc visibility rather than integrate the Sun's full angular area.

Completed checks:

- Full GSharp and native full-project SPIR-V compilation passed without diagnostics.
- Native discovery verified every existing component ID and storage layout remains unchanged, and the new component has no screen hook.
- 424 float-depth/wrapper checks include a Sun at 1,000 km behind an opaque moon at 750 km, both beyond the old depth-reconstruction clamp.
- The [native HDR regression](../../../tests/sunlens/README.md) passed with no Vulkan validation errors, including bright near/far blockers, exact zero-strength bypass, cloud/night suppression and behind/offscreen sources. Entity IDs and depth remain bit-identical. The HDR decoder explicitly preserves infinity and NaN when checking for invalid pixels.
- A 49-position bright-blocker scan reduced the largest visibility step from 70.08% with the original cross to 20.04% with the staggered equal-weight pattern. Five samples still produce discrete coverage changes; continuous occlusion is not claimed.
- Five matched full-scene views at strength 0 and 0.3 passed and were visually reviewed: island daylight, Earth orbit, a Moon horizon, partial Earth occultation and the screen edge. The effect is restrained, with no broad image wash.

The initial implementation was measured with one paired run per view on RTX A4500 at 1600-by-900, using 480 frames and excluding 120 warmup frames. The post column is the mean of the three complete warmed `scene.post` profiling windows; it includes the whole post stage, not an isolated Weather timestamp.

| View | Frame median off/on (ms) | Post mean off/on (ms) | Post difference (ms) |
|---|---:|---:|---:|
| Island Sun | 18.604 / 19.506 | 0.619 / 1.264 | +0.645 |
| Earth orbit | 11.013 / 11.904 | 0.624 / 1.402 | +0.778 |
| Moon horizon | 12.128 / 12.299 | 0.589 / 0.931 | +0.342 |
| Partial Earth eclipse | 13.177 / 13.905 | 0.589 / 1.316 | +0.727 |
| Screen edge | 19.769 / 20.063 | 0.587 / 0.919 | +0.332 |

These are single pairs with profiling overhead and ordinary variation; none establishes a 120-FPS guarantee. The extra 0.33–0.78 ms is material for such a subtle effect. The subsequently validated reuse optimization below is now in production at the same strength. Moving-view cloud alignment and gas-volume appearance also remain follow-up checks.

The first cold full-scene capture took 1,298.6 seconds end to end (about 21.6 minutes), dominated by driver compilation. Subsequent warmed off captures took 18.5–23.1 seconds including all 480 rendered frames. At that checkpoint, adding the component caused broad SPIR-V churn despite stable IDs/layouts. The subsequent native change emits generated component IDs and array lengths as preprocessor constants, preventing unused additions from perturbing unrelated SPIR-V. Updating the native shader prefix itself still requires a one-time cache warmup. These totals are not shader-only compilation measurements.

Local evidence: `tests/out/terrain-material/sun-lens/staggered/{paired-timing,paired-images,launch-times}.json`, `views-on/`, `views-off/`, and `regression-final.log`; the original-pattern failure is `sun-lens/cross-regression-run.log`. Source/layout/CPU records remain in the parent Sun lens directory. The previously running lighting-only project was not edited during this work.

The subsequent [asset-completeness audit](performance-evidence.md) checked all twenty initial/optimized comparison logs and both saved scene configurations: no empty-glTF warnings, with all 54 mesh references resolved. These captures are separate from the later material snapshots that omitted their models.

The current implementation reuses the planet frame and cloud-view query within each Weather fragment invocation, resolves the Sun sphere in one component query, and rejects shape regions that cannot pass the existing contribution threshold before expensive evaluation. Nothing is retained across render cameras or frames. The original cloud fallback and five raw-depth/HDR source samples remain unchanged. The conservative support bound is 0.000189108 against the existing 0.0002 cutoff; two million CPU samples found no rejected visible contribution.

Validation on the cache-stable native build compared both implementations at strength 0.3. All 57 native fixture cases produced byte-identical enabled and disabled HDR hashes, with identical depth/entity targets and zero Vulkan validation errors. All five full-scene captures were pixel-identical. Component IDs, storage layouts and screen hooks remain unchanged.

| View | Frame median before/after (ms) | Post mean before/after (ms) | Post saving (ms) |
|---|---:|---:|---:|
| Island Sun | 19.298 / 19.127 | 1.255 / 0.996 | 0.259 |
| Earth orbit | 11.931 / 11.406 | 1.418 / 0.919 | 0.499 |
| Moon horizon | 12.197 / 12.057 | 0.938 / 0.774 | 0.164 |
| Partial Earth eclipse | 14.027 / 13.518 | 1.350 / 0.879 | 0.470 |
| Screen edge | 20.237 / 20.130 | 0.924 / 0.796 | 0.127 |

These are one paired capture per view with the same 1600-by-900, 480-frame/120-warmup protocol. Every paired median and p95 improved, but the measurements include the whole post stage and do not isolate the new flare's incremental cost over an optimized disabled run. They are neither sustained-performance proof nor a 120-FPS guarantee.

Only Weather.Screen changed SPIR-V; the other 106 of 107 programs were byte-identical. Textual source keys can still change through source-line metadata. The changed Weather pipeline compiled in 4.42 seconds; the unchanged Ocean forward pipeline was created from the existing cache in 1.46 seconds during that launch. Local evidence is in `tests/out/terrain-material/sun-lens/optimized/{program-results,layout-results,support-results,hdr-parity,paired-results}.json`, both regression logs and `views-{baseline,candidate}/`.
