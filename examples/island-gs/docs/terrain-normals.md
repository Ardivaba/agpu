# Terrain normals: validation and limits

`PlanetMeshNormals` replaces the active body's coarse wide-stencil shading normal near the surface with an
area-weighted normal of six incident displaced lattice triangles. Fine cached normals, scanned materials,
terrain positions and lighting remain unchanged. Inactive bodies and distant active globes keep their existing
path, avoiding extra vertex height reads on small distant bodies. No component storage layout changes.

At parent edges, odd vertices carry the raw average of parent endpoint normals until fragment interpolation.
Octahedral neighbors fold across the same identified edges as geometry. Subtracting the first ring point before
area accumulation avoids precision loss from large common plateau heights. The result is a smooth lattice normal;
it is not the exact normal of every morphed/projected triangle.

Matched Ganymede readbacks at 1600x900/frame 480 preserve byte-identical depth, linear depth and entity IDs, with
identical camera matrices and no invalid HDR values. A proven Sun-facing dark wedge at pixel (1046,320) changes
from red HDR 0.00533 to 0.36304. Its adjacent similarly oriented pixel (1040,320) changes from 0.15027 to 0.33691:
the false 28.18x discontinuity becomes 1.08x. Other zero-detail probes recover direct light too. A detail-bearing
dark probe remains, so the comparison does not prove that every shading defect has been removed.

RTX A4500 static GPU profiles, 480 frames/120 warmup, 1600x900:

| View | Baseline median / p95 ms | Lattice normal median / p95 ms |
| --- | --- | --- |
| Ganymede hover | 13.7465 / 14.660 | 13.5815 / 14.385 |
| Earth authored ground | 28.2710 / 29.842 | 28.4325 / 29.865 |
| Mars hover | 15.2365 / 15.994 | 15.1280 / 16.096 |
| Ganymede foot | 11.4575 / 12.081 | 11.1635 / 12.017 |

All eight profiles report zero Vulkan errors. These short pairs support maintained rendering cost; they do not
establish sustained 120 FPS. Foreground scanned detail remains visible. Material repetition and coarse distant
geometry remain unchanged, and movement/projection regression is a separate requirement.

The later [asset-completeness audit](performance-evidence.md) verified all 54 glTF references in both saved
normal snapshots and found no empty-mesh warnings in these eight logs. The missing-model defect affected the
subsequent material experiments, not this table or its recorded terrain depth/entity comparison.

The [actual-source GPU fixture](../../../tests/terrainnormals/README.md) covers fine legacy equivalence,
lattice gradients, atlas/corner continuity, parent interpolation, tiny moons and high plateaus. It uses synthetic
height fields; it cannot establish full-scene motion quality. Local raw captures, source hashes and profiles are
under `tests/out/terrain-material/lattice-normal/` and `tests/out/terrain-readback/captures/lattice-*`.
