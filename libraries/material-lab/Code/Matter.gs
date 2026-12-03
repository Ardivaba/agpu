/// <summary>
/// Lights a thing with everything its material has: colour, bumps (the normal map), roughness and metal. Without a
/// component the scene's plain shader draws only the colour.
/// </summary>
[Title( "Matter" ), Category( "Material Lab" ), Icon( "texture" )]
public sealed class Matter : GpuComponent
{
	[Draw]
	Color Shade( in Surface s ) => Lighting.Standard( s );
}
