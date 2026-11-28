/// <summary>The same view feed in a corner of the screen (a screen-space draw: one feed on several surfaces).</summary>
[Title( "Picture in Picture" ), Category( "Views" ), Icon( "picture_in_picture" )]
public sealed class PictureInPicture : GpuComponent
{
	[Property] public Texture Feed { get; set; } = "view:1";
	[Property, Range( 0.1f, 0.5f )] public float Size { get; set; } = 0.25f;

	[Draw( After = Stage.Lighting )]
	Color Pip( in ScreenPixel px )
	{
		var lo = new Vector2( 1 - Size - 0.02f, 1 - Size - 0.02f );
		if ( Render.InView ) return px.Color;   // not inside the feeds themselves
		var uv = (px.Uv - lo) / Size;
		if ( uv.x < 0 || uv.y < 0 || uv.x > 1 || uv.y > 1 ) return px.Color;
		return Feed.Sample( uv );
	}
}
