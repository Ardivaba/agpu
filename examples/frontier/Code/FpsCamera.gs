/// <summary>
/// A player on foot: the mouse looks, WASD (or the arrow keys) walks, Shift runs, Space jumps, gravity brings you back
/// down; 1 to 5 load the project's scenes. A scene whose key-art camera is high above the ground (the compound, the
/// town) starts up there, and you drop to standing height on your first step. Starts where its GameObject stands, looking along StartPitch / StartYaw (each scene's key-art camera).
///
/// With a physics body on its GameObject (tools/colliders.py gives it a capsule) the player is solid: it stands on
/// whatever is under it, walls and rocks stop it and it slides along them, it steps up anything lower than StepHeight
/// and jumps onto what it can reach. Without a body it walks through everything on the level it started at.
/// </summary>
[Title( "FPS Camera" ), Category( "Frontier" ), Icon( "videocam" )]
public sealed class FpsCamera : GpuComponent
{
	[Property, Range( 20, 400 )] public float WalkSpeed { get; set; } = 120;     // inches per second (about 3 m/s)
	[Property, Range( 20, 800 )] public float RunSpeed { get; set; } = 300;
	[Property, Range( 10, 1200 )] public float EyeHeight { get; set; } = 43.3f;  // inches: the first key art's 1.1 m; the compound's vantage is 14 m up
	[Property, Range( 10, 120 )] public float FieldOfView { get; set; } = 40;
	[Property, Range( -89, 89 )] public float StartPitch { get; set; } = -9.98f; // positive looks down
	[Property] public float StartYaw { get; set; } = 0;
	[Property, Range( 40, 90 )] public float StandHeight { get; set; } = 67;     // eyes of a standing person, inches (1.7 m)
	[Property, Range( 0, 600 )] public float JumpSpeed { get; set; } = 230;      // inches per second upwards: about 0.85 m high
	[Property, Range( 0, 2000 )] public float Gravity { get; set; } = 800;       // inches per second squared
	[Property, Range( 0, 30 )] public float StepHeight { get; set; } = 16;       // inches (0.4 m): ledges up to this are walked up; the capsule starts this far above the feet

	[State] public Vector3 Feet;
	[State] public Vector3 PrevFeet;   // a tick ago: the camera moves between the two, at any frame rate
	[State] public Angles Eye;
	[State] public Vector3 Velocity;   // along the ground
	[State] public float Height;       // of the eyes above the feet
	[State] public float Rise;         // vertical speed in the air, up positive
	[State] public int Awake;          // 0 until the first step or jump: the key-art view holds until then
	[State] public int Grounded;
	[State] public Vector3 Spawn;
	[State] public int Falls;          // times the player fell out of the world and was put back at the start

	const float SlopeLimit = 0.64f;    // the up part of a surface's normal: steeper than 50 degrees is a wall
	const float FollowRate = 15f;      // per second: how fast the feet settle on the ground under them (a step up, a landing)
	uint GroundQuery => 32u + ComponentIndex;

	protected override void OnStart()
	{
		Feet = WorldPosition;
		PrevFeet = Feet;
		Spawn = Feet;
		Eye = new Angles( StartPitch, StartYaw, 0 );
		Height = EyeHeight;
	}

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		bool solid = Rigidbody.IsValid();

		// walk on the ground plane, along where the camera faces
		var facing = Rotation.FromYaw( Eye.yaw );
		var arrows = new Vector3( ( Input.Down( "uparrow" ) ? 1f : 0f ) - ( Input.Down( "downarrow" ) ? 1f : 0f ),
			( Input.Down( "leftarrow" ) ? 1f : 0f ) - ( Input.Down( "rightarrow" ) ? 1f : 0f ), 0 );
		var keys = Input.AnalogMove + arrows;
		var wish = facing.Forward * keys.x + facing.Left * keys.y;
		if ( wish.Length > 1f ) wish = wish.Normal;
		var speed = Input.Down( "Run" ) ? RunSpeed : WalkSpeed;
		// ease in and out, so steps don't start and stop dead
		Velocity = Vector3.Lerp( wish * speed, Velocity, MathF.Exp( -12f * dt ) ).WithZ( 0 );
		bool jump = Input.Pressed( "Jump" );

		// Scenes framed from about eye level keep their own eye height; higher ones land at StandHeight
		float stand = EyeHeight > 90f ? StandHeight : EyeHeight;
		if ( Awake == 0 )
		{
			if ( wish.Length <= 0.01f && !jump ) return;
			// the first step: the player is a person under the key-art camera from here on, and falls if that is high up
			Awake = 1;
			if ( Height > stand )
			{
				Feet += Vector3.Up * ( Height - stand );
				if ( solid ) Rigidbody.SetTransform( Feet, Rotation.Identity );
			}
			Height = stand;
			PrevFeet = Feet;
			Look( Feet, 0 );
			return;
		}

		PrevFeet = Feet;
		if ( solid ) Feet = WorldPosition;   // where the physics step left the body
		if ( Feet.z < Spawn.z - 4000f ) { Respawn(); return; }

		// the ground: the ray sent down last tick from where the feet are now; without a body, the level the player started on
		var ground = Physics.Result( GroundQuery );
		bool walkable = solid ? ground.Hit && ground.Normal.z >= SlopeLimit : true;
		var slope = solid && walkable ? ground.Normal : Vector3.Up;
		float above = Feet.z - ( solid ? ground.HitPosition.z : WorldPosition.z );   // negative: the ground ahead is a step up
		if ( solid && Grounded == 0 ) Rise = Rigidbody.Velocity.z;   // what a ceiling or a slope left of it

		float climb;
		if ( Grounded == 1 && jump ) { Grounded = 0; Rise = JumpSpeed; }
		else if ( Grounded == 1 && ( !walkable || above > StepHeight ) ) { Grounded = 0; Rise = 0; }   // walked off an edge
		if ( Grounded == 0 )
		{
			Rise -= Gravity * dt;
			if ( walkable && Rise <= 0 && above + Rise * dt <= 0 ) Grounded = 1;   // lands this tick
		}
		if ( Grounded == 1 )
		{
			// follow the ground: along its slope at the speed the body really has (a wall may be holding it),
			// easing out what is left (a step up or down, the end of a fall)
			Rise = 0;
			var going = solid ? Rigidbody.Velocity : Velocity;
			climb = -( slope.x * going.x + slope.y * going.y ) / slope.z - above * FollowRate;
		}
		else climb = Rise;

		// walls: what the body touched in the last step stops the part of the move that goes into it, the rest slides along
		var move = Velocity;
		if ( solid )
			foreach ( var c in Physics.Contacts( Rigidbody ) )
			{
				var n = c.Contact.Normal;   // from the body towards what it touches
				if ( MathF.Abs( n.z ) > 0.98f ) continue;   // a floor or a ceiling
				var wall = n.WithZ( 0 ).Normal;
				float into = move.Dot( wall );
				if ( into > 0 ) move -= wall * into;
			}
		move += Vector3.Up * climb;

		if ( solid )
		{
			Rigidbody.SetVelocity( move, Vector3.Zero );
			Look( Feet + move * dt, Rise );
		}
		else Feet += move * dt;
	}

	/// <summary>Ask for the ground under where the feet will be next tick (answered after this tick's physics step).</summary>
	void Look( Vector3 feet, float rise )
	{
		float top = StepHeight + 12f;   // inside the capsule, above anything it could be standing over
		Physics.RaycastAt( GroundQuery, feet + Vector3.Up * top, Vector3.Down, top + StepHeight + 8f + MathF.Max( -rise, 0 ) * Time.Delta * 2f, Rigidbody );
	}

	void Respawn()
	{
		Feet = Spawn;
		PrevFeet = Spawn;
		Velocity = Vector3.Zero;
		Rise = 0;
		Grounded = 0;
		Falls++;
		if ( Rigidbody.IsValid() ) { Rigidbody.SetTransform( Spawn, Rotation.Identity ); Rigidbody.SetVelocity( Vector3.Zero, Vector3.Zero ); }
		Look( Spawn, 0 );
	}

	protected override void OnUpdate()
	{
		// 1 to 5 load the project's scenes (project.json sgpu.scenes); this component is on an entity of each
		if ( Input.Pressed( "Slot1" ) && Scene.Index != 0 ) Scene.Load( 0 );
		if ( Input.Pressed( "Slot2" ) && Scene.Index != 1 ) Scene.Load( 1 );
		if ( Input.Pressed( "Slot3" ) && Scene.Index != 2 ) Scene.Load( 2 );
		if ( Input.Pressed( "Slot4" ) && Scene.Index != 3 ) Scene.Load( 3 );
		if ( Input.Pressed( "Slot5" ) && Scene.Index != 4 ) Scene.Load( 4 );

		Eye += Input.AnalogLook;
		Eye = Eye.WithPitch( Eye.pitch.Clamp( -85, 85 ) );

		var feet = Awake == 1 ? Vector3.Lerp( PrevFeet, Feet, Time.TickAlpha ) : Feet;
		Camera.Main.WorldPosition = feet + Vector3.Up * Height;
		Camera.Main.WorldRotation = Eye.ToRotation();
		Camera.Main.FieldOfView = FieldOfView;
	}
}
