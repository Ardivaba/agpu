using static Sandbox.Gpu.Glsl;

/// <summary>
/// The street's show, while the finale runs: every effect and every sound cue of it. Paper, streamers, landing debris
/// and firework stars are particles in buffers: <see cref="Fly"/> moves them (a plate's drag for paper, so it flutters
/// and side-slips; a ray down its path, so it settles on whatever is there), <see cref="Splat"/> lights each one once
/// by the lamp grid and the show's own lights and writes it into a per-pixel grid, nearest first, and the screen pass
/// lays the grid over the picture where the scene is not nearer. The same pass adds the searchlights' shafts and
/// pools, the fireworks' light on the street, the landings' rings, dust and shockwave, the car alarm's lamps and the
/// crowd's camera flashes. PARTICLES and PARTY LIGHTS in the effects panel (F1) switch them.
/// </summary>
[Title( "Street" ), Category( "Party" ), Icon( "celebration" ), Order( 96 )]
public sealed class Street : GpuComponent
{
	public const int PerShot = 600, Shots = 12, Papers = PerShot * Shots;
	public const int Drifts = 1600, DriftFrom = Papers;
	public const int Ribbons = 36, Links = 12, RibbonFrom = DriftFrom + Drifts;
	public const int PerSeat = 64, BitFrom = RibbonFrom + Ribbons * Links;
	public const int Glitters = 256, GlitterFrom = BitFrom + PerSeat * Party.Max;
	public const int Shells = 6, PerShell = 512, Embers = 16, StarFrom = GlitterFrom + Glitters;
	public const int N = 13312, Shows = 19, Cap = 2560 * 1440, Span = 72;
	public const int Beams = 4, Glows = 10, Pops = 16, Rays = 24;
	public const int Peony = 0, Ring = 1, Willow = 2, Crackle = 3;
	public const int CrowdSlot = 28, AlarmSlot = 29, ChirpSlot = 30;
	public const float Rise = 1f, DriftEvery = 11f, RestSeconds = 6.5f, AlarmSeconds = 7f, Spread = 0.062f, Tau = 6.2831853f;
	const uint Empty = 0xffffffffu;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );

	[Property] public bool Active { get; set; } = true;
	[Property, Range( 0.3f, 3f )] public float PaperSize { get; set; } = 1f;
	[Property, Range( 0f, 8f )] public float BeamPower { get; set; } = 2.8f;
	[Property, Range( 0f, 1f )] public float BeamHaze { get; set; } = 0.012f;
	[Property, Range( 0f, 4f )] public float FireworkLight { get; set; } = 1f;
	[Property, Range( 0f, 1f )] public float Crowd { get; set; } = 0.5f;
	/// <summary>For pictures: the late salvo fires this many seconds into the finale instead (0: when it would).</summary>
	[Property] public float TestSalvo { get; set; }

	[Local] public bool Live;
	[Local] public int Run;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Dt;
	[Local] public float Crown;
	[Local] public float Ground;
	[Local] public int Playing;
	[Local] public int Champion;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool LampsOn;
	[Local] public float AlarmAt;
	[Local] public float AlarmGlow;
	[Local] public bool Scanned;
	[Local] public float Storm;
	[Local] public int FlyCount;
	[Local] public int LookCount;
	[Local] public int GridCount;
	[Local] public int GridW;
	[Local] public int GridH;
	[Local] public Vector3 Eye;
	[Local] public Vector3 Fwd;
	[Local] public Vector3 Rgt;
	[Local] public Vector3 Upw;
	[Local] public float Lens;
	[Local] public int GlowCount;
	[Local] public int PopCount;
	[Local, Size( Party.Max )] public Vector4[] Landing;     // where a seat lands (x, y, z) and when it did (seconds into the finale; 1e9: not yet)
	[Local, Size( Party.Max )] public Vector4[] LandingIs;   // its rank, its colour
	[Local, Size( Party.Max )] public int[] Seen;
	[Local, Size( Shells )] public Vector4[] Shell;          // where it bursts, when
	[Local, Size( Shells )] public Vector4[] ShellFrom;      // where its rocket leaves the ground, which shell of the show it is
	[Local, Size( Shells )] public Vector4[] ShellTint;      // rgb, its kind
	[Local, Size( Beams )] public Vector4[] BeamAim;         // the point a searchlight is on, its power
	[Local, Size( Beams )] public Vector4[] BeamTint;
	[Local, Size( Glows )] public Vector4[] Glow;            // a light of the show: x, y, z, reach
	[Local, Size( Glows )] public Vector4[] GlowTint;        // rgb, 1: shadowed
	[Local, Size( Pops )] public Vector4[] Pop;              // a camera flash: x, y, z, brightness
	[Local, Size( 4 )] public Vector4[] Blinker;             // the alarm car's corner lamps
	[Buffer( Cap )] public uint[] Grid;                      // per pixel: the nearest particle (depth, index, coverage)
	[Buffer( N )] public Vector4[] Pos;                      // x, y, z, age
	[Buffer( N )] public Vector4[] Vel;                      // velocity; w = 0 flying, 1 at rest, 2 gone
	[Buffer( N )] public Vector4[] Lay;                      // at rest: the surface's normal, when it came to rest
	[Buffer( N )] public Vector4[] Tone;                     // as lit this frame: rgb; w = 1 added, 0 laid over
	[Buffer( N )] public int[] Tag;                          // the run and the firing a particle belongs to

	protected override bool ShouldDraw() => Live;

	static Vector3 Lift( Vector2 v, float y ) => new Vector3( v.x, y, v.y );
	static Vector3 Ahead() => Lift( Party.Front(), 0f );
	static Vector3 Aside() => Lift( Party.Right(), 0f );
	static float Sq( float x ) => x * x;
	static float Band( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static Vector3 Gold() => new Vector3( 1f, 0.76f, 0.26f );
	static Vector3 Cream() => new Vector3( 1f, 0.92f, 0.76f );

	Vector3 Centre() { var p = Party.PodiumAt( 0 ); return new Vector3( p.x, Ground, p.z ); }
	Vector3 Muzzle( int cannon ) => Lift( Party.CannonAt( cannon ), Ground + 1.1f );
	Vector3 Car() => Lift( Party.AlarmCar(), Ground + 0.65f );
	Vector3 BeamFrom( int s )
	{
		float side = (s & 1) == 0 ? -1f : 1f;
		return Centre() + (s < 2 ? Aside() * (side * 13f) + Ahead() * 7.5f + Up * 8.5f : Aside() * (side * 11.5f) + Ahead() * -2f + Up * 10f);
	}
	bool Crossed( float t ) => Was < t && Now >= t;

	float ShotAt( int shot )
	{
		int salvo = shot / 4, cannon = shot % 4;
		if ( salvo == 2 && TestSalvo > 0f ) return TestSalvo + 0.08f * cannon;
		return Crown + (salvo == 0 ? 0f : salvo == 1 ? 0.5f : 6.2f) + 0.07f * cannon;
	}

	/// <summary>Seconds into the finale at which shell i of the show bursts: three at the crown, one every 0.8 to 1.6 s, six to end on.</summary>
	static float BurstAt( int i, float crown ) => i < 3 ? crown + 0.3f + 0.16f * i
		: i < 13 ? crown + 1.9f + 1.2f * (i - 3) + 0.4f * (Random.Float( Random.Hash( (uint)i, 91u ) ) - 0.5f)
		: crown + 14.3f + 0.22f * (i - 13);

	Vector3 Ink( uint h, float champion )
	{
		float roll = Random.Float( h );
		var seat = LandingIs[Champion];
		if ( roll < champion ) return new Vector3( seat.y, seat.z, seat.w );
		if ( roll < champion + 0.16f ) return Random.Float( h + 1u ) < 0.5f ? Gold() : Cream();
		return Party.Colour( (int)(Random.Hash( h, 3u ) % 8u) );
	}

	void Scan()
	{
		var car = Car();
		float[] reach = new float[Rays];
		int found = 0;
		for ( int j = 0; j < Rays; j++ )
		{
			float turn = Tau * j / Rays;
			var way = new Vector3( sin( turn ), 0f, cos( turn ) );
			var hit = Scene.Trace( Isl.ToSbox( car + way * 4.5f ), Isl.DirToSbox( way * -1f ), 4.5f / Isl.Inch );
			float r = hit.Hit ? 4.5f - hit.Distance * Isl.Inch : 0f;
			reach[j] = r > 0.6f && r < 2.75f ? r : 0f;
			if ( reach[j] > 0f ) found++;
		}
		int lamps = 0;
		if ( found >= Rays / 2 )
			for ( int pass = 0; pass < 4; pass++ )
			{
				int best = -1;
				float most = 0f;
				for ( int j = 0; j < Rays; j++ )
				{
					float r = reach[j];
					if ( r <= most || r < reach[(j + Rays - 1) % Rays] || r < reach[(j + 1) % Rays] ) continue;
					bool taken = false;
					for ( int k = 0; k < lamps; k++ )
					{
						float turn = Tau * j / Rays;
						var at = car + new Vector3( sin( turn ), 0f, cos( turn ) ) * r;
						if ( length( at - new Vector3( Blinker[k].x, Blinker[k].y, Blinker[k].z ) ) < 1.1f ) taken = true;
					}
					if ( !taken ) { most = r; best = j; }
				}
				if ( best < 0 ) break;
				float angle = Tau * best / Rays;
				Blinker[lamps] = new Vector4( car + new Vector3( sin( angle ), 0f, cos( angle ) ) * (most + 0.04f), 1f );
				lamps++;
			}
		if ( lamps < 4 )
			for ( int k = 0; k < 4; k++ )
				Blinker[k] = new Vector4( car + Aside() * ((k & 1) == 0 ? -0.85f : 0.85f) + Ahead() * (k < 2 ? -2.15f : 2.15f), 1f );
	}

	void Cues( Party party, bool entered )
	{
		var centre = Centre();
		var car = Car();
		float effects = Profile.Gain( Profile.Effects ), air = Profile.Gain( Profile.Ambience );
		if ( entered && Now < 0.6f ) Sfx.Flat( Sounds.LiftDoors, 0.8f, 1f );
		float rise = smoothstep( 0f, max( Crown, 0.1f ), Now ), after = Now > Crown ? exp( -(Now - Crown) * 0.2f ) : 0f;
		Vol.Loop2D( CrowdSlot, Sounds.StreetCrowd, max( Crowd * air * min( Now / 0.8f, 1f ) * (0.45f + 0.4f * rise + 0.35f * after), 0.002f ), 1f + 0.05f * rise );
		if ( Crossed( Crown + 3.2f ) ) Sfx.Flat( Sounds.CrowdCheer, 0.75f, 0.96f );
		if ( Crossed( Crown + 9.6f ) ) Sfx.Flat( Sounds.CrowdCheer, 0.6f, 1.04f );
		for ( int shot = 0; shot < Shots; shot++ )
			if ( Crossed( ShotAt( shot ) ) ) Sfx.At( Sounds.ConfettiCannon, Muzzle( shot % 4 ), 0.85f, 0.92f + 0.05f * (shot % 4) + 0.03f * (shot / 4) );

		float rung = Now - AlarmAt;
		AlarmGlow = 0f;
		if ( AlarmAt >= 0f && rung < AlarmSeconds + 1f )
		{
			if ( !Scanned ) { Scanned = true; Scan(); }
			if ( rung < AlarmSeconds )
			{
				Vol.Loop( AlarmSlot, Sounds.CarAlarm, Isl.ToSbox( car ), 0.5f * effects * min( (AlarmSeconds - rung) / 0.15f, 1f ), 1f, Sfx.Carries );
				AlarmGlow = fract( rung / 0.42f ) < 0.55f ? 1f : 0.05f;
			}
			for ( int chirp = 0; chirp < 2; chirp++ )
			{
				float at = AlarmAt + AlarmSeconds + 0.15f + 0.26f * chirp;
				if ( Crossed( at ) ) { Sound.PlayVoice( ChirpSlot, Sounds.CarAlarm, Isl.ToSbox( car ), 0.55f * effects, 2f, Sfx.Carries ); Vol.Tell( Sounds.CarAlarm, 0.55f * effects, 0 ); }
				if ( Crossed( at + 0.09f ) ) Sound.Stop( ChirpSlot, 0.04f );
				if ( Now >= at && Now < at + 0.12f ) AlarmGlow = 1f;
			}
		}
	}

	void Lights( float dt, bool entered )
	{
		var centre = Centre();
		int second = -1, third = -1;
		for ( int k = 0; k < Party.Max; k++ )
		{
			if ( Landing[k].w > 1e8f && LandingIs[k].x > 2.5f ) continue;
			if ( k >= Playing ) continue;
			if ( (int)LandingIs[k].x == 1 ) second = k;
			if ( (int)LandingIs[k].x == 2 ) third = k;
		}
		var party = Scene.First<Party>();
		var cam = Scene.First<PartyCamera>();
		float secondAt = second >= 0 ? party.Finale[second].y : 1e9f, thirdAt = third >= 0 ? party.Finale[third].y : 1e9f;
		var champion = Landing[Champion];
		var winner = new Vector3( champion.x, champion.y + 1.1f, champion.z );
		bool crowned = Now >= Crown - 0.55f;
		for ( int s = 0; s < Beams; s++ )
		{
			bool rear = s >= 2;
			float lead = rear ? 1f : 0f;
			var want = centre + Up * (9f + 4.5f * sin( Now * 0.6f + s * 2.4f )) + Aside() * (2.5f * sin( Now * 0.43f + s )) + Ahead() * (2f * cos( Now * 0.37f + s * 1.3f ));
			var tint = new Vector3( 0.72f, 0.84f, 1f );
			float power = rear ? 0f : 0.75f;
			int on = -1;
			if ( rear ) { if ( Now >= thirdAt - 0.5f ) on = third; else if ( Now >= secondAt - 0.5f ) on = second; }
			else { if ( Now >= secondAt - 0.5f ) on = second; else if ( Now >= thirdAt - 0.5f ) on = third; }
			if ( on >= 0 )
			{
				var spot = Landing[on]; var seat = LandingIs[on];
				want = new Vector3( spot.x, spot.y + 1f, spot.z );
				tint = mix( new Vector3( 1f, 1f, 1f ), new Vector3( seat.y, seat.z, seat.w ), 0.6f );
				power = 1f;
			}
			if ( crowned && (!rear || Now < Crown + 3.5f) ) { want = winner; tint = new Vector3( 1f, 0.93f, 0.74f ); power = 1.25f; }
			else if ( crowned )
			{
				float t = Now - Crown, side = (s & 1) == 0 ? -1f : 1f;
				want = centre + Aside() * (side * 3.5f + 7f * sin( t * 0.9f + s * 2f )) + Ahead() * (2.5f + 5f * cos( t * 0.7f + s )) + Up * (7f * max( sin( t * 0.5f + s * 3f ), 0f ));
				tint = Party.Colour( (s + (int)floor( t * 0.5f )) % 8 );
				power = 1f;
			}
			float ease = entered ? 1f : 1f - exp( -5.5f * dt );
			var aim = BeamAim[s];
			BeamAim[s] = new Vector4( mix( new Vector3( aim.x, aim.y, aim.z ), want, ease ), mix( aim.w, power * BeamPower, ease ) );
			BeamTint[s] = new Vector4( mix( new Vector3( BeamTint[s].x, BeamTint[s].y, BeamTint[s].z ), tint, ease ), lead );
		}

		for ( int s = 0; s < Shells; s++ )
		{
			int pick = -1;
			for ( int m = 0; m < 4; m++ )
			{
				int i = s + Shells * m;
				if ( i < Shows && BurstAt( i, Crown ) - Rise <= Now ) pick = i;
			}
			if ( pick < 0 || !Sparkle ) { Shell[s] = new Vector4( 0f, 0f, 0f, 1e9f ); ShellFrom[s] = new Vector4( 0f, 0f, 0f, -1f ); continue; }
			uint h = Random.Hash( (uint)(pick * 13 + 5), (uint)(Run * 7919 + 17) );
			float when = BurstAt( pick, Crown );
			var burst = new Vector3( Shell[s].x, Shell[s].y, Shell[s].z );
			bool fresh = entered || (int)ShellFrom[s].w != pick;
			if ( fresh || (Now < when && cam.IsValid() && cam.Cut) )
			{
				float side = (pick & 1) == 0 ? -1f : 1f, scale = 1f;
				float across = side * (5f + 13f * Random.Float( h )), ahead = -2f + 7f * Random.Float( h + 1u ), high = 15f + 8f * Random.Float( h + 2u );
				if ( pick < 3 ) { across = pick == 0 ? -11f : pick == 1 ? 12f : 0.5f; ahead = pick == 2 ? 0f : 3f; high = pick == 2 ? 25f : 18f; }
				if ( pick >= 13 ) { across = (pick - 15.5f) * 6.4f; high = 17f + 7f * Random.Float( h + 2u ); }
				burst = centre + Aside() * across + Ahead() * ahead + Up * high;
				if ( cam.IsValid() && cam.Forward.Length > 0.5f )
				{
					var fwd = cam.Forward.Normal;
					var right = cross( fwd, Up );
					right = right.Length > 0.05f ? right.Normal : Aside();
					var up = cross( right, fwd );
					float tall = tan( radians( clamp( cam.Fov, 10f, 100f ) ) * 0.5f ), broad = tall * 1.7f;
					float spot = pick < 3 ? (pick - 1) * 0.55f : pick >= 13 ? (pick - 15.5f) * 0.3f : side * (0.15f + 0.6f * Random.Float( h ));
					for ( int c = 0; c < 9; c++ )
					{
						float far = c < 3 ? 36f : c < 6 ? 23f : 13f;
						float lean = spot * (c % 3 == 0 ? 1f : c % 3 == 1 ? -0.6f : 0.2f), rise = 0.2f + 0.55f * Random.Float( h + 5u + (uint)c );
						var way = (fwd + right * (lean * broad) + up * (rise * tall)).Normal;
						var at = cam.Eye + way * far;
						if ( at.y < Ground + 7f || at.y > Ground + 36f ) continue;
						if ( Scene.Occluded( Isl.ToSbox( cam.Eye ), Isl.DirToSbox( way ), (far + 2f) / Isl.Inch ) ) continue;
						burst = at; scale = clamp( far / 30f, 0.45f, 1f );
						break;
					}
				}
				var foot = burst + Aside() * (side * 4f) + Ahead() * -3f;
				ShellFrom[s] = new Vector4( foot.x, scale, foot.z, pick );
			}
			int kind = pick < 3 ? (pick == 1 ? Ring : Peony) : (pick + Run) % 4;
			var tint = pick == 0 ? new Vector3( LandingIs[Champion].y, LandingIs[Champion].z, LandingIs[Champion].w ) : pick == 2 ? Gold() : Party.Colour( (pick * 3 + Run) % 8 );
			if ( kind == Willow ) tint = new Vector3( 1f, 0.72f, 0.3f );
			if ( kind == Crackle ) tint = new Vector3( 1f, 0.9f, 0.7f );
			Shell[s] = new Vector4( burst, when );
			ShellTint[s] = new Vector4( tint, kind );
			if ( Crossed( when + 0.08f ) ) Sfx.At( Sounds.Firework, burst, pick >= 13 ? 0.7f : 0.95f, 0.88f + 0.24f * Random.Float( h + 3u ) );
		}

		GlowCount = 0;
		if ( !Glowing ) return;
		for ( int s = 0; s < Shells; s++ )
		{
			float t = Now - Shell[s].w;
			if ( t < 0f || t > 1.1f || GlowCount >= Glows ) continue;
			float bright = FireworkLight * 1.6f * exp( -3.4f * t ) * (1f - t / 1.1f);
			Glow[GlowCount] = new Vector4( Shell[s].x, Shell[s].y - 1.5f * t, Shell[s].z, 75f );
			GlowTint[GlowCount] = new Vector4( new Vector3( ShellTint[s].x, ShellTint[s].y, ShellTint[s].z ) * bright, 1f );
			GlowCount++;
		}
		if ( AlarmGlow > 0f && GlowCount < Glows )
		{
			Glow[GlowCount] = new Vector4( Car() + Up * 0.9f, 9f );
			GlowTint[GlowCount] = new Vector4( new Vector3( 1f, 0.42f, 0.05f ) * (1.5f * AlarmGlow), 0f );
			GlowCount++;
		}
		float crowning = Now - champion.w;
		if ( crowning >= 0f && crowning < 0.6f && GlowCount < Glows )
		{
			Glow[GlowCount] = new Vector4( champion.x, champion.y + 1.3f, champion.z, 18f );
			GlowTint[GlowCount] = new Vector4( new Vector3( 1f, 0.9f, 0.7f ) * (5f * exp( -8f * crowning )), 0f );
			GlowCount++;
		}
	}

	void Flashes()
	{
		PopCount = 0;
		if ( !Sparkle ) return;
		var centre = Centre();
		float buzz = min( max( Storm, Now > Crown ? 0.3f : 0.05f ), 1f );
		float chance = 0.004f + 0.3f * buzz * buzz;
		for ( int f = 0; f < 48; f++ )
		{
			float beat = Now / 0.1f + Random.Float( Random.Hash( (uint)f, 5u ) );
			float count = floor( beat ), age = (beat - count) * 0.1f;
			if ( age > 0.07f || PopCount >= Pops ) continue;
			uint h = Random.Hash( (uint)(f + 64 * (int)count), (uint)Run );
			if ( Random.Float( h ) > chance ) continue;
			float side = Random.Float( h + 1u ) < 0.5f ? -1f : 1f;
			var at = centre + Aside() * (side * (7.2f + 5.6f * Random.Float( h + 2u ))) + Ahead() * (-2.8f + 9.6f * Random.Float( h + 3u )) + Up * (1.45f + 0.35f * Random.Float( h + 4u ));
			Pop[PopCount] = new Vector4( at, age < 0.025f ? 1f : 1f - (age - 0.025f) / 0.045f );
			PopCount++;
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		bool on = Active && party.IsValid() && party.Started && party.Floor == Party.Street && party.Phase == Party.Results;
		if ( !on ) { Live = false; FlyCount = 0; LookCount = 0; GridCount = 0; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Since;
		bool entered = !Live || Now < Was - 0.5f;
		if ( entered )
		{
			Live = true; Run++; Was = Now - dt; AlarmAt = -1f; Scanned = false; Storm = 0f; Champion = 0;
			for ( int k = 0; k < Party.Max; k++ ) Seen[k] = 0;
		}
		Dt = dt; Crown = party.CrownAt; Ground = party.Ground; Playing = party.Players;
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff); LampsOn = !(fx.IsValid() && fx.LampsOff);
		FlyCount = Sparkle ? N : 0; LookCount = 64;
		Storm = max( Storm - dt * 0.5f, 0f );

		bool heap = Playing > 3;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var f = party.Finale[k];
			bool there = k < Playing && party.State[k] != Party.Absent;
			int rank = (int)f.x;
			var spot = Party.FinaleSpot( rank, Playing );
			var tint = party.Tint[k];
			if ( there && rank == 0 ) Champion = k;
			if ( there && f.z > 1.5f && Seen[k] == 0 )
			{
				Seen[k] = 1;
				float when = entered ? f.y : Now;
				Landing[k] = new Vector4( spot.x, Ground + spot.y, spot.z, when );
				if ( (rank >= 3 || !heap) && (AlarmAt < 0f || when < AlarmAt) ) AlarmAt = when;
				if ( !entered && rank < 3 )
				{
					Sfx.Flat( Sounds.CrowdCheer, rank == 0 ? 1f : rank == 1 ? 0.62f : 0.4f, rank == 0 ? 1f : rank == 1 ? 1.03f : 1.07f );
					if ( rank == 0 ) Sfx.Flat( Sounds.Win, 0.9f, 1f );
					Storm = max( Storm, rank == 0 ? 2f : rank == 1 ? 1.15f : 1f );
				}
			}
			else if ( Seen[k] == 0 ) Landing[k] = new Vector4( spot.x, Ground + spot.y, spot.z, 1e9f );
			LandingIs[k] = new Vector4( there ? rank : 99f, tint.x, tint.y, tint.z );
			if ( there && Crossed( f.y - Party.FinaleDrop + 0.1f ) && rank == Playing - 1 ) Sfx.Flat( Sounds.CrowdOoh, 0.7f, 1.05f );
		}
		Cues( party, entered );
		Lights( dt, entered );
		Flashes();
		Was = Now;
	}

	static void Tumble( uint h, float age, out Vector3 along, out Vector3 normal )
	{
		float turn = Random.Float( h + 20u ) * Tau, tilt = (Random.Float( h + 21u ) - 0.5f) * 1.3f;
		along = new Vector3( cos( turn ) * cos( tilt ), sin( tilt ), sin( turn ) * cos( tilt ) );
		var side = normalize( cross( along, Up ) );
		var other = cross( along, side );
		float spin = Random.Float( h + 22u ) * Tau + age * (5f + 9f * Random.Float( h + 23u )) * (Random.Float( h + 24u ) < 0.5f ? -1f : 1f);
		normal = side * cos( spin ) + other * sin( spin );
	}

	Vector3 Wind( Vector3 p ) => Aside() * (0.45f * sin( Now * 0.31f ))
		+ new Vector3( sin( p.z * 0.37f + Now * 0.8f + p.y * 0.5f ), 0.25f * sin( p.x * 0.4f - Now * 0.6f ), cos( p.x * 0.33f - Now * 0.55f + p.y * 0.4f ) ) * 0.7f;

	Vector3 Aim( int cannon, uint h, float spread )
	{
		var inward = Centre() + Ahead() * 1.5f - Muzzle( cannon );
		inward = new Vector3( inward.x, 0f, inward.z ).Normal;
		return (Up + inward * 0.34f + Random.InSphere( h ) * spread).Normal;
	}

	float Birth( int i, out int key )
	{
		key = 1;
		if ( i < Papers ) return ShotAt( i / PerShot ) + 0.1f * Random.Float( Random.Hash( (uint)i, 77u ) );
		if ( i < RibbonFrom )
		{
			float first = Crown + 0.6f + DriftEvery * Random.Float( Random.Hash( (uint)i, 78u ) );
			float last = floor( (Crown + Party.FinaleHold - 4f - first) / DriftEvery );
			float cycle = min( floor( (Now - first) / DriftEvery ), last );
			if ( cycle < 0f ) return 1e9f;
			key = (int)cycle + 1;
			return first + cycle * DriftEvery;
		}
		if ( i < BitFrom ) { int ribbon = (i - RibbonFrom) / Links; return ShotAt( ribbon / 3 ) + 0.03f * (ribbon % 3); }
		if ( i < GlitterFrom ) return Landing[(i - BitFrom) / PerSeat].w;
		return Landing[Champion].w;
	}

	void Launch( int i, uint h, out Vector3 at, out Vector3 go )
	{
		var centre = Centre();
		if ( i < Papers )
		{
			int cannon = (i / PerShot) % 4;
			var way = Aim( cannon, h + 1u, 0.42f );
			at = Muzzle( cannon ) + way * (0.4f * Random.Float( h + 2u ));
			go = way * (8f + 15f * pow( Random.Float( h + 3u ), 0.7f ));
		}
		else if ( i < RibbonFrom )
		{
			at = centre + Aside() * (24f * Random.Float( h + 1u ) - 12f) + Ahead() * (14f * Random.Float( h + 2u ) - 4.5f) + Up * (9.5f + 4f * Random.Float( h + 3u ));
			go = new Vector3( 0f, -0.5f, 0f ) + Random.InSphere( h + 4u ) * 0.4f;
		}
		else if ( i < BitFrom )
		{
			int ribbon = (i - RibbonFrom) / Links, cannon = (ribbon / 3) % 4;
			uint hr = Random.Hash( (uint)(ribbon * 31 + 7), (uint)Run );
			at = Muzzle( cannon );
			go = (i - RibbonFrom) % Links == 0 ? Aim( cannon, hr, 0.3f ) * (12f + 5f * Random.Float( hr + 5u )) : Vector3.Zero;
		}
		else if ( i < GlitterFrom )
		{
			int seat = (i - BitFrom) / PerSeat;
			var spot = Landing[seat];
			float rank = LandingIs[seat].x, turn = Tau * Random.Float( h + 1u ), fast = Random.Float( h + 2u ), high = Random.Float( h + 3u );
			var out2 = new Vector3( sin( turn ), 0f, cos( turn ) );
			var from = new Vector3( spot.x, spot.y, spot.z );
			if ( rank > 2.5f ) { at = from + out2 * (0.35f * fast) + Up * 0.2f; go = out2 * (1.2f + 3.5f * fast) + Up * (2.5f + 4.5f * high); }
			else { at = from + out2 * 0.4f + Up * 0.06f; go = (out2 * (3.5f + 6f * fast) + Up * (1f + 3.5f * high)) * (rank < 0.5f ? 1.5f : 1f); }
		}
		else
		{
			var spot = Landing[Champion];
			float turn = Tau * Random.Float( h + 1u );
			var out2 = new Vector3( sin( turn ), 0f, cos( turn ) );
			at = new Vector3( spot.x, spot.y - 0.2f, spot.z ) + out2 * 1.5f;
			go = (Up + out2 * 0.55f + Random.InSphere( h + 2u ) * 0.25f).Normal * (6f + 6f * Random.Float( h + 3u ));
		}
	}

	[Kernel( Stage = KernelStage.AfterOpaque, Threads = 64, Local = 64, Count = nameof( LookCount ) )]
	void Look( uint id )
	{
		if ( id != 0u ) return;
		var rot = Camera.Main.WorldRotation;
		Eye = Isl.FromSbox( Camera.Main.WorldPosition );
		Fwd = Isl.DirFromSbox( rot.Forward ).Normal; Rgt = Isl.DirFromSbox( rot.Right ).Normal; Upw = Isl.DirFromSbox( rot.Up ).Normal;
		Lens = MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		var size = Scene.Resolution;
		int scale = size.x * size.y > Cap ? 2 : 1;
		GridW = (int)size.x / scale; GridH = (int)size.y / scale;
		GridCount = FlyCount > 0 ? min( GridW * GridH, Cap ) : 0;
	}

	[Kernel( Stage = KernelStage.AfterOpaque, Threads = Cap, Local = 256, Count = nameof( GridCount ) )]
	void Wipe( uint id )
	{
		Grid[id] = Empty;
	}

	/// <summary>One particle a thread: born when its cannon fires or its seat lands, then moved for this frame.</summary>
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = N, Local = 64, Count = nameof( FlyCount ) )]
	void Fly( uint id )
	{
		int i = (int)id;
		if ( i >= StarFrom ) return;
		int key;
		float birth = Birth( i, out key );
		int tag = Run * 8192 + key;
		uint h = Random.Hash( id * 3u + 1u, (uint)tag );
		bool ribbon = i >= RibbonFrom && i < BitFrom, debris = i >= BitFrom && i < GlitterFrom, glitter = i >= GlitterFrom;
		int link = ribbon ? (i - RibbonFrom) % Links : 0;
		if ( Tag[i] != tag )
		{
			if ( Now < birth ) return;
			Tag[i] = tag;
			float late = Now - birth;
			if ( late > 0.3f ) { Vel[i] = new Vector4( 0f, 0f, 0f, 2f ); return; }
			Vector3 at, go;
			Launch( i, h, out at, out go );
			Pos[i] = new Vector4( at + go * late, late );
			Vel[i] = new Vector4( go, 0f );
			Lay[i] = Vector4.Zero;
			return;
		}
		var vel = Vel[i];
		if ( vel.w > 1.5f ) return;
		var pos = Pos[i];
		var p = new Vector3( pos.x, pos.y, pos.z ); var v = new Vector3( vel.x, vel.y, vel.z );
		float age = pos.w + Dt;
		var crown = Landing[Champion];
		var crowned = new Vector3( crown.x, crown.y, crown.z );
		float shock = Now - crown.w;

		if ( vel.w > 0.5f )
		{
			if ( Now - Lay[i].w > RestSeconds + 1.5f ) { Vel[i] = new Vector4( 0f, 0f, 0f, 2f ); return; }
			float far = length( p - crowned );
			if ( !ribbon && shock > 0f && shock < 1.1f && far < 11f && abs( far - 12f * shock ) < 0.7f )
			{
				var away = (p - crowned + Up * 0.6f).Normal;
				Vel[i] = new Vector4( away * (2.5f + 2f * Random.Float( h + 40u )) + Up * (2f + 2.5f * Random.Float( h + 41u )), 0f );
				Pos[i] = new Vector4( p + Up * 0.04f, max( age, 1f ) );
			}
			return;
		}

		if ( link > 0 )
		{
			if ( Tag[i - 1] != tag ) return;
			var lead = Pos[i - 1];
			var ahead = new Vector3( lead.x, lead.y, lead.z );
			p += (new Vector3( 0f, -0.9f, 0f ) + Wind( p ) * 0.5f) * Dt;
			var back = p - ahead;
			float far = length( back );
			if ( far > 0.2f ) p = ahead + back * (0.2f / far);
			p = new Vector3( p.x, max( p.y, Ground + 0.02f ), p.z );
			Pos[i] = new Vector4( p, age );
			return;
		}

		float rank = debris ? LandingIs[(i - BitFrom) / PerSeat].x : 0f;
		if ( glitter || (debris && rank < 2.5f) )
		{
			float life = glitter ? 1f + 0.8f * Random.Float( h + 30u ) : 0.4f + 0.5f * Random.Float( h + 30u );
			v += (new Vector3( 0f, -6f, 0f ) - v * 1.3f) * Dt;
			p += v * Dt;
			Pos[i] = new Vector4( p, age );
			Vel[i] = new Vector4( v, age > life || p.y < Ground ? 2f : 0f );
			return;
		}

		var wind = Wind( p );
		var air = v - wind;
		Vector3 along, normal;
		Tumble( h, age, out along, out normal );
		float open = i < Papers ? smoothstep( 0.08f, 0.8f, age ) : 1f;
		float slip = debris ? 0.9f : 1.8f * open + 0.25f, drag = debris ? 3.5f : 7f * open;
		var pull = new Vector3( 0f, -9.8f, 0f ) - air * slip - normal * (dot( air, normal ) * drag);
		if ( ribbon )
		{
			pull = new Vector3( 0f, -9.8f, 0f ) - air * (0.5f + 2.5f * smoothstep( 0.3f, 1.3f, age ));
			pull += (normalize( cross( v + Up * 0.01f, Up + Aside() * 0.02f ) ) * sin( age * 6f + h % 7u ) + Up * cos( age * 5f )) * (3.5f * smoothstep( 0.2f, 0.8f, age ));
		}
		v += pull * Dt;
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var hit = Landing[k];
			float t = Now - hit.w, place = LandingIs[k].x;
			if ( place > 2.5f || t <= 0f || t > 1.3f ) continue;
			var from = p - new Vector3( hit.x, hit.y, hit.z );
			float far = length( from ) + 1e-3f;
			v += (from / far + Up * 0.45f) * ((place < 0.5f ? 34f : 10f) * (1f - t / 1.3f) * Band( far - 12f * t, 1.1f ) * Dt);
		}

		float speed = length( v ), grace = i < Papers || ribbon ? 0.5f : debris ? 0.25f : 0f;
		bool landed = false;
		var surface = Up;
		if ( v.y < 0f && age > grace && p.y < Ground + 9f && speed > 1e-3f && Scene.RayTracing )
		{
			var hit = Scene.Trace( Isl.ToSbox( p ), Isl.DirToSbox( v / speed ), (speed * Dt + 0.03f) / Isl.Inch );
			if ( hit.Hit )
			{
				var face = Isl.DirFromSbox( hit.Normal ).Normal;
				var where = Isl.FromSbox( hit.Position );
				if ( face.y > 0.55f ) { p = where + face * 0.015f; surface = face; landed = true; }
				else { p = where + face * 0.03f; v -= face * (min( dot( v, face ), 0f ) * 1.3f); }
			}
			else p += v * Dt;
		}
		else p += v * Dt;
		if ( p.y < Ground + 0.012f ) { p = new Vector3( p.x, Ground + 0.012f, p.z ); surface = Up; landed = true; }
		Pos[i] = new Vector4( p, age );
		if ( landed ) { Vel[i] = new Vector4( 0f, 0f, 0f, 1f ); Lay[i] = new Vector4( surface, Now ); }
		else Vel[i] = new Vector4( v, 0f );
	}

	/// <summary>What the lamps and the show's own lights make of a piece of paper: both faces take light, and foil glints as it turns.</summary>
	Vector3 Shade( Vector3 p, Vector3 n, Vector3 ink, float foil )
	{
		var view = (Eye - p).Normal;
		var light = new Vector3( 0.1f, 0.11f, 0.16f ) + new Vector3( 0.26f, 0.25f, 0.24f ) * (0.55f + 0.45f * abs( n.y ));
		var glint = Vector3.Zero;
		var lights = Scene.First<SyntyLights>();
		if ( LampsOn && lights.IsValid() && lights.GridReady )
		{
			var c = floor( (new Vector2( p.x, p.z ) - lights.GridOrigin) / SyntyLights.Cell );
			if ( c.x >= 0f && c.y >= 0f && c.x < SyntyLights.Cells && c.y < SyntyLights.Cells )
			{
				int cell = (int)c.y * SyntyLights.Cells + (int)c.x;
				int count = min( lights.CellCount[cell], SyntyLights.Slots ), first = cell * SyntyLights.Slots;
				for ( int k = 0; k < Loop.Rolled( SyntyLights.Slots ); k++ )
				{
					if ( k >= count ) break;
					var lamp = lights.CellLamp[first + k];
					var delta = new Vector3( lamp.x, lamp.y, lamp.z ) - p;
					float d2 = dot( delta, delta ), radius = max( lamp.w, 0.1f );
					if ( d2 >= radius * radius ) continue;
					var l = delta / sqrt( max( d2, 1e-6f ) );
					var cone = lights.CellCone[first + k];
					float spot = cone.w > 0f ? smoothstep( cone.w, mix( cone.w, 1f, 0.3f ), dot( l * -1f, new Vector3( cone.x, cone.y, cone.z ) ) ) : 1f;
					float window = 1f - d2 / (radius * radius);
					var tint = lights.CellTint[first + k];
					var radiance = new Vector3( tint.x, tint.y, tint.z ) * (tint.w * window * window * spot);
					light += radiance * (0.2f + 0.8f * abs( dot( n, l ) ));
					glint += radiance * (pow( abs( dot( n, (l + view).Normal ) ), 48f ) * foil);
				}
			}
		}
		if ( Glowing )
		{
			for ( int k = 0; k < Loop.Rolled( Glows ); k++ )
			{
				if ( k >= GlowCount ) break;
				var delta = new Vector3( Glow[k].x, Glow[k].y, Glow[k].z ) - p;
				float d2 = dot( delta, delta ), reach = Glow[k].w;
				if ( d2 >= reach * reach ) continue;
				var l = delta / sqrt( max( d2, 1e-4f ) );
				float window = 1f - d2 / (reach * reach);
				var radiance = new Vector3( GlowTint[k].x, GlowTint[k].y, GlowTint[k].z ) * (window * window);
				light += radiance * (0.25f + 0.75f * abs( dot( n, l ) ));
				glint += radiance * (pow( abs( dot( n, (l + view).Normal ) ), 48f ) * foil);
			}
			for ( int s = 0; s < Beams; s++ )
			{
				float power = BeamAim[s].w;
				if ( power < 0.02f ) continue;
				var from = BeamFrom( s );
				var axis = (new Vector3( BeamAim[s].x, BeamAim[s].y, BeamAim[s].z ) - from).Normal;
				var off = p - from;
				float run = dot( off, axis );
				if ( run < 0.3f ) continue;
				float wide = 0.12f + run * Spread, cone = 1f - smoothstep( wide * 0.7f, wide, length( off - axis * run ) );
				var radiance = new Vector3( BeamTint[s].x, BeamTint[s].y, BeamTint[s].z ) * (power * 0.8f * cone / (1f + run * run * 0.003f));
				light += radiance * (0.3f + 0.7f * abs( dot( n, axis ) ));
				glint += radiance * (pow( abs( dot( n, (view - axis).Normal ) ), 48f ) * foil);
			}
		}
		light /= 1f + 0.55f * max( light.x, max( light.y, light.z ) );
		return mix( ink, ink * ink, 0.5f ) * (light * 1.4f) + min( glint, new Vector3( 5f, 5f, 5f ) ) * mix( ink, new Vector3( 1f, 1f, 1f ), 0.5f );
	}

	Vector3 Trail( Vector3 from, Vector3 way, float fast, float drag, float fall, float t )
	{
		float gone = (1f - exp( -drag * t )) / drag;
		return from + way * (fast * gone) - Up * (fall / drag * (t - gone));
	}

	Vector3 Climb( int s, float u )
	{
		var from = ShellFrom[s]; var to = Shell[s];
		float a = 1f - clamp( u, 0f, 1f );
		return mix( new Vector3( from.x, Ground, from.z ), new Vector3( to.x, to.y, to.z ), 1f - a * a ) + Aside() * (0.3f * sin( u * 11f + s ));
	}

	/// <summary>A firework's rocket, its embers and its stars, each where the clock puts it: nothing of them is kept.</summary>
	bool Star( int i, out Vector3 at, out Vector3 half, out Vector3 side, out Vector3 tone )
	{
		at = Vector3.Zero; half = Vector3.Zero; side = Vector3.Zero; tone = Vector3.Zero;
		int s = (i - StarFrom) / PerShell, j = (i - StarFrom) % PerShell;
		if ( s >= Shells ) return false;
		var shell = Shell[s];
		if ( shell.w > 1e8f ) return false;
		int show = (int)ShellFrom[s].w, kind = (int)ShellTint[s].w;
		var tint = new Vector3( ShellTint[s].x, ShellTint[s].y, ShellTint[s].z );
		float t = Now - shell.w;
		uint h = Random.Hash( (uint)(i * 5 + 2), (uint)(show * 977 + Run * 31) );
		Vector3 tail;
		float wide = 0.11f;
		if ( j < Embers )
		{
			float u = (t + Rise) / Rise;
			if ( j == 0 )
			{
				if ( t >= 0f ) return false;
				at = Climb( s, u ); tail = Climb( s, u - 0.06f );
				tone = new Vector3( 1f, 0.85f, 0.6f ) * 5f;
			}
			else
			{
				float left = j / (float)Embers, age = (u - left) * Rise;
				if ( age < 0f || age > 0.55f ) return false;
				at = Climb( s, left ) + (Random.InSphere( h ) * 0.5f - Up * (0.6f + 1.2f * age)) * age;
				tail = at + Up * 0.12f;
				tone = new Vector3( 1f, 0.5f, 0.15f ) * (3f * (1f - age / 0.55f));
				wide = 0.07f;
			}
		}
		else
		{
			float life = (kind == Willow ? 2.3f : kind == Crackle ? 1.6f : 1.45f) + 0.25f * Random.Float( h + 1u );
			if ( t < 0f || t > life ) return false;
			float fast = (kind == Willow ? 9f : kind == Crackle ? 11f : kind == Ring ? 12f : 13f) * ShellFrom[s].y, drag = kind == Willow ? 1f : kind == Crackle ? 2.2f : 1.7f;
			float fall = kind == Willow ? 3.4f : 2.2f, streak = kind == Willow ? 0.45f : 0.09f;
			var way = Random.Direction( h + 2u );
			var ink = tint;
			bool core = Random.Float( h + 3u ) < 0.25f;
			if ( kind == Ring )
			{
				float turn = Tau * ((j - Embers) % 62) / 62f, lean = 0.5f + 0.6f * Random.Float( Random.Hash( (uint)show, 7u ) );
				way = Aside() * cos( turn ) + (Up * cos( lean ) + Ahead() * sin( lean )) * sin( turn );
				if ( j % 3 == 0 ) { fast *= 0.55f; ink = new Vector3( 1f, 0.95f, 0.85f ); }
			}
			else if ( kind == Peony ) { fast *= core ? 0.5f : 0.92f + 0.08f * Random.Float( h + 4u ); if ( core ) ink = mix( Gold(), new Vector3( 1f, 1f, 1f ), 0.4f ); }
			else if ( kind == Willow ) { fast *= 0.6f + 0.4f * Random.Float( h + 4u ); ink = mix( tint, new Vector3( 1f, 0.35f, 0.08f ), clamp( t / life, 0f, 1f ) ); wide = 0.08f; }
			else fast *= pow( Random.Float( h + 4u ), 0.33f );
			var from = new Vector3( shell.x, shell.y, shell.z );
			at = Trail( from, way, fast, drag, fall, t ); tail = Trail( from, way, fast, drag, fall, max( t - streak, 0f ) );
			float fade = 1f - pow( t / life, 3f ), blink = Random.Float( Random.Hash( (uint)i, (uint)(Now * 26f) ) );
			if ( kind == Crackle && t > 0.5f ) fade *= blink < 0.3f ? 2.6f : 0.04f;
			else if ( t > 0.55f * life ) fade *= 0.55f + 0.9f * blink;
			tone = ink * ink * (10f * fade);
		}
		var run = at - tail;
		at = (at + tail) * 0.5f; half = run * 0.5f;
		if ( length( half ) < wide * 0.5f ) half = Up * (wide * 0.5f);
		side = normalize( cross( half, at - Eye ) ) * (wide * 0.5f);
		return true;
	}

	bool Unseen( Vector3 at )
	{
		var d = at - Eye;
		float z = dot( d, Fwd );
		return z < 0.6f || abs( dot( d, Upw ) ) > z * Lens * 1.15f + 0.5f || abs( dot( d, Rgt ) ) * GridH > (z * Lens * 1.15f + 0.5f) * GridW;
	}

	void Raster( uint id, Vector3 at, Vector3 half, Vector3 side, Vector4 tone )
	{
		var d = at - Eye;
		float z = dot( d, Fwd );
		if ( z < 0.6f || GridCount <= 0 ) return;
		float x = dot( d, Rgt ) / z, y = dot( d, Upw ) / z, focal = 0.5f * GridH / Lens;
		var c = new Vector2( GridW * 0.5f + x * focal, GridH * 0.5f + y * focal );
		var e1 = new Vector2( dot( half, Rgt ) - x * dot( half, Fwd ), dot( half, Upw ) - y * dot( half, Fwd ) ) * (focal / z);
		var e2 = new Vector2( dot( side, Rgt ) - x * dot( side, Fwd ), dot( side, Upw ) - y * dot( side, Fwd ) ) * (focal / z);
		float l1 = length( e1 ), thin = 1f;
		if ( l1 < 0.45f ) { e1 = new Vector2( 0.45f, 0f ); l1 = 0.45f; }
		float det = e1.x * e2.y - e1.y * e2.x;
		if ( abs( det ) < 0.45f * l1 )
		{
			thin = max( abs( det ) / (0.45f * l1), tone.w > 0.5f ? 0.6f : 0.3f );
			e2 = new Vector2( -e1.y, e1.x ) * (0.45f / l1);
			det = e1.x * e2.y - e1.y * e2.x;
		}
		else if ( tone.w > 0.5f && abs( det ) > 1.5f * l1 )
		{
			e2 *= 1.5f * l1 / abs( det );
			det = e1.x * e2.y - e1.y * e2.x;
		}
		float l2 = length( e2 );
		var reach = new Vector2( abs( e1.x ) + abs( e2.x ) + 0.5f, abs( e1.y ) + abs( e2.y ) + 0.5f );
		if ( c.x + reach.x < 0f || c.y + reach.y < 0f || c.x - reach.x >= GridW || c.y - reach.y >= GridH ) return;
		if ( c.x > 0f && c.y > 0f && c.x < GridW && c.y < GridH )
		{
			float seen = Scene.Color.Depth( new Vector2( c.x / GridW, c.y / GridH ) );
			if ( seen < 1e29f && seen * Isl.Inch < length( d ) - max( length( half ) + length( side ), 0.3f ) ) return;
		}
		Tone[id] = tone;
		uint packed = ((uint)(clamp( log2( 1f + z ) / log2( 501f ), 0f, 1f ) * 32766f) << 17) | (id << 3);
		int x0 = max( (int)floor( c.x - reach.x ), 0 ), y0 = max( (int)floor( c.y - reach.y ), 0 );
		int x1 = min( min( (int)floor( c.x + reach.x ), GridW - 1 ), x0 + Span - 1 ), y1 = min( min( (int)floor( c.y + reach.y ), GridH - 1 ), y0 + Span - 1 );
		float inv = 1f / det, alongEdge = abs( det ) / l2, acrossEdge = abs( det ) / l1;
		for ( int row = y0; row <= y1; row++ )
			for ( int column = x0; column <= x1; column++ )
			{
				var q = new Vector2( column + 0.5f, row + 0.5f ) - c;
				float u = (q.x * e2.y - q.y * e2.x) * inv, w = (e1.x * q.y - e1.y * q.x) * inv;
				float cover = clamp( (1f - abs( u )) * alongEdge + 0.5f, 0f, 1f ) * clamp( (1f - abs( w )) * acrossEdge + 0.5f, 0f, 1f ) * thin;
				if ( cover < 0.1f ) continue;
				Atomic.Min( ref Grid[row * GridW + column], packed | (uint)clamp( cover * 7f + 0.5f, 1f, 7f ) );
			}
	}

	/// <summary>One particle a thread: its quad as the camera sees it, lit once, written into the grid wherever it is the nearest.</summary>
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = N, Local = 64, Count = nameof( FlyCount ) )]
	void Splat( uint id )
	{
		int i = (int)id;
		Vector3 at, half, side, tone;
		if ( i >= StarFrom )
		{
			if ( Star( i, out at, out half, out side, out tone ) ) Raster( id, at, half, side, new Vector4( tone, 1f ) );
			return;
		}
		if ( Tag[i] / 8192 != Run ) return;
		var vel = Vel[i];
		if ( vel.w > 1.5f ) return;
		var pos = Pos[i];
		var p = new Vector3( pos.x, pos.y, pos.z );
		if ( Unseen( p ) ) return;
		float age = pos.w;
		int key;
		float birth = Birth( i, out key );
		uint h = Random.Hash( id * 3u + 1u, (uint)(Run * 8192 + key) );
		bool ribbon = i >= RibbonFrom && i < BitFrom, debris = i >= BitFrom && i < GlitterFrom, glitter = i >= GlitterFrom;
		if ( ribbon )
		{
			int link = (i - RibbonFrom) % Links, strand = (i - RibbonFrom) / Links;
			if ( link == 0 || Tag[i - 1] != Tag[i] ) return;
			var lead = Pos[i - 1];
			var run = p - new Vector3( lead.x, lead.y, lead.z );
			float far = length( run );
			if ( far < 0.02f ) return;
			var one = normalize( cross( run, abs( run.y ) > 0.95f * far ? new Vector3( 1f, 0f, 0f ) : Up ) );
			var other = normalize( cross( run, one ) );
			float twist = link * 0.85f + age * 3.5f + strand;
			at = p - run * 0.5f; half = run * 0.55f;
			side = (one * cos( twist ) + other * sin( twist )) * (0.034f * PaperSize);
			uint hs = Random.Hash( (uint)(strand * 31 + 7), (uint)Run );
			var ink = Random.Float( hs + 9u ) < 0.3f ? Gold() : Party.Colour( (int)(Random.Hash( hs, 3u ) % 8u) );
			Raster( id, at, half, side, new Vector4( Shade( at, normalize( cross( run, side ) ), ink, 0.5f ), 0f ) );
			return;
		}
		float rank = debris ? LandingIs[(i - BitFrom) / PerSeat].x : 0f;
		if ( glitter || (debris && rank < 2.5f) )
		{
			var v = new Vector3( vel.x, vel.y, vel.z );
			float life = glitter ? 1f + 0.8f * Random.Float( h + 30u ) : 0.4f + 0.5f * Random.Float( h + 30u );
			float fade = clamp( 1f - age / life, 0f, 1f ), blink = Random.Float( Random.Hash( id, (uint)(Now * 30f) ) );
			half = v * 0.02f;
			if ( length( half ) < 0.02f ) half = Up * 0.02f;
			side = normalize( cross( half, p - Eye ) ) * 0.014f;
			var hot = glitter || rank < 0.5f ? Gold() : new Vector3( 1f, 0.6f, 0.22f );
			Raster( id, p, half, side, new Vector4( hot * (5f * fade * (glitter ? 0.4f + 1.2f * blink : 1f)), 1f ) );
			return;
		}

		bool resting = vel.w > 0.5f;
		float size = 1f;
		if ( resting ) size *= 1f - smoothstep( RestSeconds, RestSeconds + 1.5f, Now - Lay[i].w );
		if ( i >= DriftFrom && i < RibbonFrom ) size *= 1f - smoothstep( DriftEvery - 1.3f, DriftEvery - 0.1f, Now - birth );
		if ( size < 0.03f ) return;
		Vector3 along, normal;
		Tumble( h, age, out along, out normal );
		if ( resting )
		{
			normal = new Vector3( Lay[i].x, Lay[i].y, Lay[i].z );
			var flat = cross( normal, along );
			along = normalize( length( flat ) > 0.05f ? flat : cross( normal, new Vector3( 1f, 0f, 0.3f ) ) );
		}
		Vector3 colour;
		float foil = 0f, longer, wider;
		if ( debris )
		{
			float sort = Random.Float( h + 31u );
			colour = sort < 0.2f ? new Vector3( 0.8f, 0.8f, 0.76f ) : sort < 0.35f ? new Vector3( 0.03f, 0.03f, 0.035f ) : new Vector3( 0.5f, 0.36f, 0.2f ) * (0.7f + 0.5f * Random.Float( h + 32u ));
			longer = 0.035f + 0.05f * Random.Float( h + 33u ); wider = longer * (0.55f + 0.45f * Random.Float( h + 34u ));
		}
		else
		{
			int salvo = i < Papers ? i / PerShot / 4 : 2;
			colour = Ink( h + 35u, salvo == 0 ? 0.6f : salvo == 1 ? 0.35f : 0.12f );
			foil = Random.Float( h + 36u ) < 0.4f ? 2.4f : 0.5f;
			longer = (0.05f + 0.035f * Random.Float( h + 33u )) * PaperSize; wider = longer * (0.55f + 0.35f * Random.Float( h + 34u ));
		}
		half = along * (longer * size); side = cross( along, normal ) * (wider * size);
		Raster( id, p, half, side, new Vector4( Shade( p, normal, colour, foil ), 0f ) );
	}

	bool Hidden( Vector3 p, Vector3 n, Vector3 to, float run ) => Scene.Occluded( Isl.ToSbox( p + n * 0.04f ), Isl.DirToSbox( to ), max( run - 0.9f, 0.05f ) / Isl.Inch );

	/// <summary>The searchlights' pools and the show's lights (a firework's flash, the alarm's orange, the crowning's) on what they reach.</summary>
	Vector3 Lit( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var col = Vector3.Zero;
		for ( int s = 0; s < Beams; s++ )
		{
			float power = BeamAim[s].w;
			if ( power < 0.02f ) continue;
			var from = BeamFrom( s );
			var delta = from - p;
			float run = delta.Length;
			var l = delta / run;
			float facing = dot( n, l );
			if ( facing <= 0f ) continue;
			var axis = (new Vector3( BeamAim[s].x, BeamAim[s].y, BeamAim[s].z ) - from).Normal;
			float reach = dot( delta * -1f, axis );
			if ( reach < 0.3f ) continue;
			float wide = 0.12f + reach * Spread, cone = 1f - smoothstep( wide * 0.7f, wide, length( delta * -1f - axis * reach ) );
			if ( cone < 0.002f || Hidden( p, n, l, run ) ) continue;
			col += albedo * new Vector3( BeamTint[s].x, BeamTint[s].y, BeamTint[s].z ) * (power * 1.5f * cone * facing / (1f + run * run * 0.003f));
		}
		for ( int k = 0; k < Loop.Rolled( Glows ); k++ )
		{
			if ( k >= GlowCount ) break;
			var delta = new Vector3( Glow[k].x, Glow[k].y, Glow[k].z ) - p;
			float d2 = dot( delta, delta ), reach = Glow[k].w;
			if ( d2 >= reach * reach ) continue;
			float run = sqrt( max( d2, 1e-4f ) ), window = 1f - d2 / (reach * reach);
			var l = delta / run;
			var radiance = new Vector3( GlowTint[k].x, GlowTint[k].y, GlowTint[k].z ) * (window * window * (0.12f + 0.88f * max( dot( n, l ), 0f )));
			if ( max( radiance.x, max( radiance.y, radiance.z ) ) < 0.004f ) continue;
			if ( GlowTint[k].w > 0.5f && max( radiance.x, max( radiance.y, radiance.z ) ) > 0.05f && dot( n, l ) > 0f && Hidden( p, n, l, min( run, 60f ) ) ) radiance *= 0.12f;
			col += albedo * radiance;
		}
		return col;
	}

	/// <summary>The marks a landing leaves on the ground: the heap's dusty ring, a podium step's hard one in its owner's colour, the winner's great pair and its flash.</summary>
	Vector3 Rings( Vector3 p )
	{
		var col = Vector3.Zero;
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var hit = Landing[k];
			float age = Now - hit.w;
			if ( age < 0f || age > 1.1f || p.y > hit.y + 0.4f || p.y < hit.y - 2.6f ) continue;
			float far = length( new Vector2( p.x - hit.x, p.z - hit.z ) );
			var seat = new Vector3( LandingIs[k].y, LandingIs[k].z, LandingIs[k].w );
			int rank = (int)LandingIs[k].x;
			if ( rank >= 3 ) col += new Vector3( 0.5f, 0.42f, 0.3f ) * (0.3f * Band( far - 0.4f - 2.2f * Ease( age / 0.55f ), 0.3f ) * clamp( 1f - age / 0.8f, 0f, 1f ));
			else if ( rank > 0 ) col += (seat * 2.4f + new Vector3( 0.4f, 0.4f, 0.4f )) * (Band( far - 0.3f - 2.8f * Ease( age / 0.4f ), 0.07f ) * clamp( 1f - age / 0.55f, 0f, 1f ));
			else
			{
				float fade = clamp( 1f - age / 1f, 0f, 1f );
				col += mix( Gold(), new Vector3( 1f, 1f, 1f ), 0.5f ) * (5f * Band( far - 0.4f - 10f * Ease( age / 0.85f ), 0.14f ) * fade);
				col += seat * (2.5f * Band( far - 7f * Ease( (age - 0.12f) / 0.85f ), 0.1f ) * fade * step( 0.12f, age ));
				col += new Vector3( 1f, 0.9f, 0.7f ) * (4f * (1f - smoothstep( 0f, 2.6f, far )) * exp( -age * 10f ));
			}
		}
		return col;
	}

	/// <summary>The winner's shockwave bends what is seen through its front as it runs out over the street.</summary>
	Vector3 Warp( Vector3 col, Vector2 uv, Vector3 p )
	{
		var hit = Landing[Champion];
		float age = Now - hit.w;
		if ( age <= 0f || age > 0.9f ) return col;
		var from = new Vector3( hit.x, hit.y, hit.z );
		float bend = Band( length( p - from ) - 0.5f - 11f * Ease( age / 0.9f ), 0.55f ) * (1f - age / 0.9f);
		if ( bend < 0.03f ) return col;
		var away = uv - Render.WorldToScreen( Isl.ToSbox( from ) );
		float far = length( away );
		if ( far < 1e-4f ) return col;
		var bent = clamp( uv - away / far * (0.014f * bend), new Vector2( 0.001f, 0.001f ), new Vector2( 0.999f, 0.999f ) );
		return Scene.Color.Sample( bent ).Rgb * (1f + 0.35f * bend);
	}

	/// <summary>A searchlight's light in the air between the eye and the pixel: the chord the view ray cuts through its cone.</summary>
	Vector3 Shafts( Vector3 eye, Vector3 view, float depth )
	{
		var col = Vector3.Zero;
		for ( int s = 0; s < Beams; s++ )
		{
			float power = BeamAim[s].w;
			if ( power < 0.02f ) continue;
			var from = BeamFrom( s );
			var axis = (new Vector3( BeamAim[s].x, BeamAim[s].y, BeamAim[s].z ) - from).Normal;
			var w = eye - from;
			float b = dot( view, axis ), d = dot( view, w ), e = dot( axis, w ), slant = 1f - b * b;
			if ( slant < 0.03f ) continue;
			float along = min( (b * e - d) / slant, depth );
			if ( along < 0f ) continue;
			var q = eye + view * along - from;
			float run = dot( q, axis );
			float end = axis.y < -0.05f ? (from.y - Ground) / -axis.y : 55f;
			if ( run < 0.25f || run > end ) continue;
			float wide = 0.12f + run * Spread, off = (q - axis * run).Length;
			if ( off >= wide ) continue;
			float core = 1f - off * off / (wide * wide);
			float chord = min( 2f * wide * sqrt( core ) / sqrt( slant ), 4.5f );
			float motes = 0.8f + 0.2f * sin( run * 1.9f - Now * 2.3f + s * 2f );
			col += new Vector3( BeamTint[s].x, BeamTint[s].y, BeamTint[s].z ) * (power * BeamHaze * chord * core * core * motes / (1f + run * run * 0.006f));
		}
		for ( int k = 0; k < Loop.Rolled( Glows ); k++ )
		{
			if ( k >= GlowCount ) break;
			if ( GlowTint[k].w < 0.5f ) continue;
			var hub = new Vector3( Glow[k].x, Glow[k].y, Glow[k].z ) - eye;
			float along = dot( hub, view );
			if ( along < 0f ) continue;
			float near = length( hub - view * along );
			col += new Vector3( GlowTint[k].x, GlowTint[k].y, GlowTint[k].z ) * (0.07f * exp( -near * near / 40f ) * (along < depth ? 1f : 0.35f));
		}
		return col;
	}

	/// <summary>What a landing throws up: the heap's dust and the podium's, rolling out and thinning.</summary>
	Vector3 Dust( Vector3 col, Vector3 eye, Vector3 view, float depth )
	{
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var hit = Landing[k];
			float age = Now - hit.w;
			if ( age < 0f || age > 1.5f ) continue;
			int rank = (int)LandingIs[k].x;
			var from = new Vector3( hit.x, hit.y, hit.z );
			var hub = from + Up * 0.6f - eye;
			float along = dot( hub, view );
			float throwOut = rank >= 3 ? 1.7f : rank == 0 ? 4.2f : 1.2f, thick = rank >= 3 ? 0.6f : rank == 0 ? 0.3f : 0.32f;
			if ( along < 0f || length( hub - view * along ) > throwOut + 2.2f ) continue;
			float a = age / 1.5f, fade = (1f - a) * (1f - a);
			var dusty = new Vector3( 0.2f, 0.18f, 0.16f ) + col * 0.55f;
			for ( int j = 0; j < 6; j++ )
			{
				float turn = Tau * (j + Random.Float( Random.Hash( (uint)(k * 8 + j), (uint)Run ) )) / 6f;
				var puff = from + new Vector3( sin( turn ), 0f, cos( turn ) ) * (0.3f + throwOut * Ease( age / 0.9f )) + Up * (0.25f + 0.55f * age) - eye;
				float deep = dot( puff, view ), size = 0.4f + 0.85f * age;
				if ( deep < 0f || deep - size > depth ) continue;
				var miss = puff - view * deep;
				var on = eye + view * deep;
				float body = exp( -dot( miss, miss ) / (size * size) ) * (0.55f + 0.45f * FloodSea.Noise( new Vector2( on.x * 2.6f + on.z * 2.1f + j, on.y * 2.4f - age * 2.5f ) ));
				col = mix( col, dusty, clamp( body * fade * thick * clamp( (depth - deep + size) / size, 0f, 1f ) * smoothstep( 1f, 4f, deep ), 0f, 0.85f ) );
			}
		}
		return col;
	}

	Vector3 Paper( Vector3 col, Vector2 uv, Vector3 view, float depth )
	{
		if ( GridCount <= 0 ) return col;
		int x = clamp( (int)(uv.x * GridW), 0, GridW - 1 ), y = clamp( (int)(uv.y * GridH), 0, GridH - 1 );
		uint cell = Grid[y * GridW + x];
		if ( cell == Empty ) return col;
		float z = exp2( (float)(cell >> 17) / 32766f * log2( 501f ) ) - 1f;
		if ( z / max( dot( view, Fwd ), 0.05f ) > depth + 0.03f ) return col;
		var tone = Tone[(int)((cell >> 3) & 0x3fffu)];
		float cover = (float)(cell & 7u) / 7f;
		var ink = new Vector3( tone.x, tone.y, tone.z );
		return tone.w > 0.5f ? col + ink * cover : mix( col, ink, cover );
	}

	/// <summary>The crowd's camera flashes and the alarm car's lamps: small lights seen straight on, with their glare.</summary>
	Vector3 Glare( Vector3 eye, Vector3 view, float depth )
	{
		var col = Vector3.Zero;
		if ( Sparkle )
			for ( int k = 0; k < Loop.Rolled( Pops ); k++ )
			{
				if ( k >= PopCount ) break;
				var hub = new Vector3( Pop[k].x, Pop[k].y, Pop[k].z ) - eye;
				float along = dot( hub, view );
				if ( along < 0f || along > depth + 0.45f ) continue;
				var miss = hub - view * along;
				float across = dot( miss, Rgt ), high = dot( miss, Upw ), near = across * across + high * high;
				float glare = exp( -near / 0.008f ) + 0.14f * exp( -near / 0.16f ) + 0.5f * exp( -high * high / 0.0025f ) * exp( -across * across / 0.7f );
				col += new Vector3( 1f, 0.98f, 0.95f ) * (12f * Pop[k].w * glare);
			}
		if ( Glowing && AlarmGlow > 0f )
			for ( int k = 0; k < 4; k++ )
			{
				if ( Blinker[k].w < 0.5f ) continue;
				var hub = new Vector3( Blinker[k].x, Blinker[k].y, Blinker[k].z ) - eye;
				float along = dot( hub, view );
				if ( along < 0f || along > depth + 0.4f ) continue;
				float near = dot( hub - view * along, hub - view * along );
				col += new Vector3( 1f, 0.42f, 0.04f ) * (AlarmGlow * (8f * exp( -near / 0.02f ) + 0.9f * exp( -near / 0.5f )));
			}
		return col;
	}

	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var view = Isl.DirFromSbox( px.ViewDir ).Normal;
		bool sky = px.Depth > 1e29f;
		float depth = sky ? 1e6f : px.Depth * Isl.Inch;
		var col = px.Color.Rgb;
		if ( !sky )
		{
			var p = eye + view * depth;
			var off = p - Centre();
			if ( off.y > -2f && off.y < 30f && off.x * off.x + off.z * off.z < 4900f )
			{
				if ( Sparkle ) col = Warp( col, px.Uv, p );
				var albedo = Scene.Albedo.Sample( px.Uv );
				var n = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
				if ( albedo.a >= 0.5f && n.Length > 0.5f )
				{
					n = n.Normal;
					if ( Glowing ) col += Lit( p, n, albedo.Rgb );
					if ( Sparkle && n.y > 0.5f ) col += Rings( p );
				}
			}
		}
		if ( Glowing ) col += Shafts( eye, view, depth );
		if ( Sparkle ) { col = Dust( col, eye, view, depth ); col = Paper( col, px.Uv, view, depth ); }
		col += Glare( eye, view, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
