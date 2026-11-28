/// <summary>The native shadow map shared with the island's custom materials.</summary>
[GlslBuiltins, Include( "island_lighting.glsl" )]
public static class IslandLighting
{
	public static float islandMeshShadow( Vector3 position, Vector3 normal ) => 1f;
}
