# Adding a HUD invalidated unrelated driver pipelines

Read-only investigation, 2026-11-02. No live files, binaries or player processes changed by this reviewer. Compared the old25-component staged project with the production26-component HUD project and actual old/new cached SPIR-V.

## Confirmed cause

Component types are sorted alphabetically (`comp_parse.c:1314,1358`). Their ordinal is embedded directly in generated GLSL:

- `SG_COMPTYPE_T = t` and `T_Find(entity) -> sgCompFind(t, entity)`.
- Table references use `4 + 4*t + k` (`comp_codegen.c:23,68-108`).
- Message IDs encode `(t <<16) | methodId`; sender ordering also includes the type ID.

The only added type is SolarHud. Its alphabetical insertion shifts:

| Type | Old ID | With SolarHud | Old instance-table index | New index |
|---|---:|---:|---:|---:|
| SolarSystem |21|22|88|92|
| Terrain |22|23|92|96|
| WalkableDeck |23|24|96|100|
| Weather |24|25|100|104|

Grass and IslandPlayer keep their own IDs, but their shaders read the shifted components. Therefore the emitted executable constants really change. This is not just a different source hash or unused debug metadata.

The four-uvec4 global header is fixed. `sg_comp_table[]` is an unsized buffer array (`shaders/components/sgpu_components.glsl:31`); increasing the total number of types does not change its declared layout. `SG_COMP_TYPE_COUNT` is used only in the generated message-link program's bounds checks (`comp_codegen.c:1115-1116`), not the ordinary heavy shader accessors. The component table allocation grows by one64-byte row, but that does not itself require new ordinary shader code.

## Actual cached SPIR-V evidence

Cache: `tests/out/solar-system-work/cache`.

| Shader | Old cache key | HUD cache key | Old/new bytes | Function count |
|---|---|---|---|---|
| Grass.BuildBlades |17724132652c2023|82e45b5fe68f102d|108256 /108272|126 /126|
| IslandPlayer.OnFixedUpdate |2e51cc39456e56b2|1918bb8e4fd99e25|193852 /193868|197 /197|

Both add one16-byte OpConstant and increase the SPIR-V ID bound by1. Parsing the actual instructions shows Grass's Terrain_Buf/Count index92 becomes96; Weather_Buf/Count100 becomes104; Terrain_Find's type22 becomes23; Weather_Find24 becomes25. IslandPlayer's SolarSystem_Buf/Count index88 becomes92. The new unsigned25 constant also shifts subsequent result IDs, explaining the large bytewise diff despite a tiny source-semantic change.

Observed existing logs: Grass pipeline creation0.902ms warm versus880.338ms after insertion; IslandPlayer6.167ms warm versus21898.916ms after insertion. These are concrete per-pipeline observations from standalone-fixed.stderr.log and standalone-hud.stderr.log, not general performance guarantees.

## Immediate project workaround verified

Rename the new component class/type SolarHud to **WorldNavigationHud**. This sorts after Weather. Exact comparison of the old manifest with the renamed new manifest confirms every old25 type keeps the same index; the new HUD becomes index25. Static helpers SolarHudCatalog and RinggateHud do not derive GpuComponent and are not native component types, so they can keep their names. Rename scene/generator/test type references consistently.

This restores the old heavy shaders' used table constants. The subsequent launch showed that it does **not** restore driver-cache reuse by itself: an unused global type constant remains in SPIR-V. See the follow-up below. It also changes the full source hash, so CPU GLSL-to-SPIR-V compilation remains necessary.

Renaming is a pragmatic launch workaround, not a durable engine contract: adding a future alphabetically earlier component would repeat the problem.

## Minimal durable engine direction

1. **Persist append-only component type IDs per project/build.** Initialize the registry with the project's current ordering; assign newly introduced names at the end. Preserve tombstones when types are removed, so surviving IDs never shift. Use these slots consistently for generated accessors, runtime table rows, message/sender tags, lookup metadata and snapshot/network identity. Existing execution order is separately sorted by `[Order]` then name (`compute_order`), so stable storage IDs need not alter gameplay scheduling.
2. The registry must be a reproducible project-owned/build-packaged artifact shared by editor, native player, web export, caches and network peers. A local unversioned warm-cache-only map is not enough: two machines could assign different IDs and silently misinterpret component snapshots or RPCs. Missing/incompatible registries should require an explicit cache/schema epoch migration. Current16-bit message type packing and any fixed-capacity renderer paths must remain validated; tombstones count toward ID capacity, not live draw count.
3. **Do not emit unused global type constants into every SPIR-V module.** Emit `SG_COMPTYPE_T` as preprocessor defines instead of `const uint` declarations, or prune unused type declarations before compiling. The appended type introduces an otherwise unused constant and shifts result IDs, even with stable type slots. This is independently required for byte stability; see the measured follow-up below.
4. **Emit/cache only the shared component declarations each shader actually depends on.** Currently every prefix contains every component schema; `core/compile.c:183-186` hashes the entire expanded source. Thus even an appended unrelated type or renamed unrelated property invalidates all SPIR-V source-cache keys, though the driver may reuse identical bytecode after unused constants are eliminated. Dependency-scoped shared GLSL (root type plus referenced concrete types, with transitive helper dependencies) would prevent this CPU compilation too. Message-link/schema-dependent aggregate shaders are legitimately invalidated. Keep a conservative fallback for handwritten GLSL whose dependencies cannot be established.

Stable IDs and removal of unused global type constants are both necessary for the observed executable-byte stability. Dependency-scoped source emission addresses the remaining broad front-end cache misses. Do not replace stable table slots with a per-field runtime hash-table search: that would add work inside hot fragment/compute code unnecessarily. A relocation-table design is another option, but it changes every accessor and should be evaluated separately.

## Focused acceptance checks for a future engine change

- Compile a project, add an unrelated component whose name sorts first/middle/last, and confirm unchanged shaders' SPIR-V bytes and pipeline cache keys stay stable.
- Remove/re-add/rename a type; verify survivor slots stay fixed and removed messages/queries cannot alias a new type.
- Change `[Order]` and confirm scheduling changes while storage IDs remain stable.
- Verify messages, RPC routing, snapshots, predicted merges, hot reload, empty/tombstoned slots and shipped cache-only startup.
- Test clean checkout/export and two independent machines produce the same registry; reject mismatched network schema rather than relying only on matching record sizes/counts.
- Verify changing an actually referenced field or method still invalidates all affected programs; dependency pruning must not create stale shaders.

No engine implementation was made in this review.

## Follow-up: renamed launch still recompiles because of one unused constant

Root launched WorldNavigationHud in production as PID5484 at16:55UTC. Read-only inspection of `standalone-hud-stable.stderr.log` and its cached SPIR-V found:

- Old BioTide.OnUpdate: key `c2076c0e550afa35`,149240 bytes.
- Renamed-HUD BioTide.OnUpdate: key `dbea564d6205ba0d`,149256 bytes.
- Both contain181 functions. Used Weather_Buf/Find constants are restored to100/24; Terrain_Buf/Find to92/22.
- The only new scalar constant value/type is unsigned25, ID5606. Its instruction is `OpConstant [type6, result5606, literal25]` at word12583. Scanning the entire module finds exactly one occurrence of ID5606: its definition. There are zero uses.
- The source is native `comp_shared_glsl`'s unconditional `const uint SG_COMPTYPE_WorldNavigationHud = 25u;`. Default glslang emission retains this unused global, adds16 bytes and shifts later result IDs. This explains why preserving the table indices alone did not restore cached driver pipelines.
- Actual renamed-launch pipeline times confirm misses: IslandPlayer.OnFixedUpdate21597ms, IslandShip.OnFixedUpdate41654ms, and BioTide.OnUpdate9530ms, close to their prior cold timings.

The minimal additional future engine correction is to emit type IDs as preprocessor defines, which generate constants only when referenced, rather than unconditional GLSL global const variables. Unused-type dependency pruning is a broader alternative. Neither change was implemented and the running launch was not interrupted.

At the subsequent read-only snapshot,44 pipelines had completed through PlanetGeography.BoundSlopes. The major outstanding pipelines, based on the last cold runs, were PlanetTerrain.OnRenderPixel156.2s, Terrain.OnRenderPixel315.3s, Ocean mesh-forward352.9s, PlanetTerrainPatch mesh-forward129.2s, grass forward/shadow35.0/39.8s, and Prop forward34.4s. Known pending cold times summed to18.4 minutes, before the new HUD and cases absent from the initially failed vegetation run. An18-22 minute remaining estimate was therefore qualified on similar cold timings continuing; it is not a completion guarantee or a benchmark of future cache improvements.

## 2026-11-03: focused constant-emission fix

The same defect recurred when `WorldSunLens` was appended to the 28-component lighting scene. All existing type IDs and layouts stayed unchanged. Eleven generated component modules differed only in correct, file-local `#line` metadata after two lines were inserted into Weather and Sky; only Weather's screen callback and the new lens component changed executable source. The source mapper uses Roslyn's `GetMappedLineSpan`, so this was not a concatenated-file offset defect.

CPU-only compilation of the complete frozen lighting and lens scenes through the current native compiler measured:

| Comparison | Existing programs | Identical SPIR-V binaries |
|---|---:|---:|
| Original generator: lighting to appended lens | 106 | 5 |
| Type-ID macro only: lighting to appended lens | 106 | 105 |
| Type-ID and buffer-length macros: lighting to appended lens | 106 | 105 |
| Original lighting generator to both-macro lighting generator, first rollout | 106 | 1 |

With the fix, the only changed existing program is `Weather.Screen`, which now calls the lens effect; `WorldSunLens.OnUpdate` is new. Ocean, terrain, player, ship and grass programs are byte-identical across the lens addition. Under the original generator, IslandPlayer's two events, IslandShip.OnFixedUpdate and Grass.DrawPixel0 each gained exactly 16 bytes and one result ID with unchanged function counts. They have no `OpLine` instructions. Stripping debug instructions does not restore equality; the unused constant is part of the SPIR-V instruction stream.

The implementation changes two generated declarations in `comp_shared_glsl`: `SG_COMPTYPE_T` and `T_Buffer_Length` are now macros expanding to the same unsigned integer literals. This prevents unused globals from entering SPIR-V. It does not change type ordering, table indices, message encodings, buffer layout or accessor formulas, and adds no runtime lookup or optimization pass.

The small regression in `tests/componentcache` appends an unused component containing a buffer of unique length 1009. The original generator and a type-ID-only fix both changed all four existing ordinary programs. The two-declaration fix preserves all four exactly, including a program that reads a used type ID and buffer length, a buffer initializer and a message dispatcher. The aggregate message-link program correctly changes its component-count bounds check. CPU compilation and the optional `--gpu` mode both passed on 2026-11-03 using the isolated cache-stable native build. Both eight-frame scenes returned type ID 1, buffer length 17, tail value 9 and delivered message total 7, with zero Vulkan validation errors. The tested DLL SHA-256 is `271dfa8da73534f978160307cb9ee77e4bcfba6c0c2f9fd88d831fb20765f2ca`; GPU acceptance is recorded in `tests/out/componentcache/results.json`.

Limits remain explicit. Shared schema text and imported source positions still change 105 of 106 source-cache keys, so the GLSL front end still recompiles these modules. Driver-cache reuse is enabled by identical resulting bytes, but this experiment does not measure launch time or guarantee a particular driver's caching policy. The first rollout removes already-existing unused constants and changes 105 of 106 baseline binaries, requiring a one-time warmup. Alphabetically inserting a type before existing types can still change their IDs; this patch does not implement a stable-ID registry.

Reproducible audit artifacts are under `tests/out/lens-cache-audit`: `compile-report.json`, `macro-compile-report.json`, `macro-rollout.json`, and the stock/type-only/both-macro fixture reports. These are ignored local results; the durable regression and instructions are tracked under `tests/componentcache`.

The first full-scene rollout through this native build completed on 2026-11-03: the frozen staggered-lens scene at zero flare strength took 1,323.3 seconds end to end, including compilation and 480 rendered frames at 1600-by-900. The Earth island capture was visually reviewed and reported zero Vulkan validation errors. Its warmed frame median was 27.890 ms (p95 30.375 ms), so this cache fix is not a gameplay-performance improvement or a 120-FPS result. Evidence is in `tests/out/terrain-refinement/cache-stable-baseline/`. The verified player/DLL and matching PDBs were then installed to `build`; the old installed set is retained under `tests/out/terrain-refinement/installed-before-cache-stable`. These local binaries are not committed.

## 2026-11-04: stable ids and dependency-scoped sources implemented

Measured CPU-only on a copy of `examples/island-gs` (126 programs, 33 types) with `node tests/invalidation/run.mjs`: each edit starts from the pristine project, compiles into the same SPIR-V cache and is compared per program with the baseline. "SPIR-V" = programs whose bytes changed (driver pipelines to rebuild); "source" = programs whose cache key changed (glslang reruns). Times are whole `sg_compile_project` runs including gsc.

| Edit | Before: SPIR-V / source / time | After: SPIR-V / source / time |
| --- | --- | --- |
| a. constant in Sand's FootShape (one kernel) | 1 / 1 / 9.0 s | 1 / 1 / 8.4 s |
| a2. constant in Sand.Runup (helper copied into Ocean, BioTide, player) | 9 / 17 / 16.9 s | 9 / 9 / 10.6 s |
| b. constant in Light.FogIn (Weather.gs) | 24 / 62 / 34.1 s | 24 / 24 / 14.8 s |
| c. new [Property] on Sand | 1 / 125 / 56.8 s | 1 / 2 / 7.8 s |
| d. new component sorting last | 0 / 125 / 65.5 s | 0 / 1 / 7.6 s |
| d2. new component sorting first | **122** / 125 / 69.2 s | 0 / 1 / 7.7 s |
| e. new component sorting in the middle | **116** / 125 / 74.2 s | 0 / 1 / 8.8 s |
| e2. rename CoastalOcclusion (used by Weather helpers) | **118** / 123 / 67.3 s | 15 / 16 / 13.1 s |
| f. Order(0) to Order(5) | 0 / 1 / 11.7 s | 0 / 0 / 7.2 s |
| g. doc comment text | 0 / 0 / 10.3 s | 0 / 0 / 7.4 s |
| g2. comment adding a line to Weather.gs | 0 / 62 / 44.1 s | 0 / 0 / 7.3 s |

Every remaining SPIR-V change was checked: the changed programs are exactly those whose disassembly contains the edited function (a2: `Sand_Runup`, b: `Light_FogIn`), the renamed type's users (e2, whose declarations move with the name), or the edited kernel. The one remaining source-only change is the project's `present.glsl` pass, which still receives every type's accessors through `comp_glsl_dir`.

Changes:

1. **Stable type ids**: `Code/component-ids.json`, append-only with tombstones, initialised from the alphabetical order so existing projects keep every index. Table rows, `T_Find`, `SG_COMPTYPE_T`, message type/sender tags and net snapshot sections use the id; CPU-side arrays keep the dense name order (scheduling still follows `Order`, then name). Registries are committed for the examples.
2. **Dependency-scoped program sources**: gsc marks each top-level struct, global constant and function as an item; the native `comp_prune_shared` keeps only the shared per-type blocks and items each program's entry point reaches by name, after include expansion.
3. **Cache key without `#line` lines and whole-line `//` comments**, which glslang does not put into SPIR-V without `-g`.

Output preservation: across the migration (old gsc and runtime vs new), 124 of 126 baseline programs are byte-identical SPIR-V. The other two (`WorldNavigationHud.Screen`, `.DrawGate`) differ only by dropping unused global `const int[32]` catalog tables: after renumbering ids, the disassembly diff is 61 / 68 removed `OpConstant` / `OpConstantComposite` / `OpTypeArray` lines with nothing added, the same function count, and `spirv-val` passes. No executed arithmetic changed. Glslang source keys all change once (new hash formula), so the first launch reruns glslang (~50 s CPU) but the driver sees 124 unchanged modules.

Limits: a rename is still a new type unless the registry entry is renamed by hand; the registry must be committed with the sources (peers and exports must agree); `present.glsl`-style project passes are not pruned yet; this does not make a genuinely new heavy pipeline cheaper.
