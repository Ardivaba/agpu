/// <summary>Round flow: warm-up, play, round over, repeat. Put one in the scene (on a Game object).</summary>
[Title( "Pushover Round" ), Category( "Pushover" ), Icon( "timer" ), Order( -10 )]
public sealed class PushoverRound : GpuComponent
{
	public const int Warmup = 0, Play = 1, Over = 2;
	const int LocalFps = 4;

	[Property, Range( 10, 900 ), Title( "Round length (s)" )] public float RoundSeconds { get; set; } = 180;
	[Property, Range( 0, 30 ), Title( "Warm-up (s)" )] public float WarmupSeconds { get; set; } = 3;
	[Property, Range( 0, 30 ), Title( "Round over (s)" )] public float OverSeconds { get; set; } = 8;

	[State] public int Phase;
	[State] public float TimeLeft;
	[State] public int Round;
	[State] public uint LastScorer;
	[State] public float LastScoreTime;
	[State] public float Fps;

	protected override void OnStart()
	{
		Phase = Warmup;
		TimeLeft = WarmupSeconds;
		Round = 1;
		LastScorer = 0;
	}

	protected override void OnFixedUpdate()
	{
		if ( Networking.IsClient ) return;
		TimeLeft -= Time.Delta;
		if ( TimeLeft > 0 ) return;

		if ( Phase == Warmup ) { Phase = Play; TimeLeft = RoundSeconds; Sound.Play2D( "sounds/round.wav", 0.7f, 1.2f ); }
		else if ( Phase == Play ) { Phase = Over; TimeLeft = OverSeconds; Sound.Play2D( "sounds/round.wav", 0.7f, 0.8f ); }
		else { Phase = Warmup; TimeLeft = WarmupSeconds; Round += 1; LastScorer = 0; }
	}

	[Message]
	public void Scored( uint scorer, float time )
	{
		LastScorer = scorer;
		LastScoreTime = time;
	}

	protected override void OnUpdate()
	{
		float k = Math.Clamp( Time.FrameDelta * 3, 0, 1 );
		float fps = Glsl.sgStateF( LocalFps );
		Glsl.sgSetF( LocalFps, fps <= 0 ? Glsl.iFrameRate : MathX.Lerp( fps, Glsl.iFrameRate, k ) );
	}
}
