/// <summary>A view camera on this GameObject: every frame it looks at Target and drives Camera.View( View ) from the GPU.</summary>
[Title( "View Camera" ), Category( "Views" ), Icon( "videocam" )]
public sealed class ViewCam : GpuComponent
{
	[Property, Range( 0, 7 )] public int View { get; set; } = 0;
	[Property] public GameObject Target { get; set; }
	[Property, Range( 10, 120 )] public float FieldOfView { get; set; } = 60;
	/// <summary>Sway around the target (degrees per second, 0 = still).</summary>
	[Property] public float Sway { get; set; } = 0;

	protected override void OnUpdate()
	{
		var look = Target.IsValid() ? Target.WorldPosition - WorldPosition : WorldRotation.Forward;
		var rotation = Rotation.FromYaw( MathF.Sin( Time.Now * Sway * 0.0174533f ) * 15 ) * Rotation.LookAt( look );
		Camera.View( View ).Set( WorldPosition, rotation, FieldOfView );
	}
}
