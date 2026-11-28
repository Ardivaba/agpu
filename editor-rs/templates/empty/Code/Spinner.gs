/// <summary>Turns its GameObject, on the GPU. Change Speed in the inspector while the game plays.</summary>
[Title( "Spinner" )]
public sealed class Spinner : GpuComponent
{
	[Property, Range( 0, 720 )] public float Speed { get; set; } = 90;   // degrees per second

	protected override void OnFixedUpdate()
	{
		WorldRotation = Rotation.FromYaw( Speed * Time.Delta ) * WorldRotation;
	}
}
