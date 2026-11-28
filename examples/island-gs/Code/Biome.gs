using static Sandbox.Gpu.Glsl;

/// <summary>
/// Biomes of Earth-like bodies (workstream E): a Whittaker-style mapping of PlanetGeography's climate fields, ground
/// temperature against humidity, plus altitude (alpine), terrain (badlands), wet lowlands (wetland), the shore (beach)
/// and two spot fields: oases in the desert and volcanic geothermal fields (docs/biomes.md).
///
/// Climate: every geography sample of a kind-0 body carries y = humidity (0..1) and w = sea-level temperature (degrees C);
/// the ground temperature is <see cref="Temperature"/> = w - LapseRate x height. <see cref="Weights"/> turns a sample into
/// smooth weights over the fifteen biomes that sum to 1: membership bands with soft edges, sharpened (cubed) so each biome
/// reads clearly, and dithered by a 45 m noise so borders wander organically instead of following isotherms. Every
/// consumer (ground material, vegetation field, ground cover, weather) calls the same functions on the same cached
/// sample, so the ground, the plants and the snow always agree. Pure: kernels, pixels and bounds hooks can call it.
/// </summary>
public static class Biome
{
	public const int Ice = 0;        // ice cap and glaciers: permanent snow and ice
	public const int Tundra = 1;     // moss, lichen, stones, snow patches
	public const int Boreal = 2;     // taiga: conifers over needles and moss
	public const int Temperate = 3;  // broadleaf forest and meadows
	public const int Grassland = 4;  // steppe and prairie: dry grass
	public const int Desert = 5;     // sand seas with dunes, cracked basins
	public const int Savanna = 6;    // dry grass, red soil, scattered trees
	public const int Tropical = 7;   // rainforest: the lush look of the authored island
	public const int Wetland = 8;    // marsh and bog: wet lowlands
	public const int Alpine = 9;     // above the treeline: scree, rock, snow
	public const int Beach = 10;     // the shore
	public const int Mediterranean = 11; // warm, dry-summer coasts: scrub, cypress, olive-grey ground
	public const int Badlands = 12;  // rocky desert: mesas, spikes, bare rock and gravel
	public const int Oasis = 13;     // green water spots in the desert: palms, reeds
	public const int Volcanic = 14;  // geothermal hot spots: ash, sulphur, dead trees
	public const int Count = 15;

	/// <summary>Ground temperature (degrees C) of a geography sample (x height, w sea-level temperature).</summary>
	public static float Temperature( Vector4 field ) => field.w - PlanetGeography.LapseRate * max( field.x, 0f );
	public static float Humidity( Vector4 field ) => clamp( field.y, 0f, 1f );
	/// <summary>The transition dither, -1..1: one noise of about 45 m (metric on any body), shared by every consumer.</summary>
	public static float Dither( Vector3 direction, float radius )
	{
		return (PlanetGeography.Noise( direction * (radius / 45f) + new Vector3( 7.3f, -2.1f, 3.9f ) ) - 0.5f) * 2.4f;
	}
	static float Band( float x, float low, float high, float soft ) => smoothstep( low - soft, low + soft, x ) * (1f - smoothstep( high - soft, high + soft, x ));
	/// <summary>Oasis spots (0..1): rare green patches of about 60 m in the desert, where a slow noise peaks.</summary>
	public static float OasisSpot( Vector3 direction, float radius )
	{
		return smoothstep( 0.8f, 0.86f, PlanetGeography.Noise( direction * (radius / 140f) + new Vector3( -2.6f, 8.1f, 5.3f ) ) );
	}
	/// <summary>Marsh spots (0..1): where wet lowlands become wetland (about a third of them, ~160 m patches).</summary>
	public static float MarshSpot( Vector3 direction, float radius )
	{
		return smoothstep( 0.52f, 0.66f, PlanetGeography.Noise( direction * (radius / 160f) + new Vector3( 9.4f, 3.3f, -6.8f ) ) );
	}
	/// <summary>Volcanic hot spots (0..1): a few geothermal fields of a few hundred metres per body.</summary>
	public static float VolcanicSpot( Vector3 direction, int seed )
	{
		float offset = (float)(seed % 89);
		return smoothstep( 0.82f, 0.88f, PlanetGeography.Noise( direction * 3.1f + new Vector3( 4.2f, -7.7f, 1.9f ) + offset ) );
	}
	/// <summary>Biome weights (sum 1) from a ground temperature (degrees C), humidity (0..1), height (m above sea level),
	/// slope (1 - cos), mountain tendency (geography z) and the oasis, volcanic and marsh spot fields (0..1).
	/// Undithered: <see cref="Weights"/> adds the dither and the spots.</summary>
	public static BiomeWeights WeightsOf( float temperature, float humidity, float height, float slope, float mountain, float oasis, float volcanic, float marsh )
	{
		var w = new BiomeWeights();
		float t = temperature, h = height;
		// Cold air evaporates little: the same rain keeps cold land wetter (taiga where the warm would be steppe).
		float wet = clamp( humidity + 0.22f * (1f - smoothstep( -4f, 8f, t )), 0f, 1f );
		if ( h < 0f ) { w.Beach = 1f; return w; }
		float hot = smoothstep( 16.5f, 21.5f, t );
		w.Ice = 1f - smoothstep( -14f, -9f, t );
		w.Tundra = Band( t, -11.5f, -3f, 2.5f ) * (1f - smoothstep( 0.75f, 0.9f, wet ) * 0.3f);
		w.Boreal = Band( t, -3f, 7f, 2.5f ) * smoothstep( 0.22f, 0.34f, wet );
		w.Temperate = Band( t, 7f, 19f, 2.5f ) * smoothstep( 0.42f, 0.52f, wet );
		w.Grassland = Band( t, -2.5f, 19f, 2.5f ) * Band( wet, 0.15f, 0.45f, 0.05f ) * (1f - smoothstep( -2.5f, 6f, t ) * smoothstep( 0.22f, 0.34f, wet ))
			* (1f - Band( t, 12f, 20f, 2f ) * smoothstep( 0.27f, 0.33f, wet ));
		// Warm temperate with a dry summer, below the hills: maquis between the steppe and the forest.
		w.Mediterranean = Band( t, 12f, 20f, 2f ) * Band( wet, 0.3f, 0.47f, 0.04f ) * (1f - smoothstep( 35f, 60f, h ));
		float arid = smoothstep( -2f, 6f, t ) * (1f - smoothstep( 0.12f, 0.2f, wet ));
		// Rocky desert where the land rises or breaks; sand seas on the low flats.
		float rough = max( smoothstep( 45f, 75f, h ), smoothstep( 0.14f, 0.26f, slope ) );
		w.Desert = arid * (1f - rough);
		w.Badlands = arid * rough;
		w.Oasis = arid * oasis * (1f - smoothstep( 0.06f, 0.12f, slope )) * 3f;
		w.Volcanic = volcanic * smoothstep( 1.5f, 6f, h ) * 3f;
		w.Savanna = hot * Band( wet, 0.15f, 0.5f, 0.05f );
		w.Tropical = hot * smoothstep( 0.45f, 0.55f, wet );
		w.Wetland = smoothstep( 0.62f, 0.75f, wet ) * smoothstep( -1f, 5f, t ) * smoothstep( 2f, 3f, h ) * (1f - smoothstep( 5f, 9f, h ))
			* (1f - smoothstep( 0.05f, 0.1f, slope )) * marsh;
		w.Alpine = smoothstep( 50f, 70f, h ) * mountain * (1f - smoothstep( 2f, 9f, t )) * 1.4f;
		w.Beach = (1f - smoothstep( 1.2f, 2.6f, h )) * smoothstep( -6f, -1f, t ) * (1f - smoothstep( 0.15f, 0.25f, slope )) * 2f;
		// Sharpen so each biome reads as itself; the soft bands keep every transition continuous.
		w.Ice = w.Ice * w.Ice * w.Ice; w.Tundra = w.Tundra * w.Tundra * w.Tundra; w.Boreal = w.Boreal * w.Boreal * w.Boreal;
		w.Temperate = w.Temperate * w.Temperate * w.Temperate; w.Grassland = w.Grassland * w.Grassland * w.Grassland;
		w.Desert = w.Desert * w.Desert * w.Desert; w.Savanna = w.Savanna * w.Savanna * w.Savanna;
		w.Tropical = w.Tropical * w.Tropical * w.Tropical; w.Wetland = w.Wetland * w.Wetland * w.Wetland;
		w.Alpine = w.Alpine * w.Alpine * w.Alpine; w.Beach = w.Beach * w.Beach * w.Beach;
		w.Mediterranean = w.Mediterranean * w.Mediterranean * w.Mediterranean; w.Badlands = w.Badlands * w.Badlands * w.Badlands;
		w.Oasis = w.Oasis * w.Oasis * w.Oasis; w.Volcanic = w.Volcanic * w.Volcanic * w.Volcanic;
		float sum = w.Ice + w.Tundra + w.Boreal + w.Temperate + w.Grassland + w.Desert + w.Savanna + w.Tropical + w.Wetland + w.Alpine + w.Beach
			+ w.Mediterranean + w.Badlands + w.Oasis + w.Volcanic;
		if ( sum < 1e-6f ) { var fallback = new BiomeWeights(); fallback.Temperate = 1f; return fallback; }
		float k = 1f / sum;
		w.Ice *= k; w.Tundra *= k; w.Boreal *= k; w.Temperate *= k; w.Grassland *= k; w.Desert *= k;
		w.Savanna *= k; w.Tropical *= k; w.Wetland *= k; w.Alpine *= k; w.Beach *= k;
		w.Mediterranean *= k; w.Badlands *= k; w.Oasis *= k; w.Volcanic *= k;
		return w;
	}
	/// <summary>Dithered biome weights of a geography sample at a body-fixed direction (the shared entry point).</summary>
	public static BiomeWeights Weights( Vector4 field, float slope, Vector3 direction, float radius ) => WeightsSeeded( field, slope, direction, radius, 0 );
	/// <summary><see cref="Weights"/> on a body with a seed (its volcanic fields move with it).</summary>
	public static BiomeWeights WeightsSeeded( Vector4 field, float slope, Vector3 direction, float radius, int seed )
	{
		float d = Dither( direction, radius );
		return WeightsOf( Temperature( field ) + d * 2.5f, Humidity( field ) + d * 0.05f, field.x, slope, field.z,
			OasisSpot( direction, radius ), VolcanicSpot( direction, seed ), MarshSpot( direction, radius ) );
	}
	/// <summary>Biome weights on a body at a body-fixed direction (one cached geography sample and its normal).</summary>
	public static BiomeWeights At( PlanetBody body, Vector3 direction )
	{
		if ( body.IsValid() && !body.HasVegetation ) return new BiomeWeights();
		float radius = body.IsValid() ? body.SafeRadius() : 1300f;
		var field = PlanetGeography.SampleOnRelative( body, direction * radius );
		var normal = PlanetGeography.NormalOnRelative( body, direction * (radius + field.x) );
		return WeightsSeeded( field, 1f - clamp( dot( normal, direction ), 0f, 1f ), direction, radius, body.IsValid() ? body.Seed : 0 );
	}
	/// <summary>One biome's weight by index.</summary>
	public static float Of( BiomeWeights w, int biome )
	{
		if ( biome == Ice ) return w.Ice;
		if ( biome == Tundra ) return w.Tundra;
		if ( biome == Boreal ) return w.Boreal;
		if ( biome == Temperate ) return w.Temperate;
		if ( biome == Grassland ) return w.Grassland;
		if ( biome == Desert ) return w.Desert;
		if ( biome == Savanna ) return w.Savanna;
		if ( biome == Tropical ) return w.Tropical;
		if ( biome == Wetland ) return w.Wetland;
		if ( biome == Alpine ) return w.Alpine;
		if ( biome == Beach ) return w.Beach;
		if ( biome == Mediterranean ) return w.Mediterranean;
		if ( biome == Badlands ) return w.Badlands;
		if ( biome == Oasis ) return w.Oasis;
		return w.Volcanic;
	}
	/// <summary>Share of the lush look (tropical and temperate green, the authored island's ground) in the weights.</summary>
	public static float Lush( BiomeWeights w ) => w.Tropical + w.Temperate;
	/// <summary>Cold share: where snow can lie and conifers grow.</summary>
	public static float Cold( BiomeWeights w ) => w.Ice + w.Tundra + w.Boreal + w.Alpine;
	/// <summary>Dry share: sand, cracked earth and dry grass.</summary>
	public static float Dry( BiomeWeights w ) => w.Desert + w.Badlands + w.Savanna + w.Grassland + w.Mediterranean * 0.5f;
	/// <summary>Snow lying on the ground, 0..1, from the (dithered) ground temperature: full below -7 degrees C, none above
	/// +0.5. Steep faces shed it; <paramref name="lee"/> (-1 windward .. 1 lee of the prevailing wind) strips windward
	/// faces and drifts it into the lee.</summary>
	public static float SnowCover( float temperature, float slope, float lee )
	{
		float cover = 1f - smoothstep( -7f + lee * 2.5f, 0.5f + lee * 2f, temperature );
		return clamp( cover * (1f - smoothstep( 0.32f + lee * 0.1f, 0.58f + lee * 0.1f, slope )), 0f, 1f );
	}
	/// <summary>Snowfall instead of rain: 0 rain .. 1 snow, from the ground temperature under the camera.</summary>
	public static float SnowFall( float temperature ) => 1f - smoothstep( -1.5f, 2.5f, temperature );
}

/// <summary>Biome weights (sum 1): see <see cref="Biome"/>.</summary>
public struct BiomeWeights
{
	public float Ice;
	public float Tundra;
	public float Boreal;
	public float Temperate;
	public float Grassland;
	public float Desert;
	public float Savanna;
	public float Tropical;
	public float Wetland;
	public float Alpine;
	public float Beach;
	public float Mediterranean;
	public float Badlands;
	public float Oasis;
	public float Volcanic;
}
