using static Sandbox.Gpu.Glsl;

// Independent pre-refactor fog composition. Atmosphere integration is tested separately; both paths receive AirIn.
public static class FogReference
{
	static Vector3 Marine( PlanetFrame frame, float baseRadius, Env e, Vector3 col, float t, Vector3 rd, Vector3 mainEye )
	{
		var ro = PlanetSpace.ToLocalIn( frame, mainEye );
		const float H = 70f;
		float d0 = mix( 0.0011f, 0.0065f, e.RainAmount );
		float y0 = MathF.Max( ro.y, -2f ), k = rd.y;
		float od = MathF.Abs( k ) < 1e-3f ? d0 * MathF.Exp( -y0 / H ) * t
			: d0 * H * (MathF.Exp( -y0 / H ) - MathF.Exp( -MathF.Max( y0 + k * t, -2f ) / H )) / k;
		var T = new Vector3( MathF.Exp( -od * 0.85f ), MathF.Exp( -od * 1.0f ), MathF.Exp( -od * 1.2f ) );
		float cs = dot( rd, PlanetSpace.DirectionToLocalAt( ro, PlanetSpace.CanonicalSunDirection, baseRadius ) );
		const float g = 0.55f;
		float phase = (1f - g * g) / MathF.Pow( 1f + g * g - 2f * g * cs, 1.5f );
		var rainHaze = mix( new Vector3( 0.5f, 0.53f, 0.56f ), new Vector3( 0.018f, 0.028f, 0.045f ), e.Night );
		var amb = mix( Light.SkyRadiance( e, new Vector3( rd.x, 0.03f, rd.z ).Normal, true,
			PlanetSpace.DirectionToLocalAt( ro, PlanetSpace.CanonicalSunDirection, baseRadius ) ), rainHaze, e.RainAmount ) * 0.9f;
		var haze = amb + Light.SunColor( e ) * phase * 0.06f * (1f - e.RainAmount);
		return col * T + haze * (1f - T);
	}
	public static Vector3 Fog( PlanetFrame frame, float baseRadius, Env e, Vector3 col, float t, Vector3 rd, Vector3 ro, Vector3 mainEye )
	{
		var camera = PlanetSpace.ToLocalIn( frame, ro );
		var localRay = PlanetSpace.DirectionToLocalIn( frame, camera, rd );
		float radius = frame.CurvatureRadius;
		if ( radius <= 0f ) return Marine( frame, baseRadius, e, col, t, localRay, mainEye );
		float orbit = MathF.Max( smoothstep( 60f, 220f, camera.y ), smoothstep( 450f, 900f, t ) );
		var marine = orbit < 1f ? Marine( frame, baseRadius, e, col, t, localRay, mainEye ) : col;
		if ( orbit > 0f )
		{
			float trans;
			var air = PlanetSky.AirIn( e, ro, rd, t, radius, baseRadius,
				PlanetSpace.FrameVector( frame, PlanetSpace.CanonicalSunDirection ), out trans );
			marine = orbit >= 1f ? col * trans + air : mix( marine, col * trans + air, orbit );
		}
		var sky = Scene.First<Sky>();
		if ( sky.IsValid() && camera.y > MathF.Min( 650f, baseRadius * 0.065f ) * 0.75f ) marine = sky.CloudOver( marine, rd, t );
		return marine;
	}
}

public sealed class FogProbe : GpuComponent
{
	[State] public uint Samples;
	[State] public uint FlatSamples;
	[State] public uint CurvedSamples;
	[State] public uint Invalid;
	[State] public uint ParityErrorBits;
	[State] public uint SplitOriginSignalBits;
	[State] public uint LiveRadiusSignalBits;
	[State] public uint ContinuitySamples;
	[State] public uint FoldJumpBits;
	[Local] public int Work;
	protected override void OnUpdate() { Work = 512; }
	[Kernel( Threads = 512, Local = 64, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Check( uint id )
	{
		var frame = new PlanetFrame();
		frame.PhysicalRadius = id % 3u == 0u ? 10f : id % 3u == 1u ? 1300f : 100000f;
		frame.OriginCenter = new Vector3( 17000f, -frame.PhysicalRadius, -22000f );
		float angle = id % 4u * 0.4f;
		frame.TangentRight = new Vector3( cos( angle ), -sin( angle ), 0f );
		frame.TangentUp = new Vector3( sin( angle ), cos( angle ), 0f );
		frame.TangentForward = new Vector3( 0f, 0f, 1f );
		bool flat = id % 2u == 0u;
		frame.CurvatureRadius = flat ? 0f : frame.PhysicalRadius;
		float baseRadius = frame.PhysicalRadius * (id % 5u == 0u ? 1.6f : 1f);
		float altitude = flat ? 4f : id % 4u == 1u ? 22f : 145f;
		var eye = new Vector3( 0f, altitude, 0f );
		var mainEye = new Vector3( 70f, altitude + 90f, -45f );
		var ray = new Vector3( sin( id * 0.31f ), (id % 7u - 3f) * 0.035f, cos( id * 0.31f ) ).Normal;
		float distance = 35f + id % 9u * 110f;
		var e = new Env();
		e.RainAmount = id % 3u * 0.5f; e.Night = id % 4u / 3f; e.Lightning = id % 5u * 0.1f;
		var color = new Vector3( 0.32f, 0.21f, 0.08f );
		var actual = Light.FogIn( frame, baseRadius, e, color, distance, ray, eye, mainEye );
		var expected = FogReference.Fog( frame, baseRadius, e, color, distance, ray, eye, mainEye );
		float error = (actual - expected).Length;
		if ( isnan( error ) || isinf( error ) ) Atomic.Add( ref Invalid, 1u );
		Atomic.Max( ref ParityErrorBits, floatBitsToUint( error ) );
		Atomic.Add( ref Samples, 1u );
		if ( flat ) Atomic.Add( ref FlatSamples, 1u ); else Atomic.Add( ref CurvedSamples, 1u );
		var wrongOrigin = Light.FogIn( frame, baseRadius, e, color, distance, ray, eye, eye );
		Atomic.Max( ref SplitOriginSignalBits, floatBitsToUint( (actual - wrongOrigin).Length ) );
		var wrongRadius = Light.FogIn( frame, frame.PhysicalRadius, e, color, distance, ray, eye, mainEye );
		Atomic.Max( ref LiveRadiusSignalBits, floatBitsToUint( (actual - wrongRadius).Length ) );
		// Same view on either side of the first nonzero bend: the atmosphere now has a finite plane limit.
		frame.PhysicalRadius = id % 2u == 0u ? 10f : 1300f;
		frame.OriginCenter = new Vector3( 0f, -frame.PhysicalRadius, 0f );
		frame.TangentRight = new Vector3( 1f, 0f, 0f ); frame.TangentUp = new Vector3( 0f, 1f, 0f );
		frame.CurvatureRadius = 0f;
		eye = new Vector3( 0f, id % 2u == 0u ? 1f : 160f, 0f ); mainEye = eye + new Vector3( 15f, -0.5f, -20f );
		var before = Light.FogIn( frame, frame.PhysicalRadius, e, color, distance, ray, eye, mainEye );
		frame.CurvatureRadius = frame.PhysicalRadius / 0.000001f;
		var after = Light.FogIn( frame, frame.PhysicalRadius, e, color, distance, ray, eye, mainEye );
		float jump = (after - before).Length;
		if ( isnan( jump ) || isinf( jump ) ) Atomic.Add( ref Invalid, 1u );
		Atomic.Max( ref FoldJumpBits, floatBitsToUint( jump ) );
		Atomic.Add( ref ContinuitySamples, 1u );
	}
}
