/// <summary>
/// Something that must not be hit: a house, a road, the bridge next door. A static box. The pieces find it: BlastBody
/// looks for it in its body's contact list (Struck) and tests its bounds against this box (Touched).
/// </summary>
[Title( "Protected" ), Category( "Demolition" ), Icon( "home" )]
public sealed class Protected : GpuComponent
{
	/// <summary>Half the box (inches, s&amp;box axes).</summary>
	[Property] public Vector3 Half { get; set; } = new Vector3( 100, 100, 100 );
	/// <summary>1 a building, 2 a road, 3 a bridge.</summary>
	[Property] public int Kind { get; set; } = 1;
}
