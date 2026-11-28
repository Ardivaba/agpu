# Dynamic global illumination for A&GPU — plan

Status: plan, 2026-11-04. Goal: a Lumen-class dynamic GI (diffuse + specular, infinite bounces, sky occlusion, emissive
light) that looks better and runs faster than Lumen in *our* engine, by exploiting what a GPU-first engine knows that a
CPU-driven engine does not. Working name below: **Radiant**.

## 0. Sources and licensing

Unreal Engine 5 is source-available under the Unreal EULA, not open source: studying it is permitted, copying its code is
not, and UE code must not be combined with code under other terms. Radiant is designed from published material only:

- Epic: *Lumen: Real-time Global Illumination in Unreal Engine 5*, SIGGRAPH 2022 Advances course (Wright, Narkowicz,
  Kelly) — https://advances.realtimerendering.com/s2022/ ; *Radiance Caching for Real-Time Global Illumination*,
  SIGGRAPH 2021 Advances (Wright); the UE5 docs *Lumen Technical Details* and *Lumen Global Illumination and Reflections*
  (dev.epicgames.com); the tech blog post *Unreal Engine 5 goes all-in on dynamic global illumination with Lumen*.
- AMD FidelityFX **Brixelizer GI** (MIT; sparse distance-field cascades + screen probes + radiance cache, a simplification
  of AMD GI-1.0) — https://gpuopen.com/fidelityfx-brixelizer/ and its SDK manual; GDC 2024 talk.
- **SimLumen** (hobby reimplementation in MiniEngine: offline mesh SDFs, 6 cards/mesh, 128x128 card pages, 8x8-pixel
  screen probes with 64 octahedral rays, SH integration) — https://shawntsh1229.github.io/2024/05/18/Simplified-Lumen-GI-In-MiniEngine
- **kajiya** (Embark, MIT/Apache, archived 2026): ReSTIR, sparse clipmap irradiance cache allocated where queried.
- Godot **HDDAGI** (Linietsky; hierarchical DDA over a voxel cascade, replacement for SDFGI).
- Radiance Cascades (Sannikov) and its open prototypes (three-rc, radiance-cascades-3d-grid) as an alternative gather.

## 1. Lumen in one page

Lumen traces rays against a cheaper *Lumen Scene* and caches lighting at three levels.

1. **Tracing, in order.** Screen-space trace against the depth buffer (HiZ) first; on a miss or when the ray passes behind
   a surface, software ray tracing — per-mesh signed distance fields for the first **2 m**, then a merged **global
   distance field** (camera clipmaps) — or hardware ray tracing (triangles, optional hit lighting). Rays that leave the
   Lumen Scene (**200 m**, max 800 m; HWRT far field to 1 km with HLODs) fall back to the sky.
2. **Surface cache.** Meshes get offline **cards** (default **12** per static mesh; 6 around skinned bounds) — orthographic
   captures of albedo, normal, emissive and depth into a page atlas (capture resolution scale default 0.5). Cards are lit
   in texture space, amortised over frames: direct lights with shadows + indirect from the radiance cache (= multi-bounce).
   Uncovered areas (shown pink) do not bounce and are black in reflections.
3. **Final gather.** Screen probes on the G-buffer (16-pixel spacing with adaptive refinement, about 8x8 octahedral rays
   each), importance-sampled by BRDF and previous-frame lighting; long rays resolve into a sparse **world-space radiance
   cache** (probe clipmaps) instead of tracing to the end; spatial + temporal filtering; integrated to the pixel (SH,
   bent-normal short-range AO). Reflections reuse screen probes for rough surfaces and trace their own rays for glossy.
   Translucency and fog get a coarse froxel volume.

Epic quotes about **8 ms** for GI + reflections at 1080p internal on current consoles (Epic scalability).

**Documented limits** (each one is an opportunity for us, §4): no forward shading; no World Position Offset (wind,
vertex animation) in software tracing; walls under 10 cm leak; large single meshes (mountains, terrain-like meshes) have
poor distance fields; foliage only via Nanite; 200–800 m scene range; lighting "pops as it catches up" after fast camera
moves; global changes take seconds to propagate; small bright emitters are noisy; >100k instances make HWRT scene
updates expensive (CPU-side instance management); view-dependent material nodes break the surface cache.

## 2. What A&GPU already has

| Piece | Where | Use in Radiant |
|---|---|---|
| Whole scene state on the GPU (instances, transforms, components, physics) | `sg_instances`, component buffers | GPU-built ray-tracing instances, update scheduling without readback |
| G# components with typed hooks (`[Draw]` vertex/pixel/bounds, `[Kernel]` with GPU `Count`, traced draws) | gsc, `comp_module.c` | GI hooks per component (§3.5); indirect GPU-sized update passes |
| Analytic/baked terrain: `Isl.Height`, `Terrain` 2048² bake, `PlanetGeography` 2051² active map + 512² per body, octahedral body-fixed coordinates | island-gs `Code/` | exact heightfield tracing, body-fixed texture-space radiance (no cards) |
| Sun shadow map (180 m fit), receiver-plane terrain filter, cloud shadow map, Grass sun-visibility cache | scene + Sky/Grass | direct light for cache lighting |
| Sky-visibility + bounce bake (`PlanetTerrainLighting`, 256²), canopy/contact proxy (`CoastalOcclusion`), Holy Grain experiment | island-gs | prototypes Radiant replaces |
| HiZ pyramid (virtual geometry), opaque depth for traced draws | `scene_vg_render.inl`, `Render.OpaqueDistance` | screen-space tracing |
| Virtual-geometry cooker with cluster LODs, source IDs, bounds hooks | `tools/virtual-geometry`, `scene_vg*.c` | coarse ray-tracing BLAS / SDF bricks per asset |
| Procedural light sources as components (BioTide field, lantern, ship searchlights, warhead fireballs) | island-gs | first-class emitters (§3.6) |
| Ray queries (when the device has them), motion vectors, frame history, thin G-buffer, AfterOpaque kernels | `core/context.c`, `scene_ray.c`, scene G-buffer mode | phase 0 (§5b) |

## 3. Radiant architecture

### 3.1 Principles

1. **Lighting lives where the world lives.** Caches are keyed in body-fixed (canonical) coordinates, never in the
   observer's projected chart or camera space. Projection changes (U, unrolling, the planet fold), floating-origin
   rebases and teleports then leave cached radiance valid.
2. **Each component chooses its best proxy.** Heightfields trace as heightfields, oceans as wave surfaces, planets as
   spheres, meshes through triangles (HWRT) or distance-field bricks. No one-size-fits-all scene representation.
3. **Materials are functions, not captures.** G# materials are code: a ray hit asks the component for its (cheap)
   surface — no cards, no capture holes, vertex deformation included.
4. **Every schedule decision on the GPU.** What to update, trace, allocate or evict is decided by kernels and executed
   with indirect dispatch (the existing `Count` kernels). No readback, no per-object CPU work, any instance count.
5. **Materials read results, not code.** Gather and cache lighting run in their own small set of pipelines; a material
   samples one or two textures. This keeps GI out of every pixel shader (compile time, §6).

### 3.2 Ray scene (hybrid, per component)

| Geometry | Representation | Notes |
|---|---|---|
| Island / planet terrain | Heightfield over the baked maps + a **min/max mip pyramid** (conservative quadtree march, like HiZ for heightfields) | Exact, kilometres of range, no distance-field memory; caves need the carved volume path (CaveShelter) |
| Ocean | Mean wave surface (+ the swell cascade at low res) | Exact water planes and curvature; reflections hit real sky/clouds |
| Planets, moons, gas giants, Sun, rings | Analytic spheres / shells (already in `PlanetBodiesDraw`) | Eclipses, planetshine, ring shadows for free |
| Imported meshes (props, palms, ship) | **Hardware ray query** (VK_KHR_ray_query + acceleration structures): BLAS per asset from a coarse virtual-geometry LOD, **TLAS instances written by a kernel from `sg_instances`**; alpha cutouts by a candidate loop sampling the leaf texture | RTX/RDNA2+; deformation via BLAS refit from the G# vertex hook (§3.5) |
| Same meshes, fallback (web build, no RT) | Per-asset SDF bricks cooked by the virtual-geometry cooker; global sparse brick clipmap assembled by GPU kernels (Brixelizer-style) | Lower quality, works on WebGPU |
| Grass, small particles | Not traced; represented as a canopy layer in the terrain cache (height + porosity) | Same trick as Lumen's foliage cards, but from data we already compute |

Trace order for a gather ray: screen trace (HiZ, a few steps) → hybrid scene up to the near range → **world radiance
cache** lookup beyond it (no long rays) → sky/space (physical sky, Sun disk, other bodies).

### 3.3 Surface radiance cache (no cards)

* **Terrain texture-space cache.** Body-fixed pages in the same octahedral parameterisation as `PlanetGeography`: a fine
  clipmap around the observer (e.g. 3 levels, 0.25/1/4 m texels) plus the existing 512² per-body coarse map. Each texel
  stores outgoing radiance (RGB, R11G11B10) and a canopy term. Lighting per update: sun (heightfield shadow march + cloud
  shadow + grass canopy), sky visibility (replaces `PlanetTerrainLighting`), emitters (§3.6), and **indirect from the
  world radiance cache at that texel = multi-bounce**. Budgeted: a GPU priority list (visible + near + changed light),
  N texels per frame by indirect dispatch.
* **Mesh hits.** Hit points on meshes are shaded on the fly ("hit lighting", which Lumen reserves for its expensive
  HWRT mode): the component's `[GiSurface]` hook returns albedo/emissive/normal at the hit (cheap material LOD), direct
  sun from the shadow map or a shadow ray, indirect from the world cache. Persistent per-instance results are optional
  (an octahedral 8x8 radiance impostor for distant instances).
* **No pink holes, no capture passes.** Coverage is complete by construction because the material function is
  evaluated wherever a ray lands.

### 3.4 World radiance cache and final gather

* **World cache:** sparse probe clipmaps in canonical space (e.g. 4 levels × 32³ cells, allocated only where gather rays
  ask — kajiya-style voting), each probe an 8x8 octahedral radiance tile + SH irradiance. Updated with a fixed ray budget
  per frame, highest priority = most queried + most stale. Persists across teleports and projection changes.
* **Screen probes:** one probe per 16x16 pixels on a thin G-buffer (depth, normal, roughness — §5), refined to 8x8 on
  depth/normal edges; 64 octahedral rays importance-sampled by BRDF × previous radiance; short rays (screen + near scene),
  then world cache. Spatial filter (depth/normal-aware), temporal accumulation with reprojection and disocclusion
  reset, SH integration, short-range bent-normal AO.
* **Outputs:** indirect diffuse (half res, upsampled), rough specular, sky occlusion — read by materials.

### 3.5 G# language and API

```csharp
// Read side (any material, any program): one or two texture fetches, no tracing code inlined.
var indirect = Lighting.Indirect( surface );            // diffuse irradiance x albedo, sky occlusion included
var spec     = Lighting.IndirectSpecular( surface );    // pre-filtered by roughness
float light  = Gi.Irradiance( position, normal );       // gameplay: stealth, plants, solar panels, AI perception

// Write side (per component, optional):
[GiSurface] GiSurface Surface( in GiHit hit ) { ... }   // cheap material at a ray hit (albedo, emissive, normal)
[GiEmitter] void Emit( ref GiEmission e ) { ... }       // inject radiance analytically (lamps, tide, fireballs)
[GiProxy]   bool Trace( in Ray ray, ref GiHit hit ) { ... } // custom analytic geometry (terrain, water, planets)
```

`[GiSurface]` defaults to the mesh material (base colour texture, emissive) so ordinary meshes need no code. Vertex
deformation comes from the existing `[Draw]` vertex hook, run in a BLAS-refit kernel for deforming meshes (wind sway is
cheap to refit at a few Hz), with `GeometryBounds` hooks bounding culling.

### 3.6 Emitters as data

Small bright emitters are the noisiest case for ray-sampled GI. Components that know they emit (the BioTide field, the
lantern, ship searchlights, warhead fireballs, the Sun, lit planets) inject radiance **analytically** into the terrain cache
and the world cache via `[GiEmitter]` kernels (and are sampled as explicit lights for direct light), instead of being
found by chance by 64 rays per probe. Emissive meshes without a hook still work through ray hits.

### 3.7 Reflections, water and volumes

* **Water reflections:** the ocean today reflects an analytic sky/cloud approximation. Radiant traces one glossy ray per
  water pixel at half resolution into the hybrid scene (terrain heightfield, props, cloud layer, bodies), resolved with
  the world cache; temporal/spatial denoise. Biggest single visual upgrade for the island.
* **Rough reflections** reuse screen probes; **glossy** props trace own rays.
* **Volumes:** a froxel grid (160x90x64) gathers from the world cache to light marine haze, rain and the low cloud deck;
  clouds can take sky + bounce ambient from it.

## 4. Where Radiant can beat Lumen

| Lumen limitation | Radiant answer | Why we can |
|---|---|---|
| Not compatible with forward shading | Thin G-buffer written by the forward pass; GI resolved for the next frame (reprojected) or after a depth/normal prepass | We own the renderer; virtual geometry already has a depth prepass path |
| No World Position Offset (wind) in software tracing | Deformation through the G# vertex hook (BLAS refit / bounds) | Vertex code is a G# function the engine can run anywhere |
| Terrain/mountains poorly represented; 200–800 m range | Exact heightfield tracing at kilometre ranges; body-scale coarse caches | Terrain is a heightfield we already bake |
| Surface cache holes (pink), card capture cost | Materials evaluated at hits; terrain lit in its own texture space | Materials are code, terrain has a natural UV |
| Pops after fast camera moves, seconds to propagate global changes | Persistent body-fixed caches survive teleports, rebases and projection changes; sun change re-prioritises GPU-side | Canonical coordinates already exist (PlanetSpace) |
| Noisy small emitters | Analytic emitter injection | Emitters are components |
| HWRT costly beyond 100k instances | TLAS instances written by GPU kernels from the GPU scene | No CPU scene mirror |
| GI not available to gameplay | `Gi.Irradiance` readable by any G# program | Gameplay runs on the GPU too |
| Single scale (m to km) | Planetary: eclipses, Earthshine on the Moon, Saturn ring shadows, Sun as a real sphere | The solar system is part of the scene |

## 5. Prerequisites

1. **Compile-time work** (in progress on `experimental`): GI must not inflate material shaders; Radiant passes are separate
   pipelines with small, fixed code.
2. **Motion vectors and history** (also README roadmap item 2): previous camera, previous instance transforms and G#
   vertex-hook history for deformation; required for temporal accumulation.
3. **Thin G-buffer:** normal (oct 16:16), roughness, albedo (or material id) from the forward pass as extra render targets.
4. **Vulkan ray query** behind a capability check (`VK_KHR_acceleration_structure`, `VK_KHR_ray_query`,
   buffer device address already used), with the SDF path as fallback.
5. **Frame budget:** today Earth is ~25 ms (shading-bound: ocean ~6 ms, terrain material ~5 ms). Radiant targets
   **≤ 3 ms at 1080p** on the RTX A4500 and must pay for itself by replacing ad-hoc lighting (CoastalOcclusion,
   PlanetTerrainLighting bake, sky-irradiance hacks, Grass sun-visibility cache) — 120 FPS still requires the shading
   work on ocean and terrain materials.

## 5b. Phase 0 status (2026-11-04, branch exp-gi)

Implemented (engine + GPU#), compiled, smoke tested; the full GPU test campaign is still to come.

| Piece | Where | Notes |
|---|---|---|
| Frame history: previous view-projection / inverse / camera per view, GPU camera exact | `scene_render.c` `history_*`, `scene_frame_fields.glsl` prev* | always on (two 144 B copies per render) |
| Motion vectors: forward meshes (previous drawn instances + skin matrices per view), sky, G# mesh draws (vertex hook run a second time with previous transform / skinning / time), traced draws (camera motion from the hit) | `forward.vert`, `sky.frag`, `comp_codegen.c` | `Scene.Velocity` |
| Thin G-buffer from the forward pass: oct normal + roughness + metalness (RGBA16), albedo + lit (RGBA8 sRGB), velocity (RG16F); written by native forward, G# mesh pixels (the lit surface), traced draws (an accumulator plane) | scene G-buffer mode, `sg_scene_opaque_formats` | auto-on when a program uses it; `SGPU_GBUFFER` |
| Previous colour + depth per view; a per-view descriptor set with all of it | `sg_scene_view_set_layout` | `Scene.PreviousColor/PreviousDepth/History` |
| `KernelStage.AfterOpaque`: G# kernels inside the render after opaque / traced / direct views, before translucent and post; per-pixel threads | `comp_module.c` `render_after_opaque` | screen probes, temporal filters in GPU# |
| Hardware ray query: detection + capability flag, BLAS per mesh (VG via source mesh), GPU-written TLAS instances, `Scene.Trace / Occluded / HitSurface`, alpha-test candidate loop, fallback = miss | `core/context.c`, `scene_ray.c`, `rt_instances.comp`, `sgpu_raytrace.glsl` | `SGPU_RAY_QUERY=0`, `SGPU_RAY_SCENE=1` |
| Deformed meshes in the ray scene: `[Draw( Trace = true )]` vertex hooks run in a compute pass into per-instance vertices, BLAS refit every 2 renders; untraced vertex-hook meshes are left out | `comp_mesh_deform_code`, `sg_scene_ray_set_deformed` | Prop wind sway |

Open: compaction of BLASes, TLAS refit instead of rebuild, skinned BLAS refit, deformed instances created on the GPU
between claim readbacks, a G-buffer debug view in the editor, per-pass costs on the island (A4500) and the
reprojection acceptance test (static scene reprojects exactly).

## 6. Phased roadmap

Each phase ships behind a switch with A/B captures (identical cameras), GPU profiler scopes and Vulkan validation.

| Phase | Deliverable | Acceptance |
|---|---|---|
| 0 | Motion vectors, history buffers, thin G-buffer; ray-query capability detection | Reprojection test: static scene reprojects exactly; G-buffer debug views |
| 1 | **Terrain-only Radiant**: heightfield min/max pyramid + tracer; terrain texture-space radiance clipmap with sun/sky/bounce; `Lighting.Indirect` read by terrain, grass and props | Replaces PlanetTerrainLighting/CoastalOcclusion visually; ≤ 1 ms; stable under U/projection, rebases, teleports |
| 2 | World radiance cache (sparse canonical clipmaps, GPU-allocated) + screen probes + filtering | Indirect diffuse on all surfaces; temporal stability video review (walking, flying, teleport) |
| 3 | Meshes: HW ray query TLAS from `sg_instances`, coarse BLAS from VG LODs, alpha cutouts, `[GiSurface]` default; SDF fallback | Props bounce and occlude; palms shade sand; cost table per instance count |
| 4 | Emitters (`[GiEmitter]`): tide, lantern, searchlights, warheads | Night scenes: tide lights the pier and hulls without noise |
| 5 | Reflections: ocean glossy rays, rough reuse | Water reflects island, palms, clouds, ship |
| 6 | Volumes: froxel GI for haze/rain/cloud ambient | Fog takes bounce colour; no flicker |
| 7 | Planetary: body emitters (planetshine), eclipses, rings | Moon night side lit by Earthshine |

Phase 1 alone is a real upgrade for this game (most pixels are terrain, sand, grass and water) and is small: a heightfield
tracer, one clipmap of terrain radiance, and a read API.

## 7. Status (2026-11-04)

Everything below is on nanite and compiles (gsc: zero diagnostics over the island). Build first, then one test-and-fix
pass, which is running now:

- **Phase 1+ (island, G# only)** — `examples/island-gs/Code/TerrainRadiance.gs`: three layers of 256x256 radiance
  probes (1, 5, 14 m) over the island's fixed texture space; a 2.5D traced scene of heightfield + sea + a GPU-built canopy
  map from Prop components (porous leaf volume, rock domes); ground albedo and sun visibility caches (hills and
  leaves, re-traced continuously as the sun moves); L1 SH with temporal blending; analytic lamp injection; `Gi.Ambient`,
  `Gi.RoughReflection` and `Gi.Reflection` (traced rays). Consumers: props, grass, home terrain (diffuse and rough
  specular), ocean reflections of the island.
- **Body-scale probes** — `PlanetRadiance.gs`: 512x512 probes in the body-fixed octahedral layout of the active
  planet or moon, traced over the curved cached heightfield; the sun map also keeps the ground height so receivers can
  fade the probes out with altitude.
- **Emitters** — lamps, the ship's paired searchlights and warhead fireballs light every surface the probe rays meet
  (materials add their direct light themselves), so the probes carry exactly their bounce
  (`NuclearWarhead.FlashIntensity` is the one definition of the fireball).
- **Weather in the light** — lightning is added when probes are read (flashes outrun probe refreshes), wet ground
  bounces less, shallow lagoons send turquoise light up through the surface (sunlit floor, red-first absorption).
- **Ship as a dynamic occluder** — an analytic ellipsoid over the hull, refreshed every frame, darkens probes and the
  sun map under a parked or hovering ship.
- **Clouds lit from below** — a 64x64 ground glow map over 2.5 km (upward light from crowns, ground, lagoon and sea,
  averaged over a cloud base's view) lights the base of the cloud deck: warm over sunlit sand, turquoise over the
  lagoon (the glow Polynesian navigators read to find atolls); the brightest warhead fireball lights the deck as a
  point source.
- **Clouds** — escaped probe rays on the home planet see the cloud deck (`Gi.ThroughClouds`) through the same 2D cover
  that casts the ground's cloud shadows: overcast greys and dims the ambient, gaps let blue sky and bright cloud edges in.
- **Any receiver** — `Gi.AmbientOnBody` picks the island or planet probes for a canonical point and returns a weight
  that fades with height; the ship's hull and remote vegetation blend it over their far-field ambient. Weather haze
  takes ground glow from the island probes.
- **Phase 7 (planetary)** — `PlanetLight.gs`: eclipses with disc-overlap penumbra and planetshine, applied to all solid
  planet shading and (eclipses) to gas-giant cloud tops.
- **Phase 2 (screen probes)** — `ScreenRadiance.gs` (entity 37, on): one probe per 16 px tile at a pixel jittered
  each frame, 64 equal-area hemisphere rays: a screen march (a hit must face the ray), then the hardware ray scene (a
  hit the camera also sees takes its lit screen colour). Each ray stores only what the materials' ambient missed: hit
  radiance minus the world probes' radiance that way (`TerrainRadiance.RadianceAt`); misses add nothing, ground and sea
  hits from probes on the ground are left to the world probes. L1 SH per probe, plane/normal-weighted resolve with a
  "no correction" prior, clamped to the material's ambient, velocity-reprojected history, depth/normal-aware upsample;
  water and the sea floor are skipped. Result: contact occlusion inside the boat, under benches and the pier, wet
  props under a storm deck; neutral on open sand and at night. 720p: ~0.2 ms (Trace 0.09, Resolve 0.07, Integrate
  0.02, Place 0.02; the apply pass is lost in the noise). It first ran on 2026-11-05 (AfterOpaque `Texture.Store`
  had compiled to nothing); the orange halos it then showed had three causes: the G-buffer albedo was white for every
  island material (scene materials are white; Prop, Palms, Grass, PlanetTerrain and Ocean now call
  `Lighting.SetSurface`, water with a zero albedo), virtual-geometry props were missing from the ray scene (deform
  records now read the VG proxy's source vertices), and grazing sand rays counted the sunlit sand as missed bounce.
  `ScreenReflections` now sees real roughness on props and can remove at most the probes' reflection.
  Debug views: `Debug` 1-12 (component doc), `ProbeAt` + `--dump-components` for one pixel's numbers.
- **Phase 0 (engine)** — merged (see 5b): G-buffer, history, motion vectors, ray query with a GPU-built TLAS including
  deformed meshes, the AfterOpaque stage and the GPU# Scene API.
- **The look (2026-11-05)** — AgX tonemapping and a GPU eye: a histogram meters the frame and exposure adapts toward
  `autoExposure.key`, but a scene darker than authored is lifted by only `darkAdapt` of the gap (island: 0.45), so dusk
  and storms stay dark the way they do to an eye. A storm is lit by its cloud deck: the direct sun fades to a faint key,
  full rain closes the deck (coverage 0.97), cloud bases darken with the depth above them, and its haze is distance fog,
  never a screen veil. Other worlds in the sky (the Sun, planets, moons) are covered by the observer's clouds and haze.
- **Volumetric light (2026-11-05)** — `VolumetricLight.gs` (entity 39): a 160x90x64 froxel grid (exponential slices to
  2.5 km) filled by an AfterOpaque kernel with the sun's visibility (the native shadow map, which AfterOpaque kernels
  now read, and the clouds' shade along the sun), the GI probes' ambient visibility and a near mist (boundary layer,
  wind-driven wisps, thicker at dusk, at night and in rain, faded with distance from the eye); Halton-jittered samples
  with reprojected history; one thread per column integrates front to back. The analytic marine haze stays in the
  materials and the volume adds only its missing light (cloud shadows darken the far haze), plus the mist's physical
  single scattering and closed-form lantern halos; the lens (rain, glare, vignette) comes after the air. About 0.27 ms
  at 720p (fill 0.15, integrate 0.09, clouds 0.01). Next: sharper cloud-shadow edges (the deck's own march) for
  crepuscular rays, and a parallel scan for the integration.
  Handover (what we learned): with clear-day densities, shadow contrast in the air is physically tiny (a 5 m palm
  shadow in 0.0015/m mist is under 1 % of the background), so shafts only read where the mist glows: looking towards
  the sun (the big disc top right in the default view IS the Sun), hence the mist's own strong forward lobe
  (`Forward`, HG g 0.8 mixed 50/50 with the haze phase). Cloud shadows are a smooth 2D fbm (1 - 0.75 cover) under a
  deck at 85-180 m, so cloud-gap rays stay soft; a humid layer under the deck was tried and only greyed the horizon.
  Debug: `--set-component 39:VolumetricLight:Debug=1` (what the volume adds, x20), `=2` (froxel sun / ambient / mist
  just in front of each pixel). Sun-facing test view: `--input "5:m:400:-60"`. There is no sun-elevation preset yet
  (the sun comes from SolarSystem.ObserverSunDirection and the native shadow light; an override must move both).
  Rain keeps the first 20-60 m clear of mist (rain haze is a distance effect, no veil over the boat and pier).
- **Next: phase 3** — hardware ray-traced reflections on arbitrary meshes, shaded through the probes.
