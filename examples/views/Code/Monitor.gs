/// <summary>A screen showing view camera View directly: the scene drawn again from that camera into the screen's pixels
/// (no texture: screen resolution, cost by the pixels covered).</summary>
[Title( "Monitor" ), Category( "Views" ), Icon( "tv" )]
public sealed class Monitor : GpuComponent
{
	[Property, Range( 0, 7 )] public int View { get; set; } = 0;
	/// <summary>Fit the whole camera image to the screen (a TV). Off: the screen is a window, each pixel shows what the
	/// view camera sees in that direction (portals).</summary>
	[Property] public bool Fit { get; set; } = true;

	const float Inch = 39.3701f;   // the box mesh is 1 m
	const float Border = 0.94f;    // the screen's share of the front face (x), and 0.9 of its height

	// the screen: the face looking along -Forward (the box mesh scaled by WorldScale)
	Vector3 ScreenCenter => WorldPosition - WorldRotation.Forward * (WorldScale.x * Inch * 0.5f + 0.05f);
	Vector3 HalfRight => -WorldRotation.Left * (WorldScale.y * Inch * 0.5f * Border);
	Vector3 HalfUp => WorldRotation.Up * (WorldScale.z * Inch * 0.5f * 0.9f);

	protected override void OnUpdate()
	{
		if ( Fit ) Camera.View( View ).SetScreen( ScreenCenter, HalfRight, HalfUp );
		else Camera.View( View ).ClearScreen();
	}

	[Draw]
	Color ScreenPixel( in Surface s )
	{
		if ( Vector3.Dot( s.Normal, -WorldRotation.Forward ) > 0.9f && MathF.Abs( s.Uv.x - 0.5f ) < Border * 0.5f && MathF.Abs( s.Uv.y - 0.5f ) < 0.45f )
			return Render.ShowView( View );
		return Lighting.Standard( s );
	}
}
