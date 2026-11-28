using static Sandbox.Gpu.Glsl;

/// <summary>
/// The alley: a bowling lane, and every seat is one of its pins. The pins stand racked on the deck at the lane's near
/// end, the rack filled up with pins of the lane's own, and giant balls come down the lane at them: each ball is set
/// down at the far end, waits a moment, and is then bowled at a pin. A pin a ball reaches is knocked down: it flies,
/// loses a life, and is set back up on a spot, where nothing can knock it down for a moment; a pin that flies knocks
/// down whatever pin it meets, a seat's or the lane's. With no life left a seat is out, and the last one standing
/// wins. Nobody dashes here: the action is a jump. A ball passes under a pin that is in the air; and a pin that
/// steers to a side while the ball is under it kicks the ball off that way, a little faster, and the ball is its own
/// from then on: whoever it knocks down is that seat's doing. The lane has rails, so a ball that is sent across comes
/// back off them. The balls come bigger, faster and sooner all round long, and curve later on, so the round cannot stall.
/// Party walks the seats (asking Kept and Height); AlleyBots plays the bots, AlleyPiece moves the models, AlleyFx
/// draws the marks, AlleySound plays the sounds, all from these ledgers.
/// </summary>
[Title( "Alley" ), Category( "Party" ), Icon( "sports_cricket" ), Order( 43 )]
public sealed class Alley : GpuComponent
{
	public const int Balls = 3, Pins = 8, Spots = 10, Events = 32, Steps = 3;
	public const int Came = 1, Bowled = 2, Struck = 3, Toppled = 4, Felled = 5, Jumped = 6, Cleared = 7, Kicked = 8, Railed = 9, Passed = 10, Stood = 11, Racked = 12, Gone = 13, Won = 14, Close = 15, Landed = 16;
	public const int ByBall = 1, ByPin = 2;
	/// <summary>The lane is Wide metres to either side of its middle between its rails; the deck the pins stand on runs from Front to Back (z, toward the camera), a seat may walk up the lane as far as Lane; a ball is set down at Far and is gone Pit metres past the deck's back. A seat's pin is Body metres in radius, one of the lane's own PinBody.</summary>
	public const float Wide = 5.5f, Front = 2f, Back = 11f, Lane = 0f, Far = -12f, Pit = 1.5f, Body = 0.4f, PinBody = 0.4f;
	/// <summary>The first ball is BallFirst metres in radius and each one after it BallGain more, up to BallMost; the first rolls at SpeedFirst metres a second, each after it SpeedGain faster, up to SpeedMost.</summary>
	public const float BallFirst = 1.25f, BallGain = 0.09f, BallMost = 2.4f, SpeedFirst = 9f, SpeedGain = 0.45f, SpeedMost = 16f;
	/// <summary>The first ball waits WaitFirst seconds at the far end before it is bowled, each after it WaitLess less, never under WaitLeast; the second ball comes EveryFirst seconds after the first, each gap EveryLess shorter, never under EveryLeast; the first ball comes Opens seconds into the round.</summary>
	public const float WaitFirst = 1.4f, WaitLess = 0.05f, WaitLeast = 0.7f, EveryFirst = 4.4f, EveryLess = 0.4f, EveryLeast = 0.8f, Opens = 1.5f;
	/// <summary>From ball Curves on a ball is pulled to a side as it rolls, CurveGain metres a second every second more with each ball, up to CurveMost; a rail gives back Rail of the speed across.</summary>
	public const int Curves = 5;
	public const float CurveGain = 0.5f, CurveMost = 3f, Rail = 0.85f;
	/// <summary>A jump leaves the ground at JumpSpeed metres a second under Gravity; a pin higher than Clear is over a ball; it may jump again Rests seconds after it lands. A ball kicked aside goes across at Kick metres a second times how hard its pin steered (at least Steers to count) and rolls Quickens times as fast.</summary>
	public const float JumpSpeed = 11f, Gravity = 32f, Clear = 0.45f, Rests = 0.2f, Kick = 8.5f, Steers = 0.3f, Quickens = 1.08f;
	/// <summary>A pin a ball knocks down flies off at Throws of the ball's speed; while it is faster than Topples, and for no longer than Flies seconds, it knocks down what it meets, which flies at Passes of its speed. It is set back up Returns seconds later and cannot be knocked down for Spares after that.</summary>
	public const float Throws = 0.95f, Topples = 4.5f, Flies = 1.1f, Passes = 0.75f, Returns = 1.7f, Spares = 2f;
	/// <summary>One of the lane's pins that lies loses PinDrag of its speed a second and PinRubs metres a second every second; every Rack seconds the lane's fallen pins are set back up. A ball that passes within Shave metres of a pin it does not reach is told as close.</summary>
	public const float PinDrag = 1.2f, PinRubs = 3f, Rack = 14f, Shave = 0.7f;

	/// <summary>For pictures: the round starts as if this many balls had been bowled.</summary>
	[Property] public int TestBall { get; set; }
	/// <summary>For pictures: nobody loses a life.</summary>
	[Property] public bool TestSpare { get; set; }
	/// <summary>For pictures: the lane has no pins of its own.</summary>
	[Property] public bool TestBare { get; set; }
	/// <summary>For pictures: every ball is bowled at this seat (-1: as the round has it).</summary>
	[Property] public int TestAt { get; set; } = -1;
	/// <summary>For pictures: every ball is set down this far across the lane (99: as the round has it) and none curves.</summary>
	[Property] public float TestFrom { get; set; } = 99f;
	/// <summary>For pictures: only this many balls ever come (below 0: as the round has it).</summary>
	[Property] public int TestBalls { get; set; } = -1;

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public int Count;          // balls that have come
	[Local] public float NextAt;       // the round's second at which the next ball comes
	[Local] public int Racks;          // times the lane's pins were set back up
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Downs;          // seats knocked down this round
	[Local] public int Kicks;          // balls kicked aside this round
	[Local] public int Winner;         // the last seat standing (-1: nobody yet)
	[Local] public int Latest;         // the seat that went out last (-1: nobody yet)
	[Local] public bool Ranked;        // the seats still in were placed when the round ran out of time
	[Buffer( Balls )] public Vector4[] Orb;       // where it is (x, z), how fast it rolls across (x) and down the lane (z)
	[Buffer( Balls )] public Vector4[] OrbIs;     // 0: none, 1: waiting at the far end, 2: rolling; its radius; Clock it is bowled (while it waits) or was bowled; how hard it is pulled to a side (metres a second every second)
	[Buffer( Balls )] public Vector4[] OrbOf;     // the seat that kicked it last + 1 (0: nobody), Clock of that, which ball of the round it is (0 the first), the seat it was bowled at (-1: none)
	[Buffer( Balls )] public Vector4[] OrbMet;    // the seats it has passed close to or over, one bit each; the seats that have kicked or cleared it in their jump, one bit each; Clock it last came off a rail; unused
	[Buffer( Pins )] public Vector4[] Pin;        // one of the lane's pins: where it is (x, z), how fast it slides (x, z)
	[Buffer( Pins )] public Vector4[] PinIs;      // 0: none, 1: standing, 2: fallen; Clock it fell; the seat whose doing that was + 1 (0: nobody); the spot it stands on
	[Buffer( Party.Max )] public Vector4[] Hop;   // how high it is (metres; 0: on the ground), how fast it rises, Clock it may jump again, 1 while its action was held
	[Buffer( Party.Max )] public Vector4[] Life;  // lives left, Clock until which it cannot be knocked down, Clock it is set back up (0: it stands), the spot it is set back on
	[Buffer( Party.Max )] public Vector4[] Fell;  // Clock until which it knocks down what it meets, the seat whose doing its fall was + 1 (0: nobody), Clock it last fell, ByBall or ByPin
	[Buffer( Party.Max )] public Vector4[] Tally; // jumps, balls it kicked aside, seats its balls knocked down, times it was knocked down
	[Buffer( Events )] public Vector4[] Event;    // what happened: x, z, Clock, Came .. Landed
	[Buffer( Events )] public Vector4[] EventIs;  // the seat it was about (-1: none), the ball or the lane's pin (-1: none), the other seat (whose doing it was; -1: nobody), how much (a ball's speed or radius, lives left, a kick's way across)

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	/// <summary>Where spot s of the rack is: the head pin nearest the lane, then rows of two, three and four behind it.</summary>
	public static Vector2 SpotAt( int s )
	{
		int row = s < 1 ? 0 : s < 3 ? 1 : s < 6 ? 2 : 3, along = s - (row == 0 ? 0 : row == 1 ? 1 : row == 2 ? 3 : 6);
		return new Vector2( (along - row * 0.5f) * 2.5f, Front + 1.6f + row * 2.1f );
	}
	public static Vector2 SpawnAt( int k ) => SpotAt( clamp( k, 0, Spots - 1 ) );
	/// <summary>Lives a seat starts with when this many play.</summary>
	public static int LivesFor( int players ) => 3;
	public static float RadiusOf( int n ) => min( BallFirst + BallGain * n, BallMost );
	public static float SpeedOf( int n ) => min( SpeedFirst + SpeedGain * n, SpeedMost );
	public static float WaitOf( int n ) => max( WaitFirst - WaitLess * n, WaitLeast );
	public static float EveryOf( int n ) => max( EveryFirst - EveryLess * n, EveryLeast );
	/// <summary>How hard ball n of the round is pulled to a side, without its side.</summary>
	public static float CurveOf( int n ) => n < Curves ? 0f : min( CurveGain * (n - Curves + 1), CurveMost );

	/// <summary>Whether seat k stands on the deck now: in the round, with a life, not knocked down.</summary>
	public bool Up( Party party, int k ) => party.State[k] == Party.Alive && Life[k].x > 0f && Life[k].z <= 0f;
	/// <summary>Whether seat k lies knocked down, waiting to be set back up.</summary>
	public bool Away( int k ) => Life[k].z > 0f;
	/// <summary>Whether seat k is high enough to be over a ball.</summary>
	public bool Over( int k ) => Hop[k].x > Clear;
	/// <summary>How high above the deck seat k is.</summary>
	public float Height( int k ) => Hop[k].x;
	/// <summary>Whether ball b rolls.</summary>
	public bool Rolls( int b ) => OrbIs[b].x > 1.5f;
	/// <summary>Where the rails, the lane and the lane's standing pins keep a seat that would stand at a spot.</summary>
	public Vector2 Kept( Vector2 at, int k )
	{
		for ( int p = 0; p < Pins; p++ )
		{
			if ( PinIs[p].x < 0.5f || PinIs[p].x > 1.5f || Hop[k].x > 0.6f ) continue;
			var off = at - new Vector2( Pin[p].x, Pin[p].y );
			float near = length( off );
			if ( near < Body + PinBody && near > 1e-3f ) at += off / near * (Body + PinBody - near);
		}
		return new Vector2( clamp( at.x, -Wide + Body, Wide - Body ), clamp( at.y, Lane, Back - Body ) );
	}

	void Told( int what, Vector2 at, int seat, int thing, int other, float much, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, thing, other, much );
	}

	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = 0f; Count = max( TestBall, 0 ); NextAt = Opens; Racks = 0; EventNext = 0; Downs = 0; Kicks = 0; Winner = -1; Latest = -1; Ranked = false;
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		for ( int b = 0; b < Balls; b++ ) { Orb[b] = Vector4.Zero; OrbIs[b] = Vector4.Zero; OrbOf[b] = Vector4.Zero; OrbMet[b] = Vector4.Zero; }
		for ( int p = 0; p < Pins; p++ )
		{
			int spot = party.Players + p;
			bool there = spot < Spots && !TestBare;
			var stand = SpotAt( min( spot, Spots - 1 ) );
			Pin[p] = new Vector4( stand.x, stand.y, 0f, 0f );
			PinIs[p] = new Vector4( there ? 1f : 0f, -100f, 0f, spot );
		}
		int lives = LivesFor( party.Players );
		for ( int k = 0; k < Party.Max; k++ ) { Hop[k] = Vector4.Zero; Life[k] = new Vector4( lives, 0f, 0f, 0f ); Fell[k] = new Vector4( -100f, 0f, -100f, 0f ); Tally[k] = Vector4.Zero; }
	}

	/// <summary>The spot of the rack that is furthest from every pin that stands.</summary>
	int Freest( Party party )
	{
		int best = 0; float room = -1f;
		for ( int s = 0; s < Spots; s++ )
		{
			var spot = SpotAt( s );
			float least = 1e6f;
			for ( int k = 0; k < party.Players; k++ ) if ( Up( party, k ) ) least = min( least, length( Flat( party.At[k] ) - spot ) );
			for ( int p = 0; p < Pins; p++ ) if ( PinIs[p].x > 0.5f && PinIs[p].x < 1.5f ) least = min( least, length( new Vector2( Pin[p].x, Pin[p].y ) - spot ) );
			if ( least > room ) { room = least; best = s; }
		}
		return best;
	}

	/// <summary>The seat ball n of the round is bowled at: where the pins stand thickest on even balls, anyone on odd ones (-1: nobody stands).</summary>
	int Aimed( Party party, int n )
	{
		if ( TestAt >= 0 && TestAt < party.Players && Up( party, TestAt ) ) return TestAt;
		int pick = -1; float best = -1f;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( !Up( party, k ) ) continue;
			float crowd = 0f;
			for ( int j = 0; j < party.Players; j++ ) if ( j != k && Up( party, j ) ) crowd += max( 1f - length( Flat( party.At[j] ) - Flat( party.At[k] ) ) / 3.5f, 0f );
			float mine = ((n & 1) == 0 ? crowd : 0f) + Random.Float( Random.Hash( (uint)(n * 7 + k + 1), (uint)(Round * 13 + party.Luck) ) ) * 0.8f;
			if ( mine > best ) { best = mine; pick = k; }
		}
		return pick;
	}

	/// <summary>Seat k is knocked down and flies off at `way` (metres a second, x and z): it loses a life and is out with none left, else it lies until it is set back up.</summary>
	void Knocked( Party party, int k, Vector2 way, int by, int how, int thing, float now )
	{
		float left = TestSpare ? Life[k].x : Life[k].x - 1f;
		var at = Flat( party.At[k] );
		if ( by == k ) by = -1;
		if ( by >= 0 ) Tally[by] = new Vector4( Tally[by].x, Tally[by].y, Tally[by].z + 1f, Tally[by].w );
		Tally[k] = new Vector4( Tally[k].x, Tally[k].y, Tally[k].z, Tally[k].w + 1f );
		Fell[k] = new Vector4( now + Flies, by + 1, now, how );
		Hop[k] = new Vector4( 0f, 0f, now + Returns + Rests, Hop[k].w );
		Downs++;
		Told( how == ByBall ? Struck : Toppled, at, k, thing, by, left, now );
		party.Jolt( party.Bot[k] == 0 ? 0.75f : 0.4f );
		if ( left <= 0f )
		{
			Life[k] = Vector4.Zero; Latest = k;
			Told( Gone, at, k, thing, by, 0f, now );
			party.Blow( k, new Vector3( way.x, 7f, way.y ) );
			return;
		}
		Life[k] = new Vector4( left, 0f, now + Returns, 0f );
		party.Put( k, at );
		party.Shove( k, new Vector3( way.x, 0f, way.y ) );
		party.Stun( k, Returns );
	}

	/// <summary>The balls that come: each is set down at the far end and waits there.</summary>
	[Rolled]
	void Comes( Party party, float now )
	{
		if ( Elapsed < NextAt || (TestBalls >= 0 && Count - max( TestBall, 0 ) >= TestBalls) ) return;
		int slot = -1;
		for ( int b = 0; b < Balls; b++ ) if ( slot < 0 && OrbIs[b].x < 0.5f ) slot = b;
		if ( slot < 0 ) return;
		int n = Count;
		float radius = RadiusOf( n );
		float across = TestFrom < 90f ? TestFrom : (Random.Float( Random.Hash( (uint)(n * 11 + 5), (uint)(Round * 17 + party.Luck) ) ) * 2f - 1f) * (Wide - radius);
		Orb[slot] = new Vector4( across, Far, 0f, 0f );
		OrbIs[slot] = new Vector4( 1f, radius, now + WaitOf( n ), 0f );
		OrbOf[slot] = new Vector4( 0f, -100f, n, -1f );
		OrbMet[slot] = new Vector4( 0f, 0f, -100f, 0f );
		Count = n + 1;
		NextAt = max( Elapsed, NextAt ) + EveryOf( n );
		Told( Came, new Vector2( across, Far ), -1, slot, -1, radius, now );
	}

	/// <summary>Ball b for this much time: it is bowled when its wait is over, rolls, comes off the rails, is kicked aside by a pin in the air over it and knocks down the pins it reaches.</summary>
	[Rolled]
	void Bowls( Party party, int b, float dt, float now )
	{
		var orb = Orb[b]; var its = OrbIs[b]; var of = OrbOf[b]; var met = OrbMet[b];
		float radius = its.y;
		int n = (int)floor( of.z + 0.5f );
		if ( its.x < 1.5f )
		{
			if ( now < its.z ) return;
			int at = Aimed( party, n );
			float speed = SpeedOf( n ), pull = TestFrom < 90f ? 0f : CurveOf( n ) * ((Random.Hash( (uint)(n * 5 + 2), (uint)(Round * 29 + party.Luck) ) & 1u) == 0u ? 1f : -1f);
			var to = at >= 0 ? Flat( party.At[at] ) : new Vector2( orb.x, Front );
			float takes = max( (to.y - Far) / speed, 0.2f );
			float side = (clamp( to.x, -Wide + 0.6f, Wide - 0.6f ) - orb.x) / takes - 0.5f * pull * takes;
			orb = new Vector4( orb.x, Far, side, speed );
			its = new Vector4( 2f, radius, now, pull );
			of = new Vector4( 0f, -100f, n, at );
			Told( Bowled, new Vector2( orb.x, Far ), at, b, -1, speed, now );
			party.Jolt( 0.2f );
		}
		var spot = new Vector2( orb.x, orb.y ); var roll = new Vector2( orb.z, orb.w );
		int owner = (int)floor( of.x + 0.5f ) - 1;
		int close = (int)floor( met.x + 0.5f ), jumped = (int)floor( met.y + 0.5f );
		roll.x += its.w * dt;
		spot += roll * dt;
		if ( abs( spot.x ) > Wide - radius * 0.5f )
		{
			spot.x = clamp( spot.x, -Wide + radius * 0.5f, Wide - radius * 0.5f );
			if ( spot.x * roll.x > 0f )
			{
				roll.x = -roll.x * Rail; its.w = 0f;
				if ( now - met.z > 0.15f ) Told( Railed, spot, owner, b, -1, length( roll ), now );
				met.z = now;
			}
		}
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( !Up( party, k ) ) continue;
			var seat = Flat( party.At[k] );
			var off = seat - spot;
			float near = length( off );
			int bit = 1 << k;
			if ( near < radius + Body && Over( k ) )
			{
				if ( (jumped & bit) != 0 ) continue;
				float steer = clamp( party.Wish[k].x, -1f, 1f );
				if ( abs( steer ) < Steers || party.Stunned[k] > 0f ) continue;
				jumped |= bit;
				roll = new Vector2( steer * Kick, roll.y * Quickens );
				its.w = 0f; owner = k;
				of = new Vector4( k + 1, now, of.z, of.w );
				Tally[k] = new Vector4( Tally[k].x, Tally[k].y + 1f, Tally[k].z, Tally[k].w );
				Kicks++;
				Hop[k] = new Vector4( Hop[k].x, max( Hop[k].y, JumpSpeed * 0.55f ), Hop[k].z, Hop[k].w );
				Told( Kicked, spot, k, b, -1, steer, now );
				party.Jolt( party.Bot[k] == 0 ? 0.4f : 0.2f );
				continue;
			}
			if ( near < radius + Body + Shave && spot.y > seat.y && (close & bit) == 0 )
			{
				close |= bit;
				bool over = Over( k ) || Hop[k].x > 0.05f;
				Told( over ? Cleared : Close, seat, k, b, owner, near - radius - Body, now );
			}
			if ( near >= radius + Body || Over( k ) || now < Life[k].y || Winner >= 0 ) continue;
			var out0 = near > 1e-3f ? off / near : new Vector2( 0f, 1f );
			float into = max( dot( roll, out0 ), 0f ) + length( roll ) * 0.35f;
			Knocked( party, k, (out0 * into + roll * 0.4f) * Throws, owner, ByBall, b, now );
			close |= bit;
		}
		for ( int p = 0; p < Pins; p++ )
		{
			if ( PinIs[p].x < 0.5f || PinIs[p].x > 1.5f ) continue;
			var off = new Vector2( Pin[p].x, Pin[p].y ) - spot;
			float near = length( off );
			if ( near >= radius + PinBody ) continue;
			var out0 = near > 1e-3f ? off / near : new Vector2( 0f, 1f );
			float into = max( dot( roll, out0 ), 0f ) + length( roll ) * 0.35f;
			var flies = (out0 * into + roll * 0.4f) * Throws;
			Pin[p] = new Vector4( Pin[p].x, Pin[p].y, flies.x, flies.y );
			PinIs[p] = new Vector4( 2f, now, owner + 1, PinIs[p].w );
			Told( Felled, new Vector2( Pin[p].x, Pin[p].y ), -1, p, owner, length( flies ), now );
		}
		if ( spot.y > Back + Pit + radius )
		{
			Told( Passed, spot, owner, b, -1, roll.y, now );
			party.Jolt( 0.3f );
			Orb[b] = Vector4.Zero; OrbIs[b] = Vector4.Zero; OrbOf[b] = Vector4.Zero; OrbMet[b] = Vector4.Zero;
			return;
		}
		Orb[b] = new Vector4( spot.x, spot.y, roll.x, roll.y );
		OrbIs[b] = its; OrbOf[b] = of;
		OrbMet[b] = new Vector4( close, jumped, met.z, 0f );
	}

	/// <summary>The lane's fallen pins slide on for this much time and knock down what they meet while they are fast; a seat that flies does the same.</summary>
	[Rolled]
	void Scatters( Party party, float dt, float now )
	{
		for ( int p = 0; p < Pins; p++ )
		{
			if ( PinIs[p].x < 1.5f ) continue;
			var at = new Vector2( Pin[p].x, Pin[p].y ); var go = new Vector2( Pin[p].z, Pin[p].w );
			float fast = length( go );
			if ( fast < 0.05f ) continue;
			float slower = max( fast * exp( -PinDrag * dt ) - PinRubs * dt, 0f );
			go *= slower / fast;
			at += go * dt;
			if ( abs( at.x ) > Wide - PinBody ) { at.x = clamp( at.x, -Wide + PinBody, Wide - PinBody ); go.x = -go.x * 0.5f; }
			if ( at.y > Back + Pit - PinBody || at.y < Lane - 4f ) { at.y = clamp( at.y, Lane - 4f, Back + Pit - PinBody ); go.y = -go.y * 0.3f; }
			int by = (int)floor( PinIs[p].z + 0.5f ) - 1;
			if ( slower > Topples && now - PinIs[p].y < Flies )
			{
				for ( int k = 0; k < party.Players; k++ )
				{
					if ( !Up( party, k ) || Over( k ) || now < Life[k].y || Winner >= 0 ) continue;
					if ( length( Flat( party.At[k] ) - at ) >= Body + PinBody + 0.1f ) continue;
					Knocked( party, k, go * Passes, by, ByPin, p, now );
					go *= 0.5f;
				}
				for ( int q = 0; q < Pins; q++ )
				{
					if ( q == p || PinIs[q].x < 0.5f || PinIs[q].x > 1.5f ) continue;
					if ( length( new Vector2( Pin[q].x, Pin[q].y ) - at ) >= PinBody * 2f + 0.1f ) continue;
					Pin[q] = new Vector4( Pin[q].x, Pin[q].y, go.x * Passes, go.y * Passes );
					PinIs[q] = new Vector4( 2f, now, by + 1, PinIs[q].w );
					Told( Felled, new Vector2( Pin[q].x, Pin[q].y ), -1, q, by, length( go ) * Passes, now );
					go *= 0.5f;
				}
			}
			Pin[p] = new Vector4( at.x, at.y, go.x, go.y );
		}
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || Life[k].z <= 0f || now > Fell[k].x ) continue;
			var at = Flat( party.At[k] ); var go = Flat( party.Go[k] );
			if ( length( go ) < Topples ) continue;
			int by = (int)floor( Fell[k].y + 0.5f ) - 1;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || !Up( party, j ) || Over( j ) || now < Life[j].y || Winner >= 0 ) continue;
				if ( length( Flat( party.At[j] ) - at ) >= Body * 2f + 0.15f ) continue;
				Knocked( party, j, go * Passes, by, ByPin, -1, now );
			}
			for ( int q = 0; q < Pins; q++ )
			{
				if ( PinIs[q].x < 0.5f || PinIs[q].x > 1.5f ) continue;
				if ( length( new Vector2( Pin[q].x, Pin[q].y ) - at ) >= Body + PinBody + 0.1f ) continue;
				Pin[q] = new Vector4( Pin[q].x, Pin[q].y, go.x * Passes, go.y * Passes );
				PinIs[q] = new Vector4( 2f, now, by + 1, PinIs[q].w );
				Told( Felled, new Vector2( Pin[q].x, Pin[q].y ), -1, q, by, length( go ) * Passes, now );
			}
		}
	}

	/// <summary>Every seat's action this frame: a press jumps if it may; a pin in the air rises and falls.</summary>
	[Rolled]
	void Jumps( Party party, float dt, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			var hop = Hop[k];
			bool held = party.Wish[k].z > 0.5f, pressed = held && hop.w < 0.5f;
			hop.w = held ? 1f : 0f;
			if ( !Up( party, k ) ) { Hop[k] = new Vector4( 0f, 0f, hop.z, hop.w ); continue; }
			if ( hop.x > 0f || hop.y > 0f )
			{
				hop.y -= Gravity * dt;
				hop.x += hop.y * dt;
				if ( hop.x <= 0f )
				{
					hop = new Vector4( 0f, 0f, now + Rests, hop.w );
					Told( Landed, Flat( party.At[k] ), k, -1, -1, 0f, now );
				}
			}
			else if ( pressed && party.Stunned[k] <= 0f && now >= hop.z && Winner < 0 )
			{
				hop = new Vector4( 0.001f, JumpSpeed, hop.z, 1f );
				Tally[k] = new Vector4( Tally[k].x + 1f, Tally[k].y, Tally[k].z, Tally[k].w );
				Told( Jumped, Flat( party.At[k] ), k, -1, -1, 0f, now );
			}
			Hop[k] = hop;
		}
	}

	/// <summary>The round ran out of time: the seats still in are placed by the lives they have left, then the seats their balls knocked down, then the balls they kicked.</summary>
	[Rolled]
	void Ranks( Party party )
	{
		Ranked = true;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			float mine = Life[k].x * 1000f + min( Tally[k].z, 9f ) * 100f + min( Tally[k].y, 99f );
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				if ( Life[j].x * 1000f + min( Tally[j].z, 9f ) * 100f + min( Tally[j].y, 99f ) > mine ) ahead++;
			}
			party.Placed( k, 1 + ahead );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Alley;
		bool coming = party.Floor == Party.Alley - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		bool playing = party.Phase == Party.Play;
		if ( playing ) Elapsed = party.Since;
		party.Bounds( Vector4.Zero, Vector4.Zero );
		if ( !playing ) return;
		if ( Winner >= 0 ) return;
		if ( party.Left <= dt * 2f && !Ranked ) Ranks( party );
		Comes( party, now );
		Jumps( party, dt, now );
		for ( int s = 0; s < Steps; s++ )
		{
			for ( int b = 0; b < Balls; b++ ) if ( OrbIs[b].x > 0.5f ) Bowls( party, b, dt / Steps, now );
			Scatters( party, dt / Steps, now );
		}
		if ( (int)(Elapsed / Rack) > Racks )
		{
			Racks = (int)(Elapsed / Rack);
			int stood = 0;
			for ( int p = 0; p < Pins; p++ )
			{
				if ( PinIs[p].x < 1.5f ) continue;
				int spot = Freest( party );
				var stand = SpotAt( spot );
				Pin[p] = new Vector4( stand.x, stand.y, 0f, 0f );
				PinIs[p] = new Vector4( 1f, -100f, 0f, spot );
				stood++;
			}
			if ( stood > 0 ) { Told( Racked, new Vector2( 0f, (Front + Back) * 0.5f ), -1, -1, -1, stood, now ); party.Jolt( 0.25f ); }
		}
		int standing = 0, last = -1;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || Life[k].x <= 0f ) continue;
			standing++; last = k;
			var life = Life[k];
			if ( life.z <= 0f || now < life.z ) continue;
			int spot = Freest( party );
			Life[k] = new Vector4( life.x, now + Spares, 0f, spot );
			party.Put( k, SpotAt( spot ) );
			Told( Stood, SpotAt( spot ), k, -1, -1, life.x, now );
		}
		if ( standing == 0 && Latest >= 0 ) last = Latest;
		if ( standing > 1 || last < 0 ) return;
		Winner = last;
		Told( Won, Flat( party.At[last] ), last, -1, -1, 0f, now );
	}
}
