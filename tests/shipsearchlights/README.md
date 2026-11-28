# Ship searchlights

`node tests/shipsearchlights/run.mjs` prepares an isolated, complete-asset project and capture plans.
With an exclusive GPU lane, add `--run` or use `--run-only` after preparation. Optional `--out`, `--source`,
`--player`, `--cache` and comma-separated `--case` arguments select paths and gallery views.

The default views are the physical night sides of the Moon and Ganymede and the original island at night.
Each runs with lights off, L held continuously, and two distinct L presses returning them to off.
Assertions verify the real GPU input/state, finite light pose, exact full fade endpoints, the expected body,
complete glTF assets, native completion, Vulkan validation and byte-identical off/off-again screenshots.
The on image must differ; visual inspection must additionally confirm that the terrain is illuminated.

Captures are 1600×900 over 480 frames, excluding the first 120 from GPU timing. Orbital tracks are frozen;
weather and water remain animated. Validation is enabled, so compare these timings only within this suite.
The first run can spend considerable time compiling changed material pipelines. Subsequent phases share
the cache. No compiler implementation changes are required.

## Accepted capture, 2026-11-03

All nine full-scene runs passed on the RTX A4500, including exact off/off-again PNG equality and zero Vulkan
validation errors. Visual review confirmed terrain illumination on both moons and lighting on the island's
pier, rocks, beach and water. The Moon horizon's RGB and alpha pixels are unchanged by switching the lights on.

| View | Off / on / off-again median, ms | On minus mean of both off runs |
| --- | --- | --- |
| Moon night side | 15.644 / 15.814 / 15.577 | +0.204 ms |
| Island shore at night | 36.316 / 37.548 / 36.460 | +1.159 ms |
| Ganymede night side | 17.676 / 17.936 / 17.682 | +0.257 ms |

These are validation-enabled fixed views, not a whole-game frame-rate guarantee. The water-heavy island view
costs more than the dry terrain views. Source/binary identities, native logs, startup arguments, state dumps,
timing samples and original PNGs are preserved in `tests/out/ship-searchlights/` locally.
