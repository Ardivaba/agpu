/// <summary>Shares the GSharp presentation frame with native mesh culling and sun shadows.</summary>
[GlslBuiltins, Include( "planet_render_bridge.glsl" )]
public static class PlanetRenderBridge
{
	public static void SetFrame( float bodyRadius, float renderRadius, Vector3 right, Vector3 up, Vector3 forward, Vector3 sun ) { }
}
