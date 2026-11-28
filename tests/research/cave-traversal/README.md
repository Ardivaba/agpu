# Unfinished cave rendering experiments — 2026-11-01 checkpoint

Research only. None of these variants is promoted to the island. The directional variant is rejected.
The normal variants still need a minimum-scale guard, another GPU check and uncontended timing.
This checkpoint contains source only: no compiled files, generated models, textures or proprietary assets.

## Resume

Run `node tests/research/cave-traversal/resume.mjs` from the repository root. It creates an ignored
`tests/out/cave-traversal-resume/` workspace, fills each variant with the current island's other source files,
then overlays the archived `CaveShelter.gs`/`Terrain.gs` pair. Review those other sources against the intended
baseline before measuring. The original experiment and its raw logs remain locally under
`tests/out/cave-traversal/`; renderer timing evidence is under `tests/lighting/out/`.

Do not execute generators directly in this tracked checkpoint: their generated fixtures belong in the ignored
workspace. `prepare.mjs` regenerates traversal variants from the current production source and overwrites its
local baseline/variants. Preserve the archived pairs when reproducing the recorded experiment.
All GPU runs require coordination with the root/native-test runner and must preserve interactive previews.
`--allow-correctness-overlap` is only for explicitly coordinated accuracy tests, never timing.

## Variants and evidence

* `baseline`: prepared analytic production traversal, profile cache disabled in the scene.
* `step`: changes the interior distance multiplier from 0.5 to 0.9 only for a single analytic cave below the
  heightfield. Positive dimensions and canonical approach start >= -10.5 are required; other cases retain the
  original path. `bound.mjs` conservatively encloses the arch gradient at 0.681361, back at 1.073273,
  floor at 0.808400, and entrance at 0.8. Thus 0.9 is below the supported reciprocal bound, 0.931729.
  The interval derivation received an independent review. Authored profile changes require a new proof.
* `ray`: prepares canonical ray origin/direction once. Geometry is unchanged apart from rounding.
* `combined`: the preceding two changes together.
* `directional`: **rejected**. Removing the fixed minimum step throughout cavity air causes iteration-limit
  misses on tangent walls: 1,002 misses versus the baseline's 4. Do not ship this variant.
* `normal-baseline`: analytic side/back/floor/entrance gradients, independently atop the original traversal.
  Finite differences remain near CSG joins, the terrain intersection, conservative bounds, width/rise changes,
  shoulder and floor-fade transitions, and for cached or multiple caves.
* `normal-combined`: the same normal experiment atop combined traversal; no independent performance proof yet.

`verify.mjs` uses real baked terrain, 8,192 rays and an independent uniform 1 mm reference march with twelve
crossing refinements. Entry, interior, floor, roof, mouth and tangent-wall cases completed with zero Vulkan errors.
The step/ray/combined variants had no changed hit/miss classifications. Each retained four baseline tangent misses
and three baseline first-hit errors, as large as 1.2124 m along nearly tangent floor rays. These are unresolved
accuracy defects in the inherited minimum-step behavior; the candidates do not improve those errors.
Absent/multiple/cache-enabled fallbacks matched the original exactly over 256 rays per case.

Far-origin coordinate comparisons covered 1,048,576 points each for default and rotated/scaled caves.
Maximum relevant cavity-air/surface distance deltas were 31 and 32 micrometres, with no sign changes beyond
200 micrometres. Positive distances across the conservative outer-box boundary are deliberately discontinuous;
their magnitude was excluded from that air/surface bound, while sign changes were still checked.
The rotated/scaled 256-ray case had no changed hit classification and maximum depth delta 330 micrometres.

Provisional entry-view timing was contaminated by managed-engine activity and cannot select a winner:
named Terrain times were baseline 4.126 ms, step 4.286 ms, ray 4.017 ms and combined 3.895 ms.
Whole-frame medians were 8.420, 8.628, 8.575 and 11.819 ms; the last run had unrelated pass inflation.
Repeat an isolated matched comparison before promotion. Earlier authored analytic rendering measured
8.177 ms median / 9.341 ms p95 at 1280x768 on RTX A4500, so stable 120 FPS remains unmet.

## Normal experiment status

`normal-audit.mjs` compared 400,000 CPU side/floor/back/join points: 269,445 used the analytic path,
130,555 used fallback; maximum angle delta was 0.015174 degrees and p99 0.008656 degrees.
`verify-normal.mjs` then passed five native cases, 524,288 comparisons each, with zero Vulkan errors:

| Case | Analytic / fallback samples | Maximum angular delta |
|---|---:|---:|
| Default | 266,270 / 258,018 | 0.012294 degrees |
| Rotated and nonuniformly scaled | 165,745 / 358,543 | 0.032321 degrees |
| Multiple caves | 0 / 524,288 | 0.000002 degrees |
| Profile cache enabled | 0 / 524,288 | 0.000002 degrees |
| Absent cave | 0 / 524,288 | 0.000002 degrees |

These were accuracy tests with concurrent activity, not performance measurements.
**Remaining correctness fix:** independent CPU review found compressed caves diverge from the fixed world-space
finite stencil: uniform scale 0.1 reaches 1.316 degrees, 0.2 reaches 0.334 degrees, while 0.5 stays below
0.0536 degrees. Add a `trace.Extent.y >= 0.5` fast-path guard (or a stricter threshold), keeping finite differences
below it; this guard is NOT in the archived candidate. Add tiny-scale and threshold-scale GPU cases and rerun.
Then measure normal-only independently, review matched images, and only retain a demonstrated benefit.

## Other pending work

`diagnostics.mjs --base=baseline|step|ray|combined` prepares constant-colour, carved-normal-only and simplified-normal
diagnostics to separate traversal from material/normal cost. These are never production variants.

A floor-only fix remains separate. Prefer verifying a real analytic floor sign-crossing in its thin canonical Y
range and checking that endpoint, instead of an unconditional positive SDF threshold or global minimum-step removal.
The existing `<=0` crossing criterion protects paintings from terrain prematurely drawn in front of them.

Root is implementing `Render.OpaqueDistance`. When combining its cap with any traversal variant, evaluate the
last capped endpoint: after `tPrev=t`, break if already at `tmax`, otherwise advance with `min(t+step,tmax)`.
The archived traversal variants do not yet include that endpoint correction or opaque-depth cap.
