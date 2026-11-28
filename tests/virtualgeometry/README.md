# Virtual geometry acceptance

The CPU cooker tests and native renderer tests are separate. Preparing assets or
compiling the harness does **not** establish that GPU traversal works.

```powershell
node tests/virtualgeometry/builder.mjs
node tests/virtualgeometry/planet-bounds.mjs
node tests/virtualgeometry/run.mjs --prepare-only
node tests/virtualgeometry/run.mjs --build-only --build build

# Requires a completed native/G# build and an exclusively available GPU.
node tests/virtualgeometry/run.mjs --build build
node tests/virtualgeometry/run.mjs --case exact,source-index
```

`run.mjs` links existing native object files; it never rebuilds the engine. It
runs a hidden headless Vulkan process with validation enabled. Project generation
uses the real SGVG cooker. Outputs, screenshots, telemetry, source/build hashes,
and per-case logs go under `tests/out/virtualgeometry/gpu`. A completed
`results.json` with `passed: true` is required for a GPU acceptance claim. Shader
frontend unavailability, frontend compilation failure, and native failures are
reported separately; none counts as a skipped success.

| Case | Required evidence |
| --- | --- |
| `exact` | Original GLB versus SGVG: same entity IDs, HDR, depth and shadow map; error zero selects all 131,072 source triangles. |
| `lod` | Observed GPU/frame cameras at 60 m and 300 m, fresh feedback, and more than 2× fewer selected triangles at the far camera. |
| `budget` | Two dense assets exceed the 16 MiB physical pool by more than 3×. Repeated camera switches must cause real GPU requests, uploads, eviction and slot reuse after the recorded completion fence; interior coverage remains complete. |
| `overflow` | Two visible dense meshes and a 1,024-entry traversal queue must actually overflow, emit pinned fallback instances, and preserve complete interior coverage. |
| `source-index` | An index-driven G# mesh reconstructs 8,192 exact source triangles, supplies analytic bounds, and colors them by decoded UV. The original source render and virtual render must agree. |
| `alpha` | Exact source parity plus live cutout changes must alter both color/depth coverage and shadow coverage; restoring the property restores the original image. |
| `occlusion` | A real opaque blocker establishes HiZ rejection. Removing it must recover the original image on the first revealed frame, with nonzero GPU second-pass recovery counters. |
| `lifecycle` | Resize, reset, secondary view, real vertex/bounds source hot reload and restoration; truncated SGVG replacement must preserve old geometry; six valid path replacements must remain complete and reclaim old roots/pages; atomic changed-content replacement at the same path must visibly change geometry and restore exactly. |
| `reload-regressions` | A genuinely full 16 MiB pool forces ordinary-to-virtual replacement to retain its old render geometry. Every one of 24 transition frames must remain covered, then the mesh must switch to published virtual pages. |

Exact comparisons permit only raster arithmetic tolerance: absolute depth/shadow
error ≤ `1e-6`, HDR RGB error ≤ `0.004` in the half-float render target, and **zero**
entity-ID mismatches. The finest triangle count must equal the source count; no
LOD geometric tolerance applies there. Constrained/transient LOD tests permit
silhouette movement but require zero missing pixels in the source object's
interior eroded by eight pixels. These coverage checks run during streaming and
replacement, not only after settling. All cases require zero Vulkan validation
errors and streamer I/O errors, resident pages within the physical budget, and
`last_reused_serial <= completed_serial`.

The source comparison sets `SGPU_VG_DISABLE=1` in both the Windows and CRT environments only while loading the reference
game. It retains the original GLB, scene, G# hooks, materials and render targets.
The reference must have zero virtual roots; shader-hook failures abort instead of
silently comparing fallback shaders. Initial module reset runs before test camera
writes, because that reset initializes the gameplay camera buffer.
It does not compare against another CPU implementation of the hierarchy chooser.
Fixture source edits and descriptor changes are restored before the case exits.
The harness hashes immutable inputs before and after each process.

## Recorded acceptance

On 2026-11-04, all nine cases passed in one frozen native/compiler run, with zero
Vulkan validation errors and zero component compilation errors. The complete
machine-readable report is `tests/out/virtualgeometry/gpu/results.json`;
each case records executable/compiler/input hashes, logs, telemetry and images.
The final run used the private build at
`tests/out/virtualgeometry/runtime-build` and compiler at
`tests/out/virtualgeometry/gsharp/gsc.exe`. This qualifies the isolated
fixtures; the full island has a separate acceptance run.

The CPU-only transactional residency regression is also available separately:

```powershell
node tests/virtualgeometry/residency-cpu.mjs
node tests/virtualgeometry/diagnostics-cpu.mjs
```

The diagnostic regression calls the production snapshot getter with no Vulkan
context. It verifies pending feedback, newest-completed ordering across ring-slot
reordering and epoch rollover, named GPU/residency counters, cached memory totals,
and append-only output ABI boundaries. Same-count component hot reload must reject
old in-flight variant masks until post-reload feedback arrives, including across
epoch rollover. These 16 CPU checks do not qualify debug rendering.

`sg_game_get_virtual_geometry_stats` never waits for GPU work or queries the
driver. `gpu_valid` distinguishes an unfinished first feedback packet from a
completed empty cut; `gpu_epoch` and `feedback_age` identify snapshot freshness.
GPU triangle/draw counters describe the completed primary camera. Candidate
clusters may exceed the emitted fallback cut after overflow. Residency counters
include requests from secondary and shadow views. `SGPU_VG_STATS` only enables
JSON logging; leaving it unset does not disable the asynchronous HUD snapshot.
Memory fields report current owned buffer sizes and cached history-image
allocation sizes, excluding driver overhead, CPU copies and deferred destruction.

Debug rendering has a separate harness, using the existing cooked fixtures:

```powershell
node tests/virtualgeometry/debug.mjs --prepare-only
node tests/virtualgeometry/debug.mjs --build-only --build build
# Requires a free GPU lane and the matching native/compiler build.
node tests/virtualgeometry/debug.mjs --build build
```

It tests native geometry and custom G# cutout geometry. Cluster/LOD/residency modes
must visibly change color while preserving both picking words, depth and shadows;
repeatedly disabling debug must restore the shaded reference. Live alpha changes
must preserve holes in both modes, and standalone HUD text must remain visible.
`SGPU_VG_STATS` is deliberately unset: counters must still arrive without log spam.
Preparation/build success alone is not renderer evidence; only the resulting
`tests/out/virtualgeometry/debug/results.json` can record a GPU pass.

On 2026-11-04, both debug cases passed against the combined private runtime build,
with zero Vulkan validation or component errors. Repeated OFF transitions restored
HDR, picking, depth and shadows exactly. The custom cutout changed 5,736 coverage
pixels and 13,614 shadow texels; all those holes survived debug rendering. The
diagnostic CPU regression also passed again against that build. This does not
replace the interactive player's separate F7/F8 and full-island checks.

`import_oracle.c` provides a CPU-only native importer oracle for diagnostics. Its
SGVI dump lets a failing GPU comparison distinguish source attribute differences
from renderer errors; it never creates a Vulkan context.

The dense pair currently has 348 and 347 pages, eight hierarchy levels each, and
six pinned roots total. Their complete original open boundaries survive in the
terminal forest, which prevents fallback geometry shrinking into partial wedges.
The procedural fixture deliberately has 25 pinned pages
and no simplification: its original index-driven geometry must remain intact.
