# GSharp Optimization Layer — Plan, Analysis, and Research

Prepared **2 November 2026**. This is an archived research snapshot. The experimental optimization layer introduced in `7d66f92ac` was subsequently removed at the user's request because a substantial cold-start benefit had not been demonstrated. See [archived results and removal status](implementation-status.md). Gameplay changes are retained; these proposals are not active runtime features.

**Objective:** substantially reduce G# iteration and startup time while preserving rendering and simulation behavior, maintaining GPU performance, and avoiding new CPU gameplay bottlenecks.

Repository: `C:/Users/Shadow/Desktop/workspace/sbox-public`
Branch: `feature/island-spaceflight`
Audited HEAD: `8ee5efda796f181961c96d1385b6c7c34b1ade0d`, plus the existing uncommitted navigation HUD changes.

This document is a restart-safe implementation handoff. During the initial research, the live project, compilers, caches and running game were left untouched. The previously launched standalone completed pipeline preparation during that research; its visible, responding window was verified. Subsequent implementation is tracked in the status document above.

## Reading guide and supporting evidence

Read sections 1–3 for the recommendation, measured problem, and correctness contract. Sections 4–10 describe architecture and implementation. Sections 11–15 define experiments, milestones, priorities, and restart actions.

Supporting documents and machine-readable evidence are in [GSharp Optimization Research](research/):

- [Runtime, code generation, and cache audit](research/runtime-cache-audit.md).
- [G# frontend and heavy-shader audit](research/gsharp-codegen-audit.md).
- [Correctness and prior-art research](research/correctness-and-prior-art.md).
- [Observed pipeline timings](research/observed-pipeline-timings.json).
- [Repository state and source/binary fingerprints](research/provenance.json).

Code anchors refer to this audited checkout. Verify them against later revisions rather than treating line numbers as permanent.

## 1. Recommendation

Build an output-preserving optimization stage around G#'s knowledge of components, ownership, update order, and shader entry points. Introduce it incrementally into the existing compiler/runtime. Do not start by replacing the GPU driver compiler or rewriting every backend.

The first deliverable should make an unrelated HUD addition leave terrain/ocean shader artifacts unchanged. The second should reduce cold preparation time for one expensive ocean or terrain pipeline without changing its behavior or worsening its GPU time. Generalize only after that result is measured.

| Track | Problem | Proposed response | Evidence level |
| --- | --- | --- | --- |
| Stable artifacts | Unrelated edits rebuild existing pipelines | Stable IDs, dependency-scoped generation, complete cache keys | Cause directly observed |
| Cheaper new shaders | A few pipelines take several minutes | Guarded specialization, finer reachability, bounded expansion | Plausible; gains unmeasured |
| Better launch scheduling | Valid compilation work blocks startup | Early validation, bounded jobs, accurate progress, coherent publication | Established approach; local benefit unmeasured |
| G#-specific optimization | A generic shader compiler cannot infer game lifetimes | Effect/uniformity analysis and exact GPU-side reuse | Research direction with explicit correctness obligations |

The distinctive opportunity is the integration with a GPU-native game model. Dead-code elimination, constant propagation, caching, and specialization are established techniques. The possible research contribution is using G# semantics to authorize transformations that a generic shader compiler cannot safely infer. No novelty claim is made without a deeper literature review.

The requirement is **no reduction in graphical quality**. Lower ray counts, reduced terrain detail, smaller textures, cheaper lighting, altered noise, and reduced precision are outside this optimization task. A faster launch with missing effects is not success.

There are two objectives, not one: reduce **unnecessary recompilation** and reduce **the cost of genuinely new programs**. Cache work alone cannot fix a first-ever cold compile; code simplification alone cannot fix unnecessary invalidation.

## 2. What the evidence establishes

### 2.1 Distinguish the stages

The audited native G# path is:

```text
G# source and component definitions
    -> Roslyn semantic analysis and G# translation
    -> generated GLSL plus native component/runtime glue
    -> glslang -> SPIR-V
    -> Vulkan pipeline preparation
    -> device-driver optimization/linking/machine code
    -> executable GPU pipelines
```

This is not a GLSL-to-HLSL round trip. Native `compile.c` supports a separate HLSL/DXC route, but HLSL is not an intermediate in this G# path. See `src/components/comp_gsharp.c` and `src/core/compile.c`.

G# translation artifacts, source-to-SPIR-V artifacts, and the device pipeline cache are separate. A hit in one does not imply a hit in another. Shipping SPIR-V can remove source compilation while still requiring GPU-specific pipeline work. [Khronos pipeline-cache guide](https://docs.vulkan.org/guide/latest/pipeline_cache.html)

### 2.2 Measured current launch

The HUD launch began at **16:55:16 UTC**; the last pipeline-completion log was approximately **17:18:06 UTC**. The visible window was subsequently verified as `Tidewatch Landing — A&GPU`, PID 5484. These are historical facts, not instructions to reuse a PID after restart.

The runtime reported **NVIDIA RTX A4500, Vulkan 1.3.289**. Windows inventory reported NVIDIA driver **32.0.15.6590**. The launch emitted **92 completed pipeline records**, summing to **1,324.504 seconds**.

**Measurement note:** current pipeline timers wrap engine preparation routines, including some layout/module setup and cache checkpoint work. They localize the delay after G# and GLSL translation, but do not isolate an internal driver optimizer pass. Sum of operation durations also ceases to represent wall time when jobs overlap.

| Pipeline | Mode | Observed routine duration |
| --- | --- | ---: |
| Ocean.Draw1 | mesh-forward | 349.942 s |
| Terrain.OnRenderPixel | accumulator | 305.352 s |
| PlanetTerrain.OnRenderPixel | accumulator | 156.943 s |
| PlanetTerrainPatch.Draw3 | mesh-forward | 130.721 s |
| IslandShip.OnFixedUpdate | compute | 41.654 s |
| Grass.Draw0 | mesh-shadow | 39.690 s |
| Prop.Draw4 | mesh-forward | 34.921 s |
| Grass.Draw0 | mesh-forward | 34.640 s |
| Ocean.OnRenderPixel | accumulator | 31.687 s |
| IslandPlayer.OnFixedUpdate | compute | 21.597 s |

The top four account for about **71.2%** of the measured sum. This is a concentrated per-pipeline problem, not evidence of thousands of generated combinations. A graphics pipeline can include multiple stages; its duration does not identify whether vertex compilation, fragment compilation, or linking dominates.

These are single-machine observations, not statistically controlled benchmarks. Full records are in the timing JSON. The internal NVIDIA compiler bottleneck remains unknown.

### 2.3 Two confirmed cache problems

**Alphabetical type numbering.** Component types are sorted alphabetically. Their ordinal becomes generated component-table offsets, accessors, and message identifiers. Adding `SolarHud` shifted SolarSystem, Terrain, WalkableDeck, and Weather. Existing shaders reading them therefore received different executable constants.

**Unused constants change bytecode too.** Renaming the new component `WorldNavigationHud` restored the original 25 indices. However, the native prefix still emitted an unconditional global type constant for index 25. BioTide SPIR-V gained an unused 16-byte `OpConstant` and later result IDs shifted. The new constant had zero uses. Cold-like preparation times remained.

Appending the new type alphabetically was therefore insufficient. Stable identifiers and elimination of irrelevant declarations are separate requirements.

| Artifact | Earlier bytes | With HUD | Observation |
| --- | ---: | ---: | --- |
| BioTide.OnUpdate, appended type | 149,240 | 149,256 | 181 functions in both; added unsigned 25 constant unused |
| Grass.BuildBlades, initial insertion | 108,256 | 108,272 | 126 functions in both; referenced type/table indices changed |
| IslandPlayer.OnFixedUpdate, initial insertion | 193,852 | 193,868 | 197 functions in both; shared component indices changed |

The prior staged warm launch recorded player pipeline preparation around 6 ms; the new HUD launch recorded 21.6 s. That supports lost reuse, but old/new projects are not a controlled benchmark, and existing logs lack an authoritative driver cache-hit flag.

See the supporting runtime audit and [earlier component-ID investigation](research/component-id-cache-review.md). The renamed launch disproved the initial expectation that preserving used IDs alone would restore reuse; the plan explicitly incorporates that correction.

### 2.4 Candidate causes of expensive new shaders

The earlier source audit found Earth-only ocean entry points reaching generic rocky crater, non-Earth atmosphere, gas-giant, and star functions. Runtime guards can avoid executing these paths without making their impossibility easy for the backend to establish.

Historical generated-source reachability estimates included 218 functions / 97,598 source characters for Ocean.SeaPixel and 254 functions / 123,752 characters for Terrain.DrawGround. They describe an earlier source revision, not optimized machine-code size or time spent in a compiler pass.

Inlining, loop expansion, control-flow complexity, and register-allocation pressure are candidates. None has been isolated as the decisive cost. Compilation time is not proportional to visual sophistication, source-line count, or runtime arithmetic count.

An earlier warmup also reported success despite failing four vegetation shaders due to a generated macro collision. Its image and GPU timings are invalid evidence of full-scene correctness. Preserve its individual compile-duration observations only with that qualification. Successful process exit or `SGPU_RESULT.ok` alone is not sufficient validation.

## 3. Define output preservation precisely

A semantics-preserving source transformation does not automatically guarantee identical final pixel bits on every GPU and driver. Floating-point implementation freedoms, optimization choices, and nondeterministic programs matter.

| Contract | Meaning | Appropriate use |
| --- | --- | --- |
| Artifact stability | Identical executable shader and complete pipeline inputs for unchanged work | Cache/dependency fixes |
| Strict behavior preservation | Preserve arithmetic contract, sampling, memory effects, coverage, and scheduling for defined programs | Default optimization target |
| Approximate visual equivalence | Accept numerical/perceptual differences below a threshold | Outside the default scope; separate explicit decision |

The default rule is: **when the required equivalence cannot be established, decline the transformation and keep the original path.**

Strict behavior preservation is a design obligation, not a universal guarantee that arbitrary drivers will reproduce previous pixel bits after receiving different code. Different but valid optimization choices can change rounding. Raw image/state comparisons are necessary evidence, not a proof for every possible input.

### 3.1 Required invariants

- Preserve arithmetic width, conversions, order, rounding assumptions, and baseline contraction behavior. No silent fast math, reassociation, approximate reciprocal, or altered transcendental function.
- Account for NaNs, infinities, subnormals, and signed zero. Even familiar algebraic identities need qualified floating-point rules.
- Preserve texture/resource identity, sampler state, coordinates, filtering, gradients, and LOD selection.
- Preserve derivative-sensitive control flow, fragment/helper participation, and stage legality.
- Preserve subgroup membership, barriers, atomics, memory visibility, discard/demote behavior, and ordering.
- Preserve lifecycle, fixed/render cadence, camera/view identity, previous-frame state, and floating-origin epochs.
- Treat imported GLSL and unknown effects conservatively.
- Diagnose undefined or racy baseline behavior instead of using it as a correctness oracle.

`NoContraction` and SPIR-V float controls constrain specific behavior; they are not a universal bitwise-determinism switch. Adding stricter controls is itself a baseline change requiring separate validation. See [correctness and prior-art analysis](research/correctness-and-prior-art.md).

### 3.2 Simulation is part of graphical correctness

A tiny change in ship integration, buoyancy, orbital position, or origin rebasing can change future camera position and every visible pixel. Validate state trajectories and update order, not just one screenshot.

Existing component ownership restrictions remain part of the language contract. An optimizer must not obtain speed by silently allowing cross-component mutation. Any language change needs its own semantics and tests.

## 4. Proposed architecture

```mermaid
flowchart TD
    A[GSharp and project schema] --> B[Roslyn semantics]
    B --> C[Typed operation and effect summaries]
    C --> D[Guarded simplification and bounded specialization]
    D --> E[Per-entry-point dependency graph]
    E --> F[Stable GLSL and runtime glue]
    F --> G[glslang and pinned optional SPIR-V cleanup]
    G --> H[Validation and artifact cache]
    H --> I[Bounded pipeline scheduler and driver cache]
    I --> J[Vulkan pipelines]
    C --> K[Optimization explanations]
    D --> K
    I --> L[Timings and cache feedback]
```

Today G# lowers Roslyn operations directly to GLSL text, with call-graph and legality metadata. There is no general typed optimization IR already waiting to be enabled. Start with small passes that fit the existing machinery; introduce a dedicated intermediate representation where justified.

### 4.1 Analysis data

Each function/entry-point summary should record:

- Stable semantic identity, typed inputs/results, source mapping, and callees.
- Component/resource reads and writes, alias possibilities, ref/out effects, and external dependencies.
- Effect classes: pure arithmetic, immutable read, versioned mutable read, write, atomic, barrier, derivative, subgroup, or unknown.
- Dependencies by program/scene, component/body, fixed tick, render frame, view, draw, vertex, fragment, quad/subgroup.
- Numeric contract, stage restrictions, convergence requirements, and backend capabilities.
- Operation count, branches, proven loop bounds, call multiplicity, and potential expansion.

Dependencies form combinations such as body × view × tick; they are not adequately captured by one “uniform” boolean. A numerically constant result can still have observable effects.

### 4.2 Pass contracts and explanations

Every pass declares required facts, preserved effects, budget, version, failure behavior, and an explanation of decisions. Example proposed diagnostic:

```text
Entry: Ocean.SeaPixel
Decision: retain generic geography call
Reason: Kind is read from mutable component storage; no immutable dominating snapshot

Entry: a specialized helper clone
Decision: remove rocky branch
Reason: integer tag is literal zero in this clone; discarded path has no observable effect
Arithmetic retained: original Earth expressions and order
```

A scene assumption is not a proof. Facts from authoring data need a validated lifetime, or a runtime guard and correct generic fallback. Preserve source/debug mappings separately from executable identity where safe.

### 4.3 Proposed optimization manifest

This is a proposed format, not an implemented API:

```json
{
  "formatVersion": 1,
  "sourceRevision": "...",
  "schemaEpoch": "...",
  "compilerFingerprint": "...",
  "backendFingerprint": "...",
  "target": "vulkan1.3",
  "numericContract": "preserve-baseline",
  "passRecipe": ["..."],
  "entries": [{
    "name": "Ocean.SeaPixel",
    "dependencyDigest": "...",
    "abiDigest": "...",
    "specializationFacts": [],
    "spirvDigest": "...",
    "proofObligations": [],
    "declinedTransforms": []
  }]
}
```

## 5. Track A: stable identities and cache boundaries

### A1. Stable component identities

Use a project-owned append-only registry initialized from the current type ordering. New types receive unused slots; removals leave tombstones. Renames need an explicit identity decision. Separate storage IDs from execution Order.

The registry must travel with source and exported builds. Audit editor, native, web, messages, snapshots, RPCs, and network compatibility. A cache-local registry can give two machines conflicting IDs. Current 16-bit message packing and every count/capacity assumption require review; tombstones consume ID space.

Define deterministic branch-merge behavior and a schema epoch. Conflicting new assignments must be rejected or migrated explicitly. Do not add a per-pixel hash lookup merely to avoid stable storage identifiers.

### A2. Stop emitting unrelated declarations

Evaluate type-ID preprocessor defines instead of unconditional global GLSL constants. Then emit component prefixes per entry point from actual transitive dependencies.

The first engine migration can cause a one-time rebuild. Success means subsequent unrelated edits preserve artifacts; it does not mean every historical binary will remain reusable.

Do not use unsafe “semantic hash” shortcuts that omit resource bindings, layouts, entry points, specialization values, execution modes, or pipeline state. Removing unused declarations and producing deterministic output is safer than pretending different executable inputs are identical.

### A3. Explicit cache contracts

| Cache | Include in identity | Avoid when irrelevant |
| --- | --- | --- |
| G# module analysis | Source semantics/imports, compiler/options, language contract | Unrelated project text |
| Generated entry source | Reachable code/schema, target, emission version | Unused schemas, incidental absolute paths |
| SPIR-V | Exact source/recipe, backend identity/options, target features | Unrelated pipeline state |
| Vulkan pipeline | Stages, entry points, specialization, layouts, formats and state | Debug labels |
| Driver-cache namespace | Validated compatible device/driver cache identity | Assumed universal portability |

Audit compiler fingerprints: a fixed cache-version string is not a substitute for tracking a changed compiler binary or optimization recipe. Correct invalidation is as important as avoiding unnecessary invalidation.

Retain the engine's existing atomic writes and periodic checkpoints. On interrupted/corrupt writes, preserve valid data and recover safely. Do not clear the user's warm cache for experiments.

Vulkan pipeline-cache headers include vendor ID, device ID, and pipeline-cache UUID. They are not universal portable GPU executables. [Khronos cache-header reference](https://docs.vulkan.org/refpages/latest/refpages/source/VkPipelineCacheHeaderVersionOne.html)

### A4. Hot reload and tunable values

Separate runtime data from compile-time facts. A gravity property stored in a GPU buffer can be changed without shader compilation; a source literal or specialization constant may require it. Verify the editor/property update path before promising this behavior universally.

Compile and validate a coherent module/schema/pipeline set before publishing it. Keep the last compatible version active where possible. Layout-changing edits need an explicit state migration/restart boundary; never bind new code to incompatible old buffers.

Acceptance cases include alphabetically early/middle/late component additions, unused/used field edits, helper edits, layout edits, Order changes, tombstones, type renames, clean export, two-machine reproduction, and deliberately invalidated/corrupted caches.

## 6. Track B: make individual shaders easier to compile

### B1. Reachability at the actual shader entry point

The compiler already tracks functions, but a generated component may contain multiple lifecycle and rendering entry points. Preserve separate dependency closures for update, vertex, fragment, shadow, and draw-gate programs.

A vertex program should not carry fragment-only atmosphere helpers merely because another entry point in the same component uses them. Keep interface declarations needed by the native ABI even when function bodies are removed. Imported GLSL requires conservative handling until its dependencies can be resolved; textual substring matching is not a sound general dependency analysis.

Success criteria: explain exactly why every retained function/type/resource is needed; mutate an unrelated function and observe stable unaffected entry artifacts; mutate a reachable helper and observe correct invalidation.

### B2. Bounded literal and tagged-value specialization

Clone a helper only for a small, justified set of proven constant arguments. Propagate integer/boolean tags through that clone and remove impossible branches, preserving all remaining floating-point expressions and effects. Reuse existing clones using a key of function identity, argument facts, numerical contract, and ABI.

This can shrink the optimization problem without generating every possible combination. Set per-function and per-entry clone budgets, measure total output size, and fall back to the generic implementation when the budget is exhausted. Specializing continuous values, time, positions, seeds, or every planet instance is an easy route to the variant explosion we want to avoid.

The current game is a useful pilot:

| Candidate | Opportunity | Required proof or guard |
| --- | --- | --- |
| Ocean geography | Remove rocky crater fallback from Earth-only water sampling | The actual query snapshot is Earth-kind for the entire call |
| Ocean fog | Exclude non-Earth atmosphere branches | Preserve exact Earth atmosphere and both view/main-camera dependencies |
| Ocean orbital transition | Exclude star/gas/rock materials | Preserve Earth clouds, glitter, sunlight and transition math |
| Solid terrain patch | Exclude star/gas material branches | Keep Earth, rocky and cloudy solid worlds |
| Sun/environment context | Avoid repeated stable controller/resource lookup | Preserve per-point Sun direction and snapshot lifetime |

Do not infer Earth solely from a mutable `Home` flag. The current authored scene assigns Home to Earth, but the generic engine must support other valid scenes. Do not remove the generic path for bodies that can change at runtime.

A safer first generic proof is an immutable local query record whose integer tag is known at a dominating call site. Re-reading a mutable component after a guard may not preserve the same fact. Effects, aliases, writes, and scheduling must invalidate assumptions.

The historical candidate analysis is in [compile-cost-review.md](research/compile-cost-review.md); the updated generic insertion plan is in the G# codegen audit.

### B3. Control expansion rather than blindly optimizing harder

Add an explanatory cost report before introducing aggressive passes. Count operations, calls, branch merges, loop nesting, and proven loop bounds. Estimate worst-case duplication from candidate inlining/unrolling. This estimate is a heuristic, not a substitute for actual backend measurement.

Keep large loops compact unless there is evidence that unrolling improves the combined compile/runtime objective. Inline small helpers selectively where it exposes useful constants. Avoid flattening complex helper trees merely to make them visible to a later pass.

The driver may perform its own inlining regardless of our preferences. Source annotations and SPIR-V hints therefore cannot guarantee a compile-time cap. Where needed, change the structure of the input program under valid semantic rules and measure the result.

Microsoft documents a loop optimization mode that avoids unrolling to reduce compile time, illustrating that code expansion is a separate issue from generating feature permutations. This is prior art, not proof of the current NVIDIA bottleneck. [Microsoft HLSL loop documentation](https://learn.microsoft.com/en-us/windows/win32/direct3dhlsl/dx-graphics-hlsl-for)

### B4. Optional SPIR-V cleanup

Evaluate a pinned, explicit sequence of SPIRV-Tools passes after GLSL translation. Start with narrowly scoped removal of unused information and deterministic output; inspect actual pass behavior and validate the result. Do not begin by enabling an unrestricted optimization preset and assuming it preserves every desired contract.

A SPIR-V validator checks validity, not equivalence. Resource interface removal can require coordinated changes across stages. Aggressive elimination can depend on other passes, and those passes can increase code size or optimizer time. [Khronos optimizer API and pass contracts](https://github.com/KhronosGroup/SPIRV-Tools/blob/main/include/spirv-tools/optimizer.hpp)

Cache the selected recipe and its tool fingerprint. Keep both original and transformed artifacts for diagnostics. A rejected transformation should return to the original valid artifact rather than making a previously working project fail.

Canonicalizing IDs is useful for reproducibility and comparison, but ID compaction alone does not prove program equivalence and will not remove an actually referenced schema change. Prefer fixing the source of instability over building a fragile binary rewriter.

## 7. Track C: a G#-aware GPU computation plan

This is the more ambitious research track. G# knows which code runs per tick, per frame, per body, per view, and per pixel. The optimizer could use that information to avoid embedding repeated invariant work into many shaders.

Example: prepare an exact Sun position/controller snapshot once at the correct cadence, then retain each surface point's original subtraction and normalization. Replacing all point-dependent directions with the observer's direction would change lighting and is forbidden.

A legal prepared value requires:

1. All inputs and resource versions are known.
2. Its producer executes before every consumer.
3. No intervening write or alias invalidates the value.
4. Its key includes every relevant view/body/tick/origin dependency.
5. The stored representation preserves the required precision.
6. Consumer sampling/derivative/subgroup behavior is unchanged.
7. Memory visibility and previous-frame history remain correct.
8. The extra dispatch/buffer traffic costs less than the saved work.

The implementation may run entirely on the GPU. CPU compile-time analysis and startup orchestration do not require per-object CPU gameplay work. Nevertheless, extra dispatch submission or bookkeeping has a CPU cost and must be measured rather than assumed zero.

### Conservative progression

Start with common subexpressions within a single pure function and unchanged evaluation conditions. Next consider exact immutable values within one invocation. Only later move values between lifecycle stages or invocations.

Do not make automatic kernel splitting the default. It can add barriers, dispatches, bandwidth, temporary storage, and rounding points; it may also break derivative legality or reveal different synchronization behavior. A smaller individual shader is not automatically a faster frame.

A research prototype can attach a “why reusable” explanation to every prepared value. If an input's lifetime is unknown, keep the original computation. Runtime guards must retain a correct generic path and must not cause a shader compilation hitch during ordinary planet traversal.

The novel integration would be a compiler-visible dependency/lifetime model with verified lowering into GPU schedules. It should first target simple, measurable cases rather than promise an automatic optimal partition of an arbitrary game.

## 8. Track D: diagnostics, preflight, scheduling, and packaging

### D1. Measure the correct stages

Record separate durations for:

- G# parsing/type checking/translation.
- Native glue generation and dependency discovery.
- Source cache lookup, GLSL compilation, SPIR-V cleanup and validation.
- Shader-module creation and descriptor/pipeline-layout work.
- The actual `vkCreateComputePipelines` / `vkCreateGraphicsPipelines` call.
- Pipeline-cache snapshot retrieval and disk persistence.
- Scene asset loading, initial GPU preparation, and first presented frame.

Record shader count, pipeline count, explicit specialization count, generated/optimized bytes, function/block counts, peak process memory, cache identity, and worker concurrency. Preserve attempted/failed work as well as successful durations.

Use Vulkan pipeline-creation feedback where supported and only interpret it when its valid flag is set. The API can provide pipeline/stage duration and cache feedback; absence of a useful flag is not proof that no internal driver cache helped. [Khronos feedback structure](https://docs.vulkan.org/refpages/latest/refpages/source/VkPipelineCreationFeedback.html)

Optional executable statistics may expose instruction counts or spills, but availability is implementation-specific and the required feature/capture flags must be enabled. Collect diagnostic builds separately if those flags alter compilation cost. [Khronos executable-statistics API](https://docs.vulkan.org/refpages/latest/refpages/source/vkGetPipelineExecutableStatisticsKHR.html)

Report “pipeline preparation” for current wrapper timings until narrower instrumentation exists. Do not state that the NVIDIA optimizer spent all five minutes when checkpoint work is still included in the timer.

### D2. Validate all assembled shaders before expensive warmup

The native `sg_compile_project` / `comp_precompile` route already supports compilation without creating a Vulkan context. Use it to detect generated GLSL errors before starting long pipeline jobs.

This would have caught the vegetation `Kind` macro collision before the previous warmup. Fix symbol hygiene generically: generated component access should not rewrite unrelated user struct members with the same token. A scoped symbol map or explicit storage access is preferable to an expanding list of forbidden property names.

After preflight, preserve cached successful artifacts and return accurate failure status for any failed module. The current error/log-versus-success mismatch deserves a focused regression test. A game that opened with a missing module is not a successful validation run.

### D3. Bounded parallel work

Compile independent missing source artifacts in a bounded CPU queue. After successful preflight, create independent pipelines in a bounded queue where object lifetimes and driver/cache synchronization allow it.

Do not use one unbounded worker per shader. Driver compilers can consume large memory and contend internally. Benchmark worker counts 1, 2, and 4 first; increase only if wall time and peak memory improve. Respect feature flags governing pipeline-cache synchronization and protect cache checkpoints.

The Shadertoy path already has parallel compilation machinery; audit its assumptions before adapting it to component pipelines. Component metadata mutation and deterministic index allocation may require a serial planning phase followed by immutable worker inputs.

Parallelism reduces waiting only when independent work scales; it does not reduce the complexity of a single huge pipeline. Never run competing GPU benchmarks while the user is playing.

### D4. Progress and cancellation

Present separate lists of cached, completed, currently compiling, failed, and remaining pipelines. Group logically but allow individual entry/stage names. Estimate time from historical durations for the same shader/backend/device family and show a range.

A completed-count percentage is misleading when one remaining ocean shader takes six minutes. Estimate the critical path under actual concurrency rather than summing durations of parallel jobs.

Checkpoint completed work atomically. Do not promise cancellation of an in-progress driver call that cannot be interrupted safely. A canceled launch must retain completed artifacts and must not mark an incomplete build ready.

Vulkan's compile-required flag can avoid an unexpected blocking compile and return a specific status; it does not make the missing pipeline available or remove its eventual cost. [Khronos cache-control extension](https://docs.vulkan.org/refpages/latest/refpages/source/VK_EXT_pipeline_creation_cache_control.html)

### D5. Separate startup improvements from quality changes

Background compilation can keep an editor responsive or preserve an old compatible shader during hot reload. Showing the final requested scene before its shaders exist needs a fallback; that is a design problem to solve, not a wall.

Fast-link/less-optimized execution can preserve defined behavior but may worsen FPS, especially against the 120 FPS target. Treat it as a measured, explicit development option alongside the push to make full-quality compiles fast.

Vulkan graphics pipeline libraries permit partial pipeline compilation and later linking; fast linking and link-time optimization are different tradeoffs. This feature does not split an arbitrary shader's function tree into reusable native libraries. Check actual device support and performance first. [Khronos graphics pipeline library proposal](https://docs.vulkan.org/features/latest/features/proposals/VK_EXT_graphics_pipeline_library.html)

### D6. Export and deployment

Ship generated artifacts, source-independent build manifests, and appropriate SPIR-V so end users do not need G# or glslang merely to load a published project. Keep GPU-specific compilation/caching as a separate deployment concern.

Do not assume a cache from one GPU/driver is valid for another. Validate compatibility and retain a working local compilation fallback. A future cache-distribution service is a separate product/security/reliability project.

`VK_KHR_pipeline_binary` offers application-managed individual pipeline binary data on supported implementations. It does not establish universal cross-driver portability, and support on this current Vulkan 1.3 installation has not been established. [Khronos pipeline binary extension](https://docs.vulkan.org/refpages/latest/refpages/source/VK_KHR_pipeline_binary.html)

## 9. Reuse existing research and tools

| Option | Useful contribution | Limits and decision |
| --- | --- | --- |
| Current Roslyn/GLSL path | Lowest-disruption location for facts, reachability, and generation fixes | Recommended starting point |
| SPIRV-Tools | Parsing, validation, optimization infrastructure, targeted cleanup | Pin versions/recipes; validity is not equivalence |
| Slang modules/specialization | Prior art for caching module IR and delaying specialization | Backend migration is optional research, not a prerequisite |
| Vulkan pipeline libraries | Reuse some graphics stages/state, reduce linking work | Does not solve a huge shader internally; support and FPS tradeoffs |
| Direct SPIR-V emission | More explicit control over lowering and debug/semantic metadata | Large correctness/maintenance burden; no automatic driver-time win |
| Fast startup pipeline mode | Potentially quicker developer feedback | Can cost FPS; evaluate separately |
| Automatic cross-kernel partitioning | Potentially reduces duplicated GPU work and giant programs | Highest semantic/runtime risk; later research |
| Replacing the GPU driver compiler | Hypothetical end-to-end control | Out of practical scope for this engine task |

Slang documents precompiled module IR and link-time specialization that reuse frontend work. This demonstrates a useful architecture, not evidence that switching our backend will fix the expensive driver stage. [Slang module precompilation and specialization](https://shader-slang.org/slang/user-guide/link-time-specialization)

SPIRV-Tools provides a maintained implementation foundation instead of requiring us to invent a binary parser/validator. Use stable, pinned tool builds rather than automatically adopting an untested nightly. [Khronos SPIRV-Tools project](https://github.com/KhronosGroup/SPIRV-Tools)

Unreal's asynchronous shader workers are an example of scheduling compilation separately from interactive engine work. That architecture does not prove its individual shaders are cheaper than ours. [Epic shader development documentation](https://dev.epicgames.com/documentation/unreal-engine/shader-development-in-unreal-engine)

Avoid spending the first milestone on an elaborate learned optimizer, exhaustive search, equality-saturation engine, or automatic tuning across hundreds of variants. These could consume more compilation than they save. Establish a small deterministic baseline and evidence-driven cost model first.

## 10. Correctness and performance acceptance

### 10.1 Test hierarchy

1. **Source/analysis tests:** symbol identity, effect summaries, dependence closure, constant facts, specialization budgets, and reasons for rejecting unsafe transforms.
2. **Generated-artifact tests:** determinism, unchanged-artifact checks, valid ABI, source maps, and exact invalidation boundaries.
3. **Assembled SPIR-V preflight:** include native glue and imported code; validate every required entry point.
4. **Small execution tests:** exact integer/float edge cases, aliasing, effects, derivatives, barriers, and lifecycle ordering.
5. **Deterministic full-scene replay:** identical initial state, seeds, tick/input schedule, cameras, resource contents, exposure and history.
6. **Raw attachment/state comparisons:** HDR color before tonemapping, depth, motion, IDs, relevant buffers and future trajectories.
7. **Performance measurements:** source compile, pipeline preparation, peak memory, startup wall time, and GPU/CPU frame time.
8. **Multiple supported GPUs/drivers:** reject a universal claim based solely on the RTX A4500.

First establish repeatability of the unmodified baseline. If two identical baseline runs differ because of races, time inputs, or nondeterministic reductions, investigate that source before setting acceptance tolerances. Do not quietly convert a strict requirement into a perceptual one.

For deterministic same-environment cases, require bitwise raw attachment/state equality for passes claiming exact output. Report max absolute/relative/ULP errors to diagnose mismatches, not to excuse an unexplained failure. A passing finite test set supports a legality argument but does not replace it.

### 10.2 Required visual and simulation scenes

- Home island beach, dense palms/grass, pier, cave, and underwater view.
- Ocean horizon, grazing reflections, refraction, foam, seabed, day/night lighting and weather.
- Flat-to-planet transition at several blend values and camera directions.
- Low and high altitude over Earth, Moon, Mars, cloudy solid worlds, gas giants, and the Sun.
- Rings, silhouette edges, shadow edges, small distant bodies, and overlapping celestial bodies.
- Ordinary ship flight, assisted flight, B boost release, landing, body handoff, fast small-moon sweeps.
- Floating-origin jumps, pause/resume, zero orbital time scale, previous-frame effects, and multiple views.
- Nuclear effects and other GPU simulation when touched by shared helper transformations.
- HUD normal targeting and future right-click overview, to detect unrelated regressions.

Existing orbit tests provide 6,656 body comparisons; actor tests provide 5,244 carry comparisons and four swept-sphere checks from the previous validated revision. Reuse them when changes affect these paths; do not claim those old results validate new compiler transformations. The HUD fixture has seven prepared cases, but its GPU pass status must be checked rather than inferred from successful CPU preparation.

### 10.3 Performance protocol

Use frozen A/B source snapshots and separate experiment cache directories. Record compiler and driver fingerprints. Preserve the player's warm cache.

Test: fully warm restart; unchanged retranslation; unrelated HUD addition; used-helper edit; referenced schema edit; runtime value edit; application-cache-empty cold build; interrupted/restarted build. An empty application cache does not establish that the driver's private cache is cold—label that limitation.

Start with repeated small representative probes. Run long cold A/B trials only for candidates that pass correctness and reduce relevant code/analysis metrics. Alternate A/B order where practical, record thermal/load conditions, and report distributions rather than a single favorable run.

The user's target is stable 120 FPS, corresponding to an approximately 8.33 ms frame interval. This document does not claim the present scene meets it. Reject a compile-speed “win” that materially worsens frame time; investigate CPU and GPU time separately rather than simply summing overlapping measurements.


## 11. Experiment matrix and decision gates

| ID | Experiment | Primary question | Required acceptance |
| --- | --- | --- | --- |
| E01 | Add unrelated component before/middle/after existing names | Do stable IDs and scoped declarations prevent invalidation? | Unaffected executable artifacts stay identical; no affected shader becomes stale |
| E02 | Rename unused field/type metadata | Can cosmetic/schema-isolated edits avoid work? | Dependency explanation and stable unrelated keys |
| E03 | Change a referenced component layout/helper | Is invalidation complete? | Every affected entry recompiles; ABI/state migration correct |
| E04 | Remove unused type constants | Does observed 16-byte disturbance disappear? | Valid SPIR-V and preserved runtime behavior; direct byte comparison |
| E05 | Pin minimal SPIR-V cleanup recipe | Is backend input smaller/stabler? | Strict correctness plus measured total compile/runtime improvement |
| E06 | Specialize one proven Earth ocean query | Can dead rocky paths disappear without changed samples? | Same raw outputs, fewer reachable operations, lower cold preparation time |
| E07 | Exclude star/gas paths from solid terrain | Can a generic contract reduce the shader? | Keep all solid worlds and body handoffs correct |
| E08 | Bound inlining/unrolling | Is expansion responsible for cost? | Same behavior; measured compile/GPU Pareto improvement |
| E09 | Prepare an exact per-view/per-body context | Does cross-stage reuse help? | Correct lifetime/alias proof, exact state, lower total GPU time |
| E10 | Pipeline workers 1/2/4 | Does driver work scale? | Lower wall time within memory limits and correct cache persistence |
| E11 | Interrupted startup and hot reload | Are caches and live state coherent? | Completed work survives; invalid/incomplete modules never publish |
| E12 | Alternative backend/library prototype | Is a larger architectural change justified? | Compare the same semantics/workload; no assumed benefit from a new tool |
| E13 | Repeat on other supported hardware | Is benefit robust? | No correctness or material runtime regression across the supported matrix |

Experiments E01–E04 are the best starting point because the causal evidence is strongest. E06–E08 address cold compilation and need numerical/output validation. E09/E12 are later research, not prerequisites.

For each experiment keep the original program, transformed program, pass manifest, tool fingerprints, generated source, SPIR-V, raw test outputs, measurements, and rejection reasons. If a pass fails, minimize the reproducer without destroying the original evidence.

## 12. Phased implementation backlog

These are ordered deliverables with exit criteria. The target is eliminating all multi-minute driver work; each phase is an experiment that measures how far it gets us.

### Phase 0 — preserve baseline and diagnostics

- Commit/push the current project before changes, as requested.
- Snapshot source/tool/driver identity and existing timing evidence.
- Ensure assembled-shader errors fail preflight and cannot be hidden by a successful outer result.
- Separate pipeline-call, setup, and checkpoint timers.
- Add structured cache/progress reporting.
- Establish deterministic replay fixtures and exact comparisons.

**Exit:** a failed shader is detected before expensive pipeline work, every duration is attributable to the correct stage, and baseline comparisons are repeatable.

### Phase 1 — stop unrelated rebuilds

- Implement reproducible stable component IDs and migration rules.
- Remove unconditional unused type constants.
- Introduce dependency-scoped glue or a conservative first subset.
- Include relevant compiler/recipe identity in cache keys.
- Preserve atomic writes and completed-pipeline checkpoints.
- Test schema/messages/snapshots/hot reload and compile-only exports.

**Exit:** adding an unrelated HUD component does not change terrain/ocean executable artifacts after the one-time migration, while real dependencies still invalidate correctly.

### Phase 2 — reduce one expensive pipeline without quality changes

- Add analysis reports for the ocean and terrain call graphs.
- Implement bounded constant/tag specialization with explicit effect guards.
- Prove and specialize one ocean query or fog path.
- Validate all shaders and raw rendering/state parity.
- Measure isolated cold preparation and GPU time.
- Retain only demonstrated improvements; document declined hypotheses.

**Exit:** at least one dominant pipeline has a reproducible improvement with strict correctness and no material gameplay/rendering regression. A source-size reduction alone does not satisfy this phase.

### Phase 3 — generalize the optimizer

- Introduce the typed representation/effect summaries needed beyond simple Roslyn-operation passes.
- Extend stage-specific reachability and specialization to reusable APIs.
- Add code-expansion budgets, provenance, and diagnostics.
- Add pinned optional SPIR-V cleanup with per-pass rollback.
- Cover imported code and unsupported effects conservatively.

**Exit:** improvements apply across multiple projects/entry points without island-specific compiler branches.

### Phase 4 — improve waiting and hot reload

- Build immutable pipeline-job inputs and bounded worker scheduling.
- Publish coherent modules atomically.
- Add valid feedback and realistic ETA models.
- Investigate graphics pipeline libraries only on measured supported configurations.
- Preserve the last compatible editor rendering during source changes.

**Exit:** startup/iteration wall time improves without new missing-effect frames, schema hazards, or frame-time regressions.

### Phase 5 — GPU scheduling research

- Prototype one exact prepared context with verified lifetime/visibility.
- Measure memory, dispatch, and cache costs.
- Extend only if the proof and performance story remain sound.
- Consider automatic partitioning or backend changes as separate experiments.

**Exit:** a demonstrable reusable optimization beyond standard local compiler passes. Do not make this phase block the practical gains of earlier phases.

## 13. Proposed work split and ownership

Parallel CPU work can accelerate development, but GPU measurements need one controlled lane.

| Owner/workstream | Exclusive scope | Shared contract |
| --- | --- | --- |
| Native/cache engineer | Component identity/glue, cache keys, preflight and timers | Stable schema and pipeline manifest |
| G# compiler engineer | Effects, dependence summaries, bounded specialization | Per-entry artifact/ABI metadata |
| Validation engineer | Fixtures, raw state/image comparisons, benchmark orchestration | No independent competing GPU runs |
| Integration owner | Desktop handoff, baseline commits, acceptance decisions, user playtest | One authoritative working revision |

Avoid simultaneous edits to `comp_module.c` or core compiler emitters without explicit ownership. Keep public names and state-layout changes coordinated. Use isolated output directories and staged project copies when the user's game is watching production source.

The user has explicitly authorized modifying G# itself. That allows implementation work but does not remove the obligation to preserve API/ownership semantics or validate the native glue.

Repository guidance requires SboxBuild build/test/format gates before push. Record environmental/pre-existing failures accurately; do not represent an unrelated missing artifact manifest or whitespace failure as a passed gate. Do not launch competing native engine tests during the user's live playtest.

## 14. Risks, open questions, and rejected shortcuts

| Risk/question | Why it matters | Response |
| --- | --- | --- |
| Wrapper timing includes checkpoint work | May misattribute minutes to driver optimization | Instrument boundaries before broad conclusions |
| Private driver cache contaminates cold tests | Empty app cache may still benefit from hidden reuse | Label cache conditions and alternate experiment order |
| Smaller SPIR-V is not faster | Driver heuristics/register pressure can worsen | Measure compile and frame time |
| Stable IDs leave sparse slots | Existing loops may assume dense live counts | Audit count/capacity/table/message/export paths |
| Specialization increases variants | A local win can enlarge whole-game work | Bound clones and measure total artifact/pipeline count |
| Runtime guards become stale | Planets, origins, resources, and views change | Versioned immutable snapshots or generic fallback |
| Unknown imported GLSL effects | Unsound purity inference breaks scheduling | Conservative effect classification |
| “Exact math” is underspecified | FP precision/contraction differs by target | Explicit baseline contract and platform validation |
| Cross-stage reuse changes derivatives or precision | Visually subtle errors can be pervasive | Keep stage-sensitive work in place unless proved legal |
| Lower optimization harms 120 FPS | Faster compile can produce slower gameplay | Track GPU/CPU frame distributions |
| Full rewrite delays known fixes | Large compiler projects can hide practical progress | Deliver Phases 0–2 first |
| Current tests miss whole-scene behavior | Old focused suites do not validate a new optimizer | Add deterministic complete-scene replays |

Open questions to answer with measurements:

- How much of each long wrapper is the Vulkan create call versus cache persistence?
- Which stage dominates the ocean/terrain graphics pipelines?
- How much generic code survives backend optimization?
- Which source transformation changes that survival without hurting numerical behavior?
- Can the current driver's executable statistics help identify spills/code-size growth?
- What worker count improves wall time without excessive RAM or internal contention?
- Which current scene values can be proven immutable, and for what lifetime?
- How much shader reuse is lost to tool fingerprint/version/debug/path differences?
- Which downstream web/editor consumers require an ABI migration?
- Does a direct SPIR-V or Slang experiment actually outperform the existing path on equivalent input?

Rejected shortcuts: lowering graphical quality, silently turning on fast math, compiling one variant per body/seed/time value, assuming all Home bodies are Earth, ignoring used layout changes in cache keys, clearing warm caches during playtests, removing ownership rules without semantics, and declaring success from process exit alone.

## 15. Immediate actions and restart handoff

1. Read this document, the three supporting audits, and the current working-tree status.
2. Verify the active process before any GPU work; saved PIDs are historical.
3. Preserve the user's current warm cache:
   `tests/out/solar-system-work/cache`.
4. Preserve the production project:
   `examples/island-gs`, including current HUD changes.
5. Create a reviewed baseline commit and push only to `origin`:
   `https://github.com/Ardivaba/sgpu-public.git`. Never push to upstream Facepunch.
6. Work in the order requested: baseline checkpoint, compilation optimizations, then requested visual/HUD updates.
7. Implement the smallest evidence-backed change with regression coverage. Do not begin every phase at once.
8. Keep CPU/source checks separate from the GPU benchmark lane.
9. Record actual results and revise the plan when an experiment disproves an assumption.
10. Update Desktop and repository handoffs after each accepted milestone.

Useful existing entry points to inspect, not automatically execute while the user is playing:

```text
tools/gsharp/GSharp.Compiler/
src/components/comp_gsharp.c
src/components/comp_parse.c
src/components/comp_codegen.c
src/components/comp_module.c
src/core/compile.c
src/core/pipeline.c
src/core/context.c
tests/pipelinecache/
tests/gsharp/
tests/opaquedistance/
tests/solarorbits/
tests/islandspaceflight/
tests/solarhud/
```

The native preflight executable already used in this session is:
`tests/opaquedistance/out/opaque_test.exe --compile-only <project> <toolchain>`.
Confirm its implementation/version and isolate output caches before relying on it. The G# compiler executable is `build/gsharp/gsc.exe`; the current native player is `tests/out/ground-final-build/sgpu-player.exe`.

### Follow-up features requested while this document was being written

The user requested:

- Hold right mouse to label all celestial bodies inside the camera view; otherwise retain aim-only targeting.
- Improve the nearly flat terrain on non-Earth bodies.
- Preserve the Moon's correct scale relative to Earth.

These are feature/visual changes after the compiler optimizations. They must be evaluated against their own intended new output, not confused with the optimizer's unchanged-output acceptance baseline.

Read-only diagnosis found the Moon already has radius **354.515 m** versus Earth's **1,300 m**, ratio approximately **0.272704**. Its initial Earth-center distance is approximately **82,119.376 m**, or **63.16875 Earth radii**. Initial spawn geometry places it about **26.65° above the horizon**, approximately **127° away in azimuth from the initial heading**, with about **28.48% visible illumination**. It is a small daytime crescent off the initial view, rather than missing or entirely behind Earth. These are authored starting-state calculations, not a live-state query after the user has flown.

The existing distant renderer uses a spherical hit and radial normals for rocky bodies. Detailed terrain is active only nearby, with radius-scaled fading that removes the Moon's relief around 177–273 m altitude. Additional inconsistencies exist between patch displacement, tracer relief, normal calculation, and a fixed 220 m patch gate. These require a coherent terrain/LOD design, not inflating the Moon to make it visible. See the subsequent terrain implementation handoff when produced.

## Research provenance

External sources were consulted on 2 November 2026. Links point to primary documentation or source repositories; “latest” pages can change. Pin tool versions and relevant spec revisions when implementing.

The three supporting audits include detailed code anchors and a fuller bibliography. The main document's proposal and experiment design are original engineering analysis based on the local evidence; cited documentation establishes available mechanisms and their constraints, not a promised speedup for this project.

No optimizer performance gain has been claimed as measured. No user playtest was interrupted to produce this research.
