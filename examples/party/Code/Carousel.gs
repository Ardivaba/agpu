using static Sandbox.Gpu.Glsl;

/// <summary>
/// The carousel: a round fairground deck that turns, faster all round long, with a post in its middle. The seats
/// stand in a row along the near side of it, at the bottom of the picture, each in its own lane in the order of
/// their badges: a seat walks only in and out along its lane, between three rows, and never changes places with
/// another. Arms sweep over the deck from the post to the rim and pass along the row one seat after the next: a bar
/// goes round low and has to be jumped (the action is the jump; nobody dashes here); a gate goes round the other
/// way, a wall with one doorway in it at one of the three rows, and has to be stood in line with; its doorway moves
/// to another row while it is round the far side, in plain sight. An arm that touches a seat takes one of its lives
/// and knocks it down for a moment; a seat with no life left is thrown off and is out, and the last one on wins.
/// More arms come as the round goes on, each from the far side and shown for a moment before it can touch anyone,
/// and all of them go round faster and faster, so the round cannot stall.
/// Party walks the seats (asking Carried and Height); CarouselBots plays the bots, CarouselPiece moves the deck's
/// and the arms' models, CarouselFx draws the marks, CarouselSound plays the sounds, all from these ledgers.
/// </summary>
[Title( "Carousel" ), Category( "Party" ), Icon( "attractions" ), Order( 39 )]
public sealed class Carousel : GpuComponent
{
	public const int Arms = 6, Events = 32, Rows = 3;
	public const int Jumped = 1, Landed = 2, Stomped = 3, Struck = 4, Fell = 5, Came = 6, Won = 7, Faster = 8, Moved = 9;
	public const int Bar = 1, Gate = 2;
	/// <summary>The deck is Radius metres across its half and its post Hub; a seat is Body metres round.</summary>
	public const float Radius = 8f, Hub = 1.4f, Body = 0.3f;
	/// <summary>The row of seats is about Near (radians from +z toward +x: the bottom of the picture), a lane every Fan radians; the three rows are RowIn metres from the middle and RowApart apart; a seat is drawn to its lane at Draws radians a second.</summary>
	public const float Near = 0.7853982f, Fan = 0.22f, RowIn = 4.6f, RowApart = 1.15f, Draws = 5f;
	/// <summary>The deck turns at SpinFirst radians a second at the start and SpinGain more every second, up to SpinMost: that is for the eye and the ear, the seats are not carried.</summary>
	public const float SpinFirst = 0.4f, SpinGain = 0.03f, SpinMost = 2.2f, Fling = 0f;
	/// <summary>A bar goes round at BarFirst radians a second, BarGain more every second up to BarMost; a gate goes round the other way at GateFirst, GateGain more every second up to GateMost.</summary>
	public const float BarFirst = 0.85f, BarGain = 0.02f, BarMost = 2.4f, GateFirst = 0.6f, GateGain = 0.014f, GateMost = 1.5f;
	/// <summary>An arm is Thick metres to either side of its middle line; a gate touches a seat whose middle is within Thick + Body of that line and a bar one within BarNear; a bar is cleared by feet BarTall metres up; a gate's doorway is GapHalf metres to either side of its row and moves to its new row at GapMoves metres a second; a new arm is shown ArmWarns seconds before it can touch anyone.</summary>
	public const float Thick = 0.2f, BarNear = 0.3f, BarTall = 0.4f, GateTall = 2.6f, GapHalf = 0.8f, GapMoves = 3.5f, ArmWarns = 1.5f;
	/// <summary>A jump leaves the deck at JumpSpeed metres a second and falls at Gravity. (The squash is no longer part of the floor; its numbers are kept for the parts that read them.)</summary>
	public const float JumpSpeed = 8f, Gravity = 26f, StompNear = 1.1f, StompHigh = 1.5f, StompStuns = 0.5f, StompBounce = 6.5f;
	/// <summary>A seat an arm touches is knocked down Dazes seconds and cannot be touched again for Spares; one with no life left is thrown outward at StruckOut metres a second and up at StruckUp. Every Notch seconds the deck is told to be faster; once one seat is left it slows by WindsDown radians a second every second.</summary>
	public const float Dazes = 0.45f, Spares = 1.6f, StruckAlong = 3f, StruckOut = 9f, StruckUp = 7f, Notch = 10f, Credits = 1.2f, WindsDown = 1.2f;

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: nobody loses a life.</summary>
	[Property] public bool TestSpare { get; set; }
	/// <summary>For pictures: the deck turns at this many radians a second all round long (below 0: as the round has it).</summary>
	[Property] public float TestSpin { get; set; } = -1f;
	/// <summary>For pictures: only this many arms ever come (below 0: as the round has it).</summary>
	[Property] public int TestArms { get; set; } = -1;
	/// <summary>For pictures: every gate's doorway stays at this row, 1 the innermost (0: as the round has it).</summary>
	[Property] public float TestGap { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public int Seats;          // seats in the row this round
	[Local] public float Elapsed;
	[Local] public float Turn;         // how far the deck has turned (radians)
	[Local] public float Speed;        // how fast it turns now (radians a second)
	[Local] public int Count;          // arms that have come
	[Local] public int Notches;        // times the deck was told to be faster
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Jumps;          // jumps this round
	[Local] public int Stomps;         // unused
	[Local] public int Winner;         // the last seat on the deck (-1: nobody yet)
	[Buffer( Arms )] public Vector4[] Arm;        // where it points (radians, from +z toward +x), how fast it goes round (radians a second), Bar or Gate (0: not come), the round's second from which it can touch
	[Buffer( Arms )] public Vector4[] Gap;        // a gate's doorway: its middle now (metres from the post's middle), where it is moving to, laps it has gone, unused
	[Buffer( Party.Max )] public Vector4[] Air;   // feet above the deck (metres), speed upward (metres a second), Clock it last jumped, Clock it last landed
	[Buffer( Party.Max )] public Vector4[] Hurt;  // unused, Clock it was last touched by an arm, 1 while its action was held, unused
	[Buffer( Party.Max )] public Vector4[] Life;  // lives left, Clock until which no arm can touch it, the arm that last touched it + 1 (0: none), unused
	[Buffer( Party.Max )] public Vector4[] Tally; // jumps, unused, lives lost, the round's second it went out (0: still on)
	[Buffer( Events )] public Vector4[] Event;    // what happened: x, z, Clock, Jumped .. Moved
	[Buffer( Events )] public Vector4[] EventIs;  // the seat it was about (-1: none), the arm (-1: none), -1, how much (lives left after a touch, the deck's speed, the doorway's new middle)

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static Vector2 Way( float turn ) => new Vector2( sin( turn ), cos( turn ) );
	/// <summary>How far from the middle row `row` is (0 the innermost).</summary>
	public static float RowAt( int row ) => RowIn + RowApart * clamp( row, 0, Rows - 1 );
	/// <summary>Where lane k of a row of `seats` points (radians): the lanes fan out about Near, seat 0 at the left of the picture.</summary>
	public static float LaneOf( int k, int seats ) => Near + (k - (max( seats, 1 ) - 1) * 0.5f) * Fan;
	public static Vector2 SpawnAt( int k ) => Way( LaneOf( k, Party.Max ) ) * RowAt( 1 );
	/// <summary>Lives a seat starts with when this many play.</summary>
	public static int LivesFor( int players ) => players > 4 ? 2 : 3;
	/// <summary>How fast the deck turns this many seconds into the round.</summary>
	public static float SpinAt( float second ) => min( SpinFirst + SpinGain * max( second, 0f ), SpinMost );
	/// <summary>How fast an arm of this kind goes round this many seconds into the round (radians a second; a bar's is below zero).</summary>
	public static float ArmSpeed( int kind, float second ) => kind == Bar ? -min( BarFirst + BarGain * max( second, 0f ), BarMost ) : min( GateFirst + GateGain * max( second, 0f ), GateMost );
	/// <summary>The round's second at which arm i comes into sight, and its kind: a bar, a gate, a bar, a gate, a bar, a bar.</summary>
	public static float ComesAt( int i ) => i == 0 ? 0f : i == 1 ? 8f : i == 2 ? 16f : i == 3 ? 26f : i == 4 ? 36f : 48f;
	public static int KindOf( int i ) => i == 1 || i == 3 ? Gate : Bar;

	/// <summary>Whether arm i has come and can touch a seat now.</summary>
	public bool Solid( int i ) => Arm[i].z > 0.5f && Elapsed >= Arm[i].w;
	/// <summary>How far to the side of arm i's middle line a spot is (metres; signed, positive on the side a gate goes toward), or 100 when the arm does not pass it (behind the post, past the rim).</summary>
	public float Beside( int i, Vector2 at )
	{
		float far = length( at );
		if ( Arm[i].z < 0.5f || far < 1e-3f ) return 100f;
		var way = Way( Arm[i].x );
		if ( dot( at, way ) <= 0f || far > Radius + 0.5f ) return 100f;
		return at.x * way.y - at.y * way.x;
	}
	/// <summary>Whether a seat standing at a spot with its feet this high would be touched by arm i now.</summary>
	public bool Touches( int i, Vector2 at, float high )
	{
		if ( !Solid( i ) ) return false;
		float beside = abs( Beside( i, at ) );
		if ( (int)Arm[i].z == Bar ) return beside <= BarNear && high < BarTall;
		if ( beside > Thick + Body ) return false;
		return abs( length( at ) - Gap[i].x ) > GapHalf - Body;
	}
	/// <summary>How high seat k's feet are above the deck.</summary>
	public float Height( int k ) => Air[k].x;
	/// <summary>Whether seat k is in the air.</summary>
	public bool Leaps( int k ) => Air[k].x > 0f || Air[k].y > 0f;
	/// <summary>Whether an arm could take a life from seat k now.</summary>
	public bool Open( int k, float now ) => now >= Life[k].y;
	/// <summary>Where seat k is kept when it would stand at a spot: on its own lane, between the innermost and the outermost row.</summary>
	public Vector2 Carried( Vector2 at, int k, float dt )
	{
		float far = clamp( length( at ), RowAt( 0 ), RowAt( Rows - 1 ) ), lane = LaneOf( k, Seats );
		float turn = length( at ) > 1e-3f ? atan( at.x, at.y ) : lane, off = turn - lane;
		off -= 6.2831855f * floor( off / 6.2831855f + 0.5f );
		turn = lane + off - clamp( off, -Draws * dt, Draws * dt );
		return Way( turn ) * far;
	}

	void Told( int what, Vector2 at, int seat, int arm, int other, float much, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, arm, other, much );
	}

	void Begin( Party party )
	{
		Round++; Set = true; Seats = max( party.Players, 1 ); Elapsed = TestElapsed; Turn = 0f; Speed = TestSpin >= 0f ? TestSpin : SpinAt( TestElapsed ); Count = 0; Notches = (int)(TestElapsed / Notch); EventNext = 0; Jumps = 0; Stomps = 0; Winner = -1;
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		for ( int i = 0; i < Arms; i++ ) { Arm[i] = Vector4.Zero; Gap[i] = Vector4.Zero; }
		int lives = LivesFor( party.Players );
		for ( int k = 0; k < Party.Max; k++ ) { Air[k] = new Vector4( 0f, 0f, -100f, -100f ); Hurt[k] = new Vector4( 0f, -100f, 0f, 0f ); Life[k] = new Vector4( lives, 0f, 0f, 0f ); Tally[k] = Vector4.Zero; }
	}

	/// <summary>The row a gate's doorway goes to on its lap number `lap`: never the row it is at.</summary>
	static float GapAt( int i, int lap, int round, float from )
	{
		int was = (int)floor( (from - RowIn) / RowApart + 0.5f );
		int pick = (int)(Random.Float( (uint)(i * 7 + lap * 13 + round * 29 + 5) ) * (Rows - 1));
		int row = lap == 0 ? (int)(Random.Float( (uint)(i * 11 + round * 17 + 3) ) * Rows) : (was + 1 + clamp( pick, 0, Rows - 2 )) % Rows;
		return RowAt( clamp( row, 0, Rows - 1 ) );
	}

	/// <summary>The arms: new ones come at their seconds on the far side, all go round, and a gate's doorway moves while it is round the far side.</summary>
	[Rolled]
	void Sweeps( float dt, float now )
	{
		int most = TestArms >= 0 ? min( TestArms, Arms ) : Arms;
		for ( int i = 0; i < Arms; i++ )
		{
			int kind = KindOf( i );
			if ( Arm[i].z < 0.5f )
			{
				if ( i != Count || i >= most || Elapsed < ComesAt( i ) ) continue;
				float points = i < 2 ? Near + 3.1415927f : i == 2 ? Arm[0].x + 3.1415927f : i == 3 ? Arm[1].x + 3.1415927f : i == 4 ? Arm[0].x + 1.5707964f : Arm[0].x - 1.5707964f;
				if ( i >= 2 && cos( points - Near ) > -0.2f ) continue;
				Arm[i] = new Vector4( points, ArmSpeed( kind, Elapsed ), kind, Elapsed + ArmWarns );
				float gap = TestGap > 0.5f ? RowAt( (int)TestGap - 1 ) : GapAt( i, 0, Round, RowAt( 1 ) );
				Gap[i] = new Vector4( gap, gap, floor( (points - Near - 3.1415927f) / 6.2831855f ), 0f );
				Count = i + 1;
				Told( Came, Way( points ) * (Radius * 0.6f), -1, i, -1, kind, now );
				continue;
			}
			float goes = ArmSpeed( kind, Elapsed ), points0 = Arm[i].x + goes * dt;
			var gap0 = Gap[i];
			float lap = floor( (points0 - Near - 3.1415927f) / 6.2831855f );
			if ( kind == Gate && lap != gap0.z )
			{
				gap0 = new Vector4( gap0.x, TestGap > 0.5f ? RowAt( (int)TestGap - 1 ) : GapAt( i, (int)abs( lap ) + 1, Round, gap0.y ), lap, 0f );
				Told( Moved, Way( points0 ) * gap0.y, -1, i, -1, gap0.y, now );
			}
			gap0.x += clamp( gap0.y - gap0.x, -GapMoves * dt, GapMoves * dt );
			Arm[i] = new Vector4( points0, goes, kind, Arm[i].w );
			Gap[i] = gap0;
		}
	}

	/// <summary>Every seat's jump this frame: the action leaves the deck and the fall brings it back.</summary>
	[Rolled]
	void Leaps0( Party party, float dt, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			var air = Air[k];
			bool held = party.Wish[k].z > 0.5f, pressed = held && Hurt[k].z < 0.5f;
			Hurt[k] = new Vector4( 0f, Hurt[k].y, held ? 1f : 0f, 0f );
			if ( party.State[k] != Party.Alive ) { Air[k] = new Vector4( 0f, 0f, air.z, air.w ); continue; }
			var at = Flat( party.At[k] );
			bool up = air.x > 0f || air.y > 0f;
			if ( !up )
			{
				if ( !pressed || party.Stunned[k] > 0f || Winner >= 0 ) continue;
				Air[k] = new Vector4( 0.001f, JumpSpeed, now, air.w );
				Tally[k] = new Vector4( Tally[k].x + 1f, Tally[k].y, Tally[k].z, Tally[k].w );
				Jumps++;
				Told( Jumped, at, k, -1, -1, 0f, now );
				continue;
			}
			float rises = air.y - Gravity * dt, high = air.x + (air.y + rises) * 0.5f * dt;
			if ( high <= 0f )
			{
				Air[k] = new Vector4( 0f, 0f, air.z, now );
				Told( Landed, at, k, -1, -1, 0f, now );
				continue;
			}
			Air[k] = new Vector4( high, rises, air.z, air.w );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Carousel;
		bool coming = party.Floor == Party.Carousel - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		bool playing = party.Phase == Party.Play;
		if ( playing ) Elapsed = party.Since + TestElapsed;
		Speed = TestSpin >= 0f ? TestSpin : Winner >= 0 ? max( Speed - WindsDown * dt, 0f ) : playing ? SpinAt( Elapsed ) : SpinFirst;
		Turn += Speed * dt;
		party.Bounds( Vector4.Zero, Vector4.Zero );
		if ( !playing ) return;
		if ( (int)(Elapsed / Notch) > Notches ) { Notches = (int)(Elapsed / Notch); Told( Faster, Vector2.Zero, -1, -1, -1, Speed, now ); party.Jolt( 0.3f ); }
		if ( Winner < 0 ) Sweeps( dt, now );
		Leaps0( party, dt, now );
		int standing = 0, last = -1;
		for ( int k = 0; k < party.Players; k++ ) if ( party.State[k] == Party.Alive ) standing++;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			var at = Flat( party.At[k] );
			int arm = -1;
			for ( int i = 0; i < Arms; i++ ) if ( arm < 0 && Touches( i, at, Air[k].x ) ) arm = i;
			if ( arm < 0 || now < Life[k].y || TestSpare || standing <= 1 || Winner >= 0 ) { last = k; continue; }
			float left = Life[k].x - 1f;
			Life[k] = new Vector4( left, now + Spares, arm + 1, 0f );
			Hurt[k] = new Vector4( 0f, now, Hurt[k].z, 0f );
			Tally[k] = new Vector4( Tally[k].x, Tally[k].y, Tally[k].z + 1f, left <= 0f ? Elapsed : 0f );
			Told( Struck, at, k, arm, -1, left, now );
			party.Jolt( party.Bot[k] == 0 ? 0.6f : 0.25f );
			if ( left > 0f ) { party.Stun( k, Dazes ); last = k; continue; }
			var out0 = length( at ) > 1e-3f ? at / length( at ) : Way( Near );
			var along = new Vector2( out0.y, -out0.x ) * (Arm[arm].y < 0f ? -1f : 1f);
			var push = along * StruckAlong + out0 * StruckOut;
			party.Blow( k, new Vector3( push.x, StruckUp, push.y ) );
			standing--;
		}
		if ( standing != 1 || Winner >= 0 || last < 0 ) return;
		Winner = last;
		Told( Won, Flat( party.At[last] ), last, -1, -1, 0f, now );
	}
}
