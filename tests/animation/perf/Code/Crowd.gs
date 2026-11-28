/// <summary>
/// The performance case of tests/animation/run.mjs: a walk / run blend, an upper-body layer, two-bone IK on both
/// legs and a look-at, for every character. The runner also runs it as a CpuComponent.
/// </summary>
[Title( "Crowd" ), Category( "Animation tests" ), Animation( Joints = 96, Poses = 4 )]
public sealed class Crowd : GpuComponent
{
	[Property] public float Speed { get; set; } = 3f;
	[Property] public GameObject LookTarget { get; set; }
	[State] public float Phase;
	[State] public Vector3 Head;

	protected override Pose Animate( Skeleton sk, float dt )
	{
		Phase += dt * (0.8f + 0.1f * Speed);
		var pose = Pose.Blend( sk.Clip( "BL_Walk_F" ).Sample( Phase ), sk.Clip( "BL_Run_F" ).Sample( Phase ), Math.Clamp( (Speed - 2f) / 3f, 0f, 1f ) ).LockRoot();
		pose = pose.Layer( sk.Clip( "EMOT_Greet_Wave" ).Sample( Phase ), sk.Mask( "spine_02" ), 0.7f );
		var footL = sk.Bone( "foot_l" );
		var footR = sk.Bone( "foot_r" );
		pose = IK.TwoBone( pose, footL, pose.Bone( footL ).Position + Vector3.Up * 2f, 1f );
		pose = IK.TwoBone( pose, footR, pose.Bone( footR ).Position + Vector3.Up * 1f, 1f );
		var head = sk.Bone( "head" );
		pose = IK.LookAt( pose, head, LookTarget.WorldPosition, 60f, 1f, 2 );
		Head = pose.Bone( head ).Position;
		return pose;
	}
}
