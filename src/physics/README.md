# src/physics — GPU rigid-body physics

A standalone Vulkan port of the s&box "GPU Box3D" solver (`gpu_b3_solver_cs.shader`). The solver follows Box3D by
Erin Catto (MIT, see `shaders/physics/LICENSE-Box3D.txt`). Everything runs on the GPU: the host only records
dispatches, and no counts are read back during a step. Gameplay shaders drive physics through a command queue and
a query queue (`shaders/physics/sgpu_physics.glsl`).

| File | What it holds |
|---|---|
| `shaders/physics/physics.hlsl` | 69 kernels (4 of them ragdolls, `physics_ragdoll.hlsli`), one entry point each. Each kernel gets its own pipeline, so the trivial passes don't pay the narrowphase's register pressure. |
| `shaders/physics/physics_layout.h` | The ABI shared by C and HLSL: body offsets, opcodes, counters, bindings. |
| `shaders/physics/physics_{common,integrate,narrow,solver,cmd,query}.hlsli` | Math, integration, collision, the soft-step solver, commands and queries. |
| `shaders/physics/sgpu_physics.glsl` | The gameplay include. It is embedded in the DLL and pulled in with `#include "physics/sgpu_physics.glsl"`. |
| `shaders/physics/build.mjs` | Precompiles every kernel to SPIR-V (see "Shipping"). |
| `physics.h` / `physics.c` | Internal module API: create, uploads, `record_step`, export, queries and stats. |
| `physics_bvh.c` | CPU BVH builder for static triangle meshes. It runs at upload time, as asset preparation, not simulation. |
| `physics_module.c` | The `sg_module` ("physics", order 10) and the exported editor API. |
| `physics_ragdoll.c` | Ragdoll descriptions (scene JSON, editor API, generator), compilation against a skeleton, registration, the per-tick/per-frame ragdoll recording. |
| `sgpu_physics_api.h` | The exported C API. It is meant to be folded into `include/sgpu.h`. |
| `tests/physics/` | `run.mjs` with `physics_test.c` (22 scene tests) and `module_test.c` (through sgpu.dll), plus `box3d_ref.c` (CPU Box3D reference). |

Units are meters, kilograms and seconds, +Y up, right-handed. Quaternions are xyzw. The s&box space is inches, +Z up
and +X forward. Conversions are in the API (`SG_PHYSICS_SPACE_SBOX`) and in the GLSL `*Sbox` helpers:
a point (x, y, z) becomes (-y, z, -x)·0.0254 and a quaternion (x, y, z, w) becomes (-y, z, -x, w).

## Features

- **Shapes:**
  - sphere, capsule (local Y), box
  - **convex hulls** (any body type): built on the CPU from point clouds with quickhull, at most 32 vertices, stored
    in their principal frame. Collision against other hulls and boxes uses SAT plus face clipping; against spheres
    it uses GJK; against capsules, meshes and voxels it uses the sampled approaches.
  - **compounds** (any body type): up to 64 sphere, capsule, box or hull children on one body, with a combined
    centre of mass and principal frame. Contacts are generated per child pair, culled by bounding spheres.
  - static triangle meshes (BVH, any number, with their own transform)
  - a static voxel occupancy grid
- **Body types:**
  - static
  - kinematic: one-shot targets, pushes dynamic bodies
  - dynamic
- **Collision:**
  - collision groups and category/mask filters
  - axis locks (approximate: velocity components are zeroed)
- **Solver:** Box3D Soft Step with 4 substeps, 2 biased iterations and 1 relax iteration, then restitution. There are
  two parallelisations:
  - **graph-colour Gauss-Seidel** (default). The contact pairs are coloured on the GPU every step: Jones-Plassmann
    rounds (the sequential greedy colouring in a random order, done in parallel: compact) and one speculative round for
    what they leave. Up to 15 parallel colours; the number of colour slots adapts to what recent steps needed (from the
    async stats: grows as soon as anything overflows, sheds a colour per step after a calm second). The last slot is the
    **overflow colour**: the pairs no colour could take, solved after the parallel colours like Box2D v3's overflow
    constraints, so no contact is ever dropped. A few strays are solved serially (plain Gauss-Seidel); once it holds
    more than 16 pairs (dense piles, collapsing walls) it switches to a parallel Jacobi block with the mass split over
    each body's overflow contacts. That block Gauss-Seidel keeps small rigs fully coloured (stiff stacking) while piles of
    tens of thousands of bodies scale (see "Tests and numbers");
  - **Jacobi** with mass splitting: cheaper, but tall stacks creep.

  Warm starting carries across steps through a GPU hash table. Joints use graph-coloured Gauss-Seidel in both modes.
- **Joints:** spherical, with a swing cone and twist limits. They can break, and they detach when either body slot
  is reused (generation check).
- **Sleep:** island sleep, the default with graph colour. A GPU union-find runs over touching pairs and joints, and
  each island shares its minimum sleep counter. Stacks fall asleep together and wake together within about two
  steps, because sleeping bodies keep their island links. Jacobi uses per-body sleep, since islands would expose
  its creep; `SG_PHYSICS_ISLAND_SLEEP` and `SG_PHYSICS_BODY_SLEEP` override the default. Bodies also wake on contact,
  joint, impulse and region.
- **Continuous collision:** fast bodies sphere-cast their step displacement against static geometry
  (`CcdClamp`). The CCD pass covers static geometry only; dynamic-vs-dynamic contacts rely on the speculative margin
  and velocity-swept bounds.
- **Queries:** raycast, sphere cast, sphere overlap and box overlap. They can use atomic slots or explicit slots.
  Queries are accelerated by the broadphase grid:
  - rays walk their cells with a DDA (up to 1024 cells);
  - overlaps and sphere casts scan the cells of their bounds (up to 4096), with home-cell dedupe;
  - the large list is always tested;
  - longer queries fall back to brute force.
- **Transform export:** into the scene's `SgInstance` buffer, or a caller buffer as pos+quat, 3×4 or 4×4.
- **Entity ids:** per body, with a GPU entity→body map (`sgFindBody`).

## Binding table (kernels; set 0, push descriptors)

| b | buffer | b | buffer | b | buffer |
|---|---|---|---|---|---|
| 0 | params UBO (`PhysParams`, 208 B) | 10 | colour lists (16 × pairCap) | 20 | joint colour lists + joint masks + overflow |
| 1 | bodies (64 floats each) | 11 | warm impulses / Jacobi contributions | 21 | command queue |
| 2 | AABBs (6 floats) | 12 | body colour mask / Jacobi degree | 22 | command results |
| 3 | grid counts (gridCap) | 13 | warm hash keys | 23 | query queue |
| 4 | grid starts (gridCap + 1) | 14 | warm hash data (16 floats) | 24 | query results |
| 5 | grid entries (32 × maxBodies) | 15 | Jacobi body contact lists (32 per body) | 25 | scratch: scan sums, large list, region wakes, free stack |
| 6 | pairs (uint2) | 16 | mesh triangles (9 floats) | 26 | indirect args (32 × uint4) |
| 7 | counters (`SGC_*`) + entity map | 17 | mesh BVH nodes (2 float4) | 27 | export destination / host staging |
| 8 | manifolds (24 floats) | 18 | mesh info (node base, tri base, counts) | 28 | voxel bits |
| 9 | constraints (96 floats) | 19 | joints (32 floats) | 29 | body extra: entity offset (pos + broadphase mode, rot) |
| | | | | 30 | hulls + compounds: tables then records (see physics_hull.hlsli) |
| | | | | 31 | islands: union-find parents, island minimum sleep counter |

Push constants: `uint4 u` (useBias, colour slot, kernel arg, …) and `uint4 v` (export offsets and capacity).

**Gameplay bindings (physics range 9..15 of `sgpu.glsl`):**

| binding | buffer | access |
|---|---|---|
| 9 | `SgBody sg_bodies[]` | readonly |
| 10 | `sg_phys_counters[]` (counters + entity map) | readonly |
| 11 | command queue | read/write |
| 12 | command results | readonly |
| 13 | query queue | read/write |
| 14 | query results | readonly |
| 15 | `sg_joints[]` | readonly |

`sg_physics_gameplay_binds(phys, 9, binds)` and `sg_physics_gameplay_layout(9, layout)` supply them.

## Body record (64 floats = 16 vec4, `BO_*` in physics_layout.h)

| vec4 | x y z | w |
|---|---|---|
| 0 | position (centre of mass) | type (-1 free, 0 static, 1 kinematic, 2 dynamic) |
| 1 | rotation quaternion (all four components) | |
| 2 | linear velocity | shape (0 sphere, 1 capsule, 2 box, 3 mesh, 4 voxel) |
| 3 | angular velocity | sleep counter |
| 4 | dims (sphere r / capsule r, half height / box half extents / mesh id) | flags (`SGP_BODY_*` bits) |
| 5 | Δposition (solver) | 1/mass |
| 6 | Δrotation (all four components, solver) | |
| 7 | local inverse inertia (diagonal) | gravity scale |
| 8–10 | world inverse inertia columns | linear damping, angular damping, friction |
| 11 | force accumulator | restitution |
| 12 | torque accumulator | user id (uint) |
| 13 | kinematic target position | entity id (uint) |
| 14 | kinematic target rotation (all four components) | |
| 15 | x generation, y mesh id, z collision group | category\|mask filter (uint) |

The GLSL `SgBody` mirrors this field by field. `tests/physics` checks it against the HLSL and the C layout.

**Changes from the source:**

- vec4-aligned fields;
- origin == centre of mass;
- the constraint graph colour moved from slot [63] (which overlapped point 1) to [89];
- forces are accumulated with atomics, never overwritten;
- the uniform grid of up to 512 MB is replaced by a hashed counting-sort grid sized to the body count.

## Dispatch sequence (`sg_physics_record_step`)

Every arrow is a global compute barrier. "ind" means `vkCmdDispatchIndirect` with GPU-written args.

```
params (vkCmdUpdateBuffer)
commands:  [CmdAppendHost] → CmdPrep → [ragdolls: RagdollTrack → RagdollCommands (ind) → RagdollTick ×2 → CmdPrep]
           → CmdApply ×5 phases (ind) → CmdFinish → CmdWakeRegions (ind)
joints:    JointRecolorClear → JointColorRound ×12 → JointColorFinish (ind, 0 groups unless joints changed) → JointArgs
broad:     ResetCounters → BroadCount (AABB + large list + cell counts, ind) → ScanBlocks → ScanSums → ScanAdd
           → BroadScatter (ind) → BroadPairs (ind) → PairArgs
narrow:    Narrowphase (ind over pairs) → JointWake (ind)
solve GS:  ColorPropose → ColorRound ×R (Jones-Plassmann, R adaptive 2..12) → ColorRound (speculative) → ColorOverflow
           → ColorArgs → [Jacobi overflow: GsOverflowClear (ind) → GsOverflowList (ind)] → GsPrepare
           4× { IntegrateVelocities → GsWarm ×L → 2× GsSolve(bias) ×L → JointSolveColor(bias) ×8 + overflow
                → IntegratePositions → JointSolveColor(relax) ×8 + overflow → GsSolve(relax) ×L }  → GsRestitution ×L
           (L = adaptive colour slots, the last one the overflow colour; with the Jacobi overflow every ×L pass
           ends with GsOverflowApply, ind)
solve Jac: JacobiBodyList → JacobiPrepare
           4× { IntegrateVelocities → JacobiWarm → Apply → 2× (JacobiSolve(bias) → Apply) → joints → IntegratePositions
                → JacobiSolve(relax) → Apply }  → JacobiRestitution → Apply
events:    [contact events on: EventClear → EventContacts (ind over pairs) → EventStops]
end:       HashClear → HashStoreK → CcdClamp → Finalize (+ sleep, locks, kinematic snap)
queries:   [QueryAppendHost] → QueryPrep → QueryRun (1 workgroup per query, ind) → QueryFinish
           (web build: QueryRunRay → QueryRunCast → QueryRunOverlap, one kind each — the all-in-one kernel is too big for
           browsers' shader compilers; see web/README.md)
stats:     counters → readback ring, timestamps around the step
per frame: [ragdolls: RagdollExport]   (module frame callback, before the scene renders)
```

`sg_physics_set_substep_hook` (physics.h) runs a callback at the start of every substep, before IntegrateVelocities
(the components' `OnPhysicsStep`, which writes body velocities through the bodies buffer address).

A step is about 150-330 dispatches with graph colouring (by the adaptive colour count) and about 110 with Jacobi. Joint passes are only recorded when
`max_joints > 0`.

## Contact events (`sg_physics_set_contact_events`)

Collision callbacks without readback. `sg_physics_set_contact_events(phys, capacity)` (physics.h; the components module
turns it on while a type has `OnCollisionStart/Stop` or walks the contact list) adds three kernels after the solve,
before Finalize, so the sleep state is the one the step's broadphase saw. The buffer layout is in
`physics_layout.h` ("contact events"). It is bound at `SGP_B_EXPORT` for these kernels, and its device address is
published in the counters (`SGC_EV_ADDR_LO/HI`).

1. **EventClear:** empties the current pair table (two tables, ping-pong by step parity) and the per-body list
   heads, and resets the counts.
2. **EventContacts** (indirect, over pairs): for each touching pair, the first sub-manifold of the body pair claims
   its table slot with a CAS. Compound children and the two manifolds of a mesh pair are deduplicated this way. The
   claiming thread writes one record: bodies, entity ids, the contact point (average of the manifold points),
   the normal (lo → hi), the impact speed and the impulse. The impact speed is the largest approach speed along the
   normal at the step start, which is the solver's restitution input `relativeVelocity`. The impulse is the sum of
   normal mass × (normal velocity after − before) over the points. The record is flagged *started* when the pair
   is missing from the previous step's table, or when a body slot was reused (16-bit generations in the slot).
   It is then linked into both bodies' lists.
3. **EventStops** (over the previous table): a pair missing from this step stopped touching, and gets a stop
   record. The exception is a pair whose bodies both rest (static or asleep): the broadphase skips such pairs, so
   they are carried over with their last contact (speed and impulse 0) instead. A sleeping stack therefore never
   stops and starts again.

Bounds: `capacity` records and stop records per step and `2 × capacity` table slots (power of two, 32 probes), all
counted in `EVH_OVERFLOW`. Body slots ≥ 65535 aren't tracked. With events off nothing is recorded. A reset
(`set_bodies`) clears both tables. Gameplay reads the list with `sgContactFirst/Next/At` (sgpu_components.glsl). The
components module delivers starts and stops as messages, with one dispatch before the next tick (comp_codegen.c
`comp_collide_code`). Test: `contact_events`. A ball dropped 2 m starts exactly once at 6.21 m/s (√(2gh) = 6.26)
with normal +Y, falls asleep and stays listed. A bouncing ball has 5 starts and 4 stops, and destroying the ball
reports the stop.

## Commands (gameplay → physics)

The queue is a `uvec4` header (count, capacity, dropped, generation) followed by records of 96 bytes:
`head = (op, body, arg, user)` plus `a b c d e`. They are applied in phases, so conflicting kinds never race:

1. destroy;
2. spawn into an explicit slot;
3. spawn into an allocated slot (free stack, then bump allocation);
4. set (transform, velocity, kinematic target, material, type, filter, flags, wake, create joint);
5. impulse, force and torque, as float atomic adds.

Replacing sets on one body in one step are decided deterministically: the last one in queue order wins. These are
transform, velocity, kinematic target, material, type and collision filter. In the destroy phase each such command
raises its body's winner word (`InterlockedMax(k + 1)`, scratch `SCR_FREE + 2·maxBodies + kind·maxBodies`). In the
set phase only the stored command applies, and it clears the word. Within one shader thread, queue order is send
order. `SET_FLAGS` composes (set/clear masks) and isn't exclusive.

Transform and kinematic target commands take the **GameObject's** transform. The body is placed at entity × entity
offset (`BodyExtra`: a box's centre, a hull's or compound's principal frame), the inverse of what transform export
does. So `Rigidbody.SetTransform( WorldPosition, WorldRotation )` works for every shape. A rotation of (0, 0, 0, 0)
means identity for `SET_TRANSFORM`, and keeps the current rotation for `SET_KINEMATIC`. Test: `command_semantics`.

`sgPhysCmdResult(slot)` returns (body or joint, generation, op, user) after the step.

## Queries

Each request is 64 bytes: `head = (type, ignore body, category mask, user)` plus `a b c`. Each result is 80 bytes:
`head = (hit/count, body, user, feature)`, `a = (point, fraction)`, `b = (normal, distance)` and 8 overlap ids.

There are two ways to allocate a slot:

- **Atomic:** `sgRaycast(...)` returns the slot.
- **Explicit:** `sgRaycastAt(slot, ...)`. You know the slot up front, and slots nobody wrote answer "no hit".

**Timing:** in each tick the gameplay passes run first, then physics (commands → step → **queries** → export).
A query written in tick N is answered in tick N, after that tick's step. Its result can be read by the frame passes
of the same frame and by tick N+1's gameplay. If a game needs same-tick answers between two gameplay passes, call
`sg_physics_record_queries` between them.

## GLSL API (`sgpu_physics.glsl`)

- **State:**
  - `sgBodyCount()` (live slots [0, n); the ragdoll pool is not in it), `sgBodyAlive/Type/Shape/Position/Rotation/Velocity/AngularVelocity/Dims/Flags/User/Entity/Generation/Mass/InvMass(i)`
  - ragdoll parts: slots [`sgRagdollBodyBase()`, + `sgRagdollBodyCount()`) (the pool blocks in use); every slot:
    `for (uint t = 0u; t < sgAllBodyCount(); t++) { uint b = sgAllBody(t); ... }`
  - `sgBodyPointVelocity(i, p)`, `sgBodyToWorld/ToLocal`
  - `sgFindBody(entityId)`
  - `sgBodyAliveCount()`, `sgBodyAwakeCount()`, `sgContactCount()`, `sgPhysicsStep()`
- **Commands:**
  - spawning: `sgSpawnBodyEx`, `sgSpawnBody`, `sgSpawnSphere`, `sgSpawnBox`, `sgDestroyBody`
  - setting state: `sgSetTransform`, `sgSetVelocity`, `sgSetKinematicTarget`
  - impulses and forces: `sgApplyImpulse` (at a point or at the centre), `sgApplyAngularImpulse`, `sgApplyForce`, `sgApplyTorque`
  - other: `sgSetMaterial`, `sgWakeBody`, `sgWakeRegion`, `sgSetBodyType`, `sgSetCollisionFilter`, `sgSetBodyFlags`
  - joints: `sgCreateJoint` / `sgCreateJointEx` (world anchor) / `sgCreateJointLocal`, `sgDestroyJoint`, `sgJointActive`, `sgJointImpulse`
  - results: `sgPhysCommand`, `sgPhysCmdResult`
- **Queries:**
  - requests: `sgRaycast`, `sgSphereCast`, `sgSphereOverlap`, `sgBoxOverlap`; explicit slots with `sgRaycastAt`, `sgSphereCastAt`, `sgSphereOverlapAt`
  - results: `sgRaycastResult(slot) → SgRayHit`, `sgOverlapCount`, `sgOverlapBody`
- **s&box space:**
  - conversions: `sgSboxToWorld`, `sgWorldToSbox`, `sgSboxDirToWorld`, `sgSboxQuatToWorld`, …
  - body state: `sgBodyPositionSbox`, `sgBodyRotationSbox`, `sgBodyVelocitySbox`, `sgBodyAngularVelocitySbox`
  - commands: `sgSetTransformSbox`, `sgSetVelocitySbox`, `sgApplyImpulseSbox`, `sgApplyForceSbox`, `sgApplyTorqueSbox`, `sgSetKinematicTargetSbox`, `sgSpawnBoxSbox`, `sgSpawnBoxSboxEx` (any type, mass, material, angular velocity), `sgSpawnSphereSbox`
  - queries: `sgRaycastSbox`, `sgRaycastAtSbox`, `sgSphereCastSbox`, `sgSphereOverlapSbox`, `sgBoxOverlapSbox`, `sgRaycastResultSbox`

## Game integration (`physics_module.c`)

**When it is active:** when project.json has `"sgpu": { "physics": {...} }` or a scene. The physics block accepts:

- capacities: `maxBodies`, `maxJoints`, `maxPairs`, `maxMeshTriangles`, `maxMeshes`, `maxCommands`, `maxQueries`
- world: `gravity`, `cellSize`
- solver: `substeps`, `iterations`, `relaxIterations`, `solver` (`"graph"` or `"jacobi"`), `contactHertz`, `jointHertz`
- `sleep`: `true` (default; island sleep with graph colour), `false`, `"island"` or `"body"` (per-body sleep: crates freeze one by one, which keeps net clients closest to the host)

**Bodies:**

- **From the scene:** entities with a `body` object of type box (size, center), sphere (radius, center), capsule
  (radius, start/end or height) or mesh (the entity's mesh, scaled, static). Optional fields: friction, restitution,
  mass, density, gravity_scale, damping, velocity, `lock_*`, and filtering: `group` (bodies sharing a nonzero group
  never collide), `category` / `mask` (16 bits each; a pair collides when each one's category is in the other's mask;
  `"mask": 0` collides with nothing, e.g. a kinematic carrier whose walls are computed elsewhere). They load at reset.
  Compounds (`"shape": "compound", "children": [...]`) and hulls (`"points"`) load too.
- **From the editor mirror:** `sg_game_physics_set_bodies` / `update_bodies` / `remove_bodies`, keyed by entity id,
  in either space. These replace the scene's bodies.

**Per tick:**

- **In play:** the step runs, then the bodies flagged for export write their scene instance (position, rotation, and
  `position.w` = body + 1 for `sgSceneBody`).
  A body that says what its instance already says, to rounding (4e-6 of the position's size, 4e-6 per quaternion
  component), leaves the instance alone: the way back from a body (a normalised rotation, a box's centre, a hull's
  principal frame) lands a few ulps from the scene file's transform, and a scene with static colliders then rendered a
  few pixels differently from the same scene without them. Anything that moves is written as before.
- **In edit mode** (`iEditor = 1`): nothing moves. Bounds are refreshed and queries are answered, so raycasts work.
- **Mode switches:** when play starts, and when edit mode resumes, the bodies are re-uploaded from the last edit state.

**Exported C API** (`sgpu_physics_api.h`):

- `sg_physics_body_defaults`
- `sg_game_physics_set_bodies` / `update_bodies` / `remove_bodies`
- `sg_game_physics_get_bodies` (blocking readback of entity transforms)
- `sg_game_raycast` / `sg_game_raycast_ex` (blocking GPU query through private buffers, for editor click placement)
- `sg_game_physics_set_gravity`

## Shipping

`node shaders/physics/build.mjs` compiles every kernel to `build/shaders/physics/*.spv` and copies them
to `build/sgpu-shaders/physics/`. It uses the same DXC flags as `sg_compile_hlsl`.

At runtime the kernels are loaded in this order:

1. `$SGPU_PHYSICS_SHADER_DIR`;
2. otherwise `<directory of sgpu.dll>/sgpu-shaders/physics/` (found with
   `GetModuleHandleEx(FROM_ADDRESS)` + `GetModuleFileName`);
3. otherwise, when the context has a `tool_dir`, `physics.hlsl` is compiled through `sg_compile_hlsl` (cached).
   `SGPU_PHYSICS_FROM_SOURCE=1` forces this path.

**Publishing must copy `sgpu-shaders/` next to `sgpu.dll`.** `build.mjs` does it for every build dir
(`--build-dir` too): without it a player compiled all 69 kernels with dxc at its first frame (a minute on a fresh
cache). dxc's output is in the machine-wide SPIR-V cache as well (`sg_compile_hlsl_ex`, `[compile] <Entry> (hlsl ...)`
/ `dxc in N ms` / `from the machine cache` with `SGPU_COMPILE_TRACE=1`).

**Asynchronous kernels** (`SG_PHYSICS_ASYNC_KERNELS`, `load_kernels_async`, `sg_physics_ready`): the pipelines are
created by four loader threads (below normal priority; each takes the next kernel: the precompiled SPIR-V or a dxc
compile, then the driver's creation) and `sg_physics_create` returns at once with the buffers and the reset state in
place. Nothing records until the first `sg_physics_ready` after they finished adopts the set into the world in one
step on the calling thread (every `record_*` and the immediate queries do nothing before it, like a component type
waiting to go live); a failed kernel is logged once and the world never steps. The module sets the flag under the
components' progressive-load rule (`SGPU_PROGRESSIVE=1` on, `=0` off, unset = on with a window, off headless: tests
and recordings keep the synchronous load) and gates its tick, frame and begin_frame hooks on `sg_physics_ready`, so
the ragdoll autostart counts its frames from the first stepped one. Measured on the Synty beach (headless,
`SGPU_PROGRESSIVE=1`, 2026-11-07): fresh `--cache`: kernels ready at 0.3-0.4 s (64 precompiled, 0 dxc), frame 0 at
354 ms (was 99 s), frames 1-599 in 2.7 s while the ragdoll brain's giant kernels compiled in the background; warm:
ready at 0.1 s, frame 0 at 178 ms. island-gs and de_dust2 under contention: ready at 23-25 s. The code landed in
commit eb32883ae together with a teammate's sea work (a shared working tree); see the components README "Compile times".

## Tests and numbers

`node tests/physics/run.mjs [names]` runs everything with the Khronos validation layer. The run fails on any
validation message. Measured on an RTX A4500, with GPU time from timestamps:

| test | result |
|---|---|
| free fall, 1 s | error 0.0204 m: exactly the symplectic-Euler term ½·g·h·t, with h = 1/240 |
| sphere on box | rests at y = 0.4999 with 0 drift, and sleeps after 30 steps |
| 10-box stack, 10 s | max displacement 0.024 m (graph colour) and 0.023 m (Jacobi) |
| 20-row pyramid (210 boxes, 2 cm gaps), 10 s | 0.027 m (graph colour), against **CPU Box3D's 0.028 m** on the same scene (`box3d_ref.exe pyramid 20 0.02 0`). Jacobi gives 0.11–0.18 m. |
| restitution 0.8 | bounce apex 1.249 m (e²h = 1.28 m) |
| contact events (`contact_events`, both solvers) | 1 start at 6.21 m/s (√(2gh) = 6.26), normal (0, 1, 0), impulse 407 N s (m v = 410), no stop through sleep; bouncer 5 starts / 4 stops; destroy → 1 stop |
| friction μ = 0.5 (critical angle 26.6°) | at 20° it moves 2 mm; at 33° it slides 2.6 m |
| 10-link joint chain | max anchor gap 0.011 m |
| ragdoll (6 bodies, 5 limited joints) | max anchor gap 0.0003 m |
| 1000 spawns from GLSL, impulses, destroys, respawns | free slots are reused |
| raycast | sphere, box, capsule, mesh and ground all correct; plus a sphere cast and sphere/box overlaps |
| triangle-mesh ground, voxel ground | sphere, box and capsule rest within 1 mm |
| kinematic capsule driven by targets | ends exactly on its target and pushes a box |
| CCD | a 5 cm sphere and box at 150 m/s stop at a 2 cm wall |
| convex hulls | the builder gives 8/6/12 for a rotated cube with exact volume and inertia; 6 stacked hull cubes move 0.013 m in 10 s; 400 rocks settle to rest |
| compounds | a 5-box table rests on its legs at y = 0.000; a second table stacked on it rests at 1.000; mass exact; a tilted hammer falls and lies flat; a hull + sphere compound settles; a raycast hits the right child |
| island sleep | a 10-box stack falls asleep in one step (all counters equal); an impulse on the top box wakes the bottom box 2 steps later |
| queries, 16 384 bodies | 1000 horizontal 60 m rays cost **0.05–0.29 ms** (brute force: 6.8 ms) and 1000 short rays 0.01–0.33 ms; all 2000 match a CPU brute force exactly |
| empty step, 16 384 static bodies | **0.93 ms** (fixed 16 colour slots: 2.5–8 ms) |
| brick wall collapse (`wall`, opt-in) and swirling pile (`dense`, opt-in) | see "Dense scenes" below |
| 16 384 bodies (half spheres, half boxes) falling into a pile | graph colour: **6.4–7.5 ms/step on average**, peaks 8.3–14 ms; with island sleep the whole pile is one island and stays awake until all of it is calm. Jacobi: **3.5–4.2 ms**, peaks 4.4–5.9 ms. |

**Dense scenes** (`node tests/physics/run.mjs wall dense`, or `wall=N` / `dense=N`; GPU ms per step averaged
over the run, RTX A4500 shared with other jobs, so ±30 %). `wall`: 24 courses, four bricks deep, running bond; it stands
for a second (drift of the inner bricks), then a heavy ball smashes through it (Hypercube's Shatter room). `dense`:
capsules pulled into a spinning ball (Hypercube's Singularity, Terryball's Pin Singularity), next to a 10-box stack
that must not move. "Old" is the graph colouring before the overflow colour went parallel (one thread solved every
pair that lost the colouring rounds):

| scene | graph colour | old graph colour | Jacobi |
|---|---|---|---|
| wall, 4 032 bricks | 7.5 ms (peak 22) | 59 ms (peak 891) | 3.2 ms |
| wall, 16 320 bricks | 12-21 ms (peak 27-64) | 176 ms (peak 298-798) | 5.8 ms |
| wall, 32 736 bricks | 24 ms (peak 42) | 415 ms (peak 617) | 11 ms |
| wall standing drift, 1 s | 0.094 m | 0.094 m | 2.7 m (creeps) |
| pile, 1 024 capsules | 5.7-7.9 ms | 40 ms | explodes |
| pile, 4 096 | 7.3 ms | 12.7 ms | explodes |
| pile, 8 192 | 8-14 ms | 45-48 ms (450 ms while the ball forms) | explodes |
| pile, 16 384 | 15 ms | 515 ms | explodes |

The pile is too hard for Jacobi with mass splitting (its bodies sink into each other under the pull until the pair and
contact lists overflow); graph colour keeps the stack beside it still (≤ 0.03 m) at every size. The overflow colour
holds 1-5 % of the touching pairs in these scenes; ordinary scenes (stacks, the pyramid, ragdolls) colour completely
and never use it.

**Module tests through sgpu.dll:**

- scene bodies rest and drive their instances;
- the GLSL `sgFindBody`, `sgBodyEntity` and `sgSceneBody` lookups agree;
- the C raycast works, in both spaces;
- s&box-space bodies fall along -Z, including hulls and compounds;
- scene JSON compounds work;
- scene-only projects without bodies create no physics until a body is pushed;
- edit mode does not step, and play and edit restore state.

## Ragdolls (`physics_ragdoll.c`, `physics_ragdoll.hlsli`)

Every skinned scene entity can go limp. The CPU only uploads descriptions and sends one-off commands; spawning,
simulation, pose tracking and the export into the bone palette run on the GPU.

**Pool.** Physics is created with `maxRagdolls` × `ragdollParts` (project physics block; defaults 32 × 24) spare body
and joint slots above `maxBodies`/`maxJoints`. Allocated spawns and joints stay below them (`SGC_ALLOC_LIMIT`,
`SGC_JOINT_LIMIT`, separate bump counters), and a starting ragdoll pops a free block from a GPU stack in the scratch
buffer. Ragdolls cost nothing until they start. `sg_physics_max_bodies` returns the slots below the pool.

**High-water marks.** The pool has its own (`SGC_RAG_HWM`, counted from the pool base), so a ragdoll never lifts the
live bodies' `SGC_HWM` (`sgBodyCount()`, GPU# `PhysicsStep.BodyCount`). `CmdFinish` shrinks it every step to the highest
block in use (0 once no ragdoll is limp). Per-body kernels run HWM + RAG_HWM threads and map thread t to its slot with
`BodyAt(t)` (`physics_common.hlsli`): t < HWM is body t, the rest walk the pool's used span.

**Descriptions** (per skeleton, priority order):
1. `sg_game_ragdoll_describe(entity, desc)`
2. the entity's `"ragdoll"`: an inline object, a `"<key>"` into the scene's top-level `"ragdolls"`, or `false`
3. `"ragdolls"[<the entity's mesh name>]`
4. the generator

Format: parts, each with a bone, a model-space bind frame, shapes in that frame (as `sg_physics_child`; several make a
compound), mass, damping and friction; joints (ball / hinge / fixed) between part A (parent) and part B, each with a
frame in each part, swing and twist limits in degrees. Axes follow s&box: a ball twists about the frame's X axis
(the swing cone is around X), a hinge turns about its Z axis. The compiler appends a fixed rotation to both frames so
that axis becomes the solver's +X, which also accounts for the s&box → physics axis change. Spaces are `"sgpu"` or `"sbox"`. See
`sgpu.h` (`sg_ragdoll_*`) and the scene JSON in the header comment of `physics_ragdoll.c`.

**Compiling a description.** Shapes go through the module's body converter (hulls and compounds included). Each part
gets:
- its body frame relative to the bone's bind frame (the inverse of `inverseBind`, rigid part, model units);
- per joint, the anchors and frames local to both bodies;
- a skeleton-joint → part map.

**Generator.** A skeleton that is a humanoid by structure (whatever its bone names) gets a 16-part ragdoll
(`rg_detect_humanoid` / `rg_generate_humanoid`; 15 without a lower spine bone): the pelvis is the joint nearest the root
with three long branches, the chest the first joint up the spine with two (the arms), the neck the chest's other child
that goes up; legs must point away from the spine. Up = pelvis to chest, forward = heel to toe, left = up x forward.
Parts: pelvis, lower spine, chest (capsules lying across the body), neck + head (sphere + neck capsule), upper arm,
forearm, hand, thigh, shank (capsules), foot (a box with its bottom on the sole). Shapes are fitted to the entity's mesh
when it is in the skeleton's bind space (bind-pose vertices nearest to each part's bone segment; limb radius = the
median distance to the line through the flesh; thighs never overlap each other), else proportioned from the leg length.
Masses: Dempster's fractions of 80 kg x (height / 1.8 m)^3, none under 1.25 %. Joints from docs/ragdolls.md section 3:
hinge knees and ankles about the body's left axis, hinge elbows (axis squared to the upper arm, mirrored), elliptical
cones for spine, chest, neck, shoulders, wrists and hips, centred on the middle of each anatomical range, and joint
friction torques (scaled with size^5). Clavicles, twist bones, fingers, toes and face bones get no part. Any other
skeleton (a fox) uses the generic generator: a capsule per significant bone (joint -> mean of its kept children;
>= 4.5 % of the skeleton height), a sphere for branching joints and the head, ball joints with name-based limits.
`SGPU_RAGDOLL_GENERATOR=generic` forces the generic one; `SGPU_RAGDOLL_DEBUG=1` prints the result.

**Joints** (`SolveJointBiased`, physics_solver.hlsli): a ball-socket point, then in the joint frames an elliptical swing
cone (`swingY` / `swingZ`) or a hinge (the swing locked by two rows), twist limits, friction (a torque-clamped velocity
motor) and an optional angular drive. Every row keeps an accumulated impulse (joint record words 38..50). Per substep:
the joints' warm start is a pass of its own over all joints, before any joint is solved (warm-starting each joint at
its first solve, colour by colour, counted the load of side-by-side welds twice and snapped them); then per biased
iteration the contacts and two joint passes (`JOINT_PASSES`); then the relax iterations (contacts, joints). Limits are
speculative (the row acts before the limit is reached) and soft once violated. The twist rows act about the axis
halfway between the two frames' X, and the swing row's axis has its twist part removed: about B's X alone a limb coning
round at a large swing read twist rate that was not there (rate x (1 - cos swing)) and the two limits fought, which let
wrists overshoot their cones by 30 degrees in free flight. Breaking tests the anchors' separation
speed after the warm start. Ragdoll parts lighter than 5 % of the body get up to 4x their rotational inertia (part
record word 22, applied with SET_FILTER) and never spin faster than 40 rad/s (`RG_MAX_ANGULAR`).

**Collision.** Parts carry `BO_GROUP = SGP_GROUP_RAGDOLL | id | part | parent part` and a no-collide mask (`BO_RAGMASK`,
two words: bit q = never collides with part q). Without `selfCollision` the parts of one ragdoll never collide; with it
(generated ragdolls have it) every pair collides except jointed pairs, pairs whose shapes overlap in the bind pose and
the description's `"noCollide"` pairs. Parts collide with everything else.

**Hits.** `sgRagdollStart(slot, impulse, point)` (G# `Model.Ragdoll(impulse, point)`): the part nearest the point takes
the impulse at the point (with its torque), up to 12 m/s of velocity change of its own (`RG_LOCAL_KICK`); the rest of
the impulse, or all of it without a point, moves the whole body by mass.

**Per tick** (`RagdollTrack`, `RagdollCommands`, `RagdollTick`; play mode only):
- **Track:** instances that are not ragdolled get the world position of every part (the current GPU instance
  transform × the last rendered pose) and a smoothed velocity (about 80 ms). This runs on the tick clock: the instance
  moves per tick while frames come at any rate, and a per-frame difference inflated or zeroed the spawn velocity.
- `SGP_CMD_RAGDOLL` requests (GLSL `sgRagdoll*` or the host API) become per-slot request words.
- **Stop / blend / fade:** a stop with fade decreases the weight every step; at 0 the bodies are destroyed in place
  (`SGP_DESTROY_KEEP_SLOT`), the joints too, and the block is pushed back.
- **Start:** pops a block and appends, for its fixed slots, per part a spawn + filter + material command and per joint
  a create-joint command, plus the impulse on the part nearest to the point. They are applied in the same step.
  - Bodies come from the current palette: `world = sg_instances[slot] (current GPU transform) × joints[] × part
    offset`.
  - Velocities are the tracked ones.
  - The skin gets `EXTERNAL | RAGDOLL` (`sgRagdollActive`).
  - **The instance's own body** (`SgInstance.position.w`, e.g. a kinematic character capsule driving the
    instance) gets `SGP_BODY_RAGDOLL_OWNER` and loses `SGP_BODY_EXPORT`. It no longer writes the instance, so
    `Position` follows the ragdoll, and it never collides with that ragdoll's parts. No collision-filter tricks are
    needed. The stop restores `EXPORT`: move the capsule to `Position` on recovery if the character should get up
    where it fell.

**Per frame** (`RagdollExport`):
- **Export:** for active ragdolls, the instance follows the root body horizontally and the lowest part vertically
  (rotation and scale stay; an origin below the lowest part at the start, e.g. airborne, is not kept). The palette is
  computed against that instance transform. Then, parents first:
  - unmapped joints: `joints[j] = parent × TRS(pose[j])`;
  - mapped joints: a blend of that animated matrix and `body × inverse(part offset)` by the ragdoll weight.

  The scene's pose pass leaves EXTERNAL instances alone and skins with these joints. Stopping clears EXTERNAL, and
  playback (which kept running in `pose[]`) takes over.

**APIs:**
- **GLSL:**
  - `sgRagdollStart(slot [, impulse [, point]])`, `sgRagdollStop(slot [, fadeSeconds])`, `sgRagdollBlend(slot, w)`
  - `sgRagdollActive(slot)` (a macro over `sgSkinOf`)
  - `sgRagdollStartSbox`
- **C:** `sg_game_ragdoll_describe/start/stop/blend`
- **Scene:** `"ragdollActive": true` starts an entity limp three frames into play.

**Numbers** (RTX A4500):
- `ragdoll_test` (validation on):
  - **Settle:** CesiumMan (13 parts), RiggedFigure (14) and the Fox (14, scaled 0.012) go limp mid-animation and
    settle on the ground with max speed < 0.08 m/s and joint gaps of 4–17 mm.
  - **Export:** the man's highest exported joint goes from 1.19 m (standing) to 0.1–0.3 m (lying).
  - **Recover:** after a 0.5 s fade he walks again (top joint 1.13 m). A restart reuses the block.
  - **Runner:** a kinematic-capsule character (scene body export moves its instance) runs at 3 m/s and is ragdolled
    from GLSL mid-run, rendered at 144 fps with 60 Hz ticks. The ragdoll spawns 3 cm from the moved instance with a
    mean part velocity of 2.9 m/s, the capsule is `RAGDOLL_OWNER` (no export) while limp, the instance follows the
    ragdoll, and after the stop the capsule drives the instance again.
- **500 ragdolls (6500 bodies) on a 45° slope:**
  - they slide to the floor in about 4 s;
  - GPU frame 7.4 ms on average while tumbling, against a 3.3 ms baseline for 500 animated characters;
  - 11.8 ms on average and 26 ms peak once all 6500 bodies form one awake pile at the bottom (`run.mjs ragdoll=500`).

## Known gaps

- Hulls are limited to 32 vertices: larger clouds keep the 32 farthest-first points, an inner approximation.
- Height fields are not supported.
- Compound children are not individually scaled when non-uniform scale meets a rotated child.
- Mesh and voxel bodies are static. Each world has one voxel grid, and it is not raycast by sphere casts.
- Box–capsule, hull–capsule and mesh/voxel contacts use sampled approximations: three spheres along the capsule,
  rounded corners against triangles.
- Sphere casts against hulls ignore corner rounding: they test the hull planes pushed out by the radius.
- The CCD pass handles static geometry only. Kinematic bodies have no CCD. It ignores surfaces the body already touches
  (within the cast's start offset plus the speculative margin) and grazing approaches (dir·n > -0.2); those are left to
  the contacts. Before this, sliding or tumbling bodies whose step exceeded half their radius got frozen against the
  surface they rested on.
- Axis locks only zero the velocity components.
- Island sleep keeps a large connected pile awake until all of it is calm. Use `SG_PHYSICS_BODY_SLEEP` for per-body
  sleep.
- Results are not deterministic: pair order comes from atomics. Lockstep or rollback would need a pair sort.
- Joints are spherical only. Ragdoll hinges are a twist range with a 1° swing cone; fixed joints are tiny cones. The
  twist angle uses the shorter of q / -q (frames whose relative rotation came out as -identity read as 360° and blew
  ragdolls apart).
- **Ragdolls:**
  - not replicated by net snapshots (the pool slots sit above the snapshot range);
  - hull/compound parts don't scale with the instance;
  - `SG_RAGDOLL_JOINT_COLLIDE` is parsed but not applied;
  - a ragdoll whose entity is removed while limp leaks its block until reset;
  - GPU-spawned instances (instance pool) have no ragdolls;
  - with several renders per frame the export runs once per frame.
- Rays longer than 1024 cells and overlaps covering more than 4096 cells fall back to the O(bodies) scan.

## A small world's step

A dispatch costs about as much as a dispatch can cost however little it does (5 to 10 microseconds here, with its
barrier), and a step of the graph colour solver is some 200 of them: for each of four substeps a pass over every
colour for the warm start, for each iteration, for the joints' eight colours twice, for the relaxation. A scene with
two thousand bodies of which thirty are awake spends nearly all of its step on that.

When recent steps were small (no more than SGP_FUSED_MAX touching pairs and joints, no Jacobi overflow) the host
records each substep's passes as two dispatches of one group instead (GsFusedBias, GsFusedRelax, and GsFusedRestitution
after the last). Its 64 threads share a colour's pairs out among themselves and meet at
AllMemoryBarrierWithGroupSync before the next colour: the same passes in the same order, so the tests' numbers are
the same to the last digit. One thread doing it all in order was measured too and lost: a GPU thread solves a
constraint in over a microsecond.

`SGPU_PHYSICS_FUSED=0` records the passes one by one as before. With `SGPU_GPU_PROFILE=1` every kernel of a step
is a scope of the game's profiler (`phys:<kernel>`).

The grid's cell (`cellSize`, 2 m unless the project says) wants to be about twice the size of what the world is
mostly made of: a body in more cells than a few is inserted cell by cell, every step, asleep or not. Palm Island's
casino furniture in 2 m cells cost 0.9 ms a step; in 4 m cells 0.2, for the same pairs.
