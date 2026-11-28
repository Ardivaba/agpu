using static Sandbox.Gpu.Glsl;

/// <summary>Actual geology/cache/raster contracts, with independent cache interpolation and geometric normal oracles.</summary>
[Order( 100 )]
public sealed class RockProbe : GpuComponent
{
	[Property] public Vector3 EuropaCenter { get; set; }
	[Property] public Vector3 TitanCenter { get; set; }
	[Property] public Vector3 NeptuneCenter { get; set; }
	[Local] int Work = 4096;
	[Local] int Frames;
	[State] public uint Samples;
	[State] public uint Invalid;
	[State] public uint OwnershipErrors;
	[State] public uint SteepSamples;
	[State] public uint PositiveHeightBits;
	[State] public uint DepthBits;
	[State] public uint StyleDifferenceBits;
	[State] public uint CacheErrorBits;
	[State] public uint FilterBoundErrors;
	[State] public uint NormalErrorBits;
	[State] public uint SurfaceErrorBits;
	[State] public uint SurfaceBoundErrors;
	[State] public uint TriangleErrorBits;
	[State] public uint TriangleBoundBits;
	[State] public uint TriangleRatioBits;
	[State] public uint TriangleBoundErrors;
	[State] public uint TriangleSamples;
	[State] public uint RenderParityErrorBits;
	[State] public uint HomeErrorBits;
	[State] public uint OriginErrorBits;
	[State] public uint ProjectionOracleErrorBits;
	[State] public uint RelativeRoundtripErrorBits;
	[State] public uint MotionErrorBits;
	[State] public uint PrecisionHeightErrorBits;
	[State] public uint PrecisionHeightBoundErrors;
	protected override void OnUpdate() { if ( Frames > 0 ) Work = 0; Frames++; }
	static PlanetFrame Frame( float radius, float curvature )
	{
		var frame = new PlanetFrame(); frame.OriginCenter = new Vector3( 0f, -radius, 0f );
		frame.TangentRight = new Vector3( 1f, 0f, 0f ); frame.TangentUp = new Vector3( 0f, 1f, 0f ); frame.TangentForward = new Vector3( 0f, 0f, 1f );
		frame.PhysicalRadius = radius; frame.CurvatureRadius = curvature; return frame;
	}
	static float Cell( PlanetBody body, int x, int y ) => PlanetGeography.AuthoredField( body, PlanetGlobeTerrain.Direction( (new Vector2( x, y ) - 1f) / (PlanetGlobeTerrain.Size - 3f) ) ).x;
	static Vector3 Surface( PlanetGlobeTerrain cache, Vector3 direction, float radius ) => direction * (radius + cache.Sample( direction ).x);
	static float AngularDistance( Vector3 a, Vector3 b ) => 2f * asin( min( (a - b).Length * 0.5f, 1f ) );
	// Independent direct sphere/plane oracle, without the production projection helpers or any solar centre.
	static Vector3 OraclePoint( Vector3 chart, float radius )
	{
		if ( radius <= 0f ) return chart;
		float distance = length( new Vector2( chart.x, chart.z ) ), angle = distance / radius;
		float horizontal = distance > 0f ? sin( angle ) * (radius + chart.y) / distance : 1f;
		float halfSine = sin( angle * 0.5f );
		return new Vector3( chart.x * horizontal, chart.y * cos( angle ) - 2f * radius * halfSine * halfSine, chart.z * horizontal );
	}
	[Kernel( Threads = 4096, Local = 128, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Check( uint id )
	{
		var body = Scene.First<PlanetBody>(); var cache = body.GameObject.Get<PlanetGlobeTerrain>();
		float radius = body.Radius, height = body.SurfaceHeightLimit;
		var up = normalize( new Vector3( Random.Float( id * 3u ), Random.Float( id * 3u + 1u ), Random.Float( id * 3u + 2u ) ) * 2f - 1f );
		if ( id == 0u ) up = new Vector3( 0f, 1f, 0f ); if ( id == 1u ) up = new Vector3( 0f, -1f, 0f );
		var raw = PlanetGeography.AuthoredField( body, up );
		if ( !(abs( raw.x ) <= height) || !(raw.y >= 0f && raw.y <= 1f) || !cache.Ready ) Atomic.Add( ref Invalid, 1u );
		Atomic.Max( ref PositiveHeightBits, floatBitsToUint( max( raw.x, 0f ) ) ); Atomic.Max( ref DepthBits, floatBitsToUint( max( -raw.x, 0f ) ) );
		if ( body.Kind != 0 )
		{
			var other = PlanetGeology.Field( up, body.Seed, body.Kind, body.MaterialStyle == 3 ? 2 : 3, height );
			Atomic.Max( ref StyleDifferenceBits, floatBitsToUint( abs( raw.x - other.x ) / height ) );
		}
		// Reconstruct the four baked samples independently of the texture sampler.
		var grid = PlanetGlobeTerrain.Coordinates( up ) * (PlanetGlobeTerrain.Size - 3f) + 1f;
		int x = (int)floor( grid.x ), y = (int)floor( grid.y );
		float aa = Cell( body, x, y ), ab = Cell( body, x + 1, y ), ac = Cell( body, x, y + 1 ), ad = Cell( body, x + 1, y + 1 );
		float oracle = mix( mix( aa, ab, fract( grid.x ) ), mix( ac, ad, fract( grid.x ) ), fract( grid.y ) );
		var field = cache.Sample( up );
		float filterError = abs( field.x - oracle );
		Atomic.Max( ref CacheErrorBits, floatBitsToUint( filterError / height ) );
		// Vulkan Core guarantees at least four fractional filter bits. Bound one full weight step
		// using this cell's two bilinear partial derivatives, rather than assuming exact interpolation.
		float filterBound = (max( abs( ab - aa ), abs( ad - ac ) ) + max( abs( ac - aa ), abs( ad - ab ) )) / 16f + height * 0.00001f;
		if ( !(filterError <= filterBound) ) Atomic.Add( ref FilterBoundErrors, 1u );
		float globalFilterBound = cache.MaxSlope() * radius * 1.4143f / ((PlanetGlobeTerrain.Size - 3f) * 16f) + height * 0.00001f;
		var right = normalize( cross( up, abs( up.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f ) ) );
		var forward = cross( right, up ); float e = 1f / (PlanetGlobeTerrain.Size - 3f);
		var a = Surface( cache, normalize( up + right * e ), radius ) - Surface( cache, normalize( up - right * e ), radius );
		var b = Surface( cache, normalize( up + forward * e ), radius ) - Surface( cache, normalize( up - forward * e ), radius );
		var geometric = normalize( cross( b, a ) ); var normal = cache.Normal( up, radius );
		Atomic.Max( ref NormalErrorBits, floatBitsToUint( (normal - geometric).Length ) );
		if ( !(normal.Length > 0.999f && normal.Length < 1.001f) || !(dot( normal, up ) > 0f) ) Atomic.Add( ref Invalid, 1u );
		if ( dot( normal, up ) < 0.990268f ) Atomic.Add( ref SteepSamples, 1u ); // More than eight degrees.
		float pixel = 0.001f, boundary = radius + height + height / (pixel * 0.25f);
		if ( !PlanetRockSurface.ResolvedRelief( radius, height, radius, pixel ) || !PlanetRockSurface.ResolvedRelief( radius, height, boundary * 0.99f, pixel )
			|| PlanetRockSurface.ResolvedRelief( radius, height, boundary * 1.01f, pixel ) || PlanetRockSurface.ResolvedRelief( radius, 0f, radius, pixel ) ) Atomic.Add( ref OwnershipErrors, 1u );
		var query = new PlanetGeographyQuery(); query.Owner = Scene.First<PlanetGeography>(); query.Surface = cache; query.RenderReady = true;
		query.Radius = radius; query.Seed = body.Seed; query.Kind = body.Kind; query.Style = body.MaterialStyle; query.HeightLimit = height; query.AuthoredLand = body.AuthoredLand;
		var chart = new Vector2( (Random.Float( id + 991u ) - 0.5f) * radius * 3f, (Random.Float( id + 227u ) - 0.5f) * radius * 3f );
		float physical = PlanetGeography.HeightAtIn( query, chart ), rendered = PlanetGeography.HeightCachedAtIn( query, chart );
		Atomic.Max( ref RenderParityErrorBits, floatBitsToUint( abs( physical - rendered ) / height ) );
		if ( body.AuthoredLand )
		{
			var home = new Vector2( (Random.Float( id + 45u ) - 0.5f) * 300f, (Random.Float( id + 81u ) - 0.5f) * 300f );
			Atomic.Max( ref HomeErrorBits, floatBitsToUint( abs( PlanetGeography.HeightCachedAtIn( query, home ) - Isl.Height( home ) ) ) );
		}
		float curvature = id % 3u == 0u ? 0f : id % 3u == 1u ? radius * 8f : radius;
		var frame = Frame( radius, curvature );
		// Actual body-fixed globe vertices, independent of the observer frame. The separate
		// terrainpatch/terrainmotion fixtures own clipmap boundaries and moving-ground checks.
		uint index = (id * 193u % (PlanetGlobeTerrain.Grid * PlanetGlobeTerrain.Grid * 2u)) * 3u;
		var ua = PlanetGlobeTerrain.TriangleUv( index );
		var ub = PlanetGlobeTerrain.TriangleUv( index + 1u );
		var uc = PlanetGlobeTerrain.TriangleUv( index + 2u );
		if ( PlanetGlobeTerrain.TriangleVisibleIn( frame, ua, ub, uc ) )
		{
			var point = cache.VertexPointIn( body, frame, ua, true );
			float surfaceError = abs( PlanetTerrain.SurfaceDistanceAt( frame, query, point ) );
			Atomic.Max( ref SurfaceErrorBits, floatBitsToUint( surfaceError / radius ) );
			if ( !(surfaceError <= globalFilterBound * 2f + cache.MaxSlope() * radius * 0.000004f + radius * 0.000002f) ) Atomic.Add( ref SurfaceBoundErrors, 1u );
			var pa = point;
			var pb = cache.VertexPointIn( body, frame, ub, true );
			var pc = cache.VertexPointIn( body, frame, uc, true );
			var middle = (pa + pb + pc) / 3f;
			float triangleError = abs( PlanetTerrain.SurfaceDistanceAt( frame, query, middle ) );
			Atomic.Max( ref TriangleErrorBits, floatBitsToUint( triangleError / radius ) );
			var ca = PlanetSpace.ToLocalIn( frame, pa ); var cb = PlanetSpace.ToLocalIn( frame, pb ); var cc = PlanetSpace.ToLocalIn( frame, pc );
			var cm = PlanetSpace.ToLocalIn( frame, middle );
			var dm = PlanetGeography.DirectionAt( new Vector2( cm.x, cm.z ), radius );
			float angle = (AngularDistance( dm, PlanetGeography.DirectionAt( new Vector2( ca.x, ca.z ), radius ) )
				+ AngularDistance( dm, PlanetGeography.DirectionAt( new Vector2( cb.x, cb.z ), radius ) )
				+ AngularDistance( dm, PlanetGeography.DirectionAt( new Vector2( cc.x, cc.z ), radius ) )) / 3f;
			// |h(m)-mean(h(v))| <= LipschitzSlope * mean(geodesic distance).
			// Add the projection's actual sagitta plus the independently checked vertex/filter allowances.
			float sagitta = abs( cm.y - (ca.y + cb.y + cc.y) / 3f );
			float bound = sagitta + cache.MaxSlope() * radius * angle + radius * 0.00002f + globalFilterBound * 2f;
			Atomic.Max( ref TriangleBoundBits, floatBitsToUint( bound / radius ) );
			Atomic.Max( ref TriangleRatioBits, floatBitsToUint( triangleError / bound ) );
			if ( !(triangleError <= bound) ) Atomic.Add( ref TriangleBoundErrors, 1u );
			Atomic.Add( ref TriangleSamples, 1u );
			}
		// A distant solar centre must never enter these active-body render calculations.
		var closeFrame = Frame( radius, curvature );
		closeFrame.TangentRight = new Vector3( 0.8f, -0.6f, 0f ); closeFrame.TangentUp = new Vector3( 0.6f, 0.8f, 0f );
		var distantFrame = closeFrame;
		distantFrame.OriginCenter = id % 5u == 0u ? EuropaCenter : id % 5u == 1u ? TitanCenter : id % 5u == 2u ? NeptuneCenter
			: id % 5u == 3u ? new Vector3( 8000000f, -8000000f, 8000000f ) : new Vector3( -8000000f, 8000000f, -8000000f );
		var observerChart = new Vector3( (Random.Float( id + 187u ) - 0.5f) * radius * 0.3f, 0.03125f, (Random.Float( id + 233u ) - 0.5f) * radius * 0.3f );
		var relative = PlanetSpace.CanonicalVector( closeFrame, OraclePoint( observerChart, radius ) + new Vector3( 0f, radius, 0f ) );
		var closeWorld = PlanetSpace.BodyRelativeToWorldIn( closeFrame, relative );
		var distantWorld = PlanetSpace.BodyRelativeToWorldIn( distantFrame, relative );
		Atomic.Max( ref OriginErrorBits, floatBitsToUint( (closeWorld - distantWorld).Length ) );
		Atomic.Max( ref ProjectionOracleErrorBits, floatBitsToUint( (distantWorld - OraclePoint( observerChart, curvature )).Length / radius ) );
		var reconstructed = PlanetSpace.WorldToBodyRelativeIn( distantFrame, distantWorld );
		Atomic.Max( ref RelativeRoundtripErrorBits, floatBitsToUint( (reconstructed - relative).Length / radius ) );
		var shifted = observerChart + new Vector3( 0f, 0.0625f, 0f );
		var movedRelative = PlanetSpace.CanonicalVector( closeFrame, OraclePoint( shifted, radius ) + new Vector3( 0f, radius, 0f ) );
		var observedMotion = PlanetSpace.BodyRelativeToWorldIn( distantFrame, movedRelative ) - distantWorld;
		var expectedMotion = OraclePoint( shifted, curvature ) - OraclePoint( observerChart, curvature );
		Atomic.Max( ref MotionErrorBits, floatBitsToUint( (observedMotion - expectedMotion).Length ) );
		float expectedHeight = cache.Sample( relative.Normal ).x;
		float reconstructedHeight = PlanetGeography.SampleCachedRelative( body, reconstructed ).x;
		float heightError = abs( reconstructedHeight - expectedHeight );
		Atomic.Max( ref PrecisionHeightErrorBits, floatBitsToUint( heightError / height ) );
		if ( !(heightError <= globalFilterBound * 2f + cache.MaxSlope() * (reconstructed - relative).Length) ) Atomic.Add( ref PrecisionHeightBoundErrors, 1u );
		Atomic.Add( ref Samples, 1u );
	}
}
