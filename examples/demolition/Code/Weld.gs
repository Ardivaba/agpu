/// <summary>
/// What ties two members together: a breakable ball joint of the physics engine at this GameObject's position. The
/// solver breaks it when the two anchor points part faster than BreakSpeed (or get half a metre apart); a member
/// whose BlastSensor says Broken has its welds cut. Several welds side by side make a stiff connection that fails
/// one corner at a time.
/// </summary>
[Title( "Weld" ), Category( "Demolition" ), Icon( "link" ), Order( 20 )]
public sealed class Weld : GpuComponent
{
	[Property] public GameObject A { get; set; }
	[Property] public GameObject B { get; set; }
	/// <summary>The joint's slot in the physics engine (each weld has its own).</summary>
	[Property] public int Slot { get; set; }
	/// <summary>Metres per second.</summary>
	[Property] public float BreakSpeed { get; set; } = 3;

	[State] public int Age;
	[State] public int Made;
	[State] public int State;             // 0 holding, 1 snapped by the solver, 2 cut by a blast

	[Glsl( "sgCreateJointEx(uint({0}), sgEntityBody({1}), sgEntityBody({2}), sgSboxToWorld({3}), vec4(0.0, 0.0, 0.0, 1.0), 0.0, false, 0.0, 0.0, {4}, 0u)" )]
	static void CreateJoint( int slot, GameObject a, GameObject b, Vector3 at, float breakSpeed ) { }
	[Glsl( "sgDestroyJoint(uint({0}))" )] static void DestroyJoint( int slot ) { }
	[Glsl( "sgJointActive(uint({0}))" )] static bool JointActive( int slot ) => false;
	[Glsl( "(sgEntityBody({0}) != SG_NONE)" )] static bool HasBody( GameObject o ) => false;

	protected override void OnFixedUpdate()
	{
		Age++;
		if ( Made == 0 )
		{
			if ( !HasBody( A ) || !HasBody( B ) ) return;
			CreateJoint( Slot, A, B, WorldPosition, BreakSpeed );
			Made = Age;
			return;
		}
		if ( State != 0 || Age < Made + 3 ) return;
		if ( !JointActive( Slot ) ) { State = 1; return; }
		if ( A.Get<BlastSensor>().Broken != 0 || B.Get<BlastSensor>().Broken != 0 )
		{
			DestroyJoint( Slot );
			State = 2;
		}
	}
}
