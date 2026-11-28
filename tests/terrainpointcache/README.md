# Terrain grid-point cache parity

This fixture extracts the real packed patch mapping, `WorldTerrainPatchCache`, lattice normals and planet projection. It bakes actual `PlanetGeology.Field` into a linear-clamp octahedral height image at the production resolution. The cached path is compared with the original direct vertex path, including separately projected parent endpoints.

```powershell
node tests/terrainpointcache/run.mjs --prepare-only --out tests/out/terrain-point-cache/review
node tests/terrainpointcache/run.mjs --run-only --out tests/out/terrain-point-cache/review
```

Preparation is the default and launches no GPU process. `--run` prepares and then runs; execution needs an exclusively assigned GPU lane. `--source` accepts a project or its `Code` directory and defaults to `examples/island-gs`. `--player`, `--compiler`, `--tools` and `--out` override local paths; `SGPU_TEST_PLAYER` and `SGPU_GSC` are also supported. Source and generated-fixture hashes are checked before execution. Outputs stay under ignored `tests/out/`.

The six cases cover a sharp Ganymede region, an atlas edge, an atlas corner, the home layout, a 1.3-metre moon and disabled-cache fallback. Each runs five frames with Vulkan validation; the last three frames test 4,096 candidate stream vertices each. Owned triangles mix flat, intermediate and spherical projection. Checks require available finite cached results, preserved position/normal/footprint/near weight, and rejection of every cache read when disabled. The native frame-kernel ordering and cross-component value-return interfaces are exercised.

The original isolated GPU run passed on 2026-11-03 with zero Vulkan errors. Position, normal, cell-span and near-weight differences were exactly zero for 9,097 Ganymede samples, 9,144 edge samples, 9,101 corner samples, 9,247 home-layout samples and 9,130 tiny-moon samples. The disabled case checked 9,097 owned vertices and accepted no cached result. Evidence remains in `tests/out/terrain-motion-current/point-cache/probe/results.json` and its logs.

After promotion, this tracked runner passed CPU preparation/GSharp compilation in `tests/out/terrain-point-cache/promoted-prepare`. All eight generated `.gs` files are byte-identical to the GPU-passed isolated fixture. The refreshed runner has not itself been rerun on GPU while the user tests standalone.

The body/frame provider is controlled. The home case checks its geometry layout using nonconstant geology, not the original authored island height function. This fixture does not establish whole-scene frame time, visual quality, moving LOD stability or same-process body transitions; those require separate integrated checks. The per-frame generation and disabled fallback are exercised, but manually suppressing an otherwise enabled kernel is not part of this fixture.
