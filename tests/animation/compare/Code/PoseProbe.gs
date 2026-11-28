/// <summary>
/// One animation operation per Mode, measured: the sum of every bone's world position and three single bones go into
/// [State] fields, which tests/animation/run.mjs compares between this component run on the GPU and on the CPU (the
/// runner swaps the base class).
/// </summary>
[Title( "Pose Probe" ), Category( "Animation tests" )]
public sealed class PoseProbe : GpuComponent
{
	[Property] public int Mode { get; set; }
	[Property] public GameObject Target { get; set; }
	[State] public float T;
	[State] public Vector3 Sum;
	[State] public Vector3 Head;
	[State] public Vector3 Foot;
	[State] public Vector3 Tail;
	[State] public Vector3 Root;
	[State] public float Length;
	[State] public int Joints;

	protected override Pose Animate( Skeleton sk, float dt )
	{
		T += dt;
		var walk = sk.Clip( "Walk" );
		var run = sk.Clip( "Run" );
		var survey = sk.Clip( "Survey" );
		var head = sk.Bone( "b_Head_05" );
		var foot = sk.Bone( "b_LeftFoot01_017" );
		var tail = sk.Bone( "b_Tail03_014" );
		Vector3 target = Target.WorldPosition;
		Pose pose = walk.Sample( T * 0.7f );
		if ( Mode == 1 ) pose = Pose.Blend( pose, run.Sample( T * 1.3f ), 0.35f );
		if ( Mode == 2 ) pose = pose.Layer( survey.Sample( T ), sk.Mask( "b_Neck_04" ), 0.8f );
		if ( Mode == 3 )
		{
			var add = survey.Sample( T ).MakeAdditive( survey.Sample( 0f, false ) );
			pose = pose.Add( add, sk.Mask( "b_Spine01_02" ), 0.6f );
		}
		if ( Mode == 4 ) pose = pose.Mirror();
		if ( Mode == 5 )
		{
			// a state machine is a field and code: switch source every 0.6 s, eased by inertial blending
			int state = (int)(T / 0.6f) % 2;
			if ( state == 1 ) pose = run.Sample( T * 1.1f );
			pose = pose.Inertial( state, 0.12f );
		}
		if ( Mode == 6 ) pose = IK.TwoBone( pose, foot, target, 1f );
		if ( Mode == 7 ) pose = IK.LookAt( pose, head, target, 60f, 1f, 3 );
		if ( Mode == 8 ) pose = IK.Chain( pose, tail, 3, target, 8, 1f );
		if ( Mode == 9 )
		{
			pose = pose.Spring( sk.Bone( "b_Tail01_012" ), 120f, 8f, 0f, 1f );
			pose = pose.Spring( sk.Bone( "b_Tail02_013" ), 120f, 8f, 0f, 1f );
		}
		if ( Mode == 10 )
		{
			pose = pose.LockRoot();
			Root = walk.RootDelta( 0f, T ).Position;
		}
		if ( Mode == 11 ) pose = IK.TwoBone( pose, foot, target, target + Vector3.Up * 40f + WorldRotation.Forward * 30f, 1f );
		if ( Mode == 12 ) pose = IK.FootPlant( pose, foot, target, Vector3.Up, 1f );
		Vector3 sum = default;
		for ( uint j = 0; j < sk.JointCount; j++ ) sum += pose.Bone( sk.BoneAt( j ) ).Position;
		Sum = sum;
		Head = pose.Bone( head ).Position;
		Foot = pose.Bone( foot ).Position;
		Tail = pose.Bone( tail ).Position;
		Length = walk.Length;
		Joints = (int)sk.JointCount;
		return pose;
	}
}
