public sealed class DepthProbe : GpuComponent
{
	[Property] public int Mode { get; set; }
	protected override bool OnRenderPixel( in Ray ray, ref float hitT, ref Vector3 color )
	{
		hitT = 0.5f / 0.0254f;
		if ( Render.RayLevel == 0 )
		{
			color = new Vector3( Render.OpaqueDistance < 1e29f ? 0.25f : 0.125f, 0f, 0f );
			Render.ContinueRay( ray.Position + ray.Forward * hitT, ray.Forward, Vector3.One );
		}
		else color = Render.OpaqueDistance > 1e29f ? new Vector3( 0f, 0.75f, 0f ) : new Vector3( 0f, 0f, 5f );
		return true;
	}
}
