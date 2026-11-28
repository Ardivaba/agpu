// The three sides the blast logic can run on, from the one source Code/BlastSensor.gs:
//   variants/BlastSensor.gpu.gs     the file as it is (GpuComponent)
//   variants/BlastSensor.cpu.gs     the base class word changed to CpuComponent, nothing else
//   variants/BlastSensor.mixed.gs   a MixedComponent: the same blast maths on the CPU side ([Cpu] fields), and a GPU
//                                   side that reports the rigid body to it and shades the piece
//   node examples/demolition/tools/make-variants.mjs
// Copy one over Code/BlastSensor.gs to switch (the players hot-reload it); the web page's switch does the same.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export function variants(gpu) {
  const swap = (text, from, to) => { if (!text.includes(from)) throw new Error(`BlastSensor.gs no longer has: ${from}`); return text.split(from).join(to); };
  const cpu = swap(gpu, ': GpuComponent', ': CpuComponent');
  let mixed = swap(gpu, ': GpuComponent', ': MixedComponent');
  mixed = swap(mixed, '[State] public', '[Cpu] public');
  mixed = swap(mixed, 'protected override void OnStart()', 'protected override void OnCpuStart()');
  mixed = swap(mixed, 'protected override void OnFixedUpdate()', 'protected override void OnCpuFixedUpdate()');
  // the CPU side asks physics where the piece is: the GPU side reports the body, and the report arrives a frame or two late
  mixed = swap(mixed, 'var from = Home;                                                     // where the piece is taken to be',
    'var from = Reported != 0 ? BodyAt : Home;                            // where physics has the piece (reported by the GPU side)');
  mixed = swap(mixed, 'var turn = HomeTurn;                                                 // and how it is turned',
    'var turn = Reported != 0 ? BodyTurn : HomeTurn;                      // and how physics has turned it');
  mixed = swap(mixed, '\t\tImpulse = push;\n', `\t\tImpulse = push;

		// ---- what the CPU side makes of the body's state: the hardest stop it has had, and whether it has come to rest
		if ( Reported != 0 )
		{
			Impact = MathF.Max( Impact, SpeedWas - BodySpeed );
			SpeedWas = BodySpeed;
			float gone = ( BodyAt - Home ).Length * 0.0254f;
			Landed = gone > 1f && BodySpeed < 0.05f ? 1 : 0;
		}
`);
  const tail = `
	// ---- the GPU side. Physics runs on the GPU; this reports the piece's rigid body into fields the CPU side reads
	// (they reach it a frame or two late), and shades the piece by what the CPU side decided.
	[State] public Vector3 BodyAt;        // the body's position (inches)
	[State] public Rotation BodyTurn;     // and its rotation
	[State] public float BodySpeed;       // metres per second
	[State] public int Reported;          // 1 once the two above are real
	[Cpu] public float SpeedWas;
	[Cpu] public float Impact;            // the most speed it lost between two reports (m/s): how hard it landed
	[Cpu] public int Landed;              // 1: it is more than a metre from home and at rest

	protected override void OnFixedUpdate()
	{
		var body = Rigidbody;
		if ( !body.IsValid() ) return;
		BodyAt = body.Position;
		BodyTurn = body.Rotation;
		BodySpeed = body.Velocity.Length * 0.0254f;
		Reported = 1;
	}

	[Draw]
	Color Shade( in Surface s )
	{
		// scorched by the blast it took, glowing while it is being hit, dusty once it has landed hard
		float burnt = MathX.Clamp( Damage / MathF.Max( Strength, 0.01f ), 0f, 1f );
		float dust = MathX.Clamp( Impact / 12f, 0f, 1f ) * 0.5f;
		var albedo = Vector3.Lerp( s.Albedo, new Vector3( 0.06f, 0.05f, 0.05f ), burnt * 0.8f );
		albedo = Vector3.Lerp( albedo, new Vector3( 0.7f, 0.68f, 0.64f ), dust );
		var lit = Lighting.Standard( s with { Albedo = albedo } );
		return lit + new Color( 1f, 0.45f, 0.08f, 0 ) * ( Heat * 3f );
	}
}
`;
  const end = mixed.lastIndexOf('}');
  mixed = mixed.slice(0, end).replace(/\s+$/, '\n') + tail;
  mixed = swap(mixed, 'so\n/// the same source runs on the GPU (GpuComponent) or on the CPU (CpuComponent): change the base class word and nothing else.',
    'so\n/// it can run on the CPU. This is the MIXED build: the blast maths below runs on the CPU, and the GPU side at the end\n/// reports the rigid body to it (so the blast is worked out where physics has the piece) and shades the piece.');
  return { gpu, cpu, mixed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const v = variants(readFileSync(join(root, 'Code', 'BlastSensor.gs'), 'utf8').replace(/: (Cpu|Gpu)Component/, ': GpuComponent'));
  mkdirSync(join(root, 'variants'), { recursive: true });
  for (const [name, text] of Object.entries(v)) writeFileSync(join(root, 'variants', `BlastSensor.${name}.gs`), text);
  console.log('variants/BlastSensor.{gpu,cpu,mixed}.gs');
}
