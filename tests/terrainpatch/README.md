The fixture extracts production clipmap, globe and projection helpers into an isolated GSharp project. It checks complete triangle ownership, fixed canonical samples, exact rendered parent edges and solar-origin invariance. Source hashes are recorded; no gameplay source or scene is modified.

Each ready solid-body case samples 4,096 points across ten clipmap centres, including all atlas edges and corners. An independent search of actual owned quads checks that every point has exactly one owner across the globe and near levels. All vertices of a primitive must share ownership. Parent-grid vertices retain their fixed body samples; other vertices follow the bounded blend toward their fixed parent triangle. Explicit boundary midpoints exercise every adjacent level under flat, partial, rigid and very large curvature. Only edges of the union of atlas representatives count as boundaries: a representative edge hidden inside another window is not a stitch. Parent endpoints must remain outside their own transition band where a child joins them.

Canonical round trips have a radius-normalized float tolerance. Vertex-position, rendered parent-edge and solar-origin checks require exact equality. Grid constants, packed indexing and frame-dependent level widths are extracted from source. Cases include the home layout, nonhome layout, tiny moons, unavailable caches, orbit, gas bodies and negative basins on both layouts. Synthetic fields do not replace authored-height motion tests, prop-seating review or complete-scene performance measurements.

```powershell
# CPU preparation only; --source defaults to the production Code directory.
node tests/terrainpatch/run.mjs --prepare-only
# Requires an idle, exclusively assigned GPU lane.
node tests/terrainpatch/run.mjs --player build/sgpu-player.exe
# Only the two negative-basin layout cases.
node tests/terrainpatch/run.mjs --seam-only
```

`--source`, `--compiler` and `--out` override paths. The negative basin is a six-metre trough which is zero at whole globe-grid rows but deep between them, so incorrect stitching cannot hide behind a constant sphere. The old strip gap remains historical evidence in Git; `--expect-gap` is rejected for this topology.

The wide packed candidate passed all eight cases on 2026-11-03 with zero ownership errors, exact parent edges, exact solar-origin invariance and zero Vulkan validation errors. Evidence is under `tests/out/terrain-motion-current/wide-seam-fixture/run`. This validates atlas packing and stitches, not the visual acceptability of every LOD transition. `../terraingeologymotion/run.mjs` measures sharp authored terrain at fixed physical sites; `../terrainmotion/run.mjs` retains the smooth-field coarse and transition controls. Integrated routes and frame timings live in `../solarorbits/gallery.mjs`.
