// tests/onaudio/channels/Code/Narrator.glsl in GPU#: Sound.Play2D( id, volume, pitch, channel ) cuts the channel's
// previous one-shot; other channels overlap.
public sealed class Narrator : GpuComponent
{
	[State] public float Age;

	protected override void OnStart() { Age = 0; }

	protected override void OnFixedUpdate()
	{
		Age += Time.FixedDelta;
		if ( Age < 1.5f * Time.FixedDelta ) Sound.Play2D( "tone220.wav", 0.5f, 1, 1 );
		if ( Age >= 0.308f && Age < 0.308f + Time.FixedDelta ) Sound.Play2D( 0, 0.1f, 1, 1 );
		if ( Age >= 1.208f && Age < 1.208f + Time.FixedDelta ) Sound.Play2D( 0, 0.5f, 1, 2 );
		if ( Age >= 1.508f && Age < 1.508f + Time.FixedDelta ) Sound.Play2D( 0, 0.1f, 1, 3 );
	}
}
