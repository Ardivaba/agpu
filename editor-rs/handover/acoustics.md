# Handover: acoustics (GPU acoustic simulation)

## 29 Nov: changes by audio-showcase (see audio-showcase.md)

* Event 11 `SG_AUDIO_EVENT_ACOUSTIC_CONTROL` (live A/B bypass, live quality presets: `set_quality`), binding 29
  `SG_AcousticsInfo` for GPU# read-backs (`Acoustics.ReverbTime` ...), declared only when `ac_project_on`.
* Stages spread: probes in batch 1, sssp + paths in batch 2 (when an update spans 3+ frames).
* Toroidal probe slots (`acWrap`, `acProbeCell`, `acProbeIndex`): a grid move re-tests only the new cells and the layer
  beside them (state 2 + the move in AC_PROBE_STATE+4..6; 1 = all, on the first update or a jump of half the grid).
  SSSP skips edges that point out of the grid. Worst frame on the showcase 8.8 -> ~3 ms while walking.

## Top block (28 Nov, end of session)

**Done, and how it was verified**
* GPU acoustic simulation, default ON for any project with `sgpu.events.sounds` (`"sgpu.audio.acoustics": false` off),
  feeding audio-dsp's renderer (spatial.h) live. Design: `docs/audio-design.md`.
* Verified by `tests/acoustics/run.mjs` (last full green run 43/43 before the late changes): shoebox T60 within 0.3 %
  of Eyring, Schroeder T20 within 4 %, exact first-order image sources, deterministic; wall transmission per band to
  0.1 dB; L corridor path = geodesic, corner on the edge to 4 mm, Kurze-Anderson loss to 0.1 dB; door cut;
  `livedoor` (audio-lab's door scene, GPU#-moved door/window) 7/7. After the late changes only `lcorridor` (9/9) and
  one courtyard run (wall echo found at 60.1 m from the left; audio-lab heard it at 166-168 ms, -26.8 dB).
* Late changes (built, light-checked only): wavefront reflections (reflect + gather), ordered traversal, box proxies
  for small props, incremental probes (1/4 per update), source own-shell 0.5 m, wide tap search + exact image-source
  validation, round robin over the source budget, up to 3 opening paths per source, 48 sample-ray polylines in
  `sg_audio_acoustics_debug` (index 64, kind 3), static world BVH (static instances baked at load into one SAH BVH).
* Cost: palm-island 0.86 ms GPU / frame (worst 3.0), shoebox 64 sources medium 1.98 ms / frame (worst 6.4), both
  measured before the static world BVH.

**Still to do, in order**
1. Re-measure frontier town (`node tests/acoustics/frontier.mjs town`) on a quiet GPU: the two runs after the static
   world BVH were taken with the GPU saturated by other jobs (even the trivial events kernel read 8-12 ms), so they say
   nothing. Before it, town cost ~9 ms / frame at medium: probes and paths dominated.
2. Run the whole suite once (`node tests/acoustics/run.mjs`, then `livedoor`) on the current build: the multi-path
   paths kernel, static world and round robin have only had the lcorridor check.
3. Worst-frame spikes: frame 0/1 of an update carries probes + shortest paths + a reflect batch (6.4 ms worst at 64
   sources); spread those too.
4. Real mesh simplification (quadric) if town is still over budget; the static BVH may already be enough.
5. A static instance that moves anyway (moved by something we did not predict) keeps its old place in the static
   world: detect on the GPU (compare with the baked transform) and fall back to the dynamic top level.

**Half-done / where**
* Nothing half-written. `tests/acoustics/run.mjs perf` takes `AC_PERF=64:medium` for a single configuration.

Design: `docs/audio-design.md` (agreed with audio-dsp and audio-lab). Owner of the simulation files below.

## Files

| File | What |
|---|---|
| `src/audio/acoustics.h` | constants, material table API, BLAS builder API, event types 8/9/10, `SG_AUDIO_ACOUSTIC` (until audio.h has it) |
| `src/audio/acoustics_materials.c` | 22 built-in materials, 8 octave bands, cited; keyword defaults; `sgpu.audio.materials` overrides. Order = GPU# index (audio-lab's compiler reads `k_defs`) |
| `src/audio/acoustics_geom.c` | per-mesh weld + binned SAH BVH (CPU, load time), CPU reference traversal |
| `src/audio/acoustics_module.c` | module "acoustics" (order 45): pipelines, buffers, geometry/material sync, per-frame dispatch, readback ring, accumulation, T60, posting to spatial.h, `SGPU_AUDIO_REPORT` |
| `shaders/engine/acoustics_common.glsl` | bindings, structs, push block, two-level traversal, histogram atomics |
| `shaders/engine/acoustics_events.comp` | event ring -> source table (every frame), acoustic index + gen written back into records |
| `shaders/engine/acoustics_tlas.comp` | top level from sg_instances (sort, implicit BVH), one workgroup |
| `shaders/engine/acoustics_direct.comp` | direct path per source |
| `shaders/engine/acoustics_probes*.comp/.glsl`, `acoustics_sssp.comp`, `acoustics_paths.comp` | probe grid, shortest paths from the listener, opening paths with Kurze-Anderson edge loss |
| `shaders/engine/acoustics_reflect.comp` | listener rays: diffuse rain, detection spheres, image-source taps, room statistics |
| `tests/acoustics/run.mjs` | headless suite (projects written into $TMPDIR) |

## State

* On where `"sgpu": { "audio": { "acoustics": {...} | true | "medium" } }`, or `SGPU_ACOUSTICS=1` / `SGPU_AUDIO_ACOUSTICS=1`
  (the same switch audio-dsp's renderer uses). `SGPU_ACOUSTICS_QUALITY=low|medium|high|ultra`.
* Results go to audio-dsp's renderer (spatial.h, `AC_HAVE_SPATIAL` 1): listener, paths (kind 0, one kind 1, up to 8
  kind 2), histograms + late[8], reverb at 4 Hz.
* Shaders are engine shaders: `node build.mjs --jobs 4` embeds them (`sg_spv_acoustics_*`).

## Verify

```
editor-rs/tools/slot --exclusive perl -e 'alarm 300; exec @ARGV' node build.mjs --jobs 4
node tests/acoustics/run.mjs            # shoebox, hole, lcorridor, door (each player run takes a slot itself)
node tests/acoustics/run.mjs livedoor   # audio-lab's door scene: paths open / close live as GPU# moves the door
node tests/acoustics/run.mjs perf       # GPU ms per frame at 1 / 64 sources x low/medium/high (best of 2)
node tests/acoustics/frontier.mjs town  # acoustic BVH vs physics colliders: rays per second on frontier
```

## State, 28 Nov late

* Default ON for every project with `sgpu.events.sounds` (and a scene); `"sgpu.audio.acoustics": false` off. audio-dsp's
  renderer gets everything through spatial.h.
* Reflections are a wavefront: `acoustics_reflect.comp` (a thread per ray, segment records) + `acoustics_gather.comp`
  (a thread per record x source pick: shadow rays, detection, taps). Early specular paths: wide discovery sphere +
  exact image-source validation (`tapValid`).
* AC_SHELL 0.5 m round every source hides nothing (lab marker spheres).
* Probes: a quarter re-tested per update (`probeSlices`), all when the grid moves a cell.
* Small meshes (< 1.5 local units, `boxBelow`) become their box; others welded at extent / 40 (`weld`).

## Next

* Big-scene cost: real mesh simplification (quadric) for buildings; measure frontier town again.
* `sg_audio_acoustics_debug`: sample ray polylines for audio-lab's overlay (kind 3).
* Round-robin for sources over the budget (low quality: 32) instead of dropping them.
* Several opening paths per source (today the shortest one).
