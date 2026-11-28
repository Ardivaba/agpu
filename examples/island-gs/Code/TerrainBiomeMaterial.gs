using static Sandbox.Gpu.Glsl;

public sealed partial class Terrain
{
	// Biome ground atlases (WorldTerrainMaterials): 2x2 tiles of 1024².
	public const int BC_SNOW = 0, BC_SNOWFIELD = 1, BC_TUNDRA = 2, BC_NEEDLES = 3;
	public const int BD_SAND = 0, BD_CRACKED = 1, BD_STEPPE = 2, BD_LATERITE = 3;
	public const int GroundLayers = 12;

	/// <summary>Linear albedo each biome layer is graded to (its texture's mean is mapped onto it), and the scans' means
	/// (textures/planet/biome-manifest.json), so the textured and the untextured (far) ground agree.</summary>
	static Vector3 LayerTarget( int layer, float humidity )
	{
		if ( layer == 4 ) return new Vector3( 0.80f, 0.83f, 0.88f );
		if ( layer == 5 ) return new Vector3( 0.15f, 0.125f, 0.065f );
		if ( layer == 6 ) return new Vector3( 0.13f, 0.095f, 0.06f );
		if ( layer == 7 ) return new Vector3( 0.56f, 0.33f, 0.16f );
		if ( layer == 8 ) return new Vector3( 0.40f, 0.30f, 0.19f );
		if ( layer == 9 ) return mix( new Vector3( 0.38f, 0.31f, 0.15f ), new Vector3( 0.2f, 0.22f, 0.09f ), smoothstep( 0.2f, 0.5f, humidity ) );
		if ( layer == 10 ) return new Vector3( 0.30f, 0.13f, 0.065f );
		return new Vector3( 0.055f, 0.05f, 0.048f );
	}
	static Vector3 LayerMean( int layer )
	{
		if ( layer == 4 ) return new Vector3( 0.3789f, 0.3785f, 0.3880f );
		if ( layer == 5 ) return new Vector3( 0.1705f, 0.1228f, 0.0281f );
		if ( layer == 6 ) return new Vector3( 0.3490f, 0.2274f, 0.1410f );
		if ( layer == 7 ) return new Vector3( 0.3225f, 0.1709f, 0.0859f );
		if ( layer == 8 || layer == 11 ) return new Vector3( 0.6312f, 0.3974f, 0.2233f );
		if ( layer == 9 ) return new Vector3( 0.4231f, 0.3003f, 0.1997f );
		return new Vector3( 0.1311f, 0.0486f, 0.0277f );
	}
	/// <summary>A layer's share of the ground (Ground.Mix): 0 sand, 1 grass, 2 rock, 3 soil, 4 snow, 5 tundra,
	/// 6 needles, 7 dune, 8 cracked, 9 steppe, 10 laterite, 11 ash.</summary>
	static float MixShare( GroundWeights g, int layer )
	{
		if ( layer < 4 ) return layer == 0 ? g.Sand : layer == 1 ? g.Grass : layer == 2 ? g.Rock : g.Soil;
		if ( layer < 8 ) return layer == 4 ? g.Snow : layer == 5 ? g.Tundra : layer == 6 ? g.Needles : g.Dune;
		return layer == 8 ? g.Cracked : layer == 9 ? g.Steppe : layer == 10 ? g.Laterite : g.Ash;
	}

	/// <summary>The untextured albedo of a ground mix: the layers' graded averages (the far ground and the GI bounce).</summary>
	public static Vector3 GroundAverage( GroundWeights g, Vector3 grassAverage, Vector3 sandAverage, Vector3 rockAverage, Vector3 soilAverage, float humidity )
	{
		var colour = sandAverage * g.Sand + grassAverage * g.Grass + rockAverage * g.Rock + soilAverage * g.Soil;
		colour += LayerTarget( 4, humidity ) * g.Snow + LayerTarget( 5, humidity ) * g.Tundra + LayerTarget( 6, humidity ) * g.Needles + LayerTarget( 7, humidity ) * g.Dune;
		var ash = mix( LayerTarget( 11, humidity ), new Vector3( 0.42f, 0.36f, 0.08f ), g.Sulphur );
		colour += LayerTarget( 8, humidity ) * g.Cracked + LayerTarget( 9, humidity ) * g.Steppe + LayerTarget( 10, humidity ) * g.Laterite + ash * g.Ash;
		return colour * (1f - g.Wet * 0.45f);
	}

	/// <summary>Wind ripples on dune sand: a tangent-space tilt (along the wind) of about 0.25 m wavelength, crests
	/// across the zonal wind (a whole number around the axis: seamless), warped by noise.</summary>
	static Vector3 SandRipples( Vector3 point, Vector3 up, Vector3 normal, Vector3 pole, float footprint, float strength )
	{
		float fade = (1f - smoothstep( 0.03f, 0.09f, footprint )) * strength;
		if ( fade <= 0.001f ) return normal;
		var right = cross( pole, abs( pole.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 1f, 0f, 0f ) ).Normal;
		var front = cross( pole, right );
		float longitude = atan( dot( up, front ), dot( up, right ) );
		var east = cross( pole, up );
		east = dot( east, east ) > 1e-8f ? east.Normal : right;
		float warp = PlanetGeography.Noise( point * 0.35f ) * 3f + PlanetGeography.Noise( point * 1.3f + 7f ) * 0.8f;
		float phase = fract( longitude * 32768f / 6.2831853f + warp + dot( point, pole ) * 1.7f );
		// Long gentle windward face, short steep lee face.
		float slope = phase < 0.72f ? 0.55f : -1.4f;
		return (normal - east * (slope * 0.22f * fade)).Normal;
	}
}
