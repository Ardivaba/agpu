# Acoustics: ray traced sound on the GPU

One design for the three of us: **acoustics** (the GPU simulation, owner of this document), **audio-dsp** (turns the
simulation's results into sound) and **audio-lab** (materials authoring, GPU# and editor, test scenes, measurements).
The goal is Steam Audio's quality or better with our own code: everything Steam Audio bakes (reflections, pathing
through openings, reverb) is simulated live here, every update, for 64 sources, with octave-band materials.

Nothing here is copied from Steam Audio. The methods are from the published literature, cited where used (see
"Sources" at the end).

## What we found first

* This M1 Pro (MoltenVK, Vulkan 1.3) has **no ray query**: the device line has no ", ray query". Today's
  `sgSoundPathSbox_` traces `sgSceneTrace`, which misses every ray on this Mac and on the web (WebGPU has no ray
  tracing). So on macOS "hidden", "bounce" and the room estimate are always 0 today.
* Therefore the acoustic simulation traces **its own geometry with its own traversal in compute shaders**: it runs on
  every device we ship to (Windows, macOS, web through spvweb), and it can be shaped for sound (coarse, watertight-ish,
  per-triangle acoustic materials) rather than for pixels.

## Data flow, geometry to ears

```
 scene meshes (CPU copies, load time)                       GPU, every sim update (acoustics module, frame())
 ───────────────────────────────────                        ──────────────────────────────────────────────────
 mesh  ──simplify (weld to 0.15..0.5 m cells)──► acoustic    1 ac_events   scan this frame's event ring: sound
        ──SAH BVH per mesh (BLAS)──────────────► BLAS pool                 records -> source table (world space,
 materials ──name -> acoustic material───────► per-tri id                  listener = sg_camera), one-shot index
                                                                           allocation written back into the event,
 sg_instances (GPU, moved by physics/components)                           material / source-parameter events
        └────────────────────────────────────────────────►   2 ac_tlas     top level over instances near the listener
                                                                           (Morton sort + implicit BVH, 1 workgroup)
                                                             3 ac_direct   per source: transmission through every
                                                                           surface crossed, per band, partial
                                                                           occlusion over the source's radius
                                                             4 ac_probes   probe grid round the listener: visibility
                                                                           edges, shortest paths from the listener
                                                             5 ac_paths    per occluded source: path through openings
                                                                           (length, direction, diffraction per band)
                                                             6 ac_reflect  listener rays x bounces: per-band energy,
                                                                           diffuse rain + specular detection into
                                                                           per-source histograms (time x band x SH1),
                                                                           early specular paths (image sources),
                                                                           room statistics for the late reverb
                                                             7 copy into a host-visible ring (3 slots)
 CPU (game thread, ~2 frames later): temporal accumulation, T60 fit, top-8 specular taps
        └──► audio-dsp: sg_spatial_set_listener / set_paths / set_reflections / set_reverb (triple buffers)
                           └──► audio thread: delay lines + HRTF per path, IR convolution, FDN late reverb
```

## Bands

8 octave bands, centres **62.5, 125, 250, 500, 1k, 2k, 4k, 8k Hz**, edges at fc/√2 .. fc·√2 (band 0 is everything below
88 Hz, band 7 everything above 5.66 kHz). Steam Audio uses three. Material tables are published in octaves, so 8 bands
are measured data, not interpolation. A 3-value shorthand is accepted everywhere: low (bands 0..2), mid (3..4), high
(5..7).

## 1. Acoustic geometry

### What rays hit

| Option | Runs here | Dynamic | What it sees | Verdict |
|---|---|---|---|---|
| Hardware ray query on the render TLAS (`scene_ray.c`) | **No** (MoltenVK, web) | yes (per render) | every triangle drawn | fast path for Windows later; not the base |
| Physics colliders (`sgRaycast`, broadphase grid DDA) | yes | yes (bodies move) | only what has a `body`: frontier's buildings mostly have none | coverage too thin; queries one per slot, tick-latched |
| **Own acoustic BVH** (this design) | **yes, everywhere** | yes: top level rebuilt from `sg_instances` every update | every rigid mesh instance, simplified | **chosen** |

Measured ray throughput of each option on frontier (town) and a closed interior: section "Numbers" (filled in as
measured; the hardware path cannot be measured on this machine).

### Build

* **Per mesh, at load (CPU, like `physics_bvh.c`: asset preparation):** take the mesh's `trace` proxy if it has one,
  else its CPU vertices; weld vertices on a grid of `cell = clamp(extent / 48, 0.15 m, 0.5 m)` (sound at 1 kHz has a
  34 cm wavelength: detail below that is not heard as geometry), drop degenerate triangles, keep the acoustic material
  per triangle (from the submesh's material). Binned-SAH BVH, 32-byte nodes, triangles as (v0, e1, e2, material).
  All meshes share one node pool and one triangle pool on the GPU.
* **The static world, at load (CPU):** every instance whose geometry cannot change (no components, no dynamic or
  kinematic body, not re-materialled by GPU#) is baked: its mesh's triangles in world space, materials resolved,
  under one SAH BVH. A Morton-ordered top level over hundreds of overlapping cliffs, rocks and a 6 km ground plane
  culls badly (frontier town: 5 Mrays/s through it, against 800 Mrays/s on simple geometry).
* **Top level, every update (GPU):** one workgroup takes the instances that may move (and the static world as one
  more leaf) within `range` of the listener, sorts them by a Morton code of their centres (bitonic sort in shared
  memory, deterministic) and builds an implicit binary BVH over that order (node k has children 2k, 2k+1); so
  physics props, kinematic doors and component-driven geometry follow `sg_instances` with no CPU work. Skinned
  meshes (people) are left out.
* **Traversal:** ordered (nearer child first, the farther re-tested against the closest hit when popped), closest
  or any hit, the instance's inverse transform applied per leaf.

## 2. Materials

Per acoustic material: `absorption[8]` (energy fraction absorbed, random incidence), `scattering[8]` (fraction of
reflected energy scattered diffusely, ISO 17497-1 sense), `transmission[8]` (energy fraction through the whole
element). Built-in table in `src/audio/acoustics_materials.c` with sources per row (Vorländer *Auralization* App. A,
Kuttruff *Room Acoustics*, the PTB database cited there, ISO 354 measured values; transmission from the mass law and
published sound reduction indices). Names: generic, concrete, brick, stone, plaster, wood, glass, metal, carpet,
curtain, tile, grass, dirt, water, foliage, plus a few more (foam, gravel, snow, sand).

Which material a surface has, first that applies (audio-lab wires the editor side):

1. entity `"acoustic": "carpet"` in scene.json (or at run time GPU# `Acoustics.SetMaterial(entityId, name)` →
   event `SG_AUDIO_EVENT_ACOUSTIC_MATERIAL` (8), a = entity id, b = material index: applied on the GPU the same frame
   into a per-instance-slot override buffer);
2. scene material `"acoustic": "wood"`;
3. keyword in the render material name, then the mesh name, then the entity name (concrete, brick, stone/rock,
   plaster, wood/plank, glass/window, metal/steel, carpet/rug, curtain/fabric/cloth, tile, grass, dirt/ground, water,
   foliage/leaf, ...); else `generic`.

Project materials: `"sgpu": { "audio": { "materials": { "foam": { "absorption": [8 or 3], "scattering": n | [8],
"transmission": [8 or 3] | "transmissionLossDb": [8 or 3] } } } }`.

## 3. The simulation

### Sources and listener

* The **listener** is the game camera (`sg_camera`, the camera GPU# sounds are made relative to). World space for
  everything below: engine space, metres, +Y up.
* **Sources come from the event ring on the GPU** (no CPU round trip, no new gameplay binding): `ac_events` reads
  every `SG_EVENT_SOUND` / `SG_AUDIO_EVENT_LOOP` / `SG_AUDIO_EVENT_SHAPE` (follow) record of the frame, turns its
  listener-space position into world space with the camera, and updates the source table. **Acoustic index**: a voice
  slot's sounds use index = slot; an unslotted positional one-shot gets an index from a ring `[voices, 64)`, allocated
  in event order (deterministic), and the kernel writes it back into the event before the readback copy:
  `b` bit 28 (`SG_AUDIO_ACOUSTIC`) set, `a` bits 20..31 = index. `gen` of an index = the frame it was last (re)assigned.
* Per-source parameters, sticky per slot (audio-lab's GPU# `Sound.SetSource` / `Sound.Orient`):
  `SG_AUDIO_EVENT_ACOUSTIC_SOURCE` (9): a = slot, b = simulate (bit 0) | priority (bits 8..15) | directivity · 255
  (16..23) | sharpness · 16 (24..31); x = radius (inches). `SG_AUDIO_EVENT_ACOUSTIC_ORIENT` (10): a = slot, xyzw =
  rotation (s&box quaternion). Directivity d: gain(θ) = |(1 - d) + d cos θ|^sharpness (0 omni, 0.5 cardioid, 1 dipole).
* **Budget per update:** the `sources` most important (volume / distance², priority first) are simulated; the rest
  round-robin, keeping their last results.

### Direct path (per source, every update)

`directSamples` rays (medium 8) from the listener to points over a disc of the source's radius (0.25 m default), each
traced through every surface it crosses (up to 8 crossings): the product of √transmission per face hit (a closed
wall has two faces: their product is the wall's transmission), per band. Gain (amplitude) = mean over samples of
√(energy through). Visible fraction softens the shadow edge. Source directivity applied.

### Openings: paths round and through (per listener + per occluded source)

* **Probes:** a 32 × 8 × 32 grid round the listener, 1 m cells (32 × 8 × 32 m), re-centred in whole cells as the
  listener moves (1 m so that a 0.9 m doorway has a probe edge through it). A probe is valid when it is not inside geometry (of 6 axis rays most see front faces).
* **Edges:** between grid neighbours (26-neighbourhood), valid when a ray between the centres is clear: **re-tested
  every update**, so a door that closes cuts its edges in the next update.
* **Shortest paths from the listener** (one per listener, not per source: reciprocity): the listener connects to the
  probes it sees; Bellman-Ford relaxation in one workgroup over the grid (64..128 sweeps, deterministic), with parent
  pointers.
* **Per occluded source:** connect to the visible probes within 2 cells, take the shortest, walk the parents to the
  listener, **string-pull** (skip nodes while the next-but-one is visible), then **tighten** each corner by a pattern
  search (26 directions, steps 0.5 m down to 2 cm) to the shortest place that still sees both its neighbours, so it
  ends on the edge the sound turns round; corners that meet merge. Output a kind-1 path:
  length, arrival direction (towards the first path node seen from the listener: the doorway), and per-band loss from
  each bend's detour δ by the Kurze-Anderson fit of Maekawa's barrier chart: IL = 5 + 20 log10(√(2πN) / tanh √(2πN)) dB,
  N = 2δ/λ, capped at 25 dB per bend. Why this edge model: UTD and Biot-Tolstoy-Medwin need exact wedge geometry and
  cost per edge per path; with simplified geometry the edge positions are uncertain to ~cell size anyway, and the
  Maekawa fit is within ~2 dB of BTM for thin screens at the Fresnel numbers of doorways (Kurze & Anderson; Pierce).
  Low frequencies bend round more, high less: the per-band part of what makes "round the corner" sound right.
* Up to **three** ways round per source, shortest first: a later one must leave the listener through another opening
  (its chain's first probe more than 45° from the earlier ones', seen from the listener) and be at most 1.6 × the
  shortest. audio-dsp renders each with its own delay and direction.
* Reflected sound through openings needs nothing special: listener rays leave through the door, bounce in the other
  room and connect to the source there.
* Validation: the same quantity by brute force (`ac_reflect` with only diffuse rain from first-order hits through the
  opening) in tests/acoustics.

### Reflections and the late field (listener-centric path tracing, every update)

`rays` rays from the listener (stratified sphere, rotated per update by (frame, seed)), each up to `bounces`
reflections, carrying per-band throughput T (8 floats). At each hit with absorption α, scattering s:

1. **Diffuse rain** (next-event estimation) to up to `rain` sources (medium 16) picked by importance from the active
   set (weight 1/p, unbiased): a shadow ray from the hit to the source; if clear, energy
   `w · T · (1-α) · s · cos θ / (π d²) · D(source) · air(path)` into the source's histogram at time
   `(path length + d) / c`, per band, encoded in order-1 SH (ACN W Y Z X, SN3D) of the ray's **first** direction (the
   direction of arrival at the listener). `w = 4π / rays`. By reciprocity this is the energy a unit-intensity-at-1 m
   source puts at the listener (Schröder 2011, ch. 4; Vorländer 2008, ch. 11).
2. **Continue**: specular with probability (1-s), else Lambert (cosine) sampled; T *= (1-α). A segment that began
   with a specular reflection is tested against each source's detection sphere (Schröder's receiver sphere, radius
   `clamp(L·√(4/rays), 0.3 m, 1 m)`: a sphere wider than the room undercounts late energy, measured as an 18% short
   T20 before the cap); a hit adds `w · T / (π r²)` energy (minus nothing: diffuse continuation segments are never
   detected, so nothing is counted twice).
3. **Early specular paths**: a detection whose bounces were all specular (order ≤ 3) is not put in the histogram:
   its plane sequence (quantised plane hashes) keys a small per-source table, and its exact image-source path is
   computed (the source mirrored across the planes in reverse order): length, direction, gain √Π(1-α)(1-s). The table
   has 32 entries per source, split by order (8 first-order, 16 second, 8 third) so higher orders never crowd out the
   first-order echoes; the CPU keeps them across updates by key (dropped after 6 updates unseen) and posts the 8 strongest as kind-2 paths and puts the rest back into the histogram at their exact times.
4. **Room statistics** per band from all segments: mean free path l̄, mean ln(1-α) per bounce, escape fraction
   (rays that hit nothing within range), mean late direction.

Accumulation uses **integer atomics** (fixed point relative to the source's free-field direct energy): sums are
order-independent, so a headless run gives the same numbers every time, and it translates to WGSL.

**Temporal accumulation** (CPU, per source): H ← H + β (H_new − H), β = 0.35 (medium), and β = 1 on a source's first
update or after the listener or source jumped more than 2 m. Paths: length and gains low-passed per update (τ 60 ms),
direction slerped. So parameters do not flicker between updates.

### Late reverb per listener region

From the room statistics, per band: decay rate from the ray-weighted Eyring form
`T60 = 13.8 l̄ / (c (−⟨ln(1−α)⟩ − ln(1 − p_escape)) + 4 m c l̄...)` (written out in the code with air absorption m),
which equals Eyring's 0.161 V / (−S ln(1−ᾱ)) for a diffuse shoebox (l̄ = 4V/S), and stays meaningful for open and
coupled spaces where Sabine and Eyring have no V and S. Cross-checked per update against a Schroeder backward
integration fit (T20) of the listener's own histogram where it is long enough. Smoothed (τ 0.5 s), posted at 4 Hz with
the mixing time (√V-based: 0.002 √V s, Polack; V ≈ l̄ S/4 from the statistics) and the late direction weights.
`late[8]` per source = the analytic tail of its histogram beyond the last bin (geometric series with that T60).

## Interface to audio-dsp (`src/audio/spatial.h`, audio-dsp's file)

```c
#define SG_SPATIAL_BANDS 8          /* 62.5 .. 8k Hz octaves */
#define SG_SPATIAL_MAX_SOURCES 64   /* acoustic index 0..63 */
#define SG_SPATIAL_MAX_PATHS 12
typedef struct sg_spatial_path {
    float    length_m;              /* source -> listener along the path */
    float    dir[3];                /* arrival direction at the listener, unit, world (engine space) */
    float    gain[8];               /* amplitude per band: transmission, diffraction, wall losses, directivity.
                                       NOT 1/r and NOT air absorption: audio-dsp applies both from length_m */
    uint32_t kind;                  /* 0 direct, 1 opening / diffraction, 2 early specular reflection */
} sg_spatial_path;
void sg_spatial_set_listener(sg_spatial*, const float pos[3], const float fwd[3], const float up[3], const float vel[3]);
void sg_spatial_set_paths(sg_spatial*, uint32_t index, uint32_t gen, const sg_spatial_path*, uint32_t n);
void sg_spatial_set_reflections(sg_spatial*, uint32_t index, uint32_t gen, const float* data /* [bins][8][4] */,
                                uint32_t bins, float bin_s, const float late[8], double sim_time);
void sg_spatial_set_reverb(sg_spatial*, const float t60[8], const float sh_weight[4] /* or NULL */, float mixing_time_s);
```

* Histogram: 5 ms bins, time from emission (audio-dsp subtracts the direct delay), [bin][band][4] order-1 SH ACN/SN3D
  in world space, energy relative to the source's energy at 1 m (a ray at r adds 1/r² to W), including absorption,
  scattering, directivity and air along the reflected paths, excluding kind 0/1/2 paths. 64 bins (320 ms) on medium
  and up, 40 on low.
* kind 0: audio-dsp takes delay, Doppler and pan from the freshest record position and only the gain from us (ours is
  3-5 frames old). kind 1, 2: our length and direction.
* Results whose `gen` differs from the gen audio-dsp saw for the voice are ignored.
* All directions in engine world space; the listener pose the sim used is posted with every update.
* `dir` (paths and SH) is the unit vector **from the listener towards where the sound comes from**.
* SH rule: with d = that direction in engine world axes, `data[0] = E, data[1] = E·d.y, data[2] = E·d.z,
  data[3] = E·d.x` (ACN order with the engine axes taken as they are: slot 1 is world up).
* `set_paths` with n = 0, or a kind-0 path with all-zero gain, means fully blocked; a voice with nothing posted yet
  plays free-field direct with no reflections.
* Kind-2 taps are folded by audio-dsp into the per-source early IR as band-filtered impulses at their exact times.

## Update rates and latency

| | rate (medium) | latency from the sound record |
|---|---|---|
| sources, listener (GPU) | every frame | 0 (same frame on the GPU) |
| direct path, opening paths | 30 Hz | sim on the GPU + readback ≈ 2-3 frames (35-50 ms at 60 fps) |
| reflection histograms | 15 Hz | same + accumulation (crossfaded over one period by audio-dsp) |
| late reverb | 4 Hz | smoothed over 0.5 s |
| audio thread | 256-frame blocks (5.3 ms) | +1 block FIFO + device period |

Dry sound is never delayed by the sim: a new one-shot starts at once with its last known (or free-field) parameters.

## Quality and budget

`"sgpu": { "audio": { "acoustics": { "quality": "low" | "medium" | "high" | "ultra" } } }` (default medium),
`"acoustics": false` = today's `path_shape` + Freeverb (the A/B baseline). Overrides: `rays`, `bounces`, `rain`,
`sources`, `updateHz`, `irSeconds`, `directSamples`, `probes` (false = no opening paths), `range`, `hrtf`, `doppler`,
`transmission`.

| quality | rays | bounces | rain | sources | reflections Hz | paths Hz |
|---|---|---|---|---|---|---|
| low | 1024 | 6 | 8 | 32 | 10 | 20 |
| medium | 2048 | 10 | 16 | 64 | 15 | 30 |
| high | 4096 | 16 | 24 | 64 | 20 | 30 |
| ultra | 8192 | 24 | 32 | 64 | 30 | 30 |

Target: **64 sources, medium, ≤ 2 ms GPU per frame** on this M1 Pro. An update is spread over the frames of its period
(`spread`, at most 8). Over the source budget (`sources`), half of it always goes to the most important sources and
the other half takes turns over the rest (round robin by update): no source is dropped, each keeps its last results
between turns. Frame 0 builds the top level, traces the direct paths and the probe edges, frame 1 the shortest
paths and opening paths, and the listener rays go in equal batches over all of them; the last batch copies out. Measured numbers: section "Numbers".

## Tests (`tests/acoustics/`, headless)

* shoebox RT60 per band vs Eyring and Sabine (within 10%), and the ray-statistics T60 vs the Schroeder fit;
* a wall with a hole: energy through the hole vs through the wall (transmission), vs brute force;
* L-shaped corridor: opening path length vs the geodesic, direction of arrival towards the corner;
* a door closing: the opening path disappears within one update, the level drops by the door's transmission;
* determinism: two runs give identical reports;
* performance: GPU ms per stage at 1, 16, 64 sources per quality, on frontier town and an interior.

Reports: `SGPU_AUDIO_REPORT=out.json` (per source per update: direct gains, paths, EDT/T20 per band from the
histogram, DRR, strongest arrival, listener T60 per band with Sabine/Eyring of the region).

## Numbers

### Renderer (audio-dsp, M1 Pro; details in editor-rs/handover/audio-dsp.md)

FDN T60 per octave within 1.5 % (8 kHz +5.6 %); histogram -> IR -> convolution + FDN T60 within 10 %, early energy
±0.2 dB; Doppler flyby at 20 m/s within 0.001 %; KEMAR 90° ITD 0.83 ms, ILD 16.8 dB; clicks under IR / gain /
direction / T60 changes -51 dB; CPU at 64 sources: 0.15 s IR 1.8 ms per 5.33 ms block (34 % of a core), 0.32 s IR
2.4 ms (two-level partitions); on the device (Core Audio, time-constraint thread, 10 cores loaded) 24006 callbacks in
240 s, worst 4.67 ms of 10 ms, none late. The late field uses the simulation's direction weights; 5.1 output exists.

### Simulation (acoustics, M1 Pro, 28 Nov, other teammates' jobs running beside)

* Shoebox 6 × 3 × 8 m wood (tests/acoustics shoebox): mean free path 3.19 m vs 4V/S 3.20; ray-statistics T60 within
  0.3 % of Eyring in all 8 bands; Schroeder T20 of the simulated decay within 4 % of Eyring (250 Hz .. 4 kHz); all six
  first-order image sources found with exact lengths; reports identical run to run.
* Wall: amplitude through 0.3 m concrete = √transmission per band to 0.1 dB; through a 1 × 1 m hole open.
* L corridor: opening path 17.118 m = geodesic 17.118 m, corner on the edge to 4 mm, arrival 0.0° off, edge loss =
  Kurze-Anderson per band to 0.1 dB. Door: closed cuts the path and the reflections (-112 dB), open 7.09 m vs geodesic
  7.01 m. Live door (audio-lab's scene, GPU# moving the door and window): paths open and close with them.
* Courtyard (a 30 m wall 30 m to the left, grass): the wall echo is a kind-2 path at 60.1 m from the left (gain 0.92),
  the ground reflection at 4.3 m.
* Cost: palm-island (638 meshes, 493k -> 114k acoustic triangles, built in 59 ms), medium: 0.86 ms GPU per frame on
  average, 3.0 ms worst frame. Frontier town before the wavefront / ordered traversal / incremental probes: physics
  colliders 0.6 Mrays/s against 6.4 for the acoustic BVH in the reflection pass and 800 Mrays/s on simple geometry
  at full occupancy (the probe pass): the acoustic BVH is the faster structure, and the remaining cost on big scenes
  is traversal depth (next: per-mesh simplification beyond the weld).

## Sources

* M. Vorländer, *Auralization*, Springer 2008 (ray tracing with energy histograms, detection spheres; absorption and
  scattering tables, App. A).
* D. Schröder, *Physically Based Real-Time Auralization of Interactive Virtual Environments*, RWTH Aachen 2011
  (diffuse rain, hybrid image source / ray tracing, receiver spheres).
* H. Kuttruff, *Room Acoustics*, 5th ed. (Eyring, mean free path 4V/S, decay in coupled and open spaces).
* C. F. Eyring, "Reverberation time in 'dead' rooms", JASA 1930; W. C. Sabine, *Collected Papers on Acoustics*.
* Z. Maekawa, "Noise reduction by screens", Applied Acoustics 1968; U. J. Kurze, G. S. Anderson, "Sound attenuation
  by barriers", Applied Acoustics 1971. A. D. Pierce, *Acoustics*, ch. 9 (diffraction).
* N. Tsingos et al., "Modeling acoustics in virtual environments using the uniform theory of diffraction", SIGGRAPH
  2001 (why UTD is not our first edge model at this geometric resolution).
* M. R. Schroeder, "New method of measuring reverberation time", JASA 1965 (backward integration).
* ISO 9613-1 (air absorption), ISO 354, ISO 17497-1 (scattering coefficient), ISO 3382-1 (EDT, T20, T30).
* J.-D. Polack, mixing time (√V law), Acustica 1993.
* T. Karras, "Maximizing parallelism in the construction of BVHs, octrees and k-d trees", HPG 2012 (Morton-ordered
  BVHs on the GPU; ours is the simpler implicit variant).
* Renderer (audio-dsp): J.-M. Jot, A. Chaigne 1991 (FDN); V. Välimäki, J. Liski 2017 (cascade graphic EQ); W. Gardner
  1995, G. García 2002, F. Wefers 2015 (partitioned convolution); D. Kistler, F. Wightman 1992 (minimum-phase + ITD
  HRTF model); C. Schörkhuber, M. Zaunschirm, R. Höldrich 2018 (MagLS binaural decoding); V. Pulkki 1997 (VBAP);
  F. Zotter, M. Frank 2012 (AllRAD); C. Armstrong et al. 2018 (SADIE II); R. Bristow-Johnson, Audio EQ Cookbook;
  M. O'Neill 2014 (PCG).
* Steam Audio documentation (valvesoftware.github.io/steam-audio): read for its feature list (3 bands, baked
  reflections / pathing / reverb, real-time reflections at lower ray counts) as the bar to beat. No code used.
