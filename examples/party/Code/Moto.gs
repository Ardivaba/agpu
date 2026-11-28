using static Sandbox.Gpu.Glsl;

/// <summary>
/// The dirt track: every seat on a motocross bike, racing side by side in lanes along a course of ramps, whoops, mud
/// and oil that scrolls past, seen from the side. Whoever is furthest along rides at the picture's right edge;
/// whoever falls back rides the faster for it, and at the picture's left is carried along. Nobody goes out: the
/// storey is placed by who is furthest along when the time is up. Pushing the stick forward (toward the picture's right) is full throttle, which heats the
/// engine until it stalls; let alone the bike cruises; pushed back it brakes. Up and down change lane. Off a ramp a
/// bike flies, and forward and back tip it: landed with its wheels to the ground it keeps its speed, landed badly it
/// crashes. The action held lifts the front wheel: the higher it stands the faster the bike goes, fastest at the point
/// where it balances, and past that it goes over backwards unless the brake brings it down. A bike with its wheel up
/// goes down when another changes into its lane beside it; one with both wheels on the ground cannot be moved, and
/// whoever tries is turned back and slowed. A crash throws the rider off; they run back, pick the bike up and ride on. This component moves every body here; Party copies Body() and Going(). The course is
/// MotoTable (tools/moto-table.mjs).
/// </summary>
[Title( "Moto" ), Category( "Party" ), Icon( "two_wheeler" ), Order( 33 )]
public sealed class Moto : GpuComponent
{
	public const int Events = 16, Window = 6;
	public const int Riding = 0, Flying = 1, Tumbling = 2, Running = 3, Mounting = 4, Stalled = 5;
	public const int Jumped = 1, Landed = 2, Crashed = 3, Kicked = 4, Shoved = 5, Walled = 6, Overheated = 7, Cooled = 8, Boosted = 9, Muddied = 10, Slipped = 11, Mounted = 12, Passed = 13, Wobbled = 14;
	public const int EngineVoice = 16, NearVoice = 17, MudVoice = 6;
	public const float Lights = 3f;
	public const float Pushed = 0.4f, Long = 1.8f, Beside = 0.9f, Tall = 0.8f;
	public const float Cruise = 8.5f, Open = 12.5f, Faster = 2f, Fastest = 5f, Pull = 9f, Taper = 0.55f, Brake = 16f, Slowest = 3f, Ease = 5f, Least = 1.5f;
	public const float Gravity = 20f, Climb = 6f, LaunchBy = 0.9f, RiseMost = 7.5f, StepUp = 0.4f;
	public const float HeatOpen = 0.18f, HeatMine = 0.75f, CoolCruise = 0.1f, CoolBrake = 0.22f, CoolAir = 0.1f, StallSeconds = 2f, StallMine = 1.4f, StallHeat = 0.45f, StallDrag = 6f;
	public const float MudCruise = 4.5f, MudOpen = 7.5f, MudDrag = 14f, MudHeat = 2f, SkimFrom = 9f, WhoopSlow = 6f, SkimNose = 0.22f, BoostBy = 4.5f, BoostSeconds = 0.9f;
	public const float TipRate = 2.4f, TipQuick = 12f, NoseDown = -0.6f, NoseUp = 0.85f;
	public const float BigAir = 0.6f, Perfect = 0.14f, PerfectMine = 0.2f, TolDown = 0.55f, TolUp = 0.7f, TolMine = 0.2f, LandLoss = 0.45f, Burst = 1.5f;
	public const float SlideGain = 18f, SlideMost = 10f, RepeatFirst = 0.32f, Repeat = 0.18f, WobbleFades = 1.1f;
	public const float WheelPower = 13f, WheelWeight = 9f, WheelDamp = 2.2f, WheelBrake = 22f, WheelFrom = 3.5f, Balance = 1f, Flip = 1.28f, FlipMine = 1.42f, Risk = 0.22f, WheelBy = 4f, WheelPull = 0.7f, Barge = 0.82f;
	public const float Draft = 1.5f, DraftTo = 6f, Chase = 5f, ChaseFrom = 4f;
	public const float TumbleSeconds = 1f, TumbleMine = 0.85f, RunSpeed = 6f, RunMost = 0.9f, MountSeconds = 0.45f, Spared = 1.2f, Lying = 1.35f;
	public const float ObstacleFrom = 0.45f, ObstacleFor = 1.5f, Careless = 7f;
	public const float StartWindow = 0.5f, StartMine = 0.75f, SpinFrom = 1.2f, SpinMine = 1.6f, SpinSeconds = 0.8f, StartBurst = 6.5f, StartLate = 0.4f;
	public const float Knee = 4f, Ahead = 2f, Clear = 2.1f;

	/// <summary>Start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>The bots do nothing.</summary>
	[Property] public bool TestStill { get; set; }
	/// <summary>Seat 0 pushes its stick this way whatever its keys or its bot say (x: along the course, z: across it; both 0: as they say).</summary>
	[Property] public float TestWishX { get; set; }
	[Property] public float TestWishZ { get; set; }
	/// <summary>Seat 0 is ridden as a beginner at the keys rides: right held down from the gate on, and a tap to another lane every so many seconds, only the eight ways the keys push (0: off).</summary>
	[Property] public float TestKeys { get; set; }
	/// <summary>The bots ride themselves: wide open until the engine is hot, the nose tipped to the ground they come down on (2: seat 0 as well).</summary>
	[Property] public int TestAuto { get; set; }
	/// <summary>Every seat starts this many metres further along the course, going this fast, its engine this hot (0..1).</summary>
	[Property] public float TestAhead { get; set; }
	[Property] public float TestSpeed { get; set; }
	[Property] public float TestHeat { get; set; }
	/// <summary>Seat 0 starts in this lane (1 the far one; 0: its own).</summary>
	[Property] public int TestLane { get; set; }
	/// <summary>Seats 0 and 1 start side by side: 1: seat 1 in the far lane and seat 0 next to it, seat 0 a push from its lane; 2: seat 0 in the far lane and seat 1 next to it.</summary>
	[Property] public int TestPair { get; set; }
	/// <summary>Seat 0 holds its front wheel about this high (radians; 0: only as it asks).</summary>
	[Property] public float TestWheelie { get; set; }
	/// <summary>Every bot does (0: as they like).</summary>
	[Property] public float TestWheelies { get; set; }
	/// <summary>Seat 1 crashes this many seconds into the round (0: never).</summary>
	[Property] public float TestCrash { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public bool Opened;           // the lights have gone out and the race is on
	[Local] public bool Ended;            // the places have been sent
	[Local] public bool Broke;            // the storey has begun to break
	[Local] public float BrokeAt;         // Clock it did
	[Local] public float Scroll;          // metres along the course of the picture's middle (x = 0)
	[Local] public float Pace;            // how fast the picture is scrolling just now (metres a second)
	[Local] public int Head;              // the first piece that has not yet left the picture on the left
	[Local] public int EventNext;
	[Local] public float GoAt;            // Clock the gate dropped
	[Local] public int Beeps;             // the lights that have been heard
	[Local] public int Laps;              // how often the course has been ridden to its end and begun again (every metre along it then drops by MotoTable.Length)
	[Local] public int Leader;            // the seat that leads (-1: nobody yet)
	[Local] public float Front;           // metres along the course of whoever is furthest along: the further behind that a bike is (from ChaseFrom to MotoTable.Span), the more its top speed is raised, by up to Chase
	[Local] public bool CrashStaged;
	[Local] public Vector4 Revs;          // the two engine voices: the human's volume, pitch, the nearest other's volume, pitch
	[Local] public float Mire;            // the mud's volume
	[Buffer( Party.Max )] public Vector4[] Bike;     // metres along the course, its height above the storey's floor, across the track (z: lane l is at LaneAt( l )), its pitch (radians, nose up above 0; a crashed bike's turns on as it cartwheels)
	[Buffer( Party.Max )] public Vector4[] BikeGo;   // its speed along the course, its speed up, its speed across, how fast it is pitching
	[Buffer( Party.Max )] public Vector4[] Ride;     // what it is doing (Riding .. Stalled), Clock it began that, the lane it is in or making for, how hot its engine is 0..1
	[Buffer( Party.Max )] public Vector4[] Rider;    // while off the bike, where the rider is: metres along the course, height, across, heading (radians, 0 = +z); on it, as Bike
	[Buffer( Party.Max )] public Vector4[] Lean;     // the bike's roll into a lane change (radians; Lying while it lies crashed), its wobble 0..1, 1 = its throttle is wide open, -10
	[Buffer( Party.Max )] public Vector4[] Kick;     // the side it last rode a rider down on (-1 toward lane 0, 1 away), the seat that was (-1: none), Clock it was last ridden down, the seat that did (-1: none)
	[Buffer( Party.Max )] public Vector4[] Wheel;    // how far its front wheel is up off the ground's own slope (radians), how fast that is turning, 0, 0
	[Buffer( Party.Max )] public Vector4[] Tally;    // its crashes, kicks landed, riders it has put into the wall, the most it has led by (metres)
	[Buffer( Party.Max )] public int[] Rank;         // its place now, 0 the furthest along
	[Buffer( Events )] public Vector4[] Event;       // metres along the course, across the track, Clock (0: none), what happened (Jumped ..)
	[Buffer( Events )] public Vector4[] EventIs;     // the seat, the other seat (Crashed: who caused it; Kicked: who was struck; Shoved: who it was shoved into; Walled: who kicked; Passed: who led before; Wobbled: who it touched) or the piece (Jumped, Cooled, Boosted, Muddied, Slipped; Boosted off the gate: -1) (-1: none), its height above the floor, how hard 0..1 (Landed: how clean, 1 = both wheels)
	[Buffer( Party.Max )] public Vector4[] Hand;     // the way its stick was pushed across the track a frame ago (-1, 0, 1), Clock from which a held push counts its next lane, 1 while its action was held, Clock it last jostled
	[Buffer( Party.Max )] public Vector4[] Air;      // Clock it last left the ground, the height it left at, the piece it left (-1: none), the highest it has been above the ground under it in this air
	[Buffer( Party.Max )] public Vector4[] Spur;     // Clock until which a boost carries it (a booster, a good start, a clean landing), until which its engine is stalled, until which its back wheel spins, until which nothing can knock it down (just back on the bike)
	[Buffer( Party.Max )] public Vector4[] Mark;     // the piece that last acted on it (-1: none), 1 = it is in mud, on whoops 1 = it skims them and -1 = they shake it, how far it is in another's draft 0..1
	[Buffer( Party.Max )] public Vector4[] Toss;     // off the bike: the rider's own speed along the course, up, across, 0
	[Buffer( Party.Max )] public Vector4[] Gate;     // the second of the round it began to hold its throttle open under the lights (0: it does not), how its start went (1 a good one, -1 wheelspin, 0 neither), 1 = that is settled, 1 = it was braking on the ground a moment ago
	[Buffer( Party.Max )] public float[] Owed;       // while it is carried at the picture's left edge, the metres it has been carried so far (0 once it rides Clear of the edge): Rank goes by its metres along the course less these, so among the carried whoever owes least is placed first

	/// <summary>The middle of a lane across the track (z).</summary>
	public static float LaneAt( float lane ) => (lane - (MotoTable.Lanes - 1) * 0.5f) * MotoTable.Lane;
	/// <summary>The lane a spot across the track is in.</summary>
	public static int LaneOf( float across ) => clamp( (int)floor( across / MotoTable.Lane + MotoTable.Lanes * 0.5f ), 0, MotoTable.Lanes - 1 );
	/// <summary>A piece's height d metres into it.</summary>
	public static float Rise( int piece, float d )
	{
		float far = MotoTable.Long[piece], high = MotoTable.High[piece];
		int kind = MotoTable.Kind[piece];
		if ( d < 0f || d > far ) return 0f;
		if ( kind == MotoTable.Ramp ) return d < far * 0.6f ? high * d / (far * 0.6f) : high * (far - d) / (far * 0.4f);
		if ( kind == MotoTable.Double ) { float half = far * 0.5f, e = d - half * floor( d / half ); return e < half * 0.55f ? high * e / (half * 0.55f) : high * (half - e) / (half * 0.45f); }
		if ( kind == MotoTable.Whoops ) return high * (0.5f - 0.5f * cos( 6.2831853f * d / 1.75f ));
		return 0f;
	}
	/// <summary>The first piece that ends at or after s metres along the course, looking on from `from`.</summary>
	[Rolled]
	public static int First( float s, int from )
	{
		int at = clamp( from, 0, MotoTable.Pieces - 1 );
		for ( int n = 0; n < 8; n++ ) if ( at < MotoTable.Pieces - 1 && MotoTable.At[at] + MotoTable.Long[at] < s ) at++;
		return at;
	}
	/// <summary>The ground's height s metres along the course in a lane, among the Window pieces from `first`.</summary>
	[Rolled]
	public static float Ground( float s, int lane, int first )
	{
		float most = 0f;
		for ( int n = 0; n < Window; n++ )
		{
			int i = min( first + n, MotoTable.Pieces - 1 );
			if ( (MotoTable.In[i] >> lane & 1) != 0 ) most = max( most, Rise( i, s - MotoTable.At[i] ) );
		}
		return most;
	}
	/// <summary>The piece of a kind that lies under a spot (-1: none), among the Window pieces from `first`.</summary>
	[Rolled]
	public static int Under( float s, int lane, int first )
	{
		int found = -1;
		for ( int n = 0; n < Window; n++ )
		{
			int i = min( first + n, MotoTable.Pieces - 1 );
			if ( found < 0 && (MotoTable.In[i] >> lane & 1) != 0 && s >= MotoTable.At[i] && s <= MotoTable.At[i] + MotoTable.Long[i] ) found = i;
		}
		return found;
	}
	/// <summary>How the ground climbs at a spot (its height's change a metre along the course): a landing is judged by the bike's pitch against atan of this.</summary>
	public static float Grade( float s, int lane, int first ) => (Ground( s + 0.2f, lane, first ) - Ground( s - 0.2f, lane, first )) / 0.4f;
	/// <summary>Where on the storey's play square a spot of the course is: x.</summary>
	public float Shown( float s ) => s - Scroll;
	public static Vector2 SpawnAt( int k ) => new Vector2( -MotoTable.Lead - 0.6f * (k / MotoTable.Lanes) - 0.3f * (k % 2), LaneAt( k % MotoTable.Lanes ) );
	/// <summary>What Party keeps as the seat's place: x, the storey's floor plus its height, z, heading (along the course).</summary>
	public Vector4 Body( int seat ) => new Vector4( clamp( Rider[seat].x - Scroll, -MotoTable.Half, MotoTable.Half ), Party.Level( Party.Moto ) + Rider[seat].y, Rider[seat].z, 1.5707963f );
	public Vector4 Going( int seat ) => Aboard( seat ) ? new Vector4( BikeGo[seat].x - Pace, BikeGo[seat].y, BikeGo[seat].z, 0f ) : new Vector4( Toss[seat].x - Pace, Toss[seat].y, Toss[seat].z, 0f );
	/// <summary>Its front wheel is up: it goes down if it is ridden into from the side.</summary>
	public bool Wheeling( int seat ) => (int)Ride[seat].x == Riding && Wheel[seat].x > Risk;
	/// <summary>On its bike: riding, flying or stalled.</summary>
	public bool Aboard( int seat ) { int state = (int)Ride[seat].x; return state == Riding || state == Flying || state == Stalled; }
	/// <summary>The first piece to look from for the ground about a spot (what Ground, Under and Grade take as `first`).</summary>
	public int Near( float s ) => First( s - 3f, Head );
	/// <summary>How far through the round it is 0..1: the top speeds rise by Faster over it.</summary>
	public float Far( Party party ) => clamp( Elapsed / max( party.RoundSeconds, 1f ), 0f, 1f );

	bool In( Party party, int k ) => k < party.Players && party.State[k] == Party.Alive;
	float Loud( Party party, int k ) => party.Bot[k] == 0 ? 1f : 0.45f;
	Vector3 World( Party party, Vector4 at ) => new Vector3( at.x - Scroll, party.Ground + at.y, at.z );

	[Rolled]
	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Opened = false; Ended = false; Broke = false; BrokeAt = 0f; Scroll = 0f; Pace = 0f; Head = 0; EventNext = 0;
		GoAt = 0f; Beeps = (int)clamp( floor( TestElapsed ) + (TestElapsed > 0f ? 1f : 0f), 0f, 3f ); Laps = 0; Leader = -1; Front = SpawnAt( 0 ).x + clamp( TestAhead, 0f, MotoTable.Length - 40f ); CrashStaged = false; Revs = new Vector4( 0f, 1f, 0f, 1f ); Mire = 0f;
		float ahead = clamp( TestAhead, 0f, MotoTable.Length - 40f );
		Scroll = max( ahead - 2f * MotoTable.Lead, 0f );
		for ( int i = 0; i < MotoTable.Pieces - 1; i++ ) if ( MotoTable.At[i] + MotoTable.Long[i] < Scroll - MotoTable.Half ) Head = i + 1;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var at = SpawnAt( k );
			int lane = k % MotoTable.Lanes;
			if ( k == 0 && TestLane > 0 ) lane = min( TestLane, MotoTable.Lanes ) - 1;
			if ( TestPair > 0 && k < 2 ) { lane = (TestPair == 1) == (k == 1) ? 0 : 1; at.x = SpawnAt( 0 ).x; }
			float s = at.x + ahead;
			Bike[k] = new Vector4( s, Ground( s, lane, Near( s ) ), LaneAt( lane ), 0f ); BikeGo[k] = new Vector4( TestSpeed, 0f, 0f, 0f ); Ride[k] = new Vector4( Riding, 0f, lane, clamp( TestHeat, 0f, 0.99f ) ); Rider[k] = Bike[k];
			Lean[k] = new Vector4( 0f, 0f, 0f, -10f ); Kick[k] = new Vector4( 0f, -1f, -10f, -1f ); Tally[k] = Vector4.Zero; Rank[k] = k;
			Hand[k] = new Vector4( 0f, -10f, 0f, -10f ); Air[k] = new Vector4( -10f, 0f, -1f, 0f ); Spur[k] = Vector4.Zero; Mark[k] = new Vector4( -1f, 0f, 0f, 0f ); Toss[k] = Vector4.Zero; Gate[k] = Vector4.Zero; Owed[k] = 0f; Wheel[k] = Vector4.Zero;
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

	/// <summary>A test's rider: wide open until its engine is hot, and in the air its nose tipped to the ground it will come down on.</summary>
	[Rolled]
	Vector4 Auto( int k )
	{
		var c = Bike[k]; var g = BikeGo[k];
		if ( !Opened ) return new Vector4( Elapsed > Lights - 0.3f ? 1f : 0f, 0f, 0f, 0f );
		if ( (int)Ride[k].x != Flying ) return new Vector4( Ride[k].w < 0.8f ? 1f : 0f, 0f, 0f, 0f );
		int lane = LaneOf( c.z ), first = Near( c.x );
		float lands = 0.6f;
		for ( int i = 12; i >= 1; i-- )
		{
			float t = 0.05f * i;
			if ( c.y + g.y * t - 0.5f * Gravity * t * t <= Ground( c.x + g.x * t, lane, first ) ) lands = t;
		}
		float off = c.w - atan( Grade( c.x + g.x * lands, lane, first ) );
		return new Vector4( off > 0.08f ? 1f : off < -0.08f ? -1f : 0f, 0f, 0f, 0f );
	}

	/// <summary>A test's beginner at the keys: right held down, and now and then a tap up or down.</summary>
	Vector4 Keys()
	{
		float turn = floor( Elapsed / TestKeys ), into = Elapsed - turn * TestKeys;
		bool taps = Opened && turn > 0f && into < 0.12f;
		float way = (Random.Hash( (uint)turn, (uint)(Round * 31 + 5) ) & 1u) == 0u ? -1f : 1f;
		if ( taps ) return new Vector4( 0.7071f, way * 0.7071f, 0f, 0f );
		return new Vector4( Opened || Elapsed > Lights - 0.4f ? 1f : 0f, 0f, 0f, 0f );
	}

	/// <summary>What a seat asks this tick: its keys or its bot, or what a test makes of it.</summary>
	Vector4 Asked( Party party, int k, float now )
	{
		var wish = party.Wish[k];
		if ( TestStill && party.Bot[k] != 0 ) wish = Vector4.Zero;
		if ( TestAuto > 0 && (party.Bot[k] != 0 || TestAuto > 1) ) wish = Auto( k );
		if ( TestWheelies > 0f && party.Bot[k] != 0 ) wish.z = Wheel[k].x < TestWheelies ? 1f : 0f;
		if ( k != 0 ) return wish;
		if ( TestKeys > 0f ) wish = Keys();
		if ( TestWishX != 0f || TestWishZ != 0f ) wish = new Vector4( TestWishX, TestWishZ, wish.z, 0f );
		if ( TestWheelie > 0f ) wish.z = Wheel[0].x < TestWheelie ? 1f : 0f;
		return wish;
	}

	/// <summary>A crash: the rider is thrown off ahead of the bike, which cartwheels on a little.</summary>
	void Falls( Party party, int k, int other, bool walled, float now )
	{
		if ( !Aboard( k ) ) return;
		var c = Bike[k]; var g = BikeGo[k];
		Tally[k] = new Vector4( Tally[k].x + 1f, Tally[k].y, Tally[k].z, Tally[k].w );
		Ride[k] = new Vector4( Tumbling, now, LaneOf( c.z ), Ride[k].w * 0.5f );
		Rider[k] = new Vector4( c.x, c.y + 0.7f, c.z, 1.5707963f );
		Toss[k] = new Vector4( g.x * 0.8f, max( g.y, 0f ) * 0.5f + 3.5f, walled ? (c.z > 0f ? -1.5f : 1.5f) : 0f, 0f );
		BikeGo[k] = new Vector4( g.x * 0.4f, max( g.y, 0f ) * 0.5f + 2.5f, 0f, -8f );
		Lean[k] = new Vector4( Lean[k].x, 0f, 0f, Lean[k].w );
		Spur[k] = Vector4.Zero; Wheel[k] = Vector4.Zero;
		Told( Crashed, c, k, other, g.x / Open, now );
		Sfx.At( Sounds.MotoCrash, World( party, c ), 0.95f * Loud( party, k ), 0.94f + 0.02f * k );
		if ( party.Bot[k] == 0 ) party.Jolt( 0.6f );
	}

	/// <summary>A bike leaves the ground.</summary>
	void Leaves( Party party, int k, float vy, int piece, float now )
	{
		var c = Bike[k]; var g = BikeGo[k];
		Ride[k] = new Vector4( Flying, now, Ride[k].z, Ride[k].w );
		BikeGo[k] = new Vector4( g.x, vy, g.z, Wheel[k].y );
		Wheel[k] = Vector4.Zero;
		Air[k] = new Vector4( now, c.y, piece, 0f );
		Rider[k] = c;
		if ( vy > 2f ) Told( Jumped, c, k, piece, vy / RiseMost, now );
	}

	/// <summary>Across the track, one step of time: the bike slides to the lane it is making for and leans into it. A lane whose ground stands too high beside it turns it back with a wobble.</summary>
	[Rolled]
	void Slid( Party party, int k, float h, float now )
	{
		var c = Bike[k]; var g = BikeGo[k]; var ride = Ride[k]; var lean = Lean[k];
		float vz = clamp( (LaneAt( ride.z ) - c.z) * SlideGain, -SlideMost, SlideMost ), z = c.z + vz * h;
		int from = LaneOf( c.z ), to = LaneOf( z );
		if ( to != from && Ground( c.x, to, Near( c.x ) ) > c.y + StepUp )
		{
			ride.z = from; z = c.z; vz = 0f; lean.y = max( lean.y, 0.4f ); g.x *= 0.93f;
			if ( now - Hand[k].w > 0.3f )
			{
				Hand[k] = new Vector4( Hand[k].x, Hand[k].y, Hand[k].z, now );
				Told( Wobbled, c, k, -1f, 0.4f, now );
				Sfx.At( Sounds.MotoSkid, World( party, c ), 0.5f * Loud( party, k ), 1.1f + 0.02f * k );
			}
		}
		lean.x = mix( lean.x, clamp( vz * 0.05f, -0.5f, 0.5f ), 1f - exp( -16f * h ) );
		Bike[k] = new Vector4( c.x, c.y, z, c.w ); BikeGo[k] = new Vector4( g.x, g.y, vz, g.w ); Ride[k] = ride; Lean[k] = lean;
	}

	/// <summary>
	/// A bike on the ground, one step of time. Wide open it pulls to its top speed and its engine heats, until it
	/// stalls; let alone it cruises and cools; pushed back it brakes. Mud holds it back, whoops shake it unless it
	/// skims them wide open and fast, oil sends it a lane aside, a cooler takes the heat, a booster throws it on. The
	/// action held turns its front wheel up against its own weight, which pulls the less the nearer it stands to the
	/// balance and beyond it pulls the wheel on over; the brake brings it down. The higher the wheel, the faster. It
	/// follows the ground, and where the ground falls away under it faster than it would fall, it flies.
	/// </summary>
	[Rolled]
	void Rides( Party party, int k, float h, float now )
	{
		var c = Bike[k]; var g = BikeGo[k]; var ride = Ride[k]; var lean = Lean[k]; var spur = Spur[k]; var mark = Mark[k];
		var wish = Asked( party, k, now );
		bool mine = party.Bot[k] == 0;
		float far = Far( party ), v = g.x, heat = ride.w;
		int lane = LaneOf( c.z ), first = Near( c.x );
		bool stalled = now < spur.y, open = wish.x > Pushed && !stalled, brake = wish.x < -Pushed, spins = now < spur.z, boosted = now < spur.x;
		int piece = Under( c.x, lane, first ), kind = piece >= 0 ? MotoTable.Kind[max( piece, 0 )] : 0;
		bool mud = kind == MotoTable.Mud, skim = kind == MotoTable.Whoops && open && v >= SkimFrom, shaken = kind == MotoTable.Whoops && !skim;
		var wheel = Wheel[k];
		float level = c.w - wheel.x, nose = wheel.x, spin = wheel.y;
		bool lifts = wish.z > 0.5f && !stalled && !brake && !shaken && v > WheelFrom;
		spin += ((lifts ? WheelPower : 0f) - WheelWeight * (Balance - nose) / Balance - (brake || shaken || stalled ? WheelBrake : 0f) - WheelDamp * spin) * h;
		nose += spin * h;
		if ( nose <= 0f ) { nose = 0f; spin = max( spin, 0f ); }
		if ( nose > (mine ? FlipMine : Flip) ) { Falls( party, k, -1, false, now ); return; }
		float gain = pow( clamp( nose / Balance, 0f, 1f ), 1.5f );
		Wheel[k] = new Vector4( nose, spin, 0f, 0f );
		float top = (open ? Open : Cruise) + Faster * far + Draft * mark.w + Chase * smoothstep( ChaseFrom, MotoTable.Span, Front - c.x );
		if ( mud ) top = open ? MudOpen : MudCruise;
		if ( shaken ) top = min( top, WhoopSlow );
		top += WheelBy * gain;
		if ( lean.y > 0.5f ) top *= 0.9f;
		if ( boosted ) top = max( top, v );
		if ( stalled ) v = max( v - StallDrag * h, 0f );
		else if ( brake ) v = max( v - Brake * h, min( v, Slowest ) );
		else if ( v < top ) v = min( v + Pull * (1f - Taper * v / top) * (spins ? 0.25f : 1f) * (1f + 0.2f * mark.w) * (1f + WheelPull * gain) * h, top );
		else v = max( v - (mud || shaken ? MudDrag : Ease) * h, top );
		float m = kind == MotoTable.Whoops ? 0f : Grade( c.x, lane, first );
		v -= Climb * m / sqrt( 1f + m * m ) * h;
		v = max( v, stalled ? 0f : Least );
		if ( stalled ) heat = max( heat - (1f - StallHeat) / StallSeconds * h, StallHeat );
		else if ( open ) heat += HeatOpen * (mud ? MudHeat : 1f) * (mine ? HeatMine : 1f) * h;
		else heat = max( heat - (brake ? CoolBrake : CoolCruise) * h, 0f );
		if ( heat >= 1f && !stalled )
		{
			heat = 1f; spur.y = now + (mine ? StallMine : StallSeconds);
			Told( Overheated, c, k, -1f, 1f, now );
			Sfx.At( Sounds.MotoStall, World( party, c ), 0.9f * Loud( party, k ), 0.96f + 0.02f * k );
		}
		if ( piece >= 0 && piece != (int)mark.x )
		{
			mark.x = piece;
			if ( kind == MotoTable.Cooler )
			{
				heat = 0f; spur.y = min( spur.y, now );
				Told( Cooled, c, k, piece, 1f, now );
				Sfx.At( Sounds.MotoCool, World( party, c ), 0.8f * Loud( party, k ), 0.96f + 0.02f * k );
			}
			if ( kind == MotoTable.Booster )
			{
				v = max( v, Open + Faster * far ) + BoostBy; spur.x = now + BoostSeconds;
				Told( Boosted, c, k, piece, 1f, now );
				Sfx.At( Sounds.MotoBoost, World( party, c ), 0.85f * Loud( party, k ), 0.96f + 0.02f * k );
				if ( mine ) party.Jolt( 0.15f );
			}
			if ( kind == MotoTable.Mud ) Told( Muddied, c, k, piece, v / Open, now );
			if ( kind == MotoTable.Oil && now >= spur.w )
			{
				int way = (Random.Hash( (uint)(k * 7 + EventNext), (uint)(Round * 131 + piece) ) & 1u) == 0u ? -1 : 1;
				if ( lane + way < 0 || lane + way >= MotoTable.Lanes ) way = -way;
				ride.z = lane + way; lean.y = 1f;
				if ( !mine ) v *= 0.92f;
				Told( Slipped, c, k, piece, 1f, now );
				Sfx.At( Sounds.MotoSkid, World( party, c ), 0.8f * Loud( party, k ), 0.94f + 0.02f * k );
			}
		}
		v = min( v, Open + Faster * far + Fastest );
		if ( brake && !stalled && Gate[k].w < 0.5f && v > Cruise ) Sfx.At( Sounds.MotoSkid, World( party, c ), 0.55f * Loud( party, k ), 1.2f + 0.02f * k );
		Gate[k] = new Vector4( Gate[k].x, Gate[k].y, Gate[k].z, brake ? 1f : 0f );
		Ride[k] = new Vector4( now < spur.y ? Stalled : Riding, (now < spur.y) == ((int)ride.x == Stalled) ? ride.y : now, ride.z, heat );
		BikeGo[k] = new Vector4( v, g.y, g.z, 0f );
		Lean[k] = new Vector4( lean.x, max( lean.y - WobbleFades * h, 0f ), open ? 1f : 0f, lean.w );
		Spur[k] = spur; Mark[k] = new Vector4( mark.x, mud ? 1f : 0f, skim ? 1f : shaken ? -1f : 0f, mark.w );
		Slid( party, k, h, now );

		c = Bike[k]; g = BikeGo[k];
		v = g.x;
		float s = c.x + v * h;
		int onto = LaneOf( c.z ), next = Under( s, onto, first );
		bool whoops = next >= 0 && MotoTable.Kind[max( next, 0 )] == MotoTable.Whoops;
		float ground = Ground( s, onto, first ), y = ground, vy = 0f, tilt = 0f;
		if ( whoops )
		{
			y = skim ? mix( ground, MotoTable.High[max( next, 0 )], 0.6f ) : ground;
			y = c.y + clamp( y - c.y, -4f * h, 4f * h );
			tilt = skim ? SkimNose : atan( Grade( s, onto, first ) ) * 0.7f;
		}
		else
		{
			float flown = c.y + g.y * h - 0.5f * Gravity * h * h;
			bool lips = g.y > 1f && flown > ground + 0.03f, drops = c.y > ground + 0.25f;
			if ( lips || drops )
			{
				Bike[k] = new Vector4( s, lips ? flown : c.y, c.z, c.w );
				Leaves( party, k, lips ? min( g.y * LaunchBy, RiseMost ) - Gravity * h : min( g.y, 0f ), piece, now );
				return;
			}
			vy = v * (ground - Ground( s - 0.1f, onto, first )) * 10f;
			tilt = atan( Grade( s, onto, first ) ) + (boosted || spins ? 0.3f : 0f);
		}
		Bike[k] = new Vector4( s, y, c.z, mix( level, tilt, 1f - exp( -14f * h ) ) + nose );
		BikeGo[k] = new Vector4( v, vy, g.z, 0f );
		Rider[k] = Bike[k];
	}

	/// <summary>
	/// A flying bike touches the ground. Out of a big air its pitch is held against the ground's own slope: close, on
	/// both wheels, is a clean landing and a burst of speed; nose down or tail down loses speed, and beyond what the
	/// bike forgives it is a crash. A small hop forgives everything.
	/// </summary>
	void Lands( Party party, int k, float now )
	{
		var c = Bike[k]; var g = BikeGo[k]; var lean = Lean[k]; var air = Air[k]; var spur = Spur[k];
		bool mine = party.Bot[k] == 0;
		int lane = LaneOf( c.z ), first = Near( c.x );
		float off = c.w - atan( Grade( c.x, lane, first ) ), up = now - air.x, slack = mine ? TolMine : 0f;
		float nose = off < 0f ? -off / (TolDown + slack) : off / (TolUp + slack), fast = g.x;
		bool big = air.w >= BigAir && up > 0.3f;
		Ride[k] = new Vector4( now < spur.y ? Stalled : Riding, now, Ride[k].z, Ride[k].w );
		BikeGo[k] = new Vector4( fast, 0f, g.z, 0f );
		if ( !big )
		{
			if ( up > 0.15f ) Told( Landed, c, k, -1f, 0.6f, now );
			return;
		}
		if ( nose >= 1f && now >= spur.w ) { Falls( party, k, -1, false, now ); return; }
		bool clean = abs( off ) <= (mine ? PerfectMine : Perfect);
		float rough = clean ? 0f : smoothstep( 0.2f, 1f, nose );
		if ( clean ) { fast = min( fast + Burst, Open + Faster * Far( party ) + Fastest ); spur.x = max( spur.x, now + 0.3f ); }
		else { fast *= 1f - LandLoss * rough; lean.y = max( lean.y, 0.5f * rough ); }
		BikeGo[k] = new Vector4( fast, 0f, g.z, 0f ); Lean[k] = lean; Spur[k] = spur;
		Told( Landed, c, k, -1f, clean ? 1f : clamp( 1f - nose, 0f, 0.9f ), now );
		Sfx.At( Sounds.MotoLand, World( party, c ), (0.5f + 0.4f * rough) * Loud( party, k ), (clean ? 1.15f : 0.92f) + 0.02f * k );
		if ( mine ) party.Jolt( 0.1f + 0.3f * rough );
	}

	/// <summary>A flying bike, one step of time: it falls, the stick forward tips its nose down and back tips it up, as far as NoseDown and NoseUp; the engine cools.</summary>
	[Rolled]
	void Flies( Party party, int k, float h, float now )
	{
		var c = Bike[k]; var g = BikeGo[k]; var ride = Ride[k]; var lean = Lean[k];
		var wish = Asked( party, k, now );
		float tip = wish.x > Pushed ? -1f : wish.x < -Pushed ? 1f : 0f, rate = mix( g.w, tip * TipRate, 1f - exp( -TipQuick * h ) );
		Bike[k] = new Vector4( c.x, c.y, c.z, clamp( c.w + rate * h, NoseDown, NoseUp ) );
		BikeGo[k] = new Vector4( g.x, g.y - Gravity * h, g.z, rate );
		Ride[k] = new Vector4( Flying, ride.y, ride.z, max( ride.w - CoolAir * h, 0f ) );
		Lean[k] = new Vector4( lean.x, max( lean.y - WobbleFades * h, 0f ), 0f, lean.w );
		Slid( party, k, h, now );
		c = Bike[k]; g = BikeGo[k];
		float s = c.x + g.x * h, y = c.y + g.y * h, ground = Ground( s, LaneOf( c.z ), Near( s ) );
		Air[k] = new Vector4( Air[k].x, Air[k].y, Air[k].z, max( Air[k].w, y - ground ) );
		Bike[k] = new Vector4( s, max( y, ground ), c.z, c.w );
		if ( y <= ground ) Lands( party, k, now );
		if ( Aboard( k ) ) Rider[k] = Bike[k];
	}

	/// <summary>Thrown off, one step of time: the rider falls and slides to a stop, the bike cartwheels on, bounces and lies; then the rider is up and runs.</summary>
	[Rolled]
	void Lies( Party party, int k, float h, float now )
	{
		var c = Bike[k]; var g = BikeGo[k]; var r = Rider[k]; var q = Toss[k]; var ride = Ride[k];
		float room = MotoTable.Wall - 0.4f, under = Ground( r.x, LaneOf( r.z ), Near( r.x ) );
		if ( r.y > under + 0.02f || q.y > 0f )
		{
			q.y -= Gravity * h; r.y += q.y * h;
			if ( r.y <= under ) { r.y = under; q.y = q.y < -3f ? -0.3f * q.y : 0f; }
		}
		else { r.y = under; q.x = max( q.x - 10f * h, 0f ); q.z *= exp( -5f * h ); }
		r.x += q.x * h; r.z = clamp( r.z + q.z * h, -room, room );
		int lane = LaneOf( c.z );
		float ground = Ground( c.x, lane, Near( c.x ) );
		if ( c.y > ground + 0.02f || g.y > 0f )
		{
			g.y -= Gravity * h; c.y += g.y * h;
			if ( c.y <= ground ) { c.y = ground; g.y = g.y < -2.5f ? -0.35f * g.y : 0f; g.w *= 0.6f; }
		}
		else { c.y = ground; g.x = max( g.x - 9f * h, 0f ); g.w *= exp( -5f * h ); }
		c.x += g.x * h; c.w += g.w * h; c.z = mix( c.z, clamp( LaneAt( lane ), -room, room ), 1f - exp( -6f * h ) ); g.z = 0f;
		Bike[k] = c; BikeGo[k] = g; Rider[k] = r; Toss[k] = q;
		Lean[k] = new Vector4( mix( Lean[k].x, Lying, 1f - exp( -6f * h ) ), 0f, 0f, Lean[k].w );
		if ( now - ride.y < (party.Bot[k] == 0 ? TumbleMine : TumbleSeconds) || q.x > 0.3f || r.y > under + 0.05f ) return;
		Ride[k] = new Vector4( Running, now, ride.z, ride.w ); Toss[k] = Vector4.Zero;
	}

	/// <summary>Up again, one step of time: the rider runs back to where the bike lies.</summary>
	void Runs( int k, float h, float now )
	{
		var c = Bike[k]; var r = Rider[k]; var ride = Ride[k];
		var to = new Vector2( c.x - r.x, c.z - r.z );
		float far = length( to ), step = RunSpeed * h;
		if ( far <= max( step, 0.45f ) || now - ride.y > RunMost ) { Ride[k] = new Vector4( Mounting, now, ride.z, ride.w ); Toss[k] = Vector4.Zero; return; }
		to /= far;
		r.x += to.x * step; r.z += to.y * step;
		Rider[k] = new Vector4( r.x, Ground( r.x, LaneOf( r.z ), Near( r.x ) ), r.z, atan( to.x, to.y ) );
		Toss[k] = new Vector4( to.x * RunSpeed, 0f, to.y * RunSpeed, 0f );
	}

	/// <summary>At the bike, one step of time: it is stood up and mounted, and rides on from next to nothing; for a moment nothing can knock it down again.</summary>
	void Mounts( Party party, int k, float h, float now )
	{
		var c = Bike[k]; var r = Rider[k]; var ride = Ride[k];
		int lane = LaneOf( c.z ), first = Near( c.x );
		float ease = 1f - exp( -14f * h );
		c.y = Ground( c.x, lane, first );
		c.w = mix( c.w - 6.2831853f * floor( c.w / 6.2831853f + 0.5f ), atan( Grade( c.x, lane, first ) ), ease );
		Bike[k] = c; BikeGo[k] = Vector4.Zero;
		Lean[k] = new Vector4( mix( Lean[k].x, 0f, ease ), 0f, 0f, Lean[k].w );
		Rider[k] = new Vector4( mix( r.x, c.x, ease ), mix( r.y, c.y, ease ), mix( r.z, c.z, ease ), 1.5707963f );
		if ( now - ride.y < MountSeconds ) return;
		Ride[k] = new Vector4( Riding, now, lane, ride.w ); BikeGo[k] = new Vector4( 2f, 0f, 0f, 0f );
		Lean[k] = new Vector4( 0f, 0f, 0f, Lean[k].w ); Rider[k] = c;
		Spur[k] = new Vector4( 0f, 0f, 0f, now + Spared ); Mark[k] = new Vector4( -1f, 0f, 0f, 0f );
		Told( Mounted, c, k, -1f, 1f, now );
		Sfx.At( Sounds.MotoMount, World( party, c ), 0.8f * Loud( party, k ), 0.96f + 0.02f * k );
	}

	/// <summary>A bike with its front wheel up is ridden into from the side: down it goes, and whoever did it has it to their name.</summary>
	void Barged( Party party, int j, int by, float now )
	{
		var c = Bike[j];
		bool heard = party.Bot[j] == 0 || party.Bot[by] == 0;
		Kick[j] = new Vector4( Kick[j].x, Kick[j].y, now, by );
		Kick[by] = new Vector4( c.z > Bike[by].z ? 1f : -1f, j, Kick[by].z, Kick[by].w );
		Tally[by] = new Vector4( Tally[by].x, Tally[by].y + 1f, Tally[by].z, Tally[by].w );
		Told( Kicked, Bike[by], by, j, 1f, now );
		Sfx.At( Sounds.MotoKick, World( party, c ), heard ? 1f : 0.45f, 0.95f + 0.03f * (by & 3) );
		if ( heard ) party.Jolt( 0.35f );
		Falls( party, j, by, false, now );
	}

	/// <summary>The stick across the track, once a frame: a push is one lane, a held push another after a pause and then on.</summary>
	void Ordered( Party party, int k, float now )
	{
		var wish = Asked( party, k, now );
		var hand = Hand[k];
		int push = wish.y < -Pushed ? -1 : wish.y > Pushed ? 1 : 0;
		bool held = wish.z > 0.5f, fresh = push != (int)hand.x, aboard = Aboard( k );
		if ( aboard && push != 0 && (fresh || now - hand.y >= Repeat) )
		{
			float to = clamp( Ride[k].z + push, 0f, MotoTable.Lanes - 1f );
			if ( abs( LaneAt( to ) - Bike[k].z ) < 1.6f * MotoTable.Lane ) Ride[k] = new Vector4( Ride[k].x, Ride[k].y, to, Ride[k].w );
			hand.y = fresh ? now + RepeatFirst - Repeat : now;
		}
		Hand[k] = new Vector4( push, hand.y, held ? 1f : 0f, hand.w );
	}

	/// <summary>A bike is set somewhere else along the course; one on the ground stays on it.</summary>
	void Moved( int k, float s )
	{
		int state = (int)Ride[k].x;
		Bike[k] = new Vector4( s, state == Riding || state == Stalled ? Ground( s, LaneOf( Bike[k].z ), Near( s ) ) : Bike[k].y, Bike[k].z, Bike[k].w );
	}

	void Jostled( int k, float wobble, float now )
	{
		Hand[k] = new Vector4( Hand[k].x, Hand[k].y, Hand[k].z, now );
		Lean[k] = new Vector4( Lean[k].x, max( Lean[k].y, wobble ), Lean[k].z, Lean[k].w );
	}

	/// <summary>
	/// Bikes are solid. In one lane the one behind is held back at the other's tail and gives it a nudge; close
	/// behind, not touching, it rides in the draft and is the faster for it. One that changes lane into another
	/// beside it rides that one down if its front wheel is up, and is otherwise turned back to its own, slowed and wobbling. A rider thrown off and the bike it left lie in the way for a moment:
	/// ridden into at speed they are a crash, slowly a stop; not at the picture's left edge, where nobody can go round.
	/// </summary>
	[Rolled]
	void Knocked( Party party, float h, float now )
	{
		float carried = Scroll + MotoTable.Lead - MotoTable.Span + 0.5f;
		for ( int k = 0; k < party.Players; k++ ) Mark[k] = new Vector4( Mark[k].x, Mark[k].y, Mark[k].z, max( Mark[k].w - 4f * h, 0f ) );
		for ( int i = 0; i < party.Players; i++ )
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( i == j || !In( party, i ) || !In( party, j ) || !Aboard( j ) ) continue;
				var a = Bike[i]; var b = Bike[j];
				int state = (int)Ride[i].x;
				if ( !Aboard( i ) )
				{
					float since = now - Ride[i].y;
					if ( state == Mounting || (int)Ride[j].x == Flying || now < Spur[j].w || since < ObstacleFrom || since > ObstacleFor || ((int)Kick[i].w == j && Kick[i].z >= Ride[i].y - 0.5f) ) continue;
					var r = Rider[i];
					bool bike = a.x > carried && abs( a.x - b.x ) < 1.1f && abs( a.z - b.z ) < 0.8f && abs( a.y - b.y ) < Tall, body = r.x > carried && abs( r.x - b.x ) < 0.8f && abs( r.z - b.z ) < 0.8f && abs( r.y - b.y ) < Tall;
					if ( !bike && !body ) continue;
					if ( BikeGo[j].x > (party.Bot[j] == 0 ? Cruise + Faster * Far( party ) + 1f : Careless) ) Falls( party, j, i, false, now );
					else
					{
						BikeGo[j] = new Vector4( min( BikeGo[j].x, 3f ), BikeGo[j].y, BikeGo[j].z, BikeGo[j].w );
						Lean[j] = new Vector4( Lean[j].x, max( Lean[j].y, 0.5f ), Lean[j].z, Lean[j].w );
					}
					continue;
				}
				if ( j < i || abs( a.y - b.y ) > Tall ) continue;
				float along = b.x - a.x, across = abs( b.z - a.z );
				int back = along > 0f ? i : j, front = along > 0f ? j : i;
				if ( across < 0.6f && abs( along ) < DraftTo && abs( along ) >= Long * 0.9f && (int)Ride[back].x == Riding ) Mark[back] = new Vector4( Mark[back].x, Mark[back].y, Mark[back].z, min( Mark[back].w + 8f * h, 1f ) );
				if ( across >= Beside || abs( along ) >= Long ) continue;
				var mid = new Vector4( (a.x + b.x) * 0.5f, (a.y + b.y) * 0.5f, (a.z + b.z) * 0.5f, 0f );
				bool mine = party.Bot[i] == 0 || party.Bot[j] == 0, fresh = now - Hand[i].w > 0.3f && now - Hand[j].w > 0.3f;
				if ( across >= 0.45f )
				{
					float ci = a.z / MotoTable.Lane + (MotoTable.Lanes - 1) * 0.5f, cj = b.z / MotoTable.Lane + (MotoTable.Lanes - 1) * 0.5f;
					bool mi = abs( ci - Ride[i].z ) > 0.1f, mj = abs( cj - Ride[j].z ) > 0.1f;
					if ( !mi && !mj ) continue;
					bool downI = mj && Wheeling( i ) && now >= Spur[i].w, downJ = mi && Wheeling( j ) && now >= Spur[j].w;
					if ( downI ) Barged( party, i, j, now );
					if ( downJ ) Barged( party, j, i, now );
					if ( downI || downJ ) continue;
					if ( mi ) Ride[i] = new Vector4( Ride[i].x, Ride[i].y, clamp( a.z < b.z ? floor( ci ) : ceil( ci ), 0f, MotoTable.Lanes - 1f ), Ride[i].w );
					if ( mj ) Ride[j] = new Vector4( Ride[j].x, Ride[j].y, clamp( b.z < a.z ? floor( cj ) : ceil( cj ), 0f, MotoTable.Lanes - 1f ), Ride[j].w );
					if ( !fresh ) continue;
					if ( mi ) { Jostled( i, 0.45f, now ); BikeGo[i] = new Vector4( BikeGo[i].x * Barge, BikeGo[i].y, BikeGo[i].z, BikeGo[i].w ); }
					if ( mj ) { Jostled( j, 0.45f, now ); BikeGo[j] = new Vector4( BikeGo[j].x * Barge, BikeGo[j].y, BikeGo[j].z, BikeGo[j].w ); }
					Told( Wobbled, mid, mi ? i : j, mi ? j : i, 0.35f, now );
					Sfx.At( Sounds.MotoKick, World( party, mid ), mine ? 0.5f : 0.22f, 0.8f + 0.03f * ((i + j) & 3) );
					continue;
				}
				float overlap = Long - abs( along ), closing = BikeGo[back].x - BikeGo[front].x;
				float gives = min( overlap * 0.7f, max( Bike[back].x - carried + 0.5f, 0f ) );
				Moved( back, Bike[back].x - gives ); Moved( front, Bike[front].x + overlap - gives );
				if ( closing <= 0f ) continue;
				BikeGo[back] = new Vector4( max( BikeGo[front].x - 0.2f, 0f ), BikeGo[back].y, BikeGo[back].z, BikeGo[back].w );
				BikeGo[front] = new Vector4( BikeGo[front].x + min( closing * 0.3f, 1.5f ), BikeGo[front].y, BikeGo[front].z, BikeGo[front].w );
				if ( closing < 5f || !fresh ) continue;
				Jostled( back, 0.6f, now ); Jostled( front, 0.4f, now );
				Told( Wobbled, mid, back, front, closing / 10f, now );
				Sfx.At( Sounds.MotoKick, World( party, mid ), mine ? 0.6f : 0.25f, 0.75f + 0.03f * ((i + j) & 3) );
				if ( mine ) party.Jolt( 0.2f );
			}
	}

	/// <summary>
	/// The picture follows whoever is furthest along, eased, never back: the leader rides MotoTable.Lead right of
	/// its middle. Whoever has fallen MotoTable.Span behind that is carried along at the left edge, and owes the
	/// metres it was carried for as long as it stays there. A change of the lead is told. At the course's end every metre drops by its length and it begins again.
	/// </summary>
	[Rolled]
	void Scrolled( Party party, float dt, float now )
	{
		int lead = 0;
		float most = -1e9f, second = -1e9f;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( Bike[k].x > most ) { second = most; most = Bike[k].x; lead = k; }
			else if ( Bike[k].x > second ) second = Bike[k].x;
		}
		float u = most - MotoTable.Lead;
		Front = most;
		bool begun = Laps > 0 || u > Knee;
		float want = begun ? u : u < -Knee ? 0f : (u + Knee) * (u + Knee) / (4f * Knee), gain = begun ? 1f : clamp( (u + Knee) / (2f * Knee), 0f, 1f );
		float fast = max( BikeGo[lead].x, 0f ) * gain + (want - Scroll) * (want > Scroll ? 4f : 1.5f);
		Pace = max( mix( Pace, fast, 1f - exp( -5f * dt ) ), 0f );
		Scroll = max( Scroll + Pace * dt, most - MotoTable.Lead - Ahead );
		float least = Scroll + MotoTable.Lead - MotoTable.Span;
		for ( int k = 0; k < party.Players; k++ )
		{
			float behind = least - Bike[k].x;
			Owed[k] = behind > 0f ? min( Owed[k] + behind, 1e4f ) : behind < -Clear ? 0f : Owed[k];
			if ( behind > 0f ) Moved( k, least );
			if ( Aboard( k ) ) Rider[k] = Bike[k];
			else if ( Rider[k].x < least ) Rider[k] = new Vector4( least, Rider[k].y, Rider[k].z, Rider[k].w );
		}
		Head = First( Scroll - MotoTable.Half, Head );
		if ( Leader < 0 ) Leader = lead;
		if ( lead != Leader && most > Bike[Leader].x + 0.5f )
		{
			Told( Passed, Bike[lead], lead, Leader, 1f, now );
			Leader = lead;
		}
		if ( second > -1e8f ) Tally[lead] = new Vector4( Tally[lead].x, Tally[lead].y, Tally[lead].z, max( Tally[lead].w, most - second ) );
		if ( most < MotoTable.Length ) return;
		Laps++; Scroll -= MotoTable.Length; Front -= MotoTable.Length; Head = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			Bike[k] = new Vector4( Bike[k].x - MotoTable.Length, Bike[k].y, Bike[k].z, Bike[k].w );
			Rider[k] = new Vector4( Rider[k].x - MotoTable.Length, Rider[k].y, Rider[k].z, Rider[k].w );
			Mark[k] = new Vector4( -1f, Mark[k].y, Mark[k].z, Mark[k].w );
		}
		for ( int i = 0; i < Events; i++ ) Event[i] = new Vector4( Event[i].x - MotoTable.Length, Event[i].y, Event[i].z, Event[i].w );
	}

	/// <summary>A good start: away at once, the front wheel up.</summary>
	void Sprung( Party party, int k, float now )
	{
		Gate[k] = new Vector4( Gate[k].x, 1f, 1f, 0f );
		BikeGo[k] = new Vector4( StartBurst, 0f, 0f, 0f );
		Spur[k] = new Vector4( now + 0.5f, Spur[k].y, Spur[k].z, Spur[k].w );
		Told( Boosted, Bike[k], k, -1f, 0.7f, now );
		Sfx.At( Sounds.MotoBoost, World( party, Bike[k] ), 0.7f * Loud( party, k ), 1.1f + 0.02f * k );
	}

	/// <summary>At the gate, under the lights: when each seat opened its throttle is kept, and each light is heard.</summary>
	[Rolled]
	void Revved( Party party, float now )
	{
		if ( Beeps < 3 && Elapsed >= Beeps ) { Beeps++; Sfx.Flat( Sounds.RaceBeep, 0.8f, 1f ); }
		for ( int k = 0; k < party.Players; k++ )
		{
			bool pushes = Asked( party, k, now ).x > Pushed;
			Gate[k] = new Vector4( pushes ? (Gate[k].x > 0f ? Gate[k].x : max( Elapsed, 0.001f )) : 0f, 0f, 0f, 0f );
		}
	}

	/// <summary>The gate drops. A throttle opened in the last moment is a good start; one held open for long spins the back wheel.</summary>
	[Rolled]
	void Dropped( Party party, float now )
	{
		Opened = true; GoAt = now;
		bool lit = TestElapsed < Lights;
		if ( lit ) Sfx.Flat( Sounds.MotoGate, 0.9f, 1f );
		for ( int k = 0; k < Party.Max; k++ )
		{
			float began = Gate[k].x, held = Elapsed - began;
			bool mine = k < party.Players && party.Bot[k] == 0;
			if ( !lit ) { Gate[k] = new Vector4( began, 0f, 1f, 0f ); continue; }
			if ( began <= 0f || !In( party, k ) ) continue;
			Gate[k] = new Vector4( began, 0f, 1f, 0f );
			if ( held <= (mine ? StartMine : StartWindow) ) Sprung( party, k, now );
			else if ( held > (mine ? SpinMine : SpinFrom) )
			{
				Gate[k] = new Vector4( began, -1f, 1f, 0f );
				Spur[k] = new Vector4( Spur[k].x, Spur[k].y, now + SpinSeconds, Spur[k].w );
				Lean[k] = new Vector4( Lean[k].x, 0.6f, Lean[k].z, Lean[k].w );
				Told( Wobbled, Bike[k], k, -1f, 0.6f, now );
				Sfx.At( Sounds.MotoSkid, World( party, Bike[k] ), 0.7f * Loud( party, k ), 0.9f + 0.02f * k );
			}
		}
	}

	/// <summary>The moment after the gate: a seat that had not opened its throttle yet and does now still gets its good start.</summary>
	[Rolled]
	void Away( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( Gate[k].z > 0.5f || !In( party, k ) ) continue;
			if ( now - GoAt > StartLate ) Gate[k] = new Vector4( Gate[k].x, 0f, 1f, 0f );
			else if ( Asked( party, k, now ).x > Pushed ) Sprung( party, k, now );
		}
	}

	[Rolled]
	void Ranked( Party party )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			float mine = Bike[k].x - Owed[k];
			for ( int j = 0; j < party.Players; j++ )
			{
				float theirs = Bike[j].x - Owed[j];
				if ( j != k && (theirs > mine || (theirs == mine && j < k)) ) ahead++;
			}
			Rank[k] = k < party.Players ? ahead : k;
		}
	}

	/// <summary>The human's own engine, its pitch by its speed and its throttle, the nearest other's, and the mud under whoever ploughs through it.</summary>
	[Rolled]
	void Heard( Party party, bool live, float dt, float now )
	{
		int ear = -1;
		for ( int k = 0; k < party.Players; k++ ) if ( party.Bot[k] == 0 && ear < 0 ) ear = k;
		var from = ear >= 0 ? new Vector2( Bike[ear].x, Bike[ear].z ) : new Vector2( Scroll, 0f );
		float own = 0f, ownPitch = 1f, near = 0f, nearPitch = 1f, mud = 0f;
		if ( live )
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( !In( party, k ) || !Aboard( k ) ) continue;
				int state = (int)Ride[k].x;
				bool revs = Opened ? Lean[k].z > 0.5f || (state == Flying && Asked( party, k, now ).x > Pushed) : Asked( party, k, now ).x > Pushed;
				float pace = Opened ? min( BikeGo[k].x / Open, 1.5f ) : revs ? 0.45f + 0.1f * sin( now * 9f + k ) : 0f, open = revs ? 1f : 0f;
				float loud = 0.2f + 0.14f * pace + 0.12f * open, pitch = 0.62f + 0.6f * pace + 0.16f * open + 0.12f * Ride[k].w * open;
				if ( state == Stalled ) { loud = 0.16f; pitch = 0.5f + 0.06f * sin( now * 31f ); }
				float wet = state == Riding && Mark[k].y > 0.5f ? 0.45f + 0.4f * min( pace, 1f ) : 0f;
				if ( k == ear ) { own = loud; ownPitch = pitch; mud = max( mud, wet ); continue; }
				float far = length( new Vector2( Bike[k].x, Bike[k].z ) - from ), fade = 0.6f / (1f + far * far / 40f);
				loud *= fade; mud = max( mud, wet * fade );
				if ( loud > near ) { near = loud; nearPitch = pitch * 1.07f; }
			}
		float ease = 1f - exp( -9f * dt ), gain = Profile.Gain( Profile.Effects );
		Revs = new Vector4( mix( Revs.x, own, ease ), mix( Revs.y, ownPitch, ease ), mix( Revs.z, near, ease ), mix( Revs.w, nearPitch, ease ) );
		Mire = mix( Mire, mud, 1f - exp( -(mud > Mire ? 20f : 8f) * dt ) );
		Vol.Loop2D( EngineVoice, Sounds.MotoEngine, max( Revs.x * gain, 0.002f ), Revs.y );
		Vol.Loop2D( NearVoice, Sounds.MotoEngine, max( Revs.z * gain, 0.002f ), Revs.w );
		Vol.Loop2D( MudVoice, Sounds.MotoMud, max( Mire * 0.6f * gain, 0.002f ), 0.9f + 0.2f * Mire );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Moto;
		bool coming = party.Floor == Party.Moto - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set || (here && Elapsed > TestElapsed && party.Phase == Party.Intro) ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool playing = party.Phase == Party.Play && !Ended;
		if ( party.Phase == Party.Play ) Elapsed = party.Since + TestElapsed;
		if ( (party.Phase == Party.Break || party.Phase == Party.Fall) && !Broke ) { Broke = true; BrokeAt = now; }
		if ( playing && !Opened )
		{
			Revved( party, now );
			if ( Elapsed >= Lights ) Dropped( party, now );
		}
		else if ( playing )
		{
			int steps = clamp( (int)ceil( dt / 0.0125f ), 1, 4 );
			float h = dt / steps;
			Away( party, now );
			if ( TestCrash > 0f && !CrashStaged && Elapsed >= TestCrash ) { CrashStaged = true; Falls( party, 1, -1, false, now ); }
			for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) ) Ordered( party, k, now );
			for ( int s = 0; s < steps; s++ )
			{
				float at = now - dt + h * (s + 1);
				for ( int k = 0; k < party.Players; k++ )
				{
					if ( !In( party, k ) ) continue;
					int state = (int)Ride[k].x;
					if ( state == Flying ) Flies( party, k, h, at );
					else if ( state == Tumbling ) Lies( party, k, h, at );
					else if ( state == Running ) Runs( k, h, at );
					else if ( state == Mounting ) Mounts( party, k, h, at );
					else Rides( party, k, h, at );
				}
				Knocked( party, h, at );
			}
			Scrolled( party, dt, now );
		}
		Ranked( party );
		Heard( party, party.Phase == Party.Intro || party.Phase == Party.Play, dt, now );
		if ( !playing || max( party.RoundSeconds - Elapsed, 0f ) >= 0.12f ) return;
		Ended = true;
		for ( int k = 0; k < party.Players; k++ ) party.Placed( k, Rank[k] + 1 );
		party.Finish();
	}
}
