/// <summary>
/// Root motion on and off: samples the generated "Travel" clip (tests/animation/run.mjs writes it: the root joint
/// moves 50 m forward and 10 m up over a second). Mode 0 is this type as it is ([Animation( RootMotion = true )]);
/// the runner also makes an in-place copy (InPlaceProbe, the attribute removed).
/// </summary>
[Title( "Root Probe" ), Category( "Animation tests" ), Animation( RootMotion = true )]
public sealed class RootProbe : GpuComponent
{
	[State] public float T;
	[State] public Vector3 Root;       // joint 0 in the world, this frame
	[State] public Vector3 RootRest;   // joint 0 of the rest pose
	[State] public Vector3 Delta;      // Travel.RootDelta( 0, T )

	protected override Pose Animate( Skeleton sk, float dt )
	{
		T += dt;
		var travel = sk.Clip( "Travel" );
		Pose pose = travel.Sample( T * 0.5f, false );
		var spare = pose.Copy();   // a second scratch pose: InPlaceProbe has only two, so the Rest below overflows them
		Root = pose.Bone( sk.BoneAt( 0 ) ).Position;
		RootRest = sk.Rest().Bone( sk.BoneAt( 0 ) ).Position;
		Delta = travel.RootDelta( 0f, T * 0.5f, false ).Position;
		return pose;
	}
}
