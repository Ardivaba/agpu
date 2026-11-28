public sealed class GlslError : GpuComponent
{
	[Glsl( "noSuchFunction({0})" )] static float Mystery( float x ) => 0;

	protected override void OnUpdate()
	{
		float a = 1;
		a += Mystery( a );
		WorldPosition += Vector3.Up * a;
	}
}
