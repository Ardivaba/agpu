using static Sandbox.Gpu.Glsl;

/// <summary>
/// The jet fighter (the Military pack's SM_Veh_Jet_01): one rigid body (the scene's dynamic box about the fuselage)
/// on a tricycle gear of three raycast wheels, flown by the floatplane's stability-derivative model with a fighter's
/// numbers (a short wing, a high stall angle, strong roll) and pushed by a turbofan whose thrust holds with speed,
/// the afterburner past four fifths of the throttle. Battlefield's controls: W/S the throttle, A/D the rudder (the
/// nose wheel on the ground), the mouse the stick (mouse up is nose down, mouse right rolls right), Space the wheel
/// brakes, the left mouse button or F the cannon (SyntyShells flies the rounds), C the chase rig or the cockpit, L the
/// lights, V in and out by the left wing root. Drawn parts (Code/SyntyVehiclePart.gs, Craft 7): the airframe with its
/// gear, pods and canopy glass, the two stabilators, the flaps on each wing, the twin rudders, the stick, the three
/// wheels spinning and steering. SI inside (metres, Newtons, +Y up); the engine's calls take s&amp;box space.
/// </summary>
[Title( "Synty jet" ), Category( "Synty" ), Icon( "flight" ), Order( 30 )]
public sealed class SyntyJet : GpuComponent
{
	[Property] public int Id { get; set; } = 11;
	[Property] public Vector3 BodyCenter { get; set; } = new Vector3( 0f, 0.4f, -1.6f );
	[Property] public Vector3 BoxSize { get; set; } = new Vector3( 3f, 2.2f, 15f );

	// ---- the airframe (per radian, body axes, every force and moment at the mass centre)
	[Property] public float WingArea { get; set; } = 50f;
	[Property] public float Span { get; set; } = 12.4f;
	[Property] public float Oswald { get; set; } = 0.75f;
	[Property] public float StallAngle { get; set; } = 22f;
	[Property] public float StallBreak { get; set; } = 0.2f;
	[Property] public float CL0 { get; set; } = 0.2f;
	[Property] public float CLa { get; set; } = 6.0f;
	[Property] public float CLq { get; set; } = 2.0f;
	[Property] public float CLde { get; set; } = 0.4f;
	[Property] public float CD0 { get; set; } = 0.035f;
	/// <summary>The drag rise past this speed (m/s), as a share per hundred m/s squared.</summary>
	[Property] public float DragRiseSpeed { get; set; } = 180f;
	[Property] public float DragRise { get; set; } = 0.6f;
	[Property] public float Cm0 { get; set; } = 0.0f;
	[Property] public float Cma { get; set; } = -0.5f;
	[Property] public float Cmq { get; set; } = -9f;
	[Property] public float Cmde { get; set; } = -2.0f;
	[Property] public float CYb { get; set; } = -0.6f;
	[Property] public float CYdr { get; set; } = 0.1f;
	[Property] public float Clb { get; set; } = -0.06f;
	[Property] public float Clp { get; set; } = -0.32f;
	[Property] public float Clr { get; set; } = 0.08f;
	[Property] public float Clda { get; set; } = 0.14f;
	[Property] public float Cldr { get; set; } = 0.01f;
	[Property] public float Cnb { get; set; } = 0.12f;
	[Property] public float Cnp { get; set; } = -0.02f;
	[Property] public float Cnr { get; set; } = -0.3f;
	[Property] public float Cnda { get; set; } = -0.01f;
	[Property] public float Cndr { get; set; } = -0.08f;
	[Property] public float ElevatorMax { get; set; } = 30f;
	[Property] public float AileronMax { get; set; } = 22f;
	[Property] public float RudderMax { get; set; } = 25f;

	// ---- the engine
	[Property] public float MaxThrust { get; set; } = 170000f;
	[Property] public float Afterburner { get; set; } = 0.8f;
	[Property] public float ThrottleRate { get; set; } = 0.6f;
	/// <summary>The two nozzles (model metres, the left one; the right mirrors it): the flames' and the glow's, the thrust's station between them.</summary>
	[Property] public Vector3 NozzleAt { get; set; } = new Vector3( 0.82f, 0.06f, -8.35f );
	[Property] public ParticleEmitter Flame { get; set; }

	// ---- the gear: the nose wheel and the two mains (hubs in model metres), their springs
	[Property] public Vector3 NoseWheelAt { get; set; } = new Vector3( 0f, -1.74f, 3.25f );
	[Property] public Vector3 MainWheelAt { get; set; } = new Vector3( 1.47f, -1.64f, -2.09f );
	[Property] public float NoseWheelRadius { get; set; } = 0.29f;
	[Property] public float MainWheelRadius { get; set; } = 0.43f;
	[Property] public float Travel { get; set; } = 0.35f;
	[Property] public float RestFraction { get; set; } = 0.4f;
	[Property] public float Stiffness { get; set; } = 1.2f;
	[Property] public float Damping { get; set; } = 0.7f;
	[Property] public float Grip { get; set; } = 0.9f;
	[Property] public float RollingResistance { get; set; } = 0.02f;
	[Property] public float BrakeForce { get; set; } = 60000f;
	[Property] public float NoseSteer { get; set; } = 40f;

	// ---- the cannon
	[Property] public Vector3 MuzzleAt { get; set; } = new Vector3( 0f, -0.2f, 9.6f );
	[Property] public float ShellSpeed { get; set; } = 700f;
	[Property] public int ShellKind { get; set; } = 0;
	[Property] public float FireInterval { get; set; } = 0.09f;
	[Property] public int ShotSound { get; set; } = 5;

	// ---- the controls
	[Property] public float MousePitchRate { get; set; } = 0.0006f;
	[Property] public float MouseRollRate { get; set; } = 0.0007f;
	[Property] public float StickReturn { get; set; } = 1.5f;
	[Property] public float RudderRate { get; set; } = 3f;

	// ---- riding
	[Property] public float MountRange { get; set; } = 5f;
	[Property] public float ChaseDistance { get; set; } = 30f;
	[Property] public float ChaseHeight { get; set; } = 7f;
	[Property, Range( 0.1f, 1.5f )] public float ChasePeriod { get; set; } = 0.5f;
	[Property] public float FieldOfView { get; set; } = 70f;
	[Property] public Vector3 SeatEye { get; set; } = new Vector3( 0f, 1.35f, 4.9f );
	[Property] public float EnginePitch { get; set; } = 1f;
	[Property] public int EngineSound { get; set; } = 13;
	[Property] public int Voice { get; set; } = 31;
	/// <summary>The stick's pivot, the stabilators' and the rudders' hinges, the flaps' (model metres; L is +X, the left wing), the stick's drawn throw.</summary>
	[Property] public Vector3 StickPivot { get; set; } = new Vector3( 0.01f, 0.21f, 5.42f );
	[Property] public Vector3 StabPivotL { get; set; } = new Vector3( 2.96f, 0f, -7.3f );
	[Property] public Vector3 StabPivotR { get; set; } = new Vector3( -2.96f, 0f, -7.3f );
	[Property] public Vector3 FlapPivotL { get; set; } = new Vector3( 3.66f, 0.33f, -4.22f );
	[Property] public Vector3 FlapPivotR { get; set; } = new Vector3( -3.66f, 0.33f, -4.22f );
	[Property] public Vector3 RudderPivotL { get; set; } = new Vector3( 1.69f, 1.3f, -7.01f );
	[Property] public Vector3 RudderPivotR { get; set; } = new Vector3( -1.69f, 1.3f, -7.01f );
	[Property] public float StickThrow { get; set; } = 18f;

	// ---- the lights
	[Property] public Vector3 NavLightAt { get; set; } = new Vector3( 6.1f, 0.3f, -5.0f );
	[Property] public Vector3 TailLightAt { get; set; } = new Vector3( 0f, 2.6f, -8.6f );
	[Property] public Vector3 LandingLightAt { get; set; } = new Vector3( 0f, -1.1f, 3.6f );
	[Property] public float LandingLightTilt { get; set; } = 6f;
	[Property, Range( 0f, 80f )] public float LandingIntensity { get; set; } = 26f;
	[Property, Range( 1f, 200f )] public float LandingRange { get; set; } = 70f;
	[Property, Range( 0f, 1f )] public float LandingCone { get; set; } = 0.9f;
	[Property, Range( 0f, 80f )] public float NavIntensity { get; set; } = 3f;

	[State] public int Mounted;
	[Property] public float MaxHealth { get; set; } = 300f;
	[Property] public bool Wreck { get; set; } = true;
	[Property] public Vector3 BurnAt { get; set; } = new Vector3( 0f, 0.6f, -5f );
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
	[State] public float EngineRun;
	[State] public int FireAt;
	[State] public int ShotSeq;
	[State] public int MuzzleFlash;
	[State] public Vector3 MuzzleWorld;
	[State] public Vector3 GunDir;
	[State] public float Burn;
	[State, Size( 3 )] public float[] Comp;
	[State, Size( 3 )] public float[] Load;
	[State, Size( 3 )] public int[] OnGround;
	[State, Size( 3 )] public float[] WheelDrop;
	[State, Size( 3 )] public float[] SpinAngle;
	[State, Size( 3 )] public Vector3[] GroundPoint;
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
	[State] public int LampCount;
	[State, Size( 8 )] public Vector3[] LampAt;
	[State, Size( 8 )] public Vector3[] LampDir;
	[State, Size( 8 )] public Vector4[] LampTint;
	[State, Size( 8 )] public Vector2[] LampRangeCone;

	/// <summary>The physics query slots: the three wheels and the altitude ray, 190 + Id * 4.</summary>
	int Slot0 => 190 + Id * 4;
	uint AltSlot => (uint)(Slot0 + 3);

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;
	static void ForceAt( Rigidbody body, Vector3 force, Vector3 point ) => body.ApplyForceAt( Isl.DirToSbox( force ) * (1f / Isl.Inch), Isl.ToSbox( point ) );

	public float Blend() => Time.TickAlpha;
	public Vector3 DrawPos() => mix( HullPosPrev, HullPos, Blend() );
	public Vector3 DrawX() => mix( HullXPrev, HullX, Blend() ).Normal;
	public Vector3 DrawY() => mix( HullYPrev, HullY, Blend() ).Normal;
	public Vector3 DrawZ() => mix( HullZPrev, HullZ, Blend() ).Normal;
	public Rotation HullRotation() => PlanetSpace.CameraRotation( -DrawZ(), DrawY() );

	Vector3 WheelHub( int i ) => i == 0 ? NoseWheelAt : new Vector3( i == 1 ? MainWheelAt.x : -MainWheelAt.x, MainWheelAt.y, MainWheelAt.z );
	float WheelRadius( int i ) => i == 0 ? NoseWheelRadius : MainWheelRadius;

	/// <summary>A part's rotation: 6 and 7 the stabilators (nose up: trailing edges up), 8 and 9 the flaps (the right wing's up for a roll
	/// to the right), 14 and 15 the rudders (about up), 4 the stick (with the stick), 20 the nose wheel (steered, spinning), 21 and 22 the mains.</summary>
	public Rotation PartRotation( int part )
	{
		var rot = HullRotation();
		float de = PitchStick * ElevatorMax, da = RollStick * AileronMax, dr = -RudderStick * RudderMax;
		if ( part == 6 || part == 7 ) return rot * Rotation.FromAxis( Vector3.Right, de );
		if ( part == 8 ) return rot * Rotation.FromAxis( Vector3.Right, -da );
		if ( part == 9 ) return rot * Rotation.FromAxis( Vector3.Right, da );
		if ( part == 14 || part == 15 ) return rot * Rotation.FromAxis( Vector3.Up, dr );
		if ( part == 4 ) return rot * Rotation.FromAxis( Vector3.Backward, RollStick * StickThrow ) * Rotation.FromAxis( Vector3.Right, -PitchStick * StickThrow );
		if ( part == 20 ) return rot * Rotation.FromAxis( Vector3.Up, RudderStick * NoseSteer ) * Rotation.FromAxis( Vector3.Right, SpinAngle[0] );
		if ( part == 21 || part == 22 ) return rot * Rotation.FromAxis( Vector3.Right, SpinAngle[part - 20] );
		return rot;
	}

	public Vector3 PartLocal( int part )
	{
		if ( part == 4 ) return StickPivot - BodyCenter;
		if ( part == 6 ) return StabPivotL - BodyCenter;
		if ( part == 7 ) return StabPivotR - BodyCenter;
		if ( part == 8 ) return FlapPivotL - BodyCenter;
		if ( part == 9 ) return FlapPivotR - BodyCenter;
		if ( part == 14 ) return RudderPivotL - BodyCenter;
		if ( part == 15 ) return RudderPivotR - BodyCenter;
		if ( part >= 20 && part <= 22 ) { int i = part - 20; var h = WheelHub( i ); return new Vector3( h.x, h.y - WheelDrop[i], h.z ) - BodyCenter; }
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
		foreach ( var p in Scene.All<SyntyPlane>() ) { if ( p.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( p.WorldPosition ) ); if ( d < p.MountRange && d < mine ) return false; }
		foreach ( var tk in Scene.All<SyntyTank>() ) { if ( tk.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( tk.WorldPosition ) ); if ( d < tk.MountRange && d < mine ) return false; }
		foreach ( var jt in Scene.All<SyntyJet>() ) { if ( jt.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( jt.WorldPosition ) ); if ( d < jt.MountRange && (d < mine || (d == mine && jt.Id < Id)) && jt.Id != Id ) return false; }
		return true;
	}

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
		float Iyaw = mass / 12f * (s.x * s.x + s.z * s.z);
		Speed = V.Length;

		var hit = Physics.Result( AltSlot );
		var sea = Scene.First<SyntySea>();
		float level = sea.IsValid() ? sea.Level : 0f;
		Altitude = hit.Hit ? MathF.Max( hit.Distance * Isl.Inch - (BodyCenter.y - MainWheelAt.y + MainWheelRadius), 0f ) : MathF.Max( P.y - level, 0f );
		Physics.RaycastAt( AltSlot, Isl.ToSbox( P ), Isl.DirToSbox( new Vector3( 0f, -1f, 0f ) ), 1000f / Isl.Inch, body );

		var walker = Scene.First<FlatWalker>();
		bool press = sgKeyPressed( Keys.V ) > 0.5f && tick - ToggledAt > 12;
		if ( SpawnSet == 0 ) { SpawnSet = 1; SpawnPos = P; SpawnFwd = axZ; SpawnUp = axY; }
		if ( Dead == 0 && Damage >= MaxHealth )
		{
			Dead = 1; DeadAt = tick; DeathSeq++; Lights = 0;
			if ( Mounted != 0 )
			{
				Mounted = 0; ToggledAt = tick;
				walker.Dismount( P + axX * 3.5f - new Vector3( 0f, BodyCenter.y - MainWheelAt.y + MainWheelRadius - 0.1f, 0f ), axZ );
				walker.Shove( new Vector3( 0f, 5f, 0f ) + axX * 4f );
			}
		}
		if ( Dead != 0 && (float)(tick - DeadAt) * dt > RespawnSeconds )
		{
			Dead = 0; Damage = 0f; Settle = 3;
			body.SetTransform( Isl.ToSbox( SpawnPos ), PlanetSpace.CameraRotation( -SpawnFwd, SpawnUp ) );
			body.SetVelocity( Vector3.Zero, Vector3.Zero );
			Throttle = 0f; PitchStick = 0f; RollStick = 0f;
			for ( int w = 0; w < 3; w++ ) OnGround[w] = 0;
		}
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
			walker.Dismount( P + axX * 3.5f - new Vector3( 0f, BodyCenter.y - MainWheelAt.y + MainWheelRadius - 0.1f, 0f ), axZ );
		}
		if ( Mounted != 0 && tick - KeyAt > 12 )
		{
			if ( sgKeyPressed( Keys.C ) > 0.5f ) { FirstPerson = 1 - FirstPerson; KeyAt = tick; CamStarted = 0; }
			if ( sgKeyPressed( Keys.L ) > 0.5f ) { Lights = 1 - Lights; KeyAt = tick; }
		}

		EngineRun += ((Mounted != 0 && Dead == 0 ? 1f : 0f) - EngineRun) * (1f - MathF.Exp( -dt * (Mounted != 0 ? 0.8f : 0.5f) ));
		if ( Mounted != 0 ) Throttle = clamp( Throttle + (Key( 87 ) - Key( 83 )) * ThrottleRate * dt, 0f, 1f );
		else Throttle -= Throttle * (1f - MathF.Exp( -dt * 1.5f ));
		float rudderIn = 0f, brakeIn = 0f;
		if ( Mounted != 0 )
		{
			PitchStick = clamp( PitchStick - iMouseDelta.y * MousePitchRate, -1f, 1f );
			RollStick = clamp( RollStick + iMouseDelta.x * MouseRollRate, -1f, 1f );
			float centre = 1f - MathF.Exp( -dt * StickReturn );
			if ( MathF.Abs( iMouseDelta.y ) < 0.5f ) PitchStick -= PitchStick * centre;
			if ( MathF.Abs( iMouseDelta.x ) < 0.5f ) RollStick -= RollStick * centre;
			rudderIn = Key( 65 ) - Key( 68 );
			brakeIn = Key( 32 );
		}
		else { PitchStick -= PitchStick * (1f - MathF.Exp( -dt * 2f )); RollStick -= RollStick * (1f - MathF.Exp( -dt * 2f )); brakeIn = 1f; }
		RudderStick += clamp( rudderIn - RudderStick, -RudderRate * dt, RudderRate * dt );
		float de = radians( PitchStick * ElevatorMax ), da = radians( RollStick * AileronMax ), dr = radians( RudderStick * RudderMax );

		// ---- the air
		float rho = 1.225f;
		float u = dot( V, axZ ), vR = -dot( V, axX ), wD = -dot( V, axY );
		AirSpeed = MathF.Sqrt( u * u + vR * vR + wD * wD );
		float alpha = MathF.Atan2( wD, MathF.Max( u, 0.5f ) );
		float beta = MathF.Asin( clamp( vR / MathF.Max( AirSpeed, 0.5f ), -1f, 1f ) );
		Alpha = degrees( alpha );
		float q = 0.5f * rho * AirSpeed * AirSpeed;
		float pR = dot( W, axZ ), qR = -dot( W, axX ), rR = -dot( W, axY );
		float chord = WingArea / MathF.Max( Span, 1f ), ar = Span * Span / MathF.Max( WingArea, 1f );
		if ( AirSpeed > 1f )
		{
			float vA = MathF.Max( AirSpeed, 1f );
			float ph = pR * Span / (2f * vA), qh = qR * chord / (2f * vA), rh = rR * Span / (2f * vA);
			float past = clamp( (MathF.Abs( alpha ) - radians( StallAngle )) / radians( 12f ), 0f, 1f );
			float cl = LiftCoefficient( alpha ) + CLq * qh - CLde * de;
			float rise = MathF.Max( AirSpeed - DragRiseSpeed, 0f ) / 100f;
			float cd = CD0 + cl * cl / (3.14159f * ar * Oswald) + 1.0f * past * MathF.Sin( alpha ) * MathF.Sin( alpha ) + DragRise * rise * rise;
			float cm = Cm0 + Cma * clamp( alpha, -radians( StallAngle + 12f ), radians( StallAngle + 12f ) ) + Cmq * qh + Cmde * (-de) - StallBreak * past * (alpha > 0f ? 1f : -1f);
			float cy = CYb * beta + CYdr * dr;
			float cRoll = Clb * beta + Clp * ph + Clr * rh + Clda * da + Cldr * dr;
			float cYaw = Cnb * beta + Cnp * ph + Cnr * rh + Cnda * da + Cndr * dr;
			var flowDir = (axZ * u - axY * wD).Normal;
			var liftDir = (axY * u + axZ * wD).Normal;
			var force = liftDir * (q * WingArea * cl) - flowDir * (q * WingArea * cd) - axX * (q * WingArea * cy);
			body.ApplyForce( Isl.DirToSbox( force ) * (1f / Isl.Inch) );
			var moment = axZ * (q * WingArea * Span * cRoll) - axX * (q * WingArea * chord * cm) - axY * (q * WingArea * Span * cYaw);
			body.ApplyTorque( Isl.DirToSbox( moment ) * (1f / (Isl.Inch * Isl.Inch)) );
		}
		// the turbofan: its thrust holds with speed, along the nose at the nozzle
		float thr = Throttle * EngineRun;
		float thrust = thr * MaxThrust;
		if ( thrust > 1f ) ForceAt( body, axZ * thrust, P + axY * (NozzleAt.y - BodyCenter.y) + axZ * (NozzleAt.z - BodyCenter.z) );
		Burn = Dead == 0 ? clamp( (Throttle - Afterburner) / (1f - Afterburner), 0f, 1f ) * EngineRun : 0f;

		// ---- the gear: three raycast wheels, the nose one steered, the mains braked
		float restX = Travel * RestFraction;
		float springK = mass * g / 3f / restX * Stiffness;
		float damperC = 2f * Damping * MathF.Sqrt( springK * mass / 3f );
		float hubUp = Travel - restX;
		var down = -axY;
		int wheelsDown = 0;
		for ( int i = 0; i < 3; i++ )
		{
			var hub = WheelHub( i );
			float r = WheelRadius( i );
			float reach = Travel + r;
			var anchor = P + axX * (hub.x - BodyCenter.x) + axY * (hub.y - BodyCenter.y) + axZ * (hub.z - BodyCenter.z);
			var top = anchor + axY * hubUp;
			var wh = Physics.Result( (uint)(Slot0 + i) );
			float t = reach * 2f;
			var hn = new Vector3( 0f, 1f, 0f );
			if ( wh.Hit )
			{
				var hp = Isl.FromSbox( wh.HitPosition );
				hn = Isl.DirFromSbox( wh.Normal );
				float dd = dot( down, hn );
				t = dd < -0.2f ? dot( hp - top, hn ) / dd : wh.Distance * Isl.Inch;
				t = MathF.Max( t, 0f );
			}
			bool grounded = wh.Hit && t < reach && Settle == 0;
			float x = clamp( reach - t, 0f, Travel );
			if ( grounded )
			{
				wheelsDown++;
				var cp = top + down * t;
				GroundPoint[i] = cp;
				float xVel = OnGround[i] != 0 ? clamp( (x - Comp[i]) / dt, -1.5f, 1.5f ) : 0f;
				float fs = springK * x + damperC * xVel;
				float over = x - Travel * 0.8f;
				if ( over > 0f ) fs += springK * over * 6f;
				fs = clamp( fs, 0f, mass * g * 2f );
				Load[i] = fs;
				ForceAt( body, axY * fs, anchor );
				// the tyre: the nose wheel steered by the pedals, rolling along, gripping across, braked on the mains
				float steer = i == 0 ? radians( RudderStick * NoseSteer ) : 0f;
				var f0 = axZ * MathF.Cos( steer ) + axX * MathF.Sin( steer );
				var fwd = (f0 - hn * dot( f0, hn )).Normal;
				var lft = cross( hn, fwd );
				var vc = V + cross( W, cp - P );
				float vf = dot( vc, fwd ), vl = dot( vc, lft );
				float side = -Grip * fs * clamp( vl / 1.5f, -1f, 1f );
				float along = -RollingResistance * fs * clamp( vf / 0.5f, -1f, 1f );
				if ( i > 0 && brakeIn > 0f ) along -= clamp( vf / 0.5f, -1f, 1f ) * MathF.Min( brakeIn * BrakeForce / 2f, Grip * fs );
				ForceAt( body, fwd * along + lft * side, cp );
				SpinAngle[i] += degrees( vf / r * dt ); SpinAngle[i] -= 360f * floor( SpinAngle[i] / 360f );
			}
			else Load[i] = 0f;
			Comp[i] = x;
			OnGround[i] = grounded ? 1 : 0;
			WheelDrop[i] = clamp( t, 0f, reach ) - r - hubUp;
			Physics.RaycastAt( (uint)(Slot0 + i), Isl.ToSbox( top ), Isl.DirToSbox( down ), reach * 1.6f / Isl.Inch, body );
		}
		if ( Settle > 0 ) Settle--;
		if ( wheelsDown > 0 ) body.ApplyTorque( Isl.DirToSbox( axY * (-rR * Iyaw * 1.2f) ) * (1f / (Isl.Inch * Isl.Inch)) );

		// the cannon
		MuzzleWorld = P + axX * (MuzzleAt.x - BodyCenter.x) + axY * (MuzzleAt.y - BodyCenter.y) + axZ * (MuzzleAt.z - BodyCenter.z);
		GunDir = axZ;
		bool fire = Mounted != 0 && Dead == 0 && (sgKeyDown( 1 ) || sgKeyDown( 70 )) && (float)(tick - FireAt) * dt > FireInterval;
		if ( fire )
		{
			FireAt = tick; MuzzleFlash = 2; ShotSeq++;
			Sound.PlayVoice( Voice - 1, ShotSound, Isl.ToSbox( MuzzleWorld ), 0.7f, 1.3f, 4000f );
		}
		if ( MuzzleFlash > 0 ) MuzzleFlash--;

		// the flame
		if ( Flame.IsValid() && thr > 0.05f && Dead == 0 )
		{
			int count = Burn > 0.01f ? 3 : 1;
			for ( int side = 0; side < 2; side++ )
			{
				float sx = side == 0 ? 1f : -1f;
				var nozzle = P + axX * (sx * NozzleAt.x - BodyCenter.x) + axY * (NozzleAt.y - BodyCenter.y) + axZ * (NozzleAt.z - BodyCenter.z);
				for ( int f = 0; f < count; f++ )
					Flame.Emit( Isl.ToSbox( nozzle - axZ * (0.3f * f) ), Isl.DirToSbox( V - axZ * (18f + 40f * Burn) + Random.InSphere( (uint)(tick * 5 + f + side * 3) ) * 1.2f ) * (1f / Isl.Inch) );
			}
		}

		if ( EngineRun > 0.02f )
			Sound.Loop( Voice, EngineSound, Isl.ToSbox( P ), EngineRun * (0.35f + 0.65f * Throttle), EnginePitch * (0.7f + 0.5f * Throttle + 0.2f * clamp( AirSpeed / 150f, 0f, 1f )), 6000f );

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
				float sx = side == 0 ? 1f : -1f;
				LampAt[n] = P + axX * (sx * NavLightAt.x - BodyCenter.x) + axY * (NavLightAt.y - BodyCenter.y) + axZ * (NavLightAt.z - BodyCenter.z); LampDir[n] = Vector3.Zero;
				LampTint[n] = side == 0 ? new Vector4( 1f, 0.1f, 0.08f, NavIntensity ) : new Vector4( 0.1f, 1f, 0.2f, NavIntensity ); LampRangeCone[n] = new Vector2( 4f, 0f ); n++;
			}
			bool strobe = fract( Time.Now * 1.2f ) < 0.08f;
			LampAt[n] = P + axX * (TailLightAt.x - BodyCenter.x) + axY * (TailLightAt.y - BodyCenter.y) + axZ * (TailLightAt.z - BodyCenter.z); LampDir[n] = Vector3.Zero;
			LampTint[n] = new Vector4( 1f, 1f, 1f, strobe ? 12f : 2f ); LampRangeCone[n] = new Vector2( strobe ? 8f : 4f, 0f ); n++;
		}
		if ( thr > 0.05f && Dead == 0 )
		{
			for ( int side = 0; side < 2; side++ )
			{
				float sx = side == 0 ? 1f : -1f;
				LampAt[n] = P + axX * (sx * NozzleAt.x - BodyCenter.x) + axY * (NozzleAt.y - BodyCenter.y) + axZ * (NozzleAt.z - BodyCenter.z - 1f); LampDir[n] = Vector3.Zero;
				LampTint[n] = new Vector4( 1f, 0.55f, 0.2f, 1.2f * thr + 3f * Burn ); LampRangeCone[n] = new Vector2( 5f + 5f * Burn, 0f ); n++;
			}
		}
		if ( MuzzleFlash > 0 )
		{
			LampAt[n] = MuzzleWorld + GunDir * 0.5f; LampDir[n] = GunDir;
			LampTint[n] = new Vector4( 1f, 0.72f, 0.35f, 12f ); LampRangeCone[n] = new Vector2( 16f, 0.55f ); n++;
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
		float pull = clamp( Speed / 120f, 0f, 1f );
		if ( FirstPerson != 0 )
		{
			var eye = P + axX * (SeatEye.x - BodyCenter.x) + axY * (SeatEye.y - BodyCenter.y) + axZ * (SeatEye.z - BodyCenter.z);
			if ( EyeStarted == 0 || CamStarted == 0 ) { EyeSmooth = eye - P; UpSmooth = axY; EyeStarted = 1; CamStarted = 1; }
			EyeSmooth = mix( EyeSmooth, eye - P, 1f - MathF.Exp( -dt * 30f ) );
			UpSmooth = mix( UpSmooth, axY, 1f - MathF.Exp( -dt * 10f ) ).Normal;
			Camera.Set( Isl.ToSbox( P + EyeSmooth + SyntyShells.Shake( P + EyeSmooth ) ), PlanetSpace.CameraRotation( axZ, UpSmooth ), FieldOfView + 8f * pull, 0.1f, 4e10f );
			return;
		}
		var lead = HullVel * (ChasePeriod * 0.5f);
		var anchor = P - axZ * ChaseDistance + axY * ChaseHeight + lead;
		var target = P + axZ * 10f + lead;
		if ( CamStarted == 0 ) { CamPos = anchor; CamVel = Vector3.Zero; CamAnchor = target; CamAnchorVel = Vector3.Zero; CamStarted = 1; }
		float w = 6.2832f / MathF.Max( ChasePeriod, 0.1f );
		var acc = (anchor - CamPos) * (w * w) - CamVel * (2f * w);
		CamVel += acc * dt; CamPos += CamVel * dt;
		var accA = (target - CamAnchor) * (w * w * 2f) - CamAnchorVel * (2f * w * 1.4f);
		CamAnchorVel += accA * dt; CamAnchor += CamAnchorVel * dt;
		var at = CamPos;
		var look = CamAnchor - at;
		Camera.Set( Isl.ToSbox( at + SyntyShells.Shake( at ) ), PlanetSpace.CameraRotation( look.Normal, new Vector3( 0f, 1f, 0f ) ), FieldOfView + 8f * pull, 0.5f, 4e10f );
	}
}
