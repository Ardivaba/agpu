/// <summary>
/// Walk around the scene: the mouse looks, WASD (or the arrow keys) walks, Shift runs, 1 and 2 load the project's
/// scenes. Starts where its GameObject stands, looking along StartPitch / StartYaw (each scene's key-art camera).
/// </summary>
[Title( "FPS Camera" ), Category( "Frontier" ), Icon( "videocam" )]
public sealed class FpsCamera : GpuComponent
{
	[Property, Range( 20, 400 )] public float WalkSpeed { get; set; } = 120;     // inches per second (about 3 m/s)
	[Property, Range( 20, 800 )] public float RunSpeed { get; set; } = 300;
	[Property, Range( 10, 120 )] public float EyeHeight { get; set; } = 43.3f;   // inches: the key art's 1.1 m
	[Property, Range( 10, 120 )] public float FieldOfView { get; set; } = 40;
	[Property, Range( -89, 89 )] public float StartPitch { get; set; } = -9.98f; // positive looks down
	[Property] public float StartYaw { get; set; } = 0;

	[State] public Vector3 Feet;
	[State] public Angles Eye;
	[State] public Vector3 Velocity;

	protected override void OnStart()
	{
		Feet = WorldPosition;
		Eye = new Angles( StartPitch, StartYaw, 0 );
	}

	protected override void OnUpdate()
	{
		// 1 and 2 load the project's scenes (project.json sgpu.scenes); this component is on an entity of each
		if ( Input.Pressed( "Slot1" ) && Scene.Index != 0 ) Scene.Load( 0 );
		if ( Input.Pressed( "Slot2" ) && Scene.Index != 1 ) Scene.Load( 1 );

		Eye += Input.AnalogLook;
		Eye = Eye.WithPitch( Eye.pitch.Clamp( -85, 85 ) );

		// walk on the ground plane, along where the camera faces
		var facing = Rotation.FromYaw( Eye.yaw );
		var move = Input.AnalogMove;
		var arrows = new Vector3( ( Input.Down( "uparrow" ) ? 1f : 0f ) - ( Input.Down( "downarrow" ) ? 1f : 0f ),
			( Input.Down( "leftarrow" ) ? 1f : 0f ) - ( Input.Down( "rightarrow" ) ? 1f : 0f ), 0 );
		move += arrows;
		var wish = facing.Forward * move.x + facing.Left * move.y;
		if ( wish.Length > 1f ) wish = wish.Normal;
		var speed = Input.Down( "Run" ) ? RunSpeed : WalkSpeed;
		// ease in and out, so steps don't start and stop dead
		Velocity = Vector3.Lerp( wish * speed, Velocity, MathF.Exp( -12f * Time.Delta ) );
		Feet += Velocity * Time.Delta;

		Camera.Main.WorldPosition = Feet + Vector3.Up * EyeHeight;
		Camera.Main.WorldRotation = Eye.ToRotation();
		Camera.Main.FieldOfView = FieldOfView;
	}
}
