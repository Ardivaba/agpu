/// <summary>
/// The listener: a person walking through the showcase (mouse looks, WASD walks, Shift runs, Ctrl crouches, Space
/// jumps), their own sounds (footsteps by the floor they are on, a clap, a shout, a whistle, balls thrown), the
/// comparison keys (acoustics on / off, quality, what the room is made of), the guided tour and the panel on screen.
/// One instance, on the Player GameObject with its capsule body; doors and balls read it.
/// </summary>
[Title( "Audio Showcase" ), Category( "Audio Showcase" ), Icon( "graphic_eq" )]
public sealed class Showcase : GpuComponent
{
	[Property, Range( 20, 400 )] public float WalkSpeed { get; set; } = 70;      // inches a second (1.8 m/s)
	[Property, Range( 20, 800 )] public float RunSpeed { get; set; } = 190;      // 4.8 m/s
	[Property, Range( 10, 200 )] public float CrouchSpeed { get; set; } = 35;
	[Property, Range( 40, 90 )] public float StandHeight { get; set; } = 64;     // eyes above the feet (1.63 m)
	[Property, Range( 20, 60 )] public float CrouchHeight { get; set; } = 38;
	[Property, Range( 0, 600 )] public float JumpSpeed { get; set; } = 210;
	[Property, Range( 0, 2000 )] public float Gravity { get; set; } = 800;
	[Property, Range( 0, 30 )] public float StepHeight { get; set; } = 16;
	[Property, Range( 40, 110 )] public float FieldOfView { get; set; } = 75;
	[Property] public float StartYaw { get; set; } = 0;
	/// <summary>Start in the guided tour (recordings; T starts and stops it).</summary>
	[Property] public int StartTour { get; set; } = 0;
	/// <summary>How much faster the tour walks between stops (the stops, sounds and captions keep their time): 1 = as laid out.</summary>
	[Property] public float TourWalkSpeed { get; set; } = 1;
	[Property] public int Balls { get; set; } = 6;

	// the walker (as examples/frontier's FpsCamera)
	[State] public Vector3 Feet;
	[State] public Vector3 PrevFeet;
	[State] public Angles Eye;
	[State] public Vector3 Velocity;
	[State] public float Height;
	[State] public float Rise;
	[State] public int Grounded;
	[State] public Vector3 Spawn;
	[State] public float Stride;          // inches walked since the last footstep
	[State] public int Steps;
	// where the listener is
	[State] public int Room;
	[State] public float RoomSince;
	[State] public float Clock;
	// the comparison
	[State] public int Simulate;          // what was asked: 1 the acoustic simulation, 0 free field (A/B)
	[State] public int QualityAsked;
	[State, Size( 16 )] public int[] Cycle;   // per room: 0 as built, 1.. Layout.CycleName
	[State] public int Spot;
	// what doors and balls read
	[State] public int UseCount;          // E presses: a door within reach of UseAt toggles
	[State] public Vector3 UseAt;
	[State] public float UseTime;
	[State] public int DoorCount;         // the tour's door commands: door DoorIndex opens (DoorOpen 1) or shuts
	[State] public int DoorIndex;
	[State] public int DoorOpen;
	[State] public int Thrown;            // balls thrown: ball (Thrown - 1) % Balls takes off when this changes
	[State] public Vector3 ThrowFrom, ThrowVelocity;
	// the tour
	[State] public int Tour;
	[State] public float TourClock;
	[State] public int TourNext;          // the next tour event
	[State] public Vector3 TourEye;
	[State] public float TourYaw, TourPitch;
	[State] public int Caption;
	[State] public float CaptionAt;
	// weather and the panel
	[State] public float NextThunder;
	[State] public int Thunders;
	[State] public float Wind;
	[State] public int Said;              // the last action, for the panel (0 none)
	[State] public float SaidAt;
	[Local] public float FrameMs;
	[Local] public int HidePanel;

	public const int QueryGround = 40;
	public const int ProbeSlot = 21;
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
		NextThunder = 14;
		Spot = Layout.Outdoors;
		Room = Layout.Outdoors;
		Said = 0;
		SaidAt = -100;
		CaptionAt = -100;
	}

	// ------------------------------------------------------------------ what other components ask
	/// <summary>The acoustic material of a room's floor / walls now (after M).</summary>
	public int FloorOf( int room ) => Cycle[room] > 0 ? Layout.CycleAcoustic[Cycle[room]] : Layout.Floor[room];
	public int WallOf( int room ) => Cycle[room] > 0 ? Layout.CycleAcoustic[Cycle[room]] : Layout.Main[room];

	/// <summary>The listener's eye, inches.</summary>
	public Vector3 EyePosition => Tour != 0 ? TourEye : Feet + Vector3.Up * Height;

	// ------------------------------------------------------------------ the player's sounds
	// They come from about a metre in front (an arm's length for the clap): right at the ears the direct sound is
	// 20-30 dB over the room's answer and the room is hardly heard; a metre out it is about what you hear of your own
	// voice in a room, where the room is the point.
	Vector3 Front( float down ) => EyePosition + Rotation.FromYaw( LookYaw ).Forward * 34 + Vector3.Down * down;
	void Clap()
	{
		var at = Front( 14 );
		uint roll = Random.Hash( (uint)Time.Tick, 11u );
		Sound.PlayAt( Sfx.Clap + (int)( roll % (uint)Sfx.ClapCount ), at, 1.0f, 0.96f + 0.08f * Random.Float( Random.Hash( roll, 2u ) ), 6000 );
		Said = 1; SaidAt = Clock;
	}
	void Shout()
	{
		var at = Front( 4 );
		uint roll = Random.Hash( (uint)Time.Tick, 12u );
		Sound.PlayAt( Sfx.Shout + (int)( roll % (uint)Sfx.ShoutCount ), at, 1.0f, 1, 8000 );
		Said = 2; SaidAt = Clock;
	}
	void Whistle()
	{
		Sound.PlayAt( Sfx.Whistle, Front( 4 ), 0.9f, 1, 6000 );
		Said = 3; SaidAt = Clock;
	}
	void Throw()
	{
		var look = new Angles( LookPitch, LookYaw, 0 ).ToRotation();
		ThrowFrom = EyePosition + look.Forward * 18 + Vector3.Down * 6;
		ThrowVelocity = look.Forward * 520 + Vector3.Up * 90;
		Thrown++;
		Said = 4; SaidAt = Clock;
	}
	void Thunder()
	{
		// 400 m off to the north-east, high: what comes back from the courtyard wall and the buildings follows it
		uint roll = Random.Hash( (uint)Thunders, 21u );
		var at = new Vector3( 11000, -9000 - 4000 * Random.Float( roll ), 2400 );
		Sound.PlayAt( Sfx.Thunder + Thunders % Sfx.ThunderCount, at, 1, 0.9f + 0.15f * Random.Float( Random.Hash( roll, 3u ) ), 60000 );
		Thunders++;
	}
	void Footstep( Vector3 feet, float loud )
	{
		int kind = Layout.Kind( FloorOf( Room ) );
		int first = Sfx.StepHard, count = Sfx.StepHardCount;
		if ( kind == 1 ) { first = Sfx.StepWood; count = Sfx.StepWoodCount; }
		if ( kind == 2 ) { first = Sfx.StepSoft; count = Sfx.StepSoftCount; }
		if ( kind == 3 ) { first = Sfx.StepTile; count = Sfx.StepTileCount; }
		if ( kind == 4 ) { first = Sfx.StepMetal; count = Sfx.StepMetalCount; }
		if ( kind == 5 ) { first = Sfx.StepGrass; count = Sfx.StepGrassCount; }
		if ( kind == 6 ) { first = Sfx.StepGravel; count = Sfx.StepGravelCount; }
		uint roll = Random.Hash( (uint)Steps, 5u );
		Steps++;
		// a step: left, right, a little apart
		var side = Rotation.FromYaw( LookYaw ).Left * ( Steps % 2 == 0 ? 5f : -5f );
		Sound.PlayAt( first + (int)( roll % (uint)count ), feet + side + Vector3.Up * 2, loud, 0.94f + 0.12f * Random.Float( Random.Hash( roll, 1u ) ), 2400 );
	}

	float LookYaw => Tour != 0 ? TourYaw : Eye.yaw;
	float LookPitch => Tour != 0 ? TourPitch : Eye.pitch;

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
	/// <summary>M: the room you stand in becomes the next of concrete, wood, carpet, glass, metal and back to as built:
	/// what sound hears (Acoustics.SetMaterial, the same frame) and what you see (the render material).</summary>
	void CycleRoom( int room )
	{
		if ( Layout.Cyclable[room] == 0 ) return;
		int k = ( Cycle[room] + 1 ) % Layout.Cycles;
		Cycle[room] = k;
		foreach ( var s in Scene.All<Surface>() )
		{
			if ( s.Room != room ) continue;
			Acoustics.SetMaterial( s.GameObject, k == 0 ? s.Acoustic : Layout.CycleAcoustic[k] );
			s.GameObject.RenderMaterial = k == 0 ? s.Look : Layout.CycleLook[k];
		}
		Said = 8; SaidAt = Clock;
	}
	void Teleport( int room )
	{
		Spot = room;
		var p = new Vector3( Layout.Spot[room * 3], Layout.Spot[room * 3 + 1], Layout.Spot[room * 3 + 2] );
		Feet = p; PrevFeet = p;
		Velocity = Vector3.Zero; Rise = 0; Grounded = 0;
		Eye = new Angles( 0, Layout.SpotYaw[room], 0 );
		if ( Rigidbody.IsValid() ) { Rigidbody.SetTransform( p, Rotation.Identity ); Rigidbody.SetVelocity( Vector3.Zero, Vector3.Zero ); }
		Look( p, 0 );
	}

	// ------------------------------------------------------------------ every tick
	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		Clock += dt;
		var keys = Players.Input( Players.Local );

		// comparison keys
		if ( keys.KeyPressed( Keys.R ) ) SetSimulate( 1 - Simulate );      // R: ray traced acoustics on / off (the player keeps O, P and N)
		for ( int q = 0; q < 4; q++ ) if ( keys.KeyPressed( 49 + q ) ) SetQuality( q );     // 1..4
		if ( keys.KeyPressed( Keys.M ) ) CycleRoom( Room );
		if ( keys.KeyPressed( Keys.T ) ) { Tour = 1 - Tour; TourClock = 0; TourNext = 0; if ( Tour == 0 ) EndTour(); }
		if ( keys.KeyPressed( 221 ) && Tour == 0 ) Teleport( ( Spot + 1 ) % Layout.Rooms );                    // ]
		if ( keys.KeyPressed( 219 ) && Tour == 0 ) Teleport( ( Spot + Layout.Rooms - 1 ) % Layout.Rooms );     // [
		if ( keys.KeyPressed( Keys.F ) ) Clap();
		if ( keys.KeyPressed( Keys.G ) ) Shout();
		if ( keys.KeyPressed( Keys.H ) ) Whistle();
		if ( keys.KeyPressed( Keys.B ) || keys.KeyPressed( Keys.MouseLeft ) ) Throw();
		if ( keys.KeyPressed( Keys.E ) ) { UseCount++; UseAt = Feet; UseTime = Clock; }

		// weather: thunder now and then, the wind outdoors
		if ( Clock >= NextThunder ) { Thunder(); NextThunder = Clock + 32 + 18 * Random.Float( Random.Hash( (uint)Thunders, 9u ) ); }
		// a source the simulation keeps at the listener's ears, all but silent (-70 dB): the player's own one-shots
		// (claps, steps, a shout) start with its results, the room as heard right here, instead of playing dry until
		// their own come in after they have ended (the renderer lends a new one-shot the nearest source's results)
		if ( Clock - dt <= 0 || MathF.Floor( Clock ) != MathF.Floor( Clock - dt ) ) Sound.SetSource( ProbeSlot, 0, 0, 1, true, 255 );
		Sound.Loop( ProbeSlot, Sfx.Fan, EyePosition + Vector3.Down * 16, 0.0003f, 1, 600 );
		Wind = MathX.Lerp( Wind, Layout.Outdoor[Room] != 0 ? 0.3f : 0.03f, 1 - MathF.Exp( -dt * 1.5f ) );
		Sound.Loop2D( 20, Sfx.Wind, Wind );   // not simulated: the air itself

		if ( Tour != 0 ) { RunTour( dt ); return; }
		Walk( dt );
	}

	void EndTour()
	{
		// carry on from where the tour left the camera
		var feet = TourEye - Vector3.Up * StandHeight;
		Feet = feet; PrevFeet = feet; Height = StandHeight;
		Eye = new Angles( 0, TourYaw, 0 );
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
		var speed = crouch ? CrouchSpeed : Input.Down( "Run" ) ? RunSpeed : WalkSpeed;
		Velocity = Vector3.Lerp( wish * speed, Velocity, MathF.Exp( -12f * dt ) ).WithZ( 0 );
		Height = MathX.Lerp( Height, crouch ? CrouchHeight : StandHeight, 1 - MathF.Exp( -12f * dt ) );
		bool jump = Input.Pressed( "Jump" );

		PrevFeet = Feet;
		if ( solid ) Feet = WorldPosition;
		if ( Feet.z < Spawn.z - 2000f ) { Teleport( Layout.Outdoors ); return; }

		var ground = Physics.Result( (uint)QueryGround );
		bool walkable = solid ? ground.Hit && ground.Normal.z >= SlopeLimit : true;
		var slope = solid && walkable ? ground.Normal : Vector3.Up;
		float above = Feet.z - ( solid ? ground.HitPosition.z : Spawn.z );
		if ( solid && Grounded == 0 ) Rise = Rigidbody.Velocity.z;

		float climb;
		if ( Grounded == 1 && jump ) { Grounded = 0; Rise = JumpSpeed; }
		else if ( Grounded == 1 && ( !walkable || above > StepHeight ) ) { Grounded = 0; Rise = 0; }
		if ( Grounded == 0 )
		{
			Rise -= Gravity * dt;
			if ( walkable && Rise <= 0 && above + Rise * dt <= 0 )
			{
				Grounded = 1;
				Footstep( Feet, 0.7f );   // landing
			}
		}
		if ( Grounded == 1 )
		{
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

		// footsteps: one a stride along the ground, louder running, softer crouching
		if ( Grounded == 1 )
		{
			float moved = ( Feet - PrevFeet ).WithZ( 0 ).Length;
			Stride += moved;
			float flat = Velocity.Length;
			float stride = crouch ? 22 : flat > WalkSpeed * 1.3f ? 44 : 30;
			if ( Stride >= stride && flat > 10 )
			{
				Stride = 0;
				Footstep( Feet, crouch ? 0.22f : flat > WalkSpeed * 1.3f ? 0.75f : 0.45f );
			}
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
		int r = Layout.RoomAt( eye );
		if ( r != Room ) { Room = r; RoomSince = Clock; }
	}

	// ------------------------------------------------------------------ the tour
	void RunTour( float dt )
	{
		float before = TourClock;
		// walks between stops can run faster (TourWalkSpeed): a key span in which the camera moves is a walk
		{
			int w = 0;
			for ( int i = 0; i < Layout.Keys - 1; i++ ) if ( Layout.KeyTime[i + 1] <= TourClock ) w = i + 1;
			int w2 = Math.Min( w + 1, Layout.Keys - 1 );
			var wa = new Vector3( Layout.KeyEye[w * 3], Layout.KeyEye[w * 3 + 1], Layout.KeyEye[w * 3 + 2] );
			var wb = new Vector3( Layout.KeyEye[w2 * 3], Layout.KeyEye[w2 * 3 + 1], Layout.KeyEye[w2 * 3 + 2] );
			if ( TourWalkSpeed > 1 && ( wb - wa ).Length > 40 ) dt *= TourWalkSpeed;
		}
		TourClock += dt;
		float t = TourClock;
		// the camera: along the keys at the speed they were laid out with, turning with an ease
		int k = 0;
		for ( int i = 0; i < Layout.Keys - 1; i++ ) if ( Layout.KeyTime[i + 1] <= t ) k = i + 1;
		int k2 = Math.Min( k + 1, Layout.Keys - 1 );
		float span = MathF.Max( Layout.KeyTime[k2] - Layout.KeyTime[k], 0.001f );
		float u = MathX.Clamp( ( t - Layout.KeyTime[k] ) / span, 0, 1 );
		var a = new Vector3( Layout.KeyEye[k * 3], Layout.KeyEye[k * 3 + 1], Layout.KeyEye[k * 3 + 2] );
		var b = new Vector3( Layout.KeyEye[k2 * 3], Layout.KeyEye[k2 * 3 + 1], Layout.KeyEye[k2 * 3 + 2] );
		var target = Vector3.Lerp( a, b, u );
		float ease = MathX.SmoothStep( 0, 1, MathX.Clamp( u * 1.6f, 0, 1 ) );
		float dy = Layout.KeyYaw[k2] - Layout.KeyYaw[k];
		dy = dy - 360 * MathF.Floor( ( dy + 180 ) / 360 );
		float yaw = Layout.KeyYaw[k] + dy * ease;
		float pitch = MathX.Lerp( Layout.KeyPitch[k], Layout.KeyPitch[k2], ease );
		var prev = TourEye;
		if ( before <= 0 ) { prev = target; TourEye = target; TourYaw = yaw; TourPitch = pitch; }
		TourEye = Vector3.Lerp( target, TourEye, MathF.Exp( -6f * dt ) );
		float dyaw = yaw - TourYaw;
		dyaw = dyaw - 360 * MathF.Floor( ( dyaw + 180 ) / 360 );
		TourYaw += dyaw * ( 1 - MathF.Exp( -5f * dt ) );
		TourPitch = MathX.Lerp( pitch, TourPitch, MathF.Exp( -5f * dt ) );
		if ( Rigidbody.IsValid() ) { Rigidbody.SetTransform( TourEye - Vector3.Up * StandHeight, Rotation.Identity ); Rigidbody.SetVelocity( Vector3.Zero, Vector3.Zero ); }
		Where( TourEye );

		// footsteps from the camera's walk
		float moved = ( TourEye - prev ).WithZ( 0 ).Length;
		Stride += moved;
		if ( Stride >= 30 && moved > 0.2f ) { Stride = 0; Footstep( TourEye - Vector3.Up * StandHeight, 0.45f ); }

		// what happens when
		for ( int e = 0; e < 4; e++ )
		{
			if ( TourNext >= Layout.Events || Layout.EventTime[TourNext] > t ) break;
			int kind = Layout.EventKind[TourNext], arg = Layout.EventArg[TourNext];
			TourNext++;
			if ( kind == Layout.Clap ) Clap();
			if ( kind == Layout.Shout ) Shout();
			if ( kind == Layout.Whistle ) Whistle();
			if ( kind == Layout.Open || kind == Layout.Close ) { DoorIndex = arg; DoorOpen = kind == Layout.Open ? 1 : 0; DoorCount++; }
			if ( kind == Layout.Cycle ) CycleRoom( Room );
			if ( kind == Layout.Off ) SetSimulate( 0 );
			if ( kind == Layout.On ) SetSimulate( 1 );
			if ( kind == Layout.Throw ) Throw();
			if ( kind == Layout.Thunder ) { Thunder(); NextThunder = Clock + 40; }
			if ( kind == Layout.Quality ) SetQuality( arg );
			if ( kind == Layout.Caption ) { Caption = arg; CaptionAt = Clock; }
			if ( kind == 0 ) { Tour = 0; EndTour(); break; }
		}
	}

	// ------------------------------------------------------------------ every frame: the camera and the panel
	protected override void OnUpdate()
	{
		if ( Tour == 0 )
		{
			Eye += Input.AnalogLook;
			Eye = Eye.WithPitch( Eye.pitch.Clamp( -85, 85 ) );
			var feet = Vector3.Lerp( PrevFeet, Feet, Time.TickAlpha );
			Camera.Main.WorldPosition = feet + Vector3.Up * Height;
			Camera.Main.WorldRotation = Eye.ToRotation();
		}
		else
		{
			Camera.Main.WorldPosition = TourEye;
			Camera.Main.WorldRotation = new Angles( TourPitch, TourYaw, 0 ).ToRotation();
		}
		Camera.Main.FieldOfView = FieldOfView;
		FrameMs = FrameMs <= 0 ? Time.FrameDelta * 1000 : MathX.Lerp( FrameMs, Time.FrameDelta * 1000, 0.05f );
		if ( Players.Input( Players.Local ).KeyPressed( Keys.Tab ) ) HidePanel = 1 - HidePanel;

		Signs();      // world panels: each its own BeginWorld .. End
		Ui.Begin();
		if ( HidePanel == 0 ) Panel();
		if ( Tour != 0 && Clock - CaptionAt < 6 )
		{
			float o = MathX.Clamp( ( Clock - CaptionAt ) * 2, 0, 1 ) * MathX.Clamp( ( 6 - ( Clock - CaptionAt ) ) * 1.5f, 0, 1 );
			Ui.TitleCard( Layout.Name[Caption], Layout.Listen[Caption], 820, o );
		}
		Ui.End();
	}

	static Color Tint( int material )
	{
		int k = Layout.Kind( material );
		if ( material == 3 || material == 2 ) return Ui.Hex( "#d8c49a" );   // stone, brick
		if ( k == 1 ) return Ui.Hex( "#d08a4a" );
		if ( k == 2 ) return Ui.Hex( "#d0607a" );
		if ( k == 3 ) return Ui.Hex( "#8fd8f0" );
		if ( k == 4 ) return Ui.Hex( "#a8b8c8" );
		if ( k == 5 || k == 6 ) return Ui.Hex( "#8fcf6a" );
		if ( material == 4 ) return Ui.Hex( "#f0e6d0" );
		return Ui.Hex( "#b0b0b0" );
	}

	void Signs()
	{
		var eye = EyePosition;
		for ( int i = 0; i < Layout.Rooms; i++ )
		{
			var p = new Vector3( Layout.Sign[i * 3], Layout.Sign[i * 3 + 1], Layout.Sign[i * 3 + 2] );
			if ( ( p - eye ).Length > 700 ) continue;
			Ui.BeginWorld( p, Rotation.FromYaw( Layout.SignYaw[i] + 180 ), new Vector2( 420, 120 ), 0.09f, i + 1 );
			var all = Ui.Screen;
			int m = WallOf( i );
			Ui.Box( all, UiStyle.Panel with { Background = Ui.Hex( "#101624e8" ), BorderRadius = 14, BorderColor = Tint( m ), BorderWidth = 4 } );
			var inner = all.Shrink( 18, 10, 18, 10 );
			Ui.Text( inner.TakeTop( 52 ), Layout.Name[i].ToUpper(), UiStyle.Text with { FontSize = 40, FontWeight = 0.85f, FontColor = Color.White } );
			string made = Cycle[i] > 0 ? Layout.CycleName[Cycle[i]] : Layout.Made[i];
			Ui.Text( inner.SkipTop( 54 ).TakeTop( 36 ), $"{made}   {Layout.Size[i]}", UiStyle.Text with { FontSize = 26, FontColor = Tint( m ) } );
			Ui.End();
		}
	}

	void Panel()
	{
		var head = UiStyle.Text with { FontSize = 30, FontWeight = 0.8f, FontColor = Color.White };
		var small = UiStyle.Text with { FontSize = 19, FontColor = Ui.Hex( "#c9d3e3" ) };
		var keysStyle = small with { FontSize = 16, FontColor = Ui.Hex( "#9fb0c8" ) };
		Ui.BeginPanel( new Rect( 24, 18, 580, 470 ), UiStyle.Panel with { Background = Ui.Hex( "#0c1220d0" ), BorderRadius = 14, Padding = new Vector4( 20, 14, 20, 14 ) }, 5 );
		Ui.Text( Ui.Next( 36 ), "RAY TRACED AUDIO", head );
		int m = WallOf( Room );
		Ui.Text( Ui.Next( 30 ), Layout.Name[Room], UiStyle.Text with { FontSize = 26, FontWeight = 0.7f, FontColor = Tint( m ) } );
		string made = Cycle[Room] > 0 ? $"{Layout.CycleName[Cycle[Room]]} (M: as built is {Layout.Made[Room]})" : Layout.Made[Room];
		Ui.Text( Ui.Next( 22 ), $"{made}   {Layout.Size[Room]}", small );
		Ui.Text( Ui.Next( 44 ), Layout.Listen[Room], small with { FontSize = 16, TextAlign = TextAlign.Left | TextAlign.Wrap, FontColor = Ui.Hex( "#e8e0c8" ) } );
		bool on = Acoustics.Enabled;
		float rt = Acoustics.ReverbTime;
		Ui.Text( Ui.Next( 26 ), on ? "ACOUSTICS ON   (R: off)" : "ACOUSTICS OFF: free field, no walls, no room   (R)",
			UiStyle.Text with { FontSize = 20, FontWeight = 0.8f, FontColor = on ? Ui.Hex( "#7dff9a" ) : Ui.Hex( "#ff7d6a" ) } );
		Ui.Text( Ui.Next( 22 ), $"Reverb time here: {rt:F2} s  (T60, 500 Hz - 1 kHz, simulated)", small );
		Ui.Text( Ui.Next( 22 ), $"125 Hz {Acoustics.ReverbTimeBand( 1 ):F2} s   1 kHz {Acoustics.ReverbTimeBand( 4 ):F2} s   4 kHz {Acoustics.ReverbTimeBand( 6 ):F2} s", small with { FontSize = 16 } );
		Ui.Text( Ui.Next( 22 ), $"Quality {QualityName[MathX.Clamp( Acoustics.Quality, 0, 3 )]} (1-4)   sources heard {Acoustics.ActiveSources}", small );
		Ui.Text( Ui.Next( 22 ), $"{FrameMs:F1} ms a frame   {1000 / MathF.Max( FrameMs, 0.01f ):F0} fps", small with { FontColor = Ui.Hex( "#ffd27a" ) } );
		if ( Tour != 0 ) Ui.Text( Ui.Next( 22 ), $"Guided tour  {TourClock:F0} / {Layout.TourSeconds:F0} s   (T stops)", small with { FontColor = Ui.Hex( "#7fd0ff" ) } );
		else if ( Clock - SaidAt < 2.5f ) Ui.Text( Ui.Next( 22 ), Said == 1 ? "clap" : Said == 2 ? "shout" : Said == 3 ? "whistle" : Said == 4 ? "ball" : Said == 5 ? "acoustics on" : Said == 6 ? "acoustics off" : Said == 7 ? "quality" : "materials changed", small with { FontColor = Ui.Hex( "#7fd0ff" ) } );
		else Ui.Space( 22 );
		Ui.Text( Ui.Next( 20 ), "WASD walk  Shift run  Ctrl crouch  Space jump", keysStyle );
		Ui.Text( Ui.Next( 20 ), "F clap  G shout  H whistle  B / left mouse: ball", keysStyle );
		Ui.Text( Ui.Next( 20 ), "E door  R acoustics on/off  1-4 quality  M materials", keysStyle );
		Ui.Text( Ui.Next( 20 ), "T guided tour  [ ] next room  Tab hides this", keysStyle );
		Ui.EndPanel();
	}
}

/// <summary>A surface of a room whose material M changes: its room and what it is as built.</summary>
[Title( "Room Surface" ), Category( "Audio Showcase" ), Icon( "texture" )]
public sealed class Surface : GpuComponent
{
	[Property] public int Room { get; set; }
	/// <summary>Acoustic material index as built.</summary>
	[Property] public int Acoustic { get; set; }
	/// <summary>Scene render material index as built.</summary>
	[Property] public int Look { get; set; }
}
