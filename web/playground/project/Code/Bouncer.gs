/// <summary>Bounces its GameObject in an arc. On the GPU: change the base class to CpuComponent and it runs on the CPU instead.</summary>
[Title( "Bouncer" ), Category( "Playground" )]
public sealed class Bouncer : GpuComponent
{
	[Property, Range( 0, 400 )] public float Height { get; set; } = 60;     // inches
	[Property, Range( 0.1f, 10 )] public float Period { get; set; } = 1;    // seconds per bounce
	[State] public Vector3 Home;
	[State] public float Phase;

	protected override void OnStart() => Home = WorldPosition;

	protected override void OnFixedUpdate()
	{
		Phase = ( Phase + Time.Delta / Period ) % 1f;
		float up = 4f * Phase * ( 1f - Phase );                  // a parabola: 0 at the floor, 1 at the top
		float turn = Phase * 6.2831853f;
		WorldPosition = Home + Vector3.Up * ( Height * up ) + new Vector3( MathF.Cos( turn ), MathF.Sin( turn ), 0 ) * 10f;
	}
}
