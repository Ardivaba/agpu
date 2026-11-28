/// <summary>A window into another place: view camera View is the main camera moved by (Exit - this), clipped at the
/// exit's plane (an oblique near plane), and each pixel of the front face shows what it sees there.</summary>
[Title( "Portal" ), Category( "Views" ), Icon( "door_front" )]
public sealed class Portal : GpuComponent
{
	[Property, Range( 0, 7 )] public int View { get; set; } = 2;
	[Property] public GameObject Exit { get; set; }
	/// <summary>Clip at the exit plane (off: whatever stands between the moved eye and the exit shows in the window).</summary>
	[Property] public bool Clip { get; set; } = true;

	protected override void OnUpdate()
	{
		if ( !Exit.IsValid() ) return;
		var main = Camera.Main;
		var view = Camera.View( View );
		view.Set( main.WorldPosition + (Exit.WorldPosition - WorldPosition), main.WorldRotation, main.FieldOfView );
		if ( Clip ) view.SetClipPlane( Exit.WorldPosition, Exit.WorldRotation.Forward );   // nothing between the eye and the exit
		else view.ClearClipPlane();
	}

	[Draw]
	Color Face( in Surface s )
	{
		if ( Vector3.Dot( s.Normal, -WorldRotation.Forward ) > 0.9f ) return Render.ShowView( View );
		return Lighting.Standard( s );
	}
}
