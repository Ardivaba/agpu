/// <summary>
/// A third-person camera round the player's soldier: hold the right mouse button (or Q / E) to orbit, the wheel keys
/// Z / X to come closer or back off. In the tour it circles on its own.
/// </summary>
[Title( "Orbit Camera" ), Category( "Animation Playground" ), Icon( "videocam" )]
public sealed class OrbitCamera : GpuComponent
{
	[Property] public Soldier Target { get; set; }
	[Property] public Playground Director { get; set; }
	[Property, Range( 60, 800 )] public float Distance { get; set; } = 190;
	[Property, Range( 20, 110 )] public float FieldOfView { get; set; } = 55;
	[Property] public float StartYaw { get; set; }
	[Property] public float StartPitch { get; set; } = 14;

	[State] public float Yaw;
	[State] public float Pitch;
	[State] public float Reach;
	[Local] public Vector3 Focus;

	protected override void OnStart()
	{
		Yaw = StartYaw; Pitch = StartPitch; Reach = Distance;
		if ( Target.IsValid() ) Focus = Target.WorldPosition;
	}

	protected override void OnUpdate()
	{
		float dt = Time.FrameDelta;
		var keys = Players.Input( Players.Local );
		if ( ( keys.Buttons & 2 ) != 0 ) { var look = keys.LookDelta; Yaw += look.yaw; Pitch = MathX.Clamp( Pitch + look.pitch, -8, 75 ); }
		Pitch = MathX.Clamp( Pitch + ( ( keys.KeyDown( 34 ) ? 1f : 0f ) - ( keys.KeyDown( 33 ) ? 1f : 0f ) ) * 60 * dt, -8, 75 );   // PageDown / PageUp
		Yaw += ( ( keys.KeyDown( Keys.Q ) ? 1f : 0f ) - ( keys.KeyDown( Keys.E ) ? 1f : 0f ) ) * 110 * dt;
		Reach = MathX.Clamp( Reach + ( ( keys.KeyDown( Keys.X ) ? 1f : 0f ) - ( keys.KeyDown( Keys.Z ) ? 1f : 0f ) ) * 260 * dt, 60, 1600 );
		float yaw = Yaw, pitch = Pitch, reach = Reach;
		if ( Director.IsValid() && Director.Tour != 0 )
		{
			// the tour's camera: side-on and low while he crosses the drill yard, then a slow circle that pulls back
			// when the crowd grows
			float t = Director.TourClock;
			yaw = t < 13 ? 68 + t * 3 : 25 + t * 9;
			pitch = t < 13 ? 10 : t < 14 ? 16 : 28;
			reach = t < 13 ? 150 : t < 14 ? 230 : 620;
		}
		if ( Target.IsValid() ) Focus = Vector3.Lerp( Target.WorldPosition, Focus, MathF.Exp( -14 * dt ) );
		var rot = new Angles( pitch, yaw, 0 ).ToRotation();
		var eye = Focus + Vector3.Up * ( 20 + 32 * MathX.Clamp( pitch / 14, 0, 1 ) ) - rot.Forward * reach;
		float floor = ( Director.IsValid() ? Director.GroundTop : 0 ) + 6;
		if ( eye.z < floor ) eye = eye.WithZ( floor );
		Camera.Main.WorldPosition = eye;
		Camera.Main.WorldRotation = rot;
		Camera.Main.FieldOfView = FieldOfView;
	}
}
