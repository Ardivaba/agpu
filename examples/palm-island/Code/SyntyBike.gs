using static Sandbox.Gpu.Glsl;

/// <summary>
/// The motorbike: one rigid body (the scene's dynamic box) on two raycast wheels in line, the quad's tyre model
/// (Pacejka's Magic Formula, relaxed slips, an implicit spin) on each, the rear driven, the front steered about the
/// steering head's leaning axis. A bike has no width to stand on: every tick a righting torque about its nose axis
/// drives its roll to the lean the turn asks for (the cornering lean of the speed and the turn radius, up to 45
/// degrees, upright when stopped) and damps it, so it stands, leans into corners and never falls, with a little
/// counter-lean from the bars at speed. Riding: V next to it mounts, W/S throttle and brake (S at rest reverses, a
/// walk), A/D steer, Space the rear brake locked, C the camera (the chase rig or the seat), L the headlight (the tail
/// light with it, flaring under the brakes; the indicators on the arrow keys), V steps off to its left. The drawn
/// parts (Code/SyntyVehiclePart.gs, Craft 3): the body, the two wheels spinning and riding their forks, the front one
/// swung with the steering, the bars and fork turning about the head, all from this tick's pose blended by the
/// engine's TickAlpha. The engine note is the quad's loop pitched up, run up on mounting and wound down on stepping
/// off. SI inside (metres, Newtons, +Y up); the engine's calls take s&amp;box space (inches, +Z up).
/// </summary>
[Title( "Synty bike" ), Category( "Synty" ), Icon( "two_wheeler" ), Order( 28 )]
public sealed class SyntyBike : GpuComponent
{
	[Property] public int Id { get; set; } = 6;
	[Property] public Vector3 BodyCenter { get; set; } = new Vector3( 0f, 0.75f, 0f );
	// ---- the wheels as the FBX has them: the front hub 1.2 m ahead, the rear 1.245 m behind, both 0.4 m radius
	[Property] public float FrontAxle { get; set; } = 1.2f;
	[Property] public float RearAxle { get; set; } = 1.245f;
	[Property] public float HubHeight { get; set; } = 0.4f;
	[Property] public float WheelRadius { get; set; } = 0.4f;
	/// <summary>The steering head (model metres) and its axis (model frame, up and back: the fork's rake).</summary>
	[Property] public Vector3 HeadPivot { get; set; } = new Vector3( 0f, 1.0f, 0.5f );
	[Property] public Vector3 HeadAxis { get; set; } = new Vector3( 0f, 0.65f, -0.76f );

	// ---- the suspension
	[Property] public float Travel { get; set; } = 0.18f;
	[Property, Range( 0.1f, 0.9f )] public float RestFraction { get; set; } = 0.45f;
	[Property] public float Stiffness { get; set; } = 1.2f;
	[Property] public float Damping { get; set; } = 0.7f;

	// ---- the tyres (the quad's model)
	[Property] public float Grip { get; set; } = 1.15f;
	[Property] public float LongB { get; set; } = 10f;
	[Property] public float LongC { get; set; } = 1.65f;
	[Property] public float LongE { get; set; } = 0.97f;
	[Property] public float PeakSlip { get; set; } = 0.15f;
	[Property] public float LatB { get; set; } = 9f;
	[Property] public float LatC { get; set; } = 1.3f;
	[Property] public float LatE { get; set; } = 0.97f;
	[Property] public float PeakAngle { get; set; } = 0.16f;
	[Property] public float Relaxation { get; set; } = 0.25f;
	[Property] public float LowSpeed { get; set; } = 1.5f;
	[Property] public float RollingResistance { get; set; } = 0.02f;
	[Property] public float WheelInertia { get; set; } = 0.7f;

	// ---- the engine and the brakes
	[Property] public float DriveTorque { get; set; } = 520f;
	[Property] public float TopSpeed { get; set; } = 42f;
	[Property] public float ReverseSpeed { get; set; } = 2f;
	[Property] public float BrakeTorque { get; set; } = 700f;
	[Property] public float RearBrakeTorque { get; set; } = 1200f;
	[Property] public float AirDrag { get; set; } = 0.32f;

	// ---- the steering and the lean
	/// <summary>The steering at a crawl (degrees), falling as the square of the speed over SteerFade (m/s) to a floor of
	/// HighSpeedSteer: 28 at rest, 7 at 10 m/s, 2 at 20, half a degree flat out, the turns a bike can actually hold.</summary>
	[Property] public float MaxSteer { get; set; } = 28f;
	[Property] public float HighSpeedSteer { get; set; } = 0.5f;
	[Property] public float SteerFade { get; set; } = 4.5f;
	/// <summary>The bars and front wheel are drawn turned this much (degrees) at full A/D on top of the physical steer, which at speed is a
	/// degree or two (how a bike corners) and would read as no steering at all.</summary>
	[Property] public float VisualSteer { get; set; } = 12f;
	[Property] public float SteerRate { get; set; } = 110f;
	/// <summary>The most it leans (degrees), the righting torque's rate (N m per radian) and damping (N m per rad/s).</summary>
	[Property] public float MaxLean { get; set; } = 38f;
	[Property] public float LeanRate { get; set; } = 3200f;
	[Property] public float LeanDamping { get; set; } = 600f;
	/// <summary>How fast the lean the turn asks for can change (degrees a second): a rider rolls into a corner over most of a second; snapped
	/// to it the contact patches sweep sideways faster than the tyres follow and the bike trips over them (a highside).</summary>
	[Property] public float LeanTargetRate { get; set; } = 70f;
	[Property] public float YawDamping { get; set; } = 120f;

	// ---- riding
	[Property] public float MountRange { get; set; } = 2.5f;
	[Property] public float ChaseDistance { get; set; } = 4.5f;
	[Property] public float ChaseHeight { get; set; } = 1.7f;
	[Property, Range( 0.1f, 1f )] public float ChasePeriod { get; set; } = 0.4f;
	[Property] public float FieldOfView { get; set; } = 72f;
	[Property] public Vector3 SeatEye { get; set; } = new Vector3( 0f, 1.4f, -0.35f );
	[Property, Range( 0f, 1f )] public float SeatLean { get; set; } = 0.85f;
	[Property] public float EnginePitch { get; set; } = 1.3f;
	/// <summary>The engine loop's sound (-1 silent, a bicycle), its start sound (-1 none) and its voice slot (the start voice the next one).</summary>
	[Property] public int EngineSound { get; set; } = 0;
	[Property] public int StartSound { get; set; } = 1;
	[Property] public int Voice { get; set; } = 28;
	/// <summary>Damage: the hits it takes before it dies (SyntyShells hurts it by strike and blast, a crash by its jolt over CrashJolt m/s^2
	/// at CrashDamage a unit), where it burns (model metres), seconds until it respawns where it started.</summary>
	[Property] public float MaxHealth { get; set; } = 50f;
	[Property] public Vector3 BurnAt { get; set; } = new Vector3( 0f, 0.6f, 0.1f );
	[Property] public float RespawnSeconds { get; set; } = 30f;
	[Property] public float CrashJolt { get; set; } = 80f;
	[Property] public float CrashDamage { get; set; } = 0.3f;
	/// <summary>A bicycle's crank (model metres), its pedals' radius and its turns per wheel turn (0: no pedals; the parts 6 the crank, 7 the right pedal, 8 the left).</summary>
	[Property] public Vector3 CrankAt { get; set; } = new Vector3( 0f, 0.325f, -0.15f );
	[Property] public float CrankRadius { get; set; } = 0.2f;
	[Property] public float CrankRatio { get; set; } = 0f;

	// ---- the lights
	[Property] public Vector3 HeadlightAt { get; set; } = new Vector3( 0f, 1.0f, 0.75f );
	[Property] public float HeadlightTilt { get; set; } = 6f;
	[Property] public Color HeadTint { get; set; } = new Color( 1f, 0.95f, 0.85f );
	[Property, Range( 0f, 80f )] public float HeadIntensity { get; set; } = 16f;
	[Property, Range( 1f, 80f )] public float HeadRange { get; set; } = 30f;
	[Property, Range( 0f, 1f )] public float HeadCone { get; set; } = 0.85f;
	[Property] public Vector3 TailAt { get; set; } = new Vector3( 0f, 0.8f, -1.6f );
	[Property] public Color TailTint { get; set; } = new Color( 1f, 0.12f, 0.08f );
	[Property, Range( 0f, 80f )] public float TailIntensity { get; set; } = 2.5f;
	[Property, Range( 0f, 80f )] public float BrakeIntensity { get; set; } = 6f;
	[Property] public Vector3 IndicatorAt { get; set; } = new Vector3( 0.3f, 0.85f, -1.5f );
	[Property, Range( 0f, 80f )] public float IndicatorIntensity { get; set; } = 3f;

	[State] public int Mounted;
	[State] public int ToggledAt;
	[State] public int FirstPerson;
	[State] public int Lights;
	[State] public int Indicate;
	[State] public int KeyAt;
	[State] public float Steer;
	[State] public float LeanSet;
	[State] public float SteerShow;
	[State] public float Speed;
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
	/// <summary>Per wheel (front, rear): the suspension's compression, the spin, the relaxed slips, the load, the ground.</summary>
	[State, Size( 2 )] public float[] Comp;
	[State, Size( 2 )] public float[] Spin;
	[State, Size( 2 )] public float[] Kappa;
	[State, Size( 2 )] public float[] Alpha;
	[State, Size( 2 )] public float[] Load;
	[State, Size( 2 )] public int[] OnGround;
	[State, Size( 2 )] public Vector3[] GroundPoint;
	[State, Size( 2 )] public float[] WheelDrop;
	[State, Size( 2 )] public float[] SpinAngle;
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
	[State] public int LampCount;
	[State, Size( 8 )] public Vector3[] LampAt;
	[State, Size( 8 )] public Vector3[] LampDir;
	[State, Size( 8 )] public Vector4[] LampTint;
	[State, Size( 8 )] public Vector2[] LampRangeCone;

	/// <summary>The physics query slots of the two wheels: two per bike by its Id (the motorbike 102..103, the bicycle 104..105); two bikes on one set read each other's rays.</summary>
	int Slot0 => 90 + Id * 2;
	const float CastLift = 0.15f;   // the sphere cast starts this far above the top of the travel, clear of the ground when bottomed

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;
	static float Magic( float x, float b, float c, float e ) { float bx = b * x; return MathF.Sin( c * MathF.Atan( bx - e * (bx - MathF.Atan( bx )) ) ); }
	static void ForceAt( Rigidbody body, Vector3 force, Vector3 point ) => body.ApplyForceAt( Isl.DirToSbox( force ) * (1f / Isl.Inch), Isl.ToSbox( point ) );

	public float Blend() => Time.TickAlpha;
	public Vector3 DrawPos() => mix( HullPosPrev, HullPos, Blend() );
	public Vector3 DrawX() => mix( HullXPrev, HullX, Blend() ).Normal;
	public Vector3 DrawY() => mix( HullYPrev, HullY, Blend() ).Normal;
	public Vector3 DrawZ() => mix( HullZPrev, HullZ, Blend() ).Normal;
	public Rotation HullRotation() => PlanetSpace.CameraRotation( -DrawZ(), DrawY() );

	/// <summary>A part's rotation: 0 the front wheel (swung with the steering about the head, spinning), 1 the rear wheel
	/// (spinning), 4 the bars and the fork (about the head), else the body's.</summary>
	public Rotation PartRotation( int part )
	{
		var rot = HullRotation();
		var head = Isl.DirToSbox( HeadAxis.Normal );
		if ( part == 0 ) return rot * Rotation.FromAxis( head, SteerShow ) * Rotation.FromAxis( Vector3.Right, SpinAngle[0] );
		if ( part == 1 ) return rot * Rotation.FromAxis( Vector3.Right, SpinAngle[1] );
		if ( part == 4 ) return rot * Rotation.FromAxis( head, SteerShow );
		if ( part == 6 ) return rot * Rotation.FromAxis( Vector3.Right, SpinAngle[1] * CrankRatio );   // the crank turns with the rear wheel
		if ( part == 8 ) return rot * Rotation.FromAxis( Vector3.Up, 180f );   // the left pedal is the right one turned round; both stay level
		return rot;
	}

	/// <summary>A part's place in the body's frame (model metres from the body's centre).</summary>
	public Vector3 PartLocal( int part )
	{
		if ( part == 1 ) return new Vector3( 0f, HubHeight - BodyCenter.y - WheelDrop[1], -RearAxle );
		if ( part == 4 ) return HeadPivot - BodyCenter;
		if ( part == 6 ) return CrankAt - BodyCenter;
		if ( part == 7 || part == 8 )
		{
			// the pedals orbit the crank, the right one ahead at the start, the left behind
			float phi = radians( SpinAngle[1] * CrankRatio );
			var arm = new Vector3( 0f, -CrankRadius * MathF.Sin( phi ), CrankRadius * MathF.Cos( phi ) );
			return CrankAt + (part == 7 ? arm : -arm) - BodyCenter;
		}
		if ( part == 0 )
		{
			// the front hub hangs off the head, swung with the steering about the head's axis, dropped along its fork
			var axis = HeadAxis.Normal;
			var arm = new Vector3( 0f, HubHeight - WheelDrop[0], FrontAxle ) - HeadPivot;
			float s = radians( SteerShow ), c = MathF.Cos( s ), sn = MathF.Sin( s );
			var swung = arm * c + cross( axis, arm ) * sn + axis * (dot( axis, arm ) * (1f - c));   // Rodrigues
			return HeadPivot + swung - BodyCenter;
		}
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
		var axX = Isl.DirFromSbox( rot * Vector3.Right );
		var axY = Isl.DirFromSbox( rot * Vector3.Up );
		var axZ = Isl.DirFromSbox( rot * Vector3.Backward );
		float mass = MathF.Max( body.Mass, 1f );
		float g = 9.81f;
		float vFwd = dot( V, axZ );
		Speed = vFwd;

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
				walker.Dismount( P + axX * 1.1f - new Vector3( 0f, BodyCenter.y - 0.1f, 0f ), axZ );
				walker.Shove( new Vector3( 0f, 5f, 0f ) + axX * 4f );
			}
		}
		if ( Dead != 0 && (float)(tick - DeadAt) * dt > RespawnSeconds )
		{
			Dead = 0; Damage = 0f; Settle = 3;
			body.SetTransform( Isl.ToSbox( SpawnPos ), PlanetSpace.CameraRotation( -SpawnFwd, SpawnUp ) );
			body.SetVelocity( Vector3.Zero, Vector3.Zero );
			for ( int w = 0; w < 2; w++ ) { OnGround[w] = 0; Spin[w] = 0f; Kappa[w] = 0f; Alpha[w] = 0f; }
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
			walker.Dismount( P + axX * 1.1f - new Vector3( 0f, BodyCenter.y - 0.1f, 0f ), axZ );
		}
		if ( Mounted != 0 && tick - KeyAt > 12 )
		{
			if ( sgKeyPressed( Keys.C ) > 0.5f ) { FirstPerson = 1 - FirstPerson; KeyAt = tick; CamStarted = 0; }   // the chase rig restarts behind the hull, not from where it was left
			if ( sgKeyPressed( Keys.L ) > 0.5f ) { Lights = 1 - Lights; KeyAt = tick; }
			bool left = sgKeyPressed( 37 ) > 0.5f, rightKey = sgKeyPressed( 39 ) > 0.5f;
			if ( left && rightKey ) { Indicate = Indicate == 3 ? 0 : 3; KeyAt = tick; }
			else if ( left ) { Indicate = Indicate == 1 ? 0 : 1; KeyAt = tick; }
			else if ( rightKey ) { Indicate = Indicate == 2 ? 0 : 2; KeyAt = tick; }
		}
		if ( Mounted == 0 ) Indicate = 0;

		float throttleIn = 0f, brake = 0f, steerIn = 0f, rearBrake = 0f;
		if ( Mounted != 0 )
		{
			float fwdKey = Key( 87 ), backKey = Key( 83 );
			steerIn = Key( 65 ) - Key( 68 );
			rearBrake = Key( 32 );
			if ( fwdKey > 0.5f && vFwd < -0.5f ) brake = 1f;
			else if ( backKey > 0.5f && vFwd > 0.5f ) brake = 1f;
			else throttleIn = fwdKey - backKey;
			if ( throttleIn == 0f && brake == 0f && MathF.Abs( vFwd ) < 0.4f ) brake = 0.3f;
			CamYaw += -iMouseDelta.x * 0.0022f;
			CamPitch = Math.Clamp( CamPitch + iMouseDelta.y * 0.0022f, -1.2f, 1.2f );
		}
		else brake = 0.5f;

		// the steering: narrower with speed, rate limited
		float speedShare = MathF.Abs( vFwd ) / MathF.Max( SteerFade, 0.1f );
		float steerRange = MathF.Max( MaxSteer / (1f + speedShare * speedShare), HighSpeedSteer );
		float steerStep = SteerRate * dt * (MathF.Abs( steerIn ) > 0.01f ? 1f : 1.5f);
		Steer += clamp( steerIn * steerRange - Steer, -steerStep, steerStep );
		float delta = radians( Steer );
		float showTarget = Steer + steerIn * VisualSteer * clamp( MathF.Abs( vFwd ) / 8f, 0f, 1f );
		SteerShow += clamp( showTarget - SteerShow, -240f * dt, 240f * dt );

		// the springs
		float restX = Travel * RestFraction;
		float springK = mass * g * 0.5f / restX * Stiffness;
		float damperC = 2f * Damping * MathF.Sqrt( springK * mass * 0.5f );
		float hubUp = Travel - restX;
		float reach = Travel + WheelRadius;
		var down = -axY;
		float totalLoad = 0f;
		for ( int i = 0; i < 2; i++ )
		{
			float lz = i == 0 ? FrontAxle : -RearAxle;
			var anchor = P + axY * (HubHeight - BodyCenter.y) + axZ * lz;
			var top = anchor + axY * hubUp;
			// the wheel is cast as a sphere of its radius down the fork from a little above the top of the travel: it rolls over the
			// terrain mesh's facet edges the way a tyre does, where a ray read each edge as a step and kicked the hull into the air
			var hit = Physics.Result( (uint)(Slot0 + i) );
			float t = reach * 2f;
			var hn = new Vector3( 0f, 1f, 0f );
			var hp = top + down * reach;
			if ( hit.Hit )
			{
				hp = Isl.FromSbox( hit.HitPosition );
				hn = Isl.DirFromSbox( hit.Normal );
				t = MathF.Max( hit.Distance * Isl.Inch - CastLift + WheelRadius, 0f );
			}
			bool grounded = hit.Hit && t < reach && Settle == 0;
			float x = clamp( reach - t, 0f, Travel );
			float w0 = Spin[i];
			float tDrive = 0f;
			if ( i == 1 )
			{
				if ( throttleIn > 0.01f ) { float r1 = clamp( w0 * WheelRadius / TopSpeed, 0f, 1f ); tDrive = throttleIn * DriveTorque * (1f - r1 * r1 * r1); }
				else if ( throttleIn < -0.01f ) { float r2 = clamp( -w0 * WheelRadius / ReverseSpeed, 0f, 1f ); tDrive = throttleIn * DriveTorque * 0.3f * (1f - r2 * r2 * r2); }
			}
			float tBrakeMax = brake * BrakeTorque + (i == 1 ? rearBrake * RearBrakeTorque : 0f);
			float tBrake = -clamp( w0 * WheelInertia / dt, -tBrakeMax, tBrakeMax );
			if ( grounded )
			{
				var cp = hp - hn * WheelRadius;   // the cast reports the sphere's centre at contact: the tyre meets the ground a radius down the normal
				GroundPoint[i] = cp;
				// the damper sees the ground through a ray: a facet edge of the terrain at speed is a step the ray reads in one tick, and an
				// unclamped damper turns that into a kick that launches the hull (the bikes flipped in fast turns on the sand), so its velocity is capped
				float xVel = OnGround[i] != 0 ? clamp( (x - Comp[i]) / dt, -1.5f, 1.5f ) : 0f;
				float fs = springK * x + damperC * xVel;
				float over = x - Travel * 0.8f;
				if ( over > 0f ) fs += springK * over * 6f;
				fs = clamp( fs, 0f, mass * g * 2.5f );
				Load[i] = fs; totalLoad += fs;
				ForceAt( body, axY * fs, anchor );
				// the tyre's frame: the front steered, both flattened on the contact plane
				float d = i == 0 ? delta : 0f;
				var f0 = axZ * MathF.Cos( d ) + axX * MathF.Sin( d );
				var fwd = f0 - hn * dot( f0, hn );
				fwd = fwd.Length > 1e-4f ? fwd.Normal : axZ;
				var lft = cross( hn, fwd );
				var vc = V + cross( W, cp - P );
				float vf = dot( vc, fwd ), vl = dot( vc, lft );
				float vref = MathF.Max( MathF.Abs( vf ), LowSpeed );
				float relax = clamp( dt * vref / Relaxation, 0f, 1f );
				float muFz = Grip * fs;
				Alpha[i] += (atan( vl, vref ) - Alpha[i]) * relax;
				float kPred = Kappa[i] + ((w0 * WheelRadius - vf) / vref - Kappa[i]) * relax;
				float fx0 = Magic( kPred, LongB, LongC, LongE );
				float slope = MathF.Max( (Magic( kPred + 0.01f, LongB, LongC, LongE ) - fx0) / 0.01f, 0f );
				float gain = dt * WheelRadius * WheelRadius * muFz * slope * relax / (WheelInertia * vref);
				float tFricMax = MathF.Abs( w0 * WheelRadius - vf ) * WheelInertia / (WheelRadius * dt);
				float tFric = clamp( -WheelRadius * muFz * fx0, -tFricMax, tFricMax );
				float w1 = w0 + dt / WheelInertia * (tDrive + tBrake + tFric) / (1f + gain);
				Spin[i] = w1;
				Kappa[i] += ((w1 * WheelRadius - vf) / vref - Kappa[i]) * relax;
				float nx = Kappa[i] / PeakSlip, ny = Alpha[i] / PeakAngle;
				float rho = MathF.Max( MathF.Sqrt( nx * nx + ny * ny ), 1e-4f );
				float fx = muFz * Magic( rho * PeakSlip, LongB, LongC, LongE ) * (nx / rho);
				float fy = muFz * Magic( rho * PeakAngle, LatB, LatC, LatE ) * (ny / rho);
				float frr = -RollingResistance * fs * clamp( vf / 0.3f, -1f, 1f );
				ForceAt( body, fwd * (fx + frr) - lft * fy, cp );
			}
			else
			{
				Spin[i] = w0 + dt / WheelInertia * (tDrive + tBrake);
				Kappa[i] *= 0.9f; Alpha[i] *= 0.9f; Load[i] = 0f;
			}
			Comp[i] = x;
			OnGround[i] = grounded ? 1 : 0;
			WheelDrop[i] = clamp( t, 0f, reach ) - WheelRadius - hubUp;
			float ang = SpinAngle[i] + degrees( Spin[i] * dt );
			SpinAngle[i] = ang - 360f * floor( ang / 360f );
			Physics.SphereCastAt( (uint)(Slot0 + i), Isl.ToSbox( top + axY * CastLift ), Isl.DirToSbox( down ), (CastLift + Travel * 1.6f) / Isl.Inch, WheelRadius / Isl.Inch, body );
		}

		if ( Settle > 0 ) Settle--;
		// the lean: the roll the turn asks for (the cornering lean of the speed and the turn radius), upright at rest;
		// a righting torque about the nose drives the roll there and damps it, so the bike stands and leans into corners
		float wheelbase = FrontAxle + RearAxle;
		float leanTarget = 0f;
		if ( MathF.Abs( delta ) > 1e-3f && MathF.Abs( vFwd ) > 0.5f )
		{
			float turnR = wheelbase / MathF.Tan( MathF.Abs( delta ) );
			leanTarget = MathF.Atan( vFwd * vFwd / (turnR * g) ) * (delta > 0f ? -1f : 1f);   // into the turn: a left turn (+X) is a negative roll about the nose
			leanTarget = clamp( leanTarget, -radians( MaxLean ), radians( MaxLean ) );
		}
		LeanSet += clamp( leanTarget - LeanSet, -radians( LeanTargetRate ) * dt, radians( LeanTargetRate ) * dt );   // the lean rolls in at a rider's pace
		var flatZ = new Vector3( axZ.x, 0f, axZ.z );
		flatZ = flatZ.Length > 0.05f ? flatZ.Normal : new Vector3( 0f, 0f, 1f );
		var flatX = new Vector3( flatZ.z, 0f, -flatZ.x );
		// the roll now: the hull's up against the world's about the nose, right-handed about the nose like the angular
		// velocity (a positive roll leans it to the right, toward -X)
		float roll = MathF.Atan2( -dot( axY, flatX ), MathF.Max( axY.y, 0.01f ) );
		float rollRate = dot( W, flatZ );
		float torque = LeanRate * (LeanSet - roll) - LeanDamping * rollRate;
		var tq = flatZ * (OnGround[0] != 0 || OnGround[1] != 0 ? torque : 0f) * (Dead != 0 ? 0f : 1f) - new Vector3( 0f, W.y * YawDamping, 0f );
		body.ApplyTorque( Isl.DirToSbox( tq ) * (1f / (Isl.Inch * Isl.Inch)) );

		float vLen = V.Length;
		if ( vLen > 0.1f ) body.ApplyForce( Isl.DirToSbox( V * (-AirDrag * vLen) ) * (1f / Isl.Inch) );
		if ( throttleIn == 0f && vLen < 0.3f && totalLoad > 0f )
		{
			var hold = V * (-mass * 4f);
			float holdMax = 0.5f * Grip * totalLoad;
			if ( hold.Length > holdMax ) hold = hold.Normal * holdMax;
			body.ApplyForce( Isl.DirToSbox( hold ) * (1f / Isl.Inch) );
		}

		// the engine note
		if ( Mounted != 0 && tick - ToggledAt < 2 && StartSound >= 0 ) Sound.PlayVoice( Voice + 1, StartSound, Isl.ToSbox( P ), 0.8f, EnginePitch, 2400f );
		EngineRun += ((Mounted != 0 ? 1f : 0f) - EngineRun) * (1f - MathF.Exp( -dt * (Mounted != 0 ? 4f : 0.9f) ));
		float revsNow = clamp( MathF.Abs( Spin[1] ) * WheelRadius / TopSpeed, 0f, 1f );
		float throttleNow = Mounted != 0 ? clamp( MathF.Abs( throttleIn ), 0f, 1f ) : 0f;
		float revsTarget = Mounted != 0 ? MathF.Max( revsNow, 0.35f * throttleNow ) : 0f;
		EngineRevs += (revsTarget - EngineRevs) * (1f - MathF.Exp( -dt * (revsTarget > EngineRevs ? 4f : 1.5f) ));
		if ( EngineRun > 0.02f && EngineSound >= 0 )
		{
			float pitch = EnginePitch * mix( 0.55f, 0.8f + 1.0f * EngineRevs + 0.2f * throttleNow, EngineRun );
			float volume = EngineRun * (0.5f + 0.5f * MathF.Max( EngineRevs, throttleNow * 0.7f ));
			Sound.Loop( Voice, EngineSound, Isl.ToSbox( P ), volume, pitch, 2400f );
		}

		// the pose, the lamps
		if ( PartsReady == 0 ) { HullPosPrev = P; HullXPrev = axX; HullYPrev = axY; HullZPrev = axZ; }
		else { HullPosPrev = HullPos; HullXPrev = HullX; HullYPrev = HullY; HullZPrev = HullZ; }
		float jolt = (V - VelPrev).Length / dt;
		VelPrev = V;
		if ( SpawnSet != 0 && Settle == 0 && Dead == 0 && jolt > CrashJolt ) Damage += (jolt - CrashJolt) * CrashDamage;
		HullPos = P; HullX = axX; HullY = axY; HullZ = axZ; HullVel = V;
		int n = 0;
		bool braking = Mounted != 0 && (brake > 0.4f || rearBrake > 0.5f);
		bool blink = ((int)(Time.Now * 1.6f) & 1) == 0;
		var beam = (axZ * MathF.Cos( radians( HeadlightTilt ) ) - axY * MathF.Sin( radians( HeadlightTilt ) )).Normal;
		if ( Lights != 0 )
		{
			LampAt[n] = P + axY * (HeadlightAt.y - BodyCenter.y) + axZ * HeadlightAt.z; LampDir[n] = beam;
			LampTint[n] = new Vector4( HeadTint.Rgb, HeadIntensity ); LampRangeCone[n] = new Vector2( HeadRange, HeadCone ); n++;
		}
		float tail = (Lights != 0 ? TailIntensity : 0f) + (braking ? BrakeIntensity : 0f);
		if ( tail > 0f )
		{
			LampAt[n] = P + axY * (TailAt.y - BodyCenter.y) + axZ * TailAt.z; LampDir[n] = -axZ;
			LampTint[n] = new Vector4( TailTint.Rgb, tail ); LampRangeCone[n] = new Vector2( braking ? 5f : 3.5f, 0.3f ); n++;
		}
		for ( int side = 0; side < 2; side++ )
		{
			bool wanted = Indicate == 3 || (Indicate == 1 && side == 0) || (Indicate == 2 && side == 1);
			if ( !wanted || !blink ) continue;
			float sx = side == 0 ? 1f : -1f;
			LampAt[n] = P + axX * (sx * IndicatorAt.x) + axY * (IndicatorAt.y - BodyCenter.y) + axZ * IndicatorAt.z; LampDir[n] = Vector3.Zero;
			LampTint[n] = new Vector4( 1f, 0.6f, 0.1f, IndicatorIntensity ); LampRangeCone[n] = new Vector2( 3.5f, 0f ); n++;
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
		var flat = new Vector3( axZ.x, 0f, axZ.z );
		flat = flat.Length > 0.05f ? flat.Normal : new Vector3( 0f, 0f, 1f );
		float yaw = atan( flat.x, flat.z ) + CamYaw;
		float pull = clamp( MathF.Abs( Speed ) / TopSpeed, 0f, 1f );
		if ( FirstPerson != 0 )
		{
			// the seat: the rider's eye on the bike, leaning with it (a rider leans with the bike, mostly)
			var eye = P + axX * SeatEye.x + axY * (SeatEye.y - BodyCenter.y) + axZ * SeatEye.z;
			var upT = mix( new Vector3( 0f, 1f, 0f ), axY, SeatLean ).Normal;
			var eyeOff = eye - P;
			if ( EyeStarted == 0 ) { EyeSmooth = eyeOff; UpSmooth = upT; EyeStarted = 1; }
			float ease = 1f - MathF.Exp( -22f * dt );
			EyeSmooth = mix( EyeSmooth, eyeOff, ease );   // the offset in the world (it turns with the hull): the eye rides the hull, its wobble eased
			UpSmooth = mix( UpSmooth, upT, ease ).Normal;
			var fwd = new Vector3( MathF.Sin( yaw ) * MathF.Cos( CamPitch ), MathF.Sin( CamPitch ), MathF.Cos( yaw ) * MathF.Cos( CamPitch ) );
			Camera.Set( Isl.ToSbox( P + EyeSmooth + SyntyShells.Shake( P + EyeSmooth ) ), PlanetSpace.CameraRotation( fwd.Normal, UpSmooth ), FieldOfView + 10f * pull, 0.1f, 4e10f );
			return;
		}
		EyeStarted = 0;
		float w = 6.2831853f / MathF.Max( ChasePeriod, 0.05f ), k = w * w, c = 2f * w;
		var lead = HullVel * (2f / w);   // what a critically damped spring trails a target moving at HullVel by: fed forward, it sits on the target
		var anchorT = P + new Vector3( 0f, 0.6f, 0f ) + lead;
		var back = new Vector3( MathF.Sin( yaw ), 0f, MathF.Cos( yaw ) );
		if ( CamStarted == 0 )
		{
			CamAnchor = anchorT; CamAnchorVel = Vector3.Zero;
			CamPos = anchorT - back * ChaseDistance + new Vector3( 0f, ChaseHeight - 0.6f, 0f ); CamVel = Vector3.Zero;
			CamStarted = 1;
		}
		CamAnchorVel += (k * (anchorT - CamAnchor) - c * CamAnchorVel) * dt;
		CamAnchor += CamAnchorVel * dt;
		var target = CamAnchor - back * (ChaseDistance + 2f * pull) + new Vector3( 0f, ChaseHeight - 0.6f + 0.3f * pull, 0f ) + lead;
		CamVel += (k * (target - CamPos) - c * CamVel) * dt;
		CamPos += CamVel * dt;
		var traceFrom = CamAnchor + new Vector3( 0f, 1.0f, 0f );
		var toCam = CamPos - traceFrom;
		float len = toCam.Length;
		var at = CamPos;
		if ( len > 0.1f )
		{
			var trace = Scene.Trace( Isl.ToSbox( traceFrom ), Isl.DirToSbox( toCam / len ), (len + 0.7f) / Isl.Inch );
			float hitAt = trace.Distance * Isl.Inch;
			if ( trace.Hit && hitAt > 1.5f && hitAt < len + 0.7f ) at = traceFrom + toCam / len * MathF.Max( hitAt - 0.7f, 1.5f );
		}
		var look = CamAnchor - at;
		Camera.Set( Isl.ToSbox( at + SyntyShells.Shake( at ) ), PlanetSpace.CameraRotation( look.Normal, new Vector3( 0f, 1f, 0f ) ), FieldOfView + 10f * pull, 0.5f, 4e10f );
	}
}
