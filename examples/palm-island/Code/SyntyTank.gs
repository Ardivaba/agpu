using static Sandbox.Gpu.Glsl;

/// <summary>
/// The main battle tank (SM_Veh_Tank_USA_01): one rigid body (the scene's dynamic box, the hull) on fourteen raycast
/// bogies, seven a side under the road wheels, each a spring and damper; the two tracks drive it by skid steering,
/// which is how a tank really turns: W/S set both tracks' speed, A/D set them apart (the inside track slows, stops or
/// reverses: a pivot turn at rest), Space brakes both. Each bogie's ground force follows its track's slip against the
/// ground under it, saturating at the ground's grip, capped by the engine's power over the track speed, and the
/// track's resistance sideways (a track does not slide), so the yaw comes from the two tracks' thrust against that
/// resistance, the tank pivots in its own length and drifts a little on sand. The turret and the cannon as the APC's
/// (Code/SyntyVehicle.gs): the turret turns toward where the camera looks, the gun elevates to its pitch, the left
/// mouse button or F fires a hitscan shell with a muzzle flash, a flash at the hit, a scorch and a heavy recoil, L
/// the lights, C the chase rig or the commander's hatch, V in and out. Drawn parts (Code/SyntyVehiclePart.gs, Craft
/// 6): the hull with its tracks and reactive armour, fourteen road wheels riding their bogies and spinning with their
/// track, the idlers and the sprockets spinning in place, the turret with its hatches, the barrel. SI inside (metres,
/// Newtons, +Y up); the engine's calls take s&amp;box space (inches, +Z up).
/// </summary>
[Title( "Synty tank" ), Category( "Synty" ), Icon( "security" ), Order( 31 )]
public sealed class SyntyTank : GpuComponent
{
	[Property] public int Id { get; set; } = 10;
	/// <summary>The body box as the scene has it (model metres): its centre the mass centre.</summary>
	[Property] public Vector3 BodyCenter { get; set; } = new Vector3( 0f, 1f, 0f );
	// ---- the running gear as the FBX has it: road wheels 0.34 m, hubs 0.42 m up, 1.47 m out, seven a side from BogieFront back by BogiePitch
	[Property] public float TrackHalf { get; set; } = 1.47f;
	[Property] public float HubHeight { get; set; } = 0.42f;
	[Property] public float WheelRadius { get; set; } = 0.34f;
	[Property] public float BogieFront { get; set; } = 2.45f;
	[Property] public float BogiePitch { get; set; } = 0.765f;
	/// <summary>The idler (front) and the sprocket (rear): their hubs (model metres) and radius; they spin in place.</summary>
	[Property] public Vector3 IdlerAt { get; set; } = new Vector3( 1.47f, 0.83f, 3.36f );
	[Property] public Vector3 SprocketAt { get; set; } = new Vector3( 1.5f, 0.88f, -3.0f );
	[Property] public float SprocketRadius { get; set; } = 0.37f;
	// ---- the suspension
	[Property] public float Travel { get; set; } = 0.25f;
	[Property, Range( 0.1f, 0.9f )] public float RestFraction { get; set; } = 0.45f;
	[Property] public float Stiffness { get; set; } = 1.1f;
	[Property] public float Damping { get; set; } = 0.7f;
	// ---- the tracks
	[Property] public float Grip { get; set; } = 0.75f;
	[Property] public float SideGrip { get; set; } = 0.9f;
	[Property] public float SlipGain { get; set; } = 3f;
	[Property] public float RollingResistance { get; set; } = 0.03f;
	[Property] public float EnginePower { get; set; } = 1100000f;
	[Property] public float MaxTrackForce { get; set; } = 180000f;
	[Property] public float TopSpeed { get; set; } = 18f;
	[Property] public float ReverseSpeed { get; set; } = 8f;
	[Property] public float TrackAccel { get; set; } = 5f;
	/// <summary>The tracks' speed difference at full A/D: at a standstill (a pivot) and at top speed.</summary>
	[Property] public float TurnSpeed { get; set; } = 3f;
	[Property] public float TurnSpeedFast { get; set; } = 1.6f;
	[Property] public float AirDrag { get; set; } = 6f;
	// ---- the turret and the cannon
	[Property] public Vector3 TurretPivot { get; set; } = new Vector3( 0f, 1.37f, -0.05f );
	[Property] public Vector3 GunPivot { get; set; } = new Vector3( -0.07f, 1.93f, 1.96f );
	[Property] public float MuzzleLength { get; set; } = 4.1f;
	[Property] public float TurretRate { get; set; } = 40f;
	[Property] public float GunRate { get; set; } = 30f;
	[Property] public float GunMin { get; set; } = -9f;
	[Property] public float GunMax { get; set; } = 20f;
	[Property] public float FireInterval { get; set; } = 3f;
	[Property] public float ShellSpeed { get; set; } = 320f;
	[Property] public int ShellKind { get; set; } = 1;
	[Property] public int ReloadSound { get; set; } = 12;
	[Property] public int ReloadVoice { get; set; } = 7;
	/// <summary>Damage: the hits it takes before it dies (SyntyShells hurts it by strike and blast, a crash by its jolt over CrashJolt m/s^2
	/// at CrashDamage a unit), where it burns (model metres), seconds until it respawns where it started.</summary>
	[Property] public float MaxHealth { get; set; } = 1000f;
	[Property] public Vector3 BurnAt { get; set; } = new Vector3( 0f, 1.8f, -1.8f );
	[Property] public float RespawnSeconds { get; set; } = 30f;
	[Property] public float CrashJolt { get; set; } = 80f;
	[Property] public float CrashDamage { get; set; } = 0.3f;
	[Property] public bool Wreck { get; set; } = false;
	[Property] public float RecoilImpulse { get; set; } = 40000f;
	[Property] public int ShotSound { get; set; } = 8;
	[Property] public int EngineSound { get; set; } = 9;
	[Property] public int TurretSound { get; set; } = 7;
	[Property] public int Voice { get; set; } = 4;
	[Property] public float EnginePitch { get; set; } = 0.9f;
	// ---- riding
	[Property] public float MountRange { get; set; } = 4.5f;
	[Property] public float ChaseDistance { get; set; } = 12f;
	[Property] public float ChaseHeight { get; set; } = 4.2f;
	[Property, Range( 0.1f, 1.5f )] public float ChasePeriod { get; set; } = 0.5f;
	[Property] public float FieldOfView { get; set; } = 70f;
	[Property] public Vector3 SeatEye { get; set; } = new Vector3( -0.6f, 3.4f, -0.2f );
	// ---- the lights
	[Property] public Vector3 HeadlightAt { get; set; } = new Vector3( 1.2f, 1.1f, 4.0f );
	[Property] public float HeadlightTilt { get; set; } = 6f;
	[Property, Range( 0f, 80f )] public float HeadIntensity { get; set; } = 18f;
	[Property, Range( 1f, 80f )] public float HeadRange { get; set; } = 34f;
	[Property, Range( 0f, 1f )] public float HeadCone { get; set; } = 0.85f;
	[Property] public Vector3 TailAt { get; set; } = new Vector3( 1.3f, 1.1f, -3.85f );
	[Property, Range( 0f, 80f )] public float TailIntensity { get; set; } = 3f;
	[Property, Range( 0f, 80f )] public float BrakeIntensity { get; set; } = 8f;

	[State] public int Mounted;
	[State] public int ToggledAt;
	[State] public int FirstPerson;
	[State] public int Lights;
	[State] public int KeyAt;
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
	/// <summary>The two tracks' speeds (left, right) and their rolling angles.</summary>
	[State, Size( 2 )] public float[] TrackV;
	[State, Size( 2 )] public float[] TrackAngle;
	[State, Size( 2 )] public float[] SprocketAngle;
	/// <summary>Per bogie (0..6 the left track front to back, 7..13 the right): the compression, the load, the ground, the drop, the slip.</summary>
	[State, Size( 14 )] public float[] Comp;
	[State, Size( 14 )] public float[] Load;
	[State, Size( 14 )] public int[] OnGround;
	[State, Size( 14 )] public Vector3[] GroundPoint;
	[State, Size( 14 )] public float[] WheelDrop;
	[State, Size( 14 )] public float[] Slip;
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
	[State] public int PartsReady;
	[State] public Vector3 HullPos;
	[State] public Vector3 HullX;
	[State] public Vector3 HullY;
	[State] public Vector3 HullZ;
	[State] public Vector3 HullVel;
	[State] public Vector3 HullPosPrev;
	[State] public Vector3 HullXPrev;
	[State] public Vector3 HullYPrev;
	[State] public Vector3 HullZPrev;
	[State] public int LampCount;
	[State, Size( 8 )] public Vector3[] LampAt;
	[State, Size( 8 )] public Vector3[] LampDir;
	[State, Size( 8 )] public Vector4[] LampTint;
	[State, Size( 8 )] public Vector2[] LampRangeCone;

	const int Bogies = 14;
	/// <summary>The physics query slots: fourteen bogie rays from 70 + 16 x (Id - 10), the shell's hitscan the fifteenth.</summary>
	int Slot0 => 70 + (Id - 10) * 16;

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;
	static void ForceAt( Rigidbody body, Vector3 force, Vector3 point ) => body.ApplyForceAt( Isl.DirToSbox( force ) * (1f / Isl.Inch), Isl.ToSbox( point ) );

	public float Blend() => Time.TickAlpha;
	public Vector3 DrawPos() => mix( HullPosPrev, HullPos, Blend() );
	public Vector3 DrawX() => mix( HullXPrev, HullX, Blend() ).Normal;
	public Vector3 DrawY() => mix( HullYPrev, HullY, Blend() ).Normal;
	public Vector3 DrawZ() => mix( HullZPrev, HullZ, Blend() ).Normal;
	public Rotation HullRotation() => PlanetSpace.CameraRotation( -DrawZ(), DrawY() );

	/// <summary>A part's place in the body's frame (model metres from the body's centre): 20..33 the road wheels (the left
	/// track's seven then the right's), 34/35 the idlers, 36/37 the sprockets, 10 the turret, 11 the gun (swung with the turret), else the hull.</summary>
	public Vector3 PartLocal( int part )
	{
		if ( part == 10 ) return TurretPivot - BodyCenter;
		if ( part == 11 )
		{
			var o = GunPivot - TurretPivot;
			float ty = radians( TurretYaw ), c = MathF.Cos( ty ), s = MathF.Sin( ty );
			return TurretPivot + new Vector3( o.x * c + o.z * s, o.y, -o.x * s + o.z * c ) - BodyCenter;
		}
		if ( part >= 20 && part < 34 )
		{
			int i = part - 20;
			float sx = i < 7 ? 1f : -1f;
			return new Vector3( sx * TrackHalf, HubHeight - BodyCenter.y - WheelDrop[i], BogieFront - (i % 7) * BogiePitch );
		}
		if ( part == 34 || part == 35 ) return new Vector3( (part == 34 ? 1f : -1f) * IdlerAt.x, IdlerAt.y, IdlerAt.z ) - BodyCenter;
		if ( part == 36 || part == 37 ) return new Vector3( (part == 36 ? 1f : -1f) * SprocketAt.x, SprocketAt.y, SprocketAt.z ) - BodyCenter;
		return -BodyCenter;
	}

	/// <summary>A part's rotation: the wheels spin with their track (the right side's mirrored), the turret about the ring, the gun about the trunnion.</summary>
	public Rotation PartRotation( int part )
	{
		var rot = HullRotation();
		if ( part == 10 ) return rot * Rotation.FromAxis( Vector3.Up, TurretYaw );
		if ( part == 11 ) return rot * Rotation.FromAxis( Vector3.Up, TurretYaw ) * Rotation.FromAxis( Vector3.Right, -GunPitch );
		if ( part >= 20 && part < 38 )
		{
			bool left = part < 34 ? part - 20 < 7 : (part & 1) == 0;
			float angle = part < 34 ? TrackAngle[left ? 0 : 1] : SprocketAngle[left ? 0 : 1];
			return rot * Rotation.FromAxis( Vector3.Up, left ? 0f : 180f ) * Rotation.FromAxis( Vector3.Right, (left ? 1f : -1f) * angle );
		}
		return rot;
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
		foreach ( var pl in Scene.All<SyntyPlane>() ) { if ( pl.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( pl.WorldPosition ) ); if ( d < pl.MountRange && d < mine ) return false; }
		foreach ( var t in Scene.All<SyntyTank>() ) { if ( t.Mounted != 0 ) return false; float d = feet.Distance( Isl.FromSbox( t.WorldPosition ) ); if ( d < t.MountRange && (d < mine || (d == mine && t.Id < Id)) && t.Id != Id ) return false; }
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
				walker.Dismount( P + axX * (TrackHalf + 1.2f) - new Vector3( 0f, BodyCenter.y - 0.1f, 0f ), axZ );
				walker.Shove( new Vector3( 0f, 5f, 0f ) + axX * 4f );
			}
		}
		if ( Dead != 0 && (float)(tick - DeadAt) * dt > RespawnSeconds )
		{
			Dead = 0; Damage = 0f; Settle = 3;
			body.SetTransform( Isl.ToSbox( SpawnPos ), PlanetSpace.CameraRotation( -SpawnFwd, SpawnUp ) );
			body.SetVelocity( Vector3.Zero, Vector3.Zero );
			TrackV[0] = 0f; TrackV[1] = 0f;
			for ( int w = 0; w < 14; w++ ) { OnGround[w] = 0; Slip[w] = 0f; }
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
			walker.Dismount( P + axX * (TrackHalf + 1.2f) - new Vector3( 0f, BodyCenter.y - 0.1f, 0f ), axZ );
		}
		if ( Mounted != 0 && tick - KeyAt > 12 )
		{
			if ( sgKeyPressed( Keys.C ) > 0.5f ) { FirstPerson = 1 - FirstPerson; KeyAt = tick; CamStarted = 0; }
			if ( sgKeyPressed( Keys.L ) > 0.5f ) { Lights = 1 - Lights; KeyAt = tick; }
		}
		float throttleIn = 0f, steerIn = 0f, brakeIn = 0f;
		if ( Mounted != 0 )
		{
			throttleIn = Key( 87 ) - Key( 83 );
			steerIn = Key( 65 ) - Key( 68 );
			brakeIn = Key( 32 );
			CamYaw += -iMouseDelta.x * 0.0022f;
			CamPitch = Math.Clamp( CamPitch + iMouseDelta.y * 0.0022f, -1.2f, 1.2f );
		}
		else brakeIn = 1f;   // parked: the brakes hold it

		// the tracks' speeds: both from the throttle, apart from the steer (the inside track slower, backwards at a pivot), ramped
		float speedShare = clamp( MathF.Abs( vFwd ) / TopSpeed, 0f, 1f );
		float diff = steerIn * mix( TurnSpeed, TurnSpeedFast, speedShare );
		float both = throttleIn > 0f ? throttleIn * TopSpeed : throttleIn * ReverseSpeed;
		for ( int side = 0; side < 2; side++ )
		{
			float want = brakeIn > 0.5f ? 0f : both + (side == 0 ? -diff : diff);   // A: the left track slows, the right speeds: a turn to the left
			float rate = TrackAccel * (brakeIn > 0.5f ? 2.5f : 1f) * dt;
			TrackV[side] += clamp( want - TrackV[side], -rate, rate );
			TrackAngle[side] += degrees( TrackV[side] / WheelRadius * dt ); TrackAngle[side] -= 360f * floor( TrackAngle[side] / 360f );
			SprocketAngle[side] += degrees( TrackV[side] / SprocketRadius * dt ); SprocketAngle[side] -= 360f * floor( SprocketAngle[side] / 360f );
		}

		// the bogies: springs, and the tracks' forces on the ground
		float restX = Travel * RestFraction;
		float springK = mass * g / Bogies / restX * Stiffness;
		float damperC = 2f * Damping * MathF.Sqrt( springK * mass / Bogies );
		float hubUp = Travel - restX;
		float reach = Travel + WheelRadius;
		var down = -axY;
		var flatZ = (axZ - new Vector3( 0f, axZ.y, 0f )).Normal;
		float sideCapL = MathF.Min( MaxTrackForce, EnginePower / MathF.Max( MathF.Abs( TrackV[0] ), 2f ) );
		float sideCapR = MathF.Min( MaxTrackForce, EnginePower / MathF.Max( MathF.Abs( TrackV[1] ), 2f ) );
		for ( int i = 0; i < Bogies; i++ )
		{
			int side = i < 7 ? 0 : 1;
			float sx = side == 0 ? 1f : -1f;
			float lz = BogieFront - (i % 7) * BogiePitch;
			var anchor = P + axX * (sx * TrackHalf) + axY * (HubHeight - BodyCenter.y) + axZ * lz;
			var top = anchor + axY * hubUp;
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
			if ( grounded )
			{
				var cp = top + down * t;
				GroundPoint[i] = cp;
				// the damper sees the ground through a ray: a facet edge of the terrain at speed is a step the ray reads in one tick, and an
				// unclamped damper turns that into a kick that launches the hull (the bikes flipped in fast turns on the sand), so its velocity is capped
				float xVel = OnGround[i] != 0 ? clamp( (x - Comp[i]) / dt, -1.5f, 1.5f ) : 0f;
				float fs = springK * x + damperC * xVel;
				float over = x - Travel * 0.8f;
				if ( over > 0f ) fs += springK * over * 6f;
				fs = clamp( fs, 0f, mass * g * 0.5f );
				Load[i] = fs;
				ForceAt( body, axY * fs, anchor );
				// the track's frame on the contact plane
				var fwd = axZ - hn * dot( axZ, hn );
				fwd = fwd.Length > 1e-4f ? fwd.Normal : axZ;
				var lft = cross( hn, fwd );
				var vc = V + cross( W, cp - P );
				float vf = dot( vc, fwd ), vl = dot( vc, lft );
				float slip = (TrackV[side] - vf) / MathF.Max( MathF.Abs( vf ), 2f );
				Slip[i] = slip;
				float cap = (side == 0 ? sideCapL : sideCapR) / 7f;
				float fx = clamp( fs * Grip * clamp( slip * SlipGain, -1f, 1f ), -cap, cap );
				float fy = -fs * SideGrip * clamp( vl / 0.8f, -1f, 1f );
				float frr = -RollingResistance * fs * clamp( vf / 0.3f, -1f, 1f );
				ForceAt( body, fwd * (fx + frr) + lft * fy, cp );
			}
			else { Load[i] = 0f; Slip[i] = 0f; }
			Comp[i] = x;
			OnGround[i] = grounded ? 1 : 0;
			WheelDrop[i] = clamp( t, 0f, reach ) - WheelRadius - hubUp;
			Physics.RaycastAt( (uint)(Slot0 + i), Isl.ToSbox( top ), Isl.DirToSbox( down ), reach * 1.6f / Isl.Inch, body );
		}
		if ( Settle > 0 ) Settle--;
		float vLen = V.Length;
		if ( vLen > 0.1f ) body.ApplyForce( Isl.DirToSbox( V * (-AirDrag * vLen) ) * (1f / Isl.Inch) );

		// the turret and the cannon (the APC's)
		float wantYaw = Mounted != 0 ? degrees( CamYaw ) : TurretYaw;
		float dYaw = wantYaw - TurretYaw; dYaw -= 360f * floor( (dYaw + 180f) / 360f );
		float stepYaw = clamp( dYaw, -TurretRate * dt, TurretRate * dt );
		TurretYaw += stepYaw; TurretYaw -= 360f * floor( (TurretYaw + 180f) / 360f );
		float wantPitch = Mounted != 0 ? clamp( degrees( CamPitch ), GunMin, GunMax ) : GunPitch;
		GunPitch += clamp( wantPitch - GunPitch, -GunRate * dt, GunRate * dt );
		if ( MathF.Abs( stepYaw ) > 0.02f ) Sound.Loop( Voice - 1, TurretSound, Isl.ToSbox( P ), 0.4f, 0.8f, 1500f );
		float tyr = radians( TurretYaw ), gp = radians( GunPitch );
		var turretFwd = axZ * MathF.Cos( tyr ) + axX * MathF.Sin( tyr );
		GunDir = (turretFwd * MathF.Cos( gp ) + axY * MathF.Sin( gp )).Normal;
		var gunLocal = PartLocal( 11 );
		var gunAt = P + axX * gunLocal.x + axY * gunLocal.y + axZ * gunLocal.z;
		MuzzleAt = gunAt + GunDir * MuzzleLength;
		bool fire = Mounted != 0 && (sgKeyDown( 1 ) || sgKeyDown( 70 )) && (float)(tick - FireAt) * dt > FireInterval;
		if ( fire )
		{
			FireAt = tick; MuzzleFlash = 5; ShotSeq++;
			Sound.PlayVoice( Voice + 1, ShotSound, Isl.ToSbox( MuzzleAt ), 1f, 1f, 6000f );
			ForceAt( body, -GunDir * (RecoilImpulse / dt), gunAt );
		}
		if ( MuzzleFlash > 0 ) MuzzleFlash--;
		if ( Mounted != 0 && ReloadSound >= 0 && tick == FireAt + 60 ) Sound.PlayVoice( ReloadVoice, ReloadSound, Isl.ToSbox( P ), 0.7f, 1f, 1500f );

		// the engine note
		EngineRun += ((Mounted != 0 ? 1f : 0f) - EngineRun) * (1f - MathF.Exp( -dt * (Mounted != 0 ? 2.5f : 0.8f) ));
		float revsTarget = Mounted != 0 ? MathF.Max( (MathF.Abs( TrackV[0] ) + MathF.Abs( TrackV[1] )) / (2f * TopSpeed), 0.3f * MathF.Abs( throttleIn ) ) : 0f;
		EngineRevs += (revsTarget - EngineRevs) * (1f - MathF.Exp( -dt * (revsTarget > EngineRevs ? 3f : 1.5f) ));
		if ( EngineRun > 0.02f )
			Sound.Loop( Voice, EngineSound, Isl.ToSbox( P ), EngineRun * (0.5f + 0.5f * EngineRevs), EnginePitch * mix( 0.6f, 0.8f + 0.7f * EngineRevs, EngineRun ), 3000f );

		// the pose, the lamps
		if ( PartsReady == 0 ) { HullPosPrev = P; HullXPrev = axX; HullYPrev = axY; HullZPrev = axZ; }
		else { HullPosPrev = HullPos; HullXPrev = HullX; HullYPrev = HullY; HullZPrev = HullZ; }
		float jolt = (V - VelPrev).Length / dt;
		VelPrev = V;
		if ( SpawnSet != 0 && Settle == 0 && Dead == 0 && jolt > CrashJolt ) Damage += (jolt - CrashJolt) * CrashDamage;
		HullPos = P; HullX = axX; HullY = axY; HullZ = axZ; HullVel = V;
		int n = 0;
		bool braking = Mounted != 0 && brakeIn > 0.5f;
		var beam = (axZ * MathF.Cos( radians( HeadlightTilt ) ) - axY * MathF.Sin( radians( HeadlightTilt ) )).Normal;
		for ( int side = 0; side < 2; side++ )
		{
			float sx = side == 0 ? 1f : -1f;
			if ( Lights != 0 )
			{
				LampAt[n] = P + axX * (sx * HeadlightAt.x) + axY * (HeadlightAt.y - BodyCenter.y) + axZ * HeadlightAt.z; LampDir[n] = beam;
				LampTint[n] = new Vector4( 1f, 0.95f, 0.85f, HeadIntensity ); LampRangeCone[n] = new Vector2( HeadRange, HeadCone ); n++;
			}
			float tail = (Lights != 0 ? TailIntensity : 0f) + (braking ? BrakeIntensity : 0f);
			if ( tail > 0f )
			{
				LampAt[n] = P + axX * (sx * TailAt.x) + axY * (TailAt.y - BodyCenter.y) + axZ * TailAt.z; LampDir[n] = -axZ;
				LampTint[n] = new Vector4( 1f, 0.12f, 0.08f, tail ); LampRangeCone[n] = new Vector2( braking ? 6f : 4f, 0.3f ); n++;
			}
		}
		if ( MuzzleFlash > 0 )
		{
			LampAt[n] = MuzzleAt + GunDir * 0.4f; LampDir[n] = GunDir;
			LampTint[n] = new Vector4( 1f, 0.7f, 0.32f, 30f * MuzzleFlash / 5f ); LampRangeCone[n] = new Vector2( 30f, 0.5f ); n++;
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
			// the commander's hatch: the view turns with the mouse (which also lays the gun), the eye's offset eased
			var eye = P + axX * SeatEye.x + axY * (SeatEye.y - BodyCenter.y) + axZ * SeatEye.z;
			var eyeOff = eye - P;
			if ( EyeStarted == 0 ) { EyeSmooth = eyeOff; UpSmooth = axY; EyeStarted = 1; }
			float ease = 1f - MathF.Exp( -22f * dt );
			EyeSmooth = mix( EyeSmooth, eyeOff, ease );
			UpSmooth = mix( UpSmooth, mix( new Vector3( 0f, 1f, 0f ), axY, 0.5f ).Normal, ease ).Normal;
			var fwd = new Vector3( MathF.Sin( yaw ) * MathF.Cos( CamPitch ), MathF.Sin( CamPitch ), MathF.Cos( yaw ) * MathF.Cos( CamPitch ) );
			Camera.Set( Isl.ToSbox( P + EyeSmooth + SyntyShells.Shake( P + EyeSmooth ) ), PlanetSpace.CameraRotation( fwd.Normal, UpSmooth ), FieldOfView, 0.1f, 4e10f );
			return;
		}
		EyeStarted = 0;
		float w = 6.2831853f / MathF.Max( ChasePeriod, 0.05f ), k = w * w, c = 2f * w;
		var lead = HullVel * (2f / w);
		var anchorT = P + new Vector3( 0f, 1.2f, 0f ) + lead;
		var back = new Vector3( MathF.Sin( yaw ) * MathF.Cos( CamPitch ), MathF.Sin( CamPitch ), MathF.Cos( yaw ) * MathF.Cos( CamPitch ) );
		if ( CamStarted == 0 )
		{
			CamAnchor = anchorT; CamAnchorVel = Vector3.Zero;
			CamPos = anchorT - back * ChaseDistance + new Vector3( 0f, ChaseHeight - 1.2f, 0f ); CamVel = Vector3.Zero;
			CamStarted = 1;
		}
		CamAnchorVel += (k * (anchorT - CamAnchor) - c * CamAnchorVel) * dt;
		CamAnchor += CamAnchorVel * dt;
		var target = CamAnchor - back * (ChaseDistance + 3f * pull) + new Vector3( 0f, ChaseHeight - 1.2f, 0f ) + lead;
		CamVel += (k * (target - CamPos) - c * CamVel) * dt;
		CamPos += CamVel * dt;
		var traceFrom = CamAnchor + new Vector3( 0f, 2.2f, 0f );
		var toCam = CamPos - traceFrom;
		float len = toCam.Length;
		var at = CamPos;
		if ( len > 0.1f )
		{
			var trace = Scene.Trace( Isl.ToSbox( traceFrom ), Isl.DirToSbox( toCam / len ), (len + 0.7f) / Isl.Inch );
			float hitAt = trace.Distance * Isl.Inch;
			if ( trace.Hit && hitAt > 7f && hitAt < len + 0.7f ) at = traceFrom + toCam / len * MathF.Max( hitAt - 0.7f, 7f );
		}
		var look = CamAnchor - at;
		Camera.Set( Isl.ToSbox( at + SyntyShells.Shake( at ) ), PlanetSpace.CameraRotation( look.Normal, new Vector3( 0f, 1f, 0f ) ), FieldOfView + 6f * pull, 0.5f, 4e10f );
	}
}
