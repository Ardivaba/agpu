# Island lighting review

`node tests/lighting/run.mjs review --prepare-only` snapshots sources and
rewrites prepared asset references without starting the GPU. The default is also
prepare-only. It creates three matched variants in ignored `out/`:

- `current`: current island with native bloom enabled.
- `bloom-off`: identical current GSharp and scene, with only bloom disabled.
- `baseline`: exact project, scene, GSharp and presentation sources from commit
  `af5927a82`, before the new lighting work. Its bioluminescent tide remains enabled.

All variants use the same `build/sgpu-player.exe` and `sgpu.dll`; this measures
the new lighting and bloom without changing engines between runs. Set
`SGPU_TEST_PLAYER` or `--baseline=<commit>` to override them.

After coordinating the GPU lane:

```powershell
node tests/lighting/run.mjs review --bench
node tests/lighting/run.mjs review --captures
```

The benchmark runs two independent ABBA comparisons at 1920×1080: bloom alone and
all new lighting against the committed baseline. Each run has 240 warm-up frames
and 480 measured frames. Results include individual median/p95/p99 values, paired
deltas, source/native hashes, asset metadata, camera state and Vulkan validation.
It defaults to a close night view of the pier lantern. Use `--view=arrival`,
`--view=pier`, `--view=grove` or `--view=wake` for other views; `--pair=bloom` or
`--pair=all` selects one comparison. These are per-view measurements, not a general
frame-budget guarantee.

Capture mode saves matched day arrival, night arrival, night pier, moving-water
wake, day grove and close night lantern views. The lantern camera is changed only
in copied fixtures: feet at `(86.4, 1.8, 49.4)`, looking toward `(84.15, 51.05)` at
pitch `-0.25`. `--view=lamp` selects just that view. `--width=1280 --height=768` matches
the preview; the default is 1920×1080. `--720p` selects 1280×720. Startup, movement
and late windows retain spatial-cache rebuilds, with GPU and wall overruns of the
8.33 ms budget counted. Named-pass profiling is disabled during benchmarks.

Correctness runs use Vulkan validation by default. After those pass, explicitly
use `--no-validation` for final frame-budget runs matching the normal preview.
This setting is recorded. Fixed `dt=1/60` performs one simulation tick per render,
so tick work is more frequent than typical 120 Hz rendering with 60 Hz simulation.

No screenshots are downloaded during benchmarks. A concurrent native player,
native test executable or managed test host stops execution before launching
another; no process is terminated. Managed engine tests can render content even
when a brief utilization sample looks idle. Only explicitly use
`--shared-gpu` when contended, provisional timings are acceptable. Production island
files, the working tree baseline and deployed player binaries are never rewritten.
If the guard interrupts captures, `--captures --resume=<manifest.json>` continues
the remaining views from the original immutable fixtures; repeat the original
`--pair` and resolution options. It never silently snapshots newer source edits.

## Strict 120 FPS acceptance

Prepare a fresh snapshot with the final player/DLL and sources, then use its printed
manifest path. The two target sizes are tested independently:

```powershell
$env:SGPU_GPU_DRIVER = "565.90"
node tests/lighting/run.mjs final --prepare-only
node tests/lighting/run.mjs --accept --manifest=<manifest.json> --view=arrival --width=1280 --height=768 --no-validation
node tests/lighting/run.mjs --accept --manifest=<manifest.json> --view=arrival --width=1920 --height=1080 --no-validation
```

Omit `--view` to test day arrival, the night wading route, cave entry and cave interior;
`--view=grove` also exercises a foliage-heavy view. Each case renders 720 frames,
discarding the first 240 from the budget check. Exit 0 requires **every** remaining
GPU sample and wall frame to be at most 8.333 ms; exit 2 means a budget failure.
Median/p95/p99, maximum time and over-budget counts are retained even on failure.
GPU samples are the latest completed timestamps, so this is a strict check of the
observed finite run, not a guarantee for untested viewpoints, hardware or activity.

The harness verifies the requested pose and day/night state, the complete enabled
component/prop counts and authored parameters, active tide particles, terrain and
ambient bakes, full render resolution, shadows and bloom. Missing rendering systems
cannot pass as a cheap empty scene. It rejects modified source/config/scene files,
assets, compiler or native binaries. Existing strict results are reused only when
their identity and raw evidence hashes match. Keep separate manifests for native
build comparisons; prior raw results are never overwritten by a new identity.

SPIR-V uses the ignored `out/shared-spv/` cache. Native cache keys include source,
shader stage, compiler arguments and cache version, so fixtures can reuse identical
programs without confusing different code. Acceptance disables named-pass profiling
and rejects concurrent native players; it never stops a preview.
