/// <summary>static readonly tables (uint, float, Vector3) read by a CpuComponent: the same source works on the GPU.</summary>
public sealed class Tables : CpuComponent
{
	static readonly uint[] Primes = { 3, 5, 7, 11 };
	static readonly float[] Steps = { 0.5f, 1.25f, 2.0f };
	static readonly Vector3[] Points = { new Vector3( 1, 2, 3 ), new Vector3( 4, 5, 6 ) };

	[State] public uint PrimeSum;
	[State] public float StepSum;
	[State] public Vector3 PointSum;
	[State] public uint Picked;

	protected override void OnFixedUpdate()
	{
		uint p = 0; float s = 0; var v = Vector3.Zero;
		for ( int i = 0; i < 4; i++ ) p += Primes[i];
		for ( int i = 0; i < 3; i++ ) s += Steps[i];
		for ( int i = 0; i < 2; i++ ) v += Points[i];
		PrimeSum = p; StepSum = s; PointSum = v;
		Picked = Primes[Time.Tick % 4];
	}
}
