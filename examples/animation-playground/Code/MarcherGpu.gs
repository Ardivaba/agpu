/// <summary>
/// The drill squad: soldiers marching a circle, walk easing into a run and back, leaning into the turn, eyes to the
/// middle. The whole component is its own fields, its transform, the clock and a key, so the same source runs on the
/// GPU or on the CPU: this file is the GPU's; tools/make-scene.mjs writes MarcherCpu.gs from it with the base class
/// changed and nothing else. V switches which squad marches; the other stands at rest. The panel shows the frame
/// time: the engine's pitch in one key.
/// </summary>
[Title( "Marcher (GPU)" ), Category( "Animation Playground" ), Icon( "sync" )]
[Animation( Joints = 96, Poses = 8 )]
public sealed class MarcherGpu : GpuComponent
{
	/// <summary>The middle of the circle, inches (s&amp;box axes). The marcher starts on the circle, where the scene puts it.</summary>
	[Property] public float CentreX { get; set; }
	[Property] public float CentreY { get; set; }

	[State] public float Radius;
	[State] public float Angle;          // round the circle, radians
	[State] public float Speed;          // inches a second, now
	[State] public float Stride;         // 0..1 through the two steps of a stride
	[State] public float Clock;
	[State] public int Which;            // the squad that marches: 0 the GPU's, 1 the CPU's
	[State] public float Height;

	const int Side = 0;                  // this class's squad
	const float WalkPace = 57.15f, RunPace = 101.78f;      // what the clips cover, inches a second

	protected override void OnStart()
	{
		var from = WorldPosition - new Vector3( CentreX, CentreY, 0 );
		Radius = from.WithZ( 0 ).Length;
		Angle = MathF.Atan2( from.y, from.x );
		Height = WorldPosition.z;
		Speed = WalkPace;
	}

	protected override void OnFixedUpdate()
	{
		if ( Input.Pressed( "v" ) ) Which = 1 - Which;       // a key by name: what a CPU component can ask too
		if ( Which != Side ) return;
		float dt = Time.Delta;
		Clock += dt;
		Speed = MathX.Lerp( WalkPace, RunPace, 0.5f - 0.5f * MathF.Cos( Clock * 0.45f ) );
		Angle += Speed / MathF.Max( Radius, 1 ) * dt;
		WorldPosition = new Vector3( CentreX + MathF.Cos( Angle ) * Radius, CentreY + MathF.Sin( Angle ) * Radius, Height );
		WorldRotation = Rotation.FromYaw( Angle * 57.29578f + 90 + 180 );      // along the circle; the models face the other way along X
	}

	protected override Pose Animate( Skeleton sk, float dt )
	{
		if ( Which != Side ) return sk.Rest();
		var walk = sk.Clip( "BL_Walk_FwdStrafeF" );
		var run = sk.Clip( "BL_Run_FwdStrafeF" );
		float w = MathX.Clamp( ( Speed - WalkPace ) / ( RunPace - WalkPace ), 0, 1 );
		Stride += dt / MathX.Lerp( walk.Length, run.Length, w );
		Stride -= MathF.Floor( Stride );
		Pose pose = Pose.Blend( walk.Sample( Stride * walk.Length ), run.Sample( Stride * run.Length ), w ).LockRoot();
		// into the turn: the faster, the further
		var inward = new Vector3( -MathF.Cos( Angle ), -MathF.Sin( Angle ), 0 );
		float lean = MathX.Clamp( Speed * Speed / MathF.Max( Radius, 1 ) * 0.035f, 0, 12 );
		pose = pose.Rotate( sk.Bone( "spine_01" ), Rotation.FromAxis( Vector3.Cross( Vector3.Up, inward ), lean ), 1 );
		// eyes to the middle
		return IK.LookAt( pose, sk.Bone( "head" ), new Vector3( CentreX, CentreY, Height + 62 ), 70, 0.8f, 3 );
	}
}
