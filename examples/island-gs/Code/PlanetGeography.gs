using static Sandbox.Gpu.Glsl;

/// <summary>Immutable lookup inputs for one ray or surface query; never retained across frames or body changes.</summary>
public struct PlanetGeographyQuery
{
	public PlanetGeography Owner;
	public PlanetGlobeTerrain Surface;
	public float Radius;
	public float Threshold;
	public int Seed;
	public int BodyKind; // the body's kind (not named Kind: PlanetBody and Prop field macros would rename it)
	public int Style;
	public float HeightLimit;
	/// <summary>The body carries the scene's authored land (PlanetBody.AuthoredLand): its heights within 450 m of the
	/// chart's +Y pole come from the authored functions (content, like a hand-made heightmap).</summary>
	public bool AuthoredLand;
	public bool Cached;
	public bool RenderReady;
	public float CacheBlend; // DetailBlend at preparation; not named after the field, whose program macro would rename it
	public Vector3 Pole; // the body's unit spin axis (the climate of the pre-bake fallback)
}

/// <summary>Deterministic continents and island chains, sampled on the base globe independently of its render fold.</summary>
[Title( "Planet Geography" ), Category( "Island" ), Icon( "public" ), Order( -25 )]
public sealed partial class PlanetGeography : GpuComponent
{
	public const int Width = 2051, Rows = 2051;
	public const int BakeThreads = ((Width * Rows + 127) / 128) * 128;
	public const float MaximumHeight = 120f;
	public const float DefaultSeaThreshold = 0.18664346f;
	[Property] public float SeaThreshold { get; set; } = DefaultSeaThreshold;
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Map { get; set; } = "image:planet-geography:2051x2051";
	[Local] public int BakeCount;
	[Local] public bool Ready;
	[Local] public int Bakes;
	[Local] public float DetailBlend;
	[Local] public float GroundRadius = 1300f;
	[Local] public int GroundBody;
	[Local] public int GroundSeed;
	[Local] public int GroundKind;
	[Local] public int GroundStyle;
	[Local] public float GroundHeightLimit = MaximumHeight;
	[Local] public bool GroundAuthored = true;
	[Local] public Vector3 GroundAxis = new Vector3( 0f, 1f, 0f );
	/// <summary>The geography sample under the camera (x height, y humidity, z mountain, w sea-level temperature) and the
	/// camera's altitude above the body's radius: the weather's climate (Weather reads these; no query struct there).</summary>
	[Local] public Vector4 EyeField = new Vector4( 0f, 0.6f, 0f, 30f );
	[Local] public Vector3 EyeUp = new Vector3( 0f, 1f, 0f );
	[Local] public float EyeAltitude = 1000000f;
	[Local] public bool EyeVegetated;
	[Local] float LastThreshold;
	[Local] public uint SlopeBits;
	[Shared( 128 )] uint[] SlopeLanes;
	// Virtual-geometry tile pyramid of the cached body: per quadtree tile of 16x16 cells over the octahedral map,
	// its exact height range and the geometric error of drawing it instead of the finest cut. Level 7 = map nodes.
	public const int TileCells = 16, TileLevels = 8, TileCount = 21845;
	[Local] public int PyramidLevel;
	[Local] public int PyramidCount;
	[Local] public int PyramidStep;
	[Local] public bool PyramidReady;
	// x/y height range (m), z error drawing this level (m), w (leaf only) error drawing level 8.
	[Buffer( TileCount )] public Vector4[] Tiles;

	public static int TileOffset( int level ) => ((1 << (2 * level)) - 1) / 3;
	public Vector4 TileData( int index ) => Tiles[index];
	/// <summary>True when the pyramid describes exactly the surface this body renders now.</summary>
	public bool PyramidFor( PlanetBody body ) => PyramidReady && Ready && DetailBlend >= 1f && body.IsValid() && GroundBody == body.BodyId;

	public static float BaseRadius()
	{
		return PlanetSpace.BaseRadius();
	}
	// Both maps contain the same authored field, including the authored land's transition. Their convex blend
	// is bounded by the corresponding convex blend of their per-cell slope envelopes.
	public float MaxSlope()
	{
		var body = PlanetSpace.ActiveBody();
		var surface = body.IsValid() ? body.GameObject.Get<PlanetGlobeTerrain>() : GameObject.None.Get<PlanetGlobeTerrain>();
		float coarse = surface.IsValid() && surface.Ready ? surface.MaxSlope() : 22000f / GroundRadius + 2f;
		if ( !Ready || (body.IsValid() && body.BodyId != GroundBody) ) return coarse;
		float fine = uintBitsToFloat( SlopeBits ) * 1.02f + 0.001f;
		return DetailBlend >= 1f || !surface.IsValid() || !surface.Ready ? fine : mix( coarse, fine, DetailBlend );
	}

	static float Corner( int x, int y, int z )
	{
		uint hash = Random.Hash( (uint)x * 73856093u ^ (uint)y * 19349663u ^ (uint)z * 83492791u ^ 0x51A7D9E3u );
		return (hash >> 8) * (1f / 16777216f);
	}
	/// <summary>Cubic value noise with integer corner hashes; its lattice is shared exactly with the CPU calibration.</summary>
	public static float Noise( Vector3 p )
	{
		var cell = floor( p );
		var f = p - cell;
		var u = f * f * (3f - 2f * f);
		int x = (int)cell.x, y = (int)cell.y, z = (int)cell.z;
		float a = mix( Corner( x, y, z ), Corner( x + 1, y, z ), u.x );
		float b = mix( Corner( x, y + 1, z ), Corner( x + 1, y + 1, z ), u.x );
		float c = mix( Corner( x, y, z + 1 ), Corner( x + 1, y, z + 1 ), u.x );
		float d = mix( Corner( x, y + 1, z + 1 ), Corner( x + 1, y + 1, z + 1 ), u.x );
		return mix( mix( a, b, u.y ), mix( c, d, u.y ), u.z );
	}
	/// <summary>The same eight corners and interpolation, with an analytic derivative for rocky globe shading.</summary>
	public static float NoiseGradient( Vector3 p, out Vector3 gradient )
	{
		var cell = floor( p );
		var f = p - cell;
		var u = f * f * (3f - 2f * f);
		var du = 6f * f * (1f - f);
		int x = (int)cell.x, y = (int)cell.y, z = (int)cell.z;
		float aa = Corner( x, y, z ), ab = Corner( x + 1, y, z );
		float ba = Corner( x, y + 1, z ), bb = Corner( x + 1, y + 1, z );
		float ca = Corner( x, y, z + 1 ), cb = Corner( x + 1, y, z + 1 );
		float da = Corner( x, y + 1, z + 1 ), db = Corner( x + 1, y + 1, z + 1 );
		float a = mix( aa, ab, u.x ), b = mix( ba, bb, u.x );
		float c = mix( ca, cb, u.x ), d = mix( da, db, u.x );
		gradient = new Vector3( mix( mix( ab - aa, bb - ba, u.y ), mix( cb - ca, db - da, u.y ), u.z ) * du.x,
			mix( b - a, d - c, u.z ) * du.y, (mix( c, d, u.y ) - mix( a, b, u.y )) * du.z );
		return mix( mix( a, b, u.y ), mix( c, d, u.y ), u.z );
	}
	public static Vector3 Direction( Vector2 chart ) => DirectionAt( chart, BaseRadius() );
	public static Vector3 DirectionAt( Vector2 chart, float radius )
	{
		float s = chart.Length, angle = s / radius;
		float k = s > 0.0001f ? MathF.Sin( angle ) / s : 1f / radius;
		return new Vector3( chart.x * k, MathF.Cos( angle ), chart.y * k );
	}
	/// <summary>Raw base-globe height, moisture and mountain tendency. No projection-dependent coordinates. Earth-like
	/// bodies replace the moisture with the climate's humidity and add temperature (<see cref="Climate"/>).</summary>
	public static Vector4 Field( Vector3 direction, float threshold )
	{
		var a = new Vector3( -0.75f, 0.1f, 0.65f ).Normal;
		var b = new Vector3( 0.72f, -0.18f, -0.67f ).Normal;
		var c = new Vector3( 0.25f, -0.85f, 0.46f ).Normal;
		float continents = MathF.Max( dot( direction, a ) - 0.5f, MathF.Max( dot( direction, b ) - 0.6f, dot( direction, c ) - 0.79f ) );
		continents += (Noise( direction * 4f + new Vector3( 3.2f, 7.1f, -1.4f ) ) - 0.5f) * 0.12f;
		continents += (Noise( direction * 11f + new Vector3( -5.4f, 2.3f, 8.7f ) ) - 0.5f) * 0.05f;
		// A narrow, broken great-circle belt makes chains rather than evenly scattered noise islands.
		var belt = new Vector3( 0.31f, 0.72f, 0.62f ).Normal;
		float islands = 0.21f - MathF.Abs( dot( direction, belt ) - 0.12f ) * 1.8f;
		islands += (Noise( direction * 25f + new Vector3( 11.3f, -2.7f, 5.9f ) ) - 0.5f) * 0.14f;
		islands += (Noise( direction * 8f + new Vector3( -8.2f, 4.1f, 1.7f ) ) - 0.5f) * 0.1f;
		float ridge = 1f - MathF.Abs( 2f * Noise( direction * 9f + new Vector3( 5.1f, 12.3f, -7.2f ) ) - 1f );
		float mountain = smoothstep( 0.05f, 0.25f, continents - threshold );
		float continentHeight = (continents - threshold) * 110f + ridge * mountain * 65f;
		float islandCoast = islands - threshold;
		// Keep the shoreline's zero crossing, but give island interiors hills instead of broad sand flats.
		float islandHeight = islandCoast * 110f + smoothstep( 0f, 0.065f, islandCoast ) * (8f + ridge * 16f);
		float h = Math.Clamp( MathF.Max( continentHeight, islandHeight ), -40f, MaximumHeight );
		float moisture = Math.Clamp( 0.3f + Noise( direction * 5f + new Vector3( -13f, 9f, 2f ) ) * 0.7f - MathF.Abs( direction.y ) * 0.12f, 0f, 1f );
		return new Vector4( h, moisture, mountain, 0f );
	}
	/// <summary>A body's seed changes its continental orientation and its coast/mountain noise, never the observer frame.</summary>
	public static Vector4 FieldSeed( Vector3 direction, float threshold, int seed ) => Field( SeedDirection( direction, seed ), threshold );
	/// <summary>Where a body's seed samples the shared geography: its rotation and smooth warp (identity for seed 0).</summary>
	public static Vector3 SeedDirection( Vector3 direction, int seed )
	{
		var sampleDirection = direction;
		if ( seed != 0 )
		{
			uint hash = Random.Hash( (uint)seed );
			float a = Random.Float( hash ) * 6.2831853f, b = Random.Float( hash + 1u ) * 6.2831853f;
			var rotated = new Vector3( direction.x * cos( a ) - direction.z * sin( a ), direction.y, direction.x * sin( a ) + direction.z * cos( a ) );
			rotated = new Vector3( rotated.x, rotated.y * cos( b ) - rotated.z * sin( b ), rotated.y * sin( b ) + rotated.z * cos( b ) );
			// A small smooth direction warp changes coastlines rather than merely rotating one shared map.
			var offset = new Vector3( Random.Float( hash + 2u ), Random.Float( hash + 3u ), Random.Float( hash + 4u ) ) * 37f;
			var warp = new Vector3( Noise( rotated * 3f + offset ), Noise( rotated * 3f + offset + 11f ), Noise( rotated * 3f + offset + 23f ) ) - 0.5f;
			sampleDirection = normalize( rotated + warp * 0.18f );
		}
		return sampleDirection;
	}

	// ---- climate (workstream E) --------------------------------------------------------------------------------------
	// On Earth-like bodies (kind 0) every geography sample carries its climate: y = humidity (0..1: the effective
	// moisture after the circulation belts, continentality and rain shadow) and w = sea-level temperature (degrees C,
	// from latitude about the body's spin axis and the ocean's moderation). The ground temperature is
	// w - LapseRate * max( height, 0 ) (Biome.Temperature). Baked into the same maps as height, so every path (fine
	// and coarse caches, collision, kernels, pixels) reads one climate. Biome.gs maps it to biomes.
	/// <summary>Temperature fall with ground height (degrees C per metre). Mountains of 100 m reach the snowline in
	/// temperate latitudes and keep it near the summits in the tropics.</summary>
	public const float LapseRate = 0.28f;
	/// <summary>Amplitude (m) of the sand dunes in hot deserts (added to the height by <see cref="Climate"/>).</summary>
	public const float DuneHeight = 2.6f;
	/// <summary>The landmass macro-shape at a sample direction (continents above the coast: > 0 on land), one noise.</summary>
	static float Landmass( Vector3 sample, float threshold )
	{
		var a = new Vector3( -0.75f, 0.1f, 0.65f ).Normal;
		var b = new Vector3( 0.72f, -0.18f, -0.67f ).Normal;
		var c = new Vector3( 0.25f, -0.85f, 0.46f ).Normal;
		float continents = MathF.Max( dot( sample, a ) - 0.5f, MathF.Max( dot( sample, b ) - 0.6f, dot( sample, c ) - 0.79f ) );
		return continents + (Noise( sample * 4f + new Vector3( 3.2f, 7.1f, -1.4f ) ) - 0.5f) * 0.12f - threshold;
	}
	/// <summary>Mountain uplift (0..1) at a sample direction: the ridges of the continental interiors.</summary>
	static float Uplift( Vector3 sample, float threshold )
	{
		float ridge = 1f - MathF.Abs( 2f * Noise( sample * 9f + new Vector3( 5.1f, 12.3f, -7.2f ) ) - 1f );
		return smoothstep( 0.05f, 0.25f, Landmass( sample, threshold ) ) * ridge;
	}
	/// <summary>Unit spin axis of a body (y when unset).</summary>
	public static Vector3 SpinAxis( Vector3 axis ) => dot( axis, axis ) > 1e-8f ? axis.Normal : new Vector3( 0f, 1f, 0f );
	/// <summary>Absolute latitude (degrees) of a body-fixed direction about a unit spin axis.</summary>
	public static float Latitude( Vector3 direction, Vector3 axis ) => asin( clamp( abs( dot( direction, axis ) ), 0f, 1f ) ) * 57.2957795f;
	/// <summary>The prevailing surface wind's upwind direction (unit, tangent): from the east in the trades (below
	/// 30 degrees) and the polar easterlies (above 60), from the west in the westerlies between.</summary>
	public static Vector3 Upwind( Vector3 direction, Vector3 axis )
	{
		float latitude = Latitude( direction, axis );
		float westerly = smoothstep( 24f, 36f, latitude ) - smoothstep( 54f, 66f, latitude );
		var east = cross( axis, direction );
		east = dot( east, east ) > 1e-10f ? east.Normal : cross( direction, abs( direction.x ) < 0.9f ? new Vector3( 1f, 0f, 0f ) : new Vector3( 0f, 0f, 1f ) ).Normal;
		return east * (1f - 2f * westerly);
	}
	/// <summary>Adds the climate to an Earth-like geography sample (height x and mountain z kept, y and w replaced) and
	/// the dunes of hot deserts to its height. Pure in (direction, threshold, seed, axis, radius).</summary>
	public static Vector4 Climate( Vector4 value, Vector3 direction, float threshold, int seed, Vector3 axis, float radius )
	{
		axis = SpinAxis( axis );
		var sample = SeedDirection( direction, seed );
		float latitude = Latitude( direction, axis );
		float continental = smoothstep( 0.02f, 0.3f, Landmass( sample, threshold ) );
		// Rain shadow: the highest uplift upwind (3 probes, 90..340 m on Earth), less what the ground itself raises.
		var upwind = Upwind( direction, axis );
		float shadow = 0f;
		int probes = 1;   // raised to three by the first probe: a runtime trip count, never unrolled
		for ( int i = 0; i < probes; i++ )
		{
			probes = 3;
			float reach = i == 0 ? 0.07f : i == 1 ? 0.15f : 0.26f;
			float fade = i == 0 ? 1f : i == 1 ? 0.85f : 0.6f;
			shadow = max( shadow, Uplift( SeedDirection( normalize( direction + upwind * reach ), seed ), threshold ) * fade );
		}
		shadow = clamp( (shadow - Uplift( sample, threshold ) * 0.6f) * 1.6f, 0f, 1f );
		float subtropic = (latitude - 24f) / 8f, stormTrack = (latitude - 52f) / 10f;
		float humidity = 0.3f + Noise( sample * 5f + new Vector3( -13f, 9f, 2f ) ) * 0.7f
			+ 0.28f * (1f - smoothstep( 4f, 18f, latitude ))          // the equatorial rain belt
			- 0.34f * exp( -subtropic * subtropic )                  // the subtropical highs: the desert belts
			+ 0.1f * exp( -stormTrack * stormTrack )                 // the mid-latitude storm track
			- 0.25f * continental * smoothstep( 8f, 22f, latitude )  // dry continental interiors outside the tropics
			- 0.45f * shadow + 0.06f * (1f - continental);
		float temperature = 31f - 0.0058f * latitude * latitude - 10f * smoothstep( 58f, 85f, latitude );
		temperature += (temperature - 8f) * 0.3f * (continental - 0.3f);   // the ocean moderates, interiors swing
		// Warm ocean currents keep the mid-latitude seas and their islands mild (every island at those latitudes is
		// tropical by this: no place is special).
		temperature += 6f * (1f - continental) * smoothstep( 18f, 32f, latitude ) * (1f - smoothstep( 50f, 62f, latitude ));
		humidity = clamp( humidity, 0f, 1f );
		value.y = humidity;
		value.w = temperature;
		// Dunes: crests across the prevailing (zonal) wind, so along the meridians: a whole number of them around the
		// axis keeps the field seamless. Asymmetric (long windward slope, short slip face), broken by noise.
		float ground = temperature - LapseRate * max( value.x, 0f );
		float desert = (1f - smoothstep( 0.1f, 0.2f, humidity )) * smoothstep( 12f, 19f, ground ) * smoothstep( 2.5f, 7f, value.x ) * (1f - value.z);
		if ( desert > 0.001f )
		{
			var right = cross( axis, abs( axis.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 1f, 0f, 0f ) ).Normal;
			var front = cross( axis, right );
			float longitude = atan( dot( direction, front ), dot( direction, right ) );
			float warp = Noise( direction * (radius / 90f) + new Vector3( 1.7f, -3.1f, 4.4f ) ) - 0.5f;
			float big = fract( longitude * (180f / 6.2831853f) + warp * 1.6f + dot( direction, axis ) * 3f );
			float small = fract( longitude * (530f / 6.2831853f) + warp * 3.1f - dot( direction, axis ) * 7f );
			float profile = big < 0.78f ? smoothstep( 0f, 0.78f, big ) : 1f - smoothstep( 0.78f, 1f, big );
			float ripple = small < 0.7f ? smoothstep( 0f, 0.7f, small ) : 1f - smoothstep( 0.7f, 1f, small );
			float patches = smoothstep( 0.3f, 0.65f, Noise( direction * (radius / 160f) + new Vector3( -6.2f, 2.9f, 0.4f ) ) );
			value.x += desert * DuneHeight * (profile * mix( 0.35f, 1f, patches ) + ripple * 0.1f);
		}
		return value;
	}
	/// <summary>Cratered crust compatibility helper. Body-aware callers use AuthoredField and retain geology style.</summary>
	public static Vector4 RockField( Vector3 direction, int seed, float heightLimit )
	{
		return PlanetGeology.Field( direction, seed, 1, 0, heightLimit );
	}
	static Vector4 BodyField( Vector3 direction, float threshold, int seed, int kind, int style, float heightLimit )
	{
		if ( kind == 0 ) return FieldSeed( direction, threshold, seed );
		return kind < 3 ? PlanetGeology.Field( direction, seed, kind, style, heightLimit ) : Vector4.Zero;
	}
	/// <summary>One geometric source for global maps, near raster, traced ground and collision.</summary>
	public static Vector4 AuthoredField( PlanetBody body, Vector3 direction )
	{
		if ( !body.IsValid() || !body.HasSurface ) return Vector4.Zero;
		var geography = Scene.First<PlanetGeography>();
		float threshold = geography.IsValid() ? geography.SeaThreshold : DefaultSeaThreshold;
		return AuthoredDirection( direction, threshold, body.Seed, body.Kind, body.MaterialStyle, body.SurfaceHeightLimit, body.SafeRadius(), body.AuthoredLand, body.Axis );
	}
	/// <summary>The authored field before the placement stages' terraforming (climate included): the placement stages
	/// decide their sites on it (BiomeComposition.Raw), so the levelled map never changes which sites exist.</summary>
	public static Vector4 AuthoredRaw( Vector3 direction, float threshold, int seed, int kind, int style, float heightLimit, float radius, bool authored, Vector3 axis )
	{
		var value = BodyField( direction, threshold, seed, kind, style, heightLimit );
		if ( kind == 0 ) value = Climate( value, direction, threshold, seed, axis, radius );
		if ( !authored || kind != 0 ) return value;
		var chart = PlanetSpace.ToLocalAt( direction * radius - new Vector3( 0f, radius, 0f ), radius );
		return AuthoredHeight( value, new Vector2( chart.x, chart.z ), true );
	}
	static Vector4 AuthoredDirection( Vector3 direction, float threshold, int seed, int kind, int style, float heightLimit, float radius, bool authored, Vector3 axis )
	{
		var value = BodyField( direction, threshold, seed, kind, style, heightLimit );
		if ( kind == 0 ) value = GroundStages.Terraform( Climate( value, direction, threshold, seed, axis, radius ), direction,
			BiomeComposition.OfBake( radius, seed, kind, style, heightLimit, threshold, authored, axis ) );
		if ( !authored || kind != 0 ) return value;
		var chart = PlanetSpace.ToLocalAt( direction * radius - new Vector3( 0f, radius, 0f ), radius );
		return AuthoredHeight( value, new Vector2( chart.x, chart.z ), true );
	}
	protected override void OnFixedUpdate()
	{
		// Run after observer selection and before ship/walker physics. Every consumer sees one blend value.
		if ( Ready ) DetailBlend = min( 1f, DetailBlend + Time.Delta * 4f );
		var eyeBody = PlanetSpace.ActiveBody();
		EyeVegetated = eyeBody.IsValid() && eyeBody.HasVegetation;
		if ( EyeVegetated )
		{
			var eye = PlanetSpace.WorldToCanonical( Isl.FromSbox( Camera.Main.WorldPosition ) ) - eyeBody.Center;
			EyeUp = eye.Normal;
			EyeAltitude = eye.Length - eyeBody.SafeRadius();
			EyeField = CachedDirectionIn( PrepareBodyQuery( eyeBody ), EyeUp );
		}
	}
	protected override void OnUpdate()
	{
		var body = PlanetSpace.ActiveBody();
		int bodyId = body.IsValid() ? body.BodyId : 0;
		int seed = body.IsValid() ? body.Seed : 0;
		int kind = body.IsValid() ? body.Kind : 0;
		int style = body.IsValid() ? body.MaterialStyle : 0;
		bool authored = !body.IsValid() || (body.AuthoredLand && kind == 0);
		float heightLimit = body.IsValid() ? body.SurfaceHeightLimit : MaximumHeight;
		var axis = body.IsValid() ? SpinAxis( body.Axis ) : new Vector3( 0f, 1f, 0f );
		float radius = BaseRadius();
		BakeCount = 0;
		float threshold = kind == 0 ? SeaThreshold : 0f;
		if ( kind >= 3 ) { Ready = false; DetailBlend = 0f; return; }
		if ( !Ready || radius != GroundRadius || bodyId != GroundBody || seed != GroundSeed || kind != GroundKind || style != GroundStyle || heightLimit != GroundHeightLimit || authored != GroundAuthored || LastThreshold != threshold || axis != GroundAxis )
		{
			GroundAxis = axis;
			GroundRadius = radius;
			GroundBody = bodyId; GroundSeed = seed; GroundAuthored = authored;
			GroundKind = kind; GroundStyle = style; GroundHeightLimit = heightLimit;
			LastThreshold = threshold;
			BakeCount = BakeThreads;
			Ready = false;
			DetailBlend = 0f;
			SlopeBits = 0u;
			Bakes++;
		}
		// One pyramid level per frame, finest first, after the map's bake has completed.
		PyramidCount = 0;
		if ( BakeCount > 0 || !Ready ) { PyramidStep = 0; PyramidReady = false; }
		else if ( !PyramidReady )
		{
			if ( PyramidStep >= TileLevels ) PyramidReady = true;
			else { PyramidLevel = TileLevels - 1 - PyramidStep; PyramidCount = 1 << (2 * PyramidLevel); PyramidStep++; }
		}
	}
	/// <summary>The rendered lattice point (body-relative metres) at a level-d lattice coordinate.</summary>
	static Vector3 LatticePoint( PlanetGeographyQuery query, Vector2 lattice, float cells )
	{
		var direction = PlanetGlobeTerrain.Direction( lattice / cells );
		return direction * (query.Radius + CachedDirectionIn( query, direction ).x);
	}
	/// <summary>Distance of a finer lattice point from the coarser triangulation: the midpoint of its parent edge
	/// (row, column, or the cell's (0,1)-(1,0) diagonal), all in physical body space.</summary>
	static float LatticeDeviation( PlanetGeographyQuery query, Vector2 lattice, float cells, out float height )
	{
		var parity = mod( lattice, new Vector2( 2f ) );
		var delta = parity.x == parity.y ? new Vector2( 1f, -1f ) : parity.x > 0f ? new Vector2( 1f, 0f ) : new Vector2( 0f, 1f );
		var direction = PlanetGlobeTerrain.Direction( lattice / cells );
		height = CachedDirectionIn( query, direction ).x;
		var point = direction * (query.Radius + height);
		var a = LatticePoint( query, lattice - delta, cells );
		var b = LatticePoint( query, lattice + delta, cells );
		return (point - (a + b) * 0.5f).Length;
	}
	[Kernel( Threads = 16384, Local = 64, Stage = KernelStage.Frame, Count = nameof( PyramidCount ) )]
	void BuildPyramid( uint id )
	{
		int level = PyramidLevel, n = 1 << level;
		if ( (int)id >= n * n ) return;
		var body = PlanetSpace.ActiveBody();
		if ( !body.IsValid() || body.BodyId != GroundBody ) return;
		var query = PrepareBodyQuery( body );
		query.CacheBlend = 1f;
		int x = (int)id % n, y = (int)id / n;
		int slot = TileOffset( level ) + (int)id;
		float low = 1e30f, high = -1e30f, error = 0f, finer = 0f;
		if ( level == TileLevels - 1 )
		{
			// Map nodes. Within a cell the cache is bilinear: its largest distance from the strip's (0,1)-(1,0)
			// triangles is a quarter of the twist. The authored land is finer than the map; scan it at the
			// level-9 lattice and accumulate both finer levels' deviations instead.
			float cells = TileCells << level;
			var origin = new Vector2( x, y ) * TileCells;
			var centre = PlanetGlobeTerrain.Direction( (origin + TileCells * 0.5f) / cells );
			bool cap = query.AuthoredLand && centre.y > cos( 360f / query.Radius + 0.02f );
			if ( cap )
			{
				float dev8 = 0f, dev9 = 0f;
				for ( int j = 0; j <= TileCells * 4; j++ )
					for ( int i = 0; i <= TileCells * 4; i++ )
					{
						var lattice = origin * 4f + new Vector2( i, j );
						float height;
						if ( ((i | j) & 1) != 0 ) dev9 = max( dev9, LatticeDeviation( query, lattice, cells * 4f, out height ) );
						else if ( ((i | j) & 2) != 0 ) dev8 = max( dev8, LatticeDeviation( query, lattice * 0.5f, cells * 2f, out height ) );
						else height = CachedDirectionIn( query, PlanetGlobeTerrain.Direction( lattice / (cells * 4f) ) ).x;
						low = min( low, height ); high = max( high, height );
					}
				error = dev8 + dev9; finer = dev9;
			}
			else
			{
				float twist = 0f;
				for ( int j = 0; j <= TileCells; j++ )
				{
					float left = 0f, below = 0f;
					for ( int i = 0; i <= TileCells; i++ )
					{
						float height = CachedDirectionIn( query, PlanetGlobeTerrain.Direction( (origin + new Vector2( i, j )) / cells ) ).x;
						float lower = j > 0 ? CachedDirectionIn( query, PlanetGlobeTerrain.Direction( (origin + new Vector2( i, j - 1 )) / cells ) ).x : height;
						if ( i > 0 && j > 0 ) twist = max( twist, abs( below + height - left - lower ) );
						left = height; below = lower;
						low = min( low, height ); high = max( high, height );
					}
				}
				// Chord sagitta of one cell; the octahedral direction derivative is at most 6.93 per uv.
				float angle = 6.92820323f / cells;
				error = twist * 0.25f + (query.Radius + high) * angle * angle * 0.125f;
				finer = twist * 0.0625f + (query.Radius + high) * angle * angle * 0.03125f;
			}
		}
		else
		{
			int child = TileOffset( level + 1 ) + 2 * y * 2 * n + 2 * x;
			for ( int c = 0; c < 4; c++ )
			{
				var data = Tiles[child + (c & 1) + (c >> 1) * 2 * n];
				low = min( low, data.x ); high = max( high, data.y ); error = max( error, data.z );
			}
			// Every finer lattice point of this tile, against this level's triangle that it refines.
			float cells = (TileCells * 2) << level;
			var origin = new Vector2( x, y ) * (TileCells * 2);
			float deviation = 0f;
			for ( int j = 0; j <= TileCells * 2; j++ )
				for ( int i = 0; i <= TileCells * 2; i++ )
				{
					if ( ((i | j) & 1) == 0 ) continue;
					float height;
					deviation = max( deviation, LatticeDeviation( query, origin + new Vector2( i, j ), cells, out height ) );
				}
			error += deviation;
		}
		Tiles[slot] = new Vector4( low, high, error, finer );
	}
	[Kernel( Threads = BakeThreads, Local = 128, Stage = KernelStage.Frame, Count = nameof( BakeCount ) )]
	void Bake( uint id )
	{
		if ( id >= Width * Rows ) return;
		int x = (int)(id % Width), y = (int)(id / Width);
		var direction = PlanetGlobeTerrain.Direction( (new Vector2( x, y ) - 1f) / (Width - 3f) );
		Map.Store( new Vector2Int( x, y ), AuthoredDirection( direction, LastThreshold, GroundSeed, GroundKind, GroundStyle, GroundHeightLimit, GroundRadius, GroundAuthored, GroundAxis ) );
	}
	[Kernel( Threads = BakeThreads, Local = 128, Stage = KernelStage.Frame, Count = nameof( BakeCount ) )]
	void BoundSlopes( uint id )
	{
		int x = (int)(id % Width), y = (int)(id / Width), lane = (int)(id % 128u);
		float slope = 0f;
		if ( x < Width - 1 && y < Rows - 1 )
		{
			float a = Map.Load( new Vector2Int( x, y ) ).r, b = Map.Load( new Vector2Int( x + 1, y ) ).r;
			float c = Map.Load( new Vector2Int( x, y + 1 ) ).r, d = Map.Load( new Vector2Int( x + 1, y + 1 ) ).r;
			var delta = new Vector2( max( abs( b - a ), abs( d - c ) ), max( abs( c - a ), abs( d - b ) ) );
			slope = delta.Length * (Width - 3f) / max( GroundRadius, 0.1f );
		}
		SlopeLanes[lane] = floatBitsToUint( slope );
		Kernel.Barrier();
		if ( lane == 0 )
		{
			uint largest = 0u;
			for ( int i = 0; i < 128; i++ ) largest = max( largest, SlopeLanes[i] );
			Atomic.Max( ref SlopeBits, largest );
		}
		if ( id == 0 ) Ready = true;
	}
	Vector4 SampleDirection( Vector3 direction )
	{
		return SampleDirectionIn( Map, direction );
	}
	static Vector4 SampleDirectionIn( Texture map, Vector3 direction )
	{
		return map.SampleLinear( (PlanetGlobeTerrain.Coordinates( direction ) * (Width - 3f) + 1.5f) / Width );
	}
	static Vector4 MapCell( int x, int y, float threshold, int seed )
	{
		x = (x % Width + Width) % Width; y = Math.Clamp( y, 0, Rows - 1 );
		float longitude = ((x + 0.5f) / Width - 0.5f) * 6.2831853f;
		float vertical = y / (float)(Rows - 1) * 2f - 1f;
		float horizontal = sqrt( max( 1f - vertical * vertical, 0f ) );
		return FieldSeed( new Vector3( cos( longitude ) * horizontal, vertical, sin( longitude ) * horizontal ), threshold, seed );
	}
	// Match the cached bilinear field before its bake and for collision queries on another body.
	static Vector4 VirtualMap( Vector3 direction, float threshold, int seed ) => VirtualCorners( direction, threshold, seed, 0, 0, MaximumHeight );
	/// <summary>The pre-bake bilinear field of any solid body. Its four corners share one cell evaluation inside a
	/// loop, so every query that may fall back to it carries one copy of the geology instead of four (or eight).</summary>
	static Vector4 VirtualCorners( Vector3 direction, float threshold, int seed, int kind, int style, float heightLimit )
	{
		float x = (atan( direction.z, direction.x ) / 6.2831853f + 0.5f) * Width - 0.5f;
		float y = (direction.y * 0.5f + 0.5f) * (Rows - 1);
		int ix = (int)floor( x ), iy = (int)floor( y );
		Vector4 c00 = Vector4.Zero, c10 = Vector4.Zero, c01 = Vector4.Zero, c11 = Vector4.Zero;
		int corners = 1;   // raised to four by the first corner: a runtime trip count, never unrolled
		for ( int corner = 0; corner < corners; corner++ )
		{
			corners = 4;
			int cx = ix + (corner & 1), cy = iy + (corner >> 1);
			Vector4 value;
			if ( kind == 0 ) value = MapCell( cx, cy, threshold, seed );
			else value = RockCell( cx, cy, seed, kind, style, heightLimit );
			if ( corner == 0 ) c00 = value;
			else if ( corner == 1 ) c10 = value;
			else if ( corner == 2 ) c01 = value;
			else c11 = value;
		}
		return mix( mix( c00, c10, fract( x ) ), mix( c01, c11, fract( x ) ), fract( y ) );
	}
	static Vector4 RockCell( int x, int y, int seed, int kind, int style, float heightLimit )
	{
		x = (x % Width + Width) % Width; y = Math.Clamp( y, 0, Rows - 1 );
		float longitude = ((x + 0.5f) / Width - 0.5f) * 6.2831853f;
		float vertical = y / (float)(Rows - 1) * 2f - 1f;
		float horizontal = sqrt( max( 1f - vertical * vertical, 0f ) );
		return PlanetGeology.Field( new Vector3( cos( longitude ) * horizontal, vertical, sin( longitude ) * horizontal ), seed, kind, style, heightLimit );
	}
	static Vector4 VirtualBodyMap( Vector3 direction, float threshold, int seed, int kind, int style, float heightLimit )
	{
		if ( kind >= 3 ) return Vector4.Zero;
		return VirtualCorners( direction, threshold, seed, kind, style, heightLimit );
	}
	/// <summary>The authored land's heights (Isl.Height, content) within 450 m of the chart's pole, blended into the
	/// body's field from 450 to 650 m; the climate stays the planet's.</summary>
	static Vector4 AuthoredHeight( Vector4 value, Vector2 chart, bool authoredLand )
	{
		if ( !authoredLand ) return value;
		float distance = chart.Length;
		if ( distance < 450f )
		{
			float authored = Isl.Height( chart );
			// The authored land's shape (content, like a hand-made heightmap); its climate is the planet's.
			if ( distance <= 280f ) return new Vector4( authored, value.y, 0f, value.w );
			return new Vector4( mix( authored, -32f, smoothstep( 280f, 450f, distance ) ), value.y, 0f, value.w );
		}
		value.x = mix( -32f, value.x, smoothstep( 450f, 650f, distance ) );
		return value;
	}
	public PlanetGeographyQuery PrepareQuery()
	{
		return PrepareBodyQuery( PlanetSpace.ActiveBody() );
	}
	public PlanetGeographyQuery PrepareBodyQuery( PlanetBody body )
	{
		bool valid = body.IsValid();
		var query = new PlanetGeographyQuery();
		query.AuthoredLand = !valid || body.AuthoredLand;
		query.Radius = valid ? body.SafeRadius() : 1300f;
		query.Seed = valid ? body.Seed : 0;
		query.BodyKind = valid ? body.Kind : 0;
		query.Style = valid ? body.MaterialStyle : 0;
		query.HeightLimit = valid ? body.SurfaceHeightLimit : MaximumHeight;
		query.AuthoredLand = query.AuthoredLand && query.BodyKind == 0;
		int bodyId = valid ? body.BodyId : 0;
		query.Cached = Ready && GroundBody == bodyId && GroundSeed == query.Seed && GroundRadius == query.Radius && GroundKind == query.BodyKind && GroundStyle == query.Style && GroundHeightLimit == query.HeightLimit && GroundAuthored == query.AuthoredLand && LastThreshold == (query.BodyKind == 0 ? SeaThreshold : 0f);
		query.Owner = this;
		query.Surface = valid ? body.GameObject.Get<PlanetGlobeTerrain>() : GameObject.None.Get<PlanetGlobeTerrain>();
		query.RenderReady = query.Cached || (query.Surface.IsValid() && query.Surface.Ready);
		query.CacheBlend = DetailBlend;
		query.Threshold = SeaThreshold;
		query.Pole = valid ? SpinAxis( body.Axis ) : new Vector3( 0f, 1f, 0f );
		return query;
	}
	public static Vector4 SampleChartIn( PlanetGeographyQuery query, Vector2 chart )
	{
		if ( query.BodyKind >= 3 ) return Vector4.Zero;
		// One AuthoredHeight expansion serves both the authored land and the pre-bake field.
		var value = Vector4.Zero;
		var direction = DirectionAt( chart, query.Radius );
		if ( !query.AuthoredLand || chart.Length >= 450f )
		{
			if ( query.RenderReady ) return CachedDirectionIn( query, direction );
			value = VirtualBodyMap( direction, query.Threshold, query.Seed, query.BodyKind, query.Style, query.HeightLimit );
		}
		if ( query.BodyKind == 0 ) value = Climate( value, direction, query.Threshold, query.Seed, query.Pole, query.Radius );
		return AuthoredHeight( value, chart, query.AuthoredLand );
	}
	/// <summary>The physical radial intersection of the fixed finest cache triangle. The same
	/// node heights feed the near mesh; only physics/ground-distance queries pay for three reads.
	/// The authored land's height remains exact, including all its seated objects.</summary>
	public static float SurfaceHeightIn( PlanetGeographyQuery query, Vector3 direction ) => SurfaceTapsIn( query, direction, true );
	/// <summary>SurfaceHeightIn, or with allowTriangle false exactly CachedDirectionIn( query, direction ).x.</summary>
	static float SurfaceTapsIn( PlanetGeographyQuery query, Vector3 direction, bool allowTriangle )
	{
		// Taps 0..2 are the cache triangle's nodes, tap 3 the direction itself (the authored land, a cache that is not
		// ready, or a degenerate triangle). One CachedDirectionIn expansion serves all of them.
		bool triangle = allowTriangle && query.RenderReady && !InAuthored( query, direction );
		var an = direction; var bn = direction; var cn = direction;
		if ( triangle )
		{
			float grid = Width - 3f;
			var p = PlanetGlobeTerrain.Coordinates( direction ) * grid;
			var cell = min( floor( p ), new Vector2( grid - 1f ) );
			var f = p - cell;
			var auv = cell + (f.x + f.y <= 1f ? Vector2.Zero : new Vector2( 1f ));
			var buv = cell + new Vector2( 0f, 1f ); var cuv = cell + new Vector2( 1f, 0f );
			an = PlanetGlobeTerrain.Direction( auv / grid ); bn = PlanetGlobeTerrain.Direction( buv / grid ); cn = PlanetGlobeTerrain.Direction( cuv / grid );
		}
		var a = Vector3.Zero; var b = Vector3.Zero;
		for ( int tap = triangle ? 0 : 3; tap < 4; tap++ )
		{
			var node = tap == 0 ? an : tap == 1 ? bn : tap == 2 ? cn : direction;
			float height = CachedDirectionIn( query, node ).x;
			if ( tap == 3 ) return height;
			var point = node * (query.Radius + height);
			if ( tap == 0 ) a = point;
			else if ( tap == 1 ) b = point;
			else
			{
				var plane = cross( b - a, point - a );
				float denominator = dot( plane, direction );
				if ( abs( denominator ) > 1e-12f ) return dot( plane, a ) / denominator - query.Radius;
			}
		}
		return 0f;
	}
	public static float HeightAtIn( PlanetGeographyQuery query, Vector2 chart ) => query.RenderReady && !InAuthoredChart( query, chart ) ? SurfaceHeightIn( query, DirectionAt( chart, query.Radius ) ) : SampleChartIn( query, chart ).x;
	/// <summary>A direction within the authored land's region (450 m of its chart pole): authored heights apply.</summary>
	static bool InAuthored( PlanetGeographyQuery query, Vector3 direction ) => query.AuthoredLand && direction.y > cos( 450f / query.Radius );
	static bool InAuthoredChart( PlanetGeographyQuery query, Vector2 chart ) => query.AuthoredLand && chart.Length < 450f;
	/// <summary>The authored land's exact height (the land tile's bake of it) within 320 m of the chart's pole.</summary>
	static bool CachedAuthored( Vector2 chart, out float height )
	{
		height = 0f;
		float distance = chart.Length;
		if ( distance >= 320f ) return false;
		var terrain = Scene.First<Terrain>();
		if ( !terrain.IsValid() || terrain.Ticks <= 0 ) return false;
		// The bake belongs to wherever the land tile is: off the home island it holds other land, and reading it here
		// drew the island from orbit with another place's heights. Beyond the tile the map carries the island.
		var tile = terrain.ToTile( chart );
		if ( !terrain.OnTileBody() || max( abs( tile.x ), abs( tile.y ) ) >= Isl.TerrExt - 1f ) return false;
		height = terrain.At( chart ).x;
		if ( distance > 280f ) height = mix( height, -32f, smoothstep( 280f, 450f, distance ) );
		return true;
	}
	/// <summary>The cached maps (fine, coarse or their blend) without the authored land's height override.</summary>
	static Vector4 CachedMapsIn( PlanetGeographyQuery query, Vector3 direction )
	{
		bool coarseReady = query.Surface.IsValid() && query.Surface.Ready;
		if ( query.Cached && (query.CacheBlend >= 1f || !coarseReady) ) return SampleDirectionIn( query.Owner.Map, direction );
		if ( coarseReady )
		{
			var coarse = query.Surface.Sample( direction );
			if ( !query.Cached || query.CacheBlend <= 0f ) return coarse;
			return mix( coarse, SampleDirectionIn( query.Owner.Map, direction ), query.CacheBlend );
		}
		return Vector4.Zero;
	}
	/// <summary>Shared cache selection for collision, patch and active globe. The authored land's high-resolution heights
	/// stay authoritative under its props; its climate comes from the maps like everywhere else.</summary>
	public static Vector4 CachedDirectionIn( PlanetGeographyQuery query, Vector3 direction )
	{
		var value = CachedMapsIn( query, direction );
		if ( query.AuthoredLand && direction.y > cos( 320f / query.Radius ) )
		{
			var chart = PlanetSpace.ToLocalAt( direction * query.Radius - new Vector3( 0f, query.Radius, 0f ), query.Radius );
			float height;
			if ( CachedAuthored( new Vector2( chart.x, chart.z ), out height ) ) value = new Vector4( height, value.y, 0f, value.w );
		}
		return value;
	}
	/// <summary>Render-only lookup: never brings geology generation into a vertex or fragment program.</summary>
	public static Vector4 SampleCachedChartIn( PlanetGeographyQuery query, Vector2 chart )
	{
		if ( query.BodyKind >= 3 ) return Vector4.Zero;
		var direction = DirectionAt( chart, query.Radius );
		float height;
		if ( query.AuthoredLand && CachedAuthored( chart, out height ) )
		{
			var value = CachedMapsIn( query, direction );
			return new Vector4( height, value.y, 0f, value.w );
		}
		return CachedDirectionIn( query, direction );
	}
	public static float HeightCachedAtIn( PlanetGeographyQuery query, Vector2 chart ) => query.RenderReady && !InAuthoredChart( query, chart ) ? SurfaceHeightIn( query, DirectionAt( chart, query.Radius ) ) : SampleCachedChartIn( query, chart ).x;
	public Vector4 SampleChart( Vector2 chart ) => SampleChartIn( PrepareQuery(), chart );
	public float HeightAt( Vector2 chart ) => SampleChart( chart ).x;
	public Vector3 NormalAt( Vector2 chart )
	{
		var point = new Vector3( chart.x, HeightAt( chart ), chart.y );
		var body = PlanetSpace.ActiveBody();
		var canonical = PlanetSpace.CanonicalFromChart( point );
		var normal = NormalOn( body, canonical );
		// Differentiate physical positions first. Geographic finite differences collapse at the antipode.
		return body.IsValid() ? body.NormalToChart( point, normal ) : PlanetSpace.NormalToLocalAt( point, normal, BaseRadius() );
	}
	public static float Height( Vector2 chart )
	{
		var geography = Scene.First<PlanetGeography>();
		bool prepared = geography.IsValid();
		var query = prepared ? geography.PrepareQuery() : new PlanetGeographyQuery();
		var body = prepared ? GameObject.None.Get<PlanetBody>() : PlanetSpace.ActiveBody();
		var canonical = prepared ? Vector3.Zero : PlanetSpace.CanonicalFromChart( new Vector3( chart.x, 0f, chart.y ) );
		return ChartHeightIn( prepared, false, query, chart, body, canonical );
	}
	/// <summary>One expansion of the optional-geography height used by the sea. With a prepared query it is exactly
	/// HeightAtIn( query, chart ) (triangle) or SampleChartIn( query, chart ).x (no triangle). Without a PlanetGeography
	/// in the scene it is exactly HeightOn( body, canonical ), whose cached branch is then unreachable (SampleBody's
	/// path). Both share one SurfaceHeightIn, one pre-bake field and one AuthoredHeight.</summary>
	public static float ChartHeightIn( bool prepared, bool triangle, PlanetGeographyQuery query, Vector2 chart, PlanetBody body, Vector3 canonical )
	{
		if ( prepared && triangle && query.RenderReady && !InAuthoredChart( query, chart ) ) return SurfaceHeightIn( query, DirectionAt( chart, query.Radius ) );
		var direction = Vector3.Zero;
		var xz = chart;
		float threshold = DefaultSeaThreshold, heightLimit = MaximumHeight;
		int seed = 0, kind = 0, style = 0;
		bool authoredLand = false, authored = false;
		if ( prepared )
		{
			// SampleChartIn
			if ( query.BodyKind >= 3 ) return 0f;
			kind = query.BodyKind; seed = query.Seed; style = query.Style; heightLimit = query.HeightLimit; threshold = query.Threshold;
			authoredLand = query.AuthoredLand;
			authored = InAuthoredChart( query, chart );
			if ( !authored )
			{
				direction = DirectionAt( chart, query.Radius );
				if ( query.RenderReady ) return CachedDirectionIn( query, direction ).x;
			}
		}
		else
		{
			// SampleBody with no geography component
			kind = body.IsValid() ? body.Kind : 0;
			if ( kind >= 3 ) return 0f;
			heightLimit = body.IsValid() ? body.SurfaceHeightLimit : MaximumHeight;
			float radius = body.IsValid() ? body.SafeRadius() : 1300f;
			var center = body.IsValid() ? body.Center : new Vector3( 0f, -radius, 0f );
			direction = normalize( canonical - center );
			seed = body.IsValid() ? body.Seed : 0;
			style = body.IsValid() ? body.MaterialStyle : 0;
			authoredLand = !body.IsValid() || (body.AuthoredLand && kind == 0);
			xz = new Vector2( 1000f, 0f );
			if ( authoredLand && direction.y > cos( 650f / radius ) )
			{
				var bodyChart = body.IsValid() ? body.ToChart( canonical ) : PlanetSpace.ToLocalAt( canonical, radius );
				xz = new Vector2( bodyChart.x, bodyChart.z );
				authored = xz.Length < 450f;
			}
			if ( !authored )
			{
				var surface = body.IsValid() ? body.GameObject.Get<PlanetGlobeTerrain>() : GameObject.None.Get<PlanetGlobeTerrain>();
				if ( surface.IsValid() && surface.Ready ) return surface.Sample( direction ).x;
			}
		}
		var value = Vector4.Zero;
		if ( !authored ) value = VirtualBodyMap( direction, threshold, seed, kind, style, heightLimit );
		return AuthoredHeight( value, xz, authoredLand ).x;
	}
	public static Vector4 SampleOn( PlanetBody body, Vector3 canonical )
	{
		return SampleBody( body, canonical, true );
	}
	/// <summary>SampleOn at a point relative to the body's centre in its own axes.</summary>
	public static Vector4 SampleOnRelative( PlanetBody body, Vector3 relative ) => SampleBodyRelative( body, relative, true );
	// Orbital shading must not change when selection swaps the one detailed cache.
	public static Vector4 SampleOrbitalOn( PlanetBody body, Vector3 canonical ) => SampleBody( body, canonical, false );
	/// <summary>Ready-body render lookup; collision keeps SampleOn's deterministic pre-bake fallback.</summary>
	public static Vector4 SampleCachedBody( PlanetBody body, Vector3 canonical )
	{
		if ( !body.IsValid() || !body.HasSurface ) return Vector4.Zero;
		return SampleCachedRelative( body, body.ToRelative( canonical ) );
	}
	/// <summary>Render lookup without adding a distant solar-system center and losing sub-metre surface detail.</summary>
	public static Vector4 SampleCachedRelative( PlanetBody body, Vector3 relative )
	{
		if ( !body.IsValid() || !body.HasSurface ) return Vector4.Zero;
		return SampleCachedDirection( body, normalize( relative ) );
	}
	public static Vector4 SampleCachedDirection( PlanetBody body, Vector3 direction )
	{
		if ( !body.IsValid() || !body.HasSurface ) return Vector4.Zero;
		var geography = Scene.First<PlanetGeography>();
		if ( geography.IsValid() ) return CachedDirectionIn( geography.PrepareBodyQuery( body ), direction );
		var surface = body.GameObject.Get<PlanetGlobeTerrain>();
		return surface.IsValid() && surface.Ready ? surface.Sample( direction ) : Vector4.Zero;
	}
	public static Vector3 NormalCachedDirection( PlanetBody body, Vector3 direction )
	{
		var geography = Scene.First<PlanetGeography>();
		if ( !body.IsValid() || !geography.IsValid() ) return direction;
		return NormalCachedIn( geography.PrepareBodyQuery( body ), direction );
	}
	/// <summary>Prepared-query normal: reuse one resolved body/cache identity for all five samples.</summary>
	public static Vector3 NormalCachedIn( PlanetGeographyQuery query, Vector3 direction )
	{
		return NormalFilteredIn( query, direction, CachedDirectionIn( query, direction ).x, 0f );
	}
	/// <summary>Filter geological slopes to the rendered cell. The fine-cache spacing remains the
	/// minimum, and callers reuse the centre height already sampled for the material.</summary>
	public static Vector3 NormalFilteredIn( PlanetGeographyQuery query, Vector3 direction, float height, float cellSpan )
	{
		float e = mix( 1f / (PlanetGlobeTerrain.Size - 3f), 1f / (Width - 3f), query.Cached ? query.CacheBlend : 0f );
		float radial = max( query.Radius + height, query.Radius * 0.1f );
		float wide = smoothstep( e, e * 2f, cellSpan );
		var fine = direction;
		// Preserve the existing finest-cache normal exactly. Its tiny basis seam must not
		// be amplified by widening this orientation-dependent central-difference stencil.
		var right = cross( direction, abs( direction.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f ) ).Normal;
		var forward = cross( right, direction ).Normal;
		// A fixed tetrahedron has no latitude or pole cut. Project each offset onto the
		// tangent plane; its four outer products sum to 4I, recovering the height gradient.
		// The scale gives the same mean squared tangent radius as the central stencil.
		float span = max( e, cellSpan ) * 0.70710678f;
		Vector3 a = new Vector3( 1f, -1f, -1f ), b = new Vector3( -1f, -1f, 1f );
		Vector3 c = new Vector3( -1f, 1f, -1f ), d = new Vector3( 1f, 1f, 1f );
		// Taps 0..3: central differences (wide < 1); taps 4..7: tetrahedron (wide > 0). One cache lookup expansion.
		float h0 = 0f, h1 = 0f, h2 = 0f, h3 = 0f, h4 = 0f, h5 = 0f, h6 = 0f, h7 = 0f;
		for ( int tap = wide < 1f ? 0 : 4; tap < (wide > 0f ? 8 : 4); tap++ )
		{
			Vector3 sample;
			if ( tap < 4 )
			{
				var axis = tap < 2 ? right : forward;
				sample = ((tap & 1) == 0 ? direction + axis * e : direction - axis * e).Normal;
			}
			else
			{
				var corner = tap == 4 ? a : tap == 5 ? b : tap == 6 ? c : d;
				sample = (direction + (corner - direction * dot( corner, direction )) * span).Normal;
			}
			float tapHeight = CachedDirectionIn( query, sample ).x;
			if ( tap == 0 ) h0 = tapHeight; else if ( tap == 1 ) h1 = tapHeight; else if ( tap == 2 ) h2 = tapHeight; else if ( tap == 3 ) h3 = tapHeight;
			else if ( tap == 4 ) h4 = tapHeight; else if ( tap == 5 ) h5 = tapHeight; else if ( tap == 6 ) h6 = tapHeight; else h7 = tapHeight;
		}
		if ( wide < 1f )
		{
			float dx = h0 - h1;
			float dz = h2 - h3;
			fine = (direction - (right * dx + forward * dz) / (2f * e * radial)).Normal;
		}
		if ( wide <= 0f ) return fine;
		var gradient = (a * h4 + b * h5 + c * h6 + d * h7) / (4f * span);
		gradient -= direction * dot( direction, gradient );
		var filtered = (direction - gradient / radial).Normal;
		return wide >= 1f ? filtered : mix( fine, filtered, wide ).Normal;
	}
	static Vector4 SampleBody( PlanetBody body, Vector3 canonical, bool cached )
	{
		float radius = body.IsValid() ? body.SafeRadius() : 1300f;
		return SampleBodyRelative( body, body.IsValid() ? body.ToRelative( canonical ) : canonical + new Vector3( 0f, radius, 0f ), cached );
	}
	/// <summary>SampleBody at a point relative to the body's centre in its own axes (the body turns).</summary>
	static Vector4 SampleBodyRelative( PlanetBody body, Vector3 relative, bool cached )
	{
		int kind = body.IsValid() ? body.Kind : 0;
		if ( kind >= 3 ) return Vector4.Zero;
		float heightLimit = body.IsValid() ? body.SurfaceHeightLimit : MaximumHeight;
		float radius = body.IsValid() ? body.SafeRadius() : 1300f;
		var direction = normalize( relative );
		int seed = body.IsValid() ? body.Seed : 0, bodyId = body.IsValid() ? body.BodyId : 0;
		int style = body.IsValid() ? body.MaterialStyle : 0;
		bool authoredLand = !body.IsValid() || (body.AuthoredLand && kind == 0);
		var xz = new Vector2( 1000f, 0f );
		bool authored = false;
		if ( authoredLand && direction.y > cos( 650f / radius ) )
		{
			var chart = PlanetSpace.ToLocalAt( relative - new Vector3( 0f, radius, 0f ), radius );
			xz = new Vector2( chart.x, chart.z );
			authored = xz.Length < 450f;
		}
		// The authored land and the pre-bake field share one AuthoredHeight expansion.
		var value = Vector4.Zero;
		if ( !authored )
		{
			var geography = Scene.First<PlanetGeography>();
			float threshold = geography.IsValid() ? geography.SeaThreshold : DefaultSeaThreshold;
			if ( geography.IsValid() )
			{
				var query = geography.PrepareBodyQuery( body );
				if ( query.RenderReady ) return CachedDirectionIn( query, direction );
			}
			var surface = body.IsValid() ? body.GameObject.Get<PlanetGlobeTerrain>() : GameObject.None.Get<PlanetGlobeTerrain>();
			if ( surface.IsValid() && surface.Ready ) return surface.Sample( direction );
			value = VirtualBodyMap( direction, threshold, seed, kind, style, heightLimit );
			if ( kind == 0 ) value = Climate( value, direction, threshold, seed, body.IsValid() ? body.Axis : new Vector3( 0f, 1f, 0f ), radius );
		}
		else
		{
			// The authored land's height below; its climate is the planet's (the cached maps, or the field itself).
			var geography = Scene.First<PlanetGeography>();
			var query = geography.IsValid() ? geography.PrepareBodyQuery( body ) : new PlanetGeographyQuery();
			if ( geography.IsValid() && query.RenderReady ) value = CachedMapsIn( query, direction );
			else value = Climate( Vector4.Zero, direction, geography.IsValid() ? geography.SeaThreshold : DefaultSeaThreshold, seed, body.IsValid() ? body.Axis : new Vector3( 0f, 1f, 0f ), radius );
		}
		return AuthoredHeight( value, xz, authoredLand );
	}
	/// <summary>The physical ground height, one path for every body: the authored land's heights in its region,
	/// elsewhere the cache triangle the terrain mesh draws (SurfaceHeightIn), or before the cache is ready the pre-bake
	/// field. The paths share one prepared query, one cache lookup expansion, one pre-bake field and one AuthoredHeight.</summary>
	public static float HeightOn( PlanetBody body, Vector3 canonical )
	{
		float radius = body.IsValid() ? body.SafeRadius() : 1300f;
		return HeightOnRelative( body, body.IsValid() ? body.ToRelative( canonical ) : canonical + new Vector3( 0f, radius, 0f ) );
	}
	/// <summary>HeightOn for a point relative to the body's centre: exact at any solar-system distance (walkers and
	/// placed things keep body-relative positions; adding the body's centre would cost centimetres that change every
	/// tick).</summary>
	public static float HeightOnRelative( PlanetBody body, Vector3 relative )
	{
		bool valid = body.IsValid();
		var geography = Scene.First<PlanetGeography>();
		bool prepared = geography.IsValid();
		var query = prepared ? geography.PrepareBodyQuery( body ) : new PlanetGeographyQuery();
		int kind = valid ? body.Kind : 0;
		if ( kind >= 3 ) return 0f;
		float heightLimit = valid ? body.SurfaceHeightLimit : MaximumHeight;
		float radius = valid ? body.SafeRadius() : 1300f;
		var direction = normalize( relative );
		int seed = valid ? body.Seed : 0;
		int style = valid ? body.MaterialStyle : 0;
		bool authoredLand = !valid || (body.AuthoredLand && kind == 0);
		var xz = new Vector2( 1000f, 0f );
		bool authored = false;
		if ( authoredLand && direction.y > cos( 650f / radius ) )
		{
			var chart = PlanetSpace.ToLocalAt( relative - new Vector3( 0f, radius, 0f ), radius );
			xz = new Vector2( chart.x, chart.z );
			authored = xz.Length < 450f;
		}
		if ( !authored && prepared && query.RenderReady ) return SurfaceTapsIn( query, direction, valid && body.HasSurface );
		var value = Vector4.Zero;
		if ( !authored )
		{
			var surface = valid ? body.GameObject.Get<PlanetGlobeTerrain>() : GameObject.None.Get<PlanetGlobeTerrain>();
			if ( surface.IsValid() && surface.Ready ) return surface.Sample( direction ).x;
			value = VirtualBodyMap( direction, prepared ? geography.SeaThreshold : DefaultSeaThreshold, seed, kind, style, heightLimit );
		}
		return AuthoredHeight( value, xz, authoredLand ).x;
	}
	/// <summary>The ground's normal at an inertial point, in the inertial axes.</summary>
	public static Vector3 NormalOn( PlanetBody body, Vector3 canonical )
	{
		float radius = body.IsValid() ? body.SafeRadius() : 1300f;
		if ( !body.IsValid() ) return NormalOnRelative( body, canonical + new Vector3( 0f, radius, 0f ) );
		return body.DirectionFromRelative( NormalOnRelative( body, body.ToRelative( canonical ) ) );
	}
	/// <summary>The ground's normal at a point relative to the body's centre, in the body's own axes.</summary>
	public static Vector3 NormalOnRelative( PlanetBody body, Vector3 relative )
	{
		float radius = body.IsValid() ? body.SafeRadius() : 1300f;
		float e = MathF.Min( 0.5f, radius * 0.005f );
		var a = new Vector3( 1f, -1f, -1f );
		var b = new Vector3( -1f, -1f, 1f );
		var c = new Vector3( -1f, 1f, -1f );
		var d = new Vector3( 1f, 1f, 1f );
		// One HeightOn expansion for the four tetrahedron taps.
		float da = 0f, db = 0f, dc = 0f, dd = 0f;
		int taps = 1;   // raised to four by the first tap: a runtime trip count, never unrolled
		for ( int tap = 0; tap < taps; tap++ )
		{
			taps = 4;
			var corner = tap == 0 ? a : tap == 1 ? b : tap == 2 ? c : d;
			float distance = (relative + corner * e).Length - radius - HeightOnRelative( body, relative + corner * e );
			if ( tap == 0 ) da = distance; else if ( tap == 1 ) db = distance; else if ( tap == 2 ) dc = distance; else dd = distance;
		}
		return normalize( a * da + b * db + c * dc + d * dd );
	}
}
