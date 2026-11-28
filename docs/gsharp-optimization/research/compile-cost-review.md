# Solar shader compile-cost review

Read-only review, 2026-11-02. No game/engine source edits and no compiler or player/GPU execution. The current launch candidate remains frozen. Compare source semantics against commit43a93e57a; observations of generated code below use `compiled-production` before the vegetation field-name repair.

## Main finding

The new generic helpers make Earth-only render entry points reach substantial non-Earth code. Runtime gates skip work while playing, but do not reliably remove that code from driver optimization. The main candidates are Earth-specific fog, geography and orbital-color helpers. Preserve exact math, sample counts, shadowing and dynamic sunlight; this can be a structural optimization with no intended visual change.

The physical Sun helper is already a short lookup of the first enabled SolarSystem. It does not evaluate orbital tracks or loop all32 bodies. Changing the scene's instance count does not create32 material shader variants. The expensive expansion comes from reachable code and repeated sampling, not one separately generated shader per planet.

## Verified reachable paths

Generated function reachability was traced by parsing definitions/calls in `tests/out/solar-system-work/compiled-production`. This is source reachability, not post-optimization SPIR-V instruction counts or a measured allocation of compiler time.

| Entry point | Reachable functions | Reachable source characters | Newly generic path |
|---|---:|---:|---|
| Ocean.SeaPixel |218|97,598|Fog -> FogIn -> BodyAir; ShadeSurface -> ShadeSeabed -> SampleChartIn -> VirtualBodyMap -> RockCell -> RockField|
| Ocean.SeaVertex |101|38,249|Displaced -> WaveScaleIn -> SeabedHeightIn -> HeightAtIn -> SampleChartIn -> VirtualBodyMap -> RockCell -> RockField|
| Ocean.DrawFarOcean |142|64,075|BlendSurface -> OrbitalColor -> ShadeBody -> gas/star/rock/Earth materials; BodyAir|
| Terrain.DrawGround |254|123,752|Fog -> BodyAir; BlendSurface -> every orbital body material|
| PlanetTerrainPatch.GroundPixel |200|97,483|ShadeRemoteIn -> rocky/Earth local shading; BlendSurface -> every orbital body material|
| PlanetTerrainPatch.GroundVertex |59|25,770|SurfacePointIn -> HeightAtIn -> generic rocky/Earth fallback|

Whole generated unit sizes: Ocean119,423 characters, Terrain136,388, PlanetTerrainPatch106,542. These include other entry points and unused functions, so their sizes are not standalone shader cost estimates. Existing old warm-cache directories are earlier code revisions without OceanFrame/FogIn; they are not valid exact43a93 baseline measurements and should not be used for claimed percentages.

## Exact specialization candidates, in priority order

1. **Earth geography throughout the ocean.** `Ocean.Supported()` permits only no active body or `body.HasOcean`; `HasOcean` is exactly `Kind == 0` (`PlanetBody.gs:88`). Nevertheless ocean displacement, normal estimation and refracted seabed sampling reach `VirtualBodyMap`, whose rocky branch calls four `RockCell` evaluations, each containing16 crater evaluations. The cached path usually avoids those at runtime, but the fallback remains reachable and is duplicated through repeated samples. Add exact Earth counterparts for `SampleChartIn`/`HeightAtIn` that keep the same map, seed, protected-home cap and bilinear `VirtualMap`, but never reference `RockField`. Route both Ocean.SeabedHeightIn and the remote seabed normal/material path through them. Specializing only the top-level ocean shader or setting a local Kind variable is less reliable than excluding the unwanted helper references from the generated call graph.

2. **Earth fog with the existing prepared frame.** Extract the existing Earth portion of `Light.FogIn` into `FogEarthIn`, with identical arithmetic and inputs. Keep generic FogIn as a dispatcher for general props/ship/terrain. Ocean can call the Earth path safely under Supported; no rain/atmosphere samples need removal. Both marine and curved atmosphere portions remain, including auxiliary-view behavior that takes Render.CameraPosition for the view ray and Camera.Main.WorldPosition for marine-eye haze. Current FogIn newly reaches BodyAir's star, vacuum, Earth and non-Earth atmosphere branches; BodyAir also contains an8-sample non-Earth integrator in addition to the existing Earth AirIn. The current guards may make branches semantically unreachable, but repeated storage-buffer body resolution makes optimizer proof harder.

3. **Earth orbital transition color.** `BlendSurface` calls generic `OrbitalColor -> ShadeBody`, so authored terrain and far ocean now include gas bands, storm structure, star granules, rocky craters and non-Earth atmosphere. Extract `ShadeEarthBody`, `EarthBodyAir`, `EarthOrbitalColor` and `BlendEarthSurface` preserving the exact existing Earth path, including dynamic SunDirectionAt, geography/seed, ocean glitter, orbital clouds and atmosphere. Its geography sampling must also use the Earth leaf path; otherwise the generic fallback still imports RockField. Ocean is rigorously Earth-only. Authored Terrain currently checks `PlanetSpace.IsHome`, which tests Home independently of Kind; Earth specialization is exact for this project's Home Earth contract, but do not claim it preserves arbitrary scenes where Home is manually assigned to a non-Earth body. Validate/enforce that authoring contract before globally changing the API behavior.

4. **Solid-body orbital transition for PlanetTerrainPatch.** This patch intentionally renders Earth and rocky/cloud-covered solid worlds and cannot become Earth-only. Its FrameIn requires HasSurface and radius>=64, yet its BlendSurface reaches GasColor and star shading through ShadeBody. A `BlendSolidSurface`/`ShadeSolidBody` leaf can exclude only Kind3/4 while retaining Earth, dry rock, Venus/Titan, all actual relief/atmospheres, and the exact projection fade. Do not remove the rocky fallback or reduce normals/material quality merely to shrink this shader. A later separate Earth/rock entry-point split could shrink individual pipelines further, but adds pipeline variants and should be measured, not assumed faster overall.

5. **Prepared Sun/environment values.** `CanonicalSunDirection` changed from a constant to a short first-enabled SolarSystem lookup; generated Ocean/Terrain each contain six call sites plus its definition, patch four plus definition. Reuse its exact value in a prepared light context rather than repeating lookup inside deep sampling helpers. For point-dependent `SunDirectionAt`, carry a prepared SunCenter/HasSun/ObserverSunDirection record and compute the same normalized delta at each point. Do not substitute observer direction for per-surface direction or restore a constant: that changes lighting/parallax. Existing OceanFrame/PlanetFrame/Env inputs provide natural places for preparation, but avoid field names that collide with native component macros.

Potential gains remain unmeasured. A driver may already eliminate some branches, and source size is not linearly proportional to compile time. Measure exact pipeline creation time in isolated old/new caches after a focused HDR/depth parity comparison; keep the user's current warm cache intact. Do not start another long A/B compile during their requested launch.

## Macro collision found during current warmup

Root reported four RemoteVegetation GLSL failures after the long warmup. Independent source confirmation:

- Generated `RemoteVegetation.glsl:10`: `[Property] int Kind`.
- Generated `RemoteVegetation.glsl:76` (`PlanetGeography.gs:10`): user struct member `int Kind`.
- Native `comp_codegen.c:238` defines own fields as bare object-like macros, e.g. `#define Kind RemoteVegetation_Buf()._sgD[_sgIndex].Kind`, before user code.
- The preprocessor expands tokens after `.` too. Both the struct declaration and `query.Kind` become invalid. GSharp semantic compilation succeeds because it does not parse the assembled native prefix.

Renaming only RemoteVegetation.Kind to VegetationKind plus its scene/generator properties is the narrow game repair; renaming the shared geography member would alter reachable source in every heavy shader. However native prefixes include all component schemas (`comp_shared_glsl`), and `core/compile.c:183-186` hashes the full expanded source. The vegetation rename may invalidate other SPIR-V source keys too. Driver-cache reuse may keep unchanged reachable shaders quick, but only four recompiles cannot be guaranteed.

Durable GSharp hygiene: use a single per-symbol naming map for user struct declarations and all reads/writes/with/initializer accesses. Reserve generated names against component-field and engine macro names, or stop exposing bare storage macros to generated GSharp. `Unit.StructName:699` and `FuncEmitter.Expressions` currently use `Symbols.Safe(memberName)` without the component-field collision set. Test a component field and nested struct field with the same name, including Kind/Position/Enabled, and assemble/compile native GLSL rather than checking only GSharp output strings.

## Existing early validation route

`comp_precompile` (`src/components/comp_module.c:2876`) already calls `compile_programs(NULL, ...)`, producing all assembled SPIR-V without Vulkan pipeline creation; it is used by `sg_compile_project`. A CPU-only preflight of all missing SPIR-V before expensive driver warmup would have caught this error early. Future startup can split those stages, preserve cached artifacts and only begin driver pipelines after all sources validate. That is an engine workflow improvement, independent of Earth shader specialization. No such runtime change was made during this review.
