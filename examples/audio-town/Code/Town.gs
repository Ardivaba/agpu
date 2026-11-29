/// <summary>
/// The visitor: a first-person walker through the town (mouse looks, WASD walks, Shift runs, Ctrl crouches, Space
/// jumps; stairs and porches are stepped up, slopes followed), their own sounds (footsteps by what they stand on, a
/// clap, a shout, a whistle, a can thrown), E on the door or thing in front of them, the comparison keys (acoustics on /
/// off, quality, re-finishing a room), the guided tour and the HUD. One instance, on the Player GameObject with its
/// capsule body; doors, switches and the cans read it.
/// </summary>
[Title( "Audio Town Visitor" ), Category( "Audio Town" ), Icon( "directions_walk" )]
public sealed class Town : GpuComponent
{
	[Property, Range( 20, 400 )] public float WalkSpeed { get; set; } = 72;      // inches a second (1.8 m/s)
	[Property, Range( 20, 800 )] public float RunSpeed { get; set; } = 175;      // 4.4 m/s
	[Property, Range( 10, 200 )] public float CrouchSpeed { get; set; } = 36;
	[Property, Range( 40, 90 )] public float StandHeight { get; set; } = 64;     // eyes above the feet (1.63 m)
	[Property, Range( 20, 60 )] public float CrouchHeight { get; set; } = 36;
	[Property, Range( 0, 600 )] public float JumpSpeed { get; set; } = 215;
	[Property, Range( 0, 2000 )] public float Gravity { get; set; } = 800;
	[Property, Range( 0, 30 )] public float StepHeight { get; set; } = 18;
	[Property, Range( 40, 110 )] public float FieldOfView { get; set; } = 78;
	[Property] public float StartYaw { get; set; } = 0;
	/// <summary>Start in the guided tour (recordings; T starts and stops it).</summary>
	[Property] public int StartTour { get; set; } = 0;
	/// <summary>How much faster the tour walks between stops (stops, sounds and captions keep their time).</summary>
	[Property] public float TourWalkSpeed { get; set; } = 2.5f;
	/// <summary>Start with the HUD's controls folded (recordings).</summary>
	[Property] public int Compact { get; set; } = 0;
	/// <summary>1: start with the HUD, the signs and the tour's captions shown (Tab toggles them). 0: just the town.</summary>
	[Property] public int Labels { get; set; } = 0;
	[Property] public int Balls { get; set; } = 6;

	// the walker
	[State] public Vector3 Feet;
	[State] public Vector3 PrevFeet;
	[State] public Angles Eye;
	[State] public Vector3 Velocity;
	[State] public Vector3 Motion;        // how the feet actually moved this tick (walking or touring), inches a second
	[State] public float Height;
	[State] public float Rise;
	[State] public int Grounded;
	[State] public float Airborne;        // seconds since last on the ground (coyote time)
	[State] public float JumpAsked;       // seconds since Space (jump buffer)
	[State] public float Fall;            // the speed the last landing came down at
	[State] public float Placed;          // Clock when last put somewhere (start, [ ], the tour's end): no landing sound
	[State] public float Dip;             // the landing's knee bend, inches
	[State] public float DipSpeed;
	[State] public Vector3 Spawn;
	[State] public float Stride;          // inches walked since the last footstep
	[State] public float Phase;           // the walk cycle, for the head's bob (0..2 a left and a right step)
	[State] public int Steps;
	[State] public int Running;
	[State] public int Underfoot;         // the acoustic material of what the feet stand on now
	[State] public int Creaky;            // ... and whether its boards creak
	// where the visitor is
	[State] public int Room;
	[State] public float RoomSince;
	[State] public float Clock;
	// the comparison
	[State] public int Simulate;          // 1 the acoustic simulation, 0 free field (A/B)
	[State] public int QualityAsked;
	[State, Size( 32 )] public int[] Cycle;   // per place: 0 as built, 1.. Places.CycleName
	[State] public int Spot;
	// what doors, switches and cans read
	[State] public int UseCount;          // E presses: UseKind 1 door / 2 switch number UseIndex acts
	[State] public int UseKind, UseIndex;
	[State] public float UseTime;
	[State] public int DoorCount;         // the tour's door commands: door DoorIndex opens (DoorOpen 1) or shuts
	[State] public int DoorIndex;
	[State] public int DoorOpen;
	[State] public int Thrown;            // cans thrown: can (Thrown - 1) % Balls takes off when this changes
	[State] public Vector3 ThrowFrom, ThrowVelocity;
	// the tour
	[State] public int Tour;
	[State] public float TourClock;
	[State] public int TourNext;
	[State] public Vector3 TourEye;
	[State] public float TourYaw, TourPitch;
	[State] public int Caption;
	[State] public float CaptionAt;
	// the air and the HUD
	[State] public float Wind;
	[State] public int Said;
	[State] public float SaidAt;
	[Local] public float FrameMs;
	[Local] public int HideHud;
	[Local] public int ShowKeys;
	[Local] public int Near;              // what E would act on: 1 door, 2 switch (for the prompt)
	[Local] public int NearIndex;

	public const int QueryGround = 40;
	public const int ProbeSlot = 23;
	public const int WindSlot = 22;
	static readonly string[] Verbs = { "open", "close", "play", "stop", "switch on", "switch off", "start", "ring", "work", "use" };
	static readonly string[] QualityName = { "low", "medium", "high", "ultra" };
	const float SlopeLimit = 0.64f;
	const float FollowRate = 15f;

	protected override void OnStart()
	{
		Feet = WorldPosition;
		PrevFeet = Feet;
		Spawn = Feet;
		Eye = new Angles( 0, StartYaw, 0 );
		Height = StandHeight;
		Simulate = 1;
		QualityAsked = 1;
		Tour = StartTour;
		Spot = Places.Outdoors;
		Room = Places.Outdoors;
		Underfoot = Places.Floor[Places.Outdoors];
		SaidAt = -100;
		CaptionAt = -100;
		ShowKeys = Compact != 0 ? 0 : 1;
		HideHud = Labels != 0 ? 0 : 1;
	}

	// ------------------------------------------------------------------ what other components ask
	/// <summary>A place's floor / wall material now (after M).</summary>
	public int FloorOf( int room ) => Cycle[room] > 0 ? Places.CycleAcoustic[Cycle[room]] : Places.Floor[room];
	public int WallOf( int room ) => Cycle[room] > 0 ? Places.CycleAcoustic[Cycle[room]] : Places.Main[room];
	/// <summary>What a Surface sounds like now: its own material, or the place's finish after M.</summary>
	public int MaterialOf( Surface s ) => Cycle[s.Room] > 0 && Places.Cyclable[s.Room] != 0 ? Places.CycleAcoustic[Cycle[s.Room]] : s.Acoustic;

	public Vector3 EyePosition => Tour != 0 ? TourEye : Feet + Vector3.Up * Height;
	float LookYaw => Tour != 0 ? TourYaw : Eye.yaw;
	float LookPitch => Tour != 0 ? TourPitch : Eye.pitch;

	// ------------------------------------------------------------------ the visitor's sounds
	// From about a metre in front (an arm's length for the clap): right at the ears the direct sound is 20-30 dB over
	// the room's answer and the room is hardly heard; a metre out it is about what you hear of your own voice.
	Vector3 Front( float down ) => EyePosition + Rotation.FromYaw( LookYaw ).Forward * 34 + Vector3.Down * down;
	void Clap()
	{
		uint roll = Random.Hash( (uint)Time.Tick, 11u );
		Sound.PlayAt( Sfx.Clap + (int)( roll % (uint)Sfx.ClapCount ), Front( 14 ), 1.0f, 0.96f + 0.08f * Random.Float( Random.Hash( roll, 2u ) ), 6000 );
		Said = 1; SaidAt = Clock;
	}
	void Shout()
	{
		uint roll = Random.Hash( (uint)Time.Tick, 12u );
		Sound.PlayAt( Sfx.Shout + (int)( roll % (uint)Sfx.ShoutCount ), Front( 4 ), 1.0f, 1, 8000 );
		Said = 2; SaidAt = Clock;
	}
	void Whistle()
	{
		uint roll = Random.Hash( (uint)Time.Tick, 13u );
		Sound.PlayAt( Sfx.Whistle + (int)( roll % (uint)Sfx.WhistleCount ), Front( 4 ), 0.9f, 1, 7000 );
		Said = 3; SaidAt = Clock;
	}
	void Throw()
	{
		var look = new Angles( LookPitch, LookYaw, 0 ).ToRotation();
		ThrowFrom = EyePosition + look.Forward * 18 + Vector3.Down * 6;
		ThrowVelocity = look.Forward * 480 + Vector3.Up * 80;
		Thrown++;
		Said = 4; SaidAt = Clock;
	}

	/// <summary>The step sounds of an acoustic material: 0 hard (stone, concrete, brick, plaster, asphalt), 1 wood,
	/// 2 soft (carpet, rugs, fabric), 3 tile and glass, 4 metal, 5 grass, 6 gravel, 7 dirt and sand (Places.MaterialKind, by name).</summary>
	public static int Kind( int m ) => Places.MaterialKind[MathX.Clamp( m, 0, Places.Materials - 1 )];
	static int StepFirst( int k ) => k == 1 ? Sfx.StepWood : k == 2 ? Sfx.StepSoft : k == 3 ? Sfx.StepTile : k == 4 ? Sfx.StepMetal
		: k == 5 ? Sfx.StepGrass : k == 6 ? Sfx.StepGravel : k == 7 ? Sfx.StepDirt : Sfx.StepStone;
	static int StepCount( int k ) => k == 1 ? Sfx.StepWoodCount : k == 2 ? Sfx.StepSoftCount : k == 3 ? Sfx.StepTileCount : k == 4 ? Sfx.StepMetalCount
		: k == 5 ? Sfx.StepGrassCount : k == 6 ? Sfx.StepGravelCount : k == 7 ? Sfx.StepDirtCount : Sfx.StepStoneCount;

	void Footstep( Vector3 feet, float loud )
	{
		int k = Kind( Underfoot );
		uint roll = Random.Hash( (uint)Steps, 5u );
		Steps++;
		var side = Rotation.FromYaw( LookYaw ).Left * ( Steps % 2 == 0 ? 5f : -5f );
		Sound.PlayAt( StepFirst( k ) + (int)( roll % (uint)Math.Max( StepCount( k ), 1 ) ), feet + side + Vector3.Up * 2, loud,
			0.94f + 0.12f * Random.Float( Random.Hash( roll, 1u ) ), 2400 );
		// a loose board now and then
		if ( Creaky != 0 && Random.Float( Random.Hash( roll, 9u ) ) < 0.4f )
			Sound.PlayAt( Sfx.Creak + (int)( Random.Hash( roll, 4u ) % (uint)Sfx.CreakCount ), feet + side, loud * 0.9f, 0.9f + 0.2f * Random.Float( Random.Hash( roll, 6u ) ), 2400 );
	}

	void Land( float loud )
	{
		uint roll = Random.Hash( (uint)Steps, 7u );
		Sound.PlayAt( Sfx.Land + (int)( roll % (uint)Sfx.LandCount ), Feet + Vector3.Up * 2, loud, 0.95f + 0.1f * Random.Float( roll ), 2400 );
		if ( Kind( Underfoot ) != 0 ) Footstep( Feet, loud * 0.7f );   // and what it landed on
	}

	/// <summary>What the ground ray hit, as an acoustic material: its Surface if it has one, else the place's floor.</summary>
	void ReadGround()
	{
		var ground = Physics.Result( (uint)QueryGround );
		int m = FloorOf( Room );
		if ( ground.Hit && ground.Body.IsValid() )
		{
			var s = ground.Body.GameObject.Get<Surface>();
			if ( s.IsValid() ) { m = MaterialOf( s ); Creaky = s.Creaky; }
			else Creaky = 0;
		}
		Underfoot = m;
	}

	// ------------------------------------------------------------------ comparison
	void SetSimulate( int on )
	{
		Simulate = on;
		Acoustics.SetEnabled( on != 0 );
		Said = on != 0 ? 5 : 6; SaidAt = Clock;
	}
	void SetQuality( int q )
	{
		QualityAsked = q;
		Acoustics.SetQuality( q );
		Said = 7; SaidAt = Clock;
	}
	/// <summary>M: the place you stand in is re-finished: the next of its finishes and back to as built, for what sound
	/// hears (Acoustics.SetMaterial, the same frame) and what you see (the render material).</summary>
	void CycleRoom( int room )
	{
		if ( Places.Cyclable[room] == 0 ) { Said = 9; SaidAt = Clock; return; }
		int k = ( Cycle[room] + 1 ) % Places.Cycles;
		Cycle[room] = k;
		foreach ( var s in Scene.All<Surface>() )
		{
			if ( s.Room != room ) continue;
			Acoustics.SetMaterial( s.GameObject, k == 0 ? s.Acoustic : Places.CycleAcoustic[k] );
			if ( s.Look >= 0 )
			{
				// the liners are invisible proxies inside the Synty walls: re-finished, they show as the new surface
				s.GameObject.RenderMaterial = k == 0 ? s.Look : Places.CycleLook[k];
				s.GameObject.Visible = k != 0;
			}
		}
		Said = 8; SaidAt = Clock;
	}
	void Teleport( int room )
	{
		Spot = room;
		var p = new Vector3( Places.Spot[room * 3], Places.Spot[room * 3 + 1], Places.Spot[room * 3 + 2] );
		Feet = p; PrevFeet = p;
		Velocity = Vector3.Zero; Rise = 0; Grounded = 0;
		Eye = new Angles( 0, Places.SpotYaw[room], 0 );
		Placed = Clock;
		if ( Rigidbody.IsValid() ) { Rigidbody.SetTransform( p, Rotation.Identity ); Rigidbody.SetVelocity( Vector3.Zero, Vector3.Zero ); }
		Look( p, 0 );
	}

	/// <summary>The door or switch E would act on: the nearest within its reach that is roughly in front.</summary>
	void Aim( out int kind, out int index )
	{
		kind = 0; index = 0;
		float best = 1e9f;
		var eye = EyePosition;
		var fwd = Rotation.FromYaw( LookYaw ).Forward;
		foreach ( var d in Scene.All<Door>() )
		{
			var to = d.Handle() - eye;
			float flat = to.WithZ( 0 ).Length;
			if ( flat > d.Reach || MathF.Abs( to.z ) > 110 ) continue;
			if ( flat > 30 && to.WithZ( 0 ).Normal.Dot( fwd ) < 0.35f ) continue;   // in front, unless standing in it
			float score = flat * ( 1.6f - to.WithZ( 0 ).Normal.Dot( fwd ) );
			if ( score < best ) { best = score; kind = 1; index = d.Index; }
		}
		foreach ( var s in Scene.All<Switch>() )
		{
			var to = s.WorldPosition - eye;
			float flat = to.WithZ( 0 ).Length;
			if ( flat > s.Reach || MathF.Abs( to.z ) > 140 ) continue;
			if ( flat > 30 && to.WithZ( 0 ).Normal.Dot( fwd ) < 0.35f ) continue;
			float score = flat * ( 1.6f - to.WithZ( 0 ).Normal.Dot( fwd ) ) * 0.9f;
			if ( score < best ) { best = score; kind = 2; index = s.Index; }
		}
	}
	void Use( int kind, int index )
	{
		if ( kind == 0 ) return;
		UseKind = kind; UseIndex = index; UseCount++; UseTime = Clock;
	}

	// ------------------------------------------------------------------ every tick
	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		Clock += dt;
		var keys = Players.Input( Players.Local );

		if ( keys.KeyPressed( Keys.R ) ) SetSimulate( 1 - Simulate );      // R: acoustics on / off (the player keeps O, P and N)
		for ( int q = 0; q < 4; q++ ) if ( keys.KeyPressed( 49 + q ) ) SetQuality( q );     // 1..4
		if ( keys.KeyPressed( Keys.M ) ) CycleRoom( Room );
		if ( keys.KeyPressed( Keys.T ) ) { Tour = 1 - Tour; TourClock = 0; TourNext = 0; if ( Tour == 0 ) EndTour(); }
		if ( keys.KeyPressed( 221 ) && Tour == 0 ) Teleport( ( Spot + 1 ) % Places.Rooms );                    // ]
		if ( keys.KeyPressed( 219 ) && Tour == 0 ) Teleport( ( Spot + Places.Rooms - 1 ) % Places.Rooms );     // [
		if ( keys.KeyPressed( Keys.F ) ) Clap();
		if ( keys.KeyPressed( Keys.G ) ) Shout();
		if ( keys.KeyPressed( Keys.H ) ) Whistle();
		if ( keys.KeyPressed( Keys.B ) || keys.KeyPressed( Keys.MouseLeft ) ) Throw();
		if ( keys.KeyPressed( Keys.E ) ) { Aim( out int k, out int i ); Use( k, i ); }

		// a near-silent source at the ears (-70 dB): the visitor's own one-shots start with the room as heard here
		// instead of playing dry until their own results arrive (the renderer lends a new one-shot the nearest source's)
		if ( Clock - dt <= 0 || MathF.Floor( Clock ) != MathF.Floor( Clock - dt ) ) Sound.SetSource( ProbeSlot, 0, 0, 1, true, 255 );
		Sound.Loop( ProbeSlot, Sfx.Vent, EyePosition + Vector3.Down * 16, 0.0003f, 1, 600 );

		if ( Tour != 0 ) { RunTour( dt ); return; }
		Walk( dt );
	}

	void EndTour()
	{
		var feet = TourEye - Vector3.Up * StandHeight;
		Feet = feet; PrevFeet = feet; Height = StandHeight;
		Eye = new Angles( TourPitch, TourYaw, 0 );
		Placed = Clock;
		Velocity = Vector3.Zero; Rise = 0; Grounded = 0;
		if ( Rigidbody.IsValid() ) { Rigidbody.SetTransform( feet, Rotation.Identity ); Rigidbody.SetVelocity( Vector3.Zero, Vector3.Zero ); }
		Look( feet, 0 );
	}

	void Walk( float dt )
	{
		bool solid = Rigidbody.IsValid();
		var facing = Rotation.FromYaw( Eye.yaw );
		var move2 = Input.AnalogMove;
		var wish = facing.Forward * move2.x + facing.Left * move2.y;
		if ( wish.Length > 1f ) wish = wish.Normal;
		bool crouch = Input.Down( "Duck" );
		bool run = !crouch && Input.Down( "Run" ) && move2.x > 0.1f;
		Running = run ? 1 : 0;
		var speed = crouch ? CrouchSpeed : run ? RunSpeed : WalkSpeed;
		// quick to start and stop on the ground, a little steering in the air
		float grip = Grounded == 1 ? ( wish.Length > 0.1f ? 10f : 14f ) : 2.2f;
		Velocity = Vector3.Lerp( wish * speed, Velocity, MathF.Exp( -grip * dt ) ).WithZ( 0 );
		Height = MathX.Lerp( Height, crouch ? CrouchHeight : StandHeight, 1 - MathF.Exp( -10f * dt ) );
		if ( Input.Pressed( "Jump" ) ) JumpAsked = 0; else JumpAsked += dt;

		PrevFeet = Feet;
		if ( solid ) Feet = WorldPosition;
		if ( Feet.z < Spawn.z - 2000f ) { Teleport( Places.Outdoors ); return; }

		var ground = Physics.Result( (uint)QueryGround );
		bool walkable = solid ? ground.Hit && ground.Normal.z >= SlopeLimit : true;
		var slope = solid && walkable ? ground.Normal : Vector3.Up;
		float above = Feet.z - ( solid ? ground.HitPosition.z : Spawn.z );
		if ( solid && Grounded == 0 ) Rise = Rigidbody.Velocity.z;
		ReadGround();

		float climb;
		bool canJump = Grounded == 1 || Airborne < 0.12f;   // a moment after walking off an edge still counts
		if ( canJump && JumpAsked < 0.12f && Rise <= 0 && !crouch ) { Grounded = 0; Rise = JumpSpeed; Airborne = 1; JumpAsked = 1; Footstep( Feet, 0.35f ); }
		else if ( Grounded == 1 && ( !walkable || above > StepHeight ) ) { Grounded = 0; Rise = 0; }
		if ( Grounded == 0 )
		{
			Airborne += dt;
			Rise -= Gravity * dt;
			if ( walkable && Rise <= 0 && above + Rise * dt <= 0 )
			{
				Grounded = 1;
				Fall = -Rise;
				// the knees take it: a dip as deep as the fall was hard, and the landing's sound as loud
				DipSpeed -= MathX.Clamp( Fall * 0.06f, 0, 26 );
				if ( Fall > 120 && Clock - Placed > 0.6f ) Land( MathX.Clamp( Fall / 520, 0.3f, 0.85f ) );
				Stride = 0;
			}
		}
		if ( Grounded == 1 )
		{
			Airborne = 0;
			Rise = 0;
			var going = solid ? Rigidbody.Velocity : Velocity;
			climb = -( slope.x * going.x + slope.y * going.y ) / slope.z - above * FollowRate;
		}
		else climb = Rise;

		var move = Velocity;
		if ( solid )
			foreach ( var c in Physics.Contacts( Rigidbody ) )
			{
				var n = c.Contact.Normal;
				if ( MathF.Abs( n.z ) > 0.98f ) continue;
				var w = n.WithZ( 0 ).Normal;
				float into = move.Dot( w );
				if ( into > 0 ) move -= w * into;
			}
		move += Vector3.Up * climb;
		if ( solid ) { Rigidbody.SetVelocity( move, Vector3.Zero ); Look( Feet + move * dt, Rise ); }
		else Feet += move * dt;

		Motion = ( Feet - PrevFeet ) / MathF.Max( dt, 0.0001f );

		// the knee spring
		DipSpeed += ( -Dip * 90f - DipSpeed * 14f ) * dt;
		Dip += DipSpeed * dt;

		// footsteps: one a stride, the head bobbing with them; louder running, softer crouching
		if ( Grounded == 1 )
		{
			float moved = ( Feet - PrevFeet ).WithZ( 0 ).Length;
			float flat = Velocity.Length;
			float stride = crouch ? 22 : run ? 46 : 31;
			Stride += moved;
			Phase += moved / stride;
			if ( Phase >= 2 ) Phase -= 2;
			if ( Stride >= stride && flat > 10 )
			{
				Stride = 0;
				Footstep( Feet, crouch ? 0.3f : run ? 0.85f : 0.62f );
			}
			if ( flat < 5 ) Phase = MathX.Lerp( Phase, MathF.Round( Phase ), 1 - MathF.Exp( -6f * dt ) );
		}
		Where( Feet + Vector3.Up * Height );
	}

	void Look( Vector3 feet, float rise )
	{
		float top = StepHeight + 12f;
		Physics.RaycastAt( (uint)QueryGround, feet + Vector3.Up * top, Vector3.Down, top + StepHeight + 8f + MathF.Max( -rise, 0 ) * Time.Delta * 2f, Rigidbody );
	}

	void Where( Vector3 eye )
	{
		int r = Places.RoomAt( eye );
		if ( r != Room ) { Room = r; RoomSince = Clock; }
	}

	// ------------------------------------------------------------------ the tour
	void RunTour( float dt )
	{
		float before = TourClock;
		// walks between stops can run faster (TourWalkSpeed): a key span in which the camera moves is a walk
		{
			int w = 0;
			for ( int i = 0; i < Route.Keys - 1; i++ ) if ( Route.KeyTime[i + 1] <= TourClock ) w = i + 1;
			int w2 = Math.Min( w + 1, Route.Keys - 1 );
			var wa = new Vector3( Route.KeyEye[w * 3], Route.KeyEye[w * 3 + 1], Route.KeyEye[w * 3 + 2] );
			var wb = new Vector3( Route.KeyEye[w2 * 3], Route.KeyEye[w2 * 3 + 1], Route.KeyEye[w2 * 3 + 2] );
			if ( TourWalkSpeed > 1 && ( wb - wa ).Length > 40 ) dt *= TourWalkSpeed;
		}
		TourClock += dt;
		float t = TourClock;
		int k = 0;
		for ( int i = 0; i < Route.Keys - 1; i++ ) if ( Route.KeyTime[i + 1] <= t ) k = i + 1;
		int k2 = Math.Min( k + 1, Route.Keys - 1 );
		float span = MathF.Max( Route.KeyTime[k2] - Route.KeyTime[k], 0.001f );
		float u = MathX.Clamp( ( t - Route.KeyTime[k] ) / span, 0, 1 );
		var a = new Vector3( Route.KeyEye[k * 3], Route.KeyEye[k * 3 + 1], Route.KeyEye[k * 3 + 2] );
		var b = new Vector3( Route.KeyEye[k2 * 3], Route.KeyEye[k2 * 3 + 1], Route.KeyEye[k2 * 3 + 2] );
		var target = Vector3.Lerp( a, b, u );
		float ease = MathX.SmoothStep( 0, 1, MathX.Clamp( u * 1.6f, 0, 1 ) );
		float dy = Route.KeyYaw[k2] - Route.KeyYaw[k];
		dy = dy - 360 * MathF.Floor( ( dy + 180 ) / 360 );
		float yaw = Route.KeyYaw[k] + dy * ease;
		float pitch = MathX.Lerp( Route.KeyPitch[k], Route.KeyPitch[k2], ease );
		var prev = TourEye;
		if ( before <= 0 ) { prev = target; TourEye = target; TourYaw = yaw; TourPitch = pitch; }
		TourEye = Vector3.Lerp( target, TourEye, MathF.Exp( -6f * dt ) );
		float dyaw = yaw - TourYaw;
		dyaw = dyaw - 360 * MathF.Floor( ( dyaw + 180 ) / 360 );
		TourYaw += dyaw * ( 1 - MathF.Exp( -5f * dt ) );
		TourPitch = MathX.Lerp( pitch, TourPitch, MathF.Exp( -5f * dt ) );
		var feet = TourEye - Vector3.Up * StandHeight;
		if ( Rigidbody.IsValid() ) { Rigidbody.SetTransform( feet, Rotation.Identity ); Rigidbody.SetVelocity( Vector3.Zero, Vector3.Zero ); }
		Feet = feet; PrevFeet = feet;
		Look( feet, 0 );
		ReadGround();
		Where( TourEye );

		Motion = ( TourEye - prev ) / MathF.Max( Time.Delta, 0.0001f );

		// footsteps and the bob from the camera's walk
		float moved = ( TourEye - prev ).WithZ( 0 ).Length;
		Stride += moved;
		Phase += moved / 31;
		if ( Phase >= 2 ) Phase -= 2;
		if ( Stride >= 31 && moved > 0.2f ) { Stride = 0; Footstep( feet, 0.62f ); }
		if ( moved < 0.1f ) Phase = MathX.Lerp( Phase, MathF.Round( Phase ), 1 - MathF.Exp( -6f * dt ) );

		for ( int e = 0; e < 4; e++ )
		{
			if ( TourNext >= Route.Events || Route.EventTime[TourNext] > t ) break;
			int kind = Route.EventKind[TourNext], arg = Route.EventArg[TourNext];
			TourNext++;
			if ( kind == Route.Clap ) Clap();
			if ( kind == Route.Shout ) Shout();
			if ( kind == Route.Whistle ) Whistle();
			if ( kind == Route.Door ) Use( 1, arg );
			if ( kind == Route.Open || kind == Route.Close ) { DoorIndex = arg; DoorOpen = kind == Route.Open ? 1 : 0; DoorCount++; }
			if ( kind == Route.Switch ) Use( 2, arg );
			if ( kind == Route.Cycle ) CycleRoom( Room );
			if ( kind == Route.Off ) SetSimulate( 0 );
			if ( kind == Route.On ) SetSimulate( 1 );
			if ( kind == Route.Throw ) Throw();
			if ( kind == Route.Quality ) SetQuality( arg );
			if ( kind == Route.Caption ) { Caption = arg; CaptionAt = Clock; }
			if ( kind == 0 ) { Tour = 0; EndTour(); break; }
		}
	}

	// ------------------------------------------------------------------ every frame: the camera and the HUD
	protected override void OnUpdate()
	{
		float bob = MathF.Sin( Phase * MathF.PI );                     // up at mid-stride, down on each footfall
		float sway = MathF.Sin( Phase * MathF.PI * 0.5f );              // a little side to side, once per two steps
		float amount = Tour != 0 ? 0.5f : MathX.Clamp( Velocity.Length / WalkSpeed, 0, 1.6f ) * ( Grounded == 1 ? 1 : 0 );
		if ( Tour == 0 )
		{
			Eye += Input.AnalogLook;
			Eye = Eye.WithPitch( Eye.pitch.Clamp( -86, 86 ) );
			var feet = Vector3.Lerp( PrevFeet, Feet, Time.TickAlpha );
			var right = Rotation.FromYaw( Eye.yaw ).Right;
			Camera.Main.WorldPosition = feet + Vector3.Up * ( Height + Dip + MathF.Abs( bob ) * 0.9f * amount - 0.45f * amount ) + right * sway * 0.35f * amount;
			Camera.Main.WorldRotation = new Angles( Eye.pitch, Eye.yaw, sway * 0.35f * amount ).ToRotation();
		}
		else
		{
			Camera.Main.WorldPosition = TourEye + Vector3.Up * ( MathF.Abs( bob ) * 0.6f * amount - 0.3f * amount );
			Camera.Main.WorldRotation = new Angles( TourPitch, TourYaw, 0 ).ToRotation();
		}
		Camera.Main.FieldOfView = MathX.Lerp( FieldOfView, FieldOfView + 5, Ui.Animate( 9001, Running, 4 ) );
		FrameMs = FrameMs <= 0 ? Time.FrameDelta * 1000 : MathX.Lerp( FrameMs, Time.FrameDelta * 1000, 0.05f );
		// no UI at all unless the scene asks for it (Labels 1: the HUD, signs and captions; Tab, F1)
		var keys = Players.Input( Players.Local );
		if ( Labels != 0 && keys.KeyPressed( Keys.Tab ) ) HideHud = 1 - HideHud;
		if ( Labels != 0 && keys.KeyPressed( 112 ) ) ShowKeys = 1 - ShowKeys;   // F1: the controls
		if ( Labels == 0 ) return;
		if ( Tour == 0 ) { Aim( out int nk, out int ni ); Near = nk; NearIndex = ni; } else Near = 0;

		if ( HideHud == 0 ) Signs();
		Ui.Begin();
		if ( HideHud == 0 ) Hud();
		if ( HideHud == 0 && Tour != 0 && Clock - CaptionAt < Route.CaptionSeconds[Caption] )
		{
			float life = Route.CaptionSeconds[Caption];
			float o = MathX.Clamp( ( Clock - CaptionAt ) * 2.5f, 0, 1 ) * MathX.Clamp( ( life - ( Clock - CaptionAt ) ) * 1.5f, 0, 1 );
			var card = Ui.Screen.Place( new Vector2( 0.5f, 0.84f ), new Vector2( 1180, 128 ) );
			Ui.Box( card, UiStyle.Panel with { Background = Ui.Hex( "#0b0c10b8" ), BorderRadius = 18, Opacity = o } );
			var inner = card.Shrink( 30, 14, 30, 12 );
			Ui.Text( inner.TakeTop( 54 ), Route.CaptionTitle[Caption], UiStyle.Text with { FontSize = 44, FontWeight = 0.85f, FontColor = Ui.Hex( "#ffe6b0" ), TextAlign = TextAlign.Center, Opacity = o } );
			Ui.Text( inner.SkipTop( 56 ), Route.CaptionLine[Caption], UiStyle.Text with { FontSize = 25, FontColor = Ui.Hex( "#f4f1ea" ), TextAlign = TextAlign.Center | TextAlign.Wrap, Opacity = o } );
		}
		Ui.End();
	}

	static Color Tint( int material )
	{
		int k = Kind( material );
		if ( material == 3 || material == 2 ) return Ui.Hex( "#e0c89a" );   // stone, brick
		if ( k == 1 ) return Ui.Hex( "#e09a55" );
		if ( k == 2 ) return Ui.Hex( "#e07a8a" );
		if ( k == 3 ) return Ui.Hex( "#9ad8ee" );
		if ( k == 4 ) return Ui.Hex( "#b4c2d0" );
		if ( k == 5 ) return Ui.Hex( "#9ad070" );
		if ( k == 6 || k == 7 ) return Ui.Hex( "#d8b880" );
		if ( material == 4 ) return Ui.Hex( "#f0e6d0" );
		return Ui.Hex( "#c8c8c8" );
	}

	/// <summary>A painted sign at each place's way in: its name and what it is made of.</summary>
	void Signs()
	{
		var eye = EyePosition;
		for ( int i = 0; i < Places.Rooms; i++ )
		{
			if ( Places.HasSign[i] == 0 ) continue;
			var p = new Vector3( Places.Sign[i * 3], Places.Sign[i * 3 + 1], Places.Sign[i * 3 + 2] );
			float d = ( p - eye ).Length;
			if ( d > 900 ) continue;
			float fade = MathX.Clamp( ( 900 - d ) / 200, 0, 1 );
			Ui.BeginWorld( p, Rotation.FromYaw( Places.SignYaw[i] + 180 ), new Vector2( 440, 112 ), 0.085f, i + 1 );
			var all = Ui.Screen;
			int m = WallOf( i );
			Ui.Box( all, UiStyle.Panel with { Background = Ui.Hex( "#2a1c12e6" ), GradientTo = Ui.Hex( "#1a120ce6" ), BorderRadius = 10, BorderColor = Tint( m ), BorderWidth = 3, Opacity = fade } );
			var inner = all.Shrink( 18, 10, 18, 10 );
			Ui.Text( inner.TakeTop( 52 ), Places.Name[i].ToUpper(), UiStyle.Text with { FontSize = 40, FontWeight = 0.85f, FontColor = Ui.Hex( "#fff2d8" ), Opacity = fade, LetterSpacing = 1.5f } );
			string made = Cycle[i] > 0 ? Places.CycleName[Cycle[i]] : Places.Made[i];
			Ui.Text( inner.SkipTop( 54 ).TakeTop( 34 ), $"{made}   {Places.Size[i]}", UiStyle.Text with { FontSize = 24, FontColor = Tint( m ), Opacity = fade } );
			Ui.End();
		}
	}

	void Hud()
	{
		var head = UiStyle.Text with { FontSize = 30, FontWeight = 0.85f, FontColor = Color.White };
		var small = UiStyle.Text with { FontSize = 19, FontColor = Ui.Hex( "#d6dbe4" ) };
		var keysStyle = small with { FontSize = 16, FontColor = Ui.Hex( "#aab6c8" ) };
		var panel = UiStyle.Panel with { Background = Ui.Hex( "#0d0f14c8" ), BorderRadius = 14, Padding = new Vector4( 20, 14, 20, 14 ) };
		bool keysShown = ShowKeys != 0 && Tour == 0;
		float h = 266 + ( keysShown ? 100 : 0 );

		Ui.BeginPanel( new Rect( 24, 18, 560, h ), panel, 5 );
		int m = WallOf( Room );
		Ui.Text( Ui.Next( 36 ), Places.Name[Room], head with { FontColor = Tint( m ) } );
		string made = Cycle[Room] > 0 ? $"{Places.CycleName[Cycle[Room]]} (M: as built, {Places.Made[Room]})" : Places.Made[Room];
		Ui.Text( Ui.Next( 22 ), $"{made}   {Places.Size[Room]}", small );
		Ui.Text( Ui.Next( 46 ), Places.Listen[Room], small with { FontSize = 17, TextAlign = TextAlign.Left | TextAlign.Wrap, FontColor = Ui.Hex( "#f0e4c4" ) } );
		bool on = Acoustics.Enabled;
		Ui.Text( Ui.Next( 26 ), on ? "ACOUSTICS ON  (R: off)" : "ACOUSTICS OFF: free field, no walls, no room  (R)",
			UiStyle.Text with { FontSize = 20, FontWeight = 0.85f, FontColor = on ? Ui.Hex( "#7dff9a" ) : Ui.Hex( "#ff7d6a" ) } );
		Ui.Text( Ui.Next( 22 ), $"Reverb here {Acoustics.ReverbTime:F2} s   low {Acoustics.ReverbTimeBand( 1 ):F2}  high {Acoustics.ReverbTimeBand( 6 ):F2}   underfoot: {Places.MaterialName[MathX.Clamp( Underfoot, 0, Places.Materials - 1 )]}", small with { FontSize = 16 } );
		Ui.Text( Ui.Next( 22 ), $"Quality {QualityName[MathX.Clamp( Acoustics.Quality, 0, 3 )]} (1-4)   {Acoustics.ActiveSources} sources   {FrameMs:F1} ms", small with { FontSize = 16, FontColor = Ui.Hex( "#ffd27a" ) } );
		if ( Tour != 0 ) Ui.Text( Ui.Next( 22 ), $"Guided tour  {TourClock:F0} / {Route.TourSeconds:F0} s   (T stops)", small with { FontColor = Ui.Hex( "#7fd0ff" ) } );
		else if ( Clock - SaidAt < 2.5f ) Ui.Text( Ui.Next( 22 ), Said == 1 ? "clap" : Said == 2 ? "shout" : Said == 3 ? "whistle" : Said == 4 ? "can thrown"
			: Said == 5 ? "acoustics on" : Said == 6 ? "acoustics off" : Said == 7 ? "quality" : Said == 8 ? "re-finished" : "nothing to re-finish here", small with { FontColor = Ui.Hex( "#7fd0ff" ) } );
		else Ui.Text( Ui.Next( 22 ), "T: guided tour   F1: controls   Tab: hide", keysStyle );
		if ( keysShown )
		{
			Ui.Text( Ui.Next( 20 ), "WASD walk  Shift run  Ctrl crouch  Space jump  E use / door", keysStyle );
			Ui.Text( Ui.Next( 20 ), "F clap  G shout  H whistle  B / left mouse: throw a can", keysStyle );
			Ui.Text( Ui.Next( 20 ), "R acoustics on/off  1-4 quality  M re-finish the room", keysStyle );
			Ui.Text( Ui.Next( 20 ), "T guided tour  [ ] next place  F1 controls  Tab hide", keysStyle );
		}
		Ui.EndPanel();

		// what E does here, under the crosshair
		if ( Near != 0 )
		{
			int verb = 0;
			if ( Near == 1 ) foreach ( var d in Scene.All<Door>() ) { if ( d.Index == NearIndex ) verb = d.IsOpen ? 1 : 0; }
			if ( Near == 2 ) foreach ( var w in Scene.All<Switch>() ) { if ( w.Index == NearIndex ) verb = w.VerbIndex(); }
			var r = Ui.Screen.Place( new Vector2( 0.5f, 0.62f ), new Vector2( 560, 44 ) );
			Ui.Box( r, UiStyle.Panel with { Background = Ui.Hex( "#0d0f14b0" ), BorderRadius = 22 } );
			var style = UiStyle.Text with { FontSize = 22, FontWeight = 0.7f, FontColor = Ui.Hex( "#fff2d8" ), TextAlign = TextAlign.Center };
			if ( Near == 1 ) Ui.Text( r, $"E  {Verbs[verb]} {Places.DoorLabel[NearIndex]}", style );
			else Ui.Text( r, $"E  {Verbs[verb]} {Places.SwitchLabel[NearIndex]}", style );
		}
		if ( Tour == 0 ) Ui.Fill( Ui.Screen.Place( new Vector2( 0.5f, 0.5f ), new Vector2( 4, 4 ) ), Ui.Hex( "#ffffffa0" ), 2 );
	}
}

/// <summary>A surface of the town: what it is made of for footsteps and cans, its place, and (for places M can
/// re-finish) its look as built.</summary>
[Title( "Town Surface" ), Category( "Audio Town" ), Icon( "texture" )]
public sealed class Surface : GpuComponent
{
	[Property] public int Room { get; set; }
	/// <summary>Acoustic material index as built.</summary>
	[Property] public int Acoustic { get; set; }
	/// <summary>Scene render material index as built (-1: M leaves the look alone).</summary>
	[Property] public int Look { get; set; } = -1;
	/// <summary>1: loose boards that creak now and then underfoot.</summary>
	[Property] public int Creaky { get; set; } = 0;
}
