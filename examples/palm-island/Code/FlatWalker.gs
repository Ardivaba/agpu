using static Sandbox.Gpu.Glsl;

/// <summary>
/// A first-person walker for flat worlds (the Synty projects have no planet: PlanetSpace.FlatWorld): WASD, Shift to
/// run, Space to jump, the mouse (or the arrow keys) to look. Positions are world metres, +Y up. The ground is the ray
/// scene's first surface under the feet (steps up to 0.6 m are climbed), and a hip-height ray along each step stops
/// at walls and slides along them.
/// </summary>
[Title( "Flat walker" ), Category( "Synty" ), Icon( "directions_walk" ), Order( 20 )]
public sealed class FlatWalker : GpuComponent
{
	[Property] public Vector3 Start { get; set; } = new Vector3( 0f, 1f, 0f );
	/// <summary>Degrees; 0 looks along +Z, 90 along +X.</summary>
	[Property] public float StartYaw { get; set; } = 0f;
	/// <summary>Degrees; positive looks down.</summary>
	[Property] public float StartPitch { get; set; } = 0f;
	[Property] public float WalkSpeed { get; set; } = 4f;
	[Property] public float RunSpeed { get; set; } = 7.5f;
	[Property] public float JumpSpeed { get; set; } = 5f;
	[Property] public float EyeHeight { get; set; } = 1.62f;
	[Property] public float FieldOfView { get; set; } = 80f;
	/// <summary>The sea's level (metres): with the chest under it the walker swims (the look direction, Space up, Ctrl down).</summary>
	[Property] public float SeaLevel { get; set; } = 0f;
	[Property] public float SwimSpeed { get; set; } = 2.2f;

	[State] public Vector3 Feet;
	[State] public Vector3 Velocity;
	[State] public float Yaw;
	[State] public float Pitch;
	[State] public int Grounded;
	[State] public int Started;
	/// <summary>Riding the quad (SyntyVehicle): the walker's own movement and camera are off until it is put down.</summary>
	[State] public int Mounted;
	/// <summary>The footprints (read by SyntyTrails): the stride walked since the last print, the print's place and heading,
	/// a count that moves on with every print, which foot it was.</summary>
	[State] public float Stride;
	[State] public Vector3 FootAt;
	[State] public Vector3 FootDir;
	[State] public int FootStamp;
	[State] public int FootSide;

	const float Radius = 0.3f;

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;
	static Vector3 Heading( float yaw ) => new Vector3( MathF.Sin( yaw ), 0f, MathF.Cos( yaw ) );

	/// <summary>The vehicle's mount: the walker rides (SyntyVehicle drives the camera).</summary>
	[Message]
	public void Mount() { Mounted = 1; Velocity = new Vector3( 0f, 0f, 0f ); }

	/// <summary>A blast's shove (SyntyShells): a change of velocity, m/s.</summary>
	[Message]
	public void Shove( Vector3 dv )
	{
		if ( Mounted != 0 ) return;
		Velocity += dv;
		Grounded = 0;
	}

	/// <summary>A shot's recoil (SyntyGun): the view climbs and drifts aside, radians.</summary>
	[Message]
	public void Recoil( float up, float aside )
	{
		Pitch = Math.Clamp( Pitch + up, -1.5f, 1.5f );
		Yaw += aside;
	}

	/// <summary>Back at the start (SyntyVitals, at no health).</summary>
	[Message]
	public void Respawn()
	{
		Feet = Start;
		Velocity = new Vector3( 0f, 0f, 0f );
		Yaw = radians( StartYaw );
		Pitch = radians( StartPitch );
	}

	/// <summary>The vehicle's dismount: the walker stands at feet looking along heading.</summary>
	[Message]
	public void Dismount( Vector3 feet, Vector3 heading )
	{
		Mounted = 0;
		Feet = feet;
		Velocity = new Vector3( 0f, 0f, 0f );
		Yaw = atan( heading.x, heading.z );
		Pitch = 0f;
	}

	/// <summary>The ray scene along d from p (metres): the hit distance, or far.</summary>
	static float Cast( Vector3 p, Vector3 d, float far, out Vector3 normal )
	{
		var hit = Scene.Trace( Isl.ToSbox( p ), Isl.DirToSbox( d ), far / Isl.Inch );
		normal = hit.Hit ? Isl.DirFromSbox( hit.Normal ).Normal : new Vector3( 0f, 1f, 0f );
		float distance = hit.Hit ? hit.Distance * Isl.Inch : far;
		Vector3 glassNormal;
		float glassDistance = PalmWindow.Cast( p, d, distance, out glassNormal );
		if ( glassDistance < distance ) { normal = glassNormal; distance = glassDistance; }
		float doorDistance = PalmDoor.Cast( p, d, distance, out glassNormal );
		if ( doorDistance < distance ) { normal = glassNormal; distance = doorDistance; }
		float liftDistance = PalmLift.Cast( p, d, distance, out glassNormal );
		if ( liftDistance < distance ) { normal = glassNormal; distance = liftDistance; }
		return distance;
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
			Pitch = radians( StartPitch );
		}
		if ( Mounted != 0 ) return;   // riding: the vehicle moves and looks
		Feet = PalmLift.Carry( Feet, Grounded );
		var fx = Scene.First<SyntyEffects>();
		if ( fx.IsValid() && fx.Open ) return;   // the effects panel (F1) has the keys: stand still
		var pack = Scene.First<SyntyInventory>();
		if ( pack.IsValid() && pack.Open ) return;
		Yaw += -iMouseDelta.x * 0.0022f - (Key( 39 ) - Key( 37 )) * 1.6f * dt;
		Pitch = Math.Clamp( Pitch + iMouseDelta.y * 0.0022f + (Key( 38 ) - Key( 40 )) * 1.2f * dt, -1.5f, 1.5f );
		var heading = Heading( Yaw );
		var right = new Vector3( heading.z, 0f, -heading.x );
		float waterLevel = SeaLevel;
		foreach ( var water in Scene.All<SyntySea>() )
			if ( water.Bounded && water.Contains( new Vector2( Feet.x, Feet.z ) ) ) waterLevel = MathF.Max( waterLevel, water.Level );
		bool swimming = Feet.y + 1.1f < waterLevel;
		if ( swimming )
		{
			// swimming: along the look direction, Space up, Ctrl down, a slow drift up at rest, the water's drag
			var look = heading * MathF.Cos( Pitch ) + new Vector3( 0f, MathF.Sin( Pitch ), 0f );
			var swim = look * (Key( 87 ) - Key( 83 )) - right * (Key( 68 ) - Key( 65 )) + new Vector3( 0f, Key( 32 ) - Key( 17 ), 0f );
			if ( swim.Length > 1f ) swim = swim.Normal;
			float swimBlend = 1f - MathF.Exp( -3f * dt );
			Velocity = mix( Velocity, swim * SwimSpeed + new Vector3( 0f, 0.15f, 0f ), swimBlend );
			Grounded = 0;
		}
		else
		{
			var wish = heading * (Key( 87 ) - Key( 83 )) - right * (Key( 68 ) - Key( 65 ));
			if ( wish.Length > 1f ) wish = wish.Normal;
			// what is carried (SyntyInventory): slower over a light load, no running at a full one
			float load = pack.IsValid() ? Math.Clamp( (pack.Weight - SyntyInventory.LightLoad) / (SyntyInventory.FullLoad - SyntyInventory.LightLoad), 0f, 1f ) : 0f;
			var vitals = Scene.First<SyntyVitals>();
			bool winded = vitals.IsValid() && vitals.Winded != 0;
			// somebody dragged along (RagdollPlay) is heavy: no running, and well under a walk
			var hands = Scene.First<RagdollPlay>();
			bool drags = hands.IsValid() && hands.Drags;
			float speed = (Key( 16 ) > 0.5f && load < 1f && !winded && !drags ? RunSpeed : WalkSpeed) * (1f - 0.35f * load) * (drags ? hands.DragPace : 1f);
			float blend = 1f - MathF.Exp( -12f * dt * (Grounded != 0 ? 1f : 0.25f) );
			Velocity.x = mix( Velocity.x, wish.x * speed, blend );
			Velocity.z = mix( Velocity.z, wish.z * speed, blend );
			Velocity.y -= 9.81f * dt;
			if ( Grounded != 0 && Key( 32 ) > 0.5f ) { Velocity.y = JumpSpeed * (1f - 0.3f * load); Grounded = 0; }
		}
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
		if ( swimming ) { if ( Feet.y < ground + 0.3f ) { Feet.y = ground + 0.3f; Velocity.y = MathF.Max( Velocity.y, 0f ); } }
		else if ( Feet.y <= ground + 0.02f && Velocity.y <= 0f ) { Feet.y = ground; Velocity.y = 0f; Grounded = 1; }
		float liftCeiling = PalmLift.HeadLimit( Feet, EyeHeight );
		if ( Feet.y > liftCeiling ) { Feet.y = liftCeiling; Velocity.y = min( Velocity.y, 0f ); }
		// footprints: one every 0.7 m walked on the ground, left and right of the line, for SyntyTrails
		if ( Grounded != 0 && !swimming && len > 1e-4f )
		{
			Stride += len;
			if ( Stride > 0.7f )
			{
				Stride -= 0.7f;
				FootSide = 1 - FootSide;
				FootAt = Feet + right * (FootSide == 0 ? -0.16f : 0.16f);
				FootDir = heading;
				FootStamp++;
			}
		}
		else Grounded = Feet.y - ground < 0.08f && Velocity.y <= 0f ? 1 : 0;
		if ( Feet.y < -200f ) { Feet = Start; Velocity = new Vector3( 0f, 0f, 0f ); }
	}

	protected override void OnUpdate()
	{
		if ( !PlanetSpace.FlatWorld() || Started == 0 || Mounted != 0 ) return;   // riding: the vehicle's camera
		// the gun in the hands (SyntyGun) moves the view too: a shot's punch and roll, the breath of field of view, the steps
		var gun = Scene.First<SyntyGun>();
		bool armed = gun.IsValid() && gun.Weapon >= 0;
		float pitch = Math.Clamp( Pitch + (armed ? gun.Punch.x : 0f), -1.55f, 1.55f ), yaw = Yaw + (armed ? gun.Punch.y : 0f);
		var eye = Feet + new Vector3( 0f, EyeHeight + (gun.IsValid() ? gun.HeadBob : 0f), 0f );
		var forward = Heading( yaw ) * MathF.Cos( pitch ) + new Vector3( 0f, MathF.Sin( pitch ), 0f );
		var side = new Vector3( MathF.Cos( yaw ), 0f, -MathF.Sin( yaw ) );
		float roll = armed ? gun.PunchRoll : 0f;
		var upward = new Vector3( 0f, MathF.Cos( roll ), 0f ) + side * MathF.Sin( roll );
		float zoom = gun.IsValid() ? gun.Aim * gun.AimZoom - (armed ? gun.PunchFov : 0f) : 0f;
		Camera.Set( Isl.ToSbox( eye + SyntyShells.Shake( eye ) ), PlanetSpace.CameraRotation( forward, upward ), FieldOfView - zoom, 0.5f, 4e10f );
	}
}
