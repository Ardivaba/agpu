/// <summary>A force field over the other bodies inside OnPhysicsStep (PhysicsStep.Body), and a scene light moved and recoloured from the GPU (Scene.SetLight).</summary>
public sealed class Field : GpuComponent
{
	[Property] public Vector3 Lift { get; set; } = new Vector3( 0, 0, 600 );
	[Property] public GameObject Ball { get; set; }
	[State] public int Seen;
	[State] public float Radius;
	[State] public Vector3 BallAt;

	protected override void OnPhysicsStep()
	{
		int seen = 0;
		for ( int i = 0; i < PhysicsStep.BodyCount; i++ )
		{
			var body = PhysicsStep.Body( i );
			if ( !body.IsDynamic ) continue;
			seen++;
			Radius = body.Radius;
			body.AddForce( Lift * body.Mass );
		}
		Seen = seen;
	}

	protected override void OnFixedUpdate()
	{
		BallAt = Ball.WorldPosition;
		Scene.SetLight( 0, WorldPosition + Vector3.Up * 60, new Color( 6, 0, 0 ), 400 );
	}
}
