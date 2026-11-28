// tests/onaudio/loops/Code/Looper.glsl in GPU#: Sound.Loop2D refreshed for 1 s, then Sound.Loop 200 in. to the camera's
// left (range 1600) from 1.5 s, stopped by Sound.Stop at 2.2 s.
public sealed class Looper : GpuComponent
{
	[State] public float Age;

	protected override void OnStart() { Age = 0; }

	protected override void OnFixedUpdate()
	{
		Age += Time.FixedDelta;
		if ( Age < 1.008f ) Sound.Loop2D( 0, "tone220.wav", 0.5f, 1 );
		var left = Camera.Main.WorldPosition + Camera.Main.WorldRotation * new Vector3( 0, 200, 0 );
		if ( Age >= 1.508f && Age < 2.208f ) Sound.Loop( 1, 0, left, 0.5f, 1, 1600 );
		else if ( Age >= 2.208f && Age < 2.208f + Time.FixedDelta ) Sound.Stop( 1, 0.05f );
	}
}
