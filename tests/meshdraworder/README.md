This focused native regression reads actual linear HDR color, entity IDs, camera depth and shadow depth. It tests component mesh submission ordering without relying on screenshots:

- Coplanar meshes with lexical variant order opposite `Order`; the higher order wins the equal-depth comparison. One component declares both `Order` and `RenderOrder`, verifying `Order` precedence.
- Equal orders use the lexical component-name tie break.
- Depth still selects the nearer noncoplanar mesh even when it is submitted first.
- A `RenderOrder` cutout foreground preserves both solid pixels and a hole onto a background mesh. Filling and restoring the cutout changes shadow coverage and restores every HDR/entity/depth/shadow pixel exactly.
- Two target hooks claim one mesh. Their existing variant claim winner remains unchanged when draw submission order changes.

The runner links against an existing native build and never rebuilds the engine. CPU-only preparation/building does not acquire the GPU lane.

```powershell
node tests/meshdraworder/run.mjs --build tests/out/terrain-refinement/ordered-build --build-only
node tests/meshdraworder/run.mjs --build tests/out/terrain-refinement/ordered-build
```

Use `--out` to isolate binaries and generated projects. `--expect-unsorted` records the old lexical winner for the first coplanar pair while retaining every preservation assertion; it is intended only for a frozen pre-fix build. GPU execution requires an exclusively assigned idle lane and enables Vulkan validation.

On 2026-11-03 the ordered native candidate passed every readback assertion with zero validation errors. Filling the cutout changed 1,332 shadow texels; restoring it restored the complete HDR/entity/depth/shadow targets exactly. The frozen pre-fix native build failed only the intended coplanar-order assertion (entity 12 instead of 11), with all preservation checks passing. Logs are under `tests/out/terrain-refinement/{ordered-fixture-run,unordered-fixture-red}.log`. The fixture uses eight mesh-hook variants, matching the runtime limit, and reuses types for the noncoplanar depth case.
