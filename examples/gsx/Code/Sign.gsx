/// <summary>
/// A sign in the world: GSX on a world panel. The same elements and stylesheet as the screen menu, mounted between
/// Ui.BeginWorld and Ui.End, so the button is clicked through the world.
/// </summary>
[Title( "Sign" ), Category( "GSX" ), Icon( "signpost" )]
public sealed class Sign : GpuComponent
{
	[Local] public int Visits;

	Element Board() =>
		<div class="sign">
			<h2>Marina</h2>
			<span class="muted">2 km down the boardwalk</span>
			<button class="primary" onClick={() => Visits++}>Visited {Visits} times</button>
		</div>;

	protected override void OnUpdate()
	{
		var face = Camera.Main.WorldPosition - WorldPosition;
		Ui.BeginWorld( WorldPosition, Rotation.LookAt( face.WithZ( 0 ) ), new Vector2( 460, 250 ), 0.1f );
		if ( Gsx.Begin() ) Gsx.Mount( Board() );
		Ui.End();
	}
}
