using static Sandbox.Gpu.Glsl;

/// <summary>
/// The floor is lava: blocks fall and pile up (LavaDrop), and once enough are down the lava rises, slowly and then
/// faster. Whoever falls into it, or is under a block when it lands, is out, and stays out: the last one standing
/// wins. A player walks as everywhere, jumps with the action, and jumping at a block's edge grabs it and pulls up;
/// landing from a jump or a drop sends a ring of knockback out from the feet, harder from higher. A body is a disc
/// standing on the pile's height in each cell: cells more than a step above its feet are walls, a wall whose top is
/// within reach of its hands is a ledge. A jump is long and high: it clears two layers, and its hands reach a third. When the
/// round's time is up whoever stands highest wins. This component moves every body here; Party copies Body() and
/// Going(). The cells are LavaTable (tools/lava-table.mjs).
/// </summary>
[Title( "Lava" ), Category( "Party" ), Icon( "local_fire_department" ), Order( 35 )]
public sealed class Lava : GpuComponent
{
	public const int Events = 16;
	public const int Standing = 0, Jumping = 1, Dropping = 2, Hanging = 3, Climbing = 4, Reeling = 5, Gone = 6;
	public const int Jumped = 1, Landed = 2, Stomped = 3, Knocked = 4, Grabbed = 5, Climbed = 6, Burned = 7, Squashed = 8, Rose = 9, BlockDown = 10;
	public const int BubbleVoice = 16;
	/// <summary>Sounds: metres from the camera within which one in the world is whole (Sfx.Carries), metres from whoever plays within which a block is loud, seconds between their footsteps, the least fall a landing is heard for, and how long before the lava's last surge its roar starts.</summary>
	public const float Whole = Sfx.Carries * 0.05f * Isl.Inch, Hears = 8f, StepEvery = 0.3f, TapFrom = 0.15f, RoarAhead = 1.5f;
	public const float Radius = Party.Reach, Foot = 0.22f, Tall = 1.5f, StepUp = 0.3f;
	public const float Grip = 13f, Halt = 16f, AirGrip = 9f, AirDrift = 3.5f, Leap = 9.4f, Lift = 15f, Drop = 19f, FallMost = 16f, Heavy = 30f, HeavyDrop = 38f;
	public const float Coyote = 0.13f, Early = 0.16f, Rejump = 0.32f;
	/// <summary>At the keys: letting the action go CutAfter seconds or more into a jump ends its rise this fast (a tap clears one layer, a held jump two), and the body turns to the stick this fast (radians a second).</summary>
	public const float Cut = 46f, CutAfter = 0.07f, Turn = 30f;
	/// <summary>Seconds the bodies stand still for whoever is at the keys: their stomp connecting (more the harder), being knocked, being nudged by a block, going out, and one they knocked going out.</summary>
	public const float StopStomp = 0.05f, StopHard = 0.07f, StopKnocked = 0.09f, StopNudged = 0.05f, StopOut = 0.14f, StopCredit = 0.1f, Stopped = 0.04f;
	public const float GrabReach = 1.55f, GrabPush = 0.3f, GrabSpeed = 2f, GrabAgain = 0.25f, HangSeconds = 0.07f, ClimbLeast = 0.19f, ClimbLayer = 0.14f, ClimbIn = 0.15f;
	public const float StompNear = 1.9f, StompFar = 3f, StompLevel = 0.9f, StompFrom = 1.2f, StompSpan = 5f, StompFades = 0.5f;
	public const float KnockLeast = 3f, KnockMore = 10f, KnockMine = 0.85f, PopLeast = 2.5f, PopMore = 4.5f, ReelLeast = 0.15f, ReelMore = 0.55f, ReelGrip = 4f, Spared = 0.5f, Credit = 4f, CreditUnder = 1.5f;
	public const float Shoulder = 0.5f, ShoulderMine = 0.65f, NudgeSpeed = 4f, NudgeReel = 0.3f, CrushEarly = 0.05f;
	public const int StartBlocks = 12;
	public const float StartBy = 0.27f, Warned = 2.5f, RateFirst = 0.12f, RateLast = 0.45f, Surge = 5f, SurgeRate = 1f, Deep = 0.1f, DeepMine = 0.25f, Tie = 0.3f;

	/// <summary>Start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>The bots do nothing.</summary>
	[Property] public bool TestStill { get; set; }
	/// <summary>A made-up pile stands in for the dropper's: 1 three staircases (steps of one layer along z = 0, of two along z = 6, of three along z = -6), 2 a tower three layers high with a step of one on its west and of two on its east, 3 an island four metres square and one layer high in the middle, 4 the bare floor.</summary>
	[Property] public int TestPile { get; set; }
	/// <summary>Every seat starts in a ring about the middle, on whatever stands there.</summary>
	[Property] public bool TestGather { get; set; }
	/// <summary>Seat 0 starts here (both 0: at its own spot).</summary>
	[Property] public float TestAtX { get; set; }
	[Property] public float TestAtZ { get; set; }
	/// <summary>Seat 0 pushes its stick this way whatever its keys or its bot say (both 0: as they say).</summary>
	[Property] public float TestWishX { get; set; }
	[Property] public float TestWishZ { get; set; }
	/// <summary>Seat 0 presses its action every this many seconds (0: only as it asks).</summary>
	[Property] public float TestJump { get; set; }
	/// <summary>Each of those presses is held this long (0: a tap of a tenth of a second).</summary>
	[Property] public float TestHeld { get; set; }
	/// <summary>Seat 0 is played as a beginner at the keys plays: one of the eight ways the keys push held for this many seconds, then another, a jump at each change and half way through (0: off).</summary>
	[Property] public float TestKeys { get; set; }
	/// <summary>The lava stands this high from the start (0: it comes as the round has it) and rises this fast.</summary>
	[Property] public float TestLevel { get; set; }
	[Property] public float TestRate { get; set; }
	/// <summary>Seat 0 lands a stomp where it stands this many seconds into the round (0: never), this hard (0..1; 0: as a plain jump's).</summary>
	[Property] public float TestStomp { get; set; }
	[Property] public float TestHard { get; set; }
	/// <summary>With TestPile: a square block comes to rest this many seconds into the round (0: never) with its corner on this cell.</summary>
	[Property] public float TestBlock { get; set; }
	[Property] public int TestBlockX { get; set; } = 5;
	[Property] public int TestBlockZ { get; set; } = 5;

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public bool Ended;            // the round's ending has been sent
	[Local] public bool Broke;            // the storey has begun to break
	[Local] public float BrokeAt;         // Clock it did
	[Local] public bool Rising;           // the lava has begun to rise
	[Local] public float RoseAt;          // Clock it began
	[Local] public float Level;           // how high the lava stands above the floor (metres; below 0: it has not come yet)
	[Local] public float Rate;            // how fast it is rising just now (metres a second)
	[Local] public int EventNext;
	[Local] public float RoseElapsed;     // the round's second the lava began to rise; before it has, the second by which it will at the latest
	[Local] public float Span;            // seconds from then to the round's end
	[Local] public int Tested;            // the tests that have been staged, one bit each
	[Local] public float Bubble;          // the bubbling's volume
	[Local] public bool Piled;            // the dropper is there and has begun its round
	[Local] public float Freeze;          // seconds the bodies still stand still (a hit's stop)
	[Local] public Vector4 Kick;          // what last struck whoever is at the keys, for the camera: the way it threw them times how hard 0..1 (x, y, z), Clock
	[Local] public float Away;            // what a rival's sound is raised by, for how far off the camera stands
	[Local] public bool Surged;           // the roar of the last seconds has been played
	[Local] public bool Alone;            // the last one standing has had their fanfare
	[Local] public float HopAt;           // Clock a rival's jump was last heard
	[Local] public float KillAt;          // Clock the sting for one put out by whoever plays last sounded
	[Buffer( Party.Max )] public Vector4[] Hopper;   // x, the height of its feet above the storey's floor, z, heading (radians, 0 = +z)
	[Buffer( Party.Max )] public Vector4[] HopperGo; // velocity x, y, z, how fast it is turning
	[Buffer( Party.Max )] public Vector4[] Act;      // what it is doing (Standing .. Gone), Clock it began that, the height it left the ground at, how far through a climb it is 0..1 (Gone: 1 = squashed, 0 = burned)
	[Buffer( Party.Max )] public Vector4[] Ledge;    // while hanging or climbing: the ledge's edge x, its height, z, the way the wall faces (radians)
	[Buffer( Party.Max )] public Vector4[] Stomp;    // Clock of its last landing, how hard that was 0..1, Clock it was last knocked, the seat that did (-1: none)
	[Buffer( Events )] public Vector4[] Event;       // x, z, Clock (0: none), what happened (Jumped ..)
	[Buffer( Events )] public Vector4[] EventIs;     // the seat (-1: none), the other seat (Knocked: who stomped; Burned, Squashed: who knocked it there a moment before) or the block (BlockDown) (-1: none), its height above the floor, how hard 0..1
	[Buffer( Party.Max )] public Vector4[] Hand;     // 1 while its action was held, Clock of its last press that is still owed a jump (-10: none), Clock it last walked off an edge (-10: none), Clock from which it may grab a ledge again
	[Buffer( Party.Max )] public Vector4[] Air;      // 1 while its feet are off the ground, the highest they have been since they left it, Clock they left it, seconds its reeling lasts
	[Buffer( Party.Max )] public Vector4[] Pull;     // while hanging or climbing: the height its feet were at when it grabbed, seconds the pull-up takes, x and z it hangs at
	[Buffer( Party.Max )] public Vector4[] Wall;     // the wall that last stopped it face on: the way out of it x, z, its top's height, Clock
	[Buffer( Party.Max )] public Vector4[] Tally;    // its jumps, its grabs, seats its stomps have knocked, times it has been knocked
	[Buffer( Party.Max )] public float[] Most;       // the highest it has stood this round
	[Buffer( LavaTable.Pieces )] public int[] Seen;  // what has been done about a block: 1 = whoever was under it has been dealt with, 2 = its coming to rest has been told
	[Buffer( LavaTable.Cells )] public int[] Mock;   // TestPile's layers in a cell (x + z * N)

	public static Vector2 SpawnAt( int k )
	{
		float turn = 6.2831853f * k / Party.Max + 0.3927f;
		return new Vector2( sin( turn ), cos( turn ) ) * 6.5f;
	}
	/// <summary>How high the lava stands `since` seconds after it began to rise, in a round that had `span` seconds to go then: under the floor for Warned seconds, then slowly, then faster, and in the last Surge seconds faster still.</summary>
	public static float Stood( float since, float span )
	{
		float whole = max( span, 1f ), u = clamp( since / whole, 0f, 1f ), late = clamp( (since - (whole - Surge)) / Surge, 0f, 1f );
		return RateFirst * (since - Warned) + (RateLast - RateFirst) * whole * u * u * u * u * 0.25f + SurgeRate * Surge * late * late * late / 3f;
	}
	/// <summary>How fast it rises then.</summary>
	public static float Climbs( float since, float span )
	{
		float whole = max( span, 1f ), u = clamp( since / whole, 0f, 1f ), late = clamp( (since - (whole - Surge)) / Surge, 0f, 1f );
		return RateFirst + (RateLast - RateFirst) * u * u * u + SurgeRate * late * late;
	}
	/// <summary>How high the lava will stand `ahead` seconds from now, by the round's own schedule; before it has begun to rise, as if it began at the latest second it may.</summary>
	public float Later( float ahead )
	{
		if ( TestLevel > 0f ) return Level + Rate * ahead;
		float since = Elapsed + ahead - RoseElapsed;
		return Rising || since >= 0f ? Stood( since, Span ) : Level;
	}
	/// <summary>How far a stomp's ring reaches from the lander's feet, by how hard it was (0..1).</summary>
	public static float Reach( float hard ) => StompNear + (StompFar - StompNear) * clamp( hard, 0f, 1f );
	/// <summary>What Party keeps as the seat's place: x, the storey's floor plus its height, z, heading.</summary>
	public Vector4 Body( int seat ) => new Vector4( Hopper[seat].x, Party.Level( Party.Lava ) + Hopper[seat].y, Hopper[seat].z, Hopper[seat].w );
	public Vector4 Going( int seat ) => new Vector4( HopperGo[seat].x, HopperGo[seat].y, HopperGo[seat].z, 0f );
	/// <summary>The layers TestPile lays in a cell.</summary>
	public static int Laid( int pile, int x, int z )
	{
		if ( pile == 1 ) return x < 3 || x > 8 ? 0 : z == 5 || z == 6 ? x - 2 : z == 8 || z == 9 ? 2 * ((x - 1) / 2) : z == 2 || z == 3 ? 3 * (x / 3) : 0;
		if ( pile == 2 ) return z < 5 || z > 6 ? 0 : x == 5 || x == 6 ? 3 : x == 4 ? 1 : x == 7 ? 2 : 0;
		if ( pile == 3 ) return x >= 5 && x <= 6 && z >= 5 && z <= 6 ? 1 : 0;
		return 0;
	}
	/// <summary>How high the pile the bodies stand on is in a cell (metres; outside the floor: 0): the dropper's, or TestPile's.</summary>
	public float Tops( LavaDrop drop, int x, int z )
	{
		if ( !LavaDrop.Inside( x, z ) ) return 0f;
		return (TestPile != 0 ? Mock[x + z * LavaTable.N] : Piled ? drop.Top[x + z * LavaTable.N] : 0) * LavaTable.Layer;
	}
	public float Top( LavaDrop drop, Vector2 at )
	{
		float half = LavaTable.N * LavaTable.Cell * 0.5f;
		if ( abs( at.x ) >= half || abs( at.y ) >= half ) return 0f;
		return Tops( drop, LavaDrop.CellOf( at.x ), LavaDrop.CellOf( at.y ) );
	}
	/// <summary>Whether a block of this shape with its corner on (px, pz) has a cell on (x, z).</summary>
	[Rolled]
	public static bool Covers( int px, int pz, int shape, int x, int z )
	{
		for ( int c = 0; c < 4; c++ )
		{
			var step = LavaDrop.Step( shape, c );
			if ( px + (int)step.x == x && pz + (int)step.y == z ) return true;
		}
		return false;
	}

	static Vector2 Capped( Vector2 v, float most ) { float far = length( v ); return far > most ? v * (most / max( far, 1e-5f )) : v; }
	static float Turned( float from, float to, float most )
	{
		float d = to - from;
		d -= 6.2832f * floor( (d + 3.1416f) / 6.2832f );
		return from + clamp( d, -most, most );
	}
	static float Faced( float facing, Vector2 go, Vector2 want, float h, bool keys ) => keys && length( want ) > 0.2f ? Turned( facing, atan( want.x, want.y ), Turn * h ) : length( go ) > 0.6f ? Turned( facing, atan( go.x, go.y ), 14f * h ) : length( want ) > 0.2f ? Turned( facing, atan( want.x, want.y ), 14f * h ) : facing;
	/// <summary>The bodies stand still for a moment: the longest asked for counts.</summary>
	void Stops( float seconds ) { Freeze = max( Freeze, seconds ); }
	bool In( Party party, int k ) => k < party.Players && party.State[k] == Party.Alive && (int)Act[k].x != Gone;
	/// <summary>How deep in the lava a seat's feet may be before it burns.</summary>
	float Depth( Party party, int k ) => party.Bot[k] == 0 ? DeepMine : Deep;
	Vector3 World( Party party, Vector4 at ) => new Vector3( at.x, party.Ground + at.y, at.z );
	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	/// <summary>A sound of seat k's: whole and dry for whoever plays (`mine`), in the world and lower for a rival (`theirs`, 0: not at all), as loud however far off the camera stands.</summary>
	void Says( Party party, int k, int sound, Vector4 at, float mine, float theirs, float pitch )
	{
		if ( party.Bot[k] == 0 ) Sfx.Flat( sound, mine, pitch );
		else if ( theirs > 0f ) Sfx.At( sound, World( party, at ), theirs * Away, pitch );
	}
	/// <summary>What a sound in the world at a spot of the lava's storey is raised by: for how far off the camera stands, and less the further it is from whoever plays (a block coming down beside them is the loud one).</summary>
	[Rolled]
	public static float Carry( Party party, Vector3 at )
	{
		var camera = Scene.First<PartyCamera>();
		float near = 0f;
		for ( int k = 0; k < party.Players; k++ )
			if ( party.Bot[k] == 0 && party.State[k] == Party.Alive ) near = max( near, 1f - length( new Vector2( party.At[k].x - at.x, party.At[k].z - at.z ) ) / Hears );
		return (camera.IsValid() ? clamp( camera.Distance / Whole, 1f, 6f ) : 3f) * mix( 0.45f, 1f, clamp( near, 0f, 1f ) );
	}

	[Rolled]
	void Begin( Party party, LavaDrop drop )
	{
		Round++; Set = true; Elapsed = TestElapsed; Ended = false; Broke = false; BrokeAt = 0f; Rising = false; RoseAt = 0f; Level = -1f; Rate = 0f; EventNext = 0;
		RoseElapsed = StartBy * party.RoundSeconds; Span = party.RoundSeconds - RoseElapsed; Tested = 0; Bubble = 0f; Freeze = 0f; Kick = Vector4.Zero;
		Surged = false; Alone = false; HopAt = -10f; KillAt = -10f;
		for ( int i = 0; i < LavaTable.Cells; i++ ) Mock[i] = Laid( TestPile, i % LavaTable.N, i / LavaTable.N );
		for ( int i = 0; i < LavaTable.Pieces; i++ ) Seen[i] = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var at = SpawnAt( k );
			float turn = 6.2831853f * k / Party.Max;
			if ( TestGather ) at = new Vector2( sin( turn ), cos( turn ) ) * 1.3f;
			if ( k == 0 && (TestAtX != 0f || TestAtZ != 0f) ) at = new Vector2( TestAtX, TestAtZ );
			float y = Under( drop, at, 99f );
			Hopper[k] = new Vector4( at.x, y, at.y, TestGather ? turn : atan( -at.x, -at.y ) );
			HopperGo[k] = Vector4.Zero; Act[k] = new Vector4( Standing, 0f, y, 0f ); Ledge[k] = Vector4.Zero; Stomp[k] = new Vector4( -10f, 0f, -10f, -1f );
			Hand[k] = new Vector4( 0f, -10f, -10f, 0f ); Air[k] = new Vector4( 0f, y, 0f, 0f ); Pull[k] = Vector4.Zero; Wall[k] = Vector4.Zero; Tally[k] = Vector4.Zero; Most[k] = y;
		}
		for ( int i = 0; i < Events; i++ ) { Event[i] = Vector4.Zero; EventIs[i] = Vector4.Zero; }
	}

	void Told( int what, Vector4 at, int seat, float other, float hard, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.z, now, what );
		EventIs[slot] = new Vector4( seat, other, at.y, clamp( hard, 0f, 1f ) );
	}

	/// <summary>A test's beginner at the keys: one of the eight ways held, then another, and a jump now and then.</summary>
	Vector4 Keys()
	{
		float turn = floor( Elapsed / TestKeys ), into = Elapsed - turn * TestKeys;
		float way = 0.7853982f * (Random.Hash( (uint)turn, (uint)(Round * 31 + 5) ) & 7u);
		bool jumps = into < 0.1f || (into >= TestKeys * 0.5f && into < TestKeys * 0.5f + 0.1f);
		return new Vector4( sin( way ), cos( way ), jumps ? 1f : 0f, 0f );
	}

	/// <summary>What a seat asks this tick: its keys or its bot, or what a test makes of it. The stick's push is no longer than 1.</summary>
	Vector4 Asked( Party party, int k )
	{
		var wish = party.Wish[k];
		if ( TestStill && party.Bot[k] != 0 ) wish = Vector4.Zero;
		if ( k == 0 && TestKeys > 0f ) wish = Keys();
		if ( k == 0 && (TestWishX != 0f || TestWishZ != 0f) ) wish = new Vector4( TestWishX, TestWishZ, wish.z, 0f );
		if ( k == 0 && TestJump > 0f ) wish.z = Elapsed - TestJump * floor( Elapsed / TestJump ) < (TestHeld > 0f ? TestHeld : 0.1f) ? 1f : 0f;
		var move = Capped( new Vector2( wish.x, wish.y ), 1f );
		return new Vector4( move.x, move.y, wish.z, 0f );
	}

	/// <summary>The ground under a body's feet: the highest of the pile under them that it stands no lower than a step below.</summary>
	[Rolled]
	float Under( LavaDrop drop, Vector2 at, float feet )
	{
		float most = 0f;
		for ( int c = 0; c < 4; c++ )
		{
			float top = Top( drop, at + new Vector2( (c & 1) == 0 ? -Foot : Foot, (c & 2) == 0 ? -Foot : Foot ) );
			if ( top <= feet + StepUp ) most = max( most, top );
		}
		return most;
	}

	/// <summary>The way out of cell (x, z) for a body inside it: through the nearest side beyond which the pile stands no higher than it can step, or failing that the nearest side.</summary>
	[Rolled]
	Vector2 Out( LavaDrop drop, Vector2 p, int x, int z, float feet )
	{
		var mid = new Vector2( LavaDrop.CellAt( x ), LavaDrop.CellAt( z ) );
		float half = LavaTable.Cell * 0.5f, best = 1e9f, any = 1e9f;
		var to = p; var nearest = p;
		for ( int way = 0; way < 4; way++ )
		{
			int sx = way == 0 ? 1 : way == 1 ? -1 : 0, sz = way == 2 ? 1 : way == 3 ? -1 : 0;
			float far = sx != 0 ? half - (p.x - mid.x) * sx : half - (p.y - mid.y) * sz;
			var at = sx != 0 ? new Vector2( mid.x + sx * (half + Radius), p.y ) : new Vector2( p.x, mid.y + sz * (half + Radius) );
			if ( far < any ) { any = far; nearest = at; }
			if ( Tops( drop, x + sx, z + sz ) <= feet + StepUp && far < best ) { best = far; to = at; }
		}
		return best < 1e8f ? to : nearest;
	}

	/// <summary>Where the pile and the storey's walls let a body be that wants to be at `to` with its feet at `feet`: out of every cell that stands more than a step above them. The wall that stops it face on is kept in Wall: of two, the one it pushes at the harder.</summary>
	[Rolled]
	Vector2 Kept( LavaDrop drop, Vector2 to, float feet, int k, Vector2 want, float now )
	{
		float room = Party.Half - Radius, half = LavaTable.Cell * 0.5f;
		var p = new Vector2( clamp( to.x, -room, room ), clamp( to.y, -room, room ) );
		int cx = LavaDrop.CellOf( p.x ), cz = LavaDrop.CellOf( p.y );
		float most = -1e9f;
		for ( int dz = -1; dz <= 1; dz++ )
			for ( int dx = -1; dx <= 1; dx++ )
			{
				int x = cx + dx, z = cz + dz;
				float top = Tops( drop, x, z );
				if ( top <= feet + StepUp ) continue;
				var mid = new Vector2( LavaDrop.CellAt( x ), LavaDrop.CellAt( z ) );
				var near = new Vector2( clamp( p.x, mid.x - half, mid.x + half ), clamp( p.y, mid.y - half, mid.y + half ) );
				var off = p - near;
				float far = length( off );
				if ( far >= Radius ) continue;
				if ( far <= 1e-4f ) { p = Out( drop, p, x, z, feet ); continue; }
				p = near + off * (Radius / far);
				float into = -dot( want, off ) / far;
				if ( (abs( off.x ) >= 1e-4f && abs( off.y ) >= 1e-4f) || into <= most ) continue;
				most = into;
				Wall[k] = new Vector4( off.x / far, off.y / far, top, now );
			}
		return p;
	}

	/// <summary>A jump: off the ground, or in the moment after walking off an edge.</summary>
	void Leaps( Party party, int k, float now )
	{
		var c = Hopper[k];
		Act[k] = new Vector4( Jumping, now, c.y, 0f );
		HopperGo[k] = new Vector4( HopperGo[k].x, Leap, HopperGo[k].z, HopperGo[k].w );
		Air[k] = new Vector4( 1f, c.y, now, 0f );
		Hand[k] = new Vector4( Hand[k].x, -10f, -10f, Hand[k].w );
		Tally[k] = new Vector4( Tally[k].x + 1f, Tally[k].y, Tally[k].z, Tally[k].w );
		Told( Jumped, c, k, -1f, 1f, now );
		bool rival = party.Bot[k] != 0;
		if ( rival && now - HopAt < 0.12f ) return;
		if ( rival ) HopAt = now;
		bool second = ((int)Tally[k].x & 1) == 0;
		Says( party, k, second ? Sounds.LavaHop2 : Sounds.LavaHop, c, second ? 0.4f : 0.55f, second ? 0.11f : 0.15f, (rival ? 0.9f + 0.04f * k : 1f) + 0.05f * Vary( k, now ) );
	}

	/// <summary>The ring of a landing: everyone near the lander's feet and about level with them is thrown away from it and reels, harder the further it fell and the nearer they stand.</summary>
	[Rolled]
	void Rings( Party party, int k, float hard, float now )
	{
		var c = Hopper[k];
		bool heard = party.Bot[k] == 0;
		float reach = Reach( hard );
		int struck = 0;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || !In( party, j ) ) continue;
			var t = Hopper[j];
			var off = new Vector2( t.x - c.x, t.z - c.z );
			float far = length( off );
			if ( far >= reach || abs( t.y - c.y ) > StompLevel || now - Stomp[j].z < Spared ) continue;
			bool theirs = party.Bot[j] == 0;
			var away = far > 0.05f ? off / far : new Vector2( sin( c.w ), cos( c.w ) );
			float speed = (KnockLeast + KnockMore * hard) * (1f - StompFades * far / reach) * (theirs ? KnockMine : 1f), reel = (ReelLeast + ReelMore * hard) * (theirs ? KnockMine : 1f);
			HopperGo[j] = new Vector4( away.x * speed, PopLeast + PopMore * hard, away.y * speed, 9f );
			Act[j] = new Vector4( Reeling, now, t.y, 0f );
			Air[j] = new Vector4( 1f, t.y, now, reel );
			Stomp[j] = new Vector4( Stomp[j].x, Stomp[j].y, now, k );
			Tally[j] = new Vector4( Tally[j].x, Tally[j].y, Tally[j].z, Tally[j].w + 1f );
			party.Stun( j, reel );
			Told( Knocked, t, j, k, hard, now );
			heard = heard || theirs;
			Says( party, j, Sounds.LavaOof, t, 0.75f, 0f, 1f + 0.06f * Vary( j, now ) );
			Says( party, j, Sounds.Hit, t, 0.5f, party.Bot[k] == 0 ? 0f : 0.22f, 0.92f + 0.03f * j );
			if ( theirs ) { Stops( StopKnocked ); Kick = new Vector4( away.x * 0.8f, 0.3f, away.y * 0.8f, now ); }
			struck++;
		}
		Tally[k] = new Vector4( Tally[k].x, Tally[k].y, Tally[k].z + struck, Tally[k].w );
		Told( Stomped, c, k, -1f, hard, now );
		Says( party, k, Sounds.LavaStomp, c, 0.4f + 0.6f * hard, (0.2f + 0.4f * hard) * (heard ? 1.5f : 1f), 1.15f - 0.3f * hard + 0.04f * Vary( k, now ) );
		if ( struck > 0 ) Says( party, k, Sounds.LavaBonk, c, 0.7f, 0f, 1f + 0.08f * (struck - 1) + 0.03f * Vary( k, now ) );
		if ( heard ) party.Jolt( struck > 0 ? 0.55f + 0.4f * hard : 0.2f + 0.4f * hard );
		if ( party.Bot[k] != 0 ) return;
		if ( struck > 0 ) Stops( StopStomp + StopHard * hard );
		Kick = new Vector4( 0f, -(struck > 0 ? 0.6f + 0.4f * hard : 0.25f + 0.35f * hard), 0f, now );
	}

	/// <summary>Feet touch the ground. Out of a jump or a drop that fell far enough it is a stomp (Stomped), else a landing (Landed).</summary>
	void Lands( Party party, int k, float ground, float now )
	{
		var c = Hopper[k]; var air = Air[k];
		bool reels = (int)Act[k].x == Reeling;
		float fell = air.y - ground;
		bool stomps = !reels && fell >= StompFrom;
		float hard = stomps ? clamp( (fell - StompFrom) / StompSpan, 0.05f, 1f ) : 0f;
		HopperGo[k] = new Vector4( HopperGo[k].x, 0f, HopperGo[k].z, HopperGo[k].w );
		Air[k] = new Vector4( 0f, ground, air.z, air.w );
		if ( !reels ) Act[k] = new Vector4( Standing, now, ground, 0f );
		Stomp[k] = new Vector4( now, hard, Stomp[k].z, Stomp[k].w );
		if ( stomps ) { Rings( party, k, hard, now ); return; }
		Told( Landed, c, k, -1f, fell / StompFrom, now );
		if ( fell < TapFrom ) return;
		float deep = clamp( fell / StompFrom, 0f, 1f );
		bool light = fell < 0.5f * StompFrom;
		Says( party, k, reels ? Sounds.Thud : light ? Sounds.LavaTap : Sounds.Land, c, reels ? 0.55f : light ? 0.5f + 0.4f * deep : 0.25f + 0.35f * deep, reels ? 0.22f : light ? 0.3f * deep : 0.18f * deep, (reels ? 0.85f : light ? 1.05f : 1.3f - 0.3f * deep) + 0.05f * Vary( k, now ) );
	}

	/// <summary>Hands on a ledge: the body hangs at the wall, and then pulls itself up.</summary>
	void Grabs( Party party, int k, Vector2 n, float top, float now )
	{
		var c = Hopper[k];
		var edge = new Vector2( c.x, c.z ) - n * Radius;
		float rise = top - c.y;
		Ledge[k] = new Vector4( edge.x, top, edge.y, atan( n.x, n.y ) );
		Pull[k] = new Vector4( c.y, ClimbLeast + ClimbLayer * rise / LavaTable.Layer, c.x, c.z );
		Act[k] = new Vector4( Hanging, now, Act[k].z, 0f );
		Hopper[k] = new Vector4( c.x, c.y, c.z, atan( -n.x, -n.y ) );
		HopperGo[k] = Vector4.Zero;
		Air[k] = new Vector4( 1f, c.y, Air[k].z, 0f );
		Tally[k] = new Vector4( Tally[k].x, Tally[k].y + 1f, Tally[k].z, Tally[k].w );
		Told( Grabbed, new Vector4( edge.x, top, edge.y, 0f ), k, -1f, rise / (2f * LavaTable.Layer), now );
		Says( party, k, Sounds.LavaGrab, c, 0.85f, 0.3f, 0.97f + 0.02f * k + 0.05f * Vary( k, now ) );
	}

	/// <summary>Hanging and pulling up, one step of time: up the wall first, then over the edge onto the block. A ledge that is no longer there lets go.</summary>
	void Hangs( Party party, LavaDrop drop, int k, float h, float now )
	{
		var c = Hopper[k]; var act = Act[k]; var ledge = Ledge[k]; var pull = Pull[k];
		var n = new Vector2( sin( ledge.w ), cos( ledge.w ) ); var edge = new Vector2( ledge.x, ledge.z );
		if ( abs( Top( drop, edge - n * 0.1f ) - ledge.y ) > 0.01f )
		{
			Act[k] = new Vector4( Dropping, now, c.y, 0f ); Air[k] = new Vector4( 1f, c.y, now, 0f ); HopperGo[k] = Vector4.Zero;
			Hand[k] = new Vector4( Hand[k].x, Hand[k].y, -10f, now + GrabAgain );
			return;
		}
		if ( (int)act.x == Hanging )
		{
			if ( now - act.y < HangSeconds ) return;
			Act[k] = new Vector4( Climbing, now, act.z, 0f );
			Says( party, k, Sounds.LavaClimb, c, 0.45f, 0.12f, clamp( 0.43f / max( pull.y, 0.2f ), 0.85f, 1.25f ) + 0.04f * Vary( k, now ) );
			return;
		}
		float u = clamp( (now - act.y) / max( pull.y, 0.05f ), 0f, 1f );
		var at = mix( new Vector2( pull.z, pull.w ), edge - n * (Radius + ClimbIn), smoothstep( 0.5f, 1f, u ) );
		float y = mix( pull.x, ledge.y, smoothstep( 0f, 0.7f, u ) );
		Hopper[k] = new Vector4( at.x, y, at.y, c.w );
		HopperGo[k] = new Vector4( (at.x - c.x) / h, (y - c.y) / h, (at.y - c.z) / h, 0f );
		Act[k] = new Vector4( Climbing, act.y, act.z, u );
		if ( u < 1f ) return;
		var wish = Asked( party, k );
		Act[k] = new Vector4( Standing, now, ledge.y, 0f ); Air[k] = new Vector4( 0f, ledge.y, Air[k].z, 0f );
		HopperGo[k] = new Vector4( wish.x * Party.WalkSpeed * 0.6f, 0f, wish.y * Party.WalkSpeed * 0.6f, 0f );
		Told( Climbed, Hopper[k], k, -1f, (ledge.y - pull.x) / (2f * LavaTable.Layer), now );
	}

	/// <summary>
	/// On the ground, one step of time: it walks as everywhere, and the pile's walls stop it. The action jumps, a press
	/// just before the feet touched still counts, and held down it jumps again and again. Where the ground ends it drops.
	/// One that reels slides without a say until that has passed.
	/// </summary>
	[Rolled]
	void Walks( Party party, LavaDrop drop, int k, float h, float now )
	{
		var c = Hopper[k]; var g = HopperGo[k]; var act = Act[k]; var hand = Hand[k];
		var wish = Asked( party, k );
		var want = new Vector2( wish.x, wish.y ); var go = new Vector2( g.x, g.z );
		bool reels = (int)act.x == Reeling;
		if ( reels && now - act.y >= Air[k].w ) { reels = false; act = new Vector4( Standing, now, c.y, 0f ); Act[k] = act; }
		if ( !reels && (now - hand.y <= Early || (hand.x > 0.5f && now - act.y >= Rejump)) ) { Leaps( party, k, now ); return; }
		if ( reels ) go *= exp( -ReelGrip * h );
		else go = mix( go, want * Party.WalkSpeed, 1f - exp( -(length( want ) > 0.05f ? Grip : Halt) * h ) );
		var from = new Vector2( c.x, c.z );
		var to = Kept( drop, from + go * h, c.y, k, want, now );
		go = Capped( (to - from) / h, length( go ) );
		float under = Under( drop, to, c.y ), facing = reels ? c.w + 9f * h : Faced( c.w, go, want, h, party.Bot[k] == 0 );
		bool drops = under < c.y - 0.05f;
		Hopper[k] = new Vector4( to.x, drops ? c.y : under, to.y, facing );
		HopperGo[k] = new Vector4( go.x, 0f, go.y, (facing - c.w) / h );
		if ( !reels && !drops && length( go ) > 3f && floor( now / StepEvery ) != floor( (now - h) / StepEvery ) ) Says( party, k, Sounds.LavaStep, c, 0.22f, 0f, 1f + 0.12f * Vary( k, now ) );
		if ( !drops ) return;
		if ( !reels ) { Act[k] = new Vector4( Dropping, now, c.y, 0f ); Hand[k] = new Vector4( hand.x, hand.y, now, hand.w ); }
		Air[k] = new Vector4( 1f, c.y, now, Air[k].w );
	}

	/// <summary>
	/// In the air, one step of time: it steers nearly as on the ground, rises slower than it falls, and comes down on
	/// whatever is under its feet. At the keys a jump rises only while the action is held: let go, it is cut short. Stopped by a wall whose top its hands can reach while it pushes at it, it grabs the
	/// ledge. One that was thrown has no say until its reeling has passed. Ground the lava has covered is not landed on.
	/// </summary>
	[Rolled]
	void Flies( Party party, LavaDrop drop, int k, float h, float now )
	{
		var c = Hopper[k]; var g = HopperGo[k]; var act = Act[k]; var hand = Hand[k]; var air = Air[k];
		var wish = Asked( party, k );
		var want = new Vector2( wish.x, wish.y ); var go = new Vector2( g.x, g.z );
		if ( (int)act.x == Reeling && now - act.y >= air.w ) { act = new Vector4( Dropping, now, act.z, 0f ); Act[k] = act; }
		int state = (int)act.x;
		bool reels = state == Reeling;
		if ( state == Dropping && now - hand.z <= Coyote && now - hand.y <= Early ) { Leaps( party, k, now ); return; }
		if ( reels ) go *= exp( -0.4f * h );
		else go = mix( go, want * Party.WalkSpeed, 1f - exp( -(length( want ) > 0.05f ? AirGrip : AirDrift) * h ) );
		bool cut = state == Jumping && party.Bot[k] == 0 && hand.x < 0.5f && now - act.y >= CutAfter;
		float vy = max( g.y - (g.y > 0f ? reels ? Heavy : cut ? Cut : Lift : reels ? HeavyDrop : Drop) * h, reels ? -22f : -FallMost );
		if ( state == Jumping && g.y > 0f && vy <= 0f && c.y - act.z > 1.5f ) Says( party, k, Sounds.LavaAir, c, 0.3f, 0f, 0.85f + 0.06f * Vary( k, now ) );
		var from = new Vector2( c.x, c.z ); var meant = go;
		var to = Kept( drop, from + go * h, c.y, k, want, now );
		go = Capped( (to - from) / h, length( go ) );
		var wall = Wall[k];
		if ( !reels && wall.w == now && now >= hand.w )
		{
			var n = new Vector2( wall.x, wall.y );
			float rise = wall.z - c.y;
			if ( rise > StepUp && rise <= GrabReach && (dot( want, n ) < -GrabPush || dot( meant, n ) < -GrabSpeed) )
			{
				Hopper[k] = new Vector4( to.x, c.y, to.y, c.w );
				Grabs( party, k, n, wall.z, now );
				return;
			}
		}
		float y = c.y + vy * h, under = Under( drop, to, c.y ), facing = reels ? c.w + g.w * h : Faced( c.w, go, want, h, party.Bot[k] == 0 );
		Hopper[k] = new Vector4( to.x, max( y, under ), to.y, facing );
		HopperGo[k] = new Vector4( go.x, vy, go.y, reels ? g.w : (facing - c.w) / h );
		Air[k] = new Vector4( 1f, max( air.y, y ), air.z, air.w );
		if ( y <= under && vy <= 0f && under >= Level - Depth( party, k ) ) Lands( party, k, under, now );
	}

	/// <summary>Bodies are solid to each other where they stand about level: two that overlap are pushed apart and stop closing. One on a ledge does not give.</summary>
	[Rolled]
	void Parted( Party party )
	{
		for ( int i = 0; i < party.Players; i++ )
			for ( int j = i + 1; j < party.Players; j++ )
			{
				if ( !In( party, i ) || !In( party, j ) ) continue;
				var a = Hopper[i]; var b = Hopper[j];
				var off = new Vector2( b.x - a.x, b.z - a.z );
				float far = length( off );
				if ( far >= Radius * 2f || abs( a.y - b.y ) >= Tall ) continue;
				int si = (int)Act[i].x, sj = (int)Act[j].x;
				bool fi = si == Hanging || si == Climbing, fj = sj == Hanging || sj == Climbing;
				if ( fi && fj ) continue;
				var n = far > 1e-4f ? off / far : new Vector2( sin( i * 2.4f ), cos( i * 2.4f ) );
				float lap = Radius * 2f - far, share = fi ? 0f : fj ? 1f : 0.5f;
				var va = new Vector2( HopperGo[i].x, HopperGo[i].z ); var vb = new Vector2( HopperGo[j].x, HopperGo[j].z );
				float closing = max( dot( va - vb, n ), 0f );
				va -= n * (closing * share); vb += n * (closing * (1f - share));
				if ( !fi ) { Hopper[i] = new Vector4( a.x - n.x * lap * share, a.y, a.z - n.y * lap * share, a.w ); HopperGo[i] = new Vector4( va.x, HopperGo[i].y, va.y, HopperGo[i].w ); }
				if ( !fj ) { Hopper[j] = new Vector4( b.x + n.x * lap * (1f - share), b.y, b.z + n.y * lap * (1f - share), b.w ); HopperGo[j] = new Vector4( vb.x, HopperGo[j].y, vb.y, HopperGo[j].w ); }
			}
	}

	/// <summary>Out of the round: the body is thrown, and Party places it. Whoever knocked it a moment before is told with it, and has a point for it.</summary>
	void Goes( Party party, int k, Vector3 push, bool squashed, float now )
	{
		var c = Hopper[k];
		Act[k] = new Vector4( Gone, now, c.y, squashed ? 1f : 0f );
		HopperGo[k] = new Vector4( push.x, push.y, push.z, squashed ? 0f : 7f );
		Air[k] = new Vector4( 1f, c.y, now, 0f );
		int by = now - Stomp[k].z <= (squashed ? CreditUnder : Credit) ? (int)floor( Stomp[k].w + 0.5f ) : -1;
		Told( squashed ? Squashed : Burned, c, k, by, 1f, now );
		if ( party.Bot[k] == 0 ) { Stops( StopOut ); Kick = new Vector4( 0f, squashed ? -1f : 1f, 0f, now ); }
		else if ( by >= 0 && by != k && party.Bot[by] == 0 ) { Stops( StopCredit ); Kick = new Vector4( 0f, 0.5f, 0f, now ); }
		if ( by >= 0 && by != k ) party.Give( by, 1 );
		Says( party, k, squashed ? Sounds.LavaSquash : Sounds.LavaBurn, c, squashed ? 0.9f : 0.65f, squashed ? 0.45f : 0.38f, 0.94f + 0.03f * k );
		Says( party, k, squashed ? Sounds.LavaOof : Sounds.LavaSplash, c, 0.6f, squashed ? 0f : 0.3f, (squashed ? 0.82f : 0.97f) + 0.04f * Vary( k, now ) );
		if ( !squashed ) Says( party, k, Sounds.LavaScream, c, 0.55f, 0.2f, party.Bot[k] == 0 ? 1f : 0.88f + 0.05f * k );
		if ( by >= 0 && by != k && party.Bot[by] == 0 && now - KillAt > 0.3f ) { KillAt = now; Sfx.Flat( Sounds.LavaKill, 0.75f, 1f ); }
		party.Blow( k, push );
	}

	/// <summary>
	/// A block comes down on cells (its corner on px, pz, its underside on `layer`). Whoever stands in one of them
	/// below its top is under it: with the whole body below its underside, or no more than a shoulder inside its
	/// outline, they are pushed out through the nearest side that is open; otherwise they are squashed.
	/// </summary>
	[Rolled]
	void Crush( Party party, LavaDrop drop, int px, int pz, int shape, int layer, float now )
	{
		float low = layer * LavaTable.Layer, top = low + LavaTable.Layer, half = LavaTable.Cell * 0.5f, edge = LavaTable.N * half;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( !In( party, k ) ) continue;
			var c = Hopper[k];
			if ( c.y >= top - StepUp || abs( c.x ) >= edge || abs( c.z ) >= edge ) continue;
			int cx = LavaDrop.CellOf( c.x ), cz = LavaDrop.CellOf( c.z );
			if ( !Covers( px, pz, shape, cx, cz ) ) continue;
			bool roomy = c.y + Tall <= low;
			float best = 1e9f;
			var to = new Vector2( c.x, c.z ); var push = Vector2.Zero;
			for ( int way = 0; way < 4; way++ )
			{
				int sx = way == 0 ? 1 : way == 1 ? -1 : 0, sz = way == 2 ? 1 : way == 3 ? -1 : 0, x = cx, z = cz;
				for ( int n = 0; n < 3; n++ ) if ( Covers( px, pz, shape, x + sx, z + sz ) ) { x += sx; z += sz; }
				if ( Tops( drop, x + sx, z + sz ) > c.y + StepUp ) continue;
				float side = sx != 0 ? LavaDrop.CellAt( x ) + sx * half : LavaDrop.CellAt( z ) + sz * half, far = abs( side - (sx != 0 ? c.x : c.z) );
				if ( far >= best ) continue;
				best = far; push = new Vector2( sx, sz );
				to = sx != 0 ? new Vector2( side + sx * (Radius + 0.02f), c.z ) : new Vector2( c.x, side + sz * (Radius + 0.02f) );
			}
			if ( best > 1e8f || (!roomy && best > (party.Bot[k] == 0 ? ShoulderMine : Shoulder)) ) { Goes( party, k, Vector3.Zero, true, now ); continue; }
			Hopper[k] = new Vector4( to.x, c.y, to.y, c.w );
			if ( roomy ) continue;
			int state = (int)Act[k].x;
			bool off = Air[k].x > 0.5f;
			HopperGo[k] = new Vector4( push.x * NudgeSpeed, off && state != Hanging && state != Climbing ? HopperGo[k].y : 0f, push.y * NudgeSpeed, 9f );
			Act[k] = new Vector4( Reeling, now, c.y, 0f );
			Air[k] = new Vector4( off ? 1f : 0f, off ? max( Air[k].y, c.y ) : c.y, Air[k].z, NudgeReel );
			Stomp[k] = new Vector4( Stomp[k].x, Stomp[k].y, now, -1f );
			Tally[k] = new Vector4( Tally[k].x, Tally[k].y, Tally[k].z, Tally[k].w + 1f );
			party.Stun( k, NudgeReel );
			if ( party.Bot[k] == 0 ) { Stops( StopNudged ); Kick = new Vector4( push.x * 0.6f, 0.2f, push.y * 0.6f, now ); party.Jolt( 0.5f ); }
			Told( Knocked, c, k, -1f, 0.3f, now );
			Says( party, k, Sounds.LavaOof, c, 0.65f, 0f, 1.06f + 0.05f * Vary( k, now ) );
			Says( party, k, Sounds.Hit, c, 0.45f, 0.2f, 0.9f + 0.03f * k );
		}
	}

	/// <summary>The dropper's blocks: one about to touch down deals with whoever is under it, and one that has come to rest is told.</summary>
	[Rolled]
	void Settled( Party party, LavaDrop drop, float now )
	{
		if ( TestPile != 0 || !Piled ) return;
		for ( int i = 0; i < LavaTable.Pieces; i++ )
		{
			var its = drop.PieceIs[i];
			int state = (int)its.x;
			if ( state == LavaDrop.None || state == LavaDrop.Called ) { Seen[i] = 0; continue; }
			if ( state != LavaDrop.Falling && state != LavaDrop.Resting ) continue;
			bool rests = state == LavaDrop.Resting, fresh = now - its.z < 0.5f;
			if ( Seen[i] >= (rests ? 2 : 1) || (!rests && now < its.z - CrushEarly) ) continue;
			var piece = drop.Piece[i];
			int px = (int)floor( piece.x + 0.5f ), pz = (int)floor( piece.z + 0.5f ), shape = (int)floor( piece.w + 0.5f ), layer = (int)floor( piece.y + 0.5f );
			if ( Seen[i] < 1 && fresh ) Crush( party, drop, px, pz, shape, layer, now );
			if ( rests && fresh )
			{
				var mid = Vector2.Zero;
				for ( int c = 0; c < 4; c++ ) mid += LavaDrop.Step( shape, c ) * 0.25f;
				Told( BlockDown, new Vector4( LavaDrop.CellAt( px + mid.x ), (layer + 1) * LavaTable.Layer, LavaDrop.CellAt( pz + mid.y ), 0f ), -1, i, 1f, now );
			}
			Seen[i] = rests ? 2 : 1;
		}
	}

	/// <summary>The tests that happen at a second of the round: seat 0's stomp, and a square block on the made-up pile.</summary>
	[Rolled]
	void Staged( Party party, LavaDrop drop, float now )
	{
		if ( TestStomp > 0f && (Tested & 1) == 0 && Elapsed >= TestStomp )
		{
			Tested |= 1;
			if ( In( party, 0 ) ) Rings( party, 0, TestHard > 0f ? TestHard : clamp( (Leap * Leap / (2f * Lift) - StompFrom) / StompSpan, 0f, 1f ), now );
		}
		if ( TestBlock <= 0f || TestPile == 0 || (Tested & 2) != 0 || Elapsed < TestBlock ) return;
		Tested |= 2;
		int px = clamp( TestBlockX, 0, LavaTable.N - 2 ), pz = clamp( TestBlockZ, 0, LavaTable.N - 2 ), layer = 0;
		for ( int c = 0; c < 4; c++ ) layer = max( layer, Mock[px + (c & 1) + (pz + (c >> 1)) * LavaTable.N] );
		Crush( party, drop, px, pz, LavaTable.Turns, layer, now );
		for ( int c = 0; c < 4; c++ ) Mock[px + (c & 1) + (pz + (c >> 1)) * LavaTable.N] = layer + 1;
		Told( BlockDown, new Vector4( LavaDrop.CellAt( px + 0.5f ), (layer + 1) * LavaTable.Layer, LavaDrop.CellAt( pz + 0.5f ), 0f ), -1, -1f, 1f, now );
	}

	/// <summary>The lava: it begins once enough blocks are down, or by the second it must, with an alarm; from then its height is the round's schedule.</summary>
	void Flows( Party party, LavaDrop drop, float now, float dt )
	{
		if ( TestLevel > 0f )
		{
			if ( !Rising ) { Rising = true; RoseAt = now; RoseElapsed = Elapsed; Span = party.RoundSeconds - Elapsed; Level = TestLevel; }
			else Level += TestRate * dt;
			Rate = TestRate;
			return;
		}
		if ( !Rising )
		{
			float latest = StartBy * party.RoundSeconds;
			bool piled = TestPile == 0 && Piled && drop.Down >= StartBlocks;
			if ( !piled && Elapsed < latest ) return;
			Rising = true; RoseElapsed = min( Elapsed, latest ); Span = party.RoundSeconds - RoseElapsed; RoseAt = now - (Elapsed - RoseElapsed);
			Told( Rose, Vector4.Zero, -1, -1f, 1f, now );
			if ( Elapsed - RoseElapsed < 0.5f ) { Sfx.Flat( Sounds.LavaAlarm, 0.9f, 1f ); party.Jolt( 0.3f ); }
		}
		Level = Stood( Elapsed - RoseElapsed, Span ); Rate = Climbs( Elapsed - RoseElapsed, Span );
	}

	/// <summary>Whoever's feet are in the lava is out, thrown up in a burst.</summary>
	[Rolled]
	void Burnt( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( !In( party, k ) || Hopper[k].y >= Level - Depth( party, k ) ) continue;
			uint h = Random.Hash( (uint)(k * 13 + 5), (uint)(party.Frames + Round * 131) );
			float turn = 6.2831853f * Random.Float( h );
			Goes( party, k, new Vector3( sin( turn ) * 2f, 11.5f + 2f * Random.Float( h + 1u ), cos( turn ) * 2f ), false, now );
			if ( party.Bot[k] == 0 ) party.Jolt( 1f );
		}
	}

	/// <summary>One who is out: burned, it flies up, falls back and sinks into the lava; squashed, it stays where it was.</summary>
	void Sinks( int k, float dt )
	{
		var c = Hopper[k]; var g = HopperGo[k];
		if ( Act[k].w > 0.5f || c.y <= Level - 2.5f ) { HopperGo[k] = Vector4.Zero; return; }
		bool under = c.y < Level - 0.2f;
		float drag = exp( -(under ? 5f : 0.6f) * dt ), vy = under ? max( g.y * drag - Heavy * dt, -1.2f ) : g.y - Heavy * dt;
		g = new Vector4( g.x * drag, vy, g.z * drag, g.w * drag );
		Hopper[k] = new Vector4( c.x + g.x * dt, c.y + g.y * dt, c.z + g.z * dt, c.w + g.w * dt );
		HopperGo[k] = g;
	}

	/// <summary>The lava's bubbling: louder and higher as it rises, and as it nears the feet of whoever is at the keys.</summary>
	[Rolled]
	void Heard( Party party, bool live, float dt )
	{
		float near = 0f;
		int left = 0, last = 0;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( !In( party, k ) ) continue;
			left++; last = k;
			if ( party.Bot[k] == 0 ) near = max( near, clamp( 1f - (Hopper[k].y - Level) / 3f, 0f, 1f ) );
		}
		if ( live && !Alone && left == 1 && party.Players > 1 ) { Alone = true; Sfx.Flat( Sounds.LavaLast, party.Bot[last] == 0 ? 0.8f : 0.4f, 1f ); }
		if ( live && Rising && !Surged && TestLevel <= 0f && party.RoundSeconds - Elapsed <= Surge + RoarAhead ) { Surged = true; Sfx.Flat( Sounds.LavaSurge, 0.4f, 1f ); }
		float want = live && Rising ? 0.16f + 0.26f * clamp( Level / 6f, 0f, 1f ) + 0.3f * near : 0f;
		Bubble = mix( Bubble, want, 1f - exp( -(want > Bubble ? 3f : 1.5f) * dt ) );
		Vol.Loop2D( BubbleVoice, Sounds.LavaBubble, max( Bubble * Profile.Gain( Profile.Effects ), 0.002f ), 0.85f + 0.25f * clamp( Level / 8f, 0f, 1f ) + 0.2f * near );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var drop = Scene.First<LavaDrop>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Lava;
		bool coming = party.Floor == Party.Lava - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		Piled = drop.IsValid() && drop.Set;
		if ( !Set || (here && Elapsed > TestElapsed && party.Phase == Party.Intro) ) Begin( party, drop );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		var camera = Scene.First<PartyCamera>();
		Away = camera.IsValid() ? clamp( camera.Distance / Whole, 1f, 6f ) : 3f;
		bool playing = party.Phase == Party.Play && !Ended;
		if ( party.Phase == Party.Play ) Elapsed = party.Since + TestElapsed;
		if ( (party.Phase == Party.Break || party.Phase == Party.Fall) && !Broke ) { Broke = true; BrokeAt = now; }
		if ( playing )
		{
			int steps = clamp( (int)ceil( dt / 0.0125f ), 1, 4 );
			float slow = Freeze > 0f ? Stopped : 1f, h = dt * slow / steps;
			Freeze = max( Freeze - dt, 0f );
			Flows( party, drop, now, dt );
			Settled( party, drop, now );
			Staged( party, drop, now );
			for ( int k = 0; k < party.Players; k++ )
			{
				var hand = Hand[k];
				bool held = Asked( party, k ).z > 0.5f;
				Hand[k] = new Vector4( held ? 1f : 0f, held && hand.x < 0.5f ? now : hand.y, hand.z, hand.w );
			}
			for ( int s = 0; s < steps; s++ )
			{
				float at = now - dt + h * (s + 1);
				for ( int k = 0; k < party.Players; k++ )
				{
					if ( !In( party, k ) ) continue;
					int state = (int)Act[k].x;
					if ( state == Hanging || state == Climbing ) Hangs( party, drop, k, dt / steps, at );
					else if ( Air[k].x > 0.5f ) Flies( party, drop, k, h, at );
					else Walks( party, drop, k, h, at );
				}
				Parted( party );
			}
			for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) && Air[k].x < 0.5f ) Most[k] = max( Most[k], Hopper[k].y );
			Burnt( party, now );
			for ( int k = 0; k < party.Players; k++ ) if ( (int)Act[k].x == Gone ) Sinks( k, dt * slow );
		}
		Heard( party, party.Phase == Party.Play, dt );
		if ( !playing || max( party.RoundSeconds - Elapsed, 0f ) >= 0.12f ) return;
		Ended = true;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( !In( party, k ) ) continue;
			int above = 0;
			for ( int j = 0; j < party.Players; j++ ) if ( j != k && In( party, j ) && Hopper[j].y > Hopper[k].y + Tie ) above++;
			party.Placed( k, 1 + above );
			if ( above == 0 && !Alone ) { Alone = true; Sfx.Flat( Sounds.LavaLast, party.Bot[k] == 0 ? 0.8f : 0.4f, 1f ); }
		}
		party.Finish();
	}
}
