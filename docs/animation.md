# Animation as code

A&GPU has no animation graph. A character's pose is built by a function you write: sample clips, blend them, lay one
over another through a bone mask, run IK, ease a switch, and return the result. The function is ordinary GPU# (or
component GLSL), so state machines are fields and `if`, blend trees are expressions, and anything a graph node could
do is a call. The same source runs on the GPU (one compute thread per character, thousands of them in one dispatch),
on the CPU, or split across both.

Example project: `examples/animation-basics`. Tests: `node tests/animation/run.mjs`. Library:
`shaders/components/sgpu_anim.glsl`. GPU# surface: `tools/gsharp/GSharp.Api/Animation.cs`.

```csharp
public sealed class FoxAnimator : GpuComponent        // or CpuComponent / MixedComponent: same body
{
	[Property] public float Speed { get; set; } = 2f;
	[Property] public GameObject LookTarget { get; set; }
	[State] public float Phase;
	[State] public int Gait;

	protected override Pose Animate( Skeleton sk, float dt )
	{
		Phase += dt * (0.9f + 0.1f * Speed);
		Gait = Speed > 0.1f ? 1 : 0;
		Pose pose = Gait == 0
			? sk.Clip( "Survey" ).Sample( Phase )
			: Pose.Blend( sk.Clip( "Walk" ).Sample( Phase ), sk.Clip( "Run" ).Sample( Phase ), Math.Clamp( (Speed - 1f) / 4f, 0f, 1f ) );
		pose = pose.Inertial( Gait, 0.15f );                                   // the switch eases, no second clip sampled
		pose = IK.LookAt( pose, sk.Bone( "b_Head_05" ), LookTarget.WorldPosition, 50f, 1f, 2 );
		return pose;
	}
}
```

## The model

- **`Animate( Skeleton sk, float dt )`** is a component method. It runs every rendered frame, for every enabled
  instance whose GameObject has a skinned mesh, before every `OnUpdate`. `dt` is the frame's length. What it returns
  is what the mesh is skinned with this frame.
- **A pose** is every joint's transform relative to its parent. `Pose` is a handle to one of the instance's scratch
  poses and lives for one `Animate` call: never keep one in a field.
- **Operations change the pose they are called on.** `Clip.Sample`, `sk.Rest()`, `sk.Current()` and `pose.Copy()`
  take a NEW scratch pose. Everything else (`Blend`, `Layer`, `Add`, `Mirror`, IK, `Inertial`, `Spring` ...) writes
  its result into its first operand and returns that same pose:

  ```csharp
  var walk = sk.Clip( "Walk" ).Sample( t );
  var run  = sk.Clip( "Run" ).Sample( t );
  var move = Pose.Blend( walk, run, 0.3f );   // move IS walk now; run is untouched
  var keep = move.Copy();                      // a second pose with the same content
  move = IK.TwoBone( move, foot, target );     // keep still holds the pose before IK
  ```

  A type has 8 scratch poses per instance unless `[Animation( Poses = n )]` says otherwise; asking for more reuses
  the last one, and the debug data says so (`"poseOverflow": n`, the Animation panel shows it). `Mirror` needs two
  free ones while it runs. Both back ends keep to the type's numbers.
- **Names are resolved at run time.** `sk.Clip( "Walk" )`, `sk.Bone( "head" )`, `sk.Mask( "spine_02" )` take string
  literals; the compiler writes their hashes and the lookup happens against the instance's skeleton. An unknown clip
  samples as the rest pose, an unknown bone is ignored by every call (`IsValid` tells). Clip tables are arrays:
  `static readonly ClipName[] Cheers = { "EMOT_Cheer", "EMOT_Clap", ... };` then `sk.Clip( Cheers[pick % 8] )`; the
  same tables work in GpuComponent, CpuComponent and MixedComponent.
- **Clips outside Animate.** `Clips.Length( gameObject, "Walk" )` and `Clips.Duration( ... )` work from any event
  (OnFixedUpdate, OnUpdate), for timing acts; 0 for an unknown clip.
- **Units.** Everything you pass or get back (targets, bone positions, root motion) is world space in the
  component API's units: inches, X forward, Y left, Z up.
- **Kept state.** What must survive from frame to frame is either your own `[State]` fields (phases, timers, the
  state of your state machine) or kept by the engine per instance: the inertial offsets, the last pose and its
  velocity, the spring bones.

## Content

A skinned mesh comes from a glTF file (`"gltf"` on a mesh in the scene): its skin is the skeleton, its animations are
clips, named as in the file, resampled to 30 frames a second. More clips come from other files:

```json
{ "name": "soldier", "gltf": "models/soldier.glb", "clips": ["models/clips/locomotion.glb", "models/clips/emotes.glb"] }
```

- A clips file needs the joints' nodes and animations only. Its animations are bound to the mesh's skeleton by joint
  NAME: a joint an animation does not target keeps the skeleton's rest pose, a channel on a node that is no joint is
  skipped. 286 clips (21,000 frames, 88 joints) load in about 110 ms.
- Skeletons with the same joint names and parents share clips: list the clip files on one mesh and every character
  with that rig finds them.
- A clip whose last frame is not its first again is an open loop: `Sample( t )` then loops over `frames / 30` seconds
  and blends the last frame into the first. `clip.Length` is the looping period, `clip.Duration` the time from first
  frame to last.
- **Clips play in place by default.** `Clip.Sample` keeps the root joint's (the skeleton's first joint's) height and
  rotation but not its horizontal travel, so a character your code moves never runs ahead of its GameObject and
  snaps back at every loop. For root motion, put `[Animation( RootMotion = true )]` on the type: samples then keep the
  travel, `clip.RootDelta( t0, t1 )` gives the root's movement over a time span (apply it to the GameObject) and
  `pose.LockRoot()` puts the root joint back at rest so the mesh does not move twice.
- Limits: 4 joint influences per vertex; joints up to `[Animation( Joints = n )]` (default 96; more are left at
  rest); a clip costs 48 bytes per joint per frame (no compression yet).
- Left / right pairs for `Mirror` are found by name: `_l` / `_r`, `.L` / `.R`, `Left` / `Right` as a prefix, suffix
  or infix, also when exporters number the joints (`b_LeftHand_011` / `b_RightHand_08`).

## The API

`sk` is the argument of `Animate`.

| | |
|---|---|
| `sk.Clip( "name" )` | a `Clip`: `.Sample( t, loop = true )` (a new pose), `.Duration`, `.Length`, `.IsValid`, `.RootDelta( t0, t1, loop = true )` |
| `sk.Bone( "name" )`, `sk.BoneAt( i )`, `sk.JointCount` | a `Bone`: `.IsValid`, `.Index`, `.Parent`, `.Child`, `.Mirror`, `.Mask` |
| `sk.Mask( "bone" )`, `sk.All` | a `BoneMask`: 1 on the bone and everything below it; `.Inverted`, `.Scaled( w )` |
| `sk.Rest()`, `sk.Current()` | new poses: the bind pose; what the mesh showed last frame |
| `Clips.Length( go, "name" )`, `Clips.Duration( go, "name" )` | a clip's timing from any event, outside Animate too |
| `Pose.Blend( a, b, w )` | a towards b by w |
| `pose.Layer( over, mask, w = 1 )` | `over` replaces the pose where the mask says |
| `pose.MakeAdditive( reference )`, `pose.Add( additive, w = 1 )`, `pose.Add( additive, mask, w )` | additive animation: the difference from a reference, applied on top (w may exceed 1) |
| `pose.Copy()`, `pose.Mirror()`, `pose.LockRoot()` | |
| `pose.Inertial( key, halfLife = 0.1 )` | inertial blending (below) |
| `Anim.Fade( w, on, seconds, dt )` | a cross-fade weight for a `[State] float` |
| `IK.TwoBone( pose, tip, target [, pole], w )` | arms and legs |
| `IK.LookAt( pose, bone, target, maxDegrees = 70, w = 1, chain = 1 [, modelForward] )` | heads, aiming |
| `IK.Chain( pose, tip, length, target, iterations = 8, w = 1 )` | tails, spines (cyclic coordinate descent) |
| `IK.FootPlant( pose, foot, hitPoint, hitNormal, w = 1 )` | a foot on the ground a ray found |
| `pose.Spring( bone, stiffness = 150, damping = 10, gravity = 0, w = 1 )` | a spring (jiggle) bone |
| `pose.Ragdoll( mask, w = 1, drive = 0 )` | physics as a pose source (below) |
| `MotionMatch.Query( pose, footL, footR, in13, in23, in1 )`, `m.Search( clip, step = 1 )`, `m.Clip / .Time / .Cost` | motion matching (below) |
| `sk.ClipAt( id )`, `clip.Index` | a clip kept as a `[State] int` across frames |
| `pose.Bone( bone )` | where a bone of THIS pose is in the world: `.Position`, `.Rotation` |
| `pose.Offset( bone, worldOffset )`, `pose.Rotate( bone, worldRotation, w = 1 )` | direct edits |
| `Bones.World( gameObject, "bone" )`, `Bones.Velocity( ... )`, `Bones.Exists( ... )` | any component reads any skinned GameObject's bones |

### Blends, layers, additives

```csharp
// a 2D locomotion blend is a chain: each Blend's weight is its share of the sum so far
var pose = Pose.Blend( Pose.Blend( fwd.Sample( t ), left.Sample( t ), wl / (wf + wl) ), right.Sample( t ), wr / (wf + wl + wr) );
// an upper-body layer
pose = pose.Layer( sk.Clip( "Wave" ).Sample( t ), sk.Mask( "spine_02" ), Waving );
// an additive lean: a pose set authored relative to its first frame
var lean = sk.Clip( "Lean_Additive" ).Sample( frame / 30f, false ).MakeAdditive( sk.Clip( "Lean_Additive" ).Sample( 0f, false ) );
pose = pose.Add( lean, LeanAmount );
```

A mask is one bone's subtree. For several limbs call `Layer` once per limb; `mask.Inverted` is everything else.

### Transitions without a graph

A state machine is a field. To ease the switch there are two tools.

- **Inertial blending.** Call `pose.Inertial( key, halfLife )` every frame, with a `key` that says where the pose
  came from (your state, a clip id). While the key stays the same the pose passes through. In the frame the key
  changes, the difference between what was shown last frame and the new pose, and the velocity it had, becomes an
  offset that decays with the half life (critically damped). Only the new source is sampled after a switch, which is
  what makes it cheap for crowds. Put it after the blending and before IK, so IK targets stay exact.
- **Cross-fade.** Keep a weight in a `[State] float`, move it with `Anim.Fade`, and `Pose.Blend` both sources while
  it is between 0 and 1.

### IK and physics queries

`IK.TwoBone` solves the two bones above the tip analytically and leaves the tip's orientation alone; with a pole the
middle joint bends towards that point. `IK.LookAt` turns a bone so the character's front, as that bone carries it,
points at the target, limited to `maxDegrees` from where the animation had it, shared over `chain` bones. The model is
taken to face glTF's front (+Z of the file); pass `modelForward` for one that does not. `IK.Chain` runs a fixed number
of passes (at most 16) over the `length` bones above the tip: 3 from a tail's tip reaches the bone the tail hangs on.

Rays come from the GPU physics world and answer a tick later, so ask in `OnFixedUpdate` and use the answer in
`Animate`:

```csharp
protected override void OnFixedUpdate()
{
	var hit = Physics.Result( ComponentIndex );                         // last tick's answer
	FootWeight = Anim.Fade( FootWeight, hit.Hit, 0.2f, Time.Delta );
	if ( hit.Hit ) { FootGround = hit.HitPosition; FootNormal = hit.Normal; }
	var foot = Bones.World( GameObject, "foot_l" ).Position;
	Physics.RaycastAt( ComponentIndex, new Vector3( foot.x, foot.y, WorldPosition.z + 24f ), Vector3.Down, 40f, Rigidbody );
}
// in Animate:
pose = IK.FootPlant( pose, sk.Bone( "foot_l" ), FootGround, FootNormal, FootWeight );
```

`FootPlant` stands the ankle at its rest-pose height above the ground it found, plus whatever the animation lifts it
above that height (a step still lifts; hips dropped with `pose.Offset` do not sink the sole), solves the leg and tilts
the foot to the normal. Two feet need two query slots (`ComponentIndex * 2`, `+ 1`). To let both feet reach lower ground,
drop the hips first: `pose.Offset( sk.Bone( "pelvis" ), Vector3.Down * drop )`.

### Motion matching

Instead of choosing clips by rules, ask which frame of which clip fits best. `MotionMatch.Query` describes what the
character should do: where its feet are now (from a pose, usually `sk.Current()`) and where gameplay wants its root in
1/3, 2/3 and 1 second (inches, the GameObject's own frame, the same frame as `clip.RootDelta`). Each `Search` compares
the query with every `step`-th frame of one clip and keeps the best so far, so a database is a clip table and a loop:

```csharp
static readonly ClipName[] Locomotion = { "Idle", "Walk_F", "Run_F", "Walk_L", "Walk_R", "Walk_B", "Idle_To_Walk", "Walk_To_Idle" };
[State] public int Playing = -1;
[State] public float Time;

protected override Pose Animate( Skeleton sk, float dt )
{
	Time += dt;
	var v = WantedVelocity;                                            // inches per second, the GameObject's frame
	var m = MotionMatch.Query( sk.Current(), sk.Bone( "foot_l" ), sk.Bone( "foot_r" ), v * 0.333f, v * 0.667f, v );
	for ( int i = 0; i < 8; i++ ) m = m.Search( sk.Clip( Locomotion[i] ), 2 );
	if ( m.Clip.Index != Playing || Math.Abs( m.Time - Time ) > 0.25f ) { Playing = m.Clip.Index; Time = m.Time; }
	return sk.ClipAt( Playing ).Sample( Time ).Inertial( Playing, 0.15f );   // the jump eases
}
```

The features are each foot relative to the root joint and the root's travel at the three times, all in inches and of
equal weight; `m.Cost` is the summed squared difference. It is brute force: no index, no precomputed database, the
candidates' features are computed from the clips during the search, so it works on any clip the moment it loads and
runs the same on the GPU and the CPU. Cost grows with clips x frames / step; measured numbers are under "CPU, GPU,
mixed". Search less often (every few frames, staggered by `ComponentIndex`) when the database grows.

### Springs

`pose.Spring( bone, stiffness, damping, gravity, w )` makes the bone's far end follow the animation like a mass on a
spring in the world: tails, ponytails, antennas, pouches. For a chain call it for each bone, parent first. Stiffness
60 to 400, damping 4 to 20 are the useful ranges at 30 fps and up.

### Physics as a pose source (ragdolls)

`pose.Ragdoll( mask, w, drive )` blends, where the mask says, towards the pose the GameObject's ragdoll parts are in.
With the ragdoll running (`SkinnedModelRenderer.Ragdoll`) and a mask of one arm, only that arm is simulated: the
parts outside the mask follow the animation and the arm hangs off them; fade `w` to 0 to blend it home. `drive` is
how strongly the masked joints are pulled towards the animated pose (0 limp, 1 full): an active ragdoll for hit
reactions. A ragdoll that `Animate` does not blend takes the whole body, so a plain death needs no animation code.
GPU only (a CpuComponent's `Ragdoll` passes the pose through; tested). How it works, for whoever touches either
side: an Animate-driven instance has the skin flag `SG_SKIN_CODE`; the physics export writes its parts to
`sg_skin_ragdollPose` (model space, `w = 1` = simulated this tick) instead of the palette; before the first blend
`Ragdoll` writes the animation-only joints to `sg_skin_animTarget` (drive targets and kinematic parts) and each
joint's weight and drive of this frame to `SgBoneMotion` (`velocity.w`, `position.w`), which the physics reads.
Verified end to end (`node tests/animation/run.mjs ragdoll`, the humanoid fixture with its generated ragdoll, the left
arm masked): limp, the hand falls 21 inches; with `drive = 1` it stays within 5.5 inches of the animation; the
unmasked body stays on the animation to 0.000 inches; fading the weight to 0 brings the arm back to the pose exactly.
A non-humanoid generated ragdoll (the fox) has no drives: weights work there, `drive` does nothing.

## Reading bones (bones for everyone)

Any component reads any skinned GameObject's bones: `Bones.World( go, "hand_r" )` (position and rotation),
`Bones.Velocity( go, "hand_r" )` (inches per second, the GameObject's own motion included).

- **On the GPU these are this frame's bones, with no readback.** All `Animate` functions run first; they write the
  pose, the model-space joints and each joint's world position and velocity. Every `OnUpdate`, frame kernel, draw
  hook and `OnParticle` of the frame runs after and reads them. `OnFixedUpdate` runs before the frame's `Animate`
  and sees the last frame's.
- Particles from bones and contacts in one script (`examples/animation-basics/Code/BoneSparks.gs`):

  ```csharp
  protected override void OnUpdate()
  {
  	var tip = Bones.World( Character, "sword_tip" );
  	Trail.Emit( tip.Position, Bones.Velocity( Character, "sword_tip" ) * 0.3f );
  }
  protected override void OnCollisionStart( Collision c ) => Sparks.BurstAt( 40, c.Contact.Point, -c.Contact.Normal );
  ```

- `Bones.Velocity` is zero for a mesh no `Animate` drives (the engine's own clip player does not track it).
- Cost (M1 Pro, `node tests/animation/run.mjs perf`): 1,000 GPU components reading 8 bones each of an 88-joint
  soldier: 0.083 ms per frame for all 8,000 reads. On the CPU: 0.24 microseconds per read (800 reads 0.19 ms). A read
  finds the bone by name hash in the skeleton (a scan over its joints); read once per frame and keep the value.
- **In a CpuComponent** `Bones.*` reads the engine's CPU copy, which exists for GameObjects animated by CPU
  components: this frame's when the animating type runs earlier in execution order, else the last frame's. Bones of
  a GameObject animated on the GPU are not visible to CPU code: there is no per-frame readback (the debugger's
  `sg_game_anim_debug_bones` is a blocking readback of about 0.9 ms per entity; `sg_game_request_entity_poses` is
  the asynchronous one for a host). Keep gameplay that needs bones on the GPU side, or make the animating component
  a CpuComponent.
- A CPU-animated GameObject's pose reaches the GPU at this frame's render; GPU components reading its bones in
  `OnUpdate` see it one frame late.

## CPU, GPU, mixed

The library is one source compiled for both, and the two agree to float noise: the test measures 0.00002 inches
over 13 operations.

| | GpuComponent | CpuComponent | MixedComponent |
|---|---|---|---|
| `Animate` runs | one thread per instance, one dispatch per type | one call per instance on the game thread | on the GPU |
| scratch | `Joints x (Poses x 48 + 160) + 2048` bytes of GPU memory per instance | host memory; the type's Joints and Poses, at most 256 and 16 | as GPU |
| `Physics.*`, `pose.Ragdoll` | yes | no (the ragdoll blend passes the pose through) | yes |
| other GameObjects' transforms (`LookTarget.WorldPosition`) | live | the scene's CPU copy: where it was loaded or last put from the CPU | live |
| `Bones.*` of others | this frame | CPU-animated GameObjects only | this frame |

Use the GPU for crowds and for anything that reads physics; the CPU for a few characters driven by logic that is
easier on the CPU. Measured on an Apple M1 Pro with 88-joint characters doing a walk / run blend, an upper-body layer,
two-bone IK on both legs and a look-at over two bones: 1,000 characters on the GPU cost 1.4 to 1.6 ms per frame for
`Animate`; 100 characters on the CPU cost 1.3 to 1.6 ms per frame on one thread. (Skinning and drawing the 1,000
meshes is the scene renderer's cost, about 25 ms at 960 x 540 in that test, three passes over every mesh.) Memory per
character on the GPU at `Joints = 96, Poses = 4`: scratch 18.4 KB, kept state 15.4 KB, debug record 2 KB, plus 272 B
per joint of skinning buffers (88 joints: 23.9 KB), about 60 KB in all.

**The web.** GPU components that animate use only what other GPU components use (buffer references, the scene's
skin tables). CPU components that animate run in the browser too: the page translates CPU components to JavaScript
(web/playground/cpu/translate.js) and the animation library goes with them, built for a third back end
(`SGPU_CPU_JS` in sgpu_anim.glsl: the same shared code, host calls are lib.js's `sga*` built-ins, which reach the
wasm engine's scene_anim.c through comp_cpu.c's `sgweb_anim_*` exports; the scratch poses live in the page). Checked
with `node tests/animation/web.mjs` (headless Chrome, a shipped export of the compare probes as CpuComponents): all 16
operations, root motion and `Clips.Length` match the native CPU run of the same 60 frames to 0.00001 inches.

## Testing

`node tests/animation/run.mjs` (under the team's build lock; builds the runtime first, `--no-build` skips; exit 1 on
any failure):

- `compare`: 16 operations (and root motion on / off, `Clips.Length` outside Animate, the pose-budget report) run as a
  GpuComponent and as a CpuComponent; the two must agree on the last frame and on the sum over all 60 frames within
  0.02 inches (they agree to 0.00004), then each operation must do what it says: IK reaches its target or straightens
  towards it, inertial switches do not pop and converge, layers and masks touch only their bones.
- `example`: examples/animation-basics end to end, the debug data, blocking and request / poll.
- `clones`: a fox cloned 99 times from GPU#; every clone animates on its own and reads its own bones.
- `perf` (needs the playground's licensed soldiers): 1,000 on the GPU, 100 on the CPU, bones for everyone; fails above
  3.0 ms / 2.6 ms.

## Debug data

Every `Animate` records its calls for its instance (always: 8 words per call, at most 63). A host reads them through
`sgpu.h`:

- `sg_game_anim_debug_json( game, entity, &json )`: the last `Animate` as nodes in call order:
  `{"id", "parent", "op", "pose", "clip", "time", "duration", "phase", "weight", "args"}`; `parent` is the call that
  consumed the node's pose, so the list is a tree rooted at `Commit`; `weight` is the node's share in its parent;
  plus `"ik": [{"bone", "op", "node", "target", "pole", "weight"}]` in world metres.
- `sg_game_anim_debug_bones( game, entity, out, max, &count )`: 8 floats per joint (position, rotation, scale), world
  space in the scene's units (metres, +Y up); `sg_game_anim_debug_skeleton_json` gives names and parents in the same
  order. Works for any skinned entity.
- Each is one or three small blocking readbacks: 0.4 to 1.2 ms on a small scene, but a blocking read waits for every
  frame in flight, 18 ms and more on a 1,000-soldier crowd. A host that follows an entity every frame uses the pair
  `sg_game_anim_debug_request( game, entity )` / `sg_game_anim_debug_poll( game, entity, &json, bones, max, &count )`:
  request queues the copies and returns at once (0.1 ms; 1 while an earlier request is in flight), poll returns 1
  until they landed (a frame or two) and then the same JSON and bones once. Poll every frame, request again when an
  answer arrives.
- `sgpu-player <project> --headless --frames N --anim-debug ENTITY:FILE` writes all three after a run.

## Hand-written GLSL components

The GPU# calls are thin names over `shaders/components/sgpu_anim.glsl`. A `.glsl` component that defines
`SgPoseRef Animate(uint sk, float dt)` gets the library, the scratch and the event the same way
(`//@ anim joints=96 poses=8` sizes the scratch): `saSample(saClip(hash), t, true)`, `saBlend`, `saLayer`,
`saTwoBone` ... with FNV-1a 32 hashes of the names.
