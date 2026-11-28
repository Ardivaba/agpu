using static Sandbox.Gpu.Glsl;

/// <summary>
/// The dropper of the floor that is lava: the blocks that fall, and the pile they make. A block is four cells in a
/// tetromino's shape, lying flat, one layer thick. It is called (its shadow shows where it will lie), falls, and comes
/// to rest on the highest thing under any of its cells: Top is then how many layers stand in each cell. The rules
/// (Lava) read the pile from here and tell who is squashed. The cells and the shapes are LavaTable
/// (tools/lava-table.mjs).
///
/// Where the next block goes is tried and judged, a few dozen places a call (Judge), one or two a frame over the
/// half second before it is called (longer while most of the floor is still dry); the pile is surveyed ten times a
/// second, and afresh the frame before a call. A place is thrown out if anyone under it could not walk out in time, or if it takes from anyone the way
/// they had to a refuge: a cell that will stand above the lava (Lava.Later) past the landing of the block after this
/// one, with a cell beside it level or one layer up, so that one more block makes the next step from there. The way
/// is reckoned by Flood: from every cell the last moment someone slow can set off and still get there, over the pile
/// as it is, stepping up two layers at most, out of every cell before the lava or a block takes it, or to a cell
/// beside which a called block will make the refuge. What is left is scored by how far the round has run: early the
/// blocks spread and land near the players, later they keep a few layers ahead of the lava and bring whoever is
/// running out of time the next step. From the round's middle one peak is chosen (Peak), in the midst of those still
/// in: from then a block is called only if it gives someone a way back, steps from where someone stands toward the
/// peak, or raises the peak a layer; the blocks come slower, the rest of the pile is left to the lava, and in the last
/// seconds only the peak is looked after. Leave, Way and Refuge tell the others what was found.
/// </summary>
[Title( "Lava drop" ), Category( "Party" ), Icon( "view_in_ar" ), Order( 34 )]
public sealed class LavaDrop : GpuComponent
{
	public const int None = 0, Called = 1, Falling = 2, Resting = 3, Sunk = 4;
	public const int Wait = 1, Safe = 2;
	public const int Starts = Lava.StartBlocks, MostRest = 9, Heights = 12, Tries = 48, Each = 2, More = 12, Busy = 60, Sweeps = 12, Retries = 3;
	public const float From = 12.6f, Far = 1e6f, Barred = -1e9f;
	/// <summary>The player the promises are kept for: seconds before it moves, its pace against a good player's (both less by Harder in the round's last third), seconds a step up one layer and up two add, seconds it is given to get onto a block that has just landed, and how long before a landing it must be out from under.</summary>
	public const float React = 0.6f, Slow = 1.5f, Harder = 0.75f, Stride = LavaTable.Cell / Party.WalkSpeed, Hop = 0.4f, Hoist = 0.85f, Mount = 1.3f, Guard = 0.25f;
	/// <summary>How far under a cell's top the lava counts as having it.</summary>
	public const float Margin = 0.15f;
	public const float FirstCall = 0.8f, GapFrom = 1.6f, GapTo = 0.7f, GapOver = 50f, GapLate = 1.5f, GapPress = 0.7f, Pass = 0.5f, WarnFrom = 1.5f, WarnTo = 1.1f, FallLeast = 0.55f, FallMost = 1f, Apart = 0.15f;
	/// <summary>Seconds before a call that its place is thought about, and how far past the next block's landing a refuge must last: at the least, and the two longer looks that are weighed.</summary>
	public const float Think = 0.5f, ThinkBusy = 0.9f, SurveyEvery = 0.1f, Soon = 1.2f, Further = 3.5f, Furthest = 8f, FurtherLate = 2f, FurthestLate = 4f;
	public const float Saved = 5000f, Soft = 400f, Softer = 150f, Turn = 2f, Ahead = 4f, Lead = 2.5f, Tall = 30f, Sunken = 150f, Focus = 12f;
	/// <summary>The ending, in seconds of a round of sixty: between LateFrom and LateTo the pile is given up for one peak, between WideFrom and WideTo the blocks come slower and the looks ahead shorten, and in the last Close seconds only the peak is looked after. Near is how many cells from the peak count as it.</summary>
	public const float LateFrom = 32f, LateTo = 42f, WideFrom = 40f, WideTo = 54f, Close = 5f, Near = 3f;
	public const float LeadLate = 1f, TallLate = 80f, Stray = 120f, Linger = 80f, Wide = 40f, Toward = 50f, Bridge = 25f, Raise = 30f, HeldLate = 6f, PeakHigh = 15f, PeakNear = 10f;

	/// <summary>The round's luck (0: the match's).</summary>
	[Property] public int TestSeed { get; set; }
	/// <summary>The round starts with this many blocks already down.</summary>
	[Property] public int TestDown { get; set; }
	/// <summary>The first block called is this kind (0 .. 6; -1: as the dropper has it), in this turn, its corner on this cell (x + z * 12), whoever stands there.</summary>
	[Property] public int TestKind { get; set; } = -1;
	[Property] public int TestTurn { get; set; }
	[Property] public int TestCell { get; set; }
	/// <summary>For pictures, with TestKind: the block after that one is called this many seconds into the round (0: as the dropper has it), and is this kind, in this turn, its corner on this cell.</summary>
	[Property] public float TestThen { get; set; }
	[Property] public int TestThenKind { get; set; }
	[Property] public int TestThenTurn { get; set; }
	[Property] public int TestThenCell { get; set; }
	/// <summary>No block is called.</summary>
	[Property] public bool TestStop { get; set; }
	/// <summary>Every block is tried about seat 0.</summary>
	[Property] public bool TestNear { get; set; }
	/// <summary>The blocks come this many times as often.</summary>
	[Property] public float TestPace { get; set; } = 1f;

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public int Next;              // blocks called this round
	[Local] public int Down;              // blocks that have come to rest
	[Local] public float NextAt;          // Clock the next block is called
	[Local] public int Highest;           // the most layers in any cell
	[Local] public bool Played;
	[Local] public int Frame;             // frames of play this round
	[Local] public bool Surveyed;         // the pile has been surveyed this round
	[Local] public bool Dirty;            // a block has been called or has landed since the last survey
	[Local] public bool Fresh;            // the survey for the call to come was made last frame
	[Local] public float SurveyAt;        // Clock of the next survey
	[Local] public int Dries;             // cells the lava has not taken
	[Local] public float Now;
	[Local] public float EndAt;           // Clock the round ends
	[Local] public float Early;           // seconds sooner than the rules say the lava is expected, the twelfth block landing before it must
	[Local] public float LastLand;        // Clock the block called last lands
	[Local] public int LastKind;
	[Local] public Vector4 LastAt;        // the cell (x, z) about which it lies
	[Local] public int Tried;             // places tried for the block to come
	[Local] public int Retried;           // times a few more places were tried: a seat had become stuck meanwhile, or the best place no longer stood
	[Local] public float Best;
	[Local] public int BestIs;            // the best place so far: kind * 4 + turn + 32 * (its corner's x + z * N)
	[Local] public int Stuck;             // a bit a seat that has no way to a refuge in time: bit k past the next block's landing, bit 8 + k and 16 + k by the two longer looks
	[Local] public int Thought;           // Stuck when the trying began: a seat newly stuck by the nearer two looks begins it again
	[Local] public int Needy;             // the seat most in need of the next block (-1: none)
	[Local] public int Held;              // cells that will stand above the lava by the middle look
	[Local] public int Live;              // seats still in
	[Local] public int Peak;              // the cell that will stand highest; from the ending on, the top of the one peak that is built
	[Local] public bool Locked;           // the peak has been chosen
	[Local] public int Passed;            // calls let go by in the ending, no place being worth a block
	[Local] public int Helped;            // a bit a seat the place judged last gives a way back
	[Local] public int Served;            // a bit a seat the block called last gave a way back: the others come first at the next call
	[Local] public float Wits;            // seconds the player the promises are kept for takes to move, just now
	[Local] public float Pace;            // how many times a good player's time its steps take, just now
	[Local] public int Refused;           // calls at which every place tried broke a promise, and no block was called
	[Buffer( LavaTable.Cells )] public int[] Top;            // layers at rest in a cell (x + z * N)
	[Buffer( LavaTable.Cells )] public int[] Lid;            // the block whose cell is the top of the pile there (-1: the floor)
	[Buffer( LavaTable.Pieces )] public Vector4[] Piece;     // its corner's cell x, the layer its underside rests on (0: the floor), its corner's cell z, its kind * 4 + its turn
	[Buffer( LavaTable.Pieces )] public Vector4[] PieceIs;   // what it is doing (None .. Sunk), Clock it was called, Clock it lands, the height of its underside above the floor just now
	[Buffer( LavaTable.Cells )] public int[] Will;           // layers in a cell once every block that is called has landed
	[Buffer( LavaTable.Cells )] public float[] First;        // Clock the first block in the air lands on a cell (Far: none is called over it)
	[Buffer( LavaTable.Cells )] public float[] Last;         // Clock the last of them lands (-1: none)
	[Buffer( LavaTable.Cells )] public float[] Dry;          // Clock the lava takes the cell as it stands now (Far: not this round)
	[Buffer( LavaTable.Cells )] public float[] Cover;        // Clock the lava takes the cell as it will stand, Will layers high (Far: not this round)
	[Buffer( LavaTable.Cells )] public float[] Leave;        // the last Clock at which someone slow can set off from a cell and still reach a refuge (Far and more: it is one; below 0: there is no way)
	[Buffer( LavaTable.Cells )] public int[] Way;            // the cell to step to from here on the way to the refuge that lasts longest (-1: stay)
	[Buffer( LavaTable.Cells )] public int[] Refuge;         // Safe: it stands above the lava past the next block's landing and has a step up beside it; Wait: a called block will make that beside it; 0: neither
	[Buffer( Party.Max )] public int[] Stand;                // the cell a seat is over (-1: it is out)
	[Buffer( Party.Max )] public float[] Had;                // the last Clock at which a seat can set off from there for a refuge that lasts past the next landing (Far and more: it is on one; below 0: there is no way)
	[Buffer( Heights )] public float[] CoverOf;              // Clock the lava takes a pile of so many layers
	[Buffer( LavaTable.Cells )] public float[] Late;
	[Buffer( LavaTable.Cells )] public int[] Path;
	[Buffer( 4 )] public Vector4[] Was;
	[Buffer( Party.Max )] public int[] NearOf;

	/// <summary>The middle of cell c along x or z.</summary>
	public static float CellAt( float c ) => (c - (LavaTable.N - 1) * 0.5f) * LavaTable.Cell;
	/// <summary>The cell along x or z a spot is in (clamped to the floor).</summary>
	public static int CellOf( float at ) => clamp( (int)floor( at / LavaTable.Cell + LavaTable.N * 0.5f ), 0, LavaTable.N - 1 );
	public static bool Inside( int x, int z ) => x >= 0 && z >= 0 && x < LavaTable.N && z < LavaTable.N;
	/// <summary>Cell `cell` (0..3) of a shape, as steps from its corner.</summary>
	public static Vector2 Step( int shape, int cell ) => new Vector2( LavaTable.StepX[shape * 4 + cell], LavaTable.StepZ[shape * 4 + cell] );
	/// <summary>How high the pile stands at a spot on the floor (metres; outside the floor: 0).</summary>
	public float High( Vector2 at )
	{
		if ( abs( at.x ) >= LavaTable.N * LavaTable.Cell * 0.5f || abs( at.y ) >= LavaTable.N * LavaTable.Cell * 0.5f ) return 0f;
		return Top[CellOf( at.x ) + CellOf( at.y ) * LavaTable.N] * LavaTable.Layer;
	}
	/// <summary>The cell (x + z * N) under part `part` of a shape whose corner is on (cx, cz).</summary>
	public static int Under( int shape, int cx, int cz, int part ) => cx + LavaTable.StepX[shape * 4 + part] + (cz + LavaTable.StepZ[shape * 4 + part]) * LavaTable.N;
	static int StepX( int way ) => way == 0 ? 1 : way == 1 ? -1 : 0;
	static int StepZ( int way ) => way == 2 ? 1 : way == 3 ? -1 : 0;
	/// <summary>Seconds between one call and the next, `e` seconds into the round.</summary>
	public float Gap( float e ) => mix( mix( GapFrom, GapTo, smoothstep( 0f, GapOver, e ) ), GapLate, Widening( e ) ) / max( TestPace, 0.1f );
	float Sixty( float e ) => e * 60f / max( e + EndAt - Now, 1f );
	/// <summary>How far the pile has been given up for the one peak, 0..1.</summary>
	public float Ending( float e ) => smoothstep( LateFrom, LateTo, Sixty( e ) );
	/// <summary>How far the blocks have slowed and the looks ahead shortened, 0..1.</summary>
	public float Widening( float e ) => smoothstep( WideFrom, WideTo, Sixty( e ) );
	float Middle( float e ) => mix( Further, FurtherLate, Widening( e ) );
	float Longest( float e ) => mix( Furthest, FurthestLate, Widening( e ) );
	/// <summary>Seconds from a call to the block starting to fall.</summary>
	public float Warn( float e ) => mix( WarnFrom, WarnTo, clamp( (e + EndAt - Now > 1f ? e / (e + EndAt - Now) : 1f), 0f, 1f ) );
	/// <summary>Seconds a block takes to fall onto so many layers.</summary>
	public static float Fall( int rest ) => mix( FallLeast, FallMost, clamp( (From - rest * LavaTable.Layer) / From, 0f, 1f ) );
	int Luck( Party party ) => TestSeed != 0 ? TestSeed : party.Luck;

	/// <summary>The kind the i-th block of the round would be by the luck alone: the seven come round in a shuffled order.</summary>
	[Rolled]
	int KindAt( int i, int luck )
	{
		int bag = i / LavaTable.Kinds, want = i % LavaTable.Kinds, kind = 0;
		for ( int k = 0; k < LavaTable.Kinds; k++ )
		{
			uint mine = Random.Hash( (uint)(luck * 7 + k), (uint)(bag * 31 + Round) );
			int before = 0;
			for ( int j = 0; j < LavaTable.Kinds; j++ )
			{
				uint other = Random.Hash( (uint)(luck * 7 + j), (uint)(bag * 31 + Round) );
				if ( other < mine || (other == mine && j < k) ) before++;
			}
			if ( before == want ) kind = k;
		}
		return kind;
	}

	[Rolled]
	void Begin( Party party )
	{
		Round++; Set = true; Played = false; Frame = 0; Surveyed = false; Dirty = false; Fresh = false; SurveyAt = 0f; Dries = LavaTable.Cells; Next = 0; Down = 0; NextAt = 0f; Highest = 0;
		Now = 0f; EndAt = 0f; Early = 0f; LastLand = 0f; LastKind = -1; LastAt = new Vector4( 5.5f, 5.5f, 0f, 0f );
		Tried = 0; Retried = 0; Best = Barred; BestIs = 0; Stuck = 0; Thought = 0; Needy = -1; Held = 0; Live = 0; Refused = 0; Peak = 0; Locked = false; Passed = 0; Helped = 0; Served = 0; Wits = React; Pace = Slow;
		for ( int i = 0; i < LavaTable.Cells; i++ )
		{
			Top[i] = 0; Lid[i] = -1; Will[i] = 0; First[i] = Far; Last[i] = -1f; Dry[i] = Far; Cover[i] = Far;
			Leave[i] = Far; Way[i] = -1; Refuge[i] = Safe; Late[i] = Far; Path[i] = -1;
		}
		for ( int i = 0; i < LavaTable.Pieces; i++ ) { Piece[i] = Vector4.Zero; PieceIs[i] = Vector4.Zero; }
		for ( int k = 0; k < Party.Max; k++ ) { Stand[k] = -1; Had[k] = Far; }
		for ( int h = 0; h < Heights; h++ ) CoverOf[h] = Far;
		int laid = clamp( TestDown, 0, LavaTable.Pieces - 8 ), luck = Luck( party );
		for ( int i = 0; i < laid; i++ )
		{
			uint about = Random.Hash( (uint)luck, (uint)(i % 5 + 9) );
			int shape = 0, cx = 0, cz = 0, rest = 0, off = 99, want = min( i / 7, 5 );
			for ( int t = 0; t < 6; t++ )
			{
				uint h = Random.Hash( (uint)(luck * 53 + i), (uint)(Round * 8 + 77 + t) );
				int tried = (int)(h % (uint)(LavaTable.Kinds * LavaTable.Turns)), wide = 0, deep = 0, under = 0;
				for ( int c = 0; c < 4; c++ ) { wide = max( wide, LavaTable.StepX[tried * 4 + c] ); deep = max( deep, LavaTable.StepZ[tried * 4 + c] ); }
				int tx = clamp( 1 + (int)(about % 9u) + (int)((h >> 8) % 6u) - 3, 0, LavaTable.N - 1 - wide ), tz = clamp( 1 + (int)((about >> 8) % 9u) + (int)((h >> 12) % 6u) - 3, 0, LavaTable.N - 1 - deep );
				for ( int c = 0; c < 4; c++ ) under = max( under, Top[Under( tried, tx, tz, c )] );
				if ( abs( under - want ) < off ) { off = abs( under - want ); shape = tried; cx = tx; cz = tz; rest = under; }
			}
			for ( int c = 0; c < 4; c++ ) { int cell = Under( shape, cx, cz, c ); Top[cell] = rest + 1; Will[cell] = rest + 1; Lid[cell] = i; }
			Piece[i] = new Vector4( cx, rest, cz, shape ); PieceIs[i] = new Vector4( Resting, -10f, -10f, rest * LavaTable.Layer );
			Highest = max( Highest, rest + 1 ); LastKind = shape / LavaTable.Turns;
		}
		Next = laid; Down = laid;
	}

	/// <summary>How high the lava is expected to stand at a Clock (below 0: it has not come).</summary>
	float Forecast( Lava lava, float at ) => lava.IsValid() ? lava.Later( at - Now + Early ) : -1f;

	/// <summary>The Clock at which the lava is expected to take a pile of so many layers (Far: not this round).</summary>
	[Rolled]
	float Covers( Lava lava, int layers )
	{
		float high = layers * LavaTable.Layer - Margin, most = EndAt - Now + 2f;
		if ( Forecast( lava, Now + most ) < high ) return Far;
		float low = 0f, span = most;
		for ( int i = 0; i < 12; i++ ) { span *= 0.5f; if ( Forecast( lava, Now + low + span ) < high ) low += span; }
		return Now + low;
	}

	/// <summary>Seconds the player the promises are kept for takes from one cell to the next.</summary>
	float Cost( int from, int to )
	{
		int up = Top[to] - Top[from];
		return Pace * (Stride + (up == 1 ? Hop : up == 2 ? Hoist : 0f));
	}

	/// <summary>Whether a cell will have a neighbour level with it or one layer above: a block laid on that one makes the next step up from here.</summary>
	[Rolled]
	bool Paired( int c )
	{
		int x = c % LavaTable.N, z = c / LavaTable.N;
		bool found = false;
		for ( int way = 0; way < 4; way++ )
		{
			int nx = x + StepX( way ), nz = z + StepZ( way );
			if ( !Inside( nx, nz ) ) continue;
			int up = Will[nx + nz * LavaTable.N] - Will[c];
			if ( up == 0 || up == 1 ) found = true;
		}
		return found;
	}

	/// <summary>The ledger: where the blocks in the air land and when, and so when each cell is lost. When the lava takes a pile of each height is reckoned one height a frame (OnUpdate): the lava keeps to its schedule.</summary>
	[Rolled]
	void Ledger( Lava lava, float e )
	{
		Early = 0f;
		if ( lava.IsValid() && !lava.Rising && Down < Starts )
		{
			float twelfth = Next >= Starts ? PieceIs[Starts - 1].z : max( NextAt, Now ) + (Starts - 1 - Next) * Gap( e + 8f ) + Warn( e ) + FallLeast;
			Early = max( lava.RoseElapsed - (e + twelfth - Now), 0f );
		}
		if ( !Surveyed ) for ( int h = 0; h < Heights; h++ ) CoverOf[h] = Covers( lava, h );
		for ( int c = 0; c < LavaTable.Cells; c++ ) { First[c] = Far; Last[c] = -1f; }
		for ( int i = Down; i < Next; i++ )
		{
			var p = Piece[i];
			int shape = (int)p.w, cx = (int)p.x, cz = (int)p.z;
			float lands = PieceIs[i].z;
			for ( int part = 0; part < 4; part++ )
			{
				int c = Under( shape, cx, cz, part );
				First[c] = min( First[c], lands ); Last[c] = max( Last[c], lands );
			}
		}
		for ( int c = 0; c < LavaTable.Cells; c++ ) { Dry[c] = CoverOf[min( Top[c], Heights - 1 )]; Cover[c] = CoverOf[min( Will[c], Heights - 1 )]; }
	}

	/// <summary>
	/// Late[c] becomes the last Clock at which someone can set off from c and still come to a refuge that lasts until
	/// `until`: a cell no block is called over, that stands above the lava until then and has a step up beside it, or a
	/// cell beside which a called block will make one in time to get onto it. Every cell on the way is left before the
	/// lava or a block takes it. `keep` (3, 2, 1: the longest look first) writes what is told: Leave and Way from the
	/// longest look that still has a way, Refuge from the nearest.
	/// </summary>
	[Rolled]
	void Flood( float until, int keep )
	{
		int n = LavaTable.N;
		for ( int c = 0; c < LavaTable.Cells; c++ )
		{
			float v = -Far;
			if ( Last[c] < 0f && Dry[c] > Now )
			{
				if ( Cover[c] >= until && Paired( c ) ) v = Far;
				else
				{
					int x = c % n, z = c / n;
					for ( int way = 0; way < 4; way++ )
					{
						int nx = x + StepX( way ), nz = z + StepZ( way );
						if ( !Inside( nx, nz ) ) continue;
						int to = nx + nz * n;
						if ( Last[to] >= 0f && Will[to] <= Top[c] + 2 && Cover[to] >= until && Dry[c] >= Last[to] + Mount && Paired( to ) ) v = Dry[c];
					}
				}
			}
			Late[c] = v; Path[c] = -1;
			if ( keep == 1 ) Refuge[c] = v >= Far ? Safe : v > -Far ? Wait : 0;
		}
		bool changed = true;
		for ( int s = 0; s < Sweeps && changed; s++ )
		{
			changed = false;
			for ( int i = 0; i < LavaTable.Cells; i++ )
			{
				int c = (s & 1) == 0 ? i : LavaTable.Cells - 1 - i, x = c % n, z = c / n;
				float v = Late[c];
				if ( v >= Far || Dry[c] <= Now ) continue;
				float gone = min( Dry[c], First[c] - Guard );
				for ( int way = 0; way < 4; way++ )
				{
					int nx = x + StepX( way ), nz = z + StepZ( way );
					if ( !Inside( nx, nz ) ) continue;
					int to = nx + nz * n;
					if ( Top[to] > Top[c] + 2 ) continue;
					float by = min( Late[to], gone ) - Cost( c, to );
					if ( by > v + 1e-4f ) { v = by; changed = true; Path[c] = to; }
				}
				Late[c] = v;
			}
		}
		if ( keep == 0 ) return;
		for ( int c = 0; c < LavaTable.Cells; c++ )
		{
			if ( keep == 3 ) { Leave[c] = -Far; Way[c] = -1; }
			if ( Leave[c] > -Far ) continue;
			if ( Late[c] >= Now + Wits * 0.5f || keep == 1 ) { Leave[c] = Late[c]; Way[c] = Path[c]; }
		}
	}

	/// <summary>A bit for every seat that, by the last flood, cannot set off in time from where it stands.</summary>
	[Rolled]
	int Failing()
	{
		int mask = 0;
		for ( int k = 0; k < Party.Max; k++ ) if ( Stand[k] >= 0 && Late[Stand[k]] - (Now + Wits) < 0f ) mask |= 1 << k;
		return mask;
	}

	static int Bits( int mask )
	{
		int count = 0;
		for ( int k = 0; k < Party.Max; k++ ) count += (mask >> k) & 1;
		return count;
	}

	/// <summary>The Clock a refuge must last until: the landing of the block after the one to come (as soon as that can be called) and the time to get onto it, and `more`; never past the round's end.</summary>
	float Until( float e, float more ) => min( Now + min( Gap( e ), GapPress ) + Warn( e ) + FallMost + Soon + more, EndAt + 0.5f );

	/// <summary>Where every seat stands.</summary>
	[Rolled]
	void Seated( Party party, Lava lava )
	{
		Live = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] == Party.Alive && lava.IsValid() && (int)lava.Act[k].x != Lava.Gone;
			Stand[k] = there ? CellOf( lava.Hopper[k].x ) + CellOf( lava.Hopper[k].z ) * LavaTable.N : -1;
			if ( there ) Live++;
		}
	}

	/// <summary>The survey: the ledger, who has no way to a refuge by each look, and what is told to the others.</summary>
	[Rolled]
	void Survey( Party party, Lava lava, float e )
	{
		Ledger( lava, e );
		Flood( Until( e, Longest( e ) ), 3 );
		int third = Failing();
		Flood( Until( e, Middle( e ) ), 2 );
		int second = Failing();
		Flood( Until( e, 0f ), 1 );
		int first = Failing();
		for ( int k = 0; k < Party.Max; k++ ) Had[k] = Stand[k] >= 0 ? Late[Stand[k]] : Far;
		Stuck = first | (second << 8) | (third << 16);
		Needy = -1;
		int most = 0, held = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			int need = ((first >> k) & 1) * 4 + ((second >> k) & 1) * 2 + ((third >> k) & 1);
			if ( need > most ) { most = need; Needy = k; }
		}
		float far = Until( e, Middle( e ) );
		int peak = Peak, px = Peak % LavaTable.N, pz = Peak / LavaTable.N, dries = 0;
		bool choose = Ending( e ) > 0f && !Locked;
		float best = -1e9f;
		for ( int c = 0; c < LavaTable.Cells; c++ )
		{
			if ( Cover[c] >= far ) held++;
			if ( Dry[c] > Now ) dries++;
			int x = c % LavaTable.N, z = c / LavaTable.N;
			if ( Locked && abs( x - px ) + abs( z - pz ) > 2 ) continue;
			float worth = Will[c] * 100f - c * 0.001f;
			if ( choose )
			{
				worth = Will[c] * PeakHigh;
				for ( int k = 0; k < Party.Max; k++ ) if ( Stand[k] >= 0 ) worth -= PeakNear * (abs( Stand[k] % LavaTable.N - x ) + abs( Stand[k] / LavaTable.N - z ));
			}
			if ( worth > best ) { best = worth; peak = c; }
		}
		Held = held; Peak = peak; Dries = dries; Surveyed = true; Dirty = false; SurveyAt = Now + SurveyEvery;
		if ( Ending( e ) > 0f ) Locked = true;
	}

	/// <summary>
	/// A place for the block to come, judged: Barred if it would rest too high, if anyone under it could not get out,
	/// if it takes from anyone the way to a refuge they had (past the next landing, or by the middle look), or if it
	/// leaves anyone who is already late less time than they had (in the last seconds the middle look no longer bars).
	/// Otherwise the better the higher: whoever it gives a way back counts most, then what the round's time asks for.
	/// </summary>
	[Rolled]
	float Judge( Party party, Lava lava, int kind, int turn, int cx, int cz, float e, uint seed )
	{
		int shape = kind * LavaTable.Turns + turn, rest = 0, n = LavaTable.N;
		for ( int part = 0; part < 4; part++ ) rest = max( rest, Will[Under( shape, cx, cz, part )] );
		if ( rest > MostRest ) return Barred;
		int up = rest + 1, gap = 0, deep = 0, gained = 0;
		float lands = max( Now + Warn( e ) + Fall( rest ), LastLand + Apart ), covered = CoverOf[min( up, Heights - 1 )];
		float stands = Forecast( lava, lands );
		int wet = (int)floor( max( stands, 0f ) / LavaTable.Layer );
		float soon = Until( e, 0f ), far = Until( e, Middle( e ) ), mx = 0f, mz = 0f;
		for ( int part = 0; part < 4; part++ )
		{
			int c = Under( shape, cx, cz, part );
			Was[part] = new Vector4( Will[c], First[c], Last[c], Cover[c] );
			int open = max( rest - max( Will[c], wet ), 0 );
			gap += open; deep = max( deep, open );
			gained += (covered >= far ? 1 : 0) - (Cover[c] >= far ? 1 : 0);
			mx += (c % n) * 0.25f; mz += (c / n) * 0.25f;
		}
		for ( int part = 0; part < 4; part++ )
		{
			int c = Under( shape, cx, cz, part );
			Will[c] = up; First[c] = min( First[c], lands ); Last[c] = lands; Cover[c] = covered;
		}
		Flood( soon, 0 );
		int first = Failing(), trapped = 0, under = 0, near = 99, steps = 0, cliffs = 0;
		bool reached = false;
		for ( int k = 0; k < Party.Max; k++ )
		{
			int cell = Stand[k];
			NearOf[k] = 99;
			if ( cell < 0 ) continue;
			if ( ((Stuck >> k) & 1) != 0 && Late[cell] < Had[k] - 0.02f ) trapped++;
			for ( int part = 0; part < 4; part++ )
			{
				int c = Under( shape, cx, cz, part );
				if ( c == cell ) { under++; if ( Late[cell] - (Now + Wits) < 0f ) trapped++; }
				NearOf[k] = min( NearOf[k], abs( c % n - cell % n ) + abs( c / n - cell / n ) );
			}
			near = min( near, NearOf[k] );
		}
		Flood( far, 0 );
		int second = Failing();
		int third = (Stuck >> 16) & 255;
		for ( int part = 0; part < 4; part++ )
		{
			int c = Under( shape, cx, cz, part ), x = c % n, z = c / n;
			for ( int way = 0; way < 4; way++ )
			{
				int nx = x + StepX( way ), nz = z + StepZ( way );
				if ( !Inside( nx, nz ) ) continue;
				int to = nx + nz * n;
				if ( to == Under( shape, cx, cz, 0 ) || to == Under( shape, cx, cz, 1 ) || to == Under( shape, cx, cz, 2 ) || to == Under( shape, cx, cz, 3 ) ) continue;
				int below = up - Will[to];
				if ( below >= 0 && below <= 2 ) reached = true;
				if ( below == 1 || below == 2 ) steps++;
				if ( below >= 3 ) cliffs++;
			}
		}
		for ( int part = 0; part < 4; part++ )
		{
			int c = Under( shape, cx, cz, part );
			var was = Was[part];
			Will[c] = (int)was.x; First[c] = was.y; Last[c] = was.z; Cover[c] = was.w;
		}
		int had = Stuck & 255, hadSecond = (Stuck >> 8) & 255, hadThird = (Stuck >> 16) & 255;
		bool closing = EndAt - Now <= Close;
		if ( trapped > 0 || (first & ~had) != 0 || (!closing && (second & ~hadSecond) != 0) ) return Barred;

		float whole = max( e + EndAt - Now, 1f ), u = clamp( e / whole, 0f, 1f );
		float lead = up - max( Forecast( lava, lands + Ahead ), 0f ) / LavaTable.Layer;
		bool flowing = stands >= 0f;
		float early = 1f - smoothstep( 0.2f, 0.35f, u ), late = smoothstep( 0.62f, 0.82f, u ), middle = 1f - early - late;
		float end = Ending( e ), most = mix( Lead, LeadLate, end );
		int px = Peak % n, pz = Peak / n, whom = (had & ~first) | (hadSecond & ~second) | (hadThird & ~third);
		bool home = abs( mx - px ) + abs( mz - pz ) <= Near;
		float score = 0f;
		bool helps = ((had & ~first) | (hadSecond & ~second)) != 0;
		Helped = (had & ~first) | (hadSecond & ~second);
		if ( !closing || home ) score = Saved * Bits( had & ~first ) + Soft * (Bits( hadSecond & ~second ) + Turn * Bits( hadSecond & ~second & ~Served )) + Softer * ((1f - end) * Bits( hadThird & ~third ) - Bits( third & ~hadThird ));
		if ( flowing && covered <= lands + 3f ) score -= Sunken;
		if ( lead > most ) score -= mix( Tall, TallLate, end ) * (lead - most);
		if ( !reached ) score -= 50f;
		score -= 6f * gap + (deep > 2 ? 40f : 0f);
		score += min( under, 2 ) * mix( mix( 14f, 12f, 1f - early ), 8f, late );
		score += early * (min( near, 3 ) == 1 ? 4f : 0f) + middle * 3f * min( near, 4 );
		if ( early > 0.5f )
		{
			score += up == 2 ? 10f : up >= 3 ? -20f : 0f;
			score += 2f * min( length( new Vector2( mx - LastAt.x, mz - LastAt.y ) ), 6f );
		}
		float wanted = mix( Live * mix( 5f, 1.2f, u ) + 2f, HeldLate, end );
		score += (Held < wanted ? 6f : -mix( 6f, helps ? 6f : Wide, end )) * gained * (1f - early);
		score += (3f * min( steps, 4 ) + min( cliffs, 4 )) * (1f - end);
		if ( kind == KindAt( Next, Luck( party ) ) ) score += 12f;
		if ( kind == LastKind ) score -= 25f;
		if ( up == Highest + 1 ) score += 15f * late * (1f - end);
		if ( home ) score += Focus * late;
		if ( end > 0f )
		{
			int nigh = 99, gain = -99, bridge = 0;
			for ( int part = 0; part < 4; part++ ) { int c = Under( shape, cx, cz, part ); nigh = min( nigh, abs( c % n - px ) + abs( c / n - pz ) ); }
			for ( int k = 0; k < Party.Max; k++ )
			{
				int cell = Stand[k];
				if ( cell < 0 ) continue;
				int from = abs( cell % n - px ) + abs( cell / n - pz ), rise = up - Top[cell];
				if ( ((whom >> k) & 1) != 0 ) gain = max( gain, from - nigh );
				if ( from > Near && NearOf[k] <= 2 && rise >= 0 && rise <= 2 ) bridge = max( bridge, from - nigh );
			}
			if ( whom != 0 ) score += Toward * end * clamp( gain, -4, 4 );
			if ( home && up == Will[Peak] + 1 && lead <= most ) score += Raise * end;
			else if ( whom == 0 ) score += !home && bridge > 0 ? Bridge * end * min( bridge, 4 ) : -Stray * end;
			if ( !home && !helps && covered > EndAt - Close ) score -= Linger * end;
		}
		return score + 20f * Random.Float( seed + 77u );
	}

	/// <summary>The j-th place tried for the block to come: anywhere, about a seat, about whoever needs the next step most, or on high ground (in the ending: about the peak); the best is kept.</summary>
	[Rolled]
	void Try( Party party, Lava lava, int j, float e )
	{
		int n = LavaTable.N, luck = Luck( party ), sort = j % 4;
		uint seed = Random.Hash( (uint)(luck * 131 + Round), (uint)(Next * 977 + j + Retried * 4099) );
		int kind = j % 3 == 2 ? (int)(Random.Hash( seed, 1u ) % (uint)LavaTable.Kinds) : KindAt( Next, luck ), turn = (int)(Random.Hash( seed, 2u ) % (uint)LavaTable.Turns);
		int ax = (int)(Random.Hash( seed, 3u ) % (uint)n), az = (int)(Random.Hash( seed, 4u ) % (uint)n);
		int nudgeX = (int)(Random.Hash( seed, 6u ) % 60u), nudgeZ = (int)(Random.Hash( seed, 7u ) % 60u);
		if ( TestNear && Stand[0] >= 0 ) { ax = Stand[0] % n - 3 + nudgeX % 5; az = Stand[0] / n - 3 + nudgeZ % 5; }
		else if ( sort == 1 && Live > 0 )
		{
			int pick = (int)(((uint)(j >> 2) + Random.Hash( seed, 5u )) % (uint)Live), seen = 0;
			for ( int k = 0; k < Party.Max; k++ )
			{
				if ( Stand[k] < 0 ) continue;
				if ( seen == pick ) { ax = Stand[k] % n - nudgeX % 3; az = Stand[k] / n - nudgeZ % 3; }
				seen++;
			}
		}
		else if ( sort == 2 && Needy >= 0 )
		{
			int who = Needy, third = (Stuck >> 16) & 255;
			if ( (j & 4) != 0 )
			{
				int from = (int)(((uint)(j >> 3) + Random.Hash( seed, 8u )) % (uint)Party.Max);
				bool found = false;
				for ( int t = 0; t < Party.Max; t++ )
				{
					int k = (t + from) % Party.Max;
					if ( !found && ((third >> k) & 1) != 0 ) { who = k; found = true; }
				}
			}
			ax = Stand[who] % n - 3 + nudgeX % 5; az = Stand[who] / n - 3 + nudgeZ % 5;
		}
		else if ( sort >= 2 && Ending( e ) < 0.5f )
		{
			int high = -1;
			for ( int t = 0; t < 6; t++ )
			{
				int c = (int)(Random.Hash( seed, (uint)(10 + t) ) % (uint)LavaTable.Cells);
				if ( Will[c] > high ) { high = Will[c]; ax = c % n - nudgeX % 2; az = c / n - nudgeZ % 2; }
			}
		}
		else if ( sort >= 2 || (sort == 0 && Ending( e ) >= 0.5f) ) { ax = Peak % n - 3 + nudgeX % 5; az = Peak / n - 3 + nudgeZ % 5; }
		int shape = kind * LavaTable.Turns + turn, wide = 0, deep = 0;
		for ( int c = 0; c < 4; c++ ) { wide = max( wide, LavaTable.StepX[shape * 4 + c] ); deep = max( deep, LavaTable.StepZ[shape * 4 + c] ); }
		ax = clamp( ax, 0, n - 1 - wide ); az = clamp( az, 0, n - 1 - deep );
		float score = Judge( party, lava, kind, turn, ax, az, e, seed );
		if ( score > Best ) { Best = score; BestIs = shape + (ax + az * n) * 32; }
	}

	/// <summary>The block is called: where it will lie, the layer it will rest on and when it lands are told from now.</summary>
	[Rolled]
	void Call( int its, float e )
	{
		int shape = its % 32, corner = its / 32, cx = corner % LavaTable.N, cz = corner / LavaTable.N, rest = 0;
		for ( int part = 0; part < 4; part++ ) rest = max( rest, Will[Under( shape, cx, cz, part )] );
		float lands = max( Now + Warn( e ) + Fall( rest ), LastLand + Apart );
		for ( int part = 0; part < 4; part++ ) Will[Under( shape, cx, cz, part )] = rest + 1;
		Piece[Next] = new Vector4( cx, rest, cz, shape ); PieceIs[Next] = new Vector4( Called, Now, lands, From );
		LastLand = lands; LastKind = shape / LavaTable.Turns; LastAt = new Vector4( cx + 1f, cz + 1f, 0f, 0f ); Next++;
	}

	/// <summary>The blocks in the air: one starts to fall with a whistle, comes down faster and faster, and rests with a thud that is louder the further it fell.</summary>
	[Rolled]
	void Fallen( Party party )
	{
		int from = Down, to = Next;
		for ( int i = from; i < to; i++ )
		{
			var p = Piece[i]; var its = PieceIs[i];
			int shape = (int)p.w, cx = (int)p.x, cz = (int)p.z, layer = (int)p.y;
			float rest = layer * LavaTable.Layer, falls = Fall( layer ), drop = (From - rest) / From;
			var mid = Vector2.Zero;
			for ( int part = 0; part < 4; part++ ) mid += Step( shape, part ) * 0.25f;
			var over = new Vector3( CellAt( cx + mid.x ), party.Ground + rest + LavaTable.Layer, CellAt( cz + mid.y ) );
			if ( Now >= its.z )
			{
				PieceIs[i] = new Vector4( Resting, its.y, its.z, rest );
				for ( int part = 0; part < 4; part++ ) { int c = Under( shape, cx, cz, part ); Top[c] = layer + 1; Lid[c] = i; }
				Highest = max( Highest, layer + 1 ); Down = i + 1;
				Sfx.At( Sounds.BlockLand, over, (0.4f + 0.45f * drop) * Lava.Carry( party, over ), 1.08f - 0.24f * drop + 0.015f * (shape / LavaTable.Turns) );
				party.Jolt( 0.06f + 0.14f * drop );
			}
			else if ( Now >= its.z - falls )
			{
				float t = (Now - (its.z - falls)) / falls;
				if ( (int)its.x == Called ) Sfx.At( Sounds.BlockWhistle, over + new Vector3( 0f, 3f, 0f ), (0.3f + 0.2f * drop) * Lava.Carry( party, over ), mix( 1.3f, 0.85f, drop ) + 0.02f * (shape / LavaTable.Turns) );
				PieceIs[i] = new Vector4( Falling, its.y, its.z, mix( From, rest, t * t ) );
			}
		}
	}

	void Again() { Tried = 0; Best = Barred; }
	/// <summary>A test's block as Call takes it: its kind and turn, its corner on a cell, kept inside the floor.</summary>
	int Posed( int kind, int turn, int cell )
	{
		int shape = clamp( kind, 0, LavaTable.Kinds - 1 ) * LavaTable.Turns + (turn & 3), wide = 0, deep = 0;
		for ( int c = 0; c < 4; c++ ) { wide = max( wide, LavaTable.StepX[shape * 4 + c] ); deep = max( deep, LavaTable.StepZ[shape * 4 + c] ); }
		int on = clamp( cell, 0, LavaTable.Cells - 1 );
		return shape + (clamp( on % LavaTable.N, 0, LavaTable.N - 1 - wide ) + clamp( on / LavaTable.N, 0, LavaTable.N - 1 - deep ) * LavaTable.N) * 32;
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Lava;
		bool coming = party.Floor == Party.Lava - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set || (here && Played && party.Phase == Party.Intro) ) Begin( party );
		if ( !here ) return;
		bool breaking = party.Phase == Party.Break || party.Phase == Party.Fall;
		if ( Played && breaking ) { Now = party.Clock; Fallen( party ); }
		if ( party.Phase != Party.Play ) return;
		var lava = Scene.First<Lava>();
		Played = true;
		float e = lava.IsValid() ? lava.Elapsed : party.Since;
		Now = party.Clock; EndAt = Now + max( party.RoundSeconds - e, 0f );
		float harder = mix( 1f, Harder, smoothstep( 0.62f, 0.82f, e / max( party.RoundSeconds, 1f ) ) );
		Wits = React * harder; Pace = 1f + (Slow - 1f) * harder;
		int down = Down;
		Fallen( party );
		if ( Down != down ) Dirty = true;
		Seated( party, lava );
		CoverOf[Frame % Heights] = Covers( lava, Frame % Heights );
		Frame++;
		if ( Live <= 1 && Surveyed ) return;
		bool can = !(Next >= LavaTable.Pieces || e + Warn( e ) + FallMost > party.RoundSeconds - 0.1f || TestStop || (lava.IsValid() && lava.Ended));
		bool deciding = can && NextAt > 0f && Now >= NextAt && Tried >= Tries;
		if ( deciding && !Fresh ) { Survey( party, lava, e ); Fresh = true; return; }
		bool surveyed = !deciding && (Dirty || !Surveyed || Now >= SurveyAt);
		if ( surveyed ) Survey( party, lava, e );
		if ( !can ) return;
		if ( NextAt <= 0f ) NextAt = Now + FirstCall;
		if ( TestKind >= 0 && Next == clamp( TestDown, 0, LavaTable.Pieces - 8 ) )
		{
			if ( Now < NextAt ) return;
			Call( Posed( TestKind, TestTurn, TestCell ), e );
			NextAt = max( NextAt + Gap( e ), Now + Think + 0.05f ); Again(); Retried = 0; Dirty = true; Fresh = false;
			return;
		}
		if ( TestThen > 0f && TestKind >= 0 && Next == clamp( TestDown, 0, LavaTable.Pieces - 8 ) + 1 )
		{
			if ( e < TestThen ) return;
			Call( Posed( TestThenKind, TestThenTurn, TestThenCell ), e );
			NextAt = Now + Gap( e ); Again(); Retried = 0; Dirty = true; Fresh = false;
			return;
		}
		if ( !deciding )
		{
			bool busy = Dries > Busy;
			if ( Now < NextAt - (busy ? ThinkBusy : Think) || Tried >= Tries || surveyed ) return;
			if ( Tried == 0 && Retried == 0 ) Thought = Stuck;
			float dt = clamp( Time.Delta, 0.004f, 0.1f );
			int frames = max( (int)floor( (NextAt - Now) / dt ), 1 ), most = max( (int)floor( (busy ? 1 : Each) * dt * 60f + 0.5f ), 1 );
			int each = clamp( (Tries - Tried + frames - 1) / frames, 1, most );
			for ( int t = 0; t < each && Tried < Tries; t++ ) { Try( party, lava, Tried, e ); Tried++; }
			return;
		}
		Fresh = false;
		bool again = Retried < Retries;
		if ( (Stuck & ~Thought & 0xffff) != 0 && again ) { Retried++; Tried = Tries - More; Thought = Stuck; return; }
		bool go = Best > Barred * 0.5f;
		if ( go )
		{
			int shape = BestIs % 32, corner = BestIs / 32;
			go = Judge( party, lava, shape / LavaTable.Turns, shape % LavaTable.Turns, corner % LavaTable.N, corner / LavaTable.N, e, 1u ) > Barred * 0.5f;
		}
		if ( !go && again ) { Retried++; Again(); Tried = Tries - 2 * More; return; }
		float end = Ending( e );
		if ( go && end > 0f && Best < mix( Barred * 0.1f, 0f, min( end * 4f, 1f ) ) ) { Passed++; NextAt = Now + Pass; Again(); Retried = 0; return; }
		if ( go ) { Call( BestIs, e ); Served = Helped; Dirty = true; } else Refused++;
		float gap = (Stuck & 0xffff) != 0 ? min( Gap( e ), GapPress ) : Gap( e );
		NextAt = max( NextAt + gap, Now + Think + 0.05f ); Again(); Retried = 0;
	}
}
