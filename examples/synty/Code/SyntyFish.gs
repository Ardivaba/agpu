using static Sandbox.Gpu.Glsl;

/// <summary>
/// A fish: the GameObject's mesh swims round the spot it was placed at, in a school. Every fish of a school follows the
/// same drifting school centre (a slow loop round the spawn, by School and time, no neighbour queries) at its own
/// offset, turning smoothly, holding a lane between the bed and the surface, with a swimming wiggle. Sharks, eels and
/// the giant fish are schools of one.
/// </summary>
[Title( "Synty fish" ), Category( "Synty" ), Icon( "set_meal" ), Order( 30 )]
public sealed class SyntyFish : GpuComponent
{
	/// <summary>The school this fish swims with (the same centre for every fish of the school).</summary>
	[Property] public int School { get; set; } = 0;
	/// <summary>Cruising speed (metres a second).</summary>
	[Property] public float Speed { get; set; } = 0.8f;
	/// <summary>How far the school wanders from its spawn (metres).</summary>
	[Property] public float Radius { get; set; } = 6f;
	/// <summary>The water level (metres): the fish stays below it.</summary>
	[Property] public float Level { get; set; } = 0f;
	/// <summary>The yaw (degrees) that turns the model's own forward onto +Z; a model swimming along +X needs 90.</summary>
	[Property] public float YawOffset { get; set; } = 0f;
	/// <summary>The wiggle's amplitude (degrees) and rate (cycles a second) of the swimming motion.</summary>
	[Property] public float Wiggle { get; set; } = 6f;
	/// <summary>From the pivot down to the model's belly (metres): the bed ray starts under it, not inside the fish.</summary>
	[Property] public float Belly { get; set; } = 0.15f;
	[State] public Vector3 Home;
	[State] public Vector3 At;
	[State] public Vector3 Heading;
	[State] public int Started;
	[State] public float Phase;

	static float Hash( float x ) { x = fract( x * 0.1031f ); x *= x + 33.33f; x *= x + x; return fract( x ); }

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		if ( Started == 0 )
		{
			Started = 1;
			Home = Isl.FromSbox( WorldPosition );
			At = Home;
			Phase = Hash( (float)GameObject.Id * 1.37f + School * 7.1f ) * 6.2831853f;
			Heading = new Vector3( MathF.Cos( Phase ), 0f, MathF.Sin( Phase ) );
		}
		// the school's centre loops round the spawn: an ellipse the school's size, a lap every minute or so, bobbing
		float t = Time.Now;
		float lap = 6.2831853f / (40f + 10f * Hash( School * 3.3f + 0.5f ));
		var centre = Home + new Vector3( MathF.Cos( t * lap + School ) * Radius * 0.6f, MathF.Sin( t * lap * 1.7f + School * 2f ) * 0.6f, MathF.Sin( t * lap + School ) * Radius * 0.6f );
		// this fish's place in the school: an offset turning slowly, so the school breathes
		float a = Phase + t * 0.15f, r = Radius * (0.15f + 0.3f * Hash( Phase * 9.1f ));
		var place = centre + new Vector3( MathF.Cos( a ) * r, (Hash( Phase * 3.7f ) - 0.5f) * Radius * 0.25f, MathF.Sin( a ) * r );
		var to = place - At;
		float dist = to.Length;
		var wish = dist > 0.05f ? to / dist : Heading;
		// turn toward it, faster when far behind; swim at the cruising speed, slower when near
		float turn = 1f - MathF.Exp( -dt * (1.2f + 2f * MathF.Min( dist / Radius, 1f )) );
		Heading = (Heading + (wish - Heading) * turn).Normal;
		float speed = Speed * clamp( dist / 1.5f, 0.3f, 1f ) * (0.85f + 0.15f * MathF.Sin( t * 2.1f + Phase ));
		At += Heading * speed * dt;
		// the lane: below the surface, above the bed (one ray down a few times a second, from under the belly so the
		// fish never meets itself; a close bed lifts the fish a little a tick and turns it up, no jump)
		if ( At.y > Level - 0.4f ) { At.y = Level - 0.4f; Heading.y = MathF.Min( Heading.y, 0f ); }
		if ( ((int)Time.Tick + (int)GameObject.Id) % 10 == 0 )
		{
			var hit = Scene.Trace( Isl.ToSbox( At - new Vector3( 0f, Belly + 0.05f, 0f ) ), Isl.DirToSbox( new Vector3( 0f, -1f, 0f ) ), 30f / Isl.Inch );
			if ( hit.Hit && hit.Distance * Isl.Inch < 0.5f ) { At.y += MathF.Min( 0.5f - hit.Distance * Isl.Inch, 0.04f ); Heading.y = MathF.Max( Heading.y, 0.25f ); }
		}
		// the wiggle: a yaw sway at the swimming rate. The model's nose is its local +Z (Synty's convention, the cars'
		// too); the camera rotation puts s&box forward, which is local -Z here, along its direction, so the nose goes
		// along the heading by looking the other way.
		float wig = MathF.Sin( t * (4f + Speed * 3f) + Phase ) * Wiggle;
		float yaw = degrees( atan( Heading.x, Heading.z ) ) + wig + YawOffset;
		float flat = MathF.Sqrt( MathF.Max( 1f - Heading.y * Heading.y, 0f ) );
		var nose = new Vector3( MathF.Sin( radians( yaw ) ) * flat, clamp( Heading.y, -0.99f, 0.99f ), MathF.Cos( radians( yaw ) ) * flat );
		WorldPosition = Isl.ToSbox( At );
		WorldRotation = PlanetSpace.CameraRotation( -nose, new Vector3( 0f, 1f, 0f ) );
	}
}
