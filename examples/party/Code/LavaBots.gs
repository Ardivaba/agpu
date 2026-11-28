using static Sandbox.Gpu.Glsl;

/// <summary>
/// The lava floor's bots. One thread a seat notices a called block a moment after its shadow shows (later for a worse
/// player), floods the pile from where it stands by the climbing rule (up two layers at most, down freely) with the
/// time it would reach each cell, never through a cell the lava will have by then nor under a block that lands first,
/// and picks where to be: out from under the block over it by the shortest way; once the lava is coming (a nervous
/// seat sooner) a cell that stays dry longest, high, roomy, near, uncrowded, beside where the next block will lie, and
/// one the dropper counts as a refuge or still has a way on from (LavaDrop.Leave); before that it mills about. It
/// stomps: a leap that lands beside a rival whom the ring would send off an edge, on its own level or down onto
/// theirs for a harder one, the oftener the meaner the seat, the fewer are left and the safer it stands itself, and
/// never onto ground the lava is about to take; it steps away from a rival coming down beside it, or jumps over the
/// ring to answer. OnUpdate marks where the called blocks will lie, walks every seat along its route (waits beside a
/// block still falling, jumps at a wall it has to climb), keeps each seat's ledger and tells Party (Party.Will).
/// </summary>
[Title( "Lava Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 36 )]
public sealed class LavaBots : GpuComponent
{
	public const int N = LavaTable.N, Cells = LavaTable.Cells;
	public const int Mill = 0, Dodge = 1, Climb = 2, Hold = 3, Hunt = 4;
	public const int Burned = 1, Squashed = 2, Lost = 3;
	const int Sweeps = 6;
	const float Forever = 1e6f, Stride = LavaTable.Cell / Party.WalkSpeed, Inset = 0.5f, Deep = 0.3f;
	/// <summary>Seconds a climb adds to a step: onto one layer, onto two, and for each layer dropped.</summary>
	const float Hop = 0.15f, Hoist = 0.55f, Fall = 0.07f;
	/// <summary>How far from a wall it jumps at it to grab the edge.</summary>
	const float JumpAt = 0.75f;
	/// <summary>The stomp as the bots reckon it: how far beside a rival to land, the seconds a body in the air takes to come round to its stick, and the height a jump reaches.</summary>
	const float Beside = 1.15f, Glide = 1f / Lava.AirGrip, Up = Lava.Leap / Lava.Lift, Apex = Lava.Leap * Lava.Leap / (2f * Lava.Lift);
	/// <summary>Seconds of open chances a bot lets go by between its stomps: before the lava, while it rises, and among the last three.</summary>
	const float Peace = 16f, Scuffle = 5f, Brawl = 0.8f;
	/// <summary>A rival nearer than Tussle is fought whatever the seat's temper, at full heat from Clinch in.</summary>
	const float Clinch = 2.2f, Tussle = 5f, Heated = 0.2f;

	/// <summary>Every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>Every bot is this bold (0 climbs early and keeps a wide margin over the lava, 1 cuts it fine; below 0: each seat its own).</summary>
	[Property] public float TestNerve { get; set; } = -1f;
	/// <summary>Every bot is this mean (under 0.25 it stomps only whoever comes close, from 0.75 it is a bully; below 0: each seat its own).</summary>
	[Property] public float TestMischief { get; set; } = -1f;
	/// <summary>Every bot wants the high ground this much (below 0: each seat its own).</summary>
	[Property] public float TestGreed { get; set; } = -1f;
	/// <summary>The bots dodge and climb and never stomp anyone.</summary>
	[Property] public bool TestCalm { get; set; }

	[Local] public int Live;
	[Local] public bool Set;
	[Buffer( Party.Max )] public Vector4[] Mind;     // the cell it is going to, Clock of its next thought, Mill / Dodge / Climb / Hold / Hunt, the seat it is after
	[Buffer( Party.Max )] public Vector4[] Hand;     // holds the action until, taunts until, Clock of its last stomp, the seat it stomped at + 1 (0: none, or counted)
	[Buffer( Party.Max )] public Vector4[] Aim;      // the way its leap or step goes (x, z), keeps to it until, 0 = a leap, 2 = a step away
	[Buffer( Party.Max )] public Vector4[] Stand;    // where on its cell it stands (x, z from the middle)
	[Buffer( Party.Max )] public Vector4[] Guard;    // the seat whose jump it last weighed + 1, Clock that jump began, Clock it picks whom to be after, Clock it last hopped for the fun of it
	[Buffer( Party.Max )] public Vector4[] Dodging;  // the block over it + 1 (0: none), Clock it got out from under (0: still under), Clock the block lands, Clock it came under
	[Buffer( Party.Max )] public int[] Under;        // the cell it was over last frame
	[Buffer( Party.Max )] public int[] Was;          // the layer it last stood on
	[Buffer( Party.Max )] public int[] Reached;      // the refuge it was last counted on + 1
	[Buffer( Party.Max )] public float[] Hit;        // Clock of the last knock the ledger counted
	[Buffer( Party.Max )] public Vector4[] Deeds;    // blocks it got out from under, the least seconds it had to spare, layers climbed, refuges reached
	[Buffer( Party.Max )] public Vector4[] More;     // refuges lost on the way, stomps thrown, stomps that landed, seats its stomps put out
	[Buffer( Party.Max )] public Vector4[] Took;     // times it was knocked, steps away from a stomp, jumps to answer one, jumps it let the stick go in
	[Buffer( Party.Max )] public Vector4[] Fate;     // how a seat went out: Clock (0: still in), Burned / Squashed / Lost, the seat that knocked it just before (-1: none), what it was doing (Mill ..)
	[Buffer( Party.Max )] public Vector4[] End;      // going out: the cell it was over, the layer it last stood on, the cell it was going to, how high the lava stood
	[Buffer( Party.Max )] public int[] Thoughts;
	[Buffer( Party.Max * 32 )] public Vector4[] Trace;  // a seat's last thoughts: Clock, its cell + 1000 * the cell it goes to, what it does + 10 a block is over it + 100 * its layer, seconds the cell it goes to stays dry after it gets there
	[Buffer( Cells )] public int[] Stack;               // layers at rest in a cell, as the rules have the pile
	[Buffer( Cells )] public int[] Shade;               // the block that lands on a cell next + 1 (0: none is called)
	[Buffer( Cells )] public float[] Lands;             // Clock it lands
	[Buffer( Cells )] public float[] CalledAt;          // Clock it was called
	[Buffer( Cells )] public int[] Rises;               // layers in the cell once it has landed
	[Buffer( Party.Max * Cells )] public float[] Due;    // per seat: seconds until a block it has noticed lands on each cell (Forever: none)
	[Buffer( Party.Max * Cells )] public int[] Tall;     // per seat: layers in each cell when it would get there
	[Buffer( Party.Max * Cells )] public float[] Arrive; // per seat: seconds to reach each cell (Forever: out of reach)
	[Buffer( Party.Max * Cells )] public int[] From;
	[Buffer( Party.Max * Cells )] public int[] Route;    // per seat: the next cell from each cell of its way (-1: not on it)
	[Buffer( Party.Max * Cells )] public float[] Crowd;  // per seat: the others on each cell

	static int StepX( int way ) => way == 0 ? 1 : way == 1 ? -1 : 0;
	static int StepZ( int way ) => way == 2 ? 1 : way == 3 ? -1 : 0;
	static bool Inside( int x, int z ) => x >= 0 && z >= 0 && x < N && z < N;
	static bool Near( int a, int b ) => abs( a % N - b % N ) + abs( a / N - b / N ) <= 1;
	static int Apart( int a, int b ) => abs( a % N - b % N ) + abs( a / N - b / N );
	static uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 131 + 17), (uint)luck );
	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	static Vector2 Within( Vector2 at, Vector2 mid, float half ) => new Vector2( clamp( at.x, mid.x - half, mid.x + half ), clamp( at.y, mid.y - half, mid.y + half ) );
	static Vector2 Mid( int cell ) => new Vector2( LavaDrop.CellAt( cell % N ), LavaDrop.CellAt( cell / N ) );
	static int Over( Vector2 at ) => LavaDrop.CellOf( at.x ) + LavaDrop.CellOf( at.y ) * N;
	static int Layers( float feet ) => (int)floor( feet / LavaTable.Layer + 0.5f );

	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float NerveOf( uint h ) => TestNerve >= 0f ? clamp( TestNerve, 0f, 1f ) : Random.Float( h + 1u );
	float MischiefOf( uint h ) => TestMischief >= 0f ? clamp( TestMischief, 0f, 1f ) : Random.Float( h + 2u );
	float GreedOf( uint h ) => TestGreed >= 0f ? clamp( TestGreed, 0f, 1f ) : Random.Float( h + 3u );

	/// <summary>Seconds after a block is called that a seat notices it: sooner for a better player, and now and then a worse one is looking elsewhere.</summary>
	static float Notices( uint h, int piece, float skill )
	{
		uint r = Random.Hash( h + 50u, (uint)piece );
		return mix( 0.55f, 0.12f, (skill - 0.35f) / 0.65f ) * (0.7f + 0.6f * Random.Float( r )) + (Random.Float( r + 1u ) < (1f - skill) * 0.15f ? 0.8f : 0f);
	}

	/// <summary>Seconds until the lava reaches a height (Forever: it is not rising; 0: it has).</summary>
	static float Dry( Lava lava, float height ) => height <= lava.Level ? 0f : lava.Rate > 1e-4f ? min( (height - lava.Level) / lava.Rate, 60f ) : lava.Rising ? 60f : Forever;

	/// <summary>Where every block that is called or falling will lie: the soonest onto each cell.</summary>
	[Rolled]
	void Survey( Lava lava, LavaDrop drop )
	{
		for ( int c = 0; c < Cells; c++ ) { Stack[c] = Layers( lava.Tops( drop, c % N, c / N ) ); Shade[c] = 0; Lands[c] = Forever; CalledAt[c] = 0f; Rises[c] = Stack[c]; }
		for ( int i = 0; i < LavaTable.Pieces; i++ )
		{
			var what = drop.PieceIs[i]; var piece = drop.Piece[i];
			int state = (int)what.x, shape = (int)piece.w;
			if ( state != LavaDrop.Called && state != LavaDrop.Falling ) continue;
			for ( int part = 0; part < 4; part++ )
			{
				var step = LavaDrop.Step( shape, part );
				int x = (int)piece.x + (int)step.x, z = (int)piece.z + (int)step.y;
				if ( !Inside( x, z ) ) continue;
				int c = x + z * N;
				if ( what.z >= Lands[c] ) continue;
				Shade[c] = i + 1; Lands[c] = what.z; CalledAt[c] = what.y; Rises[c] = (int)piece.y + 1;
			}
		}
	}

	[Rolled]
	void Decide( int k )
	{
		var party = Scene.First<Party>(); var lava = Scene.First<Lava>(); var drop = Scene.First<LavaDrop>();
		if ( !party.IsValid() || !lava.IsValid() || !drop.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		float now = party.Clock;
		if ( (int)lava.Act[k].x != Lava.Standing || now < Aim[k].z ) return;
		uint h = Seed( k, party.Luck ), r = Random.Hash( h + 9u, (uint)party.Frames );
		float skill = SkillOf( h ), nerve = NerveOf( h ), mischief = MischiefOf( h ), greed = GreedOf( h );
		float able = (skill - 0.35f) / 0.65f;
		var at = Flat( lava.Hopper[k] );
		float feet = lava.Hopper[k].y;
		int me = Over( at ), b = k * Cells, mine = Layers( feet );
		bool fights = !TestCalm && mischief >= 0.25f;
		var guard = Guard[k];

		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			int theirs = (int)lava.Act[j].x;
			float began = lava.Act[j].y;
			if ( (theirs != Lava.Jumping && theirs != Lava.Dropping) || ((int)guard.x == j + 1 && guard.y == began) ) continue;
			if ( now - began < mix( 0.3f, 0.1f, able ) ) continue;
			float left = theirs == Lava.Jumping ? max( Up + sqrt( 2f * (Apex + max( lava.Act[j].z - feet, 0f )) / Lava.Drop ) - (now - began), 0.05f ) : 0.2f;
			var lands = Flat( lava.Hopper[j] ) + Flat( lava.HopperGo[j] ) * left;
			float ground = lava.Top( drop, lands );
			float fell = lava.Act[j].z + (theirs == Lava.Jumping ? Apex : 0f) - ground;
			if ( fell < Lava.StompFrom || abs( ground - feet ) > Lava.StompLevel || length( lands - at ) > Lava.Reach( (fell - Lava.StompFrom) / Lava.StompSpan ) + 0.3f ) continue;
			guard = new Vector4( j + 1, began, guard.z, guard.w );
			Guard[k] = guard;
			if ( Random.Float( r + 60u + (uint)j ) > 0.15f + 0.75f * able ) continue;
			var away = at - lands;
			away /= max( length( away ), 0.01f );
			var spot = at + away * 1.5f;
			bool room = abs( lava.Top( drop, spot ) - feet ) < 0.4f && Shade[Over( spot )] == 0 && abs( spot.x ) < N * LavaTable.Cell * 0.5f && abs( spot.y ) < N * LavaTable.Cell * 0.5f;
			bool exposed = lava.Top( drop, at + away * 0.9f ) < feet - 0.5f || lava.Top( drop, at + away * 2f ) < feet - 0.5f;
			if ( !exposed && (!fights || mischief < 0.75f) ) continue;
			bool answers = left > 0.1f && left < 1.4f && (fights || able > 0.6f) && (!room || Random.Float( r + 61u + (uint)j ) < 0.2f + 0.6f * mischief);
			if ( answers )
			{
				Hand[k] = new Vector4( now + 0.1f, Hand[k].y, Hand[k].z, Hand[k].w );
				Took[k] = new Vector4( Took[k].x, Took[k].y, Took[k].z + 1f, Took[k].w );
			}
			else if ( room )
			{
				Aim[k] = new Vector4( away.x, away.y, now + 0.3f, 2f );
				Took[k] = new Vector4( Took[k].x, Took[k].y + 1f, Took[k].z, Took[k].w );
			}
		}
		var mind = Mind[k];
		if ( now < mind.y || now < Aim[k].z ) return;

		int old = (int)mind.x, target = (int)mind.w;
		bool rising = lava.Rising, told = lava.TestPile == 0;
		float wait = mix( 0.34f, 0.1f, able ) * (0.75f + 0.5f * Random.Float( r + 7u ));
		if ( Random.Float( r + 8u ) < (1f - skill) * 0.06f ) wait += 0.25f + 0.4f * Random.Float( r + 10u );

		for ( int c = 0; c < Cells; c++ )
		{
			int piece = Shade[c] - 1;
			float due = piece >= 0 && now >= CalledAt[c] + Notices( h, piece, skill ) ? Lands[c] - now : Forever;
			bool before = due < Forever && Apart( c, me ) * Stride < due - 0.6f;
			Due[b + c] = due; Tall[b + c] = due < Forever && !before ? Rises[c] : Stack[c];
			Arrive[b + c] = Forever; From[b + c] = -1; Route[b + c] = -1; Crowd[b + c] = 0f;
		}
		bool pinned = Due[b + me] < Forever;
		Tall[b + me] = mine; Arrive[b + me] = 0f; From[b + me] = me;

		int human = -1, top = -1;
		float highest = -1e9f;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( party.State[j] != Party.Alive ) continue;
			if ( party.Bot[j] == 0 ) human = j;
			if ( j == k ) continue;
			Crowd[b + Over( Flat( lava.Hopper[j] ) )] += 1f;
			if ( lava.Hopper[j].y > highest ) { highest = lava.Hopper[j].y; top = j; }
		}
		bool humbled = human >= 0 && ((int)lava.Act[max( human, 0 )].x == Lava.Reeling || (rising && Dry( lava, lava.Hopper[max( human, 0 )].y ) < 4f) || lava.Hopper[max( human, 0 )].y < feet - 1.5f * LavaTable.Layer);
		int grudge = now - lava.Stomp[k].z < 10f ? (int)lava.Stomp[k].w : -1;
		int pick = -1, close = -1;
		float cheapest = 1e9f, closest = 1e9f;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive ) continue;
			float far = length( Flat( lava.Hopper[j] ) - at ) + 2f * abs( lava.Hopper[j].y - feet );
			float cost = far * (0.6f + 0.8f * Random.Float( r + 30u + (uint)j )) * (j == human ? (humbled ? 1.5f : 1f - 0.3f * mischief) : 1f) * (j == top ? 1f - 0.3f * mischief : 1f) * (j == grudge ? 0.5f : 1f);
			if ( cost < cheapest ) { cheapest = cost; pick = j; }
			if ( far < closest ) { closest = far; close = j; }
		}
		if ( now >= guard.z || target < 0 || target == k || party.State[clamp( target, 0, Party.Max - 1 )] != Party.Alive )
		{
			target = pick;
			Guard[k] = new Vector4( guard.x, guard.y, now + 2.5f + 3f * Random.Float( r + 5u ), guard.w );
		}
		float heat = TestCalm || close < 0 ? 0f : 1f - smoothstep( Clinch, Tussle, closest );
		if ( heat > 0.3f ) target = close;
		int preyOn = target >= 0 ? Over( Flat( lava.Hopper[max( target, 0 )] ) ) : -1, preyTall = target >= 0 ? Layers( lava.Hopper[max( target, 0 )].y ) : 0;

		float pad = min( 0.2f + 0.6f * (1f - nerve), 0.3f * Dry( lava, feet + Lava.Deep ) ), slack = pinned ? 0.2f : 0.6f;
		for ( int sweep = 0; sweep < Sweeps; sweep++ )
			for ( int i = 0; i < Cells; i++ )
			{
				int c = (sweep & 1) == 0 ? i : Cells - 1 - i;
				if ( c == me ) continue;
				int cx = c % N, cz = c / N, tall = Tall[b + c], source = From[b + c];
				float due = Due[b + c], soonest = Arrive[b + c];
				bool lies = due < Forever && tall != Stack[c];
				for ( int way = 0; way < 4; way++ )
				{
					int x = cx + StepX( way ), z = cz + StepZ( way );
					if ( !Inside( x, z ) ) continue;
					int n = x + z * N, low = Tall[b + n], climb = tall - low;
					float from = Arrive[b + n];
					if ( from >= Forever || climb > 2 ) continue;
					float t = from + Stride, leaves = from + Stride * 0.5f;
					if ( lies && t < due + 0.15f ) { t = due + 0.15f; leaves = t - Stride * 0.5f; }
					bool under = Due[b + n] < Forever && low == (n == me ? mine : Stack[n]) && (n == me || low != Rises[n]);
					if ( under && leaves > Due[b + n] - (n == me ? 0.1f : slack) ) continue;
					if ( due < Forever && !lies && t + Stride * 0.5f > due - slack ) continue;
					if ( n != me && low * LavaTable.Layer + Lava.Deep <= lava.Later( leaves + pad ) + 0.03f ) continue;
					t += climb == 1 ? Hop : climb == 2 ? Hoist : -climb * Fall;
					if ( tall * LavaTable.Layer + Lava.Deep <= lava.Later( t + pad ) + 0.03f ) continue;
					if ( t < soonest ) { soonest = t; source = n; }
				}
				Arrive[b + c] = soonest; From[b + c] = source;
			}

		float eager = rising ? 1f : max( (1f - nerve) * smoothstep( 3f, 10f, drop.Down ), smoothstep( 6f, 11f, drop.Down ) );
		bool hunts = !TestCalm && (heat > 0.3f || (fights && mischief >= 0.5f)) && preyOn >= 0 && (!rising || Dry( lava, feet ) > 5f);
		uint epoch = (uint)(int)(now / mix( 1.2f, 3.5f, able ) + k * 0.37f);
		int goal = -1;
		float best = -1e9f, goalSpare = 0f;
		for ( int c = 0; c < Cells; c++ )
		{
			float takes = Arrive[b + c];
			int tall = Tall[b + c];
			if ( takes >= Forever || (Due[b + c] < Forever && (c == me || tall == Stack[c])) ) continue;
			int cx = c % N, cz = c / N, around = 0, open = 0;
			bool grows = false;
			for ( int way = 0; way < 4; way++ )
			{
				int x = cx + StepX( way ), z = cz + StepZ( way );
				if ( !Inside( x, z ) ) { open += tall > 0 ? 1 : 0; continue; }
				int n = x + z * N, other = Tall[b + n];
				around += other == tall ? 1 : 0; open += other < tall ? 1 : 0;
				if ( Shade[n] > 0 && Rises[n] > tall && Rises[n] - tall <= 2 ) grows = true;
			}
			float dry = told ? (tall == Stack[c] ? drop.Dry[c] : drop.Cover[c]) - now : Dry( lava, tall * LavaTable.Layer ), spare = min( dry - takes, 14f ), leave = drop.Leave[c];
			float score = rising ? 0.55f * spare - (spare < 4f ? 6f : 0f) : 0f;
			if ( told && tall == Stack[c] ) score += eager * (leave >= LavaDrop.Far ? 2.5f : leave < 0f ? -5f : clamp( (leave - now - takes) * 0.5f, -3f, 1.5f ));
			score += (0.3f + 0.6f * greed) * eager * tall + 0.3f * around - 0.2f * open * (0.4f + eager) + (grows ? 0.9f * eager : 0f);
			score -= takes * (pinned ? 4f : rising ? 0.55f : 0.35f) + Crowd[b + c] * (mischief < 0.25f ? 1.6f : 0.7f);
			if ( hunts && !pinned && (!rising || spare > 4f) && Near( c, max( preyOn, 0 ) ) && tall >= preyTall && tall - preyTall <= 3 ) score += 1.6f * max( mischief, heat );
			score += Random.Float( Random.Hash( h + (uint)c, epoch ) ) * ((rising ? 0.2f : 0.2f + 2.2f * (1f - eager)) + 1.4f * (1f - able)) + (c == old ? mix( 0.5f, 1.5f, able ) : 0f);
			if ( score > best ) { best = score; goal = c; goalSpare = spare; }
		}
		bool routed = goal >= 0;
		if ( !routed )
		{
			goal = me;
			int way = drop.Way[me];
			if ( told && !pinned && rising && way >= 0 && way < Cells && Stack[clamp( way, 0, Cells - 1 )] - mine <= 2 ) { goal = way; Route[b + me] = way; Tall[b + clamp( way, 0, Cells - 1 )] = Stack[clamp( way, 0, Cells - 1 )]; }
			float least = 1e9f;
			for ( int c = 0; c < Cells; c++ )
			{
				float far = length( Mid( c ) - at );
				if ( pinned && Due[b + c] >= Forever && Stack[c] - mine <= 2 && Stack[c] * LavaTable.Layer > lava.Level && far < least ) { least = far; goal = c; }
			}
		}
		if ( rising && old >= 0 && old < Cells && old != me && old != goal && Arrive[b + clamp( old, 0, Cells - 1 )] >= Forever ) More[k] = new Vector4( More[k].x + 1f, More[k].y, More[k].z, More[k].w );
		int walk = goal;
		for ( int i = 0; i < Cells && routed && walk != me; i++ ) { int before = From[b + walk]; Route[b + before] = walk; walk = before; }
		int mode = pinned ? Dodge : goal != me ? (rising || eager > 0.5f ? Climb : Mill) : rising ? Hold : Mill;

		var stand = Vector4.Zero;
		if ( goal == me )
		{
			var home = Mid( me );
			var foe = close >= 0 ? Flat( lava.Hopper[max( close, 0 )] ) : home;
			float kept = -1e9f, wary = close >= 0 && dot( Flat( lava.HopperGo[max( close, 0 )] ), at - foe ) > 3f * length( at - foe ) ? 3f : 1f;
			for ( int i = 0; i < 5; i++ )
			{
				var off = i == 0 ? Vector2.Zero : new Vector2( StepX( i - 1 ), StepZ( i - 1 ) ) * 0.5f;
				float value = Random.Float( Random.Hash( h + 70u + (uint)i, epoch ) ) * (rising ? 0.3f + (1f - able) : 2f);
				for ( int way = 0; way < 4; way++ )
				{
					int x = me % N + StepX( way ), z = me / N + StepZ( way );
					int other = Inside( x, z ) ? Stack[clamp( x + z * N, 0, Cells - 1 )] : 0;
					float edge = LavaTable.Cell * 0.5f - dot( off, new Vector2( StepX( way ), StepZ( way ) ) );
					if ( other < mine ) value -= max( 1.6f - edge, 0f ) * (other * LavaTable.Layer <= lava.Later( 2f ) ? 2f : 1f);
				}
				if ( close >= 0 && closest < 6f ) value += 0.25f * able * wary * min( length( home + off - foe ), 3f );
				if ( value > kept ) { kept = value; stand = new Vector4( off.x, off.y, 0f, 0f ); }
			}
			if ( !rising && !pinned && now - guard.w > 4f && (closest > 2.8f || fights) && Random.Float( r + 12u ) < 0.025f * Random.Float( h + 5u ) )
			{
				Hand[k] = new Vector4( now + 0.1f, Hand[k].y, Hand[k].z, Hand[k].w );
				Guard[k] = new Vector4( Guard[k].x, Guard[k].y, Guard[k].z, now );
			}
		}

		if ( (fights || heat > 0f) && !pinned && now - Hand[k].z > 0.9f && party.Since > 2.5f )
		{
			int victim = -1;
			float worth = 0f, push = 0f, flies = 0f;
			var thrust = Vector2.Zero;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive || (int)lava.Act[j].x != Lava.Standing ) continue;
				var foe = Flat( lava.Hopper[j] ) + Flat( lava.HopperGo[j] ) * 0.3f;
				float theirs = lava.Hopper[j].y, fall = feet - theirs;
				var to = foe - at;
				float far = length( to );
				if ( far < 0.4f || far > 6f || fall < -0.4f || fall > 3.3f * LavaTable.Layer ) continue;
				var n = to / far;
				float flight = Up + sqrt( 2f * (Apex + max( fall, 0f )) / Lava.Drop ), run = dot( Flat( lava.HopperGo[k] ), n );
				float reach = max( far - Beside, 0f );
				if ( reach > Party.WalkSpeed * (flight - Glide) + run * Glide ) continue;
				var lands = at + n * reach;
				float ground = lava.Top( drop, lands );
				if ( abs( ground - theirs ) > 0.4f || Shade[Over( lands )] > 0 || ground <= lava.Later( fall > 0.8f ? 6f : 3f ) + 0.3f ) continue;
				if ( lava.Top( drop, at + n * (reach * 0.5f) ) > feet + 0.3f || lava.Top( drop, at + n * (reach + 0.7f) ) < ground - 0.4f ) continue;
				float hard = clamp( (Apex + feet - ground - Lava.StompFrom) / Lava.StompSpan, 0.05f, 1f ), thrown = 0.5f + 3f * hard;
				float one = lava.Top( drop, foe + n * 0.8f ), two = lava.Top( drop, foe + n * thrown );
				bool off = one < theirs - 0.5f || two < theirs - 0.5f;
				float ends = one < theirs - 0.5f ? one : two;
				bool gone = off && ends <= lava.Later( 1f ) + 0.15f, deep = off && theirs - ends > 2.5f * LavaTable.Layer;
				float value = (gone ? 3f : deep ? 2f : off ? 1.2f : 0.25f) * (1f + 0.4f * hard) * (j == human ? (humbled ? 0.55f : 1f + 0.25f * mischief) : 1f) * (j == grudge ? 1.4f : 1f) * (j == target ? 1.2f : 1f);
				if ( value > worth ) { worth = value; victim = j; thrust = n; flies = flight; push = clamp( (reach - run * Glide) / (Party.WalkSpeed * (flight - Glide)), 0f, 1f ); }
			}
			bool beside = victim == close;
			float hot = beside ? heat : 0f, every = (rising ? party.Standing <= 3 ? Brawl : Scuffle : Peace) * (rising && Dry( lava, feet ) > 6f ? 0.6f : 1f) * mix( 1f, Heated, hot );
			float chance = max( worth >= 2f ? 0.4f + 0.6f * max( mischief, able * 0.6f ) : worth >= 1f ? 0.6f * mischief : mischief >= 0.75f ? 0.25f * mischief : 0f, hot * (0.4f + 0.5f * mischief) ) * min( wait / every, 1f );
			if ( victim >= 0 && Random.Float( r + 14u ) < chance )
			{
				float turn = (Random.Float( r + 19u ) - 0.5f) * 0.4f * (1f - able), c = cos( turn ), s = sin( turn );
				var way = new Vector2( thrust.x * c - thrust.y * s, thrust.x * s + thrust.y * c ) * push;
				Aim[k] = new Vector4( way.x, way.y, now + flies + 0.08f, 0f );
				Hand[k] = new Vector4( now + 0.12f, Hand[k].y, now, victim + 1 );
				More[k] = new Vector4( More[k].x, More[k].y + 1f, More[k].z, More[k].w );
				mode = Hunt;
			}
		}

		Trace[k * 32 + Thoughts[k] % 32] = new Vector4( now, me + 1000 * goal, mode + (pinned ? 10 : 0) + 100 * mine, goalSpare );
		Thoughts[k]++;
		Mind[k] = new Vector4( goal, now + wait, mode, target );
		Stand[k] = stand;
	}

	[Kernel( Threads = Party.Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id ) => Decide( (int)id );

	/// <summary>A seat's wish this frame (x, z, 1 = jump): its leap or step while that lasts; into the wall while it hangs; along its route cell by cell, waiting beside a block that has yet to land and jumping at a wall it has to climb; on its cell, to where it stands.</summary>
	Vector3 Walk( Party party, Lava lava, LavaDrop drop, int k )
	{
		float now = party.Clock;
		var aim = Aim[k];
		int act = (int)lava.Act[k].x;
		var at = Flat( lava.Hopper[k] );
		if ( act == Lava.Hanging || act == Lava.Climbing )
		{
			var ledge = lava.Ledge[k];
			var grip = new Vector2( ledge.x, ledge.z ) - at;
			float off = length( grip );
			return off > 0.05f ? new Vector3( grip.x / off, grip.y / off, 0f ) : new Vector3( -sin( ledge.w ), -cos( ledge.w ), 0f );
		}
		if ( now < aim.z ) return new Vector3( aim.x, aim.y, 0f );
		int cell = Over( at ), goal = (int)Mind[k].x, mode = (int)Mind[k].z, b = k * Cells;
		var home = Mid( cell );
		var point = Within( at, home, Inset );
		float jump = 0f;
		float outside = max( abs( at.x ), abs( at.y ) ) - N * LavaTable.Cell * 0.5f;
		if ( outside > 0f )
		{
			int rise = Stack[cell] - Layers( lava.Hopper[k].y );
			if ( act == Lava.Standing && rise >= 1 && rise <= 2 && outside < JumpAt ) jump = 1f;
		}
		else if ( goal >= 0 && goal < Cells && act != Lava.Reeling )
		{
			int mine = act == Lava.Standing ? Layers( lava.Hopper[k].y ) : Stack[cell];
			if ( cell == goal ) point = home + new Vector2( Stand[k].x, Stand[k].y );
			else
			{
				int next = Route[b + cell];
				var far = Mid( goal ) - home;
				if ( next < 0 && mode == Dodge ) next = abs( far.x ) > abs( far.y ) ? cell + (far.x > 0f ? 1 : -1) : cell + (far.y > 0f ? N : -N);
				if ( next < 0 || next >= Cells ) Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + 0.05f ), Mind[k].z, Mind[k].w );
				else
				{
					var d = (Mid( next ) - home) / LavaTable.Cell;
					int rise = Stack[next] - mine;
					bool waits = Route[b + cell] >= 0 && Tall[b + next] > Stack[next];
					var entry = Within( at, Mid( next ), mode == Dodge ? Deep : Inset );
					if ( waits || rise > 2 )
					{
						point = Within( Mid( next ), home, LavaTable.Cell * 0.5f - 0.6f );
						if ( !waits ) Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + 0.05f ), Mind[k].z, Mind[k].w );
					}
					else
					{
						point = entry;
						var side = entry - at - d * dot( entry - at, d );
						float wall = LavaTable.Cell * 0.5f - dot( at - home, d );
						uint h = Seed( k, party.Luck );
						bool fumbles = Random.Float( Random.Hash( h + 80u + (uint)cell, (uint)(int)(now / 0.7f) ) ) < (1f - SkillOf( h )) * 0.2f;
						if ( rise >= 1 && act == Lava.Standing && length( side ) < 0.45f && wall < JumpAt ) jump = fumbles ? 2f : 1f;
						if ( rise >= 1 && act == Lava.Jumping && fumbles ) point = at;
					}
				}
			}
		}
		var to = point - at - Flat( lava.HopperGo[k] ) * (act == Lava.Standing ? 0.04f : Glide);
		float gap = length( to );
		var wish = gap > 0.06f ? to * (min( gap / 0.6f, 1f ) / gap) : Vector2.Zero;
		return new Vector3( wish.x, wish.y, jump );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var lava = Scene.First<Lava>(); var drop = Scene.First<LavaDrop>();
		bool here = party.IsValid() && lava.IsValid() && drop.IsValid() && party.Started && party.Floor == Party.Lava && lava.Set && drop.Set;
		bool playing = here && party.Phase == Party.Play;
		Live = playing && !lava.TestStill ? Party.Max : 0;
		if ( !here || (!playing && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || !playing )
		{
			Set = true;
			for ( int k = 0; k < Party.Max; k++ )
			{
				Mind[k] = new Vector4( -1f, 0f, Mill, -1f ); Hand[k] = Vector4.Zero; Aim[k] = Vector4.Zero; Stand[k] = Vector4.Zero; Guard[k] = Vector4.Zero; Dodging[k] = Vector4.Zero;
				Under[k] = 0; Was[k] = 0; Reached[k] = 0; Hit[k] = 0f; Thoughts[k] = 0;
				Deeds[k] = new Vector4( 0f, 9f, 0f, 0f ); More[k] = Vector4.Zero; Took[k] = Vector4.Zero; Fate[k] = Vector4.Zero; End[k] = Vector4.Zero;
			}
		}
		Survey( lava, drop );
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			var knock = lava.Stomp[k];
			if ( party.State[k] != Party.Alive )
			{
				if ( Fate[k].x > 0f || !playing ) continue;
				int how = (int)lava.Act[k].x == Lava.Gone ? lava.Act[k].w > 0.5f ? Squashed : Burned : Lost;
				int by = now - knock.z < 3f ? (int)knock.w : -1;
				Fate[k] = new Vector4( now, how, by, Mind[k].z );
				End[k] = new Vector4( Under[k], Was[k], Mind[k].x, lava.Level );
				if ( by >= 0 && by < Party.Max && how != Squashed ) More[by] = new Vector4( More[by].x, More[by].y, More[by].z, More[by].w + 1f );
				continue;
			}
			if ( !playing || party.Bot[k] == 0 ) continue;
			int act = (int)lava.Act[k].x, cell = Over( Flat( lava.Hopper[k] ) ), over = Shade[cell];
			Under[k] = cell;
			var dodge = Dodging[k];
			if ( dodge.x > 0.5f )
			{
				int piece = (int)dodge.x - 1, state = (int)drop.PieceIs[piece].x;
				if ( state != LavaDrop.Called && state != LavaDrop.Falling )
				{
					Deeds[k] = new Vector4( Deeds[k].x + 1f, min( Deeds[k].y, dodge.y > 0f ? dodge.z - dodge.y : 0f ), Deeds[k].z, Deeds[k].w );
					Dodging[k] = Vector4.Zero;
				}
				else Dodging[k] = new Vector4( dodge.x, over == piece + 1 ? 0f : dodge.y > 0f ? dodge.y : now, dodge.z, dodge.w );
			}
			else if ( over > 0 ) Dodging[k] = new Vector4( over, 0f, Lands[cell], now );
			if ( act == Lava.Standing )
			{
				int layer = Layers( lava.Hopper[k].y );
				if ( layer > Was[k] ) Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y, Deeds[k].z + layer - Was[k], Deeds[k].w );
				Was[k] = layer;
				if ( lava.Rising && cell == (int)Mind[k].x && Reached[k] != cell + 1 ) { Reached[k] = cell + 1; Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y, Deeds[k].z, Deeds[k].w + 1f ); }
			}
			if ( knock.z > Hit[k] )
			{
				Hit[k] = knock.z;
				Took[k] = new Vector4( Took[k].x + 1f, Took[k].y, Took[k].z, Took[k].w );
				Mind[k] = new Vector4( Mind[k].x, min( Mind[k].y, now + 0.12f ), Mind[k].z, Mind[k].w );
			}
			int victim = (int)Hand[k].w - 1;
			if ( victim >= 0 )
			{
				bool landed = lava.Stomp[victim].z >= Hand[k].z - 0.05f && (int)lava.Stomp[victim].w == k;
				uint r = Random.Hash( (uint)(party.Frames + k), 23u );
				if ( landed )
				{
					More[k] = new Vector4( More[k].x, More[k].y, More[k].z + 1f, More[k].w );
					Hand[k] = new Vector4( Hand[k].x, Random.Float( r ) < 0.15f + 0.5f * MischiefOf( Seed( k, party.Luck ) ) ? now + 1.6f : Hand[k].y, Hand[k].z, 0f );
				}
				else if ( now - Hand[k].z > 3f ) Hand[k] = new Vector4( Hand[k].x, Hand[k].y, Hand[k].z, 0f );
			}
		}
		bool won = party.DecidedAt > 0f && now - party.DecidedAt < 1.5f;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 ) continue;
			if ( !playing || party.State[k] != Party.Alive || lava.TestStill ) { party.Will( k, Vector4.Zero ); continue; }
			var want = Walk( party, lava, drop, k );
			if ( want.z > 1.5f ) Took[k] = new Vector4( Took[k].x, Took[k].y, Took[k].z, Took[k].w + 1f );
			bool taunts = won || (now < Hand[k].y && now > Hand[k].y - 1f && (int)lava.Act[k].x == Lava.Standing);
			party.Will( k, new Vector4( want.x, want.y, now < Hand[k].x || want.z > 0.5f ? 1f : 0f, taunts ? 1f : 0f ) );
		}
	}
}
