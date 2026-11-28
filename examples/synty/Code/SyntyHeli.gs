using static Sandbox.Gpu.Glsl;

/// <summary>
/// The helicopter (SM_Veh_Helicopter_01): one rigid body (the scene's dynamic box, the cabin) flown by a rotor model,
/// Battlefield's controls: W/S the collective up and down, A/D the pedals (yaw), the mouse the cyclic (mouse up is nose
/// down, mouse right rolls right), C the camera (the chase rig or the pilot's seat), L the lights, V in and out. The
/// rotor spools up over six seconds after mounting and gates everything; its thrust is MaxThrust x collective x the
/// rotor speed squared, along the disc's axis (the hull's up tilted by the cyclic, up to DiscTilt) at the hub, so a
/// tilt both pulls the craft along and, applied above the mass centre, pitches and rolls the hull the physical way;
/// a hinge-offset control moment on top gives it bite, faded as the hull nears the blades' flapping rate limit. What
/// Battlefield's model lacks and this one has: ground effect (a quarter more thrust at the skids, gone a rotor radius
/// up), translational lift (a tenth more thrust once the disc flies into clean air at speed), the main rotor's torque
/// reaction yawing the nose under power with the tail rotor trimming most of it out, the tail fin weathervaning the
/// nose into the airflow, quadratic drag by axis (a slippery nose, a slab of a side, a disc of a top), a disc that
/// unloads as it banks past knife edge, and the hull's own inertia (from the box) sizing every control and damping
/// torque, so the feel holds at any mass. Hands off the stick the attitude holds (the cyclic centres, the rates damp
/// out); past 25 degrees of bank or pitch the loaded disc's flapback pulls it back; left alone the craft levels
/// itself, the collective bleeds off and the rotor winds down. Drawn parts (Code/SyntyVehiclePart.gs, Craft 4): the
/// body with its glass, the main rotor spinning about the mast, the tail rotor about its hub. SI inside (metres,
/// Newtons, +Y up); the engine's calls take s&amp;box space (inches, +Z up).
/// </summary>
[Title( "Synty helicopter" ), Category( "Synty" ), Icon( "flight" ), Order( 29 )]
public sealed class SyntyHeli : GpuComponent
{
	[Property] public int Id { get; set; } = 7;
	/// <summary>The body box as the scene has it (model metres): its centre is the mass centre, its size sizes the inertia.</summary>
	/// <summary>Its centre sits under the rotor hub: thrust at the hub then turns the hull only through the cyclic's tilt.</summary>
	[Property] public Vector3 BodyCenter { get; set; } = new Vector3( 0f, 1.25f, -0.05f );
	[Property] public Vector3 BoxSize { get; set; } = new Vector3( 2.4f, 2.4f, 7f );
	/// <summary>The rotor hub and the tail rotor's hub (model metres).</summary>
	[Property] public Vector3 RotorHub { get; set; } = new Vector3( 0f, 3.36f, -0.05f );
	[Property] public Vector3 TailHub { get; set; } = new Vector3( -0.1f, 2.2f, -7.15f );
	[Property] public float RotorRadius { get; set; } = 6.2f;
	/// <summary>The cockpit sticks' pivots (model metres, the right one the pilot's) and how far they lean at full cyclic (degrees).</summary>
	[Property] public Vector3 StickPivotR { get; set; } = new Vector3( -0.4f, 0.91f, 2.71f );
	[Property] public Vector3 StickPivotL { get; set; } = new Vector3( 0.4f, 0.91f, 2.71f );
	[Property] public float StickThrow { get; set; } = 18f;

	// ---- the rotor
	/// <summary>Thrust at full collective and full rotor speed, as a multiple of the weight.</summary>
	[Property] public float ThrustToWeight { get; set; } = 1.35f;
	/// <summary>The rotor's spool-up time constant (seconds): nine tenths up in twice this.</summary>
	[Property] public float SpoolTime { get; set; } = 3f;
	/// <summary>How fast W raises the collective and S lowers it (per second).</summary>
	[Property] public float CollectiveRate { get; set; } = 0.35f;
	[Property] public float CollectiveDownRate { get; set; } = 0.25f;
	/// <summary>The collective the throttle eases toward hands off in the air (a hover, near enough), per second.</summary>
	[Property] public float HoverCollective { get; set; } = 0.74f;
	/// <summary>The rotor's inflow: thrust lost per m/s of climb (the induced flow grows) and gained per m/s of sink, so the
	/// vertical speed settles instead of running away (about 9 m/s up at full collective).</summary>
	[Property] public float ClimbDamping { get; set; } = 0.03f;
	/// <summary>The least collective S can leave in the air (the blades' minimum pitch): a held S sinks at about 14 m/s, not a drop.</summary>
	[Property] public float MinCollectiveAirborne { get; set; } = 0.35f;
	[Property] public float HoverEase { get; set; } = 0.25f;
	[Property] public float GroundEffect { get; set; } = 0.25f;
	[Property] public float TranslationalLift { get; set; } = 0.12f;
	/// <summary>Residual yaw torque per Newton of thrust after the tail rotor's trim (the nose drifts right under power).</summary>
	[Property] public float TorqueReaction { get; set; } = 0.02f;
	/// <summary>The service ceiling (metres above the ground): the air thins over the twenty metres above it and the
	/// rotor loses nearly half its thrust, so the craft tops out there, under the cloud ring.</summary>
	[Property] public float Ceiling { get; set; } = 60f;
	[Property] public float RotorRpm { get; set; } = 390f;
	[Property] public float TailRpmRatio { get; set; } = 5f;

	// ---- the cyclic and the pedals (rad/s^2 of the hull's inertia about each axis)
	[Property] public float DiscTilt { get; set; } = 7f;
	[Property] public float PitchAccel { get; set; } = 1.5f;
	[Property] public float RollAccel { get; set; } = 1.6f;
	[Property] public float YawAccel { get; set; } = 1.3f;
	[Property] public float PitchDamping { get; set; } = 2.5f;
	[Property] public float RollDamping { get; set; } = 3f;
	[Property] public float YawDamping { get; set; } = 1.6f;
	[Property] public float MaxPitchRate { get; set; } = 60f;
	[Property] public float MaxRollRate { get; set; } = 70f;
	/// <summary>Stick per mouse count: about 1400 counts of mouse for full pitch, 2800 for full roll.</summary>
	[Property] public float MousePitchRate { get; set; } = 0.0007f;
	[Property] public float MouseRollRate { get; set; } = 0.00035f;
	[Property] public float CyclicReturn { get; set; } = 2.5f;
	/// <summary>Flapback: beyond TrimAngle of bank or pitch the loaded disc pulls the hull level at this rate (rad/s^2 per sine).</summary>
	[Property] public float TrimAngle { get; set; } = 25f;
	[Property] public float Flapback { get; set; } = 1.6f;
	[Property] public float AutoLevel { get; set; } = 2.5f;
	/// <summary>The tail fin: yaw torque per (m/s)^2 of side slip, turning the nose into the airflow.</summary>
	[Property] public float FinArea { get; set; } = 40f;
	/// <summary>Drag areas (Cd x A, m^2) along the nose, the side and the top.</summary>
	[Property] public Vector3 DragArea { get; set; } = new Vector3( 8f, 2.6f, 20f );

	// ---- riding
	[Property] public float MountRange { get; set; } = 4f;
	[Property] public float ChaseDistance { get; set; } = 17f;
	[Property] public float ChaseHeight { get; set; } = 6f;
	[Property, Range( 0.1f, 1.5f )] public float ChasePeriod { get; set; } = 0.55f;
	[Property] public float FieldOfView { get; set; } = 70f;
	[Property] public Vector3 SeatEye { get; set; } = new Vector3( -0.45f, 1.78f, 2.05f );
	[Property] public float EnginePitch { get; set; } = 1f;

	// ---- the lights
	[Property] public Vector3 LandingLightAt { get; set; } = new Vector3( 0f, 0.55f, 3.6f );
	[Property] public float LandingLightTilt { get; set; } = 22f;
	[Property, Range( 0f, 80f )] public float LandingIntensity { get; set; } = 30f;
	[Property, Range( 1f, 200f )] public float LandingRange { get; set; } = 70f;
	[Property, Range( 0f, 1f )] public float LandingCone { get; set; } = 0.9f;
	[Property] public Vector3 NavLightAt { get; set; } = new Vector3( 1.15f, 1.2f, 1.1f );
	[Property, Range( 0f, 80f )] public float NavIntensity { get; set; } = 3f;
	[Property] public Vector3 StrobeAt { get; set; } = new Vector3( 0f, 2.75f, -6.4f );
	[Property, Range( 0f, 80f )] public float StrobeIntensity { get; set; } = 12f;

	[State] public int Mounted;
	/// <summary>Damage: the hits it takes before it dies (SyntyShells hurts it by strike and blast, a crash by its jolt over CrashJolt m/s^2
	/// at CrashDamage a unit), where it burns (model metres), seconds until it respawns where it started.</summary>
	[Property] public float MaxHealth { get; set; } = 250f;
	[Property] public Vector3 BurnAt { get; set; } = new Vector3( 0f, 2.2f, 0f );
	[Property] public float RespawnSeconds { get; set; } = 30f;
	[Property] public float CrashJolt { get; set; } = 80f;
	[Property] public float CrashDamage { get; set; } = 0.3f;
	[State] public int ToggledAt;
	[State] public int FirstPerson;
	[State] public int Lights;
	[State] public int KeyAt;
	[State] public float Rotor;
	[State] public float Collective;
	[State] public float PitchStick;
	[State] public float RollStick;
	[State] public float Altitude;
	[State] public int Grounded;
	[State] public float Speed;
	[State] public float Thrust;
	[State] public float RotorAngle;
	[State] public float TailAngle;
	[State] public int CamStarted;
	[State] public Vector3 CamPos;
	[State] public Vector3 CamVel;
	[State] public Vector3 CamAnchor;
	[State] public Vector3 CamAnchorVel;
	[State] public Vector3 EyeSmooth;
	[State] public Vector3 UpSmooth;
	[State] public int EyeStarted;
	[State] public int PartsReady;
	[State] public Vector3 HullPos;
	[State] public Vector3 HullX;
	[State] public Vector3 HullY;
	[State] public Vector3 HullZ;
	[State] public Vector3 HullVel;
	[State] public float Damage;
	[State] public int Dead;
	[State] public int DeadAt;
	[State] public int DeathSeq;
	[State] public int Burning;
	[State] public Vector3 BurnPos;
	[State] public int SpawnSet;
	[State] public Vector3 SpawnPos;
	[State] public Vector3 SpawnFwd;
	[State] public Vector3 SpawnUp;
	[State] public Vector3 VelPrev;
	[State] public int Settle;
	[State] public Vector3 HullPosPrev;
	[State] public Vector3 HullXPrev;
	[State] public Vector3 HullYPrev;
	[State] public Vector3 HullZPrev;
	[State] public float CamTraceHit;
	[State] public Vector3 CamAt;
	[State] public int LampCount;
	[State, Size( 8 )] public Vector3[] LampAt;
	[State, Size( 8 )] public Vector3[] LampDir;
	[State, Size( 8 )] public Vector4[] LampTint;
	[State, Size( 8 )] public Vector2[] LampRangeCone;

	/// <summary>The physics query slot of the altitude ray: one per helicopter by its Id (120 + Id).</summary>
	uint AltSlot => (uint)(120 + Id);

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;
	static void ForceAt( Rigidbody body, Vector3 force, Vector3 point ) => body.ApplyForceAt( Isl.DirToSbox( force ) * (1f / Isl.Inch), Isl.ToSbox( point ) );

	public float Blend() => Time.TickAlpha;
	public Vector3 DrawPos() => mix( HullPosPrev, HullPos, Blend() );
	public Vector3 DrawX() => mix( HullXPrev, HullX, Blend() ).Normal;
	public Vector3 DrawY() => mix( HullYPrev, HullY, Blend() ).Normal;
	public Vector3 DrawZ() => mix( HullZPrev, HullZ, Blend() ).Normal;
	public Rotation HullRotation() => PlanetSpace.CameraRotation( -DrawZ(), DrawY() );

	/// <summary>A part's rotation: 6 the main rotor (about the mast), 7 the tail rotor (about its hub, the model's X), 4 and 8
	/// the cockpit sticks (leaning with the cyclic: forward for nose down, right for roll right), else the body's.</summary>
	public Rotation PartRotation( int part )
	{
		var rot = HullRotation();
		if ( part == 6 ) return rot * Rotation.FromAxis( Vector3.Up, RotorAngle );
		if ( part == 7 ) return rot * Rotation.FromAxis( Vector3.Right, TailAngle );
		if ( part == 4 || part == 8 ) return rot * Rotation.FromAxis( Vector3.Right, -PitchStick * StickThrow ) * Rotation.FromAxis( Vector3.Backward, RollStick * StickThrow );
		return rot;
	}

	/// <summary>A part's place in the body's frame (model metres from the body's centre).</summary>
	public Vector3 PartLocal( int part )
	{
		if ( part == 6 ) return RotorHub - BodyCenter;
		if ( part == 7 ) return TailHub - BodyCenter;
		if ( part == 4 ) return StickPivotR - BodyCenter;
		if ( part == 8 ) return StickPivotL - BodyCenter;
		return -BodyCenter;
	}

	[Message]
	public void Hurt( float amount )
	{
		if ( Dead == 0 ) Damage += amount;
	}

	/// <summary>The pliers' work (SyntyInventory): damage taken back, not on a wreck.</summary>
	[Message]
	public void Repair( float amount )
	{
		if ( Dead == 0 ) Damage = MathF.Max( Damage - amount, 0f );
	}

	/// <summary>Whether this craft is the one the rider's V goes to (see SyntyBike.MountFree).</summary>
	bool MountFree( Vector3 feet, float mine )
	{
		foreach ( var q in Scene.All<SyntyVehicle>() ) { if ( q.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( q.WorldPosition ) ); if ( d < q.MountRange && d < mine ) return false; }
		foreach ( var b in Scene.All<SyntyBike>() ) { if ( b.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( b.WorldPosition ) ); if ( d < b.MountRange && d < mine ) return false; }
		foreach ( var j in Scene.All<SyntyJetSki>() ) { if ( j.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( j.WorldPosition ) ); if ( d < j.MountRange && d < mine ) return false; }
		foreach ( var s in Scene.All<SyntyBoat>() ) { if ( s.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( s.WorldPosition ) ); if ( d < s.MountRange && d < mine ) return false; }
		foreach ( var h in Scene.All<SyntyHeli>() ) { if ( h.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( h.WorldPosition ) ); if ( d < h.MountRange && (d < mine || (d == mine && h.Id < Id)) && h.Id != Id ) return false; }
		foreach ( var pl in Scene.All<SyntyPlane>() ) { if ( pl.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( pl.WorldPosition ) ); if ( d < pl.MountRange && (d < mine || (d == mine && pl.Id < Id)) && pl.Id != Id ) return false; }
		foreach ( var tk in Scene.All<SyntyTank>() ) { if ( tk.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( tk.WorldPosition ) ); if ( d < tk.MountRange && d < mine ) return false; }
		foreach ( var jt in Scene.All<SyntyJet>() ) { if ( jt.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( jt.WorldPosition ) ); if ( d < jt.MountRange && d < mine ) return false; }
		return true;
	}

	/// <summary>A control torque faded as the hull's rate along its axis nears the blades' flapping limit (a recovery, against the rate, passes whole).</summary>
	static float RateCap( float torque, float rate, float maxRate )
	{
		if ( torque == 0f || (torque > 0f) != (rate > 0f) ) return torque;
		float shoulder = MathF.Max( maxRate * 0.2f, 0.02f );
		return torque * clamp( 1f - (MathF.Abs( rate ) - maxRate) / shoulder, 0f, 1f );
	}

	protected override void OnFixedUpdate()
	{
		var body = Rigidbody;
		if ( !body.IsValid() ) return;
		float dt = Time.Delta;
		int tick = (int)Time.Tick;
		var rot = body.Rotation;
		var P = Isl.FromSbox( body.Position );
		var V = Isl.DirFromSbox( body.Velocity ) * Isl.Inch;
		var W = Isl.DirFromSbox( body.AngularVelocity );
		var axX = Isl.DirFromSbox( rot * Vector3.Right );
		var axY = Isl.DirFromSbox( rot * Vector3.Up );
		var axZ = Isl.DirFromSbox( rot * Vector3.Backward );
		float mass = MathF.Max( body.Mass, 1f );
		float g = 9.81f;
		Speed = V.Length;
		// the hull's inertia about its axes, from the box: every control and damping torque is sized by it
		var s = BoxSize;
		float Ipitch = mass / 12f * (s.y * s.y + s.z * s.z), Iyaw = mass / 12f * (s.x * s.x + s.z * s.z), Iroll = mass / 12f * (s.x * s.x + s.y * s.y);

		// the altitude: last tick's ray from the mass centre straight down, measured from the skids
		var hit = Physics.Result( AltSlot );
		Altitude = hit.Hit ? MathF.Max( hit.Distance * Isl.Inch - BoxSize.y * 0.5f, 0f ) : 500f;
		Physics.RaycastAt( AltSlot, Isl.ToSbox( P ), Isl.DirToSbox( new Vector3( 0f, -1f, 0f ) ), 500f / Isl.Inch, body );
		Grounded = Altitude < 0.2f && Speed < 2.5f ? 1 : 0;

		// mounting and the keys
		var walker = Scene.First<FlatWalker>();
		bool press = sgKeyPressed( Keys.V ) > 0.5f && tick - ToggledAt > 12;
		if ( SpawnSet == 0 ) { SpawnSet = 1; SpawnPos = P; SpawnFwd = axZ; SpawnUp = axY; }
		if ( Dead == 0 && Damage >= MaxHealth )
		{
			Dead = 1; DeadAt = tick; DeathSeq++; Lights = 0;
			if ( Mounted != 0 )
			{
				Mounted = 0; ToggledAt = tick;
				walker.Dismount( P + axX * 2.3f - new Vector3( 0f, BodyCenter.y - 0.1f, 0f ), axZ );
				walker.Shove( new Vector3( 0f, 5f, 0f ) + axX * 4f );
			}
		}
		if ( Dead != 0 && (float)(tick - DeadAt) * dt > RespawnSeconds )
		{
			Dead = 0; Damage = 0f; Settle = 3;
			body.SetTransform( Isl.ToSbox( SpawnPos ), PlanetSpace.CameraRotation( -SpawnFwd, SpawnUp ) );
			body.SetVelocity( Vector3.Zero, Vector3.Zero );
			Collective = 0f; Rotor = 0f; PitchStick = 0f; RollStick = 0f;
		}
		if ( Settle > 0 ) Settle--;
		float hurt01 = clamp( Damage / MaxHealth, 0f, 1f );
		Burning = Dead != 0 ? ((float)(tick - DeadAt) * dt < 20f ? 2 : 1) : hurt01 > 0.8f ? 2 : hurt01 > 0.5f ? 1 : 0;
		BurnPos = P + axX * BurnAt.x + axY * (BurnAt.y - BodyCenter.y) + axZ * BurnAt.z;
		if ( Mounted == 0 )
		{
			if ( press && Dead == 0 && walker.IsValid() && walker.Mounted == 0 && walker.Feet.Distance( P ) < MountRange && MountFree( walker.Feet, walker.Feet.Distance( P ) ) ) { Mounted = 1; ToggledAt = tick; CamStarted = 0; walker.Mount(); }
		}
		else if ( press )
		{
			Mounted = 0;
			ToggledAt = tick;
			walker.Dismount( P + axX * 2.3f - new Vector3( 0f, BodyCenter.y - 0.1f, 0f ), axZ );
		}
		if ( Mounted != 0 && tick - KeyAt > 12 )
		{
			if ( sgKeyPressed( Keys.C ) > 0.5f ) { FirstPerson = 1 - FirstPerson; KeyAt = tick; CamStarted = 0; }
			if ( sgKeyPressed( Keys.L ) > 0.5f ) { Lights = 1 - Lights; KeyAt = tick; }
		}

		// the rotor spools up while flown, winds down when left
		Rotor += ((Mounted != 0 && Dead == 0 ? 1f : 0f) - Rotor) * (1f - MathF.Exp( -dt * (Mounted != 0 ? 1f / SpoolTime : 0.25f) ));
		float rotorOn = clamp( Rotor, 0f, 1f );

		// the collective: W up, S down; hands off it eases toward a hover in the air, toward nothing on the ground or when left
		float collIn = Mounted != 0 ? Key( 87 ) - Key( 83 ) : 0f;
		if ( MathF.Abs( collIn ) > 0.01f ) Collective += collIn * (collIn > 0f ? CollectiveRate : CollectiveDownRate) * dt;
		else
		{
			float target = Mounted != 0 && Altitude > 0.4f ? HoverCollective : 0f;
			Collective += (target - Collective) * (1f - MathF.Exp( -dt * (Mounted != 0 ? HoverEase : 2f) ));
		}
		Collective = clamp( Collective, Mounted != 0 && Altitude > 0.4f && Grounded == 0 ? MinCollectiveAirborne : 0f, 1f );
		if ( Dead != 0 ) Collective = 0f;

		// the cyclic: the mouse deflects the stick, which centres on its own; the pedals are A/D
		float yawIn = 0f;
		if ( Mounted != 0 && rotorOn > 0.5f )
		{
			PitchStick = clamp( PitchStick - iMouseDelta.y * MousePitchRate, -1f, 1f );    // the engine's mouse y is up: mouse up is nose down, mouse down nose up
			RollStick = clamp( RollStick + iMouseDelta.x * MouseRollRate, -1f, 1f );      // mouse right: roll right
			float centre = 1f - MathF.Exp( -dt * CyclicReturn );
			if ( MathF.Abs( iMouseDelta.y ) < 0.5f ) PitchStick -= PitchStick * centre;
			if ( MathF.Abs( iMouseDelta.x ) < 0.5f ) RollStick -= RollStick * centre;
			yawIn = Key( 65 ) - Key( 68 );
		}
		else { PitchStick = 0f; RollStick = 0f; }

		// the attitude: pitch (nose up positive) and roll (right down positive, right-handed about the nose like the rates)
		var flatZ = new Vector3( axZ.x, 0f, axZ.z );
		flatZ = flatZ.Length > 0.05f ? flatZ.Normal : new Vector3( 0f, 0f, 1f );
		var flatX = new Vector3( flatZ.z, 0f, -flatZ.x );
		float pitch = MathF.Asin( clamp( axZ.y, -1f, 1f ) );
		float roll = MathF.Atan2( -dot( axY, flatX ), MathF.Max( axY.y, -0.999f ) );
		float upright = axY.y;
		float discLoad = clamp( (upright + 0.35f) / 1.35f, 0f, 1f );          // 1 upright, a third at knife edge, nothing inverted
		float authority = 0.35f + 0.65f * clamp( (upright + 0.2f) / 1.2f, 0f, 1f );

		// the thrust: along the disc's axis (the hull's up, tilted by the cyclic), at the hub
		float tiltP = -PitchStick * radians( DiscTilt ), tiltR = -RollStick * radians( DiscTilt );   // nose-down stick tilts the disc forward, right stick to the right
		var discAxis = (axY + axZ * MathF.Tan( tiltP ) + axX * MathF.Tan( tiltR )).Normal;
		float vFwd = dot( V, axZ ), vSide = dot( V, axX ), vUp = dot( V, axY );
		float ge = 1f + GroundEffect * (1f - smoothstep( 0f, RotorRadius, Altitude ));
		float etl = 1f + TranslationalLift * smoothstep( 5f, 20f, MathF.Abs( vFwd ) );
		float thin = 1f - 0.45f * smoothstep( Ceiling - 5f, Ceiling + 15f, P.y );
		float inflow = clamp( 1f - ClimbDamping * vUp, 0.6f, 1.8f );
		Thrust = ThrustToWeight * mass * g * Collective * rotorOn * rotorOn * discLoad * ge * etl * thin * inflow;
		var hub = P + axX * (RotorHub.x - BodyCenter.x) + axY * (RotorHub.y - BodyCenter.y) + axZ * (RotorHub.z - BodyCenter.z);
		if ( Thrust > 1f ) ForceAt( body, discAxis * Thrust, hub );

		// the control moments: the hinge offset's, faded at the flapping rate limit; the pedals; the damping of every rate
		float ratePitch = dot( W, axX ), rateRoll = dot( W, axZ ), rateYaw = dot( W, axY );
		float tPitch = RateCap( -Ipitch * PitchAccel * PitchStick * rotorOn * authority, ratePitch, radians( MaxPitchRate ) );
		float tRoll = RateCap( Iroll * RollAccel * RollStick * rotorOn * authority, rateRoll, radians( MaxRollRate ) );
		float tYaw = Iyaw * YawAccel * yawIn * rotorOn;
		tPitch -= Ipitch * PitchDamping * ratePitch;
		tRoll -= Iroll * RollDamping * rateRoll;
		tYaw -= Iyaw * YawDamping * rateYaw;
		// the flapback: past the trim window the loaded disc pulls the hull level; left alone it levels itself outright
		float onsetR = clamp( (MathF.Abs( roll ) - radians( TrimAngle )) / radians( 30f ), 0f, 1f );
		float onsetP = clamp( (MathF.Abs( pitch ) - radians( TrimAngle )) / radians( 30f ), 0f, 1f );
		tRoll -= Iroll * Flapback * MathF.Sin( roll ) * discLoad * rotorOn * onsetR;
		tPitch += Ipitch * Flapback * MathF.Sin( pitch ) * discLoad * rotorOn * onsetP;
		if ( Mounted == 0 && Dead == 0 && rotorOn > 0.3f )
		{
			tRoll -= Iroll * AutoLevel * roll * rotorOn;
			tPitch += Ipitch * AutoLevel * pitch * rotorOn;
		}
		// the torque reaction under power (the nose drifts right) and the fin weathervaning the nose into the airflow
		tYaw -= Thrust * TorqueReaction;
		tYaw += FinArea * vSide * MathF.Abs( vSide ) * 0.5f + FinArea * vSide * MathF.Abs( vFwd ) * 0.5f;
		var tq = axX * tPitch + axZ * tRoll + axY * tYaw;
		body.ApplyTorque( Isl.DirToSbox( tq ) * (1f / (Isl.Inch * Isl.Inch)) );

		// the drag, by axis: the nose slips through, the side and the top do not
		var drag = axZ * (-0.6f * DragArea.z * vFwd * MathF.Abs( vFwd )) + axX * (-0.6f * DragArea.x * vSide * MathF.Abs( vSide )) + axY * (-0.6f * DragArea.y * vUp * MathF.Abs( vUp ));
		body.ApplyForce( Isl.DirToSbox( drag ) * (1f / Isl.Inch) );
		// on the skids: held still (the ground's friction, the skids' spread)
		if ( Grounded != 0 && Thrust < mass * g * 0.9f )
		{
			var hold = new Vector3( V.x, 0f, V.z ) * (-mass * 3f);
			body.ApplyForce( Isl.DirToSbox( hold ) * (1f / Isl.Inch) );
			body.ApplyTorque( Isl.DirToSbox( new Vector3( 0f, -W.y * Iyaw * 4f, 0f ) ) * (1f / (Isl.Inch * Isl.Inch)) );
		}

		// the rotors turn with the rotor speed
		RotorAngle += rotorOn * RotorRpm * 6f * dt; RotorAngle -= 360f * floor( RotorAngle / 360f );
		TailAngle += rotorOn * RotorRpm * TailRpmRatio * 6f * dt; TailAngle -= 360f * floor( TailAngle / 360f );

		// the sound: the rotor loop, winding up with the blades, loaded by the collective
		if ( rotorOn > 0.02f )
			Sound.Loop( 30, 2, Isl.ToSbox( P ), rotorOn * (0.25f + 0.55f * rotorOn + 0.2f * Collective), EnginePitch * (0.5f + 0.8f * rotorOn + 0.1f * Collective), 4000f );

		// the pose, the lamps
		if ( PartsReady == 0 ) { HullPosPrev = P; HullXPrev = axX; HullYPrev = axY; HullZPrev = axZ; }
		else { HullPosPrev = HullPos; HullXPrev = HullX; HullYPrev = HullY; HullZPrev = HullZ; }
		float jolt = (V - VelPrev).Length / dt;
		VelPrev = V;
		if ( SpawnSet != 0 && Settle == 0 && Dead == 0 && jolt > CrashJolt ) Damage += (jolt - CrashJolt) * CrashDamage;
		HullPos = P; HullX = axX; HullY = axY; HullZ = axZ; HullVel = V;
		int n = 0;
		if ( Lights != 0 )
		{
			var beam = (axZ * MathF.Cos( radians( LandingLightTilt ) ) - axY * MathF.Sin( radians( LandingLightTilt ) )).Normal;
			LampAt[n] = P + axX * (LandingLightAt.x - BodyCenter.x) + axY * (LandingLightAt.y - BodyCenter.y) + axZ * (LandingLightAt.z - BodyCenter.z); LampDir[n] = beam;
			LampTint[n] = new Vector4( 1f, 0.97f, 0.9f, LandingIntensity ); LampRangeCone[n] = new Vector2( LandingRange, LandingCone ); n++;
			for ( int side = 0; side < 2; side++ )
			{
				float sx = side == 0 ? 1f : -1f;   // +X is the left side: red to port, green to starboard
				LampAt[n] = P + axX * (sx * NavLightAt.x - BodyCenter.x) + axY * (NavLightAt.y - BodyCenter.y) + axZ * (NavLightAt.z - BodyCenter.z); LampDir[n] = Vector3.Zero;
				LampTint[n] = side == 0 ? new Vector4( 1f, 0.1f, 0.08f, NavIntensity ) : new Vector4( 0.1f, 1f, 0.2f, NavIntensity ); LampRangeCone[n] = new Vector2( 4f, 0f ); n++;
			}
			bool strobe = fract( Time.Now * 1.1f ) < 0.08f;
			if ( strobe )
			{
				LampAt[n] = P + axX * (StrobeAt.x - BodyCenter.x) + axY * (StrobeAt.y - BodyCenter.y) + axZ * (StrobeAt.z - BodyCenter.z); LampDir[n] = Vector3.Zero;
				LampTint[n] = new Vector4( 1f, 1f, 1f, StrobeIntensity ); LampRangeCone[n] = new Vector2( 8f, 0f ); n++;
			}
		}
		LampCount = n;
		PartsReady = 1;
	}

	protected override void OnUpdate()
	{
		GameObject.Visible = false;
		if ( Mounted == 0 || PartsReady == 0 ) return;
		float dt = Time.Delta;
		var P = DrawPos();
		var axX = DrawX(); var axY = DrawY(); var axZ = DrawZ();
		float pull = clamp( Speed / 50f, 0f, 1f );
		if ( FirstPerson != 0 )
		{
			// the pilot's seat: the view fixed to the hull (the mouse is the cyclic), the eye's offset eased
			var eye = P + axX * (SeatEye.x - BodyCenter.x) + axY * (SeatEye.y - BodyCenter.y) + axZ * (SeatEye.z - BodyCenter.z);
			var eyeOff = eye - P;
			if ( EyeStarted == 0 ) { EyeSmooth = eyeOff; UpSmooth = axY; EyeStarted = 1; }
			float ease = 1f - MathF.Exp( -30f * dt );
			EyeSmooth = mix( EyeSmooth, eyeOff, ease );
			UpSmooth = mix( UpSmooth, axY, ease ).Normal;
			Camera.Set( Isl.ToSbox( P + EyeSmooth + SyntyShells.Shake( P + EyeSmooth ) ), PlanetSpace.CameraRotation( axZ, UpSmooth ), FieldOfView + 8f * pull, 0.1f, 4e10f );
			return;
		}
		EyeStarted = 0;
		// the chase rig: behind and above along the hull's heading, both springs led by the hull's velocity
		var flat = new Vector3( axZ.x, 0f, axZ.z );
		flat = flat.Length > 0.05f ? flat.Normal : new Vector3( 0f, 0f, 1f );
		float w = 6.2831853f / MathF.Max( ChasePeriod, 0.05f ), k = w * w, c = 2f * w;
		var lead = HullVel * (2f / w);
		var anchorT = P + new Vector3( 0f, 1.5f, 0f ) + lead;
		if ( CamStarted == 0 )
		{
			CamAnchor = anchorT; CamAnchorVel = Vector3.Zero;
			CamPos = anchorT - flat * ChaseDistance + new Vector3( 0f, ChaseHeight - 1.5f, 0f ); CamVel = Vector3.Zero;
			CamStarted = 1;
		}
		CamAnchorVel += (k * (anchorT - CamAnchor) - c * CamAnchorVel) * dt;
		CamAnchor += CamAnchorVel * dt;
		var target = CamAnchor - flat * (ChaseDistance + 6f * pull) + new Vector3( 0f, ChaseHeight - 1.5f + 2f * pull, 0f ) + lead;
		CamVel += (k * (target - CamPos) - c * CamVel) * dt;
		CamPos += CamVel * dt;
		// the clearance trace starts above the rotor disc and ignores the craft's own reach (the blades, the tail boom)
		var traceFrom = CamAnchor + new Vector3( 0f, 3.5f, 0f );
		var toCam = CamPos - traceFrom;
		float len = toCam.Length;
		var at = CamPos;
		if ( len > 0.1f )
		{
			var trace = Scene.Trace( Isl.ToSbox( traceFrom ), Isl.DirToSbox( toCam / len ), (len + 0.7f) / Isl.Inch );
			float hitAt = trace.Distance * Isl.Inch;
			if ( trace.Hit && hitAt > 9f && hitAt < len + 0.7f ) at = traceFrom + toCam / len * MathF.Max( hitAt - 0.7f, 9f );
			CamTraceHit = trace.Hit ? hitAt : -1f;
		}
		CamAt = at;
		var look = CamAnchor - at;
		Camera.Set( Isl.ToSbox( at + SyntyShells.Shake( at ) ), PlanetSpace.CameraRotation( look.Normal, new Vector3( 0f, 1f, 0f ) ), FieldOfView + 8f * pull, 0.5f, 4e10f );
	}
}
