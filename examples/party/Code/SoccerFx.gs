using static Sandbox.Gpu.Glsl;

/// <summary>
/// For pictures: a round nobody plays, the same for the effects and the HUD, twelve seconds long and then again. A
/// ball falls into the middle and lands at 1.2 seconds; seat 0 walks to it, has it in reach from 2.4, touches it at
/// 2.5 and kicks it at 3 into seat 1's goal: a goal at 3.7, a point up for seat 0 and one down for seat 1; the net
/// holds it and a new one falls from 4.9 to 6.1. The other ball is seat 2's, who kicks it at 1.5 into the boards (2.5);
/// seat 3 takes it at 5 and kicks it at 6 onto the post of seat 5's goal (6.5); seat 5 takes it at 8 and walks it into
/// its own goal at 9.5, which costs it a point; a new one falls from 10.7 to 11.9.
/// </summary>
public static class SoccerFxDrill
{
	public const int Tells = 13;
	public const float Lap = 12f;
	static readonly int[] Had = { 1, 2, 0, 1, 0, 1, 3, 0 };
	static readonly float[] LegT = { 0f, 2.5f, 3f, 3.7f, 0f, 1.5f, 2.5f, 4.2f, 5f, 6f, 6.5f, 7.3f, 8f, 9f, 9.5f };
	static readonly float[] LegX = { 0f, 0f, 0f, 0f, -6f, -6f, 5.23f, -2f, -3f, -3.2f, -9.48f, -5.5f, -6f, -7f, -8.13f };
	static readonly float[] LegZ = { 0f, 0f, -0.8f, -11.5f, 2f, 2f, -10.33f, -4f, -3.4f, -3.6f, -6.08f, -5f, -5.6f, -7f, -8.13f };
	static readonly float[] TellT = { 1.2f, 1.5f, 2.5f, 2.5f, 3f, 3.7f, 5f, 6f, 6.1f, 6.5f, 8f, 9.5f, 11.9f };
	static readonly float[] TellKind = { 6f, 1f, 7f, 2f, 1f, 4f, 7f, 1f, 6f, 3f, 7f, 5f, 6f };
	static readonly float[] TellX = { 0f, -6f, 0f, 5.23f, 0f, 0f, -3f, -3.2f, 1.5f, -9.48f, -6f, -8.13f, -1.5f };
	static readonly float[] TellZ = { 0f, 2f, 0f, -10.33f, -0.8f, -11.5f, -3.4f, -3.6f, -1f, -6.08f, -5.6f, -8.13f, 1f };
	static readonly float[] TellSeat = { -1f, 2f, 0f, 2f, 0f, 0f, 3f, 3f, -1f, 3f, 5f, 5f, -1f };
	static readonly float[] TellBall = { 0f, 1f, 0f, 1f, 0f, 0f, 1f, 1f, 0f, 1f, 1f, 1f, 1f };
	static readonly float[] TellOther = { -1f, -1f, -1f, -1f, -1f, 1f, -1f, -1f, -1f, 5f, -1f, 5f, -1f };
	static readonly float[] TellHard = { 0f, 17f, 2f, 17f, 15f, 15f, 1f, 14f, 0f, 14f, 1f, 3f, 0f };

	public static float Into( float now ) => now - Lap * floor( now / Lap );
	static void Rolls( int first, int last, float t, out Vector2 at, out Vector2 go )
	{
		at = new Vector2( LegX[last], LegZ[last] ); go = Vector2.Zero;
		for ( int j = first; j < last; j++ )
		{
			if ( t < LegT[j] || t >= LegT[j + 1] ) continue;
			var a = new Vector2( LegX[j], LegZ[j] ); var b = new Vector2( LegX[j + 1], LegZ[j + 1] );
			float span = LegT[j + 1] - LegT[j];
			at = mix( a, b, (t - LegT[j]) / span ); go = (b - a) / span;
		}
	}
	static float Arc( float t, float from, float to ) => t > from && t < to ? sin( 3.1415927f * (t - from) / (to - from) ) : 0f;
	static Vector2 Walk( Vector2 a, Vector2 b, float from, float to, float t ) => mix( a, b, smoothstep( from, to, t ) );
	public static int State( int i, float t ) => i == 0 ? (t < 1.2f ? Soccer.Falling : t < 3.7f ? Soccer.Live : t < 4.9f ? Soccer.Caught : t < 6.1f ? Soccer.Falling : Soccer.Live) : t < 9.5f ? Soccer.Live : t < 10.7f ? Soccer.Caught : t < 11.9f ? Soccer.Falling : Soccer.Live;
	/// <summary>Seconds into the lap at which ball i, falling, lands.</summary>
	public static float Lands( int i, float t ) => i == 1 ? 11.9f : t < 1.2f ? 1.2f : 6.1f;
	/// <summary>The last seat to have touched ball i (-1: nobody).</summary>
	public static int Last( int i, float t ) => i == 0 ? (t >= 2.5f && t < 4.9f ? 0 : -1) : t < 5f ? 2 : t < 8f ? 3 : t < 10.7f ? 5 : -1;
	/// <summary>Ball i as Soccer.Ball and Soccer.BallGo have it.</summary>
	public static void Ball( int i, float t, out Vector4 ball, out Vector4 go )
	{
		Vector2 at, v;
		if ( i == 0 ) Rolls( 0, 3, t, out at, out v ); else Rolls( 4, 14, t, out at, out v );
		int state = State( i, t );
		float high = Soccer.BallRadius + (i == 0 ? 1.1f * Arc( t, 3f, 3.7f ) : 1.3f * Arc( t, 1.5f, 2.5f ) + 0.9f * Arc( t, 6f, 6.5f ));
		if ( state == Soccer.Caught ) { at = Soccer.GoalAt( i == 0 ? 1 : 5 ) + Soccer.Out( i == 0 ? 1 : 5 ) * 1.2f; v = Vector2.Zero; }
		if ( (i == 0 && t >= 4.9f) || (i == 1 && t >= 10.7f) ) { at = i == 0 ? new Vector2( 1.5f, -1f ) : new Vector2( -1.5f, 1f ); v = Vector2.Zero; }
		if ( state == Soccer.Falling ) { float u = 1f - (Lands( i, t ) - t) / Soccer.FallSeconds; high += Soccer.FallFrom * (1f - u * u); }
		ball = new Vector4( at.x, at.y, high, state ); go = new Vector4( v.x, v.y, 0f, 0f );
	}
	/// <summary>Where seat k stands (x, z) and the way it faces (radians, 0 = +Z).</summary>
	public static Vector3 Stands( int k, float t )
	{
		var home = Soccer.SpawnAt( k );
		var at = home; var face = -Soccer.Out( k );
		if ( k == 0 ) { at = t < 2.5f ? Walk( home, new Vector2( 0f, 1.3f ), 1.2f, 2.5f, t ) : Walk( new Vector2( 0f, 1.3f ), new Vector2( 0f, 0.3f ), 2.5f, 3f, t ); face = new Vector2( 0f, -1f ); }
		if ( k == 2 ) { face = normalize( new Vector2( 11.23f, -12.33f ) ); at = new Vector2( -6f, 2f ) - face * 1.1f; }
		if ( k == 3 ) { face = normalize( new Vector2( -6.28f, -2.48f ) ); at = Walk( home, new Vector2( -2.1f, -3.2f ), 3f, 4.8f, t ); }
		if ( k == 5 ) { at = t < 8f ? Walk( home, new Vector2( -5.2f, -4.8f ), 7f, 8f, t ) : Walk( new Vector2( -5.2f, -4.8f ), new Vector2( -6.3f, -6.3f ), 8f, 9f, t ); face = Soccer.Out( 5 ); }
		return new Vector3( at.x, at.y, atan( face.x, face.y ) );
	}
	public static int Points( int k, float t ) => Had[k] + (k == 0 && t >= 3.7f ? 1 : 0) - (k == 1 && t >= 3.7f ? 1 : 0) - (k == 5 && t >= 9.5f ? 1 : 0);
	/// <summary>Seat k's goals scored, goals against, and of those its own.</summary>
	public static Vector3 Tally( int k, float t ) => new Vector3( Had[k] + (k == 0 && t >= 3.7f ? 1f : 0f), (k == 1 && t >= 3.7f ? 1f : 0f) + (k == 5 && t >= 9.5f ? 1f : 0f), k == 5 && t >= 9.5f ? 1f : 0f );
	/// <summary>The j-th thing that happens, as Soccer.Event and Soccer.EventIs have it, but with the seconds into the lap for its Clock.</summary>
	public static void Tell( int j, out Vector4 ev, out Vector4 about )
	{
		ev = new Vector4( TellX[j], TellZ[j], TellT[j], TellKind[j] );
		about = new Vector4( TellSeat[j], TellBall[j], TellOther[j], TellHard[j] );
	}
}

/// <summary>
/// Everything that tells the pitch's players what is going on, drawn from the Soccer's ledgers and never changing them.
/// Each frame the balls, the goals, whoever stands on the pitch and what has happened are copied into this component's
/// own tables (or staged by the Test fields, for pictures).
/// A ball lies in a bold ring in the colour of the seat that touched it last, white while nobody has, with dashes
/// turning round it and a small pennant of the same colour bobbing over it; the ring jumps and flashes white when the
/// ball changes hands. Ahead of a ball that rolls fast run chevrons along the way it goes, as far as it will be in
/// half a second. A falling ball wears its shadow on the turf, darker and tighter as it nears, a dashed outline of
/// where it will lie, a ring that closes on it and turns white hot in the last third of a second, and a dashed line
/// hangs from it. Every goal has its mouth's line and the box before it in its seat's colour; whoever plays has
/// their own box striped with chevrons, a cream core in its line and an arrow bobbing over the goal. A ball rolling at
/// a goal, or lying before it, lights that goal's line red and white, thicker and faster the nearer it comes, and
/// washes its box red; for whoever plays, rings run out from their own goal over the turf and its arrow blinks red.
/// The line stutters when a ball has gone in. While a ball is within a dash of whoever plays, it wears an arrowhead on its far side:
/// the way a dash into it from there would send it.
/// A kick throws a star, a ring and clods the way the ball goes, and a ball kicked hard drags a streak in its
/// kicker's colour through the air and over the turf; the boards give a puff of dust, a post a white flash, a star
/// and sparks, a ball that lands a ring, dust and clods. A goal is a blast in the scorer's colour at the mouth: a
/// flash, a star, three volleys of confetti thrown into the pitch and rings over the whole turf; the scorer stands in
/// a column of its colour under a gold star, and the seat that let it in under a dark arrow that sinks onto a dark
/// blot. An own goal has none of that: rings close in on the goal in its owner's colour, dust sags out of the mouth,
/// a few scraps drop from the bar, the mouth stutters and stars circle the owner's head.
/// PARTICLES in the effects panel (F1) switches the stars, rings, clods, dust, sparks, confetti, streaks, the sinking
/// arrow, the blot and the circling stars, PARTY LIGHTS the flashes and the scorer's column; every ring, pennant,
/// shadow, line, box, arrow and chevron of the marks always draws, and none of it once the floor has broken.
/// </summary>
[Title( "Soccer effects" ), Category( "Party" ), Icon( "sports_soccer" ), Order( 99 )]
public sealed class SoccerFx : GpuComponent
{
	public const int Events = Soccer.Events, Balls = Soccer.Balls;
	public const float Tau = 6.2831853f, Pi = 3.1415927f, Radius = Soccer.BallRadius, Edge = Soccer.Half + 3f, Room = 18f;
	public const float BoxDeep = 2.6f, BoxHalf = 3.1f, RingAt = 1f, HaloAt = 1.42f, HardFrom = 9f, Ahead = 0.5f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Pale = new Vector3( 1.3f, 1.24f, 1.12f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Warn = new Vector3( 0.85f, 0.02f, 0.02f );
	static readonly Vector3 Dusty = new Vector3( 0.62f, 0.58f, 0.46f );
	static readonly Vector3 Clod = new Vector3( 0.12f, 0.3f, 0.05f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: SoccerFxDrill's made-up round without the rules: balls falling, pushed, kicked, off the boards and a post, a goal, an own goal.</summary>
	[Property] public bool TestRound { get; set; }
	/// <summary>For pictures, with TestRound: the round begins this many seconds into its twelve.</summary>
	[Property] public float TestFrom { get; set; }
	/// <summary>For pictures: the balls are drawn as plain white balls and, with TestRound, whoever stands in the made-up round as a peg, where the scenery has no models for them.</summary>
	[Property] public bool TestPieces { get; set; }
	/// <summary>For pictures: every goal is in this much danger, 0..1 (0: as the balls say).</summary>
	[Property] public float TestDanger { get; set; }
	/// <summary>For pictures: every this many seconds one of the things that happen happens at the next seat's goal, each kind in turn (0: as the Soccer says).</summary>
	[Property] public float TestEvents { get; set; }
	/// <summary>For pictures, with TestEvents: only this kind of thing happens (Soccer.Kicked ..; 0: each in turn).</summary>
	[Property] public int TestEvent { get; set; }
	/// <summary>For pictures: this seat (1..8) is marked as whoever plays, though a bot plays it (0: the human).</summary>
	[Property] public int TestView { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public int Lapped;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Began;           // Clock the storey's effects came alive
	[Local] public float Staged;          // seconds into the made-up round
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Plain;            // the balls are drawn as plain balls
	[Local] public bool Pegged;           // and whoever stands on the pitch as a peg
	[Local] public bool Intact;           // the floor has not broken: the marks are drawn
	[Local] public int ViewSeat;
	[Local] public int EvNext;
	[Local] public float EvAt;            // Clock of the newest thing that happened
	[Buffer( Balls )] public Vector4[] Orb;            // a ball: x, z, its middle's height over the turf, Away / Falling / Live / Caught
	[Buffer( Balls )] public Vector4[] OrbGo;          // the way it rolls (x, z), how fast, the last seat to touch it (-1: nobody)
	[Buffer( Balls )] public Vector4[] OrbIs;          // Clock it lands, Clock it last changed hands, Clock it was last kicked hard, the seat that kicked it
	[Buffer( Party.Max )] public Vector4[] Gate;       // a goal: 1 = its seat is in the round, how near a ball is to going in 0..1, Clock one last went in, 1 = its own seat put that one in
	[Buffer( Party.Max )] public Vector4[] Body;       // a seat: x, z, the way it faces, the ball within a dash of it + 1 (0: none)
	[Buffer( Events )] public Vector4[] Ev;            // as Soccer.Event
	[Buffer( Events )] public Vector4[] EvIs;          // as Soccer.EventIs
	[Buffer( Events )] public Vector4[] EvWay;         // the way the ball went when it happened (x, z)

	protected override bool ShouldDraw() => Live;

	static float Band( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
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
	/// <summary>Whether a ray passes within r of a place ahead of the eye.</summary>
	static bool Passes( Vector3 eye, Vector3 rd, Vector3 centre, float r )
	{
		var hub = centre - eye;
		float along = dot( hub, rd );
		return along > 0f && dot( hub, hub ) - along * along < r * r;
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
	/// <summary>How much of a small ball at a place a ray passes through (0..1), if nothing nearer hides it.</summary>
	static float Speck( Vector3 eye, Vector3 rd, Vector3 at, float r, float depth )
	{
		var hub = at - eye;
		float along = dot( hub, rd );
		if ( along < 0f || along > depth + 0.05f ) return 0f;
		return 1f - smoothstep( r * r * 0.35f, r * r, dot( hub, hub ) - along * along );
	}
	/// <summary>A four-pointed star about q (in its own sizes).</summary>
	static float Star( Vector2 q ) => max( Band( q.x, 0.28f ) * max( 1f - abs( q.y ), 0f ), Band( q.y, 0.28f ) * max( 1f - abs( q.x ), 0f ) );
	static float Spiked( Vector2 q ) => max( Star( q ), Star( new Vector2( q.x + q.y, q.x - q.y ) * 0.9f ) );
	/// <summary>How far inside an arrow that points down a spot is (below 0: outside); the arrow is 1.6 tall.</summary>
	static float Arrow( Vector2 q )
	{
		float head = min( ((q.y + 0.75f) * 0.94f - abs( q.x )) * 0.73f, 0.05f - q.y ), stem = min( 0.3f - abs( q.x ), min( q.y + 0.1f, 0.85f - q.y ) );
		return max( head, stem );
	}
	/// <summary>How far inside a pennant, two chevrons that point down, a spot is (below 0: outside); it is 1.2 tall.</summary>
	static float Pennant( Vector2 q )
	{
		float v = q.y - abs( q.x ) * 0.9f;
		return min( max( 0.14f - abs( v + 0.45f ), 0.14f - abs( v - 0.05f ) ), 0.62f - abs( q.x ) );
	}
	/// <summary>A line of the marks: its paint over a dark edge, `off` from its middle.</summary>
	static Vector3 Stroke( Vector3 col, float off, float half, Vector3 paint, float much )
	{
		col = mix( col, Ink, 0.75f * much * (1f - smoothstep( half, half * 1.8f, abs( off ) )) );
		return mix( col, paint, 0.96f * much * (1f - smoothstep( half * 0.55f, half, abs( off ) )) );
	}
	static int Whole( float v ) => (int)floor( v + 0.5f );
	static Vector3 Seat( Party party, float owner ) { var tint = party.Tint[clamp( Whole( owner ), 0, Party.Max - 1 )]; return new Vector3( tint.x, tint.y, tint.z ); }
	/// <summary>The colour a ball's marks wear: its last seat's, pale while nobody has touched it.</summary>
	static Vector3 Owned( Party party, float owner ) => owner < -0.5f ? Pale : Seat( party, owner ) * 1.3f;

	void Note( int slot, Vector4 ev, Vector4 about, Vector2 way )
	{
		Ev[slot] = ev; EvIs[slot] = about; EvWay[slot] = new Vector4( way.x, way.y, 0f, 0f );
	}
	void Emit( float what, Vector2 at, float seat, float ball, float other, float hard, Vector2 way )
	{
		Note( EvNext, new Vector4( at.x, at.y, Now, what ), new Vector4( seat, ball, other, hard ), way );
		EvNext = (EvNext + 1) % Events;
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var soccer = Scene.First<Soccer>();
		bool coming = party.IsValid() && party.Floor == Party.Soccer - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool here = party.IsValid() && party.Floor == Party.Soccer && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		bool on = Active && party.IsValid() && party.Started && soccer.IsValid() && soccer.Set && (here || coming);
		if ( !on ) { Live = false; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool staged = TestRound, entered = !Live || soccer.Round != Round;
		if ( entered )
		{
			Live = true; Round = soccer.Round; Began = Now; Was = Now - dt; EvNext = 0; EvAt = -100f;
			for ( int e = 0; e < Events; e++ ) { Ev[e] = Vector4.Zero; EvIs[e] = Vector4.Zero; EvWay[e] = Vector4.Zero; }
			for ( int i = 0; i < Balls; i++ ) { OrbGo[i] = new Vector4( 0f, 0f, 0f, -1f ); OrbIs[i] = new Vector4( 0f, -100f, -100f, -1f ); }
			for ( int k = 0; k < Party.Max; k++ ) Gate[k] = new Vector4( 0f, 0f, -100f, 0f );
		}
		Staged = Now - Began + TestFrom;
		int lap = staged ? (int)floor( Staged / SoccerFxDrill.Lap ) : 0;
		bool reset = entered || lap != Lapped;
		Lapped = lap;
		Ground = Party.Level( Party.Soccer );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Plain = TestPieces; Pegged = TestPieces && staged; Intact = coming || party.Phase != Party.Break;
		int view = clamp( TestView - 1, 0, Party.Max - 1 );
		ViewSeat = (TestView > 0 || party.Bot[0] == 0) && view < party.Players ? view : -1;
		float t = SoccerFxDrill.Into( Staged ), w = reset ? -1f : t - (Now - Was);
		bool kicks = staged || party.Phase == Party.Play;

		for ( int i = 0; i < Balls; i++ )
		{
			Vector4 ball, go;
			float lands = soccer.BallIs[i].z, last = soccer.BallIs[i].x;
			if ( staged ) { SoccerFxDrill.Ball( i, t, out ball, out go ); lands = Now + SoccerFxDrill.Lands( i, t ) - t; last = SoccerFxDrill.Last( i, t ); }
			else { ball = soccer.Ball[i]; go = soccer.BallGo[i]; }
			var v = new Vector2( go.x, go.y );
			float fast = length( v ), swapped = !reset && Whole( last ) != Whole( OrbGo[i].w ) ? Now : OrbIs[i].y;
			Orb[i] = ball;
			OrbGo[i] = new Vector4( fast > 0.05f ? v.x / fast : 0f, fast > 0.05f ? v.y / fast : 0f, fast, last );
			OrbIs[i] = new Vector4( lands, reset ? -100f : swapped, reset ? -100f : OrbIs[i].z, OrbIs[i].w );
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] != Party.Absent;
			var stand = staged ? SoccerFxDrill.Stands( k, t ) : new Vector3( party.At[k].x, party.At[k].z, party.At[k].w );
			float within = 0f, least = Soccer.KickReach;
			for ( int i = 0; i < Balls; i++ )
			{
				float far = length( new Vector2( Orb[i].x - stand.x, Orb[i].y - stand.y ) );
				if ( Whole( Orb[i].w ) == Soccer.Live && far < least ) { least = far; within = i + 1; }
			}
			Body[k] = new Vector4( stand.x, stand.y, stand.z, there && kicks ? within : 0f );
		}

		if ( staged && !reset )
			for ( int j = 0; j < SoccerFxDrill.Tells; j++ )
			{
				Vector4 ev, about;
				SoccerFxDrill.Tell( j, out ev, out about );
				if ( w >= ev.z || t < ev.z ) continue;
				int ball = clamp( Whole( about.y ), 0, Balls - 1 );
				Emit( ev.w, new Vector2( ev.x, ev.y ), about.x, about.y, about.z, about.w, new Vector2( OrbGo[ball].x, OrbGo[ball].y ) );
			}
		if ( TestEvents > 0f )
		{
			int beat = (int)floor( Now / TestEvents );
			if ( !entered && beat != (int)floor( Was / TestEvents ) )
			{
				int cast = max( party.Players, 1 ), seat = beat % cast, next = (seat + 1) % cast, what = TestEvent > 0 ? TestEvent : 1 + beat % Soccer.Landed;
				var o = Soccer.Out( seat );
				var at = what == Soccer.Goal ? Soccer.GoalAt( next ) : what == Soccer.OwnGoal ? Soccer.GoalAt( seat ) : what == Soccer.Post ? Soccer.GoalAt( seat ) + Soccer.Along( seat ) * Soccer.Mouth - o * Radius : what == Soccer.Bounced ? o * (Soccer.Apothem - Radius) + Soccer.Along( seat ) * 3.7f : what == Soccer.Kicked ? Soccer.SpawnAt( seat ) - o : Vector2.Zero;
				Emit( what, at, what == Soccer.Landed ? -1f : seat, 0f, what == Soccer.Goal ? next : what == Soccer.OwnGoal || what == Soccer.Post ? seat : -1f, Soccer.KickSpeed, what == Soccer.Goal ? Soccer.Out( next ) : what == Soccer.OwnGoal ? o : -o );
			}
		}
		if ( !staged && TestEvents <= 0f )
			for ( int e = 0; e < Events; e++ )
			{
				var ev = soccer.Event[e];
				if ( ev.z == Ev[e].z && ev.w == Ev[e].w ) continue;
				int ball = clamp( Whole( soccer.EventIs[e].y ), 0, Balls - 1 );
				Note( e, ev, soccer.EventIs[e], new Vector2( OrbGo[ball].x, OrbGo[ball].y ) );
			}
		float newest = -100f;
		for ( int e = 0; e < Events; e++ ) if ( Whole( Ev[e].w ) != 0 && Ev[e].z > 0f ) newest = max( newest, Ev[e].z );
		EvAt = newest;
		for ( int i = 0; i < Balls; i++ )
		{
			float kickedAt = -100f, kicker = -1f;
			for ( int e = 0; e < Events; e++ )
				if ( Whole( Ev[e].w ) == Soccer.Kicked && Whole( EvIs[e].y ) == i && EvIs[e].w >= HardFrom && Ev[e].z > kickedAt ) { kickedAt = Ev[e].z; kicker = EvIs[e].x; }
			OrbIs[i] = new Vector4( OrbIs[i].x, OrbIs[i].y, kickedAt, kicker );
		}

		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] != Party.Absent;
			var o = Soccer.Out( k );
			float danger = 0f;
			for ( int i = 0; i < Balls; i++ )
			{
				if ( Whole( Orb[i].w ) != Soccer.Live ) continue;
				var p = new Vector2( Orb[i].x, Orb[i].y ); var v = new Vector2( OrbGo[i].x, OrbGo[i].y ) * OrbGo[i].z;
				float gap = Soccer.Apothem - dot( p, o ), side = p.x * o.y - p.y * o.x, closing = dot( v, o ), slides = v.x * o.y - v.y * o.x;
				float lies = (1f - smoothstep( 1.2f, BoxDeep + 1f, gap )) * (1f - smoothstep( Soccer.Mouth, BoxHalf + 0.6f, abs( side ) ));
				float shot = 0f;
				if ( closing > 1f )
				{
					float eta = gap / closing;
					shot = (1f - smoothstep( Soccer.Mouth + 0.3f, Soccer.Mouth + 1.3f, abs( side + slides * eta ) )) * (1f - smoothstep( 0.3f, 1.5f, eta ));
				}
				danger = max( danger, max( 0.5f * lies, shot ) );
			}
			if ( TestDanger > 0f ) danger = TestDanger;
			if ( !Intact ) danger = 0f;
			float wentIn = -100f, own = 0f;
			for ( int e = 0; e < Events; e++ )
			{
				int what = Whole( Ev[e].w );
				if ( (what == Soccer.Goal || what == Soccer.OwnGoal) && Whole( EvIs[e].z ) == k && Ev[e].z > wentIn ) { wentIn = Ev[e].z; own = what == Soccer.OwnGoal ? 1f : 0f; }
			}
			Gate[k] = new Vector4( there ? 1f : 0f, entered ? danger : mix( Gate[k].y, danger, 1f - exp( -14f * dt ) ), wentIn, own );
		}
		Was = Now;
	}

	/// <summary>For pictures: where a ray first meets a plain peg that stands on `foot`, and how brightly that face is lit.</summary>
	static bool Peg( Vector3 eye, Vector3 rd, Vector3 foot, float r, float tall, float reach, out float t, out float lit )
	{
		t = 0f; lit = 1f;
		var oc = eye - foot;
		if ( rd.y < -1e-4f )
		{
			float cap = (tall - oc.y) / rd.y;
			var p = new Vector2( oc.x + rd.x * cap, oc.z + rd.z * cap );
			if ( cap > 0f && cap < reach && dot( p, p ) < r * r ) { t = cap; return true; }
		}
		float a = rd.x * rd.x + rd.z * rd.z, b = oc.x * rd.x + oc.z * rd.z, c = oc.x * oc.x + oc.z * oc.z - r * r, root = b * b - a * c;
		if ( a < 1e-6f || root < 0f ) return false;
		float wall = (-b - sqrt( root )) / a, y = oc.y + rd.y * wall;
		if ( wall <= 0f || wall >= reach || y < 0f || y > tall ) return false;
		t = wall; lit = 0.6f;
		return true;
	}
	/// <summary>For pictures: where a ray first meets a plain ball, and how brightly it is lit there.</summary>
	static bool Globe( Vector3 eye, Vector3 rd, Vector3 centre, float r, float reach, out float t, out float lit )
	{
		t = 0f; lit = 1f;
		var oc = eye - centre;
		float b = dot( oc, rd ), root = b * b - dot( oc, oc ) + r * r;
		if ( root < 0f ) return false;
		float hit = -b - sqrt( root );
		if ( hit <= 0f || hit >= reach ) return false;
		t = hit; lit = 0.5f + 0.5f * clamp( (oc.y + rd.y * hit) / r * 0.7f + 0.3f, 0f, 1f );
		return true;
	}

	/// <summary>For pictures: the balls as plain white balls and whoever stands in the made-up round as a peg in its seat's colour; the colour, and how far along the ray it lies.</summary>
	Vector4 Staging( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		float t, lit;
		for ( int i = 0; i < Loop.Rolled( Balls ); i++ )
		{
			if ( Whole( Orb[i].w ) == Soccer.Away ) continue;
			if ( Globe( eye, rd, new Vector3( Orb[i].x, Ground + Orb[i].z, Orb[i].y ), Radius, depth, out t, out lit ) ) { depth = t; col = Cream * lit; }
		}
		if ( !Pegged ) return new Vector4( col, depth );
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( Gate[k].x < 0.5f ) continue;
			if ( Peg( eye, rd, new Vector3( Body[k].x, Ground, Body[k].y ), 0.4f, 1.7f, depth, out t, out lit ) ) { depth = t; col = Seat( party, k ) * lit; }
		}
		return new Vector4( col, depth );
	}

	/// <summary>A goal's marks on the turf: its mouth's line and the box before it in its seat's colour, the red a ball in reach of it lights, and for whoever plays the chevrons of their own box and the rings that run out from it.</summary>
	Vector3 Goaled( Vector3 col, Vector2 xz, int k, Vector3 tint )
	{
		var o = Soccer.Out( k );
		float gap = Soccer.Apothem - dot( xz, o ), side = abs( xz.x * o.y - xz.y * o.x );
		bool own = k == ViewSeat;
		float danger = Gate[k].y, hails = own ? 6f * danger : 0f;
		if ( gap < -Soccer.Deep - 0.3f || gap > BoxDeep + 0.5f + hails || side > BoxHalf + 0.5f + hails ) return col;
		float since = Now - Gate[k].z, beat = 0.5f + 0.5f * sin( Now * (7f + 12f * danger) );
		float inside = min( min( gap, BoxDeep - gap ), BoxHalf - side ), within = smoothstep( 0f, 0.06f, inside );
		col = mix( col, tint, (own ? 0.26f : 0.15f) * within );
		if ( own ) col = mix( col, Cream, 0.4f * within * step( 0.55f, fract( (gap + side) * 0.8f - Now * 0.35f ) ) );
		col = mix( col, Warn, (own ? 0.75f : 0.5f) * min( danger * 1.4f, 1f ) * (0.45f + 0.55f * beat) * within * (1f - 0.5f * gap / BoxDeep) );
		var paint = tint * (own ? 1.35f : 1.1f);
		col = Stroke( col, inside, own ? 0.09f : 0.055f, paint, 1f );
		if ( gap < 0f && side < Soccer.Mouth ) col = mix( col, tint, 0.22f );
		float line = length( new Vector2( max( side - Soccer.Mouth, 0f ), gap ) );
		if ( danger > 0.02f ) paint = mix( paint, mix( Warn, White, beat ), min( danger * 1.3f, 1f ) );
		if ( since >= 0f && since < 0.8f ) paint = mix( White, Gate[k].w > 0.5f ? tint * 0.35f : Warn, step( 0.5f, fract( since * 11f ) ) );
		col = Stroke( col, line, (own ? 0.19f : 0.13f) + 0.14f * danger, paint, 1f );
		if ( own ) col = mix( col, Cream, 0.9f * (1f - smoothstep( 0.035f, 0.065f, line )) );
		if ( !own || danger < 0.03f || gap < 0f ) return col;
		float far = length( new Vector2( max( side - BoxHalf, 0f ), max( gap - BoxDeep, 0f ) ) );
		float wave = abs( fract( far / 1.2f - Now * 1.5f ) - 0.5f ), shown = min( danger * 1.5f, 1f ) * smoothstep( 0.1f, 0.4f, far ) * (1f - smoothstep( hails - 1.5f, hails, far ));
		col = mix( col, Ink, 0.5f * shown * (1f - smoothstep( 0.13f, 0.2f, wave )) );
		return mix( col, Warn, 0.9f * shown * (1f - smoothstep( 0.08f, 0.13f, wave )) );
	}

	/// <summary>A ball's marks on the turf: falling, its shadow, the outline of where it will lie and the ring that closes on it; live, its ring in its last seat's colour, the dashes round it, the chevrons ahead of it and the streak a hard kick leaves behind it.</summary>
	Vector3 Balled( Vector3 col, Vector2 xz, int i, Vector3 tone, Vector3 kicker )
	{
		int state = Whole( Orb[i].w );
		if ( state != Soccer.Falling && state != Soccer.Live ) return col;
		var d = xz - new Vector2( Orb[i].x, Orb[i].y );
		float far = length( d ), lift = max( Orb[i].z - Radius, 0f );
		if ( state == Soccer.Falling )
		{
			if ( far > Radius * 6.5f ) return col;
			float high = clamp( lift / Soccer.FallFrom, 0f, 1f );
			bool hot = OrbIs[i].x - Now < 0.3f;
			col = mix( col, Ink, (0.4f + 0.5f * (1f - high)) * (1f - smoothstep( Radius * (0.6f + 0.6f * (1f - high)), Radius * 1.3f, far )) );
			col = Stroke( col, far - Radius * 1.5f, 0.05f, Cream, step( 0.4f, fract( atan( d.x, d.y ) / Tau * 12f + Now * 0.5f ) ) );
			return Stroke( col, far - Radius * (1.5f + 4.5f * high), hot ? 0.15f : 0.1f, hot ? White : Pale, 1f );
		}
		float fast = OrbGo[i].z, span = min( Ahead * fast, 7f );
		if ( far > max( HaloAt + 0.8f, span + 1.6f ) ) return col;
		var way = new Vector2( OrbGo[i].x, OrbGo[i].y );
		float on = dot( d, way ), off = abs( d.x * way.y - d.y * way.x ), swap = Now - OrbIs[i].y;
		float jump = swap >= 0f && swap < 0.5f ? 0.55f * exp( -swap * 9f ) : 0f;
		col = mix( col, Ink, 0.5f * (1f - smoothstep( Radius * (0.5f - 0.2f * clamp( lift, 0f, 1f )), Radius * 0.95f, far )) );
		col = mix( col, tone, 0.28f * (1f - smoothstep( RingAt - 0.2f, RingAt, far )) );
		col = Stroke( col, far - RingAt - jump, 0.125f, swap >= 0f && swap < 0.25f ? mix( White, tone, swap / 0.25f ) : tone, 1f );
		col = Stroke( col, far - HaloAt - jump, 0.05f, mix( tone, Cream, 0.35f ), step( 0.5f, fract( atan( d.x, d.y ) / Tau * 8f + Now * 0.3f ) ) );
		if ( fast > 2.5f && on > HaloAt + 0.15f && on < HaloAt + 0.15f + span && off < 0.6f )
		{
			float taper = 1f - (on - HaloAt - 0.15f) / span, broad = 0.16f + 0.36f * taper;
			float chevron = step( fract( (on + off * 1.1f) / 0.95f - Now * 3f ), 0.5f ) * (1f - smoothstep( broad * 0.75f, broad, off )) * step( 0f, Soccer.Inside( xz ) );
			col = mix( col, Ink, 0.45f * (1f - smoothstep( broad, broad * 1.35f, off )) * (0.3f + 0.7f * taper) * step( 0f, Soccer.Inside( xz ) ) );
			col = mix( col, mix( tone, Cream, 0.25f ), 0.96f * chevron * (0.5f + 0.5f * taper) );
		}
		float kicked = Now - OrbIs[i].z;
		if ( !Sparkle || kicked < 0f || kicked > 0.9f || fast < 6f || on > -Radius ) return col;
		float back = -on, reach = Radius + 0.3f * min( fast, 18f );
		float fade = (1f - smoothstep( Radius, reach, back )) * (1f - smoothstep( Radius * 0.6f, Radius * 1.1f, off )) * (1f - kicked / 0.9f);
		return mix( col, mix( kicker * 1.3f, White, 0.3f ), 0.8f * fade * (0.35f + 0.65f * Band( fract( off * 4f ) - 0.5f, 0.2f )) );
	}

	/// <summary>Everything the turf wears where a ray meets it.</summary>
	Vector3 Floored( Vector3 col, Vector2 xz )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( Gate[k].x < 0.5f ) continue;
			col = Goaled( col, xz, k, Seat( party, k ) );
		}
		for ( int i = 0; i < Loop.Rolled( Balls ); i++ ) col = Balled( col, xz, i, Owned( party, OrbGo[i].w ), Seat( party, OrbIs[i].w ) );
		if ( ViewSeat >= 0 && Body[ViewSeat].w > 0.5f )
		{
			int near = clamp( Whole( Body[ViewSeat].w ) - 1, 0, Balls - 1 );
			var lies = new Vector2( Orb[near].x, Orb[near].y );
			var from = lies - new Vector2( Body[ViewSeat].x, Body[ViewSeat].y );
			var aim = length( from ) > 0.05f ? normalize( from ) : new Vector2( sin( Body[ViewSeat].z ), cos( Body[ViewSeat].z ) );
			var d = xz - lies;
			float on = dot( d, aim ), off = abs( d.x * aim.y - d.y * aim.x );
			float head = min( (HaloAt + 1.25f - on) * 0.62f - off, on - HaloAt - 0.3f );
			col = mix( col, Ink, 0.9f * smoothstep( -0.1f, -0.04f, head ) );
			col = mix( col, mix( Cream, White, 0.5f + 0.5f * sin( Now * 12f ) ), smoothstep( 0f, 0.03f, head ) );
		}
		if ( !Sparkle || Now - EvAt > 1.7f ) return col;
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			int what = Whole( Ev[e].w );
			float age = Now - Ev[e].z, far = length( xz - new Vector2( Ev[e].x, Ev[e].y ) );
			if ( what == 0 || what == Soccer.Touched || age < 0f || age > 1.6f ) continue;
			var tint = Owned( party, EvIs[e].x );
			if ( what == Soccer.Goal )
			{
				for ( int n = 0; n < 3; n++ ) col = mix( col, n == 1 ? White : tint, 0.85f * Band( far - 15f * Ease( (age - 0.18f * n) / 1.1f ), 0.28f ) * step( 0.18f * n, age ) * (1f - age / 1.6f) );
				int scorer = Whole( EvIs[e].x ), loser = clamp( Whole( EvIs[e].z ), 0, Party.Max - 1 );
				if ( scorer >= 0 && scorer < Party.Max && age < 0.8f ) col = mix( col, tint, 0.9f * Band( length( xz - new Vector2( Body[scorer].x, Body[scorer].y ) ) - 0.8f - 2.2f * Ease( age / 0.6f ), 0.1f ) * (1f - age / 0.8f) );
				col = mix( col, Ink, 0.6f * (1f - smoothstep( 0.7f, 1.25f, length( xz - new Vector2( Body[loser].x, Body[loser].y ) ) )) * smoothstep( 0f, 0.3f, age ) * (1f - smoothstep( 1.1f, 1.6f, age )) );
				continue;
			}
			if ( what == Soccer.OwnGoal )
			{
				var owner = Seat( party, EvIs[e].z );
				for ( int n = 0; n < 3; n++ ) col = mix( col, n == 1 ? Ink : owner * 1.15f, 0.85f * Band( far - 7f * (1f - Ease( (age - 0.2f * n) / 0.8f )), 0.2f ) * step( 0.2f * n, age ) * step( age, 0.75f + 0.2f * n ) );
				continue;
			}
			float life = what == Soccer.Landed ? 0.5f : what == Soccer.Bounced ? 0.4f : 0.3f;
			if ( age > life ) continue;
			float u = Ease( age / life ), r = what == Soccer.Kicked ? 0.7f + 1.6f * u : what == Soccer.Post ? 0.3f + 2f * u : what == Soccer.Bounced ? 0.4f + 1.3f * u : Radius + 2.2f * u;
			col = mix( col, what == Soccer.Kicked ? tint : what == Soccer.Post ? White : what == Soccer.Bounced ? Dusty : Cream, 0.85f * Band( far - r, 0.09f ) * (1f - age / life) );
		}
		return col;
	}

	/// <summary>What stands in the air: the line a falling ball hangs on, the pennant over a live one, the streak behind one kicked hard, and the arrow over the goal of whoever plays.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth, float pixel )
	{
		var party = Scene.First<Party>();
		for ( int i = 0; i < Loop.Rolled( Balls ); i++ )
		{
			int state = Whole( Orb[i].w );
			var at = new Vector3( Orb[i].x, Ground + Orb[i].z, Orb[i].y );
			if ( state == Soccer.Falling )
			{
				var cord = Near( eye, rd, new Vector3( at.x, Ground, at.z ), at );
				float thin = 0.035f + 1.2f * pixel * cord.y;
				if ( cord.y < depth && cord.x < thin ) col = mix( col, Pale, 0.85f * (1f - smoothstep( thin * 0.5f, thin, cord.x )) * step( 0.5f, fract( cord.z * Orb[i].z * 1.2f - Now * 2f ) ) );
			}
			if ( state != Soccer.Live || !Passes( eye, rd, at + Up * 0.8f, 3.6f ) ) continue;
			float kicked = Now - OrbIs[i].z, fast = OrbGo[i].z;
			if ( Sparkle && kicked >= 0f && kicked < 0.9f && fast > 6f )
			{
				var trail = Near( eye, rd, at, at - new Vector3( OrbGo[i].x, 0f, OrbGo[i].y ) * min( 0.15f * fast, 2.8f ) );
				float thick = 0.44f * (1f - 0.75f * trail.z);
				if ( trail.y < depth + 0.3f && trail.x < thick ) col = mix( col, mix( Seat( party, OrbIs[i].w ) * 1.4f, White, 0.45f * (1f - trail.z) ), 0.85f * (1f - kicked / 0.9f) * (1f - trail.z) * (1f - smoothstep( thick * 0.4f, thick, trail.x )) );
			}
			var over = at + Up * (1.6f + 0.12f * sin( Now * 5f + i * 2f ));
			if ( dot( over - eye, rd ) > depth + 1.5f ) continue;
			float e = Pennant( Facing( eye, rd, over ) / 0.6f );
			col = mix( col, Ink, 0.9f * smoothstep( -0.16f, -0.08f, e ) );
			col = mix( col, Owned( party, OrbGo[i].w ), smoothstep( 0f, 0.05f, e ) );
		}
		if ( ViewSeat < 0 || Gate[ViewSeat].x < 0.5f ) return col;
		var goal = Soccer.GoalAt( ViewSeat ) + Soccer.Out( ViewSeat ) * 0.6f;
		float danger = Gate[ViewSeat].y;
		var mine = new Vector3( goal.x, Ground + Soccer.High + 2.2f + 0.22f * sin( Now * (4f + 8f * danger) ), goal.y );
		if ( !Passes( eye, rd, mine, 1.8f ) || dot( mine - eye, rd ) > depth + 1f ) return col;
		float arrow = Arrow( Facing( eye, rd, mine ) / 1.15f );
		col = mix( col, Ink, 0.9f * smoothstep( -0.1f, -0.05f, arrow ) );
		col = mix( col, Cream, smoothstep( 0f, 0.03f, arrow ) );
		return mix( col, danger > 0.08f && fract( Now * 5f ) < 0.5f ? Warn : Seat( party, ViewSeat ) * 1.3f, smoothstep( 0.07f, 0.1f, arrow ) );
	}

	/// <summary>A goal: the flash, the star and the confetti in the scorer's colour at the mouth, the scorer's column and star, and the arrow that sinks over the seat that let it in.</summary>
	Vector3 Scored( Vector3 col, Vector3 eye, Vector3 rd, float depth, int e, Vector3 from, Vector3 tint, uint id )
	{
		float age = Now - Ev[e].z;
		int scorer = Whole( EvIs[e].x ), loser = clamp( Whole( EvIs[e].z ), 0, Party.Max - 1 );
		var o = Soccer.Out( loser );
		var into = new Vector3( -o.x, 0f, -o.y ); var across = new Vector3( o.y, 0f, -o.x );
		if ( Passes( eye, rd, from + into * 4f + Up * 2f, 13f ) )
		{
			if ( Glowing )
			{
				float wide = 1f + 5f * Ease( age / 0.15f );
				var flash = Soft( eye, rd, from, wide );
				if ( flash.y - wide < depth ) col = mix( col, mix( tint, White, 0.4f ), clamp( 1.3f * flash.x * flash.x * exp( -age * 4f ), 0f, 0.9f ) );
			}
			if ( Sparkle && age < 0.6f && dot( from - eye, rd ) < depth + 2f )
				col = mix( col, mix( tint, White, 0.5f ), clamp( 1.4f * Spiked( Facing( eye, rd, from + Up * 0.6f ) / (5f * (0.3f + 0.7f * Ease( age / 0.15f ))) ), 0f, 1f ) * (1f - age / 0.6f) );
			for ( int j = 0; j < Loop.Rolled( 60 ); j++ )
			{
				float a = age - 0.3f * max( j % 4 - 1, 0 ), luck = Random.Float( Random.Hash( id + (uint)j, 5u ) ), spread = Random.Float( Random.Hash( id + (uint)j, 9u ) ) - 0.5f;
				if ( !Sparkle || a < 0f ) continue;
				var at = Flung( from, (into * (0.35f + 0.6f * luck) + across * (1.5f * spread) + Up * (0.7f + 0.6f * Random.Float( Random.Hash( id + (uint)j, 11u ) ))).Normal, 9f + 6f * Random.Float( Random.Hash( id + (uint)j, 13u ) ), 1.6f, 9f, a );
				if ( at.y < Ground ) continue;
				col = mix( col, j % 5 == 3 ? White : j % 5 == 1 ? Gold : tint, Speck( eye, rd, at, 0.34f * (0.55f + 0.45f * abs( sin( a * 13f + j ) )), depth ) );
			}
		}
		if ( scorer >= 0 && scorer < Party.Max )
		{
			var feet = new Vector3( Body[scorer].x, Ground, Body[scorer].y );
			if ( Glowing && age < 1.7f )
			{
				var beam = Near( eye, rd, feet, feet + Up * 12f );
				if ( beam.x < 1.1f && beam.y < depth ) col = mix( col, tint * 1.1f, 0.75f * (1f - beam.x * beam.x / 1.21f) * (1f - 0.7f * beam.z) * exp( -age * 2.2f ) );
			}
			var crown = feet + Up * 2.7f;
			if ( Sparkle && age < 0.5f && Passes( eye, rd, crown, 2f ) && dot( crown - eye, rd ) < depth + 1.5f )
				col = mix( col, mix( Gold * 1.3f, White, 0.4f ), clamp( 1.3f * Spiked( Facing( eye, rd, crown ) / (1.7f * (0.3f + 0.7f * Ease( age / 0.12f ))) ), 0f, 1f ) * (1f - age / 0.5f) );
		}
		var over = new Vector3( Body[loser].x, Ground + 3.5f - 1f * Ease( age / 0.5f ), Body[loser].y );
		if ( !Sparkle || age > 1.5f || !Passes( eye, rd, over, 1.4f ) || dot( over - eye, rd ) > depth + 1f ) return col;
		float arrow = Arrow( Facing( eye, rd, over ) / 0.8f ), shown = 1f - smoothstep( 1.1f, 1.5f, age );
		col = mix( col, Cream, 0.9f * shown * smoothstep( -0.1f, -0.05f, arrow ) );
		return mix( col, mix( Ink, Warn, 0.35f ), shown * smoothstep( 0f, 0.03f, arrow ) );
	}

	/// <summary>An own goal: dust that sags out of the mouth, scraps that drop from the bar, a stutter of the owner's colour, and stars that circle the owner's head.</summary>
	Vector3 Fumbled( Vector3 col, Vector3 eye, Vector3 rd, float depth, int e, Vector3 from, Vector3 tint, uint id )
	{
		float age = Now - Ev[e].z;
		int owner = clamp( Whole( EvIs[e].z ), 0, Party.Max - 1 );
		var o = Soccer.Out( owner );
		var across = new Vector3( o.y, 0f, -o.x );
		if ( Passes( eye, rd, from + Up, 6f ) )
		{
			if ( Glowing && age < 0.6f )
			{
				var flash = Soft( eye, rd, from, 3.2f );
				if ( flash.y - 3.2f < depth ) col = mix( col, tint, 0.4f * flash.x * step( 0.5f, fract( age * 7f ) ) );
			}
			for ( int j = 0; j < 3; j++ )
			{
				var puff = Soft( eye, rd, from + across * ((j - 1) * 1.2f) - new Vector3( o.x, 0f, o.y ) * (0.8f * age) + Up * (0.5f * age - 0.5f), 0.8f + 0.5f * age );
				if ( Sparkle && age < 1.6f && puff.y < depth + 0.3f ) col = mix( col, Dusty, clamp( 0.6f * puff.x * (1f - age / 1.6f), 0f, 0.6f ) );
			}
			for ( int j = 0; j < Loop.Rolled( 12 ); j++ )
			{
				float luck = Random.Float( Random.Hash( id + (uint)j, 3u ) ), a = age - 0.5f * luck;
				var at = from + across * (((j + luck) / 12f - 0.5f) * 2f * Soccer.Mouth + 0.3f * sin( a * 6f + j )) + Up * (Soccer.High - 1.2f - 2.4f * a);
				if ( !Sparkle || a < 0f || at.y < Ground ) continue;
				col = mix( col, j % 3 == 0 ? Dusty : tint, Speck( eye, rd, at, 0.22f * (0.6f + 0.4f * abs( sin( a * 9f + j ) )), depth ) );
			}
		}
		var head = new Vector3( Body[owner].x, Ground + 2.5f, Body[owner].y );
		if ( !Sparkle || age > 2.2f || !Passes( eye, rd, head, 2f ) || dot( head - eye, rd ) > depth + 1.5f ) return col;
		for ( int j = 0; j < 5; j++ )
		{
			float turn = Tau * j / 5f + Now * 5f;
			var q = Facing( eye, rd, head + new Vector3( cos( turn ) * 1f, 0.12f * sin( turn * 2f ), sin( turn ) * 1f ) ) / (0.58f + 0.12f * sin( turn ));
			col = mix( col, j % 2 == 0 ? Gold * 1.25f : White, clamp( 2f * Star( q ), 0f, 1f ) * (1f - smoothstep( 1.7f, 2.2f, age )) );
		}
		return col;
	}

	/// <summary>What bursts where something has just happened: a kick's star and clods, the boards' dust, a post's flash, star and sparks, a landing's dust and clods, a goal and an own goal.</summary>
	Vector3 Bursts( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = Whole( ev.w );
			float age = Now - ev.z;
			bool goal = what == Soccer.Goal, own = what == Soccer.OwnGoal;
			if ( what == 0 || what == Soccer.Touched || age < 0f || age > (goal || own ? 2.4f : 0.7f) ) continue;
			var from = new Vector3( ev.x, Ground + (goal || own ? 1.2f : what == Soccer.Post ? 1.3f : Radius), ev.y );
			uint id = ((uint)e + (uint)(ev.z * 31f)) * 64u;
			if ( goal ) { col = Scored( col, eye, rd, depth, e, from, Owned( party, EvIs[e].x ), id ); continue; }
			if ( own ) { col = Fumbled( col, eye, rd, depth, e, from, Seat( party, EvIs[e].z ), id ); continue; }
			if ( !Passes( eye, rd, from, 4.5f ) ) continue;
			var way = new Vector3( EvWay[e].x, 0f, EvWay[e].y ); var beside = new Vector3( way.z, 0f, -way.x );
			var tint = Owned( party, EvIs[e].x );
			float much = clamp( EvIs[e].w / Soccer.KickSpeed, 0.45f, 1f );
			if ( what == Soccer.Post && Glowing )
			{
				float wide = 0.5f + 2.2f * Ease( age / 0.1f );
				var flash = Soft( eye, rd, from, wide );
				if ( flash.y - wide < depth ) col = mix( col, White, clamp( flash.x * flash.x * exp( -age * 8f ), 0f, 0.85f ) );
			}
			if ( !Sparkle ) continue;
			if ( (what == Soccer.Kicked || what == Soccer.Post) && age < 0.32f && dot( from - eye, rd ) < depth + 1.5f )
			{
				var q = Facing( eye, rd, from ) / ((what == Soccer.Post ? 2.6f : 1.6f * much) * (0.3f + 0.7f * Ease( age / 0.1f )));
				col = mix( col, what == Soccer.Post ? mix( Gold * 1.3f, White, 0.6f ) : mix( tint, White, 0.5f ), clamp( 1.3f * (what == Soccer.Post ? Spiked( q ) : Star( q )), 0f, 1f ) * (1f - age / 0.32f) );
			}
			if ( what == Soccer.Bounced || what == Soccer.Landed )
				for ( int j = 0; j < 4; j++ )
				{
					float turn = Tau * j / 4f + ev.z;
					var drift = what == Soccer.Landed ? new Vector3( sin( turn ), 0f, cos( turn ) ) * (Radius + 1.2f * age) : way * (0.3f + 1.2f * age) + beside * ((j - 1.5f) * 0.45f);
					var puff = Soft( eye, rd, from + drift + Up * (0.5f * age - 0.2f), 0.45f + 0.9f * age );
					if ( age < 0.6f && puff.y < depth + 0.3f ) col = mix( col, Dusty, clamp( 0.5f * puff.x * (1f - age / 0.6f), 0f, 0.5f ) );
				}
			if ( what == Soccer.Bounced ) continue;
			for ( int j = 0; j < Loop.Rolled( 10 ); j++ )
			{
				float luck = Random.Float( Random.Hash( id + (uint)j, 3u ) ), turn = Tau * (j + luck) / 10f;
				var ring = new Vector3( sin( turn ), 0f, cos( turn ) );
				var dir = what == Soccer.Kicked ? way * 0.9f + beside * (luck - 0.5f) + Up * (0.3f + 0.5f * luck) : ring * 0.8f + Up * (0.5f + 0.8f * luck);
				var at = Flung( from, dir.Normal, (what == Soccer.Kicked ? 7f * much : 4f) + 3f * Random.Float( Random.Hash( id + (uint)j, 7u ) ), 1.3f, 14f, age );
				if ( at.y < Ground ) continue;
				col = mix( col, what == Soccer.Post ? Gold * 1.3f : j % 3 == 0 ? tint : Clod, Speck( eye, rd, at, 0.17f * (1f - 0.5f * age / 0.7f), depth ) );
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
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		float pixel = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y;
		var col = px.Color.Rgb;
		var inv = new Vector3( 1f / (abs( rd.x ) < 1e-5f ? 1e-5f : rd.x), 1f / (abs( rd.y ) < 1e-5f ? 1e-5f : rd.y), 1f / (abs( rd.z ) < 1e-5f ? 1e-5f : rd.z) );
		var a = (new Vector3( -Edge, Ground - 0.5f, -Edge ) - eye) * inv; var b = (new Vector3( Edge, Ground + Room, Edge ) - eye) * inv;
		var lo = min( a, b ); var hi = max( a, b );
		float enter = max( max( lo.x, lo.y ), lo.z ), leave = min( min( hi.x, hi.y ), hi.z );
		if ( leave <= max( enter, 0f ) || enter >= depth ) return px.Color;
		if ( Plain )
		{
			var staged = Staging( col, eye, rd, depth );
			col = new Vector3( staged.x, staged.y, staged.z ); depth = staged.w;
		}
		float t = rd.y < -1e-3f ? (Ground - eye.y) / rd.y : -1f;
		var on = new Vector2( eye.x + rd.x * t, eye.z + rd.z * t );
		if ( Intact && t > 0f && depth > t - 0.2f && depth < t + 0.3f && abs( on.x ) < Edge && abs( on.y ) < Edge ) col = Floored( col, on );
		if ( Intact ) col = Aloft( col, eye, rd, depth, pixel );
		if ( Now - EvAt < 2.5f ) col = Bursts( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
