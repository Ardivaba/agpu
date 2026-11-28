using static Sandbox.Gpu.Glsl;

/// <summary>
/// The beat: a nightclub's dance floor of big tiles, lit in patterns with the song. Every few beats the floor
/// changes: some tiles are lit, the rest warn on the beats before and drop away on the beat, and whoever stands on
/// one falls and is out. Dropped tiles come back for the next pattern until the song's last bars, when they stay
/// gone and the floor runs out. Players walk and shove as on the roof. Stepping onto a lit tile right on the beat is
/// a perfect. The last one dancing wins. The floor and the song's beat are BeatTable (tools/beat-table.mjs); the song
/// starts with the round, so the beat is counted from the seconds the round has run.
///
/// A pattern is a shape (rows, a ring, a checkerboard, islands, a cross, a snake) laid from the match's luck. It is
/// chosen a whole change ahead, so that TileIs.x shows it coming, and only if everyone still standing can walk to one
/// of its tiles in the time there is (tiles of distance at Party's walking pace, counted from the quarter of the wait by
/// which the dropped tiles are back up); failing every try, the tile under whoever is cut off is kept. A snake's tail
/// crumbles and its head grows a tile a beat. In the last stage the island that is left loses its outermost tiles
/// beat by beat, each warned two beats ahead, and the song's last beat takes what remains.
/// </summary>
[Title( "Beat" ), Category( "Party" ), Icon( "music_note" ), Order( 31 )]
public sealed class Beat : GpuComponent
{
	public const int Events = 16;
	public const float Returns = 0.25f;
	public const int Dark = 0, Lit = 1, Warned = 2, Dropping = 3, Gone = 4, Rising = 5;
	public const int Lighted = 1, Warning = 2, Dropped = 3, Landed = 4, Perfect = 5, Fell = 6, Changed = 7;
	public const int Whole = -1, Rows = 0, Columns = 1, Checker = 2, Ring = 3, Island = 4, Islands = 5, Cross = 6, Diagonals = 7, Snake = 8, Kinds = 9;
	public const int Tries = 6, Never = 1 << 20, Outro = 0;
	public const float WarnBeats = 2f, PerfectWindow = 0.06f, PerfectKick = 4.5f, Unfree = 1e6f;

	/// <summary>Start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>The bots do nothing.</summary>
	[Property] public bool TestStill { get; set; }
	/// <summary>Start at the first beat of this stage of BeatTable (-1: from the song's start).</summary>
	[Property] public int TestStage { get; set; } = -1;
	/// <summary>Every pattern is this shape (Rows .. Snake; -1: as the luck has it).</summary>
	[Property] public int TestKind { get; set; } = -1;
	/// <summary>The floor stops changing once this many patterns have been laid, the last of them left as it is (0: it runs).</summary>
	[Property] public int TestHold { get; set; }
	/// <summary>The tile under seat 0 drops this many seconds into play and is back four beats later (0: never).</summary>
	[Property] public float TestDrop { get; set; }
	/// <summary>Seat 0 is given a perfect this many seconds into play (0: never).</summary>
	[Property] public float TestPerfect { get; set; }
	/// <summary>For pictures: every pattern is exactly these tiles, a bit each: TestLitLow for tiles 0 to 17, TestLitHigh for tiles 18 to 35 (both 0: as the luck has it).</summary>
	[Property] public int TestLitLow { get; set; }
	[Property] public int TestLitHigh { get; set; }
	/// <summary>For pictures, with those: every second pattern is these tiles instead, the same way (both 0: every pattern is the same).</summary>
	[Property] public int TestTurnLow { get; set; }
	[Property] public int TestTurnHigh { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public bool Ended;            // the round's ending has been sent
	[Local] public bool Broke;            // the storey has begun to break
	[Local] public float BrokeAt;         // Clock it did
	[Local] public int Count;             // beats of the song gone by (-1: before its first)
	[Local] public float Part;            // how far through the beat it is, 0..1
	[Local] public float BeatAt;          // Clock of the last beat
	[Local] public int Stage;             // which of BeatTable's stages the round is in
	[Local] public int ChangeAt;          // the beat on which the floor next changes
	[Local] public int Every;             // beats between changes just now
	[Local] public int Pattern;           // patterns laid this round
	[Local] public int Standing;          // tiles that are there to stand on
	[Local] public int EventNext;
	[Local] public int Final;             // the song's last kick (Outro beats before its last beat): everything that is left drops on it
	[Local] public int Kind;              // the shape on the floor now (Whole, Rows .. Snake)
	[Local] public int Coming;            // the shape of the pattern to come
	[Local] public int ComingLit;         // tiles in the pattern to come
	[Local] public int LastFrom;          // the beat the last stage began on (-1: not yet)
	[Local] public int LastHeld;          // tiles that were left when it did
	[Local] public int Peeled;            // the beat up to which the last stage's drops are decided
	[Local] public Vector4 Focus;         // x, z: the middle the last island shrinks toward
	[Local] public int Ticked;            // half beats gone by at the last warning tick
	[Local] public bool Played;
	[Local] public int Tested;
	[Buffer( BeatTable.Tiles )] public Vector4[] Tile;     // what it is (Dark .. Rising), Clock it became that, how far it has dropped 0..1, the colour it is lit in 0..1 (a hue)
	[Buffer( BeatTable.Tiles )] public Vector4[] TileIs;   // 1 = it is lit in the pattern to come, Clock it was last stepped onto, the seat that did (-1: none), how bright its warning is 0..1
	[Buffer( BeatTable.Tiles )] public Vector4[] Fate;     // the beat it drops on (-1: none is set), the beat by which it is back up (-1: it stays as it is), the hue it is lit in next, the beat it lights on (-1: none is set)
	[Buffer( BeatTable.Tiles )] public float[] Step;       // its place along the shape of the pattern to come, 0 the first (below ComingLit: in it)
	[Buffer( BeatTable.Tiles )] public float[] Sort;
	[Buffer( Party.Max )] public Vector4[] Dancer;         // the tile the seat stands on (-1: none), Clock it stepped onto it, its perfects this round, Clock of its last perfect
	[Buffer( Party.Max )] public int[] Must;               // the tile the seat has to be on when the floor next changes (-1: it is out or falling)
	[Buffer( Events )] public Vector4[] Event;             // x, z, Clock (0: none), what happened (Lighted ..)
	[Buffer( Events )] public Vector4[] EventIs;           // the tile, the seat (-1: none), how hard 0..1, the beat it happened on

	/// <summary>Seconds a beat lasts.</summary>
	public static float BeatSeconds => 60f / BeatTable.Bpm;
	/// <summary>The middle of tile i (row by row from -x, -z).</summary>
	public static Vector2 TileAt( int i ) => new Vector2( (i % BeatTable.N - (BeatTable.N - 1) * 0.5f) * BeatTable.Tile, (i / BeatTable.N - (BeatTable.N - 1) * 0.5f) * BeatTable.Tile );
	/// <summary>The tile a spot is over (-1: off the floor).</summary>
	public static int Over( Vector2 at )
	{
		var cell = floor( at / BeatTable.Tile + new Vector2( BeatTable.N * 0.5f, BeatTable.N * 0.5f ) );
		return cell.x < 0f || cell.y < 0f || cell.x >= BeatTable.N || cell.y >= BeatTable.N ? -1 : (int)cell.x + (int)cell.y * BeatTable.N;
	}
	/// <summary>Whether a tile can be stood on: it is there, or has all but risen back.</summary>
	public bool Holds( int i ) { int state = (int)Tile[i].x; return state != Gone && state != Dropping && !(state == Rising && Tile[i].z > 0.3f); }
	public static Vector2 SpawnAt( int k )
	{
		float turn = 6.2831853f * k / Party.Max + 0.3927f;
		return new Vector2( sin( turn ), cos( turn ) ) * 7f;
	}
	/// <summary>The beat a stage begins on.</summary>
	public static int StageFrom( int stage )
	{
		int from = 0;
		for ( int j = 0; j < BeatTable.Stages; j++ ) if ( j < stage ) from += BeatTable.StageBars[j] * BeatTable.Bar;
		return from;
	}
	/// <summary>The stage a beat is in; past the last one's bars it is still the last.</summary>
	public static int StageOf( int beat )
	{
		int stage = 0, from = 0;
		for ( int j = 0; j < BeatTable.Stages - 1; j++ ) { from += BeatTable.StageBars[j] * BeatTable.Bar; if ( beat >= from ) stage = j + 1; }
		return stage;
	}
	/// <summary>Tiles between two tiles, a diagonal counting as one.</summary>
	public static int Apart( int a, int b ) => max( abs( a % BeatTable.N - b % BeatTable.N ), abs( a / BeatTable.N - b / BeatTable.N ) );
	/// <summary>The pitch a tile of this hue lights with: six notes of the song's minor pentatonic.</summary>
	public static float Note( float hue )
	{
		int n = (int)(fract( hue ) * 5.999f);
		return BeatTable.Tune * pow( 2f, (n == 0 ? 0f : n == 1 ? 3f : n == 2 ? 5f : n == 3 ? 7f : n == 4 ? 10f : 12f) / 12f );
	}
	/// <summary>The pitch of a perfect's chime (a C) this many perfects up its streak: up the song's scale from its fifth.</summary>
	public static float Rung( int streak )
	{
		int n = clamp( streak, 0, 5 );
		return pow( 2f, (n == 0 ? 0f : n == 1 ? 3f : n == 2 ? 5f : n == 3 ? 8f : n == 4 ? 10f : 12f) / 12f );
	}
	/// <summary>Seconds of the round that count as already gone when play starts.</summary>
	public float Head => TestStage >= 0 ? max( TestElapsed, BeatTable.Offset + StageFrom( min( TestStage, BeatTable.Stages - 1 ) ) * BeatSeconds ) : TestElapsed;
	/// <summary>Whether a tile is not one that drops between the change on beat `at` and the one on `next`.</summary>
	public bool Free( int i, int at, int next ) => !(Fate[i].x > at && Fate[i].x < next);

	void Tell( Vector2 at, float now, int what, int tile, int seat, float hard )
	{
		int slot = EventNext % Events;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( tile, seat, clamp( hard, 0f, 1f ), Count );
		EventNext++;
	}

	[Rolled]
	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = Head; Ended = false; Broke = false; BrokeAt = 0f; Count = -1; Part = 0f; BeatAt = 0f; Stage = 0; ChangeAt = 0; Every = BeatTable.StageEvery[0]; Pattern = 0; Standing = BeatTable.Tiles; EventNext = 0;
		Final = (int)floor( (min( party.RoundSeconds, BeatTable.Seconds ) - 0.2f - BeatTable.Offset) / BeatSeconds ) - Outro;
		Kind = Whole; Coming = Whole; ComingLit = BeatTable.Tiles; LastFrom = -1; LastHeld = 0; Peeled = 0; Focus = Vector4.Zero; Ticked = -1; Played = false; Tested = 0;
		float tint = Random.Float( Random.Hash( (uint)party.Luck, (uint)(Round + 17) ) );
		for ( int i = 0; i < BeatTable.Tiles; i++ )
		{
			float hue = fract( tint + 0.07f * (i % BeatTable.N + i / BeatTable.N) );
			Tile[i] = new Vector4( Lit, 0f, 0f, hue ); TileIs[i] = new Vector4( 1f, 0f, -1f, 0f );
			Fate[i] = new Vector4( -1f, -1f, hue, -1f ); Step[i] = i; Sort[i] = 0f;
		}
		for ( int k = 0; k < Party.Max; k++ ) { Dancer[k] = new Vector4( -1f, 0f, 0f, -10f ); Must[k] = -1; }
		for ( int i = 0; i < Events; i++ ) { Event[i] = Vector4.Zero; EventIs[i] = Vector4.Zero; }
	}

	/// <summary>Where a tile comes in a shape: the lower, the sooner it is lit; whole thousands are the shape's parts (a row, a ring), which a pattern takes whole where it can.</summary>
	float Cost( int i, int kind, uint h, Vector2 a, Vector2 b, int want )
	{
		int n = BeatTable.N, x = i % n, z = i / n;
		float cx = x - (n - 1) * 0.5f, cz = z - (n - 1) * 0.5f;
		var at = TileAt( i );
		float jitter = Random.Float( Random.Hash( (uint)i, h ) ) * 0.4f;
		int s = (int)(h & 1u), o = (int)((h >> 1) % (uint)(n / 2));
		bool flip = (h >> 4 & 1u) == 1u, turned = (h >> 5 & 1u) == 1u;
		if ( kind == Rows ) return (((z + s) & 1) * (n / 2) + (z / 2 + o) % (n / 2)) * 1000f + (flip ? x : n - 1 - x);
		if ( kind == Columns ) return (((x + s) & 1) * (n / 2) + (x / 2 + o) % (n / 2)) * 1000f + (flip ? z : n - 1 - z);
		if ( kind == Checker ) return ((x + z + s) & 1) * 1000f + length( at - a ) * 10f + jitter;
		if ( kind == Ring )
		{
			float r = max( abs( cx ), abs( cz ) ), ring = (n - 1) * 0.5f - (want >= 4 * (n - 1) - 1 || turned ? 0f : 1f);
			return ((int)(abs( r - ring ) + 0.5f) * 2 + (r > ring ? 1 : 0)) * 1000f + fract( atan( cx, cz ) / 6.2831853f + 0.5f + Random.Float( h + 3u ) ) * 100f;
		}
		if ( kind == Islands ) return min( length( at - a ), length( at - b ) ) * 10f + jitter;
		if ( kind == Cross )
		{
			int fx = clamp( (int)floor( a.x / BeatTable.Tile + n * 0.5f ), 1, n - 2 ), fz = clamp( (int)floor( a.y / BeatTable.Tile + n * 0.5f ), 1, n - 2 );
			return min( abs( x - fx ), abs( z - fz ) ) * 1000f + max( abs( x - fx ), abs( z - fz ) ) * 10f + jitter;
		}
		if ( kind == Diagonals )
		{
			int one = abs( x - z + (int)((h >> 6) % 3u) - 1 ), other = abs( x + z - (n - 1) + (int)((h >> 8) % 3u) - 1 );
			return min( one, other ) * 1000f + (abs( cx ) + abs( cz )) * 10f + jitter;
		}
		if ( kind == Snake )
		{
			int along = turned ? x * n + ((x & 1) == 1 ? n - 1 - z : z) : z * n + ((z & 1) == 1 ? n - 1 - x : x);
			if ( flip ) along = BeatTable.Tiles - 1 - along;
			int head = (int)((h >> 8) % (uint)max( BeatTable.Tiles - want - 2, 1 ));
			return ((along - head + BeatTable.Tiles) % BeatTable.Tiles) * 10f;
		}
		return length( at - a ) * 10f + jitter;
	}

	/// <summary>Orders the tiles along a shape into Step and says how many of them it lights: `want`, or the shape's whole part nearest to it.</summary>
	[Rolled]
	int Shape( int kind, uint h, Vector2 a, Vector2 b, int want, int least, int at, int next )
	{
		for ( int i = 0; i < BeatTable.Tiles; i++ ) Sort[i] = Cost( i, kind, h, a, b, want ) + (Free( i, at, next ) ? 0f : Unfree);
		float edge = 0f;
		for ( int i = 0; i < BeatTable.Tiles; i++ )
		{
			int before = 0;
			for ( int j = 0; j < BeatTable.Tiles; j++ ) if ( Sort[j] < Sort[i] || (Sort[j] == Sort[i] && j < i) ) before++;
			Step[i] = before;
			if ( before == want - 1 ) edge = floor( Sort[i] / 1000f );
		}
		int with = 0, without = 0;
		for ( int i = 0; i < BeatTable.Tiles; i++ )
		{
			float part = floor( Sort[i] / 1000f );
			if ( part <= edge ) with++;
			if ( part < edge ) without++;
		}
		int slack = max( want / 4, 2 );
		bool more = with - want <= slack, fewer = want - without <= slack && without >= least;
		return more && (!fewer || with - want <= want - without) ? with : fewer ? without : want;
	}

	/// <summary>How badly the shape now in Step suits those still standing: a hundred for each who cannot reach it, less for each it makes move.</summary>
	[Rolled]
	float Judge( Party party, int count, int reach )
	{
		int cut = 0, moved = 0;
		for ( int k = 0; k < party.Players; k++ )
		{
			int must = Must[k];
			if ( must < 0 ) continue;
			int near = 99;
			for ( int i = 0; i < BeatTable.Tiles; i++ ) if ( Step[i] < count ) near = min( near, Apart( i, must ) );
			if ( near > reach ) cut++;
			if ( Step[must] >= count ) moved++;
		}
		return cut * 100f - moved;
	}

	/// <summary>The tile each seat has to be on by the next change: its own, or the nearest that lasts until then.</summary>
	[Rolled]
	void Bound( Party party, int at, int next )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			Must[k] = -1;
			if ( k >= party.Players || party.State[k] != Party.Alive ) continue;
			int tile = Over( new Vector2( party.At[k].x, party.At[k].z ) );
			if ( tile < 0 || !Holds( tile ) ) continue;
			int near = 99, pick = tile;
			if ( !Free( tile, at, next ) )
				for ( int i = 0; i < BeatTable.Tiles; i++ )
					if ( Holds( i ) && Free( i, at, next ) && Apart( i, tile ) < near ) { near = Apart( i, tile ); pick = i; }
			Must[k] = pick;
		}
	}

	/// <summary>Two spots a shape is laid about: the tile of one still standing, a tile or so off, and that of whoever stands farthest from it.</summary>
	[Rolled]
	Vector4 Spots( Party party, uint h )
	{
		int pick = -1, from = (int)(h % (uint)max( party.Players, 1 ));
		for ( int j = 0; j < party.Players; j++ )
		{
			int k = (from + j) % party.Players;
			if ( pick < 0 && Must[k] >= 0 ) pick = k;
		}
		float most = BeatTable.Tile * (BeatTable.N - 1) * 0.5f;
		var a = pick >= 0 ? TileAt( Must[pick] ) : TileAt( (int)((h >> 3) % (uint)BeatTable.Tiles) );
		a += new Vector2( (int)((h >> 10) % 3u) - 1, (int)((h >> 12) % 3u) - 1 ) * BeatTable.Tile;
		a = new Vector2( clamp( a.x, -most, most ), clamp( a.y, -most, most ) );
		var b = length( a ) > 3f ? a * -1f : new Vector2( most - 2f, 2f - most );
		float far = 6f;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( Must[k] < 0 ) continue;
			var stands = TileAt( Must[k] );
			if ( length( stands - a ) > far ) { far = length( stands - a ); b = stands; }
		}
		return new Vector4( a.x, a.y, b.x, b.y );
	}

	bool Posed( int i )
	{
		bool turn = (Pattern & 1) == 0 && (TestTurnLow != 0 || TestTurnHigh != 0);
		int low = turn ? TestTurnLow : TestLitLow, high = turn ? TestTurnHigh : TestLitHigh;
		return ((i < 18 ? low >> i : high >> max( i - 18, 0 )) & 1) != 0;
	}

	int Tried( int c, int first, bool whole, bool last ) => TestKind >= 0 ? min( TestKind, Kinds - 1 ) : whole ? Whole : last ? Island : (first + c * 2) % Kinds;

	/// <summary>The pattern for the change on beat `next` is chosen and shown: the shape, of a few tried, that leaves nobody cut off and moves the most.</summary>
	[Rolled]
	void Plan( Party party, int at, int next )
	{
		int stage = StageOf( next ), alive = 0;
		for ( int k = 0; k < party.Players; k++ ) if ( Must[k] >= 0 ) alive++;
		int want = clamp( (int)(BeatTable.StageLit[stage] * BeatTable.Tiles + 0.5f), max( alive, 1 ), BeatTable.Tiles );
		bool whole = want >= BeatTable.Tiles, last = stage == BeatTable.Stages - 1;
		float walk = (next - at) * BeatSeconds * (1f - Returns) - 0.2f;
		int reach = 1 + (int)floor( max( Party.WalkSpeed * walk - 4.5f, 0f ) / BeatTable.Tile );
		uint luck = Random.Hash( (uint)(party.Luck * 131 + Round), (uint)Pattern );
		int first = (int)(luck % (uint)Kinds), best = 0;
		float least = 1e9f;
		for ( int c = 0; c < Tries; c++ )
		{
			uint h = Random.Hash( luck, (uint)(c + 1) );
			int kind = Tried( c, first, whole, last );
			var spots = Spots( party, h );
			int lit = Shape( kind, h, new Vector2( spots.x, spots.y ), new Vector2( spots.z, spots.w ), want, alive, at, next );
			float score = Judge( party, lit, reach ) + (kind == Kind ? 50f : 0f) + Random.Float( h + 9u ) * 8f;
			if ( score < least ) { least = score; best = c; }
		}
		uint seed = Random.Hash( luck, (uint)(best + 1) );
		var about = Spots( party, seed );
		Coming = Tried( best, first, whole, last );
		int count = Shape( Coming, seed, new Vector2( about.x, about.y ), new Vector2( about.z, about.w ), want, alive, at, next );
		ComingLit = count;
		float tint = Random.Float( seed + 11u );
		bool posed = TestLitLow != 0 || TestLitHigh != 0;
		for ( int i = 0; i < BeatTable.Tiles; i++ )
		{
			bool lit = posed ? Posed( i ) : Step[i] < count;
			var f = Fate[i];
			TileIs[i] = new Vector4( lit ? 1f : 0f, TileIs[i].y, TileIs[i].z, TileIs[i].w );
			Fate[i] = new Vector4( !Free( i, at, next ) ? f.x : lit ? -1f : next, f.y, fract( tint + 0.33f * Step[i] / max( count, 1 ) ), f.w );
		}
		for ( int k = 0; k < party.Players; k++ )
		{
			int must = Must[k];
			if ( must < 0 ) continue;
			int near = 99;
			for ( int i = 0; i < BeatTable.Tiles; i++ ) if ( TileIs[i].x > 0.5f ) near = min( near, Apart( i, must ) );
			if ( near <= reach ) continue;
			TileIs[must] = new Vector4( 1f, TileIs[must].y, TileIs[must].z, TileIs[must].w );
			Fate[must] = new Vector4( -1f, Fate[must].y, Fate[must].z, Fate[must].w );
		}
	}

	/// <summary>The last stage: nothing comes back, and the tiles farthest from the middle of what is left are told two beats ahead that they go, so that the song's last beat takes the last of them.</summary>
	[Rolled]
	void Peel( Party party, int at, int next, int every )
	{
		if ( LastFrom < 0 )
		{
			var mid = Vector2.Zero;
			int held = 0;
			for ( int i = 0; i < BeatTable.Tiles; i++ ) if ( Holds( i ) ) { mid += TileAt( i ); held++; }
			uint h = Random.Hash( (uint)(party.Luck + 7), (uint)Round );
			mid = mid / max( held, 1 ) + new Vector2( Random.Float( h ) - 0.5f, Random.Float( h + 1u ) - 0.5f ) * 1.4f;
			LastFrom = at; LastHeld = held; Peeled = at; Focus = new Vector4( mid.x, mid.y, 0f, 0f );
		}
		int due = min( at + max( every, 2 ), Final );
		if ( due > Peeled )
		{
			Peeled = due;
			int open = 0;
			for ( int i = 0; i < BeatTable.Tiles; i++ )
			{
				bool can = Holds( i ) && Fate[i].x < 0f;
				Sort[i] = can ? -length( TileAt( i ) - new Vector2( Focus.x, Focus.y ) ) - 0.3f * Random.Float( Random.Hash( (uint)i, (uint)(Round + 3) ) ) : Unfree;
				if ( can ) open++;
			}
			int keep = due >= Final ? 0 : max( (int)(LastHeld * (float)(Final - due) / max( Final - LastFrom, 1 ) + 0.5f), 1 );
			int drop = max( open - keep, 0 );
			for ( int i = 0; i < BeatTable.Tiles; i++ )
			{
				if ( Sort[i] >= Unfree ) continue;
				int before = 0;
				for ( int j = 0; j < BeatTable.Tiles; j++ ) if ( Sort[j] < Sort[i] || (Sort[j] == Sort[i] && j < i) ) before++;
				if ( before < drop ) Fate[i] = new Vector4( due, Fate[i].y, Fate[i].z, Fate[i].w );
			}
		}
		int lit = 0;
		for ( int i = 0; i < BeatTable.Tiles; i++ )
		{
			bool stays = Holds( i ) && !(Fate[i].x >= 0f && Fate[i].x <= next);
			if ( stays ) lit++;
			TileIs[i] = new Vector4( stays ? 1f : 0f, TileIs[i].y, TileIs[i].z, TileIs[i].w );
		}
		Coming = Island; ComingLit = lit;
	}

	/// <summary>The floor changes: the pattern that was shown is lit, every other tile that is there drops, and the next pattern is chosen.</summary>
	[Rolled]
	void Turn( Party party, float now )
	{
		int at = ChangeAt, stage = StageOf( at ), every = max( BeatTable.StageEvery[stage], 1 ), from = StageFrom( stage );
		bool last = stage == BeatTable.Stages - 1;
		int until = last ? Never : from + BeatTable.StageBars[stage] * BeatTable.Bar;
		int next = min( min( from + ((at - from) / every + 1) * every, until ), Final );
		bool crawls = Coming == Snake && !last;
		int grows = crawls ? clamp( next - at - 2, 0, 2 ) : 0, lit = 0;
		float back = last || next >= Final ? -1f : at + (next - at) * Returns;
		for ( int i = 0; i < BeatTable.Tiles; i++ )
		{
			var t = Tile[i]; var f = Fate[i];
			int state = (int)t.x, step = (int)Step[i];
			if ( TileIs[i].x > 0.5f )
			{
				lit++;
				if ( f.x <= at ) f.x = -1f;
				if ( !(last && state != Dark) ) f.w = at;
				if ( step < grows ) f.x = at + 2 + step;
			}
			else
			{
				if ( state != Gone && state != Dropping ) Tile[i] = new Vector4( Dropping, now, t.z, t.w );
				f = new Vector4( -1f, back, f.z, -1f );
				if ( step >= ComingLit && step < ComingLit + grows ) f = new Vector4( -1f, at + 2 + step - ComingLit, f.z, at + 2 + step - ComingLit );
			}
			Fate[i] = f;
		}
		Kind = Coming; Pattern++; Every = next - at; ChangeAt = next;
		Tell( Vector2.Zero, now, Changed, -1, -1, lit / (float)BeatTable.Tiles );
		if ( TestHold > 0 && Pattern >= TestHold )
		{
			ChangeAt = Never;
			for ( int i = 0; i < BeatTable.Tiles; i++ ) Fate[i] = new Vector4( -1f, -1f, Fate[i].z, Fate[i].w );
			return;
		}
		Bound( party, at, next );
		if ( last ) { Peel( party, at, next, every ); return; }
		if ( next < Final ) { Plan( party, at, next ); return; }
		Coming = Whole; ComingLit = 0;
		for ( int i = 0; i < BeatTable.Tiles; i++ )
		{
			TileIs[i] = new Vector4( 0f, TileIs[i].y, TileIs[i].z, TileIs[i].w );
			Fate[i] = new Vector4( Final, Fate[i].y, Fate[i].z, Fate[i].w );
		}
	}

	/// <summary>The song's last beat: every tile that is left drops and takes whoever is on it; of those, the most perfects wins.</summary>
	[Rolled]
	void Close( Party party, float now )
	{
		Ended = true; Kind = Whole; Coming = Whole; ComingLit = 0;
		for ( int i = 0; i < BeatTable.Tiles; i++ )
		{
			int state = (int)Tile[i].x;
			if ( state != Gone && state != Dropping ) Tile[i] = new Vector4( Dropping, now, Tile[i].z, Tile[i].w );
			TileIs[i] = new Vector4( 0f, TileIs[i].y, TileIs[i].z, 0f );
			Fate[i] = new Vector4( -1f, -1f, Fate[i].z, -1f );
		}
		Tell( Vector2.Zero, now, Changed, -1, -1, 0f );
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ ) if ( j != k && party.State[j] == Party.Alive && Dancer[j].z > Dancer[k].z ) ahead++;
			var at = new Vector2( party.At[k].x, party.At[k].z );
			Tell( at, now, Fell, (int)Dancer[k].x, k, 1f );
			Sfx.At( Sounds.BeatFall, new Vector3( at.x, party.Ground + 1f, at.y ), party.Bot[k] == 0 ? 0.9f : 0.45f, 0.92f + 0.04f * k );
			party.Out( k );
			party.Placed( k, 1 + ahead );
			Dancer[k] = new Vector4( -1f, now, Dancer[k].z, Dancer[k].w );
		}
		party.Jolt( 0.7f );
		party.Finish();
	}

	/// <summary>Every tile's turn: it lights, warns, drops, lies gone and rises as its fate says; when the storey breaks, what is left falls from the middle outward.</summary>
	[Rolled]
	void Tiled( Party party, float now, float beats, bool playing )
	{
		float each = BeatSeconds, falls = min( 0.3f, 0.55f * each ), rises = min( 0.22f, 0.4f * each );
		int standing = 0, lit = 0, lightLast = -1, heard = 0, dropped = 0, warned = 0, urgent = 0, lightTold = 0, warnTold = 0, dropTold = 0;
		var fell = Vector2.Zero;
		for ( int i = 0; i < BeatTable.Tiles; i++ )
		{
			var t = Tile[i]; var f = Fate[i];
			int state = (int)t.x;
			var mid = TileAt( i );
			float glow = 0f;
			bool up = state != Gone && state != Dropping;
			if ( up && Broke ) { if ( now >= BrokeAt + Party.Loosens( mid ) ) { state = Dropping; t.y = now; } }
			else if ( up && playing && f.x >= 0f && Count >= (int)f.x ) { state = Dropping; t.y = now; f.x = -1f; }
			if ( state == Dropping )
			{
				if ( t.y == now )
				{
					dropped++; fell += mid;
					if ( dropTold < 4 ) { dropTold++; Tell( mid, now, Dropped, i, (int)TileIs[i].z, 1f ); }
				}
				float u = (now - t.y) / (Broke ? 0.5f : falls);
				t.z = max( t.z, min( u * u, 1f ) );
				if ( u >= 1f ) { state = Gone; t.y = now; t.z = 1f; }
			}
			else if ( state == Gone )
			{
				if ( playing && f.y >= 0f && beats >= f.y - rises / each ) { state = Rising; t.y = now; f.y = -1f; }
			}
			else if ( state == Rising )
			{
				float u = (now - t.y) / rises;
				t.z = 1f - smoothstep( 0f, 1f, u );
				if ( u >= 1f ) { state = Dark; t.y = now; t.z = 0f; }
			}
			else if ( playing )
			{
				if ( f.w >= 0f && Count >= (int)f.w )
				{
					state = Lit; t.y = now; t.w = f.z; f.w = -1f;
					lit++; lightLast = i;
					if ( lightTold < 3 ) { lightTold++; Tell( mid, now, Lighted, i, -1, 1f ); }
					if ( heard < 3 && Random.Hash( (uint)i, (uint)Pattern ) % 4u == 0u )
					{
						heard++;
						Sfx.At( Sounds.TileLight, new Vector3( mid.x, party.Ground + 0.2f, mid.y ), 0.2f, Note( t.w ) );
					}
				}
				if ( state != Dark && f.x >= 0f && f.x - beats <= WarnBeats )
				{
					float left = f.x - beats;
					if ( state != Warned )
					{
						state = Warned; t.y = now;
						if ( warnTold < 3 ) { warnTold++; Tell( mid, now, Warning, i, -1, clamp( 1f - left / WarnBeats, 0f, 1f ) ); }
					}
					warned++;
					if ( left <= 1f ) urgent++;
					glow = mix( 0.3f, 1f, exp( -4f * fract( Part * (left <= 1f ? 4f : 2f) ) ) );
				}
			}
			if ( state != Gone && state != Dropping && !(state == Rising && t.z > 0.3f) ) standing++;
			Tile[i] = new Vector4( state, t.y, t.z, t.w );
			Fate[i] = f;
			TileIs[i] = new Vector4( TileIs[i].x, TileIs[i].y, TileIs[i].z, glow );
		}
		Standing = standing;
		if ( lit > 0 && heard == 0 )
		{
			var mid = TileAt( lightLast );
			Sfx.At( Sounds.TileLight, new Vector3( mid.x, party.Ground + 0.2f, mid.y ), 0.2f, Note( Tile[lightLast].w ) );
		}
		if ( dropped > 0 )
		{
			fell /= dropped;
			Sfx.At( Sounds.TileDrop, new Vector3( fell.x, party.Ground, fell.y ), clamp( 0.45f + 0.04f * dropped, 0f, 0.9f ), 0.94f + 0.12f * Random.Float( Random.Hash( (uint)Count, (uint)Round ) ) );
			party.Jolt( clamp( 0.12f + 0.015f * dropped, 0f, 0.4f ) );
		}
		int half = (int)floor( beats * 2f );
		if ( half == Ticked ) return;
		Ticked = half;
		bool onBeat = (half & 1) == 0;
		if ( !playing || warned == 0 || !(onBeat || (urgent > 0 && Stage < BeatTable.Stages - 1)) ) return;
		Sfx.Flat( Sounds.TileWarn, urgent > 0 ? 0.13f : 0.08f, urgent > 0 ? (onBeat ? 0.7937f : 1f) : 0.6674f );
	}

	void Scored( Party party, int k, int tile, float now )
	{
		var d = Dancer[k];
		float perfects = d.z + 1f;
		Dancer[k] = new Vector4( d.x, d.y, perfects, now );
		var at = new Vector2( party.At[k].x, party.At[k].z ); var go = new Vector2( party.Go[k].x, party.Go[k].z );
		float pace = length( go );
		if ( pace > 0.5f ) party.Shove( k, new Vector3( go.x / pace * PerfectKick, 0f, go.y / pace * PerfectKick ) );
		Tell( at, now, Perfect, tile, k, perfects / 8f );
		Sfx.At( Sounds.BeatPerfect, new Vector3( at.x, party.Ground + 1f, at.y ), party.Bot[k] == 0 ? 0.8f : 0.3f, Rung( (int)perfects - 1 ) );
	}

	/// <summary>Every seat's turn: the tile it stands on, the step onto a new one (a perfect if it is in the pattern to come and on the beat), and the fall of whoever has no tile under them. Of those who fall together the fewest perfects places last.</summary>
	[Rolled]
	void Danced( Party party, float now, bool playing )
	{
		bool onBeat = Count >= 0 && min( Part, 1f - Part ) * BeatSeconds <= PerfectWindow;
		int alive = 0;
		uint fell = 0u;
		for ( int k = 0; k < party.Players; k++ )
		{
			var d = Dancer[k];
			if ( party.State[k] != Party.Alive ) { Dancer[k] = new Vector4( -1f, d.y, d.z, d.w ); continue; }
			alive++;
			var at = new Vector2( party.At[k].x, party.At[k].z );
			int tile = Over( at );
			if ( playing && (tile < 0 || !Holds( tile )) ) { fell |= 1u << k; continue; }
			if ( tile < 0 || tile == (int)floor( d.x + 0.5f ) ) continue;
			bool first = d.x < 0f;
			TileIs[tile] = new Vector4( TileIs[tile].x, now, k, TileIs[tile].w );
			Dancer[k] = new Vector4( tile, now, d.z, d.w );
			if ( first ) continue;
			float pace = length( new Vector2( party.Go[k].x, party.Go[k].z ) );
			Tell( at, now, Landed, tile, k, pace / Party.DashSpeed );
			Sfx.At( Sounds.TileLand, new Vector3( at.x, party.Ground + 0.1f, at.y ), (party.Bot[k] == 0 ? 0.4f : 0.14f) * clamp( pace / Party.WalkSpeed, 0.5f, 1.4f ), 0.9f + 0.04f * k );
			if ( playing && onBeat && TileIs[tile].x > 0.5f && now - d.w > BeatSeconds * 0.6f ) Scored( party, k, tile, now );
		}
		if ( fell == 0u ) return;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( (fell >> k & 1u) == 0u ) continue;
			int behind = 0;
			for ( int j = 0; j < party.Players; j++ ) if ( (fell >> j & 1u) == 1u && Dancer[j].z < Dancer[k].z ) behind++;
			var at = new Vector2( party.At[k].x, party.At[k].z );
			Tell( at, now, Fell, Over( at ), k, 1f );
			Sfx.At( Sounds.BeatFall, new Vector3( at.x, party.Ground + 1f, at.y ), party.Bot[k] == 0 ? 0.9f : 0.45f, 0.92f + 0.04f * k );
			party.Out( k );
			party.Placed( k, max( alive - behind, 1 ) );
			Dancer[k] = new Vector4( -1f, now, Dancer[k].z, Dancer[k].w );
		}
		party.Jolt( 0.3f );
	}

	void Staged( Party party, float now, float beats )
	{
		float run = Elapsed - Head;
		if ( TestDrop > 0f && (Tested & 1) == 0 && run >= TestDrop )
		{
			Tested |= 1;
			int tile = Over( new Vector2( party.At[0].x, party.At[0].z ) );
			if ( tile >= 0 && Holds( tile ) )
			{
				Tile[tile] = new Vector4( Dropping, now, Tile[tile].z, Tile[tile].w );
				Fate[tile] = new Vector4( Fate[tile].x, beats + 4f, Fate[tile].z, Fate[tile].w );
			}
		}
		if ( TestPerfect > 0f && (Tested & 2) == 0 && run >= TestPerfect )
		{
			Tested |= 2;
			if ( party.State[0] == Party.Alive ) Scored( party, 0, (int)Dancer[0].x, now );
		}
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Beat;
		bool coming = party.Floor == Party.Beat - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set || (here && Played && party.Phase == Party.Intro) ) Begin( party );
		if ( !here ) return;
		float now = party.Clock;
		bool playing = party.Phase == Party.Play && !Ended;
		var audio = Scene.First<Audio>();
		if ( party.Phase == Party.Play ) { Elapsed = party.Since + (audio.IsValid() ? audio.Behind : 0f) + Head; Played = true; }
		if ( (party.Phase == Party.Break || party.Phase == Party.Fall) && !Broke ) { Broke = true; BrokeAt = now; }
		float beats = (Elapsed - BeatTable.Offset) / BeatSeconds;
		if ( playing )
		{
			int count = beats < 0f ? -1 : (int)beats;
			if ( count != Count ) { Count = count; BeatAt = now; }
			Part = beats - floor( beats );
			Stage = StageOf( max( Count, 0 ) );
			if ( Pattern == 0 && Count > ChangeAt ) ChangeAt = Count;
			if ( Count >= Final || party.RoundSeconds - Elapsed < 0.12f ) Close( party, now );
			else if ( Count >= ChangeAt ) Turn( party, now );
			Staged( party, now, beats );
			party.Bounds( new Vector4( 0f, 0f, BeatTable.Half - 1f, 0f ), Vector4.Zero );
		}
		bool live = playing && !Ended;
		Tiled( party, now, beats, live );
		Danced( party, now, live );
	}
}
