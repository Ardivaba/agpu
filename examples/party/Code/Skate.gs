using static Sandbox.Gpu.Glsl;

/// <summary>
/// The skatepark: every seat on a skateboard in a park of pipes, banks, a funbox and rails, skating for points until
/// the round's time is up. Nobody goes out; the storey is placed by score. A skater rolls the way its stick is
/// pushed and pushes itself along; slopes speed it up and slow it down, and off the lip of a pipe or a ramp it
/// flies. The action is the ollie: held it crouches, let go it pops, higher for a longer crouch. In the air the
/// action again is a flip trick, and turning the stick spins the skater; coming down over a rail it grinds along it.
/// Tricks landed one after another build a combo whose points are multiplied by how many different things are in it
/// and banked when the skater rolls away clean. A bail loses the combo: a big air landed mid-flip or sideways, a
/// rail ridden off its end at speed, or being run into hard in the air or on a rail; a small hop forgives. One part
/// of the park at a time is the spot, where everything counts double, as it all does in the round's last seconds.
/// This component moves every body here; Party copies Body() and Going(). The park's layout is SkateTable
/// (tools/skate-table.mjs).
/// </summary>
[Title( "Skate" ), Category( "Party" ), Icon( "skateboarding" ), Order( 32 )]
public sealed class Skate : GpuComponent
{
	public const int Events = 16, Kinds = 20, Marks = Party.Max * Kinds;
	public const int Rolling = 0, Crouched = 1, Flying = 2, Grinding = 3, Bailed = 4;
	public const int NoTrick = 0, Kickflip = 1, Heelflip = 2, Shuvit = 3, Varial = 4, Grab = 5, Tricks = 6;
	public const int Popped = 1, Landed = 2, Flipped = 3, Spun = 4, Ground = 5, Banked = 6, Bail = 7, Bumped = 8, Aired = 9, Spotted = 10, Pushed = 11, Gapped = 12, Crossed = 13, Slipped = 14;
	public const int SpinKind = 6, AirKind = 7, KickerKind = 8, BoxKind = 9, TransferKind = 10, OllieKind = 11, GrindKind = 12;
	public const int RollVoice = 16, NearVoice = 17, GrindVoice = 6;
	public const float Pi = 3.1415927f;
	public const float Girth = 0.4f, Wall = 0.35f, Cruise = 6f, Fastest = 11f, PushStart = 11f, PushPull = 5f, StrokeEvery = 0.72f, StrokeLong = 0.34f, Coast = 0.7f, Drag = 0.15f, Over = 0.45f, Slash = 2f;
	public const float SteerGain = 2.4f, HandGain = 1.1f, TurnRadius = 1.1f, TurnSlow = 3.4f, TurnFast = 2.4f, Pivot = 9f, TurnQuick = 12f, Opposed = 2.4f, Revert = 8f;
	public const float GravUp = 5.5f, GravDown = 10f, Gravity = 16f, Steep = 0.5f, StepUp = 0.28f, Probe = 0.12f, LaunchBy = 1.3f, WallBounce = 0.25f, AirBounce = 0.35f;
	public const float CrouchFrom = 0.3f, CrouchSeconds = 0.4f, PopLow = 4.8f, PopHigh = 6.6f, RiseMost = 9f, LipPop = 0.6f, LipIn = 0.2f, LipNear = 1f;
	public const float TapSeconds = 0.2f, FlipDone = 0.9f, FlipNeeds = 0.8f, GrabFull = 1.2f, GrabLeast = 0.2f, SpinRate = 7.5f, SpinSettle = 8f, SpinSlack = 0.8f, SpinFrom = 0.8f, BigAir = 0.6f;
	public const float RailReach = 0.85f, RailTall = 0.4f, RailAlong = 0.4f, RailLeast = 1.2f, RailShort = 0.5f, RailRest = 0.3f, GrindLeast = 3.5f, GrindDrag = 1.4f, GrindStops = 0.9f, GrindWild = 5.2f, CopingEnd = 0.6f, CopingOff = 1.2f, CopingFrom = 0.6f, CopingLeast = 3f;
	public const float BailSeconds = 1.4f, BailDrag = 3f, BailSpares = 1f, BumpBails = 5.5f, BumpBounce = 0.4f, BumpTall = 0.6f;
	public const float TransferIn = 1.2f, TransferToward = 0.3f, TransferOut = 2.4f;
	public const float BankAfter = 1.5f, Stale = 0.51f, StaleLeast = 0.25f, CheerFrom = 1500f, LastSeconds = 10f, SpotFirst = 5f, SpotEvery = 12f, SpotLasts = 9f;
	public const float OlliePays = 25f, GrabPays = 60f, GrabASecond = 240f, AirPays = 100f, AirFrom = 0.6f, AirBare = 1.5f, GrindOn = 80f, TrickOn = 200f, GrindPays = 45f, GrindLong = 4f, GrindMost = 3f, SlidePays = 1.25f, RailTrick = 1.5f, KickerPays = 150f, KickerClear = 2f, BoxPays = 300f, BoxClear = 3f, TransferPays = 500f;

	/// <summary>Start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>The bots do nothing.</summary>
	[Property] public bool TestStill { get; set; }
	/// <summary>Seat 0 pushes its stick this way whatever its keys or its bot say (x, z; both 0: as they say).</summary>
	[Property] public float TestWishX { get; set; }
	[Property] public float TestWishZ { get; set; }
	/// <summary>Seat 0 starts before this shape (1 the first of SkateTable's; 0: where it spawns), facing the way it rises.</summary>
	[Property] public int TestShape { get; set; }
	/// <summary>Seat 0 starts before this rail's near end (1 the first; 0: where it spawns), facing along it.</summary>
	[Property] public int TestRail { get; set; }
	/// <summary>How far before the shape's foot or the rail's end seat 0 starts (0: four metres), how far to the right of that line, and how far it is turned off it (degrees, to its right).</summary>
	[Property] public float TestBack { get; set; }
	[Property] public float TestSide { get; set; }
	[Property] public float TestTurn { get; set; }
	/// <summary>Seat 0 starts rolling this fast (metres a second).</summary>
	[Property] public float TestSpeed { get; set; }
	/// <summary>Seat 0 holds the action from this second of the round until TestPop (0: as it asks; below 0: whenever it is on the ground, so it pops off every lip).</summary>
	[Property] public float TestCrouch { get; set; }
	[Property] public float TestPop { get; set; }
	/// <summary>Seat 0 presses the action this many seconds after it left the ground, for TestFlipFor seconds (0: a tap), with its stick pushed TestFlipWay of its flight (0: where it is, 1 forward, 2 left, 3 right, 4 back, 5 let go).</summary>
	[Property] public float TestFlip { get; set; }
	[Property] public float TestFlipFor { get; set; }
	[Property] public int TestFlipWay { get; set; }
	/// <summary>Seat 0 holds its stick to this side of its flight for as long as it is in the air (-1 left, 1 right; 0: as it asks).</summary>
	[Property] public float TestSpin { get; set; }
	/// <summary>This part of the park is the spot the whole round (1 the first shape, SkateTable.Shapes + 1 the first rail; 0: as the round goes).</summary>
	[Property] public int TestSpot { get; set; }
	/// <summary>Seat 1 bails this many seconds into the round (0: never).</summary>
	[Property] public float TestBail { get; set; }
	/// <summary>The bots skate themselves from part to part of the park, hopping and flipping (2: seat 0 as well).</summary>
	[Property] public int TestAuto { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public bool Ended;            // the places have been sent
	[Local] public bool Broke;            // the storey has begun to break
	[Local] public float BrokeAt;         // Clock it did
	[Local] public int Spot;              // the part of the park that counts double: a shape (0 .. Shapes - 1) or a rail (Shapes ..); -1: none
	[Local] public float SpotAt;          // Clock it became the spot
	[Local] public float SpotUntil;       // Clock it stops being it
	[Local] public int SpotTurn;          // how many spots the round has had the turn of (-1: none yet)
	[Local] public int EventNext;
	[Local] public bool BailStaged;
	[Local] public Vector4 Wheels;        // the two roll voices: the human's volume, pitch, the nearest other's volume, pitch
	[Local] public float Scrape;          // the grind's volume
	[Buffer( 16 )] public int[] Tally;               // how often each thing (Popped ..) has happened this round; at Crossed the transfers from pipe to pipe, at Slipped the bails nobody else caused
	[Buffer( Party.Max )] public Vector4[] Rider;    // x, its height above the storey's floor, z, heading (radians, 0 = +z)
	[Buffer( Party.Max )] public Vector4[] RiderGo;  // velocity x, y, z, how fast it is turning (radians a second; in the air: spinning)
	[Buffer( Party.Max )] public Vector4[] Ride;     // what it is doing (Rolling .. Bailed), Clock it began that, the rail it grinds (-1: none), how far it is crouched 0..1 (on a rail too)
	[Buffer( Party.Max )] public Vector4[] Trick;    // the flip trick in hand or just done (NoTrick ..), Clock it began, how far through it is 0..1 (1: done; a grab: 1 once let go), how far the skater has spun in this air (radians, signed, above 0 to its right)
	[Buffer( Party.Max )] public Vector4[] Board;    // the board's own turn under the feet: its flip about its length, its turn about the upright (a quarter turn on a rail: a boardslide), its nose up (radians), 1 = its feet are on it
	[Buffer( Party.Max )] public Vector4[] Lean;     // the skater's roll (above 0 to its right: into a turn, and across a slope) and pitch (above 0 nose up) with the ground it is on or left (radians), 1 = it is pushing with a foot this moment, Clock it last pushed
	[Buffer( Party.Max )] public Vector4[] Combo;    // the points of the combo not yet banked, its multiplier (the different things in it), Clock of its last trick, or of the last moment it ground or landed from an air with a trick in it (on the ground it is banked BankAfter seconds after), tricks in it
	[Buffer( Party.Max )] public Vector4[] Score;    // points banked, its best combo, its bails, Clock it last banked
	[Buffer( Party.Max )] public int[] Rank;         // its place by score, 0 the best
	[Buffer( Events )] public Vector4[] Event;       // x, z, Clock (0: none), what happened (Popped ..)
	[Buffer( Events )] public Vector4[] EventIs;     // the seat (Spotted: -1), what (Popped: the rail it left or -1; Flipped: the trick, NoTrick a bare ollie; Spun: half turns; Ground: the rail; Bail, Bumped: the other seat or -1; Aired, Gapped: the shape it left; Spotted: the spot), its height above the floor (Aired: the highest it was), the points (Flipped, Spun, Aired, Gapped, Banked; Ground: 0 as it locks on, the grind's points as it comes off; Bail: the points lost) or how hard 0..1 (Popped: the crouch; Landed, Bumped)
	[Buffer( Party.Max )] public Vector4[] Roll;     // on the ground: its speed along the ground (metres a second), the course it rolls (radians), 0, Clock until which a knock cannot bail it
	[Buffer( Party.Max )] public Vector4[] Air;      // Clock it last left the ground, the height it left at, what it left (a shape, Shapes + a rail, -1: the flat), the highest it has been in this air
	[Buffer( Party.Max )] public Vector4[] From;     // where it left the ground (x, z), the way its stick was pushed as it left, or the course it left along if it was not (radians: what its stick is read against in the air), 0 = it rolled off, otherwise 1 + the tricks its combo had as it popped
	[Buffer( Party.Max )] public Vector4[] Spin;     // the turn back down a pipe still gives it in this air (radians, signed), how fast that turn goes, how fast it spins (radians a second), the pipe it is brought back down into (-1: none)
	[Buffer( Party.Max )] public Vector4[] Tip;      // which way the ground under it leans it (x, z: radians toward the downhill), its roll into its turn, how hard it wobbles
	[Buffer( Party.Max )] public Vector4[] Hand;     // 1 while its action was held, Clock it was last pressed, the trick a press in the air waits to become (Kickflip or Grab: a tap is the flip; 0: none), Clock it last bumped
	[Buffer( Party.Max )] public Vector4[] Slide;    // on a rail: metres along it, its speed along it (below 0: toward the rail's start), the points of this grind so far, what a metre of it is worth (stale, a boardslide more)
	[Buffer( Party.Max )] public Vector4[] Snap;     // on a rail: how far it still is from the rail it locked onto (x, height, z), metres it has ground on it
	[Buffer( Party.Max )] public Vector4[] Most;     // this round: its highest air (metres above where it left), the most half turns it landed, its top speed, metres it has ground
	[Buffer( Marks )] public int[] Did;              // how often a seat has done each kind of thing in its combo (seat * Kinds + the kind)

	static float Wrapped( float a ) => a - 6.2831853f * floor( (a + Pi) / 6.2831853f );
	static Vector2 Capped( Vector2 v, float most ) { float far = length( v ); return far > most ? v * (most / far) : v; }
	static Vector2 Ahead( float heading ) => new Vector2( sin( heading ), cos( heading ) );
	static Vector2 Right( float heading ) => new Vector2( cos( heading ), -sin( heading ) );
	static Vector3 World( Party party, Vector3 at ) => new Vector3( at.x, party.Ground + at.y, at.z );

	/// <summary>One shape's height at a spot (0 outside it).</summary>
	public static float Rise( int i, Vector2 at )
	{
		var off = at - new Vector2( SkateTable.X[i], SkateTable.Z[i] );
		var way = new Vector2( SkateTable.WayX[i], SkateTable.WayZ[i] );
		float along = dot( off, way ), across = abs( off.x * way.y - off.y * way.x ), high = SkateTable.High[i], run = SkateTable.Run[i], half = SkateTable.Long[i] * 0.5f;
		int kind = SkateTable.Kind[i];
		if ( kind == SkateTable.Pyramid ) return high * clamp( 1f - max( max( (abs( along ) - half) / run, (across - SkateTable.Wide[i]) / run ), 0f ), 0f, 1f );
		if ( abs( along ) > half || across > SkateTable.Wide[i] ) return 0f;
		float t = along + half;
		if ( kind == SkateTable.Box ) return high;
		if ( kind == SkateTable.Slope ) return high * min( t / run, 1f );
		return t >= run ? high : min( run - sqrt( max( run * run - t * t, 0f ) ), high );
	}
	/// <summary>The park's ground at a spot: the highest of its shapes.</summary>
	[Rolled]
	public static float High( Vector2 at )
	{
		float most = 0f;
		for ( int i = 0; i < SkateTable.Shapes; i++ ) most = max( most, Rise( i, at ) );
		return most;
	}
	/// <summary>The way the ground climbs at a spot (its height's change a metre along x and along z).</summary>
	public static Vector2 Slope( Vector2 at )
	{
		const float e = 0.08f;
		return new Vector2( High( at + new Vector2( e, 0f ) ) - High( at - new Vector2( e, 0f ) ), High( at + new Vector2( 0f, e ) ) - High( at - new Vector2( 0f, e ) ) ) / (2f * e);
	}
	/// <summary>The way the ground climbs under wheels standing on it: Slope, but blind to the drops and the walls beside them.</summary>
	public static Vector2 Grade( Vector2 at )
	{
		const float e = 0.06f, cliff = 0.39f;
		float mid = High( at );
		float east = High( at + new Vector2( e, 0f ) ) - mid, west = High( at - new Vector2( e, 0f ) ) - mid, north = High( at + new Vector2( 0f, e ) ) - mid, south = High( at - new Vector2( 0f, e ) ) - mid;
		bool noEast = abs( east ) > cliff, noWest = abs( west ) > cliff, noNorth = abs( north ) > cliff, noSouth = abs( south ) > cliff;
		if ( noEast ) east = noWest ? 0f : -west;
		if ( noWest ) west = noEast ? 0f : -east;
		if ( noNorth ) north = noSouth ? 0f : -south;
		if ( noSouth ) south = noNorth ? 0f : -north;
		return new Vector2( east - west, north - south ) / (2f * e);
	}
	/// <summary>The shape that is the ground at a spot (-1: the flat).</summary>
	[Rolled]
	public static int Under( Vector2 at )
	{
		int pick = -1;
		float most = 0.02f;
		for ( int i = 0; i < SkateTable.Shapes; i++ )
		{
			float high = Rise( i, at );
			if ( high > most ) { most = high; pick = i; }
		}
		return pick;
	}
	public static Vector2 Way( int i ) => new Vector2( SkateTable.WayX[i], SkateTable.WayZ[i] );
	/// <summary>How far from its foot a pipe's lip is.</summary>
	public static float Lip( int i ) { float run = SkateTable.Run[i], rest = run - SkateTable.High[i]; return sqrt( max( run * run - rest * rest, 0f ) ); }
	public static Vector2 RailFrom( int i ) => new Vector2( SkateTable.RailX[i], SkateTable.RailZ[i] );
	public static Vector2 RailTo( int i ) => new Vector2( SkateTable.RailToX[i], SkateTable.RailToZ[i] );
	public static float RailLong( int i ) => length( RailTo( i ) - RailFrom( i ) );
	public static Vector2 RailWay( int i ) => (RailTo( i ) - RailFrom( i )) / max( RailLong( i ), 1e-3f );
	/// <summary>A rail that is the lip of the ground under it: a pipe's coping, which can be ground from the pipe as well as from the air.</summary>
	public static bool Coping( int i ) => SkateTable.RailHigh[i] > 1f && abs( High( (RailFrom( i ) + RailTo( i )) * 0.5f ) - SkateTable.RailHigh[i] ) < 0.25f;
	/// <summary>The middle of a part of the park, numbered as Spot numbers them.</summary>
	public static Vector2 Middle( int part ) => part < SkateTable.Shapes ? new Vector2( SkateTable.X[max( part, 0 )], SkateTable.Z[max( part, 0 )] ) : (RailFrom( part - SkateTable.Shapes ) + RailTo( part - SkateTable.Shapes )) * 0.5f;
	public static float Tall( int part ) => part < SkateTable.Shapes ? SkateTable.High[max( part, 0 )] : SkateTable.RailHigh[part - SkateTable.Shapes];
	public static Vector2 SpawnAt( int k ) => new Vector2( SkateTable.SpawnX[k], SkateTable.SpawnZ[k] );
	/// <summary>How long a flip trick takes, and what it pays.</summary>
	public static float Lasts( int trick ) => trick == Kickflip ? 0.4f : trick == Heelflip ? 0.42f : trick == Shuvit ? 0.36f : 0.5f;
	public static float Pays( int trick ) => trick == Kickflip ? 100f : trick == Heelflip ? 120f : trick == Shuvit ? 110f : 200f;
	/// <summary>What a spin of so many half turns pays.</summary>
	public static float SpinPays( int halves ) => 25f * halves * (halves + 3);
	/// <summary>How hard a crouch pops (metres a second upward).</summary>
	public static float Pop( float crouch ) => mix( PopLow, PopHigh, clamp( (crouch - CrouchFrom) / (1f - CrouchFrom), 0f, 1f ) );
	/// <summary>The board through a flip trick: what Board holds.</summary>
	static Vector4 Turned( int trick, float through )
	{
		float flip = trick == Kickflip || trick == Varial ? 6.2831853f * through : trick == Heelflip ? -6.2831853f * through : 0f;
		float turn = trick == Shuvit || trick == Varial ? Pi * through : 0f;
		return new Vector4( flip, turn, 0.3f * sin( Pi * through ), 0f );
	}
	/// <summary>The skater's roll and pitch from the way the ground leans it.</summary>
	static Vector2 Leant( Vector4 tip, float heading, float now ) => new Vector2( dot( new Vector2( tip.x, tip.y ), Right( heading ) ) + tip.z + tip.w * sin( now * 28f ), -dot( new Vector2( tip.x, tip.y ), Ahead( heading ) ) );

	/// <summary>What Party keeps as the seat's place: x, the storey's floor plus its height, z, heading.</summary>
	public Vector4 Body( int seat ) => new Vector4( Rider[seat].x, Party.Level( Party.Skate ) + Rider[seat].y, Rider[seat].z, Rider[seat].w );
	public Vector4 Going( int seat ) => new Vector4( RiderGo[seat].x, RiderGo[seat].y, RiderGo[seat].z, 0f );
	/// <summary>An air that can be fallen out of: one that has been a metre above where it left the ground.</summary>
	public bool Big( int seat ) => Air[seat].w - Air[seat].y >= BigAir;
	/// <summary>A trick in hand: begun and not yet done.</summary>
	public bool Busy( int seat ) => (int)Trick[seat].x != NoTrick && Trick[seat].z < 1f;

	bool In( Party party, int k ) => k < party.Players && party.State[k] == Party.Alive;
	float Loud( Party party, int k ) => party.Bot[k] == 0 ? 1f : 0.4f;
	Vector3 Where( int k ) => new Vector3( Rider[k].x, Rider[k].y, Rider[k].z );
	/// <summary>Whether a part of the park is the spot: the spot itself, or a rail over the shape that is.</summary>
	bool On( int part ) => Spot >= 0 && part >= 0 && (part == Spot || (part >= SkateTable.Shapes && Under( Middle( part ) ) == Spot));
	float Double( Party party, bool spot ) => (spot ? 2f : 1f) * (party.RoundSeconds - Elapsed <= LastSeconds ? 2f : 1f);

	[Rolled]
	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Ended = false; Broke = false; BrokeAt = 0f; Spot = -1; SpotAt = 0f; SpotUntil = 0f; SpotTurn = -1; EventNext = 0;
		BailStaged = false; Wheels = new Vector4( 0f, 1f, 0f, 1f ); Scrape = 0f;
		float room = SkateTable.Half - Wall, back = TestBack > 0f ? TestBack : 4f;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var at = SpawnAt( k );
			float heading = Pi, fast = 0f;
			if ( k == 0 && TestShape > 0 )
			{
				int i = min( TestShape, SkateTable.Shapes ) - 1;
				var way = Way( i );
				at = Middle( i ) - way * (SkateTable.Long[i] * 0.5f + (SkateTable.Kind[i] == SkateTable.Pyramid ? SkateTable.Run[i] : 0f) + back) + new Vector2( way.y, -way.x ) * TestSide;
				heading = atan( way.x, way.y ) + radians( TestTurn ); fast = TestSpeed;
			}
			else if ( k == 0 && TestRail > 0 )
			{
				int i = min( TestRail, SkateTable.Rails ) - 1;
				var way = RailWay( i );
				at = RailFrom( i ) - way * back + new Vector2( way.y, -way.x ) * TestSide;
				heading = atan( way.x, way.y ) + radians( TestTurn ); fast = TestSpeed;
			}
			at = new Vector2( clamp( at.x, -room, room ), clamp( at.y, -room, room ) );
			var go = Ahead( heading ) * fast;
			Rider[k] = new Vector4( at.x, High( at ), at.y, heading );
			RiderGo[k] = new Vector4( go.x, 0f, go.y, 0f ); Ride[k] = new Vector4( Rolling, 0f, -1f, 0f ); Trick[k] = Vector4.Zero; Board[k] = new Vector4( 0f, 0f, 0f, 1f ); Lean[k] = new Vector4( 0f, 0f, 0f, -10f );
			Combo[k] = new Vector4( 0f, 1f, -10f, 0f ); Score[k] = new Vector4( 0f, 0f, 0f, -10f ); Rank[k] = k;
			Roll[k] = new Vector4( fast, heading, 0f, 0f ); Air[k] = new Vector4( -10f, 0f, -1f, 0f ); From[k] = new Vector4( at.x, at.y, heading, 0f ); Spin[k] = new Vector4( 0f, 0f, 0f, -1f );
			Tip[k] = Vector4.Zero; Hand[k] = new Vector4( 0f, -10f, 0f, -10f ); Slide[k] = Vector4.Zero; Snap[k] = Vector4.Zero; Most[k] = Vector4.Zero;
		}
		for ( int i = 0; i < Events; i++ ) { Event[i] = Vector4.Zero; EventIs[i] = Vector4.Zero; }
		for ( int i = 0; i < 16; i++ ) Tally[i] = 0;
		for ( int i = 0; i < Marks; i++ ) Did[i] = 0;
	}

	void Told( int what, Vector3 at, int seat, float other, float much, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Tally[what]++;
		Event[slot] = new Vector4( at.x, at.z, now, what );
		EventIs[slot] = new Vector4( seat, other, at.y, much );
	}

	/// <summary>A test's skater: from part to part of the park, a crouch every so often and a tap in every air.</summary>
	Vector4 Auto( int k, float now )
	{
		var c = Rider[k];
		int total = SkateTable.Shapes + SkateTable.Rails, leg = (int)floor( (Elapsed + k * 1.9f) / 4.5f ) + k * 3;
		var way = Middle( leg % total ) - new Vector2( c.x, c.z );
		float far = length( way ), beat = Elapsed / 2.6f + k * 0.37f, up = now - Air[k].x;
		var to = far > 0.5f ? way / far : Ahead( Roll[k].y );
		bool acts = (int)Ride[k].x == Flying ? up > 0.12f && up < 0.2f : beat - floor( beat ) > 0.86f;
		return new Vector4( to.x, to.y, acts ? 1f : 0f, 0f );
	}

	/// <summary>What a seat asks this tick: its keys or its bot, or what a test makes of it.</summary>
	Vector4 Asked( Party party, int k, float now )
	{
		var wish = party.Wish[k];
		if ( TestStill && party.Bot[k] != 0 ) wish = Vector4.Zero;
		if ( TestAuto > 0 && (party.Bot[k] != 0 || TestAuto > 1) ) wish = Auto( k, now );
		if ( k != 0 ) return wish;
		if ( TestWishX != 0f || TestWishZ != 0f ) wish = new Vector4( TestWishX, TestWishZ, wish.z, 0f );
		bool flies = (int)Ride[k].x == Flying;
		float up = now - Air[k].x, tap = max( TestFlipFor, 0.06f );
		if ( TestSpin != 0f && flies ) { var side = Right( From[k].z ) * TestSpin; wish = new Vector4( side.x, side.y, wish.z, 0f ); }
		bool flip = TestFlip > 0f && flies && up >= TestFlip && up < TestFlip + tap;
		if ( flip && TestFlipWay > 0 )
		{
			var to = TestFlipWay == 5 ? Vector2.Zero : Ahead( From[k].z + (TestFlipWay == 2 ? -1.5707963f : TestFlipWay == 3 ? 1.5707963f : TestFlipWay == 4 ? Pi : 0f) );
			wish = new Vector4( to.x, to.y, wish.z, 0f );
		}
		bool crouch = TestCrouch < 0f ? !flies : TestCrouch > 0f && Elapsed >= TestCrouch && Elapsed < max( TestPop, TestCrouch + 0.1f );
		if ( TestCrouch != 0f || TestFlip > 0f ) wish.z = crouch || flip ? 1f : 0f;
		return wish;
	}

	/// <summary>Something done goes into the combo: worth less each time it is done again in it, double on the spot and double again at the round's end; the first time, it raises the multiplier. What it came to.</summary>
	float Worth( Party party, int k, int kind, float points, bool spot, bool raises, float now )
	{
		int slot = k * Kinds + kind, times = Did[slot];
		Did[slot] = times + 1;
		float worth = floor( points * max( exp( -Stale * times ), StaleLeast ) * Double( party, spot ) + 0.5f );
		var combo = Combo[k];
		float kinds = (combo.w > 0f ? combo.y : 0f) + (raises && times == 0 ? 1f : 0f);
		Combo[k] = new Vector4( combo.x + worth, max( kinds, 1f ), raises || combo.x <= 0f ? now : combo.z, combo.w + (raises ? 1f : 0f) );
		return worth;
	}

	[Rolled]
	void Wiped( int k )
	{
		Combo[k] = new Vector4( 0f, 1f, Combo[k].z, 0f );
		for ( int i = 0; i < Kinds; i++ ) Did[k * Kinds + i] = 0;
	}

	/// <summary>The combo is banked: its points times its multiplier go to the score.</summary>
	void Banks( Party party, int k, float now )
	{
		var combo = Combo[k]; var score = Score[k];
		float points = floor( combo.x * combo.y + 0.5f );
		Score[k] = new Vector4( score.x + points, max( score.y, points ), score.z, now );
		Wiped( k );
		Told( Banked, Where( k ), k, -1f, points, now );
		Sfx.At( Sounds.SkateBank, World( party, Where( k ) ), (0.5f + 0.4f * clamp( points / CheerFrom, 0f, 1f )) * Loud( party, k ), 1f + 0.15f * clamp( points / (2f * CheerFrom), 0f, 1f ) );
		if ( points >= CheerFrom ) Sfx.Flat( Sounds.SkateCheer, party.Bot[k] == 0 ? 0.9f : 0.4f, 1f );
	}

	/// <summary>A bail: the combo is lost, and the skater tumbles on the way it was going until it gets up.</summary>
	void Fell( Party party, int k, int other, float now )
	{
		var combo = Combo[k]; var g = RiderGo[k]; var board = Board[k];
		float lost = floor( combo.x * combo.y + 0.5f );
		Wiped( k );
		Score[k] = new Vector4( Score[k].x, Score[k].y, Score[k].z + 1f, Score[k].w );
		Ride[k] = new Vector4( Bailed, now, -1f, 0f );
		Trick[k] = Vector4.Zero; Board[k] = new Vector4( board.x, board.y, board.z, 0f );
		RiderGo[k] = new Vector4( g.x * 0.7f, g.y, g.z * 0.7f, 0f );
		Hand[k] = new Vector4( Hand[k].x, Hand[k].y, 0f, Hand[k].w );
		Told( Bail, Where( k ), k, other, lost, now );
		if ( other < 0 ) Tally[Slipped]++;
		Sfx.At( Sounds.SkateBail, World( party, Where( k ) ), 0.9f * Loud( party, k ), 0.94f + 0.02f * k );
		if ( party.Bot[k] == 0 ) party.Jolt( 0.5f );
	}

	/// <summary>A skater leaves the ground or a rail with a velocity. Off the steep of a pipe, or off its coping, it is turned round in the air and brought back down into the pipe.</summary>
	void Left( Party party, int k, Vector3 v, float y, int from, bool popped, float now )
	{
		var c = Rider[k];
		var at = new Vector2( c.x, c.z );
		var wish = Asked( party, k, now );
		v.y = min( v.y, RiseMost );
		bool rail = from >= SkateTable.Shapes, pushes = length( new Vector2( wish.x, wish.y ) ) > 0.3f;
		int shape = rail ? (Coping( max( from - SkateTable.Shapes, 0 ) ) ? Under( Middle( from ) ) : -1) : from, pipe = -1;
		float turn = 0f, rate = 0f;
		if ( shape >= 0 && SkateTable.Kind[max( shape, 0 )] == SkateTable.Round )
		{
			var way = Way( shape );
			float t = dot( at - Middle( shape ), way ) + SkateTable.Long[shape] * 0.5f;
			if ( rail || (v.y > 1f && t > Lip( shape ) - LipNear) )
			{
				pipe = shape;
				var flat = new Vector2( v.x, v.z );
				float along = flat.x * way.y - flat.y * way.x;
				var down = new Vector2( way.y, -way.x ) * along - way * max( abs( dot( flat, way ) ), 0.5f );
				float want = Wrapped( atan( down.x, down.y ) - c.w );
				turn = abs( want ) < 2.9f ? want : (abs( along ) > 0.3f ? along > 0f : (k & 1) == 0) ? Pi : -Pi;
				rate = abs( turn ) / max( 2f * v.y / Gravity, 0.35f );
			}
		}
		Rider[k] = new Vector4( c.x, y, c.z, c.w );
		RiderGo[k] = new Vector4( v.x, v.y, v.z, 0f );
		Ride[k] = new Vector4( Flying, now, -1f, 0f );
		Air[k] = new Vector4( now, y, from, y );
		From[k] = new Vector4( c.x, c.z, pushes ? atan( wish.x, wish.y ) : rail ? atan( v.x, v.z ) : Roll[k].y, popped ? 1f + Combo[k].w : 0f );
		Spin[k] = new Vector4( turn, rate, 0f, pipe );
		Trick[k] = Vector4.Zero; Board[k] = new Vector4( 0f, 0f, 0f, 1f );
		Hand[k] = new Vector4( Hand[k].x, Hand[k].y, 0f, Hand[k].w );
	}

	/// <summary>The ollie: off the ground along the way it rolls, or off the rail it grinds.</summary>
	void Pops( Party party, int k, float now )
	{
		var c = Rider[k]; var roll = Roll[k];
		float crouch = Ride[k].w, pop = Pop( crouch );
		if ( (int)Ride[k].x == Grinding ) { Ends( party, k, pop, now ); return; }
		var at = new Vector2( c.x, c.z ); var d = Ahead( roll.y );
		float m = dot( Grade( at ), d ), hor = roll.x / sqrt( 1f + m * m );
		Told( Popped, Where( k ), k, -1f, crouch, now );
		Sfx.At( Sounds.SkatePop, World( party, Where( k ) ), (0.6f + 0.3f * crouch) * Loud( party, k ), 0.96f + 0.02f * k );
		Left( party, k, new Vector3( d.x * hor, m * hor + pop, d.y * hor ), c.y + 0.02f, Under( at ), true, now );
	}

	/// <summary>A flip trick is done: its points, less each time and more off a rail, go into the combo.</summary>
	void Does( Party party, int k, int kind, float points, float now )
	{
		float worth = Worth( party, k, kind, points * ((int)Air[k].z >= SkateTable.Shapes ? RailTrick : 1f), On( (int)Air[k].z ), true, now );
		Told( Flipped, Where( k ), k, kind, worth, now );
	}

	/// <summary>A flip trick begins. A small hop with too little air left for it refuses it; a big air does not.</summary>
	void Flips( Party party, int k, int kind, float began, float now )
	{
		var trick = Trick[k];
		if ( kind != Grab && !Big( k ) && Aloft( k ) < Lasts( kind ) * FlipNeeds ) return;
		Trick[k] = new Vector4( kind, began, 0f, trick.w );
		if ( kind != Grab ) Board[k] = new Vector4( 0f, 0f, 0f, 0f );
		Sfx.At( Sounds.SkateFlip, World( party, Where( k ) ), (kind == Grab ? 0.4f : 0.7f) * Loud( party, k ), 0.9f + 0.06f * kind );
	}

	/// <summary>How long before a flying skater comes down, as it flies now (at most 0.9).</summary>
	[Rolled]
	float Aloft( int k )
	{
		var c = Rider[k]; var g = RiderGo[k];
		float lands = 0.9f;
		for ( int i = 1; i <= 17; i++ )
		{
			float t = 0.05f * i;
			if ( lands > 0.85f && c.y + g.y * t - 0.5f * Gravity * t * t <= High( new Vector2( c.x + g.x * t, c.z + g.z * t ) ) ) lands = t;
		}
		return lands;
	}

	/// <summary>The action, once a frame: on the ground and on a rail held it crouches and let go it pops; in the air a press is a flip trick by where the stick is, and held with the stick forward a grab.</summary>
	void Ordered( Party party, int k, float dt, float now )
	{
		var wish = Asked( party, k, now );
		var hand = Hand[k]; var ride = Ride[k];
		bool held = wish.z > 0.5f, was = hand.x > 0.5f, pressed = held && !was;
		int state = (int)ride.x;
		hand.x = held ? 1f : 0f;
		if ( pressed ) hand.y = now;
		if ( state == Bailed ) { hand.z = 0f; Hand[k] = hand; return; }
		if ( state != Flying )
		{
			hand.z = 0f; Hand[k] = hand;
			if ( held )
			{
				ride.w = min( max( ride.w, CrouchFrom ) + dt * (1f - CrouchFrom) / CrouchSeconds, 1f );
				if ( state == Rolling ) { ride.x = Crouched; ride.y = now; }
				Ride[k] = ride;
			}
			else if ( was && ride.w > 0f ) Pops( party, k, now );
			else
			{
				ride.w = max( ride.w - 4f * dt, 0f );
				if ( state == Crouched ) { ride.x = Rolling; ride.y = now; }
				Ride[k] = ride;
			}
			return;
		}
		var trick = Trick[k];
		int kind = (int)trick.x;
		bool busy = kind != NoTrick && trick.z < 1f;
		if ( kind == Grab && busy && !held )
		{
			float seconds = now - trick.y;
			Trick[k] = new Vector4( Grab, trick.y, 1f, trick.w ); Board[k] = new Vector4( 0f, 0f, 0f, 1f );
			if ( seconds >= GrabLeast ) Does( party, k, Grab, GrabPays + GrabASecond * min( seconds, 2f ), now );
			busy = false;
		}
		if ( pressed && !busy && now - Air[k].x > 0.05f )
		{
			var want = Capped( new Vector2( wish.x, wish.y ), 1f );
			float ahead = dot( want, Ahead( From[k].z ) ), side = dot( want, Right( From[k].z ) );
			int asks = length( want ) < 0.3f ? Kickflip : abs( side ) > abs( ahead ) ? (side < 0f ? Heelflip : Shuvit) : ahead < 0f ? Varial : Grab;
			if ( asks == Kickflip || asks == Grab ) hand.z = asks;
			else Flips( party, k, asks, now, now );
		}
		int waits = (int)hand.z;
		if ( waits != NoTrick && !held ) { hand.z = 0f; Flips( party, k, Kickflip, now, now ); }
		else if ( waits != NoTrick && now - hand.y >= TapSeconds ) { hand.z = 0f; Flips( party, k, waits, waits == Grab ? hand.y : now, now ); }
		Hand[k] = hand;
	}

	/// <summary>
	/// Coming down, onto the ground or a rail: what the air was worth, if it is landed. Out of a big air a flip not
	/// far enough through or a spin caught between two half turns is not: nothing is scored, and it is a bail; a small
	/// hop puts them down for nothing. A grab still held is let go of for nothing.
	/// </summary>
	bool Scored( Party party, int k, Vector3 at, int onto, float now )
	{
		var trick = Trick[k]; var air = Air[k]; var from = From[k];
		int kind = (int)trick.x, left = (int)air.z;
		bool busy = kind != NoTrick && trick.z < 1f, big = Big( k );
		float rest = trick.w - Pi * floor( trick.w / Pi + 0.5f );
		bool unfinished = busy && kind != Grab && trick.z < FlipDone, askew = abs( rest ) > SpinSlack;
		if ( big && (unfinished || askew) ) return false;
		bool spot = On( left ) || On( onto ), ramp = left >= 0 && left < SkateTable.Shapes;
		var here = new Vector2( at.x, at.z );
		if ( busy && kind != Grab && !unfinished ) Does( party, k, kind, Pays( kind ), now );
		int halves = askew ? 0 : (int)floor( abs( trick.w ) / Pi + 0.5f );
		if ( halves > 0 ) Told( Spun, at, k, halves, Worth( party, k, SpinKind, SpinPays( halves ) * (left >= SkateTable.Shapes ? RailTrick : 1f), spot, true, now ), now );
		float height = air.w - air.y;
		if ( height >= (ramp ? AirFrom : AirBare) ) Told( Aired, new Vector3( at.x, air.w, at.z ), k, left, Worth( party, k, AirKind, AirPays * height, spot, true, now ), now );
		if ( ramp )
		{
			int shape = SkateTable.Kind[left];
			float flown = length( here - new Vector2( from.x, from.y ) );
			bool other = onto != left, pipes = other && onto >= 0 && onto < SkateTable.Shapes && shape == SkateTable.Round && SkateTable.Kind[clamp( onto, 0, SkateTable.Shapes - 1 )] == SkateTable.Round;
			bool kicker = other && shape == SkateTable.Slope && SkateTable.Long[left] <= SkateTable.Run[left] + 0.01f && flown >= KickerClear;
			bool box = shape == SkateTable.Pyramid && flown >= BoxClear && dot( here - Middle( left ), new Vector2( from.x, from.y ) - Middle( left ) ) < 0f;
			if ( pipes ) { Tally[Crossed]++; Told( Gapped, at, k, left, Worth( party, k, TransferKind, TransferPays, spot, true, now ), now ); }
			else if ( kicker ) Told( Gapped, at, k, left, Worth( party, k, KickerKind, KickerPays, spot, true, now ), now );
			else if ( box ) Told( Gapped, at, k, left, Worth( party, k, BoxKind, BoxPays, spot, true, now ), now );
		}
		if ( from.w > 0.5f && onto < SkateTable.Shapes && Combo[k].w <= from.w - 1f && now - air.x > 0.3f ) Told( Flipped, at, k, NoTrick, Worth( party, k, OllieKind, OlliePays, spot, false, now ), now );
		Most[k] = new Vector4( max( Most[k].x, height ), max( Most[k].y, halves ), Most[k].z, Most[k].w );
		return true;
	}

	/// <summary>The other pipe a pipe's air has come over: far enough up its curve and flying into it (-1: none).</summary>
	[Rolled]
	static int Across( int pipe, Vector2 at, Vector2 v )
	{
		int pick = -1;
		for ( int i = 0; i < SkateTable.Shapes; i++ )
		{
			if ( i == pipe || SkateTable.Kind[i] != SkateTable.Round ) continue;
			var way = Way( i ); var off = at - Middle( i );
			float t = dot( off, way ) + SkateTable.Long[i] * 0.5f;
			if ( t > TransferIn && t < SkateTable.Long[i] && abs( off.x * way.y - off.y * way.x ) < SkateTable.Wide[i] && dot( v, way ) > TransferToward ) pick = i;
		}
		return pick;
	}

	/// <summary>The rail a flying skater is coming down onto: the nearest it is beside, level with and moving roughly along, with some of it still ahead; a little short of its end will do. A pipe's coping does not take one out of that pipe's air: it comes back down into the pipe.</summary>
	[Rolled]
	int Caught( int k, Vector2 at, float y, Vector2 v )
	{
		int left = (int)Air[k].z, pick = -1;
		float fast = length( v ), nearest = RailReach;
		for ( int i = 0; i < SkateTable.Rails; i++ )
		{
			if ( left == SkateTable.Shapes + i ) continue;
			var a = RailFrom( i ); var way = RailWay( i );
			var off = at - a;
			float u = dot( off, way ), beside = abs( off.x * way.y - off.y * way.x ), toward = dot( v, way ), along = abs( toward ), on = toward < 0f ? RailLong( i ) - u : u;
			if ( on < -RailShort || on > RailLong( i ) - RailRest || beside > nearest || abs( y - SkateTable.RailHigh[i] ) > RailTall ) continue;
			if ( along < RailLeast || along < RailAlong * fast ) continue;
			if ( (int)Spin[k].w >= 0 && Coping( i ) ) continue;
			pick = i; nearest = beside;
		}
		return pick;
	}

	/// <summary>A skater locks onto a rail: along it the way it was going, a boardslide if it came down across it; worth more out of an air with a trick in it.</summary>
	void Locks( Party party, int k, int rail, Vector2 v, float now )
	{
		var c = Rider[k];
		var at = new Vector2( c.x, c.z ); var a = RailFrom( rail ); var way = RailWay( rail );
		float u = clamp( dot( at - a, way ), 0f, RailLong( rail ) ), along = dot( v, way ), sense = along < 0f ? -1f : 1f, high = SkateTable.RailHigh[rail];
		float fast = max( abs( along ), min( length( v ), GrindLeast ) );
		bool across = abs( sin( c.w - atan( way.x, way.y ) ) ) > 0.75f, tricked = Combo[k].w > 0.5f && Combo[k].z > Air[k].x + 0.05f;
		var on = a + way * u;
		float bonus = Worth( party, k, GrindKind + rail, tricked ? TrickOn : GrindOn, On( SkateTable.Shapes + rail ), true, now );
		Slide[k] = new Vector4( u, sense * fast, bonus, max( exp( -Stale * (Did[k * Kinds + GrindKind + rail] - 1) ), StaleLeast ) * (across ? SlidePays : 1f) );
		Snap[k] = new Vector4( at.x - on.x, c.y - high, at.y - on.y, 0f );
		Ride[k] = new Vector4( Grinding, now, rail, 0f );
		RiderGo[k] = new Vector4( way.x * sense * fast, 0f, way.y * sense * fast, 0f );
		Trick[k] = Vector4.Zero; Board[k] = new Vector4( 0f, across ? 1.5707963f : 0f, 0f, 1f );
		Hand[k] = new Vector4( Hand[k].x, Hand[k].y, 0f, Hand[k].w );
		Told( Ground, new Vector3( on.x, high, on.y ), k, rail, 0f, now );
		Sfx.At( Sounds.SkateLand, World( party, new Vector3( on.x, high, on.y ) ), 0.5f * Loud( party, k ), 1.25f + 0.02f * k );
	}

	/// <summary>A skater comes off its rail: popped, or dropped off its end; off a coping, back into the pipe.</summary>
	void Ends( Party party, int k, float pop, float now )
	{
		var c = Rider[k]; var slide = Slide[k];
		int rail = (int)Ride[k].z;
		var v = RailWay( rail ) * slide.y;
		if ( Coping( rail ) )
		{
			int pipe = Under( Middle( SkateTable.Shapes + rail ) );
			if ( pipe >= 0 ) v = v * (pop > 0f ? 1f : 0.4f) - Way( pipe ) * CopingOff;
		}
		Told( Ground, Where( k ), k, rail, max( slide.z, 1f ), now );
		if ( pop > 0f )
		{
			Told( Popped, Where( k ), k, rail, Ride[k].w, now );
			Sfx.At( Sounds.SkatePop, World( party, Where( k ) ), (0.6f + 0.3f * Ride[k].w) * Loud( party, k ), 1.02f + 0.02f * k );
		}
		Left( party, k, new Vector3( v.x, pop > 0f ? pop : 1.2f, v.y ), c.y + 0.02f, SkateTable.Shapes + rail, pop > 0f, now );
	}

	/// <summary>A skater on a rail, one step of time: along it, slowing, a metre's points into the combo as it goes, each metre worth more than the last; off at its end, and thrown if it rides off a rail's end too fast.</summary>
	void Slides( Party party, int k, float h, float now )
	{
		var c = Rider[k]; var slide = Slide[k]; var snap = Snap[k]; var tip = Tip[k]; var combo = Combo[k];
		int rail = (int)Ride[k].z;
		var a = RailFrom( rail ); var way = RailWay( rail );
		float sense = slide.y < 0f ? -1f : 1f, fast = max( abs( slide.y ) - GrindDrag * h, 0f ), far = RailLong( rail ), edge = Coping( rail ) ? CopingEnd : 0f;
		float u = slide.x + sense * fast * h, earned = fast * h * GrindPays * slide.w * min( 1f + snap.w / GrindLong, GrindMost ) * Double( party, On( SkateTable.Shapes + rail ) );
		var on = a + way * clamp( u, 0f, far );
		float ease = exp( -22f * h ), heading = c.w + clamp( Wrapped( atan( way.x * sense, way.y * sense ) - c.w ), -Revert * h, Revert * h );
		snap = new Vector4( snap.x * ease, snap.y * ease, snap.z * ease, snap.w + fast * h );
		tip = new Vector4( tip.x * ease, tip.y * ease, tip.z * ease, tip.w * exp( -4f * h ) );
		var leant = Leant( tip, heading, now );
		Rider[k] = new Vector4( on.x + snap.x, SkateTable.RailHigh[rail] + snap.y, on.y + snap.z, heading );
		RiderGo[k] = new Vector4( way.x * sense * fast, 0f, way.y * sense * fast, 0f );
		Slide[k] = new Vector4( u, sense * fast, slide.z + earned, slide.w ); Snap[k] = snap; Tip[k] = tip;
		Lean[k] = new Vector4( leant.x, leant.y, 0f, Lean[k].w );
		Combo[k] = new Vector4( combo.x + earned, combo.y, now, combo.w );
		Most[k] = new Vector4( Most[k].x, Most[k].y, Most[k].z, Most[k].w + fast * h );
		bool over = (sense < 0f && u < edge) || (sense > 0f && u > far - edge);
		if ( !over && fast >= GrindStops ) return;
		Ends( party, k, 0f, now );
		if ( over && fast > GrindWild && edge <= 0f ) Fell( party, k, -1, now );
	}

	/// <summary>A flying skater touches the ground: what it flew with along the ground is what it rolls on with; landed badly, it bails.</summary>
	void Lands( Party party, int k, Vector2 v, float vy, float now )
	{
		var c = Rider[k];
		var at = new Vector2( c.x, c.z );
		var grade = Grade( at );
		var n = normalize( new Vector3( -grade.x, 1f, -grade.y ) ); var v3 = new Vector3( v.x, vy, v.y );
		float into = max( -dot( v3, n ), 0f ), blow = clamp( into / 10f, 0f, 1f );
		var along = v3 + n * into;
		var flat = new Vector2( along.x, along.z );
		float course = length( flat ) > 0.3f ? atan( flat.x, flat.y ) : length( grade ) > 0.2f ? atan( -grade.x, -grade.y ) : c.w;
		bool clean = Scored( party, k, new Vector3( c.x, c.y, c.z ), Under( at ), now );
		Roll[k] = new Vector4( min( length( along ), Fastest ) * (1f - 0.1f * blow), course, 0f, Roll[k].w );
		RiderGo[k] = new Vector4( flat.x, along.y, flat.y, 0f );
		if ( !clean ) { Fell( party, k, -1, now ); return; }
		Ride[k] = new Vector4( Rolling, now, -1f, 0f ); Trick[k] = Vector4.Zero; Board[k] = new Vector4( 0f, 0f, 0f, 1f );
		Hand[k] = new Vector4( Hand[k].x, Hand[k].y, 0f, Hand[k].w );
		if ( Combo[k].x > 0f && Combo[k].z >= Air[k].x ) Combo[k] = new Vector4( Combo[k].x, Combo[k].y, now, Combo[k].w );
		if ( now - Air[k].x < 0.15f ) return;
		Told( Landed, Where( k ), k, -1f, blow, now );
		Sfx.At( Sounds.SkateLand, World( party, Where( k ) ), (0.35f + 0.65f * blow) * Loud( party, k ), 0.95f + 0.02f * k );
		if ( party.Bot[k] == 0 ) party.Jolt( 0.08f + 0.3f * blow );
	}

	/// <summary>
	/// A flying skater, one step of time: it falls, the stick to one side of its flight spins it (let go, the spin
	/// settles on the nearest half turn), the trick in hand turns the board, a pipe's air is turned round and brought
	/// back over the pipe, or, where it has flown over the park's other pipe, carried round the corner and down into
	/// that one. Then the rail or the ground it comes down on.
	/// </summary>
	[Rolled]
	void Flies( Party party, int k, float h, float now )
	{
		var c = Rider[k]; var g = RiderGo[k]; var air = Air[k]; var from = From[k]; var spin = Spin[k]; var trick = Trick[k]; var board = Board[k]; var tip = Tip[k];
		var at = new Vector2( c.x, c.z ); var v = new Vector2( g.x, g.z );
		float vy = g.y, heading = c.w, room = SkateTable.Half - Wall;
		var wish = Asked( party, k, now );
		var want = Capped( new Vector2( wish.x, wish.y ), 1f );
		float side = dot( want, Right( from.z ) ), rest = trick.w - Pi * floor( trick.w / Pi + 0.5f );
		bool spins = from.w > 0.5f || (int)spin.w >= 0;
		float whirl = spins && abs( side ) > SpinFrom ? (side < 0f ? -SpinRate : SpinRate) : clamp( -rest * 10f, -SpinSettle, SpinSettle );
		spin.z = mix( spin.z, whirl, 1f - exp( -16f * h ) );
		float back = clamp( spin.x, -spin.y * h, spin.y * h );
		spin.x -= back;
		heading += spin.z * h + back;
		trick.w += spin.z * h;
		int pipe = (int)spin.w, kind = (int)trick.x;
		int other = pipe >= 0 ? Across( pipe, at, v ) : -1;
		if ( other >= 0 )
		{
			var away = Way( pipe ) * -1f; var down = away * 0.6f - Way( other );
			float lasts = (vy + sqrt( max( vy * vy + 2f * Gravity * max( c.y - SkateTable.High[other], 0.3f ), 0f ) )) / Gravity;
			spin.x = Wrapped( atan( down.x, down.y ) - heading ); spin.y = abs( spin.x ) / max( lasts, 0.25f ); spin.w = other;
			v += away * max( TransferOut - dot( v, away ), 0f );
			pipe = other;
		}
		if ( pipe >= 0 )
		{
			var way = Way( pipe );
			float t = dot( at - Middle( pipe ), way ) + SkateTable.Long[pipe] * 0.5f;
			float aim = clamp( (Lip( pipe ) - LipIn - t) * 6f, -2.5f, 2.5f );
			v += way * ((aim - dot( v, way )) * (1f - exp( -10f * h )));
		}
		else tip = new Vector4( tip.x * exp( -2.5f * h ), tip.y * exp( -2.5f * h ), tip.z, tip.w );
		tip = new Vector4( tip.x, tip.y, tip.z * exp( -8f * h ), tip.w * exp( -4f * h ) );
		vy -= Gravity * h;
		var to = at + v * h;
		float y = c.y + vy * h;
		if ( abs( to.x ) > room ) { to.x = clamp( to.x, -room, room ); v.x *= -AirBounce; }
		if ( abs( to.y ) > room ) { to.y = clamp( to.y, -room, room ); v.y *= -AirBounce; }
		float ground = High( to );
		if ( y < ground - StepUp ) { to = at; v *= -AirBounce; ground = High( at ); }
		air.w = max( air.w, y );
		if ( kind != NoTrick && trick.z < 1f )
		{
			if ( kind == Grab )
			{
				trick.z = min( (now - trick.y) / GrabFull, 0.99f );
				board = new Vector4( 0f, 0f, 0.5f * smoothstep( 0f, 0.15f, now - trick.y ), 1f );
			}
			else
			{
				trick.z = clamp( (now - trick.y) / Lasts( kind ), 0f, 1f );
				board = trick.z >= 1f ? new Vector4( 0f, 0f, 0f, 1f ) : Turned( kind, trick.z );
			}
		}
		bool done = kind != NoTrick && kind != Grab && trick.z >= 1f && Trick[k].z < 1f;
		bool lands = y <= ground && (vy <= 0.5f || now - air.x > 0.1f);
		if ( y < ground ) y = ground;
		var leant = Leant( tip, heading, now );
		Rider[k] = new Vector4( to.x, y, to.y, heading );
		RiderGo[k] = new Vector4( v.x, vy, v.y, spin.z + (spin.x != 0f ? (spin.x < 0f ? -spin.y : spin.y) : 0f) );
		Air[k] = air; Spin[k] = spin; Trick[k] = trick; Board[k] = board; Tip[k] = tip;
		Lean[k] = new Vector4( leant.x, leant.y, 0f, Lean[k].w );
		if ( done ) Does( party, k, kind, Pays( kind ), now );
		bool ready = kind == NoTrick || kind == Grab || trick.z >= FlipDone;
		int rail = !lands && ready && vy <= 1f && now - air.x > 0.12f && abs( rest ) <= SpinSlack ? Caught( k, to, y, v ) : -1;
		if ( rail >= 0 && Scored( party, k, new Vector3( to.x, y, to.y ), SkateTable.Shapes + rail, now ) ) Locks( party, k, rail, v, now );
		else if ( lands ) Lands( party, k, v, vy, now );
	}

	/// <summary>
	/// A rolling skater, one step of time. It is a speed along a course over the ground: the course turns toward the
	/// stick, the faster the wider; a foot pushes it up to its cruising speed; a slope it climbs slows it, one it
	/// rolls down speeds it up by more, and across one it is pulled round downhill. A wall or a step too high turns it
	/// away; where the ground falls from under it, at a lip or an edge, it flies, popped if it was crouched.
	/// </summary>
	[Rolled]
	void Rides( Party party, int k, float h, float now )
	{
		var c = Rider[k]; var roll = Roll[k]; var lean = Lean[k]; var tip = Tip[k]; var hand = Hand[k];
		var at = new Vector2( c.x, c.z );
		bool mine = party.Bot[k] == 0, crouched = (int)Ride[k].x == Crouched, opposed = false;
		float w = roll.x, course = roll.y, rate = RiderGo[k].w, turn = 0f, heading = c.w, room = SkateTable.Half - Wall, off = 0f;
		if ( c.y > High( at ) + 0.15f )
		{
			var fall = Ahead( course ) * w;
			Left( party, k, new Vector3( fall.x, 0f, fall.y ), c.y, -1, false, now );
			return;
		}
		var wish = Asked( party, k, now );
		var want = Capped( new Vector2( wish.x, wish.y ), 1f );
		var grade = Grade( at );
		float pushed = length( want ), steep = length( grade );
		if ( pushed > 0.15f )
		{
			off = Wrapped( atan( want.x, want.y ) - course );
			opposed = abs( off ) > Opposed;
			if ( !opposed || steep < Steep )
			{
				float most = mix( Pivot, min( w / TurnRadius, mix( TurnSlow, TurnFast, smoothstep( 3f, 9f, w ) ) ), smoothstep( 0.4f, 1.8f, w ) );
				turn = clamp( off * (mine ? HandGain : SteerGain), -1f, 1f ) * most * (opposed ? 1.5f : 1f);
				if ( opposed ) w = max( w - Slash * h, 0f );
			}
		}
		rate = mix( rate, turn, 1f - exp( -TurnQuick * h ) );
		course += rate * h;
		var d = Ahead( course );
		float m = dot( grade, d ), across = dot( grade, Right( course ) );
		w -= (m > 0f ? GravUp : GravDown) * m / sqrt( 1f + m * m ) * h;
		course -= GravDown * across / sqrt( 1f + steep * steep ) / max( w, 1.2f ) * h;
		if ( w < 0f )
		{
			if ( steep > 0.15f ) { course = atan( -grade.x, -grade.y ); w = -w; }
			else w = 0f;
		}
		float top = Cruise * smoothstep( 0f, 0.8f, pushed );
		if ( pushed > 0.15f && !crouched && steep < 0.5f * Steep && abs( off ) < 1.6f && w < top - 0.4f && now - lean.w >= StrokeEvery )
		{
			lean.w = now;
			Told( Pushed, Where( k ), k, -1f, 1f, now );
			Sfx.At( Sounds.SkatePush, World( party, Where( k ) ), 0.5f * Loud( party, k ), 0.95f + 0.02f * k );
		}
		bool stroke = !crouched && steep < Steep && now - lean.w < StrokeLong;
		if ( stroke && w < top ) w = min( w + mix( PushStart, PushPull, clamp( w / Cruise, 0f, 1f ) ) * h, top );
		w = min( max( w - (pushed > 0.15f ? (w > Cruise ? Over : Drag) : Coast) * h, 0f ), Fastest );

		d = Ahead( course ); m = dot( grade, d );
		float hor = w / sqrt( 1f + m * m ), climb = m * hor;
		var to = at + d * (hor * h);
		var n = Vector2.Zero;
		if ( abs( to.x ) > room ) n.x = to.x < 0f ? -1f : 1f;
		if ( abs( to.y ) > room ) n.y = to.y < 0f ? -1f : 1f;
		float ground = High( to );
		if ( n.x == 0f && n.y == 0f && ground > c.y + StepUp )
		{
			if ( High( at + new Vector2( d.x < 0f ? -Probe : Probe, 0f ) ) > c.y + StepUp ) n.x = d.x < 0f ? -1f : 1f;
			if ( High( at + new Vector2( 0f, d.y < 0f ? -Probe : Probe ) ) > c.y + StepUp ) n.y = d.y < 0f ? -1f : 1f;
			if ( n.x == 0f && n.y == 0f ) n = d;
		}
		bool walled = n.x != 0f || n.y != 0f;
		if ( walled )
		{
			n = normalize( n );
			var v = d * hor;
			float into = dot( v, n );
			if ( into > 0f ) v -= n * (into * (1f + WallBounce));
			to = new Vector2( clamp( at.x + v.x * h, -room, room ), clamp( at.y + v.y * h, -room, room ) );
			if ( High( to ) > c.y + StepUp ) { v *= -WallBounce; to = new Vector2( clamp( at.x, -room, room ), clamp( at.y, -room, room ) ); }
			w = length( v );
			if ( w > 0.2f ) course = atan( v.x, v.y );
			ground = High( to ); d = Ahead( course ); hor = w; climb = 0f;
			if ( into > 2f && now - hand.w > 0.3f )
			{
				hand.w = now; tip.w = max( tip.w, 0.12f );
				Told( Bumped, Where( k ), k, -1f, clamp( into / 8f, 0f, 1f ), now );
				Sfx.At( Sounds.SkateBump, World( party, Where( k ) ), clamp( into / 7f, 0.3f, 1f ) * Loud( party, k ), 0.9f + 0.02f * k );
				if ( mine ) party.Jolt( clamp( into / 14f, 0.1f, 0.4f ) );
			}
		}
		float next = (High( to + d * 0.1f ) - ground) / 0.1f, after = w * next / sqrt( 1f + next * next );
		bool drops = ground < c.y + climb * h - 0.1f, lips = climb - after > LaunchBy && w > 1.5f;
		heading += clamp( Wrapped( course - heading ), -Revert * h, Revert * h );
		var lie = steep > 1e-3f ? grade * (-atan( steep ) / steep) : Vector2.Zero;
		float eased = 1f - exp( -16f * h );
		tip = new Vector4( mix( tip.x, lie.x, eased ), mix( tip.y, lie.y, eased ), mix( tip.z, clamp( rate * w * 0.035f, -0.4f, 0.4f ), 1f - exp( -10f * h ) ), tip.w * exp( -4f * h ) );
		var leant = Leant( tip, heading, now );
		Roll[k] = new Vector4( w, course, 0f, roll.w ); Tip[k] = tip; Hand[k] = new Vector4( Hand[k].x, Hand[k].y, Hand[k].z, hand.w );
		Lean[k] = new Vector4( leant.x, leant.y, stroke ? 1f : 0f, lean.w );
		Most[k] = new Vector4( Most[k].x, Most[k].y, max( Most[k].z, w ), Most[k].w );
		if ( drops || lips )
		{
			bool pops = crouched && climb > 0.5f;
			float crouch = Ride[k].w;
			Rider[k] = new Vector4( to.x, c.y, to.y, heading );
			if ( pops )
			{
				Told( Popped, Where( k ), k, -1f, crouch, now );
				Sfx.At( Sounds.SkatePop, World( party, Where( k ) ), (0.6f + 0.3f * crouch) * Loud( party, k ), 0.96f + 0.02f * k );
			}
			Left( party, k, new Vector3( d.x * hor, climb + (pops ? LipPop * Pop( crouch ) : 0f), d.y * hor ), max( c.y + climb * h, ground + 0.02f ), Under( at ), pops, now );
			return;
		}
		Rider[k] = new Vector4( to.x, ground, to.y, heading );
		RiderGo[k] = new Vector4( d.x * hor, climb, d.y * hor, rate );
	}

	/// <summary>A bailed skater, one step of time: it falls if it is in the air, slides to a stop, and after a while is up again where it lies.</summary>
	void Lies( Party party, int k, float h, float now )
	{
		var c = Rider[k]; var g = RiderGo[k];
		var at = new Vector2( c.x, c.z ); var v = new Vector2( g.x, g.z );
		float vy = g.y, ground = High( at ), room = SkateTable.Half - Wall;
		bool up = c.y > ground + 0.03f;
		if ( !up )
		{
			var grade = Grade( at );
			v = (v - grade * (Gravity * h / (1f + dot( grade, grade )))) * exp( -BailDrag * h );
		}
		var to = at + v * h;
		if ( abs( to.x ) > room ) { to.x = clamp( to.x, -room, room ); v.x = 0f; }
		if ( abs( to.y ) > room ) { to.y = clamp( to.y, -room, room ); v.y = 0f; }
		float next = High( to ), y = next;
		if ( next > c.y + StepUp ) { to = at; v *= -0.2f; next = ground; y = max( c.y, ground ); }
		if ( up || next < c.y - 0.05f )
		{
			vy -= Gravity * h;
			y = max( c.y + vy * h, next );
		}
		if ( y <= next ) vy = 0f;
		Rider[k] = new Vector4( to.x, y, to.y, c.w + g.w * h );
		RiderGo[k] = new Vector4( v.x, vy, v.y, g.w * exp( -3f * h ) );
		if ( now - Ride[k].y < BailSeconds || y > next + 0.03f ) return;
		float fast = length( v );
		Ride[k] = new Vector4( Rolling, now, -1f, 0f );
		Roll[k] = new Vector4( fast, fast > 0.3f ? atan( v.x, v.y ) : c.w, 0f, now + BailSpares );
		Trick[k] = Vector4.Zero; Board[k] = new Vector4( 0f, 0f, 0f, 1f );
	}

	/// <summary>A knock changes a skater's way: on the ground its course and its speed, in the air its flight; one on a rail keeps to it.</summary>
	void Shoved( int k, Vector2 v )
	{
		int state = (int)Ride[k].x;
		if ( state == Grinding ) return;
		RiderGo[k] = new Vector4( v.x, RiderGo[k].y, v.y, RiderGo[k].w );
		if ( state == Flying ) return;
		Roll[k] = new Vector4( length( v ), length( v ) > 0.3f ? atan( v.x, v.y ) : Roll[k].y, 0f, Roll[k].w );
		Tip[k] = new Vector4( Tip[k].x, Tip[k].y, Tip[k].z, 0.22f );
	}

	/// <summary>Skaters are solid. Two on the ground that touch are parted, trade what they were closing at and wobble; one in the air or on a rail that is run into hard bails.</summary>
	[Rolled]
	void Knocked( Party party, float now )
	{
		for ( int i = 0; i < party.Players; i++ )
			for ( int j = i + 1; j < party.Players; j++ )
			{
				if ( !In( party, i ) || !In( party, j ) ) continue;
				int si = (int)Ride[i].x, sj = (int)Ride[j].x;
				if ( si == Bailed || sj == Bailed ) continue;
				var a = Rider[i]; var b = Rider[j];
				if ( abs( a.y - b.y ) > BumpTall ) continue;
				var apart = new Vector2( b.x - a.x, b.z - a.z );
				float far = length( apart );
				if ( far >= 2f * Girth ) continue;
				var n = far > 1e-3f ? apart / far : Ahead( a.w );
				var va = new Vector2( RiderGo[i].x, RiderGo[i].z ); var vb = new Vector2( RiderGo[j].x, RiderGo[j].z );
				float overlap = 2f * Girth - far, closing = dot( va - vb, n );
				float gives = si == Grinding ? 0f : sj == Grinding ? 1f : 0.5f, takes = sj == Grinding ? 0f : si == Grinding ? 1f : 0.5f;
				Rider[i] = new Vector4( a.x - n.x * overlap * gives, a.y, a.z - n.y * overlap * gives, a.w );
				Rider[j] = new Vector4( b.x + n.x * overlap * takes, b.y, b.z + n.y * overlap * takes, b.w );
				if ( closing <= 0f ) continue;
				bool ai = si == Flying || si == Grinding, aj = sj == Flying || sj == Grinding, mine = party.Bot[i] == 0 || party.Bot[j] == 0;
				var mid = new Vector3( (a.x + b.x) * 0.5f, (a.y + b.y) * 0.5f, (a.z + b.z) * 0.5f );
				if ( (ai || aj) && closing > BumpBails )
				{
					if ( ai && now >= Roll[i].w ) Fell( party, i, j, now );
					if ( aj && now >= Roll[j].w ) Fell( party, j, i, now );
				}
				float blow = (1f + BumpBounce) * closing * 0.5f;
				if ( (int)Ride[i].x != Bailed ) Shoved( i, va - n * blow );
				if ( (int)Ride[j].x != Bailed ) Shoved( j, vb + n * blow );
				if ( closing < 1.2f || now - Hand[i].w < 0.3f || now - Hand[j].w < 0.3f ) continue;
				Hand[i] = new Vector4( Hand[i].x, Hand[i].y, Hand[i].z, now );
				Hand[j] = new Vector4( Hand[j].x, Hand[j].y, Hand[j].z, now );
				Told( Bumped, mid, i, j, clamp( closing / 8f, 0f, 1f ), now );
				Sfx.At( Sounds.SkateBump, World( party, mid ), clamp( closing / 7f, 0.3f, 1f ) * (mine ? 1f : 0.45f), 0.9f + 0.03f * ((i + j) & 3) );
				if ( mine ) party.Jolt( clamp( closing / 16f, 0.1f, 0.4f ) );
			}
	}

	/// <summary>A coping taken from the pipe: a skater rolling up to the lip turned along it locks onto it, unless it is crouched to pop off the lip.</summary>
	[Rolled]
	void Stalls( Party party, int k, float now )
	{
		var c = Rider[k]; var roll = Roll[k];
		var at = new Vector2( c.x, c.z ); var d = Ahead( roll.y );
		int pick = -1;
		if ( c.y < 1f || roll.x < 1.5f || (int)Ride[k].x == Crouched ) return;
		for ( int i = 0; i < SkateTable.Rails; i++ )
		{
			var a = RailFrom( i ); var way = RailWay( i );
			var off = at - a;
			float u = dot( off, way ), beside = abs( off.x * way.y - off.y * way.x );
			if ( u < CopingEnd || u > RailLong( i ) - CopingEnd || beside > 0.45f || c.y < SkateTable.RailHigh[i] - 0.45f || abs( dot( d, way ) ) < CopingFrom ) continue;
			if ( Coping( i ) ) pick = i;
		}
		if ( pick < 0 ) return;
		Air[k] = new Vector4( now, c.y, Under( at ), c.y ); From[k] = new Vector4( c.x, c.z, roll.y, 0f ); Trick[k] = Vector4.Zero;
		Locks( party, k, pick, d * max( roll.x, CopingLeast ), now );
	}

	/// <summary>A combo is banked once its skater has rolled clean for a while; and what the tests stage.</summary>
	[Rolled]
	void Minded( Party party, float now )
	{
		if ( TestBail > 0f && !BailStaged && Elapsed >= TestBail ) { BailStaged = true; if ( (int)Ride[1].x != Bailed ) Fell( party, 1, -1, now ); }
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( !In( party, k ) ) continue;
			int state = (int)Ride[k].x;
			if ( (state == Rolling || state == Crouched) && Combo[k].x > 0f && now - Combo[k].z >= BankAfter ) Banks( party, k, now );
		}
	}

	/// <summary>The spot moves round the park: every so often another part of it, a good way from the last, counts double for a while.</summary>
	void Spots( Party party, float now )
	{
		int total = SkateTable.Shapes + SkateTable.Rails;
		if ( TestSpot > 0 )
		{
			if ( SpotTurn >= 0 ) return;
			SpotTurn = 0; Spot = min( TestSpot, total ) - 1; SpotAt = now; SpotUntil = now + 1e6f;
		}
		else
		{
			if ( Spot >= 0 && now >= SpotUntil ) Spot = -1;
			float t = Elapsed - SpotFirst;
			int turn = (int)floor( t / SpotEvery );
			float into = t - turn * SpotEvery;
			if ( t < 0f || turn == SpotTurn ) return;
			SpotTurn = turn;
			if ( into >= SpotLasts ) return;
			Spot = (party.Luck % total + turn * 4) % total; SpotAt = now - into; SpotUntil = SpotAt + SpotLasts;
		}
		var mid = Middle( Spot );
		Told( Spotted, new Vector3( mid.x, Tall( Spot ), mid.y ), -1, Spot, 1f, now );
		Sfx.Flat( Sounds.SkateSpot, 0.8f, 1f );
	}

	[Rolled]
	void Ranked( Party party )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ )
				if ( j != k && (Score[j].x > Score[k].x || (Score[j].x == Score[k].x && (Score[j].z < Score[k].z || (Score[j].z == Score[k].z && j < k)))) ) ahead++;
			Rank[k] = k < party.Players ? ahead : k;
		}
	}

	/// <summary>The human's own wheels, louder and higher the faster and silent in the air, the nearest other's, and the scrape of a grind.</summary>
	[Rolled]
	void Heard( Party party, bool live, float dt, float now )
	{
		int ear = -1;
		for ( int k = 0; k < party.Players; k++ ) if ( party.Bot[k] == 0 && ear < 0 ) ear = k;
		var from = ear >= 0 ? new Vector2( Rider[ear].x, Rider[ear].z ) : Vector2.Zero;
		float own = 0f, ownPitch = 1f, near = 0f, nearPitch = 1f, grind = 0f;
		if ( live )
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( !In( party, k ) ) continue;
				int state = (int)Ride[k].x;
				float pace = min( Roll[k].x / Cruise, 1.8f );
				float loud = state == Rolling || state == Crouched ? 0.42f * min( pace, 1.3f ) : 0f, pitch = 0.75f + 0.45f * pace;
				float scrapes = state == Grinding ? 0.5f + 0.4f * clamp( abs( Slide[k].y ) / 7f, 0f, 1f ) : 0f;
				if ( k == ear ) { own = loud; ownPitch = pitch; grind = max( grind, scrapes ); continue; }
				float far = length( new Vector2( Rider[k].x, Rider[k].z ) - from ), fade = 0.6f / (1f + far * far / 40f);
				loud *= fade; grind = max( grind, scrapes * fade );
				if ( loud > near ) { near = loud; nearPitch = pitch * 1.06f; }
			}
		float ease = 1f - exp( -10f * dt ), gain = Profile.Gain( Profile.Effects );
		Wheels = new Vector4( mix( Wheels.x, own, 1f - exp( -(own < Wheels.x ? 30f : 10f) * dt ) ), mix( Wheels.y, ownPitch, ease ), mix( Wheels.z, near, ease ), mix( Wheels.w, nearPitch, ease ) );
		Scrape = mix( Scrape, grind, 1f - exp( -25f * dt ) );
		Vol.Loop2D( RollVoice, Sounds.SkateRoll, max( Wheels.x * gain, 0.002f ), Wheels.y );
		Vol.Loop2D( NearVoice, Sounds.SkateRoll, max( Wheels.z * gain, 0.002f ), Wheels.w );
		Vol.Loop2D( GrindVoice, Sounds.SkateGrind, max( Scrape * 0.6f * gain, 0.002f ), 0.92f + 0.2f * Scrape );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Skate;
		bool coming = party.Floor == Party.Skate - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set || (here && Elapsed > TestElapsed && party.Phase == Party.Intro) ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool playing = party.Phase == Party.Play && !Ended;
		if ( party.Phase == Party.Play ) Elapsed = party.Since + TestElapsed;
		if ( (party.Phase == Party.Break || party.Phase == Party.Fall) && !Broke ) { Broke = true; BrokeAt = now; }
		if ( playing )
		{
			int steps = clamp( (int)ceil( dt / 0.0125f ), 1, 4 );
			float h = dt / steps;
			Spots( party, now );
			for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) ) Ordered( party, k, dt, now );
			for ( int s = 0; s < steps; s++ )
			{
				float at = now - dt + h * (s + 1);
				for ( int k = 0; k < party.Players; k++ )
				{
					if ( !In( party, k ) ) continue;
					int state = (int)Ride[k].x;
					if ( state == Flying ) Flies( party, k, h, at );
					else if ( state == Grinding ) Slides( party, k, h, at );
					else if ( state == Bailed ) Lies( party, k, h, at );
					else { Rides( party, k, h, at ); if ( (int)Ride[k].x != Flying ) Stalls( party, k, at ); }
				}
				Knocked( party, at );
			}
			Minded( party, now );
			party.Bounds( new Vector4( 0f, 0f, SkateTable.Half - 1f, 0f ), Vector4.Zero );
		}
		Ranked( party );
		Heard( party, party.Phase == Party.Intro || party.Phase == Party.Play, dt, now );
		if ( !playing || max( party.RoundSeconds - Elapsed, 0f ) >= 0.12f ) return;
		Ended = true;
		for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) && Combo[k].x > 0f && (int)Ride[k].x != Bailed ) Banks( party, k, now );
		Ranked( party );
		for ( int k = 0; k < party.Players; k++ ) party.Placed( k, Rank[k] + 1 );
		party.Finish();
	}
}
