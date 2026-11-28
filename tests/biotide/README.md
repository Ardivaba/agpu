# Bioluminescent tide field regression

Run from the repository root after building the native player and preparing the
island's terrain and cave textures:

```powershell
node tests/biotide/run.mjs
```

Optional arguments select cases, for example `run.mjs wet teleport`. Set
`SGPU_TEST_PLAYER` to override `build/sgpu-player.exe`. Native logs, component
dumps and the generated fixture stay in ignored `out/`.

The fixture copies the current production GSharp sources. It replaces
`IslandPlayer` with an explicitly controlled pose driver and disables natural wave
excitation, so movement is the only possible source. It runs the actual compiled
`BioTide` kernels, terrain sampling and ocean surface calculation under Vulkan
validation. A later GPU kernel reads every published field cell and records
quantized sums, the memory centroid and invalid/dry-land counts. Assertions inspect
these values rather than image brightness or a JavaScript simulation.

- `wet`: both channels respond to wet movement, stop receiving input when movement
  stops, decay at distinct rates, and measurable field mass follows the
  current. The publication step count must advance once per frame.
- `pier`: movement 1.8 m above the water deposits no energy.
- `land`: movement on dry terrain deposits no energy.
- `teleport`: a 22 m discontinuity between wet positions deposits no connecting wake.
- `inactive`: the disabled component neither deposits energy nor advances its field.

Every case checks finite values and absence of excitation on dry terrain. These
tests cover simulation behavior, not the real player controller, mote rendering,
art direction or frame-time budget. The reduction and component readback add test
overhead: use `examples/island-gs/tools/review-tide.mjs --bench` for the separate
full-scene performance comparison.

The advection assertion detects a subtle failure at this grid resolution and
current speed: hardware bilinear weights can round a tiny per-frame displacement
back to the texel center, leaving a seemingly persistent wake stationary. Explicit
floating-point bilinear interpolation preserves the subtexel movement.
