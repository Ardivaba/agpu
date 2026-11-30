using System.Collections.Generic;
using Sandbox.Gpu;

namespace Sandbox
{
	/// <summary>
	/// A GameObject: in GLSL its entity id (uint, 0 = none). Its transform is read with sgEntity* and written with
	/// sgSetEntity* (the component's own GameObject is better moved through WorldPosition/WorldRotation).
	/// </summary>
	[GlslType( "uint" ), GlslEntity]
	public sealed class GameObject
	{
		[Glsl( "{this}" )] public uint Id => 0;
		[GlslIntrinsic( "IsValid" )] public bool IsValid() => false;
		[Glsl( "sgEntityPosition({this})" ), GlslSet( "sgSetEntityPosition({this}, {value})" )] public Vector3 WorldPosition { get => default; set { } }
		[Glsl( "sgEntityRotation({this})" ), GlslSet( "sgSetEntityRotation({this}, {value})" )] public Rotation WorldRotation { get => default; set { } }
		[Glsl( "sgEntityScale({this})" )] public Vector3 WorldScale => default;
		[Glsl( "sgEntityTransform({this})" )] public Transform WorldTransform => default;
		[GlslSet( "sgSetEntityVisible({this}, {value})" )] public bool Visible { set { } }
		/// <summary>The render material it is drawn with from now on: a scene material index (0 "default", then the scene
		/// file's "materials" in order; -1 the mesh's own). Looks only: what sound hears is <see cref="Acoustics.SetMaterial(GameObject, int)"/>.</summary>
		[GlslSet( "sgSetEntityMaterial({this}, uint({value}))" )] public int RenderMaterial { set { } }
		/// <summary>Project this mesh's culling bounds with Camera.CurvatureRadius. Its vertex shader must apply the same island-centred spherical chart projection.</summary>
		[GlslSet( "sgSetEntityCurvedBounds({this}, {value})" )] public bool CurvedBounds { set { } }
		/// <summary>How many copies of this GameObject's copied virtual-geometry mesh ("virtualCopies") are live this frame:
		/// only those are seeded and drawn, so a mesh can declare tens of thousands of copies and pay for the ones in use.
		/// Unset: every copy. Set it each frame (a kernel may set it once the count is known).</summary>
		[GlslSet( "sgSetEntityVirtualCopies({this}, {value})" )] public int VirtualCopies { set { } }
		[Glsl( "sgEntityBody({this})" )] public Rigidbody Rigidbody => default;
		/// <summary>Moves the GameObject: through its kinematic body (keeping the body offset), else directly.</summary>
		[Glsl( "sgMoveEntitySbox({this}, {0}, {1})" )] public void Move( Vector3 position, Rotation rotation ) { }
		/// <summary>
		/// Clones this GameObject <paramref name="count"/> times while the game runs: its mesh, skinned mesh (own bones),
		/// animation, body and components, each clone with a new id, two or three frames later (between frames). The
		/// clones' components start fresh; give a component an <c>int CloneIndex</c> (0..count-1), <c>int CloneTag</c>
		/// or <c>uint CloneSource</c> [State] field and it is set for each clone, so its OnStart can place and vary it.
		/// Each call is a request: call it once (OnStart, or behind a flag), not every frame.
		/// </summary>
		[Glsl( "sgCloneEntity({this}, uint(max({0}, 1)), uint({1}))" )] public void Clone( int count = 1, int tag = 0 ) { }
		/// <summary>Clones this GameObject <paramref name="count"/> times at <paramref name="position"/> (world, inches).</summary>
		[Glsl( "sgCloneEntityAt({this}, uint(max({1}, 1)), uint({2}), sgFromSbox({0}))" )] public void Clone( Vector3 position, int count = 1, int tag = 0 ) { }
		/// <summary>The component of type T on this GameObject (an invalid reference when it has none).</summary>
		[GlslIntrinsic( "Get" )] public T Get<T>() => default;
		[GlslIntrinsic( "Get" )] public T GetComponent<T>() => default;
		[Glsl( "0u" )] public static GameObject None => default;
	}

	/// <summary>Physics body types (sgBodyType).</summary>
	public enum BodyType { Static = 0, Kinematic = 1, Dynamic = 2 }

	/// <summary>A GPU physics body (GLSL uint body index, SG_NONE = none). Commands apply at the next physics step.</summary>
	[GlslType( "uint" )]
	public struct Rigidbody
	{
		[Glsl( "SG_NONE" )] public static Rigidbody None => default;
		[Glsl( "({this} != SG_NONE)" )] public bool IsValid() => false;
		[Glsl( "sgBodyPositionSbox({this})" )] public Vector3 Position => default;
		[Glsl( "sgBodyRotationSbox({this})" )] public Rotation Rotation => default;
		[Glsl( "sgBodyVelocitySbox({this})" )] public Vector3 Velocity => default;
		[Glsl( "sgBodyAngularVelocitySbox({this})" )] public Vector3 AngularVelocity => default;
		[Glsl( "sgBodyType({this})" )] public BodyType Type => default;
		[Glsl( "sgBodyMass({this})" )] public float Mass => 0;
		[Glsl( "sgBodyEntity({this})" )] public GameObject GameObject => default;
		[Glsl( "sgSetTransformSbox({this}, {0}, {1})" )] public void SetTransform( Vector3 position, Rotation rotation ) { }
		[Glsl( "sgSetVelocitySbox({this}, {0}, {1})" )] public void SetVelocity( Vector3 linear, Vector3 angular ) { }
		[Glsl( "sgSetKinematicTargetSbox({this}, {0}, {1})" )] public void SetKinematicTarget( Vector3 position, Rotation rotation ) { }
		[Glsl( "sgApplyImpulseSbox({this}, {0})" )] public void ApplyImpulse( Vector3 impulse ) { }
		[Glsl( "sgApplyImpulseSbox({this}, {0}, {1})" )] public void ApplyImpulseAt( Vector3 impulse, Vector3 point ) { }
		[Glsl( "sgApplyForceSbox({this}, {0})" )] public void ApplyForce( Vector3 force ) { }
		[Glsl( "sgApplyForceSbox({this}, {0}, {1})" )] public void ApplyForceAt( Vector3 force, Vector3 point ) { }
		[Glsl( "sgApplyTorqueSbox({this}, {0})" )] public void ApplyTorque( Vector3 torque ) { }
		[Glsl( "sgWakeBody({this})" )] public void Wake() { }
		/// <summary>Remove the body (at the next physics step).</summary>
		[Glsl( "sgDestroyBody({this})" )] public void Destroy() { }
		/// <summary>Collision filter: a pair collides when each one's category (bits) is in the other's mask.</summary>
		[Glsl( "sgSetCollisionFilter({this}, 0u, (uint({0}) & 0xFFFFu) | (uint({1}) << 16))" )] public void SetCollisionFilter( uint category, uint mask ) { }
		[Glsl( "(sgBodyShape({this}) == SG_SHAPE_BOX)" )] public bool IsBox => false;
		/// <summary>A box's half extents (inches; sphere: radius in x).</summary>
		[Glsl( "abs(sgWorldDirToSbox(sgBodyDims({this})) / SG_SBOX_M)" )] public Vector3 HalfExtents => default;
		public static bool operator ==( Rigidbody a, Rigidbody b ) => false;
		public static bool operator !=( Rigidbody a, Rigidbody b ) => false;
		public override bool Equals( object o ) => false;
		public override int GetHashCode() => 0;
	}

	/// <summary>A GameObject's mesh (GLSL: its entity id). As a [Property] it is a GameObject reference.</summary>
	[GlslType( "uint" ), GlslEntity]
	public sealed class ModelRenderer
	{
		[Glsl( "{this}" )] public GameObject GameObject => default;
		[GlslIntrinsic( "IsValid" )] public bool IsValid() => false;
		[Glsl( "sgEntityPosition({this})" )] public Vector3 WorldPosition => default;
		[Glsl( "sgEntityRotation({this})" )] public Rotation WorldRotation => default;
		[GlslSet( "sgSetEntityVisible({this}, {value})" )] public bool Visible { set { } }
		[Glsl( "sgEntitySlot({this})" )] public uint InstanceSlot => 0;
	}

	/// <summary>A GameObject's skinned mesh: animation (GPU clips) and ragdolls. GLSL: its entity id.</summary>
	[GlslType( "uint" ), GlslEntity]
	public sealed class SkinnedModelRenderer
	{
		[Glsl( "{this}" )] public GameObject GameObject => default;
		[GlslIntrinsic( "IsValid" )] public bool IsValid() => false;
		[Glsl( "sgEntityPosition({this})" )] public Vector3 WorldPosition => default;
		[Glsl( "sgEntityRotation({this})" )] public Rotation WorldRotation => default;
		[GlslSet( "sgSetEntityVisible({this}, {value})" )] public bool Visible { set { } }
		/// <summary>The scene instance slot the animation and ragdoll functions take.</summary>
		[Glsl( "sgEntitySlot({this})" )] public uint InstanceSlot => 0;
		/// <summary>The clip playing (fading in), SG_NONE when none.</summary>
		[Glsl( "sgAnimClip(sgEntitySlot({this}))" )] public uint CurrentClip => 0;
		[Glsl( "sgAnimPlaying(sgEntitySlot({this}))" )] public bool IsPlaying => false;
		/// <summary>Crossfade to a clip id (SG_CLIP_&lt;mesh&gt;_&lt;clip&gt; constants).</summary>
		[Glsl( "sgAnimPlay(sgEntitySlot({this}), {0}, {1}, {2}, {3})" )] public void Play( uint clip, float speed = 1f, bool loop = true, float fadeSeconds = 0.2f ) { }
		/// <summary>
		/// Crossfade to a clip by name unless it is already playing (looked up among the mesh's clips at run time,
		/// sgAnimPlayNamed; nothing happens when the mesh has no such clip). Call it every tick with the clip you want.
		/// </summary>
		[Glsl( "sgAnimPlayNamed(sgEntitySlot({this}), {0:hash}, {1}, {2}, {3})" )] public void Play( string clip, float speed = 1f, bool loop = true, float fadeSeconds = 0.2f ) { }
		/// <summary>Crossfade to a clip chosen at run time (Anim.EightWay...).</summary>
		[Glsl( "sgAnimPlayNamed(sgEntitySlot({this}), {0}, {1}, {2}, {3})" )] public void Play( ClipName clip, float speed = 1f, bool loop = true, float fadeSeconds = 0.2f ) { }
		/// <summary>The clip id of a name on this mesh (SG_NONE when it has none).</summary>
		[Glsl( "sgAnimFindClip(sgEntitySlot({this}), {0:hash})" )] public uint FindClip( string clip ) => 0;
		[Glsl( "sgAnimStop(sgEntitySlot({this}))" )] public void Stop() { }
		[Glsl( "sgAnimSetLayer(sgEntitySlot({this}), {0})" )] public void SetLayerWeight( float weight ) { }
		[Glsl( "sgClipDuration({0})" )] public float ClipDuration( uint clip ) => 0;
		/// <summary>Go limp: a ragdoll from the current pose, with an impulse (s&amp;box units).</summary>
		[Glsl( "sgRagdollStartSbox(sgEntitySlot({this}), {0})" )] public void Ragdoll( Vector3 impulse ) { }
		/// <summary>Go limp, hit at a world point (s&amp;box units): the part nearest the point takes the impulse there (and turns),
		/// what it cannot take moves the whole body.</summary>
		[Glsl( "sgRagdollStartSbox(sgEntitySlot({this}), {0}, {1})" )] public void Ragdoll( Vector3 impulse, Vector3 point ) { }
		[Glsl( "sgRagdollStop(sgEntitySlot({this}), {0})" )] public void StopRagdoll( float fadeSeconds ) { }
		/// <summary>Moves the GameObject: through its kinematic body (keeping the body offset; it arrives at the next physics step), else directly.</summary>
		[Glsl( "sgMoveEntitySbox({this}, {0}, {1})" )] public void Move( Vector3 position, Rotation rotation ) { }
		/// <summary>World position of a joint (an SG_JOINT_&lt;mesh&gt;_&lt;joint&gt; id) in the pose of the last render.</summary>
		[Glsl( "sgJointPositionSbox(sgEntitySlot({this}), {0})" )] public Vector3 JointPosition( uint joint ) => default;
		/// <summary>Freeze this renderer in the pose another one (same skeleton) showed at the last render: a one-off copy of every joint, playback stops.</summary>
		[Glsl( "sgCopyPose(sgEntitySlot({0}), sgEntitySlot({this}))" )] public void CopyPose( SkinnedModelRenderer from ) { }
		/// <summary>How many joints the skeleton has (0 when the mesh isn't skinned).</summary>
		[Glsl( "sgJointCount(sgEntitySlot({this}))" )] public uint JointCount => 0;
		/// <summary>A joint's parent joint, -1 for a root (joint ids are the skeleton's parents-first order: a parent always has a lower id).</summary>
		[Glsl( "sgJointParent(sgEntitySlot({this}), {0})" )] public int JointParent( uint joint ) => 0;
		/// <summary>A joint's rest (bind) transform relative to its parent (inches, s&amp;box axes).</summary>
		[Glsl( "sgJointRestSbox(sgEntitySlot({this}), {0})" )] public JointPose JointRest( uint joint ) => default;
		/// <summary>
		/// Drive a joint from gameplay (a ragdoll's parts, procedural animation): its world transform this frame (s&amp;box
		/// space). The skinning stage reads driven joints as written, after the kernels of the frame: drive every joint of the
		/// skeleton (children don't follow a driven parent), every frame, until <see cref="ReleaseJoints"/>. Any program.
		/// </summary>
		[Glsl( "sgSetJointWorldSbox(sgEntitySlot({this}), {0}, {1}, {2})" )] public void SetJoint( uint joint, Vector3 position, Rotation rotation ) { }
		/// <summary>The same with the joint's transform relative to the GameObject (inches, s&amp;box axes).</summary>
		[Glsl( "sgSetJointModelSbox(sgEntitySlot({this}), {0}, {1}, {2})" )] public void SetJointModel( uint joint, Vector3 position, Rotation rotation ) { }
		/// <summary>Hand the joints back to the animation system (the pose pass builds them from the local pose again).</summary>
		[Glsl( "sgReleaseJoints(sgEntitySlot({this}))" )] public void ReleaseJoints() { }
	}

	/// <summary>A joint's transform relative to its parent joint (inches, s&amp;box axes): a rest pose, a clip's pose at a time.</summary>
	[GlslType( "SgJointPoseSbox" )]
	public struct JointPose
	{
		[Glsl( "{this}.t" )] public Vector3 Position;
		[Glsl( "{this}.r" )] public Rotation Rotation;
		[Glsl( "{this}.s" )] public Vector3 Scale;
	}

	/// <summary>An image property (png/jpg/tga, RGBA8, mipmapped): GLSL sampler2D. Default value: a path string.</summary>
	[GlslType( "sampler2D" )]
	public struct Texture
	{
		[Glsl( "texture({this}, {0})" )] public Color Sample( Vector2 uv ) => default;
		[Glsl( "textureLod({this}, {0}, {1})" )] public Color SampleLod( Vector2 uv, float lod ) => default;
		[Glsl( "texelFetch({this}, {0}, {1})" )] public Color Load( Vector2Int texel, int lod = 0 ) => default;
		/// <summary>Sample with explicit screen-space derivatives of uv (ray traced draws: the pixel's footprint), so the mip and anisotropic filtering follow the surface.</summary>
		[Glsl( "textureGrad({this}, {0}, {1}, {2})" )] public Color SampleGrad( Vector2 uv, Vector2 ddx, Vector2 ddy ) => default;
		/// <summary>Bilinear sample at uv (no mips): the same as Sample on an "image:" texture, explicit for clarity.</summary>
		[Glsl( "textureLod({this}, {0}, 0.0)" )] public Color SampleLinear( Vector2 uv ) => default;
		/// <summary>
		/// Kernels: write one texel of an <c>"image:&lt;name&gt;:&lt;w&gt;x&lt;h&gt;"</c> texture (RGBA32F, created zeroed, shared by
		/// name; every program samples it with this field's Filter and Wrap). Only on this component's own Texture fields.
		/// </summary>
		[Glsl( "sgImageStore({this}_Slot, {0}, {1})" )] public void Store( Vector2Int texel, Vector4 value ) { }
		[Glsl( "vec2(textureSize({this}, 0))" )] public Vector2 Size => default;
		[Glsl( "{0}" )] public static implicit operator Texture( string path ) => default;
	}

	/// <summary>A data property (.bin: int32 w, int32 h, w*h RGBA float32): GLSL sampler2D, nearest + clamp.</summary>
	[GlslType( "sampler2D" )]
	public struct DataTexture
	{
		[Glsl( "texelFetch({this}, {0}, 0)" )] public Vector4 Load( Vector2Int texel ) => default;
		[Glsl( "texelFetch({this}, ivec2({0}, {1}), 0)" )] public Vector4 Load( int x, int y ) => default;
		[Glsl( "texture({this}, {0})" )] public Vector4 Sample( Vector2 uv ) => default;
		[Glsl( "vec2(textureSize({this}, 0))" )] public Vector2 Size => default;
		[Glsl( "{0}" )] public static implicit operator DataTexture( string path ) => default;
	}

	/// <summary>s&amp;box's IsValid() for references.</summary>
	public static class IsValidExtensions
	{
		[GlslIntrinsic( "IsValid" )] public static bool IsValid( this GpuComponent component ) => false;
	}
}

namespace Sandbox.Gpu
{
	/// <summary>
	/// Base class of components that run on the CPU: the same members and lifecycle as <see cref="GpuComponent"/>, one
	/// call per instance on the game thread instead of one GPU thread. For what the GPU can't do (unbounded loops and
	/// data, and later files, sockets and native libraries). A CPU component's fields are mirrored to the GPU every
	/// tick, so GPU components read them like any other component's; it has no draw hooks, kernels or textures.
	/// A component that only uses its own fields, its transform, Time and Input runs unchanged under either base.
	/// </summary>
	public abstract class CpuComponent : GpuComponent
	{
	}

	/// <summary>
	/// Base class of components that run on both: the usual lifecycle methods (OnStart, OnFixedUpdate, OnUpdate, draw
	/// hooks, kernels...) run on the GPU, and <see cref="OnCpuStart"/>, <see cref="OnCpuFixedUpdate"/> and
	/// <see cref="OnCpuUpdate"/> on the CPU, over the same fields. A field has one owner: <c>[Cpu]</c> fields are the
	/// CPU's (it writes them; they reach the GPU before each tick's and frame's GPU code, so the GPU reads them fresh),
	/// every other field is the GPU's (the CPU reads them a few frames late). The CPU methods move the GameObject
	/// (WorldPosition, WorldRotation, WorldScale); a method only they reach is compiled for the CPU only.
	/// </summary>
	public abstract class MixedComponent : GpuComponent
	{
		/// <summary>On the CPU: the first tick the instance exists.</summary>
		protected virtual void OnCpuStart() { }
		/// <summary>On the CPU: every fixed tick, before the tick's GPU code.</summary>
		protected virtual void OnCpuFixedUpdate() { }
		/// <summary>On the CPU: every frame, before the frame's GPU code.</summary>
		protected virtual void OnCpuUpdate() { }
	}

	/// <summary>
	/// Base class of GPU# components. Each instance is one GPU thread; this = the instance. Other components are
	/// references (entity ids in GLSL): read their members freely, change them only through [Message]/[Rpc] methods.
	/// </summary>
	public abstract class GpuComponent
	{
		/// <summary>The GameObject's world position (s&amp;box space: inches, Z up).</summary>
		[Glsl( "Position", Remote = "sgEntityPosition({entity})", Lvalue = true )] public Vector3 WorldPosition { get; set; }
		[Glsl( "Rotation", Remote = "sgEntityRotation({entity})", Lvalue = true )] public Rotation WorldRotation { get; set; }
		[Glsl( "Scale", Remote = "sgEntityScale({entity})", Lvalue = true )] public Vector3 WorldScale { get; set; }
		[Glsl( "SgTransform(Position, Rotation, Scale)", Remote = "sgEntityTransform({entity})" )] public Transform WorldTransform => default;
		[Glsl( "EntityId", Remote = "{entity}" )] public GameObject GameObject => default;
		[Glsl( "Enabled", Remote = "{type}_Get_Enabled({inst})", Lvalue = true )] public bool Enabled { get; set; }
		/// <summary>This instance's index among the instances of its type.</summary>
		[Glsl( "ComponentIndex", Remote = "{inst}" )] public uint ComponentIndex => 0;
		/// <summary>The GameObject's physics body (Rigidbody.None without one).</summary>
		[Glsl( "sgEntityBody(EntityId)", Remote = "sgEntityBody({entity})" )] public Rigidbody Rigidbody => default;
		[GlslIntrinsic( "Get" )] public T Get<T>() => default;
		[GlslIntrinsic( "Get" )] public T GetComponent<T>() => default;

		/// <summary>First tick the instance exists.</summary>
		protected virtual void OnStart() { }
		/// <summary>Every fixed tick (Time.Delta = the tick length).</summary>
		protected virtual void OnFixedUpdate() { }
		/// <summary>Every frame before rendering.</summary>
		protected virtual void OnUpdate() { }
		/// <summary>The tick after the instance was removed.</summary>
		protected virtual void OnDestroy() { }
		/// <summary>
		/// Animation as code (docs/animation.md): every frame, before every OnUpdate, for each instance whose GameObject has
		/// a skinned mesh. Build a pose from clips, blends, layers, IK... and return it: the mesh is skinned with it and
		/// its bones are what <see cref="Bones"/> gives every other component this frame. <paramref name="dt"/> is the
		/// frame's length. The same code runs in a GpuComponent, a CpuComponent and (on the GPU) a MixedComponent.
		/// </summary>
		protected virtual Pose Animate( Skeleton sk, float dt ) => default;
		/// <summary>
		/// Inside the GPU physics solver, at the start of every substep, for instances whose GameObject has a body:
		/// read and change its velocity, add forces (<see cref="PhysicsStep"/>).
		/// </summary>
		protected virtual void OnPhysicsStep() { }
		/// <summary>
		/// Inside the GPU physics solver, at the start of every substep: one GPU thread per (dynamic body, enabled
		/// instance), so a force field over thousands of bodies costs one parallel pass instead of a loop on one thread.
		/// Change <paramref name="body"/> (Velocity, AddForce); fields read as usual (several threads writing one field
		/// race: use <see cref="Atomic"/>). With <see cref="PhysicsBodyBounds"/> only bodies in that box are visited.
		/// </summary>
		protected virtual void OnPhysicsBody( StepBody body ) { }
		/// <summary>
		/// The world box (s&amp;box units) OnPhysicsBody sees this substep; return false to skip every body (an asleep room
		/// costs one early-out per workgroup). Read-only on fields. Without it every dynamic body is visited.
		/// </summary>
		protected virtual bool PhysicsBodyBounds( out Vector3 mins, out Vector3 maxs ) { mins = default; maxs = default; return true; }
		/// <summary>
		/// Whether this instance draws this frame: when no enabled instance of the type says true, the type's screen and
		/// traced passes are skipped on the GPU (an asleep show costs nothing). Read-only on fields; not used in edit mode.
		/// </summary>
		protected virtual bool ShouldDraw() => true;
		/// <summary>
		/// The world box (s&amp;box units) this instance's traced draws (OnRenderPixel, [Draw] ray methods) can touch, seen
		/// from this render's camera: camera rays whose pixels its screen footprint misses skip the type (it costs those
		/// pixels nothing). Return false when the instance draws nothing this render. A box around the camera covers the
		/// whole view. Every camera ray the draws return true for must pass through the box. Read-only on fields.
		/// </summary>
		protected virtual bool TraceBounds( out Vector3 mins, out Vector3 maxs ) { mins = default; maxs = default; return true; }
		/// <summary>
		/// <see cref="TraceBounds(out Vector3, out Vector3)"/> as up to 64 boxes per instance (part 0..63, one GPU thread
		/// each): return false for a part that draws nothing. For a type whose draws are scattered over the sky (planets,
		/// a swarm): each box culls on its own, so the gaps between them cost nothing either.
		/// </summary>
		protected virtual bool TraceBounds( int part, out Vector3 mins, out Vector3 maxs ) { mins = default; maxs = default; return false; }
		/// <summary>
		/// This GameObject's body started touching another body in the last physics step (once per pair until they
		/// separate; resting contacts don't repeat it). Runs before the next tick's OnFixedUpdate, like a [Message]: it may
		/// change fields and send messages. <c>collision.Contact.NormalSpeed</c> is the impact speed.
		/// </summary>
		protected virtual void OnCollisionStart( Collision collision ) { }
		/// <summary>The bodies stopped touching (or the other one was destroyed). Contact is zero.</summary>
		protected virtual void OnCollisionStop( Collision collision ) { }
		/// <summary>
		/// A player took slot <paramref name="slot"/> (also mid-match), at the tick the host stamped: called at the start of
		/// that tick's OnFixedUpdate on every machine, re-simulations included (docs/multiplayer.md).
		/// </summary>
		protected virtual void OnPlayerJoined( int slot ) { }
		/// <summary>The player of <paramref name="slot"/> left (or timed out), at the tick the host stamped.</summary>
		protected virtual void OnPlayerLeft( int slot ) { }
		/// <summary>
		/// Ray traced drawing, per pixel of each view: return true to make color the pixel's colour; lower hitT to put
		/// this surface (depth, pick id) there. Read-only on fields.
		/// </summary>
		protected virtual bool OnRenderPixel( in Ray ray, ref float hitT, ref Vector3 color ) => false;
		/// <summary>The editor's Surface Up camera: "up" near this component, with a weight 0..1.</summary>
		protected virtual Vector3 OnUpAt( Vector3 position, out float weight ) { weight = 0; return default; }
		/// <summary>
		/// This instance's stereo sample (left, right) at audio time t (seconds since play), run on the GPU for every
		/// sample of every audio block. Fields read here ramp from the previous block's values to the current ones;
		/// it only reads fields. Helpers: <see cref="Audio"/>.
		/// </summary>
		protected virtual Vector2 OnAudio( float t ) => default;
		/// <summary>
		/// Per particle of this GameObject's ParticleEmitters, every simulation step, on the GPU (one thread per particle;
		/// <c>this</c> is this instance): steer it (<see cref="Particles.Flock"/> sees its neighbours), recolour it, kill it
		/// (Lifetime = 0). Runs before the particle is integrated (gravity, drag, collisions); also in the editor. Reads
		/// fields, doesn't change them; it may emit particles. <c>Particles.Delta</c> is the step.
		/// </summary>
		protected virtual void OnParticle( ref Particle particle ) { }
	}
}
