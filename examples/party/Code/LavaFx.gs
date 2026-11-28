using static Sandbox.Gpu.Glsl;

/// <summary>
/// For pictures: a round nobody plays, the same for the effects and the HUD, thirty seconds long and then again. A
/// mound of blocks stands from the start and a block is called every second and a half, hangs, falls and comes to
/// rest on it. Six seconds in the lava starts: it comes up through the floor in two and then rises, faster all the
/// time. Seat 0 jumps from one cell to the next and back every three seconds and stomps as it lands, which knocks
/// seat 2 away; seat 1 grabs a ledge and pulls up; seat 6 drops and lands. Seat 4 is squashed at ten seconds, seat 3
/// shoved into the lava by seat 0 at fourteen, seat 6 burns at nineteen, seat 5 is shoved in by seat 2 at twenty-three
/// and seat 7 squashed at twenty-six.
/// </summary>
public static class LavaFxDrill
{
	public const int Drops = 20;
	public const float Lap = 30f, RoseAfter = 6f, Up = 8f, Every = 1.4f, Fall = 3.2f, Hangs = 0.35f, Sky = 15f, Never = 100f;
	public const float Hop = 3f, Leaves = 1f, Flight = 1f, Peak = 1.8f;
	static readonly int[] SpotX = { 6, 7, 5, 8, 4, 9, 3, 7 };
	static readonly int[] SpotZ = { 7, 4, 7, 6, 8, 3, 3, 9 };
	public static float Into( float now ) => now - Lap * floor( now / Lap );
	static bool Met( float was, float now, float at ) => was < at && now >= at;
	public static bool Rising( float now ) => Into( now ) >= RoseAfter;
	public static float Level( float now )
	{
		float t = Into( now ), up = t - Up;
		return t < RoseAfter ? -1f : t < Up ? -1f + (t - RoseAfter) / (Up - RoseAfter) : 0.12f * up + 0.012f * up * up;
	}
	public static float Rate( float now )
	{
		float t = Into( now );
		return t < RoseAfter ? 0f : t < Up ? 1f / (Up - RoseAfter) : 0.12f + 0.024f * (t - Up);
	}
	/// <summary>Layers in cell c as the lap begins: a mound, highest a little left of the middle.</summary>
	public static int Start( int c )
	{
		float far = length( new Vector2( c % LavaTable.N - 6.5f, c / LavaTable.N - 4.5f ) ), roll = Random.Float( Random.Hash( (uint)c, 17u ) );
		return far > 5.5f ? (roll > 0.82f ? 1 : 0) : (int)floor( (1f - far / 5.5f) * 3.6f * (0.4f + 0.6f * roll) + 0.5f );
	}
	/// <summary>Seconds into the lap at which block j is called; it lands Fall later.</summary>
	public static float Called( int j ) => 0.3f + j * Every;
	/// <summary>Block j, as LavaDrop.Piece but for the layer it rests on.</summary>
	public static Vector4 Piece( int j )
	{
		uint h = Random.Hash( (uint)j, 211u );
		int kind = j % LavaTable.Kinds, turn = (int)(Random.Float( h ) * 3.99f);
		return new Vector4( floor( Random.Float( h + 1u ) * (LavaTable.N - 3.01f) ), 0f, floor( Random.Float( h + 2u ) * (LavaTable.N - 3.01f) ), kind * LavaTable.Turns + turn );
	}
	/// <summary>How high over where it will rest a block's underside is, u of the way from its call to its landing.</summary>
	public static float Height( float u )
	{
		float e = clamp( (u - Hangs) / (1f - Hangs), 0f, 1f );
		return Sky * (1f - e * e);
	}
	public static float OutAt( int k ) => k == 4 ? 10f : k == 3 ? 14f : k == 6 ? 19f : k == 5 ? 23f : k == 7 ? 26f : Never;
	public static bool Flat( int k ) => k == 4 || k == 7;
	public static int Shover( int k ) => k == 3 ? 0 : k == 5 ? 2 : -1;
	/// <summary>How high the human stands and how high the pile's top is, for the HUD.</summary>
	public static float Stood( float now ) => LavaTable.Layer * (1f + floor( Into( now ) / 5f ));
	public static float Summit( float now ) => Stood( now ) + 2f * LavaTable.Layer;

	/// <summary>Seat k at a moment: as Lava.Hopper (but its height is over what it stands on), HopperGo and Act.</summary>
	public static void Pose( int k, float now, out Vector4 hopper, out Vector4 go, out Vector4 act )
	{
		float t = Into( now ), began = now - t, air = 0f, since = began;
		int doing = Lava.Standing, n = (int)floor( t / Hop );
		float u = t - n * Hop, e = clamp( (u - Leaves) / Flight, 0f, 1f );
		var at = new Vector2( LavaDrop.CellAt( SpotX[k] ), LavaDrop.CellAt( SpotZ[k] ) );
		var v = Vector3.Zero;
		if ( k == 0 )
		{
			float side = (n & 1) == 0 ? 0f : 1f;
			at.x += LavaTable.Cell * mix( side, 1f - side, e );
			if ( e > 0f && e < 1f )
			{
				air = 4f * Peak * e * (1f - e); doing = e < 0.5f ? Lava.Jumping : Lava.Dropping; since = began + n * Hop + Leaves;
				v = new Vector3( LavaTable.Cell * (1f - 2f * side) / Flight, 4f * Peak * (1f - 2f * e) / Flight, 0f );
			}
		}
		float hit = u - Leaves - Flight;
		if ( k == 2 && hit >= 0f && hit < 0.5f )
		{
			at.x -= 1.6f * sin( 3.1415927f * hit / 0.5f ); doing = Lava.Reeling; since = began + n * Hop + Leaves + Flight;
			v = new Vector3( -9f * cos( 3.1415927f * hit / 0.5f ), 0f, 0f );
		}
		if ( k == 1 && u >= 0.6f && u < 1.5f ) { doing = u < 1.1f ? Lava.Hanging : Lava.Climbing; since = began + n * Hop + 0.6f; }
		if ( k == 6 && u >= 1.9f && u < 2.5f ) { float f = (u - 1.9f) / 0.6f; air = 2.4f * (1f - f * f); doing = Lava.Dropping; since = began + n * Hop + 1.9f; v = new Vector3( 0f, -8f * f, 0f ); }
		hopper = new Vector4( at.x, air, at.y, 0.8f * k );
		go = new Vector4( v, 0f );
		act = new Vector4( doing, since, 0f, 0f );
	}

	/// <summary>What seat k does between two moments, if anything: as Lava.Event (w 0: nothing) and EventIs, its height over what the seat stands on.</summary>
	public static void Told( int k, float was, float now, out Vector4 ev, out Vector4 about )
	{
		float t = Into( now ), gone = max( now - was, 0f ), w = t - gone, other = -1f, hard = 0.5f;
		int what = 0, n = (int)floor( t / Hop );
		float u = t - n * Hop, wu = u - gone;
		if ( k == 0 && Met( wu, u, Leaves ) ) what = Lava.Jumped;
		if ( k == 0 && Met( wu, u, Leaves + Flight ) ) { what = Lava.Stomped; hard = 0.35f + 0.3f * (n % 3); }
		if ( k == 2 && Met( wu, u, Leaves + Flight + 0.02f ) ) { what = Lava.Knocked; other = 0f; hard = 0.7f; }
		if ( k == 1 && Met( wu, u, 0.6f ) ) what = Lava.Grabbed;
		if ( k == 1 && Met( wu, u, 1.5f ) ) what = Lava.Climbed;
		if ( k == 6 && Met( wu, u, 2.5f ) ) { what = Lava.Landed; hard = 0.4f; }
		if ( t >= OutAt( k ) ) what = 0;
		if ( Met( w, t, OutAt( k ) ) ) { what = Flat( k ) ? Lava.Squashed : Lava.Burned; other = Shover( k ); hard = 1f; }
		if ( k == 7 && Met( w, t, RoseAfter ) ) what = Lava.Rose;
		Vector4 hopper, go, act;
		Pose( k, now, out hopper, out go, out act );
		ev = what == 0 ? Vector4.Zero : new Vector4( hopper.x, hopper.z, now, what );
		about = new Vector4( what == Lava.Rose ? -1f : k, other, hopper.y, hard );
	}
}

/// <summary>
/// Everything that makes the danger of the floor that is lava readable, drawn from the Lava's and the dropper's
/// ledgers and never changing them. Each frame the pile, the blocks in the air, the lava, the players and what has
/// happened are copied into this component's own tables (or staged by the Test fields, for pictures), a table to a
/// cell, so that a pixel looks up only the cell it lies in.
/// A block that is called or falling wears its four cells on whatever it will land on, each cell on the top of the
/// pile there: its colour under a dark hatch, an outline round the whole shape, a frame in every cell closing on its
/// middle as the landing nears, all of it white hot in the last third of a second; a thin dashed line hangs from each
/// of its cells while it falls, and where the pile hides the footprint its outline shows through.
/// The lava is the scenery's sheet (LavaPiece), or where there is none this component's own, bright with dark plates
/// drifting on it. It is alive: bubbles great and small swell, dome up and burst all over it, each burst a flash, a
/// ripple and a few glowing drops that arc and fall back, and by a block's side or the floor's edge often a gout;
/// they come faster as it rises faster. A white rim lies where it meets a block, and a top it is closing over is
/// crept over from its edges under a bright bubbling rim, with a last puff of steam. Whatever goes into it sends a
/// swell racing outward that laps up the blocks' sides, the white line jumping with it. It licks with small flames at
/// the edge of a block someone stands on just above it. It lights everything near it from below, flickering, the air
/// over it wavers and glows, and embers rise through the room, thickest just over it. On every side a white line is where the lava stands and a dashed one where it
/// will stand three seconds on, the stretch between them reddened; ground that will be under within three seconds
/// turns hot red and pulses, ground with six is tinged amber, the rest keeps its colour, and the dashed line runs
/// along every edge where ground about to go under meets ground that will stay dry. What the bare floor wears is laid
/// over what shows through its grating too, so that a footprint is whole.
/// Every player has a ring in its seat's colour on what it stands on. In the air the ring lies on what is below, wide
/// at the top of the jump and closing on the shadow as the feet come down, with a thin line down to it, and once a
/// landing there will be a stomp a dashed circle shows exactly how far it will reach; rising fast or falling fast the
/// body draws two short streaks, and with its feet just over the lava embers lick up at them. Whoever plays has the
/// brighter ring with dashes round it and an arrow the way they steer, and a ring that shows through the pile. A jump
/// kicks up a ring of dust, a thin ring on the ground and three sparks; a landing the same by how far it fell. A stomp
/// is a hard-edged ring of force exactly as wide as it reaches, white hot at first, in the colour of whoever plays when
/// it is theirs and else cream through gold to red as it is harder, with a flash at the feet, streaks behind the ring,
/// chips thrown up, cracks and dust. Whoever it knocks wears a spiked star in the colour of whoever did it, three lines
/// of speed in that colour along the throw, and a ring that flashes in it. A grab puffs chalk and drops chips of it, a
/// pull-up dust; a stomp near the lava spits drops of it. Whoever falls in is the storey's
/// great moment: a flash that lights the room, a crown of molten drops thrown up and out in arcs, a tall column of
/// flame, black smoke over it and steam round it, rings running out over the lava, and sparks in their seat's colour
/// and in that of whoever sent them there; all of it a third bigger for whoever plays.
/// Whoever is squashed leaves a comic star and dust blown out flat from under the block. A block that lands blows dust
/// out along its whole edge under a ring running outward, shakes the embers and knocks more loose, flashes its top in its colour once and sends a ripple over the
/// lava; one that lands in it throws sheets of it up along its whole outline, drops raining back, steam and light. When the lava starts the room's lamps turn red and sweep; as few are left and it races, the whole
/// picture warms, embers fill it and the last tower stands in a light of its own.
/// What is in the air this component draws itself, after everything else; what lies on the surfaces (Grounded, and
/// the lava, Poured) PileFx draws, between the storey's lamps and the players' marks. PARTICLES, PARTY LIGHTS, LAMPS
/// and LIGHT SHAFTS in the effects panel (F1) switch the show; the footprints, the lava, its line and the line to
/// come, the ground about to go under, the stomp's ring, every ring, shadow and tether always draw.
/// </summary>
[Title( "Lava effects" ), Category( "Party" ), Icon( "flare" ), Order( 99 )]
public sealed class LavaFx : GpuComponent
{
	public const int Events = Lava.Events, N = LavaTable.N, Cells = LavaTable.Cells, Airs = 6, Lamps = LavaLamps.Lamps, Glows = 8, Wets = 2;
	public const float Tau = 6.2831853f, Pi = 3.1415927f, Cell = LavaTable.Cell, Layer = LavaTable.Layer, Edge = N * Cell * 0.5f;
	public const float Apex = Lava.Leap * Lava.Leap / (2f * Lava.Lift), Closes = 1.1f, Singe = 1.5f;
	public const float Ahead = 3f, AlarmSeconds = 3.5f, Ring = 0.78f, HazeTop = 1.1f, Through = 0.9f, Room = 19f, BigPitch = 1.7f, SmallPitch = 0.9f, Swell = 0.7f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Hot = new Vector3( 1f, 0.82f, 0.42f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Amber = new Vector3( 1f, 0.42f, 0.04f );
	static readonly Vector3 Warn = new Vector3( 1f, 0.12f, 0.06f );
	static readonly Vector3 Flood = new Vector3( 1f, 0.09f, 0.02f );
	static readonly Vector3 Molten = new Vector3( 1f, 0.33f, 0.035f );
	static readonly Vector3 Crust = new Vector3( 0.1f, 0.022f, 0.012f );
	static readonly Vector3 Dusty = new Vector3( 0.62f, 0.54f, 0.44f );
	static readonly Vector3 Chalk = new Vector3( 0.96f, 0.96f, 0.93f );
	static readonly Vector3 Melt = new Vector3( 3.2f, 1.05f, 0.08f );
	static readonly Vector3 Glare = new Vector3( 4.6f, 3.3f, 1.3f );
	static readonly Vector3 Steam = new Vector3( 0.9f, 0.88f, 0.84f );
	static readonly Vector3 Soot = new Vector3( 0.035f, 0.03f, 0.03f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: LavaFxDrill's made-up round without the rules or the dropper: a pile, blocks called and falling onto it, the lava starting and rising, the seats jumping, stomping, climbing and going out.</summary>
	[Property] public bool TestRound { get; set; }
	/// <summary>For pictures, with TestRound: the pile is drawn as plain columns, a colour a layer, where the scenery has no blocks for it.</summary>
	[Property] public bool TestBlocks { get; set; }
	/// <summary>For pictures: the lava stands this high over the floor (below -50: as the Lava says).</summary>
	[Property] public float TestLevel { get; set; } = -100f;
	/// <summary>For pictures, with TestLevel: how fast it seems to rise (metres a second).</summary>
	[Property] public float TestRate { get; set; } = 0.3f;
	/// <summary>For pictures, with TestRound: the pile is the scenery's made-up one (LavaPiece.Test, as tools/scene-lava.mjs deals it): its first this many blocks lie at rest and the next is called, falls and lands every TestFall seconds (0: LavaFxDrill's own pile and blocks).</summary>
	[Property] public int TestPieces { get; set; }
	[Property] public float TestFall { get; set; } = 3f;
	/// <summary>For pictures: the alarm of the lava starting goes off every this many seconds (0: as it happens).</summary>
	[Property] public float TestAlarm { get; set; }
	/// <summary>For pictures: the room is this far into the heat of the end, 0..1 (0: as the round says).</summary>
	[Property] public float TestEnd { get; set; }
	/// <summary>For pictures: every this many seconds one of the things that happen happens to the next seat, each kind in turn (0: as the Lava says).</summary>
	[Property] public float TestEvents { get; set; }
	/// <summary>For pictures, with TestEvents: only this kind of thing happens (Lava.Jumped ..; 0: each in turn).</summary>
	[Property] public int TestEvent { get; set; }
	/// <summary>For pictures: this seat (1..8) is marked as whoever plays, though a bot plays it (0: the human).</summary>
	[Property] public int TestView { get; set; }
	[Property, Range( 0f, 4f )] public float GlowPower { get; set; } = 1.7f;
	[Property, Range( 0.5f, 6f )] public float GlowReach { get; set; } = 2f;
	[Property, Range( 0f, 4f )] public float BlastLight { get; set; } = 0.6f;
	[Property, Range( 0f, 2f )] public float BeamHaze { get; set; } = 0.03f;
	[Property, Range( 0f, 2f )] public float Sparks { get; set; } = 1f;

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public int Lap;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Lamped;
	[Local] public bool Beamy;
	[Local] public bool Blocky;           // the pile is drawn as plain columns
	[Local] public float Level;           // how high the lava stands above the floor (below 0: under it)
	[Local] public float Rate;            // how fast it rises
	[Local] public float Soon;            // how high it will stand Ahead seconds on
	[Local] public float Risen;           // how much of its glow is up, 0..1
	[Local] public float RoseAt;          // Clock it began (far back: it has not)
	[Local] public float Heat;            // how far into the heat of the end the room is, 0..1
	[Local] public int Alive;
	[Local] public int ViewSeat;
	[Local] public Vector2 Stick;         // the way whoever plays steers
	[Local] public int AirCount;          // blocks called or falling
	[Local] public Vector3 Tower;         // the highest cell: its middle and how high it stands
	[Local] public float EvAt;            // Clock of the newest thing that happened
	[Local] public float StompAt;         // Clock of the newest stomp
	[Local] public float LandAt;          // Clock a block last came to rest
	[Local] public int EvNext;
	[Local] public int GlowCount;
	[Local] public float WaveAt;          // Clock of the newest thing that sent a wave over the lava
	[Local] public float LevelWas;
	[Local] public int WetNext;
	[Local] public Vector4 Guide;         // for whoever plays: the middle of the cell they stand on (x, z) and of the next on their way to a refuge (x, z)
	[Local] public float Urge;            // how soon they must set off, 0..1 (0: no chevrons)
	[Buffer( Cells )] public float[] Pile;              // how high the pile stands in a cell (metres)
	[Buffer( Cells )] public Vector4[] In;              // the block about to land on a cell: its place in Air (-1: none), which of the cells round this one are the same block's (a bit each: +x, -x, +z, -z, then the four corners)
	[Buffer( Cells )] public Vector4[] Fresh;           // Clock a block last came to rest on a cell, and its kind
	[Buffer( Cells )] public Vector4[] Fate;            // seconds until the lava takes a cell's top, 1 = it is a refuge worth showing to whoever plays, Clock the lava closed over it
	[Buffer( Airs )] public Vector4[] Air;              // as LavaDrop.Piece
	[Buffer( Airs )] public Vector4[] AirIs;            // as LavaDrop.PieceIs
	[Buffer( Airs )] public Vector4[] AirMid;           // its middle and the height it will rest at
	[Buffer( Airs )] public Vector4[] AirTone;
	[Buffer( Party.Max )] public Vector4[] H;           // as Lava.Hopper
	[Buffer( Party.Max )] public Vector4[] HGo;         // as Lava.HopperGo
	[Buffer( Party.Max )] public Vector4[] HIs;         // 1 = in the round, what it is doing, how high what lies under it stands (the pile or the lava), Clock it began what it is doing
	[Buffer( Party.Max )] public Vector4[] HAir;        // the highest its feet have been since they left the ground, how hard it will stomp where it comes down 0..1 (0: it will not), Clock it was last knocked, the seat that did (-1: none)
	[Buffer( Events )] public Vector4[] Ev;             // as Lava.Event
	[Buffer( Events )] public Vector4[] EvIs;           // as Lava.EventIs
	[Buffer( Wets )] public Vector4[] Wet;              // a block that has just come to rest: as LavaDrop.Piece
	[Buffer( Wets )] public Vector4[] WetIs;            // Clock it did, 1 = into the lava, how hard 0..1
	[Buffer( Party.Max )] public Vector4[] Lick;        // where the lava licks at the block a player stands on: x, z, the side of the cell it is on (0 +x, 1 -x, 2 +z, 3 -z), 1 = it does
	[Buffer( Glows )] public Vector4[] Glow;            // a light: x, y, z, reach
	[Buffer( Glows )] public Vector4[] GlowTint;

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
	static Vector3 Seat( Party party, float owner ) { var tint = party.Tint[clamp( (int)floor( owner + 0.5f ), 0, Party.Max - 1 )]; return new Vector3( tint.x, tint.y, tint.z ); }
	/// <summary>A kind of block's own colour.</summary>
	public static Vector3 Tone( int kind ) { int k = clamp( kind, 0, LavaTable.Kinds - 1 ) * 3; return new Vector3( LavaTable.Tone[k], LavaTable.Tone[k + 1], LavaTable.Tone[k + 2] ); }
	/// <summary>Whether a spot lies where the lava spreads, or within `more` of it.</summary>
	public static bool Basin( float x, float z, float more ) => x > LavaLamps.West - more && x < LavaLamps.East + more && z > LavaLamps.North - more && z < LavaLamps.South + more;
	/// <summary>The colour of a stomp, by how hard it was: cream through gold to red.</summary>
	static Vector3 Force( float hard ) => mix( mix( Cream, Gold, smoothstep( 0.15f, 0.5f, hard ) ), Warn, smoothstep( 0.55f, 0.95f, hard ) );
	static Vector3 LampFrom( int i, float ground ) => new Vector3( LavaLamps.LampX[i], ground + LavaLamps.LampY[i], LavaLamps.LampZ[i] );
	static int Shape( Vector4 piece ) => clamp( (int)floor( piece.w + 0.5f ), 0, LavaTable.Kinds * LavaTable.Turns - 1 );
	/// <summary>The cell under cell i (0..3) of a block (-1: off the floor).</summary>
	static int Under( Vector4 piece, int i )
	{
		var step = LavaDrop.Step( Shape( piece ), i );
		int x = (int)floor( piece.x + step.x + 0.5f ), z = (int)floor( piece.z + step.y + 0.5f );
		return LavaDrop.Inside( x, z ) ? x + z * N : -1;
	}
	/// <summary>The middle of a block's four cells, on the floor.</summary>
	static Vector2 Middle( Vector4 piece )
	{
		var mid = Vector2.Zero;
		for ( int i = 0; i < 4; i++ ) mid += LavaDrop.Step( Shape( piece ), i ) * 0.25f;
		return new Vector2( LavaDrop.CellAt( piece.x + mid.x ), LavaDrop.CellAt( piece.z + mid.y ) );
	}
	/// <summary>How far into a footprint's cell a spot is from the footprint's outline (half cells): f, the spot in its cell (-1..1); mask, as In.</summary>
	static float Inset( Vector2 f, int mask )
	{
		float e = 9f;
		if ( (mask & 1) == 0 ) e = min( e, 1f - f.x );
		if ( (mask & 2) == 0 ) e = min( e, 1f + f.x );
		if ( (mask & 4) == 0 ) e = min( e, 1f - f.y );
		if ( (mask & 8) == 0 ) e = min( e, 1f + f.y );
		if ( (mask & 21) == 5 ) e = min( e, max( 1f - f.x, 1f - f.y ) );
		if ( (mask & 38) == 6 ) e = min( e, max( 1f + f.x, 1f - f.y ) );
		if ( (mask & 73) == 9 ) e = min( e, max( 1f - f.x, 1f + f.y ) );
		if ( (mask & 138) == 10 ) e = min( e, max( 1f + f.x, 1f + f.y ) );
		return e;
	}

	float High( Vector2 at ) => abs( at.x ) >= Edge || abs( at.y ) >= Edge ? 0f : Pile[LavaDrop.CellOf( at.x ) + LavaDrop.CellOf( at.y ) * N];
	bool Solid( int x, int z ) => LavaDrop.Inside( x, z ) && Pile[x + z * N] > Level + 0.05f;

	void Emit( int what, Vector2 at, float seat, float other, float high, float hard )
	{
		Ev[EvNext] = new Vector4( at.x, at.y, Now, what );
		EvIs[EvNext] = new Vector4( seat, other, high, hard );
		EvNext = (EvNext + 1) % Events;
	}

	/// <summary>A block has come to rest: its top flashes, and it is remembered for the splash it makes.</summary>
	void Flash( Vector4 piece )
	{
		for ( int i = 0; i < 4; i++ )
		{
			int c = Under( piece, i );
			if ( c >= 0 ) Fresh[c] = new Vector4( Now, Shape( piece ) / LavaTable.Turns, 0f, 0f );
		}
		Wet[WetNext] = piece; WetIs[WetNext] = new Vector4( Now, Level > 0f && piece.y * Layer < Level + 0.3f ? 1f : 0f, 0.4f + 0.6f * Random.Float( Random.Hash( (uint)(Now * 60f), 7u ) ), 0f );
		WetNext = (WetNext + 1) % Wets;
	}

	/// <summary>For pictures: the made-up round's block j comes to rest on the pile.</summary>
	void Rest( int j, bool quiet )
	{
		var piece = LavaFxDrill.Piece( j );
		float rest = 0f;
		for ( int i = 0; i < 4; i++ ) { int c = Under( piece, i ); if ( c >= 0 ) rest = max( rest, Pile[c] ); }
		for ( int i = 0; i < 4; i++ ) { int c = Under( piece, i ); if ( c >= 0 ) Pile[c] = rest + Layer; }
		if ( quiet ) return;
		piece.y = rest / Layer;
		Flash( piece );
		Emit( Lava.BlockDown, Middle( piece ), -1f, j, rest + Layer, 1f );
	}

	/// <summary>A block is in the air: it takes a place in Air, and the cells it will land on are told.</summary>
	void Hang( Vector4 piece, Vector4 about )
	{
		int s = AirCount, shape = Shape( piece );
		AirCount++;
		Air[s] = piece; AirIs[s] = about; AirTone[s] = new Vector4( Tone( shape / LavaTable.Turns ), 0f );
		var mid = Middle( piece );
		for ( int i = 0; i < 4; i++ )
		{
			var step = LavaDrop.Step( shape, i );
			int mask = 0;
			for ( int j = 0; j < 4; j++ )
			{
				var d = LavaDrop.Step( shape, j ) - step;
				int dx = (int)floor( d.x + 0.5f ), dz = (int)floor( d.y + 0.5f );
				if ( abs( dx ) > 1 || abs( dz ) > 1 || (dx == 0 && dz == 0) ) continue;
				mask |= dz == 0 ? (dx > 0 ? 1 : 2) : dx == 0 ? (dz > 0 ? 4 : 8) : dz > 0 ? (dx > 0 ? 16 : 32) : dx > 0 ? 64 : 128;
			}
			int c = Under( piece, i );
			if ( c < 0 ) continue;
			int had = (int)floor( In[c].x + 0.5f );
			if ( had < 0 || AirIs[had].z > about.z ) In[c] = new Vector4( s, mask, 0f, 0f );
		}
		AirMid[s] = new Vector4( mid.x, piece.y * Layer, mid.y, 0f );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var lava = Scene.First<Lava>();
		var drop = Scene.First<LavaDrop>();
		bool coming = party.IsValid() && party.Floor == Party.Lava - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool on = Active && party.IsValid() && party.Started && lava.IsValid() && lava.Set && drop.IsValid() && (party.Floor == Party.Lava || coming);
		if ( !on ) { Live = false; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool staged = TestRound, entered = !Live || lava.Round != Round;
		int lap = staged ? (int)floor( Now / LavaFxDrill.Lap ) : 0;
		bool reset = entered || lap != Lap;
		if ( entered )
		{
			Live = true; Round = lava.Round; Was = Now - dt; EvNext = 0; EvAt = -100f; StompAt = -100f; LandAt = -100f; WaveAt = -100f; WetNext = 0; Heat = 0f;
			for ( int i = 0; i < Wets; i++ ) { Wet[i] = Vector4.Zero; WetIs[i] = new Vector4( -100f, 0f, 0f, 0f ); }
			for ( int e = 0; e < Events; e++ ) { Ev[e] = Vector4.Zero; EvIs[e] = Vector4.Zero; }
		}
		Lap = lap;
		Ground = Party.Level( Party.Lava );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff); Lamped = !(fx.IsValid() && fx.LampsOff);
		Beamy = Glowing && Lamped && !(fx.IsValid() && fx.VolumetricsOff) && BeamHaze > 0f;
		Blocky = staged && TestBlocks;

		float t = LavaFxDrill.Into( Now ), w = reset ? -1f : t - (Now - Was);
		bool mirrored = staged && TestPieces > 0;
		for ( int c = 0; c < Cells; c++ )
		{
			In[c] = new Vector4( -1f, 0f, 0f, 0f );
			if ( reset ) Fresh[c] = new Vector4( -100f, 0f, 0f, 0f );
			if ( mirrored ) Pile[c] = 0f;
			else if ( !staged ) Pile[c] = lava.Tops( drop, c % N, c / N );
			else if ( reset ) Pile[c] = LavaFxDrill.Start( c ) * Layer;
		}
		AirCount = 0;
		if ( mirrored )
		{
			uint seed = 4711u;
			float span = max( TestFall, 0.5f ), part = fract( Now / span ), partWas = fract( Was / span );
			for ( int i = 0; i <= TestPieces && i < LavaTable.Pieces; i++ )
			{
				seed = seed * 1664525u + 1013904223u;
				int kind = (int)(((seed >> 8) * (uint)LavaTable.Kinds) >> 24);
				seed = seed * 1664525u + 1013904223u;
				int shape = kind * LavaTable.Turns + (int)(((seed >> 8) * (uint)LavaTable.Turns) >> 24);
				var reach = LavaPiece.Reach( shape );
				seed = seed * 1664525u + 1013904223u;
				int x = (int)(((seed >> 8) * (uint)(N + 1 - (int)reach.x)) >> 24);
				seed = seed * 1664525u + 1013904223u;
				var piece = new Vector4( x, 0f, (int)(((seed >> 8) * (uint)(N + 1 - (int)reach.y)) >> 24), shape );
				float rest = 0f;
				for ( int j = 0; j < 4; j++ ) { int c = Under( piece, j ); if ( c >= 0 ) rest = max( rest, Pile[c] ); }
				piece.y = rest / Layer;
				if ( i == TestPieces && part < 0.6f )
				{
					float fell = clamp( (part - 0.2f) / 0.4f, 0f, 1f );
					Hang( piece, new Vector4( part < 0.2f ? LavaDrop.Called : LavaDrop.Falling, Now - part * span, Now + (0.6f - part) * span, mix( LavaPiece.Chute, rest, fell * fell ) ) );
					continue;
				}
				for ( int j = 0; j < 4; j++ ) { int c = Under( piece, j ); if ( c >= 0 ) Pile[c] = rest + Layer; }
				if ( i < TestPieces || entered || partWas >= 0.6f || partWas > part ) continue;
				Flash( piece );
				Emit( Lava.BlockDown, Middle( piece ), -1f, i, rest + Layer, 1f );
			}
		}
		else if ( staged )
			for ( int j = 0; j < LavaFxDrill.Drops; j++ )
			{
				float lands = LavaFxDrill.Called( j ) + LavaFxDrill.Fall;
				if ( lands > w && lands <= t ) Rest( j, reset );
			}
		if ( staged && !mirrored )
			for ( int j = 0; j < LavaFxDrill.Drops; j++ )
			{
				float called = LavaFxDrill.Called( j ), u = (t - called) / LavaFxDrill.Fall;
				if ( u < 0f || u >= 1f || AirCount >= Airs ) continue;
				var piece = LavaFxDrill.Piece( j );
				float rest = 0f;
				for ( int i = 0; i < 4; i++ ) { int c = Under( piece, i ); if ( c >= 0 ) rest = max( rest, Pile[c] ); }
				piece.y = rest / Layer;
				Hang( piece, new Vector4( u < LavaFxDrill.Hangs ? LavaDrop.Called : LavaDrop.Falling, Now - (t - called), Now + called + LavaFxDrill.Fall - t, rest + LavaFxDrill.Height( u ) ) );
			}
		if ( !staged )
			for ( int i = 0; i < LavaTable.Pieces; i++ )
			{
				int state = (int)floor( drop.PieceIs[i].x + 0.5f );
				if ( (state == LavaDrop.Called || state == LavaDrop.Falling) && AirCount < Airs ) Hang( drop.Piece[i], drop.PieceIs[i] );
			}

		float level = staged ? LavaFxDrill.Level( Now ) : lava.Level, rate = staged ? LavaFxDrill.Rate( Now ) : lava.Rate;
		bool rising = staged ? LavaFxDrill.Rising( Now ) : lava.Rising;
		float roseAt = !rising ? -100f : staged ? Now - (t - LavaFxDrill.RoseAfter) : lava.RoseAt;
		bool drained = !staged && lava.Broke;
		if ( drained ) { float fell = Now - lava.BrokeAt; level -= 0.5f * FloorPiece.Gravity * fell * fell; rate = 0f; rising = rising && level > -1.2f; }
		if ( TestLevel > -50f ) { level = TestLevel; rate = TestRate; rising = true; roseAt = -100f; }
		if ( TestAlarm > 0f ) roseAt = floor( Now / TestAlarm ) * TestAlarm;
		Level = level; Rate = rising ? max( rate, 0f ) : 0f; RoseAt = roseAt;
		Soon = staged || TestLevel > -50f || drained ? level + Rate * Ahead : lava.Later( Ahead );
		Risen = rising ? smoothstep( -1f, -0.1f, level ) : 0f;

		int alive = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var hop = lava.Hopper[k]; var go = lava.HopperGo[k]; var act = lava.Act[k];
			bool there = k < party.Players && party.State[k] == Party.Alive;
			if ( staged )
			{
				LavaFxDrill.Pose( k, Now, out hop, out go, out act );
				there = k < party.Players && t < LavaFxDrill.OutAt( k );
				hop.y += High( new Vector2( hop.x, hop.z ) );
			}
			int doing = (int)floor( act.x + 0.5f );
			if ( doing == Lava.Gone ) there = false;
			float under = High( new Vector2( hop.x, hop.z ) );
			if ( under > hop.y + 0.45f ) under = hop.y;
			H[k] = hop; HGo[k] = go; HIs[k] = new Vector4( there ? 1f : 0f, doing, max( under, level ), act.y );
			var struck = lava.Stomp[k];
			float apex = lava.Air[k].y;
			if ( staged )
			{
				bool leaps = k == 0 && (doing == Lava.Jumping || doing == Lava.Dropping);
				apex = under + (leaps ? Lava.StompFrom + Lava.StompSpan * (0.35f + 0.3f * ((int)floor( t / LavaFxDrill.Hop ) % 3)) : 0f);
				struck = new Vector4( 0f, 0f, doing == Lava.Reeling ? act.y : -100f, 0f );
			}
			bool stomps = (doing == Lava.Jumping || doing == Lava.Dropping) && under > level - 0.1f && apex - under >= Lava.StompFrom;
			HAir[k] = new Vector4( apex, stomps ? clamp( (apex - under - Lava.StompFrom) / Lava.StompSpan, 0.05f, 1f ) : 0f, struck.z, struck.w );
			var lick = Vector4.Zero;
			if ( there && level > 0.02f && hop.y - level < 1.6f && hop.y - under < 0.3f && abs( hop.x ) < Edge && abs( hop.z ) < Edge )
			{
				int cx = LavaDrop.CellOf( hop.x ), cz = LavaDrop.CellOf( hop.z );
				var mid = new Vector2( LavaDrop.CellAt( cx ), LavaDrop.CellAt( cz ) );
				float best = 9f;
				for ( int side = 0; side < 4; side++ )
				{
					int nx = cx + (side == 0 ? 1 : side == 1 ? -1 : 0), nz = cz + (side == 2 ? 1 : side == 3 ? -1 : 0);
					if ( LavaDrop.Inside( nx, nz ) && Pile[nx + nz * N] > level ) continue;
					float gap = side == 0 ? mid.x + 1f - hop.x : side == 1 ? hop.x - mid.x + 1f : side == 2 ? mid.y + 1f - hop.z : hop.z - mid.y + 1f;
					if ( gap >= best ) continue;
					best = gap;
					lick = side < 2 ? new Vector4( mid.x + (side == 0 ? 1.12f : -1.12f), hop.z, side, 1f ) : new Vector4( hop.x, mid.y + (side == 2 ? 1.12f : -1.12f), side, 1f );
				}
			}
			Lick[k] = lick;
			if ( there ) alive++;
		}
		Alive = alive;
		int view = clamp( TestView - 1, 0, Party.Max - 1 );
		ViewSeat = (TestView > 0 || party.Bot[0] == 0) && HIs[view].x > 0.5f ? view : -1;
		Stick = new Vector2( party.Wish[view].x, party.Wish[view].y );

		if ( staged )
			for ( int k = 0; k < party.Players; k++ )
			{
				Vector4 ev, about;
				LavaFxDrill.Told( k, Was, Now, out ev, out about );
				if ( entered || (int)ev.w == 0 ) continue;
				about.z += High( new Vector2( ev.x, ev.y ) );
				if ( (int)ev.w == Lava.Burned ) about.z = max( level, 0f );
				Ev[EvNext] = ev; EvIs[EvNext] = about; EvNext = (EvNext + 1) % Events;
			}
		if ( TestEvents > 0f )
		{
			int beat = (int)floor( Now / TestEvents );
			if ( !entered && beat != (int)floor( Was / TestEvents ) )
			{
				int seat = beat % max( party.Players, 1 ), what = TestEvent > 0 ? TestEvent : 1 + beat % Lava.Squashed;
				Emit( what, new Vector2( H[seat].x, H[seat].z ), seat, what == Lava.Knocked || what == Lava.Burned ? (seat + 1) % max( party.Players, 1 ) : -1f, what == Lava.Burned ? max( level, 0f ) : H[seat].y, 0.3f + 0.23f * (beat % 4) );
			}
		}
		if ( !staged && TestEvents <= 0f )
			for ( int e = 0; e < Events; e++ ) { Ev[e] = lava.Event[e]; EvIs[e] = lava.EventIs[e]; }
		float newest = -100f, stomped = -100f, landed = LandAt, waved = -100f;
		for ( int e = 0; e < Events; e++ )
		{
			int what = (int)floor( Ev[e].w + 0.5f );
			if ( what == 0 || Ev[e].z <= 0f ) continue;
			newest = max( newest, Ev[e].z );
			if ( what == Lava.Stomped ) stomped = max( stomped, Ev[e].z );
			if ( what == Lava.Burned || what == Lava.BlockDown || (what == Lava.Stomped && EvIs[e].z - level < 1.5f) ) waved = max( waved, Ev[e].z );
			if ( what != Lava.BlockDown || Ev[e].z <= Was || entered ) continue;
			landed = max( landed, Ev[e].z );
			int block = (int)floor( EvIs[e].y + 0.5f );
			if ( !staged && TestEvents <= 0f && block >= 0 && block < LavaTable.Pieces ) Flash( drop.Piece[block] );
		}
		EvAt = newest; StompAt = stomped; LandAt = landed; WaveAt = waved;

		float want = TestEnd > 0f ? TestEnd : rising && party.Phase == Party.Play ? clamp( 0.55f * smoothstep( 0.25f, 0.8f, Rate ) + (alive >= 1 && alive <= 3 ? 0.15f * (4 - alive) : 0f), 0f, 1f ) : 0f;
		Heat = entered ? want : mix( Heat, want, 1f - exp( -dt * 1.5f ) );
		int mine = ViewSeat >= 0 && abs( H[view].x ) < Edge && abs( H[view].z ) < Edge ? LavaDrop.CellOf( H[view].x ) + LavaDrop.CellOf( H[view].z ) * N : -1;
		bool told = !staged && drop.Set && mine >= 0, uneasy = told && Rate > 0.01f && drop.Refuge[mine] != LavaDrop.Safe;
		Urge = 0f;
		if ( uneasy )
		{
			int to = drop.Way[mine];
			float left = drop.Leave[mine] - Now;
			if ( to >= 0 && to < Cells && to != mine && left < 4f )
			{
				Guide = new Vector4( LavaDrop.CellAt( mine % N ), LavaDrop.CellAt( mine / N ), LavaDrop.CellAt( to % N ), LavaDrop.CellAt( to / N ) );
				Urge = clamp( 1f - left / 4f, 0.3f, 1f );
			}
		}
		float peak = -1f;
		for ( int c = 0; c < Cells; c++ )
		{
			float sinks = !staged && drop.Set && TestLevel <= -50f ? drop.Dry[c] - Now : Rate > 0.01f ? (Pile[c] - level) / Rate : 1e6f;
			float closed = entered ? -100f : Pile[c] > 0.01f && Pile[c] > LevelWas && Pile[c] <= level ? Now : Fate[c].z;
			Fate[c] = new Vector4( sinks, uneasy && drop.Refuge[c] == LavaDrop.Safe && Pile[c] > level ? 1f : 0f, closed, 0f );
			if ( Pile[c] <= peak ) continue;
			peak = Pile[c]; Tower = new Vector3( LavaDrop.CellAt( c % N ), peak, LavaDrop.CellAt( c / N ) );
		}

		GlowCount = 0;
		if ( Glowing )
			for ( int e = 0; e < Events; e++ )
			{
				int what = (int)floor( Ev[e].w + 0.5f );
				float age = Now - Ev[e].z;
				bool splash = what == Lava.BlockDown && EvIs[e].z - Layer < level + 0.3f && level > 0f;
				bool burn = what == Lava.Burned, stomp = what == Lava.Stomped && level > 0f && EvIs[e].z - level < 1.5f;
				if ( (!burn && !splash && !stomp && what != Lava.BlockDown) || age < 0f || age > 0.9f || GlowCount >= Glows ) continue;
				float much = burn ? 14f : splash ? 9f : stomp ? 2.5f : level > 0f ? 2f : 0f;
				Glow[GlowCount] = new Vector4( Ev[e].x, Ground + (burn || stomp ? max( level, 0f ) + 1.2f : EvIs[e].z - Layer + 1f), Ev[e].y, burn ? 14f : splash ? 11f : 6f );
				GlowTint[GlowCount] = new Vector4( mix( Amber, Hot, 0.4f ) * (BlastLight * much * smoothstep( 0f, 0.03f, age ) * exp( -(burn ? 3.5f : 5f) * age )), 0f );
				GlowCount++;
			}
		LevelWas = level;
		Was = Now;
	}

	/// <summary>For pictures: where a ray first meets the pile as plain columns, and which way that face looks.</summary>
	public bool Cast( Vector3 eye, Vector3 rd, float reach, out float t, out Vector3 n )
	{
		t = 0f; n = Up;
		var inv = new Vector3( 1f / (abs( rd.x ) < 1e-5f ? 1e-5f : rd.x), 1f / (abs( rd.y ) < 1e-5f ? 1e-5f : rd.y), 1f / (abs( rd.z ) < 1e-5f ? 1e-5f : rd.z) );
		var a = (new Vector3( -Edge, Ground, -Edge ) - eye) * inv; var b = (new Vector3( Edge, Ground + Tower.y + 0.01f, Edge ) - eye) * inv;
		var lo = min( a, b ); var hi = max( a, b );
		float enter = max( max( lo.x, lo.y ), lo.z ), leave = min( min( hi.x, hi.y ), hi.z );
		if ( leave <= max( enter, 0f ) || enter > reach ) return false;
		float at = max( enter, 0f ) + 1e-3f;
		var p = eye + rd * at;
		int cx = LavaDrop.CellOf( p.x ), cz = LavaDrop.CellOf( p.z ), sx = rd.x > 0f ? 1 : -1, sz = rd.z > 0f ? 1 : -1;
		float nextX = ((cx + (sx > 0 ? 1 : 0)) * Cell - Edge - eye.x) * inv.x, nextZ = ((cz + (sz > 0 ? 1 : 0)) * Cell - Edge - eye.z) * inv.z, stepX = Cell * abs( inv.x ), stepZ = Cell * abs( inv.z );
		var face = enter == lo.x ? new Vector3( -sx, 0f, 0f ) : enter == lo.z ? new Vector3( 0f, 0f, -sz ) : Up;
		for ( int i = 0; i < 2 * N + 2; i++ )
		{
			if ( cx < 0 || cz < 0 || cx >= N || cz >= N || at > leave ) return false;
			float h = Pile[cx + cz * N], out2 = min( nextX, nextZ );
			if ( h > 0.01f )
			{
				if ( eye.y + rd.y * at - Ground <= h ) { t = at; n = face; return at <= reach; }
				float top = (Ground + h - eye.y) * inv.y;
				if ( rd.y < 0f && top <= out2 ) { t = top; n = Up; return top <= reach; }
			}
			if ( nextX < nextZ ) { at = nextX; nextX += stepX; cx += sx; face = new Vector3( -sx, 0f, 0f ); }
			else { at = nextZ; nextZ += stepZ; cz += sz; face = new Vector3( 0f, 0f, -sz ); }
		}
		return false;
	}

	/// <summary>Under every player, on what lies below it at height y: its shadow, smaller and darker the higher it is over it, in a ring of its seat's colour; whoever plays has the brighter ring with dashes turning round it.</summary>
	Vector3 Ringed( Vector3 col, Vector2 xz, float y )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( HIs[k].x < 0.5f || abs( y - HIs[k].z ) > 0.35f ) continue;
			var d = xz - new Vector2( H[k].x, H[k].z );
			float far = length( d );
			float air = max( H[k].y - HIs[k].z, 0f ), will = HAir[k].y, hurt = Now - HAir[k].z;
			bool high = air > 0.3f, own = k == ViewSeat, reels = hurt >= 0f && hurt < 0.45f;
			if ( far > (high || reels ? Lava.StompFar + 0.3f : 1.9f) ) continue;
			float small = 1f / (1f + 0.22f * air), line = (own ? 0.085f : 0.055f) * (reels ? 1.7f : 1f), rim = Ring + (high ? Closes * min( air / Apex, 1.5f ) : 0f), turn = atan( d.x, d.y ) / Tau;
			var tint = Seat( party, k );
			var paint = tint * (own ? 1.3f : 1.05f);
			if ( reels )
			{
				var hitter = HAir[k].w >= 0f ? Seat( party, HAir[k].w ) : Cream;
				paint = mix( White, hitter * 1.4f, step( 0.5f, fract( hurt * 13f ) ) );
				col = mix( col, hitter * 1.5f, 0.9f * Band( far - Ring - 1.7f * Ease( hurt / 0.2f ), 0.07f ) * (1f - hurt / 0.45f) );
			}
			col = mix( col, Ink, (high ? 0.8f : 0.4f) * (1f - smoothstep( 0.42f * small, 0.7f * small + 0.04f, far )) );
			col = mix( col, Ink, 0.75f * (1f - smoothstep( line, line * 1.8f, abs( far - rim ) )) );
			col = mix( col, paint, 0.96f * (1f - smoothstep( line * 0.55f, line, abs( far - rim ) )) );
			if ( high ) col = mix( col, tint * 1.2f, 0.9f * (1f - smoothstep( 0.07f, 0.11f, far )) );
			if ( high && will > 0f && HGo[k].y < 0.25f * Lava.Leap )
			{
				float reach = Lava.Reach( will ), dash = step( 0.45f, fract( turn * 28f - Now * 0.6f ) ), near = 1f - smoothstep( 0f, 0.6f * Apex, air );
				col = mix( col, Ink, (own ? 0.6f : 0.3f) * dash * (1f - smoothstep( 0.07f, 0.12f, abs( far - reach ) )) );
				col = mix( col, mix( tint, Cream, own ? 0.5f : 0.15f ) * (own ? 1.4f : 1.1f), (own ? 0.95f : 0.5f + 0.3f * near) * dash * (1f - smoothstep( 0.035f, 0.06f, abs( far - reach ) )) );
			}
			if ( !own ) continue;
			col = mix( col, Cream, 0.92f * Band( far - rim - 0.24f, 0.045f ) * step( 0.6f, fract( turn * 6f + Now * 0.2f ) ) );
		}
		return col;
	}

	/// <summary>What the bubble now in cell id draws its chances from.</summary>
	static uint Luck( Vector2 id, int layer, float now, float quick )
	{
		uint h = Random.Hash( (uint)(id.x + 96f + layer * 57), (uint)(id.y + 96f) );
		return Random.Hash( h, (uint)(now * (0.28f + 0.3f * Random.Float( h ) + quick) * (layer == 0 ? 1f : 1.6f) + 7f * Random.Float( h + 1u )) );
	}
	/// <summary>The bubble in cell id of the lava's grid (layer 0: the big ones, a pitch of BigPitch; 1: the small): where it is (x, z), how big (0: the cell is still just now), and how far through its life (it swells until Swell, then has burst); They come faster by `quick`.</summary>
	static Vector4 Bubble( Vector2 id, int layer, float now, float quick )
	{
		uint h = Random.Hash( (uint)(id.x + 96f + layer * 57), (uint)(id.y + 96f) );
		float beat = now * (0.17f + 0.2f * Random.Float( h ) + quick) * (layer == 0 ? 1f : 1.6f) + 7f * Random.Float( h + 1u );
		uint luck = Random.Hash( h, (uint)beat );
		var centre = (new Vector2( id.x, id.y ) + new Vector2( 0.22f + 0.56f * Random.Float( luck ), 0.22f + 0.56f * Random.Float( luck + 1u ) )) * (layer == 0 ? BigPitch : SmallPitch);
		float big = Random.Float( luck + 2u ), size = Random.Float( luck + 6u ) > (layer == 0 ? 0.42f : 0.24f) + 0.5f * quick ? 0f : layer == 0 ? 0.16f + 0.36f * big * big : 0.06f + 0.1f * big;
		return new Vector4( centre.x, centre.y, size, fract( beat ) );
	}
	/// <summary>The bubbles keep one unhurried pace however fast the lava rises.</summary>
	float Quick => 0f;

	/// <summary>Whether a spot of the lava lies by a block's side or at the floor's edge, where it spits most.</summary>
	bool Beside( Vector2 at )
	{
		if ( abs( at.x ) >= Edge || abs( at.y ) >= Edge ) return abs( at.x ) < Edge + 1.2f && abs( at.y ) < Edge + 1.2f;
		int x = LavaDrop.CellOf( at.x ), z = LavaDrop.CellOf( at.y );
		return Solid( x + 1, z ) || Solid( x - 1, z ) || Solid( x, z + 1 ) || Solid( x, z - 1 );
	}

	/// <summary>How high the lava's surface is thrown at a spot by the waves of what has just gone into it or struck beside it: a block (most when it lands in the lava), whoever fell in, a stomp near the surface. Each is a swell racing outward.</summary>
	float Lifted( Vector2 xz )
	{
		float lift = 0f;
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)floor( ev.w + 0.5f );
			float age = Now - ev.z;
			bool block = what == Lava.BlockDown, burn = what == Lava.Burned, stomp = what == Lava.Stomped && EvIs[e].z - Level < 1.5f;
			if ( (!block && !burn && !stomp) || age < 0f || age > 2.2f ) continue;
			float wet = block ? (EvIs[e].z - Layer < Level + 0.3f ? 1f : 0.35f) : burn ? 0.85f : 0.2f + 0.3f * EvIs[e].w;
			float far = length( xz - new Vector2( ev.x, ev.y ) ), front = (block ? 1.2f : 0.3f) + 6.5f * age;
			lift += wet * (Band( far - front, 0.4f + 0.25f * age ) + (burn ? 0.6f * Band( far - front * 0.55f, 0.3f ) + 0.4f * Band( far - front * 0.25f, 0.22f ) : 0f)) * exp( -1.6f * age );
		}
		return lift;
	}

	/// <summary>The lava where a ray meets it: the scenery's sheet as it is lit (seen), or where there is none this component's own, bright with dark plates drifting on it; on it the swell of whatever has just gone in, bubbles great and small that swell, dome up and burst in a flash and a ripple, and a white rim against whatever stands in it.</summary>
	public Vector3 Poured( Vector2 xz, Vector3 seen, bool sheet )
	{
		var col = seen * (1f + 0.3f * Heat);
		if ( !sheet )
		{
			float flow = Glowing ? Now : 0f;
			var drift = new Vector2( flow * 0.06f, flow * 0.035f );
			float swirl = Noise( xz * 0.3f + drift ), plates = Noise( xz * 1.05f + new Vector2( swirl * 2.4f, -swirl * 1.7f ) - drift * 2f ), fine = Noise( xz * 3.7f + drift * 5f );
			float vein = Band( plates - 0.5f, 0.05f ), heat = smoothstep( 0.22f, 0.62f, plates * 0.8f + fine * 0.2f );
			col = (mix( Crust * 2.2f, Molten * 1.3f, 0.3f + 0.7f * heat ) + White * (0.3f * vein)) * (0.9f + 0.3f * Heat + (Glowing ? 0.1f * sin( Now * 2.1f + swirl * 9f ) : 0f));
		}
		if ( Level <= 0f ) return col;
		if ( abs( xz.x ) < Edge + 0.4f && abs( xz.y ) < Edge + 0.4f )
		{
			int x = LavaDrop.CellOf( xz.x ), z = LavaDrop.CellOf( xz.y );
			var f = (xz - new Vector2( LavaDrop.CellAt( x ), LavaDrop.CellAt( z ) )) / (Cell * 0.5f);
			float e = 9f;
			if ( Solid( x + 1, z ) ) e = min( e, 1f - f.x );
			if ( Solid( x - 1, z ) ) e = min( e, 1f + f.x );
			if ( Solid( x, z + 1 ) ) e = min( e, 1f - f.y );
			if ( Solid( x, z - 1 ) ) e = min( e, 1f + f.y );
			float lap = Glowing ? 0.05f * sin( (xz.x + xz.y) * 3f + Now * 2.4f ) : 0f;
			col = mix( col, White * 2f, 0.95f * (1f - smoothstep( 0.07f, 0.24f + lap, e )) );
		}
		if ( Now - WaveAt < 2.3f ) col = mix( col, Glare, clamp( 1.1f * Lifted( xz ), 0f, 0.9f ) );
		if ( Sparkle )
			for ( int layer = 0; layer < 2; layer++ )
			{
				var bubble = Bubble( floor( xz / (layer == 0 ? BigPitch : SmallPitch) ), layer, Now, Quick );
				var centre = new Vector2( bubble.x, bubble.y );
				float size = bubble.z, life = bubble.w, far = length( xz - centre );
				if ( size <= 0f || far > size * 3.6f ) continue;
				if ( life < Swell )
				{
					float grown = Ease( life / Swell ), r = size * grown + 0.015f;
					col = mix( col, mix( Molten * 1.6f, Melt, grown * grown ) * (1.3f - 0.75f * smoothstep( r * 0.2f, r, far )) + Glare * (0.9f * max( 1f - length( xz - centre + new Vector2( -0.3f, -0.35f ) * r ) / (r * 0.55f), 0f )), 1f - smoothstep( r * 0.82f, r, far ) );
					col = mix( col, Crust, 0.85f * Band( far - r, 0.03f + 0.04f * size ) );
					continue;
				}
				float burst = (life - Swell) / (1f - Swell), lands = size * 0.6f + 0.5f + 0.5f * size;
				col += Glare * (1.2f * exp( -burst * 9f ) * (1f - smoothstep( size * 0.6f, size * 1.2f, far )));
				col = mix( col, Glare, 0.5f * Band( far - size * (1f + 2.2f * burst), 0.03f + 0.04f * size ) * (1f - burst) * (1f - burst) );
				if ( layer == 0 ) col = mix( col, Glare, 0.4f * Band( far - lands, 0.06f ) * smoothstep( 0.82f, 0.95f, burst ) );
			}
		return col;
	}

	/// <summary>A footprint's cell: the block's colour under a dark hatch, its outline, a frame closing on the cell's middle as the landing nears, white hot in the last third of a second.</summary>
	Vector3 Marked( Vector3 col, Vector2 xz, Vector2 f, int s, int mask )
	{
		var about = AirIs[s];
		var tone = new Vector3( AirTone[s].x, AirTone[s].y, AirTone[s].z );
		float left = about.z - Now, u = clamp( 1f - left / max( about.z - about.y, 0.1f ), 0f, 1f ), m = max( abs( f.x ), abs( f.y ) ), e = Inset( f, mask ), frame = 1f - u;
		bool hot = left < 0.33f;
		float blink = 0.5f + 0.5f * sin( Now * 38f ), hatch = step( 0.5f, fract( (xz.x + ((s & 1) == 0 ? xz.y : -xz.y)) * 1.15f + s * 0.31f ) ), passed = smoothstep( frame - 0.05f, frame, m );
		var paint = mix( tone * 0.95f, Ink, 0.78f * hatch );
		if ( hot ) paint = mix( paint, White, 0.55f + 0.45f * blink );
		col = mix( col * (1f - 0.45f * u), paint, hot ? 0.95f : mix( 0.74f, 0.95f, passed ) );
		col = mix( col, mix( tone, Cream, 0.4f ) * 1.3f, Band( m - frame, 0.055f ) * step( m, 0.97f ) );
		col = mix( col, Ink, 0.92f * (1f - smoothstep( 0.17f, 0.21f, e )) );
		return mix( col, hot ? White : tone * 1.35f, 1f - smoothstep( 0.09f, 0.12f, e ) );
	}

	/// <summary>What the lava wears at a spot: the footprint of a block falling where the pile is already under it, and the rings and shadows of whoever is over it.</summary>
	public Vector3 Afloat( Vector3 col, Vector2 xz )
	{
		if ( Level <= 0f ) return col;
		if ( abs( xz.x ) < Edge && abs( xz.y ) < Edge )
		{
			int c = LavaDrop.CellOf( xz.x ) + LavaDrop.CellOf( xz.y ) * N, s = (int)floor( In[c].x + 0.5f );
			if ( s >= 0 && Pile[c] <= Level ) col = Marked( col, xz, (xz - new Vector2( LavaDrop.CellAt( c % N ), LavaDrop.CellAt( c / N ) )) / (Cell * 0.5f), s, (int)floor( In[c].y + 0.5f ) );
		}
		return Ringed( col, xz, Level );
	}

	/// <summary>Ground that the lava will cover soon: hot red and pulsing, faster the nearer, when it has under three seconds; tinged amber when it has under six.</summary>
	Vector3 Doomed( Vector3 col, Vector2 xz, float y, float doom )
	{
		if ( y < Level - 0.05f || doom >= 2f * Ahead ) return col;
		if ( doom >= Ahead ) return mix( col, Amber, 0.16f * (2f - doom / Ahead) );
		float near = clamp( 1f - doom / Ahead, 0f, 1f ), beat = 0.5f + 0.5f * sin( Now * (5f + 11f * near) ), hatch = step( 0.5f, fract( (xz.x - xz.y) * 0.8f + Now * 0.6f ) );
		return mix( col, Flood * (0.65f + 0.55f * beat), 0.24f + 0.26f * near + 0.12f * hatch * near );
	}

	/// <summary>On ground about to go under, along every edge it shares with ground that will stay dry: the dashed line of where the lava will stand, so that the floor shows which way is up.</summary>
	Vector3 Shored( Vector3 col, Vector2 xz, int c )
	{
		int x = c % N, z = c / N;
		var f = (xz - new Vector2( LavaDrop.CellAt( x ), LavaDrop.CellAt( z ) )) / (Cell * 0.5f);
		float e = 9f;
		if ( x + 1 < N && Pile[c + 1] > Soon ) e = min( e, 1f - f.x );
		if ( x > 0 && Pile[c - 1] > Soon ) e = min( e, 1f + f.x );
		if ( z + 1 < N && Pile[c + N] > Soon ) e = min( e, 1f - f.y );
		if ( z > 0 && Pile[c - N] > Soon ) e = min( e, 1f + f.y );
		if ( e > 0.4f ) return col;
		float dash = step( 0.42f, fract( (xz.x + xz.y) * 0.85f - Now * 0.4f ) );
		col = mix( col, Ink, 0.7f * dash * (1f - smoothstep( 0.1f, 0.15f, abs( e - 0.2f ) )) );
		return mix( col, Hot * 1.3f, 0.97f * dash * (1f - smoothstep( 0.04f, 0.065f, abs( e - 0.2f ) )) );
	}

	/// <summary>From the cell whoever plays stands on to the next one on their way to a refuge, when that cell has not long left: chevrons running that way.</summary>
	Vector3 Guided( Vector3 col, Vector2 xz )
	{
		var from = new Vector2( Guide.x, Guide.y ); var way = (new Vector2( Guide.z, Guide.w ) - from).Normal;
		var d = xz - from;
		float along = dot( d, way ), across = abs( d.x * way.y - d.y * way.x );
		if ( along < 0.25f || along > 1.95f || across > 0.6f ) return col;
		float turn = fract( (along + across * 0.9f - Now * 1.7f) / 0.56f ), ends = smoothstep( 0.25f, 0.5f, along ) * (1f - smoothstep( 1.7f, 1.95f, along )) * (1f - smoothstep( 0.48f, 0.58f, across ));
		col = mix( col, Ink, 0.55f * Urge * ends * smoothstep( 0f, 0.06f, fract( turn + 0.1f ) ) * (1f - smoothstep( 0.5f, 0.58f, fract( turn + 0.1f ) )) );
		return mix( col, Cream * 1.2f, 0.95f * Urge * ends * smoothstep( 0f, 0.07f, turn ) * (1f - smoothstep( 0.3f, 0.38f, turn )) );
	}

	/// <summary>What has just happened, on the ground it happened on. A stomp: a hard-edged ring of force running out to exactly as far as it reaches and standing there a moment, white hot at first, in the colour of whoever plays when it is theirs and else by how hard it was, streaks racing out behind it, a flash under the feet, and the cracks it leaves. A jump, a landing, a block coming to rest and whoever is squashed: a thin ring thrown out over the ground, the last with the dust blown flat under it.</summary>
	Vector3 Stamped( Vector3 col, Vector2 xz, float y )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e]; var about = EvIs[e];
			int what = (int)floor( ev.w + 0.5f );
			float age = Now - ev.z;
			bool stomp = what == Lava.Stomped, block = what == Lava.BlockDown, crush = what == Lava.Squashed;
			if ( age < 0f || age > (stomp ? 2.2f : 0.45f) || (!stomp && (!Sparkle || (!block && !crush && what != Lava.Jumped && what != Lava.Landed))) ) continue;
			if ( abs( y - about.z + (block ? Layer : 0f) ) > 0.4f ) continue;
			var d = xz - new Vector2( ev.x, ev.y );
			float far = length( d ), hard = clamp( about.w, 0f, 1f ), reach = Lava.Reach( hard );
			if ( far > (stomp ? reach + 0.4f : 5f) ) continue;
			if ( !stomp )
			{
				float life = block || crush ? 0.42f : 0.26f, most = block ? 3.2f : crush ? 2.3f : what == Lava.Jumped ? 1f : 0.6f + 0.9f * hard, u = age / life;
				if ( u >= 1f ) continue;
				float front = (block ? 1.5f : 0.3f) + most * Ease( u / 0.7f ), off = abs( far - front ), fade = (1f - u) * (1f - u);
				if ( crush ) col = mix( col, Dusty * 1.5f, 0.6f * fade * step( far, front ) * (0.5f + 0.5f * Noise( xz * 3.1f + new Vector2( ev.z * 5f, 0f ) )) );
				col = mix( col, Ink, 0.55f * fade * (1f - smoothstep( 0.06f, 0.13f, off )) );
				col = mix( col, block || crush ? mix( Dusty, Cream, 0.6f ) * 1.5f : Cream * 1.3f, 0.95f * fade * (1f - smoothstep( 0.03f, 0.06f, off )) );
				continue;
			}
			float spoke = Noise( new Vector2( atan( d.x, d.y ) * (4f + 5f * hard), ev.z * 7f ) );
			if ( Sparkle )
			{
				float crack = smoothstep( 0.6f, 0.68f, spoke ) * (1f - smoothstep( 0.2f * reach, reach * (0.35f + 0.5f * spoke), far )) * step( 0.1f, far );
				col = mix( col, Ink, 0.8f * crack * (1f - smoothstep( 1.4f, 2.2f, age )) );
			}
			if ( age > 0.6f ) continue;
			bool mine = (int)floor( about.x + 0.5f ) == ViewSeat;
			var force = mine ? Seat( party, about.x ) * 1.4f : Force( hard ) * 1.35f;
			float t = age / 0.6f, wave = reach * Ease( age / 0.16f ), wide = 0.11f + 0.07f * hard, gap = abs( far - wave ), behind = step( far, wave ), left = (1f - t) * (1f - t);
			col = mix( col, mix( force, White, 0.6f ), clamp( (0.14f * left + 0.75f * (1f - smoothstep( 0.03f, 0.1f, age ))) * behind, 0f, 0.9f ) );
			if ( Sparkle && age < 0.32f ) col = mix( col, force, 0.75f * smoothstep( 0.42f, 0.5f, Noise( new Vector2( atan( d.x, d.y ) * 11f, ev.z * 3f ) ) ) * behind * Band( far - wave + 0.5f, 0.38f ) * (1f - age / 0.32f) );
			col = mix( col, Ink, 0.9f * (1f - t * t) * (1f - smoothstep( wide * 1.5f, wide * 1.9f, gap )) );
			col = mix( col, force, (1f - t * t * t) * (1f - smoothstep( wide * 0.75f, wide, gap )) );
			col = mix( col, White * 1.3f, (1f - smoothstep( 0.1f, 0.28f, age )) * (1f - smoothstep( wide * 0.35f, wide * 0.55f, gap )) );
		}
		return col;
	}

	/// <summary>On a side: the white line where the lava stands on it with its heat above, the dashed line where it will stand, and the stretch between them reddened.</summary>
	Vector3 Sided( Vector3 col, Vector3 p, float y, float wide )
	{
		float run = p.x + p.z, above = y - Level - (Level > 0.02f && Now - WaveAt < 2.3f ? 0.32f * Lifted( new Vector2( p.x, p.z ) ) : 0f);
		if ( Rate > 0.01f && Soon > max( Level, 0f ) + 0.2f )
		{
			float e = y - Soon, thin = max( 0.06f, wide * 1.9f ), dash = step( 0.42f, fract( run * 0.85f - Now * 0.4f ) );
			if ( above > 0f && e < 0f ) col = mix( col, Flood, 0.2f + 0.08f * sin( Now * 6f ) );
			col = mix( col, Ink, 0.7f * dash * (1f - smoothstep( thin * 1.7f, thin * 2.5f, abs( e ) )) );
			col = mix( col, mix( Hot, Cream, 0.5f ) * 1.5f, 0.97f * dash * (1f - smoothstep( thin * 0.7f, thin, abs( e ) )) );
		}
		if ( Level <= 0.02f ) return col;
		float core = max( 0.07f, wide * 2.2f );
		if ( above < -0.15f || above > 0.75f ) return col;
		col = mix( col, Molten * 1.2f, 0.6f * (1f - smoothstep( core, 0.7f, above )) );
		return mix( col, White, 1f - smoothstep( core * 0.8f, core * 1.15f, above ) );
	}

	Vector3 Lighted( Vector3 p, Vector3 n, Vector3 albedo )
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

	/// <summary>The alarm: the room's lamps gone red, each sweeping round, the whole room beating with them.</summary>
	Vector3 Alarmed( Vector3 p, Vector3 n, Vector3 albedo )
	{
		float age = Now - RoseAt, fade = 1f - smoothstep( AlarmSeconds - 0.8f, AlarmSeconds, age ), beat = 0.5f + 0.5f * sin( age * Tau * 2f );
		var col = albedo * Warn * (0.12f * beat * fade);
		for ( int i = 0; i < Loop.Rolled( Lamps ); i++ )
		{
			var delta = LampFrom( i, Ground ) - p;
			float flat = length( new Vector2( delta.x, delta.z ) ), turn = age * 5f + i * 1.9f;
			float lobe = abs( (delta.x * cos( turn ) + delta.z * sin( turn )) / max( flat, 0.01f ) );
			col += albedo * Warn * (0.75f * fade * pow( lobe, 8f ) * (0.3f + 0.7f * max( dot( n, delta.Normal ), 0f )) / (1f + dot( delta, delta ) * 0.006f));
		}
		return col;
	}

	/// <summary>A top the lava is about to close over: it creeps in from the cell's edges under a white rim, bubbling along it.</summary>
	Vector3 Swallowed( Vector3 col, Vector2 xz, Vector2 f, float y )
	{
		float creep = clamp( 1f - (y - Level) / 0.16f, 0f, 1f ), m = max( abs( f.x ), abs( f.y ) ), edge = 1.02f - creep * 1.05f + 0.07f * (Noise( xz * 2.6f + new Vector2( Now * 0.7f, 0f ) ) - 0.5f);
		col = mix( col, mix( Melt * 0.7f, Glare * 0.8f, smoothstep( 0.55f, 0.9f, Noise( xz * 1.7f + new Vector2( 0f, Now * 0.3f ) ) ) ), smoothstep( edge - 0.03f, edge + 0.02f, m ) );
		col = mix( col, Glare, 0.95f * Band( m - edge, 0.045f ) * step( 0.02f, creep ) );
		if ( Sparkle ) col += Glare * (0.9f * step( 0.72f, Noise( xz * 8f + new Vector2( Now * 1.9f, -Now * 1.3f ) ) ) * Band( m - edge - 0.1f, 0.09f ) * creep);
		return col;
	}

	/// <summary>Beside a block that has just come to rest, on the ground it rests on: the dust blown out from under it along its whole edge, under a pale line running outward.</summary>
	Vector3 Thudded( Vector3 col, Vector2 xz, Vector2 f, int c, float y )
	{
		float e = 9f, age = 9f;
		for ( int side = 0; side < 4; side++ )
		{
			int x = c % N + (side == 0 ? 1 : side == 1 ? -1 : 0), z = c / N + (side == 2 ? 1 : side == 3 ? -1 : 0);
			if ( !LavaDrop.Inside( x, z ) ) continue;
			float since = Now - Fresh[x + z * N].x, gap = side == 0 ? 1f - f.x : side == 1 ? 1f + f.x : side == 2 ? 1f - f.y : 1f + f.y;
			if ( since < 0f || since > 0.5f || abs( Pile[x + z * N] - Layer - y ) > 0.3f || gap >= e ) continue;
			e = gap; age = since;
		}
		if ( e > 8f ) return col;
		float blown = 0.15f + 1.2f * Ease( age / 0.24f ), fade = 1f - age / 0.5f;
		col = mix( col, Dusty * 1.5f, 0.75f * fade * (1f - smoothstep( blown * 0.5f, blown, e )) * (0.45f + 0.55f * Noise( xz * 3.4f + new Vector2( 0f, age * 4f ) )) );
		return mix( col, Cream * 1.3f, 0.9f * fade * fade * (1f - smoothstep( 0.04f, 0.09f, abs( e - blown ) )) );
	}

	/// <summary>What a top wears at a spot, y above the floor: the red of ground about to go under, a falling block's footprint, a landed block's flash, a stomp, and the players' rings and shadows.</summary>
	Vector3 Topped( Vector3 col, Vector2 xz, float y )
	{
		float sinks = Rate > 0.01f ? (y - Level) / Rate : 1e6f;
		if ( abs( xz.x ) >= Edge || abs( xz.y ) >= Edge ) return Doomed( col, xz, y, sinks );
		int c = LavaDrop.CellOf( xz.x ) + LavaDrop.CellOf( xz.y ) * N, s = (int)floor( In[c].x + 0.5f );
		bool lid = abs( y - Pile[c] ) < 0.3f;
		var f = (xz - new Vector2( LavaDrop.CellAt( c % N ), LavaDrop.CellAt( c / N ) )) / (Cell * 0.5f);
		col = Doomed( col, xz, y, lid ? Fate[c].x : sinks );
		if ( lid && Level > 0f && y - Level < 0.16f ) col = Swallowed( col, xz, f, y );
		if ( lid && Fate[c].y > 0.5f ) col = mix( col, Cream * 1.15f, (0.3f + 0.2f * sin( Now * 3.2f )) * Band( max( abs( f.x ), abs( f.y ) ) - 0.8f, 0.07f ) );
		if ( lid && Rate > 0.01f && y <= Soon ) col = Shored( col, xz, c );
		if ( lid && Urge > 0f ) col = Guided( col, xz );
		if ( s >= 0 && lid ) col = Marked( col, xz, f, s, (int)floor( In[c].y + 0.5f ) );
		float fresh = Now - Fresh[c].x;
		if ( Sparkle && lid && Now - LandAt < 0.5f && fresh > 0.6f ) col = Thudded( col, xz, f, c, y );
		if ( Glowing && lid && fresh < 0.6f ) col += Tone( (int)floor( Fresh[c].y + 0.5f ) ) * (1.2f * exp( -fresh * 7f ));
		if ( Now - StompAt < 2.3f || (Sparkle && Now - EvAt < 0.5f) ) col = Stamped( col, xz, y );
		return Ringed( col, xz, y );
	}

	/// <summary>What the bare floor wears at a spot, laid over what is seen down through its grating there, so that a footprint or a ring is whole and not only on the bars.</summary>
	public Vector3 Beneath( Vector3 col, Vector2 xz ) => mix( col, Topped( col, xz, 0f ), Through );

	/// <summary>What lies on the storey's surfaces, for PileFx's pass: the lava's light from below, the lights of what has just happened, the alarm, the last tower's light; on a side the lava's line and the line to come; on a top what Topped lays. p: the surface's place, n: its normal, wide: a pixel's width there.</summary>
	public Vector3 Grounded( Vector3 col, Vector3 p, Vector3 n, Vector3 albedo, float wide )
	{
		float y = p.y - Ground;
		if ( y < -LavaLamps.Pit - 0.5f || y > 16f || !Basin( p.x, p.z, 4f ) ) return col;
		bool top = n.y > 0.6f;
		var xz = new Vector2( p.x, p.z );
		if ( Glowing )
		{
			float above = y - Level;
			if ( Risen > 0.01f && above > -0.3f )
			{
				float warm = exp( -max( above, 0f ) / GlowReach ) * Risen, flick = 0.7f + 0.6f * Noise( new Vector2( (p.x + p.z) * 0.6f, Now * 2.6f ) );
				col += (albedo * 0.85f + 0.03f) * Molten * (GlowPower * warm * flick * (top ? 0.2f : 0.55f + 0.45f * max( -n.y, 0f )) * (1f + 0.8f * Heat));
			}
			if ( GlowCount > 0 ) col += Lighted( p, n, albedo );
			if ( Lamped && Now - RoseAt < AlarmSeconds ) col += Alarmed( p, n, albedo );
			if ( Lamped && Heat > 0.05f )
			{
				float off = length( xz - new Vector2( Tower.x, Tower.z ) ) / 3.4f;
				if ( off < 1f && y > Tower.y - 4f ) col += albedo * Cream * (1.1f * Heat * (1f - off * off) * (top ? 1f : 0.45f));
			}
		}
		if ( !top ) return n.y > -0.5f && Basin( p.x, p.z, 0.6f ) ? Sided( col, p, y, wide ) : col;
		return Basin( p.x, p.z, 0f ) && y > -0.2f ? Topped( col, xz, y ) : col;
	}

	/// <summary>The air over the lava wavering with its heat.</summary>
	Vector3 Wavered( Vector3 col, Vector2 uv, Vector3 p )
	{
		float above = p.y - Ground - Level;
		if ( above < 0.05f || above > 4f || !Basin( p.x, p.z, 0f ) ) return col;
		float much = (1f - above / 4f) * (0.55f + 0.45f * min( Rate * 2f + Heat, 1f ));
		return Scene.Color.Sample( uv + new Vector2( sin( p.y * 8f - Now * 7f + p.x * 2.3f ) * 0.0032f * much, 0f ) ).Rgb;
	}

	/// <summary>The lava's light hanging in the air just over it.</summary>
	Vector3 Hazed( Vector3 eye, Vector3 rd, float reach )
	{
		if ( rd.y > -0.02f ) return Vector3.Zero;
		float top = (Ground + max( Level, 0f ) + HazeTop - eye.y) / rd.y, low = min( (Ground + max( Level, 0f ) - eye.y) / rd.y, reach );
		if ( low <= top ) return Vector3.Zero;
		var mid = eye + rd * ((max( top, 0f ) + low) * 0.5f);
		if ( !Basin( mid.x, mid.z, 0.5f ) ) return Vector3.Zero;
		return Molten * (min( 0.035f * (low - max( top, 0f )), 0.2f ) * Risen * (0.6f + 0.7f * Heat));
	}

	/// <summary>Embers and sparks rising through the room, thickest just over the lava: more of them, and higher, as it rises faster and the room heats; a block that lands shakes them and knocks more loose.</summary>
	Vector3 Embers( Vector3 eye, Vector3 rd, float reach )
	{
		if ( abs( rd.z ) < 1e-3f ) return Vector3.Zero;
		float shook = Now - LandAt, knock = shook < 0.9f ? exp( -shook * 3f ) : 0f;
		float much = clamp( 0.6f + 0.5f * Heat + 0.6f * knock, 0f, 2f ) * Sparks, low = max( Level, 0f ), top = low + 3.5f + 5f * much;
		float jolt = shook < 0.6f ? 0.25f * sin( shook * 42f ) * exp( -shook * 7f ) : 0f;
		var col = Vector3.Zero;
		for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
		{
			float z = -11f + 4.4f * j, t = (z - eye.z) / rd.z;
			if ( t <= 0f || t > reach ) continue;
			var hit = eye + rd * t;
			float y = hit.y - Ground;
			if ( y < low || y > top || hit.x < LavaLamps.West || hit.x > LavaLamps.East ) continue;
			float fast = 1.1f + 0.35f * j + 0.8f * much, up = (y - low) / (top - low);
			var g = new Vector2( (hit.x + jolt) * 0.8f + j * 3.7f, (y - Now * fast) * 0.55f );
			var id = floor( g );
			uint h = Random.Hash( (uint)(id.x + 96f + j * 31), (uint)(id.y + 65536f) );
			if ( Random.Float( h ) > (0.16f + 0.42f * (1f - up) * (1f - up)) * much ) continue;
			var centre = id + new Vector2( 0.3f + 0.4f * Random.Float( h + 1u ) + 0.12f * sin( Now * 2.3f + Random.Float( h + 2u ) * 40f ), 0.3f + 0.4f * Random.Float( h + 3u ) );
			float far = length( (g - centre) / new Vector2( 0.8f, 0.55f ) ), size = 0.04f + 0.065f * Random.Float( h + 4u );
			col += mix( Glare * 0.6f, Amber, up ) * (2f * (1f - smoothstep( size * 0.4f, size, far )) * (1f - up) * (0.6f + 0.4f * sin( Now * 9f + Random.Float( h + 5u ) * 30f )));
		}
		return col;
	}

	/// <summary>What the bubbles throw as they burst: a few glowing drops that arc and fall back; by a block's side or the floor's edge often a gout, a little fountain with more of them.</summary>
	Vector3 Spat( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		if ( rd.y > -1e-3f ) return col;
		float t = (Ground + Level - eye.y) / rd.y;
		var hit = new Vector2( eye.x + rd.x * t, eye.z + rd.z * t );
		if ( !Basin( hit.x, hit.y, 1.5f ) ) return col;
		var home = floor( hit / BigPitch );
		for ( int n = 0; n < Loop.Rolled( 6 ); n++ )
		{
			var id = home + new Vector2( n % 3 - 1, n / 3 );
			var bubble = Bubble( id, 0, Now, Quick );
			var centre = new Vector2( bubble.x, bubble.y );
			float size = bubble.z, life = bubble.w;
			if ( size <= 0f || life < Swell || !Basin( centre.x, centre.y, 0f ) || High( centre ) > Level ) continue;
			float u = (life - Swell) / (1f - Swell);
			uint luck = Luck( id, 0, Now, Quick );
			bool gout = Random.Float( luck + 3u ) < (Beside( centre ) ? 0.5f : 0.14f);
			var foot = new Vector3( centre.x, Ground + Level, centre.y );
			int drops = gout ? 7 : 4;
			for ( int j = 0; j < 7; j++ )
			{
				if ( j >= drops ) break;
				float turn = Tau * (j + Random.Float( luck + 4u )) / drops, peak = (gout ? 1.1f : 0.3f) + (gout ? 1.1f : 0.55f) * Random.Float( luck + 5u + (uint)j ), far = size * 0.6f + (0.5f + 0.5f * size + (gout ? 0.5f : 0f)) * u;
				col = mix( col, mix( Glare, Melt, u ), Speck( eye, rd, foot + new Vector3( sin( turn ) * far, 4f * peak * u * (1f - u), cos( turn ) * far ), (gout ? 0.085f : 0.06f) * (1f - 0.4f * u), depth ) );
			}
			if ( !gout ) continue;
			var jet = Near( eye, rd, foot, foot + Up * (1.7f * sin( Pi * min( u * 1.3f, 1f ) ) + 0.05f) );
			if ( jet.y < depth + 0.1f ) col = mix( col, mix( Glare, Melt, jet.z ), (1f - smoothstep( 0.05f, 0.12f * (1f - 0.6f * jet.z) + 0.051f, jet.x )) * (1f - jet.z * jet.z) );
		}
		return col;
	}

	/// <summary>A block that has just landed in the lava: sheets of it thrown up along the whole of the block's outline, ragged at the top, and gone in under a second.</summary>
	Vector3 Splashed( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		for ( int w = 0; w < Wets; w++ )
		{
			var piece = Wet[w];
			float age = Now - WetIs[w].x;
			if ( age < 0f || age > 0.85f || WetIs[w].y < 0.5f ) continue;
			var mid = Middle( piece );
			var hub = new Vector3( mid.x, Ground + Level + 1f, mid.y ) - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 30f ) continue;
			int shape = Shape( piece );
			float a = age / 0.85f, most = 3.2f * a * (1f - a) * (1.6f + 1.4f * WetIs[w].z), foot = Ground + Level;
			for ( int i = 0; i < 4; i++ )
			{
				var step = LavaDrop.Step( shape, i );
				var at = new Vector2( LavaDrop.CellAt( piece.x + step.x ), LavaDrop.CellAt( piece.z + step.y ) );
				int mask = 0;
				for ( int j = 0; j < 4; j++ )
				{
					var d = LavaDrop.Step( shape, j ) - step;
					if ( d.y == 0f && abs( d.x ) == 1f ) mask |= d.x > 0f ? 1 : 2;
					if ( d.x == 0f && abs( d.y ) == 1f ) mask |= d.y > 0f ? 4 : 8;
				}
				for ( int side = 0; side < 4; side++ )
				{
					if ( ((mask >> side) & 1) != 0 ) continue;
					bool faces = side < 2;
					float wall = (faces ? at.x : at.y) + ((side & 1) == 0 ? 1f : -1f) * (Cell * 0.5f + 0.3f * a), run = faces ? rd.x : rd.z;
					if ( abs( run ) < 1e-3f ) continue;
					float t = (wall - (faces ? eye.x : eye.z)) / run;
					if ( t <= 0f || t > depth + 0.1f ) continue;
					var hit = eye + rd * t;
					float along = faces ? hit.z : hit.x, up = hit.y - foot;
					if ( abs( along - (faces ? at.y : at.x) ) > Cell * 0.5f || up < 0f ) continue;
					float crest = most * (0.5f + 0.75f * Noise( new Vector2( along * 2.3f + side * 7f, WetIs[w].x * 5f + age * 3f ) ));
					if ( up > crest ) continue;
					col = mix( col, mix( Melt, Glare, smoothstep( 0.5f, 1f, up / max( crest, 0.01f ) ) ) * (1f - 0.5f * a), 0.92f * (1f - a * a) );
				}
			}
		}
		return col;
	}

	/// <summary>The last hiss of a top the lava has just closed over: a puff of steam off it.</summary>
	Vector3 Hissed( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		if ( rd.y > -1e-3f ) return col;
		float t = (Ground + Level - eye.y) / rd.y;
		var hit = new Vector2( eye.x + rd.x * t, eye.z + rd.z * t );
		if ( abs( hit.x ) >= Edge || abs( hit.y ) >= Edge ) return col;
		int x = LavaDrop.CellOf( hit.x ), z = LavaDrop.CellOf( hit.y );
		for ( int n = 0; n < 2; n++ )
		{
			if ( z + n >= N ) break;
			float age = Now - Fate[x + (z + n) * N].z;
			if ( age < 0f || age > 1f ) continue;
			var puff = Soft( eye, rd, new Vector3( LavaDrop.CellAt( x ), Ground + Level + 0.25f + 1.3f * age, LavaDrop.CellAt( z + n ) ), 0.6f + 0.9f * age );
			if ( puff.y < depth + 0.3f ) col = mix( col, Steam + col * 0.2f, clamp( 0.7f * puff.x * (1f - age), 0f, 0.6f ) );
		}
		return col;
	}

	/// <summary>A block in the air: a thin dashed line from each of its cells down to what that cell will land on, and where the pile hides its footprint, the footprint's outline shown through.</summary>
	Vector3 Falls( Vector3 col, Vector3 eye, Vector3 rd, float depth, float pixel )
	{
		for ( int s = 0; s < Loop.Rolled( Airs ); s++ )
		{
			if ( s >= AirCount ) break;
			var piece = Air[s]; var about = AirIs[s];
			var tone = new Vector3( AirTone[s].x, AirTone[s].y, AirTone[s].z );
			float rest = AirMid[s].y, under = max( about.w, rest + 0.1f );
			if ( Near( eye, rd, new Vector3( AirMid[s].x, Ground + rest, AirMid[s].z ), new Vector3( AirMid[s].x, Ground + under, AirMid[s].z ) ).x > 5.8f ) continue;
			if ( rd.y < -1e-3f )
			{
				float t = (Ground + rest + 0.03f - eye.y) / rd.y;
				var hit = eye + rd * t;
				if ( t > depth + 0.25f && abs( hit.x ) < Edge && abs( hit.z ) < Edge )
				{
					int c = LavaDrop.CellOf( hit.x ) + LavaDrop.CellOf( hit.z ) * N;
					if ( (int)floor( In[c].x + 0.5f ) == s )
					{
						var f = (new Vector2( hit.x, hit.z ) - new Vector2( LavaDrop.CellAt( c % N ), LavaDrop.CellAt( c / N ) )) / (Cell * 0.5f);
						float e = Inset( f, (int)floor( In[c].y + 0.5f ) ), dash = step( 0.4f, fract( (hit.x + hit.z) * 1.4f + Now ) );
						col = mix( col, about.z - Now < 0.33f ? White : tone * 1.3f, 0.12f + 0.75f * dash * (1f - smoothstep( 0.1f, 0.14f, e )) );
					}
				}
			}
			if ( (int)floor( about.x + 0.5f ) != LavaDrop.Falling ) continue;
			for ( int i = 0; i < 4; i++ )
			{
				int c = Under( piece, i );
				if ( c < 0 || under - Pile[c] < 0.3f ) continue;
				var at = new Vector2( LavaDrop.CellAt( c % N ), LavaDrop.CellAt( c / N ) );
				var cord = Near( eye, rd, new Vector3( at.x, Ground + Pile[c], at.y ), new Vector3( at.x, Ground + under, at.y ) );
				if ( cord.y > depth ) continue;
				float thin = max( 0.022f, cord.y * pixel * 1.1f ), q = cord.x / thin;
				col = mix( col, tone * 1.25f, 0.6f * exp( -q * q ) * step( 0.4f, fract( cord.z * (under - Pile[c]) * 1.4f + Now * 2f ) ) );
			}
		}
		return col;
	}

	/// <summary>What a player itself shows in the air: a thin line from its feet down to what lies below it, the streak of whoever has been knocked, and for whoever plays an arrow at their feet the way they steer, and their line and ring shown through whatever hides them.</summary>
	Vector3 Bodies( Vector3 col, Vector3 eye, Vector3 rd, float depth, float pixel )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( HIs[k].x < 0.5f ) continue;
			var h = H[k];
			float under = HIs[k].z;
			bool own = k == ViewSeat;
			var feet = new Vector3( h.x, Ground + h.y, h.z );
			var hub = feet - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 14f + (h.y - under) * (h.y - under) ) continue;
			var tint = Seat( party, k );
			if ( h.y - under > 0.3f )
			{
				var cord = Near( eye, rd, new Vector3( h.x, Ground + under, h.z ), feet );
				bool hidden = cord.y >= depth + 0.05f;
				if ( !hidden || own )
				{
					float thin = max( 0.024f, cord.y * pixel * (own ? 1.7f : 1.15f) ), q = cord.x / thin, dots = hidden ? 0.6f * step( 0.5f, fract( cord.z * (h.y - under) * 4f ) ) : 1f;
					col = mix( col, mix( tint, Cream, 0.3f ) * 1.25f, clamp( exp( -q * q ) * (own ? 0.95f : 0.75f) * dots, 0f, 0.95f ) );
				}
			}
			float push = length( Stick );
			if ( own && push > 0.2f && rd.y < -1e-3f )
			{
				float t = (feet.y + 0.04f - eye.y) / rd.y;
				var d = new Vector2( eye.x + rd.x * t - h.x, eye.z + rd.z * t - h.z ); var way = Stick / push;
				float along = dot( d, way ) - Ring - 0.14f, across = abs( d.x * way.y - d.y * way.x ), head = along > 0f && along < 0.5f ? 0.36f * (1f - along / 0.5f) : -1f, seen = t < depth + 0.3f ? 1f : 0.5f;
				col = mix( col, Ink, 0.85f * seen * (1f - smoothstep( head + 0.03f, head + 0.07f, across )) * step( -0.06f, along ) * step( along, 0.58f ) );
				col = mix( col, Cream * 1.15f, seen * (1f - smoothstep( head - 0.02f, head, across )) );
			}
			if ( own && rd.y < -1e-3f )
			{
				float t = (Ground + under + 0.02f - eye.y) / rd.y;
				var d = new Vector2( eye.x + rd.x * t - h.x, eye.z + rd.z * t - h.z );
				if ( t > depth + 0.3f && length( d ) < Ring + 0.3f )
					col = mix( col, mix( tint, Cream, 0.4f ) * 1.2f, 0.7f * (1f - smoothstep( 0.05f, 0.09f, abs( length( d ) - Ring ) )) * step( 0.45f, fract( atan( d.x, d.y ) * 8f / Tau + Now * 0.3f ) ) );
			}
			if ( Lick[k].w > 0.5f && Level > 0f )
			{
				var root = new Vector3( Lick[k].x, Ground + Level, Lick[k].y );
				var along = Lick[k].z < 1.5f ? new Vector3( 0f, 0f, 1f ) : new Vector3( 1f, 0f, 0f );
				if ( Glowing )
				{
					var warm = Soft( eye, rd, root + Up * 0.3f, 1.1f );
					if ( warm.y < depth + 0.4f ) col += Molten * (0.45f * warm.x * warm.x * (0.7f + 0.3f * sin( Now * 11f + k )));
				}
				if ( Sparkle )
					for ( int j = 0; j < 3; j++ )
					{
						var from = root + along * ((j - 1f) * 0.42f);
						var lick = Near( eye, rd, from, from + along * (0.1f * sin( Now * 9f + j )) + Up * (0.35f + 0.75f * Noise( new Vector2( Now * 5f + j * 3.1f, k * 7f ) )) );
						if ( lick.y > depth + 0.1f ) continue;
						col = mix( col, mix( Glare, mix( Melt, Warn * 1.3f, lick.z ), smoothstep( 0f, 0.6f, lick.z ) ), (1f - smoothstep( 0.04f, 0.13f * (1f - 0.75f * lick.z) + 0.041f, lick.x )) * (1f - lick.z * lick.z) );
					}
			}
			var v = new Vector3( HGo[k].x, HGo[k].y, HGo[k].z );
			int doing = (int)floor( HIs[k].y + 0.5f );
			float over = h.y - Level;
			if ( Level > 0.02f && under <= Level + 0.01f && over > 0f && over < Singe && doing != Lava.Standing )
			{
				float close = 1f - over / Singe;
				var foot = new Vector3( h.x, Ground + Level, h.z );
				if ( Glowing )
				{
					var warm = Soft( eye, rd, foot + Up * 0.2f, 0.7f + 0.5f * close );
					if ( warm.y < depth + 0.4f ) col += Melt * (0.5f * close * warm.x * warm.x);
				}
				if ( Sparkle )
					for ( int j = 0; j < 5; j++ )
					{
						float u = fract( Now * (1.9f + 0.3f * j) + j * 0.37f + k * 0.21f ), turn = j * 2.4f + k + floor( Now * (1.9f + 0.3f * j) + j * 0.37f ) * 1.7f;
						col = mix( col, mix( Glare, Melt, u ), close * Speck( eye, rd, foot + new Vector3( sin( turn ) * 0.38f, u * (over + 0.7f), cos( turn ) * 0.38f ), 0.085f * (1f - 0.6f * u), depth ) );
					}
			}
			if ( !Sparkle ) continue;
			var side = normalize( cross( rd, Up ) ) * 0.24f;
			if ( doing == Lava.Reeling && v.Length > 1.5f )
			{
				var hitter = HAir[k].w >= 0f ? Seat( party, HAir[k].w ) : Cream;
				for ( int j = 0; j < 3; j++ )
				{
					var from = feet + Up * (0.35f + 0.55f * j);
					var trail = Near( eye, rd, from, from - v * (0.16f + 0.07f * ((j + k) % 3)) );
					if ( trail.y < depth + 0.3f ) col = mix( col, mix( hitter, White, j == 1 ? 0.55f : 0.2f ) * 1.35f, 0.92f * (1f - trail.z) * (1f - smoothstep( 0.05f, 0.2f * (1f - trail.z) + 0.055f, trail.x )) );
				}
				continue;
			}
			float rush = doing == Lava.Jumping ? smoothstep( 0.3f, 0.75f, v.y / Lava.Leap ) : doing == Lava.Dropping ? smoothstep( 0.45f, 0.85f, -v.y / Lava.FallMost ) : 0f;
			if ( rush <= 0f ) continue;
			for ( int j = 0; j < 2; j++ )
			{
				var from = feet + Up * (v.y > 0f ? 0.25f : 1.5f) + side * (j * 2f - 1f);
				var trail = Near( eye, rd, from, from - v * (v.y > 0f ? 0.14f : 0.1f) );
				if ( trail.y < depth + 0.3f ) col = mix( col, mix( tint, White, 0.45f ) * 1.3f, 0.8f * rush * (1f - trail.z) * (1f - smoothstep( 0.035f, 0.1f * (1f - trail.z) + 0.04f, trail.x )) );
			}
		}
		return col;
	}

	/// <summary>What has just happened, in the air: the dust of a jump, a landing and a pull-up, a grab's chalk, a stomp's ring of dust, the star where someone is knocked, the flash, fire, smoke and sparks of whoever falls in, the comic star and blown dust of whoever is squashed, the ring of dust and the splash of a block that lands.</summary>
	Vector3 Bursts( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)floor( ev.w + 0.5f );
			float age = Now - ev.z;
			if ( what == 0 || what == Lava.Rose || age < 0f || age > (what == Lava.Burned ? 1.6f : what == Lava.BlockDown || what == Lava.Squashed ? 0.9f : what == Lava.Stomped ? 0.7f : 0.45f) ) continue;
			var about = EvIs[e];
			var from = new Vector3( ev.x, Ground + about.z, ev.y );
			var hub = from + Up * 1.2f - eye;
			float pass = dot( hub, rd ), hard = clamp( about.w, 0f, 1f );
			float room = what == Lava.Burned ? 10.5f : what == Lava.BlockDown ? 5.8f : what == Lava.Squashed ? 4.6f : what == Lava.Stomped ? Lava.Reach( hard ) + 1.2f : 2.5f;
			if ( pass < 0f || dot( hub, hub ) - pass * pass > room * room ) continue;
			var tint = Seat( party, about.x );
			uint id = ((uint)e + (uint)(ev.z * 31f)) * 32u;
			if ( what == Lava.Burned )
			{
				float big = (int)floor( about.x + 0.5f ) == ViewSeat ? 1.35f : 1f;
				if ( Glowing && age < 0.5f )
				{
					var flash = Soft( eye, rd, from + Up * 0.6f, (0.8f + 2.8f * Ease( age / 0.12f )) * big );
					if ( flash.y < depth + 0.8f ) col += mix( Amber, White, 0.55f ) * (1.7f * flash.x * flash.x * exp( -age * 7f ));
				}
				if ( !Sparkle ) continue;
				if ( age < 0.6f )
				{
					var ball = Soft( eye, rd, from + Up * (0.5f + 1.6f * age), (0.9f + 1.5f * Ease( age / 0.2f )) * big );
					if ( ball.y < depth + 0.8f ) col = mix( col, mix( Melt, Glare, ball.x * ball.x ), clamp( 1.8f * ball.x * (1f - age / 0.6f), 0f, 0.95f ) );
				}
				if ( age < 1.4f )
				{
					float tall = 6.2f * big * Ease( age / 0.2f ) * (1f - smoothstep( 0.8f, 1.4f, age ));
					var cord = Near( eye, rd, from, from + Up * max( tall, 0.05f ) );
					if ( cord.y < depth + 0.3f )
					{
						float lick = Noise( new Vector2( cord.z * 5f - Now * 9f, ev.z * 3f + cord.y ) ), off = cord.x / max( (1.25f - 0.9f * cord.z) * (0.7f + 0.6f * lick), 1e-3f );
						col = mix( col, mix( Glare, mix( Melt, Warn * 1.25f, cord.z ), smoothstep( 0.1f, 0.7f, off + 0.5f * cord.z ) ), clamp( (1f - smoothstep( 0.5f, 1f, off )) * (1f - cord.z * cord.z) * 1.2f, 0f, 0.96f ) );
					}
				}
				if ( age < 1.1f )
					for ( int j = 0; j < Loop.Rolled( 30 ); j++ )
					{
						bool inner = j >= 18;
						float turn = Tau * (inner ? (j - 18) / 12f + 0.04f : j / 18f) + ev.z, wide = inner ? 0.35f : 0.75f;
						var at = Flung( from, new Vector3( sin( turn ) * wide, 1f, cos( turn ) * wide ).Normal, ((inner ? 9f : 7f) + 2.5f * Random.Float( Random.Hash( id + (uint)j, 61u ) )) * (0.5f + 0.5f * big), 0.9f, 15f, age );
						if ( at.y < from.y ) continue;
						col = mix( col, mix( Glare, Melt, smoothstep( 0.2f, 0.9f, age ) ), Speck( eye, rd, at, (inner ? 0.19f : 0.23f) * big * (1f - 0.35f * age), depth ) );
					}
				for ( int j = 0; j < 4; j++ )
				{
					var puff = Soft( eye, rd, from + new Vector3( 0.5f * age * sin( j * 2.1f + ev.z ), 2f + 0.9f * j + (2.6f + 0.8f * j) * age, 0f ), 0.8f + 1.2f * age + 0.2f * j );
					if ( puff.y < depth + 0.3f ) col = mix( col, Soot + col * 0.12f, clamp( 1.1f * puff.x * smoothstep( 0.1f, 0.4f, age ) * (1f - age / 1.6f), 0f, 0.86f ) );
				}
				if ( age < 1.2f )
					for ( int j = 0; j < 3; j++ )
					{
						float turn = j * 2.094f + ev.z, far = 0.6f + 1.6f * age;
						var puff = Soft( eye, rd, from + new Vector3( sin( turn ) * far, 0.25f + 0.5f * age, cos( turn ) * far ), 0.45f + 0.8f * age );
						if ( puff.y < depth + 0.3f ) col = mix( col, Steam + col * 0.2f, clamp( 0.6f * puff.x * (1f - age / 1.2f), 0f, 0.55f ) );
					}
				if ( age > 1f ) continue;
				for ( int j = 0; j < Loop.Rolled( 12 ); j++ )
				{
					uint h = Random.Hash( id + (uint)j, 29u );
					var at = Flung( from + Up * 0.3f, (Random.Direction( h ) * 0.7f + Up).Normal, 5f + 4f * Random.Float( h + 1u ), 2.4f, 7f, age );
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					col = mix( col, mix( (j & 1) == 1 && about.y >= 0f ? Seat( party, about.y ) : tint, White, 0.3f * (1f - age) ) * 1.6f, clamp( 1.6f * Star( Facing( eye, rd, at ) / (0.3f * (1f - age) + 0.03f) ), 0f, 1f ) );
				}
				continue;
			}
			if ( what == Lava.BlockDown )
			{
				bool splash = about.z - Layer < Level + 0.3f && Level > 0f;
				from = new Vector3( from.x, Ground + (splash ? Level : about.z - Layer), from.z );
				if ( splash && Glowing && age < 0.35f )
				{
					var flash = Soft( eye, rd, from, 1.4f + 3f * Ease( age / 0.12f ) );
					if ( flash.y < depth + 0.5f ) col += mix( Amber, White, 0.4f ) * (1.2f * flash.x * flash.x * exp( -age * 9f ));
				}
				if ( !Sparkle || age > 0.9f ) continue;
				for ( int j = 0; j < Loop.Rolled( 8 ); j++ )
				{
					float turn = j * 0.7854f + ev.z * 3f, far = 1.4f + 2f * Ease( age / 0.5f );
					var puff = Soft( eye, rd, from + new Vector3( sin( turn ) * far, 0.2f + 0.5f * age, cos( turn ) * far ), 0.4f + 0.8f * age );
					if ( puff.y < depth + 0.3f ) col = mix( col, splash ? Steam + col * 0.2f : Dusty + col * 0.3f, clamp( 0.65f * puff.x * (1f - age / 0.9f), 0f, 0.55f ) );
				}
				if ( !splash ) continue;
				for ( int j = 0; j < Loop.Rolled( 16 ); j++ )
				{
					uint h = Random.Hash( id + (uint)j, 43u );
					var at = Flung( from + new Vector3( 1.6f * sin( j * 0.3927f ), 0f, 1.6f * cos( j * 0.3927f ) ), (Random.Direction( h ) * 0.6f + new Vector3( sin( j * 0.3927f ), 1.6f, cos( j * 0.3927f ) )).Normal, 6f + 4f * Random.Float( h + 1u ), 1.6f, 14f, age );
					if ( at.y < from.y ) continue;
					col = mix( col, mix( Glare, Melt, age / 0.9f ), Speck( eye, rd, at, 0.12f * (1f - 0.4f * age), depth ) );
				}
				continue;
			}
			if ( !Sparkle ) continue;
			if ( what == Lava.Squashed )
			{
				if ( age > 0.9f ) continue;
				for ( int j = 0; j < 4; j++ )
				{
					float turn = j * 1.5708f + 0.6f, far = 0.8f + 2.3f * Ease( age / 0.5f );
					var puff = Soft( eye, rd, from + new Vector3( sin( turn ) * far, 0.2f + 0.3f * age, cos( turn ) * far ), 0.38f + 0.65f * age );
					if ( puff.y < depth + 0.3f ) col = mix( col, Dusty + col * 0.3f, clamp( 0.75f * puff.x * (1f - age / 0.9f), 0f, 0.62f ) );
				}
				if ( age > 0.4f || dot( from - eye, rd ) > depth + 2.5f ) continue;
				var q = Facing( eye, rd, from + Up * 0.6f ) / ((0.55f + 0.95f * Ease( age / 0.08f )) * (1f - smoothstep( 0.3f, 0.4f, age )) + 0.01f);
				float far2 = length( q ), spike = 0.55f + 0.45f * abs( fract( atan( q.y, q.x ) * 6f / Tau + ev.z * 3f ) * 2f - 1f );
				if ( far2 > spike * 1.12f ) continue;
				col = far2 > spike ? Ink : far2 > spike * 0.5f ? Dusty * 1.3f : Cream * 1.4f;
				continue;
			}
			if ( what == Lava.Stomped )
			{
				if ( age > 0.7f ) continue;
				var force = (int)floor( about.x + 0.5f ) == ViewSeat ? mix( tint, White, 0.35f ) * 1.4f : mix( Force( hard ), White, 0.3f ) * 1.3f;
				if ( age < 0.14f )
				{
					var flash = Soft( eye, rd, from + Up * 0.3f, 0.5f + (0.8f + 1.2f * hard) * Ease( age / 0.05f ) );
					if ( flash.y < depth + 0.6f ) col += force * ((0.9f + 1.1f * hard) * flash.x * flash.x * (1f - age / 0.14f));
				}
				float reach = Lava.Reach( hard ) * Ease( age / 0.2f );
				for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
				{
					float turn = j * 1.0472f + ev.z * 5f;
					var puff = Soft( eye, rd, from + new Vector3( sin( turn ) * reach, 0.15f + 0.4f * age, cos( turn ) * reach ), 0.25f + (0.5f + 0.5f * hard) * age );
					if ( puff.y < depth + 0.2f ) col = mix( col, Dusty * 1.3f + col * 0.25f, clamp( (0.5f + 0.4f * hard) * puff.x * (1f - age / 0.7f), 0f, 0.7f ) );
				}
				if ( age < 0.55f )
					for ( int j = 0; j < Loop.Rolled( 8 ); j++ )
					{
						uint h = Random.Hash( id + (uint)j, 71u );
						float turn = Tau * (j + Random.Float( h )) / 8f;
						var at = Flung( from + Up * 0.08f, new Vector3( sin( turn ) * 0.8f, 1f, cos( turn ) * 0.8f ).Normal, (3.5f + 5f * hard) * (0.6f + 0.7f * Random.Float( h + 1u )), 1.2f, 18f, age );
						if ( at.y < from.y ) continue;
						col = mix( col, j % 3 == 0 ? Ink : mix( force, White, 0.3f ), Speck( eye, rd, at, (0.11f + 0.06f * hard) * (1f - age), depth ) );
					}
				if ( Level <= 0f || about.z - Level > 1.5f ) continue;
				for ( int j = 0; j < 5; j++ )
				{
					float turn = j * 1.2566f + ev.z * 3f, u = age / 0.7f, far = 1.3f + 0.5f * u;
					var over = new Vector2( ev.x + sin( turn ) * far, ev.y + cos( turn ) * far );
					if ( High( over ) > Level ) continue;
					col = mix( col, mix( Glare, Melt, u ), Speck( eye, rd, new Vector3( over.x, Ground + Level + 4f * (0.4f + 0.3f * hard) * u * (1f - u), over.y ), 0.07f, depth ) );
				}
				continue;
			}
			if ( what == Lava.Knocked )
			{
				var at = from + Up * 0.9f;
				if ( age > 0.3f || dot( at - eye, rd ) > depth + 0.8f ) continue;
				var q = Facing( eye, rd, at ) / ((0.5f + 0.6f * hard) * (0.45f + 0.55f * Ease( age / 0.07f )) * (1f - smoothstep( 0.2f, 0.3f, age )) + 0.01f);
				float wide = length( q ), point = 0.5f + 0.5f * abs( fract( atan( q.y, q.x ) * 7f / Tau + ev.z * 3f ) * 2f - 1f );
				if ( wide > point * 1.14f ) continue;
				col = wide > point ? Ink : wide > point * 0.5f ? (about.y >= 0f ? Seat( party, about.y ) : Cream) * 1.45f : White;
				continue;
			}
			if ( age > 0.45f ) continue;
			bool grab = what == Lava.Grabbed;
			float much = what == Lava.Landed ? 0.5f + 0.7f * hard : grab ? 0.55f : 0.8f, spent = age / 0.45f;
			for ( int j = 0; j < 4; j++ )
			{
				float turn = j * 1.5708f + ev.z * 4f, wide = grab ? 0.15f + 0.3f * spent : (0.2f + 0.95f * Ease( age / 0.18f )) * much;
				var puff = Soft( eye, rd, from + new Vector3( sin( turn ) * wide, grab ? 0.05f + 0.5f * age : 0.1f + 0.35f * age, cos( turn ) * wide ), (0.2f + 0.55f * Ease( age / 0.25f )) * (0.6f + 0.5f * much) );
				if ( puff.y < depth + 0.2f ) col = mix( col, (grab ? Chalk : Dusty * 1.35f) + col * 0.15f, clamp( 0.85f * puff.x * much * (1f - spent), 0f, 0.8f ) );
			}
			if ( what == Lava.Jumped && age < 0.2f )
				for ( int j = 0; j < 3; j++ )
				{
					var foot = from + new Vector3( sin( j * 2.1f + ev.z * 9f ) * 0.32f, 0.05f + 5f * age, cos( j * 2.1f + ev.z * 9f ) * 0.32f );
					var streak = Near( eye, rd, foot, foot + Up * (0.55f * (1f - age / 0.2f) + 0.02f) );
					if ( streak.y < depth + 0.2f ) col = mix( col, mix( tint, White, 0.6f ) * 1.3f, 0.85f * (1f - age / 0.2f) * (1f - smoothstep( 0.02f, 0.05f, streak.x )) );
				}
			if ( !grab ) continue;
			for ( int j = 0; j < 4; j++ )
			{
				uint h = Random.Hash( id + (uint)j, 83u );
				col = mix( col, Chalk, Speck( eye, rd, Flung( from, (Random.Direction( h ) * 0.8f + Up * 0.6f).Normal, 1.6f + 1.6f * Random.Float( h + 1u ), 1.5f, 14f, age ), 0.06f * (1f - 0.6f * spent), depth ) );
			}
		}
		return col;
	}

	/// <summary>The alarm's lamps themselves and its horn: red, each with a streak sweeping round it.</summary>
	Vector3 Beacons( Vector3 eye, Vector3 rd, float depth )
	{
		float age = Now - RoseAt, fade = 1f - smoothstep( AlarmSeconds - 0.8f, AlarmSeconds, age ), beat = 0.6f + 0.4f * sin( age * Tau * 2f );
		var col = Vector3.Zero;
		for ( int i = 0; i < Loop.Rolled( Lamps + 1 ); i++ )
		{
			var lamp = i < Lamps ? LampFrom( i, Ground ) : new Vector3( LavaLamps.HornX, Ground + LavaLamps.HornY, LavaLamps.HornZ );
			if ( dot( lamp - eye, rd ) > depth + 0.6f ) continue;
			var q = Facing( eye, rd, lamp );
			if ( abs( q.x ) > 3f || abs( q.y ) > 3f ) continue;
			float turn = age * 5f + i * 1.9f, core = max( 1f - dot( q, q ) / 0.5f, 0f );
			var way = new Vector2( cos( turn ), sin( turn ) );
			col += Warn * (fade * beat * (1.6f * core * core * core + 0.8f * Band( q.x * way.y - q.y * way.x, 0.05f ) * max( 1f - abs( dot( q, way ) ) / 2.6f, 0f )));
		}
		return col;
	}

	/// <summary>The light the last tower stands in, in the air over it.</summary>
	Vector3 Shaft( Vector3 eye, Vector3 rd, float depth )
	{
		var foot = new Vector3( Tower.x, Ground + Tower.y, Tower.z );
		var cord = Near( eye, rd, foot, foot + Up * 10f );
		if ( cord.x > 1.7f || cord.y > depth ) return Vector3.Zero;
		return Cream * (BeamHaze * 7f * Heat * (1f - cord.x * cord.x / 2.89f) * (1f - 0.7f * cord.z));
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
		var inv = new Vector3( 1f / (abs( rd.x ) < 1e-5f ? 1e-5f : rd.x), 1f / (abs( rd.y ) < 1e-5f ? 1e-5f : rd.y), 1f / (abs( rd.z ) < 1e-5f ? 1e-5f : rd.z) );
		var a = (new Vector3( LavaLamps.West - 1f, Ground - LavaLamps.Pit, LavaLamps.North - 1f ) - eye) * inv; var b = (new Vector3( LavaLamps.East + 1f, Ground + Room, LavaLamps.South + 1f ) - eye) * inv;
		var lo = min( a, b ); var hi = max( a, b );
		float enter = max( max( lo.x, lo.y ), lo.z ), leave = min( min( hi.x, hi.y ), hi.z );
		if ( leave > max( enter, 0f ) && enter < depth )
		{
			if ( Level > 0.001f && rd.y < -1e-3f )
			{
				float t = (Ground + Level - eye.y) / rd.y;
				if ( t > 0f && t < depth && Basin( eye.x + rd.x * t, eye.z + rd.z * t, 0f ) ) depth = t;
			}
			bool warm = Risen > 0.01f;
			if ( Sparkle && Level > 0f && !sky ) col = Wavered( col, px.Uv, eye + rd * depth );
			if ( Glowing && warm ) col += Hazed( eye, rd, depth );
			if ( AirCount > 0 ) col = Falls( col, eye, rd, depth, pixel );
			col = Bodies( col, eye, rd, depth, pixel );
			if ( Sparkle && warm ) col += Embers( eye, rd, depth );
			if ( Sparkle && Level > 0f )
			{
				col = Spat( col, eye, rd, depth );
				if ( Now - LandAt < 0.9f ) col = Splashed( col, eye, rd, depth );
				col = Hissed( col, eye, rd, depth );
			}
			if ( Now - EvAt < 1.7f ) col = Bursts( col, eye, rd, depth );
			if ( Glowing && Lamped && Now - RoseAt < AlarmSeconds ) col += Beacons( eye, rd, depth );
			if ( Beamy && Heat > 0.05f ) col += Shaft( eye, rd, depth );
		}
		if ( Glowing && Heat > 0.01f ) col = mix( col, col * new Vector3( 1.22f, 0.86f, 0.58f ) + new Vector3( 0.05f, 0.014f, 0f ), 0.65f * Heat );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}

/// <summary>
/// What the effects of the floor that is lava paint on its surfaces, and the lava itself. LavaFx keeps the tables and
/// draws what is in the air after everything else; this pass lays LavaFx.Grounded on the storey's surfaces and
/// LavaFx.Poured and Afloat wherever the lava is nearer than they are: after the storey's lamps, so that what it paints keeps
/// its colour, and before the players' marks, so that nothing of it lies over them. Its name is what puts it there:
/// within one Order the passes run by name, after PartyLights and before Revelers. It always draws.
/// </summary>
[Title( "Pile effects" ), Category( "Party" ), Icon( "flare" ), Order( 93 )]
public sealed class PileFx : GpuComponent
{
	static readonly Vector3 Sun = new Vector3( 0.35f, 0.8f, 0.5f );

	[Local] public bool Live;

	protected override bool ShouldDraw() => Live;

	protected override void OnUpdate()
	{
		var fx = Scene.First<LavaFx>();
		Live = fx.IsValid() && fx.Live;
	}

	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		var fx = Scene.First<LavaFx>();
		if ( !Live || !fx.IsValid() || !fx.Live ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		bool solid = px.Depth < 1e29f;
		float depth = solid ? px.Depth * Isl.Inch : 1e6f, pixel = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y;
		var col = px.Color.Rgb;
		var albedo = Vector3.Zero; var n = Vector3.Zero;
		var seen = eye + rd * depth;
		solid = solid && LavaFx.Basin( seen.x, seen.z, 4f ) && seen.y > fx.Ground - LavaLamps.Pit - 0.5f && seen.y < fx.Ground + 16f;
		if ( solid )
		{
			var surface = Scene.Albedo.Sample( px.Uv );
			var normal = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
			solid = surface.a >= 0.5f && normal.Length > 0.5f;
			albedo = surface.Rgb; n = normal.Normal;
		}
		if ( fx.Blocky )
		{
			float t; Vector3 face;
			if ( fx.Cast( eye, rd, depth, out t, out face ) )
			{
				depth = t; n = face; solid = true;
				albedo = LavaFx.Tone( (int)floor( (eye.y + rd.y * t - fx.Ground - 0.02f) / LavaFx.Layer ) % LavaTable.Kinds ) * 0.8f;
				col = albedo * (0.16f + 0.5f * max( dot( n, Sun.Normal ), 0f ));
			}
		}
		bool down = rd.y < -1e-3f, poured = false;
		float floored = down ? (fx.Ground - eye.y) / rd.y : -1f;
		var on = new Vector2( eye.x + rd.x * floored, eye.z + rd.z * floored );
		bool under = floored > 0f && depth > floored + 0.08f && abs( on.x ) < LavaFx.Edge && abs( on.y ) < LavaFx.Edge && fx.Pile[LavaDrop.CellOf( on.x ) + LavaDrop.CellOf( on.y ) * LavaTable.N] < 0.01f;
		if ( down && fx.Level > -LavaLamps.Pit )
		{
			float t = (fx.Ground + fx.Level - eye.y) / rd.y;
			var hit = new Vector2( eye.x + rd.x * t, eye.z + rd.z * t );
			poured = t > 0f && t < depth + 0.035f && LavaFx.Basin( hit.x, hit.y, 0f );
			if ( poured ) col = fx.Afloat( fx.Poured( hit, col, solid && t > depth - 0.035f ), hit );
		}
		if ( solid && !poured ) col = fx.Grounded( col, eye + rd * depth, n, albedo, depth * pixel );
		if ( under ) col = fx.Beneath( col, on );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
