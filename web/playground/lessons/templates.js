// New-script templates. NAME is replaced by the class name (which is also the file name: Code/<Name>.gs).
// Every template is compiled by the native compiler in tools/fixtures.mjs: change one, run `npm run fixtures`.

export const templates = [
  {
    id: "gpu",
    label: "GPU component",
    base: "GpuComponent",
    defaultName: "Wobbler",
    about: "Runs on the GPU: one GPU thread per instance, every tick. The right choice when there are many of them.",
    text: `/// <summary>Bobs its GameObject up and down. On the GPU: one GPU thread per instance.</summary>
[Title( "NAME" ), Category( "Playground" )]
public sealed class NAME : GpuComponent
{
	[Property, Range( 0, 200 )] public float Height { get; set; } = 30;     // inches
	[Property, Range( 0.1f, 10 )] public float Period { get; set; } = 2;    // seconds up and down
	[State] public Vector3 Home;
	[State] public float Phase;

	protected override void OnStart() => Home = WorldPosition;

	protected override void OnFixedUpdate()
	{
		Phase = ( Phase + Time.Delta / Period ) % 1f;
		WorldPosition = Home + Vector3.Up * ( Height * MathF.Sin( Phase * 6.2831853f ) );
	}
}
`,
  },
  {
    id: "cpu",
    label: "CPU component",
    base: "CpuComponent",
    defaultName: "Stepper",
    about: "Runs on the CPU: one call per instance on the game thread. For branchy logic and a few objects.",
    text: `/// <summary>Walks a row of stops, waiting at each one. On the CPU: one call per instance on the game thread.</summary>
[Title( "NAME" ), Category( "Playground" )]
public sealed class NAME : CpuComponent
{
	[Property, Range( 2, 8 )] public int Stops { get; set; } = 4;
	[Property, Range( 0.1f, 5 )] public float Wait { get; set; } = 0.5f;    // seconds at each stop
	[Property, Range( 0, 100 )] public float Stride { get; set; } = 24;     // inches between stops
	[State] public Vector3 Home;
	[State] public float Timer;
	[State] public int Stop;
	[State] public int Direction;

	protected override void OnStart()
	{
		Home = WorldPosition;
		Direction = 1;
	}

	protected override void OnFixedUpdate()
	{
		Timer += Time.Delta;
		if ( Timer >= Wait )
		{
			Timer = 0;
			// turn round at either end of the row
			if ( Stop + Direction >= Stops || Stop + Direction < 0 ) Direction = -Direction;
			Stop += Direction;
		}
		WorldPosition = Home + Vector3.Left * ( Stop * Stride );
	}
}
`,
  },
  {
    id: "mixed",
    label: "Mixed component",
    base: "MixedComponent",
    defaultName: "Pulse",
    about: "One class, two sides: the OnCpu* methods run on the CPU and move it, the [Draw] method runs on the GPU and shades it. [Cpu] fields cross over every tick.",
    text: `/// <summary>
/// Moves on the CPU, shaded on the GPU. The CPU side circles the object and writes how high it is;
/// the GPU side reads that and colours it: dark low down, bright at the top.
/// </summary>
[Title( "NAME" ), Category( "Playground" )]
public sealed class NAME : MixedComponent
{
	[Property, Range( 0, 200 )] public float Radius { get; set; } = 40;     // inches
	[Property, Range( 0.5f, 10 )] public float Period { get; set; } = 4;    // seconds per circle

	[Cpu] public Vector3 Home;
	[Cpu] public float Phase;
	[Cpu] public float Lift;         // 0..1: the CPU writes it, the GPU reads it

	// ---- CPU side: movement

	protected override void OnCpuStart() => Home = WorldPosition;

	protected override void OnCpuFixedUpdate()
	{
		Phase += Time.Delta / Period;
		float turn = Phase * 6.2831853f;
		Lift = 0.5f + 0.5f * MathF.Sin( turn );
		WorldPosition = Home + Vector3.Left * ( Radius * MathF.Cos( turn ) ) + Vector3.Up * ( Radius * Lift );
	}

	// ---- GPU side: shading

	[Draw]
	Color Shade( in Surface s )
	{
		var low = new Vector3( 0.05f, 0.10f, 0.30f );
		var high = new Vector3( 0.30f, 1.00f, 0.60f );
		var lit = Lighting.Standard( s with { Albedo = Vector3.Lerp( low, high, Lift ) } );
		return lit + new Color( high.x, high.y, high.z, 0 ) * ( Lift * Lift );
	}
}
`,
  },
];

export function fillTemplate(id, name) {
  const t = templates.find((x) => x.id === id);
  return t.text.replaceAll("NAME", name);
}
