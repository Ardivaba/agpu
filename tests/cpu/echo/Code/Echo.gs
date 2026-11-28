/// <summary>Both directions of a MixedComponent: the GPU counts, the CPU reads the count (late) and writes it back, the GPU reads that (fresh).</summary>
public sealed class Echo : MixedComponent
{
	[State] public float GpuTicks;   // the GPU's: the CPU sees it a few frames late
	[State] public float GpuSaw;     // the GPU's copy of what the CPU wrote
	[Cpu] public float Seen;         // the CPU's: the GPU sees it the same tick

	protected override void OnFixedUpdate()
	{
		GpuTicks += 1;
		GpuSaw = Seen;
	}

	protected override void OnCpuFixedUpdate() => Seen = GpuTicks;
}
