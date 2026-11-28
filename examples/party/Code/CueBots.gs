using static Sandbox.Gpu.Glsl;

/// <summary>
/// The table's bots. Each seat has a skill and a temper from a hash of its seat and the round's luck.
/// A seat that has all but stopped thinks for a moment (shorter for a good seat) and then picks a shot as a pool
/// player does. For every rival and every ball of the table, and every pocket, it finds the way into the pocket that
/// leaves the most room for error, the ghost ball a ball's width behind the target on that way, and its own way to
/// the ghost ball. A shot is worth how surely this seat makes it (how thin the cut, how far, how wide the pocket,
/// whether the target rolls or is about to shoot) times what the target is worth (a rival on its last life and one
/// that struck it more, a ball of the table little), less the risk of following the target in or rolling in on a
/// miss. No ball may lie on the way; a rival still spared when the shot would arrive is left alone. It draws for
/// the speed that gets the target to the pocket and a little more, a mean seat much more.
/// Better seats also see the target going in off a cushion, their own ball off a cushion first, and a ball of the
/// table driven into a rival. Poor seats aim wide, misjudge the draw and overhit, and see less of the risk.
/// Defence: a seat that lies near a pocket's growing mouth, or where a rival has a straight shot at it, taps itself
/// to the safest spot it can roll to, if no shot is worth more; one that sees a ball coming fast on a line that
/// would knock it into a pocket shoots out of the line when there is time.
/// A seat that finds nothing worth a shot waits, less picky the longer it waits, and in the end shoots at the
/// nearest rival. It turns to its aim first, holds the action for as long as the draw needs, laying the aim fine
/// in the slow turn of the draw, and lets go when it faces the aim; what is left of its own roll is taken out of the shot by a good seat.
/// OnUpdate keeps the round's ledger (every shot, pot and seat gone, when each seat lost its lives) and tells Party
/// (Party.Will).
/// </summary>
[Title( "Cue Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 40 )]
public sealed class CueBots : GpuComponent
{
	public const int Max = Party.Max, Things = Party.Max + Cue.Balls, Logs = 192;
	public const int Pot = 1, Banks = 2, Kick = 3, Combination = 4, Safety = 5, Dodge = 6, Bump = 7;
	/// <summary>Party lets a sliding seat go no faster than this, so no shot leaves faster; and how fast Party turns a seat (radians a second), and while it holds the action.</summary>
	const float Fastest = 26f, Turns = 3.6f, TurnsHeld = 1.6f;
	/// <summary>How wide a poor and a good seat aim (radians), how far off their draw is, how much a poor seat overhits, how long each thinks before a shot (seconds), and how slow each lets itself get before it thinks (metres a second).</summary>
	const float AimPoor = 0.11f, AimGood = 0.012f, PowerPoor = 0.3f, PowerGood = 0.04f, OverPoor = 0.25f, ReactPoor = 0.7f, ReactGood = 0.2f, WaitPoor = 3.3f, WaitGood = 1.6f;
	/// <summary>How able a seat must be (0 the worst, 1 the best) to see a bank, a kick off a cushion, a combination, to defend and to dodge; the least any seat sees of a shot's risk.</summary>
	const float BanksOver = 0.45f, KicksOver = 0.6f, CombosOver = 0.7f, DefendsOver = 0.25f, DodgesOver = 0.3f, AwareLeast = 0.15f;
	/// <summary>How much harder than needed a shot is drawn, how much more by a mean seat, how fast the target should still roll at the pocket; what a ball of the table, a rival's last life and a grudge are worth; what a scratch costs; what a safer spot is worth, what the peril of the spot a shot leaves the seat on costs, and what the life a pot gives back is worth to a seat that has lost one.</summary>
	const float Margin = 0.12f, MeanMargin = 0.3f, Arrive = 1.5f, BallWorth = 0.1f, LastLifeWorth = 0.35f, GrudgeWorth = 0.2f, ScratchCost = 0.9f, SafeWorth = 0.7f, StayWorth = 0.5f, LifeBackWorth = 0.4f;
	/// <summary>The least a shot must be worth at first and in the end, how long a seat waits for a better one (seconds), the thinnest cut it tries (its cosine), and in a combination.</summary>
	const float Picky = 0.3f, PickyLeast = 0.03f, Patience = 2.2f, Cut = 0.35f, ComboCut = 0.5f;
	/// <summary>How fast a ball must come to be dodged, how far ahead it is seen (seconds), how long before it faces its aim a seat starts to draw, how far ahead a pocket's growth is feared (seconds), how near a mouth is feared (metres), and how long the turn and the first of the draw take (seconds).</summary>
	const float DodgeFast = 5f, DodgeAhead = 1.3f, HoldWithin = 0.05f, PerilAhead = 5f, PerilRoom = 2.5f, Hold = 0.3f;

	/// <summary>For pictures: every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: every bot is this mean (0 draws just enough, 1 much harder; below 0: each seat its own).</summary>
	[Property] public float TestMean { get; set; } = -1f;
	/// <summary>For pictures: added to the round's luck, for another table of bots.</summary>
	[Property] public int TestLuck { get; set; }

	[Local] public int Round;
	[Local] public float Length;               // the round's second its last seat but one went out (0: not yet)
	[Local] public int Seen;                   // the table's events read so far
	[Local] public int Logged;                 // shots, pots, lost draws and seats gone written to Log (the first Logs of them)
	[Local] public int Lost;                   // draws lost this round
	[Buffer( Max )] public Vector4[] Mind;     // the shot it means: the angle it turns to now, how far it draws 0..1, what it is (Pot .. Bump; 0: none), the speed it wants (metres a second)
	[Buffer( Max )] public Vector4[] Look;     // the spot on the table it aims at (x, z), how far off its aim is (radians), unused
	[Buffer( Max )] public Vector4[] Aim;      // the ball it means (seats 0.., the table's balls Party.Max..; -1: none), the pocket (-1: none), what the shot is worth, Clock it let go
	[Buffer( Max )] public Vector4[] Grip;     // 0: it waits, 2: it turns to its aim, 3: it holds the action; Clock since it could shoot (0: it cannot), Clock it thinks next, Clock it began to hold
	[Buffer( Max )] public Vector4[] Traits;   // its skill, how mean it is, how wide it aims (radians), how long it thinks (seconds)
	[Buffer( Max )] public Vector4[] Fate;     // the round's second it lost its first life, its second, its third (0: not yet), the second it went out (0: still in)
	[Buffer( Logs )] public Vector4[] Log;     // the round's second, Cue.Shot / Sunk / Gone / Potted / Lost, the seat (-1: none), the pocket or the table's ball (-1: none)
	[Buffer( Logs )] public Vector4[] LogIs;   // the other seat (-1: nobody), how much (a shot's draw, lives left), where (x, z)

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static Vector2 Way( float turn ) => new Vector2( sin( turn ), cos( turn ) );
	static float Apart( float from, float to ) { float d = to - from; return d - 6.2831855f * floor( (d + 3.1415927f) / 6.2831855f ); }
	uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 193 + 71), (uint)(luck + TestLuck) );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float MeanOf( uint h ) => TestMean >= 0f ? clamp( TestMean, 0f, 1f ) : Random.Float( h + 1u );
	/// <summary>How far a ball rolls while it slows from v0 to v1.</summary>
	static float Runs( float v0, float v1 ) => (v0 - v1) / Cue.Drag - Cue.Rubs / (Cue.Drag * Cue.Drag) * log( (Cue.Drag * v0 + Cue.Rubs) / (Cue.Drag * v1 + Cue.Rubs) );
	/// <summary>The speed a ball must leave at to still roll at v1 after a span.</summary>
	[Rolled]
	static float Needs( float span, float v1 )
	{
		float v = v1 + span * Cue.Drag + 2.2f * Cue.Rubs / Cue.Drag;
		for ( int i = 0; i < 5; i++ ) v = max( v - (Runs( v, v1 ) - span) * (Cue.Drag * v + Cue.Rubs) / max( v, 0.1f ), v1 );
		return v;
	}
	/// <summary>How far a ball at v rolls in t seconds.</summary>
	static float Travels( float v, float t )
	{
		float s = min( t, log( (Cue.Drag * v + Cue.Rubs) / Cue.Rubs ) / Cue.Drag );
		return (v + Cue.Rubs / Cue.Drag) * (1f - exp( -Cue.Drag * s )) / Cue.Drag - Cue.Rubs / Cue.Drag * s;
	}
	/// <summary>How surely an aim that is off by one spread stays within x spreads.</summary>
	static float Sure( float x ) => 1f - exp( -x * (0.75f + 0.35f * x) );

	/// <summary>How far along a way a ball from a spot is potted in pocket p (-1: it is not), the pockets being `pocket` in radius.</summary>
	static float Sinks( Vector2 from, Vector2 way, int p, float pocket )
	{
		float wide = Cue.Wide - Cue.Ball, deep = Cue.Deep - Cue.Ball, cap = pocket - Cue.Lip;
		var c = Cue.PocketAt( p ); var r = from - c;
		float b = dot( r, way ), cc = dot( r, r ) - cap * cap;
		if ( cc <= 0f ) return 0f;
		float disc = b * b - cc;
		if ( b >= 0f || disc < 0f ) return -1f;
		float t = -b - sqrt( disc );
		float tx = way.x > 1e-5f ? (wide - from.x) / way.x : way.x < -1e-5f ? (-wide - from.x) / way.x : 1e6f, tz = way.y > 1e-5f ? (deep - from.y) / way.y : way.y < -1e-5f ? (-deep - from.y) / way.y : 1e6f;
		float te = max( min( tx, tz ), 0f );
		if ( t <= te ) return t;
		return length( from + way * te - c ) < pocket + Cue.Mouth ? t : -1f;
	}
	[Rolled]
	static bool SinksAny( Vector2 from, Vector2 way, float span, float pocket )
	{
		bool some = false;
		for ( int p = 0; p < Cue.Pockets; p++ ) { float t = Sinks( from, way, p, pocket ); if ( t >= 0f && t < span ) some = true; }
		return some;
	}
	[Rolled]
	static bool Mouthed( Vector2 at, float within )
	{
		bool some = false;
		for ( int p = 0; p < Cue.Pockets; p++ ) if ( length( at - Cue.PocketAt( p ) ) < within ) some = true;
		return some;
	}
	/// <summary>The cushion a ball from a spot along a way meets first: how far, which (0: right, 1: left, 2: near, 3: far side).</summary>
	static Vector2 WallAt( Vector2 from, Vector2 way )
	{
		float wide = Cue.Wide - Cue.Ball, deep = Cue.Deep - Cue.Ball;
		float tx = way.x > 1e-5f ? (wide - from.x) / way.x : way.x < -1e-5f ? (-wide - from.x) / way.x : 1e6f, tz = way.y > 1e-5f ? (deep - from.y) / way.y : way.y < -1e-5f ? (-deep - from.y) / way.y : 1e6f;
		return tx < tz ? new Vector2( max( tx, 0f ), way.x > 0f ? 0f : 1f ) : new Vector2( max( tz, 0f ), way.y > 0f ? 2f : 3f );
	}
	static Vector2 OffWall( Vector2 way, int wall ) => wall < 2 ? new Vector2( -way.x * Cue.Cushion, way.y ) : new Vector2( way.x, -way.y * Cue.Cushion );
	/// <summary>The spot to aim at so that a ball comes to `at` off a cushion.</summary>
	static Vector2 Mirrored( Vector2 at, int wall )
	{
		float wide = Cue.Wide - Cue.Ball, deep = Cue.Deep - Cue.Ball;
		return wall == 0 ? new Vector2( wide + (wide - at.x) / Cue.Cushion, at.y ) : wall == 1 ? new Vector2( -wide - (at.x + wide) / Cue.Cushion, at.y ) : wall == 2 ? new Vector2( at.x, deep + (deep - at.y) / Cue.Cushion ) : new Vector2( at.x, -deep - (at.y + deep) / Cue.Cushion );
	}
	static bool SameSide( int p, int wall ) { var c = Cue.PocketAt( p ); return wall == 0 ? c.x > 0f : wall == 1 ? c.x < 0f : wall == 2 ? c.y > 0f : c.y < 0f; }
	/// <summary>A ball from a spot along an angle, off a cushion (-1: none), into pocket p: how far to the cushion (or to the pocket), how far after it, what the cushion leaves of its speed, the angle it leaves the cushion at. x below 0: it is not potted.</summary>
	static Vector4 Path( Vector2 from, float turn, int p, int wall, float pocket )
	{
		var way = Way( turn );
		if ( wall < 0 ) return new Vector4( Sinks( from, way, p, pocket ), 0f, 1f, turn );
		var met = WallAt( from, way );
		if ( (int)met.y != wall ) return new Vector4( -1f, 0f, 1f, turn );
		var hit = from + way * met.x;
		if ( Mouthed( hit, pocket + Cue.Mouth ) ) return new Vector4( -1f, 0f, 1f, turn );
		var off = OffWall( way, wall );
		float keeps = length( off );
		var leaves = off / keeps;
		float t2 = Sinks( hit, leaves, p, pocket );
		return t2 < 0f ? new Vector4( -1f, 0f, 1f, turn ) : new Vector4( met.x, t2, keeps, atan( leaves.x, leaves.y ) );
	}
	/// <summary>The angle that pots a ball from a spot in pocket p (off a cushion or not) with the most room for error, and that room (radians to either side; below 0: none).</summary>
	[Rolled]
	static Vector2 Lane( Vector2 from, int p, int wall, float pocket )
	{
		var c = Cue.PocketAt( p );
		if ( wall >= 0 ) c = Mirrored( c, wall );
		var to = c - from;
		float mid = atan( to.x, to.y ), open = asin( min( (pocket - Cue.Lip) / max( length( to ), 0.01f ), 1f ) ) * 0.95f, sum = 0f;
		int n = 0;
		for ( int i = 0; i < 7; i++ )
		{
			float a = mid + open * (i - 3) / 3f;
			if ( Path( from, a, p, wall, pocket ).x >= 0f ) { sum += a; n++; }
		}
		return n == 0 ? new Vector2( mid, -1f ) : new Vector2( sum / n, open * n / 7f );
	}

	/// <summary>Whether thing o (seats first, then the table's balls) is a ball on the table other than seat k's own.</summary>
	static bool On( Party party, Cue cue, int o, int k ) => o < Max ? o < party.Players && o != k && party.State[o] == Party.Alive && cue.Life[o].z <= 0f : cue.OrbIs[o - Max].x > 0.5f;
	static Vector2 Where( Party party, Cue cue, int o ) => o < Max ? Flat( party.At[o] ) : new Vector2( cue.Orb[o - Max].x, cue.Orb[o - Max].y );
	static Vector2 Going( Party party, Cue cue, int o ) => o < Max ? Flat( party.Go[o] ) : new Vector2( cue.Orb[o - Max].z, cue.Orb[o - Max].w );
	/// <summary>Whether no ball but seat k's own and the two named lies on the way between two spots.</summary>
	[Rolled]
	static bool Clear( Party party, Cue cue, Vector2 a, Vector2 b, int k, int skipA, int skipB )
	{
		var seg = b - a;
		float l2 = max( dot( seg, seg ), 1e-6f );
		bool free = true;
		for ( int o = 0; o < Things; o++ )
		{
			if ( !free || o == skipA || o == skipB || !On( party, cue, o, k ) ) continue;
			var q = Where( party, cue, o );
			float t = clamp( dot( q - a, seg ) / l2, 0f, 1f );
			if ( length( a + seg * t - q ) < Cue.Ball * 1.96f ) free = false;
		}
		return free;
	}
	/// <summary>Seat k's ball from a spot to a spot, off a cushion or not: how far to the cushion (or all the way), how far after it, what the cushion leaves of its speed, the angle to shoot at. x below 0: no way.</summary>
	static Vector4 Reach( Party party, Cue cue, Vector2 from, Vector2 to, int wall, int k, int skipA, float pocket )
	{
		if ( wall < 0 ) return Clear( party, cue, from, to, k, skipA, -1 ) ? new Vector4( length( to - from ), 0f, 1f, atan( to.x - from.x, to.y - from.y ) ) : new Vector4( -1f, 0f, 1f, 0f );
		var m = Mirrored( to, wall );
		float turn = atan( m.x - from.x, m.y - from.y );
		var way = Way( turn ); var met = WallAt( from, way );
		if ( (int)met.y != wall ) return new Vector4( -1f, 0f, 1f, 0f );
		var hit = from + way * met.x;
		if ( Mouthed( hit, pocket + Cue.Mouth ) || !Clear( party, cue, from, hit, k, skipA, -1 ) || !Clear( party, cue, hit, to, k, skipA, -1 ) ) return new Vector4( -1f, 0f, 1f, 0f );
		return new Vector4( met.x, length( to - hit ), length( OffWall( way, wall ) ), turn );
	}
	/// <summary>Where seat k's ball shot from a spot at an angle and a speed comes to rest (x, z), and 1 if it is potted on the way, 2 if it meets a ball before the first cushion.</summary>
	[Rolled]
	static Vector3 Lands( Party party, Cue cue, Vector2 from, float turn, float v, int k, float pocket )
	{
		var at = from; var way = Way( turn );
		float left = Runs( v, 0f ), speed = v;
		float spoilt = 0f;
		for ( int leg = 0; leg < 3; leg++ )
		{
			if ( left <= 0f || spoilt > 0.5f ) continue;
			var met = WallAt( at, way );
			float run = min( met.x, left );
			if ( SinksAny( at, way, run + 0.3f, pocket ) ) { spoilt = 1f; continue; }
			if ( leg == 0 && !Clear( party, cue, at, at + way * run, k, -1, -1 ) ) { spoilt = 2f; continue; }
			at += way * run;
			if ( left <= met.x ) { left = 0f; continue; }
			float lo = 0f, hi = speed;
			for ( int i = 0; i < 10; i++ ) { float mid = (lo + hi) * 0.5f; if ( Runs( speed, mid ) > met.x ) lo = mid; else hi = mid; }
			var off = OffWall( way, (int)met.y );
			float keeps = length( off );
			way = off / keeps; speed = lo * keeps; left = Runs( speed, 0f );
		}
		return new Vector3( at.x, at.y, spoilt );
	}
	/// <summary>How bad a spot is for seat k to lie on, 0..1: in or near a pocket's growing mouth, or potted by a rival with a straight shot.</summary>
	[Rolled]
	static float Peril( Party party, Cue cue, Vector2 at, int k )
	{
		float worst = 0f, cap = Cue.PocketAfter( cue.Elapsed + PerilAhead ) - Cue.Lip;
		for ( int p = 0; p < Cue.Pockets; p++ )
		{
			var to = Cue.PocketAt( p ) - at;
			float d = max( length( to ), 0.01f );
			worst = max( worst, clamp( 1f - (d - cap) / PerilRoom, 0f, 1f ) );
			var u = to / d;
			if ( Sinks( at, u, p, cue.Pocket ) < 0f ) continue;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive || cue.Life[j].z > 0f ) continue;
				var from = at - u * (Cue.Ball * 2f) - Flat( party.At[j] );
				float d1 = max( length( from ), 0.01f ), straight = dot( from, u ) / d1;
				if ( straight > 0.5f ) worst = max( worst, 0.7f * straight * straight * clamp( 1f - (d1 + d) / 24f, 0f, 1f ) );
			}
		}
		return worst;
	}

	/// <summary>The shot seat k takes now: the angle, the speed it wants, what it is (Pot .. Bump; 0: it waits), what it is worth. The ball it means and the pocket go to Aim, the spot it aims at to Look.</summary>
	[Rolled]
	Vector4 Decide( Party party, Cue cue, int k, uint h, float able, float mean, float waited, float now )
	{
		float pocket = cue.Pocket, wide = Cue.Wide - Cue.Ball, deep = Cue.Deep - Cue.Ball, twice = Cue.Ball * 2f, fastest = min( Cue.ShotMost, Fastest ), share = 0.5f * (1f + Cue.Bounce);
		float sigma = mix( AimPoor, AimGood, able ), aware = max( able, AwareLeast ), defends = able > DefendsOver ? able : 0f;
		bool banks = able > BanksOver, kicks = able > KicksOver, combos = able > CombosOver;
		var me = Flat( party.At[k] ); var roll = Flat( party.Go[k] );
		float pace = length( roll ), drift = pace > 0.05f ? Travels( pace, Hold ) * able / pace : 0f;
		var from = new Vector2( clamp( me.x + roll.x * drift, -wide, wide ), clamp( me.y + roll.y * drift, -deep, deep ) );
		int course = (int)cue.Tally[k].x * 131 + (int)(now * 4f);
		float bestWorth = -1e9f, bestTurn = 0f, bestSpeed = 0f, nearFar = 1e9f;
		int bestKind = 0, bestBall = -1, bestPocket = -1, nearest = -1;
		var bestAt = me; var safeAt = me;
		for ( int t = 0; t < Things; t++ )
		{
			if ( !On( party, cue, t, k ) ) continue;
			bool seat = t < Max;
			int rival = min( t, Max - 1 );
			var t0 = Where( party, cue, t ); var theirs = Going( party, cue, t );
			float sp = length( theirs ), d0 = length( t0 - me );
			if ( seat && d0 < nearFar ) { nearFar = d0; nearest = t; }
			float worth = seat ? 1f + (cue.Life[rival].x <= 1f ? LastLifeWorth : 0f) + ((int)cue.Hurt[k].x == t + 1 && now - cue.Hurt[k].y < 8f ? GrudgeWorth : 0f) + (cue.Life[k].x < Cue.LivesFor( party.Players ) ? LifeBackWorth : 0f) : BallWorth;
			float rolls = sp > 0.05f ? Travels( sp, d0 / 12f + Hold + 0.15f ) : 0f;
			var mark = sp > 0.05f ? new Vector2( clamp( t0.x + theirs.x / sp * rolls * able, -wide, wide ), clamp( t0.y + theirs.y / sp * rolls * able, -deep, deep ) ) : t0;
			float steady = exp( -rolls * (1.3f - able) * 0.9f );
			if ( seat && cue.Hand[rival].y > 0f ) steady *= mix( 1f, 0.6f, able );
			for ( int p = 0; p < Cue.Pockets; p++ )
				for ( int wT = -1; wT < 4; wT++ )
				{
					if ( wT >= 0 && (!banks || SameSide( p, wT )) ) continue;
					var lane = Lane( mark, p, wT, pocket );
					if ( lane.y <= 0f ) continue;
					var path = Path( mark, lane.x, p, wT, pocket );
					if ( path.x < 0f ) continue;
					var u = Way( lane.x ); var ghost = mark - u * twice;
					if ( abs( ghost.x ) > wide + 0.01f || abs( ghost.y ) > deep + 0.01f ) continue;
					var bend = mark + u * path.x;
					if ( !Clear( party, cue, mark, bend, k, t, -1 ) || (wT >= 0 && !Clear( party, cue, bend, bend + Way( path.w ) * path.y, k, t, -1 )) ) continue;
					float vT = wT < 0 ? Needs( path.x, Arrive ) : Needs( path.x, Needs( path.y, Arrive ) / path.z ), tT = (path.x + path.y) / (0.5f * (vT + Arrive));
					for ( int wS = -1; wS < 4; wS++ )
					{
						if ( wS >= 0 && (!kicks || wT >= 0) ) continue;
						var reach = Reach( party, cue, from, ghost, wS, k, t, pocket );
						if ( reach.x < 0f ) continue;
						var inc = Way( reach.w );
						if ( wS >= 0 ) { var off = OffWall( inc, wS ); inc = off / length( off ); }
						float straight = dot( inc, u );
						if ( straight < Cut ) continue;
						float vc = vT / (share * straight), v0 = wS < 0 ? Needs( reach.x, vc ) : Needs( reach.x, Needs( reach.y, vc ) / reach.z );
						if ( v0 > fastest * 1.04f ) continue;
						float whole = reach.x + reach.y, eta = Hold + whole / (0.5f * (v0 + vc)) + tT;
						if ( seat && (now + eta < cue.Life[rival].y || cue.Elapsed + eta < Cue.Opens) ) continue;
						float room = lane.y * twice * straight / max( whole, 0.3f ) * (wS >= 0 ? 0.6f : 1f) * (wT >= 0 ? 0.8f : 1f), made = Sure( room / sigma ) * steady;
						float v = clamp( v0 * (1f + Margin + mean * MeanMargin), Cue.ShotLeast, fastest );
						if ( made * worth <= bestWorth ) continue;
						float thin = sqrt( max( 1f - straight * straight, 0f ) ), open = now + eta >= cue.Life[k].y && cue.Elapsed + eta >= Cue.Opens ? 1f : 0f, cost = 0f;
						var stays = ghost;
						if ( thin > 0.05f )
						{
							var glance = inc - u * straight;
							var on = Lands( party, cue, ghost, atan( glance.x, glance.y ), vc * v / v0 * thin * 1.1f, k, pocket );
							if ( (int)on.z == 1 ) cost += ScratchCost; else stays = new Vector2( on.x, on.y );
						}
						if ( wS < 0 && SinksAny( from, inc, Runs( v, 0f ), pocket ) ) cost += ScratchCost * (1f - Sure( asin( min( twice / max( whole, twice ), 1f ) ) / sigma ));
						float value = made * worth - cost * aware * open - Peril( party, cue, stays, k ) * StayWorth * defends;
						if ( value > bestWorth ) { bestWorth = value; bestTurn = reach.w; bestSpeed = v; bestKind = wS >= 0 ? Kick : wT >= 0 ? Banks : Pot; bestBall = t; bestPocket = p; bestAt = wS >= 0 ? Mirrored( ghost, wS ) : ghost; }
					}
					if ( !combos || !seat || wT >= 0 ) continue;
					for ( int b = Max; b < Things; b++ )
					{
						if ( !On( party, cue, b, k ) || length( Going( party, cue, b ) ) > 1f ) continue;
						var orb = Where( party, cue, b );
						float dB = max( length( ghost - orb ), 0.01f );
						var uB = (ghost - orb) / dB;
						float second = dot( uB, u );
						if ( second < ComboCut ) continue;
						var behind = orb - uB * twice;
						if ( abs( behind.x ) > wide + 0.01f || abs( behind.y ) > deep + 0.01f ) continue;
						float d1 = max( length( behind - from ), 0.01f );
						var s = (behind - from) / d1;
						float first = dot( s, uB );
						if ( first < ComboCut || !Clear( party, cue, from, behind, k, b, -1 ) || !Clear( party, cue, orb, ghost, k, b, t ) ) continue;
						float vB = Needs( dB, vT / (share * second) ), vc = vB / (share * first), v0 = Needs( d1, vc );
						if ( v0 > fastest * 1.04f ) continue;
						float eta = Hold + d1 / (0.5f * (v0 + vc)) + dB / (0.5f * (vB + vT)) + tT;
						if ( now + eta < cue.Life[rival].y || cue.Elapsed + eta < Cue.Opens ) continue;
						float room = lane.y * (twice * second / dB) * (twice * first / d1), made = Sure( room / sigma ) * steady;
						if ( made * worth <= bestWorth ) continue;
						float v = clamp( v0 * (1f + Margin + mean * MeanMargin), Cue.ShotLeast, fastest ), thin = sqrt( max( 1f - first * first, 0f ) ), open = now + eta >= cue.Life[k].y ? 1f : 0f, cost = 0f;
						var stays = behind;
						if ( thin > 0.05f )
						{
							var glance = s - uB * first;
							var on = Lands( party, cue, behind, atan( glance.x, glance.y ), vc * v / v0 * thin * 1.1f, k, pocket );
							if ( (int)on.z == 1 ) cost += ScratchCost; else stays = new Vector2( on.x, on.y );
						}
						float value = made * worth - cost * aware * open - Peril( party, cue, stays, k ) * StayWorth * defends;
						if ( value > bestWorth ) { bestWorth = value; bestTurn = atan( s.x, s.y ); bestSpeed = v; bestKind = Combination; bestBall = t; bestPocket = p; bestAt = behind; }
					}
				}
		}
		float safeWorth = -1e9f, safeTurn = 0f, safeSpeed = 0f;
		if ( defends > 0f || (bestKind == 0 && waited > Patience) )
		{
			float here = Peril( party, cue, me, k ), spin = Random.Float( Random.Hash( h + 11u, (uint)course ) ) * 6.2831855f;
			for ( int i = 0; i < 12; i++ )
				for ( int j = 0; j < 2; j++ )
				{
					float turn = spin + i * 6.2831855f / 12f, v = j == 0 ? Cue.ShotLeast : mix( Cue.ShotLeast, fastest, 0.4f );
					var lands = Lands( party, cue, from, turn, v, k, pocket );
					if ( lands.z > 0.5f ) continue;
					float value = (here - Peril( party, cue, new Vector2( lands.x, lands.y ), k )) * SafeWorth;
					if ( value > safeWorth ) { safeWorth = value; safeTurn = turn; safeSpeed = v; safeAt = from + Way( turn ) * 50f; }
				}
		}
		float picky = mix( Picky, PickyLeast, clamp( waited / (Patience * (1.3f - 0.6f * mean)), 0f, 1f ) );
		bool safe = safeWorth > -1e8f, shot = bestKind != 0;
		var safely = new Vector4( safeTurn, safeSpeed, Safety, safeWorth );
		var shoots = new Vector4( bestTurn, bestSpeed, bestKind, bestWorth );
		var waits = Vector4.Zero;
		var pick = waits; var spot = bestAt;
		if ( safe && defends > 0f && safeWorth * defends > max( bestWorth, 0.12f ) ) { pick = safely; spot = safeAt; }
		else if ( shot && bestWorth >= picky ) pick = shoots;
		else if ( waited < Patience ) pick = waits;
		else if ( shot && bestWorth > 0f ) pick = shoots;
		else if ( safe && safeWorth > 0.05f ) { pick = safely; spot = safeAt; }
		else if ( nearest >= 0 && waited > Patience * 1.5f )
		{
			spot = Flat( party.At[max( nearest, 0 )] );
			pick = new Vector4( atan( spot.x - me.x, spot.y - me.y ), mix( Cue.ShotLeast, fastest, 0.4f ), Bump, 0f );
			bestBall = nearest; bestPocket = -1;
		}
		bool means = (int)pick.z != Safety && (int)pick.z != 0;
		Aim[k] = new Vector4( means ? bestBall : -1f, means ? bestPocket : -1f, pick.w, Aim[k].w );
		Look[k] = new Vector4( spot.x, spot.y, 0f, 0f );
		return pick;
	}

	[Rolled]
	Vector4 Think( Party party, Cue cue, int k, float now, float dt )
	{
		uint h = Seed( k, party.Luck );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f, mean = MeanOf( h );
		float sigma = mix( AimPoor, AimGood, able ), react = mix( ReactPoor, ReactGood, able ), dodges = able > DodgesOver ? able : 0f;
		Traits[k] = new Vector4( skill, mean, sigma, react );
		var me = Flat( party.At[k] ); var roll = Flat( party.Go[k] ); var hand = cue.Hand[k]; var grip = Grip[k]; var mind = Mind[k];
		float fast = length( roll ), facing = party.At[k].w;
		if ( party.Stunned[k] > 0f || cue.Life[k].z > 0f ) { Grip[k] = Vector4.Zero; return Vector4.Zero; }
		var look = Look[k];
		var sights = Way( atan( look.x - me.x, look.y - me.y ) + look.z ) * mind.w - roll * (able * 0.7f);
		if ( grip.x > 1.5f ) mind.x = atan( sights.x, sights.y );
		var aims = Way( mind.x );
		if ( grip.x > 2.5f )
		{
			Mind[k] = mind;
			bool drawing = hand.y > 0f;
			if ( !drawing && now - grip.w > 2.5f * dt ) { Grip[k] = Vector4.Zero; return new Vector4( aims.x, aims.y, 0f, 0f ); }
			if ( drawing && (now + dt - hand.y) / Cue.DrawSeconds >= mind.y - 1e-4f && abs( Apart( facing, mind.x ) ) < 0.02f )
			{
				Grip[k] = Vector4.Zero; Aim[k] = new Vector4( Aim[k].x, Aim[k].y, Aim[k].z, now );
				return new Vector4( aims.x, aims.y, 0f, 0f );
			}
			return new Vector4( aims.x, aims.y, 1f, 0f );
		}
		if ( fast > mix( WaitPoor, WaitGood, able ) || now < hand.z || hand.y > 0f ) { Grip[k] = Vector4.Zero; return Vector4.Zero; }
		if ( grip.y <= 0f )
		{
			grip.y = now;
			grip.z = max( now + react * (0.6f + 0.8f * Random.Float( Random.Hash( h + 7u, (uint)((int)cue.Tally[k].x * 31 + (int)(now * 8f)) ) )), cue.TestBare ? 0f : Cue.BreakAt + 0.3f + react );
		}
		bool dodging = grip.x > 1.5f && (int)mind.z == Dodge;
		if ( dodges > 0f && !dodging )
			for ( int o = 0; o < Things; o++ )
			{
				if ( !On( party, cue, o, k ) ) continue;
				var og = Going( party, cue, o );
				float sp = length( og );
				if ( sp < DodgeFast ) continue;
				var d = og / sp; var r = me - Where( party, cue, o );
				float along = dot( r, d ), side = r.x * d.y - r.y * d.x;
				if ( along <= 0f || abs( side ) > Cue.Ball * 2f + 0.15f ) continue;
				float touch = along - sqrt( max( Cue.Ball * Cue.Ball * 4f - side * side, 0f ) ), tHit = touch / sp;
				if ( tHit > DodgeAhead || now + tHit < cue.Life[k].y || cue.Elapsed + tHit < Cue.Opens - 1f ) continue;
				var n = r - d * touch;
				float nl = max( length( n ), 0.01f );
				if ( !SinksAny( me, n / nl, Runs( sp * 0.5f * (1f + Cue.Bounce) * dot( n, d ) / nl, 0f ), cue.Pocket ) ) continue;
				if ( Random.Float( Random.Hash( h + 9u, (uint)(o * 131 + (int)(now * 2f)) ) ) > dodges ) continue;
				float flip = side >= 0f ? 1f : -1f, turn = atan( d.y * flip, -d.x * flip );
				if ( Lands( party, cue, me, turn, Cue.ShotLeast, k, cue.Pocket ).z > 0.5f ) turn += 3.1415927f;
				if ( Lands( party, cue, me, turn, Cue.ShotLeast, k, cue.Pocket ).z > 0.5f ) continue;
				if ( tHit < 3f * dt + abs( Apart( facing, turn ) ) / Turns + 0.05f ) continue;
				mind = new Vector4( turn, 0f, Dodge, Cue.ShotLeast ); grip.x = 2f;
				Aim[k] = new Vector4( o, -1f, 0f, Aim[k].w ); look = new Vector4( me.x + sin( turn ) * 50f, me.y + cos( turn ) * 50f, 0f, 0f );
			}
		if ( grip.x > 1.5f )
		{
			sights = Way( atan( look.x - me.x, look.y - me.y ) + look.z ) * mind.w - roll * (able * 0.7f);
			mind.x = atan( sights.x, sights.y );
			aims = Way( mind.x );
			Mind[k] = mind; Look[k] = look;
			if ( abs( Apart( facing, mind.x ) ) / TurnsHeld <= mind.y * Cue.DrawSeconds + HoldWithin ) { Grip[k] = new Vector4( 3f, grip.y, grip.z, now ); return new Vector4( aims.x, aims.y, 1f, 0f ); }
			Grip[k] = grip;
			return new Vector4( aims.x, aims.y, 0f, 0f );
		}
		if ( now < grip.z ) { Grip[k] = grip; return Vector4.Zero; }
		var plan = Decide( party, cue, k, h, able, mean, now - grip.y, now );
		if ( (int)plan.z == 0 ) { Grip[k] = new Vector4( 0f, grip.y, now + 0.25f, 0f ); return Vector4.Zero; }
		int course = (int)cue.Tally[k].x * 131 + (int)(now * 4f);
		float g1 = (Random.Float( Random.Hash( h + 20u, (uint)course ) ) + Random.Float( Random.Hash( h + 21u, (uint)course ) ) + Random.Float( Random.Hash( h + 22u, (uint)course ) ) - 1.5f) * 2f;
		float g2 = (Random.Float( Random.Hash( h + 23u, (uint)course ) ) + Random.Float( Random.Hash( h + 24u, (uint)course ) ) + Random.Float( Random.Hash( h + 25u, (uint)course ) ) - 1.5f) * 2f;
		float v = plan.y * (1f + g2 * mix( PowerPoor, PowerGood, able ) + OverPoor * (1f - able) * Random.Float( Random.Hash( h + 26u, (uint)course ) ));
		look = new Vector4( Look[k].x, Look[k].y, g1 * sigma, 0f );
		Look[k] = look;
		sights = Way( atan( look.x - me.x, look.y - me.y ) + look.z ) * v - roll * (able * 0.7f);
		float angle = atan( sights.x, sights.y );
		Mind[k] = new Vector4( angle, clamp( (v - Cue.ShotLeast) / (Cue.ShotMost - Cue.ShotLeast), 0f, 1f ), plan.z, v );
		Grip[k] = new Vector4( 2f, grip.y, grip.z, 0f );
		aims = Way( angle );
		return new Vector4( aims.x, aims.y, 0f, 0f );
	}

	/// <summary>The table's events since the last tick, for the round's ledger: every shot, pot, lost draw and seat gone.</summary>
	[Rolled]
	void Reads( Cue cue, float began )
	{
		for ( int e = 0; e < 16; e++ )
		{
			int n = Seen + e;
			if ( n >= cue.EventNext ) continue;
			int slot = n % Cue.Events, what = (int)cue.Event[slot].w, seat = (int)cue.EventIs[slot].x;
			if ( what != Cue.Shot && what != Cue.Sunk && what != Cue.Gone && what != Cue.Potted && what != Cue.Lost ) continue;
			float second = max( cue.Event[slot].z - began, 0.01f );
			if ( what == Cue.Lost ) Lost++;
			if ( Logged < Logs )
			{
				Log[Logged] = new Vector4( second, what, seat, what == Cue.Shot ? Mind[max( seat, 0 )].z : cue.EventIs[slot].y );
				LogIs[Logged] = new Vector4( cue.EventIs[slot].z, cue.EventIs[slot].w, cue.Event[slot].x, cue.Event[slot].y );
				Logged++;
			}
			if ( seat < 0 ) continue;
			var f = Fate[seat];
			if ( what == Cue.Sunk ) Fate[seat] = f.x <= 0f ? new Vector4( second, 0f, 0f, f.w ) : f.y <= 0f ? new Vector4( f.x, second, 0f, f.w ) : new Vector4( f.x, f.y, second, f.w );
			if ( what == Cue.Gone ) Fate[seat] = new Vector4( Fate[seat].x, Fate[seat].y, Fate[seat].z, second );
		}
		Seen = min( Seen + 16, cue.EventNext );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var cue = Scene.First<Cue>();
		if ( !party.IsValid() || !cue.IsValid() || !party.Started || party.Floor != Party.Cue || !cue.Set ) return;
		bool playing = party.Phase == Party.Play;
		float now = party.Clock, dt = clamp( Time.Delta, 1e-4f, 0.05f );
		if ( Round != cue.Round || party.Phase == Party.Intro )
		{
			Round = cue.Round; Length = 0f; Seen = 0; Logged = 0; Lost = 0;
			for ( int k = 0; k < Party.Max; k++ )
			{
				uint h = Seed( k, party.Luck );
				Mind[k] = Vector4.Zero; Look[k] = Vector4.Zero; Grip[k] = Vector4.Zero; Fate[k] = Vector4.Zero; Aim[k] = new Vector4( -1f, -1f, 0f, -100f );
				Traits[k] = new Vector4( SkillOf( h ), MeanOf( h ), 0f, 0f );
			}
		}
		if ( playing ) Reads( cue, party.PhaseAt - cue.TestElapsed );
		if ( cue.Winner >= 0 && Length <= 0f ) Length = cue.Elapsed;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); Grip[k] = Vector4.Zero; continue; }
			if ( cue.Winner >= 0 ) { party.Will( k, new Vector4( 0f, 0f, 0f, k == cue.Winner ? 1f : 0f ) ); continue; }
			party.Will( k, Think( party, cue, k, now, dt ) );
		}
	}
}
