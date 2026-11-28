using static Sandbox.Gpu.Glsl;

// Identically seed nonzero foam in all four named images before the first cascade frame.
// This exercises persistent foam decay even when the chosen waves never cross the fold threshold.
[Order( -10 )]
public sealed class SpectrumSeed : GpuComponent
{
	[Property] public Texture OceanSwell { get; set; } = "image:swell:512x512";
	[Property] public Texture OceanChop { get; set; } = "image:chop:512x512";
	[Property] public Texture ReferenceSwell { get; set; } = "image:reference-swell:512x512";
	[Property] public Texture ReferenceChop { get; set; } = "image:reference-chop:512x512";
	[State] public bool Seeded;
	[State] public int SeedCount;
	protected override void OnUpdate()
	{
		SeedCount = Seeded ? 0 : 512 * 512;
		Seeded = true;
	}
	[Kernel( Threads = 512 * 512, Local = 256, Stage = KernelStage.Frame, Count = nameof( SeedCount ) )]
	void Seed( uint id )
	{
		var cell = new Vector2Int( (int)(id % 512u), (int)(id / 512u) );
		var value = new Vector4( 0f, 0f, 0f, 0.15f + 0.75f * (id % 71u) / 70f );
		OceanSwell.Store( cell, value ); OceanChop.Store( cell, value );
		ReferenceSwell.Store( cell, value ); ReferenceChop.Store( cell, value );
	}
}
