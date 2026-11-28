/// <summary>
/// Bones for everyone: a component on its own GameObject that reads another character's bones and draws with them. It
/// follows the player's hands and feet in OnUpdate, so it sees this frame's bones, posed on the GPU by Soldier.Animate
/// moments before, with no readback: a ribbon of light off each hand that thickens with the hand's speed, and sparks
/// kicked up by a sprinting foot as it comes down. Nothing in Soldier.gs knows this component exists.
/// </summary>
[Title( "Bone Trail" ), Category( "Animation Playground" ), Icon( "auto_awesome" )]
public sealed class BoneTrail : GpuComponent
{
	/// <summary>The character whose bones it follows.</summary>
	[Property] public GameObject Character { get; set; }
	[Property] public ParticleEmitter Sparks { get; set; }

	[Local] public int Down;             // bit 0 / 1: the left / right foot was down last frame

	protected override void OnUpdate()
	{
		var dir = Scene.First<Playground>();
		if ( !dir.IsValid() || dir.UseParticles == 0 || !Character.IsValid() ) return;
		var gold = new Color( 1f, 0.78f, 0.3f, 1f );
		Hand( Bones.World( Character, "hand_l" ).Position, Bones.Velocity( Character, "hand_l" ), gold );
		Hand( Bones.World( Character, "hand_r" ).Position, Bones.Velocity( Character, "hand_r" ), gold );

		// a foot coming down hard (a sprint's stride): sparks off the ground where it lands
		var footL = Bones.World( Character, "foot_l" ).Position;
		var footR = Bones.World( Character, "foot_r" ).Position;
		var body = Bones.Velocity( Character, "pelvis" ).WithZ( 0 );
		float ground = Character.WorldPosition.z + 5;
		int down = ( footL.z < ground ? 1 : 0 ) | ( footR.z < ground ? 2 : 0 );
		if ( body.Length > 200 && Sparks.IsValid() )
		{
			if ( ( down & 1 ) != 0 && ( Down & 1 ) == 0 ) Spark( footL.WithZ( ground - 4 ), body );
			if ( ( down & 2 ) != 0 && ( Down & 2 ) == 0 ) Spark( footR.WithZ( ground - 4 ), body );
		}
		Down = down;
	}

	void Spark( Vector3 at, Vector3 body )
	{
		Sparks.BurstAt( 10, at, Vector3.Up - body.Normal * 0.5f );
		uint roll = Random.Hash( (uint)Time.Frame, 5u );
		Sound.PlayAt( Sfx.Sparks + (int)( Random.Float( roll ) * Sfx.SparksCount ) % Sfx.SparksCount, at, 0.45f, 0.9f + 0.3f * Random.Float( Random.Hash( roll, 1u ) ), 900 );
	}

	/// <summary>A few particles along where the hand went this frame, more and bigger the faster it moved.</summary>
	void Hand( Vector3 at, Vector3 velocity, Color color )
	{
		float speed = velocity.Length;
		if ( speed < 40 || speed > 3000 ) return;
		float size = MathX.Clamp( speed / 120, 0.6f, 2.4f );
		int count = speed > 250 ? 3 : 1;
		for ( int i = 0; i < count; i++ )
			Particles.Emit( at - velocity * ( Time.FrameDelta * i / count ), velocity * 0.05f, color, size, 0.35f );
	}
}
