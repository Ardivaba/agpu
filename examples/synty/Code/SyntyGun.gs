using static Sandbox.Gpu.Glsl;

/// <summary>
/// The weapon in the walker's hands: the one the inventory holds (SyntyInventory.Held), fired with the left button
/// from the magazine fitted to it, aimed with the right, reloaded with R (the fullest magazine of the backpack takes
/// the place of the fitted one). A shot is a count (ShotSeq) the others read: SyntyShells flies the bullet, lights
/// the muzzle and throws the casing, SyntyInventory takes the round out of the magazine, RagdollPlay hits the ragdoll
/// under the crosshair, SyntyGunModel draws the weapon. The rifle fires while the button is held, the pistol once a
/// press.
///
/// How it feels is here too. The weapon hangs on springs from its hold point: a shot throws it back and up and it
/// comes home in a fifth of a second; it lags behind the look, leans into a strafe, swings in a figure of eight with
/// the steps, drops into a carry while running, dips on a landing, breathes at rest, and goes through a reload in
/// three movements (tilt, down for the magazine, home with a rack of the slide). The view takes part of every shot
/// (Punch, a spring: up and back, a little roll, a breath of field of view) and keeps a little of the climb.
/// </summary>
[Title( "Synty gun" ), Category( "Synty" ), Icon( "gps_fixed" ), Order( 23 )]
public sealed class SyntyGun : GpuComponent
{
	public const int Pistol = 4, Rifle = 5;

	[Property] public float RifleInterval { get; set; } = 0.095f;
	[Property] public float PistolInterval { get; set; } = 0.13f;
	[Property] public float RifleSpeed { get; set; } = 880f;
	[Property] public float PistolSpeed { get; set; } = 360f;
	[Property] public float RifleReload { get; set; } = 2.33f;
	[Property] public float PistolReload { get; set; } = 2f;
	/// <summary>Degrees of spread from the hip and aimed, rifle then pistol.</summary>
	[Property] public Vector4 Spread { get; set; } = new Vector4( 1.3f, 0.12f, 1.8f, 0.3f );
	/// <summary>Degrees of field of view taken off while aiming.</summary>
	[Property] public float AimZoom { get; set; } = 18f;
	/// <summary>Where the weapon is held from the eye (right, up, forward; metres): from the hip, then aimed.</summary>
	[Property] public Vector3 RifleHip { get; set; } = new Vector3( 0.2f, -0.24f, 0.5f );
	[Property] public Vector3 RifleAimed { get; set; } = new Vector3( 0f, -0.19f, 0.25f );
	[Property] public Vector3 PistolHip { get; set; } = new Vector3( 0.16f, -0.16f, 0.48f );
	[Property] public Vector3 PistolAimed { get; set; } = new Vector3( 0f, -0.095f, 0.5f );
	/// <summary>The muzzle ahead of the hold point (metres), rifle then pistol.</summary>
	[Property] public Vector2 Barrel { get; set; } = new Vector2( 0.72f, 0.21f );

	/// <summary>A shot on the weapon, rifle then pistol: thrown back (m/s), muzzle up (degrees a second), and how far
	/// to a side and round its barrel at random.</summary>
	[Property] public Vector2 KickBack { get; set; } = new Vector2( 1.0f, 1.5f );
	[Property] public Vector2 KickUp { get; set; } = new Vector2( 70f, 210f );
	[Property] public Vector2 KickTwist { get; set; } = new Vector2( 45f, 80f );
	/// <summary>The springs that bring the weapon home: stiffness and damping.</summary>
	[Property] public Vector2 KickSpring { get; set; } = new Vector2( 240f, 22f );
	/// <summary>A shot on the view, rifle then pistol: thrown up (degrees a second, a spring brings it back), and the
	/// degrees of climb that stay.</summary>
	[Property] public Vector2 PunchUp { get; set; } = new Vector2( 17f, 30f );
	[Property] public Vector2 Climb { get; set; } = new Vector2( 0.16f, 0.3f );
	[Property] public Vector2 PunchSpring { get; set; } = new Vector2( 130f, 15f );
	/// <summary>A shot by gamejam_3's recoil, rifle then pistol: degrees the view climbs and strays, inches the rig is
	/// thrown back and degrees its muzzle tips, degrees the camera is bumped.</summary>
	[Property] public Vector2 Recoil { get; set; } = new Vector2( 0.75f, 2.3f );
	[Property] public Vector2 RecoilAside { get; set; } = new Vector2( 0.3f, 0.24f );
	[Property] public Vector2 RigKick { get; set; } = new Vector2( 1.3f, 2.6f );
	[Property] public Vector2 RigTip { get; set; } = new Vector2( 2.6f, 7.5f );
	[Property] public Vector2 ViewBump { get; set; } = new Vector2( 0.3f, 0.7f );
	/// <summary>The steps' swing (metres, side then up) at a walk; running makes it larger.</summary>
	[Property] public Vector2 Swing { get; set; } = new Vector2( 0.011f, 0.007f );
	/// <summary>How much the weapon lags behind the look (degrees for a pixel of mouse a tick).</summary>
	[Property] public float Lag { get; set; } = 0.07f;

	[Property] public int RifleSound { get; set; } = 14;
	[Property] public int PistolSound { get; set; } = 15;
	[Property] public int ReloadSound { get; set; } = 16;
	[Property] public int EmptySound { get; set; } = 17;
	[Property] public int Voice { get; set; } = 20;

	/// <summary>The kind of the weapon in use (SyntyInventory's kinds), -1 with empty hands or while riding.</summary>
	[State] public int Weapon = -1;
	/// <summary>The weapon in the hands is out (1) or put away (0, how the walker starts): the 1 key draws and holsters it.</summary>
	[Local] public int Drawn;
	[State] public int ShotSeq;
	/// <summary>The shots that were heard: every one but a suppressed pistol's. Who takes fright at gunfire counts these.</summary>
	[State] public int LoudSeq;
	[State] public int ReloadSeq;
	[State] public int FireAt = -1000;
	[State] public int ReloadFrom;
	[State] public int ReloadUntil;
	[State] public int TriggerWas;
	[State] public float Aim;
	/// <summary>The heat of the fire: 1 a shot ago, gone in a third of a second (the spread and the crosshair open with it).</summary>
	[State] public float Kick;
	[State] public Vector3 MuzzleAt;
	[State] public Vector3 GunDir;
	[State] public float BulletSpeed;
	/// <summary>The casing of the last shot: where it leaves the weapon and how fast (SyntyShells throws it).</summary>
	[State] public Vector3 EjectAt;
	[State] public Vector3 EjectVel;

	/// <summary>What SyntyGunModel draws: the hold point from the eye, the weapon's turn about it (degrees), whether
	/// the magazine is out of the weapon.</summary>
	[State] public Vector3 ViewOffset;
	[State] public float ViewPitch;
	[State] public float ViewYaw;
	[State] public float ViewRoll;
	[State] public int MagOut;
	/// <summary>What SyntyViewModel adds to a rig that has its own poses: the motion without the hold point, the aim,
	/// the reload and the raise (its clips do those) and the kick (Thrown, Turned: a rig takes the share its Kick says).</summary>
	[State] public Vector3 Loose;
	[State] public Vector3 LooseTurn;
	/// <summary>What FlatWalker adds to its camera: pitch and yaw (radians), roll (radians), field of view (degrees),
	/// and the eye's bob (metres).</summary>
	[State] public Vector2 Punch;
	[State] public float PunchRoll;
	[State] public float PunchFov;
	[State] public float HeadBob;

	[State] public Vector3 Thrown;
	[State] public Vector3 ThrownVel;
	[State] public Vector3 Turned;
	[State] public Vector3 TurnedVel;
	[State] public Vector2 PunchVel;
	[State] public Vector2 Lagging;
	[State] public float Stride;
	[State] public float Pace;
	[State] public float Carry;
	[State] public float Dip;
	[State] public float DipVel;
	[State] public float Raised;
	[State] public float Lean;
	[State] public int WasGrounded = 1;
	[State] public float FallSpeed;
	[State] public float ReloadWas;

	/// <summary>The rig's motion and the view's, as gamejam_3's first person has them (its Player.View, in its own
	/// units: inches, x ahead, y left, z up; degrees, pitch down, yaw left). SwingBy: the look's swing. BobAt, StepAt:
	/// the stride. RigAt, RigTurn: the smoothed pose. Shove, Twist: the kick springs (a shot, a footfall, a landing,
	/// setting off and stopping). CamKick, CamDip, CamRoll, FovWide: what the camera takes. Owed: recoil's climb not
	/// yet in the view; Climbed: what of it the hand has not pulled back.</summary>
	[State] public Vector3 SwingBy;
	[State] public float BobAt;
	[State] public float StepAt;
	[State] public int StepWas;
	[State] public int Looked;
	[State] public float LookYaw;
	[State] public float LookPitch;
	[State] public Vector3 MovedBy;
	[State] public Vector3 RigAt;
	[State] public Vector3 RigTurn;
	[State] public Vector3 Shove;
	[State] public Vector3 ShoveVel;
	[State] public Vector3 Twist;
	[State] public Vector3 TwistVel;
	[State] public Vector3 CamKick;
	[State] public float CamDip;
	[State] public float CamDipVel;
	[State] public float CamRoll;
	[State] public float FovWide;
	[State] public Vector2 Owed;
	[State] public Vector2 Climbed;

	public bool Reloading => ReloadUntil != 0;
	/// <summary>How far a reload is, 0..1.</summary>
	public float ReloadAmount => ReloadUntil == 0 ? 0f : Math.Clamp( (float)((int)Time.Tick - ReloadFrom) / MathF.Max( (float)(ReloadUntil - ReloadFrom), 1f ), 0f, 1f );

	static float Ramp( float a, float b, float x ) => smoothstep( a, b, x );

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		var pack = Scene.First<SyntyInventory>();
		var walker = Scene.First<FlatWalker>();
		var fx = Scene.First<SyntyEffects>();
		bool carried = pack.IsValid() && walker.IsValid() && walker.Mounted == 0 && pack.Held >= 0;
		if ( carried && !pack.Open && !(fx.IsValid() && fx.Open) && sgKeyPressed( 49 ) > 0.5f ) Drawn = 1 - Drawn;
		bool hands = carried && Drawn != 0;
		bool free = hands && !pack.Open && !(fx.IsValid() && fx.Open);
		int held = hands ? pack.Held : -1;
		if ( held != Weapon ) { Raised = 0f; ReloadUntil = 0; }
		Weapon = held;
		bool rifle = Weapon == Rifle;
		bool trigger = free && sgKeyDown( Keys.MouseLeft );
		bool aiming = free && ReloadUntil == 0 && sgKeyDown( Keys.MouseRight );
		Aim = mix( Aim, aiming ? 1f : 0f, 1f - MathF.Exp( -17f * dt ) );
		Kick *= MathF.Exp( -9f * dt );
		Raised = MathF.Min( Raised + 3.6f * dt, 1f );
		float steady = 1f - 0.8f * Aim;

		// the springs: the weapon's throw and turn, the view's punch, the dip of a landing
		ThrownVel += (Thrown * -KickSpring.x - ThrownVel * KickSpring.y) * dt;
		Thrown += ThrownVel * dt;
		TurnedVel += (Turned * -KickSpring.x - TurnedVel * KickSpring.y) * dt;
		Turned += TurnedVel * dt;
		DipVel += (Dip * -150f - DipVel * 15f) * dt;
		Dip += DipVel * dt;

		// the walker under it: the steps, a run, a strafe, a jump and its landing
		float speed = 0f, aside = 0f, fell = 0f;
		bool grounded = true;
		if ( walker.IsValid() )
		{
			var flat = new Vector3( walker.Velocity.x, 0f, walker.Velocity.z );
			speed = flat.Length;
			grounded = walker.Grounded != 0;
			var heading = new Vector3( MathF.Sin( walker.Yaw ), 0f, MathF.Cos( walker.Yaw ) );
			aside = dot( flat, new Vector3( -heading.z, 0f, heading.x ) );
			if ( grounded && WasGrounded == 0 ) { DipVel -= MathF.Min( FallSpeed, 9f ) * 0.075f; fell = FallSpeed; }
			if ( !grounded && WasGrounded != 0 && walker.Velocity.y > 1f ) DipVel += 0.22f;
			FallSpeed = grounded ? 0f : MathF.Max( -walker.Velocity.y, 0f );
			WasGrounded = grounded ? 1 : 0;
			float walk = MathF.Max( walker.WalkSpeed, 0.1f );
			Pace = mix( Pace, grounded ? Math.Clamp( speed / walk, 0f, 2f ) : 0f, 1f - MathF.Exp( -9f * dt ) );
			if ( grounded ) Stride += speed * dt * 3.0f;
			bool running = hands && grounded && speed > walk * 1.35f && !trigger && !aiming && ReloadUntil == 0 && tick - FireAt > 18;
			Carry = mix( Carry, running ? 1f : 0f, 1f - MathF.Exp( -(running ? 7f : 13f) * dt ) );
		}
		Lean = mix( Lean, Math.Clamp( aside, -8f, 8f ), 1f - MathF.Exp( -8f * dt ) );
		var look = new Vector2( Math.Clamp( iMouseDelta.x, -45f, 45f ), Math.Clamp( iMouseDelta.y, -45f, 45f ) );
		Lagging = mix( Lagging, free ? look : new Vector2( 0f, 0f ), 1f - MathF.Exp( -11f * dt ) );

		// a reload in three movements: tilted, down for the magazine, home with the slide racked
		float r = ReloadAmount;
		float tilted = Ramp( 0f, 0.2f, r ) * (1f - Ramp( 0.74f, 1f, r ));
		float down = Ramp( 0.18f, 0.34f, r ) * (1f - Ramp( 0.56f, 0.72f, r ));
		MagOut = ReloadUntil != 0 && r > 0.3f && r < 0.62f ? 1 : 0;
		if ( ReloadUntil != 0 )
		{
			if ( ReloadWas < 0.3f && r >= 0.3f ) { ThrownVel += new Vector3( 0f, 0.35f, 0f ); TurnedVel += new Vector3( -40f, 0f, 30f ); }
			if ( ReloadWas < 0.62f && r >= 0.62f ) { ThrownVel += new Vector3( 0f, 0.55f, 0f ); TurnedVel += new Vector3( 50f, 0f, -45f ); }
			if ( ReloadWas < 0.86f && r >= 0.86f ) { ThrownVel += new Vector3( 0f, 0f, -0.7f ); TurnedVel += new Vector3( 35f, 10f, 0f ); }
		}
		ReloadWas = r;

		// the pose: the hold point and the weapon's turn about it
		float swing = Pace * (1f + 0.9f * Carry) * steady;
		float rise = 1f - Raised;
		rise *= rise;
		float breath = Time.Now * 1.25f;
		var hold = mix( rifle ? RifleHip : PistolHip, rifle ? RifleAimed : PistolAimed, Aim );
		hold += new Vector3( MathF.Cos( Stride ) * Swing.x, MathF.Sin( Stride * 2f ) * Swing.y, 0f ) * swing;
		hold += new Vector3( MathF.Sin( breath * 0.7f ) * 0.0012f, MathF.Sin( breath ) * 0.0016f, 0f ) * steady;
		hold += new Vector3( -Lagging.x * 0.00028f - Lean * 0.0022f, Lagging.y * 0.00022f + Dip, 0f ) * steady;
		hold += new Vector3( -0.05f, -0.07f, -0.03f ) * Carry;
		hold += new Vector3( 0.02f, -0.05f, -0.02f ) * tilted + new Vector3( 0f, -0.13f, 0f ) * down;
		hold += new Vector3( 0f, -0.3f, -0.05f ) * rise;
		hold += Thrown;
		ViewOffset = hold;
		ViewPitch = Turned.x + MathF.Sin( Stride * 2f ) * 0.5f * swing + MathF.Sin( breath * 0.9f ) * 0.2f * steady - Lagging.y * Lag * 0.8f * steady
			- 13f * Carry + 16f * tilted - 10f * down - 40f * rise - Dip * 60f;
		ViewYaw = Turned.y - Lagging.x * Lag * steady + 30f * Carry + 6f * tilted;
		ViewRoll = Turned.z + MathF.Cos( Stride ) * 1.3f * swing - Lagging.x * Lag * 0.9f * steady - Lean * 0.8f * steady + 12f * Carry + 26f * tilted + 8f * down;
		var loose = new Vector3( MathF.Cos( Stride ) * Swing.x, MathF.Sin( Stride * 2f ) * Swing.y, 0f ) * swing;
		loose += new Vector3( MathF.Sin( breath * 0.7f ) * 0.0012f, MathF.Sin( breath ) * 0.0016f, 0f ) * steady;
		loose += new Vector3( -Lagging.x * 0.00028f - Lean * 0.0022f, Lagging.y * 0.00022f + Dip, 0f ) * steady;
		loose += new Vector3( -0.015f, -0.025f, -0.02f ) * Carry;
		Loose = loose;
		LooseTurn = new Vector3(
			MathF.Sin( Stride * 2f ) * 0.5f * swing + MathF.Sin( breath * 0.9f ) * 0.2f * steady - Lagging.y * Lag * 0.8f * steady - 5f * Carry - Dip * 60f,
			-Lagging.x * Lag * steady + 9f * Carry,
			MathF.Cos( Stride ) * 1.3f * swing - Lagging.x * Lag * 0.9f * steady - Lean * 0.8f * steady + 6f * Carry );
		HeadBob = 0f;

		// The rig and the view (gamejam_3's Player.View). The look swings the weapon and it comes back; the stride is a
		// figure of eight, its footfalls a small kick; standing, it breathes; setting off and stopping tug it; a strafe
		// leans it. All of it is less at the sights. A run is the same stride longer and quicker, nothing put on.
		{
			const float inch = 0.0254f;
			float yawNow = walker.IsValid() ? degrees( walker.Yaw ) : 0f, pitchNow = walker.IsValid() ? -degrees( walker.Pitch ) : 0f;
			if ( Looked == 0 ) { Looked = 1; LookYaw = yawNow; LookPitch = pitchNow; }
			float yawBy = yawNow - LookYaw, pitchBy = pitchNow - LookPitch;
			yawBy -= 360f * floor( (yawBy + 180f) / 360f );
			LookYaw = yawNow; LookPitch = pitchNow;
			SwingBy -= SwingBy * 5f * dt;
			SwingBy += new Vector3( 0f, Math.Clamp( yawBy, -45f, 45f ), Math.Clamp( pitchBy, -45f, 45f ) ) * 0.05f;
			if ( SwingBy.Length > 10f ) SwingBy = SwingBy.Normal * 10f;

			float inches = speed / inch;
			float going = grounded && inches > 10f ? inches : 0f;
			float stride = Math.Clamp( going / 240f, 0f, 1f );
			float advance = dt * (3.2f + going * 0.009f);
			BobAt += advance; StepAt += advance;
			if ( BobAt > 6.2831853f ) BobAt -= 6.2831853f;
			int step = (int)floor( (StepAt - 0.7853982f) / 1.5707963f );
			if ( step != StepWas )
			{
				if ( step > StepWas && stride > 0.2f && walker.IsValid() )
				{
					float foot = (step & 1) == 0 ? 1f : -1f;
					bool runs = speed > (walker.WalkSpeed + walker.RunSpeed) * 0.5f;
					float strength = stride * (runs ? 1f : 0.3f);
					CamDipVel += strength * (runs ? 13.5f : 9f);
					ShoveVel += new Vector3( 0f, foot * 1.1f, -2f ) * strength;
					TwistVel += new Vector3( 5f, 0f, foot * 8f ) * strength;
				}
				StepWas = step;
			}
			if ( StepAt > 6283.1853f ) { StepAt -= 6283.1853f; StepWas -= 4000; }
			var offset = SwingBy + new Vector3( 0f, MathF.Sin( BobAt ) * 0.72f * stride, -MathF.Abs( MathF.Sin( BobAt * 2f ) ) * 0.46f * stride );
			float breathing = (1f - Math.Clamp( inches / 80f, 0f, 1f )) * mix( 1f, 0.3f, Aim );
			float breathAt = Time.Now * 1.3f;
			offset += new Vector3( 0f, MathF.Sin( breathAt * 0.7f ) * 0.05f, MathF.Sin( breathAt ) * 0.06f ) * breathing;
			float sway = mix( 1f, 0.22f, Aim );

			var going3 = walker.IsValid() ? new Vector3( walker.Velocity.x, 0f, walker.Velocity.z ) / inch : new Vector3( 0f, 0f, 0f );
			var ahead = walker.IsValid() ? new Vector3( MathF.Sin( walker.Yaw ), 0f, MathF.Cos( walker.Yaw ) ) : new Vector3( 0f, 0f, 1f );
			var leftward = new Vector3( ahead.z, 0f, -ahead.x );
			var quicker = (going3 - MovedBy) / MathF.Max( dt, 0.001f );
			MovedBy = going3;
			ShoveVel += new Vector3( -Math.Clamp( dot( quicker, ahead ), -900f, 900f ), -Math.Clamp( dot( quicker, leftward ), -900f, 900f ), 0f ) * 0.0022f * sway;
			RigAt = mix( RigAt, offset * sway, MathF.Min( 20f * dt, 1f ) );
			float lateral = Math.Clamp( dot( going3, leftward ) / 240f, -1f, 1f );
			var turnTo = (new Vector3( -SwingBy.z, -SwingBy.y, lateral * 1.2f ) * 0.3f + new Vector3( 0f, 0f, lateral * 1.2f * 0.7f )) * sway;
			RigTurn = mix( RigTurn, turnTo, MathF.Min( 20f * dt, 1f ) );

			if ( fell > 1.4f )
			{
				float hard = Math.Clamp( fell / 17.8f, 0f, 1f );
				CamDipVel += hard * 230f;
				ShoveVel += new Vector3( 0f, 0f, -hard * 14f );
				TwistVel += new Vector3( hard * 60f, 0f, MathF.Sin( (float)tick * 12.9898f ) * hard * 20f );
			}
			// the springs, in small steps (they are stiff at the sights)
			float stiff = (rifle ? 340f : 300f) * mix( 1f, 3.2f, Aim ), damp = (rifle ? 24f : 20f) * mix( 1f, 1.8f, Aim );
			for ( int part = 0; part < 4; part++ )
			{
				float h = dt * 0.25f;
				ShoveVel += (Shove * -stiff - ShoveVel * damp) * h;
				Shove += ShoveVel * h;
				TwistVel += (Twist * -stiff - TwistVel * damp) * h;
				Twist += TwistVel * h;
			}
			CamKick *= MathF.Exp( -(rifle ? 20f : 24f) * dt );
			CamDipVel += (CamDip * -90f - CamDipVel * 13f) * dt;
			CamDip += CamDipVel * dt;
			CamRoll = mix( CamRoll, lateral * 0.5f, MathF.Min( 8f * dt, 1f ) );
			FovWide = mix( FovWide, 6f * Math.Clamp( (inches - 150f) / 170f, 0f, 1f ), MathF.Min( 6f * dt, 1f ) );

			// recoil's climb comes into the view over a few ticks; what the hand does not pull back goes back by itself
			if ( walker.IsValid() && hands )
			{
				var pulled = new Vector2( degrees( iMouseDelta.y * 0.0022f ), degrees( -iMouseDelta.x * 0.0022f ) );
				if ( Climbed.x > 0f && pulled.x < 0f ) Climbed.x = MathF.Max( Climbed.x + pulled.x, 0f );
				if ( Climbed.y > 0f && pulled.y < 0f ) Climbed.y = MathF.Max( Climbed.y + pulled.y, 0f );
				else if ( Climbed.y < 0f && pulled.y > 0f ) Climbed.y = MathF.Min( Climbed.y + pulled.y, 0f );
				float owed = MathF.Abs( Owed.x ) + MathF.Abs( Owed.y );
				if ( owed > 0.001f )
				{
					var comes = owed < 0.02f ? Owed : Owed * (1f - MathF.Exp( -32f * dt ));
					walker.Recoil( radians( comes.x ), radians( comes.y ) );
					Owed -= comes;
					Climbed = new Vector2( Math.Clamp( Climbed.x + comes.x, -25f, 25f ), Math.Clamp( Climbed.y + comes.y, -25f, 25f ) );
				}
				if ( MathF.Abs( Climbed.x ) + MathF.Abs( Climbed.y ) > 0.001f && (float)(tick - FireAt) * dt > 0.07f )
				{
					float part = 1f - MathF.Exp( -12f * dt ), least = 1.5f * dt;
					float backX = Climbed.x * part + sign( Climbed.x ) * least, backY = Climbed.y * part + sign( Climbed.y ) * least;
					if ( MathF.Abs( backX ) > MathF.Abs( Climbed.x ) ) backX = Climbed.x;
					if ( MathF.Abs( backY ) > MathF.Abs( Climbed.y ) ) backY = Climbed.y;
					walker.Recoil( radians( -backX ), radians( -backY ) );
					Climbed -= new Vector2( backX, backY );
				}
			}
			else { Owed = new Vector2( 0f, 0f ); Climbed = new Vector2( 0f, 0f ); }

			float rig = 0.5f * mix( 1f, 0.35f, Aim );
			var at = (RigAt + Shove) * rig * inch;
			var turned = (RigTurn + Twist) * rig;
			Loose = new Vector3( -at.y, at.z, at.x );
			LooseTurn = new Vector3( -turned.x, turned.y, turned.z );
			Punch = new Vector2( radians( -CamKick.x - CamDip ), radians( CamKick.y ) );
			PunchRoll = radians( CamKick.z + CamRoll );
			PunchFov = FovWide;
		}

		if ( !free ) { TriggerWas = 1; if ( !hands ) ReloadUntil = 0; return; }
		int left = pack.Rounds - (ShotSeq - pack.Spent);
		var rot = Camera.Main.WorldRotation;
		var eye = Isl.FromSbox( Camera.Main.WorldPosition );
		if ( ReloadUntil != 0 )
		{
			if ( tick >= ReloadUntil ) { ReloadUntil = 0; ReloadSeq++; }
			TriggerWas = trigger ? 1 : 0;
			return;
		}
		if ( sgKeyPressed( Keys.R ) > 0.5f && pack.Spare > left && ReloadSeq == pack.Reloaded )
		{
			ReloadFrom = tick;
			ReloadUntil = tick + (int)((rifle ? RifleReload : PistolReload) / dt);
			ReloadWas = 0f;
			Sound.PlayVoice( Voice + 1, ReloadSound, Isl.ToSbox( eye ), 0.8f, rifle ? 1f : 1.25f, 1200f );
			return;
		}
		bool pull = trigger && (rifle || TriggerWas == 0);
		bool fresh = trigger && TriggerWas == 0;
		TriggerWas = trigger ? 1 : 0;
		if ( !pull || (float)(tick - FireAt) * dt < (rifle ? RifleInterval : PistolInterval) ) return;
		if ( left <= 0 )
		{
			if ( fresh ) { Sound.PlayVoice( Voice + 1, EmptySound, Isl.ToSbox( eye ), 0.7f, 1f, 600f ); TurnedVel += new Vector3( -12f, 0f, 0f ); TwistVel += new Vector3( 24f, 0f, 0f ); }
			return;
		}
		FireAt = tick;
		ShotSeq++;
		var fwd = Isl.DirFromSbox( rot.Forward ).Normal;
		var right = Isl.DirFromSbox( rot.Right ).Normal;
		var up = Isl.DirFromSbox( rot.Up ).Normal;
		var wide = Random.InSphere( (uint)(tick * 31 + ShotSeq * 7) );
		var muzzle = eye + right * hold.x + up * (hold.y + 0.045f) + fwd * (hold.z + (rifle ? Barrel.x : Barrel.y));
		float cone = radians( mix( rifle ? Spread.x : Spread.z, rifle ? Spread.y : Spread.w, Aim ) ) * (1f + 0.9f * Kick);
		var aim = (eye + fwd * 80f - muzzle).Normal;
		MuzzleAt = muzzle;
		GunDir = (aim + (right * wide.x + up * wide.y) * tan( cone )).Normal;
		BulletSpeed = rifle ? RifleSpeed : PistolSpeed;
		EjectAt = eye + right * (hold.x + 0.03f) + up * (hold.y + 0.06f) + fwd * (hold.z + (rifle ? 0.12f : 0.04f));
		EjectVel = right * (2.2f + 0.8f * wide.z) + up * (1.6f + 0.6f * wide.x) - fwd * (0.4f + 0.5f * wide.y) + walker.Velocity;

		// the shot on the weapon and on the view; aimed, the shoulder takes more of it
		float soft = 1f - 0.4f * Aim;
		float side = MathF.Sin( (float)ShotSeq * 1.9f ) * 0.6f + wide.x * 0.6f;
		ThrownVel += new Vector3( wide.y * 0.12f, 0.16f + 0.1f * wide.z, -(rifle ? KickBack.x : KickBack.y) ) * soft;
		TurnedVel += new Vector3( rifle ? KickUp.x : KickUp.y, (rifle ? KickTwist.x : KickTwist.y) * side, (rifle ? KickTwist.x : KickTwist.y) * wide.z ) * soft;
		Kick = MathF.Min( Kick + 1f, 1.8f );
		// the shot, by gamejam_3's recoil (its revolver's numbers for the pistol): the climb owed to the view, the kick on
		// the rig's springs, a bump on the camera; less of each at the sights
		{
			float climbs = rifle ? Recoil.x : Recoil.y, strays = rifle ? RecoilAside.x : RecoilAside.y;
			float back = rifle ? RigKick.x : RigKick.y, tips = rifle ? RigTip.x : RigTip.y, bump = rifle ? ViewBump.x : ViewBump.y;
			float sighted = mix( 1f, 0.85f, Aim ), seen = mix( 1f, 0.6f, Aim );
			float u = wide.x * 0.5f + 0.5f, v = wide.y * 0.5f + 0.5f, w = wide.z * 0.5f + 0.5f;
			Owed += new Vector2( climbs * sighted, strays * sighted * side );
			var thrown = new Vector3( -back * (0.85f + 0.3f * u), back * (0.24f * v - 0.12f), back * (0.02f + 0.08f * w) ) * seen;
			Shove += thrown; ShoveVel += thrown * 6f;
			var tipped = new Vector3( -tips * (0.85f + 0.3f * v), wide.z, 1.5f * wide.x ) * seen;
			Twist += tipped; TwistVel += tipped * 6f;
			CamKick += new Vector3( -bump * (0.85f + 0.3f * w), bump * 0.3f * wide.y, 0f ) * sighted;
		}
		var muffled = Scene.First<SyntyInventory>();
		bool quiet = !rifle && muffled.IsValid() && muffled.Silenced;
		if ( !quiet ) LoudSeq++;
		Sound.PlayVoice( Voice, quiet ? SyntySounds.Silenced : rifle ? RifleSound : PistolSound, Isl.ToSbox( muzzle ), quiet ? 0.7f : 1f, 0.96f + 0.08f * Random.Float( (uint)(tick * 13) ), quiet ? 900f : 6000f );
	}
}
