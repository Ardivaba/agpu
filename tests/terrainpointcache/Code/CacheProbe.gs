using static Sandbox.Gpu.Glsl;
[Order( 120 )]
public sealed class CacheProbe : GpuComponent
{
	[Property] public Vector2 Focus { get; set; } = new Vector2( 37.61f, 87.72f );
	[Property] public bool ExpectCache { get; set; } = true;
	[Local] int Work = 4096;
	[State] public uint Samples;
	[State] public uint Missing;
	[State] public uint Invalid;
	[State] public uint PositionErrorBits;
	[State] public uint NormalErrorBits;
	[State] public uint SpanErrorBits;
	[State] public uint WeightErrorBits;
	[State] public uint DisabledAccepted;
	public PlanetFrame Frame()
	{
		var body = Scene.First<PlanetBody>();
		var up = PlanetGlobeTerrain.Direction( Focus / PlanetGlobeTerrain.Grid );
		var right = cross( up, abs( up.z ) < 0.9f ? new Vector3( 0f, 0f, 1f ) : new Vector3( 0f, 1f, 0f ) ).Normal;
		var frame = new PlanetFrame(); frame.OriginCenter = new Vector3( 0f, -body.Radius, 0f );
		frame.TangentRight = right; frame.TangentUp = up; frame.TangentForward = cross( right, up ).Normal;
		frame.PhysicalRadius = body.Radius; frame.ObserverBodyId = body.BodyId; frame.CurvatureRadius = 0f;
		return frame;
	}
	protected override void OnStart()
	{
		Camera.Set( Isl.ToSbox( new Vector3( 0f, 2f, 0f ) ), Rotation.Identity, 60f, 0.001f, 1e8f );
	}
	[Kernel( Threads = 4096, Local = 128, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Check( uint id )
	{
		if ( Time.Frame < 2 ) return;
		var cache = Scene.First<WorldTerrainPatchCache>(); var patch = Scene.First<PlanetTerrainPatch>();
		var body = Scene.First<PlanetBody>(); var globe = Scene.First<PlanetGlobeTerrain>();
		var query = Scene.First<PlanetGeography>().PrepareBodyQuery( body ); var patchFrame = patch.PreparedFrame();
		uint index = Random.Hash( id + (uint)Time.Frame * 65537u ) % (PlanetTerrainPatch.ChartCells * 6u);
		if ( !PlanetTerrainPatch.TriangleOwned( patchFrame, index ) ) return;
		var frame = Frame();
		frame.CurvatureRadius = id % 3u == 0u ? 0f : id % 3u == 1u ? body.Radius * 8f : body.Radius;
		var value = cache.Read( patch, frame, body, index );
		bool found = value.Valid;
		var world = value.World; var normal = value.Normal; float span = value.Span, nearWeight = value.NearWeight;
		if ( !ExpectCache ) { if ( found ) Atomic.Add( ref DisabledAccepted, 1u ); Atomic.Add( ref Samples, 1u ); return; }
		if ( !found ) { Atomic.Add( ref Missing, 1u ); return; }
		var expected = PlanetTerrainPatch.VertexPointIn( frame, patchFrame, query, globe, body, index );
		var uv = PlanetTerrainPatch.TriangleUv( patchFrame, index ); int level = PlanetTerrainPatch.VertexLevel( patchFrame, index );
		var expectedNormal = PlanetMeshNormals.Stitched( patchFrame, query, uv, level );
		float expectedSpan = PlanetTerrainPatch.NormalCellSpan( patchFrame, uv, level );
		float expectedWeight = PlanetMeshNormals.NearWeight( frame, body );
		Atomic.Max( ref PositionErrorBits, floatBitsToUint( (world - expected).Length / body.Radius ) );
		Atomic.Max( ref NormalErrorBits, floatBitsToUint( (normal - expectedNormal).Length ) );
		Atomic.Max( ref SpanErrorBits, floatBitsToUint( abs( span - expectedSpan ) ) );
		Atomic.Max( ref WeightErrorBits, floatBitsToUint( abs( nearWeight - expectedWeight ) ) );
		if ( world.x != world.x || world.y != world.y || world.z != world.z || normal.x != normal.x || normal.y != normal.y || normal.z != normal.z ) Atomic.Add( ref Invalid, 1u );
		Atomic.Add( ref Samples, 1u );
	}
}
