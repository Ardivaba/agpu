/// <summary>
/// Room 8, The Instrument: her dad's piano, built into the walls. The walls, floor and ceiling are a living
/// reaction-diffusion skin (Gray-Scott, two steps a frame on the GPU) and the room is a playable instrument: every
/// collision in it plays a note. Footsteps, punches (left mouse), the twelve ivory and ebony balls bouncing off the
/// walls and each other, a ball kicked by Terry: each one is a note in D minor pentatonic (with her dad's F, flat by
/// 40 cents), its pitch by where it happened (round the room, and an octave up in the upper half), its timbre by what
/// hit what (felt for feet, a piano hammer for fists, a marimba for a ball on a wall, a glass bell for two balls), its
/// loudness and brightness by the impact speed. Right mouse throws a ball.
///
/// One GPU state drives both halves: every note goes into a ring of strikes (NoteAt...). The pattern reads it (a strike
/// seeds the skin and pushes it into coral growth, a ripple runs out from it), and every strike plays a recorded
/// sample at its pitch (a sampler: Sound(), Code/Sfx.gs), and the sound reads the pattern back: a note struck on dense pattern rings
/// louder, and the pad under the room swells with how much of the skin is alive (Activity).
///
/// The pattern lives in view 5's image ("view:5", 1024 x 576 or 512 x 288, RGBA16F): a view camera parked far under the room renders
/// nothing but this show's screen pass, which, inside that view, steps the reaction (React) from the view's previous
/// image. The four walls are one strip (rows 0-127, continuous round the corners), the floor and ceiling tiles sit
/// under it. Bodies: the balls and six static slabs that hold them in are spawned once, into explicit physics slots
/// 1280..1311 (InstrumentBodies.glsl), and never destroyed. Collisions are read from the GPU's own contact list
/// (Physics.Contacts on each ball: impact speed, point, the other body).
/// </summary>
[Title( "The Instrument" ), Category( "Hypercube" ), Icon( "piano" ), RenderOrder( 100 )]
public sealed class Instrument : RoomShow
{
	// ---------------------------------------------------------------- the counts and the bodies
	public const int Balls = 12;
	public const int BallSlot = 1280, SlabSlot = 1304;      // balls 1280..1291, slabs 1304..1309 (reserved: 1280..1311)
	public const float BallRadius = 10, BallMass = 3;
	public const int Voices = 16;
	public const int PatternView = 5;
	/// <summary>The pattern's layout follows view 5's size (W x H): a wall is Band = W / 4 texels across, Texel inches each.</summary>
	int Band => (int)Pattern.Size.x / 4;
	float Texel => 2 * Half / Band;
	public const int Foot = 0, Fist = 1, Ball = 2, Clack = 3, Kick = 4;
	/// <summary>D minor pentatonic in semitones over D: D F G A C. Her dad's F is 40 cents flat (STORY K13).</summary>
	static readonly float[] Scale = { 0, 2.6f, 5, 7, 10 };
	public const float Root = 146.83f;   // D3
	const bool ShowPattern = false;      // debug: the raw pattern in the corner of the screen
	/// <summary>A note kind: June's hum (the phrase player). It lights its place on the wall and grows nothing.</summary>
	public const int Hum = 5;
	/// <summary>DeathCause: burned on live coral.</summary>
	public const int CauseCoral = 1;
	/// <summary>No chime on the solve: the room plays the tune back and the hatch opens on its last note.</summary>
	protected override float SolveVolume => 0;

	// ---------------------------------------------------------------- the puzzle: "Play it back" (PUZZLES.md 8, PUZZLE_RESEARCH.md 7.3.8)
	/// <summary>
	/// The three phrases, as places round the room: step k of the pitch map (k = 0..9 round the walls, 36° each, the lower
	/// half). 3, 4 and 5 notes. The third is her hold-music hum (K3) and isn't lit: he plays it by ear, on the places the
	/// first two taught him.
	/// </summary>
	static readonly int[] Phrase = { 5, 7, 8, 8, 7, 5, 3, 3, 5, 7, 8, 7 };
	static readonly int[] PhraseStart = { 0, 3, 7 };
	static readonly int[] PhraseLength = { 3, 4, 5 };
	public const int Rounds = 3;
	/// <summary>Seconds between her notes; how long after a replay she plays it again; the longest pause between his notes.</summary>
	const float NoteGap = 0.85f, ReplayEvery = 10, StrikeWindow = 3;
	/// <summary>A strike counts within this many degrees round the room of the note's place (each place is 36° wide).</summary>
	const float PlaceHalfAngle = 18;
	/// <summary>The coral burns where its heat passes BurnLevel; BurnAfter seconds standing on it kill. It only gets that
	/// hot after WrongsToBurn wrong notes in a round (a careful player never meets live coral).</summary>
	const float BurnLevel = 0.6f, BurnAfter = 1.2f;
	const int WrongsToBurn = 3;
	[State] public int Round, Matched, Wrongs;
	[State] public float PhraseAt = -100, LastMatch = -100, RecedeAt = -100, EncoreAt = -100;
	[State] int Shown, Encored;
	/// <summary>The coral burns (three wrong notes this round): it grows past BurnLevel and spreads.</summary>
	public bool Hot => Wrongs >= WrongsToBurn;
	/// <summary>x: seconds on burning coral; y: when the next sizzle may play; z: the last revive (RespawnedAt) seen here.</summary>
	[State] Vector3 Coral;
	/// <summary>First-time tells done: 1 the burn, 2 the first wrong note.</summary>
	[State] int Told;
	/// <summary>Coral pumped into the skin: where (room axes) and when, and how hot (0.45 amber, 1 burning).</summary>
	[State, Size( 8 )] public Vector4[] Pumps;
	[State, Size( 8 )] public float[] PumpPower;
	/// <summary>The place of the note he has to strike next (room axes); w 1 while there is one (the tier-2 pointer).</summary>
	[State] public Vector4 NextPlace;

	/// <summary>The pattern: view 5's last image (u, v, glow).</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Pattern { get; set; } = "view:5";

	public bool Spawned => SpawnedAt > -50;
	[State] public float SpawnedAt = -100;
	[State] public float SeedAt = -100;
	// ---- the strikes: every note played, the state the pattern and the sound both read
	[State, Size( 16 )] public Vector3[] NoteAt;      // room axes
	[State, Size( 16 )] public float[] NoteTime;
		[State, Size( 16 )] public int[] NoteKind;
	/// <summary>Each strike's voice: x its pitch (Hz), y how loud (0..1), z how alive the skin was where it struck (0..1).</summary>
	[State, Size( 16 )] public Vector3[] NoteVoice;
	[State] public int NextNote;
	[State] public int Played;                       // notes since the first visitor came in
	[State] public float Activity;                   // how much of the skin is alive (0..1), sampled from the pattern
	/// <summary>Per visitor slot: x the distance walked since the last footstep, y the air time last tick.</summary>
	[State, Size( 4 )] Vector2[] Steps;
	[State, Size( 12 )] public float[] BallRang;      // when each ball last rang (it glows)
	[State, Size( 6 )] float[] Beats;                 // the last notes' times (rhythm)
	[Local, Size( 12 )] Vector3[] ballAt;
	[Local, Size( 12 )] Rotation[] ballRot;

	[Glsl( "uint({0})" )] static Rigidbody BodyAt( int index ) => default;
	[Glsl( "int({0})" )] static int IndexOf( Rigidbody body ) => 0;

	Vector3 PatternEye => WorldPosition + new Vector3( 0, 0, -30000 );

	// ---------------------------------------------------------------- the hooks
	protected override void OnWake()
	{
		if ( !Spawned ) Spawn();
		for ( int i = 0; i < Voices; i++ ) if ( NoteTime[i] == 0 ) NoteTime[i] = -100;
		for ( int i = 0; i < 6; i++ ) Beats[i] = -100;
		for ( int i = 0; i < 8; i++ ) if ( Pumps[i].w == 0 ) Pumps[i] = new Vector4( 0, 0, 0, -100 );
	}

	protected override void OnEnter()
	{
		Played = 0;
		foreach ( var v in Scene.All<Visitor>() ) if ( v.Alive ) Coral.z = MathF.Max( Coral.z, v.RespawnedAt );
	}

	protected override void OnSleep()
	{
		Peril = 0;
		Coral.x = 0;
		Camera.View( PatternView ).Disable();
		for ( int i = 0; i < Balls; i++ ) BodyAt( BallSlot + i ).SetVelocity( Vector3.Zero, Vector3.Zero );
	}

	/// <summary>The first wake: six static slabs hold the balls in (the visitor walks through the hatches regardless: he
	/// only meets the shell's walls), and the balls drop from under the ceiling: the room tunes up.</summary>
	void Spawn()
	{
		for ( int f = 0; f < 6; f++ )
		{
			var n = Room.Faces[f];
			var across = Vector3.One - n.Abs();
			Hc.hcSpawnSlab( (uint)(SlabSlot + f), WorldPosition + n * (Half + 6), across * (Half + 12) + n.Abs() * 6, 0.5f, 0.8f );
		}
		for ( int i = 0; i < Balls; i++ )
		{
			float a = MathF.Tau * i / Balls + 0.3f;
			float r = 70 + 60 * Random.Float( Random.Hash( i, 11 ) );
			var p = WorldPosition + new Vector3( MathF.Cos( a ) * r, MathF.Sin( a ) * r, 60 + 90 * Random.Float( Random.Hash( i, 12 ) ) );
			var v = new Vector3( MathF.Cos( a + 1.6f ), MathF.Sin( a + 1.6f ), 0 ) * 120;
			Hc.hcSpawnBall( (uint)(BallSlot + i), p, BallRadius, BallMass, 0.4f, 0.72f, v, 1 );
			BallRang[i] = -100;
		}
		SpawnedAt = Time.Now;
		SeedAt = Time.Now;
	}

	protected override void OnShowTick()
	{
		// a revive in here resets the puzzle (the base's OnReset skips a room's first death: this catches it too)
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Alive && v.InRoom == Room.Number && v.RespawnedAt > Coral.z + 0.01f ) { Coral.z = v.RespawnedAt; ResetPuzzle(); }
		if ( Time.Now - SpawnedAt > 0.1f ) Listen();
		Puzzle();
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Alive && Inside( v.Centre ) ) Play( v );
		// how alive the skin is: the pattern sampled at sixteen points round the walls
		float alive = 0;
		for ( int k = 0; k < 16; k++ )
		{
			var uv = new Vector2( (k * 32 + 16) / 512f, ((k * 7) % 12 * 10 + 6) / 288f );
			alive += Pattern.SampleLod( uv, 0 ).g;
		}
		Activity = Activity.LerpTo( MathX.Clamp( alive / 16 * 4, 0, 1 ), 1 - MathF.Exp( -2 * Time.Delta ) );
	}

	/// <summary>The balls' contacts from the last physics step: every impact is a note.</summary>
	void Listen()
	{
		int made = 0;
		for ( int i = 0; i < Balls; i++ )
		{
			var body = BodyAt( BallSlot + i );
			foreach ( var c in Physics.Contacts( body ) )
			{
				float speed = c.Contact.NormalSpeed;
				if ( speed < 45 || made >= 4 ) continue;
				int other = IndexOf( c.Other.Body );
				int kind = Kick;
				if ( other >= BallSlot && other < BallSlot + Balls )
				{
					if ( other < BallSlot + i ) continue;   // both balls list the pair: ring it once
					kind = Clack;
					BallRang[other - BallSlot] = Time.Now;
				}
				else kind = Ball;   // a wall, the floor, a slab: anything that isn't a ball
				BallRang[i] = Time.Now;
				Strike( c.Contact.Point, kind, speed / 700 );
				// a stray note: a thrown ball grows coral where it lands (it never breaks a phrase)
				if ( !Solved && Occupied && speed > 250 ) Pump( Local( c.Contact.Point ), Hot ? 0.7f : 0.4f );
				made++;
			}
		}
	}

	/// <summary>A visitor plays: footsteps and landings, punches (left), throws (right).</summary>
	void Play( Visitor v )
	{
		int s = v.Slot % 4;
		var input = Players.Input( v.Slot );
		float speed = v.Velocity.WithZ( 0 ).Length;
		if ( v.Grounded )
		{
			if ( Steps[s].y > 0.3f ) { Strike( v.Feet, Foot, 0.5f + Steps[s].y ); Steps[s].x = 0; }
			Steps[s].x += speed * Time.Delta;
			if ( Steps[s].x > 62 ) { Steps[s].x = 0; Strike( v.Feet, Foot, 0.12f + speed / 500 ); }
		}
		Steps[s].y = v.AirTime;

		var eye = v.Eye;
		var aim = v.Forward;
		if ( input.Pressed( "Attack1" ) )
		{
			// a ball within reach takes the punch; otherwise the fist rings the wall where you aim
			int best = -1;
			float bestT = 160;
			for ( int i = 0; i < Balls; i++ )
			{
				var h = Intersect.Sphere( eye, aim, BodyAt( BallSlot + i ).Position, BallRadius + 8 );
				if ( h.Hit && h.Near > 0 && h.Near < bestT ) { bestT = h.Near; best = i; }
			}
			if ( best >= 0 )
			{
				var b = BodyAt( BallSlot + best );
				b.ApplyImpulse( (aim * 950 + Vector3.Up * 150) * BallMass );
				b.Wake();
				BallRang[best] = Time.Now;
				Strike( b.Position, Kick, 0.8f );
			}
			else
			{
				var hit = WallAt( eye, aim );
				Strike( hit, Fist, 1 );
				Match( Local( hit ) );
			}
		}
		if ( input.Pressed( "Attack2" ) )
		{
			// throw: the ball nearest you leaps to your hand and flies where you look
			int near = -1;
			float nearD = 1e9f;
			for ( int i = 0; i < Balls; i++ )
			{
				float d = BodyAt( BallSlot + i ).Position.Distance( eye );
				if ( d < nearD ) { nearD = d; near = i; }
			}
			if ( near >= 0 )
			{
				var b = BodyAt( BallSlot + near );
				b.SetTransform( eye + aim * 34 + Vector3.Down * 8, Rotation.Identity );
				b.SetVelocity( aim * 820 + Vector3.Up * 90, Vector3.Zero );
				b.Wake();
			}
		}
	}

	/// <summary>Where a ray from inside the room meets its walls.</summary>
	Vector3 WallAt( Vector3 from, Vector3 dir )
	{
		float t = 1e9f;
		for ( int f = 0; f < 6; f++ )
		{
			float along = dir.Dot( Room.Faces[f] );
			if ( along > 1e-3f ) t = MathF.Min( t, (Half - (from - WorldPosition).Dot( Room.Faces[f] )) / along );
		}
		return from + dir * t;
	}

	/// <summary>Play a note: at world point p, of a kind (Foot, Fist, Ball, Clack, Kick), loud 0..1.</summary>
	void Strike( Vector3 p, int kind, float loud )
	{
		var l = Local( p );
		l = new Vector3( Math.Clamp( l.x, -Half, Half ), Math.Clamp( l.y, -Half, Half ), Math.Clamp( l.z, -Half, Half ) );
		int k = NextNote;
		NoteAt[k] = l;
		NoteTime[k] = Time.Now;
		NoteVoice[k].x = NoteOf( l, kind );
		NoteKind[k] = kind;
		NoteVoice[k].y = MathX.Clamp( loud, 0.05f, 1 );
		NoteVoice[k].z = MathX.Clamp( Pattern.SampleLod( UvOf( Surface( l ) ), 0 ).g * 3, 0, 1 );
		NextNote = (k + 1) % Voices;
		Sound( p, kind, NoteVoice[k].x, NoteVoice[k].y, NoteVoice[k].z );
		if ( !Occupied || EncoreAt > 0 && Time.Now - EncoreAt < 8 ) return;
		// story: a note played; eight since coming in; a steady rhythm (four even beats)
		Raise( EvA );
		Played++;
		if ( Played == 8 ) Raise( EvB );
		if ( Time.Now - Beats[0] < 0.08f ) return;   // a chord, not a beat
		for ( int i = 5; i > 0; i-- ) Beats[i] = Beats[i - 1];
		Beats[0] = Time.Now;
		float mean = (Beats[0] - Beats[4]) / 4;
		bool even = mean > 0.18f && mean < 1.2f;
		for ( int i = 0; i < 4; i++ )
			if ( MathF.Abs( Beats[i] - Beats[i + 1] - mean ) > mean * 0.14f ) even = false;
		if ( even && Time.Now - EventAt[EvC] > 6 ) Raise( EvC );
	}

	// ---- the recorded voices (Code/Sfx.gs, SOUND.md): a sampler. Each timbre is one recorded note tuned to C, played
	// at the note's pitch: felt piano for feet, a piano hammer for fists, a marimba for a ball on a surface, a glass
	// bell for two balls, a knock and a marimba for a kick. Living pattern (ink) under the strike makes it louder.

	/// <summary>The sampler's budget: x the tick, y notes this tick, z notes in hand, w when it was topped up.</summary>
	[Local] Vector4 Gate;

	/// <summary>A pitch ratio folded into 0.5..2 (the samples keep their character; the note keeps its pitch class).</summary>
	static float Fold( float r )
	{
		if ( r > 2 ) r *= 0.5f;
		if ( r > 2 ) r *= 0.5f;
		if ( r < 0.5f ) r *= 2;
		if ( r < 0.5f ) r *= 2;
		return r;
	}

	void Sound( Vector3 p, int kind, float hz, float loud, float ink )
	{
		if ( (int)Gate.x != Time.Tick ) { Gate = new Vector4( Time.Tick, 0, MathF.Min( Gate.z + (Time.Now - Gate.w) * 16, 4 ), Time.Now ); }
		Gate.y += 1;
		if ( Gate.y > 4 || Gate.z < 1 ) return;   // a pile-up: 16 notes a second, 4 at once
		Gate.z -= 1;
		float v = (0.25f + 0.75f * loud) * (0.85f + 0.3f * ink) * (1 - 0.4f * Duck) * 0.8f;
		uint seed = (uint)NextNote + (uint)EventCount[EvA] * 16u;
		if ( kind == Foot ) Sfx.At( Sfx.PianoSoft, seed, p, 0.8f * v, Fold( hz / Sfx.PianoSoftHz ), 1100 );
		else if ( kind == Fist ) Sfx.At( Sfx.Piano, seed, p, v, Fold( hz / Sfx.PianoHz ), 1100 );
		else if ( kind == Ball ) Sfx.At( Sfx.Marimba, seed, p, v, Fold( hz / Sfx.MarimbaHz ), 1100 );
		else if ( kind == Clack ) Sfx.At( Sfx.GlassBall, seed, p, 0.8f * v, Fold( hz * 4 / Sfx.GlassBallHz ), 1100 );
		else
		{
			Sfx.At( Sfx.BallHit, seed, p, 0.6f * v, 0.8f, 1100 );
			Sfx.At( Sfx.Marimba, seed + 7u, p, 0.7f * v, Fold( hz / Sfx.MarimbaHz ), 1100 );
		}
	}

	// ---------------------------------------------------------------- the puzzle
	/// <summary>Place k's middle on the wall (room axes; the lower half, at a quarter of the height).</summary>
	static Vector3 PlaceOf( int step )
	{
		float a = ((step + 0.5f) / 10 - 0.5f) * MathF.Tau;
		var d = new Vector2( MathF.Cos( a ), MathF.Sin( a ) );
		float t = Half / MathF.Max( MathF.Abs( d.x ), MathF.Abs( d.y ) );
		return new Vector3( d.x * t, d.y * t, -Half / 2 );
	}

	/// <summary>A strike at l (room axes) is on place k: within PlaceHalfAngle round the room of its middle, in the lower half.</summary>
	static bool InPlace( Vector3 l, int step )
	{
		if ( l.z > 0 ) return false;
		float d = MathF.Atan2( l.y, l.x ) - ((step + 0.5f) / 10 - 0.5f) * MathF.Tau;
		d -= MathF.Tau * MathF.Floor( (d + MathF.PI) / MathF.Tau );
		return MathF.Abs( d ) <= PlaceHalfAngle * MathF.PI / 180;
	}

	int Expected => Phrase[PhraseStart[Math.Min( Round, Rounds - 1 )] + Matched];

	/// <summary>
	/// Every tick: she hums the round's phrase (lit for rounds 1 and 2), and again every ReplayEvery seconds while he's
	/// not playing; the pointer; Progress; the coral's burn.
	/// </summary>
	void Puzzle()
	{
		if ( Solved || Round >= Rounds ) { Peril = 0; NextPlace.w = 0; Encore(); return; }
		if ( !Occupied ) return;
		if ( PhraseAt < -50 ) { PhraseAt = Time.Now + 3; Shown = 0; }
		int len = PhraseLength[Round];
		float gap = HintTier >= 2 ? NoteGap * 2 : NoteGap;   // the tier-2 pointer: she plays it at half speed
		float into = Time.Now - PhraseAt;
		for ( int n = 0; n < 5 && Shown < len && into >= Shown * gap; n++ )
		{
			HumNote( PlaceOf( Phrase[PhraseStart[Round] + Shown] ), Round == 0 ? 1 : Round == 1 ? 0.5f : 0 );   // lights full, half, off (PACING.md 8)
			Shown++;
		}
		if ( into > len * gap + ReplayEvery && Time.Now - LastMatch > 5 ) { PhraseAt = Time.Now; Shown = 0; Matched = 0; }
		var next = PlaceOf( Expected );
		NextPlace = new Vector4( next.x, next.y, next.z, 1 );
		Progress = (Round + Matched / (float)len) / Rounds;
		Burn();
	}

	/// <summary>He struck the wall at l (room axes): the phrase's next note, or a wrong one.</summary>
	void Match( Vector3 l )
	{
		if ( Solved || Round >= Rounds || PhraseAt > Time.Now ) return;
		int len = PhraseLength[Round];
		Shown = len;   // he plays over her: she stops
		bool first = InPlace( l, Phrase[PhraseStart[Round]] );
		bool inTime = Matched == 0 || Time.Now - LastMatch < StrikeWindow * (HintTier >= 2 ? 2 : 1);
		if ( inTime && InPlace( l, Expected ) )
		{
			Matched++;
			LastMatch = Time.Now;
			if ( Matched >= len ) RoundDone();
			return;
		}
		LastMatch = Time.Now;
		if ( !inTime ) { Matched = first ? 1 : 0; return; }   // too slow isn't wrong: it starts over
		// a wrong note: the phrase starts over, the coral grows in front of him (and burns after the third this round)
		Matched = first ? 1 : 0;
		Wrongs++;
		if ( (Told & 2) == 0 ) { Told |= 2; Moment(); }
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Living || !Inside( v.Centre ) ) continue;
			var at = Local( v.Feet ) + v.Forward.WithZ( 0 ).Normal * (Hot ? 55 : 40);
			Pump( at.WithZ( -Half ), Hot ? 1 : 0.45f );
		}
	}

	void RoundDone()
	{
		Round++;
		Matched = 0;
		Wrongs = 0;
		Coral.x = 0;
		RecedeAt = Time.Now;
		Progress = Round / (float)Rounds;
		if ( Round < Rounds ) Sfx.Play2D( Sfx.ChimeClose, (uint)Round, 0.7f * Sfx.Duck( Duck ) );
		if ( Round >= Rounds )
		{
			// his tune: the room plays all three phrases back, with her, and the coral recedes; the hatch opens on its
			// last note (Solve there: no chime, PACING.md 4.8)
			EncoreAt = Time.Now + 1.2f;
			Encored = 0;
			return;
		}
		PhraseAt = Time.Now + 4;
		Shown = 0;
	}

	void Encore()
	{
		if ( EncoreAt < 0 ) return;
		for ( int n = 0; n < 3 && Encored < 12 && Time.Now - EncoreAt >= Encored * 0.55f; n++ )
		{
			var l = PlaceOf( Phrase[Encored] );
			HumNote( l, 1 );
			Strike( WorldPosition + l, Fist, 0.5f );
			Encored++;
			if ( Encored >= 12 && !Solved ) Solve();
		}
	}

	/// <summary>June hums the note at place l (room axes): the sampler's HumPad at its pitch, and (lit) its place lights up.</summary>
	void HumNote( Vector3 l, float lit )
	{
		int k = NextNote;
		NoteAt[k] = l;
		NoteTime[k] = Time.Now;
		NoteVoice[k].x = NoteOf( l, Fist );
		NoteKind[k] = Hum;
		NoteVoice[k].y = lit;
		NoteVoice[k].z = 0;
		NextNote = (k + 1) % Voices;
		Sfx.At( Sfx.HumPad, (uint)(Shown + Round * 8 + Encored * 3), WorldPosition + l, 0.9f * Sfx.DuckLight( Duck ), Fold( NoteVoice[k].x / Sfx.HumPadHz ), 1600 );
	}

	/// <summary>Coral into the skin at l (room axes): React seeds it and heats it to power for a moment.</summary>
	void Pump( Vector3 l, float power )
	{
		int k = 0;   // the oldest pump makes way
		for ( int i = 1; i < 8; i++ ) if ( Pumps[i].w < Pumps[k].w ) k = i;
		Pumps[k] = new Vector4( l.x, l.y, l.z, Time.Now );
		PumpPower[k] = power;
	}

	/// <summary>
	/// The burn: the coral's heat (the pattern's alpha) under his feet. On burning coral Peril climbs from 0.35, a sizzle
	/// hisses, and BurnAfter seconds later he's done; near it, a little Peril and a quiet sizzle.
	/// </summary>
	void Burn()
	{
		float peril = 0;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Living || !Inside( v.Centre ) ) continue;
			float h = Pattern.SampleLod( UvOf( Local( v.Feet ).WithZ( -Half ) ), 0 ).a;
			bool on = v.Grounded && h > BurnLevel;
			Coral.x = on ? Coral.x + Time.Delta : MathF.Max( Coral.x - 2 * Time.Delta, 0 );
			peril = MathF.Max( peril, on ? 0.35f + 0.65f * Coral.x / BurnAfter : MathX.SmoothStep( 0.3f, BurnLevel, h ) * 0.3f );
			if ( h > 0.4f && Time.Now > Coral.y )
			{
				Coral.y = Time.Now + 0.35f;
				Sfx.At( Sfx.Sizzle, (uint)Time.Tick, v.Feet, (on ? 0.9f : 0.4f) * Sfx.Duck( Duck ), 1, 900 );
			}
			if ( Coral.x >= BurnAfter )
			{
				Coral.x = 0;
				KillVisitor( v, Vector3.Up * 250 * Visitor.Mass, CauseCoral );
			}
		}
		Peril = peril;
		if ( peril > 0.3f && (Told & 1) == 0 ) { Told |= 1; Tell(); }
	}

	/// <summary>He's back at the door after burning: the skin starts clean, the round starts over (finished rounds stay).</summary>
	protected override void OnReset() => ResetPuzzle();

	void ResetPuzzle()
	{
		SeedAt = Time.Now;
		for ( int i = 0; i < 8; i++ ) Pumps[i] = new Vector4( 0, 0, 0, -100 );
		Matched = 0;
		Wrongs = 0;
		Coral.x = 0;
		Peril = 0;
		PhraseAt = Time.Now + 2.5f;
		Shown = 0;
	}

	/// <summary>
	/// The keyboard: the note at a point (room axes). Round the room are two octaves of the scale (ten steps), and the
	/// upper half of the room plays an octave up. Feet play an octave down, two balls meeting an octave up.
	/// </summary>
	public static float NoteOf( Vector3 l, int kind )
	{
		float a = MathF.Atan2( l.y, l.x ) / MathF.Tau + 0.5f;
		int step = Math.Clamp( (int)MathF.Floor( a * 10 ), 0, 9 ) + (l.z > 0 ? 5 : 0);
		if ( kind == Foot ) step -= 5;
		if ( kind == Clack ) step += 5;
		int oct = (step + 10) / 5 - 2;
		int deg = (step + 10) % 5;
		return Root * MathF.Pow( 2, (Scale[deg] + 12 * oct) / 12 );
	}

	// ---------------------------------------------------------------- the skin's map (room axes <-> pattern texels)
	/// <summary>A point in room axes pushed onto the nearest wall, floor or ceiling.</summary>
	static Vector3 Surface( Vector3 l )
	{
		var a = l.Abs();
		if ( a.z >= a.x && a.z >= a.y ) return l.WithZ( MathF.Sign( l.z ) * Half );
		if ( a.y >= a.x ) return new Vector3( l.x, MathF.Sign( l.y ) * Half, l.z );
		return new Vector3( MathF.Sign( l.x ) * Half, l.y, l.z );
	}

	/// <summary>Texel coordinates (x, y) of a surface point: the walls are one strip round the room (rows 0..Band-1), the
	/// floor tile is (0..127, 128..255), the ceiling (128..255, 128..255).</summary>
	public Vector2 TexelOf( Vector3 l )
	{
		var a = l.Abs();
		if ( a.z >= a.x && a.z >= a.y )
			return new Vector2( (l.z < 0 ? 0 : Band) + (l.x + Half) / Texel, Band + (l.y + Half) / Texel );
		int j;
		float s;
		if ( a.y >= a.x ) { j = l.y < 0 ? 0 : 2; s = l.y < 0 ? l.x : -l.x; }
		else { j = l.x > 0 ? 1 : 3; s = l.x > 0 ? l.y : -l.y; }
		return new Vector2( (j * 2 * Half + s + Half) / Texel, (l.z + Half) / Texel );
	}

	/// <summary>The sampling uv of a surface point (kept inside its tile, so the filter doesn't bleed across).</summary>
	Vector2 UvOf( Vector3 l )
	{
		var t = TexelOf( l );
		bool wall = t.y < Band;
		t.y = wall ? Math.Clamp( t.y, 0.5f, Band - 0.5f ) : Math.Clamp( t.y, Band + 0.5f, 2 * Band - 0.5f );
		if ( !wall ) t.x = t.x < Band ? Math.Clamp( t.x, 0.5f, Band - 0.5f ) : Math.Clamp( t.x, Band + 0.5f, 2 * Band - 0.5f );
		return t / Pattern.Size;
	}

	/// <summary>The surface point (room axes) of texel (x, y).</summary>
	Vector3 LocalOf( int x, int y )
	{
		if ( y >= Band )
		{
			float fx = ((x % Band) + 0.5f) * Texel - Half, fy = ((y - Band) + 0.5f) * Texel - Half;
			return new Vector3( fx, fy, x < Band ? -Half : Half );
		}
		float p = (x + 0.5f) * Texel;
		int j = Math.Clamp( (int)(p / (2 * Half)), 0, 3 );
		float s = p - j * 2 * Half - Half, z = (y + 0.5f) * Texel - Half;
		if ( j == 0 ) return new Vector3( s, -Half, z );
		if ( j == 1 ) return new Vector3( Half, s, z );
		if ( j == 2 ) return new Vector3( -s, Half, z );
		return new Vector3( -Half, -s, z );
	}

	// ---------------------------------------------------------------- the frame: the pattern's camera, the balls
	protected override void OnShowFrame()
	{
		// view 5 looks at nothing far under the room: inside it, only this show's screen pass draws (React)
		Camera.View( PatternView ).Set( PatternEye, Rotation.LookAt( Vector3.Down ), 10 );
		if ( !Spawned ) return;
		for ( int i = 0; i < Balls; i++ )
		{
			var b = BodyAt( BallSlot + i );
			ballAt[i] = b.Position;
			ballRot[i] = b.Rotation;
		}
	}

	// ---------------------------------------------------------------- the skin
	/// <summary>A texel of the pattern, its neighbours wrapped round the walls' strip and clamped in the floor and
	/// ceiling tiles.</summary>
	Color Fetch( int region, int x, int y )
	{
		if ( region == 0 ) { x = (x + 4 * Band) % (4 * Band); y = Math.Clamp( y, 0, Band - 1 ); }
		else
		{
			int ox = region == 1 ? 0 : Band;
			x = Math.Clamp( x, ox, ox + Band - 1 );
			y = Math.Clamp( y, Band, 2 * Band - 1 );
		}
		return Pattern.Load( new Vector2Int( x, y ) );
	}

	/// <summary>
	/// One frame of the skin: two Gray-Scott steps (Du 1, Dv 0.5, dt 1, the 3 x 3 Laplacian) from the view's last
	/// image, a 5 x 5 gather. Feed and kill drift slowly round the room (mitosis: spots that split and wander), and a
	/// strike seeds the skin and pushes it into coral growth round it for a few seconds; its glow (blue channel) is
	/// carried by the pattern and fades.
	/// </summary>
	Color React( in ScreenPixel px )
	{
		int x = (int)px.Pixel.x, y = (int)px.Pixel.y;
		int region = y < Band ? 0 : (y < 2 * Band && x < 2 * Band ? (x < Band ? 1 : 2) : -1);
		if ( region < 0 ) return new Color( 1, 0, 0, 1 );
		var pos = LocalOf( x, y );
		float now = Time.Now;
		// the first wake: a clean skin with a scatter of seeds
		if ( now - SeedAt < 0.3f )
		{
			int cell = 12;
			int cx = x / cell, cy = y / cell;
			uint sh = Random.Hash( Random.Hash( cx, cy ), 3 );
			var sc = new Vector2( cx * cell + 2 + Random.Float( sh ) * (cell - 4), cy * cell + 2 + Random.Float( sh + 1u ) * (cell - 4) );
			bool seed = Random.Float( sh + 2u ) < 0.55f && MathF.Max( MathF.Abs( x - sc.x ), MathF.Abs( y - sc.y ) ) < 3;
			return seed ? new Color( 0.5f, 0.25f, 0, 0 ) : new Color( 1, 0, 0, 0 );
		}
		float excite = 0, inject = 0, glow = 0;
		for ( int i = 0; i < Voices; i++ )
		{
			float age = now - NoteTime[i];
			if ( age < 0 || age > 8 || NoteKind[i] == Hum ) continue;
			float d = (pos - NoteAt[i]).Length;
			float r = 10 + 22 * NoteVoice[i].y;
			excite += NoteVoice[i].y * MathF.Exp( -d * d / (6 * r * r) ) * MathF.Exp( -age * 0.45f );
			if ( age < 0.1f && d < r ) inject = 1;
			if ( age < 0.4f ) glow = MathF.Max( glow, NoteVoice[i].y * MathF.Exp( -d * d / (9 * r * r) ) );
		}
		// coral pumped in by wrong notes and stray balls: seeded hot for a moment, coral growth round it for a while
		float pumpH = 0;
		for ( int i = 0; i < 8; i++ )
		{
			float age = now - Pumps[i].w;
			if ( age < 0 || age > 6 ) continue;
			float d = (pos - Pumps[i].xyz).Length;
			if ( age < 0.3f && d < 28 ) { pumpH = MathF.Max( pumpH, PumpPower[i] ); inject = 1; }
			excite += MathF.Exp( -d * d / 3000 ) * MathF.Exp( -age * 0.4f );
		}
		excite = MathX.Clamp( excite, 0, 1 );
		// the calm skin drifts between mitosis (spots that split and wander) and worms (a slow labyrinth)
		float drift = 0.5f + 0.5f * MathF.Sin( pos.x * 0.011f + now * 0.05f ) * MathF.Sin( pos.y * 0.009f - now * 0.04f + pos.z * 0.012f );
		float feed = MathX.Lerp( MathX.Lerp( 0.0367f, 0.046f, drift ), 0.0545f, excite );
		float kill = MathX.Lerp( MathX.Lerp( 0.0649f, 0.063f, drift ), 0.062f, excite );

		var u = new float[25];
		var v = new float[25];
		var hh = new float[25];
		for ( int j = 0; j < 5; j++ )
			for ( int i = 0; i < 5; i++ )
			{
				var c = Fetch( region, x + i - 2, y + j - 2 );
				u[j * 5 + i] = c.r;
				v[j * 5 + i] = c.g;
				hh[j * 5 + i] = c.a;
			}
		// step 1 on the inner 3 x 3, step 2 on the centre
		var u1 = new float[9];
		var v1 = new float[9];
		for ( int j = 0; j < 3; j++ )
			for ( int i = 0; i < 3; i++ )
			{
				int c = (j + 1) * 5 + i + 1;
				float lu = -u[c] + 0.2f * (u[c - 1] + u[c + 1] + u[c - 5] + u[c + 5]) + 0.05f * (u[c - 6] + u[c - 4] + u[c + 4] + u[c + 6]);
				float lv = -v[c] + 0.2f * (v[c - 1] + v[c + 1] + v[c - 5] + v[c + 5]) + 0.05f * (v[c - 6] + v[c - 4] + v[c + 4] + v[c + 6]);
				float uvv = u[c] * v[c] * v[c];
				u1[j * 3 + i] = MathX.Clamp( u[c] + lu - uvv + feed * (1 - u[c]), 0, 1 );
				v1[j * 3 + i] = MathX.Clamp( v[c] + 0.5f * lv + uvv - (feed + kill) * v[c], 0, 1 );
			}
		float lu2 = -u1[4] + 0.2f * (u1[3] + u1[5] + u1[1] + u1[7]) + 0.05f * (u1[0] + u1[2] + u1[6] + u1[8]);
		float lv2 = -v1[4] + 0.2f * (v1[3] + v1[5] + v1[1] + v1[7]) + 0.05f * (v1[0] + v1[2] + v1[6] + v1[8]);
		float uvv2 = u1[4] * v1[4] * v1[4];
		float un = MathX.Clamp( u1[4] + lu2 - uvv2 + feed * (1 - u1[4]), 0, 1 );
		float vn = MathX.Clamp( v1[4] + 0.5f * lv2 + uvv2 - (feed + kill) * v1[4], 0, 1 );
		if ( inject > 0 ) { un = MathF.Min( un, 0.5f ); vn = MathF.Max( vn, 0.25f + 0.1f * Random.Float( Random.Hash( x * 977 + y, (int)(now * 60) ) ) ); }
		float b = MathF.Max( Fetch( region, x, y ).b * 0.955f, glow );
		// the coral's heat (alpha): it spreads (diffusion) and grows towards its cap (0.45, or 1 while it burns), and
		// recedes when a round is done; under it the pattern is pushed into dense coral
		float heat = hh[12];
		float cap = Hot ? 1 : 0.45f;
		heat += 0.18f * (hh[7] + hh[11] + hh[13] + hh[17] - 4 * heat) + 0.012f * heat * MathF.Max( cap - heat, 0 ) / cap;
		if ( now - RecedeAt < 4 || Solved ) heat *= 0.96f;
		heat = MathX.Clamp( MathF.Max( Hot ? heat : MathF.Min( heat, cap ), pumpH ), 0, 1 );
		if ( heat > 0.05f ) { un = MathX.Lerp( un, MathF.Min( un, 0.55f ), heat * 0.05f ); vn = MathX.Lerp( vn, MathF.Max( vn, 0.3f ), heat * 0.04f ); }
		return new Color( un, vn, b, heat );
	}

	/// <summary>
	/// The screen: inside view 5, the skin's next frame (React). On the main camera, the skin over this room's walls:
	/// the living pattern in ebony lacquer with its edges glowing in the room's green, lit gold where notes struck, and
	/// a ripple running out from every note in that note's colour.
	/// </summary>
	[Draw( After = Stage.Lighting )]
	Color Skin( in ScreenPixel px )
	{
		if ( !Awake ) return px.Color;
		if ( Render.InView ) return (Render.CameraPosition - PatternEye).Length < 1 ? React( px ) : px.Color;
		if ( Seen < 0.01f ) return px.Color;
		if ( ShowPattern && px.Uv.x < 0.4f && px.Uv.y < 0.225f )
		{
			var raw = Pattern.Sample( new Vector2( px.Uv.x / 0.4f, px.Uv.y / 0.225f ) );
			return new Color( raw.b, raw.g * 3, raw.r * 0.3f, 1 );
		}
		var l = px.WorldPosition - WorldPosition;
		var a = l.Abs();
		float m = MathF.Max( MathF.Max( a.x, a.y ), a.z );
		if ( m < Half - 2.5f || m > Half + 2.5f ) return px.Color;
		var uv = UvOf( l );
		var s = Pattern.Sample( uv );
		// embossed: the pattern's slope catches a light from above
		var texel = Vector2.One / Pattern.Size;
		float sx = Pattern.Sample( uv + new Vector2( texel.x, 0 ) ).g - s.g, sy = Pattern.Sample( uv + new Vector2( 0, texel.y ) ).g - s.g;
		float ink = MathX.SmoothStep( 0.14f, 0.3f, s.g );
		float edge = MathF.Exp( -MathF.Abs( s.g - 0.2f ) * 45 );
		float sheen = MathX.Clamp( (sy * 1.2f - sx * 0.5f) * 14, -1, 1 );
		var tint = Room.Tint.Rgb;
		var col = px.Color.Rgb * (0.6f - 0.45f * ink) * (1 + 0.5f * sheen);
		col += tint * (edge * (0.12f + 0.5f * Activity) + ink * (0.03f + 0.12f * MathF.Max( sheen, 0 ))) + new Vector3( 1.6f, 1.1f, 0.5f ) * MathF.Min( s.b, 1 ) * (edge * 1.4f + ink * 0.12f);
		float now = Time.Now;
		// the coral (alpha = its heat): amber where it has grown, red-hot where it burns, its front flickering
		float heat = s.a;
		float coral = MathX.SmoothStep( 0.05f, 0.4f, heat ), burn = MathX.SmoothStep( 0.5f, 0.7f, heat );
		float front = MathF.Exp( -MathF.Pow( (heat - BurnLevel) / 0.07f, 2 ) );
		col = Vector3.Lerp( col, col * new Vector3( 1.4f, 0.7f, 0.45f ), coral * 0.7f );
		col += new Vector3( 1.3f, 0.5f, 0.15f ) * coral * (ink * 0.4f + edge * 0.5f);
		col += new Vector3( 3.2f, 0.7f, 0.12f ) * burn * (ink * (0.7f + 0.3f * MathF.Sin( now * 9 + l.x * 0.13f + l.y * 0.07f )) + front * 1.6f);
		// the tier-2 pointer: the next note's place glows faintly before he strikes it
		if ( HintTier >= 2 && NextPlace.w > 0 && !Solved )
		{
			float dn = (l - NextPlace.xyz).Length;
			col += new Vector3( 1, 0.85f, 0.4f ) * (1 - MathX.SmoothStep( 20, 40, dn )) * (0.25f + 0.15f * MathF.Sin( now * 3 ));
		}
		// the ripples: one ring per note, running out over the surface at 340 in/s
		for ( int i = 0; i < Voices; i++ )
		{
			float age = now - NoteTime[i];
			if ( age < 0 || age > 2.5f ) continue;
			float d = (l - NoteAt[i]).Length;
			float w = 6 + 10 * age;
			float ring = MathF.Exp( -MathF.Pow( (d - 340 * age) / w, 2 ) ) * MathF.Exp( -age * 2.2f ) * NoteVoice[i].y;
			col += Hue( NoteVoice[i].x ) * ring * (1.2f + 2 * ink);
			// her hum lights its note's place (the tier-0 nudge: twice as long)
			if ( NoteKind[i] == Hum && NoteVoice[i].y > 0.01f )
				col += Hue( NoteVoice[i].x ) * NoteVoice[i].y * (1 - MathX.SmoothStep( 22, 42, d )) * MathF.Exp( -age * (HintTier >= 0 ? 0.6f : 1.2f) ) * (1.4f + 1.6f * ink);
		}
		return new Color( Vector3.Lerp( px.Color.Rgb, col, Wake ), px.Color.a );
	}

	/// <summary>A note's colour: low notes deep green, through cyan, to gold at the top.</summary>
	static Vector3 Hue( float hz )
	{
		float k = MathX.Clamp( MathF.Log( hz / 73 ) / MathF.Log( 32 ), 0, 1 );
		return Vector3.Lerp( Vector3.Lerp( new Vector3( 0.1f, 1.2f, 0.4f ), new Vector3( 0.2f, 1, 1.4f ), MathX.Clamp( k * 2, 0, 1 ) ),
			new Vector3( 1.6f, 1.1f, 0.3f ), MathX.Clamp( k * 2 - 1, 0, 1 ) );
	}

	/// <summary>The balls: ivory and ebony, a gold band round each, glowing when they ring.</summary>
	[Draw]
	bool Keys( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( !Awake || !Spawned ) return false;
		var room = Intersect.Sphere( ray.Position, ray.Forward, WorldPosition, Half * 1.75f );
		if ( !room.Hit || room.Far < 0 ) return false;
		int which = -1;
		float best = hitT;
		var n = Vector3.Up;
		for ( int i = 0; i < Balls; i++ )
		{
			var h = Intersect.Sphere( ray.Position, ray.Forward, ballAt[i], BallRadius );
			if ( h.Hit && h.Near > 0 && h.Near < best ) { best = h.Near; which = i; n = h.Normal; }
		}
		if ( which < 0 ) return false;
		var p = ray.Project( best );
		var q = ballRot[which].Inverse * n;
		bool ebony = which % 2 == 1;
		var albedo = ebony ? new Vector3( 0.02f, 0.02f, 0.025f ) : new Vector3( 0.85f, 0.82f, 0.72f );
		float band = MathX.SmoothStep( 0.12f, 0.08f, MathF.Abs( q.z ) );
		albedo = Vector3.Lerp( albedo, new Vector3( 0.9f, 0.6f, 0.2f ), band );
		float rang = MathF.Exp( -(Time.Now - BallRang[which]) * 3 );
		var glow = Room.Tint.Rgb * band * 0.6f + new Vector3( 1.6f, 1.2f, 0.6f ) * rang * (0.4f + band * 3);
		color = Lighting.Standard( new Surface( p, n, albedo, ebony ? 0.15f : 0.3f, 0, glow ) ).Rgb;
		hitT = best;
		return true;
	}

	// ---------------------------------------------------------------- the sound

	/// <summary>
	/// The GPU's own sound: a pad in D minor that swells with the skin's Activity (the notes are recorded: Sound()).
	/// </summary>
	protected override Vector2 OnAudio( float t )
	{
		if ( !Awake ) return Vector2.Zero;
		var sound = Vector2.Zero;
		// the pad: D, A and F (flat), breathing with the skin
		float breath = 0.6f + 0.4f * MathF.Sin( MathF.Tau * Audio.Oscillator( 3, 0.11f ) );
		float pad = MathF.Sin( MathF.Tau * Audio.Oscillator( 0, Root / 2 ) ) + 0.6f * MathF.Sin( MathF.Tau * Audio.Oscillator( 1, Root * 0.75f ) )
			+ 0.4f * MathF.Sin( MathF.Tau * Audio.Oscillator( 2, Root * 1.162f ) );
		sound += Audio.At( WorldPosition, pad * breath * (0.012f + 0.05f * Activity) * Wake * Bed, 700 );
		return sound * (1 - 0.5f * Duck);
	}
}

/// <summary>The engine calls of InstrumentBodies.glsl (rooms 8 and 9): bodies spawned into explicit slots.</summary>
[GlslBuiltins, Include( "InstrumentBodies.glsl" )]
public static class Hc
{
	public static void hcSpawnBall( uint slot, Vector3 pos, float radius, float mass, float friction, float restitution, Vector3 vel, float gravityScale ) { }
	public static void hcSpawnSlab( uint slot, Vector3 pos, Vector3 halfExtents, float friction, float restitution ) { }
	public static void hcSpawnBox( uint slot, Vector3 pos, Rotation rot, Vector3 halfExtents, float friction, float restitution ) { }
	public static void hcSetMaterial( uint slot, float friction, float restitution, float gravityScale, float damping ) { }
	public static bool hcAlive( uint slot ) => false;
}
