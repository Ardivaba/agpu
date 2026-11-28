/// <summary>A GPU component that reads a CPU component's field: it rises with how far the Spinner has turned.</summary>
[Title( "Follower" ), Category( "CPU components" )]
public sealed class Follower : GpuComponent
{
	[Property] public Spinner Target { get; set; }
	[State] public Vector3 Home;
	[State] public float Seen;

	protected override void OnStart() => Home = WorldPosition;

	protected override void OnFixedUpdate()
	{
		Seen = Target.Spun;
		WorldPosition = Home + Vector3.Up * ( Seen % 360f ) * 0.2f;
	}
}
