using static Sandbox.Gpu.Glsl;

/// <summary>
/// The jet ski: one rigid body (the scene's dynamic box) the sea's buoyancy (SyntyBuoyancy) carries, driven every tick
/// by its own water forces: the jet's thrust at the stern along the steered nose (so the stern swings round the
/// steering, as a jet does), a keel that resists sliding sideways and so carves the turn, planing lift that raises the
/// hull with speed, a righting spring and damper on roll and pitch toward a lean into the turn, yaw damping, and the
/// water's drag. Out of the water it is a box on the sand. Riding: V next to it (wading or swimming) mounts, W/S
/// throttle and reverse, A/D steer (the bars turn, Code/SyntyVehiclePart.gs draws them and the hull from this tick's
/// pose), C the camera (the chase rig or the seat), V steps off to its left. The engine note is the quad's loop a
/// little higher, run up on mounting and wound down on stepping off; the wake is foam the sea draws from the trails
/// map (SyntyTrails) where the stern has been. SI inside (metres, Newtons, +Y up); the engine's calls take s&amp;box
/// space (inches, +Z up).
/// </summary>
[Title( "Synty jet ski" ), Category( "Synty" ), Icon( "sailing" ), Order( 26 )]
public sealed class SyntyJetSki : GpuComponent
{
	[Property] public int Id { get; set; } = 2;
	/// <summary>The body's box centre in model metres (the scene's body.center); the model's origin is under the hull.</summary>
	[Property] public Vector3 BodyCenter { get; set; } = new Vector3( 0f, 0.45f, 0f );
	/// <summary>The handlebars' pivot (model metres: the stem's base) and the stem's lean back from vertical (degrees).</summary>
	[Property] public Vector3 BarsPivot { get; set; } = new Vector3( 0f, 0.93f, 0.15f );
	[Property] public float StemTilt { get; set; } = 28f;
	/// <summary>The jet's outlet (model metres): the thrust acts here.</summary>
	[Property] public Vector3 Stern { get; set; } = new Vector3( 0f, 0.25f, -1.5f );
	/// <summary>The hull's bottom counts as in the water this far under the sea's level (metres).</summary>
	[Property] public float Draught { get; set; } = 0.35f;

	// ---- the water forces
	[Property] public float Thrust { get; set; } = 6500f;
	[Property] public float ReverseThrust { get; set; } = 2200f;
	/// <summary>The keel: the share of the sideways velocity shed a second.</summary>
	[Property] public float Keel { get; set; } = 3f;
	/// <summary>Planing lift (N per (m/s)^2 of forward speed).</summary>
	[Property] public float Planing { get; set; } = 7f;
	/// <summary>The four corner springs' rate (N per metre a corner sits deeper than the hull's mean) and damping (N per m/s);
	/// the corners stand 0.5 m out and 1.2 m fore and aft, so pitch is held harder than roll. The yaw damping (N m per rad/s).</summary>
	[Property] public float Righting { get; set; } = 6000f;
	[Property] public float RightingDamping { get; set; } = 900f;
	[Property] public float YawDamping { get; set; } = 420f;
	/// <summary>The lean into a turn at full steering and speed (degrees).</summary>
	[Property] public float Lean { get; set; } = 16f;
	[Property] public float TopSpeed { get; set; } = 17f;

	// ---- the steering
	[Property] public float MaxSteer { get; set; } = 30f;
	[Property] public float SteerRate { get; set; } = 45f;

	// ---- riding
	[Property] public float MountRange { get; set; } = 2.8f;
	[Property] public float ChaseDistance { get; set; } = 5.2f;
	[Property] public float ChaseHeight { get; set; } = 2.0f;
	[Property, Range( 0.1f, 1f )] public float ChasePeriod { get; set; } = 0.45f;
	[Property] public float FieldOfView { get; set; } = 70f;
	[Property] public Vector3 SeatEye { get; set; } = new Vector3( 0f, 1.5f, -0.45f );
	[Property, Range( 0f, 1f )] public float SeatLean { get; set; } = 0.6f;

	[State] public int Mounted;
	/// <summary>Damage: the hits it takes before it dies (SyntyShells hurts it by strike and blast, a crash by its jolt over CrashJolt m/s^2
	/// at CrashDamage a unit), where it burns (model metres), seconds until it respawns where it started.</summary>
	[Property] public float MaxHealth { get; set; } = 60f;
	[Property] public Vector3 BurnAt { get; set; } = new Vector3( 0f, 0.6f, -0.6f );
	[Property] public float RespawnSeconds { get; set; } = 30f;
	[Property] public float CrashJolt { get; set; } = 80f;
	[Property] public float CrashDamage { get; set; } = 0.3f;
	[State] public int ToggledAt;
	[State] public int FirstPerson;
	[State] public int KeyAt;
	[State] public float Steer;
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
	/// <summary>The hull's pose from the tick (world metres; its left, up and nose axes): the parts and the cameras take it from here.</summary>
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
	/// <summary>The previous tick's pose and the tick's time: frames between ticks draw the pose interpolated, so a craft
	/// stepping at the tick rate never jitters against a camera that moves every frame.</summary>
	[State] public Vector3 HullPosPrev;
	[State] public Vector3 HullXPrev;
	[State] public Vector3 HullYPrev;
	[State] public Vector3 HullZPrev;
	[State] public float TickAt;
	[State] public float TickDt;
	/// <summary>The wake for SyntyTrails: where the stern is (on the water) and whether it is making one.</summary>
	[State] public Vector3 WakeAt;
	[State] public int WakeOn;
	[State] public float WakeStrength;

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;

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

	public Rotation PartRotation( int part )
	{
		var rot = HullRotation();
		if ( part != 4 ) return rot;
		var stem = new Vector3( 0f, MathF.Cos( radians( StemTilt ) ), -MathF.Sin( radians( StemTilt ) ) );
		return rot * Rotation.FromAxis( Isl.DirToSbox( stem ), Steer );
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
		var sea = Scene.First<SyntySea>();
		float level = sea.IsValid() ? sea.Level : 0f;
		float bottom = P.y - BodyCenter.y;
		// afloat: the hull's bottom under the level, over water deep enough (the bed under the hull a quarter metre down at
		// least: on the wet sand at the water's edge the jet has nothing to push and the hull just grounds)
		bool afloat = bottom < level + Draught;
		// how much of the hull is in the water, 0 beached on the sand to 1 afloat: the jet pushes by it (a bed ray was tried
		// and met the kelp forest reaching up near the surface)
		float wet = clamp( (level - bottom - 0.05f) / 0.25f, 0f, 1f );
		var flatZ = new Vector3( axZ.x, 0f, axZ.z );
		flatZ = flatZ.Length > 0.05f ? flatZ.Normal : new Vector3( 0f, 0f, 1f );
		var flatX = new Vector3( flatZ.z, 0f, -flatZ.x );   // the left of the flattened nose
		float vFwd = dot( V, flatZ );
		Speed = vFwd;

		// mounting: V next to it (wading, swimming or on the sand); V again puts the walker down on its left
		var walker = Scene.First<FlatWalker>();
		bool press = sgKeyPressed( Keys.V ) > 0.5f && tick - ToggledAt > 12;
		if ( SpawnSet == 0 ) { SpawnSet = 1; SpawnPos = P; SpawnFwd = axZ; SpawnUp = axY; }
		if ( Dead == 0 && Damage >= MaxHealth )
		{
			Dead = 1; DeadAt = tick; DeathSeq++;
			if ( Mounted != 0 )
			{
				Mounted = 0; ToggledAt = tick;
				walker.Dismount( P + axX * 1.7f - new Vector3( 0f, BodyCenter.y, 0f ), axZ );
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
			if ( press && Dead == 0 && walker.IsValid() && walker.Mounted == 0 && walker.Feet.Distance( P ) < MountRange && MountFree( walker.Feet, walker.Feet.Distance( P ) ) ) { Mounted = 1; ToggledAt = tick; CamStarted = 0; CamYaw = 0f; walker.Mount(); }
		}
		else if ( press )
		{
			Mounted = 0;
			ToggledAt = tick;
			walker.Dismount( P + axX * 1.7f - new Vector3( 0f, BodyCenter.y, 0f ), axZ );
		}
		if ( Mounted != 0 && tick - KeyAt > 12 && sgKeyPressed( Keys.C ) > 0.5f ) { FirstPerson = 1 - FirstPerson; KeyAt = tick; CamStarted = 0; }   // the chase rig restarts behind the hull, not from where it was left

		// the rider's input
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

		if ( afloat )
		{
			float speedShare = clamp( MathF.Abs( vFwd ) / TopSpeed, 0f, 1f );
			// the jet: thrust at the stern along the steered nose (the stern swings round the steering), reverse weaker
			// a jet steers by throwing its water the other way: bars left, the stern is pushed right, the nose goes left
			float s = radians( Steer );
			var jet = (flatZ * MathF.Cos( s ) - flatX * MathF.Sin( s )).Normal;
			float thrust = wet * (throttleIn > 0f ? throttleIn * Thrust * (1f - speedShare * speedShare * speedShare) : throttleIn * ReverseThrust);
			var stern = P + axX * Stern.x + axY * (Stern.y - BodyCenter.y) + axZ * Stern.z;
			if ( MathF.Abs( thrust ) > 1f ) ForceAt( body, jet * thrust, stern );
			// the keel: the sideways velocity shed, so the hull carves rather than slides
			float vLat = dot( V, flatX );
			body.ApplyForce( Isl.DirToSbox( flatX * (-Keel * mass * vLat) ) * (1f / Isl.Inch) );
			// planing: the hull rises with speed
			body.ApplyForce( Isl.DirToSbox( new Vector3( 0f, Planing * vFwd * vFwd, 0f ) ) * (1f / Isl.Inch) );
			// righting, as a hull rights itself: four corner springs on the water, each pushed by how much deeper its corner
			// sits than the hull's mean (so the set carries no net lift, the sea's buoyancy does that) and damped by the
			// corner's vertical speed; the lean into the turn tilts the water the corners read. Yaw is damped by torque.
			float lean = radians( Lean ) * (Steer / MaxSteer) * speedShare;
			float kCorner = Righting;                                  // N per metre of a corner's extra depth
			float cCorner = RightingDamping;                           // N per m/s of its extra vertical speed
			float meanDepth = 0f, meanVy = 0f;
			for ( int i = 0; i < 4; i++ )
			{
				float cx = (i & 1) == 0 ? 0.5f : -0.5f, cz = i < 2 ? 1.2f : -1.2f;
				var corner = P + axX * cx + axZ * cz - axY * BodyCenter.y;
				var vc = V + cross( W, corner - P );
				meanDepth += (level - lean * cx - corner.y) * 0.25f;   // the lean lowers the inside corners' water: the hull leans into the turn
				meanVy += vc.y * 0.25f;
			}
			for ( int i = 0; i < 4; i++ )
			{
				float cx = (i & 1) == 0 ? 0.5f : -0.5f, cz = i < 2 ? 1.2f : -1.2f;
				var corner = P + axX * cx + axZ * cz - axY * BodyCenter.y;
				var vc = V + cross( W, corner - P );
				float extra = (level - lean * cx - corner.y) - meanDepth;
				float f = kCorner * extra - cCorner * (vc.y - meanVy);
				ForceAt( body, new Vector3( 0f, f, 0f ), corner );
			}
			body.ApplyTorque( Isl.DirToSbox( new Vector3( 0f, -W.y * YawDamping, 0f ) ) * (1f / (Isl.Inch * Isl.Inch)) );
		}

		// the engine note: the quad's loop a little higher; run up on mounting, wound down on stepping off
		if ( Mounted != 0 && tick - ToggledAt < 2 ) Sound.PlayVoice( 23, 1, Isl.ToSbox( P ), 0.8f, 1.15f, 2400f );
		EngineRun += ((Mounted != 0 ? 1f : 0f) - EngineRun) * (1f - MathF.Exp( -dt * (Mounted != 0 ? 4f : 0.9f) ));
		float throttleNow = Mounted != 0 ? clamp( MathF.Abs( throttleIn ), 0f, 1f ) : 0f;
		float revsTarget = Mounted != 0 ? MathF.Max( clamp( MathF.Abs( vFwd ) / TopSpeed, 0f, 1f ), 0.4f * throttleNow ) : 0f;
		EngineRevs += (revsTarget - EngineRevs) * (1f - MathF.Exp( -dt * (revsTarget > EngineRevs ? 3f : 1.5f) ));
		if ( EngineRun > 0.02f )
		{
			float pitch = mix( 0.65f, 0.95f + 0.9f * EngineRevs + 0.2f * throttleNow, EngineRun );
			float volume = EngineRun * (0.45f + 0.55f * MathF.Max( EngineRevs, throttleNow * 0.7f ));
			Sound.Loop( 22, 0, Isl.ToSbox( P ), volume, pitch, 2400f );
		}

		// the pose for the parts and the cameras (the last one kept for the frames in between); the wake for the trails
		if ( PartsReady == 0 ) { HullPosPrev = P; HullXPrev = axX; HullYPrev = axY; HullZPrev = axZ; }
		else { HullPosPrev = HullPos; HullXPrev = HullX; HullYPrev = HullY; HullZPrev = HullZ; }
		float jolt = (V - VelPrev).Length / dt;
		VelPrev = V;
		if ( SpawnSet != 0 && Settle == 0 && Dead == 0 && jolt > CrashJolt ) Damage += (jolt - CrashJolt) * CrashDamage;
		HullPos = P; HullX = axX; HullY = axY; HullZ = axZ; HullVel = V;
		TickAt = Time.Now; TickDt = MathF.Max( dt, 1e-3f );
		WakeAt = new Vector3( P.x - flatZ.x * 1.4f, level, P.z - flatZ.z * 1.4f );
		WakeOn = afloat && MathF.Abs( vFwd ) > 1.5f ? 1 : 0;
		WakeStrength = clamp( MathF.Abs( vFwd ) / 8f, 0.3f, 1f );
		PartsReady = 1;
	}

	protected override void OnUpdate()
	{
		GameObject.Visible = false;   // the hull is drawn as a part from the tick's snapshot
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
		// the chase rig: critically damped springs on a point over the hull and on the camera's seat behind it, yaw from
		// the hull alone, hanging back and widening with speed, the mouse orbiting it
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
		var target = CamAnchor - back * (ChaseDistance + 1.8f * pull) + new Vector3( 0f, ChaseHeight - 0.6f + 0.4f * pull, 0f ) + lead;
		CamVel += (k * (target - CamPos) - c * CamVel) * dt;
		CamPos += CamVel * dt;
		var at = CamPos;
		if ( at.y < 0.35f ) at.y = 0.35f;   // never under the water
		var look = CamAnchor - at;
		Camera.Set( Isl.ToSbox( at + SyntyShells.Shake( at ) ), PlanetSpace.CameraRotation( look.Normal, new Vector3( 0f, 1f, 0f ) ), FieldOfView + 8f * pull, 0.5f, 4e10f );
	}
}
