using static Sandbox.Gpu.Glsl;
public sealed class MeshNormalProbe : GpuComponent
{
	[Local] int Work = 1024;
	[Local] int Frames;
	[State] public uint Samples;
	[State] public uint Invalid;
	[State] public uint UnitErrorBits;
	[State] public uint AtlasErrorBits;
	[State] public uint CornerErrorBits;
	[State] public uint ScaleErrorBits;
	[State] public uint ParentErrorBits;
	[State] public uint AnalyticErrorBits;
	[State] public uint AnalyticChecks;
	[State] public uint PlateauErrorBits;
	[State] public uint PlateauScaleErrorBits;
	protected override void OnUpdate() { if ( Frames++ > 0 ) Work = 0; }
	[Kernel( Threads = 1024, Local = 128, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Check( uint id )
	{
		var q = new PlanetGeographyQuery(); q.Cached = true; q.DetailBlend = 1f; q.Radius = 1300f; q.HeightLimit = 130f;
		uint grid = (uint)PlanetGlobeTerrain.Grid;
		float step = exp2( -(float)(id % 8u) );
		var uv = (new Vector2( (id * 37u) % (grid - 1u), (id * 71u) % (grid - 1u) ) + 0.5f) / PlanetGlobeTerrain.Grid;
		var normal = PlanetMeshNormals.Lattice( q, uv, step );
		float unitError = abs( normal.Length - 1f );
		if ( !(normal.Length > 0.99f && normal.Length < 1.01f) || dot( normal, PlanetGlobeTerrain.Direction( uv ) ) <= 0f ) Atomic.Add( ref Invalid, 1u );
		Atomic.Max( ref UnitErrorBits, floatBitsToUint( unitError ) );
		var tiny = q; tiny.Radius = 2.25f; tiny.HeightLimit = 0.225f;
		Atomic.Max( ref ScaleErrorBits, floatBitsToUint( (normal - PlanetMeshNormals.Lattice( tiny, uv, step )).Length ) );
		// Common height much larger than a fine edge must not dominate its polygon area sum.
		var plateau = q; plateau.Plateau = true; plateau.HeightLimit = q.Radius * 0.25f;
		var plateauNormal = PlanetMeshNormals.Lattice( plateau, uv, step );
		Atomic.Max( ref PlateauErrorBits, floatBitsToUint( (plateauNormal - PlanetGlobeTerrain.Direction( uv )).Length ) );
		plateau.Radius = 2.25f; plateau.HeightLimit = plateau.Radius * 0.25f;
		Atomic.Max( ref PlateauScaleErrorBits, floatBitsToUint( (plateauNormal - PlanetMeshNormals.Lattice( plateau, uv, step )).Length ) );
		float t = ((id / 8u) % (grid - 1u) + 1u) / PlanetGlobeTerrain.Grid;
		uint edge = id / 8u % 4u;
		var a = edge == 0u ? new Vector2( 0f, t ) : edge == 1u ? new Vector2( 1f, t ) : edge == 2u ? new Vector2( t, 0f ) : new Vector2( t, 1f );
		var b = edge < 2u ? new Vector2( a.x, 1f - a.y ) : new Vector2( 1f - a.x, a.y );
		Atomic.Max( ref AtlasErrorBits, floatBitsToUint( (PlanetMeshNormals.Lattice( q, a, step ) - PlanetMeshNormals.Lattice( q, b, step )).Length ) );
		var corner = new Vector2( (id / 8u) % 2u, (id / 16u) % 2u );
		Atomic.Max( ref CornerErrorBits, floatBitsToUint( (PlanetMeshNormals.Lattice( q, corner, step ) - PlanetMeshNormals.Lattice( q, Vector2.Zero, step )).Length ) );
		var frame = new PlanetPatchFrame(); frame.Uv = new Vector2( PlanetGlobeTerrain.Grid * 0.5f ); frame.WithinRange = true; frame.Aligned = id % 2u == 0u;
		int level = (int)(id / 2u % (uint)PlanetTerrainPatch.LevelCount( frame )); step = PlanetTerrainPatch.LevelStep( frame, level );
		var point = frame.Uv + new Vector2( PlanetTerrainPatch.LevelCells( frame, level ) * 0.5f * step, ((int)(id % 15u) * 2 - 15) * step );
		var delta = new Vector2( 0f, step );
		var parentA = PlanetMeshNormals.Lattice( q, (point - delta) / PlanetGlobeTerrain.Grid, step * 2f );
		var parentB = PlanetMeshNormals.Lattice( q, (point + delta) / PlanetGlobeTerrain.Grid, step * 2f );
		var midpoint = PlanetMeshNormals.Stitched( frame, q, point / PlanetGlobeTerrain.Grid, level );
		float along = 0.37f;
		var fromFine = mix( parentA, midpoint, along * 2f ).Normal;
		var fromCoarse = mix( parentA, parentB, along ).Normal;
		Atomic.Max( ref ParentErrorBits, floatBitsToUint( (fromFine - fromCoarse).Length ) );
		// Smooth nonconstant analytic field. Test at coarse scales where geometry normals are used.
		if ( id % 8u < 4u )
		{
			var linear = q; linear.LinearField = true; linear.HeightLimit = q.Radius * 0.025f;
			var up = PlanetGlobeTerrain.Direction( uv ); var axis = new Vector3( 0.4f, -0.2f, 0.8f );
			var gradient = (axis - up * dot( axis, up )) * linear.HeightLimit / (q.Radius + linear.HeightLimit * dot( axis, up ));
			var expected = (up - gradient).Normal;
			var actual = PlanetMeshNormals.Lattice( linear, uv, exp2( -(float)(id % 8u) ) );
			Atomic.Max( ref AnalyticErrorBits, floatBitsToUint( (actual - expected).Length ) ); Atomic.Add( ref AnalyticChecks, 1u );
		}
		Atomic.Add( ref Samples, 1u );
	}
}
