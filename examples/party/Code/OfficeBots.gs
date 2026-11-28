using static Sandbox.Gpu.Glsl;

/// <summary>
/// The office's bots. One thread a seat looks at the grid every fraction of a second (slower for a worse player),
/// floods it from the seat's own cell with the time it would arrive at each one, and decides where to go and whether
/// to lay a bomb: out of a coming blast or from under the ceiling first, then a bomb where it pays and a way out
/// exists, then items, desks to dig through and whoever it is after. OnUpdate walks every seat along its route and
/// tells Party (Party.Will).
/// </summary>
[Title( "Office Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 25 )]
public sealed class OfficeBots : GpuComponent
{
	public const int N = Office.N, Cells = Office.Cells;
	public const int Idle = 0, Seek = 1, Flee = 2, Kick = 3;
	const int HasFoe = 2, InLane = 4, Seen = 256;
	const float PassRoom = 0.5f;
	const int FarSight = 7;
	const float RoofSight = 14f;

	/// <summary>Every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>The bots walk and never lay a bomb.</summary>
	[Property] public bool TestCalm { get; set; }

	[Local] public int Live;
	[Local] public bool Set;
	[Local] public int Outs;
	[Buffer( Party.Max )] public Vector4[] Mind;   // the cell it is going to, Clock of its next thought, Idle / Seek / Flee / Kick, the seat it is after
	[Buffer( Party.Max )] public Vector4[] Hand;   // holds the action until, taunts until, Clock it last laid, Clock it next picks whom to be after
	[Buffer( Party.Max )] public Vector4[] Shy;    // a cell it could not walk into + 1, until; a cell it found no way out of + 1, until
	[Buffer( Party.Max )] public Vector4[] Feet;   // where it last got somewhere (x, z), Clock then, times it gave a step up
	[Buffer( Party.Max )] public Vector4[] Fate;   // how a seat went out: Clock (0: still in), whose blast (-1: the ceiling), what it was doing, where it meant to go
	[Buffer( Party.Max )] public int[] Thoughts;
	[Buffer( Party.Max * 32 )] public Vector4[] Trace;  // a seat's last thoughts: Clock, its cell + 1000 * the cell it goes to, what it does + 10 in peril + 100 a way out of its own bomb + 1000 somewhere calm, its next cell
	[Buffer( Party.Max * Cells )] public int[] Route;  // per seat: the next cell from each cell of its way (-1: not on it)
	[Buffer( Party.Max * Cells )] public int[] Steps;  // per seat: cells walked to reach each cell (-1: out of reach)
	[Buffer( Party.Max * Cells )] public int[] From;
	[Buffer( Party.Max * Cells )] public int[] Queue;
	[Buffer( Party.Max * Cells )] public int[] Flags;

	static int Ring( int cell ) { int x = cell % N, z = cell / N; return min( min( x, z ), min( N - 1 - x, N - 1 - z ) ); }
	static int StepX( int way ) => way == 0 ? 1 : way == 1 ? -1 : 0;
	static int StepZ( int way ) => way == 2 ? 1 : way == 3 ? -1 : 0;
	/// <summary>A cell's place in the order the ceiling comes down in (Office.Spiral's inverse).</summary>
	static int Turn( int cell )
	{
		int x = cell % N, z = cell / N, ring = Ring( cell ), lo = ring, hi = N - 1 - ring, side = hi - lo;
		int along = z == lo && x < hi ? x - lo : x == hi && z < hi ? side + z - lo : z == hi && x > lo ? 2 * side + hi - x : 3 * side + hi - z;
		return 4 * ring * (N - ring) + (side > 0 ? along : 0);
	}

	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );

	/// <summary>The Clock at which the ceiling lands on a cell, called down already or not (0: never).</summary>
	float Lands( Office office, int cell, float now )
	{
		if ( office.Elapsed < office.ClosingAt - RoofSight ) return 0f;
		float warned = office.Warned[cell];
		int turn = Turn( cell );
		return warned > 0f ? warned : turn >= Office.Closes ? 0f : now + office.ClosingAt + turn * office.ClosingEvery - office.Elapsed + Office.WarnSeconds;
	}

	/// <summary>What a bomb of this range laid on `from` would take: desks, and 16 for every foe in its lanes. `mark` flags the lanes' cells.</summary>
	[Rolled]
	int Lanes( Office office, int b, int from, int range, bool mark )
	{
		int fx = from % N, fz = from / N, found = (Flags[b + from] & HasFoe) != 0 ? 16 : 0;
		if ( mark ) Flags[b + from] |= InLane;
		for ( int way = 0; way < 4; way++ )
			for ( int far = 1; far <= range; far++ )
			{
				int x = fx + StepX( way ) * far, z = fz + StepZ( way ) * far;
				if ( !Office.Inside( x, z ) ) break;
				int cell = Office.Index( x, z ), kind = (int)office.Grid[cell].x;
				if ( kind == Office.Hard || kind == Office.Fallen ) break;
				if ( mark ) Flags[b + cell] |= InLane;
				if ( kind == Office.Soft ) { if ( office.Danger[cell] <= 0f ) found++; break; }
				if ( (Flags[b + cell] & HasFoe) != 0 ) found += 16;
			}
		return found;
	}

	/// <summary>Whether a body arriving at the cell's middle at `arrives` gets through it unburnt and from under the ceiling.</summary>
	bool Passable( Office office, int cell, float now, float arrives, float pace, float margin )
	{
		float fire = office.Fire[cell], blast = office.Danger[cell], lands = Lands( office, cell, now );
		if ( fire > arrives - pace * 0.6f ) return false;
		if ( fire <= now && blast > 0f && arrives + pace * 0.6f + margin > blast && arrives - pace * 0.6f < blast + Office.Burns + 0.1f ) return false;
		if ( lands > 0f && arrives + pace + margin > lands ) return false;
		return true;
	}

	/// <summary>Whether whoever stands on `from` could not walk out of the marked lanes within `most` cells, a bomb lying on `me`.</summary>
	[Rolled]
	bool Cornered( Office office, int b, int from, int me, int most, int seen )
	{
		if ( (Flags[b + from] & InLane) == 0 ) return false;
		int tail = 1, level = 1, deep = 0;
		Queue[b] = from; Flags[b + from] |= seen;
		for ( int head = 0; head < Cells && head < tail; head++ )
		{
			if ( head == level ) { deep++; level = tail; }
			if ( deep >= most ) break;
			int c = Queue[b + head], cx = c % N, cz = c / N;
			for ( int way = 0; way < 4; way++ )
			{
				int x = cx + StepX( way ), z = cz + StepZ( way );
				if ( !Office.Inside( x, z ) ) continue;
				int n = Office.Index( x, z );
				if ( (int)office.Grid[n].x != Office.Empty || office.BombAt[n] != 0 || n == me || (Flags[b + n] & seen) != 0 ) continue;
				if ( (Flags[b + n] & InLane) == 0 && office.Danger[n] <= 0f ) return false;
				Flags[b + n] |= seen; Queue[b + tail] = n; tail++;
			}
		}
		return true;
	}

	/// <summary>The cell beside `me` whose bomb is worth a kick (-1: none): one that would slide up to a foe, or any that can move when `any`.</summary>
	[Rolled]
	int Kickable( Office office, int b, int me, int under, bool any, float now, float spare )
	{
		int mx = me % N, mz = me / N;
		for ( int way = 0; way < 4; way++ )
		{
			int x = mx + StepX( way ), z = mz + StepZ( way );
			if ( !Office.Inside( x, z ) ) continue;
			int n = Office.Index( x, z ), slot = office.BombAt[n] - 1;
			if ( slot < 0 || slot == under || abs( office.BombIs[slot].z ) + abs( office.BombIs[slot].w ) > 0f ) continue;
			bool hits = false;
			int free = 0;
			for ( int far = 1; far < N; far++ )
			{
				int fx = x + StepX( way ) * far, fz = z + StepZ( way ) * far;
				if ( !Office.Inside( fx, fz ) ) break;
				int c = Office.Index( fx, fz );
				if ( (Flags[b + c] & HasFoe) != 0 ) { hits = true; break; }
				if ( (int)office.Grid[c].x != Office.Empty || office.BombAt[c] != 0 ) break;
				free++;
			}
			if ( free > 0 && (any || (hits && office.Due[slot] - now > spare)) ) return n;
		}
		return -1;
	}

	[Rolled]
	void Decide( int k )
	{
		var party = Scene.First<Party>(); var office = Scene.First<Office>();
		if ( !party.IsValid() || !office.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		var mind = Mind[k];
		float now = party.Clock;
		if ( now < mind.y ) return;
		var hand = Hand[k]; var shy = Shy[k];
		uint h = Random.Hash( (uint)(k * 97 + 11), (uint)party.Luck ), r = Random.Hash( h + 9u, (uint)party.Frames );
		float skill = SkillOf( h ), aggro = 0.2f + 0.8f * Random.Float( h + 1u ), greed = 0.2f + 0.8f * Random.Float( h + 2u );
		float able = (skill - 0.35f) / 0.65f;
		float pace = Office.Cell / (Party.WalkSpeed * office.Pace( k )), margin = mix( 0.08f, 0.4f, able ), fuse = office.Fuses;
		var kit = office.Kit[k];
		var at = new Vector2( party.At[k].x, party.At[k].z );
		int range = max( (int)kit.y, 1 ), b = k * Cells, me = Office.CellOf( at ), under = (int)office.Walks[k].z - 1;
		int old = (int)mind.x, target = (int)mind.w;
		int blocked = now < shy.y ? (int)shy.x - 1 : -1, refused = now < shy.w ? (int)shy.z - 1 : -1;
		uint epoch = (uint)(int)(now / 2.5f + k * 0.37f);

		for ( int c = 0; c < Cells; c++ ) { Flags[b + c] = 0; Steps[b + c] = -1; Route[b + c] = -1; }
		int pick = -1;
		float least = 1e9f;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			var foe = new Vector2( party.At[j].x, party.At[j].z );
			Flags[b + Office.CellOf( foe )] |= HasFoe;
			Flags[b + Office.CellOf( foe + new Vector2( party.Go[j].x, party.Go[j].z ) * 0.3f )] |= HasFoe;
			float cost = length( foe - at ) * (0.6f + 0.8f * Random.Float( r + 30u + (uint)j )) * (party.Bot[j] == 0 ? 0.7f : 1f);
			if ( cost < least ) { least = cost; pick = j; }
		}
		if ( now >= hand.w || target < 0 || target == k || party.State[target] != Party.Alive ) { target = pick; hand.w = now + 2.5f + 3f * Random.Float( r + 5u ); }
		int tx = N / 2, tz = N / 2;
		if ( target >= 0 ) { int tc = Office.CellOf( new Vector2( party.At[target].x, party.At[target].z ) ); tx = tc % N; tz = tc / N; }

		int here = Lanes( office, b, me, range, true );
		bool armed = !TestCalm && office.Walks[k].x < kit.x;
		float closing = clamp( (office.Elapsed - (office.ClosingAt - 10f)) / 10f, 0f, 1f );

		float roofed = Lands( office, me, now );
		bool peril = office.Danger[me] > 0f || office.Fire[me] > now || (roofed > 0f && roofed < now + 1.6f + 1.4f * able);
		float slack = peril ? margin : margin + 0.6f;
		int flee = -1, escape = -1, escapeSteps = 0, late = -1, spot = -1, tail = 1;
		float fleeCost = 1e9f, escapeCost = 1e9f, lateAt = -1f, best = -1e9f;
		Queue[b] = me; Steps[b + me] = 0; From[b + me] = me;
		for ( int head = 0; head < Cells && head < tail; head++ )
		{
			int c = Queue[b + head], steps = Steps[b + c], cx = c % N, cz = c / N, open = 0;
			float arrives = now + (steps > 0 ? 0.1f : 0f) + steps * pace;
			for ( int way = 0; way < 4; way++ )
			{
				int x = cx + StepX( way ), z = cz + StepZ( way );
				if ( !Office.Inside( x, z ) ) continue;
				int n = Office.Index( x, z );
				if ( (int)office.Grid[n].x != Office.Empty || office.BombAt[n] != 0 ) continue;
				open++;
				if ( Steps[b + n] >= 0 || n == blocked || !Passable( office, n, now, arrives + pace + (steps > 0 ? 0f : 0.1f), pace, slack ) ) continue;
				Steps[b + n] = steps + 1; From[b + n] = c; Queue[b + tail] = n; tail++;
			}
			float blast = office.Danger[c], lands = Lands( office, c, now ), roof = lands > 0f ? lands - arrives : 1e9f;
			bool calm = blast <= 0f && office.Fire[c] <= arrives;
			float until = min( blast > 0f ? blast : 1e9f, lands > 0f ? lands : 1e9f );
			if ( office.Fire[c] <= arrives && until > lateAt ) { lateAt = until; late = c; }
			float whim = Random.Float( Random.Hash( h + (uint)c, epoch ) );
			if ( calm && roof > 2.5f )
			{
				float cost = steps + (open <= 1 ? 1.5f : 0f) + 4f * clamp( 1f - (roof - 2.5f) / 6f, 0f, 1f ) + whim * 0.4f - (c == old && (int)mind.z == Flee ? 1f : 0f);
				if ( cost < fleeCost ) { fleeCost = cost; flee = c; }
				if ( (Flags[b + c] & InLane) == 0 && cost < escapeCost ) { escapeCost = cost; escape = c; escapeSteps = steps; }
			}
			if ( calm && roof > 4f )
			{
				int worth = c == refused || steps > FarSight ? 0 : c == me ? here : Lanes( office, b, c, range, false );
				float score = (worth & 15) * 1.6f + (armed ? (worth >> 4) * (2.5f + 4f * aggro) : 0f) + (office.Grid[c].z > 0.5f ? 3f + 5f * greed : 0f);
				score -= steps * 0.45f + aggro * 0.35f * (abs( cx - tx ) + abs( cz - tz )) + closing * 0.7f * max( N / 2 - 2 - Ring( c ), 0 ) + 5f * clamp( 1f - (roof - 4f) / 8f, 0f, 1f );
				score += whim * 1.2f + (c == old ? 1f : 0f);
				if ( score > best ) { best = score; spot = c; }
			}
		}

		int goal = me, mode = Idle;
		bool leaving = (int)mind.z == Flee && now - hand.z < 0.5f && old >= 0 && old < Cells && Steps[b + old] >= 0;
		int kick = kit.w > 0.5f ? Kickable( office, b, me, under, peril && flee < 0, now, 1.1f + margin ) : -1;
		if ( peril && flee < 0 && kick >= 0 ) { goal = kick; mode = Kick; }
		else if ( peril ) { goal = flee >= 0 ? flee : late >= 0 ? late : me; mode = Flee; }
		else if ( leaving ) { goal = old; mode = Flee; }
		else if ( kick >= 0 && Random.Float( r + 11u ) < 0.4f + 0.6f * aggro ) { goal = kick; mode = Kick; }
		else
		{
			bool ready = armed && office.BombAt[me] == 0 && party.Since >= 0.5f + 2.6f * Random.Float( h + 3u ) && now - hand.z > 0.35f && me != refused;
			bool way = escape >= 0 && escapeSteps * pace + margin + 0.2f < fuse;
			bool trapped = false;
			if ( ready && way && (here >> 4) > 0 && Random.Float( r + 12u ) < 0.3f + 0.7f * able )
				for ( int j = 0; j < party.Players; j++ )
				{
					if ( j == k || party.State[j] != Party.Alive || trapped ) continue;
					int most = (int)((fuse - 0.45f) * Party.WalkSpeed * office.Pace( j ) / Office.Cell);
					trapped = Cornered( office, b, Office.CellOf( new Vector2( party.At[j].x, party.At[j].z ) ), me, most, Seen << j );
				}
			bool wants = trapped || ((here >> 4) > 0 && Random.Float( r + 4u ) < 0.2f + 0.5f * aggro) || ((here & 15) > 0 && me == spot);
			bool careless = Random.Float( r + 6u ) < (1f - skill) * 0.1f;
			if ( ready && wants && (way || careless) )
			{
				hand.x = now + 0.12f; hand.z = now;
				goal = escape >= 0 ? escape : flee >= 0 ? flee : me; mode = Flee;
			}
			else
			{
				if ( ready && wants ) shy = new Vector4( shy.x, shy.y, me + 1, now + 3f );
				goal = spot >= 0 ? spot : me; mode = goal == me ? Idle : Seek;
			}
		}

		if ( mode == Kick ) Route[b + me] = goal;
		else
		{
			int walk = goal;
			for ( int i = 0; i < Cells && walk != me; i++ ) { int before = From[b + walk]; Route[b + before] = walk; walk = before; }
		}
		float wait = mix( 0.42f, 0.1f, able ) * (0.75f + 0.5f * Random.Float( r + 7u ));
		if ( Random.Float( r + 8u ) < (1f - skill) * 0.06f ) wait += 0.3f + 0.4f * Random.Float( r + 10u );
		Trace[k * 32 + Thoughts[k] % 32] = new Vector4( now, me + 1000 * goal, mode + (peril ? 10 : 0) + (escape >= 0 ? 100 : 0) + (flee >= 0 ? 1000 : 0) + (hand.z == now ? 10000 : 0), Route[b + me] );
		Thoughts[k]++;
		Mind[k] = new Vector4( goal, now + wait, mode, target );
		Hand[k] = new Vector4( hand.x, Hand[k].y, hand.z, hand.w );
		Shy[k] = new Vector4( Shy[k].x, Shy[k].y, shy.z, shy.w );
	}

	[Kernel( Threads = Party.Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id ) => Decide( (int)id );

	/// <summary>A seat's wish this frame: along its route, down the middle of the lane, stopping on the middle of the cell it waits on; whoever meets another body keeps to its own right of it, so two pass in one lane.</summary>
	Vector2 Walk( Party party, Office office, int k )
	{
		float now = party.Clock;
		var at = new Vector2( party.At[k].x, party.At[k].z );
		int cell = Office.CellOf( at ), b = k * Cells, goal = (int)Mind[k].x;
		int next = cell == goal ? -1 : Route[b + cell];
		float pace = Office.Cell / (Party.WalkSpeed * office.Pace( k ));
		var off = at - Office.Centre( cell );
		if ( next < 0 && cell != goal ) Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + 0.05f ), Mind[k].z, Mind[k].w );
		if ( next >= 0 )
		{
			float blast = office.Danger[next], mine = office.Danger[cell];
			bool shut = office.Fire[next] > now || office.Solid( next ) || (office.BombAt[next] != 0 && (int)Mind[k].z != Kick) || (blast > 0f && blast - now < pace * 1.1f && !(mine > 0f && mine <= blast));
			if ( shut ) { next = -1; Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + 0.1f ), Mind[k].z, Mind[k].w ); }
		}
		var want = Vector2.Zero; var met = Vector2.Zero;
		float gap = 1.5f;
		for ( int j = 0; j < party.Players; j++ )
		{
			var to = new Vector2( party.At[j].x, party.At[j].z ) - at;
			float far = length( to );
			if ( j == k || party.State[j] != Party.Alive || far >= gap || far < 0.01f ) continue;
			gap = far; met = abs( to.x ) >= abs( to.y ) ? new Vector2( sign( to.x ), 0f ) : new Vector2( 0f, sign( to.y ) );
		}
		var right = new Vector2( met.y, -met.x ) * PassRoom;
		if ( next >= 0 )
		{
			var axis = (Office.Centre( next ) - Office.Centre( cell )) / Office.Cell;
			float along = dot( off, axis );
			var aside = off - axis * along - (dot( met, axis ) > 0.5f ? right : Vector2.Zero);
			want = axis * (length( aside ) > 0.5f && along > 0.3f ? 0f : 1f) - aside * 3f;
		}
		else
		{
			var back = off - right;
			float far = length( back );
			if ( far > 0.1f ) want = back * (-min( far / 0.6f, 1f ) / far);
		}
		float push = length( want );
		if ( push > 1f ) want /= push;
		var feet = Feet[k];
		bool moved = length( at - new Vector2( feet.x, feet.y ) ) > 0.25f;
		if ( moved || push < 0.3f ) Feet[k] = new Vector4( moved ? at.x : feet.x, moved ? at.y : feet.y, now, feet.w );
		else if ( now - feet.z > 0.4f )
		{
			Feet[k] = new Vector4( at.x, at.y, now, feet.w + 1f );
			Shy[k] = new Vector4( next + 1, now + 1.2f, Shy[k].z, Shy[k].w );
			Mind[k] = new Vector4( Mind[k].x, 0f, Mind[k].z, Mind[k].w );
		}
		return want;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var office = Scene.First<Office>();
		bool here = party.IsValid() && office.IsValid() && party.Started && party.Floor == Party.Office && office.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing ? Party.Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true; Outs = party.Outs;
			for ( int k = 0; k < Party.Max; k++ ) { Mind[k] = new Vector4( -1f, 0f, Idle, -1f ); Hand[k] = Vector4.Zero; Shy[k] = Vector4.Zero; Fate[k] = Vector4.Zero; Feet[k] = new Vector4( party.At[k].x, party.At[k].z, now, 0f ); }
		}
		if ( party.Outs != Outs )
		{
			Outs = party.Outs;
			for ( int i = 0; i < Office.Blasts; i++ )
			{
				var blast = office.Blast[i];
				int owner = (int)blast.w;
				if ( blast.z <= 0f || now - blast.z > 0.8f || owner < 0 || owner >= party.Players || party.Bot[owner] == 0 || party.State[owner] != Party.Alive ) continue;
				if ( Random.Float( Random.Hash( (uint)(party.Frames + owner), 17u ) ) < 0.3f ) Hand[owner] = new Vector4( Hand[owner].x, now + 1.6f, Hand[owner].z, Hand[owner].w );
			}
		}
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] == Party.Alive || Fate[k].x > 0f ) continue;
			int fell = Office.CellOf( new Vector2( party.At[k].x, party.At[k].z ) ), lit = office.FireOf[fell] - 1;
			Fate[k] = new Vector4( now, lit >= 0 && office.Fire[fell] > now - 0.2f ? office.Blast[lit].w : -1f, Mind[k].z, Mind[k].x );
		}
		bool won = party.DecidedAt > 0f && now - party.DecidedAt < 1.5f;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); continue; }
			var want = Walk( party, office, k );
			party.Will( k, new Vector4( want.x, want.y, now < Hand[k].x ? 1f : 0f, won || (now < Hand[k].y && now > Hand[k].y - 1f) ? 1f : 0f ) );
		}
	}
}
