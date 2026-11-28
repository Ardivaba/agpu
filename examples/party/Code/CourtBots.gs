using static Sandbox.Gpu.Glsl;

/// <summary>
/// The court's bots. Each seat has a skill, a temper and a spot of the court it likes from a hash of its seat and the
/// round's luck.
/// Reading: a seat sees a ball's new course a moment (by its skill) after the hit or the serve that set it, and a poor
/// seat needs a moment after every wall too. It reckons the ball's path, walls and all, and so when the ball will be
/// within its reach and when it would strike.
/// A ball coming for it: it either stands and swings or steps out of the ball's line, drawn anew for every course,
/// a good seat swinging nearly always. It presses a moment before the ball is within reach, off by an error that is
/// small for a good seat and grows with the ball's speed.
/// The smash is a bet, drawn for every course, a good seat betting often and a poor one seldom: the seat walks into
/// the ball's line, stands there and presses in the middle of the court's smash window before the ball would reach
/// its body, off by the same error; too early is a plain hit, too late is a life. A seat that cannot step out in time swings anyway; one whose swing is resting can only step. The best
/// step beside the line first and swing as the ball passes, where it cannot strike them; any seat swings at a ball
/// that will pass within its reach without striking it.
/// Aim: it steers at a rival as it swings: one that is near, that cannot swing in time, that has another ball
/// coming, that has just got back up, or that struck it; a poor seat picks nearly by chance and aims wide. A good
/// seat aims where a walking rival will be, and off a wall when another seat stands in the way.
/// Its own ball cannot hurt it: a good, mean seat walks to where it will pass and turns it at a rival. A mean seat
/// walks into the path of a rival's ball to take it.
/// Else it keeps to its spot, apart from the others, off the walls, out of the lines of balls it has read, and
/// away from a ball about to be served.
/// OnUpdate keeps the round's ledger (every hit and strike, when each seat lost its lives) and tells Party
/// (Party.Will).
/// </summary>
[Title( "Court Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 39 )]
public sealed class CourtBots : GpuComponent
{
	public const int Max = Party.Max, Logs = 96;
	/// <summary>How long after a ball is hit a poor and a good seat read its course, the spread of each one's press (seconds), what of it does not grow with the ball's speed, the speed that doubles it, and the most a press is ever off.</summary>
	const float ReactPoor = 0.4f, ReactGood = 0.18f, ErrPoor = 0.1f, ErrGood = 0.02f, ErrStill = 0.6f, ErrSpeed = 22f, ErrMost = 0.25f;
	/// <summary>How often a poor and a good seat swing at a ball they could step away from, how long before the ball is within reach a poor and a good swing are pressed, how long before its own ball is, and how wide a poor and a good seat aim (radians).</summary>
	const float BoldPoor = 0.5f, BoldGood = 0.97f, LeadPoor = 0.2f, LeadGood = 0.13f, OwnLead = 0.04f, AimPoor = 0.45f, AimGood = 0.05f;
	/// <summary>How often a poor and a good seat bet on a smash, the share of the court's smash window before the ball reaches the body that the press is meant for, how near the ball's line a seat that bets walks, and how long before the ball is within reach it gives the bet up for a plain swing.</summary>
	const float SmashPoor = 0.05f, SmashGood = 0.9f, SmashAim = 0.5f, BetTo = 0.35f, BetAhead = 0.15f;
	/// <summary>How near a ball's line counts as coming for the seat (past the bodies' touch), how far past it a seat steps, how far ahead (seconds) it reckons, how near a line it heeds while standing, how far ahead, and how near a line it walks to take a ball.</summary>
	const float Margin = 0.2f, DodgeTo = 0.5f, Horizon = 1.5f, Look = 3.2f, LookAhead = 1.2f, ChaseTo = 1.25f;
	/// <summary>A seat walks to balls when its temper times its skill is over HuntsOver, turns its own ball when its skill is over RedirectsOver, and steps beside a ball's line before it swings when its skill is over SidestepOver.</summary>
	const float HuntsOver = 0.3f, RedirectsOver = 0.3f, SidestepOver = 0.7f;
	/// <summary>How far a seat keeps from the others, the walls and a ball about to be served, how long before the serve it heeds it, how long a press is held, and how hard it steers as it swings.</summary>
	const float Room = 3.4f, WallRoom = 1.6f, HangRoom = 4.5f, HangHeed = 0.7f, Tap = 0.09f, Steer = 0.3f;

	/// <summary>For pictures: every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: every bot is this mean (0 keeps to its spot, 1 walks to every ball; below 0: each seat its own).</summary>
	[Property] public float TestMean { get; set; } = -1f;
	/// <summary>For pictures: added to the round's luck, for another table of bots.</summary>
	[Property] public int TestLuck { get; set; }

	[Local] public int Round;
	[Local] public float Length;               // the round's second its last seat but one went out (0: not yet)
	[Local] public int Seen;                   // the court's events read so far
	[Local] public int Logged;                 // hits, strikes and seats gone written to Log (the first Logs of them)
	[Buffer( Max )] public Vector4[] Mind;     // the way it aims its swing (x, z), Clock it holds that aim until, Clock it pressed
	[Buffer( Max )] public Vector4[] Grip;     // 1 while it holds the action, Clock it lets go, Clock it may next press, unused
	[Buffer( Max )] public Vector4[] Traits;   // its skill, how mean it is, how long it takes to read a ball (seconds), the spread of its press at the slowest ball (seconds)
	[Buffer( Max )] public Vector4[] Fate;     // the round's second it lost its first life, its second, its third (0: not yet), the second it went out (0: still in)
	[Buffer( Logs )] public Vector4[] Log;     // the round's second, Court.Hit / Struck / Gone, the seat, the ball
	[Buffer( Logs )] public Vector4[] LogIs;   // the other seat (whose ball it was; -1: nobody), the ball's speed after (negative: a smash), where (x, z)

	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 193 + 71), (uint)(luck + TestLuck) );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float MeanOf( uint h ) => TestMean >= 0f ? clamp( TestMean, 0f, 1f ) : Random.Float( h + 1u );

	/// <summary>When a ball at p flying along d at v comes within rIn and within rHit of a seat standing at q, walls and all: seconds to rIn, seconds to rHit (99: not within the horizon), and the seat's offset from the ball's line as it comes within rIn.</summary>
	[Rolled]
	static Vector4 Meets( Vector2 p, Vector2 d, float v, Vector2 q, float rIn, float rHit, float horizon )
	{
		float wx = Court.Wide - Court.Ball, wz = Court.Deep - Court.Ball, t0 = 0f, tIn = 99f, tHit = 99f;
		var spot = p; var heads = d; var lat = Vector2.Zero;
		for ( int s = 0; s < 4; s++ )
		{
			if ( t0 > horizon ) continue;
			float tx = heads.x > 1e-4f ? (wx - spot.x) / (heads.x * v) : heads.x < -1e-4f ? (-wx - spot.x) / (heads.x * v) : 99f;
			float tz = heads.y > 1e-4f ? (wz - spot.y) / (heads.y * v) : heads.y < -1e-4f ? (-wz - spot.y) / (heads.y * v) : 99f;
			float tw = max( min( tx, tz ), 0f );
			var r = spot - q;
			float along = -dot( r, heads ), perp2 = dot( r, r ) - along * along;
			if ( along > 0f && tIn >= 99f && perp2 < rIn * rIn )
			{
				float s1 = max( along - sqrt( rIn * rIn - perp2 ), 0f );
				if ( s1 <= tw * v ) { tIn = t0 + s1 / v; lat = -r - heads * along; }
			}
			if ( along > 0f && tHit >= 99f && perp2 < rHit * rHit )
			{
				float s2 = max( along - sqrt( rHit * rHit - perp2 ), 0f );
				if ( s2 <= tw * v ) tHit = t0 + s2 / v;
			}
			spot += heads * (v * tw); t0 += tw;
			bool side = tx <= tz, end = tz <= tx;
			if ( side ) heads.x = -heads.x;
			if ( end ) heads.y = -heads.y;
		}
		return new Vector4( tIn > horizon ? 99f : tIn, tHit > horizon ? 99f : tHit, lat.x, lat.y );
	}

	/// <summary>The way seat k steers its swing at ball b: at the rival it picks, where he will be, off a wall if someone stands between.</summary>
	[Rolled]
	Vector2 Aim( Party party, Court court, int k, int b, bool own, uint h, float able, int course, float now )
	{
		var at = Flat( party.At[k] );
		float v = max( court.OrbIs[b].x, Court.SlowestAt( court.Elapsed ) ), after = own ? v : min( v * Court.Gain + Court.Add, Court.Fastest );
		int best = -1;
		float bestScore = -1e9f, eta0 = 0f;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive || court.Life[j].x <= 0f ) continue;
			var off = Flat( party.At[j] ) - at;
			float far = length( off ), eta = max( far - 2f * (Court.Reach + Court.Ball), 0f ) / after;
			float score = 6f / (far + 2f) + Random.Float( Random.Hash( h + 40u, (uint)(course * 8 + j) ) ) * mix( 2.5f, 0.4f, able );
			if ( now + eta < court.Life[j].y ) score -= 4f; else if ( court.Life[j].y > now ) score += 1f;
			if ( court.Hand[j].y > now + eta ) score += 1.5f;
			if ( max( far - (Court.Reach + Court.Ball) - (Court.Ball + Court.Body), 0f ) / after < Court.Fresh ) score -= 3f;
			if ( (int)court.Life[k].z == j + 1 ) score += 0.5f;
			for ( int c = 0; c < Court.Balls; c++ )
			{
				if ( c == b || court.OrbIs[c].z < 1.5f || (int)court.OrbIs[c].y == j + 1 ) continue;
				var to = Flat( party.At[j] ) - new Vector2( court.Orb[c].x, court.Orb[c].y );
				if ( length( to ) < 5f && dot( to, new Vector2( court.Orb[c].z, court.Orb[c].w ) ) > 0f ) score += 1f;
			}
			if ( score > bestScore ) { bestScore = score; best = j; eta0 = eta; }
		}
		if ( best < 0 ) return -at / max( length( at ), 0.01f );
		int rival = max( best, 0 );
		var mark = Flat( party.At[rival] ) + Flat( party.Go[rival] ) * (eta0 * able);
		var span = mark - at;
		float reach = max( length( span ), 0.01f );
		bool blocked = false;
		for ( int i = 0; i < party.Players; i++ )
		{
			if ( i == k || i == best || party.State[i] != Party.Alive ) continue;
			var by = Flat( party.At[i] ) - at;
			float along = dot( by, span ) / reach;
			if ( along > 0f && along < reach && abs( by.x * span.y - by.y * span.x ) / reach < 1.3f ) blocked = true;
		}
		if ( able > 0.6f && (blocked || Random.Float( Random.Hash( h + 41u, (uint)course ) ) < 0.25f * able) )
		{
			float wx = Court.Wide - Court.Ball, wz = Court.Deep - Court.Ball;
			var ghost = new Vector2( 2f * wx - mark.x, mark.y );
			float near = length( ghost - at );
			var other = new Vector2( -2f * wx - mark.x, mark.y );
			if ( length( other - at ) < near ) { near = length( other - at ); ghost = other; }
			other = new Vector2( mark.x, 2f * wz - mark.y );
			if ( length( other - at ) < near ) { near = length( other - at ); ghost = other; }
			other = new Vector2( mark.x, -2f * wz - mark.y );
			if ( length( other - at ) < near ) { near = length( other - at ); ghost = other; }
			mark = ghost;
		}
		float g = (Random.Float( Random.Hash( h + 42u, (uint)course ) ) + Random.Float( Random.Hash( h + 43u, (uint)course ) ) + Random.Float( Random.Hash( h + 44u, (uint)course ) ) - 1.5f) * 2f;
		float turn = atan( mark.x - at.x, mark.y - at.y ) + g * mix( AimPoor, AimGood, able );
		return new Vector2( sin( turn ), cos( turn ) );
	}

	[Rolled]
	Vector4 Think( Party party, Court court, int k, float now, float dt )
	{
		uint h = Seed( k, party.Luck );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f, mean = MeanOf( h );
		float react = mix( ReactPoor, ReactGood, able ), blind = react * (1f - able), err = mix( ErrPoor, ErrGood, able ), bold = mix( BoldPoor, BoldGood, able ), smashy = mix( SmashPoor, SmashGood, able );
		bool hunts = mean * able > HuntsOver;
		var at = Flat( party.At[k] ); var grip = Grip[k]; var mind = Mind[k]; var hand = court.Hand[k];
		float low = Court.SlowestAt( court.Elapsed );
		Traits[k] = new Vector4( skill, mean, react, err * (ErrStill + low / ErrSpeed) );
		if ( party.Stunned[k] > 0f ) { Grip[k] = new Vector4( 0f, grip.y, grip.z, 0f ); Mind[k] = new Vector4( mind.x, mind.y, 0f, mind.w ); return Vector4.Zero; }
		if ( grip.x > 0.5f && now >= grip.y ) grip.x = 0f;
		if ( now < mind.z )
		{
			if ( hand.w <= mind.w ) { Grip[k] = grip; return new Vector4( mind.x * Steer, mind.y * Steer, grip.x, 0f ); }
			mind.z = 0f;
		}
		float turn = 6.2831855f * k / party.Players + 0.3926991f + (Random.Float( h + 2u ) - 0.5f) * 0.6f, share = 0.6f + 0.4f * Random.Float( h + 3u );
		var home = new Vector2( clamp( sin( turn ) * 8.6f * share + sin( now * 0.7f + k * 1.9f ) * 1.2f, -Court.Wide + WallRoom, Court.Wide - WallRoom ), clamp( cos( turn ) * 5.8f * share + cos( now * 0.5f + k * 2.7f ) * 1.2f, -Court.Deep + WallRoom, Court.Deep - WallRoom ) );

		int urgent = -1, pass = -1;
		float uIn = 99f, uHit = 99f, uSpeed = 0f, pIn = 99f, pSpeed = 0f, chaseIn = 99f;
		bool pOwn = false, pBets = false;
		var uLat = Vector2.Zero; var push = Vector2.Zero; var chase = Vector2.Zero;
		for ( int b = 0; b < Court.Balls; b++ )
		{
			var state = court.OrbIs[b]; var pos = new Vector2( court.Orb[b].x, court.Orb[b].y ); var way = new Vector2( court.Orb[b].z, court.Orb[b].w );
			if ( state.z > 0.5f && state.z < 1.5f )
			{
				var from = at - pos;
				float far = max( length( from ), 0.01f );
				if ( court.Rally[b].z - court.Elapsed < HangHeed && far < HangRoom ) push += from / far * ((1f - far / HangRoom) * 3f * mix( 0.4f, 1f, able ));
			}
			if ( state.z < 1.5f ) continue;
			bool own = (int)state.y == k + 1;
			if ( now - state.w < react || now - court.Rally[b].w < blind ) continue;
			bool wagers = !own && Random.Float( Random.Hash( h + 21u, (uint)((int)(max( state.w, court.Rally[b].w ) * 64f) + b * 977) ) ) < smashy;
			float v = max( state.x, low );
			var m = Meets( pos, way, v, at, Court.Reach + Court.Ball, Court.Ball + Court.Body + Margin, Horizon );
			if ( own ) { if ( m.x < pIn && able > RedirectsOver ) { pass = b; pIn = m.x; pOwn = true; pBets = false; pSpeed = v; } }
			else if ( m.y < 99f && now + m.y >= court.Life[k].y ) { if ( m.y < uHit ) { urgent = b; uIn = m.x; uHit = m.y; uLat = new Vector2( m.z, m.w ); uSpeed = v; } }
			else if ( m.x < pIn ) { pass = b; pIn = m.x; pOwn = false; pBets = wagers; pSpeed = v; }
			var w = Meets( pos, way, v, at, Look, 0f, LookAhead );
			if ( w.x >= 99f ) continue;
			var lat = new Vector2( w.z, w.w );
			float wide = max( length( lat ), 0.01f );
			bool takes = own ? able > RedirectsOver && mean > 0.3f : hunts || wagers;
			if ( takes && hand.y - now < w.x ) { if ( w.x < chaseIn ) { chaseIn = w.x; chase = -lat / wide * clamp( (wide - (wagers ? BetTo : ChaseTo)) * 1.5f, 0f, 1f ); } }
			else if ( !own ) push += lat / wide * ((1f - wide / Look) * 1.5f * able);
		}

		float rest = max( hand.y - now, 0f );
		bool free = grip.x < 0.5f && now >= grip.z && rest <= dt;
		if ( urgent >= 0 )
		{
			int ball = max( urgent, 0 ), course = (int)(max( court.OrbIs[ball].w, court.Rally[ball].w ) * 64f) + ball * 977;
			float u1 = Random.Float( Random.Hash( h + 20u, (uint)course ) ), u2 = Random.Float( Random.Hash( h + 21u, (uint)course ) );
			float g = (Random.Float( Random.Hash( h + 22u, (uint)course ) ) + Random.Float( Random.Hash( h + 23u, (uint)course ) ) + Random.Float( Random.Hash( h + 24u, (uint)course ) ) - 1.5f) * 2f;
			float off = length( uLat );
			bool bets = u2 < smashy, canSwing = rest <= dt || rest < uHit - 2f * dt, canDodge = max( Court.Ball + Court.Body + DodgeTo - off, 0f ) / (Party.WalkSpeed * 0.8f) + 0.1f < uHit;
			if ( canSwing && (u1 < bold || !canDodge) && !(!bets && able > SidestepOver && canDodge && uHit > 0.35f) )
			{
				float slip = clamp( g * err * (ErrStill + uSpeed / ErrSpeed), -ErrMost, ErrMost );
				float body = Meets( new Vector2( court.Orb[ball].x, court.Orb[ball].y ), new Vector2( court.Orb[ball].z, court.Orb[ball].w ), uSpeed, at, Court.Ball + Court.Body, 0f, Horizon ).x;
				bool late = bets && body < 99f;
				float due = late ? body : uIn, lead = (late ? Court.SmashSeconds * SmashAim : mix( LeadPoor, LeadGood, able )) + slip;
				var aim = Aim( party, court, k, ball, false, h, able, course, now );
				if ( due <= lead + 1.5f * dt && free )
				{
					Grip[k] = new Vector4( 1f, now + Tap, now + Tap + 0.05f, 0f ); Mind[k] = new Vector4( aim.x, aim.y, now + Court.SwingSeconds + 3f * dt, now );
					return new Vector4( aim.x * Steer, aim.y * Steer, 1f, 0f );
				}
				Grip[k] = grip; Mind[k] = mind;
				return uIn < 0.3f ? new Vector4( aim.x * Steer, aim.y * Steer, grip.x, 0f ) : new Vector4( 0f, 0f, grip.x, 0f );
			}
			var aside = off > 0.05f ? uLat / off : new Vector2( court.Orb[ball].w, -court.Orb[ball].z );
			if ( off <= 0.05f && dot( aside, home - at ) < 0f ) aside = -aside;
			Grip[k] = grip; Mind[k] = mind;
			return new Vector4( aside.x, aside.y, grip.x, 0f );
		}
		if ( pass >= 0 && pIn < 0.5f )
		{
			int ball = max( pass, 0 ), course = (pOwn ? (int)(now * 4f) : (int)(max( court.OrbIs[ball].w, court.Rally[ball].w ) * 64f)) + ball * 977;
			float u1 = Random.Float( Random.Hash( h + 20u, (uint)course ) );
			float g = (Random.Float( Random.Hash( h + 22u, (uint)course ) ) + Random.Float( Random.Hash( h + 23u, (uint)course ) ) + Random.Float( Random.Hash( h + 24u, (uint)course ) ) - 1.5f) * 2f;
			if ( (pOwn || u1 < bold) && !(pBets && pIn > BetAhead && chaseIn < 99f) )
			{
				float lead = pOwn ? OwnLead : mix( LeadPoor, LeadGood, able ) + clamp( g * err * (ErrStill + pSpeed / ErrSpeed), -ErrMost, ErrMost );
				var aim = Aim( party, court, k, ball, pOwn, h, able, course, now );
				if ( pIn <= lead + 1.5f * dt && free )
				{
					Grip[k] = new Vector4( 1f, now + Tap, now + Tap + 0.05f, 0f ); Mind[k] = new Vector4( aim.x, aim.y, now + Court.SwingSeconds + 3f * dt, now );
					return new Vector4( aim.x * Steer, aim.y * Steer, 1f, 0f );
				}
				Grip[k] = grip; Mind[k] = mind;
				return new Vector4( aim.x * Steer, aim.y * Steer, grip.x, 0f );
			}
		}
		var want = new Vector2( clamp( (home.x - at.x) * 0.5f, -0.7f, 0.7f ), clamp( (home.y - at.y) * 0.5f, -0.7f, 0.7f ) ) + push;
		if ( chaseIn < 99f ) want = chase;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			var to = Flat( party.At[j] ) - at;
			float far = length( to );
			if ( far < Room ) want -= to / max( far, 0.01f ) * ((Room - far) / Room * 0.8f);
		}
		float most = length( want );
		if ( most > 1f ) want /= most;
		Grip[k] = grip; Mind[k] = mind;
		return new Vector4( want.x, want.y, grip.x, 0f );
	}

	/// <summary>The court's events since the last tick, for the round's ledger: every hit, strike and seat gone.</summary>
	[Rolled]
	void Reads( Court court, float began )
	{
		for ( int e = 0; e < 16; e++ )
		{
			int n = Seen + e;
			if ( n >= court.EventNext ) continue;
			int slot = n % Court.Events, what = (int)court.Event[slot].w, seat = max( (int)court.EventIs[slot].x, 0 );
			if ( what != Court.Hit && what != Court.Struck && what != Court.Gone ) continue;
			float second = max( court.Event[slot].z - began, 0.01f );
			if ( Logged < Logs )
			{
				Log[Logged] = new Vector4( second, what, seat, court.EventIs[slot].y );
				LogIs[Logged] = new Vector4( court.EventIs[slot].z, court.EventIs[slot].w, court.Event[slot].x, court.Event[slot].y );
				Logged++;
			}
			var f = Fate[seat];
			if ( what == Court.Struck ) Fate[seat] = f.x <= 0f ? new Vector4( second, 0f, 0f, f.w ) : f.y <= 0f ? new Vector4( f.x, second, 0f, f.w ) : new Vector4( f.x, f.y, second, f.w );
			if ( what == Court.Gone ) Fate[seat] = new Vector4( Fate[seat].x, Fate[seat].y, Fate[seat].z, second );
		}
		Seen = min( Seen + 16, court.EventNext );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var court = Scene.First<Court>();
		if ( !party.IsValid() || !court.IsValid() || !party.Started || party.Floor != Party.Court || !court.Set ) return;
		bool playing = party.Phase == Party.Play;
		float now = party.Clock, dt = clamp( Time.Delta, 1e-4f, 0.05f );
		if ( Round != court.Round || party.Phase == Party.Intro )
		{
			Round = court.Round; Length = 0f; Seen = 0; Logged = 0;
			for ( int k = 0; k < Party.Max; k++ )
			{
				uint h = Seed( k, party.Luck );
				Mind[k] = Vector4.Zero; Grip[k] = Vector4.Zero; Fate[k] = Vector4.Zero;
				Traits[k] = new Vector4( SkillOf( h ), MeanOf( h ), 0f, 0f );
			}
		}
		if ( playing ) Reads( court, party.PhaseAt - court.TestElapsed );
		if ( court.Winner >= 0 && Length <= 0f ) Length = court.Elapsed;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); Grip[k] = Vector4.Zero; continue; }
			if ( court.Winner >= 0 ) { party.Will( k, new Vector4( 0f, 0f, 0f, k == court.Winner ? 1f : 0f ) ); continue; }
			party.Will( k, Think( party, court, k, now, dt ) );
		}
	}
}
