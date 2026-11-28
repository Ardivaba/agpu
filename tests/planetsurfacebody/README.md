# Planet surface receiver values

`PlanetBody.ReadSurfaceBody` resolves a body once and returns the values used by terrain materials and lighting.
This fixture extracts the actual production accessor, return struct, property declarations and expression helpers.
It compares calls through entity handles against direct reads through the component iterator. It checks the
32 catalogue bodies, six style/boundary cases (including a zero radius), and a missing component's default returns.
The query has no persistent storage or update stage.

Prepare and compile the fixture without starting the GPU:

```powershell
node tests/planetsurfacebody/run.mjs
```

With the exclusive GPU test lane available, add `--run`. The runner refuses to start while another known native
GPU test/player is running. `--source`, `--player` and `--out` accept explicit paths. Use a fresh `--out` after a
completed GPU run to preserve its evidence. Outputs default to `tests/out/planet-surface-body/probe/`.

The original winning-query fixture passed all 38 bodies, all six styles, and invalid-handle defaults on the
RTX A4500 with zero field mismatches or Vulkan validation errors. That recorded run is under
`tests/out/terrain-shading-current/surface-query/parity/`. The checked-in runner has separately passed
CPU preparation/GSC; its GPU execution is opt-in. This value test does not measure shading appearance or cost;
the complete-scene comparisons are documented in the island's `docs/performance-evidence.md`.
