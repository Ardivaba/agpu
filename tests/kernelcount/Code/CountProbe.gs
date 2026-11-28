// Count is changed by lifecycle methods and preceding kernels; no kernel mutates its own active Count.
public sealed class CountProbe : GpuComponent
{
	[Property] public int Initial { get; set; }
	[Property] public int Secondary { get; set; }
	[Property] public uint UnsignedInitial { get; set; }
	[State] public int Live;
	[Local] public int LocalLive;
	[State] public uint UnsignedLive;
	[State] public int Ticks;
	[State] public int Frames;
	[State] public int Starts;
	[State] public uint SignedHits;
	[State] public uint LocalHits;
	[State] public uint MutatedHits;
	[State] public uint UnsignedHits;
	[State] public uint SharedHits;
	[State] public uint FrameHits;
	[State] public uint SmallHits;
	[State] public uint SignedGroups;
	[State] public uint SharedGroups;
	[State] public uint FrameGroups;
	[State] public uint SmallGroups;
	[Shared( 64 )] public uint[] Scratch;
	protected override void OnStart() => Starts++;
	protected override void OnFixedUpdate() => Ticks++;
	protected override void OnUpdate()
	{
		Frames++;
		LocalLive = Frames % 2 == 1 ? Secondary : 0;
	}
	[Kernel( Threads = 1, Local = 64 )]
	void Bootstrap( uint id )
	{
		if ( id != 0u ) return;
		int phase = Ticks % 4;
		Live = phase == 0 ? 0 : phase == 1 ? Initial : phase == 2 ? -4 : Math.Min( Initial + 11, 257 );
		LocalLive = 0;
		UnsignedLive = UnsignedInitial;
	}
	[Kernel( Threads = 16384, Local = 64, Count = nameof( Live ) )]
	void Signed( uint id )
	{
		if ( id < Kernel.Count ) Atomic.Add( ref SignedHits, 1u );
		if ( id == 0u ) { LocalLive = Secondary; SignedGroups = Kernel.GroupCount; }
	}
	[Kernel( Threads = 16384, Local = 64, Count = nameof( LocalLive ) )]
	void Local( uint id )
	{
		if ( id < Kernel.Count ) Atomic.Add( ref LocalHits, 1u );
	}
	[Kernel( Threads = 1, Local = 64 )]
	void Change( uint id )
	{
		if ( id == 0u ) Live = Secondary;
	}
	[Kernel( Threads = 16384, Local = 64, Count = nameof( Live ) )]
	void Mutated( uint id )
	{
		if ( id < Kernel.Count ) Atomic.Add( ref MutatedHits, 1u );
	}
	[Kernel( Threads = 16384, Local = 64, Count = nameof( UnsignedLive ) )]
	void Unsigned( uint id )
	{
		if ( id < Kernel.Count ) Atomic.Add( ref UnsignedHits, 1u );
	}
	[Kernel( Threads = 16384, Local = 64, Count = nameof( UnsignedLive ) )]
	void Shared( uint id )
	{
		if ( id == 0u ) SharedGroups = Kernel.GroupCount;
		Scratch[Kernel.LocalIndex] = id < Kernel.Count ? 1u : 0u;
		Kernel.Barrier();
		if ( Kernel.LocalIndex == 0u )
		{
			uint sum = 0u;
			for ( int i = 0; i < 64; i++ ) sum += Scratch[i];
			Atomic.Add( ref SharedHits, sum );
		}
	}
	[Kernel( Threads = 128, Local = 64, Count = nameof( Live ) )]
	void Small( uint id )
	{
		if ( id == 0u ) SmallGroups = Kernel.GroupCount;
		if ( id < Kernel.Count ) Atomic.Add( ref SmallHits, 1u );
	}
	[Kernel( Threads = 16384, Local = 64, Stage = KernelStage.Frame, Count = nameof( LocalLive ) )]
	void Frame( uint id )
	{
		if ( id == 0u ) FrameGroups = Kernel.GroupCount;
		if ( id < Kernel.Count ) Atomic.Add( ref FrameHits, 1u );
	}
}
