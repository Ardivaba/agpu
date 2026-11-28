using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the ground IS at a point of a vegetated body (workstream E): the one surface query that the terrain material
/// blends with and every scatterer (trees, ground cover, composition, POIs) places by, so what grows always matches what
/// is drawn: grass only on grass, palms on sand by the shore, cacti on rocky desert, reeds where it is wet, nothing on
/// paths. The material (Terrain.SolidMaterialGrad) calls <see cref="Mix"/> with its own sample and normal; scatterers
/// call <see cref="At"/> (same function on the cached geography and its normal). Pure: kernels, pixels and bounds hooks
/// can call it. Applies everywhere, authored land included (its authored growth supplies its roads and clearings as
/// <see cref="GroundWeights.Path"/>).
/// </summary>
public static class Ground
{
	/// <summary>The ground of a body at a body-fixed direction: one cached geography sample, its normal, the mix.</summary>
	public static GroundWeights At( PlanetBody body, Vector3 direction )
	{
		if ( body.IsValid() && !body.HasVegetation ) return Bare( 1f );
		float radius = body.IsValid() ? body.SafeRadius() : 1300f;
		var field = PlanetGeography.SampleOnRelative( body, direction * radius );
		var normal = PlanetGeography.NormalOnRelative( body, direction * (radius + field.x) );
		var pole = PlanetGeography.SpinAxis( body.IsValid() ? body.Axis : new Vector3( 0f, 1f, 0f ) );
		return Mix( field, direction * (radius + field.x), normal, radius, body.IsValid() ? body.Seed : 0, pole, !body.IsValid() || body.AuthoredLand );
	}
	/// <summary>The ground mix from a geography sample (x height, y humidity, z mountain, w sea-level temperature), the
	/// body-relative point (metres), the ground normal and the body's radius, seed, unit spin axis and whether it carries
	/// authored land. The
	/// layer shares (Sand .. Ash) sum to 1.</summary>
	public static GroundWeights Mix( Vector4 field, Vector3 point, Vector3 normal, float radius, int seed, Vector3 pole, bool authoredLand )
	{
		var g = new GroundWeights();
		var up = point.Normal;
		float height = field.x;
		float slope = 1f - clamp( dot( normal, up ), 0f, 1f );
		g.Slope = slope;
		g.Height = height;
		// The island material's masks: inland (above the shore, a wandering line), steep or high rock.
		float broad = Broad( point );
		float grass = smoothstep( 1.2f, 5.5f, height + (broad - 0.5f) * 1.5f );
		float rock = max( smoothstep( 0.18f, 0.45f, slope ), smoothstep( 45f, 95f, height ) * field.z );
		float soil = 0f;
		if ( authoredLand )
		{
			// The authored growth: the land's roads, clearings and coastline (its set-piece data), from the land tile's
			// bake of it while the tile holds that point.
			var chart = PlanetSpace.ToLocalAt( point - new Vector3( 0f, radius, 0f ), radius );
			if ( max( abs( chart.x ), abs( chart.z ) ) < Isl.TerrExt )
			{
				var xz = new Vector2( chart.x, chart.z );
				var terrain = Scene.First<Terrain>();
				var tile = terrain.IsValid() ? terrain.ToTile( xz ) : xz;
				if ( terrain.IsValid() && terrain.Ticks > 0 && max( abs( tile.x ), abs( tile.y ) ) < Isl.TerrExt )
				{
					var authored = terrain.At( xz );
					grass = clamp( authored.y, 0f, 1f );
					soil = smoothstep( 3.2f, 6f, authored.x ) * (1f - grass);
					g.Path = soil * (1f - rock);
				}
			}
		}
		// Biomes from the climate and the terrain's large shape, never the facet slope (it would flip them per triangle).
		g.Biomes = Biome.WeightsSeeded( field, 0f, up, radius, seed );
		var w = g.Biomes;
		float shore = max( 1f - grass - soil, 0f );
		float patch = Patch( point );
		// Inland ground of each biome (tropical and temperate: the island's grass).
		float lushGrass = w.Tropical + w.Temperate + w.Boreal * 0.4f + w.Wetland * 0.5f + w.Mediterranean * 0.35f + w.Oasis * 0.8f;
		float inlandSoil = w.Wetland * 0.5f + w.Oasis * 0.2f;
		float inlandRock = w.Alpine * 0.5f + w.Badlands * 0.5f + w.Volcanic * 0.15f;
		float basin = smoothstep( 0.45f, 0.8f, patch );
		float dune = w.Desert * (1f - 0.45f * basin);
		float cracked = w.Desert * 0.45f * basin + w.Grassland * 0.22f * basin + w.Badlands * 0.25f;
		float steppe = w.Grassland * (1f - 0.22f * basin) + w.Savanna * 0.62f + w.Mediterranean * 0.45f;
		float laterite = w.Savanna * 0.38f + w.Mediterranean * 0.2f + w.Badlands * 0.25f;
		// The shore: dune sand by deserts, grey gravel (rock) by cold seas, coral sand elsewhere.
		float shoreDune = clamp( w.Desert + w.Badlands + w.Oasis * 0.5f, 0f, 1f );
		float shoreGravel = clamp( w.Ice + w.Tundra + w.Alpine + w.Boreal * 0.5f, 0f, 1f ) * 0.6f;
		float shoreBeach = max( 1f - shoreDune - shoreGravel, 0f );
		float keep = 1f - rock;
		g.Sand = (shore * shoreBeach + grass * w.Beach) * keep;
		g.Grass = grass * lushGrass * keep;
		g.Rock = (shore * shoreGravel + grass * inlandRock) * keep + rock;
		g.Soil = (soil + grass * inlandSoil) * keep;
		g.Snow = grass * w.Ice * keep;
		g.Tundra = grass * (w.Tundra + w.Alpine * 0.5f) * keep;
		g.Needles = grass * w.Boreal * 0.6f * keep;
		g.Dune = (grass * dune + shore * shoreDune) * keep;
		g.Cracked = grass * cracked * keep;
		g.Steppe = grass * steppe * keep;
		g.Laterite = grass * laterite * keep;
		g.Ash = grass * w.Volcanic * 0.85f * keep;
		// Snow over everything where it is cold enough: patchy near the thaw line, drifted into the lee of the wind.
		float temperature = Biome.Temperature( field ) + Biome.Dither( up, radius ) * 2.5f + (patch - 0.5f) * 5f;
		g.Temperature = temperature;
		float snow = max( Biome.SnowCover( temperature, slope, WindLee( up, normal, pole ) ), w.Ice * (1f - smoothstep( 0.45f, 0.7f, slope )) );
		float thaw = 1f - snow;
		g.Sand *= thaw; g.Grass *= thaw; g.Rock *= thaw; g.Soil *= thaw; g.Snow = g.Snow * thaw + snow; g.Tundra *= thaw;
		g.Needles *= thaw; g.Dune *= thaw; g.Cracked *= thaw; g.Steppe *= thaw; g.Laterite *= thaw; g.Ash *= thaw;
		g.Path *= thaw;
		g.Wet = (w.Wetland * 0.8f + w.Oasis * 0.5f) * thaw;
		g.Sulphur = smoothstep( 0.55f, 0.85f, patch ) * w.Volcanic;
		// The placement stages paint last (POI ground, cleared snow, paths and roads): the material draws the result.
		return GroundStages.Paint( g, point, radius, seed );
	}

	// ---- painting (the placement stages, GroundStages.Paint) -----------------------------------------------------
	/// <summary>Scales every layer share by (1 - amount): room for a painted layer.</summary>
	static GroundWeights Fade( GroundWeights g, float amount )
	{
		float k = 1f - clamp( amount, 0f, 1f );
		g.Sand *= k; g.Grass *= k; g.Rock *= k; g.Soil *= k; g.Snow *= k; g.Tundra *= k; g.Needles *= k;
		g.Dune *= k; g.Cracked *= k; g.Steppe *= k; g.Laterite *= k; g.Ash *= k; g.Path *= k; g.Wet *= k;
		return g;
	}
	/// <summary>Trodden dirt (paths, roads, camp grounds): soil marked as path, nothing planted on it.</summary>
	public static GroundWeights PaintDirt( GroundWeights g, float amount )
	{
		g = Fade( g, amount ); g.Soil += amount; g.Path += amount; return g;
	}
	/// <summary>Gravel and stones (road beds, riverbanks, cairn fields): the rock layer, kept clear.</summary>
	public static GroundWeights PaintGravel( GroundWeights g, float amount )
	{
		g = Fade( g, amount ); g.Rock += amount; g.Path += amount; return g;
	}
	/// <summary>Sand drift (desert camps, beaches by a POI).</summary>
	public static GroundWeights PaintSand( GroundWeights g, float amount )
	{
		float desert = g.Biomes.Desert + g.Biomes.Badlands;
		g = Fade( g, amount ); g.Sand += amount * (1f - desert); g.Dune += amount * desert; return g;
	}
	/// <summary>Cleared snow: the snow share becomes trodden soil (camps and huts in the cold).</summary>
	public static GroundWeights PaintClearSnow( GroundWeights g, float amount )
	{
		float cleared = g.Snow * clamp( amount, 0f, 1f );
		g.Snow -= cleared; g.Soil += cleared; g.Path += cleared; return g;
	}
	/// <summary>Snow (an ice shelf, a snowed-in landmark).</summary>
	public static GroundWeights PaintSnow( GroundWeights g, float amount )
	{
		g = Fade( g, amount ); g.Snow += amount; return g;
	}
	/// <summary>Mud: wet soil (lake shores, riverbanks, marsh paths).</summary>
	public static GroundWeights PaintMud( GroundWeights g, float amount )
	{
		g = Fade( g, amount ); g.Soil += amount; g.Wet = max( g.Wet, amount ); return g;
	}
	/// <summary>All bare rock (airless and gas bodies).</summary>
	public static GroundWeights Bare( float rock )
	{
		var g = new GroundWeights();
		g.Rock = rock;
		return g;
	}
	/// <summary>The broad (~22 m) noise that wanders the shore line and the grass tint.</summary>
	public static float Broad( Vector3 point ) => PlanetGeography.Noise( point * 0.045f + new Vector3( 2.3f, -5.1f, 7.9f ) );
	/// <summary>The patch (~17 m) noise: dune basins, bare steppe, sulphur, snow patches.</summary>
	public static float Patch( Vector3 point ) => PlanetGeography.Noise( point * 0.06f + new Vector3( -4.4f, 1.9f, 3.7f ) );
	/// <summary>Lee of the prevailing wind (-1 windward .. 1 lee) of a ground normal (snow drifts, scoured ridges).</summary>
	public static float WindLee( Vector3 up, Vector3 normal, Vector3 pole )
	{
		var tangent = normal - up * dot( normal, up );
		float tilt = tangent.Length;
		if ( tilt < 1e-4f ) return 0f;
		return -dot( tangent / tilt, PlanetGeography.Upwind( up, pole ) ) * smoothstep( 0.03f, 0.25f, tilt );
	}

	// ---- placement rules: what may stand on this ground (shares 0..1) ----------------------------------------------
	/// <summary>Ground that grows plants: grass, steppe, tundra moss, forest floor, and soil that is not a path.</summary>
	public static float Plantable( GroundWeights g ) => clamp( g.Grass + g.Steppe + g.Tundra + g.Needles + (g.Soil - g.Path) * 0.6f, 0f, 1f );
	/// <summary>Sand: the shore's and the desert's.</summary>
	public static float Sandy( GroundWeights g ) => g.Sand + g.Dune;
	/// <summary>Dry, hard, sparse ground: cracked earth, laterite, ash, rock (cacti, brambles, dead trees, boulders).</summary>
	public static float Barren( GroundWeights g ) => clamp( g.Cracked + g.Laterite + g.Ash + g.Rock, 0f, 1f );
	/// <summary>Standing water and mud (reeds, swamp trees).</summary>
	public static float Marsh( GroundWeights g ) => clamp( g.Wet + g.Soil * g.Wet, 0f, 1f );
	/// <summary>Kept clear: paths, clearings (and, with the composition layer, POI radii).</summary>
	public static float Clear( GroundWeights g ) => g.Path;
}

/// <summary>The ground at a point (<see cref="Ground"/>). Sand .. Ash are the material's layer shares and sum to 1.</summary>
public struct GroundWeights
{
	public float Sand;      // coral / beach sand
	public float Grass;     // lush grass (tropical, temperate, the island's)
	public float Rock;      // cliffs, scree, gravel shores
	public float Soil;      // bare soil and mud (paths, wetlands, oases)
	public float Snow;      // snow and ice
	public float Tundra;    // moss, lichen and stones
	public float Needles;   // conifer forest floor
	public float Dune;      // desert sand
	public float Cracked;   // cracked dry earth
	public float Steppe;    // dry grass
	public float Laterite;  // red savanna soil
	public float Ash;       // volcanic ash (sulphur patches in it)
	/// <summary>Standing water in the ground (wetlands, oases), 0..1: darker, glossier, reeds.</summary>
	public float Wet;
	/// <summary>Sulphur share of the ash, 0..1.</summary>
	public float Sulphur;
	/// <summary>Paths and clearings (part of Soil), 0..1: nothing is planted on them.</summary>
	public float Path;
	public float Slope;
	public float Height;
	/// <summary>Ground temperature (degrees C, dithered like the biome borders).</summary>
	public float Temperature;
	public BiomeWeights Biomes;
}
