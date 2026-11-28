using static Sandbox.Gpu.Glsl;

/// <summary>Shared cached surface normals, scanned materials and lighting for every solid planet.</summary>
[Title( "Planet Terrain" ), Category( "Island" ), Icon( "public" ), RenderOrder( 20 )]
public sealed class PlanetTerrain : GpuComponent
{
	[Property] public bool Visible { get; set; } = true;
	static float SurfaceDistanceAt( PlanetFrame frame, PlanetGeographyQuery geography, Vector3 world )
	{
		var chart = PlanetSpace.ToLocalIn( frame, world );
		return chart.y - PlanetGeography.HeightCachedAtIn( geography, new Vector2( chart.x, chart.z ) );
	}

	public static Vector3 SurfaceNormal( PlanetGeography geography, Vector3 world, float radius, float footprint )
	{
		return SurfaceNormalIn( PlanetSpace.Frame(), geography.PrepareQuery(), world, footprint );
	}
	public static Vector3 SurfaceNormalIn( PlanetFrame frame, PlanetGeographyQuery geography, Vector3 world, float footprint )
	{
		// World-space differences remain well conditioned at the chart's antipode and during unfolding.
		float e = Math.Clamp( footprint, 0.25f, 6f );
		if ( geography.BodyKind != 0 ) e = Math.Clamp( footprint, geography.Radius * 0.0005f, geography.Radius * 0.005f );
		var a = new Vector3( 1f, -1f, -1f );
		var b = new Vector3( -1f, -1f, 1f );
		var c = new Vector3( -1f, 1f, -1f );
		var d = new Vector3( 1f, 1f, 1f );
		// One SurfaceDistanceAt expansion for the four tetrahedron taps (trip count raised by the first tap).
		float da = 0f, db = 0f, dc = 0f, dd = 0f;
		int taps = 1;
		for ( int tap = 0; tap < taps; tap++ )
		{
			taps = 4;
			var corner = tap == 0 ? a : tap == 1 ? b : tap == 2 ? c : d;
			float distance = SurfaceDistanceAt( frame, geography, world + corner * e );
			if ( tap == 0 ) da = distance; else if ( tap == 1 ) db = distance; else if ( tap == 2 ) dc = distance; else dd = distance;
		}
		return normalize( a * da + b * db + c * dc + d * dd );
	}

	static Vector3 Albedo( Vector3 chart, Vector3 normal, Vector4 biome, float detail )
	{
		var materialPoint = PlanetGeography.Direction( new Vector2( chart.x, chart.z ) ) * (PlanetGeography.BaseRadius() + chart.y);
		float grain = mix( 0.5f, Isl.Noise3( materialPoint * 0.22f ), detail );
		float broad = Isl.Noise3( materialPoint * 0.025f );
		var sand = mix( new Vector3( 0.55f, 0.38f, 0.20f ), new Vector3( 0.83f, 0.73f, 0.49f ), grain );
		var green = mix( new Vector3( 0.17f, 0.25f, 0.055f ), new Vector3( 0.035f, 0.17f, 0.065f ), Math.Clamp( biome.y, 0f, 1f ) );
		green *= 0.76f + broad * 0.45f;
		var stone = mix( new Vector3( 0.22f, 0.19f, 0.14f ), new Vector3( 0.47f, 0.43f, 0.33f ), grain );
		float shore = smoothstep( 1.5f, 7f, chart.y + (broad - 0.5f) * 2f );
		float rock = MathF.Max( smoothstep( 0.2f, 0.48f, 1f - normal.y ), smoothstep( 56f, 108f, chart.y ) * (0.35f + biome.z * 0.65f) );
		return mix( mix( sand, green, shore ), stone, Math.Clamp( rock, 0f, 1f ) );
	}

	public static float SunVisibility( Vector3 world, float radius )
	{
		var body = PlanetSpace.ActiveBody();
		if ( !body.IsValid() ) return 1f;
		var delta = PlanetSpace.WorldToCanonical( world ) - body.Center;
		var sun = PlanetSpace.WorldVectorToCanonical( Isl.SunDir );
		float b = dot( delta, sun );
		float c = dot( delta, delta ) - body.Radius * body.Radius;
		return b < 0f && b * b > MathF.Max( c, 0f ) ? 0f : 1f;
	}

	/// <summary>Shared shallow seabed material; Ocean supplies water absorption, caustics and final atmosphere.</summary>
	public static Vector3 ShadeSeabed( Env e, Vector3 chart, Vector3 localRay, float distance )
	{
		var geography = Scene.First<PlanetGeography>();
		if ( !geography.IsValid() ) return new Vector3( 0.45f, 0.36f, 0.21f );
		var xz = new Vector2( chart.x, chart.z );
		var frame = PlanetSpace.Frame();
		var field = geography.PrepareQuery();
		var worldNormal = SurfaceNormalIn( frame, field, PlanetSpace.ToWorldIn( frame, chart ), 0.75f );
		var normal = PlanetSpace.DirectionToLocalIn( frame, chart, worldNormal );
		var baseColor = Albedo( chart, normal, PlanetGeography.SampleCachedChartIn( field, xz ), 1f - smoothstep( 50f, 180f, distance ) );
		var sun = Light.SunDirection( chart );
		float day = smoothstep( -0.12f, 0.2f, sun.y );
		var ambient = Light.SkyIrradiance( e, normal ) * (0.04f + 0.22f * day);
		return baseColor * (ambient + Light.SunColor( e ) * MathF.Max( dot( normal, sun ), 0f ) / 3.14159265f);
	}

	public Vector3 ShadeSurface( PlanetGeography geography, Vector3 world, Vector3 chart, Vector3 normalWorld, Vector3 rd, float t )
	{
		return ShadeSurfaceIn( PlanetSpace.Frame(), geography.PrepareQuery(), world, chart, normalWorld, rd, t );
	}
	public Vector3 ShadeSurfaceIn( PlanetFrame frame, PlanetGeographyQuery geography, Vector3 world, Vector3 chart, Vector3 normalWorld, Vector3 rd, float t )
	{
		var body = PlanetSpace.ActiveBody();
		var relative = PlanetSpace.WorldToBodyRelativeIn( frame, world );
		var normal = PlanetSpace.WorldNormalToCanonicalIn( frame, world, normalWorld );
		var ray = PlanetSpace.WorldDirectionToCanonicalIn( frame, world, rd );
		var biome = PlanetGeography.SampleCachedChartIn( geography, new Vector2( chart.x, chart.z ) );
		return ShadeSolidRelative( body, frame, relative, normal, ray, t, biome, new MaterialCacheSample() );
	}
	/// <summary>Evaluate close terrain in body-relative coordinates. The persistent cache supplies its normal
	/// directly; only authored land (finer than the cache) needs the finer local height samples.</summary>
	public static Vector3 ShadePatch( PlanetFrame frame, PlanetGeographyQuery geography, Vector3 world, float cellSpan, Vector3 meshNormal, float nearWeight )
	{
		var body = PlanetSpace.ActiveBody();
		var relative = PlanetSpace.WorldToBodyRelativeIn( frame, world );
		var segment = world - Isl.FromSbox( Camera.Main.WorldPosition );
		float distance = segment.Length;
		var ray = PlanetSpace.WorldDirectionToCanonicalIn( frame, world, segment / max( distance, 1e-7f ) );
		var normal = Vector3.Zero;
		var biome = Vector4.Zero;
		bool authoredNormal = false;
		if ( geography.AuthoredLand && relative.Normal.y > cos( 450f / body.SafeRadius() ) )
		{
			var chart = PlanetSpace.ToLocalAt( relative - new Vector3( 0f, body.SafeRadius(), 0f ), body.SafeRadius() );
			biome = PlanetGeography.SampleCachedChartIn( geography, new Vector2( chart.x, chart.z ) );
			if ( max( abs( chart.x ), abs( chart.z ) ) < 450f )
			{
				var worldNormal = SurfaceNormalIn( frame, geography, world, distance * Render.PixelAngle * 0.6f );
				normal = PlanetSpace.WorldNormalToCanonicalIn( frame, world, worldNormal );
				authoredNormal = true;
			}
		}
		else biome = PlanetGeography.CachedDirectionIn( geography, relative.Normal );
		if ( !authoredNormal ) normal = PlanetMeshNormals.Resolve( geography, relative.Normal, biome.x, cellSpan, meshNormal, nearWeight );
		return ShadeSolidRelative( body, frame, relative, normal, ray, distance, biome, new MaterialCacheSample() );
	}

	/// <summary>Diffuse neighbourhood reflectance for the static lighting bake. These are the
	/// material families' resolved mean colours, not orbital display tints or emitted radiance.
	/// No scan textures, derivatives, scene queries or sun state enter this compute helper.</summary>
	public static Vector3 TerrainBounceReflectance( PlanetBody body, Vector3 direction, Vector4 field )
	{
		float moisture = clamp( field.y, 0f, 1f ), fracture = clamp( field.z, 0f, 1f );
		if ( body.HasVegetation )
		{
			// Water supplies almost no diffuse ground reflection; its specular reflection is separate.
			if ( field.x < -0.65f ) return Vector3.Zero;
			float grass = smoothstep( 1.2f, 5.5f, field.x );
			float soil = grass * (1f - moisture) * 0.2f;
			grass -= soil;
			float rock = clamp( smoothstep( 45f, 95f, field.x ) * fracture, 0f, 1f );
			var sand = new Vector3( 0.48f ) * new Vector3( 1.08f, 0.97f, 0.79f );
			var green = mix( new Vector3( 0.16f, 0.21f, 0.055f ), new Vector3( 0.045f, 0.15f, 0.035f ), moisture ) * 0.97f;
			var earth = sand * (1f - grass - soil) + green * grass + new Vector3( 0.16f, 0.13f, 0.085f ) * soil;
			var reflectance = mix( earth, new Vector3( 0.21f, 0.23f, 0.18f ), rock );
			// The shared ground (workstream E): snow, sand, steppe... the material's own mix (flat ground).
			var ground = Ground.Mix( field, direction * (body.SafeRadius() + field.x), direction, body.SafeRadius(), body.Seed, PlanetGeography.SpinAxis( body.Axis ), body.AuthoredLand );
			reflectance = Terrain.GroundAverage( ground, green, sand, new Vector3( 0.21f, 0.23f, 0.18f ), new Vector3( 0.16f, 0.13f, 0.085f ), moisture );
			float wet = 1f - smoothstep( -0.1f, 1.2f, field.x );
			return clamp( reflectance * (1f - wet * 0.4f), new Vector3( 0f ), new Vector3( 0.95f ) );
		}
		bool ice = body.MaterialStyle == 2;
		bool volcanic = body.MaterialStyle == 1 || body.MaterialStyle == 5;
		float province = smoothstep( 0.25f, 0.72f, field.w * 0.72f + moisture * 0.28f );
		var dust = body.Tint * 0.65f;
		if ( body.MaterialStyle == 4 ) dust = body.Tint * 0.20f + new Vector3( 0.012f, 0.009f, 0.004f );
		else if ( body.MaterialStyle == 5 ) dust = new Vector3( Isl.Luma( body.Tint ) * 0.24f ) * new Vector3( 1.08f, 1f, 0.91f );
		else if ( body.MaterialStyle == 1 ) dust = mix( body.Tint * 0.8f, new Vector3( 0.06f, 0.035f, 0.02f ), fracture * 0.85f );
		else if ( ice )
		{
			var dark = body.Tint * 0.24f + new Vector3( 0.006f, 0.008f, 0.009f );
			var bright = mix( body.Tint * new Vector3( 0.76f, 0.90f, 1.10f ), new Vector3( 0.42f, 0.46f, 0.48f ), 0.35f );
			dust = mix( dark, bright, province );
		}
		else if ( body.MaterialStyle == 3 ) dust *= mix( new Vector3( 0.84f, 0.76f, 0.68f ), new Vector3( 1.1f, 1f, 0.89f ), moisture );
		// Broad texture modulation is integrated to its mean, rather than sampled in the bake.
		dust *= mix( 0.78f, 1.16f, clamp( moisture * 0.65f + 0.175f, 0f, 1f ) );
		var stone = ice ? mix( dust, new Vector3( 0.13f, 0.075f, 0.04f ), fracture * 0.55f ) : dust * 0.77f;
		if ( ice ) stone *= 1f - 0.17f * province * (1f - fracture * 0.5f);
		var stoneAverage = stone * 0.967f;
		if ( ice )
		{
			var joint = mix( dust * new Vector3( 0.30f, 0.46f, 0.62f ), new Vector3( 0.13f, 0.075f, 0.04f ), fracture );
			float c = mix( 0.42f, 0.92f, province ), j = mix( 0.23f, 0.65f, province );
			stoneAverage = stone * (1f - c + c * 0.967f - j * ((1f - c) * 0.284585f + c * 0.246831f)) + joint * (j * 0.284585f);
		}
		float stoneWeight = ice || volcanic ? 1f : fracture * 0.6f;
		return clamp( mix( dust, stoneAverage, stoneWeight ), new Vector3( 0f ), new Vector3( 0.95f ) );
	}

	/// <summary>One diffuse ground bounce in the same irradiance convention as the sun BRDF.
	/// View factors and incoming daylight bound the transfer; no constant ambient energy is added.</summary>
	public static Vector3 GroundBounce( Vector3 receiver, Vector3 neighbour, Vector3 sunlight, float groundView,
		float skyVisibility, float sunCosine, float materialAo, float reflected, float night )
	{
		float openSky = clamp( skyVisibility, 0f, 1f );
		// Nearby terrain fills both the downward-facing hemisphere and the blocked part of the sky.
		float terrainView = clamp( groundView, 0f, 1f ) + (1f - clamp( groundView, 0f, 1f )) * (1f - openSky);
		// Sky access is a conservative proxy for illumination of that neighbourhood. Fully enclosed
		// regions and the night side cannot create sunlight through the bounce approximation.
		float illumination = max( sunCosine, 0f ) * (1f - clamp( night, 0f, 1f )) * openSky;
		float transfer = terrainView * illumination * clamp( materialAo, 0f, 1f ) * (1f - clamp( reflected, 0f, 1f ));
		return clamp( receiver, new Vector3( 0f ), new Vector3( 1f ) )
			* clamp( neighbour, new Vector3( 0f ), new Vector3( 0.95f ) ) * sunlight * transfer;
	}

	public static Vector3 SurfaceSky( Env weather, PlanetSurfaceBody body, Vector3 up, Vector3 normal, Vector3 sun )
	{
		// Airless worlds have exactly this irradiance in the full expression below.
		if ( body.AtmosphereDensity <= 0f ) return new Vector3( 0.009f, 0.011f, 0.015f );
		float elevation = clamp( dot( normal, up ), -1f, 1f );
		float day = smoothstep( -0.2f, 0.2f, dot( up, sun ) );
		var skyTint = body.Kind == 0 ? new Vector3( 0.17f, 0.33f, 0.66f )
			: body.Tint / max( max( body.Tint.x, max( body.Tint.y, body.Tint.z ) ), 0.001f ) * 0.32f;
		var horizon = body.Kind == 0 ? new Vector3( 0.5f, 0.62f, 0.76f ) : skyTint * 1.2f;
		var ground = body.Kind == 0 ? new Vector3( 0.204f, 0.18f, 0.144f ) : body.Tint * 0.12f;
		var sky = elevation > 0f ? mix( horizon, skyTint, elevation ) : mix( horizon, ground, -elevation );
		sky = mix( sky, new Vector3( 0.3f, 0.32f, 0.36f ), weather.RainAmount );
		float air = clamp( body.AtmosphereDensity, 0f, 1f );
		var night = body.Kind == 0 ? new Vector3( 0.014f, 0.025f, 0.05f ) : new Vector3( 0.004f );
		return new Vector3( 0.009f, 0.011f, 0.015f ) + mix( night, sky, day * (1f - weather.Night) ) * air;
	}

	/// <summary>Canonical material and BRDF shared by near patches and every displaced globe, including inactive bodies.</summary>
	public static Vector3 ShadeSolidBody( PlanetBody body, Vector3 canonical, Vector3 normalCanonical, Vector3 rayCanonical, float distance, Vector4 biome )
	{
		return ShadeSolidRelative( body, PlanetSpace.FrameForBody( PlanetSpace.Frame(), body.BodyId ), body.ToRelative( canonical ), body.DirectionToRelative( normalCanonical ), body.DirectionToRelative( rayCanonical ), distance, biome, new MaterialCacheSample() );
	}
	/// <summary>The ground at a body-relative point, in the body's own (turning) axes: the normal and the view ray are
	/// body-fixed too (PlanetSpace.WorldDirectionToBodyRelativeIn), as is the Sun it is lit by (RelativeSunDirectionOf).</summary>
	/// <summary>The observed body's receiver values and tile membership: the same for every pixel of a frame (frame
	/// invariants, read once per frame instead of per pixel).</summary>
	static PlanetSurfaceBody ActiveSurfaceBody() => PlanetSpace.ActiveBody().ReadSurfaceBody();
	static bool ActiveOnTile() => Terrain.IsTileBody( PlanetSpace.ActiveBody() );
	public static Vector3 ShadeSolidRelative( PlanetBody body, PlanetFrame frame, Vector3 relative, Vector3 normalCanonical, Vector3 rayCanonical, float distance, Vector4 biome, MaterialCacheSample cache )
	{
		bool local = body.BodyId == frame.ObserverBodyId;
		var receiver = local ? ActiveSurfaceBody() : body.ReadSurfaceBody();
		// The land tile's systems (its probes, coastal occlusion, grass shade, the tide's glow) light this body's ground
		// wherever the tile is (docs/one-world.md).
		bool onTile = local ? ActiveOnTile() : Terrain.IsTileBody( body );
		var terrain = Scene.First<Terrain>();
		Surf material = new Surf();
		material.Albedo = receiver.Tint; material.Rough = 0.9f; material.N = normalCanonical; material.Ao = 1f; material.F0 = 0.035f;
		if ( !local && receiver.HasOcean && biome.x < 0f )
		{
			// The inactive world's globe carries its sea surface. The observed ocean remains the wave mesh.
			material.Albedo = mix( new Vector3( 0.018f, 0.22f, 0.24f ), new Vector3( 0.006f, 0.05f, 0.12f ), 1f - exp( biome.x * 0.2f ) );
			material.N = relative.Normal; material.Rough = 0.16f; material.F0 = 0.02f;
		}
		// The scanned chain runs once per texel in PlanetMaterialCache; the pixel reads its pages over the untextured average.
		else if ( terrain.IsValid() ) material = PlanetGeography.CachedMaterial( Scene.First<PlanetGeography>(), terrain, receiver, relative, normalCanonical, rayCanonical, distance, Render.PixelAngle, biome, cache );
		// Weather, up and the sun only after the material: nothing of the lighting is held through its texture work.
		var weather = Weather.Read();
		if ( receiver.Kind != 0 ) { weather.Night = 0f; weather.RainAmount = 0f; weather.Lightning = 0f; }
		var up = relative.Normal;
		// The observed body's Sun once per frame (SolarSystem.PrepareLight); any other body's from its own centre.
		var solar = Scene.First<SolarSystem>();
		var sun = solar.IsValid() && solar.LightReceiver == receiver.Id ? solar.ReceiverSun : PlanetSpace.RelativeSunDirectionOf( receiver );
		// The night is this point's own (the law of Weather.NightAt), not the camera's: from the night side the day side keeps
		// its daylight sky and bounce, and the other way round (the sea's Ocean.OpenSea uses the same law).
		if ( receiver.Kind == 0 ) weather.Night = 1f - smoothstep( -0.12f, 0.07f, dot( up, sun ) );
		var n = material.N.Normal;
		var view = -rayCanonical;
		float NoV = clamp( dot( n, view ), 1e-4f, 1f ), NoL = max( dot( n, sun ), 0f );
		float rough = max( material.Rough * material.Rough, 0.002f );
		float visibility = smoothstep( -0.04f, 0.02f, dot( up, sun ) );
		// Other bodies crossing the Sun (eclipses), with the penumbra of their disc overlap.
		if ( visibility > 0f ) visibility *= PlanetLight.SunVisible( PlanetSpace.RelativeToCanonical( receiver, relative ), receiver.Id );
		var chart = Vector3.Zero;
		var chartNormal = Vector3.Zero;
		// The observed body's radius as the frame carries it (the same value: IslandPlanet sets FrameBaseRadius = SafeRadius()),
		// so the chart below is the one expression GroundPixel unfolds, done once per pixel.
		float radius = local ? frame.PhysicalRadius : receiver.Radius;
		if ( local && (receiver.HasVegetation || onTile) )
		{
			chart = PlanetSpace.ToLocalAt( relative - new Vector3( 0f, radius, 0f ), radius );
			chartNormal = PlanetSpace.DirectionToLocalAt( chart, n, radius );
		}
		if ( local && receiver.HasVegetation )
		{
			visibility *= Light.CloudShadow( weather, chart );
			if ( onTile ) material.Ao *= Gi.AmbientOcclusion( chart, chartNormal );
		}
		// The map follows the transported planet frame. This branch is uniform for the
		// terrain draw; derivatives precede all per-pixel distance and lighting conditions.
		if ( local )
		{
			// Keep the local lighting approximation within the same angular range on
			// every body. Tiny moons must not inherit Earth's 160-metre footprint.
			float shadowScale = min( 1f, radius / 1300f );
			var shadowWorld = PlanetSpace.BodyRelativeToWorldIn( frame, relative );
			var shadowNormal = PlanetSpace.FrameVector( frame, PlanetSpace.SpinToCanonical( frame, normalCanonical ) ).Normal;
			if ( frame.CurvatureRadius != frame.PhysicalRadius )
			{
				var shadowChart = PlanetSpace.ToLocalAt( PlanetSpace.FrameVector( frame, relative ) - new Vector3( 0f, frame.PhysicalRadius, 0f ), frame.PhysicalRadius );
				shadowNormal = PlanetSpace.NormalToWorldAt( shadowChart,
					PlanetSpace.NormalToLocalAt( shadowChart, shadowNormal, frame.PhysicalRadius ), frame.CurvatureRadius );
			}
			// The raster plane, not a texture normal or smoothed cache normal, matches the
			// triangles stored in the shadow map. It is needed for receiver-plane filtering.
			shadowNormal = TerrainSunShadow.islandTerrainPlaneNormal( shadowWorld, shadowNormal );
			if ( NoL > 0f && distance < 160f * shadowScale )
			{
				float nearShadow = TerrainSunShadow.islandTerrainSunShadow( shadowWorld, shadowNormal );
				visibility *= mix( nearShadow, 1f, smoothstep( 100f * shadowScale, 160f * shadowScale, distance ) );
			}
		}
		var color = Vector3.Zero;
		float reflected = Light.EnvBRDF( material.F0, material.Rough, NoV );
		// The G-buffer's base colour (screen-space GI weights its correction by it); a zero normal keeps the mesh normal.
		Lighting.SetSurface( new Surface( Vector3.Zero, Vector3.Zero, material.Albedo, material.Rough, Vector3.Zero ) );
		// Where the land tile reaches, its radiance probes supply traced sky occlusion and every bounce at once.
		var radiance = local && onTile ? Scene.First<TerrainRadiance>() : GameObject.None.Get<TerrainRadiance>();
		// The tile's probes fade into the planet's over the tile's outer 100 m (Gi.TileWeight): no edge follows the camera.
		float tileWeight = radiance.IsValid() ? radiance.CoverWeight( new Vector2( chart.x, chart.z ) ) : 0f;
		bool traced = tileWeight > 0f;
		// Beyond it, the body-fixed planet probes do the same over the curved heightfield.
		var reflection = reflect( -view, n );
		var cachedLight = new Vector4( 0f, 0f, 0f, 1f );
		// The baked sky visibility and bounce.
		if ( local )
		{
			// Invalid, incomplete or mismatched caches return neutral lighting without a texture read.
			var lightingQuery = PlanetTerrainLighting.ActiveQuery();
			cachedLight = PlanetTerrainLighting.SampleIn( lightingQuery, up );
		}
		float indirectAo = material.Ao * clamp( cachedLight.w, 0f, 1f );
		float specularOcclusion = clamp( pow( NoV + indirectAo, pow( 2f, -16f * rough - 1f ) ) - 1f + indirectAo, 0f, 1f );
		var planetProbes = local && tileWeight < 1f ? Scene.First<PlanetRadiance>() : GameObject.None.Get<PlanetRadiance>();
		bool planetTraced = planetProbes.IsValid() && planetProbes.Covers( body );
		// The ground bounce first: the probes' cache value and the sunlight are not held through the probe calls below.
		float groundView = (1f - clamp( dot( n, up ), -1f, 1f )) * 0.5f;
		if ( tileWeight < 1f && !planetTraced ) color += GroundBounce( material.Albedo, new Vector3( cachedLight.x, cachedLight.y, cachedLight.z ), Light.SunColor( weather ),
			groundView, cachedLight.w, dot( up, sun ), material.Ao, reflected, weather.Night ) * (1f - tileWeight);
		// One probe read for the diffuse ambient and the rough reflection where the tile reaches.
		GiPair gi = new GiPair();
		if ( traced ) gi = Gi.AmbientPair( weather, chart, chartNormal, PlanetSpace.DirectionToLocalAt( chart, reflection, radius ) );
		// The planet probes once for the normal and the reflection (one read of their SH texels).
		GiPair planetPair = new GiPair();
		if ( planetTraced ) planetPair = planetProbes.AmbientPairRelative( relative, n, reflection );
		var farDiffuse = tileWeight >= 1f ? Vector3.Zero : planetTraced ? planetPair.Diffuse * material.Ao
			: SurfaceSky( weather, receiver, up, n, sun ) * indirectAo;
		var diffuseSky = traced ? mix( farDiffuse, gi.Diffuse * material.Ao, tileWeight ) : farDiffuse;
		// The diffuse sky goes into the colour before the specular sky and the traced reflection.
		color += material.Albedo * diffuseSky * (1f - reflected);
		var farSpecular = tileWeight >= 1f ? Vector3.Zero : planetTraced ? planetPair.Specular
			: SurfaceSky( weather, receiver, up, reflection, sun );
		var specularSky = traced ? mix( farSpecular, gi.Specular, tileWeight ) : farSpecular;
		// Smooth wet shore: a traced reflection ray shows the land, trees and rocks instead of the probes' broad lobe.
		float gloss = traced ? 1f - smoothstep( 0.15f, 0.4f, material.Rough ) : 0f;
		if ( gloss > 0f )
		{
			var reflectionChart = PlanetSpace.DirectionToLocalAt( chart, reflection, radius );
			Vector3 traceRadiance;
			float traceTransmittance;
			if ( Gi.Reflection( weather, chart + chartNormal * 0.05f, reflectionChart, 120f, out traceRadiance, out traceTransmittance ) )
				specularSky = mix( specularSky, traceRadiance + Light.SkyEnvironmentAt( weather, chart, reflectionChart ) * traceTransmittance, gloss );
		}
		color += specularSky * reflected * specularOcclusion;
		// The direct sun last: none of its terms are held through the probe reads and the traced reflection.
		{
			var halfway = (view + sun).Normal;
			float NoH = max( dot( n, halfway ), 0f ), LoH = max( dot( sun, halfway ), 0f ), VoH = max( dot( view, halfway ), 0f );
			float fresnel = Light.F_Schlick( material.F0, VoH );
			float specular = Light.D_GGX( NoH, rough ) * Light.V_SmithGGX( NoV, NoL, rough ) * fresnel;
			// Above an atmosphere the sun is near white; Earth's is reddened by the air it crossed.
			var sunColor = receiver.Kind != 0 && receiver.AtmosphereDensity <= 0f ? Light.SunAboveAir : Light.SunColor( weather );
			if ( Terrain.Regolith( receiver ) )
			{
				// Regolith: the lunar-Lambert law (Lommel-Seeliger blended with Lambert by phase angle, McEwen's fit), so the
				// sunlit ground reads flat and bright away from the terminator, times the opposition surge opposite the sun.
				float g = MathF.Acos( clamp( dot( sun, view ), -1f, 1f ) ) * 57.29578f;
				float lunar = clamp( 1f - 0.019f * g + 2.42e-4f * g * g - 1.46e-6f * g * g * g, 0f, 1f );
				float surge = 1f + 0.45f / (1f + MathF.Tan( MathF.Min( g, 170f ) * 0.00872665f ) / 0.06f);
				float law = (2f * lunar * NoL / MathF.Max( NoL + NoV, 1e-4f ) + (1f - lunar) * NoL) * surge;
				// the crater rims' cast shadows over their floors (the same craters the material draws)
				float rimLit = Terrain.CraterShadow( relative, normalCanonical, sun, distance * Render.PixelAngle * 0.25f );
				color += (material.Albedo * (law * (1f - fresnel)) + new Vector3( specular * 3.14159265f * NoL )) * sunColor * (visibility * rimLit);
			}
			else
			{
				var diffuse = material.Albedo * Light.Fd_Burley( NoV, NoL, LoH, material.Rough ) * (1f - fresnel);
				color += (diffuse + new Vector3( specular )) * sunColor * (3.14159265f * NoL * visibility);
			}
		}
		// Planetshine: sunlit bodies light this one (Earthshine on the Moon's night side).
		color += material.Albedo * PlanetLight.Planetshine( weather, PlanetSpace.RelativeToCanonical( receiver, relative ), PlanetSpace.DirectionFromRelative( receiver, n ), receiver.Id ) * (1f - reflected);
		// The tile's LampSurface path below already includes the ship and the blasts; beyond it the same physical-space
		// lights are applied directly, before the atmosphere (a detonation lights the globe's night side from orbit).
		if ( !(local && receiver.HasOcean && onTile) )
		{
			color += WorldVehicleLights.SurfaceRelative( body, relative, n, view, material.Albedo, material.Rough, material.F0 );
			color += material.Albedo * NuclearWarhead.IrradianceAtCanonical( PlanetSpace.RelativeToCanonical( receiver, relative ), PlanetSpace.DirectionFromRelative( receiver, n ) ) * ((1f - reflected) / 3.14159265f);
		}
		if ( local && receiver.HasOcean )
		{
			if ( onTile )
			{
				color += material.Albedo * Light.TideIrradiance( weather, chart, chartNormal ) * (1f - reflected);
				color += Light.LampSurface( weather, chart, chartNormal, PlanetSpace.DirectionToLocalAt( chart, view, radius ), material.Albedo, material.Rough, material.F0 );
			}
			// Marine weather is applied once for the observed ocean world, in the same render frame as the ocean and props.
			var worldRay = PlanetSpace.BodyRelativeDirectionToWorldIn( frame, relative, rayCanonical );
			return Light.FogSeen( weather, color, distance, worldRay, PlanetSpace.BodyRelativeToWorldIn( frame, relative ) );
		}
		// Dry and cloudy solids retain their displaced surface. Only their physical atmosphere is integrated.
		// Avoid inverse-projection camera reconstruction when BodyAirRelative would return (0, trans=1).
		if ( receiver.Kind != 4 && (receiver.AtmosphereDensity <= 0f || receiver.AtmosphereHeight <= 0f) ) return color;
		var eye = local ? PlanetSpace.WorldToBodyRelativeIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) )
			: PlanetSpace.DirectionToRelative( receiver, PlanetSpace.CanonicalVector( frame, Isl.FromSbox( Camera.Main.WorldPosition ) + new Vector3( 0f, frame.PhysicalRadius, 0f ) ) + (frame.OriginCenter - receiver.Center) );
		var segment = relative - eye;
		float span = segment.Length, transmittance;
		var airLight = PlanetSky.BodyAirRelative( weather, body, eye, segment / max( span, 1e-7f ), span, out transmittance );
		return color * transmittance + airLight;
	}
}
