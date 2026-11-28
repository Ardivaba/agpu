using static Sandbox.Gpu.Glsl;

/// <summary>Planet and cloud-layer data shared by every density sample along one cloud ray.</summary>
public struct CloudField
{
	public PlanetFrame Frame;
	public Vector3 BodyCenter;
	public float Bottom;
	public float Top;
	public float DomainScale;
}

/// <summary>
/// The sky and its volumetric clouds. A frame kernel raymarches wind-advected 3D noise (650 to 1900 m when flat,
/// a thinner shell on the miniature planet, lit by the sun and sky) at 640 x 360 into an image; the sky
/// draw composites it over the sky's gradient wherever nothing else was drawn. Rain fills the sky with low, heavy cumulus.
/// </summary>
[Title( "Sky" ), Category( "Island" ), Icon( "cloud" ), RenderOrder( 90 )]
public sealed class Sky : GpuComponent
{
	const int W = 640, Hh = 360;   // fixed cloud budget, bilinearly reconstructed at the display resolution
	const float CB = 650f, CT = 1900f;

	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Clouds { get; set; } = "image:clouds:640x360";
	/// <summary>The other cloud image: the march alternates between the two (CloudPhase) and reprojects from the last one.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture CloudsB { get; set; } = "image:clouds-b:640x360";
	/// <summary>The clouds' shadow on the ground (sea level), 256 x 256 over 1280 m round the island, every frame.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture CloudShade { get; set; } = "image:cloudshade:256x256";
	const float CSExt = 640f;
	[Local] public Vector3 CloudEye;
	[Local] public Vector3 CloudForward;
	[Local] public Vector3 CloudRight;
	[Local] public Vector3 CloudUp;
	[Local] public float CloudRadius;
	[Local] public float CloudZoom;
	[Local] public float CloudAspect;
	[Local] public bool CloudReady;
	// The main camera's sky frame, captured with the cloud basis: a daytime view from the ground shades its sky with one
	// matrix and the gradient instead of the planet-space chain per pixel (DrawSky's fast path).
	[Local] public bool SkyFast;
	[Local] public Vector3 SkyEye;
	[Local] public Vector3 SkyM0;
	[Local] public Vector3 SkyM1;
	[Local] public Vector3 SkyM2;
	[Local] public Vector3 SkySun;
	[Local] public Vector3 SkyLocal;   // the eye's chart point (Light.FogIn's main-view path)
	// Temporal march: each frame marches a quarter of the image (32-pixel spans on alternate rows, rotating) and reprojects the other three from the
	// previous image by view direction (exact for camera rotation); clouds change slowly next to the 48-step march's cost.
	[Local] public int CloudPhase;    // which image this frame's march writes (0: Clouds, 1: CloudsB)
	[Local] public int CloudFrame;
	[Local] public bool PrevReady;
	[Local] public Vector3 PrevEye;
	[Local] public Vector3 PrevForward;
	[Local] public Vector3 PrevRight;
	[Local] public Vector3 PrevUp;
	[Local] public float PrevRadius;
	[Local] public float PrevZoom;
	[Local] public float PrevAspect;
	[Local] public bool MarchAll;     // a flash (lightning, a fireball) lights the clouds now: march every pixel
	[Local] public int CloudCount = W * Hh;
	[Local] public int ShadeCount = 256 * 256;
	/// <summary>The shade map's centre: the camera's chart point snapped to the map's texels (5 m), so the map follows
	/// the camera over a city far from the island instead of leaving its pixels to the cloud noise.</summary>
	[Local] public Vector2 ShadeOrigin;
	static bool EarthClouds()
	{
		var body = PlanetSpace.ActiveBody();
		return !body.IsValid() || body.Kind == 0;
	}
	protected override void OnUpdate()
	{
		bool earth = EarthClouds();
		CloudCount = earth ? W * Hh : 0;
		ShadeCount = earth ? 256 * 256 : 0;
		if ( earth )
		{
			var shadeEye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
			float shadeTexel = 2f * CSExt / 256f;
			ShadeOrigin = floor( new Vector2( shadeEye.x, shadeEye.z ) / shadeTexel ) * shadeTexel;
		}
		if ( !earth ) { CloudReady = false; SkyFast = false; }
		// last frame's image and basis become the history this frame's march reprojects from
		PrevReady = CloudReady;
		PrevEye = CloudEye; PrevForward = CloudForward; PrevRight = CloudRight; PrevUp = CloudUp;
		PrevRadius = CloudRadius; PrevZoom = CloudZoom; PrevAspect = CloudAspect;
		CloudPhase = 1 - CloudPhase;
		CloudFrame++;
		var e = Weather.Read();
		var arsenal = Scene.First<NuclearArsenal>();
		MarchAll = e.Lightning > 0f || (arsenal.IsValid() && arsenal.ActiveBlasts > 0);
	}

	Vector4 CloudImage( Vector2 uv ) => CloudPhase == 0 ? Clouds.SampleLinear( uv ) : CloudsB.SampleLinear( uv );
	void StoreCloud( Vector2Int px, Vector4 v ) { if ( CloudPhase == 0 ) Clouds.Store( px, v ); else CloudsB.Store( px, v ); }

	[Kernel( Threads = 256 * 256, Local = 256, Stage = KernelStage.Frame, Count = nameof( ShadeCount ) )]
	void BakeCloudShade( uint id )
	{
		var e = Weather.Read();
		var c = new Vector2Int( (int)(id % 256), (int)(id / 256) );
		var xz = (new Vector2( c.x, c.y ) + 0.5f) / 256f * 2f * CSExt - CSExt + ShadeOrigin;
		CloudShade.Store( c, new Vector4( Light.CloudShadowSlow( e, new Vector3( xz.x, 0f, xz.y ) ), 0f, 0f, 0f ) );
	}
	/// <summary>The clouds' shadow at a point (from the map; the full noise beyond it).</summary>
	public float ShadeAt( Env e, Vector3 p )
	{
		float shade = ShadeMapAt( p );
		return shade >= 0f ? shade : Light.CloudShadowSlow( e, p );
	}
	/// <summary>The map's shadow at a point, or -1 beyond the map (stored shadows are never negative). Lets
	/// Light.CloudShadow reach the full-noise fallback through a single expansion.</summary>
	public float ShadeMapAt( Vector3 p )
	{
		if ( !EarthClouds() ) return 1f;
		var uv = (new Vector2( p.x, p.z ) - ShadeOrigin + CSExt) / (2f * CSExt);
		if ( uv.x < 0f || uv.y < 0f || uv.x > 1f || uv.y > 1f ) return -1f;
		return CloudShade.SampleLinear( uv ).r;
	}

	/// <summary>The camera's basis in island space: forward, right, up, and the eye.</summary>
	static void CameraBasis( out Vector3 eye, out Vector3 f, out Vector3 r, out Vector3 u )
	{
		var rot = Camera.Main.WorldRotation;
		eye = Isl.FromSbox( Camera.Main.WorldPosition );
		f = Isl.DirFromSbox( rot.Forward );
		r = -Isl.DirFromSbox( rot.Left );
		u = Isl.DirFromSbox( rot.Up );
	}

	static CloudField PrepareCloudField( float radius )
	{
		var field = new CloudField();
		field.Frame = PlanetSpace.Frame();
		var body = PlanetSpace.ActiveBody();
		field.BodyCenter = body.IsValid() ? body.Center : new Vector3( 0f, -PlanetSpace.BaseRadius(), 0f );
		field.Bottom = PlanetSky.CloudBottom( radius );
		field.Top = PlanetSky.CloudTop( radius );
		field.DomainScale = 0.00115f * PlanetSky.CloudScale( radius );
		return field;
	}
	// Rotate the noise lattice away from the horizon and shear the towers with height. This breaks the
	// axis-aligned slabs without another noise lookup; the light march uses exactly the same domain.
	static Vector3 CloudDomain( Vector3 p, Vector3 drift, CloudField field )
	{
		var canonical = PlanetSpace.WorldToCanonicalIn( field.Frame, p );
		var relative = canonical - field.BodyCenter;
		var q = relative * field.DomainScale + drift;
		return new Vector3( q.x * 0.8f + q.z * 0.6f + q.y * 0.24f, q.y, q.z * 0.8f - q.x * 0.6f );
	}
	static Vector3 RotateOctave( Vector3 q ) => new Vector3( 0.8f * q.y + 0.6f * q.z, -0.8f * q.x + 0.36f * q.y - 0.48f * q.z, -0.6f * q.x - 0.48f * q.y + 0.64f * q.z );
	static float Density( Vector3 p, float cov, Vector3 drift, bool detail, float radius, CloudField field )
	{
		float bottom = field.Bottom, top = field.Top;
		float altitude = PlanetSky.Altitude( p, radius );
		if ( altitude <= bottom || altitude >= top ) return 0f;
		var q = CloudDomain( p, drift, field );
		var q2 = RotateOctave( q ) * 2.03f + 1.7f;
		float n = Isl.Noise3( q ) * 0.5f + Isl.Noise3( q2 ) * 0.25f + Isl.Noise3( RotateOctave( q2 ) * 2.03f + 3.1f ) * 0.125f;
		n /= 0.875f;
		float h = Math.Clamp( (altitude - bottom) / (top - bottom), 0f, 1f );
		float shape = smoothstep( 0f, 0.12f, h ) * smoothstep( 1f, 0.45f, h );   // flat bases, rounded tops
		float d = n * shape - (1f - cov);
		if ( detail && d > -0.08f ) d -= (Isl.Noise3( q * 9.7f + drift * 2f ) - 0.5f) * 0.12f * (1f - h * 0.5f);   // wispy edges
		return MathF.Max( d, 0f ) * mix( 0.022f, 0.05f, h );
	}
	/// <summary>The clouds' large-scale density only (the fine octaves at their mean): what the light march sees, so the
	/// shading follows the clouds' big shapes smoothly instead of printing shifted copies of their detail.</summary>
	static float DensitySoft( Vector3 p, float cov, Vector3 drift, float radius, CloudField field )
	{
		float bottom = field.Bottom, top = field.Top;
		float altitude = PlanetSky.Altitude( p, radius );
		if ( altitude <= bottom || altitude >= top ) return 0f;
		var q = CloudDomain( p, drift, field );
		float n = (Isl.Noise3( q ) * 0.5f + 0.1875f) / 0.875f;
		float h = Math.Clamp( (altitude - bottom) / (top - bottom), 0f, 1f );
		float shape = smoothstep( 0f, 0.12f, h ) * smoothstep( 1f, 0.45f, h );
		return MathF.Max( n * shape - (1f - cov), 0f ) * mix( 0.022f, 0.05f, h );
	}
	static float HG( float c, float g ) { float g2 = g * g; return (1f - g2) / (4f * 3.14159f * MathF.Pow( 1f + g2 - 2f * g * c, 1.5f )); }
	static bool CloudSpan( Vector3 ro, Vector3 rd, float radius, out float first, out float last )
	{
		first = 0f; last = 0f;
		if ( radius <= 0f )
		{
			if ( MathF.Abs( rd.y ) < 0.00001f ) return false;
			float a = (PlanetSky.CloudBottom( radius ) - ro.y) / rd.y, b = (PlanetSky.CloudTop( radius ) - ro.y) / rd.y;
			first = MathF.Max( MathF.Min( a, b ), 0f ); last = MathF.Max( a, b );
			return last > first;
		}
		if ( !PlanetSky.ShellSpan( ro, rd, radius, PlanetSky.CloudTop( radius ), out first, out last ) ) return false;
		first = MathF.Max( first, 0f );
		float seaNear, seaFar;
		if ( PlanetSky.ShellSpan( ro, rd, radius, 0f, out seaNear, out seaFar ) && seaNear > 0f ) last = MathF.Min( last, seaNear );
		return last > first;
	}
	/// <summary>Resolve the current render camera and cloud cache once for all stellar source taps.</summary>
	public SunCloudView PrepareSunTransmission()
	{
		var view = new SunCloudView();
		view.Disabled = !EarthClouds() || PlanetSky.UseOrbitalBody();
		if ( view.Disabled ) return view;
		view.ViewEye = Isl.FromSbox( Render.CameraPosition );
		view.ViewRadius = PlanetSpace.Radius();
		view.CachePreview = !CloudReady || (view.ViewEye - CloudEye).Length > 0.1f || MathF.Abs( view.ViewRadius - CloudRadius ) > MathF.Max( 0.01f, view.ViewRadius * 0.0001f );
		if ( !view.CachePreview )
		{
			view.BasisForward = CloudForward; view.BasisRight = CloudRight; view.BasisUp = CloudUp;
			view.ProjectionZoom = CloudZoom; view.ProjectionAspect = CloudAspect;
		}
		return view;
	}
	public float SunTransmissionIn( SunCloudView view, Vector3 direction )
	{
		if ( view.Disabled ) return 1f;
		bool preview = view.CachePreview;
		var uv = Vector2.Zero;
		if ( !preview )
		{
			float df = dot( direction, view.BasisForward );
			preview = df <= 0f;
			if ( !preview )
			{
				var screen = new Vector2( dot( direction, view.BasisRight ), dot( direction, view.BasisUp ) ) / df * view.ProjectionZoom;
				uv = (screen / new Vector2( view.ProjectionAspect, 1f ) + 1f) * 0.5f;
				preview = uv.x < 0f || uv.x > 1f || uv.y < 0f || uv.y > 1f;
			}
		}
		if ( preview ) return PreviewCloud( view.ViewEye, direction, view.ViewRadius ).w;
		return CloudImage( uv ).w;
	}
	Vector4 CloudSample( Vector3 rd )
	{
		if ( !EarthClouds() || PlanetSky.UseOrbitalBody() ) return new Vector4( 0f, 0f, 0f, 1f );
		var eye = Isl.FromSbox( Render.CameraPosition );
		float radius = PlanetSpace.Radius();
		bool preview = !CloudReady || (eye - CloudEye).Length > 0.1f || MathF.Abs( radius - CloudRadius ) > MathF.Max( 0.01f, radius * 0.0001f );
		var uv = Vector2.Zero;
		if ( !preview )
		{
			float df = dot( rd, CloudForward );
			preview = df <= 0f;
			if ( !preview )
			{
				var screen = new Vector2( dot( rd, CloudRight ), dot( rd, CloudUp ) ) / df * CloudZoom;
				uv = (screen / new Vector2( CloudAspect, 1f ) + 1f) * 0.5f;
				preview = uv.x < 0f || uv.x > 1f || uv.y < 0f || uv.y > 1f;
			}
		}
		if ( preview ) return PreviewCloud( eye, rd, radius );
		return CloudImage( uv );
	}
	// Editor views can move while simulation is paused. Never project a stale game-camera image onto them.
	static Vector4 PreviewCloud( Vector3 eye, Vector3 rd, float radius )
	{
		if ( !EarthClouds() ) return new Vector4( 0f, 0f, 0f, 1f );
		float first, last;
		if ( !CloudSpan( eye, rd, radius, out first, out last ) ) return new Vector4( 0f, 0f, 0f, 1f );
		var e = Weather.Read();
		var p = PlanetSpace.ToLocal( eye + rd * mix( first, last, 0.4f ) );
		float cover = Light.CloudCover2D( e, new Vector2( p.x, p.z ) ) * 0.85f;
		var tint = mix( new Vector3( 0.75f, 0.79f, 0.83f ), new Vector3( 0.015f, 0.025f, 0.045f ), e.Night );
		return new Vector4( tint * cover, 1f - cover );
	}
	/// <summary>The same cloud image over distant planet surfaces when viewed from above its cloud layer.</summary>
	public Vector3 CloudOver( Vector3 color, Vector3 worldRay, float distance )
	{
		if ( distance < 40f ) return color;
		float first, last;
		var eye = Isl.FromSbox( Render.CameraPosition );
		if ( !CloudSpan( eye, worldRay, PlanetSpace.Radius(), out first, out last ) || distance <= first ) return color;
		var cl = CloudSample( worldRay );
		float fraction = Math.Clamp( (distance - first) / MathF.Max( last - first, 0.01f ), 0f, 1f );
		float trans = MathF.Pow( MathF.Max( cl.w, 0.001f ), fraction );
		float amount = (1f - trans) / MathF.Max( 1f - cl.w, 0.001f );
		return color * trans + new Vector3( cl.x, cl.y, cl.z ) * amount;
	}

	/// <summary>How much of what lies `distance` along the ray shows through the clouds (1 when nothing is in the way).</summary>
	public float CloudTransmission( Vector3 worldRay, float distance )
	{
		if ( distance < 40f ) return 1f;
		float first, last;
		var eye = Isl.FromSbox( Render.CameraPosition );
		if ( !CloudSpan( eye, worldRay, PlanetSpace.Radius(), out first, out last ) || distance <= first ) return 1f;
		float fraction = Math.Clamp( (distance - first) / MathF.Max( last - first, 0.01f ), 0f, 1f );
		return MathF.Pow( MathF.Max( CloudSample( worldRay ).w, 0.001f ), fraction );
	}

	[Kernel( Threads = W * Hh, Local = 64, Stage = KernelStage.Frame, Count = nameof( CloudCount ) )]
	void March( uint id )
	{
		var px = new Vector2Int( (int)(id % W), (int)(id / W) );
		var uv = (new Vector2( px.x, px.y ) + 0.5f) / new Vector2( W, Hh );
		Vector3 ro, f, r, u;
		CameraBasis( out ro, out f, out r, out u );
		var s = (uv * 2f - 1f) * new Vector2( iResolution.x / iResolution.y, 1f );
		float zoom = 1f / MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		var rd = (f * zoom + r * s.x + u * s.y).Normal;
		float radius = PlanetSpace.Radius();
		if ( id == 0 )
		{
			CloudEye = ro; CloudForward = f; CloudRight = r; CloudUp = u;
			CloudRadius = radius; CloudZoom = zoom; CloudAspect = iResolution.x / iResolution.y; CloudReady = true;
			// PlanetSky.Background's ground case, factored by the camera: what doesn't depend on the ray, once
			var skyFrame = PlanetSpace.Frame();
			var we = Weather.Read();
			var local = PlanetSpace.ToLocalIn( skyFrame, ro );
			var sun = Light.SunDirection( local );
			float night = MathF.Max( we.Night, 1f - smoothstep( -0.2f, 0.2f, sun.y ) );
			float lift = PlanetSky.SkyBlend( PlanetSky.Altitude( ro, skyFrame.CurvatureRadius ), PlanetSpace.BaseRadius() );
			SkyFast = lift <= 0f && night <= 0f;
			SkyEye = ro; SkySun = sun; SkyLocal = local;
			SkyM0 = PlanetSpace.DirectionToLocalIn( skyFrame, local, new Vector3( 1f, 0f, 0f ) );
			SkyM1 = PlanetSpace.DirectionToLocalIn( skyFrame, local, new Vector3( 0f, 1f, 0f ) );
			SkyM2 = PlanetSpace.DirectionToLocalIn( skyFrame, local, new Vector3( 0f, 0f, 1f ) );
		}
		if ( PlanetSky.UseOrbitalBody() ) { StoreCloud( px, new Vector4( 0f, 0f, 0f, 1f ) ); return; }
		// Not this pixel's turn: reproject last frame's image along the same view direction, if the history holds it.
		bool turn = (((px.x >> 5) & 1) + 2 * (px.y & 1)) == (CloudFrame & 3);   // 32-pixel spans: a warp marches all or none
		if ( !turn && !MarchAll && PrevReady && (ro - PrevEye).Length < 2f && MathF.Abs( radius - PrevRadius ) <= MathF.Max( 0.01f, radius * 0.0001f ) )
		{
			float facing = dot( rd, PrevForward );
			if ( facing > 1e-3f )
			{
				var ps = new Vector2( dot( rd, PrevRight ), dot( rd, PrevUp ) ) / facing * PrevZoom;
				var puv = (ps / new Vector2( PrevAspect, 1f ) + 1f) * 0.5f;
				var margin = new Vector2( 0.5f / W, 0.5f / Hh );
				if ( puv.x >= margin.x && puv.y >= margin.y && puv.x <= 1f - margin.x && puv.y <= 1f - margin.y )
				{
					// the previous image is the one this frame doesn't write
					Vector4 previous = CloudPhase == 0 ? CloudsB.SampleLinear( puv ) : Clouds.SampleLinear( puv );
					StoreCloud( px, previous );
					return;
				}
			}
		}

		var e = Weather.Read();
		float cov = mix( 0.39f, 0.82f, e.RainAmount ) + 0.15f * e.RainAmount * e.RainAmount * e.RainAmount + 0.035f * MathF.Sin( e.WeatherClock * 0.01f );   // full rain closes the deck
		var drift = new Vector3( e.WindDirection.x, 0f, e.WindDirection.y ) * e.WeatherClock * (0.0012f + e.WindStrength * 0.00045f) + new Vector3( 0f, e.WeatherClock * 0.002f, 0f );
		float t0, t1;
		if ( !CloudSpan( ro, rd, radius, out t0, out t1 ) ) { StoreCloud( px, new Vector4( 0f, 0f, 0f, 1f ) ); return; }
		// Frame/body lookups and layer dimensions are uniform across this ray and its light samples.
		// Keep them outside both marches while preserving the canonical noise domain and integration budget.
		var field = PrepareCloudField( radius );
		var sunDirection = PlanetSpace.FrameVector( field.Frame, PlanetSpace.CanonicalSunDirection );
		t1 = MathF.Min( t1, t0 + 9000f );
		const int STEPS = 48;
		float dt = (t1 - t0) / STEPS;
		// There is no temporal reconstruction in this renderer. Changing the jitter every frame made
		// stationary clouds boil; a fixed screen-space sequence keeps the integration stable.
		float t = t0 + dt * Isl.Hash12( new Vector2( px.x, px.y ) );
		float T = 1f;
		var L = Vector3.Zero;
		float cs = dot( rd, sunDirection );
		// These phase lobes depend only on the ray. Hoist their six powers out of the dense-step loop.
		var phase = new Vector3( mix( HG( cs, 0.65f ), HG( cs, -0.2f ), 0.3f ),
			mix( HG( cs, 0.65f * 0.5f ), HG( cs, -0.2f * 0.5f ), 0.3f ),
			mix( HG( cs, 0.65f * 0.25f ), HG( cs, -0.2f * 0.25f ), 0.3f ) );
		var sunC = mix( new Vector3( 1f, 0.90f, 0.76f ) * 11f, new Vector3( 0.55f, 0.6f, 0.7f ) * 6f, e.RainAmount );
		var ambTop = mix( new Vector3( 0.30f, 0.48f, 0.72f ), new Vector3( 0.32f, 0.35f, 0.4f ), e.RainAmount );
		// Clouds and their reflections follow the same preset as surface lighting; cloud density and motion stay continuous.
		sunC = mix( sunC, new Vector3( 0.12f, 0.19f, 0.32f ) * (1f - e.RainAmount * 0.55f), e.Night );
		ambTop = mix( ambTop, new Vector3( 0.012f, 0.022f, 0.045f ) * (1f - e.RainAmount * 0.35f), e.Night );
		// Light from below. The island's ground glow map (sunlit sand, the lagoon's turquoise, lamps), read at the chart
		// point under each sample; the ray's chart span is interpolated between its two ends.
		var gi = Scene.First<TerrainRadiance>();
		bool glow = gi.IsValid() && gi.GlowReady && Terrain.CameraOnTile();
		var chartA = glow ? PlanetSpace.ToLocalIn( field.Frame, ro + rd * t0 ) : Vector3.Zero;
		var chartB = glow ? PlanetSpace.ToLocalIn( field.Frame, ro + rd * t1 ) : Vector3.Zero;
		// And the brightest warhead fireball, a point light under (or inside) the deck.
		var flash = Vector3.Zero;
		var flashAt = Vector3.Zero;
		var arsenal = Scene.First<NuclearArsenal>();
		if ( !arsenal.IsValid() || arsenal.ActiveBlasts > 0 )
		{
			foreach ( var blast in Scene.All<NuclearWarhead>() )
			{
				if ( !blast.Active || blast.Stage != 2 || blast.VolumeHidden || blast.RenderAge > 7f ) continue;
				var power = blast.FlashIntensity();
				if ( Isl.Luma( power ) <= Isl.Luma( flash ) ) continue;
				flash = power;
				flashAt = PlanetSpace.CanonicalToWorldIn( field.Frame, blast.FlightPoint );
			}
		}
		// Irradiance / pi to these clouds' units (sunC 11 for Light.SunColor 3.1), over an isotropic phase.
		flash *= 3.55f / (3.14159265f * 12.5663706f);
		int trips = 1;   // raised to STEPS by the first iteration: a runtime trip count, never unrolled
		for ( int i = 0; i < trips; i++ )
		{
			trips = STEPS;
			var p = ro + rd * t;
			float d = Density( p, cov, drift, true, radius, field );
			if ( d > 0f )
			{
				// light from the sun: the smooth density towards it, then multiple scattering as three softer octaves
				// (each scatters wider and sees less of the cloud: Wrenninge / Hillaire), so thick clouds keep a glow
				float od = 0f, ls = 35f * (0.75f + 0.5f * Isl.Hash12( new Vector2( px.x, px.y ) * 1.7f + i ));
				for ( int j = 0; j < 5; j++ ) { od += DensitySoft( p + sunDirection * ls, cov, drift, radius, field ) * ls * 0.75f; ls *= 2f; }
				float powder = 1f - MathF.Exp( -d * 60f );
				float h = Math.Clamp( (PlanetSky.Altitude( p, radius ) - field.Bottom) / (field.Top - field.Bottom), 0f, 1f );
				var Ssun = Vector3.Zero;
				float a = 1f, b = 1f;
				for ( int o = 0; o < 3; o++ )
				{
					float ph = o == 0 ? phase.x : o == 1 ? phase.y : phase.z;
					Ssun += sunC * a * MathF.Exp( -od * 1.1f * b ) * ph;
					a *= 0.5f; b *= 0.35f;
				}
				float day = radius > 0f ? smoothstep( -0.1f, 0.2f, dot( (p + new Vector3( 0f, radius, 0f )).Normal, sunDirection ) ) : 1f;
				var S = Ssun * day * mix( 1f, powder, 0.5f ) + ambTop * (0.35f + 0.65f * h) * (1f - e.RainAmount * 0.4f) * (0.15f + 0.85f * day);
				// A storm deck is deeper than the sun march reaches: its base sees light that crossed all of it.
				S *= mix( 1f, 0.3f + 0.7f * h, e.RainAmount );
				S += e.Lightning * new Vector3( 0.8f, 0.85f, 1f ) * 30f * (0.4f + 0.6f * Isl.Hash12( floor( new Vector2( p.x, p.z ) / 400f ) ));
				// Lit from below: strongest at the base, fading into the cloud as the light is scattered away.
				float below = (1f - h) * (1f - h);
				if ( glow )
				{
					var under = mix( chartA, chartB, Math.Clamp( (t - t0) / MathF.Max( t1 - t0, 0.01f ), 0f, 1f ) );
					S += gi.GroundGlowAt( new Vector2( under.x, under.z ) ) * (0.8f * below);
				}
				if ( flash.x > 0f )
				{
					var toFlash = flashAt - p;
					S += flash * ((0.35f + 0.65f * below) * mix( 1f, powder, 0.5f ) / MathF.Max( dot( toFlash, toFlash ), 900f ));
				}
				float st = MathF.Exp( -d * dt );
				L += T * S * (1f - st);
				T *= st;
				if ( T < 0.02f ) break;
			}
			t += dt;
		}
		float fade = radius > 0f || ro.y > CT ? 1f : smoothstep( 0f, 0.09f, rd.y );
		StoreCloud( px, new Vector4( L.x * fade * 0.8f, L.y * fade * 0.8f, L.z * fade * 0.8f, mix( 1f, T, fade ) ) );
	}

	[Draw]
	bool DrawSky( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( hitT < 1e29f ) return false;
		var e = Weather.Read();
		var rd = Isl.DirFromSbox( ray.Forward );
		var ro = Isl.FromSbox( ray.Position );
		var body = PlanetSpace.ActiveBody();
		// A non-Earth body or a full orbital blend shows only the orbital background; a partial blend mixes it over
		// the clouded sky. The three cases share one OrbitalBackground expansion.
		bool orbitalBody = body.IsValid() && body.Kind != 0;
		float orbital = orbitalBody ? 1f : PlanetSky.OrbitalBlend();
		if ( orbital <= 0f && SkyFast && (ro - SkyEye).Length < 0.1f )
		{
			// the main camera by day from the ground: the captured frame turns the ray, the gradient does the rest
			var fast = CloudSample( rd );
			var localRay = SkyM0 * rd.x + SkyM1 * rd.y + SkyM2 * rd.z;
			color = Light.SkyWithSun( e, localRay, SkySun ) * fast.w + new Vector3( fast.x, fast.y, fast.z );
			return true;
		}
		if ( orbital < 1f )
		{
			var cl = CloudSample( rd );
			var sky = PlanetSky.Background( e, ro, rd, Render.PixelAngle );
			color = sky * cl.w + new Vector3( cl.x, cl.y, cl.z );
		}
		if ( orbital > 0f )
		{
			var background = PlanetSky.OrbitalBackground( e, ro, rd, Render.PixelAngle );
			color = orbital >= 1f ? background : mix( color, background, orbital );
		}
		return true;
	}
}

/// <summary>Per-invocation cloud view data. Never retained across views or frames.</summary>
public struct SunCloudView
{
	public bool Disabled;
	public bool CachePreview;
	public Vector3 ViewEye;
	public float ViewRadius;
	public Vector3 BasisForward;
	public Vector3 BasisRight;
	public Vector3 BasisUp;
	public float ProjectionZoom;
	public float ProjectionAspect;
}
