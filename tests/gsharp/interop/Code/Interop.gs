// GLSL interop through a helper class: [GlslBuiltins] maps its members to the GLSL names (C# bodies are stubs), and
// its [Include] goes into the GLSL of every component that uses it (not only of classes that carry it themselves).

/// <summary>ext_math.glsl, as GPU# sees it.</summary>
[GlslBuiltins, Include( "ext_math.glsl" )]
public static class ExtMath
{
	public static float EXT_SCALE => 0;                       // a macro: the property's name is emitted
	public static float extTwice( float x ) => 0;
	public static void extSwapScale( ref float a, ref float b, float k, out float sum ) { sum = 0; }
}

public sealed class Interop : GpuComponent
{
	[State] public float Twice;
	[State] public Vector4 Swapped;

	protected override void OnFixedUpdate()
	{
		Twice = ExtMath.extTwice( 3 ) * ExtMath.EXT_SCALE;      // 15
		float a = 1, b = 4, sum;
		ExtMath.extSwapScale( ref a, ref b, 2, out sum );         // a = 8, b = 2, sum = 10
		Swapped = new Vector4( a, b, sum, 0 );
	}
}
