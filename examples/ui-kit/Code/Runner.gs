/// <summary>Runs in a circle around the arena's centre (what the minimap and the name tags follow).</summary>
[Title( "Runner" ), Category( "UI Kit" ), Icon( "directions_run" )]
public sealed class Runner : GpuComponent
{
	[Property] public float Radius { get; set; } = 150;
	/// <summary>Degrees per second (negative: clockwise).</summary>
	[Property] public float Speed { get; set; } = 40;
	[Property] public float Phase { get; set; } = 0;
	/// <summary>Index into the HUD's name table.</summary>
	[Property] public int PlayerName { get; set; } = 0;
	[State] public int Score;

	protected override void OnFixedUpdate()
	{
		float a = (Phase + Speed * Time.Now) * 0.0174533f;
		WorldPosition = new Vector3( MathF.Cos( a ) * Radius + 160, MathF.Sin( a ) * Radius, 14 );
		if ( Time.Tick % 90 == PlayerName * 30 ) Score += 1 + PlayerName;
	}
}
