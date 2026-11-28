using static Sandbox.Gpu.Glsl;

/// <summary>
/// The floatplane (SM_Veh_Plane_01): one rigid body (the scene's dynamic box about the floats, its collision category
/// bit 15 set so Code/SyntyBuoyancy.gs leaves it to its own water model) flown by a proper aeroplane model and floated
/// by proper floats, so it takes off from and lands on the water the way the real thing does. Battlefield's controls:
/// W/S the throttle up and down, A/D the rudder (the water rudders on the floats below taxiing speed, the fin's rudder
/// in the air), the mouse the stick (mouse up is nose down, mouse right rolls right), C the chase rig or the pilot's
/// seat, L the lights, V in and out onto the left float.
///
/// The air: the standard stability-derivative model of a light aeroplane in body axes (Nelson's general aviation set:
/// the lift, drag, side force and the roll, pitch and yaw moments as coefficients in the angle of attack, the
/// sideslip, the three rates and the three control deflections, all at the mass centre), which is stable the way the
/// real one is: the pitch stiffness Cm-alpha, the weathercock Cn-beta, the dihedral Cl-beta, the damping of every
/// rate. On top, the wing's stall: past 16 degrees the lift eases into a flat plate's over 12 degrees, the drag grows,
/// and the pitching moment breaks nose down, so a stall drops the nose and recovers. The propeller's thrust along the
/// nose, its power's over the airspeed (180 kW, 6 kN standing still); the engine's torque rolling it a touch. The water: four points on the floats (each float's bow and stern) that each carry a quarter of
/// the floats' plan area: hydrostatic lift by their depth (the plane sits 0.23 m in at rest), heave damping, planing
/// lift by their speed squared and depth (the floats rise onto the step as it accelerates, the drag falls away), skin
/// and form drag along the keel and a keel's worth of resistance sideways, so it weathercocks and tracks on the water,
/// and the water rudders. Lift off comes when the wing carries the weight, about 27 m/s with the nose raised; a landing
/// is flown onto the water the same way in reverse. Drawn parts (Code/SyntyVehiclePart.gs, Craft 5): the body with
/// its floats, doors and see-through glass, the propeller, the two ailerons, the two elevators and the rudder swinging
/// with the controls, the two yokes turning with the roll. SI inside (metres, Newtons, +Y up); the engine's calls take
/// s&amp;box space (inches, +Z up).
/// </summary>
[Title( "Synty floatplane" ), Category( "Synty" ), Icon( "flight_takeoff" ), Order( 30 )]
public sealed class SyntyPlane : GpuComponent
{
	[Property] public int Id { get; set; } = 8;
	/// <summary>The body box as the scene has it (model metres): a slab about the floats, its centre the mass centre.</summary>
	[Property] public Vector3 BodyCenter { get; set; } = new Vector3( 0f, -0.21f, 0.2f );
	[Property] public Vector3 BoxSize { get; set; } = new Vector3( 3.8f, 0.5f, 7.8f );

	// ---- the airframe: the wing's geometry, the stall, and the stability and control derivatives (per radian, body axes,
	// Nelson's general aviation airplane set), every force and moment at the mass centre
	[Property] public float WingArea { get; set; } = 16f;
	[Property] public float Span { get; set; } = 13.6f;
	[Property] public float Oswald { get; set; } = 0.8f;
	[Property] public float StallAngle { get; set; } = 16f;
	/// <summary>The nose-down pitching moment the stalled wing adds (the stall break), fully in 12 degrees past the stall.</summary>
	[Property] public float StallBreak { get; set; } = 0.25f;
	[Property] public float CL0 { get; set; } = 0.307f;
	[Property] public float CLa { get; set; } = 4.41f;
	[Property] public float CLq { get; set; } = 3.9f;
	[Property] public float CLde { get; set; } = 0.43f;
	[Property] public float CD0 { get; set; } = 0.065f;
	[Property] public float Cm0 { get; set; } = 0.05f;
	[Property] public float Cma { get; set; } = -0.613f;
	[Property] public float Cmq { get; set; } = -19.7f;
	[Property] public float Cmde { get; set; } = -1.122f;
	[Property] public float CYb { get; set; } = -0.393f;
	[Property] public float CYdr { get; set; } = 0.187f;
	[Property] public float Clb { get; set; } = -0.0923f;
	[Property] public float Clp { get; set; } = -0.484f;
	[Property] public float Clr { get; set; } = 0.0798f;
	[Property] public float Clda { get; set; } = 0.229f;
	[Property] public float Cldr { get; set; } = 0.0147f;
	[Property] public float Cnb { get; set; } = 0.0587f;
	[Property] public float Cnp { get; set; } = -0.0278f;
	[Property] public float Cnr { get; set; } = -0.0937f;
	[Property] public float Cnda { get; set; } = -0.0216f;
	[Property] public float Cndr { get; set; } = -0.0645f;
	[Property] public float ElevatorMax { get; set; } = 20f;
	[Property] public float AileronMax { get; set; } = 20f;
	[Property] public float RudderMax { get; set; } = 25f;
	/// <summary>The propeller's hub (model metres): the thrust's station along the nose.</summary>
	[Property] public Vector3 PropAt { get; set; } = new Vector3( 0f, 1.81f, 3.66f );

	// ---- the engine
	[Property] public float StaticThrust { get; set; } = 7000f;
	[Property] public float EnginePower { get; set; } = 200000f;
	[Property] public float PropEfficiency { get; set; } = 0.8f;
	[Property] public float EngineTorque { get; set; } = 350f;
	[Property] public float ThrottleRate { get; set; } = 0.5f;

	// ---- the floats
	/// <summary>The floats' keels: half their spread, their bottom, half the step points' spread fore and aft (model metres).</summary>
	[Property] public float FloatX { get; set; } = 1.3f;
	[Property] public float FloatY { get; set; } = -0.46f;
	[Property] public float FloatZ { get; set; } = 2.8f;
	/// <summary>Plan area a point carries (m^2), the depth a point's lift saturates at, the heave damping (N per m/s).</summary>
	[Property] public float FloatPointArea { get; set; } = 1.2f;
	[Property] public float FloatDepth { get; set; } = 0.8f;
	[Property] public float HeaveDamping { get; set; } = 2000f;
	[Property] public float PlaningLift { get; set; } = 0.012f;
	/// <summary>The step: on the plane the water leaves the afterbody, so the stern points' hydrostatic lift fades to this share by StepSpeed.</summary>
	[Property] public float SternShare { get; set; } = 0.25f;
	[Property] public float StepSpeed { get; set; } = 18f;
	[Property] public float WaterDrag { get; set; } = 0.005f;
	[Property] public float KeelDrag { get; set; } = 0.5f;
	[Property] public float WaterRudder { get; set; } = 4000f;

	// ---- the controls
	[Property] public float MousePitchRate { get; set; } = 0.0006f;
	[Property] public float MouseRollRate { get; set; } = 0.0006f;
	[Property] public float StickReturn { get; set; } = 1.5f;
	[Property] public float RudderRate { get; set; } = 3f;

	// ---- riding
	[Property] public float MountRange { get; set; } = 4f;
	[Property] public float ChaseDistance { get; set; } = 20f;
	[Property] public float ChaseHeight { get; set; } = 5f;
	[Property, Range( 0.1f, 1.5f )] public float ChasePeriod { get; set; } = 0.5f;
	[Property] public float FieldOfView { get; set; } = 70f;
	[Property] public Vector3 SeatEye { get; set; } = new Vector3( 0.32f, 2.25f, 0.75f );
	[Property] public float EnginePitch { get; set; } = 1f;
	/// <summary>The yokes' pivots (model metres), the ailerons', the elevators' and the rudder's hinges, and the surfaces' drawn throws.</summary>
	[Property] public Vector3 YokePivotR { get; set; } = new Vector3( -0.31f, 1.85f, 1.42f );
	[Property] public Vector3 YokePivotL { get; set; } = new Vector3( 0.31f, 1.85f, 1.42f );
	[Property] public Vector3 AileronPivotL { get; set; } = new Vector3( 3.94f, 2.72f, 0.12f );
	[Property] public Vector3 AileronPivotR { get; set; } = new Vector3( -3.94f, 2.72f, 0.12f );
	[Property] public Vector3 ElevatorPivotL { get; set; } = new Vector3( 1.13f, 1.82f, -4.97f );
	[Property] public Vector3 ElevatorPivotR { get; set; } = new Vector3( -1.13f, 1.82f, -4.97f );
	[Property] public Vector3 RudderPivot { get; set; } = new Vector3( 0f, 2.9f, -5.41f );
	[Property] public float YokeThrow { get; set; } = 60f;

	// ---- the lights
	[Property] public Vector3 NavLightAt { get; set; } = new Vector3( 6.6f, 2.75f, -0.3f );
	[Property] public Vector3 TailLightAt { get; set; } = new Vector3( 0f, 3.0f, -6.3f );
	[Property] public Vector3 LandingLightAt { get; set; } = new Vector3( 0.9f, 2.5f, 0.1f );
	[Property] public float LandingLightTilt { get; set; } = 10f;
	[Property, Range( 0f, 80f )] public float LandingIntensity { get; set; } = 26f;
	[Property, Range( 1f, 200f )] public float LandingRange { get; set; } = 60f;
	[Property, Range( 0f, 1f )] public float LandingCone { get; set; } = 0.9f;
	[Property, Range( 0f, 80f )] public float NavIntensity { get; set; } = 3f;

	[State] public int Mounted;
	/// <summary>Damage: the hits it takes before it dies (SyntyShells hurts it by strike and blast, a crash by its jolt over CrashJolt m/s^2
	/// at CrashDamage a unit), where it burns (model metres), seconds until it respawns where it started.</summary>
	[Property] public float MaxHealth { get; set; } = 200f;
	[Property] public Vector3 BurnAt { get; set; } = new Vector3( 0f, 1.4f, 2.6f );
	[Property] public float RespawnSeconds { get; set; } = 30f;
	[Property] public float CrashJolt { get; set; } = 80f;
	[Property] public float CrashDamage { get; set; } = 0.3f;
	[State] public int ToggledAt;
	[State] public int FirstPerson;
	[State] public int Lights;
	[State] public int KeyAt;
	[State] public float Throttle;
	[State] public float PitchStick;
	[State] public float RollStick;
	[State] public float RudderStick;
	[State] public float Speed;
	[State] public float AirSpeed;
	[State] public float Alpha;
	[State] public float Altitude;
	[State] public int Afloat;
	[State] public float Immersion;
	[State] public float EngineRun;
	[State] public float PropAngle;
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
	[State] public Vector3 WakeAt;
	[State] public int WakeOn;
	[State] public float WakeStrength;
	[State] public float WakeWidth;
	[State] public int LampCount;
	[State, Size( 8 )] public Vector3[] LampAt;
	[State, Size( 8 )] public Vector3[] LampDir;
	[State, Size( 8 )] public Vector4[] LampTint;
	[State, Size( 8 )] public Vector2[] LampRangeCone;

	/// <summary>The physics query slot of the altitude ray: one per plane by its Id (130 + Id).</summary>
	uint AltSlot => (uint)(130 + Id);

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;
	static void ForceAt( Rigidbody body, Vector3 force, Vector3 point ) => body.ApplyForceAt( Isl.DirToSbox( force ) * (1f / Isl.Inch), Isl.ToSbox( point ) );

	public float Blend() => Time.TickAlpha;
	public Vector3 DrawPos() => mix( HullPosPrev, HullPos, Blend() );
	public Vector3 DrawX() => mix( HullXPrev, HullX, Blend() ).Normal;
	public Vector3 DrawY() => mix( HullYPrev, HullY, Blend() ).Normal;
	public Vector3 DrawZ() => mix( HullZPrev, HullZ, Blend() ).Normal;
	public Rotation HullRotation() => PlanetSpace.CameraRotation( -DrawZ(), DrawY() );

	/// <summary>A part's rotation: 6 the propeller (about the nose), 7 the rudder (about up, its trailing edge to the pedal's
	/// side), 8 and 9 the left and right ailerons (about their hinges, the right one up for a roll to the right), 11 and
	/// 12 the elevators (trailing edges up for nose up), 4 and 10 the yokes (turned with the roll), else the body's.</summary>
	public Rotation PartRotation( int part )
	{
		var rot = HullRotation();
		float de = PitchStick * ElevatorMax, da = RollStick * AileronMax, dr = -RudderStick * RudderMax;
		if ( part == 6 ) return rot * Rotation.FromAxis( Vector3.Backward, PropAngle );
		if ( part == 7 ) return rot * Rotation.FromAxis( Vector3.Up, dr );
		if ( part == 8 ) return rot * Rotation.FromAxis( Vector3.Right, -da );
		if ( part == 9 ) return rot * Rotation.FromAxis( Vector3.Right, da );
		if ( part == 11 || part == 12 ) return rot * Rotation.FromAxis( Vector3.Right, de );
		if ( part == 4 || part == 10 ) return rot * Rotation.FromAxis( Vector3.Backward, RollStick * YokeThrow );
		return rot;
	}

	/// <summary>A part's place in the body's frame (model metres from the body's centre).</summary>
	public Vector3 PartLocal( int part )
	{
		if ( part == 6 ) return PropAt - BodyCenter;
		if ( part == 7 ) return RudderPivot - BodyCenter;
		if ( part == 8 ) return AileronPivotL - BodyCenter;
		if ( part == 9 ) return AileronPivotR - BodyCenter;
		if ( part == 11 ) return ElevatorPivotL - BodyCenter;
		if ( part == 12 ) return ElevatorPivotR - BodyCenter;
		if ( part == 4 ) return YokePivotR - BodyCenter;
		if ( part == 10 ) return YokePivotL - BodyCenter;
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
		foreach ( var h in Scene.All<SyntyHeli>() ) { if ( h.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( h.WorldPosition ) ); if ( d < h.MountRange && d < mine ) return false; }
		foreach ( var p in Scene.All<SyntyPlane>() ) { if ( p.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( p.WorldPosition ) ); if ( d < p.MountRange && (d < mine || (d == mine && p.Id < Id)) && p.Id != Id ) return false; }
		foreach ( var tk in Scene.All<SyntyTank>() ) { if ( tk.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( tk.WorldPosition ) ); if ( d < tk.MountRange && d < mine ) return false; }
		foreach ( var jt in Scene.All<SyntyJet>() ) { if ( jt.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( jt.WorldPosition ) ); if ( d < jt.MountRange && d < mine ) return false; }
		return true;
	}

	/// <summary>The wing's lift coefficient by its angle of attack: linear to the stall, then eased into a flat plate's over 12 degrees.</summary>
	float LiftCoefficient( float alpha )
	{
		float aS = radians( StallAngle );
		float a = clamp( alpha, -aS, aS );
		float linear = CL0 + CLa * a;
		float plate = 2f * MathF.Sin( alpha ) * MathF.Cos( alpha );
		float past = clamp( (MathF.Abs( alpha ) - aS) / radians( 12f ), 0f, 1f );
		return mix( linear, plate, past );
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
		var s = BoxSize;
		float Ipitch = mass / 12f * (s.y * s.y + s.z * s.z), Iyaw = mass / 12f * (s.x * s.x + s.z * s.z), Iroll = mass / 12f * (s.x * s.x + s.y * s.y);
		var sea = Scene.First<SyntySea>();
		float level = sea.IsValid() ? sea.Level : 0f;
		Speed = V.Length;

		// the altitude: last tick's ray from the mass centre straight down, from the floats' keels
		var hit = Physics.Result( AltSlot );
		Altitude = hit.Hit ? MathF.Max( hit.Distance * Isl.Inch - (BodyCenter.y - FloatY), 0f ) : 500f;
		Physics.RaycastAt( AltSlot, Isl.ToSbox( P ), Isl.DirToSbox( new Vector3( 0f, -1f, 0f ) ), 500f / Isl.Inch, body );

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
				walker.Dismount( P + axX * (FloatX + 0.9f) - new Vector3( 0f, BodyCenter.y - FloatY - 0.9f, 0f ), axZ );
				walker.Shove( new Vector3( 0f, 5f, 0f ) + axX * 4f );
			}
		}
		if ( Dead != 0 && (float)(tick - DeadAt) * dt > RespawnSeconds )
		{
			Dead = 0; Damage = 0f; Settle = 3;
			body.SetTransform( Isl.ToSbox( SpawnPos ), PlanetSpace.CameraRotation( -SpawnFwd, SpawnUp ) );
			body.SetVelocity( Vector3.Zero, Vector3.Zero );
			Throttle = 0f; PitchStick = 0f; RollStick = 0f;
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
			walker.Dismount( P + axX * (FloatX + 0.9f) - new Vector3( 0f, BodyCenter.y - FloatY - 0.9f, 0f ), axZ );
		}
		if ( Mounted != 0 && tick - KeyAt > 12 )
		{
			if ( sgKeyPressed( Keys.C ) > 0.5f ) { FirstPerson = 1 - FirstPerson; KeyAt = tick; CamStarted = 0; }
			if ( sgKeyPressed( Keys.L ) > 0.5f ) { Lights = 1 - Lights; KeyAt = tick; }
		}

		// the engine runs while flown; the throttle W up, S down, bled off when left
		EngineRun += ((Mounted != 0 ? 1f : 0f) - EngineRun) * (1f - MathF.Exp( -dt * (Mounted != 0 ? 1.2f : 0.6f) ));
		if ( Mounted != 0 ) Throttle = clamp( Throttle + (Key( 87 ) - Key( 83 )) * ThrottleRate * dt, 0f, 1f );
		else Throttle -= Throttle * (1f - MathF.Exp( -dt * 1.5f ));

		// the stick: the mouse deflects it, it centres on its own; the pedals A/D
		float rudderIn = 0f;
		if ( Mounted != 0 )
		{
			PitchStick = clamp( PitchStick - iMouseDelta.y * MousePitchRate, -1f, 1f );   // the engine's mouse y is up: mouse up is nose down
			RollStick = clamp( RollStick + iMouseDelta.x * MouseRollRate, -1f, 1f );
			float centre = 1f - MathF.Exp( -dt * StickReturn );
			if ( MathF.Abs( iMouseDelta.y ) < 0.5f ) PitchStick -= PitchStick * centre;
			if ( MathF.Abs( iMouseDelta.x ) < 0.5f ) RollStick -= RollStick * centre;
			rudderIn = Key( 65 ) - Key( 68 );
		}
		else { PitchStick -= PitchStick * (1f - MathF.Exp( -dt * 2f )); RollStick -= RollStick * (1f - MathF.Exp( -dt * 2f )); }
		RudderStick += clamp( rudderIn - RudderStick, -RudderRate * dt, RudderRate * dt );
		// the deflections (radians): the elevator's trailing edge up for nose up, the ailerons for a roll to the right, the rudder for a yaw to the left
		float de = radians( PitchStick * ElevatorMax ), da = radians( RollStick * AileronMax ), dr = radians( RudderStick * RudderMax );

		// ---- the air: the standard body axes (x along the nose, y out the right wing, z down) built from the model's frame
		float rho = 1.225f;
		float u = dot( V, axZ ), vR = -dot( V, axX ), wD = -dot( V, axY );   // forward, to the right, down
		AirSpeed = MathF.Sqrt( u * u + vR * vR + wD * wD );
		float alpha = MathF.Atan2( wD, MathF.Max( u, 0.5f ) );             // nose above the flow
		float beta = MathF.Asin( clamp( vR / MathF.Max( AirSpeed, 0.5f ), -1f, 1f ) );   // the flow from the right
		Alpha = degrees( alpha );
		float q = 0.5f * rho * AirSpeed * AirSpeed;
		float pR = dot( W, axZ ), qR = -dot( W, axX ), rR = -dot( W, axY );   // roll right wing down, pitch nose up, yaw nose right
		float chord = WingArea / MathF.Max( Span, 1f ), ar = Span * Span / MathF.Max( WingArea, 1f );
		if ( AirSpeed > 1f )
		{
			float vA = MathF.Max( AirSpeed, 1f );
			float ph = pR * Span / (2f * vA), qh = qR * chord / (2f * vA), rh = rR * Span / (2f * vA);   // the rates made dimensionless
			float past = clamp( (MathF.Abs( alpha ) - radians( StallAngle )) / radians( 12f ), 0f, 1f );
			// the longitudinal coefficients: the lift (its stall), the drag (its induced part and the stalled wing's), the pitching moment (its stall break)
			float cl = LiftCoefficient( alpha ) + CLq * qh - CLde * de;   // the elevator's own lift: trailing edge up (nose up) takes some off
			float cd = CD0 + cl * cl / (3.14159f * ar * Oswald) + 1.0f * past * MathF.Sin( alpha ) * MathF.Sin( alpha );
			float cm = Cm0 + Cma * clamp( alpha, -radians( StallAngle + 12f ), radians( StallAngle + 12f ) ) + Cmq * qh + Cmde * (-de) - StallBreak * past * (alpha > 0f ? 1f : -1f);
			// the lateral coefficients
			float cy = CYb * beta + CYdr * dr;
			float cRoll = Clb * beta + Clp * ph + Clr * rh + Clda * da + Cldr * dr;
			float cYaw = Cnb * beta + Cnp * ph + Cnr * rh + Cnda * da + Cndr * dr;
			// the forces: lift normal to the flow in the plane of symmetry, drag along it, the side force out the right wing
			var flowDir = (axZ * u - axY * wD).Normal;
			var liftDir = (axY * u + axZ * wD).Normal;
			var force = liftDir * (q * WingArea * cl) - flowDir * (q * WingArea * cd) - axX * (q * WingArea * cy);
			body.ApplyForce( Isl.DirToSbox( force ) * (1f / Isl.Inch) );
			// the moments: roll about the nose, pitch about the right wing (the model's left axis negated), yaw about down
			var moment = axZ * (q * WingArea * Span * cRoll) - axX * (q * WingArea * chord * cm) - axY * (q * WingArea * Span * cYaw);
			body.ApplyTorque( Isl.DirToSbox( moment ) * (1f / (Isl.Inch * Isl.Inch)) );
		}
		// the propeller: the power over the airspeed, capped at the standing thrust, along the nose at the mass centre; the engine's torque
		float thr = Throttle * EngineRun;
		float thrust = thr * MathF.Min( StaticThrust, PropEfficiency * EnginePower / MathF.Max( u, 8f ) );
		if ( thrust > 1f )
		{
			ForceAt( body, axZ * thrust, P + axZ * (PropAt.z - BodyCenter.z) );
			body.ApplyTorque( Isl.DirToSbox( axZ * (-EngineTorque * thr) ) * (1f / (Isl.Inch * Isl.Inch)) );
		}
		PropAngle += (300f + 2100f * thr) * 6f * dt * EngineRun; PropAngle -= 360f * floor( PropAngle / 360f );

		// ---- the water: the four float points
		float rhoW = 1000f;
		float immersion = 0f;
		int wetPoints = 0;
		for ( int i = 0; i < 4; i++ )
		{
			float cx = (i & 1) == 0 ? FloatX : -FloatX, cz = i < 2 ? FloatZ : -FloatZ;
			var pt = P + axX * (cx - BodyCenter.x) + axY * (FloatY - BodyCenter.y) + axZ * (cz - BodyCenter.z);
			float bob = 0.03f * (MathF.Sin( pt.x * 0.7f + Time.Now * 1.3f ) + MathF.Sin( pt.z * 0.9f - Time.Now * 1.1f ));
			float depth = level + bob - pt.y;
			if ( depth <= 0f ) continue;
			wetPoints++;
			immersion += depth * 0.25f;
			var vp = V + cross( W, pt - P );
			float share = clamp( depth / 0.23f, 0f, 1f );   // the wetted share against the rest draught
			// the step: as the floats plane, the water leaves the afterbody and the stern points unload, so the bow's planing lift
			// trims the nose up (the plane rotates onto the step by itself and the wing takes the weight)
			var flatZ = (axZ - new Vector3( 0f, axZ.y, 0f )).Normal;
			var flatX = new Vector3( flatZ.z, 0f, -flatZ.x );
			float uk = dot( vp, flatZ ), vk = dot( vp, flatX );
			float onStep = clamp( MathF.Abs( uk ) / StepSpeed, 0f, 1f );
			float sternFade = i < 2 ? 1f : mix( 1f, SternShare, onStep );
			float lift = (rhoW * g * FloatPointArea * MathF.Min( depth, FloatDepth ) - HeaveDamping * vp.y) * sternFade;
			// the planing lift on the forebody, the drag along the keel, the keel's resistance sideways
			float planing = i < 2 ? 0.5f * rhoW * uk * uk * PlaningLift * 2f * FloatPointArea * share : 0f;
			float dragK = -0.5f * rhoW * WaterDrag * share * sternFade * uk * MathF.Abs( uk );   // the water that left the afterbody drags nothing
			float keel = -0.5f * rhoW * KeelDrag * 0.6f * share * sternFade * vk * MathF.Abs( vk );
			ForceAt( body, new Vector3( 0f, lift + planing, 0f ) + flatZ * dragK + flatX * keel, pt );
		}
		Afloat = wetPoints > 0 ? 1 : 0;
		Immersion = immersion;
		if ( Afloat != 0 )
		{
			// the water rudders below flying speed, and the water's yaw damping
			float taxi = clamp( 1f - AirSpeed / 15f, 0f, 1f ) * clamp( MathF.Abs( u ) / 3f, 0f, 1f );
			body.ApplyTorque( Isl.DirToSbox( axY * (WaterRudder * RudderStick * taxi * clamp( immersion / 0.1f, 0f, 1f ) + rR * Iyaw * 1.5f * clamp( immersion / 0.1f, 0f, 1f )) ) * (1f / (Isl.Inch * Isl.Inch)) );
		}

		// the sound: the engine, idling when started, loaded by the throttle, pitched up with the airspeed
		if ( EngineRun > 0.02f )
			Sound.Loop( 31, 3, Isl.ToSbox( P ), EngineRun * (0.3f + 0.6f * Throttle), EnginePitch * (0.6f + 0.6f * Throttle + 0.15f * clamp( AirSpeed / 50f, 0f, 1f )), 3500f );

		// the pose, the wake, the lamps
		if ( PartsReady == 0 ) { HullPosPrev = P; HullXPrev = axX; HullYPrev = axY; HullZPrev = axZ; }
		else { HullPosPrev = HullPos; HullXPrev = HullX; HullYPrev = HullY; HullZPrev = HullZ; }
		float jolt = (V - VelPrev).Length / dt;
		VelPrev = V;
		if ( SpawnSet != 0 && Settle == 0 && Dead == 0 && jolt > CrashJolt ) Damage += (jolt - CrashJolt) * CrashDamage;
		HullPos = P; HullX = axX; HullY = axY; HullZ = axZ; HullVel = V;
		var flatNose = (axZ - new Vector3( 0f, axZ.y, 0f )).Normal;
		WakeAt = new Vector3( P.x - flatNose.x * FloatZ, level, P.z - flatNose.z * FloatZ );
		WakeOn = Afloat != 0 && MathF.Abs( u ) > 1.5f ? 1 : 0;
		WakeStrength = clamp( MathF.Abs( u ) / 10f, 0.3f, 1f ) * clamp( immersion / 0.08f, 0f, 1f );
		WakeWidth = 2f * FloatX;
		int n = 0;
		if ( Lights != 0 )
		{
			var beam = (axZ * MathF.Cos( radians( LandingLightTilt ) ) - axY * MathF.Sin( radians( LandingLightTilt ) )).Normal;
			LampAt[n] = P + axX * (LandingLightAt.x - BodyCenter.x) + axY * (LandingLightAt.y - BodyCenter.y) + axZ * (LandingLightAt.z - BodyCenter.z); LampDir[n] = beam;
			LampTint[n] = new Vector4( 1f, 0.97f, 0.9f, LandingIntensity ); LampRangeCone[n] = new Vector2( LandingRange, LandingCone ); n++;
			for ( int side = 0; side < 2; side++ )
			{
				float sx = side == 0 ? 1f : -1f;   // +X is the left wing: red to port, green to starboard
				LampAt[n] = P + axX * (sx * NavLightAt.x - BodyCenter.x) + axY * (NavLightAt.y - BodyCenter.y) + axZ * (NavLightAt.z - BodyCenter.z); LampDir[n] = Vector3.Zero;
				LampTint[n] = side == 0 ? new Vector4( 1f, 0.1f, 0.08f, NavIntensity ) : new Vector4( 0.1f, 1f, 0.2f, NavIntensity ); LampRangeCone[n] = new Vector2( 4f, 0f ); n++;
			}
			bool strobe = fract( Time.Now * 1.2f ) < 0.08f;
			LampAt[n] = P + axX * (TailLightAt.x - BodyCenter.x) + axY * (TailLightAt.y - BodyCenter.y) + axZ * (TailLightAt.z - BodyCenter.z); LampDir[n] = Vector3.Zero;
			LampTint[n] = new Vector4( 1f, 1f, 1f, strobe ? 12f : 2f ); LampRangeCone[n] = new Vector2( strobe ? 8f : 4f, 0f ); n++;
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
		float pull = clamp( Speed / 60f, 0f, 1f );
		if ( FirstPerson != 0 )
		{
			// the pilot's seat: the view fixed to the hull (the mouse is the stick), the eye's offset eased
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
		// the chase rig: behind and above along the nose's heading, both springs led by the hull's velocity, the trace from
		// above the wing ignoring the craft's own reach
		var flat = new Vector3( axZ.x, 0f, axZ.z );
		flat = flat.Length > 0.05f ? flat.Normal : new Vector3( 0f, 0f, 1f );
		float w = 6.2831853f / MathF.Max( ChasePeriod, 0.05f ), k = w * w, c = 2f * w;
		var lead = HullVel * (2f / w);
		var anchorT = P + new Vector3( 0f, 2f, 0f ) + lead;
		if ( CamStarted == 0 )
		{
			CamAnchor = anchorT; CamAnchorVel = Vector3.Zero;
			CamPos = anchorT - flat * ChaseDistance + new Vector3( 0f, ChaseHeight - 2f, 0f ); CamVel = Vector3.Zero;
			CamStarted = 1;
		}
		CamAnchorVel += (k * (anchorT - CamAnchor) - c * CamAnchorVel) * dt;
		CamAnchor += CamAnchorVel * dt;
		var target = CamAnchor - flat * (ChaseDistance + 8f * pull) + new Vector3( 0f, ChaseHeight - 2f + 2f * pull, 0f ) + lead;
		CamVel += (k * (target - CamPos) - c * CamVel) * dt;
		CamPos += CamVel * dt;
		var traceFrom = CamAnchor + new Vector3( 0f, 3f, 0f );
		var toCam = CamPos - traceFrom;
		float len = toCam.Length;
		var at = CamPos;
		if ( len > 0.1f )
		{
			var trace = Scene.Trace( Isl.ToSbox( traceFrom ), Isl.DirToSbox( toCam / len ), (len + 0.7f) / Isl.Inch );
			float hitAt = trace.Distance * Isl.Inch;
			if ( trace.Hit && hitAt > 9f && hitAt < len + 0.7f ) at = traceFrom + toCam / len * MathF.Max( hitAt - 0.7f, 9f );
		}
		var look = CamAnchor - at;
		Camera.Set( Isl.ToSbox( at + SyntyShells.Shake( at ) ), PlanetSpace.CameraRotation( look.Normal, new Vector3( 0f, 1f, 0f ) ), FieldOfView + 8f * pull, 0.5f, 4e10f );
	}
}
