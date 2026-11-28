/// <summary>
/// Looks for primes in its own block of numbers by trial division, a little more every frame: the work per frame
/// climbs for RampSeconds until it fills the frame. Change the base class to CpuComponent and the same code runs on
/// the CPU, one instance after another, instead of on the GPU, all instances at once.
/// </summary>
[Title( "Prime Finder" ), Category( "Playground" )]
public sealed class PrimeFinder : GpuComponent
{
	[Property] public int Block { get; set; } = 0;                                      // which block of numbers is mine
	[Property, Range( 5, 300 )] public float RampSeconds { get; set; } = 60;            // from idle to full load
	[Property, Range( 1, 20000 )] public float MaxTestsPerFrame { get; set; } = 1000;   // per instance, whatever happens
	[Property, Range( 0.02f, 0.2f )] public float SlowFrame { get; set; } = 0.05f;      // seconds: back off above this

	[State] public int Tested;        // numbers tested
	[State] public int Primes;        // primes among them
	[State] public int Largest;       // the largest one found
	[State] public float Load;        // 0..1: where the ramp is
	[State] public float Work;        // numbers to test this frame
	[State] public float Full;        // the Work that fills a frame on this machine (0: still measuring)
	[State] public float Idle;        // seconds a frame takes without load
	[State] public float Frame;       // seconds a frame takes now
	[State] public float Elapsed;
	[State] public float Glow;        // 1 when a prime was just found, fading
	[State] public Vector3 Home;

	const int First = 1000001;       // block b is the 1000 odd numbers from First + 2000 * b
	const int PerBlock = 1000;

	protected override void OnStart() => Home = WorldPosition;

	protected override void OnUpdate()
	{
		float dt = Time.Delta;
		Elapsed += dt;
		Frame = Frame > 0f ? Frame * 0.8f + dt * 0.2f : dt;       // smoothed: one hiccup is not a slow machine
		if ( Full <= 0f && Elapsed < 1f )
		{
			// 1. the first second: what does a frame take with nothing to do?
			Idle = MathF.Min( Idle > 0f ? MathF.Min( Idle, dt ) : dt, 0.034f );
			Work = 1f;
		}
		else if ( Full <= 0f )
		{
			// 2. a quick measurement: more work each frame until frames take twice as long
			// (what is measured is a few frames old: start from less, the end of the ramp finds the rest)
			if ( Frame > Idle * 2f + 0.004f || Work >= MaxTestsPerFrame ) { Full = MathF.Max( Work * 0.4f, 1f ); Elapsed = 0f; }
			else Work = Work * 1.15f + 1f;
		}
		else
		{
			// 3. the ramp: from nothing to that much over RampSeconds. Frames too slow: less. Room left at the end: more.
			Load = MathF.Min( Elapsed / RampSeconds, 1f );
			if ( Frame > SlowFrame ) Full = MathF.Max( Full * 0.97f, 1f );
			else if ( Load >= 1f && Frame < SlowFrame * 0.8f ) Full *= 1.02f;
			Work = MathF.Max( Load * Full, 1f );
		}
		Work = MathF.Min( Work, MaxTestsPerFrame );

		// the work: is n a prime? try every odd divisor up to its square root
		int count = (int)Work;
		int at = Tested % PerBlock;
		Glow = MathF.Max( Glow - dt * 3f, 0f );
		for ( int i = 0; i < count; i++ )
		{
			int n = First + 2 * ( Block * PerBlock + at );
			bool prime = true;
			for ( int d = 3; d * d <= n && prime; d += 2 )
			{
				if ( n % d == 0 ) prime = false;
			}
			if ( prime )
			{
				Primes++;
				Glow = 1f;
				if ( n > Largest ) Largest = n;
			}
			at = ( at + 1 ) % PerBlock;
		}
		Tested += count;

		// show it: the box rises with the load and hops when it finds a prime
		WorldPosition = Home + Vector3.Up * ( 40f * Load + 8f * Glow );
	}
}
