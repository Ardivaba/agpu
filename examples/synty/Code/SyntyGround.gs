using static Sandbox.Gpu.Glsl;

/// <summary>
/// Where people can walk on one floor (a scene has one of these a floor: who walks takes the one at their height), baked from the scene's own geometry (tools/bake-nav.mjs writes Map): a grid of Cell-metre
/// cells, Along (x) by Across (z) of them from Origin (chart metres; y the floor's height). Ground says which cells are
/// ground, Middle where one is, Nearest the ground cell at or by a point. Way is the baked distance (metres along the
/// ground) from a cell to one of the scene's goals: somebody going there walks downhill.
///
/// The way to the walker is found as the scene runs, while somebody is after them (SyntyGuard.Seek 1; to where they
/// last saw the walker, SyntyGuard.Target): Steps is every cell's cost to that cell (5 a cell, 7 across a corner; no corner is cut), relaxed a few rows a tick, down
/// the grid and then back up it, over and over. Nothing is begun again when the walker moves: the costs follow them.
/// ToWalker is that in metres.
/// </summary>
[Title( "Synty ground" ), Category( "Synty" ), Icon( "grid_on" ), Order( 26 )]
public sealed class SyntyGround : GpuComponent
{
	public const int Along = 160, Across = 120, Cells = Along * Across;
	public const int Far = 60000;
	[Property] public DataTexture Map { get; set; } = "nav/ground.bin";
	[Property] public Vector3 Origin { get; set; }
	[Property] public float Cell { get; set; } = 0.25f;
	[Property] public int Rows { get; set; } = 60;

	[Buffer( Cells )] public int[] Ground;
	[Buffer( Cells )] public int[] Steps;
	[Local] public int Begun;
	[Local] public int Cursor;
	[Local] public int Downward;

	public Vector3 Middle( int cell ) => new Vector3( Origin.x + ((float)(cell % Along) + 0.5f) * Cell, Map.Load( cell % Along, cell / Along ).y, Origin.z + ((float)(cell / Along) + 0.5f) * Cell );
	public int CellAt( Vector3 p )
	{
		int u = (int)floor( (p.x - Origin.x) / Cell ), v = (int)floor( (p.z - Origin.z) / Cell );
		return u < 0 || v < 0 || u >= Along || v >= Across ? -1 : v * Along + u;
	}
	public int Nearest( Vector3 p )
	{
		int at = CellAt( p );
		if ( at >= 0 && Ground[at] != 0 ) return at;
		int u0 = clamp( (int)floor( (p.x - Origin.x) / Cell ), 0, Along - 1 ), v0 = clamp( (int)floor( (p.z - Origin.z) / Cell ), 0, Across - 1 );
		int best = -1, bestFar = Far;
		for ( int dv = -6; dv <= 6; dv++ )
			for ( int du = -6; du <= 6; du++ )
			{
				int u = u0 + du, v = v0 + dv;
				if ( u < 0 || v < 0 || u >= Along || v >= Across ) continue;
				int far = du * du + dv * dv;
				if ( far < bestFar && Ground[v * Along + u] != 0 ) { bestFar = far; best = v * Along + u; }
			}
		return best;
	}
	/// <summary>The cell beside this one a way (0..7: +x, -x, +z, -z, then the corners), or -1: off the grid, not ground, or round a corner.</summary>
	public int Beside( int cell, int way )
	{
		int du = way == 0 || way == 4 || way == 6 ? 1 : way == 1 || way == 5 || way == 7 ? -1 : 0;
		int dv = way == 2 || way == 4 || way == 5 ? 1 : way == 3 || way == 6 || way == 7 ? -1 : 0;
		int u = cell % Along + du, v = cell / Along + dv;
		if ( u < 0 || v < 0 || u >= Along || v >= Across || Ground[v * Along + u] == 0 ) return -1;
		if ( way > 3 && (Ground[cell + du] == 0 || Ground[cell + dv * Along] == 0) ) return -1;
		return v * Along + u;
	}
	public float Way( int goal, int cell )
	{
		var four = Map.Load( cell % Along, cell / Along + Across * (1 + goal / 4) );
		int k = goal % 4;
		return k == 0 ? four.x : k == 1 ? four.y : k == 2 ? four.z : four.w;
	}
	public float ToWalker( int cell ) => Steps[cell] >= Far ? 1e6f : (float)Steps[cell] * Cell * 0.2f;

	protected override void OnFixedUpdate()
	{
		if ( Begun == 0 )
		{
			Begun = 1;
			for ( int c = 0; c < Cells; c++ ) { Ground[c] = Map.Load( c % Along, c / Along ).x > 0.5f ? 1 : 0; Steps[c] = Far; }
			return;
		}
		bool wanted = false;
		// to where whoever is after the walker last saw them
		var known = new Vector3( 0f, 0f, 0f );
		foreach ( var guard in Scene.All<SyntyGuard>() ) if ( guard.Seek == 1 && abs( guard.Target.y - Origin.y ) < 1.5f ) { wanted = true; known = guard.Target; }
		if ( !wanted ) return;
		int source = Nearest( known );
		int count = Rows * Along;
		for ( int k = 0; k < count; k++ )
		{
			int c = Downward != 0 ? Cells - 1 - Cursor : Cursor;
			Cursor++;
			if ( Cursor >= Cells ) { Cursor = 0; Downward = 1 - Downward; }
			if ( Ground[c] == 0 ) continue;
			if ( c == source ) { Steps[c] = 0; continue; }
			int u = c % Along, v = c / Along;
			int best = Far;
			bool east = u < Along - 1, west = u > 0, south = v < Across - 1, north = v > 0;
			int e = east ? Steps[c + 1] : Far, w = west ? Steps[c - 1] : Far, s = south ? Steps[c + Along] : Far, n = north ? Steps[c - Along] : Far;
			best = min( min( e, w ), min( s, n ) ) + 5;
			if ( e < Far && s < Far ) best = min( best, Steps[c + Along + 1] + 7 );
			if ( w < Far && s < Far ) best = min( best, Steps[c + Along - 1] + 7 );
			if ( e < Far && n < Far ) best = min( best, Steps[c - Along + 1] + 7 );
			if ( w < Far && n < Far ) best = min( best, Steps[c - Along - 1] + 7 );
			Steps[c] = min( best, Far );
		}
	}
}
