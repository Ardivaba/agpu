using static Sandbox.Gpu.Glsl;

/// <summary>Exercises the production optical functions at projection onset, the air shell and grazing rays.</summary>
public sealed class AtmosphereProbe : GpuComponent
{
	[Local] int Work = 16384;
	[Local] int Ticks;
	[State] public uint Samples;
	[State] public uint Invalid;
	[State] public uint OnsetErrorBits;
	[State] public uint HorizonErrorBits;
	[State] public uint ShellErrorBits;
	[State] public uint BodyErrorBits;
	[State] public uint BodySamples;
	[State] public uint BlendErrors;
	protected override void OnFixedUpdate() { if ( Ticks > 0 ) Work = 0; Ticks++; }
	static float RadiusAt( uint i ) => i == 0u ? 10f : i == 1u ? 100f : i == 2u ? 1300f : i == 3u ? 7000f
		: i == 4u ? 100000f : i == 5u ? 1000000f : i == 6u ? 6371000f : 100000000f;
	static float BendAt( uint i ) => i == 0u ? 0f : i == 1u ? 0.00001f : i == 2u ? 0.000010001f
		: i == 3u ? 0.0000101f : i == 4u ? 0.000011f : i == 5u ? 0.00002f : i == 6u ? 0.0001f
		: i == 7u ? 0.001f : i == 8u ? 0.01f : i == 9u ? 0.5f : 1f;
	static float RayY( uint i ) => i == 0u ? -1f : i == 1u ? -0.5f : i == 2u ? -0.01f
		: i == 3u ? -0.00000101f : i == 4u ? -0.000001f : i == 5u ? -0.00000099f : i == 6u ? 0f
		: i == 7u ? 0.00000099f : i == 8u ? 0.000001f : i == 9u ? 0.00000101f : i == 10u ? 0.01f : i == 11u ? 0.5f : 1f;
	static float Error( Vector3 a, float ta, Vector3 b, float tb ) => max( (a - b).Length, abs( ta - tb ) );
	[Kernel( Threads = 16384, Local = 128, Count = nameof( Work ) )]
	void Check( uint id )
	{
		float radius = RadiusAt( id % 8u ), top = min( 1700f, radius * 0.22f );
		uint altitudeCase = (id / 8u) % 8u;
		float altitude = altitudeCase == 0u ? 0f : altitudeCase == 1u ? top * 0.1f : altitudeCase == 2u ? top * 0.5f
			: altitudeCase == 3u ? top * 0.9f : altitudeCase == 4u ? top : altitudeCase == 5u ? top + 0.0001f
			: altitudeCase == 6u ? top * 2f : 161f;
		float bend = BendAt( (id / 64u) % 11u ), y = RayY( (id / 704u) % 13u );
		var ro = new Vector3( 0f, altitude, 0f );
		var rd = new Vector3( sqrt( max( 0f, 1f - y * y ) ), y, 0f );
		var sun = new Vector3( 0.7907f, 0.3796f, 0.4805f );
		var weather = new Env(); weather.RainAmount = (id % 3u) * 0.5f; weather.Night = ((id / 3u) % 3u) * 0.5f;
		float trans;
		var air = PlanetSky.AirIn( weather, ro, rd, 1000000f, bend > 0f ? radius / bend : 0f, radius, sun, out trans );
		if ( !(trans >= 0f && trans <= 1f) || !(air.x >= 0f && air.y >= 0f && air.z >= 0f && air.Length < 10f) ) Atomic.Add( ref Invalid, 1u );
		Atomic.Add( ref Samples, 1u );

		float flatTrans, firstTrans;
		var flat = PlanetSky.AirIn( weather, ro, rd, 1000000f, 0f, radius, sun, out flatTrans );
		var first = PlanetSky.AirIn( weather, ro, rd, 1000000f, radius / 0.000010001f, radius, sun, out firstTrans );
		Atomic.Max( ref OnsetErrorBits, floatBitsToUint( Error( flat, flatTrans, first, firstTrans ) ) );
		float beforeTrans, afterTrans;
		var before = PlanetSky.AirIn( weather, ro, new Vector3( 1f, -0.0000009999f, 0f ), 1000000f, 0f, radius, sun, out beforeTrans );
		var after = PlanetSky.AirIn( weather, ro, new Vector3( 1f, -0.0000010001f, 0f ), 1000000f, 0f, radius, sun, out afterTrans );
		Atomic.Max( ref HorizonErrorBits, floatBitsToUint( Error( before, beforeTrans, after, afterTrans ) ) );
		float epsilon = max( 0.0001f, top * 0.00001f );
		before = PlanetSky.AirIn( weather, new Vector3( 0f, top - epsilon, 0f ), new Vector3( 0.8f, 0.6f, 0f ), 1000000f, radius, radius, sun, out beforeTrans );
		after = PlanetSky.AirIn( weather, new Vector3( 0f, top + epsilon, 0f ), new Vector3( 0.8f, 0.6f, 0f ), 1000000f, radius, radius, sun, out afterTrans );
		Atomic.Max( ref ShellErrorBits, floatBitsToUint( Error( before, beforeTrans, after, afterTrans ) ) );

		if ( id < 1024u )
		{
			float a = (id / 8u) / 127f * min( 850f, top * 1.6f );
			float current = PlanetSky.SkyBlend( a, radius ), next = PlanetSky.SkyBlend( a + top * 0.0001f, radius );
			if ( !(current >= 0f && current <= 1f) || next + 0.000002f < current || PlanetSky.SkyBlend( 0f, radius ) != 0f ) Atomic.Add( ref BlendErrors, 1u );
		}
		if ( id < 64u ) foreach ( var body in Scene.All<PlanetBody>() )
		{
			var origin = body.Center + new Vector3( 0f, body.SafeRadius() + altitude, 0f );
			var relative = origin - body.Center - new Vector3( 0f, body.SafeRadius(), 0f );
			float ta, tb;
			var a = PlanetSky.BodyAir( weather, body, origin, rd, 1e30f, out ta );
			var b = PlanetSky.AirIn( weather, relative, rd, 1e30f, body.SafeRadius(), body.SafeRadius(), PlanetSpace.CanonicalSunDirection, out tb );
			Atomic.Max( ref BodyErrorBits, floatBitsToUint( Error( a, ta, b, tb ) ) );
			Atomic.Add( ref BodySamples, 1u );
		}
	}
}
