using static Sandbox.Gpu.Glsl;

public sealed class PreparedProbe : GpuComponent
{
	[State] public int WorkCount = 2 * 1024 * 1024;
	[State] public int Samples;
	[State] public int Mismatches;
	[State] public int PreparedCount;
	[State] public int Failures;
	[State] public int SignChanges;
	[State] public int SignificantSignChanges;
	[State] public int MaxErrorNanometres;
	[State] public float FirstActual;
	[State] public float FirstExpected;
	[Local] int Ticks;
	protected override void OnFixedUpdate() { if ( Ticks++ > 0 ) WorkCount = 0; }

	[Kernel( Threads = 2 * 1024 * 1024, Local = 128, Count = nameof( WorkCount ) )]
	void Compare( uint id )
	{
		var trace = CaveShelter.PrepareTrace();
		var origin = trace.Count == 0 ? new Vector3( 18f, 10.2f, 31f ) : trace.Origin;
		var p = origin + new Vector3( -14f + 28f * (id % 128) / 127f,
			-2f + 12f * ((id / 128) % 128) / 127f, -18f + 36f * (id / 16384) / 63f );
		if ( id >= 1024 * 1024 && trace.Count != 0 )
		{
			uint i = id - 1024 * 1024;
			float z = -10.5f + 13.3f * (i % 512) / 511f;
			float y = 0.1f + 4.5f * ((i / 512) % 512) / 511f;
			float side = (i & 1) == 0 ? -1f : 1f;
			float band = ((int)(i % 9) - 4) * 0.00001f;
			var q = new Vector3( CaveShelter.WallX( side, y, z ) + band, y, z );
			if ( i % 3 == 1 ) { q.x = side * 2f; q.y = CaveShelter.LocalFloor( q.x, z ) + band; }
			if ( i % 3 == 2 ) { q.x = side * 2f; q.z = CaveShelter.BackZ( q.x, y ) + band; }
			var forward = trace.Forward;
			var xz = new Vector2( -forward.y, forward.x ) * (q.x * trace.Dimensions.x / 6.9f)
				+ forward * ((q.z + 3.5f) * trace.Dimensions.z / 6.9f + trace.Dimensions.w);
			p = origin + new Vector3( xz.x, q.y * trace.Dimensions.y / 4.05f, xz.y );
		}
		float actual = CaveShelter.TraceDistance( trace, p );
		float expected = CaveShelter.VoidDistance( p );
		float error = MathF.Abs( actual - expected );
		Atomic.Max( ref MaxErrorNanometres, (int)MathF.Ceiling( error * 1000000000f ) );
		if ( error > 0.00002f ) Atomic.Add( ref Failures, 1 );
		if ( (actual < 0f) != (expected < 0f) )
		{
			Atomic.Add( ref SignChanges, 1 );
			if ( MathF.Abs( expected ) > 0.00002f ) Atomic.Add( ref SignificantSignChanges, 1 );
		}
		if ( actual != expected )
		{
			if ( Atomic.Add( ref Mismatches, 1 ) == 0 ) { FirstActual = actual; FirstExpected = expected; }
		}
		if ( id == 0 ) { Samples += 2 * 1024 * 1024; PreparedCount = trace.Count; }
	}
}
