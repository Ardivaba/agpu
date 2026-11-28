using static Sandbox.Gpu.Glsl;

/// <summary>
/// For pictures: a race nobody rides, the same for the effects and the HUD. The course scrolls by at a steady pace and
/// every seat does its own nine seconds over and over. Seat 0 jumps and lands it cleanly, takes a booster, rides
/// through mud, takes the lead from seat 7 and loses it again; seat 1 rides wide open until its engine stalls and is
/// cooled; seat 3 kicks seat 4 into the next lane and flies a big ramp; seat 5 kicks seat 2 into the far wall, then
/// lands a jump on its nose and crashes; seat 6 ploughs through mud and slides on oil; seat 7 leads through a cooler
/// and a booster. Whoever is thrown off tumbles, runs back and mounts at the picture's left edge.
/// </summary>
public static class MotoFxDrill
{
	public const float Lap = 9f, Fast = 11f, From = 30f, Round = 63f, Edge = -10.3f, Lies = 1f, Runs = 0.9f, Mounts = 0.4f, Never = 100f;
	static readonly int[] LaneIs = { 2, 1, 0, 3, 2, 1, 0, 3 };
	static readonly float[] Off = { 2.5f, -1.5f, 5.5f, -5f, -5.3f, 5.2f, -8f, 9f };
	static readonly float[] Late = { 0f, 1.5f, 3f, 4.5f, 4.5f, 3f, 6f, 0f };
	public static float Scroll( float now ) => From + Fast * (now - Round * floor( now / Round ));
	public static float Into( int k, float now ) { float t = now + Late[k]; return t - Lap * floor( t / Lap ); }
	static bool Met( float was, float now, float at ) => was < at && now >= at;
	/// <summary>Seconds into its nine at which seat k leaves the ground and comes down.</summary>
	static Vector2 Flight( int k ) => k == 0 ? new Vector2( 1f, 2.3f ) : k == 3 ? new Vector2( 5f, 6.6f ) : k == 5 ? new Vector2( 4.2f, 5.3f ) : new Vector2( Never, Never );
	static float Peak( int k ) => k == 0 ? 2.2f : k == 3 ? 3f : 1.8f;
	/// <summary>Seconds into its nine at which seat k is thrown off.</summary>
	static float Thrown( int k ) => k == 2 ? 3.15f : k == 5 ? 5.3f : Never;
	static float Kicks( int k ) => k == 3 ? 2f : k == 5 ? 3f : Never;
	static float Kicked( int k ) => k == 4 ? 2f : k == 2 ? 3f : Never;
	/// <summary>Where on the picture seat k rides, u seconds into its nine.</summary>
	static float Along( int k, float u )
	{
		float x = Off[k], most = Off[k] - Edge, down = u - Thrown( k ), whole = Lies + Runs + Mounts;
		if ( down >= 0f ) x -= min( Fast * down - 4f * (1f - exp( -2f * down )), most ) * (1f - smoothstep( whole, Lap - Thrown( k ), down ));
		if ( k == 1 && u >= 5f ) x -= min( Fast * (u - 5f) - 7f * (1f - exp( -1.5f * (u - 5f) )), most ) * (1f - smoothstep( 7.2f, Lap, u ));
		if ( k == 0 ) x += 7.2f * (smoothstep( 5.5f, 6.5f, u ) - smoothstep( 8f, 9f, u ));
		return x;
	}
	/// <summary>The lane seat k is making for, and how far across the track it is.</summary>
	static Vector2 Across( int k, float u )
	{
		float lane = LaneIs[k], z = Moto.LaneAt( lane ), next = Moto.LaneAt( lane - 1 + (k == 6 ? 2 : 0) );
		if ( k == 4 ) return new Vector2( u >= 2f && u < 6f ? lane - 1f : lane, mix( z, next, smoothstep( 2f, 2.3f, u ) - smoothstep( 6f, 6.5f, u ) ) );
		if ( k == 6 ) return new Vector2( u >= 5f && u < 7.5f ? lane + 1f : lane, mix( z, next, smoothstep( 5f, 5.4f, u ) - smoothstep( 7.5f, 8f, u ) ) );
		if ( k == 2 ) return new Vector2( lane, z - (MotoTable.Wall - 0.5f + z) * (smoothstep( 3f, 3.15f, u ) - smoothstep( 3.2f, 4f, u )) );
		return new Vector2( lane, z );
	}
	/// <summary>What seat k rides over: MotoTable.Mud, or nothing.</summary>
	public static int Soil( int k, float now )
	{
		float u = Into( k, now );
		return (k == 0 && u >= 4.4f && u < 5.4f) || (k == 6 && u < 3f) ? MotoTable.Mud : 0;
	}

	/// <summary>Seat k at a moment: as Moto.Bike, BikeGo, Ride, Rider, Lean and Kick. head: the first piece still in the picture.</summary>
	public static void Pose( int k, float now, int head, out Vector4 bike, out Vector4 go, out Vector4 ride, out Vector4 rider, out Vector4 lean, out Vector4 kick )
	{
		float u = Into( k, now ), began = now - u, thrown = Thrown( k ), down = u - thrown;
		var air = Flight( k );
		bool flying = u >= air.x && u < air.y, tumbling = down >= 0f && down < Lies, running = down >= Lies && down < Lies + Runs, mounting = down >= Lies + Runs && down < Lies + Runs + Mounts;
		bool stalled = k == 1 && u >= 5f && u < 7.2f;
		int state = flying ? Moto.Flying : tumbling ? Moto.Tumbling : running ? Moto.Running : mounting ? Moto.Mounting : stalled ? Moto.Stalled : Moto.Riding;
		float since = flying ? air.x : tumbling ? thrown : running ? thrown + Lies : mounting ? thrown + Lies + Runs : stalled ? 5f : down >= 0f ? thrown + Lies + Runs + Mounts : u >= air.y ? air.y : 0f;
		float x = Along( k, u ), s = Scroll( now ) + x, fast = Fast + (x - Along( k, u - 0.05f )) / 0.05f;
		var over = Across( k, u );
		int lane = Moto.LaneOf( over.y );
		float ground = Moto.Ground( s, lane, head ), y = ground, pitch = atan( (Moto.Ground( s + 0.6f, lane, head ) - Moto.Ground( s - 0.6f, lane, head )) / 1.2f ), climb = 0f, tips = 0f;
		if ( flying )
		{
			float e = (u - air.x) / (air.y - air.x), peak = Peak( k );
			y = ground + 4f * peak * e * (1f - e); climb = 4f * peak * (1f - 2f * e) / (air.y - air.x);
			pitch = k == 5 ? 0.5f - 2.1f * e : 0.5f * (1f - 2f * e); tips = (k == 5 ? -2.1f : -1f) / (air.y - air.x);
		}
		if ( tumbling ) { y = ground + 0.35f * abs( sin( 6f * down ) ) * exp( -2f * down ); pitch = -1.2f - 5f * down * exp( -down ); }
		if ( running || mounting ) pitch = running ? -1.45f : -1.45f * (1f - (down - Lies - Runs) / Mounts);
		float heat = k == 0 ? 0.2f + 0.07f * u : k == 1 ? (u < 5f ? 0.3f + 0.14f * u : u < 7.2f ? 1f : 0.05f) : k == 7 ? (u < 2f ? 0.55f + 0.15f * u : 0.1f + 0.08f * (u - 2f)) : 0.34f + 0.12f * sin( u * 0.7f + k );
		bool open = k == 0 ? (u >= 3.2f && u < 4.4f) || (u >= 5.5f && u < 6.6f) : k == 1 ? u < 5f : k == 7 ? u < 2f || u >= 2.6f : fract( u / 3f + 0.13f * k ) < 0.55f;
		float shaken = Kicked( k ) < Never ? u - Kicked( k ) - 0.05f : k == 6 ? u - 5f : -1f, wobble = shaken >= 0f && thrown >= Never ? exp( -1.6f * shaken ) : 0f;
		float struck = Kicks( k ), hit = Kicked( k );
		bike = new Vector4( s, y, over.y, pitch );
		go = new Vector4( state == Moto.Riding || flying ? fast : fast * 0.2f, climb, (over.y - Across( k, u - 0.05f ).y) / 0.05f, tips );
		ride = new Vector4( state, began + since, over.x, heat );
		lean = new Vector4( 0.06f * go.z, wobble, open && state == Moto.Riding ? 1f : 0f, struck >= Never ? -10f : began + struck - (u < struck ? Lap : 0f) );
		kick = new Vector4( struck < Never ? -1f : 0f, k == 3 ? 4f : k == 5 ? 2f : -1f, hit >= Never ? -10f : began + hit - (u < hit ? Lap : 0f), k == 4 ? 3f : k == 2 ? 5f : -1f );
		rider = bike;
		if ( tumbling ) rider = new Vector4( s + 1.6f * (1f - exp( -3f * down )), ground + 0.5f * abs( sin( 7f * down ) ) * exp( -2.2f * down ), over.y, 1.5708f + 9f * down );
		if ( running ) rider = new Vector4( s + 1.5f * (1f - (down - Lies) / Runs), ground, over.y, -1.5708f );
	}

	/// <summary>What seat k does between two moments, if anything: as Moto.Event (w 0: nothing) and EventIs.</summary>
	public static void Told( int k, float was, float now, int head, out Vector4 ev, out Vector4 about )
	{
		float u = Into( k, now ), w = u - max( now - was, 0f ), other = -1f, hard = 0.5f, thrown = Thrown( k );
		int what = 0;
		var air = Flight( k );
		if ( Met( w, u, air.x ) ) { what = Moto.Jumped; hard = 0.7f; }
		if ( k != 5 && Met( w, u, air.y ) ) { what = Moto.Landed; hard = k == 0 ? 1f : 0.25f; }
		if ( k == 5 && Met( w, u, thrown ) ) { what = Moto.Crashed; hard = 1f; }
		if ( k == 2 && Met( w, u, thrown ) ) { what = Moto.Walled; other = 5f; hard = 1f; }
		if ( k == 2 && Met( w, u, thrown + 0.05f ) ) { what = Moto.Crashed; other = 5f; hard = 0.8f; }
		if ( Met( w, u, thrown + Lies + Runs + Mounts ) ) what = Moto.Mounted;
		if ( Met( w, u, Kicks( k ) ) ) { what = Moto.Kicked; other = k == 3 ? 4f : 2f; hard = 0.7f; }
		if ( k == 4 && Met( w, u, 2.05f ) ) { what = Moto.Shoved; hard = 1f; }
		if ( (k == 4 && Met( w, u, 2.3f )) || (k == 6 && Met( w, u, 5.1f )) ) what = Moto.Wobbled;
		if ( k == 0 && Met( w, u, 3.2f ) ) what = Moto.Boosted;
		if ( k == 7 && Met( w, u, 4.5f ) ) what = Moto.Boosted;
		if ( (k == 0 && Met( w, u, 4.4f )) || (k == 6 && Met( w, u, 0.05f )) ) what = Moto.Muddied;
		if ( k == 6 && Met( w, u, 5f ) ) what = Moto.Slipped;
		if ( k == 1 && Met( w, u, 5f ) ) { what = Moto.Overheated; hard = 1f; }
		if ( (k == 1 && Met( w, u, 7.2f )) || (k == 7 && Met( w, u, 2f )) ) what = Moto.Cooled;
		if ( k == 0 && Met( w, u, 6.35f ) ) { what = Moto.Passed; other = 7f; }
		if ( k == 7 && Met( w, u, 8.3f ) ) { what = Moto.Passed; other = 0f; }
		Vector4 bike, go, ride, rider, lean, kick;
		Pose( k, now, head, out bike, out go, out ride, out rider, out lean, out kick );
		ev = what == 0 ? Vector4.Zero : new Vector4( bike.x, bike.z, now, what );
		about = new Vector4( k, other, bike.y, hard );
	}
}

/// <summary>
/// Everything that flies, smokes, burns and bursts on the dirt track, drawn from the Moto's ledgers and never changing
/// them. Each frame the bikes and what has happened are copied into this component's own tables (or staged by the Test
/// fields, for pictures), a bike's place as it stands in the picture. The storey is seen from the side, so what
/// matters stands up off the ground. Behind every rear wheel a tail of dirt is thrown up, longer and higher wide open,
/// dark and heavy in mud, with clods flying out of it; dust hangs low over the course where the pack has been and
/// scrolls away with it. Wheels leave ruts for as long as that stretch of course is in the picture, deeper in mud and
/// in a wobble. An engine glows through orange to red as it heats, the air over it shimmers and it smokes before it
/// stalls; a stall bursts in steam and smokes black; a cooler bursts in blue mist; a booster and a clean landing burn
/// a flame at the exhaust, with lines of wind beside the bike. At speed streaks fly past the leader and the backdrop
/// smears. A bike in the air stands on a thin line in its seat's colour with a tick for every metre, over a broad
/// shadow in its lane; take-off kicks dust, a landing bursts as wide as it was hard, with stars when it was clean. A
/// kick that lands is a comic burst between the two and a swoosh toward the lane its victim is sent to; the wall
/// throws sparks and splinters; a crash is an explosion of dirt and sparks, the rider trails dust and wears stars
/// while down, and puffs as they mount. Mud and oil splash, and mud spatters the lens when whoever plays rides
/// through it. Every bike has a ring on the ground in its seat's colour; whoever plays has the brighter one, their
/// lane lit from edge to edge under them, chevrons on it running up to the next piece in it (cream to take, blue and
/// gold to want, red to avoid), and the wall side flashing red when they ride an outer lane with someone alongside.
/// The start's three lamps come on red and go out green, and the gate's drop kicks dust; whoever takes the lead wears
/// a flare. What is in the air this component draws itself, after everything else; what lies on the ground
/// (Grounded) and the scoreboard PisteFx draws, between the storey's lamps and the players' marks. PARTICLES, PARTY
/// LIGHTS, LAMPS and LIGHT SHAFTS in the effects panel (F1) switch the show; every shadow, line, ring, band, chevron,
/// the wall's warning and an engine's glow always draw.
/// </summary>
[Title( "Moto effects" ), Category( "Party" ), Icon( "flare" ), Order( 99 )]
public sealed class MotoFx : GpuComponent
{
	public const int Events = Moto.Events, Glows = 6, Floods = MotoLamps.Floods, Lamps = 3;
	public const int Cols = 1024, Rows = 96, Texels = Cols * Rows, Wrap = Cols * 64;
	public const float Tau = 6.2831853f, Pi = 3.1415927f, Cell = 0.03125f, RowHigh = 2f * MotoTable.Wall / Rows, HazeTop = 1.3f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.035f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Hot = new Vector3( 1f, 0.82f, 0.42f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Yellow = new Vector3( 1f, 0.86f, 0.1f );
	static readonly Vector3 Amber = new Vector3( 1f, 0.42f, 0.04f );
	static readonly Vector3 Warn = new Vector3( 1f, 0.16f, 0.1f );
	static readonly Vector3 Ice = new Vector3( 0.3f, 0.85f, 1f );
	static readonly Vector3 Dusty = new Vector3( 0.6f, 0.5f, 0.38f );
	static readonly Vector3 Soil = new Vector3( 0.1f, 0.058f, 0.028f );
	static readonly Vector3 Mire = new Vector3( 0.022f, 0.014f, 0.009f );
	static readonly Vector3 Slick = new Vector3( 0.012f, 0.012f, 0.018f );
	static readonly Vector3 Fume = new Vector3( 0.7f, 0.7f, 0.74f );
	static readonly Vector3 Soot = new Vector3( 0.04f, 0.038f, 0.036f );
	static readonly Vector3 Wood = new Vector3( 0.72f, 0.52f, 0.28f );
	static readonly Vector3 Stop = new Vector3( 1.3f, 0.05f, 0.03f );
	static readonly Vector3 Go = new Vector3( 0.08f, 1.3f, 0.2f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: the seats ride MotoFxDrill's made-up race without the rules.</summary>
	[Property] public bool TestRound { get; set; }
	/// <summary>For pictures: the seats are where MotoShow has them, as MotoUnit.Test puts their bikes (0: as the Moto says).</summary>
	[Property] public int TestShow { get; set; }
	/// <summary>For pictures: every this many seconds one of the things that happen happens to the next seat, each kind in turn (0: as the Moto says).</summary>
	[Property] public float TestEvents { get; set; }
	/// <summary>For pictures, with TestEvents: only this kind of thing happens (Moto.Jumped ..; 0: each in turn).</summary>
	[Property] public int TestEvent { get; set; }
	/// <summary>For pictures: the start's lamps come on and go out, over and over.</summary>
	[Property] public bool TestLights { get; set; }
	/// <summary>For pictures: every engine is this hot (0: as the Moto says).</summary>
	[Property] public float TestHeat { get; set; }
	/// <summary>For pictures: the picture seems to scroll this fast (0: as the Moto says).</summary>
	[Property] public float TestPace { get; set; }
	/// <summary>For pictures: the wall warns whoever plays, on the far side (-1) or the near (1).</summary>
	[Property] public int TestDanger { get; set; }
	/// <summary>For pictures: mud hits the lens every this many seconds (0: as it happens).</summary>
	[Property] public float TestLens { get; set; }
	[Property, Range( 0f, 4f )] public float BlastLight { get; set; } = 0.35f;
	[Property, Range( 0f, 8f )] public float FloodPower { get; set; } = 0.6f;
	[Property, Range( 0f, 2f )] public float BeamHaze { get; set; } = 0.035f;
	[Property, Range( 0f, 1f )] public float Dust { get; set; } = 0.05f;

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Lamped;
	[Local] public bool Beamy;
	[Local] public bool Clearing;
	[Local] public bool Staged;
	[Local] public float Scroll;          // metres along the course of the picture's middle
	[Local] public float ScrollWas;
	[Local] public float Pace;            // how fast the picture scrolls
	[Local] public float Rush;            // how much of the show of speed there is, 0..1
	[Local] public int Head;              // the first piece of the course that may still be in the picture
	[Local] public int RutCount;
	[Local] public int RutLo;             // the cell of the course the ruts' sheet begins at
	[Local] public int RutWas;
	[Local] public int ViewSeat;
	[Local] public int Leader;            // the seat furthest along (-1: none)
	[Local] public int Cast;              // seats in the round
	[Local] public int EvNext;
	[Local] public float EvAt;
	[Local] public int GlowCount;
	[Local] public int Hots;              // engines hot enough to bend the air
	[Local] public float Count;           // seconds into the start's lamps (below 0: they are not counting)
	[Local] public float GoAt;            // Clock they went out
	[Local] public float LensAt;          // Clock mud last hit the lens
	[Local] public float Danger;          // how strongly the wall warns whoever plays, 0..1
	[Local] public float DangerSide;      // the side it is on: -1 the far wall, 1 the near
	[Local] public Vector4 Next;          // the next piece in the lane of whoever plays: metres along the course, its length, what it is (0: none), the lane
	[Buffer( Party.Max )] public Vector4[] B;            // where it stands in the picture (x), its height above the floor, across the track, its pitch
	[Buffer( Party.Max )] public Vector4[] BIs;          // 1 = in the round, the ground's height under it, metres along the course, what it rides over (MotoTable.Mud ..; 0: dirt)
	[Buffer( Party.Max )] public Vector4[] BWas;         // its rear wheel a frame ago: metres along the course, across, how dark a rut it leaves (0: none), how wide
	[Local, Size( Party.Max )] public Vector4[] BGo;          // its speed along the course, up, across, how fast it pitches
	[Local, Size( Party.Max )] public Vector4[] BRide;        // what it is doing, Clock it began, the lane it makes for, how hot its engine is
	[Local, Size( Party.Max )] public Vector4[] BLean;        // its roll, its wobble, 1 = wide open, Clock of its last kick
	[Local, Size( Party.Max )] public Vector4[] BKick;        // the side its last kick went, the seat it struck, Clock it was last kicked, the seat that did
	[Local, Size( Party.Max )] public Vector4[] BPipe;        // the mouth of its exhaust, in the picture
	[Local, Size( Party.Max )] public Vector4[] BBack;        // the way its exhaust blows
	[Local, Size( Party.Max )] public Vector4[] BMotor;       // its engine, in the picture
	[Local, Size( Party.Max )] public Vector4[] BMan;         // its rider, off the bike: where in the picture (x), height, across, heading
	[Local, Size( Party.Max )] public Vector4[] BFire;        // Clock of its last booster, of its last clean landing, of its taking the lead, 1 = its back wheel spins where it stands
	[Buffer( Events )] public Vector4[] Ev;              // metres along the course, across, Clock, what
	[Buffer( Events )] public Vector4[] EvIs;            // the seat, the other seat or the piece, the height it happened at, how hard
	[Buffer( Floods )] public Vector4[] LampAxis;        // the way a floodlight points, and how bright it is
	[Buffer( Glows )] public Vector4[] Glow;             // a light: x, y, z, reach
	[Buffer( Glows )] public Vector4[] GlowTint;
	[Buffer( Texels )] public float[] Rut;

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
	static float Apart( Vector2 p, Vector2 a, Vector2 b )
	{
		var ab = b - a;
		return length( p - a - ab * clamp( dot( p - a, ab ) / max( dot( ab, ab ), 1e-5f ), 0f, 1f ) );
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
	/// <summary>How far behind a bike's middle its rear wheel meets the ground.</summary>
	static float Rear => (MotoBike.Mid - MotoBike.HubR.z) * MotoBike.Scale;
	static Vector3 FloodFrom( int i, float ground ) => new Vector3( MotoLamps.FloodX[i], ground + MotoLamps.FloodY[i], MotoLamps.FloodZ[i] );
	/// <summary>The colour that says what a piece of the course is to whoever rides at it: cream to take, blue and gold to want, amber and red to avoid.</summary>
	static Vector3 Telling( int kind ) => kind == MotoTable.Cooler ? Ice : kind == MotoTable.Booster ? Gold : kind == MotoTable.Mud || kind == MotoTable.Oil ? Warn : kind == MotoTable.Whoops ? Amber : Cream;
	/// <summary>Whether a landing was clean, both wheels down together: as the Moto's event says.</summary>
	public static bool Perfect( Vector4 about ) => about.w > 0.95f;

	void Emit( int what, float s, float across, float high, float seat, float other, float hard )
	{
		Ev[EvNext] = new Vector4( s, across, Now, what );
		EvIs[EvNext] = new Vector4( seat, other, high, hard );
		EvNext = (EvNext + 1) % Events;
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var moto = Scene.First<Moto>();
		bool coming = party.IsValid() && party.Floor == Party.Moto - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool on = Active && party.IsValid() && party.Started && moto.IsValid() && moto.Set && (party.Floor == Party.Moto || coming);
		if ( !on ) { Live = false; RutCount = 0; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool entered = !Live || moto.Round != Round;
		Staged = TestRound;
		float scroll = Staged ? MotoFxDrill.Scroll( Now ) : MotoBike.Scroll( moto, TestShow );
		if ( entered )
		{
			Live = true; Round = moto.Round; Was = Now - dt; EvNext = 0; EvAt = -100f; GoAt = -100f; LensAt = -100f; Count = -1f; Danger = 0f; Head = 0; ScrollWas = scroll; Leader = -1;
			for ( int e = 0; e < Events; e++ ) { Ev[e] = Vector4.Zero; EvIs[e] = Vector4.Zero; }
			for ( int k = 0; k < Party.Max; k++ ) BFire[k] = new Vector4( -100f, -100f, -100f, 0f );
		}
		bool rewound = scroll < ScrollWas - 1f;
		Clearing = entered || rewound;
		if ( rewound ) Head = 0;
		Scroll = scroll; ScrollWas = scroll;
		Head = Moto.First( Scroll - MotoTable.Half - 6f, Head );
		Pace = TestPace > 0f ? TestPace : Staged ? MotoFxDrill.Fast : TestShow != 0 ? MotoShow.Pace : moto.Pace;
		Rush = smoothstep( 9f, 17f, Pace );
		Ground = Party.Level( Party.Moto );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff); Lamped = !(fx.IsValid() && fx.LampsOff);
		Beamy = Glowing && Lamped && !(fx.IsValid() && fx.VolumetricsOff) && BeamHaze > 0f;

		bool marking = false;
		int leader = -1, cast = 0, hots = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var bike = MotoBike.Bike( moto, TestShow, k, Now ); var go = MotoBike.BikeGo( moto, TestShow, k, Now ); var ride = MotoBike.Ride( moto, TestShow, k, Now ); var rider = MotoBike.Rider( moto, TestShow, k, Now ); var lean = MotoBike.Lean( moto, TestShow, k, Now ); var kick = MotoBike.Kick( moto, TestShow, k, Now );
			if ( Staged ) MotoFxDrill.Pose( k, Now, Head, out bike, out go, out ride, out rider, out lean, out kick );
			bool there = k < party.Players && party.State[k] != Party.Absent;
			int state = (int)floor( ride.x + 0.5f ), lane = Moto.LaneOf( bike.z );
			float ground = Moto.Ground( bike.x, lane, Head );
			int soil = Staged ? MotoFxDrill.Soil( k, Now ) : TestShow == 0 && moto.Mark[k].y > 0.5f ? MotoTable.Mud : 0;
			bool spins = !Staged && TestShow == 0 && Now < moto.Spur[k].z;
			if ( TestHeat > 0f ) ride.w = TestHeat;
			bool low = bike.y - ground < 0.2f, rolling = state == Moto.Riding && low && (go.x > 1.5f || spins), dragged = state == Moto.Tumbling && low;
			float dark = !there || entered ? 0f : rolling ? (soil == MotoTable.Mud ? 0.9f : 0.32f + 0.22f * lean.z + 0.4f * lean.y) : dragged ? 0.6f : 0f;
			float wheel = bike.x - Rear;
			BWas[k] = new Vector4( entered || rewound ? wheel : BIs[k].z - Rear, entered || rewound ? bike.z : B[k].z, dark, dragged ? 0.3f : soil == MotoTable.Mud || lean.y > 0.3f ? 0.17f : 0.11f );
			if ( dark > 0f ) marking = true;
			B[k] = new Vector4( bike.x - Scroll, bike.y, bike.z, bike.w ); BGo[k] = go; BRide[k] = new Vector4( state, ride.y, ride.z, ride.w ); BLean[k] = lean; BKick[k] = kick;
			BIs[k] = new Vector4( there ? 1f : 0f, ground, bike.x, soil );
			BMan[k] = new Vector4( rider.x - Scroll, rider.y, rider.z, rider.w );
			BFire[k].w = spins ? 1f : 0f;
			if ( TestShow != 0 ) BFire[k].z = MotoShow.Passed( TestShow, k, Now );
			var fore = new Vector3( cos( bike.w ), sin( bike.w ), 0f ); var over = new Vector3( -fore.y, fore.x, 0f ); var mid = new Vector3( bike.x - Scroll, Party.Level( Party.Moto ) + bike.y, bike.z );
			BPipe[k] = new Vector4( Staged ? mid + fore * ((MotoBike.Pipe.z - MotoBike.Mid) * MotoBike.Scale) + over * (MotoBike.Pipe.y * MotoBike.Scale) : MotoUnit.Exhaust( moto, TestShow, k, Now ), 0f );
			BMotor[k] = new Vector4( Staged ? mid + fore * ((MotoBike.Motor.z - MotoBike.Mid) * MotoBike.Scale) + over * (MotoBike.Motor.y * MotoBike.Scale) : MotoUnit.Engine( moto, TestShow, k, Now ), 0f );
			BBack[k] = new Vector4( Staged ? -fore : MotoUnit.Rearward( moto, TestShow, k, Now ), 0f );
			if ( !there ) continue;
			cast++;
			if ( ride.w >= 0.7f && state != Moto.Tumbling ) hots++;
			if ( leader < 0 || bike.x > BIs[leader].z ) leader = k;
		}
		Leader = Staged || TestShow != 0 || moto.Leader < 0 ? leader : moto.Leader; Cast = cast; Hots = hots;
		ViewSeat = party.Bot[0] == 0 && BIs[0].x > 0.5f ? 0 : -1;

		Next = Vector4.Zero;
		float peril = 0f;
		if ( ViewSeat >= 0 )
		{
			int mine = clamp( (int)floor( BRide[0].z + 0.5f ), 0, MotoTable.Lanes - 1 ), state = (int)floor( BRide[0].x + 0.5f );
			bool astride = state == Moto.Riding || state == Moto.Flying;
			bool found = false;
			for ( int n = 0; n < Moto.Window + 2; n++ )
			{
				int i = min( Head + n, MotoTable.Pieces - 1 );
				if ( found || (MotoTable.In[i] >> mine & 1) == 0 || MotoTable.At[i] < BIs[0].z + 1.2f ) continue;
				found = true;
				if ( MotoTable.At[i] - BIs[0].z < 16f ) Next = new Vector4( MotoTable.At[i], MotoTable.Long[i], MotoTable.Kind[i], mine );
			}
			if ( TestDanger != 0 ) { peril = 1f; DangerSide = TestDanger < 0 ? -1f : 1f; }
		}
		Danger = mix( Danger, peril, 1f - exp( -dt * (peril > Danger ? 16f : 6f) ) );

		float count = party.Floor == Party.Moto && party.Phase == Party.Play && !moto.Opened ? clamp( moto.Elapsed, 0f, Moto.Lights ) : -1f;
		if ( TestLights ) { float beat = fract( Now / 5f ) * 5f; count = beat < Moto.Lights ? beat : -1f; }
		if ( Count >= 0f && count < 0f && !entered && (TestLights || moto.Opened) ) GoAt = Now;
		Count = count;

		if ( Staged )
			for ( int k = 0; k < party.Players; k++ )
			{
				Vector4 ev, about;
				MotoFxDrill.Told( k, Was, Now, Head, out ev, out about );
				if ( !entered && (int)ev.w != 0 ) { Ev[EvNext] = ev; EvIs[EvNext] = about; EvNext = (EvNext + 1) % Events; }
			}
		if ( TestEvents > 0f )
		{
			int beat = (int)floor( Now / TestEvents );
			if ( !entered && beat != (int)floor( Was / TestEvents ) )
			{
				int seat = beat % max( party.Players, 1 ), what = TestEvent > 0 ? TestEvent : 1 + beat % Moto.Wobbled;
				bool pair = what == Moto.Kicked || what == Moto.Shoved || what == Moto.Walled || what == Moto.Passed;
				Emit( what, BIs[seat].z, B[seat].z, B[seat].y, seat, pair ? (seat + 1) % max( party.Players, 1 ) : -1f, what == Moto.Landed && (beat & 1) == 0 ? 1f : 0.4f + 0.2f * (beat % 4) );
			}
		}
		if ( !Staged && TestShow == 0 && TestEvents <= 0f )
			for ( int e = 0; e < Events; e++ ) { Ev[e] = moto.Event[e]; EvIs[e] = moto.EventIs[e]; }
		float newest = -100f;
		for ( int e = 0; e < Events; e++ )
		{
			int what = (int)floor( Ev[e].w + 0.5f ), seat = clamp( (int)floor( EvIs[e].x + 0.5f ), 0, Party.Max - 1 );
			if ( what == 0 || Ev[e].z <= 0f ) continue;
			newest = max( newest, Ev[e].z );
			if ( Ev[e].z <= Was || entered ) continue;
			if ( what == Moto.Boosted ) BFire[seat].x = Ev[e].z;
			if ( what == Moto.Landed && Perfect( EvIs[e] ) ) BFire[seat].y = Ev[e].z;
			if ( what == Moto.Passed ) BFire[seat].z = Ev[e].z;
			if ( what == Moto.Muddied && seat == ViewSeat ) LensAt = Ev[e].z;
		}
		EvAt = newest;
		if ( TestLens > 0f && floor( Now / TestLens ) != floor( Was / TestLens ) ) LensAt = Now;

		for ( int i = 0; i < Floods; i++ )
		{
			var lamp = FloodFrom( i, Ground );
			var aim = new Vector3( lamp.x * 0.55f + 1.2f * sin( Now * 0.21f + i * 1.9f ), Ground, 0.8f * cos( Now * 0.17f + i * 2.7f ) );
			LampAxis[i] = new Vector4( (aim - lamp).Normal, 1f );
		}

		GlowCount = 0;
		if ( Glowing )
		{
			float gone = Now - GoAt, gate = MotoLamps.GateS - Scroll;
			if ( Lamped && (Count >= 0f || gone < 0.6f) && abs( gate ) < MotoTable.Half + 6f )
			{
				float lit = Count >= 0f ? (1f + floor( Count * Lamps / Moto.Lights )) / Lamps : exp( -gone * 5f );
				Glow[GlowCount] = new Vector4( gate, Ground + MotoLamps.GateY - 0.4f, MotoLamps.GateZ + 0.6f, 9f );
				GlowTint[GlowCount] = new Vector4( (Count >= 0f ? Stop : Go) * (BlastLight * 1.5f * lit), 0f );
				GlowCount++;
			}
			for ( int e = 0; e < Events; e++ )
			{
				int what = (int)floor( Ev[e].w + 0.5f );
				float age = Now - Ev[e].z;
				bool big = what == Moto.Crashed || what == Moto.Walled;
				if ( (!big && what != Moto.Cooled && what != Moto.Boosted && what != Moto.Overheated && what != Moto.Kicked) || age < 0f || age > 0.5f || GlowCount >= Glows - 1 ) continue;
				var tone = what == Moto.Cooled ? Ice : what == Moto.Overheated ? Cream : what == Moto.Crashed ? mix( Amber, Cream, 0.3f ) : Hot;
				Glow[GlowCount] = new Vector4( Ev[e].x - Scroll, Ground + EvIs[e].z + 0.8f, Ev[e].y, big ? 7f : 4.5f );
				GlowTint[GlowCount] = new Vector4( tone * (BlastLight * (big ? 8f : 4.5f) * smoothstep( 0f, 0.03f, age ) * exp( -7f * age )), 0f );
				GlowCount++;
			}
			for ( int k = 0; k < Party.Max; k++ )
			{
				if ( BIs[k].x < 0.5f || BRide[k].w < 0.82f || GlowCount >= Glows ) continue;
				Glow[GlowCount] = new Vector4( B[k].x, Ground + B[k].y + 0.5f, B[k].z + 0.3f, 2.6f );
				GlowTint[GlowCount] = new Vector4( Warn * (BlastLight * 3f * (BRide[k].w - 0.8f) * 5f * (0.75f + 0.25f * sin( Now * 26f + k ))), 0f );
				GlowCount++;
			}
		}

		int lo = (int)floor( (Scroll - Cols * Cell * 0.5f) / Cell );
		RutWas = Clearing ? lo : RutLo; RutLo = lo;
		RutCount = Clearing || marking || RutLo != RutWas ? Texels : 0;
		Was = Now;
	}

	/// <summary>The ruts: a sheet as long as the picture and more, wrapped round the course, a column to a cell of it. A cell that has just come into the picture is clean; a rear wheel darkens what it rolls over, more in mud and in a wobble, and so does a rider thrown along the ground.</summary>
	[Kernel( Stage = KernelStage.Frame, Threads = Texels, Local = 64, Count = nameof( RutCount ) )]
	void Laid( uint id )
	{
		if ( Clearing ) { Rut[id] = 0f; return; }
		int c = (int)id % Cols, r = (int)id / Cols;
		int cell = RutLo + (c - RutLo + Wrap) % Cols;
		float mark = cell >= RutWas + Cols ? 0f : Rut[id];
		var at = new Vector2( (cell + 0.5f) * Cell, (r + 0.5f) * RowHigh - MotoTable.Wall );
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var was = BWas[k];
			if ( was.z < 0.02f ) continue;
			var here = new Vector2( BIs[k].z - Rear, B[k].z ); var from = new Vector2( was.x, was.y );
			if ( abs( at.x - here.x ) > 2.5f ) continue;
			float gone = length( here - from );
			if ( gone > 2.5f || gone < 1e-4f ) continue;
			mark = max( mark, was.z * (1f - smoothstep( was.w * 0.5f, was.w, Apart( at, from, here ) )) );
		}
		Rut[id] = mark;
	}

	float RutIn( int cell, int row ) => cell < RutLo || cell >= RutLo + Cols ? 0f : Rut[(cell + Wrap) % Cols + clamp( row, 0, Rows - 1 ) * Cols];

	float RutAt( float s, float across )
	{
		var g = new Vector2( s / Cell - 0.5f, (across + MotoTable.Wall) / RowHigh - 0.5f );
		var i = floor( g );
		var f = g - i;
		int x = (int)i.x, z = (int)i.y;
		return mix( mix( RutIn( x, z ), RutIn( x + 1, z ), f.x ), mix( RutIn( x, z + 1 ), RutIn( x + 1, z + 1 ), f.x ), f.y );
	}

	/// <summary>What has just happened, on the ground: a landing's ring, as wide as it was hard and gold when clean; a crash's in red; a cooler's in blue; mud's splat and oil's, which lie until the course carries them off.</summary>
	Vector3 Splashed( Vector3 col, float x, float z, float s )
	{
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)floor( ev.w + 0.5f );
			float age = Now - ev.z;
			if ( (what != Moto.Landed && what != Moto.Crashed && what != Moto.Cooled && what != Moto.Muddied && what != Moto.Slipped) || age < 0f || age > 5f ) continue;
			var d = new Vector2( x - (ev.x - Scroll), z - ev.y );
			float far = length( d );
			if ( far > 4f ) continue;
			if ( what == Moto.Muddied || what == Moto.Slipped )
			{
				bool oil = what == Moto.Slipped;
				float reach = (oil ? 0.75f : 1f) * Ease( age / 0.18f ), lobes = far / max( reach * (0.62f + 0.55f * Noise( new Vector2( atan( d.x, d.y ) * 2.2f + ev.z * 9f, ev.z ) )), 0.01f );
				float cover = (1f - smoothstep( 0.8f, 1f, lobes )) * (1f - smoothstep( 3.5f, 5f, age ));
				if ( cover <= 0f ) continue;
				var tone = oil ? Slick + new Vector3( 0.5f + 0.5f * sin( lobes * 9f ), 0.5f + 0.5f * sin( lobes * 9f + 2.1f ), 0.5f + 0.5f * sin( lobes * 9f + 4.2f ) ) * (0.16f * smoothstep( 0.45f, 0.95f, lobes )) : Mire * (0.8f + 0.5f * Noise( new Vector2( s * 7f, z * 7f ) ));
				col = mix( col, tone, 0.88f * cover );
				continue;
			}
			if ( age > 0.55f ) continue;
			float u = age / 0.55f, rough = 1f - clamp( EvIs[e].w, 0f, 1f );
			bool clean = what == Moto.Landed && Perfect( EvIs[e] );
			float most = what == Moto.Crashed ? 3.2f : what == Moto.Cooled ? 2f : clean ? 2.2f : 0.9f + 2f * rough;
			var ring = what == Moto.Crashed ? Warn * 0.9f : what == Moto.Cooled ? Ice : clean ? Gold * 1.15f : Cream * 0.85f;
			float seen = what != Moto.Landed || clean ? 1f : 0.2f + 0.8f * smoothstep( 0.4f, 0.9f, rough );
			col = mix( col, ring, clamp( Band( far - 0.3f - (most - 0.3f) * Ease( u ), 0.09f + 0.14f * u ) * (1f - u) * 1.3f * seen, 0f, 0.92f ) );
		}
		return col;
	}

	/// <summary>The lane of whoever plays, lit from edge to edge under their bike and a way ahead, between two bright lines; and chevrons on it running up to the next piece that lies in it, in the colour that says what it is.</summary>
	Vector3 Laned( Vector3 col, Vector3 albedo, float x, float z, float s )
	{
		var party = Scene.First<Party>();
		var h = B[ViewSeat];
		float mid = Moto.LaneAt( BRide[ViewSeat].z ), off = abs( z - mid ), half = MotoTable.Lane * 0.5f, dx = x - h.x;
		if ( off > half || dx < -5f || dx > 16f ) return col;
		var tint = Seat( party, ViewSeat );
		float fade = dx > 0f ? max( 1f - dx / 9f, 0f ) : 1f + dx / 5f;
		col += (albedo * 0.6f + 0.05f) * tint * (0.42f * fade);
		col = mix( col, mix( tint, Cream, 0.3f ) * 1.15f, 0.9f * fade * (1f - smoothstep( 0.07f, 0.12f, abs( off - (half - 0.14f) ) )) );
		int kind = (int)floor( Next.z + 0.5f );
		if ( kind == 0 || s > Next.x || s < Next.x - 7f || dx < 1.5f || off > 0.7f ) return col;
		float along = s + off * 0.95f - Now * 2.6f, turn = fract( along / 1.5f ), near = 1f - (Next.x - s) / 7f;
		float arrow = smoothstep( 0f, 0.06f, turn ) * (1f - smoothstep( 0.3f, 0.36f, turn )) * (1f - smoothstep( 0.6f, 0.7f, off ));
		col = mix( col, Ink, 0.6f * (0.35f + 0.65f * near) * smoothstep( 0f, 0.05f, fract( along / 1.5f + 0.06f ) ) * (1f - smoothstep( 0.42f, 0.48f, fract( along / 1.5f + 0.06f ) )) * (1f - smoothstep( 0.66f, 0.76f, off )) );
		return mix( col, Telling( kind ) * 1.2f, 0.95f * (0.35f + 0.65f * near) * arrow );
	}

	/// <summary>Under every bike: its shadow, broad across its lane and darker when it is in the air, in a ring of its seat's colour that stays on the ground; whoever plays has the brighter ring with dashes turning round it. A rider off the bike has a small ring of their own.</summary>
	Vector3 Under( Vector3 col, float x, float z )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( BIs[k].x < 0.5f ) continue;
			var h = B[k];
			var d = new Vector2( x - h.x, z - h.z );
			bool own = k == ViewSeat;
			int state = (int)floor( BRide[k].x + 0.5f );
			bool afoot = state == Moto.Tumbling || state == Moto.Running || state == Moto.Mounting;
			var tint = Seat( party, k );
			if ( afoot )
			{
				float by = length( new Vector2( x - BMan[k].x, (z - BMan[k].z) * 1.25f ) ), thin = own ? 0.1f : 0.07f;
				col = mix( col, Ink, 0.7f * (1f - smoothstep( thin, thin * 1.8f, abs( by - 0.55f ) )) );
				col = mix( col, tint * (own ? 1.2f : 1f), 0.95f * (1f - smoothstep( thin * 0.55f, thin, abs( by - 0.55f ) )) );
			}
			if ( abs( d.x ) > 2.4f || abs( d.y ) > 1.6f ) continue;
			float air = max( h.y - BIs[k].y, 0f ), small = 1f / (1f + 0.25f * air);
			bool high = air > 0.35f && !afoot;
			float blob = length( new Vector2( d.x / ((high ? 1.3f : 1.1f) * small), d.y / (high ? 0.8f : 0.42f) ) );
			col = mix( col, Ink, (high ? 0.82f : 0.4f) * (1f - smoothstep( high ? 0.8f : 0.62f, 1f, blob )) );
			float round = length( new Vector2( d.x / 1.4f, d.y / 0.84f ) ), far = (round - 1f) * 0.84f, line = own ? 0.11f : 0.075f, shown = afoot ? 0.45f : 1f;
			col = mix( col, Ink, 0.75f * shown * (1f - smoothstep( line, line * 1.7f, abs( far ) )) );
			col = mix( col, tint * (own ? 1.2f : 1f), 0.95f * shown * (1f - smoothstep( line * 0.55f, line, abs( far ) )) );
			if ( own && !afoot ) col = mix( col, Cream, 0.92f * Band( far - 0.27f, 0.055f ) * step( 0.62f, fract( atan( d.x / 1.4f, d.y / 0.84f ) * 5f / Tau + Now * 0.22f ) ) );
		}
		return col;
	}

	Vector3 Lit( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var col = Vector3.Zero;
		for ( int k = 0; k < Loop.Rolled( Glows ); k++ )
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

	/// <summary>What lies on the track's surfaces, for PisteFx's pass: the lights of what has just happened, the wall's warning, the ruts, the splashes and rings, the lane's band and chevrons, the shadows. p: the surface's place, n: its normal.</summary>
	public Vector3 Grounded( Vector3 col, Vector3 p, Vector3 n, Vector3 albedo )
	{
		float y = p.y - Ground;
		if ( y < -0.6f || y > 9f || abs( p.x ) > MotoTable.Half + 6f || abs( p.z ) > MotoTable.Wall + 6f ) return col;
		if ( GlowCount > 0 ) col += Lit( p, n, albedo );
		if ( Danger > 0.02f && y < 1.5f )
		{
			float beyond = p.z * DangerSide - (MotoTable.Wall - 1f), by = abs( p.x - B[0].x );
			if ( beyond > 0f && beyond < 2f && by < 4.5f )
			{
				float near = 1f - by / 4.5f, beat = 0.5f + 0.5f * sin( Now * 15f );
				col = mix( col, Warn * (1.1f + 0.5f * beat), Danger * near * near * smoothstep( 0f, 0.7f, beyond ) * (1f - smoothstep( 1.4f, 2f, beyond )) * (0.3f + 0.3f * beat) );
			}
		}
		if ( y > 3.4f || abs( p.z ) > MotoTable.Wall || n.y < 0.25f ) return col;
		float s = p.x + Scroll;
		if ( abs( y - Moto.Ground( s, Moto.LaneOf( p.z ), Head ) ) > 0.22f ) return col;
		if ( Sparkle )
		{
			float rut = RutAt( s, p.z );
			if ( rut > 0.01f ) col = mix( col, col * new Vector3( 0.2f, 0.17f, 0.15f ), min( rut * (0.85f + 0.3f * Noise( new Vector2( s * 11f, p.z * 11f ) )), 0.9f ) );
			if ( Now - EvAt < 5f ) col = Splashed( col, p.x, p.z, s );
		}
		if ( ViewSeat >= 0 ) col = Laned( col, albedo, p.x, p.z, s );
		return Under( col, p.x, p.z );
	}

	/// <summary>A floodlight's light in the air between the eye and the pixel: the chord the view ray cuts through its cone.</summary>
	Vector3 Beams( Vector3 eye, Vector3 view, float reach )
	{
		var col = Vector3.Zero;
		for ( int i = 0; i < Loop.Rolled( Floods ); i++ )
		{
			var from = FloodFrom( i, Ground );
			var axis = new Vector3( LampAxis[i].x, LampAxis[i].y, LampAxis[i].z );
			var w = eye - from;
			float b = dot( view, axis ), d = dot( view, w ), e = dot( axis, w ), slant = 1f - b * b;
			if ( slant < 0.03f ) continue;
			float along = min( (b * e - d) / slant, reach );
			if ( along < 0f ) continue;
			var q = eye + view * along - from;
			float s = dot( q, axis ), end = axis.y < -0.05f ? (from.y - Ground) / -axis.y : 60f;
			if ( s < 0.25f || s > end ) continue;
			float wide = 0.12f + s * 0.16f, off = (q - axis * s).Length;
			if ( off >= wide ) continue;
			float core = 1f - off * off / (wide * wide);
			float chord = min( 2f * wide * sqrt( core ) / sqrt( slant ), 9f );
			col += new Vector3( 1f, 0.9f, 0.72f ) * (FloodPower * BeamHaze * chord * core / (1f + s * s * 0.012f));
		}
		return col;
	}

	/// <summary>What the eye sees bent or smeared: the backdrop drawn out sideways at speed, and the air wavering over an engine about to stall.</summary>
	Vector3 Bent( Vector3 col, Vector2 uv, Vector3 eye, Vector3 rd, float depth, bool sky )
	{
		var p = eye + rd * depth;
		float rate = sky || p.z < MotoLamps.StandBack - 0.3f || p.z > -MotoTable.Wall - 0.6f || (p.y > Ground + MotoLamps.ScreenY - MotoLamps.ScreenHigh && p.z > MotoLamps.StandFoot - 0.6f) ? 0f : p.z > MotoLamps.StandFoot ? 1f : MotoLamps.Drift;
		if ( Rush > 0.02f && rate > 0f )
		{
			float wide = Rush * 0.0034f * rate;
			col = (col * 2f + Scene.Color.Sample( uv + new Vector2( wide, 0f ) ).Rgb + Scene.Color.Sample( uv - new Vector2( wide, 0f ) ).Rgb + Scene.Color.Sample( uv + new Vector2( 2.2f * wide, 0f ) ).Rgb + Scene.Color.Sample( uv - new Vector2( 2.2f * wide, 0f ) ).Rgb) / 6f;
		}
		if ( Hots == 0 ) return col;
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			float heat = BRide[k].w;
			if ( BIs[k].x < 0.5f || heat < 0.7f ) continue;
			var q = Facing( eye, rd, new Vector3( BMotor[k].x, BMotor[k].y + 0.2f, BMotor[k].z ) );
			if ( abs( q.x ) > 0.55f || q.y < -0.2f || q.y > 1.7f ) continue;
			float much = clamp( (heat - 0.7f) / 0.3f, 0f, 1f ) * (1f - abs( q.x ) / 0.55f) * (1f - (q.y + 0.2f) / 1.9f);
			return Scene.Color.Sample( uv + new Vector2( sin( q.y * 24f - Now * 12f + k ) * 0.0026f * much, 0f ) ).Rgb;
		}
		return col;
	}

	/// <summary>The dust that hangs low over the lanes where bikes have been, thicker the more of them have passed, drifting off with the course.</summary>
	Vector3 Hazed( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		if ( rd.y > -0.02f ) return col;
		float top = (Ground + HazeTop - eye.y) / rd.y, floor2 = min( (Ground - eye.y) / rd.y, depth );
		if ( floor2 <= top ) return col;
		var mid = eye + rd * ((top + floor2) * 0.5f);
		float edge = (1f - smoothstep( MotoTable.Wall - 1.6f, MotoTable.Wall + 0.4f, abs( mid.z ) )) * smoothstep( 0.4f, 2.5f, floor2 - top );
		if ( edge <= 0f || abs( mid.x ) > MotoTable.Half + 5f ) return col;
		float passed = 0f;
		for ( int k = 0; k < Party.Max; k++ ) if ( BIs[k].x > 0.5f ) passed += smoothstep( 0.5f, 3f, B[k].x - mid.x ) * clamp( BGo[k].x / 9f, 0f, 1f );
		if ( passed < 0.02f ) return col;
		float s = mid.x + Scroll, cloud = Noise( new Vector2( s * 0.34f, mid.z * 0.5f + Now * 0.07f ) ) * (0.5f + 0.5f * Noise( new Vector2( s * 1.1f + 7f, mid.y * 2.2f ) ));
		float cover = 1f - exp( -Dust * passed / max( Cast, 1 ) * 4f * cloud * edge * (floor2 - top) );
		return mix( col, Dusty * 0.7f + col * 0.25f, min( cover, 0.32f ) );
	}

	/// <summary>What a bike itself throws: the line it stands on in the air, its engine's glow, the tail of dirt and the clods behind its rear wheel, a wobble's dust, the smoke of an engine too hot or stalled, the flame of a booster or a clean landing and its lines of wind, the dust and stars of a rider thrown off, the flare of taking the lead.</summary>
	Vector3 Bikes( Vector3 col, Vector3 eye, Vector3 rd, float depth, float pixel )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( BIs[k].x < 0.5f ) continue;
			var h = B[k]; var go = BGo[k];
			int state = (int)floor( BRide[k].x + 0.5f );
			float air = max( h.y - BIs[k].y, 0f ), heat = BRide[k].w;
			var c = new Vector3( h.x, Ground + h.y, h.z );
			var tint = Seat( party, k );
			bool astride = state == Moto.Riding || state == Moto.Flying || state == Moto.Stalled;
			if ( air > 0.35f && astride )
			{
				var cord = Near( eye, rd, new Vector3( h.x, Ground + BIs[k].y, h.z ), c + Up * 0.2f );
				if ( cord.y < depth + 0.05f )
				{
					float wide = max( 0.028f, cord.y * pixel * 1.5f ), q = cord.x / wide, up = cord.z * (air + 0.2f);
					col = mix( col, mix( tint, Cream, 0.3f ) * 1.25f, clamp( exp( -q * q ) * 0.9f + Band( fract( up + 0.5f ) - 0.5f, 0.05f ) * exp( -q * q * 0.03f ) * step( 0.5f, up ), 0f, 0.95f ) );
				}
			}
			float lead = Now - BFire[k].z;
			if ( Glowing && lead >= 0f && lead < 0.8f )
			{
				var q = Facing( eye, rd, c + Up * (MotoBike.Tall + 0.6f) );
				float u = lead / 0.8f, size = 0.25f + 1.1f * Ease( u * 3f ) * (1f - u);
				col += mix( Gold, tint, 0.3f ) * (1.5f * (1f - u) * (Star( q / size ) + 0.6f * Band( q.y, 0.05f ) * max( 1f - abs( q.x ) / (2.8f * (1f - u) + 0.2f), 0f )));
			}
			var hub = c + new Vector3( -1.5f, 0.9f, 0f ) - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 20f ) continue;
			float ca = cos( h.w ), sa = sin( h.w );
			var fore = new Vector3( ca, sa, 0f ); var over = new Vector3( -sa, ca, 0f );
			var engine = new Vector3( BMotor[k].x, BMotor[k].y, BMotor[k].z ); var pipe = new Vector3( BPipe[k].x, BPipe[k].y, BPipe[k].z ); var back = new Vector3( BBack[k].x, BBack[k].y, BBack[k].z ); var wheel = c - fore * Rear + over * 0.06f;
			if ( heat > 0.5f && state != Moto.Tumbling )
			{
				var core = Soft( eye, rd, engine, 0.15f + 0.13f * heat );
				if ( core.y < depth + 0.7f )
				{
					float close = smoothstep( 0.82f, 0.98f, heat ), blink = 1f - 0.4f * close * (0.5f + 0.5f * sin( Now * 26f ));
					col += mix( Amber, Warn, smoothstep( 0.6f, 0.95f, heat ) ) * ((0.35f + 1.6f * close) * blink * core.x * core.x * smoothstep( 0.5f, 0.85f, heat ));
				}
			}
			float lit = Now - BFire[k].x, clean = Now - BFire[k].y;
			float burn = max( lit >= 0f && lit < 0.9f ? 1f - lit / 0.9f : 0f, clean >= 0f && clean < 0.45f ? 0.75f * (1f - clean / 0.45f) : 0f );
			if ( Glowing && burn > 0f && astride )
			{
				float flick = 0.75f + 0.25f * sin( Now * 47f + k * 3f );
				var jet = Near( eye, rd, pipe, pipe + back * (1.25f * sqrt( burn ) * flick) );
				if ( jet.y < depth + 0.3f )
				{
					float wide = 0.21f * (1f - 0.8f * jet.z) * (0.6f + 0.4f * burn), off = jet.x / max( wide, 1e-3f );
					col = mix( col, mix( mix( new Vector3( 0.8f, 0.95f, 1.7f ), Hot * 1.6f, smoothstep( 0.1f, 0.35f, off + jet.z ) ), Amber * 1.5f, smoothstep( 0.2f, 0.8f, jet.z + 0.5f * off ) ), clamp( (1f - smoothstep( 0.45f, 1f, off )) * (1f - jet.z * jet.z) * 1.1f, 0f, 0.96f ) );
				}
			}
			if ( !Sparkle ) continue;
			if ( lit >= 0f && lit < 1.1f && astride )
				for ( int j = 0; j < 4; j++ )
				{
					var from = c + Up * (0.35f + 0.32f * j) + new Vector3( 0.5f, 0f, (j - 1.5f) * 0.3f );
					var line = Near( eye, rd, from, from - new Vector3( (1.7f + 0.5f * j) * (1f - lit / 1.1f) * (0.7f + 0.3f * sin( Now * 19f + j * 2.1f + k )), 0f, 0f ) );
					if ( line.y > depth ) continue;
					col += mix( Cream, tint, 0.3f ) * (0.5f * (1f - line.z) * (1f - line.z) * (1f - smoothstep( 0.014f, 0.05f + 0.03f * line.z, line.x )));
				}
			bool mud = BIs[k].w > 3.5f && BIs[k].w < 4.5f;
			bool spins = BFire[k].w > 0.5f;
			if ( state == Moto.Riding && air < 0.2f && (go.x > 2f || spins) )
			{
				float much = spins ? 1.1f : (0.4f + 0.6f * BLean[k].z) * clamp( go.x / 9f, 0.35f, 1.25f ) + 0.3f * BLean[k].y;
				float far = (1f + 1.9f * much) * (mud ? 0.8f : 1f), high = (0.4f + 0.85f * much) * (mud ? 0.55f : 1f);
				var dirt = mud ? Mire : Soil;
				if ( abs( rd.z ) > 1e-3f )
				{
					float t = (c.z - eye.z) / rd.z;
					var hit = eye + rd * t;
					float u = (wheel.x - hit.x) / far, v = hit.y - wheel.y + 0.06f;
					if ( t > 0f && t < depth + 0.15f && u > 0f && u < 1f && v > -0.05f && v < high * 1.5f )
					{
						float arc = high * 2.6f * pow( u, 0.6f ) * (1f - u), wide = 0.05f + 0.42f * high * u;
						float body = v <= arc ? mix( 0.3f, 1f, clamp( v / max( arc, 0.01f ), 0f, 1f ) ) : Band( v - arc, wide );
						float flow = Noise( new Vector2( u * far * 2.6f + Now * 14f, v * 6f + k * 7f ) );
						col = mix( col, mix( dirt, mud ? dirt : Dusty * 0.5f, u * u ), clamp( body * (1f - u) * smoothstep( 0f, 0.05f, u ) * (0.3f + 1.6f * flow * flow) * (mud ? 1.3f : 1.1f) * min( much + 0.5f, 1f ), 0f, 0.9f ) );
					}
				}
				for ( int j = 0; j < Loop.Rolled( 8 ); j++ )
				{
					uint seed = Random.Hash( (uint)(k * 32 + j), 53u );
					float rate = 2.4f + 1.6f * Random.Float( seed ), beat = Now * rate + Random.Float( seed + 1u ), life = fract( beat ), age = life / rate;
					uint id = Random.Hash( seed, (uint)beat );
					float tip = (mud ? 0.3f : 0.5f) + (mud ? 0.4f : 0.75f) * Random.Float( id ), fast = (3.5f + 4.5f * Random.Float( id + 1u )) * min( much, 1.1f );
					var at = new Vector3( wheel.x - (go.x + fast * cos( tip ) * 0.4f) * age, max( wheel.y + fast * sin( tip ) * age - (mud ? 11f : 8f) * age * age, Ground + BIs[k].y + 0.03f ), wheel.z + (Random.Float( id + 2u ) - 0.5f) * 0.7f * life );
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					col = mix( col, dirt * 0.6f, clamp( 1.6f * Band( length( Facing( eye, rd, at ) ) / ((mud ? 0.1f : 0.07f) * (1f - 0.4f * life)), 0.6f ) * (1f - life * life), 0f, 0.95f ) );
				}
			}
			if ( BLean[k].y > 0.25f && air < 0.2f && astride )
				for ( int j = 0; j < 2; j++ )
				{
					var puff = Soft( eye, rd, c + fore * (j == 0 ? -Rear : Rear) - new Vector3( 0.4f, -0.2f, 0f ), 0.5f );
					if ( puff.y < depth + 0.2f ) col = mix( col, Dusty + col * 0.3f, clamp( 0.6f * puff.x * BLean[k].y * (0.6f + 0.4f * Noise( new Vector2( Now * 9f, k * 3f + j ) )), 0f, 0.5f ) );
				}
			bool dead = state == Moto.Stalled;
			if ( (heat >= 0.7f || dead) && state != Moto.Tumbling )
			{
				float much = dead ? 1f : (heat - 0.7f) / 0.3f;
				for ( int j = 0; j < Loop.Rolled( 5 ); j++ )
				{
					uint seed = Random.Hash( (uint)(k * 32 + j), 71u );
					float rate = 1.1f + 0.6f * Random.Float( seed ), beat = Now * rate + Random.Float( seed + 1u ), life = fract( beat ), age = life / rate;
					uint id = Random.Hash( seed, (uint)beat );
					var puff = Soft( eye, rd, engine + new Vector3( -(go.x * 0.5f + 0.5f) * age, 0.25f + (1.1f + 0.7f * Random.Float( id )) * age, (Random.Float( id + 1u ) - 0.5f) * 0.3f ), 0.14f + 0.55f * life );
					if ( puff.y < depth + 0.2f ) col = mix( col, dead ? Soot + col * 0.1f : Fume * 0.7f + col * 0.3f, clamp( (dead ? 0.85f : 0.6f) * puff.x * much * (1f - life), 0f, dead ? 0.82f : 0.5f ) );
				}
			}
			if ( state != Moto.Tumbling ) continue;
			var man = new Vector3( BMan[k].x, Ground + BMan[k].y, BMan[k].z );
			float down = Now - BRide[k].y;
			for ( int j = 0; j < 3; j++ )
			{
				var puff = Soft( eye, rd, man + new Vector3( -0.5f - 0.9f * j, 0.25f + 0.12f * j, 0f ), 0.4f + 0.25f * j );
				if ( puff.y < depth + 0.2f ) col = mix( col, Dusty + col * 0.3f, clamp( 0.55f * puff.x * (1f - 0.25f * j) * smoothstep( 0.05f * j, 0.15f + 0.1f * j, down ), 0f, 0.5f ) );
			}
			for ( int j = 0; j < 3; j++ )
			{
				float turn = Now * 8f + j * 2.0944f;
				var at = man + Up * 1.15f + new Vector3( sin( turn ), 0f, cos( turn ) ) * 0.45f;
				if ( dot( at - eye, rd ) > depth + 0.3f ) continue;
				col = mix( col, Yellow * 0.95f, clamp( 1.5f * Star( Facing( eye, rd, at ) / 0.21f ) * smoothstep( 0f, 0.2f, down ), 0f, 1f ) );
			}
		}
		return col;
	}

	/// <summary>What has just happened, in the air: take-off's dust, a landing's burst and a clean one's stars, a crash's explosion of dirt and sparks, a kick's comic burst and the swoosh of whoever it sends over, the wall's sparks and splinters, a stall's steam, a cooler's mist, a booster's kick, mud's and oil's splash, the puff of mounting.</summary>
	Vector3 Bursts( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)floor( ev.w + 0.5f );
			float age = Now - ev.z;
			if ( what == 0 || what == Moto.Passed || age < 0f || age > 1.3f ) continue;
			var about = EvIs[e];
			var from = new Vector3( ev.x - Scroll, Ground + about.z + 0.15f, ev.y );
			var hub = from + Up * 0.8f - eye;
			float pass = dot( hub, rd ), hard = clamp( about.w, 0f, 1f );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 20f ) continue;
			var tint = Seat( party, about.x );
			uint id = ((uint)e + (uint)(ev.z * 31f)) * 32u;
			if ( what == Moto.Kicked || what == Moto.Shoved )
			{
				if ( !Sparkle || age > 0.42f ) continue;
				int other = (int)floor( about.y + 0.5f );
				if ( what == Moto.Kicked )
				{
					if ( other < 0 || age > 0.3f ) continue;
					var mid = new Vector3( from.x, from.y + 0.75f, (ev.y + B[clamp( other, 0, Party.Max - 1 )].z) * 0.5f );
					if ( dot( mid - eye, rd ) > depth + 1.2f ) continue;
					var q = Facing( eye, rd, mid ) / ((0.45f + 0.75f * Ease( age / 0.07f )) * (1f - smoothstep( 0.22f, 0.3f, age )) + 0.01f);
					float far = length( q ), spike = 0.55f + 0.45f * abs( fract( atan( q.y, q.x ) * 5f / Tau + ev.z * 3f ) * 2f - 1f );
					if ( far > spike * 1.12f ) continue;
					col = far > spike ? Ink : far > spike * 0.52f ? mix( Yellow, Warn, smoothstep( 0.7f, 1f, far / spike ) ) * 1.2f : Cream * 1.5f;
					continue;
				}
				int who = clamp( (int)floor( about.x + 0.5f ), 0, Party.Max - 1 ), by = (int)floor( BKick[who].w + 0.5f );
				float side = by >= 0 && abs( BKick[clamp( by, 0, Party.Max - 1 )].x ) > 0.5f ? BKick[clamp( by, 0, Party.Max - 1 )].x : Moto.LaneAt( BRide[who].z ) > ev.y ? 1f : -1f;
				for ( int j = 0; j < 3; j++ )
				{
					float head = Ease( (age - 0.03f * j) / 0.2f ), tail = Ease( (age - 0.03f * j - 0.12f) / 0.22f ), reach = side * MotoTable.Lane * 1.05f;
					var base2 = from + new Vector3( (j - 1f) * 0.55f, 0.45f + 0.3f * j, 0f );
					var line = Near( eye, rd, base2 + new Vector3( 0f, 0f, reach * tail ), base2 + new Vector3( 0.15f * head, 0f, reach * head ) );
					if ( line.y > depth + 0.6f ) continue;
					col = mix( col, mix( Cream, tint, 0.25f ) * 1.3f, 0.92f * (0.3f + 0.7f * line.z) * (1f - smoothstep( 0.03f, 0.075f, line.x )) * (1f - smoothstep( 0.3f, 0.42f, age )) );
				}
				continue;
			}
			if ( what == Moto.Jumped || what == Moto.Mounted || what == Moto.Wobbled || what == Moto.Landed )
			{
				bool landed = what == Moto.Landed, clean = landed && Perfect( about );
				if ( !Sparkle || age > 0.7f ) continue;
				float much = landed ? 0.45f + 0.75f * (1f - hard) : what == Moto.Jumped ? 0.45f + 0.4f * hard : 0.45f;
				if ( age < 0.5f )
					for ( int j = 0; j < 4; j++ )
					{
						float out2 = (j < 2 ? -1f : 1f) * (0.2f + (0.5f + 0.55f * (j & 1)) * Ease( age / 0.3f )) * much * (landed ? 1.5f : 1f);
						var puff = Soft( eye, rd, from + new Vector3( out2 - (what == Moto.Jumped ? 0.5f : 0f), 0.05f + 0.25f * age * (j & 1), 0f ), (0.22f + 0.7f * age) * (0.7f + 0.5f * much) );
						if ( puff.y < depth + 0.2f ) col = mix( col, Dusty + col * 0.35f, clamp( 0.6f * puff.x * much * (1f - age / 0.5f), 0f, 0.5f ) );
					}
				if ( !clean ) continue;
				for ( int j = 0; j < 5; j++ )
				{
					float turn = j * 1.2566f + ev.z * 5f;
					var at = from + Up * (0.5f + 2.2f * Ease( age / 0.7f )) + new Vector3( sin( turn ) * (0.5f + 1.3f * age), 0f, cos( turn ) * 0.4f );
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					col = mix( col, mix( Gold, Cream, 0.4f ) * 1.25f, clamp( 1.6f * Star( Facing( eye, rd, at ) / (0.24f * (1f - age / 0.7f) + 0.03f) ), 0f, 1f ) );
				}
				continue;
			}
			if ( what == Moto.Crashed || what == Moto.Walled )
			{
				bool wall = what == Moto.Walled;
				if ( wall ) from = new Vector3( from.x, from.y + 0.35f, (ev.y < 0f ? -1f : 1f) * (MotoTable.Wall - 0.1f) );
				if ( Glowing && age < 0.3f )
				{
					var flash = Soft( eye, rd, from + Up * 0.4f, 0.4f + 1.1f * Ease( age / 0.1f ) );
					if ( flash.y < depth + 0.5f ) col += mix( Amber, Cream, 0.5f ) * (0.9f * flash.x * flash.x * exp( -age * 13f ));
				}
				if ( !Sparkle ) continue;
				if ( !wall || age < 0.6f )
				{
					var cloud = Soft( eye, rd, from + Up * (0.3f + 0.5f * age), (wall ? 0.35f : 0.55f) + (wall ? 0.8f : 1.5f) * Ease( age / 0.5f ) );
					if ( cloud.y < depth + 0.3f ) col = mix( col, (wall ? Dusty : mix( Soil, Dusty, 0.45f )) + col * 0.25f, clamp( 0.85f * cloud.x * (1f - age / (wall ? 0.6f : 1.3f)), 0f, 0.7f ) );
				}
				for ( int j = 0; j < Loop.Rolled( 14 ); j++ )
				{
					uint h = Random.Hash( id + (uint)j, 29u );
					bool spark = j < 6;
					float life = spark ? 0.55f : 1f;
					if ( age > life ) continue;
					var way = Random.Direction( h ) * 0.8f + Up * 0.9f + new Vector3( wall ? 0f : 0.6f, 0f, wall ? (ev.y < 0f ? 0.7f : -0.7f) : 0f );
					var at = Flung( from + Up * 0.3f, way.Normal, (spark ? 7f : 4.5f) + 3.5f * Random.Float( h + 1u ), 2.6f, spark ? 6f : 13f, age ) - new Vector3( Pace * 0.35f * age, 0f, 0f );
					at = new Vector3( at.x, max( at.y, Ground + 0.04f ), at.z );
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					var q = Facing( eye, rd, at );
					if ( spark ) { col = mix( col, mix( Hot, Amber, age / life ) * 1.7f, clamp( 1.6f * Star( q / (0.26f * (1f - age / life) + 0.03f) ), 0f, 1f ) ); continue; }
					if ( !wall ) { col = mix( col, Soil * 0.6f, clamp( 1.6f * Band( length( q ) / (0.11f * (1f - 0.5f * age)), 0.6f ), 0f, 0.95f ) ); continue; }
					float spin = age * (9f + 8f * Random.Float( h + 2u )) + j;
					var along = new Vector2( q.x * cos( spin ) + q.y * sin( spin ), q.y * cos( spin ) - q.x * sin( spin ) );
					if ( abs( along.x ) < 0.2f && abs( along.y ) < 0.035f ) col = Wood * (0.5f + 0.5f * abs( cos( spin * 0.7f ) ));
				}
				continue;
			}
			if ( what == Moto.Overheated || what == Moto.Cooled )
			{
				bool cool = what == Moto.Cooled;
				if ( age > 0.9f ) continue;
				if ( Glowing && age < 0.3f )
				{
					var flash = Soft( eye, rd, from + Up * 0.5f, 0.4f + 0.9f * Ease( age / 0.1f ) );
					if ( flash.y < depth + 0.5f ) col += (cool ? Ice : Cream) * (0.8f * flash.x * flash.x * exp( -age * 12f ));
				}
				if ( !Sparkle ) continue;
				for ( int j = 0; j < 6; j++ )
				{
					float turn = j * 1.0472f + ev.z * 3f, out2 = cool ? 0.3f + 1.5f * Ease( age / 0.5f ) : 0.15f + 0.5f * age;
					var puff = Soft( eye, rd, from + new Vector3( sin( turn ) * out2 - Pace * 0.25f * age, cool ? 0.5f + 0.35f * cos( turn * 2f ) + 0.5f * age : 0.5f + (2.4f + 0.5f * j) * Ease( age / 0.8f ), cos( turn ) * out2 * 0.5f ), 0.3f + (cool ? 0.7f : 0.9f) * age );
					if ( puff.y < depth + 0.3f ) col = mix( col, (cool ? mix( Ice, Cream, 0.35f ) : new Vector3( 0.92f, 0.94f, 0.97f )) + col * 0.15f, clamp( 0.75f * puff.x * (1f - age / 0.9f), 0f, 0.65f ) );
				}
				if ( !cool ) continue;
				for ( int j = 0; j < 6; j++ )
				{
					uint h = Random.Hash( id + (uint)j, 37u );
					var at = Flung( from + Up * 0.6f, (Random.Direction( h ) + Up * 0.6f).Normal, 3f + 3f * Random.Float( h + 1u ), 3f, 3f, age );
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					col = mix( col, mix( Ice, Cream, 0.5f ) * 1.4f, clamp( 1.6f * Star( Facing( eye, rd, at ) / (0.2f * (1f - age / 0.9f) + 0.03f) ), 0f, 1f ) );
				}
				continue;
			}
			if ( !Sparkle || age > 0.8f ) continue;
			bool boost = what == Moto.Boosted, oil = what == Moto.Slipped;
			for ( int j = 0; j < Loop.Rolled( 10 ); j++ )
			{
				uint h = Random.Hash( id + (uint)j, 43u );
				var way = boost ? new Vector3( -1f, 0.25f + 0.5f * Random.Float( h ), Random.Float( h + 1u ) - 0.5f ) : new Vector3( -0.3f + 0.9f * (Random.Float( h ) - 0.5f), 1f, 1.1f * (Random.Float( h + 1u ) - 0.5f) );
				var at = Flung( from + Up * (boost ? 0.45f : 0.1f), way.Normal, (boost ? 6f : 4f) + 3.5f * Random.Float( h + 2u ), 2.6f, boost ? 4f : 14f, age ) - new Vector3( Pace * 0.3f * age, 0f, 0f );
				at = new Vector3( at.x, max( at.y, Ground + 0.04f ), at.z );
				if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
				var q = Facing( eye, rd, at );
				if ( boost ) col = mix( col, mix( Hot, Amber, age / 0.8f ) * 1.7f, clamp( 1.6f * Star( q / (0.22f * (1f - age / 0.8f) + 0.03f) ), 0f, 1f ) );
				else col = mix( col, oil ? Slick + new Vector3( 0.12f, 0.04f, 0.16f ) * Band( length( q ) / 0.05f, 0.5f ) : Mire * 0.9f, clamp( 1.6f * Band( length( q ) / ((0.09f + 0.07f * Random.Float( h + 3u )) * (1f - 0.4f * age)), 0.6f ), 0f, 0.96f ) );
			}
		}
		return col;
	}

	/// <summary>Speed: streaks flying back past whoever leads.</summary>
	Vector3 Streaks( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var lead = new Vector3( B[Leader].x, Ground + B[Leader].y, B[Leader].z );
		var hub = lead + new Vector3( -1f, 1.6f, 0f ) - eye;
		float pass = dot( hub, rd );
		if ( pass < 0f || dot( hub, hub ) - pass * pass > 49f ) return col;
		for ( int j = 0; j < Loop.Rolled( 7 ); j++ )
		{
			uint seed = Random.Hash( (uint)j, 97u );
			float run = fract( Now * (0.9f + 0.7f * Random.Float( seed )) + Random.Float( seed + 1u ) );
			var from = new Vector3( lead.x + 3.5f - 9f * run, lead.y + 0.3f + 2.7f * Random.Float( seed + 2u ), lead.z + (Random.Float( seed + 3u ) - 0.5f) * 5f );
			var line = Near( eye, rd, from, from - new Vector3( 1.1f + 2f * Rush * Random.Float( seed + 4u ), 0f, 0f ) );
			if ( line.y > depth ) continue;
			col += Cream * (0.45f * Rush * sin( Pi * run ) * (1f - line.z) * (1f - smoothstep( 0.012f, 0.045f, line.x )));
		}
		return col;
	}

	/// <summary>The start's three lamps in their housings: red one after another, each with its flare; when they go out, green. And the dust the gate kicks up as it drops, a puff a lane.</summary>
	Vector3 Lights( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		float gone = Now - GoAt, beat = Moto.Lights / Lamps, out2 = gone >= 0f && gone < 1f ? exp( -gone * 3.5f ) : 0f;
		float gate = MotoLamps.GateS - Scroll;
		if ( Lamped )
			for ( int i = 0; i < Lamps; i++ )
			{
				float since = Count - i * beat;
				bool on = Count >= 0f && since >= 0f;
				float lit = on ? 0.8f + 1.2f * exp( -since * 7f ) : out2 * 1.6f;
				var lamp = new Vector3( gate + (i - 1f) * MotoLamps.GateApart, Ground + MotoLamps.GateY, MotoLamps.GateZ );
				if ( dot( lamp - eye, rd ) > depth + 0.4f ) continue;
				var q = Facing( eye, rd, lamp );
				if ( abs( q.x ) > 1.6f || abs( q.y ) > 0.9f ) continue;
				float far = length( q );
				col = mix( col, Ink, 0.92f * (1f - smoothstep( 0.36f, 0.4f, far )) );
				col = mix( col, on || out2 > 0f ? (on ? Stop : Go) * (0.5f + lit) : new Vector3( 0.12f, 0.02f, 0.02f ), 1f - smoothstep( 0.27f, 0.3f, far ) );
				if ( lit <= 0.01f || !Glowing ) continue;
				col += (on ? Stop : Go) * (lit * (0.2f * max( 1f - far / 0.9f, 0f ) * max( 1f - far / 0.9f, 0f ) + 0.5f * Band( q.y, 0.035f ) * max( 1f - abs( q.x ) / 1.5f, 0f ) + 0.3f * Band( q.x, 0.035f ) * max( 1f - abs( q.y ) / 0.8f, 0f )));
			}
		if ( !Sparkle || gone < 0f || gone > 0.8f ) return col;
		for ( int l = 0; l < MotoTable.Lanes; l++ )
		{
			var puff = Soft( eye, rd, new Vector3( gate - 2.2f - Pace * 0.2f * gone, Ground + 0.2f + 0.5f * gone, Moto.LaneAt( l ) ), 0.45f + 1.1f * Ease( gone / 0.5f ) );
			if ( puff.y < depth + 0.3f ) col = mix( col, Dusty + col * 0.3f, clamp( 0.7f * puff.x * (1f - gone / 0.8f), 0f, 0.55f ) );
		}
		return col;
	}

	/// <summary>Mud on the lens: a few blots toward the picture's edges, which run and are gone.</summary>
	Vector3 Lens( Vector3 col, Vector2 uv )
	{
		float age = Now - LensAt, aspect = Scene.Resolution.x / Scene.Resolution.y;
		for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
		{
			uint h = Random.Hash( (uint)j, (uint)(LensAt * 31f) );
			var centre = new Vector2( 0.5f + ((j & 1) == 0 ? -1f : 1f) * (0.22f + 0.24f * Random.Float( h )), 0.16f + 0.6f * Random.Float( h + 1u ) + 0.03f * age * age );
			var d = (uv - centre) * new Vector2( aspect, 1f );
			float size = 0.03f + 0.045f * Random.Float( h + 2u ), far = length( new Vector2( d.x, d.y * (d.y > 0f ? 1f / (1f + 1.5f * age) : 1f) ) ) / size;
			if ( far > 1.4f ) continue;
			float edge = far + 0.4f * Noise( uv * 46f + new Vector2( j * 7f, 0f ) ) - 0.2f;
			col = mix( col, Mire * (0.7f + 0.6f * Noise( uv * 120f )), 0.92f * (1f - smoothstep( 0.8f, 1f, edge )) * smoothstep( 0f, 0.05f, age - 0.02f * j ) * (1f - smoothstep( 0.7f, 1.6f, age )) );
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
		if ( Sparkle && (Rush > 0.02f || Hots > 0) ) col = Bent( col, px.Uv, eye, rd, depth, sky );
		if ( Beamy ) col += Beams( eye, rd, depth );
		if ( Sparkle && Dust > 0f && Pace > 1f ) col = Hazed( col, eye, rd, depth );
		col = Bikes( col, eye, rd, depth, pixel );
		if ( Now - EvAt < 1.4f ) col = Bursts( col, eye, rd, depth );
		if ( Sparkle && Rush > 0.02f && Leader >= 0 ) col = Streaks( col, eye, rd, depth );
		if ( (Count >= 0f || Now - GoAt < 1f) && abs( MotoLamps.GateS - Scroll ) < MotoTable.Half + 6f ) col = Lights( col, eye, rd, depth );
		if ( Sparkle && Now - LensAt < 1.6f ) col = Lens( col, px.Uv );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}

/// <summary>
/// What the dirt track's effects paint on its surfaces, and its scoreboard. MotoFx keeps the tables and draws what is
/// in the air after everything else; this pass lays MotoFx.Grounded on the ground: after the storey's lamps, so that
/// what it paints keeps its colour, and before the players' marks, so that nothing of it lies over them. Its name is
/// what puts it there: within one Order the passes run by name, after PartyLights and before Revelers. The scoreboard
/// is a wall of round dots with a bar for every seat in its colour, in the order they ride, the leader's the tallest
/// and every other as much shorter as it is behind; while the start's lamps count it shows them. It always draws.
/// </summary>
[Title( "Piste effects" ), Category( "Party" ), Icon( "flare" ), Order( 93 )]
public sealed class PisteFx : GpuComponent
{
	public const int Cols = 48, Rows = 14;
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );

	[Local] public bool Live;
	[Local] public float Ground;
	[Local] public float Count;           // seconds into the start's lamps (below 0: they are not counting)
	[Local] public float Gone;            // seconds since they went out
	[Buffer( Party.Max )] public float[] Bar;         // how near a seat is to the leader, 1..0 (below 0: not in the round)
	[Buffer( Party.Max )] public int[] Ranked;        // the seat in each place (-1: none)

	protected override bool ShouldDraw() => Live;

	[Rolled]
	protected override void OnUpdate()
	{
		var fx = Scene.First<MotoFx>();
		Live = fx.IsValid() && fx.Live;
		if ( !Live ) return;
		Ground = fx.Ground; Count = fx.Count; Gone = fx.Now - fx.GoAt;
		float first = fx.Leader >= 0 ? fx.BIs[fx.Leader].z : 0f;
		for ( int k = 0; k < Party.Max; k++ ) { Bar[k] = fx.BIs[k].x > 0.5f ? 1f - clamp( (first - fx.BIs[k].z) / MotoTable.Span, 0f, 1f ) : -1f; Ranked[k] = -1; }
		for ( int k = 0; k < Party.Max; k++ )
		{
			if ( Bar[k] < 0f ) continue;
			int ahead = 0;
			for ( int j = 0; j < Party.Max; j++ ) if ( j != k && Bar[j] >= 0f && (Bar[j] > Bar[k] || (Bar[j] == Bar[k] && j < k)) ) ahead++;
			Ranked[ahead] = k;
		}
	}

	/// <summary>The scoreboard, where a ray meets it before anything else.</summary>
	Vector3 Scored( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		float tip = sin( MotoLamps.ScreenLean ), upright = cos( MotoLamps.ScreenLean ), toward = rd.y * tip + rd.z * upright;
		if ( toward > -1e-3f ) return col;
		var mid = new Vector3( MotoLamps.ScreenX, Ground + MotoLamps.ScreenY, MotoLamps.ScreenZ );
		float t = ((mid.y - eye.y) * tip + (mid.z - eye.z) * upright) / toward;
		if ( t <= 0f || t > depth + 0.3f ) return col;
		var hit = eye + rd * t;
		var q = new Vector2( (hit.x - mid.x) / MotoLamps.ScreenWide + 0.5f, 0.5f - ((hit.y - mid.y) * upright - (hit.z - mid.z) * tip) / MotoLamps.ScreenHigh );
		if ( q.x < 0f || q.x > 1f || q.y < 0f || q.y > 1f ) return col;
		var party = Scene.First<Party>();
		var g = new Vector2( q.x * Cols, q.y * Rows );
		int x = min( (int)g.x, Cols - 1 ), y = min( (int)g.y, Rows - 1 ), up = Rows - 1 - y;
		float lit = 0f;
		var tone = Cream;
		bool counting = Count >= 0f || (Gone >= 0f && Gone < 1f);
		int seat = Ranked[min( x / 6, Party.Max - 1 )];
		if ( x % 6 > 0 && x % 6 < 5 && seat >= 0 )
		{
			float level = max( Bar[seat] * (Rows - 2f), 1f );
			var tint = party.Tint[seat];
			if ( up < level ) { lit = counting ? 0.12f : up > level - 1f ? 1.5f : 0.75f; tone = new Vector3( tint.x, tint.y, tint.z ); }
		}
		if ( counting )
		{
			int lamp = (x - 9) / 10;
			var d = new Vector2( x - 9 - lamp * 10 - 4.5f, y - Rows * 0.5f + 0.5f );
			if ( x >= 9 && lamp < MotoFx.Lamps && length( d ) < 4.3f )
			{
				bool on = Count >= lamp * Moto.Lights / MotoFx.Lamps;
				lit = Count < 0f ? 1.8f * exp( -Gone * 2.5f ) + 0.3f : on ? 1.6f : 0.06f;
				tone = Count < 0f ? new Vector3( 0.1f, 1f, 0.25f ) : new Vector3( 1f, 0.08f, 0.05f );
			}
			else if ( lit > 0f ) lit = 0.05f;
		}
		float pixel = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y, pitch = MotoLamps.ScreenWide / Cols;
		float round = 1f - smoothstep( 0.3f, 0.47f, length( fract( g ) - new Vector2( 0.5f, 0.5f ) ) );
		float cover = mix( round, 0.62f, smoothstep( 0.3f, 0.75f, t * pixel / pitch ) );
		return new Vector3( 0.01f, 0.008f, 0.018f ) + tone * (cover * (0.02f + lit));
	}

	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		var fx = Scene.First<MotoFx>();
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		bool sky = px.Depth > 1e29f;
		float depth = sky ? 1e6f : px.Depth * Isl.Inch;
		var col = px.Color.Rgb;
		var p = eye + rd * depth;
		if ( !sky && fx.IsValid() && fx.Live && p.y > Ground - 0.6f && p.y < Ground + 9f && abs( p.x ) < MotoTable.Half + 6f && abs( p.z ) < MotoTable.Wall + 6f )
		{
			var surface = Scene.Albedo.Sample( px.Uv );
			var normal = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
			if ( surface.a >= 0.5f && normal.Length > 0.5f ) col = fx.Grounded( col, p, normal.Normal, surface.Rgb );
		}
		col = Scored( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
