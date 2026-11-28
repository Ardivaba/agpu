/// <summary>
/// Motion matching at crowd scale (tests/animation/run.mjs perf): every frame, every soldier searches 16 locomotion
/// clips (every 2nd frame of each, brute force) for its feet and a wanted trajectory that speeds up and slows down,
/// jumps to the match when it is far from where it plays, and eases the jump with inertial blending.
/// </summary>
[Title( "Match Crowd" ), Category( "Animation tests" ), Animation( Joints = 96, Poses = 4 )]
public sealed class MatchCrowd : GpuComponent
{
	// the database: 16 locomotion clips (a function, not a static array: CPU components cannot have array tables yet)
	static ClipName Db( int i )
	{
		if ( i == 0 ) return "BL_Idle_Standing";
		if ( i == 1 ) return "BL_Walk_F";
		if ( i == 2 ) return "BL_Run_F";
		if ( i == 3 ) return "BL_Sprint_F";
		if ( i == 4 ) return "BL_Walk_FwdStrafeL";
		if ( i == 5 ) return "BL_Walk_FwdStrafeR";
		if ( i == 6 ) return "BL_Run_FwdStrafeL";
		if ( i == 7 ) return "BL_Run_FwdStrafeR";
		if ( i == 8 ) return "BL_Walk_BckStrafeB";
		if ( i == 9 ) return "BL_Run_BckStrafeB";
		if ( i == 10 ) return "BL_Idle_ToWalk_F";
		if ( i == 11 ) return "BL_Idle_ToRun_F";
		if ( i == 12 ) return "BL_Walk_ToIdleF_LFoot";
		if ( i == 13 ) return "BL_Walk_ToIdleF_RFoot";
		if ( i == 14 ) return "BL_Run_ToIdle_LFoot";
		if ( i == 15 ) return "BL_Shuffle_Standing_F";
		return "BL_Idle_Standing";
	}
	[Property] public float Speed { get; set; } = 3f;
	[State] public float Clock;
	[State] public int Playing = -1;
	[State] public float Time;
	[State] public float Cost;
	[State] public int Jumps;

	protected override Pose Animate( Skeleton sk, float dt )
	{
		Clock += dt;
		Time += dt;
		// the wanted speed: 0 .. 240 in/s and back, a different phase per soldier
		float v = 120f + 120f * MathF.Sin( Clock * 0.5f + Speed );
		var dir = new Vector3( v, 0, 0 );
		var footL = sk.Bone( "foot_l" );
		var footR = sk.Bone( "foot_r" );
		var m = MotionMatch.Query( sk.Current(), footL, footR, dir * 0.3333333f, dir * 0.6666667f, dir );
		for ( int i = 0; i < 16; i++ ) m = m.Search( sk.Clip( Db( i ) ), 2 );
		Cost = m.Cost;
		if ( m.Clip.IsValid && (m.Clip.Index != Playing || Math.Abs( m.Time - Time ) > 0.25f) )
		{
			Playing = m.Clip.Index;
			Time = m.Time;
			Jumps++;
		}
		var pose = sk.ClipAt( Playing ).Sample( Time );
		return pose.Inertial( Playing, 0.15f );
	}
}
