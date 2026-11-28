/// <summary>
/// The visitor: you, in first person. WASD, Shift to run, Space to jump (and to swim up), mouse to look; walk through the
/// open hatches from room to room. Left mouse punches a bouncy hole in a soft room's wall, right mouse bangs on it.
/// There is no body while you live; when a room kills you (Kill), Terry's body drops as a ragdoll thrown the way the
/// death threw it, the camera lifts out of his head to watch, and you come back at the room's entry hatch.
/// Debug: F1-F9 go to room 1-9, P the autopilot tour, N walk on to the next room, F a free camera, K a blast that kills you.
/// Rooms reach him through pull hooks he calls himself every tick (RoomShow.Pull, Warp, Solid; Flood's water) and
/// through two messages, Kill( impulse ) and Respawn( room ) (ROOMS.md, "The visitor").
/// </summary>
[Title( "Visitor" ), Category( "Hypercube" ), Icon( "person" )]
public sealed class Visitor : GpuComponent
{
	[Property, Owner, Range( 0, 3 )] public int Slot { get; set; }
	[Property] public Room Home { get; set; }
	[Property, Range( 0, 400 )] public float Speed { get; set; } = 150;
	[Property, Range( 0, 800 )] public float JumpSpeed { get; set; } = 330;
	/// <summary>Vertical field of view (degrees): 60 is about 92 degrees across a 16:9 screen.</summary>
	[Property, Range( 60, 110 )] public float FieldOfView { get; set; } = 60;
	/// <summary>Seconds the autopilot spends in each room before it heads for the next hatch.</summary>
	[Property, Range( 0, 60 )] public float TourDwell { get; set; } = 7;

	public const float Radius = 14, Height = 72, EyeHeight = 64, Mass = 80;
	/// <summary>Seconds from a death to the respawn: the body falls, the camera watches, then the fade.</summary>
	public const float DeadTime = 2.9f;   // the death is a beat (a held breath), and still a quick retry: with the 0.6 s fade-in, 3.5 s
	/// <summary>Key codes of F1..F9 (the debug keys that go to room 1..9).</summary>
	public const int F1 = 112;
	/// <summary>Inches per footstep.</summary>
	const float Stride = 54;

	[State, Predicted( Tolerance = 64 )] public Vector3 Feet;
	[State, Predicted] public Vector3 PrevFeet;
	[State, Predicted] public Vector3 Velocity;
	[State, Predicted] public Rotation Body;
	[State, Predicted] public float Pitch;
	[State, Predicted] public bool Grounded;
	[State] public bool Alive;
	[State] public float Lost;
	[State] public float AirTime;
	/// <summary>When he last came back (after a death, or sent to a room): the narrator counts deaths by it.</summary>
	[State] public float RespawnedAt = -100;
	/// <summary>The room the visitor is in (by number, 0 between rooms) and when he arrived.</summary>
	[State] public int InRoom;
	[State] public float ArrivedAt;
	/// <summary>P: the autopilot walks the tour 1 → 9 (dwells, looks round, heads for the next hatch).</summary>
	[State, Predicted] public bool Autopilot;
	/// <summary>N (debug, scripted recordings): walk to the next hatch, through it, and stop at the next room's arrival spot.</summary>
	[State, Predicted] public bool Guide;
	[State] public int GuideFrom;
	/// <summary>0..1: breath used with the head under water (drowns at 1). Flood turns it into its Peril.</summary>
	[State] public float Breath;
	/// <summary>How deep the water stands above the feet (0 when dry), and whether he is swimming (afloat).</summary>
	[State] public float WaterDepth;
	[State] public bool Swimming;
	// ---- death: a ragdoll (Kill)
	/// <summary>He is dead: his body is (about to be) a ragdoll, and he respawns DeadTime after DiedAt.</summary>
	[State] public bool Dead;
	[State] public float DiedAt = -100;
	[State] public Vector3 DeathImpulse;
	[State] public Vector3 DeathEye;
	[State] public Rotation DeathAim;
	[State] public bool Ragdolled;
	[State] bool FellHeard;
	// ---- feel: footsteps and landings (the camera and the sound read them)
	/// <summary>When he last jumped standing still on safe ground (the answer to June's "jump if..." questions; moving jumps don't count).</summary>
	[State] public float StandingJumpAt = -100;
	/// <summary>The lab report is on screen (after the finale, or F12): the narrator keys G-REPORT on it.</summary>
	[State] public bool ReportShown;
	[Local] float ReportAt = -100;
	[State] public float StepPhase;
	[State] public float StepAt = -100, StepLoud;
	[State] public float LandAt = -100, LandHard;
	[Local] bool Spectating;
	[Local] Vector3 SpectatorAt;
	[Local] Angles SpectatorLook;
	[Local] float BobAmp;

	PlayerInput Input => Players.Input( Slot );
	public bool IsLocal => Slot == Players.Local;
	public Vector3 Up => Body.Up;
	public Rotation Aim => Body * Rotation.FromPitch( Pitch );
	/// <summary>The middle of the body (the GameObject sits at the feet).</summary>
	public Vector3 Centre => Feet + Body.Up * Height / 2;
	public Vector3 Eye => Feet + Body.Up * EyeHeight;
	public Vector3 Forward => Aim.Forward;
	/// <summary>Alive and not dead: in play (rooms' kills and pulls only act on him then).</summary>
	public bool Living => Alive && !Dead;
	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();

	protected override void OnStart()
	{
		Body = Rotation.Identity;
		Feet = WorldPosition;
		PrevFeet = Feet;
	}

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		var input = Input;
		bool client = Networking.IsClient;
		if ( !client ) Alive = input.Connected || Slot == 0;
		GameObject.Visible = Alive;   // the body is drawn only when dead (Skin discards it while he lives)
		if ( !Alive ) { Rigidbody.SetKinematicTarget( Parking, Rotation.Identity ); return; }
		if ( client && !IsLocal ) { Feet += Velocity * dt; Place(); return; }   // someone else's visitor on a client: coast
		if ( IsLocal && input.KeyPressed( Keys.F ) ) Spectate();
		if ( input.KeyPressed( Keys.T ) ) Autopilot = !Autopilot;   // T: the debug autopilot (P and O are the player's video recorder)
		if ( input.KeyPressed( F1 + 11 ) ) ReportShown = !ReportShown;   // F12: the lab report (debug; it shows by itself after the finale)
		// the finale: the report comes up once June has finished (21 s after room 9's unfold)
		foreach ( var finale in Scene.All<RoomShow>() )
			if ( !ReportShown && finale.Room.Number == 9 && finale.Solved && Time.Now - finale.SolvedAt > 21 && InRoom == 9 ) ReportShown = true;
		if ( input.KeyPressed( Keys.N ) )
		{
			Guide = !Guide;
			GuideFrom = InRoom;
			var here = RoomAt( Centre );
			if ( Guide && here.IsValid() ) here.ForceSolve();   // debug: the guide solves the room's puzzle and walks on
		}
		if ( input.KeyPressed( Keys.K ) && Living ) Kill( (Up * 0.5f - Forward) * 650 * Mass );   // debug: a blast from where you look
		for ( int n = 1; n <= 9; n++ )
		{
			if ( input.KeyPressed( F1 + n - 1 ) ) GoTo( n );
			// debug: 1-9 skip to room n, the rooms before it counted as done (their hatches open; June takes it as a jump)
			if ( input.KeyPressed( 48 + n ) )
			{
				foreach ( var r in Scene.All<Room>() ) if ( r.Number >= 1 && r.Number < n && !r.Solved ) r.ForceSolve();
				GoTo( n );
			}
		}
		if ( Dead ) { WhileDead( dt ); return; }
		if ( !IsLocal ) Look( input.LookDelta );

		var room = RoomAt( Centre );
		int number = room.IsValid() ? room.Number : 0;
		if ( number != 0 && number != InRoom ) ArrivedAt = Time.Now;
		if ( number != 0 ) InRoom = number;
		Lost = room.IsValid() ? 0 : Lost + dt;
		var g = Vector3.Down * Room.G;
		var move = input.AnalogMove;
		if ( Autopilot && room.IsValid() ) move = Steer( room, dt );
		if ( Guide && room.IsValid() ) move = GuideSteer( room, dt );
		var wish = Body * move.WithZ( 0 ) * Speed * (input.Down( "Run" ) ? 1.8f : 1);
		// the water (The Flood): buoyancy, the flow's drag, swimming; breath runs out with the head under
		var water = Vector2.Zero;
		var flow = Vector3.Zero;
		foreach ( var flood in Scene.All<Flood>() )
			if ( flood.Awake && flood.Inside( Centre ) ) { water = flood.BuoyancyFor( Feet, Height ); flow = flood.FlowAt( Centre ); }
		WaterDepth = water.y;
		float sub = MathX.Clamp( water.y / Height, 0, 1 );
		Swimming = water.y > Height * 0.75f;
		var vertical = Up * Velocity.Dot( Up );
		float grip = Grounded && !Swimming ? 12 : Swimming ? 4 : 3;
		Velocity = vertical + Vector3.Lerp( Velocity - vertical, wish * (1 - 0.45f * sub), 1 - MathF.Exp( -grip * dt ) ) + g * dt;
		if ( sub > 0 )
		{
			Velocity += Up * water.x * dt;                                               // floats: the water carries the weight
			Velocity = Vector3.Lerp( Velocity, flow, 1 - MathF.Exp( -1.5f * sub * dt ) );  // dragged by the flow
			Velocity -= Up * Velocity.Dot( Up ) * (1 - MathF.Exp( -2 * sub * dt ));       // the bob settles
			if ( Swimming && input.Down( "Jump" ) ) Velocity += Up * 500 * dt;           // swim up
		}
		Breath = MathX.Clamp( Breath + (water.y > EyeHeight ? dt / 14 : -dt / 2.5f), 0, 1 );
		if ( Grounded && !Swimming && input.Pressed( "Jump" ) )
		{
			var standing = ShowOf( room );
			if ( (Velocity - Up * Velocity.Dot( Up )).Length < 20 && (!standing.IsValid() || standing.InSafeSpot( this ) || standing.Peril < 0.1f) ) StandingJumpAt = Time.Now;
			Velocity += Up * JumpSpeed;
			if ( IsLocal ) Sfx.Play2D( Sfx.Jump, Sfx.Tick, 0.8f );
		}
		// the show's outside forces (a black hole's pull, a wind): an acceleration
		var show = ShowOf( room );
		if ( show.IsValid() && show.Awake ) Velocity += show.Pull( Centre ) * dt;

		PrevFeet = Feet;
		Feet += Velocity * dt;
		// the show's portals: a rigid yaw-and-move map when the eye's path this tick crossed one
		if ( show.IsValid() )
		{
			var warp = show.Warp( PrevFeet + Up * EyeHeight, Feet + Up * EyeHeight );
			if ( warp.w != 0 || warp.x != 0 || warp.y != 0 || warp.z != 0 )
			{
				var turn = Rotation.FromYaw( warp.w );
				var by = new Vector3( warp.x, warp.y, warp.z );
				Feet = turn * Feet + by;
				PrevFeet = turn * PrevFeet + by;
				Velocity = turn * Velocity;
				Body = (turn * Body).Normal;
				Rigidbody.SetTransform( Centre, Body );
				room = RoomAt( Centre );
				show = ShowOf( room );
			}
		}
		bool wasGrounded = Grounded;
		float falling = -Velocity.Dot( Up );
		Grounded = false;
		if ( room.IsValid() )
			for ( int k = 0; k < 2; k++ ) Collide( room, show, k == 0 ? Radius : Height - Radius );   // the feet, then the head
		if ( Grounded && !wasGrounded && AirTime > 0.12f && falling > 120 )
		{
			LandAt = Time.Now;
			LandHard = MathX.Clamp( falling / 700, 0.15f, 1 );
			if ( IsLocal ) Sfx.Play2D( LandHard > 0.55f ? Sfx.LandHard : Sfx.LandSoft, Sfx.Tick, 0.4f + 0.6f * LandHard );
		}
		AirTime = Grounded ? 0 : AirTime + dt;
		Footsteps( dt, room.IsValid() ? room.Duck : 0 );

		// deaths of his own: drowned (limp, the water floats him), fell into a room's pit; lost between rooms: just back
		if ( Breath >= 1 ) Kill( Up * 20 );
		else if ( room.IsValid() && Feet.z < room.WorldPosition.z - Room.Half - 300 ) Kill( Vector3.Zero );   // fell into a pit or a floor gap
		else if ( Lost > 2 ) Respawn( InRoom > 0 ? InRoom : 1 );

		var eye = Feet + Up * EyeHeight;
		if ( room.IsValid() && room.Soft && (input.Pressed( "Attack1" ) || input.Pressed( "Attack2" )) )
		{
			var hit = WallHit( room, eye, Aim.Forward );
			if ( input.Pressed( "Attack1" ) ) { room.PunchBall( eye, Aim.Forward ); room.Dent( hit ); Sfx.At( Sfx.PunchSoft, Sfx.Tick, room.WorldPosition + hit, 1 ); }
			else { room.Provoke(); Sfx.At( Sfx.BangGlass, Sfx.Tick, room.WorldPosition + hit, 1 ); }
		}
		Place();
		Model.Play( "idle", 1, true, 0.25f );   // the body is hidden while he lives; its pose is where the ragdoll starts
	}

	Vector3 Parking => new Vector3( 0, 0, -9000 - Slot * 200 );

	void Place() => Rigidbody.SetKinematicTarget( Centre, Body );

	/// <summary>A footstep every Stride inches walked on the ground (the head bob and the step sound follow it).</summary>
	void Footsteps( float dt, float duck )
	{
		float speed = (Velocity - Up * Velocity.Dot( Up )).Length;
		if ( !Grounded || Swimming || speed < 20 ) return;
		float before = StepPhase;
		StepPhase += speed * dt / Stride;
		if ( MathF.Floor( StepPhase ) != MathF.Floor( before ) )
		{
			StepAt = Time.Now;
			StepLoud = MathX.Clamp( speed / 260, 0.25f, 1 );
			if ( IsLocal ) Sfx.Play2D( Sfx.Footstep, (uint)StepPhase, (0.5f + 0.5f * StepLoud) * Sfx.DuckLight( duck ) );
		}
	}

	// ---- death ----------------------------------------------------------------------------------------------------

	/// <summary>
	/// A room killed him: \`impulse\` (kg·in/s) is the death's throw (a shockwave, a brick, a pull; zero for a fall or a
	/// limp drowning). For a few ticks the body keeps moving with his velocity plus impulse / Mass, so the ragdoll starts
	/// with that whole-body velocity (the engine takes it from the tracked motion), then it goes limp with the impulse on
	/// top. The camera lifts out of his head and watches; DeadTime later he respawns at the room's entry hatch
	/// (RespawnedAt). The ragdoll's parts are ordinary dynamic bodies in the room: a show's OnPhysicsStep forces (a pull,
	/// buoyancy) carry on acting on them.
	/// </summary>
	[Message]
	public void Kill( Vector3 impulse )
	{
		if ( Dead || !Alive ) return;
		Dead = true;
		DiedAt = Time.Now;
		DeathImpulse = impulse;
		DeathEye = Eye;
		DeathAim = Aim;
		Ragdolled = false;
		FellHeard = false;
		Autopilot = false;
		Guide = false;
		Velocity += impulse / Mass;
		if ( IsLocal ) Sfx.Play2D( Sfx.DeathSting, Sfx.Tick, 0.65f );
		Spectating = false;
	}

	void WhileDead( float dt )
	{
		float t = Time.Now - DiedAt;
		if ( !Ragdolled )
		{
			// carried for a few ticks with the death's velocity (the ragdoll's start velocity is the tracked motion)
			var room = RoomAt( Centre );
			var show = ShowOf( room );
			Velocity += Vector3.Down * Room.G * dt;
			if ( show.IsValid() && show.Awake ) Velocity += show.Pull( Centre ) * dt;
			PrevFeet = Feet;
			Feet += Velocity * dt;
			if ( room.IsValid() )
				for ( int k = 0; k < 2; k++ ) Collide( room, show, k == 0 ? Radius : Height - Radius );
			Place();
			if ( t >= 0.08f )
			{
				Model.Ragdoll( DeathImpulse * 0.3f );
				Ragdolled = true;
			}
			return;
		}
		// the body hits the floor: once, when the ragdoll comes to rest near a room's floor (never down a pit)
		if ( !FellHeard && t > 0.35f )
		{
			var where = RoomAt( WorldPosition );
			if ( where.IsValid() && WorldPosition.z < where.WorldPosition.z - Room.Half + 40 ) { FellHeard = true; Sfx.At( Sfx.Bodyfall, Sfx.Tick, WorldPosition, 1 ); }
		}
		if ( t > DeadTime ) Revive( InRoom > 0 ? InRoom : 1 );
	}

	/// <summary>Back on his feet at room n's entry hatch, the ragdoll gone.</summary>
	void Revive( int n )
	{
		if ( Ragdolled ) Model.StopRagdoll( 0 );
		Dead = false;
		Ragdolled = false;
		GoTo( n );
		Breath = 0;
		Swimming = false;
		RespawnedAt = Time.Now;
		if ( IsLocal ) Sfx.Play2D( Sfx.Reset, (uint)RespawnedAt, 0.6f );   // a puzzle respawn: the room snaps back (Sfx.Reset)
	}

	/// <summary>
	/// Respawn( 0 ): he dies where he stands (as Kill( Vector3.Zero ): the ragdoll, then the entry hatch).
	/// Respawn( n ): straight to room n's entry hatch, no death scene (RespawnedAt is stamped).
	/// </summary>
	[Message]
	public void Respawn( int room )
	{
		if ( room <= 0 ) Kill( Vector3.Zero );
		else Revive( room );
	}

	/// <summary>Go to room n (F1-F9): stand on its floor, in front of the hatch you came in by, facing into the room.</summary>
	void GoTo( int n )
	{
		if ( Dead )
		{
			if ( Ragdolled ) Model.StopRagdoll( 0 );
			Dead = false;
			Ragdolled = false;
		}
		foreach ( var room in Scene.All<Room>() )
		{
			if ( room.Number != n ) continue;
			var back = room.Prev >= 0 ? Room.Faces[room.Prev] : Room.Faces[room.Next] * -1;
			// in front of the hatch (in the pit room, on the Fractal's entry pier: its SDF holds him up through RoomShow.Solid)
			Feet = room.WorldPosition + back * (Room.Half - 70) + new Vector3( 0, 0, 1 - Room.Half );
			PrevFeet = Feet;
			Velocity = Vector3.Zero;
			Body = Rotation.LookAt( -back );
			Pitch = 0;
			Lost = 0;
			Rigidbody.SetTransform( Centre, Body );
		}
	}

	// ---- the autopilot (debug, videos) --------------------------------------------------------------------------------

	/// <summary>
	/// The autopilot: in each room it walks in, wanders round the middle looking about for TourDwell seconds, then heads
	/// for the next hatch and through it. Returns the move (forward, left) and turns the body.
	/// </summary>
	Vector3 Steer( Room room, float dt )
	{
		float stay = Time.Now - ArrivedAt;
		var c = room.WorldPosition;
		Vector3 target;
		float speed = 1;
		if ( stay < TourDwell || room.Next < 0 )
		{
			float a = stay * 0.5f;
			target = c + new Vector3( MathF.Cos( a ) * 70, MathF.Sin( a ) * 70, 0 );
			speed = 0.55f;
		}
		else
		{
			var n = Room.Faces[room.Next];
			var door = room.Door( room.Next );
			var flat = Feet - c;
			bool lined = (flat - n * flat.Dot( n )).WithZ( 0 ).Length < 30;
			target = lined ? door + n * 90 : door - n * 60;
		}
		var to = (target - Feet).WithZ( 0 );
		if ( to.Length < 8 ) return Vector3.Zero;
		float want = MathF.Atan2( to.y, to.x ).RadianToDegree();
		float yaw = Body.Angles().yaw;
		float turn = Math.Clamp( Angle( want - yaw ), -120 * dt, 120 * dt );
		Body = (Rotation.FromYaw( turn ) * Body).Normal;
		Pitch = Pitch.LerpTo( 8, 1 - MathF.Exp( -2 * dt ) );
		float facing = MathF.Max( MathF.Cos( Angle( want - yaw ).DegreeToRadian() ), 0 );
		return new Vector3( speed * facing, 0, 0 );
	}

	/// <summary>
	/// The guide (N): through the next hatch, then on to the next room's arrival spot (where F<n> would put him), where it
	/// stops by itself in exactly the F<n> pose: on the spot, facing into the room, level. Scripted recordings start
	/// every room from that same pose. The last 40 in it walks straight onto the spot (sidestepping if need be) while it
	/// turns to face into the room; its turns ease in and out rather than swinging at a fixed rate.
	/// </summary>
	Vector3 GuideSteer( Room room, float dt )
	{
		Vector3 target;
		bool arriving = room.Number != GuideFrom && room.Prev >= 0;
		if ( !arriving )
		{
			if ( room.Next < 0 ) { Guide = false; return Vector3.Zero; }
			var n = Room.Faces[room.Next];
			var door = room.Door( room.Next );
			var flat = Feet - room.WorldPosition;
			bool lined = (flat - n * flat.Dot( n )).WithZ( 0 ).Length < 24;
			target = lined ? door + n * 90 : door - n * 60;
		}
		else
		{
			var back = Room.Faces[room.Prev];
			target = room.WorldPosition + back * (Room.Half - 70);
			var near = (target - Feet).WithZ( 0 );
			if ( near.Length < 40 )
			{
				// the last steps: onto the spot, turning to face into the room (-back)
				var into = -back;
				float face = Angle( MathF.Atan2( into.y, into.x ).RadianToDegree() - Body.Angles().yaw );
				float flatSpeed = Velocity.WithZ( 0 ).Length;
				if ( (near.Length < 1.5f || (near.Length < 10 && flatSpeed < 3)) && MathF.Abs( face ) < 0.5f )
				{
					Body = Rotation.LookAt( into );
					Pitch = 0;
					Guide = false;
					return Vector3.Zero;
				}
				Body = (Rotation.FromYaw( Math.Clamp( face * (1 - MathF.Exp( -6 * dt )), -150 * dt, 150 * dt ) ) * Body).Normal;
				Pitch = Pitch.LerpTo( 0, 1 - MathF.Exp( -6 * dt ) );
				var step = near / 40;
				return new Vector3( step.Dot( Body * new Vector3( 1, 0, 0 ) ), step.Dot( Body * new Vector3( 0, 1, 0 ) ), 0 );
			}
		}
		var to = (target - Feet).WithZ( 0 );
		float want = MathF.Atan2( to.y, to.x ).RadianToDegree();
		float yaw = Body.Angles().yaw;
		float turn = Math.Clamp( Angle( want - yaw ) * (1 - MathF.Exp( -6 * dt )), -150 * dt, 150 * dt );
		Body = (Rotation.FromYaw( turn ) * Body).Normal;
		Pitch = Pitch.LerpTo( 0, 1 - MathF.Exp( -3 * dt ) );
		float facing = MathF.Max( MathF.Cos( Angle( want - yaw ).DegreeToRadian() ), 0 );
		return new Vector3( MathF.Min( 1, to.Length / 40 ) * facing, 0, 0 );
	}

	static float Angle( float a ) => a - 360 * MathF.Floor( (a + 180) / 360 );

	// ---- moving -------------------------------------------------------------------------------------------------------

	void Look( Angles d )
	{
		Body = (Rotation.FromAxis( Up, d.yaw ) * Body).Normal;
		Pitch = Math.Clamp( Pitch + d.pitch, -88, 88 );
	}

	public static Room RoomAt( Vector3 p )
	{
		foreach ( var room in Scene.All<Room>() )
			if ( room.Contains( p ) ) return room;
		return null;
	}

	/// <summary>The show in a room (its RoomShow), or an invalid reference.</summary>
	static RoomShow ShowOf( Room room ) => room.IsValid() ? room.GetComponent<RoomShow>() : null;

	void Collide( Room room, RoomShow show, float h )
	{
		var at = Feet + Up * h;
		var to = at;
		var then = at;
		bool solids = show.IsValid();
		for ( int k = 0; k < 2; k++ )
		{
			var pushed = room.Push( at, Radius, k == 0 ? 0 : -Time.Delta );
			if ( solids ) pushed = show.Solid( pushed, Radius );
			if ( k == 1 ) then = pushed;
			else if ( (pushed - at).Length < 1e-3f ) return;
			else to = pushed;
		}
		var n = (to - at).Normal;
		var wall = (to - then) / Time.Delta;
		Feet += to - at;
		float into = (Velocity - wall).Dot( n );
		Velocity -= n * MathF.Min( into, 0 );
		if ( n.Dot( Up ) > 0.6f ) Grounded = true;
	}

	Vector3 WallHit( Room room, Vector3 from, Vector3 dir )
	{
		float t = 1e9f;
		for ( int f = 0; f < 6; f++ )
		{
			float along = dir.Dot( Room.Faces[f] );
			if ( along > 1e-3f ) t = MathF.Min( t, (Room.Half - (from - room.WorldPosition).Dot( Room.Faces[f] )) / along );
		}
		return from + dir * t - room.WorldPosition;
	}

	void Spectate()
	{
		Spectating = !Spectating;
		SpectatorAt = Feet + Up * EyeHeight;
		var f = Aim.Forward;
		SpectatorLook = new Angles( -MathF.Asin( f.z ).RadianToDegree(), MathF.Atan2( f.y, f.x ).RadianToDegree(), 0 );
	}

	// ---- the camera ---------------------------------------------------------------------------------------------------

	protected override void OnUpdate()
	{
		if ( !IsLocal || !Alive ) return;
		Report();
		if ( Dead ) { DeathCamera(); return; }
		if ( Spectating )
		{
			SpectatorLook += Input.LookDelta;
			SpectatorLook = SpectatorLook.WithPitch( SpectatorLook.pitch.Clamp( -89, 89 ) );
			Camera.Set( SpectatorAt, SpectatorLook.ToRotation(), FieldOfView, 1, 30000 );
			return;
		}
		if ( !Autopilot && !Guide ) Look( Input.LookDelta );
		var eye = Vector3.Lerp( PrevFeet, Feet, Time.TickAlpha ) + Up * EyeHeight;
		// a light head bob with the footsteps (up twice a stride, a little sway once), none in the air or the water
		float speed = (Velocity - Up * Velocity.Dot( Up )).Length;
		BobAmp = BobAmp.LerpTo( Grounded && !Swimming ? MathX.Clamp( speed / 270, 0, 1 ) : 0, 1 - MathF.Exp( -8 * Time.Delta ) );
		float phase = StepPhase * MathF.PI;
		eye += Up * (BobAmp * 1.0f * (MathF.Cos( 2 * phase ) - 1) * 0.5f) + Body.Right * (BobAmp * 0.5f * MathF.Sin( phase ));
		// landing: one soft dip, deeper the harder the fall
		float landed = Time.Now - LandAt;
		if ( landed < 0.4f ) eye -= Up * LandHard * 7 * MathF.Sin( MathF.Min( landed * 8, MathF.PI ) );
		// afloat: the swell lifts and drops the eye
		if ( Swimming ) eye += Up * 1.6f * MathF.Sin( Time.Now * 1.7f );
		Camera.Set( eye, Aim, FieldOfView, 1, 30000 );
	}

	/// <summary>
	/// The lab report: one screen, in the subtitles' instrument style (mono, a cold accent), a row per chamber: the time it
	/// took, the deaths, and CLEAN (under par, no deaths, no hint past the nudge) / ASSISTED (skipped) / SOLVED / NOT REACHED.
	/// Signed by June, not "Observation".
	/// </summary>
	void Report()
	{
		if ( !ReportShown ) { ReportAt = -100; return; }
		if ( ReportAt < 0 ) ReportAt = Time.Now;
		float a = MathX.SmoothStep( 0, 1.5f, Time.Now - ReportAt );
		var ink = new Color( 0.95f, 0.97f, 0.94f, 1 );
		var accent = new Color( 0.45f, 0.95f, 0.85f, 1 );
		var warm = new Color( 1, 0.84f, 0.66f, 1 );
		var mono = UiStyle.Text with { FontSize = 26, FontColor = ink, TextAlign = TextAlign.TopLeft, LetterSpacing = 0.5f, Opacity = a };
		mono.Font = Ui.Font( "fonts/RobotoMono-Medium.ttf" );
		Ui.Begin();
		var screen = Ui.Screen;
		float w = 860, h = 560;
		float x0 = screen.Width / 2 - w / 2, y0 = screen.Height / 2 - h / 2;
		var box = new Rect( x0, y0, w, h );
		Ui.Fill( box, new Color( 0.02f, 0.03f, 0.03f, 0.82f * a ), 6 );
		Ui.Outline( box, accent with { a = 0.6f * a }, 1.5f, 6 );
		Ui.Text( new Rect( x0 + 40, y0 + 28, w - 80, 34 ), "LAB REPORT  -  SUBJECT 4117", mono with { FontSize = 22, LetterSpacing = 2, FontColor = accent } );
		Ui.Text( new Rect( x0 + 40, y0 + 62, w - 80, 26 ), "CHAMBER      TIME     DEATHS   RESULT", mono with { FontSize = 18, LetterSpacing = 1.5f, FontColor = accent with { a = 0.7f } } );
		float total = 0;
		int deaths = 0, clean = 0;
		for ( int n = 1; n <= 9; n++ )
		{
			float t = 0;
			int d = 0;
			string result = "NOT REACHED";
			foreach ( var show in Scene.All<RoomShow>() )
			{
				if ( show.Room.Number != n ) continue;
				t = show.SolveTime;
				d = show.Deaths;
				result = !show.Solved ? (show.Deaths > 0 || show.Occupied || show.SolveTime > 0 ? "OPEN" : "NOT REACHED") : show.Skipped ? "ASSISTED" : show.Clean ? "CLEAN" : "SOLVED";
				if ( show.Clean ) clean++;
			}
			total += t;
			deaths += d;
			float y = y0 + 96 + (n - 1) * 40;
			var row = mono with { FontColor = result == "CLEAN" ? accent : result == "ASSISTED" ? warm : ink };
			Ui.Text( new Rect( x0 + 40, y, w - 80, 36 ), $"  {n:D2}       {Format.Time( t )}      {d,2}     {result}", row );
		}
		Ui.Text( new Rect( x0 + 40, y0 + h - 104, w - 80, 30 ), $"TOTAL  {Format.Time( total )}   DEATHS {deaths}   CLEAN {clean} OF 9", mono with { FontSize = 22 } );
		Ui.Text( new Rect( x0 + 40, y0 + h - 62, w - 80, 34 ), "Signed:  June Hale", mono with { FontSize = 26, FontColor = warm, LetterSpacing = 0 } );
		Ui.End();
	}

	/// <summary>Out of his head: the camera rises and follows the body (kept in frame) as it falls, until the fade.</summary>
	void DeathCamera()
	{
		float t = Time.Now - DiedAt;
		var body = Ragdolled ? WorldPosition : Feet;   // the instance follows the ragdoll (its root, its lowest part)
		var focus = body + Vector3.Up * 18;
		// out of the head, then a slow chase: about 95 in from the body on the side the eye was, and above it
		var away = (DeathEye - focus).WithZ( 0 );
		away = away.Length > 1 ? away.Normal : -DeathAim.Forward.WithZ( 0 ).Normal;
		float lift = MathX.SmoothStep( 0, 1.1f, t );
		var pos = Vector3.Lerp( DeathEye, focus + away * 95 + Vector3.Up * 58, lift );
		var room = RoomAt( focus );
		if ( room.IsValid() ) pos = room.Push( pos, 10, 0 );
		var at = Rotation.LookAt( (focus - pos).Normal );
		Camera.Set( pos, Rotation.Slerp( DeathAim, at, MathX.SmoothStep( 0, 0.7f, t ) ), FieldOfView, 1, 30000 );
	}

	// ---- drawing and sound --------------------------------------------------------------------------------------------

	[Draw]
	VertexOutput Wear( in SkinnedVertex v )
	{
		var o = Render.Project( v.Position );
		o.Uv = new Vector2( (v.Position - WorldPosition).Dot( WorldRotation.Up ), Terry.Part( v.Index ) );
		return o;
	}

	/// <summary>Terry: only his body after a death is drawn (while he lives there is no body; the pose is kept for the ragdoll).</summary>
	[Draw]
	Color Skin( in Surface s )
	{
		if ( !Dead ) Render.Discard();
		return Lighting.Standard( Terry.Dress( s, s.Uv.y, s.Uv.x ) );
	}

	/// <summary>
	/// A death: the world drains of colour and a vignette closes in over the ragdoll shot, down to black by the respawn.
	/// The respawn: the view opens from black at the hatch (the vignette widening), with no flash.
	/// </summary>
	[Draw( After = Stage.Lighting )]
	Color Fade( in ScreenPixel px )
	{
		if ( !IsLocal ) return px.Color;
		var col = px.Color;
		float r = (px.Uv - 0.5f).Length;
		if ( Dead )
		{
			float t = Time.Now - DiedAt;
			float grey = col.r * 0.3f + col.g * 0.59f + col.b * 0.11f;
			col = Color.Lerp( col, new Color( grey * 1.05f, grey * 0.9f, grey * 0.85f ), MathX.SmoothStep( 0, 1.2f, t ) * 0.8f );   // drained of colour
			col *= 1 - 0.35f * MathX.SmoothStep( 0.2f, 1.6f, t );                                                                     // and darker
			col += new Color( 0.5f, 0.06f, 0.03f ) * MathF.Exp( -t * 9 ) * 0.25f;          // the moment of it, a red tinge
			float close = MathX.SmoothStep( 0.3f, DeadTime - 0.1f, t );                      // 0 → 1 over the shot
			float edge = MathX.Lerp( 0.95f, 0.0f, close );                                     // where the dark starts
			col *= 1 - MathX.SmoothStep( edge, edge + 0.35f, r );
			return col * (1 - MathX.SmoothStep( DeadTime - 0.45f, DeadTime - 0.05f, t ));
		}
		float back = Time.Now - RespawnedAt;
		if ( back >= 0 && back < 1.1f )
		{
			float open = MathX.SmoothStep( 0, 1.1f, back );
			col *= MathX.SmoothStep( 0, 0.6f, back );   // the revive fades in over 0.6 s (with Sfx.Reset)
			col *= 1 - MathX.SmoothStep( MathX.Lerp( 0.05f, 0.9f, open ), MathX.Lerp( 0.4f, 1.3f, open ), r );
		}
		return col;
	}
}
