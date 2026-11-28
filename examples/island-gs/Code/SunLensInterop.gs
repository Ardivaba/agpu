/// <summary>Screen-only access to the existing native projection and raw reverse-Z buffer.</summary>
[GlslBuiltins, Include( "sun_lens.glsl" )]
public static class SunLensInterop
{
	public static Vector4 islandSunClip( Vector3 world ) => default;
	public static Vector3 islandSunRay( Vector2 uv ) => default;
	public static Vector3 islandSunRight() => default;
	public static Vector3 islandSunUp() => default;
	public static float islandSunRawDepth( Vector2 uv ) => 0f;
}
