# Tidewatch Landing (GPU#)

A tropical island running on A&GPU's native Vulkan renderer, with gameplay and rendering written in GPU# (`.gs`).
The visual target is a cohesive, stylised pirate island: readable silhouettes, warm coral sand, turquoise shallows,
deep ocean, lush vegetation and sculpted clouds. Tidewatch Landing gives that setting a deliberate arrival pier,
sheltered camp, coastal groves, shelter props and a worn route to an inland lookout. This project does not yet establish visual
parity with Sea of Thieves.

## Current terrain architecture (2026-11-03)

All 27 solid worlds use the shared displaced raster terrain pipeline. Each body owns a 512-by-512
persistent octahedral height/biome cache. The observed body also uses a 2051-by-2051 map, whose guarded
interior has exactly 2048 intervals. This aligns its sample nodes with the 128-by-128 globe grid and the
near mesh. The active map occupies about 64.2 MiB and is reused between bodies. It rebuilds only when the
body or its configuration changes, then blends from the persistent cache over 0.25 seconds before physics.
Earth retains its authored 2048-square island tile, vegetation, ocean, pier and placed props; the former
raymarched ground entry point is no longer scheduled.

Geometry samples are fixed in body coordinates; the observer frame only projects them. Nonhome terrain
uses four nested grids of 256, 140, 80 and 52 cells per side, starting at one sixteenth of a globe cell, exactly
one detailed-cache interval. The authored home uses the same renderer with two additional 36/32-cell levels
and a finer starting spacing of one sixty-fourth of a globe cell, comparable to its 0.31-metre island tile.
Both layouts end at half-globe-cell spacing and replace complete globe cells. Four mirrored chart
representatives cover the atlas seams, with exactly one owner in overlapping regions.

Only each representative's clipped rectangle is packed into the vertex stream. Their combined area fits
within one square per level, avoiding four full copies of the wider grids. The patch reserves 579,360
independent triangle vertices and 98,968 intrinsic point slots before ownership/view rejection. Each globe
uses 98,304 vertices. These are allocation counts, not a claim that all triangles are visible or that the
new complete scene is faster.

`WorldTerrainPatchCache` prepares each used point's heights, stitched normal and normal footprint once per
frame. Triangle corners reuse those values. Fine points and parent endpoints are projected separately in
the draw hook, preserving the nonlinear flat/rolled transition and alternate shadow views. A frame/body
stamp rejects stale results; disabled or unavailable preparation falls back to the direct path. Six focused
actual-field GPU cases matched direct positions, normals and footprints exactly, including atlas edges,
corners, authored home, tiny bodies and the disabled-cache path.

Windows snap by two level cells. A narrow transition moves samples absent from the parent grid toward the
exact parent triangle before ownership changes. Parent samples and interior points stay fixed; every
shared edge remains exact. This still changes the distant approximation as the observer moves. Near-body
physics intersects the same finest cache-node triangle; authored home height and object placement keep
their existing path. The projection of a triangle approximates a curved surface, so physical and
rendered intersections are not claimed bit-identical in every projection.

The earlier smooth sine-field regression missed large motion on sharp authored fissures: actual Ganymede
samples changed 19 cm only 2-4 m away and several metres in the visible middle distance. The new validation
uses the actual geological equations, actual cache sampling, and fixed physical ground locations. Against
`16f938186`, all sixteen fixed/moving-projection GPU runs passed: sampled heights were constant with frozen
projection inside 80 m at five nonhome sites and 35 m at three authored home sites. Moving projection added
at most 0.733 mm of variation. Nonhome render/physics disagreement stayed within 1.287 cm across the three
projection modes, and home disagreement with live analytic `Isl.Height` collision stayed within 3.101 mm.
The previous seven-ring source fails the same near-motion assertion with 5.753 m of variation at the fixed
Ganymede fissure location. All native runs had zero Vulkan validation errors; eight earlier ownership/seam
cases also passed with exact parent edges.

Distant limitations remain: Ganymede's first transitions began 125-162 m away and a sharp fissure still
changed 2.264 m there. The traversal fissure's outer transition changed 12.75 m across 187-265 m, so this
is not a subpixel guarantee. Earth's approach feature changed about 30 cm at 48-59 m. The actual-controller
Ganymede traverse and entry completed their 25-second recordings with correct final state and no native
errors; the traverse covered 185 m and ended 22.9 m above the surface, rather than maintaining a constant
6 m clearance. Sampled frames showed coherent nearby terrain; this does not rule out all distant morph.
Complete-scene timings are recorded in [performance evidence](docs/performance-evidence.md); this does not establish
stable 120 FPS or zero deformation at every distance.
See the [actual-geology motion test](../../tests/terraingeologymotion/README.md) and
[ownership/seam test](../../tests/terrainpatch/README.md). Intrinsic cache evidence is saved under
`tests/out/terrain-motion-current/point-cache`.


Nonvegetated surfaces use independent repeating scans with 6-metre rock and 8-metre ice base patches.
Body-fixed hex patches vary orientation, offset and scale; continuous compact blend weights skip negligible
patches. Bright exposed ice, darker rough regolith and fracture staining follow the existing geological masks,
while basalt and Titan organics retain their material families. Dust uses 1.25-metre grain plus a 0.18-metre
close layer. Neither geological scan sampler moves UVs inward with the camera's footprint.
`WorldTerrainMaterials` supplies the extracted CC0 textures without changing Terrain's storage layout.
The packed cliff surface retains colour, roughness, height and occlusion farther away while its normal map is
sampled only where needed. The island's ground uses this same material path (its scans are every land's). See [terrain materials, assets
and validation](docs/terrain-materials.md); final combined runtime cost remains pending.

Near the active body, coarse terrain shading now interpolates normals from the six incident displaced lattice
triangles, blended across the same parent transition as geometry. This removes the proven false dark wedges
caused by differentiating a different surface with a sparse wide stencil. Fine samples retain the previous
equations; GPU differences stay below `1e-6` in the [normal regression](../../tests/terrainnormals/README.md).
Inactive/distant bodies retain their previous path. Original scanned materials remain intact. Matched Ganymede
readbacks preserve every depth/entity value while correcting the false shading; four static profile pairs show
maintained rendering cost. See [normal validation and limitations](docs/terrain-normals.md). This shading change
does not establish stable geometry under moving LOD transitions or solve material repetition.

`PlanetTerrainLighting` adds a 256-square active-body cache of broad sky visibility and nearby diffuse reflectance.
It builds sixteen bounded slices from ready cached heights, publishes only the complete result, and fades in over
0.25 seconds. Shading uses one lookup for indirect occlusion and a bounded terrain-coloured sunlight bounce.
Direct sunlight is unchanged; night-side bounce is zero. `IndirectStrength=0` provides a warm-cache comparison,
while `Active=false` disables baking. This is an approximation, not path-traced global illumination. Focused GPU
lifecycle and numerical tests pass; full-scene lighting appearance and performance remain under review.

The `WorldSunLens` effect is enabled at `SunFlareStrength = 0.3` and reuses Weather's existing screen pass.
It compares raw depth against the physical Sun surface and includes cloud, night and screen-edge gates.
GPU occlusion checks passed; frame/query reuse and conservative shape culling saved 0.13-0.50 ms of
post-stage time in five paired views while preserving every captured pixel. These short measurements do not
establish 120 FPS. See the [Sun lens validation and measurements](docs/sun-lens.md).

The active scene no longer contains `CaveShelter`, so the carved cave opening/interior and its hollow collision are
not part of the current terrain. The authored shelter props and source/fixtures remain. Historical cave descriptions
below document that earlier implementation, not an accessible cave in the current shared heightfield renderer.
Gas giants instead use varied spherical cloud shading and a bounded, depth-clipped fly-through cloud volume;
their mean cloud radius is not a collision floor.

Isolated Titan/Europa active-cache GPU tests passed
6,144 endpoint/midpoint checks with one bake per map and zero Vulkan validation errors. Shared physical/render
height agreement was exact for Titan; Europa's maximum 1.07-mm filter-step difference stayed within the explicit
per-cell precision bound. These cases do not validate home-island pixels or full-game frame time; the authored
`Terrain.At` override remains. Details are in [the terrain regression](../../tests/rockterrain/README.md).

### Current ground performance (2026-11-03)

The [asset-completeness audit](docs/performance-evidence.md) distinguishes complete earlier captures from eight
later material experiments that omitted 54 glTF meshes. The timing table below used complete asset sets; those
later material timings cannot establish performance of the combined runtime, which still needs remeasurement.

Fresh instrumented profiles on the RTX A4500 at 1600-by-900 isolate the native mesh-order fix: existing component
`Order` now controls mesh submission while claim IDs stay unchanged. Captured RGB pixels are identical in all
three views, and the HDR/depth/picking/shadow [ordering regression](../../tests/meshdraworder/README.md) passes.

| Stationary view | Previous build median | Mesh-order fix only | Plus revised terrain/ocean geometry |
|---|---:|---:|---:|
| Earth | 35.167 ms | 29.239 ms | 28.033 ms |
| Mars | 15.889 ms | 14.446 ms | 14.667 ms |
| Ganymede | 14.398 ms | 14.272 ms | 14.816 ms |

These comparisons use 480 frames with 120 excluded, fixed 60-Hz simulation and frozen orbits. The final column
predates the new normal filtering and terrain-lighting cache; it is not a performance claim for the current
lighting build. The ocean uses a generated shared 385-square lattice with unchanged wave/material shaders;
its [geometry probe](../../tests/oceangeometry/README.md) checks error against dense displaced samples.
All measured samples remain above the 8.333-ms target. Full current lighting, motion and flare measurements are
pending while the user tests standalone. Raw comparisons are under `tests/out/terrain-refinement/`.
Earlier measurements and repository-check limitations remain in the
[gallery evidence](../../tests/solarorbits/README.md#current-ground-profile-evidence-2026-11-03).

### Historical close-ground checkpoint (263da8246; stationary views)

Checkpoint `263da8246`, including its material distance-continuity correction, reduced sampled median GPU time
by 19-23% in the three far hover views and 14-18% in the on-foot views against checkpoint `34c89bd80`.
Those stationary captures predate the body-fixed clipmap replacement and did not detect the moving-cap terrain
deformation subsequently reported on Ganymede and Mars.
Earth's 0.6% difference is effectively unchanged within this single-run comparison. Values are
**median / p95 milliseconds** on an RTX A4500 at 1600-by-900.

| View | Baseline | Final candidate |
|---|---:|---:|
| Earth hover | 42.569 / 44.286 | 42.303 / 43.930 |
| Moon hover | 25.562 / 26.373 | 20.395 / 21.404 |
| Titan hover | 29.079 / 29.932 | 23.413 / 24.248 |
| Europa hover | 26.447 / 27.296 | 20.398 / 21.371 |
| Moon on foot | 24.423 / 25.136 | 19.931 / 21.000 |
| Titan on foot | 26.749 / 27.474 | 22.124 / 22.892 |
| Europa on foot | 26.525 / 29.328 | 22.932 / 24.003 |

Both versions use the same player/DLL, resolution, startup poses and frozen orbital tracks. Hover cases run
480 frames with 120 discarded; on-foot cases run the actual grounded walker for 600 frames with 240 discarded.
Each comparison therefore covers 360 warmed samples. Simulation advances at 60 Hz, weather remains animated,
and profiling/validation instrumentation is disabled for timing. GPU timestamps and wall time are recorded
separately; the latest completed GPU timestamp can repeat. These are single sequential before/after intervals,
and every measured sample still exceeds the 8.333-ms target for 120 FPS.

Local evidence is under `tests/out/planet-followup/{baseline-900p,final-900p,baseline-foot,final-foot}`.
The [gallery benchmark instructions](../../tests/solarorbits/README.md#warmed-timing-and-gpu-pass-profiles) describe
reproduction. Numeric sampling density and texture scale do not establish a perceptual quality multiplier.

## Historical raymarching ground-performance checkpoint (2026-11-02; superseded)

The following measurements describe the earlier raymarched terrain implementation. They do not measure the
current displaced-globe/near-patch scene, and some recorded engine optimizations were subsequently removed.

The first optimization pass prepares planet frames and geography/cloud inputs once per draw or ray, then reuses
them through marching, normal and shadow samples. It retains the projection transition, material textures,
mesh density and ray/cloud sample budgets. In the same 1280x768 arrival view on the RTX A4500, the warmed
GPU median fell from 93.519 ms to 25.638 ms (128 profiled frames, first 32 excluded); p95 fell from 110.508 ms
to 26.898 ms. The captured arrival PNG is byte-identical between those runs. This is a short, fixed-camera
measurement, not sustained 120 FPS or coverage of every ground view.
The ocean mesh remains the largest measured draw at 9.57 ms, followed by local terrain at 5.83 ms and far
terrain at 3.34 ms. Captures, state and timing files are under `tests/out/ground-optimization/` locally.

Further changes in this checkpoint skip a proven empty portion of the far terrain's authored-land cap,
avoid Ocean shadow shading after its coverage test, and compile only the traced pipeline variants the native
renderer schedules. A small generic shader resolves accumulated colour/depth/IDs. These later changes are not
included in the arrival timing above. The native before/after regression produced byte-identical HDR, depth and
entity-ID buffers, including continuations, empty types and the 64-type boundary. The protected-cap GPU check
covered 65,536 rays and 298,494 skipped points with zero invalid points or Vulkan validation errors.

Terrain's two driver-pipeline creations took about 8.1 minutes after the first pass, versus roughly 64 minutes
for the earlier Terrain stage. This is a stage-specific observation with other shader work cached, not a fully
cold whole-project compilation benchmark. The performance harness keeps frozen production sources and has no
automatic cold-start timeout; explicit deadlines remain available. Ocean's six home/pole/wind cases passed
18,432 GPU samples, including exact home-wave/displacement parity. The headless state-initialization regression
also passes. Full multi-view measurements continue after this checkpoint. Managed build verification is
separately blocked by the missing public-artifact manifest; repository-wide formatting reports existing
whitespace/line-ending issues, and the managed test build repeats the existing concurrent-build file lock.

The authored ship now uses `Sensitivity: 0.36`, three times its previous mouse gain. Its turn-rate caps are unchanged.

## Island to space (GSharp)

`feature/island-spaceflight` adds Ringgate's fighter and an observer-centred flat-to-planet projection, implemented
in GSharp. Physical positions and velocities use a shared canonical coordinate system. At low altitude, a moving
tangent frame presents the nearby surface as a flat world. Walking follows geodesics and transports the heading;
there is no boundary or teleport at the geographic chart's antipode. Continuing around a finite planet returns
to the same geography. Between 160 and 1,000 metres altitude, curvature blends into the actual globe. The upper
end is an exact rigid transform, so switching the nearest planet in space preserves the apparent scene.

The example now contains the Sun, all eight planets and 23 moons, capped at five moons per planet. Earth retains
its 1,300-metre radius and authored island. Other radii preserve their real ratios to Earth. Planetary orbital
spacing is additionally compressed by 50 for travel; moon orbits retain their relative physical scale. Saturn
has inclined translucent rings. Surface types distinguish dry/cratered rock, ice, Venus/Titan clouds, gas giants
and the Sun; only Earth receives the island's ocean and vegetation. Colors and surface detail are procedural
art informed by visible-light references, not measured surface maps.

`SolarSystem` samples offline parent-relative Hermite tracks on the GPU. Integer 1,024-metre sectors and small
float offsets preserve local precision at the outer planets; a two-word orbital phase avoids an aging float
clock. The default time scale is 120 astronomical seconds per game second. Period ratios are retained, with
orbital elements fixed at the catalogue epoch. This is a periodic Kepler approximation, not an N-body model.
Each body publishes its own pose before the observer and actors update. Surface motion follows the moving
body; leaving it retains orbital velocity separately from the player's boost. The projection/assist altitude
range scales down for small moons. Gas giants and the Sun stay spherical and cannot be landed on.

`PlanetBody` entity IDs remain stable identities; `OrbitIndex` selects a precomputed track. The current controller
has capacity for 4,096 tracks. An `OrbitIndex` of -1 retains an editable static body with a precise absolute anchor.
Mark Earth `Home` to retain its authored island, pier and props. Centres use metres and Y up, independent of the public
engine's inch/Z-up fields. Body selection and distant visibility scan active bodies, so cost grows with their count.

Regenerate the ignored 20 MB orbit texture from the committed catalogue with:

```powershell
node examples/island-gs/tools/bake-solar-orbits.mjs
node examples/island-gs/tools/build-solar-scene.mjs
```

The scene builder preserves the island and its asset references. See [the plan and research](SOLAR_SYSTEM_PLAN.md)
and [orbital GPU regression](../../tests/solarorbits/README.md). Seven GPU scenarios passed 6,656 orbital comparisons;
actor fixtures passed 5,244 carry/rebase checks, four moving-sphere sweeps and a far-origin precision check.
These numerical regressions do not establish the current terrain's visual quality or FPS.

The rest of the globe contains two large continents, a smaller landmass and broken island chains. The target is
29% land and 71% ocean, close to [Earth's surface coverage](https://www.noaa.gov/jetstream/ocean). Geography is
deterministic and stays attached to each base globe while U unfolds its rendering. Persistent 512-square
octahedral caches supply each solid world's height and biome field. Cache invalidation includes the body's
radius, seed, material style and height envelope; continental geometry also depends on the sea threshold.
The active 2048-square map refines the same authored field, with a shared coarse-to-fine transition for rendering
and physical queries; inactive worlds continue using their persistent 512-square map.
Ship collision, landing and projectile impacts identify the physical body explicitly. Non-active solid bodies
remain displaced globes; the nearby patch refines the observed surface without replacing it with a different
planet shape. Off-planet ships and effects use the rigid frame of the orbital representation.
Tidewatch's original heightfield is preserved inside 280 metres; an ocean buffer separates its authored terrain
from the new land. Every land reuses the loaded scanned materials with separate regolith, rock and ice
interpretations. Nested body-fixed raster grids refine close terrain and share parent edges with the displaced
globe. The observer selects which grid cells are drawn while the geography stays fixed. Batched
Quaternius palms, canopy trees, rocks and ferns use deterministic GPU placement with slope and
root-footprint checks. The additional land does not yet contain authored settlements or caves.

`PlanetGeography.SeaThreshold` controls coverage. Run
`node examples/island-gs/tools/calibrate-geography.mjs --calibrate` to measure a candidate threshold on
an equal-area globe, including the original island and ocean buffer. This tool reports its result without
editing the source. `PlanetTerrain.gs` supplies the shared solid-world lighting and retained tracing helpers;
`PlanetGlobeTerrain` and `PlanetTerrainPatch` schedule the solid-surface draws. Geography and slope bounds
regenerate when their relevant body or field parameters change.

The fighter is parked on the clear beach at chart `(60,59)`, within boarding range of the arrival viewpoint.

| Control | Action |
|---|---|
| F | Board nearby; while flying, land on clear, gentle, dry ground below 45 m and below 35 m/s |
| W / S | Forward / reverse thrust |
| Space / Ctrl | Lift / descend |
| Mouse / arrow keys | Pitch and roll / pitch |
| A / D; Q / E | Yaw; roll |
| Shift | Forward boost |
| B (hold) | Fast travel, reaching 10 times Shift speed; release immediately removes the extra travel multiplier |
| N (hold), while flying | 10 times B speed; release immediately returns to B speed if B is held, otherwise ordinary flight speed |
| C | Blend between cockpit and chase camera |
| L, while flying | Toggle the ship's paired searchlights; the HUD shows ON/OFF |
| Y, while flying | Autopilot to the aimed HUD body and land; Y or fresh manual flight input cancels |
| U | Toggle forced-flat presentation; otherwise curvature follows altitude. Physical motion is unchanged |
| V, on foot | Existing island viewpoints; former cave presets remain historical review positions |
| Left mouse, while flying | Launch a warhead with no firing delay; up to four projectiles/blasts can be active |
| Right mouse (hold) | Show celestial names and ranges across the viewport; release returns to the aimed-body display |
| R, with a warhead in flight | Detonate the most recently launched projectile still in flight |

The overview uses the same Ringgate pixel font as the aiming display. Bodies behind other bodies remain visible
as dim labels, and panels occupy separate slots so aligned planets and moons remain readable. It enumerates live
bodies on the GPU and emits small UI quads rather than a fullscreen pass per body. Storage is capped at 256 labels
and 8,192 UI records; available screen space may lower that limit, with any excess reported on screen. The current
32-body catalogue fits at normal landscape resolutions. Regenerate the exact font atlas with
`node examples/island-gs/tools/build-ringgate-atlas.mjs` after editing the Ringgate glyph masks.

Autopilot keeps its destination attached to the moving body, climbs clear before departure, brakes for
approach and surveys dry ground using the same hull-footprint and exit checks as manual landing. Arrival
on solid worlds uses the normal landing and disembark handoff. Gas giants and bodies too small for the
ship use a controlled hover instead; if no safe landing site is found, the ship also holds above the body.
The HUD reports the current stage and why a landing or destination is unavailable. Flight keys held when
Y engages are taken over by autopilot; releasing them does not cancel it. A fresh flight key cancels,
as does mouse movement after a short acquisition grace period. Manual takeover removes excess travel
speed immediately. A Y request aimed at empty sky or the Sun is rejected without changing manual thrust,
spool or boost. The
[autopilot regression](../../tests/shipautopilot/README.md) exercises real Y input and the full solar scene.

Near a planet, straight level flight follows its curvature. The assist carries the ship's local frame along the
surface while preserving pitch, roll and deliberate climbing or descending. It fades out over the same altitude
range as the automatic planet projection, so spaceflight remains inertial. Forced-flat presentation does not alter
the assist or the physical path. B and N temporarily multiply the ordinary flight speed; releasing them restores
ordinary motion, including the existing Shift thrust ramp if Shift remains held. N takes priority when both are held.

The rendered ship pose follows an arc between physical ticks near a solid body, blending back to linear
interpolation with the flight assist. This prevents fast travel from cutting the camera and hull through the
planet between otherwise valid poses. The [interpolation regression](../../tests/shipinterpolation/README.md)
passed 231 helper cases and a full-game Mercury flight at 120 Hz render updates: the old midpoint chord lost
20.900 m, while the actual display pose retained its expected radius within 0.014 mm. Physics and controls are
unchanged; this short integration check does not establish whole-game frame rate or all terrain-motion behavior.

Ship searchlights use two soft cones mounted ahead of the cockpit, pitched slightly downward, with a 240 m
reach and a short brightness fade. Their physical pose follows the interpolated hull through projection changes
and solar rebasing. They illuminate solid planetary terrain, island objects, foliage and water before fog and
tone mapping, with diffuse and rough specular response. They remain switched on when the ship is parked.
`WorldVehicleLights` exposes reach, power and tint. The disabled path skips the coordinate transforms and BRDF;
the enabled path rejects receivers outside the range and cone. These local lights currently have no additional
shadow map or volumetric beam; ridges and small objects do not cast searchlight shadows.

Run `node examples/island-gs/tools/ship-assets.mjs` once to reuse the existing Ringgate fighter/cockpit
data from the owner's local Synty asset bake. This copies the unchanged data into the ignored `models/ship/`
folder and records its checksum/provenance. The source assets retain their Synty licence.

Run `node examples/island-gs/tools/field-instances.mjs` to cook the field instances' foliage packages
from the existing Quaternius assets. The packages stay under ignored `models/virtual/foliage/`; the tool rewrites the
scene's `field_*` entities in `scene.json`.

The warhead is a surface-aware visual simulation for this miniature world, not a calibrated weapons-effects
or radiation model. A GPU projectile inherits ship velocity, falls toward the planet, and checks the shared
terrain/water surface in short steps. Detonation samples a 64-cell surface footprint: land supplies brown dust,
water supplies pale steam/spray, and the mixture varies across coastal blasts. Airbursts connect to the ground
only when their expanding fireball reaches it. Thin air reduces the mushroom cloud.

Each volume uses 48 integration steps with 16 cumulative depth slices, then composites against
the finished terrain, water and mesh depth. One blast runs at 320 by 180; two, three and four blasts use
224 by 126, 184 by 103 and 160 by 90 respectively. This caps the combined primary ray count at 57,600;
it does not guarantee a constant frame time. Layers sort by their entry distance along each ray.
Overlapping clouds use an approximation rather than a joint participating-medium solve.
Emission, absorption and scattering follow the
[volume rendering model](https://www.pbr-book.org/4ed/Volume_Scattering/Volume_Scattering_Processes);
plume motion and scale remain artistic approximations. A bounded particle burst supplies falling debris/spray;
scene materials receive the flash, and the camera impulse arrives after a distance-dependent delay.
Explosion audio is disabled at the user's request.
Four reusable slots allow consecutive clicks with no timer between launches. A slot becomes available when
its previous blast fades out; the cockpit shows the remaining capacity. Terrain and water impacts detonate
automatically. The shared 8,192-particle pool reserves space for both the living tide and all four warheads.

The editor project is `island-gs.sbproj`. Its opt-in `SgpuNativeProject` metadata previews the existing native
`project.json` and `scene.json`; the small managed scene supplies the editor camera. Use **Unrolled** in the
Scene view to inspect the flat layout independently of the in-game U toggle. This is a native scene preview:
native entities are still authored in `scene.json`, rather than transformed through the managed scene hierarchy.
The preview runs two initialization ticks in a private offscreen view to plant props and bake the terrain, then
freezes gameplay and disconnects game input. Camera-dependent compute caches retain that initial window; use
**Play** for live grass, weather, particles and flight, and reopen the scene to rebuild preview bakes after edits.
Play loads the original native project directly, so an empty editor shell cannot replace the authored island.

Shared mapping, velocity Jacobians and inverse-transpose normals live in `PlanetSpace.gs`; `IslandPlanet.gs`
selects the observer's body, parallel-transports its tangent basis and owns the altitude transition. Ships,
walkers and projectiles retain canonical physical state through presentation changes. Native support shares
the frame with mesh culling and sun-shadow fitting, and passes the view's Unrolled flag to rendering shaders.
The original island's authored heightfield keeps its fixed geographic coordinates. Retained cave queries are
inactive without a `CaveShelter` scene component.

Focused GPU checks are in `tests/islandspaceflight/`: `projection.mjs` exercises moving-frame round trips,
normals, velocity transforms and a 521-body scene; `canonical.mjs` drives the actual antipode walking, boarding,
landing and presentation-independent flight controllers; `culling.mjs` reads camera IDs and sun-shadow depth.
`world-views.mjs` captures the full production scene at home, the antipode, a transition altitude, other bodies
and space. Set `SGPU_TEST_PLAYER` to the native build under test. The native camera layout changed; rebuild the
native runtime before testing this project with the new frame bridge.
`bodies.mjs` checks cache handoff, seeded geography, eight visible distant bodies and selection-independent orbital
images. Set `SGPU_COMPILE_TRACE=1` to log shader names/cache keys when diagnosing slow native pipeline creation.

## How the project runs

GPU# is a compiler front end, not a managed runtime on the GPU. `gsc` uses Roslyn to compile the project's `.gs`
classes together into GLSL components; the native components module generates each kernel/draw program and glslang
compiles it to SPIR-V. Vulkan executes the gameplay state, compute kernels and rendering. The editor remains s&box,
but Source 2 is not rendering this island. Generated files live under `.sgpu/cache/`; edit `Code/` instead.

| Source | Role |
|---|---|
| [`Isl.gs`](Code/Isl.gs) | Shared heightfield, noise, units and coordinate conversions |
| [`PlanetGeography.gs`](Code/PlanetGeography.gs) | Deterministic continents, island chains, shared ground queries and once-generated GPU geography map |
| [`PlanetTerrain.gs`](Code/PlanetTerrain.gs) | Shared solid-world lighting and retained tracing helpers |
| [`PlanetGlobeTerrain.gs`](Code/PlanetGlobeTerrain.gs) | Per-body 512-square geography cache and displaced raster globe |
| [`PlanetTerrainPatch.gs`](Code/PlanetTerrainPatch.gs) | Dense near-observer terrain with a stitched transition to the globe |
| [`PlanetGeology.gs`](Code/PlanetGeology.gs) | Style-specific geology evaluated during height baking |
| [`TerrainPlanetMaterial.gs`](Code/TerrainPlanetMaterial.gs) | Shared body-relative surface materials, scanned grain/rock/ice detail and filtering |
| [`PlanetGasSurface.gs`](Code/PlanetGasSurface.gs) | Spherical cloud bands, storms and bounded fly-through cloud integration |
| [`FieldInstances.gs`](Code/FieldInstances.gs) | The field's trees, palms, bushes, rocks and ferns as Nanite instances on every land: GPU planting, root seating, size-ranked copies |
| [`PlacedLight.gs`](Code/PlacedLight.gs) | One shading for placed things (props and field instances): the island's probes there, the ground's own light ladder elsewhere |
| [`NuclearArsenal.gs`](Code/NuclearArsenal.gs) / [`NuclearWarhead.gs`](Code/NuclearWarhead.gs) / [`NuclearVolume.gs`](Code/NuclearVolume.gs) | Four reusable slots, projectile, surface sampling, flash, shock front, debris and bounded blast volume |
| [`IslandPlayer.gs`](Code/IslandPlayer.gs) | Walk, run, jump, swim, viewpoint presets and footprint stamps |
| [`WalkableDeck.gs`](Code/WalkableDeck.gs) | Player grounding on the six landing steps and pier deck |
| [`CaveShelter.gs`](Code/CaveShelter.gs) | Historical excavation/collision helpers; no active scene component |
| [`Weather.gs`](Code/Weather.gs) | Shared wind/rain state, lighting functions, atmospheric haze and lens rain |
| [`Terrain.gs`](Code/Terrain.gs) | Authored island height/slope and biome bakes; retained raymarching helpers |
| [`TerrainMaterial.gs`](Code/TerrainMaterial.gs) | Layered scanned sand, soil and rock shading; wetness and seabed |
| [`Sand.gs`](Code/Sand.gs) | Footprint grid following the player; weather and swash erase impressions |
| [`Grass.gs`](Code/Grass.gs) | Vertex-generated blades in four density rings, plumes, flowers; scrolling terrain-shadow cache with live cloud coverage |
| [`Palms.gs`](Code/Palms.gs) | Legacy generated palms and analytic helpers; no `Palms` entity is used by Tidewatch Landing |
| [`Ocean.gs`](Code/Ocean.gs) | Two compute Gerstner cascades; vertex-displaced ocean grid, refraction, scattering and foam |
| [`BioTide.gs`](Code/BioTide.gs) | Persistent water excitation, drifting bioluminescent wake and GPU glints |
| [`CoastalOcclusion.gs`](Code/CoastalOcclusion.gs) | Once-baked porous canopy and ground-contact visibility for ambient light |
| [`IslandLamp.gs`](Code/IslandLamp.gs) | Shared warm practical-light parameters for custom island materials |
| [`Sky.gs`](Code/Sky.gs) | Low-resolution volumetric cloud integration and cloud-shadow map; traced sky composition |
| [`Prop.gs`](Code/Prop.gs) | Authored foliage, rocks and structures; root grounding, texture atlases, leaf cutouts and wind deformation |
| [`IslandLighting.gs`](Code/IslandLighting.gs) / [`island_lighting.glsl`](Code/island_lighting.glsl) | Native mesh-shadow sampling for the island's custom light functions |
| [`present.glsl`](present.glsl) | Spatial edge antialiasing of the display-ready scene through the project Image pass |

Solid terrain, grass, ocean and imported props use raster meshes. Visible palms are individual authored glTF
meshes rendered by `Prop`, replacing the old procedural ring of palms. GPU# public coordinates are inches with Z up; `Isl` converts to the
island/renderer convention of metres with Y up. Keep conversions at those boundaries.

### Historical carved cave implementation (inactive)

This section describes the former raymarched ground path. There is no `CaveShelter` entity in the current scene.
The cave was cut into the terrain solid by volume subtraction. `Isl.Height` describes the outer embankment,
including the ground above the cave, while `Terrain.SolidDistance` subtracts `CaveShelter.VoidDistance` before
raymarching, normals and terrain shadow queries. The opening and interior persist when every lining mesh is
removed; `TerrainMaterial.ShadeCarved` shades the excavated surfaces. `CaveShelter.GroundAt` distinguishes the
10.2-metre floor datum from the 16.8-metre outer hill roof at the same horizontal position. The floor varies gently
around its datum. The current cave uses a bounded organic excavation: its centre wanders, width and roof height
vary along its depth, the walls lean, and the back curves asymmetrically. The active scene uses no full cave-shell
mesh. Paintings project onto the terrain boundary itself; broader cave networks require extending that volume.

Intersecting terrain rays prepare the active cave's transform and dimensions once, with a general fallback for
multiple caves. Carved-surface normals and sun shadows share that prepared query. The scene uses analytic render
queries (`CacheRenderProfile=false`) because they were faster in the matched cave benchmark below. An optional
cache uses two 512-square RGBA32F images: one holds centre/width/shoulder/rise in YZ, and one packs floor height in
XZ with back-wall depth in XY. Three filtered reads replace repeated profile trigonometry. The first enabled cave
owns the shared bake; analytic queries remain available outside its domain, before readiness and when
`CacheRenderProfile` is disabled. Player collision continues to use the analytic shape. `ProfileRevision` refreshes
the profile after live source edits; terrain/Grass shadow caches need their own revision/reset when shape code changes.
These image-cache readiness flags and counters are local to each machine and are not replicated as gameplay state.

### Current frame composition

Each frame runs due simulation ticks and frame kernels, builds camera/draw lists, renders the sun shadow map,
then raster and traced surfaces into linear HDR with shared depth. Screen effects run before exposure, ACES and
sRGB encoding. The project then runs `present.glsl` on that display-ready image; this spatial resolve has no history
or motion vectors. The native renderer already performs tone mapping; do not gamma-correct component output again.
Traced components accumulate in render order and then depth-test against mesh geometry. They do not automatically
cast into the native shadow map, and reflected continuation rays do not automatically contain the mesh scene.

Engine source maps: [GPU# language](../../docs/gsharp.md), [native architecture](../../ARCHITECTURE.md),
[component programs](../../src/components/README.md), [scene rendering](../../src/scene/README.md),
[compiler bridge](../../src/components/comp_gsharp.c), [mesh pipelines](../../src/components/comp_module.c),
[final composite](../../shaders/scene/composite.comp).

## Setup and run

Run from the repository root with the native toolchain, built `gsc`, player and toolchain FFmpeg available.
The scene uses authored stylised trees, rocks and plants from Quaternius's free
[Stylized Nature MegaKit Standard](https://quaternius.itch.io/stylized-nature-megakit), textured palms and supplies
from the creator's CC0 uploads, and an original timber/canvas kit generated for this example.
The CC0 Poly Haven terrain textures are shared with `examples/island` and graded by the island materials.
Generated asset files are local and git-ignored; prepare them once after checkout:

```powershell
node examples/island/tools/fetch-textures.mjs
node examples/island-gs/tools/stylized-props.mjs
node examples/island-gs/tools/coastal-props.mjs
node examples/island-gs/tools/harbor-props.mjs
node examples/island-gs/tools/cave-props.mjs
node examples/island-gs/tools/lantern-light.mjs
node examples/island-gs/tools/build-landing.mjs --free
build/sgpu-player.exe examples/island-gs --tools .toolchain
```

`stylized-props.mjs` downloads the free Standard archive from the author's official itch.io upload, checks its pinned
SHA-256, and prepares 25 meshes in eight shared material sets under `models/stylized/`. It preserves authored geometry,
normal maps, base-colour factors, alpha masks and vertex colours; packs normal RG, roughness B and AO A; and records
leaf-material masks and source alpha cutoffs in `models/stylized/props.json`. No npm dependencies are needed for this
converter. `coastal-props.mjs` prepares five individually rooted, textured palm silhouettes and ten coastal props
from the creator's own Poly Pizza uploads; each original GLB has a pinned SHA-256. `harbor-props.mjs` generates
the bevelled timber pier, matching six-step approach, rope-bound mooring fittings, driftwood, benches, wayposts
and a sagging canvas shelter, with no downloads. Their catalogs live in `models/coastal/` and `models/harbor/`.
`cave-props.mjs` prepares original ochre wall paintings, a cold hearth, pottery/shards and woven sleeping mat under
`models/cave/`. It packs the tracked painted rock image into a 2048-pixel atlas with 1024-pixel material tiles for
the terrain's carved-surface shader. Painting projection and prop floor conformity use `tools/cave-shape.mjs`,
which mirrors the runtime volume. The optional `--legacy-shell` exports the unused first lining prototype.
`lantern-light.mjs` generates small original luminous window panels under `models/lighting/`. The Synty layout
places them behind the landing lantern's bars, with a matching warm light; its metal frame remains non-emissive.
The native mesh loader currently ignores vertex `COLOR_0`, so the retained vertex AO does not yet affect
shading; missing texture AO defaults to one.

The checked-in scene also uses a curated set from the locally owned Synty packs. To prepare those assets and
regenerate the supplied layout, run:

```powershell
node examples/island-gs/tools/synty-props.mjs
node examples/island-gs/tools/build-landing.mjs
```

The importer reads `POLYGON_Pirate_Realm_SourceFiles_v2`, `POLYGON_Pirate_Isles_Map_SourceFiles_v1` and
`POLYGON_Pirate_Pack_SourceFiles_v5` from Downloads, or the directory passed with `--source-dir`. It builds a pinned
ufbx converter with the native Zig toolchain and prepares 18 selected models in four shared texture sets, preserving
source normals, material slots and plank normal maps. Realm supplies the beached fishing boat, oar, barrels,
chest, cargo, anchor, rope and lantern; Isles contributes the message bottle, water jar and harpoon crate; the older
Pirate pack contributes fishing supplies and repair planks. Ground variants of the anchor and bottle are rotated
and re-pivoted during import. The boat follows a beach contour, and a thin rope coil drapes over the terrain.

These proprietary models and textures remain under ignored `models/synty/`; their original source files are read
in place. Only the importer, [selection/provenance](tools/synty-assets.json) and scene references are tracked.
[Synty's source-file restrictions](https://syntystore.com/pages/one-time-purchase-licence) apply to the packs.
The showcases informed the choice of coherent weathered woodwork and grouped nautical details:
[Pirate Realm](https://syntystore.com/products/polygon-pirate-realm),
[Pirate Isles Map](https://syntystore.com/products/polygon-pirate-isles-map),
[Pirate Pack](https://syntystore.com/products/polygon-pirate-pack).
The full Isles demo also depends on Tropical Jungle Nature Biome; this scene uses only selected assets available
in the three supplied source packs. No purchase or complete Synty map import is part of setup.

`build-landing.mjs` uses the Synty catalog when available; `--free` selects the free/original version even if the
catalog is present. Regenerate after preparing the desired catalogs:

```powershell
node examples/island-gs/tools/build-landing.mjs
```

This script owns the placement: four pier modules and stairs lead to a camp with shelter, supplies and seating;
driftwood follows the high-tide line, outcrops frame the cove, and palm/broadleaf groups leave the approach and
lookout trail open. `Isl.Clearing` removes vegetation along that route and around the camp. Rebuilding replaces
the imported props and legacy `Palms` entity while keeping the island systems. It saves an initial recovery copy
at `.sgpu/before-landing-scene.json` and writes a placement audit to `.sgpu/landing-placement.json`.

Trees use their lowest trunk vertices as the ground/sway pivot, rather than the centre of a leaning canopy.
Terrain-mounted props sample their contact footprint and sink slightly into it; fixed pier pieces disable
`SnapToTerrain`. `WalkableDeck` matches the visible stair treads and deck, and selected trunks, rocks and supplies
use simple radius collisions. These are explicit walking/collision approximations, not general mesh physics.
Keep `tools/island-height.mjs`, `Isl.Height` and placement rules consistent when changing the landforms.
`props.mjs`, `place.mjs` and `style-island.mjs` retain the previous asset/layout workflows; they are not required
for Tidewatch Landing. Source scans remain available locally.

The following shelter-placement notes are historical; the props remain, but their carved terrain enclosure is disabled.
The cave was excavated into an earthen shoulder with an open entrance, an irregular floor, sloping sides, uneven
roof and curved back. Its walls and ceiling are rendered directly from the terrain volume.
Ochre hand prints, a fish, boat, sun and dotted route are separate original pigment geometry projected onto the
back and side boundaries, with surface-gradient normals and a small inward offset. A cold hearth, pottery
fragments and sleeping mat suggest past habitation. The ash bed and mat follow the local floor at their catalogued
placements; their `suggestedPlacement` metadata records the required root height, rotation and scale. The carved
terrain supplies the floor; there is no overlapping floor mesh. `CaveShelter` handles the hollow walls and
arched ceiling, including approaches from outside, and reduces skylight inside without darkening direct sun.

Asset provenance is recorded in [`tools/stylized-assets.json`](tools/stylized-assets.json), with the archive's
[`License_Standard.txt`](tools/licenses/quaternius-standard.txt) retained verbatim. This archive explicitly states
CC0, as do its [official pack page](https://quaternius.com/packs/stylizednaturemegakit.html) and itch product page.
The author's [general licence page](https://quaternius.com/license.html) currently describes QAL v1.0 instead;
the converter retains both source-page evidence and the bundled licence under `models/stylized/src/` rather than
silently substituting one claim for the other. Source downloads are pinned so a changed archive requires review.
[`tools/coastal-assets.json`](tools/coastal-assets.json) records the individual CC0 uploads, creator, source IDs
and original hashes, including the [textured palms](https://poly.pizza/m/VYslw9DEi6) and
[barrel](https://poly.pizza/m/Eko3cjAMW9). Their source metadata is cached under `models/coastal/src/`.
The harbor geometry and material fields are generated by this repository's `harbor-props.mjs`; they contain no
downloaded meshes or textures.
The cave's geometry and motifs are also original to this repository. Its tracked rock texture is original
generated art; [`art/README.md`](art/README.md) records its source and prompt. Setup consumes the bitmap locally
and does not invoke an image service. No historical wall painting was copied.

Controls: WASD, Shift to run, Space to jump, mouse or arrow keys to look; V cycles nine viewpoints.
Weather keys: 1 clear, 2 windy, 3 storm, 4 automatic. Rain and wind approach their targets gradually.

Standalone diagnostics: **F7** toggles the FPS/frame-time counter (visible by default).
**F8** cycles normal shading, virtual-geometry cluster colors, LOD levels, and residency.
Cluster colors identify the actual selected mesh clusters. LOD blue is finest, with warmer colors for
coarser levels. Residency blue means pinned, green resident, amber waiting for finer pages, and red an
emergency complete fallback. Procedural terrain retains its authored topology and may stay at LOD 0.
The HUD shows completed-camera triangle/draw counts and resident pages without waiting for the GPU.
FPS measures wall-frame intervals; debug shading changes rendering cost, so use normal mode for performance comparisons.

## Living tide

Press **N on foot** to ease between daylight and a moonlit blue hour. Moving through the water excites a turquoise
bioluminescent wake that remains behind, drifts with the current and fades. Small GPU glints accompany the water
glow. The effect is cosmetic: movement rules stay the same and no creatures or hazards are added. Dry ground and
the pier deck should remain free of the glow. Day and night come from the sun's position; review fixtures set
`SolarSystem.SunElevationTest` below the horizon for repeatable night captures.

`BioTide.gs` keeps two 512 x 512 RGBA32F images (8 MiB total) over a fixed 384-metre square around the island.
The first channel is a short flash; the second retains a dimmer disturbed-water memory. Both advect with the coastal
current and decay after movement stops. Explicit floating-point interpolation preserves sub-texel travel that
hardware bilinear weights can otherwise round away at slow speeds. The ocean samples this state for submerged
light, retaining its Fresnel reflections and foam. A fixed pool of 4,096 nearby surface motes supplies individual
glints; no particle neighbours, physics collisions or full-screen bloom pass are added. The field remains in world
space when the camera moves, and `FieldAt`/`GlowAt` expose it to GPU gameplay. It is session state, not saved or
replicated; no predator tracking or boating system is implemented by this effect.

Run `node tests/biotide/run.mjs` to verify the actual GPU field's drift, distinct decay rates, finite values,
dry-ground and pier exclusion, teleport suppression and disabled state. The fixture supplies controlled player
poses and reads field reductions; it does not infer simulation correctness from changing screenshot brightness.

Review the complete island with matching cameras and a scripted pier-to-water route:

```powershell
node examples/island-gs/tools/review-tide.mjs tide-first --quick
node examples/island-gs/tools/review-tide.mjs tide-review
node examples/island-gs/tools/review-tide.mjs tide-perf --bench
```

The default captures daylight arrival, night arrival, the night pier, a fresh wake at frame 540 and its later state
at frame 840. The route waits 240 frames, leaves the pier, swims, wades toward shore, stops at frame 500, then turns
back to view its trail. `--quick` captures only that fresh wake. Resolution defaults to 1920 x 1080; `--720p` selects
1280 x 720. `--prepare-only` creates the fixtures without launching the renderer. Outputs and source snapshots stay
under ignored `tests/out/island-tide/<label>/`; the tool copies code, shader includes and the presentation pass,
and resolves model/texture references to existing absolute paths without modifying the source scene or assets.

`--bench` runs the full island for 960 fixed steps in enabled/disabled/disabled/enabled order, with the same night,
clear weather, camera path and resolution. Both cases discard the first 240 frames. The disabled fixture removes
the tide entity and particle budget and replaces only `BioTide` with a zero-return read-API stub; this also prevents
the native engine's source scan from activating an otherwise empty particle system. All other scene and rendering
code stays identical. The JSON report retains each run's GPU median/p95 and wall-time median/p95, plus enabled-minus-
disabled comparisons for movement, lingering wake and the later stationary period. These are measured frame costs,
not a promise of a particular frame rate; a small difference can fall within normal run-to-run variation.

Timing runs save no screenshots during measurement. GPU timestamps describe the latest completed frame, so the
report compares multi-frame windows rather than one final sample. Capture runs are separate and use Vulkan
validation, as do benchmark runs. `SGPU_TEST_PLAYER` selects a built player, and `SGPU_GPU_DRIVER` records a supplied
driver version in the report alongside the GPU name, resolution, source hashes and player hash. Inspect the wake
after stopping, after turning away and back, across a viewpoint teleport, and while returning to dry land; still
images alone do not establish correct persistence, advection or emission gating.
Benchmark runs stop if another native player is open. `--shared-gpu` explicitly permits a concurrent preview and
records its process/command line; those measurements are labelled contended and provisional, not an isolated frame
budget. The tool never closes, suspends or changes an existing preview window.

The 2026-11-01 HD ABBA run on an RTX A4500 (driver 565.90) measured **+0.641 ms median** and **+0.820 ms p95**
for the complete tide effect after warmup. A separate 1280 x 768 interactive island preview shared the GPU throughout,
so these are provisional incremental costs, not an isolated frame-budget claim. The report and per-run logs are
under `tests/out/island-tide/tide-final-perf-shared/`; no measurement includes the later lighting/bloom changes.

## Visual review

Capture identical camera presets and simulation times before and after changes:

```powershell
node examples/island-gs/tools/capture.mjs review
node examples/island-gs/tools/capture.mjs review-arrival 0
node examples/island-gs/tools/capture.mjs review-camp-pier 1 6
node examples/island-gs/tools/capture.mjs review-cave 7 8
node examples/island-gs/tools/capture.mjs review-hd --hd 0 1
node examples/island-gs/tools/capture.mjs review-bench --hd --bench
node examples/island-gs/tools/capture.mjs review-storm --storm 0 3
```

Views are 0 arrival, 1 camp, 2 lookout, 3 lagoon, 4 grove, 5 trail, 6 pier, 7 cave and 8 paintings. The script runs 24 fixed-step
frames at 1280 x 720 with Vulkan validation, saving PNGs, logs and GPU/frame timings under
`tests/out/island-art/`. It fails on shader errors or validation errors. First-frame compilation and terrain
bakes are startup costs; these short captures are visual smoke checks, not representative performance benchmarks.
`--hd` captures at 1920 x 1080. `--storm` selects storm weather and advances 1800 fixed ticks (30 seconds) before
capturing, allowing rain and wind to approach their storm values. `--bench` turns the lookout camera toward the
seating to review its ground contact.

For performance decisions, use a longer warmed run with `--gpu-times`, record the GPU, driver, resolution and weather,
and compare matching viewpoints. Agree the target resolution/frame budget before claiming it is met. Inspect motion
as well as still frames: camera pans, wind-blown leaves, shoreline foam, swimming and a fully developed storm.

Grass keeps its static terrain/cave shadows in a 512-square field covering 96 metres. Storage wraps by world texel,
so moving the window reuses overlapping shadows without copying them. A normal 1.5-metre camera snap marches
4,096 newly exposed texels; a diagonal snap marches 8,128, counting the shared corner once. Moving clouds are
combined every frame. Initialization, terrain rebakes, exposed cave-shape/transform edits, sun-direction changes
and camera jumps of at least 96 metres on either axis rebuild the full field. `ShadowRevision` explicitly invalidates
the cache after external height-image or terrain-shader changes; `CacheTerrainShadows=false` selects a matching
every-frame reference. These reduce repeated work without establishing a whole-scene frame-rate budget.

## Native regression checks

After preparing the textures, run these from the repository root:

```powershell
node tests/islandlanding/run.mjs
node tests/islandlanding/cavity.mjs
node tests/grassvisibility/run.mjs
node tests/caveprepared/run.mjs
node tests/caveprofiles/run.mjs
node tests/coastalocclusion/run.mjs
```

[`run.mjs`](../../tests/islandlanding/run.mjs) drives the actual GPU player controller through all six stair
treads, across the pier and swimming underneath it. It checks cave entry, side/back walls, sliding, ceiling
clearance and movement against the excavated approach's walls. The approach case exercises the 0.45-metre
step-height limit so sideways movement cannot snap the player onto the hill roof. This fixture tests controller
state without scene graphics or prop instances; it does not establish general mesh collision or visual quality.

[`cavity.mjs`](../../tests/islandlanding/cavity.mjs) runs the island's real terrain bake, `Terrain.March` and
`ShadeCarved` with **no meshes**. Before/after and interior runs verify that solid terrain becomes traversable
air, entrance rays reach the excavated back wall, interior rays see out, the roof and floor remain solid, walking
selects the correct elevation and grass does not occupy the removed surface. It writes
`cavity-solid.png`, `cavity-carved.png` and `cavity-interior.png`, plus logs and state dumps, under
`tests/islandlanding/out/`. These captures demonstrate that the terrain itself contains the cave.

Both suites passed with zero Vulkan validation errors in the current implementation. They default to
`build/sgpu-player.exe`; `SGPU_TEST_PLAYER` can select another built player. Their assertions cover the
current stair layout and bounded cave/approach volume; use the nine scene viewpoints to review final art and placement.

[`grassvisibility/run.mjs`](../../tests/grassvisibility/run.mjs) compares every shadow texel against a separate
full-recompute instance on all 64 frames. The route exercises all four scroll directions, a diagonal, large camera
jumps, cave edits, a terrain rebake and moving clouds. All 16,777,216 pixel comparisons matched exactly, and the final
cached/live screenshots were byte-identical with zero Vulkan validation errors. Logs, state and screenshots are
saved under `tests/grassvisibility/out/`; `--prepare-only` prepares the fixtures without running the GPU.
The suite also checks that disabling legacy generated palms immediately removes their cached ambient darkening.

[`caveprepared/run.mjs`](../../tests/caveprepared/run.mjs) compares 8,388,608 prepared/general GPU distance queries,
including rotated/scaled caves, multiple caves and points within 40 micrometres of boundaries. The measured maximum
distance delta was 2.146 micrometres; floating-point reassociation means this optimization is not bit-identical.
[`caveprofiles/run.mjs`](../../tests/caveprofiles/run.mjs) checks the real texture bake/filter across enabled, disabled,
missing and multiple-cave cases. Across 8,388,608 queries, the enabled cache's maximum sampled distance error was
0.292182 mm and its p99 upper bound was 0.11 mm. Among 230,051 near-boundary normal samples per case, maximum
angular error was 0.777922 degrees and p99 was at most 0.10 degrees. Analytic fallbacks and one shared bake passed
with zero Vulkan validation errors. These sampled bounds describe a submillimetre render approximation, not an
exact replacement for the analytic shape. Outputs are under each suite's ignored `out/` directory.

[`coastalocclusion/run.mjs`](../../tests/coastalocclusion/run.mjs) verifies the ambient field's height gating,
canopy/contact response, exclusions, startup and disabled/missing fallbacks using the real GPU bake.

## Historical performance observations and remaining work

The observations and cave timings in the next two paragraphs predate the shared raster terrain. They are retained
as development history, not as measurements or acceptance results for the current scene.

The 2026-11-02 standalone multi-planet build completed shader compilation and reached interactive testing.
The user confirmed that ground-to-space traversal and projection work, but reported **less than 1 FPS on the
ground**, with substantially better performance in space. This is a user observation, not an isolated benchmark;
ground-level performance is an unresolved regression. The earlier cave timings below predate the multi-planet
changes and do not describe the current full scene.

The 120 FPS target is still open. A matched, isolated cave-entry diagnostic on the RTX A4500 (driver 565.90)
at 1280 x 768 measured **8.177 ms median GPU time and 9.341 ms p95** with the profile cache disabled, versus
10.388 ms median with it enabled. Both runs retained the lighting, prepared cave queries and native zero-work
dispatch elision. This was a 360-frame run with 240 warm-up frames, named-pass profiling enabled and validation
disabled; it is a short diagnostic, not strict budget acceptance. The p95 still exceeds the 8.333 ms budget, so
stable 120 FPS remains unproven. The scene now keeps the profile cache disabled; its numerical tests remain an
opt-in reference. Preparing the cave parameters once per primary ray reduced an earlier matched cave test from
18.0 to 10.2 ms. Use the strict acceptance commands in
[`tests/lighting`](../../tests/lighting/README.md) before claiming a resolution or viewpoint meets 120 FPS.

### Retained rendering features and open work

The island art pass gives sand and seabed one coral palette, limits wet-film highlights to suitable ground,
keeps distant terrain vegetation green, restores grazing-angle water reflections and smooths the shallow/deep-water
transition. Shore foam follows depth contours; the sky uses a smaller sun disk and richer tropical colour, and cloud
integration uses stable jitter. An asymmetric inland ridge, shoulder and shallow inlet break up the original island
shape. Tidewatch Landing replaces the scattered asset layout with a connected pier, camp and lookout route;
authored textured palms replace the old generated crowns. Root pivots, footprint planting and fixed structure
placement keep each category anchored to its intended surface. All placed props cast shadows.
Native custom mesh shadows now
run a depth-only fragment stage, preserving foliage alpha cutouts and the visible pass's wind deformation. Trees,
plants, rocks and palms contribute shadows to the island's direct lighting; `Render.IsShadowPass` lets their pixel
methods return after testing coverage. `node tests/meshshadows/run.mjs` verifies texture cutouts, standard
material alpha, shared deformation and unchanged lit pixels with Vulkan validation. These are concrete rendering
improvements, not a claim of AAA completion.

The nearby terrain patch also casts sun shadows. Terrain receivers compare each filtered shadow sample against
the actual raster triangle's plane, avoiding the striped self-shadowing of a single-depth comparison. The existing
map remains shared with props and water. Shadow reception fades over 100–160 m on Earth and scales down with
body radius (about 27–44 m on the Moon). This is local coverage, not global planetary visibility; the current
180 m shadow-map fit is too broad for useful coverage on metre-scale moons. Airless terrain under low-sun ridge
shadows can still look very dark with the current indirect lighting and fixed exposure. The numerical test and
qualified visual, motion and timing results are documented in [`tests/terrainshadows`](../../tests/terrainshadows/README.md)
and [`performance-evidence.md`](docs/performance-evidence.md).

The lighting pass adds an opt-in native HDR bloom pyramid after scene particle hooks and before ACES. The island
uses a modest exposed-radiance threshold and soft knee, so luminous windows, tide glints and strong highlights
can spread light without blurring the whole display-ready frame or UI. Non-foliage props now receive rough sky
reflections as well as diffuse sky light. Shared custom-material helpers give the pier lantern warm diffuse/specular
lighting and let nearby surfaces receive a bounded approximation of the tide's coarse emitted light.
These local-light approximations do not trace mesh visibility or perform general global illumination.

`CoastalOcclusion` bakes a 512-square world field after the static props have planted themselves, then uses one
filtered lookup per ambient query. It adds porous canopy shelter and restrained ground contact to terrain, props
and grass, preserving direct sunlight and emission. Height gating avoids projecting ground contact onto deck tops
or applying canopy darkening beneath the cave roof. This is a static proxy: recreate the component after moving
props; it does not replace mesh-accurate AO, movable-object shadows or DDGI.

The next work should address these gaps in order, with matching captures and timing measurements at each step:

1. **Shared occlusion.** Refine shadow-map fit, distance and bias across the island's viewpoints, and replace static
   contact/canopy proxies with geometry-aware visibility where the measured benefit justifies it. Support source vertex AO
   through the native mesh loader and GPU# surface API. Verify shared globe/patch shadow coverage at the same views.
2. **Temporal stability.** `present.glsl` supplies spatial edge AA; there is no native MSAA or temporal resolve.
   First retain previous camera matrices and previous procedural vertex positions, including wind/time deformation;
   then write velocities, introduce projection jitter, depth-aware history rejection and camera-cut resets. Only
   after these inputs are verified should TAA or a temporal upscaler be integrated. Cloud history needs separate
   reprojection/disocclusion handling. Spatial filtering cannot recover subpixel detail during movement.
3. **Landform and traversal detail.** The landing now has deliberate composition and a connected route, but the
   ridge and inlet use the shared heightfield. Extend the distinctive cove, stepped cliffs and exposed rock silhouettes
   with authored geometry where needed. Restoring the disabled cave, connected cave systems and cliff overhangs
   requires geometry and traversal support beyond this heightfield. Refine structure collision beyond the current
   deck and radius approximations, and inspect grounding on steep or uneven terrain.
4. **Coherent sea and sky.** Water currently reflects an analytic sky/cloud approximation, not the complete visible
   cloud volume, island and vegetation. Develop a shared environment/reflection representation and object-contact
   foam; consider an ocean spectrum only if reference motion and measured cost justify replacing the Gerstner waves.
5. **Asset and frame budgets.** Review prop LODs, atlas gutters and alpha coverage through mip levels, grass overdraw,
   cloud cost and shadow distance on the target GPU. Reserve high-frequency detail for nearby surfaces while keeping
   the large colour masses and silhouettes readable. Validate the chosen budget before increasing density/resolution.

Rare's [SIGGRAPH technical-art paper](https://history.siggraph.org/wp-content/uploads/2022/09/2018-Talks-Ang_The-Technical-Art-of-Sea-of-Thieves.pdf)
describes an FFT ocean with stylised scattering/foam and an artist-controlled geometry-based cloud system. Its lesson
for this project is to choose techniques around the intended image and frame budget; copying one feature alone does
not reproduce the result. Rare's [Art of Adventure](https://www.seaofthieves.com/tr/news/archive/a-closer-look-at-the-art-of-adventure)
is an additional visual-direction reference. The implementation roadmap above is specific to this project's source.

AMD's [FSR 3.1.6 integration documentation](https://gpuopen.com/manuals/fsr_sdk/techniques/super-resolution-upscaler/)
calls for motion vectors on alpha-tested coverage and vertex effects, plus reactive masks for suitable blended
content. NVIDIA's [DLSS programming guide, March 2026](https://raw.githubusercontent.com/NVIDIA/DLSS/main/doc/DLSS_Programming_Guide_Release.pdf)
also documents motion-vector and history-reset requirements. These support the dependency order above; integrating
an upscaler alone would not supply this engine's missing deformation history.
