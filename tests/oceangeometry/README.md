# Ocean lattice geometry

The ocean uses a shared 385 × 385 vertex lattice and exponential spread 7. The previous procedural strip mesh used 496 cells per axis, spread 9, duplicated row/strip vertices, and degenerate strip tips. Animated wave geometry and all pixel shading remain in `Ocean.gs`.

Regenerate or verify the deterministic asset:

```powershell
node examples/island-gs/tools/build-ocean-grid.mjs
node examples/island-gs/tools/build-ocean-grid.mjs --check
```

The generator verifies unique cells, shared indices, winding, nondegenerate triangles, and float32 UV coordinates. It writes `models/ocean/ocean-grid.glb`: 148,225 vertices and 294,912 triangles, with the same grid diagonal. The shader still supplies every position; stored positions only establish conservative asset bounds. `build-solar-scene.mjs` preserves the generated sea mapping.

Prepare without starting a GPU player, then run with an available GPU lane:

```powershell
node tests/oceangeometry/run.mjs --prepare-only
node tests/oceangeometry/run.mjs --run
```

Preparation reuses the focused ocean-pole dependency fixture and copies actual production wave kernels and displacement helpers. Each of eight cases runs 12 frames and compares 512 deterministic points across eight distance bands from 5 cm to 500 m. It interpolates the old and new mesh triangles and compares both with exact `Displaced` evaluated at the same rest coordinate. Cases cover wind strengths 2, 7 and 15, deep/shallow/shore floors, flat/half/full projection, and the far pole. No water material is replaced in the production project.

The GPU probe checks finite results, projection selection, and sampled geometry error. At 900-pixel height and focal factor 1.6, candidate error must stay below 1.2 pixels, below 0.17 pixels within 5 m, and close to the old mesh's RMS error. This pinhole comparison aims at each sample and intentionally includes points that a real scene could occlude. It measures a bounded set of wave phases and flat seabed dependencies; it does not replace full-scene shoreline, low flight, reflection, or motion review.

The initial RTX A4500 comparison passed all eight cases with no Vulkan validation errors or invalid values (49,152 kernel samples; final-frame error arrays cover 4,096 points). Maximum sampled error was 1.0514 pixels for the new mesh versus 1.1187 for the old mesh. Deep storm RMS error at 50–150 m was 0.4526 versus 0.4521 pixels; within 5 m, new-mesh position error was at most 1.67 mm. Raw evidence is under ignored `tests/out/ocean-stage2/geometry-results/`; reproducible runs write `out/results/`.

Separate frozen full-scene homeground profiling at 1600 × 900 measured 35.1665 ms with the original strips, 33.567 ms with the exact 496-cell indexed mesh, and 32.444 ms with the new lattice (480 frames, 120 warmup). These measurements isolate the ocean mesh change and do not include subsequent renderer or terrain work. They do not meet the 120 FPS target.

One deferred material optimization is to skip foam noise and foam lighting when cascade foam is nonpositive and both the shore and surf envelopes are exactly zero. Deep water at depth ≥1.8 m satisfies the latter conditions. This was identified in source but is not implemented or measured; reflections, caustics, and the wave spectrum must remain intact in any follow-up.
