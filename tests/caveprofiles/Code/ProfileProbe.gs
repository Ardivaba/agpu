using static Sandbox.Gpu.Glsl;

[Order( 50 )]
public sealed class ProfileProbe : GpuComponent
{
	[State] public int WorkCount;
	[State] public int Samples;
	[State] public int Failures;
	[State] public int OutsideMismatches;
	[State] public int MaxErrorNanometres;
	[State] public int MaxNormalMicrodegrees;
	[State] public int NormalSamples;
	[State] public int SignificantSignChanges;
	[State] public float BeforeBakeError;
	[State] public bool BeforeBakeReady;
	[State, Size( 128 )] public int[] ErrorHistogram;
	[State, Size( 128 )] public int[] NormalHistogram;
	[Local] int Ticks;
	protected override void OnFixedUpdate()
	{
		WorkCount = Ticks == 0 ? 2 * 1024 * 1024 : 0;
		if ( Ticks == 0 )
		{
			var cave = Scene.First<CaveShelter>();
			BeforeBakeReady = cave.IsValid() && cave.ProfileReady;
			var p = new Vector3( 1f, 1f, 0f );
			BeforeBakeError = MathF.Abs( CaveShelter.AuditCached( p ) - CaveShelter.AuditAnalytic( p ) );
		}
		Ticks++;
	}
	Vector3 NormalAt( Vector3 p, bool cached )
	{
		const float e = 0.025f;
		var x = new Vector3( e, 0f, 0f ); var y = new Vector3( 0f, e, 0f ); var z = new Vector3( 0f, 0f, e );
		return cached ? new Vector3( CaveShelter.AuditCached( p + x ) - CaveShelter.AuditCached( p - x ),
			CaveShelter.AuditCached( p + y ) - CaveShelter.AuditCached( p - y ), CaveShelter.AuditCached( p + z ) - CaveShelter.AuditCached( p - z ) )
			: new Vector3( CaveShelter.AuditAnalytic( p + x ) - CaveShelter.AuditAnalytic( p - x ),
			CaveShelter.AuditAnalytic( p + y ) - CaveShelter.AuditAnalytic( p - y ), CaveShelter.AuditAnalytic( p + z ) - CaveShelter.AuditAnalytic( p - z ) );
	}
	[Kernel( Threads = 2 * 1024 * 1024, Local = 128, Stage = KernelStage.Frame, Count = nameof( WorkCount ) )]
	void Compare( uint id )
	{
		uint i = id % (1024 * 1024);
		var p = new Vector3( -6f + 12f * (i % 128) / 127f, -0.5f + 6f * ((i / 128) % 128) / 127f, -16f + 22f * (i / 16384) / 63f );
		bool boundary = id >= 1024 * 1024;
		if ( boundary )
		{
			float z = -10.5f + 13.3f * (i % 512) / 511f;
			float y = 0.1f + 4.5f * ((i / 512) % 512) / 511f;
			float side = (i & 1) == 0 ? -1f : 1f;
			float band = ((int)(i % 9) - 4) * 0.00001f;
			p = new Vector3( CaveShelter.WallX( side, y, z ) + band, y, z );
			if ( i % 3 == 1 ) { p.x = side * 2f; p.y = CaveShelter.LocalFloor( p.x, z ) + band; }
			if ( i % 3 == 2 ) { p.x = side * 2f; p.z = CaveShelter.BackZ( p.x, y ) + band; }
		}
		bool outside = !boundary && i % 64 == 0;
		if ( outside ) p.x += 20f;
		float actual = CaveShelter.AuditCached( p ), expected = CaveShelter.AuditAnalytic( p );
		float error = MathF.Abs( actual - expected );
		Atomic.Max( ref MaxErrorNanometres, (int)MathF.Ceiling( error * 1000000000f ) );
		Atomic.Add( ref ErrorHistogram[Math.Clamp( (int)(error * 100000f), 0, 127 )], 1 );
		if ( !(error <= 0.001f) ) Atomic.Add( ref Failures, 1 );
		if ( outside && actual != expected ) Atomic.Add( ref OutsideMismatches, 1 );
		if ( (actual < 0f) != (expected < 0f) && MathF.Abs( expected ) > 0.001f ) Atomic.Add( ref SignificantSignChanges, 1 );
		if ( boundary && i % 4 == 0 && MathF.Abs( expected ) < 0.002f )
		{
			var a = NormalAt( p, true ); var b = NormalAt( p, false );
			if ( a.Length > 1e-6f && b.Length > 1e-6f )
			{
				a = a.Normal; b = b.Normal;
				float angle = MathF.Atan2( cross( a, b ).Length, dot( a, b ) ) * 57.2957795f;
				Atomic.Max( ref MaxNormalMicrodegrees, (int)MathF.Ceiling( angle * 1000000f ) );
				Atomic.Add( ref NormalHistogram[Math.Clamp( (int)(angle * 100f), 0, 127 )], 1 );
				Atomic.Add( ref NormalSamples, 1 );
				if ( !(angle <= 1f) ) Atomic.Add( ref Failures, 1 );
			}
		}
		if ( id == 0 ) Samples += 2 * 1024 * 1024;
	}
}
