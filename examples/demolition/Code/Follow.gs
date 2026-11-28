/// <summary>
/// One drawn member of a rigid body made of several boxes (a roof truss is one compound body: this draws its tie
/// beam or one of its rafters where the body is). No physics of its own.
/// </summary>
[Title( "Follow" ), Category( "Demolition" ), Icon( "link" ), Order( 50 )]
public sealed class Follow : GpuComponent
{
	[Property] public GameObject Target { get; set; }
	/// <summary>Where this member sits in the body (inches, the body's axes).</summary>
	[Property] public Vector3 Offset { get; set; }
	[Property] public Rotation Turn { get; set; }
	[State] public int Hidden;

	protected override void OnFixedUpdate()
	{
		var turn = Target.WorldRotation;
		WorldPosition = Target.WorldPosition + turn * Offset;
		WorldRotation = turn * Turn;
		if ( Hidden == 0 && Target.Get<BlastBody>().Gone != 0 )
		{
			GameObject.Visible = false;
			Hidden = 1;
		}
	}
}
