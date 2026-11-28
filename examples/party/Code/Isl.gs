using static Sandbox.Gpu.Glsl;

public static class Isl
{
	public const float Inch = 0.0254f;
	public static Vector3 FromSbox( Vector3 p ) => sgFromSbox( p );
	public static Vector3 DirFromSbox( Vector3 d ) => sgDirFromSbox( d );
	public static Vector3 ToSbox( Vector3 p ) => sgToSbox( p );
	public static Vector3 DirToSbox( Vector3 d ) => sgDirToSbox( d );
	public static Vector3 Ray( Vector2 uv, Vector3 fwd, Vector3 right, Vector3 up )
	{
		float tanHalf = MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		float aspect = Scene.Resolution.x / Scene.Resolution.y;
		return (fwd + right * ((uv.x * 2f - 1f) * tanHalf * aspect) + up * ((uv.y * 2f - 1f) * tanHalf)).Normal;
	}
}
