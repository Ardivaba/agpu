using static Sandbox.Gpu.Glsl;

/// <summary>
/// The dance floor's light and the club's show, drawn from the Beat's ledgers and never changing them. Each frame the
/// tiles, the beat and what has happened are copied into this component's own tables (or staged by the Test fields,
/// for pictures). A lit tile glows in its colour from within, brighter at its rim, and a pulse runs out from its
/// middle on every beat; a dark one is dead glass; a tile of the pattern to come wears a pale dashed outline; a warned
/// one goes red and amber with a frame closing on its middle as its beat nears, hatched where the frame has passed; a
/// dropping one flashes white and goes out; a rising one fades in. A ripple crosses the floor on each change, a tile
/// is brighter under whoever stands on it in their seat's colour, a step rings, and a perfect bursts a gold ring and
/// stars. The pit glows up through the holes and up its walls, and whoever falls leaves a streak. The room keeps time:
/// moving heads snap to a new mark on the beat with their beams in the haze, lasers fan open and shut over each bar,
/// the mirror ball's flecks drift over everything, the LED wall is an equaliser that kicks on the beat round the count
/// of beats to the next change, the speakers thump rings, strobes pop on the changes of the last stages, and lit tiles
/// light whoever stands on them from below. All of it grows with the round's stage. PARTICLES, PARTY LIGHTS, LAMPS and
/// LIGHT SHAFTS in the effects panel (F1) switch the show; what a tile is, its warning and the wall's count always draw.
/// </summary>
[Title( "Beat effects" ), Category( "Party" ), Icon( "flare" ), Order( 92 )]
public sealed class BeatFx : GpuComponent
{
	public const int Events = Beat.Events, Tiles = BeatTable.Tiles, Spots = BeatLamps.Spots, Lasers = BeatLamps.Lasers, Fan = 5, Rays = Lasers * Fan, Speakers = BeatLamps.Speakers, Glows = 4, Stars = 10;
	public const int Cols = 64, Rows = 14, Big = 2;
	public const float Tau = 6.2831853f, Pi = 3.14159265f, Span = BeatTable.Half + 7f, Edge = BeatTable.N * BeatTable.Tile * 0.5f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.006f, 0.007f, 0.014f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Amber = new Vector3( 1f, 0.42f, 0.04f );
	static readonly Vector3 Warn = new Vector3( 1f, 0.1f, 0.06f );
	static readonly Vector3 Fume = new Vector3( 0.74f, 0.74f, 0.78f );
	static readonly Vector3 Violet = new Vector3( 0.42f, 0.14f, 1f );
	static readonly Vector3 Magenta = new Vector3( 1f, 0.1f, 0.62f );
	static readonly Vector3 Lime = new Vector3( 0.12f, 1f, 0.3f );
	static readonly int[] Font =
	{
		0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
		0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
		0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111,
		0b11111, 0b00010, 0b00100, 0b00010, 0b00001, 0b10001, 0b01110,
		0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010,
		0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110,
		0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110,
		0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000,
		0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110,
		0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100,
	};

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: a made-up round without the rules: patterns, previews, warnings, drops and tiles coming back, a change every TestEvery beats.</summary>
	[Property] public bool TestRound { get; set; }
	/// <summary>For pictures, with TestRound: beats between its changes.</summary>
	[Property] public int TestEvery { get; set; } = 4;
	/// <summary>For pictures: the show plays as in this stage of the round (0 .. BeatTable.Stages - 1; -1: as the round says).</summary>
	[Property] public int TestStage { get; set; } = -1;
	/// <summary>For pictures: every column of the floor is one state (dark, lit, warned, dropping, gone, rising), every row a colour; every other row is in the pattern to come.</summary>
	[Property] public bool TestStates { get; set; }
	/// <summary>For pictures: every this many seconds the next seat steps a perfect (0: as the Beat says).</summary>
	[Property] public float TestPerfect { get; set; }
	/// <summary>For pictures: every this many seconds the next seat seems to fall into the pit (0: as the Beat says).</summary>
	[Property] public float TestFell { get; set; }
	[Property, Range( 0f, 8f )] public float SpotPower { get; set; } = 2.6f;
	[Property, Range( 0f, 2f )] public float BeamHaze { get; set; } = 0.028f;
	[Property, Range( 0f, 8f )] public float Fleck { get; set; } = 2.2f;
	[Property, Range( 0f, 4f )] public float StrobePower { get; set; } = 0.9f;
	[Property, Range( 0f, 4f )] public float BlastLight { get; set; } = 0.35f;

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Lamped;
	[Local] public bool Beamy;
	[Local] public bool Counting;         // the song's first beat has been
	[Local] public float Beats;           // beats of the song gone by, and how far through this one
	[Local] public int Count;
	[Local] public float Part;
	[Local] public float Kick;            // 1 on the beat, falling away through it (0 while the party lights are off)
	[Local] public float Left;            // beats until the floor next changes
	[Local] public float Every;
	[Local] public int Act;               // the round's stage
	[Local] public float Heat;            // the same, 0..1
	[Local] public int PatternWas;
	[Local] public float ChangedAt;       // Clock the floor last changed
	[Local] public float StrobeAt;        // Clock a strobe last went off
	[Local] public int StrobeSide;
	[Local] public float EvAt;            // Clock of the newest perfect or fall
	[Local] public float RingAt;          // Clock of the newest perfect or landing
	[Local] public int EvNext;
	[Local] public int GlowCount;
	[Local] public bool Lasing;
	[Local] public Vector3 LaserTone;
	[Local] public Vector3 WallTone;
	[Local, Size( Tiles )] public Vector4[] T;                // as Beat.Tile
	[Local, Size( Tiles )] public Vector4[] TIs;              // as Beat.TileIs
	[Local, Size( Tiles )] public float[] TNext;              // the hue it is lit in next
	[Local, Size( Party.Max )] public Vector4[] P;            // a dancer: x, height above the floor, z, 1 = on the floor
	[Local, Size( Party.Max )] public Vector4[] PStep;        // the tile it is over (-1: none), Clock it came onto it
	[Local, Size( Events )] public Vector4[] Ev;              // as Beat.Event
	[Local, Size( Events )] public Vector4[] EvIs;            // as Beat.EventIs
	[Local, Size( Spots )] public Vector4[] SpotAxis;         // the way a moving head points, and how bright it is
	[Local, Size( Spots )] public Vector4[] SpotTone;
	[Local, Size( Rays )] public Vector4[] LaserTo;           // where a laser's ray ends, and how bright it is
	[Local, Size( Glows )] public Vector4[] Glow;             // a light: x, y, z, reach
	[Local, Size( Glows )] public Vector4[] GlowTint;

	protected override bool ShouldDraw() => Live;

	static float Band( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Hash( Vector2 p )
	{
		var q = fract( new Vector3( p.x, p.y, p.x ) * 0.1031f );
		q += dot( q, new Vector3( q.y, q.z, q.x ) + 33.33f );
		return fract( (q.x + q.y) * q.z );
	}
	static float Noise( Vector2 p )
	{
		var i = floor( p );
		var f = fract( p );
		f = f * f * (new Vector2( 3f, 3f ) - 2f * f);
		float a = Hash( i ), b = Hash( i + new Vector2( 1f, 0f ) ), c = Hash( i + new Vector2( 0f, 1f ) ), d = Hash( i + new Vector2( 1f, 1f ) );
		return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
	}
	/// <summary>Where a ray passes a stretch from a to b: how far off, how far along the ray, how far along the stretch (0..1).</summary>
	static Vector3 Near( Vector3 eye, Vector3 rd, Vector3 a, Vector3 b )
	{
		var ab = b - a; var ao = a - eye;
		float e = dot( ab, ab ), f = dot( ab, rd ), g = dot( ao, rd ), h = dot( ao, ab );
		float span = e - f * f;
		float s = span > 1e-6f ? clamp( (f * g - h) / span, 0f, 1f ) : 0f;
		var on = a + ab * s;
		float t = max( dot( on - eye, rd ), 0f );
		return new Vector3( length( eye + rd * t - on ), t, s );
	}
	/// <summary>How much of a soft ball a ray passes through (0..1) and where along the ray.</summary>
	static Vector2 Soft( Vector3 eye, Vector3 rd, Vector3 centre, float r )
	{
		var hub = centre - eye;
		float along = dot( hub, rd );
		var off = hub - rd * along;
		return new Vector2( along > 0f ? max( 1f - dot( off, off ) / (r * r), 0f ) : 0f, along );
	}
	static Vector3 Flung( Vector3 from, Vector3 way, float fast, float drag, float fall, float t )
	{
		float gone = (1f - exp( -drag * t )) / drag;
		return from + way * (fast * gone) - Up * (fall / drag * (t - gone));
	}
	/// <summary>Where a ray passes an anchor, on the plane through it that faces the eye: x to the picture's right, y up.</summary>
	static Vector2 Facing( Vector3 eye, Vector3 rd, Vector3 anchor )
	{
		var to = anchor - eye;
		var off = rd * dot( to, rd ) - to;
		var fwd = to.Normal;
		var right = normalize( cross( fwd, Up ) );
		return new Vector2( dot( off, right ), dot( off, cross( right, fwd ) ) );
	}
	/// <summary>A four-pointed star about q (in its own sizes).</summary>
	static float Star( Vector2 q ) => max( Band( q.x, 0.28f ) * max( 1f - abs( q.y ), 0f ), Band( q.y, 0.28f ) * max( 1f - abs( q.x ), 0f ) );
	static Vector3 Seat( Party party, float owner ) { var tint = party.Tint[clamp( (int)owner, 0, Party.Max - 1 )]; return new Vector3( tint.x, tint.y, tint.z ); }
	/// <summary>The colour a tile is lit in: green round through blue to pink, never the warning's red or amber.</summary>
	static Vector3 Tone( float hue )
	{
		float a = 0.3f + 0.56f * fract( hue );
		var c = clamp( abs( fract( new Vector3( a, a + 0.6667f, a + 0.3333f ) ) * 6f - 3f ) - 1f, 0f, 1f );
		return c * 0.86f + 0.1f;
	}
	static Vector3 Paint( int k )
	{
		int c = ((k % 6) + 6) % 6;
		return c == 0 ? new Vector3( 1f, 0.1f, 0.55f ) : c == 1 ? new Vector3( 0.08f, 0.7f, 1f ) : c == 2 ? new Vector3( 1f, 0.66f, 0.08f )
			: c == 3 ? new Vector3( 0.5f, 0.22f, 1f ) : c == 4 ? new Vector3( 0.15f, 1f, 0.45f ) : new Vector3( 0.2f, 0.35f, 1f );
	}
	static float Cell( int glyph, int x, int y ) => x < 0 || x > 4 || y < 0 || y > 6 ? 0f : (float)((Font[glyph * 7 + y] >> (4 - x)) & 1);
	/// <summary>A number of one or two figures, each font dot `scale` cells big.</summary>
	static float Numeral( int value, int figures, int x, int y, int scale )
	{
		if ( x < 0 || y < 0 ) return 0f;
		int ch = x / (6 * scale);
		if ( ch >= figures ) return 0f;
		int glyph = figures == 2 && ch == 0 ? value / 10 : value % 10;
		return Cell( glyph, (x - ch * 6 * scale) / scale, y / scale );
	}
	static Vector3 SpotFrom( int i, float ground ) => new Vector3( BeatLamps.SpotX[i], ground + BeatLamps.SpotY[i], BeatLamps.SpotZ[i] );
	static Vector3 LaserFrom( int i, float ground ) => new Vector3( BeatLamps.LaserX[i], ground + BeatLamps.LaserY[i], BeatLamps.LaserZ[i] );
	static Vector3 StrobeFrom( int i, float ground ) => new Vector3( BeatLamps.StrobeX[i], ground + BeatLamps.StrobeY[i], BeatLamps.StrobeZ[i] );
	/// <summary>The mark a moving head goes to on its step-th move: about where it rests, as far off as `wander`.</summary>
	static Vector2 Mark( int i, int step, float wander )
	{
		uint h = Random.Hash( (uint)(i * 7 + 3), (uint)(step + 4096) );
		var at = new Vector2( BeatLamps.SpotAimX[i], BeatLamps.SpotAimZ[i] ) + new Vector2( Random.Float( h ) - 0.5f, Random.Float( h + 1u ) - 0.5f ) * (2f * wander);
		return clamp( at, new Vector2( -Edge, -Edge ), new Vector2( Edge, Edge ) );
	}
	/// <summary>For pictures: whether tile i is lit in the made-up round's pattern.</summary>
	static bool Patterned( int i, int pattern, int fixedStage )
	{
		if ( pattern <= 0 ) return true;
		int stage = fixedStage >= 0 ? max( fixedStage, 1 ) : min( 1 + pattern / 2, BeatTable.Stages - 1 );
		return Random.Float( Random.Hash( (uint)i, (uint)pattern ) ) < BeatTable.StageLit[min( stage, BeatTable.Stages - 1 )];
	}

	void Emit( int what, Vector2 at, float tile, float seat, float hard )
	{
		Ev[EvNext] = new Vector4( at.x, at.y, Now, what );
		EvIs[EvNext] = new Vector4( tile, seat, hard, Count );
		EvNext = (EvNext + 1) % Events;
	}

	/// <summary>For pictures: tile i in the made-up round.</summary>
	void Made( int i, float beats, int every, out Vector4 tile, out Vector4 about )
	{
		int pattern = (int)(beats / every);
		bool was = Patterned( i, pattern - 1, TestStage ), now = Patterned( i, pattern, TestStage ), next = Patterned( i, pattern + 1, TestStage );
		float secs = Beat.BeatSeconds, into = (beats - pattern * every) * secs, left = (pattern + 1) * every - beats, warn = every >= 4 ? 2f : every * 0.5f;
		float lane = 0.02f * (i % BeatTable.N + i / BeatTable.N), hue = fract( pattern * 0.381966f + lane ), coming = fract( (pattern + 1) * 0.381966f + lane ), shown = 0f;
		if ( now )
		{
			if ( !next && left <= warn ) { tile = new Vector4( Beat.Warned, Now - (warn - left) * secs, 0f, hue ); shown = clamp( (warn - left) / warn, 0.05f, 1f ); }
			else tile = new Vector4( Beat.Lit, Now - into, 0f, hue );
		}
		else if ( was && into < 0.7f ) tile = new Vector4( Beat.Dropping, Now - into, into / 0.7f, fract( (pattern - 1) * 0.381966f + lane ) );
		else if ( next && left <= warn + 1f )
		{
			float up = (warn + 1f - left) * secs;
			tile = up < 0.5f ? new Vector4( Beat.Rising, Now - up, 1f - up / 0.5f, coming ) : new Vector4( Beat.Dark, Now - up + 0.5f, 0f, coming );
		}
		else tile = new Vector4( Beat.Gone, Now - into, 1f, hue );
		about = new Vector4( next ? 1f : 0f, 0f, -1f, shown );
	}

	/// <summary>For pictures: tile i on the sheet of every state.</summary>
	void Sheet( int i, out Vector4 tile, out Vector4 about )
	{
		int state = i % BeatTable.N, lane = i / BeatTable.N;
		float turn = fract( Now * 0.7f + lane / (float)BeatTable.N ), hue = lane / (float)BeatTable.N;
		float since = state == Beat.Warned ? max( 2f - Left, 0f ) * Beat.BeatSeconds : state == Beat.Dropping || state == Beat.Rising ? turn * 0.7f : 1f;
		float dropped = state == Beat.Dropping ? turn : state == Beat.Rising ? 1f - turn : state == Beat.Gone ? 1f : 0f;
		tile = new Vector4( state, Now - since, dropped, hue );
		about = new Vector4( (lane & 1) == 1 && state != Beat.Warned && state != Beat.Gone ? 1f : 0f, 0f, -1f, state == Beat.Warned ? 1f : 0f );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var beat = Scene.First<Beat>();
		bool coming = party.IsValid() && party.Floor == Party.Beat - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool on = Active && party.IsValid() && party.Started && beat.IsValid() && beat.Set && (party.Floor == Party.Beat || coming);
		if ( !on ) { Live = false; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool entered = !Live || beat.Round != Round;
		if ( entered )
		{
			Live = true; Round = beat.Round; Was = Now - dt; EvNext = 0; EvAt = -100f; RingAt = -100f; ChangedAt = -100f; StrobeAt = -100f; StrobeSide = 0; PatternWas = beat.Pattern;
			for ( int e = 0; e < Events; e++ ) { Ev[e] = Vector4.Zero; EvIs[e] = Vector4.Zero; }
			for ( int k = 0; k < Party.Max; k++ ) PStep[k] = new Vector4( -1f, -100f, 0f, 0f );
		}
		Ground = Party.Level( Party.Beat );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff); Lamped = !(fx.IsValid() && fx.LampsOff);
		Beamy = Glowing && Lamped && !(fx.IsValid() && fx.VolumetricsOff) && BeamHaze > 0f;

		bool staged = TestRound || TestStates;
		float beats = beat.Count < 0 ? 0f : beat.Count + beat.Part, was = (Was - Now) / Beat.BeatSeconds + beats;
		int every = max( beat.Every, 1 ), change = beat.ChangeAt, stage = beat.Stage;
		Counting = beat.Count >= 0 || staged;
		if ( staged )
		{
			beats = Now / Beat.BeatSeconds; was = Was / Beat.BeatSeconds;
			every = TestStates ? 4 : max( TestEvery, 1 );
			int pattern = (int)(beats / every);
			change = (pattern + 1) * every; stage = TestStates ? 2 : min( pattern / 2, BeatTable.Stages - 1 );
			if ( TestRound && !entered && pattern != (int)(was / every) ) Emit( Beat.Changed, Vector2.Zero, -1f, -1f, 1f );
		}
		if ( TestStage >= 0 ) stage = TestStage;
		stage = clamp( stage, 0, BeatTable.Stages - 1 );
		Beats = beats; Count = (int)floor( beats ); Part = beats - Count;
		Kick = Glowing && Counting ? exp( -4.5f * Part ) : 0f;
		Left = max( change - beats, 0f ); Every = every; Act = stage; Heat = stage / (BeatTable.Stages - 1f);

		for ( int i = 0; i < Tiles; i++ )
		{
			var tile = beat.Tile[i]; var about = beat.TileIs[i];
			if ( TestStates ) Sheet( i, out tile, out about );
			else if ( TestRound ) Made( i, beats, every, out tile, out about );
			T[i] = tile; TIs[i] = about; TNext[i] = TestStates || TestRound ? fract( tile.w + 0.381966f ) : beat.Fate[i].z;
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			var at = party.At[k];
			bool there = k < party.Players && party.State[k] == Party.Alive && at.y - Ground > -0.5f;
			int over = there ? Beat.Over( new Vector2( at.x, at.z ) ) : -1;
			if ( over != (int)PStep[k].x ) PStep[k] = new Vector4( over, entered ? -100f : Now, 0f, 0f );
			P[k] = new Vector4( at.x, at.y - Ground, at.z, there ? 1f : 0f );
		}

		bool made = TestRound || TestPerfect > 0f || TestFell > 0f;
		if ( !made )
			for ( int e = 0; e < Events; e++ ) { Ev[e] = beat.Event[e]; EvIs[e] = beat.EventIs[e]; }
		if ( TestPerfect > 0f && !entered && (int)floor( Now / TestPerfect ) != (int)floor( Was / TestPerfect ) )
		{
			int seat = (int)floor( Now / TestPerfect ) % max( party.Players, 1 );
			Emit( Beat.Perfect, new Vector2( P[seat].x, P[seat].z ), PStep[seat].x, seat, 1f );
		}
		if ( TestFell > 0f && !entered && (int)floor( Now / TestFell ) != (int)floor( Was / TestFell ) )
		{
			int seat = (int)floor( Now / TestFell ) % max( party.Players, 1 );
			Emit( Beat.Fell, new Vector2( P[seat].x, P[seat].z ), PStep[seat].x, seat, 1f );
		}
		float newest = -100f, rung = -100f, changed = ChangedAt;
		for ( int e = 0; e < Events; e++ )
		{
			int what = (int)Ev[e].w;
			if ( what == Beat.Perfect || what == Beat.Fell ) newest = max( newest, Ev[e].z );
			if ( what == Beat.Perfect || what == Beat.Landed ) rung = max( rung, Ev[e].z );
			if ( what == Beat.Changed ) changed = max( changed, Ev[e].z );
		}
		if ( !staged && beat.Pattern != PatternWas && !entered && Now - changed > 0.2f ) changed = Now;
		PatternWas = beat.Pattern;
		EvAt = newest; RingAt = rung;
		if ( changed > ChangedAt + 0.01f && !entered && Act >= BeatTable.Stages - 2 ) { StrobeAt = changed; StrobeSide = (StrobeSide + 1) % BeatLamps.Strobes; }
		ChangedAt = changed;

		int hold = Act < 2 ? 4 : Act < 4 ? 2 : 1;
		float run = beats / hold;
		int step = (int)floor( run );
		float move = Ease( (run - step) * hold / 0.4f );
		for ( int i = 0; i < Spots; i++ )
		{
			var from = SpotFrom( i, Ground );
			var mark = mix( Mark( i, step - 1, 3f + 6f * Heat ), Mark( i, step, 3f + 6f * Heat ), move ) + new Vector2( sin( Now * 0.7f + i * 1.9f ), cos( Now * 0.55f + i * 2.3f ) ) * 1.3f;
			float lit = Glowing && Lamped && i < 4 + 2 * Act ? (Counting ? 0.5f + 0.5f * Kick : 0.5f) * (0.6f + 0.4f * Heat) : 0f;
			SpotAxis[i] = new Vector4( (new Vector3( mark.x, Ground, mark.y ) - from).Normal, lit );
			SpotTone[i] = new Vector4( Paint( i + step / 2 ), 0f );
		}

		int bar = (int)floor( beats / BeatTable.Bar );
		float through = beats / BeatTable.Bar - bar, open = 0.1f + 0.9f * Ease( through < 0.5f ? through * 2f : 2f - through * 2f );
		Lasing = Glowing && Lamped && Counting && Act >= 2;
		LaserTone = (bar & 1) == 0 ? Lime : Magenta;
		WallTone = Tone( bar * 0.21f );
		for ( int l = 0; l < Lasers; l++ )
		{
			var from = LaserFrom( l, Ground );
			uint h = Random.Hash( (uint)(l + 11), (uint)bar );
			float turn = Pi * Random.Float( h );
			var mid = new Vector3( BeatLamps.LaserAimX[l] + (Random.Float( h + 1u ) - 0.5f) * 6f, Ground + 0.03f, BeatLamps.LaserAimZ[l] + (Random.Float( h + 2u ) - 0.5f) * 6f );
			var side = new Vector3( sin( turn ), 0f, cos( turn ) );
			float lit = l >= 2 * (Act - 1) || (Act >= BeatTable.Stages - 1 && ((Count + l) & 1) == 1) ? 0f : 0.55f + 0.45f * Kick;
			for ( int j = 0; j < Fan; j++ ) LaserTo[l * Fan + j] = new Vector4( mid + side * ((j - (Fan - 1) * 0.5f) * 1.7f * open), lit );
		}

		GlowCount = 0;
		if ( Glowing )
		{
			if ( Lamped )
			{
				Glow[GlowCount] = new Vector4( BeatLamps.ScreenX, Ground + BeatLamps.ScreenY, BeatLamps.ScreenZ + 2f, 22f );
				GlowTint[GlowCount] = new Vector4( WallTone * (BlastLight * (0.5f + 1.6f * Kick) * (0.4f + 0.6f * Heat)), 0f );
				GlowCount++;
			}
			for ( int e = 0; e < Events; e++ )
			{
				float age = Now - Ev[e].z;
				if ( (int)Ev[e].w != Beat.Perfect || age < 0f || age > 0.5f || GlowCount >= Glows ) continue;
				Glow[GlowCount] = new Vector4( Ev[e].x, Ground + 1.1f, Ev[e].y, 7f );
				GlowTint[GlowCount] = new Vector4( Gold * (BlastLight * 8f * smoothstep( 0f, 0.03f, age ) * exp( -6f * age )), 0f );
				GlowCount++;
			}
		}
		Was = Now;
	}

	/// <summary>A lit tile's light: a soft glow from within, brighter at its rim, and the beat's pulse running out from its middle.</summary>
	Vector3 Shine( Vector3 tone, Vector2 f, float m, float r )
	{
		float inner = mix( 0.36f, 0.2f, smoothstep( 0f, 1.05f, r ) ), rim = Band( m - 0.92f, 0.05f );
		float pulse = Band( m - 1.12f * Part, 0.09f ) * (1f - Part) * (Kick > 0f ? 1f : 0f);
		float grain = Glowing ? 0.94f + 0.12f * Noise( f * 9f ) : 1f;
		return tone * ((inner * (0.8f + (0.2f + 0.25f * Heat) * Kick) + 0.75f * rim * (0.7f + 0.6f * Kick)) * grain) + mix( tone, Cream, 0.55f ) * ((0.3f + 0.3f * Heat) * pulse);
	}

	/// <summary>A warned tile: red and amber, a bright frame closing on its middle as its beat nears, hatched where the frame has passed.</summary>
	Vector3 Alarm( Vector3 dead, Vector2 f, float m, float since, float strong )
	{
		float left = Left * Beat.BeatSeconds, frac = clamp( left / max( left + since, 1e-3f ), 0f, 1f );
		float blink = 0.5f + 0.5f * cos( Tau * fract( Beats * (Glowing && Left < 1f ? 2f : 1f) ) );
		float bright = 0.45f + 0.55f * (strong > 0.001f ? strong : 1f);
		float inside = 1f - smoothstep( frac - 0.03f, frac, m );
		float stripes = step( 0.5f, fract( (f.x + f.y) * 2.5f + (Glowing ? Now * 0.9f : 0f) ) );
		var face = dead * 0.4f + mix( Warn, Amber, 0.7f * blink ) * (bright * inside * (0.5f + 0.3f * blink)) + Warn * ((1f - inside) * (0.06f + 0.13f * stripes));
		face += mix( Amber, Cream, 0.5f ) * (1.1f * Band( m - frac, 0.045f ) * step( m, 0.99f ));
		return face + Warn * (0.5f * Band( m - 0.95f, 0.035f ));
	}

	/// <summary>A tile's top, as its state has it, with whoever stands on it and what has just happened on it.</summary>
	Vector3 Glass( Vector3 col, Vector2 xz, int i )
	{
		var tile = T[i]; var about = TIs[i];
		int state = (int)tile.x;
		var f = (xz - Beat.TileAt( i )) / BeatLamps.Glass;
		float m = max( abs( f.x ), abs( f.y ) ), since = Now - tile.y;
		if ( state == Beat.Gone ) return Ink * 0.4f;
		if ( m > 1f ) return col * 0.55f;
		float r = length( f ), rim = Band( m - 0.92f, 0.05f );
		var tone = Tone( tile.w );
		var dead = col * 0.2f + Ink;
		var face = dead + Fume * (0.03f * rim);
		if ( state == Beat.Lit ) face = Ink + Shine( tone, f, m, r );
		else if ( state == Beat.Rising )
		{
			float grow = clamp( 1f - tile.z, 0f, 1f ) * smoothstep( 0f, 0.25f, since );
			face = mix( dead, Ink + Shine( tone, f, m, r ), grow * grow ) + Cream * (0.45f * Band( m - 1.1f * grow, 0.08f ) * (1f - grow));
		}
		else if ( state == Beat.Warned ) face = Alarm( dead, f, m, since, about.w );
		else if ( state == Beat.Dropping ) face = dead * (1f - 0.7f * clamp( tile.z, 0f, 1f )) + Cream * (1.25f * exp( -since * 9f )) + Warn * (0.3f * rim * exp( -since * 3f ));
		bool holds = state != Beat.Dropping;
		if ( about.x > 0.5f && holds && state != Beat.Warned )
		{
			float along = abs( f.x ) > abs( f.y ) ? f.y : f.x;
			float dash = Glowing ? step( 0.4f, fract( along * 2.5f + Now * 0.6f ) ) : 1f, near = 0.45f + 0.55f * (1f - clamp( Left / Every, 0f, 1f ));
			face = mix( face, mix( Cream, Tone( TNext[i] ), 0.7f ) * 1.05f, 0.9f * near * dash * Band( m - 0.76f, 0.04f ) );
		}
		float wave = Now - ChangedAt;
		if ( Glowing && holds && wave < 0.8f ) face += mix( tone, Cream, 0.6f ) * ((state == Beat.Lit ? 0.4f : 0.12f) * Band( length( xz ) - 30f * wave, 1.4f ) * (1f - wave / 0.8f));
		if ( !holds ) return face;
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( P[k].w < 0.5f ) continue;
			float far = length( xz - new Vector2( P[k].x, P[k].z ) ), age = Now - PStep[k].y;
			bool mine = (int)PStep[k].x == i;
			if ( far > 3f && !mine ) continue;
			var tint = Seat( party, k );
			if ( Glowing ) face += tint * (0.4f * exp( -far * far / 0.7f ) + (mine ? 0.07f : 0f));
			if ( Sparkle && age < 0.45f ) face += mix( tint, Cream, 0.3f ) * (0.7f * Band( far - 0.35f - 2.2f * Ease( age / 0.45f ), 0.07f ) * (1f - age / 0.45f));
		}
		if ( Now - RingAt > 0.7f ) return face;
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)ev.w;
			float age = Now - ev.z;
			if ( (what != Beat.Perfect && what != Beat.Landed) || age < 0f || age > 0.6f ) continue;
			bool perfect = what == Beat.Perfect;
			if ( !perfect && (!Sparkle || age > 0.3f) ) continue;
			float far = length( xz - new Vector2( ev.x, ev.y ) ), span = perfect ? 0.6f : 0.3f, reach = perfect ? 3.2f : 1.1f, u = age / span;
			if ( far > reach + 0.5f ) continue;
			float ring = Band( far - 0.3f - (reach - 0.3f) * Ease( u ), 0.06f + 0.1f * u ) + (perfect ? 0.6f * Band( far - 0.2f - (reach * 0.55f) * Ease( u ), 0.05f ) : 0f);
			face = mix( face, perfect ? Gold * 1.25f : Cream * 0.7f, clamp( ring * (1f - u) * (perfect ? 1.3f : 0.6f), 0f, 0.95f ) );
		}
		return face;
	}

	/// <summary>The pit under the floor: a glow from its depths, running up its walls.</summary>
	Vector3 Pit( Vector3 col, Vector3 p, Vector3 n, Vector3 albedo, float y )
	{
		float deep = clamp( -y / BeatLamps.Deep, 0f, 1f ), breath = 0.75f + 0.25f * Kick;
		var tone = mix( Violet, Magenta, deep * deep );
		if ( n.y > 0.5f ) return col * 0.45f + tone * ((0.01f + 0.07f * deep * deep) * breath);
		float streak = Noise( new Vector2( (p.x + p.z) * 1.3f, y * 0.7f - Now * 0.8f ) );
		return col * 0.45f + albedo * tone * ((0.1f + 0.5f * deep) * breath * (0.6f + 0.6f * streak));
	}

	/// <summary>The air in a hole in the floor: the pit's glow hanging in it, brightest by the hole's walls.</summary>
	Vector3 Hole( Vector3 eye, Vector3 rd, float depth )
	{
		if ( rd.y > -1e-3f ) return Vector3.Zero;
		float t = (Ground - eye.y) / rd.y;
		if ( t <= 0f || t > depth - 0.15f ) return Vector3.Zero;
		var hit = eye + rd * t;
		var xz = new Vector2( hit.x, hit.z );
		int i = Beat.Over( xz );
		if ( i < 0 ) return Vector3.Zero;
		int state = (int)T[i].x;
		float open = state == Beat.Gone ? 1f : state == Beat.Dropping || state == Beat.Rising ? smoothstep( 0.15f, 0.7f, T[i].z ) : 0f;
		if ( open <= 0f ) return Vector3.Zero;
		var mid = Beat.TileAt( i );
		float half = BeatTable.Tile * 0.5f;
		var f = (xz - mid) / half;
		var col = Violet * (0.16f * Band( max( abs( f.x ), abs( f.y ) ) - 1f, 0.1f ));
		for ( int j = 1; j <= 3; j++ )
		{
			float tj = (Ground - 1.6f * j - eye.y) / rd.y;
			if ( tj > depth ) break;
			var at = eye + rd * tj;
			var g = (new Vector2( at.x, at.z ) - mid) / half;
			float m = max( abs( g.x ), abs( g.y ) );
			if ( m < 1f ) col += mix( Violet, Magenta, j / 3f ) * (0.035f + 0.1f * smoothstep( 0.45f, 1f, m ));
		}
		return col * (open * (0.7f + 0.3f * Kick));
	}

	/// <summary>A lit tile lights what stands on it from below.</summary>
	Vector3 Uplit( Vector3 n, Vector3 albedo, int i, float y )
	{
		int state = (int)T[i].x;
		if ( state != Beat.Lit && state != Beat.Warned ) return Vector3.Zero;
		float fade = 1f - y / 2.6f;
		return albedo * (state == Beat.Lit ? Tone( T[i].w ) : Warn) * (0.5f * fade * fade * (0.55f + 0.45f * max( -n.y, 0f )) * (0.75f + 0.25f * Kick));
	}

	/// <summary>The moving heads' pools of light.</summary>
	Vector3 Spotted( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var col = Vector3.Zero;
		for ( int i = 0; i < Loop.Rolled( Spots ); i++ )
		{
			float lit = SpotAxis[i].w;
			if ( lit <= 0.01f ) continue;
			var delta = SpotFrom( i, Ground ) - p;
			float run = delta.Length;
			var l = delta / run;
			float facing = dot( n, l );
			if ( facing <= 0f ) continue;
			float cone = smoothstep( 0.972f, 0.99f, dot( -l, new Vector3( SpotAxis[i].x, SpotAxis[i].y, SpotAxis[i].z ) ) );
			if ( cone < 0.002f ) continue;
			col += albedo * new Vector3( SpotTone[i].x, SpotTone[i].y, SpotTone[i].z ) * (SpotPower * lit * cone * facing / (1f + run * run * 0.004f));
		}
		return col;
	}

	/// <summary>A moving head's light scattered in the haze between the eye and the pixel: the chord the view ray cuts through its cone.</summary>
	Vector3 Beams( Vector3 eye, Vector3 view, float reach )
	{
		var col = Vector3.Zero;
		for ( int i = 0; i < Loop.Rolled( Spots ); i++ )
		{
			float lit = SpotAxis[i].w;
			if ( lit <= 0.01f ) continue;
			var from = SpotFrom( i, Ground );
			var axis = new Vector3( SpotAxis[i].x, SpotAxis[i].y, SpotAxis[i].z );
			var w = eye - from;
			float b = dot( view, axis ), d = dot( view, w ), e = dot( axis, w ), slant = 1f - b * b;
			if ( slant < 0.03f ) continue;
			float along = min( (b * e - d) / slant, reach );
			if ( along < 0f ) continue;
			var q = eye + view * along - from;
			float s = dot( q, axis ), end = axis.y < -0.05f ? (from.y - Ground) / -axis.y : 60f;
			if ( s < 0.25f || s > end ) continue;
			float wide = 0.1f + s * 0.17f, off = (q - axis * s).Length;
			if ( off >= wide ) continue;
			float core = 1f - off * off / (wide * wide);
			float chord = min( 2f * wide * sqrt( core ) / sqrt( slant ), 9f );
			col += new Vector3( SpotTone[i].x, SpotTone[i].y, SpotTone[i].z ) * (SpotPower * BeamHaze * lit * chord * core / (1f + s * s * 0.012f));
		}
		return col;
	}

	/// <summary>The lasers: each a fan of thin rays over the dancers' heads.</summary>
	Vector3 Lasered( Vector3 eye, Vector3 rd, float depth, float pixel )
	{
		var col = Vector3.Zero;
		for ( int l = 0; l < Loop.Rolled( Lasers ); l++ )
		{
			if ( LaserTo[l * Fan].w <= 0.01f ) continue;
			var from = LaserFrom( l, Ground );
			for ( int j = 0; j < Fan; j++ )
			{
				var to = LaserTo[l * Fan + j];
				var cord = Near( eye, rd, from, new Vector3( to.x, to.y, to.z ) );
				if ( cord.y > depth ) continue;
				float wide = max( 0.03f, cord.y * pixel * 1.3f ), q = cord.x / wide;
				col += LaserTone * (to.w * (1f - 0.75f * cord.z) * (0.8f * exp( -q * q ) + 0.05f * exp( -q * q * 0.03f )));
			}
		}
		return col;
	}

	/// <summary>The mirror ball's flecks, turning with it over everything that faces it.</summary>
	Vector3 Flecks( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var ball = new Vector3( BeatLamps.BallX, Ground + BeatLamps.BallY, BeatLamps.BallZ );
		var away = p - ball;
		float far = away.Length;
		if ( far < 0.9f || far > 40f ) return Vector3.Zero;
		var d = away / far;
		float facing = dot( n, -d );
		if ( facing <= 0f ) return Vector3.Zero;
		float turn = Now * 0.32f;
		var r = new Vector3( d.x * cos( turn ) - d.z * sin( turn ), d.y, d.x * sin( turn ) + d.z * cos( turn ) );
		const float Bands = 30f;
		float lat = MathF.Asin( clamp( r.y, -1f, 1f ) ), lon = MathF.Atan2( r.z, r.x );
		float row = floor( lat / Pi * Bands ), mid = (row + 0.5f) * Pi / Bands;
		float columns = max( 4f, floor( 2f * Bands * cos( mid ) ) );
		float column = floor( (lon / (2f * Pi) + 0.5f) * columns ), centre = ((column + 0.5f) / columns - 0.5f) * 2f * Pi;
		float du = lat - mid, dv = (lon - centre) * cos( mid );
		float fleck = smoothstep( 0.024f, 0.009f, sqrt( du * du + dv * dv ) );
		if ( fleck <= 0f ) return Vector3.Zero;
		float roll = Random.Float( Random.Hash( (uint)(row + 64f), (uint)column ) );
		if ( roll > 0.35f + 0.3f * Heat ) return Vector3.Zero;
		if ( Scene.Occluded( Isl.ToSbox( p + n * 0.04f ), Isl.DirToSbox( -d ), max( far - 0.9f, 0.05f ) / Isl.Inch ) ) return Vector3.Zero;
		var tint = mix( new Vector3( 1f, 0.97f, 0.9f ), Paint( (int)(roll * 40f) ), 0.45f );
		return albedo * tint * (Fleck * fleck * facing * (0.65f + 0.35f * Kick) / (1f + far * far * 0.006f));
	}

	/// <summary>A strobe's pop on what stands near it.</summary>
	Vector3 Strobed( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var delta = StrobeFrom( StrobeSide, Ground ) - p;
		float d2 = dot( delta, delta ), window = 1f - d2 / 484f;
		if ( window <= 0f ) return Vector3.Zero;
		return albedo * Cream * (StrobePower * exp( -(Now - StrobeAt) * 13f ) * window * window * (0.25f + 0.75f * max( dot( n, delta ) / sqrt( max( d2, 1e-4f ) ), 0f )));
	}

	Vector3 Lit( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var col = Vector3.Zero;
		for ( int k = 0; k < Glows; k++ )
		{
			if ( k >= GlowCount ) break;
			var delta = new Vector3( Glow[k].x, Glow[k].y, Glow[k].z ) - p;
			float d2 = dot( delta, delta ), reach = Glow[k].w;
			if ( d2 >= reach * reach ) continue;
			float window = 1f - d2 / (reach * reach);
			col += albedo * new Vector3( GlowTint[k].x, GlowTint[k].y, GlowTint[k].z ) * (window * window * (0.2f + 0.8f * max( dot( n, delta ) / sqrt( max( d2, 1e-4f ) ), 0f )) / (1f + d2 * 0.05f));
		}
		return col;
	}

	/// <summary>What the LED wall shows at cell (x, y): the count of beats to the next change, once in each half of it either side of the decks, and round them the equaliser. x: how lit, y: 1 = it is the count.</summary>
	Vector2 Led( int x, int y )
	{
		int n = Counting ? clamp( (int)ceil( Left - 0.001f ), 0, 99 ) : 0, figures = n > 9 ? 2 : 1, wide = figures * 6 * Big - Big, half = Cols / 2, fold = x < half ? x : x - half, left = (half - wide) / 2, top = (Rows - 7 * Big) / 2;
		if ( fold >= left - 2 && fold < left + wide + 2 ) return new Vector2( n > 0 ? Numeral( n, figures, fold - left, y - top, Big ) : 0f, 1f );
		if ( !Glowing || x % 3 == 2 ) return Vector2.Zero;
		float band = abs( x / 3 - 10.5f ), up = Rows - 1 - y;
		float level = (0.16f + 0.5f * Noise( new Vector2( band * 0.9f + 3f, Beats * 1.7f ) ) + 0.6f * Kick * exp( -band * 0.22f )) * (0.4f + 0.6f * Heat) * Rows;
		return new Vector2( up < level ? (up > level - 1f ? 1.6f : 0.55f + 0.45f * up / Rows) : 0f, 0f );
	}

	/// <summary>The LED wall behind the decks: round dots, seen as dots from near and as their sum from far.</summary>
	Vector3 Wall( Vector3 col, Vector3 eye, Vector3 rd, float depth, float pixel )
	{
		if ( rd.z > -1e-3f ) return col;
		var mid = new Vector3( BeatLamps.ScreenX, Ground + BeatLamps.ScreenY, BeatLamps.ScreenZ );
		float t = (mid.z - eye.z) / rd.z;
		if ( t <= 0f || t > depth + 0.3f ) return col;
		var hit = eye + rd * t;
		var q = new Vector2( (hit.x - mid.x) / BeatLamps.ScreenWide + 0.5f, 0.5f - (hit.y - mid.y) / BeatLamps.ScreenHigh );
		if ( q.x < 0f || q.x > 1f || q.y < 0f || q.y > 1f ) return col;
		var g = new Vector2( q.x * Cols, q.y * Rows );
		int x = min( (int)g.x, Cols - 1 ), y = min( (int)g.y, Rows - 1 );
		var led = Led( x, y );
		float pitch = BeatLamps.ScreenWide / Cols;
		float round = 1f - smoothstep( 0.3f, 0.47f, length( fract( g ) - new Vector2( 0.5f, 0.5f ) ) );
		float cover = mix( round, 0.62f, smoothstep( 0.3f, 0.75f, t * pixel / pitch ) );
		var tone = led.y > 0.5f ? (Left <= 1f ? Warn : Left <= 2f ? Amber : Cream) : mix( WallTone, Tone( Beats / BeatTable.Bar * 0.21f + 0.3f ), 1f - q.y );
		float lit = led.x * (led.y > 0.5f ? 1.5f + 0.5f * Kick : 0.9f);
		float flash = Glowing && led.y < 0.5f ? 0.3f * exp( -max( Now - ChangedAt, 0f ) * 7f ) : 0f;
		return new Vector3( 0.01f, 0.008f, 0.018f ) + tone * (cover * (0.03f + lit + flash));
	}

	/// <summary>The speakers' cones thump: a ring of air off each on the beat.</summary>
	Vector3 Thumps( Vector3 eye, Vector3 rd, float depth )
	{
		var col = Vector3.Zero;
		for ( int s = 0; s < Loop.Rolled( Speakers ); s++ )
		{
			var cone = new Vector3( BeatLamps.SpeakerX[s], Ground + BeatLamps.SpeakerY[s], BeatLamps.SpeakerZ[s] );
			if ( dot( cone - eye, rd ) > depth + 0.4f ) continue;
			float far = length( Facing( eye, rd, cone ) ) / BeatLamps.SpeakerSize[s];
			if ( far > 2.4f ) continue;
			col += mix( WallTone, Cream, 0.4f ) * ((0.3f + 0.4f * Heat) * (Band( far - 0.8f - 1.3f * Part, 0.1f ) * (1f - Part) * (1f - Part) + 0.25f * Kick * max( 1f - far, 0f )));
		}
		return col;
	}

	/// <summary>The strobe that has just gone off, as a lamp: a hot core and a streak across it.</summary>
	Vector3 Flare( Vector3 eye, Vector3 rd, float depth )
	{
		var lamp = StrobeFrom( StrobeSide, Ground );
		if ( dot( lamp - eye, rd ) > depth + 0.4f ) return Vector3.Zero;
		var q = Facing( eye, rd, lamp );
		if ( abs( q.x ) > 2.4f || abs( q.y ) > 1f ) return Vector3.Zero;
		float core = max( 1f - dot( q, q ) / 0.4f, 0f );
		return Cream * (exp( -(Now - StrobeAt) * 13f ) * (1.5f * core * core * core + 0.7f * Band( q.y, 0.04f ) * max( 1f - abs( q.x ) / 2.2f, 0f )));
	}

	/// <summary>What has just happened, in the air: a perfect's gold stars, and the streak of whoever fell into the pit.</summary>
	Vector3 Bursts( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)ev.w;
			float age = Now - ev.z;
			if ( (what != Beat.Perfect && what != Beat.Fell) || age < 0f || age > 1.4f ) continue;
			var from = new Vector3( ev.x, Ground + 0.9f, ev.y );
			if ( what == Beat.Fell )
			{
				if ( !Sparkle ) continue;
				var head = from - Up * (9f * age * age);
				var cord = Near( eye, rd, head, head + Up * min( 3.2f, 10f * age ) );
				if ( cord.y > depth + 0.3f ) continue;
				var tint = Seat( party, EvIs[e].y );
				float wide = 0.07f + 0.22f * cord.z;
				col += mix( tint, Cream, 0.35f * (1f - cord.z) ) * (1.2f * (1f - cord.z) * (1f - smoothstep( wide * 0.3f, wide, cord.x )) * (1f - age / 1.4f));
				continue;
			}
			if ( age > 0.9f ) continue;
			var hub = from + Up * 0.8f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 14f ) continue;
			if ( Glowing && age < 0.3f )
			{
				var flash = Soft( eye, rd, from, 0.3f + 0.8f * Ease( age / 0.12f ) );
				if ( flash.y < depth + 0.4f ) col += mix( Gold, Cream, 0.4f ) * (0.8f * flash.x * flash.x * exp( -age * 11f ));
			}
			if ( !Sparkle ) continue;
			uint id = ((uint)e + (uint)(ev.z * 31f)) * 32u;
			for ( int j = 0; j < Loop.Rolled( Stars ); j++ )
			{
				uint h = Random.Hash( id + (uint)j, 29u );
				var at = Flung( from, (Random.Direction( h ) * 0.8f + Up * 0.9f).Normal, 4.5f + 3f * Random.Float( h + 1u ), 3f, 5f, age );
				if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
				col = mix( col, (j % 3 == 0 ? Cream : Gold) * 1.1f, clamp( 1.6f * Star( Facing( eye, rd, at ) / (0.26f * (1f - age / 0.9f) + 0.03f) ), 0f, 1f ) );
			}
		}
		return col;
	}

	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		bool sky = px.Depth > 1e29f;
		float depth = sky ? 1e6f : px.Depth * Isl.Inch;
		float pixel = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y;
		var col = px.Color.Rgb;
		if ( !sky )
		{
			var p = eye + rd * depth;
			float y = p.y - Ground;
			if ( y > -BeatLamps.Deep - 2f && y < 12.5f && abs( p.x ) < Span && abs( p.z ) < Span )
			{
				var surface = Scene.Albedo.Sample( px.Uv );
				var normal = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
				if ( surface.a >= 0.5f && normal.Length > 0.5f )
				{
					var albedo = surface.Rgb; var n = normal.Normal;
					var xz = new Vector2( p.x, p.z );
					int i = y < 2.6f ? Beat.Over( xz ) : -1;
					int state = i >= 0 ? (int)T[i].x : Beat.Gone;
					bool moving = state == Beat.Dropping || state == Beat.Rising;
					bool top = i >= 0 && n.y > 0.6f && y < 0.2f && y > (moving ? -BeatLamps.Drop * T[i].z - 0.9f : -0.4f);
					if ( top ) col = Glass( col, xz, i );
					else if ( y < -0.3f && abs( p.x ) < BeatTable.Half + 0.5f && abs( p.z ) < BeatTable.Half + 0.5f ) { if ( Glowing ) col = Pit( col, p, n, albedo, y ); }
					else if ( i >= 0 && Glowing ) col += Uplit( n, albedo, i, y );
					if ( Glowing && !top )
					{
						if ( Lamped ) col += Spotted( p, n, albedo );
						if ( Lamped && Now - StrobeAt < 0.3f ) col += Strobed( p, n, albedo );
						col += Flecks( p, n, albedo );
						if ( GlowCount > 0 ) col += Lit( p, n, albedo );
					}
				}
			}
		}
		if ( Glowing ) col += Hole( eye, rd, depth );
		col = Wall( col, eye, rd, depth, pixel );
		if ( Beamy ) col += Beams( eye, rd, depth );
		if ( Lasing ) col += Lasered( eye, rd, depth, pixel );
		if ( Glowing && Lamped && Now - StrobeAt < 0.3f ) col += Flare( eye, rd, depth );
		if ( Glowing && Sparkle && Counting ) col += Thumps( eye, rd, depth );
		if ( Now - EvAt < 1.5f ) col = Bursts( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
