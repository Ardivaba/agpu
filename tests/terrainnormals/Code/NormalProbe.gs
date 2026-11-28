using static Sandbox.Gpu.Glsl;

public sealed class NormalProbe : GpuComponent
{
	[Local] int Work = 1024;
	[Local] int Frames;
	[State] public uint Samples;
	[State] public uint Invalid;
	[State] public uint ParentChecks;
	[State] public uint HomeChecks;
	[State] public uint AlignedChecks;
	[State] public uint FineErrorBits;
	[State] public uint ActiveFineErrorBits;
	[State] public uint InactiveFineErrorBits;
	[State] public uint LatitudeErrorBits;
	[State] public uint PoleErrorBits;
	[State] public uint AtlasSpanErrorBits;
	[State] public uint AtlasNormalErrorBits;
	[State] public uint ParentSpanErrorBits;
	[State] public uint ParentNormalErrorBits;
	[State] public uint AnalyticErrorBits;
	[State] public uint UnitErrorBits;
	protected override void OnUpdate() { if ( Frames++ > 0 ) Work = 0; }

	// Frozen pre-filter formula, independent of the new stencil's branch/weight implementation.
	static Vector3 Legacy( PlanetGeographyQuery query, Vector3 direction )
	{
		float e = mix( 1f / (PlanetGlobeTerrain.Size - 3f), 1f / (PlanetGeography.Width - 3f), query.Cached ? query.DetailBlend : 0f );
		var right = cross( direction, abs( direction.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f ) ).Normal;
		var forward = cross( right, direction ).Normal;
		float dx = PlanetGeography.CachedDirectionIn( query, (direction + right * e).Normal ).x - PlanetGeography.CachedDirectionIn( query, (direction - right * e).Normal ).x;
		float dz = PlanetGeography.CachedDirectionIn( query, (direction + forward * e).Normal ).x - PlanetGeography.CachedDirectionIn( query, (direction - forward * e).Normal ).x;
		float radial = max( query.Radius + PlanetGeography.CachedDirectionIn( query, direction ).x, query.Radius * 0.1f );
		return (direction - (right * dx + forward * dz) / (2f * e * radial)).Normal;
	}
	static Vector3 Filtered( PlanetGeographyQuery query, Vector3 direction, float span ) => PlanetGeography.NormalFilteredIn( query, direction, PlanetGeography.CachedDirectionIn( query, direction ).x, span );
	static Vector3 LegacyGlobe( PlanetGlobeTerrain globe, Vector3 direction, float radius )
	{
		var right = cross( direction, abs( direction.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f ) ).Normal;
		var forward = cross( right, direction ).Normal;
		float e = 1f / (PlanetGlobeTerrain.Size - 3f);
		float dx = globe.Sample( (direction + right * e).Normal ).x - globe.Sample( (direction - right * e).Normal ).x;
		float dz = globe.Sample( (direction + forward * e).Normal ).x - globe.Sample( (direction - forward * e).Normal ).x;
		float radial = max( radius + globe.Sample( direction ).x, radius * 0.1f );
		return (direction - (right * dx + forward * dz) / (2f * e * radial)).Normal;
	}
	static Vector3 Latitude( float y, float phi ) => new Vector3( sqrt( 1f - y * y ) * cos( phi ), y, sqrt( 1f - y * y ) * sin( phi ) );
	[Kernel( Threads = 1024, Local = 128, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Check( uint id )
	{
		var body = Scene.First<PlanetBody>();
		var query = new PlanetGeographyQuery(); query.Cached = true; query.DetailBlend = 1f; query.Radius = body.Radius; query.HeightLimit = body.Height;
		var globe = Scene.First<PlanetGlobeTerrain>();
		float phi = id * (6.28318530718f / 1024f), sign = id % 2u == 0u ? 1f : -1f;
		var direction = new Vector3( sin( id * 1.73f ), cos( id * 1.27f ), sin( id * 0.77f ) ).Normal;
		var fine = Filtered( query, direction, 0.4f / (PlanetGeography.Width - 3f) );
		float activeFineError = (fine - Legacy( query, direction )).Length;
		Atomic.Max( ref FineErrorBits, floatBitsToUint( activeFineError ) );
		Atomic.Max( ref ActiveFineErrorBits, floatBitsToUint( activeFineError ) );
		var globeFine = globe.NormalFiltered( direction, body.Radius, globe.Sample( direction ).x, 0f );
		float inactiveFineError = (globeFine - LegacyGlobe( globe, direction, body.Radius )).Length;
		Atomic.Max( ref FineErrorBits, floatBitsToUint( inactiveFineError ) );
		Atomic.Max( ref InactiveFineErrorBits, floatBitsToUint( inactiveFineError ) );
		// A continuous-but-flat result must not pass: use an independently known spherical gradient.
		var linear = query; linear.LinearField = true;
		var axis = new Vector3( 0.4f, -0.2f, 0.8f );
		float height = body.Height * dot( direction, axis );
		var gradient = (axis - direction * dot( direction, axis )) * body.Height;
		var analytic = (direction - gradient / (body.Radius + height)).Normal;
		Atomic.Max( ref AnalyticErrorBits, floatBitsToUint( (Filtered( linear, direction, 0.032f ) - analytic).Length ) );
		// Exercise both narrow eight-read blend regions as well as the fully widened endpoint.
		float span = id % 5u == 0u ? 1.5f / (PlanetGeography.Width - 3f)
			: id % 5u == 1u ? 1.5f / (PlanetGlobeTerrain.Size - 3f)
			: id % 5u == 2u ? 0.004f : id % 5u == 3u ? 0.016f : 0.032f;
		var a = Latitude( sign * (0.9f - 0.00001f), phi );
		var b = Latitude( sign * (0.9f + 0.00001f), phi );
		var na = Filtered( query, a, span ); var nb = Filtered( query, b, span );
		Atomic.Max( ref LatitudeErrorBits, floatBitsToUint( (na - nb).Length ) );
		var ga = globe.NormalFiltered( a, body.Radius, globe.Sample( a ).x, span );
		var gb = globe.NormalFiltered( b, body.Radius, globe.Sample( b ).x, span );
		Atomic.Max( ref LatitudeErrorBits, floatBitsToUint( (ga - gb).Length ) );
		a = new Vector3( cos( phi ) * 0.00001f, sign, sin( phi ) * 0.00001f ).Normal;
		b = new Vector3( -a.x, sign, -a.z ).Normal;
		Atomic.Max( ref PoleErrorBits, floatBitsToUint( (Filtered( query, a, span ) - Filtered( query, b, span )).Length ) );
		Atomic.Max( ref PoleErrorBits, floatBitsToUint( (globe.NormalFiltered( a, body.Radius, globe.Sample( a ).x, span ) - globe.NormalFiltered( b, body.Radius, globe.Sample( b ).x, span )).Length ) );

		float t = (id + 0.37f) / 1024f;
		var patch = new PlanetPatchFrame(); patch.Uv = new Vector2( PlanetGlobeTerrain.Grid * 0.5f + 0.12f, PlanetGlobeTerrain.Grid * 0.5f - 0.09f ); patch.WithinRange = true; patch.Aligned = id % 2u == 0u;
		int edge = (int)(id / 2u % 4u), level = (int)(id / 8u % (uint)PlanetTerrainPatch.LevelCount( patch ));
		var u = edge < 2 ? new Vector2( edge == 0 ? 0f : 1f, t ) : new Vector2( t, edge == 2 ? 0f : 1f );
		var v = edge < 2 ? new Vector2( u.x, 1f - t ) : new Vector2( 1f - t, u.y );
		float step = PlanetTerrainPatch.LevelStep( patch, level );
		float us = PlanetGlobeTerrain.NormalCellSpan( u, step ), vs = PlanetGlobeTerrain.NormalCellSpan( v, step );
		Atomic.Max( ref AtlasSpanErrorBits, floatBitsToUint( abs( us - vs ) / max( us, 1e-9f ) ) );
		Atomic.Max( ref AtlasNormalErrorBits, floatBitsToUint( (Filtered( query, PlanetGlobeTerrain.Direction( u ), us ) - Filtered( query, PlanetGlobeTerrain.Direction( v ), vs )).Length ) );

		var centre = PlanetTerrainPatch.LevelCenter( patch, level, 0 );
		int half = PlanetTerrainPatch.LevelCells( patch, level ) / 2;
		float along = ((int)(id / 4u % (uint)half) * 2f - half + 1f) * step;
		var point = centre + (edge < 2 ? new Vector2( edge == 0 ? -half * step : half * step, along ) : new Vector2( along, edge == 2 ? -half * step : half * step ));
		u = point / PlanetGlobeTerrain.Grid; point = u * PlanetGlobeTerrain.Grid;
		var delta = edge < 2 ? new Vector2( 0f, step ) : new Vector2( step, 0f );
		float expected = (PlanetGlobeTerrain.NormalCellSpan( (point - delta) / PlanetGlobeTerrain.Grid, step * 2f ) + PlanetGlobeTerrain.NormalCellSpan( (point + delta) / PlanetGlobeTerrain.Grid, step * 2f )) * 0.5f;
		float actual = PlanetTerrainPatch.NormalCellSpan( patch, u, level );
		Atomic.Max( ref ParentSpanErrorBits, floatBitsToUint( abs( actual - expected ) ) );
		direction = PlanetGlobeTerrain.Direction( u );
		Atomic.Max( ref ParentNormalErrorBits, floatBitsToUint( (Filtered( query, direction, actual ) - Filtered( query, direction, expected )).Length ) );
		Atomic.Add( ref ParentChecks, 1u );
		if ( patch.Aligned ) Atomic.Add( ref AlignedChecks, 1u ); else Atomic.Add( ref HomeChecks, 1u );
		Atomic.Max( ref UnitErrorBits, floatBitsToUint( abs( na.Length - 1f ) ) );
		if ( na.x != na.x || na.y != na.y || na.z != na.z || fine.x != fine.x || actual != actual ) Atomic.Add( ref Invalid, 1u );
		Atomic.Add( ref Samples, 1u );
	}
}
