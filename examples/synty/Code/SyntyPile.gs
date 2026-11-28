using static Sandbox.Gpu.Glsl;

/// <summary>
/// What was put down on the ground, drawn: the GameObject carries a bag's mesh, shown where the inventory's pile of
/// this index lies (SyntyInventory.PileAt) while it holds something.
/// </summary>
[Title( "Synty pile" ), Category( "Synty" ), Icon( "backpack" ), Order( 64 )]
public sealed class SyntyPile : GpuComponent
{
	[Property] public int Index { get; set; } = 0;
	/// <summary>The mesh's origin above its underside (metres).</summary>
	[Property] public float Lift { get; set; } = 0.26f;

	protected override void OnUpdate()
	{
		var pack = Scene.First<SyntyInventory>();
		bool lying = pack.IsValid() && pack.PileOn[Index & 7] != 0;
		GameObject.Visible = lying;
		if ( !lying ) return;
		WorldPosition = Isl.ToSbox( pack.PileAt[Index & 7] + new Vector3( 0f, Lift, 0f ) );
		WorldRotation = Rotation.FromYaw( 47f * (Index & 7) );
	}
}
