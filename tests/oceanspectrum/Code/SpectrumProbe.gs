using static Sandbox.Gpu.Glsl;

// Compare every texel after both production and reference frame kernels, retaining maximum and RMS error over time.
[Order( 110 )]
public sealed class SpectrumProbe : GpuComponent
{
	[Buffer( 1024 )] public Vector4[] LargestSwell;
	[Buffer( 1024 )] public Vector4[] LargestChop;
	[Buffer( 1024 )] public Vector4[] SquaredSwell;
	[Buffer( 1024 )] public Vector4[] SquaredChop;
	[Buffer( 1024 )] public Vector4[] SignalSwell;
	[Buffer( 1024 )] public Vector4[] SignalChop;
	[State] public int ComparedFrames;
	[State] public float FinalSwellFoam;
	[State] public float FinalChopFoam;
	protected override void OnUpdate() => ComparedFrames++;
	[Kernel( Threads = 1024, Local = 64, Stage = KernelStage.Frame )]
	void Compare( uint id )
	{
		var ocean = Scene.First<Ocean>();
		var reference = Scene.First<OceanReference>();
		var largestSwell = Vector4.Zero;
		var largestChop = Vector4.Zero;
		var squaredSwell = Vector4.Zero;
		var squaredChop = Vector4.Zero;
		var signalSwell = Vector4.Zero;
		var signalChop = Vector4.Zero;
		for ( uint i = id; i < 512u * 512u; i += 1024u )
		{
			var cell = new Vector2Int( (int)(i % 512u), (int)(i / 512u) );
			Vector4 producedSwell = ocean.Swell.Load( cell ), producedChop = ocean.Chop.Load( cell );
			Vector4 a = producedSwell - (Vector4)reference.Swell.Load( cell );
			Vector4 b = producedChop - (Vector4)reference.Chop.Load( cell );
			largestSwell = max( largestSwell, abs( a ) );
			largestChop = max( largestChop, abs( b ) );
			squaredSwell += a * a;
			squaredChop += b * b;
			signalSwell = max( signalSwell, abs( producedSwell ) );
			signalChop = max( signalChop, abs( producedChop ) );
		}
		LargestSwell[id] = max( LargestSwell[id], largestSwell );
		LargestChop[id] = max( LargestChop[id], largestChop );
		SquaredSwell[id] += squaredSwell;
		SquaredChop[id] += squaredChop;
		SignalSwell[id] = max( SignalSwell[id], signalSwell );
		SignalChop[id] = max( SignalChop[id], signalChop );
		if ( id == 0u )
		{
			FinalSwellFoam = ocean.Swell.Load( new Vector2Int( 0, 0 ) ).a;
			FinalChopFoam = ocean.Chop.Load( new Vector2Int( 0, 0 ) ).a;
		}
	}
}
