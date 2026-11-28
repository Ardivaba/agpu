# Island cold pipeline baseline (2026-11-04)

Dump: `examples/island-gs` at exp-bench 6033d603a (= experimental 07647126b + the dump hooks), stub-mode dump
(`dump.mjs`), 162 pipelines. Replay: `run.mjs replay ... --glslang-time`, sequential, no VkPipelineCache, NVIDIA disk
cache disabled + per-create nonce. RTX A4500, driver 565.90, 8 CPUs, 28 GB RAM. **Three to four other agents were
compiling on the machine (CPU load 60-100 %)**; repeated measurements of one pipeline varied by up to 3x for the
short ones (Ocean.Draw1 mesh-shadow 63.4 / 21.6 / 18.6 s) and ~7 % for the long ones (Ocean.Draw1 mesh-forward
1726 / 1847 s).

## Totals

- Driver (`vkCreate*Pipelines`, sequential sum): **6044 s (100.7 min)**; compute 1337 s, graphics 4707 s.
- Graphics creation feedback: vertex stages 108 s, **fragment stages 4597 s**.
- glslang (engine command line, per stage, sequential): 66.7 s for all requests, 57.2 s for unique SPIR-V, i.e. ~1 %
  of the driver time. Recompiling every dumped GLSL reproduced the dumped SPIR-V byte for byte.
- Concentration: top 1 = 34.7 %, top 2 (Ocean.Draw1 depth + forward) = 63.3 %, top 5 = 79.5 %, top 10 = 89.1 %,
  top 20 = 96.2 %; 75 of 162 pipelines take under 100 ms.
- Peak driver memory (private bytes during one create): Ocean.Draw1 forward 20.4 GB, depth 18.7-18.8 GB,
  IslandShip.OnFixedUpdate ~7.7 GB, PlanetGlobeTerrain forward 3.8 GB, PlanetTerrainPatch forward 2.3 GB.
- No two pipeline records are identical (nothing is created twice); 21 SPIR-V modules are shared (the fullscreen
  vertex shader by 12 pipelines, each mesh vertex shader by its forward/shadow/depth pipelines).

## Top 30

| # | seq | pipeline | variant | kind | cold create | share | cum | feedback vert / frag | SPIR-V KB | GLSL KB | glslang ms |
|---:|---:|---|---|---|---:|---:|---:|---|---|---|---:|
| 1 | 114 | Ocean.Draw1 | mesh-depth | graphics | 2097.2 s | 34.7% | 34.7% | 11.8 s / 2085.1 s | 186 / 407 | 428 / 427 | 1163 / 1348 |
| 2 | 112 | Ocean.Draw1 | mesh-forward | graphics | 1726.4 s | 28.6% | 63.3% | 28.8 s / 1696.6 s | 186 / 408 | 428 / 427 | 466 / 385 |
| 3 | 40 | IslandShip.OnFixedUpdate | compute | compute | 571.7 s | 9.5% | 72.7% |  | 234 | 489 | 579 |
| 4 | 104 | WorldZShipAutopilot.OnFixedUpdate | compute | compute | 205.7 s | 3.4% | 76.1% |  | 225 | 370 | 302 |
| 5 | 122 | PlanetGlobeTerrain.Draw3 | mesh-forward | graphics | 202.9 s | 3.4% | 79.5% | 1.98 s / 200.7 s | 125 / 401 | 457 / 456 | 426 / 458 |
| 6 | 127 | PlanetTerrainPatch.Draw4 | mesh-forward | graphics | 202.8 s | 3.4% | 82.8% | 5.62 s / 197.1 s | 167 / 409 | 458 / 457 | 2107 / 1628 |
| 7 | 126 | PlanetTerrainPatch.DrawBounds4 | compute | compute | 113.3 s | 1.9% | 84.7% |  | 188 | 478 | 1270 |
| 8 | 79 | RemoteVegetation.Place | compute | compute | 107.0 s | 1.8% | 86.5% |  | 153 | 397 | 309 |
| 9 | 38 | IslandPlayer.OnFixedUpdate | compute | compute | 93.7 s | 1.6% | 88.0% |  | 227 | 388 | 375 |
| 10 | 113 | Ocean.Draw1 | mesh-shadow | graphics | 63.4 s | 1.0% | 89.1% | 38.9 s / 24.4 s | 186 / 402 | 428 / 427 | 1366 / 1552 |
| 11 | 107 | Grass.Draw0 | mesh-forward | graphics | 57.0 s | 0.9% | 90.0% | 320.5 ms / 56.6 s | 86 / 249 | 406 / 405 | 375 / 1009 |
| 12 | 132 | Prop.Draw5 | mesh-forward | graphics | 55.4 s | 0.9% | 90.9% | 805.9 ms / 54.5 s | 93 / 296 | 397 / 396 | 428 / 419 |
| 13 | 108 | Grass.Draw0 | mesh-shadow | graphics | 53.3 s | 0.9% | 91.8% | 270.6 ms / 53.0 s | 86 / 244 | 406 / 405 | 336 / 380 |
| 14 | 109 | Grass.Draw0 | mesh-depth | graphics | 52.0 s | 0.9% | 92.7% | 258.4 ms / 51.7 s | 86 / 248 | 406 / 405 | 349 / 353 |
| 15 | 46 | NuclearWarhead.OnFixedUpdate | compute | compute | 47.6 s | 0.8% | 93.5% |  | 199 | 463 | 334 |
| 16 | 56 | Ocean.OnRenderPixel | accumulator | graphics | 42.1 s | 0.7% | 94.2% | 3.9 ms / 42.0 s | 1 / 255 | - / 432 | - / 385 |
| 17 | 121 | PlanetGlobeTerrain.DrawBounds3 | compute | compute | 35.6 s | 0.6% | 94.8% |  | 173 | 478 | 457 |
| 18 | 39 | IslandPlayer.OnUpdate | compute | compute | 31.5 s | 0.5% | 95.3% |  | 195 | 388 | 372 |
| 19 | 25 | BioTide.OnParticle | compute | compute | 29.9 s | 0.5% | 95.8% |  | 196 | 372 | 345 |
| 20 | 26 | BioTide.Step | compute | compute | 28.4 s | 0.5% | 96.2% |  | 177 | 367 | 342 |
| 21 | 24 | BioTide.OnUpdate | compute | compute | 28.3 s | 0.5% | 96.7% |  | 176 | 367 | 320 |
| 22 | 61 | PlanetBodiesDraw.OnRenderPixel | accumulator | graphics | 20.2 s | 0.3% | 97.0% | 4.8 ms / 20.1 s | 1 / 217 | - / 376 | - / 369 |
| 23 | 83 | Sky.OnRenderPixel | accumulator | graphics | 19.2 s | 0.3% | 97.4% | 5.5 ms / 19.2 s | 1 / 158 | - / 357 | - / 356 |
| 24 | 42 | IslandShip.OnRenderPixel | accumulator | graphics | 17.4 s | 0.3% | 97.7% | 3.8 ms / 17.4 s | 1 / 231 | - / 497 | - / 331 |
| 25 | 50 | NuclearWarhead.Screen | screen | graphics | 10.7 s | 0.2% | 97.8% | 3.7 ms / 10.7 s | 1 / 117 | - / 465 | - / 356 |
| 26 | 48 | NuclearWarhead.OnRenderPixel | accumulator | graphics | 10.0 s | 0.2% | 98.0% | 5.2 ms / 9.99 s | 1 / 174 | - / 471 | - / 343 |
| 27 | 124 | PlanetGlobeTerrain.Draw3 | mesh-depth | graphics | 9.73 s | 0.2% | 98.2% | 2.12 s / 7.53 s | 125 / 400 | 457 / 456 | 1041 / 1250 |
| 28 | 129 | PlanetTerrainPatch.Draw4 | mesh-depth | graphics | 9.29 s | 0.2% | 98.3% | 5.87 s / 3.37 s | 167 / 408 | 458 / 456 | 1224 / 590 |
| 29 | 128 | PlanetTerrainPatch.Draw4 | mesh-shadow | graphics | 8.99 s | 0.1% | 98.5% | 5.89 s / 3.05 s | 167 / 397 | 458 / 456 | 455 / 543 |
| 30 | 139 | RemoteVegetation.Draw6 | mesh-depth | graphics | 8.57 s | 0.1% | 98.6% | 357.3 ms / 8.18 s | 74 / 182 | 401 / 400 | 340 / 354 |

Full table: `node tests/pipelinebench/report.mjs <dump> <results>`.

## A/B (cold, one create each)

| pipeline | raw | variant | variant time | notes |
|---|---:|---|---:|---|
| Ocean.Draw1 mesh-shadow | 18.6 s (back to back; 21.6 / 63.4 s earlier) | frag spirv-opt -O (402 → 25 KB) | 10.0 s | frag stage 9.9 s → 0.07 s; the rest is the vertex stage |
| | | frag -O + vert -O (186 → 946 KB) | 7.3 s | vertex 8.6 → 7.2 s |
| | | frag inline-only (`--merge-return --inline-entry-points-exhaustive --eliminate-dead-functions`, 19.6 MB) | 256.6 s | 14x slower |
| Grass.Draw0 mesh-shadow | 53.3 s | frag -O (244 → 5 KB) | 0.21 s | |
| Grass.Draw0 mesh-forward | 57.0 s | vert+frag -O (frag 249 → 802 KB) | 11.7 s | |
| PlanetTerrainPatch.Draw4 mesh-forward | 202.8 s | vert+frag -O (frag 409 KB → 1.4 MB) | 31.4 s | |
| NuclearWarhead.OnFixedUpdate | 47.6 s | -O (199 KB → 1.6 MB) | 17.6 s | |
| | | `[[dont_unroll]]` on every loop (LoopControl 2 on all 15 OpLoopMerge) | 43.6 s | no clear effect |
| IslandShip.OnFixedUpdate | 571.7 s (at ~99 % CPU load) | -O (5.4 MB; needs a raised id bound) | 132.8 s | |
| | | DontInline on every function | 384.9 s | peak memory unchanged (7.7 GB) |
| | | `[[dont_unroll]]` on every loop | 361.0 s | peak memory unchanged (7.7 GB) |
| | | inline-only (13.4 MB) | 108.3 s | peak 2.7 GB; faster than -O here, 14x slower on Ocean shadow |
| Ocean.Draw1 mesh-forward | 1726 / 1847 s | vert+frag -O (frag 408 KB → 7.7 MB; spirv-opt needs `--max-id-bound`, 425 s CPU) | 289.3 s | peak memory 20.4 → 4.8 GB |
| | | DontInline on every function | 1283 s | peak memory unchanged (20.4 GB) |

`glslang -O` / `spirv-opt -O` with the default id bound fail on Ocean.Draw1 DrawPixel1 and IslandShip.OnFixedUpdate
("ID overflow"): the output is the unoptimised module, byte for byte.

Shared vertex stage (`--nonce-scope module`, Ocean.Draw1 forward → shadow → depth in one process): the shadow pipeline
compiled the identical vertex module again (10.3 s; forward's was 9.6 s), the depth pipeline's vertex stage took
0.00 ms. The driver reuses a vertex compile in-process only when the fragment stage consumes the same interface
(forward and depth fragments read the same varyings, the shadow fragment fewer). No feedback ever reported a cache
hit flag. The baseline (unique nonce per pipeline) therefore overstates a real launch by about the depth pipelines'
vertex time (~25 s in total).

Unexplained: one replay of Grass.Draw0 forward/shadow/depth with `--nonce-scope module` returned VK_ERROR_UNKNOWN
(-13) for all three after the full compile time (59 / 50 / 65 s); the same pipelines succeed in the baseline run.
Not re-run.

Not measured (stopped at the lead's request): `--jobs` parallel scaling, back-to-back raw controls for
IslandShip.OnFixedUpdate / NuclearWarhead.OnFixedUpdate (their raw numbers are from the contended baseline run).
