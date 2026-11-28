using static Sandbox.Gpu.Glsl;

/// <summary>Shared resolution and near-patch sizing policy for solid planetary surfaces.</summary>
public static class PlanetRockSurface
{
	/// <summary>Conservative screen error of replacing any height in [-H,H] with its mean-radius sphere.</summary>
	public static bool ResolvedRelief( float radius, float heightLimit, float eyeDistance, float pixelAngle )
	{
		if ( heightLimit <= 0f ) return false;
		float distance = eyeDistance - radius - heightLimit;
		return distance <= 0f || heightLimit > distance * max( pixelAngle, 1e-8f ) * 0.25f;
	}
	public static float PatchWidth( float radius ) => min( 192f, radius * 0.35f );
	public static float PatchAltitude( float radius ) => min( 220f, radius * 0.18f );
}
