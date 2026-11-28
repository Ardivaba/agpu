/// <summary>The player: WASD, Shift to run, Space to jump, mouse to look.</summary>
[Title( "Runner" ), Category( "GPU# Example" ), Icon( "directions_run" )]
public sealed class Runner : GpuComponent
{
	[Property, Owner, Range( 0, 7 )] public int Slot { get; set; } = 0;

	[Property, Group( "Movement" ), Range( 0, 600 )] public float WalkSpeed { get; set; } = 160;
	[Property, Group( "Movement" ), Range( 0, 800 )] public float RunSpeed { get; set; } = 320;
	[Property, Group( "Movement" ), Range( 0, 1000 )] public float JumpSpeed { get; set; } = 320;
	[Property, Group( "Movement" ), Range( 0, 3000 )] public float Gravity { get; set; } = 800;
	[Property, Group( "Movement" )] public float CentreHeight { get; set; } = 36;

	[Property, Group( "Camera" ), Range( 0, 400 )] public float CameraDistance { get; set; } = 160;
	[Property, Group( "Camera" )] public float EyeHeight { get; set; } = 60;

	[Property, Group( "Shield" )] public Color ShieldColor { get; set; } = new Color( 0.3f, 0.7f, 1 );
	[Property, Group( "Shield" ), Range( 8, 200 )] public float ShieldRadius { get; set; } = 44;

	[State, Predicted( Tolerance = 64 )] public Vector3 Feet;
	[State, Predicted] public Vector3 PrevFeet;
	[State, Predicted] public Vector3 Velocity;
	[State, Predicted] public Angles Eye;
	[State, Predicted] public bool Grounded;
	[State] public float Health = 100;
	[State] public float HitFlash;
	[State] public Vector3 HitDirection;
	[State] public float BoostLeft;
	[State] public Vector3 Spawn;
	[State] public int Deaths;

	PlayerInput Input => Players.Input( Slot );
	bool IsLocal => Slot == Players.Local;
	uint GroundQuery => 200u + ComponentIndex;

	public Vector3 Chest => WorldPosition + Vector3.Up * CentreHeight;

	protected override void OnStart()
	{
		Spawn = WorldPosition;
		Feet = WorldPosition;
		PrevFeet = Feet;
		Eye = new Angles( 10, WorldRotation.Yaw(), 0 );
	}

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		var input = Input;
		if ( !IsLocal ) Eye = (Eye + input.LookDelta).WithPitch( Math.Clamp( Eye.pitch + input.LookDelta.pitch, -80, 80 ) );

		var wish = Rotation.FromYaw( Eye.yaw ) * input.AnalogMove;
		if ( wish.LengthSquared > 1 ) wish = wish.Normal;
		float speed = (input.Down( "Run" ) ? RunSpeed : WalkSpeed) * (BoostLeft > 0 ? 2 : 1);
		Velocity.xy = Vector2.Lerp( Velocity.xy, wish.xy * speed, 1 - MathF.Exp( -10 * dt * (Grounded ? 1 : 0.3f) ) );

		var ground = Physics.Result( GroundQuery );
		float groundZ = ground.Hit ? ground.HitPosition.z : -1e6f;
		Velocity.z -= Gravity * dt;
		Grounded = ground.Hit && Feet.z <= groundZ + 2 && Velocity.z <= 0;
		if ( Grounded )
		{
			Velocity.z = 0;
			Feet.z = groundZ;
			if ( input.Pressed( "Jump" ) ) { Velocity.z = JumpSpeed; Grounded = false; }
		}

		PrevFeet = Feet;
		Feet += Velocity * dt;
		if ( ground.Hit && Feet.z < groundZ && Velocity.z <= 0 ) Feet.z = groundZ;
		if ( Feet.z < -2000 || Health <= 0 ) Respawn();

		var centre = Feet + Vector3.Up * CentreHeight;
		if ( Rigidbody.IsValid() )
		{
			Rigidbody.SetKinematicTarget( centre, Rotation.FromYaw( Eye.yaw ) );
			Physics.RaycastAt( GroundQuery, centre, Vector3.Down, CentreHeight + 60, Rigidbody );
		}
		else
		{
			WorldPosition = Feet;
			WorldRotation = Rotation.FromYaw( Eye.yaw );
		}

		HitFlash = MathF.Max( HitFlash - dt * 2, 0 );
		BoostLeft = MathF.Max( BoostLeft - dt, 0 );
	}

	void Respawn()
	{
		Feet = Spawn;
		PrevFeet = Spawn;
		Velocity = Vector3.Zero;
		Health = 100;
		Deaths++;
		if ( Rigidbody.IsValid() ) Rigidbody.SetTransform( Spawn + Vector3.Up * CentreHeight, Rotation.FromYaw( Eye.yaw ) );
	}

	protected override void OnUpdate()
	{
		if ( !IsLocal ) return;
		Eye += Input.LookDelta;
		Eye = Eye.WithPitch( Eye.pitch.Clamp( -80, 80 ) );

		var focus = Vector3.Lerp( PrevFeet, Feet, Time.TickAlpha ) + Vector3.Up * EyeHeight;
		var aim = Eye.ToRotation();
		Camera.Main.WorldPosition = focus - aim.Forward * CameraDistance + aim.Right * 20;
		Camera.Main.WorldRotation = aim;
	}

	[Message]
	public void Damage( float amount, Vector3 from )
	{
		Health = MathF.Max( Health - amount, 0 );
		HitFlash = 1;
		HitDirection = (from - Chest).Normal;
	}

	[Message]
	public void Heal( float amount ) => Health = MathF.Min( Health + amount, 100 );

	[Message]
	public void Boost( float seconds ) => BoostLeft = MathF.Max( BoostLeft, seconds );

	[Draw]
	bool ShieldBubble( in Ray ray, ref float hitT, ref Vector3 color )
	{
		var hit = Intersect.Sphere( ray.Position, ray.Forward, Chest, ShieldRadius );
		if ( !hit.Hit || hit.Near >= hitT || hit.Near < 0 ) return false;

		var fresnel = MathF.Pow( 1 - MathF.Abs( ray.Forward.Dot( hit.Normal ) ), 3 );
		var ripple = MathF.Sin( hit.Normal.Dot( HitDirection ) * 30 - Time.Now * 20 ) * HitFlash;
		var hurt = 1 - Health / 100;
		var tint = Vector3.Lerp( ShieldColor.Rgb, new Vector3( 1, 0.15f, 0.1f ), MathF.Max( hurt, HitFlash ) );
		var glow = tint * (0.15f + fresnel * 1.5f + MathF.Max( ripple, 0 ) * 0.8f) * (BoostLeft > 0 ? 2 : 1);
		// lit like a mesh: a glossy tinted film (sun glint with shadows, the scene's lights, ambient, fog) + the glow
		color = Lighting.Standard( new Surface( hit.Point, hit.Normal, tint * 0.25f, 0.15f, glow ) ).Rgb;
		hitT = hit.Near;
		return true;
	}
}
