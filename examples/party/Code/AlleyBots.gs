using static Sandbox.Gpu.Glsl;

/// <summary>
/// The alley's bots. Each seat has a skill and a temper from a hash of its seat and the round's luck, as on every
/// other storey.
/// Reading: every tick the course of each ball is reckoned once, its pull to a side and the rails and all, as where
/// it is across the lane and when, at every half metre of the deck (Track); a ball that waits is reckoned straight
/// down the lane from where it stands. A seat reads a ball's new course a moment (by its skill) after it is bowled or
/// kicked, and a poor seat needs a moment after every rail too; a poor seat also misjudges the line, less the nearer
/// the ball is.
/// Walking: of a handful of spots (where it stands, across the lane, up and down it, its own spot of the deck, the
/// spot it chose last) it walks to the best: out of the path of every ball it has read by the time the ball is there,
/// apart from the others, off the rails (more so while a ball rolls across), out of the way of a pin or a seat that
/// flies, not right behind one of the lane's pins that a ball is about to send flying, and out of the reach of a
/// ball that a rival up the lane is about to kick.
/// Jumping: a ball that would still reach it as it walks, it jumps: pressed so that the time it is over the ball
/// lies in the middle of its time aloft, off by an error that is small for a good seat; a good seat walks up the
/// lane in the air, against the ball, to be over it for less long. A poor seat sometimes freezes. A good seat jumps
/// as the rival up the lane does, to be in the air when his kick comes, and over a pin that flies at it.
/// Kicking: a mean, able seat stays in a ball's path on purpose when a rival stands further down the lane and no
/// other ball comes close behind it, the more often the later in the round; over the ball it steers by exactly what sends the ball to the rival it picks, off a
/// rail if it is good. A seat that only clears the ball keeps its steer under what counts as a kick.
/// OnUpdate keeps the round's ledger (every knock-down and kick, when each seat lost its lives) and tells Party
/// (Party.Will).
/// </summary>
[Title( "Alley Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 42 )]
public sealed class AlleyBots : GpuComponent
{
	public const int Max = Party.Max, Rows = 24, Marches = 100, Spots = 14, Logs = 96;
	/// <summary>A ball's course is kept at every RowStep metres of the deck, reckoned in strides of MarchStep metres.</summary>
	const float RowStep = 0.5f, MarchStep = 0.25f;
	/// <summary>How long after a ball is bowled or kicked a poor and a good seat read its course (seconds), the spread of each one's jump (seconds), how far each misjudges a ball's line a second ahead (metres), and how often a poor seat freezes.</summary>
	const float ReactPoor = 0.42f, ReactGood = 0.14f, ErrPoor = 0.1f, ErrGood = 0.015f, MisreadPoor = 1.2f, MisreadGood = 0.1f, FreezePoor = 0.22f;
	/// <summary>How far past a ball's reach a spot must be, what a spot in its path costs, how far a seat keeps from the others and what nearer costs, how far from a rail and what nearer costs (and while a ball rolls across), what a metre to walk, a metre from its own spot and the lane of a waiting ball cost.</summary>
	const float Margin = 0.35f, Hit = 8f, Room = 2.4f, Crowd = 0.7f, RailRoom = 1.3f, RailCost = 0.6f, RailAcross = 2f, FarCost = 0.22f, HomeCost = 0.12f, LaneCost = 0.8f;
	/// <summary>What staying put and keeping to the spot chosen last are worth, how much a poor and a good seat's choice wavers, how near the way of a flying pin costs what, how far ahead (seconds) it is reckoned, and how near behind a pin about to be struck (within how many seconds) costs what.</summary>
	const float Stays = 0.3f, Keeps = 0.4f, NoisePoor = 0.6f, NoiseGood = 0.1f, PinNear = 1.1f, PinCost = 5f, PinAhead = 0.5f, DoomNear = 1.7f, DoomCost = 2.5f, DoomWithin = 1.2f;
	/// <summary>How long after the press a pin is over a ball and for how long, how long a press takes to count, how much wider than its reach a ball is jumped, how long a press is held, the skill over which a seat walks up the lane in the air, and the most a seat that only clears steers.</summary>
	const float Rise = 0.044f, Aloft = 0.6f, Latency = 0.025f, Pad = 0.06f, Tap = 0.04f, UpsOver = 0.35f, Loose = 0.25f;
	/// <summary>How mean and how able a seat must be to kick, their product over which it stays in a ball's path for it and what that is worth, the skill over which it kicks off a rail, how far off a poor and a good seat steer, and how much less than its reach a kicked ball must come to a rival.</summary>
	const float KicksMean = 0.3f, KicksAble = 0.2f, HuntsOver = 0.3f, HuntWorth = 1.5f, BanksOver = 0.65f, AimPoor = 0.3f, AimGood = 0.04f, KickSlack = 0.4f;
	/// <summary>The skill over which a seat jumps a flying pin and how long before it arrives; what the reach of a rival's kick costs and how wide it is feared; the ball of the round from which the bots kick as often as they ever do, and the least share before it; the skill over which a seat jumps as the rival up the lane does, and how soon his kick must be able to arrive; how long before and after the ball it means to kick no other ball may come.</summary>
	const float HopsOver = 0.5f, HopWithin = 0.14f, Fear = 2.5f, FearMost = 3.5f, Warm = 8f, WarmLeast = 0.25f, MirrorsOver = 0.45f, MirrorEta = 0.35f, BetAlone = 1.1f;

	/// <summary>For pictures: every bot plays this well (0.4 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: every bot is this mean (0 only ever clears a ball, 1 kicks every ball it can; below 0: each seat its own).</summary>
	[Property] public float TestMean { get; set; } = -1f;
	/// <summary>For pictures: added to the round's luck, for another lane of bots.</summary>
	[Property] public int TestLuck { get; set; }
	/// <summary>For pictures: no bot ever jumps.</summary>
	[Property] public bool TestWalks { get; set; }

	[Local] public int Round;
	[Local] public float Length;               // the round's second its last seat but one went out (0: not yet)
	[Local] public int Seen;                   // the alley's events read so far
	[Local] public int Logged;                 // knock-downs, kicks and seats gone written to Log (the first Logs of them)
	[Local] public int ByBall;                 // seats a ball knocked down this round
	[Local] public int ByPin;                  // seats a flying pin or seat knocked down this round
	[Local] public int Kicked;                 // balls kicked aside this round
	[Local] public int Landed;                 // knock-downs that were a kicker's doing this round
	[Buffer( Alley.Balls * Rows )] public Vector4[] Track; // ball b at row i of the deck (b * Rows + i): how far across, seconds until it is there (0: it is there now), how fast across, 0: it never is, 1: it waits, 2: it rolls
	[Buffer( Alley.Balls )] public Vector4[] Rider;        // the seat in ball b's path nearest up the lane (-1: none), how far down the lane it stands, the next such seat, how far down
	[Buffer( Max )] public Vector4[] Mind;     // the spot it walks to (x, z), unused, unused
	[Buffer( Max )] public Vector4[] Grip;     // 1 while it holds the action, Clock it lets go, the ball it means to kick + 1 (0: none), the steer it kicks with
	[Buffer( Max )] public Vector4[] Traits;   // its skill, how mean it is, how long it takes to read a ball (seconds), the spread of its jump (seconds)
	[Buffer( Max )] public Vector4[] Fate;     // the round's second it lost its first life, its second, its third (0: not yet), the second it went out (0: still in)
	[Buffer( Max )] public Vector4[] Toll;     // lives it lost to a ball, to a flying pin or seat, balls it kicked, knock-downs that were its doing
	[Buffer( Logs )] public Vector4[] Log;     // the round's second, Alley.Struck / Toppled / Gone / Kicked, the seat, the ball or the lane's pin (-1: none)
	[Buffer( Logs )] public Vector4[] LogIs;   // the other seat (whose doing it was; -1: nobody), how much (lives left, a kick's way across), where (x, z)

	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 97 + 11), (uint)(luck + TestLuck) );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.4f, 1f ) : 0.4f + 0.6f * Random.Float( h );
	float MeanOf( uint h ) => TestMean >= 0f ? clamp( TestMean, 0f, 1f ) : Random.Float( h + 1u );
	static float Bell( uint h, int course ) => (Random.Float( Random.Hash( h + 22u, (uint)course ) ) + Random.Float( Random.Hash( h + 23u, (uint)course ) ) + Random.Float( Random.Hash( h + 24u, (uint)course ) ) - 1.5f) * 2f;
	static int RowOf( float z ) => clamp( (int)floor( z / RowStep + 0.5f ), 0, Rows - 1 );
	/// <summary>How far a spot is from the way a thing at `from` goes along `way`.</summary>
	static float OffLine( Vector2 spot, Vector2 from, Vector2 way )
	{
		float along = clamp( dot( spot - from, way ) / max( dot( way, way ), 1e-6f ), 0f, 1f );
		return length( spot - from - way * along );
	}
	/// <summary>When a thing at -r that closes at w comes within reach of a seat, and when it leaves again (seconds; x over 90: never).</summary>
	static Vector2 Meets( Vector2 r, Vector2 w, float reach )
	{
		float a = dot( w, w ), bq = dot( r, w ), disc = bq * bq - a * (dot( r, r ) - reach * reach );
		if ( a < 1e-6f || disc < 0f ) return new Vector2( 99f, -1f );
		float root = sqrt( disc );
		return new Vector2( (bq - root) / a, (bq + root) / a );
	}
	/// <summary>Whether a thing at p that flies at v is about to reach a seat.</summary>
	static bool ComesAt( Vector2 me, Vector2 p, Vector2 v )
	{
		float fast = length( v );
		if ( fast <= Alley.Topples ) return false;
		var r = me - p;
		float along = dot( r, v ) / fast, aside = abs( r.x * v.y - r.y * v.x ) / fast;
		return along > 0f && aside < 0.95f && (along - 0.8f) / fast < HopWithin;
	}
	/// <summary>Whether seat k has read ball b's course.</summary>
	static bool Sees( Alley alley, int k, int b, float react, float blind, float now )
	{
		var its = alley.OrbIs[b]; var of = alley.OrbOf[b];
		return its.x > 1.5f && now - its.z >= react && ((int)floor( of.x + 0.5f ) == k + 1 || now - of.y >= react) && now - alley.OrbMet[b].z >= blind;
	}
	/// <summary>A number that is new every time ball b is bowled, kicked or comes off a rail.</summary>
	static int CourseOf( Alley alley, int b ) => (int)(max( max( alley.OrbIs[b].z, alley.OrbOf[b].y ), alley.OrbMet[b].z ) * 64f) + b * 977;
	/// <summary>The spot of the deck seat k likes: a mean seat up the lane, where the others stand behind it.</summary>
	static Vector2 HomeOf( int k, uint h, float mean, float now ) => new Vector2(
		clamp( (Random.Float( h + 2u ) * 2f - 1f) * 4f + sin( now * 0.6f + k * 1.9f ) * 0.8f, -Alley.Wide + 1.6f, Alley.Wide - 1.6f ),
		clamp( mix( 9.3f, 3f, mean * 0.8f + Random.Float( h + 3u ) * 0.2f ) + cos( now * 0.45f + k * 2.7f ) * 0.7f, 1f, Alley.Back - 1f ) );
	/// <summary>Whether a rival of seat k stands further down the lane than z.</summary>
	[Rolled]
	static bool Marks( Party party, Alley alley, int k, float z )
	{
		bool some = false;
		for ( int j = 0; j < party.Players; j++ ) if ( j != k && alley.Up( party, j ) && party.At[j].z > z ) some = true;
		return some;
	}

	/// <summary>Whether no other ball comes to a spot within a jump and its rest of ball b, which is there in `due` seconds.</summary>
	[Rolled]
	bool Alone( Alley alley, int b, Vector2 spot, float due )
	{
		bool lone = true;
		for ( int c = 0; c < Alley.Balls; c++ )
		{
			var tr = Track[c * Rows + RowOf( spot.y )];
			if ( c == b || alley.OrbIs[c].x < 0.5f || tr.w < 0.5f ) continue;
			if ( abs( tr.y - due ) < BetAlone && abs( spot.x - tr.x ) < alley.OrbIs[c].y + Alley.Body + 1f ) lone = false;
		}
		return lone;
	}

	/// <summary>The course of every ball, at every row of the deck, and the seats in its path.</summary>
	[Rolled]
	void Tracks( Party party, Alley alley, float now )
	{
		for ( int b = 0; b < Alley.Balls; b++ )
		{
			var orb = alley.Orb[b]; var its = alley.OrbIs[b];
			for ( int i = 0; i < Rows; i++ ) Track[b * Rows + i] = Vector4.Zero;
			Rider[b] = new Vector4( -1f, 99f, -1f, 99f );
			if ( its.x < 0.5f ) continue;
			bool rolls = its.x > 1.5f;
			float radius = its.y, vz = max( rolls ? orb.w : Alley.SpeedOf( (int)floor( alley.OrbOf[b].z + 0.5f ) ), 1f ), stride = MarchStep / vz, lim = Alley.Wide - radius * 0.5f;
			float x = orb.x, z = orb.y, vx = rolls ? orb.z : 0f, pull = rolls ? its.w : 0f, t = rolls ? 0f : max( its.z - now, 0f );
			for ( int i = 0; i < Rows; i++ ) if ( i * RowStep <= z && z - i * RowStep < radius + Alley.Body + 0.5f ) Track[b * Rows + i] = new Vector4( x, 0f, vx, its.x );
			for ( int s = 0; s < Marches; s++ )
			{
				int before = (int)floor( z / RowStep );
				vx += pull * stride; x += vx * stride; z += vz * stride; t += stride;
				if ( abs( x ) > lim )
				{
					x = clamp( x, -lim, lim );
					if ( x * vx > 0f ) { vx = -vx * Alley.Rail; pull = 0f; }
				}
				int row = (int)floor( z / RowStep );
				if ( row > before && row >= 0 && row < Rows ) Track[b * Rows + row] = new Vector4( x, t, vx, its.x );
			}
			if ( !rolls ) continue;
			float first = -1f, firstAt = 99f, next = -1f, nextAt = 99f;
			for ( int j = 0; j < party.Players; j++ )
			{
				float down = party.At[j].z;
				if ( !alley.Up( party, j ) || down <= orb.y ) continue;
				var tr = Track[b * Rows + RowOf( down )];
				if ( tr.w < 0.5f || abs( party.At[j].x - tr.x ) >= radius + Alley.Body ) continue;
				if ( down < firstAt ) { next = first; nextAt = firstAt; first = j; firstAt = down; }
				else if ( down < nextAt ) { next = j; nextAt = down; }
			}
			Rider[b] = new Vector4( first, firstAt, next, nextAt );
		}
	}

	/// <summary>How good a spot is for seat k to walk to.</summary>
	[Rolled]
	float Worth( Party party, Alley alley, int k, Vector2 spot, Vector2 home, uint h, float able, float mean, float react, float blind, bool hunts, float now )
	{
		var me = Flat( party.At[k] );
		float far = length( spot - me ), takes = far / Party.WalkSpeed + 0.08f, w = -FarCost * far - HomeCost * length( spot - home );
		bool across = false;
		for ( int b = 0; b < Alley.Balls; b++ )
		{
			var orb = alley.Orb[b]; var its = alley.OrbIs[b];
			if ( its.x < 0.5f ) continue;
			float reach = its.y + Alley.Body;
			if ( its.x < 1.5f )
			{
				float beside = abs( spot.x - orb.x );
				if ( beside < reach ) w -= LaneCost * able * (1f - beside / reach);
				continue;
			}
			if ( !Sees( alley, k, b, react, blind, now ) ) continue;
			if ( abs( orb.z ) > 2f ) across = true;
			var tr = Track[b * Rows + RowOf( spot.y )];
			if ( tr.w < 0.5f ) continue;
			float part = min( tr.y / takes, 1f );
			tr = Track[b * Rows + RowOf( mix( me.y, spot.y, part ) )];
			if ( tr.w < 0.5f ) continue;
			part = min( tr.y / takes, 1f );
			if ( now + tr.y + reach / orb.w < alley.Life[k].y ) continue;
			int course = CourseOf( alley, b );
			float slip = Bell( h + 60u, course ) * mix( MisreadPoor, MisreadGood, able ) * clamp( tr.y, 0.15f, 1f ), slant = tr.z / orb.w;
			float room = abs( mix( me.x, spot.x, part ) - (tr.x + slip) ) - reach * sqrt( 1f + slant * slant );
			float warm = clamp( (floor( alley.OrbOf[b].z + 0.5f ) + 1f) / Warm, WarmLeast, 1f );
			if ( room >= Margin )
			{
				var rider = Rider[b];
				float kicker = (int)floor( rider.x + 0.5f ) != k ? rider.y : rider.w;
				if ( kicker < 90f && spot.y > kicker + 0.5f )
				{
					float cone = min( (spot.y - kicker) * Alley.Kick / (orb.w * Alley.Quickens), FearMost );
					if ( room < cone ) w -= Fear * able * (1f - room / cone);
				}
				continue;
			}
			bool bets = hunts && alley.Hop[k].z < now + tr.y - 0.1f && Random.Float( Random.Hash( h + 50u, (uint)course ) ) < mean * warm && Marks( party, alley, k, spot.y + 1.5f ) && Alone( alley, b, spot, tr.y );
			if ( bets && room < 0f ) w += HuntWorth; else w -= (Hit + (Margin - room) * 2f) * (tr.y < 2f ? 1f : 0.4f);
		}
		float brink = Alley.Wide - Alley.Body - abs( spot.x );
		if ( brink < RailRoom ) w -= (RailRoom - brink) * (across ? RailAcross : RailCost);
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			var at = Flat( party.At[j] ); var go = Flat( party.Go[j] );
			if ( alley.Up( party, j ) )
			{
				float apart = length( spot - at );
				if ( apart < Room ) w -= (Room - apart) * Crowd;
				continue;
			}
			if ( now > alley.Fell[j].x || length( go ) < Alley.Topples ) continue;
			if ( OffLine( spot, at, go * PinAhead ) < PinNear ) w -= PinCost;
		}
		for ( int p = 0; p < Alley.Pins; p++ )
		{
			var pin = alley.Pin[p]; var state = alley.PinIs[p];
			if ( state.x < 0.5f ) continue;
			var at = new Vector2( pin.x, pin.y ); var go = new Vector2( pin.z, pin.w );
			if ( state.x > 1.5f )
			{
				if ( now - state.y < Alley.Flies && length( go ) > Alley.Topples && OffLine( spot, at, go * PinAhead ) < PinNear ) w -= PinCost;
				continue;
			}
			if ( length( spot - at ) > DoomNear || spot.y < at.y - 0.6f ) continue;
			for ( int b = 0; b < Alley.Balls; b++ )
			{
				if ( !Sees( alley, k, b, react, blind, now ) ) continue;
				var tr = Track[b * Rows + RowOf( at.y )];
				if ( tr.w > 0.5f && tr.y < DoomWithin && abs( at.x - tr.x ) < alley.OrbIs[b].y + Alley.PinBody ) w -= DoomCost * able;
			}
		}
		return w;
	}

	/// <summary>The steer that kicks ball b from under seat k into a rival (0: none).</summary>
	[Rolled]
	float Aims( Party party, Alley alley, int k, int b, uint h, float able, float now )
	{
		var orb = alley.Orb[b];
		float radius = alley.OrbIs[b].y, vz = max( orb.w * Alley.Quickens, 1f ), lim = Alley.Wide - radius * 0.5f, slack = radius + Alley.Body - KickSlack;
		int course = (int)(now * 4f) + b * 977, grudge = (int)floor( alley.Fell[k].y + 0.5f ) - 1;
		float pick = 0f, top = -1e9f;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || !alley.Up( party, j ) ) continue;
			var at = Flat( party.At[j] );
			float ahead = at.y - orb.y;
			if ( ahead < 0.8f ) continue;
			float eta = ahead / vz, mark = clamp( at.x + party.Go[j].x * eta * able * 0.5f, -Alley.Wide + Alley.Body, Alley.Wide - Alley.Body );
			if ( now + eta < alley.Life[j].y ) continue;
			for ( int way = 0; way < 3; way++ )
			{
				if ( way > 0 && able < BanksOver ) continue;
				float rail = way == 1 ? lim : -lim, span = way == 0 ? mark - orb.x : (rail - orb.x) + (rail - mark) / Alley.Rail;
				float needs = span / eta / Alley.Kick, hard = clamp( abs( needs ), Alley.Steers, 1f ), steer = needs < 0f ? -hard : hard;
				if ( abs( steer - needs ) * Alley.Kick * eta > slack ) continue;
				float score = 1f / (0.4f + eta) + (alley.Life[j].x <= 1f ? 0.5f : 0f) + (grudge == j ? 0.4f : 0f) - (way > 0 ? 0.3f : 0f) + Random.Float( Random.Hash( h + 40u, (uint)(course * 8 + j) ) ) * mix( 1f, 0.2f, able );
				if ( score > top ) { top = score; pick = steer; }
			}
		}
		float wide = clamp( pick + Bell( h + 70u, course ) * mix( AimPoor, AimGood, able ), -1f, 1f );
		return pick == 0f ? 0f : abs( wide ) < Alley.Steers ? (pick < 0f ? -Alley.Steers : Alley.Steers) : wide;
	}

	[Rolled]
	Vector4 Think( Party party, Alley alley, int k, float now, float dt )
	{
		uint h = Seed( k, party.Luck );
		float skill = SkillOf( h ), able = (skill - 0.4f) / 0.6f, mean = MeanOf( h );
		float react = mix( ReactPoor, ReactGood, able ), blind = react * (1f - able), err = mix( ErrPoor, ErrGood, able );
		Traits[k] = new Vector4( skill, mean, react, err );
		var grip = Grip[k]; var mind = Mind[k]; var hop = alley.Hop[k];
		if ( !alley.Up( party, k ) || party.Stunned[k] > 0f ) { Grip[k] = new Vector4( 0f, grip.y, 0f, 0f ); return Vector4.Zero; }
		bool hunts = !TestWalks && mean * able > HuntsOver, kicks = !TestWalks && mean > KicksMean && able > KicksAble;
		if ( grip.x > 0.5f && now >= grip.y ) grip.x = 0f;
		var me = Flat( party.At[k] ); var go = Flat( party.Go[k] );
		var home = HomeOf( k, h, mean, now );
		int turn = (int)(now * 2f);
		var best = me;
		float top = -1e9f;
		for ( int c = 0; c < Spots; c++ )
		{
			var spot = me;
			float bonus = c == 0 ? Stays : c == 13 ? Keeps : 0f;
			if ( c > 0 && c < 10 ) spot.x = -4.6f + (c - 1) * 1.15f;
			if ( c == 10 ) spot.y = me.y - 2.5f;
			if ( c == 11 ) spot.y = me.y + 2.5f;
			if ( c == 12 ) spot = home;
			if ( c == 13 ) spot = new Vector2( mind.x, mind.y );
			spot = new Vector2( clamp( spot.x, -Alley.Wide + Alley.Body + 0.1f, Alley.Wide - Alley.Body - 0.1f ), clamp( spot.y, Alley.Lane + 0.3f, Alley.Back - Alley.Body - 0.2f ) );
			float w = Worth( party, alley, k, spot, home, h, able, mean, react, blind, hunts, now ) + bonus + (c < 12 ? (Random.Float( Random.Hash( h + 30u, (uint)(turn * 16 + c) ) ) - 0.5f) * 2f * mix( NoisePoor, NoiseGood, able ) : 0f);
			if ( w > top ) { top = w; best = spot; }
		}
		var want = best - me;
		float far = length( want );
		want = far > 0.12f ? want * (min( far * 2.5f, 1f ) / far) : Vector2.Zero;
		for ( int p = 0; p < Alley.Pins; p++ )
		{
			if ( alley.PinIs[p].x < 0.5f || alley.PinIs[p].x > 1.5f ) continue;
			var from = me - new Vector2( alley.Pin[p].x, alley.Pin[p].y );
			float near = length( from );
			if ( near >= 1.3f || near < 1e-3f || length( want ) <= 0.1f ) continue;
			float turns = from.x * want.y - from.y * want.x >= 0f ? 1f : -1f;
			want += new Vector2( from.x + from.y * turns, from.y - from.x * turns ) * ((1.3f - near) / 0.5f / near);
		}
		float most = length( want );
		if ( most > 1f ) want /= most;

		bool aloft = hop.x > 0f || hop.y > 0f, free = !aloft && now >= hop.z && grip.x < 0.5f && now >= grip.y + dt * 1.5f;
		bool press = false, ups = false;
		int under = -1;
		for ( int b = 0; b < Alley.Balls; b++ )
		{
			var orb = alley.Orb[b];
			if ( TestWalks || alley.OrbIs[b].x < 1.5f ) continue;
			float reach = alley.OrbIs[b].y + Alley.Body;
			var r = me - new Vector2( orb.x, orb.y );
			if ( aloft && length( r ) < reach + 1.2f && r.y > -reach ) { under = b; ups = able > UpsOver && me.y > Alley.Lane + 0.6f; }
			if ( aloft || !free || !Sees( alley, k, b, react, blind, now ) ) continue;
			int course = CourseOf( alley, b ), first = (int)floor( Rider[b].x + 0.5f ), rival = max( first, 0 );
			if ( able > MirrorsOver && first >= 0 && first != k && alley.Hop[rival].x > 0f && ((int)floor( alley.OrbMet[b].y + 0.5f ) & (1 << rival)) == 0 && r.y > 0.5f && now + 0.3f >= alley.Life[k].y )
			{
				float eta = r.y / (orb.w * Alley.Quickens);
				if ( eta < MirrorEta && (abs( r.x ) - reach) / max( eta, 0.01f ) < Alley.Kick && Random.Float( Random.Hash( h + 81u, (uint)course ) ) < able ) press = true;
			}
			if ( Random.Float( Random.Hash( h + 80u, (uint)course ) ) < FreezePoor * (1f - able) ) continue;
			var walks = Meets( r, new Vector2( orb.z, orb.w ) - go, reach );
			if ( walks.y < 0f || walks.x > 90f ) continue;
			bool rises = able > UpsOver && me.y > Alley.Lane + 0.6f;
			var m = Meets( r, new Vector2( orb.z - clamp( go.x, -Loose * Party.WalkSpeed, Loose * Party.WalkSpeed ), orb.w - (rises ? mix( go.y, -Party.WalkSpeed, 0.6f ) : go.y) ), reach + Pad );
			if ( m.x > 90f || now + m.y < alley.Life[k].y ) continue;
			float lead = Rise + max( Aloft - (m.y - max( m.x, 0f )), 0f ) * 0.5f + Latency + clamp( Bell( h + 90u, course ) * err, -0.2f, 0.2f );
			if ( m.x <= lead ) press = true;
		}
		if ( free && !TestWalks && able > HopsOver )
		{
			for ( int p = 0; p < Alley.Pins; p++ )
				if ( alley.PinIs[p].x > 1.5f && now - alley.PinIs[p].y < Alley.Flies && ComesAt( me, new Vector2( alley.Pin[p].x, alley.Pin[p].y ), new Vector2( alley.Pin[p].z, alley.Pin[p].w ) ) ) press = true;
			for ( int j = 0; j < party.Players; j++ )
				if ( j != k && party.State[j] == Party.Alive && alley.Away( j ) && now <= alley.Fell[j].x && ComesAt( me, Flat( party.At[j] ), Flat( party.Go[j] ) ) ) press = true;
		}
		float kick = 0f;
		if ( under >= 0 )
		{
			int ball = max( under, 0 );
			float warm = clamp( (floor( alley.OrbOf[ball].z + 0.5f ) + 1f) / Warm, WarmLeast, 1f );
			if ( kicks && ((int)floor( alley.OrbMet[ball].y + 0.5f ) & (1 << k)) == 0 && hop.x > Alley.Clear * 0.5f && Random.Float( Random.Hash( h + 51u, (uint)CourseOf( alley, ball ) ) ) < (0.3f + 0.7f * mean) * warm ) kick = Aims( party, alley, k, ball, h, able, now );
			want.x = kick != 0f ? kick : clamp( want.x, -Loose, Loose );
			if ( ups ) want.y = -1f;
			else if ( kick != 0f ) want.y = clamp( want.y, -0.3f, 0.3f );
		}
		if ( press ) { grip.x = 1f; grip.y = now + Tap; }
		Mind[k] = new Vector4( best.x, best.y, 0f, 0f );
		Grip[k] = new Vector4( grip.x, grip.y, kick != 0f ? under + 1 : 0f, kick );
		return new Vector4( want.x, want.y, grip.x, 0f );
	}

	/// <summary>The alley's events since the last tick, for the round's ledger: every knock-down, kick and seat gone.</summary>
	[Rolled]
	void Reads( Alley alley, float began )
	{
		for ( int e = 0; e < 24; e++ )
		{
			int n = Seen + e;
			if ( n >= alley.EventNext ) continue;
			int slot = n % Alley.Events, what = (int)alley.Event[slot].w, seat = max( (int)alley.EventIs[slot].x, 0 ), other = (int)floor( alley.EventIs[slot].z + 0.5f );
			if ( what != Alley.Struck && what != Alley.Toppled && what != Alley.Gone && what != Alley.Kicked ) continue;
			float second = max( alley.Event[slot].z - began, 0.01f );
			if ( Logged < Logs )
			{
				Log[Logged] = new Vector4( second, what, seat, alley.EventIs[slot].y );
				LogIs[Logged] = new Vector4( alley.EventIs[slot].z, alley.EventIs[slot].w, alley.Event[slot].x, alley.Event[slot].y );
				Logged++;
			}
			var f = Fate[seat]; var toll = Toll[seat];
			if ( what == Alley.Kicked ) { Kicked++; Toll[seat] = new Vector4( toll.x, toll.y, toll.z + 1f, toll.w ); }
			if ( what == Alley.Gone ) Fate[seat] = new Vector4( f.x, f.y, f.z, second );
			if ( what != Alley.Struck && what != Alley.Toppled ) continue;
			Fate[seat] = f.x <= 0f ? new Vector4( second, 0f, 0f, f.w ) : f.y <= 0f ? new Vector4( f.x, second, 0f, f.w ) : new Vector4( f.x, f.y, second, f.w );
			Toll[seat] = what == Alley.Struck ? new Vector4( toll.x + 1f, toll.y, toll.z, toll.w ) : new Vector4( toll.x, toll.y + 1f, toll.z, toll.w );
			if ( what == Alley.Struck ) ByBall++; else ByPin++;
			if ( other < 0 ) continue;
			Landed++;
			Toll[other] = new Vector4( Toll[other].x, Toll[other].y, Toll[other].z, Toll[other].w + 1f );
		}
		Seen = min( Seen + 24, alley.EventNext );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var alley = Scene.First<Alley>();
		if ( !party.IsValid() || !alley.IsValid() || !party.Started || party.Floor != Party.Alley || !alley.Set ) return;
		bool playing = party.Phase == Party.Play;
		float now = party.Clock, dt = clamp( Time.Delta, 1e-4f, 0.05f );
		if ( Round != alley.Round || party.Phase == Party.Intro )
		{
			Round = alley.Round; Length = 0f; Seen = 0; Logged = 0; ByBall = 0; ByPin = 0; Kicked = 0; Landed = 0;
			for ( int k = 0; k < Party.Max; k++ )
			{
				uint h = Seed( k, party.Luck );
				var stand = Alley.SpawnAt( k );
				Mind[k] = new Vector4( stand.x, stand.y, 0f, 0f ); Grip[k] = Vector4.Zero; Fate[k] = Vector4.Zero; Toll[k] = Vector4.Zero;
				Traits[k] = new Vector4( SkillOf( h ), MeanOf( h ), 0f, 0f );
			}
		}
		if ( playing ) Reads( alley, party.PhaseAt );
		if ( alley.Winner >= 0 && Length <= 0f ) Length = alley.Elapsed;
		if ( playing && alley.Winner < 0 ) Tracks( party, alley, now );
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); Grip[k] = Vector4.Zero; continue; }
			if ( alley.Winner >= 0 ) { party.Will( k, new Vector4( 0f, 0f, 0f, k == alley.Winner ? 1f : 0f ) ); continue; }
			party.Will( k, Think( party, alley, k, now, dt ) );
		}
	}
}
