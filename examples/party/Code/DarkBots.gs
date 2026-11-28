using static Sandbox.Gpu.Glsl;

/// <summary>
/// Lights Out's bots. A bot knows where another seat is only when it could see it: a lit lamp down a clear line, a
/// body inside its own lamp's reach, everyone while the emergency lights are up, a rack that rattled, the alarm of
/// whoever is it close by. What it saw it remembers for a while and acts on that, right or not. One thread a seat
/// looks every frame and thinks every fraction of a second (slower for a worse player): whoever is it goes after the
/// seat it believes it can reach soonest, lunges with a dash and searches the aisles when it has lost everyone; the
/// others stop in the dark until their nerve gives, then run for where the racks hide them. OnUpdate walks every
/// seat along its route and tells Party (Party.Will).
/// </summary>
[Title( "Dark Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 26 )]
public sealed class DarkBots : GpuComponent
{
	public const int N = Dark.N, Cells = Dark.Cells, Max = Party.Max;
	public const int Idle = 0, Chase = 1, Search = 2, Hide = 3, Flee = 4, Sneak = 5, Shove = 6;
	const int None = 0, Saw = 1, Heard = 2;
	const float PassRoom = 0.5f, LampReach = 6f, AlarmReach = 9f, EarReach = 14f, LungeReach = 3.5f, Remembers = 8f;

	/// <summary>Every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>Every bot holds its nerve this well (0 bolts at once, 1 stays put; below 0: each seat its own).</summary>
	[Property] public float TestNerve { get; set; } = -1f;

	[Local] public int Live;
	[Local] public bool Set;
	[Buffer( Max )] public Vector4[] Mind;     // the cell it is going to, Clock of its next thought, what it is doing (Idle .. Shove), the seat it is after
	[Buffer( Max )] public Vector4[] Hand;     // holds the action until, taunts until, stands hesitating until, Clock it took up its chase
	[Buffer( Max )] public Vector4[] Aim;      // a point it walks straight at (x, z) until, runs wild until
	[Buffer( Max )] public Vector4[] Shy;      // a cell it could not walk into + 1, until; Clock it came to its hiding place; the surge it has reacted to
	[Buffer( Max )] public Vector4[] Nerve;    // the seat it gave up chasing + 1, until; keeps running until; moves to another hiding place at
	[Buffer( Max )] public Vector4[] Feet;     // where it last got somewhere (x, z), Clock then, times it gave a step up
	[Buffer( Max )] public Vector4[] Believe;  // where it thinks it is (x, z), how old that is (-1: no idea), how far that is from it
	[Buffer( Max )] public Vector4[] Tally;    // thoughts spent hiding, running, chasing, searching
	[Buffer( Max )] public Vector4[] Deeds;    // times it bolted from a hiding place, dashes, shoves, taunts
	[Buffer( Max )] public Vector4[] Snag;     // the last step it gave up: Clock, its cell + 1000 * (the cell it was walking to + 1), what it was doing + 10 walking straight + 100 running wild, the cell it was going to
	[Buffer( Max )] public int[] Thoughts;
	[Buffer( Max * Max )] public Vector4[] Know;   // per seat, of each other seat: where it last was (x, z), Clock of that, None / Saw / Heard
	[Buffer( Max * Max )] public Vector4[] Head;   // per seat, of each other seat: its velocity then (x, z), Clock its alarm was last placed
	[Buffer( Max * Cells )] public float[] Swept;  // per seat: Clock it last looked into each cell
	[Buffer( Max * Cells )] public int[] Route;    // per seat: the next cell from each cell of its way (-1: not on it)
	[Buffer( Max * Cells )] public int[] Steps;    // per seat: cells walked to reach each cell (-1: out of reach)
	[Buffer( Max * Cells )] public int[] Far;      // per seat: cells whoever is it walks to each cell from where the seat thinks it is (-1: unknown)
	[Buffer( Max * Cells )] public int[] From;
	[Buffer( Max * Cells )] public int[] Queue;

	static int StepX( int way ) => way == 0 ? 1 : way == 1 ? -1 : 0;
	static int StepZ( int way ) => way == 2 ? 1 : way == 3 ? -1 : 0;
	static bool Open( int x, int z ) => Dark.Inside( x, z ) && !Dark.Rack( x, z );
	static int Exits( int cell )
	{
		int x = cell % N, z = cell / N;
		return (Open( x + 1, z ) ? 1 : 0) + (Open( x - 1, z ) ? 1 : 0) + (Open( x, z + 1 ) ? 1 : 0) + (Open( x, z - 1 ) ? 1 : 0);
	}
	static bool Corner( int cell ) { int x = cell % N, z = cell / N; return (x == 0 || x == N - 1) && (z == 0 || z == N - 1); }
	static bool Middle( int cell ) { int x = cell % N, z = cell / N; return abs( x - N / 2 ) <= 1 && abs( z - N / 2 ) <= 1; }
	static Vector2 Unit( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }

	/// <summary>A point on the floor: `p` if no rack stands there, else `p` on the line of `sure`, else `sure`.</summary>
	static Vector2 Legal( Vector2 p, Vector2 sure )
	{
		float wall = Dark.Half - 0.5f;
		p = new Vector2( clamp( p.x, -wall, wall ), clamp( p.y, -wall, wall ) );
		if ( !Dark.Solid( Dark.CellOf( p ) ) ) return p;
		var q = new Vector2( p.x, sure.y );
		return Dark.Solid( Dark.CellOf( q ) ) ? sure : q;
	}

	/// <summary>Whether no rack stands between two points.</summary>
	[Rolled]
	static bool Sight( Vector2 a, Vector2 b )
	{
		var d = b - a;
		int n = clamp( (int)(length( d ) / 0.7f) + 1, 1, 54 );
		for ( int i = 1; i < n; i++ )
		{
			var p = a + d * ((float)i / n);
			if ( Dark.Rack( Dark.CellX( p.x ), Dark.CellX( p.y ) ) ) return false;
		}
		return true;
	}

	/// <summary>Sight, looked at half as closely: for weighing many cells.</summary>
	[Rolled]
	static bool Glimpse( Vector2 a, Vector2 b )
	{
		var d = b - a;
		int n = clamp( (int)length( d ) + 1, 1, 37 );
		for ( int i = 1; i < n; i++ )
		{
			var p = a + d * ((float)i / n);
			if ( Dark.Rack( Dark.CellX( p.x ), Dark.CellX( p.y ) ) ) return false;
		}
		return true;
	}

	/// <summary>Whether a body could walk the straight line between two points.</summary>
	static bool Lane( Vector2 a, Vector2 b )
	{
		var along = Unit( b - a );
		var side = new Vector2( along.y, -along.x ) * (Party.Reach - 0.05f);
		return Sight( a + side, b + side ) && Sight( a - side, b - side );
	}

	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float NerveOf( uint h ) => TestNerve >= 0f ? clamp( TestNerve, 0f, 1f ) : Random.Float( h + 1u );

	/// <summary>What seat k can see and hear this frame goes into what it knows.</summary>
	[Rolled]
	void Perceive( Party party, Dark dark, int k, float now )
	{
		var at = new Vector2( party.At[k].x, party.At[k].z );
		bool surge = dark.SurgeUntil > now;
		float reach = 1.5f + (LampReach - 1.5f) * (k == dark.It ? 1f : clamp( dark.Lamp[k].x, 0f, 1f ));
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			int slot = k * Max + j;
			var p = new Vector2( party.At[j].x, party.At[j].z );
			float far = length( p - at );
			bool lit = j == dark.It || dark.Lamp[j].x > 0.25f;
			if ( surge || ((lit || far < reach) && Sight( at, p )) )
			{
				Know[slot] = new Vector4( p.x, p.y, now, Saw );
				Head[slot] = new Vector4( party.Go[j].x, party.Go[j].z, Head[slot].z, 0f );
				continue;
			}
			uint e = Random.Hash( (uint)(k * 131 + j * 17 + 5), (uint)party.Frames );
			var off = new Vector2( Random.Float( e ) - 0.5f, Random.Float( e + 1u ) - 0.5f ) * 2f;
			float bump = dark.Lamp[j].w;
			bool rattled = bump > 0f && now - bump < 0.15f && far < EarReach;
			bool zapped = dark.TaggedAt > 0f && now - dark.TaggedAt < 0.15f && (j == dark.It || j == dark.Was);
			if ( rattled || zapped )
			{
				var heard = Legal( p + off * (zapped ? 0.3f : 1f), p );
				Know[slot] = new Vector4( heard.x, heard.y, now, Heard );
				Head[slot] = new Vector4( 0f, 0f, Head[slot].z, 0f );
			}
			else if ( j == dark.It && far < AlarmReach && now - Head[slot].z > 0.5f )
			{
				var heard = Legal( p + off * (1f + far * 0.3f), p );
				Know[slot] = new Vector4( heard.x, heard.y, now, Heard );
				Head[slot] = new Vector4( 0f, 0f, now, 0f );
			}
		}
		if ( dark.SurgeUntil != Shy[k].w )
		{
			uint h = Random.Hash( (uint)(k * 97 + 11), (uint)party.Luck );
			float wait = mix( 0.45f, 0.12f, (SkillOf( h ) - 0.35f) / 0.65f );
			Shy[k] = new Vector4( Shy[k].x, Shy[k].y, Shy[k].z, dark.SurgeUntil );
			if ( surge ) Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + wait ), Mind[k].z, Mind[k].w );
		}
	}

	[Rolled]
	void Decide( Party party, Dark dark, int k, float now )
	{
		var mind = Mind[k];
		if ( now < mind.y ) return;
		var hand = Hand[k]; var shy = Shy[k]; var nerves = Nerve[k]; var aim = Aim[k]; var tally = Tally[k]; var deeds = Deeds[k];
		uint h = Random.Hash( (uint)(k * 97 + 11), (uint)party.Luck ), r = Random.Hash( h + 9u, (uint)party.Frames );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f, nerve = NerveOf( h ), mischief = Random.Float( h + 2u );
		float wait = mix( 0.45f, 0.12f, able ) * (0.75f + 0.5f * Random.Float( r + 7u ));
		var at = new Vector2( party.At[k].x, party.At[k].z );
		int b = k * Cells, me = Dark.CellOf( at ), it = dark.It;
		int old = (int)mind.x, was = (int)mind.z, target = (int)mind.w;
		int blocked = now < shy.y ? (int)shy.x - 1 : -1;
		bool ready = now - party.ActedAt[k] >= Party.DashCooldown && party.Stunned[k] <= 0f;
		uint epoch = (uint)(int)(now / 1.2f + k * 0.37f);

		bool calm = k != it && was == Hide && old == me && now < nerves.w && dark.SurgeUntil <= now;
		if ( calm && it >= 0 && it < Max )
		{
			var danger = Know[k * Max + it];
			if ( (int)danger.w != None && now - danger.z < Remembers && length( new Vector2( danger.x, danger.y ) - at ) < 14f ) calm = false;
		}
		if ( calm )
		{
			if ( it >= 0 && now - shy.z > 3f && Random.Float( r + 17u ) < mischief * mischief * 0.005f ) { hand.y = now + 1.2f; Deeds[k] = new Vector4( deeds.x, deeds.y, deeds.z, deeds.w + 1f ); }
			Thoughts[k]++;
			Mind[k] = new Vector4( old, now + wait, Hide, -1f );
			Hand[k] = hand; Tally[k] = new Vector4( tally.x + 1f, tally.y, tally.z, tally.w ); Believe[k] = new Vector4( 0f, 0f, -1f, 99f );
			return;
		}

		for ( int c = 0; c < Cells; c++ ) { Steps[b + c] = -1; Far[b + c] = -1; Route[b + c] = -1; }
		Swept[b + me] = now;
		for ( int way = 0; way < 4; way++ )
			for ( int far = 1; far <= 3; far++ )
			{
				int x = me % N + StepX( way ) * far, z = me / N + StepZ( way ) * far;
				if ( !Open( x, z ) ) break;
				Swept[b + Dark.Index( x, z )] = now;
			}

		int goal = me, mode = Idle;
		var believe = new Vector4( 0f, 0f, -1f, 99f );
		if ( k == it )
		{
			int tail = 1;
			Queue[b] = me; Steps[b + me] = 0; From[b + me] = me;
			for ( int head = 0; head < Cells && head < tail; head++ )
			{
				int c = Queue[b + head], cx = c % N, cz = c / N;
				for ( int way = 0; way < 4; way++ )
				{
					int x = cx + StepX( way ), z = cz + StepZ( way );
					if ( !Open( x, z ) ) continue;
					int n = Dark.Index( x, z );
					if ( Steps[b + n] >= 0 || n == blocked ) continue;
					Steps[b + n] = Steps[b + c] + 1; From[b + n] = c; Queue[b + tail] = n; tail++;
				}
			}
			int pick = -1, spot = me, grudge = now < nerves.y ? (int)nerves.x - 1 : -1;
			float least = 1e9f;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				var know = Know[k * Max + j]; var head = Head[k * Max + j];
				float age = now - know.z;
				if ( (int)know.w == None || age > Remembers ) continue;
				if ( j == dark.Was && now < dark.SafeUntil ) continue;
				var seen = new Vector2( know.x, know.y );
				float gap = length( seen - at );
				if ( age > 0.4f && (me == Dark.CellOf( seen ) || (gap < LampReach && Sight( at, seen ))) ) { Know[k * Max + j] = Vector4.Zero; continue; }
				var ahead = Legal( seen + new Vector2( head.x, head.y ) * (min( age + gap / 14f, 0.9f ) * able), seen );
				int cell = Dark.CellOf( ahead ), steps = Steps[b + cell];
				if ( steps < 0 ) { cell = Dark.CellOf( seen ); steps = Steps[b + cell]; }
				if ( steps < 0 || (j == grudge && steps > 2) ) continue;
				float cost = steps + age * 2f + ((int)know.w == Heard ? 1.5f : 0f) - (Corner( cell ) ? 1.5f : Exits( cell ) <= 2 ? 0.5f : 0f) - (party.Bot[j] == 0 ? 1f : 0f);
				cost += Random.Float( r + 30u + (uint)j ) * 1.5f * (1.3f - able) - (j == target ? 2f : 0f) + (j == dark.Was && now - dark.TaggedAt < 5f ? 3f : 0f);
				if ( cost < least ) { least = cost; pick = j; spot = cell; }
			}
			if ( pick >= 0 )
			{
				if ( pick != target ) hand.w = now;
				else if ( now - hand.w > 7f + 6f * Random.Float( h + 4u ) ) { nerves = new Vector4( pick + 1, now + 5f, nerves.z, nerves.w ); hand.w = now; }
				goal = spot; mode = Chase; target = pick;
				tally.z += 1f;
			}
			else
			{
				target = -1;
				bool keeps = was == Search && old >= 0 && old < Cells && old != me && Steps[b + old] >= 0 && now - Swept[b + old] > 2f;
				goal = keeps ? old : me;
				float best = -1e9f;
				for ( int c = 0; c < Cells && !keeps; c++ )
				{
					if ( Steps[b + c] <= 0 ) continue;
					float score = min( now - Swept[b + c], 25f ) - Steps[b + c] * 0.6f + (Corner( c ) ? 2f : 0f) + 4f * Random.Float( Random.Hash( r + 50u, (uint)c ) );
					if ( score > best ) { best = score; goal = c; }
				}
				mode = Search;
				tally.w += 1f;
			}
		}
		else
		{
			target = -1;
			var know = it >= 0 && it < Max ? Know[k * Max + max( it, 0 )] : Vector4.Zero;
			var head = it >= 0 && it < Max ? Head[k * Max + max( it, 0 )] : Vector4.Zero;
			float age = now - know.z;
			bool known = (int)know.w != None && age < ((int)know.w == Saw ? Remembers : 3f);
			var seen = new Vector2( know.x, know.y );
			if ( known && (int)know.w == Saw && age > 0.5f && Sight( at, seen ) ) { known = false; Know[k * Max + it] = Vector4.Zero; }
			var foe = known ? Legal( seen + new Vector2( head.x, head.y ) * min( age, 0.5f ), seen ) : at;
			bool sees = known && (int)know.w == Saw && age < 0.25f;
			float gap = known ? length( foe - at ) : 99f;
			if ( known )
			{
				believe = new Vector4( foe.x, foe.y, age, gap );
				int origin = Dark.CellOf( foe ), tail = 1;
				Queue[b] = origin; Far[b + origin] = 0;
				for ( int qh = 0; qh < Cells && qh < tail; qh++ )
				{
					int c = Queue[b + qh], cx = c % N, cz = c / N;
					for ( int way = 0; way < 4; way++ )
					{
						int x = cx + StepX( way ), z = cz + StepZ( way );
						if ( !Open( x, z ) ) continue;
						int n = Dark.Index( x, z );
						if ( Far[b + n] >= 0 ) continue;
						Far[b + n] = Far[b + c] + 1; Queue[b + tail] = n; tail++;
					}
				}
			}
			{
				int tail = 1;
				Queue[b] = me; Steps[b + me] = 0; From[b + me] = me;
				for ( int qh = 0; qh < Cells && qh < tail; qh++ )
				{
					int c = Queue[b + qh], cx = c % N, cz = c / N, next = Steps[b + c] + 1;
					for ( int way = 0; way < 4; way++ )
					{
						int x = cx + StepX( way ), z = cz + StepZ( way );
						if ( !Open( x, z ) ) continue;
						int n = Dark.Index( x, z ), theirs = Far[b + n];
						if ( Steps[b + n] >= 0 || n == blocked ) continue;
						if ( theirs >= 0 && theirs <= 6 && (theirs <= next || theirs <= 1) ) continue;
						Steps[b + n] = next; From[b + n] = c; Queue[b + tail] = n; tail++;
					}
				}
			}

			bool freed = k == dark.Was && now < dark.SafeUntil;
			bool lit = dark.Lamp[k].x > 0.5f;
			float bolts = mix( 8.5f, 4f, nerve );
			if ( sees && lit ) bolts = max( bolts, 6f );
			float felt = gap + ((int)know.w == Heard ? 2.5f * nerve : 0f);
			bool charged = sees && gap < 6.5f && dot( new Vector2( head.x, head.y ), Unit( at - foe ) ) > 5f;
			bool runs = known && (felt < bolts || charged || (now < nerves.z && gap < bolts + 4f) || (freed && gap < 9f));

			int near = -1;
			if ( runs && sees && ready && gap > 2.5f && gap < 7f && mischief > 0.6f && Random.Float( r + 13u ) < (mischief - 0.6f) * 0.6f )
				for ( int j = 0; j < party.Players; j++ )
				{
					var other = Know[k * Max + j];
					if ( j == k || j == it || party.State[j] != Party.Alive || (int)other.w != Saw || now - other.z > 0.2f ) continue;
					var to = new Vector2( other.x, other.y ) - at;
					float far = length( to );
					if ( far < 0.95f || far > 2.4f || dot( Unit( to ), Unit( foe - at ) ) < 0.7f || !Lane( at, at + to ) ) continue;
					near = j;
				}

			if ( near >= 0 )
			{
				aim = new Vector4( Know[k * Max + near].x, Know[k * Max + near].y, now + 0.3f, aim.w );
				hand.x = now + 0.12f; deeds.z += 1f; deeds.y += 1f;
				goal = me; mode = Shove; wait = 0.3f;
				nerves.z = now + 1.2f;
				tally.y += 1f;
			}
			else if ( runs )
			{
				float best = -1e9f, juke = 0.6f + 1.5f * able;
				for ( int c = 0; c < Cells; c++ )
				{
					int steps = Steps[b + c];
					if ( steps < 0 ) continue;
					int theirs = Far[b + c] < 0 ? 12 : min( Far[b + c], 12 );
					float score = theirs * 1.2f - steps * 0.35f + (Exits( c ) >= 3 ? 0.8f : 0f) - (Corner( c ) ? 1f : 0f) - (theirs - steps < 1 ? 8f : 0f);
					if ( dot( Dark.Centre( c ) - at, new Vector2( party.Go[k].x, party.Go[k].z ) ) < -2f ) score -= 1f;
					if ( steps <= 9 && !Glimpse( foe, Dark.Centre( c ) ) ) score += 3.5f;
					score += juke * Random.Float( Random.Hash( h + (uint)c, epoch ) ) + (c == old && was == Flee ? 1.2f : 0f);
					if ( score > best ) { best = score; goal = c; }
				}
				mode = Flee;
				if ( was == Hide || was == Sneak ) deeds.x += 1f;
				nerves.z = max( nerves.z, now + 1.2f );
				bool closing = dot( new Vector2( head.x, head.y ), at - foe ) > 0f;
				bool clumsy = Random.Float( r + 14u ) < (1f - skill) * 0.12f && gap < 6f;
				if ( ready && sees && ((gap < 3.2f && closing) || clumsy) && goal != me ) { hand.x = now + 0.12f; deeds.y += 1f; }
				if ( gap < 3.5f && Random.Float( r + 15u ) < (1f - skill) * 0.25f ) aim.w = now + 0.35f;
				if ( goal == me && gap < 3.5f ) { var away = Legal( at + Unit( at - foe ) * 2f, at ); aim = new Vector4( away.x, away.y, now + wait, aim.w ); }
				tally.y += 1f;
			}
			else
			{
				bool hides = was == Hide || was == Sneak;
				if ( hides && known && gap < 14f && dark.SurgeUntil > now ) nerves.w = min( nerves.w, dark.SurgeUntil + 0.4f * Random.Float( h + 5u ) );
				bool keeps = hides && old >= 0 && old < Cells && Steps[b + old] >= 0 && now < nerves.w && !(known && gap < bolts + 3f && Sight( foe, Dark.Centre( old ) ));
				for ( int j = 0; j < party.Players && keeps; j++ )
				{
					var other = Know[k * Max + j];
					if ( j == k || (int)other.w != Saw || now - other.z > 1f || length( new Vector2( other.x, other.y ) - Dark.Centre( old ) ) > 1.9f ) continue;
					if ( was == Sneak || j < k ) keeps = false;
				}
				goal = keeps ? old : me;
				float best = -1e9f;
				for ( int c = 0; c < Cells && !keeps; c++ )
				{
					int steps = Steps[b + c];
					if ( steps < 0 ) continue;
					var mid = Dark.Centre( c );
					float score = 3f * Random.Float( Random.Hash( h + (uint)c, 77u ) ) - steps * 0.25f + (Exits( c ) <= 2 ? 1f : 0f) - (Middle( c ) ? 2f : 0f) - (c == old && hides ? 2f : 0f);
					if ( known ) score += min( Far[b + c] < 0 ? 10 : Far[b + c], 10 ) * 0.5f + (Glimpse( foe, mid ) ? 0f : 2f);
					for ( int j = 0; j < party.Players; j++ )
					{
						var other = Know[k * Max + j];
						if ( j == k || (int)other.w == None || now - other.z > 4f ) continue;
						float room = length( new Vector2( other.x, other.y ) - mid );
						if ( room < 3.2f ) score -= room < 2.1f ? 5f : 1.5f;
					}
					if ( score > best ) { best = score; goal = c; }
				}
				if ( !keeps ) { nerves.w = now + mix( 7f, 20f, nerve ) * (0.7f + 0.6f * Random.Float( r + 16u )); shy.z = 0f; }
				mode = goal == me ? Hide : Sneak;
				if ( mode == Hide && shy.z <= 0f ) shy.z = now;
				tally.x += 1f;
			}
		}

		bool pressed = mode == Flee && believe.w < 4.5f;
		if ( !pressed && mode != Hide && mode != Shove && Exits( me ) >= 3 && Random.Float( r + 8u ) < (1f - skill) * 0.05f ) hand.z = now + 0.25f + 0.35f * Random.Float( r + 10u );

		int walk = goal;
		for ( int i = 0; i < Cells && walk != me; i++ ) { int before = From[b + walk]; Route[b + before] = walk; walk = before; }
		Thoughts[k]++;
		Mind[k] = new Vector4( goal, now + wait, mode, target );
		Hand[k] = hand; Nerve[k] = nerves; Aim[k] = aim; Tally[k] = tally; Deeds[k] = deeds; Believe[k] = believe;
		Shy[k] = new Vector4( Shy[k].x, Shy[k].y, shy.z, Shy[k].w );
	}

	/// <summary>Whoever is it and has a seat it can see within a few steps down a clear lane goes straight at it, and dashes when that reaches.</summary>
	[Rolled]
	void Lunge( Party party, Dark dark, int k, float now )
	{
		if ( k != dark.It ) return;
		var at = new Vector2( party.At[k].x, party.At[k].z );
		uint h = Random.Hash( (uint)(k * 97 + 11), (uint)party.Luck );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f;
		int target = (int)Mind[k].w, pick = -1;
		float least = 4.5f;
		for ( int j = 0; j < party.Players; j++ )
		{
			var know = Know[k * Max + j];
			if ( j == k || party.State[j] != Party.Alive || (int)know.w != Saw || now - know.z > 0.12f ) continue;
			if ( j == dark.Was && now < dark.SafeUntil ) continue;
			var p = new Vector2( know.x, know.y );
			float far = length( p - at ) - (j == target ? 1f : 0f);
			if ( far >= least || !Lane( at, p ) ) continue;
			least = far; pick = j;
		}
		if ( pick < 0 ) return;
		var seen = new Vector2( Know[k * Max + pick].x, Know[k * Max + pick].y );
		float gap = length( seen - at );
		var ahead = Legal( seen + new Vector2( Head[k * Max + pick].x, Head[k * Max + pick].y ) * (min( gap / 12f, 0.3f ) * able), seen );
		Aim[k] = new Vector4( ahead.x, ahead.y, now + 0.1f, Aim[k].w );
		Mind[k] = new Vector4( Mind[k].x, Mind[k].y, Chase, pick );
		float eager = LungeReach + (1f - able) * 2.5f * Random.Float( Random.Hash( h + 21u, (uint)(int)(now * 0.7f) ) );
		bool ready = now - party.ActedAt[k] >= Party.DashCooldown && party.Stunned[k] <= 0f && now > Hand[k].x + 0.2f;
		if ( ready && gap < eager && gap > 1.3f )
		{
			Hand[k] = new Vector4( now + 0.1f, Hand[k].y, Hand[k].z, Hand[k].w );
			Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y + 1f, Deeds[k].z, Deeds[k].w );
		}
	}

	[Kernel( Threads = Party.Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id )
	{
		var party = Scene.First<Party>(); var dark = Scene.First<Dark>();
		int k = (int)id;
		if ( !party.IsValid() || !dark.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		float now = party.Clock;
		if ( ((party.Frames + k) & 1) == 0 || dark.SurgeUntil != Shy[k].w ) Perceive( party, dark, k, now );
		Decide( party, dark, k, now );
		Lunge( party, dark, k, now );
	}

	/// <summary>A seat's wish this frame: straight at what it lunges for, else along its route down the middle of the aisle, dead still on the cell it hides in; whoever meets another body keeps to its own right of it.</summary>
	Vector2 Walk( Party party, Dark dark, int k )
	{
		float now = party.Clock;
		var at = new Vector2( party.At[k].x, party.At[k].z );
		int cell = Dark.CellOf( at ), b = k * Cells, goal = (int)Mind[k].x, mode = (int)Mind[k].z;
		int next = cell == goal || goal < 0 ? -1 : Route[b + cell];
		var off = at - Dark.Centre( cell );
		var feet = Feet[k];
		if ( now < Hand[k].z ) { Feet[k] = new Vector4( feet.x, feet.y, now, feet.w ); return Vector2.Zero; }
		if ( next < 0 && cell != goal && goal >= 0 ) Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + 0.05f ), Mind[k].z, Mind[k].w );
		var want = Vector2.Zero; var met = Vector2.Zero;
		float gap = 1.5f;
		for ( int j = 0; j < party.Players; j++ )
		{
			var to = new Vector2( party.At[j].x, party.At[j].z ) - at;
			float far = length( to );
			if ( j == k || k == dark.It || party.State[j] != Party.Alive || far >= gap || far < 0.01f ) continue;
			gap = far; met = abs( to.x ) >= abs( to.y ) ? new Vector2( sign( to.x ), 0f ) : new Vector2( 0f, sign( to.y ) );
		}
		var right = new Vector2( met.y, -met.x ) * PassRoom;
		if ( now < Aim[k].z ) want = Unit( new Vector2( Aim[k].x, Aim[k].y ) - at ) * (length( new Vector2( Aim[k].x, Aim[k].y ) - at ) > 0.15f ? 1f : 0f);
		else if ( next >= 0 )
		{
			var axis = (Dark.Centre( next ) - Dark.Centre( cell )) / Dark.Cell;
			float along = dot( off, axis );
			var aside = off - axis * along - (dot( met, axis ) > 0.5f ? right : Vector2.Zero);
			want = axis * (length( aside ) > 0.5f && along > 0.3f ? 0f : 1f) - aside * 3f;
		}
		else if ( mode != Hide || length( off ) > (gap < 1.5f ? 0.8f : 0.35f) )
		{
			var back = mode == Hide ? off : off - right;
			float far = length( back );
			if ( far > 0.12f ) want = back * (-min( far / 0.6f, 1f ) / far);
		}
		float push = length( want );
		if ( push > 1f ) want /= push;
		if ( now < Aim[k].w )
		{
			float turn = Random.Float( Random.Hash( (uint)(k + 3), (uint)(int)(now * 4f) ) ) < 0.5f ? 0.8f : -0.8f;
			want = new Vector2( want.x * cos( turn ) - want.y * sin( turn ), want.x * sin( turn ) + want.y * cos( turn ) );
		}
		bool moved = length( at - new Vector2( feet.x, feet.y ) ) > 0.25f;
		if ( moved || push < 0.3f || party.Stunned[k] > 0f ) Feet[k] = new Vector4( moved ? at.x : feet.x, moved ? at.y : feet.y, now, feet.w );
		else if ( now - feet.z > 0.4f )
		{
			Feet[k] = new Vector4( at.x, at.y, now, feet.w + 1f );
			Snag[k] = new Vector4( now, cell + 1000 * (next + 1), mode + (now < Aim[k].z ? 10 : 0) + (now < Aim[k].w ? 100 : 0), goal );
			Shy[k] = new Vector4( next + 1, now + 1.2f, Shy[k].z, Shy[k].w );
			Mind[k] = new Vector4( Mind[k].x, 0f, Mind[k].z, Mind[k].w );
			Aim[k] = new Vector4( Aim[k].x, Aim[k].y, 0f, 0f );
		}
		return want;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var dark = Scene.First<Dark>();
		bool here = party.IsValid() && dark.IsValid() && party.Started && party.Floor == Party.Dark && dark.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing ? Party.Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true;
			for ( int k = 0; k < Party.Max; k++ )
			{
				float first = now + 0.25f + 0.07f * k + 0.5f * Random.Float( Random.Hash( (uint)(k * 97 + 11), (uint)party.Luck ) + 3u );
				Mind[k] = new Vector4( -1f, first, Idle, -1f ); Hand[k] = Vector4.Zero; Aim[k] = Vector4.Zero; Shy[k] = Vector4.Zero; Nerve[k] = Vector4.Zero;
				Believe[k] = new Vector4( 0f, 0f, -1f, 99f ); Tally[k] = Vector4.Zero; Deeds[k] = Vector4.Zero; Thoughts[k] = 0;
				Feet[k] = new Vector4( party.At[k].x, party.At[k].z, now, 0f );
				for ( int j = 0; j < Party.Max; j++ ) { Know[k * Max + j] = Vector4.Zero; Head[k * Max + j] = Vector4.Zero; }
			}
		}
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); continue; }
			var want = Walk( party, dark, k );
			party.Will( k, new Vector4( want.x, want.y, now < Hand[k].x ? 1f : 0f, now < Hand[k].y ? 1f : 0f ) );
		}
	}
}
