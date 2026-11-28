using static Sandbox.Gpu.Glsl;

/// <summary>Art-directed, radius-relative solid geology. Evaluated when baking heights, never as a pixel normal effect.</summary>
public static class PlanetGeology
{
	static Vector3 Axis( int seed, int index )
	{
		uint hash = Random.Hash( (uint)seed * 73428767u + (uint)index * 912931u );
		return normalize( new Vector3( Random.Float( hash ), Random.Float( hash + 1u ), Random.Float( hash + 2u ) ) * 2f - 1f );
	}
	static float Craters( Vector3 direction, int seed, int count, float warp, out float mask )
	{
		float height = 0f;
		mask = 0f;
		for ( int i = 0; i < 12; i++ )
		{
			if ( i >= count ) break;
			uint hash = Random.Hash( (uint)seed * 73428767u + (uint)i * 912931u );
			float width = mix( 0.06f, 0.27f, Random.Float( hash + 3u ) );
			float distance = (direction - Axis( seed, i )).Length / width * (0.96f + warp * 0.08f);
			float basin = 1f - smoothstep( 0.16f, 0.86f, distance );
			float rimDistance = (distance - 0.97f) * 8f;
			float rim = exp( -rimDistance * rimDistance );
			float shelf = smoothstep( 0.25f, 0.36f, distance ) * (1f - smoothstep( 0.58f, 0.7f, distance ));
			// Broad collapsed walls, a raised rim and an interior shelf. Widths remain resolvable by the map.
			height += (rim * 0.24f - basin * 0.43f + shelf * 0.065f) * (0.65f + width);
			mask = max( mask, basin );
		}
		return height;
	}
	static float Volcanoes( Vector3 direction, int seed, bool shields, out float vent )
	{
		float height = 0f;
		vent = 0f;
		for ( int i = 0; i < 4; i++ )
		{
			uint hash = Random.Hash( (uint)seed * 19349663u + (uint)i * 83492791u );
			float width = shields ? mix( 0.13f, 0.25f, Random.Float( hash ) ) : mix( 0.08f, 0.17f, Random.Float( hash ) );
			float distance = (direction - Axis( seed, i + 41 )).Length / width;
			float profile = max( 1f - distance * distance, 0f );
			float caldera = 1f - smoothstep( 0.07f, 0.18f, distance );
			float apron = 1f - smoothstep( 0.6f, 1.5f, distance );
			height = max( height, profile * profile * (shields ? 0.72f : 0.62f) + apron * 0.09f - caldera * 0.17f );
			vent = max( vent, caldera );
		}
		return height;
	}
	/// <summary>H is an explicit artistic envelope, not a measured elevation. Heights always remain in [-H,H].</summary>
	public static Vector4 Field( Vector3 direction, int seed, int kind, int style, float heightLimit )
	{
		float phase = (seed % 1009) * 0.137f;
		var offset = new Vector3( phase, phase * 0.37f, phase * 0.71f );
		float broad = PlanetGeography.Noise( direction * 2.7f + offset );
		float ridgeNoise = PlanetGeography.Noise( direction * 8f + offset + 11f );
		float ridge = 1f - abs( ridgeNoise * 2f - 1f );
		float upland = smoothstep( 0.34f, 0.7f, PlanetGeography.Noise( direction * 4f + offset + 29f ) );
		float grain = PlanetGeography.Noise( direction * 43f + offset + 17f );
		float height = (broad - 0.5f) * 0.95f + ridge * ridge * ridge * upland * 0.48f + (grain - 0.5f) * 0.075f;
		float mask = 0f;
		if ( style == 3 )
		{
			// Shield volcanoes sit above broad plateaux. A warped canyon belt opens steep, irregular valleys.
			float vent;
			height = height * 0.65f + Volcanoes( direction, seed, true, out vent );
			float warping = (PlanetGeography.Noise( direction * 10f + offset + 47f ) - 0.5f) * 0.05f;
			float axisDistance = abs( dot( direction, Axis( seed, 61 ) ) + warping );
			float extent = smoothstep( -0.2f, 0.3f, dot( direction, Axis( seed, 62 ) ) );
			float canyon = (1f - smoothstep( 0.012f, 0.05f, axisDistance )) * extent;
			float shoulders = (1f - smoothstep( 0.055f, 0.11f, axisDistance )) * extent;
			height -= canyon * 0.4f + shoulders * 0.085f;
			float crater;
			height += Craters( direction, seed, 5, ridgeNoise, out crater ) * 0.5f;
			mask = max( canyon, max( vent, crater ) );
		}
		else if ( style == 1 || style == 5 )
		{
			float vent;
			height = height * 0.8f + Volcanoes( direction, seed, style == 5, out vent );
			float channels = 1f - smoothstep( 0.05f, 0.24f, abs( sin( ridgeNoise * 15f + dot( direction, Axis( seed, 51 ) ) * 13f ) ) );
			height -= channels * 0.12f * upland;
			mask = max( channels * upland, vent );
		}
		else if ( style == 2 )
		{
			// Intersecting, warped fracture ridges and broad raised ice plates, with depressed central fissures.
			height *= 0.65f;
			for ( int i = 0; i < 3; i++ )
			{
				float wave = abs( sin( dot( direction, Axis( seed, i + 71 ) ) * (11f + i * 2f) + (ridgeNoise - 0.5f) * 4f ) );
				float bank = 1f - smoothstep( 0.12f, 0.52f, wave );
				float fissure = 1f - smoothstep( 0.035f, 0.16f, wave );
				height += bank * 0.17f - fissure * 0.14f;
				mask = max( mask, fissure );
			}
			float crater;
			height += Craters( direction, seed, 3, ridgeNoise, out crater ) * 0.35f;
			mask = max( mask, crater );
		}
		else if ( style == 4 || kind == 2 )
		{
			// Dune seas wind around eroded massifs; dune crests are geometry, not painted stripes.
			float dunes = 0.5f + 0.5f * sin( dot( direction, Axis( seed, 81 ) ) * 72f + (ridgeNoise - 0.5f) * 7f );
			float lowlands = 1f - smoothstep( 0.3f, 0.68f, broad );
			height += dunes * dunes * lowlands * 0.1f;
			float basin = (1f - smoothstep( 0.23f, 0.4f, broad )) * (1f - upland);
			height -= basin * 0.15f;
			mask = basin;
		}
		else height += Craters( direction, seed, 12, ridgeNoise, out mask );
		// Smoothly approach the strict envelope instead of cutting tall peaks into flat planes.
		float magnitude = abs( height );
		if ( magnitude > 0.8f ) height = sign( height ) * (0.8f + 0.2f * (1f - exp( -(magnitude - 0.8f) * 5f )));
		return new Vector4( height * heightLimit, grain, mask, upland );
	}
}
