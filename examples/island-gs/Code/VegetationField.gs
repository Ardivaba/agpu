using static Sandbox.Gpu.Glsl;

/// <summary>
/// The planet's vegetation as one deterministic field: what grows where, on every body that has vegetation.
/// Every consumer reads the same functions, so the placed instances (FieldInstances), the canopy layer, the
/// lighting's canopy and the ground cover all agree with each other.
///
/// Coordinates: <c>direction</c> is the body-fixed unit direction from the body's centre, in the body's own spinning
/// axes (<c>body.DirectionToRelative</c>); planted positions are body-relative metres in those axes
/// (<c>body.FromRelative( position )</c> is canonical, and PlanetSpace.BodyRelativeToWorldIn renders them turning
/// with the planet). An invalid body means the scene body.
///
/// Planting: each species is planted by the octahedral terrain tiles of one level (<see cref="PlantLevel"/>, the
/// same tile codes as the virtual-grid terrain: <c>level &lt;&lt; 28 | y &lt;&lt; 14 | x</c>). A tile holds
/// <c>Strata(species)^2</c> stratified candidates; candidate i is a pure function of (body, tile, species, i), and
/// it is kept with probability density x its stratum's true area, so the expected count is the integral of
/// <see cref="Density"/>. Nothing replants: a tile entering view always grows the same plants.
///
/// Level of detail: every placed instance is a Nanite mesh (<see cref="FieldInstances"/>), simplified continuously by
/// its cluster hierarchy; an instance is only dropped below <see cref="MinPixels"/> on screen (<see cref="ScreenWeight"/>,
/// dithered with <see cref="DitherAt"/>). <see cref="CanopyAt"/> is the expected cover of the same field, for the
/// material cache's canopy layer that carries the forests' colour past that size.
/// </summary>
public static class VegetationField
{
	// Species. Trees, palms, bushes, rocks and ferns are placed as Nanite instances by FieldInstances; the rest is ground cover.
	public const int Palm = 0;
	public const int Broadleaf = 1;
	public const int Bush = 2;
	public const int Fern = 3;
	public const int GrassClump = 4;
	public const int Rock = 5;
	public const int Pebble = 6;
	public const int Flower = 7;
	public const int SpeciesCount = 8;
	// Mesh families (workstream E). A species is a growth form; the biome picks the family of each plant, and the
	// plant's Variant carries it: Variant = (family + u) / Families( species ), u uniform. Mesh entities (FieldInstances)
	// take a variant range inside one family. FamilyOf( plant ) decodes it.
	// Palm slot: the open-country tree.
	public const int FamilyPalm = 0;      // palms: tropical coasts, oases
	public const int FamilyFlatTop = 1;   // flat-topped / twisted trees: savanna, steppe
	public const int FamilyDead = 2;      // dead trees: badlands, tundra edge, volcanic fields, swamp
	public const int FamilyCactus = 3;    // cacti: deserts
	public const int FamilyCypress = 4;   // cypresses: Mediterranean
	// Broadleaf slot: the forest tree.
	public const int FamilyBroadleaf = 0; // broadleaf: temperate, tropical
	public const int FamilyPine = 1;      // conifers: boreal
	public const int FamilyBirch = 2;     // birches: the boreal accent, temperate edges
	public const int FamilySwamp = 3;     // swamp trees and mangroves: wetland
	public const int FamilySnowPine = 4;  // snow-laden conifers: alpine, cold boreal
	// Bush slot.
	public const int FamilyBush = 0;      // leafy bushes
	public const int FamilyBramble = 1;   // dry brambles: desert, savanna, steppe
	// Grass clump slot.
	public const int FamilyLushGrass = 0; // green clumps
	public const int FamilyWispyGrass = 1;// tall dry wispy grass: steppe, savanna, tundra
	public static int Families( int species ) => species == Palm || species == Broadleaf ? 5 : species == Bush || species == GrassClump ? 2 : 1;
	public static int FamilyOf( int species, float variant ) => Math.Clamp( (int)floor( variant * Families( species ) ), 0, Families( species ) - 1 );
	/// <summary>The variant range [min, max) of a family, for mesh entities.</summary>
	public static float FamilyVariant( int species, int family, float u ) => (family + clamp( u, 0f, 0.9999f )) / Families( species );
	/// <summary>Relative share (unnormalised) of a family among a species' plants at a site.</summary>
	public static float FamilyShare( VegetationSite site, int species, int family )
	{
		var b = site.Biomes;
		if ( species == Palm )
		{
			if ( family == FamilyPalm ) return b.Tropical + b.Beach + b.Oasis + b.Temperate * 0.5f + b.Mediterranean * 0.25f + 0.001f;
			if ( family == FamilyFlatTop ) return b.Savanna + b.Grassland * 0.8f;
			if ( family == FamilyDead ) return b.Badlands * 0.6f + b.Tundra + b.Volcanic + b.Wetland + b.Boreal * 0.5f + b.Ice + b.Alpine;
			if ( family == FamilyCactus ) return b.Desert + b.Badlands * 0.4f;
			return b.Mediterranean;
		}
		if ( species == Broadleaf )
		{
			if ( family == FamilyBroadleaf ) return b.Tropical + b.Temperate + b.Mediterranean + b.Beach + b.Oasis + b.Savanna + b.Grassland * 0.6f + b.Desert + b.Badlands + b.Volcanic + 0.001f;
			if ( family == FamilyPine ) return b.Boreal * 0.8f + b.Alpine * 0.35f + b.Tundra * 0.5f + b.Grassland * 0.15f;
			if ( family == FamilyBirch ) return b.Boreal * 0.18f + b.Temperate * 0.12f + b.Grassland * 0.25f;
			if ( family == FamilySwamp ) return b.Wetland * 1.5f;
			return b.Alpine * 0.65f + b.Ice + b.Boreal * (1f - smoothstep( -4f, 1f, site.Temperature )) * 0.6f;
		}
		if ( species == Bush ) return family == FamilyBush ? 1f - Dryness( b ) + 0.001f : Dryness( b );
		if ( species == GrassClump ) return family == FamilyLushGrass ? 1f - Wispy( b ) + 0.001f : Wispy( b );
		return 1f;
	}
	/// <summary>Crown radius (m) and typical height (m) of a family, relative to nothing: absolute at scale 1.</summary>
	public static float FamilyCrown( int species, int family )
	{
		if ( species == Palm ) return family == FamilyPalm ? 2.6f : family == FamilyFlatTop ? 3.2f : family == FamilyDead ? 1.3f : family == FamilyCactus ? 0.6f : 1.2f;
		if ( species == Broadleaf ) return family == FamilyBroadleaf ? 3.2f : family == FamilySwamp ? 3.5f : family == FamilyBirch ? 2.4f : 2.2f;
		return CrownRadius( species );
	}
	public static float FamilyHeight( int species, int family )
	{
		if ( species == Palm ) return family == FamilyPalm ? 7f : family == FamilyFlatTop ? 6f : family == FamilyDead ? 5f : family == FamilyCactus ? 3f : 9f;
		if ( species == Broadleaf ) return family == FamilyBroadleaf ? 8f : family == FamilySwamp ? 7f : family == FamilyBirch ? 9f : 10f;
		return TypicalHeight( species );
	}
	/// <summary>Linear leaf albedo of a family (the far canopy's tint): conifers dark blue-green, snow-laden ones white,
	/// dead trees bare grey-brown, savanna crowns olive.</summary>
	public static Vector3 FamilyTint( int species, int family, float moisture )
	{
		if ( species == Palm && family == FamilyFlatTop ) return new Vector3( 0.10f, 0.13f, 0.05f );
		if ( species == Palm && family == FamilyDead ) return new Vector3( 0.12f, 0.10f, 0.08f );
		if ( species == Palm && family == FamilyCactus ) return new Vector3( 0.08f, 0.14f, 0.07f );
		if ( species == Palm && family == FamilyCypress ) return new Vector3( 0.04f, 0.085f, 0.04f );
		if ( species == Broadleaf && family == FamilyPine ) return new Vector3( 0.035f, 0.075f, 0.045f );
		if ( species == Broadleaf && family == FamilyBirch ) return new Vector3( 0.09f, 0.16f, 0.05f );
		if ( species == Broadleaf && family == FamilySwamp ) return new Vector3( 0.06f, 0.10f, 0.04f );
		if ( species == Broadleaf && family == FamilySnowPine ) return new Vector3( 0.45f, 0.5f, 0.52f );
		if ( species == Bush && family == FamilyBramble ) return new Vector3( 0.12f, 0.11f, 0.07f );
		return LeafTint( species, moisture );
	}
	static float Dryness( BiomeWeights b ) => clamp( b.Desert + b.Badlands + b.Savanna * 0.7f + b.Grassland * 0.5f + b.Volcanic + b.Mediterranean * 0.3f, 0f, 1f );
	static float Wispy( BiomeWeights b ) => clamp( b.Grassland + b.Savanna + b.Tundra * 0.7f + b.Alpine * 0.6f + b.Mediterranean * 0.5f + b.Desert + b.Badlands + b.Boreal * 0.3f, 0f, 1f );
	/// <summary>Picks a family by the site's shares with a uniform number (deterministic per plant).</summary>
	public static int PickFamily( VegetationSite site, int species, float u )
	{
		int count = Families( species );
		float total = 0f;
		for ( int f = 0; f < count; f++ ) total += FamilyShare( site, species, f );
		float x = u * total;
		for ( int f = 0; f < count; f++ )
		{
			x -= FamilyShare( site, species, f );
			if ( x < 0f ) return f;
		}
		return count - 1;
	}

	public static float BodyRadius( PlanetBody body ) => body.IsValid() ? body.SafeRadius() : 1300f;
	public static Vector3 BodyCenter( PlanetBody body ) => body.IsValid() ? body.Center : new Vector3( 0f, -1300f, 0f );
	public static int BodySeed( PlanetBody body ) => body.IsValid() ? body.Seed : 0;
	public static bool BodyHasVegetation( PlanetBody body ) => !body.IsValid() || body.HasVegetation;
	public static bool BodyAuthoredLand( PlanetBody body ) => !body.IsValid() || body.AuthoredLand;

	// ---- species table ---------------------------------------------------------------------------------------------
	/// <summary>The densest the species ever grows (plants per m^2). Sets the planting tile level.</summary>
	public static float MaxDensity( int species )
	{
		if ( species == Palm ) return 1f / 110f;
		if ( species == Broadleaf ) return 1f / 70f;
		if ( species == Bush ) return 1f / 45f;
		if ( species == Fern ) return 1f / 8f;
		if ( species == GrassClump ) return 7f;   // a meadow: the island's grass as Nanite clumps
		if ( species == Rock ) return 1f / 120f;
		if ( species == Pebble ) return 1f / 12f;
		return 1f / 18f;
	}
	/// <summary>Candidates per tile side.</summary>
	public static int Strata( int species ) => 4;
	public static int Candidates( int species ) => Strata( species ) * Strata( species );
	/// <summary>The size multiplier's ceiling (Instance: 0.75..1.25): the tallest a plant of a species gets at scale 1.</summary>
	public const float MaxScale = 1.25f;
	/// <summary>The octahedral map's tiles are not all one size: measured over the whole map, a tile's edge is between
	/// 0.564 x (at the map's centre and corners: the poles, where the home island stands) and 1.382 x (where the fold meets
	/// the square's edge) the nominal <see cref="TileEdge"/>. Windows are sized by the smallest, densities by the largest.</summary>
	public const float TileEdgeMin = 0.56f;
	public const float TileEdgeMax = 1.39f;
	/// <summary>Typical plant height (m) at scale 1, and crown radius (m): canopy height and cover.</summary>
	public static float TypicalHeight( int species )
	{
		if ( species == Palm ) return 7f;
		if ( species == Broadleaf ) return 8f;
		if ( species == Bush ) return 1.4f;
		if ( species == Fern ) return 0.7f;
		if ( species == GrassClump ) return 0.4f;
		if ( species == Rock ) return 1.5f;
		if ( species == Pebble ) return 0.15f;
		return 0.3f;
	}
	public static float CrownRadius( int species )
	{
		if ( species == Palm ) return 2.6f;
		if ( species == Broadleaf ) return 3.2f;
		if ( species == Bush ) return 1f;
		if ( species == Fern ) return 0.45f;
		if ( species == GrassClump ) return 0.4f;
		if ( species == Rock ) return 1.2f;
		if ( species == Pebble ) return 0.1f;
		return 0.15f;
	}
	public static Vector3 LeafTint( int species, float moisture )
	{
		var dry = species == Palm ? new Vector3( 0.15f, 0.2f, 0.06f ) : species == Bush ? new Vector3( 0.11f, 0.17f, 0.05f ) : new Vector3( 0.09f, 0.16f, 0.045f );
		var wet = species == Palm ? new Vector3( 0.08f, 0.19f, 0.05f ) : new Vector3( 0.05f, 0.15f, 0.035f );
		return mix( dry, wet, clamp( moisture, 0f, 1f ) );
	}

	// ---- tiles -----------------------------------------------------------------------------------------------------
	/// <summary>Planting tile level: tiles of edge about Strata * sqrt( 0.45 / MaxDensity ) metres on this body.</summary>
	public static int PlantLevel( PlanetBody body, int species )
	{
		float edge = Strata( species ) * sqrt( 0.45f / MaxDensity( species ) );
		// Octahedral tiles of level L have about 3.545 R / 2^L metres of edge.
		return Math.Clamp( (int)ceil( log2( 3.545f * BodyRadius( body ) / edge ) ), 0, 13 );
	}
	/// <summary>The coarsest planting level whose tiles can still carry the species at its densest: the map's largest
	/// tile (TileEdgeMax) wants at most 1.1 x its 16 candidates, so only the four corner tiles of the map lose up to a
	/// tenth of the maximum density. A windowed species whose window cannot reach its pixel limit at PlantLevel plants
	/// on coarser tiles down to this (FieldInstances: each level doubles the window's reach).</summary>
	public static int CoarsestPlantLevel( PlanetBody body, int species )
	{
		float edge = Strata( species ) * sqrt( 1.1f / MaxDensity( species ) ) / TileEdgeMax;
		return Math.Clamp( (int)ceil( log2( 3.545f * BodyRadius( body ) / edge ) ), 0, PlantLevel( body, species ) );
	}
	public static uint TileCode( int level, int x, int y ) => ((uint)level << 28) | ((uint)y << 14) | (uint)x;
	public static int TileLevel( uint code ) => (int)(code >> 28);
	public static int TileX( uint code ) => (int)(code & 0x3FFFu);
	public static int TileY( uint code ) => (int)((code >> 14) & 0x3FFFu);
	/// <summary>The tile of a level that holds a direction.</summary>
	public static uint TileAt( Vector3 direction, int level )
	{
		var uv = PlanetGlobeTerrain.Coordinates( direction );
		int n = 1 << level;
		return TileCode( level, Math.Clamp( (int)floor( uv.x * n ), 0, n - 1 ), Math.Clamp( (int)floor( uv.y * n ), 0, n - 1 ) );
	}
	/// <summary>Approximate tile edge length (m) of a level on a body.</summary>
	public static float TileEdge( PlanetBody body, int level ) => 3.545f * BodyRadius( body ) / (float)(1 << level);

	// ---- the field -------------------------------------------------------------------------------------------------
	/// <summary>The ground under a direction: one geography sample and its normal.</summary>
	public static VegetationSite Site( PlanetBody body, Vector3 direction )
	{
		float radius = BodyRadius( body );
		// Body-fixed lookups: the body spins about its pole, so a map direction is not an inertial (canonical) axis.
		var field = PlanetGeography.SampleOnRelative( body, direction * radius );
		var normal = PlanetGeography.NormalOnRelative( body, direction * (radius + field.x) );
		return SiteOf( field, normal, direction, radius, BodySeed( body ), BodyAuthoredLand( body ), PlanetGeography.SpinAxis( body.IsValid() ? body.Axis : new Vector3( 0f, 1f, 0f ) ) );
	}
	/// <summary>A site from a geography sample the caller already has (x height, y humidity, z mountain, w sea-level
	/// temperature) and its ground normal: fills the climate, the biome weights and the ground (Ground.Mix: the same
	/// shares the terrain material draws, the placement rule) too. <paramref name="pole"/>: the body's unit spin axis.</summary>
	public static VegetationSite SiteOf( Vector4 field, Vector3 normal, Vector3 direction, float radius, int seed, bool authoredLand, Vector3 pole )
	{
		float slope = 1f - clamp( dot( normal, direction ), 0f, 1f );
		var site = new VegetationSite();
		site.Direction = direction;
		site.Height = field.x;
		site.Moisture = field.y;
		site.Mountain = field.z;
		site.Slope = slope;
		site.Radius = radius;
		site.Seed = seed;
		site.AuthoredLand = authoredLand;
		site.Temperature = Biome.Temperature( field ) + Biome.Dither( direction, radius ) * 2.5f;
		site.Ground = Ground.Mix( field, direction * (radius + field.x), normal, radius, seed, pole, authoredLand );
		site.Biomes = site.Ground.Biomes;
		return site;
	}
	// ---- placement filters (biomes.md, "Placement model") ----------------------------------------------------------
	// Groves are stage 4: they read the layers the earlier stages wrote (F's POIs, terraforming and paths; E's ground
	// and biome). A plant grows only where every filter passes, so the world never contradicts itself.
	/// <summary>Topology flags (F's layer, one bitmask per site). The bits are fixed here so every stage agrees.</summary>
	public const uint TopoOcean = 1u, TopoBeach = 2u, TopoRiver = 4u, TopoLake = 8u, TopoCliff = 16u, TopoForest = 32u,
		TopoMeadow = 64u, TopoRoad = 128u, TopoPath = 256u, TopoClearing = 512u, TopoLandmark = 1024u, TopoPoi = 2048u,
		TopoLandingPad = 4096u, TopoNoDecor = 8192u;
	/// <summary>Where nothing of the field grows: water, roads, paths, clearings, landmarks, POIs, pads, no-decor.</summary>
	public const uint TopoNoPlants = TopoOcean | TopoRoad | TopoPath | TopoClearing | TopoLandmark | TopoPoi | TopoLandingPad | TopoNoDecor;
	/// <summary>F's topology layer at a site (stages 1-3: POIs, roads and paths, cliffs). Stub: 0 until F lands it.</summary>
	public static uint Topology( VegetationSite site ) => 0u;
	/// <summary>Height band (m above the body radius): x lowest, y highest a species grows at.</summary>
	public static Vector2 HeightBand( int species )
	{
		if ( species == Palm ) return new Vector2( 0.9f, 1e6f );   // coastal palms and E's open-country families (savanna, desert)
		if ( species == Rock || species == Pebble ) return new Vector2( 0.6f, 1e6f );
		if ( species == GrassClump ) return new Vector2( 1.2f, 115f );
		if ( species == Bush ) return new Vector2( 1.2f, 112f );
		return new Vector2( 1.2f, 105f );
	}
	/// <summary>Steepest ground (1 - cos of the slope) a species stands on.</summary>
	public static float SlopeMax( int species )
	{
		if ( species == Rock || species == Pebble ) return 0.7f;
		if ( species == Palm ) return 0.45f;
		if ( species == Bush || species == GrassClump ) return 0.24f;
		return 0.16f;
	}
	/// <summary>The hard filters of a species at a site besides the ground: topology, height band, slope (0 or 1). The
	/// ground rule is E's (Ground.Mix, exactly what the terrain draws: Plantable, Sandy, Barren, Clear) inside
	/// DensityAtSite, with the biome weights.</summary>
	public static float PlacementFilter( int species, VegetationSite site )
	{
		if ( (Topology( site ) & TopoNoPlants) != 0u ) return 0f;
		var band = HeightBand( species );
		return site.Height < band.x || site.Height > band.y || site.Slope > SlopeMax( species ) ? 0f : 1f;
	}
	/// <summary>Plants per m^2 of a species at a site. Pure: callers that already know the biome can build the site.</summary>
	public static float DensityAtSite( VegetationSite site, int species )
	{
		float h = site.Height, slope = site.Slope;
		if ( h < 0.6f ) return 0f;
		var d = site.Direction;
		float r = site.Radius;
		float offset = (float)(site.Seed % 101);
		// Metric noise: forest patches of ~70 m, glades of ~25 m, whatever the body's size.
		float patches = PlanetGeography.Noise( d * (r / 70f) + new Vector3( 3f, 7f, -4f ) + offset );
		float glades = PlanetGeography.Noise( d * (r / 25f) + new Vector3( -9f, 2f, 5f ) + offset );
		// Groves and meadows: forest only where the ~70 m patches are high (about a third of green land), thickest in
		// the patch cores, with ~25 m glades opening clearings inside them.
		float forest = smoothstep( 0.5f, 0.68f, patches * 0.85f + glades * 0.15f + (site.Moisture - 0.5f) * 0.3f )
			* smoothstep( 0.22f, 0.4f, glades );
		// Palms stand in coastal clumps rather than an even line.
		float clumps = smoothstep( 0.42f, 0.62f, glades * 0.6f + patches * 0.4f );
		// The ground material's own masks: plants grow where the ground is green, not on cliffs or high rock.
		float grass = smoothstep( 1.2f, 5.5f, h );
		float rock = max( smoothstep( 0.18f, 0.45f, slope ), smoothstep( 45f, 95f, h ) * site.Mountain );
		float green = grass * (1f - rock);
		float flat = 1f - smoothstep( 0.1f, 0.16f, slope );
		float alpine = 1f - smoothstep( 70f, 105f, h );
		// Biomes (workstream E): each growth form's abundance per biome; the families pick the meshes (Instance).
		var b = site.Biomes;
		float snow = Biome.SnowCover( site.Temperature, slope, 0f );
		// The ground (Ground.Mix: exactly what the terrain draws) is a hard placement rule: grass and plants only on
		// plantable ground, palms on sand or grass by the shore, cacti and dead trees on barren ground or sand, nothing on
		// paths and clearings.
		var g = site.Ground;
		float plant = Ground.Plantable( g ), barren = Ground.Barren( g ), sandy = Ground.Sandy( g );
		float clear = 1f - Ground.Clear( g );
		float density = 0f;
		if ( species == Palm )
		{
			// Palms on warm coasts (as on the authored island), and the open-country trees inland: flat-tops spaced far
			// apart on the savanna, cacti and dead trees in the deserts, cypress clumps on Mediterranean slopes, oases.
			float coast = (smoothstep( 0.9f, 1.8f, h ) * (1f - smoothstep( 9f, 16f, h ))) * flat * (1f - rock) * clumps * mix( 0.45f, 1f, 1f - forest );
			float open = flat * (1f - smoothstep( 0.25f, 0.45f, slope )) * smoothstep( 1.5f, 3f, h );
			float sparse = smoothstep( 0.55f, 0.75f, glades * 0.5f + patches * 0.5f );
			density = coast * (b.Tropical + b.Beach + b.Oasis + b.Temperate * 0.3f + b.Mediterranean * 0.3f) * smoothstep( 0.3f, 0.6f, sandy + plant )
				+ open * (b.Oasis * 1.5f * clumps + b.Savanna * 0.22f * sparse + b.Grassland * 0.05f * sparse
					+ b.Desert * 0.06f + b.Badlands * 0.08f + b.Tundra * 0.03f + b.Volcanic * 0.25f + b.Wetland * 0.12f
					+ b.Mediterranean * 0.45f * clumps) * smoothstep( 0.25f, 0.55f, plant + barren + sandy * 0.6f );
		}
		else if ( species == Broadleaf )
			density = green * flat * alpine * forest * mix( 0.5f, 1f, site.Moisture )
				* (b.Tropical + b.Temperate + b.Beach * 0.5f + b.Boreal * 1.25f + b.Mediterranean * 0.3f + b.Wetland * 0.5f
					+ b.Alpine * 0.55f + b.Grassland * 0.07f + b.Oasis * 0.4f + b.Tundra * 0.04f) * smoothstep( 0.35f, 0.65f, plant );
		else if ( species == Bush )
			density = green * (1f - smoothstep( 0.16f, 0.24f, slope )) * (1f - smoothstep( 85f, 112f, h )) * mix( 0.15f, 1f, forest ) * smoothstep( 0.3f, 0.55f, patches )
				* (b.Tropical + b.Temperate + b.Beach + b.Oasis + b.Wetland * 0.6f + b.Boreal * 0.6f + b.Mediterranean * 1.2f + b.Savanna * 0.6f
					+ b.Grassland * 0.4f + b.Desert * 0.12f + b.Badlands * 0.2f + b.Tundra * 0.25f + b.Alpine * 0.3f + b.Volcanic * 0.2f)
				* (1f - snow) * smoothstep( 0.3f, 0.6f, plant + barren * 0.6f );
		else if ( species == Fern )
			density = green * flat * forest * site.Moisture * (b.Tropical + b.Temperate + b.Boreal * 0.7f + b.Wetland + b.Oasis) * (1f - snow) * smoothstep( 0.45f, 0.75f, plant );
		else if ( species == GrassClump )
			density = green * (1f - forest * 0.7f) * (1f - smoothstep( 100f, 115f, h ))
				* (1f - b.Ice - b.Desert * 0.85f - b.Badlands * 0.6f - b.Volcanic * 0.8f) * (1f - snow) * smoothstep( 0.45f, 0.75f, plant );
		else if ( species == Rock )
			density = (0.25f + 0.75f * max( rock, site.Mountain )) * (1f - smoothstep( 0.45f, 0.7f, slope ))
				* (1f + b.Badlands * 1.5f + b.Alpine + b.Tundra * 0.6f + b.Volcanic);
		else if ( species == Pebble )
			density = 0.3f + 0.7f * (1f - green);
		else
			density = green * flat * (1f - forest) * smoothstep( 0.35f, 0.75f, glades ) * site.Moisture
				* (b.Temperate + b.Tropical * 0.5f + b.Mediterranean * 0.8f + b.Grassland * 0.5f + b.Alpine * 0.6f + b.Oasis * 0.5f + b.Beach * 0.5f) * (1f - snow)
				* smoothstep( 0.5f, 0.8f, plant );
		return clamp( density * clear * Composition( site, species ), 0f, 1f ) * PlacementFilter( species, site ) * MaxDensity( species );
	}
	/// <summary>The composition layer's factor on a species' density at a site (biomes.md, workstream F): suitability,
	/// grove clumping around seed trees and species associations, and 0 inside clearings, paths and POI radii.
	/// 1 = the biome's own density above. F owns this function's body; keep it pure (a function of the site and
	/// species) so every consumer (instances, canopy, ground cover) agrees.</summary>
	public static float Composition( VegetationSite site, int species ) => BiomeComposition.Factor( site, species );
	/// <summary>Plants per m^2 of a species around a body-fixed direction.</summary>
	public static float Density( PlanetBody body, Vector3 direction, int species )
	{
		if ( !BodyHasVegetation( body ) ) return 0f;
		return DensityAtSite( Site( body, direction ), species );
	}

	/// <summary>Candidate <paramref name="index"/> (0..Candidates-1) of a planting tile. Valid = false: nothing grows there.</summary>
	public static VegetationInstance Instance( PlanetBody body, uint tileCode, int species, int index )
	{
		var result = new VegetationInstance();
		result.Valid = false;
		if ( !BodyHasVegetation( body ) ) return result;
		int level = TileLevel( tileCode ), k = Strata( species );
		float n = (float)(1 << level);
		uint seed = Random.Hash( tileCode * 0x9E3779B1u ^ (uint)(species + 1) * 0x85EBCA77u ^ (uint)(index + 1) * 0xC2B2AE3Du ^ (uint)BodySeed( body ) );
		var jitter = new Vector2( Random.Float( seed ), Random.Float( seed + 1u ) );
		float step = 1f / (n * k);
		var uv = new Vector2( TileX( tileCode ) / n + ((index % k) + jitter.x) * step, TileY( tileCode ) / n + ((index / k) + jitter.y) * step );
		var direction = PlanetGlobeTerrain.Direction( uv );
		float radius = BodyRadius( body );
		// The stratum's true area on the sphere (the octahedral map is not equal-area).
		var du = PlanetGlobeTerrain.Direction( uv + new Vector2( step * 0.5f, 0f ) ) - PlanetGlobeTerrain.Direction( uv - new Vector2( step * 0.5f, 0f ) );
		var dv = PlanetGlobeTerrain.Direction( uv + new Vector2( 0f, step * 0.5f ) ) - PlanetGlobeTerrain.Direction( uv - new Vector2( 0f, step * 0.5f ) );
		float area = cross( du, dv ).Length * radius * radius;
		var site = Site( body, direction );
		float keep = DensityAtSite( site, species ) * area;
		if ( Random.Float( seed + 2u ) >= keep ) return result;
		float ground = PlanetGeography.HeightOnRelative( body, direction * (radius + site.Height) );
		result.Valid = true;
		result.SpeciesId = species;
		result.Direction = direction;
		result.Ground = ground;
		result.Position = direction * (radius + ground);
		result.Yaw = Random.Float( seed + 4u ) * 6.2831853f;
		result.Scale = mix( 0.75f, 1.25f, Random.Float( seed + 3u ) );
		result.Rank = Random.Float( seed + 5u );
		// The biome picks the mesh family; the variant carries it (FamilyOf).
		result.Variant = FamilyVariant( species, PickFamily( site, species, Random.Float( seed + 7u ) ), Random.Float( seed + 6u ) );
		result.Seed = seed;
		result.Moisture = site.Moisture;
		result.Slope = site.Slope;
		return result;
	}

	/// <summary>Seats a plant: the root at the lowest ground under its footprint (4 contacts), sunk 0.05 x scale; false
	/// where the footprint is too uneven or under water. root = body-relative position, w = baseScale x plant.Scale.
	/// FieldInstances and the lighting's crowns share it so a plant stands at one place in every representation.</summary>
	public static bool Seat( PlanetBody body, VegetationInstance plant, float baseScale, float rootRadius, out Vector4 root )
	{
		root = Vector4.Zero;
		if ( !plant.Valid ) return false;
		float radius = BodyRadius( body );
		var up = plant.Direction;
		var right = cross( up, abs( up.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f ) ).Normal;
		var forward = cross( right, up ).Normal;
		float scale = baseScale * plant.Scale;
		float footprint = max( rootRadius * scale, 0.05f );
		float lowest = plant.Ground, highest = plant.Ground;
		for ( int i = 0; i < 4; i++ )
		{
			float angle = i * 1.5707963f;
			var contact = normalize( up * radius + (right * cos( angle ) + forward * sin( angle )) * footprint );
			float h = PlanetGeography.HeightOnRelative( body, contact * (radius + plant.Ground) );
			lowest = min( lowest, h ); highest = max( highest, h );
		}
		if ( highest - lowest > max( 0.45f, footprint * 0.6f ) || lowest < 0.5f ) return false;
		root = new Vector4( up * (radius + lowest - 0.05f * scale), scale );
		return true;
	}

	// ---- level of detail -------------------------------------------------------------------------------------------
	/// <summary>Placed instances are Nanite meshes: their cluster hierarchy simplifies continuously with screen size, so
	/// no distance decides whether or how a plant is drawn. An instance is only dropped when its whole height is about to
	/// cover fewer than MinPixels pixels: it dithers out over FullPixels..MinPixels (invisible at that size), and the
	/// planet material cache's canopy layer carries the forest's colour beyond.</summary>
	public const float MinPixels = 1f;
	public const float FullPixels = 2f;
	/// <summary>Pixels an object of this height (m) covers at a distance (m) in the current view.</summary>
	public static float ScreenPixels( float height, float distance ) => height / max( distance * Render.PixelAngle, 1e-6f );
	/// <summary>How much of an instance draws, 0..1, from its projected pixels: 1 from FullPixels, 0 below MinPixels.</summary>
	public static float ScreenWeight( float pixels ) => smoothstep( MinPixels, FullPixels, pixels );
	/// <summary>The farthest an object of this height (m) still covers MinPixels in the current view.</summary>
	public static float ScreenReach( float height ) => height / (MinPixels * max( Render.PixelAngle, 1e-6f ));
	/// <summary>The screen weight as the meshes carry it to their pixels (WeightSteps levels).</summary>
	public const float WeightSteps = 15f;
	public static float QuantizeWeight( float weight ) => round( clamp( weight, 0f, 1f ) * WeightSteps ) / WeightSteps;
	/// <summary>Stable per-pixel threshold for dithered transitions: a fragment of a mesh is kept where
	/// Dither < weight, the far field's where Dither >= weight. Same pixel + same plant = same threshold.</summary>
	public static float Dither( Vector2 pixel, uint seed )
	{
		var p = floor( pixel );
		// Interleaved gradient noise, decorrelated per plant.
		float shift = (float)(seed & 63u) * 5.588238f;
		return fract( 52.9829189f * fract( 0.06711056f * (p.x + shift) + 0.00583715f * (p.y + shift * 0.7f) ) );
	}

	/// <summary>World-space dither for surfaces without a pixel coordinate (mesh pixel draws): a hash of the point on a
	/// power-of-two grid about one pixel footprint wide (<paramref name="footprint"/>, metres per pixel), 0..1.</summary>
	public static float DitherAt( Vector3 point, float footprint )
	{
		float cell = exp2( ceil( log2( max( footprint, 1e-4f ) ) ) );
		var q = floor( point / cell );
		return Random.Float( Random.Hash( (uint)(int)q.x * 73856093u ^ (uint)(int)q.y * 19349663u ^ (uint)(int)q.z * 83492791u ) );
	}

	// ---- far field -------------------------------------------------------------------------------------------------
	/// <summary>The expected canopy of the field around a direction: the far-field summary of the trees.</summary>
	public static VegetationCanopy CanopyAtSite( VegetationSite site )
	{
		var canopy = new VegetationCanopy();
		float coverDepth = 0f, height = 0f, weight = 0f;
		var tint = Vector3.Zero;
		for ( int species = 0; species < 3; species++ )
		{
			// The families' mean crown, height and tint, weighted by their shares at this site.
			int families = Families( species );
			float shares = 0f, crownArea = 0f, familyHeight = 0f;
			var familyTint = Vector3.Zero;
			for ( int f = 0; f < families; f++ )
			{
				float share = FamilyShare( site, species, f );
				float crown = FamilyCrown( species, f );
				shares += share;
				crownArea += share * crown * crown;
				familyHeight += share * crown * crown * FamilyHeight( species, f );
				familyTint += FamilyTint( species, f, site.Moisture ) * (share * crown * crown);
			}
			float area = crownArea / max( shares, 1e-6f );
			float a = DensityAtSite( site, species ) * 3.14159265f * area;
			coverDepth += a;
			height += a * familyHeight / max( crownArea, 1e-6f );
			tint += familyTint / max( crownArea, 1e-6f ) * a;
			weight += a;
		}
		canopy.Cover = 1f - exp( -coverDepth );
		canopy.TopHeight = weight > 1e-6f ? height / weight : 0f;
		canopy.Tint = weight > 1e-6f ? tint / weight : LeafTint( Broadleaf, site.Moisture );
		return canopy;
	}
	public static VegetationCanopy CanopyAt( PlanetBody body, Vector3 direction )
	{
		if ( !BodyHasVegetation( body ) ) return new VegetationCanopy();
		return CanopyAtSite( Site( body, direction ) );
	}
}

/// <summary>The ground a plant grows on (VegetationField.Site).</summary>
public struct VegetationSite
{
	public Vector3 Direction;
	/// <summary>Ground height above the body radius (m), geography moisture 0..1, mountain tendency 0..1.</summary>
	public float Height;
	public float Moisture;
	public float Mountain;
	/// <summary>1 - dot( ground normal, radial up ).</summary>
	public float Slope;
	public float Radius;
	public int Seed;
	/// <summary>The body carries the scene's authored land (its authored growth applies near the chart's pole).</summary>
	public bool AuthoredLand;
	/// <summary>Ground temperature (degrees C, dithered like the biome borders) and the biome weights (workstream E).</summary>
	public float Temperature;
	public BiomeWeights Biomes;
	/// <summary>The ground (Ground.Mix): the terrain material's exact shares; the placement rule.</summary>
	public GroundWeights Ground;
}

/// <summary>One planted plant (VegetationField.Instance).</summary>
public struct VegetationInstance
{
	public bool Valid;
	/// <summary>The species (named SpeciesId: a component property called Species would shadow a field of that name).</summary>
	public int SpeciesId;
	/// <summary>Body-fixed unit direction of the root; the plant grows along it (radial up).</summary>
	public Vector3 Direction;
	/// <summary>Body-relative root position (m): Direction * (radius + Ground).</summary>
	public Vector3 Position;
	public float Ground;
	public float Yaw;
	/// <summary>Size multiplier around the species' typical size, 0.75..1.25.</summary>
	public float Scale;
	/// <summary>A uniform 0..1 per plant (a stable order for anything that thins a species).</summary>
	public float Rank;
	/// <summary>0..1: picks a mesh variant within the species.</summary>
	public float Variant;
	public uint Seed;
	public float Moisture;
	public float Slope;
}

/// <summary>The far-field summary (VegetationField.CanopyAt).</summary>
public struct VegetationCanopy
{
	/// <summary>Fraction of the ground under tree and bush crowns, 0..1.</summary>
	public float Cover;
	/// <summary>Mean crown-top height above the ground (m).</summary>
	public float TopHeight;
	/// <summary>Linear leaf albedo.</summary>
	public Vector3 Tint;
}
