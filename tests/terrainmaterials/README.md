This focused CPU regression checks the planetary material's repeat/filtering contract and derived assets. It never launches a GPU process.

```powershell
node tests/terrainmaterials/run.mjs --source examples/island-gs
```

`--source` selects an isolated project; `--out` selects the result directory. The project must contain the four generated textures and their manifest. Rebuild them with `tools/build-planet-materials.mjs` when necessary.

The script checks that the actual repeat helper passes unchanged coordinates and gradients to `SampleGrad`, that patch coordinates do not use camera state, and that rotated UVs, gradients and normal perturbations retain their paired transforms. It evaluates the source's small rotation helper against an independent analytic-gradient oracle, including all quarter rotations and patch scales. A periodic analytic texture checks repeat-boundary continuity. Continuous compact-support weights have a bounded mixture change; asset SHA256 hashes must match the deterministic manifest.

The remaining hex and hardware texture sampling are not executed by these CPU checks. GSharp/native SPIR-V compilation, actual shader images, moving-camera/projection registration, mesh coverage and complete-runtime timing remain separate requirements. Earlier isolated material galleries lacked the same 54 glTF meshes on both sides and are only partial-scene comparisons. New runtime captures must resolve all models and reject missing-mesh warnings.

The 2026-11-03 CPU run against the clean material candidate passed. Full image and performance acceptance belongs to the combined geometry/material/runtime test after the user finishes testing; no sustained 120-FPS claim is made here.
