using static Sandbox.Gpu.Glsl;

/// <summary>
/// The land tile (docs/one-world.md): every land is built the way the island was built, and this is its
/// ground. Its height is baked by a kernel into a 2048 x 2048 RGBA32F image over [-320, 320]^2 m of the tile's chart
/// (0.31 m texels): r = height, g = vegetation, b, a = the slope dh/dx, dh/dz (smoothly filtered normals). The tile's
/// systems read it (<see cref="TerrainRadiance"/>'s probes, <see cref="CoastalOcclusion"/>,
/// <see cref="Sand"/>, <see cref="BioTide"/>).
///
/// The tile's chart is the azimuthal chart about the tile's centre on its body, oriented by the minimal rotation from
/// the body's +Y, so a tile at the +Y pole uses the body's own chart. Queries take the body's chart and convert at the
/// boundary (<see cref="ToTile"/>): at the pole that is the identity, so the first island is bit-identical.
/// </summary>
[Title( "Land Tile Terrain" ), Category( "Island" ), Icon( "terrain" ), RenderOrder( 10 )]
public sealed partial class Terrain : GpuComponent
{
	const int N = 2048;

	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Bake { get; set; } = "image:terrain:2048x2048";

	/// <summary>
	/// The biome map (1024 x 1024 over the same square), like Tsushima's growth masks: x = fields of tall plumed grass
	/// (kans grass, the tropics' pampas), y = flower fields, z = each flower field's colour, w = spare.
	/// </summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Biome { get; set; } = "image:biome:1024x1024";
	const int NB = 1024;

	[Local] public int BakeCount = N * N;   // the bake runs on the first tick only
	[Local] public int BiomeCount = NB * NB;
	/// <summary>Smooth value noise in a texture (one filtered fetch instead of four hashes): FastNoise.</summary>
	[Property, Filter( "linear" ), Wrap( "repeat" )] public Texture NoiseTex { get; set; } = "image:noise:256x256";
	[Local] public int NoiseCount = 256 * 256;
	[Local] public int Ticks;

	// ---- the land tile ---------------------------------------------------------------------------------------------
	/// <summary>The tile's centre on its body (a body-fixed unit direction) and its chart's axes there (body-fixed).</summary>
	[Local] public Vector3 TileCentre = new Vector3( 0f, 1f, 0f );
	[Local] public Vector3 TileRight = new Vector3( 1f, 0f, 0f );
	[Local] public Vector3 TileForward = new Vector3( 0f, 0f, 1f );
	/// <summary>The tile sits at the body's +Y pole: its chart is the body's chart and every conversion is the identity.</summary>
	[Local] public bool TileAtPole = true;
	/// <summary>The body the tile lies on (its land's data, and where the tile systems run).</summary>
	[Local] public int TileBodyId = -1;
	/// <summary>The camera's active body is the tile's body: the tile systems run (the data condition that replaced
	/// "is this the island").</summary>
	public bool OnTileBody()
	{
		var body = PlanetSpace.ActiveBody();
		return !body.IsValid() || body.BodyId == TileBodyId;
	}
	/// <summary>The camera is on the land tile's body (static form for the shared lighting code).</summary>
	public static bool CameraOnTile()
	{
		var tile = Scene.First<Terrain>();
		return tile.IsValid() && tile.OnTileBody();
	}
	/// <summary>A body is the land tile's body and the camera is on it.</summary>
	public static bool IsTileBody( PlanetBody body )
	{
		var tile = Scene.First<Terrain>();
		return tile.IsValid() && body.IsValid() && body.BodyId == tile.TileBodyId && tile.OnTileBody();
	}
	/// <summary>Increments whenever the tile moves: the tile systems re-derive their grids.</summary>
	[Local] public int TileGeneration;
	/// <summary>A body-chart point (metres, xz on the ground) in the tile's chart.</summary>
	public Vector2 ToTile( Vector2 chart )
	{
		if ( TileAtPole ) return chart;
		float radius = PlanetSpace.BaseRadius();
		var d = (PlanetSpace.ToWorldAt( new Vector3( chart.x, 0f, chart.y ), radius ) + new Vector3( 0f, radius, 0f )).Normal;
		var local = PlanetSpace.ToLocalAt( new Vector3( dot( d, TileRight ), dot( d, TileCentre ), dot( d, TileForward ) ) * radius - new Vector3( 0f, radius, 0f ), radius );
		return new Vector2( local.x, local.z );
	}
	/// <summary>A tile-chart point in the body's chart.</summary>
	public Vector2 FromTile( Vector2 tile )
	{
		if ( TileAtPole ) return tile;
		float radius = PlanetSpace.BaseRadius();
		var t = (PlanetSpace.ToWorldAt( new Vector3( tile.x, 0f, tile.y ), radius ) + new Vector3( 0f, radius, 0f )).Normal;
		var d = TileRight * t.x + TileCentre * t.y + TileForward * t.z;
		var local = PlanetSpace.ToLocalAt( d * radius - new Vector3( 0f, radius, 0f ), radius );
		return new Vector2( local.x, local.z );
	}
	/// <summary>A body-chart point with height (x, y, z) in the tile's chart (the height is the same in both).</summary>
	public Vector3 ToTile3( Vector3 chart ) { if ( TileAtPole ) return chart; var t = ToTile( new Vector2( chart.x, chart.z ) ); return new Vector3( t.x, chart.y, t.y ); }
	public Vector3 FromTile3( Vector3 tile ) { if ( TileAtPole ) return tile; var c = FromTile( new Vector2( tile.x, tile.z ) ); return new Vector3( c.x, tile.y, c.y ); }
	/// <summary>The two charts' local axes differ by a turn about the vertical: the angle from the body chart's x axis to
	/// the tile chart's at a body-chart point (0 at the pole).</summary>
	public float Twist( Vector2 chart )
	{
		if ( TileAtPole ) return 0f;
		var a = ToTile( chart ); var b = ToTile( chart + new Vector2( 1f, 0f ) );
		var x = b - a;
		return atan( x.y, x.x );
	}
	/// <summary>A body-chart direction at a body-chart point, in the tile chart's axes (and back).</summary>
	public Vector3 DirToTile( Vector2 chart, Vector3 d )
	{
		if ( TileAtPole ) return d;
		float a = Twist( chart ), c = cos( a ), s = sin( a );
		return new Vector3( d.x * c - d.z * s, d.y, d.x * s + d.z * c );
	}
	public Vector3 DirFromTile( Vector2 chart, Vector3 d )
	{
		if ( TileAtPole ) return d;
		float a = -Twist( chart ), c = cos( a ), s = sin( a );
		return new Vector3( d.x * c - d.z * s, d.y, d.x * s + d.z * c );
	}

	/// <summary>The land's own data at a tile point: height and vegetation from the authored functions (the island's
	/// content) where the tile holds them.</summary>
	float GroundHeight( Vector2 tile )
	{
		var chart = FromTile( tile );
		if ( Authored( chart ) ) return Isl.Height( chart );
		var body = PlanetSpace.FindBody( TileBodyId );
		return PlanetGeography.SampleCachedDirection( body, ChartDirection( chart ) ).x;
	}
	float GroundGrowth( Vector2 tile, float height )
	{
		var chart = FromTile( tile );
		if ( Authored( chart ) ) return Isl.VegMask( chart, height );
		if ( height < 0.6f ) return 0f;
		var g = Ground.At( PlanetSpace.FindBody( TileBodyId ), ChartDirection( chart ) );
		// The tile's grass grows where the ground is its green grass layer, as on the island: dry steppe, tundra and
		// soil keep their own ground and the field's clumps.
		return Math.Clamp( g.Grass, 0f, 1f );
	}
	/// <summary>The body holds authored ground (content: the island's Isl functions) at this body-chart point.</summary>
	bool Authored( Vector2 chart )
	{
		var body = PlanetSpace.FindBody( TileBodyId );
		return (!body.IsValid() || body.AuthoredLand) && abs( chart.x ) < Isl.TerrExt && abs( chart.y ) < Isl.TerrExt;
	}
	static Vector3 ChartDirection( Vector2 chart )
	{
		float radius = PlanetSpace.BaseRadius();
		return (PlanetSpace.ToWorldAt( new Vector3( chart.x, 0f, chart.y ), radius ) + new Vector3( 0f, radius, 0f )).Normal;
	}

	/// <summary>The tile lattice: TileCells x TileCells octahedral cells per body (an odd count, so the body's +Y pole is a
	/// cell centre and the first island an ordinary lattice tile), about TileStep metres apart.</summary>
	public const float TileStep = 200f;
	[Local] public int TileCells;
	[Local] public int TileCellX = -1;
	[Local] public int TileCellY = -1;

	protected override void OnFixedUpdate()
	{
		if ( Ticks > 0 ) { BakeCount = 0; BiomeCount = 0; NoiseCount = 0; }
		Ticks++;
		FollowCamera();
	}

	/// <summary>The tile is the lattice cell under the camera on the body it stands on; it moves (and re-bakes) once the
	/// camera is well into another cell. Every land gets the tile, and with it the tile systems.</summary>
	void FollowCamera()
	{
		var body = PlanetSpace.ActiveBody();
		if ( !body.IsValid() || !body.HasSurface ) return;
		float radius = body.SafeRadius();
		int cells = Math.Max( 1, (int)round( 3.545f * radius / TileStep ) );
		if ( cells % 2 == 0 ) cells++;
		var frame = PlanetSpace.Frame();
		var up = PlanetSpace.WorldToBodyRelativeIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) ).Normal;
		bool sameBody = body.BodyId == TileBodyId && cells == TileCells && TileCellX >= 0;
		// Stay while the camera is within 0.85 TileStep of the tile's centre (the tile reaches Isl.TerrExt = 320 m, so
		// it always covers 150 m ahead), then take the nearest lattice centre: no flip-flop on a cell edge, and a whole
		// island of ~150 m radius stays on one tile.
		if ( sameBody && MathF.Acos( Math.Clamp( dot( up, TileCentre ), -1f, 1f ) ) * radius < 0.85f * TileStep ) return;
		var uv = PlanetGlobeTerrain.Coordinates( up );
		int ux = Math.Clamp( (int)floor( uv.x * cells ), 0, cells - 1 ), uy = Math.Clamp( (int)floor( uv.y * cells ), 0, cells - 1 );
		int cx = ux, cy = uy;
		float best = 1e9f;
		for ( int j = -1; j <= 1; j++ )
			for ( int i = -1; i <= 1; i++ )
			{
				int nx = Math.Clamp( ux + i, 0, cells - 1 ), ny = Math.Clamp( uy + j, 0, cells - 1 );
				float d = MathF.Acos( Math.Clamp( dot( up, PlanetGlobeTerrain.Direction( new Vector2( nx + 0.5f, ny + 0.5f ) / cells ) ), -1f, 1f ) );
				if ( d < best ) { best = d; cx = nx; cy = ny; }
			}
		if ( sameBody && cx == TileCellX && cy == TileCellY ) return;
		TileBodyId = body.BodyId; TileCells = cells; TileCellX = cx; TileCellY = cy;
		if ( cx == cells / 2 && cy == cells / 2 )
		{
			TileCentre = new Vector3( 0f, 1f, 0f ); TileRight = new Vector3( 1f, 0f, 0f ); TileForward = new Vector3( 0f, 0f, 1f );
			TileAtPole = true;
		}
		else
		{
			// the minimal rotation from +Y to the centre carries the body's x and z axes to the tile's
			var c = PlanetGlobeTerrain.Direction( new Vector2( cx + 0.5f, cy + 0.5f ) / cells ).Normal;
			var axis = cross( new Vector3( 0f, 1f, 0f ), c );
			float sine = axis.Length, cosine = c.y;
			var k = sine > 1e-6f ? axis / sine : new Vector3( 1f, 0f, 0f );
			TileRight = Rotate( new Vector3( 1f, 0f, 0f ), k, cosine, sine );
			TileForward = Rotate( new Vector3( 0f, 0f, 1f ), k, cosine, sine );
			TileCentre = c;
			TileAtPole = false;
		}
		TileGeneration++;
		BakeCount = N * N; BiomeCount = NB * NB;
	}
	static Vector3 Rotate( Vector3 v, Vector3 k, float cosine, float sine ) => v * cosine + cross( k, v ) * sine + k * (dot( k, v ) * (1f - cosine));

	[Kernel( Threads = N * N, Local = 256, Count = nameof( BakeCount ) )]
	void BakeHeights( uint id )
	{
		int x = (int)(id % N), y = (int)(id / N);
		var p = (new Vector2( x + 0.5f, y + 0.5f ) / N - 0.5f) * 2f * Isl.TerrExt;
		float h0 = GroundHeight( p );
		float e = 0.2f;
		float hx = GroundHeight( p + new Vector2( e, 0 ) ) - GroundHeight( p - new Vector2( e, 0 ) );
		float hz = GroundHeight( p + new Vector2( 0, e ) ) - GroundHeight( p - new Vector2( 0, e ) );
		Bake.Store( new Vector2Int( x, y ), new Vector4( h0, GroundGrowth( p, h0 ), hx / (2f * e), hz / (2f * e) ) );
	}

	[Kernel( Threads = NB * NB, Local = 256, Count = nameof( BiomeCount ) )]
	void BakeBiome( uint id )
	{
		int x = (int)(id % NB), y = (int)(id / NB);
		var p = (new Vector2( x + 0.5f, y + 0.5f ) / NB - 0.5f) * 2f * Isl.TerrExt;
		float h = GroundHeight( p );
		float veg = GroundGrowth( p, h );
		float e = 1f;
		float slope = new Vector2( GroundHeight( p + new Vector2( e, 0 ) ) - GroundHeight( p - new Vector2( e, 0 ) ), GroundHeight( p + new Vector2( 0, e ) ) - GroundHeight( p - new Vector2( 0, e ) ) ).Length / (2f * e);
		float gentle = 1f - smoothstep( 0.45f, 0.85f, slope );
		float pampas = veg * gentle * smoothstep( 0.5f, 0.64f, Isl.Fbm( p * 0.014f + 31f, 3 ) );
		float flowers = veg * gentle * smoothstep( 0.56f, 0.68f, Isl.Fbm( p * 0.022f + 57f, 3 ) ) * (1f - smoothstep( 0f, 0.3f, pampas ));
		// w: the hills' shadow (the sun never moves, so it's baked once)
		float sun = ShadowTile( new Vector3( p.x, h + 0.3f, p.y ) );
		Biome.Store( new Vector2Int( x, y ), new Vector4( pampas, flowers, Isl.Noise( p * 0.009f + 91f ), sun ) );
	}

	[Kernel( Threads = 256 * 256, Local = 256, Count = nameof( NoiseCount ) )]
	void BakeNoise( uint id )
	{
		var c = new Vector2Int( (int)(id % 256), (int)(id / 256) );
		NoiseTex.Store( c, new Vector4( Isl.Hash12( new Vector2( c.x, c.y ) ), 0f, 0f, 0f ) );
	}
	/// <summary>Smooth value noise (period 256) from one bilinear fetch, its cells smoothstep-interpolated like Isl.Noise.</summary>
	public float FastNoise( Vector2 x )
	{
		var i = floor( x );
		var f = x - i;
		var u = f * f * (3f - 2f * f);
		return NoiseTex.SampleLinear( (i + u + 0.5f) / 256f ).r;
	}
	public Vector4 BiomeAt( Vector2 p ) => Biome.SampleLinear( ToTile( p ) / (2f * Isl.TerrExt) + 0.5f );

	/// <summary>The baked height, vegetation and slope at a body-chart point (deep sea outside the tile). The slope is in
	/// the tile chart's axes; DirFromTile turns it.</summary>
	public Vector4 At( Vector2 p )
	{
		var v = AtTile( ToTile( p ) );
		if ( TileAtPole ) return v;
		// the slope is a gradient in the tile's axes: turn it into the body chart's
		float a = -Twist( p ), c = cos( a ), s = sin( a );
		return new Vector4( v.x, v.y, v.z * c - v.w * s, v.z * s + v.w * c );
	}
	public float HeightAt( Vector2 p ) => At( p ).x;
	/// <summary>The same at a tile-chart point (the tile systems' own grids).</summary>
	public Vector4 AtTile( Vector2 tile )
	{
		var uv = tile / (2f * Isl.TerrExt) + 0.5f;
		if ( uv.x < 0f || uv.y < 0f || uv.x > 1f || uv.y > 1f ) return new Vector4( -26f, 0f, 0f, 0f );
		return Bake.SampleLinear( uv );
	}
	public float HeightAtTile( Vector2 tile ) => AtTile( tile ).x;
	public Vector4 BiomeAtTile( Vector2 tile ) => Biome.SampleLinear( tile / (2f * Isl.TerrExt) + 0.5f );

	float HeightDistance( Vector3 p )
	{
		var terrain = At( new Vector2( p.x, p.z ) );
		return (p.y - terrain.x) / MathF.Sqrt( 1f + terrain.z * terrain.z + terrain.w * terrain.w );
	}
	float RenderHeightDistance( Vector3 p, float relief )
	{
		var terrain = At( new Vector2( p.x, p.z ) );
		float scale = terrain.x > 0f ? relief : 1f;
		return (p.y - terrain.x * scale) / MathF.Sqrt( 1f + (terrain.z * terrain.z + terrain.w * terrain.w) * scale * scale );
	}
	/// <summary>Heightfield solid with every CaveShelter excavation subtracted. Positive means traversable air.</summary>
	public float SolidDistance( Vector3 p ) => MathF.Max( HeightDistance( p ), -CaveShelter.VoidDistance( p ) );
	float TraceSolidDistance( CaveTrace trace, Vector3 p ) => MathF.Max( HeightDistance( p ), -CaveShelter.TraceDistance( trace, p ) );
	public Vector3 SolidNormal( Vector3 p )
	{
		const float e = 0.025f;
		var trace = CaveShelter.PrepareTrace();
		return new Vector3( TraceSolidDistance( trace, p + new Vector3( e, 0f, 0f ) ) - TraceSolidDistance( trace, p - new Vector3( e, 0f, 0f ) ),
			TraceSolidDistance( trace, p + new Vector3( 0f, e, 0f ) ) - TraceSolidDistance( trace, p - new Vector3( 0f, e, 0f ) ),
			TraceSolidDistance( trace, p + new Vector3( 0f, 0f, e ) ) - TraceSolidDistance( trace, p - new Vector3( 0f, 0f, e ) ) ).Normal;
	}
	// Carved pixels reuse the same cave parameters throughout their sun ray, just as primary rays do.
	float CarvedShadow( PlanetFrame frame, Vector3 p )
	{
		var trace = CaveShelter.PrepareTrace();
		var origin = PlanetSpace.ToWorldIn( frame, p );
		var sun = PlanetSpace.FrameVector( frame, PlanetSpace.CanonicalSunDirection );
		float sh = 1f, t = 0.3f;
		int trips = 1;   // raised to 28 by the first iteration: a runtime trip count, never unrolled
		for ( int i = 0; i < trips; i++ )
		{
			trips = 28;
			var q = PlanetSpace.ToLocalIn( frame, origin + sun * t );
			float d = TraceSolidDistance( trace, q );
			sh = MathF.Min( sh, 6f * d / t );
			if ( sh < 0f || q.y > 45f ) break;
			t += MathF.Max( d * 0.5f, 0.4f + t * 0.06f );
		}
		return Math.Clamp( sh, 0f, 1f );
	}

	/// <summary>The hills' soft shadow towards the sun.</summary>
	public float Shadow( Vector3 p )
	{
		// The sun in the body chart's axes at p (the render world's axes only match them near the chart's pole).
		var sun = Light.SunDirection( p );
		var trace = CaveShelter.PrepareTrace();
		float sh = 1f, t = 0.3f;
		int trips = 1;   // raised to 28 by the first iteration: a runtime trip count, never unrolled
		for ( int i = 0; i < trips; i++ )
		{
			trips = 28;
			var q = p + sun * t;
			float d = TraceSolidDistance( trace, q );
			sh = MathF.Min( sh, 6f * d / t );
			if ( sh < 0f || q.y > 45f ) break;
			t += MathF.Max( d * 0.5f, 0.4f + t * 0.06f );
		}
		return Math.Clamp( sh, 0f, 1f );
	}

	/// <summary>The hills' soft shadow towards the sun at a tile-chart point (the tile's own bakes and systems): Shadow,
	/// marched in the tile's chart with the sun turned into its axes; caves are content in the body's chart.</summary>
	public float ShadowTile( Vector3 tile )
	{
		if ( TileAtPole ) return Shadow( tile );
		var chart = FromTile3( tile );
		var sun = DirToTile( new Vector2( chart.x, chart.z ), Light.SunDirection( chart ) );
		var trace = CaveShelter.PrepareTrace();
		float sh = 1f, t = 0.3f;
		int trips = 1;   // raised to 28 by the first iteration: a runtime trip count, never unrolled
		for ( int i = 0; i < trips; i++ )
		{
			trips = 28;
			var q = tile + sun * t;
			var g = AtTile( new Vector2( q.x, q.z ) );
			float d = MathF.Max( (q.y - g.x) / MathF.Sqrt( 1f + g.z * g.z + g.w * g.w ), -CaveShelter.TraceDistance( trace, FromTile3( q ) ) );
			sh = MathF.Min( sh, 6f * d / t );
			if ( sh < 0f || q.y > 45f ) break;
			t += MathF.Max( d * 0.5f, 0.4f + t * 0.06f );
		}
		return Math.Clamp( sh, 0f, 1f );
	}

	/// <summary>The first thing a ray meets on the island: the ground, or (grass = 1) the top of the grass layer over it.</summary>
	bool CurvedRayMayEnter( PlanetFrame frame, Vector3 ro, Vector3 rd, float limit )
	{
		float baseRadius = PlanetSpace.BaseRadius();
		foreach ( var cave in Scene.All<CaveShelter>() )
		{
			var origin = Isl.FromSbox( cave.WorldPosition );
			var forward = cave.Direction.Length > 0.0001f ? cave.Direction.Normal : new Vector2( 0f, -1f );
			float near = cave.Front - cave.ApproachLength - 0.05f * cave.Depth / 6.9f;
			float far = cave.Front + 7.67f * cave.Depth / 6.9f;
			float bottom = -0.16f * cave.Height / 4.05f, top = 4.95f * cave.Height / 4.05f;
			var centre = origin + new Vector3( forward.x * (near + far) * 0.5f, (bottom + top) * 0.5f, forward.y * (near + far) * 0.5f );
			var half = new Vector3( 5.75f * cave.Width / 6.9f, (top - bottom) * 0.5f, (far - near) * 0.5f );
			// The forward chart's largest singular value is max(1,1+h/R). Enclose the whole
			// transformed excavation, not a straight approximation of its inverse-projected ray.
			float bound = half.Length * MathF.Max( 1f, 1f + (origin.y + top) / baseRadius ) * 2f + 0.1f;
			var delta = PlanetSpace.ToWorldIn( frame, centre ) - ro;
			float along = Math.Clamp( dot( delta, rd ), 0f, limit );
			if ( (delta - rd * along).Length <= bound ) return true;
		}
		return false;
	}

	public float March( Vector3 ro, Vector3 rd, float t, float tmax )
	{
		return MarchIn( PlanetSpace.Frame(), ro, rd, t, tmax );
	}
	float MarchIn( PlanetFrame frame, Vector3 ro, Vector3 rd, float t, float tmax )
	{
		// The projection is immutable throughout a draw. Per-step conversions use only this prepared frame.
		float radius = frame.CurvatureRadius;
		float relief = PlanetSky.ReliefScale();
		bool caves = relief >= 1f && CurvedRayMayEnter( frame, ro, rd, tmax );
		var caveTrace = new CaveTrace();
		if ( caves ) caveTrace = CaveShelter.PrepareTrace();
		// Lower bound on forward stretch over the authored heightfield. This converts its local
		// clearance to a conservative world-ray step, including the more compressed azimuthal axis.
		float angle = radius > 0f ? 453f / radius : 0f;
		float metric = radius > 0f ? MathF.Max( 0.1f, (1f - 32f / radius) * (angle > 0.0001f ? MathF.Sin( angle ) / angle : 1f) ) : 1f;
		float tPrev = t;
		int trips = 1;   // raised to 280 by the first iteration: a runtime trip count, never unrolled
		for ( int i = 0; i < trips; i++ )
		{
			trips = 280;
			var p = PlanetSpace.ToLocalIn( frame, ro + rd * t );
			if ( radius <= 0f && p.y > 48f && rd.y > 0f ) break;
			float d = caves ? MathF.Max( HeightDistance( p ), -CaveShelter.TraceDistance( caveTrace, p ) ) : RenderHeightDistance( p, relief );
			// Refine a real sign crossing. A distance-scaled positive threshold can leave distant
			// carved terrain in front of a painting that is only centimetres off its actual surface.
			if ( d <= 0f )
			{
				float a = tPrev, b = t;   // the crossing is between the last step and this one
				for ( int k = 0; k < 8; k++ )
				{
					float m = 0.5f * (a + b);
					var q = PlanetSpace.ToLocalIn( frame, ro + rd * m );
					if ( (caves ? MathF.Max( HeightDistance( q ), -CaveShelter.TraceDistance( caveTrace, q ) ) : RenderHeightDistance( q, relief )) < 0f ) b = m; else a = m;
				}
				return b;
			}
			tPrev = t;
			if ( t >= tmax ) break;
			// Orbital camera distance must not create hundred-metre minimum steps across the island.
			t = MathF.Min( t + MathF.Max( d * 0.5f * metric, 0.02f + MathF.Min( t, 80f ) * 0.005f ), tmax );
		}
		return -1f;
	}

}
