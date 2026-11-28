/// <summary>Counts the ticks it has lived: after a scene switch it reads from 0 again, in the new scene.</summary>
public sealed class Counter : GpuComponent
{
	[State] public int Ticks;
	[State] public int SceneSeen;
	[State] public int Starts;

	protected override void OnStart() => Starts++;

	protected override void OnFixedUpdate()
	{
		Ticks++;
		SceneSeen = Scene.Index;
		WorldRotation = Rotation.FromYaw( 60 * Time.Delta ) * WorldRotation;
	}
}
