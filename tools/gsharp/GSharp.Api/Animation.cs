using Sandbox.Gpu;

namespace Sandbox
{
	// Animation as code (docs/animation.md): a component overrides Animate, builds a pose with ordinary calls and
	// returns it. The same source runs as a GpuComponent (one compute thread per instance), a CpuComponent or a
	// MixedComponent (Animate on the GPU). Everything here maps onto shaders/components/sgpu_anim.glsl.

	/// <summary>
	/// A pose: every joint's transform relative to its parent. A handle to one of the instance's scratch poses, valid
	/// during the Animate call that made it (don't keep one in a field). Calls that make a pose from nothing or from a
	/// clip (<see cref="Clip.Sample"/>, <see cref="Skeleton.Rest"/>, <see cref="Skeleton.Current"/>, <see cref="Copy"/>)
	/// take a new scratch pose; every other operation writes its result INTO THE POSE IT IS CALLED ON (the first
	/// argument of <see cref="Blend"/>) and returns it, so <c>a = Pose.Blend( a, b, w )</c> changes a and leaves b.
	/// Take a <see cref="Copy"/> first when the original is needed afterwards. A component type has
	/// <see cref="AnimationAttribute.Poses"/> scratch poses (8 unless set).
	/// </summary>
	[GlslType( "SgPoseRef" )]
	public struct Pose
	{
		/// <summary>False for the pose of an instance without a skinned mesh (Animate is not called for those).</summary>
		[Glsl( "saValid({this})" )] public bool IsValid => false;
		/// <summary>a blended towards b by weight (0: a, 1: b). The result is in a.</summary>
		[Glsl( "saBlend({0}, {1}, {2})" )] public static Pose Blend( Pose a, Pose b, float weight ) => default;
		/// <summary>This pose with <paramref name="over"/> laid on it where the mask says, by weight: an upper-body wave over a walk.</summary>
		[Glsl( "saLayer({this}, {0}, {1}, {2})" )] public Pose Layer( Pose over, BoneMask mask, float weight = 1f ) => default;
		/// <summary>This pose with an additive pose (<see cref="MakeAdditive"/>) applied by weight (may exceed 1).</summary>
		[Glsl( "saAdd({this}, {0}, saMaskAll(), {1})" )] public Pose Add( Pose additive, float weight = 1f ) => default;
		/// <summary>The same, only where the mask says.</summary>
		[Glsl( "saAdd({this}, {0}, {1}, {2})" )] public Pose Add( Pose additive, BoneMask mask, float weight ) => default;
		/// <summary>Turns this pose into its difference from a reference pose (a clip's first frame, the rest pose): what <see cref="Add(Pose, float)"/> applies.</summary>
		[Glsl( "saMakeAdditive({this}, {0})" )] public Pose MakeAdditive( Pose reference ) => default;
		/// <summary>A new scratch pose equal to this one.</summary>
		[Glsl( "saCopy({this})" )] public Pose Copy() => default;
		/// <summary>
		/// Mirrors the pose left to right: each joint takes the mirrored motion of the joint on its other side (found by
		/// name: hand_l / hand_r, LeftArm / RightArm...). Needs two free scratch poses while it runs.
		/// </summary>
		[Glsl( "saMirror({this})" )] public Pose Mirror() => default;
		/// <summary>Puts the root joint (the skeleton's first joint) back at rest: a clip with root motion played in place.</summary>
		[Glsl( "saLockRoot({this})" )] public Pose LockRoot() => default;
		/// <summary>
		/// Inertial blending: call it every frame with a key that says where the pose comes from (a state, a clip). While
		/// the key is the same the pose passes through; when it changes, the jump from what was shown last frame (and how
		/// that was moving) decays away with <paramref name="halfLife"/> seconds, so a switch never pops and only the new
		/// source is sampled. The engine keeps the offsets, the last pose and its velocity per instance.
		/// </summary>
		[Glsl( "saInertial({this}, int({0}), {1})" )] public Pose Inertial( int key, float halfLife = 0.1f ) => default;
		/// <summary>
		/// A spring (jiggle) bone: the bone's far end follows where the animation puts it like a mass on a spring in the
		/// world, so it lags and sways as the character moves. stiffness 60..400 (1/s²), damping 4..20 (1/s), gravity in
		/// inches/s² (0: none). For a chain call it for each bone, parent first. State is kept per instance and bone.
		/// </summary>
		[Glsl( "saSpring({this}, {0}, {1}, {2}, {3}, {4})" )] public Pose Spring( Bone bone, float stiffness = 150f, float damping = 10f, float gravity = 0f, float weight = 1f ) => default;
		/// <summary>
		/// Physics as a pose source: blends, where the mask says and by weight, towards the pose the GameObject's ragdoll
		/// parts are in. With a ragdoll running and a mask of one arm, only that arm is simulated (the rest of the body's
		/// parts follow the animation); fade the weight to 0 to blend it home. drive 0 = limp; up to 1 = the masked joints
		/// are pulled towards the animated pose (an active ragdoll). A ragdoll that Animate does not blend takes the whole
		/// body. GPU only: unchanged without a ragdoll, and in a CpuComponent.
		/// </summary>
		[Glsl( "saRagdoll({this}, {0}, {1}, {2})" )] public Pose Ragdoll( BoneMask mask, float weight = 1f, float drive = 0f ) => default;
		/// <summary>Where a bone of this pose is in the world: ray origins and targets inside Animate.</summary>
		[Glsl( "saPoseBone({this}, {0})" )] public BoneTransform Bone( Bone bone ) => default;
		/// <summary>Moves a bone by a world-space offset (dropping the hips so both feet reach the ground).</summary>
		[Glsl( "saOffsetBone({this}, {0}, {1})" )] public Pose Offset( Bone bone, Vector3 worldOffset ) => default;
		/// <summary>Turns a bone by a world-space rotation, by weight.</summary>
		[Glsl( "saRotateBone({this}, {0}, {1}, {2})" )] public Pose Rotate( Bone bone, Rotation worldRotation, float weight = 1f ) => default;
	}

	/// <summary>The skeleton of the mesh being animated (the argument of Animate): its bones, clips and masks by name.</summary>
	[GlslType( "uint" )]
	public struct Skeleton
	{
		/// <summary>A bone by name (resolved against the instance's skeleton; an unknown name gives an invalid bone, which every call ignores).</summary>
		[Glsl( "saBone({0:hash})" )] public Bone Bone( string name ) => default;
		/// <summary>
		/// A clip by name: one of the mesh's own animations or of its "clips" files, or of another mesh with the same
		/// skeleton (same joint names and parents). An unknown name gives an invalid clip, which samples as the rest pose.
		/// </summary>
		[Glsl( "saClip({0})" )] public Clip Clip( ClipName name ) => default;
		/// <summary>Weight 1 on the named bone and everything below it, 0 elsewhere.</summary>
		[Glsl( "saMask(saBone({0:hash}))" )] public BoneMask Mask( string bone ) => default;
		/// <summary>Weight 1 on every bone.</summary>
		[Glsl( "saMaskAll()" )] public BoneMask All => default;
		/// <summary>A new pose: the rest (bind) pose.</summary>
		[Glsl( "saRest()" )] public Pose Rest() => default;
		/// <summary>A new pose: what the mesh was skinned with last frame.</summary>
		[Glsl( "saCurrent()" )] public Pose Current() => default;
		[Glsl( "saJointCount()" )] public uint JointCount => 0;
		/// <summary>The clip with an id (<see cref="Clip.Index"/>): a match kept in a [State] int across frames.</summary>
		[Glsl( "uint({0})" )] public Clip ClipAt( int index ) => default;
		/// <summary>The bone with a joint index (0 .. JointCount - 1; parents come before their children).</summary>
		[Glsl( "uint({0})" )] public Bone BoneAt( uint index ) => default;
	}

	/// <summary>A bone (joint) of the skeleton being animated.</summary>
	[GlslType( "uint" )]
	public struct Bone
	{
		[Glsl( "saBoneValid({this})" )] public bool IsValid => false;
		/// <summary>The joint index (the skeleton's order, parents first).</summary>
		[Glsl( "{this}" )] public uint Index => 0;
		[Glsl( "saBoneParent({this})" )] public Bone Parent => default;
		/// <summary>The first child (invalid for a leaf).</summary>
		[Glsl( "saBoneChild({this})" )] public Bone Child => default;
		/// <summary>The bone on the other side by name (hand_l / hand_r); itself for a centre bone.</summary>
		[Glsl( "saBoneMirror({this})" )] public Bone Mirror => default;
		/// <summary>Weight 1 on this bone and everything below it.</summary>
		[Glsl( "saMask({this})" )] public BoneMask Mask => default;
	}

	/// <summary>An animation clip of the skeleton being animated.</summary>
	[GlslType( "uint" )]
	public struct Clip
	{
		[Glsl( "saClipValid({this})" )] public bool IsValid => false;
		/// <summary>The clip's id this frame (a key for <see cref="Pose.Inertial"/>; ids can change when the scene's clips change).</summary>
		[Glsl( "int({this})" )] public int Index => 0;
		/// <summary>A new pose: the clip at a time in seconds, looping (the default) or held at its ends.</summary>
		[Glsl( "saSample({this}, {0}, {1})" )] public Pose Sample( float time, bool loop = true ) => default;
		/// <summary>Seconds from the first frame to the last.</summary>
		[Glsl( "saClipDuration({this})" )] public float Duration => 0;
		/// <summary>Seconds one pass takes when looping: the duration, or one frame more for a clip whose last frame is not its first again.</summary>
		[Glsl( "saClipLength({this})" )] public float Length => 0;
		/// <summary>
		/// How the root joint moves from time t0 to t1 (t1 ≥ t0; a looping clip adds a whole cycle per wrap), in the
		/// GameObject's own frame: <c>WorldPosition += WorldRotation * d.Position * WorldScale; WorldRotation *= d.Rotation</c>.
		/// Use it with <see cref="Pose.LockRoot"/> so the mesh does not move twice.
		/// </summary>
		[Glsl( "saRootDelta({this}, {0}, {1}, {2})" )] public RootMotion RootDelta( float t0, float t1, bool loop = true ) => default;
	}

	/// <summary>A weight per bone: a bone's subtree (inside) and the rest (outside).</summary>
	[GlslType( "SgBoneMask" )]
	public struct BoneMask
	{
		/// <summary>The same bones, weights swapped: everything but the subtree.</summary>
		[Glsl( "saMaskInvert({this})" )] public BoneMask Inverted => default;
		[Glsl( "saMaskScale({this}, {0})" )] public BoneMask Scaled( float weight ) => default;
	}

	/// <summary>Movement of a clip's root joint over a time span (inches; the GameObject's own frame).</summary>
	[GlslType( "SgRootMotion" )]
	public struct RootMotion
	{
		[Glsl( "{this}.position" )] public Vector3 Position;
		[Glsl( "{this}.rotation" )] public Rotation Rotation;
	}

	/// <summary>
	/// Motion matching, brute force: a query says what the character should do (where its feet are now, where gameplay
	/// wants its root in 1/3, 2/3 and 1 s, in the GameObject's own frame like <see cref="Clip.RootDelta"/>); every
	/// <see cref="Search"/> compares it with the frames of one clip and keeps the best match so far. Search a clip table
	/// in a loop, then sample the match, usually under <see cref="Pose.Inertial"/> keyed by the clip:
	/// <code>
	/// var m = MotionMatch.Query( sk.Current(), footL, footR, Velocity * 0.33f, Velocity * 0.66f, Velocity );
	/// for ( int i = 0; i &lt; 6; i++ ) m = m.Search( sk.Clip( Locomotion[i] ), 2 );
	/// pose = m.Clip.Sample( m.Time ).Inertial( m.Clip.Index, 0.15f );
	/// </code>
	/// Features (inches): each foot relative to the root joint, and the root's travel at the three times; all weigh the same.
	/// </summary>
	[GlslType( "SgMotionMatch" )]
	public struct MotionMatch
	{
		/// <summary>A query from a pose's feet and the wanted root travel (inches, the GameObject's frame).</summary>
		[Glsl( "saMotionQuery({0}, {1}, {2}, {3}, {4}, {5})" )] public static MotionMatch Query( Pose pose, Bone leftFoot, Bone rightFoot, Vector3 inThird, Vector3 inTwoThirds, Vector3 inOne ) => default;
		/// <summary>This match, or a better one among every <paramref name="step"/>-th frame of the clip.</summary>
		[Glsl( "saMotionSearch({this}, {0}, {1})" )] public MotionMatch Search( Clip clip, int step = 1 ) => default;
		/// <summary>The best clip so far (invalid before a search found one).</summary>
		[Glsl( "{this}.clip" )] public Clip Clip => default;
		/// <summary>Where in that clip, seconds.</summary>
		[Glsl( "{this}.time" )] public float Time => 0;
		/// <summary>Its cost: the summed squared feature differences, square inches (0 = the query itself).</summary>
		[Glsl( "{this}.cost" )] public float Cost => 0;
	}

	/// <summary>A bone in the world.</summary>
	[GlslType( "SgBoneXf" )]
	public struct BoneTransform
	{
		[Glsl( "{this}.position" )] public Vector3 Position;
		[Glsl( "{this}.rotation" )] public Rotation Rotation;
	}

	/// <summary>Inverse kinematics on a pose, inside Animate. Targets are world positions. Each call changes the pose it is given and returns it.</summary>
	public static class IK
	{
		/// <summary>
		/// Two-bone IK: turns the two bones above <paramref name="tip"/> (thigh and calf for a foot, upper arm and forearm
		/// for a hand) so the tip reaches the target, by weight. The tip keeps its orientation.
		/// </summary>
		[Glsl( "saTwoBone({0}, {1}, {2}, vec3(0.0), false, {3})" )] public static Pose TwoBone( Pose pose, Bone tip, Vector3 target, float weight = 1f ) => default;
		/// <summary>The same with a pole: the middle joint (knee, elbow) bends towards that world point.</summary>
		[Glsl( "saTwoBone({0}, {1}, {2}, {3}, true, {4})" )] public static Pose TwoBone( Pose pose, Bone tip, Vector3 target, Vector3 pole, float weight ) => default;
		/// <summary>
		/// Look-at / aim: turns the bone so the character's facing direction, carried by that bone, points at the target,
		/// never more than <paramref name="maxDegrees"/> from where the animation had it. <paramref name="chain"/> bones
		/// share the turn (3: head, neck and upper spine). The model is taken to face glTF's front (+Z of the file).
		/// </summary>
		[Glsl( "saLookAt({0}, {1}, {2}, {3}, {4}, {5}, saModelForward())" )] public static Pose LookAt( Pose pose, Bone bone, Vector3 target, float maxDegrees = 70f, float weight = 1f, int chain = 1 ) => default;
		/// <summary>The same for a model that faces another way: <paramref name="modelForward"/> is its front as a direction of the model file (s&amp;box axes).</summary>
		[Glsl( "saLookAt({0}, {1}, {2}, {3}, {4}, {5}, {6})" )] public static Pose LookAt( Pose pose, Bone bone, Vector3 target, float maxDegrees, float weight, int chain, Vector3 modelForward ) => default;
		/// <summary>
		/// Chain IK (cyclic coordinate descent, a fixed number of passes, at most 16): turns the <paramref name="length"/>
		/// bones above the tip so it reaches the target. Tails, tentacles, spines.
		/// </summary>
		[Glsl( "saChain({0}, {1}, {2}, {3}, {4}, {5})" )] public static Pose Chain( Pose pose, Bone tip, int length, Vector3 target, int iterations = 8, float weight = 1f ) => default;
		/// <summary>
		/// Foot planting: puts a foot on the ground a ray found under it (<paramref name="point"/>, <paramref name="normal"/>:
		/// the hit of a ray cast down from above the foot). The foot keeps the height the animation lifts it to, the leg
		/// is solved with two-bone IK (knee kept forward) and the foot tilts to the ground.
		/// </summary>
		[Glsl( "saFootPlant({0}, {1}, {2}, {3}, {4})" )] public static Pose FootPlant( Pose pose, Bone foot, Vector3 point, Vector3 normal, float weight = 1f ) => default;
	}

	/// <summary>
	/// Clips of any skinned GameObject by name, from any event (OnFixedUpdate, OnUpdate ...), not only inside Animate:
	/// how long an act lasts, when to start the next. Same lookup as <see cref="Skeleton.Clip"/>; 0 for an unknown clip.
	/// </summary>
	public static class Clips
	{
		/// <summary>Seconds one pass takes when looping (see <see cref="Clip.Length"/>).</summary>
		[Glsl( "saClipLengthOf({0}, {1}, false)" )] public static float Length( GameObject gameObject, ClipName clip ) => 0;
		/// <summary>Seconds from the first frame to the last (see <see cref="Clip.Duration"/>).</summary>
		[Glsl( "saClipLengthOf({0}, {1}, true)" )] public static float Duration( GameObject gameObject, ClipName clip ) => 0;
	}

	/// <summary>
	/// Bones for everyone: any component reads a bone of any skinned GameObject. On the GPU these are this frame's bones
	/// (every Animate runs before every OnUpdate; kernels, draw hooks and particle hooks run later still). In a
	/// CpuComponent they are the bones of GameObjects animated by CPU components; see docs/animation.md, "Reading bones".
	/// </summary>
	public static class Bones
	{
		/// <summary>Where the bone is in the world (the GameObject's own transform for an unknown bone).</summary>
		[Glsl( "saBoneWorld({0}, {1:hash})" )] public static BoneTransform World( GameObject gameObject, string bone ) => default;
		/// <summary>How fast the bone moves in the world (inches per second, the GameObject's motion included).</summary>
		[Glsl( "saBoneVelocity({0}, {1:hash})" )] public static Vector3 Velocity( GameObject gameObject, string bone ) => default;
		[Glsl( "saBoneExists({0}, {1:hash})" )] public static bool Exists( GameObject gameObject, string bone ) => false;
	}
}
