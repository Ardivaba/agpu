using static Sandbox.Gpu.Glsl;

/// <summary>
/// The shading of placed things: placed props and site parts (<see cref="Prop"/>) and the field's Nanite instances
/// (<see cref="FieldInstances"/>) on every land. One material model (the props' atlases: albedo + alpha, normal xy,
/// roughness, ambient occlusion) and one lighting: the sun through the clouds, the meshes' and the hills' shadows, a GGX
/// highlight, light through leaves from behind, and the same indirect light the ground under them receives: the land
/// tile's radiance probes where the tile reaches, beyond it the ladder the ground itself uses
/// (PlanetTerrain.ShadeSolidRelative): the body-fixed planet probes, then the body's sky through the baked sky
/// visibility plus the neighbouring ground's bounce. A tree a kilometre away is therefore lit by the same light as the
/// grass at its foot, never by a separate blue sky.
/// </summary>
public static class PlacedLight
{
	/// <summary>
	/// The weather at a placed point: the night is the point's own (the sun's elevation over its ground, the law of
	/// PlanetTerrain.ShadeSolidRelative and Weather.NightAt), not the camera's Weather.NightBlend. The land tile spans 28
	/// degrees of a 1300 m world and the terminator is 250 m wide, so a plant across it from the camera took the camera's
	/// night: lit by the day sky on the night side (the ground beside it already dark), or dark in the day. Worlds without
	/// weather (Kind != 0) have none, as the ground has none there.
	/// </summary>
	public static Env WeatherAt( Env e, Vector3 chart ) => WeatherFor( e, Light.SunDirection( chart ).y );
	/// <summary>WeatherAt for a known local sun elevation (Light.SunDirection( chart ).y).</summary>
	public static Env WeatherFor( Env e, float sunElevation )
	{
		var body = PlanetSpace.ActiveBody();
		if ( body.IsValid() && body.Kind != 0 ) { e.Night = 0f; e.RainAmount = 0f; e.Lightning = 0f; return e; }
		e.Night = 1f - smoothstep( -0.12f, 0.07f, sunElevation );
		return e;
	}

	/// <summary>The land tile's systems cover this body-chart point (its probes, its baked hill shadow): the camera is on
	/// the tile's body and the point well inside the tile (docs/one-world.md).</summary>
	public static bool OnTile( Vector3 chart )
	{
		var tile = Scene.First<Terrain>();
		if ( !tile.IsValid() || !tile.OnTileBody() ) return false;
		var t = tile.ToTile( new Vector2( chart.x, chart.z ) );
		return MathF.Abs( t.x ) < Isl.TerrExt - 3f && MathF.Abs( t.y ) < Isl.TerrExt - 3f;
	}

	/// <summary>
	/// How much of the atlas's texel detail a pixel still resolves: 1 up to two mips down, 0 from four (duv: the uv
	/// derivatives in units of the sampled image, texels: its width). Past that the coarse mips blend a leaf's texels with
	/// the cut-out background (a tilted normal, glossy roughness, no occlusion), which made far trees glossy and pale; the
	/// Far* functions fade those to the leaf's own averages and the alpha cut relaxes so a far crown keeps its body instead
	/// of thinning to sticks.
	/// </summary>
	public static float MaterialDetail( Vector2 duvx, Vector2 duvy, float texels )
		=> 1f - smoothstep( 2f, 4f, log2( max( max( length( duvx ), length( duvy ) ) * texels, 1e-6f ) ) );
	public static float Cutoff( float cutoff, float detail ) => cutoff * mix( 0.35f, 1f, detail );
	/// <summary>The albedo at any mip as it is: every atlas bleeds its colour past the alpha edge (tools/dilate-atlases.mjs),
	/// so a coarse mip already holds the leaf's own colour. (Dividing by coverage assumed a black background; on the
	/// atlases that kept their colour there it made far crowns two to four times too bright: unlit by day, lit at night.)</summary>
	public static Vector3 FarAlbedo( Vector4 A, float detail ) => new Vector3( A.x, A.y, A.z );
	public static Vector3 FarNormal( Vector3 N, Vector3 n, float detail ) => mix( N, n, detail ).Normal;
	public static float FarRough( Vector4 M, float detail ) => mix( 0.8f, Math.Clamp( M.z, 0.2f, 1f ), detail );
	public static float FarAo( Vector4 M, float detail ) => mix( 1f, M.w, detail );

	/// <summary>
	/// The texture normal (tangent-space xy in M) in a frame built from the surface's screen derivatives (no stored
	/// tangents), world space. N: the geometric normal facing the viewer, v: towards the viewer (the facing clamp's
	/// direction: a leaf passes N, so its normal is the exact mirror of the other face's and lights the same when turned).
	/// </summary>
	public static Vector3 MapNormal( Vector3 world, Vector3 N, Vector3 v, Vector2 duvx, Vector2 duvy, Vector4 M )
	{
		// The surface's own gradients (a Deferred resolve's captured ones): never a quad neighbour's plant.
		var dp1 = Isl.DirFromSbox( Render.SurfaceDx ) * Isl.Inch;
		var dp2 = Isl.DirFromSbox( Render.SurfaceDy ) * Isl.Inch;
		var dp2p = cross( dp2, N );
		var dp1p = cross( N, dp1 );
		var T = dp2p * duvx.x + dp1p * duvy.x;
		var B = dp2p * duvx.y + dp1p * duvy.y;
		float inv = 1f / MathF.Sqrt( MathF.Max( MathF.Max( dot( T, T ), dot( B, B ) ), 1e-20f ) );
		var tn = new Vector3( M.x * 2f - 1f, M.y * 2f - 1f, 0f );
		tn.z = MathF.Sqrt( MathF.Max( 1f - tn.x * tn.x - tn.y * tn.y, 0f ) );
		var n = (T * inv * tn.x - B * inv * tn.y + N * tn.z).Normal;   // OpenGL normal maps against glTF's v-down uvs
		if ( dot( n, v ) < 0.02f ) n = (n + v * (0.02f - dot( n, v ))).Normal;
		return n;
	}

	/// <summary>
	/// Diffuse ambient (normal) and rough reflection (r) for a placed surface, irradiance / pi. World-space world point and
	/// directions; chart-space copies for the tile's probes.
	/// </summary>
	public static GiPair Ambient( Env e, Vector3 world, Vector3 chart, Vector3 nWorld, Vector3 rWorld, Vector3 nChart, Vector3 rChart )
	{
		// The tile's probes inside it, the planet's beyond, blended over the tile's outer 100 m (Gi.TileWeight).
		float tileWeight = OnTile( chart ) ? Gi.TileWeight( chart ) : 0f;
		if ( tileWeight >= 1f ) return Gi.AmbientPair( e, chart, nChart, rChart );
		var far = FarAmbient( e, world, chart, nWorld, rWorld, nChart, rChart );
		if ( tileWeight <= 0f ) return far;
		var near = Gi.AmbientPair( e, chart, nChart, rChart );
		near.Diffuse = mix( far.Diffuse, near.Diffuse, tileWeight );
		near.Specular = mix( far.Specular, near.Specular, tileWeight );
		return near;
	}
	/// <summary>Beyond the tile: the world radiance cache (the camera's clipmap of traced probes: a city's courtyards and
	/// facades) over the planet-wide far field.</summary>
	static GiPair FarAmbient( Env e, Vector3 world, Vector3 chart, Vector3 nWorld, Vector3 rWorld, Vector3 nChart, Vector3 rChart )
	{
		var far = PlanetAmbient( e, world, nWorld, rWorld, nChart, rChart );
		var cache = Scene.First<WorldRadiance>();
		return cache.IsValid() ? cache.Over( e, chart, nChart, rChart, far ) : far;
	}
	static GiPair PlanetAmbient( Env e, Vector3 world, Vector3 nWorld, Vector3 rWorld, Vector3 nChart, Vector3 rChart )
	{
		var body = PlanetSpace.ActiveBody();
		GiPair result = new GiPair();
		if ( !body.IsValid() )
		{
			result.Diffuse = Light.SkyIrradiance( e, nChart );
			result.Specular = Light.SkyIrradiance( e, rChart );
			return result;
		}
		var relative = PlanetSpace.WorldToBodyRelativeIn( PlanetSpace.Frame(), world );
		var n = PlanetSpace.WorldDirectionToBodyRelativeIn( PlanetSpace.Frame(), world, nWorld ).Normal;
		var r = PlanetSpace.WorldDirectionToBodyRelativeIn( PlanetSpace.Frame(), world, rWorld ).Normal;
		var receiver = body.ReadSurfaceBody();
		var up = relative.Normal;
		GiPair far = new GiPair();
		var planet = Scene.First<PlanetRadiance>();
		if ( planet.IsValid() && planet.Covers( body ) )
		{
			far.Diffuse = planet.AmbientRelative( relative, n );
			far.Specular = planet.AmbientRelative( relative, r );
		}
		else
		{
			// The ground's own far field: the body's sky through the baked sky visibility, and its neighbours' bounce.
			var sun = PlanetSpace.RelativeSunDirectionOf( receiver );
			var cached = PlanetTerrainLighting.SampleIn( PlanetTerrainLighting.PrepareQuery( body ), up );
			float open = clamp( cached.w, 0f, 1f );
			var weather = e;
			if ( receiver.Kind != 0 ) { weather.Night = 0f; weather.RainAmount = 0f; }
			far.Diffuse = PlanetTerrain.SurfaceSky( weather, receiver, up, n, sun ) * open
				+ PlanetTerrain.GroundBounce( new Vector3( 1f ), new Vector3( cached.x, cached.y, cached.z ), Light.SunColor( weather ),
					(1f - clamp( dot( n, up ), -1f, 1f )) * 0.5f, cached.w, dot( up, sun ), 1f, 0f, weather.Night );
			far.Specular = PlanetTerrain.SurfaceSky( weather, receiver, up, r, sun ) * open;
		}
		return far;
	}

	/// <summary>
	/// The sun's visibility at a placed surface beyond the mesh shadows: the tile's baked hill shadow (a cave's traced
	/// roof) where the tile reaches, the ground's day-night terminator and eclipses beyond it.
	/// </summary>
	public static float TerrainSun( Vector3 world, Vector3 chart, Vector3 chartNormal )
	{
		var body = PlanetSpace.ActiveBody();
		// The day-night terminator is Lit's (every placed surface); beyond the tile only eclipses.
		float eclipse = body.IsValid() ? PlanetLight.SunVisible( PlanetSpace.WorldToCanonical( world ), body.BodyId ) : 1f;
		float tileWeight = OnTile( chart ) ? Gi.TileWeight( chart ) : 0f;
		var terrain = Scene.First<Terrain>();
		if ( tileWeight <= 0f || !terrain.IsValid() ) return eclipse;
		var xz = new Vector2( chart.x, chart.z );
		// The baked sun visibility belongs to the outer heightfield. Beneath an excavated roof, trace the actual terrain
		// volume so props remain sheltered even without an authored rock lining. It fades out with the tile's edge.
		float baked = chart.y < terrain.HeightAt( xz ) - 0.12f ? terrain.Shadow( chart + chartNormal * 0.04f ) : terrain.BiomeAt( xz ).w;
		return mix( eclipse, baked * eclipse, tileWeight );
	}

	/// <summary>
	/// The haze between the camera and a placed surface, exactly as the ground under it gets it (PlanetTerrain's marine
	/// branch): the straight body-relative segment from the eye, its direction carried into world space at the surface.
	/// The render world is bent around the planet, so far away the world-space view direction tilts a long way from that
	/// ray; Light.Fog's height thinning then read a far tree's ray as running through the thick low haze, and the trees
	/// came out pale blue over green ground.
	/// </summary>
	public static Vector3 Haze( Env e, Vector3 col, Vector3 world )
	{
		var frame = PlanetSpace.Frame();
		var relative = PlanetSpace.WorldToBodyRelativeIn( frame, world );
		var eye = PlanetSpace.WorldToBodyRelativeIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) );
		var segment = relative - eye;
		float distance = segment.Length;
		if ( distance <= 1e-4f ) return col;
		// The haze's night is the surface's own, as the ground's is (ShadeSolidRelative hands FogSeen its point's weather).
		e = WeatherAt( e, PlanetSpace.ToLocalIn( frame, world ) );
		return Light.FogSeen( e, col, distance, PlanetSpace.BodyRelativeDirectionToWorldIn( frame, relative, segment / distance ), world );
	}

	/// <summary>
	/// The lit colour of a placed surface (before fog): world point, geometric normal N (facing the viewer), texture
	/// normal n and view v (towards the viewer), world space; linear albedo (leaf tint applied), roughness, the texture's
	/// ambient occlusion and the crown's sky occlusion. Rain wetting and the G-buffer surface are applied here.
	/// </summary>
	public static Vector3 Lit( Env e, Vector3 world, Vector3 N, Vector3 n, Vector3 v, Vector3 albedo, float rough, float ao, bool leafy, float crown )
	{
		var p = PlanetSpace.ToLocal( world );
		// A leaf is thin and translucent: both its faces show the light the leaf receives, so it is lit on its sky-facing
		// side whichever face the viewer sees. (The normals arrive turned to the viewer: a blade below the eye was lit as
		// its top, from the sky, and one above the eye as its underside, from the ground, and every plant switched at the
		// eye's height: a hard line across the grass along the horizon.) Its highlight comes from its true face (the
		// triangle's own plane: grass and fronds carry soft up-turned vertex normals, which made a meadow a horizontal mirror
		// for the sun, a pale sheen over every blade below the eye), turned to the lit side, with the view mirrored through
		// the leaf when it sees the other side: one glint from either side, continuous where the view grazes the blade.
		bool underside = leafy && PlanetSpace.DirectionToLocal( p, N ).y < 0f;
		if ( underside ) { N = -N; n = -n; }
		var nWorld = n;
		// The normal map belongs to the deformed surface. Transport its finished world-space normal into the local
		// orthonormal light frame; chart-space derivatives would shear it.
		var chartN = PlanetSpace.NormalToLocal( p, N );
		var Nl = PlanetSpace.DirectionToLocal( p, N );
		var nl = PlanetSpace.DirectionToLocal( p, n );
		var vl = PlanetSpace.DirectionToLocal( p, v );
		// The sun over this surface, and with it the surface's own night (WeatherAt): every term below (the sun's colour,
		// the open sky over the probes, the far sky, the tide, the lamps) takes the night of this point, as the ground does.
		var l = Light.SunDirection( p );
		e = WeatherFor( e, l.y );
		// Rain soaks what faces the sky: water fills the pores (darker, leaves less so) and films the surface (glossy).
		float wet = e.RainAmount * smoothstep( -0.3f, 0.6f, Nl.y );
		albedo *= mix( 1f, leafy ? 0.85f : 0.55f, wet );
		rough = mix( rough, leafy ? 0.25f : 0.15f, wet * 0.85f );
		// The G-buffer's base colour (the scene material is white; the texture is ours): screen-space GI weights its
		// correction by the albedo the ambient was multiplied with. A zero normal keeps the mesh normal stored.
		Lighting.SetSurface( new Surface( Vector3.Zero, Vector3.Zero, albedo, rough, Vector3.Zero ) );
		// The terminator: no sunlight once the sun is below this surface's horizon (lit leaves on the night side were
		// lit from below through the planet).
		float vis = smoothstep( -0.04f, 0.02f, l.y );
		if ( vis > 0f ) vis *= Light.CloudShadow( e, p ) * Light.MeshShadow( p, Nl ) * TerrainSun( world, p, chartN );
		var sn = nl;
		var sv = vl;
		if ( leafy )
		{
			var face = PlanetSpace.DirectionToLocal( p, cross( Isl.DirFromSbox( Render.SurfaceDx ), Isl.DirFromSbox( Render.SurfaceDy ) ) );
			sn = dot( face, face ) > 1e-20f ? face.Normal : Nl;
			if ( sn.y < 0f ) sn = -sn;
			if ( dot( sv, sn ) < 0f ) sv -= sn * (2f * dot( sv, sn ));
		}
		var h = (sv + l).Normal;
		float NoL = dot( nl, l ), NoV = MathF.Max( dot( nl, vl ), 1e-3f );
		float specNoL = MathF.Max( dot( sn, l ), 0f );
		float a = rough * rough;
		float spec = Light.D_GGX( MathF.Max( dot( sn, h ), 0f ), a ) * Light.V_SmithGGX( MathF.Max( dot( sn, sv ), 1e-3f ), specNoL, a ) * Light.F_Schlick( 0.04f, MathF.Max( dot( sv, h ), 0f ) );
		var sun = Light.SunColor( e ) * 3.14159f;
		var col = sun * vis * (albedo * MathF.Max( NoL, 0f ) / 3.14159f + new Vector3( spec * specNoL ));
		if ( leafy )
		{
			// light through leaves and fronds from behind
			float back = MathF.Max( -NoL, 0f ) * 0.5f + MathF.Pow( MathF.Max( dot( -vl, l ), 0f ), 4f ) * 0.6f;
			col += sun * vis * albedo * new Vector3( 1.05f, 1.15f, 0.6f ) * back / 3.14159f;
		}
		// sky light, shut out low down in a crown and in the texture's crevices
		float ambientAo = ao * crown * CaveShelter.SkyVisibility( p ) * Gi.AmbientOcclusion( p, Nl );
		float kS = leafy ? 0f : Light.EnvBRDF( 0.04f, rough, NoV );
		// One probe read for the diffuse ambient and the rough reflection.
		var rl = reflect( -vl, nl );
		var gi = Ambient( e, world, p, nWorld, reflect( -v, nWorld ), nl, rl );
		col += albedo * gi.Diffuse * ambientAo * (1f - kS);
		if ( !leafy )
		{
			var env = gi.Specular;
			if ( rough < 0.7f )
			{
				// The sharp sky only where the probes see open sky that way: under a crown or a cliff it stays dark.
				// This point's sky (its own sun: SkyEnvironmentAt), not the camera's.
				float open = Math.Clamp( Isl.Luma( env ) / MathF.Max( Isl.Luma( Light.SkyIrradiance( e, rl ) ), 1e-4f ), 0f, 1f );
				env = mix( Light.SkyEnvironmentAt( e, p, rl ) * open, env, smoothstep( 0.1f, 0.7f, rough ) );
			}
			float specOcc = Math.Clamp( MathF.Pow( NoV + ambientAo, MathF.Pow( 2f, -16f * a - 1f ) ) - 1f + ambientAo, 0f, 1f );
			col += env * kS * specOcc;
		}
		col += albedo * Light.TideIrradiance( e, p, Nl );
		col += Light.LampSurface( e, p, nl, vl, albedo, rough, leafy ? 0.02f : 0.04f );
		col += albedo * NuclearWarhead.Irradiance( world, nWorld ) / 3.14159265f;
		// Planetshine: the Moon and the other sunlit bodies light the night side, as they light the ground.
		var body = PlanetSpace.ActiveBody();
		if ( body.IsValid() )
			col += albedo * PlanetLight.Planetshine( e, PlanetSpace.WorldToCanonical( world ), PlanetSpace.WorldDirectionToCanonical( world, nWorld ).Normal, body.BodyId ) * ambientAo;
		return col;
	}
}
