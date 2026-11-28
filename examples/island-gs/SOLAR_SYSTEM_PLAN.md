# A&GPU solar system - current handoff

Updated 2026-11-02. Repository: `C:\Users\Shadow\Desktop\workspace\sbox-public`.
Branch: `feature/island-spaceflight`. Push only to `origin` (`Ardivaba/sgpu-public`), never upstream Facepunch.

## Current state and immediate next step

The solar implementation is now integrated into **production** `examples/island-gs`: 18 new/changed
GSharp files, the 32-body scene, body materials/rings, floating origin, actor attachment and precomputed orbit
assets. Production Code matched the reviewed staging hashes at integration. The scene was regenerated from
the production base to retain relative asset paths; do not copy the staged scene over it blindly.

Full GSharp compilation passed. The final strengthened orbital GPU suite passed **6,656 body comparisons**
across seven cases. The final actor suite, including the exact static-body branch, passed **5,244 carry
comparisons and four moving-sphere checks**. These establish the numerical/update contracts. Next: full-scene solar visuals and GPU performance against the
sustained 120 FPS target.

The latest recorded visual attempt started **2026-11-02 15:52:38 UTC**, PID **15976**: a headless eight-frame
ground render and shader-cache warmup. This is not an interactive game window. Source is frozen for that run.
Check the process and logs before starting any other GPU work; a saved PID is not reliable after restart.

- Launch metadata: `tests/out/solar-system-work/visual-progress.json`.
- Logs: `tests/out/solar-system-work/ground-visual.stdout.log` and `.stderr.log`.
- Frozen visual project: `tests/out/solar-system-work/project`.
- Solar shader cache: `tests/out/solar-system-work/cache`.
- Native player: `tests/out/ground-final-build/sgpu-player.exe`.
- Earlier warm cache: `tests/out/ground-optimization/cache`; preserve both caches.

Next: finish/inspect that render, check representative worlds and transitions, then profile the complete scene.
Reuse compiled caches. Do not restart a live shader compile or claim the updated standalone is open without
verifying its window. Commit/push the integrated checkpoint as requested; do not describe unfinished visual
validation as complete. A PC restart does not cancel or pause the authorized solar work.

## User request and confirmed choices

Implement our Solar System in GSharp. Earth keeps its 1,300-metre radius, authored island, ocean/land
distribution, vegetation, cave, pier and flat-to-globe projection. Use realistic relative Sun/planet/moon
sizes, appropriate surfaces and atmospheres, Saturn's rings, and precomputed orbital paths with GPU lookup.

The user confirmed up to **five moons per planet**, further orbital-distance compression for practical travel,
and saving the plan/research to Desktop plus committing/pushing before their PC restart, then continuing.
They also permit an explicit GSharp serial-update capability as described below; no compiler restriction has
been removed by this solar implementation.

Implemented defaults selected for those requirements:

- Mean-radius scale: `1300 / 6371.0084` game metres per physical kilometre, approximately 0.20405.
- Planetary orbital distances use that scale times **0.02**; moon distances use the body-size scale times **1**.
- `TimeScale = 120` physical seconds per game second, configurable and nonnegative. Zero stops orbital motion
  while floating-origin rebasing remains active. Period ratios are preserved.
- Earth is about 610.5 km from the Sun; Neptune about 18,360 km. Mercury's perihelion is about 188 km from the
  Sun's centre, outside its 141,957.119 m radius. Earth's Moon takes about 5.5 game hours; Phobos 3.8 minutes.
- Body-size ratios are not inflated for visibility. Distant small bodies use subpixel coverage.

The catalogue is Sun + eight planets + 23 moons = 32 bodies. The runtime reads its track count from the atlas;
it does not hardcode 32. Its allocated buffer capacity is 4,096 rows, also bounded by texture capacity.

| Parent | Included moons |
| --- | --- |
| Mercury | None |
| Venus | None |
| Earth | Moon |
| Mars | Phobos, Deimos |
| Jupiter | Io, Europa, Ganymede, Callisto, Amalthea |
| Saturn | Titan, Rhea, Iapetus, Dione, Tethys |
| Uranus | Miranda, Ariel, Umbriel, Titania, Oberon |
| Neptune | Triton, Proteus, Nereid, Larissa, Galatea |

## Implemented runtime and asset contracts

`tools/bake-solar-orbits.mjs` produces `solar/orbits.bin` and `solar/orbits.json` from the sourced catalogue.
`tools/build-solar-scene.mjs` creates the scene and `solar/scene-bodies.json`, preserving Earth's entity ID and
authored content. The complete orbit atlas is approximately 20.35 MB. Format details and commands are in
`tests/solarorbits/README.md`.

- The RGBA32F DataTexture has an int32 width/height header, a directory, and 8,192 periodic Hermite segments
  per orbit. Each segment stores an integer 1,024 m sector, a small residual position, endpoint displacement
  and two time-scaled tangents. Offline double-precision calculations avoid huge float endpoint subtraction.
- Runtime `SolarPosition` uses **Sector (Vector3Int) and Offset (Vector3)**, normalized to [-512,512) per axis.
  Parent tracks compose in that representation. Origin subtraction precedes conversion to local float centres.
  Rebases change integer origin sectors directly, preserving residuals even across far teleports.
- Each orbit's phase is a pair of uint32 words (`PhaseHigh`/`PhaseLow`), avoiding an ever-growing float clock.
  These are phase bits, not floating-point high/low position pairs. No runtime CPU orbital integration/readback
  or N-body simulation was added. Tracks are periodic two-body approximations at the catalogue epoch.
- One `SolarSystem`, order -1000, publishes its own buffers, origin, `RebaseDelta`, `ShiftTick` and Sun state.
  Each `PlanetBody`, order -40, reads its row and writes its own fields. `IslandPlanet` (-30), ship (-20), player
  (-10) and later consumers then apply their own frame updates. Existing dispatch barriers provide visibility.
  GSharp still prohibits direct writes to another component. Messages remain next-tick; Tick kernels run after
  all fixed callbacks and cannot replace this ordering. `SolarWorld` helpers are read-only.
- Initial Earth centre stays (0,-1300,0). The whole orbital coordinate frame is rigidly rotated to retain the
  original island's sunlight direction; axes use that same rotation. `SolarSector`/`SolarOffset` are body anchors.
  `PreviousCenter` is the old centre rebased into the new origin. `CenterDelta` is physical orbital displacement
  excluding the rebase; `LinearVelocity` divides it by the simulation step. Stale/stopped controllers yield zero
  movement. Static `OrbitIndex=-1` bodies also retain split anchors; explicit Center edits relocate them.
- Actors shift current/previous canonical poses once per tick. Grounded/parked actors follow body displacement;
  departing ships retain orbital velocity independently of B thrust multiplication. Same-tick observer helpers
  account for actors that update later. Relative sweeps handle fast small moons. Render-centre history runs at
  render cadence for attached particles. Remote vegetation caches body-relative roots, not absolute positions.
- `PlanetBody` exposes Kind (0 Earth, 1 Rock, 2 CloudyRock, 3 Gas, 4 Star), MaterialStyle, Tint, Axis,
  AtmosphereDensity/Height, Relief and ring radii/opacity. `HasOcean`, `HasVegetation`, `HasSurface` and
  `SurfaceHeightLimit` gate terrestrial effects. `SafeRadius()` now clamps at 0.1 m: Phobos is about 2.261 m and
  Deimos 1.265 m. Solar-body fold/assist altitudes scale by min(1, radius/1300), preserving Earth/legacy behavior.
- Gas giants/Sun remain spherical with no landable surface. Rocks can have negative dry relief. Ocean, vegetation,
  clouds, underwater fog, terrain culling and nuclear water coupling respect body type. Saturn's rings use bounded
  traced compositing rather than opaque rectangles. Closest-approach sphere math reduces distant cancellation;
  camera far ranges were extended. These rendering paths still need full-scene visual/performance validation.
- `PlanetSpace.HasPhysicalSun`, `SunDirectionAt` and `CanonicalSunDirection` use direct-index early-return
  iteration, avoiding repeated entity resolution inside deep shaders. Stopping motion retains physical sunlight.

## Completed validation and known limits

- Final seven-case orbital GPU run: 6,656 body comparisons; startup, Galatea/Deimos rebases, zero time scale,
  phase wrap, controller pause/resume and stale-dispatch recovery. No invalid values or update-order failures.
  Maximum position error 1.382 mm; physical-delta error 1.420 mm. Static anchors and near-origin round trips
  stay within 0.0611 mm. Far local floats differ by at most one component ULP; a documented half-ULP tie caused
  the earlier bit-equality oracle failure, not anchor drift. Results: `tests/out/solar-orbits/results.json`.
- Final actor GPU run: 81 actors, 12 cases, 5,244 carry comparisons, four sweeps; zero failures/invalid values,
  maximum position error 1.091 mm, zero boost-carry difference. Large-rebase precision error zero; its naive-order
  negative control loses 0.125 m. Includes the exact static-anchor body branch. Results:
  `tests/islandspaceflight/out/solar-world/result.json`.
- Offline interpolator: 9,600 analytic comparisons, worst Float32 error 2.843 mm (Neptune), exact periodic seam.
- Full production-equivalent GSharp compilation passed before integration. Visual shader/pipeline compilation
  is a separate step; no full-scene solar image or sustained GPU-performance result is claimed yet.
- Independent scale audit: complete moon-system radial envelopes remain disjoint for every orbital phase.
  Minimum Sun/Mercury clearance 45.275 km; Venus/Earth-system gap 71.281 km. This is geometric spacing validation,
  not a claim of N-body stability. See `tests/out/solar-research/scale-review.json` and `review-scale.cjs`.
- Independent scene audit: all 32 IDs/parent indexes, radii, linearized palettes and Saturn bounds match sources;
  planet axes match the shared rotation within 3.2e-16. Earth retains entity 100, centre (0,-1300,0), radius 1300
  and authored content. See `tests/out/solar-research/scene-review.json`.

Remaining review items: inspect subpixel planets, ring transparency/depth, close terrain, moving moons, boarding,
projection transitions and cache stability in actual images/motion. Profile the two fullscreen body scans before
claiming performance. At 120x time Amalthea moves 10.83 m/tick, Deimos 0.552 m/tick and Phobos 0.885 m/tick;
the tested relative sweep is important. Uranus/Neptune are only about 0.43/0.28 pixels across from Earth at 768p.

Two generic edge cases were reported without changing the frozen launch candidate: a scene with no Home and a
static first body can fail to choose an orbit-linked initial anchor; HomeBody's fallback can also select a star.
Far teleport round trips can introduce float rounding into render-centre history even with precise split physical
anchors. The authored Earth-Home scene and continuous nearby rebases do not exercise those generic cases.

## Primary research and preserved source facts

- [NASA metric planetary fact sheet](https://nssdc.gsfc.nasa.gov/planetary/factsheet/)
- [NASA Sun fact sheet](https://nssdc.gsfc.nasa.gov/planetary/factsheet/sunfact.html)
- [JPL planetary physical parameters](https://ssd.jpl.nasa.gov/planets/phys_par.html)
- [JPL satellite physical parameters](https://ssd.jpl.nasa.gov/sats/phys_par/sep.html)
- [JPL satellite mean elements](https://ssd.jpl.nasa.gov/sats/elem/)
- [JPL approximate planetary elements and Kepler formulae](https://ssd.jpl.nasa.gov/planets/approx_pos.html)
- [JPL Horizons API](https://ssd-api.jpl.nasa.gov/doc/horizons.html)
- [NASA planet sizes and locations](https://science.nasa.gov/solar-system/planets/planet-sizes-and-locations-in-our-solar-system/)
- [NASA Saturn ring table](https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html)
- [Oxford true-color research](https://www.ox.ac.uk/news/2024-01-05-new-images-reveal-what-neptune-and-uranus-really-look-0)

Tracked research: `tools/solar-system-data.json` and `tools/solar-system-appearance.json`. Raw downloads, source
index, Horizons fetcher and J2000 elements for 23 moons are in `tests/out/solar-research/`. Desktop's
`Solar System Research` holds raw research, reviews, staged snapshots and an `orbit-implementation` backup.
Never silently replace missing measurements with guesses.

Moon orbital elements are J2000 ecliptic, not parent-equatorial/Laplace-plane inclinations. Triton's ecliptic
inclination therefore differs from its familiar 156.8-degree inclination to Neptune's equator. Preserve source,
epoch, units, parent and reference plane. These frozen Kepler tracks are not a perturbed JPL ephemeris.

Verified planetary obliquities: Mercury 0.034, Venus 177.36, Earth 23.44, Mars 25.19, Jupiter 3.13, Saturn 26.73,
Uranus 97.77, Neptune 28.32 degrees. J2000 pole RA/Dec and normalized ecliptic vectors are recorded. Use IAU north
pole plus signed rotation period; do not flip Venus/Uranus again using obliquity. All eight vectors are unit length
within 1e-12. Sun pole metadata currently uses a different shape and the renderer falls back to global up for its
unused star axis. Detailed moon spin/libration models remain pending; do not blindly synchronize Nereid.

| Saturn region | Inner radius km | Outer radius km |
| --- | ---: | ---: |
| D | 66900 | 74510 |
| C | 74658 | 91975 |
| B | 91975 | 117507 |
| Cassini division | 117507 | 122340 |
| A | 122340 | 136780 |

These radii are measured from Saturn's centre. Source optical-depth ranges/F-ring inner edge are retained;
the Cassini division has sparse material and unspecified narrow gaps are not invented measurements. The current
rendered radial profile is artistic. Use Saturn's pole for ring orientation.

Mercury/Moon use cratered grey rock; Mars red-brown dry terrain/polar ice; Venus opaque cream clouds; Jupiter
tan/white bands and storm structure; Saturn pale gold bands/rings. Uranus/Neptune use muted green-blue, with
Neptune somewhat bluer rather than enhanced Voyager blue. Moons retain observed rock/ice/sulfur character.
Only Earth has 71% exposed liquid water; Titan has localized hydrocarbons and other ocean candidates retain water
beneath ice. Appearance references exist for every body. Palettes, procedural detail and optical strengths are
explicit artistic parameters, not measured global maps. Measured global colour/height maps, irregular moon meshes
and detailed ring optical-depth profiles remain future work.

## Authorized GSharp serial-update follow-on

The user permits a GSharp serial-update capability if justified. The saved read-only engine review is:
`C:\Users\Shadow\Desktop\Solar System Research\cross-component-write-review.md`.
It is a proposal, not an implemented feature or permission to remove ordinary cross-component safety checks.
The current owner-written solar implementation remains the launch candidate.

The proposed first scope is explicit `[Serial]` on fixed lifecycle updates: one GPU invocation visits eligible
instances in stable order, retaining type order, lifecycle filters and the existing dispatch barrier. Allow only
guarded public scalar/vector/reference State/Local field writes through the serial root's checked call graph.
Keep ordinary callbacks/kernels parallel and restricted; keep remote methods read-only initially. Foreign
transforms, Enabled, lifecycle/owner flags, resources, atomics and arbitrary foreign buffers stay outside the first
scope. Messages/RPCs must retain their queued/routed behavior. Do not silently serialize arbitrary methods.

Before enabling it, validate compiler rejection from unannotated/parallel/read-only roots, helper propagation,
0/1/2/>64 writer instances, same-dispatch visibility, missing/destroyed targets, alias/evaluation semantics,
lifecycle return/filter behavior, hot reload/cache metadata and web parity. Snapshot merging is not a
general rollback system; State/Local/owner-predicted merges can break origin/actor invariants. Network-safe rebasing
needs a separate coherent frame/authority policy. No serial compiler/runtime change or GPU test was made yet.

## Prior improvements to preserve

Earlier pushed checkpoints: optimization `2b1a4267c`, atmosphere/flight `32213adfb`, initial solar catalogue
`43a93e57a`. Check current git status/log for later checkpoints; process sessions/subagents may not survive restart.

- Ship Sensitivity remains 0.36 (3x). Near-surface assist preserves pitch, roll and intentional climb.
- B supplies 40x normal / 10x Shift travel speed and removes its multiplier on release; ordinary spool/damping
  remains. Conservative body envelopes and adaptive travel substeps prevent high-speed tunnelling.
- Continuous atmosphere/fog optical limits, eight-sample air, prepared projection/geography queries and unused
  native pipeline elimination must be preserved. Native binary includes shader-cache checkpoints and typed
  headless initialization.
- Prior GPU regressions passed: byte-identical optimized HDR/depth/IDs (including continuation rays and 67 types),
  65,536 protected-cap rays, six ocean cases/18,432 samples, 16,384 atmosphere rays/four radii/256 body comparisons,
  1,024 fog parity plus 1,024 first-bend checks, 12 flight cases, and typed startup initialization.
- Native build passed. Broad managed build still has the missing public-artifact manifest; format reports existing
  whitespace/EOL issues; managed test builds have CS2012 output locks. Those broad gates are next to fix.

Historical 1280x768 GPU profiling before the latest atmosphere/flight/solar additions (128 frames, first 32 excluded):

| View | Old GPU median | Optimized GPU median |
| --- | ---: | ---: |
| Arrival | 94.0745 ms | 25.2790 ms |
| Grove | 95.8285 ms | 27.1865 ms |
| Cave | 118.4045 ms | 28.9925 ms |
| Transition | 55.6290 ms | 10.8525 ms |
| Orbit | 9.8430 ms | 6.3595 ms |

These short measurements do not meet or establish a sustained 120 FPS ground target. Historical report:
`tests/islandspaceflight/out/performance/checkpoint-2b1a4267/2026-11-02T14-03-38-614Z-17636/profile-1793628236228/report.json`.

## Resume and communication

1. Check git/origin state, this handoff and the saved visual-process metadata/logs. Do not duplicate an active GPU run.
2. Finish visual warmup and inspect ground plus Earth/Mars/Jupiter/Saturn/tiny-moon views, transitions and moving
   attachments. Keep one GPU lane; parallelize read-only reviews, CPU preparation and independent coding.
3. Profile the full 32-body scene, address measured issues, and rerun only relevant checks for resulting changes.
   Runtime source is now production; freeze or use isolated copies during active visual tests/playtests.
4. Launch the updated interactive standalone when requested/ready using completed caches, with no implicit timeout.
   Verify a real window before reporting it open. Preserve source/data/asset hashes and the original Earth content.

Continue autonomously under confirmed choices, using subagents. When asked progress, distinguish source compile,
driver/pipeline compile and a running window. For "how long until it opens", give a short qualified estimate.
Do not delay a requested launch with unrelated suites or ask again for already granted permission.

Separate export research remains unimplemented: native player can ship generated GLSL/SPIR-V without developer
tools, but driver caches require compatible vendor/device/pipelineCacheUUID. A signed compatible-cache service is
only a future idea. Generic island publishing ignores SgpuNativeProject and would export its camera-only preview;
its 120-second no-compiler smoke timeout is too short for cold pipeline creation. Do not promise Steam-ready export.
