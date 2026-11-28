using static Sandbox.Gpu.Glsl;

/// <summary>
/// The dirt track's bots. One thread a seat, every frame. Every fraction of a second (slower for a worse rider) each
/// looks up the course as far as its speed and skill reach and weighs the four lanes: a cooler by how hot it runs, a
/// booster, mud, oil it has seen or has not, a ramp by its nerve and skill, whoops by whether it has the engine left
/// to skim them, a rider down in the way, the bike it would run into or be held up behind, the tow behind a faster
/// one, the rider with its front wheel up whom it could ride down, the one it could ride beside until they lift
/// theirs, and the one closing whom it could block. It changes lane a push at a time, never up the side of a ramp. It rides
/// wide open until its engine is as hot as it dares, keeps enough in hand for the whoops ahead, burns what it has
/// when a cooler is near enough to make, and now and then does not care at all; in the air it works out where it
/// comes down and tips the bike to the ground's slope there, or gets that wrong. It lifts its front wheel as high as
/// its skill and nerve let it hold, lets it down when someone rides close beside, brakes it back from the balance,
/// and now and then lets it go over. It changes lane into whoever rides beside it with their wheel up, by its
/// mischief: sooner the leader, whoever plays, and soonest whoever last put it down. It times the gate by its skill and rides a
/// little below or above itself by how far it is from whoever plays. OnUpdate tells Party (Party.Will) and keeps the
/// round's ledger from what the rules say happened.
/// </summary>
[Title( "Moto Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 34 )]
public sealed class MotoBots : GpuComponent
{
	public const int Max = Party.Max;
	public const int Wait = 0, Cruise = 1, Pass = 2, Block = 3, Dodge = 4, Fetch = 5, Avoid = 6, Hunt = 7, Air = 8, Down = 9, Stall = 10;
	public const int ByLanding = 0, ByWall = 1, ByShove = 2, ByRider = 3;
	public const float Shift = 0.3f, Shut = 3.5f, Dares = 0.33f, Brim = 0.97f;

	/// <summary>Every bot rides this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>Every bot has this much nerve for ramps, traffic and the wall (0..1; below 0: each seat its own).</summary>
	[Property] public float TestNerve { get; set; } = -1f;
	/// <summary>Every bot rides others down this readily (0..1; below 0: each seat its own).</summary>
	[Property] public float TestMischief { get; set; } = -1f;
	/// <summary>Every bot is this careless of its engine's heat (0..1; below 0: each seat its own).</summary>
	[Property] public float TestTemper { get; set; } = -1f;
	/// <summary>How much the bots ride below themselves ahead of whoever plays and above behind (0: not at all).</summary>
	[Property] public float Band { get; set; } = 1f;

	[Local] public int Live;
	[Local] public bool Set;
	[Local] public float EventSeen;           // Clock of the newest of the track's events already counted
	[Buffer( Max )] public Vector4[] Who;      // the seat's character: skill, nerve, mischief, temper
	[Buffer( Max )] public Vector4[] Mind;     // Clock of its next look up the course, what it has made its mind up to do (Cruise .. Hunt), the lane it weighed best, how it is banded -1..1 (above 0: it is behind and pushes)
	[Buffer( Max )] public Vector4[] Aim;      // the lane it means to be in, 1 = it rides as it likes, 0 = it eases, -1 = it brakes, metres to the cooler it will reach (-1: none), the side it likes (-1 toward lane 0, 1)
	[Buffer( Max )] public Vector4[] Launch;   // seconds after the gate drops it means to open the throttle (below 0: before), 1 = that is so early its wheel will spin, 1 = it has, seconds after the gate it did
	[Buffer( Max )] public Vector4[] Stick;    // Clock it pushes across until, the way (-1 toward lane 0, 1), Clock from which it may push again, the lane it was in when it pushed
	[Buffer( Max )] public Vector4[] Fly;      // 1 = it flew last frame, the pitch it flies for, metres along the course it means to come down, radians it will be off the landing's slope (below -0.4: nose heavy)
	[Buffer( Max )] public Vector4[] Engine;   // 1 = it is letting the engine cool, how hot it lets it get just now, 1 = it holds the throttle open for what is ahead, 1 = it does not care just now
	[Buffer( Max )] public Vector4[] Foot;     // Clock its mark drew alongside, the seat it means to kick (-1: none), the side that is on (-1 toward lane 0, 1), holds the action until
	[Buffer( Max )] public Vector4[] Seen;     // Clock from which its places are counted, its place last frame, how much it wants to kick its mark, the fastest it has gone
	[Buffer( Max )] public Vector4[] Deeds;    // places taken, places lost, kicks it pressed, pushes across
	[Buffer( Max )] public Vector4[] Moves;    // lanes it made for: all, for a cooler or a booster, round mud, oil, whoops, a ramp or a rider down, to pass
	[Buffer( Max )] public Vector4[] Brawl;    // lanes it made for: to line up a kick, to block, away from a kicker beside the wall; times it braked for what it could not get round
	[Buffer( Max )] public Vector4[] Slips;    // landings it set up nose heavy, stretches it rode not caring for the heat, lanes it wandered into, starts so early the wheel spun
	[Buffer( Max )] public Vector4[] Jumps;    // flights, landed on both wheels, landed losing speed, landed in a crash
	[Buffer( Max )] public Vector4[] Kicks;    // kicks thrown, that struck a rider, that put one down, times it was kicked
	[Buffer( Max )] public Vector4[] Hot;      // times it overheated, coolers it took, boosters, seconds wide open
	[Buffer( Max )] public Vector4[] Falls;    // crashes: landing, kicked into the wall, kicked while it wobbled, into a rider down
	[Buffer( Max )] public Vector4[] Took;     // times in mud, slipped on oil, wobbled, was shoved a lane
	[Buffer( Max )] public Vector4[] Led;      // metres led, seconds led, seconds carried at the picture's left, seconds off the bike or stalled
	[Buffer( Max )] public Vector4[] Fate;     // its last crash: metres along the course, the lane, what it was doing (Cruise ..), how fast it was going
	[Buffer( Max )] public Vector4[] Grudge;   // the seat that last put it down (-1: none), Clock it bears that until, times it was put down by a kick, why it last crashed (ByLanding ..; -1: it has not)
	[Buffer( Max )] public Vector4[] Past;     // last frame: what it was doing (Moto.Riding ..), its speed, Clock of its last kick, seconds whoops have shaken it
	[Buffer( Max )] public Vector4[] Wish;     // what it tells Party (x, z, the action), and the pitch it flies for
	[Buffer( Max )] public float[] Sated;      // Clock until which it has had its fill of kicking, having just put a rider down
	[Buffer( Max )] public int[] Carried;      // 1 = it is so far back that the picture carries it
	[Buffer( Max )] public int[] Thoughts;
	[Buffer( Max )] public int[] Doing;        // what it is doing this frame (Wait .. Stall)

	static uint Seed( Party party, int k ) => Random.Hash( (uint)(k * 97 + 41), (uint)party.Luck );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float NerveOf( uint h ) => TestNerve >= 0f ? clamp( TestNerve, 0f, 1f ) : Random.Float( h + 1u );
	float MischiefOf( uint h ) { float m = Random.Float( h + 2u ); return TestMischief >= 0f ? clamp( TestMischief, 0f, 1f ) : clamp( m * m * 1.15f, 0f, 1f ); }
	float TemperOf( uint h ) => TestTemper >= 0f ? clamp( TestTemper, 0f, 1f ) : Random.Float( h + 3u );

	static float Of( Vector4 v, int i ) => i == 0 ? v.x : i == 1 ? v.y : i == 2 ? v.z : v.w;
	static Vector4 With( Vector4 v, int i, float f ) => new Vector4( i == 0 ? f : v.x, i == 1 ? f : v.y, i == 2 ? f : v.z, i == 3 ? f : v.w );
	static bool Off( int state ) => state == Moto.Tumbling || state == Moto.Running || state == Moto.Mounting;
	static bool Outer( int lane ) => lane <= 0 || lane >= MotoTable.Lanes - 1;

	/// <summary>The next piece of either kind in a lane that has not been passed and begins no further than `within` (-1: none).</summary>
	[Rolled]
	static int Find( int a, int b, float s, int lane, int first, float within )
	{
		int found = -1;
		for ( int n = 0; n < Moto.Window; n++ )
		{
			int i = first + n;
			if ( found >= 0 || i >= MotoTable.Pieces || (MotoTable.In[i] >> lane & 1) == 0 ) continue;
			int kind = MotoTable.Kind[i];
			if ( (kind != a && kind != b) || MotoTable.At[i] + MotoTable.Long[i] < s || MotoTable.At[i] - s > within ) continue;
			found = i;
		}
		return found;
	}

	/// <summary>Whether the ground of a lane stands too high beside the lane next to it for a bike to slide across, where one going this fast would cross.</summary>
	static bool Steps( float s, float speed, int from, int to, int first )
	{
		float a = s + speed * 0.05f, b = s + speed * 0.11f, c = s + speed * 0.18f, most = Moto.StepUp - 0.1f;
		return Moto.Ground( a, to, first ) > Moto.Ground( a, from, first ) + most || Moto.Ground( b, to, first ) > Moto.Ground( b, from, first ) + most || Moto.Ground( c, to, first ) > Moto.Ground( c, from, first ) + most;
	}

	/// <summary>How much a seat is worth riding down: the leader, whoever plays, whoever last put this one down.</summary>
	float Worth( Party party, Moto moto, int k, int j, float now ) => 0.4f + (moto.Rank[j] == 0 ? 0.3f : 0f) + (party.Bot[j] == 0 ? 0.25f : 0f) + ((int)Grudge[k].x == j && now < Grudge[k].y ? 0.7f : 0f);

	/// <summary>What a lane costs this rider now: the course's pieces in it, the riders in it and the ground on the way to it, the kick it sets up (below 0), the kick it invites beside the wall less the door it shuts on whoever is closing.</summary>
	[Rolled]
	Vector4 Weigh( Party party, Moto moto, int k, uint h, int l, int lane, int first, float s, float speed, float heat, float far, float able, float nerve, float mischief, float now )
	{
		int steps = abs( l - lane );
		float from = s + steps * speed * Shift, pieces = 0f, riders = 0f, fight = 0f, wall = 0f;
		for ( int n = 0; n < Moto.Window; n++ )
		{
			int i = first + n;
			if ( i >= MotoTable.Pieces || (MotoTable.In[i] >> l & 1) == 0 ) continue;
			float at = MotoTable.At[i], end = at + MotoTable.Long[i], high = MotoTable.High[i];
			if ( end < from || at > s + far ) continue;
			int kind = MotoTable.Kind[i];
			float near = 1f - 0.5f * clamp( (at - s) / far, 0f, 1f );
			if ( kind == MotoTable.Cooler ) pieces -= near * (heat > 0.25f ? 0.5f + 3f * heat : 0.1f);
			else if ( kind == MotoTable.Booster ) pieces -= near * 1.1f;
			else if ( kind == MotoTable.Mud ) pieces += near * (1.6f + heat);
			else if ( kind == MotoTable.Oil ) pieces += Random.Float( Random.Hash( h + 60u, (uint)i ) ) < (1f - able) * 0.3f ? 0f : near * 1.6f;
			else if ( kind == MotoTable.Ramp || kind == MotoTable.Double ) pieces += near * ((high - 0.9f) * (1f - nerve) * 1.3f + (kind == MotoTable.Double ? 0.35f * (1f - able) : 0f) - 0.3f * able - 0.3f * nerve);
			else if ( kind == MotoTable.Whoops )
			{
				bool skims = able > 0.25f && heat + Moto.HeatOpen * (end - max( at, s ) + 0.5f * max( at - s, 0f )) / Moto.Open < Brim - 0.02f && (at > s + 3f || speed >= Moto.SkimFrom);
				pieces += near * (skims ? 0.2f : 1.5f);
			}
		}
		if ( steps > 0 && Steps( s + (steps - 1) * speed * Shift, speed, l + (lane > l ? 1 : -1), l, first ) ) riders += 4f;
		for ( int j = 0; j < Loop.Rolled( party.Players ); j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			var theirs = moto.Bike[j]; var doing = moto.Ride[j];
			int state = (int)doing.x, at = Moto.LaneOf( theirs.z ), to = clamp( (int)(doing.z + 0.5f), 0, MotoTable.Lanes - 1 );
			float ds = theirs.x - s, dr = moto.Rider[j].x - s;
			bool here = at == l || to == l;
			if ( Off( state ) )
			{
				float lies = state == Moto.Mounting ? 0f : state == Moto.Tumbling ? max( Moto.TumbleSeconds - (now - doing.y), 0f ) + Moto.RunMost : max( Moto.RunMost - (now - doing.y), 0f ), reach = 2.5f + speed * min( lies, Moto.ObstacleFor );
				if ( lies > 0f && ((at == l && ds > -0.5f && ds < reach) || (Moto.LaneOf( moto.Rider[j].z ) == l && dr > -0.5f && dr < reach)) ) riders += 5f;
				continue;
			}
			bool stalled = state == Moto.Stalled;
			float pace = max( moto.BikeGo[j].x, 0f );
			if ( here )
			{
				if ( abs( ds ) < 1.15f * Moto.Long && l != lane ) riders += moto.Wheeling( j ) && now >= moto.Spur[j].w ? -1f - 3f * mischief : 4f;
				else if ( ds > 0f && ds < 2.5f + (speed - pace) * 1.3f && speed > pace + 0.3f ) riders += stalled ? 2.5f : 1.3f;
				else if ( ds > Moto.Long && ds < Moto.DraftTo && !stalled ) riders -= 0.4f;
				else if ( ds < -Moto.Long && ds > -6f && pace > speed + 0.4f && l != lane ) wall -= 0.5f * (0.5f * nerve + 0.5f * mischief);
				if ( abs( ds ) < 5f ) riders += 0.25f;
			}
			if ( mischief > 0.3f && state == Moto.Riding && ds > -1f && ds < 5f && abs( at - l ) == 1 ) fight -= 0.5f * mischief * Worth( party, moto, k, j, now );
		}
		return new Vector4( pieces, riders, fight, wall );
	}

	/// <summary>The look up the course: the lane that is best for this rider now and why, whether to ease or brake, the cooler it can count on.</summary>
	[Rolled]
	void Plan( Party party, Moto moto, int k, uint h, float skill, float nerve, float mischief, float now )
	{
		var mind = Mind[k];
		if ( now < mind.x || !moto.Opened ) return;
		var bike = moto.Bike[k]; var ride = moto.Ride[k]; var aim = Aim[k];
		int state = (int)ride.x, lane = clamp( (int)(ride.z + 0.5f), 0, MotoTable.Lanes - 1 ), wanted = clamp( (int)(aim.x + 0.5f), 0, MotoTable.Lanes - 1 );
		float s = bike.x, speed = max( moto.BikeGo[k].x, 0f ), heat = ride.w, lead = -1e9f;
		for ( int j = 0; j < Loop.Rolled( party.Players ); j++ )
			if ( party.State[j] == Party.Alive && party.Bot[j] == 0 ) lead = max( lead, moto.Bike[j].x );
		float off = lead > -1e8f ? s - lead : 0f;
		float band = smoothstep( 3f, 14f, -off ) - smoothstep( 3f, 14f, off );
		bool carried = moto.Owed[k] > 0f;
		Carried[k] = carried ? 1 : 0;
		uint r = Random.Hash( h + 9u, (uint)party.Frames );
		float able = clamp( (skill - 0.35f) / 0.65f + 0.3f * band * Band, 0f, 1f );
		float wait = mix( 0.3f, 0.09f, able ) * (0.75f + 0.5f * Random.Float( r + 7u ));
		if ( Random.Float( r + 8u ) < (1f - skill) * 0.05f ) wait += 0.2f + 0.3f * Random.Float( r + 10u );
		Thoughts[k]++;
		if ( Off( state ) || state == Moto.Stalled || state == Moto.Flying )
		{
			Mind[k] = new Vector4( now + wait, mind.y, lane, band ); Aim[k] = new Vector4( lane, 1f, -1f, aim.w );
			return;
		}
		if ( carried ) { nerve = min( nerve, 0.4f ); mischief = min( mischief, 0.25f ); }

		int first = moto.Near( s );
		float far = clamp( speed * mix( 1.1f, 2.4f, able ), 7f, 26f );
		var road = Vector4.Zero; var crowd = Vector4.Zero; var brawl = Vector4.Zero; var walls = Vector4.Zero;
		int best = lane;
		float least = 1e9f;
		for ( int l = 0; l < MotoTable.Lanes; l++ )
		{
			var w = Weigh( party, moto, k, h, l, lane, first, s, speed, heat, far, able, nerve, mischief, now );
			float total = w.x + w.y + w.z + w.w + abs( l - lane ) * (0.3f + 0.25f * (1f - nerve)) - (l == wanted ? 0.25f : 0f) - aim.w * (l - 1.5f) * 0.1f + (Outer( l ) ? 0.2f : 0f) + 0.3f * (1f - able) * Random.Float( r + 20u + (uint)l );
			road = With( road, l, w.x ); crowd = With( crowd, l, w.y ); brawl = With( brawl, l, w.z ); walls = With( walls, l, w.w );
			if ( total < least ) { least = total; best = l; }
		}
		var slips = Slips[k];
		if ( best == lane && Random.Float( r + 3u ) < (1f - able) * 0.03f )
		{
			int stray = clamp( lane + (Random.Float( r + 4u ) < 0.5f ? -1 : 1), 0, MotoTable.Lanes - 1 );
			if ( stray != lane && Of( crowd, stray ) < Shut && Of( road, stray ) < 1f ) { best = stray; slips.z += 1f; }
		}
		int step = best == lane ? lane : lane + (best > lane ? 1 : -1), other = lane - (step - lane);
		bool trapped = false;
		if ( step != lane && Of( crowd, step ) >= Shut )
		{
			bool shut = Of( crowd, lane ) >= Shut;
			best = shut && other >= 0 && other < MotoTable.Lanes && Of( crowd, other ) < Shut ? other : lane;
			trapped = shut && best == lane;
		}
		else if ( best == lane && Of( crowd, lane ) >= Shut ) trapped = true;

		int doing = Cruise;
		if ( best != lane )
		{
			float byRoad = Of( road, lane ) - Of( road, best ), byCrowd = Of( crowd, lane ) - Of( crowd, best ), byBrawl = Of( brawl, lane ) - Of( brawl, best ), byWall = Of( walls, lane ) - Of( walls, best );
			float most = max( max( byRoad, byCrowd ), max( byBrawl, byWall ) );
			doing = most == byWall ? (Of( walls, best ) < 0f ? Block : Dodge) : most == byBrawl ? Hunt : most == byRoad ? (Of( road, best ) < -0.3f ? Fetch : Avoid) : Of( crowd, lane ) >= Shut ? Avoid : Pass;
		}
		else if ( Of( brawl, lane ) < -0.2f ) doing = Hunt;
		if ( best != wanted && best != lane )
		{
			Moves[k] += new Vector4( 1f, doing == Fetch ? 1f : 0f, doing == Avoid ? 1f : 0f, doing == Pass ? 1f : 0f );
			Brawl[k] += new Vector4( doing == Hunt ? 1f : 0f, doing == Block ? 1f : 0f, doing == Dodge ? 1f : 0f, 0f );
		}
		float cap = 1f;
		if ( trapped ) { cap = -1f; if ( aim.y > -0.5f ) Brawl[k] += new Vector4( 0f, 0f, 0f, 1f ); }
		else if ( best == lane && Of( crowd, lane ) > 1f ) cap = 0f;
		else if ( nerve < 0.3f && Find( MotoTable.Ramp, MotoTable.Double, s, best, first, speed * 0.9f + 2f ) >= 0 ) cap = 0f;
		int cooler = best == lane ? Find( MotoTable.Cooler, MotoTable.Cooler, s, lane, first, far + 14f ) : -1;
		Mind[k] = new Vector4( now + wait, doing, best, band );
		Aim[k] = new Vector4( best, cap, cooler >= 0 ? max( MotoTable.At[max( cooler, 0 )] - s, 0f ) : -1f, aim.w );
		Slips[k] = slips;
	}

	/// <summary>The wish this frame: the gate, the push across, the throttle by the engine's heat and what is ahead, the bike's pitch in the air, the kick.</summary>
	[Rolled]
	void Act( Party party, Moto moto, int k, uint h, float skill, float nerve, float mischief, float temper, float now )
	{
		var bike = moto.Bike[k]; var go = moto.BikeGo[k]; var ride = moto.Ride[k];
		var mind = Mind[k]; var aim = Aim[k]; var launch = Launch[k]; var stick = Stick[k]; var fly = Fly[k]; var engine = Engine[k]; var foot = Foot[k]; var seen = Seen[k]; var deeds = Deeds[k]; var slips = Slips[k];
		int state = (int)ride.x, lane = clamp( (int)(ride.z + 0.5f), 0, MotoTable.Lanes - 1 ), over = Moto.LaneOf( bike.z );
		float s = bike.x, speed = max( go.x, 0f ), hot = ride.w;
		float able = clamp( (skill - 0.35f) / 0.65f + 0.3f * mind.w * Band, 0f, 1f );

		if ( moto.Elapsed < Moto.Lights + launch.x )
		{
			Seen[k] = new Vector4( now + 2.5f, moto.Rank[k], 0f, 0f );
			Doing[k] = Wait; Wish[k] = Vector4.Zero;
			return;
		}
		if ( launch.z < 0.5f )
		{
			if ( launch.y > 0.5f ) slips.w += 1f;
			Launch[k] = new Vector4( launch.x, launch.y, 1f, moto.Elapsed - Moto.Lights ); Slips[k] = slips;
		}
		if ( !moto.Opened )
		{
			Seen[k] = new Vector4( now + 2.5f, moto.Rank[k], 0f, 0f );
			Doing[k] = Wait; Wish[k] = new Vector4( 1f, 0f, 0f, 0f );
			return;
		}

		int rank = moto.Rank[k], last = (int)seen.y;
		if ( now >= seen.x && rank != last ) deeds += new Vector4( max( last - rank, 0 ), max( rank - last, 0 ), 0f, 0f );
		seen.y = rank; seen.w = max( seen.w, speed );

		if ( Off( state ) || state == Moto.Stalled )
		{
			fly.x = 0f; engine.x = 0f; engine.z = 0f;
			Stick[k] = new Vector4( 0f, 0f, now + 0.25f, lane ); Fly[k] = fly; Engine[k] = engine; Foot[k] = new Vector4( now, -1f, 0f, foot.w ); Seen[k] = seen; Deeds[k] = deeds;
			Doing[k] = state == Moto.Stalled ? Stall : Down; Wish[k] = Vector4.Zero;
			return;
		}

		int first = moto.Near( s );
		if ( state == Moto.Flying )
		{
			if ( fly.x < 0.5f )
			{
				uint e = Random.Hash( h + 24u, (uint)(int)s );
				bool heavy = Random.Float( e ) < pow( 1f - able, 1.5f ) * 0.14f;
				fly.w = heavy ? -0.5f - 0.3f * Random.Float( e + 2u ) : (Random.Float( e + 1u ) - 0.5f) * (1f - able) * 0.4f;
				if ( heavy ) slips.x += 1f;
			}
			float t = 0f, lands = s + go.x * 0.5f, above = 0f;
			bool hit = false;
			for ( int n = 0; n < 24; n++ )
			{
				t += 0.05f;
				float x = s + go.x * t, d = bike.y + go.y * t - 0.5f * Moto.Gravity * t * t - Moto.Ground( x, over, first );
				if ( !hit && d <= 0f ) { hit = true; lands = x - go.x * 0.05f * (-d / max( above - d, 1e-3f )); }
				above = d;
			}
			float slope = (atan( Moto.Grade( lands - 0.5f, over, first ) ) + 2f * atan( Moto.Grade( lands, over, first ) ) + atan( Moto.Grade( lands + 0.5f, over, first ) )) * 0.25f;
			bool heavy2 = fly.w < -0.45f;
			float want = clamp( slope + fly.w, Moto.NoseDown, Moto.NoseUp ), nose = bike.w + go.w * mix( 0f, 0.1f, able ), dead = heavy2 ? 0.05f : mix( 0.2f, 0.05f, able );
			float tip = nose > want + dead ? 1f : nose < want - dead ? -1f : 0f;
			fly.x = 1f; fly.y = want; fly.z = lands; engine.z = 0f;
			Stick[k] = new Vector4( 0f, 0f, now + 0.1f, lane ); Fly[k] = fly; Engine[k] = engine; Foot[k] = new Vector4( now, -1f, 0f, foot.w ); Seen[k] = seen; Deeds[k] = deeds; Slips[k] = slips;
			Doing[k] = Air; Wish[k] = new Vector4( tip, 0f, 0f, want );
			return;
		}
		fly.x = 0f;

		int mark = -1;
		float most = 0f, side = 0f;
		bool carried = Carried[k] != 0, crowded = false;
		for ( int j = 0; j < Loop.Rolled( party.Players ); j++ )
		{
			if ( j == k || party.State[j] != Party.Alive || !moto.Aboard( j ) ) continue;
			var theirs = moto.Bike[j];
			int at = Moto.LaneOf( theirs.z );
			float ds = theirs.x - s, soon = ds + (moto.BikeGo[j].x - go.x) * 0.12f;
			if ( abs( at - over ) != 1 || abs( theirs.y - bike.y ) > 0.8f * Moto.Tall ) continue;
			if ( !carried && abs( ds ) < Moto.Long + mix( 2.2f, 0.5f, nerve ) ) crowded = true;
			if ( !moto.Wheeling( j ) || now < moto.Spur[j].w ) continue;
			float worth = 0.3f + 0.5f * mischief * Worth( party, moto, k, j, now );
			if ( abs( ds ) < 0.9f * Moto.Long && abs( soon ) < 0.8f * Moto.Long && worth > most ) { most = worth; mark = j; side = at > over ? 1f : -1f; }
		}
		if ( most < Dares || (carried && most < 0.6f) || now - moto.GoAt < 2f || now < Sated[k] ) mark = -1;
		if ( mark >= 0 && Random.Float( Random.Hash( h + 80u + (uint)mark, (uint)(int)(now / 6f + k * 0.3f) ) ) > 0.4f + (most - Dares) * 1.5f ) mark = -1;
		bool swerves = false;
		if ( mark < 0 || (int)foot.y != mark ) foot = new Vector4( now, mark, side, foot.w );
		else if ( now - foot.x > mix( 0.3f, 0.08f, able ) && now > foot.w + 0.4f && !Steps( s, speed, over, clamp( over + (int)side, 0, MotoTable.Lanes - 1 ), first ) ) { foot.w = now + 0.3f; foot.z = side; deeds.z += 1f; swerves = true; }
		seen.z = most;
		bool hunting = now < foot.w;

		int to = clamp( (int)(aim.x + 0.5f), 0, MotoTable.Lanes - 1 );
		float gap = mix( 0.2f, 0.08f, able );
		if ( swerves ) stick = new Vector4( now + 0.14f, side, now + 0.14f + gap, lane );
		if ( now < stick.x && lane != (int)stick.w ) stick = new Vector4( now, stick.y, now + gap, stick.w );
		if ( !hunting && now >= stick.x && now >= stick.z && to != lane && !Steps( s, speed, lane, lane + (to > lane ? 1 : -1), first ) ) { stick = new Vector4( now + 0.14f, to > lane ? 1f : -1f, now + 0.14f + gap, lane ); deeds.w += 1f; }
		float across = now < stick.x ? stick.y : 0f;

		bool careless = !carried && Random.Float( Random.Hash( h + 33u, (uint)(int)(now / 3f + k * 0.41f) ) ) < temper * temper * 0.25f;
		if ( careless && engine.w < 0.5f ) slips.y += 1f;
		engine.w = careless ? 1f : 0f;
		int under = Moto.Under( s, over, first ), whoops = Find( MotoTable.Whoops, MotoTable.Whoops, s, lane, first, 16f ), ramp = Find( MotoTable.Ramp, MotoTable.Double, s, lane, first, 9f );
		bool mud = under >= 0 && MotoTable.Kind[max( under, 0 )] == MotoTable.Mud;
		float lift = mix( 0.72f, 0.9f, able ) + 0.06f * temper + 0.05f * mind.w * Band - (mud ? 0.15f : 0f);
		bool must = false;
		if ( whoops >= 0 && able > 0.25f )
		{
			float at = MotoTable.At[max( whoops, 0 )], ahead = max( at - s, 0f ), through = Moto.HeatOpen * (at + MotoTable.Long[max( whoops, 0 )] - max( at, s )) / Moto.Open;
			if ( ahead <= 0f ) must = speed >= Moto.SkimFrom - 0.2f;
			else
			{
				lift = min( lift, Brim - 0.03f - through );
				must = (ahead < 8f || (speed < Moto.SkimFrom + 0.6f && ahead < 12f)) && hot + through + Moto.HeatOpen * ahead / max( speed, Moto.Cruise ) < Brim - 0.01f;
			}
		}
		if ( ramp >= 0 && nerve >= 0.3f && able > 0.3f && hot < 0.92f ) must = true;
		bool makes = aim.z >= 0f && hot + Moto.HeatOpen * (mud ? Moto.MudHeat : 1f) * 1.15f * aim.z / max( speed, Moto.Cruise ) < Brim - 0.02f;
		if ( hot >= lift ) engine.x = 1f;
		else if ( hot < lift - mix( 0.25f, 0.1f, temper ) ) engine.x = 0f;
		engine.y = lift; engine.z = must || makes ? 1f : 0f;
		float throttle = careless || must || makes || engine.x < 0.5f ? 1f : 0f;
		if ( !careless && hot >= Brim ) throttle = 0f;
		float eased = -mind.w * Band;
		if ( !must && eased > 0.3f && fract( now * 0.5f + k * 0.37f ) < 0.3f * eased ) throttle = min( throttle, 0f );
		if ( aim.y < -0.5f || (aim.y < 0.5f && !must) ) throttle = min( throttle, aim.y );

		float wheel = moto.Wheel[k].x, spin = moto.Wheel[k].y;
		bool sloppy = Random.Float( Random.Hash( h + 37u, (uint)(int)(now / 2.5f + k * 0.29f) ) ) < (1f - able) * 0.1f;
		bool rough = mud || (whoops >= 0 && MotoTable.At[max( whoops, 0 )] - s < speed * 0.6f) || (ramp >= 0 && nerve < 0.5f && MotoTable.At[max( ramp, 0 )] - s < speed * 0.5f);
		float reach = throttle > -0.5f && !rough && (!crowded || nerve > 0.85f) ? sloppy ? Moto.Balance * 1.15f : Moto.Balance * mix( 0.4f, 0.93f, able ) * mix( 0.7f, 1f, nerve ) : 0f;
		float slows = max( Moto.WheelWeight * (Moto.Balance - wheel) / Moto.Balance + Moto.WheelDamp * max( spin, 0f ), 0.5f ), rising = max( spin, 0f );
		bool pulls = reach > 0f && wheel + rising * rising / (2f * slows) + spin * mix( 0.1f, 0.03f, able ) < reach;
		if ( !sloppy && able > 0.2f && wheel > Moto.Balance * 0.98f && spin > -0.5f ) throttle = -1f;
		if ( crowded && nerve < 0.4f && wheel > Moto.Risk ) throttle = -1f;

		Stick[k] = stick; Fly[k] = fly; Engine[k] = engine; Foot[k] = foot; Seen[k] = seen; Deeds[k] = deeds; Slips[k] = slips;
		Doing[k] = hunting ? Hunt : (int)mind.y;
		Wish[k] = new Vector4( throttle, across, pulls ? 1f : 0f, 0f );
	}

	[Kernel( Threads = Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id )
	{
		var party = Scene.First<Party>(); var moto = Scene.First<Moto>();
		int k = (int)id;
		if ( !party.IsValid() || !moto.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		float now = party.Clock;
		uint h = Seed( party, k );
		float skill = SkillOf( h ), nerve = NerveOf( h ), mischief = MischiefOf( h );
		Plan( party, moto, k, h, skill, nerve, mischief, now );
		Act( party, moto, k, h, skill, nerve, mischief, TemperOf( h ), now );
	}

	/// <summary>The round's ledger, from what the track says happened and what each bike is doing.</summary>
	[Rolled]
	void Ledger( Party party, Moto moto, float now )
	{
		float dt = Time.Delta;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			var past = Past[k]; var ride = moto.Ride[k];
			int state = (int)ride.x, was = (int)past.x;
			float speed = moto.BikeGo[k].x;
			if ( was == Moto.Flying && state == Moto.Tumbling ) Jumps[k] += new Vector4( 0f, 0f, 0f, 1f );
			if ( moto.Lean[k].w > past.z + 0.001f ) Kicks[k] += new Vector4( 1f, 0f, 0f, 0f );
			Hot[k] += new Vector4( 0f, 0f, 0f, moto.Lean[k].z > 0.5f ? dt : 0f );
			if ( moto.Opened ) Led[k] += new Vector4( moto.Rank[k] == 0 ? max( speed, 0f ) * dt : 0f, moto.Rank[k] == 0 ? dt : 0f, moto.Owed[k] > 0f ? dt : 0f, Off( state ) || state == Moto.Stalled ? dt : 0f );
			Past[k] = new Vector4( state, speed, moto.Lean[k].w, past.w + (state == Moto.Riding && moto.Mark[k].z < -0.5f ? dt : 0f) );
		}
		float newest = EventSeen;
		for ( int i = 0; i < Moto.Events; i++ )
		{
			var e = moto.Event[i]; var its = moto.EventIs[i];
			if ( e.z <= EventSeen ) continue;
			newest = max( newest, e.z );
			int seat = clamp( (int)its.x, 0, Max - 1 ), other = (int)its.y, what = (int)e.w;
			bool whom = other >= 0 && other < Max;
			Took[seat] += new Vector4( what == Moto.Muddied ? 1f : 0f, what == Moto.Slipped ? 1f : 0f, what == Moto.Wobbled ? 1f : 0f, what == Moto.Shoved ? 1f : 0f );
			Hot[seat] += new Vector4( what == Moto.Overheated ? 1f : 0f, what == Moto.Cooled ? 1f : 0f, what == Moto.Boosted && other >= 0 ? 1f : 0f, 0f );
			Jumps[seat] += new Vector4( what == Moto.Jumped ? 1f : 0f, what == Moto.Landed && its.w > 0.99f ? 1f : 0f, what == Moto.Landed && its.w <= 0.99f && abs( its.w - 0.6f ) > 0.005f ? 1f : 0f, 0f );
			if ( what == Moto.Kicked )
			{
				Kicks[seat] += new Vector4( 0f, 1f, 0f, 0f );
				if ( whom ) Kicks[other] += new Vector4( 0f, 0f, 0f, 1f );
			}
			if ( what != Moto.Crashed ) continue;
			bool kicked = whom && (int)moto.Kick[seat].w == other && moto.Kick[seat].z >= e.z - 0.001f;
			int why = !whom ? ByLanding : !kicked ? ByRider : abs( e.y ) > MotoTable.Wall - 0.6f ? ByWall : ByShove;
			Falls[seat] += new Vector4( why == ByLanding ? 1f : 0f, why == ByWall ? 1f : 0f, why == ByShove ? 1f : 0f, why == ByRider ? 1f : 0f );
			Fate[seat] = new Vector4( e.x, Moto.LaneOf( e.y ), Doing[seat], its.w * Moto.Open );
			if ( kicked ) { Kicks[other] += new Vector4( 0f, 0f, 1f, 0f ); Sated[other] = now + mix( 9f, 3f, Who[other].z ); }
			Grudge[seat] = new Vector4( kicked ? other : Grudge[seat].x, kicked ? now + 12f + 25f * Who[seat].w : Grudge[seat].y, Grudge[seat].z + (kicked ? 1f : 0f), why );
		}
		EventSeen = newest;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var moto = Scene.First<Moto>();
		bool here = party.IsValid() && moto.IsValid() && party.Started && party.Floor == Party.Moto && moto.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing && !moto.TestStill ? Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true; EventSeen = now;
			for ( int k = 0; k < Max; k++ )
			{
				uint h = Seed( party, k );
				float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f;
				bool early = Random.Float( h + 5u ) < (1f - able) * 0.25f;
				float push = early ? -Moto.SpinFrom - 0.1f - 0.5f * Random.Float( h + 7u ) : mix( Moto.StartLate + 0.1f, -0.4f * Moto.StartWindow, able ) + (Random.Float( h + 7u ) * 2f - 1f) * mix( 0.3f, 0.08f, able );
				int lane = clamp( (int)(moto.Ride[k].z + 0.5f), 0, MotoTable.Lanes - 1 );
				Who[k] = new Vector4( skill, NerveOf( h ), MischiefOf( h ), TemperOf( h ) );
				Mind[k] = new Vector4( 0f, Cruise, lane, 0f ); Aim[k] = new Vector4( lane, 1f, -1f, Random.Float( h + 6u ) < 0.5f ? 1f : -1f );
				Launch[k] = new Vector4( push, early ? 1f : 0f, 0f, 0f );
				Stick[k] = new Vector4( 0f, 0f, 0f, lane ); Fly[k] = Vector4.Zero; Engine[k] = Vector4.Zero; Foot[k] = new Vector4( now, -1f, 0f, 0f );
				Seen[k] = new Vector4( now + 1e6f, k, 0f, 0f );
				Deeds[k] = Vector4.Zero; Moves[k] = Vector4.Zero; Brawl[k] = Vector4.Zero; Slips[k] = Vector4.Zero; Jumps[k] = Vector4.Zero; Kicks[k] = Vector4.Zero; Hot[k] = Vector4.Zero; Falls[k] = Vector4.Zero; Took[k] = Vector4.Zero; Led[k] = Vector4.Zero; Fate[k] = Vector4.Zero; Wish[k] = Vector4.Zero;
				Grudge[k] = new Vector4( -1f, 0f, 0f, -1f );
				Past[k] = new Vector4( moto.Ride[k].x, 0f, moto.Lean[k].w, 0f );
				Sated[k] = 0f; Carried[k] = 0; Thoughts[k] = 0; Doing[k] = Wait;
			}
		}
		if ( playing ) Ledger( party, moto, now );
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			party.Will( k, playing && !moto.TestStill ? new Vector4( Wish[k].x, Wish[k].y, Wish[k].z, 0f ) : Vector4.Zero );
		}
	}
}
