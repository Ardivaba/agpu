using static Sandbox.Gpu.Glsl;

/// <summary>
/// The grand prix: a kart hall, and every seat a kart on its circuit, a figure of eight that crosses itself once on
/// the floor and once in the air, off a ramp and over the floor road. Laps laps, or as far as each got when the
/// round's time is up; nobody goes out, and the storey is placed by the order of the race. A kart steers toward the
/// way its stick is pushed, drifts when it is turned hard at speed and is thrown forward when the drift is let go;
/// boost pads throw it forward too. Item boxes on the road give one of three things, used with the action: a turbo,
/// an oil slick let down behind, a rocket sent up the road at whoever is ahead: it follows its target's lane only so
/// fast and keeps the lane it is in for the last metres, so a swerve in time leaves it behind. A kart that is hit or
/// drives through oil spins out; one that falls short of the jump is set back before the ramp. This component moves every body
/// here; Party copies Body() and Going(). The circuit's layout is RaceTable (tools/race-table.mjs).
/// </summary>
[Title( "Race" ), Category( "Party" ), Icon( "sports_score" ), Order( 30 )]
public sealed class Race : GpuComponent
{
	public const int Things = 24, Events = 16;
	public const int NoItem = 0, Turbo = 1, Oil = 2, Rocket = 3;
	public const int NoThing = 0, Slick = 1, Flying = 2;
	public const int Bumped = 1, Walled = 2, Landed = 3, Boosted = 4, Picked = 5, Struck = 6, Slipped = 7, Lapped = 8, Finished = 9, Rescued = 10, Launched = 11, Dropped = 12, Jumped = 13, Aimed = 14;
	public const int EngineVoice = 16, NearVoice = 17, SkidVoice = 6;
	public const float Lights = 3f, AfterFirst = 12f;
	public const float Girth = 0.6f, TopSpeed = 9.2f, Launch = 11f, Pull = 2.4f, Coast = 2.8f, Drag = 6f, Brake = 17f, BackSpeed = 3.2f, BackPull = 7f, BackFrom = 1.9f;
	public const float SteerGain = 2.4f, HandGain = 1f, HandArms = 0.2f, HandBacks = 2f, HandPull = 0.3927f, HandLooks = 0.45f, TurnRadius = 1.15f, TurnSlow = 3.6f, TurnFast = 2.9f, TurnQuick = 12f, BackTurns = 2.6f, AirTurns = 1.2f, Grip = 11f;
	public const float DriftFrom = 5.5f, DriftArms = 0.3f, DriftGain = 1.3f, DriftTurn = 1.3f, DriftSteer = 2.2f, DriftEases = 0.08f, DriftGrip = 4.2f, DriftKeeps = 0.96f, DriftDies = 3.8f, DriftLets = 0.14f, ChargeSeconds = 0.65f, FirstStage = 0.4f;
	public const float BoostAdds = 4.3f, BoostShove = 16f, BoostKick = 2.2f, BoostFades = 0.35f, PadStrong = 0.4f, PadSeconds = 1f, TurboSeconds = 1.6f;
	public const float MiniStrong = 0.5f, MiniSeconds = 0.7f, SuperStrong = 0.85f, SuperSeconds = 1.1f, StartStrong = 0.75f, StartSeconds = 1.1f, StartWindow = 0.3f, StartLate = 0.15f, StallFrom = 0.9f, StallSeconds = 0.8f;
	public const float ShoulderKeeps = 0.5f, WallBounce = 0.4f, WallScrub = 0.35f, Gravity = 18f, SlopeDrag = 5f, Forgives = 0.6f, LandHard = 9f;
	public const float BumpBounce = 0.45f, BumpTall = 0.9f, SpinDrag = 0.9f, OilSpins = 1.2f, RocketSpins = 1.5f, RocketHop = 5.5f, SpinSpares = 1f;
	public const float RescueSeconds = 1.7f, RescueHigh = 2.4f, RescueBack = 5f, RescueSpares = 1f, StuckSeconds = 2.2f, WrongSeconds = 3.5f;
	public const float BoxReach = 0.95f, BoxSeconds = 4f, Roulette = 1.2f, SlickReach = 0.8f, SlickLasts = 18f, RocketSpeed = 20f, RocketLasts = 4f, RocketSees = 14f, RocketRides = 0.55f, RocketShifts = 2.2f, RocketCommits = 7f, RocketLines = 0.4f, RocketWide = 0.75f;

	/// <summary>Start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>The bots do nothing.</summary>
	[Property] public bool TestStill { get; set; }
	/// <summary>Every seat starts holding this item (0: none).</summary>
	[Property] public int TestItem { get; set; }
	/// <summary>Every seat starts this many metres further round the lap than its place on the grid.</summary>
	[Property] public float TestAhead { get; set; }
	/// <summary>Seat 0 is pushed this way whatever its keys or its bot say (x, z; both 0: as they say).</summary>
	[Property] public float TestWishX { get; set; }
	[Property] public float TestWishZ { get; set; }
	/// <summary>The bots drive themselves down the middle of the road, each in its own lane (2: seat 0 as well).</summary>
	[Property] public int TestAuto { get; set; }
	/// <summary>Every seat presses its action this many seconds into the round (0: only as it asks).</summary>
	[Property] public float TestUse { get; set; }
	/// <summary>Every seat starts with this many laps done.</summary>
	[Property] public int TestLaps { get; set; }
	/// <summary>Every seat starts going this fast along the road (metres a second).</summary>
	[Property] public float TestSpeed { get; set; }
	/// <summary>Every seat starts in a drift charged this far: below 0 to its left, above to its right (-1..1; 0: none).</summary>
	[Property] public float TestCharge { get; set; }
	/// <summary>Seat 1 spins out this many seconds into the round (0: never).</summary>
	[Property] public float TestSpin { get; set; }
	/// <summary>Seat 2 is lifted and set back on the road this many seconds into the round (0: never).</summary>
	[Property] public float TestRescue { get; set; }
	/// <summary>Seat 0 is driven as a keyboard would drive it: toward the road ahead, but only the eight ways the keys push, and changing them no sooner than this many seconds after the last change (0: off).</summary>
	[Property] public float TestKeys { get; set; }
	/// <summary>With TestKeys: from this second of the round on, seat 0 pushes across the road, away from the nearer wall, from the moment a rocket after it has taken its lane (0: never).</summary>
	[Property] public float TestDodge { get; set; }
	/// <summary>A rocket is sent after seat 0 from ten metres behind it, in its lane, this many seconds into the round and once more five seconds later (0: never).</summary>
	[Property] public float TestRocket { get; set; }
	/// <summary>For pictures: seat 1 starts this many metres further round the lap than seat 0 (0: on its own place on the grid). With TestAhead.</summary>
	[Property] public float TestGap { get; set; }
	/// <summary>For pictures: each seat's own starting item, two bits a seat: 1 a turbo, 2 oil, 3 a rocket, 0 as TestItem says.</summary>
	[Property] public int TestItems { get; set; }
	/// <summary>For pictures: seat 0 takes a box only this many metres round the lap, give or take three (0: wherever it meets one).</summary>
	[Property] public float TestBoxAt { get; set; }
	/// <summary>For pictures: what a box gives seat 0: 1 a turbo, 2 oil, 3 a rocket (0: as it is dealt).</summary>
	[Property] public int TestGives { get; set; }
	/// <summary>For pictures: the race stays open when every kart is home.</summary>
	[Property] public bool TestOpen { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public bool Opened;           // the lights have gone out and the race is on
	[Local] public bool Ended;            // the places have been sent
	[Local] public bool Broke;            // the storey has begun to break
	[Local] public float BrokeAt;         // Clock it did
	[Local] public float FirstHome;       // Clock the first kart finished (0: none has)
	[Local] public int Home;              // karts that have finished
	[Local] public int EventNext;
	[Local] public int ThingNext;
	[Local] public float GoAt;            // Clock the lights went out
	[Local] public int Beeps;             // lights lit so far
	[Local] public bool SpinStaged;
	[Local] public bool RescueStaged;
	[Local] public int RocketsStaged;
	[Local] public Vector4 Engine;        // the two engine voices: the human's volume, pitch, the nearest other's volume, pitch
	[Local] public float Screech;         // the skid's volume
	[Local] public int Turbos;            // turbos let go by drifts this round
	[Local] public int Falls;             // karts that fell short of the jump this round
	[Local] public Vector4 Keyed;         // the staged keys: the way they push (x, z), Clock they last changed, how often they have
	[Local] public Vector4 KeyedFor;      // while the staged keys drove: seconds in a drift, drifts begun, seconds backing, seconds standing after the lights
	[Local] public Vector4 KeyedHit;      // while the staged keys drove: walls struck, and the last: metres round the lap, metres right of the centre line, how fast into it
	[Buffer( 16 )] public int[] Tally;               // how often each thing (Bumped ..) has happened this round
	[Buffer( Party.Max )] public Vector4[] Kart;     // x, its height above the storey's floor, z, heading (radians, 0 = +z)
	[Buffer( Party.Max )] public Vector4[] KartGo;   // velocity x, y, z, how fast it is turning (radians a second)
	[Buffer( Party.Max )] public Vector4[] Run;      // metres round the lap it is (0..RaceTable.Length), laps done, metres right of the centre line, 1 = off the ground
	[Buffer( Party.Max )] public Vector4[] Drive;    // speed along its heading (below 0: backing), its steering -1..1, how far its drift has charged 0..1, the side it drifts to (-1, 1; 0: it does not)
	[Buffer( Party.Max )] public Vector4[] Push;     // Clock its boost ends, how strong that boost is 0..1, Clock until which it spins out (0: it does not), Clock until which it is being set back on the road (0: it is not)
	[Buffer( Party.Max )] public Vector4[] Item;     // the item it holds, from the moment it takes the box (NoItem ..), Clock it took the box, Clock the box's roulette stops and the item can be used, Clock it last used one
	[Buffer( Party.Max )] public Vector4[] Done;     // Clock it finished (0: it has not), the place it finished in (1 ..), Clock it last crossed the line (the lights going out, before its first lap), its best lap in seconds
	[Buffer( Party.Max )] public Vector4[] Tilt;     // its roll (radians, above 0 leaning to its right: it leans out of a turn) and its pitch (above 0 nose up: on the ramp and in the air), how hard its suspension is pressed 0..1, Clock it last left the ground
	[Buffer( Party.Max )] public int[] Rank;         // its place in the race now, 0 the best
	[Buffer( RaceTable.Boxes )] public float[] BoxBack;   // Clock an item box is back (0: it stands)
	[Buffer( Things )] public Vector4[] Thing;       // x, its height above the floor, z, what it is (NoThing, Slick, Flying)
	[Buffer( Things )] public Vector4[] ThingIs;     // the seat that let it go, Clock it did, metres round the lap it is, metres right of the centre line
	[Buffer( Things )] public Vector4[] ThingAims;   // a rocket: the seat it is after + 1 (0: none), 1 = it has taken its lane and keeps it, Clock it first went after that seat, Clock its target last heard it
	[Buffer( Events )] public Vector4[] Event;       // x, z, Clock (0: none), what happened (Bumped ..)
	[Buffer( Events )] public Vector4[] EventIs;     // the seat it happened to, the other seat or the item (-1: none; Lapped: the laps it has done; Finished: its place), its height above the floor, how hard 0..1
	[Buffer( Party.Max )] public Vector4[] Hand;     // 1 while its action was held, Clock until which its engine is stalled, Clock it last bumped a kart, Clock it last struck a wall
	[Buffer( Party.Max )] public Vector4[] Skid;     // seconds it has been turning hard (a drift starts at DriftArms), Clock its drift began, seconds it has been straightening in its drift, the turbo its last drift let go (0: none, 1, 2)
	[Buffer( Party.Max )] public Vector4[] Seen;     // seconds it has pushed without getting anywhere, seconds it has gone the wrong way, Clock until which nothing can spin it, the most laps it has had
	[Buffer( Party.Max )] public Vector4[] Whirl;    // how fast it spins while it spins out (radians a second), 1 while it is on a boost pad, item boxes it has taken, the round's second at which it began pushing on the grid (0: it is not; -1: its start is settled)
	[Buffer( Party.Max )] public Vector4[] Lift;     // where it is being lifted from to be set back on the road: x, height, z, Clock that began

	static float Wrapped( float a ) => a - 6.2831853f * floor( (a + 3.1415927f) / 6.2831853f );
	static Vector2 Capped( Vector2 v, float most ) { float far = length( v ); return far > most ? v * (most / far) : v; }
	static Vector2 Ahead( float heading ) => new Vector2( sin( heading ), cos( heading ) );
	static Vector3 World( Party party, Vector3 at ) => new Vector3( at.x, party.Ground + at.y, at.z );
	/// <summary>A boost, with one more fed into it: a stronger one that still outlasts the new is kept, otherwise the new takes over.</summary>
	static Vector4 Fed( Vector4 push, float strength, float seconds, float now )
	{
		bool keeps = now < push.x && push.y > strength && push.x >= now + seconds;
		return keeps ? push : new Vector4( strength >= push.y ? max( push.x, now + seconds ) : now + seconds, strength, push.z, push.w );
	}
	/// <summary>Metres round the lap, kept in 0..Length.</summary>
	public static float Lap( float s ) => s - RaceTable.Length * floor( s / RaceTable.Length );
	/// <summary>How far ahead round the lap `to` is of `from`, the short way: -Length / 2 .. Length / 2.</summary>
	public static float Gap( float from, float to ) { float d = Lap( to - from ); return d > RaceTable.Length * 0.5f ? d - RaceTable.Length : d; }
	/// <summary>The centre line at s metres round the lap: x, its height, z, what the stretch is (RaceTable.Road ..).</summary>
	public static Vector4 Line( float s )
	{
		float f = Lap( s ) / RaceTable.Spacing;
		int i = (int)f % RaceTable.Count, j = (i + 1) % RaceTable.Count;
		float t = f - floor( f );
		return new Vector4( mix( RaceTable.X[i], RaceTable.X[j], t ), mix( RaceTable.Y[i], RaceTable.Y[j], t ), mix( RaceTable.Z[i], RaceTable.Z[j], t ), RaceTable.Kind[i] );
	}
	/// <summary>The way the circuit runs at s metres round the lap (unit x, z).</summary>
	public static Vector2 Way( float s )
	{
		var a = Line( s - 0.25f ); var b = Line( s + 0.25f );
		var d = new Vector2( b.x - a.x, b.z - a.z );
		float far = length( d );
		return far > 1e-4f ? d / far : new Vector2( 0f, 1f );
	}
	/// <summary>A point `across` metres right of the centre line at s: x, its height, z, what the stretch is.</summary>
	public static Vector4 Beside( float s, float across )
	{
		var c = Line( s ); var way = Way( s );
		return new Vector4( c.x + way.y * across, c.y, c.z - way.x * across, c.w );
	}
	/// <summary>Whether s is on the ramps or over the gap: all of a ramp's deck is road, it has no shoulder.</summary>
	public static bool Decked( float s ) => abs( Gap( RaceTable.JumpAt, s ) ) < RaceTable.RampLong;
	public static Vector2 SpawnAt( int k ) => new Vector2( RaceTable.GridX[k], RaceTable.GridZ[k] );
	/// <summary>What the stretch at s is, exactly: the ramps and the gap by their metres from the jump, not by the table's half-metre samples.</summary>
	public static int What( float s )
	{
		float d = abs( Gap( RaceTable.JumpAt, s ) );
		return d < RaceTable.GapHalf ? RaceTable.Gap : d < RaceTable.RampLong ? RaceTable.Ramp : (int)Line( s ).w == RaceTable.Boost ? RaceTable.Boost : RaceTable.Road;
	}
	/// <summary>The road's height at s, exactly; in the gap the floor's.</summary>
	public static float High( float s )
	{
		float d = Gap( RaceTable.JumpAt, s ), far = abs( d );
		if ( far >= RaceTable.RampLong || far < RaceTable.GapHalf ) return 0f;
		float t = (RaceTable.RampLong - far) / (RaceTable.RampLong - RaceTable.GapHalf);
		return (d < 0f ? RaceTable.Lip : RaceTable.Landing) * t * t * (2f - t);
	}
	/// <summary>The line a flying thing keeps over s: the road, and across the gap from the lip to the landing.</summary>
	public static float Deck( float s )
	{
		float d = Gap( RaceTable.JumpAt, s );
		return abs( d ) < RaceTable.GapHalf ? mix( RaceTable.Lip, RaceTable.Landing, (d + RaceTable.GapHalf) / (2f * RaceTable.GapHalf) ) : High( s );
	}
	/// <summary>How steeply the road climbs at s, metres a metre driven the circuit's way.</summary>
	public static float Slope( float s )
	{
		float d = Gap( RaceTable.JumpAt, s ), far = abs( d ), span = RaceTable.RampLong - RaceTable.GapHalf;
		if ( far >= RaceTable.RampLong || far < RaceTable.GapHalf ) return 0f;
		float t = (RaceTable.RampLong - far) / span;
		return (d < 0f ? RaceTable.Lip : -RaceTable.Landing) * (4f * t - 3f * t * t) / span;
	}
	/// <summary>How far to either side a kart's middle may go at s: to the tyre wall, on a ramp to its rails, which stand as wide as the walls at its foot and close in to the road's width over the Funnel metres above it.</summary>
	public static float Edge( float s )
	{
		float far = abs( Gap( RaceTable.JumpAt, s ) );
		return RaceTable.Wide + RaceTable.Shoulder * smoothstep( RaceTable.RampLong - RaceTable.Funnel, RaceTable.RampLong, far ) - Girth;
	}
	/// <summary>Where on the lap a kart at p is, looked for only near s, where it was: the circuit crosses itself.</summary>
	public static float Tracked( Vector2 p, float s )
	{
		var a = Line( s ); s += clamp( dot( p - new Vector2( a.x, a.z ), Way( s ) ), -1f, 1f );
		var b = Line( s ); s += clamp( dot( p - new Vector2( b.x, b.z ), Way( s ) ), -1f, 1f );
		var c = Line( s ); s += clamp( dot( p - new Vector2( c.x, c.z ), Way( s ) ), -1f, 1f );
		return s;
	}

	/// <summary>
	/// What whoever plays means by the way they push: keys push only eight ways, so the push is turned toward the
	/// way the road runs a moment ahead, by no more than half the step between two keys (HandPull). The key nearest
	/// the road's way drives along the road, the next one over leaves it gently, and a push across or against the
	/// road is left as it is.
	/// </summary>
	public static Vector2 Pulled( Vector2 want, float s, float fast )
	{
		var road = Way( s + HandLooks * fast );
		float key = atan( want.x, want.y ), turn = Wrapped( atan( road.x, road.y ) - key ), most = HandPull * (1f - smoothstep( 1f, 1.5f, abs( turn ) ));
		return Ahead( key + clamp( turn, -most, most ) ) * length( want );
	}

	/// <summary>How far the whole race a seat has come: its laps and its metres round this one.</summary>
	public float Far( int seat ) => Run[seat].y * RaceTable.Length + Gap( RaceTable.StartAt, Run[seat].x ) + (Gap( RaceTable.StartAt, Run[seat].x ) < 0f ? RaceTable.Length : 0f);
	public bool Over( int seat ) => Done[seat].x > 0f;
	/// <summary>What Party keeps as the seat's place: x, the storey's floor plus its height, z, heading.</summary>
	public Vector4 Body( int seat ) => new Vector4( Kart[seat].x, Party.Level( Party.Race ) + Kart[seat].y, Kart[seat].z, Kart[seat].w );
	public Vector4 Going( int seat ) => new Vector4( KartGo[seat].x, KartGo[seat].y, KartGo[seat].z, 0f );

	bool In( Party party, int k ) => k < party.Players && party.State[k] == Party.Alive;
	float Loud( Party party, int k ) => party.Bot[k] == 0 ? 1f : 0.45f;

	[Rolled]
	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Opened = false; Ended = false; Broke = false; BrokeAt = 0f; FirstHome = 0f; Home = 0; EventNext = 0; ThingNext = 0;
		GoAt = 0f; Beeps = (int)clamp( floor( TestElapsed ) + (TestElapsed > 0f ? 1f : 0f), 0f, 3f ); SpinStaged = false; RescueStaged = false; RocketsStaged = 0; Engine = new Vector4( 0f, 1f, 0f, 1f ); Screech = 0f; Turbos = 0; Falls = 0; Keyed = Vector4.Zero; KeyedFor = Vector4.Zero; KeyedHit = Vector4.Zero;
		for ( int k = 0; k < Party.Max; k++ )
		{
			float s = (k == 1 && TestGap != 0f ? RaceTable.GridAt[0] + TestGap : RaceTable.GridAt[k]) + TestAhead, lane = k % 2 == 0 ? -0.85f : 0.85f;
			int own = (TestItems >> (k * 2)) & 3;
			if ( TestAhead != 0f ) lane = clamp( lane, -Edge( s ), Edge( s ) );
			var at = TestAhead != 0f ? Beside( s, lane ) : new Vector4( RaceTable.GridX[k], 0f, RaceTable.GridZ[k], 0f );
			var way = Way( s );
			bool flies = What( s ) == RaceTable.Gap;
			float laps = TestLaps + (Gap( RaceTable.StartAt, Lap( s ) ) < 0f ? -1f : 0f), side = TestCharge < 0f ? -1f : TestCharge > 0f ? 1f : 0f;
			Kart[k] = new Vector4( at.x, TestAhead != 0f ? Deck( s ) : 0f, at.z, TestAhead != 0f ? atan( way.x, way.y ) : RaceTable.GridTurn[k] );
			KartGo[k] = new Vector4( way.x * TestSpeed, flies ? 0f : Slope( s ) * TestSpeed, way.y * TestSpeed, 0f );
			Run[k] = new Vector4( Lap( s ), laps, lane, flies ? 1f : 0f ); Drive[k] = new Vector4( TestSpeed, side, abs( TestCharge ), side ); Push[k] = Vector4.Zero;
			Item[k] = new Vector4( own > 0 ? own : TestItem, 0f, 0f, -10f ); Done[k] = Vector4.Zero; Tilt[k] = new Vector4( 0f, 0f, 0f, -10f ); Rank[k] = k;
			Hand[k] = new Vector4( 0f, 0f, -10f, -10f ); Skid[k] = Vector4.Zero; Seen[k] = new Vector4( 0f, 0f, 0f, laps ); Whirl[k] = Vector4.Zero; Lift[k] = Vector4.Zero;
		}
		for ( int i = 0; i < RaceTable.Boxes; i++ ) BoxBack[i] = 0f;
		for ( int i = 0; i < Things; i++ ) { Thing[i] = Vector4.Zero; ThingIs[i] = Vector4.Zero; ThingAims[i] = Vector4.Zero; }
		for ( int i = 0; i < Events; i++ ) { Event[i] = Vector4.Zero; EventIs[i] = Vector4.Zero; }
		for ( int i = 0; i < 16; i++ ) Tally[i] = 0;
	}

	void Told( int what, Vector3 at, int seat, float other, float hard, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Tally[what]++;
		Event[slot] = new Vector4( at.x, at.z, now, what );
		EventIs[slot] = new Vector4( seat, other, at.y, clamp( hard, 0f, 1f ) );
	}

	Vector3 Where( int k ) => new Vector3( Kart[k].x, Kart[k].y, Kart[k].z );

	/// <summary>What a seat asks this tick: its keys or its bot, or what a test makes of it; a kart that has finished is driven round at a stroll.</summary>
	Vector4 Asked( Party party, int k, float now )
	{
		var wish = party.Wish[k];
		if ( TestStill && party.Bot[k] != 0 ) wish = Vector4.Zero;
		bool home = Over( k );
		if ( home || (TestAuto > 0 && (party.Bot[k] != 0 || TestAuto > 1)) )
		{
			var c = Kart[k]; var run = Run[k];
			float fast = length( new Vector2( KartGo[k].x, KartGo[k].z ) ), lane = home ? clamp( run.z, -1f, 1f ) : (k % 3 - 1) * 0.7f, push = home ? 0.4f : 1f;
			float reach = 2.2f + 0.3f * fast, room = min( Edge( run.x ), Edge( run.x + reach ) ) - 0.45f;
			var to = Beside( run.x + reach, clamp( lane, -room, room ) );
			var way = new Vector2( to.x - c.x, to.z - c.z );
			float far = length( way );
			bool waits = !Opened && Elapsed < Lights - 0.15f;
			wish = far > 1e-3f && !waits ? new Vector4( way.x / far * push, way.y / far * push, home ? 0f : wish.z, 0f ) : Vector4.Zero;
		}
		if ( k == 0 && !home && TestKeys > 0f )
		{
			var c = Kart[0];
			float fast = length( new Vector2( KartGo[0].x, KartGo[0].z ) );
			var to = Beside( Run[0].x + 2.2f + 0.3f * fast, 0f );
			var way = new Vector2( to.x - c.x, to.z - c.z );
			if ( now - Keyed.z >= TestKeys && length( way ) > 1e-3f )
			{
				var key = Ahead( floor( atan( way.x, way.y ) / 0.7853982f + 0.5f ) * 0.7853982f );
				if ( dot( key, new Vector2( Keyed.x, Keyed.y ) ) < 0.99f ) Keyed = new Vector4( key.x, key.y, now, Keyed.w + 1f );
			}
			wish = !Opened && Elapsed < Lights - 0.15f ? Vector4.Zero : new Vector4( Keyed.x, Keyed.y, wish.z, 0f );
			bool hunted = false;
			for ( int i = 0; i < Things; i++ ) if ( (int)Thing[i].w == Flying && (int)ThingAims[i].x == 1 && ThingAims[i].y > 0.5f ) hunted = true;
			if ( hunted && TestDodge > 0f && Elapsed >= TestDodge )
			{
				var road = Way( Run[0].x );
				var aside = Ahead( floor( (atan( road.x, road.y ) + (Run[0].z > 0f ? -1.5708f : 1.5708f)) / 0.7853982f + 0.5f ) * 0.7853982f );
				wish = new Vector4( aside.x, aside.y, wish.z, 0f );
			}
		}
		if ( k == 0 && !home && (TestWishX != 0f || TestWishZ != 0f) ) wish = new Vector4( TestWishX, TestWishZ, wish.z, 0f );
		if ( TestUse > 0f && !home && Elapsed >= TestUse && Elapsed < TestUse + 0.1f ) wish.z = 1f;
		return wish;
	}

	/// <summary>A boost given all at once: a turbo, a good start.</summary>
	void Thrown( Party party, int k, float strength, float seconds, float source, float now )
	{
		Push[k] = Fed( Push[k], strength, seconds, now );
		if ( Run[k].w < 0.5f )
		{
			var nose = Ahead( Kart[k].w ) * (BoostKick * strength);
			KartGo[k] = new Vector4( KartGo[k].x + nose.x, KartGo[k].y, KartGo[k].z + nose.y, KartGo[k].w );
		}
		Told( Boosted, Where( k ), k, source, strength, now );
		Sfx.At( Sounds.KartBoost, World( party, Where( k ) ), 0.9f * Loud( party, k ), 0.92f + 0.2f * strength + 0.01f * k );
	}

	/// <summary>A kart spins out: twice round, its drift and its boost gone; hopped, it is thrown up as well. One that was spun a moment ago, or is being set back, is spared.</summary>
	bool Spun( Party party, int k, float seconds, bool hopped, float now )
	{
		if ( now < Seen[k].z || Push[k].w > 0f ) return false;
		float turn = (Random.Hash( (uint)(k * 7 + EventNext), (uint)Round ) & 1u) == 0u ? 1f : -1f;
		Push[k] = new Vector4( min( Push[k].x, now ), 0f, now + seconds, 0f );
		Whirl[k] = new Vector4( turn * 12.566371f / seconds, Whirl[k].y, Whirl[k].z, Whirl[k].w );
		Drive[k] = new Vector4( Drive[k].x, 0f, 0f, 0f );
		Skid[k] = new Vector4( 0f, Skid[k].y, 0f, 0f );
		Seen[k] = new Vector4( Seen[k].x, Seen[k].y, now + seconds + SpinSpares, Seen[k].w );
		if ( hopped )
		{
			KartGo[k] = new Vector4( KartGo[k].x * 0.6f, RocketHop, KartGo[k].z * 0.6f, KartGo[k].w );
			Run[k] = new Vector4( Run[k].x, Run[k].y, Run[k].z, 1f );
			Tilt[k] = new Vector4( Tilt[k].x, Tilt[k].y, Tilt[k].z, now );
		}
		Sfx.At( Sounds.KartSpin, World( party, Where( k ) ), 0.9f * Loud( party, k ), 0.94f + 0.02f * k );
		if ( party.Bot[k] == 0 ) party.Jolt( hopped ? 0.8f : 0.5f );
		return true;
	}

	/// <summary>A kart is taken off the circuit and set back on it: where it is, or, fallen short of the jump, before the pad that feeds the ramp.</summary>
	void Saved( Party party, int k, bool fell, float now )
	{
		var c = Kart[k]; var run = Run[k];
		float s = fell ? Lap( RaceTable.JumpAt - RaceTable.RampLong - RescueBack ) : run.x;
		float across = fell ? (k % 3 - 1) * 0.7f : clamp( run.z, -0.9f, 0.9f );
		Told( Rescued, Where( k ), k, -1f, fell ? 1f : 0.5f, now );
		Sfx.At( Sounds.KartRescue, World( party, Where( k ) ), 0.8f * Loud( party, k ), 0.96f + 0.02f * k );
		Lift[k] = new Vector4( c.x, c.y, c.z, now );
		Run[k] = new Vector4( s, run.y, across, 1f );
		KartGo[k] = Vector4.Zero; Drive[k] = Vector4.Zero;
		Push[k] = new Vector4( min( Push[k].x, now ), 0f, 0f, now + RescueSeconds );
		Skid[k] = Vector4.Zero;
		Seen[k] = new Vector4( 0f, 0f, Seen[k].z, Seen[k].w );
	}

	/// <summary>A kart being set back: lifted from where it was, carried to its place on the road and let down facing the circuit's way.</summary>
	void Lifted( int k, float h, float now )
	{
		var lift = Lift[k]; var run = Run[k]; var c = Kart[k];
		float u = clamp( (now - lift.w) / RescueSeconds, 0f, 1f ), e = smoothstep( 0.1f, 0.8f, u ), ground = High( run.x );
		var to = Beside( run.x, run.z ); var way = Way( run.x );
		float facing = atan( way.x, way.y );
		Tilt[k] = new Vector4( Tilt[k].x * exp( -8f * h ), Tilt[k].y * exp( -8f * h ), Tilt[k].z * exp( -5f * h ), Tilt[k].w );
		if ( u >= 1f )
		{
			Kart[k] = new Vector4( to.x, ground, to.z, c.w + Wrapped( facing - c.w ) );
			KartGo[k] = Vector4.Zero;
			Run[k] = new Vector4( run.x, run.y, run.z, 0f );
			Push[k] = new Vector4( Push[k].x, Push[k].y, 0f, 0f );
			Seen[k] = new Vector4( 0f, 0f, now + RescueSpares, Seen[k].w );
			Tilt[k] = new Vector4( 0f, 0f, 0.5f, Tilt[k].w );
			return;
		}
		var p = new Vector3( mix( lift.x, to.x, e ), mix( lift.y, ground, e ) + RescueHigh * sin( 3.1416f * u ), mix( lift.z, to.z, e ) );
		Kart[k] = new Vector4( p.x, p.y, p.z, c.w + Wrapped( facing - c.w ) * (1f - exp( -5f * h )) );
		KartGo[k] = new Vector4( (p.x - c.x) / h, (p.y - c.y) / h, (p.z - c.z) / h, 0f );
	}

	/// <summary>A kart comes over the line having driven its lap the right way: its lap time, the bell, and after the last lap its place.</summary>
	void Crossed( Party party, int k, float now )
	{
		var seen = Seen[k]; var done = Done[k];
		float laps = Run[k].y;
		if ( laps <= seen.w ) return;
		Seen[k] = new Vector4( seen.x, seen.y, seen.z, laps );
		if ( laps < 1f || done.x > 0f ) return;
		float took = now - done.z;
		bool mine = party.Bot[k] == 0;
		done.z = now; done.w = took < 2f ? done.w : done.w > 0f ? min( done.w, took ) : took;
		if ( laps >= RaceTable.Laps )
		{
			Home++;
			done.x = now; done.y = Home;
			if ( FirstHome <= 0f ) FirstHome = now;
			Told( Finished, Where( k ), k, Home, 1f, now );
			Sfx.Flat( Sounds.RaceFinish, mine || Home == 1 ? 0.9f : 0.35f, 1f + 0.03f * (Home - 1) );
		}
		else
		{
			bool last = laps >= RaceTable.Laps - 1;
			Told( Lapped, Where( k ), k, laps, last ? 1f : 0.5f, now );
			if ( mine && last ) Sfx.Flat( Sounds.FinalLap, 0.9f, 1f );
			else Sfx.At( Sounds.LapBell, World( party, Where( k ) ), mine ? 0.85f : 0.3f, 1f + 0.04f * laps );
		}
		Done[k] = done;
	}

	/// <summary>
	/// One kart, one step of time. On the ground it is a speed along a course: the nose turns toward the stick, the
	/// course follows the nose as fast as the tyres grip, and in a drift they grip little, so it slides. In the air it
	/// only falls. Then the walls, its place on the lap, the line, the ramps and the gap.
	/// </summary>
	[Rolled]
	void Driven( Party party, int k, float h, float now )
	{
		if ( Push[k].w > 0f ) { Lifted( k, h, now ); return; }
		var c = Kart[k]; var g = KartGo[k]; var run = Run[k]; var d = Drive[k]; var push = Push[k]; var tilt = Tilt[k]; var skid = Skid[k]; var hand = Hand[k]; var whirl = Whirl[k];
		bool mine = party.Bot[k] == 0, air = run.w > 0.5f, spun = now < push.z;
		if ( !spun ) push.z = 0f;
		var wish = Asked( party, k, now );
		var want = Capped( new Vector2( wish.x, wish.y ), 1f );
		float pushed = length( want ), power = now < hand.y ? 0f : pushed;
		var v = new Vector2( g.x, g.z );
		if ( mine && pushed > 0.1f ) want = Pulled( want, run.x, length( v ) );
		float heading = c.w, rate = g.w, steer = 0f, side = d.w, charge = d.z;
		float fast = length( v ), sense = dot( v, Ahead( heading ) ) < -0.05f ? -1f : 1f, u = fast * sense;
		float course = fast > 0.4f ? atan( v.x * sense, v.y * sense ) : heading;
		float live = now < push.x ? push.y * clamp( (push.x - now) / BoostFades, 0f, 1f ) : 0f;
		float rough = Decked( run.x ) ? 0f : smoothstep( RaceTable.Wide - 0.3f, RaceTable.Wide + 0.4f, abs( run.z ) ) * (1f - 0.7f * live);
		float off = pushed > 0.1f ? Wrapped( atan( want.x, want.y ) - heading ) : 0f;
		int let = 0;
		if ( spun )
		{
			rate = whirl.x;
			if ( !air ) u *= exp( -SpinDrag * h );
			side = 0f; charge = 0f; skid.x = 0f;
		}
		else if ( air )
		{
			steer = clamp( off * (mine ? HandGain : SteerGain), -1f, 1f );
			rate = mix( rate, steer * AirTurns, 1f - exp( -TurnQuick * h ) );
			side = 0f; charge = 0f; skid.x = 0f;
		}
		else
		{
			bool back = abs( off ) > BackFrom && (!mine || u < HandBacks);
			steer = clamp( off * (mine ? HandGain : SteerGain), -1f, 1f );
			float cruise = power < 0.05f ? 1f : smoothstep( 0f, 0.8f, power );
			float top = (TopSpeed * cruise * mix( 1f, ShoulderKeeps, rough ) + BoostAdds * live) * (side != 0f ? DriftKeeps : 1f);
			if ( back )
			{
				if ( u > 0.6f ) u = max( u - Brake * h, 0f );
				else u = max( u - BackPull * power * h, min( u, -BackSpeed ) );
			}
			else
			{
				float gain = power * mix( Launch, Pull, clamp( u / max( top, 1f ), 0f, 1f ) ) + live * BoostShove;
				if ( u > top ) u = max( u - Drag * (1f + 2f * rough) * h, top );
				else u = min( u + gain * h, top );
				if ( power < 0.05f && live <= 0f ) u = u > 0f ? max( u - Coast * h, 0f ) : min( u + Coast * h, 0f );
			}
			u -= SlopeDrag * Slope( run.x ) * dot( Ahead( heading ), Way( run.x ) ) * h;
			float most = min( abs( u ) / TurnRadius, mix( TurnSlow, TurnFast, smoothstep( 3f, TopSpeed, abs( u ) ) ) );
			float wanted = steer * most;
			if ( back && u <= 0.6f ) wanted = (off < 0f ? -1f : 1f) * min( BackTurns, abs( u ) / 0.8f );
			bool hard = abs( steer ) > 0.9f && !back && u > DriftFrom && rough < 0.5f;
			skid.x = hard ? skid.x + h : max( skid.x - 2f * h, 0f );
			if ( side == 0f && skid.x >= (mine ? HandArms : DriftArms) )
			{
				side = steer < 0f ? -1f : 1f; charge = 0f; skid.y = now; skid.z = 0f;
				if ( k == 0 && TestKeys > 0f ) KeyedFor.y += 1f;
			}
			if ( side != 0f )
			{
				float tight = clamp( off * side * DriftGain, -0.3f, 1f );
				wanted = side * (DriftTurn + DriftSteer * tight);
				charge = min( charge + h * (0.55f + 0.45f * clamp( tight, 0f, 1f )) / ChargeSeconds, 1f );
				skid.z = tight < DriftEases ? skid.z + h : 0f;
				bool lost = u < DriftDies || back || rough > 0.8f;
				if ( lost || skid.z > DriftLets )
				{
					let = lost ? 0 : charge >= 1f ? 2 : charge >= FirstStage ? 1 : 0;
					side = 0f; charge = 0f; skid.x = 0f; skid.z = 0f; skid.w = let;
				}
			}
			rate = mix( rate, wanted, 1f - exp( -TurnQuick * h ) );
			if ( k == 0 && TestKeys > 0f ) KeyedFor += new Vector4( side != 0f ? h : 0f, 0f, u < -0.3f ? h : 0f, abs( u ) < 0.5f ? h : 0f );
		}
		heading += rate * h;
		if ( !air && !spun ) course = heading - Wrapped( heading - course ) * exp( -(side != 0f ? DriftGrip : Grip) * h );
		v = Ahead( course ) * u;
		if ( let > 0 )
		{
			Turbos++;
			float strength = let == 2 ? SuperStrong : MiniStrong;
			push = Fed( push, strength, let == 2 ? SuperSeconds : MiniSeconds, now );
			v += Ahead( heading ) * (BoostKick * strength);
			Told( Boosted, new Vector3( c.x, c.y, c.z ), k, -1f, strength, now );
			Sfx.At( Sounds.KartBoost, World( party, new Vector3( c.x, c.y, c.z ) ), 0.8f * Loud( party, k ), let == 2 ? 1.18f : 1.04f );
		}

		var at = new Vector2( c.x, c.z ) + v * h;
		float s = Tracked( at, run.x );
		var mid = Line( s ); var way = Way( s );
		var right = new Vector2( way.y, -way.x );
		float across = dot( at - new Vector2( mid.x, mid.z ), right ), edge = Edge( s );
		if ( abs( across ) > edge )
		{
			var n = right * (across < 0f ? -1f : 1f);
			at -= n * (abs( across ) - edge);
			across = across < 0f ? -edge : edge;
			float into = dot( v, n );
			if ( into > 0f )
			{
				v = (v - n * (into * (1f + WallBounce))) * (1f - WallScrub * clamp( into / 6f, 0f, 1f ));
				if ( into > 2.5f ) { side = 0f; charge = 0f; skid.x = 0f; }
				if ( into > 1.2f && now - hand.w > 0.3f )
				{
					hand.w = now;
					if ( k == 0 && TestKeys > 0f ) KeyedHit = new Vector4( KeyedHit.x + 1f, Lap( s ), across, into );
					Told( Walled, new Vector3( at.x, c.y, at.y ), k, -1f, into / 8f, now );
					Sfx.At( Sounds.KartWall, World( party, new Vector3( at.x, c.y, at.y ) ), clamp( into / 7f, 0.3f, 1f ) * Loud( party, k ), 0.9f + 0.02f * k );
					if ( mine ) party.Jolt( clamp( into / 14f, 0.15f, 0.5f ) );
				}
			}
		}
		float before = Gap( RaceTable.StartAt, run.x ), after = Gap( RaceTable.StartAt, s ), laps = run.y;
		if ( before < 0f && after >= 0f && after - before < 5f ) laps += 1f;
		if ( before >= 0f && after < 0f && before - after < 5f ) laps -= 1f;
		s = Lap( s );

		int kind = What( s );
		float ground = High( s ), y = c.y, vy = g.y, climb = Slope( s ) * dot( v, way );
		bool fell = false;
		if ( !air )
		{
			if ( kind == RaceTable.Gap )
			{
				air = true; tilt.w = now;
				Told( Jumped, new Vector3( at.x, y, at.y ), k, -1f, length( v ) / (TopSpeed + BoostAdds), now );
			}
			else { y = ground; vy = climb; }
		}
		if ( air )
		{
			vy -= Gravity * h; y += vy * h;
			if ( y <= ground )
			{
				if ( kind == RaceTable.Gap || ground - y > Forgives ) { fell = true; y = max( y, 0f ); }
				else
				{
					float blow = clamp( max( climb - vy, 0f ) / LandHard, 0f, 1f );
					y = ground; vy = climb; air = false;
					tilt.z = max( tilt.z, blow );
					v *= 1f - 0.12f * blow;
					if ( now - tilt.w > 0.12f )
					{
						Told( Landed, new Vector3( at.x, y, at.y ), k, -1f, blow, now );
						Sfx.At( Sounds.KartLand, World( party, new Vector3( at.x, y, at.y ) ), (0.4f + 0.6f * blow) * Loud( party, k ), 0.95f + 0.02f * k );
						if ( mine ) party.Jolt( 0.15f + 0.4f * blow );
					}
				}
			}
		}
		bool pad = !air && !spun && kind == RaceTable.Boost && abs( across ) < RaceTable.Wide + 0.2f;
		if ( pad )
		{
			if ( whirl.y < 0.5f && !(now < push.x && push.y >= PadStrong) )
			{
				v += Ahead( heading ) * (BoostKick * PadStrong);
				Told( Boosted, new Vector3( at.x, y, at.y ), k, -1f, PadStrong, now );
				Sfx.At( Sounds.KartBoost, World( party, new Vector3( at.x, y, at.y ) ), 0.7f * Loud( party, k ), 0.98f + 0.01f * k );
			}
			push = Fed( push, PadStrong, PadSeconds, now );
		}
		whirl.y = pad ? 1f : 0f;

		float lean = air ? 0f : clamp( -rate * u * 0.02f, -0.24f, 0.24f );
		float nod = air ? atan( vy, max( length( v ), 2f ) ) : atan( Slope( s ) * dot( Ahead( heading ), way ), 1f );
		tilt.x = mix( tilt.x, lean, 1f - exp( -10f * h ) );
		tilt.y = mix( tilt.y, nod, 1f - exp( -(air ? 5f : 14f) * h ) );
		tilt.z *= exp( -5f * h );
		Kart[k] = new Vector4( at.x, y, at.y, heading );
		KartGo[k] = new Vector4( v.x, vy, v.y, rate );
		Run[k] = new Vector4( s, laps, across, air ? 1f : 0f );
		Drive[k] = new Vector4( dot( v, Ahead( heading ) ), steer, charge, side );
		Push[k] = push; Tilt[k] = tilt; Skid[k] = skid; Hand[k] = hand; Whirl[k] = whirl;
		if ( laps > run.y ) Crossed( party, k, now );
		if ( fell ) { Falls++; Saved( party, k, true, now ); }
	}

	/// <summary>Karts are solid: two that touch are parted and trade what they were closing at, the faster and the boosted the heavier. One flying over another does not touch it.</summary>
	[Rolled]
	void Knocked( Party party, float now )
	{
		for ( int i = 0; i < party.Players; i++ )
			for ( int j = i + 1; j < party.Players; j++ )
			{
				if ( !In( party, i ) || !In( party, j ) || Push[i].w > 0f || Push[j].w > 0f ) continue;
				var a = Kart[i]; var b = Kart[j];
				if ( abs( a.y - b.y ) > BumpTall ) continue;
				var apart = new Vector2( b.x - a.x, b.z - a.z );
				float far = length( apart );
				if ( far >= 2f * Girth ) continue;
				var n = far > 1e-3f ? apart / far : Ahead( a.w );
				var va = new Vector2( KartGo[i].x, KartGo[i].z ); var vb = new Vector2( KartGo[j].x, KartGo[j].z );
				float ma = 1f + 0.12f * length( va ) + (now < Push[i].x ? 0.8f : 0f), mb = 1f + 0.12f * length( vb ) + (now < Push[j].x ? 0.8f : 0f);
				float overlap = 2f * Girth - far, closing = dot( va - vb, n );
				Kart[i] = new Vector4( a.x - n.x * overlap * mb / (ma + mb), a.y, a.z - n.y * overlap * mb / (ma + mb), a.w );
				Kart[j] = new Vector4( b.x + n.x * overlap * ma / (ma + mb), b.y, b.z + n.y * overlap * ma / (ma + mb), b.w );
				if ( closing <= 0f ) continue;
				float blow = (1f + BumpBounce) * closing * ma * mb / (ma + mb);
				va -= n * (blow / ma); vb += n * (blow / mb);
				KartGo[i] = new Vector4( va.x, KartGo[i].y, va.y, KartGo[i].w );
				KartGo[j] = new Vector4( vb.x, KartGo[j].y, vb.y, KartGo[j].w );
				if ( closing < 1.5f || now - Hand[i].z < 0.25f || now - Hand[j].z < 0.25f ) continue;
				Hand[i] = new Vector4( Hand[i].x, Hand[i].y, now, Hand[i].w );
				Hand[j] = new Vector4( Hand[j].x, Hand[j].y, now, Hand[j].w );
				var mid = new Vector3( (a.x + b.x) * 0.5f, (a.y + b.y) * 0.5f, (a.z + b.z) * 0.5f );
				bool mine = party.Bot[i] == 0 || party.Bot[j] == 0;
				Told( Bumped, mid, i, j, closing / 8f, now );
				Sfx.At( Sounds.KartBump, World( party, mid ), clamp( closing / 7f, 0.3f, 1f ) * (mine ? 1f : 0.45f), 0.9f + 0.03f * ((i + j) & 3) );
				if ( mine ) party.Jolt( clamp( closing / 16f, 0.12f, 0.45f ) );
			}
	}

	[Rolled]
	int Spare()
	{
		int pick = -1;
		for ( int i = 0; i < Things; i++ ) if ( pick < 0 && (int)Thing[i].w == NoThing ) pick = i;
		if ( pick < 0 ) pick = ThingNext % Things;
		ThingNext++;
		return pick;
	}

	/// <summary>What a box gives: the leader mostly oil, the back of the field mostly turbos and rockets.</summary>
	int Dealt( Party party, int k )
	{
		float back = party.Players > 1 ? Rank[k] / (float)(party.Players - 1) : 0.5f;
		float roll = Random.Float( Random.Hash( (uint)(k * 17 + (int)Whirl[k].z * 5 + 3), (uint)(party.Luck + Round * 131) ) );
		float oil = mix( 0.7f, 0.08f, back ), rocket = Rank[k] == 0 ? 0f : mix( 0.08f, 0.46f, back );
		return roll < oil ? Oil : roll < oil + rocket ? Rocket : Turbo;
	}

	/// <summary>The oil goes down a kart's length behind it, on the road.</summary>
	void Shed( Party party, int k, float now )
	{
		var c = Kart[k];
		var behind = new Vector2( c.x, c.z ) - Ahead( c.w ) * 1.1f;
		float s = Tracked( behind, Run[k].x );
		if ( What( s ) == RaceTable.Gap ) s = RaceTable.JumpAt - RaceTable.GapHalf - 0.6f;
		var mid = Line( s ); var way = Way( s );
		float across = clamp( dot( behind - new Vector2( mid.x, mid.z ), new Vector2( way.y, -way.x ) ), -Edge( s ), Edge( s ) );
		var at = Beside( s, across );
		int slot = Spare();
		Thing[slot] = new Vector4( at.x, High( s ), at.z, Slick );
		ThingIs[slot] = new Vector4( k, now, Lap( s ), across ); ThingAims[slot] = Vector4.Zero;
		Told( Dropped, new Vector3( at.x, High( s ), at.z ), k, Oil, 1f, now );
		Sfx.At( Sounds.OilDrop, World( party, new Vector3( at.x, High( s ), at.z ) ), 0.8f * Loud( party, k ), 0.96f + 0.02f * k );
	}

	void Fired( Party party, int k, float now )
	{
		float s = Lap( Run[k].x + 1.2f ), across = Run[k].z;
		var at = Beside( s, across );
		int slot = Spare();
		Thing[slot] = new Vector4( at.x, Deck( s ) + RocketRides, at.z, Flying );
		ThingIs[slot] = new Vector4( k, now, s, across ); ThingAims[slot] = Vector4.Zero;
		Told( Launched, new Vector3( at.x, Deck( s ) + RocketRides, at.z ), k, Rocket, 1f, now );
		Sfx.At( Sounds.FizzAway, World( party, new Vector3( at.x, Deck( s ) + RocketRides, at.z ) ), 0.9f * Loud( party, k ), 0.96f + 0.02f * k );
	}

	/// <summary>The action, on its press: the item a kart holds is used, once its roulette has stopped.</summary>
	void Ordered( Party party, int k, float now )
	{
		var wish = Asked( party, k, now );
		var hand = Hand[k];
		bool act = wish.z > 0.5f, pressed = act && hand.x < 0.5f;
		Hand[k] = new Vector4( act ? 1f : 0f, hand.y, hand.z, hand.w );
		var item = Item[k];
		int held = (int)item.x;
		if ( !pressed || held == NoItem || now < item.z || Push[k].w > 0f || now < Push[k].z || Over( k ) ) return;
		Item[k] = new Vector4( NoItem, item.y, item.z, now );
		if ( held == Turbo ) Thrown( party, k, 1f, TurboSeconds, Turbo, now );
		else if ( held == Oil ) Shed( party, k, now );
		else Fired( party, k, now );
	}

	/// <summary>The boxes and the oil on the road: a kart that drives into a box takes it, and one that drives through oil spins out.</summary>
	[Rolled]
	void Met( Party party, float now )
	{
		for ( int i = 0; i < RaceTable.Boxes; i++ ) if ( BoxBack[i] > 0f && now >= BoxBack[i] ) BoxBack[i] = 0f;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( !In( party, k ) || Push[k].w > 0f ) continue;
			var at = new Vector2( Kart[k].x, Kart[k].z );
			for ( int i = 0; i < RaceTable.Boxes; i++ )
			{
				if ( BoxBack[i] > 0f || Kart[k].y > 1.2f || abs( Gap( RaceTable.BoxAt[i], Run[k].x ) ) > 3f ) continue;
				if ( k == 0 && TestBoxAt > 0f && abs( Gap( TestBoxAt, RaceTable.BoxAt[i] ) ) > 3f ) continue;
				if ( length( at - new Vector2( RaceTable.BoxX[i], RaceTable.BoxZ[i] ) ) > BoxReach ) continue;
				BoxBack[i] = now + BoxSeconds;
				bool takes = (int)Item[k].x == NoItem && !Over( k );
				int gives = takes ? (k == 0 && TestGives > 0 ? clamp( TestGives, Turbo, Rocket ) : Dealt( party, k )) : -1;
				if ( takes )
				{
					Item[k] = new Vector4( gives, now, now + Roulette, Item[k].w );
					Whirl[k] = new Vector4( Whirl[k].x, Whirl[k].y, Whirl[k].z + 1f, Whirl[k].w );
					if ( party.Bot[k] == 0 ) Sfx.Flat( Sounds.ItemRoll, 0.7f, 1f );
				}
				Told( Picked, new Vector3( RaceTable.BoxX[i], 0.6f, RaceTable.BoxZ[i] ), k, gives, takes ? 1f : 0.3f, now );
				Sfx.At( Sounds.ItemBox, World( party, new Vector3( RaceTable.BoxX[i], 0.6f, RaceTable.BoxZ[i] ) ), (takes ? 0.8f : 0.4f) * Loud( party, k ), 0.96f + 0.02f * k );
			}
			if ( Run[k].w > 0.5f ) continue;
			for ( int i = 0; i < Things; i++ )
			{
				if ( (int)Thing[i].w != Slick || abs( Kart[k].y - Thing[i].y ) > 0.7f ) continue;
				if ( length( at - new Vector2( Thing[i].x, Thing[i].z ) ) > SlickReach ) continue;
				int owner = (int)ThingIs[i].x;
				if ( owner == k && now - ThingIs[i].y < 1f ) continue;
				if ( !Spun( party, k, OilSpins, false, now ) ) continue;
				Told( Slipped, Where( k ), k, owner, 1f, now );
				Thing[i] = Vector4.Zero; ThingIs[i] = Vector4.Zero;
			}
		}
	}

	/// <summary>
	/// The rockets fly up the road after the first kart ahead: one shifts toward its target's lane no faster than
	/// RocketShifts, and once it is within RocketCommits metres and in that lane it keeps the lane, so a kart that
	/// swerves or drifts out of it in time is passed and one that holds its line is hit. Its target is told (Aimed)
	/// and, if it plays, hears it come. The oil dries up in time.
	/// </summary>
	[Rolled]
	void Flown( Party party, float dt, float now )
	{
		for ( int i = 0; i < Things; i++ )
		{
			int kind = (int)Thing[i].w;
			if ( kind == NoThing ) continue;
			var its = ThingIs[i];
			float age = now - its.y;
			if ( kind == Slick )
			{
				if ( age > SlickLasts ) { Thing[i] = Vector4.Zero; ThingIs[i] = Vector4.Zero; }
				continue;
			}
			int owner = (int)its.x, prey = -1;
			float nearest = RocketSees;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == owner || !In( party, j ) || Push[j].w > 0f ) continue;
				float ahead = Gap( its.z, Run[j].x );
				if ( ahead > -0.5f && ahead < nearest ) { nearest = ahead; prey = j; }
			}
			var aims = ThingAims[i];
			if ( prey + 1 != (int)aims.x )
			{
				aims = new Vector4( prey + 1, 0f, now, 0f );
				if ( prey >= 0 ) Told( Aimed, Where( prey ), prey, owner, 0.5f, now );
			}
			if ( prey >= 0 && nearest < RocketCommits && abs( Run[prey].z - its.w ) < RocketLines ) aims.y = 1f;
			if ( prey >= 0 && party.Bot[prey] == 0 && now - aims.w > (aims.y > 0.5f ? 0.13f : 0.28f) )
			{
				aims.w = now;
				Sfx.Flat( Sounds.RaceBeep, 0.5f, aims.y > 0.5f ? 1.9f : 1.5f );
			}
			float s = Lap( its.z + RocketSpeed * dt ), shift = (prey >= 0 ? RocketShifts : 1f) * dt, room = Edge( s ) + Girth - 0.3f;
			float across = clamp( aims.y > 0.5f ? its.w : its.w + clamp( (prey >= 0 ? Run[prey].z : 0f) - its.w, -shift, shift ), -room, room );
			var at = Beside( s, across );
			bool hits = prey >= 0 && nearest < RocketSpeed * dt + 0.8f && abs( Run[prey].z - across ) < RocketWide;
			ThingAims[i] = aims;
			if ( hits && Spun( party, prey, RocketSpins, true, now ) )
			{
				Told( Struck, Where( prey ), prey, owner, 1f, now );
				Sfx.At( Sounds.FizzHit, World( party, Where( prey ) ), party.Bot[prey] == 0 || (owner < Party.Max && party.Bot[owner] == 0) ? 1f : 0.55f, 0.96f + 0.02f * prey );
				Thing[i] = Vector4.Zero; ThingIs[i] = Vector4.Zero; ThingAims[i] = Vector4.Zero;
				continue;
			}
			if ( age > RocketLasts ) { Thing[i] = Vector4.Zero; ThingIs[i] = Vector4.Zero; ThingAims[i] = Vector4.Zero; continue; }
			Thing[i] = new Vector4( at.x, Deck( s ) + RocketRides, at.z, Flying );
			ThingIs[i] = new Vector4( its.x, its.y, s, across );
		}
	}

	/// <summary>On the grid, under the lights: when each seat began to push is kept, and each light is heard.</summary>
	[Rolled]
	void Revved( Party party, float now )
	{
		if ( Beeps < 3 && Elapsed >= Beeps ) { Beeps++; Sfx.Flat( Sounds.RaceBeep, 0.8f, 1f ); }
		for ( int k = 0; k < party.Players; k++ )
		{
			var wish = Asked( party, k, now );
			bool pushes = length( new Vector2( wish.x, wish.y ) ) > 0.5f;
			Whirl[k] = new Vector4( Whirl[k].x, Whirl[k].y, Whirl[k].z, pushes ? (Whirl[k].w > 0f ? Whirl[k].w : max( Elapsed, 0.001f )) : 0f );
		}
	}

	/// <summary>The lights go out. A seat that began to push in the last moment gets away with a boost; one that has pushed for long stalls.</summary>
	[Rolled]
	void Open( Party party, float now )
	{
		Opened = true; GoAt = now;
		bool lit = TestElapsed < Lights;
		if ( lit ) Sfx.Flat( Sounds.RaceGo, 0.9f, 1f );
		for ( int k = 0; k < Party.Max; k++ )
		{
			Done[k] = new Vector4( 0f, 0f, now, 0f );
			float began = Whirl[k].w, held = Elapsed - began;
			if ( !lit ) { Whirl[k] = new Vector4( Whirl[k].x, Whirl[k].y, Whirl[k].z, -1f ); continue; }
			if ( began <= 0f || !In( party, k ) ) continue;
			Whirl[k] = new Vector4( Whirl[k].x, Whirl[k].y, Whirl[k].z, -1f );
			if ( held <= StartWindow ) Thrown( party, k, StartStrong, StartSeconds, -1f, now );
			else if ( held > StallFrom ) Hand[k] = new Vector4( Hand[k].x, now + StallSeconds, Hand[k].z, Hand[k].w );
		}
	}

	/// <summary>The moment after the lights: a seat that had not pushed yet and does now still gets its boost.</summary>
	[Rolled]
	void Sprung( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( Whirl[k].w != 0f || !In( party, k ) ) continue;
			var wish = Asked( party, k, now );
			bool late = now - GoAt > StartLate;
			if ( !late && length( new Vector2( wish.x, wish.y ) ) <= 0.5f ) continue;
			Whirl[k] = new Vector4( Whirl[k].x, Whirl[k].y, Whirl[k].z, -1f );
			if ( !late ) Thrown( party, k, StartStrong, StartSeconds, -1f, now );
		}
	}

	/// <summary>A kart that pushes and gets nowhere, or keeps going the wrong way, is set back on the road where it is; and what the tests stage.</summary>
	[Rolled]
	void Minded( Party party, float dt, float now )
	{
		if ( TestSpin > 0f && !SpinStaged && Elapsed >= TestSpin ) { SpinStaged = true; Spun( party, 1, OilSpins, false, now ); }
		if ( TestRescue > 0f && !RescueStaged && Elapsed >= TestRescue ) { RescueStaged = true; if ( Push[2].w <= 0f ) Saved( party, 2, false, now ); }
		if ( TestRocket > 0f && RocketsStaged < 2 && Elapsed >= TestRocket + 5f * RocketsStaged )
		{
			RocketsStaged++;
			float from = Lap( Run[0].x - 10f );
			var at = Beside( from, Run[0].z );
			int slot = Spare();
			Thing[slot] = new Vector4( at.x, Deck( from ) + RocketRides, at.z, Flying );
			ThingIs[slot] = new Vector4( 1f, now, from, Run[0].z ); ThingAims[slot] = Vector4.Zero;
			Told( Launched, new Vector3( at.x, Deck( from ) + RocketRides, at.z ), 1, Rocket, 1f, now );
		}
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( !In( party, k ) || Push[k].w > 0f || now < Push[k].z || Run[k].w > 0.5f ) continue;
			var wish = Asked( party, k, now );
			var v = new Vector2( KartGo[k].x, KartGo[k].z );
			bool stuck = length( new Vector2( wish.x, wish.y ) ) > 0.5f && length( v ) < 0.7f && now >= Hand[k].y;
			bool wrong = dot( v, Way( Run[k].x ) ) < -1.2f;
			var seen = Seen[k];
			seen.x = stuck ? seen.x + dt : 0f;
			seen.y = wrong ? seen.y + dt : max( seen.y - dt, 0f );
			Seen[k] = seen;
			if ( seen.x > StuckSeconds || seen.y > WrongSeconds ) Saved( party, k, false, now );
		}
	}

	[Rolled]
	void Ranked( Party party )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			float mine = Over( k ) ? 1e6f - Done[k].y : Far( k );
			for ( int j = 0; j < party.Players; j++ )
			{
				float theirs = Over( j ) ? 1e6f - Done[j].y : Far( j );
				if ( j != k && (theirs > mine || (theirs == mine && j < k)) ) ahead++;
			}
			Rank[k] = k < party.Players ? ahead : k;
		}
	}

	/// <summary>The human's own engine, its pitch following its speed, the nearest other kart's, and the skid of a drift or a spin.</summary>
	[Rolled]
	void Heard( Party party, bool live, float dt, float now )
	{
		int ear = -1;
		for ( int k = 0; k < party.Players; k++ ) if ( party.Bot[k] == 0 && ear < 0 ) ear = k;
		var from = ear >= 0 ? new Vector2( Kart[ear].x, Kart[ear].z ) : Vector2.Zero;
		float own = 0f, ownPitch = 1f, near = 0f, nearPitch = 1f, skid = 0f;
		if ( live )
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( !In( party, k ) ) continue;
				bool lifted = Push[k].w > 0f;
				float pace = Opened ? min( length( new Vector2( KartGo[k].x, KartGo[k].z ) ) / TopSpeed, 1.6f ) : 0.4f * min( length( new Vector2( party.Wish[k].x, party.Wish[k].y ) ), 1f );
				float boost = now < Push[k].x ? Push[k].y : 0f;
				float loud = (0.22f + 0.2f * pace) * (lifted ? 0.4f : 1f), pitch = 0.7f + 0.75f * pace + 0.12f * boost;
				float slides = lifted || Run[k].w > 0.5f ? 0f : now < Push[k].z ? 0.8f : Drive[k].w != 0f ? 0.45f + 0.35f * Drive[k].z : 0f;
				if ( k == ear ) { own = loud; ownPitch = pitch; skid = max( skid, slides ); continue; }
				float far = length( new Vector2( Kart[k].x, Kart[k].z ) - from ), fade = 0.6f / (1f + far * far / 40f);
				loud *= fade; skid = max( skid, slides * fade );
				if ( loud > near ) { near = loud; nearPitch = pitch * 1.07f; }
			}
		float ease = 1f - exp( -8f * dt ), gain = Profile.Gain( Profile.Effects );
		Engine = new Vector4( mix( Engine.x, own, ease ), mix( Engine.y, ownPitch, ease ), mix( Engine.z, near, ease ), mix( Engine.w, nearPitch, ease ) );
		Screech = mix( Screech, skid, 1f - exp( -(skid > Screech ? 25f : 10f) * dt ) );
		Vol.Loop2D( EngineVoice, Sounds.KartEngine, max( Engine.x * gain, 0.002f ), Engine.y );
		Vol.Loop2D( NearVoice, Sounds.KartEngine, max( Engine.z * gain, 0.002f ), Engine.w );
		Vol.Loop2D( SkidVoice, Sounds.KartSkid, max( Screech * 0.5f * gain, 0.002f ), 0.95f + 0.2f * Screech );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Race;
		bool coming = party.Floor == Party.Race - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set || (here && Opened && party.Phase == Party.Intro) ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool playing = party.Phase == Party.Play && !Ended;
		if ( party.Phase == Party.Play ) Elapsed = party.Since + TestElapsed;
		float left = max( party.RoundSeconds - Elapsed, 0f );
		if ( (party.Phase == Party.Break || party.Phase == Party.Fall) && !Broke ) { Broke = true; BrokeAt = now; }
		if ( playing && !Opened )
		{
			Revved( party, now );
			if ( Elapsed >= Lights ) Open( party, now );
		}
		else if ( playing )
		{
			int steps = clamp( (int)ceil( dt / 0.0125f ), 1, 4 );
			float h = dt / steps;
			Sprung( party, now );
			for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) ) Ordered( party, k, now );
			for ( int s = 0; s < steps; s++ )
			{
				float at = now - dt + h * (s + 1);
				for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) ) Driven( party, k, h, at );
				Knocked( party, at );
			}
			Ranked( party );
			Met( party, now );
			Flown( party, dt, now );
			Minded( party, dt, now );
			party.Bounds( new Vector4( 0f, 0f, RaceTable.Half - 1f, 0f ), Vector4.Zero );
		}
		Ranked( party );
		Heard( party, party.Phase == Party.Intro || party.Phase == Party.Play, dt, now );
		bool over = left < 0.12f || (Home >= party.Players && !TestOpen) || (FirstHome > 0f && now - FirstHome > AfterFirst);
		if ( !playing || !over ) return;
		Ended = true;
		for ( int k = 0; k < party.Players; k++ ) party.Placed( k, Rank[k] + 1 );
		party.Finish();
	}
}
