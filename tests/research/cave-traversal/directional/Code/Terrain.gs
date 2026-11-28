using static Sandbox.Gpu.Glsl;

/// <summary>
/// The island's ground. Its height is baked once by a kernel into a 2048 x 2048 RGBA32F image over [-320, 320]^2 m
/// (0.31 m texels): r = height, g = vegetation, b, a = the slope dh/dx, dh/dz (smoothly filtered normals). The draw
/// marches to the ground, or to the top of the grass layer where <see cref="Grass"/> takes over.
/// </summary>
[Title( "Island Terrain" ), Category( "Island" ), Icon( "terrain" ), RenderOrder( 10 )]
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

	protected override void OnFixedUpdate()
	{
		if ( Ticks > 0 ) { BakeCount = 0; BiomeCount = 0; NoiseCount = 0; }
		Ticks++;
	}

	[Kernel( Threads = N * N, Local = 256, Count = nameof( BakeCount ) )]
	void BakeHeights( uint id )
	{
		int x = (int)(id % N), y = (int)(id / N);
		var p = (new Vector2( x + 0.5f, y + 0.5f ) / N - 0.5f) * 2f * Isl.TerrExt;
		float h0 = Isl.Height( p );
		float e = 0.2f;
		float hx = Isl.Height( p + new Vector2( e, 0 ) ) - Isl.Height( p - new Vector2( e, 0 ) );
		float hz = Isl.Height( p + new Vector2( 0, e ) ) - Isl.Height( p - new Vector2( 0, e ) );
		Bake.Store( new Vector2Int( x, y ), new Vector4( h0, Isl.VegMask( p, h0 ), hx / (2f * e), hz / (2f * e) ) );
	}

	[Kernel( Threads = NB * NB, Local = 256, Count = nameof( BiomeCount ) )]
	void BakeBiome( uint id )
	{
		int x = (int)(id % NB), y = (int)(id / NB);
		var p = (new Vector2( x + 0.5f, y + 0.5f ) / NB - 0.5f) * 2f * Isl.TerrExt;
		float h = Isl.Height( p );
		float veg = Isl.VegMask( p, h );
		float e = 1f;
		float slope = new Vector2( Isl.Height( p + new Vector2( e, 0 ) ) - Isl.Height( p - new Vector2( e, 0 ) ), Isl.Height( p + new Vector2( 0, e ) ) - Isl.Height( p - new Vector2( 0, e ) ) ).Length / (2f * e);
		float gentle = 1f - smoothstep( 0.45f, 0.85f, slope );
		float pampas = veg * gentle * smoothstep( 0.5f, 0.64f, Isl.Fbm( p * 0.014f + 31f, 3 ) );
		float flowers = veg * gentle * smoothstep( 0.56f, 0.68f, Isl.Fbm( p * 0.022f + 57f, 3 ) ) * (1f - smoothstep( 0f, 0.3f, pampas ));
		// w: the hills' shadow (the sun never moves, so it's baked once)
		float sun = Shadow( new Vector3( p.x, h + 0.3f, p.y ) );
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
	public Vector4 BiomeAt( Vector2 p ) => Biome.SampleLinear( p / (2f * Isl.TerrExt) + 0.5f );

	/// <summary>The baked height, vegetation and slope at a point (deep sea outside the bake).</summary>
	public Vector4 At( Vector2 p )
	{
		var uv = p / (2f * Isl.TerrExt) + 0.5f;
		if ( uv.x < 0f || uv.y < 0f || uv.x > 1f || uv.y > 1f ) return new Vector4( -26f, 0f, 0f, 0f );
		return Bake.SampleLinear( uv );
	}
	public float HeightAt( Vector2 p ) => At( p ).x;

	float HeightDistance( Vector3 p )
	{
		var terrain = At( new Vector2( p.x, p.z ) );
		return (p.y - terrain.x) / MathF.Sqrt( 1f + terrain.z * terrain.z + terrain.w * terrain.w );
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
	float CarvedShadow( Vector3 p )
	{
		var trace = CaveShelter.PrepareTrace();
		float sh = 1f, t = 0.3f;
		for ( int i = 0; i < 28; i++ )
		{
			var q = p + Isl.SunDir * t;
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
		float sh = 1f, t = 0.3f;
		for ( int i = 0; i < 28; i++ )
		{
			var q = p + Isl.SunDir * t;
			float d = SolidDistance( q );
			sh = MathF.Min( sh, 6f * d / t );
			if ( sh < 0f || q.y > 45f ) break;
			t += MathF.Max( d * 0.5f, 0.4f + t * 0.06f );
		}
		return Math.Clamp( sh, 0f, 1f );
	}

	/// <summary>The first thing a ray meets on the island: the ground, or (grass = 1) the top of the grass layer over it.</summary>
	public float March( Grass grass, Vector3 ro, Vector3 rd, float t, float tmax, float withGrass )
	{
		bool caves = CaveShelter.RayMayEnter( ro, rd, tmax );
		var caveTrace = new CaveTrace();
		if ( caves ) caveTrace = CaveShelter.PrepareTrace();
		// Analytic cavity gradient <=1.074 in the bounded canonical domain; 0.9 < 1/1.074.
		bool fastInterior = caveTrace.Count == 1 && !caveTrace.HasProfile && caveTrace.Extent.x >= -10.5f && caveTrace.Dimensions.x > 0f && caveTrace.Dimensions.y > 0f && caveTrace.Dimensions.z > 0f;
		bool canonicalRay = caveTrace.Count == 1 && !caveTrace.HasProfile;
		var canonicalOrigin = new Vector3();
		var canonicalDirection = new Vector3();
		if ( canonicalRay ) { canonicalOrigin = CaveShelter.CanonicalOrigin( caveTrace, ro ); canonicalDirection = CaveShelter.CanonicalDirection( caveTrace, rd ); }
		var directionalBounds = CaveShelter.DirectionalBounds( canonicalDirection );
		float tPrev = t;
		for ( int i = 0; i < 280; i++ )
		{
			var p = ro + rd * t;
			if ( p.y > 48f && rd.y > 0f ) break;
			float heightDistance = HeightDistance( p );
			var caveDistance = new Vector2();
			if ( caves ) caveDistance = fastInterior ? CaveShelter.CanonicalQuery( caveTrace, canonicalOrigin + canonicalDirection * t, directionalBounds ) : new Vector2( canonicalRay ? CaveShelter.CanonicalDistance( caveTrace, canonicalOrigin + canonicalDirection * t ) : CaveShelter.TraceDistance( caveTrace, p ), 0f );
			float d = caves ? MathF.Max( heightDistance, -caveDistance.x ) : heightDistance;
			// Refine a real sign crossing. A distance-scaled positive threshold can leave distant
			// carved terrain in front of a painting that is only centimetres off its actual surface.
			if ( d <= 0f )
			{
				float a = tPrev, b = t;   // the crossing is between the last step and this one
				for ( int k = 0; k < 8; k++ )
				{
					float m = 0.5f * (a + b);
					var q = ro + rd * m;
					if ( (caves ? MathF.Max( HeightDistance( q ), -(canonicalRay ? CaveShelter.CanonicalDistance( caveTrace, canonicalOrigin + canonicalDirection * m ) : CaveShelter.TraceDistance( caveTrace, q )) ) : HeightDistance( q )) < 0f ) b = m; else a = m;
				}
				return b;
			}
			tPrev = t;
			float advance = fastInterior && heightDistance < 0f ? .9f * caveDistance.y : MathF.Max( d * .5f, .02f + t * .005f );
			if ( t + advance <= t ) return t;
			t += advance;
			if ( t > tmax ) break;
		}
		return -1f;
	}

	[Draw]
	bool DrawGround( in Ray ray, ref float hitT, ref Vector3 color )
	{
		var e = Weather.Read();
		PixelRays px = new PixelRays();
		px.Ro = Isl.FromSbox( ray.Position );
		px.Rd = Isl.DirFromSbox( ray.Forward );
		// the neighbouring pixels' rays (any two perpendicular offsets give the same footprint ellipse)
		// Looking straight down still needs a valid footprint for mip filtering.
		var axis = MathF.Abs( px.Rd.y ) > 0.99f ? new Vector3( 1f, 0f, 0f ) : new Vector3( 0f, 1f, 0f );
		var side = cross( px.Rd, axis ).Normal;
		var up = cross( side, px.Rd );
		px.Rdx = (px.Rd + side * Render.PixelAngle).Normal;
		px.Rdy = (px.Rd + up * Render.PixelAngle).Normal;
		float tmax = MathF.Min( hitT * Isl.Inch, 700f );
		// from above the sea, a ray that dives deeper than the troughs is the ocean's to draw from there on
		if ( px.Ro.y > 0.5f && px.Rd.y < 0f ) tmax = MathF.Min( tmax, (px.Ro.y + 0.6f) / -px.Rd.y );
		float t = March( Scene.First<Grass>(), px.Ro, px.Rd, 0.05f, tmax, 0f );
		if ( t < 0f ) return false;
		// well under the sea, seen from above it: the ocean's draw shows this floor through the water
		if ( px.Ro.y > 0.5f && px.Ro.y + px.Rd.y * t < -0.6f ) return false;
		var hit = px.Ro + px.Rd * t;
		bool carved = hit.y < HeightAt( new Vector2( hit.x, hit.z ) ) - 0.12f;
		Vector3 surface;
		if ( carved ) surface = ShadeCarved( e, px, hit, px.Rd, t, SolidNormal( hit ) );
		else
		{
			surface = ShadeMaterial( e, px, hit, px.Rd, t, false, 1f, 1f );
			float rim = CaveShelter.RimWeight( hit );
			if ( rim > 0.001f )
			{
				var terrain = At( new Vector2( hit.x, hit.z ) );
				var normal = new Vector3( -terrain.z, 1f, -terrain.w ).Normal;
				surface = mix( surface, ShadeCarved( e, px, hit, px.Rd, t, normal ), rim );
			}
		}
		color = Light.Fog( e, surface, t, px.Rd );
		hitT = t / Isl.Inch;
		return true;
	}
}
