# Terrain shadow plane oracle

Run from the repository root:

```powershell
node tests/terrainshadows/run.mjs
```

`--source <project>` selects an isolated island snapshot; `--out <directory>` changes the default
`tests/out/terrain-shadows` evidence folder. This command is CPU-only and never launches a game.

The test compares the terrain filter's analytic depth gradient against independent world-space ray/plane
intersections for every texel of its nine four-sample gathers. Identity, translated, scaled and rotated
orthographic shadow maps exercise UV/NDC scaling, reverse-Z sign, physical bias, gather ordering and a
near-parallel receiver guard. The fixed seed produces 31,896 comparisons. It also checks the proportional
receiver range for each scene body and that only the near patch, not the planetary globes, gains casting.

Source guards tie the mathematical contract to `terrain_sun_shadow.glsl` and check that its derivative call
precedes per-pixel distance/lighting conditions. The only enclosing conditions allowed by this check are the
draw-uniform observed-body identity and projection radii. Changing the formula, matrix convention, gather
order or control flow requires reviewing these guards and the independent oracle together.

This does **not** execute the GLSL on the CPU, prove GPU floating-point precision, validate neighbouring
geometry across a crease, or measure appearance/performance. GSC/native compilation and full-scene GPU
captures remain separate requirements. The initial integration used complete assets, matched performance
controls and Vulkan-validated walking/descent with 120 Hz rendering and 60 Hz physics. Evidence and its
limitations are documented in `examples/island-gs/docs/performance-evidence.md`.

The filter applies established receiver-plane PCF to the existing native directional map; it is not a new
global illumination method. See Microsoft's [per-texel depth bias discussion](https://learn.microsoft.com/en-us/windows/win32/dxtecharts/cascaded-shadow-maps#calculating-a-per-texel-depth-bias-with-ddx-and-ddy-for-large-pcfs).
