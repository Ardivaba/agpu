# G# optimization layer: native runtime and cache audit

Prepared 2026-11-02, 17:22 UTC. Repository HEAD: **8ee5efda796f181961c96d1385b6c7c34b1ade0d**.

This is a read-only source and existing-artifact audit. No game or engine code, build output, cache, log, running player, or GPU workload was changed for this report. The working tree contains the current uncommitted navigation HUD additions; the checked-out commit alone therefore does not describe the entire live candidate. Earlier experiments are explicitly identified as prior evidence. Only this Desktop document was written.

## 1. Findings that should drive the implementation order

The best-supported first optimization is **preventing unrelated edits from changing compiled shaders**. This addresses observed launch delays without reducing image quality, changing shader mathematics, or moving gameplay onto the CPU.

Two independent mechanisms currently defeat that goal:

1. Native component types receive alphabetical ordinals. Adding a type in the middle changes embedded table indices and message type tags in other shaders.
2. Every shader also receives an unconditional global constant for every component type. Even appending a type with all previous indices preserved introduces an unused SPIR-V constant. In the inspected BioTide shader it added 16 bytes and shifted later result IDs. The renamed HUD launch still incurred long pipeline creation.

Fixing only the first mechanism is insufficient. Dependency-scoped GLSL emission is a further step that prevents the remaining broad *source-to-SPIR-V* cache misses.

The existing minutes-long timings occur after source-to-SPIR-V processing, inside the native pipeline-creation wrapper. However, those measurements include shader-module/layout work and cache checkpoint I/O as well as the Vulkan pipeline call. They do **not** establish which internal driver optimization is slow. Add narrower measurements before attributing a specific compiler pass.

These are separate objectives:

- Avoid unnecessary recompilation after unrelated edits.
- Make necessary compilation faster.
- Preserve completed compilation across restart.
- Improve gameplay GPU frame time.

Success on one does not prove success on the others. In particular, cache improvements do not establish stable 120 FPS.

## 2. What the engine actually compiles

The inspected G# path is:

~~~text
.gs source and project configuration
    -> GSC-generated GLSL component units
    -> native component accessors, event/render wrappers, module includes
    -> glslang -> SPIR-V
    -> Vulkan shader modules/layouts/pipelines
    -> device/driver pipeline cache
~~~

The GLSL command uses “-V --target-env vulkan1.3”. A separate HLSL compiler path uses DXC with SPIR-V output; G# GLSL is not passed through HLSL in this path. See [compile.c:13](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/core/compile.c:13). These explicit arguments do not establish that every possible frontend optimization is enabled or disabled, and they say nothing about opaque driver optimization.

Native include expansion happens before hashing the final GLSL. This correctly makes changes in included engine/project code participate in the source-cache key: [project.c:648](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/shadertoy/project.c:648), [st_pass_source:747](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/shadertoy/project.c:747).

Calls between helper functions do not automatically create a cross-product of feature variants. The component renderer explicitly assembles event/render programs and mesh forward/shadow pipelines. Thirty-two planet instances are not thirty-two separately compiled copies of every material. A large reachable call graph can still make *one* pipeline expensive.

## 3. The three caches and their present contracts

| Layer | Current identity and storage | Verified limitation or implication |
|---|---|---|
| GSC-generated GLSL | Hash of GS_VERSION, relative prefix, sorted source paths/content, project.json and input configuration; project-local .sgpu/cache/gsharp/hash | A project-level source change can regenerate output. Compiler build identity is separately stamped using paths, sizes and timestamps. |
| GLSL-to-SPIR-V | Hash of CACHE_VERSION, glslang argument string, shader stage and complete expanded GLSL; hash.spv in the selected cache | Every unrelated declaration in the shared prefix changes the source key. The inspected key does not include glslang binary identity/version. |
| Vulkan pipeline cache | pipelines.bin in the context cache directory; device/vendor/cache UUID validation | Reuse depends on driver compatibility and pipeline inputs. Completed pipelines are checkpointed; an unfinished pipeline cannot resume midway through an opaque driver call. |

### Generated GLSL

[comp_gsharp.c:415](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_gsharp.c:415) sorts source paths and hashes their contents. The extra configuration inputs are listed at line 435. The generated directory is selected at line 444.

The current compiler stamp covers the selected gsc executable and gsc.dll, GSharp.Compiler.dll, and GSharp.Api.dll using metadata; see [compiler_metadata:188](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_gsharp.c:188) and [compiler_stamp:205](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_gsharp.c:205). A different installation path or copied timestamps can therefore invalidate generated output even if the compiler bytes are identical. Conversely, replacing bytes while preserving size/time is not robustly detected by that metadata identity. This is a cache-identity design observation, not an observed corrupt build.

Recommended future identity: a versioned compiler build/content ID calculated once per process or installation, with the metadata fast path retained for ordinary change detection. Do not hash the compiler binaries every frame. Shipped cache-only startup must continue to work when the compiler is absent; the current behavior intentionally accepts the generated manifest in that case.

Hot-reload polling uses a cheaper source metadata fingerprint at [comp_gsharp.c:216](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_gsharp.c:216). That fingerprint and the actual content cache key serve different purposes.

### SPIR-V

The source key is exactly visible at [compile.c:183](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/core/compile.c:183). A “compile” trace is printed **before** the cache lookup and is also printed on a cache hit. Seeing a shader name in that log does not prove glslang was invoked.

[Cached lookup and in-flight deduplication:153](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/core/compile.c:153) avoid duplicate concurrent work for a key inside one process. The source is saved as a .miss.glsl artifact on a miss, then glslang is invoked; see [compile.c:205](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/core/compile.c:205). The in-process key claim is not a cross-process compile scheduler.

SPIR-V writes use a sibling temporary file and rename through sg_write_file. This already protects readers against partial files, but uses ordinary buffered writes. Pipeline checkpoints use the durable form with flush/write-through. See [files.c:112](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/core/files.c:112). Do not describe all current cache writes as either completely unsafe or equally durable.

Recommended future key inputs: source semantic/emission version, compiler build ID, target environment, effective flags, entry/stage, and any versioned postprocessing pass pipeline. Do not quietly reuse output produced under a different optimization/canonicalization policy.

### Driver pipeline cache

[context.c:143](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/core/context.c:143) checks the saved header version, vendor, device, and pipelineCacheUUID before supplying initial cache data. Failed creation falls back to an empty cache.

[Checkpointing:174](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/core/context.c:174) marks completed work dirty, throttles ordinary save attempts to two seconds, retries a growing snapshot on VK_INCOMPLETE, and atomically preserves the previous disk file if a new save fails. Context destruction performs a final forced checkpoint at [context.c:434](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/core/context.c:434).

This already improves restart recovery. It should remain in the design. There is no evidence that restarting resumes the partially completed internal optimization of the currently blocked pipeline. It can reuse compatible completed work.

A pipeline-cache file is not a portable replacement for all source or SPIR-V build artifacts. Retain clean fallback and actionable diagnostics for device/driver changes.

## 4. Reproducible evidence: adding the HUD changed unrelated shaders

### 4.1 Alphabetical insertion changes executable addressing

Native files are sorted by component name at [comp_parse.c:1358](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_parse.c:1358). The ordinal is emitted directly into component buffer accessors and entity lookup:

- Table slot = 4 + 4 × type ordinal + row.
- Component “Find” passes the ordinal to sgCompFind.
- Message records pack type ordinal into the high 16 bits.

See [comp_codegen.c:22](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_codegen.c:22), [shared accessors:56](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_codegen.c:56), and [message tag:121](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_codegen.c:121).

The first HUD name, SolarHud, changed the following slots:

| Component | Old type ID | With SolarHud | Old instance-table index | New index |
|---|---:|---:|---:|---:|
| SolarSystem | 21 | 22 | 88 | 92 |
| Terrain | 22 | 23 | 92 | 96 |
| WalkableDeck | 23 | 24 | 96 | 100 |
| Weather | 24 | 25 | 100 | 104 |

Grass and IslandPlayer kept their own IDs but read shifted components. Inspection of the actual SPIR-V showed the changed access-chain and lookup constants.

Existing artifacts in tests/out/solar-system-work/cache:

| Shader | Earlier key | SolarHud key | Bytes before / after | Functions before / after |
|---|---|---|---:|---:|
| Grass.BuildBlades | 17724132652c2023 | 82e45b5fe68f102d | 108256 / 108272 | 126 / 126 |
| IslandPlayer.OnFixedUpdate | 2e51cc39456e56b2 | 1918bb8e4fd99e25 | 193852 / 193868 | 197 / 197 |

Existing logs reported Grass 0.902 ms warm versus 880.338 ms after insertion, and IslandPlayer 6.167 ms warm versus 21898.916 ms. These are observed wrapper durations for these particular launches, not guaranteed speedups.

The four-uvec4 global header does not grow with type count. The table is an unsized buffer array: [sgpu_components.glsl:18](C:/Users/Shadow/Desktop/workspace/sbox-public/native/shaders/components/sgpu_components.glsl:18). Its allocation grows by a 64-byte row per type: [upload_table:1430](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_module.c:1430). The explicit SG_COMP_TYPE_COUNT uses found in code generation are message-link bounds checks at [comp_codegen.c:1115](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_codegen.c:1115). The ordinary heavy-shader invalidation is therefore not explained merely by a changing declared header size.

### 4.2 Appending a component still changes bytecode

Renaming the component to WorldNavigationHud restored all previous 25 component indices. Static SolarHudCatalog and RinggateHud helpers are not native component types. Nevertheless, the shader bytes still changed.

Fresh read-only parsing for this report reconfirmed:

| BioTide.OnUpdate artifact | Old | Appended HUD |
|---|---|---|
| Source-cache key | c2076c0e550afa35 | dbea564d6205ba0d |
| Bytes | 149240 | 149256 |
| Function count | 181 | 181 |
| SPIR-V ID bound | 5622 | 5623 |
| SHA-256 | 865b2b0ba5535f44b5410e0aa6c943dd838de8d0094391189ad0502441703014 | 54baf58166f19781f076681da1ac78d63b5d714bd73d2026113acda5c6179adc |

The new module contains one additional unsigned-25 scalar constant:

~~~text
word offset: 12583
opcode: 43 (OpConstant)
operands: [type ID 6, result ID 5606, literal 25]
result ID 5606 occurrences in the entire word stream: 1
~~~

The sole occurrence is its definition, so it has no uses. The source is the unconditional “const uint SG_COMPTYPE_WorldNavigationHud = 25u” emitted by [comp_codegen.c:69](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_codegen.c:69). Used Weather and Terrain table constants returned to their old values, but the unused constant and later ID renumbering remained.

The renamed launch then recorded BioTide 9530.026 ms, IslandPlayer 21597.017 ms, and IslandShip 41654.425 ms. The bytes and timing are concrete evidence of failed practical reuse; the logs do not expose a definitive driver cache-hit feedback bit or the driver's internal cache key.

Minimal candidate correction: emit these symbolic type IDs as typed-unsigned preprocessor constants, or prune unused type constants before SPIR-V emission. This has **not** been implemented or validated here. Check handwritten GLSL consumers and constant-expression contexts. Expect one migration of affected shader artifacts; the acceptance goal is stability for later unrelated additions.

Also inspect other unconditional generated constants, such as buffer length constants at comp_codegen.c:96. The exact 16-byte case is proven for the component-type constant; other opportunities require their own bytecode comparison.

## 5. Proposed phases, with measurable gates

### Phase A — diagnostics and early validation

Add structured per-entrypoint records for:

- Source dependency fingerprint, generated GLSL hash, SPIR-V content hash and compiler/tool IDs.
- Explicit generated-cache and SPIR-V-cache hit/miss, with invalidation reason.
- Source assembly, frontend compile, shader-module creation, layout creation, vkCreate pipeline, cache snapshot, and cache write timings separately.
- Stage, entrypoint, native variant, input byte size/function count, target device/driver, and pipeline-layout/fixed-state fingerprint.
- Queued/running/completed/failed state, elapsed duration, and completed checkpoint status.

Existing [pipeline] wrappers begin at [comp_module.c:252](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_module.c:252). Compute wraps sg_compute_pipeline_create_ex at line 274 and graphics wraps sg_graphics_pipeline_create at line 283. The compute Vulkan call is [pipeline.c:125](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/core/pipeline.c:125), followed by checkpointing at line 131. Graphics uses [pipeline.c:200](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/core/pipeline.c:200), followed by checkpointing at line 207. Separate these intervals before claiming driver optimization alone takes the entire reported duration.

Run assembled GLSL/SPIR-V preflight before expensive driver warmup. This facility already exists:

- Public [sg_compile_project declaration:245](C:/Users/Shadow/Desktop/workspace/sbox-public/native/include/sgpu.h:245).
- [Implementation:314](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/game/program.c:314).
- [comp_precompile:2876](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_module.c:2876) calls compile_programs with a null Vulkan context.

Prior tested CPU-only command, not executed for this report:

~~~powershell
$env:SGPU_GSC = 'C:/Users/Shadow/Desktop/workspace/sbox-public/game/bin/gsharp/gsc.exe'
tests/opaquedistance/out/opaque_test.exe --compile-only <project-directory> .toolchain
~~~

The command's early branch is [opaque_test.c:311](C:/Users/Shadow/Desktop/workspace/sbox-public/native/tests/opaquedistance/opaque_test.c:311), before context creation. The current API selects the project's default .sgpu/cache and has no separate assets/cache-root parameters. A dedicated public CLI can expose those explicitly later; do not assume this fixture accepts player flags.

Prior results are in [preflight results](C:/Users/Shadow/Desktop/workspace/sbox-public/native/tests/out/solar-hud-preflight-probe/results.json): a valid fixture passed, and an intentionally assembled macro collision failed with source diagnostics. No Vulkan context was needed.

Acceptance: a GLSL assembly error anywhere in the candidate fails before any slow driver pipeline is created. Cached valid shaders remain reusable, and the last known-good running program is retained on failed hot reload.

### Phase B — stabilize identities and remove nonsemantic byte churn

Introduce a project-owned, packaged, append-only component identity registry. Preserve removed IDs as tombstones. Keep storage identity separate from execution order: current [compute_order:1500](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_module.c:1500) already sorts scheduling independently.

Apply stable slots consistently to generated accessors, runtime rows, component queries, message/RPC tags, sender identity, hot reload and snapshots. No per-fragment name hash lookup is required; stable literal indices retain the existing GPU access cost.

Remove unreferenced generated type constants or use safe macro emission. Stabilize generated names and declaration traversal order where feasible.

Acceptance:

1. Add unrelated types that sort first, middle, and last: every unaffected entrypoint retains identical SPIR-V.
2. Remove/re-add/rename a type: surviving IDs stay fixed, and a removed message cannot target a new type.
3. Change execution Order: scheduling changes without storage identity changes.
4. A clean checkout, editor, packaged player and export produce the same registry.
5. Incompatible network/snapshot schema is rejected explicitly.

The registry cannot exist only in a developer's cache. Current snapshots store type ordinals and restore by type index, size and count; see [snapshot recording:2917](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_module.c:2917), [restore:2987](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_module.c:2987). Tombstones and schema epochs must be designed before rollout. Current message packing uses 16 bits for type, while current snapshot/render paths have separate 64-entry arrays; the effective supported limit is not simply 65536. Validate every consumer and define an explicit compaction/migration procedure.

### Phase C — emit only the reachable schema and code

Today comp_shared_glsl emits all component schemas/accessors and is included in each prefix at [comp_codegen.c:148](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_codegen.c:148). This creates broad source-key invalidation even if dead declarations later disappear from SPIR-V.

Have the G# compiler export a per-entrypoint dependency manifest covering component layouts/fields, helper methods, globals, constants, message APIs, textures/bindings and engine include versions. Build the native prefix from that conservative transitive closure. Preserve a conservative whole-prefix fallback for handwritten GLSL or dependencies that cannot be established reliably.

A type's layout is a dependency even if only one of its fields is read; changing preceding fields changes offsets. Calls with side effects, atomics, buffer addresses, indirect accesses and generated framework hooks cannot be dropped by a simple textual call-name search.

Acceptance: changing an unrelated component neither re-runs glslang for unaffected entrypoints nor changes their artifacts; changing a referenced layout/helper correctly invalidates every consumer. Keep a debug mode that compares the scoped build with full-prefix output.

### Phase D — content-addressed, versioned canonical artifacts

Separate a source-to-artifact index from immutable SPIR-V artifacts keyed by a strong content digest. Two different source keys may legitimately produce the same compiled bytes. Reuse the same artifact identity and, for hot reload, the same in-process pipeline when its **complete** pipeline description is unchanged.

A graphics pipeline key must include both stages, entrypoints, specialization values, descriptor/push-constant layouts, render attachment formats and relevant fixed state. A fragment shader hash alone is insufficient.

Canonicalization can be a controlled follow-up: deterministic ID allocation, removal of demonstrably dead generated constants, and carefully selected nonsemantic/debug normalization. Store debug/source maps separately if required. Version the normalization policy and retain the original module for diagnosis.

Do not blindly strip all decorations or call aggressive optimization “canonicalization.” Precision, contraction, float controls, memory semantics, resource layouts, specialization interfaces and derivative behavior may affect output. Byte-identical output is the strongest gate for unrelated edits; a “semantically equivalent” claim requires additional proof/testing.

This phase improves deduplication and observability. A content hash by itself does not make the driver accept changed bytecode as the same pipeline, and it does not eliminate the first compile.

### Phase E — shrink proven unreachable paths, then evaluate concurrency

The existing solar compile-cost review identifies concrete candidates for exact specialization:

- Earth-only ocean shaders currently reach generic rocky terrain and non-Earth atmosphere helpers.
- Authored Earth terrain/far-ocean orbital blending reaches gas/star shading.
- Solid surface patches reach generic orbital paths even though gas and star bodies cannot use those patches.

Extract identical leaf calculations under validated contracts; preserve all samples, ray steps, detail, atmosphere and dynamic lighting. This is a source/call-graph optimization, not a quality setting. The ocean's HasOcean contract is stronger than merely assuming every Home body is Earth. Keep fallback behavior for authoring cases where the contract is not guaranteed.

Prior reachability counts were Ocean.SeaPixel 218 functions, Terrain.DrawGround 254, and PlanetTerrainPatch.GroundPixel 200. These counts describe generated source reachability, **not** post-optimization driver cost. The proposed reduction is a hypothesis until an isolated parity/compile measurement proves it. See [compile-cost review](C:/Users/Shadow/Desktop/workspace/sbox-public/native/tests/out/solar-system-work/compile-cost-review.md).

Then consider a bounded component pipeline work queue. Ordinary project passes already create parallel workers at [program.c:215](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/game/program.c:215); component compilation loops through types/events at [comp_module.c:553](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_module.c:553) and creates pipelines within that sequence. Parallelizing everything indiscriminately is not a novel solution and is not guaranteed to reduce total wall time.

First audit g_compiling_game, diagnostic ownership, compiler-server locks, pipeline/resource lifetime, shared caches and device memory pressure. Preassemble immutable jobs, bound concurrent driver calls, preserve transactional installation, and measure one/two/four workers. More workers can increase memory pressure or driver contention. They do not reduce the intrinsic cost of one pipeline.

## 6. Avoid repeating the late macro failure

The previous RemoteVegetation failure passed GSC semantic compilation but failed native GLSL assembly after a long warmup. The component field Kind became a bare storage macro. A user structure also declared/accessed Kind, so preprocessing corrupted its declaration/member access.

Native own-field macros are emitted at [comp_codegen.c:238](C:/Users/Shadow/Desktop/workspace/sbox-public/native/src/components/comp_codegen.c:238). User structure member names use Symbols.Safe without the own-field collision set at [Unit.cs:699](C:/Users/Shadow/Desktop/workspace/sbox-public/engine/Tools/GSharp/GSharp.Compiler/Unit.cs:699).

The immediate game rename is already outside this audit. The durable fix belongs to a hygienic per-symbol naming map or a generated API that does not expose conflicting bare macros. Apply that map to declarations, reads, writes, initializers and with expressions. Test nested fields named Kind, Position and Enabled against component fields with those names.

This correctness issue is distinct from expensive optimization. Early assembled preflight is valuable even before naming hygiene is redesigned.

## 7. Visual/runtime preservation and experimental method

For identity/dependency changes, require byte-identical SPIR-V for unaffected shaders and complete pipeline descriptions. For deliberate exact specialization, preserve original leaf arithmetic and inputs, then compare deterministic HDR color, depth, material/object identity and important GPU state against the baseline. Include Earth ground, shoreline, cave, projection transition, distant planets, rings, atmosphere and HUD as applicable.

Freeze camera/input, time/weather, seeds and simulation starting state for comparisons. First establish baseline repeatability; do not set tolerances that merely hide nondeterministic differences. Preserve signed zero/NaN behavior, contraction and floating-point evaluation order where output depends on them. Do not reduce sample counts or remove fallbacks under the name of compiler optimization.

Use separate cache directories for cold baseline, cold candidate and warmed reruns. Preserve the user's usable cache. Record tool/device/driver IDs and repeat only enough to resolve noise. Report frontend and Vulkan timings separately. Test clean-cache, warm-cache, interrupted/restarted and failed-hot-reload behavior.

Splitting a shader into extra kernels is not automatically semantics-preserving. It introduces dispatches, barriers, intermediate buffers, loads/stores, scheduling and ownership changes; fragment derivatives and control flow can change. Consider it only after less invasive changes and with measured runtime tradeoffs.

Preparing shared values once per frame can help, but the compiler must know whether the value is per-frame, per-view, per-object or per-point. Replacing per-surface SunDirectionAt with one observer direction changes lighting. Render.CameraPosition and Camera.Main.WorldPosition also have distinct existing meanings. Preserve those distinctions.

No numerical speedup or launch-time target is proven by this document. The highest-confidence immediate benefit is preventing the *observed unnecessary invalidation*. The magnitude of necessary-driver-compilation improvements remains an experiment.

## 8. Evidence ledger and handoff

**Reverified for this report:** current source anchors, commit, cache identity code, checkpoint implementation, wrapper timing boundaries, ordinary/component scheduling differences, preflight entrypoint, snapshot type-index representation, and both BioTide binary hashes/lengths/functions/unused-constant occurrence.

**Prior recorded evidence reused:** old/new Grass and IslandPlayer access constants and timings; renamed-launch timings; generated call-graph counts; macro-collision preflight results. Artifacts remain in the ignored tests/out tree and may not travel with a clean checkout.

**Hypotheses requiring implementation and measurement:** the gain from macro type constants; full byte stability after all other generated globals are handled; smaller driver optimization cost after exact specialization; parallel queue speedup; benefit of a chosen canonicalization pass sequence.

Related local records:

- [Component identity/cache investigation](C:/Users/Shadow/Desktop/workspace/sbox-public/native/tests/out/solar-system-work/component-id-cache-review.md)
- [Solar compile-cost/source reachability review](C:/Users/Shadow/Desktop/workspace/sbox-public/native/tests/out/solar-system-work/compile-cost-review.md)
- [Preflight probe results](C:/Users/Shadow/Desktop/workspace/sbox-public/native/tests/out/solar-hud-preflight-probe/results.json)
- [Old successful standalone log](C:/Users/Shadow/Desktop/workspace/sbox-public/native/tests/out/solar-system-work/standalone-fixed.stderr.log)
- [First HUD launch log](C:/Users/Shadow/Desktop/workspace/sbox-public/native/tests/out/solar-system-work/standalone-hud.stderr.log)
- [Renamed HUD launch log](C:/Users/Shadow/Desktop/workspace/sbox-public/native/tests/out/solar-system-work/standalone-hud-stable.stderr.log)

Recommended implementation order: instrumentation and preflight; stable component identity plus unused-global removal; dependency-scoped emission; versioned content-addressed/canonical artifacts; exact semantic specialization; bounded compilation scheduling. Keep each change independently reversible and validate it against the same frozen baseline.
