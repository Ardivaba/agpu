/// <summary>A MixedComponent: the CPU side keeps a phase and moves the object, the GPU side counts its own ticks.</summary>
public sealed class Pulse : MixedComponent
{
	[Property] public float Period { get; set; } = 2.5f;
	[State] public float GpuTicks;
	[Cpu] public Vector3 Home;
	[Cpu] public float Phase;
	[Cpu] public Vector4 Wave;
	[Cpu] public int Beats;

	protected override void OnFixedUpdate() => GpuTicks += 1;

	protected override void OnCpuStart() => Home = WorldPosition;

	protected override void OnCpuFixedUpdate()
	{
		Phase += Time.Delta / Period;
		if ( Phase >= 1f ) { Phase -= 1f; Beats++; }
		float a = Phase * 6.2831853f;
		Wave = new Vector4( MathF.Sin( a ), MathF.Cos( a ), MathF.Sin( a * 2f ) * 0.5f, Phase * Phase );
		WorldPosition = Home + Vector3.Up * ( 20f * Wave.x ) + Vector3.Forward * ( 5f * Wave.z );
		WorldRotation = Rotation.FromYaw( Phase * 360f );
	}
}
