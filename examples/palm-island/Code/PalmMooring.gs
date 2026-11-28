/// <summary>Lines and the yacht's shore gangway are stowed when the skipper takes control.</summary>
[Title( "Palm marina mooring" ), Category( "Palm Island" ), Order( 28 )]
public sealed class PalmMooring : GpuComponent
{
	[Property] public int Boat { get; set; }
	protected override void OnUpdate()
	{
		foreach ( var boat in Scene.All<SyntyBoat>() )
		{
			if ( boat.Id != Boat ) continue;
			GameObject.Visible = boat.Released == 0;
			return;
		}
	}
}
