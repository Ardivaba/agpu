# Correctness and compiler prior art for an output-preserving GSharp optimizer

Research date: 2 November 2026. This is a design and validation proposal, not an implementation or performance result. No project source was changed, no build was run, and no GPU experiment was performed for this document. Source links point to primary specifications, compiler documentation, or compiler implementation. Rolling documentation and compiler branches must be pinned to exact versions before implementation.

## 1. Define what must remain identical

The useful target is: reduce compiler work and redundant shader work while preserving the existing game's observable output and behavior. Start with cache reuse and narrowly proven transformations. Do not make reduced sample counts, lower precision, altered LOD, approximate mathematics, changed update order, or reduced effects part of the default optimizer.

There are three different claims to keep separate:

| Contract | What it means | Acceptance evidence |
|---|---|---|
| Artifact identity | The same validated shader artifact and pipeline inputs are reused. | Byte hashes plus complete dependency and configuration keys. |
| Exact output on a deployment | Original and optimized pipelines produce identical observable bits for the same deterministic inputs on a specified GPU, driver, and runtime configuration. | Raw render attachment and simulation-state comparisons over replay fixtures. |
| Language-level equivalence | A transformation stays within the language/API's allowed behavior. | A legality argument, valid generated modules, and conformance to the applicable FP, memory, and control-flow rules. |

The second claim is stronger than the third for this project. Passing a validator or being a recognized compiler optimization does not establish exact pixels. Conversely, a finite collection of matching screenshots does not prove a transformation correct for every possible program and input. The implementation needs both a conservative legality model and differential execution tests.

Define exactness per deployment rather than promising that every GPU and driver produces the same bits. On another device, compare that device's original pipeline with its optimized pipeline. Record the device and driver identity with every result. Treat platform-wide exactness as a separately demonstrated property.

## 2. Floating-point behavior must be part of the contract

Vulkan permits floating-point rearrangements that can change rounding unless the applicable controls restrict them. `SignedZeroInfNanPreserve` alone does not prevent rearrangement; `NoContraction` alone is insufficient to preserve every exceptional-value case. Individual operations also have different precision contracts, including permitted error bounds. Therefore valid SPIR-V alone does not establish universal bit identity. [Vulkan environment for SPIR-V](https://docs.vulkan.org/spec/latest/appendices/spirvenv.html)

Device queries expose supported preservation, denormal, and rounding behavior separately for 16-, 32-, and 64-bit types, including independence constraints between types. Feature availability must be recorded from the actual target device. [VkPhysicalDeviceFloatControlsProperties](https://docs.vulkan.org/refpages/latest/refpages/source/VkPhysicalDeviceFloatControlsProperties.html)

The newer `SPV_KHR_float_controls2` provides defaults and instruction-level fast-math flags. `AllowContract`, `AllowReassoc`, and `AllowTransform` explicitly permit changes to results or rounding steps. It also has compatibility rules: an entry using `FPFastMathDefault` cannot simultaneously use `NoContraction`, `ContractionOff`, or `SignedZeroInfNanPreserve`; an instruction cannot combine `NoContraction` with `FPFastMathMode`. A policy must choose a supported, valid mechanism rather than accumulate flags. [SPV_KHR_float_controls2](https://github.khronos.org/SPIRV-Registry/extensions/KHR/SPV_KHR_float_controls2.html)

### Proposed GSharp policy

First inventory the current generated SPIR-V, frontend options, execution modes, decorations, and enabled device features. Preserve that baseline. Adding stricter FP controls can itself change the existing game, so semantic hardening must be a separate, explicitly reviewed change with its own before/after results.

For the initial optimizer, preserve the ordered operation graph of executed floating-point expressions. This excludes reassociation, replacing division with reciprocal multiplication, changing `normalize` into a different formula, silently introducing or removing a fused operation, lowering precision, or substituting a transcendental approximation. Constant evaluation must reproduce target semantics; using host-language `double` and rounding once at the end is not an adequate general implementation of float32 expression evaluation.

An illustrative arithmetic counterexample, independently calculated: let float32 values be `a = 1 + 2^-23`, `b = 1 - 2^-23`, and `c = -1`. Multiplication rounded to nearest-even followed by addition yields zero. A single-round fused multiply-add yields `-2^-46`. A small numerical change can cross a terrain hit, alpha, or collision threshold. A tiny ULP difference is therefore diagnostic information, not an automatic exception to an exact-output requirement.

Separate integer simplification from floating-point simplification, but define integer width, signedness, shift behavior, and conversion rules too. Do not let the host compiler's overflow behavior silently define GSharp constant folding.

Preserve deliberate precision patterns in the solar system: subtract integer origin sectors before reconstructing local float coordinates, retain residual terms and parent-relative calculations, and do not collapse these into an apparently simpler absolute-coordinate expression. Add explicit regression patterns for these forms.

## 3. Read-only is not the same as safe to move

Derivative operations have scope-dependent uniform-control-flow requirements. Without the relevant quad mode, explicit derivatives must execute uniformly within their derivative group; implicit derivatives in nonuniform control flow can have undefined results. This matters for texture operations as well as explicit derivative calls. [Vulkan shader derivative operations](https://docs.vulkan.org/spec/latest/chapters/shaders.html#shaders-derivative-operations)

Maximal reconvergence introduces guarantees about which invocations execute together and restricts control-flow transformations. Its rules are additional semantics to preserve, not a general permission to rearrange subgroup operations. [SPV_KHR_maximal_reconvergence](https://github.khronos.org/SPIRV-Registry/extensions/KHR/SPV_KHR_maximal_reconvergence.html)

The Vulkan memory model defines ordering and visibility between accesses; applications must avoid data races. A pair of overlapping accesses with a write is not made safe merely because each instruction is individually valid. [Vulkan memory model](https://docs.vulkan.org/spec/latest/appendices/memorymodel.html)

### Proposed effect and dependency analysis

Give every GSharp intrinsic and external shader helper a conservative effect summary. Compute transitive summaries through the call graph. An unclassified external function starts as unknown, not pure.

| Effect class | Example concern | Initial optimizer rule |
|---|---|---|
| Pure deterministic value | Integer address arithmetic; an audited value helper. | Reuse only with identical operand values and semantics. |
| Immutable dispatch input | A captured camera or property value whose lifetime is proven. | Reuse within that capture's validity interval. |
| Mutable memory read | Component state, storage buffer, image, indirection table. | Track resource/alias class and invalidate on possible writes. |
| Memory write or atomic | Particle allocation, physics output, counters. | Preserve externally observable execution and order. |
| Derivative or implicit gradient | Texture LOD, `ddx`, `ddy`, `fwidth`. | Preserve the relevant control and invocation context. |
| Collective or subgroup | Ballot, broadcast, reduction, subgroup barrier. | Include active invocation set and scope in legality checks. |
| Barrier | Shared store/barrier/load or release/acquire sequence. | Do not move accesses across it without a memory-model proof. |
| Invocation termination | Discard, demote, return, ray continuation termination. | Do not introduce new evaluations or remove required termination effects. |
| Environment-dependent read | Time, input, current render ray, selected camera. | Track the exact environment and lifecycle phase. |
| Unknown | Embedded GLSL or native helper without an audited contract. | Prevent motion and speculative evaluation across the call. |

This is proposed compiler metadata, not a claim that the existing compiler already supplies it. Effects must propagate through wrappers: a helper that calls a mutable scene lookup is not pure because its own body contains no assignment.

Begin common-subexpression elimination within a single straight-line region. Grow toward dominator-based reuse only after proving that the value dominates its uses, no invalidating write occurs, and the reuse does not change invocation context or speculate an operation on paths where it previously did not execute.

For this engine, include component enabled state, object generation, camera identity, body selection, fixed-tick/frame boundary, and origin generation in the relevant dependency model. A prepared frame shared within one ray can be a good optimization; substituting the main camera for a render camera is a behavior change. Reading a component once for a render pass can be valid only when the engine guarantees that component's stability for the pass.

A GPU-first runtime also needs update-order preservation. Compiler optimization must not silently weaken component ownership rules or turn intentionally ordered dispatches into concurrent writes. A previously approved narrow serial-update capability does not imply blanket permission to remove ownership or scheduling checks.

## 4. Use SPIRV-Tools deliberately

SPIRV-Tools offers validation after every optimizer pass and documents pass preconditions and interface concerns. Its API also includes transformations that explicitly relax float precision or convert eligible arithmetic to half precision. Those are unsuitable defaults for an exact-output profile. [SPIRV-Tools optimizer API](https://github.com/KhronosGroup/SPIRV-Tools/blob/main/include/spirv-tools/optimizer.hpp)

The current performance recipe includes exhaustive inlining, unrolling, simplification, if-conversion, and other passes. Consequently `-O` is a collection of interventions, not a small neutral cleanup. Pin the version and explicit pass list for experiments. [SPIRV-Tools performance recipe implementation](https://github.com/KhronosGroup/SPIRV-Tools/blob/main/source/opt/optimizer.cpp)

SPIRV-Tools' fuzzer uses metamorphic transformations but allows differences from floating-point roundoff. Its reducer shrinks modules according to a caller-supplied interestingness test. These are useful tools, but the project's exact-bit acceptance predicate must be supplied separately. [SPIRV-Tools validation, fuzzing, and reduction](https://github.com/KhronosGroup/SPIRV-Tools/blob/main/README.md)

### Proposed initial pass policy

Do not declare a pass safe solely from its name. For each admitted pass, record the version, intended domain, relevant preconditions, resource/interface preservation policy, and regression fixture IDs. Save pre-pass and post-pass modules so a failure identifies the first responsible transformation.

| Candidate | Initial disposition | Required reasoning |
|---|---|---|
| Reuse an identical cached module | First priority. | Complete content/configuration key; validated artifact; compatible runtime interface. |
| Remove provably unreachable functions | Early experiment. | Include every entry point, exported symbol, generated callback, and relevant reflection consumer in the reachability model. |
| Local integer/value copy propagation | Early experiment. | Correct type semantics and no hidden effects or volatile/alias concerns. |
| Remove repeated component lookup | High-value targeted experiment. | Stable object/generation, same selection semantics, no mutation or lifecycle boundary. |
| General load elimination | Restricted. | Alias proof and intervening-write analysis; synchronization preserved. |
| Function inlining | Per-function budgeted trial. | No semantic change; inspect code expansion, driver compile cost, and runtime result. |
| Loop transformation or unrolling | Later isolated trial. | Same iteration count/order/termination, derivative and collective context preserved. |
| Cross-stage interface shrinking | Excluded initially. | Requires a separate whole-pipeline interface proof and host reflection audit. |
| FP reassociation, approximate arithmetic, half lowering | Excluded from exact profile. | Would require a different explicitly approved numerical contract. |

Even a transformation that only removes dead code can perturb a driver's compilation decisions. Keep the exact execution gate for every changed artifact rather than assuming that a structurally small diff implies unchanged output.

## 5. Slang offers useful architectural prior art

Slang sessions cache loaded modules and target binaries. Long-lived sessions avoid repeatedly rebuilding those artifacts. Preprocessor configurations partition that reuse; Slang recommends interfaces and generics for specialization rather than relying heavily on preprocessor variants. [Slang compilation API](https://docs.shader-slang.org/en/stable/compilation-api.html)

Slang can serialize checked modules and defer constants/types to link-time specialization, reusing frontend work. Its documented freshness mechanism checks source/options/version, but when a primary source is absent the standalone-binary path does not validate the stored content hash against matching compiler/options. A shipping system therefore needs its own explicit compatibility manifest. [Slang module precompilation and link-time specialization](https://shader-slang.org/slang/user-guide/link-time-specialization)

### Proposed lessons for GSharp

Adopt the separation of reusable semantic modules from entry-point specialization before considering a language/backend migration. A practical GSharp design could cache parsed and checked modules, stable symbol identities, effect summaries, dependency edges, and typed intermediate representation. Later stages select a reachable entry-point graph and lower it to the existing shader backend.

Changing one function body should invalidate its code generation and dependent summaries as necessary, not every unrelated module. Changing a public layout or signature should invalidate dependent consumers. Changing a runtime property value should usually update data; it should not rebuild shader code unless that value is intentionally part of a specialization key.

Make specialization explicit and bounded. Preserve an unspecialized correct path for live values, and distinguish editor-live properties from build-time constants. A scene value that happens to be constant in one snapshot is not automatically a compile-time constant.

Serialized IR is a build artifact, not a permanent ABI by accident. Include the compiler/schema version, target environment, imports, layout policy, and options in its key. Make stale artifacts rejectable, and keep human-readable diagnostics mapping back to GSharp source.

A prototype using Slang could evaluate module economics, generated SPIR-V size, and incremental rebuild behavior. It should remain an isolated backend experiment until layouts, intrinsics, FP behavior, resources, and all observable outputs are verified. Frontend reuse does not, by itself, remove the driver's final shader compilation cost. No full backend migration is justified by these sources alone.

## 6. Pipeline scheduling is separate from shader equivalence

Pipeline cache-control flags can request failure when compilation would be required, rather than allowing unexpected compilation in that call. The application still schedules work; this is not an automatic asynchronous compiler. [Vulkan pipeline creation cache control](https://docs.vulkan.org/refpages/latest/refpages/source/VK_EXT_pipeline_creation_cache_control.html)

Graphics pipeline libraries separate graphics pipeline construction and allow later optimized linking. Fast-linked pipelines can have different performance from optimized ones. This feature addresses graphics pipeline assembly and is not a general solution for compute shader compilation. [Graphics pipeline library design](https://docs.vulkan.org/features/latest/features/proposals/VK_EXT_graphics_pipeline_library.html)

For an exact-output workflow, preserve the complete pipeline configuration when moving work to a worker thread. Keep an existing correct pipeline active until its replacement is ready and compatible; do not silently render with missing effects or a lower-quality shader. Treat a switch between fast-linked and optimized implementations as an A/B validation case. Root-level research should determine whether these mechanisms address this engine's measured bottleneck before any implementation is prioritized.

## 7. Validation should find the first divergence

The following is an original proposed test strategy for this project. It has not been executed as part of this research.

### Establish a repeatable reference

Freeze scene assets, shader artifacts, dimensions, camera transforms, clock inputs, input replay, random seeds, simulation tick count, and pipeline state. Restore identical initial buffers before each run. Compare repeated reference runs before comparing reference with optimized output. If the reference is not repeatable, identify the source rather than hiding it behind a generous tolerance.

Not all state needs to be byte-compared indiscriminately. Compare defined observable fields and initialized attachment regions. Padding, intentionally unspecified bits, and unused buffer capacity need an explicit capture policy. A hash is meaningful only after that policy is fixed. Preserve signed-zero bits and NaN payloads when the stated contract or subsequent bit-level operations make them observable; do not silently canonicalize them to obtain a passing result.

### Capture more than the final screenshot

Use raw HDR color before tone mapping, depth, object/material IDs, important intermediate textures, and relevant simulation state. A display PNG can hide differences through clipping, conversion, quantization, and tone mapping. Also capture the final displayed output, since composition and presentation are user-visible.

For a mismatch, report attachment, frame/tick, pixel or element, component, old/new bit patterns, and the first differing intermediate stage. ULP and perceptual error metrics help triage the cause; they do not change an exact-match gate. Preserve the failing inputs and both shader modules.

### Include temporal replay

Run multi-frame replays for physics, particles, weather, explosions, ocean interactions, orbit motion, origin rebasing, and body transitions. One changed branch can alter future state even when the first image looks identical. Start both variants from the same saved state and compare checkpoints frequently enough to locate the first differing update.

Compare optimized and reference on each available target platform independently. Track relevant subgroup configuration, enabled extensions, precision modes, and resource formats. Do not call a small device sample a proof covering every driver.

### Build targeted compiler fixtures

The fixture suite should cover the optimizer's claimed domain rather than mechanically duplicate its implementation:

- FP cancellation, fused versus separate operations, signed zero, infinities, NaNs, subnormals, rounding ties, conversion boundaries, very large/small magnitudes, and branch thresholds.
- Origin-sector subtraction and residual reconstruction near Earth, distant planets, tiny moons, negative coordinates, sector boundaries, and paused/resumed motion.
- Mutable field reads separated by writes; aliasing resources; component removal/disable; generation changes; distinct render and main cameras.
- Implicit texture gradients and explicit derivatives near branch boundaries, helper invocations, alpha edges, and discard/demote paths, limited to valid source programs.
- Collective operations with changing active masks and supported subgroup configurations; shared-memory store/barrier/load patterns; atomics and ordered producer/consumer updates.
- Nested loops, early exits, bounded iteration guards, function calls with side effects, and mixed integer/float address calculations.
- Hot reload of a function body, signature, dependency, property, and resource layout, verifying which cached stages invalidate and whether stale output can be selected.

Undefined source programs must be diagnosed or excluded from correctness claims. They are useful robustness tests, but their outputs are not reliable semantic references.

### Reduce failures and fail closed

Keep a pass-by-pass path so a failing optimization can be disabled independently. Reduce a failing module or source while retaining the exact mismatch predicate and fixed input. A reducer's output must still be valid and exercise the same relevant runtime conditions.

Do not silently add a numerical tolerance or silently return an old build when optimization fails. During development, retain the known-correct variant and report why the candidate was rejected. Release acceptance should require a documented legality argument, valid artifacts, a passing fixture corpus, and an explicit scope of tested platforms.

## 8. Experiment matrix

Each experiment changes one variable, uses the same reference inputs, and reports both correctness and cost. Timing categories should separate frontend work, shader generation, SPIR-V processing, driver pipeline creation, and steady-state GPU execution. Improvements below measurement noise are not evidence for deployment.

| ID | Experiment and hypothesis | Required preserved properties | Reject when |
|---|---|---|---|
| E0 | Reuse existing checked/generated artifacts to remove repeated work. | Exact artifact and interface hashes; complete dependency keys. | A dependency/configuration edit can select stale code. |
| E1 | Emit only reachable helpers for an entry point. | All actual entry/export/callback roots; reflection and layouts. | Missing runtime entry, changed interface, or any output mismatch. |
| E2 | Capture repeated component selection once within a proven stable invocation region. | Camera/body/object identity and generation; mutable-read semantics. | Live edits, writes, enable changes, or different cameras are misobserved. |
| E3 | Reuse pure repeated values without changing arithmetic order. | Operand identity, type, FP controls, execution context. | New speculative evaluation or an exact output/state mismatch. |
| E4 | Budget inlining for one expensive helper family. | Call effects, control flow, arithmetic semantics. | Driver time, code size, register pressure, or GPU cost regresses materially. |
| E5 | Test a single loop-control policy on a small shader. | Same samples, order, exits, termination, derivative/collective context. | Any quality or behavior change, or compile/runtime regression. |
| E6 | Specialize an explicitly immutable build parameter. | Correct invalidation/key, live-property behavior, bounded variant count. | Variant explosion, stale values, or hot reload becomes incorrect. |
| E7 | Apply one pinned SPIRV-Tools pass at a time. | Valid module, interfaces, effects, exact captured outputs/state. | First validator, reflection, execution, or performance failure. |
| E8 | Prototype reusable typed modules with existing lowering. | Existing emitted behavior and source diagnostics. | Broad invalidation remains, compatibility fails, or benefit is unmeasured. |
| E9 | Schedule identical pipeline creation outside the frame-critical path. | Resource lifetime, full pipeline key, compatible replacement, synchronization. | Missing effect, stale replacement, race, or unacceptable resource pressure. |
| E10 | Isolated Slang backend prototype for representative kernels. | Layouts, intrinsics, numerics, camera semantics, all observables. | Any unaccounted difference; no automatic migration from a partial pass. |

Use a small representative corpus first: a trivial fixed-value kernel, a component-heavy kernel, a terrain/material ray kernel, the atmosphere path, a particle simulation kernel, and a solar-system precision kernel. Expand only after the legality model and failure reporting work. The full island replay is the integration gate, not the first debugging tool.

## 9. Proposed evidence manifest

Every accepted candidate should carry: source/import/asset hashes; compiler and IR schema versions; frontend and backend options; target environment; exact pass list; entry-point and resource-layout signatures; FP modes and decorations; shader hashes; specialization values; device/driver identifiers; enabled Vulkan features; replay inputs; raw-output hashes; first-difference diagnostics if any; and separately reported compile/runtime measurements.

Archive the original module beside the candidate and retain one-command replay instructions. A future compiler or driver update reruns the relevant evidence instead of inheriting an old exactness claim automatically.

## 10. Recommended implementation order

1. Make reference capture, dependency manifests, and stage timing trustworthy.
2. Improve cache granularity and avoid regenerating unchanged artifacts.
3. Add a typed effect/alias model and stable entry-point reachability.
4. Trial narrowly scoped value/lookup reuse with complete differential evidence.
5. Evaluate explicit SPIR-V passes, inlining, and loop policies individually.
6. Consider module-specialization architecture and alternative backends only after measured evidence shows the remaining bottleneck warrants them.

This order gives early opportunities to reduce compilation work while retaining a precise account of what changed. The success criterion is faster builds or execution with demonstrated preservation of the game's output and behavior; smaller generated text or fewer instructions alone is not sufficient.
