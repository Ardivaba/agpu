# GSharp frontend, lowering, and shader specialization audit

Read-only audit, 2 November 2026. Repository: `C:\Users\Shadow\Desktop\workspace\sbox-public`; source checkpoint: `8ee5efda796f181961c96d1385b6c7c34b1ade0d`. This audit did not edit project/compiler code, execute a compiler, launch a player, or run GPU measurements. Line anchors below refer to this checkpoint and may move after later edits.

## Finding and evidence standard

GSharp currently translates Roslyn operations directly into GLSL text. It has a function call graph, component binding information, and useful legality checks, but no typed optimization intermediate representation (IR), value propagation framework, or complete side-effect model. That makes generic, bounded partial evaluation and finer shader-stage reachability credible development directions. It does **not** establish a measured compilation speedup.

The first optimizations should remove code that cannot execute for a particular entry point while retaining the exact calculations that can execute. They should apply to any GSharp project: no compiler checks for `Ocean`, Earth, an island scene, a particular body count, or the current camera position.

Evidence labels used here:

- **Observed:** directly established by source inspection or the named historical artifact. This is not a timing claim.
- **Proven under stated guards:** the transformation follows from language/data-flow facts, provided its listed preconditions are enforced. Proposed implementation and emitted output still need tests.
- **Needs guards:** plausible, but a compiler must establish additional effects, aliasing, stage, or state invariants before applying it.
- **Hypothesis:** a possible performance benefit that requires independent measurement. Source size alone cannot quantify it.

## 1. Current pipeline and exact insertion points

Paths in this section are relative to the repository root.

| Area | Source anchor | Observed behavior and implication |
|---|---|---|
| Project input | `tools/gsharp/GSharp.Compiler/Project.cs:51`, `:195` | Loads sorted `.gs`/`.glsl` sources; the project hash covers the complete input set and supporting inputs. An edit is currently a project-level compilation input change, even when it affects one method. |
| Roslyn frontend | `tools/gsharp/GSharp.Compiler/Compiler.cs:66` | Parses source trees, creates a C# compilation, checks diagnostics, then runs the translator. Cached metadata references help repeated server calls, but this path constructs source trees and a compilation for the request. It does not first generate .NET IL. |
| Component translation | `tools/gsharp/GSharp.Compiler/Translator.cs:117` | Builds a separate `Unit` for each concrete component, sequentially. Shared methods can appear in several generated component units. |
| Current function representation | `tools/gsharp/GSharp.Compiler/Translator.cs:38`, `:46`, `:48` | `FuncKey` identifies symbol/mode/remote type/optional variant. `Func` stores GLSL header/body text, call edges and legality metadata. `GLine` stores source location plus text. These are not a typed expression/control-flow IR. |
| Function emission | `tools/gsharp/GSharp.Compiler/FuncEmitter.cs:54` | Obtains Roslyn operations and immediately emits GLSL expressions/statements. A typed lowering layer would fit between those operations and text serialization. |
| Function discovery | `tools/gsharp/GSharp.Compiler/Unit.cs:72`, `:610` | Builds roots, drains a function-request queue, runs rules and graph marking, then serializes output. `Request` is the natural bounded clone/reachability integration point. |
| Ordinary call keys | `tools/gsharp/GSharp.Compiler/FuncEmitter.Calls.cs:45`, `:68`, `:91`, `:101` | Ordinary calls request a function using method/receiver mode/type, without constant argument values. The existing `Variant` key is used for generated helpers (`Unit.cs:743`); it is not current argument specialization. |
| Existing constant handling | `tools/gsharp/GSharp.Compiler/FuncEmitter.Expressions.cs:14` | Uses Roslyn `ConstantValue` for compile-time C# expressions. It does not propagate a literal argument through the called method or propagate arbitrary local/record values. |
| Branch lowering | `tools/gsharp/GSharp.Compiler/FuncEmitter.Statements.cs:124`, `:144` | Locals become declarations and `If` emits both arms. Even a known condition can leave both bodies and their callees in the emitted call graph. |
| Existing stage pruning | `tools/gsharp/GSharp.Compiler/Unit.cs:529` | `MarkComputeOnly` separates graphics reachability from compute-only code, and tracks audio reachability. All mesh, traced, and screen draw roots contribute to one graphics set. Per-vertex/per-fragment/per-shadow/per-entry reachability would be a refinement of existing machinery. |
| Legality checks | `tools/gsharp/GSharp.Compiler/Rules.cs:9`; `FuncEmitter.cs:106`; `FuncEmitter.Expressions.cs:917` | Checks recursion, writes/messages/UI/kernel restrictions. `Mutates` is a local struct receiver decision; recorded writes are not a general alias/resource dependency model. These checks are useful foundations, not proof that every unmarked function is pure. |

The native boundary matters to any frontend proposal:

- `src/components/comp_codegen.c:56` assembles shared component declarations. Around `:140` it supplies render/stage macros, including vertex, mesh fragment, mesh shadow and screen modes. Finer pruning should use the native program's actual stage/entry identity, rather than inventing a conflicting set of categories in GSharp.
- `src/core/compile.c:174` compiles generated GLSL with glslang to SPIR-V. Its cache key includes cache version, command options, stage and expanded source (`:183`). The separate HLSL/DXC route is not a GSharp GLSL-to-HLSL round trip.
- `src/components/comp_gsharp.c:416` prepares the native GSharp input/cache path; compiler stamps are checked around `:452`. New optimization modes, pass versions and specialization policies must participate in relevant cache identities and manifests. A cache hit from an older code generator cannot silently stand in for validation of a new one.
- Native shared schema expansion can change shader source hashes after an unrelated component field change. Finer function pruning does not by itself fix schema-wide textual invalidation or driver pipeline caching.

## 2. Heavy current call graphs: examples, not special compiler rules

The previous Desktop report, `C:\Users\Shadow\Desktop\Solar System Research\compile-cost-review.md`, was reviewed. It traced generated source in `tests/out/solar-system-work/compiled-production` before the vegetation field-name repair, with a `43a93e57a` comparison context. Its numbers are historical source reachability, not current compiled instruction counts or driver timings:

| Historical entry | Reachable functions | Reachable source characters |
|---|---:|---:|
| `Ocean.SeaPixel` | 218 | 97,598 |
| `Ocean.SeaVertex` | 101 | 38,249 |
| `Ocean.DrawFarOcean` | 142 | 64,075 |
| `Terrain.DrawGround` | 254 | 123,752 |
| `PlanetTerrainPatch.GroundPixel` | 200 | 97,483 |
| `PlanetTerrainPatch.GroundVertex` | 59 | 25,770 |

Those numbers support investigating reachable-code breadth. They do not establish a percentage improvement, explain all driver cost, or provide an exact baseline for today's sources. Older warm-cache variants lack later prepared-frame/fog changes and are unsuitable for a claimed matched comparison.

### Literal specialization opportunities already present

1. `examples/island-gs/Code/PlanetGeography.gs:316` calls `SampleBody(..., false)` from `SampleOrbitalOn`; `SampleOn` calls it with `true` at `:313`. The false variant can omit the active-cache conditional path. The true variant must still evaluate all cache validity conditions. **Proven under guards:** preserve argument evaluation, output and source validation; specialize only this immutable value parameter. This is an excellent generic bool-parameter test case. Never substitute the active cache into the false variant: orbital sampling intentionally avoids that cache across body handoff.
2. `Terrain.gs:268` calls `ShadeMaterialIn(..., false, 1f, 1f)`; the definition is `TerrainMaterial.gs:286`. A bool-specialized material function can eliminate the underwater branch where unreachable. The float literals can be passed through exactly; they do not automatically authorize algebraic reassociation or replacing all arithmetic involving one. **Proven under guards** for branch selection, not blanket floating-point simplification.
3. `Ocean.gs:170` defines `CanonicalHeight(..., int iterations, out float foam)`; call sites at `:228` and `:243` pass 2 and 1. Bounded integer specialization exposes the exact loop bound. Keep the loop and sample sequence initially: automatic unrolling may enlarge generated code and driver work. **Proven under guards:** preserve `out` behavior, the number/order of samples, and argument side effects. Compile-time benefit is a **hypothesis**.

These examples need no scene interpretation and should be handled by the same compiler mechanism that benefits any material, kernel or gameplay helper with literal parameters.

### Immutable query facts and runtime guards

`PlanetGeographyQuery` (`PlanetGeography.gs:4`) carries a per-query snapshot including owner, radius, seed, kind, height limit, home status and cache status. `PrepareQuery` at `:268` derives it; `SampleChartIn` at `:285` selects cached/virtual geography. `VirtualBodyMap` at `:248` dispatches between Earth geography, a rocky fallback and no terrain. The rocky path uses four `RockCell` evaluations, with each `RockField` (`:117`) containing sixteen crater iterations.

The ocean rendering entries have restrictions that a sufficiently capable compiler could exploit:

- `Ocean.Supported` (`Ocean.gs:35`) accepts an invalid active body or a body with `HasOcean`; `PlanetBody.HasOcean` (`PlanetBody.gs:88`) is `Kind == 0`.
- `DrawFarOcean` (`Ocean.gs:477`) and `SeaVertex` (`:538`) explicitly exit when unsupported. `SeaPixel` (`:569`) discards unsupported fragments.
- `PrepareFrame` (`Ocean.gs:121`) creates an `OceanFrame` with a geography query. `SeabedHeightIn` (`:195`) and `Displaced` (`:506`) then reach generic geography from that snapshot.

**Needs guards:** carrying the entry fact into the query requires proving that the guard and later query refer to the same body, and that intervening calls cannot change the observed data. The invalid-body branch needs its own default facts. A compiler must not infer this merely because two expressions have the same source spelling. For `SeaPixel`, it must also know that discard terminates this fragment path; that is not a universal property of the API in every shader stage. Public ocean helpers may be called without these guards and retain their generic behavior.

The authored terrain checks `PlanetSpace.IsHome`, which is independent of `PlanetBody.Kind`. A home body is not universally an ocean/Earth body in arbitrary scenes. Specializing all home terrain to Kind 0 would bake a project assumption into the compiler and is unsafe without an explicit validated authoring contract. The generic optimizer should preserve the unknown-kind fallback.

`PlanetTerrainPatch.FrameIn` (`PlanetTerrainPatch.gs:27`, guard at `:37`) requires a surface and minimum radius. Its possible kinds still include Earth and rocky/cloud-covered solid worlds. A proved kind range can exclude stars/gas giants while preserving every solid-world case. It cannot justify an Earth-only shader.

### Fog, orbital blending, and sample identity

`Weather.gs:321`/`:327` (`Fog`/`FogIn`) reach `PlanetSky.BodyAir` (`PlanetSky.gs:23`), while `PlanetSky.BlendSurface` (`:65`) reaches `PlanetBodiesDraw.OrbitalColor` (`PlanetBodiesDraw.gs:107`) and generic body materials (`:64`). Their shared dispatches are a source of broad call graphs. Constant/tag propagation could prune them where caller facts establish a narrower body set; the generic versions remain available elsewhere.

There are important non-interchangeable inputs:

- Fog uses `Render.CameraPosition` for the rendered view and `Camera.Main.WorldPosition` for marine-eye density. Auxiliary/editor cameras can make them different. Common-subexpression analysis must not conflate the two.
- Dynamic sunlight is point-dependent. Preparing the same Sun center/availability once can remove repeated lookup, but replacing per-point direction with observer direction changes lighting and parallax.
- `Ocean.SeaPixel` (`Ocean.gs:594`–`:596`) evaluates displacement at three different coordinates to derive a normal. Those are not duplicate samples. Geography normal routines similarly use distinct offsets.
- `PlanetSky.AirIn` (`PlanetSky.gs:156`) and `BodyAir` deliberately retain their eight atmosphere samples and continuous transition behavior. Reducing samples, changing density math, shortening march loops, changing mip selection, or replacing texture/normal details is outside output-preserving compilation optimization.
- The ocean cascade kernel (`Ocean.gs:65`) uses shared storage, a barrier, and ordered wave accumulation. A plain function call graph cannot prove legal motion of those operations or authorize reassociating its sum.

The number of planet instances is not a shader-variant count. `Scene.All<T>` lowering (`FuncEmitter.Statements.cs:219`) iterates per concrete component type with runtime instance counts and binds direct receivers where known. Thirty-two body instances do not automatically generate thirty-two material variants. A specializer must avoid creating that new problem by cloning for each entity, radius, seed or position.

## 3. Reusable implementation design

### Stage A: analysis and low-risk structural work

An analysis-only cost manifest is a good first change: per component/entry/stage, emit reachable methods, source spans, callees, effect classifications, literal-argument opportunities, source byte counts and clone decisions. Include pass/version/source hashes. This provides a reproducible explanation of code growth without changing shader behavior. It is not a replacement for driver timing.

Next, implement bounded literal bool/int/enum specialization at `FuncEmitter.Calls`/`Unit.Request`, paired with constant-branch removal before dead callees are requested. Scope the first pass to immutable by-value parameters and operations whose current semantics are completely represented. Keep argument evaluation at the call site even if the specialized callee no longer needs its result. Do not silently discard an argument expression that has a write, message, texture dependence or unknown effect.

Retain an unspecialized function whenever another call needs it. Memoize clones deterministically by symbol, receiver mode/concrete type, typed constant values, and any genuine stage dependency. Exact floating-point bits matter if float constants later enter keys; equality by a tolerance is invalid. Use a hard clone budget and growth budget, with a conservative fallback to the original function. Example experimental limits such as four clones per method or 1.5 times unit growth are policy proposals to tune, not measured optima.

**Classification:** branch removal after a genuinely known bool is **proven under guards**. Lowering time, glslang time and pipeline-time improvements are **hypotheses**. Cloning can increase all three if used indiscriminately.

### Stage B: typed IR and immutable record propagation

Introduce typed IR after Roslyn binding and GPU-language validation, before GLSL serialization. Retain source spans and a selectable legacy backend while bringing up tests. It need not initially be a complete optimizing compiler: a control-flow graph, typed values and explicit effects are enough to support useful constant propagation and conservative dead-code elimination.

Minimum information needed for this project and reusable GPU code:

| IR information | Why it is required |
|---|---|
| Exact types, widths and intrinsic identities | Preserve float/int semantics, overloads, casts, signedness and exact operation choice. |
| Structured branches/loops or explicit control-flow edges | Propagate facts only along paths where they hold; merge facts conservatively. |
| Value identity and immutable struct fields | Carry query tags through helpers without repeatedly rediscovering scene reads. |
| Receiver identity and validity | Distinguish own-instance, known concrete remote instance and dynamic entity dispatch. |
| Reads/writes, aliasing and sequencing | Preserve component/storage access, `ref`/`out`, array bounds behavior and call argument effects. |
| Stage and control-context requirements | Track derivatives, implicit texture LOD, discard, barriers, subgroup/workgroup operations and stage-only APIs. |
| Resource identity and binding metadata | Prune code without changing descriptor/storage layouts or resource meaning. |
| Source locations and validation graph | Keep diagnostics stable and understandable after specialization. |

A local record can be scalar-replaced only while its fields remain value facts: no escaping `ref`, mutable alias or intervening effect that invalidates the assumed state. State-derived values may be frozen for one invocation after an explicit read; this does not authorize freezing their source properties across frames or shader dispatches. `PlanetGeographyQuery` is a motivating example, not a privileged type name.

Unknown `[Glsl]` templates, `[GlslBuiltins]` calls, included raw GLSL and interoperability helpers must be conservative effect barriers until their semantics are declared/audited. A GLSL template can duplicate argument placeholders (`FuncEmitter.Expressions.cs:413`); lowering must preserve actual evaluation behavior and must not infer purity from a method-looking API. Function-level `Writes`/`Sends` lists alone are insufficient.

**Classification:** propagation of immutable local data is **proven under guards**; propagation through component reads, opaque intrinsics, `ref`/`out` or scene state **needs guards**. Broad interprocedural specialization belongs after the effect model, not before it.

### Stage C: narrower native shader inputs

Extend the existing `MarkComputeOnly` graph to exact entry/stage masks. Emit only reachable functions and transitively required structs/constants/helpers for the requested native program, or guard those definitions with the existing stage identities. Preserve exported callbacks/dispatchers and inspect native assembler references before removing any apparent root. Vertex/fragment/shadow/screen/trace programs can share an implementation yet have different reachable code.

Do not change component buffer layout, field offsets, descriptor indices, schema registration or message IDs while pruning functions. Shader ABI pruning is a different project with a larger compatibility surface. Opaque include dependencies may initially remain unpruned.

**Classification:** eliminating unreferenced definitions is **proven under guards** once all roots/dependencies are known. Whether a driver already eliminates them cheaply, or whether this materially cuts its expensive optimization phase, remains a **hypothesis**.

### Later options, conditional on evidence

- Incremental Roslyn trees/compilations and cached semantic dependency results could reduce frontend work. Current frontend reparsing is observed; a significant contribution to an hour-long launch is not established by this audit.
- Per-component translation could be parallelized after isolating diagnostics and proving shared symbol/cache access safe. `Translator` currently owns mutable diagnostic collections. Launching `Unit.Build` concurrently without that refactor is unsafe. More parallel frontend work may simply compete with glslang/driver tasks.
- Runtime-selected structural variants could specialize a material family where compile-time facts cannot. They need guards, an always-correct generic fallback, variant caps, property/hot-reload invalidation and full cache identity. They may increase total cold-start time and should not be the first solution.
- Prepared resource/scene lookups can improve runtime as well as code generation, but need a validated stability interval. Never cache planet selection, Sun position, weather or body properties indefinitely because they happened to be unchanged during a capture.

## 4. Correctness gates before claiming preserved output

Preserving mathematical intent is weaker than preserving emitted GPU behavior. Start with transformations that leave surviving arithmetic and resource accesses in the same order. Avoid reassociation, approximate transcendental functions, different normalization, FMA-policy changes, automatic reduction reordering, or universal identities such as `x * 0 = 0` that fail for non-finite values/signed zero. Preserve existing intrinsic choices; for example the emitter's floating remainder uses truncation semantics, not GLSL floor-based `mod` (`FuncEmitter.Expressions.cs`, `Binary`).

Even structurally equivalent source can change downstream compiler decisions. For a strict same-device/same-driver output claim, compare actual outputs, including HDR color before tone mapping, depth, entity/material IDs, and state buffers where relevant. Bit equality is the strongest gate for unchanged operations; where the existing pipeline is nondeterministic, document and justify the smallest necessary numerical tolerance rather than calling a perceptual match exact. No such new comparison was run for this audit.

Required focused cases include:

1. Literal branch specialization with side-effecting arguments, nested calls, local functions and multiple callers needing different/default variants.
2. `ref`/`out` aliasing, dynamic array bounds, invalid component references and polymorphic remote dispatch.
3. Two bodies of the same component type with different kinds/properties; edited properties, enable/disable, body handoff and multiple independent planets.
4. Derivatives and implicit-LOD textures inside varying branches; discard and early-return differences between shader stages.
5. Shared memory, barriers, atomics and lane-dependent control flow; verify actual storage outputs, not only render screenshots.
6. Separate render/main cameras; flat and rolled views, atmosphere entry/exit and original island preservation.
7. Clone budgets, recursive-call diagnostics, deterministic output and cache invalidation after pass/options changes.
8. Macro/name hygiene through nested structs, constructors, assignments, `with`, and remote members.

Keep semantic validation separate from optimized reachability. A removed branch must not accidentally make unsupported GPU APIs or forbidden writes legal if the language's current validation would reject them. Conversely, compiler diagnostics should not depend on a driver later pruning code. Define that contract before implementing early branch omission.

## 5. Prerequisite: reliable generated identifiers

The historical vegetation failure is a concrete correctness issue relevant to richer prepared records. `src/components/comp_codegen.c:238` emits bare own-field macros such as `#define Kind ...`. The preprocessor also expands a `Kind` token after `.`. `Unit.StructName` (`Unit.cs:687`) and member accesses (`FuncEmitter.Expressions.cs:147`, `:169`) currently use `Symbols.Safe(memberName)` rather than a shared collision-proof symbol map.

The narrow project repair renamed the colliding vegetation property. The reusable solution is hygienic names for user struct fields and all corresponding reads/writes/constructors/initializers/`with` expressions, or removing bare macros from the generated-GSharp interface with an explicit native contract. Audit engine-reserved names as well as current component fields. Preserve external schema property names unless a separate migration is intended.

This is **observed** as a real assembled-GLSL failure mode; the proposed generic repair still needs tests. GSharp semantic output alone will not catch it. Include native assembled GLSL/SPIR-V preflight before a costly driver warmup. The repository already has a CPU precompile route (`src/components/comp_module.c:2876`, `comp_precompile`); it does not require a new GPU validation mechanism.

## 6. Measurement and suggested implementation order

Record frontend parse/bind/diagnostics, GSharp lowering/emission, assembled-source generation, glslang/SPIR-V creation, driver pipeline creation, warm-cache load and gameplay GPU timing separately. Include source revision, generated-source hash, shader entry/stage, optimization settings, GPU/driver, cache state and whether work ran concurrently. Reachable source characters are useful diagnostic metadata, not an estimator with a fixed milliseconds-per-character conversion.

Use isolated baseline/candidate cache directories and an exact frozen source baseline. Keep the user's working warm cache intact. Compare both cold total completion time and subsequent launches; an optimization that creates many more variants can improve one pipeline yet worsen the complete launch. Runtime checks must include worst ground views, ocean/terrain transitions and space so that compile improvements do not hide a GPU-frame regression.

Recommended sequence:

1. Add analysis manifests and stage-specific timing attribution; establish an exact baseline.
2. Repair generic identifier hygiene and use the existing assembled-shader preflight before expensive driver work.
3. Implement bounded literal bool/int specialization plus constant branch pruning, with the unspecialized path retained and semantic validation unchanged.
4. Refine entry/stage reachability and dependency emission while keeping the shader ABI fixed.
5. Introduce typed value/effect IR and conservative immutable-record propagation; use the existing geography/fog examples as regression workloads alongside unrelated generic fixtures.
6. Evaluate prepared resource reads, incremental frontend reuse and parallel translation only against the measured stage bottlenecks.
7. Consider guarded runtime variants only if remaining measured costs justify the additional compilation and invalidation machinery.

No proposed speedup or exact-output guarantee is claimed as implemented or verified here. The practical opportunity is to make the compiler understand facts already expressed by ordinary GSharp programs, then prove and measure the resulting smaller shader inputs without changing the scene's visual algorithms.
