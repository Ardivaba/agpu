# src/components — GPU components

The gameplay programming model of A&GPU (see `ARCHITECTURE.md`, "GPU components"): s&box-style components
written as GLSL files in the project's `Code/` folder, one per file, whose instances run on the GPU.

| File | What |
|---|---|
| `comp.h` | Parser types, layout, codegen and runtime accessors |
| `comp_parse.c` | Component file parser, default-value evaluator, std430 layout, schema JSON, instance value IO, discovery |
| `comp_codegen.c` | GLSL generation: shared structs + accessors, implicit members, entry points |
| `comp_gsharp.c` | GPU# (`.gs`) sources: generated GLSL cached by source hash in `.sgpu/cache/gsharp/`, the `gsc --server` child process ([`docs/gsharp.md`](../../docs/gsharp.md)) |
| `comp_module.c` | The `components` sg_module (order 25), hot reload, precompile, `sg_component_schema_json` |
| `shaders/components/sgpu_components.glsl` | Runtime GLSL: type table, entity → instance lookup, s&box ↔ internal space, entity/camera helpers |
| `shaders/components/sgpu_audio.glsl` | OnAudio helpers: `sgOsc`, `sgAudioAt`/`Pan`/`Falloff`, listener, noise (stubs outside OnAudio programs) |
| `tests/components/` | `node tests/components/run.mjs` |
| `examples/components-basic/`, `examples/editor-demo/` | Example projects (scene.json + Code/, no project.json) |

## Component files

```glsl
//@ title "Rotator"          optional metadata: title, category, icon, description, order (execution order, default 0)
//@ category "Motion"
[Property, Range(0, 720), Title("Speed (deg/s)")] float Speed = 90.0;   // saved in the scene, inspector field
[Property] vec3 Axis = vec3(0.0, 0.0, 1.0);                            // s&box space: Z up
[State] float Spun;                                                    // per instance, not saved, replicated
void OnStart()       { Spun = 0.0; }
void OnFixedUpdate() { Rotation = sgRotationMul(sgRotationAxisAngle(Axis, Speed * iTickDelta), Rotation); Spun += Speed * iTickDelta; }
```

* The type name is the file name (`Code/Motion/Rotator.glsl` → `Rotator`); a `.glsl` file is a component when it has a
  `[Property]`/`[State]` field or a lifecycle function, otherwise it is shared code to `#include` (relative to the file).
* Field types: `float int uint bool vec2-4 ivec2-4 uvec2-4 mat4 Entity` (uint entity id, 0 = none), `Texture` and
  `DataTexture` (`[Property]` only, default `= "path"`, a texture slot in the instance; see "Textures") and fixed arrays
  (`float W[4]`). Defaults are constant expressions: literals, constructors (`vec3(1)`, `float[4](...)`, `mat4(2)`),
  `+ - * /`, `radians()`/`degrees()`. Attributes: `Property`, `State`, `Local`, `Range(min,max)`, `Step(x)`, `Color`,
  `Title("")`, `Group("")`, `Description("")`, `Hide` (unknown ones are kept in the schema with a warning).
* Lifecycle (all optional, `void`, no parameters): `OnStart` (first tick of a new instance), `OnFixedUpdate` (every
  tick), `OnUpdate` (every frame before the frame passes and the scene render), `OnDestroy` (the tick after the
  instance was removed), `OnPhysicsStep` (see below). `vec2 OnAudio(float t)`: a procedural voice (see "OnAudio"). None of them runs while the editor is in edit mode
  (OnRenderPixel does: see below).
* `OnPhysicsStep()`: runs inside the GPU solver's step, at the start of every substep before velocities are integrated
  (`sg_physics_set_substep_hook`, physics.h), one thread per enabled instance whose GameObject has a body (others
  return at once). `sgStepDelta` is the substep length (s); `sgStepPosition()` (where the body is inside the step: the
  step's start plus the substeps' accumulated delta), `sgStepVelocity()` /
  `sgStepSetVelocity(v)` (inches/s), `sgStepAngularVelocity()` / `sgStepSetAngularVelocity(w)` (rad/s), `sgStepMass()` and
  `sgStepAddForce(f)` (kg inch/s², velocity += f / mass * h) and, for any body slot b < `sgStepBodyCount()` (force
  fields; write only bodies no other thread writes), `sgStepBodyType/Position/Velocity/SetVelocity/AngularVelocity/
  SetAngularVelocity/Mass/Radius/AddForce(b, ...)` read and write the body record through its buffer device
  address, s&box space. Fields read and write as usual; the scene transform (`Position`...) is the last tick's. Stubs
  in every other program. The hook is attached once the physics world exists (pre_tick); test:
  tests/components/physics_step.
* The parser blanks the field declarations (keeping newlines), so the rest of the file goes to glslang verbatim and
  every compiler message points at the user's file and line (`Code/Rotator.glsl:12: error: ...`).

## Animate (animation as code)

`SgPoseRef Animate(uint sk, float dt)` in a component file (GPU# `Pose Animate( Skeleton sk, float dt )`) makes the type
animate its GameObject's skinned mesh ([`docs/animation.md`](../../docs/animation.md)). `comp_parse.c`
(`text_has_animate`) puts `#define SG_ANIM_JOINTS / SG_ANIM_POSES` and `#include "sgpu_anim.glsl"` in front of the file
(then `#line 1`), appends three `[Buffer]` fields (`sgAnimScratch`: the scratch poses, `sgAnimKeep`: inertial offsets
and springs, `sgAnimDbg`: the calls of the last Animate) and `void OnAnimate()`, the event `COMP_EV_ANIMATE`:
dispatched for every type before the OnUpdates (`comp_pre_frame`), one thread per instance; a CPU component's is
called per instance before its OnUpdate (`cpu_run`), with the library appended to `game.cpp` (`comp_cpu.c`) and the
scene as its host (`src/scene/scene_anim.c`, `comp_cpu_set_anim_host`). `//@ anim joints=96 poses=8 rootmotion=1`
sizes the scratch and keeps clips' root travel (default: in place); the generated OnAnimate passes all three to the
library (`saSetup`), so both back ends keep to the type's numbers. The debugger's calls (`sg_game_anim_debug_*`, sgpu.h) are at the end of `comp_module.c`. Test:
`node tests/animation/run.mjs`.

## CPU components

A component with the line `//@ cpu` (what GPU# writes for a class deriving from `CpuComponent`) runs on the CPU: one
call per live, enabled instance on the game thread, in the types' execution order, before the tick's (frame's) GPU
events. It is for what a shader can't do: loops and data whose size is data, and later files, sockets and native
libraries. A component that only uses its own fields, its transform, time and keys runs unchanged either way: switch
`GpuComponent` to `CpuComponent` (or add / remove the `//@ cpu` line of a `.glsl` component).

```glsl
//@ cpu
[Property] float Height = 60.0;
[State] vec3 Home;
void OnStart()       { Home = Position; }
void OnFixedUpdate() { Position = Home + vec3(0.0, 0.0, 1.0) * Height * abs(sin(iTime)); }
```

* **How it runs** (`comp_cpu.c`): the component's code, the same GLSL a GPU component is, is compiled as C++ against
  `shaders/components/sgpu_cpu.hpp` (GLSL's vectors with operators and swizzles, the built-ins, the rotation helpers,
  time and keys) into one library per project, `<cache>/cpu/<hash>/game.dylib` (`game.dll` on Windows), next to its source `game.cpp`. The
  hash covers the source, the header and the flags; a published game ships the folder and needs no compiler. The source
  is prepared, not translated: float literals get an `f`, `inout T x` / `out T x` become `T& x`, `#include` lines go.
  Compiler: `$SGPU_CXX`, else on Windows the toolchain's zig (`zig c++`, for any x86-64 CPU), elsewhere `c++` on the PATH.
  On Windows the first build on a machine also builds zig's C++ library (cached per user).
* **Fields are shared with the GPU.** A CPU component's record has the std430 layout every component has, so the CPU
  code reads and writes the bytes the GPU reads: after its calls the records are copied into the type's GPU instance
  buffer (inside the command buffer), and GPU components use `T_Get_Field(i)` / GPU# member access as for any type. The
  CPU owns those fields: a GPU write to them is overwritten at the next tick.
* **Transform.** `Position`, `Rotation`, `Scale` are the CPU's copy (from the scene at first, s&box space). When the
  code changes them they travel in four fields every CPU component gets (`sgCpuPosition`, `sgCpuRotation`,
  `sgCpuScale`, `sgCpuMoved`), and the type's GPU side, which is only those few lines, applies them to the scene
  instance. Physics or another component moving the GameObject is not seen by the CPU yet.
* **Not in a CPU component:** render hooks and `[Draw]`, `[Kernel]`, `[Message]` / `[Rpc]`, OnAudio, OnParticle, physics
  hooks, collision events, `Texture`, `[Buffer]` / `[Shared]` / `[Local]` fields, mat4 and vec3 arrays (errors at the
  file); and anything `sgpu_cpu.hpp` doesn't define, another component's accessors included, is a C++ compile error at
  the component's own file and line. Reading GPU-owned state on the CPU is the next step (it arrives a few frames late).
* Example: `examples/cpu-components` (CPU components, a GPU component reading one, and a mixed one); test:
  `node tests/cpu/run.mjs` (state, sharing, the same source run on the GPU agreeing with it, mixed components).
* **On the web** there is no C++ compiler and no `dlopen`, so the same source (the text native writes as `game.cpp`)
  becomes JavaScript in the page: `web/playground/cpu/translate.js` (a tokenizer, preprocessor, parser and type checker
  for the GLSL gsc emits) writes it, `lib.js` is `sgpu_cpu.hpp` in JavaScript, and the code reads and writes the same
  records and frame block in place, in the wasm heap. `comp_cpu.c` (the `__EMSCRIPTEN__` part) hands the source to
  `Module.sgpuTools.cpu` (`tools.js`), calls the entry points through a fixed set of trampolines, and writes the text
  to `<cache>/cpu/<hash>/game.js`. A shipped game carries a `game.js` made at export (`cpu/export.mjs`) and needs only
  `runtime.js`. Results are native's to the bit except in the last bits of `sin`, `pow` and their kin. Tests:
  `node web/playground/cpu/test/run.mjs` (`--web --runtime <web build>` adds the headless Chrome run).
* **A reload checks the CPU side first** (`cpu_prebuild`): an error in it (a C++ error natively, the translator's on
  the web) fails the reload like a shader error, and the loaded version keeps running.

### Mixed components

`//@ mixed` (a GPU# class deriving from `MixedComponent`) is one component with a side on each: its usual functions
(OnStart, OnFixedUpdate, OnUpdate, draw hooks, kernels...) run on the GPU, and `OnCpuStart`, `OnCpuFixedUpdate`,
`OnCpuUpdate` on the CPU, over one record.

```csharp
public sealed class Comet : MixedComponent
{
    [Cpu] public float Speed;                                    // the CPU writes it, the GPU reads it
    protected override void OnCpuFixedUpdate() { WorldPosition = ...; Speed = ...; }   // CPU: movement
    [Draw] Color Shade( in Surface s ) => ... Speed ...;                              // GPU: shading
}
```

* **A field has one owner.** `[Cpu]` fields (and the transform fields above) are the CPU's: after its calls the runs of
  bytes they occupy are copied into the GPU record (`vkCmdUpdateBuffer`, before the tick's or frame's GPU events), so the
  GPU side reads this tick's values. Every other field is the GPU's: once a frame the instance buffer is copied to a
  readback slot, and when the GPU has finished that frame those fields (and the record's flags) land in the CPU's
  copy, two or three frames late. Nothing checks who writes what yet: a CPU write to a GPU field is overwritten by
  the next readback, a GPU write to a `[Cpu]` field by the next upload.
* **One file, two compilations.** gsc puts what only the OnCpu* methods reach under `#ifdef SGPU_CPU`, what only the
  GPU's functions reach under `#ifndef SGPU_CPU`, and leaves what both reach to both. The C++ build defines `SGPU_CPU`;
  the shaders don't. A hand-written `.glsl` mixed component writes the same guards itself.
* The CPU side moves the GameObject as a CPU component does; "started" is its own field (`sgCpuStarted`), the record's
  flag being the GPU side's.
* Example: `Comet.gs` in `examples/cpu-components`; `tests/cpu/echo` sends a value each way.

## Kernels, [Buffer] and [Shared] fields, OnPhysicsBody, ShouldDraw

```glsl
[Buffer] float Depth[16384];                  // per instance, in the type's buffer blocks (not in SgComp_T), zeroed
[Shared] uint Tmp[256];                       // workgroup memory of the kernels (a private array in graphics programs)
[State] int Live = 16384;
[Kernel(Threads = 16384, Local = 256, Stage = Tick, Count = Live)] void Step(uint id) { Depth[id] += 1.0; }
void OnPhysicsBody(uint body) { sgStepBodyAddForce(body, vec3(0.0, 0.0, 100.0)); }
bool PhysicsBodyBounds(out vec3 mins, out vec3 maxs) { mins = Position - 200.0; maxs = Position + 200.0; return true; }
bool ShouldDraw() { return Live > 0; }
```

* **[Kernel]** (`comp_kernel_code`): one compute program per kernel, `local_size_x` = Local, dispatched
  `(ceil(Threads / Local), instance count, 1)`, scheduled (see *Dispatch scheduling* below). `gl_WorkGroupID.y` is the
  instance, so every early return before the call is uniform per workgroup: dead / disabled / not started instances, and
  workgroups wholly past the live count (`Count` field, clamped to Threads). Without `barrier(` in the file, threads past
  the count return too. The entry sets the implicit members (read-only: no write-back), `sgKernelCount`, `sgGroupSize`,
  and the send context (event 8, sequence = thread << 4). Stages (`comp_module.c` `kernels()`): `Tick` at the end of
  `pre_tick` (after OnFixedUpdate), `AfterPhysics` in the module's `tick` (components tick after physics), `Frame` at the end
  of `pre_frame` (after OnUpdate), `AfterOpaque` in the scene's `after_opaque` hook of every main render
  (`render_after_opaque`; COMP_PROG_KERNEL_VIEW prefix: the frame constants at 29 + the view set as set 2; `Threads`
  omitted / 0 = one thread per pixel, groups folded into z past 65535). Helpers in every program (`comp_codegen.c` prefix): `sgBarrier()` (groupMemoryBarrier +
  barrier), `sgLocalIndex`, `sgGroupIndex`, `sgGroupSize`, `sgGroupCount`, `sgKernelCount` (inert stubs in graphics
  programs); code using `shared` atomics belongs under `#ifdef SGPU_COMPUTE` (GPU# emits kernel-only code that way).
* **Dispatch scheduling** (`comp_module.c` "dispatch scheduling", `src/game/sched.c`, `src/core/spv_access.c`): the
  lifecycle events and kernels of one tick (Destroy, Start, FixedUpdate, Tick kernels), the AfterPhysics kernels, one
  frame (Update, Frame kernels, Prelude kernels) and the AfterOpaque kernels of a render are each one batch. Every compute
  pipeline carries a summary of what its SPIR-V reads and writes (loads, stores, atomics, image accesses walked back to
  their root: a `buffer_reference` block by name and member path, a descriptor binding, a sampled / storage image with
  the slot traced to the field it is loaded from, through private variables, calls and returns). The batch resolves
  those to resources (a type's instance block per field, its [Local] block per field, each [Buffer] field, texture
  slots, the scene's per-entity records per member and per owning type when indexed by the instance's own `_sgSlot`,
  every other storage buffer per buffer and member, anything else as one engine resource) and gives each dispatch a
  level one past the deepest earlier dispatch it conflicts with (RAW / WAR / WAW, or an access it cannot name). Levels
  are recorded in order with one barrier between them, so dependent dispatches keep their order and see the same data
  (results are bit-identical) and independent ones run concurrently. Lifecycle programs only write back the transform
  members and the enabled flag their code names, so untouched transforms are not writes. Indirect kernels each get their
  own dispatch record. `SGPU_SCHED=0` records in program order with a barrier after each; `SGPU_SCHED_TRACE=1` logs every
  new batch shape with the access that made each dispatch wait, `=2` also each program's summary.
* **[Buffer] T Name[n]** (array required, no default, not bool / textures, up to 64M scalars; 1 GB per instance): std430
  arrays laid out one after another (16-aligned) in a per-instance block of `buffer_size` bytes (256-aligned); the
  blocks of all instances are one buffer (`comp_rt.bbuf`), its address in the table's `[4+4t+2].zw`. `Name` is a macro for
  `T_B_Name(_sgIndex).d` (a buffer reference: `Name[i]`, `atomicAdd(Name[i], 1u)`); `T_Get_Name_At(i, k)` /
  `T_Set_Name_At(i, k, v)` / `T_Name_Length` for other programs and hand-written passes. Zeroed on creation and reset;
  on a rebuild the buffer is kept when the layout hash matches and every instance keeps its index, else the fields of
  continuing instances are copied (GPU copies). Not replicated, not in snapshots; the schema lists them as `"buffers"`;
  dumps show the first 65536 elements.
* **[Shared] T Name[n]**: `shared` in compute programs (and OnAudio's), a private global elsewhere; 32 KB per type.
* Array fields of every type also get `T_Get_F_At(i, k)` (one element of another instance's array).
* **OnPhysicsBody(uint body)** (`comp_body_code`, `rpipe[7]`): in the substep hook after the type's OnPhysicsStep, dispatched
  `(ceil(slots / 64), instance count, 1)` with the OnPhysicsStep push constants (slots = the world's body capacity incl.
  the ragdoll pool). Per row: the instance check, then `PhysicsBodyBounds` (optional; false skips the row), then slots
  past `sgStepAllBodyCount()` return (thread t is body `sgStepAllBody(t)`: the live slots, then the ragdoll pool's parts),
  non-dynamic bodies return, then the sphere / box test, then the call.
* **Draw gate** (`comp_gate_code` per type with screen or traced draws, `rpipe[8]`; `comp_gate_args_code`, `link_pipe[2]`):
  every play frame at the end of `pre_frame`, the gate words are cleared, each such type's gate program (one thread per
  instance: alive, enabled, `ShouldDraw()` if present) sets its word, and the args program writes indirect draw records
  (`comp_module.c` `COMP_GATE_*`). Screen passes become pairs per type (draw into the second image reading the HDR image,
  or back), each a `vkCmdDrawIndirect` whose instance count is 1 only for the active type with the matching parity, both
  attachments loaded (a skipped pass leaves its target as it was); an odd total ends with a copy back
  (`shaders/engine/comp_copy.frag`). Traced types: the level-0 accumulate pass of every type but the first, and the DIRECT
  pass, draw indirect. Edit mode (and the first frame) draw everything; `SGPU_DRAW_GATE=0` in the environment turns the
  gate off (A/B measurements).
* **Trace bounds** (`comp_trace_bounds_code` per traced type with `TraceBounds`, `rpipe[9]`, COMP_PROG_KERNEL_VIEW prefix;
  `comp_trace_tiles_code`, `link_pipe[5]`; `comp.h` "Trace bounds"): in each render's `prepare` hook (`trace_bounds_issue`,
  after the GPU camera, beside the shadow pass) a workgroup per (instance, part) projects the box with the render's camera
  and ORs its 16 x 16 pixel tiles into the type's mask in the view's args buffer; types without bounds get full masks.
  `render_prepare_lit` then writes each tile's word (which slots draw there, given the masks and the draw gate, and the
  first of them) and the camera level's passes read it (`sgTraceTile`): push `pad` = 1 + the slot; the first type that
  draws at a tile starts the accumulators there (FIRST semantics per tile), the types before it and the ones that don't
  draw there return at once. The tiles program also reduces each slot's rect of the tiles its pass runs on, and the
  per-type accumulate pipelines' vertex program (`comp_trace_vertex_code`) draws just that rect (six vertices; the
  fullscreen triangle while `pad` is 0 or past the camera level), so the rest of the screen launches nothing for the
  pass. The fused program skips a region whose bit is clear. Rects and masks are cleared after the camera level. `SGPU_TRACE_BOUNDS=0` turns it off, `=empty` treats every box as empty (measures a culled pass; wrong image).
  Test: `node tests/tracedfuse/run.mjs` (each mode against `=0`; settled 720p runs are byte-identical).
  Next (not built yet): the Ocean's bounds. `DrawFarOcean` hits the sea shell (planet radius, plus or minus `MAXH`, which
  is 0.9 + 2.4 * clamp((wind - 2) / 13) m, Ocean.gs ~263; the storm reaches 15 m/s). One box around the shell holds the
  camera, so it would cover the whole view. Use the parts form instead: tile the disc out to the horizon distance
  sqrt(2 R h) around the camera's foot into up to 64 slabs, each from -MAXH to +MAXH and following the curvature drop
  d^2 / 2R. When the eye is above +MAXH, every slab lies below it and projects under the horizon, so sky-only tiles skip
  the Ocean (Ocean[0] was 0.12-0.14 ms at 720p, and it now starts the accumulators on most tiles). When the eye is
  inside the band, the cell under it holds the camera and the whole view stays on, which is still exact.
* Tests: `node tests/gsharp/run.mjs kernels`.

## [Local] fields

`[Local] float FlashTime = -100.0;` (same types and arrays as `[State]`, not textures): per instance and per machine.
Defaulted on spawn, kept through scene rebuilds and hot reload like `[State]`, never replicated (a snapshot never
touches it), never saved, not a property (`sg_game_set_component_property` rejects it; schema kind `"local"`).
Layout: a second std430 struct `SgCompL_<T>` in its own buffer (`sg_comp_table[4+4t+2]`), so the replicated
`SgComp_<T>` and the snapshot format don't change. Readable/writable everywhere fields are (lifecycle, messages, RPCs,
render and draw functions, `T_Get_/T_Set_` from any program). Use it for what one machine shows (a flash on the screen
of the player it hit, a camera shake, UI state).

## [Message] and [Rpc] functions

```glsl
[Message] void Damage(float amount, vec3 from) { Health -= amount; }        // in Player.glsl
[Rpc(Owner)] void Flashbang(vec3 at, float strength) { FlashTime = iTime; }  // Owner | Others | All (default) | Host; also To = Owner
...
Player_Send_Damage(targetEntity, 10.0, Position);   // from any component program or hand-written pass
```

* Parameters: by value, field types (`float int uint bool vecN ivecN uvecN Entity`), at most 8 and 11 32-bit words in
  all; `void` result. The function stays an ordinary GLSL function, so calling `Damage(..)` directly runs it right away
  on the current instance. `T_Send_M(uint entity, args)` is generated for every message/RPC of every type and addresses
  the first instance of `T` on that entity. In render programs (OnRenderPixel, draw hooks) it compiles to nothing.
* **[Message]**: same machine. A send appends a 64-byte record (target type and method, target entity, sender key,
  packed arguments) to the GPU inbox with one atomic. Before the next tick (before OnStart/OnFixedUpdate) the module
  swaps the two inboxes (one `vkCmdUpdateBuffer` of the table's global entries), a link program pushes each record onto
  its target instance's list (per-type heads, `sg_comp_table[4+4t+3]`), and each type's message program runs one thread
  per instance: it applies that instance's messages in a deterministic order, (sending event, sender type, sender
  instance, send sequence), then writes back transforms and flags like a lifecycle event. Receivers never race and two
  runs of the same input apply the same sequence. Short lists are ordered by repeated minimum, long ones merge sorted
  in scratch space after the records. Sends from message bodies arrive a tick later. Capacity: `COMP_MSG_CAPACITY`
  (4096) records per tick; overflow is dropped and counted; records for an entity without an instance of the type are
  lost and counted (`sgMessagesDropped()` on the GPU, a log warning from the frame readback, `"#messages"` in
  `sg_components_dump_json`). Effects replicate only through ordinary `[State]` fields.
* **[Rpc(To)]**: across machines, same inbox. Every machine simulates every instance, so a call is emitted only by the
  machine **controlling the sender**: the one whose `iPlayer` equals the sender instance's `[Owner]` field when that
  slot is a connected client, else the host (hand-written passes count as host). Routing: `Owner` = the machine of
  the target instance's `[Owner]` slot (no `[Owner]` field / -1 / disconnected = the host), `Host`, `All` (every
  machine incl. this one), `Others`. Offline everything is local and `Others` reaches nobody. The part for this
  machine goes straight into its inbox; the rest goes to an outgoing GPU ring (`COMP_RPC_CAPACITY` 512 per frame) that
  the frame copies to a readback slot; `update()` hands the records to the net module (`sg_module.net_outgoing`), which
  ships them on the reliable channel without reading them (only the routing bits of word 2: clients send to the host,
  the host forwards). The receiver queues them (`net_incoming`) and uploads them for its next tick, where the link
  program links them with the local inbox (ordered after local sends, by origin slot and arrival).
* Test: `node tests/components/run.mjs` (tests/components/messages: ordering, overflow, sends from message
  bodies, [Local]) and `node tests/run.mjs rpc` (tests/rpc_project, host + client on localhost).

## Collisions (OnCollisionStart / OnCollisionStop)

```glsl
void OnCollisionStart(SgCollision c) { if (c.contact.speed > 50.0) Clacks++; }   // c.self / c.other: .gameObject .body
void OnCollisionStop(SgCollision c)  { Touching = false; }                      // c.contact: .point .normal .speed .impulse
...
for (uint k = sgContactFirst(Body); k != SG_NONE; k = sgContactNext(k, Body)) { SgCollision c = sgContactAt(k, Body); }
```

* The structs and contact helpers are in `sgpu_components.glsl`, in s&box space. `normal` points from self
  towards other. `speed` is the approach speed along the normal at the step start (in/s, ≥ 0), and `impulse` is
  the normal impulse the step applied (kg·in/s). `sgContactCount(body)` counts the list.
* **Delivery.** The parser turns each callback into a synthetic message, `_sgCollisionStart(other, body, otherBody,
  point, normal, speed, impulse)` (11 words) or `_sgCollisionStop(other, body, otherBody)`. Its body builds the
  `SgCollision` and calls the user function, and it is appended to the code (`comp_method.synthetic`, so it's not
  in the schema). The collide program (`comp_collide_code`, `link_pipe[1]`, push = the events buffer address) runs
  in `messages_apply` before the inbox swap, once per physics step that wasn't delivered yet
  (`sg_physics_event_steps`). It runs one thread per contact or stop record of physics.h's contact events. Each
  started record sends `_sgCollisionStart` to the GameObject on each side, and each stop record sends
  `_sgCollisionStop`, for every type with that callback that `T_Has` the entity. These are ordinary inbox records,
  sending event 7, so they are applied with the tick's messages before OnStart / OnFixedUpdate.
* **On/off.** `contact_events` in pre_tick turns the physics events on (`COMP_CONTACT_CAPACITY`, 2048 pairs) while
  some type has a callback or uses `sgContactFirst`/`sgContactCount` (`comp_file.uses_contacts`). It follows the
  lazily created physics world. With no listener, nothing is recorded or dispatched.
* Test: `node tests/gsharp/run.mjs collide`, and `node tests/physics/run.mjs contact_events` for the
  kernels.

## [Draw] hooks

```glsl
[Property] SkinnedModelRenderer Body;   // an Entity (aliases ModelRenderer / SkinnedModelRenderer): whose mesh the hooks draw
[Draw(Body)] SgVertexOut BodyVertex(SgVertex v) { return sgProject(v.position - v.normal * Dent); }   // vertex stage
[Draw(Body)] vec4 BodyPixel(SgSurface s) { return sgLightingStandard(s) + vec4(Rim, 0.0); }        // pixel stage
[Draw] vec4 OwnPixel(SgSurface s) { ... }                       // no argument: this component's own GameObject's mesh
[Draw] bool Shield(vec3 ro, vec3 rd, inout float hitT, inout vec3 color) { ... }   // = an OnRenderPixel (several allowed)
[Draw(AfterLighting)] vec4 Hurt(SgScreenPixel px) { if (Slot != iPlayer) return px.color; ... }   // screen space
```

The kind comes from the signature (`sgpu_draw.glsl` declares the types and helpers in every program; they are stubs
where they don't apply). All in s&box space. Draw functions should only read fields.

* **Mesh vertex** `SgVertexOut F(SgVertex v)` (`SgSkinnedVertex` is the same struct): `v` = world position, unit
  normal, uv and vertex index (in its mesh: 0 is the mesh's first vertex) after skinning and the instance transform. Return `sgProject(worldPos)` (keeps normal and
  uv) or `sgProjectN(pos, normal)`; the engine projects with the pass's matrix, so the hook also shapes the shadow.
* **Mesh pixel** `vec4 F(SgSurface s)` (or `vec3`): `s` = position, normal (two-sided materials flipped to the
  viewer), uv, albedo (material colour x texture x tint), alpha, roughness, metalness, emissive, viewDir (towards the
  camera). Return the linear lit colour; `sgLightingStandard(s)` is the scene's own lighting (sun with PCF shadows,
  point/spot lights, ambient, sky reflection, emissive, fog: `shaders/scene/scene_lighting.glsl`, shared with
  `forward.frag`). A mesh with only one of the two hooks gets the default for the other. Opaque only (a translucent
  material is drawn opaque), back faces culled, unless a hook of the mesh is `[Draw(Body, TwoSided)]` (`[Draw(TwoSided)]`
  for the own mesh): then both sides are drawn and `sgFrontFacing` (a global, true in every other program) is false on
  the back faces. `sgDiscard()` drops the pixel (`discard`; a no-op in the other programs the file compiles into).
  Test: tests/gsharp/gibs (`node tests/gsharp/run.mjs gibs`).
  The shadow pipeline also runs the pixel hook, discarding its colour result: material alpha testing and
  `sgDiscard()` therefore produce the same coverage as the visible mesh. `sgIsShadowPass` is a compile-time constant
  (true only in this depth-only fragment program); return after coverage tests to skip colour shading. `s.viewDir`
  points towards the sun there. `SG_COMP_MESH_SHADOW` suppresses standard lighting and shadow-map sampling;
  material textures remain bound. Test: `node tests/meshshadows/run.mjs` compares no shadow, a solid shadow,
  component texture cutouts and standard material alpha cutouts, with shared vertex deformation and Vulkan validation.
* **Runtime**: one variant per (type, mesh field), at most `COMP_MAX_VARIANTS` (12) per project. The scene keeps a claim
  buffer (uint per instance slot, cleared each render); before culling, each variant's claim program (one thread per
  instance) writes `claims[slot of the mesh] = variant << 24 | instance`; `cull.comp` sends claimed instances to the
  variant's own indirect lists (camera + shadow, `SG_SCENE_HOOK_LIST`, scene.h "custom mesh draws"), and the module
  draws them with the variant's pipelines (generated vertex + fragment programs, `COMP_PROG_MESH_*` prefixes, buffer
  device addresses in push constants, the shadow map and material textures at bindings 30/31) inside the scene's
  shadow and opaque passes (`sg_scene_hook.pre_cull` / `draw_shadow` / `draw`). The instance's entity id goes to the
  id target, so picking and selection outlines work. Everywhere (editor edit mode too).
* **Screen** `vec4 F(SgScreenPixel px)` (or `vec3`) with `[Draw(AfterLighting)]` (also `After = Lighting`): after the
  opaque, OnRenderPixel and translucent passes, before tone mapping, on linear HDR. `px` = uv (0,0 bottom left),
  pixel, colour, depth (distance in inches, 1e30 = sky), worldPos, viewDir. Helpers: `sgSceneColor(uv)`,
  `sgSceneColorBlur(uv, radiusPixels)` (13 taps), `sgSceneDepth(uv)`, `sgScreenWorldPos(uv)`, `sgWorldToScreen(pos)`,
  `sgWorldDirToScreen(dir)` (`sgWorldToScreen`/`sgWorldDirToScreen` work in every render program). One fullscreen
  pass per type with screen functions (`//@ order`), looping over its enabled instances in index order and calling
  each screen function in file order, `px.color` chaining through them; `sgSceneColor*` read the image as it was
  before that type's pass. Gate per machine with `iPlayer` (`if (Slot != iPlayer) return px.color;`). Runtime: the
  scene's `post` hook; passes ping-pong between the view's HDR image and a second one, copied back when needed.
* Tests: `node tests/components/run.mjs` (tests/components/draw, tests/components/screen).

## G-buffer, frame history and the ray scene (GI phase 0)

* **Mode.** `load_types` asks the scene for its G-buffer mode when a file reads the G-buffer / history (`uses_gbuffer`:
  `sgSceneNormal`, `sgScenePrevious*`, `sgSceneHistory*`, `sgSetGBuffer`, ... or an AfterOpaque kernel) and for the ray
  scene when it traces (`uses_ray`: `sgSceneTrace`, `sgSceneOccluded`), then compiles for the result
  (`comp_codegen_options`: `SG_COMP_GBUFFER`, `SG_RAY_QUERY` + `GL_EXT_ray_query` / `#version 460` when the device has
  ray queries). Opaque-pass pipelines (mesh forward / debug, traced opaque + accumulate) take the scene's attachment
  formats (`sg_scene_opaque_formats`); screen programs and AfterOpaque kernels get the view set as set 2
  (`SG_COMP_VIEW_SET`, `bind_view_set`). Export precompiles both ray variants of a tracing project.
* **Writing the G-buffer.** Mesh fragment programs write normal / albedo / velocity from the surface the hook lit
  (`sgLightingStandard` records it, `sgSetGBuffer` sets it, else the engine's surface); the vertex program runs the
  vertex hook a second time with the previous drawn instance, skin matrices and `iTime - history.y` (`_sgHookTime`) for
  the previous clip position. Traced draws record the nearest camera-ray surface (`_sgGPack`) in an extra accumulator
  plane (`COMP_ACC_GPLANE*`) or directly (DIRECT) and write camera velocity from the hit.
* **Ray scene.** `components/sgpu_raytrace.glsl` (every program). Draw variants: a vertex hook leaves its mesh out of the
  ray scene (`sg_scene_ray_set_exclude_variants`) unless `[Draw(Field, Trace)]`: then `comp_mesh_deform_code` (a compute
  program per variant) runs the hook per (vertex, record) into world-space vertices every `SGPU_RAY_DEFORM_EVERY`
  (2) main renders inside `render_pre_cull` (`ray_deform`), and the scene builds / refits their BLASes. Records come from
  a readback of the claims buffer after rebuilds and once a second (`ray_records`). `Trace = false` leaves any mesh out.
* Test: `node tests/gi/run.mjs`.

## OnRenderPixel (components that draw themselves)

`bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)` (detected like the lifecycle functions, any
parameters) gives the type a render program: `comp_render_prefix` (the compute prefix + the scene frame constants at
binding 29, `sgSunDirSbox/sgSunColor/sgCameraPosSbox`, `sgPixelAngle`, push constants and the accumulator buffer
references) and `comp_render_code` (user code + `main()`: camera-relative view ray, the instance loop, depth from hitT).
Compiled as a fragment pass (`st_pass.custom_main`) with two pipelines: [0] into the scene's opaque pass (hdr + ids
attachments, reverse-Z depth test + write), [1] accumulate only (the scene's attachments bound write-masked). The
module registers a scene render hook (`sg_scene_add_hook`: `render_prepare` binds, rebuilds, OnUpAt; `render_prepare_lit`
accumulates; `render_draw` draws); the game's bindings for these programs come from `sg_game_external_binds` (works
outside a recorded frame: editor view renders), + the frame constants (29) and the sun's shadow map (30).

* **Lighting.** `sgLightingStandard(SgSurface)` is the scene's lighting in render programs too, the same code as meshes
  (`shaders/scene/scene_lighting.glsl`'s `sceneShade` + `sceneApplyFog`, also used by `forward.frag` and mesh pixel
  hooks): sun with the PCF shadow map, the scene's point/spot lights (`sg_lights`, binding 19 of the game's layout:
  needs the scene module), hemispherical ambient, sky reflection, emissive, fog. Build the surface from the hit with
  `sgSurface(pos, normal, albedo, roughness, emissive)` / `sgSurfaceM(..., metalness, emissive)` (s&box space; uv 0,
  alpha 1; `viewDir` = against the ray being drawn, `-rd`, set per call in `_sgRenderAll` as `_sgRayDir`, so
  continuation rays light from their own direction; fog uses the distance from the camera). Traced surfaces *receive*
  meshes' shadows but *cast* none (the shadow pass only draws meshes; a traced shadow caster would need a depth-only
  run of every render program from the sun per shadow texel). Cost per traced pixel = a forward pixel: lights out of
  range or behind the surface (N.L <= 0) skip the BRDF, the 9-tap shadow lookup runs only where N.L > 0. The scene's
  shadow pass runs before `prepare_lit` and the opaque pass, so the map is this render's (each view fits its own).
  Screen (`[Draw(AfterLighting)]`) and audio programs are unchanged (stub `sgLightingStandard`: albedo + emissive).
* One rendering type, no continuations: `draw` runs it DIRECT. Otherwise `prepare_lit` runs every type (execution order) per
  ray level into the per-view accumulator buffer (`COMP_ACC_PLANES`, comp.h) and `draw` RESOLVEs with the shared resolve
  program (`link_pipe[COMP_LINK_RESOLVE]`, compiled from the plan's last rendering type's prefix). Push constants: acc
  buffer, mode = level | `COMP_RP_*` (`COMP_RP_UNROLLED`: the view's `SG_RENDER_UNROLLED`, read as `sgViewUnrolled`), args = the per-view indirect draw arguments of levels 1 and 2 (instance count
  reset to 0 each render, set by a subgroup-elected `atomicOr` where a pixel continues). The id plane's flags: bit 0
  selected, 1 drawn, 2 continues from level 0, 3 continues from level 1; programs write a plane only when it changed.
* Continuations (`sgContinueRay`, `sgBehind`, `sgAttenuateBehind`, `sgRayLevel`, `sgCanContinue`; 3 levels) are on when a
  component file's text contains `sgContinueRay` (`comp_file.continues`). Resolve: c0 + t0 * (c1 + t1 * c2).
* Fused traced pass (`comp_render_fused_code`, pipeline `link_pipe[4]`): when every rendering type is GPU# output
  (`//@item` markers), one extra fragment program runs all of them for a level in a single fullscreen pass. It keeps
  the pixel's accumulator planes in registers (each read on first use), runs every type's per-type pass body in order
  against them (the first with FIRST, gated types skipped as their gated draws are) and stores each plane once, with
  the value the separate passes would have left: same accumulators, args and image. Each type's code is a region:
  every name it declares (its `//@item` names and file-scope declarations: functions, globals, structs, gsc's memo and
  invariant helpers) is rewritten `<name>Zfz<j>` in the text, markers included, so the source pruner keeps exactly each
  region's used items; its self prefix (field macros, `SG_FRAME_BASE_<T>`, ...) is #undef'd after it. It draws the continuation levels (one pass instead of one per type); the camera level stays one pass per
  type, because the fused program needs its heaviest type's registers everywhere (island: 247 vs 96..168), which costs
  the full-screen types more occupancy than the passes it saves. `SGPU_TRACE_FUSE=0`: never fused; `=all`: the camera
  level too; `=groups`: the camera level in groups of adjacent types whose merged program keeps every member's warps per
  SM (the autotune's driver statistics; on the island every merge would cost occupancy, so all stay apart). Not built (logged) when it does not compile; the types then draw one pass each.
* Edit mode: `render_prepare` also rebuilds instances on scene changes and polls the files for hot reload (no frames are
  recorded by the game there). `sg_game_set_components_dir` gives a scene-only game (the editor's mirror) a `Code/`
  folder; `sg_game_set_entity_components` puts a "components" array on a live entity (`sg_scene_entity.components`;
  its scale becomes s&box scale, as for scene-file entities).
* Test: `node tests/components/run.mjs` (examples/traced-sphere, tests/components/portal, the editor path;
  tests/components/traced_light: a traced ball and a mesh ball of one material swap places under a sun with shadows, a
  point light and fog: per pixel they match within 1/255, the traced one receives a mesh's shadow and casts none).

## OnUpAt (the editor camera's Surface Up)

`vec3 OnUpAt(vec3 pos, out float weight)` (detected like OnRenderPixel) gives the type a compute program (`comp_up_code`,
`rpipe[2]`): one thread per instance writes vec4(normalize(up) · w, w) into a host-visible slot. `sg_game_query_up(game,
pos, flags, up)` (sgpu.h) records the camera position; the next render's `render_prepare` dispatches the programs (with
`sgViewUnrolled` from `SG_RENDER_UNROLLED`), and a later call sums the newest finished slot on the CPU (a handful of
vec4): normalize(Σ w·up + max(0, 1 − Σw)·Z). Four slots, each reused once its timeline value is reached. The editor
(SceneViewportWidget.SurfaceUp.cs) smooths the result, runs mouse look / orbit in a frame where it is world Z, and
keeps the horizon level to it. Test: `node tests/components/run.mjs` (TracedSphere's OnUpAt).

## OnAudio (procedural voices)

```glsl
[Property] float BaseHz = 70.0;
[State] float Speed;                                     // written in OnFixedUpdate
vec2 OnAudio(float t)                                    // stereo sample (left, right) at audio time t (s since play)
{
    float p = sgOsc(0, BaseHz + 0.5 * Speed);            // phase (cycles) of oscillator 0, continuous across pitch changes
    return sgAudioAt(Position, 0.2 * sin(6.2831853 * p), 2000.0);   // panned and attenuated from the listener
}
```

`vec2 OnAudio(float t)` (detected like OnUpAt) gives the type a compute program (`comp_audio_code`, `rpipe[5]`,
`COMP_PROG_AUDIO` prefix). Helpers (`shaders/components/sgpu_audio.glsl`, s&box space, stubs in every other program):
`sgOsc(k, hz)` (phase 0..1 of oscillator k = 0..3; the frequency ramps linearly from the one the last block ended
with, so pitch changes never jump the phase; call it once per oscillator per sample), `sgAudioNoise()` (white, -1..1,
deterministic per sample, instance and call), `sgAudioPan(pos)` (equal power, cos/sin: 0.707 each in front),
`sgAudioFalloff(pos, range)` ((1 - d/range)²), `sgAudioAt(pos, mono, range)` (mono · √2 · pan · falloff),
`sgAudioListenerPosition()` / `sgAudioListenerRotation()` (the game camera, `sg_camera`), `sgAudioRate()`,
`sgAudioFrame()` (absolute sample index). `t` is a float: use `sgOsc` rather than `sin(t * ...)` for tones in long sessions.

* **Fields**: OnAudio reads a private copy of the instance (`_sgAudioSelf`; writes are discarded, `[Local]` fields read
  the live buffer, don't write them). Its float scalars/vectors (not ints, bools, matrices, arrays, the `[Owner]` slot)
  blend from the previous block's values to the current ones across the block. The previous values come from a GPU copy
  of the instance buffer taken after each block (`comp_rt.aprev`). `Position` blends from the per-instance aux record,
  and so does the listener from a two-entry record. A state that changes every tick ramps instead of stepping (clicks).
  Instances that aren't alive + enabled (+ started, with OnStart) are silent.
* **Runtime** (`comp_module.c`, "OnAudio"): in `frame` (play mode only), when the audio module's player is live (an
  output device or a capture; it is opened on first use, `sg_audio_module_get`), one block of n samples (a multiple of
  64, at most 16384) is rendered. n tops (queued in the component stream + in flight) up to 4 × smoothed frame time +
  15 ms (30..250 ms). One dispatch per type in execution order, 64 threads per group, one thread per sample looping
  over the instances in index order: an instance's control flow is uniform across the subgroup. The first type writes
  the block, later ones add (deterministic, no atomics). Output: a host-visible slot of eight (`COMP_AUDIO_SLOTS`). The
  block's last sample writes each instance's next aux record (oscillators, position, entity; `SgAudioAux`, two halves
  that swap per block) and the listener. `update` pushes finished slots strictly in cursor order to
  `sg_audio_stream_push_ex(SG_AUDIO_STREAM_COMPONENTS)`. `reset` drops blocks in flight and restarts `t` at 0. No
  instances or no listener means no dispatch; types without OnAudio cost nothing.
* Networked games render their own audio on every machine from the replicated fields and their own camera.
* Test: `node tests/onaudio/run.mjs` (440 Hz tone with a per-tick amplitude at 60 and 144 fps: pitch, envelope,
  no gaps, no clicks; a pitch sweep; a voice panning left to right; a project without OnAudio stays silent). Example:
  `examples/features/Code/Thruster.glsl`.

## Textures

`Texture` / `DataTexture` fields hold a slot (uint) of `sg_comp_textures[64]` (set 1, binding 0, an update-after-bind
descriptor set owned by the module; every component pipeline has it as set 1, bound with `bind_textures` before
dispatch/draw). The field name is a macro for `sgTexture(slot)` = `sg_comp_textures[nonuniformEXT(slot)]`, declared in
every component program when any type has a texture field. Slots are append-only (an instance's slot never changes
meaning) and keyed by (kind, filter, wrap, canonical path); files load through the Shadertoy channel loader
(`st_texture_get`: images RGBA8 UNORM mipmapped, `data:` .bin RGBA32F). Resolution: `st_resolve_path` (absolute, project
folder, assets root, parents), then the editor's asset folder. Slot 0 = black stand-in (empty path, missing file:
warning). Live edits (`sg_game_set_component_property` with a JSON string) load and assign a slot. Instance dumps show
the path. Snapshots replicate the slot, which is the same on every machine that loaded the same scene.

The path `view:<k>` (k = 0..7) is texture view k of the scene (`sg_scene_view_texture`: its last finished image, RGBA16F
linear HDR, sized and paced by `project.json` `sgpu.views[k]`; scene README "Secondary views"). It is sampled like a
file texture (`Filter`/`Wrap` apply; no mipmaps). Its counterpart for surfaces is the direct view: a mesh pixel hook
returning `sgShowView(k)` (sgpu_draw.glsl) sets `_sgViewMark`, which the generated fragment program writes into the ids
target's flags (bits 8..11 = k + 1); the scene then draws view camera k into those pixels and calls the module's
`draw_view` hook there (the `[Draw(Field)]` variants again, with the view's frame constants at binding 29). The module
tells the scene which views may be shown (`sg_scene_set_direct_views`: the literal indices of `sgShowView(...)` calls in
files with mesh hooks, all eight for any other argument). `sgInView()` is true in render programs while a view renders.
View cameras from component code: `sgSetViewCameraSbox(k, eye, rot, fov, znear, zfar)`, `sgSetViewScreenSbox(k, centre,
halfRight, halfUp)`, `sgSetViewClipPlaneSbox(k, point, normal)`, `sgReleaseViewCamera(k)` (sgpu_gsharp.glsl). Test:
`node tests/views/run.mjs`.

## Implicit members (s&box space: inches, X forward, Y left, Z up)

`Position`, `Rotation` (quat xyzw), `Scale` are read/write. They are loaded from the scene instance (converted from
meters / +Y up) before the lifecycle call and written back (converted) only if they changed. `EntityId`, `Body`
(physics body via the scene instance, `SG_NONE` without one), `Enabled` (write `false` to disable the instance),
`ComponentIndex`. Fields are plain names (`Speed`, `Spun`) mapped by macros to this instance's storage.

Other components: for every type `T`, `T_Has(entity)`, `T_Find(entity)` (instance or `SG_NONE`), `T_AliveAt(instance)` (`T_Has` of an index from `T_Find`), `T_Count()`,
`T_Get_Entity(i)`, `T_Get_Enabled(i)` / `T_Set_Enabled(i, b)`, and `T_Get_<Field>(i)` / `T_Set_<Field>(i, v)`.
Helpers (`sgpu_components.glsl`): `sgEntityPosition/Rotation/Scale(entity)`, `sgSetEntityPosition/Rotation`,
`sgSetEntityVisible`, `sgEntityExists`, `sgEntityBody`, `sgRotationAxisAngle(axis, degrees)`, `sgRotationMul`,
`sgRotate`, `sgRotationLookAt(dir)`, `sgForward/Left/Up(q)`, `sgSetCameraSbox(eye, rot, fov, near, far)` (drives the GPU
game camera), and the conversions `sgToSbox/sgFromSbox`, `sgQuatToSbox/FromSbox`, `sgScaleToSbox/FromSbox`. The
physics GLSL adds `sgBodyPositionSbox`, `sgApplyImpulseSbox`, ... when the physics module is on. Every pass include is
available too: `iTickDelta`, `iTime`, `sgKeyDown(code)`, `sgEmit(...)`, scene and physics GLSL.

## GPU layout

Per type `T` (index = its stable type id, see below): `struct SgComp_T { uint _sgEntity, _sgSlot, _sgFlags,
_sgUser; <fields in declaration order, std430> }`, an instance buffer and an entity → instance hash map (open
addressing, `(id * 2654435761) & (n - 1)`), both reached through buffer device addresses in one table SSBO at
**binding 24** (module range): four global entries (0 inbox being written, 1 inbox applied this tick, 2 outgoing RPC ring, 3 net
RPC records of this tick), then per type `sg_comp_table[4+4T] = (instances lo, hi, count, capacity)`, `[4+4T+1] = (map lo, hi,
pairs, 0)`, `[4+4T+2] = ([Local] buffer lo, hi, [Buffer] blocks lo, hi)`, `[4+4T+3] = (message list heads lo, hi)` (`sgpu_components.glsl`).
Flags: 1 alive, 2 enabled, 4 started, 8 destroy pending.

**Stable type ids.** `Code/component-ids.json` (`{"format": 1, "types": {"Name": id}}`, `comp_parse.c`
`assign_type_ids`) gives every type its table row, its `T_Find` / `SG_COMPTYPE_T` value and its message tags. It is
append-only: a new type gets the next id (several at once in name order), a removed type keeps its entry (its row
stays empty, nothing finds it), a renamed type is a new type unless its entry is renamed by hand. Without the file
the ids start as the name order (the index every type had before), so the first run changes no shader. Generated
shaders read other types only through these ids, so adding a type anywhere in the alphabet leaves every other
program's SPIR-V byte-identical. The file belongs to the sources (commit it; the editor, players, exports and network
peers must agree on it). An unreadable file is reported and left alone (name order is used meanwhile); ids stay
below 4094 (the message key's 12-bit sender type; 0xFFE / 0xFFF are collisions and hand-written passes).
Net snapshots tag each type's section with its id.

**Dependency-scoped sources.** Every program is assembled from all types' shared GLSL and its own type's whole file,
then `comp_prune_shared` keeps only the shared blocks and GPU# items (`//@item Name` .. `//@items-end`, one per
struct, global constant and function) that the program's entry point reaches by name. The SPIR-V cache key hashes
that source without `#line` lines and whole-line `//` comments (`core/compile.c`), which glslang never puts into
SPIR-V. So a schema change, an added type, an edit to code another entry point uses, a comment or a shifted line
reruns glslang only for the programs that can see it. `node tests/invalidation/run.mjs` measures this on
a copy of a project (CPU only).

Each (type, event) is one compute pipeline built like a compute pass (`st_pass_source` with the game's binding
layout, so it sees uniforms, keyboard, state, events, scene and physics bindings) and dispatched with
`sg_game_dispatch`, 64 threads per group, one thread per instance. Per tick (`pre_tick`, before the project's tick
passes and physics): messages and RPCs sent since the last tick, then pending `OnDestroy`, then `OnStart` of new instances, then `OnFixedUpdate`, each over all types
in `//@ order` then name order. Per frame (`pre_frame`): `OnUpdate`.

## Scene data

Instances come from the scene's entities: `"components": [{ "type": "Rotator", "enabled": true, "Speed": 180,
"Axis": [0, 0, 1] }]`. Values are in s&box space; `Entity` values are entity ids. Unknown types / fields are reported
as warnings; values of the wrong shape fall back to the default. When the scene changes (`sg_game_set_scene_json`,
detected through `sg_scene_generation` at the start of the next frame), instances are rebuilt keyed by
(entity, ordinal of the type on that entity): `[Property]` fields come from the JSON, `[State]` fields and the started
flag are kept; removed instances of types with `OnDestroy` get it on the next tick. `sg_game_reset` rebuilds from the
scene (OnStart again).

## Hot reload, publishing, editor

* With a compiler folder (`tool_dir`), the module polls the component files every 0.5 s (`update`). Changed files are
  re-parsed and recompiled; on errors the previous version keeps running and the errors are logged. On success every
  field with the same name and type keeps its value (state and properties), new fields get defaults.
  Unchanged polls inspect original `.gs`/`.glsl` names, sizes and high-resolution modification times, project/input
  settings and compiler executable/assembly identity. They do not hash file contents or parse generated GLSL.
  Additions, removals and renames trigger discovery; metadata errors fall back to full discovery. The input stamp
  is taken before compilation so a save during compilation is noticed on the next poll.
  `node tests/components/run.mjs --reload-only` checks metadata invalidation and live GLSL state preservation.
* Hot reload doesn't block the frame (`reload_start` / `reload_poll`): with a window (player, editor) the reload's
  discovery, compiles and pipeline creation run on a thread of their own while the game keeps updating and rendering
  the loaded version; the first update after it finishes swaps the new set in (the same swap as before). A giant
  program's minute of driver time never freezes the game. Headless runs reload synchronously (an `--edit-at` edit
  lands at a deterministic frame); `SGPU_ASYNC_RELOAD=1` / `=0` force either. A reload whose files change what the
  scene must provide (a first G-buffer read or ray trace) reloads blocking. The pipeline queue belongs to the thread
  that started it (`pipe_queue.owner`), so the main thread's own pipelines (the debug view) never join a reload's queue.
* Compilation is one overlapped stream, with no serial chain: while `compile_programs` walks the programs, every
  GLSL cache miss is queued to a pool of glslang workers (`compile.c`, `sg_compile_async_begin`; logical CPUs - 1,
  longest source first, `SGPU_COMPILE_JOBS=N`) and the walk goes on with a pending module; a "-O" stage runs its plain
  and its -O glslang at the same time. Every pipeline is queued too (copies of its SPIR-V, bindings and state) and a
  pool of threads (logical CPUs - 1, at most 12) starts creating them with the first one, the largest module whose
  SPIR-V is ready first; creating a pipeline from a pending module waits for that compile (or runs it, when no worker
  has started it). The draw variants' pipelines join the same queue (one flush at the end of the walk). The SPIR-V and
  the pipelines are the same objects as before; only their creation overlaps. A failed compile reruns the walk
  synchronously, so diagnostics read as before. `SGPU_COMPILE_ASYNC=0` compiles in the walk again,
  `SGPU_PIPELINE_JOBS=N` sets the pipeline pool size, `SGPU_PIPELINE_JOBS=1` restores sequential creation.
  `SGPU_COMPILE_TRACE=1` prints the timeline: `[compile] X glslang N ms, -O M ms`, `[compile] async ...`,
  `[pipeline] begin/complete ...`, `[pipeline] created N pipelines ... (K left at the flush, which waited S)`,
  `[compile] start: types loaded in ...` and `[compile] reload: ...`. A project cache miss first looks in the
  machine-wide SPIR-V cache (`compile.c`: `%LOCALAPPDATA%\sgpu\spirv\<glslang build>`, same keys and files as the
  project cache; `SGPU_SHARED_CACHE=0` off, `=DIR` elsewhere), so worktrees and checkouts at the same code share
  glslang's work.
* **Progressive first load** (`comp_module.c` "progressive first load", `comp_pending`, `pending_poll`): the driver spends
  a minute or more per giant kernel (the ragdoll brain's) creating its pipeline, and the first load used to wait for
  all of them before the first frame. With a window the first load now returns as soon as every program is generated
  and queued (the walk, a second or two: 54 pipelines on the Synty beach), the game starts with every type's instances
  in place, and the pipeline pool goes on in the background, the smallest module first, so the cheap types finish in
  seconds while the giants compile (the wall time stays the giants'; the workers run below normal priority so the
  main thread keeps the CPU). **Readiness rule:** a type is ready once ALL its programs (lifecycle events, kernels,
  prelude, messages, draw variants, screen pass, gate, bounds, up, audio, particle, body hook) have pipelines, and it
  goes live atomically once it and every type its code addresses (`T_Send_*`, `T_Get_*`, `T_Find`, ... transitively:
  `comp_pending.refs`, `pending_closure_ready`) are ready: a cluster of types that talk to each other (the ragdoll, its
  brain, skin, figure and play types) goes live together with exactly the synchronous semantics (a sender never runs
  before its targets can receive, a reader never before the writer runs), while independent types (the sea, the
  walker, the ambient occlusion) start at once. Its pipelines are copied into its `comp_rt` in one step on the main
  thread, between frames. Until then nothing of the type runs (every dispatch tests its pipeline), so a brain never
  thinks without its balance stage; its OnStart runs on the first tick after it went live (`start_pending` waits for
  the pipeline) and its message lists, which a hand-written pass may have filled during ticks its message program did
  not run, are cleared first (`heads_reset`). Shared programs (message link, collide, gate args, kernel args, the fused traced and
  screen passes, the traced resolve `link_pipe[COMP_LINK_RESOLVE]`) go live one by one; each pass that needs one waits
  for it (no gate: every pass draws; no fused pass: one pass per type; no resolve: the traced types draw nothing yet).
  The camera-level fused groups (`SGPU_TRACE_FUSE=groups`) need the created pipelines' statistics and are skipped by a
  progressive load. A failed pipeline leaves its type dead; once the load is done a synchronous reload reports the
  diagnostics as before (and keeps the live types on failure). Hot reloads and lazy reloads wait for the load.
  `SGPU_PROGRESSIVE=1` on (headless too), `=0` off; unset: on with a window, off headless (tests and `--edit-at`
  recordings load synchronously and deterministically). `SGPU_PROGRESSIVE_HOLD_MS=N`: no program before N ms, a slow
  driver for tests. In a rollback game nobody joins meanwhile: a guest connects, and a host answers, only once all of
  it runs (src/net/net_module.c). `SGPU_COMPILE_TRACE=1` prints `[compile] progressive: N
  pipeline(s) queued`, `[compile] live: T (k program(s)) at X ms` and `[compile] progressive: n of m types live in X ms`.
* **Compile only what the scene uses** (`comp_file.lazy_skip`, `scene_used_types`, `lazy_check`, `lazy_reload`): a type's
  per-type programs compile only when the scene has an instance of it (enabled or not); shared programs compile as
  before and every program's GLSL is unchanged (same cache keys). de_dust2 places 7 of island-gs's 133 types. An instance
  of a skipped type appearing later (editor, `sg_game_set_scene_json`, reset) sets `lazy_pending` in `rebuild()` and the
  next `comp_update` / `comp_begin_frame` reloads the types like a source edit (non-blocking with a window, synchronous
  headless); the instances wait for their pipelines and get their OnStart once they exist (`build_type`: a never-started
  instance is start-pending). The fused traced / screen programs are skipped when a planned type is skipped. The traced
  passes' runtime picks accumulate vs direct from the compiled programs (a lone live type compiled into the accumulators
  still accumulates) and the generic resolve is a shared program (`link_pipe[COMP_LINK_RESOLVE]`, compiled from the
  plan's last rendering type). `SGPU_COMPILE_ALL=1`: compile everything (packaging, `comp_precompile`, always does).
* **Fused screen passes** (`comp_screen_fused_code`, `compile_screen_groups`, `render_post`): adjacent
  `[Draw(AfterLighting)]` types in the screen list share one fullscreen program, `px.color` chained in registers instead
  of a full-screen HDR write, barrier and read per type; a type that samples the scene colour (`sgSceneColor*`) starts a
  new run (it reads the image as it was before its run, as before its pass). Runs are cut from the compile-time plan
  (`plan_screen_types`, the runtime's order) and the chain is fused only while the runtime's screen list is exactly that
  plan (every planned type live, with instances); asleep types skip their region through the gate words (push: the gate
  address, 0 = all draw). Hand-written GLSL types (no `//@item` markers) are not fused. `SGPU_SCREEN_FUSE=0` turns it off,
  `SGPU_SCREEN_FUSE_DUMP=<file>` writes the first merged program's source.
* **-O size cutoff** (`compile.c`): a compute module of 480 KB or more plain skips the -O wait (its -O was always
  abandoned at the budget while the driver waited ~20 s for it); fragment stages keep the budget (the shadow / depth /
  capture variants shrink 10-50x). `SGPU_COMPILE_O_MAX_BYTES` (0 = no limit); `SGPU_COMPILE_O_BUDGET_MS` still overrides.
* `precompile` (`sg_compile_project`) compiles every program into the SPIR-V cache. A shipped game keeps `Code/` (the
  cache key is the generated source) and loads the cached SPIR-V without compilers.
* `sg_component_schema_json(path)` / `sg_components_schema_json(dir)` (include/sgpu.h) return the parser's schema (fields,
  types, kinds, defaults, attributes, metadata, events) so the C# editor builds inspectors from the same parser.
* Hand-written passes see the components too: the module's `glsl_dir` hook (`comp_glsl_dir`) adds the shared GLSL (every
  type's struct and `T_Count/T_Find/T_Get_*` accessors, addressing the runtime table by type id) to every project pass,
  so e.g. an Image pass can read component state. Component programs themselves get it through their own prefix.
* Live edits while playing: `sg_game_set_component_property(game, entity, type, ordinal, field, json)` (include/sgpu.h)
  writes one field of one instance (immediate upload; [State] untouched) and the scene document, so later scene round
  trips keep it.
* Net replication: `"replicate": ["components"]` uses the module's `snapshot_size/snapshot_record/restore_record`
  hooks: a 16-byte header ('SGCO', type count), 16 bytes per type (index, bytes, struct_size, count), then each type's
  instance buffer `[0, count*struct_size)` padded to 16; a client restores only types whose struct_size and count match
  its own. `sg_components_buffers(game, ...)` (comp.h) lists the buffers for other tools.
* Owner-predicted fields (no rubber-banding for a client's own player):

  ```glsl
  [Property, Owner] int Slot = 0;                         // the player slot that owns this instance (int/uint; -1 = nobody)
  [State, Predicted] float Yaw;                           // kept by the owner's client over snapshots
  [State, Predicted(Tolerance = 96)] vec3 Feet;           // ... unless it drifted > 96 from the host's value (any component)
  [State] int Score;                                      // host-authoritative as usual
  ```

  On the client whose player slot (`iPlayer`) equals an instance's `[Owner]` field, restoring a snapshot keeps that
  machine's own values of the `[Predicted]` fields; all other fields, and every instance owned by someone else, come
  from the host. The client simulates its own instance from its local input as usual (`OnFixedUpdate` /
  `OnUpdate`), so its player stays smooth while the host stays authoritative for everyone else (and for this player on
  every other machine). With `Tolerance`, a field whose local value differs from the host's by more than the tolerance
  in any float component takes the host value (the whole field at once): use it on positions so a mispredicted event
  (a knockback, a respawn the host did) is corrected. No input replay: predict only what the owner's own input drives.
  Rules (file:line diagnostics): one `[Owner]` per type, a 32-bit `int`/`uint` scalar; `[Predicted]` needs an
  `[Owner]` field in the type; header words (entity, flags) are never predicted. Runtime: the parser's per-type word mask
  and owner word (comp.h) feed one generic merge kernel (`shaders/engine/comp_merge.comp`, one thread per instance,
  buffer device addresses) that replaces the plain copy in `comp_restore_record` for types with predicted fields; it
  runs only on clients, inside the frame, no CPU work per instance. Test: `node tests/run.mjs predict`.

## Compile times: state and handover (2026-11-05)

What exists (see "Hot reload, publishing, editor" for the switches): asynchronous glslang pool + streaming pipeline
queue (one overlapped stream, `compile.c` / `compile_programs_async`), machine-wide SPIR-V cache
(`%LOCALAPPDATA%\sgpu\spirv`), non-blocking hot reload with a window, `SGPU_COMPILE_TRACE=1` timeline, and a crash
reporter in `sgpu-player` (symbolised stack on stderr). Island numbers, contended 8-CPU machine: cold start (types
loaded) 545 s -> 164 s; fresh `--cache` with the machine cache warm 2.3 s; one-program edit reload ~2 s.

Measuring: a truly cold start needs a fresh `--cache`, `SGPU_SHARED_CACHE=0` (or a fresh `=DIR`) and
`__GL_SHADER_DISK_CACHE_PATH=<empty dir>` (the NVIDIA driver's own cache honours it). Two builds compared on copies of
one warm cache are pixel-identical; reload runs can differ by an LSB because background autotune decisions that land
during a run apply at the next reload.

Tried and measured, not kept: `VK_PIPELINE_CREATE_DISABLE_OPTIMIZATION_BIT` as a quick first tier is ignored by the
NVIDIA driver (cold driver total 73.7 s vs 77.3 s, same GPU time); tiering needs a cheaper program, not a flag.

**Progressive first load (2026-11-07).** With `SGPU_PROGRESSIVE` the components module no longer holds the first
frame: on the Synty beach `load_types` returns in 0.6-1.2 s (62 pipelines queued) and the types go live as their
programs finish (see "Hot reload, publishing, editor"). What held the first frame on a *fresh* `--cache` after that
was the physics module (stack-sampled: `sg_run_process_ex` <- `sg_compile_hlsl` <- `sg_physics_create`, the whole
99 s of the giants): its world is created at the first render and a `--build-dir` player had no precompiled kernels
next to its dll, so it compiled all 69 with dxc on the main thread, then created their pipelines, starved by the
background driver compiles. Fixed the same day: `build.mjs` copies `sgpu-shaders/physics` next to every build's dll,
dxc output joins the machine-wide cache (`sg_compile_hlsl_ex`), and the physics kernels' pipelines load on loader
threads under the same env rule (`SG_PHYSICS_ASYNC_KERNELS`, src/physics/README.md): the world steps once
`sg_physics_ready`, like a type going live.

**Open: the DrawBounds programs (next step).** `PlanetTerrainPatch.DrawBounds4` is the slowest program of the island:
glslang -O 11-53 s (module 832 KB vs 257 KB plain) and 60-140 s of driver time. Cause, measured on its GLSL
(`SGPU_PIPELINE_DUMP`): the type's `[Draw]` bounds hook (`GroundBounds` -> `PlanetVirtualBounds.Patch` -> `Rectangle`
-> the geography query and cache sampling) is called once per `sgVgBounds`, and the VG traversal
(`shaders/scene/scene_vg_select.glsl`) calls `sgVgBounds` from 8 sites (group, refined group, cluster, tile, child
tiles, ...): spirv-opt and the driver inline the whole hook 8 times. With the hook reduced to `return source;` the
same program is 179 KB after -O and compiles in 3.6 s instead of 11-17 s (loop `[[dont_unroll]]` changes nothing:
it is inlining, not unrolling). Every type with a `[Draw]` bounds hook pays this (`*.DrawBounds*`). The fix belongs in
the VG traversal: evaluate the hook at one call site (gather the element to bound in each branch, call `sgVgBounds`
once in the loop), or compute hook bounds in a pre-pass into a buffer the traversal reads. Expected: DrawBounds
programs to roughly a fifth of their size and driver time, the largest single item left on the cold-start critical
path. `scene_vg_select.glsl` is the VG work's file (it was changing hourly on 2026-11-05): coordinate before editing.
