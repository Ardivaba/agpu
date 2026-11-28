/// <summary>
/// A crate of the pile. When the director's throw count comes round to it, it leaves from where the player holds it;
/// where it lands hard, sparks.
/// </summary>
[Title( "Crate" ), Category( "Animation Playground" ), Icon( "inventory_2" )]
public sealed class Crate : GpuComponent
{
	[Property] public int Index { get; set; }
	[State] public int Seen;
	[State] public float ThrownAt;
	[State] public float Above;      // the crate's centre over the ground's visible surface, inches (the tests read it)

	protected override void OnFixedUpdate()
	{
		var dir = Scene.First<Playground>();
		if ( !dir.IsValid() ) return;
		Above = WorldPosition.z - dir.GroundTop;
		if ( dir.Thrown == Seen ) return;
		int mine = ( dir.Thrown - 1 ) % Math.Max( dir.Crates, 1 );
		Seen = dir.Thrown;
		if ( mine != Index ) return;
		Rigidbody.SetTransform( dir.ThrowFrom, Rotation.FromYaw( Index * 37 ) );
		Rigidbody.SetVelocity( dir.ThrowVelocity, new Vector3( 3, 5, 2 ) );
		ThrownAt = dir.Clock;
	}

	protected override void OnCollisionStart( Collision c )
	{
		var dir = Scene.First<Playground>();
		if ( !dir.IsValid() || dir.UseParticles == 0 || c.Contact.NormalSpeed < 90 ) return;
		dir.Sparks.BurstAt( (int)MathX.Clamp( c.Contact.NormalSpeed / 6, 12, 90 ), c.Contact.Point, -c.Contact.Normal );
	}
}
