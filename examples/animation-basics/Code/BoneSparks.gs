/// <summary>
/// Bones for everyone: this component sits on a physics ball, not on the fox. Every frame it reads the fox's tail tip
/// (position and velocity of THIS frame: every Animate runs before every OnUpdate, with no readback) and leaves a
/// particle trail there; where the ball itself hits something it throws sparks. Animation, physics contacts and
/// particles in one script.
/// </summary>
[Title( "Bone Sparks" ), Category( "Animation" ), Icon( "auto_awesome" )]
public sealed class BoneSparks : GpuComponent
{
	[Property] public GameObject Character { get; set; }
	[Property] public ParticleEmitter Trail { get; set; }
	[Property] public ParticleEmitter Sparks { get; set; }
	[Property, Range( 0, 200 )] public int SparksPerHit { get; set; } = 60;

	[State] public Vector3 Tip;           // (what the test reads back)
	[State] public Vector3 TipVelocity;
	[State] public int Hits;

	protected override void OnUpdate()
	{
		var tip = Bones.World( Character, "b_Tail03_014" );
		Tip = tip.Position;
		TipVelocity = Bones.Velocity( Character, "b_Tail03_014" );
		Trail.Emit( tip.Position, TipVelocity * 0.3f );
	}

	protected override void OnCollisionStart( Collision c )
	{
		if ( c.Contact.NormalSpeed < 20 ) return;
		Sparks.BurstAt( SparksPerHit, c.Contact.Point, -c.Contact.Normal );
		Hits++;
	}
}
