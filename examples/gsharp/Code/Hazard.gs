/// <summary>A pulsing ring of fire that damages runners inside it.</summary>
[Title( "Hazard" ), Category( "GPU# Example" ), Icon( "local_fire_department" )]
public sealed class Hazard : GpuComponent
{
	[Property, Range( 10, 1000 )] public float Radius { get; set; } = 120;
	[Property, Range( 0.2f, 10 )] public float Period { get; set; } = 1.5f;
	[Property, Range( 0, 100 )] public float Damage { get; set; } = 12;

	[State] public float Phase;

	protected override void OnFixedUpdate()
	{
		float before = Phase;
		Phase = (Phase + Time.Delta / Period) % 1;
		if ( Phase >= before || Networking.IsClient ) return;

		foreach ( var runner in Scene.All<Runner>() )
		{
			var offset = runner.WorldPosition - WorldPosition;
			if ( offset.WithZ( 0 ).Length < Radius && MathF.Abs( offset.z ) < 100 )
				runner.Damage( Damage, WorldPosition );
		}
	}

	[Draw]
	bool Ring( in Ray ray, ref float hitT, ref Vector3 color )
	{
		float t = Intersect.Plane( ray.Position, ray.Forward, WorldPosition + Vector3.Up * 1, Vector3.Up );
		if ( t <= 0 || t >= hitT ) return false;
		float r = (ray.Project( t ) - WorldPosition).WithZ( 0 ).Length / Radius;
		if ( r > 1 ) return false;
		float front = MathF.Exp( -MathF.Pow( (r - Phase) * 12, 2 ) );
		float edge = MathX.SmoothStep( 0.9f, 1, r );
		color += new Vector3( 1, 0.35f, 0.05f ) * (front * 3 + edge * 0.6f + 0.05f);
		return true;
	}
}
