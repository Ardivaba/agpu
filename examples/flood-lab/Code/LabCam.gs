/// <summary>
/// Flood lab only: a scripted camera for headless drafts. Runs after the Prisoner (Order 100) and takes the view while
/// Mode is not 0: 1 = a slow orbit round the room above the water, 2 = a low orbit skimming the surface.
/// </summary>
[Title( "Lab Camera" ), Category( "Flood Lab" ), Icon( "videocam" ), Order( 100 )]
public sealed class LabCam : GpuComponent
{
	[Property] public int Mode { get; set; } = 1;
	[Property] public float Radius { get; set; } = 150;
	[Property] public float Height { get; set; } = -40;
	[Property] public float Speed { get; set; } = 6;         // degrees per second
	[Property] public Vector3 Look { get; set; } = new Vector3( 0, 0, -150 );
	[Property] public float Fov { get; set; } = 72;

	protected override void OnUpdate()
	{
		if ( Mode == 0 ) return;
		float a = (200 + Time.Now * Speed) * MathF.PI / 180;
		float h = Mode == 2 ? -150 + 50 * MathX.SmoothStep( 0, 1, Time.Now / 20 ) : Height;
		var eye = WorldPosition + new Vector3( MathF.Cos( a ) * Radius, MathF.Sin( a ) * Radius, h );
		var look = WorldPosition + Look;
		Camera.Set( eye, Rotation.LookAt( (look - eye).Normal ), Fov, 1, 30000 );
	}
}
