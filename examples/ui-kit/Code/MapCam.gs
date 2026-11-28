/// <summary>A camera straight down over this GameObject: view k, shown by the HUD's minimap ("view:0").</summary>
[Title( "Map Camera" ), Category( "UI Kit" ), Icon( "map" )]
public sealed class MapCam : GpuComponent
{
	[Property, Range( 0, 7 )] public int View { get; set; } = 0;
	[Property] public float Height { get; set; } = 900;
	[Property, Range( 10, 120 )] public float FieldOfView { get; set; } = 60;

	protected override void OnUpdate()
	{
		Camera.View( View ).Set( WorldPosition + Vector3.Up * Height, new Angles( 90, 0, 0 ).ToRotation(), FieldOfView );
	}
}
