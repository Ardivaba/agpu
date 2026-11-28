using static Sandbox.Gpu.Glsl;

/// <summary>Measures the actual baked geography. It never writes geography or controller state.</summary>
[Order( 50 )]
public sealed class GeographyProbe : GpuComponent
{
	const int SampleWidth = 2048, SampleRows = 1024, LocalSize = 128;
	[Local] public int WorkCount;
	[State] public int Ticks;
	[State] public uint Samples;
	[State] public uint Land;
	[State] public uint Invalid;
	[State] public uint MaxHeightBits;
	[State] public uint MaxDepthBits;
	[State] public uint ProtectedErrorBits;
	[State] public int ProtectedSamples;
	[State] public int ObservedBakes;
	[State] public bool ObservedReady;
	[State] public float ObservedSlope;
	[State] public float RawSlope;
	[State] public float BeforeBakeHeight;
	[State] public float BeforeBakeExpected;
	[State] public bool BeforeBakeReady;
	[State] public float SeamError;
	[State] public float PoleRowError;
	[State] public float SouthPoleError;
	[State] public float OutsideHeight;
	[State, Size( 128 )] public Vector4[] RawTexels;
	[State, Size( 128 )] public Vector4[] FilteredSamples;
	[State, Size( 128 )] public Vector4[] AnalyticSamples;
	[Shared( 128 )] uint[] LandLanes;
	[Shared( 128 )] uint[] InvalidLanes;
	[Shared( 128 )] uint[] HeightLanes;
	[Shared( 128 )] uint[] DepthLanes;
	[Shared( 128 )] uint[] ProtectedLanes;

	protected override void OnFixedUpdate()
	{
		var geography = Scene.First<PlanetGeography>();
		WorkCount = 0;
		if ( Ticks == 0 )
		{
			var p = new Vector2( 340f, -2200f );
			BeforeBakeReady = geography.Ready;
			BeforeBakeHeight = geography.HeightAt( p );
			BeforeBakeExpected = PlanetGeography.Field( PlanetGeography.Direction( p ), geography.SeaThreshold ).x;
		}
		Ticks++;
		if ( !geography.Ready ) return;
		ObservedReady = geography.Ready;
		ObservedBakes = geography.Bakes;
		ObservedSlope = geography.MaxSlope();
		RawSlope = uintBitsToFloat( geography.SlopeBits );
		if ( Samples != 0u ) return;
		WorkCount = SampleWidth * SampleRows;
		float south = geography.HeightAt( new Vector2( geography.GroundRadius * 3.14159265f, 0f ) );
		OutsideHeight = geography.HeightAt( new Vector2( geography.GroundRadius * 3.14159265f + 1f, 0f ) );
		for ( int i = 0; i < 128; i++ )
		{
			float v = ((i / 127f) * (PlanetGeography.Rows - 1) + 0.5f) / PlanetGeography.Rows;
			float left = geography.Map.SampleLinear( new Vector2( 0f, v ) ).r;
			float right = geography.Map.SampleLinear( new Vector2( 1f, v ) ).r;
			SeamError = max( SeamError, abs( left - right ) );
			for ( int pole = 0; pole < 2; pole++ )
			{
				int row = pole * (PlanetGeography.Rows - 1);
				float first = geography.Map.Load( new Vector2Int( 0, row ) ).r;
				float actual = geography.Map.Load( new Vector2Int( i * 8, row ) ).r;
				PoleRowError = max( PoleRowError, abs( actual - first ) );
			}
			float angle = i * 2.399963f;
			var rim = new Vector2( cos( angle ), sin( angle ) ) * (geography.GroundRadius * 3.14159265f);
			SouthPoleError = max( SouthPoleError, abs( geography.HeightAt( rim ) - south ) );
		}
	}

	[Kernel( Threads = SampleWidth * SampleRows, Local = LocalSize, Count = nameof( WorkCount ) )]
	void Measure( uint id )
	{
		var geography = Scene.First<PlanetGeography>();
		int x = (int)(id % SampleWidth), y = (int)(id / SampleWidth), lane = (int)(id % LocalSize);
		float vertical = (y + 0.5f) / SampleRows * 2f - 1f;
		float horizontal = sqrt( max( 1f - vertical * vertical, 0f ) );
		float longitude = ((x + 0.5f) / SampleWidth - 0.5f) * 6.2831853f;
		float distance = acos( clamp( vertical, -1f, 1f ) ) * geography.GroundRadius;
		var chart = new Vector2( cos( longitude ), sin( longitude ) ) * distance;
		float height = geography.HeightAt( chart );
		LandLanes[lane] = height > 0f ? 1u : 0u;
		InvalidLanes[lane] = height >= -40.001f && height <= PlanetGeography.MaximumHeight + 0.001f ? 0u : 1u;
		HeightLanes[lane] = floatBitsToUint( max( height, 0f ) );
		DepthLanes[lane] = floatBitsToUint( max( -height, 0f ) );
		float protectedError = 0f;
		if ( id < 2048u )
		{
			float angle = id * 2.399963f, radius = sqrt( id / 2047f ) * 280f;
			var home = new Vector2( cos( angle ), sin( angle ) ) * radius;
			// Stay within the exact branch despite FP32 construction of the boundary point.
			if ( home.Length > 280f ) home *= 279.999f / home.Length;
			protectedError = abs( geography.HeightAt( home ) - Isl.Height( home ) );
			Atomic.Add( ref ProtectedSamples, 1 );
		}
		ProtectedLanes[lane] = floatBitsToUint( protectedError );
		if ( id < 128u )
		{
			int tx = (int)((id * 173u + 17u) % PlanetGeography.Width);
			int ty = (int)((id * 97u + 13u) % PlanetGeography.Rows);
			var texel = geography.Map.Load( new Vector2Int( tx, ty ) );
			RawTexels[(int)id] = new Vector4( tx, ty, texel.r, texel.g );
			float angle = id * 2.399963f, radius = id / 127f * geography.GroundRadius * 3.14159265f;
			var point = new Vector2( cos( angle ), sin( angle ) ) * radius;
			if ( id == 0u ) point = new Vector2( 340f, -2200f );
			var value = geography.SampleChart( point );
			FilteredSamples[(int)id] = new Vector4( point.x, point.y, value.x, value.y );
			var direction = PlanetGeography.Direction( point );
			AnalyticSamples[(int)id] = new Vector4( direction, PlanetGeography.Field( direction, geography.SeaThreshold ).x );
		}
		Kernel.Barrier();
		if ( lane == 0 )
		{
			uint land = 0u, invalid = 0u, highest = 0u, deepest = 0u, error = 0u;
			for ( int i = 0; i < LocalSize; i++ )
			{
				land += LandLanes[i]; invalid += InvalidLanes[i];
				highest = Math.Max( highest, HeightLanes[i] ); deepest = Math.Max( deepest, DepthLanes[i] );
				error = Math.Max( error, ProtectedLanes[i] );
			}
			Atomic.Add( ref Samples, (uint)LocalSize ); Atomic.Add( ref Land, land ); Atomic.Add( ref Invalid, invalid );
			Atomic.Max( ref MaxHeightBits, highest ); Atomic.Max( ref MaxDepthBits, deepest );
			Atomic.Max( ref ProtectedErrorBits, error );
		}
	}
}
