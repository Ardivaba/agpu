using static Sandbox.Gpu.Glsl;

/// <summary>
/// The beat's bots. One thread a seat hears the pattern to come a moment after it is laid (later for a worse player;
/// until then it sees only the tiles that warn), floods the tiles that hold from its own with the time it would reach
/// each one, and picks where to be when the floor changes: a tile that stays, reachable before its own drops, in the
/// middle of what stays, on a big island, away from a crowd, or beside whoever it is after; with none in reach yet it
/// waits at the edge nearest the tile that will rise and stay. It lines a shove up from
/// the side that throws its rival off the floor, dashes when the throw wins (seldom while the floor is wide, the
/// oftener the further the round has gone, and at every chance on the last island), and dashes home when it would not
/// make its tile on foot. OnUpdate walks every seat (never across a gap), steps it on its tile with the beat, times a
/// showy seat's last step for the beat, keeps each seat's ledger and tells Party (Party.Will).
/// </summary>
[Title( "Beat Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 32 )]
public sealed class BeatBots : GpuComponent
{
	public const int N = BeatTable.N, Tiles = BeatTable.Tiles;
	public const int Dance = 0, Seek = 1, Flee = 2, Stalk = 3;
	public const int Dropped = 1, Shoved = 2, Gap = 3, Edge = 4;
	const float Thrown = 2.7f, Lunge = 3.4f, Inset = 1.3f, Room = 1.5f, Forever = 1e6f;
	/// <summary>Seconds of open chances a bot lets go by between its shoves: in the early stages, the last but two, the last but one, and on the last island.</summary>
	const float Peace = 24f, Jostle = 10f, Scuffle = 5f, Brawl = 0.4f;

	/// <summary>Every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>Every bot is this bold (0 leaves at once and keeps a wide margin, 1 cuts it fine; below 0: each seat its own).</summary>
	[Property] public float TestNerve { get; set; } = -1f;
	/// <summary>Every bot is this mean (under 0.25 it only flees, from 0.5 it stalks; below 0: each seat its own).</summary>
	[Property] public float TestMischief { get; set; } = -1f;
	/// <summary>Every bot shows off this much (bigger steps, hops and last steps timed for the beat; below 0: each seat its own).</summary>
	[Property] public float TestShow { get; set; } = -1f;
	/// <summary>The bots dance and never shove.</summary>
	[Property] public bool TestCalm { get; set; }

	[Local] public int Live;
	[Local] public bool Set;
	[Local] public float LaidAt;          // Clock the pattern to come was last laid
	[Local] public int PatLo;
	[Local] public int PatHi;
	[Local] public int SafeLo;
	[Local] public int SafeHi;
	[Local] public int Due;               // the beat of the change the ledger waits for (-1: none)
	[Local] public Vector4 Heart;         // x, z: the middle of the tiles that stay
	[Buffer( Party.Max )] public Vector4[] Mind;    // the tile it is going to, Clock of its next thought, Dance / Seek / Flee / Stalk, the seat it is after
	[Buffer( Party.Max )] public Vector4[] Plan;    // Clock the pattern it last heard was laid, Clock it takes it in, 1 = it times its last step for the beat, Clock it next picks whom to be after
	[Buffer( Party.Max )] public Vector4[] Hand;    // holds the action until, taunts until, Clock it last dashed, the seat it dashed at + 1 (0: none, or counted)
	[Buffer( Party.Max )] public Vector4[] Aim;     // the way its dash goes (x, z), keeps to it until, 1 = a dash home
	[Buffer( Party.Max )] public Vector4[] Stand;   // where on its tile it stands (x, z from the middle), 1 = it is lining a shove up
	[Buffer( Party.Max )] public int[] Dizzy;       // 1 = it was stunned last frame
	[Buffer( Party.Max )] public int[] Under;       // the tile it was over last frame (-1: off the floor)
	[Buffer( Party.Max )] public Vector4[] Deeds;   // changes it was on its tile for, changes it was not, shoves it made, shoves that landed
	[Buffer( Party.Max )] public Vector4[] More;    // its perfects, times it was shoved, dashes home, seats its shoves put out
	[Buffer( Party.Max )] public Vector4[] Fate;    // how a seat went out: Clock (0: still in), Dropped / Shoved / Gap / Edge, the seat that shoved it (-1: none), the tile it was going to
	[Buffer( Party.Max )] public Vector4[] End;     // going out: the tile it was over (-1: off the floor), the beat, seconds its tile had left when it last thought, 1 = it had taken the pattern in
	[Buffer( Party.Max )] public int[] Thoughts;
	[Buffer( Party.Max * 32 )] public Vector4[] Trace;  // a seat's last thoughts: Clock, its tile + 100 * the tile it goes to, what it does + 10 knows the pattern + 100 its own tile stays + 1000 it will be late, seconds its own tile has left (capped at the change)
	[Buffer( Tiles )] public int[] Isle;                // tiles in the island of tiles that stay a tile is part of (0: it does not stay)
	[Buffer( Tiles )] public int[] Pool;
	[Buffer( Tiles )] public int[] Haven;               // the nearest tile that will be there and stay (-1: none)
	[Buffer( Party.Max * Tiles )] public int[] Route;   // per seat: the next tile from each tile of its way (-1: not on it)
	[Buffer( Party.Max * Tiles )] public int[] Steps;   // per seat: tiles walked to reach each tile (-1: out of reach)
	[Buffer( Party.Max * Tiles )] public int[] From;
	[Buffer( Party.Max * Tiles )] public int[] Queue;
	[Buffer( Party.Max * Tiles )] public float[] Crowd; // per seat: the others on each tile or bound for it
	[Buffer( Party.Max * Tiles )] public float[] Risk;  // per seat: seconds too late it would be off the worst tile of its way to each tile (0: in time)

	static int StepX( int way ) => way == 0 ? 1 : way == 1 ? -1 : 0;
	static int StepZ( int way ) => way == 2 ? 1 : way == 3 ? -1 : 0;
	static bool Inside( int x, int z ) => x >= 0 && z >= 0 && x < N && z < N;
	static bool Beside( int a, int b ) => abs( a % N - b % N ) + abs( a / N - b / N ) == 1;
	static uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 97 + 11), (uint)luck );
	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	static Vector2 Within( Vector2 at, Vector2 mid, float half ) => new Vector2( clamp( at.x, mid.x - half, mid.x + half ), clamp( at.y, mid.y - half, mid.y + half ) );

	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float NerveOf( uint h ) => TestNerve >= 0f ? clamp( TestNerve, 0f, 1f ) : Random.Float( h + 1u );
	float MischiefOf( uint h ) => TestMischief >= 0f ? clamp( TestMischief, 0f, 1f ) : Random.Float( h + 2u );
	float ShowOf( uint h ) => TestShow >= 0f ? clamp( TestShow, 0f, 1f ) : Random.Float( h + 3u );

	/// <summary>Seconds until the floor next changes.</summary>
	static float Left( Beat beat ) => beat.ChangeAt > beat.Count ? min( (beat.ChangeAt - beat.Count - beat.Part) * Beat.BeatSeconds, 99f ) : beat.Every * Beat.BeatSeconds;
	static bool Lit( Beat beat, int tile ) => beat.TileIs[max( tile, 0 )].x > 0.5f;
	/// <summary>Seconds until a tile drops (Forever: nothing says it will): on its own beat where the floor has set one, else on the change if it is not in the pattern to come. A seat that has not taken the pattern in sees only the tiles that warn.</summary>
	static float Lasts( Beat beat, int tile, bool knows )
	{
		int t = max( tile, 0 );
		float told = beat.Fate[t].x, drops = told >= 0f ? told : beat.TileIs[t].x < 0.5f && beat.ChangeAt < Beat.Never ? beat.ChangeAt : -1f;
		bool seen = knows || (int)beat.Tile[t].x == Beat.Warned;
		return seen && drops >= 0f ? max( (drops - beat.Count - beat.Part) * Beat.BeatSeconds, 0f ) : Forever;
	}
	static bool Firm( Beat beat, Vector2 at ) { int tile = Beat.Over( at ); return tile >= 0 && beat.Holds( max( tile, 0 ) ); }

	/// <summary>Whether the straight way between two spots is over tiles that hold all along and, once off `mine`, last `need` seconds more.</summary>
	[Rolled]
	bool Clear( Beat beat, Vector2 from, Vector2 to, float need, int mine, bool knows )
	{
		bool clear = true;
		for ( int i = 1; i <= 12; i++ )
		{
			int tile = Beat.Over( mix( from, to, i / 12f ) );
			if ( tile < 0 || !beat.Holds( max( tile, 0 ) ) || (tile != mine && Lasts( beat, tile, knows ) < need) ) clear = false;
		}
		return clear;
	}

	/// <summary>How many tiles each island of the tiles that stay has, and their middle.</summary>
	[Rolled]
	void Islands( Beat beat )
	{
		var mid = Vector2.Zero;
		int stay = 0;
		for ( int i = 0; i < Tiles; i++ )
		{
			bool stays = beat.Holds( i ) && Lasts( beat, i, true ) >= Forever;
			Isle[i] = stays ? -1 : 0;
			if ( stays ) { mid += Beat.TileAt( i ); stay++; }
		}
		mid /= max( stay, 1 );
		Heart = new Vector4( mid.x, mid.y, stay, 0f );
		for ( int seed = 0; seed < Tiles; seed++ )
		{
			if ( Isle[seed] != -1 ) continue;
			int tail = 1;
			Pool[0] = seed; Isle[seed] = -2;
			for ( int head = 0; head < Tiles && head < tail; head++ )
			{
				int c = Pool[head], cx = c % N, cz = c / N;
				for ( int way = 0; way < 4; way++ )
				{
					int x = cx + StepX( way ), z = cz + StepZ( way );
					if ( !Inside( x, z ) ) continue;
					int n = x + z * N;
					if ( Isle[n] != -1 ) continue;
					Isle[n] = -2; Pool[tail] = n; tail++;
				}
			}
			for ( int i = 0; i < Tiles && i < tail; i++ ) Isle[Pool[i]] = tail;
		}
		bool last = beat.Stage >= BeatTable.Stages - 1;
		for ( int i = 0; i < Tiles; i++ )
		{
			int near = -1;
			float least = 1e9f;
			for ( int j = 0; j < Tiles; j++ )
			{
				float far = length( Beat.TileAt( i ) - Beat.TileAt( j ) );
				if ( (Isle[j] != 0 || (!last && Lit( beat, j ) && Lasts( beat, j, true ) >= Forever)) && far < least ) { least = far; near = j; }
			}
			Haven[i] = near;
		}
	}

	[Rolled]
	void Decide( int k )
	{
		var party = Scene.First<Party>(); var beat = Scene.First<Beat>();
		if ( !party.IsValid() || !beat.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		var mind = Mind[k];
		float now = party.Clock;
		if ( now < mind.y || party.Stunned[k] > 0f || now < Aim[k].z ) return;
		var plan = Plan[k];
		uint h = Seed( k, party.Luck ), r = Random.Hash( h + 9u, (uint)party.Frames );
		float skill = SkillOf( h ), nerve = NerveOf( h ), mischief = MischiefOf( h ), show = ShowOf( h );
		float able = (skill - 0.35f) / 0.65f;
		var at = Flat( party.At[k] );
		int b = k * Tiles, me = Beat.Over( at ), old = (int)mind.x, target = (int)mind.w;
		bool knows = now >= plan.y, last = beat.Stage >= BeatTable.Stages - 1;
		float left = Left( beat );
		float wait = mix( 0.4f, 0.1f, able ) * (0.75f + 0.5f * Random.Float( r + 7u ));
		if ( Random.Float( r + 8u ) < (1f - skill) * 0.06f ) wait += 0.25f + 0.35f * Random.Float( r + 10u );

		if ( me < 0 || !beat.Holds( max( me, 0 ) ) )
		{
			int near = -1;
			float least = 1e9f;
			for ( int c = 0; c < Tiles; c++ )
			{
				float far = length( at - Within( at, Beat.TileAt( c ), Inset ) );
				if ( beat.Holds( c ) && far < least ) { least = far; near = c; }
			}
			Mind[k] = new Vector4( near, now + 0.1f, Flee, target );
			Stand[k] = Vector4.Zero;
			return;
		}

		for ( int c = 0; c < Tiles; c++ ) { Crowd[b + c] = 0f; Risk[b + c] = 0f; Steps[b + c] = -1; Route[b + c] = -1; }
		int top = -1, most = 0;
		for ( int j = 0; j < party.Players; j++ )
			if ( j != k && party.State[j] == Party.Alive && party.Score[j] > most ) { most = party.Score[j]; top = j; }
		int grudge = now < party.Poise[k].w ? (int)party.Poise[k].z - 1 : -1;
		int pick = -1, close = -1;
		float cheapest = 1e9f, closest = 1e9f;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			var foe = Flat( party.At[j] );
			int on = Beat.Over( foe ), bound = party.Bot[j] != 0 ? (int)Mind[j].x : Beat.Over( foe + Flat( party.Go[j] ) * 0.5f );
			if ( on >= 0 ) Crowd[b + max( on, 0 )] += 1f;
			if ( bound >= 0 && bound < Tiles && bound != on ) Crowd[b + clamp( bound, 0, Tiles - 1 )] += 0.7f;
			float far = length( foe - at );
			float cost = far * (0.6f + 0.8f * Random.Float( r + 30u + (uint)j )) * (party.Bot[j] == 0 ? 1f - 0.4f * mischief : 1f) * (j == top ? 1f - 0.3f * mischief : 1f) * (j == grudge ? 0.6f : 1f);
			if ( cost < cheapest ) { cheapest = cost; pick = j; }
			if ( far < closest ) { closest = far; close = j; }
		}
		if ( now >= plan.w || target < 0 || target == k || party.State[clamp( target, 0, Party.Max - 1 )] != Party.Alive ) { target = pick; plan.w = now + 2.5f + 3f * Random.Float( r + 5u ); }
		var prey = target >= 0 ? Flat( party.At[max( target, 0 )] ) : Vector2.Zero;
		int preyOn = target >= 0 ? Beat.Over( prey ) : -1;

		uint epoch = (uint)(int)(now / mix( 0.7f, 3f, able ) + k * 0.37f);
		float slack = 0.08f + 0.3f * (1f - nerve), hurry = mix( 0.7f, 1f, able ), own = Lasts( beat, me, knows );
		bool mine = own >= Forever;
		var heart = new Vector2( Heart.x, Heart.y );
		int goal = me, tail = 1;
		float best = -1e9f, goalLate = 0f;
		Queue[b] = me; Steps[b + me] = 0; From[b + me] = me;
		for ( int head = 0; head < Tiles && head < tail; head++ )
		{
			int c = Queue[b + head], steps = Steps[b + c], cx = c % N, cz = c / N, around = 0;
			for ( int way = 0; way < 4; way++ )
			{
				int x = cx + StepX( way ), z = cz + StepZ( way );
				if ( !Inside( x, z ) ) continue;
				int n = x + z * N;
				bool holds = beat.Holds( n );
				float until = Lasts( beat, n, knows );
				if ( holds && until >= Forever ) around++;
				if ( !holds || Steps[b + n] >= 0 ) continue;
				float through = (length( Beat.TileAt( n ) - at ) + 2.2f) / Party.WalkSpeed + 0.1f;
				Risk[b + n] = max( Risk[b + c], until >= Forever ? 0f : through - until );
				Steps[b + n] = steps + 1; From[b + n] = c; Queue[b + tail] = n; tail++;
			}
			var mid = Beat.TileAt( c );
			float takes = steps == 0 ? 0f : max( length( at - Within( at, mid, Inset ) ), (steps - 1) * BeatTable.Tile * 0.85f + 0.7f ) / Party.WalkSpeed + 0.08f;
			float lasts = Lasts( beat, c, knows );
			bool safe = lasts >= Forever, fair = lasts > left + 0.3f;
			float gone = Risk[b + From[b + c]];
			float late = steps == 0 ? -1f : max( mine ? -1f : takes * hurry + slack - own, gone > 0f ? gone : -1f );
			float score = safe ? 6f + 0.7f * around + (knows ? 0.25f * min( Isle[c], 8 ) * (last ? 2f : 1f) : 0f) : fair ? 3.5f + 0.3f * around : min( lasts, 3f ) - 14f + (knows && Haven[c] >= 0 ? 4f * able * (1f - min( length( Beat.TileAt( max( Haven[c], 0 ) ) - mid ) / BeatTable.Tile, 3f ) / 3f) : 0f);
			score -= late > 0f && (safe || fair) ? 8f + 6f * late : 0f;
			score -= steps * 0.45f + Crowd[b + c] * (mischief < 0.25f ? 2.4f : 1.2f) + (min( min( cx, cz ), min( N - 1 - cx, N - 1 - cz ) ) == 0 ? 0.3f : 0f);
			score -= knows ? (last ? 0.6f : 0.15f) * able * length( mid - heart ) / BeatTable.Tile : 0f;
			if ( !TestCalm && mischief >= 0.5f && preyOn >= 0 && safe && late <= 0f && (c == preyOn || Beside( c, max( preyOn, 0 ) )) ) score += 1.6f * mischief + (c == preyOn ? 1.2f : 0f);
			score += Random.Float( Random.Hash( h + (uint)c, epoch ) ) * (0.3f + 1.6f * (1f - able)) + (c == old ? mix( 0.5f, 1.5f, able ) : 0f);
			if ( score > best ) { best = score; goal = c; goalLate = late; }
		}

		bool timed = show > 0.45f && able > 0.35f && nerve > 0.25f && Random.Float( Random.Hash( h + 21u, (uint)(int)(plan.x * 10f) ) ) < show;
		bool keen = now - beat.Dancer[k].y > 1.5f * Beat.BeatSeconds && Random.Float( Random.Hash( h + 22u, (uint)(max( beat.Count, 0 ) >> 1) ) ) < show * mix( 0.25f, 0.6f, able );
		if ( goal == me && knows && mine && Lit( beat, me ) && show > 0.4f && (!last || able > 0.6f) && keen )
		{
			int way = (int)(Random.Float( r + 15u ) * 4f) & 3, x = me % N + StepX( way ), z = me / N + StepZ( way ), hop = clamp( x + z * N, 0, Tiles - 1 );
			if ( Inside( x, z ) && beat.Holds( hop ) && Lit( beat, hop ) && Lasts( beat, hop, true ) >= Forever && Crowd[b + hop] <= 0f && Steps[b + hop] == 1 ) { goal = hop; timed = true; }
		}
		int mode = goal == me ? Dance : mine ? Seek : Flee;
		int walk = goal;
		for ( int i = 0; i < Tiles && walk != me; i++ ) { int before = From[b + walk]; Route[b + before] = walk; walk = before; }

		var stand = Vector4.Zero;
		var home = Beat.TileAt( me );
		if ( goal == me )
		{
			bool stalks = !TestCalm && mischief >= 0.5f && preyOn >= 0 && (preyOn == me || Beside( me, max( preyOn, 0 ) )) && own > 1.5f;
			var push = Vector2.Zero;
			float room = 2.6f;
			var under = Beat.TileAt( max( preyOn, 0 ) );
			for ( int way = 0; way < 4; way++ )
			{
				int x = max( preyOn, 0 ) % N + StepX( way ), z = max( preyOn, 0 ) / N + StepZ( way ), n = clamp( x + z * N, 0, Tiles - 1 );
				var d = new Vector2( StepX( way ), StepZ( way ) );
				float free = BeatTable.Tile * 0.5f - dot( prey - under, d );
				bool hazard = !Inside( x, z ) || !beat.Holds( n ) || Lasts( beat, n, knows ) < 1.2f;
				if ( hazard && free < room ) { room = free; push = d; }
			}
			var spot = prey - push * 1.5f;
			var haven = Within( Beat.TileAt( max( Haven[me], 0 ) ) - home, Vector2.Zero, 1.4f );
			if ( !mine && knows && Haven[me] >= 0 && Haven[me] != me ) stand = new Vector4( haven.x, haven.y, 1f, 0f );
			else if ( stalks && length( push ) > 0.5f && Beat.Over( spot ) == me )
			{
				var off = Within( spot, home, 1.6f ) - home;
				stand = new Vector4( off.x, off.y, 1f, 0f );
				mode = Stalk;
			}
			else if ( close >= 0 && closest < 6f && Random.Float( h + 17u ) < 0.2f + 0.8f * able )
			{
				var foe = Flat( party.At[max( close, 0 )] );
				float kept = -1e9f;
				for ( int i = 0; i < 5; i++ )
				{
					var off = i == 0 ? Vector2.Zero : new Vector2( StepX( i - 1 ), StepZ( i - 1 ) ) * 1.1f;
					var p = home + off;
					var n = p - foe;
					float far = length( n );
					var lands = p + n * (Thrown / max( far, 0.01f ));
					bool sound = Firm( beat, lands ) && Lasts( beat, Beat.Over( lands ), knows ) > 1.2f;
					float value = (sound ? 2f : 0f) + 0.12f * far - (i == 0 ? 0f : 0.25f);
					if ( value > kept ) { kept = value; stand = new Vector4( off.x, off.y, 0f, 0f ); }
				}
			}
		}

		bool can = now - party.ActedAt[k] >= Party.DashCooldown + 0.05f && party.Since > 1.2f;
		bool dashed = false;
		if ( goal != me && !mine && goalLate > 0f && can && Random.Float( r + 16u ) < 0.3f + 0.7f * able )
		{
			var entry = Within( at, Beat.TileAt( goal ), Inset );
			float far = length( entry - at );
			var way = (entry - at) / max( far, 0.01f );
			if ( far > 1.8f && Clear( beat, at, at + way * min( far, Lunge + 0.4f ), 0f, me, knows ) )
			{
				Aim[k] = new Vector4( way.x, way.y, now + 0.2f, 1f );
				Hand[k] = new Vector4( now + 0.12f, Hand[k].y, now, 0f );
				More[k] = new Vector4( More[k].x, More[k].y, More[k].z + 1f, More[k].w );
				dashed = true;
			}
		}
		if ( !dashed && can && !TestCalm && mischief >= 0.25f )
		{
			int victim = -1;
			float worth = 0f;
			var thrust = Vector2.Zero;
			bool careless = Random.Float( r + 18u ) < (1f - able) * 0.3f;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				var foe = Flat( party.At[j] ) + Flat( party.Go[j] ) * 0.1f;
				var to = foe - at;
				float far = length( to );
				if ( far > 2.9f || far < 0.3f ) continue;
				var n = to / far;
				var lands = foe + n * Thrown;
				int landsOn = Beat.Over( lands ), rest = Beat.Over( foe - n * 0.9f );
				bool gone = !Firm( beat, foe + n * 1.4f ) || !Firm( beat, lands );
				bool doomed = !gone && Lasts( beat, landsOn, knows ) < 0.95f;
				bool wins = gone || doomed, bother = !wins && Lasts( beat, landsOn, knows ) < Forever && mine;
				bool sound = rest >= 0 && beat.Holds( max( rest, 0 ) ) && (careless || Firm( beat, at + n * Lunge ));
				bool risky = Lasts( beat, rest, knows ) < 1.1f;
				if ( !sound || (risky && !(wins && nerve > 0.4f)) ) continue;
				float value = (wins ? 3f : bother ? 1f : 0f) * (party.Bot[j] == 0 ? 1f + 0.5f * mischief : 1f) * (j == top ? 1f + 0.4f * mischief : 1f) * (j == grudge ? 1.3f : 1f) * (j == target ? 1.2f : 1f);
				if ( value > worth ) { worth = value; victim = j; thrust = n; }
			}
			int ends = BeatTable.Stages - 1;
			float every = (last ? Brawl : beat.Stage == ends - 1 ? Scuffle : beat.Stage == ends - 2 ? Jostle : Peace) * (!last && party.Standing <= 4 ? 2f : 1f);
			float chance = (worth >= 3f ? 0.4f + 0.6f * max( mischief, able * 0.6f ) : 0.3f * mischief * (left < 1.2f ? 1f : 0.4f)) * min( wait / every, 1f );
			if ( victim >= 0 && Random.Float( r + 14u ) < chance )
			{
				float off = (Random.Float( r + 19u ) - 0.5f) * (1f - able), c = cos( off ), s = sin( off );
				Aim[k] = new Vector4( thrust.x * c - thrust.y * s, thrust.x * s + thrust.y * c, now + 0.24f, 0f );
				Hand[k] = new Vector4( now + 0.12f, Hand[k].y, now, victim + 1 );
				Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y, Deeds[k].z + 1f, Deeds[k].w );
			}
		}

		Trace[k * 32 + Thoughts[k] % 32] = new Vector4( now, me + 100 * goal, mode + (knows ? 10 : 0) + (mine ? 100 : 0) + (goalLate > 0f ? 1000 : 0), min( own, left ) );
		Thoughts[k]++;
		Mind[k] = new Vector4( goal, now + wait, mode, target );
		Plan[k] = new Vector4( Plan[k].x, Plan[k].y, timed ? 1f : 0f, plan.w );
		Stand[k] = stand;
	}

	[Kernel( Threads = Party.Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id ) => Decide( (int)id );

	/// <summary>The step a seat dances on its tile this beat: side to side, round a box or to and fro, each seat its own way round; a worse dancer is behind the beat.</summary>
	Vector2 Sway( Party party, Beat beat, int k )
	{
		uint h = Seed( k, party.Luck );
		float able = (SkillOf( h ) - 0.35f) / 0.65f, reach = 0.35f + 0.5f * ShowOf( h );
		float beats = beat.Count + beat.Part - (1f - able) * 0.35f * Random.Float( h + 32u );
		int step = ((int)floor( beats ) + k) & 3, style = (int)(Random.Float( h + 31u ) * 3f);
		var move = style == 0 ? new Vector2( step == 0 ? -1f : step == 2 ? 1f : 0f, 0f ) : style == 1 ? new Vector2( step == 0 || step == 3 ? -0.7f : 0.7f, step < 2 ? -0.7f : 0.7f ) : new Vector2( 0f, (step & 2) != 0 ? 1f : -1f );
		float turn = 6.2832f * Random.Float( h + 33u ), c = cos( turn ), s = sin( turn );
		return new Vector2( move.x * c - move.y * s, move.x * s + move.y * c ) * reach;
	}

	/// <summary>A seat's wish this frame: its dash while that lasts; to its tile by the straight way when that is over tiles that hold, else tile by tile along its route; on its tile, to where it stands, stepping with the beat.</summary>
	Vector2 Walk( Party party, Beat beat, int k )
	{
		float now = party.Clock;
		var aim = Aim[k];
		if ( now < aim.z ) return new Vector2( aim.x, aim.y );
		var at = Flat( party.At[k] );
		int cell = Beat.Over( at ), goal = (int)Mind[k].x, b = k * Tiles;
		if ( goal < 0 || goal >= Tiles ) goal = cell;
		if ( goal < 0 ) return -at / max( length( at ), 0.01f );
		bool knows = now >= Plan[k].y, firm = cell >= 0 && beat.Holds( max( cell, 0 ) );
		var mid = Beat.TileAt( goal );
		var point = at;
		if ( cell == goal )
		{
			var stand = Stand[k];
			var off = new Vector2( stand.x, stand.y ) + (stand.z > 0.5f ? Vector2.Zero : Sway( party, beat, k ));
			point = mid + Within( off, Vector2.Zero, stand.z > 0.5f ? 1.6f : Room );
		}
		else
		{
			var entry = Within( at, mid, Inset );
			float far = length( entry - at );
			int next = firm ? Route[b + max( cell, 0 )] : -1;
			if ( !firm || (far < 9f && Clear( beat, at, entry, far / Party.WalkSpeed + 0.3f, cell, knows )) )
			{
				point = entry;
				uint h = Seed( k, party.Luck );
				float reach = length( at - Within( at, mid, BeatTable.Tile * 0.5f ) );
				float goes = reach / Party.WalkSpeed + 0.075f + (1f - (SkillOf( h ) - 0.35f) / 0.65f) * 0.12f * (Random.Float( h + 34u ) - 0.5f), until = (1f - beat.Part) * Beat.BeatSeconds;
				bool waits = Lasts( beat, cell, knows ) > (goes < until ? until : until + Beat.BeatSeconds) + 0.15f;
				if ( Plan[k].z > 0.5f && firm && knows && Lit( beat, goal ) && waits && reach < 1.3f && (goes < until - 0.02f || goes > until + 0.04f) ) point = at;
			}
			else if ( next >= 0 && beat.Holds( max( next, 0 ) ) ) point = Beat.TileAt( max( next, 0 ) );
			else
			{
				point = Within( at, Beat.TileAt( max( cell, 0 ) ), Inset );
				Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + 0.05f ), Mind[k].z, Mind[k].w );
			}
		}
		var to = point - at;
		float gap = length( to );
		return gap > 0.06f ? to * (min( gap / 0.6f, 1f ) / gap) : Vector2.Zero;
	}

	/// <summary>Hears the pattern to come when it is laid: every seat takes it in a moment later, a worse player later still; counts the islands again when the tiles that stay change.</summary>
	[Rolled]
	void Listen( Party party, Beat beat, float now )
	{
		int lo = 0, hi = 0, slo = 0, shi = 0;
		for ( int i = 0; i < Tiles; i++ )
		{
			bool lit = Lit( beat, i ), safe = beat.Holds( i ) && Lasts( beat, i, true ) >= Forever;
			int bit = 1 << (i % 18);
			if ( i < 18 ) { lo |= lit ? bit : 0; slo |= safe ? bit : 0; }
			else { hi |= lit ? bit : 0; shi |= safe ? bit : 0; }
		}
		bool laid = lo != PatLo || hi != PatHi;
		if ( laid )
		{
			PatLo = lo; PatHi = hi; LaidAt = now;
			float span = min( Left( beat ), beat.Every * Beat.BeatSeconds );
			for ( int k = 0; k < Party.Max; k++ )
			{
				uint h = Seed( k, party.Luck ), r = Random.Hash( h + 40u, (uint)party.Frames );
				float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f;
				float slow = min( mix( 0.3f, 0.06f, able ) * span, 0.7f ) * (0.7f + 0.6f * Random.Float( r )) + (Random.Float( r + 1u ) < (1f - skill) * 0.08f ? 0.3f * span : 0f);
				Plan[k] = new Vector4( now, now + slow, Plan[k].z, Plan[k].w );
			}
		}
		if ( laid || slo != SafeLo || shi != SafeHi ) { SafeLo = slo; SafeHi = shi; Islands( beat ); }
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var beat = Scene.First<Beat>();
		bool here = party.IsValid() && beat.IsValid() && party.Started && party.Floor == Party.Beat && beat.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing && !beat.TestStill ? Party.Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true; Due = -1; PatLo = -1; PatHi = -1; SafeLo = -1; SafeHi = -1; LaidAt = now; Heart = Vector4.Zero;
			for ( int k = 0; k < Party.Max; k++ )
			{
				Mind[k] = new Vector4( -1f, 0f, Dance, -1f ); Plan[k] = Vector4.Zero; Hand[k] = Vector4.Zero; Aim[k] = Vector4.Zero; Stand[k] = Vector4.Zero;
				Dizzy[k] = 0; Under[k] = -1; Deeds[k] = Vector4.Zero; More[k] = Vector4.Zero; Fate[k] = Vector4.Zero; End[k] = Vector4.Zero; Thoughts[k] = 0;
			}
		}
		Listen( party, beat, now );
		bool changed = playing && Due >= 0 && beat.Count >= Due;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 ) continue;
			var at = Flat( party.At[k] );
			int over = party.State[k] == Party.Alive ? Beat.Over( at ) : Under[k];
			if ( party.State[k] != Party.Alive )
			{
				if ( Fate[k].x > 0f || !playing ) continue;
				bool shoved = party.Poise[k].z > 0.5f && now - (party.Poise[k].w - 7f) < 1.6f;
				int shover = shoved ? (int)party.Poise[k].z - 1 : -1, state = (int)beat.Tile[max( over, 0 )].x;
				bool fresh = (state == Beat.Dropping || state == Beat.Gone) && now - beat.Tile[max( over, 0 )].y < 0.6f;
				Fate[k] = new Vector4( now, shoved ? Shoved : over < 0 ? Edge : fresh ? Dropped : Gap, shover, Mind[k].x );
				var thought = Trace[k * 32 + (Thoughts[k] + 31) % 32];
				End[k] = new Vector4( over, beat.Count, thought.w, (int)thought.z / 10 % 10 );
				if ( shover >= 0 && shover < Party.Max ) More[shover] = new Vector4( More[shover].x, More[shover].y, More[shover].z, More[shover].w + 1f );
				continue;
			}
			Under[k] = over;
			if ( changed ) Deeds[k] = new Vector4( Deeds[k].x + (over == (int)Mind[k].x ? 1f : 0f), Deeds[k].y + (over == (int)Mind[k].x ? 0f : 1f), Deeds[k].z, Deeds[k].w );
			bool dizzy = party.Stunned[k] > 0f;
			if ( dizzy && Dizzy[k] == 0 ) More[k] = new Vector4( More[k].x, More[k].y + 1f, More[k].z, More[k].w );
			if ( !dizzy && Dizzy[k] != 0 ) Mind[k] = new Vector4( Mind[k].x, 0f, Mind[k].z, Mind[k].w );
			Dizzy[k] = dizzy ? 1 : 0;
			More[k] = new Vector4( beat.Dancer[k].z, More[k].y, More[k].z, More[k].w );
			int victim = (int)Hand[k].w - 1;
			if ( victim >= 0 )
			{
				bool landed = party.Stunned[victim] > 0f && (int)party.Poise[victim].z - 1 == k && party.Poise[victim].w - 7f >= Hand[k].z - 0.05f;
				uint r = Random.Hash( (uint)(party.Frames + k), 23u );
				if ( landed )
				{
					Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y, Deeds[k].z, Deeds[k].w + 1f );
					Hand[k] = new Vector4( Hand[k].x, Random.Float( r ) < 0.2f + 0.5f * MischiefOf( Seed( k, party.Luck ) ) ? now + 1.4f : Hand[k].y, Hand[k].z, 0f );
				}
				else if ( now - Hand[k].z > 0.6f ) Hand[k] = new Vector4( Hand[k].x, Hand[k].y, Hand[k].z, 0f );
			}
		}
		if ( changed ) Due = -1;
		if ( Due < 0 && beat.ChangeAt > beat.Count ) Due = beat.ChangeAt;
		bool won = party.DecidedAt > 0f && now - party.DecidedAt < 1.5f;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 ) continue;
			if ( !playing || party.State[k] != Party.Alive || beat.TestStill ) { party.Will( k, Vector4.Zero ); continue; }
			var want = party.Stunned[k] > 0f ? Vector2.Zero : Walk( party, beat, k );
			party.Will( k, new Vector4( want.x, want.y, now < Hand[k].x ? 1f : 0f, won || (now < Hand[k].y && now > Hand[k].y - 1f) ? 1f : 0f ) );
		}
	}
}
