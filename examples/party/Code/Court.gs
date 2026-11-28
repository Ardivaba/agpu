using static Sandbox.Gpu.Glsl;

/// <summary>
/// The court: a squash court with walls all round and a ball that flies straight and bounces off them. Nobody dashes
/// here: the action is a swing. A seat that swings as the ball reaches it hits it back the way it steers, and every
/// hit makes the ball faster; a swing at the very last moment is a smash and makes it faster still. A ball that
/// reaches a seat that did not hit it takes one of its lives, knocks it down for a moment and falls back to its
/// slowest; a seat with no life left is out, and the last one in wins. A ball wears the colour of whoever hit it
/// last and cannot hurt them; hitting your own ball turns it but adds no speed. A swing that meets nothing leaves its
/// seat unable to swing for a moment. The ball's slowest speed rises all round long and more balls come, so the
/// round cannot stall.
/// Party walks the seats (asking Kept); CourtBots plays the bots, CourtPiece moves the balls' models, CourtFx draws
/// the marks, CourtSound plays the sounds, all from these ledgers.
/// </summary>
[Title( "Court" ), Category( "Party" ), Icon( "sports_tennis" ), Order( 40 )]
public sealed class Court : GpuComponent
{
	public const int Balls = 3, Events = 32, Steps = 4;
	public const int Served = 1, Swung = 2, Hit = 3, Bounced = 4, Struck = 5, Gone = 6, Won = 7, Faster = 8, Missed = 9;
	/// <summary>The court is Wide metres to either side of its middle and Deep to the front and back; a ball is Ball metres round, a seat Body.</summary>
	public const float Wide = 11f, Deep = 7.5f, Ball = 0.45f, Body = 0.35f, BallHigh = 1.1f;
	/// <summary>A ball is served at Slowest metres a second, which rises by SlowestGain every second of the round up to SlowestMost; a hit multiplies its speed by Gain and adds Add, a smash by SmashGain and SmashAdd, never past Fastest.</summary>
	public const float Slowest = 6f, SlowestGain = 0.22f, SlowestMost = 20f, Gain = 1.1f, Add = 0.9f, SmashGain = 1.22f, SmashAdd = 1.6f, Fastest = 44f;
	/// <summary>A swing lasts SwingSeconds and connects when the ball comes within Reach metres of its seat; one pressed no more than SmashSeconds before the ball, on its own line, would have reached its seat is a smash (a ball that would have passed beside the seat is never one). A swing that met nothing rests WhiffRest seconds, one that connected HitRest.</summary>
	public const float SwingSeconds = 0.3f, SmashSeconds = 0.1f, Reach = 1.15f, WhiffRest = 0.4f, HitRest = 0.12f;
	/// <summary>A ball takes no life within Fresh seconds of its last hit: it bounces off whoever stood right in front of the swing. A ball that leaves a wall almost square to it (a way with a part under Square) is turned up to Turns radians, so no ball runs along one line for ever.</summary>
	public const float Fresh = 0.15f, Square = 0.2f, Turns = 0.12f;
	/// <summary>A struck seat is knocked along the ball's way at Knocks metres a second, stunned Stuns seconds and cannot be struck again for Spares seconds.</summary>
	public const float Knocks = 7f, Stuns = 0.55f, Spares = 2.5f;
	/// <summary>A new ball hangs over the middle ServeWarns seconds before it is let go; every Notch seconds the slowest speed is told to have risen.</summary>
	public const float ServeWarns = 1.3f, Notch = 12f;

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: nobody loses a life.</summary>
	[Property] public bool TestSpare { get; set; }
	/// <summary>For pictures: every ball flies at this many metres a second (0: as the round has it).</summary>
	[Property] public float TestSpeed { get; set; }
	/// <summary>For pictures: only this many balls ever come (below 0: as the round has it).</summary>
	[Property] public int TestBalls { get; set; } = -1;
	/// <summary>For pictures: the first ball is let go toward this seat (-1: as the round has it).</summary>
	[Property] public int TestAt { get; set; } = -1;

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public int Count;          // balls that have come
	[Local] public int Notches;        // times the slowest speed was told to have risen
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Hits;           // swings that connected this round
	[Local] public int Smashes;        // of them, smashes
	[Local] public float Top;          // the fastest a ball has flown this round (metres a second)
	[Local] public int Winner;         // the last seat in (-1: nobody yet)
	[Local] public int Latest;         // the seat that went out last (-1: nobody yet)
	[Local] public bool Ranked;        // the seats still in were placed when the round ran out of time
	[Buffer( Balls )] public Vector4[] Orb;       // where it is (x, z), the way it flies (x, z; a unit)
	[Buffer( Balls )] public Vector4[] OrbIs;     // its speed (metres a second), the seat that hit it last + 1 (0: nobody), 0: not come, 1: hanging before its serve, 2: in play, Clock it was last hit or let go
	[Buffer( Balls )] public Vector4[] Rally;     // hits since it last struck someone, Clock of its last smash, the round's second it is let go, Clock it last met a wall
	[Buffer( Party.Max )] public Vector4[] Hand;  // Clock its swing began (a swing is live for SwingSeconds; -100: none), Clock it may swing again, 1 while its action was held, Clock it last connected
	[Buffer( Party.Max )] public Vector4[] Life;  // lives left, Clock until which it cannot be struck, the seat that last struck it + 1 (0: nobody), Clock it was last struck
	[Buffer( Party.Max )] public Vector4[] Tally; // hits, smashes, lives it took, the fastest ball it hit (metres a second)
	[Buffer( Events )] public Vector4[] Event;    // what happened: x, z, Clock, Served .. Missed
	[Buffer( Events )] public Vector4[] EventIs;  // the seat it was about (-1: none), the ball (-1: none), the other seat (whose ball struck it; -1: nobody), how much (the ball's speed after; 1 for a smash is in the sign: negative speed means a smash)

	public static Vector2 SpawnAt( int k ) { int place = ((k & 1) << 2) | (k & 2) | ((k >> 2) & 1); float turn = 0.7853982f * place + 0.3926991f; return new Vector2( sin( turn ) * 7.5f, cos( turn ) * 5f ); }
	/// <summary>Lives a seat starts with when this many play.</summary>
	public static int LivesFor( int players ) => players > 4 ? 2 : 3;
	/// <summary>The slowest a ball flies this many seconds into the round.</summary>
	public static float SlowestAt( float second ) => min( Slowest + SlowestGain * max( second, 0f ), SlowestMost );
	/// <summary>The round's second at which ball b comes to hang over the middle.</summary>
	public static float ComesAt( int b ) => b == 0 ? 0f : b == 1 ? 10f : 28f;

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	/// <summary>Whether seat k's swing is live now.</summary>
	public bool Swings( int k, float now ) => now - Hand[k].x <= SwingSeconds;
	/// <summary>Whether seat k may begin a swing now.</summary>
	public bool Ready( int k, float now ) => now >= Hand[k].y;
	/// <summary>Whether ball b is flying.</summary>
	public bool Flies( int b ) => OrbIs[b].z > 1.5f;
	/// <summary>Whether ball b could take a life from seat k if it reached it now.</summary>
	public bool Threatens( int b, int k, float now ) => Flies( b ) && (int)OrbIs[b].y != k + 1 && now >= Life[k].y;
	/// <summary>Where the court's walls keep a seat that would stand at a spot.</summary>
	public Vector2 Kept( Vector2 at, int k ) => new Vector2( clamp( at.x, -Wide + Body, Wide - Body ), clamp( at.y, -Deep + Body, Deep - Body ) );

	void Told( int what, Vector2 at, int seat, int ball, int other, float much, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, ball, other, much );
	}

	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Count = 0; Notches = (int)(TestElapsed / Notch); EventNext = 0; Hits = 0; Smashes = 0; Top = 0f; Winner = -1; Latest = -1; Ranked = false;
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		for ( int b = 0; b < Balls; b++ ) { Orb[b] = Vector4.Zero; OrbIs[b] = Vector4.Zero; Rally[b] = Vector4.Zero; }
		int lives = LivesFor( party.Players );
		for ( int k = 0; k < Party.Max; k++ ) { Hand[k] = new Vector4( -100f, 0f, 0f, -100f ); Life[k] = new Vector4( lives, 0f, 0f, -100f ); Tally[k] = Vector4.Zero; }
	}

	/// <summary>The balls that come: each hangs over the middle, then is let go at the round's slowest speed.</summary>
	[Rolled]
	void Serves( Party party, float now )
	{
		int most = TestBalls >= 0 ? min( TestBalls, Balls ) : Balls;
		for ( int b = 0; b < Balls; b++ )
		{
			var orb = OrbIs[b];
			if ( orb.z < 0.5f )
			{
				if ( b != Count || b >= most || Elapsed < ComesAt( b ) ) continue;
				Orb[b] = new Vector4( 0f, b == 1 ? 2.5f : b == 2 ? -2.5f : 0f, 0f, 1f );
				OrbIs[b] = new Vector4( 0f, 0f, 1f, now );
				Rally[b] = new Vector4( 0f, -100f, max( Elapsed, ComesAt( b ) ) + ServeWarns, -100f );
				Count = b + 1;
				Told( Served, new Vector2( Orb[b].x, Orb[b].y ), -1, b, -1, 0f, now );
				continue;
			}
			if ( orb.z > 1.5f || Elapsed < Rally[b].z ) continue;
			float turn = Random.Float( (uint)(Round * 31 + b * 7 + 3 + party.Luck * 13) ) * 6.2831855f;
			var way = new Vector2( sin( turn ), cos( turn ) );
			if ( b == 0 && TestAt >= 0 && TestAt < party.Players )
			{
				var to = Flat( party.At[TestAt] ) - new Vector2( Orb[b].x, Orb[b].y );
				if ( length( to ) > 1e-3f ) way = to / length( to );
			}
			Orb[b] = new Vector4( Orb[b].x, Orb[b].y, way.x, way.y );
			OrbIs[b] = new Vector4( SlowestAt( Elapsed ), 0f, 2f, now );
		}
	}

	/// <summary>Every seat's action this frame: a press begins a swing if it may.</summary>
	[Rolled]
	void Acts( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			var hand = Hand[k];
			bool held = party.Wish[k].z > 0.5f, pressed = held && hand.z < 0.5f;
			Hand[k] = new Vector4( hand.x, hand.y, held ? 1f : 0f, hand.w );
			if ( party.State[k] != Party.Alive || !pressed || party.Stunned[k] > 0f || now < hand.y || Winner >= 0 ) continue;
			Hand[k] = new Vector4( now, now + SwingSeconds + WhiffRest, 1f, hand.w );
			Told( Swung, Flat( party.At[k] ), k, -1, -1, 0f, now );
		}
	}

	/// <summary>Ball b flies for this much time: it bounces off the walls, is hit back by a live swing it reaches and strikes a seat it reaches otherwise.</summary>
	[Rolled]
	void Flight( Party party, int b, float dt, float now )
	{
		var at = new Vector2( Orb[b].x, Orb[b].y ); var way = new Vector2( Orb[b].z, Orb[b].w );
		var orb = OrbIs[b]; var rally = Rally[b];
		float low = SlowestAt( Elapsed ), speed = TestSpeed > 0f ? TestSpeed : max( orb.x, low );
		int owner = (int)orb.y - 1;
		for ( int s = 0; s < Steps; s++ )
		{
			at += way * (speed * dt / Steps);
			bool met = false;
			if ( abs( at.x ) > Wide - Ball ) { at.x = clamp( at.x, -Wide + Ball, Wide - Ball ); way.x = -way.x; met = true; }
			if ( abs( at.y ) > Deep - Ball ) { at.y = clamp( at.y, -Deep + Ball, Deep - Ball ); way.y = -way.y; met = true; }
			if ( met )
			{
				if ( min( abs( way.x ), abs( way.y ) ) < Square )
				{
					float turned = atan( way.x, way.y ) + (Random.Float( (uint)(EventNext * 17 + b * 5 + Round) ) * 2f - 1f) * Turns;
					var bent = new Vector2( sin( turned ), cos( turned ) );
					if ( bent.x * way.x >= 0f && bent.y * way.y >= 0f ) way = bent;
				}
				rally.w = now; Told( Bounced, at, -1, b, owner, speed, now );
			}
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( party.State[k] != Party.Alive ) continue;
				var seat = Flat( party.At[k] );
				var off = at - seat;
				float near = length( off );
				if ( near > Reach + Ball ) continue;
				bool live = now - Hand[k].x <= SwingSeconds && party.Stunned[k] <= 0f;
				if ( live )
				{
					var wish = new Vector2( party.Wish[k].x, party.Wish[k].y );
					var aim = length( wish ) > 0.2f ? wish / length( wish ) : new Vector2( sin( party.At[k].w ), cos( party.At[k].w ) );
					bool own = owner == k;
					float along = -dot( off, way ), wide = near * near - along * along, body = Ball + Body;
					float reaches = along > 0f && wide < body * body ? max( along - sqrt( body * body - wide ), 0f ) / max( speed, 1f ) : 99f;
					bool smash = !own && now - Hand[k].x + reaches <= SmashSeconds;
					if ( !own ) speed = min( smash ? speed * SmashGain + SmashAdd : speed * Gain + Add, Fastest );
					way = aim;
					at = new Vector2( clamp( seat.x + aim.x * (Reach + Ball), -Wide + Ball, Wide - Ball ), clamp( seat.y + aim.y * (Reach + Ball), -Deep + Ball, Deep - Ball ) );
					owner = k;
					Hand[k] = new Vector4( -100f, now + HitRest, Hand[k].z, now );
					Tally[k] = new Vector4( Tally[k].x + 1f, Tally[k].y + (smash ? 1f : 0f), Tally[k].z, max( Tally[k].w, speed ) );
					rally = new Vector4( rally.x + (own ? 0f : 1f), smash ? now : rally.y, rally.z, rally.w );
					orb = new Vector4( speed, k + 1, 2f, now );
					Hits++; if ( smash ) Smashes++;
					Top = max( Top, speed );
					Told( Hit, at, k, b, -1, smash ? -speed : speed, now );
					party.Jolt( (party.Bot[k] == 0 ? 0.2f : 0.08f) + (smash ? 0.25f : 0f) + 0.3f * speed / Fastest );
					continue;
				}
				if ( near > Ball + Body || owner == k || now < Life[k].y || TestSpare || Winner >= 0 ) continue;
				if ( now - orb.w < Fresh ) { way = near > 1e-3f ? off / near : -way; at = seat + way * (Ball + Body + 0.05f); continue; }
				float left = Life[k].x - 1f;
				Life[k] = new Vector4( left, now + Spares, owner + 1, now );
				if ( owner >= 0 ) Tally[owner] = new Vector4( Tally[owner].x, Tally[owner].y, Tally[owner].z + 1f, Tally[owner].w );
				Told( Struck, seat, k, b, owner, speed, now );
				party.Jolt( party.Bot[k] == 0 ? 0.7f : 0.35f );
				if ( left <= 0f ) { Latest = k; Told( Gone, seat, k, b, owner, speed, now ); party.Blow( k, new Vector3( way.x * Knocks, 6f, way.y * Knocks ) ); }
				else { party.Shove( k, new Vector3( way.x, 0f, way.y ) * Knocks ); party.Stun( k, Stuns ); }
				way = near > 1e-3f ? off / near : -way;
				at = seat + way * (Ball + Body + 0.05f);
				speed = low;
				rally = new Vector4( 0f, rally.y, rally.z, rally.w );
				orb = new Vector4( speed, orb.y, 2f, orb.w );
			}
		}
		Orb[b] = new Vector4( at.x, at.y, way.x, way.y );
		OrbIs[b] = new Vector4( speed, orb.y, 2f, orb.w );
		Rally[b] = rally;
	}

	/// <summary>The round ran out of time: the seats still in are placed by the lives they took, then the lives they have left, then their hits.</summary>
	[Rolled]
	void Ranks( Party party )
	{
		Ranked = true;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			float mine = Tally[k].z * 1000f + Life[k].x * 100f + min( Tally[k].x, 99f );
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				if ( Tally[j].z * 1000f + Life[j].x * 100f + min( Tally[j].x, 99f ) > mine ) ahead++;
			}
			party.Placed( k, 1 + ahead );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Court;
		bool coming = party.Floor == Party.Court - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		bool playing = party.Phase == Party.Play;
		if ( playing ) Elapsed = party.Since + TestElapsed;
		party.Bounds( Vector4.Zero, Vector4.Zero );
		if ( !playing ) return;
		if ( (int)(Elapsed / Notch) > Notches ) { Notches = (int)(Elapsed / Notch); Told( Faster, Vector2.Zero, -1, -1, -1, SlowestAt( Elapsed ), now ); }
		if ( Winner >= 0 ) return;
		if ( party.Left <= dt * 2f && !Ranked ) Ranks( party );
		Serves( party, now );
		Acts( party, now );
		for ( int b = 0; b < Balls; b++ ) if ( Flies( b ) ) Flight( party, b, dt, now );
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || Hand[k].x < -50f || now - Hand[k].x <= SwingSeconds || now - Hand[k].x > SwingSeconds + dt * 1.5f ) continue;
			Told( Missed, Flat( party.At[k] ), k, -1, -1, 0f, now );
		}
		int standing = 0, last = -1;
		for ( int k = 0; k < party.Players; k++ ) if ( party.State[k] == Party.Alive && Life[k].x > 0f ) { standing++; last = k; }
		if ( standing == 0 && Latest >= 0 ) last = Latest;
		if ( standing > 1 || last < 0 || Winner >= 0 ) return;
		Winner = last;
		Told( Won, Flat( party.At[last] ), last, -1, -1, 0f, now );
	}
}
