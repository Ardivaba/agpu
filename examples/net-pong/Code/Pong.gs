// Net Pong: the smallest rollback multiplayer game (docs/multiplayer.md "Quick start").
//
// project.json "sgpu": { "net": { "mode": "rollback" } } and the [NetInput] struct below are all the networking there
// is: every machine runs this same tick from everyone's inputs; a late input rewinds and re-simulates on the GPU; the
// host's hash (Hash, below) heals any drift. Integer maths only, so every GPU computes the same bits.

/// <summary>What one player sends per tick: 3 bits.</summary>
[NetInput]
public struct PongInput
{
	[Bits( 2 )] public int Move;    // -1 down, 0, +1 up
	public bool Serve;

	/// <summary>Runs on this machine's CPU once per tick; the engine sends the result to everyone.</summary>
	public static PongInput Capture()
	{
		int up = Input.Down( "W" ) || Input.Down( "up" ) ? 1 : 0;
		int down = Input.Down( "S" ) || Input.Down( "down" ) ? 1 : 0;
		var stick = Input.Stick;   // the on-screen stick on phones
		if ( stick.y > 0.3f ) up = 1;
		if ( stick.y < -0.3f ) down = 1;
		return new PongInput { Move = up - down, Serve = Input.Down( "space" ) };
	}
}

[Title( "Pong" ), Category( "Net Pong" ), Icon( "sports_tennis" )]
public sealed class Pong : GpuComponent
{
	[Property] public GameObject LeftPaddle { get; set; }
	[Property] public GameObject RightPaddle { get; set; }
	[Property] public GameObject Ball { get; set; }

	// the whole simulation: ints in hundredths of an inch
	[State] public int LeftY, RightY, BallX, BallY, VelX, VelY, ScoreLeft, ScoreRight, Wait;
	/// <summary>The game's own state hash: the engine compares it across machines every tick.</summary>
	[State, NetHash] public uint Hash;

	const int HalfW = 22000, HalfH = 13600, PaddleHalf = 2400, PaddleSpeed = 420, Radius = 394, Speed = 300;

	protected override void OnStart() => Serve( 1 );

	void Serve( int dir )
	{
		BallX = 0; BallY = 0;
		VelX = Speed * dir;
		VelY = (ScoreLeft + ScoreRight) % 2 == 0 ? 140 : -140;
		Wait = 60;   // a second's pause
	}

	/// <summary>An empty seat plays itself: follows the ball (deterministic, from the state alone).</summary>
	int Bot( int y ) => BallY > y + 600 ? 1 : BallY < y - 600 ? -1 : 0;

	protected override void OnFixedUpdate()
	{
		var left = Network.Input<PongInput>( 0 );
		var right = Network.Input<PongInput>( 1 );
		int lm = left.Move;
		int rm = Network.Player( 1 ).Connected ? right.Move : Bot( RightY );
		LeftY = Math.Clamp( LeftY + lm * PaddleSpeed, -HalfH + PaddleHalf, HalfH - PaddleHalf );
		RightY = Math.Clamp( RightY + rm * PaddleSpeed, -HalfH + PaddleHalf, HalfH - PaddleHalf );

		if ( Wait > 0 ) { Wait--; if ( left.Serve || right.Serve ) Wait = 0; }
		else
		{
			BallX += VelX;
			BallY += VelY;
			if ( BallY > HalfH - Radius ) { BallY = 2 * (HalfH - Radius) - BallY; VelY = -VelY; }
			if ( BallY < -HalfH + Radius ) { BallY = 2 * (-HalfH + Radius) - BallY; VelY = -VelY; }
			// paddles: the hit point sets the bounce angle; every hit is a little faster
			if ( VelX < 0 && BallX < -HalfW + Radius && BallX > -HalfW - 400 && Math.Abs( BallY - LeftY ) < PaddleHalf + Radius )
			{
				VelX = -VelX + 12;
				VelY = (BallY - LeftY) / 12;
			}
			if ( VelX > 0 && BallX > HalfW - Radius && BallX < HalfW + 400 && Math.Abs( BallY - RightY ) < PaddleHalf + Radius )
			{
				VelX = -VelX - 12;
				VelY = (BallY - RightY) / 12;
			}
			if ( BallX < -HalfW - 1200 ) { ScoreRight++; Serve( -1 ); }
			if ( BallX > HalfW + 1200 ) { ScoreLeft++; Serve( 1 ); }
		}

		uint h = 2166136261u;
		h = (h ^ (uint)LeftY) * 16777619u; h = (h ^ (uint)RightY) * 16777619u;
		h = (h ^ (uint)BallX) * 16777619u; h = (h ^ (uint)BallY) * 16777619u;
		h = (h ^ (uint)VelX) * 16777619u; h = (h ^ (uint)VelY) * 16777619u;
		h = (h ^ (uint)(ScoreLeft * 1000 + ScoreRight)) * 16777619u;
		Hash = h;
	}

	// presentation, every frame: the scene follows the state (pong axes: h across the screen, v up it)
	static Vector3 At( int h, int v, float height ) => new Vector3( v * 0.01f, -h * 0.01f, height );

	protected override void OnUpdate()
	{
		LeftPaddle.WorldPosition = At( -HalfW - 500, LeftY, 5.9f );
		RightPaddle.WorldPosition = At( HalfW + 500, RightY, 5.9f );
		Ball.WorldPosition = At( BallX, BallY, 3.9f );
	}
}
