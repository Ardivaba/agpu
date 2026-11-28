/// <summary>
/// Animation on clones (tests/animation/run.mjs clones): the fox is cloned 99 times by Spawner; every clone runs its
/// own Animate with its own phase (from CloneIndex) and its own kept state, and reads its own tail bone back through
/// Bones.World in OnUpdate (the same frame's, no readback).
/// </summary>
[Title( "Walker" ), Category( "Animation tests" )]
public sealed class Walker : GpuComponent
{
	[State] public int CloneIndex = -1;
	[State] public float T;
	[State] public Vector3 TailTip;     // from the pose, in Animate
	[State] public Vector3 BoneTip;     // Bones.World of the same bone, in OnUpdate
	[State] public Vector3 Home;
	[State] public int Frames;

	protected override void OnStart()
	{
		if ( CloneIndex >= 0 ) WorldPosition = new Vector3( -60 * (1 + CloneIndex / 10), 60 * (CloneIndex % 10 - 4.5f), 0 );
		Home = WorldPosition;
	}

	protected override Pose Animate( Skeleton sk, float dt )
	{
		T += dt;
		Frames++;
		var pose = sk.Clip( "Walk" ).Sample( T + 0.05f * (CloneIndex + 1) );
		pose = pose.Spring( sk.Bone( "b_Tail02_013" ), 120f, 8f );
		TailTip = pose.Bone( sk.Bone( "b_Tail03_014" ) ).Position;
		return pose;
	}

	protected override void OnUpdate()
	{
		BoneTip = Bones.World( GameObject, "b_Tail03_014" ).Position;
	}
}
