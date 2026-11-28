using static Sandbox.Gpu.Glsl;

/// <summary>One displaced, cached surface per solid body. The same map serves orbit, ground and collision.
/// Drawn as procedural virtual geometry ("virtualGrid" mesh): the GPU selects body-fixed 16x16-cell tiles of the
/// octahedral map from orbit down to the ground, culls them, and stitches LOD edges crack-free.</summary>
// Order 29: after bodies, geography and the cameras (unchanged inputs), before the ocean (30): its fragments under
// land then fail the early depth test instead of being shaded and covered.
[Title( "Planet surface globe" ), Category( "Island" ), Order( 29 )]
public sealed class PlanetGlobeTerrain : GpuComponent
{
	public const int Size = 512;
	public const int Grid = 128;
	// The scene gives each body's cache a distinct image name; body count is not a shader constant.
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Map { get; set; } = "image:surface-default:512x512";
	/// <summary>Profiling switch, never authored: 1 flat colour after coverage.</summary>
	[Property] public int Experiment { get; set; }
	[Local] public bool Ready;
	[Local] public bool DrawEnabled;
	[Local] public int BakeCount;
	[Local] public int Bakes;
	[Local] int CachedSeed;
	[Local] int CachedKind;
	[Local] int CachedStyle;
	[Local] float CachedRadius;
	[Local] float CachedHeight;
	[Local] bool CachedAuthored;
	[Local] float CachedThreshold;
	[Local] public uint SlopeBits;
	[Shared( 128 )] uint[] SlopeLanes;
	// Per-frame virtual-geometry tile bounds of the observed body, levels 0..7 (PlanetGeography's tile layout):
	// xyz centre and radius in s&box units (negative radius: not drawn), and the LOD error.
	[Local] public int TileBoundsCount;
	[Local] public int TileBoundsFrame;
	[Buffer( PlanetGeography.TileCount )] public Vector4[] TileSpheres;
	// x: LOD error at the tile's level; y (level-7 tiles only): the error of their level-8 descendants.
	[Buffer( PlanetGeography.TileCount )] public Vector2[] TileErrors;
	public const int OtherBodyTileLevels = 6;
	public Vector4 TileSphere( int index ) => TileSpheres[index];
	public Vector2 TileError( int index ) => TileErrors[index];

	public static Vector2 Coordinates( Vector3 direction )
	{
		var n = direction / max( abs( direction.x ) + abs( direction.y ) + abs( direction.z ), 1e-12f );
		var p = new Vector2( n.x, n.z );
		if ( n.y < 0f ) p = new Vector2( (1f - abs( p.y )) * (p.x >= 0f ? 1f : -1f), (1f - abs( p.x )) * (p.y >= 0f ? 1f : -1f) );
		return p * 0.5f + 0.5f;
	}
	public static Vector3 Direction( Vector2 uv )
	{
		var p = uv * 2f - 1f;
		var n = new Vector3( p.x, 1f - abs( p.x ) - abs( p.y ), p.y );
		if ( n.y < 0f ) n = new Vector3( (1f - abs( p.y )) * (p.x >= 0f ? 1f : -1f), n.y, (1f - abs( p.x )) * (p.y >= 0f ? 1f : -1f) );
		return n.Normal;
	}
	/// <summary>Angular length of one real mesh cell, from the local octahedral-map Jacobian.
	/// Vertex metadata interpolates this body-fixed metric; no fragment LOD search is needed.</summary>
	public static float NormalCellSpan( Vector2 uv, float gridStep )
	{
		var p = uv * 2f - 1f;
		float sx = p.x >= 0f ? 1f : -1f, sz = p.y >= 0f ? 1f : -1f;
		var v = new Vector3( p.x, 1f - abs( p.x ) - abs( p.y ), p.y );
		var du = new Vector3( 2f, -2f * sx, 0f );
		var dv = new Vector3( 0f, -2f * sz, 2f );
		if ( v.y < 0f )
		{
			v = new Vector3( (1f - abs( p.y )) * sx, v.y, (1f - abs( p.x )) * sz );
			du = new Vector3( 0f, -2f * sx, -2f * sx * sz );
			dv = new Vector3( -2f * sx * sz, -2f * sz, 0f );
		}
		float length2 = dot( v, v ), a = dot( v, du ), b = dot( v, dv );
		// Both unfolded octahedral derivatives have squared length eight.
		return sqrt( max( 8f * length2 - min( a * a, b * b ), 0f ) ) * gridStep / (length2 * Grid);
	}
	public Vector4 Sample( Vector3 direction ) => Map.SampleLinear( (Coordinates( direction ) * (Size - 3f) + 1.5f) / Size );
	public float MaxSlope() => uintBitsToFloat( SlopeBits ) * 1.02f + 0.001f;
	public Vector3 Normal( Vector3 direction, float radius )
	{
		return NormalFiltered( direction, radius, Sample( direction ).x, 0f );
	}
	public Vector3 NormalFiltered( Vector3 direction, float radius, float height, float cellSpan )
	{
		float e = 1f / (Size - 3f);
		float radial = max( radius + height, radius * 0.1f );
		float wide = smoothstep( e, e * 2f, cellSpan );
		var fine = direction;
		if ( wide < 1f )
		{
			// Preserve the existing finest-cache normal exactly. Its tiny basis seam must not
			// be amplified by widening this orientation-dependent central-difference stencil.
			var right = cross( direction, abs( direction.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f ) ).Normal;
			var forward = cross( right, direction ).Normal;
			float dx = Sample( (direction + right * e).Normal ).x - Sample( (direction - right * e).Normal ).x;
			float dz = Sample( (direction + forward * e).Normal ).x - Sample( (direction - forward * e).Normal ).x;
			fine = (direction - (right * dx + forward * dz) / (2f * e * radial)).Normal;
		}
		if ( wide <= 0f ) return fine;
		// A fixed tetrahedron has no latitude or pole cut. Project each offset onto the
		// tangent plane; its four outer products sum to 4I, recovering the height gradient.
		// The scale gives the same mean squared tangent radius as the central stencil.
		float span = max( e, cellSpan ) * 0.70710678f;
		Vector3 a = new Vector3( 1f, -1f, -1f ), b = new Vector3( -1f, -1f, 1f );
		Vector3 c = new Vector3( -1f, 1f, -1f ), d = new Vector3( 1f, 1f, 1f );
		var gradient = (a * Sample( (direction + (a - direction * dot( a, direction )) * span).Normal ).x
			+ b * Sample( (direction + (b - direction * dot( b, direction )) * span).Normal ).x
			+ c * Sample( (direction + (c - direction * dot( c, direction )) * span).Normal ).x
			+ d * Sample( (direction + (d - direction * dot( d, direction )) * span).Normal ).x) / (4f * span);
		gradient -= direction * dot( direction, gradient );
		var filtered = (direction - gradient / radial).Normal;
		return wide >= 1f ? filtered : mix( fine, filtered, wide ).Normal;
	}
	/// <summary>Body-fixed octahedral vertices. The observer changes projection, never the sampled geography.</summary>
	public static Vector3 CapDirection( PlanetFrame frame, Vector2 uv ) => Direction( uv );
	public static Vector2 TriangleCorner( uint triangle, uint corner )
	{
		if ( triangle % 2u == 0u ) return corner == 0u ? Vector2.Zero : corner == 1u ? new Vector2( 0f, 1f ) : new Vector2( 1f, 0f );
		return corner == 0u ? new Vector2( 0f, 1f ) : corner == 1u ? new Vector2( 1f, 1f ) : new Vector2( 1f, 0f );
	}
	public static Vector2 TriangleUv( uint index )
	{
		uint triangle = index / 3u, cell = triangle / 2u;
		return (new Vector2( cell % Grid, cell / Grid ) + TriangleCorner( triangle, index % 3u )) / Grid;
	}
	/// <summary>The unfolded chart has an antipodal cut. Cull complete independent triangles before
	/// projection so a triangle across that cut cannot cover the entire viewport.</summary>
	public static bool TriangleVisibleIn( PlanetFrame frame, Vector2 a, Vector2 b, Vector2 c )
	{
		if ( frame.CurvatureRadius == frame.PhysicalRadius ) return true;
		var up = PlanetSpace.CanonicalToSpin( frame, frame.TangentUp );
		return min( dot( Direction( a ), up ), min( dot( Direction( b ), up ), dot( Direction( c ), up ) ) ) > -0.8f;
	}
	/// <summary>An actual coarse vertex in rendered world space, before the rasterizer interpolates its triangle.</summary>
	public Vector3 VertexPointIn( PlanetBody body, PlanetFrame frame, Vector2 uv, bool active )
	{
		var up = Direction( uv );
		float height = active ? PlanetGeography.SampleCachedDirection( body, up ).x : Sample( up ).x;
		if ( !active && body.HasOcean ) height = max( height, 0f );
		var relative = up * (body.SafeRadius() + height);
		return active ? PlanetSpace.BodyRelativeToWorldIn( frame, relative ) : PlanetSpace.CanonicalToWorldRigidIn( frame, body.FromRelative( relative ) );
	}
	/// <summary>Exact native strip diagonal, interpolated after projection into the rendered world.</summary>
	public Vector3 TrianglePointIn( PlanetBody body, PlanetFrame frame, Vector2 grid )
	{
		var cell = floor( grid );
		var f = grid - cell;
		var b = VertexPointIn( body, frame, (cell + new Vector2( 0f, 1f )) / Grid, true );
		var c = VertexPointIn( body, frame, (cell + new Vector2( 1f, 0f )) / Grid, true );
		if ( f.x + f.y <= 1f )
		{
			var a = VertexPointIn( body, frame, cell / Grid, true );
			return a * (1f - f.x - f.y) + b * f.y + c * f.x;
		}
		var d = VertexPointIn( body, frame, (cell + new Vector2( 1f, 1f )) / Grid, true );
		return b * (1f - f.x) + c * (1f - f.y) + d * (f.x + f.y - 1f);
	}
	protected override void OnUpdate()
	{
		var body = GameObject.Get<PlanetBody>();
		BakeCount = 0;
		DrawEnabled = body.IsValid() && body.Active && body.HasSurface;
		if ( !DrawEnabled ) { GameObject.Visible = false; return; }
		float radius = body.SafeRadius(), height = body.SurfaceHeightLimit;
		// Only continental geometry depends on sea level. Rocky caches remain valid when that setting changes.
		var geography = Scene.First<PlanetGeography>();
		float threshold = body.Kind == 0 ? (geography.IsValid() ? geography.SeaThreshold : PlanetGeography.DefaultSeaThreshold) : 0f;
		if ( !Ready || CachedSeed != body.Seed || CachedKind != body.Kind || CachedStyle != body.MaterialStyle || CachedRadius != radius || CachedHeight != height || CachedAuthored != body.AuthoredLand || CachedThreshold != threshold )
		{
			CachedSeed = body.Seed; CachedKind = body.Kind; CachedStyle = body.MaterialStyle;
			CachedRadius = radius; CachedHeight = height; CachedAuthored = body.AuthoredLand;
			CachedThreshold = threshold;
			BakeCount = Size * Size; SlopeBits = 0u; Ready = false; Bakes++;
		}
		var frame = PlanetSpace.Frame();
		var origin = PlanetSpace.WorldToCanonicalRigidIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) );
		float pixelAngle = 2f * tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / max( iResolution.y, 1f );
		DrawEnabled = radius / max( (body.Center - origin).Length * pixelAngle, 1e-8f ) >= 1.25f;
		WorldPosition = Isl.ToSbox( PlanetSpace.CanonicalToWorldRigidIn( frame, body.Center ) );
		GameObject.CurvedBounds = false;
		GameObject.Visible = DrawEnabled;
		TileBoundsCount = !DrawEnabled || !Ready ? 0 : frame.ObserverBodyId == body.BodyId ? PlanetGeography.TileCount : PlanetGeography.TileOffset( OtherBodyTileLevels );
	}
	/// <summary>Every tile of levels 0..7 of the observed body, bounded after the cameras moved and before selection.</summary>
	[Kernel( Threads = PlanetGeography.TileCount, Local = 64, Stage = KernelStage.Frame, Count = nameof( TileBoundsCount ) )]
	void BuildTileBounds( uint id )
	{
		int level = 0;
		for ( int next = 1; next < PlanetGeography.TileLevels && (int)id >= PlanetGeography.TileOffset( next ); next++ ) level = next;
		int n = 1 << level, local = (int)id - PlanetGeography.TileOffset( level );
		var low = new Vector2( local % n, local / n ) / n;
		Vector4 sphere; float error;
		float cells = (float)(PlanetGlobeTerrain.TileCellsPerSide << level);
		bool visible = PlanetVirtualBounds.TileCore( this, level, low, low + 1f / n, cells, -1f, out sphere, out error );
		// Level-8 descendants share this sphere (it contains each of theirs) and this tile's level-8 error (the pyramid's
		// leaf w: one value for all four). Selection projects that error over this sphere, which is never farther from
		// the eye than a child's own: conservative, as UE5's LOD bounds contain their children's. (It rescaled the error
		// by one representative child's distance, the low corner's; a child nearer the eye than that one was measured
		// too far away and under-refined, by up to 6x within ten metres.) The density cap measures from this sphere too.
		float finer = 0f;
		if ( level == PlanetGeography.TileLevels - 1 && visible )
		{
			Vector4 childSphere;
			var eye = Isl.FromSbox( Camera.Main.WorldPosition );
			float near = max( (Isl.FromSbox( new Vector3( sphere.x, sphere.y, sphere.z ) ) - eye).Length - sphere.w * Isl.Inch, 0f );
			float childError;
			if ( PlanetVirtualBounds.TileCore( this, level + 1, low, low + 0.5f / n, cells * 2f, near, out childSphere, out childError ) )
				finer = childError;
		}
		TileSpheres[id] = visible ? sphere : new Vector4( 0f, 0f, 0f, -1f );
		TileErrors[id] = new Vector2( error, finer );
		if ( id == 0u ) TileBoundsFrame = Time.Frame;
	}
	public const int TileCellsPerSide = 16;
	[Kernel( Threads = Size * Size, Local = 128, Stage = KernelStage.Frame, Count = nameof( BakeCount ) )]
	void Bake( uint id )
	{
		var cell = new Vector2Int( (int)(id % Size), (int)(id / Size) );
		var uv = (new Vector2( cell.x, cell.y ) - 1f) / (Size - 3f);
		Map.Store( cell, PlanetGeography.AuthoredField( GameObject.Get<PlanetBody>(), Direction( uv ) ) );
	}
	[Kernel( Threads = Size * Size, Local = 128, Stage = KernelStage.Frame, Count = nameof( BakeCount ) )]
	void Bound( uint id )
	{
		int x = (int)(id % Size), y = (int)(id / Size), lane = (int)(id % 128u);
		float slope = 0f;
		if ( x < Size - 1 && y < Size - 1 )
		{
			float a = Map.Load( new Vector2Int( x, y ) ).r, b = Map.Load( new Vector2Int( x + 1, y ) ).r;
			float c = Map.Load( new Vector2Int( x, y + 1 ) ).r, d = Map.Load( new Vector2Int( x + 1, y + 1 ) ).r;
			var delta = new Vector2( max( abs( b - a ), abs( d - c ) ), max( abs( c - a ), abs( d - b ) ) );
			slope = delta.Length * (Size - 3f) / max( CachedRadius, 0.1f );
		}
		SlopeLanes[lane] = floatBitsToUint( slope );
		Kernel.Barrier();
		if ( lane == 0 )
		{
			uint largest = 0u;
			for ( int i = 0; i < 128; i++ ) largest = max( largest, SlopeLanes[i] );
			Atomic.Max( ref SlopeBits, largest );
		}
		if ( id == 0 ) Ready = true;
	}
	/// <summary>Virtual-grid level-0 tiles have 16 cells; level 3 is the former 128-cell globe lattice.</summary>
	public static float TileStep( uint index ) => exp2( 3f - (float)(index >> 28) );

	[Draw( TwoSided = true )]
	GeometryBounds GroundBounds( in GeometryBounds bounds ) => PlanetVirtualBounds.Tile( this, bounds );

	[Draw( TwoSided = true )]
	VertexOutput GroundVertex( in Vertex vertex )
	{
		var body = GameObject.Get<PlanetBody>();
		if ( !Ready || !DrawEnabled || !body.IsValid() ) return Render.Project( new Vector3( 0f, 0f, 0f ) );
		// A body-fixed lattice point: the engine already snapped stitched LOD edges onto the coarser lattice, so
		// every tile sharing this point evaluates it at the same uv and level.
		var uv = vertex.Uv;
		float step = TileStep( vertex.Index );
		var frame = PlanetSpace.Frame();
		bool active = frame.ObserverBodyId == body.BodyId;
		var world = VertexPointIn( body, frame, uv, active );
		// Position only: the pixel's normal comes from the ground's data at its screen footprint, never from the mesh's
		// level (UE5's landscape: shading never depends on the LOD), so a tile refining moves no light.
		return Render.Project( Isl.ToSbox( world ), Isl.DirToSbox( Direction( uv ) ) );
	}
	// Deferred: the material and its lighting run once per visible pixel (the tile grid is refined to pixel-size cells, so a
	// forward raster shaded mostly helper lanes); the capture keeps the coverage discard below.
	[Draw( TwoSided = true, Deferred = true )]
	Color GroundPixel( in Surface surface )
	{
		if ( !Ready || !DrawEnabled ) Render.Discard();
		var body = GameObject.Get<PlanetBody>();
		if ( !body.IsValid() ) Render.Discard();
		var frame = PlanetSpace.Frame();
		bool active = frame.ObserverBodyId == body.BodyId;
		var world = Isl.FromSbox( surface.Position );
		if ( Render.IsShadowPass || Render.IsDepthPass )
		{
			// Coverage only: the sea-level discard is the one material decision that changes the silhouette.
			if ( active && body.HasOcean && PlanetSpace.ToLocalIn( frame, world ).y < -0.65f ) Render.Discard();
			return new Color( 1f, 1f, 1f, 1f );
		}
		var relative = active ? PlanetSpace.WorldToBodyRelativeIn( frame, world ) : body.ToRelative( PlanetSpace.WorldToCanonicalRigidIn( frame, world ) );
		var up = relative.Normal;
		var geography = active ? Scene.First<PlanetGeography>() : GameObject.None.Get<PlanetGeography>();
		bool cached = active && geography.IsValid();
		// One material for every distance (no near window, no far variant): what a point looks like depends on the point
		// and the pixel's footprint alone, never on where the camera is or which level the mesh drew.
		if ( Experiment == 1 ) return new Color( 0.5f, 0.45f, 0.4f, 1f );
		// The sea-level discard of the depth pass, exactly (depth-equal shading must cover what the depth pass kept).
		if ( cached && body.HasOcean && PlanetSpace.ToLocalIn( frame, world ).y < -0.65f ) Render.Discard();
		var query = cached ? geography.PrepareBodyQuery( body ) : new PlanetGeographyQuery();
		// The observed body's radius as the frame carries it (the same value: IslandPlanet sets FrameBaseRadius = SafeRadius()):
		// one expression here and in ShadeSolidRelative, so the chart unfolding (its atan) is done once per pixel, not thrice.
		float radius = active ? frame.PhysicalRadius : body.SafeRadius();
		var field = Vector4.Zero;
		bool authoredNormal = false;
		// Authored land (its region of the body, wherever the camera is): the chart's authored data and its tetrahedron normal.
		if ( cached && body.AuthoredLand && up.y > cos( 450f / radius ) )
		{
			var chart = PlanetSpace.ToLocalAt( relative - new Vector3( 0f, radius, 0f ), radius );
			field = PlanetGeography.SampleCachedChartIn( query, new Vector2( chart.x, chart.z ) );
			authoredNormal = max( abs( chart.x ), abs( chart.z ) ) < 450f;
		}
		else field = cached ? PlanetGeography.CachedDirectionIn( query, up ) : Sample( up );
		var eye = active ? PlanetSpace.WorldToBodyRelativeIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) )
			: body.ToRelative( PlanetSpace.WorldToCanonicalRigidIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) ) );
		var segment = relative - eye;
		var ray = segment.Normal;
		float distance = segment.Length;
		// The pixel's footprint on the ground as an angle at the body's centre: the normal's filter width, as UE5 picks a
		// landscape normal mip from the screen derivatives (stretched where the ground is seen at a grazing angle).
		float footprint = distance * Render.PixelAngle / max( abs( dot( up, ray ) ), 0.2f );
		float span = 2f * footprint / max( radius + field.x, 1f );
		// The observed body's material cache: its pages carry the finished normal (the geometry at the texel's footprint
		// with the scans' detail on it); the rest of the pixel takes the ground's own normal at the same footprint.
		var materialCache = cached ? PlanetGeography.CacheSample( geography, body.BodyId, body.HasVegetation, relative, ray, distance, Render.PixelAngle )
			: new MaterialCacheSample();
		Vector3 normal;
		if ( cached )
		{
			var fine = materialCache.Normal;
			if ( materialCache.NormalWeight < 1f )
			{
				Vector3 own;
				if ( authoredNormal )
					own = PlanetSpace.WorldNormalToBodyRelativeIn( frame, world, PlanetTerrain.SurfaceNormalIn( frame, query, world, distance * Render.PixelAngle * 0.6f ) );
				else own = PlanetGeography.NormalFilteredIn( query, up, field.x, span );
				fine += own * (1f - materialCache.NormalWeight);
			}
			normal = fine.Normal;
		}
		else normal = NormalFiltered( up, radius, field.x, span );
		// One ShadeSolidRelative expansion. The inactive branch is exactly what ShadeSolidBody passes it: the body's
		// frame and the canonical point re-expressed relative to the body centre.
		var shadeFrame = active ? frame : PlanetSpace.FrameForBody( frame, body.BodyId );
		var shadeRelative = relative;
		var color = PlanetTerrain.ShadeSolidRelative( body, shadeFrame, shadeRelative, normal, ray, distance, field, materialCache );
		if ( !active )
		{
			// Another world is seen through the observer's own sky: its clouds first, then its haze (as PlanetBodiesDraw's
			// far bodies). Beyond the orbital blend the camera is above that sky.
			float orbital = PlanetSky.OrbitalBlend();
			if ( orbital < 1f )
			{
				var worldRay = (world - Isl.FromSbox( Render.CameraPosition )).Normal;
				var seen = color;
				var sky = Scene.First<Sky>();
				if ( sky.IsValid() ) seen = sky.CloudOver( seen, worldRay, 1e9f );
				color = mix( Light.Fog( Weather.Read(), seen, distance, worldRay ), color, orbital );
			}
		}
		return new Color( color.x, color.y, color.z, 1f );
	}
}
