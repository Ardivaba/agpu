/// <summary>
/// Moves this GameObject along a straight line at a constant speed: the flyby's car. From <see cref="StartAt"/> seconds it
/// goes from its scene position along <see cref="Direction"/> (s&amp;box axes) at <see cref="Speed"/> metres a second for
/// <see cref="Distance"/> metres, then stays. With <see cref="PingPong"/> it comes back again.
/// </summary>
[Title( "Lab Mover" ), Category( "Audio Lab" ), Icon( "directions_car" )]
public sealed class LabMover : GpuComponent
{
	[Property] public Vector3 Direction { get; set; } = new Vector3( 0, 1, 0 );
	/// <summary>Metres a second (25 = 90 km/h).</summary>
	[Property, Range( 0, 120 )] public float Speed { get; set; } = 25;
	[Property, Range( 0, 1000 )] public float Distance { get; set; } = 300;
	[Property, Range( 0, 30 )] public float StartAt { get; set; } = 0.5f;
	[Property] public bool PingPong { get; set; } = false;

	[State] public Vector3 Origin;
	[State] public float Age;

	protected override void OnStart()
	{
		Origin = WorldPosition;
		Age = 0;
	}

	protected override void OnFixedUpdate()
	{
		Age += Time.FixedDelta;
		float metres = MathF.Max( Age - StartAt, 0 ) * Speed;
		if ( PingPong )
		{
			float period = Distance * 2;
			metres = metres - MathF.Floor( metres / period ) * period;
			if ( metres > Distance ) metres = period - metres;
		}
		else metres = MathF.Min( metres, Distance );
		WorldPosition = Origin + Direction.Normal * (metres / 0.0254f);
	}
}
