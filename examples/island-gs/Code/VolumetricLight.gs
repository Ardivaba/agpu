using static Sandbox.Gpu.Glsl;

/// <summary>The view's rays and the sun's shadow map at points of the air (volumetric_light.glsl).</summary>
[GlslBuiltins, Include( "volumetric_light.glsl" )]
public static class VolumetricLighting
{
	/// <summary>The sun shadow map at an internal-space point: 1 lit, 0 shadowed, -1 outside the map (AfterOpaque kernels).</summary>
	public static float islandVolumeSunShadow( Vector3 world ) => -1f;
	/// <summary>The unit internal-space ray of this render through screen uv (0,0 bottom left).</summary>
	public static Vector3 islandViewRay( Vector2 uv ) => new Vector3( 0f, 0f, -1f );
	/// <summary>This render's eye, internal space.</summary>
	public static Vector3 islandViewEye() => Vector3.Zero;
}

/// <summary>
/// Volumetric light: the island's air in shadow and in light. Sun and moon shafts through palm fronds and the pier,
/// cloud-gap rays, haze that darkens under a cloud's shadow and under the canopy, a drifting mist that thickens at dusk,
/// at night and in rain, and lantern halos.
///
/// Two media share one light model (<see cref="Light.MarineHazeLight"/>: the sky, the ground's glow, the sun's glow):
/// * the marine haze every material already applies analytically (<see cref="Light.Fog"/>, kilometres deep). The volume
///   only corrects it where the light reaching the air is blocked, so nothing is counted twice and an unshadowed froxel
///   adds exactly zero: far cloud shadows darken the haze over the sea while the open look never changes;
/// * a near mist that exists only in the volume: a boundary layer over the sea and the beach (scale height
///   <see cref="MistHeight"/>), wind-driven wisps, faded out with distance from the eye over <see cref="MistReach"/>
///   so it never fogs the horizon. It scatters and extinguishes, and it carries the near shafts.
///
/// 1. <see cref="Fill"/>: a 160 x 90 x 64 froxel grid on this render's frustum (exponential slices to <see cref="Range"/>)
///    holds, per froxel, the sun's visibility (the native shadow map: palms, props, pier, ship, terrain; the clouds'
///    shade projected along the sun), the ambient light's visibility (the GI probes against the open sky: crowns, hills)
///    and the mist's extinction. Sample points jitter inside their froxel (Halton) and blend with the previous frame's
///    reprojected grid: the temporal integral is the filter, so one shadow tap per froxel suffices and slices never band.
/// 2. <see cref="Integrate"/>: one thread per froxel column walks the slices front to back: the haze's missing light
///    (transmittance x extinction x its light x (ambient share x (A - 1) + sun share x (V - 1))) and the mist's in-scatter
///    (energy-conserving over each slice), with the mist's running transmittance.
/// 3. <see cref="Apply"/>: each pixel takes colour x mist transmittance + in-scatter at its depth (two bilinear taps), the
///    lanterns' halos (a closed-form airlight per lamp), then the lens (<see cref="Weather.LensOver"/>).
/// </summary>
[Title( "Volumetric Light" ), Category( "Island" ), Icon( "wb_twilight" ), Order( 109 )]
public sealed class VolumetricLight : GpuComponent
{
	public const int X = 160, Y = 90, Z = 64;       // froxels: screen columns x rows x depth slices
	public const int Tiles = 8;                      // the slices as an 8 x 8 atlas of X x Y tiles (1280 x 720)
	public const int C = 256;                        // cloud shade texels per side, camera centred

	[Property] public bool Active { get; set; } = true;
	/// <summary>Scales everything the volume adds (0 = the analytic haze alone).</summary>
	[Property, Range( 0f, 2f )] public float Strength { get; set; } = 1f;
	/// <summary>Distance (metres) the froxels cover; beyond it a pixel keeps the last slice's values.</summary>
	[Property] public float Range { get; set; } = 2500f;
	/// <summary>The first slice boundary (metres).</summary>
	[Property] public float Near { get; set; } = 1f;
	/// <summary>Weight of this frame's froxels against the reprojected history.</summary>
	[Property, Range( 0.02f, 1f )] public float TemporalBlend { get; set; } = 0.1f;
	/// <summary>The mist's extinction per metre at sea level in clear daylight (dusk, night and rain multiply it).</summary>
	[Property, Range( 0f, 0.02f )] public float MistDensity { get; set; } = 0.0015f;
	/// <summary>The mist's forward-scattering asymmetry (Henyey-Greenstein g): the glow round the sun and its shafts.</summary>
	[Property, Range( 0f, 0.95f )] public float Forward { get; set; } = 0.8f;
	/// <summary>The mist's scale height (metres): it hugs the sea and the beach.</summary>
	[Property] public float MistHeight { get; set; } = 10f;
	/// <summary>The mist fades with distance from the eye over this many metres (it never fogs the horizon).</summary>
	[Property] public float MistReach { get; set; } = 160f;
	/// <summary>Lantern halos in the air (0 = none).</summary>
	[Property, Range( 0f, 8f )] public float LampHalo { get; set; } = 2f;
	/// <summary>Screen-space sun shafts: the light the air scatters towards the eye near the sun, cut into rays by everything
	/// standing in front of the sky (palm fronds, the pier, rocks, cloud edges). 0 = off.</summary>
	[Property, Range( 0f, 2f )] public float Shafts { get; set; } = 0.45f;
	/// <summary>1: show what the volume adds alone (grey = nothing, x 20).</summary>
	[Property] public int Debug { get; set; }
	/// <summary>Metres per cloud shade texel (the map spans C texels around the camera).</summary>
	[Property] public float CloudTexel { get; set; } = 24f;

	/// <summary>Per froxel: x = sun visibility, y = ambient visibility, z = mist extinction (per metre). Ping-ponged.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture MediaA { get; set; } = "image:vl-media-a:1280x720";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture MediaB { get; set; } = "image:vl-media-b:1280x720";
	/// <summary>Per slice: rgb = in-scatter added from the eye to the slice's far boundary, a = the mist's transmittance.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Scatter { get; set; } = "image:vl-scatter:1280x720";
	/// <summary>r = the clouds' shade on the ground (1 open sky), around <see cref="CloudCenter"/>.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture CloudShade { get; set; } = "image:vl-cloud:256x256";

	[Local] public int FroxelCount;
	[Local] public int ColumnCount;
	[Local] public int CloudCount;
	[Local] public bool Live;
	[Local] public bool HistoryOk;       // the previous frame filled the grid too
	[Local] public int Frame;
	[Local] public int Phase;            // 0: this frame writes MediaA (history in MediaB)
	[Local] public Vector3 Jitter;       // this frame's sample offset inside the froxel, -0.5..0.5
	[Local] public Vector2 CloudCenter;
	[Local] public Vector3 Sun;          // towards the sun (or moon), island space at the eye
	[Local] public float Mist;           // the mist's extinction at sea level now

	static float Halton( int index, int b )
	{
		float f = 1f, r = 0f;
		int i = index;
		for ( int k = 0; k < 12 && i > 0; k++ )
		{
			f /= b;
			r += f * (i % b);
			i /= b;
		}
		return r;
	}

	protected override void OnUpdate()
	{
		FroxelCount = 0; ColumnCount = 0; CloudCount = 0;
		HistoryOk = Live;
		Live = false;
		// The marine air over any land the tile covers (its probes and shadow map hold the light the volume corrects).
		if ( !Active || Strength <= 0f || !PlanetSpace.MarineAir() || !Terrain.CameraOnTile() ) return;
		var eye = PlanetSpace.CameraLocal();
		if ( eye.y > 220f ) return;   // above the marine layer FogIn has handed the air to the planet's atmosphere
		Live = true;
		FroxelCount = X * Y * Z;
		ColumnCount = X * Y;
		CloudCount = C * C;
		Frame++;
		Phase = 1 - Phase;
		int n = (Frame % 64) + 1;
		Jitter = new Vector3( Halton( n, 2 ), Halton( n, 3 ), Halton( n, 5 ) ) - 0.5f;
		CloudCenter = floor( new Vector2( eye.x, eye.z ) / CloudTexel ) * CloudTexel;
		Sun = Light.SunDirection( eye );
		var e = Weather.Read();
		// a trace of mist in clear daylight; it gathers as the sun sinks, at night and in rain
		float dusk = 1f - smoothstep( 0.04f, 0.5f, Sun.y );
		Mist = MistDensity * (1f + 2.5f * dusk) * (1f + 3f * e.RainAmount) * (1f + 1.5f * e.Night);
	}

	// ---- slices and the atlas ----------------------------------------------------------------------------------------
	/// <summary>Distance (metres) of slice coordinate w (boundary k at w = k).</summary>
	float SliceDistance( float w ) => Near * MathF.Pow( Range / Near, w / Z );
	/// <summary>Slice coordinate of a distance (metres).</summary>
	float SliceCoord( float d ) => MathF.Log( MathF.Max( d, Near ) / Near ) / MathF.Log( Range / Near ) * Z;
	static Vector2Int AtlasTexel( int x, int y, int k ) => new Vector2Int( (k % Tiles) * X + x, (k / Tiles) * Y + y );
	/// <summary>Atlas uv of screen uv in slice k, kept inside the tile (bilinear never reads a neighbouring slice).</summary>
	static Vector2 AtlasUv( Vector2 uv, int k )
	{
		var t = new Vector2( Math.Clamp( uv.x * X, 0.5f, X - 0.5f ), Math.Clamp( uv.y * Y, 0.5f, Y - 0.5f ) );
		return (t + new Vector2( (k % Tiles) * X, (k / Tiles) * Y )) / new Vector2( X * Tiles, Y * Tiles );
	}
	Vector4 History( Vector2 uv, float w )
	{
		int k0 = Math.Clamp( (int)floor( w ), 0, Z - 1 );
		int k1 = Math.Min( k0 + 1, Z - 1 );
		float f = Math.Clamp( w - k0, 0f, 1f );
		Vector4 a = Phase == 0 ? MediaB.SampleLinear( AtlasUv( uv, k0 ) ) : MediaA.SampleLinear( AtlasUv( uv, k0 ) );
		Vector4 b = Phase == 0 ? MediaB.SampleLinear( AtlasUv( uv, k1 ) ) : MediaA.SampleLinear( AtlasUv( uv, k1 ) );
		return mix( a, b, f );
	}

	// ---- the clouds' shade, camera centred (the sky's own map covers only the island) --------------------------------
	[Kernel( Threads = C * C, Local = 256, Stage = KernelStage.Frame, Count = nameof( CloudCount ) )]
	void BakeClouds( uint id )
	{
		var e = Weather.Read();
		var c = new Vector2Int( (int)(id % C), (int)(id / C) );
		var xz = CloudCenter + (new Vector2( c.x, c.y ) + 0.5f - C * 0.5f) * CloudTexel;
		CloudShade.Store( c, new Vector4( Light.CloudShadowSlow( e, new Vector3( xz.x, 0f, xz.y ) ), 0f, 0f, 0f ) );
	}
	/// <summary>The clouds' shade at a point of the air: the ground point on the same sun ray, read from the map.</summary>
	float CloudAt( Vector3 p )
	{
		var g = new Vector2( p.x, p.z ) - new Vector2( Sun.x, Sun.z ) * (MathF.Max( p.y, 0f ) / MathF.Max( Sun.y, 0.05f ));
		var uv = (g - CloudCenter) / (C * CloudTexel) + 0.5f;
		if ( uv.x < 0f || uv.y < 0f || uv.x > 1f || uv.y > 1f ) return 1f;
		return CloudShade.SampleLinear( uv ).r;
	}

	/// <summary>The mist's extinction (per metre) at an island point d metres from the eye: the boundary layer, wisps
	/// drifting with the wind, faded with distance from the eye.</summary>
	float MistAt( Env e, Vector3 p, float d )
	{
		if ( Mist <= 0f ) return 0f;
		float layer = MathF.Exp( -MathF.Max( p.y, 0f ) / MathF.Max( MistHeight, 0.5f ) );
		// rain haze is a distance effect: the first 20-30 m stay clear in a storm (no screen veil over the boat and pier)
		float reach = MathF.Exp( -d / MathF.Max( MistReach, 1f ) ) * mix( 1f, smoothstep( 20f, 60f, d ), e.RainAmount );
		if ( layer * reach < 0.01f ) return 0f;
		var drift = new Vector3( e.WindDirection.x, 0f, e.WindDirection.y ) * (e.Now * MathF.Max( e.WindStrength, 1f ) * 0.6f);
		var q = (p - drift) * 0.06f;
		float n = Isl.Noise3( q ) * 0.65f + Isl.Noise3( q * 2.3f + 17.1f ) * 0.35f;
		float wisps = 0.25f + 1.5f * smoothstep( 0.2f, 0.8f, n );
		return Mist * layer * reach * wisps;
	}

	// ---- 1. what reaches each froxel: the sun's and the ambient light's visibility, and the mist ------------------------
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = X * Y * Z, Local = 64, Count = nameof( FroxelCount ) )]
	void Fill( uint id )
	{
		int x = (int)(id % X), y = (int)((id / X) % Y), k = (int)(id / (X * Y));
		var uv = new Vector2( (x + 0.5f + Jitter.x) / X, (y + 0.5f + Jitter.y) / Y );
		float d = SliceDistance( k + 0.5f + Jitter.z );
		var w = VolumetricLighting.islandViewEye() + VolumetricLighting.islandViewRay( uv ) * d;
		var p = PlanetSpace.ToLocal( w );
		var e = ScreenRadiance.Calm();
		var xz = new Vector2( p.x, p.z );
		var terrain = Scene.First<Terrain>();
		bool island = MathF.Abs( xz.x ) < Isl.TerrExt && MathF.Abs( xz.y ) < Isl.TerrExt;
		float ground = island && terrain.IsValid() ? MathF.Max( terrain.HeightAt( xz ), 0f ) : 0f;
		var media = new Vector4( 1f, 1f, 0f, 0f );
		// Below the ground or the sea the froxel only ever counts in the slice a surface cuts: keep it neutral there, so
		// surfaces never pick up a dark rim of buried "shadowed air".
		if ( p.y > ground - 0.25f )
		{
			// The sun: the shadow map (whatever casts: props, palms, pier, ship, terrain) and the clouds' shade.
			float v = 0f;
			if ( Sun.y > -0.02f )
			{
				float mesh = VolumetricLighting.islandVolumeSunShadow( w );
				v = (mesh >= 0f ? mesh : 1f) * CloudAt( p );
			}

			// The ambient light: the probes' light around this point over the open sky's (they see crowns, hills, overhangs).
			float a = 1f;
			var gi = Scene.First<TerrainRadiance>();
			if ( p.y < 70f && gi.IsValid() && gi.Covers( xz ) )
			{
				float open = smoothstep( 20f, 60f, p.y - ground );
				if ( open < 1f )
				{
					var pair = gi.IrradianceOverPiPair( p, new Vector3( 0f, 1f, 0f ), new Vector3( 0f, -1f, 0f ) );
					var probe = (pair.Diffuse + pair.Specular) * (0.5f * gi.Strength);
					var sky = (Light.SkyIrradiance( e, new Vector3( 0f, 1f, 0f ) ) + Light.SkyIrradiance( e, new Vector3( 0f, -1f, 0f ) )) * 0.5f;
					// by luminance: the probes see the ground's colour, which the analytic haze already carries (its ground glow)
					float ratio = Math.Clamp( Isl.Luma( probe ) / MathF.Max( Isl.Luma( sky ), 1e-4f ), 0f, 1.25f );
					a = mix( ratio, 1f, open );
				}
			}
			media = new Vector4( v, a, MistAt( e, p, d ), 0f );
		}

		// Reproject the previous frame's grid; its own jitter made it the average over its froxels.
		if ( HistoryOk && Scene.History.Valid )
		{
			var sbox = Isl.ToSbox( w );
			var previousUv = Scene.History.ToPreviousScreen( sbox );
			float pw = SliceCoord( (sbox - Scene.History.PreviousCameraPosition).Length * Isl.Inch ) - 0.5f;
			if ( previousUv.x > 0f && previousUv.y > 0f && previousUv.x < 1f && previousUv.y < 1f && pw > -0.5f && pw < Z - 0.5f )
				media = mix( History( previousUv, pw ), media, TemporalBlend );
		}
		var texel = AtlasTexel( x, y, k );
		if ( Phase == 0 ) MediaA.Store( texel, media ); else MediaB.Store( texel, media );
	}

	// ---- 2. integrate each column front to back --------------------------------------------------------------------
	/// <summary>4 pi x the air's phase function at cosine cs between the view ray and the sun: a Henyey-Greenstein forward
	/// lobe (sea-salt aerosol and droplets) with a weak backscatter lobe.</summary>
	/// <summary>4 pi x the mist's phase function: droplets scatter far forward (g = <see cref="Forward"/>), so looking
	/// towards the sun the lit mist glows and every shadow through it reads as a dark shaft; half isotropic-ish keeps
	/// the side and back views lit.</summary>
	public static float MistPhase4Pi( float cs, float g )
	{
		float forward = (1f - g * g) / MathF.Pow( 1f + g * g - 2f * g * cs, 1.5f );
		return mix( forward, Phase4Pi( cs ), 0.5f );
	}
	public static float Phase4Pi( float cs )
	{
		const float g = 0.6f, b = -0.3f;
		float forward = (1f - g * g) / MathF.Pow( 1f + g * g - 2f * g * cs, 1.5f );
		float back = (1f - b * b) / MathF.Pow( 1f + b * b - 2f * b * cs, 1.5f );
		return mix( forward, back, 0.25f );
	}
	/// <summary>The share of the air's light that comes straight from the sun (or moon) towards a view direction: single
	/// scattering (a Henyey-Greenstein forward lobe with a weak backscatter lobe) against the sky's isotropic in-scatter.
	/// Shadowed air keeps only the rest.</summary>
	public static float SunShare( Env e, Vector3 rd, Vector3 sun )
	{
		float direct = Isl.Luma( Light.SunColor( e ) ) * Phase4Pi( dot( rd, sun ) ) * 0.25f * smoothstep( -0.05f, 0.05f, sun.y );
		var sky = (Light.SkyIrradiance( e, new Vector3( 0f, 1f, 0f ) ) + Light.SkyIrradiance( e, new Vector3( 0f, -1f, 0f ) )) * 0.5f;
		return direct / MathF.Max( direct + Isl.Luma( sky ), 1e-5f );
	}

	[Kernel( Stage = KernelStage.AfterOpaque, Threads = X * Y, Local = 64, Count = nameof( ColumnCount ) )]
	void Integrate( uint id )
	{
		int x = (int)(id % X), y = (int)(id / X);
		var uv = new Vector2( (x + 0.5f) / X, (y + 0.5f) / Y );
		var e = Weather.Read();
		var frame = PlanetSpace.Frame();
		var eye = PlanetSpace.ToLocalIn( frame, VolumetricLighting.islandViewEye() );
		var rd = PlanetSpace.DirectionToLocalIn( frame, eye, VolumetricLighting.islandViewRay( uv ) );
		// The haze exactly as the materials applied it (FogIn: the main camera is the marine origin; Sky captured its eye
		// frame this frame, TerrainRadiance the ground glow under it).
		var marineEye = PlanetSpace.ToLocalIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) );
		var sun = PlanetSpace.DirectionToLocalAt( marineEye, PlanetSpace.RelativeSunDirection(), PlanetSpace.BaseRadius() );
		var sky = Scene.First<Sky>();
		if ( sky.IsValid() && sky.CloudReady && (Isl.FromSbox( Camera.Main.WorldPosition ) - sky.SkyEye).Length < 0.001f )
		{
			marineEye = sky.SkyLocal;
			sun = sky.SkySun;
		}
		var groundGlow = Vector3.Zero;
		var radiance = Scene.First<TerrainRadiance>();
		if ( radiance.IsValid() ) groundGlow = radiance.EyeGlow;
		var light = Light.MarineHazeLight( e, rd, sun, groundGlow );
		float share = SunShare( e, rd, sun );
		// the mist scatters physically: the sun (or moon) through its phase function, the sky and ground around it
		var mistSun = Light.SunColor( e ) * (MistPhase4Pi( dot( rd, sun ), Forward ) * 0.25f * smoothstep( -0.05f, 0.05f, sun.y ));
		var mistSky = (Light.SkyIrradiance( e, new Vector3( 0f, 1f, 0f ) ) + Light.SkyIrradiance( e, new Vector3( 0f, -1f, 0f ) )) * 0.5f + groundGlow * 0.35f;
		float bend = frame.CurvatureRadius > 0f ? Math.Clamp( PlanetSpace.BaseRadius() / frame.CurvatureRadius, 0f, 1f ) : 0f;
		float altitudeBlend = smoothstep( 60f, 220f, eye.y );
		float curvatureBlend = smoothstep( 0f, 0.05f, bend );
		var chroma = new Vector3( 0.85f, 1f, 1.2f );

		var sum = Vector3.Zero;
		float mistT = 1f;
		float d0 = 0f;
		float d1 = Near;
		float ratio = MathF.Pow( Range / Near, 1f / Z );   // slice boundaries by recurrence: no pow per slice
		int phase = Phase;
		for ( int k = 0; k < Z; k++ )
		{
			d1 *= ratio;
			float mid = (d0 + d1) * 0.5f, ds = d1 - d0;
			Vector4 m = phase == 0 ? MediaA.Load( AtlasTexel( x, y, k ) ) : MediaB.Load( AtlasTexel( x, y, k ) );
			var hazeT = Light.MarineTransmittance( e, marineEye.y, rd.y, mid );
			// the light this froxel's air scatters: the ambient share where the probes see it, the sun's share where it's lit
			float lit = (1f - share) * m.y + share * m.x;
			// FogIn hands distant air to the planet's atmosphere when the view bends or climbs: fade the haze's correction with it
			float orbit = MathF.Max( altitudeBlend, curvatureBlend * smoothstep( 450f, 900f, mid ) );
			// the haze: only the light it misses (or gains), the analytic fog already added the rest
			sum += hazeT * chroma * (Light.HazeExtinction( e, marineEye.y + rd.y * mid ) * mistT * (lit - 1f) * (1f - orbit) * ds) * light;
			// the mist: in-scatter over the slice (energy conserving), then its extinction
			float sigma = m.z;
			float through = MathF.Exp( -sigma * ds );
			sum += hazeT * (mistSun * m.x + mistSky * m.y) * (mistT * (1f - through));
			mistT *= through;
			Scatter.Store( AtlasTexel( x, y, k ), new Vector4( sum * Strength, mix( 1f, mistT, Strength ) ) );
			d0 = d1;
		}
	}

	// ---- 3. apply at each pixel's depth ------------------------------------------------------------------------------
	Vector4 ScatterAt( Vector2 uv, float distance )
	{
		// boundary k + 1 is stored in slice k; boundary 0 (Near) carries nothing
		float w = SliceCoord( MathF.Min( distance, Range ) ) - 1f;
		if ( w < 0f )
			return mix( new Vector4( 0f, 0f, 0f, 1f ), Scatter.SampleLinear( AtlasUv( uv, 0 ) ), Math.Clamp( w + 1f, 0f, 1f ) );
		int k0 = Math.Min( (int)floor( w ), Z - 1 );
		int k1 = Math.Min( k0 + 1, Z - 1 );
		Vector4 a = Scatter.SampleLinear( AtlasUv( uv, k0 ) );
		Vector4 b = Scatter.SampleLinear( AtlasUv( uv, k1 ) );
		return mix( a, b, Math.Clamp( w - k0, 0f, 1f ) );
	}

	/// <summary>Lantern light scattered by the air along the eye ray: the closed-form airlight of a point source with the
	/// lamps' 1 / (1 + d^2) falloff, per lamp, in the haze and mist at the lamp, forward-scattered towards the eye.</summary>
	Vector3 LampAirlight( Env e, Vector3 eye, Vector3 rd, float t )
	{
		var col = Vector3.Zero;
		int count = 0;
		foreach ( var lamp in Scene.All<IslandLamp>() )
		{
			if ( count >= 4 ) break;
			count++;
			var to = Isl.FromSbox( lamp.WorldPosition ) - eye;
			float tc = dot( to, rd );
			float h2 = MathF.Max( dot( to, to ) - tc * tc, 0f ) + 1f;
			float h = MathF.Sqrt( h2 );
			float range = MathF.Max( lamp.Range, 0.1f ) * 3f;
			if ( h > range ) continue;
			float along = (MathF.Atan( (t - tc) / h ) - MathF.Atan( -tc / h )) / h;
			var at = eye + to;
			float sigma = Light.HazeExtinction( e, at.y ) + Mist * MathF.Exp( -MathF.Max( at.y, 0f ) / MathF.Max( MistHeight, 0.5f ) ) * MathF.Exp( -to.Length / MathF.Max( MistReach, 1f ) );
			// the halo is brightest looking at the flame: Henyey-Greenstein towards the lamp from the closest point
			float cs = Math.Clamp( tc / MathF.Sqrt( MathF.Max( dot( to, to ), 1e-4f ) ), -1f, 1f );
			const float g = 0.5f;
			float phase = (1f - g * g) / MathF.Pow( 1f + g * g - 2f * g * cs, 1.5f );
			float fade = 1f - smoothstep( range * 0.5f, range, h );
			col += lamp.Tint.Rgb * MathF.Max( lamp.Intensity, 0f ) * (e.Night * sigma * 0.25f * phase * along * fade);
		}
		return col * LampHalo;
	}

	[Draw( After = Stage.Lighting )]
	Color Apply( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		float t = MathF.Min( px.Depth, 1e29f ) * Isl.Inch;
		var air = ScatterAt( px.Uv, t );
		var added = new Vector3( air.x, air.y, air.z );
		var c = px.Color.Rgb * air.w + added;
		var e = Weather.Read();
		if ( e.Night > 0.001f && LampHalo > 0f )
		{
			var eye = PlanetSpace.CameraLocal();
			var rd = PlanetSpace.DirectionToLocal( eye, VolumetricLighting.islandViewRay( px.Uv ) );
			var halo = LampAirlight( e, eye, rd, MathF.Min( t, 400f ) ) * Strength;
			c += halo;
			added += halo;
		}
		if ( Shafts > 0f && e.Night < 0.99f )
		{
			// Radial scattering towards the sun's point on screen: every sample where the eye sees open sky near the sun
			// lights the air along this pixel's ray; anything in front of that sky cuts a dark ray through the glow.
			var sunClip = SunLensInterop.islandSunClip( Isl.FromSbox( Render.CameraPosition ) + Isl.SunDir * 100000f );
			if ( sunClip.w > 0f )
			{
				var sunUv = new Vector2( sunClip.x, sunClip.y ) / sunClip.w * 0.5f + 0.5f;
				float aspect = iResolution.x / iResolution.y;
				if ( sunUv.x > -0.6f && sunUv.x < 1.6f && sunUv.y > -0.6f && sunUv.y < 1.6f )
				{
					const int N = 24;
					var step = (sunUv - px.Uv) / N;
					var uv = px.Uv + step * Isl.Hash12( px.Pixel );
					float lit = 0f, decay = 1f;
					for ( int i = 0; i < N; i++ )
					{
						uv += step;
						var su = clamp( uv, new Vector2( 0.001f ), new Vector2( 0.999f ) );
						float sky = Scene.Color.Depth( su ) > 1e29f ? 1f : 0f;
						var off = (uv - sunUv) * new Vector2( aspect, 1f );
						lit += sky * MathF.Exp( -dot( off, off ) * 9f ) * decay;
						decay *= 0.965f;
					}
					// Stronger looking at the sun, fading with rain (the deck hides it) and towards night. The air scatters in
					// proportion to how much of it lies in front of the surface: a trunk a metre away gets almost none (a
					// constant overlay read as a bright smear following the camera through forests).
					var toSun = (px.Uv - sunUv) * new Vector2( aspect, 1f );
					float facing = MathF.Exp( -dot( toSun, toSun ) * 4f );
					float airInFront = 1f - MathF.Exp( -MathF.Min( t, 4000f ) / 90f );
					var shaft = Light.SunColor( e ) * (lit / N) * facing * airInFront * Shafts * Strength * (1f - e.Night) * (1f - 0.85f * e.RainAmount);
					c += shaft;
					added += shaft;
				}
			}
		}
		if ( Debug == 1 ) c = new Vector3( 0.18f ) + (added - px.Color.Rgb * (1f - air.w)) * 20f;
		if ( Debug == 2 )
		{
			// the froxel just before the pixel's depth: r = sun visibility, g = ambient visibility, b = mist x 100
			int k = Math.Clamp( (int)(SliceCoord( MathF.Min( t * 0.97f, Range ) ) - 0.5f), 0, Z - 1 );
			Vector4 m = Phase == 0 ? MediaA.SampleLinear( AtlasUv( px.Uv, k ) ) : MediaB.SampleLinear( AtlasUv( px.Uv, k ) );
			c = new Vector3( m.x, m.y * 0.5f, m.z * 100f );
		}
		c = Weather.LensOver( max( c, Vector3.Zero ), px.Pixel, px.Uv );
		return new Color( c.x, c.y, c.z, px.Color.a );
	}
}
