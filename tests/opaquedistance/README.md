# Opaque camera-ray distance

This regression exercises `Render.OpaqueDistance` through the native renderer.
It reads linear HDR, reverse-Z depth and entity IDs directly; screenshots are
review artifacts, not the numerical oracle.

Build the selected native player first, then coordinate the GPU lane:

```powershell
node build.mjs --no-copy
node tests/opaquedistance/run.mjs
```

`SGPU_TEST_PLAYER` selects another native build. The runner links its test driver
against that build's existing engine objects, ensuring the same renderer is
tested. `--prepare-only` writes fixtures; `--build-only` also compiles the driver.
Neither option starts GPU work. The full run enables Vulkan validation.

Coverage includes native and custom alpha-tested mesh occluders, empty sky,
a single traced type, preservation of opaque HDR/depth/IDs during accumulation
and resolve, HDR values above one, and continuation rays reporting infinity.
Perspective, orthographic and odd-size resize cases exercise projection and
resource lifetime. A translated, rotated scene exercises camera-relative depth
at approximately 18 km from the origin.

The distance oracle unprojects the opaque depth using the inverse projection
matrix, independently of the shader's analytic reconstruction. Its 8 mm bound
includes the deliberate RGBA16F encoding of the query into the HDR readback.
The translated plane-position check allows 25 mm for absolute world-position
float precision; the distance check keeps its original 8 mm bound.

To verify a native pipeline compilation change against an earlier build, run
`node tests/opaquedistance/compare-render-pipelines.mjs --before-player=PATH --after-player=PATH`.
It builds the same regression against each build's existing objects and compares every raw HDR, reverse-Z depth
and entity-ID readback byte for byte, including continuation rays, an additional empty traced type that forces
multi-type scheduling, and 67 loaded traced types testing the 64-type limit with an empty type owning resolve.
`--prepare-only` builds both drivers and fixtures without taking the GPU lane.
