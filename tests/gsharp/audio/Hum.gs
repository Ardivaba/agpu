public sealed class Hum : GpuComponent
{
	[Property] public float Freq { get; set; } = 440;
	[State] public float Amp;
	[State] public float Age;

	protected override void OnStart() { Amp = 0; Age = 0; }

	protected override void OnFixedUpdate()
	{
		Age += Time.FixedDelta;
		Amp = 0.25f + 0.2f * MathF.Sin( 6.2831853f * 0.7f * Age );
	}

	protected override Vector2 OnAudio( float t )
	{
		float s = Amp * MathF.Sin( 6.2831853f * Audio.Oscillator( 0, Freq ) );
		return new Vector2( s, s );
	}
}
