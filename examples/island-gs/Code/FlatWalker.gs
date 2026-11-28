using static Sandbox.Gpu.Glsl;

/// <summary>
/// A first-person walker for flat worlds (a prototyping map with no planet: PlanetSpace.FlatWorld): WASD, Shift to
/// run, Space to jump, the mouse (or the arrow keys) to look. Positions are world metres, +Y up. The ground is the ray
/// scene's first surface under the feet (steps up to 0.6 m are climbed), and a hip-height ray along each step stops
/// at walls and slides along them.
/// </summary>
[Title( "Flat walker" ), Category( "Island" ), Icon( "directions_walk" ), Order( 20 )]
public sealed class FlatWalker : GpuComponent
{
	[Property] public Vector3 Start { get; set; } = new Vector3( 0f, 1f, 0f );
	/// <summary>Degrees; 0 looks along +Z, 90 along +X.</summary>
	[Property] public float StartYaw { get; set; } = 0f;
	[Property] public float WalkSpeed { get; set; } = 4f;
	[Property] public float RunSpeed { get; set; } = 7.5f;
	[Property] public float JumpSpeed { get; set; } = 5f;
	[Property] public float EyeHeight { get; set; } = 1.62f;
	[Property] public float FieldOfView { get; set; } = 80f;

	[State] public Vector3 Feet;
	[State] public Vector3 Velocity;
	[State] public float Yaw;
	[State] public float Pitch;
	[State] public int Grounded;
	[State] public int Started;

	const float Radius = 0.3f;

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;
	static Vector3 Heading( float yaw ) => new Vector3( MathF.Sin( yaw ), 0f, MathF.Cos( yaw ) );

	/// <summary>The ray scene along d from p (metres): the hit distance, or far.</summary>
	static float Cast( Vector3 p, Vector3 d, float far, out Vector3 normal )
	{
		var hit = Scene.Trace( Isl.ToSbox( p ), Isl.DirToSbox( d ), far / Isl.Inch );
		normal = hit.Hit ? Isl.DirFromSbox( hit.Normal ).Normal : new Vector3( 0f, 1f, 0f );
		return hit.Hit ? hit.Distance * Isl.Inch : far;
	}

	protected override void OnFixedUpdate()
	{
		if ( !PlanetSpace.FlatWorld() ) return;
		float dt = Time.Delta;
		if ( Started == 0 )
		{
			Started = 1;
			Feet = Start;
			Velocity = new Vector3( 0f, 0f, 0f );
			Yaw = radians( StartYaw );
			Pitch = 0f;
		}
		Yaw += -iMouseDelta.x * 0.0022f - (Key( 39 ) - Key( 37 )) * 1.6f * dt;
		Pitch = Math.Clamp( Pitch + iMouseDelta.y * 0.0022f + (Key( 38 ) - Key( 40 )) * 1.2f * dt, -1.5f, 1.5f );
		var heading = Heading( Yaw );
		var right = new Vector3( heading.z, 0f, -heading.x );
		var wish = heading * (Key( 87 ) - Key( 83 )) - right * (Key( 68 ) - Key( 65 ));
		if ( wish.Length > 1f ) wish = wish.Normal;
		float speed = Key( 16 ) > 0.5f ? RunSpeed : WalkSpeed;
		float blend = 1f - MathF.Exp( -12f * dt * (Grounded != 0 ? 1f : 0.25f) );
		Velocity.x = mix( Velocity.x, wish.x * speed, blend );
		Velocity.z = mix( Velocity.z, wish.z * speed, blend );
		Velocity.y -= 9.81f * dt;
		if ( Grounded != 0 && Key( 32 ) > 0.5f ) { Velocity.y = JumpSpeed; Grounded = 0; }
		// walls: a hip-height ray along the step slides the step along the wall
		var step = new Vector3( Velocity.x, 0f, Velocity.z ) * dt;
		float len = step.Length;
		if ( len > 1e-5f )
		{
			var dir = step / len;
			Vector3 n;
			float d = Cast( Feet + new Vector3( 0f, 0.9f, 0f ), dir, len + Radius, out n );
			if ( d < len + Radius )
			{
				var flat = new Vector3( n.x, 0f, n.z );
				if ( flat.Length > 1e-3f ) { flat = flat.Normal; step -= flat * dot( step, flat ); Velocity -= flat * dot( Velocity, flat ); }
				else step = new Vector3( 0f, 0f, 0f );
			}
		}
		Feet += step;
		Feet.y += Velocity.y * dt;
		// the ground: the first surface down from 0.6 m over the feet (steps up to that are climbed)
		float ground = WalkableDeck.FlatGround( new Vector2( Feet.x, Feet.z ), Feet.y );
		if ( Feet.y <= ground + 0.02f && Velocity.y <= 0f ) { Feet.y = ground; Velocity.y = 0f; Grounded = 1; }
		else Grounded = Feet.y - ground < 0.08f && Velocity.y <= 0f ? 1 : 0;
		if ( Feet.y < -200f ) { Feet = Start; Velocity = new Vector3( 0f, 0f, 0f ); }
	}

	protected override void OnUpdate()
	{
		if ( !PlanetSpace.FlatWorld() || Started == 0 ) return;
		var eye = Feet + new Vector3( 0f, EyeHeight, 0f );
		var forward = Heading( Yaw ) * MathF.Cos( Pitch ) + new Vector3( 0f, MathF.Sin( Pitch ), 0f );
		Camera.Set( Isl.ToSbox( eye ), PlanetSpace.CameraRotation( forward, new Vector3( 0f, 1f, 0f ) ), FieldOfView, 0.5f, 4e10f );
	}
}
