using static Sandbox.Gpu.Glsl;

/// <summary>
/// The composed layers of a land (docs/biomes.md, "Placement model"; docs/one-world.md): what the placed
/// sites, their roads and the groves write at a place, read by the terrain's bake (terraforming), the ground paint and
/// the vegetation field. The sites themselves are content: decided offline (tools/bake-sites.mjs, SiteJudge) and read
/// from sites/placed.bin through <see cref="PlacedSites"/>; nothing here decides a site.
///
/// Stages, in precedence order:
/// 1. **Landmarks and POIs**: the tiers of sites.md (major, natural, site, minor: 1150 / 700 / 460 / 230 m cells). A site
///    terraforms (<see cref="Terraform"/>: flattens to its base height with a blend skirt, baked into PlanetGeography's
///    map so collision, the VG terrain and the material all see it) and sets topology POI / Landmark / Clearing /
///    LandingPad / NoDecor.
/// 2. **Roads and paths**: the baked roads join POIs to their lattice neighbours, meandering, carved 0.25 m and painted;
///    game trails are an isoline of a 110 m noise. Rivers and lakes: topology bits reserved.
/// 3. **Formations** (64 m cells): rock outcrops aligned with slope, fallen logs, dead trees, cactus stands.
/// 4. **Groves**: seed trees (32 m cells) with species associations through <see cref="Factor"/>
///    (VegetationField.Composition): canopy in cores, bushes at edges, ferns under, flowers in sunny meadows.
/// 5. **Ground cover** (D) reads <see cref="TopologyAt"/> and the filters last.
/// </summary>
public static class BiomeComposition
{
	// Layers = the tiers of sites.md, highest first (spacing scaled to our bodies: Earth is 1.3 km in radius), then
	// formations and groves.
	public const int Majors = 0;
	public const int Naturals = 1;
	public const int Sites = 2;
	public const int Minors = 3;
	public const int Formations = 4;
	public const int Groves = 5;
	public const int LayerCount = 5;
	/// <summary>Candidates stay this share of a cell away from its faces: spacing >= (1 - 2 Margin) cells.</summary>
	public const float Margin = 0.2f;
	public static float CellSize( int layer ) => layer == Majors ? 1150f : layer == Naturals ? 700f : layer == Sites ? 460f : layer == Minors ? 230f : layer == Formations ? 64f : 32f;
	/// <summary>The largest clearing + skirt a layer's site carves (m); queries look this far. Below (0.5 + Margin) cells.</summary>
	public static float Reach( int layer ) => layer == Majors ? 140f : layer == Naturals ? 50f : layer == Sites ? 70f : layer == Minors ? 22f : 14f;
	/// <summary>Share of the suitable cells that hold a site (the rest stays wild).</summary>
	public static float Occupancy( int layer ) => layer == Majors ? 0.95f : layer == Naturals ? 0.85f : layer == Sites ? 0.9f : layer == Minors ? 0.7f : 0.75f;
	public const float RoadWidth = 2.2f;
	public const float RoadDepth = 0.25f;

	// ---- topology bits (biomes.md "Layers") ------------------------------------------------------------------------
	public const uint Ocean = 1u;
	public const uint BeachBit = 2u;
	public const uint River = 4u;
	public const uint Lake = 8u;
	public const uint Cliff = 16u;
	public const uint Forest = 32u;
	public const uint Meadow = 64u;
	public const uint Road = 128u;
	public const uint Path = 256u;
	public const uint Clearing = 512u;
	public const uint Landmark = 1024u;
	public const uint Poi = 2048u;
	public const uint LandingPad = 4096u;
	public const uint NoDecor = 8192u;

	// ---- the body -------------------------------------------------------------------------------------------------
	/// <summary>The raw-field parameters of a body (what PlanetGeography bakes from).</summary>
	public static ComposeBody Of( PlanetBody body )
	{
		var b = new ComposeBody();
		bool valid = body.IsValid();
		b.CbRadius = valid ? body.SafeRadius() : 1300f;
		b.CbSeed = valid ? body.Seed : 0;
		b.CbKind = valid ? body.Kind : 0;
		b.CbStyle = valid ? body.MaterialStyle : 0;
		b.CbHeightLimit = valid ? body.SurfaceHeightLimit : PlanetGeography.MaximumHeight;
		b.CbAuthored = (!valid || body.AuthoredLand) && b.CbKind == 0;
		var geography = Scene.First<PlanetGeography>();
		b.CbThreshold = geography.IsValid() ? geography.SeaThreshold : PlanetGeography.DefaultSeaThreshold;
		b.CbComposed = b.CbKind == 0;
		b.CbAxis = valid ? body.Axis : new Vector3( 0f, 1f, 0f );
		return b;
	}
	/// <summary>The bake's parameters as a composed body (PlanetGeography.Bake).</summary>
	public static ComposeBody OfBake( float radius, int seed, int kind, int style, float heightLimit, float threshold, bool authored, Vector3 axis )
	{
		var b = new ComposeBody();
		b.CbRadius = radius; b.CbSeed = seed; b.CbKind = kind; b.CbStyle = style; b.CbHeightLimit = heightLimit; b.CbThreshold = threshold;
		b.CbAuthored = authored && kind == 0; b.CbComposed = kind == 0; b.CbAxis = axis;
		return b;
	}

	// ---- the grid --------------------------------------------------------------------------------------------------
	public static uint CellHash( int layer, int x, int y, int z, int seed )
	{
		return Random.Hash( (uint)x * 73856093u ^ (uint)y * 19349663u ^ (uint)z * 83492791u ^ (uint)(layer + 1) * 0x9E3779B1u ^ (uint)seed * 0x85EBCA77u );
	}
	/// <summary>The candidate of a cell, body-relative metres.</summary>
	public static Vector3 Candidate( int layer, int x, int y, int z, uint hash )
	{
		var j = new Vector3( Random.Float( hash ), Random.Float( hash + 1u ), Random.Float( hash + 2u ) );
		return (new Vector3( x, y, z ) + new Vector3( Margin ) + j * (1f - 2f * Margin)) * CellSize( layer );
	}
	/// <summary>True when a cell's candidate lies in the shell of cells around the surface (else nothing is there).</summary>
	public static bool InShell( int layer, Vector3 candidate, float radius ) => abs( candidate.Length - radius ) <= CellSize( layer ) * 0.5f;
	/// <summary>Body-fixed tangent frame at a direction (the one FieldInstances and VegetationField.Seat use).</summary>
	public static Vector3 Right( Vector3 up ) => cross( up, abs( up.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f ) ).Normal;
	public static Vector3 Forward( Vector3 up ) => cross( Right( up ), up ).Normal;
	public static Vector3Int CellOf( int layer, Vector3 relative )
	{
		var c = floor( relative / CellSize( layer ) );
		return new Vector3Int( (int)c.x, (int)c.y, (int)c.z );
	}

	// ---- biomes ----------------------------------------------------------------------------------------------------
	// Indices match workstream E's Biome (Code/Biome.gs). Until E's climate lands, BiomeOf is a stand-in from the
	// geography this checkout has (height, moisture, mountain, slope) and a latitude about the body's z axis.
	public const int Ice = 0;
	public const int Tundra = 1;
	public const int Boreal = 2;
	public const int Temperate = 3;
	public const int Grassland = 4;
	public const int Desert = 5;
	public const int Savanna = 6;
	public const int Tropical = 7;
	public const int Wetland = 8;
	public const int Alpine = 9;
	public const int Beach = 10;
	public const int Mediterranean = 11;
	public const int Badlands = 12;
	public const int Oasis = 13;
	public const int Volcanic = 14;

	// ---- stage 1 and 3: sites --------------------------------------------------------------------------------------
	/// <summary>A site's local frame: x right, z forward (the approach / downhill / the water), in body-fixed directions.</summary>
	public static Vector3 SiteRight( CompositionSite s ) => Right( s.CsDirection ) * cos( s.CsYaw ) - Forward( s.CsDirection ) * sin( s.CsYaw );
	public static Vector3 SiteForward( CompositionSite s ) => Right( s.CsDirection ) * sin( s.CsYaw ) + Forward( s.CsDirection ) * cos( s.CsYaw );
	/// <summary>The body-fixed direction of a site-local point (x right, z forward, metres).</summary>
	public static Vector3 LocalToDirection( CompositionSite s, float radius, float x, float z )
	{
		return normalize( s.CsDirection * radius + SiteRight( s ) * x + SiteForward( s ) * z );
	}
	/// <summary>Site-local (x, z) metres of a direction near the site.</summary>
	public static Vector2 DirectionToLocal( CompositionSite s, float radius, Vector3 direction )
	{
		var offset = (direction / max( dot( direction, s.CsDirection ), 0.5f ) - s.CsDirection) * radius;
		return new Vector2( dot( offset, SiteRight( s ) ), dot( offset, SiteForward( s ) ) );
	}

	/// <summary>A placed set piece (an authored Prop of Kind 0, on the body the scene is authored on) within this
	/// distance (m) of a direction: generated sites keep clear of placed ones.</summary>
	public static bool AuthoredNear( ComposeBody b, Vector3 direction, float distance )
	{
		if ( !b.CbAuthored || direction.y < cos( 520f / b.CbRadius ) ) return false;
		var chart = PlanetSpace.ToLocalAt( direction * b.CbRadius - new Vector3( 0f, b.CbRadius, 0f ), b.CbRadius );
		var xz = new Vector2( chart.x, chart.z );
		foreach ( var prop in Scene.All<Prop>() )
		{
			// authored set pieces only: a composed prop entity (ComposeMesh >= 0) stands at the camera's ground point
			if ( prop.Kind != 0 || prop.ComposeMesh >= 0 ) continue;
			var q = Isl.FromSbox( prop.WorldPosition );
			if ( (new Vector2( q.x, q.z ) - xz).Length < distance ) return true;
		}
		return false;
	}

	// ---- stage 2: roads ---------------------------------------------------------------------------------------------
	/// <summary>Distance (m) from a direction to the meandering road between two POI sites; 1e9 when there is no road.
	/// A road exists when both sites exist, they are under 1.6 cells apart and its quarter points are on land.</summary>
	static float RoadDistance( ComposeBody b, Vector3 p, CompositionSite a, CompositionSite c )
	{
		var da = a.CsLanding; var dc = c.CsLanding;
		float length = (da - dc).Length * b.CbRadius;
		if ( length > CellSize( Sites ) * 1.6f || length < 1f ) return 1e9f;
		// Position along the chord and the meander's offset from it.
		var axis = normalize( dc - da );
		float t = clamp( dot( p - da, axis ) / max( (dc - da).Length, 1e-6f ), 0f, 1f );
		var closest = normalize( mix( da, dc, t ) );
		var side = cross( axis, closest ).Normal;
		float wiggle = sin( t * 3.14159265f ) * (sin( t * 9.4f + (float)(a.CsSeed & 255u) ) * 9f + sin( t * 23f + (float)(c.CsSeed & 127u) ) * 2.5f);
		float offset = dot( p - closest, side ) * b.CbRadius - wiggle;
		float along = (p - closest).Length * b.CbRadius;
		float distance = sqrt( max( along * along - dot( p - closest, side ) * dot( p - closest, side ) * b.CbRadius * b.CbRadius, 0f ) + offset * offset );
		return distance;
	}

	/// <summary>Everything the stages wrote around a direction: soft weights (0..1), the terraform target and the paint.
	/// Sites come from the placed sites' table (the 2x2x2 cells of each layer's grid nearest the point: candidates outside
	/// them are at least (0.5 + Margin) cells away, beyond every Reach); roads from the point's Sites cell and its six
	/// neighbours.</summary>
	public static TopologySample TopologyAt( ComposeBody b, Vector3 direction )
	{
		var m = new TopologySample();
		var cache = Scene.First<PlacedSites>();
		bool sites = cache.IsValid() && cache.Ready;
		m.TsFlattenHeight = 0f;
		if ( !b.CbComposed ) return m;
		var p = direction * b.CbRadius;
		for ( int layer = 0; layer < Loop.Rolled( LayerCount + 1 ); layer++ )
		{
			if ( layer < LayerCount && !sites ) continue;
			float size = CellSize( layer ), reach = layer < LayerCount ? Reach( layer ) : 16f;
			var base0 = floor( p / size - 0.5f );
			for ( int corner = 0; corner < Loop.Rolled( 8 ); corner++ )
			{
				int x = (int)base0.x + (corner & 1), y = (int)base0.y + ((corner >> 1) & 1), z = (int)base0.z + (corner >> 2);
				uint hash = CellHash( layer, x, y, z, b.CbSeed );
				var c = Candidate( layer, x, y, z, hash );
				if ( !InShell( layer, c, b.CbRadius ) ) continue;
				float distance = (c.Normal - direction).Length * b.CbRadius;
				if ( distance > reach ) continue;
				if ( layer == Groves )
				{
					// Seed trees: a grove of 8..15 m around each kept candidate.
					if ( Random.Float( hash + 3u ) > 0.85f ) continue;
					float r = mix( 8f, 15f, Random.Float( hash + 4u ) );
					m.TsGrove = max( m.TsGrove, 1f - smoothstep( 0.45f, 1f, distance / r ) );
					continue;
				}
				var site = cache.CachedSite( layer, x, y, z );
				if ( !site.CsValid ) continue;
				float d = (site.CsDirection - direction).Length * b.CbRadius;
				var foot = BiomeKits.KitFootprint[site.CsKit];
				if ( layer == Formations )
				{
					m.TsFootprint = max( m.TsFootprint, 1f - smoothstep( site.CsRadius * 0.6f, site.CsRadius, d ) );
					if ( (BiomeKits.KitFlags[site.CsKit] & BiomeKits.FlagOutcrop) != 0 )
						m.TsOutcrop = max( m.TsOutcrop, 1f - smoothstep( 0.3f, 1f, d / (site.CsRadius * 2.2f) ) );
					continue;
				}
				float clear = 1f - smoothstep( site.CsRadius * 0.8f, site.CsRadius, d );
				if ( clear > m.TsClear ) { m.TsClear = clear; m.TsSiteKind = layer <= Naturals ? 2 : 1; }
				m.TsCore = max( m.TsCore, 1f - smoothstep( foot.x * 0.85f, foot.x, d ) );
				// Terraform: level to the site's base height over the flatten radius, a smooth skirt beyond.
				if ( foot.y > 0f )
				{
					float flat = 1f - smoothstep( foot.y, foot.y + foot.z, d );
					if ( flat > m.TsFlatten ) { m.TsFlatten = flat; m.TsFlattenHeight = site.CsGround; }
				}
				m.TsRing = max( m.TsRing, smoothstep( site.CsRadius * 0.85f, site.CsRadius, d ) * (1f - smoothstep( site.CsRadius * 1.1f, site.CsRadius * 1.6f, d )) );
				// Paint strokes in the site's frame (a path to the door, a trodden hearth, a flagstone road).
				var anchors = BiomeKits.KitAnchors[site.CsKit];
				if ( anchors.w > 0f && d < site.CsRadius * 2.2f + 40f )
				{
					var local = DirectionToLocal( site, b.CbRadius, direction );
					int first = (int)anchors.z, count = (int)anchors.w;
					for ( int i = 0; i < Loop.Rolled( 8 ); i++ )
					{
						if ( i >= count ) break;
						var line = BiomeKits.PaintLine[first + i];
						var info = BiomeKits.PaintInfo[first + i];
						var a = new Vector2( line.x, line.y ); var ab = new Vector2( line.z, line.w ) - a;
						float t = clamp( dot( local - a, ab ) / max( dot( ab, ab ), 1e-4f ), 0f, 1f );
						float stroke = 1f - smoothstep( info.x * 0.7f, info.x, (local - a - ab * t).Length );
						int type = (int)info.y;
						if ( type == BiomeKits.PaintFlagstone ) m.TsFlagstone = max( m.TsFlagstone, stroke );
						else if ( type == BiomeKits.PaintSand ) m.TsSand = max( m.TsSand, stroke );
						else if ( type == BiomeKits.PaintSnow ) m.TsSnow = max( m.TsSnow, stroke );
						else m.TsPaint = max( m.TsPaint, stroke );
					}
				}
				if ( (BiomeKits.KitFlags[site.CsKit] & BiomeKits.FlagLanding) != 0 )
				{
					float pad = (site.CsLanding - direction).Length * b.CbRadius;
					m.TsLanding = max( m.TsLanding, 1f - smoothstep( 10f, 13f, pad ) );
					float padFlat = 1f - smoothstep( 11f, 11f + 12f, pad );
					if ( padFlat > m.TsFlatten ) { m.TsFlatten = padFlat; m.TsFlattenHeight = site.CsLandingGround; }
				}
			}
		}
		if ( sites )
		{
			// Roads: the Sites cell holding the point, against its six lattice neighbours (stage 2).
			var cell = CellOf( Sites, p );
			var c0 = Candidate( Sites, cell.x, cell.y, cell.z, CellHash( Sites, cell.x, cell.y, cell.z, b.CbSeed ) ).Normal;
			float road = 1e9f;
			bool hereKnown = false;
			var here = new CompositionSite();
			for ( int axis = 0; axis < Loop.Rolled( 6 ); axis++ )
			{
				int sign = axis < 3 ? 1 : -1, a = axis % 3;
				int nx = cell.x + (a == 0 ? sign : 0), ny = cell.y + (a == 1 ? sign : 0), nz = cell.z + (a == 2 ? sign : 0);
				// Cheap reject on the candidates alone before evaluating any site.
				var c1 = Candidate( Sites, nx, ny, nz, CellHash( Sites, nx, ny, nz, b.CbSeed ) ).Normal;
				var chord = c1 - c0;
				float t = clamp( dot( direction - c0, chord ) / max( dot( chord, chord ), 1e-9f ), 0f, 1f );
				if ( (direction - (c0 + chord * t)).Length * b.CbRadius > 70f ) continue;
				if ( !hereKnown ) { here = cache.CachedSite( Sites, cell.x, cell.y, cell.z ); hereKnown = true; }
				if ( !here.CsValid ) break;
				var there = cache.CachedSite( Sites, nx, ny, nz );
				if ( !there.CsValid ) continue;
				if ( (here.CsRoads & (1 << axis)) == 0 ) continue;
				float distance = RoadDistance( b, direction, here, there );
				if ( distance < RoadWidth * 2f ) road = min( road, distance );
			}
			m.TsRoad = 1f - smoothstep( RoadWidth * 0.6f, RoadWidth * 1.3f, road );
		}
		// Game trails: an isoline of a 110 m noise, about 2.5 m wide.
		float offset = (float)(b.CbSeed % 97);
		float n = PlanetGeography.Noise( direction * (b.CbRadius / 110f) + new Vector3( -4.4f, 9.2f, 1.3f ) + offset );
		m.TsTrail = 1f - smoothstep( 0.016f, 0.03f, abs( n - 0.5f ) );
		m.TsEdge = smoothstep( 0.02f, 0.35f, m.TsGrove ) * (1f - smoothstep( 0.55f, 0.9f, m.TsGrove ));
		return m;
	}

	/// <summary>The topology bits of a sample, given the ground height and slope there (after terraforming).</summary>
	public static uint Flags( TopologySample m, float height, float slope )
	{
		uint f = 0u;
		if ( height < 0f ) f |= Ocean;
		else if ( height < 2.4f && slope < 0.15f ) f |= BeachBit;
		if ( slope > 0.45f ) f |= Cliff;
		if ( m.TsRoad > 0.5f ) f |= Road;
		if ( m.TsTrail > 0.5f && slope < 0.22f ) f |= Path;
		if ( m.TsClear > 0.5f ) f |= Clearing | (m.TsSiteKind == 2 ? Landmark : Poi);
		if ( m.TsCore > 0.5f || m.TsFlagstone > 0.5f ) f |= NoDecor;
		if ( m.TsPaint > 0.5f ) f |= Path;
		if ( m.TsLanding > 0.5f ) f |= LandingPad | NoDecor;
		if ( m.TsFootprint > 0.5f ) f |= NoDecor;
		if ( m.TsGrove > 0.4f ) f |= Forest;
		else if ( m.TsClear < 0.5f && height > 1.2f && slope < 0.18f ) f |= Meadow;
		return f;
	}
	/// <summary>Topology bits at a body-fixed direction on a body (runtime; the cached ground height and slope).</summary>
	public static uint FlagsAt( PlanetBody body, Vector3 direction )
	{
		var site = VegetationField.Site( body, direction );
		return Flags( TopologyAt( Of( body ), direction ), site.Height, site.Slope );
	}

	// ---- stage 1 and 2 reach the height map: terraforming ----------------------------------------------------------
	/// <summary>The terraformed geography sample (x = height): flattened around sites and landing pads, roads carved.
	/// PlanetGeography's bake applies it to every texel, so collision, VG terrain bounds and the material see it.</summary>
	public static Vector4 Terraform( ComposeBody b, Vector3 direction, Vector4 value )
	{
		if ( !b.CbComposed || value.x < -2f ) return value;
		// Authored land's heightfield stays authoritative under its own set pieces.
		if ( b.CbAuthored && direction.y > cos( 450f / b.CbRadius ) ) return value;
		var m = TopologyAt( b, direction );
		float h = mix( value.x, m.TsFlattenHeight, m.TsFlatten );
		h -= RoadDepth * m.TsRoad * (1f - m.TsFlatten) * smoothstep( 0.5f, 1.5f, h );
		value.x = h;
		return value;
	}

	// ---- stage 4: groves through the vegetation field --------------------------------------------------------------
	/// <summary>The composition's factor on a species' density at a site (VegetationField.Composition's body).</summary>
	public static float Factor( VegetationSite site, int species )
	{
		var body = PlanetSpace.ActiveBody();
		var b = Of( body );
		// Hand-placed content excludes the field's trees, palms and bushes around it (PCG's exclusion volumes): the
		// beach, pier and boat keep their authored look; around them the field grows alongside the placed palms.
		if ( species <= VegetationField.Bush && AuthoredNear( b, site.Direction, 10f ) ) return 0f;
		var m = TopologyAt( b, site.Direction );
		float open = (1f - m.TsClear) * (1f - m.TsLanding);
		float lane = max( m.TsTrail * (1f - smoothstep( 0.12f, 0.22f, site.Slope )), m.TsRoad );
		if ( species == VegetationField.Palm )
			return open * (1f - m.TsFootprint) * (1f - 0.9f * lane) * mix( 0.55f, 1.4f, m.TsGrove );
		if ( species == VegetationField.Broadleaf )
			return open * (1f - m.TsFootprint) * (1f - 0.92f * lane) * mix( 0.3f, 1.75f, m.TsGrove );
		if ( species == VegetationField.Bush )
			return open * (1f - m.TsFootprint) * (1f - 0.85f * lane) * mix( 0.45f, 1.7f, m.TsEdge );
		if ( species == VegetationField.Fern )
			return open * (1f - 0.8f * m.TsFootprint) * (1f - 0.7f * lane) * mix( 0.35f, 1.5f, m.TsGrove );
		if ( species == VegetationField.GrassClump )
			return (1f - 0.85f * m.TsClear) * (1f - m.TsLanding) * (1f - 0.75f * lane) * mix( 1.25f, 0.7f, m.TsGrove );
		if ( species == VegetationField.Rock )
			return open * (1f - 0.7f * lane) * mix( 0.4f, 3f, m.TsOutcrop );
		if ( species == VegetationField.Pebble )
			return (1f - 0.6f * m.TsClear) * (mix( 0.8f, 2.2f, m.TsOutcrop ) + 0.8f * lane);
		// flowers: sunny meadows, the ring around a camp, thin under groves and on the trail
		return clamp( 1f - 0.7f * m.TsClear + 0.6f * m.TsRing, 0f, 1.6f ) * (1f - m.TsLanding) * (1f - 0.6f * lane) * mix( 1.5f, 0.35f, m.TsGrove );
	}

	/// <summary>Trodden ground 0..1 (a clearing's floor, a landing pad, a road or trail): the path weight of the ground
	/// material and ground cover (E's Ground.At).</summary>
	public static float Trodden( PlanetBody body, Vector3 direction )
	{
		var site = VegetationField.Site( body, direction );
		var m = TopologyAt( Of( body ), direction );
		return max( max( max( m.TsClear * 0.6f, m.TsPaint ), max( m.TsLanding, m.TsFlagstone ) ), max( m.TsRoad, m.TsTrail * (1f - smoothstep( 0.12f, 0.22f, site.Slope )) ) );
	}

	// ---- filters on every species and kit --------------------------------------------------------------------------
	/// <summary>True when a placement's filter passes: required topology bits all set, forbidden ones clear, the biome
	/// in its mask, height and slope in range, the ground weight (E's Ground.At share the thing needs) high enough.</summary>
	public static bool Passes( PlacementFilter f, uint flags, int biome, float height, float slope, float ground )
	{
		return (flags & f.PfRequire) == f.PfRequire && (flags & f.PfForbid) == 0u && (f.PfBiomes & (1 << biome)) != 0
			&& height >= f.PfMinHeight && height <= f.PfMaxHeight && slope >= f.PfMinSlope && slope <= f.PfMaxSlope && ground >= f.PfMinGround;
	}
}

/// <summary>The raw-field parameters of a composed body (BiomeComposition.Of).</summary>
public struct ComposeBody
{
	public float CbRadius;
	public int CbSeed;
	public int CbKind;
	public int CbStyle;
	public float CbHeightLimit;
	public float CbThreshold;
	/// <summary>The body carries the scene's authored land (PlanetBody.AuthoredLand).</summary>
	public bool CbAuthored;
	/// <summary>Earth-like bodies carry composition (sites, groves, roads).</summary>
	public bool CbComposed;
	/// <summary>The body's spin axis (E's climate).</summary>
	public Vector3 CbAxis;
}

/// <summary>One composed site (BiomeComposition.SiteAt).</summary>
public struct CompositionSite
{
	public bool CsValid;
	public int CsLayer;
	/// <summary>Index into BiomeKits.</summary>
	public int CsKit;
	public int CsBiome;
	/// <summary>Body-fixed unit direction of the site's centre; Ground its (terraformed, flat) height above the radius.</summary>
	public Vector3 CsDirection;
	public float CsGround;
	public float CsSlope;
	/// <summary>Heading of the kit's forward axis in the BiomeComposition.Right/Forward frame (radians).</summary>
	public float CsYaw;
	/// <summary>Clearing radius (m).</summary>
	public float CsRadius;
	public uint CsSeed;
	/// <summary>Roads from this site (a Sites-tier POI) to its lattice neighbours: bit = axis (+x, +y, +z, -x, -y, -z).</summary>
	public int CsRoads;
	/// <summary>Direction and flat height of the landing spot (= the site's when the kit has none).</summary>
	public Vector3 CsLanding;
	public float CsLandingGround;
}

/// <summary>What the stages wrote around a point (BiomeComposition.TopologyAt), weights 0..1.</summary>
public struct TopologySample
{
	/// <summary>Inside a POI / landmark clearing (SiteKind 1 POI, 2 landmark).</summary>
	public float TsClear;
	public int TsSiteKind;
	/// <summary>The no-decor core of a site.</summary>
	public float TsCore;
	/// <summary>The meadow ring just outside a clearing.</summary>
	public float TsRing;
	/// <summary>A site's paint strokes: trodden dirt and paths, flagstone, sand drift, cleared snow.</summary>
	public float TsPaint;
	public float TsFlagstone;
	public float TsSand;
	public float TsSnow;
	/// <summary>A ship landing pad.</summary>
	public float TsLanding;
	/// <summary>Terraform weight towards FlattenHeight (m above the radius).</summary>
	public float TsFlatten;
	public float TsFlattenHeight;
	/// <summary>A road between POIs (carved, trodden) and a game trail.</summary>
	public float TsRoad;
	public float TsTrail;
	/// <summary>Under a formation's pieces (rocks, logs), and the outcrop skirt where rocks and pebbles gather.</summary>
	public float TsFootprint;
	public float TsOutcrop;
	/// <summary>Grove core (seed trees) and its edge band.</summary>
	public float TsGrove;
	public float TsEdge;
}

/// <summary>A placement filter (BiomeComposition.Passes): topology bits required / forbidden, a biome mask, height and
/// slope ranges, the minimum share of the ground the thing needs (E's Ground.At).</summary>
public struct PlacementFilter
{
	public uint PfRequire;
	public uint PfForbid;
	public int PfBiomes;
	public float PfMinHeight;
	public float PfMaxHeight;
	public float PfMinSlope;
	public float PfMaxSlope;
	public float PfMinGround;
}
