using static Sandbox.Gpu.Glsl;

/// <summary>
/// The grand prix's bots. One thread a seat, every frame. Each drives a racing line of its own: wide before a turn,
/// the inside through it and up onto the ramp; it looks further up the road the faster it goes and steers at that
/// point. Where the road bends for long enough it flicks the kart into a drift, steers the drift by how tight it has
/// to be to stay on the line (straighter than a drift goes: in taps), and lets it go when it has charged as far as
/// its skill reaches, when the bend ends or before the ramp, which it leaves aimed at where it will land. Every
/// fraction of a second (slower for a worse driver) it looks at the road: the kart ahead and the side to pass it on,
/// the kart closing behind, an item box worth the detour, an oil slick or a rocket it has seen in time or has not
/// (it swerves from a rocket that is after it once that has taken its lane), and what to do with the item it holds. It times the lights by its skill, backs out when it is stuck, and drives
/// a little below or above itself by how far it is from whoever plays. OnUpdate tells Party (Party.Will) and keeps
/// the round's ledger.
/// </summary>
[Title( "Race Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 31 )]
public sealed class RaceBots : GpuComponent
{
	public const int Max = Party.Max;
	public const int Wait = 0, Cruise = 1, Pass = 2, Defend = 3, Dodge = 4, Fetch = 5, Back = 6, Spun = 7, Home = 8;
	public const float Clear = 1.35f, Sharp = 0.18f, Tarmac = RaceTable.Wide - 0.35f, LetsBy = 6f;

	/// <summary>Every bot drives this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>Every bot is this pushy in traffic and with its items (0..1; below 0: each seat its own).</summary>
	[Property] public float TestAggression { get; set; } = -1f;
	/// <summary>Every bot keeps its line this well (0 wanders, 1 is exact; below 0: each seat its own).</summary>
	[Property] public float TestTidiness { get; set; } = -1f;
	/// <summary>Every bot goes this far out of its way for an item box (0..1; below 0: each seat its own).</summary>
	[Property] public float TestGreed { get; set; } = -1f;
	/// <summary>How much the bots drive below themselves ahead of whoever plays and above behind (0: not at all).</summary>
	[Property] public float Band { get; set; } = 1f;

	[Local] public int Live;
	[Local] public bool Set;
	[Local] public float EventSeen;           // Clock of the newest of the race's events already counted
	[Buffer( Max )] public Vector4[] Who;      // the seat's character: skill, aggression, tidiness, greed
	[Buffer( Max )] public Vector4[] Mind;     // Clock of its next look at the road, what it has made its mind up to do (Cruise .. Fetch), the seat, box or thing that is about (-1: none; a rocket: Race.Things + its slot), how it is banded -1..1 (above 0: it is behind and pushes)
	[Buffer( Max )] public Vector4[] Aim;      // metres right of the centre line it means to be or by which it leaves its line, 0 = its line, 1 = the first, 2 = the second, 0 = it lifts for the kart ahead, the side it passes on (-1, 1)
	[Buffer( Max )] public Vector4[] Launch;   // seconds after the lights go out it means to push (below 0: before), 1 = that stalls it, 1 = it has pushed, seconds after the lights it did
	[Buffer( Max )] public Vector4[] Skid;     // the side it drifted to last frame, how far that drift had charged, Clock it began to let it go (0: it holds it), how far it means to charge it (above 5: it will hold it too long)
	[Buffer( Max )] public Vector4[] Hand;     // Clock its last drift ended, flicks into a drift until, takes the turn too fast until, holds the action until
	[Buffer( Max )] public Vector4[] Keep;     // Clock it took its last box, Clock it last used an item, Clock from which it may use the one it holds, the item it held last frame
	[Buffer( Max )] public Vector4[] Seen;     // Clock from which its places are counted, its place last frame, 1 = a turn was coming up last frame, the fastest it has gone
	[Buffer( Max )] public Vector4[] Feet;     // Clock it last moved, backs out until, times it backed out, the box it misses + 1 (0: none)
	[Buffer( Max )] public Vector4[] Deeds;    // places taken, places lost, drifts let go charged enough for a turbo, of those charged all the way
	[Buffer( Max )] public Vector4[] Used;     // turbos used, oil let down, rockets sent, boxes taken
	[Buffer( Max )] public Vector4[] Care;     // slicks steered round, rockets swerved from, times it lifted for a kart it could not pass, times it covered its line
	[Buffer( Max )] public Vector4[] Slips;    // turns taken too fast, drifts held too long, boxes missed, starts stalled
	[Buffer( Max )] public Vector4[] Tally;    // times it hit a wall, slipped on oil, was struck by a rocket, was set back on the road
	[Buffer( Max )] public Vector4[] Knocks;   // times it was bumped, boxes the rules say it picked, boosts, jumps
	[Buffer( Max )] public Vector4[] Spent;    // seconds drifting, off the road, boosted, standing
	[Buffer( Max )] public Vector4[] Drifts;   // drifts begun, drifts that came to nothing, their charges summed, drifts it flicked the kart into
	[Buffer( Max )] public Vector4[] Went;     // walls it hit driving its line, passing, covering or dodging, going for a box
	[Buffer( Max )] public Vector4[] Fate;     // its last wall: metres round the lap, metres right of the centre line, what it was doing (Cruise ..), how fast it was going
	[Buffer( Max )] public Vector4[] Wish;     // what it tells Party (x, z, the action), and the angle off its nose it steers at
	[Buffer( Max )] public float[] Lane;       // metres right of its line it is steering for, eased toward what the last look at the road asked
	[Buffer( Max )] public int[] Thoughts;
	[Buffer( Max )] public int[] Doing;        // what it is doing this frame (Wait .. Home)

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static Vector2 Dir( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }
	static uint Seed( Party party, int k ) => Random.Hash( (uint)(k * 97 + 23), (uint)party.Luck );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float AggressionOf( uint h ) => TestAggression >= 0f ? clamp( TestAggression, 0f, 1f ) : Random.Float( h + 1u );
	float TidinessOf( uint h ) => TestTidiness >= 0f ? clamp( TestTidiness, 0f, 1f ) : 0.25f + 0.75f * Random.Float( h + 2u );
	float GreedOf( uint h ) => TestGreed >= 0f ? clamp( TestGreed, 0f, 1f ) : Random.Float( h + 3u );

	/// <summary>How hard the circuit bends at s: radians a metre, above 0 to the right.</summary>
	static float Bend( float s ) { var a = Race.Way( s - 1f ); var b = Race.Way( s + 1f ); return (a.y * b.x - a.x * b.y) * 0.5f; }
	/// <summary>Whether s is on the ramps or over the gap.</summary>
	static bool Raised( float s ) => abs( Race.Gap( RaceTable.JumpAt, s ) ) < RaceTable.RampLong;

	/// <summary>The racing line at s, in metres right of the centre: wide of a turn that is coming, inside one it is in, on the ramps as on the road but closer in.</summary>
	static float Ideal( float s, float tidy )
	{
		float here = clamp( Bend( s ) / Sharp, -1f, 1f ), next = clamp( Bend( s + 7f ) / Sharp, -1f, 1f );
		float reach = Raised( s ) ? 0.8f : Raised( s + 4f ) ? 1f : mix( 0.7f, 1.2f, tidy );
		return reach * clamp( here - (next - here) * 0.7f, -1f, 1f );
	}

	/// <summary>How far right of the centre line an item box stands.</summary>
	static float BoxAcross( int i )
	{
		float s = RaceTable.BoxAt[i];
		var c = Race.Line( s ); var way = Race.Way( s );
		return (RaceTable.BoxX[i] - c.x) * way.y - (RaceTable.BoxZ[i] - c.z) * way.x;
	}

	/// <summary>The look at the road: whom to pass and on which side, whom to cover, the box to go for, the slick or the rocket to get out of the way of, the item to use.</summary>
	[Rolled]
	void Plan( Party party, Race race, int k, uint h, float skill, float aggr, float tidy, float greed, float now )
	{
		var mind = Mind[k];
		if ( now < mind.x || !race.Opened || race.Over( k ) ) return;
		float able = (skill - 0.35f) / 0.65f;
		uint r = Random.Hash( h + 9u, (uint)party.Frames ), epoch = (uint)(int)(now / 2f + k * 0.37f);
		var run = race.Run[k]; var item = race.Item[k]; var keep = Keep[k]; var hand = Hand[k]; var care = Care[k]; var slips = Slips[k]; var feet = Feet[k];
		float s = run.x, a = run.z, speed = max( race.Drive[k].x, 0f );
		int players = party.Players, was = (int)mind.y, whom = (int)mind.z;
		float side = Aim[k].w != 0f ? Aim[k].w : 1f;
		float lim = min( Race.Edge( s ), Race.Edge( s + 4f ) ) - 0.15f, road = min( lim, Tarmac + 0.25f * aggr );
		float bendHere = Bend( s ), bendNext = Bend( s + 4f );

		int doing = Cruise, about = -1, front = -1, rear = -1;
		float value = 0f, mode = 0f, cap = 1f, frontGap = 99f, rearGap = 99f, aheadAny = 99f, behindAny = 99f, tail = 99f, lead = -1e9f;
		for ( int j = 0; j < Loop.Rolled( players ); j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			if ( party.Bot[j] == 0 ) lead = max( lead, race.Far( j ) );
			if ( race.Over( j ) || race.Push[j].w > 0f ) continue;
			float ds = Race.Gap( s, race.Run[j].x ), da = race.Run[j].z - a, theirs = now < race.Push[j].z ? 0f : max( race.Drive[j].x, 0f );
			if ( ds > 0f ) aheadAny = min( aheadAny, ds ); else behindAny = min( behindAny, -ds );
			if ( ds < -1f && abs( da ) < 1.4f ) tail = min( tail, -ds );
			if ( ds > 0.3f && ds < 2.4f + max( speed - theirs, 0f ) * 1.1f && abs( da ) < Clear && speed > theirs + 0.2f && ds < frontGap ) { front = j; frontGap = ds; }
			if ( ds < -0.8f && ds > -5f && theirs > speed + 0.3f && -ds < rearGap ) { rear = j; rearGap = -ds; }
		}

		if ( front >= 0 )
		{
			float theirs = race.Run[front].z;
			if ( front != whom || was != Pass ) side = aggr > 0.45f && abs( bendNext ) > 0.07f ? sign( bendNext ) : theirs > 0f ? -1f : 1f;
			float to = theirs + side * Clear;
			if ( abs( to ) > road ) { side = -side; to = theirs + side * Clear; }
			if ( abs( to ) > road && frontGap < 2.2f && Random.Float( Random.Hash( h + 40u + (uint)front, epoch ) ) > aggr * 0.8f )
			{
				cap = 0f;
				if ( Aim[k].z > 0.5f ) care.z += 1f;
			}
			doing = Pass; about = front; value = clamp( to, -road, road ); mode = 1f;
		}
		else if ( rear >= 0 && aggr > 0.3f && abs( bendNext ) < 0.12f )
		{
			doing = Defend; about = rear; value = clamp( race.Run[rear].z - a, -1f, 1f ) * 0.8f * aggr; mode = 2f;
			if ( was != Defend || whom != rear ) care.w += 1f;
		}

		bool empty = (int)item.x == Race.NoItem && now >= item.z;
		if ( empty && doing != Pass )
		{
			int box = -1;
			float least = 0.9f + 1.6f * greed, boxAt = 0f;
			for ( int i = 0; i < RaceTable.Boxes; i++ )
			{
				float ds = Race.Gap( s, RaceTable.BoxAt[i] );
				if ( ds < 1.2f || ds > 13f || race.BoxBack[i] > now + ds / max( speed, 3f ) ) continue;
				float at = BoxAcross( i ), cost = abs( at - a ) + ds * 0.03f + 0.4f * Random.Float( Random.Hash( h + 55u + (uint)i, (uint)(int)(run.y + 8f) ) ) + (i == whom && was == Fetch ? -0.4f : 0f);
				if ( cost < least ) { least = cost; box = i; boxAt = at; }
			}
			if ( box >= 0 )
			{
				if ( was != Fetch || whom != box )
				{
					bool misses = Random.Float( Random.Hash( h + 50u + (uint)box, (uint)(int)(run.y + 8f) ) ) < (1f - able) * 0.22f;
					feet.w = misses ? box + 1f : 0f;
					if ( misses ) slips.z += 1f;
				}
				doing = Fetch; about = box; mode = 1f;
				value = clamp( boxAt + ((int)feet.w == box + 1 ? (boxAt > 0f ? -1.1f : 1.1f) : 0f), -lim, lim );
			}
		}

		int slick = -1, rocket = -1;
		float slickGap = speed * mix( 0.45f, 1.5f, able ) + 1.5f, rocketGap = mix( 3.5f, 11f, able ), slickAt = 0f, rocketAt = 0f;
		for ( int i = 0; i < Race.Things; i++ )
		{
			var its = race.ThingIs[i];
			int what = (int)race.Thing[i].w;
			if ( what == Race.Slick )
			{
				float ds = Race.Gap( s, its.z );
				if ( ds < 0.4f || ds > slickGap || abs( its.w - a ) > 1.2f || Random.Float( Random.Hash( h + 60u + (uint)i, (uint)(int)its.y ) ) < (1f - able) * 0.3f ) continue;
				slick = i; slickGap = ds; slickAt = its.w;
			}
			else if ( what == Race.Flying && (int)its.x != k )
			{
				float back = Race.Gap( its.z, s );
				bool after = (int)race.ThingAims[i].x - 1 == k, taken = race.ThingAims[i].y > 0.5f;
				if ( back <= 0f || back > rocketGap || (after ? !taken : abs( its.w - a ) > 1.3f) ) continue;
				if ( Random.Float( Random.Hash( h + 70u + (uint)i, (uint)(int)(its.y * 8f) ) ) < (1f - able) * 0.35f ) continue;
				rocket = i; rocketGap = back; rocketAt = its.w;
			}
		}
		if ( slick >= 0 )
		{
			float away = a >= slickAt ? 1f : -1f;
			if ( abs( slickAt + away * 1.3f ) > abs( slickAt - away * 1.3f ) + 0.6f ) away = -away;
			if ( was != Dodge || whom != slick ) care.x += 1f;
			doing = Dodge; about = slick; value = clamp( slickAt + away * 1.3f, -lim, lim ); mode = 1f; cap = 1f;
		}
		if ( rocket >= 0 )
		{
			if ( was != Dodge || whom != Race.Things + rocket ) care.y += 1f;
			doing = Dodge; about = Race.Things + rocket; value = min( Tarmac, lim ) * (a >= rocketAt ? 1f : -1f); mode = 1f; cap = 1f;
		}

		int held = (int)item.x;
		float waited = now - max( item.z, keep.z ), toJump = Race.Gap( s, RaceTable.JumpAt );
		bool ready = held != Race.NoItem && now >= item.z && now >= keep.z && now > hand.w + 0.1f && run.w < 0.5f && now >= race.Push[k].z && race.Push[k].w <= 0f;
		bool straight = abs( bendHere ) < 0.07f && abs( bendNext ) < 0.1f;
		bool hop = toJump > 0f && toJump < RaceTable.RampLong + 6f;
		bool leaving = abs( bendHere ) > 0.12f && abs( bendNext ) < 0.07f;
		bool fire = false;
		if ( ready && held == Race.Turbo ) fire = (now >= race.Push[k].x || race.Push[k].y < 0.6f) && abs( a ) < RaceTable.Wide && (hop ? toJump > RaceTable.GapHalf + 1.5f && speed < Race.TopSpeed - 0.7f : straight || (waited > 3.5f && abs( bendHere ) < 0.12f));
		if ( ready && held == Race.Oil ) fire = (tail > 1.2f && tail < 3f + 3.5f * aggr) || (behindAny < 12f && (leaving || (toJump > RaceTable.RampLong - 1f && toJump < RaceTable.RampLong + 3f))) || waited > 4f + 5f * (1f - aggr);
		if ( ready && held == Race.Rocket ) fire = (aheadAny > 2.5f && aheadAny < min( 7f + 7f * aggr, Race.RocketSees - 1f )) || (waited > 2.5f && aheadAny > 2.5f && aheadAny < Race.RocketSees - 1f) || waited > 9f;
		if ( fire ) hand.w = now + 0.15f;

		float off = lead > -1e8f ? race.Far( k ) - lead : 0f;
		float band = smoothstep( 8f, 40f, -off ) - smoothstep( 8f, 40f, off );
		float wait = mix( 0.26f, 0.08f, able ) * (0.75f + 0.5f * Random.Float( r + 7u ));
		if ( Random.Float( r + 8u ) < (1f - skill) * 0.05f ) wait += 0.2f + 0.3f * Random.Float( r + 10u );
		Thoughts[k]++;
		Mind[k] = new Vector4( now + wait, doing, about, band );
		Aim[k] = new Vector4( value, mode, cap, side );
		Hand[k] = hand; Care[k] = care; Slips[k] = slips; Feet[k] = feet;
	}

	/// <summary>The wish this frame: the lights, the line and what the last look at the road put on top of it, the drift, the way out when it is stuck.</summary>
	[Rolled]
	void Act( Party party, Race race, int k, uint h, float skill, float aggr, float tidy, float now )
	{
		float dt = Time.Delta;
		var kart = race.Kart[k]; var run = race.Run[k]; var drive = race.Drive[k]; var push = race.Push[k]; var item = race.Item[k];
		var mind = Mind[k]; var aim = Aim[k]; var launch = Launch[k]; var skid = Skid[k]; var hand = Hand[k]; var keep = Keep[k]; var seen = Seen[k]; var feet = Feet[k]; var deeds = Deeds[k]; var used = Used[k]; var slips = Slips[k]; var spent = Spent[k]; var drifts = Drifts[k];
		var p = Flat( kart ); var v = Flat( race.KartGo[k] );
		var f = new Vector2( sin( kart.w ), cos( kart.w ) ); var beam = new Vector2( f.y, -f.x );
		float s = run.x, a = run.z, speed = drive.x, side = drive.w, charge = drive.z, fast = length( v );
		float able = clamp( (skill - 0.35f) / 0.65f + 0.3f * mind.w * Band, 0f, 1f );
		bool air = run.w > 0.5f;

		if ( item.y > keep.x + 0.001f ) { used.w += 1f; keep.x = item.y; keep.z = item.z + 0.35f + 2.2f * Random.Float( Random.Hash( h + 31u, (uint)(int)(item.y * 4f) ) ) * (1.2f - 0.5f * aggr); }
		if ( item.w > keep.y + 0.001f )
		{
			int gone = (int)keep.w;
			used += new Vector4( gone == Race.Turbo ? 1f : 0f, gone == Race.Oil ? 1f : 0f, gone == Race.Rocket ? 1f : 0f, 0f );
			keep.y = item.w;
		}
		keep.w = item.x;
		Keep[k] = keep; Used[k] = used;

		if ( race.Elapsed < Race.Lights + launch.x )
		{
			Feet[k] = new Vector4( now + 1.8f, 0f, feet.z, feet.w ); Seen[k] = new Vector4( now + 2.5f, race.Rank[k], 0f, 0f );
			Doing[k] = Wait; Wish[k] = Vector4.Zero;
			return;
		}
		if ( launch.z < 0.5f )
		{
			if ( launch.y > 0.5f ) slips.w += 1f;
			Launch[k] = new Vector4( launch.x, launch.y, 1f, race.Elapsed - Race.Lights ); Slips[k] = slips;
		}
		if ( !race.Opened )
		{
			Feet[k] = new Vector4( now + 1.8f, 0f, feet.z, feet.w ); Seen[k] = new Vector4( now + 2.5f, race.Rank[k], 0f, 0f );
			Doing[k] = Wait; Wish[k] = new Vector4( f.x, f.y, 0f, 0f );
			return;
		}

		int rank = race.Rank[k], last = (int)seen.y;
		if ( now >= seen.x && rank != last ) deeds += new Vector4( max( last - rank, 0 ), max( rank - last, 0 ), 0f, 0f );
		seen.y = rank; seen.w = max( seen.w, speed );
		spent += new Vector4( side != 0f ? dt : 0f, abs( a ) > RaceTable.Wide ? dt : 0f, now < push.x ? dt : 0f, abs( speed ) < 0.5f ? dt : 0f );

		if ( side == 0f && skid.x != 0f )
		{
			bool paid = skid.y >= Race.FirstStage && race.Skid[k].w > 0.5f;
			deeds += new Vector4( 0f, 0f, paid ? 1f : 0f, paid && race.Skid[k].w > 1.5f ? 1f : 0f );
			drifts += new Vector4( 0f, paid ? 0f : 1f, skid.y, 0f );
			skid.z = 0f; hand.x = now;
		}
		if ( side != 0f && skid.x == 0f )
		{
			uint e = Random.Hash( h + 22u, (uint)(int)(now * 3f) );
			bool late = Random.Float( e ) < (1f - able) * 0.2f;
			skid.w = late ? 9f : clamp( mix( 0.35f, 1.3f, able ) * (0.85f + 0.3f * Random.Float( e + 1u )), 0.2f, 1f );
			skid.z = 0f; drifts.x += 1f;
			if ( late ) slips.y += 1f;
		}
		skid.x = side; skid.y = side != 0f ? charge : 0f;

		var way = Race.Way( s );
		if ( now < push.z || push.w > 0f || race.Over( k ) )
		{
			bool home = race.Over( k );
			Feet[k] = new Vector4( now + 0.8f, 0f, feet.z, feet.w ); Seen[k] = seen; Skid[k] = skid; Hand[k] = hand; Deeds[k] = deeds; Slips[k] = slips; Spent[k] = spent; Drifts[k] = drifts;
			Doing[k] = home ? Home : Spun; Wish[k] = home ? new Vector4( way.x * 0.4f, way.y * 0.4f, 0f, 0f ) : Vector4.Zero;
			return;
		}

		if ( abs( speed ) > 1f || air ) feet.x = max( feet.x, now );
		else if ( now >= feet.y && now - feet.x > mix( 1.1f, 0.6f, able ) ) { feet.y = now + 0.8f; feet.z += 1f; feet.x = now + 1.6f; }
		if ( now < feet.y )
		{
			var out2 = Dir( beam * (dot( way, beam ) > 0f ? 0.6f : -0.6f) - f );
			Feet[k] = feet; Seen[k] = seen; Skid[k] = skid; Hand[k] = hand; Deeds[k] = deeds; Slips[k] = slips; Spent[k] = spent; Drifts[k] = drifts;
			Doing[k] = Back; Wish[k] = new Vector4( out2.x, out2.y, 0f, 0f );
			return;
		}

		float look = clamp( 1.8f + 0.32f * fast, 2.2f, mix( 4.5f, 6.5f, tidy ) );
		float bendHere = Bend( s ), bendNext = Bend( s + 2f + 0.3f * fast ), toLip = Race.Gap( s, RaceTable.JumpAt - RaceTable.GapHalf );
		bool near = Raised( s ) || Raised( s + 5f );
		bool coming = abs( bendNext ) > 0.12f && abs( bendHere ) < 0.09f;
		if ( coming && seen.z < 0.5f && !near && Random.Float( Random.Hash( h + 21u, (uint)(int)(run.y * 16f + s / 5f + 64f) ) ) < (1f - able) * 0.16f ) { hand.z = now + 0.7f; slips.x += 1f; }
		seen.z = coming ? 1f : 0f;

		bool climbs = Raised( s ) && Race.Gap( RaceTable.JumpAt, s ) < RaceTable.GapHalf;
		float line = Ideal( s + look, tidy ), leaves = climbs ? 0f : aim.y > 1.5f ? aim.x : aim.y > 0.5f ? aim.x - line : 0f;
		float lane = mix( Lane[k], leaves, 1f - exp( -((int)mind.y == Dodge ? 9f : 3f + 2f * aggr) * dt ) );
		float want = line + lane + (1f - tidy) * 0.5f * sin( now * 0.63f + k * 2.1f ) * (climbs ? 0f : near || aim.y > 0.5f ? 0.3f : 1f);
		Lane[k] = lane;
		if ( now < hand.z ) want -= sign( bendNext ) * 1.1f;
		want -= Bend( s + look * 0.5f ) * look * look * 0.0625f;
		float room = min( Race.Edge( s ), Race.Edge( s + look ) ) - 0.15f, landing = RaceTable.JumpAt + RaceTable.GapHalf + 2.5f;
		bool lines = !air && toLip > 0f && toLip < 4.5f;
		var reach = Flat( lines ? Race.Beside( landing, sign( Bend( landing + 2f ) ) * 0.3f ) : Race.Beside( s + look, clamp( want, -room, room ) ) ) - p;
		var due = Dir( reach );
		var nose = new Vector2( sin( kart.w + race.KartGo[k].w * 1.5f * dt ), cos( kart.w + race.KartGo[k].w * 1.5f * dt ) ); var wing = new Vector2( nose.y, -nose.x );
		float off = atan( dot( due, wing ), dot( due, nose ) );

		if ( side == 0f )
		{
			float turnIn = Bend( s + 1.5f ), turn = turnIn > 0f ? 1f : -1f;
			bool arc = abs( turnIn ) > 0.11f && abs( Bend( s + 7f ) ) > 0.1f && !near && !air && speed > Race.DriftFrom + 0.5f && abs( a ) < RaceTable.Wide - 0.1f;
			bool keen = Random.Float( Random.Hash( h + 23u, (uint)(int)(run.y * 8f + s / 10f + 64f) ) ) < 0.3f + 0.7f * able;
			if ( arc && keen && off * turn > 0.1f && now > hand.x + mix( 0.9f, 0.25f, able ) && now > hand.y + 0.6f ) { hand.y = now + 0.45f; drifts.w += 1f; }
			if ( now < hand.y ) off = turn * max( off * turn, 0.5f );
			else off = mix( Wish[k].w, off, 1f - exp( -(14f + 18f * skill) * dt ) );
		}
		else
		{
			var course = fast > 1.5f ? v / fast : nose;
			float swing = course.y * due.x - course.x * due.y, leave = Bend( s + 2f );
			float tight = (2f * swing / max( length( reach ), 1f ) * fast * side - Race.DriftTurn) / Race.DriftSteer;
			bool leaving = abs( leave ) < 0.07f || leave * side < 0f, late = skid.w > 5f;
			bool nearly = charge < Race.FirstStage && charge > Race.FirstStage - 0.12f;
			bool lets = late ? (leaving && abs( bendHere ) < 0.05f) || tight < -1.2f : charge >= min( skid.w, 0.999f ) || (leaving && !nearly) || tight < (nearly ? -0.7f : -0.3f);
			if ( (lets || a * side > Race.Edge( s ) - 0.4f || (toLip > 0f && toLip < LetsBy)) && skid.z <= 0f ) skid.z = now;
			float firm = Race.DriftEases + 0.04f;
			float held = tight >= firm ? min( tight, 1f ) : race.Skid[k].z + 2.5f * dt < Race.DriftLets ? clamp( tight, -0.3f, Race.DriftEases - 0.02f ) : firm;
			off = skid.z > 0f ? side * clamp( off * side, -0.3f, 0.02f ) : side * held / Race.DriftGain;
			hand.y = 0f;
		}
		off = clamp( off, -1.4f, 1.4f );

		float pace = clamp( mix( 0.975f, 1f, able ) - 0.05f * max( -mind.w, 0f ) * Band, 0.9f, 1f );
		float throttle = aim.z < 0.5f && !near && !air ? 0.5f : pace > 0.999f ? 1f : 0.8f * (1f - sqrt( (1f - pace) / 3f ));
		var sent = (nose * cos( off ) + wing * sin( off )) * throttle;
		Feet[k] = feet; Seen[k] = seen; Skid[k] = skid; Hand[k] = hand; Deeds[k] = deeds; Slips[k] = slips; Spent[k] = spent; Drifts[k] = drifts;
		Doing[k] = (int)mind.y;
		Wish[k] = new Vector4( sent.x, sent.y, now < hand.w ? 1f : 0f, off );
	}

	[Kernel( Threads = Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id )
	{
		var party = Scene.First<Party>(); var race = Scene.First<Race>();
		int k = (int)id;
		if ( !party.IsValid() || !race.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		float now = party.Clock;
		uint h = Seed( party, k );
		float skill = SkillOf( h ), aggr = AggressionOf( h ), tidy = TidinessOf( h );
		Plan( party, race, k, h, skill, aggr, tidy, GreedOf( h ), now );
		Act( party, race, k, h, skill, aggr, tidy, now );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var race = Scene.First<Race>();
		bool here = party.IsValid() && race.IsValid() && party.Started && party.Floor == Party.Race && race.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing ? Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true; EventSeen = now;
			for ( int k = 0; k < Max; k++ )
			{
				uint h = Seed( party, k );
				float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f;
				bool stalls = Random.Float( h + 5u ) < (1f - able) * 0.28f;
				float push = stalls ? -Race.StallFrom - 0.08f - 0.4f * Random.Float( h + 7u ) : -0.08f + (Random.Float( h + 7u ) * 2f - 1f) * mix( 0.5f, 0.14f, able );
				Who[k] = new Vector4( skill, AggressionOf( h ), TidinessOf( h ), GreedOf( h ) );
				Mind[k] = new Vector4( 0f, Cruise, -1f, 0f ); Aim[k] = new Vector4( 0f, 0f, 1f, Random.Float( h + 6u ) < 0.5f ? 1f : -1f );
				Launch[k] = new Vector4( push, stalls ? 1f : 0f, 0f, 0f );
				Skid[k] = Vector4.Zero; Hand[k] = Vector4.Zero; Keep[k] = new Vector4( race.Item[k].y, race.Item[k].w, 0f, race.Item[k].x );
				Seen[k] = new Vector4( now + 1e6f, k, 0f, 0f ); Feet[k] = new Vector4( now + 1e6f, 0f, 0f, 0f );
				Deeds[k] = Vector4.Zero; Used[k] = Vector4.Zero; Care[k] = Vector4.Zero; Slips[k] = Vector4.Zero; Tally[k] = Vector4.Zero; Knocks[k] = Vector4.Zero; Spent[k] = Vector4.Zero; Drifts[k] = Vector4.Zero; Went[k] = Vector4.Zero; Fate[k] = Vector4.Zero; Wish[k] = Vector4.Zero;
				Thoughts[k] = 0; Doing[k] = Wait; Lane[k] = 0f;
			}
		}
		float newest = EventSeen;
		for ( int i = 0; i < Race.Events && playing; i++ )
		{
			var e = race.Event[i];
			if ( e.z <= EventSeen ) continue;
			newest = max( newest, e.z );
			int seat = clamp( (int)race.EventIs[i].x, 0, Max - 1 ), what = (int)e.w;
			Tally[seat] += new Vector4( what == Race.Walled ? 1f : 0f, what == Race.Slipped ? 1f : 0f, what == Race.Struck ? 1f : 0f, what == Race.Rescued ? 1f : 0f );
			if ( what == Race.Walled )
			{
				int did = Doing[seat];
				Went[seat] += new Vector4( did == Pass || did == Defend || did == Dodge || did == Fetch ? 0f : 1f, did == Pass ? 1f : 0f, did == Defend || did == Dodge ? 1f : 0f, did == Fetch ? 1f : 0f );
				Fate[seat] = new Vector4( race.Run[seat].x, race.Run[seat].z, did, race.Drive[seat].x );
			}
			Knocks[seat] += new Vector4( what == Race.Bumped ? 1f : 0f, what == Race.Picked ? 1f : 0f, what == Race.Boosted ? 1f : 0f, what == Race.Jumped ? 1f : 0f );
		}
		EventSeen = newest;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 ) continue;
			party.Will( k, playing ? new Vector4( Wish[k].x, Wish[k].y, Wish[k].z, 0f ) : Vector4.Zero );
		}
	}
}
