/// <summary>Control flow, whole-number maths and ref / out through GPU#, on the CPU (what the native C++ backend takes: no arrays, no struct values).</summary>
public sealed class Logic : CpuComponent
{
	[Property] public int Seed { get; set; } = 12345;
	[State] public int Count;
	[State] public uint Hash;
	[State] public int Primes;
	[State] public int Collatz;
	[State] public int Mode;
	[State] public float Sum;
	[State] public Vector3 WalkAt;
	[State] public float WalkEnergy;
	[State] public int WalkSteps;
	[State] public int Shifts;
	[State] public uint Mixed;
	[State] public int Div;
	[State] public float Sorted0;
	[State] public float Sorted3;
	[State] public Vector2 MinMax;
	[State] public bool Flag;
	[State] public int Early;

	static uint Scramble( uint x )
	{
		x ^= x >> 16;
		x *= 0x7feb352du;
		x ^= x >> 15;
		x *= 0x846ca68bu;
		x ^= x >> 16;
		return x;
	}

	static bool IsPrime( int n )
	{
		if ( n < 2 ) return false;
		for ( int d = 2; d * d <= n; d++ )
			if ( n % d == 0 ) return false;
		return true;
	}

	static void Step( ref Vector3 at, ref float energy, ref int steps, Vector3 dir, out float spent )
	{
		spent = dir.Length * 0.1f;
		at += dir;
		energy -= spent;
		steps++;
	}

	static void Order( ref float a, ref float b )
	{
		if ( a > b ) { float tmp = a; a = b; b = tmp; }
	}

	static void MinMaxOf( float a, float b, out float lo, out float hi )
	{
		lo = MathF.Min( a, b );
		hi = MathF.Max( a, b );
	}

	int EarlyOut( int n )
	{
		int i = 0;
		for ( int guard = 0; guard < 100000; guard++ )
		{
			i++;
			if ( i * 3 > n ) break;
			if ( i % 2 == 0 ) continue;
			n -= 1;
		}
		return i;
	}

	protected override void OnFixedUpdate()
	{
		Count++;
		Hash = Scramble( Hash + (uint)Seed + (uint)Count );

		int primes = 0;
		for ( int i = 0; i < 40; i++ )
			if ( IsPrime( Count + i ) ) primes++;
		Primes = primes;

		int n = Count * 7 + 1, steps = 0;
		for ( ; n != 1 && steps < 500; steps++ )
			n = ( n % 2 == 0 ) ? n / 2 : n * 3 + 1;
		Collatz = steps;

		switch ( Count % 4 )
		{
			case 0: Mode += 1; break;
			case 1: Mode += 10; break;
			case 2: Mode -= 3; break;
			default: Mode *= -1; break;
		}

		float v0 = (float)( Hash & 255u ) / 255f, v1 = (float)( ( Hash >> 8 ) & 255u ) / 255f;
		float v2 = (float)( ( Hash >> 16 ) & 255u ) / 255f, v3 = (float)( ( Hash >> 24 ) & 255u ) / 255f;
		// a sorting network through ref arguments
		Order( ref v0, ref v1 ); Order( ref v2, ref v3 ); Order( ref v0, ref v2 ); Order( ref v1, ref v3 ); Order( ref v1, ref v2 );
		Sorted0 = v0;
		Sorted3 = v3;
		Sum += v0 * v0 + v1 * v1 + v2 * v2 + v3 * v3;

		Vector3 at = WalkAt;
		float energy = WalkEnergy + 1f;
		int walked = WalkSteps;
		Step( ref at, ref energy, ref walked, new Vector3( v0, -v1, v2 * 0.5f ), out float spent );
		Step( ref at, ref energy, ref walked, new Vector3( -0.3f, 0.2f, spent ), out spent );
		WalkAt = at;
		WalkEnergy = energy - spent;
		WalkSteps = walked;

		int s = Count - 50;
		Shifts = ( s << 3 ) ^ ( s >> 2 ) ^ ( ~s & 0xff ) | ( Count % 3 );
		Mixed = ( Hash << 5 ) + ( Hash >> 27 ) + (uint)( -s );
		Div = s / 7 + s % 7 + ( -s ) / 3 + (int)( Sum * 10f ) + (int)( -2.7f ) + Math.Abs( s );

		MinMaxOf( v1 * 3f, Sum % 2f, out float lo, out float hi );
		MinMax = new Vector2( lo, hi );
		Flag = ( Hash & 1u ) == 1u && !( primes > 12 ) || Count % 5 == 0;
		Early = EarlyOut( Count );
	}
}
