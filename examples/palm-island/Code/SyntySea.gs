using static Sandbox.Gpu.Glsl;

/// <summary>The sea's waves: a few travelling sines (the normal for the shading, the height for the waterline), shared with the reflections.</summary>
public static class SeaWaves
{
	public static float Hash( Vector2 p )
	{
		var q = fract( new Vector3( p.x, p.y, p.x ) * 0.1031f );
		q += dot( q, new Vector3( q.y, q.z, q.x ) + 33.33f );
		return fract( (q.x + q.y) * q.z );
	}
	public static float Noise( Vector2 p )
	{
		var i = floor( p );
		var f = fract( p );
		f = f * f * (new Vector2( 3f, 3f ) - 2f * f);
		float a = Hash( i ), b = Hash( i + new Vector2( 1f, 0f ) ), c = Hash( i + new Vector2( 0f, 1f ) ), d = Hash( i + new Vector2( 1f, 1f ) );
		return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
	}
	static Vector2 Slope( Vector2 p, Vector2 d, float wavelength, float amplitude, float speed, float time )
	{
		float k = 6.2831853f / wavelength;
		float phase = k * dot( d, p ) - speed * k * time;
		return d * (amplitude * k * MathF.Cos( phase ));
	}
	static float Wave( Vector2 p, Vector2 d, float wavelength, float amplitude, float speed, float time )
	{
		float k = 6.2831853f / wavelength;
		return amplitude * MathF.Sin( k * dot( d, p ) - speed * k * time );
	}
	/// <summary>The surface normal from four sines; the crest line (0..1) of the largest for the foam.</summary>
	public static Vector3 Normal( Vector2 p, float time, float steep, out float crest )
	{
		var s = Slope( p, new Vector2( 0.82f, 0.57f ), 7.5f, 0.09f * steep, 1.6f, time )
			+ Slope( p, new Vector2( -0.45f, 0.89f ), 4.1f, 0.05f * steep, 1.3f, time )
			+ Slope( p, new Vector2( 0.3f, -0.95f ), 2.3f, 0.025f * steep, 1.1f, time )
			+ Slope( p, new Vector2( -0.9f, -0.44f ), 1.2f, 0.012f * steep, 0.9f, time );
		float k = 6.2831853f / 7.5f;
		crest = 0.5f + 0.5f * MathF.Sin( k * dot( new Vector2( 0.82f, 0.57f ), p ) - 1.6f * k * time );
		return normalize( new Vector3( -s.x, 1f, -s.y ) );
	}
	/// <summary>The surface's height over the level (metres): the same four sines the normal is the slope of.</summary>
	public static float Height( Vector2 p, float time, float steep )
	{
		return Wave( p, new Vector2( 0.82f, 0.57f ), 7.5f, 0.09f * steep, 1.6f, time )
			+ Wave( p, new Vector2( -0.45f, 0.89f ), 4.1f, 0.05f * steep, 1.3f, time )
			+ Wave( p, new Vector2( 0.3f, -0.95f ), 2.3f, 0.025f * steep, 1.1f, time )
			+ Wave( p, new Vector2( -0.9f, -0.44f ), 1.2f, 0.012f * steep, 0.9f, time );
	}
	/// <summary>Sunlight focused by the waves on what lies under the water (0..1), a moving cellular pattern.</summary>
	public static float Caustic( Vector2 p, float time )
	{
		float a = Noise( p * 0.9f + new Vector2( time * 0.21f, time * 0.13f ) );
		float b = Noise( p * 1.7f - new Vector2( time * 0.17f, -time * 0.23f ) );
		float c = Noise( p * 0.5f + new Vector2( -time * 0.07f, time * 0.11f ) );
		float v = 1f - MathF.Abs( a + b - 1f ) - 0.35f * MathF.Abs( c - 0.5f );
		return pow( clamp( v, 0f, 1f ), 4f );
	}
}

/// <summary>
/// The sea, Synty style, as a screen pass after the lamps: on every pixel whose view ray crosses the water level before
/// the surface the screen holds, what lies under the water (the bed, the coral, the fish, a wading ragdoll) shows through
/// turquoise water that absorbs by the distance the ray runs under it, with the sun's caustics playing on it, the waves'
/// Fresnel reflection of the sky and the sun's glitter on the surface, a foam band along the water's edge. Under the
/// water the whole view fogs by distance, the surface shows from below with the sky through it, and the caustics
/// light the bed. Which side a pixel is on is decided at the pixel's own point on the near plane against the waves'
/// height there, so when the eye bobs through the surface the waterline crosses the screen as the waves' own line, with
/// a bright meniscus, not one switch for the whole frame. The reflections pass (SyntyWaterReflections) mirrors the
/// scene in the same surface afterwards.
/// </summary>
[Title( "Synty sea" ), Category( "Synty" ), Icon( "water" ), Order( 93 )]
public sealed class SyntySea : GpuComponent
{
	/// <summary>The water level (metres).</summary>
	[Property] public float Level { get; set; } = 0f;
	/// <summary>A local water surface, such as the estate pool. Bounds are min X/Z, max X/Z in metres.</summary>
	[Property] public bool Bounded { get; set; } = false;
	[Property] public Vector4 Bounds { get; set; } = new Vector4( -1f, -1f, 1f, 1f );
	public bool Contains( Vector2 p ) => !Bounded || (p.x >= Bounds.x && p.y >= Bounds.y && p.x <= Bounds.z && p.y <= Bounds.w);
	[Property] public Color ShallowColor { get; set; } = new Color( 0.1f, 0.68f, 0.7f );
	[Property] public Color DeepColor { get; set; } = new Color( 0.02f, 0.24f, 0.5f );
	/// <summary>Absorption per metre of water, per channel (the red goes first: the turquoise).</summary>
	[Property] public Vector3 Absorb { get; set; } = new Vector3( 0.42f, 0.1f, 0.06f );
	/// <summary>Depth (metres) of the foam band along the water's edge.</summary>
	[Property] public float FoamDepth { get; set; } = 0.3f;
	[Property, Range( 0f, 1f )] public float Waves { get; set; } = 0.35f;
	[Property, Range( 0f, 1f )] public float Reflection { get; set; } = 0.55f;
	[Property, Range( 0f, 2f )] public float Caustics { get; set; } = 0.9f;
	[Property, Range( 0f, .04f )] public float Refraction { get; set; } = .004f;
	/// <summary>Under water: how far the view reaches before the fog closes (metres).</summary>
	[Property, Range( 5f, 120f )] public float Visibility { get; set; } = 28f;
	/// <summary>The waterline's meniscus: the bright rim's width (metres) on the lens (the near plane, 10 cm out).</summary>
	[Property, Range( 0f, 0.01f )] public float Meniscus { get; set; } = 0.0015f;

	/// <summary>The pixel's view ray in world metres (the camera's frame and vertical field of view).</summary>
	public static Vector3 Ray( Vector2 uv, Vector3 fwd, Vector3 right, Vector3 up )
	{
		float tanHalf = MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		float aspect = Scene.Resolution.x / Scene.Resolution.y;
		return (fwd + right * ((uv.x * 2f - 1f) * tanHalf * aspect) + up * ((uv.y * 2f - 1f) * tanHalf)).Normal;
	}

	[Draw( After = Stage.Lighting )]
	Color Water( in ScreenPixel px )
	{
		// the effects panel's switches (F1): the sea, its waterline, its caustics
		var fx = Scene.First<SyntyEffects>();
		bool panel = fx.IsValid();
		if ( panel && fx.SeaOff ) return px.Color;
		bool waterline = !panel || !fx.WaterlineOff;
		float caustics = panel && fx.CausticsOff ? 0f : Caustics;
		var cam = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		if ( Bounded )
		{
			if ( cam.y <= Level + .18f*Waves )
			{
				if ( !Contains( new Vector2( cam.x, cam.z ) ) ) return px.Color;
			}
			else
			{
				if ( rd.y >= -1e-5f ) return px.Color;
				var surface = cam + rd * ((Level - cam.y) / rd.y);
				if ( !Contains( new Vector2( surface.x, surface.z ) ) ) return px.Color;
			}
		}
		float sceneDepth = Scene.Color.Depth( px.Uv );
		float sceneDist = sceneDepth > 1e29f ? 1e4f : sceneDepth * Isl.Inch;
		var scene = px.Color.Rgb;
		float night = PalmNight.Amount();
		var sun = normalize( mix( Isl.DirFromSbox( Render.SunDirection ).Normal, PalmNight.Moon(), night ) );
		var sunColor = mix( Render.SunColor, new Vector3( .16f, .22f, .34f ), night );
		float waterLight = mix( 1f, Bounded ? .13f : .035f, night );
		caustics *= 1f - night;
		float time = Time.Now;
		// the waterline: the side is decided at the lens (the pixel's point on the near plane, 10 cm out) against the
		// wave field's height there, read half a metre ahead along the pixel's own direction so the line across the
		// screen is the waves' own (the swell lifts it, the short waves bend it) and not one height for the frame
		float nearDist = 0.1f;
		var o = cam + rd * nearDist;
		var q = o + new Vector3( rd.x, 0f, rd.z ) * 0.5f;
		float overLine = waterline ? o.y - (Level + SeaWaves.Height( new Vector2( q.x, q.z ), time, Waves )) : cam.y - Level;
		// just under the line the water at the lens refracts: the view bends down and wobbles, fading over 2 cm
		if ( waterline && overLine < 0f && overLine > -0.02f )
		{
			float bend = 1f + overLine / 0.02f;   // 1 at the line, 0 at 2 cm under
			bend *= bend;
			var uv2 = px.Uv + new Vector2( 0.003f * bend * MathF.Sin( px.Uv.x * 37f + time * 2.7f ), -0.022f * bend );
			uv2 = clamp( uv2, new Vector2( 0.001f, 0.001f ), new Vector2( 0.999f, 0.999f ) );
			scene = Scene.Color.Sample( uv2 ).Rgb;
			sceneDepth = Scene.Color.Depth( uv2 );
			sceneDist = sceneDepth > 1e29f ? 1e4f : sceneDepth * Isl.Inch;
		}
		float sceneRun = MathF.Max( sceneDist - nearDist, 0f );
		var c = scene;
		if ( overLine > 0f )
		{
			float t = rd.y < -1e-5f ? MathF.Max( (Level - o.y) / rd.y, 0f ) : 1e5f;
			if ( t < sceneRun )
			{
				var p = o + rd * t;
				var xz = new Vector2( p.x, p.z );
				float through = sceneRun - t;              // the ray's run under the water to what it meets
				float depth = through * -rd.y;             // the water's depth under the surface point, for the edge
				float far = smoothstep( 25f, 300f, t );
				float crest;
				var n = SeaWaves.Normal( xz, time, Waves * (1f - 0.85f * far), out crest );
				// what lies under: lit by the caustics where the sun reaches the surface, absorbed by the run
				var under = scene;
				// Small wave-normal displacement of the submerged scene. Reject
				// samples above the surface so coping and floaters never smear into it.
				var uvR = clamp( px.Uv + new Vector2( n.x, n.z ) * Refraction * min( through, 3f ), new Vector2( .001f ), new Vector2( .999f ) );
				var refracted = Isl.FromSbox( Scene.Color.WorldPosition( uvR ) );
				if ( Scene.Color.Depth( uvR ) < 1e29f && refracted.y < Level-.02f && Contains( new Vector2( refracted.x, refracted.z ) ) )
					under = Scene.Color.Sample( uvR ).Rgb;
				if ( sceneDepth < 1e29f )
				{
					var bed = o + rd * sceneRun;
					float sunUp = MathF.Max( sun.y, 0f );
					under *= 1f + caustics * sunUp * SeaWaves.Caustic( new Vector2( bed.x, bed.z ), time ) * MathF.Exp( -depth * 0.25f );
				}
				var trans = new Vector3( MathF.Exp( -Absorb.x * through ), MathF.Exp( -Absorb.y * through ), MathF.Exp( -Absorb.z * through ) );
				var body = mix( ShallowColor.Rgb, DeepColor.Rgb, 1f - MathF.Exp( -depth * 0.4f ) ) * (0.55f + 0.45f * MathF.Max( sun.y, 0f )) * waterLight;
				var water = under * trans + body * (new Vector3( 1f, 1f, 1f ) - trans);
				// foam: a band along the water's edge, its edge wandering with the waves, crest foam near the shore
				float edge = 1f - smoothstep( 0f, FoamDepth, depth + 0.12f * (SeaWaves.Noise( xz * 1.7f + new Vector2( time * 0.4f, 0f ) ) - 0.5f) );
				float lace = smoothstep( 0.48f, 0.56f, SeaWaves.Noise( xz * 3.1f - new Vector2( 0f, time * 0.6f ) ) + 0.25f * SeaWaves.Noise( xz * 9f + new Vector2( time * 0.3f, 0f ) ) - 0.12f );
				float crestFoam = smoothstep( 0.86f, 0.97f, crest ) * (1f - smoothstep( 0.3f, 3.5f, depth )) * lace;
				float line = 0.8f * (1f - smoothstep( 0f, 0.06f, MathF.Abs( depth - 0.04f - 0.04f * SeaWaves.Noise( xz * 2.3f + new Vector2( 0f, time * 0.5f ) ) ) ));
				// the jet ski's wake: foam where its stern has been (the trails map), churned by the lace
				var trails = Scene.First<SyntyTrails>();
				float wake = trails.IsValid() ? trails.WakeAt( xz ) * (0.6f + 0.4f * lace) : 0f;
				float foam = Bounded ? 0f : clamp( edge * (0.35f + 0.65f * lace) + crestFoam + line + wake, 0f, 1f ) * (1f - far);
				var foamLit = new Vector3( 0.96f, 0.97f, 0.97f ) * (0.35f + 0.65f * MathF.Max( dot( n, sun ), 0f )) * (0.4f + 0.6f * MathF.Max( sun.y, 0f ));
				water = mix( water, foamLit * waterLight, foam );
				// the surface: the sky by Fresnel, the sun's glitter
				float cosi = clamp( dot( n, -rd ), 0.001f, 1f );
				float fres = (0.02f + 0.98f * pow( 1f - cosi, 5f )) * Reflection * (1f - foam);
				var rr = reflect( rd, n );
				rr.y = MathF.Abs( rr.y ) + 0.02f;
				var sky = PalmNight.Sky( rr.Normal );
				var hv = (sun - rd).Normal;
				float glitter = pow( MathF.Max( dot( n, hv ), 0f ), mix( 260f, 60f, far ) ) * mix( 0.9f, 0.25f, far ) * (1f - foam);
				c = mix( water, sky, fres ) + sunColor * glitter * 0.35f;
			}
		}
		else
		{
			// under the water: the run under it (to the scene, or to the surface above), the fog by that run
			float exit = rd.y > 1e-5f ? MathF.Max( (Level - o.y) / rd.y, 0f ) : 1e5f;
			float run = MathF.Min( sceneRun, exit );
			var under = scene;
			if ( sceneDepth < 1e29f && sceneRun < exit )
			{
				var bed = o + rd * sceneRun;
				float below = MathF.Max( Level - bed.y, 0f );
				under *= 1f + caustics * MathF.Max( sun.y, 0f ) * SeaWaves.Caustic( new Vector2( bed.x, bed.z ), time ) * MathF.Exp( -below * 0.12f );
			}
			else if ( exit < sceneRun )
			{
				// the surface from below: the sky and the world above through it, darker past the critical angle
				var pu = o + rd * exit;
				float crest;
				var nu = SeaWaves.Normal( new Vector2( pu.x, pu.z ), time, Waves, out crest );
				float cosi = clamp( dot( nu, rd ), 0f, 1f );
				float tir = 1f - smoothstep( 0.25f, 0.45f, cosi );   // total internal reflection beyond ~68 degrees
				under = mix( scene * (0.4f + 0.6f * cosi) + sunColor * 0.08f * pow( MathF.Max( dot( nu, (sun - rd).Normal ), 0f ), 80f ), DeepColor.Rgb * (0.8f * waterLight), tir );
			}
			// the fog: a third left at Visibility; the absorption under water a third of the surface's (clear tropical water)
			float k = 1.1f / MathF.Max( Visibility, 1f );
			var trans = new Vector3( MathF.Exp( -(Absorb.x * 0.3f + k) * run ), MathF.Exp( -(Absorb.y * 0.3f + k) * run ), MathF.Exp( -(Absorb.z * 0.3f + k) * run ) );
			float deepness = clamp( (Level - o.y) / 12f, 0f, 1f );
			var fog = mix( ShallowColor.Rgb * 0.5f, DeepColor.Rgb * 0.6f, deepness ) * (0.4f + 0.6f * MathF.Max( sun.y, 0f )) * waterLight;
			c = under * trans + fog * (new Vector3( 1f, 1f, 1f ) - trans);
		}
		// the meniscus: a soft bright rim where the surface meets the lens (the sky and the sun caught in the curve of
		// the water), a dark rim just under it (the water's thickness there), a thin film of water above it
		if ( !waterline ) return new Color( c.x, c.y, c.z, px.Color.a );
		float w = MathF.Max( Meniscus, 1e-4f );
		float light = (0.35f + 0.65f * MathF.Max( sun.y, 0f )) * waterLight;
		float rim = MathF.Exp( -(overLine * overLine) / (w * w) );
		float dark = MathF.Exp( -((overLine + 2.2f * w) * (overLine + 2.2f * w)) / (1.5f * w * w) );
		float film = overLine > 0f ? MathF.Exp( -overLine / (4f * w) ) : 0f;
		c *= 1f - 0.3f * dark;
		c = mix( c, c * new Vector3( 0.86f, 0.95f, 1f ) + new Vector3( 0.03f, 0.05f, 0.06f ) * light, film * 0.6f );
		c += new Vector3( 0.75f, 0.85f, 0.95f ) * (rim * 0.45f * light);
		return new Color( c.x, c.y, c.z, px.Color.a );
	}
}
