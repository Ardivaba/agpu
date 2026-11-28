using static Sandbox.Gpu.Glsl;

/// <summary>What every part of the island reads about the weather this frame (built once per pixel or tick).</summary>
public struct Env
{
	public Vector2 WindDirection;     // unit, xz
	public float WindStrength;  // m/s
	public float RainAmount;    // 0..1
	public float Lightning;     // 0..1
	public float WeatherClock;  // seconds
	public float Now;           // seconds since start
	public float Night;         // 0 daylight, 1 moonlit blue hour; shared lighting, never a screen-darkening filter
	public float SnowAmount;    // 0 rain .. 1 snow: the share of the precipitation that falls as snow (cold ground)
	public float DustAmount;    // 0..1 wind-blown sand haze over deserts
}

/// <summary>
/// Wind and rain on an automatic cycle (a squall rolls through every few minutes), or set with 1 clear, 2 windy,
/// 3 storm, 4 automatic. N on foot smoothly toggles moonlit blue hour. Lightning in a storm.
/// Every other component reads it through <see cref="Read"/>.
/// </summary>
[Title( "Weather" ), Category( "Island" ), Icon( "air" ), Order( -20 )]
public sealed class Weather : GpuComponent
{
	[State] public Vector2 Wind = new Vector2( 0.8f, -0.6f );
	[State] public float WindSpeed = 6f;
	[State] public float Rain;
	[State] public int Mode;          // 0 auto, 1 clear, 2 windy, 3 storm
	[State] public float Clock;
	[State] public float Flash;
	/// <summary>How far into the night the camera is: the sun's elevation over the camera's ground (0 sun up, 1 well
	/// below the horizon). Day and night come from the real Sun alone (hold 9 to run the orbits towards night).</summary>
	[State] public float NightBlend;
	/// <summary>The climate under the camera (workstream E): snow instead of rain where the ground is cold, and the
	/// desert's blown sand. Smoothed so flying across a biome border eases the weather over.</summary>
	[State] public float Snow;
	[State] public float Dust;
	[State] public float Polar;

	/// <summary>The world's clocks run 100 times faster while 9 is held (a testing aid): the solar system's orbits and the
	/// weather's clock (rain, wind, storms, snow, drifting clouds). The walker, the ship and the sea keep real time.</summary>
	public static float ClockRate() => sgKeyDown( 57 ) ? 100f : 1f;

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta * ClockRate();
		NightBlend = NightAt( PlanetSpace.WorldToCanonical( Isl.FromSbox( Camera.Main.WorldPosition ) ) );
		for ( int k = 0; k < 4; k++ ) if ( sgKeyPressed( 49 + k ) > 0.5f ) Mode = k == 3 ? 0 : k + 1;
		Clock += dt;
		float wt = Clock;
		float stormy = smoothstep( 0.55f, 0.8f, Isl.Fbm( new Vector2( wt / 150f, 3.7f ), 2 ) );
		float rainTarget = Mode == 1 ? 0f : Mode == 2 ? 0f : Mode == 3 ? 1f : stormy;
		float windTarget = Mode == 1 ? 3f : Mode == 2 ? 11f : Mode == 3 ? 15f : mix( 4f + 6f * Isl.Fbm( new Vector2( wt / 70f, 1.3f ), 2 ), 14f, stormy );
		Rain += (rainTarget - Rain) * (1f - MathF.Exp( -dt / 12f ));
		WindSpeed += (windTarget - WindSpeed) * (1f - MathF.Exp( -dt / 8f ));
		float wa = 0.6f + 0.9f * (Isl.Fbm( new Vector2( wt / 240f, 9.1f ), 2 ) - 0.5f);   // the wind veers slowly
		Wind = new Vector2( MathF.Cos( wa ), -MathF.Sin( wa ) );
		Flash *= MathF.Exp( -dt * 7f );
		// Snow, polar overcast and desert dust from the biome under the camera (Earth-like bodies only).
		float snowTarget = 0f, dustTarget = 0f, polarTarget = 0f;
		var body = PlanetSpace.ActiveBody();
		var geography = Scene.First<PlanetGeography>();
		if ( body.IsValid() && geography.IsValid() && geography.EyeVegetated )
		{
			var up = geography.EyeUp;
			var field = geography.EyeField;
			float altitude = geography.EyeAltitude;
			// Above the weather (a few hundred metres) the climate below no longer matters.
			float near = 1f - smoothstep( 150f, 600f, altitude - max( field.x, 0f ) );
			float temperature = Biome.Temperature( field );
			snowTarget = Biome.SnowFall( temperature );
			polarTarget = (1f - smoothstep( -12f, -4f, temperature )) * near;
			var biomes = Biome.WeightsSeeded( field, 0f, up, body.SafeRadius(), body.Seed );
			dustTarget = clamp( biomes.Desert + biomes.Badlands * 0.6f, 0f, 1f ) * smoothstep( 6f, 13f, WindSpeed ) * near;
		}
		float ease = 1f - MathF.Exp( -dt / 3f );
		Snow += (snowTarget - Snow) * ease;
		Dust += (dustTarget - Dust) * ease;
		Polar += (polarTarget - Polar) * ease;
		if ( Rain > 0.7f && Isl.Hash12( new Vector2( Time.Tick, 3.3f ) ) < 0.0025f * Rain ) Flash = 1f;
	}

	/// <summary>How far into the night a canonical point is: the sun's elevation over its body's ground there (dusk from
	/// 4 degrees above the horizon to 7 below).</summary>
	public static float NightAt( Vector3 canonical )
	{
		var body = PlanetSpace.ActiveBody();
		if ( !body.IsValid() ) return 0f;
		float elevation = dot( body.UpAt( canonical ), PlanetSpace.SunDirectionAt( body.Center ) );
		return 1f - smoothstep( -0.12f, 0.07f, elevation );
	}

	/// <summary>The weather now, for any component (the first Weather in the scene; calm without one).</summary>
	public static Env Read()
	{
		Env e = new Env();
		e.WindDirection = new Vector2( 1f, 0f );
		e.WindStrength = 4f;
		e.Now = Time.Now;
		var w = Scene.First<Weather>();
		if ( w.IsValid() )
		{
			e.WindDirection = w.Wind.Normal;
			e.WindStrength = w.WindSpeed;
			e.RainAmount = w.Rain;
			e.Lightning = w.Flash;
			e.WeatherClock = w.Clock;
			e.Night = w.NightBlend;
			e.SnowAmount = w.Snow;
			e.DustAmount = w.Dust;
			// Cold polar air: frequent light snow under a grey sky.
			e.RainAmount = max( e.RainAmount, 0.3f * w.Polar );
		}
		var body = PlanetSpace.ActiveBody();
		if ( body.IsValid() && body.Kind != 0 )
		{
			// Earth presets keep their own state while travelling; no terrestrial rain, gusts or lightning on other bodies.
			e.WindStrength = 0f; e.RainAmount = 0f; e.Lightning = 0f; e.Night = 0f; e.SnowAmount = 0f; e.DustAmount = 0f;
		}
		return e;
	}

	// ---- rain on the lens, the grey veil of a squall, and a gentle vignette (screen space, before tonemapping) ------
	[Draw( After = Stage.Lighting )]
	Color Lens( in ScreenPixel px )
	{
		// While the volumetric light is live the lens comes after the air: VolumetricLight.Apply ends with LensOver.
		var air = Scene.First<VolumetricLight>();
		if ( air.IsValid() && air.Live ) return px.Color;
		var c = LensOver( px.Color.Rgb, px.Pixel, px.Uv );
		return new Color( c.x, c.y, c.z, 1f );
	}
	/// <summary>Rain on the lens, the sun's glare and a gentle vignette over a pixel's colour (screen space, HDR).</summary>
	public static Vector3 LensOver( Vector3 col, Vector2 pixel, Vector2 screenUv )
	{
		var e = Read();
		var frame = new PlanetFrame();
		bool haveFrame = false;
		if ( e.RainAmount != 0f )
		{
			frame = PlanetSpace.Frame(); haveFrame = true;
			e.RainAmount *= 1f - smoothstep( 100f, 700f, PlanetSpace.ToLocalIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) ).y );
		}
		// No screen-wide rain veil: the rain's haze is distance fog (FogIn), so near things keep their contrast.
		if ( e.RainAmount > 0.02f )
		{
			var uv = pixel / iResolution.y;
			var fwd = Camera.Main.WorldRotation.Forward;
			var f = Isl.DirFromSbox( fwd );
			float side = dot( e.WindDirection, new Vector2( f.z, -f.x ).Normal );   // wind across the view slants the rain
			float s = 0f;
			if ( e.SnowAmount < 0.999f )
			{
				for ( int l = 0; l < 3; l++ )
				{
					float sc = 1f + l * 0.8f;
					var q = uv * new Vector2( 110f, 4f ) * sc;
					q.x += q.y * side * 0.35f * e.WindStrength / 10f * 25f;
					q.y += e.Now * (22f + l * 9f);
					var cell = floor( q );
					float h = Isl.Hash12( cell + l * 31f );
					float dropY = fract( q.y + h * 10f );
					float x = MathF.Abs( fract( q.x ) - 0.5f );
					s += step( h, 0.08f * e.RainAmount ) * smoothstep( 0.06f, 0f, x ) * smoothstep( 0f, 0.3f, dropY ) * (1f - dropY) / sc;
				}
				s *= 1f - e.SnowAmount;
			}
			// Snow: slow flakes drifting with the wind, swaying, in three depths (near ones large and soft).
			if ( e.SnowAmount > 0.001f )
			{
				for ( int l = 0; l < 4; l++ )
				{
					float sc = 1f + l * 0.9f;
					var q = uv * 14f * sc;
					q.x += e.Now * side * e.WindStrength * 0.08f * sc + sin( e.Now * 0.7f + l * 1.3f ) * 0.4f;
					q.y += e.Now * (0.9f + l * 0.35f);
					var cell = floor( q );
					float h = Isl.Hash12( cell + l * 17f );
					var centre = new Vector2( Isl.Hash12( cell + l * 17f + 3.1f ), Isl.Hash12( cell + l * 17f + 7.7f ) ) * 0.7f + 0.15f;
					centre.x += sin( e.Now * (1.1f + h * 1.7f) + h * 30f ) * 0.12f;
					float radius = mix( 0.035f, 0.075f, Isl.Hash12( cell + 5.3f ) ) * (l == 0 ? 1.6f : 1f);
					float d = (fract( q ) - centre).Length;
					s += step( h, 0.35f * e.RainAmount ) * smoothstep( radius, radius * 0.25f, d ) * e.SnowAmount * 2.2f / sc;
				}
			}
			var rainLight = mix( new Vector3( 0.7f, 0.75f, 0.8f ), new Vector3( 0.075f, 0.11f, 0.18f ), e.Night );
			col += rainLight * s * 0.35f;
		}
		foreach ( var sunLens in Scene.All<WorldSunLens>() )
		{
			if ( sunLens.SunFlareStrength > 0f && e.Night < 0.999f )
			{
				if ( !haveFrame ) frame = PlanetSpace.Frame();
				col += sunLens.SunFlare( screenUv, e, frame );
			}
			break;
		}
		var v = pixel / iResolution.xy - 0.5f;
		col *= 1f - dot( v, v ) * 0.35f;
		return col;
	}
}

/// <summary>Light and sky shared by every surface: the sun, the sky's colour and irradiance, gusts, haze, BRDFs.</summary>
public static class Light
{
	/// <summary>The wind's bend at a point (the tip displacement of a 0.5 m plant); gusts roll downwind as broad waves.
	/// Shared by everything that sways (props, the field's plants).</summary>
	public static Vector2 Wind( Env e, Vector2 p, out float wave )
	{
		var wd = e.WindDirection;
		float ws = e.WindStrength;
		float t = e.Now;
		float g = Gust( e, p );
		float n = Isl.Noise( p * 0.16f - wd * t * (0.35f + ws * 0.07f) );
		float n2 = Isl.Noise( p * 0.55f + new Vector2( -wd.y, wd.x ) * 3f - wd * t * (0.9f + ws * 0.12f) );
		wave = Math.Clamp( n * g * 1.3f, 0f, 1f );
		float s = (0.018f + 0.011f * ws) * (0.2f + 1.25f * wave + 0.35f * n2);
		var dir = (wd + 0.45f * new Vector2( n2 - 0.5f, n - 0.5f )).Normal;
		return dir * s;
	}

	/// <summary>The fixed world sun expressed in the receiver's transported tangent frame.</summary>
	/// <summary>The Sun in a chart point's local frame (the body turns: PlanetSpace.RelativeSunDirection).</summary>
	public static Vector3 SunDirection( Vector3 chart ) => PlanetSpace.DirectionToLocalAt( chart, PlanetSpace.RelativeSunDirection(), PlanetSpace.BaseRadius() );
	/// <summary>Opaque props' sun shadows, in island space; multiply direct light only.</summary>
	public static float MeshShadow( Vector3 position, Vector3 normal ) => IslandLighting.islandMeshShadow( PlanetSpace.ToWorld( position ), PlanetSpace.DirectionToWorld( position, normal ) );

	/// <summary>Static coastal contact and canopy visibility. Applies to sky light, never direct or emitted light.</summary>
	public static float AmbientVisibility( Vector3 p, Vector3 n )
	{
		if ( !Terrain.CameraOnTile() ) return 1f;
		var coastal = Scene.First<CoastalOcclusion>();
		return coastal.IsValid() ? coastal.AmbientAt( p, n ) : 1f;
	}

	/// <summary>
	/// Diffuse illumination from five patches of the living water. The persistent field supplies a stable average;
	/// tiny luminous veins belong to the water material, not to noisy light projected onto nearby surfaces.
	/// </summary>
	public static Vector3 TideIrradiance( Env e, Vector3 p, Vector3 n )
	{
		if ( !Terrain.CameraOnTile() || e.Night < 0.001f || p.y < -3f || p.y > 4.5f ) return Vector3.Zero;
		// The five sources all have y=0. Reject the entire cross when even its most favourable direction is
		// behind the receiver; flat deck tops and most dry ground then need no component or field lookup.
		if ( 1.8f * MathF.Max( MathF.Abs( n.x ), MathF.Abs( n.z ) ) <= n.y * p.y ) return Vector3.Zero;
		var cameraDelta = p - PlanetSpace.CameraLocal();
		float distanceSquared = dot( cameraDelta, cameraDelta );
		if ( distanceSquared > 4900f ) return Vector3.Zero;
		var bio = Scene.First<BioTide>();
		if ( !bio.IsValid() || !bio.Active ) return Vector3.Zero;
		var total = Vector3.Zero;
		for ( int i = 0; i < 5; i++ )
		{
			// A cross around the receiver, aligned to world axes and independent of the camera and fine waves.
			var offset = i == 0 ? Vector2.Zero : i == 1 ? new Vector2( 1.8f, 0f ) : i == 2 ? new Vector2( -1.8f, 0f )
				: i == 3 ? new Vector2( 0f, 1.8f ) : new Vector2( 0f, -1.8f );
			var delta = new Vector3( offset.x, -p.y, offset.y );
			float d2 = dot( delta, delta );
			float cosine = MathF.Max( dot( n, delta / MathF.Sqrt( MathF.Max( d2, 0.01f ) ) ), 0f );
			if ( cosine <= 0f ) continue;
			var xz = new Vector2( p.x, p.z ) + offset;
			var field = bio.FieldAt( xz );
			float activity = field.x + field.y * 0.45f;
			if ( activity < 0.001f || field.w > 0.04f ) continue;
			// Sources remain at mean sea level: an upward-facing deck cannot receive light through its underside.
			var color = mix( new Vector3( 0.035f, 0.18f, 0.72f ), new Vector3( 0.015f, 0.88f, 0.72f ), Math.Clamp( field.x * 0.8f, 0f, 1f ) );
			total += color * activity * cosine / (1f + d2 * 0.35f);
		}
		float rangeFade = distanceSquared <= 2025f ? 1f : 1f - smoothstep( 45f, 70f, MathF.Sqrt( distanceSquared ) );
		float fade = smoothstep( -3f, -1f, p.y ) * (1f - smoothstep( 2.5f, 4.5f, p.y )) * rangeFade;
		return total * (bio.Gain * 0.11f * e.Night * fade);
	}

	// The landing's opaque deck blocks a lamp above it. This is the shared deck footprint, not a screen-space
	// mask; railings, cargo and small props do not have local-light shadow maps in this bounded lighting pass.
	static float LampVisibility( Vector3 p, Vector3 source )
	{
		float dy = source.y - p.y;
		if ( MathF.Abs( dy ) < 0.001f ) return 1f;
		int count = 0;
		foreach ( var deck in Scene.All<WalkableDeck>() )
		{
			if ( count >= 4 ) break;
			count++;
			var origin = Isl.FromSbox( deck.WorldPosition );
			float t = (origin.y - p.y) / dy;
			if ( t <= 0.001f || t >= 0.999f ) continue;
			var at = mix( p, source, t ) - origin;
			var direction = deck.Direction.Length > 0.001f ? deck.Direction.Normal : new Vector2( 1f, 0f );
			float along = dot( new Vector2( at.x, at.z ), direction );
			float across = MathF.Abs( dot( new Vector2( at.x, at.z ), new Vector2( -direction.y, direction.x ) ) );
			if ( along >= deck.RampLength && along <= deck.Length && across < deck.Width * 0.5f ) return 0f;
		}
		return 1f;
	}

	/// <summary>Bounded practical lights, with normal-aware diffuse and rough specular; evaluated before fog.</summary>
	public static Vector3 LampSurface( Env e, Vector3 p, Vector3 n, Vector3 v, Vector3 albedo, float rough, float f0 )
	{
		var col = NuclearWarhead.SurfaceLight( p, n, v, albedo, rough, f0 );
		col += WorldVehicleLights.SurfaceChart( p, n, v, albedo, rough, f0 );
		if ( e.Night < 0.001f ) return col;
		// Placed lamps stand in the scene body's chart: they light the body they are on.
		bool sceneBody = PlanetSpace.OnSceneBody();
		int count = 0;
		foreach ( var lamp in Scene.All<IslandLamp>() )
		{
			if ( !sceneBody || count >= 4 ) break;
			count++;
			var delta = Isl.FromSbox( lamp.WorldPosition ) - p;
			float d2 = dot( delta, delta ), radius = MathF.Max( lamp.Range, 0.1f );
			if ( d2 >= radius * radius ) continue;
			var l = delta / MathF.Sqrt( MathF.Max( d2, 0.001f ) );
			float NoL = MathF.Max( dot( n, l ), 0f );
			if ( NoL < 0.001f ) continue;
			if ( LampVisibility( p, p + delta ) < 0.5f ) continue;
			var h = (v + l).Normal;
			float NoV = MathF.Max( dot( n, v ), 0.001f );
			// A finite flame softens the highlight, including at very short distances.
			float a = MathF.Max( rough * rough, 0.08f );
			float F = F_Schlick( f0, MathF.Max( dot( v, h ), 0f ) );
			float spec = D_GGX( MathF.Max( dot( n, h ), 0f ), a ) * V_SmithGGX( NoV, NoL, a ) * F;
			float window = 1f - d2 / (radius * radius);
			float attenuation = window * window / (1f + d2);
			var radiance = lamp.Tint.Rgb * MathF.Max( lamp.Intensity, 0f ) * e.Night * attenuation;
			col += radiance * NoL * (albedo * (1f - F) + new Vector3( spec * 3.14159f ));
		}
		// The chart lamps binned round the camera (LightGrid): an imported map's hundreds of lights, by cell.
		var grid = Scene.First<LightGrid>();
		if ( grid.IsValid() )
		{
			int gridCount;
			int first = grid.CellAt( p, out gridCount );
			for ( int i = 0; i < Loop.Rolled( LightGrid.Slots ); i++ )
			{
				if ( i >= gridCount ) break;
				var lamp = grid.CellLamp[first + i];
				var delta = new Vector3( lamp.x, lamp.y, lamp.z ) - p;
				float d2 = dot( delta, delta ), radius = MathF.Max( lamp.w, 0.1f );
				if ( d2 >= radius * radius ) continue;
				var l = delta / MathF.Sqrt( MathF.Max( d2, 0.001f ) );
				float NoL = MathF.Max( dot( n, l ), 0f );
				if ( NoL < 0.001f ) continue;
				var cone = grid.CellCone[first + i];
				float spot = 1f;
				if ( cone.w > 0f ) spot = smoothstep( cone.w, mix( cone.w, 1f, 0.3f ), dot( -l, new Vector3( cone.x, cone.y, cone.z ) ) );
				if ( spot < 0.001f ) continue;
				var tint = grid.CellTint[first + i];
				var h = (v + l).Normal;
				float NoV = MathF.Max( dot( n, v ), 0.001f );
				float a = MathF.Max( rough * rough, 0.08f );
				float F = F_Schlick( f0, MathF.Max( dot( v, h ), 0f ) );
				float spec = D_GGX( MathF.Max( dot( n, h ), 0f ), a ) * V_SmithGGX( NoV, NoL, a ) * F;
				float window = 1f - d2 / (radius * radius);
				float attenuation = window * window / (1f + d2);
				var radiance = new Vector3( tint.x, tint.y, tint.z ) * tint.w * e.Night * attenuation * spot;
				col += radiance * NoL * (albedo * (1f - F) + new Vector3( spec * 3.14159f ));
			}
		}
		// The composed sites' lamps (template light anchors: campfires, braziers, lit windows; PlacedSites).
		var sites = Scene.First<PlacedSites>();
		if ( !sites.IsValid() ) return col;
		for ( int i = 0; i < Loop.Rolled( PlacedSites.MaxLamps ); i++ )
		{
			if ( i >= sites.LampCount ) break;
			var lamp = sites.LampChart[i];
			var delta = new Vector3( lamp.x, lamp.y, lamp.z ) - p;
			float d2 = dot( delta, delta ), radius = MathF.Max( lamp.w, 0.1f );
			if ( d2 >= radius * radius ) continue;
			var l = delta / MathF.Sqrt( MathF.Max( d2, 0.001f ) );
			float NoL = MathF.Max( dot( n, l ), 0f );
			if ( NoL < 0.001f ) continue;
			var tint = sites.LampTint[i];
			float window = 1f - d2 / (radius * radius);
			float attenuation = window * window / (1f + d2);
			col += new Vector3( tint.x, tint.y, tint.z ) * tint.w * e.Night * attenuation * NoL * albedo;
		}
		return col;
	}

	/// <summary>Sunlight above any atmosphere (the Moon, Mercury, orbit): near white, a little brighter than at Earth's surface.</summary>
	public static Vector3 SunAboveAir => new Vector3( 1f, 0.97f, 0.93f ) * 3.3f;

	public static Vector3 SunColor( Env e )
	{
		// Under a storm deck the clouds are the light source (SkyIrradiance); only a faint directional key survives.
		var day = mix( new Vector3( 1f, 0.87f, 0.7f ) * 3.1f, new Vector3( 0.07f, 0.075f, 0.085f ), MathF.Pow( e.RainAmount, 0.7f ) );
		// The moonlit preset retains the scene light's direction, so custom and native shadow projections agree.
		var moon = mix( new Vector3( 0.035f, 0.055f, 0.09f ), new Vector3( 0.012f, 0.019f, 0.032f ), e.RainAmount );
		return mix( day, moon, e.Night );
	}

	public static Vector3 Sky( Env e, Vector3 rd ) => SkyRadiance( e, rd, true, Isl.SunDir );
	public static Vector3 SkyAt( Env e, Vector3 chart, Vector3 rd ) => SkyRadiance( e, rd, true, SunDirection( chart ) );
	/// <summary>The sky along a local ray with the local sun already known (Sky's per-frame fast path).</summary>
	public static Vector3 SkyWithSun( Env e, Vector3 rd, Vector3 sun ) => SkyRadiance( e, rd, true, sun );
	/// <summary>Broad sky radiance for rough reflections; the material's BRDF integrates the sun separately.</summary>
	public static Vector3 SkyEnvironment( Env e, Vector3 rd ) => SkyRadiance( e, rd, false, Isl.SunDir );
	public static Vector3 SkyEnvironmentAt( Env e, Vector3 chart, Vector3 rd ) => SkyRadiance( e, rd, false, SunDirection( chart ) );
	/// <summary>Broad sky radiance along rd for a sun direction in the same local frame (y up at the receiver).</summary>
	public static Vector3 SkyEnvironmentWithSun( Env e, Vector3 rd, Vector3 sun ) => SkyRadiance( e, rd, false, sun );
	static Vector3 SkyRadiance( Env e, Vector3 rd, bool sunDisk, Vector3 sunDirection )
	{
		e.Night = MathF.Max( e.Night, 1f - smoothstep( -0.2f, 0.2f, sunDirection.y ) );
		float y = MathF.Max( rd.y, 0f );
		var zen = mix( new Vector3( 0.035f, 0.2f, 0.48f ), new Vector3( 0.28f, 0.31f, 0.36f ), e.RainAmount );
		var hor = mix( new Vector3( 0.4f, 0.67f, 0.79f ), new Vector3( 0.5f, 0.53f, 0.56f ), e.RainAmount );
		var c = mix( hor, zen, MathF.Pow( y, 0.45f ) );
		float sd = Math.Clamp( dot( rd, sunDirection.Normal ), 0f, 1f );
		c += new Vector3( 1f, 0.75f, 0.45f ) * MathF.Pow( sd, 6f ) * 0.35f * (1f - e.RainAmount);
		// A small angular disk keeps the sun distinct after exposure instead of bleaching a large patch of sky.
		c += new Vector3( 1f, 0.9f, 0.7f ) * ((sunDisk ? smoothstep( 0.99994f, 0.999985f, sd ) * 18f : 0f) + MathF.Pow( sd, 256f ) * 0.18f) * (1f - e.RainAmount) * (1f - e.RainAmount);
		if ( rd.y < 0f ) c = mix( hor * 0.9f, new Vector3( 0.1f, 0.25f, 0.32f ), smoothstep( 0f, -0.4f, rd.y ) );
		var nightZen = mix( new Vector3( 0.006f, 0.014f, 0.04f ), new Vector3( 0.009f, 0.014f, 0.025f ), e.RainAmount );
		var nightHor = mix( new Vector3( 0.045f, 0.06f, 0.105f ), new Vector3( 0.025f, 0.034f, 0.05f ), e.RainAmount );
		var night = mix( nightHor, nightZen, MathF.Pow( y, 0.45f ) );
		night += new Vector3( 0.045f, 0.07f, 0.12f ) * MathF.Pow( sd, 64f ) * (1f - e.RainAmount);
		if ( sunDisk ) night += new Vector3( 0.48f, 0.65f, 1.02f ) * smoothstep( 0.99994f, 0.999985f, sd ) * (1f - e.RainAmount);
		if ( rd.y < 0f ) night = mix( nightHor * 0.6f, new Vector3( 0.005f, 0.013f, 0.024f ), smoothstep( 0f, -0.4f, rd.y ) );
		c = mix( c, night, e.Night );
		c += e.Lightning * new Vector3( 0.5f, 0.55f, 0.7f ) * (1f - y * 0.5f);
		return c;
	}

	/// <summary>The sky's light arriving round a normal (cosine-weighted), for diffuse ambient.</summary>
	public static Vector3 SkyIrradiance( Env e, Vector3 n )
	{
		var zen = mix( new Vector3( 0.17f, 0.33f, 0.66f ), new Vector3( 0.3f, 0.32f, 0.36f ), e.RainAmount );
		var hor = mix( new Vector3( 0.5f, 0.62f, 0.76f ), new Vector3( 0.42f, 0.44f, 0.47f ), e.RainAmount );
		var gnd = mix( new Vector3( 0.34f, 0.3f, 0.24f ), new Vector3( 0.2f, 0.2f, 0.2f ), e.RainAmount ) * 0.6f;
		var c = n.y > 0f ? mix( hor, zen, n.y ) : mix( hor, gnd, -n.y );
		c += new Vector3( 1f, 0.8f, 0.55f ) * 0.18f * MathF.Max( dot( n, Isl.SunDir ), 0f ) * (1f - e.RainAmount);
		c += new Vector3( 0.62f, 0.5f, 0.34f ) * 0.45f * Math.Clamp( 1f - n.y, 0f, 1f ) * (1f - e.RainAmount * 0.7f);
		var nightZen = new Vector3( 0.012f, 0.026f, 0.055f );
		var nightHor = new Vector3( 0.03f, 0.04f, 0.067f );
		var nightGround = new Vector3( 0.009f, 0.013f, 0.019f );
		var night = n.y > 0f ? mix( nightHor, nightZen, n.y ) : mix( nightHor, nightGround, -n.y );
		c = mix( c, night * (1f - e.RainAmount * 0.35f) * 1.2f, e.Night );
		return c + e.Lightning * new Vector3( 0.4f, 0.45f, 0.6f );
	}

	/// <summary>Gusts: slow swells of the wind, travelling downwind.</summary>
	public static float Gust( Env e, Vector2 p )
	{
		float x = dot( p, e.WindDirection ) * 0.05f - e.Now * e.WindStrength * 0.05f;
		return 0.65f + 0.35f * MathF.Sin( x * 3.1f + 1.7f * MathF.Sin( e.Now * 0.21f ) ) * (0.6f + 0.4f * MathF.Sin( e.Now * 0.73f + p.y * 0.03f ));
	}

	/// <summary>A cheap stand-in for the clouds (reflections, cloud shadows): coverage over a ground point.</summary>
	public static float CloudCover2D( Env e, Vector2 xz )
	{
		var direction = PlanetGeography.Direction( xz );
		var p = new Vector2( direction.x + direction.y * 0.37f, direction.z - direction.y * 0.21f ) * PlanetSpace.BaseRadius();
		var q = p * (0.00085f * PlanetSky.CloudScale( PlanetSpace.Radius() )) + e.WindDirection * e.WeatherClock * (0.0012f + e.WindStrength * 0.00045f);
		float n = Isl.Fbm( q * 1.3f + 3f, 4 );
		float cov = mix( 0.42f, 0.82f, e.RainAmount ) + 0.15f * e.RainAmount * e.RainAmount * e.RainAmount;
		return smoothstep( 1f - cov, 1f - cov + 0.25f, n );
	}
	public static float CloudShadowSlow( Env e, Vector3 p )
	{
		var body = PlanetSpace.ActiveBody();
		if ( body.IsValid() && body.Kind != 0 ) return 1f;
		float radius = PlanetSpace.Radius();
		var sun = SunDirection( p );
		if ( radius > 0f && (sun.y <= 0f || p.y >= PlanetSky.CloudTop( radius )) ) return 1f;
		var q = p + sun * ((PlanetSky.CloudMiddle( radius ) - p.y) / MathF.Max( sun.y, 0.05f ));
		return 1f - 0.75f * CloudCover2D( e, new Vector2( q.x, q.z ) );
	}
	/// <summary>The clouds' shadow at a point: the sky's per-frame map (a texture fetch), or the noise itself without a sky.</summary>
	public static float CloudShadow( Env e, Vector3 p )
	{
		var sky = Scene.First<Sky>();
		// ShadeAt's map, else the noise: one CloudShadowSlow expansion for both the missing map and points beyond it.
		float shade = sky.IsValid() ? sky.ShadeMapAt( p ) : -1f;
		return shade >= 0f ? shade : CloudShadowSlow( e, p );
	}

	/// <summary>Distance haze (thicker in rain).</summary>
	public static Vector3 Fog( Env e, Vector3 col, float t, Vector3 rd )
	{
		return FogIn( PlanetSpace.Frame(), PlanetSpace.BaseRadius(), e, col, t, rd,
			Isl.FromSbox( Render.CameraPosition ), Isl.FromSbox( Camera.Main.WorldPosition ) );
	}
	/// <summary>The haze along the body-relative segment (t, rd: the surfaces' true distance, its direction carried to the
	/// surface) and the cloud deck along the camera's own ray to the rendered point world (render space, where the clouds
	/// are). The clouds once took the body-space pair as well: the bent render world parts from it with distance, and
	/// "is the surface behind the deck" flipped along a line, a bent rectangle of cloud over the land and sea below a ship.</summary>
	public static Vector3 FogSeen( Env e, Vector3 col, float t, Vector3 rd, Vector3 world )
	{
		var ro = Isl.FromSbox( Render.CameraPosition );
		var seen = world - ro;
		float seenT = seen.Length;
		return FogCloudIn( PlanetSpace.Frame(), PlanetSpace.BaseRadius(), e, col, t, rd, ro, Isl.FromSbox( Camera.Main.WorldPosition ), seen / MathF.Max( seenT, 1e-6f ), seenT );
	}
	/// <summary>Prepared frame and view origins; auxiliary views retain the main camera's marine-haze origin.</summary>
	public static Vector3 FogIn( PlanetFrame frame, float baseRadius, Env e, Vector3 col, float t, Vector3 rd, Vector3 ro, Vector3 marineEye )
		=> FogCloudIn( frame, baseRadius, e, col, t, rd, ro, marineEye, rd, t );
	/// <summary>FogIn with the cloud deck's own ray and distance (render space; FogSeen).</summary>
	public static Vector3 FogCloudIn( PlanetFrame frame, float baseRadius, Env e, Vector3 col, float t, Vector3 rd, Vector3 ro, Vector3 marineEye, Vector3 cloudRay, float cloudT )
	{
		var body = PlanetSpace.ActiveBody();
		if ( body.IsValid() && body.Kind != 0 )
		{
			if ( body.AtmosphereDensity <= 0f || body.AtmosphereHeight <= 0f || t <= 0f ) return col;
			var origin = PlanetSpace.WorldToCanonicalIn( frame, ro );
			var receiver = PlanetSpace.WorldToCanonicalIn( frame, ro + rd * t );
			var segment = receiver - origin;
			float distance = segment.Length;
			if ( distance <= 0f ) return col;
			float trans;
			var air = PlanetSky.BodyAir( e, body, origin, segment / distance, distance, out trans );
			return col * trans + air;
		}
		// The main view: Sky captured the eye's chart point, its ray matrix and its sun once this frame (March, thread 0),
		// so every material's haze skips the planet-space chain per pixel. Other views (and no Sky) take the full path.
		var skyNow = Scene.First<Sky>();
		bool mainEye = skyNow.IsValid() && skyNow.CloudReady && (ro - skyNow.SkyEye).Length < 0.001f && (marineEye - ro).Length < 0.001f;
		var camera = mainEye ? skyNow.SkyLocal : PlanetSpace.ToLocalIn( frame, ro );
		var localRay = mainEye ? skyNow.SkyM0 * rd.x + skyNow.SkyM1 * rd.y + skyNow.SkyM2 * rd.z : PlanetSpace.DirectionToLocalIn( frame, camera, rd );
		float radius = frame.CurvatureRadius;
		float bend = radius > 0f ? Math.Clamp( baseRadius / radius, 0f, 1f ) : 0f;
		// Start the altitude transition while the view is still flat; distance haze joins gradually as it bends.
		float altitudeBlend = smoothstep( 60f, 220f, camera.y );
		float curvatureBlend = smoothstep( 0f, 0.05f, bend );
		float orbit = MathF.Max( altitudeBlend, curvatureBlend * smoothstep( 450f, 900f, t ) );
		var marine = col;
		if ( orbit < 1f )
		{
			var marineChart = mainEye ? camera : PlanetSpace.ToLocalIn( frame, marineEye );
			var localSun = mainEye ? skyNow.SkySun : PlanetSpace.DirectionToLocalAt( marineChart, PlanetSpace.RelativeSunDirection(), baseRadius );
			// Over the island the haze also scatters the light the ground below reflects upwards (GI probes, looking down).
			// (marineEye is always the main camera: TerrainRadiance reads it once per frame)
			var groundGlow = Vector3.Zero;
			var radiance = Scene.First<TerrainRadiance>();
			if ( radiance.IsValid() ) groundGlow = radiance.EyeGlow;
			marine = MarineFogIn( e, col, t, localRay, marineChart, localSun, groundGlow );
		}
		if ( orbit > 0f )
		{
			float trans;
			var worldSun = PlanetSpace.FrameVector( frame, PlanetSpace.CanonicalSunDirection );
			var air = PlanetSky.AirIn( e, ro, rd, t, radius, baseRadius, worldSun, out trans );
			marine = orbit >= 1f ? col * trans + air : mix( marine, col * trans + air, orbit );
		}
		float cloudBlend = MathF.Max( altitudeBlend, curvatureBlend );
		if ( cloudBlend > 0f && camera.y > MathF.Min( 650f, baseRadius * 0.065f ) * 0.75f )
		{
			var sky = Scene.First<Sky>();
			if ( sky.IsValid() ) marine = mix( marine, sky.CloudOver( marine, cloudRay, cloudT ), cloudBlend );
		}
		return marine;
	}
	static Vector3 MarineFogIn( Env e, Vector3 col, float t, Vector3 rd, Vector3 ro, Vector3 sun, Vector3 groundGlow )
	{
		// marine haze, thinning with height (its optical depth integrated along the ray from the eye), lit by the sky
		// and by the sun scattering forward through it: the warm glow towards the sun and the blue depth of the
		// distant hills that give Tsushima's landscapes their layers. VolumetricLight shadows it and adds the near mist.
		var T = MarineTransmittance( e, ro.y, rd.y, t );
		return col * T + MarineHazeLight( e, rd, sun, groundGlow ) * (1f - T);
	}

	// ---- the marine air: one definition shared by the materials' fog and the volumetric light ----------------------
	public const float HazeHeight = 70f;   // scale height of the marine haze (metres)
	/// <summary>The haze's extinction at sea level (per metre).</summary>
	public static float HazeDensity( Env e ) => mix( 0.0011f, 0.0065f, e.RainAmount ) + e.DustAmount * 0.0045f;
	/// <summary>The haze's extinction (per metre, green) at height y.</summary>
	public static float HazeExtinction( Env e, float y ) => HazeDensity( e ) * MathF.Exp( -MathF.Max( y, -2f ) / HazeHeight );
	/// <summary>Transmittance of the haze from height y0 along a ray rising k per metre, over t metres.</summary>
	public static Vector3 MarineTransmittance( Env e, float y0, float k, float t )
	{
		float d0 = HazeDensity( e );
		float y = MathF.Max( y0, -2f );
		// Difference of endpoint densities stays finite for a long downward ray from space.
		float od = MathF.Abs( k ) < 1e-3f ? d0 * MathF.Exp( -y / HazeHeight ) * t
		                                  : d0 * HazeHeight * (MathF.Exp( -y / HazeHeight ) - MathF.Exp( -MathF.Max( y + k * t, -2f ) / HazeHeight )) / k;
		return new Vector3( MathF.Exp( -od * 0.85f ), MathF.Exp( -od * 1.0f ), MathF.Exp( -od * 1.2f ) );   // a touch more blue scattered away
	}
	/// <summary>The light the marine air scatters towards the eye along rd (unshadowed): sky, ground glow, the sun's glow.</summary>
	public static Vector3 MarineHazeLight( Env e, Vector3 rd, Vector3 sun, Vector3 groundGlow )
	{
		float cs = dot( rd, sun );
		const float g = 0.55f;
		float phase = (1f - g * g) / MathF.Pow( 1f + g * g - 2f * g * cs, 1.5f );   // 4 pi x Henyey-Greenstein
		var rainHaze = mix( new Vector3( 0.5f, 0.53f, 0.56f ), new Vector3( 0.018f, 0.028f, 0.045f ), e.Night );
		var amb = mix( SkyRadiance( e, new Vector3( rd.x, 0.03f, rd.z ).Normal, true, sun ), rainHaze, e.RainAmount ) * 0.9f;
		// Isotropic share of the light coming up from the ground (half the sphere of the haze's surroundings).
		amb += groundGlow * 0.35f;
		// Blown desert sand: the haze turns ochre.
		amb = mix( amb, amb * new Vector3( 1.25f, 0.95f, 0.62f ), e.DustAmount * 0.8f );
		return amb + SunColor( e ) * phase * 0.06f * (1f - e.RainAmount);
	}

	// ---- physically based shading ----------------------------------------------------------------------------------
	public static float D_GGX( float NoH, float a ) { float a2 = a * a; float d = NoH * NoH * (a2 - 1f) + 1f; return a2 / (3.14159f * d * d); }
	public static float V_SmithGGX( float NoV, float NoL, float a )
	{
		float a2 = a * a;
		float gv = NoL * MathF.Sqrt( NoV * NoV * (1f - a2) + a2 );
		float gl = NoV * MathF.Sqrt( NoL * NoL * (1f - a2) + a2 );
		return 0.5f / MathF.Max( gv + gl, 1e-5f );
	}
	public static float F_Schlick( float f0, float VoH ) => f0 + (1f - f0) * MathF.Pow( 1f - VoH, 5f );
	public static float Fd_Burley( float NoV, float NoL, float LoH, float rough )
	{
		float f90 = 0.5f + 2f * rough * LoH * LoH;
		return (1f + (f90 - 1f) * MathF.Pow( 1f - NoL, 5f )) * (1f + (f90 - 1f) * MathF.Pow( 1f - NoV, 5f )) / 3.14159f;
	}
	/// <summary>Karis' analytic fit of the split-sum lookup.</summary>
	public static float EnvBRDF( float f0, float rough, float NoV )
	{
		var r = rough * new Vector4( -1f, -0.0275f, -0.572f, 0.022f ) + new Vector4( 1f, 0.0425f, 1.04f, -0.04f );
		float a004 = MathF.Min( r.x * r.x, MathF.Pow( 2f, -9.28f * NoV ) ) * r.x + r.y;
		var AB = new Vector2( -1.04f, 1.04f ) * a004 + new Vector2( r.z, r.w );
		return f0 * AB.x + AB.y;
	}
}
