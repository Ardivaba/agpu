public sealed class ApproachProbe : GpuComponent
{
	[State] public float MaxX;
	[State] public float MinY = 1000f;
	[State] public float MaxY;
	[State] public float MinZ = 1000f;
	[State] public int Samples;
	protected override void OnFixedUpdate()
	{
		var player = Scene.First<IslandPlayer>();
		if ( !player.IsValid() || player.View != 7 || player.Feet.z >= 38f ) return;
		MaxX = MathF.Max( MaxX, player.Feet.x );
		MinY = MathF.Min( MinY, player.Feet.y );
		MaxY = MathF.Max( MaxY, player.Feet.y );
		MinZ = MathF.Min( MinZ, player.Feet.z );
		Samples++;
	}
}
