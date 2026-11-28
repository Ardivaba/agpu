/// <summary>Turns its GameObject. On the CPU: change the base class to GpuComponent and it runs on the GPU instead.</summary>
[Title( "Spinner" ), Category( "CPU components" )]
public sealed class Spinner : CpuComponent
{
	[Property, Range( 0, 720 )] public float Speed { get; set; } = 90;   // degrees per second
	[State] public float Spun;                                            // mirrored to the GPU: Follower reads it
	[State] public int Laps;

	protected override void OnFixedUpdate()
	{
		WorldRotation = Rotation.FromYaw( Speed * Time.Delta ) * WorldRotation;
		Spun += Speed * Time.Delta;
		// something a shader can't do well: a loop whose length is data
		int laps = 0;
		for ( float a = Spun; a >= 360f; a -= 360f ) laps++;
		Laps = laps;
	}
}
