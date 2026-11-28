using static Sandbox.Gpu.Glsl;

/// <summary>Actual clipmap ownership, body-fixed samples and parent-edge geometry.</summary>
public sealed class PatchProbe : GpuComponent
{
	[Property] public float CameraAltitude { get; set; } = 2f;
	[Property] public bool ExpectedWithin { get; set; } = true;
	[Local] int Work = 4096;
	[Local] int Frames;
	[State] public uint Samples;
	[State] public uint OwnedSamples;
	[State] public uint FrameErrors;
	[State] public uint CoverageErrors;
	[State] public uint PrimitiveErrors;
	[State] public uint Invalid;
	[State] public uint ParentEdgeChecks;
	[State] public uint ParentOverlapErrors;
	[State] public uint FrameLayoutErrors;
	[State] public uint ParentEdgeErrorBits;
	[State] public uint PositionErrorBits;
	[State] public uint CanonicalErrorBits;
	[State] public uint OriginErrorBits;
	protected override void OnUpdate()
	{
		if ( Frames++ > 0 ) Work = 0;
		Camera.Set( Isl.ToSbox( new Vector3( 0f, CameraAltitude, 0f ) ), Rotation.Identity, 60f, 0.001f, 1e8f );
		var frame = Frame( Scene.First<PlanetBody>().SafeRadius(), 0f );
		var prepared = PlanetTerrainPatch.FrameIn( frame );
		if ( prepared.WithinRange != ExpectedWithin ) FrameErrors++;
		if ( Scene.First<PlanetBody>().HasSurface && prepared.Aligned == Scene.First<PlanetBody>().AuthoredLand ) FrameLayoutErrors++;
	}
	static PlanetFrame Frame( float radius, float curvature )
	{
		var frame = new PlanetFrame();
		frame.OriginCenter = new Vector3( 0f, -radius, 0f );
		frame.TangentRight = new Vector3( 1f, 0f, 0f ); frame.TangentUp = new Vector3( 0f, 1f, 0f ); frame.TangentForward = new Vector3( 0f, 0f, 1f );
		frame.PhysicalRadius = radius; frame.CurvatureRadius = curvature;
		return frame;
	}
	static Vector2 Centre( uint id )
	{
		uint which = id % 10u;
		if ( which == 0u ) return new Vector2( 62.12f, 61.91f );
		if ( which == 1u ) return new Vector2( 0.2f, 61.91f );
		if ( which == 2u ) return new Vector2( 123.8f, 61.91f );
		if ( which == 3u ) return new Vector2( 61.91f, 0.2f );
		if ( which == 4u ) return new Vector2( 61.91f, 123.8f );
		if ( which == 5u ) return new Vector2( 0.2f, 0.2f );
		if ( which == 6u ) return new Vector2( 123.8f, 0.2f );
		if ( which == 7u ) return new Vector2( 0.2f, 123.8f );
		if ( which == 8u ) return new Vector2( 123.8f, 123.8f );
		return new Vector2( 31.32f, 91.2f );
	}
	static int OwnerCount( PlanetPatchFrame patch, Vector2 point, out uint first )
	{
		int count = 0; first = 0u;
		for ( int chart = 0; chart < PlanetTerrainPatch.Charts; chart++ )
		for ( int level = 0; level < PlanetTerrainPatch.LevelCount( patch ); level++ )
		{
			int cells = PlanetTerrainPatch.LevelCells( patch, level );
			var cell = floor( (point - PlanetTerrainPatch.LevelCenter( patch, level, chart )) / PlanetTerrainPatch.LevelStep( patch, level ) + cells * 0.5f );
			if ( min( cell.x, cell.y ) < 0f || max( cell.x, cell.y ) >= cells ) continue;
			uint index = PlanetTerrainPatch.CellIndex( patch, chart, level, cell );
			if ( PlanetTerrainPatch.TriangleOwned( patch, index ) ) { count++; first = index; }
		}
		return count;
	}
	void ParentEdge( PlanetBody body, PlanetFrame frame, PlanetGlobeTerrain globe, uint id )
	{
		var patch = new PlanetPatchFrame(); patch.Uv = Centre( id / 112u ) * (PlanetGlobeTerrain.Grid / 124f); patch.WithinRange = true; patch.Aligned = !body.AuthoredLand;
		int levels = PlanetTerrainPatch.LevelCount( patch );
		int level = (int)(id % (uint)levels), chart = (int)(id / (uint)levels % 4u);
		float step = PlanetTerrainPatch.LevelStep( patch, level );
		var centre = PlanetTerrainPatch.LevelCenter( patch, level, chart );
		int edge = (int)(id / ((uint)levels * 4u) % 4u), half = PlanetTerrainPatch.LevelCells( patch, level ) / 2;
		float along = ((int)(id / ((uint)levels * 16u) % (uint)half) * 2f - half + 1f) * step;
		var point = centre + (edge < 2 ? new Vector2( edge == 0 ? -half * step : half * step, along ) : new Vector2( along, edge == 2 ? -half * step : half * step ));
		if ( min( point.x, point.y ) < 0f || max( point.x, point.y ) > PlanetGlobeTerrain.Grid ) return;
		// Atlas representatives overlap. Only test edges of their owned union, rather
		// than a representative edge hidden inside another chart's same-level window.
		var across = edge < 2 ? new Vector2( step * 0.25f, 0f ) : new Vector2( 0f, step * 0.25f );
		if ( PlanetTerrainPatch.CoversLevel( patch, point - across, level ) == PlanetTerrainPatch.CoversLevel( patch, point + across, level ) ) return;
		var uv = point / PlanetGlobeTerrain.Grid; point = uv * PlanetGlobeTerrain.Grid;
		var delta = edge < 2 ? new Vector2( 0f, step ) : new Vector2( step, 0f );
		var expected = (globe.VertexPointIn( body, frame, (point - delta) / PlanetGlobeTerrain.Grid, true ) + globe.VertexPointIn( body, frame, (point + delta) / PlanetGlobeTerrain.Grid, true )) * 0.5f;
		var actual = PlanetTerrainPatch.StitchPointIn( frame, patch, globe, body, uv, level );
		Atomic.Max( ref ParentEdgeErrorBits, floatBitsToUint( (actual - expected).Length / body.SafeRadius() ) );
		// The parent endpoints must themselves be unmorphed where the child joins them.
		if ( level + 1 < levels && (PlanetTerrainPatch.ParentWeight( patch, point - delta, level + 1 ) > 0f || PlanetTerrainPatch.ParentWeight( patch, point + delta, level + 1 ) > 0f) ) Atomic.Add( ref ParentOverlapErrors, 1u );
		Atomic.Add( ref ParentEdgeChecks, 1u );
	}
	[Kernel( Threads = 4096, Local = 128, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Check( uint id )
	{
		var body = Scene.First<PlanetBody>(); var query = Scene.First<PlanetGeography>().PrepareQuery();
		if ( !body.HasSurface || !query.RenderReady ) return;
		float radius = body.SafeRadius();
		float curvature = id % 4u == 0u ? 0f : id % 4u == 1u ? radius * 8f : id % 4u == 2u ? radius : 1e8f;
		var frame = Frame( radius, curvature );
		var globe = Scene.First<PlanetGlobeTerrain>();
		ParentEdge( body, frame, globe, id );
		var patch = new PlanetPatchFrame(); patch.Uv = Centre( id ) * (PlanetGlobeTerrain.Grid / 124f); patch.WithinRange = true; patch.Aligned = !body.AuthoredLand;
		var point = new Vector2( Random.Float( id + 1u ), Random.Float( id + 171u ) ) * PlanetGlobeTerrain.Grid;
		if ( id % 2u == 0u ) point = clamp( patch.Uv + (point / PlanetGlobeTerrain.Grid - 0.5f) * 31f, new Vector2( 0.0001f ), new Vector2( PlanetGlobeTerrain.Grid - 0.0001f ) );
		uint index; int owners = OwnerCount( patch, point, out index );
		int coarse = PlanetTerrainPatch.ContainsGlobeUv( patch, point / PlanetGlobeTerrain.Grid ) ? 0 : 1;
		if ( owners + coarse != 1 ) Atomic.Add( ref CoverageErrors, 1u );
		if ( owners > 0 )
		{
			if ( !PlanetTerrainPatch.TriangleOwned( patch, index + 1u ) || !PlanetTerrainPatch.TriangleOwned( patch, index + 5u ) ) Atomic.Add( ref PrimitiveErrors, 1u );
			index += id % 6u;
			var uv = PlanetTerrainPatch.TriangleUv( patch, index );
			if ( PlanetGlobeTerrain.TriangleVisibleIn( frame, uv, uv, uv ) )
			{
				var actual = PlanetTerrainPatch.VertexPointIn( frame, patch, query, globe, body, index );
				var direct = globe.VertexPointIn( body, frame, uv, true );
				int level = PlanetTerrainPatch.VertexLevel( patch, index );
				float step = PlanetTerrainPatch.LevelStep( patch, level );
				var grid = uv * PlanetGlobeTerrain.Grid;
				var parity = mod( floor( grid / step + 0.5f ), new Vector2( 2f ) );
				var target = direct;
				if ( parity.x > 0f || parity.y > 0f )
				{
					// Enumerate all three parent-midpoint possibilities independently of the production choice.
					float weight = PlanetTerrainPatch.ParentWeight( patch, grid, level ), error = 1e30f;
					for ( int axis = 0; axis < 3; axis++ )
					{
						var delta = axis == 0 ? new Vector2( step, 0f ) : axis == 1 ? new Vector2( 0f, step ) : new Vector2( step, -step );
						var parent = (globe.VertexPointIn( body, frame, (grid - delta) / PlanetGlobeTerrain.Grid, true ) + globe.VertexPointIn( body, frame, (grid + delta) / PlanetGlobeTerrain.Grid, true )) * 0.5f;
						var candidate = weight >= 1f ? parent : weight <= 0f ? direct : mix( direct, parent, weight );
						error = min( error, (actual - candidate).Length );
					}
					Atomic.Max( ref PositionErrorBits, floatBitsToUint( error / radius ) );
				}
				else Atomic.Max( ref PositionErrorBits, floatBitsToUint( (actual - direct).Length / radius ) );
				var direction = PlanetGlobeTerrain.Direction( uv );
				var expected = direction * (radius + PlanetGeography.SampleCachedDirection( body, direction ).x);
				Atomic.Max( ref CanonicalErrorBits, floatBitsToUint( (PlanetSpace.WorldToBodyRelativeIn( frame, direct ) - expected).Length / radius ) );
				var shifted = frame; shifted.OriginCenter = new Vector3( 4800000f, -2400000f, -6400000f );
				Atomic.Max( ref OriginErrorBits, floatBitsToUint( (PlanetTerrainPatch.VertexPointIn( shifted, patch, query, globe, body, index ) - actual).Length / radius ) );
				if ( actual.x != actual.x || actual.y != actual.y || actual.z != actual.z ) Atomic.Add( ref Invalid, 1u );
				Atomic.Add( ref OwnedSamples, 1u );
			}
		}
		Atomic.Add( ref Samples, 1u );
	}
}
