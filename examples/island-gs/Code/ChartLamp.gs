using static Sandbox.Gpu.Glsl;

/// <summary>
/// A lamp standing in the scene body's chart (an imported map's light): a point light with a range, or a spot with a
/// chart-space axis and a cone. LightGrid bins every ChartLamp near the camera into chart cells each frame, and
/// Light.LampSurface shades every surface by its cell's lamps: hundreds of real lights at night, not eight.
/// </summary>
[Title( "Chart lamp" ), Category( "Island" ), Icon( "light" ), Order( 61 )]
public sealed class ChartLamp : GpuComponent
{
	[Property] public bool Active { get; set; } = true;
	/// <summary>The body-chart point (x, height, z) of the lamp.</summary>
	[Property] public Vector3 Chart { get; set; }
	[Property] public Color Tint { get; set; } = new Color( 1f, 0.9f, 0.75f );
	[Property, Range( 0f, 40f )] public float Intensity { get; set; } = 3f;
	[Property, Range( 0.1f, 60f )] public float Range { get; set; } = 8f;
	/// <summary>A spot's axis in chart space; zero for a point light.</summary>
	[Property] public Vector3 Direction { get; set; }
	/// <summary>The cosine of a spot's outer half-angle (0 = a point light); the inner cone is 0.7 of the outer.</summary>
	[Property, Range( 0f, 1f )] public float Cone { get; set; }
}
