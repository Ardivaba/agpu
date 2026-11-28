/// <summary>
/// GPU# compute kernels: [Kernel] methods over [Buffer] arrays, a Count field, atomics, workgroup memory ([Shared]) with
/// barriers (a three-kernel prefix scan), and reads of other components' array elements.
/// </summary>
public sealed class Filler : GpuComponent
{
	public const int N = 4096;
	[Buffer( N )] public uint[] Squares;
	[Buffer( N )] public float[] Partial;
	[Buffer( 64 )] public Vector3[] Points;
	[State] public int Live = 1000;
	[State] public uint Hits;
	[State] public uint Ticks;
	[State] public uint HitsPerTick;
	[State, Size( 8 )] public float[] Small;

	protected override void OnFixedUpdate()
	{
		// kernels of the Tick stage run after every OnFixedUpdate: Hits counts the last tick's threads
		if ( Ticks > 0 ) HitsPerTick = Hits / Ticks;
		Ticks++;
		for ( int i = 0; i < 8; i++ ) Small[i] = i * 1.5f;
	}

	[Kernel( Threads = N )]
	void Fill( uint id )
	{
		Squares[id] = id * id;
		Atomic.Add( ref Hits, 1u );
		if ( id < (uint)Points.Length ) Points[id] = new Vector3( id, 2 * id, WorldPosition.z );
	}

	/// <summary>Only the first Live threads run (workgroups past it return at once, and so do the threads past it).</summary>
	[Kernel( Threads = N, Count = nameof( Live ) )]
	void Mark( uint id )
	{
		Partial[id] = 1 + Squares[id] * 0;   // reads what Fill wrote (the kernels of a type run in order)
	}
}

/// <summary>An inclusive prefix sum of N values in three kernels: blocks of 256 in workgroup memory, the block sums, the offsets.</summary>
public sealed class Scanner : GpuComponent
{
	public const int N = 4096;
	public const int Block = 256;
	[Buffer( N )] public uint[] Values;
	[Buffer( N )] public uint[] Prefix;
	[Buffer( N / Block )] public uint[] Sums;
	[Shared( Block )] uint[] Tmp;

	static uint ValueAt( uint i ) => (i * 7u + 3u) % 11u;

	[Kernel( Threads = N, Local = Block )]
	void ScanBlocks( uint id )
	{
		uint li = Kernel.LocalIndex;
		Values[id] = ValueAt( id );
		Tmp[li] = Values[id];
		Kernel.Barrier();
		// Hillis-Steele: log2(256) rounds, a barrier between the read and the write of each
		for ( uint step = 1; step < (uint)Block; step *= 2 )
		{
			uint add = li >= step ? Tmp[li - step] : 0u;
			Kernel.Barrier();
			Tmp[li] += add;
			Kernel.Barrier();
		}
		Prefix[id] = Tmp[li];
		if ( li == (uint)Block - 1 ) Sums[Kernel.GroupIndex] = Tmp[li];
	}

	[Kernel( Threads = N / Block, Local = N / Block )]
	void ScanSums( uint id )
	{
		Tmp[id] = Sums[id];
		Kernel.Barrier();
		if ( id == 0 )
		{
			uint run = 0;
			for ( int k = 0; k < N / Block; k++ ) { uint v = Tmp[k]; Tmp[k] = run; run += v; }   // exclusive
		}
		Kernel.Barrier();
		Sums[id] = Tmp[id];
	}

	[Kernel( Threads = N, Local = Block )]
	void AddOffsets( uint id )
	{
		Prefix[id] += Sums[Kernel.GroupIndex];
	}
}

/// <summary>Reads elements of other components' arrays ([Buffer] and plain array fields).</summary>
public sealed class Reader : GpuComponent
{
	[Property] public Scanner Scan { get; set; }
	[Property] public Filler Fill { get; set; }
	[State] public uint Last;
	[State] public uint Square10;
	[State] public float Small3;
	[State] public float PointY5;
	[State] public int Length;

	protected override void OnFixedUpdate()
	{
		Last = Scan.Prefix[Scanner.N - 1];
		Square10 = Fill.Squares[10];
		Small3 = Fill.Small[3];
		PointY5 = Fill.Points[5].y;
		Length = Fill.Squares.Length;
	}
}

/// <summary>OnPhysicsBody: one thread per dynamic body each substep; bodies in the box (s&amp;box y &gt; 0) are lifted.</summary>
public sealed class Pusher : GpuComponent
{
	[Property] public float Lift { get; set; } = 2;
	[State] public uint Visits;
	[State] public uint LastVisits;

	protected override void OnFixedUpdate()
	{
		LastVisits = Visits;
		Visits = 0;
	}

	protected override bool PhysicsBodyBounds( out Vector3 mins, out Vector3 maxs )
	{
		mins = new Vector3( -100000, 0, -100000 );
		maxs = new Vector3( 100000, 100000, 100000 );
		return Lift > 0;
	}

	protected override void OnPhysicsBody( StepBody body )
	{
		body.AddForce( Vector3.Up * 386.22f * Lift * body.Mass );
		Atomic.Add( ref Visits, 1u );
	}
}

/// <summary>Where a ball is (the test reads it).</summary>
public sealed class Probe : GpuComponent
{
	[State] public Vector3 At;
	protected override void OnFixedUpdate() => At = WorldPosition;
}
