/// <summary>
/// A physics ball that throws sparks where it hits: OnCollisionStart bursts the Sparks emitter at the contact point,
/// turned to the contact normal, more for harder hits. When it comes to rest it is thrown up again.
/// </summary>
[Title( "Sparker" ), Category( "Particles" ), Icon( "flare" )]
public sealed class Sparker : GpuComponent
{
	[Property] public ParticleEmitter Sparks { get; set; }
	[Property, Range( 0, 400 )] public int SparksPerHit { get; set; } = 120;
	[Property] public float RelaunchSpeed { get; set; } = 420;

	[Local] float Rest;

	protected override void OnCollisionStart( Collision c )
	{
		if ( c.Contact.NormalSpeed < 40 ) return;
		float strength = MathX.Clamp( c.Contact.NormalSpeed / 300, 0.2f, 1.5f );
		Sparks.BurstAt( (int)(SparksPerHit * strength), c.Contact.Point, -c.Contact.Normal );
	}

	protected override void OnFixedUpdate()
	{
		if ( Rigidbody.Velocity.Length < 30 ) Rest += Time.Delta; else Rest = 0;
		if ( Rest > 0.6f )
		{
			Rest = 0;
			uint seed = Random.Hash( (uint)Time.Tick, (uint)ComponentIndex );
			var dir = new Vector3( Random.Float( seed, -0.35f, 0.35f ), Random.Float( seed + 1, -0.35f, 0.35f ), 1 ).Normal;
			Rigidbody.SetVelocity( dir * RelaunchSpeed, Vector3.Zero );
		}
	}
}
