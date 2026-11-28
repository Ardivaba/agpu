/// <summary>Doubles a Runner's speed for a few seconds, and spins while it waits.</summary>
[Title( "Booster" ), Category( "GPU# Example" ), Icon( "bolt" )]
public sealed class Booster : Pickup
{
	[Property, Range( 1, 30 )] public float Seconds { get; set; } = 4;

	public override Color Tint => Color.Lerp( new Color( 1, 0.8f, 0.1f ), new Color( 1, 0.4f, 0 ), MathF.Sin( Time.Now * 6 ) * 0.5f + 0.5f );

	protected override void OnFixedUpdate()
	{
		base.OnFixedUpdate();
		WorldRotation = Rotation.FromYaw( 90 * Time.Delta ) * WorldRotation;
	}

	protected override void Give( Runner by ) => by.Boost( Seconds );
}
