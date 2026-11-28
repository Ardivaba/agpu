using static Sandbox.Gpu.Glsl;

/// <summary>
/// The street finale's shot list. A row starts At seconds from its anchor (Start: Results began; Heap: the first of the
/// heap lands; Third, Second, Winner: that rank lands; End: the finale is over) and is left out when nobody fills the anchor.
/// The row with the latest start not after now is the shot. Columns: anchor, At, subject, the eye's offset from the
/// subject along Front, Right and up (metres), the aim's height above the subject, field of view (degrees), Ease
/// (seconds the move takes to settle; 0: a hard cut), Follow (how much of a falling body's height the aim takes),
/// Orbit (degrees a second around the subject), Dolly (metres a second along Right), Push (the share of the distance
/// closed a second), Crane (metres the eye rises and falls).
/// From LoopFrom to LoopTo seconds after the winner the shots repeat while the finale is held.
/// </summary>
public static class FinaleShots
{
	public const int Start = 0, Heap = 1, Third = 2, Second = 3, Winner = 4, End = 5;
	public const int Stage = 0, Pile = 1, ThirdStep = 2, SecondStep = 3, WinnerStep = 4, LeftWing = 5, RightWing = 6, Podium = 7;
	public const int Anchor = 0, At = 1, Subject = 2, EyeFront = 3, EyeRight = 4, EyeUp = 5, AimUp = 6, Fov = 7, Ease = 8, Follow = 9, Orbit = 10, Dolly = 11, Push = 12, Crane = 13, Stride = 14;
	public const int Count = 16;
	public const int DropIn = 0, Wide = 1, HeapLow = 2, Hero = 9, Confetti = 10, Around = 11, Crowd = 12, Losers = 13, WideAgain = 14, PullOut = 15;
	public const float LoopFrom = 3.2f, LoopTo = 16f;
	public const float Arc = 1.2217f, EyeFloor = 0.7f, EyeCeiling = 12.5f, Wall = -11.5f;
	public const float Plunge = 9f, Outward = 9f;

	public static readonly float[] Table =
	{
		Start,   0f,    Stage,      10f,    0f,    11.5f, 1f,    34f, 0f,    0f,    0f,  0f,   0f,    0f,
		Start,   0.05f, Stage,      15.5f,  0f,    6.5f,  2.4f,  45f, 0.4f,  0f,    0f,  0f,   0f,    0f,
		Heap,   -0.3f,  Pile,       7.5f,  -2.2f,  1.5f,  1f,    38f, 0.3f,  0f,    0f,  0f,   0.02f, 0f,
		Third,  -1.45f, ThirdStep,  8.5f,   1.5f,  2f,    1f,    40f, 0.2f,  0.8f,  0f,  0f,   0f,    0f,
		Third,  -0.95f, ThirdStep,  8.5f,   1.5f,  2f,    1f,    40f, 0.09f, 0.8f,  0f,  0f,   0f,    0f,
		Second, -1.4f,  SecondStep, 8.5f,  -1.5f,  1.6f,  1f,    40f, 0.2f,  0.8f,  0f,  0f,   0f,    0f,
		Second, -0.95f, SecondStep, 8.5f,  -1.5f,  1.6f,  1f,    40f, 0.09f, 0.8f,  0f,  0f,   0f,    0f,
		Winner, -1.6f,  WinnerStep, 10f,    0f,    0.6f,  1f,    42f, 0.18f, 0.8f,  0f,  0f,   0f,    0f,
		Winner, -0.95f, WinnerStep, 10f,    0f,    0.6f,  1f,    42f, 0.09f, 0.8f,  0f,  0f,   0f,    0f,
		Winner,  0f,    WinnerStep, 3.8f,  -1f,   -0.9f,  1.25f, 32f, 0f,    0f,    0f,  0f,   0.04f, 0f,
		Winner,  3.2f,  Stage,      1.7f,   0f,    12f,   1f,    56f, 0f,    0f,    5f,  0f,   0.02f, 0f,
		Winner,  5.4f,  Podium,     8.36f, -9.96f, 3.8f,  2f,    40f, 0f,    0f,    14f, 0f,   0f,    1.2f,
		Winner,  9.8f,  RightWing,  5f,    -7f,    1.7f,  1.3f,  38f, 0f,    0f,    0f,  0.5f, 0f,    0f,
		Winner,  11.8f, Pile,       5.5f,  -2.5f,  1.1f,  1f,    40f, 0f,    0f,    0f,  0.9f, 0f,    0f,
		Winner,  14.2f, Stage,      15f,    3.5f,  5.5f,  2.4f,  45f, 0f,    0f,   -3f,  0f,   0.01f, 0f,
		End,    -2f,    Stage,      24f,    0f,    14f,   3f,    45f, 0.8f,  0f,    0f,  0f,   0f,    0f,
	};

	public static float Cell( int shot, int column ) => Table[shot * Stride + column];

	/// <summary>A subject's foot in the stage's own axes: along Front, along Right, height above the street.</summary>
	public static Vector3 Foot( int subject, int players )
	{
		if ( subject == ThirdStep || subject == SecondStep || subject == WinnerStep )
		{
			var step = Party.PodiumAt( subject == ThirdStep ? 2 : subject == SecondStep ? 1 : 0 );
			return new Vector3( step.x * Party.Front().x + step.z * Party.Front().y, step.x * Party.Right().x + step.z * Party.Right().y, step.y );
		}
		if ( subject == Pile ) return players > 3 ? new Vector3( 3.85f, 0f, 0f ) : new Vector3( -0.5f, 0f, 1.4f );
		if ( subject == LeftWing ) return new Vector3( 2f, -10f, 0f );
		if ( subject == RightWing ) return new Vector3( 2f, 10f, 0f );
		if ( subject == Podium ) return new Vector3( -1.5f, 0f, 0f );
		return new Vector3( 0.5f, 0f, 0f );
	}

	static float Damp( float ease, float dt )
	{
		float k = 2f / ease * dt;
		return 1f / (1f + k + 0.48f * k * k + 0.235f * k * k * k);
	}
	/// <summary>A critically damped move toward a point: where it is after dt, given where it was and how fast it went.</summary>
	public static Vector3 Moved( Vector3 at, Vector3 go, Vector3 to, float ease, float dt )
	{
		var off = at - to;
		return to + (off + (go + off * (2f / ease)) * dt) * Damp( ease, dt );
	}
	public static Vector3 Speed( Vector3 at, Vector3 go, Vector3 to, float ease, float dt )
	{
		var push = (go + (at - to) * (2f / ease)) * dt;
		return (go - push * (2f / ease)) * Damp( ease, dt );
	}
}
