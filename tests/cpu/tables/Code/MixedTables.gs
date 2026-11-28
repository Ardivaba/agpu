/// <summary>The same tables in both halves of a MixedComponent: the GPU side and the CPU side read them.</summary>
public sealed class MixedTables : MixedComponent
{
	static readonly uint[] Primes = { 3, 5, 7, 11 };
	static readonly float[] Steps = { 0.5f, 1.25f, 2.0f };
	static readonly Vector3[] Points = { new Vector3( 1, 2, 3 ), new Vector3( 4, 5, 6 ) };

	[State] public uint GpuPrimeSum;
	[Cpu] public uint CpuPrimeSum;
	[Cpu] public float CpuStepSum;
	[Cpu] public Vector3 CpuPointSum;

	protected override void OnFixedUpdate()
	{
		uint p = 0;
		for ( int i = 0; i < 4; i++ ) p += Primes[i];
		GpuPrimeSum = p;
	}

	protected override void OnCpuFixedUpdate()
	{
		uint p = 0; float s = 0; var v = Vector3.Zero;
		for ( int i = 0; i < 4; i++ ) p += Primes[i];
		for ( int i = 0; i < 3; i++ ) s += Steps[i];
		for ( int i = 0; i < 2; i++ ) v += Points[i];
		CpuPrimeSum = p; CpuStepSum = s; CpuPointSum = v;
	}
}
