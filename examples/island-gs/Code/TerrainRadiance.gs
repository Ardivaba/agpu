using static Sandbox.Gpu.Glsl;

/// <summary>
/// Dynamic global illumination over the land tile (docs/one-world.md; global-illumination-plan.md, phases 1, 4
/// and 5). Its grids live in the tile's chart (Terrain.ToTile); the public queries take the body's chart and convert.
///
/// The traced scene is 2.5-dimensional and lives in the island's fixed texture space, so it never depends on the
/// camera or the planet projection: the baked heightfield (ground and sea floor), the sea surface, and a canopy map
/// built on the GPU from the Prop components (tree crowns as a porous volume of leaves, rocks as solid bumps).
///
/// Three layers of 256 x 256 radiance probes (2.5 m apart; 1, 5 and 14 m above the ground or the water) trace that
/// scene. Each update a probe shoots 16 rays over the full sphere. A ray that reaches the ground returns the light
/// leaving it (albedo x (the sun, lamps, searchlights and blasts that reach it + the probes' previous light): unlimited
/// bounces over frames); leaves scatter and absorb along the ray; the sea returns its reflection and the living tide's
/// glow; an escaped ray returns the sky through the clouds. Emitters' direct light stays with the materials, which
/// evaluate it exactly; the probes carry only its bounce. Radiance is kept as first-order spherical harmonics with a short temporal blend, time-sliced across frames.
///
/// Reading (<see cref="Gi"/>): diffuse ambient at any point and normal (a drop-in for Light.SkyIrradiance), a rough
/// reflection lookup, and a traced reflection ray for water.
/// </summary>
[Title( "Terrain Radiance" ), Category( "Island" ), Icon( "light_mode" ), Order( 105 )]
public sealed class TerrainRadiance : GpuComponent
{
	public const int P = 256;          // probes per side over [-TerrExt, TerrExt]
	public const int Layers = 3;
	public const int S = 512;          // surface texels per side (albedo, direct sun, canopy)
	public const int Rays = 16;
	public const int MaxProbesPerFrame = 16384;
	public const int G = 64;           // ground glow texels per side over [-GlowExt, GlowExt]
	public const int L = 256;          // leaf light texels per side over [-TerrExt, TerrExt] (the probes' spacing)
	public const float GlowExt = 1280f;

	[Property] public bool Active { get; set; } = true;
	[Property, Range( 0f, 2f )] public float Strength { get; set; } = 1f;
	/// <summary>Probes traced per frame (over all layers); each is refreshed every Layers*P*P/ProbesPerFrame frames.</summary>
	[Property] public int ProbesPerFrame { get; set; } = 16384;
	/// <summary>Surface texels whose sun visibility is re-traced per frame.</summary>
	[Property] public int SunTexelsPerFrame { get; set; } = 32768;
	/// <summary>Probes traced per frame while nothing that lights the scene is changing (ProbesPerFrame when it is).</summary>
	[Property] public int QuietProbesPerFrame { get; set; } = 4096;
	[Local] public Vector3 EyeGlow;   // IrradianceOverPi under the main camera, looking down (OnUpdate)
	[Local] public Vector3 LastSun;
	[Local] public float LastNight;
	[Local] public float LastRain;
	[Local] public Vector3 LastShip;
	/// <summary>Weight of a new trace in the probe's running average (Lumen's surface radiosity keeps about 4 frames).</summary>
	[Property, Range( 0.05f, 1f )] public float Blend { get; set; } = 0.25f;
	/// <summary>Leaf extinction per metre inside a crown at full density.</summary>
	[Property, Range( 0f, 4f )] public float LeafDensity { get; set; } = 0.9f;
	/// <summary>Increment to rebuild the canopy map after moving props at runtime.</summary>
	[Property] public int CanopyRevision { get; set; }

	// L1 spherical harmonics of the probes' incoming radiance, one texture per colour channel: (L0, L1x, L1y, L1z).
	// The three layers are stacked vertically (rows layer * P .. layer * P + P - 1).
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ShR { get; set; } = "image:gi-sh-r:256x768";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ShG { get; set; } = "image:gi-sh-g:256x768";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ShB { get; set; } = "image:gi-sh-b:256x768";
	/// <summary>rgb = diffuse albedo of the ground (grass canopy, sand, rock, wet shore), a = 1 where it is underwater.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Surface { get; set; } = "image:gi-surface:512x512";
	/// <summary>r = sun visibility x cosine on the ground (hills and leaves; clouds are applied when used).</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture SunLight { get; set; } = "image:gi-sun:512x512";
	/// <summary>x = crown bottom, y = crown top (heights), z = leaf density 0..1, w = top of solid rock (or -100).</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Canopy { get; set; } = "image:gi-canopy:512x512";
	/// <summary>rgb = light leaving the ground and sea upwards (radiance), averaged over the patch a cloud base sees:
	/// what lights the clouds from below (sunlit sand, the lagoon's turquoise, lamps), 40 m texels over 2.5 km.</summary>
	/// <summary>Per-ray radiance of this frame's probes (x = ray, y = probe slot), folded into the SH by IntegrateProbes.</summary>
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture RayRadiance { get; set; } = "image:gi-rays:16x16384";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture GroundGlow { get; set; } = "image:gi-glow:64x64";
	/// <summary>rgb = light scattered by the leaves of each canopy cell (LeafRadiance at the crown's middle height), baked
	/// every other frame so the scene's rays (probes, water and glossy reflections) sample it instead of evaluating it.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture LeafLight { get; set; } = "image:gi-leaf:256x256";

	[Local] public int SurfaceCount;
	[Local] public int CanopyCount;
	[Local] public int SunCount;
	[Local] public int SunCursor;
	[Local] public int ProbeCount;
	[Local] public int RayCount;
	[Local] public int GlowCount;
	[Local] public bool GlowReady;
	[Local] public int LeafCount;
	[Local] public bool LeafReady;
	[Local] public int ProbeCursor;
	[Local] public int Frame;
	[Local] public int Passes;          // completed sweeps over all probes
	[Local] public bool SurfaceReady;
	[Local] public int BuiltRevision = -1;
	/// <summary>The land tile generation the maps were built for; when the tile moves they are rebuilt (after its ground
	/// bake: RebakeIn frames) and every probe is traced fresh at full rate (FreshProbes, FreshFrame).</summary>
	[Local] public int TileGen = -1;
	[Local] public int RebakeIn;
	[Local] public int FreshProbes;
	[Local] public bool FreshFrame;
	[Local] public bool SunFull;
	// The ship as an analytic ellipsoid over its hull (the probes' dynamic occluder): the unit sphere in ShipAxis space,
	// in island metres, refreshed every frame from its pose; off while it is away from the island.
	[Local] public bool ShipProxy;
	[Local] public Vector3 ShipCentre;
	[Local] public Vector3 ShipAxisX;
	[Local] public Vector3 ShipAxisY;
	[Local] public Vector3 ShipAxisZ;

	static float LayerHeight( int layer ) => layer == 0 ? 1f : layer == 1 ? 5f : 14f;
	/// <summary>A tile point in the body's chart (the body-wide functions: sun, clouds, sky, emitters).</summary>
	static Vector3 ChartOf( Vector3 tile ) => Scene.First<Terrain>().FromTile3( tile );
	/// <summary>The weather at a tile point: its own night (PlacedLight.WeatherAt, the ground's law), not the camera's. The
	/// tile spans 28 degrees of the world and the terminator is 250 m wide: probes across it from the camera traced the
	/// camera's night.</summary>
	static Env WeatherAt( Env e, Vector3 tile ) => PlacedLight.WeatherAt( e, ChartOf( tile ) );
	/// <summary>The sun's day-night terminator at a tile point (the ground's and PlacedLight.Lit's law): 0 once the sun is
	/// below that point's horizon. The leaves' and rocks' sun terms carried none and lit the probes from a set sun.</summary>
	static float SunUp( Vector3 tile ) => smoothstep( -0.04f, 0.02f, Light.SunDirection( ChartOf( tile ) ).y );
	/// <summary>A body-chart direction at a tile point, in the tile's axes, and back.</summary>
	static Vector3 DirIn( Vector3 tile, Vector3 chartDirection ) { var t = Scene.First<Terrain>(); var c = t.FromTile3( tile ); return t.DirToTile( new Vector2( c.x, c.z ), chartDirection ); }
	static Vector3 DirOut( Vector3 tile, Vector3 tileDirection ) { var t = Scene.First<Terrain>(); var c = t.FromTile3( tile ); return t.DirFromTile( new Vector2( c.x, c.z ), tileDirection ); }

	protected override void OnUpdate()
	{
		SurfaceCount = 0; CanopyCount = 0; SunCount = 0; ProbeCount = 0; RayCount = 0; GlowCount = 0; LeafCount = 0;
		// The light the ground sends up under the main camera, which the marine haze scatters (Light.FogIn): one probe
		// read per frame here instead of one per shaded pixel in every material.
		var eyeChart = PlanetSpace.ToLocalIn( PlanetSpace.Frame(), Isl.FromSbox( Camera.Main.WorldPosition ) );
		EyeGlow = Terrain.CameraOnTile() && Covers( new Vector2( eyeChart.x, eyeChart.z ) ) ? IrradianceOverPi( eyeChart, new Vector3( 0f, -1f, 0f ) ) : Vector3.Zero;
		var terrain = Scene.First<Terrain>();
		if ( !Active || !Terrain.CameraOnTile() || !terrain.IsValid() || terrain.Ticks < 2 ) return;
		Frame++;
		UpdateShipProxy();
		if ( terrain.TileGeneration != TileGen )
		{
			// the land tile moved: rebuild once its ground bake has run
			bool first = TileGen < 0;
			TileGen = terrain.TileGeneration;
			if ( !first ) RebakeIn = 2;
		}
		if ( RebakeIn > 0 && --RebakeIn == 0 )
		{
			SurfaceReady = false; BuiltRevision = -2; SunFull = true; FreshProbes = Layers * P * P;
		}
		if ( !SurfaceReady ) { SurfaceCount = S * S; SurfaceReady = true; }
		// Props plant themselves on their first ticks; build the canopy once they have, and on request.
		if ( (Frame == 6 && BuiltRevision < 0) || (Frame > 6 && BuiltRevision != CanopyRevision) )
		{
			CanopyCount = S * S; BuiltRevision = CanopyRevision;
		}
		if ( Frame < 7 ) return;
		// The sun moves with the solar system: refresh its visibility continuously in slices.
		bool sunAll = Frame < 9 || SunFull;
		SunFull = false;
		SunCount = sunAll ? S * S : Math.Clamp( SunTexelsPerFrame, 1, S * S );
		SunCursor = sunAll ? 0 : (SunCursor + SunCount) % (S * S);
		if ( Frame < 9 ) return;
		GlowCount = Frame % 4 == 0 ? G * G : 0;   // the cloud deck's light from below changes slowly
		// The leaf light follows the sun, the clouds and the lamps: every other frame (the first bake before any ray uses it).
		LeafReady = LeafReady || Frame > 9;
		LeafCount = Frame == 9 || Frame % 2 == 0 ? L * L : 0;
		GlowReady = Passes > 0;
		// the ship moving over the island, or shining its searchlights on it, changes the light too
		float ship = 0f;
		if ( ShipProxy )
		{
			ship = (ShipCentre - LastShip).Length / MathF.Max( Time.FrameDelta, 1e-3f ) / 4f;   // 4 m/s: full rate
			var lights = Scene.First<WorldVehicleLights>();
			if ( lights.IsValid() && lights.Brightness > 0f ) ship = 1f;
			LastShip = ShipCentre;
		}
		float activity = LightActivity( ship );
		int budget = Passes == 0 ? ProbesPerFrame : (int)mix( (float)QuietProbesPerFrame, (float)ProbesPerFrame, activity );
		FreshFrame = FreshProbes > 0;
		if ( FreshFrame ) budget = MaxProbesPerFrame;   // a moved tile: one full-rate sweep of fresh probes
		ProbeCount = Math.Clamp( budget, 1, MaxProbesPerFrame );
		if ( FreshFrame ) FreshProbes = Math.Max( FreshProbes - ProbeCount, 0 );
		RayCount = ProbeCount * Rays;
		int next = ProbeCursor + ProbeCount;
		if ( next >= Layers * P * P ) Passes++;
		ProbeCursor = next % (Layers * P * P);
	}

	void UpdateShipProxy()
	{
		ShipProxy = false;
		var ship = Scene.First<IslandShip>();
		var tileTerrain = Scene.First<Terrain>();
		var land = tileTerrain.IsValid() ? PlanetSpace.FindBody( tileTerrain.TileBodyId ) : GameObject.None.Get<PlanetBody>();
		if ( !ship.IsValid() || !ship.Ready || !land.IsValid() ) return;
		var chart = land.ToChart( ship.DisplayPosition );
		var chartXz = new Vector2( chart.x, chart.z );
		var onTile = tileTerrain.ToTile( chartXz );
		if ( MathF.Abs( onTile.x ) > Isl.TerrExt + 20f || MathF.Abs( onTile.y ) > Isl.TerrExt + 20f || chart.y > 90f ) return;
		var forward = tileTerrain.DirToTile( chartXz, land.DirectionToChart( chart, ship.DisplayForward ).Normal );
		var up = tileTerrain.DirToTile( chartXz, land.DirectionToChart( chart, ship.DisplayUp ).Normal );
		chart = tileTerrain.ToTile3( chart );
		// The exterior hull's bounds are about 23.6 x 5.5 x 15 m (span, height, length); the ellipsoid sits a little inside.
		ShipProxy = true;
		ShipCentre = chart;
		ShipAxisX = cross( forward, up ).Normal / 10.5f;
		ShipAxisY = up / 2.3f;
		ShipAxisZ = forward / 7.2f;
	}

	/// <summary>Distance along the unit direction d from o to the ship's ellipsoid; -1 if missed, 0 if o is inside it.</summary>
	float ShipHit( Vector3 o, Vector3 d )
	{
		if ( !ShipProxy ) return -1f;
		var r = o - ShipCentre;
		var lo = new Vector3( dot( r, ShipAxisX ), dot( r, ShipAxisY ), dot( r, ShipAxisZ ) );
		var ld = new Vector3( dot( d, ShipAxisX ), dot( d, ShipAxisY ), dot( d, ShipAxisZ ) );
		float c = dot( lo, lo ) - 1f;
		if ( c < 0f ) return 0f;
		float a = dot( ld, ld ), b = dot( lo, ld );
		float h = b * b - a * c;
		if ( b >= 0f || h < 0f ) return -1f;
		return (-b - MathF.Sqrt( h )) / a;
	}

	Vector3 ShipNormal( Vector3 p )
	{
		var r = p - ShipCentre;
		return (ShipAxisX * dot( r, ShipAxisX ) + ShipAxisY * dot( r, ShipAxisY ) + ShipAxisZ * dot( r, ShipAxisZ )).Normal;
	}

/// <summary>
	/// How fast the light is changing, 0 (still) to 1 (full refresh rate): the sun's angular speed, night and rain
	/// transitions, warhead fireballs, plus extra (the ship moving or shining over the island). The probe budget follows
	/// it, so a still scene costs a trickle of rays and sunrise, a storm or a blast get every ray there is.
	/// </summary>
	float LightActivity( float extra )
	{
		var e = Weather.Read();
		var sun = PlanetSpace.RelativeSunDirection();   // in the land's own axes: the day's turn is sun movement here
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

	static Vector2 TexelPoint( int x, int y, int n ) => (new Vector2( x + 0.5f, y + 0.5f ) / n - 0.5f) * 2f * Isl.TerrExt;
	static Vector2 SurfaceUv( Vector2 p ) => p / (2f * Isl.TerrExt) + 0.5f;

	// ---- the traced scene: ground albedo, canopy, sun ----------------------------------------------------------------
	[Kernel( Threads = S * S, Local = 256, Stage = KernelStage.Frame, Count = nameof( SurfaceCount ) )]
	void BakeSurface( uint id )
	{
		int x = (int)(id % S), y = (int)(id / S);
		var p = TexelPoint( x, y, S );
		var t = Scene.First<Terrain>().AtTile( p );
		float slope = new Vector2( t.z, t.w ).Length;
		// Averages of the island's own materials: coral sand, the grass canopy, exposed rock, the darker wet shore.
		var sand = new Vector3( 0.52f, 0.47f, 0.38f );
		var grass = new Vector3( 0.07f, 0.16f, 0.045f );
		var rock = new Vector3( 0.21f, 0.23f, 0.18f );
		float veg = Math.Clamp( t.y, 0f, 1f );
		var albedo = mix( sand, grass, veg );
		albedo = mix( albedo, rock, smoothstep( 0.55f, 1.1f, slope ) * (1f - veg * 0.5f) );
		albedo *= 1f - 0.4f * (1f - smoothstep( -0.1f, 1.2f, t.x ));
		Surface.Store( new Vector2Int( x, y ), new Vector4( albedo, t.x < 0f ? 1f : 0f ) );
	}

	/// <summary>Tree crowns become a porous leaf slab and rocks a solid cap, from each Prop's planted transform.</summary>
	[Kernel( Threads = S * S, Local = 256, Stage = KernelStage.Frame, Count = nameof( CanopyCount ) )]
	void BakeCanopy( uint id )
	{
		int x = (int)(id % S), y = (int)(id / S);
		var p = TexelPoint( x, y, S );
		float bottom = 1e4f, top = -1e4f, density = 0f, solid = -100f;
		foreach ( var prop in Scene.All<Prop>() )
		{
			// Site parts are instances (PlacedSites), drawn by one entity standing at the camera's nadir: not a placement here.
			if ( prop.TerrainDrape || prop.ComposeMesh >= 0 ) continue;
			var root = Scene.First<Terrain>().ToTile3( Isl.FromSbox( prop.WorldPosition ) );
			var d = p - new Vector2( root.x, root.z );
			float d2 = dot( d, d );
			float height = MathF.Max( prop.Height, 0.25f );
			if ( prop.Kind == 1 )
			{
				// The crown: a flattened ellipsoid over the upper part of the tree, densest in its middle.
				float radius = Math.Clamp( MathF.Max( prop.FootprintRadius * 4f, height * 0.32f ), 0.8f, 5f );
				if ( d2 >= radius * radius ) continue;
				float centre = root.y + height * 0.74f, half = MathF.Max( height * 0.18f, 0.6f );
				float shape = MathF.Sqrt( 1f - d2 / (radius * radius) );
				bottom = MathF.Min( bottom, centre - half * shape );
				top = MathF.Max( top, centre + half * shape );
				density = MathF.Max( density, smoothstep( 0f, 0.7f, shape ) );
			}
			else if ( prop.Kind == 0 && prop.CollisionRadius > 0f && prop.SnapToTerrain )
			{
				// Rocks and other solid pieces: a dome over their footprint.
				float radius = MathF.Max( MathF.Max( prop.CollisionRadius, prop.FootprintRadius ), 0.3f );
				if ( d2 >= radius * radius ) continue;
				solid = MathF.Max( solid, root.y + MathF.Min( height, radius * 1.6f ) * MathF.Sqrt( 1f - d2 / (radius * radius) ) );
			}
		}
		if ( density <= 0f ) { bottom = 0f; top = -1f; }
		Canopy.Store( new Vector2Int( x, y ), new Vector4( bottom, top, density, solid ) );
	}

	/// <summary>Height of the solid scene at xz: ground, the sea surface, rocks.</summary>
	float SolidHeight( Terrain terrain, Vector2 xz, Vector4 canopy )
	{
		return MathF.Max( MathF.Max( terrain.HeightAtTile( xz ), 0f ), canopy.w );
	}
	Vector4 CanopyAt( Vector2 xz ) => Canopy.SampleLinear( SurfaceUv( xz ) );

	[Kernel( Threads = S * S, Local = 256, Stage = KernelStage.Frame, Count = nameof( SunCount ) )]
	void TraceSun( uint id )
	{
		int index = (int)((id + (uint)SunCursor) % (uint)(S * S));
		int x = index % S, y = index / S;
		var p = TexelPoint( x, y, S );
		var terrain = Scene.First<Terrain>();
		var t = terrain.AtTile( p );
		var n = new Vector3( -t.z, 1f, -t.w ).Normal;
		var sun = DirIn( new Vector3( p.x, t.x, p.y ), Light.SunDirection( ChartOf( new Vector3( p.x, t.x, p.y ) ) ) );
		// The terminator too (the ground's law; PlanetRadiance.TraceSun): a slope facing a sun just under the horizon is dark.
		float cosine = MathF.Max( dot( n, sun ), 0f ) * SunUp( new Vector3( p.x, t.x, p.y ) );
		float visible = 0f;
		if ( cosine > 0f )
		{
			var origin = new Vector3( p.x, MathF.Max( t.x, 0f ) + 0.3f, p.y );
			visible = terrain.ShadowTile( origin );
			if ( ShipHit( origin, sun ) >= 0f ) visible = 0f;   // under the parked or hovering ship
			// leaves and rocks between the ground and the sun
			float leaves = 0f;
			for ( int s = 1; s <= 12; s++ )
			{
				var q = origin + sun * (s * 1.2f);
				Vector4 c = CanopyAt( new Vector2( q.x, q.z ) );
				if ( q.y > c.x && q.y < c.y ) leaves += c.z * 1.2f;
				if ( q.y < c.w ) leaves += 4f;
			}
			visible *= MathF.Exp( -leaves * LeafDensity );
		}
		SunLight.Store( new Vector2Int( x, y ), new Vector4( cosine * visible, 0f, 0f, 0f ) );
	}

	// ---- tracing ----------------------------------------------------------------------------------------------------
	static Vector3 SphereDirection( int i, float jitter )
	{
		float z = 1f - (2f * i + 1f) / Rays;
		float r = MathF.Sqrt( MathF.Max( 1f - z * z, 0f ) );
		float phi = i * 2.39996323f + jitter * 6.2831853f;
		return new Vector3( r * MathF.Cos( phi ), z, r * MathF.Sin( phi ) );
	}

	/// <summary>Light leaving the ground at p (diffuse).</summary>
	Vector3 GroundRadiance( Env e, Vector3 p, Vector3 n )
	{
		var uv = SurfaceUv( new Vector2( p.x, p.z ) );
		Vector4 surface = Surface.SampleLinear( uv );
		// Rain soaks the ground and darkens it (water fills the pores: less light scattered back out).
		var albedo = new Vector3( surface.x, surface.y, surface.z ) * (1f - 0.35f * e.RainAmount);
		float sun = SunLight.SampleLinear( uv ).r * Light.CloudShadow( e, ChartOf( p ) );
		// Light.SunColor is the irradiance scale the materials use: sun * albedo * cosine is their direct diffuse term.
		return albedo * (Light.SunColor( e ) * sun + IrradianceTile( p, n ) + EmittedOverPi( e, p, n, false ));
	}

	/// <summary>
	/// Light leaving the sea's surface back along a ray arriving in direction d: the sky it reflects, the living tide's
	/// glow, and what comes up through the surface: the sunlit floor of a shallow lagoon and the water's own scattering
	/// (the turquoise that lights cliffs, palm fronds and cloud bases from below). Clear tropical water absorbs red first.
	/// </summary>
	Vector3 SeaRadiance( Env e, BioTide bio, Vector3 at, float depth, Vector3 d )
	{
		var atxz = new Vector2( at.x, at.z );
		var reflected = new Vector3( d.x, -d.y, d.z );
		float fresnel = 0.02f + 0.98f * MathF.Pow( 1f - MathF.Abs( d.y ), 5f );
		var found = Light.SkyEnvironmentAt( e, ChartOf( at ), DirOut( at, reflected ) ) * fresnel;
		if ( bio.IsValid() ) found += bio.Emission( e, atxz, depth, 0f );
		var absorb = new Vector3( 0.45f, 0.075f, 0.05f );
		var through = exp( -absorb * (MathF.Max( depth, 0f ) * 2f) );
		var floorUv = SurfaceUv( atxz );
		Vector4 floor = Surface.SampleLinear( floorUv );
		var incoming = Light.SunColor( e ) * (SunLight.SampleLinear( floorUv ).r * Light.CloudShadow( e, ChartOf( at ) ))
			+ IrradianceTile( at, new Vector3( 0f, 1f, 0f ) );
		var upwelling = new Vector3( floor.x, floor.y, floor.z ) * incoming * through
			+ new Vector3( 0.02f, 0.07f, 0.075f ) * incoming * (Vector3.One - through);
		return found + upwelling * (1f - fresnel);
	}

	/// <summary>Light leaving the island's surface straight up at xz: crowns, ground, rocks, lagoon or open sea.</summary>
	Vector3 UpwardRadiance( Env e, Terrain terrain, BioTide bio, Vector2 xz )
	{
		var down = new Vector3( 0f, -1f, 0f );
		bool island = MathF.Abs( xz.x ) < Isl.TerrExt && MathF.Abs( xz.y ) < Isl.TerrExt;
		var tt = island ? terrain.AtTile( xz ) : new Vector4( -40f, 0f, 0f, 0f );
		if ( tt.x < 0f ) return SeaRadiance( e, bio, new Vector3( xz.x, 0f, xz.y ), -tt.x, down );
		var p = new Vector3( xz.x, tt.x, xz.y );
		var ground = GroundRadiance( e, p, new Vector3( -tt.z, 1f, -tt.w ).Normal );
		Vector4 canopy = CanopyAt( xz );
		if ( canopy.z <= 0f ) return ground;
		// A crown seen from above: its sunlit leaves over the ground they shade.
		float cover = 1f - MathF.Exp( -canopy.z * LeafDensity * MathF.Max( canopy.y - canopy.x, 0f ) );
		return mix( ground, LeafRadiance( e, new Vector3( xz.x, canopy.y, xz.y ) ) * 1.6f, cover );
	}

	/// <summary>The ground glow map: each texel averages the upward light over a 220 m disc (rotated every frame).</summary>
	[Kernel( Threads = G * G, Local = 64, Stage = KernelStage.Frame, Count = nameof( GlowCount ) )]
	void BakeGlow( uint id )
	{
		var cell = new Vector2Int( (int)(id % G), (int)(id / G) );
		var centre = (new Vector2( cell.x + 0.5f, cell.y + 0.5f ) / G - 0.5f) * 2f * GlowExt;
		var e = WeatherAt( Weather.Read(), new Vector3( centre.x, 0f, centre.y ) );
		e.Lightning = 0f;
		var terrain = Scene.First<Terrain>();
		var bio = Scene.First<BioTide>();
		float spin = Frame * 2.39996323f;
		var sum = Vector3.Zero;
		const int Taps = 16;
		for ( int k = 0; k < Taps; k++ )
		{
			float r = 220f * MathF.Sqrt( (k + 0.5f) / Taps ), a = k * 2.39996323f + spin;
			sum += UpwardRadiance( e, terrain, bio, centre + new Vector2( MathF.Cos( a ), MathF.Sin( a ) ) * r );
		}
		var glow = min( sum / Taps, new Vector3( 20f ) );
		Vector4 old = GroundGlow.Load( cell );
		GroundGlow.Store( cell, new Vector4( GlowReady ? mix( new Vector3( old.x, old.y, old.z ), glow, 0.35f ) : glow, 1f ) );
	}

	/// <summary>Upward light under a chart point (radiance; zero outside the map or before the probes are ready).</summary>
	public Vector3 GroundGlowAt( Vector2 chart )
	{
		var xz = Scene.First<Terrain>().ToTile( chart );
		if ( !Active || !GlowReady || MathF.Abs( xz.x ) > GlowExt || MathF.Abs( xz.y ) > GlowExt ) return Vector3.Zero;
		Vector4 g = GroundGlow.SampleLinear( xz / (2f * GlowExt) + 0.5f );
		// Fade at the map's rim so the glow never ends in a hard edge across the cloud deck.
		float rim = 1f - smoothstep( GlowExt * 0.8f, GlowExt, MathF.Max( MathF.Abs( xz.x ), MathF.Abs( xz.y ) ) );
		return new Vector3( g.x, g.y, g.z ) * rim;
	}

	/// <summary>Bakes LeafLight: LeafRadiance at the middle of each cell's crown (zero where there are no leaves).</summary>
	[Kernel( Threads = L * L, Local = 64, Stage = KernelStage.Frame, Count = nameof( LeafCount ) )]
	void BakeLeaf( uint id )
	{
		int x = (int)(id % L), y = (int)(id / L);
		var xz = TexelPoint( x, y, L );
		Vector4 canopy = CanopyAt( xz );
		var light = Vector3.Zero;
		if ( canopy.z > 0f )
		{
			var p = new Vector3( xz.x, 0.5f * (canopy.x + canopy.y), xz.y );
			light = LeafRadiance( WeatherAt( Weather.Read(), p ), p );
		}
		LeafLight.Store( new Vector2Int( x, y ), new Vector4( light, 1f ) );
	}

	/// <summary>The baked leaf light of the canopy over a chart point (zero before the first bake).</summary>
	Vector3 LeafLightAt( Vector2 xz )
	{
		if ( !LeafReady ) return Vector3.Zero;
		Vector4 l = LeafLight.SampleLinear( SurfaceUv( xz ) );
		return new Vector3( l.x, l.y, l.z );
	}

	/// <summary>Light scattered by leaves at p: half-lit leaves (while the sun is over p's horizon) plus the probes' ambient.</summary>
	Vector3 LeafRadiance( Env e, Vector3 p )
	{
		var leaf = new Vector3( 0.07f, 0.15f, 0.045f );
		return leaf * (Light.SunColor( e ) * (0.45f * SunUp( p )) * Light.CloudShadow( e, ChartOf( p ) ) + IrradianceTile( p, new Vector3( 0f, 1f, 0f ) ) + EmittedOverPi( e, p, Vector3.Zero, true ));
	}

	/// <summary>
	/// March a ray through the 2.5D scene. Returns the radiance arriving back along the ray from what it meets within
	/// maxDistance; transmittance is what is left for whatever lies beyond (the sky, for probes; the reflected sky, for water).
	/// withShip adds the ship's ellipsoid (for diffuse light; mirror reflections would show its shape).
	/// </summary>
	public Vector3 TraceScene( Env e, Vector3 origin, Vector3 d, float maxDistance, int maxSteps, bool withShip, out float transmittance, out bool hit )
	{
		var terrain = Scene.First<Terrain>();
		var bio = Scene.First<BioTide>();
		var radiance = Vector3.Zero;
		transmittance = 1f;
		hit = false;
		float ship = withShip ? ShipHit( origin, d ) : -1f;
		if ( ship == 0f ) { transmittance = 0f; hit = true; return radiance; }   // a probe inside the hull sees no light
		float limit = ship > 0f ? MathF.Min( maxDistance, ship ) : maxDistance;
		float t = 0.15f, previous = 0f;
		for ( int s = 0; s < maxSteps; s++ )
		{
			var q = origin + d * t;
			if ( MathF.Abs( q.x ) > Isl.TerrExt || MathF.Abs( q.z ) > Isl.TerrExt || q.y > 60f || t > limit ) break;
			var xz = new Vector2( q.x, q.z );
			Vector4 canopy = CanopyAt( xz );
			float surface = SolidHeight( terrain, xz, canopy );
			if ( q.y <= surface )
			{
				float a = previous, b = t;
				for ( int k = 0; k < 4; k++ )
				{
					float m = 0.5f * (a + b);
					var w = origin + d * m;
					var wxz = new Vector2( w.x, w.z );
					if ( w.y <= SolidHeight( terrain, wxz, CanopyAt( wxz ) ) ) b = m; else a = m;
				}
				var at = origin + d * b;
				var atxz = new Vector2( at.x, at.z );
				var tt = terrain.AtTile( atxz );
				Vector3 found;
				if ( CanopyAt( atxz ).w > MathF.Max( tt.x, 0f ) + 0.05f )
				{
					// a rock: grey, lit like the ground around it (its sun sets with the ground's)
					found = new Vector3( 0.24f, 0.24f, 0.22f ) * (Light.SunColor( e ) * (0.5f * SunUp( at )) * Light.CloudShadow( e, ChartOf( at ) ) + IrradianceTile( at, -d ) + EmittedOverPi( e, at, -d, false ));
				}
				else if ( tt.x < 0f ) found = SeaRadiance( e, bio, at, -tt.x, d );
				else found = GroundRadiance( e, at, new Vector3( -tt.z, 1f, -tt.w ).Normal );
				radiance += found * transmittance;
				transmittance = 0f;
				hit = true;
				break;
			}
			// leaves: absorb and scatter along the step inside a crown
			float step = MathF.Max( (q.y - surface) * 0.55f, 0.25f + t * 0.03f );
			if ( canopy.z > 0f && q.y > canopy.x && q.y < canopy.y )
			{
				step = MathF.Min( step, 0.6f );
				float alpha = 1f - MathF.Exp( -canopy.z * LeafDensity * step );
				radiance += LeafLightAt( xz ) * alpha * transmittance;   // baked per canopy cell (BakeLeaf)
				transmittance *= 1f - alpha;
				if ( transmittance < 0.02f ) { transmittance = 0f; hit = true; break; }
			}
			else if ( canopy.z > 0f && q.y >= canopy.y ) step = MathF.Min( step, MathF.Max( (q.y - canopy.y) * 0.9f, 0.3f ) );
			previous = t;
			t += step;
		}
		if ( transmittance > 0f && ship > 0f && ship < maxDistance )
		{
			// Nothing nearer than the ship: its hull, grey, lit by the sun and the probes outside it.
			var at = origin + d * ship;
			var n = ShipNormal( at );
			var hull = Light.SunColor( e ) * (MathF.Max( dot( n, DirIn( at, Light.SunDirection( ChartOf( at ) ) ) ), 0f ) * SunUp( at )) * Light.CloudShadow( e, ChartOf( at ) )
			+ IrradianceTile( at + n * 3f, n ) + EmittedOverPi( e, at, n, false );
			radiance += new Vector3( 0.3f ) * hull * transmittance;
			transmittance = 0f;
			hit = true;
		}
		return radiance;
	}

	/// <summary>
	/// Direct light from the island's lamps, the ship's paired searchlights and warhead fireballs on a surface the rays meet
	/// (irradiance / pi, the units of Light.SunColor x cosine). Materials light themselves with these emitters
	/// (Light.LampSurface), so the probes must not carry their direct light: lighting what the rays hit puts exactly the
	/// emitters' bounce into the probes. Leaves (twoSided) take half from either side. Same falloffs as the materials.
	/// </summary>
	Vector3 EmittedOverPi( Env e, Vector3 p, Vector3 n, bool twoSided )
	{
		var total = Vector3.Zero;
		if ( e.Night > 0.001f )
		{
			int lamps = 0;
			foreach ( var lamp in Scene.All<IslandLamp>() )
			{
				if ( lamps >= 4 ) break;
				lamps++;
				var delta = Scene.First<Terrain>().ToTile3( Isl.FromSbox( lamp.WorldPosition ) ) - p;
				float d2 = dot( delta, delta ), range = MathF.Max( lamp.Range, 0.1f );
				if ( d2 >= range * range ) continue;
				float facing = twoSided ? 0.5f : MathF.Max( dot( n, delta / MathF.Sqrt( MathF.Max( d2, 0.001f ) ) ), 0f );
				float window = 1f - d2 / (range * range);
				total += lamp.Tint.Rgb * (MathF.Max( lamp.Intensity, 0f ) * e.Night * window * window / (1f + d2) * facing);
			}
		}
		// Physical (canonical) positions of the ship's lights and the blasts, with directions mapped into the island chart.
		var lights = Scene.First<WorldVehicleLights>();
		var arsenal = Scene.First<NuclearArsenal>();
		bool ship = lights.IsValid() && lights.Brightness > 0f;
		bool blasts = !arsenal.IsValid() || arsenal.ActiveBlasts > 0;
		var tileTerrain = Scene.First<Terrain>();
		var land = tileTerrain.IsValid() ? PlanetSpace.FindBody( tileTerrain.TileBodyId ) : GameObject.None.Get<PlanetBody>();
		if ( !land.IsValid() || (!ship && !blasts) ) return total;
		var canonical = land.ToCanonical( ChartOf( p ) );
		if ( ship )
		{
			float reach = MathF.Max( lights.Reach, 1f );
			for ( int lamp = 0; lamp < 2; lamp++ )
			{
				var toLight = lights.LightPosition - canonical + lights.Side * (lamp == 0 ? -1f : 1f);
				float d2 = dot( toLight, toLight );
				if ( d2 >= reach * reach ) continue;
				var l = toLight / MathF.Sqrt( MathF.Max( d2, 0.01f ) );
				float cone = smoothstep( 0.8f, 0.94f, dot( -l, lights.Forward ) );
				if ( cone <= 0f ) continue;
				float facing = twoSided ? 0.5f : MathF.Max( dot( n, DirIn( p, land.DirectionToChart( ChartOf( p ), l ).Normal ) ), 0f );
				float window = 1f - d2 / (reach * reach);
				total += lights.Tint.Rgb * (lights.Brightness * MathF.Max( lights.Power, 0f ) * cone * window * window / (36f + d2) * facing);
			}
		}
		if ( blasts )
		{
			foreach ( var blast in Scene.All<NuclearWarhead>() )
			{
				if ( !blast.Active || blast.Stage != 2 || blast.VolumeHidden || blast.RenderAge > 7f ) continue;
				// NuclearWarhead.IrradianceFromBody without its globe occlusion test: the tile's land is on top.
				var delta = blast.FlightPoint - canonical;
				float facing = twoSided ? 0.5f : MathF.Max( dot( n, DirIn( p, land.DirectionToChart( ChartOf( p ), delta.Normal ).Normal ) ), 0f );
				total += blast.FlashIntensity() * (facing / (MathF.Max( dot( delta, delta ), 900f ) * 3.14159265f));
			}
		}
		return total;
	}

	static int ProbeRow( int layer, int y ) => layer * P + y;

	/// <summary>The probe a cursor slot refers to this frame: its texel, origin and ray rotation.</summary>
	void ProbeAt( int slot, out Vector2Int cell, out Vector3 origin, out float jitter )
	{
		int index = (int)(((uint)slot + (uint)ProbeCursor) % (uint)(Layers * P * P));
		int layer = index / (P * P), local = index % (P * P);
		int x = local % P, y = local / P;
		cell = new Vector2Int( x, ProbeRow( layer, y ) );
		var xz = TexelPoint( x, y, P );
		origin = new Vector3( xz.x, SolidHeight( Scene.First<Terrain>(), xz, CanopyAt( xz ) ) + LayerHeight( layer ), xz.y );
		jitter = Isl.Hash12( new Vector2( x, y + layer * 977 ) + Frame * 0.618f );
	}

	/// <summary>
	/// One thread per ray (not per probe): a probe's 16 rays run side by side, so the GPU stays full however few probes
	/// are refreshed this frame. Each ray's radiance lands in RayRadiance (x = ray, y = probe slot); IntegrateProbes folds them.
	/// </summary>
	[Kernel( Threads = MaxProbesPerFrame * Rays, Local = 64, Stage = KernelStage.Frame, Count = nameof( RayCount ) )]
	void TraceRays( uint id )
	{
		int slot = (int)(id / (uint)Rays), r = (int)(id % (uint)Rays);
		Vector2Int cell;
		Vector3 origin;
		float jitter;
		ProbeAt( slot, out cell, out origin, out jitter );
		// The probe's own night (its sun's colour, its sky, its lamps' reach), not the camera's.
		var e = WeatherAt( Weather.Read(), origin );
		// Lightning lasts a few frames, far shorter than a probe's refresh: AmbientAt adds it when the probes are read.
		e.Lightning = 0f;
		var d = SphereDirection( r, jitter );
		float transmittance;
		bool hit;
		var radiance = TraceScene( e, origin, d, 160f, 40, true, out transmittance, out hit );
		if ( transmittance > 0f ) { var chartOrigin = ChartOf( origin ); var chartD = DirOut( origin, d ); radiance += Gi.ThroughClouds( e, chartOrigin, chartD, Light.SkyEnvironmentAt( e, chartOrigin, chartD ) ) * transmittance; }
		// Lumen clamps traced radiance (MaxRayIntensity) to keep rare bright samples from flickering.
		RayRadiance.Store( new Vector2Int( r, slot ), new Vector4( min( radiance, new Vector3( 40f ) ), 1f ) );
	}

	[Kernel( Threads = MaxProbesPerFrame, Local = 64, Stage = KernelStage.Frame, Count = nameof( ProbeCount ) )]
	void IntegrateProbes( uint id )
	{
		Vector2Int cell;
		Vector3 origin;
		float jitter;
		ProbeAt( (int)id, out cell, out origin, out jitter );
		var c0 = Vector3.Zero; var cx = Vector3.Zero; var cy = Vector3.Zero; var cz = Vector3.Zero;
		for ( int r = 0; r < Rays; r++ )
		{
			Vector4 sample = RayRadiance.Load( new Vector2Int( r, (int)id ) );
			var radiance = new Vector3( sample.x, sample.y, sample.z );
			var d = SphereDirection( r, jitter );
			c0 += radiance; cx += radiance * d.x; cy += radiance * d.y; cz += radiance * d.z;
		}
		// Projection onto real SH (Y00 = 0.282095, Y1 = 0.488603 * xyz) with uniform sphere weights 4 pi / N.
		float w0 = 0.282095f * 12.5663706f / Rays, w1 = 0.488603f * 12.5663706f / Rays;
		c0 *= w0; cx *= w1; cy *= w1; cz *= w1;
		float blend = Passes == 0 || FreshFrame ? 1f : Blend;
		Vector4 oldR = ShR.Load( cell ); Vector4 oldG = ShG.Load( cell ); Vector4 oldB = ShB.Load( cell );
		ShR.Store( cell, mix( oldR, new Vector4( c0.x, cx.x, cy.x, cz.x ), blend ) );
		ShG.Store( cell, mix( oldG, new Vector4( c0.y, cx.y, cy.y, cz.y ), blend ) );
		ShB.Store( cell, mix( oldB, new Vector4( c0.z, cx.z, cy.z, cz.z ), blend ) );
	}

	// ---- reading ---------------------------------------------------------------------------------------------------
	/// <summary>The probes cover this body-chart point.</summary>
	public bool Covers( Vector2 xz ) => CoversTile( Scene.First<Terrain>().ToTile( xz ) );
	/// <summary>How much the tile's probes light a body-chart point: 1 inside, fading to 0 over the tile's outer 100 m, where
	/// the planet's probes take over (Gi.TileWeight). A hard switch at the tile's square drew it on the land: a bent
	/// rectangle following the camera, lit differently inside.</summary>
	public float CoverWeight( Vector2 xz )
	{
		if ( !Active || Passes <= 0 ) return 0f;
		var t = Scene.First<Terrain>().ToTile( xz );
		return 1f - smoothstep( Isl.TerrExt - 100f, Isl.TerrExt - 3f, MathF.Max( MathF.Abs( t.x ), MathF.Abs( t.y ) ) );
	}
	bool CoversTile( Vector2 xz ) => Active && Passes > 0 && MathF.Abs( xz.x ) < Isl.TerrExt - 3f && MathF.Abs( xz.y ) < Isl.TerrExt - 3f;

	Vector3 LayerIrradiance( Vector2 uv, int layer, Vector3 n )
	{
		// Keep bilinear filtering inside the layer: clamp to its first/last texel centres.
		float v = (Math.Clamp( uv.y * P, 0.5f, P - 0.5f ) + layer * P) / (Layers * P);
		var suv = new Vector2( uv.x, v );
		Vector4 r = ShR.SampleLinear( suv ); Vector4 g = ShG.SampleLinear( suv ); Vector4 b = ShB.SampleLinear( suv );
		// Irradiance from L1 SH (Ramamoorthi & Hanrahan): E = pi*Y00*c0 + (2pi/3)*0.488603*(c1 . n); divided by pi.
		const float k0 = 0.282095f, k1 = 0.325735f;
		var basis = new Vector4( k0, k1 * n.x, k1 * n.y, k1 * n.z );
		return max( new Vector3( dot( r, basis ), dot( g, basis ), dot( b, basis ) ), Vector3.Zero );
	}

	// Two directions from one read of a layer's SH texels: irradiance for normal n and for direction d.
	GiPair LayerIrradiancePair( Vector2 uv, int layer, Vector3 n, Vector3 d )
	{
		float v = (Math.Clamp( uv.y * P, 0.5f, P - 0.5f ) + layer * P) / (Layers * P);
		var suv = new Vector2( uv.x, v );
		Vector4 r = ShR.SampleLinear( suv ); Vector4 g = ShG.SampleLinear( suv ); Vector4 b = ShB.SampleLinear( suv );
		const float k0 = 0.282095f, k1 = 0.325735f;
		var bn = new Vector4( k0, k1 * n.x, k1 * n.y, k1 * n.z );
		var bd = new Vector4( k0, k1 * d.x, k1 * d.y, k1 * d.z );
		GiPair e = new GiPair();
		e.Diffuse = max( new Vector3( dot( r, bn ), dot( g, bn ), dot( b, bn ) ), Vector3.Zero );
		e.Specular = max( new Vector3( dot( r, bd ), dot( g, bd ), dot( b, bd ) ), Vector3.Zero );
		return e;
	}

	/// <summary>IrradianceOverPi for two directions at one point: the layers, the ground height and the SH fetches are
	/// read once (the same values as two IrradianceOverPi calls).</summary>
	public GiPair IrradianceOverPiPair( Vector3 p, Vector3 n, Vector3 d )
	{
		var t = Scene.First<Terrain>(); var xz0 = new Vector2( p.x, p.z );
		return IrradiancePairTile( t.ToTile3( p ), t.DirToTile( xz0, n ), t.DirToTile( xz0, d ) );
	}
	GiPair IrradiancePairTile( Vector3 p, Vector3 n, Vector3 d )
	{
		var xz = new Vector2( p.x, p.z );
		var uv = SurfaceUv( xz );
		float above = p.y - SolidHeight( Scene.First<Terrain>(), xz, CanopyAt( xz ) );
		bool low = above <= LayerHeight( 1 );
		int layer = low ? 0 : 1;
		float blend = low ? smoothstep( LayerHeight( 0 ), LayerHeight( 1 ), above ) : smoothstep( LayerHeight( 1 ), LayerHeight( 2 ), above );
		var a = LayerIrradiancePair( uv, layer, n, d );
		var b = LayerIrradiancePair( uv, layer + 1, n, d );
		GiPair result = new GiPair();
		result.Diffuse = mix( a.Diffuse, b.Diffuse, blend );
		result.Specular = mix( a.Specular, b.Specular, blend );
		return result;
	}

	/// <summary>Irradiance / pi at an island point for a normal (the same units as Light.SkyIrradiance), between layers.</summary>
	public Vector3 IrradianceOverPi( Vector3 p, Vector3 n )
	{
		var t = Scene.First<Terrain>();
		return IrradianceTile( t.ToTile3( p ), t.DirToTile( new Vector2( p.x, p.z ), n ) );
	}
	Vector3 IrradianceTile( Vector3 p, Vector3 n )
	{
		var xz = new Vector2( p.x, p.z );
		var uv = SurfaceUv( xz );
		float above = p.y - SolidHeight( Scene.First<Terrain>(), xz, CanopyAt( xz ) );
		if ( above <= LayerHeight( 1 ) )
			return mix( LayerIrradiance( uv, 0, n ), LayerIrradiance( uv, 1, n ), smoothstep( LayerHeight( 0 ), LayerHeight( 1 ), above ) );
		return mix( LayerIrradiance( uv, 1, n ), LayerIrradiance( uv, 2, n ), smoothstep( LayerHeight( 1 ), LayerHeight( 2 ), above ) );
	}

	Vector3 LayerRadiance( Vector2 uv, int layer, Vector3 d )
	{
		float v = (Math.Clamp( uv.y * P, 0.5f, P - 0.5f ) + layer * P) / (Layers * P);
		var suv = new Vector2( uv.x, v );
		Vector4 r = ShR.SampleLinear( suv ); Vector4 g = ShG.SampleLinear( suv ); Vector4 b = ShB.SampleLinear( suv );
		var basis = new Vector4( 0.282095f, 0.488603f * d.x, 0.488603f * d.y, 0.488603f * d.z );
		return max( new Vector3( dot( r, basis ), dot( g, basis ), dot( b, basis ) ), Vector3.Zero );
	}

	/// <summary>Incoming radiance from direction d at an island point (the probes' smooth L1 reconstruction): what a
	/// short ray that found nothing would see further on. Same layer interpolation as IrradianceOverPi.</summary>
	public Vector3 RadianceAt( Vector3 p, Vector3 d )
	{
		var t = Scene.First<Terrain>();
		return RadianceTile( t.ToTile3( p ), t.DirToTile( new Vector2( p.x, p.z ), d ) );
	}
	Vector3 RadianceTile( Vector3 p, Vector3 d )
	{
		var xz = new Vector2( p.x, p.z );
		var uv = SurfaceUv( xz );
		float above = p.y - SolidHeight( Scene.First<Terrain>(), xz, CanopyAt( xz ) );
		if ( above <= LayerHeight( 1 ) )
			return mix( LayerRadiance( uv, 0, d ), LayerRadiance( uv, 1, d ), smoothstep( LayerHeight( 0 ), LayerHeight( 1 ), above ) );
		return mix( LayerRadiance( uv, 1, d ), LayerRadiance( uv, 2, d ), smoothstep( LayerHeight( 1 ), LayerHeight( 2 ), above ) );
	}

	/// <summary>Diffuse ambient at a point in island space (metres), normal n; well above the top layer the open sky takes over.</summary>
	public Vector3 AmbientAt( Env e, Vector3 p, Vector3 n )
	{
		var tile = Scene.First<Terrain>();
		var xz = tile.ToTile( new Vector2( p.x, p.z ) );
		if ( !CoversTile( xz ) ) return Light.SkyIrradiance( PlacedLight.WeatherAt( e, p ), n );
		var gi = Lit( e, IrradianceTile( new Vector3( xz.x, p.y, xz.y ), tile.DirToTile( new Vector2( p.x, p.z ), n ) ) * Strength, n );
		float ground = MathF.Max( tile.HeightAtTile( xz ), 0f );
		float fade = smoothstep( 20f, 60f, p.y - ground );
		if ( fade <= 0f ) return gi;
		// The open sky after the probe read (its terms are not held through the SH fetches), in this point's own night: a
		// crown 20 m up on the night side took the camera's night, the day sky over the dark ground under it.
		return mix( gi, Light.SkyIrradiance( PlacedLight.WeatherAt( e, p ), n ), fade );
	}

	/// <summary>AmbientAt for two directions at one point (Gi.Ambient for n and Gi.RoughReflection for r): one probe read.</summary>
	public GiPair AmbientPairAt( Env e, Vector3 p, Vector3 n, Vector3 r )
	{
		var tile = Scene.First<Terrain>();
		var chartXz = new Vector2( p.x, p.z );
		var xz = tile.ToTile( chartXz );
		GiPair result = new GiPair();
		if ( !CoversTile( xz ) )
		{
			var open = PlacedLight.WeatherAt( e, p );
			result.Diffuse = Light.SkyIrradiance( open, n ); result.Specular = Light.SkyIrradiance( open, r );
			return result;
		}
		var gi = IrradiancePairTile( new Vector3( xz.x, p.y, xz.y ), tile.DirToTile( chartXz, n ), tile.DirToTile( chartXz, r ) );
		result.Diffuse = Lit( e, gi.Diffuse * Strength, n );
		result.Specular = Lit( e, gi.Specular * Strength, r );
		float ground = MathF.Max( tile.HeightAtTile( xz ), 0f );
		float fade = smoothstep( 20f, 60f, p.y - ground );
		if ( fade <= 0f ) return result;
		// The open sky in this point's own night (AmbientAt).
		var sky = PlacedLight.WeatherAt( e, p );
		result.Diffuse = mix( result.Diffuse, Light.SkyIrradiance( sky, n ), fade );
		result.Specular = mix( result.Specular, Light.SkyIrradiance( sky, r ), fade );
		return result;
	}

	// The lightning flash, as Light.SkyIrradiance adds it, scaled by how much of the calm sky the probes see from here.
	static Vector3 Lit( Env e, Vector3 gi, Vector3 n )
	{
		if ( e.Lightning > 0f )
		{
			var calm = e;
			calm.Lightning = 0f;
			float open = Math.Clamp( Isl.Luma( gi ) / MathF.Max( Isl.Luma( Light.SkyIrradiance( calm, n ) ), 1e-4f ), 0f, 1f );
			gi += e.Lightning * new Vector3( 0.4f, 0.45f, 0.6f ) * open;
		}
		return gi;
	}
}

/// <summary>Diffuse ambient (normal) and rough reflection (direction) from one probe read.</summary>
public struct GiPair
{
	public Vector3 Diffuse;
	public Vector3 Specular;
}

/// <summary>Global-illumination queries for any GPU# program (materials, gameplay).</summary>
public static class Gi
{
	/// <summary>Diffuse ambient light (irradiance / pi) at a body-chart point and normal: GI where the land tile's
	/// radiance probes cover it, the analytic sky elsewhere. Multiply by albedo, like Light.SkyIrradiance.</summary>
	public static Vector3 Ambient( Env e, Vector3 p, Vector3 n ) => AmbientPair( e, p, n, n ).Diffuse;

	/// <summary>How much the land tile's systems (its probes, contact occlusion, traced reflections, baked hill shadow)
	/// apply at a body-chart point: 1 inside the tile, fading to 0 over its outer 100 m into the planet-wide ones.</summary>
	public static float TileWeight( Vector3 p )
	{
		if ( !Terrain.CameraOnTile() ) return 0f;
		var gi = Scene.First<TerrainRadiance>();
		return gi.IsValid() ? gi.CoverWeight( new Vector2( p.x, p.z ) ) : 0f;
	}

	/// <summary>The far field at a body-chart point: the world radiance cache (WorldRadiance: the camera's clipmap of
	/// traced probes) over the body-fixed planet probes, or the sky without them.</summary>
	public static GiPair FarPair( Env e, Vector3 p, Vector3 n, Vector3 r )
	{
		var far = PlanetPair( e, p, n, r );
		var cache = Scene.First<WorldRadiance>();
		return cache.IsValid() ? cache.Over( e, p, n, r, far ) : far;
	}

	/// <summary>The planet-wide far field alone: the body-fixed planet probes, or the sky without them.</summary>
	public static GiPair PlanetPair( Env e, Vector3 p, Vector3 n, Vector3 r )
	{
		GiPair result = new GiPair();
		var body = PlanetSpace.ActiveBody();
		var planet = Scene.First<PlanetRadiance>();
		if ( body.IsValid() && planet.IsValid() && planet.Covers( body ) )
		{
			var world = PlanetSpace.ToWorld( p );
			var relative = PlanetSpace.WorldToBodyRelativeIn( PlanetSpace.Frame(), world );
			result.Diffuse = planet.AmbientRelative( relative, PlanetSpace.DirectionToWorldAt( p, n, PlanetSpace.BaseRadius() ).Normal );
			result.Specular = planet.AmbientRelative( relative, PlanetSpace.DirectionToWorldAt( p, r, PlanetSpace.BaseRadius() ).Normal );
			return result;
		}
		result.Diffuse = Light.SkyIrradiance( e, n );
		result.Specular = Light.SkyIrradiance( e, r );
		return result;
	}

	/// <summary>
	/// Diffuse ambient for a receiver on or above any body (canonical point and normal), from whichever probes cover it:
	/// the land tile's where it reaches, the body-fixed planet probes beyond. Returns how much they
	/// apply (0 when none cover the point, fading out with height above the ground) and their irradiance / pi in ambient;
	/// callers blend towards their own far-field ambient with that weight.
	/// </summary>
	public static float AmbientOnBody( Env e, PlanetBody body, Vector3 canonical, Vector3 normal, out Vector3 ambient )
	{
		ambient = Vector3.Zero;
		if ( !body.IsValid() ) return 0f;
		var island = Scene.First<TerrainRadiance>();
		if ( Terrain.IsTileBody( body ) && island.IsValid() )
		{
			var chart = body.ToChart( canonical );
			var xz = new Vector2( chart.x, chart.z );
			if ( island.Covers( xz ) )
			{
				ambient = island.IrradianceOverPi( chart, body.NormalToChart( chart, normal ).Normal ) * island.Strength;
				float ground = MathF.Max( Scene.First<Terrain>().HeightAt( xz ), 0f );
				return 1f - smoothstep( 20f, 60f, chart.y - ground );
			}
		}
		var relative = body.ToRelative( canonical );
		// Beyond the tile: the body-fixed planet probes.
		var planet = Scene.First<PlanetRadiance>();
		if ( !planet.IsValid() || !planet.Covers( body ) ) return 0f;
		float far = planet.Nearness( relative );
		if ( far <= 0f ) return 0f;
		ambient = planet.AmbientRelative( relative, normal );
		return far;
	}

	/// <summary>
	/// The sky seen through the world's cloud deck from a chart point: where the ray meets the deck it shows the
	/// cloud base (grey under rain, dark at night, lit by lightning) over the clear sky, using the same 2D cover that casts
	/// the ground's cloud shadows, so a probe under a cloud sees overcast and one in a gap sees blue sky and bright edges.
	/// </summary>
	public static Vector3 ThroughClouds( Env e, Vector3 chart, Vector3 d, Vector3 sky )
	{
		float radius = PlanetSpace.Radius();
		float deck = PlanetSky.CloudMiddle( radius );
		if ( d.y < 0.015f || chart.y >= deck ) return sky;
		var body = PlanetSpace.ActiveBody();
		if ( body.IsValid() && body.Kind != 0 ) return sky;
		var q = chart + d * ((deck - chart.y) / MathF.Max( d.y, 0.05f ));
		float cover = Light.CloudCover2D( e, new Vector2( q.x, q.z ) ) * 0.85f;
		if ( cover <= 0.001f ) return sky;
		var sun = Light.SunDirection( chart );
		float night = MathF.Max( e.Night, 1f - smoothstep( -0.2f, 0.2f, sun.y ) );
		// Seen from below, a cloud is lit through its own depth: bright white when thin, dark grey when it rains.
		var day = new Vector3( 0.75f, 0.79f, 0.83f ) * mix( 1f, 0.42f, e.RainAmount ) * (0.4f + 0.6f * smoothstep( -0.05f, 0.35f, sun.y ));
		var cloud = mix( day, new Vector3( 0.015f, 0.025f, 0.045f ) * (1f - e.RainAmount * 0.4f), night );
		cloud += e.Lightning * new Vector3( 0.8f, 0.85f, 1f ) * 1.5f;
		// Far towards the horizon the deck thins into haze: keep the sky's own horizon colour there.
		cover *= smoothstep( 0.015f, 0.12f, d.y );
		return mix( sky, cloud, cover );
	}

	/// <summary>
	/// Small-scale ambient occlusion to multiply with <see cref="Ambient"/> at an island point. Where the probes cover it
	/// they already see the tree crowns, so only the props' ground contact remains (CoastalOcclusion.ContactAt); elsewhere
	/// the full coastal proxy, canopy included (Light.AmbientVisibility).
	/// </summary>
	public static float AmbientOcclusion( Vector3 p, Vector3 n )
	{
		if ( !Terrain.CameraOnTile() ) return 1f;
		var coastal = Scene.First<CoastalOcclusion>();
		if ( !coastal.IsValid() ) return 1f;
		float w = TileWeight( p );
		float outside = w < 1f ? coastal.AmbientAt( p, n ) : 1f;
		return w <= 0f ? outside : mix( outside, coastal.ContactAt( p, n ), w );
	}

	/// <summary>Rough reflections: the probes' light around the reflected direction (a wide lobe), like Light.SkyIrradiance(e, r).</summary>
	public static Vector3 RoughReflection( Env e, Vector3 p, Vector3 r ) => Ambient( e, p, r );

	/// <summary>Ambient( e, p, n ) and RoughReflection( e, p, r ) together: the probes are read once for both.</summary>
	public static GiPair AmbientPair( Env e, Vector3 p, Vector3 n, Vector3 r )
	{
		float w = TileWeight( p );
		GiPair far = new GiPair();
		if ( w < 1f ) far = FarPair( e, p, n, r );
		if ( w <= 0f ) return far;
		var near = Scene.First<TerrainRadiance>().AmbientPairAt( e, p, n, r );
		if ( w >= 1f ) return near;
		near.Diffuse = mix( far.Diffuse, near.Diffuse, w );
		near.Specular = mix( far.Specular, near.Specular, w );
		return near;
	}

	/// <summary>
	/// A traced reflection ray over the island (water, glossy surfaces): what the 2.5D scene shows along r from p, and how
	/// much of the sky behind it remains visible. Returns false (nothing found) outside the island or without GI.
	/// </summary>
	public static bool Reflection( Env e, Vector3 p, Vector3 r, float maxDistance, out Vector3 radiance, out float transmittance )
	{
		radiance = Vector3.Zero;
		transmittance = 1f;
		if ( !Terrain.CameraOnTile() ) return false;
		var gi = Scene.First<TerrainRadiance>();
		float w = gi.IsValid() ? gi.CoverWeight( new Vector2( p.x, p.z ) ) : 0f;
		if ( w <= 0f ) return false;
		bool hit;
		var tile = Scene.First<Terrain>();
		radiance = gi.TraceScene( e, tile.ToTile3( p ), tile.DirToTile( new Vector2( p.x, p.z ), r ), maxDistance, 24, false, out transmittance, out hit );
		// Towards the tile's edge the traced scene fades out (the caller's sky behind it shows through).
		radiance *= w;
		transmittance = mix( 1f, transmittance, w );
		return hit || transmittance < 0.999f;
	}
}
