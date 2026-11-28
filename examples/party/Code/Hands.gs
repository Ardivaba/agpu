using static Sandbox.Gpu.Glsl;

/// <summary>
/// Rock paper scissors, played as tag. Every seat carries a sign over its head: rock, paper or scissors. When two
/// seats touch, the sign that beats the other wins: rock beats scissors, scissors beat paper, paper beats rock. The
/// one that loses is knocked away, loses a life and cannot be touched for a moment; two of the same sign just bump.
/// Nobody dashes here: the action throws the next sign, rock to paper to scissors to rock, which is always the one
/// that beats the sign you had, and then the hand rests for a moment before it can throw again. So a seat runs
/// from the sign that beats it, hunts the sign it beats, and when it meets its own sign the one who throws at the
/// right moment wins: thrown as they touch, the other is beaten before it can answer; thrown too early, the other
/// answers with a throw of its own, and when two of the same sign touch while both hands rest, the one that threw last
/// has caught the other. The seat that beat you cannot beat you again for a while, so nobody is hounded out by one rival. With no life left a seat is out, and the last one standing wins. The ring closes in all
/// round long, so nobody can run for ever.
/// Party walks the seats (asking Kept and Pace); HandsBots plays the bots, HandsPiece moves the models, HandsFx draws
/// the marks, HandsSound plays the sounds, all from these ledgers.
/// </summary>
[Title( "Hands" ), Category( "Party" ), Icon( "back_hand" ), Order( 47 )]
public sealed class Hands : GpuComponent
{
	public const int Rock = 0, Paper = 1, Scissors = 2, Events = 32;
	public const int Thrown = 1, Beat = 2, Tied = 3, Gone = 4, Won = 5, Closer = 6, Back = 7, Opened = 8, Caught = 9;
	/// <summary>The ring is Wide metres to either side of its middle and Deep to the front and back at the start, and closes to WideLeast and DeepLeast between the round's second ClosesFrom and ClosesBy; a seat is Body metres in radius and touches another within Touch metres.</summary>
	public const float Wide = 9.5f, Deep = 6.8f, WideLeast = 3.8f, DeepLeast = 2.9f, ClosesFrom = 8f, ClosesBy = 50f, Body = 0.35f, Touch = 1.05f;
	/// <summary>A hand that has thrown rests Rests seconds before it can throw again; nobody can be beaten in the round's first Opens seconds.</summary>
	public const float Rests = 1f, Opens = 2.5f;
	/// <summary>A beaten seat is knocked away at Knocks metres a second, stunned Stuns seconds and cannot touch or be touched for Spares seconds; the same two seats bump as a tie no more than once in TieEvery seconds.</summary>
	public const float Knocks = 9.5f, Stuns = 0.55f, Spares = 3f, TieEvery = 0.5f;
	/// <summary>The seat that last beat a seat cannot beat it again for Grudge seconds.</summary>
	public const float Grudge = 5f;
	/// <summary>A seat within Scents metres of one it beats walks Hunts faster than the usual, so a hunt ends.</summary>
	public const float Scents = 5f, Hunts = 0.08f;
	/// <summary>Every Notch seconds the ring is told to have closed.</summary>
	public const float Notch = 10f;

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: nobody loses a life.</summary>
	[Property] public bool TestSpare { get; set; }
	/// <summary>For pictures: the signs the seats start with, two bits a seat from seat 0 up (below 0: as the round has it).</summary>
	[Property] public int TestSigns { get; set; } = -1;

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public Vector2 Half;       // the ring now: metres to either side (x) and to the front and back (z) of its middle
	[Local] public int Notches;        // times the ring was told to have closed
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Throws;         // signs thrown this round
	[Local] public int Beats;          // seats beaten this round
	[Local] public bool Open;          // the round's first seconds are over: seats can be beaten
	[Local] public int Winner;         // the last seat standing (-1: nobody yet)
	[Local] public int Latest;         // the seat that went out last (-1: nobody yet)
	[Local] public bool Ranked;        // the seats still in were placed when the round ran out of time
	[Buffer( Party.Max )] public Vector4[] Hand;  // its sign (Rock, Paper, Scissors), Clock it last threw, Clock it may throw again, 1 while its action was held
	[Buffer( Party.Max )] public Vector4[] Life;  // lives left, Clock until which it cannot touch or be touched, Clock it was last beaten, the seat that beat it + 1 (0: nobody)
	[Buffer( Party.Max )] public Vector4[] Met;   // Clock of its last tie, the seat it tied with + 1, Clock it last beat someone, the seat it beat + 1
	[Buffer( Party.Max )] public Vector4[] Tally; // seats it has beaten, times it was beaten, signs it has thrown, ties
	[Buffer( Events )] public Vector4[] Event;    // what happened: x, z, Clock, Thrown .. Opened
	[Buffer( Events )] public Vector4[] EventIs;  // the seat it was about (-1: none), the sign (the thrown one, the winner's), the other seat (the beaten one; -1: nobody), how much (lives left, the ring's width)

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	public static Vector2 SpawnAt( int k ) { int place = ((k & 1) << 2) | (k & 2) | ((k >> 2) & 1); float turn = 0.7853982f * place + 0.3926991f; return new Vector2( sin( turn ) * 7.2f, cos( turn ) * 5f ); }
	/// <summary>Lives a seat starts with when this many play.</summary>
	public static int LivesFor( int players ) => 5;
	/// <summary>The ring this many seconds into the round: metres to either side and to the front and back of its middle.</summary>
	public static Vector2 HalfAt( float second )
	{
		float closed = smoothstep( ClosesFrom, ClosesBy, second );
		return new Vector2( mix( Wide, WideLeast, closed ), mix( Deep, DeepLeast, closed ) );
	}
	/// <summary>Whether sign a beats sign b: each sign beats the one before it in the order rock, paper, scissors.</summary>
	public static bool Wins( int a, int b ) => (a - b + 3) % 3 == 1;
	/// <summary>The sign seat k carries.</summary>
	public int Sign( int k ) => (int)floor( Hand[k].x + 0.5f );
	/// <summary>Whether seat k can touch and be touched now: in the round, with a life, not just beaten.</summary>
	public bool Live( Party party, int k, float now ) => party.State[k] == Party.Alive && Life[k].x > 0f && now >= Life[k].y;
	/// <summary>Whether seat k's hand may throw now.</summary>
	public bool Ready( int k, float now ) => now >= Hand[k].z;
	/// <summary>Where the ring keeps a seat that would stand at a spot.</summary>
	public Vector2 Kept( Vector2 at, int k ) => new Vector2( clamp( at.x, -Half.x + Body, Half.x - Body ), clamp( at.y, -Half.y + Body, Half.y - Body ) );
	/// <summary>How fast seat k walks beside the usual: a little faster with one it beats close by.</summary>
	public float Pace( Party party, int k )
	{
		float now = party.Clock;
		if ( !Live( party, k, now ) ) return 1f;
		bool near = false;
		var at = Flat( party.At[k] );
		for ( int j = 0; j < party.Players; j++ ) if ( j != k && Live( party, j, now ) && Wins( Sign( k ), Sign( j ) ) && length( Flat( party.At[j] ) - at ) < Scents ) near = true;
		return near ? 1f + Hunts : 1f;
	}

	void Told( int what, Vector2 at, int seat, int sign, int other, float much, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, sign, other, much );
	}

	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Half = HalfAt( TestElapsed ); Notches = (int)(TestElapsed / Notch); EventNext = 0; Throws = 0; Beats = 0; Open = TestElapsed >= Opens; Winner = -1; Latest = -1; Ranked = false;
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		int lives = LivesFor( party.Players );
		for ( int k = 0; k < Party.Max; k++ )
		{
			int sign = TestSigns >= 0 ? min( (TestSigns >> (2 * k)) & 3, 2 ) : (k + Round) % 3;
			Hand[k] = new Vector4( sign, -100f, 0f, 0f );
			Life[k] = new Vector4( lives, 0f, -100f, 0f ); Met[k] = new Vector4( -100f, 0f, -100f, 0f ); Tally[k] = Vector4.Zero;
		}
	}

	/// <summary>Every seat's action this frame: a press throws the next sign if the hand has rested.</summary>
	[Rolled]
	void Acts( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			var hand = Hand[k];
			bool held = party.Wish[k].z > 0.5f, pressed = held && hand.w < 0.5f;
			Hand[k] = new Vector4( hand.x, hand.y, hand.z, held ? 1f : 0f );
			if ( party.State[k] != Party.Alive || Life[k].x <= 0f || !pressed || party.Stunned[k] > 0f || now < hand.z || Winner >= 0 ) continue;
			int sign = (Sign( k ) + 1) % 3;
			Hand[k] = new Vector4( sign, now, now + Rests, 1f );
			Tally[k] = new Vector4( Tally[k].x, Tally[k].y, Tally[k].z + 1f, Tally[k].w );
			Throws++;
			Told( Thrown, Flat( party.At[k] ), k, sign, -1, 0f, now );
		}
	}

	/// <summary>Seats that touch: the sign that beats the other knocks its seat away and takes a life; the same sign is a bump.</summary>
	[Rolled]
	void Meets( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
			for ( int j = k + 1; j < party.Players; j++ )
			{
				if ( !Live( party, k, now ) || !Live( party, j, now ) ) continue;
				var off = Flat( party.At[j] ) - Flat( party.At[k] );
				float far = length( off );
				if ( far > Touch || far < 1e-3f ) continue;
				int mine = Sign( k ), theirs = Sign( j );
				var mid = (Flat( party.At[j] ) + Flat( party.At[k] )) * 0.5f;
				bool caught = mine == theirs && now < Hand[k].z && now < Hand[j].z && abs( Hand[k].y - Hand[j].y ) > 1e-4f;
				if ( mine == theirs && !caught )
				{
					if ( now - Met[k].x < TieEvery && (int)Met[k].y == j + 1 ) continue;
					Met[k] = new Vector4( now, j + 1, Met[k].z, Met[k].w ); Met[j] = new Vector4( now, k + 1, Met[j].z, Met[j].w );
					Tally[k] = new Vector4( Tally[k].x, Tally[k].y, Tally[k].z, Tally[k].w + 1f ); Tally[j] = new Vector4( Tally[j].x, Tally[j].y, Tally[j].z, Tally[j].w + 1f );
					party.Shove( k, new Vector3( -off.x, 0f, -off.y ) / far * 3.5f ); party.Shove( j, new Vector3( off.x, 0f, off.y ) / far * 3.5f );
					Told( Tied, mid, k, mine, j, 0f, now );
					continue;
				}
				bool first = caught ? Hand[k].y > Hand[j].y : Wins( mine, theirs );
				int won = first ? k : j, lost = first ? j : k;
				if ( (int)floor( Life[lost].w + 0.5f ) == won + 1 && now - Life[lost].z < Grudge ) continue;
				var away = (first ? off : -off) / far;
				float left = TestSpare ? Life[lost].x : Life[lost].x - 1f;
				Tally[won] = new Vector4( Tally[won].x + 1f, Tally[won].y, Tally[won].z, Tally[won].w );
				Tally[lost] = new Vector4( Tally[lost].x, Tally[lost].y + 1f, Tally[lost].z, Tally[lost].w );
				Met[won] = new Vector4( Met[won].x, Met[won].y, now, lost + 1 );
				Beats++;
				Told( caught ? Caught : Beat, mid, won, Sign( won ), lost, left, now );
				party.Jolt( party.Bot[won] == 0 || party.Bot[lost] == 0 ? 0.6f : 0.3f );
				if ( left <= 0f )
				{
					Life[lost] = new Vector4( 0f, 0f, now, won + 1 ); Latest = lost;
					Told( Gone, Flat( party.At[lost] ), lost, Sign( lost ), won, 0f, now );
					party.Blow( lost, new Vector3( away.x * Knocks, 6.5f, away.y * Knocks ) );
					continue;
				}
				Life[lost] = new Vector4( left, now + Spares, now, won + 1 );
				party.Shove( lost, new Vector3( away.x, 0f, away.y ) * Knocks );
				party.Stun( lost, Stuns );
			}
	}

	/// <summary>The round ran out of time: the seats still in are placed by the lives they have left, then the seats they have beaten.</summary>
	[Rolled]
	void Ranks( Party party )
	{
		Ranked = true;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			float mine = Life[k].x * 1000f + min( Tally[k].x, 99f ) * 10f - min( Tally[k].y, 9f );
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				if ( Life[j].x * 1000f + min( Tally[j].x, 99f ) * 10f - min( Tally[j].y, 9f ) > mine ) ahead++;
			}
			party.Placed( k, 1 + ahead );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Hands;
		bool coming = party.Floor == Party.Hands - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		bool playing = party.Phase == Party.Play;
		if ( playing ) Elapsed = party.Since + TestElapsed;
		Half = HalfAt( Elapsed );
		party.Bounds( Vector4.Zero, Vector4.Zero );
		if ( !playing ) return;
		if ( (int)(Elapsed / Notch) > Notches ) { Notches = (int)(Elapsed / Notch); Told( Closer, Vector2.Zero, -1, -1, -1, Half.x, now ); }
		if ( Winner >= 0 ) return;
		if ( party.Left <= dt * 2f && !Ranked ) Ranks( party );
		Acts( party, now );
		if ( !Open && Elapsed >= Opens ) { Open = true; Told( Opened, Vector2.Zero, -1, -1, -1, 0f, now ); }
		if ( Open ) Meets( party, now );
		int standing = 0, last = -1;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || Life[k].x <= 0f ) continue;
			standing++; last = k;
			if ( Life[k].y > 0f && now >= Life[k].y && now - dt < Life[k].y ) Told( Back, Flat( party.At[k] ), k, Sign( k ), -1, Life[k].x, now );
		}
		if ( standing == 0 && Latest >= 0 ) last = Latest;
		if ( standing > 1 || last < 0 ) return;
		Winner = last;
		Told( Won, Flat( party.At[last] ), last, Sign( last ), -1, 0f, now );
	}
}
