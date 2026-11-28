using static Sandbox.Gpu.Glsl;

/// <summary>Observer and body data reused by the sea's displacement and material samples.</summary>
public struct OceanFrame
{
	public PlanetFrame Planet;
	public float BaseRadius;
	/// <summary>The camera is on the land tile's body: the sea's seabed takes the tile's fine floor where it reaches.</summary>
	public bool Tile;
	public bool HasGeography;
	public PlanetGeographyQuery Geography;
}

/// <summary>
/// The sea: two tileable cascades of Gerstner waves (the swell, a 233 m patch of 16 to 190 m waves, and the chop, a
/// 37 m patch of 0.5 to 14 m waves) computed every frame by kernels into 512 x 512 images: displacement and foam born
/// where the surface folds (its Jacobian), lingering in trails. Waves die down over the lagoon; the swash breathes up
/// the beach. Shading: Fresnel sky reflection with clouds, the sun's glitter, turquoise water over sand with caustics,
/// light through the crests, and foam.
/// One sea, one wave field: the waves are a function of the body-fixed point (BodyWave), drawn by OceanGlobe's Nanite
/// tiles from the horizon to the camera (GlobePoint, GlobeColor) and felt by everything that floats (WaterHeight).
/// Nothing follows the camera, so nothing swims and nothing switches with distance.
/// </summary>
[Title( "Ocean" ), Category( "Island" ), Icon( "waves" ), RenderOrder( 30 )]
public sealed class Ocean : GpuComponent
{
	const int CN = 512;
	public const float LA = 233f, LB = 37f;

	[Property, Filter( "linear" ), Wrap( "repeat" )] public Texture Swell { get; set; } = "image:swell:512x512";
	[Property, Filter( "linear" ), Wrap( "repeat" )] public Texture Chop { get; set; } = "image:chop:512x512";
	// Wave setup is identical for all 256 texels in a workgroup. One lane prepares each of the 32 waves;
	// the accumulation then broadcasts these 1KB of shared parameters without changing either cascade.
	[Shared( 32 )] public Vector4[] WaveSpectrum;
	[Shared( 32 )] public Vector4[] WaveAmplitudes;
	[Local] public int WaveCount = CN * CN;
	protected override void OnFixedUpdate() { GameObject.CurvedBounds = false; }
	public static bool Supported()
	{
		var body = PlanetSpace.ActiveBody();
		return !body.IsValid() || body.HasOcean;
	}
	protected override void OnUpdate()
	{
		bool water = Supported();
		WaveCount = water ? CN * CN : 0;
		GameObject.Visible = water;
	}

	// ---- the cascades -----------------------------------------------------------------------------------------------
	[Kernel( Threads = CN * CN, Local = 256, Stage = KernelStage.Frame, Count = nameof( WaveCount ) )]
	void StepSwell( uint id )
	{
		var x = new Vector2Int( (int)(id % CN), (int)(id / CN) );
		Swell.Store( x, Cascade( x, Swell.Load( x ).a, LA, 17f, 190f, 16f, 0.62f, 0.85f, 0.45f, 1.6f, 0.22f, 0.22f ) );
	}
	[Kernel( Threads = CN * CN, Local = 256, Stage = KernelStage.Frame, Count = nameof( WaveCount ) )]
	void StepChop( uint id )
	{
		var x = new Vector2Int( (int)(id % CN), (int)(id / CN) );
		Chop.Store( x, Cascade( x, Chop.Load( x ).a, LB, 53f, 14f, 0.5f, 0.55f, 0.9f, 0.55f, 1.25f, 0.18f, 0.6f ) );
	}

	/// <summary>
	/// One cascade texel: every wave vector sits on the 2 pi / L lattice so the patch tiles. Deep-water dispersion,
	/// sharp crests; foam is born where the surface folds and fades from the previous frame's. xyz = displacement, w = foam.
	/// </summary>
	Vector4 Cascade( Vector2Int texel, float prevFoam, float L, float seed, float wlMax, float wlMin, float steep0, float Q,
		float calm, float storm, float foamAt, float foamDecay )
	{
		const int NW = 32;
		if ( Kernel.LocalIndex < NW )
		{
			int i = (int)Kernel.LocalIndex;
			var e = Weather.Read();
			float wn = Math.Clamp( (e.WindStrength - 2f) / 13f, 0f, 1f );
			float amp = mix( calm, storm, wn );
			const float baseAng = -0.6435f;   // the fixed trade-wind direction keeps the waves continuous
			float h1 = Isl.Hash11( i * 1.618f + seed );
			float h2 = Isl.Hash11( i * 2.718f + seed * 3f );
			float h3 = Isl.Hash11( i * 0.577f + seed * 7f );
			float h4 = Isl.Hash11( i * 3.141f + seed * 11f );
			float frac = (i + h1) / NW;
			float wl = mix( wlMax, wlMin, MathF.Pow( frac, 0.55f ) );
			float ang = baseAng + (h2 - 0.5f) * mix( 1.4f, 2.6f, frac );
			var kv = 6.2831853f / L * round( new Vector2( MathF.Cos( ang ), MathF.Sin( ang ) ) * L / wl );
			float k = kv.Length;
			float omega = MathF.Sqrt( 9.81f * k );
			float steep = steep0 * amp * (0.55f + 0.9f * h3) / NW;
			WaveSpectrum[i] = new Vector4( kv.x, kv.y, omega, h4 * 6.2831853f );
			WaveAmplitudes[i] = k < 1e-5f ? Vector4.Zero : new Vector4( kv.x / k, kv.y / k, steep / k, k );
		}
		// Every lane participates, including lanes that did not prepare a wave.
		Kernel.Barrier();
		var x = new Vector2( texel.x, texel.y ) / CN * L;
		float t = Time.Now;
		var D = Vector3.Zero;
		float jxx = 0f, jzz = 0f, jxz = 0f;
		for ( int i = 0; i < NW; i++ )
		{
			var spectrum = WaveSpectrum[i];
			var amplitude = WaveAmplitudes[i];
			float k = amplitude.w;
			if ( k < 1e-5f ) continue;
			float A = amplitude.z;
			float th = dot( new Vector2( spectrum.x, spectrum.y ), x ) - spectrum.z * t + spectrum.w;
			float s = MathF.Sin( th ), c = MathF.Cos( th );
			var kh = new Vector2( amplitude.x, amplitude.y );
			D.x += -kh.x * (Q * A * s);
			D.z += -kh.y * (Q * A * s);
			D.y += A * c;
			float qa = Q * A * k * c;
			jxx -= qa * kh.x * kh.x;
			jzz -= qa * kh.y * kh.y;
			jxz -= qa * kh.x * kh.y;
		}
		float J = (1f + jxx) * (1f + jzz) - jxz * jxz;
		// A gale breaks crests that fair weather only steepens (whitecap cover grows ~U^3.4, a few % at 15 m/s), and its
		// foam lasts longer: the wind lays it out in streaks.
		float gale = Math.Clamp( (Weather.Read().WindStrength - 8f) / 7f, 0f, 1f );
		float born = Math.Clamp( (foamAt + 0.3f * gale - J) * 2.5f, 0f, 1f );
		float foam = MathF.Max( prevFoam * MathF.Exp( -Time.FrameDelta * foamDecay * mix( 1f, 0.35f, gale ) ), born );
		return new Vector4( D.x, D.y, D.z, foam );
	}

	// ---- the surface: one body-fixed wave field ---------------------------------------------------------------------
	static OceanFrame PrepareFrame()
	{
		var frame = new OceanFrame();
		frame.Planet = PlanetSpace.Frame();
		frame.BaseRadius = PlanetSpace.BaseRadius();
		frame.Tile = Terrain.CameraOnTile();
		var geography = Scene.First<PlanetGeography>();
		frame.HasGeography = geography.IsValid();
		if ( frame.HasGeography ) frame.Geography = geography.PrepareQuery();
		return frame;
	}
	/// <summary>
	/// The waves at a body-fixed direction (body-relative axes, unit): the cascades laid along the body's three axes
	/// (triplanar, weights |up|^32: a band of about seven degrees round each 45-degree line), blended variance-preserving
	/// (Heitz and Neyret: sum w x / sqrt( sum w^2 )), so no blend calms the sea or doubles its crests. Over the +Y pole (the
	/// first island) it is the island's own domain, the body's x and z. swell, chop: each band's share (the mesh fades a
	/// band once the pixel footprint outgrows it; its slopes stay in the pixel normal). horizontal: the tangent
	/// displacement (metres). Returns (height, foam), before the shallows' scale.
	/// </summary>
	public Vector2 BodyWave( Vector3 up, float radius, float swell, float chop, out Vector3 horizontal )
	{
		var a2 = up * up;
		var a4 = a2 * a2;
		var a8 = a4 * a4;
		var a16 = a8 * a8;
		var w = a16 * a16;
		w /= max( w.x + w.y + w.z, 1e-30f );
		var point = up * radius;
		horizontal = Vector3.Zero;
		float height = 0f, foam = 0f, weights = 0f, squares = 0f;
		for ( int axis = 0; axis < 3; axis++ )
		{
			float weight = axis == 0 ? w.x : axis == 1 ? w.y : w.z;
			if ( weight < 0.02f ) continue;
			// The domain's axes: (z, y) seen along x, (x, z) along y (the island's), (x, y) along z.
			var u = axis == 0 ? new Vector3( 0f, 0f, 1f ) : new Vector3( 1f, 0f, 0f );
			var v = axis == 1 ? new Vector3( 0f, 0f, 1f ) : new Vector3( 0f, 1f, 0f );
			var q = new Vector2( dot( point, u ), dot( point, v ) );
			var a = Swell.SampleLinear( q / LA );
			var b = Chop.SampleLinear( q / LB );
			horizontal += (u * (a.r * swell + b.r * chop) + v * (a.b * swell + b.b * chop)) * weight;
			height += (a.g * swell + b.g * chop) * weight;
			foam += (a.a * swell + 0.6f * b.a * chop) * weight;
			weights += weight;
			squares += weight * weight;
		}
		float spread = 1f / sqrt( max( squares, 1e-12f ) );
		horizontal = (horizontal - up * dot( up, horizontal )) * spread;
		return new Vector2( height * spread, foam / max( weights, 1e-6f ) );
	}
	/// <summary>The body-fixed direction under a body-chart point (x, z) of the observed body.</summary>
	static Vector3 ChartUp( OceanFrame frame, Vector2 p )
		=> PlanetSpace.WorldToBodyRelativeIn( frame.Planet, PlanetSpace.ToWorldIn( frame.Planet, new Vector3( p.x, 0f, p.y ) ) ).Normal;
	/// <summary>The sea's height and foam over a body-chart point: the lattice point whose displaced position lands there
	/// (fixed-point iteration of the sideways displacement on the sphere), exactly the surface OceanGlobe draws near.</summary>
	float BodyHeight( OceanFrame frame, Env e, Terrain terrain, Vector2 p, int iterations, out float foam )
	{
		float radius = frame.Planet.PhysicalRadius;
		var up = ChartUp( frame, p );
		float scale = WaveScaleIn( frame, terrain, p );
		var q = up;
		Vector3 horizontal;
		for ( int i = 0; i < iterations; i++ )
		{
			BodyWave( q, radius, 1f, 1f, out horizontal );
			q = (up * radius - horizontal * scale).Normal;
		}
		var wave = BodyWave( q, radius, 1f, 1f, out horizontal );
		foam = wave.y * scale;
		return wave.x * scale + (1f - scale) * (Sand.Runup( e, p ) - 0.1f);
	}
	/// <summary>Waves die down over the shallows.</summary>
	// The land tile's fine baked floor where it reaches, the shared globe beyond it, faded over 220-290 m (inside the bake's
	// 320 m): a hard cut at 280 m showed as a line across the sea, where the waves' shallows scale and the seabed's colour
	// jumped between the two sources.
	static float TileFloorWeight( bool tile, Terrain terrain, Vector2 p ) => tile && terrain.IsValid() ? 1f - smoothstep( 220f, 290f, terrain.ToTile( p ).Length ) : 0f;
	static float SeabedHeight( Terrain terrain, Vector2 p )
	{
		float w = TileFloorWeight( Terrain.CameraOnTile(), terrain, p );
		float tileHeight = w > 0f ? terrain.HeightAt( p ) : 0f;
		return w >= 1f ? tileHeight : mix( PlanetGeography.Height( p ), tileHeight, w );
	}
	static float SeabedHeightIn( OceanFrame frame, Terrain terrain, Vector2 p )
	{
		float w = TileFloorWeight( frame.Tile, terrain, p );
		float tileHeight = w > 0f ? terrain.HeightAt( p ) : 0f;
		if ( w >= 1f ) return tileHeight;
		// HeightAtIn with the prepared query, or (the component known to be absent) HeightOn's exact fallback:
		// one shared expansion of the cached, pre-bake and authored-island paths.
		var body = frame.HasGeography ? GameObject.None.Get<PlanetBody>() : PlanetSpace.ActiveBody();
		var canonical = frame.HasGeography ? Vector3.Zero : PlanetSpace.CanonicalFromChart( new Vector3( p.x, 0f, p.y ) );
		return mix( PlanetGeography.ChartHeightIn( frame.HasGeography, true, frame.Geography, p, body, canonical ), tileHeight, w );
	}
	float WaveScale( Terrain terrain, Vector2 p ) => mix( 0.4f, 1f, smoothstep( -0.3f, -7f, SeabedHeight( terrain, p ) ) );
	float WaveScaleIn( OceanFrame frame, Terrain terrain, Vector2 p ) => mix( 0.4f, 1f, smoothstep( -0.3f, -7f, SeabedHeightIn( frame, terrain, p ) ) );

	/// <summary>The water's height above xz (the displacement moves the surface sideways: find the point that lands here).</summary>
	public float WaterHeight( Vector2 p )
	{
		float foam;
		return BodyHeight( PrepareFrame(), Weather.Read(), Scene.First<Terrain>(), p, 2, out foam );
	}
	/// <summary>One displacement correction for field simulation and particles; cheaper than the walking-water query.</summary>
	public float SurfaceHeight( Vector2 p )
	{
		float foam;
		return BodyHeight( PrepareFrame(), Weather.Read(), Scene.First<Terrain>(), p, 1, out foam );
	}
	/// <summary>Coarse breaking activity from the two cascades, with no iterative height solve.</summary>
	public float SurfaceFoam( Vector2 p )
	{
		var frame = PrepareFrame();
		Vector3 horizontal;
		var wave = BodyWave( ChartUp( frame, p ), frame.Planet.PhysicalRadius, 1f, 1f, out horizontal );
		return Math.Clamp( wave.y * WaveScaleIn( frame, Scene.First<Terrain>(), p ), 0f, 1f );
	}
	float WaterHeightFoam( Env e, Terrain terrain, Vector2 p, out float foam ) => BodyHeight( PrepareFrame(), e, terrain, p, 2, out foam );
	float H( Env e, Terrain terrain, Vector2 p ) { float f; return BodyHeight( PrepareFrame(), e, terrain, p, 2, out f ); }
	/// <summary>A cheaper height for marching: one correction of the sideways displacement instead of two.</summary>
	float HFast( Env e, Terrain terrain, Vector2 p ) { float f; return BodyHeight( PrepareFrame(), e, terrain, p, 1, out f ); }

	/// <summary>The sea surface along a ray before tmax (-1 if none).</summary>
	public float Trace( Env e, Vector3 ro, Vector3 rd, float tmax )
	{
		var terrain = Scene.First<Terrain>();
		// the highest the sea reaches now: the swell and chop at this wind, plus the swash on the beach
		float MAXH = 0.9f + 2.4f * Math.Clamp( (e.WindStrength - 2f) / 13f, 0f, 1f );
		float t = 0f;
		if ( ro.y > MAXH ) { if ( rd.y >= 0f ) return -1f; t = (ro.y - MAXH) / -rd.y; }
		if ( t > tmax ) return -1f;   // something nearer hides the sea here
		// far off and looking down: the mean surface, corrected once by the waves there
		if ( rd.y < -0.01f && ro.y / -rd.y > 250f )
		{
			float tp = ro.y / -rd.y;
			var pp = ro + rd * tp;
			tp += HFast( e, terrain, new Vector2( pp.x, pp.z ) ) / rd.y;
			return tp < tmax ? tp : -1f;
		}
		float pt = t;
		for ( int i = 0; i < 48; i++ )
		{
			var p = ro + rd * t;
			float d = p.y - HFast( e, terrain, new Vector2( p.x, p.z ) );
			if ( d < 0f )
			{
				float a = pt, b = t;
				for ( int k = 0; k < 6; k++ )
				{
					float m = 0.5f * (a + b);
					var q = ro + rd * m;
					if ( q.y - H( e, terrain, new Vector2( q.x, q.z ) ) < 0f ) b = m; else a = m;
				}
				return b;
			}
			pt = t;
			// a heightfield step: the surface can't rise faster than its steepest waves (slope ~0.6) as the ray moves on
			float rate = MathF.Max( -rd.y + 0.6f * new Vector2( rd.x, rd.z ).Length, 0.15f );
			t += MathF.Max( d / rate * 0.85f, 0.02f + t * 0.002f );
			if ( t > tmax || (rd.y > 0f && p.y > MAXH) ) break;
		}
		if ( rd.y < 0f && t > tmax * 0.9f ) return MathF.Min( tmax, ro.y / -rd.y );   // far away: the mean surface
		return -1f;
	}

	Vector3 Normal( Env e, Terrain terrain, Vector2 p, float dist )
	{
		float ep = 0.05f + dist * 0.0025f;
		float h0 = H( e, terrain, p ), hx = H( e, terrain, p + new Vector2( ep, 0f ) ), hz = H( e, terrain, p + new Vector2( 0f, ep ) );
		return new Vector3( h0 - hx, ep, h0 - hz ).Normal;
	}

	static Vector3 Caustics( float time, Vector2 p )
	{
		float t = time * 0.7f;
		var q = p * 0.9f;
		float c = 0f;
		for ( int i = 0; i < 3; i++ )
		{
			q += new Vector2( MathF.Sin( q.y * 1.3f + t ), MathF.Cos( q.x * 1.1f - t ) ) * 0.6f;
			c += MathF.Pow( MathF.Abs( MathF.Sin( q.x * 2f ) * MathF.Sin( q.y * 2f ) ), 6f );
		}
		return new Vector3( 0.9f, 1f, 1f ) * c * 0.9f;
	}
	static Vector3 RefractedPoint( OceanFrame frame, Vector3 chart, Vector3 localRay, float distance )
	{
		// Near the chart's origin the chart is flat: the straight refracted ray in it is exact enough.
		if ( chart.x * chart.x + chart.z * chart.z < 280f * 280f ) return chart + localRay * distance;
		return PlanetSpace.ToLocalIn( frame.Planet, PlanetSpace.ToWorldIn( frame.Planet, chart ) + PlanetSpace.DirectionToWorldIn( frame.Planet, chart, localRay ) * distance );
	}

	/// <summary>The water's colour at a surface point seen along rd from distance t.</summary>
	public Vector3 Shade( Env e, Vector3 p, Vector3 rd, float t )
	{
		var terrain = Scene.First<Terrain>();
		float foam;
		WaterHeightFoam( e, terrain, new Vector2( p.x, p.z ), out foam );
		return ShadeSurface( PrepareFrame(), e, terrain, p, rd, t, Normal( e, terrain, new Vector2( p.x, p.z ), t ), foam );
	}
	public Vector3 ShadeSurface( OceanFrame frame, Env e, Terrain terrain, Vector3 p, Vector3 rd, float t, Vector3 n, float foam )
	{
		var sunDirection = PlanetSpace.DirectionToLocalAt( p, PlanetSpace.RelativeSunDirection(), frame.BaseRadius );
		// This point's own night (Weather.NightAt's law, as OpenSea and the land use), not the camera's: the sea spans tens
		// of degrees of a small planet, the terminator often runs through it.
		e.Night = 1f - smoothstep( -0.12f, 0.07f, sunDirection.y );
		if ( t < 60f )
		{
			var q = new Vector2( p.x, p.z ) * 3f + e.WindDirection * e.Now * 1.5f;
			float c0 = Ripple( q ), cx = Ripple( q + new Vector2( 0.1f, 0f ) ), cz = Ripple( q + new Vector2( 0f, 0.1f ) );
			n = (n + new Vector3( c0 - cx, 0f, c0 - cz ) * 0.35f * (1f - t / 60f) * (0.4f + e.WindStrength * 0.06f)).Normal;
		}
		// raindrops: rings on the water
		if ( e.RainAmount > 0.02f && t < 40f )
		{
			var g = new Vector2( p.x, p.z ) * 2f;
			var cell = floor( g );
			var ff = fract( g ) - 0.5f;
			float ph = fract( e.Now * 1.3f + Isl.Hash12( cell ) * 7f );
			var off = (Isl.Hash22( cell ) - 0.5f) * 0.6f;
			float r = (ff - off).Length;
			float ring = MathF.Sin( r * 40f - ph * 30f ) * smoothstep( ph * 0.5f, ph * 0.5f - 0.05f, r ) * (1f - ph) * e.RainAmount;
			n = (n + new Vector3( (ff - off).x, 0f, (ff - off).y ) * ring * 0.8f).Normal;
		}

		// the water body: deep blue, turquoise over the sand, glowing through the crests
		var refr = refract( rd, n, 1f / 1.333f );
		// The floor under the surface point and (in shallow water) under its refracted ray share one seabed expansion.
		float depth = 0f, tb = 0f, bedDepth = 0f;
		var bp = p;
		int floors = 1;
		for ( int i = 0; i < floors; i++ )
		{
			var at = i == 0 ? new Vector2( p.x, p.z ) : new Vector2( bp.x, bp.z );
			float bedHeight = SeabedHeightIn( frame, terrain, at );
			if ( i == 1 ) { bedDepth = MathF.Max( p.y - bedHeight, 0f ); break; }
			depth = MathF.Max( p.y - bedHeight, 0f );
			tb = depth / MathF.Max( -refr.y, 0.15f );
			if ( depth < 16f ) { bp = RefractedPoint( frame, p, refr, tb ); floors = 2; }
		}
		// The seabed first, then the reflections, then the sun terms and the body: none of the three deep call chains (seabed
		// noise, the traced reflection, the seabed shading) holds the others' values.
		float cosi = Math.Clamp( dot( n, -rd ), 0.001f, 1f );
		// Water approaches a mirror at grazing angles. Attenuating Fresnel with distance made the horizon
		// look like painted terrain; instead broaden the sun lobe as unresolved wave slopes enter a pixel.
		float fres = Light.F_Schlick( 0.0204f, cosi );
		var rr = reflect( rd, n );
		rr.y = MathF.Abs( rr.y );
		var refl = mix( Light.SkyEnvironmentAt( e, p, rr ), Light.SkyEnvironmentAt( e, p, (rr + new Vector3( 0f, 0.35f, 0f )).Normal ), 0.45f );
		var cp = p + rr * ((PlanetSky.CloudMiddle( frame.Planet.CurvatureRadius ) - p.y) / MathF.Max( rr.y, 0.05f ));
		float cc = Light.CloudCover2D( e, new Vector2( cp.x, cp.z ) );
		// Distant rough water averages many cloud samples; preserve their mean instead of aliasing bright
		// reflected cloud edges into horizontal streaks as the projected footprint grows.
		cc = mix( cc, mix( 0.28f, 0.9f, e.RainAmount ), smoothstep( 60f, 500f, t ) * 0.9f );
		var cloudReflection = mix( new Vector3( 0.95f, 0.93f, 0.9f ), new Vector3( 0.3f, 0.32f, 0.35f ), e.RainAmount );   // a storm deck's dark base
		cloudReflection = mix( cloudReflection, mix( new Vector3( 0.018f, 0.03f, 0.058f ), new Vector3( 0.011f, 0.017f, 0.03f ), e.RainAmount ), e.Night );
		refl = mix( refl, cloudReflection, cc * 0.75f );
		// The island, its trees and rocks in the water: one traced reflection ray through the GI scene; what it does not
		// meet (or sees through leaves) keeps the sky and cloud reflection behind it.
		Vector3 sceneReflection;
		float sceneTransmittance;
		if ( t < 150f && Gi.Reflection( e, p + new Vector3( 0f, 0.05f, 0f ), rr, 160f, out sceneReflection, out sceneTransmittance ) )
			refl = sceneReflection + refl * sceneTransmittance;
		// The land's terminator (PlanetTerrain): no sunlight once the sun is below this point's horizon.
		float sh = Light.CloudShadow( e, p ) * smoothstep( -0.04f, 0.02f, sunDirection.y );
		float sunVisibility = sh * Light.MeshShadow( p, n );
		var hv = (sunDirection - rd).Normal;
		float rough = mix( 0.045f, 0.12f, e.RainAmount ) + 0.045f * smoothstep( 25f, 350f, t );
		var nx = dFdx( n );
		var ny = dFdy( n );
		rough = MathF.Sqrt( rough * rough + MathF.Min( 0.12f, 0.5f * (dot( nx, nx ) + dot( ny, ny )) ) );
		float ndh = MathF.Max( dot( n, hv ), 0f );
		float ndl = MathF.Max( dot( n, sunDirection ), 0f );
		float vdh = MathF.Max( dot( -rd, hv ), 0f );
		float D = Light.D_GGX( ndh, rough );
		var sun = Light.SunColor( e );
		var spec = sun * D * Light.V_SmithGGX( cosi, ndl, rough ) * Light.F_Schlick( 0.0204f, vdh ) * ndl * sunVisibility;

		var deep = mix( new Vector3( 0.006f, 0.065f, 0.12f ), new Vector3( 0.015f, 0.04f, 0.055f ), e.RainAmount );
		var shallow = mix( new Vector3( 0.015f, 0.29f, 0.28f ), new Vector3( 0.035f, 0.15f, 0.17f ), e.RainAmount );
		var absorb = new Vector3( MathF.Exp( -0.46f * tb ), MathF.Exp( -0.105f * tb ), MathF.Exp( -0.075f * tb ) );
		// A continuous optical-depth gradient keeps the lagoon, shelf and ocean in one body of water.
		// The floor fades out before we stop sampling it; the old 12 m cutoff changed the water's colour.
		var scatter = mix( shallow, deep, 1f - MathF.Exp( -depth * 0.11f ) ) * (0.65f + 0.35f * sh);
		scatter *= mix( new Vector3( 1f ), new Vector3( 0.08f, 0.11f, 0.16f ), e.Night );
		var body = scatter * (1f - absorb);
		if ( depth < 16f )
		{
			// One correction follows the sloping lagoon floor instead of shading a point in mid-water.
			bp = RefractedPoint( frame, p, refr, bedDepth / MathF.Max( -refr.y, 0.15f ) );
			float bedTile = TileFloorWeight( frame.Tile, terrain, new Vector2( bp.x, bp.z ) );
			var bed = bedTile > 0f ? terrain.ShadeSeabed( e, bp, refr, t + tb ) : Vector3.Zero;
			if ( bedTile < 1f ) bed = mix( PlanetTerrain.ShadeSeabed( e, bp, refr, t + tb ), bed, bedTile );
			bed += Caustics( e.Now, new Vector2( bp.x, bp.z ) ) * sun * 0.12f * sunVisibility * MathF.Exp( -depth * 0.25f );
			body += bed * absorb * (1f - smoothstep( 8f, 16f, depth ));
		}
		float crest = smoothstep( -0.2f, 1.4f, p.y );
		var sss = new Vector3( 0.05f, 0.5f, 0.42f ) * MathF.Pow( MathF.Max( dot( rd, sunDirection ), 0f ), 3f ) * crest * 0.6f * (1f - e.RainAmount * 0.6f);
		sss += new Vector3( 0.02f, 0.22f, 0.2f ) * crest * 0.3f * (0.5f + 0.5f * dot( n, sunDirection ));
		sss *= mix( new Vector3( 1f ), new Vector3( 0.05f, 0.09f, 0.14f ), e.Night );
		var col = mix( body + sss * sh, refl, fres ) + spec;
		// The practical light reflects in the actual perturbed water normal. Zero albedo keeps this specular-only;
		// LampSurface tests the opaque deck footprint before evaluating the local light's BRDF.
		col += Light.LampSurface( e, p, n, -rd, Vector3.Zero, MathF.Sqrt( rough ), 0.0204f );

		// foam: the cascades' breaking crests, the surf line over the shallows, and the swash on the sand
		var xz = new Vector2( p.x, p.z );
		float shore = 1f - smoothstep( 0.04f, 0.48f, depth );
		// Breaking fronts follow the depth contours, with an irregular lace edge and an ebbing trail.
		// Advect the fine pattern with the trade wind rather than sliding a world-axis noise sheet.
		var drift = e.WindDirection * e.Now * 0.22f;
		float broad = Isl.Noise( xz * 0.65f - drift * 0.4f );
		float front = MathF.Sin( depth * 5.5f - e.Now * 1.45f + broad * 2.2f );
		float surf = smoothstep( 0.4f, 0.9f, front ) * smoothstep( 0.05f, 0.25f, depth ) * (1f - smoothstep( 0.7f, 1.8f, depth ));
		float detail = 1f - smoothstep( 25f, 100f, t );
		float fine = Isl.Noise( xz * 6f - drift );
		float fpat = Isl.Noise( xz * 1.7f - drift * 0.65f ) * 0.65f + mix( 0.5f, fine, detail ) * 0.35f;
		float f = Math.Clamp( foam, 0f, 1f ) * smoothstep( 0.35f, 0.8f, fpat + foam * 0.25f );
		f = MathF.Max( f, smoothstep( 0.3f, 0.72f, fpat + shore * 0.3f ) * shore );
		f = MathF.Max( f, surf * smoothstep( 0.28f, 0.68f, fpat ) * 0.82f );
		// Gale streaks: spent foam drawn out along the wind into long lanes (Beaufort 7+).
		float gale = Math.Clamp( (e.WindStrength - 8f) / 7f, 0f, 1f );
		if ( gale > 0f )
		{
			var wd = e.WindDirection.Normal;
			var lane = new Vector2( dot( xz, wd ) * 0.06f, dot( xz, new Vector2( -wd.y, wd.x ) ) * 1.3f ) - new Vector2( e.Now * 0.4f, 0f );
			float streak = Isl.Noise( lane ) * 0.7f + Isl.Noise( lane * 2.3f + 5f ) * 0.3f;
			f = MathF.Max( f, gale * smoothstep( 0.58f, 0.82f, streak ) * mix( 0.55f, 0.3f, smoothstep( 40f, 400f, t ) ) );
		}
		// Near the island the foam takes the probes' ambient: shaded under cliffs and trees, lit by the sand's bounce.
		// The probes' ambient at every distance (the tile's near, the planet's beyond, blended: Gi.Ambient).
		var foamAmbient = Gi.Ambient( e, p, n );
		var foamCol = new Vector3( 0.93f, 0.97f, 0.96f ) * (sun * ndl * sunVisibility / 3.14159f + foamAmbient * 0.65f);
		col = mix( col, foamCol, f * 0.92f );
		// This is emitted light: keep it independent of sun shadows and foam lighting. The caller applies distance fog once.
		var bio = Scene.First<BioTide>();
		// Light coming from within the water retains its surface reflections and is partly covered by foam.
		if ( bio.IsValid() ) col += bio.Emission( e, xz, depth, t ) * (1f - fres) * (1f - f * 0.45f);
		return col;
	}
	static float Ripple( Vector2 q ) => Isl.Noise( q ) + 0.5f * Isl.Noise( q * 2.3f + 5f );

	// ---- the sea as virtual geometry: OceanGlobe's tiles, from the horizon to the camera --------------------------
	/// <summary>The bands' shares in the mesh at a pixel footprint (metres): the chop leaves the geometry over 0.1-0.3 m
	/// footprints (its crests are then a pixel or two high) and the swell over 2-6 m; both keep their slopes in the pixel
	/// normal. A pure function of the point and the camera: neighbouring tiles agree on every shared vertex.</summary>
	public static Vector2 MeshBands( float footprint ) => new Vector2( 1f - smoothstep( 2f, 6f, footprint ), 1f - smoothstep( 0.1f, 0.3f, footprint ) );
	/// <summary>The waves' reach in the mesh (metres): (swell, chop) amplitude bounds at the weather's wind, for the
	/// tiles' height shell and their LOD error (PlanetVirtualBounds.SeaTileCore).</summary>
	public static Vector2 BandReach( Env e )
	{
		float wind = Math.Clamp( (e.WindStrength - 2f) / 13f, 0f, 1f );
		return new Vector2( 0.7f + 2.1f * wind, 0.2f + 0.3f * wind );
	}
	/// <summary>OceanGlobe's vertex: the body-fixed lattice point up (unit, body-relative axes) displaced by the waves,
	/// as a body-relative point. eye: the camera, body-relative.</summary>
	public Vector3 GlobePoint( Vector3 up, float radius, Vector3 eye, out float foam )
	{
		var frame = PrepareFrame();
		var e = Weather.Read();
		var terrain = Scene.First<Terrain>();
		var rest = up * radius;
		var bands = MeshBands( (rest - eye).Length * Render.PixelAngle );
		var chart = PlanetSpace.ToLocalIn( frame.Planet, PlanetSpace.BodyRelativeToWorldIn( frame.Planet, rest ) );
		var xz = new Vector2( chart.x, chart.z );
		float scale = WaveScaleIn( frame, terrain, xz );
		Vector3 horizontal;
		var wave = BodyWave( up, radius, bands.x, bands.y, out horizontal );
		foam = wave.y * scale;
		float height = wave.x * scale + (1f - scale) * (Sand.Runup( e, xz ) - 0.1f);
		return rest + horizontal * scale + up * height;
	}
	/// <summary>OceanGlobe's pixel: the one shading model (ShadeSurface) at every distance, with the waves' normal over
	/// the pixel's footprint (finite differences of the whole field across two footprints: a box filter of the slopes,
	/// so far water converges on its mean instead of aliasing). world: the displaced render-world point; up: its lattice
	/// direction (body-relative, unit); radius: the sea's.</summary>
	public Vector3 GlobeColor( Vector3 world, Vector3 eyeWorld, Vector3 up, float radius )
	{
		var frame = PrepareFrame();
		var e = Weather.Read();
		var terrain = Scene.First<Terrain>();
		var p = PlanetSpace.ToLocalIn( frame.Planet, world );
		float t = (world - eyeWorld).Length;
		var worldRay = (world - eyeWorld) / MathF.Max( t, 1e-4f );
		var rd = PlanetSpace.DirectionToLocalIn( frame.Planet, p, worldRay );
		var chart = PlanetSpace.ToLocalIn( frame.Planet, PlanetSpace.BodyRelativeToWorldIn( frame.Planet, up * radius ) );
		float scale = WaveScaleIn( frame, terrain, new Vector2( chart.x, chart.z ) );
		var right = cross( up, MathF.Abs( up.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f ) ).Normal;
		var forward = cross( right, up );
		float ep = MathF.Max( 0.04f, 2f * t * Render.PixelAngle ) / radius;
		var P = Vector3.Zero; var Px = Vector3.Zero; var Pz = Vector3.Zero;
		float foam = 0f;
		// The point and its two neighbours share one BodyWave expansion.
		for ( int i = 0; i < 3; i++ )
		{
			var q = i == 0 ? up : (up + (i == 1 ? right : forward) * ep).Normal;
			Vector3 horizontal;
			var wave = BodyWave( q, radius, 1f, 1f, out horizontal );
			var point = q * (radius + wave.x * scale) + horizontal * scale;
			if ( i == 0 ) { P = point; foam = wave.y * scale; }
			else if ( i == 1 ) Px = point;
			else Pz = point;
		}
		var n = cross( Pz - P, Px - P ).Normal;
		if ( dot( n, up ) < 0f ) n = -n;
		var normal = PlanetSpace.DirectionToLocalIn( frame.Planet, p, PlanetSpace.BodyRelativeDirectionToWorldIn( frame.Planet, P, n ) );
		if ( normal.y < 0f ) normal = -normal;
		var col = ShadeSurface( frame, e, terrain, p, rd, t, normal, foam );
		// The haze as the land and the placed surfaces take it (PlacedLight.Haze): the straight body-relative segment from
		// the eye, not the bent render world's, so the far sea and the coast beside it sit in the same air.
		return PlacedLight.Haze( e, col, world );
	}
	/// <summary>
	/// The open sea's colour before the haze, in body-relative space: up, the surface normal, the view ray and the sun, all
	/// canonical; depth below the surface. The traced fallback's model (DrawFarOcean, before the sea globe can draw), lit by the
	/// land's laws: the sun ends at this point's terminator and the night is this point's own (PlanetTerrain), and the sky
	/// it mirrors is the sky seen from here (in this point's tangent frame, valid round the whole globe).
	/// </summary>
	public static Vector3 OpenSea( Env e, Vector3 up, Vector3 normal, Vector3 ray, Vector3 sun, float depth )
	{
		float elevation = dot( up, sun );
		e.Night = 1f - smoothstep( -0.12f, 0.07f, elevation );
		float terminator = smoothstep( -0.04f, 0.02f, elevation );
		var n = normal;
		float ndl = MathF.Max( dot( n, sun ), 0f ) * terminator;
		float NoV = MathF.Max( dot( n, -ray ), 0.001f );
		var water = mix( new Vector3( 0.015f, 0.29f, 0.28f ), new Vector3( 0.006f, 0.065f, 0.12f ), 1f - MathF.Exp( -depth * 0.18f ) );
		var body = water * (0.12f + ndl * 1.15f) * mix( new Vector3( 1f ), new Vector3( 0.08f, 0.11f, 0.16f ), e.Night );
		var east = cross( MathF.Abs( up.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 1f, 0f, 0f ), up ).Normal;
		var north = cross( up, east );
		var r = reflect( ray, n );
		var mirror = new Vector3( dot( r, east ), MathF.Max( dot( r, up ), 0f ), dot( r, north ) ).Normal;
		var sky = Light.SkyEnvironmentWithSun( e, mirror, new Vector3( dot( sun, east ), elevation, dot( sun, north ) ) )
			* (0.08f + 0.92f * smoothstep( -0.15f, 0.25f, elevation ));
		var h = (sun - ray).Normal;
		float a = 0.14f;
		float spec = Light.D_GGX( MathF.Max( dot( n, h ), 0f ), a ) * Light.V_SmithGGX( NoV, ndl, a )
			* Light.F_Schlick( 0.0204f, MathF.Max( dot( -ray, h ), 0f ) ) * ndl;
		return mix( body, sky, Light.F_Schlick( 0.0204f, NoV ) ) + Light.SunColor( e ) * spec;
	}
	/// <summary>The open sea at a render-world point (OpenSea) for the traced fallback, while the sea globe cannot draw.</summary>
	Vector3 FarColor( OceanFrame frame, Env e, Terrain terrain, Vector3 world, Vector3 rd, Vector3 chart )
	{
		var body = PlanetSpace.ActiveBody();
		var relative = PlanetSpace.WorldToBodyRelativeIn( frame.Planet, world );
		var up = relative.Normal;
		var sun = body.IsValid() ? body.DirectionToRelative( PlanetSpace.SunDirectionAt( body.Center ) ) : PlanetSpace.RelativeSunDirection();
		float depth = MathF.Max( -SeabedHeightIn( frame, terrain, new Vector2( chart.x, chart.z ) ), 0f );
		return OpenSea( e, up, up, PlanetSpace.WorldDirectionToBodyRelativeIn( frame.Planet, world, rd ).Normal, sun, depth );
	}
	/// <summary>
	/// Where DrawFarOcean (the traced sea, only while OceanGlobe cannot draw: before the geography is ready) can hit: the
	/// sea shell (height 0) to the horizon, as 8 rings x 8 sectors of boxes that hug its curvature.
	/// </summary>
	protected override bool TraceBounds( int part, out Vector3 mins, out Vector3 maxs )
	{
		mins = Vector3.Zero;
		maxs = Vector3.Zero;
		if ( !Supported() || OceanGlobe.Drawing() ) return false;
		const int RINGS = 8, SECTORS = 8;
		int ring = part / SECTORS, sector = part % SECTORS;
		if ( ring >= RINGS ) return false;
		float radius = PlanetSpace.Radius();
		var eye = Isl.FromSbox( Render.CameraPosition );
		bool flat = radius <= 0f;
		var centre = flat ? Vector3.Zero : new Vector3( 0f, -radius, 0f );
		var rel = eye - centre;
		var up = flat ? new Vector3( 0f, 1f, 0f ) : rel / MathF.Max( rel.Length, 1e-6f );
		float altitude = flat ? eye.y : rel.Length - radius;
		if ( altitude <= 0.05f )
		{
			// at or under the surface: the whole view (a box round the eye)
			if ( part != 0 ) return false;
			var a0 = Isl.ToSbox( eye - new Vector3( 1f ) );
			var b0 = Isl.ToSbox( eye + new Vector3( 1f ) );
			mins = min( a0, b0 );
			maxs = max( a0, b0 );
			return true;
		}
		// the arc to the horizon (a flat sea: far enough to fade into the haze)
		float reach = flat ? 60000f : radius * MathF.Acos( Math.Clamp( radius / (radius + altitude), -1f, 1f ) ) * 1.02f + 1f;
		float hole = 0f;
		float inner = MathF.Max( hole, reach * 0.001f );
		if ( inner >= reach ) return false;
		float r0 = ring == 0 ? hole : inner * MathF.Pow( reach / inner, ring / (float)RINGS );
		float r1 = inner * MathF.Pow( reach / inner, (ring + 1) / (float)RINGS );
		float f0 = sector * 6.2831853f / SECTORS, f1 = f0 + 6.2831853f / SECTORS;
		var axis = MathF.Abs( up.z ) < 0.9f ? new Vector3( 0f, 0f, 1f ) : new Vector3( 1f, 0f, 0f );
		var t1 = cross( axis, up ).Normal;
		var t2 = cross( up, t1 );
		var foot = flat ? new Vector3( eye.x, 0f, eye.z ) : centre + up * radius;
		var lo = new Vector3( 1e30f );
		var hi = new Vector3( -1e30f );
		for ( int i = 0; i < 3; i++ )
		{
			float rho = i == 0 ? r0 : i == 1 ? r1 : (r0 + r1) * 0.5f;
			for ( int j = 0; j < 3; j++ )
			{
				float phi = j == 0 ? f0 : j == 1 ? f1 : (f0 + f1) * 0.5f;
				var dir = t1 * MathF.Cos( phi ) + t2 * MathF.Sin( phi );
				var q = flat ? foot + dir * rho : centre + (up * MathF.Cos( rho / radius ) + dir * MathF.Sin( rho / radius )) * radius;
				lo = min( lo, q );
				hi = max( hi, q );
			}
		}
		// the arcs bulge past their sampled chords (a quarter of the sector's angle, a quarter of the ring's span)
		float span = (r1 - r0) * 0.25f;
		float pad = r1 * 0.02f + (flat ? 0f : span * span / (2f * radius)) + 0.05f;
		var a = Isl.ToSbox( lo - new Vector3( pad ) );
		var b = Isl.ToSbox( hi + new Vector3( pad ) );
		mins = min( a, b );
		maxs = max( a, b );
		return true;
	}

	[Draw]
	bool DrawFarOcean( in Ray ray, ref float hitT, ref Vector3 color )
	{
		// Active solid globes discard submerged terrain at every altitude. Keep
		// their sea surface here even after projection finishes rolling into a sphere.
		if ( !Supported() || OceanGlobe.Drawing() ) return false;   // the sea globe draws the far sea
		float radius = PlanetSpace.Radius();
		var ro = Isl.FromSbox( ray.Position );
		var rd = Isl.DirFromSbox( ray.Forward );
		float first, last;
		if ( radius <= 0f )
		{
			if ( abs( rd.y ) < 1e-7f ) return false;
			first = -ro.y / rd.y; last = first;
		}
		else if ( !PlanetSky.ShellSpan( ro, rd, radius, 0f, out first, out last ) ) return false;
		float t = first > 0f ? first : last;
		if ( t <= 0f || t >= hitT * Isl.Inch ) return false;
		var frame = PrepareFrame();
		var world = ro + rd * t;
		var chart = PlanetSpace.ToLocalIn( frame.Planet, world );
		var terrain = Scene.First<Terrain>();
		if ( !terrain.IsValid() ) return false;
		var e = Weather.Read();
		color = PlanetSky.BlendSurface( e, world, rd, t, Light.Fog( e, FarColor( frame, e, terrain, world, rd, chart ), t, rd ) );
		hitT = t / Isl.Inch;
		return true;
	}
}
