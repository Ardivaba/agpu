# Island spaceflight checks

Use the current native build and canonical GSharp compiler. Scene shader changes need their separate generator:

```powershell
node src/scene/gen_shaders.mjs
node build.mjs --no-copy --build-dir tests/out/spaceflight-build
$env:SGPU_TEST_PLAYER = (Resolve-Path tests/out/spaceflight-build/sgpu-player.exe).Path
node tests/islandspaceflight/flight.mjs
node tests/islandspaceflight/flight.mjs --remote-only
node tests/islandspaceflight/culling.mjs
node tests/islandspaceflight/patch.mjs
node tests/islandspaceflight/terrain-trace.mjs
```

`flight.mjs --prepare-only` copies and CPU-compiles the actual production ship, mesh tracer, walker, planet mapping,
ground, cave and deck components. The fixture substitutes simple lighting, calm water and absent props; it does not
claim to validate the full island's visual appearance. Keyboard input exercises boarding, ascent above 45 metres,
unfolding/refolding while moving, rejected high-altitude landing, descent, landing and return to walking. A separate
case pitches through vertical and switches between cockpit and chase cameras. The observer checks actual GPU state,
finite orthonormal axes, chart agreement and movement continuity; it never writes controller state.

The longer space cases (`--orbit-only` runs just these) reach at least 2 km altitude, complete an unfold/refold there,
then descend and land back at the island. A separate fast tangent pass crosses the day/night radial directions and
travels beyond the walker's 650-metre chart boundary. Every tick checks ground/sea clearance and finite positions.
These are powered free flight checks, not a claim of gravitational orbital mechanics. The tested return reached
6.83 km; the tangent pass reached 118 km while retaining a valid camera and planet clearance.

`--remote-only` starts the same controllers on the calibrated gentle continental site at chart `(340,-2200)`.
Only the fixture's initial viewpoint and ship parking property change. The actual geography bakes normally;
keyboard input boards, ascends, descends, lands and walks away. The observer checks ground contact and verifies
that walking stays beyond 2 km instead of being clamped to Tidewatch's former 650-metre boundary.

`culling.mjs --build-only` prepares a small GSharp custom mesh and builds the native readback test without running it.
The full test compares rasterized entity IDs, HDR pixels and shadow-map depth. Its authored box is outside the camera
and sun frusta, while its projected box is inside. Turning off the curved-bounds flag must remove it; radius zero
must match normal flat culling exactly. An independent editor view checks Unrolled projection/culling and verifies
that its override does not leak into the game view. A second fixture loads the real fighter BVH and checks the
same independent view override against its cached simulation pose. The runner refuses to start while a player process is active.

All native checks enable Vulkan validation. Logs, component dumps, binaries and screenshots stay in ignored `out/`.

`flight-assist.mjs --prepare-only` copies the complete production fixed-step ship controller and CPU-compiles a small
fixture. Running without that flag checks level flight around small, translated and larger bodies, deliberate climb
and roll, fast near-ground collision steps, and nearest-body handoff. Paired space runs compare actual velocities with
and without B at fixed ticks, including release, Shift changes and manual turning; normal thrust/spool must remain
equivalent after removing B's multiplier. Native bootstrap values set only the initial pose. The fixture omits rendering
and uses a sea-level ground oracle, so the existing full flight checks still cover authored terrain and landing.

`patch.mjs` renders the real displaced terrain mesh and reads native entity IDs. Disabling the mesh must remove
those pixels. A GPU observer samples 126,976 triangle interiors against the continuous geography height and checks
the error more tightly within eight metres of the player. Its simple lighting isolates geometry from art.

`terrain-trace.mjs` is a CPU supplement: it compares the raster window plus bounded distant traversal against a
dense 0.5-metre scan through the calibrated map, from six orbital and six 1.65-metre near-ground viewpoints.
`--height=2160` checks a smaller pixel tolerance; `--trace-only` reproduces the old near-horizon march failures.
It does not replace native globe captures or measure rendering performance.

`protected-cap.mjs` checks the remote terrain's conservative skip through the protected home cap against an
independent spherical inverse-projection oracle. It exercises flat and bent views, cap boundaries, antipodes,
tiny planets and large absolute coordinates, including float-rounded calculations and an unsafe-bound negative
control. `protected-cap-gpu.mjs` extracts the production skip verbatim and checks it with the actual GSharp
inverse projection on 65,536 GPU rays; `--prepare-only` compiles that fixture without GPU work. Neither test
reduces terrain march budgets or establishes a rendering-performance result.

`performance.mjs` benchmarks the complete production scene without adding a component or editing GSharp source.
Arrival, grove and cave use the normal V viewpoints; transition and orbit initialize existing ship state through
the headless player's `--set-component` option. Every view keeps the same component layout and shares a shader
cache. Source snapshots, referenced assets, player/compiler binaries and final controller poses are checked.
`--baseline=<commit>` compares historical sources using the same current assets and binaries; `--manifest` reuses
frozen fixtures, and `--order=current-first` reverses the paired A/B order. It refuses to start while another native
player is active. The default only prepares snapshots; GPU runs require `--profile` or `--benchmark`.

```powershell
node tests/islandspaceflight/performance.mjs ground --prepare-only --view=arrival,grove,cave,transition,orbit
node tests/islandspaceflight/performance.mjs --manifest=<manifest.json> --benchmark
```

Profile mode runs 128 frames with named GPU scopes; benchmark mode runs 360 frames and excludes the first 120.
Startup has no automatic timeout, so a cold driver pipeline can finish. The runner records its child PID/log
immediately and emits progress every 30 seconds. `--timeout-ms=<positive value>` explicitly imposes a deadline;
interrupting an unfinished pipeline may require compiling that pipeline again. Performance comparisons concern
the measured interval and should be repeated in reversed order before interpreting small differences.

`world-views.mjs` copies the complete production world into an isolated fixture and adds a fixed review camera.
The `north`, `west`, `south` and `east` views inspect the globe; `coast` inspects a remote shoreline, and `home`
and `night` use the arrival view. Normal captures run 20 frames with Vulkan validation. They check that the
cloud compute pass follows the review camera, and do not report a performance qualification.

```powershell
node tests/islandspaceflight/world-views.mjs west
node tests/islandspaceflight/world-views.mjs coast
node tests/islandspaceflight/world-views.mjs home --benchmark
```

`--benchmark` uses 1920 by 1080, disables validation/profiling, and measures the final 240 of 480 frames. Its
summary includes source/binary hashes, median, p95, maximum, and the number of GPU and wall-time samples above
8.333 ms. It checks only that recorded interval, not sustained 120 FPS across the game. These runners leave an
active standalone player alone. Prepare-only modes and CPU calibration can run while someone plays.

`nuclear.mjs` drives the actual projectile, arsenal and particle callbacks through eight native cases: land,
ocean and mixed-coast impacts, an airburst, an unfolded high-altitude blast, single-slot reuse, four rapid
launches with full-pool rejection and newest-first detonation, and reuse after all four slots expire.
The fixture keeps 4,096 background particles alive while checking warhead debris, dropped requests,
surface classification, projection continuity, zero firing-timer rejection and absent audio. Expensive volume
rendering is omitted from this control test. Use `--case=pool-latest-busy` for the short rapid-fire check.

`nuclear-views.mjs` captures the complete production world with a fixture-only seeded detonation, followed by
normal simulation and volume rendering. Choose `ground`, `ocean`, `coast`, `air` or `vacuum` combined with
`-fireball` or `-mature`. `BLAST_COUNT=4` exercises all four image pairs and the shared primary-ray budget.
It checks the actual volume camera, generated pixels, surface state and Vulkan validation; still captures
do not establish motion quality or a frame-rate budget.

```powershell
node tests/islandspaceflight/nuclear.mjs
node tests/islandspaceflight/nuclear-views.mjs ocean-mature
$env:BLAST_COUNT = 4
node tests/islandspaceflight/nuclear-views.mjs ocean-mature
Remove-Item Env:BLAST_COUNT
```

`tests/uiparticles/run.mjs` separately exercises UI drawing/input and manual particle bursts together.
The test catches both a shared-buffer binding collision and duplicate startup emission after a zero-delta
first frame. With the repaired native runtime it retains exactly 4,096 startup particles plus 96 manually
spawned particles, while the UI remains visible and clickable.

`solar-world.mjs` checks floating-origin actor carry using the exact `SolarWorld` and `PlanetBody`, the actual
actor-owned `ApplySolarFrame` methods, and the planet/warhead frame-update prefixes. A controlled orbit
publisher supplies body motion; minimal actor components set up and check only their own fields. It covers
parked/near-surface/transitional/inertial ships, B carry parity, same-tick idempotence, observer ordering,
walking attachment, missing/inactive walker bodies, previous render-frame centres and nuclear stages.
This is a frame contract test, not a full controller, ephemeris or image test. Source hashes are recorded.

```powershell
node tests/islandspaceflight/solar-world.mjs --source-project tests/out/solar-system-work/project --prepare-only
node tests/islandspaceflight/solar-world.mjs --source-project tests/out/solar-system-work/project
```

The default source is the production island project. The prepared fixture contains 81 controlled actors,
four solar radii from 1.265 to 14,200 m, a tiny unscaled legacy body, and alternating 1,024 m grid rebases.
Its 5,244 carry comparisons, four moving-sphere checks and large-rebase precision case allow at most 1 cm
position error, accounting for float32 rounding at the largest local coordinates. The GPU runner refuses
to start while another standalone player is running; `--prepare-only` performs CPU compilation only.
