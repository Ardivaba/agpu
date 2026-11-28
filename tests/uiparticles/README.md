Run `node tests/uiparticles/run.mjs` with a built native player, or set
`SGPU_TEST_PLAYER` to a private build. `--prepare-only` only compiles the GSharp fixture.

The 48-frame native test draws and clicks UI while one component bursts 64 particles
in fixed update and 32 from the button callback. It checks the actual GPU emitter
map and live counts, the button state, visible UI pixels, and zero validation errors.
This catches accidental aliasing between the UI buffer and particle request queue.
An additional immortal emitter bursts exactly 4,096 particles at startup. Its count
must stay at 4,096 across the initial zero-delta simulation and subsequent frames;
emitting twice would fill the pool and starve gameplay bursts.
No timing claim is made. Generated fixtures, screenshots, and logs stay under `out/`.
