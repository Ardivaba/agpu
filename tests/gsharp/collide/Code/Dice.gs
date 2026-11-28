// tests/gsharp/collide: Random, the deterministic integer hashes (checked against a JS lowbias32 in run.mjs)
public sealed class Dice : GpuComponent
{
	[State] public uint H1;
	[State] public uint H2;
	[State] public float F1;
	[State] public int I1;
	[State] public float Len;

	protected override void OnStart()
	{
		H1 = Random.Hash( 12345u );
		H2 = Random.Hash( 7u, 9u );
		F1 = Random.Float( 42 );
		I1 = Random.Int( 99u, -5, 5 );
		Len = Random.Direction( 3u ).Length;
	}
}
