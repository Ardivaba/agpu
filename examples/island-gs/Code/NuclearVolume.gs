using static Sandbox.Gpu.Glsl;

// The blast as a volume. The phases follow the real event (Glasstone & Dolan), a megaton-class detonation at the
// miniature world's scale: the double flash (the fireball dims behind its own shocked air, then brightens to its
// second maximum near a second), breakaway (the shock runs ahead as a refracting shell, the condensation dome behind
// it), the white-hot fireball cooling through yellow and orange while Rayleigh-Taylor cauliflower tears its surface,
// buoyant rise into a toroidal vortex that rolls over for a minute, the stem the afterwinds draw up, the base surge
// of a surface burst, the glow dying inside the roll by half a minute, the cap whitening with condensation.
//
// Rendering: every blast owns a region of shared atlases and marches only the screen rectangle its bound sphere
// covers, at a resolution chosen from that rectangle (supersampled when small): a blast seen from orbit is as crisp
// as one filling the screen, and the cost is bounded by the tile, never the screen. A coarse shape-only pass finds
// where matter lies along each ray; the fine pass marches only that interval with detail from a baked periodic noise
// atlas (billowed value noise for the cauliflower, inverted Worley for the lobes), band-limited by the texel's world
// footprint. Lighting: blackbody emission by temperature, soot that reflects nothing while hot, the sun through four
// exponential shadow taps with three multiple-scattering octaves, the fireball as the cloud's own lamp, sky ambient.
// The shock front is an analytic thin-shell refraction line (schlieren), not a screen warp.
public sealed partial class NuclearWarhead
{
	const int AtlasSize = 1024, CoarseAtlas = 256, NoiseSize = 128, NoiseSlice = 130, NoiseAtlasW = 2080, NoiseAtlasH = 1040;
	const int FineSteps = 48, CoarseSteps = 24;
	// Two atlases: the march alternates between them (VolumePhase) and reprojects the texels not its turn from the other.
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture VolumeTiles { get; set; } = "image:nuclear-tiles:1024x1024:rgba16f";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture VolumeTilesB { get; set; } = "image:nuclear-tiles-b:1024x1024:rgba16f";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture VolumeTileDepth { get; set; } = "image:nuclear-tile-depth:1024x1024";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture VolumeTileDepthB { get; set; } = "image:nuclear-tile-depth-b:1024x1024";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture VolumeCoarse { get; set; } = "image:nuclear-coarse:256x256";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture VolumeNoise { get; set; } = "image:nuclear-noise:2080x1040:rgba16f";
	[Local] public int VolumeWorkCount;
	[Local] public int CoarseWorkCount;
	[Local] public int NoiseWorkCount;
	[Local] int NoiseBaked;
	[Local] public bool VolumeReady;
	[Local] public Vector2 RectMin;      // the blast's screen rectangle (uv, 0..1)
	[Local] public Vector2 RectSize;
	[Local] public float RectPixels;     // its larger side in screen pixels
	[Local] public int TileX;            // the tile's origin and size in the atlas
	[Local] public int TileY;
	[Local] public int TileW;
	[Local] public int TileH;
	[Local] public int CoarseX;
	[Local] public int CoarseY;
	[Local] public int CoarseW;
	[Local] public int CoarseH;
	// Temporal: the march's turn pattern (every texel while the fireball grows fast, a checker after, a quarter once
	// the cloud rolls slowly); the other texels reproject from the previous frame's atlas by view direction.
	[Local] public int VolumePhase;
	[Local] public int VolumeFrame;
	[Local] public int MarchRate;
	[Local] public bool PrevReady;
	[Local] Vector3 PrevEye;
	[Local] Vector3 PrevForward;
	[Local] Vector3 PrevRight;
	[Local] Vector3 PrevUp;
	[Local] float PrevZoom;
	[Local] float PrevAspect;
	[Local] Vector2 PrevRectMin;
	[Local] Vector2 PrevRectSize;
	[Local] int PrevTileX;
	[Local] int PrevTileY;
	[Local] int PrevTileW;
	[Local] int PrevTileH;
	[Local] Vector3 VolumeEye;
	[Local] Vector3 VolumeForward;
	[Local] Vector3 VolumeRight;
	[Local] Vector3 VolumeCameraUp;
	[Local] float VolumeZoom;
	[Local] float VolumeAspect;
	[Local] Vector3 VolumeAxisX;
	[Local] Vector3 VolumeAxisZ;
	[Local] Vector3 VolumeSun;
	[Local] Vector3 VolumeBoundCenter;
	[Local] float VolumeBoundRadius;
	[Local] float VolumeScale;
	[Local] float VolumeAir;
	[Local] float VolumeCoupling;
	[Local] float VolumeAge;
	[Local] float VolumeFade;
	[Local] float FireMax;            // the fireball's maximum radius (the unit of every cloud length)
	[Local] float FireR;              // the fireball's radius now
	[Local] float FireWeight;         // the fireball part's presence (it becomes the torus)
	[Local] float CapHeight;          // the cloud centre's height over the burst
	[Local] float CapR;               // the cap's radius
	[Local] float TorusWeight;        // the torus and dome's presence
	[Local] float StemR;
	[Local] float StemWeight;
	[Local] float SkirtR;
	[Local] float SkirtHeight;
	[Local] float SkirtWeight;
	[Local] float WaveR;              // the dust ring the shock front kicks up as it runs over the ground
	[Local] float WaveTube;
	[Local] float WaveWeight;
	[Local] float Condensed;          // the cap top's condensation whitening
	[Local] float CoreHeat;           // the fireball's surface temperature (K-like)
	[Local] Vector2 VolumeRoll;       // the vortex ring's roll (cos, sin)
	[Local] float StemDraft;          // how far the stem's dust has drafted up (metres)
	[Local] float ShellRadius;        // the shock front
	[Local] float ShellWidth;
	[Local] float DomeRadius;         // the condensation dome
	[Local] Vector3 VolumeSunColor;
	[Local] Vector3 VolumeAmbient;
	[Local] Vector3 VolumeFireLight;

	// ---- the timeline (real seconds, the megaton look; lengths in units of the fireball's maximum radius) ------------
	/// <summary>The fireball's radius: Sedov-Taylor growth to breakaway at 72 ms (0.62 of the maximum), then the slow
	/// crawl R ~ t^0.1 to the maximum at about nine seconds.</summary>
	public static float FireballGrowth( float age, float maximum )
	{
		float breakAge = 0.072f, breakRadius = 0.62f * maximum;
		if ( age <= 0f ) return 0f;
		if ( age < breakAge ) return breakRadius * pow( age / breakAge, 0.4f );
		return min( breakRadius * pow( age / breakAge, 0.1f ), maximum );
	}
	/// <summary>The fireball's apparent surface temperature: the first flash, the minimum at 52 ms behind the opaque
	/// shocked air, the second maximum (7700 K) at 0.87 s, then the power-law cooling.</summary>
	public static float CoreTemperature( float age )
	{
		float dipAge = 0.052f, peakAge = 0.87f;
		if ( age < dipAge ) return mix( 8000f, 3000f, smoothstep( 0.008f, dipAge, age ) );
		if ( age < peakAge ) return mix( 3000f, 7700f, smoothstep( dipAge, peakAge, age ) );
		return max( 7700f * pow( age / peakAge, -0.4f ), 600f );
	}
	/// <summary>The thermal pulse's radiant power relative to the second maximum: the brief first pulse, then the
	/// bell of the second (0.6 at half the peak time, 0.35 at 2.5x, 0.12 at 5x, 0.04 at 10x).</summary>
	public static float ThermalPulse( float age )
	{
		if ( age <= 0f ) return 0f;
		float first = 0.7f * exp( -age / 0.012f );
		float tau = max( age / 0.87f, 0.001f );
		float width = tau < 1f ? 0.9f : 1.2f;
		float l = log( tau ) / width;
		return first + exp( -l * l );
	}
	/// <summary>Blackbody colour (linear rgb, white about 6500 K) of a temperature, 1000..12000 K.</summary>
	static Vector3 Blackbody( float kelvin )
	{
		float t = log2( clamp( kelvin, 1000f, 12000f ) / 1000f );
		var c = new Vector3( 1f, 0.09f, 0f );
		c = mix( c, new Vector3( 1f, 0.26f, 0.02f ), clamp( t / 0.585f, 0f, 1f ) );
		c = mix( c, new Vector3( 1f, 0.46f, 0.11f ), clamp( (t - 0.585f) / 0.555f, 0f, 1f ) );
		c = mix( c, new Vector3( 1f, 0.69f, 0.34f ), clamp( (t - 1.14f) / 0.58f, 0f, 1f ) );
		c = mix( c, new Vector3( 1f, 0.9f, 0.72f ), clamp( (t - 1.72f) / 0.6f, 0f, 1f ) );
		c = mix( c, new Vector3( 0.93f, 0.96f, 1f ), clamp( (t - 2.32f) / 0.58f, 0f, 1f ) );
		c = mix( c, new Vector3( 0.76f, 0.86f, 1f ), clamp( (t - 2.9f) / 0.56f, 0f, 1f ) );
		return c;
	}
	/// <summary>Scene-linear radiance of hot matter: Stefan-Boltzmann's fourth power, 16 at the second maximum (just
	/// under the tonemapper's clip: the fireball is white without fogging the frame with bloom), an orange 0.3 by ten
	/// seconds, embers by half a minute.</summary>
	static Vector3 Incandescence( float kelvin )
	{
		float t = clamp( kelvin, 500f, 12000f ) / 7700f;
		return Blackbody( kelvin ) * (t * t * t * t * 16f);
	}

	/// <summary>Called by the simulation's OnUpdate after preparing the current rendered blast transform.</summary>
	void PrepareVolume()
	{
		// The noise atlas is baked once, by slot zero, before any blast.
		NoiseWorkCount = Slot == 0 && NoiseBaked == 0 ? NoiseAtlasW * NoiseAtlasH : 0;
		if ( Slot == 0 && NoiseBaked == 0 ) NoiseBaked = 1;
		// Last frame's atlas and camera become the history this frame's march reprojects from.
		PrevReady = VolumeReady && VolumeWorkCount > 0;
		PrevEye = VolumeEye; PrevForward = VolumeForward; PrevRight = VolumeRight; PrevUp = VolumeCameraUp;
		PrevZoom = VolumeZoom; PrevAspect = VolumeAspect;
		PrevRectMin = RectMin; PrevRectSize = RectSize;
		PrevTileX = TileX; PrevTileY = TileY; PrevTileW = TileW; PrevTileH = TileH;
		VolumePhase = 1 - VolumePhase;
		VolumeFrame++;
		VolumeWorkCount = 0; CoarseWorkCount = 0;
		VolumeReady = false;
		if ( Stage != 2 || VolumeHidden || RenderAge < 0f || VisualScale <= 0f ) return;
		MarchRate = RenderAge < 1.5f ? 1 : RenderAge < 10f ? 2 : 4;
		VolumeAge = RenderAge;
		VolumeFade = 1f - smoothstep( Lifetime - 30f, Lifetime, VolumeAge );
		VolumeScale = max( VisualScale, 0.05f );
		VolumeAir = clamp( AirDensity, 0f, 1f );
		VolumeCoupling = clamp( SurfaceCoupling, 0f, 1f );
		float air = sqrt( VolumeAir );
		FireMax = VolumeScale * 55f;
		FireR = max( FireballGrowth( VolumeAge, FireMax ), VolumeScale * 0.5f );
		FireWeight = 1f - smoothstep( 5f, 14f, VolumeAge );
		// Buoyant rise from about three seconds: 1.4 radii up by ten seconds, 4.4 by thirty, 7 by a minute.
		CapHeight = FireMax * 9.8f * (1f - exp( -max( VolumeAge - 2.5f, 0f ) / 45f )) * air;
		CapR = FireMax * max( 1f, 0.3f + 0.085f * VolumeAge );
		TorusWeight = smoothstep( 5f, 16f, VolumeAge ) * air;
		// The stem: a surface burst's dust column from two seconds, an airburst's thin late one from twenty.
		StemR = CapR * mix( 0.2f, 0.45f, VolumeCoupling );
		StemWeight = max( smoothstep( 1.5f, 4f, VolumeAge ) * VolumeCoupling, smoothstep( 20f, 40f, VolumeAge ) * 0.7f ) * air;
		StemDraft = VolumeScale * 9f * VolumeAge;
		// The base surge: the ground dust the afterwinds and the shock throw up, out to 1.6 radii, a low rolling ring
		// from a second or two, lifting into the stem's base later.
		SkirtR = min( ShockRadius() * 0.5f, FireMax * 1.6f ) * VolumeCoupling;
		SkirtHeight = SkirtR * 0.08f + FireMax * 0.5f * smoothstep( 5f, 30f, VolumeAge );
		SkirtWeight = smoothstep( 1.2f, 3.5f, VolumeAge ) * (1f - smoothstep( 45f, 90f, VolumeAge )) * VolumeCoupling * air;
		// The shock's dust ring: the Mach stem throws the ground up just behind the front for the first seconds.
		WaveR = ShockRadius() * 0.96f;
		WaveTube = max( VolumeScale * 3f, WaveR * 0.07f );
		WaveWeight = smoothstep( 0.08f, 0.3f, VolumeAge ) * (1f - smoothstep( 2.5f, 4.5f, VolumeAge )) * smoothstep( 0.2f, 0.8f, VolumeCoupling ) * air;
		Condensed = smoothstep( 50f, 110f, VolumeAge );
		CoreHeat = CoreTemperature( VolumeAge );
		float rollAngle = VolumeAge * 6.2831853f / 30f;
		VolumeRoll = new Vector2( cos( rollAngle ), sin( rollAngle ) );
		ShellRadius = ShockRadius();
		ShellWidth = max( VolumeScale * 2f, ShellRadius * 0.012f );
		DomeRadius = ShellRadius * 0.9f;
		// The bound sphere: every part with its displacement.
		float top = CapHeight + CapR * 0.6f + FireR * 1.35f * FireWeight;
		float wide = max( max( CapR * 1.35f, FireR * 1.35f ), SkirtR * 1.3f );
		if ( WaveWeight > 0.001f ) wide = max( wide, WaveR + WaveTube * 2f );
		float bottom = -BurstAltitude * max( StemWeight, SkirtWeight ) - VolumeScale * 2f;
		float centreY = (top + bottom) * 0.5f;
		VolumeBoundCenter = RenderCenter + RenderUp * centreY;
		VolumeBoundRadius = sqrt( wide * wide + (top - centreY) * (top - centreY) ) + VolumeScale * 2f;
		VolumeAxisX = normalize( cross( RenderUp, abs( RenderUp.y ) < 0.95f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 1f, 0f, 0f ) ) );
		VolumeAxisZ = normalize( cross( VolumeAxisX, RenderUp ) );
		VolumeSun = new Vector3( dot( Isl.SunDir, VolumeAxisX ), dot( Isl.SunDir, RenderUp ), dot( Isl.SunDir, VolumeAxisZ ) );
		var environment = Weather.Read();
		environment = PlacedLight.WeatherAt( environment, PlanetSpace.ToLocal( RenderCenter ) );
		VolumeSunColor = Light.SunColor( environment ) * smoothstep( -0.04f, 0.02f, Light.SunDirection( PlanetSpace.ToLocal( RenderCenter ) ).y );
		VolumeAmbient = mix( new Vector3( 0.15f, 0.2f, 0.27f ), new Vector3( 0.018f, 0.028f, 0.046f ), environment.Night );
		VolumeFireLight = FlashIntensity();
		// The camera and the blast's screen rectangle (the kernel re-reads the final camera; the rectangle is padded).
		var camera = Camera.Main.WorldRotation;
		VolumeEye = Isl.FromSbox( Camera.Main.WorldPosition );
		VolumeForward = Isl.DirFromSbox( camera.Forward );
		VolumeRight = -Isl.DirFromSbox( camera.Left );
		VolumeCameraUp = Isl.DirFromSbox( camera.Up );
		VolumeZoom = 1f / tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		VolumeAspect = iResolution.x / max( iResolution.y, 1f );
		Vector2 rectMin, rectMax;
		if ( !ScreenRectangle( out rectMin, out rectMax ) ) return;
		var pad = new Vector2( 2f / max( iResolution.x, 1f ), 2f / max( iResolution.y, 1f ) ) + (rectMax - rectMin) * 0.06f;
		rectMin = clamp( rectMin - pad, new Vector2( 0f ), new Vector2( 1f ) );
		rectMax = clamp( rectMax + pad, new Vector2( 0f ), new Vector2( 1f ) );
		RectMin = rectMin; RectSize = rectMax - rectMin;
		if ( RectSize.x <= 0.0005f || RectSize.y <= 0.0005f ) return;
		var pixels = RectSize * new Vector2( iResolution.x, iResolution.y );
		RectPixels = max( pixels.x, pixels.y );
		int blasts = 0;
		foreach ( var blast in Scene.All<NuclearWarhead>() )
		{
			if ( blast.Active && blast.Stage == 2 && blast.VisualScale > 0f ) blasts++;
		}
		int tileSize = blasts <= 1 ? AtlasSize : AtlasSize / 2;
		// Supersample small blasts (two texels per pixel below 256 px), never below 32 texels, never above the tile.
		float supersample = RectPixels < 256f ? 2f : 1f;
		TileW = Math.Clamp( (int)ceil( pixels.x * supersample ), 32, tileSize );
		TileH = Math.Clamp( (int)ceil( pixels.y * supersample ), 32, tileSize );
		TileX = blasts <= 1 ? 0 : (Slot & 1) * (AtlasSize / 2);
		TileY = blasts <= 1 ? 0 : (Slot >> 1) * (AtlasSize / 2);
		CoarseW = max( TileW / 4, 8 ); CoarseH = max( TileH / 4, 8 );
		CoarseX = TileX / 4; CoarseY = TileY / 4;
		VolumeWorkCount = TileW * TileH;
		CoarseWorkCount = CoarseW * CoarseH;
	}

	/// <summary>The bound sphere's rectangle on the screen (uv), from the tangent directions in each axis.</summary>
	bool ScreenRectangle( out Vector2 rectMin, out Vector2 rectMax )
	{
		var delta = VolumeBoundCenter - VolumeEye;
		var view = new Vector3( dot( delta, VolumeRight ), dot( delta, VolumeCameraUp ), dot( delta, VolumeForward ) );
		float r = VolumeBoundRadius;
		rectMin = new Vector2( 0f ); rectMax = new Vector2( 1f );
		if ( dot( view, view ) <= r * r ) return true;   // the eye inside: the whole screen
		if ( view.z + r <= 0f ) return false;             // entirely behind the camera
		float dx = sqrt( view.x * view.x + view.z * view.z ), dy = sqrt( view.y * view.y + view.z * view.z );
		float ax = atan( view.x, view.z ), ay = atan( view.y, view.z );
		float sx = dx > r ? asin( r / dx ) : 1.5707963f, sy = dy > r ? asin( r / dy ) : 1.5707963f;
		float x0 = ax - sx, x1 = ax + sx, y0 = ay - sy, y1 = ay + sy;
		float limit = 1.55f;
		float u0 = x0 <= -limit ? -1f : x0 >= limit ? 1f : tan( x0 ) * VolumeZoom / VolumeAspect;
		float u1 = x1 <= -limit ? -1f : x1 >= limit ? 1f : tan( x1 ) * VolumeZoom / VolumeAspect;
		float v0 = y0 <= -limit ? -1f : y0 >= limit ? 1f : tan( y0 ) * VolumeZoom;
		float v1 = y1 <= -limit ? -1f : y1 >= limit ? 1f : tan( y1 ) * VolumeZoom;
		rectMin = new Vector2( (clamp( u0, -1f, 1f ) + 1f) * 0.5f, (clamp( v0, -1f, 1f ) + 1f) * 0.5f );
		rectMax = new Vector2( (clamp( u1, -1f, 1f ) + 1f) * 0.5f, (clamp( v1, -1f, 1f ) + 1f) * 0.5f );
		return rectMax.x > rectMin.x && rectMax.y > rectMin.y;
	}

	Vector3 VolumeLocal( Vector3 world )
	{
		var delta = world - RenderCenter;
		return new Vector3( dot( delta, VolumeAxisX ), dot( delta, RenderUp ), dot( delta, VolumeAxisZ ) );
	}
	bool VolumeSpan( Vector3 origin, Vector3 direction, out float first, out float last )
	{
		var delta = origin - VolumeBoundCenter;
		float b = dot( delta, direction ), c = dot( delta, delta ) - VolumeBoundRadius * VolumeBoundRadius;
		float discriminant = b * b - c;
		first = 0f; last = 0f;
		if ( discriminant <= 0f ) return false;
		float root = sqrt( discriminant );
		first = max( -b - root, 0f ); last = -b + root;
		return last > first;
	}

	// ---- the periodic noise atlas ----------------------------------------------------------------------------------
	static Vector3 Wrap( Vector3 v, float period ) => v - floor( v / period ) * period;
	/// <summary>Periodic value noise (the lattice wraps at the period).</summary>
	static float PeriodicNoise( Vector3 p, float period, float seed )
	{
		var i = floor( p );
		var f = fract( p );
		var u = f * f * (3f - 2f * f);
		var i0 = Wrap( i, period ) + seed;
		var i1 = Wrap( i + 1f, period ) + seed;
		float a = Isl.Hash13( new Vector3( i0.x, i0.y, i0.z ) ), b = Isl.Hash13( new Vector3( i1.x, i0.y, i0.z ) );
		float c = Isl.Hash13( new Vector3( i0.x, i1.y, i0.z ) ), d = Isl.Hash13( new Vector3( i1.x, i1.y, i0.z ) );
		float e = Isl.Hash13( new Vector3( i0.x, i0.y, i1.z ) ), g = Isl.Hash13( new Vector3( i1.x, i0.y, i1.z ) );
		float h = Isl.Hash13( new Vector3( i0.x, i1.y, i1.z ) ), k = Isl.Hash13( new Vector3( i1.x, i1.y, i1.z ) );
		return mix( mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y ), mix( mix( e, g, u.x ), mix( h, k, u.x ), u.y ), u.z );
	}
	/// <summary>Periodic Worley F1 (the nearest of 27 cells' feature points), 0 at a point, about 1 between.</summary>
	static float PeriodicWorley( Vector3 p, float cells, float seed )
	{
		var q = p * cells;
		var i = floor( q );
		var f = fract( q );
		float nearest = 4f;
		for ( int dz = -1; dz <= 1; dz++ )
		{
			for ( int dy = -1; dy <= 1; dy++ )
			{
				for ( int dx = -1; dx <= 1; dx++ )
				{
					var offset = new Vector3( dx, dy, dz );
					var cell = Wrap( i + offset, cells ) + seed;
					var feature = new Vector3( Isl.Hash13( cell ), Isl.Hash13( cell + 17.1f ), Isl.Hash13( cell + 41.7f ) );
					var toFeature = offset + feature - f;
					nearest = min( nearest, dot( toFeature, toFeature ) );
				}
			}
		}
		return clamp( sqrt( nearest ) * 1.15f, 0f, 1f );
	}
	[Kernel( Threads = NoiseAtlasW * NoiseAtlasH, Local = 64, Stage = KernelStage.Frame, Count = nameof( NoiseWorkCount ) )]
	void BakeNoise( uint id )
	{
		var texel = new Vector2Int( (int)(id % (uint)NoiseAtlasW), (int)(id / (uint)NoiseAtlasW) );
		int sliceX = texel.x / NoiseSlice, sliceY = texel.y / NoiseSlice;
		int slice = sliceY * (NoiseAtlasW / NoiseSlice) + sliceX;
		if ( slice >= NoiseSize ) { VolumeNoise.Store( texel, Vector4.Zero ); return; }
		// A one-texel wrapped border round each slice: bilinear taps never cross into a neighbour.
		int x = ((texel.x - sliceX * NoiseSlice) - 1 + NoiseSize) % NoiseSize;
		int y = ((texel.y - sliceY * NoiseSlice) - 1 + NoiseSize) % NoiseSize;
		var p = new Vector3( x + 0.5f, y + 0.5f, slice + 0.5f ) / NoiseSize;   // 0..1, periodic
		// Billowed value noise (1 - |2n - 1|): rounded lobes meeting in creases. Coarse octaves (4, 8 per period)
		// and fine ones (16, 32) in separate channels so the march can drop the fine ones by footprint.
		float coarse = (1f - abs( PeriodicNoise( p * 4f, 4f, 3f ) * 2f - 1f )) * 0.667f + (1f - abs( PeriodicNoise( p * 8f, 8f, 11f ) * 2f - 1f )) * 0.333f;
		float fine = (1f - abs( PeriodicNoise( p * 16f, 16f, 23f ) * 2f - 1f )) * 0.667f + (1f - abs( PeriodicNoise( p * 32f, 32f, 37f ) * 2f - 1f )) * 0.333f;
		// Inverted Worley: the cells between the creases (two octaves).
		float cells = (1f - PeriodicWorley( p, 5f, 5f )) * 0.7f + (1f - PeriodicWorley( p, 10f, 13f )) * 0.3f;
		// A low-frequency warp source.
		float warp = PeriodicNoise( p * 2f, 2f, 29f ) * 0.6f + PeriodicNoise( p * 4f + 0.37f, 4f, 31f ) * 0.4f;
		VolumeNoise.Store( texel, new Vector4( coarse, fine, cells, warp ) );
	}
	/// <summary>The atlas at a periodic point (unit period): two bilinear slices blended along z.</summary>
	Vector4 NoiseAt( Vector3 p )
	{
		var f = fract( p );
		float z = f.z * NoiseSize;
		int z0 = (int)floor( z );
		int z1 = (z0 + 1) % NoiseSize;
		float zf = z - z0;
		var inSlice = new Vector2( f.x, f.y ) * NoiseSize + 1f;   // 1..129 inside the bordered slice
		var atlas = new Vector2( NoiseAtlasW, NoiseAtlasH );
		var origin0 = new Vector2( (z0 % (NoiseAtlasW / NoiseSlice)) * NoiseSlice, (z0 / (NoiseAtlasW / NoiseSlice)) * NoiseSlice );
		var origin1 = new Vector2( (z1 % (NoiseAtlasW / NoiseSlice)) * NoiseSlice, (z1 / (NoiseAtlasW / NoiseSlice)) * NoiseSlice );
		Vector4 a = VolumeNoise.SampleLinear( (origin0 + inSlice) / atlas );
		Vector4 b = VolumeNoise.SampleLinear( (origin1 + inSlice) / atlas );
		return mix( a, b, zf );
	}

	// ---- the shape --------------------------------------------------------------------------------------------------
	/// <summary>The parts' signed distances at a local point: x the fireball, y the torus and dome, z the stem, w the
	/// base surge (metres; absent parts far positive).</summary>
	Vector4 PartDistances( Vector3 p )
	{
		float radial = new Vector2( p.x, p.z ).Length;
		float far = 1e6f;
		float fire = FireWeight > 0.001f ? (p - new Vector3( 0f, CapHeight, 0f )).Length - FireR : far;
		float torus = far;
		if ( TorusWeight > 0.001f )
		{
			float tube = new Vector2( radial - CapR * 0.6f, p.y - CapHeight ).Length - CapR * 0.4f;
			var domeP = new Vector2( radial / (CapR * 0.75f), (p.y - CapHeight - CapR * 0.1f) / (CapR * 0.45f) );
			float dome = (domeP.Length - 1f) * CapR * 0.45f;
			torus = min( tube, dome );
		}
		float stem = far;
		if ( StemWeight > 0.001f )
		{
			float ground = -BurstAltitude;
			float fraction = clamp( (p.y - ground) / max( CapHeight - ground, 1f ), 0f, 1f );
			float width = StemR * (0.85f + 0.3f * fraction * fraction);
			stem = max( radial - width, max( ground - p.y, p.y - CapHeight ) );
		}
		float skirt = far;
		if ( SkirtWeight > 0.001f && SkirtR > 0.01f )
		{
			float ground = -BurstAltitude;
			float roll = new Vector2( radial - SkirtR * 0.78f, p.y - ground - SkirtHeight ).Length - SkirtR * 0.2f;
			float sheet = max( radial - SkirtR * 0.8f, max( ground - p.y, p.y - ground - SkirtR * 0.1f ) );
			skirt = min( roll, sheet );
		}
		if ( WaveWeight > 0.001f ) skirt = min( skirt, WaveDistance( radial, p.y ) );
		return new Vector4( fire, torus, stem, skirt );
	}
	float WaveDistance( float radial, float y )
	{
		return new Vector2( radial - WaveR, y + BurstAltitude - WaveTube * 0.6f ).Length - WaveTube;
	}
	/// <summary>Each part's size: its displacement amplitude and noise period scale with it.</summary>
	Vector4 PartSizes() => new Vector4( FireR, CapR, max( StemR, VolumeScale ), max( SkirtR * 0.5f, VolumeScale ) );
	/// <summary>A conservative distance to any part's displaced envelope (0 inside).</summary>
	float VolumeFreeDistance( Vector3 p )
	{
		var d = PartDistances( p );
		var s = PartSizes();
		float free = min( min( d.x - s.x * 0.35f, d.y - s.y * 0.35f ), min( d.z - s.z * 0.35f, d.w - s.w * 0.35f ) );
		return max( free, 0f );
	}
	/// <summary>The noise domain of a local point for a part: the cap unrolled round its vortex ring (the detail rides
	/// the roll-over), the stem drafting upward, the base surge spreading.</summary>
	Vector3 NoiseDomain( Vector3 p, int part )
	{
		float radial = max( new Vector2( p.x, p.z ).Length, 0.001f );
		if ( part <= 1 )
		{
			var meridian = new Vector2( radial - CapR * 0.6f, p.y - CapHeight );
			var rolled = new Vector2( meridian.x * VolumeRoll.x - meridian.y * VolumeRoll.y, meridian.x * VolumeRoll.y + meridian.y * VolumeRoll.x );
			// Re-embedded at a radius that never collapses onto the axis (a collapsed ring would band the noise).
			float rolledRadius = max( CapR * 0.6f + rolled.x * 0.6f, CapR * 0.3f );
			return new Vector3( p.x / radial * rolledRadius, rolled.y, p.z / radial * rolledRadius ) / CapR;
		}
		if ( part == 2 ) return new Vector3( p.x, p.y - StemDraft, p.z ) / max( StemR * 2f, VolumeScale );
		if ( part == 4 ) return new Vector3( p.x, p.y - VolumeAge * VolumeScale * 4f, p.z ) / max( WaveTube * 4f, VolumeScale );
		return new Vector3( p.x, p.y - VolumeAge * VolumeScale * 2f, p.z ) / max( SkirtR * 0.7f, VolumeScale );
	}

	/// <summary>The volume at a local point: x extinction (per metre), y temperature (K-like, 0 when cold), z the
	/// interior (0 at the surface, 1 deep), w the detail; the albedo through out. footprint: the texel's world size.</summary>
	Vector4 Field( Vector3 p, float footprint, out Vector3 albedo, out int part, out float free )
	{
		albedo = new Vector3( 0.25f );
		free = 0f;
		var d = PartDistances( p );
		var sizes = PartSizes();
		// The nearest part (by the envelope) defines the material.
		part = 0; float nearest = d.x; float size = sizes.x;
		if ( d.y - sizes.y * 0.35f < nearest - size * 0.35f ) { part = 1; nearest = d.y; size = sizes.y; }
		if ( d.z - sizes.z * 0.35f < nearest - size * 0.35f ) { part = 2; nearest = d.z; size = sizes.z; }
		if ( d.w - sizes.w * 0.35f < nearest - size * 0.35f ) { part = 3; nearest = d.w; size = sizes.w; }
		// The shock's dust ring is its own part: thin, its own displacement and noise period.
		if ( part == 3 && WaveWeight > 0.001f && WaveDistance( new Vector2( p.x, p.z ).Length, p.y ) <= nearest + 0.001f ) { part = 4; size = WaveTube * 2.5f; }
		float amplitude = size * 0.3f;
		if ( nearest > amplitude + size * 0.05f ) { free = nearest - amplitude - size * 0.05f; return Vector4.Zero; }
		// Detail from the atlas, band-limited: the fine octaves fade out when a texel spans them, the coarse ones after.
		var q = NoiseDomain( p, part );
		var warpSample = NoiseAt( q * 0.5f + new Vector3( 0.13f, 0.41f, 0.77f ) );
		var warp = new Vector3( warpSample.w - 0.5f, warpSample.x - 0.5f, warpSample.z - 0.5f );
		var n = NoiseAt( q + warp * 0.35f );
		float period = part <= 1 ? CapR : part == 2 ? max( StemR * 2f, VolumeScale ) : part == 4 ? max( WaveTube * 4f, VolumeScale ) : max( SkirtR * 0.7f, VolumeScale );
		float fineWeight = 1f - smoothstep( period / 32f, period / 12f, footprint * 2f );
		float coarseWeight = 1f - smoothstep( period / 8f, period / 3f, footprint * 2f );
		float detail = (n.x * 0.6f + n.y * 0.4f * fineWeight) * 0.6f + n.z * 0.4f;
		float displaced = nearest + amplitude * (0.5f - detail) * 2f * coarseWeight;
		float edge = size * 0.06f;
		float density = clamp( -displaced / edge, 0f, 1f );
		if ( density <= 0.001f ) return Vector4.Zero;
		float weight = part == 0 ? FireWeight : part == 1 ? TorusWeight : part == 2 ? StemWeight : part == 4 ? WaveWeight : SkirtWeight;
		density *= weight * VolumeFade;
		float interior = clamp( -displaced / (size * 0.5f), 0f, 1f );
		// Temperature: the fireball's surface at the core heat, hotter deeper and in the lobes; the torus keeps its heat
		// in the tube; the stem and the base surge are cold dust.
		float temperature = 0f;
		if ( part == 0 ) temperature = CoreHeat * (0.9f + 0.1f * interior) * (0.85f + 0.3f * detail);
		else if ( part == 1 ) temperature = CoreHeat * (0.45f + 0.55f * interior) * (0.75f + 0.5f * detail) * (1f - Condensed);
		// Albedo: soot and nitrogen dioxide in the cloud (brown-red, grey in the creases), ground dust in the stem
		// and the surge (white spray and steam over water), condensation white on the cap top as it cools.
		float water = WaterFraction * VolumeCoupling;
		var cloud = mix( new Vector3( 0.2f, 0.17f, 0.15f ), new Vector3( 0.42f, 0.27f, 0.17f ), clamp( detail * 1.4f - 0.2f, 0f, 1f ) );
		var dust = mix( new Vector3( 0.46f, 0.36f, 0.26f ), new Vector3( 0.9f, 0.92f, 0.94f ), water );
		albedo = part <= 1 ? cloud : dust;
		if ( part == 1 ) albedo = mix( albedo, new Vector3( 0.9f, 0.91f, 0.93f ), Condensed * smoothstep( CapHeight, CapHeight + CapR * 0.4f, p.y ) );
		if ( part <= 1 ) albedo = mix( albedo, new Vector3( 0.88f, 0.9f, 0.93f ), water * 0.5f * (1f - FireWeight) );
		// Hot matter is soot and glowing gas: it reflects almost nothing.
		albedo *= 1f - 0.92f * smoothstep( 1100f, 2600f, temperature );
		float extinction = density * (part == 0 ? 0.3f : part == 1 ? 0.22f : part == 2 ? 0.12f : part == 4 ? 0.4f : 0.14f) / VolumeScale;
		return new Vector4( extinction, temperature, interior, detail );
	}
	/// <summary>The undisplaced parts' density (0..1) for shadow and ambient estimates: no noise.</summary>
	float ShapeDensity( Vector3 p )
	{
		var d = PartDistances( p );
		var s = PartSizes();
		float fire = clamp( -d.x / (s.x * 0.1f), 0f, 1f ) * FireWeight;
		float torus = clamp( -d.y / (s.y * 0.1f), 0f, 1f ) * TorusWeight;
		float stem = clamp( -d.z / (s.z * 0.1f), 0f, 1f ) * StemWeight;
		float skirt = clamp( -d.w / (s.w * 0.1f), 0f, 1f ) * max( SkirtWeight, WaveWeight );
		return max( max( fire, torus ), max( stem, skirt ) );
	}
	/// <summary>The light the fireball throws onto a point of the cloud (the stem and the underside glow from within).</summary>
	Vector3 FireLightAt( Vector3 local )
	{
		if ( VolumeAge > 25f ) return Vector3.Zero;
		var fireCentre = new Vector3( 0f, CapHeight, 0f );
		var toFire = fireCentre - local;
		float d2 = dot( toFire, toFire );
		float d = sqrt( max( d2, 0.01f ) );
		if ( d < FireR * 0.9f ) return VolumeFireLight / max( FireR * FireR, 1f );
		var step = toFire / d * max( (d - FireR) * 0.45f, VolumeScale );
		float optical = (ShapeDensity( local + step ) + ShapeDensity( local + step * 2f )) * step.Length * 0.08f / VolumeScale;
		return VolumeFireLight * exp( -optical ) / (d2 + FireR * FireR * 0.5f);
	}
	static float HenyeyGreenstein( float cosine, float g )
	{
		float g2 = g * g;
		return (1f - g2) / (4f * 3.14159265f * pow( max( 1f + g2 - 2f * g * cosine, 0.0001f ), 1.5f ));
	}

	// ---- the march ----------------------------------------------------------------------------------------------------
	void CameraBasis( out Vector3 eye, out Vector3 forward, out Vector3 right, out Vector3 up, out float zoom, out float aspect )
	{
		var camera = Camera.Main.WorldRotation;
		eye = Isl.FromSbox( Camera.Main.WorldPosition );
		forward = Isl.DirFromSbox( camera.Forward );
		right = -Isl.DirFromSbox( camera.Left );
		up = Isl.DirFromSbox( camera.Up );
		zoom = 1f / tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		aspect = iResolution.x / max( iResolution.y, 1f );
	}
	/// <summary>Where matter lies along each coarse texel's ray: the envelope's first and last depth, no noise.</summary>
	[Kernel( Threads = CoarseAtlas * CoarseAtlas, Local = 64, Stage = KernelStage.Frame, Count = nameof( CoarseWorkCount ) )]
	void MarchCoarse( uint id )
	{
		Vector3 eye, forward, right, up; float zoom, aspect;
		CameraBasis( out eye, out forward, out right, out up, out zoom, out aspect );
		var pixel = new Vector2Int( (int)(id % (uint)CoarseW), (int)(id / (uint)CoarseW) );
		var uv = RectMin + (new Vector2( pixel.x, pixel.y ) + 0.5f) / new Vector2( CoarseW, CoarseH ) * RectSize;
		var screen = (uv * 2f - 1f) * new Vector2( aspect, 1f );
		var direction = normalize( forward * zoom + right * screen.x + up * screen.y );
		var destination = pixel + new Vector2Int( CoarseX, CoarseY );
		float first, last;
		if ( !VolumeSpan( eye, direction, out first, out last ) ) { VolumeCoarse.Store( destination, Vector4.Zero ); return; }
		float step = (last - first) / CoarseSteps;
		float entry = 1e30f, exit = -1f;
		float t = first + step * 0.5f;
		for ( int i = 0; i < CoarseSteps; i++ )
		{
			float free = VolumeFreeDistance( VolumeLocal( eye + direction * t ) );
			if ( free <= 0f ) { entry = min( entry, t - step ); exit = max( exit, t + step ); }
			t += max( step, free * 0.9f );
			if ( t > last ) break;
		}
		if ( exit < 0f ) { VolumeCoarse.Store( destination, Vector4.Zero ); return; }
		VolumeCoarse.Store( destination, new Vector4( max( entry, first ), min( exit, last ), 1f, 0f ) );
	}
	/// <summary>The fine march of a tile texel over the interval its coarse neighbourhood found.</summary>
	[Kernel( Threads = AtlasSize * AtlasSize, Local = 64, Stage = KernelStage.Frame, Count = nameof( VolumeWorkCount ) )]
	void MarchFine( uint id )
	{
		Vector3 eye, forward, right, up; float zoom, aspect;
		CameraBasis( out eye, out forward, out right, out up, out zoom, out aspect );
		if ( id == 0u )
		{
			VolumeEye = eye; VolumeForward = forward; VolumeRight = right; VolumeCameraUp = up;
			VolumeZoom = zoom; VolumeAspect = aspect;
			VolumeReady = true;
		}
		var pixel = new Vector2Int( (int)(id % (uint)TileW), (int)(id / (uint)TileW) );
		var destination = pixel + new Vector2Int( TileX, TileY );
		// The ray through the texel (a fixed sub-texel offset: no boiling).
		var jitter = new Vector2( Isl.Hash12( new Vector2( pixel.x, pixel.y ) + 0.37f ), Isl.Hash12( new Vector2( pixel.y, pixel.x ) + 7.1f ) );
		var uv = RectMin + (new Vector2( pixel.x, pixel.y ) + jitter) / new Vector2( TileW, TileH ) * RectSize;
		var screen = (uv * 2f - 1f) * new Vector2( aspect, 1f );
		var direction = normalize( forward * zoom + right * screen.x + up * screen.y );
		// Not this texel's turn: reproject last frame's atlas along the same view direction when the history holds it.
		bool turn = MarchRate <= 1 || (MarchRate == 2 ? ((pixel.x + pixel.y) & 1) == (VolumeFrame & 1) : ((pixel.x & 1) + 2 * (pixel.y & 1)) == (VolumeFrame & 3));
		if ( !turn && PrevReady && (eye - PrevEye).Length < 3f )
		{
			float facing = dot( direction, PrevForward );
			if ( facing > 1e-3f )
			{
				var ps = new Vector2( dot( direction, PrevRight ), dot( direction, PrevUp ) ) / facing * PrevZoom;
				var puv = (ps / new Vector2( PrevAspect, 1f ) + 1f) * 0.5f;
				var ptile = (puv - PrevRectMin) / max( PrevRectSize, new Vector2( 0.00001f ) );
				var pmargin = new Vector2( 1f / PrevTileW, 1f / PrevTileH );
				if ( ptile.x >= pmargin.x && ptile.y >= pmargin.y && ptile.x <= 1f - pmargin.x && ptile.y <= 1f - pmargin.y )
				{
					var ptexel = (ptile * new Vector2( PrevTileW, PrevTileH ) + new Vector2( PrevTileX, PrevTileY )) / AtlasSize;
					Vector4 previousTile = VolumePhase == 0 ? VolumeTilesB.SampleLinear( ptexel ) : VolumeTiles.SampleLinear( ptexel );
					Vector4 previousDepth = VolumePhase == 0 ? VolumeTileDepthB.SampleLinear( ptexel ) : VolumeTileDepth.SampleLinear( ptexel );
					StoreTile( destination, previousTile, previousDepth );
					return;
				}
			}
		}
		// The coarse neighbourhood's interval.
		int cx = pixel.x * CoarseW / TileW, cy = pixel.y * CoarseH / TileH;
		float entry = 1e30f, exit = -1f;
		for ( int oy = -1; oy <= 1; oy++ )
		{
			for ( int ox = -1; ox <= 1; ox++ )
			{
				int sx = Math.Clamp( cx + ox, 0, CoarseW - 1 ), sy = Math.Clamp( cy + oy, 0, CoarseH - 1 );
				var coarse = VolumeCoarse.SampleLinear( (new Vector2( CoarseX + sx, CoarseY + sy ) + 0.5f) / CoarseAtlas ).Rgb;
				if ( coarse.z > 0.5f ) { entry = min( entry, coarse.x ); exit = max( exit, coarse.y ); }
			}
		}
		var transparent = new Vector4( 0f, 0f, 0f, 1f );
		if ( exit < 0f ) { StoreTile( destination, transparent, Vector4.Zero ); return; }
		float span = exit - entry;
		float step = span / FineSteps;
		float t = entry + step * Isl.Hash12( new Vector2( pixel.x, pixel.y ) * 1.7f + 3.3f );
		float texelAngle = RectSize.x / TileW * 2f * aspect / zoom;   // radians per tile texel
		float forwardSun = dot( direction, Isl.SunDir );
		// Dual-lobe Henyey-Greenstein: the silver lining forward, a wide lobe for the lit face.
		float phase = 0.6f * HenyeyGreenstein( forwardSun, 0.72f ) + 0.4f * HenyeyGreenstein( forwardSun, -0.25f );
		float phase2 = 0.6f * HenyeyGreenstein( forwardSun, 0.36f ) + 0.4f * HenyeyGreenstein( forwardSun, -0.125f );
		float phase3 = 0.6f * HenyeyGreenstein( forwardSun, 0.18f ) + 0.4f * HenyeyGreenstein( forwardSun, -0.0625f );
		float transmission = 1f;
		var radiance = Vector3.Zero;
		float firstMatter = -1f, lastMatter = -1f, median = -1f;
		float lightStep = max( CapR * 0.08f, VolumeScale * 1.5f );
		// The lights are evaluated every second matter step and held (the shape changes slowly along a step).
		int matterSteps = 0;
		float sunLight = 0f, sunward = 0.5f;
		var fireLight = Vector3.Zero;
		for ( int i = 0; i < FineSteps; i++ )
		{
			if ( t > exit || transmission <= 0.01f ) break;
			var world = eye + direction * t;
			var local = VolumeLocal( world );
			Vector3 albedo;
			int part;
			float free;
			var field = Field( local, t * texelAngle, out albedo, out part, out free );
			if ( field.x > 0.00001f )
			{
				if ( firstMatter < 0f ) firstMatter = t;
				lastMatter = t;
				if ( (matterSteps & 1) == 0 )
				{
					// The sun through the cloud: four exponential taps of the shape, the creases shaded by a detail tap;
					// three multiple-scattering octaves (Wrenninge) so thick cloud keeps a glow.
					float optical = 0f;
					float reach = lightStep;
					for ( int k = 0; k < 4; k++ )
					{
						optical += ShapeDensity( local + VolumeSun * reach ) * reach * 0.14f / VolumeScale;
						reach *= 2f;
					}
					sunward = NoiseAt( NoiseDomain( local + VolumeSun * (lightStep * 0.6f), part ) ).x;
					sunLight = exp( -optical ) * phase + 0.5f * exp( -optical * 0.5f ) * phase2 + 0.25f * exp( -optical * 0.25f ) * phase3;
					fireLight = FireLightAt( local );
				}
				matterSteps++;
				float crevice = clamp( 1f - max( sunward - field.w, 0f ) * 4f, 0.15f, 1f );
				float powder = 1f - exp( -field.x * step * 2f );
				var scattering = albedo * (VolumeSunColor * sunLight * crevice * (0.5f + 0.5f * powder) * 3.14159265f
					+ VolumeAmbient * (0.35f + 0.65f * (1f - field.z)) * (0.6f + 0.4f * crevice)
					+ fireLight * (0.6f + 0.4f * powder) / 3.14159265f);
				var emission = field.y > 650f ? Incandescence( field.y ) : Vector3.Zero;
				float segment = exp( -field.x * step );
				radiance += transmission * (scattering + emission) * (1f - segment);
				transmission *= segment;
				if ( median < 0f && transmission <= 0.5f ) median = t;
				t += step;
			}
			else t += max( step, free * 0.9f );   // empty: leap to the nearest envelope
		}
		if ( median < 0f ) median = lastMatter;
		StoreTile( destination, new Vector4( radiance, transmission ), new Vector4( max( firstMatter, 0f ), max( lastMatter, 0f ), max( median, 0f ), firstMatter >= 0f ? 1f : 0f ) );
	}
	void StoreTile( Vector2Int destination, Vector4 tile, Vector4 depth )
	{
		if ( VolumePhase == 0 ) { VolumeTiles.Store( destination, tile ); VolumeTileDepth.Store( destination, depth ); }
		else { VolumeTilesB.Store( destination, tile ); VolumeTileDepthB.Store( destination, depth ); }
	}

	// ---- compositing --------------------------------------------------------------------------------------------------
	bool TileUv( Vector2 uv, out Vector2 tileUv )
	{
		tileUv = (uv - RectMin) / max( RectSize, new Vector2( 0.00001f ) );
		return tileUv.x >= 0f && tileUv.y >= 0f && tileUv.x <= 1f && tileUv.y <= 1f;
	}
	Vector4 TileSample( Vector2 tileUv, out Vector4 depth )
	{
		var size = new Vector2( TileW, TileH );
		var texel = clamp( tileUv * size, new Vector2( 0.5f ), size - 0.5f ) + new Vector2( TileX, TileY );
		var atlas = new Vector2( AtlasSize, AtlasSize );
		if ( VolumePhase == 0 )
		{
			depth = VolumeTileDepth.SampleLinear( texel / atlas );
			return VolumeTiles.SampleLinear( texel / atlas );
		}
		depth = VolumeTileDepthB.SampleLinear( texel / atlas );
		return VolumeTilesB.SampleLinear( texel / atlas );
	}
	/// <summary>Non-overlapping blast layers sort by this per-ray entry, never scene/entity order.</summary>
	public float VolumeEntry( Vector3 origin, Vector3 direction, float stop )
	{
		if ( Stage != 2 || !VolumeReady || VolumeWorkCount == 0 || (origin - VolumeEye).Length > 0.25f ) return -1f;
		float first, last;
		return VolumeSpan( origin, direction, out first, out last ) && first < stop ? first : -1f;
	}
	/// <summary>Premultiplied scene-linear radiance and transmission up to the opaque depth; transparent is (0,0,0,1).</summary>
	public Vector4 VolumeLayer( Vector2 uv, Vector3 origin, Vector3 direction, float stop )
	{
		var transparent = new Vector4( 0f, 0f, 0f, 1f );
		if ( Stage != 2 || !VolumeReady || VolumeWorkCount == 0 ) return transparent;
		if ( (origin - VolumeEye).Length > 0.25f ) return transparent;
		Vector2 tileUv;
		if ( !TileUv( uv, out tileUv ) ) return transparent;
		Vector4 depth;
		Vector4 tile;
		if ( RectPixels < 3f )
		{
			// A sub-pixel blast: the tile's mean, scaled by the rectangle's share of the pixel (energy, not a texel).
			tile = Vector4.Zero; depth = Vector4.Zero;
			for ( int y = 0; y < 4; y++ )
			{
				for ( int x = 0; x < 4; x++ )
				{
					Vector4 tapDepth;
					var tap = TileSample( new Vector2( (x + 0.5f) / 4f, (y + 0.5f) / 4f ), out tapDepth );
					tile += tap / 16f; depth += tapDepth / 16f;
				}
			}
			float share = clamp( RectPixels * RectPixels, 0f, 1f );
			tile = new Vector4( new Vector3( tile.x, tile.y, tile.z ) * share, mix( 1f, tile.w, share ) );
		}
		else tile = TileSample( tileUv, out depth );
		if ( depth.w < 0.5f || tile.w >= 0.9999f ) return transparent;
		if ( stop <= depth.x ) return transparent;
		// The opaque surface inside the cloud: the soft fraction of the transmission along the matter.
		float fraction = clamp( (stop - depth.x) / max( depth.y - depth.x, 0.01f ), 0f, 1f );
		float transmission = pow( max( tile.w, 0.00001f ), fraction );
		float amount = (1f - transmission) / max( 1f - tile.w, 0.00001f );
		var radiance = new Vector3( tile.x, tile.y, tile.z ) * amount;
		var sky = Scene.First<Sky>();
		var frontCloud = Vector3.Zero;
		var cloudTransmission = Vector3.One;
		if ( sky.IsValid() )
		{
			// Scene colour already contains the sky's clouds: keep the part in front of the blast over it.
			float reach = min( depth.z > 0f ? depth.z : depth.x, stop );
			frontCloud = sky.CloudOver( Vector3.Zero, direction, reach );
			cloudTransmission = clamp( sky.CloudOver( Vector3.One, direction, reach ) - frontCloud, Vector3.Zero, Vector3.One );
		}
		return new Vector4( radiance * cloudTransmission + frontCloud * (1f - transmission), transmission );
	}

	/// <summary>The shock front: the thin shell of compressed air bends the line of sight where it grazes the shell,
	/// a lens line a few pixels wide (schlieren: a bright and a dark edge), nothing elsewhere. The condensation dome
	/// behind it (humid air in the suction phase) for two seconds, an analytic shell. And the flash's veiling glare.</summary>
	Vector3 ScreenShock( Vector3 color, Vector2 uv, Vector3 origin, Vector3 direction, float stop )
	{
		if ( Stage != 2 || VolumeHidden || VolumeWorkCount == 0 ) return color;
		var toBlast = RenderCenter - origin;
		float distance = max( toBlast.Length, 0.01f );
		var blastDirection = toBlast / distance;
		float along = dot( toBlast, direction );
		float impact = (toBlast - direction * along).Length;
		float shellR = ShellRadius, h = ShellWidth;
		// The density jump behind the front: strong near the fireball, weakening as the front runs out.
		float jump = clamp( 3f * pow( FireMax / max( shellR, FireMax ), 1.5f ), 0.02f, 3f ) * VolumeAir;
		float deltaN = 0.000277f * jump;   // Gladstone-Dale for air
		bool outside = distance > shellR;
		if ( along > 0f && outside && impact < shellR && jump > 0.03f && VolumeAge < 12f )
		{
			float nearCrossing = along - sqrt( max( shellR * shellR - impact * impact, 0f ) );
			if ( stop > nearCrossing )
			{
				// The optical path through the shell and its gradient across the sight line: the deflection.
				float db = max( distance * Render.PixelAngle, 0.01f );
				float deflection0 = ShellDeflection( impact, shellR, h, deltaN );
				float deflectionIn = ShellDeflection( impact - db, shellR, h, deltaN );
				float deflectionOut = ShellDeflection( impact + db, shellR, h, deltaN );
				float pixels = clamp( deflection0 / Render.PixelAngle, -4f, 4f );
				var centre = Scene.ToScreen( Isl.ToSbox( RenderCenter ) );
				var radial = uv - centre;
				float length = max( radial.Length, 0.001f );
				var offset = radial / length * pixels / new Vector2( iResolution.x, iResolution.y );
				color = Scene.Color.Sample( clamp( uv + offset, new Vector2( 0.001f ), new Vector2( 0.999f ) ) ).Rgb;
				// Schlieren: the gradient of the deflection reads as a bright/dark pair.
				float gradient = clamp( (deflectionOut - deflectionIn) / Render.PixelAngle * 0.08f, -0.35f, 0.35f );
				color *= 1f + gradient;
			}
		}
		// The condensation dome.
		float dome = smoothstep( 0.15f, 0.4f, VolumeAge ) * (1f - smoothstep( 1.2f, 2.2f, VolumeAge )) * smoothstep( 0.35f, 0.8f, VolumeAir );
		float domeR = DomeRadius, domeWidth = max( VolumeScale * 2f, domeR * 0.025f );
		if ( dome > 0.002f && distance > domeR && along > 0f && impact < domeR )
		{
			float chord = sqrt( max( domeR * domeR - impact * impact, 0.0001f ) );
			float entry = along - chord;
			var crossing = origin + direction * entry;
			float aboveGround = smoothstep( -VolumeScale * 2f, VolumeScale * 6f, dot( crossing - RenderCenter, RenderUp ) + BurstAltitude );
			if ( stop > entry && aboveGround > 0.001f )
			{
				// A thin veil, seen mostly at its limb where the path through the shell is long.
				float path = domeWidth * domeR / max( chord, domeWidth * 0.5f );
				float veil = (1f - exp( -path * 0.02f / VolumeScale )) * dome * aboveGround;
				var veilColor = new Vector3( 0.86f, 0.88f, 0.9f ) * (VolumeSunColor * 0.28f + VolumeAmbient * 0.9f);
				color = mix( color, veilColor, clamp( veil * 0.4f, 0f, 0.4f ) );
			}
		}
		// The flash's veiling glare: the fireball's light scattered in the lens, strongest looking at it.
		float pulse = ThermalPulse( VolumeAge );
		if ( pulse > 0.01f )
		{
			// A halo round the fireball (the lens), not a frame-wide veil: the exposure's drop and the bloom carry the flash.
			float lobe = pow( max( dot( direction, blastDirection ), 0f ), 24f );
			float luma = Isl.Luma( VolumeFireLight ) / (distance * distance + 2500f);
			float behind = stop < distance - FireR ? 0.3f : 1f;
			float glare = luma * (0.01f + 1.2f * lobe) * behind * exp( -VolumeAge * 3f );
			color += Blackbody( CoreHeat ) * min( glare, 4f );
		}
		return color;
	}
	/// <summary>The sight line's deflection (radians) across a thin spherical shell of index excess deltaN at impact
	/// parameter b: the gradient of the optical path through the shell, diverging at the limb.</summary>
	static float ShellDeflection( float b, float radius, float width, float deltaN )
	{
		float inner = radius - width;
		float outerChord = b < radius ? sqrt( max( radius * radius - b * b, 0.0001f ) ) : 0f;
		float innerChord = b < inner ? sqrt( max( inner * inner - b * b, 0.0001f ) ) : 0f;
		// d(path)/db with path = 2 (outerChord - innerChord), each chord's derivative -b / chord, bounded by the width.
		float dOuter = b < radius ? -b / max( outerChord, width * 0.5f ) : 0f;
		float dInner = b < inner ? -b / max( innerChord, width * 0.5f ) : 0f;
		return deltaN * 2f * (dOuter - dInner);
	}

	[Draw]
	Color DrawVolume( in ScreenPixel pixel )
	{
		// Exactly one active instance composites the pool. Inactive slot zero must not suppress live slots.
		if ( Stage != 2 || !VolumeReady || VolumeWorkCount == 0 ) return pixel.Color;
		foreach ( var blast in Scene.All<NuclearWarhead>() )
		{
			if ( blast.Stage == 2 && blast.VolumeReady && blast.VolumeWorkCount > 0 && blast.Slot < Slot ) return pixel.Color;
		}
		var color = pixel.Color.Rgb;
		var origin = Isl.FromSbox( Render.CameraPosition );
		var direction = normalize( Isl.DirFromSbox( pixel.ViewDir ) );
		float stop = pixel.Depth * Isl.Inch;
		foreach ( var blast in Scene.All<NuclearWarhead>() ) color = blast.ScreenShock( color, pixel.Uv, origin, direction, stop );
		float previousEntry = 1e30f;
		int previousSlot = 2147483647;
		int layerIndexTrips = 1;   // raised to 4 by the first iteration: a runtime trip count, never unrolled
		for ( int layerIndex = 0; layerIndex < layerIndexTrips; layerIndex++ )
		{
			layerIndexTrips = 4;
			float entry = -1f;
			int slot = -1;
			foreach ( var blast in Scene.All<NuclearWarhead>() )
			{
				float candidate = blast.VolumeEntry( origin, direction, stop );
				bool follows = candidate < previousEntry || (candidate == previousEntry && blast.Slot < previousSlot);
				if ( candidate >= 0f && follows && (candidate > entry || (candidate == entry && blast.Slot > slot)) )
				{
					entry = candidate;
					slot = blast.Slot;
				}
			}
			if ( slot < 0 ) break;
			foreach ( var blast in Scene.All<NuclearWarhead>() )
			{
				if ( blast.Slot != slot ) continue;
				var layer = blast.VolumeLayer( pixel.Uv, origin, direction, stop );
				color = color * layer.w + new Vector3( layer.x, layer.y, layer.z );
			}
			previousEntry = entry;
			previousSlot = slot;
		}
		return new Color( color.x, color.y, color.z, pixel.Color.a );
	}
}
