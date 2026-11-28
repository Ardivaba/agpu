using static Sandbox.Gpu.Glsl;

/// <summary>
/// A crate that can be searched: standing within Reach of it, the inventory (Tab) shows what is in it as its third
/// column. Index names its container in SyntyInventory (0..7, one per crate of a map), Loot what it is filled with
/// the first time the inventory wakes: 0 ammunition, 1 weapons, 2 supplies, 3 a bit of everything.
/// </summary>
[Title( "Synty stash" ), Category( "Synty" ), Icon( "inventory_2" ), Order( 62 )]
public sealed class SyntyStash : GpuComponent
{
	[Property] public int Index { get; set; } = 0;
	[Property] public int Loot { get; set; } = 0;
	[Property] public float Reach { get; set; } = 2.6f;

	public Vector3 At => Isl.FromSbox( WorldPosition );
}
