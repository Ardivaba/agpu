using static Sandbox.Gpu.Glsl;

/// <summary>Runtime virtual texture of the observed body's ground material: the scanned triplanar, hex-tiled, layered
/// material chain (Terrain.SolidMaterialGrad) is shaded once per texel by a kernel, into a body-fixed clipmap over the
/// octahedral globe parameterisation the virtual-geometry tiles use, and the ground's pixels read it back with two to
/// four filtered fetches instead of running the chain per pixel and per frame.
///
/// Levels: CacheLevels toroidal windows of CacheSize^2 texels; level k has texels of 2^(k-n) octahedral uv (n per body:
/// about 5 mm at level 0, 2.5 m at level 9 on a 1300 m world), all centred on the camera's nadir. A window moves
/// in 8-texel steps; only the texels that enter it are shaded (an L-shaped pair of strips), so a still camera shades
/// nothing and walking shades a few strips. Coarse levels move first; a frame's work is capped (CacheBudget texels, or
/// one whole level), and a level whose update did not fit keeps its previous, still exact window.
///
/// Storage: one atlas per attribute, levels stacked vertically, each level CacheSize plus a CacheBorder gutter on every
/// side that repeats the opposite edge, so hardware bilinear and 16x anisotropic taps wrap the torus seamlessly.
///   Albedo: rgb albedo (linear), a roughness. Detail: xyz the finished material normal (the geometric normal at the
///   texel's footprint with the scans' detail on it, body-relative axes), w ambient occlusion. A pixel the pages cover
///   skips its own normal reconstruction (the authored land's tetrahedron, Resolve's cache taps) as well as the chain.
///   F0 and the untextured averages come from SolidMaterialGrad( detailed: false ), which every pixel still runs (cheap).
///
/// Pixel: the material's own footprint picks the level (the vegetated chain's isotropic footprint; the geological
/// chain's max( minor, major / 8 ) with anisotropic fetches, as its SampleGrad did), blended trilinearly between two
/// levels and softly into the next coarser level, then the untextured average, over the last 32 texels of a window.
/// The average is exact where the chain's detail has faded (footprints beyond the coarsest level).</summary>
public sealed partial class PlanetGeography
{
	public const int CacheSize = 1024;
	public const int CacheBorder = 10;
	public const int CacheStride = CacheSize + 2 * CacheBorder;
	public const int CacheLevels = 10;
	public const int CacheBudget = 393216;
	public const float CacheEdgeMargin = 12f;
	public const float CacheEdgeBlend = 32f;
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture MaterialAlbedo { get; set; } = "image:planet-material-albedo:1044x10440:rgba16f:aniso";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture MaterialDetail { get; set; } = "image:planet-material-detail:1044x10440:rgba16f:aniso";
	/// <summary>The observed body's canopy over the whole octahedral map (VegetationField.CanopyAt: linear tint, cover),
	/// for footprints beyond the cache's levels (orbit) and texels whose plants are not planted.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture CanopyMap { get; set; } = "image:planet-canopy:512x512:rgba16f";
	public const int CanopyMapSize = 512;
	public const int CanopyMapChunk = 65536;
	/// <summary>Canopy layer: crowns start darkening the ground beneath them from CanopyUnderLevel, and paint their tops
	/// from CanopyTopLevel to full at CanopyTopLevel + CanopyTopRamp (cache levels, so trilinear blending makes it a
	/// continuous function of the footprint: it carries the forests past the size where instances drop).</summary>
	public const float CanopyUnderLevel = 5f;
	public const float CanopyTopLevel = 7f;
	public const float CanopyTopRamp = 1.5f;
	[Local] public int CanopyBody;
	[Local] public bool CanopyReady;
	[Local] public int CanopyOffset;
	[Local] public int CanopyCount;
	/// <summary>Body whose material the cache holds (0: none), the inputs it was shaded from, and whether pixels read it.</summary>
	[Local] public int CacheBody;
	[Local] public uint CacheKey;
	[Local] public bool CacheReady;
	/// <summary>Octahedral uv of one level-0 texel (2^-n), the finest level drawn this frame, and the window centre.</summary>
	[Local] public float CacheTexel;
	[Local] public int CacheFinest;
	[Local] public Vector2 CacheCenter;
	[Local, Size( 16 )] public int[] CacheOriginX;
	[Local, Size( 16 )] public int[] CacheOriginY;
	[Local, Size( 16 )] public int[] CacheValid;
	// This frame's texels to shade: rectangles of absolute (unfolded) texel coordinates and their prefix offsets.
	[Local, Size( 32 )] int[] RectLevel;
	[Local, Size( 32 )] int[] RectX;
	[Local, Size( 32 )] int[] RectY;
	[Local, Size( 32 )] int[] RectWidth;
	[Local, Size( 32 )] int[] RectStart;
	[Local] int RectCount;
	[Local] public int CacheShadeCount;
	/// <summary>Texels shaded by the last update (profiling: dump-components).</summary>
	[Local] public int CacheShaded;

	/// <summary>Octahedral uv of any point of the unfolded plane: the map tiles the plane by 180-degree turns about
	/// its edge midpoints (translations (1,1) and (1,-1), plus the turn u -> 1 - u).</summary>
	public static Vector2 CacheFold( Vector2 p )
	{
		var a = floor( p );
		var f = p - a;
		return (((int)(a.x + a.y)) & 1) != 0 ? new Vector2( 1f ) - f : f;
	}
	static Vector2 NearestEvenLattice( Vector2 d )
	{
		float s = floor( (d.x + d.y) * 0.5f + 0.5f ), t = floor( (d.x - d.y) * 0.5f + 0.5f );
		return new Vector2( s + t, s - t );
	}
	/// <summary>The unfolded copy of octahedral uv nearest to centre: continuous across the map's folds around it.</summary>
	public static Vector2 CacheUnfold( Vector2 uv, Vector2 centre )
	{
		var direct = uv + NearestEvenLattice( centre - uv );
		var turned = new Vector2( 2f - uv.x, 1f - uv.y );
		turned += NearestEvenLattice( centre - turned );
		var a = direct - centre; var b = turned - centre;
		return dot( a, a ) <= dot( b, b ) ? direct : turned;
	}
	static Vector3 CacheDirection( Vector2 p ) => PlanetGlobeTerrain.Direction( CacheFold( p ) );

	/// <summary>The authored land's surface normal (PlanetTerrain.SurfaceNormalIn's tetrahedron, footprint-clamped the
	/// same way), evaluated in the body's chart instead of the rendered world.</summary>
	static Vector3 CacheAuthoredNormal( PlanetGeographyQuery query, Vector3 chart, float footprint )
	{
		float e = clamp( footprint, 0.25f, 6f );
		Vector3 a = new Vector3( 1f, -1f, -1f ), b = new Vector3( -1f, -1f, 1f );
		Vector3 c = new Vector3( -1f, 1f, -1f ), d = new Vector3( 1f, 1f, 1f );
		var sum = Vector3.Zero;
		for ( int tap = 0; tap < 4; tap++ )
		{
			var corner = tap == 0 ? a : tap == 1 ? b : tap == 2 ? c : d;
			var at = chart + corner * e;
			sum += corner * (at.y - HeightCachedAtIn( query, new Vector2( at.x, at.z ) ));
		}
		return PlanetSpace.DirectionToWorldAt( chart, sum.Normal, query.Radius );
	}

	/// <summary>The normal the ground's masks read: the map texel's own (the authored land's at its finest 0.25 m), the
	/// same at every cache level and in every pixel, so the snow and rock decisions are a function of the point alone.
	/// The levels' wider shading normals filter the light, never what the ground is.</summary>
	public static Vector3 DecisionNormal( PlanetGeographyQuery query, Vector3 direction, float height )
	{
		var chart = PlanetSpace.ToLocalAt( direction * (query.Radius + height) - new Vector3( 0f, query.Radius, 0f ), query.Radius );
		if ( query.AuthoredLand && max( abs( chart.x ), abs( chart.z ) ) < 450f ) return CacheAuthoredNormal( query, chart, 0.25f );
		return NormalFilteredIn( query, direction, height, 0f );
	}

	uint CacheInputs( PlanetBody body, PlanetGeographyQuery query, Terrain terrain )
	{
		uint key = (uint)body.BodyId * 2654435761u ^ floatBitsToUint( query.Radius ) * 40503u ^ (uint)query.Seed * 97u;
		key = key * 31u + (uint)Bakes;
		key = key * 31u + (query.Cached ? 1u : 0u) + (query.RenderReady ? 2u : 0u) + (terrain.IsValid() && terrain.Ticks > 0 ? 4u : 0u);
		key = key * 31u + (query.Surface.IsValid() ? (uint)query.Surface.Bakes : 7u);
		key = key * 31u + (uint)query.Style + (uint)query.BodyKind * 8u + floatBitsToUint( query.Threshold );
		// The canopy layer: repaint once the canopy map is there.
		key = key * 31u + (CanopyReady && CanopyBody == body.BodyId ? 1u : 0u);
		return key;
	}

	/// <summary>One thread: move the level windows to the camera, list the texels that entered them.</summary>
	[Kernel( Threads = 1, Local = 32, Stage = KernelStage.Frame )]
	void PlanMaterialCache()
	{
		CacheShadeCount = 0;
		RectCount = 0;
		var body = PlanetSpace.ActiveBody();
		var frame = PlanetSpace.Frame();
		var terrain = Scene.First<Terrain>();
		bool usable = body.IsValid() && body.HasSurface && body.Kind < 3 && frame.ObserverBodyId == body.BodyId && terrain.IsValid()
			&& Scene.First<WorldTerrainMaterials>().IsValid();
		var query = usable ? PrepareBodyQuery( body ) : new PlanetGeographyQuery();
		// Wait for the geography's detail blend to settle: every frame of it changes the material's inputs.
		usable = usable && query.RenderReady && (!query.Cached || query.CacheBlend >= 1f);
		// The canopy map: baked in chunks once per vegetated body.
		CanopyCount = 0;
		if ( usable && body.HasVegetation )
		{
			if ( CanopyBody != body.BodyId ) { CanopyBody = body.BodyId; CanopyReady = false; CanopyOffset = 0; }
			if ( !CanopyReady )
			{
				CanopyCount = min( CanopyMapChunk, CanopyMapSize * CanopyMapSize - CanopyOffset );
				CanopyOffset += CanopyCount;
				CanopyReady = CanopyCount <= 0;
			}
		}
		uint key = usable ? CacheInputs( body, query, terrain ) : 0u;
		var eye = PlanetSpace.WorldToBodyRelativeIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) );
		var nadir = PlanetGlobeTerrain.Coordinates( eye.Normal );
		bool reset = !usable || key != CacheKey || CacheBody != body.BodyId;
		var centre = reset ? nadir : CacheUnfold( nadir, CacheCenter );
		// Unfolded coordinates only grow by circling the world; start over long before float precision suffers.
		if ( max( abs( centre.x - 0.5f ), abs( centre.y - 0.5f ) ) > 2f ) { reset = true; centre = nadir; }
		if ( reset )
		{
			for ( int k = 0; k < CacheLevels; k++ ) CacheValid[k] = 0;
			CacheKey = key;
			CacheBody = usable ? body.BodyId : 0;
			// Level 0 texels of about 5 mm on every body.
			float exponent = floor( log2( 2f * query.Radius / 0.005f ) + 0.5f );
			CacheTexel = exp2( -clamp( exponent, 12f, 22f ) );
		}
		CacheCenter = centre;
		CacheReady = false;
		if ( !usable ) return;
		// Finest useful level: the smallest footprint on screen is about the altitude times the pixel angle.
		float metres = 2f * query.Radius * CacheTexel;
		float altitude = max( eye.Length - query.Radius - CachedDirectionIn( query, eye.Normal ).x, 0.05f );
		float pixelAngle = 2f * tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / max( iResolution.y, 1f );
		CacheFinest = (int)clamp( floor( log2( altitude * pixelAngle / metres ) ) - 1f, 0f, CacheLevels - 1f );
		int used = 0;
		for ( int k = CacheLevels - 1; k >= CacheFinest; k-- )
		{
			float scale = exp2( (float)k ) * CacheTexel;
			var at = centre / scale - CacheSize * 0.5f;
			int ox = CacheOriginX[k], oy = CacheOriginY[k];
			bool valid = CacheValid[k] != 0;
			// Hysteresis: move once the centre is 12 texels off, in 8-texel steps.
			int nx = ox, ny = oy;
			if ( !valid || abs( at.x - ox ) > 12f ) nx = (int)floor( at.x / 8f + 0.5f ) * 8;
			if ( !valid || abs( at.y - oy ) > 12f ) ny = (int)floor( at.y / 8f + 0.5f ) * 8;
			if ( valid && nx == ox && ny == oy ) continue;
			int dx = nx - ox, dy = ny - oy;
			bool full = !valid || abs( dx ) >= CacheSize || abs( dy ) >= CacheSize;
			int cost = full ? CacheSize * CacheSize : abs( dx ) * CacheSize + abs( dy ) * (CacheSize - abs( dx ));
			if ( used > 0 && used + cost > CacheBudget ) continue;
			if ( full )
			{
				RectLevel[RectCount] = k; RectX[RectCount] = nx; RectY[RectCount] = ny; RectWidth[RectCount] = CacheSize; RectStart[RectCount] = used;
				RectCount++;
			}
			else
			{
				// The columns that entered (full new height), then the rows that entered over the columns kept.
				if ( dx != 0 )
				{
					RectLevel[RectCount] = k; RectX[RectCount] = dx > 0 ? ox + CacheSize : nx; RectY[RectCount] = ny;
					RectWidth[RectCount] = abs( dx ); RectStart[RectCount] = used; RectCount++;
				}
				if ( dy != 0 && abs( dx ) < CacheSize )
				{
					RectLevel[RectCount] = k; RectX[RectCount] = max( nx, ox ); RectY[RectCount] = dy > 0 ? oy + CacheSize : ny;
					RectWidth[RectCount] = CacheSize - abs( dx ); RectStart[RectCount] = used + abs( dx ) * CacheSize; RectCount++;
				}
			}
			used += cost;
			CacheOriginX[k] = nx; CacheOriginY[k] = ny; CacheValid[k] = 1;
		}
		CacheShadeCount = used;
		CacheShaded = used;
		for ( int k = CacheFinest; k < CacheLevels; k++ ) CacheReady = CacheReady || CacheValid[k] != 0;
	}

	void StoreCacheTexel( int x, int y, Vector4 albedo, Vector4 detail )
	{
		var texel = new Vector2Int( x, y );
		MaterialAlbedo.Store( texel, albedo );
		MaterialDetail.Store( texel, detail );
	}

	/// <summary>One texel of the listed rectangles: the full material chain at the texel's surface point, with the
	/// texel's own axes as derivatives (so its scans are prefiltered to the texel), stored with its gutter copies.</summary>
	[Kernel( Threads = CacheSize * CacheSize, Local = 64, Stage = KernelStage.Frame, Count = nameof( CacheShadeCount ) )]
	void ShadeMaterialCache( uint id )
	{
		int r = 0;
		for ( int i = 1; i < RectCount; i++ ) if ( (int)id >= RectStart[i] ) r = i;
		int local = (int)id - RectStart[r], width = RectWidth[r], level = RectLevel[r];
		int x = RectX[r] + local % width, y = RectY[r] + local / width;
		var body = PlanetSpace.ActiveBody();
		var terrain = Scene.First<Terrain>();
		var query = PrepareBodyQuery( body );
		float scale = exp2( (float)level ) * CacheTexel;
		var p = (new Vector2( x, y ) + 0.5f) * scale;
		var direction = CacheDirection( p );
		var field = CachedDirectionIn( query, direction );
		float radial = query.Radius + field.x;
		var point = direction * radial;
		// The texel's axes on the surface, through the map's folds.
		var axisX = (CacheDirection( p + new Vector2( 0.5f * scale, 0f ) ) - CacheDirection( p - new Vector2( 0.5f * scale, 0f ) )) * radial;
		var axisY = (CacheDirection( p + new Vector2( 0f, 0.5f * scale ) ) - CacheDirection( p - new Vector2( 0f, 0.5f * scale ) )) * radial;
		float texel = max( (axisX.Length + axisY.Length) * 0.5f, 1e-5f );
		// The geometric normal the ground's pixels would have here at this footprint: the authored land's tetrahedron
		// inside its region, elsewhere the cache normal filtered like a mesh cell of about six texels.
		var chart = PlanetSpace.ToLocalAt( point - new Vector3( 0f, query.Radius, 0f ), query.Radius );
		Vector3 normal;
		if ( query.AuthoredLand && max( abs( chart.x ), abs( chart.z ) ) < 450f ) normal = CacheAuthoredNormal( query, chart, texel * 0.9f );
		else normal = NormalFilteredIn( query, direction, field.x, PlanetGlobeTerrain.NormalCellSpan( CacheFold( p ), scale * PlanetGlobeTerrain.Grid * 6f ) );
		// A view straight down the normal at a distance of one texel per pixel: footprint = the texel.
		var decision = DecisionNormal( query, direction, field.x );
		var surface = terrain.SolidMaterialGrad( body.ReadSurfaceBody(), point, normal, decision, -normal, texel, 1f, field, axisX, axisY, true );
		var albedo = new Vector4( surface.Albedo.x, surface.Albedo.y, surface.Albedo.z, surface.Rough );
		var finished = surface.N.Normal;
		var detail = new Vector4( finished.x, finished.y, finished.z, surface.Ao );
		if ( body.HasVegetation && level >= (int)CanopyUnderLevel ) PaintCanopy( body, level, direction, query.Radius, texel, ref albedo, ref detail );
		// The material's F0 rides in the normal's length (1 + 8 F0: 1.06 .. 1.3), so a pixel the pages cover reads the whole
		// material from them and runs none of the untextured chain (CachedMaterial). Bilinear blends of near-parallel
		// vectors keep the length to a few parts per thousand: an F0 error below 0.001.
		detail = new Vector4( new Vector3( detail.x, detail.y, detail.z ) * (1f + 8f * surface.F0), detail.w );
		int lx = x & (CacheSize - 1), ly = y & (CacheSize - 1);
		int sx = CacheBorder + lx, sy = level * CacheStride + CacheBorder + ly;
		int ex = lx < CacheBorder ? CacheSize : lx >= CacheSize - CacheBorder ? -CacheSize : 0;
		int ey = ly < CacheBorder ? CacheSize : ly >= CacheSize - CacheBorder ? -CacheSize : 0;
		StoreCacheTexel( sx, sy, albedo, detail );
		if ( ex != 0 ) StoreCacheTexel( sx + ex, sy, albedo, detail );
		if ( ey != 0 ) StoreCacheTexel( sx, sy + ey, albedo, detail );
		if ( ex != 0 && ey != 0 ) StoreCacheTexel( sx + ex, sy + ey, albedo, detail );
	}

	/// <summary>The canopy over a texel: crown cover 0..1, linear tint and the crowns' top normal (body-relative), from
	/// the vegetation field's canopy map (the same field FieldInstances plants its Nanite trees from). Returns false when
	/// nothing grows.</summary>
	bool CanopyCrowns( PlanetBody body, Vector3 direction, float radius, float texel, out float cover, out Vector3 tint, out Vector3 dome )
	{
		cover = 0f; tint = Vector3.Zero; dome = direction;
		float tintWeight = 0f, open = 1f;
		bool unknown = true;
		cover = 1f - open;
		if ( unknown && CanopyReady && CanopyBody == body.BodyId )
		{
			// Unplanted: the expected cover, mixed in where the crowns found none.
			var map = CanopyMap.SampleLinear( PlanetGlobeTerrain.Coordinates( direction ) );
			float expected = map.a * (1f - cover);
			tint += new Vector3( map.r, map.g, map.b ) * expected;
			tintWeight += expected;
			cover += expected;
		}
		tint = tintWeight > 0f ? tint / tintWeight : tint;
		return cover > 0f;
	}

	/// <summary>The canopy layer of a cache texel: the ground darkens under the crowns (their shade and litter), and
	/// from CanopyTopLevel the crowns' tops cover it: tint, dome normal, leafy roughness, crown occlusion.</summary>
	void PaintCanopy( PlanetBody body, int level, Vector3 direction, float radius, float texel, ref Vector4 albedo, ref Vector4 detail )
	{
		float cover; Vector3 tint, dome;
		if ( !CanopyCrowns( body, direction, radius, texel, out cover, out tint, out dome ) ) return;
		float topWeight = clamp( (level - CanopyTopLevel) / CanopyTopRamp, 0f, 1f );
		float under = cover * clamp( (level - CanopyUnderLevel) / (CanopyTopLevel - CanopyUnderLevel), 0f, 1f ) * (1f - topWeight);
		float top = cover * topWeight;
		var ground = new Vector3( albedo.x, albedo.y, albedo.z ) * (1f - 0.2f * under);
		var colour = mix( ground, tint, top );
		albedo = new Vector4( colour.x, colour.y, colour.z, mix( albedo.w, 0.85f, top ) );
		var n = mix( new Vector3( detail.x, detail.y, detail.z ), dome, top ).Normal;
		detail = new Vector4( n.x, n.y, n.z, detail.w * (1f - 0.25f * under) * mix( 1f, 0.85f, top ) );
	}

	/// <summary>The canopy map: VegetationField.CanopyAt over the octahedral map, in chunks.</summary>
	[Kernel( Threads = CanopyMapSize * CanopyMapSize, Local = 64, Stage = KernelStage.Frame, Count = nameof( CanopyCount ) )]
	void BakeCanopyMap( uint id )
	{
		int index = (int)id + CanopyOffset - CanopyCount;
		int x = index % CanopyMapSize, y = index / CanopyMapSize;
		var body = PlanetSpace.ActiveBody();
		var direction = PlanetGlobeTerrain.Direction( (new Vector2( x, y ) + 0.5f) / CanopyMapSize );
		var canopy = VegetationField.CanopyAt( body, direction );
		CanopyMap.Store( new Vector2Int( x, y ), new Vector4( canopy.Tint, canopy.Cover ) );
	}

	/// <summary>The canopy over the untextured average (footprints beyond the cache's levels: orbit, the far ground):
	/// the canopy map's crowns, at the cache's top weight for this footprint.</summary>
	public static Vector3 CanopyAverage( PlanetGeography cache, Vector3 relative, Vector3 normal, Vector3 ray, float distance, float pixelAngle, Vector3 albedo, ref float rough )
	{
		if ( !cache.IsValid() || !cache.CanopyReady ) return albedo;
		float metres = max( distance * pixelAngle / max( abs( dot( normal, ray ) ), 0.2f ), 1e-4f );
		float lod = log2( metres / max( 2f * relative.Length * cache.CacheTexel, 1e-6f ) );
		float weight = clamp( (lod - CanopyTopLevel) / CanopyTopRamp, 0f, 1f );
		if ( weight <= 0f ) return albedo;
		var map = cache.CanopyMap.SampleLinear( PlanetGlobeTerrain.Coordinates( relative.Normal ) );
		float top = map.a * weight;
		rough = mix( rough, 0.85f, top );
		return mix( albedo, new Vector3( map.r, map.g, map.b ), top );
	}

	float CacheCoverage( int level, Vector2 p )
	{
		if ( level < CacheFinest || CacheValid[level] == 0 ) return 0f;
		var q = p / (exp2( (float)level ) * CacheTexel) - new Vector2( CacheOriginX[level], CacheOriginY[level] );
		float edge = min( min( q.x, CacheSize - q.x ), min( q.y, CacheSize - q.y ) );
		return clamp( (edge - CacheEdgeMargin) / CacheEdgeBlend, 0f, 1f );
	}
	/// <summary>Atlas uv of an unfolded map point in a level: the torus wraps at CacheSize, inside the level's gutters.</summary>
	Vector2 CacheAtlasUv( int level, Vector2 p )
	{
		var q = p / (exp2( (float)level ) * CacheTexel);
		var wrapped = q - CacheSize * floor( q / CacheSize );
		return new Vector2( CacheBorder + wrapped.x, level * CacheStride + CacheBorder + wrapped.y ) / new Vector2( CacheStride, CacheStride * CacheLevels );
	}
	static Vector4 CacheRead( Texture atlas, Vector2 uv, Vector2 dx, Vector2 dy, bool anisotropic )
	{
		return anisotropic ? atlas.SampleGrad( uv, dx, dy ) : atlas.SampleLinear( uv );
	}

	/// <summary>Both atlases at a level of detail: two levels blended trilinearly, the finer one fading into the coarser
	/// over the last texels of its window, the coarsest into nothing. Returns the pages' share; sums are weighted.</summary>
	float CacheLayers( Vector2 p, float lod, Vector2 ax, Vector2 ay, bool anisotropic, out Vector4 albedo, out Vector4 detail )
	{
		albedo = Vector4.Zero;
		detail = Vector4.Zero;
		// Beyond the coarsest level the pages already hold what the untextured chain gives (the scans' detail has faded
		// out by the coarsest texel's footprint; the canopy's tops are fully painted), filtered to the texel: the far
		// ground and the orbital view read that level instead of running the chain per pixel.
		lod = clamp( lod, (float)CacheFinest, (float)(CacheLevels - 1) );
		int level = (int)floor( lod );
		float t = lod - level;
		float cover = CacheCoverage( level, p );
		for ( int k = level + 1; k < CacheLevels && cover <= 0f; k++ ) { level = k; t = 0f; cover = CacheCoverage( k, p ); }
		if ( cover <= 0f ) return 0f;
		// Share of the coarser side: the next level where it covers, else nothing (the caller's average).
		float coarse = 1f - (1f - t) * cover;
		float weight = 1f - coarse;
		if ( coarse < 1f )
		{
			var uv = CacheAtlasUv( level, p );
			float scale = exp2( (float)-level );
			albedo += CacheRead( MaterialAlbedo, uv, ax * scale, ay * scale, anisotropic ) * weight;
			detail += CacheRead( MaterialDetail, uv, ax * scale, ay * scale, anisotropic ) * weight;
		}
		if ( coarse > 0f && level + 1 < CacheLevels )
		{
			float next = CacheCoverage( level + 1, p ) * coarse;
			if ( next > 0f )
			{
				var uv = CacheAtlasUv( level + 1, p );
				float scale = exp2( (float)(-level - 1) );
				albedo += CacheRead( MaterialAlbedo, uv, ax * scale, ay * scale, anisotropic ) * next;
				detail += CacheRead( MaterialDetail, uv, ax * scale, ay * scale, anisotropic ) * next;
				weight += next;
			}
		}
		return weight;
	}

	/// <summary>The cache at a pixel of the ground: weighted sums of its pages and their share. Body-relative point and
	/// view ray. The level follows the material's own footprint: the vegetated chain's isotropic one (the raster facet's
	/// normal for its grazing term), the geological chain's max( minor, major / 8 ) with anisotropic fetches.</summary>
	public static MaterialCacheSample CacheSample( PlanetGeography cache, int bodyId, bool vegetated, Vector3 relative, Vector3 ray, float distance, float pixelAngle )
	{
		// Screen derivatives first, in uniform control flow: the surface point's and the unfolded map's.
		var dpdx = dFdx( relative );
		var dpdy = dFdy( relative );
		bool cached = cache.IsValid() && cache.CacheReady && cache.CacheBody == bodyId;
		var p = CacheUnfold( PlanetGlobeTerrain.Coordinates( relative.Normal ), cached ? cache.CacheCenter : new Vector2( 0.5f ) );
		var tx = dFdx( p );
		var ty = dFdy( p );
		var sample = new MaterialCacheSample();
		sample.Provided = true;
		if ( !cached ) return sample;
		// Level-0 texels per pixel along the screen axes, and metres per level-0 texel.
		var gx = tx / cache.CacheTexel; var gy = ty / cache.CacheTexel;
		float texelMetres = (dpdx.Length + dpdy.Length) / max( gx.Length + gy.Length, 1e-12f );
		float footprint;
		if ( !vegetated )
		{
			// The geological chain's colour footprint: max( minor, major / 8 ), at least a quarter of the view footprint.
			float a = dot( gx, gx ), b = dot( gx, gy ), c = dot( gy, gy );
			float major2 = 0.5f * (a + c + sqrt( max( (a - c) * (a - c) + 4f * b * b, 0f ) ));
			float det = gx.x * gy.y - gx.y * gy.x;
			float minor2 = det * det / max( major2, 1e-24f );
			footprint = max( sqrt( max( minor2, major2 / 64f ) ), distance * pixelAngle * 0.25f / texelMetres );
		}
		else
		{
			var facet = cross( dpdx, dpdy );
			facet = dot( facet, facet ) > 1e-30f ? facet.Normal : relative.Normal;
			footprint = max( distance * pixelAngle, 0.0001f ) / max( abs( dot( facet, ray ) ), 0.2f ) / texelMetres;
		}
		// Atlas-space gradients of level 0 (anisotropic fetches only); each level halves them.
		var size = new Vector2( CacheStride, CacheStride * CacheLevels );
		Vector4 albedo, detail;
		float weight = cache.CacheLayers( p, log2( max( footprint, 1e-6f ) ), gx / size, gy / size, !vegetated, out albedo, out detail );
		sample.Weight = weight;
		sample.NormalWeight = weight;
		sample.Albedo = new Vector3( albedo.x, albedo.y, albedo.z );
		sample.Rough = albedo.w;
		// The pages' normal carries F0 in its length (ShadeMaterialCache): decode it, then the normal at the pages' share.
		var pageNormal = new Vector3( detail.x, detail.y, detail.z );
		float stretch = weight > 1e-6f ? pageNormal.Length / weight : 1f;
		sample.F0 = clamp( (stretch - 1f) / 8f, 0f, 0.12f );
		sample.Normal = pageNormal / max( stretch, 1e-6f );
		sample.Ao = detail.w;
		return sample;
	}

	/// <summary>The ground material at a pixel of the observed body (PlanetTerrain.ShadeSolidRelative): the cache's pages
	/// over the untextured average. Any other body, and a cache that is not ready, get the average alone: their footprints
	/// are beyond the scanned detail. A sample the caller already took (GroundPixel) is used as is.</summary>
	public static Surf CachedMaterial( PlanetGeography cache, Terrain terrain, PlanetSurfaceBody body, Vector3 relative, Vector3 normal, Vector3 ray, float distance, float pixelAngle, Vector4 biome, MaterialCacheSample sample )
	{
		var dpdx = dFdx( relative );
		var dpdy = dFdy( relative );
		bool provided = sample.Provided;
		if ( !provided ) sample = CacheSample( cache, body.Id, body.HasVegetation, relative, ray, distance, pixelAngle );
		// A pixel the pages cover (their share within 1/1000 of all of it) reads the whole material from them, F0 included,
		// and runs none of the untextured chain: its share of the result is below what a colour channel resolves, while the
		// chain (the ground's layers, the biomes' noises, the sites' topology and roads, the canopy map) is a dozen fetches
		// and hundreds of operations per pixel. Only pixels a page window's edge or the coarsest level's reach leaves
		// partly uncovered still blend the chain under the pages.
		bool covered = sample.Weight >= 0.999f && sample.NormalWeight >= 0.999f;
		Surf surface = new Surf();
		surface.Albedo = Vector3.Zero; surface.Rough = 0f; surface.N = normal; surface.Ao = 0f; surface.F0 = sample.F0; surface.Film = 0f;
		if ( !covered )
		{
			// The ground's masks from the map-texel normal, as every cache level decided them: the average under the pages
			// is the same ground as the pages (only where it shows: a full page share hides it).
			var decision = normal;
			if ( cache.IsValid() )
			{
				var planet = PlanetSpace.FindBody( body.Id );
				if ( planet.IsValid() ) decision = DecisionNormal( cache.PrepareBodyQuery( planet ), relative.Normal, relative.Length - body.Radius );
			}
			surface = terrain.SolidMaterialGrad( body, relative, normal, decision, ray, distance, pixelAngle, biome, dpdx, dpdy, false );
			if ( body.HasVegetation && cache.IsValid() && cache.CanopyBody == body.Id )
				surface.Albedo = CanopyAverage( cache, relative, normal, ray, distance, pixelAngle, surface.Albedo, ref surface.Rough );
			if ( sample.Weight > 0f ) surface.F0 = mix( surface.F0, sample.F0, sample.Weight );
		}
		float average = covered ? 0f : 1f - sample.Weight, flat = covered ? 0f : 1f - sample.NormalWeight;
		surface.Albedo = sample.Albedo + surface.Albedo * average;
		surface.Rough = sample.Rough + surface.Rough * average;
		surface.Ao = sample.Ao + surface.Ao * flat;
		// A caller that took the sample (GroundPixel) already built its normal from the pages.
		if ( !provided && sample.NormalWeight > 0f ) surface.N = (sample.Normal + normal * flat).Normal;
		return surface;
	}
}

/// <summary>PlanetGeography.CacheSample's result: weighted sums of the cached attributes and their total weight.</summary>
public struct MaterialCacheSample
{
	/// <summary>The caller looked the cache up; otherwise CachedMaterial does.</summary>
	public bool Provided;
	/// <summary>Shares of the pages in albedo and roughness, and in the normal and occlusion (the rest: the average and
	/// the pixel's own normal).</summary>
	public float Weight;
	public float NormalWeight;
	public Vector3 Albedo;
	public float Rough;
	public Vector3 Normal;
	public float Ao;
	/// <summary>The pages' F0 (carried in the stored normal's length).</summary>
	public float F0;
}
