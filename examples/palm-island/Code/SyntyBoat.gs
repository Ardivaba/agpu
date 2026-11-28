using static Sandbox.Gpu.Glsl;

/// <summary>
/// A motor boat (the lifeguard RIB with its outboard, the power boat with its wheel): one rigid body the sea's
/// buoyancy carries, driven every tick by the jet ski's water model sized to the hull: the propeller's thrust at the
/// stern along the steered nose (the stern swings round the steering), a keel that sheds sideways slip so the hull
/// carves, planing lift with speed, righting as a hull rights itself (four corner springs on the water at the hull's
/// own corners, no net lift, a lean into the turn), yaw damping, the sea's drag; a bed trace so the prop only pushes
/// over real depth. Riding: V next to it (wading, swimming or on the sand) mounts, W/S throttle and reverse, A/D
/// steer, C the camera (the chase rig or the helm), L the lights (a white searchlight ahead, the red port and green
/// starboard navigation lights, through the lamp grid), V steps off to its left. The drawn parts (Code/SyntyVehiclePart.gs,
/// Craft 2): the hull, the wheel turning on its own axis, an outboard motor swinging with the steering and its
/// propeller spinning with the throttle, all from this tick's pose blended by the engine's TickAlpha. The engine note is
/// the quad's loop at the boat's own pitch, run up on mounting and wound down on stepping off; the wake is foam the
/// sea draws from the trails map behind the stern. SI inside (metres, Newtons, +Y up); the engine's calls take
/// s&amp;box space (inches, +Z up).
/// </summary>
[Title( "Synty boat" ), Category( "Synty" ), Icon( "directions_boat" ), Order( 27 )]
public sealed class SyntyBoat : GpuComponent
{
	[Property] public int Id { get; set; } = 3;
	/// <summary>The body's box centre in model metres (the scene's body.center).</summary>
	[Property] public Vector3 BodyCenter { get; set; } = new Vector3( 0f, 0.2f, 0f );
	/// <summary>The wheel's hub (model metres) and the axis it turns on (model frame; a helm wheel faces the driver, aft and up).</summary>
	[Property] public Vector3 WheelPivot { get; set; } = new Vector3( 0f, 1f, 0f );
	[Property] public Vector3 WheelAxis { get; set; } = new Vector3( 0f, 0.4f, -0.92f );
	/// <summary>How many degrees the wheel turns per degree of steering.</summary>
	[Property] public float WheelRatio { get; set; } = 3f;
	/// <summary>An outboard motor's swivel (the transom clamp, model metres) and its propeller's hub; zero y and z for none.</summary>
	[Property] public bool Outboard { get; set; } = false;
	[Property] public Vector3 MotorPivot { get; set; } = new Vector3( 0f, 0.55f, -2.2f );
	[Property] public Vector3 PropPivot { get; set; } = new Vector3( 0f, -0.23f, -2.27f );
	/// <summary>The thrust's point (model metres).</summary>
	[Property] public Vector3 Stern { get; set; } = new Vector3( 0f, -0.1f, -2.2f );
	/// <summary>The hull's bottom counts as in the water this far under the sea's level (metres).</summary>
	[Property] public float Draught { get; set; } = 0.45f;
	/// <summary>How far the keel lies below the model's origin (a hull modelled about its waterline, like the yacht's, has its keel 1.16 m under it).</summary>
	[Property] public float KeelDepth { get; set; } = 0f;
	/// <summary>The corner springs' places: half the beam and half the waterline length (metres).</summary>
	[Property] public float CornerX { get; set; } = 0.9f;
	[Property] public float CornerZ { get; set; } = 1.8f;

	// ---- the water forces
	[Property] public float Thrust { get; set; } = 9000f;
	[Property] public float ReverseThrust { get; set; } = 3000f;
	[Property] public float Keel { get; set; } = 3f;
	[Property] public float Planing { get; set; } = 10f;
	[Property] public float Righting { get; set; } = 9000f;
	[Property] public float RightingDamping { get; set; } = 1400f;
	[Property] public float YawDamping { get; set; } = 900f;
	[Property] public float Lean { get; set; } = 7f;
	[Property] public float TopSpeed { get; set; } = 15f;

	// ---- the steering
	[Property] public float MaxSteer { get; set; } = 28f;
	[Property] public float SteerRate { get; set; } = 40f;

	// ---- riding
	[Property] public float MountRange { get; set; } = 3.5f;
	/// <summary>Authored boarding point on the hull, rather than a large radius around its centre.</summary>
	[Property] public Vector3 BoardingPoint { get; set; }
	[Property] public bool Docked { get; set; }
	[Property] public Vector3 DockExit { get; set; }
	[Property] public Vector3 ExitPoint { get; set; }
	[State] public int Released;
	[Property] public float ChaseDistance { get; set; } = 7f;
	[Property] public float ChaseHeight { get; set; } = 2.6f;
	[Property, Range( 0.1f, 1f )] public float ChasePeriod { get; set; } = 0.5f;
	[Property] public float FieldOfView { get; set; } = 70f;
	/// <summary>The driver's eye at the helm (model metres).</summary>
	[Property] public Vector3 SeatEye { get; set; } = new Vector3( 0f, 1.5f, -0.6f );
	[Property, Range( 0f, 1f )] public float SeatLean { get; set; } = 0.6f;
	/// <summary>The engine note's pitch at idle (the quad's loop: 1 is the quad).</summary>
	[Property] public float EnginePitch { get; set; } = 0.75f;
	/// <summary>The engine loop's voice slot (its start voice the next one); 0 takes 24 + 2 x (Id - 3): the RIB 24, the power boat 26.</summary>
	[Property] public int Voice { get; set; } = 0;
	/// <summary>The wake's half width (metres).</summary>
	[Property] public float WakeWidth { get; set; } = 1f;

	// ---- the lights: a searchlight ahead, the navigation lights
	[Property] public Vector3 HeadlightAt { get; set; } = new Vector3( 0f, 0.7f, 2f );
	[Property] public float HeadlightTilt { get; set; } = 5f;
	[Property] public Color HeadTint { get; set; } = new Color( 1f, 0.95f, 0.85f );
	[Property, Range( 0f, 80f )] public float HeadIntensity { get; set; } = 16f;
	[Property, Range( 1f, 80f )] public float HeadRange { get; set; } = 32f;
	[Property, Range( 0f, 1f )] public float HeadCone { get; set; } = 0.86f;
	/// <summary>The navigation lights' place (model metres: port is +x, starboard mirrored).</summary>
	[Property] public Vector3 NavAt { get; set; } = new Vector3( 1f, 0.7f, 1f );
	[Property, Range( 0f, 20f )] public float NavIntensity { get; set; } = 2.5f;
	[Property, Range( 0.5f, 20f )] public float NavRange { get; set; } = 4f;

	[State] public int Mounted;
	/// <summary>Damage: the hits it takes before it dies (SyntyShells hurts it by strike and blast, a crash by its jolt over CrashJolt m/s^2
	/// at CrashDamage a unit), where it burns (model metres), seconds until it respawns where it started.</summary>
	[Property] public float MaxHealth { get; set; } = 150f;
	[Property] public Vector3 BurnAt { get; set; } = new Vector3( 0f, 0.8f, -2.4f );
	[Property] public float RespawnSeconds { get; set; } = 30f;
	[Property] public float CrashJolt { get; set; } = 80f;
	[Property] public float CrashDamage { get; set; } = 0.3f;
	[State] public int ToggledAt;
	[State] public int FirstPerson;
	[State] public int Lights;
	[State] public int KeyAt;
	[State] public float Steer;
	[State] public float Speed;
	[State] public float PropAngle;
	[State] public float CamYaw;
	[State] public float CamPitch;
	[State] public int CamStarted;
	[State] public Vector3 CamPos;
	[State] public Vector3 CamVel;
	[State] public Vector3 CamAnchor;
	[State] public Vector3 CamAnchorVel;
	[State] public Vector3 EyeSmooth;
	[State] public Vector3 UpSmooth;
	[State] public int EyeStarted;
	[State] public float EngineRun;
	[State] public float EngineRevs;
	[State] public int PartsReady;
	[State] public Vector3 HullPos;
	/// <summary>The hull's velocity this tick (m/s): the cameras lead their springs by it, so they sit where they should at
	/// any steady speed instead of trailing by it (a critically damped spring trails a moving target by 2 v / w).</summary>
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
	[State] public Vector3 HullX;
	[State] public Vector3 HullY;
	[State] public Vector3 HullZ;
	[State] public Vector3 HullPosPrev;
	[State] public Vector3 HullXPrev;
	[State] public Vector3 HullYPrev;
	[State] public Vector3 HullZPrev;
	/// <summary>The wake for SyntyTrails and the lights for SyntyLights (the searchlight 0, port 1, starboard 2).</summary>
	[State] public Vector3 WakeAt;
	[State] public int WakeOn;
	[State] public float WakeStrength;
	[State, Size( 3 )] public Vector3[] LampAt;
	[State, Size( 3 )] public Vector3[] LampDir;

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;

	public float Blend() => Time.TickAlpha;
	public Vector3 DrawPos() => mix( HullPosPrev, HullPos, Blend() );
	public Vector3 DrawX() => mix( HullXPrev, HullX, Blend() ).Normal;
	public Vector3 DrawY() => mix( HullYPrev, HullY, Blend() ).Normal;
	public Vector3 DrawZ() => mix( HullZPrev, HullZ, Blend() ).Normal;
	public Rotation HullRotation() => PlanetSpace.CameraRotation( -DrawZ(), DrawY() );
	public float MountDistance( Vector3 feet )
	{
		var p = HullPos + HullX * BoardingPoint.x + HullY * (BoardingPoint.y - BodyCenter.y) + HullZ * BoardingPoint.z;
		return feet.Distance( PartsReady != 0 ? p : Isl.FromSbox( WorldPosition ) );
	}
	Vector3 StepOff( Vector3 p, Vector3 x, Vector3 y, Vector3 z )
	{
		if ( !Docked ) return p + x * (CornerX + 1.2f) - new Vector3( 0f, BodyCenter.y, 0f );
		// At the berth, return to its clear walking strip. Away from it, step onto
		// the boat's deck; never teleport back to shore after a voyage.
		if ( p.Distance( SpawnPos ) < 1.5f && dot( z, SpawnFwd ) > .98f ) return DockExit;
		return p + x * ExitPoint.x + y * (ExitPoint.y - BodyCenter.y) + z * ExitPoint.z;
	}

	/// <summary>A part's rotation: 4 the wheel on its axis, 6 the outboard swung with the steering (its prop to the
	/// side it pushes from), 7 the propeller spinning on the motor, else the hull's.</summary>
	public Rotation PartRotation( int part )
	{
		var rot = HullRotation();
		if ( part == 4 ) return rot * Rotation.FromAxis( Isl.DirToSbox( WheelAxis.Normal ), Steer * WheelRatio );
		if ( part == 6 ) return rot * Rotation.FromAxis( Vector3.Up, -Steer );
		if ( part == 7 ) return rot * Rotation.FromAxis( Vector3.Up, -Steer ) * Rotation.FromAxis( Vector3.Backward, PropAngle );
		return rot;
	}

	/// <summary>A part's place in the hull's frame (model metres from the body's centre).</summary>
	public Vector3 PartLocal( int part )
	{
		if ( part == 4 ) return WheelPivot - BodyCenter;
		if ( part == 6 ) return MotorPivot - BodyCenter;
		if ( part == 7 )
		{
			// the propeller hangs off the motor, which has swung by the steering about its clamp
			var arm = PropPivot - MotorPivot;
			float s = radians( -Steer );
			var swung = new Vector3( arm.x * MathF.Cos( s ) + arm.z * MathF.Sin( s ), arm.y, -arm.x * MathF.Sin( s ) + arm.z * MathF.Cos( s ) );
			return MotorPivot + swung - BodyCenter;
		}
		return -BodyCenter;
	}

	static void ForceAt( Rigidbody body, Vector3 force, Vector3 point ) => body.ApplyForceAt( Isl.DirToSbox( force ) * (1f / Isl.Inch), Isl.ToSbox( point ) );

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

	/// <summary>Whether this craft is the one the rider's V goes to: no craft of any kind already carries the rider (the
	/// walker's own flag lands a tick late, and two crafts in range would both take a press in the same tick), and none
	/// in its own mount range is nearer to the rider's feet than this one (a tie to the lower Id).</summary>
	bool MountFree( Vector3 feet, float mine )
	{
		foreach ( var q in Scene.All<SyntyVehicle>() ) { if ( q.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( q.WorldPosition ) ); if ( d < q.MountRange && (d < mine || (d == mine && q.Id < Id)) && q.Id != Id ) return false; }
		foreach ( var b in Scene.All<SyntyBike>() ) { if ( b.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( b.WorldPosition ) ); if ( d < b.MountRange && (d < mine || (d == mine && b.Id < Id)) && b.Id != Id ) return false; }
		foreach ( var j in Scene.All<SyntyJetSki>() ) { if ( j.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( j.WorldPosition ) ); if ( d < j.MountRange && (d < mine || (d == mine && j.Id < Id)) && j.Id != Id ) return false; }
		foreach ( var s in Scene.All<SyntyBoat>() ) { if ( s.Mounted != 0 ) return false; float d = s.MountDistance( feet ); if ( d < s.MountRange && (d < mine || (d == mine && s.Id < Id)) && s.Id != Id ) return false; }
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
		var axX = Isl.DirFromSbox( rot * Vector3.Right );
		var axY = Isl.DirFromSbox( rot * Vector3.Up );
		var axZ = Isl.DirFromSbox( rot * Vector3.Backward );
		float mass = MathF.Max( body.Mass, 1f );
		var sea = Scene.First<SyntySea>();
		float level = sea.IsValid() ? sea.Level : 0f;
		float bottom = P.y - BodyCenter.y - KeelDepth;
		bool afloat = bottom < level + Draught;
		// how much of the hull is in the water, 0 beached on the sand to 1 afloat: the prop pushes by it (a bed ray was tried
		// and met the kelp forest reaching up near the surface)
		float wet = clamp( (level - bottom - 0.05f) / 0.25f, 0f, 1f );
		var flatZ = new Vector3( axZ.x, 0f, axZ.z );
		flatZ = flatZ.Length > 0.05f ? flatZ.Normal : new Vector3( 0f, 0f, 1f );
		var flatX = new Vector3( flatZ.z, 0f, -flatZ.x );
		float vFwd = dot( V, flatZ );
		Speed = vFwd;

		// mounting and the riding keys
		var walker = Scene.First<FlatWalker>();
		bool press = sgKeyPressed( Keys.V ) > 0.5f && tick - ToggledAt > 12;
		if ( SpawnSet == 0 ) { SpawnSet = 1; SpawnPos = P; SpawnFwd = axZ; SpawnUp = axY; }
		if ( Dead == 0 && Damage >= MaxHealth )
		{
			Dead = 1; DeadAt = tick; DeathSeq++; Lights = 0;
			if ( Mounted != 0 )
			{
				Mounted = 0; ToggledAt = tick;
				walker.Dismount( P + axX * (CornerX + 1.2f) - new Vector3( 0f, BodyCenter.y, 0f ), axZ );
				walker.Shove( new Vector3( 0f, 5f, 0f ) + axX * 4f );
			}
		}
		if ( Dead != 0 && (float)(tick - DeadAt) * dt > RespawnSeconds )
		{
			Dead = 0; Damage = 0f; Settle = 3;
			body.SetTransform( Isl.ToSbox( SpawnPos ), PlanetSpace.CameraRotation( -SpawnFwd, SpawnUp ) );
			body.SetVelocity( Vector3.Zero, Vector3.Zero );
		}
		if ( Settle > 0 ) Settle--;
		float hurt01 = clamp( Damage / MaxHealth, 0f, 1f );
		Burning = Dead != 0 ? ((float)(tick - DeadAt) * dt < 20f ? 2 : 1) : hurt01 > 0.8f ? 2 : hurt01 > 0.5f ? 1 : 0;
		BurnPos = P + axX * BurnAt.x + axY * (BurnAt.y - BodyCenter.y) + axZ * BurnAt.z;
		if ( Mounted == 0 )
		{
			if ( press && Dead == 0 && walker.IsValid() && walker.Mounted == 0 && MountDistance( walker.Feet ) < MountRange && MountFree( walker.Feet, MountDistance( walker.Feet ) ) ) { Mounted = 1; Released = 1; ToggledAt = tick; CamStarted = 0; CamYaw = 0f; walker.Mount(); }
		}
		else if ( press )
		{
			Mounted = 0;
			ToggledAt = tick;
			walker.Dismount( StepOff( P, axX, axY, axZ ), axZ );
			if ( Docked && P.Distance( SpawnPos ) < 1.5f && dot( axZ, SpawnFwd ) > .98f && V.Length < .8f ) Released = 0;
		}
		if ( Mounted != 0 && tick - KeyAt > 12 )
		{
			if ( sgKeyPressed( Keys.C ) > 0.5f ) { FirstPerson = 1 - FirstPerson; KeyAt = tick; CamStarted = 0; }   // the chase rig restarts behind the hull, not from where it was left
			if ( sgKeyPressed( Keys.L ) > 0.5f ) { Lights = 1 - Lights; KeyAt = tick; }
		}
		float throttleIn = 0f, steerIn = 0f;
		if ( Mounted != 0 )
		{
			throttleIn = Key( 87 ) - Key( 83 );
			steerIn = Key( 65 ) - Key( 68 );
			CamYaw += -iMouseDelta.x * 0.0022f;
			CamPitch = Math.Clamp( CamPitch + iMouseDelta.y * 0.0022f, -1.2f, 1.2f );
		}
		float steerStep = SteerRate * dt * (MathF.Abs( steerIn ) > 0.01f ? 1f : 1.5f);
		Steer += clamp( steerIn * MaxSteer - Steer, -steerStep, steerStep );
		PropAngle += (afloat ? throttleIn * 2400f + vFwd * 60f : throttleIn * 900f) * dt;
		PropAngle -= 360f * floor( PropAngle / 360f );

		if ( Docked && Released == 0 )
		{
			body.SetTransform( Isl.ToSbox( SpawnPos ), PlanetSpace.CameraRotation( -SpawnFwd, SpawnUp ) );
			body.SetVelocity( Vector3.Zero, Vector3.Zero );
			P = SpawnPos; V = Vector3.Zero; axZ = SpawnFwd; axY = SpawnUp; axX = cross( axY, axZ );
			Settle = 3;
		}
		else if ( afloat )
		{
			float speedShare = clamp( MathF.Abs( vFwd ) / TopSpeed, 0f, 1f );
			float s = radians( Steer );
			var push = (flatZ * MathF.Cos( s ) - flatX * MathF.Sin( s )).Normal;   // the prop throws its water the other way
			float thrust = wet * (throttleIn > 0f ? throttleIn * Thrust * (1f - speedShare * speedShare * speedShare) : throttleIn * ReverseThrust);
			var stern = P + axX * Stern.x + axY * (Stern.y - BodyCenter.y) + axZ * Stern.z;
			if ( MathF.Abs( thrust ) > 1f ) ForceAt( body, push * thrust, stern );
			float vLat = dot( V, flatX );
			body.ApplyForce( Isl.DirToSbox( flatX * (-Keel * mass * vLat) ) * (1f / Isl.Inch) );
			body.ApplyForce( Isl.DirToSbox( new Vector3( 0f, Planing * vFwd * vFwd, 0f ) ) * (1f / Isl.Inch) );
			float lean = radians( Lean ) * (Steer / MaxSteer) * speedShare;
			float meanDepth = 0f, meanVy = 0f;
			for ( int i = 0; i < 4; i++ )
			{
				float cx = (i & 1) == 0 ? CornerX : -CornerX, cz = i < 2 ? CornerZ : -CornerZ;
				var corner = P + axX * cx + axZ * cz - axY * BodyCenter.y;
				var vc = V + cross( W, corner - P );
				meanDepth += (level - lean * cx - corner.y) * 0.25f;
				meanVy += vc.y * 0.25f;
			}
			for ( int i = 0; i < 4; i++ )
			{
				float cx = (i & 1) == 0 ? CornerX : -CornerX, cz = i < 2 ? CornerZ : -CornerZ;
				var corner = P + axX * cx + axZ * cz - axY * BodyCenter.y;
				var vc = V + cross( W, corner - P );
				float extra = (level - lean * cx - corner.y) - meanDepth;
				float f = Righting * extra - RightingDamping * (vc.y - meanVy);
				ForceAt( body, new Vector3( 0f, f, 0f ), corner );
			}
			body.ApplyTorque( Isl.DirToSbox( new Vector3( 0f, -W.y * YawDamping, 0f ) ) * (1f / (Isl.Inch * Isl.Inch)) );
		}

		// the engine note: the quad's loop at this boat's pitch, run up on mounting, wound down on stepping off
		// the voice slots: 24/25 the RIB (Id 3), 26/27 the power boat (Id 4); the quad has 20/21, the jet ski 22/23 (32 slots)
		int voice = Voice > 0 ? Voice : 24 + (Id - 3) * 2;
		if ( Mounted != 0 && tick - ToggledAt < 2 ) Sound.PlayVoice( voice + 1, 1, Isl.ToSbox( P ), 0.8f, EnginePitch, 2400f );
		EngineRun += ((Mounted != 0 ? 1f : 0f) - EngineRun) * (1f - MathF.Exp( -dt * (Mounted != 0 ? 3f : 0.8f) ));
		float throttleNow = Mounted != 0 ? clamp( MathF.Abs( throttleIn ), 0f, 1f ) : 0f;
		float revsTarget = Mounted != 0 ? MathF.Max( clamp( MathF.Abs( vFwd ) / TopSpeed, 0f, 1f ), 0.4f * throttleNow ) : 0f;
		EngineRevs += (revsTarget - EngineRevs) * (1f - MathF.Exp( -dt * (revsTarget > EngineRevs ? 2.5f : 1.2f) ));
		if ( EngineRun > 0.02f )
		{
			float pitch = EnginePitch * mix( 0.8f, 1f + 0.9f * EngineRevs + 0.2f * throttleNow, EngineRun );
			float volume = EngineRun * (0.5f + 0.5f * MathF.Max( EngineRevs, throttleNow * 0.7f ));
			Sound.Loop( voice, 0, Isl.ToSbox( P ), volume, pitch, 2400f );
		}

		// the pose for the parts and the cameras, the wake, the lights
		if ( PartsReady == 0 ) { HullPosPrev = P; HullXPrev = axX; HullYPrev = axY; HullZPrev = axZ; }
		else { HullPosPrev = HullPos; HullXPrev = HullX; HullYPrev = HullY; HullZPrev = HullZ; }
		float jolt = (V - VelPrev).Length / dt;
		VelPrev = V;
		if ( SpawnSet != 0 && Settle == 0 && Dead == 0 && jolt > CrashJolt ) Damage += (jolt - CrashJolt) * CrashDamage;
		HullPos = P; HullX = axX; HullY = axY; HullZ = axZ; HullVel = V;
		WakeAt = new Vector3( P.x - flatZ.x * (CornerZ + 0.3f), level, P.z - flatZ.z * (CornerZ + 0.3f) );
		WakeOn = afloat && MathF.Abs( vFwd ) > 1.2f ? 1 : 0;
		WakeStrength = clamp( MathF.Abs( vFwd ) / 7f, 0.3f, 1f );
		var beam = (axZ * MathF.Cos( radians( HeadlightTilt ) ) - axY * MathF.Sin( radians( HeadlightTilt ) )).Normal;
		LampAt[0] = P + axX * HeadlightAt.x + axY * (HeadlightAt.y - BodyCenter.y) + axZ * HeadlightAt.z;
		LampAt[1] = P + axX * NavAt.x + axY * (NavAt.y - BodyCenter.y) + axZ * NavAt.z;
		LampAt[2] = P - axX * NavAt.x + axY * (NavAt.y - BodyCenter.y) + axZ * NavAt.z;
		LampDir[0] = beam; LampDir[1] = Vector3.Zero; LampDir[2] = Vector3.Zero;
		PartsReady = 1;
	}

	protected override void OnUpdate()
	{
		GameObject.Visible = false;   // the hull is drawn as a part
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
		float w = 6.2831853f / MathF.Max( ChasePeriod, 0.05f ), k = w * w, c = 2f * w;
		var lead = HullVel * (2f / w);   // what a critically damped spring trails a target moving at HullVel by: fed forward, it sits on the target
		var anchorT = P + new Vector3( 0f, 0.8f, 0f ) + lead;
		var back = new Vector3( MathF.Sin( yaw ), 0f, MathF.Cos( yaw ) );
		if ( CamStarted == 0 )
		{
			CamAnchor = anchorT; CamAnchorVel = Vector3.Zero;
			CamPos = anchorT - back * ChaseDistance + new Vector3( 0f, ChaseHeight - 0.8f, 0f ); CamVel = Vector3.Zero;
			CamStarted = 1;
		}
		CamAnchorVel += (k * (anchorT - CamAnchor) - c * CamAnchorVel) * dt;
		CamAnchor += CamAnchorVel * dt;
		var target = CamAnchor - back * (ChaseDistance + 2.5f * pull) + new Vector3( 0f, ChaseHeight - 0.8f + 0.5f * pull, 0f ) + lead;
		CamVel += (k * (target - CamPos) - c * CamVel) * dt;
		CamPos += CamVel * dt;
		var at = CamPos;
		if ( at.y < 0.4f ) at.y = 0.4f;   // never under the water
		var look = CamAnchor - at;
		Camera.Set( Isl.ToSbox( at + SyntyShells.Shake( at ) ), PlanetSpace.CameraRotation( look.Normal, new Vector3( 0f, 1f, 0f ) ), FieldOfView + 8f * pull, 0.5f, 4e10f );
	}
}
