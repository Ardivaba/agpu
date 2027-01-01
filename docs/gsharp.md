# GPU# (`.gs`) — the language reference

GPU# is C# for GPU components. You write gameplay, rendering hooks and physics hooks as s&box-style C# classes in
`Code/*.gs`; the GPU# compiler turns each component class into an ordinary [GLSL component](../src/components/README.md),
and from there everything is the normal pipeline: the components module, glslang → SPIR-V, the inspector, networking,
hot reload, publishing. There is no GPU# runtime: every feature below is an engine feature that hand-written GLSL
components use too, and a project can mix `.gs` and `.glsl` components freely.

```csharp
// Code/Spinner.gs
[Title( "Spinner" ), Category( "Motion" ), Icon( "rotate_right" )]
public sealed class Spinner : GpuComponent
{
	[Property, Range( 0, 720 )] public float Speed { get; set; } = 90;   // degrees per second
	[State] public float Spun;                                            // GPU-resident, replicated

	protected override void OnFixedUpdate()
	{
		WorldRotation = Rotation.FromYaw( Speed * Time.Delta ) * WorldRotation;
		Spun += Speed * Time.Delta;
	}
}
```

Each instance of a component is one GPU thread (its kernels and OnPhysicsBody run on many: see "Compute kernels");
`this` is the instance. Units and axes are s&box's: inches, X forward,
Y left, Z up, angles in degrees.

## CPU components

Derive from `CpuComponent` instead of `GpuComponent` and the class runs on the CPU: the same members and lifecycle,
one call per instance on the game thread. Its fields are mirrored to the GPU every tick, so GPU components read them
as usual (`Target.Spun`); it can't have draw hooks, kernels, messages or textures, and for now it can use its own
fields, its transform, `Time`, `Input` and the maths. A component that stays within that runs unchanged under either
base class. How it works: [src/components/README.md](../src/components/README.md) ("CPU components"); example:
`examples/cpu-components`.

Derive from `MixedComponent` for both in one class: the usual methods run on the GPU, `OnCpuStart` / `OnCpuFixedUpdate`
/ `OnCpuUpdate` on the CPU. Fields marked `[Cpu]` are the CPU's (the GPU reads them the same tick); the others are the
GPU's (the CPU reads them a few frames late). `Comet.gs` in that example moves on the CPU and is shaded on the GPU by
the speed its CPU side writes.

## Animation

A component that overrides `Pose Animate( Skeleton sk, float dt )` builds its GameObject's pose with ordinary calls
(`sk.Clip( "Walk" ).Sample( t )`, `Pose.Blend`, `pose.Layer( over, sk.Mask( "spine" ), w )`, `IK.TwoBone`,
`pose.Inertial( state, 0.15f )` ...), every frame before every `OnUpdate`, on the GPU or the CPU from the same source;
`Bones.World( go, "hand_r" )` reads any skinned GameObject's bones of this frame from any component. See
[animation.md](animation.md) and `examples/animation-basics`.

## Scenes

`Scene.Load( "level1" )` loads another scene of the project by its name in project.json `sgpu.scenes` (checked at
compile time; `Scene.Load( int )` takes an index) and starts the game over in it a few frames later; `Scene.Index` is
the loaded scene's index. See [README.md](../README.md) ("Scenes") and `examples/scenes`.

## Files and projects

* `.gs` files live in the project's `Code/` folder (any subfolder), next to `.glsl` components. A file may hold several
  classes. Every non-abstract class deriving from `GpuComponent` is a component type, named by its class name (unique
  per project, also across `.glsl` files). `using Sandbox; using Sandbox.Gpu; using System;` are implicit.
* The compiler (`gsc`, built from `tools/gsharp` into `build/gsharp/`) compiles all `.gs` files of a project
  together (inheritance and cross-component code need the whole set). Its output — one GLSL file per component type —
  is cached in `<project>/.sgpu/cache/gsharp/<hash>/`, keyed by a hash of every input (`Code/*.gs`, `Code/*.glsl`,
  `project.json`, `ProjectSettings/Input.config`). A published game ships that folder with the SPIR-V cache, so it runs
  with neither gsc nor glslang; a `.gs` change that was never compiled fails with "no generated GLSL for the GPU# (.gs)
  sources".
* With compilers available (the editor, `sgpu-player --tools`), the module runs gsc as a persistent child process
  (`gsc --server`, Roslyn stays warm) when the hash changes: saving a `.gs` file hot-reloads like saving a `.glsl` one
  (same rules: on errors the previous version keeps running; fields with the same name and type keep their values).
* Diagnostics point at the `.gs` file: `Code/Player.gs:42:9: error: ...` for GPU#'s and C#'s own checks, and
  `Code/Player.gs:42: error: ...` for glslang's (the generated GLSL carries `#line` directives back to the `.gs`).

## Types

| GPU# | GLSL | Notes |
|---|---|---|
| `float`, `int`, `uint`, `bool` | same | `double`, `long`, `short`, `byte`, `char`, `decimal` are errors |
| `Vector2`, `Vector3`, `Vector4` | `vec2..4` | fields `x y z w`; swizzles `v.xy`, `v.zyx` (without repeats they are assignable) |
| `Vector2Int`, `Vector3Int` | `ivec2/3` | texel coordinates |
| `Color` | `vec4` | `r g b a`, `.Rgb`; a `Color` property is a colour picker |
| `Rotation` | `vec4` | quaternion xyzw; `*` composes and rotates vectors |
| `Angles` | `vec3` | `pitch` (positive = down), `yaw`, `roll` |
| `Transform` | `SgTransform` | `Position`, `Rotation`, `Scale`, `PointToLocal/World`, `NormalToLocal/World` |
| `GameObject`, `ModelRenderer`, `SkinnedModelRenderer` | `uint` | entity id (0 = none); as a field, a GameObject picker (`Entity`) |
| component classes (`Player`, `Pickup`...) | `uint` | a reference = the entity id of a GameObject with that component |
| `Rigidbody` | `uint` | physics body index, `Rigidbody.None` = `SG_NONE` |
| `Texture`, `DataTexture` | `sampler2D` | `[Property]` only; default value = a path string |
| `T[]` | `T[N]` | fixed size: `new float[4]`, `new[] { ... }`, or `[Size( 4 )]` on a field |
| your `struct`s | `struct` | fields and auto-properties become members; methods become functions |
| your `enum`s | `int` | members are constants |
| `string` | `SgText` | a text value of up to 128 characters (see "UI": literals, `+`, `$"..."`, formats); a literal argument of an API that takes a name stays a name (input actions, clip names, sound paths) |

**Literals and arithmetic.** Literals are C#'s: floats are written `1f`, `0.5f`, `2.5e3f` (or as integers, `1`). An
unsuffixed floating literal (`1.0`) is a `double`, which the GPU doesn't have: `float x = 1.0;` is C#'s CS0664 (CS0266,
CS1503 where it meets a float in an expression or argument), reported by gsc and the IDE alike with "write 1.0f", and
the IDE's "Add f suffix" fix (`GSharp.CodeFixes.dll`) suffixes one literal or all of them. Arithmetic is GLSL's:
integer division truncates, `int` overflow wraps, `%` is C#'s truncated remainder on every path (the sign of the left
operand: `-7 % 3` is `-1`): on signed ints it is written `a - b * (a / b)` (GLSL's own `%` floors under Vulkan and is
undefined for negative operands), on floats `a - b * trunc(a / b)` (GLSL's `mod` floors, use `Glsl.mod` for that),
on `uint` it is GLSL's. Both operands are written twice: keep side effects out of them. `tests/intmath` checks
`%`, `/`, `>>` and `<<` natively and in the browser, on the GPU and the CPU.
`MathF.Round` rounds half to even (C#), `MathF.Sign` returns an `int` (C#). Conversions are C#'s, made explicit
(`int → float` is `float(x)`, `(int)f` truncates).

## Fields

Instance fields and auto-properties of a component are its per-instance storage (one std430 struct per type):

| Declaration | GLSL | Meaning |
|---|---|---|
| `[Property] float Speed { get; set; } = 90;` | `[Property] float Speed = 90.0;` | saved in the scene, inspector field, replicated |
| `[State] Vector3 Velocity;` (or `[Sync]`) | `[State] vec3 Velocity;` | GPU-resident per-instance state, replicated, not saved |
| `[Local] float FlashTime = -100;` | `[Local] float FlashTime = -100.0;` | this machine's only: never replicated or overwritten by a snapshot |
| `float timer;` (no attribute) | `[Local]` | like s&box: a field without [Sync] is local to each machine |
| `[Property, Owner] int Slot { get; set; }` | `[Owner]` | the player slot that owns the instance (prediction, RPC routing) |
| `[State, Predicted( Tolerance = 64 )] Vector3 Feet;` | `[Predicted(Tolerance = 64.0)]` | the owner's client keeps its own value over snapshots |
| `[Sync( SyncFlags.Interpolate )] Vector3 Pos;` | `[State, Interpolate]` | state sync: machines that don't own the instance see it blended between snapshots |
| `[State, NetHash] uint Hash;` | `[State, NetHash]` | rollback compares this number for the type instead of hashing its records |

Networking per type: `[Network( NetMode.Rollback | Sync | Local )]` (GLSL `//@ net rollback|sync|local`); the game's
input: a `[NetInput]` struct read with `Network.Input<T>( slot )`. Everything about multiplayer:
[multiplayer.md](multiplayer.md).

**Array sizes.** A field holds up to 64 scalars when it is a `[Property]` or has a default (`float[16]`, `Vector4[16]`):
those go through the inspector, the scene file and the parser's flattened defaults. A `[State]` or `[Local]` array
**without** a default holds up to 16384 scalars (`[Local, Size( 4096 )] public float[] Heights;`), zero-initialised on
spawn. Every instance carries it in its record, so it costs memory per instance. A `[State]` array is replicated in
every net snapshot: snapshots are delta-encoded against recent baselines, so data that rarely changes costs little on
the wire, but one that changes every tick sends all of it. Over 1024 scalars the compiler warns; make it `[Local]`
unless every machine needs it. A big array can't be `[Predicted]` past the record's first 4160 words. Live edits
(`sg_game_set_component_property`) and the inspector don't set big arrays, and dumps show them in full. Test:
`node tests/bigarrays/run.mjs`.

Inspector attributes map one to one: `Range(min, max)`, `Step`, `Title`, `Group`, `Description` (or a `/// <summary>`
doc comment), `Hide`, `ColorPicker`, and for textures `Wrap("repeat"|"clamp")`, `Filter("nearest"|"linear"|"mipmap")`.
Defaults are constant expressions (`new Color( 0.3f, 0.7f, 1 )`, `Vector3.Up * 4`, `"textures/noise.png"`).

C# doesn't allow changing a member of a struct returned by a property (`Velocity.z = 0` on `Velocity { get; set; }` is
CS1612). Declare state you change piecewise as a field (`[State] public Vector3 Velocity;`), or assign whole values
(`Velocity = Velocity.WithZ( 0 )`). A field named `Body` hides the implicit physics body (use `Rigidbody` for that).

## Component classes

Class attributes: `[Title]`, `[Category]`, `[Icon]`, `[Description]` (or the class's doc comment), `[Order( n )]` /
`[RenderOrder( n )]` (execution order, also the order of mesh, traced and screen rendering types; lower first, ties by name),
`[Include( "file.glsl" )]` (an `#include` in the generated GLSL, for GLSL interop).

`RenderOrder` is an alias of `Order`, not a separate rendering priority. If both attributes are present,
`Order` takes precedence. Mesh submission follows this order within its opaque or shadow pass; depth tests
still decide visibility. Ordering does not change mesh ownership when multiple hooks claim the same object.

Members every component has (`GpuComponent`):

| Member | On this component | On another component |
|---|---|---|
| `WorldPosition`, `WorldRotation`, `WorldScale` | read/write (`Position`...) | read (`sgEntityPosition(e)`...) |
| `WorldTransform` | read | read |
| `GameObject` | `EntityId` | its entity |
| `Enabled` | read/write | read |
| `ComponentIndex` | instance index | its index |
| `Rigidbody` | the GameObject's body | its body |
| `Get<T>()` / `GetComponent<T>()` | the T on this GameObject (an invalid reference if none) | same |
| `IsValid()` | — | the reference points at a live T |

### Callbacks

| Override | GLSL | Runs |
|---|---|---|
| `OnStart()` | `void OnStart()` | first tick of a new instance |
| `OnFixedUpdate()` | `void OnFixedUpdate()` | every tick (`Time.Delta` = the tick length) |
| `OnUpdate()` | `void OnUpdate()` | every frame before rendering (`Time.Delta` = the frame time) |
| `OnDestroy()` | `void OnDestroy()` | the tick after the instance was removed |
| `OnPhysicsStep()` | `void OnPhysicsStep()` | inside the GPU solver, every substep, for instances with a body (`PhysicsStep.Velocity`, `AddForce`...) |
| `OnPhysicsBody( StepBody body )` | `void OnPhysicsBody(uint body)` | inside the GPU solver, every substep, one thread per (dynamic body, instance) (see "Physics per body") |
| `[Kernel( Threads = n )] void K( uint id )` | `[Kernel(Threads = n)] void K(uint id)` | n GPU threads per instance at its stage (see "Compute kernels") |
| `OnCollisionStart( Collision c )` | `void OnCollisionStart(SgCollision c)` | this GameObject's body started touching another one in the last physics step: once per pair until they separate (see "Collisions") |
| `OnCollisionStop( Collision c )` | `void OnCollisionStop(SgCollision c)` | the two stopped touching, or the other body was destroyed |
| `OnUpAt( Vector3 p, out float w )` | `vec3 OnUpAt(...)` | the editor's Surface Up camera |
| `OnAudio( float t )` → `Vector2` | `vec2 OnAudio(float t)` | this instance's stereo sample at audio time t, for every sample (fields ramp across audio blocks; read-only: `Audio.Oscillator`, `Audio.Noise`, `Audio.At`...) |
| `OnParticle( ref Particle p )` | `void OnParticle(inout SgParticle p)` | per particle of this GameObject's ParticleEmitters, every simulation step, before integration; read-only on fields; also in the editor (see "Particles") |
| `OnRenderPixel( in Ray ray, ref float hitT, ref Vector3 color )` | (see Draw) | ray traced drawing |

None of the gameplay callbacks run in the editor's edit mode; draw methods do.

### Compute kernels (parallel GPU work)

Lifecycle methods run one GPU thread per instance. For work over thousands of items (a water grid, a flock, a
particle pass, a scan) give the component **kernels**: methods that run on many threads per instance.

```csharp
public sealed class Ripples : GpuComponent
{
	const int N = 128;
	[Buffer( N * N )] public float[] Height;        // MB-scale GPU arrays, per instance, zeroed on spawn
	[Buffer( N * N )] public float[] Speed;
	[State] public int Live = N * N;                // 0 while asleep: the kernels cost almost nothing

	[Kernel( Threads = N * N, Count = nameof( Live ) )]
	void Step( uint id )
	{
		int x = (int)id % N, y = (int)id / N;
		float n = Height[Math.Max( x - 1, 0 ) + y * N] + Height[Math.Min( x + 1, N - 1 ) + y * N]
		        + Height[x + Math.Max( y - 1, 0 ) * N] + Height[x + Math.Min( y + 1, N - 1 ) * N];
		Speed[id] += (n / 4 - Height[id]) * 20 * Time.Delta;
	}

	[Kernel( Threads = N * N, Count = nameof( Live ) )]      // runs after Step finished (declaration order)
	void Integrate( uint id ) => Height[id] += Speed[id] * Time.Delta;
}
```

* `[Kernel( Threads = n, Local = 64, Stage = KernelStage.Tick, Count = nameof( Field ) )] void K( uint id )` (or no
  parameter): `id` = 0..Threads-1. The engine dispatches (Threads / Local) workgroups **per enabled instance** (a type with
  one instance runs once; `this` is the instance, fields read as usual). Instances that are disabled, destroyed or not
  started yet (with OnStart) return at once, a whole workgroup at a time.
* **Stages.** `Tick` (default): every tick after every type's OnFixedUpdate, before the project's tick passes and the
  physics step. `AfterPhysics`: every tick after the physics step. `Frame`: every frame after OnUpdate, before the frame
  passes and rendering. `AfterOpaque`: inside every main render (each view; not texture views), after the opaque
  meshes, traced draws and direct views, before translucent meshes and screen draws: the kernel reads the thin
  G-buffer, depth, velocity and history (see "Frame history, G-buffer and the ray scene" below; screen probes,
  temporal filters). Without `Threads` an AfterOpaque kernel runs one thread per pixel of the view (`id = y * width +
  x`, `Scene.PixelUv( id )`). Within a stage, types run in execution order (`[Order]`), each type's kernels in declaration
  order, with a barrier after every kernel: a kernel sees everything the previous ones wrote. Nothing runs in edit mode.
* **Count.** `Count = nameof( Live )` names an int/uint field: only the first `Live` threads run this time (workgroups
  past it return at once). Set it to 0 while a room sleeps.
* **[Buffer( n )] T[]** fields: up to 64M scalars each (1 GB per instance in all), `float int uint Vector2/3/4 Vector2Int/3Int`
  and references. Per instance, zeroed on spawn and on reset, kept across hot reloads and scene changes while the
  type's buffer layout stays (instances keep theirs), never saved, never replicated (each machine simulates its own).
  Read and write elements anywhere in the component (`Height[i]`, `Height.Length`); other components and hand-written
  passes read elements (`ripples.Height[i]`, GLSL `Ripples_Get_Height_At(inst, i)`). The inspector doesn't show them;
  `--dump-components` shows the first 65536 elements.
* **Textures that kernels write**: a `Texture` property whose value is `"image:<name>:<width>x<height>"` is an RGBA32F
  image created zeroed and shared by name (every field naming it gets the same slot). Kernels write texels with
  `Field.Store( texel, value )` (this component's own fields); every program samples it with the field's `Filter` and
  `Wrap` (`Sample`, `SampleLinear`, `SampleGrad`, `Load`), with hardware bilinear filtering and no mips. Use it for
  data that is sampled many times per pixel: a baked heightfield, an ocean's wave cascades, a half-resolution cloud
  layer. Writes in one kernel are visible to the kernels and draws after it (the barrier after every kernel).
  Options after the size: `:rgba16f` stores half floats (half the memory and bandwidth, full-rate filtering) and
  `:aniso` gives `SampleGrad` 16x anisotropic filtering (still without mips), e.g.
  `"image:planet-material-albedo:1044x10440:rgba16f:aniso"` (`PlanetMaterialCache.gs`, the ground's runtime virtual texture).
  ```csharp
  [Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Bake { get; set; } = "image:terrain:2048x2048";
  [Kernel( Threads = 2048 * 2048, Local = 256, Count = nameof( BakeCount ) )]
  void BakeHeights( uint id ) => Bake.Store( new Vector2Int( (int)(id % 2048), (int)(id / 2048) ), new Vector4( Height( id ), 0, 0, 0 ) );
  ```
  Runtime: binding 1 of the components' texture set holds the same slots as storage images (compute programs only,
  `sgImageStore(slot, texel, value)` in GLSL; a 1x1 stand-in in the other slots). Example: `examples/island-gs`.
* `Texture.SampleGrad( uv, ddx, ddy )` samples with explicit derivatives (traced draws: the pixel's footprint on the
  surface), so mips and anisotropic filtering follow the surface.
* **[Shared( n )] T[]** fields: workgroup memory (GLSL `shared`), one array per workgroup, at most 32 KB per type. Only
  kernels (and what only they call) use them. `Kernel.Barrier()` waits for every thread of the workgroup and makes
  their [Shared] and [Buffer] writes visible: call it where every thread of the workgroup gets (uniform control flow).
  `Kernel.LocalIndex`, `GroupIndex`, `GroupSize`, `GroupCount`, `Count` (the threads running this time).
* **Atomics**: `Atomic.Add/Min/Max/And/Or/Xor/Exchange/CompareExchange( ref target, value )` on int/uint fields, [Buffer]
  and [Shared] elements of this component; they return the old value.
* **Rules.** Threads that write the same field or element race, as in HLSL / GLSL: give each thread its own elements,
  or use Atomic. The transform and `Enabled` are read-only in kernels (they run on many threads); no UI calls. Kernel
  code is compiled into the compute programs only (`#ifdef SGPU_COMPUTE` in the generated GLSL). With a barrier
  anywhere in the type's kernels, every thread of a started workgroup runs (check `id < Kernel.Count` yourself past
  Count); without one, threads past Count return before the call.
* Native dispatch: instances occupy rows of one dispatch per kernel. For Count-limited kernels with at least 256
  workgroups, a small GPU prepass skips the dispatch when every live instance has zero work. It reads Count immediately
  before that kernel, including writes from lifecycle methods and earlier kernels, without CPU readback. Signed counts
  clamp to 0..Threads; unsigned counts clamp to Threads without a signed conversion. Active dimensions, `Kernel.GroupCount`,
  instance indices and workgroup-barrier behavior stay unchanged. Smaller kernels keep direct dispatch; inactive rows
  still return in their generated entry point. `SGPU_KERNEL_INDIRECT=0` restores direct dispatch for performance A/B.
  See the [zero-work dispatch test](../tests/kernelcount/README.md) for mixed-instance, mutation and GroupCount validation.
  The general kernel test is `tests/gsharp/kernels` (fill, Count limits, atomics, a three-kernel prefix scan with
  [Shared] memory and other components' elements): `node tests/gsharp/run.mjs kernels`.

### Physics per body (OnPhysicsBody)

`OnPhysicsStep` runs one thread per instance; a force field that loops `for ( i < PhysicsStep.BodyCount )` walks every
body slot on that one thread, every substep. `OnPhysicsBody` runs the same work in parallel, one thread per
(dynamic body, enabled instance), inside the solver at the start of every substep (after the type's OnPhysicsStep):

```csharp
protected override bool PhysicsBodyBounds( out Vector3 mins, out Vector3 maxs )
{
	mins = WorldPosition - Half - 40; maxs = WorldPosition + Half + 40;   // world box, s&box units
	return Awake;                                                       // false: the whole dispatch row returns at once
}

protected override void OnPhysicsBody( StepBody body )
{
	if ( body.Radius < 7.5f ) return;
	body.AddForce( Vector3.Down * G * body.Mass );
	Atomic.Add( ref InRoom, 1u );                                       // a count: many threads, one field
}
```

* `body` is a `StepBody` (`Position`, `Velocity`, `AngularVelocity`, `Mass`, `Radius`, `Index`, `Category`, `AddForce`,
  `Rigidbody`): write it freely, no other thread of this instance has it. Two instances whose boxes overlap both see a
  body in both (the author's business, as before). Only dynamic bodies are visited, ragdoll parts included (they live in
  their own pool above `PhysicsStep.BodyCount`; a loop of your own reaches them with `for ( t < PhysicsStep.BodyThreads )
  PhysicsStep.BodyAt( t )`); with `PhysicsBodyBounds` only those
  whose sphere (centre, Radius) touches the box. `PhysicsBodyBounds` is read-only on fields; without it every dynamic
  body is visited.
* `PhysicsStep.Delta` and `PhysicsStep.Body( i )` work as in OnPhysicsStep (whose `Velocity`... are this GameObject's own
  body). Fields read as usual; writes race (use Atomic, or do per-instance bookkeeping in OnPhysicsStep, which runs first).
  The transform and Enabled are read-only.
* Cost: one dispatch per type per substep of (body slots / 64, instances) workgroups; a row whose bounds return false
  returns at once. Test: `node tests/gsharp/run.mjs kernels` (16 of 32 balls lifted).

### Skipping the draws of asleep types (ShouldDraw)

Every type with a screen draw or a traced draw costs a full-screen pass per frame. `protected override bool
ShouldDraw() => Awake;` (read-only) is evaluated on the GPU once per frame for every enabled instance; while no instance
of the type returns true (or none is enabled), its screen pass and its traced pass are skipped on the GPU (indirect draws
with GPU-written counts; the screen chain keeps the right image through skipped passes). The first traced type in
execution order always runs (it starts the accumulators). Edit mode draws everything. Without ShouldDraw a type draws
while it has an enabled instance.

### Pixels a traced type can't touch cost nothing (TraceBounds)

A traced type (OnRenderPixel, `[Draw]` ray methods) runs on every pixel of the camera ray pass, even where it draws
nothing. Say where it can draw and the rest of the screen skips it:

```csharp
// the world box (s&box units) every camera ray its draws return true for passes through; false = draws nothing now
protected override bool TraceBounds( out Vector3 mins, out Vector3 maxs ) { ... }
// or up to 64 boxes per instance (one GPU thread each): scattered draws (planets, a swarm) cull box by box
protected override bool TraceBounds( int part, out Vector3 mins, out Vector3 maxs ) { ... }
```

It is evaluated on the GPU in every render with that render's camera (`Render.CameraPosition`, `Render.PixelAngle`,
`Render.Unrolled` are the view's), before the shadow pass so it costs nothing on the frame's critical path. Each box is
projected (clipped to the space in front of the eye: a box wholly behind the camera costs nothing, one around the camera
covers the view) into a mask of 16 x 16 pixel tiles. At the camera level a type skips every tile its mask leaves clear,
and each tile starts the accumulators with the first type that draws there, so even the first type in execution order
is skipped where it draws nothing. The result is exact (byte-identical to `SGPU_TRACE_BOUNDS=0`) as long as the boxes
hold the draws; continuation rays (`Render.ContinueRay`) always run every type. Read-only on fields, like draw methods.
On the island: the starfighter returns its hull BVH's depth-3 node boxes, the distant planets one box per body (sphere,
rings, the footprint of an unresolved point).

### Collisions

s&box's `Component.ICollisionListener`, GPU native: the physics step finds its contacts on the GPU, and the
callbacks reach the components as messages, with nothing read back.

```csharp
public sealed class Pin : GpuComponent
{
	[Local] float ClackTime = -100, ClackLoud;

	protected override void OnCollisionStart( Collision c )
	{
		if ( c.Contact.NormalSpeed < 20 ) return;                       // inches per second along the normal
		ClackTime = Time.Now;                                           // OnAudio plays it
		ClackLoud = MathX.Clamp( c.Contact.NormalSpeed / 400, 0, 1 );
		var ball = c.Other.GameObject.Get<Ball>();                      // invalid if the other isn't a ball
	}
}
```

* `Collision` has `Self` and `Other` (`CollisionSource`: `GameObject`, `Body`) and `Contact` (`CollisionContact`:
  `Point`, `Normal` from Self towards Other, `NormalSpeed` = the impact speed (how fast the two approached along the
  normal when the step began, in/s, ≥ 0), `Impulse` = the normal impulse the step applied between them (kg·in/s,
  about mass × impact speed for a hit: how hard they hit; for a resting pair, the weight of one on the other over the
  step).
* `OnCollisionStart` arrives once per touching pair until the pair separates. Resting contacts don't repeat it, and
  neither does a sleeping stack (pairs of two resting bodies are carried over). `OnCollisionStop` comes when they
  separate, or when one of the bodies is destroyed (its Contact is zero). Both run before the next tick's
  `OnFixedUpdate`, like `[Message]`s (applied in the same pass, so they may change fields and send messages). Both
  sides get their own call when both have listeners: ball and pin, pin and pin. Bodies without a GameObject (spawned
  with `Physics.SpawnBox`) get none, but appear as `Other` with an invalid GameObject.
* `foreach ( var c in Physics.Contacts( Rigidbody ) )` lists what touches a body in the last physics step (one entry
  per touching body, Self = that body; resting and sleeping contacts included); `Physics.ContactCount( body )` counts
  them. Use them in any gameplay code, in `OnPhysicsStep` too (the previous step's contacts there).
* Cost: nothing while no type has a collision callback or uses `Physics.Contacts`. Otherwise three small kernels end
  each physics step (contact list, start/stop against the previous step's pairs), and one dispatch before the tick
  turns new starts and stops into messages. Bounds: 2048 touching pairs per step (more are counted as overflow and
  get no events), and the message inbox (4096 per tick, shared with `[Message]`s). Runtime:
  [src/physics/README.md](../src/physics/README.md) "Contact events"; test: `node tests/gsharp/run.mjs collide`.

### Particles

GPU particles (runtime: [src/particles/README.md](../src/particles/README.md)): emitters are GameObjects with the
built-in **ParticleEmitter** component (its [Property] fields: Rate, Burst, Lifetime, Shape, Speed, Gravity, Turbulence,
Size and Color curves, Sprite / flipbook, Blend, Lighting, collisions, Neighbours...; in the editor also s&box's
ParticleEffect). Everything spawns, simulates, sorts, lights and draws on the GPU; gameplay only asks:

```csharp
public sealed class Sparker : GpuComponent
{
	[Property] public ParticleEmitter Sparks { get; set; }        // a GameObject reference, like ModelRenderer

	protected override void OnCollisionStart( Collision c )
	{
		if ( c.Contact.NormalSpeed > 40 ) Sparks.BurstAt( 120, c.Contact.Point, -c.Contact.Normal );
	}
}
```

* `Particles.Emit( position, velocity, color, size, lifetime )` (one soft dot), `Particles.Emit( emitter, position,
  velocity )` (the emitter's style), `Particles.Burst( gameObject, count )`, `Particles.BurstAt( gameObject, count,
  position, direction )`, `Particles.Clear( gameObject )`, `Particles.Emitter( gameObject )`. On a
  `ParticleEmitter` reference: `Burst`, `BurstAt`, `Emit`, `Clear`, `RateScale` / `Enabled` / `Tint` (GPU
  overrides), and the last simulation's statistics `Count`, `AverageSpeed`, `Centre`, `Nearby` (how many fly near
  the camera: Σ 1 / (1 + (d / 100 in)²)) and `NearbySpeed`: readable anywhere, OnAudio included (a swarm's wings).
* Requests go to a GPU queue with one atomic each and spawn at the next render, in the same frame (OnFixedUpdate,
  OnCollisionStart, messages, OnUpdate). Nothing is read back.
* **Per-particle behaviour**: `OnParticle( ref Particle p )` runs for every particle of this GameObject's emitters,
  one GPU thread each, before the engine integrates it (its gravity, drag, collisions). `p.Position`, `Velocity`,
  `Color` (multiplies the gradient), `Scale`, `Rotation` are writable, `Lifetime` at or below `Age` kills it;
  `Age`, `Index`, `Seed` (random bits fixed at spawn), `GameObject` read. `this` is the component (fields
  read-only, like a draw method; it may emit particles). `Particles.Delta` is the step. `Particles.Flock( p.Position )`
  returns the neighbourhood of the emitters with a `Neighbours` radius (a per-frame grid of the particles: average
  `Centre` and `Velocity`, `Count`, and `Away`, a separation push): boids in one call. Emitters with `Lifetime`
  0 keep their particles until killed (`Particles.Clear` when a show sleeps).

  ```csharp
  protected override void OnParticle( ref Particle p )
  {
  	var f = Particles.Flock( p.Position );
  	var steer = (f.Centre - p.Position) * 1.2f + (f.Velocity - p.Velocity) * 2 + f.Away * 160;
  	steer += (WorldPosition - p.Position) * 0.5f;                      // stay round the GameObject
  	p.Velocity += steer * Particles.Delta;
  }
  ```
* Cost: nothing in a game without emitters and without code that mentions particles. 100k particles with an
  OnParticle flock: about 1 ms of GPU at 1080p (examples/particles `Flock.gs`).

### Draw methods

`[Draw]` methods draw. Their parameter type decides where they run:

| Signature | Runs | GLSL |
|---|---|---|
| `bool F( in Ray ray, ref float hitT, ref Vector3 color )` (and `OnRenderPixel`) | per pixel of every view, ray traced | the type's `OnRenderPixel` (several are called in order) |
| `[Draw( nameof( Body ) )] VertexOutput F( in SkinnedVertex v )` (or `in Vertex`) | vertex stage of the mesh in field `Body` (no argument: this GameObject's mesh); also the shadow pass | `[Draw(Body)] SgVertexOut F(SgVertex v)` |
| `[Draw( nameof( Body ) )] Color F( in Surface s )` | that mesh's pixels (opaque, back faces culled), and shadow coverage | `[Draw(Body)] vec4 F(SgSurface s)` |
| `[Draw( nameof( Body ) )] GeometryBounds F( in GeometryBounds bounds )` | conservative GPU hierarchy/cluster bounds for virtual geometry after custom vertex deformation | `[Draw(Body)] SgGeometryBounds F(SgGeometryBounds bounds)` |
| `[Draw( After = Stage.Lighting )] Color F( in ScreenPixel px )` | screen space, HDR, after opaque + traced, before tonemapping | `[Draw(AfterLighting)] vec4 F(SgScreenPixel px)` |

* **Traced.** `hitT` comes in as the nearest distance drawn so far by rendering components (1e30 if none) and `color`
  as what they drew. Return true to make `color` the pixel's colour; lower `hitT` to put a surface there: its depth
  then tests against meshes and the pixel's pick id is this GameObject. Returning true *without* lowering hitT only
  recolours pixels no mesh covers (the sky): a translucent bubble over meshes isn't possible this way, make it an
  opaque surface. `Render.ContinueRay( origin, direction, throughput )` sends the ray on (lenses, portals); continuation
  rays see only rendering components (no meshes, no sky — add a sky component, see `examples/gsharp/Code/Sky.gs`);
  `Render.CanContinue` is false at the deepest level (draw a fallback, e.g. `Render.Background( dir )`).
  Light a hit like a mesh with `Lighting.Standard( new Surface( hitPosition, normal, albedo, roughness, emissive ) )`
  (or `new Surface( p, n, albedo, roughness, metalness, emissive )`): the same code as mesh pixels — sun with the
  shadow map, the scene's point/spot lights, ambient, sky reflection, emissive, fog — so a traced ball and a mesh ball
  of one material look the same. The surface's `ViewDir` is against the ray (continuation rays included); set it
  yourself for a surface seen along another direction. Traced surfaces receive meshes' shadows but cast none.

  `Render.OpaqueDistance` optionally bounds primary-ray tracing by the nearest opaque mesh, including custom
  vertex deformation and alpha cutouts. It is a ray distance in s&box units, or `1e30` for uncovered pixels and
  continuation rays. Use `Math.Min( hitT, Render.OpaqueDistance )` as a traversal limit; `hitT` itself keeps its
  usual component-only meaning. Reading this property schedules opaque meshes before traced accumulation and
  preserves their color, depth and picking IDs during the final resolve. Meshes are still drawn once. Projects
  that do not read it retain the original rendering order.

  ```csharp
  var p = ray.Project( t );
  color = Lighting.Standard( new Surface( p, (p - WorldPosition).Normal, Albedo, 0.5f, Vector3.Zero ) ).Rgb;
  hitT = t;
  ```
* **Mesh.** Vertex methods return `Render.Project( worldPosition )` (normal and uv kept) or `Render.Project( p, n )`;
  pixel methods usually end with `Lighting.Standard( s )` (sun, shadows, lights, ambient, fog; the same in traced draws), e.g.
  `Lighting.Standard( s with { Albedo = s.Albedo * 0.5f } )`. `v.Index` is the vertex's index in its mesh (a part of a
  glTF: its primitive's range). `[Draw( nameof( Body ), TwoSided = true )]` (on either method) draws the back faces too:
  `Render.FrontFacing` is false on them (cutaways cap their cut this way: `examples/cube`'s Gib.gs). `Render.Discard()`
  drops the pixel (clipping, dissolves; a no-op outside mesh pixel methods).
* **Deferred mesh pixels.** `[Draw( Deferred = true )]` on a pixel method shades each visible pixel once instead of
  each rasterised fragment. After the opaque pass the mesh draws only its depth and the method's inputs (position,
  normal, uv, ids, velocity and their screen gradients) into a capture image, depth tested against everything opaque;
  the capture also marks the 8x8 screen tiles it covers, and one pass of tile quads then runs the method on the pixels the
  mesh won, in whole 2x2 quads (uncovered tiles cost nothing). A quad lane the mesh didn't
  win takes a won neighbour's inputs moved along that neighbour's triangle to its own pixel (what the rasteriser's
  helper lane would see), so derivatives stay those of the surface. Use it for expensive materials on tiny or grazing
  triangles (a sea grid towards the horizon: two-pixel triangles leave most of each 2x2 quad as helper lanes).
  Every coverage discard must come before the method's `Render.IsDepthPass` return (the capture runs the depth
  program). Differences from forward shading: where a quad holds pixels of two triangles, each pixel's derivatives
  see its neighbour's own surface point instead of its own triangle's plane (island ocean: 1% of pixels, mostly
  within 1/255, in the sun's glitter at the horizon). Views (direct and texture views) draw the mesh forward; its
  forward pipeline is built only when a program can show or set a view camera (sgShowView / sgSetViewCamera).
  `SGPU_DEFERRED=0` shades every deferred method forward, `SGPU_DEFERRED_TYPES=A,B` only those types' deferred, and
  `SGPU_DEFER_TILES=0` resolves over the whole screen (A/B).
  Shadow-casting meshes run the same pixel hook in a depth-only pass, including material alpha tests and
  `Render.Discard()`. `Render.IsShadowPass` is a compile-time constant: after applying all cutouts, use
  `if ( Render.IsShadowPass ) return Color.White;` to skip normal maps and lighting. The returned shadow colour is
  ignored; `s.ViewDir` points towards the sun. `Lighting.Standard` is a stub in this pass, and the active shadow map
  is not bound for sampling. GLSL helpers can guard their own shadow reads with `!defined(SG_COMP_MESH_SHADOW)`.
* **Screen.** One pass per type in order, instances in index order; `px.Color` chains through them.
  `Scene.Color.Sample( uv )` / `SampleBlur( uv, radius )` read the image as it was before this type's pass. Gate
  per-player effects: `if ( Slot != Players.Local ) return px.Color;`.
* **Virtual geometry bounds.** A `GeometryBounds` hook targets the same renderer as its vertex hook. Copy its input
  to a local, then return conservative `Center`, `Radius`, and `Error` in s&box world units after your deformation.
  Input bounds already include the instance transform. `UvMin`/`UvMax`, `SourceMin`/`SourceMax` (inclusive original
  vertex IDs), and `MaxUvEdge` cover the complete hierarchy region, including descendants; use them to bound
  procedural maps analytically rather than trusting placeholder vertex positions. `GeometryId`, `ElementId`, and
  `IsCluster` identify the input region. Bounds must cover every point, not just sampled endpoints. Set `Visible=false`
  only when the complete region is intentionally absent. `Valid=false`, a non-finite/negative result, or a custom
  vertex shader without a bounds hook fails open: it disables rejection and requests the finest resident detail.
  The hook is evaluated separately for each view and shadow, using that view's render constants. `Vertex.Index`
  remains the original source vertex ID through page repacking and coarse capacity fallback.
* **Depth-only passes.** `Render.IsDepthPass` is true for camera occlusion depth and shadow depth. Apply every
  coverage discard first, then skip colour/lighting work. In a vertex hook it is a draw-uniform condition: you may
  skip colour-only normal work but must return exactly the same position and coverage UVs. `Render.IsShadowPass`
  still identifies shadow fragments specifically; it is false in the camera depth pass. The camera depth pass also
  runs as a depth pre-pass of the final opaque pass (virtual geometry and meshes without a vertex hook; procedural
  vertex-hook carriers such as terrain clipmaps and sea grids only depth test against it), so a pixel method's
  `IsDepthPass` early-out also keeps the pre-pass cheap. `SGPU_DEPTH_PREPASS=0` turns it off (A/B).
* Draw methods only read: changing a field (directly or in anything they call) or sending a message is a compile error.

### Views (second cameras: monitors, portals, picture-in-picture)

`Camera.View( k )` (k = 0..7) is a second camera driven from the GPU, like `Camera.Main`: set it every frame from the
component that owns it (`Set( position, rotation, fov )`, `WorldPosition`, `WorldRotation`, `FieldOfView`; setting any
part enables it, `Disable()` turns it off). A surface shows it in one of two ways (`examples/views`, test
`node tests/views/run.mjs`):

* **Direct** (the default choice): a mesh pixel draw returns `Render.ShowView( k )`. The renderer then draws the scene
  again from view camera k into exactly the pixels marked this way: no texture, the screen's resolution, cost by the
  pixels covered (a view no pixel showed this frame culls everything). `SetScreen( center, halfRight, halfUp )` fits the
  whole image to a world rectangle (a monitor; the view's aspect follows it); without it the surface is a window, each
  pixel showing what the view camera sees in that direction (portals: the main camera moved to the exit, plus
  `SetClipPlane( exitPoint, exitForward )`, an oblique near plane, so nothing between the moved eye and the exit shows).
  A view sees meshes, the components' mesh draws, the sky and translucent meshes, lit with the main render's shadow map;
  ray traced draws and screen draws aren't drawn inside it, and surfaces showing views look black inside views (depth 1).
  ```csharp
  protected override void OnUpdate() => Camera.View( 0 ).SetScreen( ScreenCenter, HalfRight, HalfUp );
  [Draw] Color Screen( in Surface s ) => IsScreenFace( s ) ? Render.ShowView( 0 ) : Lighting.Standard( s );
  ```
* **Texture**: a `Texture` property with the value `"view:k"` samples view k's last image (linear HDR, before tone
  mapping; `Texture.Sample` like any texture, in mesh, traced and screen draws). The view renders into its own target at
  its own size and rate, `project.json` `"sgpu": { "views": [ {}, { "size": [320, 180], "every": 2 } ] }` (index = k;
  default 512x288, every frame), before the main render, fully (traced and screen draws included, its own shadow fit).
  Use it for a lower resolution or rate (a CRT), one feed on several surfaces, or effects on the feed. Anything inside
  the view that samples it sees the previous image: a target is never sampled while it renders.
* `Render.InView` is true while a view renders (skip a HUD or a picture-in-picture inside the feeds).

### Frame history, G-buffer and the ray scene (global illumination)

The engine side of dynamic GI (`docs/global-illumination-plan.md`, phase 0). Everything is in s&box space;
uv = (0,0) bottom left like `ScreenPixel.uv`. All of it is off (zero cost) until a program uses it.

**The thin G-buffer.** When any program reads it (or has an AfterOpaque kernel) the scene's opaque pass also writes
world normal (octahedral 16:16) + roughness + metalness, base colour + "lit", and screen velocity, for meshes, the
components' mesh draws and traced draws; every view also keeps its previous render's final HDR and depth.
`SGPU_GBUFFER=1` / `0` forces the mode on / off.

```csharp
[Kernel( Stage = KernelStage.AfterOpaque, Local = 64 )]   // one thread per pixel
void Gather( uint id )
{
	var uv = Scene.PixelUv( id );
	if ( Scene.Color.Depth( uv ) > 1e29f ) return;                   // sky
	var n = Scene.Normal.Sample( uv );                               // unit world normal (shading normal)
	var albedo = Scene.Albedo.Sample( uv );                          // linear base colour, A = 1 lit, 0 unlit / sky
	float rough = Scene.Roughness.Sample( uv );
	var prevUv = Scene.Velocity.PreviousUv( uv );                    // where this point was last render
	var history = Scene.History.Valid ? Scene.PreviousColor.Sample( prevUv ) : default;
	var p = Scene.Color.WorldPosition( uv );
	bool disoccluded = Scene.PreviousDepth.Sample( prevUv ) > (p - Scene.History.PreviousCameraPosition).Length * 1.05f;
	...
}
```

| API | meaning |
|---|---|
| `Scene.Normal.Sample( uv )` | world normal (unit) the surface was lit with (`Lighting.Standard`'s or `Lighting.SetSurface`'s surface; mesh draws without one: the mesh's own), 0 for the sky |
| `Scene.Roughness.Sample( uv )`, `Scene.Metalness.Sample( uv )` | the same surface's roughness / metalness |
| `Scene.Albedo.Sample( uv )` | base colour (linear, ≤ 1); `A` = 1 for a lit surface (receives indirect light), 0 for the sky and unlit materials |
| `Scene.Velocity.Sample( uv )` | screen motion: uv now − uv of the same point in this view's previous render (camera, instance and vertex-hook motion) |
| `Scene.Velocity.PreviousUv( uv )` | `uv - velocity` |
| `Scene.PreviousColor.Sample( uv )` | the previous render's final HDR (after screen draws, before tone mapping; bilinear) |
| `Scene.PreviousDepth.Sample( uv )` / `.WorldPosition( uv )` | distance from the previous camera (inches, 1e30 sky) / the world point it saw |
| `Scene.History.Valid` | the previous render of this view exists (false on the first render, after a resize or a mode change) |
| `Scene.History.DeltaTime`, `.PreviousCameraPosition`, `.ToPreviousScreen( p )` | seconds since it, its camera, a world point projected with its view-projection |
| `Scene.Color.Sample / Depth / WorldPosition( uv )` | in AfterOpaque kernels: the lit opaque image and its depth (in screen draws: as before) |
| `Scene.Resolution`, `Scene.PixelUv( id )`, `Scene.ToScreen( p )` | the view's size, a per-pixel kernel's uv, a world point on screen (`Render.WorldToScreen` works there too) |
| `Lighting.SetSurface( s )` | mesh pixel / traced draws: the surface the G-buffer stores when the draw shades itself (Standard records its own) |

Readable in screen draws (`[Draw( After = Stage.Lighting )]`) and AfterOpaque kernels; elsewhere they read as nothing
(normal 0, albedo 0, velocity 0, previous depth 1e30) and `Scene.History` in render programs only. Results go to
`[Buffer]` arrays or `"image:"` textures (`Texture.Store`) that materials and screen draws then sample.
AfterOpaque kernels also read this render's sun shadow map: GLSL interop `sunShadow(world, N)` (internal space,
`SG_HAS_SUN_SHADOW`, as in mesh pixel programs), e.g. per froxel for volumetric light
(`examples/island-gs/Code/VolumetricLight.gs`).

**Motion of deformed meshes.** In G-buffer mode a mesh vertex draw (`[Draw] VertexOutput F( in Vertex v )`) runs a
second time per vertex with the previous render's inputs: `v.position` / `v.normal` from that render's instance
transform and skin matrices, `Position` / `Rotation` / `Scale` from it, and `Time.Now` minus `Scene.History.DeltaTime`
(fields keep their current values: they have no history). The difference is the vertex's motion vector, so wind sway
and other time-driven deformation get correct velocity without extra code. A hook whose shape depends on a field that
jumps (a state change) shows that jump as motion for one frame. Traced draws write camera motion only (from their hit
point and the previous view-projection). The second run is skipped where it would return the same position: a hook
that never reads `Time.Now` (transitively, in what the graphics program compiles) nor the instance (`Position`,
`Rotation`, `Scale`, `v.Position`, `v.Normal`) skips it always (baked terrain, kernel-built grass); one that reads
the instance but not the clock skips it while its instance transform and skin didn't change. `SGPU_COMPILE_TRACE=1`
prints each hook's inputs (`[motion]`), `SGPU_MOTION_FULL=1` always runs it (A/B).

**The ray scene.** `Scene.Trace` traces hardware ray queries (`VK_KHR_ray_query`) against every visible mesh of the
scene: a BLAS per mesh, and a TLAS rebuilt every render by a GPU pass from the instances as drawn (no CPU work per
instance). It works in every program (kernels of any stage, screen, mesh and traced draws). Distances in inches.

```csharp
var hit = Scene.Trace( new Ray( p + n * 0.5f, dir ), 2000 );     // or Scene.Trace( origin, direction, maxDistance )
if ( hit.Hit )
{
	var s = Scene.HitSurface( hit );                              // Uv, Normal, Albedo, Alpha, Roughness, Metalness, Emissive
	radiance = s.Albedo * SunLight( hit.Position, s.Normal ) + s.Emissive;
}
bool shadowed = Scene.Occluded( p + n * 0.5f, Render.SunDirection, 1e5f );   // any shadow caster: an early-out query
```

* `SceneHit`: `Hit`, `Distance`, `Position`, `Normal` (geometric, facing against the ray), `Barycentrics`, `FrontFace`,
  `Entity` (entity id), `Instance` (scene slot), `Primitive` (triangle in its submesh), `Geometry` (submesh), `Material`.
  `Scene.HitSurface( hit )` interpolates uv and normal and evaluates the material: base colour × texture × tint where the
  program has the material textures (mesh pixel draws, screen draws, AfterOpaque kernels; elsewhere the colour factor).
* Alpha-tested materials go through a candidate test against their alpha (texture alpha where available); translucent
  materials let rays through.
* In the ray scene: visible instances with a mesh at their drawn transform; virtual-geometry meshes through their
  retained source mesh; mesh draws: see `Trace` below. Not in it: traced draws (OnRenderPixel), particles, translucent
  surfaces, skinned meshes (only in bind pose, not traced by `Scene.Trace`).
* `[Draw( Trace = true )]` on a vertex draw method puts the deformed mesh in the ray scene: the hook runs in a compute
  pass into per-instance vertices and their BLAS is refitted every `SGPU_RAY_DEFORM_EVERY` renders (default 2) (wind
  sway, bending props). Without it, a mesh whose vertex method deforms it is left out (procedural carriers such as
  terrain patches, grass and ocean, which GI handles itself); a mesh with only a pixel method is traced as authored;
  `Trace = false` leaves it out. Which instances a draw covers is read back from the GPU after scene changes and once a
  second, so instances created on the GPU join the ray scene within a second.
* Devices without ray queries (and `SGPU_RAY_QUERY=0`): `Scene.RayTracing` is false, every `Trace` misses and
  `Occluded` returns false. Programs of projects that trace are compiled in two variants (with and without ray queries);
  an export ships both.

## UI

UI written as components with JSX, hooks, a stylesheet and flexbox is GSX: [gsx.md](gsx.md) (`.gsx` files, on top of
the kit below).

The GPU UI kit: s&box-style screen and world panels, laid out, hit-tested and drawn on the GPU. It is immediate mode:
call it from `OnUpdate` (one GPU thread per instance) between `Ui.Begin()` and `Ui.End()`. Widgets draw and return what
happened; your component keeps the values in its fields. Example: `examples/ui-kit` (a menu, settings, a HUD,
a scoreboard, a minimap feed, a world kiosk). Runtime: [src/ui/README.md](../src/ui/README.md). Test:
`node tests/ui/run.mjs`.

**Big UIs compile in parts.** When `OnUpdate` ends by drawing one of several screens (`Ui.Begin(); ... if ( Page == 2 )
Hud(); else Menu(); Ui.End();`), the compiler splits it: each screen (and a page a screen ends with, e.g. a settings page
`Menu` ends with) becomes its own program that runs right after the frame's OnUpdate with the UI state carried over, so no
single GPU program holds the whole UI (some phone drivers take minutes over a 200 KB program). The pictures are the same;
a screen's field changes land after every type's OnUpdate instead of during this one. Screens are this class's void
methods called only from those tails, with value arguments (int, float, bool, vectors, Color, a Rect passed by name).
Only a big UI is split: when the code `OnUpdate` reaches is about 128 KB of SPIR-V or more (4 500 characters of method
bodies; UI Kit's GameUi reaches 8 100), or when the class says `[UiParts]`; `[UiParts( false )]` keeps it whole whatever
its size. **Timing note:** a split screen runs after every component type's `OnUpdate` of the frame, so the fields it
writes (a page change, a counter) are seen by other types one frame later than an unsplit screen's would be, and its UI
records are reserved after theirs. A small UI keeps today's behaviour exactly. `SGPU_UI_PARTS=0` turns splitting off
(the generated code is regenerated when it changes). Source: `tools/gsharp/GSharp.Compiler/UiParts.cs`.

```csharp
[Local] public float Volume = 0.8f;
[Local] public int Page;

protected override void OnUpdate()
{
	Ui.Begin();                                                      // this instance's screen UI, 1080 units tall
	Ui.BeginPanel( Ui.Screen.Place( new Vector2( 0.5f, 0.5f ), new Vector2( 600, 420 ) ) );
	Ui.Text( "Settings", UiStyle.Text with { FontSize = 44, FontWeight = 1 } );
	Volume = Ui.Slider( "Volume", Volume, 0, 1, 0.05f );
	if ( Ui.Button( "Back" ) || Ui.Back ) Page = 0;
	Ui.EndPanel();
	Ui.Subtitle( $"Volume {Volume:P0}" );
	Ui.End();
}
```

* **Space.** UI units, top-left origin, y down. A screen is 1080 units tall (`Ui.Begin( unitsTall )` to change),
  `Ui.Screen` is its rect (the width follows the aspect). `Rect` is s&box's (x, y, width, height) with layout helpers:
  `Shrink`, `Grow`, `TakeLeft/Right/Top/Bottom`, `SkipLeft/...`, `Column( i, n, gap )`, `Row( i, n, gap )`,
  `Span( x, w )` (table cells), `Place( anchor, size, offset )` (anchors: (0, 0) top left, (1, 0) top right...).
* **Layout.** Widgets without a rect take the next one of the current layout: `Ui.BeginColumn( rect, gap )` /
  `BeginRow` / `EndLayout`, `Ui.BeginPanel( rect, style )` (a panel whose padded inside is a column), `Ui.Next( size )`,
  `Ui.Space( n )`, `Ui.MeasureText( text, style )` (auto size). Buttons in a row are as wide as their text.
* **Widgets.** `Button` (returns clicked; `Button( rect, label, selected )` for tabs), `Selectable` (list rows),
  `Toggle`, `Slider` (bare or labelled with the value), `TextEntry` (a 32-character field kept by the UI; returns its
  text), `ProgressBar`, `Text`, `Box`, `Panel` (a box that blocks the mouse for what is under it), `Fill`, `Outline`,
  `Image( rect, Texture )`, `Feed( rect, Texture )` (a `"view:k"` camera feed: upright and tonemapped),
  `Subtitle( text, opacity )`, `TitleCard( title, line, y, opacity )`, `Ui.Animate( key, target, rate )` (an eased value
  for your own transitions). Widgets ease their hover, press, focus and knob positions.
* **Styles.** `UiStyle`: `Background` (+ `GradientTo`), `BorderColor`, `BorderWidth`, `BorderRadius`, `ShadowColor`,
  `ShadowBlur`, `ShadowOffset`, `FontColor`, `FontSize`, `FontWeight` (0..1, bold), `Font`, `TextAlign` (flags,
  `| TextAlign.Wrap` wraps), `LineHeight`, `Padding`, `Opacity`, `OutlineColor` / `OutlineWidth` (glyph outline),
  `TextShadowColor` / `TextShadowOffset` / `TextShadowBlur`, `LetterSpacing`. Presets: `UiStyle.Text`, `Panel`,
  `Button`, `Field`, `Subtitle`, `Title`, `None`; change them with `with { ... }`. Colours are display (sRGB) colours as in
  s&box's CSS; `Ui.Hex( "#3d8bff" )` is one at compile time. `Ui.Accent` colours buttons, sliders, toggles and focus
  rings; `Ui.Opacity` fades everything drawn after it.
* **Fonts.** The built-in font is Roboto; more come from project.json `"sgpu": { "ui": { "fonts": [ "fonts/x.ttf" ] } }`
  and are picked with `Font = Ui.Font( "fonts/x.ttf" )` (an index resolved at compile time). Text is a signed distance
  field: sharp at any size and angle, bold by weight, outlines and soft shadows for free.
* **Input.** The mouse while it isn't captured; the keyboard always: arrows / Tab move a focus ring through the
  widgets, Enter / Space press, Left / Right move sliders and toggles, `Ui.Back` is Escape / Backspace. `Ui.BeginModal()`
  keeps the focus in what follows (a pause menu over the HUD); the player releases the pointer lock while a modal UI is
  open so it can be clicked, and takes it back when it closes (`sg_game_ui_modal`). `Ui.IsHovered` (the mouse is over
  UI), `Ui.IsTyping`.
  Clicks need the pointer over the widget for a frame before the press (as a hover would).
  One UI has the keyboard at a time: a screen UI with focusable widgets claims it when nobody has it, a modal one
  or one you click takes it, and world panels never do (they are clicked). Screen UI under the pointer also keeps
  clicks from reaching world panels behind it.
* **World panels.** `Ui.BeginWorld( transform, size, inchesPerUnit )` (or position, rotation): the same widgets on a
  `size` panel centred on the transform, read from in front (its Forward), depth tested, one-sided. The pointer is cast
  into the world (the screen centre while the mouse is captured), so buttons on a sign click through the world.
  `Ui.WorldToScreen( position )` puts screen UI on world things (name tags).
* **Strings.** GPU# strings are values of up to 128 characters (Latin-1 and `• … – — ← ↑ → ↓ ✓ ★ ♥`): literals, `+`,
  `+=`, `==`, `$"..."` with formats (`{x:F1}`, `{n:D3}`, `{n:N0}`, `{f:P0}`, `{x,5}`, `{f:0.00}`), `x.ToString( "F2" )`,
  `Length`, `Substring`, `ToUpper`, `PadLeft`, `static readonly string[]` tables, and `Format.Time( s )` (m:ss),
  `Letters( a, b, c, d )` (sixteen letters kept in four ints), `TimeMs`, `Number` (1,234), `Fixed`, `Percent`, `Int( n, digits )`, `Reveal( text, chars )` (typewriter),
  `Words( text, n )` (word-timed subtitles), `WordCount`, `CharAt( text, i )` (a letter as a number). They aren't component fields.
* **Rules.** UI calls in draw methods are compile errors (draw code only reads). Instances of one type run in parallel:
  their UIs don't have a defined order between them (layer with separate types or one instance). Cost: nothing while no
  component uses `Ui`; otherwise about 0.04 ms a frame for the module's passes at 1080p plus the UI code itself
  (the example's menu ~0.1 ms, its HUD with a scoreboard and a world panel ~0.25 ms on an RTX A4500).
* **Editor.** Screen UI draws on the game's frames and the editor's Game view (game views), not in the Scene view;
  world panels draw in every view. Like all gameplay, it runs while playing (OnUpdate doesn't run in edit mode).
  GLSL components use the same functions: `#include "sgpu_ui.glsl"` (`sgUiBegin`, `sgUiButton`, `SgText`...).

## Web pages

A `Texture` property with the value `"web:<width>x<height>:<url>"` is a live web page (Windows, with CEF: `node tools/fetch-toolchain.mjs --cef`). Show it like any texture (`Ui.Image( rect, Page )` on a world panel, a mesh or traced draw) and drive it with `Web.Show( Page )` (every frame it is drawn), `Web.Pointer( Page, uv, buttons )`, `Web.Leave`, `Web.Wheel( Page, uv, Ui.Wheel )`, `Web.Focus( Page, on )` (the keys go to the page and the game sees none) and `Web.Back/Forward/Reload/Home/Stop`. `Ui.PointerLocked` says whether the game holds the pointer (Esc gives it back). Runtime: [src/web/README.md](../src/web/README.md).

## Other components

A component reference (`Runner target`, `[Property] WormholeMouth Exit`, the variable of
`foreach ( var p in Scene.All<Pickup>() )`) is an entity id. You can **read** anything of another component: fields,
computed properties and methods that return a value (they are compiled a second time to run on that instance:
`Pickup_remote_get_Centre(i)`), `WorldPosition`... You can't **write** it: assigning another component's field is a
compile error. Change other components by calling their `[Message]` or `[Rpc]` methods:

```csharp
[Message]
public void Damage( float amount, Vector3 from ) { Health -= amount; HitFlash = 1; }   // runs on the receiver

foreach ( var runner in Scene.All<Runner>() )
	if ( runner.WorldPosition.Distance( WorldPosition ) < Radius ) runner.Damage( 12, WorldPosition );
```

* **Messages** (`T_Send_Damage(entity, ...)` in GLSL) are applied on the same machine at the start of the next tick,
  before OnStart/OnFixedUpdate, one receiver per thread (two senders never race), in a deterministic order (sending
  event, sender type, sender instance, send order). Sends from a message body arrive the tick after. A message to this
  component is a plain immediate call. Parameters: scalars, vectors, references (11 32-bit words at most); a message
  returns void. The inbox holds 4096 per tick (overflow is dropped and counted).
* **RPCs**: `[Rpc( To = Rpc.Owner )]` (also `Rpc.Host`, `Rpc.All` — the default — and `Rpc.Others`) go through the same
  inbox on the target machines, before their next tick. Every machine runs the same gameplay, so a call is emitted
  only by the machine that controls the sender (whose player slot is the sender's `[Owner]`, else the host). Owner
  routes to the target instance's `[Owner]` slot (`[Rpc( Reliable = false )]` marks one that may be lost; today all are
  delivered). Offline everything is delivered locally. Have RPCs change `[Local]`
  fields (effects) or go through normal replicated state.
* `Scene.All<T>()` visits every enabled instance of T and of its subclasses (an abstract T loops over each concrete
  type); `Scene.Count<T>()`, `Scene.First<T>()`. `x is Crate`, `x as Crate`, `Get<T>()` and `IsValid()` test types.
* **Resolved references.** A reference is an entity id; reading through it needs the instance (`T_Find`, a hash
  probe). When the reference's type has one concrete type, the compiler looks it up once where the reference gets its
  value: a local's declaration or assignment, a parameter (the index travels with it as a hidden `name_sgx` parameter),
  a struct member when it is set (a hidden `Member_sgx` member). Reads then use the index, with the same results as a
  lookup per access (a missing component reads the default; `IsValid()` is `T_AliveAt(index)`). Engine-called methods
  (messages, hooks) resolve their parameters on entry; locals passed by `ref`/`out` keep per-access lookups; a
  reference held in a struct member can't be passed by `ref`/`out`. `project.json` `"sgpu": { "gsharp": {
  "resolveReferences": false } }` emits the per-access lookups instead (an A/B switch; the GLSL is then what earlier
  compilers produced). Code: `tools/gsharp/GSharp.Compiler/FuncEmitter.Resolve.cs`.

## Inheritance

`class Crate : Pickup` with abstract/virtual/override members and `base.M()` calls works as in C#. It is flattened at
compile time: every concrete class is its own component type containing its base classes' fields and code; calls on
`this` resolve statically to the override; calls and type tests on references whose concrete type is only known at
run time become a test over the concrete types (`Crate_Has(e) ? ... : ...`). Field names must be unique along a chain.

## The API

The stub assembly `GSharp.Api.dll` (in `build/gsharp/`) declares everything GPU# code can call; each member carries
its GLSL as a `[Glsl( "template" )]`, so the API is data and `gsc --api` prints its path for IDEs. Highlights:

* Math: `Vector2/3/4` (`Length`, `Normal`, `Dot`, `Cross`, `Distance`, `WithZ`, `Lerp`, `Reflect`...), `Rotation`
  (`FromYaw`, `FromAxis`, `LookAt`, `Slerp`, `Forward/Left/Up`, `Inverse`, `Angles()`), `Angles` (`ToRotation`,
  `Forward`, `WithPitch`...), `Color` (`Lerp`, `WithAlpha`, named colours), `Transform`, `MathX` (`Clamp`, `Lerp`,
  `SmoothStep(edge0, edge1, x)`, `Remap`, `Approach`...), `float.Clamp`/`LerpTo`/`Remap`, `System.MathF` and the int
  overloads of `System.Math`.
* `Time.Delta`, `Time.Now`, `Time.TickAlpha`, `Time.FixedDelta`, `Time.Tick`.
* `Random` (the deterministic `Sandbox.Gpu.Random`; GPU code has no `System.Random`): `Hash( x )`, `Hash( a, b )`,
  `Float( seed )` in [0, 1), `Float( seed, min, max )`, `Int( seed, min, maxExclusive )`, `Direction( seed )`,
  `InSphere( seed )`. Integer hashes (lowbias32): every GPU, driver and API gives the same bits, so native and web,
  and all the machines of a net game, agree (`Direction`/`InSphere` go through sin/cos/pow: within a few ulps).
  Seed with what identifies the roll: `Random.Float( Random.Hash( (uint)Time.Tick, ComponentIndex ) )`. Don't use
  a sin hash (`fract( sin( x ) * 43758.5 )`): GPU sin of large arguments differs between drivers. gsc warns about
  `sin( x ) * a large constant` in gameplay code. GLSL: `sgHash`, `sgHash2`, `sgRandom`, `sgRandomRange`,
  `sgRandomInt`, `sgRandomDirection`, `sgRandomInSphere`.
* Input: `Players.Input( slot )` → `PlayerInput` (`Down/Pressed/Toggled( "action" )`, `AnalogMove`, `LookDelta`,
  `MouseDelta`, `KeyDown( Keys.V )`, `Connected`); `Input.*` for this machine; `Players.Local`, `Players.Count`.
  Action names come from `ProjectSettings/Input.config` (s&box's defaults otherwise) and become key codes at compile
  time; an unknown action is a compile error.
* `Network` ([multiplayer.md](multiplayer.md)): `IsHost/IsClient/IsActive`, `LocalSlot`, `Player( slot )` (`Connected`,
  `Name`, `Platform`, `Rtt`, `Quality`), `Input<T>( slot )` (the `[NetInput]` struct), `IsPredicted( slot )`,
  `IsResimulating`, `PredictedTicks`, `InputDelay`, `DesyncCount`, `Controls( ownerSlot )`; sessions: `Host()`,
  `Join( code )`, `JoinLan( i )`, `Leave()`, `State`, `RoomCode`, `JoinLink`, `LanCount`, `Lan( i )`.
  `OnPlayerJoined( int slot )` / `OnPlayerLeft( int slot )` run at the start of the tick the host stamped.
  `Networking.IsHost/IsClient/IsActive` (s&box's names) still work; `Game.IsEditor`;
  `Game.IsLoading`, `Game.LoadDone`, `Game.LoadTotal` (the programs a first load has created, of how many; both 0 once
  everything runs; this machine's own, for a loading screen only).
* Physics: `Rigidbody` (`SetTransform`, `SetVelocity`, `SetKinematicTarget`, `ApplyImpulse`, `Position`, `Velocity`,
  `Type`...), `Physics.RaycastAt/SphereCastAt( slot, ... )` + `Physics.Result( slot )` (queries are answered before the
  next tick), `PhysicsStep` in `OnPhysicsStep`: this body (`Velocity`, `AddForce`...) or any body as a force field
  (`for ( int i = 0; i < PhysicsStep.BodyCount; i++ ) { var b = PhysicsStep.Body( i ); ... b.AddForce( f ); }`; BodyCount
  is the live bodies' high-water mark, limp ragdolls' parts live in a pool above it and don't raise it; `StepBody`:
  `Position`, `Velocity`, `AngularVelocity`, `Mass`, `Radius`, `IsDynamic`; write only bodies no other instance writes
  in the same step, e.g. the ones inside this room: `examples/cube`). Bodies from the GPU: `Physics.SpawnBox( type, pos,
  rot, halfExtents, velocity, angularVelocity, mass, friction, restitution, gravityScale )` returns a command slot, and
  `Physics.Spawned( slot )` the body from the next tick on; `Rigidbody.Destroy()`, `SetCollisionFilter( category, mask )`
  (`SetTransform`, `SetKinematicTarget` take the GameObject's transform, also for compound and hull bodies; several sets of
  one kind on one body in one tick: the last one sent wins),
  `IsBox`, `HalfExtents`. Contacts: `foreach ( var c in Physics.Contacts( body ) )`, `Physics.ContactCount( body )`,
  `OnCollisionStart/Stop` (see "Collisions").
* Renderers: `SkinnedModelRenderer` (`Play( "idle" )` / `Play( Anim.EightWay( "walk", localDir ), speed )` by clip
  name, `Play( clipId )`, `CurrentClip`, `Ragdoll( impulse )`, `StopRagdoll( fade )`, `Move( pos, rot )`, `Visible`,
  `JointPosition( joint )` (world position of a joint in the last rendered pose; joint ids are compile-time constants
  `SG_JOINT_<mesh>_<joint>`, bind them with `[Glsl( "SG_JOINT_citizen_head" )] static uint Head => 0;`),
  `CopyPose( other )` (a one-off copy of another renderer's pose: statues, gibs),
  `SetJoint( joint, worldPosition, worldRotation )` / `SetJointModel` (drive a joint from gameplay, any program: the skinning
  stage reads driven joints as written, after the frame's kernels, until `ReleaseJoints()`; drive every joint, children don't
  follow), `JointCount`, `JointParent( joint )`, `JointRest( joint )` (a `JointPose`: parent-relative Position, Rotation,
  Scale), `Anim.Sample( clip, joint, time, loop )` (a clip's parent-relative pose for a joint at a time, what the GPU clip
  sampler computes) and `Anim.Duration( clip )`,
  `ModelRenderer`, `GameObject` (`WorldPosition`, `Move`, `Visible`, `Get<T>()`).
* `Camera.Main.WorldPosition/WorldRotation/FieldOfView` (setting them drives the GPU game camera), `Camera.Set(...)`;
  `Camera.View( k )` second cameras (`Set`, `SetScreen`, `SetClipPlane`, `Disable`), shown by `Render.ShowView( k )` or a
  `"view:k"` texture (see "Views").
* `Scene.SetLight( index, position, color, range )` moves and recolours one of the scene file's lights (they keep the
  GPU's values until the scene file changes).
* Drawing: `Render` (`ContinueRay`, `AttenuateBehind`, `CanContinue`, `RayLevel`, `PixelAngle`, `OpaqueDistance`, `Unrolled`,
  `SunDirection`, `SunColor`, `CameraPosition`, `Background`, `Project`, `WorldToScreen`...), `Intersect.Sphere/Plane`,
  `Lighting.Standard( surface )` (mesh pixel and traced draws; `new Surface( p, n, albedo, roughness, emissive )`),
  `Scene.Color`, `Texture.Sample/SampleLod/Load`, `DataTexture.Load`.
* Particles: `Particles` (`Emit`, `Burst`, `BurstAt`, `Clear`, `Flock`, `Delta`), `ParticleEmitter` (a GameObject's
  emitters: `Burst`, `Emit`, `RateScale`, `Enabled`, `Tint`, `Count`, `Nearby`...), `Particle` in `OnParticle` (see "Particles").
* Procedural audio in `OnAudio`: `Audio.Oscillator( k, hz )` (continuous phase), `Audio.Noise()`, `Audio.Pan/Falloff/At( worldPos, ... )`,
  `Audio.ListenerPosition`, `Audio.SampleRate`.
* `Sound.Play2D( "sounds/click.wav" )` (the index in `project.json` `sgpu.events.sounds`, resolved at compile time).
  `Sound.Play2D( id, volume, pitch, channel )` plays on a channel (1..15): the new one-shot cuts the channel's previous
  one with a 60 ms fade, e.g. a narrator interrupting her own line. Channel 0, like the overload without a channel,
  plays fire-and-forget (one-shots overlap).
  The player's final mix (every sound, loop and OnAudio voice) goes through a master limiter: a linked-stereo
  look-ahead peak limiter with a -1 dBFS ceiling, 2 ms attack (the mix is delayed by that much) and ~100 ms release, so
  a narrator line landing on loud room audio never clips. A mix under the ceiling passes unchanged.
  `"sgpu": { "audio": { "limiter": false } }` in `project.json` turns it off.
  `Sound.PlayAt( id, worldPos, volume, pitch, range = 1600 )` is heard from the main camera: panned, -3 dB straight
  behind, full within range / 20, then falling off as (range / 20) / d, gone at range (a `.sound` file's own falloff
  curve wins; nothing is sent beyond range). Looping voices: `Sound.Loop( slot, id, worldPos, volume, pitch, range )`
  and `Sound.Loop2D( slot, id, volume, pitch )`. Call them every tick (or frame) while the loop should sound: the loop
  starts on the first call, follows sound, position, volume and pitch, and fades out about 0.1 s after the calls stop
  (or on volume 0). `Sound.PlayVoice( slot, ... )` / `PlayVoice2D` play a one-shot owned by a slot (it replaces the
  slot's previous one), and `Sound.Stop( slot, fade )` stops a slot's loop and one-shot. Every positional sound
  (`PlayAt`, `Loop`, `PlayVoice`) is heard the way it reaches the camera, traced as it is sent. Five rays say how much
  of the source is hidden: the more, the quieter and duller (wholly hidden: 22% of its level through a 750 Hz
  low-pass). Six more, out from the camera and on to the source from where they land, say how much of it comes round
  by a bounce: a source round a corner or through an open door is quieter but clear. The same six measure the room
  the camera is in, and the mix has a reverb as long and as loud as that room (a kitchen 0.9 s, a beach next to
  nothing), which every positional sound feeds, more the further off it is. A loop follows all of that as it is
  re-sent; a one-shot is what it was when it began, and where.
  `Sound.Follow( slot, worldPos, range )` every tick has a slot's long one-shot (a line being said) follow its source
  and the camera: its level by distance, its pan, what hides it and what comes round. With a fourth argument,
  `Sound.Follow( slot, worldPos, range, volume )`, the one-shot's volume is that now (eased over a few ticks): for a
  level a game changes while a line is said, by where the listener looks, say.
  `Sound.Shape( slot, gain, cutoff )` shapes a slot by hand. `"sgpu": { "audio": { "occlusion": false } }` turns the
  tracing off (nothing hidden, no reverb). Slots are 0 ..
  `sgpu.events.voices` - 1 (default 32). Each listed sound is decoded once, on its first play, and kept
  (`sgpu.events.preload: true` decodes them all when the game starts).
* What a frame costs, for a page of the game itself (`src/game/perf.c`, test `tests/perf`): `Perf.Watch( what )` (0 nothing, 1 the
  frames and the line, 2 the parts too; may be said every frame), `Perf.Frames` and `Perf.Frame( back, which )` (ms of a frame, 0 the
  newest: 0 whole, 1 GPU, 2 CPU, 3 the CPU's waiting; 4: 1 when it was measured part by part, which costs a little: leave it out
  of a curve), `Perf.Count` / `All` / `Total` / `Name( i )` / `Ms( i )` / `Most( i )` (the GPU's scopes, each without what lies inside it,
  the dearest first, anew twice a second; with 14 listed the last one is all the others, without a name), `Perf.Net( which )` (KB in
  and out a second, input delay in ticks, loss 0..1). This machine's own numbers: display data, never for the simulation.
* Acoustics ([`audio.md`](audio.md)): `Sound.SetSource( slot, radius, directivity, sharpness, simulate, priority )` (a
  slot's size in inches, 0 omni .. 0.5 cardioid .. 1 dipole, its power, reflections on / off, budget priority 0..255;
  sticky), `Sound.Orient( slot, rotation )` (the way it faces), `Acoustics.SetMaterial( gameObject, "carpet" )` (or an
  index: the built-ins, then project.json `sgpu.audio.materials`; the name is checked at compile time).
* Raw GLSL: `Glsl.mix`, `Glsl.mod`, `Glsl.sgPlayerKey`, `Glsl.iTime`... (`using static Sandbox.Gpu.Glsl;`).

The s&box-style helpers that GLSL lacks are engine GLSL too, in `shaders/components/sgpu_gsharp.glsl`
(`sgAnglesToRotation`, `sgTransformPointToLocal`, `sgIntersectSphere`, `sgSetCameraPositionSbox`, `sgMoveEntitySbox`,
`sgAnimPlayNamed`, `sgDeltaTime`...): `#include "sgpu_gsharp.glsl"` in a `.glsl` component to use them.

## GLSL interop

* `.gs` code sees the project's `.glsl` components as classes with their fields (read them, `Scene.All<T>()` them, send
  them messages); `.glsl` code sees `.gs` components through the usual `T_Count/T_Get_*/T_Send_*` accessors, and so do
  hand-written passes (a HUD reading a GPU# component's state).
* Bind any member of your own to GLSL with `[Glsl( "template" )]` and `[Include( "file.glsl" )]` on the class: the body
  is ignored, the template is emitted (`{0}`.. are the arguments, `{this}` the receiver):

  ```csharp
  [Include( "citizen_clips.glsl" )]
  public sealed class CitizenController : GpuComponent
  {
  	[Glsl( "CLIP_IDLE" )] static uint ClipIdle => 0;
  	[Glsl( "uint[](CLIP_WALK_N, CLIP_WALK_NE /* ... */)[{0}]" )] static uint Walk( int sector ) => 0;
  ```
* A whole GLSL file's functions: declare them in a static class with `[GlslBuiltins]` (each member is emitted as its
  own name: methods as calls, `ref`/`out` parameters as `inout`/`out`, properties and fields as the GLSL global or
  macro of that name; the C# bodies are stubs) and put the file's `[Include]` on that class: it goes into the GLSL of
  every component that uses one of its members, in the class's attribute order (`examples/ringgate/Code/Weapons.gs`'s
  `Rg` calls the wormhole's throat stepping this way; test: `tests/gsharp/interop`):

  ```csharp
  [GlslBuiltins, Include( "wormhole.glsl" ), Include( "rg_throat.glsl" )]
  public static class Rg
  {
  	public static float L_ESC => 0;                         // a macro
  	public static void wMoveThrough( ref float l, ref Vector3 n, ref Vector3 f, ref Vector3 u, ref Vector3 v, Vector3 dX, int steps ) { }
  }
  ```
* A user struct keeps its name in the GLSL, so it can't be named like a component's implicit members (`Body`,
  `Position`, `Rotation`, `Scale`, `EntityId`, `Enabled`, `ComponentIndex`: macros there).
* Reading another instance's array field element (`w.Bolts[k]`, [Buffer] fields included) reads that element only, through
  `T_Get_Bolts_At(i, k)`; the whole array (`w.Bolts`) can't be read from another component.

## Rules (compile errors)

GPU# is C# minus what a GPU thread can't do. Each of these is an error at its `.gs` line:

* no heap: no classes other than components and static helper classes, no `new` of a class, no string fields (strings are local values, see "UI"; except
  literal names), no LINQ/collections, no boxing, no lambdas/delegates, no exceptions (`throw`, `try`), no `async`;
* no recursion (direct or through other methods);
* loops are bounded: `for` needs a condition, `foreach` works over `Scene.All<T>()`, `Physics.Contacts( body )` and arrays, `while`/`do` are
  rejected (write `for ( int i = 0; i < Max && condition; i++ )`). GPU drivers fully unroll loops with a constant
  trip count, so the body (and all it calls) is compiled once per iteration: `i < Loop.Rolled( 3 )` keeps one copy
  (GLSL `[[dont_unroll]]`, SPIR-V DontUnroll), `Loop.Unrolled( n )` asks for unrolling, `[Rolled]` / `[Unrolled]` on a
  method applies to every loop written in it. The values are the same either way. A driver may ignore the hint:
  `project.json` `"sgpu": { "gsharp": { "rolledLoops": "opaque" } }` also adds a zero read from the component table
  to the bound (`sgRolledZero`), so the trip count is unknown at compile time;
* no global mutable state: statics are constants (`const`, `static readonly`);
* writes go to this instance only: another component's fields change only through its `[Message]`/`[Rpc]` methods;
  methods running on another instance (reads) can't write or send;
* draw methods, `OnAudio`, `ShouldDraw`, `TraceBounds` and `PhysicsBodyBounds` (and what they call) don't change fields
  or send messages;
* kernels and `OnPhysicsBody` don't change the transform or `Enabled` and don't call `Ui`; `[Shared]` fields and `Kernel.*`
  are used only by kernels (and what only they call);
* `double` (and so unsuffixed floating literals: write `1.0f`), 64-bit, 16-bit and 8-bit integer types, `char`, `decimal`
  are rejected;
* generic methods, interfaces, `goto`, `ref` locals, pattern `switch` statements (constant cases only) are not supported.

## Tooling

* `gsc <CodeDir> --out <dir> [--shown-prefix Code/] [--project <dir>]` compiles a folder (what the engine runs);
  `gsc --check a.gs b.gs` prints the diagnostics and generated GLSL; `gsc --server` is the persistent mode.
* VS Code / Rider / Visual Studio: project templates ship `.vscode/settings.json` (`"files.associations": {"*.gs":
  "csharp"}`) and a `gsharp.csproj` that compiles `Code/**/*.gs` against `GSharp.Api.dll` for completion and C# errors.
  It also references the GPU# analyzer (`GSharp.Analyzer.dll`, next to the API): GPU#'s rules show as squiggles while
  typing (GS0001 errors, GS0002 warnings; GS0003 for C# that only gsc's smaller .NET reference set rejects). The analyzer
  runs gsc's own front end over the open .gs texts, so it reports exactly what gsc reports; the project's `.glsl`
  components, `project.json` and `ProjectSettings/Input.config` reach it as `AdditionalFiles`, and a source generator in
  the same assembly declares the GLSL components to the IDE compilation, as gsc does. `GSharp.CodeFixes.dll` (also an
  `<Analyzer>`, separate because it needs Roslyn's Workspaces) adds the "Add f suffix" fix for double literals.
* The editor (the s&box editor with the A&GPU addon, which stayed in the fork this engine came from): New Component creates a `.gs` from `addons/sgpu/Templates/Component.gs`; the inspector and Add Component
  list GPU# components like GLSL ones (a field's go-to-source opens its `.gs` line); compile errors show in the editor
  with their `.gs` lines, and while a file doesn't compile its components keep their last good version (in Play too).
  Agents driving the editor (sbox-cli) add and edit GPU components with the `gpu` MCP toolset (`add_gpu_component`...).
* Examples: `examples/gsharp` (a playable scene: a runner, pickups with an abstract base class, a hazard
  sending damage messages, a black hole and wormholes), `tests/gsharp` (the citizen controller port, the
  Player sketch). Tests: `node tests/gsharp/run.mjs`.
