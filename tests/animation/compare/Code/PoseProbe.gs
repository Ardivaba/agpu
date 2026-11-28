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
	[State] public Vector3 Trail;      // every frame's Head + Foot + Tail summed: GPU and CPU must agree on the whole run, not one frame
	[State] public Vector3 LastHead;   // the head relative to the root joint, last frame
	[State] public float MaxStep;      // the largest frame-to-frame move of that (a pop shows here)
	[State] public int Frames;
	[State] public Vector3 Hip;        // the bone two above the foot
	[State] public float Reach;        // thigh + calf of the rest pose

	[State] public int MatchWalk;         // motion matching (Mode 0): the walk pose at its time must find the walk at that time
	[State] public float MatchTime;
	[State] public float MatchWant;
	[State] public float MatchCost;
	[State] public float OutsideLength;   // Clips.Length / Duration from OnUpdate (no Skeleton there)
	[State] public float OutsideDuration;
	[State] public float OutsideMissing;

	protected override void OnUpdate()
	{
		OutsideLength = Clips.Length( GameObject, "Walk" );
		OutsideDuration = Clips.Duration( GameObject, "Walk" );
		OutsideMissing = Clips.Length( GameObject, "NoSuchClip" );
	}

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
		if ( Mode == 0 )
		{
			float t = T * 0.7f;
			var m = MotionMatch.Query( pose, foot, sk.Bone( "b_RightFoot01_021" ), walk.RootDelta( t, t + 0.3333333f ).Position,
				walk.RootDelta( t, t + 0.6666667f ).Position, walk.RootDelta( t, t + 1f ).Position );
			m = m.Search( survey ).Search( run ).Search( walk );
			MatchWalk = m.Clip.Index == walk.Index ? 1 : 0;
			MatchTime = m.Time;
			MatchWant = t - walk.Length * (int)(t / walk.Length);
			MatchCost = m.Cost;
		}
		if ( Mode == 1 ) pose = Pose.Blend( pose, run.Sample( T * 1.3f ), 0.35f );
		if ( Mode == 2 ) pose = pose.Layer( survey.Sample( T ), sk.Mask( "b_Neck_04" ), 0.8f );
		if ( Mode == 3 )
		{
			var add = survey.Sample( T ).MakeAdditive( survey.Sample( 0f, false ) );
			pose = pose.Add( add, sk.Mask( "b_Spine01_02" ), 0.6f );
		}
		if ( Mode == 4 ) pose = pose.Mirror();
		if ( Mode == 5 || Mode == 13 )
		{
			// a state machine is a field and code: switch source every 0.6 s, eased by inertial blending
			int state = (int)(T / 0.6f) % 2;
			if ( state == 1 ) pose = run.Sample( T * 1.1f );
			if ( Mode == 5 ) pose = pose.Inertial( state, 0.12f );   // 13: the same switch without it (the pop)
		}
		if ( Mode == 6 ) pose = IK.TwoBone( pose, foot, target, 1f );
		if ( Mode == 7 ) pose = IK.LookAt( pose, head, target, 60f, 1f, 3 );
		if ( Mode == 8 ) pose = IK.Chain( pose, tail, 2, target, 8, 1f );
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
		if ( Mode == 14 ) pose = IK.TwoBone( pose, foot, target, 1f );   // the target is out of reach
		if ( Mode == 15 ) pose = pose.Ragdoll( sk.Mask( "b_Spine01_02" ), 1f, 0.5f );   // no ragdoll: unchanged
		var rest = sk.Rest();
		var knee = foot.Parent;
		var hip = knee.Parent;
		Reach = (rest.Bone( knee ).Position - rest.Bone( hip ).Position).Length + (rest.Bone( foot ).Position - rest.Bone( knee ).Position).Length;
		Hip = pose.Bone( hip ).Position;
		Vector3 sum = default;
		for ( uint j = 0; j < sk.JointCount; j++ ) sum += pose.Bone( sk.BoneAt( j ) ).Position;
		Sum = sum;
		Head = pose.Bone( head ).Position;
		Foot = pose.Bone( foot ).Position;
		Tail = pose.Bone( tail ).Position;
		Length = walk.Length;
		Joints = (int)sk.JointCount;
		Trail += Head + Foot + Tail;
		Vector3 local = Head - pose.Bone( sk.BoneAt( 0 ) ).Position;
		if ( Frames > 0 ) MaxStep = Math.Max( MaxStep, (local - LastHead).Length );
		LastHead = local;
		Frames++;
		return pose;
	}
}
