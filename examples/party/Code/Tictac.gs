using static Sandbox.Gpu.Glsl;

/// <summary>
/// Tic tac toe, five in a row: the floor is a board of square cells, of which only the three by three in the middle
/// are open when the round starts. A seat standing on an open, empty cell puts its own shape down with a press of the
/// action, when its stamp is ready again. A shape opens every cell within Grows cells of it, so the board grows out
/// from wherever it is played at its edge. Nobody dashes or shoves here. To take a rival's shape a seat stands on it
/// and holds the action for SwapSeconds: the shape becomes its own; letting go or stepping off loses the hold. Any
/// other seat that presses the action within BreakReach of one who is swapping breaks the swap and stuns the swapper
/// for BreakStuns seconds. A swap that would make its seat's row of Line is told as a danger to the whole floor
/// while it is held. The first seat with Line of its shapes in a row, along, across or on either diagonal, wins the
/// round at once; if the clock runs out the seats are placed by their longest row, of equals the one with more
/// shapes down, then the one who got there first.
/// Party walks the seats and never dashes them here; TictacBots plays the bots, TictacPiece moves the tiles' models,
/// TictacFx draws the shapes and the marks, TictacSound plays the sounds, all from these ledgers.
/// </summary>
[Title( "Tictac" ), Category( "Party" ), Icon( "grid_3x3" ), Order( 35 )]
public sealed class Tictac : GpuComponent
{
	public const int N = 13, Cells = N * N, Events = 16, Line = 5, Grows = 2, Middle = N / 2;
	public const int Put = 1, Opened = 2, Refused = 3, Longer = 4, Won = 5, Swapping = 6, Swapped = 7, Broken = 8;
	public const int Along = 0, Across = 1, Falling = 2, Rising = 3;
	/// <summary>A cell is Size metres square; a seat's stamp is ready again Recharge seconds after it put a shape down or took one; the round's ending is sent Savour seconds after the row that won it.</summary>
	public const float Size = 2f, Span = N * Size * 0.5f, Recharge = 2.5f, Savour = 1.6f;
	/// <summary>A rival's shape is taken by holding the action on it for SwapSeconds; a press within BreakReach metres of the one who holds breaks it and stuns them for BreakStuns seconds.</summary>
	public const float SwapSeconds = 3f, BreakReach = 1.6f, BreakStuns = 2f;

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: the board starts open this many cells out from the middle (0: the round's own one).</summary>
	[Property] public int TestOpen { get; set; }
	/// <summary>For pictures: seat 0 starts with this many shapes in a row from the middle cell along +x, and seat 1 with one fewer in the row below.</summary>
	[Property] public int TestRow { get; set; }
	/// <summary>For pictures: the round goes on after a row of five.</summary>
	[Property] public bool TestStay { get; set; }
	/// <summary>For pictures: a swap starts this far along (0..1).</summary>
	[Property] public float TestSwap { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public bool Ended;         // the places have been sent
	[Local] public int Winner;         // the seat whose row of Line ended the round (-1: nobody yet)
	[Local] public float WonAt;        // Clock of that row
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Shapes;         // shapes put down this round
	[Local] public int Open;           // cells of the board that are open
	[Local] public int Swaps;          // shapes taken this round
	[Local] public int Broke;          // swaps broken this round
	[Buffer( Cells )] public int[] Owner;          // the seat whose shape is on the cell + 1 (0: empty)
	[Buffer( Cells )] public float[] OpenAt;       // Clock at which the cell joined the board (0: it is not part of it)
	[Buffer( Cells )] public float[] PutAt;        // Clock at which its shape was put down, or taken
	[Buffer( Party.Max )] public Vector4[] Hand;   // Clock it last put a shape down or took one (-100: never), 1 while its action was held, shapes it has down, Clock its last press was refused
	[Buffer( Party.Max )] public Vector4[] Swap;   // the cell whose shape it is taking + 1 (0: none), how far along 0..1, 1 = the swap would make its row of Line, Clock its swap was last broken (-100: never)
	[Buffer( Party.Max )] public int[] Best;       // each seat's longest row
	[Buffer( Party.Max )] public Vector4[] BestIs; // that row: the cell it starts on, the way it runs (Along .. Rising), Clock it reached this length, unused
	[Buffer( Party.Max )] public int[] Rank;       // where each seat stands now, 0 the best
	[Buffer( Events )] public Vector4[] Event;     // what happened: x, z, Clock, Put .. Broken
	[Buffer( Events )] public Vector4[] EventIs;   // the seat it was about (who put, took, was broken), the cell, how long the row is (Longer, Won), how many cells opened (Opened), whose shape it was + 1 (Swapping, Swapped) or who broke it (Broken), the way the row runs

	public static Vector2 Centre( int cell ) => new Vector2( (cell % N + 0.5f) * Size - Span, (cell / N + 0.5f) * Size - Span );
	public static int CellAt( Vector2 at ) => abs( at.x ) >= Span || abs( at.y ) >= Span ? -1 : (int)floor( (at.x + Span) / Size ) + (int)floor( (at.y + Span) / Size ) * N;
	/// <summary>One step along a row that runs `way`: cells across and cells down.</summary>
	public static Vector2Int Step( int way ) => way == Along ? new Vector2Int( 1, 0 ) : way == Across ? new Vector2Int( 0, 1 ) : way == Falling ? new Vector2Int( 1, 1 ) : new Vector2Int( 1, -1 );
	public static Vector2 SpawnAt( int k ) { float turn = 0.7853982f * k + 0.3926991f; return new Vector2( sin( turn ), cos( turn ) ) * 5.2f; }

	/// <summary>Whether a cell is part of the board and has no shape on it.</summary>
	public bool Free( int cell ) => cell >= 0 && cell < Cells && OpenAt[cell] != 0f && Owner[cell] == 0;
	/// <summary>Whether a cell has a shape on it that is not seat k's.</summary>
	public bool Theirs( int cell, int k ) => cell >= 0 && cell < Cells && Owner[cell] != 0 && Owner[cell] != k + 1;
	/// <summary>How ready seat k's stamp is, 0..1.</summary>
	public float Ready( int k, float now ) => clamp( (now - Hand[k].x) / Recharge, 0f, 1f );
	/// <summary>Whether seat k's action, pressed now, puts a shape down.</summary>
	public bool Takes( int k )
	{
		var party = Scene.First<Party>();
		if ( !Set || !party.IsValid() || party.Phase != Party.Play || Winner >= 0 ) return false;
		return party.Clock - Hand[k].x >= Recharge && Free( CellAt( new Vector2( party.At[k].x, party.At[k].z ) ) );
	}
	/// <summary>The seat within BreakReach of seat k whose swap a press of k's would break (-1: none).</summary>
	public int Breaks( int k )
	{
		var party = Scene.First<Party>();
		if ( !Set || !party.IsValid() ) return -1;
		int found = -1;
		float least = BreakReach;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || Swap[j].x < 0.5f || party.State[j] != Party.Alive ) continue;
			float far = length( new Vector2( party.At[j].x - party.At[k].x, party.At[j].z - party.At[k].z ) );
			if ( far < least ) { least = far; found = j; }
		}
		return found;
	}

	void Told( int what, Vector2 at, int seat, int cell, float much, int way, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, cell, much, way );
	}

	/// <summary>How many of seat s's shapes lie in a row from a cell one way, the cell not counted.</summary>
	int Run( int cell, int dx, int dz, int s )
	{
		int x = cell % N, z = cell / N, count = 0;
		for ( int i = 1; i < N; i++ )
		{
			int cx = x + dx * i, cz = z + dz * i;
			if ( cx < 0 || cz < 0 || cx >= N || cz >= N || Owner[cx + cz * N] != s + 1 ) break;
			count++;
		}
		return count;
	}

	/// <summary>The longest row seat s would have through a cell if its shape were on it.</summary>
	public int Would( int cell, int s )
	{
		int most = 0;
		for ( int way = 0; way < 4; way++ )
		{
			var go = Step( way );
			most = max( most, Run( cell, -go.x, -go.y, s ) + Run( cell, go.x, go.y, s ) + 1 );
		}
		return most;
	}

	/// <summary>Seat s's longest row counted afresh, after one of its shapes was taken.</summary>
	void Recount( int s, float now )
	{
		int most = 0, from = 0, runs = 0;
		for ( int c = 0; c < Cells; c++ )
		{
			if ( Owner[c] != s + 1 ) continue;
			for ( int way = 0; way < 4; way++ )
			{
				var go = Step( way );
				if ( Run( c, -go.x, -go.y, s ) > 0 ) continue;
				int row = Run( c, go.x, go.y, s ) + 1;
				if ( row > most ) { most = row; from = c; runs = way; }
			}
		}
		if ( most == Best[s] ) return;
		Best[s] = most;
		BestIs[s] = new Vector4( from, runs, now, 0f );
	}

	/// <summary>Seat s's shape goes down on a cell, empty or a rival's: the board opens round it, and its rows through the cell are counted.</summary>
	void Stamp( int s, int cell, float now )
	{
		var at = Centre( cell );
		int was = Owner[cell] - 1;
		Owner[cell] = s + 1; PutAt[cell] = now; Shapes++;
		Hand[s] = new Vector4( now, Hand[s].y, Hand[s].z + 1f, Hand[s].w );
		if ( was >= 0 )
		{
			Swaps++;
			Hand[was] = new Vector4( Hand[was].x, Hand[was].y, max( Hand[was].z - 1f, 0f ), Hand[was].w );
			Recount( was, now );
			Told( Swapped, at, s, cell, was + 1, 0, now );
		}
		else Told( Put, at, s, cell, Hand[s].z, 0, now );
		int x = cell % N, z = cell / N, opened = 0;
		for ( int dz = -Grows; dz <= Grows; dz++ )
			for ( int dx = -Grows; dx <= Grows; dx++ )
			{
				int cx = x + dx, cz = z + dz;
				if ( cx < 0 || cz < 0 || cx >= N || cz >= N || OpenAt[cx + cz * N] != 0f ) continue;
				OpenAt[cx + cz * N] = now + 0.05f * (abs( dx ) + abs( dz )); opened++;
			}
		Open += opened;
		if ( opened > 0 ) Told( Opened, at, s, cell, opened, 0, now );
		for ( int way = 0; way < 4; way++ )
		{
			var go = Step( way );
			int back = Run( cell, -go.x, -go.y, s ), ahead = Run( cell, go.x, go.y, s ), row = back + ahead + 1;
			if ( row <= Best[s] ) continue;
			Best[s] = row;
			BestIs[s] = new Vector4( (x - go.x * back) + (z - go.y * back) * N, way, now, 0f );
			if ( row >= Line && Winner < 0 ) { Winner = s; WonAt = now; Told( Won, at, s, cell, row, way, now ); }
			else if ( row >= 2 ) Told( Longer, at, s, cell, row, way, now );
		}
	}

	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Ended = false; Winner = -1; WonAt = 0f; EventNext = 0; Shapes = 0; Open = 0; Swaps = 0; Broke = 0;
		int reach = TestOpen > 0 ? TestOpen : 1;
		for ( int c = 0; c < Cells; c++ )
		{
			bool open = abs( c % N - Middle ) <= reach && abs( c / N - Middle ) <= reach;
			Owner[c] = 0; PutAt[c] = 0f; OpenAt[c] = open ? -1f : 0f;
			if ( open ) Open++;
		}
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		for ( int k = 0; k < Party.Max; k++ ) { Hand[k] = new Vector4( -100f, 0f, 0f, -100f ); Swap[k] = new Vector4( 0f, 0f, 0f, -100f ); Best[k] = 0; BestIs[k] = Vector4.Zero; Rank[k] = k; }
		for ( int i = 0; i < TestRow; i++ )
		{
			Stamp( 0, Middle + i + Middle * N, -50f );
			if ( i + 1 < TestRow ) Stamp( 1, Middle + i + (Middle + 1) * N, -50f );
		}
		for ( int k = 0; k < Party.Max; k++ ) Hand[k] = new Vector4( -100f, 0f, Hand[k].z, -100f );
		EventNext = 0;
	}

	/// <summary>Where each seat stands: the longest row first, of equals the one with more shapes down, then the one whose row was that long first.</summary>
	[Rolled]
	void Ranked( Party party )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k ) continue;
				bool level = Best[j] == Best[k] && Hand[j].z == Hand[k].z;
				if ( j == Winner || (k != Winner && (Best[j] > Best[k] || (Best[j] == Best[k] && Hand[j].z > Hand[k].z) || (level && (BestIs[j].z < BestIs[k].z || (BestIs[j].z == BestIs[k].z && j < k))))) ) ahead++;
			}
			Rank[k] = k < party.Players ? ahead : k;
		}
	}

	/// <summary>Every seat's action this frame: a press beside one who is swapping breaks the swap; a press on a free cell puts a shape down; the action held on a rival's shape takes it.</summary>
	[Rolled]
	void Acts( Party party, float dt, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			var hand = Hand[k]; var swap = Swap[k];
			bool held = party.Wish[k].z > 0.5f, pressed = held && hand.y < 0.5f;
			Hand[k] = new Vector4( hand.x, held ? 1f : 0f, hand.z, hand.w );
			bool able = party.State[k] == Party.Alive && party.Stunned[k] <= 0f && (Winner < 0 || TestStay);
			var at = new Vector2( party.At[k].x, party.At[k].z );
			int cell = CellAt( at ), taking = (int)swap.x - 1;
			if ( pressed && able )
			{
				int j = Breaks( k );
				if ( j >= 0 )
				{
					Told( Broken, new Vector2( party.At[j].x, party.At[j].z ), j, (int)Swap[j].x - 1, k, 0, now );
					Swap[j] = new Vector4( 0f, 0f, 0f, now );
					party.Stun( j, BreakStuns ); party.Jolt( party.Bot[j] == 0 || party.Bot[k] == 0 ? 0.5f : 0.25f );
					Broke++;
					continue;
				}
				if ( now - hand.x >= Recharge && Free( cell ) ) { Stamp( k, cell, now ); if ( party.Bot[k] == 0 ) party.Jolt( 0.3f ); continue; }
			}
			bool keeps = held && able && now - hand.x >= Recharge && Theirs( cell, k ) && (taking < 0 || taking == cell);
			if ( !keeps )
			{
				if ( taking >= 0 ) Swap[k] = new Vector4( 0f, 0f, 0f, swap.w );
				continue;
			}
			float along = taking < 0 ? clamp( TestSwap, 0f, 0.95f ) : swap.y + dt / SwapSeconds;
			bool wins = Would( cell, k ) >= Line;
			if ( taking < 0 ) Told( Swapping, Centre( cell ), k, cell, Owner[cell], wins ? 1 : 0, now );
			if ( along < 1f ) { Swap[k] = new Vector4( cell + 1, along, wins ? 1f : 0f, swap.w ); continue; }
			Swap[k] = new Vector4( 0f, 0f, 0f, swap.w );
			Stamp( k, cell, now );
			party.Jolt( 0.45f );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Tictac;
		bool coming = party.Floor == Party.Tictac - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool playing = party.Phase == Party.Play && !Ended;
		if ( party.Phase == Party.Play ) Elapsed = party.Since + TestElapsed;
		party.Bounds( new Vector4( 0f, 0f, Span - 1.2f, 0f ), Vector4.Zero );
		if ( playing ) Acts( party, dt, now );
		Ranked( party );
		bool over = Winner >= 0 && !TestStay && now - WonAt >= Savour, late = max( party.RoundSeconds - Elapsed, 0f ) < 0.12f;
		if ( !playing || !(over || late) ) return;
		Ended = true;
		for ( int k = 0; k < party.Players; k++ ) party.Placed( k, Rank[k] + 1 );
		party.Finish();
	}
}
