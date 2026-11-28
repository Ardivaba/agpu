public sealed class DepthProbe : GpuComponent
{
	[Property] public int Mode { get; set; } = 2;
	static Vector3 Metres( Vector3 p ) => new Vector3( -p.y, p.z, -p.x ) * 0.0254f;
	static Vector3 Direction( Vector3 p ) => new Vector3( -p.y, p.z, -p.x );
	protected override bool OnRenderPixel( in Ray ray, ref float hitT, ref Vector3 color )
	{
		float opaque = Render.OpaqueDistance;
		if ( Mode == 2 ) return false;
		if ( Mode == 1 )
		{
			hitT = 0.5f / 0.0254f;
			color = new Vector3( opaque < 1e29f ? opaque * 0.0254f : 100f, 1f, 0f );
			return true;
		}
		var ro = Metres( WorldRotation.Inverse * (ray.Position - WorldPosition) );
		var rd = Direction( WorldRotation.Inverse * ray.Forward );
		if ( rd.z >= -0.0001f ) return false;
		float metres = -ro.z / rd.z;
		var p = ro + rd * metres;
		float distance = metres / 0.0254f;
		if ( distance <= 0f || distance >= hitT || distance >= opaque || MathF.Abs( p.x ) > 2.2f || MathF.Abs( p.y ) > 1.4f ) return false;
		hitT = distance;
		color = new Vector3( 0.25f, 2f, 4f );
		return true;
	}
}
