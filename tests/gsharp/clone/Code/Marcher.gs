/// <summary>A clone's own code makes it different: CloneIndex places it in a row, Speed is a [Property] the game changes.</summary>
public sealed class Marcher : GpuComponent
{
	[Property] public float Speed { get; set; } = 1;
	[State] public int CloneIndex = -1;
	[State] public int CloneTag;
	[State] public uint CloneSource;
	[State] public int Ticks;
	[State] public Vector3 Placed;
	[State] public Vector3 Now;

	protected override void OnStart()
	{
		if ( CloneIndex >= 0 ) WorldPosition = new Vector3( 0, 40 * (CloneIndex + 1), 10 );
		Placed = WorldPosition;
	}

	protected override void OnFixedUpdate()
	{
		Ticks++;
		Now = WorldPosition;   /* read back from the scene instance: where the clone really is */
		if ( CloneIndex < 0 ) Speed = 3;   /* the original's property changed by the game: a clone rebuild must keep it */
	}
}
