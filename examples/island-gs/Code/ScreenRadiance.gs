using static Sandbox.Gpu.Glsl;

/// <summary>
/// Screen-space radiance probes (global-illumination plan, phase 2): the near-field detail the world probes cannot hold.
///
/// One probe per 16 x 16 pixel tile sits on the visible surface (G-buffer depth + normal), at a pixel jittered inside its
/// tile every frame. Each frame it shoots 64 stratified, uniformly distributed hemisphere rays. A ray is resolved in the
/// cheapest place that knows the answer: first a short screen-space march against the depth buffer (it sees everything on
/// screen, deformed or procedural, and returns the lit opaque colour of a surface that faces the ray), then the hardware
/// ray scene for the rest of the near field (props, pier, boat). A ray that meets nothing is exactly what the world
/// probes (TerrainRadiance) already gave the material, so it contributes nothing.
///
/// Each ray stores only what the materials' ambient missed: hit radiance minus the world probes' radiance in that
/// direction. Negative is occlusion (sand under the boat and the pier), positive is contact bounce (sunlit sand onto
/// palms and hulls). Those differences are integrated to L1 SH, resolved per half-resolution pixel with plane and normal
/// weights (a pixel no probe agrees with gets no correction), accumulated over frames with velocity reprojection and
/// depth-checked history, and applied by a screen pass with a depth- and normal-aware upsample:
/// colour += albedo x max(delta irradiance / pi, -ambient). Lumen's short-range AO and contact bounce, without a single
/// instruction in material shaders.
/// </summary>
[Title( "Screen Radiance" ), Category( "Island" ), Icon( "blur_on" ), Order( 107 ), RenderOrder( 95 )]
public sealed class ScreenRadiance : GpuComponent
{
	const int Tile = 16;
	const int MaxTilesX = 160, MaxTilesY = 90;   // up to 2560 x 1440
	const int Oct = 8;                           // 8 x 8 rays per probe
	const int HalfW = 1280, HalfH = 720;

	[Property] public bool Active { get; set; } = true;
	[Property, Range( 0f, 2f )] public float Strength { get; set; } = 1f;
	/// <summary>Screen-space march length (metres) before handing the ray to the ray scene.</summary>
	[Property] public float ScreenTraceDistance { get; set; } = 4f;
	/// <summary>Hardware ray length (metres): beyond it the world probes hold the light.</summary>
	[Property] public float NearFieldDistance { get; set; } = 12f;
	/// <summary>March the depth buffer before the ray scene (off: ray scene only, for comparison).</summary>
	[Property] public bool ScreenTrace { get; set; } = true;
	[Property, Range( 0.02f, 1f )] public float TemporalBlend { get; set; } = 0.08f;
	/// <summary>Camera distance (metres) over which the correction fades out: far away a tile covers many metres and the
	/// world probes hold the light.</summary>
	[Property] public float FadeStart { get; set; } = 60f;
	[Property] public float FadeEnd { get; set; } = 140f;
	/// <summary>Debug views: 1 missed irradiance / pi on grey (blue-grey = occlusion, warm = bounce), 2 screen irradiance,
	/// 3 world-probe irradiance (Gi.Ambient), 4 each ray's outcome in its probe's 8 x 8 grid (green screen hit, magenta
	/// ray-scene hit, brown ground left to the world probes, orange seen from behind, near-black miss), 5 history length,
	/// 6 the colour correction x 4 on grey, 9 camera rays through the ray scene (magenta = hit), 10 each ray's missed light
	/// (red more, blue less), 12 the G-buffer albedo.</summary>
	[Property] public int Debug { get; set; }
	/// <summary>Albedo for ray-scene hits off screen on untextured (white) scene materials: island props texture
	/// themselves in their own shaders, which rays cannot run.</summary>
	[Property] public Vector3 HiddenAlbedo { get; set; } = new Vector3( 0.3f, 0.26f, 0.22f );

	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture ProbeRadiance { get; set; } = "image:sp-radiance:1280x720";
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture ProbePosition { get; set; } = "image:sp-position:160x90";
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture ProbeNormal { get; set; } = "image:sp-normal:160x90";
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture ProbeShR { get; set; } = "image:sp-sh-r:160x90";
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture ProbeShG { get; set; } = "image:sp-sh-g:160x90";
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture ProbeShB { get; set; } = "image:sp-sh-b:160x90";
	/// <summary>Resolved correction irradiance / pi (rgb) and history length (a, 0 = no surface), ping-ponged.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ResolvedA { get; set; } = "image:sp-gi-a:1280x720";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ResolvedB { get; set; } = "image:sp-gi-b:1280x720";

	[Local] public int TilesX;
	[Local] public int TilesY;
	[Local] public int ProbeCount;
	[Local] public int RayCount;
	[Local] public int HalfCount;
	[Local] public int HalfX;
	[Local] public int HalfY;
	[Local] public int Frame;
	[Local] public int Phase;   // which resolved image is current
	/// <summary>Diagnostics (--dump-components): the half-resolution pixel ProbeAt's resolve: this frame's missed
	/// irradiance / pi, the accumulated one, the world probes' ambient and the albedo there.</summary>
	[Property] public Vector2 ProbeAt { get; set; } = new Vector2( -1f, -1f );
	public Vector3 DbgCurrent;
	public Vector3 DbgResult;
	public Vector3 DbgBaseline;
	public Vector3 DbgAlbedo;

	protected override void OnUpdate()
	{
		ProbeCount = 0; RayCount = 0; HalfCount = 0;
		if ( !Active || !(Terrain.CameraOnTile() || ChartMesh.CameraNear()) ) return;
		TilesX = Math.Min( ((int)iResolution.x + Tile - 1) / Tile, MaxTilesX );
		TilesY = Math.Min( ((int)iResolution.y + Tile - 1) / Tile, MaxTilesY );
		HalfX = Math.Min( ((int)iResolution.x + 1) / 2, HalfW );
		HalfY = Math.Min( ((int)iResolution.y + 1) / 2, HalfH );
		ProbeCount = TilesX * TilesY;
		RayCount = ProbeCount * Oct * Oct;
		HalfCount = HalfX * HalfY;
		Frame++;
		Phase = 1 - Phase;
	}

	// ---- geometry helpers (island metres; the planet chart, like every island system) -----------------------------
	public static Vector3 ChartPoint( Vector3 sboxWorld ) => PlanetSpace.ToLocal( Isl.FromSbox( sboxWorld ) );
	public static Vector3 ChartDirection( Vector3 chart, Vector3 sboxDirection ) => PlanetSpace.DirectionToLocal( chart, Isl.DirFromSbox( sboxDirection ) ).Normal;
	public static Vector3 WorldPoint( Vector3 chart ) => Isl.ToSbox( PlanetSpace.ToWorld( chart ) );
	public static Vector3 WorldDirection( Vector3 chart, Vector3 d ) => Isl.DirToSbox( PlanetSpace.DirectionToWorld( chart, d ) );

	/// <summary>Equal-area hemisphere around +Z: cell (u, v) in [0,1)^2 to a direction (cos theta = u, phi = 2 pi v), so
	/// every one of the 8 x 8 strata covers the same solid angle (2 pi / 64).</summary>
	static Vector3 HemisphereDirection( Vector2 cell )
	{
		float z = cell.x;
		float r = MathF.Sqrt( MathF.Max( 1f - z * z, 0f ) );
		float phi = 6.2831853f * cell.y;
		return new Vector3( r * MathF.Cos( phi ), r * MathF.Sin( phi ), z );
	}
	static Vector3 ToBasis( Vector3 d, Vector3 n )
	{
		var t = (MathF.Abs( n.y ) < 0.9f ? cross( n, new Vector3( 0f, 1f, 0f ) ) : cross( n, new Vector3( 1f, 0f, 0f ) )).Normal;
		var b = cross( n, t );
		return t * d.x + b * d.y + n * d.z;
	}
	Vector3 RayDirection( int probe, int texel, Vector3 normal )
	{
		var jitter = Isl.Hash22( new Vector2( probe * 1.37f + texel * 0.11f, Frame * 0.618f + 3.1f ) );
		var cell = (new Vector2( texel % Oct, texel / Oct ) + jitter) / Oct;
		return ToBasis( HemisphereDirection( cell ), normal );
	}
	Vector2Int ProbeCell( int probe ) => new Vector2Int( probe % TilesX, probe / TilesX );
	/// <summary>The resolved images hold HalfX x HalfY texels in their lower-left corner: screen uv to their uv.</summary>
	public Vector2 HalfUv( Vector2 uv ) => uv * new Vector2( HalfX, HalfY ) / new Vector2( HalfW, HalfH );
	/// <summary>Half-resolution texel h stands for full-resolution pixel 2h: the uv of that pixel's centre.</summary>
	static Vector2 HalfTexelUv( Vector2Int h ) => (new Vector2( h.x, h.y ) * 2f + 0.5f) / Scene.Resolution;

	/// <summary>The weather without lightning. Flashes are far shorter than the probes' history and materials already add
	/// them (Gi.Ambient): leaving them out of both the probes and the baseline keeps the correction from cancelling them.</summary>
	public static Env Calm()
	{
		var e = Weather.Read();
		e.Lightning = 0f;
		return e;
	}

	/// <summary>The G-buffer normal at a chart point, turned towards the camera (two-sided leaves and planks seen from
	/// behind store the normal of their front).</summary>
	static Vector3 FacingNormal( Vector3 chart, Vector3 sboxNormal )
	{
		var n = ChartDirection( chart, sboxNormal );
		return dot( n, ChartPoint( Render.CameraPosition ) - chart ) < 0f ? -n : n;
	}

	/// <summary>A surface whose ambient comes from Gi.Ambient: lit, not the sky, not the sea floor under the water and not
	/// the water surface (the ocean shades itself: reflections, refraction and the tide's own light).</summary>
	static bool Surface( Vector2 uv )
	{
		Color albedo = Scene.Albedo.Sample( uv );
		if ( albedo.a < 0.5f || Scene.Color.Depth( uv ) > 1e29f || albedo.Rgb == Vector3.Zero ) return false;
		var chart = ChartPoint( Scene.Color.WorldPosition( uv ) );
		return !Water( chart, ChartDirection( chart, Scene.Normal.Sample( uv ) ) );
	}

	static bool Water( Vector3 chart, Vector3 n )
	{
		if ( chart.y < -0.1f ) return true;
		var terrain = Scene.First<Terrain>();
		float ground = terrain.IsValid() ? terrain.HeightAt( new Vector2( chart.x, chart.z ) ) : 0f;
		return ground < -0.05f && chart.y < 0.6f && MathF.Abs( n.y ) > 0.6f;
	}

	// ---- 1. place probes on the visible surface --------------------------------------------------------------------
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = MaxTilesX * MaxTilesY, Local = 64, Count = nameof( ProbeCount ) )]
	void PlaceProbes( uint id )
	{
		var cell = ProbeCell( (int)id );
		// A different pixel of the tile every frame (history blends them), the tile centre if that one shows no surface.
		var jitter = floor( (Isl.Hash22( new Vector2( cell.x + Frame * 0.7548f, cell.y + Frame * 0.5698f ) ) - 0.5f) * 12f );
		var pixel = new Vector2( cell.x * Tile + Tile / 2, cell.y * Tile + Tile / 2 ) + jitter;
		pixel = min( pixel, Scene.Resolution - 1f );
		var uv = (pixel + 0.5f) / Scene.Resolution;
		if ( !Surface( uv ) )
		{
			pixel = min( new Vector2( cell.x * Tile + Tile / 2, cell.y * Tile + Tile / 2 ), Scene.Resolution - 1f );
			uv = (pixel + 0.5f) / Scene.Resolution;
		}
		var chart = ChartPoint( Scene.Color.WorldPosition( uv ) );
		// Under the sea surface the water shades the floor: no probe there.
		float valid = Surface( uv ) ? 1f : 0f;
		var normal = valid > 0f ? FacingNormal( chart, Scene.Normal.Sample( uv ) ) : new Vector3( 0f, 1f, 0f );
		ProbePosition.Store( cell, new Vector4( chart, valid ) );
		ProbeNormal.Store( cell, new Vector4( normal, pixel.x + pixel.y * 4096f ) );
	}

	// ---- 2. trace: screen march, ray scene; store what the world probes missed -------------------------------------
	/// <summary>Light leaving a ray-scene hit (diffuse), in chart space.</summary>
	public static Vector3 ShadeHit( Env e, SceneHit hit, Vector3 hiddenAlbedo )
	{
		var surface = Scene.HitSurface( hit );
		var chart = ChartPoint( hit.Position );
		var n = ChartDirection( chart, surface.Normal );
		var sun = Light.SunDirection( chart );
		float NoL = MathF.Max( dot( n, sun ), 0f );
		float lit = 0f;
		if ( NoL > 0f )
			lit = Scene.Occluded( WorldPoint( chart + n * 0.05f ), WorldDirection( chart, sun ), 200f / Isl.Inch ) ? 0f : Light.CloudShadow( e, chart );
		// Island materials texture themselves over a white scene material: an untextured white hit takes a typical albedo.
		var albedo = min( surface.Albedo.x, min( surface.Albedo.y, surface.Albedo.z ) ) > 0.99f ? hiddenAlbedo : surface.Albedo;
		// The lights materials add themselves: lamps, ship lights and fireballs, and the bioluminescent tide.
		var lamps = Light.LampSurface( e, chart, n, n, albedo, 1f, 0.04f ) + albedo * Light.TideIrradiance( e, chart, n );
		return albedo * (Light.SunColor( e ) * NoL * lit + Gi.Ambient( e, chart, n )) + lamps + surface.Emissive;
	}

	/// <summary>The ground and the sea. A probe on the ground leaves ground hits to the world probes, which trace the
	/// heightfield themselves (grazing rays over sand ripples would only add the L1 probes' horizon error); a probe on a
	/// prop takes them, so the sand's real light (shadows of props included) bounces onto it.</summary>
	static bool Ground( Vector3 chart )
	{
		var terrain = Scene.First<Terrain>();
		float ground = terrain.IsValid() ? MathF.Max( terrain.HeightAt( new Vector2( chart.x, chart.z ) ), 0f ) : 0f;
		return chart.y < ground + 0.3f;
	}

	/// <summary>The world probes' radiance from direction d at a chart point: what the material's ambient already holds.</summary>
	static Vector3 WorldRadiance( Env e, Vector3 origin, Vector3 d )
	{
		var world = Scene.First<TerrainRadiance>();
		if ( world.IsValid() && world.Covers( new Vector2( origin.x, origin.z ) ) ) return world.RadianceAt( origin, d ) * world.Strength;
		var sky = Gi.ThroughClouds( e, origin, d, Light.SkyEnvironmentAt( e, origin, d ) );
		// Beyond the tile the world radiance cache is what the material's ambient holds (a courtyard's bounce, a street's shade).
		var cache = Scene.First<WorldRadiance>();
		return cache.IsValid() ? cache.RadianceOver( e, origin, d, sky ) : sky;
	}

	[Kernel( Stage = KernelStage.AfterOpaque, Threads = MaxTilesX * MaxTilesY * Oct * Oct, Local = 64, Count = nameof( RayCount ) )]
	void TraceProbes( uint id )
	{
		int probe = (int)(id / (Oct * Oct)), texel = (int)(id % (Oct * Oct));
		var cell = ProbeCell( probe );
		var target = new Vector2Int( cell.x * Oct + texel % Oct, cell.y * Oct + texel / Oct );
		Vector4 position = ProbePosition.Load( cell );
		if ( position.w < 0.5f ) { ProbeRadiance.Store( target, Vector4.Zero ); return; }
		var e = Calm();
		var origin = new Vector3( position.x, position.y, position.z );
		Vector4 normal4 = ProbeNormal.Load( cell );
		var normal = new Vector3( normal4.x, normal4.y, normal4.z );
		var d = RayDirection( probe, texel, normal );
		var eye = ChartPoint( Render.CameraPosition );
		float probeDistance = (origin - eye).Length;
		// Off the surface by about a pixel's footprint, so the march does not find the probe's own pixel.
		origin += normal * (0.03f + probeDistance * 0.0015f);
		var dWorld = WorldDirection( origin, d );
		bool onGround = Ground( origin );
		var radiance = Vector3.Zero;
		float kind = 0f;
		// Screen-space march: a hit is a lit surface just behind the depth buffer that faces the ray; its lit opaque colour
		// is the radiance (multi-bounce, everything visible). A surface seen from its back side (the sunlit face of a hull
		// over the sand under it) is not what the ray meets: hand it to the ray scene.
		float t = 0.08f;
		bool blocked = false;
		for ( int s = 0; s < 12 && t < ScreenTraceDistance && ScreenTrace; s++ )
		{
			var q = origin + d * t;
			var uv = Render.WorldToScreen( WorldPoint( q ) );
			if ( uv.x < 0f || uv.y < 0f || uv.x > 1f || uv.y > 1f ) break;
			float sceneDistance = Scene.Color.Depth( uv ) * Isl.Inch;
			float rayDistance = (q - eye).Length;
			float thickness = 0.1f + rayDistance * 0.01f;
			if ( rayDistance > sceneDistance + 0.02f && rayDistance < sceneDistance + thickness )
			{
				if ( onGround && Ground( q ) ) kind = 3f;
				else if ( Scene.Albedo.Sample( uv ).a > 0.5f && dot( Scene.Normal.Sample( uv ), dWorld ) < 0.05f )
				{
					radiance = Scene.Color.Sample( uv ).Rgb;
					kind = 1f;
				}
				else blocked = true;
				break;
			}
			t *= 1.45f;
		}
		// Near field through the hardware ray scene (props, pier, boat) when available.
		if ( kind == 0f && Scene.RayTracing )
		{
			SceneHit hit = Scene.Trace( WorldPoint( origin ), dWorld, NearFieldDistance / Isl.Inch );
			if ( hit.Hit && hit.Distance * Isl.Inch > 0.02f )
			{
				if ( onGround && Ground( ChartPoint( hit.Position ) ) ) kind = 3f;
				else
				{
					// A hit the camera sees too: its lit colour on screen (textures, every light). Else shade it here.
					var hitUv = Render.WorldToScreen( hit.Position );
					float hitDistance = (ChartPoint( hit.Position ) - eye).Length;
					bool seen = hitUv.x > 0f && hitUv.y > 0f && hitUv.x < 1f && hitUv.y < 1f
						&& MathF.Abs( Scene.Color.Depth( hitUv ) * Isl.Inch - hitDistance ) < 0.05f + hitDistance * 0.01f
						&& dot( Scene.Normal.Sample( hitUv ), hit.Normal ) > 0.5f;   // the side the ray met (not a plank's sunlit top over its underside)
					radiance = seen ? Scene.Color.Sample( hitUv ).Rgb : ShadeHit( e, hit, HiddenAlbedo );
					kind = 2f;
				}
			}
		}
		var delta = Vector3.Zero;
		if ( kind == 1f || kind == 2f )
		{
			delta = min( radiance, new Vector3( 40f ) ) - WorldRadiance( e, origin, d );
			if ( !(dot( delta, delta ) < 1e6f) ) delta = Vector3.Zero;   // NaN or runaway
		}
		ProbeRadiance.Store( target, new Vector4( delta, kind + (blocked ? 4f : 0f) ) );
	}

	// ---- 3. integrate each probe's missed light to L1 SH -----------------------------------------------------------
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = MaxTilesX * MaxTilesY, Local = 64, Count = nameof( ProbeCount ) )]
	void IntegrateProbes( uint id )
	{
		int probe = (int)id;
		var cell = ProbeCell( probe );
		Vector4 normal4 = ProbeNormal.Load( cell );
		var normal = new Vector3( normal4.x, normal4.y, normal4.z );
		var c0 = Vector3.Zero; var cx = Vector3.Zero; var cy = Vector3.Zero; var cz = Vector3.Zero;
		for ( int texel = 0; texel < Oct * Oct; texel++ )
		{
			Vector4 sample = ProbeRadiance.Load( new Vector2Int( cell.x * Oct + texel % Oct, cell.y * Oct + texel / Oct ) );
			var L = new Vector3( sample.x, sample.y, sample.z );
			var d = RayDirection( probe, texel, normal );
			c0 += L; cx += L * d.x; cy += L * d.y; cz += L * d.z;
		}
		// Equal-area hemisphere strata: weight 2 pi / N each. The lower hemisphere missed nothing.
		float w0 = 0.282095f * 6.2831853f / (Oct * Oct), w1 = 0.488603f * 6.2831853f / (Oct * Oct);
		c0 *= w0; cx *= w1; cy *= w1; cz *= w1;
		ProbeShR.Store( cell, new Vector4( c0.x, cx.x, cy.x, cz.x ) );
		ProbeShG.Store( cell, new Vector4( c0.y, cx.y, cy.y, cz.y ) );
		ProbeShB.Store( cell, new Vector4( c0.z, cx.z, cy.z, cz.z ) );
	}

	// ---- 4. resolve per half-resolution pixel, with history --------------------------------------------------------
	/// <summary>Irradiance / pi of L1 SH radiance for normal n (signed: the SH hold differences).</summary>
	static Vector3 ShIrradianceOverPi( Vector4 r, Vector4 g, Vector4 b, Vector3 n )
	{
		var basis = new Vector4( 0.282095f, 0.325735f * n.x, 0.325735f * n.y, 0.325735f * n.z );
		return new Vector3( dot( r, basis ), dot( g, basis ), dot( b, basis ) );
	}

	[Kernel( Stage = KernelStage.AfterOpaque, Threads = HalfW * HalfH, Local = 64, Count = nameof( HalfCount ) )]
	void Resolve( uint id )
	{
		var half = new Vector2Int( (int)(id % (uint)HalfX), (int)(id / (uint)HalfX) );
		var uv = HalfTexelUv( half );
		if ( !Surface( uv ) )
		{
			if ( Phase == 0 ) ResolvedA.Store( half, Vector4.Zero ); else ResolvedB.Store( half, Vector4.Zero );
			return;
		}
		var world = Scene.Color.WorldPosition( uv );
		var p = ChartPoint( world );
		var n = FacingNormal( p, Scene.Normal.Sample( uv ) );
		float distance = (p - ChartPoint( Render.CameraPosition )).Length;
		// The four probes around this pixel, weighted by screen distance to the probe's pixel, distance to its plane and
		// normal agreement. A fixed "no correction" weight means a pixel no probe agrees with keeps the world probes' light.
		var pixel = new Vector2( half.x, half.y ) * 2f + 0.5f;
		var baseCell = floor( pixel / Tile - 0.5f );
		var sum = Vector3.Zero;
		float weight = 0.02f;
		float planeScale = 0.04f + 0.012f * distance;
		for ( int k = 0; k < 4; k++ )
		{
			var c = new Vector2Int( Math.Clamp( (int)baseCell.x + (k & 1), 0, TilesX - 1 ), Math.Clamp( (int)baseCell.y + (k >> 1), 0, TilesY - 1 ) );
			Vector4 position = ProbePosition.Load( c );
			if ( position.w < 0.5f ) continue;
			Vector4 pn = ProbeNormal.Load( c );
			var probeNormal = new Vector3( pn.x, pn.y, pn.z );
			var probePixel = new Vector2( pn.w % 4096f, floor( pn.w / 4096f ) ) + 0.5f;
			var gap = (probePixel - pixel) / Tile;
			float spatial = MathF.Exp( -dot( gap, gap ) * 1.5f );
			float plane = MathF.Abs( dot( n, new Vector3( position.x, position.y, position.z ) - p ) );
			float facing = MathF.Max( dot( n, probeNormal ), 0f );
			facing *= facing; facing *= facing;
			float w = spatial * MathF.Exp( -plane / planeScale ) * facing;
			sum += ShIrradianceOverPi( ProbeShR.Load( c ), ProbeShG.Load( c ), ProbeShB.Load( c ), n ) * w;
			weight += w;
		}
		// Never take away more than the world probes gave (the material's whole ambient); clamped here, at half
		// resolution, so the full-resolution apply is a plain filtered fetch.
		var baseline = Gi.Ambient( Calm(), p, n );
		var current = max( sum / weight, -baseline );
		// Temporal accumulation: reproject with velocity, accept history where the previous depth agrees.
		float confidence = 1f;
		var result = current;
		if ( Scene.History.Valid )
		{
			var previousUv = Scene.Velocity.PreviousUv( uv );
			if ( previousUv.x > 0f && previousUv.y > 0f && previousUv.x < 1f && previousUv.y < 1f )
			{
				float expected = (world - Scene.History.PreviousCameraPosition).Length;
				float previous = Scene.PreviousDepth.Sample( previousUv );
				if ( MathF.Abs( previous - expected ) < expected * 0.02f + 2f )
				{
					Vector4 history = Phase == 0 ? ResolvedB.SampleLinear( HalfUv( previousUv ) ) : ResolvedA.SampleLinear( HalfUv( previousUv ) );
					if ( history.w >= 0.99f )
					{
						confidence = MathF.Min( history.w + 1f, 1f / TemporalBlend );
						result = mix( new Vector3( history.x, history.y, history.z ), current, 1f / confidence );
					}
				}
			}
		}
		result = max( result, -baseline );
		if ( half.x == (int)ProbeAt.x && half.y == (int)ProbeAt.y )
		{
			DbgCurrent = current; DbgResult = result; DbgBaseline = baseline; DbgAlbedo = Scene.Albedo.Sample( uv ).Rgb;
		}
		var stored = new Vector4( result, confidence );
		if ( Phase == 0 ) ResolvedA.Store( half, stored ); else ResolvedB.Store( half, stored );
	}

	// ---- 5. apply: add what the materials' ambient missed ----------------------------------------------------------
	[Draw( After = Stage.Lighting )]
	Color Apply( in ScreenPixel px )
	{
		if ( !Active || !(Terrain.CameraOnTile() || ChartMesh.CameraNear()) || Strength <= 0f ) return px.Color;
		Color albedo = Scene.Albedo.Sample( px.Uv );
		if ( albedo.a < 0.5f || px.Depth > 1e29f || albedo.Rgb == Vector3.Zero ) return px.Color;
		var normalWorld = Scene.Normal.Sample( px.Uv );
		// Joint bilateral upsample: the four half-resolution texels around, each weighted by how well the pixel it was
		// resolved at agrees in depth and normal (never bleed a prop's correction onto the ground behind it).
		var halfPos = (px.Uv * Scene.Resolution - 0.5f) * 0.5f;
		var baseHalf = floor( halfPos );
		var f = halfPos - baseHalf;
		var delta = Vector3.Zero;
		float weight = 0f, history = 0f;
		float tolerance = px.Depth * 0.02f + 2f;
		for ( int k = 0; k < 4; k++ )
		{
			var h = new Vector2Int( Math.Clamp( (int)baseHalf.x + (k & 1), 0, HalfX - 1 ), Math.Clamp( (int)baseHalf.y + (k >> 1), 0, HalfY - 1 ) );
			Vector4 v = Phase == 0 ? ResolvedA.Load( h ) : ResolvedB.Load( h );
			if ( v.w <= 0f ) continue;
			var huv = HalfTexelUv( h );
			float bilinear = ((k & 1) == 1 ? f.x : 1f - f.x) * ((k >> 1) == 1 ? f.y : 1f - f.y) + 1e-3f;
			float depthAgree = MathF.Exp( -MathF.Abs( Scene.Color.Depth( huv ) - px.Depth ) / tolerance );
			float normalAgree = MathF.Abs( dot( Scene.Normal.Sample( huv ), normalWorld ) );
			float w = bilinear * depthAgree * normalAgree * normalAgree;
			delta += new Vector3( v.x, v.y, v.z ) * w;
			history += v.w * w;
			weight += w;
		}
		if ( weight < 1e-4f ) return Debug > 0 ? new Color( 1f, 0f, 1f, px.Color.a ) * 0.3f : px.Color;
		delta /= weight;
		history /= weight;
		var missed = delta * (Strength * (1f - smoothstep( FadeStart, FadeEnd, px.Depth * Isl.Inch )));
		var c = px.Color.Rgb + albedo.Rgb * missed;
		if ( Debug == 1 ) c = new Vector3( 0.25f ) + missed;
		if ( Debug == 2 || Debug == 3 )
		{
			var p = ChartPoint( px.WorldPosition );
			var baseline = Gi.Ambient( Calm(), p, FacingNormal( p, normalWorld ) );
			c = Debug == 2 ? baseline + missed : baseline;
		}
		if ( Debug == 12 ) c = albedo.Rgb * 0.5f;
		if ( Debug == 4 || Debug == 10 )
		{
			// the rays of the tile's probe: per-ray kind at this pixel's spot in the probe's 8 x 8 ray grid
			var tile = new Vector2Int( (int)(px.Uv.x * Scene.Resolution.x) / Tile, (int)(px.Uv.y * Scene.Resolution.y) / Tile );
			var inTile = new Vector2Int( (int)(px.Uv.x * Scene.Resolution.x) % Tile / 2, (int)(px.Uv.y * Scene.Resolution.y) % Tile / 2 );
			Vector4 ray = ProbeRadiance.Load( new Vector2Int( tile.x * Oct + inTile.x, tile.y * Oct + inTile.y ) );
			float kind = ray.w % 4f;
			c = kind == 1f ? new Vector3( 0f, 1f, 0f ) : kind == 2f ? new Vector3( 1f, 0f, 1f ) : kind == 3f ? new Vector3( 0.25f, 0.18f, 0.05f ) : ray.w >= 4f ? new Vector3( 1f, 0.5f, 0f ) : new Vector3( 0.02f );
			// 10: each ray's missed light, red = more than the world probes, blue = less (occlusion), grey = none
			if ( Debug == 10 )
			{
				float l = Isl.Luma( new Vector3( ray.x, ray.y, ray.z ) );
				c = new Vector3( 0.1f ) + (l > 0f ? new Vector3( l, 0f, 0f ) : new Vector3( 0f, 0f, -l ));
			}
		}
		if ( Debug == 9 )
		{
			SceneHit cameraHit = Scene.Trace( Render.CameraPosition, (px.WorldPosition - Render.CameraPosition).Normal, 1e6f );
			c = cameraHit.Hit ? new Vector3( 1f, 0f, 1f ) * fract( cameraHit.Distance * Isl.Inch * 0.1f ) : new Vector3( 0.02f );
		}
		if ( Debug == 5 ) c = new Vector3( history / (1f / TemporalBlend) );
		if ( Debug == 6 ) c = new Vector3( 0.25f ) + albedo.Rgb * missed * 4f;
		return new Color( c.x, c.y, c.z, px.Color.a );
	}
}
