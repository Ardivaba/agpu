/// <summary>Collects pickups that runners reach.</summary>
[Title( "Collector" ), Category( "GPU# Example" ), Icon( "join_inner" ), Order( -5 )]
public sealed class Collector : GpuComponent
{
	[Property, Range( 0, 200 )] public float Reach { get; set; } = 40;

	protected override void OnFixedUpdate()
	{
		if ( Networking.IsClient ) return;
		foreach ( var runner in Scene.All<Runner>() )
		{
			foreach ( var pickup in Scene.All<Pickup>() )
			{
				if ( !pickup.Available ) continue;
				if ( pickup.Centre.Distance( runner.Chest ) > Reach + pickup.Radius ) continue;
				pickup.Collect( runner );
			}
		}
	}
}
