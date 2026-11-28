using static Sandbox.Gpu.Glsl;

// Inspect the actual published field, not pixels or a JavaScript reproduction of the simulation.
[Order( 100 )]
public sealed class TideProbe : GpuComponent
{
	const float Units = 4096f;
	[State] public uint FastSum;
	[State] public uint MemorySum;
	[State] public uint WeightedX;
	[State] public uint WeightedZ;
	[State] public uint InvalidCells;
	[State] public uint LandLeakUnits;
	[State] public int InvalidFrames;
	[State] public int LandLeakFrames;
	[State] public int Recorded;
	[State, Size( 600 )] public Vector4[] History;
	[State, Size( 600 )] public Vector4[] Diagnostics;

	protected override void OnUpdate()
	{
		FastSum = 0u; MemorySum = 0u; WeightedX = 0u; WeightedZ = 0u;
		InvalidCells = 0u; LandLeakUnits = 0u;
	}

	[Kernel( Threads = BioTide.N * BioTide.N, Local = 256, Stage = KernelStage.Frame )]
	void SampleField( uint id )
	{
		uint x = id % BioTide.N, z = id / BioTide.N;
		var p = (new Vector2( x + 0.5f, z + 0.5f ) / BioTide.N - 0.5f) * BioTide.Span;
		var tide = Scene.First<BioTide>();
		var f = tide.FieldAt( p );
		// Comparisons also reject NaN; the generous upper bound catches infinity and runaway feedback.
		bool finite = f.x >= -1e-6f && f.x < 100f && f.y >= -1e-6f && f.y < 100f
			&& f.z >= -1e-6f && f.z < 2f && f.w > -1000f && f.w < 1000f;
		if ( !finite ) { Atomic.Add( ref InvalidCells, 1u ); return; }
		uint r = (uint)MathF.Round( MathF.Max( f.x, 0f ) * Units );
		uint g = (uint)MathF.Round( MathF.Max( f.y, 0f ) * Units );
		if ( r > 0u ) Atomic.Add( ref FastSum, r );
		if ( g > 0u )
		{
			Atomic.Add( ref MemorySum, g );
			Atomic.Add( ref WeightedX, g * x );
			Atomic.Add( ref WeightedZ, g * z );
		}
		if ( f.w > 0.75f && r + g > 0u ) Atomic.Add( ref LandLeakUnits, r + g );
	}

	// Declaration order gives this reduction a barrier after SampleField.
	[Kernel( Threads = 1, Local = 1, Stage = KernelStage.Frame )]
	void Record( uint id )
	{
		if ( InvalidCells > 0u ) InvalidFrames++;
		if ( LandLeakUnits > 0u ) LandLeakFrames++;
		if ( Time.Frame >= 600 ) return;
		var centre = MemorySum > 0u ? (new Vector2( WeightedX, WeightedZ ) / (float)MemorySum + 0.5f) * BioTide.Cell - BioTide.Span * 0.5f : Vector2.Zero;
		var tide = Scene.First<BioTide>();
		var current = tide.Current( centre );
		History[Time.Frame] = new Vector4( FastSum / Units, MemorySum / Units, centre.x, centre.y );
		Diagnostics[Time.Frame] = new Vector4( tide.WakeStrength, current.x, current.y, tide.Steps );
		Recorded = Time.Frame + 1;
	}
}
