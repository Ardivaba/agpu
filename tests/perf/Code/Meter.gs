/// <summary>Asks for what a frame costs (Perf), and writes down what it is told: off, then with the parts, then the frames only.</summary>
[Title( "Meter" )]
public sealed class Meter : GpuComponent
{
	[Local] public int Frames, OffFrames, OffCount, Seen, Count, All, Serials, Marked, LateMarked, LateCount, NameLength, RestLength, Work;
	[Local] public float Total, Sum, WorstSplit, MarkedMs, PlainMs, Before;
	[Local, Size( 14 )] public float[] Ms, Most;
	[Local, Size( 64 )] public float[] Whole, Gpu, Cpu, Wait, ByPart;
	[Local] public int Busy;

	/// <summary>Something for the card to do that has a name of its own.</summary>
	[Kernel( Threads = 4096 )]
	void Works( uint id ) { uint h = id; for ( int i = 0; i < 400; i++ ) h = h * 1664525u + 1013904223u; if ( h == 7u ) Atomic.Add( ref Busy, 1 ); }

	protected override void OnUpdate()
	{
		Frames++;
		int what = Frames < 40 ? 0 : Frames < 2000 ? 2 : 1;      // (2000: the list is made anew every half second, and without a window a frame takes under two milliseconds. The very first one is of a single frame)
		 Perf.Watch( what );
		if ( Frames == 39 ) { OffFrames = Perf.Frames; OffCount = Perf.Count; }
		if ( Frames == 1999 )
		{
			Seen = Perf.Frames; Count = Perf.Count; All = Perf.All; Total = Perf.Total; NameLength = Perf.Name( 0 ).Length; RestLength = Perf.Name( 13 ).Length;
			for ( int i = 0; i < Count; i++ ) { Ms[i] = Perf.Ms( i ); Most[i] = Perf.Most( i ); Sum += Perf.Ms( i ); }
			int marked = 0, plain = 0;
			for ( int i = 0; i < 64; i++ )
			{
				Whole[i] = Perf.Frame( i, 0 ); Gpu[i] = Perf.Frame( i, 1 ); Cpu[i] = Perf.Frame( i, 2 ); Wait[i] = Perf.Frame( i, 3 );
				WorstSplit = MathF.Max( WorstSplit, MathF.Abs( Whole[i] - Cpu[i] - Wait[i] ) );
				ByPart[i] = Perf.Frame( i, 4 );
				if ( ByPart[i] > 0.5f ) { marked++; MarkedMs += Gpu[i]; } else { plain++; PlainMs += Gpu[i]; }
			}
			Marked = marked; MarkedMs /= MathF.Max( 1f, marked ); PlainMs /= MathF.Max( 1f, plain );
		}
		if ( Frames == 2199 ) { LateCount = Perf.Count; for ( int i = 0; i < 64; i++ ) if ( Perf.Frame( i, 4 ) > 0.5f ) LateMarked++; }
		Ui.Begin();
		if ( Perf.Count > 0 ) Ui.Text( new Rect( 4f, 4f, 300f, 20f ), Perf.Name( 0 ) );
		Ui.End();
	}
}
