# GPU virtual geometry selection contract

The immutable package ABI is `src/scene/scene_vg_format.h`; runtime BDA structures and dispatch stages are in
`src/scene/scene_vg_gpu.h`. The native streamer publishes only complete groups, after all their coarser dependencies
are resident. Terminal groups remain pinned. GPU code chooses geometry; CPU readback is limited to residency
requests, slot use epochs, and diagnostic counters.

An asset retains one open source generation until all I/O references and submitted GPU references retire.
Page requests never reopen the authored pathname. On Windows, the reader opens a temporary hard-link alias
and immediately unlinks that alias, so `MoveFileEx` can replace the authored pathname while old requests still
read the old file. It tries the user's temporary directory, then a sibling on the source volume. Filesystems
without usable hard links use a private temporary disk copy, limited to 512 MiB per generation and unlinked
after opening. If neither snapshot is available, the reader retains a direct handle and logs that replacement
requires unloading the asset. POSIX retains the original open inode. Packages must be published by atomic
replacement; in-place mutation is unsupported. No complete asset is copied into RAM by this mechanism.

Selection traverses the four-way BVH of each LOD level with two breadth-first queues. Dispatch boundaries publish
the next queue; there are no global spinlocks. A cluster is selected when its owner's common replacement error
exceeds the target and its refined group is either acceptable or unavailable. Every member of a replacement group
uses the same error decision. A missing finer group requests its dependency closure while retaining its resident
ancestor. `error_pixels <= 0` explicitly forces the finest resident cut, including groups with zero numerical error.

The camera sequence is:

1. Reset per-view counters, seed each mesh/instance hierarchy, traverse against the previous view's depth pyramid.
   Keep rejected nodes/clusters for correction. The request dedup bitset and feedback counters reset once per outer
   frame, not per view.
2. Clear draw counts, count the provisional candidate cut, commit its capacity decision, then emit either that cut
   or a complete pinned fallback. Rasterize only coverage/depth into scratch D32; exclude translucent lists.
3. Build the current reverse-Z pyramid with **minimum** reductions. Sky depth zero prevents an occlusion decision.
   Odd mip dimensions use overlapping proportional source ranges so no input texel disappears.
4. Revisit previous-depth rejects against current depth, append revealed candidates, then clear/count/commit again.
   Draw the complete coherent final cut once into final depth/colour/IDs. Shadow selection skips HiZ.

The scheduler must include a final traversal sentinel at `level == max_depth`; residual queued work raises depth
overflow instead of silently disappearing. Every count pass is preceded by `SG_VG_SELECT_CLEAR_COUNTS`, including
the corrective pass. Capacity telemetry is written after the final count/commit decision.

`SG_VG_SELECT_DISPATCH` builds indirect workgroup counts from GPU counters immediately before POST_SEED,
COUNT, EMIT, and FALLBACK. Its `level` push field identifies the target stage. Candidate work is bounded by
the actual candidate count; fallback dispatch is empty unless overflow requires it. POST_SEED always dispatches
at least one group because its first invocation initializes traversal and the provisional candidate count even
when there are no rejects. Native inserts the same compute-to-indirect barrier used for BVH traversal; no CPU
readback participates in dispatch sizing.

Any queue, reject, candidate, draw, or traversal-depth overflow switches the entire view to its pinned forest,
ignoring HiZ. This is essential when overflow occurs after scratch depth: coarser geometry can expose something
that provisional fine geometry occluded. Per-instance fallback combined with fine occluders would leave hidden
holes. Compact pinned indices are grouped by material, so native allocation can guarantee the fallback command
budget independently of cluster count. No partial fine candidate list survives the fallback decision.

Normal and fallback commands use one geometry/index pool. Fine draw auxiliary data gives the page-local original
vertex-ID block; compact fallback uses a global parallel source-ID map. G# `Vertex.Index` therefore remains stable.
Conventional skeleton skin weights are not paged and must be rejected for virtual packages until remapped.

`root.stats` optionally points to 16 uint32 words. Native clears them once per frame and supplies the address only
for the primary final camera pass: triangles, candidates, fallback instances, overflow bitmask, draws, provisional
candidates, newly revealed candidates, and previous-depth rejects (remaining words reserved). Values are observed
only after the submitting GPU timeline completes; they are not used to choose geometry on the CPU.

CPU checks:

```text
node tests/virtualgeometry/gsharp-bounds.mjs [private-gsc.dll]
node tests/virtualgeometry/bounds-parser.mjs
node tests/virtualgeometry/hiz-conservative.mjs
node tests/virtualgeometry/residency-cpu.mjs [--build private-native-build]
node src/scene/gen_shaders.mjs
```

These check the API/parser/codegen contract, conservative odd-sized pyramid coverage, failed pre-pool attachment
and budget reservation behavior, atomic same-path replacement with old-generation page reads, and shader
compilation. The residency test links an existing private native
build but exercises only loader/configuration paths; it creates no Vulkan device or GPU resources.
They do not establish GPU correctness or performance; native integration tests must exercise full-resident leaf
equivalence, streaming/residency closure, rapid camera reveals, and every forced-overflow fallback.
