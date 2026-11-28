public abstract class Pickup : GpuComponent
{
	[Property, Range( 4, 64 )] public float Radius { get; set; } = 14;
	[Property, Range( 0.5f, 60 )] public float RespawnTime { get; set; } = 5;

	[State] public float Hidden;
	[State] public float Collected;

	public abstract Color Tint { get; }

	public bool Available => Hidden <= 0;
	public Vector3 Centre => WorldPosition + Vector3.Up * (Radius + 8 + MathF.Sin( Time.Now * 2 ) * 4);

	protected override void OnFixedUpdate()
	{
		Hidden = MathF.Max( Hidden - Time.Delta, 0 );
	}

	[Message]
	public void Collect( Runner by )
	{
		if ( !Available ) return;
		Hidden = RespawnTime;
		Collected += 1;
		Give( by );
	}

	protected abstract void Give( Runner by );

	[Draw]
	bool Orb( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( !Available ) return false;
		var hit = Intersect.Sphere( ray.Position, ray.Forward, Centre, Radius );
		if ( !hit.Hit || hit.Near <= 0 || hit.Near >= hitT ) return false;
		var light = MathF.Max( hit.Normal.Dot( Render.SunDirection ), 0 ) * Render.SunColor * 0.3f;
		var rim = MathF.Pow( 1 - MathF.Abs( ray.Forward.Dot( hit.Normal ) ), 2 );
		color = Tint.Rgb * (0.6f + rim * 2) + light;
		hitT = hit.Near;
		return true;
	}
}
