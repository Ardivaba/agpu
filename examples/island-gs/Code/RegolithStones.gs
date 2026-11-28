using static Sandbox.Gpu.Glsl;

/// <summary>The stones of airless regolith worlds (FieldInstances plants them from here: the field itself has no
/// vegetation there): a thin scatter, boulder fields and the ejecta of fresh craters.</summary>
public static class RegolithStones
{
	/// <summary>Stones per m^2 on an airless regolith world at a body-relative surface point: a thin scatter everywhere,
	/// boulder fields in broad patches, and the ejecta of fresh craters (Terrain.CraterAt, the craters the material
	/// draws) piled just outside their rims, a few blocks on their floors.</summary>
	public static float RegolithDensity( Vector3 point, int species )
	{
		float ejecta = 0f;
		for ( int band = 1; band < 4; band++ )
		{
			Vector3 offset; float craterRadius, fresh;
			if ( !Terrain.CraterAt( band, point, out offset, out craterRadius, out fresh ) ) continue;
			float r = offset.Length / craterRadius;
			float apron = r < 1f ? 0.25f * r * r * r * r : MathF.Exp( -(r - 1.12f) * (r - 1.12f) / 0.3f );
			ejecta = MathF.Max( ejecta, fresh * apron * (band == 1 ? 0.45f : 1f) );
		}
		float field = smoothstep( 0.55f, 0.82f, PlanetGeography.Noise( point * 0.021f + new Vector3( 5.1f, -2.3f, 7.7f ) ) );
		float share = species == VegetationField.Rock ? 0.2f + 1.6f * field + 10f * ejecta : 0.6f + 1.2f * field + 5f * ejecta;
		return share * VegetationField.MaxDensity( species );
	}
	/// <summary>VegetationField.Instance's stratified tile planting for an airless world's stones (the field itself has no
	/// vegetation there): candidate index of a planting tile, a pure function of body, tile, species and index.</summary>
	public static VegetationInstance RegolithInstance( PlanetBody body, PlanetGeographyQuery query, uint tileCode, int species, int index )
	{
		var result = new VegetationInstance();
		result.Valid = false;
		int level = VegetationField.TileLevel( tileCode ), k = VegetationField.Strata( species );
		float n = (float)(1 << level);
		uint seed = Random.Hash( tileCode * 0x9E3779B1u ^ (uint)(species + 1) * 0x85EBCA77u ^ (uint)(index + 1) * 0xC2B2AE3Du ^ (uint)body.Seed ^ 0x5BD1E995u );
		var jitter = new Vector2( Random.Float( seed ), Random.Float( seed + 1u ) );
		float step = 1f / (n * k);
		var uv = new Vector2( VegetationField.TileX( tileCode ) / n + ((index % k) + jitter.x) * step, VegetationField.TileY( tileCode ) / n + ((index / k) + jitter.y) * step );
		var direction = PlanetGlobeTerrain.Direction( uv );
		float radius = body.SafeRadius();
		var du = PlanetGlobeTerrain.Direction( uv + new Vector2( step * 0.5f, 0f ) ) - PlanetGlobeTerrain.Direction( uv - new Vector2( step * 0.5f, 0f ) );
		var dv = PlanetGlobeTerrain.Direction( uv + new Vector2( 0f, step * 0.5f ) ) - PlanetGlobeTerrain.Direction( uv - new Vector2( 0f, step * 0.5f ) );
		float area = cross( du, dv ).Length * radius * radius;
		float ground = PlanetGeography.CachedDirectionIn( query, direction ).x;
		var point = direction * (radius + ground);
		if ( Random.Float( seed + 2u ) >= RegolithDensity( point, species ) * area ) return result;
		result.Valid = true;
		result.SpeciesId = species;
		result.Direction = direction;
		result.Ground = ground;
		result.Position = point;
		result.Yaw = Random.Float( seed + 4u ) * 6.2831853f;
		result.Scale = mix( 0.75f, 1.25f, Random.Float( seed + 3u ) );
		result.Rank = Random.Float( seed + 5u );
		result.Variant = Random.Float( seed + 6u );
		result.Seed = seed;
		return result;
	}
}
