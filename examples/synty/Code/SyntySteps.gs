using static Sandbox.Gpu.Glsl;

/// <summary>
/// Footsteps: the walker's, those of whoever walks about (SyntyStroll) and of the story's people on the run (SyntyNav).
/// A step sounds each time somebody has covered a stride on their feet, longer the faster they go; one of
/// SyntySounds.Step each time, in no order, every one of them once before any comes again (Left: those not yet
/// heard this round) and never the same twice running, a little higher or lower each. The walker's are heard in
/// the head, the others where they fall.
/// </summary>
[Title( "Synty steps" ), Category( "Synty" ), Icon( "do_not_step" ), Order( 31 )]
public sealed class SyntySteps : GpuComponent
{
	const int People = 16;
	[Property] public float Volume { get; set; } = 0.34f;
	[Property] public float OthersVolume { get; set; } = 0.5f;
	/// <summary>A stride at a stroll (metres) and what each metre a second adds to it; how far another's steps carry.</summary>
	[Property] public float Stride { get; set; } = 0.68f;
	[Property] public float StrideBySpeed { get; set; } = 0.13f;
	[Property] public float Carries { get; set; } = 22f;

	[Local] public Vector3 Was;
	[Local] public float Gone;
	[Local] public int Last;
	[Local] public int Left;
	[Local] public int Count;
	[Local, Size( 16 )] public Vector3[] WasAt;
	[Local, Size( 16 )] public float[] GoneBy;
	[Local, Size( 8 )] public Vector3[] RanAt;
	[Local, Size( 8 )] public float[] RanBy;
	[Local] public int Begun;

	int Pick()
	{
		Count++;
		int n = SyntySounds.StepCount, all = (1 << n) - 1;
		if ( (Left & all) == 0 ) Left = all;
		// of those not yet heard this round, any but the one just heard
		int from = Left & all & ~(1 << Last);
		if ( from == 0 ) from = Left & all;
		int have = 0;
		for ( int i = 0; i < n; i++ ) if ( (from & (1 << i)) != 0 ) have++;
		int want = (int)(((uint)(Count * 7919) * 2654435761u >> 12) % (uint)have), k = 0;
		for ( int i = 0; i < n; i++ )
		{
			if ( (from & (1 << i)) == 0 ) continue;
			if ( want == 0 ) k = i;
			want--;
		}
		Left &= ~(1 << k);
		Last = k;
		return SyntySounds.Step + k;
	}
	float Tone() => 0.93f + 0.14f * fract( (float)Count * 0.618f );

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		var walker = Scene.First<FlatWalker>();
		if ( walker.IsValid() )
		{
			if ( Begun == 0 ) { Begun = 1; Was = walker.Feet; }
			var moved = new Vector3( walker.Feet.x - Was.x, 0f, walker.Feet.z - Was.z );
			Was = walker.Feet;
			float speed = length( moved ) / max( dt, 1e-4f );
			// on their feet and going somewhere (a jump in place, a ride, a start elsewhere are no steps)
			if ( walker.Mounted == 0 && walker.Grounded != 0 && speed > 0.5f && speed < 12f ) Gone += length( moved );
			else if ( speed < 0.2f ) Gone = min( Gone, Stride * 0.5f );
			if ( Gone > Stride + StrideBySpeed * speed ) { Gone = 0f; Sound.Play2D( Pick(), Volume * clamp( 0.6f + speed * 0.12f, 0.6f, 1.2f ), Tone() ); }
		}
		foreach ( var legs in Scene.All<SyntyStroll>() )
		{
			int p = legs.Person;
			if ( p < 0 || p >= People || legs.Begun == 0 ) continue;
			var moved = new Vector3( legs.At.x - WasAt[p].x, 0f, legs.At.z - WasAt[p].z );
			WasAt[p] = legs.At;
			float far = length( moved );
			if ( far > 0.5f ) continue;
			GoneBy[p] += far;
			float speed = far / max( dt, 1e-4f );
			if ( GoneBy[p] > Stride + StrideBySpeed * speed ) { GoneBy[p] = 0f; Sound.PlayAt( Pick(), Isl.ToSbox( PlanetSpace.ToWorld( legs.At ) ), OthersVolume, Tone(), Carries / Isl.Inch ); }
		}
		var nav = Scene.First<SyntyNav>();
		if ( !nav.IsValid() ) return;
		for ( int r = 0; r < SyntyNav.Cast; r++ )
		{
			if ( nav.Carried[r] == 0 ) { RanAt[r] = nav.At[r]; continue; }
			var moved = new Vector3( nav.At[r].x - RanAt[r].x, 0f, nav.At[r].z - RanAt[r].z );
			RanAt[r] = nav.At[r];
			float far = length( moved );
			if ( far > 0.5f ) continue;
			RanBy[r] += far;
			float speed = far / max( dt, 1e-4f );
			if ( RanBy[r] > Stride + StrideBySpeed * speed )
			{
				RanBy[r] = 0f;
				Sound.PlayAt( Pick(), Isl.ToSbox( PlanetSpace.ToWorld( new Vector3( nav.At[r].x, nav.Floor, nav.At[r].z ) ) ), OthersVolume, Tone(), Carries / Isl.Inch );
			}
		}
	}
}
