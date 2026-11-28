/// <summary>Restores some of a Runner's health.</summary>
[Title( "Health Pack" ), Category( "GPU# Example" ), Icon( "favorite" )]
public sealed class HealthPack : Pickup
{
	[Property, Range( 1, 100 )] public float Amount { get; set; } = 35;

	public override Color Tint => new Color( 0.2f, 1, 0.35f );

	protected override void Give( Runner by ) => by.Heal( Amount );
}
