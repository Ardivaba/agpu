/// <summary>
/// The premise's script: when each beat lands (seconds of the director's clock, Premise.Clock) and where things are.
/// The recording's frame of a beat is (Preroll + time) * 60 (see the README's table): record from frame 120.
/// </summary>
public static class Beats
{
	/// <summary>Seconds of physics before the clock reads 0: the balls settle and the jam forms. Record from frame 120.</summary>
	public const float Preroll = 2;
	public const float Hiccup = 1.4f;      // a first little stall in the bus...
	public const float HiccupEnd = 1.85f;
	public const float Surge = 3.5f;       // the front ball is shoved out too fast... and rolls back in
	public const float Stall = 4.4f;       // ... then a packet really sticks and everything piles up behind it ("the mail is slow"); it never comes loose
	public const float Unstall = 99;       // (it never does: the pressure breaks the bus)
	public const float Dribble = 5.9f;     // one lonely ball finally dribbles out into the GPU room
	public const float Strain = 5.7f;      // the bus starts to crack
	public const float Hold = 7.3f;       // everything holds its breath
	public const float Break = 7.9f;       // "So we SKIPPED the mail": the glass shatters
	public const float Fold = 7.95f;       // the CPU room folds away
	public const float Grow = 8.0f;        // the GPU room springs open into the big room
	public const float Drop = 8.35f;       // the CPU room's floor is gone: its balls pour down
	public const float Pour = 8.45f;       // the ceiling opens: hundreds more pour in
	public const float End = 16.4f;       // a held beauty frame (the end card goes over it)

	public const float Half = 150;                     // rooms A and B: half their size (inches)
	public static readonly Vector3 RoomA = new Vector3( -430, 0, 0 );
	public static readonly Vector3 RoomB = new Vector3( 430, 0, 0 );
	public static readonly Vector3 BigCentre = new Vector3( 0, 120, 20 );
	public static readonly Vector3 BigHalf = new Vector3( 640, 420, 360 );
	public const float TubeRadius = 13.5f;
	public const float TubeFrom = -280, TubeTo = 280;   // x of the bus's ends (the rooms' facing walls)
	public const float TubeZ = -Half + TubeRadius;       // the bus lies on the floor
	public const float StuckX = 60;                      // where the glass gives way first
	public const float HatchRadius = 52;
	public const float G = 800;

	public static readonly Vector3[] Faces =
		{ Vector3.Backward, Vector3.Forward, Vector3.Right, Vector3.Left, Vector3.Down, Vector3.Up };

	/// <summary>The four hatches the big room's ceiling opens for the pour (x, y); the first pours right past the camera.</summary>
	public static Vector2 Hatch( int k ) =>
		k == 0 ? new Vector2( -170, -40 ) : k == 1 ? new Vector2( 210, 60 ) : k == 2 ? new Vector2( -40, 330 ) : new Vector2( 380, 320 );

	public static float Ease( float a, float b, float t ) => MathX.SmoothStep( a, b, t );

	/// <summary>0..1 with an overshoot: walls that slam open and settle.</summary>
	public static float Spring( float x )
	{
		x = MathX.Clamp( x, 0, 1 );
		float c = 1.4f;
		float y = x - 1;
		return 1 + (c + 1) * y * y * y + c * y * y;
	}

	public static float Hash( float n ) => MathX.Fract( MathF.Sin( n * 12.9898f ) * 43758.547f );

	/// <summary>A heartbeat: a thump and a softer echo per phase unit (as examples/cube).</summary>
	public static float Beat( float phase )
	{
		float f = MathX.Fract( phase );
		return MathF.Exp( -f * 18 ) + 0.7f * MathF.Exp( -MathF.Abs( f - 0.25f ) * 30 );
	}
}
