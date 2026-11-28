// Deliberate controller test double. The production BioTide, terrain, ocean and weather remain unmodified.
// OnUpdate precedes BioTide's Order(10), so each test supplies one exact pose per render frame.
[Order( -10 )]
public sealed class IslandPlayer : GpuComponent
{
	[Property] public int Scenario { get; set; }
	[State] public Vector3 Feet;
	[State] public Vector3 Vel;
	[State] public float Swim;
	[State] public bool Placed; // Satisfies the optional ship query; the fixture never boards a ship.
	[State] public Vector4 Stamp;
	[State] public int StampTick = -1;

	public Vector3 Eye() => Feet + new Vector3( 0f, Isl.EyeHeight, 0f );
	protected override void OnUpdate()
	{
		float distance = Math.Clamp( (Time.Frame - 30f) / 15f, 0f, 6f );
		var old = Feet;
		Feet = new Vector3( 104f + distance, -1.35f, 50f );
		Swim = 1f;
		if ( Scenario == 1 ) { Feet = new Vector3( 82f + distance * 2f, 1.8f, 50f ); Swim = 0f; }
		if ( Scenario == 2 )
		{
			var p = new Vector2( 45f + distance, 70f );
			Feet = new Vector3( p.x, Isl.Height( p ) + 0.02f, p.y );
			Swim = 0f;
		}
		if ( Scenario == 3 ) Feet = new Vector3( Time.Frame < 90 ? 104f : 126f, -1.35f, 50f );
		Vel = (Feet - old) / MathF.Max( Time.FrameDelta, 0.001f );
	}
}
