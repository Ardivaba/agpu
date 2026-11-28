/// <summary>
/// Moves on the CPU, shaded on the GPU. The CPU side swings the ball from side to side and writes how fast it is
/// going; the GPU side reads that speed and colours the ball: blue at the turns, glowing orange at full speed.
/// </summary>
[Title( "Comet" ), Category( "CPU components" )]
public sealed class Comet : MixedComponent
{
	[Property, Range( 0, 400 )] public float Reach { get; set; } = 120;     // inches each way
	[Property, Range( 0.5f, 10 )] public float Period { get; set; } = 3;    // seconds per swing

	[Cpu] public Vector3 Home;
	[Cpu] public float Phase;
	[Cpu] public float Speed;        // 0..1: the CPU writes it, the GPU reads it

	// ---- CPU side: movement

	protected override void OnCpuStart() => Home = WorldPosition;

	protected override void OnCpuFixedUpdate()
	{
		Phase += Time.Delta / Period;
		float turn = Phase * 6.2831853f;
		WorldPosition = Home + Vector3.Left * ( Reach * MathF.Sin( turn ) );
		Speed = MathF.Abs( MathF.Cos( turn ) );          // fastest through the middle, still at the turns
	}

	// ---- GPU side: shading

	[Draw]
	Color Shade( in Surface s )
	{
		var cold = new Vector3( 0.10f, 0.25f, 0.90f ) * 2;
		var hot = new Vector3( 1.00f, 0.45f, 0.05f );
		var lit = Lighting.Standard( s with { Albedo = Vector3.Lerp( cold, hot, Speed ) } );
		float glow = Speed * Speed * 1.5f;               // it glows as it speeds up
		return lit + new Color( hot.x, hot.y, hot.z, 0 ) * glow;
	}
}
