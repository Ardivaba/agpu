using static Sandbox.Gpu.Glsl;

/// <summary>
/// The pitch's bots. One thread a seat thinks every fraction of a second (slower for a worse player). It reads where
/// each ball will be when it could get to it (its velocity, the bounce off the boards; a falling one's shadow, a
/// moment after it shows) and weighs: a ball rolling at its own line, or lying near it, which it gets goal-side of
/// and clears; a ball to go for, the nearer and the fewer seats nearer it the better, so the two balls and the goals
/// split the floor; a seat to shove; its place to wait. A seat's temper decides how it weighs them: the keeper stays
/// home and clears, the striker goes for whatever it can reach, the poacher waits by the middle for the drop, the
/// brawler shoves whoever is on the ball. Whoever goes for a ball picks a goal for it: the seat with the most points
/// first, then one whose owner is away, one near the ball, one it need not walk round the ball for. OnUpdate walks
/// every seat behind its ball on the line of its shot (round the ball if it is on the wrong side; a worse player
/// barges straight through) and dashes into the ball when the way from itself through the ball is near enough the way it means it to go,
/// and never at its own goal, unless it is clumsy and dashes at it as it stands; lunges at seats, keeps each seat's ledger and tells Party (Party.Will).
/// </summary>
[Title( "Soccer Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 30 )]
public sealed class SoccerBots : GpuComponent
{
	public const int Max = Party.Max, Balls = Soccer.Balls;
	public const int Wait = 0, Defend = 1, Attack = 2, Bash = 3;
	public const int Keeper = 0, Striker = 1, Poacher = 2, Brawler = 3;
	/// <summary>How far behind a ball a seat lines up, how far beside it it goes round, how far a dash reaches, and how near its own line a ball turned away counts as saved.</summary>
	const float Lines = 1.6f, Rounds = 1.3f, Lunge = 3f, SaveWithin = 2f;

	/// <summary>For pictures: every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: every bot holds its nerve this well (0 runs home for any ball on its side, 1 only for one about to go in; below 0: each seat its own).</summary>
	[Property] public float TestNerve { get; set; } = -1f;
	/// <summary>For pictures: every bot has this temper (0 keeper, 1 striker, 2 poacher, 3 brawler; below 0: each seat its own).</summary>
	[Property] public int TestTemper { get; set; } = -1;
	/// <summary>For pictures: the bots play the ball and never shove.</summary>
	[Property] public bool TestCalm { get; set; }

	[Local] public int Live;
	[Local] public bool Set;
	[Buffer( Max )] public Vector4[] Mind;     // the ball it is after (-1: none), Clock of its next thought, what it is doing (Wait .. Bash), the seat it is after (-1: none)
	[Buffer( Max )] public Vector4[] Hand;     // presses the action until, stands hesitating until, Clock it took up what it is doing, unused
	[Buffer( Max )] public Vector4[] Shot;     // the way it means to send the ball (x, z), the seat whose goal that is (-1: a clearance), 1 = it barges straight at the ball
	[Buffer( Max )] public Vector4[] Goal;     // where it waits (x, z); unused
	[Buffer( Max )] public Vector4[] Aim;      // a point it walks straight at (x, z) until; unused
	[Buffer( Max )] public Vector4[] Feet;     // where it last got somewhere (x, z), Clock then, times it was stuck
	[Buffer( Max )] public Vector4[] Hit;      // the seat it dashed at + 1 (0: none, or counted), Clock of that, taunts until, unused
	[Buffer( Max )] public Vector4[] Was;      // Clock of the last kick counted, Clock of the last touch counted, unused
	[Buffer( Max * Balls )] public float[] Danger;  // per seat and ball: Clock the ball was last going in at its goal from close by (0: not, or counted)
	[Buffer( Max )] public Vector4[] Traits;   // its skill, nerve, temper (Keeper .. Brawler), unused
	[Buffer( Max )] public Vector4[] Deeds;    // kicks, touches, goals, own goals
	[Buffer( Max )] public Vector4[] More;     // saves, dashes thrown, dashes that landed, goals against it
	[Buffer( Max )] public Vector4[] Tally;    // thoughts spent keeping its goal, going for a ball, waiting, fighting
	[Buffer( Max )] public int[] Thoughts;

	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	static Vector2 Unit( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }
	static Vector2 Turned( Vector2 v, float turn ) => new Vector2( v.x * cos( turn ) - v.y * sin( turn ), v.x * sin( turn ) + v.y * cos( turn ) );
	static uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 157 + 29), (uint)luck );

	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float NerveOf( uint h ) => TestNerve >= 0f ? clamp( TestNerve, 0f, 1f ) : Random.Float( h + 1u );
	/// <summary>The tempers go round the table from a seat the round's luck picks, so every table has them all.</summary>
	int TemperOf( int k, int luck ) => TestTemper >= 0 ? clamp( TestTemper, Keeper, Brawler ) : (k + clamp( (int)(Random.Float( Random.Hash( 79u, (uint)luck ) ) * 4f), 0, 3 )) % 4;

	/// <summary>Where a ball that rolled to `p` is once the boards have turned it back.</summary>
	static Vector2 Folded( Vector2 p )
	{
		for ( int e = 0; e < 8; e++ )
		{
			float turn = 0.7853982f * e;
			var n = new Vector2( sin( turn ), cos( turn ) );
			float over = dot( p, n ) - (Soccer.Apothem - Soccer.BallRadius);
			if ( over > 0f ) p -= n * (2f * over);
		}
		return p;
	}

	/// <summary>Whether a ball sent from `p` the way `way` goes in at seat k's own goal, the boards aside.</summary>
	static bool Home( Vector2 p, Vector2 way, int k )
	{
		var outward = Soccer.Out( k );
		float going = dot( way, outward );
		if ( going <= 0.08f ) return false;
		var crosses = p + way * ((Soccer.Apothem - dot( p, outward )) / going);
		return abs( dot( crosses, Soccer.Along( k ) ) ) < Soccer.Mouth + 1.3f;
	}

	/// <summary>Seconds until a ball crosses seat k's line inside its goal, as it rolls now (-1: it does not).</summary>
	static float Crosses( Vector2 p, Vector2 go, int k )
	{
		var outward = Soccer.Out( k );
		float going = dot( go, outward );
		if ( going <= 1.5f ) return -1f;
		float takes = (Soccer.Apothem - dot( p, outward )) / going;
		return abs( dot( p + go * takes, Soccer.Along( k ) ) ) < Soccer.Mouth + 1.5f ? takes : -1f;
	}

	[Rolled]
	void Decide( Party party, Soccer soccer, int k, float now )
	{
		var mind = Mind[k];
		if ( now < mind.y || party.Stunned[k] > 0f ) return;
		var hand = Hand[k]; var tally = Tally[k];
		uint h = Seed( k, party.Luck ), r = Random.Hash( h + 9u, (uint)party.Frames );
		int temper = TemperOf( k, party.Luck );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f, nerve = NerveOf( h );
		float brawl = TestCalm ? 0f : temper == Brawler ? 1f : temper == Keeper ? 0.03f : 0.05f + 0.12f * Random.Float( h + 5u );
		float wait = mix( 0.4f, 0.1f, able ) * (0.75f + 0.5f * Random.Float( r + 7u ));
		var at = Flat( party.At[k] ); var outward = Soccer.Out( k ); var line = Soccer.Along( k ); var own = Soccer.GoalAt( k );
		int old = (int)mind.x, was = (int)mind.z, target = (int)mind.w;
		uint epoch = (uint)(int)(now / 1.3f + k * 0.37f);

		int leader = -1, most = -1;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			int has = soccer.Points[j] * 16 - soccer.Rank[j];
			if ( has > most ) { most = has; leader = j; }
		}

		int mode = Wait, ball = -1, seat = -1, aimed = -1;
		float best = 0f, nearest = 1e9f, barges = 0f;
		var way = outward * -1f; var loose = Vector2.Zero;
		bool coming = false;
		for ( int b = 0; b < Balls; b++ )
		{
			var body = soccer.Ball[b]; var go = new Vector2( soccer.BallGo[b].x, soccer.BallGo[b].y );
			int state = (int)body.w;
			if ( state != Soccer.Live && state != Soccer.Falling ) { coming = true; continue; }
			if ( state == Soccer.Falling && now < soccer.BallIs[b].y + mix( 0.55f, 0.1f, able ) ) { coming = true; continue; }
			var lies = new Vector2( body.x, body.y );
			float ahead = state == Soccer.Live ? min( length( lies - at ) / Party.WalkSpeed, 0.8f ) * able : 0f;
			var p = Folded( lies + go * ahead );
			float far = length( p - at ), reach = max( far / Party.WalkSpeed, state == Soccer.Falling ? max( soccer.BallIs[b].z - now, 0f ) : 0f );
			if ( far < nearest ) { nearest = far; loose = p; }
			float crowd = 0f;
			for ( int j = 0; j < party.Players; j++ )
				if ( j != k && party.State[j] == Party.Alive && length( Flat( party.At[j] ) - p ) < far - 0.5f ) crowd += 1f;

			int pick = -1;
			float liked = -1e9f;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				var mouth = Soccer.GoalAt( j );
				float score = (j == leader ? 2.5f + 0.6f * min( soccer.Points[j], 6 ) : 0f) + 0.2f * min( length( Flat( party.At[j] ) - mouth ), 8f ) - (temper == Striker ? 0.4f : 0.25f) * length( mouth - p );
				score -= 1.5f * max( dot( Unit( at - p ), Unit( mouth - p ) ), 0f ) + (Home( p, Unit( mouth - p ), k ) ? 9f : 0f);
				score += Random.Float( Random.Hash( h + 30u + (uint)(j + b * 8), epoch ) ) * 2.5f * (1f - able) + (j == (int)Shot[k].z && b == old ? 0.8f : 0f);
				if ( score > liked ) { liked = score; pick = j; }
			}
			var shot = pick >= 0 ? Unit( Soccer.GoalAt( max( pick, 0 ) ) - p ) : outward * -1f;

			float gap = Soccer.Apothem - dot( lies, outward ), aside = abs( dot( lies, line ) ), crossing = state == Soccer.Live ? Crosses( lies, go, k ) : -1f;
			float keeps = temper == Keeper ? 8f : 3f + 3f * (1f - nerve);
			float urgent = crossing >= 0f && crossing < 2.5f ? 3f - crossing : 0f;
			if ( state == Soccer.Live && gap < keeps && aside < Soccer.Mouth + 2.5f ) urgent = max( urgent, 1f + (keeps - gap) / keeps );
			if ( urgent > 0f )
			{
				float value = 7f + 2f * urgent + (temper == Keeper ? 2f : 0f) - 0.5f * reach + (b == old && was == Defend ? 0.8f : 0f);
				if ( value > best )
				{
					var clear = Unit( Unit( p - own ) + shot * 0.6f );
					best = value; mode = Defend; ball = b; aimed = -1;
					way = dot( clear, outward ) < -0.2f ? clear : outward * -1f;
				}
			}
			float keen = temper == Striker ? 7f : temper == Brawler ? 4.5f : temper == Poacher ? 3f + (length( p ) < 5f || state == Soccer.Falling ? 4f : 0f) : length( p - own ) < 9.5f ? 6f : 0.5f;
			float worth = keen - 1.2f * reach - 1.3f * crowd + Random.Float( Random.Hash( h + 20u + (uint)b, epoch ) ) * 2f * (1f - able) + (b == old && was == Attack ? 0.8f : 0f);
			if ( worth > best && pick >= 0 )
			{
				best = worth; mode = Attack; ball = b; aimed = pick;
				way = Turned( shot, (Random.Float( Random.Hash( h + 40u + (uint)b, epoch ) ) - 0.5f) * 0.5f * (1f - able) );
			}
		}
		barges = mode != Wait && Random.Float( Random.Hash( h + 50u, epoch ) ) < (1f - skill) * 0.45f ? 1f : 0f;

		for ( int j = 0; j < party.Players && brawl > 0f; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive || party.Stunned[j] > 0.1f ) continue;
			var them = Flat( party.At[j] );
			float gap = length( them - at ), onBall = 0f;
			for ( int b = 0; b < Balls; b++ )
				if ( (int)soccer.Ball[b].w == Soccer.Live && length( new Vector2( soccer.Ball[b].x, soccer.Ball[b].y ) - them ) < 2.5f ) onBall = 1f;
			float value = brawl * (onBall > 0f ? 6f : j == leader ? 3.5f : 0f) - 0.6f * gap + Random.Float( r + 60u + (uint)j ) * 1.5f * (1f - able) + (j == target && was == Bash ? 0.8f : 0f);
			if ( gap < 7f && value > best && (mode != Defend || best < 9f) ) { best = value; mode = Bash; seat = j; ball = -1; }
		}

		float sweep = (Random.Float( Random.Hash( h + 41u, epoch ) ) - 0.5f) * 2f;
		var spot = outward * 5f + line * sweep;
		if ( temper == Keeper ) spot = own - outward * 1.8f + line * (clamp( dot( loose, line ), -Soccer.Mouth, Soccer.Mouth ) * 0.7f);
		else if ( temper == Poacher || coming ) spot = Turned( outward, sweep * 0.6f ) * (temper == Poacher ? 2.2f : 3.5f);
		else if ( nearest < 1e8f ) spot = loose + Unit( own - loose ) * (4f + sweep);
		spot = soccer.Kept( spot, k );

		bool changed = mode != was || ball != old || seat != target;
		if ( changed )
		{
			hand.z = now;
			if ( mode != Defend && Random.Float( r + 8u ) < (1f - skill) * 0.12f ) hand.y = now + 0.2f + 0.4f * Random.Float( r + 10u );
		}
		else if ( mode == Bash && now - hand.z > 2.5f ) { mode = Wait; seat = -1; hand.z = now; wait += 1f; }

		if ( mode == Defend ) tally.x += 1f; else if ( mode == Attack ) tally.y += 1f; else if ( mode == Wait ) tally.z += 1f; else tally.w += 1f;
		Thoughts[k]++;
		Mind[k] = new Vector4( ball, now + wait, mode, seat );
		Shot[k] = new Vector4( way.x, way.y, aimed, barges );
		Goal[k] = new Vector4( spot.x, spot.y, 0f, 0f );
		Hand[k] = new Vector4( Hand[k].x, hand.y, hand.z, 0f );
		Tally[k] = tally;
	}

	[Kernel( Threads = Party.Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id )
	{
		var party = Scene.First<Party>(); var soccer = Scene.First<Soccer>();
		int k = (int)id;
		if ( !party.IsValid() || !soccer.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		Decide( party, soccer, k, party.Clock );
	}

	/// <summary>A seat's wish this frame: behind its ball on the line of its shot and through it, round the ball first if it is on the wrong side of it; straight at whoever it is after; to where it waits. It dashes into its ball when it is lined up behind it, and at whoever it is after when they are in reach.</summary>
	Vector2 Walk( Party party, Soccer soccer, int k )
	{
		float now = party.Clock;
		var at = Flat( party.At[k] );
		var mind = Mind[k]; var hand = Hand[k]; var feet = Feet[k];
		uint h = Seed( k, party.Luck );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f;
		int mode = (int)mind.z, ball = (int)mind.x, seat = (int)mind.w;
		var to = new Vector2( Goal[k].x, Goal[k].y );
		float slack = 0.4f;
		bool rethink = false;
		if ( mode == Defend || mode == Attack )
		{
			if ( ball < 0 || ball >= Balls ) rethink = true;
			else
			{
				var body = soccer.Ball[ball];
				int state = (int)body.w;
				if ( state != Soccer.Live && state != Soccer.Falling ) rethink = true;
				else
				{
					var lies = new Vector2( body.x, body.y ); var go = new Vector2( soccer.BallGo[ball].x, soccer.BallGo[ball].y );
					var way = new Vector2( Shot[k].x, Shot[k].y );
					float ahead = state == Soccer.Live ? min( length( lies - at ) / Party.WalkSpeed, 0.8f ) * able : 0f;
					var p = Folded( lies + go * ahead );
					var off = at - p; var side = new Vector2( way.y, -way.x );
					float along = dot( off, way ), across = dot( off, side );
					bool wrong = along > -0.25f && length( off ) < 2.6f && Shot[k].w < 0.5f;
					if ( state == Soccer.Falling ) to = p - way * (Lines + 0.4f);
					else if ( wrong ) to = p + side * (across >= 0f ? Rounds : -Rounds) - way * 0.5f;
					else to = abs( across ) < 0.45f ? p + way * 0.6f : p - way * Lines;
					slack = state == Soccer.Falling ? 0.2f : 0f;

					float gap = length( lies - at );
					bool reaches = state == Soccer.Live && body.z < 1.4f && gap > 0.9f && gap < Lunge - 0.4f * able;
					bool ready = now - party.ActedAt[k] >= Party.DashCooldown && now > hand.x + 0.3f && party.Stunned[k] <= 0f && now >= hand.y;
					bool clumsy = Random.Float( Random.Hash( h + 51u, (uint)(int)(now * 2f) ) ) < (1f - skill) * 0.26f;
					float tight = mode == Defend ? -0.1f : cos( 0.25f + 0.55f * (1f - able) );
					var sends = Unit( lies + go * (gap / Party.DashSpeed) * able - at );
					bool lined = mode == Attack ? dot( sends, way ) > tight : dot( sends, Soccer.Out( k ) ) < 0.1f;
					if ( reaches && ready && (clumsy || (lined && !Home( lies, sends, k ))) )
					{
						Hand[k] = new Vector4( now + 0.1f, hand.y, hand.z, 0f );
						Aim[k] = new Vector4( at.x + sends.x * 4f, at.y + sends.y * 4f, now + 0.25f, 0f );
					}
				}
			}
		}
		else if ( mode == Bash )
		{
			if ( seat < 0 || seat >= Max || party.State[seat] != Party.Alive ) rethink = true;
			else
			{
				var them = Flat( party.At[seat] );
				float gap = length( them - at );
				to = them + Flat( party.Go[seat] ) * (min( gap / Party.DashSpeed, 0.3f ) * able);
				slack = 0f;
				bool ready = now - party.ActedAt[k] >= Party.DashCooldown && party.Stunned[k] <= 0f && now > hand.x + 0.3f && now >= hand.y;
				float reach = Lunge + (1f - able) * 2f * Random.Float( Random.Hash( h + 21u, (uint)(int)(now * 0.7f) ) );
				if ( ready && gap > 1f && gap < reach )
				{
					var wild = Turned( to - at, (Random.Float( Random.Hash( h + 22u, (uint)party.Frames ) ) - 0.5f) * 0.5f * (1f - able) );
					Aim[k] = new Vector4( at.x + wild.x, at.y + wild.y, now + 0.25f, 0f );
					Hand[k] = new Vector4( now + 0.1f, hand.y, hand.z, 0f );
					Hit[k] = new Vector4( seat + 1, now, Hit[k].z, 0f );
					More[k] = new Vector4( More[k].x, More[k].y + 1f, More[k].z, More[k].w );
				}
			}
		}
		if ( rethink ) Mind[k] = new Vector4( mind.x, min( mind.y, now + 0.05f ), mind.z, mind.w );
		if ( now < Aim[k].z ) { to = new Vector2( Aim[k].x, Aim[k].y ); slack = 0f; }

		var leg = to - at;
		float span = length( leg );
		var want = span > slack + 0.05f ? leg * (min( span / 0.5f, 1f ) / span) : Vector2.Zero;
		if ( now < hand.y ) want = Vector2.Zero;
		float push = length( want );
		bool moved = length( at - new Vector2( feet.x, feet.y ) ) > 0.25f;
		if ( moved || push < 0.3f || party.Stunned[k] > 0f ) Feet[k] = new Vector4( moved ? at.x : feet.x, moved ? at.y : feet.y, now, feet.w );
		else if ( now - feet.z > 0.5f )
		{
			var heading = Unit( leg );
			var round = soccer.Kept( at + new Vector2( heading.y, -heading.x ) * (Random.Float( Random.Hash( (uint)(k + 3), (uint)party.Frames ) ) < 0.5f ? 1.6f : -1.6f), k );
			Feet[k] = new Vector4( at.x, at.y, now, feet.w + 1f );
			Aim[k] = new Vector4( round.x, round.y, now + 0.35f, 0f );
			Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + 0.05f ), Mind[k].z, Mind[k].w );
		}
		return want;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var soccer = Scene.First<Soccer>();
		bool here = party.IsValid() && soccer.IsValid() && party.Started && party.Floor == Party.Soccer && soccer.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing ? Party.Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true;
			for ( int k = 0; k < Party.Max; k++ )
			{
				uint h = Seed( k, party.Luck );
				Mind[k] = new Vector4( -1f, now + 0.2f + 0.05f * k + 0.5f * Random.Float( h + 2u ), Wait, -1f );
				Hand[k] = Vector4.Zero; Aim[k] = Vector4.Zero; Hit[k] = Vector4.Zero; Shot[k] = new Vector4( 0f, 1f, -1f, 0f ); Thoughts[k] = 0;
				Goal[k] = new Vector4( party.At[k].x, party.At[k].z, 0f, 0f ); Feet[k] = new Vector4( party.At[k].x, party.At[k].z, now, 0f );
				Was[k] = new Vector4( soccer.Foot[k].x, soccer.Foot[k].w, 0f, 0f );
				Traits[k] = new Vector4( SkillOf( h ), NerveOf( h ), TemperOf( k, party.Luck ), 0f );
				Deeds[k] = Vector4.Zero; More[k] = Vector4.Zero; Tally[k] = Vector4.Zero;
				for ( int b = 0; b < Balls; b++ ) Danger[k * Balls + b] = 0f;
			}
		}
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( !playing || party.State[k] != Party.Alive ) continue;
			var foot = soccer.Foot[k]; var was = Was[k]; var score = soccer.Tally[k];
			bool scored = score.x > Deeds[k].z + 0.5f;
			float kicks = Deeds[k].x + (foot.x > was.x ? 1f : 0f), touches = Deeds[k].y + (foot.w > was.y + 0.25f ? 1f : 0f);
			Was[k] = new Vector4( max( foot.x, was.x ), foot.w > was.y + 0.25f ? foot.w : was.y, 0f, 0f );
			Deeds[k] = new Vector4( kicks, touches, score.x, score.z );
			float saves = More[k].x;
			var outward = Soccer.Out( k );
			for ( int b = 0; b < Balls; b++ )
			{
				var body = soccer.Ball[b];
				var lies = new Vector2( body.x, body.y ); var go = new Vector2( soccer.BallGo[b].x, soccer.BallGo[b].y );
				float gap = Soccer.Apothem - dot( lies, outward ), going = dot( go, outward );
				bool close = (int)body.w == Soccer.Live && gap < SaveWithin && abs( dot( lies, Soccer.Along( k ) ) ) < Soccer.Mouth + 1f;
				if ( close && going > 1f ) Danger[k * Balls + b] = now;
				else if ( Danger[k * Balls + b] > 0f && (int)body.w == Soccer.Live && going < -0.5f && (int)soccer.BallIs[b].x == k && now - Danger[k * Balls + b] < 0.6f ) { saves += 1f; Danger[k * Balls + b] = 0f; }
				else if ( now - Danger[k * Balls + b] > 0.6f ) Danger[k * Balls + b] = 0f;
			}
			float landed = 0f;
			int victim = (int)Hit[k].x - 1;
			if ( victim >= 0 )
			{
				if ( party.Stunned[victim] > 0.2f && length( Flat( party.At[victim] ) - Flat( party.At[k] ) ) < 3.5f )
				{
					landed = 1f;
					Hit[k] = new Vector4( 0f, Hit[k].y, Random.Float( Random.Hash( (uint)(party.Frames + k), 23u ) ) < 0.3f ? now + 1.2f : Hit[k].z, 0f );
				}
				else if ( now - Hit[k].y > 0.6f ) Hit[k] = new Vector4( 0f, Hit[k].y, Hit[k].z, 0f );
			}
			More[k] = new Vector4( saves, More[k].y, More[k].z + landed, score.y );
			if ( scored ) Hit[k] = new Vector4( Hit[k].x, Hit[k].y, now + 1.2f, 0f );
		}
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); continue; }
			var want = Walk( party, soccer, k );
			bool taunts = now < Hit[k].z && now > Hit[k].z - 0.9f;
			party.Will( k, new Vector4( want.x, want.y, now < Hand[k].x ? 1f : 0f, taunts ? 1f : 0f ) );
		}
	}
}
