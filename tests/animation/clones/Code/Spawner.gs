/// <summary>Clones its prototype Count times once (GameObject.Clone), with a tag the clones see.</summary>
public sealed class Spawner : GpuComponent
{
	[Property] public GameObject Prototype { get; set; }
	[Property] public int Count { get; set; } = 1;
	[State] public int Asked;

	protected override void OnFixedUpdate()
	{
		if ( Asked != 0 || Time.Tick < 5 ) return;
		Asked = 1;
		Prototype.Clone( Count, 7 );
	}
}
