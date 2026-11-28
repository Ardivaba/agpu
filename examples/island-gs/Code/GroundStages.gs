using static Sandbox.Gpu.Glsl;

/// <summary>
/// The placement stages' writes into the world layers (biomes.md, "Placement model"; workstream F owns the bodies of
/// these functions, workstream E the layers they write). Pure functions of (place, body), applied in stage order, so
/// every consumer sees one composed result and the terrain draws exactly it:
/// - <see cref="Terraform"/>: the height layer, applied in PlanetGeography's bake after the climate (POI pads flattened
///   with a blend skirt, road beds, riverbeds, lake basins). Cached with the geography, so it reaches the VG terrain
///   tiles, collision and every height query.
/// - <see cref="Paint"/>: the ground (splat) layer, applied by Ground.Mix after the biome ground and the snow: trodden
///   dirt and cleared snow around POIs, paths and roads, sand drifts. Use the Ground.Paint* helpers so the shares stay
///   normalised; set GroundWeights.Path where nothing may be planted.
/// Stage order inside each function: 1 landmarks and POIs, 2 roads, paths, rivers and lakes, 3 cliffs and formations.
/// </summary>
public static class GroundStages
{
	/// <summary>The height layer after terraforming: <paramref name="value"/> is the geography sample (x height,
	/// y humidity, z mountain, w sea-level temperature) at a body-fixed direction of an Earth-like body.</summary>
	public static Vector4 Terraform( Vector4 value, Vector3 direction, ComposeBody body ) => BiomeComposition.Terraform( body, direction, value );
	/// <summary>The ground layer after the stages' paint, at a body-relative point (metres) on a vegetated body.</summary>
	public static GroundWeights Paint( GroundWeights ground, Vector3 point, float radius, int seed )
	{
		var b = BiomeComposition.Of( PlanetSpace.ActiveBody() );
		if ( !b.CbComposed || abs( b.CbRadius - radius ) > 0.5f || b.CbSeed != seed ) return ground;
		var m = BiomeComposition.TopologyAt( b, point.Normal );
		// 1 sites: trodden floors and their paint strokes, cleared snow, sand drift; landing pads and flagstone gravel;
		// 2 roads gravel, trails dirt.
		ground = Ground.PaintClearSnow( ground, max( m.TsSnow, m.TsClear * 0.7f ) );
		ground = Ground.PaintSand( ground, m.TsSand * 0.9f );
		ground = Ground.PaintDirt( ground, max( m.TsPaint, max( m.TsClear * 0.35f, m.TsTrail * 0.8f ) ) );
		ground = Ground.PaintGravel( ground, max( m.TsFlagstone, max( m.TsLanding * 0.8f, m.TsRoad ) ) );
		return ground;
	}
}
