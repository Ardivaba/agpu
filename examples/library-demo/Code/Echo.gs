/// <summary>
/// The project's own component, reading a component that comes from a library: it copies how high the Pulse
/// (hello-library) is and turns by that much. Project code and library code are one compilation.
/// </summary>
[Title( "Echo" ), Category( "Library demo" )]
public sealed class Echo : GpuComponent
{
	[Property] public Pulse Target { get; set; }
	[State] public float Heard;      // the library component's Level, as last read
	[State] public int Beats;

	protected override void OnFixedUpdate()
	{
		Heard = Target.Level;
		Beats = Target.Beats;
		WorldRotation = Rotation.FromYaw( 90f * HelloMath.Arc( Heard ) * Time.Delta ) * WorldRotation;
	}
}
