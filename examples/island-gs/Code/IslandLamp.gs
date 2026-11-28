using static Sandbox.Gpu.Glsl;

/// <summary>A small practical light shared by the island's custom materials. Position is the flame centre.</summary>
[Title( "Island Lamp" ), Category( "Island" ), Icon( "lightbulb" )]
public sealed class IslandLamp : GpuComponent
{
	[Property] public Color Tint { get; set; } = new Color( 1f, 0.43f, 0.12f );
	[Property, Range( 0f, 20f )] public float Intensity { get; set; } = 3f;
	[Property, Range( 0.1f, 20f )] public float Range { get; set; } = 6f;
}
