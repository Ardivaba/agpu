using static Sandbox.Gpu.Glsl;

// Independent pre-optimization reference from island-gs at af5927a82142a5ecda0513b5781b09f13aa7a536.
// Keep the wave setup inside the texel loop: this deliberately exercises the old numerical path.
[Order( 100 )]
public sealed class OceanReference : GpuComponent
{
	const int CN = 512;
	[Property, Filter( "linear" ), Wrap( "repeat" )] public Texture Swell { get; set; } = "image:reference-swell:512x512";
	[Property, Filter( "linear" ), Wrap( "repeat" )] public Texture Chop { get; set; } = "image:reference-chop:512x512";
	[Kernel( Threads = CN * CN, Local = 256, Stage = KernelStage.Frame )]
	void StepSwell( uint id )
	{
		var x = new Vector2Int( (int)(id % CN), (int)(id / CN) );
		Swell.Store( x, Cascade( x, Swell.Load( x ).a, 233f, 17f, 190f, 16f, 0.62f, 0.85f, 0.45f, 1.6f, 0.22f, 0.22f ) );
	}
	[Kernel( Threads = CN * CN, Local = 256, Stage = KernelStage.Frame )]
	void StepChop( uint id )
	{
		var x = new Vector2Int( (int)(id % CN), (int)(id / CN) );
		Chop.Store( x, Cascade( x, Chop.Load( x ).a, 37f, 53f, 14f, 0.5f, 0.55f, 0.9f, 0.55f, 1.25f, 0.18f, 0.6f ) );
	}
	static Vector4 Cascade( Vector2Int texel, float prevFoam, float L, float seed, float wlMax, float wlMin, float steep0, float Q,
		float calm, float storm, float foamAt, float foamDecay )
	{
		var e = Weather.Read();
		var x = new Vector2( texel.x, texel.y ) / CN * L;
		float t = e.Now;
		float wn = Math.Clamp( (e.WindStrength - 2f) / 13f, 0f, 1f );
		float amp = mix( calm, storm, wn );
		const float baseAng = -0.6435f;
		var D = Vector3.Zero;
		float jxx = 0f, jzz = 0f, jxz = 0f;
		const int NW = 32;
		for ( int i = 0; i < NW; i++ )
		{
			float h1 = Isl.Hash11( i * 1.618f + seed );
			float h2 = Isl.Hash11( i * 2.718f + seed * 3f );
			float h3 = Isl.Hash11( i * 0.577f + seed * 7f );
			float h4 = Isl.Hash11( i * 3.141f + seed * 11f );
			float frac = (i + h1) / NW;
			float wl = mix( wlMax, wlMin, MathF.Pow( frac, 0.55f ) );
			float ang = baseAng + (h2 - 0.5f) * mix( 1.4f, 2.6f, frac );
			var kv = 6.2831853f / L * round( new Vector2( MathF.Cos( ang ), MathF.Sin( ang ) ) * L / wl );
			float k = kv.Length;
			if ( k < 1e-5f ) continue;
			float omega = MathF.Sqrt( 9.81f * k );
			float steep = steep0 * amp * (0.55f + 0.9f * h3) / NW;
			float A = steep / k;
			float th = dot( kv, x ) - omega * t + h4 * 6.2831853f;
			float s = MathF.Sin( th ), c = MathF.Cos( th );
			var kh = kv / k;
			D.x += -kh.x * (Q * A * s);
			D.z += -kh.y * (Q * A * s);
			D.y += A * c;
			float qa = Q * A * k * c;
			jxx -= qa * kh.x * kh.x;
			jzz -= qa * kh.y * kh.y;
			jxz -= qa * kh.x * kh.y;
		}
		float J = (1f + jxx) * (1f + jzz) - jxz * jxz;
		float born = Math.Clamp( (foamAt - J) * 2.5f, 0f, 1f );
		float foam = MathF.Max( prevFoam * MathF.Exp( -Time.FrameDelta * foamDecay ), born );
		return new Vector4( D.x, D.y, D.z, foam );
	}
}
