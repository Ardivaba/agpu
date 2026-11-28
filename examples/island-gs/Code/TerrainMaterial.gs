using static Sandbox.Gpu.Glsl;

/// <summary>A camera pixel's rendered world rays, in metres: used for the chart-space texture footprint.</summary>
public struct PixelRays
{
	public Vector3 Ro;
	public Vector3 Rd;
	public Vector3 Rdx;
	public Vector3 Rdy;
}

/// <summary>A surface to light: albedo, roughness, normal, ambient occlusion, F0 and a film of water on top.</summary>
public struct Surf
{
	public Vector3 Albedo;
	public float Rough;
	public Vector3 N;
	public float Ao;
	public float F0;
	public float Film;
}

// The ground's material: scanned PBR textures (two atlases of four tiles, tools/fetch-textures.mjs in examples/island),
// parallax displacement near the eye, and physically based shading.
//   Albedo: rgb albedo (sRGB), a roughness      Normal: rg normal xy (OpenGL), b height, a ambient occlusion
//   Sand atlas (4K tiles): 0 dry beach (30 m) | 1 sand grain, close up (1.8 m) | 2 wet sand (2 m) | 3 jungle floor (3 m)
//   Ground atlas (2K):     0 mossy rock (3 m) | 1 grassland from above (15 m)  | 2 soil (2 m)     | 3 cliffs (14 m)
public sealed partial class Terrain
{
	[Property, Group( "Textures" ), Filter( "mipmap" ), Wrap( "repeat" )] public Texture SandAlbedo { get; set; } = "../island/textures/terrain_albedo.png";
	[Property, Group( "Textures" ), Filter( "mipmap" ), Wrap( "repeat" )] public Texture SandNormal { get; set; } = "../island/textures/terrain_normal.png";
	[Property, Group( "Textures" ), Filter( "mipmap" ), Wrap( "repeat" )] public Texture GroundAlbedo { get; set; } = "../island/textures/ground_albedo.png";
	[Property, Group( "Textures" ), Filter( "mipmap" ), Wrap( "repeat" )] public Texture GroundNormal { get; set; } = "../island/textures/ground_normal.png";
	[Property, Group( "Textures" ), Filter( "mipmap" ), Wrap( "repeat" )] public Texture CaveRockAlbedo { get; set; } = "models/cave/shelter_albedo.png";
	[Property, Group( "Textures" ), Filter( "mipmap" ), Wrap( "repeat" )] public Texture CaveRockNormal { get; set; } = "models/cave/shelter_normal.png";

	public const int T_BEACH = 0, T_GRAIN = 1, T_WET = 2, T_JUNGLE = 3;
	public const int G_ROCK = 0, G_GRASS = 1, G_SOIL = 2, G_CLIFF = 3;
	const float D_RIPPLE = 0.05f, D_GRAIN = 0.012f;

	static float TileM( int t ) => t == 0 ? 30f : t == 1 ? 1.8f : t == 2 ? 2f : 3f;
	static float GTileM( int t ) => t == 0 ? 3f : t == 1 ? 15f : t == 2 ? 2f : 14f;

	public static void Footprint( PixelRays px, Vector3 p, Vector3 n, out Vector3 dpdx, out Vector3 dpdy )
	{
		FootprintIn( PlanetSpace.Frame(), px, p, n, out dpdx, out dpdy );
	}
	static void FootprintIn( PlanetFrame frame, PixelRays px, Vector3 p, Vector3 n, out Vector3 dpdx, out Vector3 dpdy )
	{
		var world = PlanetSpace.ToWorldIn( frame, p );
		var normal = PlanetSpace.NormalToWorldIn( frame, p, n );
		float d = dot( world - px.Ro, normal );
		dpdx = PlanetSpace.ToLocalIn( frame, px.Ro + px.Rdx * (d / MathF.Min( dot( px.Rdx, normal ), -1e-4f )) ) - p;
		dpdy = PlanetSpace.ToLocalIn( frame, px.Ro + px.Rdy * (d / MathF.Min( dot( px.Rdy, normal ), -1e-4f )) ) - p;
	}
	// Chart gradients are covectors, whereas the local BRDF uses an orthonormal tangent frame.
	static Vector3 ShadingNormalIn( PlanetFrame frame, Vector3 p, Vector3 n ) => PlanetSpace.DirectionToLocalIn( frame, p, PlanetSpace.NormalToWorldIn( frame, p, n ) );

	// ---- atlas sampling --------------------------------------------------------------------------------------------
	/// <summary>One atlas tile, wrapped, with explicit gradients (uv in tile units); mips stop at 32x so the tile's border bleed stays inside the clamped margin.</summary>
	static Vector4 AtlasTile( Texture s, int tile, Vector2 uv, Vector2 dx, Vector2 dy )
	{
		float px = s.Size.x * 0.5f;
		float rho = MathF.Max( dx.Length, dy.Length ) * px;
		float k = rho > 32f ? 32f / rho : 1f;
		float m = (MathF.Max( rho * k, 1f ) + 0.5f) / px;
		var f = clamp( fract( uv ), new Vector2( m ), new Vector2( 1f - m ) );
		var org = new Vector2( tile & 1, tile >> 1 ) * 0.5f;
		return s.SampleGrad( org + f * 0.5f, dx * k * 0.5f, dy * k * 0.5f );
	}
	/// <summary>Two samples at different offsets picked by a slow noise, so the tile never visibly repeats (after Inigo Quilez).</summary>
	Vector4 AtlasNoTile( Texture s, int tile, Vector2 uv, Vector2 dx, Vector2 dy )
	{
		float l = FastNoise( uv * 0.45f + tile * 17f ) * 7f;
		float ia = MathF.Floor( l );
		float blend = smoothstep( 0.25f, 0.75f, fract( l ) );
		var oa = new Vector2( MathF.Sin( 3f * ia ), MathF.Sin( 7f * ia ) );
		var ob = new Vector2( MathF.Sin( 3f * (ia + 1f) ), MathF.Sin( 7f * (ia + 1f) ) );
		var a = AtlasTile( s, tile, uv + oa, dx, dy );
		if ( blend < 0.001f ) return a;
		return mix( a, AtlasTile( s, tile, uv + ob, dx, dy ), blend );
	}
	// Albedo and normal maps share the same anti-tiling phase. Compute its noise and offsets once.
	void AtlasPair( Texture color, Texture normal, int tile, Vector2 uv, Vector2 dx, Vector2 dy, out Vector4 alb, out Vector4 nrm )
	{
		float l = FastNoise( uv * 0.45f + tile * 17f ) * 7f;
		float ia = MathF.Floor( l );
		float blend = smoothstep( 0.25f, 0.75f, fract( l ) );
		var oa = new Vector2( MathF.Sin( 3f * ia ), MathF.Sin( 7f * ia ) );
		alb = AtlasTile( color, tile, uv + oa, dx, dy );
		nrm = AtlasTile( normal, tile, uv + oa, dx, dy );
		if ( blend < 0.001f ) return;
		var ob = new Vector2( MathF.Sin( 3f * (ia + 1f) ), MathF.Sin( 7f * (ia + 1f) ) );
		alb = mix( alb, AtlasTile( color, tile, uv + ob, dx, dy ), blend );
		nrm = mix( nrm, AtlasTile( normal, tile, uv + ob, dx, dy ), blend );
	}
	/// <summary>A tile's albedo and normal maps with one anti-tiling lookup (the large tiles) or none (the fine detail tiles).</summary>
	void SandMaps( int tile, Vector2 xz, Vector2 dx, Vector2 dy, out Vector4 alb, out Vector4 nrm )
	{
		float m = TileM( tile );
		var uv = xz / m;
		dx /= m; dy /= m;
		if ( tile != T_BEACH )
		{
			alb = AtlasTile( SandAlbedo, tile, uv, dx, dy );
			nrm = AtlasTile( SandNormal, tile, uv, dx, dy );
			return;
		}
		float l = FastNoise( uv * 0.45f + tile * 17f ) * 7f;
		float ia = MathF.Floor( l );
		float blend = smoothstep( 0.25f, 0.75f, fract( l ) );
		var oa = new Vector2( MathF.Sin( 3f * ia ), MathF.Sin( 7f * ia ) );
		alb = AtlasTile( SandAlbedo, tile, uv + oa, dx, dy );
		nrm = AtlasTile( SandNormal, tile, uv + oa, dx, dy );
		if ( blend > 0.001f )
		{
			var ob = new Vector2( MathF.Sin( 3f * (ia + 1f) ), MathF.Sin( 7f * (ia + 1f) ) );
			alb = mix( alb, AtlasTile( SandAlbedo, tile, uv + ob, dx, dy ), blend );
			nrm = mix( nrm, AtlasTile( SandNormal, tile, uv + ob, dx, dy ), blend );
		}
	}
	Vector4 SandTex( bool normal, int tile, Vector2 xz, Vector2 dx, Vector2 dy )
	{
		float m = TileM( tile );
		return normal ? AtlasNoTile( SandNormal, tile, xz / m, dx / m, dy / m ) : AtlasNoTile( SandAlbedo, tile, xz / m, dx / m, dy / m );
	}
	public Vector4 GroundTex( bool normal, int tile, Vector2 xz, Vector2 dx, Vector2 dy )
	{
		float m = GTileM( tile );
		return normal ? AtlasNoTile( GroundNormal, tile, xz / m, dx / m, dy / m ) : AtlasNoTile( GroundAlbedo, tile, xz / m, dx / m, dy / m );
	}
	void GroundMaps( int tile, Vector2 xz, Vector2 dx, Vector2 dy, out Vector4 alb, out Vector4 nrm )
	{
		float m = GTileM( tile );
		AtlasPair( GroundAlbedo, GroundNormal, tile, xz / m, dx / m, dy / m, out alb, out nrm );
	}

	/// <summary>Rock: steep slopes, and outcrops breaking through the grass.</summary>
	public static float RockMask( Vector2 p, float slope )
	{
		float n = Isl.Noise( p * 0.07f + 11f ) * 0.65f + Isl.Noise( p * 0.31f ) * 0.35f;
		return smoothstep( 0.8f, 1.15f, slope + (n - 0.5f) * 0.6f );
	}

	// ---- light -----------------------------------------------------------------------------------------------------
	public static Vector3 LightSurface( Env e, Vector3 p, Surf s, Vector3 v, float sunVis, float sunSpecVis )
	{
		return LightSurfaceIn( PlanetSpace.Frame(), e, p, s, v, sunVis, sunSpecVis );
	}
	public static Vector3 LightSurfaceIn( PlanetFrame frame, Env e, Vector3 p, Surf s, Vector3 v, float sunVis, float sunSpecVis )
	{
		var n = ShadingNormalIn( frame, p, s.N );
		float NoV = Math.Clamp( dot( n, v ), 1e-4f, 1f );
		var l = Light.SunDirection( p );
		var h = (v + l).Normal;
		float NoL = MathF.Max( dot( n, l ), 0f ), NoH = MathF.Max( dot( n, h ), 0f ), LoH = MathF.Max( dot( l, h ), 0f ), VoH = MathF.Max( dot( v, h ), 0f );
		float a = MathF.Max( s.Rough * s.Rough, 0.002f );
		var E = Light.SunColor( e ) * 3.14159f;
		float F = Light.F_Schlick( s.F0, VoH );
		float spec = Light.D_GGX( NoH, a ) * Light.V_SmithGGX( NoV, NoL, a ) * F;
		var diff = s.Albedo * Light.Fd_Burley( NoV, NoL, LoH, s.Rough ) * (1f - F);
		var col = (diff * sunVis + new Vector3( spec * sunSpecVis )) * E * NoL;
		// ambient: the sky's irradiance, and its reflection blurred by roughness
		var r = reflect( -v, n );
		r.y = MathF.Abs( r.y );
		var envSpec = Light.SkyIrradiance( e, r );
		if ( s.Rough < 0.7f ) envSpec = mix( Light.SkyEnvironment( e, r ), envSpec, smoothstep( 0.1f, 0.7f, s.Rough ) );
		float ambientAo = s.Ao * Light.AmbientVisibility( p, n );
		float specOcc = Math.Clamp( MathF.Pow( NoV + ambientAo, MathF.Pow( 2f, -16f * a - 1f ) ) - 1f + ambientAo, 0f, 1f );
		float kS = Light.EnvBRDF( s.F0, s.Rough, NoV );
		col += s.Albedo * Light.SkyIrradiance( e, n ) * ambientAo * (1f - kS) + envSpec * kS * specOcc;
		// a thin film of water (the swash, puddles in rain): a smooth dielectric layer on top
		if ( s.Film > 0.001f )
		{
			var nf = mix( n, new Vector3( 0f, 1f, 0f ), 0.85f ).Normal;
			float NoVf = Math.Clamp( dot( nf, v ), 1e-4f, 1f );
			float af = 0.0025f;
			float Ff = 0.02f + 0.98f * MathF.Pow( 1f - NoVf, 5f );
			float NoLf = MathF.Max( dot( nf, l ), 0f );
			var specF = new Vector3( Light.D_GGX( MathF.Max( dot( nf, h ), 0f ), af ) * Light.V_SmithGGX( NoVf, NoLf, af ) * Ff ) * E * NoLf * sunSpecVis;
			var rf = reflect( -v, nf );
			rf.y = MathF.Abs( rf.y );
			col = mix( col, col * (1f - Ff) + Light.SkyEnvironment( e, rf ) * Ff * ambientAo + specF, s.Film );
		}
		col += s.Albedo * Light.TideIrradiance( e, p, n ) * (1f - kS);
		col += Light.LampSurface( e, p, n, v, s.Albedo, s.Rough, s.F0 );
		return col;
	}

	static Vector3 TangentToWorld( Vector3 t, Vector3 N )
	{
		var T = (new Vector3( 1f, 0f, 0f ) - N * N.x).Normal;
		var B = cross( T, N ).Normal;
		return (T * t.x + B * t.y + N * t.z).Normal;
	}
	static Vector3 UnpackNormal( Vector4 c ) { var xy = new Vector2( c.x, c.y ) * 2f - 1f; return new Vector3( xy.x, xy.y, MathF.Sqrt( MathF.Max( 1f - dot( xy, xy ), 0f ) ) ); }
	static Vector3 Whiteout( Vector3 a, Vector3 b ) => new Vector3( a.x + b.x, a.y + b.y, a.z * b.z ).Normal;
	// Keep the scan's relief, but remove most of its baked colour contrast: the island's sun and sky supply that.
	// Shared by the beach and seabed so the shoreline never changes material as a wave passes over it.
	static Vector3 CoralSand( Vector3 scan ) => (0.48f + (Isl.ToLinear( scan ) - 0.44f) * 0.35f) * new Vector3( 1.08f, 0.97f, 0.79f );

	/// <summary>The sea floor as the ocean sees it through the water: wet sand, lit simply (the water blurs the rest).</summary>
	public Vector3 ShadeSeabed( Env e, Vector3 p, Vector3 rd, float t )
	{
		var frame = PlanetSpace.Frame();
		var xz = new Vector2( p.x, p.z );
		var tt = At( xz );
		var N = new Vector3( -tt.z, 1f, -tt.w ).Normal;
		float fp = t * 0.0013f / MathF.Max( MathF.Abs( rd.y ), 0.2f );
		var dx = new Vector2( fp, 0f );
		var dy = new Vector2( 0f, fp );
		var bA = SandTex( false, T_BEACH, xz, dx, dy );
		var dry = CoralSand( new Vector3( bA.x, bA.y, bA.z ) );
		var alb = new Vector3( MathF.Pow( dry.x, 1.6f ), MathF.Pow( dry.y, 1.6f ), MathF.Pow( dry.z, 1.6f ) ) * 0.62f;
		var bN = SandTex( true, T_BEACH, xz, dx, dy );
		var n = ShadingNormalIn( frame, p, TangentToWorld( mix( new Vector3( 0f, 0f, 1f ), UnpackNormal( bN ), 0.55f ).Normal, N ) );
		N = ShadingNormalIn( frame, p, N );
		float NoL = MathF.Max( dot( n, Light.SunDirection( p ) ), 0f );
		return alb * (Light.SunColor( e ) * NoL * Light.CloudShadow( e, p ) + Light.SkyIrradiance( e, n ) * Light.AmbientVisibility( p, N )
			+ Light.TideIrradiance( e, p, N )) + Light.LampSurface( e, p, n, -rd, alb, 0.6f, 0.04f );
	}
}
