using static Sandbox.Gpu.Glsl;

/// <summary>
/// Eight ball: a pool table the size of a hall, and every seat is one of its balls. Nobody walks here: a seat turns
/// where it steers, holds the action to draw back and lets go to shoot itself that way, harder the longer it held;
/// it rolls, slows and stops like a ball, comes off the cushions, and knocks whatever it meets, seat or ball, on
/// its way: the one that is hit takes the speed. A seat turns slowly, and slower still while it draws, so a shot can be laid fine. A seat can shoot again once it has all but stopped. A ball that
/// rolls into a pocket is potted: a seat that is potted loses a life and is put back on a spot, where nothing can
/// pot it for a moment; with no life left it is out, and the last one on the table wins. Whoever sent a seat into
/// the pocket, straight or off another ball, is credited, and takes back a life it has lost. The round starts with the break: the table's own balls
/// stand racked and the white is driven through them. The pockets grow all round long, so the round cannot stall.
/// Party rolls the seats (asking Banked and Rolled); CueBots plays the bots, CuePiece moves the balls' models, CueFx
/// draws the marks, CueSound plays the sounds, all from these ledgers.
/// </summary>
[Title( "Cue" ), Category( "Party" ), Icon( "sports_baseball" ), Order( 41 )]
public sealed class Cue : GpuComponent
{
	public const int Pockets = 6, Balls = 6, Events = 32, Steps = 4, Spots = 5;
	public const int Shot = 1, Clack = 2, Knock = 3, Bank = 4, Sunk = 5, Gone = 6, Won = 7, Wider = 8, Potted = 9, Spotted = 10, Broke = 11, Lost = 12;
	/// <summary>The table is Wide metres to either side of its middle and Deep to the front and back; a ball (a seat's or the table's) is Ball metres in radius.</summary>
	public const float Wide = 11f, Deep = 5.5f, Ball = 0.7f;
	/// <summary>A pocket is PocketFirst metres in radius at the start and PocketGain more every second up to PocketMost; a ball whose middle is within that less Lip of a pocket's middle is potted; a cushion ends Mouth metres outside a pocket's radius.</summary>
	public const float PocketFirst = 1.25f, PocketGain = 0.034f, PocketMost = 3.3f, Lip = 0.15f, Mouth = 0.25f;
	/// <summary>A rolling ball loses Drag of its speed a second and Rubs metres a second every second; a cushion gives back Cushion of the speed into it, two balls that meet Bounce.</summary>
	public const float Drag = 0.5f, Rubs = 1.5f, Cushion = 0.82f, Bounce = 0.94f;
	/// <summary>A shot is drawn to the full in DrawSeconds and leaves at from ShotLeast to ShotMost metres a second; a seat may draw while it rolls slower than Still, and not for Rests seconds after a shot; one that is knocked to faster than Jars while it draws loses the shot.</summary>
	public const float DrawSeconds = 0.9f, ShotLeast = 4f, ShotMost = 23f, Still = 3.5f, Rests = 0.3f, Jars = 6f;
	/// <summary>A potted seat is back on a spot after Returns seconds and cannot be potted for Spares after that (nor in the round's first Opens seconds); a meeting at Clacks metres a second or faster is told; whoever last met a seat within Credits seconds is credited when it is potted; one of the table's balls keeps the colour of the seat that last struck it for Owns seconds and is back Respots seconds after it is potted.</summary>
	public const float Returns = 1.1f, Spares = 2f, Opens = 3.5f, Clacks = 2.5f, Credits = 3.5f, Owns = 4f, Respots = 3f;
	/// <summary>The white is driven at the rack BreakAt seconds into the round at BreakSpeed metres a second; every Notch seconds the pockets are told to have grown.</summary>
	public const float BreakAt = 1.3f, BreakSpeed = 30f, Notch = 10f;

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: nobody loses a life.</summary>
	[Property] public bool TestSpare { get; set; }
	/// <summary>For pictures: the table has none of its own balls and no break.</summary>
	[Property] public bool TestBare { get; set; }
	/// <summary>For pictures: every pocket is this many metres in radius (0: as the round has it).</summary>
	[Property] public float TestPocket { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public float Pocket;       // a pocket's radius now (metres)
	[Local] public int Notches;        // times the pockets were told to have grown
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Shots;          // shots this round
	[Local] public int Pots;           // seats potted this round
	[Local] public bool Broken;        // the break has been played
	[Local] public int Winner;         // the last seat on the table (-1: nobody yet)
	[Local] public int Latest;         // the seat that went out last (-1: nobody yet)
	[Local] public bool Ranked;        // the seats still in were placed when the round ran out of time
	[Buffer( Balls )] public Vector4[] Orb;       // one of the table's balls: where it is (x, z), how fast it rolls (x, z)
	[Buffer( Balls )] public Vector4[] OrbIs;     // 0: not on the table, 1: on it; the seat that last struck it + 1 (0: nobody); Clock of that; Clock it comes back (while it is off)
	[Buffer( Party.Max )] public Vector4[] Hand;  // how far its shot is drawn 0..1 (0: it does not draw), Clock it began to draw, Clock it may draw again, 1 while its action was held
	[Buffer( Party.Max )] public Vector4[] Life;  // lives left, Clock until which it cannot be potted, Clock it comes back to a spot (0: it is on the table), the spot it comes back to
	[Buffer( Party.Max )] public Vector4[] Hurt;  // the seat that last met it or sent a ball into it + 1 (0: nobody), Clock of that, Clock of its last shot, how hard its last shot was 0..1
	[Buffer( Party.Max )] public Vector4[] Met;   // Clock it last met another seat hard, the other seat + 1, how hard (metres a second), unused
	[Buffer( Party.Max )] public Vector4[] Went;  // how it rolled a frame ago (x, z), Clock it last came off a cushion, unused
	[Buffer( Party.Max )] public Vector4[] Tally; // shots, seats it potted, times it was potted, balls of the table it potted
	[Buffer( Events )] public Vector4[] Event;    // what happened: x, z, Clock, Shot .. Lost
	[Buffer( Events )] public Vector4[] EventIs;  // the seat it was about (-1: none), the ball of the table or the pocket (-1: none), the other seat (-1: nobody), how much (a shot's strength 0..1, a meeting's speed, lives left)

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	/// <summary>Where pocket p is: the four corners, then the middles of the far and the near cushion.</summary>
	public static Vector2 PocketAt( int p ) => p < 4 ? new Vector2( (p & 1) == 0 ? -Wide : Wide, p < 2 ? -Deep : Deep ) : new Vector2( 0f, p == 4 ? -Deep : Deep );
	/// <summary>Where a potted ball is put back: the middle spot first, then the two to its sides, then the two beyond.</summary>
	public static Vector2 SpotAt( int s ) => new Vector2( s == 0 ? 0f : s == 1 ? -4.4f : s == 2 ? 4.4f : s == 3 ? -7.6f : 7.6f, 0f );
	public static Vector2 SpawnAt( int k ) { int place = ((k & 1) << 2) | (k & 2) | ((k >> 2) & 1); return new Vector2( -8.4f + 5.6f * (place >> 1), (place & 1) == 0 ? 3.9f : -3.9f ); }
	/// <summary>Lives a seat starts with when this many play.</summary>
	public static int LivesFor( int players ) => 3;
	/// <summary>A pocket's radius this many seconds into the round.</summary>
	public static float PocketAfter( float second ) => min( PocketFirst + PocketGain * max( second, 0f ), PocketMost );
	/// <summary>How fast a shot drawn this far leaves (metres a second).</summary>
	public static float Speeds( float drawn ) => mix( ShotLeast, ShotMost, clamp( drawn, 0f, 1f ) );

	/// <summary>Whether seat k draws a shot now.</summary>
	public bool Draws( int k ) => Hand[k].y > 0f;
	/// <summary>Whether seat k is off the table, waiting to be put back on a spot.</summary>
	public bool Away( int k ) => Life[k].z > 0f;
	/// <summary>The pocket a ball at a spot is in the mouth of (-1: none): within `reach` metres of its middle.</summary>
	public int Mouthed( Vector2 at, float reach )
	{
		int found = -1;
		for ( int p = 0; p < Pockets; p++ ) if ( found < 0 && length( at - PocketAt( p ) ) < reach ) found = p;
		return found;
	}
	/// <summary>A ball at a spot rolling at `go`: where it is and how it rolls once the cushions have had their say (x, z, then its speed x, z). There is no cushion in a pocket's mouth.</summary>
	public Vector4 Banked( Vector2 at, Vector2 go )
	{
		if ( Mouthed( at, Pocket + Mouth ) >= 0 ) return new Vector4( at.x, at.y, go.x, go.y );
		if ( abs( at.x ) > Wide - Ball ) { at.x = clamp( at.x, -Wide + Ball, Wide - Ball ); go.x = -go.x * Cushion; }
		if ( abs( at.y ) > Deep - Ball ) { at.y = clamp( at.y, -Deep + Ball, Deep - Ball ); go.y = -go.y * Cushion; }
		return new Vector4( at.x, at.y, go.x, go.y );
	}
	/// <summary>A ball's speed after `dt` of rolling free.</summary>
	public static Vector2 Rolled( Vector2 go, float dt )
	{
		float fast = length( go ), slower = max( fast * exp( -Drag * dt ) - Rubs * dt, 0f );
		return fast > 1e-4f ? go * (slower / fast) : Vector2.Zero;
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
		Round++; Set = true; Elapsed = TestElapsed; Pocket = TestPocket > 0f ? TestPocket : PocketAfter( TestElapsed ); Notches = (int)(TestElapsed / Notch); EventNext = 0; Shots = 0; Pots = 0; Broken = TestBare || TestElapsed > BreakAt; Winner = -1; Latest = -1; Ranked = false;
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		for ( int b = 0; b < Balls; b++ )
		{
			int row = b <= 1 ? 0 : b <= 3 ? 1 : 2, along = b - (row == 0 ? 1 : row == 1 ? 2 : 4);
			float side = (Round & 1) == 0 ? 1f : -1f;
			var racked = b == 0 ? new Vector2( (-Wide + 2.2f) * side, 0f ) : new Vector2( (1.5f + row * Ball * 1.76f) * side, (along - row * 0.5f) * Ball * 2.04f );
			Orb[b] = new Vector4( racked.x, racked.y, 0f, 0f );
			OrbIs[b] = new Vector4( TestBare ? 0f : 1f, 0f, -100f, 1e9f );
		}
		int lives = LivesFor( party.Players );
		for ( int k = 0; k < Party.Max; k++ ) { Hand[k] = Vector4.Zero; Life[k] = new Vector4( lives, 0f, 0f, 0f ); Hurt[k] = new Vector4( 0f, -100f, -100f, 0f ); Met[k] = new Vector4( -100f, 0f, 0f, 0f ); Went[k] = new Vector4( 0f, 0f, -100f, 0f ); Tally[k] = Vector4.Zero; }
	}

	/// <summary>The spot that is furthest from every ball on the table.</summary>
	int Freest( Party party )
	{
		int best = 0; float room = -1f;
		for ( int s = 0; s < Spots; s++ )
		{
			var spot = SpotAt( s );
			float least = 1e6f;
			for ( int k = 0; k < party.Players; k++ ) if ( party.State[k] == Party.Alive && Life[k].z <= 0f ) least = min( least, length( Flat( party.At[k] ) - spot ) );
			for ( int b = 0; b < Balls; b++ ) if ( OrbIs[b].x > 0.5f ) least = min( least, length( new Vector2( Orb[b].x, Orb[b].y ) - spot ) );
			if ( least > room ) { room = least; best = s; }
		}
		return best;
	}

	/// <summary>Every seat's action this frame: held, it draws its shot back; let go, it shoots the way it faces.</summary>
	[Rolled]
	void Acts( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			var hand = Hand[k];
			bool held = party.Wish[k].z > 0.5f;
			Hand[k] = new Vector4( hand.x, hand.y, hand.z, held ? 1f : 0f );
			if ( party.State[k] != Party.Alive || Life[k].z > 0f || Winner >= 0 ) { Hand[k] = new Vector4( 0f, 0f, hand.z, held ? 1f : 0f ); continue; }
			float fast = length( Flat( party.Go[k] ) );
			if ( hand.y <= 0f )
			{
				if ( !held || party.Stunned[k] > 0f || now < hand.z || fast > Still ) continue;
				Hand[k] = new Vector4( 0.001f, now, hand.z, 1f );
				continue;
			}
			float drawn = clamp( (now - hand.y) / DrawSeconds, 0.001f, 1f );
			if ( fast > Jars || party.Stunned[k] > 0f )
			{
				Hand[k] = new Vector4( 0f, 0f, now + Rests, held ? 1f : 0f );
				Told( Lost, Flat( party.At[k] ), k, -1, (int)Hurt[k].x - 1, drawn, now );
				continue;
			}
			if ( held ) { Hand[k] = new Vector4( drawn, hand.y, hand.z, 1f ); continue; }
			var way = new Vector2( sin( party.At[k].w ), cos( party.At[k].w ) );
			party.Put( k, Flat( party.At[k] ) );
			party.Shove( k, new Vector3( way.x, 0f, way.y ) * Speeds( drawn ) );
			Hand[k] = new Vector4( 0f, 0f, now + Rests, 0f );
			Hurt[k] = new Vector4( Hurt[k].x, Hurt[k].y, now, drawn );
			Tally[k] = new Vector4( Tally[k].x + 1f, Tally[k].y, Tally[k].z, Tally[k].w );
			Shots++;
			Told( Shot, Flat( party.At[k] ), k, -1, -1, drawn, now );
			party.Jolt( (party.Bot[k] == 0 ? 0.15f : 0.05f) + 0.2f * drawn );
		}
	}

	/// <summary>The table's own balls roll for this much time: they come off the cushions, meet each other and the seats, and are potted.</summary>
	[Rolled]
	void Rolls( Party party, float dt, float now )
	{
		for ( int b = 0; b < Balls; b++ )
		{
			var is0 = OrbIs[b];
			if ( is0.x < 0.5f )
			{
				if ( now < is0.w || TestBare ) continue;
				var back = SpotAt( Freest( party ) );
				Orb[b] = new Vector4( back.x, back.y, 0f, 0f );
				OrbIs[b] = new Vector4( 1f, 0f, -100f, 1e9f );
				Told( Spotted, back, -1, b, -1, 0f, now );
				continue;
			}
			var at = new Vector2( Orb[b].x, Orb[b].y ); var go = Rolled( new Vector2( Orb[b].z, Orb[b].w ), dt );
			at += go * dt;
			var banked = Banked( at, go );
			if ( banked.z != go.x || banked.w != go.y ) { if ( length( go ) > Clacks ) Told( Bank, at, -1, b, -1, length( go ), now ); }
			at = new Vector2( banked.x, banked.y ); go = new Vector2( banked.z, banked.w );
			int owner = now - is0.z < Owns ? (int)is0.y - 1 : -1;
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( party.State[k] != Party.Alive || Life[k].z > 0f ) continue;
				var off = Flat( party.At[k] ) - at;
				float far = length( off );
				if ( far >= Ball * 2f || far < 1e-3f ) continue;
				var away = off / far;
				var roll = Flat( party.Go[k] );
				float closing = dot( go - roll, away );
				at -= away * (Ball * 2f - far);
				if ( closing <= 0f ) continue;
				float jolt = (1f + Bounce) * closing * 0.5f;
				party.Shove( k, new Vector3( away.x, 0f, away.y ) * jolt );
				go -= away * jolt;
				bool struck = dot( roll, -away ) > dot( go + away * jolt, away ) && length( roll ) > 1.5f;
				if ( struck ) { is0 = new Vector4( 1f, k + 1, now, is0.w ); owner = k; }
				else if ( owner >= 0 && owner != k ) Hurt[k] = new Vector4( owner + 1, now, Hurt[k].z, Hurt[k].w );
				if ( closing >= Clacks ) Told( Knock, at + away * Ball, k, b, struck ? -1 : owner, closing, now );
			}
			for ( int c = 0; c < Balls; c++ )
			{
				if ( c <= b || OrbIs[c].x < 0.5f ) continue;
				var other = new Vector2( Orb[c].x, Orb[c].y ); var theirs = new Vector2( Orb[c].z, Orb[c].w );
				var off = other - at;
				float far = length( off );
				if ( far >= Ball * 2f || far < 1e-3f ) continue;
				var away = off / far;
				float lap = (Ball * 2f - far) * 0.5f, closing = dot( go - theirs, away );
				at -= away * lap; other += away * lap;
				if ( closing > 0f )
				{
					float jolt = (1f + Bounce) * closing * 0.5f;
					go -= away * jolt; theirs += away * jolt;
					if ( owner >= 0 && now - OrbIs[c].z > 0.2f ) OrbIs[c] = new Vector4( 1f, owner + 1, is0.z, OrbIs[c].w );
					if ( closing >= Clacks ) Told( Knock, at + away * Ball, -1, b, -1, closing, now );
				}
				Orb[c] = new Vector4( other.x, other.y, theirs.x, theirs.y );
			}
			int pocket = Mouthed( at, Pocket - Lip );
			if ( pocket >= 0 )
			{
				if ( owner >= 0 ) Tally[owner] = new Vector4( Tally[owner].x, Tally[owner].y, Tally[owner].z, Tally[owner].w + 1f );
				Told( Potted, PocketAt( pocket ), owner, b, pocket, length( go ), now );
				Orb[b] = new Vector4( at.x, at.y, 0f, 0f );
				OrbIs[b] = new Vector4( 0f, 0f, -100f, now + Respots );
				continue;
			}
			Orb[b] = new Vector4( at.x, at.y, go.x, go.y );
			OrbIs[b] = is0;
		}
	}

	/// <summary>Seats that have just met hard are told, once a meeting, and each is the other's last meeting.</summary>
	[Rolled]
	void Meets( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
			for ( int j = k + 1; j < party.Players; j++ )
			{
				if ( party.State[k] != Party.Alive || party.State[j] != Party.Alive || Life[k].z > 0f || Life[j].z > 0f ) continue;
				var off = Flat( party.At[j] ) - Flat( party.At[k] );
				float far = length( off );
				if ( far > Ball * 2f + 0.12f || far < 1e-3f ) continue;
				float hard = abs( dot( Flat( party.Go[j] ) - Flat( party.Go[k] ), off / far ) );
				if ( hard < Clacks || (now - Met[k].x < 0.25f && (int)Met[k].y == j + 1) ) continue;
				Met[k] = new Vector4( now, j + 1, hard, 0f ); Met[j] = new Vector4( now, k + 1, hard, 0f );
				bool mine = now - Hurt[k].z < now - Hurt[j].z;
				if ( mine ) Hurt[j] = new Vector4( k + 1, now, Hurt[j].z, Hurt[j].w );
				else Hurt[k] = new Vector4( j + 1, now, Hurt[k].z, Hurt[k].w );
				Told( Clack, (Flat( party.At[j] ) + Flat( party.At[k] )) * 0.5f, mine ? k : j, -1, mine ? j : k, hard, now );
			}
	}

	/// <summary>The round ran out of time: the seats still in are placed by the seats they potted, then the lives they have left, then the table's balls they potted.</summary>
	[Rolled]
	void Ranks( Party party )
	{
		Ranked = true;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			float mine = Tally[k].y * 1000f + Life[k].x * 100f + min( Tally[k].w, 99f );
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				if ( Tally[j].y * 1000f + Life[j].x * 100f + min( Tally[j].w, 99f ) > mine ) ahead++;
			}
			party.Placed( k, 1 + ahead );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Cue;
		bool coming = party.Floor == Party.Cue - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		bool playing = party.Phase == Party.Play;
		if ( playing ) Elapsed = party.Since + TestElapsed;
		Pocket = TestPocket > 0f ? TestPocket : PocketAfter( Elapsed );
		party.Bounds( Vector4.Zero, Vector4.Zero );
		if ( !playing ) return;
		if ( (int)(Elapsed / Notch) > Notches ) { Notches = (int)(Elapsed / Notch); Told( Wider, Vector2.Zero, -1, -1, -1, Pocket, now ); party.Jolt( 0.25f ); }
		if ( Winner >= 0 ) return;
		if ( party.Left <= dt * 2f && !Ranked ) Ranks( party );
		if ( !Broken && Elapsed >= BreakAt )
		{
			Broken = true;
			Orb[0] = new Vector4( Orb[0].x, Orb[0].y, Orb[0].x < 0f ? BreakSpeed : -BreakSpeed, 0f );
			Told( Broke, new Vector2( Orb[0].x, Orb[0].y ), -1, 0, -1, BreakSpeed, now );
			party.Jolt( 0.5f );
		}
		Acts( party, now );
		for ( int s = 0; s < Steps; s++ ) Rolls( party, dt / Steps, now );
		Meets( party, now );
		for ( int k = 0; k < party.Players; k++ )
		{
			var roll = Flat( party.Go[k] ); var was = Went[k]; var spot = Flat( party.At[k] );
			bool side = was.x * roll.x < 0f && abs( spot.x ) > Wide - Ball - 0.3f, end = was.y * roll.y < 0f && abs( spot.y ) > Deep - Ball - 0.3f;
			bool banks = party.State[k] == Party.Alive && Life[k].z <= 0f && (side || end) && length( roll ) >= Clacks && now - was.z > 0.1f;
			if ( banks ) Told( Bank, spot, k, -1, -1, length( roll ), now );
			Went[k] = new Vector4( roll.x, roll.y, banks ? now : was.z, 0f );
		}
		int standing = 0, last = -1;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			var life = Life[k];
			if ( life.z > 0f )
			{
				standing++; last = k;
				if ( now < life.z ) continue;
				Life[k] = new Vector4( life.x, now + Spares, 0f, 0f );
				party.Put( k, SpotAt( (int)life.w ) );
				Told( Spotted, SpotAt( (int)life.w ), k, -1, -1, life.x, now );
				continue;
			}
			var at = Flat( party.At[k] );
			int pocket = Mouthed( at, Pocket - Lip );
			if ( pocket < 0 || now < life.y || Elapsed < Opens || TestSpare ) { standing++; last = k; continue; }
			int by = now - Hurt[k].y < Credits ? (int)Hurt[k].x - 1 : -1;
			float left = life.x - 1f;
			if ( by >= 0 )
			{
				Tally[by] = new Vector4( Tally[by].x, Tally[by].y + 1f, Tally[by].z, Tally[by].w );
				if ( party.State[by] == Party.Alive && Life[by].x < LivesFor( party.Players ) ) Life[by] = new Vector4( Life[by].x + 1f, Life[by].y, Life[by].z, Life[by].w );
			}
			Tally[k] = new Vector4( Tally[k].x, Tally[k].y, Tally[k].z + 1f, Tally[k].w );
			Hand[k] = new Vector4( 0f, 0f, now + Returns + 0.2f, Hand[k].w );
			Pots++;
			Told( Sunk, PocketAt( pocket ), k, pocket, by, left, now );
			party.Jolt( party.Bot[k] == 0 ? 0.7f : 0.35f );
			if ( left <= 0f )
			{
				Life[k] = new Vector4( 0f, 0f, 0f, 0f ); Latest = k;
				Told( Gone, PocketAt( pocket ), k, pocket, by, 0f, now );
				party.Out( k );
				continue;
			}
			int spot = Freest( party );
			Life[k] = new Vector4( left, 0f, now + Returns, spot );
			var hole = PocketAt( pocket );
			party.Put( k, hole + hole / max( length( hole ), 0.01f ) * 3f );
			party.Stun( k, Returns );
			standing++; last = k;
		}
		if ( standing == 0 && Latest >= 0 ) last = Latest;
		if ( standing > 1 || last < 0 ) return;
		Winner = last;
		Told( Won, Flat( party.At[last] ), last, -1, -1, 0f, now );
	}
}
