# Island work checkpoint — 2026-11-01

Saved at the user's request before PC shutdown. Experiments here are unfinished;
they are not enabled in the island. Apply and validate selected changes rather
than replacing production files with every candidate.

## Last completed work

Commit `06ee8b65f` was pushed to `origin/master`. It adds optional
`Render.OpaqueDistance`, preserves opaque HDR/depth/picking through traced
accumulation, fixes CPU-only cold GSharp precompilation with explicit tools, and
strengthens benchmark contention guards.

Validation passed: native build, 15 GSharp compiler tests, nine CPU precompile
checks, full native component suite, and the focused opaque-distance regression
(cutouts, continuation rays, orthographic/odd-size views, translated/rotated scene).
Native correctness runs reported zero Vulkan validation errors.

The broad managed build cannot find a compatible artifact manifest in its last
128 commits. Broad managed tests found existing SB2000 warnings and a stale
`/mnt/c/.../game/templates/sgpu_game/Code` path; the remaining Engine content-build
shard was stopped after 15 minutes. Format verification reports existing errors
outside the changed API/compiler test files. Do not describe these checks as green.

## Performance work to resume

Stable 120 FPS is not achieved. The clean baseline cave-entry view (authored view
7), at 1280x768, measured approximately 8.61 ms median and 9.20 ms p95 GPU time.
At 1920x1080, the earlier cave-entry profile was about 14.08 ms median, with
terrain tracing around 8.34 ms. Cave interior is separately authored view 8.

- `render/` saves the unmeasured opaque-distance island integration and drivers.
  Its terrain marcher must evaluate the clamped final endpoint; simply breaking
  when a step exceeds opaque depth can miss a terrain crossing in front of a mesh.
- `ocean/` saves exact shader-skip candidates and review notes. No candidate was
  promoted to production during this turn.
- `../../tests/research/cave-traversal/` saves cave traversal, normal experiments,
  and their accuracy oracles. The analytic normal candidate needs a small-cave
  scale guard before promotion. The directional traversal prototype failed and
  must not be enabled.

The first four traversal timing runs were contaminated by managed content-worker
GPU activity. Unrelated pass costs inflated substantially; those whole-frame
results must not select a winner. Run fresh isolated comparisons, then strict
profiler-off acceptance and visual checks. Keep all existing visual effects and
resolution. The authored canonical cave profile cache remains disabled because
it was slower than the analytic path.

A user preview was reopened during the final accuracy tests. Leave it alone;
coordinate an idle GPU before performance tests. The new native build is currently
in ignored `tests/out/opaque-depth-build`, while the deployed preview still
uses the earlier binary. Build/deploy the selected source after the preview is
closed. GSharp's compiler was rebuilt with the new API.

## Latest requested feature — not implemented yet

The user then requested holding F to launch differently shaped rigidbodies with
buoyancy, and pressing 4 to freeze the ocean into ice with a spectacular spreading
effect. Bodies caught at the waterline should become trapped when conditions are
appropriate; newly thrown bodies should collide with the ice and slide. Inspect
existing input bindings before assigning 4, and use native GPU physics for real
body interactions. No source changes for this feature were started before the
shutdown checkpoint request. The 120 FPS requirement remains applicable.

Generated assets, private packs, binaries, caches, and large raw test outputs are
intentionally left out of this source checkpoint.
