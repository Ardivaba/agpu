using static Sandbox.Gpu.Glsl;

/// <summary>Physical Sun lens settings and source cache; Weather applies the contribution in its existing pass.</summary>
[Title( "Sun lens" ), Category( "Island" ), Icon( "flare" ), Order( 121 )]
public sealed class WorldSunLens : GpuComponent
{
	/// <summary>Subtle physical-Sun lens glare. Zero disables source sampling and the lens contribution.</summary>
	[Property, Range( 0f, 1f )] public float SunFlareStrength { get; set; } = 0.3f;
	[Local] public GameObject SunFlareBody;

	protected override void OnUpdate()
	{
		var cached = SunFlareBody.Get<PlanetBody>();
		if ( cached.IsValid() && cached.Active && cached.Kind == 4 ) return;
		SunFlareBody = GameObject.None;
		var solar = Scene.First<SolarSystem>();
		if ( !solar.IsValid() || !solar.Ready || !solar.HasSun ) return;
		foreach ( var body in Scene.All<PlanetBody>() )
			if ( body.Active && body.Kind == 4 ) { SunFlareBody = body.GameObject; break; }
	}

	/// <summary>Five texel-centred samples of the real stellar surface, before tone mapping.</summary>
	public Vector3 SunFlare( Vector2 uv, Env weather, PlanetFrame frame )
	{
		if ( SunFlareStrength <= 0f || weather.Night >= 0.999f ) return Vector3.Zero;
		var source = SunFlareBody.Get<PlanetBody>().ReadRenderSphere();
		if ( !source.IsActive || source.SurfaceKind != 4 ) return Vector3.Zero;
		var eye = Isl.FromSbox( Render.CameraPosition );
		// Distant stellar spheres use the rigid frame even while nearby terrain unrolls.
		var center = PlanetSpace.CanonicalToWorldRigidIn( frame, source.SphereCenter );
		var clip = SunLensInterop.islandSunClip( center );
		float radius = source.SphereRadius;
		if ( clip.w <= radius * 1.05f ) return Vector3.Zero;
		var sunUv = new Vector2( clip.x, clip.y ) / clip.w * 0.5f + 0.5f;
		float edge = min( min( sunUv.x, 1f - sunUv.x ), min( sunUv.y, 1f - sunUv.y ) );
		float fade = smoothstep( 0f, 0.07f, edge ) * (1f - weather.Night);
		if ( fade <= 0f ) return Vector3.Zero;
		var upClip = SunLensInterop.islandSunClip( center + SunLensInterop.islandSunUp() * radius );
		float discY = abs( upClip.y / upClip.w * 0.5f + 0.5f - sunUv.y );
		float aspect = iResolution.x / iResolution.y;
		var delta = (uv - sunUv) * new Vector2( aspect, 1f );
		float haloRadius = 0.025f + min( discY, 0.2f ) * 0.65f;
		float streakLength = 0.13f + min( discY, 0.15f );
		var axis = new Vector2( 0.5f, 0.5f ) - sunUv;
		var g1 = (uv - sunUv - axis * 1.35f) * new Vector2( aspect, 1f );
		var g2 = (uv - sunUv - axis * 1.8f) * new Vector2( aspect, 1f );
		// Each excluded contribution is below 0.00005, so their sum cannot pass the
		// existing 0.0002 shape threshold. Margins cover float boundary rounding.
		if ( !InsideSupport( delta, g1, g2, haloRadius, streakLength ) ) return Vector3.Zero;
		float halo = exp( -dot( delta, delta ) / (haloRadius * haloRadius) ) * 0.15f;
		float streak = exp( -abs( delta.x ) / streakLength - abs( delta.y ) / 0.0014f ) * (1f - smoothstep( streakLength, streakLength * 2f, abs( delta.x ) ));
		float ghost1 = exp( -dot( g1, g1 ) / 0.00012f ) * 0.05f;
		float ghost2 = exp( -dot( g2, g2 ) / 0.00032f ) * 0.025f;
		var shape = new Vector3( 1f, 0.78f, 0.5f ) * (halo + streak * 0.28f)
			+ new Vector3( 0.5f, 0.72f, 1f ) * ghost1 + new Vector3( 0.92f, 0.55f, 0.3f ) * ghost2;
		if ( max( shape.x, max( shape.y, shape.z ) ) < 0.0002f ) return Vector3.Zero;
		// Gas volumes composite after this pass. Fade conservatively before their cloud deck;
		// the later compositor still attenuates any surviving glare in the transition.
		var active = PlanetSpace.ActiveBody();
		if ( active.IsValid() && active.Kind == 3 )
			fade *= 1f - PlanetGasSurface.NearWeight( active, PlanetSpace.WorldToCanonicalRigidIn( frame, eye ) );
		if ( fade <= 0f ) return Vector3.Zero;
		var rightClip = SunLensInterop.islandSunClip( center + SunLensInterop.islandSunRight() * radius );
		var disc = new Vector2( abs( rightClip.x / rightClip.w * 0.5f + 0.5f - sunUv.x ), discY );
		var sky = Scene.First<Sky>();
		var cloudView = new SunCloudView(); cloudView.Disabled = true;
		if ( sky.IsValid() ) cloudView = sky.PrepareSunTransmission();
		float visibility = 0f;
		for ( int tap = 0; tap < 5; tap++ )
		{
			// Equal-area weights and staggered positions avoid the cross pattern's simultaneous edge hits.
			var offset = tap == 0 ? new Vector2( 0.584458f, 0.086100f ) : tap == 1 ? new Vector2( 0.100053f, 0.599907f ) : tap == 2 ? new Vector2( -0.535154f, 0.281083f ) : tap == 3 ? new Vector2( -0.417097f, -0.422819f ) : new Vector2( 0.267741f, -0.544271f );
			var sampleUv = (floor( (sunUv + offset * disc) * iResolution.xy ) + 0.5f) / iResolution.xy;
			if ( sampleUv.x <= 0f || sampleUv.y <= 0f || sampleUv.x >= 1f || sampleUv.y >= 1f ) continue;
			var ray = SunLensInterop.islandSunRay( sampleUv );
			float entry;
			if ( !PlanetBodiesDraw.SphereHit( eye, ray, center, radius, out entry ) ) continue;
			var front = SunLensInterop.islandSunClip( eye + ray * entry );
			float expected = front.z / front.w;
			float actual = SunLensInterop.islandSunRawDepth( sampleUv );
			// Compare raw reverse Z; reconstructed distance clamps at near-plane / 1e-7.
			// Relative tolerance accommodates float evaluation without a distance-dependent bias floor.
			if ( expected <= 0f || actual <= 0f || abs( actual - expected ) > expected * 0.000002f ) continue;
			var hdr = Scene.Color.Sample( sampleUv ).Rgb;
			float stellar = smoothstep( 2f, 7f, dot( hdr, new Vector3( 0.2126f, 0.7152f, 0.0722f ) ) );
			float clouds = cloudView.Disabled ? 1f : sky.SunTransmissionIn( cloudView, ray );
			visibility += stellar * clouds * 0.2f;
		}
		return shape * (SunFlareStrength * fade * visibility);
	}

	public static bool InsideSupport( Vector2 delta, Vector2 ghostA, Vector2 ghostB, float haloRadius, float streakLength )
	{
		bool halo = abs( delta.x ) <= haloRadius * 2.84f && abs( delta.y ) <= haloRadius * 2.84f;
		bool streak = abs( delta.x ) <= streakLength * 2f && abs( delta.y ) <= 0.0122f;
		bool firstGhost = abs( ghostA.x ) <= 0.0289f && abs( ghostA.y ) <= 0.0289f;
		bool secondGhost = abs( ghostB.x ) <= 0.0447f && abs( ghostB.y ) <= 0.0447f;
		return halo || streak || firstGhost || secondGhost;
	}
}
