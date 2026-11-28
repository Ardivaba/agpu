using static Sandbox.Gpu.Glsl;

/// <summary>
/// The quad bike: one rigid body (the scene's dynamic box) on four raycast wheels, no wheel colliders. Every tick each
/// wheel casts a physics ray down the chassis' up axis from the top of its travel (answered the next tick; the hit
/// plane is carried to this tick so the spring sees no latency), a spring and damper along that axis push the chassis
/// up at the hub, and the tyre's force comes from Pacejka's Magic Formula: the slip ratio (the wheel's spin against
/// the ground speed) gives the longitudinal force, the slip angle (the sliding direction against the wheel's heading)
/// the lateral one, both normalised by their peaks into one slip vector so the combined force stays inside the
/// friction circle. The slips relax over a tyre length (so the model holds at a standstill) and each wheel's spin is
/// integrated implicitly against the tyre's slope (so the stiff tyre/wheel loop holds at 60 Hz). The engine is a
/// CVT-like torque curve on the rear axle, the fronts steer with Ackermann's geometry, an anti-roll bar couples each
/// axle's springs. Riding: V next to the quad mounts it (the walker rides, this component drives the camera: a chase
/// camera the mouse orbits), W/S throttle and brake (S at rest reverses), A/D steer, Space the handbrake, V dismounts
/// to its left. SI inside (metres, Newtons, +Y up); the engine's calls take s&amp;box space (inches, +Z up).
/// </summary>
[Title( "Synty vehicle" ), Category( "Synty" ), Icon( "two_wheeler" ), Order( 24 )]
public sealed class SyntyVehicle : GpuComponent
{
	// ---- the chassis (model metres: +Z the nose, +X the left side, the origin on the ground under the tyres)
	/// <summary>The body's box centre in model metres (the scene's body.center): the physics frame's origin.</summary>
	[Property] public Vector3 BodyCenter { get; set; } = new Vector3( 0f, 0.5f, 0f );
	/// <summary>The vehicle's Id: its parts (SyntyVehiclePart) find it by this.</summary>
	[Property] public int Id { get; set; } = 1;
	// the wheels as the FBX has them: 0.59 m tall, hubs 0.415 m off the centre line, 0.725 m ahead and 0.745 m behind it
	[Property] public float TrackHalf { get; set; } = 0.415f;
	[Property] public float FrontAxle { get; set; } = 0.725f;
	[Property] public float RearAxle { get; set; } = 0.745f;
	/// <summary>The hubs' rest height over the ground (model metres).</summary>
	[Property] public float HubHeight { get; set; } = 0.295f;
	[Property] public float WheelRadius { get; set; } = 0.295f;
	/// <summary>The rear wheels' radius where it differs (0: the same); their hubs sit that much higher.</summary>
	[Property] public float RearWheelRadius { get; set; } = 0f;
	/// <summary>The handlebars' or steering wheel's pivot (model metres), the axis it turns on (model frame; the quad's stem
	/// leans back 22 degrees, a car's wheel faces the driver) and how many degrees it turns per degree of steering.</summary>
	[Property] public Vector3 BarsPivot { get; set; } = new Vector3( 0f, 0.85f, 0.32f );
	[Property] public Vector3 BarsAxis { get; set; } = new Vector3( 0f, 0.927f, -0.375f );
	[Property] public float BarsRatio { get; set; } = 1f;
	/// <summary>The lights (model metres; an x is mirrored to both sides): the headlights and their tilt down (degrees), the
	/// tail lights (on with the headlights, flaring under the brakes), the reverse lights (white, while backing), the
	/// indicators (amber, blinking, the arrow keys: left, right, both for hazards); a zero point means none.</summary>
	[Property] public Vector3 HeadlightAt { get; set; } = new Vector3( 0.28f, 0.78f, 1.0f );
	[Property] public float HeadlightTilt { get; set; } = 7f;
	[Property] public Color HeadTint { get; set; } = new Color( 1f, 0.93f, 0.8f );
	[Property, Range( 0f, 80f )] public float HeadIntensity { get; set; } = 14f;
	[Property, Range( 1f, 80f )] public float HeadRange { get; set; } = 26f;
	[Property, Range( 0f, 1f )] public float HeadCone { get; set; } = 0.84f;
	[Property] public Vector3 TailAt { get; set; } = new Vector3( 0f, 0.72f, -1.05f );
	[Property] public Color TailTint { get; set; } = new Color( 1f, 0.12f, 0.08f );
	[Property, Range( 0f, 80f )] public float TailIntensity { get; set; } = 3f;
	[Property, Range( 0f, 80f )] public float BrakeIntensity { get; set; } = 7f;
	[Property] public Vector3 ReverseAt { get; set; } = Vector3.Zero;
	[Property, Range( 0f, 80f )] public float ReverseIntensity { get; set; } = 5f;
	[Property] public Vector3 IndicatorFrontAt { get; set; } = Vector3.Zero;
	[Property] public Vector3 IndicatorRearAt { get; set; } = Vector3.Zero;
	[Property, Range( 0f, 80f )] public float IndicatorIntensity { get; set; } = 3.5f;
	/// <summary>The engine note's pitch at idle (the quad's loop: 1 is the quad, a car lower).</summary>
	[Property] public float EnginePitch { get; set; } = 1f;
	/// <summary>The engine loop's sound (project.json sgpu.events.sounds), its start sound (-1 none) and its voice slot (the start voice the next one).</summary>
	[Property] public int EngineSound { get; set; } = 0;
	[Property] public int StartSound { get; set; } = 1;
	[Property] public int Voice { get; set; } = 20;
	/// <summary>An eight-wheeler's inner axles (model metres ahead of and behind the body's centre; 0 none): drawn wheels that ride the outer axle's suspension.</summary>
	[Property] public float InnerFrontAxle { get; set; } = 0f;
	[Property] public float InnerRearAxle { get; set; } = 0f;
	/// <summary>A turret with a cannon: the turret turns about TurretPivot (model metres) to where the camera looks, the gun elevates
	/// about GunPivot (on the turret), and the left mouse button or F fires a shell (SyntyShells flies it) from MuzzleLength along the
	/// gun at ShellSpeed every FireInterval seconds, with a muzzle flash and the recoil.</summary>
	[Property] public bool Turret { get; set; } = false;
	[Property] public Vector3 TurretPivot { get; set; } = new Vector3( 0f, 2.25f, -0.94f );
	[Property] public Vector3 GunPivot { get; set; } = new Vector3( -0.09f, 2.64f, -0.14f );
	[Property] public float MuzzleLength { get; set; } = 2.2f;
	[Property] public float TurretRate { get; set; } = 60f;
	[Property] public float GunRate { get; set; } = 40f;
	[Property] public float GunMin { get; set; } = -8f;
	[Property] public float GunMax { get; set; } = 25f;
	[Property] public float FireInterval { get; set; } = 0.2f;
	[Property] public float ShellSpeed { get; set; } = 450f;
	[Property] public int ShellKind { get; set; } = 0;
	[Property] public float RecoilImpulse { get; set; } = 1500f;
	[Property] public int ShotSound { get; set; } = 5;
	[Property] public int TurretSound { get; set; } = 7;
	/// <summary>Damage: the hits it takes before it dies (SyntyShells hurts it by strike and blast, a crash by its jolt over CrashJolt m/s^2
	/// at CrashDamage a unit), where it burns (model metres), seconds until it respawns where it started.</summary>
	[Property] public float MaxHealth { get; set; } = 120f;
	[Property] public Vector3 BurnAt { get; set; } = new Vector3( 0f, 0.9f, 1.4f );
	[Property] public float RespawnSeconds { get; set; } = 30f;
	[Property] public float CrashJolt { get; set; } = 80f;
	[Property] public float CrashDamage { get; set; } = 0.3f;
	[Property] public bool Wreck { get; set; } = false;

	// ---- the suspension
	/// <summary>Full travel (metres); the hub rests RestFraction of it up from full droop.</summary>
	[Property] public float Travel { get; set; } = 0.25f;
	[Property, Range( 0.1f, 0.9f )] public float RestFraction { get; set; } = 0.4f;
	/// <summary>A multiplier on the spring rate that holds the quad at rest (1 = exactly that).</summary>
	[Property] public float Stiffness { get; set; } = 1.2f;
	/// <summary>The damping ratio (1 = critical, under it bouncy).</summary>
	[Property] public float Damping { get; set; } = 0.6f;
	/// <summary>The anti-roll bars' rate as a share of the spring rate.</summary>
	[Property] public float AntiRoll { get; set; } = 0.6f;

	// ---- the tyres: Pacejka's Magic Formula y = D sin( C atan( B x - E (B x - atan( B x )) ) ), D = Grip x load
	/// <summary>The peak friction coefficient (sand: under 1).</summary>
	[Property] public float Grip { get; set; } = 0.9f;
	[Property] public float LongB { get; set; } = 10f;
	[Property] public float LongC { get; set; } = 1.65f;
	[Property] public float LongE { get; set; } = 0.97f;
	/// <summary>The slip ratio of the longitudinal curve's peak.</summary>
	[Property] public float PeakSlip { get; set; } = 0.15f;
	/// <summary>The lateral curve's stiffness per radian of slip angle.</summary>
	[Property] public float LatB { get; set; } = 8f;
	[Property] public float LatC { get; set; } = 1.3f;
	[Property] public float LatE { get; set; } = 0.97f;
	/// <summary>The slip angle (radians) of the lateral curve's peak.</summary>
	[Property] public float PeakAngle { get; set; } = 0.18f;
	/// <summary>The tyre's relaxation length (metres): the slips settle over this much rolling.</summary>
	[Property] public float Relaxation { get; set; } = 0.3f;
	/// <summary>The ground speed the slips are measured against at a crawl (metres a second).</summary>
	[Property] public float LowSpeed { get; set; } = 1.5f;
	[Property] public float RollingResistance { get; set; } = 0.03f;
	/// <summary>A wheel's spin inertia with its share of the drivetrain (kg m^2).</summary>
	[Property] public float WheelInertia { get; set; } = 1.2f;
	/// <summary>The rear pair's limited-slip coupling (N m per rad/s of spin difference).</summary>
	[Property] public float AxleCoupling { get; set; } = 30f;

	// ---- the engine and the brakes
	/// <summary>The peak drive torque at the wheels (N m), fading to nothing at TopSpeed like a CVT on its limiter.</summary>
	[Property] public float DriveTorque { get; set; } = 420f;
	/// <summary>The share of the drive torque on the front axle (0: rear-wheel drive).</summary>
	[Property, Range( 0f, 1f )] public float FrontDrive { get; set; } = 0f;
	[Property] public float TopSpeed { get; set; } = 16f;
	[Property] public float ReverseSpeed { get; set; } = 5f;
	[Property] public float BrakeTorque { get; set; } = 500f;
	[Property] public float HandbrakeTorque { get; set; } = 1500f;
	/// <summary>Air drag: the force is this times the speed squared (N s^2/m^2).</summary>
	[Property] public float AirDrag { get; set; } = 0.6f;

	// ---- the steering
	[Property] public float MaxSteer { get; set; } = 32f;
	/// <summary>The steering range at TopSpeed (degrees).</summary>
	[Property] public float HighSpeedSteer { get; set; } = 12f;
	[Property] public float SteerRate { get; set; } = 150f;

	// ---- riding
	[Property] public float MountRange { get; set; } = 2.5f;
	[Property] public float ChaseDistance { get; set; } = 4.5f;
	[Property] public float ChaseHeight { get; set; } = 1.8f;
	/// <summary>The chase rig's spring period (seconds): the camera follows the hull this smoothly, never its bumps.</summary>
	[Property, Range( 0.1f, 1f )] public float ChasePeriod { get; set; } = 0.4f;
	[Property] public float FieldOfView { get; set; } = 70f;
	/// <summary>The rider's eye in first person (model metres: over the seat, a little behind the bars).</summary>
	[Property] public Vector3 SeatEye { get; set; } = new Vector3( 0f, 1.32f, -0.2f );
	/// <summary>How much of the hull's lean the first-person view takes (0 level, 1 all of it).</summary>
	[Property, Range( 0f, 1f )] public float SeatLean { get; set; } = 0.5f;

	[State] public int Mounted;
	[State] public int ToggledAt;
	[State] public int FirstPerson;
	[State] public int Lights;
	[State] public int KeyAt;
	[State] public float CamPitch;
	[State] public float TurretYaw;
	[State] public float GunPitch;
	[State] public int FireAt;
	[State] public int MuzzleFlash;
	[State] public int ShotSeq;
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
	[State] public Vector3 MuzzleAt;
	[State] public Vector3 GunDir;
	[State] public Vector3 CamVel;
	[State] public Vector3 CamAnchor;
	[State] public Vector3 CamAnchorVel;
	/// <summary>For SyntyVehiclePart: each wheel's drop below its rest hub (metres, the suspension's travel) and its turned
	/// angle (degrees); the parts hang off the hull entity's own frame transform, so they never lag the drawn hull.</summary>
	[State] public int PartsReady;
	[State, Size( 4 )] public float[] WheelDrop;
	[State, Size( 4 )] public float[] SpinAngle;
	/// <summary>The hull's pose from the tick (world metres; its left, up and nose axes): every drawn part and both cameras
	/// take it from here, one snapshot, so nothing shakes against anything else.</summary>
	[State] public Vector3 HullPos;
	/// <summary>The hull's velocity this tick (m/s): the cameras lead their springs by it, so they sit where they should at
	/// any steady speed instead of trailing by it (a critically damped spring trails a moving target by 2 v / w).</summary>
	[State] public Vector3 HullVel;
	[State] public Vector3 HullX;
	[State] public Vector3 HullY;
	[State] public Vector3 HullZ;
	/// <summary>The previous tick's pose and the tick's time: frames between ticks draw the pose interpolated, so the quad
	/// stepping at the tick rate never jitters against a camera that moves every frame.</summary>
	[State] public Vector3 HullPosPrev;
	[State] public Vector3 HullXPrev;
	[State] public Vector3 HullYPrev;
	[State] public Vector3 HullZPrev;
	[State] public float TickAt;
	[State] public float TickDt;
	[State] public Vector3 EyeSmooth;
	[State] public Vector3 UpSmooth;
	[State] public int EyeStarted;
	/// <summary>The engine's running level (0 off, 1 running) and its revs (0..1), both with inertia, for the note.</summary>
	[State] public float EngineRun;
	[State] public float EngineRevs;
	/// <summary>The lit lamps this tick, packed for SyntyLights: where (world metres), the beam's axis (zero for a point),
	/// the tint and intensity, the range and the cone's cosine.</summary>
	[State] public int LampCount;
	[State, Size( 12 )] public Vector3[] LampAt;
	[State, Size( 12 )] public Vector3[] LampDir;
	[State, Size( 12 )] public Vector4[] LampTint;
	[State, Size( 12 )] public Vector2[] LampRangeCone;
	/// <summary>The indicators: 0 off, 1 left, 2 right, 3 hazards.</summary>
	[State] public int Indicate;
	/// <summary>The steering angle (degrees, positive left).</summary>
	[State] public float Steer;
	[State] public float Throttle;
	/// <summary>The speed along the nose (metres a second).</summary>
	[State] public float Speed;
	[State] public Vector3 CamPos;
	[State] public float CamYaw;
	[State] public int CamStarted;
	/// <summary>Per wheel (front left, front right, rear left, rear right): the compression from full droop (metres).</summary>
	[State, Size( 4 )] public float[] Comp;
	/// <summary>Per wheel: the spin (rad/s, positive rolling forward).</summary>
	[State, Size( 4 )] public float[] Spin;
	/// <summary>Per wheel: the relaxed slip ratio.</summary>
	[State, Size( 4 )] public float[] Kappa;
	/// <summary>Per wheel: the relaxed slip angle (radians).</summary>
	[State, Size( 4 )] public float[] Alpha;
	/// <summary>Per wheel: the tyre's load (N).</summary>
	[State, Size( 4 )] public float[] Load;
	[State, Size( 4 )] public int[] OnGround;
	[State, Size( 4 )] public Vector3[] GroundPoint;
	[State, Size( 4 )] public Vector3[] GroundNormal;

	/// <summary>The physics query slots of the four wheels (SyntyCarry has 0).</summary>
	/// <summary>The physics query slots of the four wheels: four per vehicle by its Id (the quad 22..25, the car 38..41, the cart 42..45; SyntyCarry has 0, the bike 14..15, the helicopter 16, the plane 17). Two vehicles on one set read each other's rays.</summary>
	int Slot0 => 18 + Id * 4;
	/// <summary>The shell's hitscan query slot (60 + Id).</summary>

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;

	/// <summary>Pacejka's Magic Formula with D = 1: the force as a share of the peak for a slip x.</summary>
	static float Magic( float x, float b, float c, float e )
	{
		float bx = b * x;
		return MathF.Sin( c * MathF.Atan( bx - e * (bx - MathF.Atan( bx )) ) );
	}

	/// <summary>A force in Newtons at a point in metres, handed to the body in its own units.</summary>
	float RearRadius => RearWheelRadius > 0f ? RearWheelRadius : WheelRadius;
	float RadiusAt( int wheel ) => wheel < 2 ? WheelRadius : RearRadius;
	public float HubAt( int wheel ) => wheel < 2 ? HubHeight : HubHeight + RearRadius - WheelRadius;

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

	static void ForceAt( Rigidbody body, Vector3 force, Vector3 point )
	{
		body.ApplyForceAt( Isl.DirToSbox( force ) * (1f / Isl.Inch), Isl.ToSbox( point ) );
	}

	/// <summary>Whether this craft is the one the rider's V goes to: no craft of any kind already carries the rider (the
	/// walker's own flag lands a tick late, and two crafts in range would both take a press in the same tick), and none
	/// in its own mount range is nearer to the rider's feet than this one (a tie to the lower Id).</summary>
	bool MountFree( Vector3 feet, float mine )
	{
		foreach ( var q in Scene.All<SyntyVehicle>() ) { if ( q.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( q.WorldPosition ) ); if ( d < q.MountRange && (d < mine || (d == mine && q.Id < Id)) && q.Id != Id ) return false; }
		foreach ( var b in Scene.All<SyntyBike>() ) { if ( b.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( b.WorldPosition ) ); if ( d < b.MountRange && (d < mine || (d == mine && b.Id < Id)) && b.Id != Id ) return false; }
		foreach ( var j in Scene.All<SyntyJetSki>() ) { if ( j.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( j.WorldPosition ) ); if ( d < j.MountRange && (d < mine || (d == mine && j.Id < Id)) && j.Id != Id ) return false; }
		foreach ( var s in Scene.All<SyntyBoat>() ) { if ( s.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( s.WorldPosition ) ); if ( d < s.MountRange && (d < mine || (d == mine && s.Id < Id)) && s.Id != Id ) return false; }
		foreach ( var h in Scene.All<SyntyHeli>() ) { if ( h.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( h.WorldPosition ) ); if ( d < h.MountRange && (d < mine || (d == mine && h.Id < Id)) && h.Id != Id ) return false; }
		foreach ( var pl in Scene.All<SyntyPlane>() ) { if ( pl.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( pl.WorldPosition ) ); if ( d < pl.MountRange && (d < mine || (d == mine && pl.Id < Id)) && pl.Id != Id ) return false; }
		foreach ( var tk in Scene.All<SyntyTank>() ) { if ( tk.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( tk.WorldPosition ) ); if ( d < tk.MountRange && d < mine ) return false; }
		foreach ( var jt in Scene.All<SyntyJet>() ) { if ( jt.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( jt.WorldPosition ) ); if ( d < jt.MountRange && d < mine ) return false; }
		return true;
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
		var axX = Isl.DirFromSbox( rot * Vector3.Right );      // the model's +X: its left side
		var axY = Isl.DirFromSbox( rot * Vector3.Up );
		var axZ = Isl.DirFromSbox( rot * Vector3.Backward );   // the nose
		float mass = MathF.Max( body.Mass, 1f );
		float g = 9.81f;
		float vFwd = dot( V, axZ );
		Speed = vFwd;

		// mounting: V next to the quad; V again puts the walker down on its left
		var walker = Scene.First<FlatWalker>();
		bool press = sgKeyPressed( Keys.V ) > 0.5f && tick - ToggledAt > 12;
		if ( SpawnSet == 0 ) { SpawnSet = 1; SpawnPos = P; SpawnFwd = axZ; SpawnUp = axY; }
		if ( Dead == 0 && Damage >= MaxHealth )
		{
			Dead = 1; DeadAt = tick; DeathSeq++; Lights = 0;
			if ( Mounted != 0 )
			{
				Mounted = 0; ToggledAt = tick;
				walker.Dismount( P + axX * (TrackHalf + 0.9f) - new Vector3( 0f, BodyCenter.y - 0.1f, 0f ), axZ );
				walker.Shove( new Vector3( 0f, 5f, 0f ) + axX * 4f );
			}
		}
		if ( Dead != 0 && (float)(tick - DeadAt) * dt > RespawnSeconds )
		{
			Dead = 0; Damage = 0f; Settle = 3;
			body.SetTransform( Isl.ToSbox( SpawnPos ), PlanetSpace.CameraRotation( -SpawnFwd, SpawnUp ) );
			body.SetVelocity( Vector3.Zero, Vector3.Zero );
			for ( int w = 0; w < 4; w++ ) { OnGround[w] = 0; Spin[w] = 0f; Kappa[w] = 0f; Alpha[w] = 0f; }
		}
		float hurt01 = clamp( Damage / MaxHealth, 0f, 1f );
		Burning = Dead != 0 ? ((float)(tick - DeadAt) * dt < 20f ? 2 : 1) : hurt01 > 0.8f ? 2 : hurt01 > 0.5f ? 1 : 0;
		BurnPos = P + axX * BurnAt.x + axY * (BurnAt.y - BodyCenter.y) + axZ * BurnAt.z;
		if ( Mounted == 0 )
		{
			if ( press && Dead == 0 && walker.IsValid() && walker.Mounted == 0 && walker.Feet.Distance( P ) < MountRange && MountFree( walker.Feet, walker.Feet.Distance( P ) ) ) { Mounted = 1; ToggledAt = tick; CamStarted = 0; CamYaw = 0f; walker.Mount(); }
		}
		else if ( press )
		{
			Mounted = 0;
			ToggledAt = tick;
			walker.Dismount( P + axX * (TrackHalf + 0.9f) - new Vector3( 0f, BodyCenter.y - 0.1f, 0f ), axZ );
		}
		// riding keys: C the camera (chase / the seat), L the lights
		if ( Mounted != 0 && tick - KeyAt > 12 )
		{
			if ( sgKeyPressed( Keys.C ) > 0.5f ) { FirstPerson = 1 - FirstPerson; KeyAt = tick; CamStarted = 0; }   // the chase rig restarts behind the hull, not from where it was left
			if ( sgKeyPressed( Keys.L ) > 0.5f ) { Lights = 1 - Lights; KeyAt = tick; }
			// the indicators: the left and right arrows (again to cancel), both held for the hazards
			bool left = sgKeyPressed( 37 ) > 0.5f, rightKey = sgKeyPressed( 39 ) > 0.5f;
			if ( left && rightKey ) { Indicate = Indicate == 3 ? 0 : 3; KeyAt = tick; }
			else if ( left ) { Indicate = Indicate == 1 ? 0 : 1; KeyAt = tick; }
			else if ( rightKey ) { Indicate = Indicate == 2 ? 0 : 2; KeyAt = tick; }
		}
		if ( Mounted == 0 ) Indicate = 0;
		// the engine note (the battlefield motorcycle's idle loop, the quad's as well there): the start when mounting, then
		// the loop pitched by the revs (the driven wheels' spin against the top speed) and the throttle, louder under load
		// the sounds by their index in project.json's sgpu.events.sounds: 0 sounds/atv_idle.wav, 1 sounds/atv_start.wav.
		// The engine runs up over half a second when the rider gets on and winds down over two when they get off (the
		// revs sag, the note sinks and fades), not a cut; the revs follow the wheels and the throttle with some inertia.
		if ( Mounted != 0 && tick - ToggledAt < 2 && StartSound >= 0 ) Sound.PlayVoice( Voice + 1, StartSound, Isl.ToSbox( P ), 0.9f, 1f, 2400f );
		float runTarget = Mounted != 0 ? 1f : 0f;
		EngineRun += (runTarget - EngineRun) * (1f - MathF.Exp( -dt * (Mounted != 0 ? 4f : 0.9f) ));
		float wheelRevs = clamp( MathF.Abs( Spin[2] + Spin[3] ) * 0.5f * RearRadius / TopSpeed, 0f, 1f );
		float throttleNow = Mounted != 0 ? clamp( Key( 87 ) + Key( 83 ), 0f, 1f ) : 0f;
		float revsTarget = Mounted != 0 ? MathF.Max( wheelRevs, 0.35f * throttleNow ) : 0f;
		EngineRevs += (revsTarget - EngineRevs) * (1f - MathF.Exp( -dt * (revsTarget > EngineRevs ? 3f : 1.5f) ));
		if ( EngineRun > 0.02f )
		{
			float pitch = EnginePitch * mix( 0.55f, 0.8f + 0.9f * EngineRevs + 0.2f * throttleNow, EngineRun );
			float volume = EngineRun * (0.5f + 0.5f * MathF.Max( EngineRevs, throttleNow * 0.7f ));
			Sound.Loop( Voice, EngineSound, Isl.ToSbox( P ), volume, pitch, 2400f );
		}

		// the rider's input
		float throttleIn = 0f, brake = 0f, steerIn = 0f, hand = 0f;
		if ( Mounted != 0 )
		{
			float fwdKey = Key( 87 ), backKey = Key( 83 );
			steerIn = Key( 65 ) - Key( 68 );
			hand = Key( 32 );
			if ( fwdKey > 0.5f && vFwd < -0.5f ) brake = 1f;          // W while rolling back: brake first
			else if ( backKey > 0.5f && vFwd > 0.5f ) brake = 1f;     // S while rolling on: brake, reverse once stopped
			else throttleIn = fwdKey - backKey;
			if ( throttleIn == 0f && brake == 0f && MathF.Abs( vFwd ) < 0.4f ) brake = 0.3f;   // coasting to a stop: the brakes settle it
			CamYaw += -iMouseDelta.x * 0.0022f;
			CamPitch = Math.Clamp( CamPitch + iMouseDelta.y * 0.0022f, -1.2f, 1.2f );
		}
		else brake = 0.5f;   // parked: the brakes hold it on the slope
		Throttle = throttleIn;

		// the steering: a narrower range at speed, rate limited, Ackermann split between the two fronts
		float steerRange = mix( MaxSteer, HighSpeedSteer, clamp( MathF.Abs( vFwd ) / TopSpeed, 0f, 1f ) );
		float steerTarget = steerIn * steerRange;
		float steerStep = SteerRate * dt * (MathF.Abs( steerIn ) > 0.01f ? 1f : 1.5f);
		Steer += clamp( steerTarget - Steer, -steerStep, steerStep );
		float wheelbase = FrontAxle + RearAxle;
		float sAbs = MathF.Abs( radians( Steer ) );
		float inner = sAbs, outer = sAbs;
		if ( sAbs > 1e-3f )
		{
			float turnR = wheelbase / MathF.Tan( sAbs );
			inner = MathF.Atan( wheelbase / MathF.Max( turnR - TrackHalf, 0.2f ) );
			outer = MathF.Atan( wheelbase / (turnR + TrackHalf) );
		}
		float steerSign = Steer >= 0f ? 1f : -1f;

		// the springs: sized so the quad rests at RestFraction of the travel
		float restX = Travel * RestFraction;
		float springK = mass * g * 0.25f / restX * Stiffness;
		float damperC = 2f * Damping * MathF.Sqrt( springK * mass * 0.25f );
		float hubUp = Travel - restX;              // how far over the rest hub the ray starts (full compression)
		float totalLoad = 0f;
		var down = -axY;

		for ( int i = 0; i < 4; i++ )
		{
			float sx = (i & 1) == 0 ? 1f : -1f;    // 0, 2: the left wheels
			float lz = i < 2 ? FrontAxle : -RearAxle;
			float wr = RadiusAt( i );
			float reach = Travel + wr;
			var anchor = P + axX * (sx * TrackHalf) + axY * (HubAt( i ) - BodyCenter.y) + axZ * lz;
			var top = anchor + axY * hubUp;

			// last tick's ray, carried to this tick: the hit plane under the current ray
			var hit = Physics.Result( (uint)(Slot0 + i) );
			float t = reach * 2f;
			var hn = new Vector3( 0f, 1f, 0f );
			if ( hit.Hit )
			{
				var hp = Isl.FromSbox( hit.HitPosition );
				hn = Isl.DirFromSbox( hit.Normal );
				float dd = dot( down, hn );
				t = dd < -0.2f ? dot( hp - top, hn ) / dd : hit.Distance * Isl.Inch;
				t = MathF.Max( t, 0f );
			}
			bool grounded = hit.Hit && t < reach && Settle == 0;
			float x = clamp( reach - t, 0f, Travel );

			// the drive, the brakes (never flipping the spin within a tick) and the rear pair's coupling
			float driveShare = i < 2 ? FrontDrive * 0.5f : (1f - FrontDrive) * 0.5f;
			float w0 = Spin[i];
			float tDrive = 0f;
			if ( throttleIn > 0.01f ) { float r1 = clamp( w0 * wr / TopSpeed, 0f, 1f ); tDrive = throttleIn * DriveTorque * (1f - r1 * r1 * r1) * driveShare; }
			else if ( throttleIn < -0.01f ) { float r2 = clamp( -w0 * wr / ReverseSpeed, 0f, 1f ); tDrive = throttleIn * DriveTorque * (1f - r2 * r2 * r2) * driveShare; }
			float tBrakeMax = brake * BrakeTorque + (i >= 2 ? hand * HandbrakeTorque : 0f);
			float tBrake = -clamp( w0 * WheelInertia / dt, -tBrakeMax, tBrakeMax );
			float tCouple = i >= 2 ? -AxleCoupling * (w0 - Spin[i == 2 ? 3 : 2]) : 0f;

			if ( grounded )
			{
				var cp = top + down * t;
				GroundPoint[i] = cp;
				GroundNormal[i] = hn;

				// the spring and the damper along the chassis' axis at the hub; the last fifth of the travel is the bump stop
				// the damper sees the ground through a ray: a facet edge of the terrain at speed is a step the ray reads in one tick, and an
				// unclamped damper turns that into a kick that launches the hull (the bikes flipped in fast turns on the sand), so its velocity is capped
				float xVel = OnGround[i] != 0 ? clamp( (x - Comp[i]) / dt, -1.5f, 1.5f ) : 0f;
				float fs = springK * x + damperC * xVel;
				float over = x - Travel * 0.8f;
				if ( over > 0f ) fs += springK * over * 6f;
				fs = clamp( fs, 0f, mass * g * 2.5f );
				Load[i] = fs;
				totalLoad += fs;
				ForceAt( body, axY * fs, anchor );

				// the tyre's frame on the ground: the steered heading flattened onto the contact plane, the left across it
				float delta = i < 2 ? steerSign * (sx * steerSign > 0f ? inner : outer) : 0f;
				var f0 = axZ * MathF.Cos( delta ) + axX * MathF.Sin( delta );
				var fwd = f0 - hn * dot( f0, hn );
				fwd = fwd.Length > 1e-4f ? fwd.Normal : axZ;
				var lft = cross( hn, fwd );
				var vc = V + cross( W, cp - P );
				float vf = dot( vc, fwd ), vl = dot( vc, lft );
				float vref = MathF.Max( MathF.Abs( vf ), LowSpeed );
				float relax = clamp( dt * vref / Relaxation, 0f, 1f );
				float muFz = Grip * fs;

				// the slip angle relaxes toward the sliding direction
				Alpha[i] += (atan( vl, vref ) - Alpha[i]) * relax;

				// the spin: implicit in the tyre's longitudinal slope, so the stiff wheel/tyre loop can't blow up at 60 Hz
				float kPred = Kappa[i] + ((w0 * wr - vf) / vref - Kappa[i]) * relax;
				float fx0 = Magic( kPred, LongB, LongC, LongE );
				float slope = MathF.Max( (Magic( kPred + 0.01f, LongB, LongC, LongE ) - fx0) / 0.01f, 0f );
				float gain = dt * wr * wr * muFz * slope * relax / (WheelInertia * vref);
				float tFricMax = MathF.Abs( w0 * wr - vf ) * WheelInertia / (wr * dt);
				float tFric = clamp( -wr * muFz * fx0, -tFricMax, tFricMax );
				float w1 = w0 + dt / WheelInertia * (tDrive + tBrake + tCouple + tFric) / (1f + gain);
				Spin[i] = w1;
				Kappa[i] += ((w1 * wr - vf) / vref - Kappa[i]) * relax;

				// combined slip: both slips normalised by their peaks make one slip vector, each curve read at its length,
				// the force split along it, so the total stays inside the friction circle
				float nx = Kappa[i] / PeakSlip, ny = Alpha[i] / PeakAngle;
				float rho = MathF.Max( MathF.Sqrt( nx * nx + ny * ny ), 1e-4f );
				float fx = muFz * Magic( rho * PeakSlip, LongB, LongC, LongE ) * (nx / rho);
				float fy = muFz * Magic( rho * PeakAngle, LatB, LatC, LatE ) * (ny / rho);
				float frr = -RollingResistance * fs * clamp( vf / 0.3f, -1f, 1f );
				ForceAt( body, fwd * (fx + frr) - lft * fy, cp );
			}
			else
			{
				// in the air: the wheel spins up or brakes freely, the slips fade
				Spin[i] = w0 + dt / WheelInertia * (tDrive + tBrake + tCouple);
				Kappa[i] *= 0.9f;
				Alpha[i] *= 0.9f;
				Load[i] = 0f;
			}
			Comp[i] = x;
			OnGround[i] = grounded ? 1 : 0;
			// the wheel's drop below its rest hub for its mesh: on the ground where the ray met it, at full droop in the air; its turn
			WheelDrop[i] = clamp( t, 0f, reach ) - wr - hubUp;
			float ang = SpinAngle[i] + degrees( Spin[i] * dt );
			SpinAngle[i] = ang - 360f * floor( ang / 360f );

			// the next tick's ray, from the top of the travel down the chassis' axis (past the reach: a plane for the carry-over)
			Physics.RaycastAt( (uint)(Slot0 + i), Isl.ToSbox( top ), Isl.DirToSbox( down ), reach * 1.6f / Isl.Inch, body );
		}

		if ( Settle > 0 ) Settle--;
		// the anti-roll bars: the more compressed side of an axle is lifted, the other pulled down
		for ( int a = 0; a < 2; a++ )
		{
			int li = a * 2, ri = a * 2 + 1;
			if ( OnGround[li] == 0 || OnGround[ri] == 0 ) continue;
			float arb = AntiRoll * springK * (Comp[li] - Comp[ri]);
			float lzA = a == 0 ? FrontAxle : -RearAxle;
			var hubY = axY * (HubAt( a * 2 ) - BodyCenter.y) + axZ * lzA;
			ForceAt( body, axY * arb, P + axX * TrackHalf + hubY );
			ForceAt( body, axY * -arb, P - axX * TrackHalf + hubY );
		}

		// the hull's pose for the parts and the cameras (the last one kept for the frames in between), the lamps for the lamp grid
		if ( PartsReady == 0 ) { HullPosPrev = P; HullXPrev = axX; HullYPrev = axY; HullZPrev = axZ; }
		else { HullPosPrev = HullPos; HullXPrev = HullX; HullYPrev = HullY; HullZPrev = HullZ; }
		float jolt = (V - VelPrev).Length / dt;
		VelPrev = V;
		if ( SpawnSet != 0 && Settle == 0 && Dead == 0 && jolt > CrashJolt ) Damage += (jolt - CrashJolt) * CrashDamage;
		HullPos = P; HullX = axX; HullY = axY; HullZ = axZ; HullVel = V;
		TickAt = Time.Now; TickDt = MathF.Max( dt, 1e-3f );
		// the lamps lit this tick, packed for the lamp grid: the headlights (L), the tail lights with them and flaring under
		// the brakes, the reverse lights while backing, the indicators blinking
		var beam = (axZ * MathF.Cos( radians( HeadlightTilt ) ) - axY * MathF.Sin( radians( HeadlightTilt ) )).Normal;
		// the turret and the cannon: the turret follows the camera's look at its own rate, the gun elevates to its pitch
		if ( Turret )
		{
			float wantYaw = Mounted != 0 ? degrees( CamYaw ) : TurretYaw;
			float dYaw = wantYaw - TurretYaw; dYaw -= 360f * floor( (dYaw + 180f) / 360f );
			float stepYaw = clamp( dYaw, -TurretRate * dt, TurretRate * dt );
			TurretYaw += stepYaw; TurretYaw -= 360f * floor( (TurretYaw + 180f) / 360f );
			float wantPitch = Mounted != 0 ? clamp( degrees( CamPitch ), GunMin, GunMax ) : GunPitch;
			GunPitch += clamp( wantPitch - GunPitch, -GunRate * dt, GunRate * dt );
			if ( MathF.Abs( stepYaw ) > 0.02f ) Sound.Loop( Voice - 2, TurretSound, Isl.ToSbox( P ), 0.35f, 1f, 1200f );
			float ty = radians( TurretYaw ), gp = radians( GunPitch );
			var turretFwd = axZ * MathF.Cos( ty ) + axX * MathF.Sin( ty );
			GunDir = (turretFwd * MathF.Cos( gp ) + axY * MathF.Sin( gp )).Normal;
			var gunLocal = PartLocal( 11 );
			var gunAt = P + axX * gunLocal.x + axY * gunLocal.y + axZ * gunLocal.z;
			MuzzleAt = gunAt + GunDir * MuzzleLength;
			bool fire = Mounted != 0 && (sgKeyDown( 1 ) || sgKeyDown( 70 )) && (float)(tick - FireAt) * dt > FireInterval;
			if ( fire )
			{
				FireAt = tick; MuzzleFlash = 2; ShotSeq++;
				Sound.PlayVoice( Voice + 1, ShotSound, Isl.ToSbox( MuzzleAt ), 1f, 1f, 4000f );
				ForceAt( body, -GunDir * (RecoilImpulse / dt), gunAt );
			}
			if ( MuzzleFlash > 0 ) MuzzleFlash--;
		}
		int n = 0;
		bool braking = Mounted != 0 && (brake > 0.4f || hand > 0.5f);   // the pedal, not the parked hold
		bool backing = throttleIn < -0.01f || vFwd < -0.3f;
		bool blink = ((int)(Time.Now * 1.6f) & 1) == 0;
		for ( int side = 0; side < 2; side++ )
		{
			float sx = side == 0 ? 1f : -1f;
			if ( Lights != 0 && n < 12 )
			{
				LampAt[n] = P + axX * (sx * HeadlightAt.x) + axY * (HeadlightAt.y - BodyCenter.y) + axZ * HeadlightAt.z; LampDir[n] = beam;
				LampTint[n] = new Vector4( HeadTint.Rgb, HeadIntensity ); LampRangeCone[n] = new Vector2( HeadRange, HeadCone ); n++;
			}
			float tail = (Lights != 0 ? TailIntensity : 0f) + (braking ? BrakeIntensity : 0f);
			if ( tail > 0f && n < 12 && (side == 0 || TailAt.x > 0.01f) )
			{
				LampAt[n] = P + axX * (sx * TailAt.x) + axY * (TailAt.y - BodyCenter.y) + axZ * TailAt.z; LampDir[n] = -axZ;
				LampTint[n] = new Vector4( TailTint.Rgb, tail ); LampRangeCone[n] = new Vector2( braking ? 6f : 4f, 0.3f ); n++;
			}
			if ( backing && ReverseAt.Length > 0.01f && n < 12 )
			{
				LampAt[n] = P + axX * (sx * ReverseAt.x) + axY * (ReverseAt.y - BodyCenter.y) + axZ * ReverseAt.z; LampDir[n] = -axZ;
				LampTint[n] = new Vector4( 1f, 1f, 1f, ReverseIntensity ); LampRangeCone[n] = new Vector2( 7f, 0.5f ); n++;
			}
			bool wanted = Indicate == 3 || (Indicate == 1 && side == 0) || (Indicate == 2 && side == 1);
			if ( wanted && blink )
			{
				if ( IndicatorFrontAt.Length > 0.01f && n < 12 )
				{
					LampAt[n] = P + axX * (sx * IndicatorFrontAt.x) + axY * (IndicatorFrontAt.y - BodyCenter.y) + axZ * IndicatorFrontAt.z; LampDir[n] = Vector3.Zero;
					LampTint[n] = new Vector4( 1f, 0.6f, 0.1f, IndicatorIntensity ); LampRangeCone[n] = new Vector2( 4f, 0f ); n++;
				}
				if ( IndicatorRearAt.Length > 0.01f && n < 12 )
				{
					LampAt[n] = P + axX * (sx * IndicatorRearAt.x) + axY * (IndicatorRearAt.y - BodyCenter.y) + axZ * IndicatorRearAt.z; LampDir[n] = Vector3.Zero;
					LampTint[n] = new Vector4( 1f, 0.6f, 0.1f, IndicatorIntensity ); LampRangeCone[n] = new Vector2( 4f, 0f ); n++;
				}
			}
		}
		if ( MuzzleFlash > 0 && n < 12 )
		{
			LampAt[n] = MuzzleAt + GunDir * 0.3f; LampDir[n] = GunDir;
			LampTint[n] = new Vector4( 1f, 0.72f, 0.35f, 20f * MuzzleFlash / 2f ); LampRangeCone[n] = new Vector2( 22f, 0.55f ); n++;
		}
		LampCount = n;
		PartsReady = 1;

		// air drag, and a hold at a crawl with no input (the relaxed tyres alone let it creep down the slope)
		float vLen = V.Length;
		if ( vLen > 0.1f ) body.ApplyForce( Isl.DirToSbox( V * (-AirDrag * vLen) ) * (1f / Isl.Inch) );
		if ( throttleIn == 0f && vLen < 0.3f && totalLoad > 0f )
		{
			var hold = V * (-mass * 4f);
			float holdMax = 0.5f * Grip * totalLoad;
			if ( hold.Length > holdMax ) hold = hold.Normal * holdMax;
			body.ApplyForce( Isl.DirToSbox( hold ) * (1f / Isl.Inch) );
		}
	}

	/// <summary>A part's rotation (s&amp;box): a wheel turned by its spin about the hull's left axis (the one wheel mesh is the
	/// front left; the right wheels are turned round to face out, so their spin runs the other way), the fronts yawed by
	/// the steering; the handlebars turned about the stem's leaning axis.</summary>
	/// <summary>How far this frame stands between the last tick and the next (0..1): the engine's TickAlpha, so the parts and
	/// the cameras blend exactly as the engine blends physics-driven instances, whatever the frame rate.</summary>
	public float Blend() => Time.TickAlpha;   // the engine's own fraction: what it blends physics-driven instances by
	/// <summary>The hull's pose as drawn this frame: the tick's snapshot interpolated from the previous one.</summary>
	public Vector3 DrawPos() => mix( HullPosPrev, HullPos, Blend() );
	public Vector3 DrawX() => mix( HullXPrev, HullX, Blend() ).Normal;
	public Vector3 DrawY() => mix( HullYPrev, HullY, Blend() ).Normal;
	public Vector3 DrawZ() => mix( HullZPrev, HullZ, Blend() ).Normal;
	/// <summary>The hull's rotation (s&amp;box) as drawn: the nose along DrawZ, up along DrawY.</summary>
	public Rotation HullRotation() => PlanetSpace.CameraRotation( -DrawZ(), DrawY() );

	/// <summary>An inner wheel's (6..9: front left, front right, rear left, rear right), the turret's (10) or the gun's (11) place in
	/// the body's frame (model metres from the body's centre); the gun's swings with the turret.</summary>
	public Vector3 PartLocal( int part )
	{
		if ( part == 12 ) return -BodyCenter;
		if ( part == 10 ) return TurretPivot - BodyCenter;
		if ( part == 11 )
		{
			var o = GunPivot - TurretPivot;
			float ty = radians( TurretYaw ), c = MathF.Cos( ty ), s = MathF.Sin( ty );
			return TurretPivot + new Vector3( o.x * c + o.z * s, o.y, -o.x * s + o.z * c ) - BodyCenter;
		}
		int k = part - 6;
		float sx = (k & 1) == 0 ? 1f : -1f;
		return new Vector3( sx * TrackHalf, HubHeight - BodyCenter.y - WheelDrop[k], k < 2 ? InnerFrontAxle : -InnerRearAxle );
	}

	public Rotation PartRotation( int part )
	{
		var rot = HullRotation();
		if ( part == 10 ) return rot * Rotation.FromAxis( Vector3.Up, TurretYaw );
		if ( part == 11 ) return rot * Rotation.FromAxis( Vector3.Up, TurretYaw ) * Rotation.FromAxis( Vector3.Right, -GunPitch );
		if ( part >= 6 && part <= 9 ) part -= 6;   // an inner wheel turns like the outer wheel on its side
		if ( part >= 5 ) return rot;
		if ( part < 4 )
		{
			bool left = (part & 1) == 0;
			float steer = part < 2 ? Steer : 0f;
			return rot * Rotation.FromAxis( Vector3.Up, steer + (left ? 0f : 180f) ) * Rotation.FromAxis( Vector3.Right, (left ? 1f : -1f) * SpinAngle[part] );
		}
		return rot * Rotation.FromAxis( Isl.DirToSbox( BarsAxis.Normal ), Steer * BarsRatio );
	}

	protected override void OnUpdate()
	{
		// the body entity's own mesh stays hidden: the hull is drawn as a part from the tick's snapshot, like the wheels
		GameObject.Visible = false;
		if ( Mounted == 0 || PartsReady == 0 ) return;
		float dt = Time.Delta;
		var P = DrawPos();
		var axX = DrawX(); var axY = DrawY(); var axZ = DrawZ();
		var flat = new Vector3( axZ.x, 0f, axZ.z );
		flat = flat.Length > 0.05f ? flat.Normal : new Vector3( 0f, 0f, 1f );
		float yaw = atan( flat.x, flat.z ) + CamYaw;
		float pull = clamp( MathF.Abs( Speed ) / TopSpeed, 0f, 1f );
		if ( FirstPerson != 0 )
		{
			// the seat: the rider's eye on the hull, the mouse looks round from the nose, the hull's lean felt at half,
			// the eye and the lean eased a little (a head on a neck, not a bolt on the frame)
			var eye = P + axX * SeatEye.x + axY * (SeatEye.y - BodyCenter.y) + axZ * SeatEye.z;
			var upT = mix( new Vector3( 0f, 1f, 0f ), axY, SeatLean ).Normal;
			var eyeOff = eye - P;
			if ( EyeStarted == 0 ) { EyeSmooth = eyeOff; UpSmooth = upT; EyeStarted = 1; }
			float ease = 1f - MathF.Exp( -22f * dt );
			EyeSmooth = mix( EyeSmooth, eyeOff, ease );   // the offset in the world (it turns with the hull): the eye rides the hull, its wobble eased
			UpSmooth = mix( UpSmooth, upT, ease ).Normal;
			var fwd = new Vector3( MathF.Sin( yaw ) * MathF.Cos( CamPitch ), MathF.Sin( CamPitch ), MathF.Cos( yaw ) * MathF.Cos( CamPitch ) );
			Camera.Set( Isl.ToSbox( P + EyeSmooth + SyntyShells.Shake( P + EyeSmooth ) ), PlanetSpace.CameraRotation( fwd.Normal, UpSmooth ), FieldOfView + 6f * pull, 0.1f, 4e10f );
			return;
		}
		EyeStarted = 0;
		// the chase rig: a critically damped spring follows a point over the hull and another the camera's seat behind it,
		// yaw from the hull alone (never its pitch or roll), so the suspension's dips and the bumps never reach the view;
		// it hangs back and widens a little with speed, the mouse orbits it
		float w = 6.2831853f / MathF.Max( ChasePeriod, 0.05f ), k = w * w, c = 2f * w;
		var lead = HullVel * (2f / w);   // what a critically damped spring trails a target moving at HullVel by: fed forward, it sits on the target
		var anchorT = P + new Vector3( 0f, 0.7f, 0f ) + lead;
		var back = new Vector3( MathF.Sin( yaw ), 0f, MathF.Cos( yaw ) );
		if ( CamStarted == 0 )
		{
			CamAnchor = anchorT; CamAnchorVel = Vector3.Zero;
			CamPos = anchorT - back * ChaseDistance + new Vector3( 0f, ChaseHeight - 0.7f, 0f ); CamVel = Vector3.Zero;
			CamStarted = 1;
		}
		CamAnchorVel += (k * (anchorT - CamAnchor) - c * CamAnchorVel) * dt;
		CamAnchor += CamAnchorVel * dt;
		var target = CamAnchor - back * (ChaseDistance + 1.5f * pull) + new Vector3( 0f, ChaseHeight - 0.7f + 0.3f * pull, 0f ) + lead;
		CamVel += (k * (target - CamPos) - c * CamVel) * dt;
		CamPos += CamVel * dt;
		// the camera stays out of walls and the sand: the ray scene from the anchor to the camera
		// the clearance trace starts above the quad (its own rack and bars must never catch it: a catch snapped the camera
		// in behind the quad and let go the next frame, a vibration that grew with speed) and ignores anything within 1.5 m
		var traceFrom = CamAnchor + new Vector3( 0f, 1.0f, 0f );
		var toCam = CamPos - traceFrom;
		float len = toCam.Length;
		var at = CamPos;
		if ( len > 0.1f )
		{
			var trace = Scene.Trace( Isl.ToSbox( traceFrom ), Isl.DirToSbox( toCam / len ), (len + 0.3f) / Isl.Inch );
			float hitAt = trace.Distance * Isl.Inch;
			if ( trace.Hit && hitAt > 1.5f && hitAt < len + 0.7f ) at = traceFrom + toCam / len * MathF.Max( hitAt - 0.7f, 1.5f );   // 0.7 m clear of the hit: past the camera's near plane
		}
		var look = CamAnchor - at;
		Camera.Set( Isl.ToSbox( at + SyntyShells.Shake( at ) ), PlanetSpace.CameraRotation( look.Normal, new Vector3( 0f, 1f, 0f ) ), FieldOfView + 8f * pull, 0.5f, 4e10f );
	}
}
