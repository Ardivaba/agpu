using Sandbox.Gpu;

/// <summary>Terrain-only receiver-plane filtering of the existing native sun map.</summary>
[GlslBuiltins, Include( "terrain_sun_shadow.glsl" )]
public static class TerrainSunShadow
{
	public static Vector3 islandTerrainPlaneNormal( Vector3 position, Vector3 fallback ) => fallback;
	public static float islandTerrainSunShadow( Vector3 position, Vector3 normal ) => 1f;
}
