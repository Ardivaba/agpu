/// <summary>Shared code of hello-library: a project's components can call it too.</summary>
public static class HelloMath
{
	/// <summary>0 at both ends, 1 in the middle.</summary>
	public static float Arc( float t ) => 4f * t * ( 1f - t );
}
