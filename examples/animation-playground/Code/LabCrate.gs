/// <summary>A crate of the ragdoll lab: when the lab's throw count comes round to it, it leaves from where the lab says.</summary>
[Title( "Lab Crate" ), Category( "Animation Playground" ), Icon( "inventory_2" )]
public sealed class LabCrate : GpuComponent
{
	[Property] public int Index { get; set; }
	[State] public int Seen;

	protected override void OnFixedUpdate()
	{
		var lab = Scene.First<RagdollLab>();
		if ( !lab.IsValid() || lab.Thrown == Seen ) return;
		int mine = ( lab.Thrown - 1 ) % Math.Max( lab.Crates, 1 );
		Seen = lab.Thrown;
		if ( mine != Index ) return;
		Rigidbody.SetTransform( lab.ThrowFrom, Rotation.FromYaw( Index * 37 ) );
		Rigidbody.SetVelocity( lab.ThrowVelocity, new Vector3( 2, 3, 1 ) );
	}
}
