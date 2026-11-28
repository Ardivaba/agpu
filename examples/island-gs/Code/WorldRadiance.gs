using static Sandbox.Gpu.Glsl;

/// <summary>
/// The world radiance cache (global-illumination plan, 3.4): radiance probes that follow the camera and work on any map
/// on any planet, so a city, a station or a cave lit through the ray scene gets its mid-range light (5-60 m: courtyards,
/// streets between facades, rooms through their windows) where the land tile's probes (TerrainRadiance) do not reach.
///
/// A clipmap of three levels of 32 x 16 x 32 probes, 2, 6 and 18 m apart, in the scene body's chart (PlanetSpace.ToLocal:
/// x, height, z). Each level's window is snapped to its spacing around the camera, so probes sit at fixed chart points
/// and never swim; the storage is toroidal (a probe's texel is its grid index modulo the window), so a moving window
/// only re-traces the probes it uncovers: every texel keeps the grid index and generation of the probe it holds, and a
/// reader (or an update) that finds another probe's data there treats it as empty. A teleport to another body changes
/// the body id, which bumps the generation: the whole cache is empty at once, nothing is cleared.
///
/// Each frame a fixed budget of 4096 probes (2048 of the fine level, 1024 of each coarser one, round-robin: every probe
/// of the fine level is refreshed within 8 frames) shoots 16 stratified rays over the sphere into the hardware ray scene
/// (props, decks, the city's traced meshes). A hit returns the light leaving it: albedo x (the sun's visibility there +
/// this cache's own previous irradiance at the hit: unlimited bounces over frames) + the lamps' light + emission
/// (ScreenRadiance.ShadeHit); a miss returns the sky through the clouds upward, and downward the tile's probes or the
/// planet-wide far field. Per probe: L1 spherical harmonics of the radiance (RGB) with a temporal blend, and a DDGI-style
/// octahedral 8 x 8 tile of mean ray distance and its RMS, so a reader rejects a probe behind a wall (Chebyshev
/// visibility), plus the share of rays that met back faces (a probe inside a building is skipped).
///
/// Reading: the finest level whose window holds the point, trilinear over its 8 probes weighted by the probes' validity,
/// visibility and wrap-shading facing, faded into the next level at a window's rim and into the far field beyond the
/// last. Gi.FarPair and PlacedLight's far ambient blend it in, so inside the land tile (Gi.TileWeight 1) nothing changes.
/// </summary>
[Title( "World Radiance" ), Category( "Island" ), Icon( "grid_4x4" ), Order( 106 ), RenderOrder( 94 )]
public sealed class WorldRadiance : GpuComponent
{
	public const int Nx = 32, Ny = 16, Nz = 32;
	public const int Levels = 3;
	public const int PerLevel = Nx * Ny * Nz;   // 16384 probes per level
	public const int Rows = Ny * Nz;            // texture rows per level (x = probe x, row = z * Ny + y)
	public const int Rays = 16;
	public const int Oct = 8;                   // the depth tile per probe
	public const int Budget = 4096;             // probes traced per frame
	public const int Share0 = 2048, Share1 = 1024, Share2 = 1024;
	public const float MaxDistance = 200f;

	[Property] public bool Active { get; set; } = true;
	[Property, Range( 0f, 2f )] public float Strength { get; set; } = 1f;
	/// <summary>Weight of a new trace in a probe's running average (the hysteresis is 1 - Blend).</summary>
	[Property, Range( 0.05f, 1f )] public float Blend { get; set; } = 0.2f;
	/// <summary>Debug views: 1 the cache's diffuse irradiance / pi at each pixel (black where it has none), 2 its coverage
	/// weight (red fine level, green middle, blue coarse), 3 the probes' back-face share along the view ray's surface.</summary>
	[Property] public int Debug { get; set; }

	// L1 SH of the incoming radiance per probe, one texture per colour channel: (L0, L1x, L1y, L1z); levels stacked.
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture ShR { get; set; } = "image:wr-sh-r:32x1536:rgba16f";
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture ShG { get; set; } = "image:wr-sh-g:32x1536:rgba16f";
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture ShB { get; set; } = "image:wr-sh-b:32x1536:rgba16f";
	/// <summary>xyz = the grid index of the probe the texel holds, w = generation + back-face share / 2.</summary>
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture Meta { get; set; } = "image:wr-meta:32x1536";
	/// <summary>Per probe an 8 x 8 octahedral tile: x = mean ray distance / MaxDistance, y = its RMS / MaxDistance.</summary>
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture Depth { get; set; } = "image:wr-depth:256x12288:rgba16f";
	/// <summary>This frame's rays (x = ray, y = probe slot): rgb radiance, w = hit distance (negative: a back face).</summary>
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture RayRadiance { get; set; } = "image:wr-rays:16x4096";

	[Local] public int Frame;
	[Local] public int BodyId = -1;
	[Local] public int Generation;
	[Local] public bool Ready;
	[Local] public int Cursor0;
	[Local] public int Cursor1;
	[Local] public int Cursor2;
	[Local] public int ProbeCount;
	[Local] public int RayCount;
	[Local] public int DepthCount;
	// The first probe (lowest grid index) of each level's window this frame.
	[Local] public Vector3Int Base0;
	[Local] public Vector3Int Base1;
	[Local] public Vector3Int Base2;

	public static float Spacing( int level ) => level == 0 ? 2f : level == 1 ? 6f : 18f;
	Vector3Int Base( int level ) => level == 0 ? Base0 : level == 1 ? Base1 : Base2;

	static Vector3Int WindowBase( Vector3 camera, int level )
	{
		var c = camera / Spacing( level );
		return new Vector3Int( (int)MathF.Floor( c.x + 0.5f ) - Nx / 2, (int)MathF.Floor( c.y + 0.5f ) - Ny / 2, (int)MathF.Floor( c.z + 0.5f ) - Nz / 2 );
	}

	protected override void OnUpdate()
	{
		ProbeCount = 0; RayCount = 0; DepthCount = 0;
		var body = PlanetSpace.ActiveBody();
		if ( !Active || !body.IsValid() ) { Ready = false; return; }
		if ( body.BodyId != BodyId )
		{
			// Another world: every texel's key is stale at once (the readers and the updates see an empty cache).
			BodyId = body.BodyId; Generation++; Frame = 0; Cursor0 = 0; Cursor1 = 0; Cursor2 = 0; Ready = false;
		}
		Frame++;
		var camera = PlanetSpace.CameraLocal();
		Base0 = WindowBase( camera, 0 ); Base1 = WindowBase( camera, 1 ); Base2 = WindowBase( camera, 2 );
		Ready = Frame > 1;
		ProbeCount = Budget;
		RayCount = Budget * Rays;
		DepthCount = Budget * Oct * Oct;
		Cursor0 = (Cursor0 + Share0) % PerLevel;
		Cursor1 = (Cursor1 + Share1) % PerLevel;
		Cursor2 = (Cursor2 + Share2) % PerLevel;
	}

	// ---- probe addressing -------------------------------------------------------------------------------------------
	static Vector2Int Texel( Vector3Int gi, int level )
	{
		int tx = ((gi.x % Nx) + Nx) % Nx, ty = ((gi.y % Ny) + Ny) % Ny, tz = ((gi.z % Nz) + Nz) % Nz;
		return new Vector2Int( tx, level * Rows + tz * Ny + ty );
	}
	static Vector3 ProbePosition( Vector3Int gi, int level ) => new Vector3( gi.x, gi.y, gi.z ) * Spacing( level );

	/// <summary>The probe a budget slot refers to this frame.</summary>
	void SlotProbe( int slot, out int level, out Vector3Int gi )
	{
		int index;
		if ( slot < Share0 ) { level = 0; index = (slot + Cursor0) % PerLevel; }
		else if ( slot < Share0 + Share1 ) { level = 1; index = (slot - Share0 + Cursor1) % PerLevel; }
		else { level = 2; index = (slot - Share0 - Share1 + Cursor2) % PerLevel; }
		var b = Base( level );
		gi = new Vector3Int( b.x + index % Nx, b.y + (index / Nx) % Ny, b.z + index / (Nx * Ny) );
	}

	/// <summary>Is the texel holding this probe's data (its grid index and this body's generation)?</summary>
	bool Holds( Vector4 meta, Vector3Int gi ) => meta.x == (float)gi.x && meta.y == (float)gi.y && meta.z == (float)gi.z && MathF.Floor( meta.w ) == (float)Generation;

	Vector2 Jitter( Vector3Int gi, int level )
	{
		var p = new Vector3( gi.x * 0.731f + level * 17.3f, gi.y * 1.37f + Frame * 0.618f, gi.z * 0.517f );
		return new Vector2( Isl.Hash13( p ), Isl.Hash13( p + new Vector3( 3.1f, 7.7f, 1.9f ) ) );
	}

	/// <summary>Stratified over the sphere: ray i takes the i-th band of height (jittered inside it) at a golden-angle azimuth.</summary>
	static Vector3 RayDirection( int i, Vector2 jitter )
	{
		float z = 1f - 2f * (i + jitter.x) / Rays;
		float r = MathF.Sqrt( MathF.Max( 1f - z * z, 0f ) );
		float phi = i * 2.39996323f + jitter.y * 6.2831853f;
		return new Vector3( r * MathF.Cos( phi ), z, r * MathF.Sin( phi ) );
	}

	static Vector2 OctEncode( Vector3 d )
	{
		float l = MathF.Abs( d.x ) + MathF.Abs( d.y ) + MathF.Abs( d.z );
		var n = d / MathF.Max( l, 1e-6f );
		if ( n.z < 0f )
		{
			float ox = (1f - MathF.Abs( n.y )) * (n.x >= 0f ? 1f : -1f);
			float oy = (1f - MathF.Abs( n.x )) * (n.y >= 0f ? 1f : -1f);
			n.x = ox; n.y = oy;
		}
		return new Vector2( n.x, n.y ) * 0.5f + 0.5f;
	}
	static Vector3 OctDecode( Vector2 f )
	{
		var n = new Vector3( f.x, f.y, 1f - MathF.Abs( f.x ) - MathF.Abs( f.y ) );
		float t = MathF.Max( -n.z, 0f );
		n.x += n.x >= 0f ? -t : t;
		n.y += n.y >= 0f ? -t : t;
		return n.Normal;
	}
	static Vector2Int DepthTexel( Vector2Int texel, Vector3 d )
	{
		var o = OctEncode( d );
		return new Vector2Int( texel.x * Oct + Math.Clamp( (int)(o.x * Oct), 0, Oct - 1 ), texel.y * Oct + Math.Clamp( (int)(o.y * Oct), 0, Oct - 1 ) );
	}

	// ---- tracing ----------------------------------------------------------------------------------------------------
	/// <summary>What a ray that met nothing within MaxDistance sees: the sky through the clouds; below the horizon the
	/// land tile's probes (they trace the heightfield, which is not in the ray scene) or the planet-wide far field.</summary>
	static Vector3 MissRadiance( Env e, Vector3 origin, Vector3 d )
	{
		if ( d.y >= 0f ) return Gi.ThroughClouds( e, origin, d, Light.SkyEnvironmentAt( e, origin, d ) );
		var tile = Scene.First<TerrainRadiance>();
		if ( tile.IsValid() && tile.Covers( new Vector2( origin.x, origin.z ) ) ) return tile.RadianceAt( origin, d ) * tile.Strength;
		return Gi.PlanetPair( e, origin, d, d ).Diffuse;
	}

	/// <summary>One thread per ray: a probe's 16 rays run side by side (TerrainRadiance.TraceRays).</summary>
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = Budget * Rays, Local = 64, Count = nameof( RayCount ) )]
	void TraceRays( uint id )
	{
		int slot = (int)(id / (uint)Rays), r = (int)(id % (uint)Rays);
		int level;
		Vector3Int gi;
		SlotProbe( slot, out level, out gi );
		var origin = ProbePosition( gi, level );
		var d = RayDirection( r, Jitter( gi, level ) );
		// The probe's own night; lightning is added when the probes are read (it outruns their refresh).
		var e = PlacedLight.WeatherAt( ScreenRadiance.Calm(), origin );
		var radiance = Vector3.Zero;
		float distance = MaxDistance;
		bool found = false;
		if ( Scene.RayTracing )
		{
			SceneHit hit = Scene.Trace( ScreenRadiance.WorldPoint( origin ), ScreenRadiance.WorldDirection( origin, d ), MaxDistance / Isl.Inch );
			if ( hit.Hit )
			{
				found = true;
				distance = MathF.Max( hit.Distance * Isl.Inch, 0.01f );
				var screen = Scene.First<ScreenRadiance>();
				var hidden = screen.IsValid() ? screen.HiddenAlbedo : new Vector3( 0.3f, 0.26f, 0.22f );
				// A back face (the inside of a wall) bounces nothing; its distance still counts, and so does its share.
				if ( hit.FrontFace ) radiance = ScreenRadiance.ShadeHit( e, hit, hidden );
				else distance = -distance;
			}
		}
		if ( !found ) radiance = MissRadiance( e, origin, d );
		if ( !(dot( radiance, radiance ) < 1e8f) ) radiance = Vector3.Zero;   // NaN or runaway
		// Lumen clamps traced radiance (MaxRayIntensity) to keep rare bright samples from flickering.
		RayRadiance.Store( new Vector2Int( r, slot ), new Vector4( min( radiance, new Vector3( 40f ) ), distance ) );
	}

	/// <summary>One thread per depth texel: the rays near its direction (a cosine-power lobe) update its mean distance and
	/// RMS; a probe traced for the first time seeds every texel with the sphere-wide mean. Runs before IntegrateProbes
	/// so both see the texel's old key.</summary>
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = Budget * Oct * Oct, Local = 64, Count = nameof( DepthCount ) )]
	void IntegrateDepth( uint id )
	{
		int slot = (int)(id / (uint)(Oct * Oct)), t = (int)(id % (uint)(Oct * Oct));
		int level;
		Vector3Int gi;
		SlotProbe( slot, out level, out gi );
		var texel = Texel( gi, level );
		var jitter = Jitter( gi, level );
		var dir = OctDecode( (new Vector2( t % Oct, t / Oct ) + 0.5f) / Oct * 2f - 1f );
		float wsum = 0f, m = 0f, m2 = 0f, all = 0f, all2 = 0f;
		for ( int r = 0; r < Rays; r++ )
		{
			Vector4 ray = RayRadiance.Load( new Vector2Int( r, slot ) );
			float dist = MathF.Abs( ray.w );
			float w = MathF.Pow( MathF.Max( dot( dir, RayDirection( r, jitter ) ), 0f ), 50f );
			wsum += w; m += w * dist; m2 += w * dist * dist;
			all += dist; all2 += dist * dist;
		}
		var at = new Vector2Int( texel.x * Oct + t % Oct, texel.y * Oct + t / Oct );
		bool fresh = !Holds( Meta.Load( texel ), gi );
		if ( fresh )
		{
			Depth.Store( at, new Vector4( all / Rays / MaxDistance, MathF.Sqrt( all2 / Rays ) / MaxDistance, 0f, 1f ) );
			return;
		}
		if ( wsum < 1e-3f ) return;   // no ray near this direction this time: keep the texel
		Vector4 old = Depth.Load( at );
		var now = new Vector2( m / wsum / MaxDistance, MathF.Sqrt( m2 / wsum ) / MaxDistance );
		var next = mix( new Vector2( old.x, old.y ), now, Blend );
		Depth.Store( at, new Vector4( next.x, next.y, 0f, 1f ) );
	}

	[Kernel( Stage = KernelStage.AfterOpaque, Threads = Budget, Local = 64, Count = nameof( ProbeCount ) )]
	void IntegrateProbes( uint id )
	{
		int slot = (int)id;
		int level;
		Vector3Int gi;
		SlotProbe( slot, out level, out gi );
		var texel = Texel( gi, level );
		var jitter = Jitter( gi, level );
		var c0 = Vector3.Zero; var cx = Vector3.Zero; var cy = Vector3.Zero; var cz = Vector3.Zero;
		float backfaces = 0f;
		for ( int r = 0; r < Rays; r++ )
		{
			Vector4 sample = RayRadiance.Load( new Vector2Int( r, slot ) );
			var radiance = new Vector3( sample.x, sample.y, sample.z );
			var d = RayDirection( r, jitter );
			c0 += radiance; cx += radiance * d.x; cy += radiance * d.y; cz += radiance * d.z;
			if ( sample.w < 0f ) backfaces += 1f;
		}
		// Projection onto real SH (Y00 = 0.282095, Y1 = 0.488603 * xyz) with uniform sphere weights 4 pi / N.
		float w0 = 0.282095f * 12.5663706f / Rays, w1 = 0.488603f * 12.5663706f / Rays;
		c0 *= w0; cx *= w1; cy *= w1; cz *= w1;
		Vector4 meta = Meta.Load( texel );
		bool fresh = !Holds( meta, gi );
		float blend = fresh ? 1f : Blend;
		float inside = backfaces / Rays;
		if ( !fresh ) inside = mix( fract( meta.w ) * 2f, inside, Blend );
		Vector4 oldR = fresh ? Vector4.Zero : ShR.Load( texel );
		Vector4 oldG = fresh ? Vector4.Zero : ShG.Load( texel );
		Vector4 oldB = fresh ? Vector4.Zero : ShB.Load( texel );
		ShR.Store( texel, mix( oldR, new Vector4( c0.x, cx.x, cy.x, cz.x ), blend ) );
		ShG.Store( texel, mix( oldG, new Vector4( c0.y, cx.y, cy.y, cz.y ), blend ) );
		ShB.Store( texel, mix( oldB, new Vector4( c0.z, cx.z, cy.z, cz.z ), blend ) );
		Meta.Store( texel, new Vector4( gi.x, gi.y, gi.z, Generation + Math.Clamp( inside, 0f, 0.998f ) * 0.5f ) );
	}

	// ---- reading ---------------------------------------------------------------------------------------------------
	/// <summary>
	/// One level's SH at a chart point: the 8 probes around it, trilinear x validity (the texel holds this probe, the
	/// probe is not inside geometry) x wrap-shading facing x Chebyshev visibility from the probe's depth tile. Returns the
	/// level's weight: 0 outside its window or with no usable probe, fading in over the window's outer two cells.
	/// </summary>
	float ReadLevel( int level, Vector3 p, Vector3 n, out Vector4 shR, out Vector4 shG, out Vector4 shB )
	{
		shR = Vector4.Zero; shG = Vector4.Zero; shB = Vector4.Zero;
		float s = Spacing( level );
		var b = Base( level );
		// Off the surface along the normal (DDGI's normal bias) so the visibility test does not reject the probes of the
		// surface's own cell, and the trilinear cell is the one in front of the surface.
		var biased = p + n * (0.25f * s);
		var g = biased / s - new Vector3( b.x, b.y, b.z );
		var g0 = floor( g );
		if ( g0.x < 0f || g0.y < 0f || g0.z < 0f || g0.x >= Nx - 1 || g0.y >= Ny - 1 || g0.z >= Nz - 1 ) return 0f;
		var f = g - g0;
		var c0 = new Vector3Int( b.x + (int)g0.x, b.y + (int)g0.y, b.z + (int)g0.z );
		float wsum = 0f;
		float bias2 = 0.05f * s * 0.05f * s;
		for ( int k = 0; k < 8; k++ )
		{
			int ox = k & 1, oy = (k >> 1) & 1, oz = k >> 2;
			var gi = new Vector3Int( c0.x + ox, c0.y + oy, c0.z + oz );
			var texel = Texel( gi, level );
			Vector4 meta = Meta.Load( texel );
			if ( !Holds( meta, gi ) ) continue;
			float valid = 1f - smoothstep( 0.4f, 0.6f, fract( meta.w ) * 2f );
			if ( valid <= 0f ) continue;
			float tri = (ox == 1 ? f.x : 1f - f.x) * (oy == 1 ? f.y : 1f - f.y) * (oz == 1 ? f.z : 1f - f.z);
			var probe = ProbePosition( gi, level );
			// A probe behind the surface counts little (wrap shading keeps the result smooth across a cell).
			float facing = (dot( (probe - p).Normal, n ) + 1f) * 0.5f;
			facing = facing * facing + 0.2f;
			// Chebyshev: how likely is it that the probe sees this far in this direction?
			var fromProbe = biased - probe;
			float dist = fromProbe.Length;
			Vector4 depth = Depth.Load( DepthTexel( texel, fromProbe / MathF.Max( dist, 1e-4f ) ) );
			float mean = depth.x * MaxDistance, rms = depth.y * MaxDistance;
			float variance = MathF.Max( rms * rms - mean * mean, 0f ) + bias2;
			float visibility = 1f;
			if ( dist > mean )
			{
				float v = variance / (variance + (dist - mean) * (dist - mean));
				visibility = MathF.Max( v * v * v, 0.001f );
			}
			float w = tri * valid * facing * visibility;
			if ( w <= 1e-6f ) continue;
			Vector4 pr = ShR.Load( texel ); Vector4 pg = ShG.Load( texel ); Vector4 pb = ShB.Load( texel );
			shR += pr * w; shG += pg * w; shB += pb * w;
			wsum += w;
		}
		if ( wsum < 1e-5f ) return 0f;
		shR /= wsum; shG /= wsum; shB /= wsum;
		float rim = MathF.Min( MathF.Min( MathF.Min( g.x, Nx - 1 - g.x ), MathF.Min( g.y, Ny - 1 - g.y ) ), MathF.Min( g.z, Nz - 1 - g.z ) );
		return smoothstep( 0f, 2f, rim );
	}

	/// <summary>The cache's SH at a point, fine level first, each level filling what the finer ones left; returns the
	/// total weight (what the caller's far field fills the rest with).</summary>
	float ReadSh( Vector3 p, Vector3 n, out Vector4 shR, out Vector4 shG, out Vector4 shB )
	{
		shR = Vector4.Zero; shG = Vector4.Zero; shB = Vector4.Zero;
		float remaining = 1f;
		for ( int level = 0; level < Levels && remaining > 0.002f; level++ )
		{
			Vector4 lr; Vector4 lg; Vector4 lb;
			float wl = ReadLevel( level, p, n, out lr, out lg, out lb );
			if ( wl <= 0f ) continue;
			float take = wl * remaining;
			shR += lr * take; shG += lg * take; shB += lb * take;
			remaining *= 1f - wl;
		}
		return 1f - remaining;
	}

	/// <summary>Irradiance / pi from L1 SH (Ramamoorthi & Hanrahan) for normal n.</summary>
	static Vector3 Irradiance( Vector4 r, Vector4 g, Vector4 b, Vector3 n )
	{
		var basis = new Vector4( 0.282095f, 0.325735f * n.x, 0.325735f * n.y, 0.325735f * n.z );
		return max( new Vector3( dot( r, basis ), dot( g, basis ), dot( b, basis ) ), Vector3.Zero );
	}
	/// <summary>Radiance from direction d (the smooth L1 reconstruction).</summary>
	static Vector3 Radiance( Vector4 r, Vector4 g, Vector4 b, Vector3 d )
	{
		var basis = new Vector4( 0.282095f, 0.488603f * d.x, 0.488603f * d.y, 0.488603f * d.z );
		return max( new Vector3( dot( r, basis ), dot( g, basis ), dot( b, basis ) ), Vector3.Zero );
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

	/// <summary>
	/// The far field with the cache over it: diffuse ambient for normal n and the rough reflection for direction r
	/// (irradiance / pi) at a body-chart point, the far field showing through where the cache has no probes.
	/// </summary>
	public GiPair Over( Env e, Vector3 p, Vector3 n, Vector3 r, GiPair far )
	{
		if ( !Active || !Ready ) return far;
		Vector4 shR; Vector4 shG; Vector4 shB;
		float w = ReadSh( p, n, out shR, out shG, out shB );
		if ( w <= 0f ) return far;
		// The cache's SH are already scaled by w (the far field fills 1 - w).
		far.Diffuse = far.Diffuse * (1f - w) + Lit( e, Irradiance( shR, shG, shB, n ) * Strength, n );
		far.Specular = far.Specular * (1f - w) + Lit( e, Irradiance( shR, shG, shB, r ) * Strength, r );
		return far;
	}

	/// <summary>The cache's radiance from direction d at a chart point over a far-field radiance (what a material's
	/// ambient already holds that way: the screen probes' baseline).</summary>
	public Vector3 RadianceOver( Env e, Vector3 p, Vector3 d, Vector3 far )
	{
		if ( !Active || !Ready ) return far;
		Vector4 shR; Vector4 shG; Vector4 shB;
		float w = ReadSh( p, d, out shR, out shG, out shB );
		if ( w <= 0f ) return far;
		return far * (1f - w) + Radiance( shR, shG, shB, d ) * Strength;
	}

	// ---- debug ------------------------------------------------------------------------------------------------------
	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		if ( Debug <= 0 || !Ready || px.Depth > 1e29f ) return px.Color;
		var p = ScreenRadiance.ChartPoint( px.WorldPosition );
		var n = ScreenRadiance.ChartDirection( p, Scene.Normal.Sample( px.Uv ) );
		if ( Debug == 2 )
		{
			var c = Vector3.Zero;
			for ( int level = 0; level < Levels; level++ )
			{
				Vector4 lr; Vector4 lg; Vector4 lb;
				float wl = ReadLevel( level, p, n, out lr, out lg, out lb );
				if ( level == 0 ) c.x = wl; else if ( level == 1 ) c.y = wl; else c.z = wl;
			}
			return new Color( c.x, c.y, c.z, px.Color.a );
		}
		if ( Debug == 3 )
		{
			var gi = new Vector3Int( (int)MathF.Floor( p.x / Spacing( 0 ) + 0.5f ), (int)MathF.Floor( p.y / Spacing( 0 ) + 0.5f ), (int)MathF.Floor( p.z / Spacing( 0 ) + 0.5f ) );
			Vector4 meta = Meta.Load( Texel( gi, 0 ) );
			float inside = Holds( meta, gi ) ? fract( meta.w ) * 2f : -1f;
			return inside < 0f ? new Color( 0f, 0f, 0.3f, px.Color.a ) : new Color( inside, 1f - inside, 0f, px.Color.a );
		}
		GiPair none = new GiPair();
		var shown = Over( Weather.Read(), p, n, n, none ).Diffuse;
		return new Color( shown.x, shown.y, shown.z, px.Color.a );
	}
}
