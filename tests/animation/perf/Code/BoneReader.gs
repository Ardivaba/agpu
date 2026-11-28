/// <summary>
/// The "bones for everyone" cost of tests/animation/run.mjs perf: every frame, for its own soldier, four bones'
/// world transforms and velocities (8 reads), as another component would read them to emit particles. Runs as the
/// same back end as Crowd (the runner swaps the base class).
/// </summary>
[Title( "Bone Reader" ), Category( "Animation tests" )]
public sealed class BoneReader : GpuComponent
{
	[State] public Vector3 Sum;
	[State] public Vector3 Speed;

	protected override void OnUpdate()
	{
		Sum = Bones.World( GameObject, "hand_l" ).Position + Bones.World( GameObject, "hand_r" ).Position
			+ Bones.World( GameObject, "foot_l" ).Position + Bones.World( GameObject, "head" ).Position;
		Speed = Bones.Velocity( GameObject, "hand_l" ) + Bones.Velocity( GameObject, "hand_r" )
			+ Bones.Velocity( GameObject, "foot_l" ) + Bones.Velocity( GameObject, "head" );
	}
}
