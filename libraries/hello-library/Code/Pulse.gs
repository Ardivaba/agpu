/// <summary>
/// From the library hello-library: moves its GameObject up and down. A project that lists the library in its
/// agpu.json can put Pulse on an entity and read its fields from its own components.
/// </summary>
[Title( "Pulse" ), Category( "Hello library" )]
public sealed class Pulse : GpuComponent
{
	[Property, Range( 0, 400 )] public float Height { get; set; } = 40;     // inches
	[Property, Range( 0.1f, 10 )] public float Period { get; set; } = 2;    // seconds per pulse
	[State] public Vector3 Home;
	[State] public float Phase;
	[State] public float Level;      // 0..1: how far up it is now
	[State] public int Beats;        // pulses finished

	protected override void OnStart() => Home = WorldPosition;

	protected override void OnFixedUpdate()
	{
		Phase += Time.Delta / Period;
		if ( Phase >= 1f ) { Phase -= 1f; Beats++; }
		Level = HelloMath.Arc( Phase );
		WorldPosition = Home + Vector3.Up * ( Height * Level );
	}
}
