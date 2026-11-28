/// <summary>A CRT-style screen sampling a view as a texture (low resolution, every other frame: project.json sgpu.views).</summary>
[Title( "Feed Monitor" ), Category( "Views" ), Icon( "live_tv" )]
public sealed class FeedMonitor : GpuComponent
{
	/// <summary>"view:k" = view camera k's last image (linear HDR).</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Feed { get; set; } = "view:1";
	[Property, Range( 0, 1 )] public float Scanlines { get; set; } = 0.25f;

	[Draw]
	Color ScreenPixel( in Surface s )
	{
		if ( Vector3.Dot( s.Normal, -WorldRotation.Forward ) > 0.9f && MathF.Abs( s.Uv.x - 0.5f ) < 0.47f && MathF.Abs( s.Uv.y - 0.5f ) < 0.45f )
		{
			var uv = new Vector2( (s.Uv.x - 0.03f) / 0.94f, 1 - (s.Uv.y - 0.05f) / 0.9f );   // mesh uv runs down, textures up
			var c = Feed.Sample( uv ).Rgb;
			float line = 1 - Scanlines * (0.5f + 0.5f * MathF.Sin( uv.y * 180 * 6.2831853f ));
			return new Color( c.x * line, c.y * line, c.z * line, 1 );
		}
		return Lighting.Standard( s );
	}
}
