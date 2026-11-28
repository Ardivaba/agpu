using static Sandbox.Gpu.Glsl;

/// <summary>Body-fixed normals of the displayed displaced lattice, with no new GPU storage.</summary>
public static class PlanetMeshNormals
{
	public static Vector2 FoldUv( Vector2 uv )
	{
		if ( uv.x < 0f ) uv = new Vector2( -uv.x, 1f - uv.y );
		else if ( uv.x > 1f ) uv = new Vector2( 2f - uv.x, 1f - uv.y );
		if ( uv.y < 0f ) uv = new Vector2( 1f - uv.x, -uv.y );
		else if ( uv.y > 1f ) uv = new Vector2( 1f - uv.x, 2f - uv.y );
		return uv;
	}
	static Vector2 RingOffset( int i )
	{
		return i == 0 ? new Vector2( 1f, 0f ) : i == 1 ? new Vector2( 0f, 1f )
			: i == 2 ? new Vector2( -1f, 1f ) : i == 3 ? new Vector2( -1f, 0f )
			: i == 4 ? new Vector2( 0f, -1f ) : new Vector2( 1f, -1f );
	}
	static Vector3 Point( PlanetGeographyQuery geography, Vector2 uv )
	{
		var up = PlanetGlobeTerrain.Direction( FoldUv( uv ) );
		return up * (geography.Radius + PlanetGeography.CachedDirectionIn( geography, up ).x);
	}
	public static Vector3 Lattice( PlanetGeographyQuery geography, Vector2 uv, float gridStep )
	{
		var up = PlanetGlobeTerrain.Direction( uv );
		float step = gridStep / PlanetGlobeTerrain.Grid;
		// The six incident triangle areas form a closed ring. Centre-height terms cancel,
		// so no seventh height read is needed. The first fetched point removes the common
		// plateau height too, avoiding cancellation of large height*edge terms at fine steps.
		var origin = Vector3.Zero;
		var first = Vector3.Zero;
		var previous = first;
		var area = Vector3.Zero;
		// One Point expansion: ring sample 0 is the origin, 1..5 the edges.
		for ( int i = 0; i < 6; i++ )
		{
			var ring = Point( geography, uv + RingOffset( i ) * step );
			if ( i == 0 ) { origin = ring; continue; }
			var next = ring - origin;
			area += cross( previous, next ); previous = next;
		}
		area += cross( previous, first );
		if ( dot( area, up ) < 0f ) area = -area;
		return dot( area, area ) > 1e-24f ? area.Normal : up;
	}
	public static Vector3 Stitched( PlanetPatchFrame patch, PlanetGeographyQuery geography, Vector2 uv, int level )
	{
		float step = PlanetTerrainPatch.LevelStep( patch, level );
		var point = uv * PlanetGlobeTerrain.Grid;
		float weight = PlanetTerrainPatch.ParentWeight( patch, point, level );
		var parity = mod( floor( point / step + 0.5f ), new Vector2( 2f ) );
		bool odd = parity.x > 0f || parity.y > 0f;
		var delta = parity.x == parity.y ? new Vector2( step, -step )
			: parity.x > 0f ? new Vector2( step, 0f ) : new Vector2( 0f, step );
		// Lattice samples, one expansion: 0/1 the parent endpoints (odd vertex) or 1 the parent at uv (even vertex),
		// 2 the fine normal at uv. Without a parent blend only the fine sample is needed.
		int first = weight <= 0f ? 2 : odd ? 0 : 1, last = weight > 0f && weight >= 1f ? 2 : 3;
		var a = Vector3.Zero; var b = Vector3.Zero; var fine = Vector3.Zero;
		for ( int i = first; i < last; i++ )
		{
			var at = i == 2 || !odd ? uv : i == 0 ? (point - delta) / PlanetGlobeTerrain.Grid : (point + delta) / PlanetGlobeTerrain.Grid;
			var normal = Lattice( geography, at, i == 2 ? step : step * 2f );
			if ( i == 0 ) a = normal; else if ( i == 1 ) b = normal; else fine = normal;
		}
		if ( weight <= 0f ) return fine;
		var parent = odd ? (a + b) * 0.5f : b;
		// Keep endpoint interpolation unnormalised in the varying; raster interpolation then
		// agrees exactly on both sides of the parent edge before the fragment normalises it.
		return weight >= 1f ? parent : mix( fine, parent, weight );
	}
	public static float NearWeight( PlanetFrame frame, PlanetBody body )
	{
		var eye = PlanetSpace.WorldToBodyRelativeIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) );
		float range = min( PlanetTerrainPatch.ActivationHalfWidth, body.SafeRadius() * 0.35f );
		float altitude = eye.Length - body.SafeRadius();
		return 1f - smoothstep( body.SurfaceHeightLimit + range * 4f, body.SurfaceHeightLimit + range * 8f, altitude );
	}
	/// <summary>How much of the mesh's lattice normal a pixel shows: cells coarser than a cache texel, near the body.</summary>
	public static float MeshWeight( PlanetGeographyQuery geography, float cellSpan, float nearWeight )
	{
		float e = mix( 1f / (PlanetGlobeTerrain.Size - 3f), 1f / (PlanetGeography.Width - 3f), geography.Cached ? geography.CacheBlend : 0f );
		return nearWeight * smoothstep( e, e * 2f, cellSpan );
	}
	/// <summary>The custom hooks carry canonical axes through the existing normal varying. A two-sided
	/// material may only flip its sign; restore the outward hemisphere before using it.</summary>
	public static Vector3 Oriented( Vector3 up, Vector3 meshNormal ) => (dot( meshNormal, up ) < 0f ? -meshNormal : meshNormal).Normal;
	public static Vector3 Resolve( PlanetGeographyQuery geography, Vector3 up, float height, float cellSpan, Vector3 meshNormal, float nearWeight )
	{
		float weight = MeshWeight( geography, cellSpan, nearWeight );
		meshNormal = Oriented( up, meshNormal );
		if ( weight >= 1f ) return meshNormal;
		var fine = PlanetGeography.NormalFilteredIn( geography, up, height, cellSpan );
		return weight <= 0f ? fine : mix( fine, meshNormal, weight ).Normal;
	}
}
