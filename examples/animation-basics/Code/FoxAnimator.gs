/// <summary>
/// Animation as code (docs/animation.md). There is no animation graph: Animate builds the pose with ordinary calls
/// and returns it. Change the base class to CpuComponent and the same Animate runs on the CPU (the physics ray in
/// OnFixedUpdate is GPU-only: drop it there, or keep the gameplay on the GPU side of a MixedComponent).
/// </summary>
[Title( "Fox Animator" ), Category( "Animation" ), Icon( "pets" )]
public sealed class FoxAnimator : GpuComponent
{
	[Property, Range( 0, 6 )] public float Speed { get; set; } = 2f;          // 0 walk ... 6 run
	[Property, Range( 0, 1 )] public float Curiosity { get; set; } = 0.6f;    // how much of the Survey clip the neck shows while moving
	[Property] public GameObject LookTarget { get; set; }
	[Property] public float StandSeconds { get; set; } = 2f;
	[Property] public float MoveSeconds { get; set; } = 3f;

	[State] public float Clock;
	[State] public float Phase;
	[State] public int Gait;              // 0 standing, 1 moving: the whole "state machine"
	[State] public Vector3 PawGround;     // where the ray under the front paw hit
	[State] public Vector3 PawNormal;
	[State] public float PawWeight;
	[State] public Vector3 Head;          // (what the test reads back)
	[State] public Vector3 Paw;
	[State] public Vector3 TailTip;

	// A ray down from above the front left paw, sent every tick; the GPU physics world answers before the next tick.
	protected override void OnFixedUpdate()
	{
		uint query = ComponentIndex;
		var hit = Physics.Result( query );
		PawWeight = Anim.Fade( PawWeight, hit.Hit, 0.2f, Time.Delta );
		if ( hit.Hit ) { PawGround = hit.HitPosition; PawNormal = hit.Normal; }
		var paw = Bones.World( GameObject, "b_LeftHand_011" ).Position;
		Physics.RaycastAt( query, new Vector3( paw.x, paw.y, WorldPosition.z + 24f ), Vector3.Down, 30f, Rigidbody );
	}

	protected override Pose Animate( Skeleton sk, float dt )
	{
		Clock += dt;
		// states are fields and code: stand and look around, then move, and again
		Gait = Clock % (StandSeconds + MoveSeconds) < StandSeconds ? 0 : 1;

		Pose pose;
		if ( Gait == 0 ) pose = sk.Clip( "Survey" ).Sample( Clock );
		else
		{
			Phase += dt * (0.9f + 0.1f * Speed);
			// a pose is a value: sample two clips, blend them by speed
			pose = Pose.Blend( sk.Clip( "Walk" ).Sample( Phase ), sk.Clip( "Run" ).Sample( Phase ), Math.Clamp( (Speed - 1f) / 4f, 0f, 1f ) );
			// a layer through a bone mask: the neck and head keep looking around while the legs move
			pose = pose.Layer( sk.Clip( "Survey" ).Sample( Clock ), sk.Mask( "b_Neck_04" ), Curiosity );
		}
		// no transition graph: when Gait changes, the jump decays over a 0.15 s half life
		pose = pose.Inertial( Gait, 0.15f );

		// the head (and the neck with it) turns to the target, at most 50 degrees from where the clips had it
		var head = sk.Bone( "b_Head_05" );
		pose = IK.LookAt( pose, head, LookTarget.WorldPosition, 50f, 1f, 2 );

		// the front paw stands on whatever the ray found under it (a step in the example scene)
		var paw = sk.Bone( "b_LeftHand_011" );
		pose = IK.FootPlant( pose, paw, PawGround, PawNormal, PawWeight );

		// the tail is three spring bones, parent first: it sways when the fox starts and stops
		pose = pose.Spring( sk.Bone( "b_Tail01_012" ), 90f, 7f );
		pose = pose.Spring( sk.Bone( "b_Tail02_013" ), 90f, 7f );
		pose = pose.Spring( sk.Bone( "b_Tail03_014" ), 90f, 7f );

		Head = pose.Bone( head ).Position;
		Paw = pose.Bone( paw ).Position;
		TailTip = pose.Bone( sk.Bone( "b_Tail03_014" ) ).Position;
		return pose;
	}
}
