using static Sandbox.Gpu.Glsl;

/// <summary>Actual active 2048 cache: coarse, transition and fine endpoints share physical/render height.</summary>
[Order( 100 )]
public sealed class DetailCacheProbe : GpuComponent
{
	[Local] int Work;
	[Local] int Frames;
	[State] public uint Samples;
	[State] public uint Invalid;
	[State] public uint StageErrors;
	[State] public uint BakeErrors;
	[State] public uint TexelErrorBits;
	[State] public uint SharedHeightErrorBits;
	[State] public uint SharedHeightBoundErrors;
	[State] public uint BlendErrorBits;
	[State] public uint FineDifferenceBits;
	protected override void OnUpdate() { Frames++; Work = Frames == 1 || Frames == 9 || Frames == 17 ? 1024 : 0; }
	static float FilterBound( Texture map, int size, Vector3 direction, float height )
	{
		var grid = PlanetGlobeTerrain.Coordinates( direction ) * (size - 3f) + 1f;
		int x = (int)floor( grid.x ), y = (int)floor( grid.y );
		float a = map.Load( new Vector2Int( x, y ) ).r, b = map.Load( new Vector2Int( x + 1, y ) ).r;
		float c = map.Load( new Vector2Int( x, y + 1 ) ).r, d = map.Load( new Vector2Int( x + 1, y + 1 ) ).r;
		return (max( abs( b - a ), abs( d - c ) ) + max( abs( c - a ), abs( d - b ) )) / 16f + height * 0.000001f;
	}
	[Kernel( Threads = 1024, Local = 128, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Check( uint id )
	{
		var body = Scene.First<PlanetBody>(); var geography = Scene.First<PlanetGeography>(); var globe = body.GameObject.Get<PlanetGlobeTerrain>();
		var query = geography.PrepareBodyQuery( body );
		if ( id == 0u )
		{
			if ( !query.Cached || !query.RenderReady || !globe.Ready || PlanetGeography.Width != 2048 || PlanetGeography.Rows != 2048 ) Atomic.Add( ref Invalid, 1u );
			if ( geography.Bakes != 1 || globe.Bakes != 1 ) Atomic.Add( ref BakeErrors, 1u );
			if ( (Frames == 1 && query.DetailBlend != 0f) || (Frames == 9 && !(query.DetailBlend > 0f && query.DetailBlend < 1f)) || (Frames == 17 && query.DetailBlend != 1f) ) Atomic.Add( ref StageErrors, 1u );
		}
		var cell = new Vector2Int( (int)(id * 193u % 2046u) + 1, (int)(id * 677u % 2046u) + 1 );
		var direction = PlanetGlobeTerrain.Direction( (new Vector2( cell.x, cell.y ) - 1f) / (PlanetGeography.Width - 3f) );
		float raw = PlanetGeography.AuthoredField( body, direction ).x;
		float stored = geography.Map.Load( cell ).r;
		Atomic.Max( ref TexelErrorBits, floatBitsToUint( abs( stored - raw ) / body.SurfaceHeightLimit ) );
		var relative = direction * body.SafeRadius();
		var sampleDirection = relative.Normal;
		float coarse = globe.Sample( sampleDirection ).x;
		float fine = geography.Map.SampleLinear( (PlanetGlobeTerrain.Coordinates( sampleDirection ) * (PlanetGeography.Width - 3f) + 1.5f) / PlanetGeography.Width ).r;
		float expected = query.DetailBlend <= 0f ? coarse : query.DetailBlend >= 1f ? fine : mix( coarse, fine, query.DetailBlend );
		float rendered = PlanetGeography.SampleCachedRelative( body, relative ).x;
		float physical = PlanetGeography.SampleOn( body, relative ).x;
		Atomic.Max( ref BlendErrorBits, floatBitsToUint( abs( rendered - expected ) / body.SurfaceHeightLimit ) );
		float heightError = abs( physical - rendered );
		Atomic.Max( ref SharedHeightErrorBits, floatBitsToUint( heightError / body.SurfaceHeightLimit ) );
		float filterBound = mix( FilterBound( globe.Map, PlanetGlobeTerrain.Size, sampleDirection, body.SurfaceHeightLimit ),
			FilterBound( geography.Map, PlanetGeography.Width, sampleDirection, body.SurfaceHeightLimit ), query.DetailBlend );
		if ( !(heightError <= filterBound * 2f) ) Atomic.Add( ref SharedHeightBoundErrors, 1u );
		Atomic.Max( ref FineDifferenceBits, floatBitsToUint( abs( fine - coarse ) / body.SurfaceHeightLimit ) );
		if ( !(abs( stored ) <= body.SurfaceHeightLimit) ) Atomic.Add( ref Invalid, 1u );
		Atomic.Add( ref Samples, 1u );
	}
}
