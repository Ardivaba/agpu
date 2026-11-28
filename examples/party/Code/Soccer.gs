using static Sandbox.Gpu.Glsl;

/// <summary>
/// The pitch: an eight-sided football pitch with a goal on a side for every seat and two balls. A seat walks into a
/// ball to push it along, and strikes it by dashing into it: the ball goes the way from the seat's middle through its
/// own, as hard as the seat came, so a shot is lined up with the feet and nothing aims it.
/// A ball over a seat's line is a goal against it: that seat loses a point, never below nought, and the last seat to
/// have touched the ball gains one, unless it was the goal's own seat, who then only loses. The goal's net catches
/// the ball, and a new one falls into the middle. The round runs its clock out and is placed by points.
/// The balls roll and bounce on the turf, off the boards of the eight sides, the posts and bars, each other and the
/// seats; a side without a seat has boards right across. A net is soft walls round the goal's box that give and
/// throw the ball back a little, and it never lets one out again.
/// Party walks the seats and asks Kept; SoccerBots plays the bots, SoccerPiece moves the balls' and goals'
/// models, SoccerNet hangs and draws the nets, SoccerFx draws the marks, SoccerSound plays the sounds, all from these
/// ledgers.
/// </summary>
[Title( "Soccer" ), Category( "Party" ), Icon( "sports_soccer" ), Order( 29 )]
public sealed class Soccer : GpuComponent
{
	public const int Balls = 2, Events = 16;
	public const int Away = 0, Falling = 1, Live = 2, Caught = 3;
	public const int Kicked = 1, Bounced = 2, Post = 3, Goal = 4, OwnGoal = 5, Landed = 6, Touched = 7;
	public const float Half = Party.Half, Apothem = 11.5f, Mouth = 2.4f, Deep = 2.2f, High = 2.6f, PostWide = 0.14f;
	/// <summary>A dash carries a seat KickReach; KickSpeed is a strike of the usual strength, which the marks and sounds measure others by.</summary>
	public const float BallRadius = 0.5f, KickReach = 3.2f, KickSpeed = 17f, KickLift = 4.5f;
	/// <summary>A seat that comes into a ball faster than Strikes (metres a second: a dash, never a walk) strikes it: the ball leaves with Strike of the speed they closed at over the seat's own, no faster than Hardest, and lifts.</summary>
	public const float Strikes = 8.5f, Strike = 0.3f, Hardest = 21f;
	public const float FallSeconds = 1.2f, FallFrom = 16f, CaughtSeconds = 1.8f, DropAfter = 1f, FirstAt = 1.2f;
	/// <summary>A ball in the air falls at Gravity; it comes off the turf with Bounce of its speed, and lies once it comes down slower than Rests; rolling it loses Drag of its speed a second and Scuff metres a second each second; it comes off a board with Board of its speed, off a post or bar with Ping, off the other ball with Clack.</summary>
	public const float Gravity = 18f, Bounce = 0.55f, Rests = 1.2f, Drag = 0.45f, Scuff = 0.7f, Board = 0.7f, Ping = 0.75f, Clack = 0.8f;
	/// <summary>A seat is Tall to a ball; a ball leaves a seat it met with Trap of the speed they closed at over the seat's own, and takes Steer of the seat's speed across; its kicker does not meet it again for Clear seconds; the second ball falls Stagger seconds after the first, and a new ball lands within DropRadius of the middle.</summary>
	public const float Tall = 1.6f, Trap = 0.2f, Steer = 0.35f, Clear = 0.2f, Stagger = 0.9f, DropRadius = 3f, LandsUp = 5f;
	/// <summary>The net: its back, sides and roof push a ball back by Net for each metre it has driven into them and slow it by Damp, and give no further than Give; the mouth draws it Lip inside by Lips a metre; in the net a ball loses Hangs of its speed a second in the air and Settles on the turf.</summary>
	public const float Net = 110f, Damp = 12f, Give = 0.8f, Lip = 0.2f, Lips = 60f, Hangs = 1.2f, Settles = 4f;
	/// <summary>A bounce off the turf, a board or a post is told from these speeds up (metres a second).</summary>
	public const float Thud = 5f, Knock = 3f, Clang = 2f;

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: the kick-off is skipped: both balls lie in the middle from the start.</summary>
	[Property] public bool TestSkip { get; set; }
	/// <summary>For pictures: the first ball lies here from the start (both 0: as the round has it).</summary>
	[Property] public float TestBallX { get; set; }
	[Property] public float TestBallZ { get; set; }
	/// <summary>For pictures: the second ball lies here from the start (both 0: as the round has it).</summary>
	[Property] public float TestBall2X { get; set; }
	[Property] public float TestBall2Z { get; set; }
	/// <summary>For pictures: the first ball starts just in front of this seat's goal, between the seat and its line, rolling at it this fast (-1: none).</summary>
	[Property] public int TestShot { get; set; } = -1;
	[Property] public float TestShotSpeed { get; set; } = 12f;
	/// <summary>For pictures: the second ball lies caught in this seat's net and stays there (-1: none).</summary>
	[Property] public int TestCaught { get; set; } = -1;
	/// <summary>For pictures: seats start with this many points times a number of their own (seat 0..7: 3, 0, 5, 2, 7, 4, 1, 6).</summary>
	[Property] public int TestPoints { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public bool Ended;         // the places have been sent
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Goals;          // balls that have crossed a line this round
	[Local] public int OwnGoals;       // of those, put in by the goal's own seat
	[Local] public int Strays;         // ticks a live ball's middle was outside the pitch
	[Local] public int Stops;          // times a net gave all it gives and stopped the ball dead
	[Local] public float Deepest;      // the furthest a ball has driven into a net (metres)
	[Local] public float Stillest;     // the longest a live ball has lain still (seconds)
	[Buffer( Balls )] public Vector4[] Ball;       // x, z, its middle's height over the turf (metres), Away / Falling / Live / Caught
	[Buffer( Balls )] public Vector4[] BallGo;     // velocity x, z, y (metres a second), how fast it rolls over (radians a second)
	[Buffer( Balls )] public Vector4[] BallIs;     // the last seat to touch it (-1: nobody), Clock its state last changed, Clock it lands (while Falling), the seat whose net holds it (while Caught; -1 otherwise)
	[Buffer( Party.Max )] public int[] Points;     // each seat's points this round, never below nought
	[Buffer( Party.Max )] public Vector4[] Tally;  // goals it scored, goals against it, of those its own, Clock of the last goal for or against it
	[Buffer( Party.Max )] public Vector4[] Foot;   // Clock it last struck a ball, the ball it struck + 1, unused, Clock it last touched a ball
	[Buffer( Party.Max )] public int[] Rank;       // where each seat stands now, 0 the best
	[Buffer( Events )] public Vector4[] Event;     // what happened: x, z, Clock, Kicked .. Touched
	[Buffer( Events )] public Vector4[] EventIs;   // the seat it was about (who kicked, who scored; -1: nobody), the ball, the other seat (whose goal; -1: none), how hard (metres a second)
	[Buffer( Balls )] public float[] Due;          // the round's second at which a ball that is away falls in
	[Buffer( Balls )] public float[] Still;        // seconds a live ball has lain still

	/// <summary>Which eighth of the pitch seat k's goal stands on: opposite seats first.</summary>
	public static int Eighth( int k ) => k == 0 ? 0 : k == 1 ? 4 : k == 2 ? 2 : k == 3 ? 6 : k == 4 ? 1 : k == 5 ? 5 : k == 6 ? 3 : 7;
	/// <summary>The seat whose side an eighth of the pitch is.</summary>
	public static int SideSeat( int eighth ) => eighth == 0 ? 0 : eighth == 1 ? 4 : eighth == 2 ? 2 : eighth == 3 ? 6 : eighth == 4 ? 1 : eighth == 5 ? 5 : eighth == 6 ? 3 : 7;
	/// <summary>The way out of the pitch through seat k's side.</summary>
	public static Vector2 Out( int k ) { float turn = 0.7853982f * Eighth( k ); return new Vector2( sin( turn ), cos( turn ) ); }
	/// <summary>Along seat k's goal line, to the right of who looks out through it.</summary>
	public static Vector2 Along( int k ) { var o = Out( k ); return new Vector2( o.y, -o.x ); }
	/// <summary>The middle of seat k's goal line.</summary>
	public static Vector2 GoalAt( int k ) => Out( k ) * Apothem;
	public static Vector2 SpawnAt( int k ) => Out( k ) * (Apothem - 3f);
	/// <summary>How far a point is inside the pitch's eight sides (metres; negative: outside).</summary>
	public static float Inside( Vector2 p )
	{
		float least = 1e9f;
		for ( int e = 0; e < 8; e++ ) { float turn = 0.7853982f * e; least = min( least, Apothem - dot( p, new Vector2( sin( turn ), cos( turn ) ) ) ); }
		return least;
	}

	/// <summary>The live ball nearest a point within reach (-1: none).</summary>
	public int Near( Vector2 at, float reach )
	{
		int found = -1;
		float least = reach;
		for ( int i = 0; i < Balls; i++ )
		{
			if ( (int)Ball[i].w != Live ) continue;
			float far = length( new Vector2( Ball[i].x, Ball[i].y ) - at );
			if ( far < least ) { least = far; found = i; }
		}
		return found;
	}
	/// <summary>Where the pitch's sides let a body be that wants to be at `to`: inside the eight sides, out of every goal.</summary>
	public Vector2 Kept( Vector2 to, int k )
	{
		var p = to;
		for ( int e = 0; e < 8; e++ )
		{
			float turn = 0.7853982f * e;
			var n = new Vector2( sin( turn ), cos( turn ) );
			float over = dot( p, n ) - (Apothem - Party.Reach);
			if ( over > 0f ) p -= n * over;
		}
		return p;
	}

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static Vector2 Lies( Vector4 ball ) => new Vector2( ball.x, ball.y );

	void Told( int what, Vector2 at, int seat, int ball, int other, float hard, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, ball, other, hard );
	}

	/// <summary>Seat k is the last to have touched a ball; told when it was another before.</summary>
	void Touches( int k, int ball, Vector2 at, float now )
	{
		Foot[k] = new Vector4( Foot[k].x, Foot[k].y, Foot[k].z, now );
		if ( (int)BallIs[ball].x == k ) return;
		BallIs[ball] = new Vector4( k, BallIs[ball].y, BallIs[ball].z, BallIs[ball].w );
		Told( Touched, at, k, ball, -1, 0f, now );
	}

	void Lay( int ball, Vector2 at, Vector2 go )
	{
		Ball[ball] = new Vector4( at.x, at.y, BallRadius, Live );
		BallGo[ball] = new Vector4( go.x, go.y, 0f, length( go ) / BallRadius );
		BallIs[ball] = new Vector4( -1f, 0f, 0f, -1f );
	}

	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Ended = false; EventNext = 0;
		Goals = 0; OwnGoals = 0; Strays = 0; Stops = 0; Deepest = 0f; Stillest = 0f;
		for ( int i = 0; i < Balls; i++ ) { Ball[i] = Vector4.Zero; BallGo[i] = Vector4.Zero; BallIs[i] = new Vector4( -1f, 0f, 0f, -1f ); Due[i] = FirstAt + Stagger * i; Still[i] = 0f; }
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		for ( int k = 0; k < Party.Max; k++ ) { Points[k] = max( TestPoints, 0 ) * ((k * 5 + 3) & 7); Tally[k] = Vector4.Zero; Foot[k] = Vector4.Zero; Rank[k] = k; }
		if ( TestSkip ) { Lay( 0, new Vector2( -1.5f, 0f ), Vector2.Zero ); Lay( 1, new Vector2( 1.5f, 0f ), Vector2.Zero ); }
		if ( TestBallX != 0f || TestBallZ != 0f ) Lay( 0, new Vector2( TestBallX, TestBallZ ), Vector2.Zero );
		if ( TestBall2X != 0f || TestBall2Z != 0f ) Lay( 1, new Vector2( TestBall2X, TestBall2Z ), Vector2.Zero );
		if ( TestShot >= 0 ) Lay( 0, GoalAt( TestShot & 7 ) - Out( TestShot & 7 ) * 1.9f, Out( TestShot & 7 ) * TestShotSpeed );
		if ( TestCaught < 0 ) return;
		var held = GoalAt( TestCaught & 7 ) + Out( TestCaught & 7 ) * (Deep * 0.5f);
		Ball[1] = new Vector4( held.x, held.y, BallRadius, Caught );
		BallGo[1] = Vector4.Zero;
		BallIs[1] = new Vector4( -1f, 0f, 0f, TestCaught & 7 );
	}

	/// <summary>A ball over seat s's line: the seat loses a point, the last other seat to have touched the ball gains one, and the net has it.</summary>
	void Scores( Party party, int ball, int s, Vector2 at, float hard, float now )
	{
		int last = (int)BallIs[ball].x;
		bool own = last == s;
		Goals++;
		Points[s] = max( Points[s] - 1, 0 );
		Tally[s] = new Vector4( Tally[s].x, Tally[s].y + 1f, Tally[s].z + (own ? 1f : 0f), now );
		if ( own ) OwnGoals++;
		if ( !own && last >= 0 ) { Points[last] = Points[last] + 1; Tally[last] = new Vector4( Tally[last].x + 1f, Tally[last].y, Tally[last].z, now ); }
		BallIs[ball] = new Vector4( last, now, 0f, s );
		Told( own ? OwnGoal : Goal, at, last, ball, s, hard, now );
		party.Jolt( party.Bot[s] == 0 || (last >= 0 && party.Bot[last] == 0) ? 0.6f : 0.3f );
	}

	/// <summary>
	/// A live ball, one step of time: it falls, bounces and rolls; a seat it meets pushes it ahead of itself and
	/// steers it; the boards, the posts and the bars turn it back; through a goal's mouth it is over the line.
	/// </summary>
	[Rolled]
	void Rolls( Party party, int i, float h, float now )
	{
		var b = Ball[i]; var g = BallGo[i];
		var p = Lies( b ); var v = new Vector2( g.x, g.y );
		float y = b.z, vy = g.z - Gravity * h, reach = BallRadius + PostWide * 0.5f;
		int scored = -1;
		y += vy * h;
		if ( y < BallRadius )
		{
			y = BallRadius;
			if ( vy < -Thud ) Told( Bounced, p, -1, i, -1, -vy, now );
			vy = vy < -Rests ? -vy * Bounce : 0f;
		}
		float speed = length( v );
		if ( y <= BallRadius + 1e-3f && speed > 1e-4f ) v *= max( speed * exp( -Drag * h ) - Scuff * h, 0f ) / speed;
		p += v * h;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || y > BallRadius + Tall || ((int)Foot[k].y == i + 1 && now - Foot[k].x < Clear) ) continue;
			var at = Flat( party.At[k] );
			var off = p - at;
			float far = length( off );
			if ( far >= BallRadius + Party.Reach ) continue;
			var n = far > 1e-3f ? off / far : new Vector2( sin( party.At[k].w ), cos( party.At[k].w ) );
			p = at + n * (BallRadius + Party.Reach);
			var walks = Flat( party.Go[k] );
			var rel = v - walks;
			float closing = dot( rel, n );
			bool struck = dot( walks, n ) > Strikes && closing < 0f;
			if ( closing < 0f )
			{
				rel -= n * ((1f + (struck ? Strike : Trap)) * closing);
				rel -= (rel - n * dot( rel, n )) * Steer;
				v = walks + rel;
			}
			if ( struck )
			{
				float hard = min( length( v ), Hardest );
				v = v * (hard / max( length( v ), 1e-3f ));
				vy = max( vy, KickLift * hard / KickSpeed );
				Foot[k] = new Vector4( now, i + 1, 0f, Foot[k].w );
				Still[i] = 0f;
				Told( Kicked, p, k, i, -1, hard, now );
				if ( party.Bot[k] == 0 ) party.Jolt( 0.25f );
			}
			Touches( k, i, p, now );
		}
		for ( int e = 0; e < 8; e++ )
		{
			float turn = 0.7853982f * e;
			var n = new Vector2( sin( turn ), cos( turn ) ); var t = new Vector2( n.y, -n.x );
			float d = dot( p, n ) - Apothem, a = dot( p, t );
			if ( d < -BallRadius - PostWide ) continue;
			int s = SideSeat( e );
			bool goal = s < party.Players;
			if ( goal )
			{
				for ( int w = 0; w < 2; w++ )
				{
					float post = w == 0 ? -Mouth : Mouth;
					var off = new Vector2( a - post, d );
					float far = length( off );
					if ( far >= reach || y > High + reach ) continue;
					var m = far > 1e-3f ? off / far : new Vector2( 0f, -1f );
					var way = t * m.x + n * m.y;
					float into = dot( v, way );
					a = post + m.x * reach; d = m.y * reach;
					if ( into >= 0f ) continue;
					v -= way * ((1f + Ping) * into);
					if ( into < -Clang ) Told( Post, n * Apothem + t * post, -1, i, s, -into, now );
				}
				var under = new Vector2( d, y - High );
				float gap = length( under );
				if ( abs( a ) < Mouth && gap < reach )
				{
					var m = gap > 1e-3f ? under / gap : new Vector2( -1f, 0f );
					float into = dot( v, n ) * m.x + vy * m.y;
					d = m.x * reach; y = max( High + m.y * reach, BallRadius );
					if ( into < 0f )
					{
						v -= n * (m.x * (1f + Ping) * into); vy -= m.y * (1f + Ping) * into;
						if ( into < -Clang ) Told( Post, n * Apothem + t * a, -1, i, s, -into, now );
					}
				}
				p = n * (Apothem + d) + t * a;
			}
			if ( goal && abs( a ) < Mouth && y < High ) { if ( d > 0f ) scored = s; continue; }
			if ( d <= -BallRadius ) continue;
			float vn = dot( v, n );
			p -= n * (d + BallRadius);
			if ( vn <= 0f ) continue;
			v -= n * ((1f + Board) * vn);
			if ( vn > Knock ) Told( Bounced, p, -1, i, -1, vn, now );
		}
		Ball[i] = new Vector4( p.x, p.y, y, scored >= 0 ? Caught : Live );
		BallGo[i] = new Vector4( v.x, v.y, vy, length( v ) / BallRadius );
		if ( scored >= 0 ) Scores( party, i, scored, p, length( v ), now );
	}

	/// <summary>
	/// A ball in a net, one step of time: the back, the sides and the roof give under it and push it back, slowing it
	/// hard, so it drives in, is thrown back a little, drops and lies; the mouth draws it in and never lets it out.
	/// </summary>
	void Nets( int i, float h )
	{
		var b = Ball[i]; var g = BallGo[i];
		int s = (int)BallIs[i].w;
		var n = Out( s ); var t = Along( s );
		var p = Lies( b ); var v = new Vector2( g.x, g.y );
		float d = dot( p, n ) - Apothem, a = dot( p, t ), y = b.z, vd = dot( v, n ), va = dot( v, t ), vy = g.z - Gravity * h;
		float back = d + BallRadius - Deep, side = abs( a ) + BallRadius - Mouth, roof = y + BallRadius - High, front = BallRadius + Lip - d, wide = a < 0f ? -1f : 1f;
		Deepest = max( Deepest, max( back, max( side, roof ) ) );
		if ( back > 0f ) vd -= (Net * back + Damp * vd) * h;
		if ( side > 0f ) va -= (Net * side * wide + Damp * va) * h;
		if ( roof > 0f ) vy -= (Net * roof + Damp * vy) * h;
		if ( front > 0f ) vd += (Lips * front - (vd < 0f ? Damp * vd : 0f)) * h;
		float slow = exp( -(y <= BallRadius + 1e-3f ? Settles : Hangs) * h ), room = Give - BallRadius;
		va *= slow; vd *= slow;
		d += vd * h; a += va * h; y += vy * h;
		if ( y < BallRadius ) { y = BallRadius; vy = vy < -Rests ? -vy * 0.3f : 0f; }
		if ( d > Deep + room || abs( a ) > Mouth + room || y > High + room ) Stops++;
		if ( d > Deep + room ) { d = Deep + room; vd = min( vd, 0f ); }
		if ( abs( a ) > Mouth + room ) { a = wide * (Mouth + room); va = 0f; }
		if ( y > High + room ) { y = High + room; vy = min( vy, 0f ); }
		if ( d < 0.02f ) { d = 0.02f; vd = max( vd, 0f ); }
		p = n * (Apothem + d) + t * a; v = n * vd + t * va;
		Ball[i] = new Vector4( p.x, p.y, y, Caught );
		BallGo[i] = new Vector4( v.x, v.y, vy, length( v ) / BallRadius );
	}

	/// <summary>The two balls are solid to each other.</summary>
	void Clacks()
	{
		int first = (int)Ball[0].w, second = (int)Ball[1].w;
		if ( (first != Live && first != Caught) || (second != Live && second != Caught) ) return;
		var off = new Vector3( Ball[1].x - Ball[0].x, Ball[1].z - Ball[0].z, Ball[1].y - Ball[0].y );
		float far = length( off );
		if ( far >= BallRadius * 2f ) return;
		var n = far > 1e-3f ? off / far : new Vector3( 1f, 0f, 0f );
		float lap = (BallRadius * 2f - far) * 0.5f;
		var va = new Vector3( BallGo[0].x, BallGo[0].z, BallGo[0].y ); var vb = new Vector3( BallGo[1].x, BallGo[1].z, BallGo[1].y );
		float closing = max( dot( va - vb, n ), 0f ), kick = (1f + Clack) * closing * 0.5f;
		va -= n * kick; vb += n * kick;
		Ball[0] = new Vector4( Ball[0].x - n.x * lap, Ball[0].y - n.z * lap, max( Ball[0].z - n.y * lap, BallRadius ), first );
		Ball[1] = new Vector4( Ball[1].x + n.x * lap, Ball[1].y + n.z * lap, max( Ball[1].z + n.y * lap, BallRadius ), second );
		BallGo[0] = new Vector4( va.x, va.z, va.y, BallGo[0].w ); BallGo[1] = new Vector4( vb.x, vb.z, vb.y, BallGo[1].w );
	}

	/// <summary>Where a new ball comes down: of a few places near the middle, the one clearest of the seats and the other ball.</summary>
	[Rolled]
	Vector2 Spot( Party party, int ball )
	{
		var best = Vector2.Zero;
		float most = -1f;
		for ( int c = 0; c < 6; c++ )
		{
			uint hash = Random.Hash( (uint)(party.Frames + ball * 31 + c * 977), (uint)(Round * 131 + party.Luck) );
			float turn = 6.2831853f * Random.Float( hash ), room = 1e9f;
			var at = new Vector2( sin( turn ), cos( turn ) ) * (DropRadius * sqrt( Random.Float( hash + 1u ) ));
			for ( int k = 0; k < party.Players; k++ ) if ( party.State[k] == Party.Alive ) room = min( room, length( Flat( party.At[k] ) - at ) );
			if ( (int)Ball[1 - ball].w != Away ) room = min( room, length( Lies( Ball[1 - ball] ) - at ) );
			if ( room > most ) { most = room; best = at; }
		}
		return best;
	}

	/// <summary>The balls that are not in play: one a net has had long enough goes away, one that is away falls in when its second comes, one in the air comes down and lands live.</summary>
	[Rolled]
	void Turns( Party party, float now, float dt )
	{
		for ( int i = 0; i < Balls; i++ )
		{
			var b = Ball[i];
			int state = (int)b.w;
			if ( state == Caught && now - BallIs[i].y >= CaughtSeconds && !(i == 1 && TestCaught >= 0 && BallIs[i].y <= 0f) )
			{
				Ball[i] = new Vector4( b.x, b.y, b.z, Away ); BallGo[i] = Vector4.Zero;
				BallIs[i] = new Vector4( BallIs[i].x, now, 0f, -1f );
				Due[i] = Elapsed + DropAfter;
			}
			else if ( state == Away && Elapsed >= Due[i] )
			{
				var at = Spot( party, i );
				Ball[i] = new Vector4( at.x, at.y, BallRadius + FallFrom, Falling ); BallGo[i] = Vector4.Zero;
				BallIs[i] = new Vector4( -1f, now, now + FallSeconds, -1f );
			}
			else if ( state == Falling )
			{
				float left = BallIs[i].z - now, u = clamp( 1f - left / FallSeconds, 0f, 1f );
				if ( left > 0f ) { Ball[i] = new Vector4( b.x, b.y, BallRadius + FallFrom * (1f - u * u), Falling ); BallGo[i] = new Vector4( 0f, 0f, -2f * FallFrom * u / FallSeconds, 0f ); continue; }
				Ball[i] = new Vector4( b.x, b.y, BallRadius, Live ); BallGo[i] = new Vector4( 0f, 0f, LandsUp, 0f );
				BallIs[i] = new Vector4( -1f, now, BallIs[i].z, -1f );
				Still[i] = 0f;
				Told( Landed, Lies( b ), -1, i, -1, 2f * FallFrom / FallSeconds, now );
			}
			else if ( state == Live )
			{
				Still[i] = length( new Vector3( BallGo[i].x, BallGo[i].y, BallGo[i].z ) ) < 0.3f ? Still[i] + dt : 0f;
				Stillest = max( Stillest, Still[i] );
				if ( Inside( Lies( Ball[i] ) ) < -0.02f ) Strays++;
			}
		}
	}

	/// <summary>Where each seat stands: most points first, of equals the one with fewer goals against, then the one whose last goal was earlier.</summary>
	[Rolled]
	void Ranked( Party party )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k ) continue;
				bool level = Points[j] == Points[k] && Tally[j].y == Tally[k].y;
				if ( Points[j] > Points[k] || (Points[j] == Points[k] && Tally[j].y < Tally[k].y) || (level && (Tally[j].w < Tally[k].w || (Tally[j].w == Tally[k].w && j < k))) ) ahead++;
			}
			Rank[k] = k < party.Players ? ahead : k;
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Soccer;
		bool coming = party.Floor == Party.Soccer - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool playing = party.Phase == Party.Play && !Ended;
		if ( party.Phase == Party.Play ) Elapsed = party.Since + TestElapsed;
		party.Bounds( new Vector4( 0f, 0f, Apothem - 1f, 0f ), Vector4.Zero );
		if ( playing )
		{
			int steps = clamp( (int)ceil( dt / 0.0085f ), 1, 6 );
			float h = dt / steps;
			for ( int s = 0; s < steps; s++ )
			{
				for ( int i = 0; i < Balls; i++ )
				{
					if ( (int)Ball[i].w == Live ) Rolls( party, i, h, now );
					if ( (int)Ball[i].w == Caught ) Nets( i, h );
				}
				Clacks();
			}
			Turns( party, now, dt );
		}
		Ranked( party );
		if ( !playing || max( party.RoundSeconds - Elapsed, 0f ) >= 0.12f ) return;
		Ended = true;
		for ( int k = 0; k < party.Players; k++ ) party.Placed( k, Rank[k] + 1 );
		party.Finish();
	}
}
