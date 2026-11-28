# Planet terrain materials

Nonliving worlds use independent repeating scans and body-fixed geological regions. The authored island retains its existing material path. This change addresses repeated small cliff motifs, camera-dependent atlas-border smearing, and the abrupt disappearance of all colour detail on grazing faces. Geometry stability and the terrain normal solution are separate systems.

## Coordinates and filtering

Material coordinates are physical metres relative to the celestial body, before projection. The observer's chart, camera distance and projection blend do not change patch positions, scales or rotations. Cliff detail uses three triangular-lattice patches with deterministic offsets, quarter rotations and scale variation. Seventh-power barycentric weights have continuous compact support, so negligible patches become zero before their texture fetch. This is approximate contrast-preserving blending, not histogram preservation.

Each patch rotates and scales its original screen derivatives with its UVs and passes them to `SampleGrad`. Tangent perturbations use the transpose rotation and the same scale. Screen derivatives are computed before material branches. No geological sampler clamps a wrapped UV inward according to footprint; native repeat addressing handles tile boundaries and mip filtering. Dust and close grain also use extracted repeat tiles. The unrelated authored island atlas path remains unchanged.

Colour visibility uses a conservative eightfold anisotropic footprint estimate while leaving actual sampling gradients intact. Normal detail has a separate major-footprint fade. The packed colour/roughness/height/AO texture is still sampled when normal detail disappears, preserving visible joints and material variation instead of returning immediately to plain colour. Sampling the normal texture stops only once its contribution is zero.

The shader still weights triplanar axes using the supplied surface normal. That normal and the reconstructed physical position can change with geometry LOD. Removing camera-dependent UV insets does not by itself prove every motion artifact solved; moving-camera and projection tests must include the final geometry.

## Terrain families

The existing geology's broad province, grain and fracture fields distinguish brighter exposed ice from darker rough regolith. Coherent intermediate-scale groove staining connects planetary fissures to scan detail; fracture colours remain distinct. These are procedural interpretations of geological terrain classes, not a reconstruction of measured surface imagery. The cheap terrain-bounce reflectance helper uses the same province palette and averaged detail, without adding texture queries to its lighting bake.

The initial material design draws on [NASA's bright/dark Ganymede terrain reference](https://science.nasa.gov/photojournal/bright-dark-terrain-boundary-ganymede/). The important distinction is between coherent terrain regions, rather than applying one identical rock response everywhere.

## Assets and bindings

`WorldTerrainMaterials` is appended after `WorldSunLens` and attaches to the existing Terrain entity. It supplies four texture handles, with no kernel or update loop. `GeologicalMaterial` resolves this component once after its distant fallback; helpers receive the selected handles. A missing binding returns the existing geological average. Terrain's existing storage layout and cave texture defaults are preserved.

The sources are [Aerial Rocks 02](https://polyhaven.com/a/aerial_rocks_02), by Rob Tuytel, and [Dense Sand](https://polyhaven.com/a/dense_sand), by Dimitrios Savva, distributed under [Poly Haven's CC0 license](https://polyhaven.com/license). `tools/build-planet-materials.mjs` derives the four textures from the existing island atlases without altering them. See [asset channels, build commands and provenance](../textures/planet/README.md); `textures/planet/manifest.json` records full source-atlas and output hashes. Production paths are relative to the project, with no prototype cave-slot aliases.

The cliff surface packs encoded linear luminance, roughness, height and AO. Its luminance encoding inverts the existing `Isl.ToLinear` polynomial, retaining dark-value precision in RGBA8. Normal XY data is unchanged. CPU mip/bilinear checks measured luminance RMSE below 0.00076 across 60,000 samples, and exact roughness/height/AO bytes under the tested mip model. Native filtering and image comparison remain the final acceptance checks.

## Technical references and validation

[Mikkelsen's Practical Real-Time Hex-Tiling](https://jcgt.org/published/0011/03/05/paper-lowres.pdf) motivates randomized patch orientation, sharpened blend weights and consistent texture-gradient/normal transforms. [Heitz and Neyret's histogram-preserving method](https://eheitzresearch.wordpress.com/722-2/) explains the contrast loss of ordinary blending; its Gaussianized textures and inverse lookup are not implemented here. [Khronos's array-texture documentation](https://wikis.khronos.org/opengl/Array_Texture) explains independently filtered texture layers; this project uses independent 2D repeat images, without adding an array-texture engine feature.

Run the focused CPU regression from the repository root:

```powershell
node tests/terrainmaterials/run.mjs --source examples/island-gs
```

It audits the actual shader's sampling contract, checks repeat-boundary continuity and transformed gradients against an independent analytic oracle, and verifies the generated asset manifest. These CPU checks do not substitute for actual shader execution or moving-camera acceptance. Full GSharp and native SPIR-V compilation were also checked.

The earlier material-only gallery comparisons omitted the same 54 glTF meshes on both sides because their isolated projects lacked a `models` directory. Their material images and relative timing experiments are controlled partial-scene evidence; their absolute frame times are **not complete-runtime performance results**. Final combined performance and sustained 120 FPS remain pending. New full-scene captures must resolve every model, reject missing-mesh warnings, and include matched foot/hover views plus traversal and projection transitions before claiming acceptance.
