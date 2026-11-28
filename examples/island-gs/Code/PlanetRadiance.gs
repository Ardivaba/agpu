using static Sandbox.Gpu.Glsl;

/// <summary>
/// Dynamic global illumination on the planet or moon the observer is on (global-illumination plan, the body-scale
/// counterpart of <see cref="TerrainRadiance"/>). 512 x 512 radiance probes in the body-fixed octahedral layout of the
/// terrain caches float a little above the ground; each update a probe shoots 16 rays over the full sphere through the
/// curved, cached heightfield of the active body (PlanetGeography). Ground hits return the light leaving the ground (its
/// material reflectance x (the sun reaching it + the probes' previous light): unlimited bounces), sea hits the reflected
/// sky, escaped rays the body's own sky (dark on airless moons). A second map keeps the sun's visibility over the whole
/// body, re-traced in slices as the Sun moves. Everything is keyed by body-fixed direction, so flying, projection
/// changes and floating-origin rebases never invalidate it; only a change of body or geography rebuilds it.
/// </summary>
[Title( "Planet Radiance" ), Category( "Island" ), Icon( "public" ), Order( 106 )]
public sealed class PlanetRadiance : GpuComponent
{
	public const int P = 512;
	public const int Rays = 16;
	public const int MaxProbesPerFrame = 16384;

	[Property] public bool Active { get; set; } = true;
	[Property, Range( 0f, 2f )] public float Strength { get; set; } = 1f;
	[Property] public int ProbesPerFrame { get; set; } = 16384;
	[Property] public int SunTexelsPerFrame { get; set; } = 8192;
	/// <summary>Probes traced per frame while nothing that lights the scene is changing (ProbesPerFrame when it is).</summary>
	[Property] public int QuietProbesPerFrame { get; set; } = 4096;
	[Local] public Vector3 LastSun;
	[Local] public float LastNight;
	[Local] public float LastRain;
	[Property, Range( 0.05f, 1f )] public float Blend { get; set; } = 0.25f;

	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ShR { get; set; } = "image:planet-gi-sh-r:512x512";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ShG { get; set; } = "image:planet-gi-sh-g:512x512";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ShB { get; set; } = "image:planet-gi-sh-b:512x512";
	/// <summary>r = sun visibility x cosine on the ground (terrain shadowing; eclipses are applied when used), g = ground height.</summary>
	/// <summary>Per-ray radiance of this frame's probes (x = ray, y = probe slot).</summary>
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture RayRadiance { get; set; } = "image:planet-gi-rays:16x16384";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture SunLight { get; set; } = "image:planet-gi-sun:512x512";
	/// <summary>The vegetation field's expected canopy over the body (VegetationField.CanopyAtSite): x cover, y crown-top
	/// height, zw leaf tint (r, g): the vegetation field's expected canopy.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture CanopyMap { get; set; } = "image:planet-gi-canopy:512x512:rgba16f";
	[Local] public int CanopyCount;

	[Local] public bool Ready;
	[Local] public int BodyId;
	[Local] public GameObject BodyObject;
	[Local] public int GeographyBakes = -1;
	[Local] public int Frame;
	[Local] public int Passes;
	[Local] public int SunCount;
	[Local] public int SunCursor;
	[Local] public int ProbeCount;
	[Local] public int RayCount;
	[Local] public int ProbeCursor;

	protected override void OnUpdate()
	{
		SunCount = 0; ProbeCount = 0; RayCount = 0; CanopyCount = 0;
		var body = PlanetSpace.ActiveBody();
		var geography = Scene.First<PlanetGeography>();
		if ( !Active || !body.IsValid() || !body.HasSurface || !geography.IsValid() || !geography.Ready
			|| geography.GroundBody != body.BodyId || geography.DetailBlend < 1f )
		{
			Ready = false;
			return;
		}
		if ( !Ready || BodyId != body.BodyId || GeographyBakes != geography.Bakes )
		{
			// A new body (or a rebaked one): start over; the first sweep replaces instead of blending.
			Ready = true; BodyId = body.BodyId; BodyObject = body.GameObject; GeographyBakes = geography.Bakes;
			Frame = 0; Passes = 0; SunCursor = 0; ProbeCursor = 0;
		}
		Frame++;
		if ( Frame == 1 ) CanopyCount = P * P;
		SunCount = Frame < 3 ? P * P : Math.Clamp( SunTexelsPerFrame, 1, P * P );
		SunCursor = Frame < 3 ? 0 : (SunCursor + SunCount) % (P * P);
		if ( Frame < 3 ) return;
		int budget = Passes == 0 ? ProbesPerFrame : (int)mix( (float)QuietProbesPerFrame, (float)ProbesPerFrame, LightActivity( 0f ) );
		ProbeCount = Math.Clamp( budget, 1, MaxProbesPerFrame );
		RayCount = ProbeCount * Rays;
		int next = ProbeCursor + ProbeCount;
		if ( next >= P * P ) Passes++;
		ProbeCursor = next % (P * P);
	}

/// <summary>
	/// How fast the light is changing, 0 (still) to 1 (full refresh rate): the sun's angular speed, night and rain
	/// transitions, warhead fireballs, plus extra (the ship moving or shining over the island). The probe budget follows
	/// it, so a still scene costs a trickle of rays and sunrise, a storm or a blast get every ray there is.
	/// </summary>
	float LightActivity( float extra )
	{
		var e = Weather.Read();
		var sun = PlanetSpace.RelativeSunDirection();
		float dt = MathF.Max( Time.FrameDelta, 1e-3f );
		// The chord, not acos( dot ): acos amplifies the direction's float jitter (1e-7) into a "moving sun" at rest.
		// 0.2 rad/s: full rate. The planet turns the sun at 0.0087 rad/s all day: a probe refreshed once a second sees it
		// half a degree stale, invisible under the blend; the 100x time-lapse (0.87 rad/s) gets every ray.
		float activity = (sun - LastSun).Length / dt / 0.2f;
		activity = MathF.Max( activity, MathF.Abs( e.Night - LastNight ) / dt * 2f );
		activity = MathF.Max( activity, MathF.Abs( e.RainAmount - LastRain ) / dt * 2f );
		var arsenal = Scene.First<NuclearArsenal>();
		if ( arsenal.IsValid() && arsenal.ActiveBlasts > 0 ) activity = 1f;
		LastSun = sun; LastNight = e.Night; LastRain = e.RainAmount;
		return Math.Clamp( MathF.Max( activity, extra ), 0f, 1f );
	}

	static Vector3 TexelDirection( int x, int y ) => PlanetGlobeTerrain.Direction( new Vector2( x + 0.5f, y + 0.5f ) / P );
	static Vector2 DirectionUv( Vector3 direction ) => PlanetGlobeTerrain.Coordinates( direction );
	float Lift( PlanetBody body ) => 2f * MathF.Min( 1f, body.SafeRadius() / 1300f );

	/// <summary>Height of the solid (or liquid) surface along a body-relative direction.</summary>
	static float SurfaceHeight( PlanetGeographyQuery query, PlanetBody body, Vector3 direction )
	{
		float h = PlanetGeography.CachedDirectionIn( query, direction ).x;
		return body.HasOcean ? MathF.Max( h, 0f ) : h;
	}

	[Kernel( Threads = P * P, Local = 256, Stage = KernelStage.Frame, Count = nameof( CanopyCount ) )]
	void BakeCanopy( uint id )
	{
		int x = (int)(id % P), y = (int)(id / P);
		var body = BodyObject.Get<PlanetBody>();
		var geography = Scene.First<PlanetGeography>();
		if ( !body.IsValid() || !geography.IsValid() ) return;
		var canopy = new Vector4( 0f, 0f, 0f, 0f );
		if ( body.HasVegetation )
		{
			var query = geography.PrepareBodyQuery( body );
			var up = TexelDirection( x, y );
			Vector4 field = PlanetGeography.CachedDirectionIn( query, up );
			var site = new VegetationSite();
			site.Direction = up; site.Height = field.x; site.Moisture = field.y; site.Mountain = field.z;
			site.Slope = 1f - clamp( dot( PlanetGeography.NormalCachedIn( query, up ), up ), 0f, 1f );
			site.Radius = body.SafeRadius(); site.Seed = body.Seed; site.AuthoredLand = body.AuthoredLand;
			var expected = VegetationField.CanopyAtSite( site );
			if ( expected.Cover > 0.01f && expected.TopHeight > 1f ) canopy = new Vector4( expected.Cover, expected.TopHeight, expected.Tint.x, expected.Tint.y );
		}
		CanopyMap.Store( new Vector2Int( x, y ), canopy );
	}

	[Kernel( Threads = P * P, Local = 256, Stage = KernelStage.Frame, Count = nameof( SunCount ) )]
	void TraceSun( uint id )
	{
		int index = (int)((id + (uint)SunCursor) % (uint)(P * P));
		int x = index % P, y = index / P;
		var body = BodyObject.Get<PlanetBody>();
		var geography = Scene.First<PlanetGeography>();
		if ( !body.IsValid() || !geography.IsValid() ) return;
		var query = geography.PrepareBodyQuery( body );
		var up = TexelDirection( x, y );
		float radius = body.SafeRadius();
		float ground = SurfaceHeight( query, body, up );
		var sun = body.DirectionToRelative( PlanetSpace.SunDirectionAt( body.Center ) );
		var n = PlanetGeography.NormalCachedIn( query, up );
		float cosine = MathF.Max( dot( n, sun ), 0f ) * smoothstep( -0.04f, 0.02f, dot( up, sun ) );
		float visible = 0f;
		if ( cosine > 0f )
		{
			// March towards the Sun over the curved heightfield (soft shadow from the closest clearance).
			var origin = up * (radius + ground + MathF.Max( 0.3f, radius * 0.0002f ));
			float reach = MathF.Min( radius * 0.4f, 400f ), t = MathF.Max( 0.5f, radius * 0.0005f );
			visible = 1f;
			for ( int s = 0; s < 32 && t < reach; s++ )
			{
				var q = origin + sun * t;
				float altitude = q.Length - radius;
				float clearance = altitude - SurfaceHeight( query, body, q.Normal );
				visible = MathF.Min( visible, 6f * clearance / t );
				if ( visible <= 0f || altitude > body.SurfaceHeightLimit ) break;
				t += MathF.Max( clearance * 0.6f, 0.4f + t * 0.05f );
			}
			visible = clamp( visible, 0f, 1f );
		}
		SunLight.Store( new Vector2Int( x, y ), new Vector4( cosine * visible, ground, 0f, 0f ) );
	}

	static Vector3 SphereDirection( int i, float jitter )
	{
		float z = 1f - (2f * i + 1f) / Rays;
		float r = MathF.Sqrt( MathF.Max( 1f - z * z, 0f ) );
		float phi = i * 2.39996323f + jitter * 6.2831853f;
		return new Vector3( r * MathF.Cos( phi ), z, r * MathF.Sin( phi ) );
	}

	/// <summary>One thread per ray (not per probe), so the GPU stays full however few probes refresh this frame. Each
	/// ray's radiance lands in RayRadiance (x = ray, y = probe slot); IntegrateProbes folds them into the SH.</summary>
	[Kernel( Threads = MaxProbesPerFrame * Rays, Local = 64, Stage = KernelStage.Frame, Count = nameof( RayCount ) )]
	void TraceRays( uint id )
	{
		int slot = (int)(id / (uint)Rays), r = (int)(id % (uint)Rays);
		int index = (int)(((uint)slot + (uint)ProbeCursor) % (uint)(P * P));
		int x = index % P, y = index / P;
		var cell = new Vector2Int( x, y );
		var body = BodyObject.Get<PlanetBody>();
		var geography = Scene.First<PlanetGeography>();
		if ( !body.IsValid() || !geography.IsValid() ) return;
		var query = geography.PrepareBodyQuery( body );
		var receiver = body.ReadSurfaceBody();
		var e = Weather.Read();
		var sunDirection = body.DirectionToRelative( PlanetSpace.SunDirectionAt( body.Center ) );
		float radius = body.SafeRadius();
		var up = TexelDirection( x, y );
		// The probe's own night (the ground's law, PlanetTerrain.ShadeSolidRelative), not the camera's: the probes ring the
		// whole world, and the day side's sun kept the camera's night colour, the night side's sky the camera's day.
		if ( receiver.Kind != 0 ) { e.Night = 0f; e.RainAmount = 0f; e.Lightning = 0f; }
		else e.Night = 1f - smoothstep( -0.12f, 0.07f, dot( up, sunDirection ) );
		var sunColor = receiver.Kind != 0 && receiver.AtmosphereDensity <= 0f ? Light.SunAboveAir : Light.SunColor( e );
		var origin = up * (radius + SurfaceHeight( query, body, up ) + Lift( body ));
		float reach = MathF.Min( radius * 0.3f, 220f );
		float jitter = Isl.Hash12( new Vector2( x, y ) + Frame * 0.618f );
		// On a world with weather escaped rays also see the cloud deck (in its chart, where the cloud cover lives).
		bool clouds = receiver.Kind == 0;
		var chart = clouds ? body.ToChart( body.Center + origin ) : Vector3.Zero;
		{
			var d = SphereDirection( r, jitter );
			var radiance = Vector3.Zero;
			var leaves = Vector3.Zero;
			float transmittance = 1f;
			bool hit = false;
			float t = MathF.Max( 0.2f, radius * 0.0002f ), previous = 0f;
			for ( int s = 0; s < 40 && t < reach; s++ )
			{
				var q = origin + d * t;
				var qn = q.Normal;
				float altitude = q.Length - radius;
				if ( altitude > body.SurfaceHeightLimit + 10f && dot( d, qn ) > 0f ) break;   // left the terrain envelope upwards
				float surface = SurfaceHeight( query, body, qn );
				if ( altitude <= surface )
				{
					float a = previous, b = t;
					for ( int k = 0; k < 4; k++ )
					{
						float m = 0.5f * (a + b);
						var w = origin + d * m;
						if ( w.Length - radius <= SurfaceHeight( query, body, w.Normal ) ) b = m; else a = m;
					}
					var hitUp = (origin + d * b).Normal;
					Vector4 field = PlanetGeography.CachedDirectionIn( query, hitUp );
					if ( body.HasOcean && field.x < 0f )
					{
						var reflected = reflect( d, hitUp );
						float fresnel = 0.02f + 0.98f * MathF.Pow( 1f - MathF.Abs( dot( d, hitUp ) ), 5f );
						radiance = PlanetTerrain.SurfaceSky( e, receiver, hitUp, reflected, sunDirection ) * fresnel;
					}
					else
					{
						var albedo = PlanetTerrain.TerrainBounceReflectance( body, hitUp, field );
						var hitUv = DirectionUv( hitUp );
						float sun = SunLight.SampleLinear( hitUv ).r;
						var hitNormal = PlanetGeography.NormalCachedIn( query, hitUp );
						radiance = albedo * (sunColor * sun + Irradiance( hitUv, hitNormal ));
					}
					hit = true;
					break;
				}
				float step = MathF.Max( (altitude - surface) * 0.55f, MathF.Max( 0.3f, radius * 0.0003f ) + t * 0.03f );
				// The field's canopy: a porous slab from 45 % of the crown-top height to the top.
				float clear = altitude - surface;
				if ( body.HasVegetation && clear < 30f )
				{
					var leafUv = DirectionUv( qn );
					Vector4 canopy = CanopyMap.SampleLinear( leafUv );
					if ( canopy.x > 0.01f && clear > canopy.y * 0.45f && clear < canopy.y )
					{
						step = MathF.Min( step, 1.5f );
						float alpha = 1f - MathF.Exp( -canopy.x * 0.9f * step );
						var tint = new Vector3( canopy.z, canopy.w, canopy.w * 0.3f );
						var leafLight = tint * (sunColor * (0.45f * smoothstep( -0.04f, 0.1f, dot( qn, sunDirection ) )) + Irradiance( leafUv, qn ));
						leaves += leafLight * alpha * transmittance;
						transmittance *= 1f - alpha;
						if ( transmittance < 0.02f ) { transmittance = 0f; radiance = Vector3.Zero; hit = true; break; }
					}
					else if ( canopy.x > 0.01f && clear < canopy.y * 0.45f ) step = MathF.Min( step, MathF.Max( canopy.y * 0.45f - clear, 0.5f ) );
				}
				previous = t;
				t += step;
			}
			if ( !hit )
			{
				radiance = PlanetTerrain.SurfaceSky( e, receiver, up, d, sunDirection );
				if ( clouds ) radiance = Gi.ThroughClouds( e, chart, body.DirectionToChart( chart, d ).Normal, radiance );
			}
			radiance = leaves + radiance * transmittance;
			RayRadiance.Store( new Vector2Int( r, slot ), new Vector4( min( radiance, new Vector3( 40f ) ), 1f ) );
		}
	}

	[Kernel( Threads = MaxProbesPerFrame, Local = 64, Stage = KernelStage.Frame, Count = nameof( ProbeCount ) )]
	void IntegrateProbes( uint id )
	{
		int index = (int)((id + (uint)ProbeCursor) % (uint)(P * P));
		int x = index % P, y = index / P;
		var cell = new Vector2Int( x, y );
		float jitter = Isl.Hash12( new Vector2( x, y ) + Frame * 0.618f );
		var c0 = Vector3.Zero; var cx = Vector3.Zero; var cy = Vector3.Zero; var cz = Vector3.Zero;
		for ( int r = 0; r < Rays; r++ )
		{
			Vector4 sample = RayRadiance.Load( new Vector2Int( r, (int)id ) );
			var radiance = new Vector3( sample.x, sample.y, sample.z );
			var d = SphereDirection( r, jitter );
			c0 += radiance; cx += radiance * d.x; cy += radiance * d.y; cz += radiance * d.z;
		}
		float w0 = 0.282095f * 12.5663706f / Rays, w1 = 0.488603f * 12.5663706f / Rays;
		c0 *= w0; cx *= w1; cy *= w1; cz *= w1;
		float blend = Passes == 0 ? 1f : Blend;
		Vector4 oldR = ShR.Load( cell ); Vector4 oldG = ShG.Load( cell ); Vector4 oldB = ShB.Load( cell );
		ShR.Store( cell, mix( oldR, new Vector4( c0.x, cx.x, cy.x, cz.x ), blend ) );
		ShG.Store( cell, mix( oldG, new Vector4( c0.y, cx.y, cy.y, cz.y ), blend ) );
		ShB.Store( cell, mix( oldB, new Vector4( c0.z, cx.z, cy.z, cz.z ), blend ) );
	}

	/// <summary>Irradiance / pi at a body-fixed probe position (uv in the octahedral layout) for a canonical normal.</summary>
	Vector3 Irradiance( Vector2 uv, Vector3 n )
	{
		Vector4 r = ShR.SampleLinear( uv ); Vector4 g = ShG.SampleLinear( uv ); Vector4 b = ShB.SampleLinear( uv );
		const float k0 = 0.282095f, k1 = 0.325735f;
		var basis = new Vector4( k0, k1 * n.x, k1 * n.y, k1 * n.z );
		return max( new Vector3( dot( r, basis ), dot( g, basis ), dot( b, basis ) ), Vector3.Zero );
	}

	public bool Covers( PlanetBody body ) => Active && Ready && Passes > 0 && body.IsValid() && body.BodyId == BodyId;

	/// <summary>Diffuse ambient (irradiance / pi) at a body-relative point and canonical normal on the active body.</summary>
	public Vector3 AmbientRelative( Vector3 relative, Vector3 normal ) => Irradiance( DirectionUv( relative.Normal ), normal ) * Strength;
	/// <summary>AmbientRelative for a normal (Diffuse) and a direction (Specular: the rough reflection) from one read of
	/// the probes' SH texels: exactly the two single reads, with three fetches instead of six.</summary>
	public GiPair AmbientPairRelative( Vector3 relative, Vector3 n, Vector3 d )
	{
		var uv = DirectionUv( relative.Normal );
		Vector4 r = ShR.SampleLinear( uv ); Vector4 g = ShG.SampleLinear( uv ); Vector4 b = ShB.SampleLinear( uv );
		const float k0 = 0.282095f, k1 = 0.325735f;
		var basisN = new Vector4( k0, k1 * n.x, k1 * n.y, k1 * n.z );
		var basisD = new Vector4( k0, k1 * d.x, k1 * d.y, k1 * d.z );
		GiPair pair = new GiPair();
		pair.Diffuse = max( new Vector3( dot( r, basisN ), dot( g, basisN ), dot( b, basisN ) ), Vector3.Zero ) * Strength;
		pair.Specular = max( new Vector3( dot( r, basisD ), dot( g, basisD ), dot( b, basisD ) ), Vector3.Zero ) * Strength;
		return pair;
	}

	/// <summary>Incoming radiance along d at a body-relative point (the probes' L1 reconstruction, not cosine-convolved):
	/// what a shorter ray that stopped there would see further on.</summary>
	public Vector3 RadianceRelative( Vector3 relative, Vector3 d )
	{
		var uv = DirectionUv( relative.Normal );
		Vector4 r = ShR.SampleLinear( uv ); Vector4 g = ShG.SampleLinear( uv ); Vector4 b = ShB.SampleLinear( uv );
		var basis = new Vector4( 0.282095f, 0.488603f * d.x, 0.488603f * d.y, 0.488603f * d.z );
		return max( new Vector3( dot( r, basis ), dot( g, basis ), dot( b, basis ) ), Vector3.Zero );
	}

	/// <summary>How much the ground-level probes apply at a body-relative point: 1 near the ground, fading to 0 as a receiver
	/// climbs away from it (a ship in flight), using the ground height kept in the sun map.</summary>
	public float Nearness( Vector3 relative )
	{
		var body = BodyObject.Get<PlanetBody>();
		if ( !body.IsValid() ) return 0f;
		Vector4 ground = SunLight.SampleLinear( DirectionUv( relative.Normal ) );
		float above = relative.Length - body.SafeRadius() - (body.HasOcean ? MathF.Max( ground.y, 0f ) : ground.y);
		float scale = MathF.Min( 1f, body.SafeRadius() / 1300f );
		return 1f - smoothstep( 25f * scale, 250f * scale, above );
	}
}
