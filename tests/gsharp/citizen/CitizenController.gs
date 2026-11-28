/// <summary>A third-person citizen: walk, run, crouch, jump, ragdoll.</summary>
[Title( "Citizen Controller" ), Category( "Player" ), Icon( "directions_walk" )]
[Include( "citizen_clips.glsl" )]
public sealed class CitizenController : GpuComponent
{
	[Property, Owner, Range( 0, 7 ), Title( "Player slot" )] public int Slot { get; set; } = 0;

	[Property, Group( "Movement" ), Range( 0, 600 ), Title( "Walk speed (in/s)" )] public float WalkSpeed { get; set; } = 110;
	[Property, Group( "Movement" ), Range( 0, 800 ), Title( "Run speed (in/s)" )] public float RunSpeed { get; set; } = 260;
	[Property, Group( "Movement" ), Range( 0, 400 ), Title( "Crouch speed (in/s)" )] public float CrouchSpeed { get; set; } = 80;
	[Property, Group( "Movement" ), Range( 0, 1000 ), Title( "Jump speed (in/s)" )] public float JumpSpeed { get; set; } = 300;
	[Property, Group( "Movement" ), Range( 0, 3000 ), Title( "Gravity (in/s²)" )] public float Gravity { get; set; } = 800;
	[Property, Group( "Movement" ), Range( 1, 30 )] public float Acceleration { get; set; } = 10;
	[Property, Group( "Movement" ), Title( "Capsule centre height (in)" )] public float CentreHeight { get; set; } = 36;
	[Property, Group( "Movement" ), Title( "Capsule radius (in)" )] public float Radius { get; set; } = 15;
	[Property, Group( "Movement" ), Range( 0, 40 ), Title( "Step height (in)" )] public float StepHeight { get; set; } = 18;

	[Property, Group( "Camera" ), Range( 0.01f, 1 ), Title( "Sensitivity (deg per count)" )] public float Sensitivity { get; set; } = 0.15f;
	[Property, Group( "Camera" ), Range( 40, 120 ), Title( "Field of view (deg)" )] public float FieldOfView { get; set; } = 75;
	[Property, Group( "Camera" ), Range( 0, 400 ), Title( "Distance (in)" )] public float CameraDistance { get; set; } = 130;
	[Property, Group( "Camera" ), Title( "Eye height (in)" )] public float EyeHeight { get; set; } = 64;

	[Property, Group( "Animation" ), Title( "Walk clip speed (in/s)" )] public float WalkClipSpeed { get; set; } = 90;
	[Property, Group( "Animation" ), Title( "Run clip speed (in/s)" )] public float RunClipSpeed { get; set; } = 240;
	[Property, Group( "Animation" ), Title( "Crouch clip speed (in/s)" )] public float CrouchClipSpeed { get; set; } = 60;
	[Property, Group( "Animation" ), Range( 0, 1 ), Title( "Crossfade (s)" )] public float Fade { get; set; } = 0.2f;

	[Property, Group( "Ragdoll" ), Title( "Landing speed that ragdolls (in/s)" )] public float RagdollLandingSpeed { get; set; } = 1100;
	[Property, Group( "Ragdoll" ), Range( 0.5f, 10 ), Title( "Time on the floor (s)" )] public float RagdollTime { get; set; } = 3;

	[State, Predicted( Tolerance = 64 )] public Vector3 Feet;
	[State, Predicted] public Vector3 PrevFeet;
	[State, Predicted] public Vector3 Velocity;
	[State, Predicted] public float Yaw;
	[State, Predicted] public float Pitch;
	[State, Predicted] public bool Grounded;
	[State] public float AirTime;
	[State] public float LandLeft;
	[State] public bool Crouched;
	[State] public bool FirstPerson;
	[State] public bool Ragdolled;
	[State] public float RagdollLeft;
	[State] public bool Started;
	[State] public bool Connected;
	[State] public bool Spawned;
	[State] public Vector3 Spawn;

	[Glsl( "CLIP_IDLE" )] static uint ClipIdle => 0;
	[Glsl( "CLIP_CROUCH_IDLE" )] static uint ClipCrouchIdle => 0;
	[Glsl( "CLIP_JUMP_START" )] static uint ClipJumpStart => 0;
	[Glsl( "CLIP_JUMP_LOOP" )] static uint ClipJumpLoop => 0;
	[Glsl( "CLIP_JUMP_LAND" )] static uint ClipJumpLand => 0;
	[Glsl( "CLIP_FALL" )] static uint ClipFall => 0;
	[Glsl( "uint[](CLIP_WALK_N, CLIP_WALK_NE, CLIP_WALK_E, CLIP_WALK_SE, CLIP_WALK_S, CLIP_WALK_SW, CLIP_WALK_W, CLIP_WALK_NW)[{0}]" )]
	static uint Walk( int sector ) => 0;
	[Glsl( "uint[](CLIP_RUN_N, CLIP_RUN_NE, CLIP_RUN_E, CLIP_RUN_SE, CLIP_RUN_S, CLIP_RUN_SW, CLIP_RUN_W, CLIP_RUN_NW)[{0}]" )]
	static uint Run( int sector ) => 0;
	[Glsl( "uint[](CLIP_CROUCH_WALK_N, CLIP_CROUCH_WALK_NE, CLIP_CROUCH_WALK_E, CLIP_CROUCH_WALK_SE, CLIP_CROUCH_WALK_S, CLIP_CROUCH_WALK_SW, CLIP_CROUCH_WALK_W, CLIP_CROUCH_WALK_NW)[{0}]" )]
	static uint CrouchWalk( int sector ) => 0;

	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();

	uint QGround() => 96u + (uint)Slot;
	uint QWall( int k ) => 104u + (uint)k * 8u + (uint)Slot;
	float WallHeight( int k ) => k == 0 ? StepHeight + Radius : CentreHeight * 2 - Radius;
	static Vector3 ForwardOf( float yaw ) => new Vector3( MathF.Cos( yaw.DegreeToRadian() ), MathF.Sin( yaw.DegreeToRadian() ), 0 );
	static Vector3 AimOf( float yaw, float pitch )
	{
		float y = yaw.DegreeToRadian(), p = pitch.DegreeToRadian();
		return new Vector3( MathF.Cos( p ) * MathF.Cos( y ), MathF.Cos( p ) * MathF.Sin( y ), MathF.Sin( p ) );
	}

	void Play( uint clip, float speed, bool loop )
	{
		if ( Model.CurrentClip != clip ) Model.Play( clip, speed, loop, Fade );
	}

	static int Sector( Vector2 localForwardRight )
	{
		float a = MathF.Atan2( localForwardRight.y, localForwardRight.x ).RadianToDegree();
		return (int)Glsl.mod( Glsl.round( a / 45 ), 8 );
	}

	void PickAnimation( float dt )
	{
		var fwd = ForwardOf( Yaw );
		var right = new Vector3( fwd.y, -fwd.x, 0 );
		var v = new Vector2( Velocity.Dot( fwd ), Velocity.Dot( right ) );
		float speed = v.Length;

		if ( !Grounded )
		{
			if ( Velocity.z > 0 && AirTime < 0.3f ) Play( ClipJumpStart, 1, false );
			else Play( Velocity.z < -500 ? ClipFall : ClipJumpLoop, 1, true );
			return;
		}
		if ( LandLeft > 0 ) { Play( ClipJumpLand, 1, false ); return; }
		if ( speed < 12 ) { Play( Crouched ? ClipCrouchIdle : ClipIdle, 1, true ); return; }

		int s = Sector( v );
		if ( Crouched ) Play( CrouchWalk( s ), Math.Clamp( speed / CrouchClipSpeed, 0.6f, 1.8f ), true );
		else if ( speed > (WalkSpeed + RunSpeed) * 0.5f ) Play( Run( s ), Math.Clamp( speed / RunClipSpeed, 0.6f, 1.8f ), true );
		else Play( Walk( s ), Math.Clamp( speed / WalkClipSpeed, 0.6f, 1.8f ), true );
	}

	protected override void OnStart()
	{
		Spawn = WorldPosition;
		Feet = WorldPosition;
		PrevFeet = Feet;
		var f = WorldRotation.Forward;
		Yaw = MathF.Atan2( f.y, f.x ).RadianToDegree();
		Pitch = -10;
		Started = true;
	}

	void Respawn()
	{
		Feet = Spawn;
		PrevFeet = Feet;
		Velocity = Vector3.Zero;
		Grounded = false;
		Ragdolled = false;
		if ( Rigidbody.IsValid() ) Rigidbody.SetTransform( Feet + new Vector3( 0, 0, CentreHeight ), Rotation.FromAxis( Vector3.Up, Yaw ) );
		Spawned = true;
	}

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		var input = Players.Input( Slot );
		bool client = Networking.IsClient;

		if ( !client ) Connected = input.Connected || Slot == 0;
		else if ( Slot == Players.Local ) Connected = true;
		if ( !Connected )
		{
			if ( Spawned && Rigidbody.IsValid() && !client )
				Rigidbody.SetKinematicTarget( Spawn - new Vector3( 0, 0, 4000 ), Rotation.Identity );
			Spawned = false;
			GameObject.Visible = false;
			return;
		}
		if ( client && Slot != Players.Local )
		{
			GameObject.Visible = true;
			if ( !Ragdolled )
			{
				Feet += Velocity * dt;
				if ( Rigidbody.IsValid() ) Rigidbody.SetKinematicTarget( Feet + new Vector3( 0, 0, CentreHeight ), Rotation.FromAxis( Vector3.Up, Yaw ) );
				PickAnimation( dt );
			}
			return;
		}
		if ( !Spawned ) Respawn();
		if ( Slot != Players.Local )
		{
			GameObject.Visible = true;
			Yaw -= input.MouseDelta.x * Sensitivity;
			Pitch = Math.Clamp( Pitch + input.MouseDelta.y * Sensitivity, -80, 80 );
		}

		if ( Ragdolled )
		{
			RagdollLeft -= dt;
			if ( Rigidbody.IsValid() ) Physics.RaycastAt( QGround(), WorldPosition + new Vector3( 0, 0, 48 ), new Vector3( 0, 0, -1 ), 160, Rigidbody );
			if ( RagdollLeft <= 0 )
			{
				var g = Physics.Result( QGround() );
				Ragdolled = false;
				Feet = new Vector3( WorldPosition.xy, g.Hit ? g.HitPosition.z : WorldPosition.z - 8 );
				PrevFeet = Feet;
				Velocity = Vector3.Zero;
				var standing = Rotation.FromAxis( Vector3.Up, Yaw );
				if ( Rigidbody.IsValid() ) Rigidbody.SetTransform( Feet + new Vector3( 0, 0, CentreHeight ), standing );
				Model.StopRagdoll( 0.4f );
				Model.Play( Crouched ? ClipCrouchIdle : ClipIdle, 1, true, Fade );
			}
			return;
		}
		if ( input.Pressed( "Reload" ) )
		{
			Ragdolled = true;
			RagdollLeft = RagdollTime;
			Model.Ragdoll( Velocity * 0.1f + new Vector3( 0, 0, 50 ) );
			return;
		}

		var fwd = ForwardOf( Yaw );
		var left = new Vector3( -fwd.y, fwd.x, 0 );
		var wish = Vector2.Zero;
		if ( input.Down( "Forward" ) ) wish.x += 1;
		if ( input.Down( "Backward" ) ) wish.x -= 1;
		if ( input.Down( "Left" ) ) wish.y += 1;
		if ( input.Down( "Right" ) ) wish.y -= 1;
		Crouched = input.Down( "Duck" );
		if ( input.KeyPressed( Keys.V ) ) FirstPerson = !FirstPerson;
		float speed = Crouched ? CrouchSpeed : (input.Down( "Run" ) ? RunSpeed : WalkSpeed);
		var target = wish.Dot( wish ) > 0 ? (wish.x * fwd + wish.y * left).Normal * speed : Vector3.Zero;
		float k = 1 - MathF.Exp( -Acceleration * dt * (Grounded ? 1 : 0.3f) );
		Velocity.xy = Vector2.Lerp( Velocity.xy, target.xy, k );

		var ground = Physics.Result( QGround() );
		if ( ground.Hit && ground.HitPosition.z > Feet.z + StepHeight ) { if ( Grounded ) ground.HitPosition.z = Feet.z; else ground.Hit = false; }
		float groundZ = ground.Hit ? ground.HitPosition.z : WorldPosition.z - 1e6f;
		bool wasGrounded = Grounded;
		float landingSpeed = -Velocity.z;
		Velocity.z -= Gravity * dt;
		Grounded = ground.Hit && Feet.z <= groundZ + 2 && Velocity.z <= 0;
		if ( Grounded )
		{
			if ( !wasGrounded && AirTime > 0.2f )
			{
				LandLeft = 0.25f;
				if ( landingSpeed > RagdollLandingSpeed )
				{
					Ragdolled = true;
					RagdollLeft = RagdollTime;
					Model.Ragdoll( new Vector3( Velocity.xy, -landingSpeed ) * 0.05f );
					return;
				}
			}
			Velocity.z = 0;
			Feet.z = groundZ;
			AirTime = 0;
			if ( input.Pressed( "Jump" ) && !Crouched ) { Velocity.z = JumpSpeed; Grounded = false; }
		}
		else
		{
			AirTime += dt;
		}
		LandLeft = MathF.Max( LandLeft - dt, 0 );

		for ( int w = 0; w < 2; w++ )
		{
			var wall = Physics.Result( QWall( w ) );
			if ( !wall.Hit || wall.Body.Type == BodyType.Dynamic ) continue;
			var n = (new Vector3( wall.Normal.xy, 0 ) + new Vector3( 1e-6f, 0, 0 )).Normal;
			float into = -Velocity.xy.Dot( n.xy );
			if ( into <= 0 ) continue;
			float room = MathF.Max( wall.Distance - MathF.Max( -(Feet.xy - PrevFeet.xy).Dot( n.xy ), 0 ) - 0.5f, 0 );
			float allowed = room / dt;
			if ( into > allowed ) Velocity.xy += n.xy * (into - allowed);
		}

		PrevFeet = Feet;
		Feet += Velocity * dt;
		if ( ground.Hit && Feet.z < groundZ && Velocity.z <= 0 ) { Feet.z = groundZ; Velocity.z = 0; }

		var facing = Rotation.FromAxis( Vector3.Up, Yaw );
		var centre = Feet + new Vector3( 0, 0, CentreHeight );
		if ( Rigidbody.IsValid() )
		{
			Rigidbody.SetKinematicTarget( centre, facing );
			Physics.RaycastAt( QGround(), centre, new Vector3( 0, 0, -1 ), CentreHeight + 60, Rigidbody );
			float moveLen = Velocity.xy.Length * dt;
			var moveDir = moveLen > 1e-4f ? new Vector3( Velocity.xy / (moveLen / dt), 0 ) : ForwardOf( Yaw );
			for ( int w = 0; w < 2; w++ )
				Physics.SphereCastAt( QWall( w ), Feet + new Vector3( 0, 0, WallHeight( w ) ), moveDir, moveLen * 3 + 8, Radius - 1, Rigidbody );
		}
		else
		{
			WorldPosition = Feet;
			WorldRotation = facing;
		}

		PickAnimation( dt );
	}

	protected override void OnUpdate()
	{
		if ( Slot != Players.Local || !Started ) return;
		Yaw -= Input.MouseDelta.x * Sensitivity;
		Pitch = Math.Clamp( Pitch + Input.MouseDelta.y * Sensitivity, -80, 80 );

		var aim = AimOf( Yaw, Pitch );
		Vector3 focus;
		if ( Ragdolled )
		{
			focus = WorldPosition + new Vector3( 0, 0, 24 );
		}
		else
		{
			focus = Vector3.Lerp( PrevFeet, Feet, Time.TickAlpha ) + new Vector3( 0, 0, Crouched ? EyeHeight * 0.65f : EyeHeight );
		}
		bool fp = FirstPerson && !Ragdolled;
		GameObject.Visible = !fp;
		var right = new Vector3( aim.y, -aim.x, 0 );
		var eye = fp ? focus : focus - aim * CameraDistance + (right + new Vector3( 1e-4f )).Normal * 18;
		Camera.Set( eye, Rotation.LookAt( aim ), FieldOfView, 2, 40000 );
	}
}
