/// <summary>Walks the world: the mouse looks, WASD walks, Shift runs, Space jumps.</summary>
[Title( "Walker" ), Category( "World Builder" ), Icon( "directions_walk" )]
public sealed class Walker : GpuComponent
{
	[Property, Range( 20, 400 )] public float WalkSpeed { get; set; } = 120;
	[Property, Range( 20, 1200 )] public float RunSpeed { get; set; } = 420;
	[Property, Range( 0, 600 )] public float JumpSpeed { get; set; } = 230;
	[Property, Range( 30, 100 )] public float EyeHeight { get; set; } = 64;
	[State] public Angles Eye;
	[State] public Vector3 Velocity;
	[State] public float Rise;
	[State] public int Grounded;
	const float Step = 20;

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		var facing = Rotation.FromYaw( Eye.yaw );
		var wish = facing.Forward * Input.AnalogMove.x + facing.Left * Input.AnalogMove.y;
		if ( wish.Length > 1f ) wish = wish.Normal;
		Velocity = Vector3.Lerp( wish * ( Input.Down( "Run" ) ? RunSpeed : WalkSpeed ), Velocity, MathF.Exp( -10f * dt ) ).WithZ( 0 );
		var feet = WorldPosition;
		var ground = Physics.Result( 0u );
		float above = feet.z - ground.HitPosition.z;
		bool stand = ground.Hit && ground.Normal.z > 0.6f;
		if ( Grounded == 0 )
		{
			Rise -= 800 * dt;
			if ( stand && Rise <= 0 && above + Rise * dt <= 0 ) { Grounded = 1; Rise = 0; }
			else if ( !ground.Hit ) Rise = MathF.Max( Rise, -900 );
		}
		else if ( Input.Pressed( "Jump" ) ) { Grounded = 0; Rise = JumpSpeed; }
		else if ( !stand || above > Step ) { Grounded = 0; Rise = 0; }
		float climb = Rise;
		if ( Grounded == 1 ) climb = -( ground.Normal.x * Velocity.x + ground.Normal.y * Velocity.y ) / ground.Normal.z - above * 12f;
		var move = Velocity;
		foreach ( var c in Physics.Contacts( Rigidbody ) )
		{
			if ( MathF.Abs( c.Contact.Normal.z ) > 0.9f ) continue;
			var w = c.Contact.Normal.WithZ( 0 ).Normal;
			float into = move.Dot( w );
			if ( into > 0 ) move -= w * into;
		}
		move += Vector3.Up * climb;
		Rigidbody.SetVelocity( move, Vector3.Zero );
		Physics.RaycastAt( 0u, feet + move * dt + Vector3.Up * ( Step + 12 ), Vector3.Down, Step * 2 + 20 + MathF.Max( -Rise, 0 ) * dt * 2, Rigidbody );
	}

	protected override void OnUpdate()
	{
		Eye += Input.AnalogLook;
		Eye = Eye.WithPitch( Eye.pitch.Clamp( -85, 85 ) );
		Camera.Main.WorldPosition = WorldPosition + Vector3.Up * EyeHeight;
		Camera.Main.WorldRotation = Eye.ToRotation();
		Camera.Main.FieldOfView = 75;
	}
}
