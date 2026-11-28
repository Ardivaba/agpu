# Solar orbit regression

The fixture compiles the actual `SolarSystem.gs` and `PlanetBody.gs`. It omits terrain,
rendering and physics; an observer driver supplies controlled positions. It tests GPU
dispatch ordering and orbital motion against an independent double precision Kepler
solver, rather than comparing the interpolator with itself.

```powershell
node tests/solarorbits/solar.mjs --source tests/out/solar-system-work/project/Code --prepare-only
node tests/solarorbits/solar.mjs --source tests/out/solar-system-work/project/Code
```

`--prepare-only` never launches a player. GPU execution refuses to run while another
`sgpu-player` is open. `SGPU_TEST_PLAYER` can select a native build. After the staged
files move to the example, omit `--source` to test production source.

The scenarios cover all 32 bodies: startup, repeated rebases near Neptune's Galatea,
rebases near 1.265 m Deimos, zero time scale while rebasing, uint phase wrap, controller
pause/resume and omission/resumption of controller dispatches. Every scenario also
includes a static `OrbitIndex=-1` body. Zero-step motion, current-body publication,
finite coordinates, sun directions and static-body rebasing are checked. The omitted
dispatch case specifically catches replay of stale body motion after a controller stops.

On 2026-11-02 all seven GPU scenarios passed 6,656 body comparisons with no
validation errors, startup failures or publication-order mismatches. Maximum absolute
position error was 1.382 mm and maximum per-tick movement error was 1.420 mm. Individual
results are recorded in `tests/out/solar-orbits/results.json`. The legacy static
body check now uses a fixed split-coordinate oracle and fractional authored coordinates,
so it detects precision loss instead of duplicating the runtime's rebase arithmetic.

## Offline track format

`examples/island-gs/tools/bake-solar-orbits.mjs` reads the sourced JSON catalog
and writes `solar/orbits.bin` plus a directory/coordinate-basis manifest. The binary is
the standard RGBA32F DataTexture format: little endian int32 width/height followed by
four float32 channels per texel. Width is 2048.

Texel zero contains `(314159, version=1, bodyCount, cellSize=1024)`. Each body then has
two metadata texels: `(parentIndex, segmentStart, inversePeriodSeconds, sampleBits=13)`
and `(catalogId, radiusMetres, periodSeconds, reserved)`. A non-orbiting root has
`segmentStart=0`. Each periodic orbit has 8192 segments, each with five texels:

1. Integer sector coordinates at the segment start, encoded as exact float integers.
2. Residual start position in metres, normalized to `[-512,512)` per axis.
3. Endpoint displacement, computed in double precision before conversion to float.
4. Start tangent multiplied by segment duration.
5. End tangent multiplied by segment duration.

The GPU interpolates small displacements before adding sectors. Hierarchy composition
uses integer sector addition and normalized residuals. Rebasing changes integer origin
sectors directly, including far teleports; it never adds a huge displacement to a small
float residual. Each orbit keeps a pair of uint32 phase words, so slow outer orbits do
not stall when a float clock loses resolution. TimeScale is nonnegative; zero freezes
orbits while the floating origin remains active.

The controller writes only its own buffers at order -1000. PlanetBody reads its row and
updates its own fields at order -40, before observers and actors. `PreviousCenter` is
the old center rebased into the new origin; `CenterDelta` is the physical displacement
computed from split positions and excludes the rebase. `LinearVelocity` divides that
physical displacement by the simulation step. A stopped/stale controller produces zero
movement. Render-center history is independently maintained at render-frame cadence.
Static bodies also retain split absolute anchors; their fractional authored positions
survive far-origin round trips. An explicit edit to their `Center` property relocates the
anchor in the current local coordinate frame; it is not overwritten by the next tick.

These tracks are periodic two-body approximations with elements frozen at the catalog
epoch. They preserve real period ratios, planetary size ratios and selected moon orbits,
while the extra 0.02 planetary distance factor is an explicit travel/design choice.
They are not a numerical JPL ephemeris or a runtime N-body simulation.

## Full-project visual gallery

`gallery.mjs` captures the complete project without editing its source or scene. Startup poses inspect
the original island, Earth, solid-world terrain, Saturn's rings, gas giants, and Triton in front of Neptune. Body IDs,
positions, radii and axes come from the generated manifests. Typed `IslandShip` startup values use the actual
controller/camera; `IslandPlanet` selects its own frame. The camera retains its 4e10-inch far range.

```powershell
node tests/solarorbits/gallery.mjs --prepare-only
node tests/solarorbits/gallery.mjs
node tests/solarorbits/gallery.mjs --case saturnrings,neptune-triton
```

Preparation checks all 32 mappings, writable GSharp field types, finite orthonormal poses and native argument
support. It does not compile or launch anything. Native schema validation runs again at startup. Preview captures use
eight 960-by-540 frames with validation, screenshot, component dump and timings. These short captures establish
neither sustained performance nor image quality; successful images remain marked unreviewed until inspected.

Preparation also requires every declared glTF mesh to exist relative to the scene. Isolated project copies must
copy/link their models directory or retain valid absolute model paths: `--assets-root` is a component texture/data
fallback, not a scene-mesh fallback. Native empty-mesh warnings fail capture acceptance even if Vulkan reports
zero errors. This guard prevents incomplete scenes from being reported as complete-runtime performance tests.

Defaults are `tests/out/solar-system-work/project` and its sibling `cache`. Every case shares that cache.
`--project`, `--cache`, `--assets-root`, `--player`, `--tools` and `--out` accept paths; `--case` accepts a
comma-separated subset. Runs are sequential and refuse to start while another standalone player exists.
Repeat `--set-component 'entity:Type:Member=JSON'` for typed startup overrides, such as comparing a lighting
strength at zero and one without editing source or recompiling shaders. Overrides are recorded in each case's
arguments and applied after its standard bootstrap; the native component schema validates their types.
There is no automatic cold-compilation timeout; only explicit `--timeout-ms` imposes one. The output plan
records arguments and source/binary hashes. Per-case metadata records PID, progress, results and observer frame.
Source changes invalidate a capture. Saturn uses a 45-degree lit ring view; Neptune/Triton are framed horizontally.

Additional cases `moonorbit`, `moonsurface`, `marssurface`, `ganymedesurface` and `home-moon-overview` inspect the correctly scaled
Moon, low terrain views and the celestial overview from the island. The low views use oblique sunlight and
hover above the existing physical radius. `home-moon-overview` scripts held RMB through the real mouse-button
input path. `SGPU_GSC` can select an isolated compiler. Preparing a case is not a successful visual capture.

Optional Sun lens cases are `home-sun`, `earth-sun-orbit`, `moon-sun-horizon`, `earth-sun-eclipse` and
`home-sun-edge`. They use the physical Sun and original body radii, including a partial Earth occultation,
without changing the default gallery selection. Compare identical views with
`--set-component '1:WorldSunLens:SunFlareStrength=0'` and `=0.3`, sharing the same cache; use separate output
directories. Five full-scene visual pairs passed; the default effect remains disabled while its measured post cost is optimized.
The [HDR lens fixture](../sunlens/README.md) separately checks bright near/far blockers and discrete partial
coverage. Its five source samples approximate visibility; they do not establish continuous occlusion.

`moonfoot`, `titanfoot`, `europafoot`, `marsfoot` and `ganymedefoot` use the actual first-person `IslandPlayer`, rather than the ship's
cockpit. Typed startup state places feet at the mean radius on the same obliquely lit hemisphere, then the normal
gravity/grounding code settles them onto terrain. The normal 1.65-metre eye and a modest downward pitch reveal
foreground material detail. The ship stays parked on Earth with piloting off and no landing override.
These cases require at least 360 frames; use 600 frames and 240 warmup frames for the initial comparison:

```powershell
node tests/solarorbits/gallery.mjs --prepare-only --benchmark --project examples/island-gs --case moonfoot,titanfoot,europafoot --frames 600 --warmup 240
```

Final state must confirm the intended physical and observer body, grounded/placed walker, finite pose and
near-zero velocity. Requested eye/feet in the plan describe the initial mean-radius pose; the final component
dump records the actual settled terrain height. Metadata retains only the solar controller's identity, time scale,
readiness and rebase fields; its full orbital buffers remain in the original native state dump.

### Moving terrain and landing regression

For Mars and Ganymede, these cases retain original source and use typed startup values plus native input events.

| Case | What it exercises |
| --- | --- |
| `marsfoot-ship`, `ganymedefoot-ship` | Walker facing the exterior ship parked about eight metres away on the same body |
| `marsfoot-away`, `ganymedefoot-away` | Same nearby ship, walker facing away to isolate exterior trace cost |
| `marsland`, `ganymedeland` | Real F input at frame 120 after normal ship terrain clamping |
| `marswalk`, `ganymedewalk` | W for 240 frames, release and settle; checks displacement and grounding |
| `marsfly`, `ganymedefly` | Normal W-only low flight, without Shift, B or N |
| `marsdescent`, `ganymededescent` | Ctrl descent from partial projection through the surface blend |
| `mars-nburst`, `ganymede-nburst` | Separate inherited high-velocity/N-boost stress diagnostic |

The nearby ship matters because older foot cases park it on Earth and miss exterior rendering after landing.
F cases must pass actual slope and clearance rules. The current Mars site passes; the default Ganymede site
correctly rejects landing on its slope and remains a diagnostic, not a successful handoff case.
Walking needs 120 settling frames after W release: use 600/240 total/warmup. Flight requires 240 frames after
warmup, and descent requires 900: use 1200/120 for descent. `--live-orbits` retains the scene's real time scale
(currently 120), instead of freezing a timing run, and verifies it in final state.

```powershell
node tests/solarorbits/gallery.mjs --prepare-only --benchmark --project examples/island-gs --case marsfoot-ship,marsfoot-away --frames 600 --warmup 240
node tests/solarorbits/gallery.mjs --benchmark --live-orbits --project examples/island-gs --case marsfly,ganymedefly --frames 480 --warmup 2
node tests/solarorbits/gallery.mjs --benchmark --live-orbits --project examples/island-gs --case marsdescent,ganymededescent --frames 1200 --warmup 120
```

Use warmup 2 for transition diagnosis: the first two native GPU timestamps may be zero. Large warmups hide
early spikes; raw CSVs retain all rows. A pre-fix Mars W-only live-orbit run completed 480 frames with positive
GPU median 20.660 ms, p95 24.028 ms and maximum 32.631 ms, without reproducing the severe crash. Its warmup 1
configuration failed timing validation on the initial zero timestamp, so the subsequent Ganymede run did not
start and the complete gallery was not reported as passing.

`--record-motion` adds native video (from frame 90 for landing, otherwise from warmup). Metadata requires a
nonempty recording and records final body, bend, altitude and motion state. Encoding affects timings;
do not use recorded runs for headline performance. Recorded live-orbit descents were validated on GPU;
selected-frame review and timing evidence are recorded below. Live descent startup inherits the phase-zero
orbital velocity from the baked Hermite tangents, including parent tracks and the scene time scale.

`--terrain-route FILE` adds `<body>traverse` and `<body>entry` at a supplied sharp-terrain location.
The JSON contains `body`, three-component body-relative `direction` and tangent `heading`, the sampled
`surfaceHeight` in metres, and optional `cameraClearance` (default 6 m, allowed 4.5–30 m). For example:

```json
{"body":"Ganymede","direction":[-0.656533942,0.406717102,0.635251432],"heading":[-0.600576433,-0.791397541,-0.114008242],"surfaceHeight":7.062284482,"cameraClearance":6}
```

Traversal pulses ordinary W for 20 of every 30 frames after warmup; entry holds Ctrl from a scaled orbital
altitude. Both use the real controller, terrain collision and projection. No camera path, velocity or floor is
forced after startup. The initial clearance is not maintained over changing terrain. Use 1,620 total frames
and 120 warmup for a 25-second recording; results require traversal beyond 5 m, no boost and final Bend
below 0.05. This verifies movement and final state, not temporal quality by itself: review the video and
the actual-source terrain-motion oracle together. Recorded runs include encoder cost.

```powershell
node tests/solarorbits/gallery.mjs --benchmark --record-motion --project examples/island-gs --terrain-route route.json --case ganymedetraverse,ganymedeentry --frames 1620 --warmup 120
```

### Warmed timing and GPU pass profiles

Gallery preparation now checks that scene glTF files and their external dependencies resolve relative to the
scene, and execution rejects native mesh-loading failures. Component `--assets-root` resolution does not supply
missing relative scene meshes. The [2026-11-03 asset audit](../../examples/island-gs/docs/performance-evidence.md)
found eight later material captures missing 54 meshes; their timings remain partial-scene experiments. It found
no such warnings in the earlier ground/motion, normal, lighting or Sun lens evidence documented here.

`--benchmark` selects 1600-by-900, 480 frames, and 120 excluded warmup frames. `--width`, `--height`,
`--frames` and `--warmup` override these values; the original quick preview defaults are unchanged.
Timing runs disable validation unless `--validation` is given. Unless `--live-orbits` is supplied, they set the existing `SolarSystem.TimeScale`
to zero through startup state and verify it in the final component dump. This holds orbital tracks still,
so a stationary camera remains at the intended cloud/terrain altitude. Weather animation continues.
The plan records the override, resolution, validation state, source/binary hashes and full arguments.

```powershell
node tests/solarorbits/gallery.mjs --prepare-only --benchmark --project examples/island-gs --case homeground,moonsurface,titansurface,europasurface
node tests/solarorbits/gallery.mjs --benchmark --project examples/island-gs --case moonsurface --width 1600 --height 900 --frames 480 --warmup 120
node tests/solarorbits/gallery.mjs --profile --project examples/island-gs --case moonsurface
```

Benchmark reports separate GPU timestamp and frame wall-time median, p95, maximum and samples over the
8.333-ms budget. GPU rows contain the latest completed GPU frame and can repeat; they are not CPU frame
measurements. The tested interval does not establish sustained or whole-game 120 FPS. Compare a frozen
checkpoint and candidate with matching poses, binaries, settings and warmed cache; repeat in reverse order
before treating small timing differences as significant.

`--profile` enables native `SGPU_GPU_PROFILE` timestamps. Its report keeps complete 120-frame windows wholly
after warmup, with named scope mean GPU ms, calls/frame and maximum call ms. Scopes are inclusive and must
not be summed. Profile instrumentation adds overhead, so use the separate benchmark mode for headline timings.
The runner refuses occupied GPU lanes and has no default cold-compilation timeout in either mode.

### Current ground profile evidence (2026-11-03)

The body-fixed terrain, ocean/ship preparation changes and celestial-pass optimization were measured on the
RTX A4500 at 1600-by-900. These are instrumented GPU profiles: 480 frames, 120 excluded warmup frames,
360 measured samples, fixed 60-Hz simulation, frozen orbits and animated weather. Validation was disabled.
The matching Earth/Mars baseline and final runs have identical player/DLL hashes and startup poses.
Values below are **median / p95 GPU milliseconds**; they are single sequential intervals, not an ABBA repeat.

| Case | Before this checkpoint | Current |
| --- | ---: | ---: |
| `homeground` | 42.276 / 44.147 | 35.150 / 36.882 |
| `marssurface` | 21.828 / 22.682 | 15.473 / 16.361 |
| `ganymedesurface` | No matching hover baseline | 14.693 / 15.482 |

Matched median GPU time fell 16.9% on Earth and 29.1% on Mars. Every measured sample still exceeded
8.333 ms, so the 120-FPS target remains unmet. Ganymede's earlier on-foot cases have different cameras and
are not a valid before/after comparison. Evidence is under `tests/out/terrain-motion/` in
`baseline-earth`, `baseline-mars-hover` and `final-profile`; each includes plans, hashes, state, captures and raw timings.

The intermediate `candidate-profile` isolates the later celestial-pass change. Its medians were
38.098, 17.021 and 16.099 ms for these same three cases. The final primary celestial-pass means in the last
120-frame window fell from 4.824 to 1.863 ms on Earth, 3.454 to 1.458 ms on Mars and 3.430 to 1.482 ms on
Ganymede. The three intermediate/final PNG files are byte-identical. This establishes captured-image parity
for those views, not all planetary viewpoints or every rendering buffer. The final Earth's ocean draw still
costs 16.149 ms; Mars's near terrain and ship trace cost 3.914 and 3.192 ms. Scope timings are inclusive.

The required repository checks were attempted with the local .NET 10.0.403 SDK. Developer build stopped
because no compatible public native-artifact manifest was found among 128 commits. Eight test shards failed
on concurrent DLL write locks; the remaining Integration shard logged 2,119 passed tests before a native
`SourceEnginePreInit` access violation (`0xC0000005`). Format verification reported 574 whitespace and
3,241 line-ending diagnostics across 13 pre-existing engine files. It made no rewrites, and the checks left
tracked source status unchanged. Logs and structured details are in `repo-checks/summary.json` under the same
terrain-motion output root. These incomplete repository checks are separate from the native GPU regressions.

### Final movement, space and ring acceptance (2026-11-03)

The final ordinary flight cases used W only, live orbital time scale 120, 1600-by-900, 480 frames and just two
excluded startup rows. Mars measured 14.418 / 15.177 ms median / p95 GPU time; Ganymede measured
13.615 / 14.598 ms. Maximums of 80.589 / 90.291 ms were early startup spikes rather than a sustained
near-ground collapse. Both finished on the correct body with Bend zero and normal speed. The artifacts are
`final-flight` under `tests/out/terrain-motion/`. These intervals do not meet the stable 120-FPS target.

The recorded descent cases used live orbits, 1200 frames and 120 warmup frames. The first Ganymede attempt
was an invalid stationary-in-space fixture: it started at 474.945 m, above the 412.996 m orbital-carry band,
with zero inherited orbital velocity while the moon moved roughly 260 m/s. It consequently missed the moon;
the original failed state and video remain in `final-descent`, alongside `warmup-orbit-diagnosis.json`.
The corrected fixture obtains the exact initial tangent velocity from the project's baked orbit table,
sums parent-track contributions and initializes `OrbitalVelocity`, leaving thrust velocity zero. No gameplay
physics was changed for this correction.

Both corrected descents passed in `final-descent-comoving`, ending with Bend zero and mean-radius altitudes
of 17.29 m on Mars and 4.97 m on Ganymede. Recording-enabled GPU medians / p95 were 13.447 / 15.899 ms and
13.303 / 15.937 ms respectively; encoding overhead qualifies these separately from unrecorded benchmarks.
Each recording contains 1079 frames with no recorder drops. Labelled contact sheets at 1, 5, 9, 13 and 17
seconds are in that directory's `frames/` folder. The reviewed stills preserve visible terrain through entry,
but distant terrain remains visibly angular; selected stills alone cannot establish temporal quality at every
location. The numerical mesh-motion fixture separately records remaining discrete LOD handoff jumps.

The matched `moonorbit` benchmark compared frozen commit `263da8246` with the final project at
1600-by-900, 480/120 frames and the same player/cache. Median / p95 fell from 14.736 / 15.366 ms to
11.279 / 12.119 ms (`baseline-space`, `final-space`). This view showed no regression from the greater
inactive-globe vertex count; it is one sequential comparison, not a whole-space performance guarantee.

The eight-frame 960-by-540 Saturn-ring check compared the frozen terrain candidate against the final
project with validation enabled. `PlanetBodiesDraw.gs` was the only changed GSharp source. Captures in
`rings-before` and `rings-after` are byte-identical PNGs (SHA256
`82f6a02018a86e46acc64cb53b18200dbe477fe7916734a582b28698526b17a2`), covering the ring guards in this
view. This is visual parity evidence, not a timing measurement. All final movement/space/ring native runs
completed without reported native or Vulkan validation errors; timed runs had validation disabled.

### Terrain lighting and descent follow-up (2026-11-03)

The frozen `terrain-material/lighting-cache/project` includes the refined terrain geometry and normal
filter, indexed ocean, original ice material, and cached terrain lighting. Its seven relevant terrain/ocean
sources match production byte-for-byte. The ordered native build and shared shader cache were used for
all comparisons; the optional sun flare is absent from this snapshot. Full-scene lighting ON/OFF costs
and image differences are recorded in [the lighting regression](../terrainlighting/README.md).

Unrecorded descents with live orbital time scale 120 ran at 1600-by-900 for 1,200 frames, excluding the
first 120 rows. The existing input sequence moves the ship through the automatic projection transition:

| Case | GPU median / p95 / maximum | Final mean-radius altitude | Final Bend |
| --- | --- | --- | --- |
| Mars descent | 13.2165 / 14.919 / 16.708 ms | 17.2905 m | 0 |
| Ganymede descent | 11.986 / 13.913 / 16.162 ms | 4.9668 m | 0 |

Both completed on the intended body with finite state and no reported native errors. Validation and
video recording were disabled for these timing runs. These measured intervals did not reproduce the
severe near-ground slowdown, but do not meet the stable 120-FPS target. The final Ganymede still retains
visible foreground ice detail; some distant ridge shading remains incorrect, as diagnosed below.
Final screenshots and numerical state checks alone do not establish motion quality throughout descent.
The separate terrain-motion fixture measures LOD continuity. Plans, final states, images and all raw
timings are in `tests/out/terrain-refinement/lighting-motion/`.

A subsequent unchanged-shader readback reproduced the Ganymede hover PNG exactly. Five dark ridge
probes all had valid patch/globe entity IDs and nonzero depth, excluding coverage holes at those samples.
Depth-reconstructed physical face normals had positive Sun cosines of 0.277-0.693 despite HDR values
around 0.004-0.006. Reconstructed footprints put three probes beyond the material-detail cutoff.
Adjacent pixels at `(1040,320)` and `(1046,320)` had nearly equal geometric Sun cosines but red HDR of
0.15027 and 0.00533; resolved material albedo variation cannot account for that difference. This supports
a coarse cached-normal versus displayed-mesh mismatch. Capturing shader normals and actual quad
derivatives remains necessary to exclude primitive-helper differences in the reconstruction. A
mesh-derived normal candidate is being prepared
in isolation; it has not replaced the production normal path. Raw targets, camera state and reconstruction
are saved under `tests/out/terrain-readback/captures/ganymedesurface/`.

### Gas-giant review cases and current rendering

Each of `jupiter`, `saturn`, `uranus` and `neptune` has three explicit cases; the default preview list is unchanged:

| Case suffix | View | Review target |
| --- | --- | --- |
| `-orbit` | Lit hemisphere at 3.5 body radii | Palette, varied belts, storms and cloud relief |
| `-entry` | Oblique descent at 30 cloud scales above mean radius | Midpoint of the orbital-to-volume fade |
| `-clouds` | Tangent view at 1.25 cloud scales | Upper-deck fly-through, depth clipping and local detail |

`jupiter-deep` places the camera three cloud scales below the mean radius; `neptune-night` inspects the
upper deck on the dark hemisphere. `saturnrings` remains the oblique ring view. The cloud scale is
`clamp(radius * 0.0025, 0.0001, 45)` metres; preparation checks the production declaration and records each
view's altitude, sunlight angle and expected active body. These cases require the actual gas component.

```powershell
node tests/solarorbits/gallery.mjs --prepare-only --project examples/island-gs --case jupiter-entry,saturn-entry,uranus-entry,neptune-entry
node tests/solarorbits/gallery.mjs --benchmark --project examples/island-gs --case jupiter-clouds,saturn-clouds,uranus-clouds,neptune-clouds
```

`PlanetGasSurface` uses the body's axis, seed and weather clock for continuous spherical jets and vortices.
The orbital shader uses at most six filtered noise evaluations. Its styles distinguish Jupiter's red storm
and contrasting belts, Saturn's paler bands and north-polar hexagon, Uranus's subdued cyan haze, and Neptune's
darker vortices with bright companion clouds. The visual references are NASA's
[Jupiter](https://science.nasa.gov/jupiter/jupiter-facts/),
[Saturn](https://science.nasa.gov/saturn/facts/),
[Uranus](https://science.nasa.gov/uranus/facts/) and
[Neptune](https://science.nasa.gov/neptune/neptune-facts/) descriptions; palettes, speeds and layer thicknesses
are artistic choices at the game's miniature scale.

Near the active gas giant, a depth-clipped screen pass integrates three cloud layers and deep fog in at most
ten samples, with two noise evaluations per sample and early exit at low transmittance. Explicit ray-cone
filtering avoids derivatives inside that loop. The orbital sphere fades continuously and stops occluding
the interior; the ship has no solid-sphere collision there. Scene depth keeps the cockpit and nearer objects
visible. Gaussian falloffs use explicit signed squares because GLSL `pow` is undefined for negative bases.

This is a bounded visual approximation: cloud decks are expanded for flight, long unresolved tails become
opaque fog, and only the active giant receives the near volume. It does not simulate pressure, fluid dynamics
or cloud self-shadow rays. The broad orbital atmosphere remains under the cloud fade. Prepared views and
CPU compilation are not evidence of visual quality or GPU performance; capture review and timing remain separate.

`node tests/solarorbits/scale.mjs` checks all 32 body radii independently against the catalogue's physical
mean radii and the preserved 1,300 m Earth. It verifies scene properties, orbit metadata and float32 texture
metadata, the five-moon cap, and Earth's/Mars's moon counts. The Moon must remain 354.515307 m in radius
(0.27270408245 Earth radii); compressed interplanetary travel distances do not alter body sizes.
