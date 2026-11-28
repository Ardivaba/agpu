using static Sandbox.Gpu.Glsl;

/// <summary>Checks the production skip against the production inverse projection on the GPU.</summary>
public sealed class ProtectedCapProbe : GpuComponent
{
	[Local] int Work = 65536;
	[Local] int Ticks;
	[State] public uint Rays;
	[State] public uint SkippedRays;
	[State] public uint Points;
	[State] public uint Invalid;
	[State] public uint MaximumChartBits;
	protected override void OnFixedUpdate()
	{
		if ( Ticks > 0 ) Work = 0;
		Ticks++;
	}
	static float RandomValue( uint id ) => (Random.Hash( id ) >> 8) * (1f / 16777216f);
	static Vector3 RandomDirection( uint id )
	{
		float y = RandomValue( id ) * 2f - 1f;
		float angle = RandomValue( id + 731u ) * 6.2831853f;
		float width = sqrt( max( 1f - y * y, 0f ) );
		return new Vector3( cos( angle ) * width, y, sin( angle ) * width );
	}
	static float RadiusAt( int i ) => i == 0 ? 10f : i == 1 ? 39.99f : i == 2 ? 40f : i == 3 ? 100f
		: i == 4 ? 450f / 3.14159265f - 0.001f : i == 5 ? 450f / 3.14159265f : i == 6 ? 450f / 3.14159265f + 0.001f
		: i == 7 ? 300f : i == 8 ? 1300f : i == 9 ? 7000f : i == 10 ? 100000f : i == 11 ? 6371000f : 100000000f;
	static float BendAt( int i ) => i == 0 ? 0f : i == 1 ? 1e-8f : i == 2 ? 1e-5f : i == 3 ? 0.001f
		: i == 4 ? 0.05f : i == 5 ? 0.25f : i == 6 ? 0.5f : i == 7 ? 0.999f : 1f;
	[Kernel( Threads = 65536, Local = 128, Count = nameof( Work ) )]
	void Compare( uint id )
	{
		float radius = RadiusAt( (int)(id % 13u) );
		float bend = BendAt( (int)((id / 13u) % 9u) );
		int site = (int)((id / 117u) % 8u), centreCase = (int)((id / 936u) % 4u);
		float beta = site < 6 ? min( 3.14159265f, (450f / radius) * site * 0.21f )
			: site == 6 ? 3.14159265f : RandomValue( id + 97u ) * 3.14159265f;
		float longitude = RandomValue( id + 17u ) * 6.2831853f, roll = RandomValue( id + 23u ) * 6.2831853f;
		var up = new Vector3( sin( beta ) * cos( longitude ), cos( beta ), sin( beta ) * sin( longitude ) );
		var right = cross( up, abs( up.z ) < 0.9f ? new Vector3( 0f, 0f, 1f ) : new Vector3( 1f, 0f, 0f ) ).Normal;
		var forward = cross( right, up ).Normal;
		right = right * cos( roll ) + forward * sin( roll );
		forward = cross( right, up ).Normal;
		var frame = new PlanetFrame();
		frame.PhysicalRadius = radius;
		frame.CurvatureRadius = bend > 0f ? radius / bend : 0f;
		frame.TangentRight = right; frame.TangentUp = up; frame.TangentForward = forward;
		frame.OriginCenter = RandomDirection( id + 59u ) * (centreCase == 0 ? 0f : centreCase == 1 ? 10000f : centreCase == 2 ? 1000000f : 1000000000f);
		var origin = RandomDirection( id + 113u ) * (RandomValue( id + 127u ) * min( 150f, radius * 0.25f ));
		var ray = RandomDirection( id + 151u );
		float first = RandomValue( id + 173u ) * 10f, last = first + 1500f * RandomValue( id + 197u );
		float end = PlanetTerrain.ProtectedExit( frame, origin, ray, first, last );
		Atomic.Add( ref Rays, 1u );
		if ( end <= first ) return;
		Atomic.Add( ref SkippedRays, 1u );
		for ( int sample = 0; sample <= 8; sample++ )
		{
			var point = origin + ray * (first + (end - first) * (sample / 8f));
			var chart = PlanetSpace.ToLocalIn( frame, point );
			float distance = new Vector2( chart.x, chart.z ).Length;
			if ( distance != distance || distance >= 450f ) Atomic.Add( ref Invalid, 1u );
			Atomic.Max( ref MaximumChartBits, floatBitsToUint( distance ) );
			Atomic.Add( ref Points, 1u );
		}
	}
}
