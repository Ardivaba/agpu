// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nm.rs: the Agent, its messages and behave(); nmrs.rs: the
// Character's random numbers and support state), a reconstruction of GTA IV's Euphoria, ported to the GPU.
// The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>
/// The ragdoll brain: Delirium's nm::Agent on the GPU, one thread per ragdoll, once per tick before the solver
/// (Order -100). Partial class across the reference's modules: RagdollCharacter.gs (nmrs: joints, effectors, the
/// drive), RagdollBody.gs (nmdbm's Body: frames, the snapshot, gravity opposition), RagdollBalance.gs (nmdbm's Dbm),
/// RagdollBodyBalance.gs (nmbb), RagdollKv.gs (the reconstructed kv!(N) constants). Each think: read the solver's
/// parts, read every joint's actual angles, drain the messages, behave (the balancer, bodyBalance, the behaviours),
/// then the external torques (foot yaw, oppose gravity, stabilise) and the drive (Character::rigid) the solver reads
/// every substep.
/// </summary>
[Title( "Ragdoll brain" ), Category( "Ragdoll" ), Icon( "psychology" ), Order( -100 )]
public sealed partial class RagdollBrain : GpuComponent
{
	public const int MaxRagdolls = 512;
	public const int Parts = 21;
	public const int Joints = 20;
	public const int QueueLength = 32;

	// ---- message ids (Send( ragdoll, message, param ); SendAt adds a point). Delirium's messages, then its extras.
	public const int MsgBodyBalance = 1, MsgConfigureBalance = 2, MsgConfigureBalanceReset = 3, MsgStayUpright = 4, MsgSetStiffness = 5;
	public const int MsgBodyRelax = 6, MsgShotRelax = 7, MsgShot = 8, MsgUpperBodyFlinch = 9, MsgFlinch = 9, MsgCatchFall = 10;
	public const int MsgHighFall = 11, MsgRollDownStairs = 12, MsgBraceForImpact = 13, MsgFallOverWall = 14, MsgGrab = 15;
	public const int MsgHeadLook = 16, MsgPointArm = 17, MsgLeanInDirection = 18, MsgLeanToPosition = 19, MsgLeanTowardsObject = 20;
	public const int MsgApplyImpulse = 21, MsgBodyFoetal = 22, MsgBodyRollUp = 23, MsgBodyWrithe = 24, MsgArmsWindmill = 25;
	public const int MsgPedalLegs = 26, MsgActivePose = 27, MsgIncomingTransforms = 28, MsgDefineAttachedObject = 29, MsgStopAllBehaviours = 30;
	public const int MsgElectrocute = 31, MsgHardConstraint = 32, MsgInjury = 33, MsgTeeter = 34, MsgStumble = 35, MsgStaggerFall = 36;
	public const int MsgSmartFall = 37, MsgBalancerCollisionsReaction = 38, MsgInjuredOnGround = 39, MsgLearnedCrawl = 40, MsgYanked = 41;
	public const int MsgDragged = 42, MsgDangle = 43, MsgCarried = 44, MsgBuoyancy = 45, MsgAnimPose = 46, MsgSpineTwist = 47, MsgWave = 48;
	public const int MsgBreathe = 49, MsgSoftKeyframe = 50, MsgSplitBody = 51, MsgShootDodge = 52, MsgArmHang = 53, MsgCrushReaction = 54;
	public const int MsgConfigureConstraints = 55, MsgConfigureBullets = 56;
	public const int MsgGetUp = 57, MsgWalk = 58, MsgSteer = 59, MsgStopBalance = 60, MsgStopLean = 61, MsgStopCatchFall = 62, MsgMuscleStiffness = 63;
	public const int MsgGetUpStop = 66;

	/// <summary>A newly spawned ragdoll starts bodyBalance with its defaults (Delirium's task_balance on start).</summary>
	[Property] public bool BalanceOnSpawn { get; set; } = true;
	[Local] public int Count;
	protected override void OnFixedUpdate()
	{
		var solver = Scene.First<Ragdoll>();
		Count = solver.IsValid() ? Math.Min( solver.Count, MaxRagdolls ) : 0;
		bool training = LnTI[0] != LpIdle;
		LnNoiseCount = training ? LnPairs : 0;
		LnUpdateCount = training ? LnMaxW : 0;
		LnJobCount = training ? MaxRagdolls : 0;
	}

	// ---- the drive (docs/ragdoll-port.md): the solver reads these every substep ------------------------------
	[Buffer( MaxRagdolls * Joints )] public Vector4[] DriveTarget;
	[Buffer( MaxRagdolls * Joints )] public Vector4[] DriveGain;
	[Buffer( MaxRagdolls * Joints * 3 )] public Vector4[] DriveSoft;
	[Buffer( MaxRagdolls * Parts )] public Vector4[] PartTorque;
	[Buffer( MaxRagdolls * Parts )] public Vector4[] PartForce;
	/// <summary>Impulses applied once at the part's centre on the next step (Ragdoll::impulse: stabilise's push).</summary>
	[Buffer( MaxRagdolls * Parts )] public Vector4[] PartImpulse;
	[Buffer( MaxRagdolls )] public Vector4[] DriveMisc;
	[Buffer( MaxRagdolls )] public int[] DriveOn;
	void AddPartTorque( int r, int k, Vector3 t ) { PartTorque[r * Parts + k] += new Vector4( t, 0f ); }
	void AddPartForce( int r, int k, Vector3 f ) { PartForce[r * Parts + k] += new Vector4( f, 0f ); }
	void AddPartImpulse( int r, int k, Vector3 j ) { PartImpulse[r * Parts + k] += new Vector4( j, 0f ); }

	// ---- feedback (Agent::feedback this think) and status ------------------------------------------------------------
	public const int FbBalanceLost = 1, FbBalanceSuccess = 2, FbBalanceEvent = 4, FbStepped = 8, FbCatchFall = 16;
	[Buffer( MaxRagdolls )] public int[] Feedback;
	/// <summary>x 1 balancing, y 1 fallen, z steps taken, w the balance event ratio (Agent::balancing / fallen / balance_steps).</summary>
	[Buffer( MaxRagdolls )] public Vector4[] Status;

	// ---- the message queue -------------------------------------------------------------------------------------------
	[Buffer( MaxRagdolls * QueueLength )] public int[] QueueMsg;
	[Buffer( MaxRagdolls * QueueLength )] public Vector4[] QueueParam;
	[Buffer( MaxRagdolls * QueueLength )] public Vector4[] QueuePos;
	[Buffer( MaxRagdolls )] public int[] QueueCount;

	/// <summary>Queue a message for a ragdoll (drained in order by the next think; 8 per tick per ragdoll).</summary>
	[Message]
	public void Send( int ragdoll, int message, Vector4 param )
	{
		if ( ragdoll < 0 || ragdoll >= MaxRagdolls ) return;
		int n = QueueCount[ragdoll];
		if ( n >= QueueLength ) return;
		QueueMsg[ragdoll * QueueLength + n] = message;
		QueueParam[ragdoll * QueueLength + n] = param;
		QueuePos[ragdoll * QueueLength + n] = new Vector4( 0f, 0f, 0f, 0f );
		QueueCount[ragdoll] = n + 1;
	}
	/// <summary>A message with a chart point (look targets, lean positions, hit points) and its parameters.</summary>
	[Message]
	public void SendAt( int ragdoll, int message, Vector3 point, Vector4 param )
	{
		if ( ragdoll < 0 || ragdoll >= MaxRagdolls ) return;
		int n = QueueCount[ragdoll];
		if ( n >= QueueLength ) return;
		QueueMsg[ragdoll * QueueLength + n] = message;
		QueueParam[ragdoll * QueueLength + n] = param;
		QueuePos[ragdoll * QueueLength + n] = new Vector4( point, 1f );
		QueueCount[ragdoll] = n + 1;
	}

	// ---- the Character's own state (nmrs::Character: rng, busy, stabilise, foot_yaw, support, up) --------------------
	[Buffer( MaxRagdolls * 2 )] public uint[] CharRng;
	[Buffer( MaxRagdolls * 2 )] public int[] CharSupportBuf;
	/// <summary>x busy left, y busy right, z stabilise on, w stabilise stiffness.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] CharFlags;
	/// <summary>x stabilise damping scale, y foot yaw left, z foot yaw right.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] CharYaw;
	[Buffer( MaxRagdolls )] public Vector4[] CharUpBuf;
	Vector3 CharUp( int r ) => CharUpBuf[r].xyz;
	void SetCharUp( int r, Vector3 u ) { CharUpBuf[r] = new Vector4( u, 0f ); }
	Vector2Int CharSupport( int r ) => new Vector2Int( CharSupportBuf[r * 2], CharSupportBuf[r * 2 + 1] );
	void SetCharSupport( int r, int a, int b ) { CharSupportBuf[r * 2] = a; CharSupportBuf[r * 2 + 1] = b; }
	bool CharBusy( int r, int side ) => (side == 0 ? CharFlags[r].x : CharFlags[r].y) > 0.5f;
	void SetCharStabilise( int r, bool on, float k, float d ) { var f = CharFlags[r]; f.z = on ? 1f : 0f; f.w = k; CharFlags[r] = f; var y = CharYaw[r]; y.x = d; CharYaw[r] = y; }
	Vector2 CharFootYaw( int r ) => CharYaw[r].yz;
	void SetCharFootYaw( int r, Vector2 v ) { var y = CharYaw[r]; y.y = v.x; y.z = v.y; CharYaw[r] = y; }

	/// <summary>Character::seed (the reference seeds 0: rng (1, 0)).</summary>
	void CharSeed( int r ) { CharRng[r * 2] = 1u; CharRng[r * 2 + 1] = 0u; }
	/// <summary>Character::random_bits: a multiply-with-carry step, n = rng0 * kv198 + rng1 in 64 bits.</summary>
	uint CharRandomBits( int r )
	{
		uint a = CharRng[r * 2], c = CharRng[r * 2 + 1];
		uint lo, hi;
		Mul64( a, Ku198, c, out lo, out hi );
		CharRng[r * 2] = lo; CharRng[r * 2 + 1] = hi;
		return lo;
	}
	/// <summary>Character::random: 23 random bits as a float in [0, 1).</summary>
	float CharRandom( int r ) => (float)(CharRandomBits( r ) & (uint)Ki196) / Kv531;
	/// <summary>a * b + c as 64 bits (lo, hi), from 16-bit halves.</summary>
	static void Mul64( uint a, uint b, uint c, out uint lo, out uint hi )
	{
		uint a0 = a & 0xFFFFu, a1 = a >> 16, b0 = b & 0xFFFFu, b1 = b >> 16;
		uint p00 = a0 * b0, p01 = a0 * b1, p10 = a1 * b0, p11 = a1 * b1;
		uint mid = (p00 >> 16) + (p01 & 0xFFFFu) + (p10 & 0xFFFFu);
		uint l = (p00 & 0xFFFFu) | (mid << 16);
		uint h = p11 + (p01 >> 16) + (p10 >> 16) + (mid >> 16);
		uint l2 = l + c;
		if ( l2 < l ) h += 1u;
		lo = l2; hi = h;
	}

	// ---- the Agent's state (nm::Agent) -------------------------------------------------------------------------------
	const int AgentSlots = 16;
	[Buffer( MaxRagdolls * AgentSlots )] public Vector4[] AgentState;
	Vector4 AS( int r, int k ) => AgentState[r * AgentSlots + k];
	void SetAS( int r, int k, Vector4 v ) { AgentState[r * AgentSlots + k] = v; }
	// slot 0: x inited, y fallen, z time, w lean_bias
	// slot 1: Agent::stiffness (k, d), z relax on, w relax amount
	// slot 2: ConfigureBalance (step_height, leg_stiffness, balance_abort_threshold, step_clamp_scale)
	// slot 3: x taper_knee_strength, y balance on, z dbm on, w bb on
	// slot 4: the balance's BodyBalance params (body_stiffness, damping, elbow, shoulder)
	// slot 5: x max_steps, y spine_stiffness, z spine_damping, w steps taken
	// slot 6: x stand_height, y still, z idle, w dbm lost this think
	// slot 7: x hip_yaw.0, y hip_yaw.1, z legs.0, w legs.1
	// slot 8: x strength, y most, z short, w lean mode (0 none, 1 dir, 2 pos)
	// slot 9: lean target / direction xyz, w lean amount
	// slot 10: x lean time left, y lean as_force
	// slot 11: catchFall request (legs, torso, arms stiffness), w 1 pending
	// slot 12: head look request xyz, w 1 on;  slot 13: its velocity xyz, w stiffness
	bool AgentInited( int r ) => AS( r, 0 ).x > 0.5f;
	bool Fallen( int r ) => AS( r, 0 ).y > 0.5f;
	void SetFallen( int r, bool f ) { var a = AS( r, 0 ); a.y = f ? 1f : 0f; SetAS( r, 0, a ); }
	bool BalanceOn( int r ) => AS( r, 3 ).y > 0.5f;
	bool DbmOn( int r ) => AS( r, 3 ).z > 0.5f;
	bool BbOn( int r ) => AS( r, 3 ).w > 0.5f;
	void SetBalanceFlags( int r, bool on, bool dbm, bool bb ) { var a = AS( r, 3 ); a.y = B( on ); a.z = B( dbm ); a.w = B( bb ); SetAS( r, 3, a ); }

	/// <summary>Agent::new and Character::new (Effector::new: desired zero, zero = the angles of the pose it spawns
	/// in), the reference's default stiffness, config and stance.</summary>
	void AgentNew( int r )
	{
		for ( int j = 0; j < Joints; j++ )
		{
			EffReset( r, j );
			SetDesired( r, j, new Vector3( 0f, 0f, 0f ) );
			EffZero[EI( r, j )] = new Vector4( Actual( r, j ), 0f );
			EffSoftOff( r, j );
		}
		CharSeed( r );
		GbNew( r );
		FallsNew( r );
		CharFlags[r] = new Vector4( 0f, 0f, 0f, 0f );
		CharYaw[r] = new Vector4( 0f, 0f, 0f, 0f );
		SetCharUp( r, WorldUp() );
		SetCharSupport( r, -2, -2 );
		SetAS( r, 0, new Vector4( 1f, 0f, 0f, -Kv206 ) );
		SetAS( r, 1, new Vector4( Kv31, 1f, 0f, 0f ) );
		SetAS( r, 2, new Vector4( Kv78, Kv21, Kv119, 1f ) );   // ConfigureBalance::default
		SetAS( r, 3, new Vector4( 1f, 0f, 0f, 0f ) );
		for ( int k = 4; k < AgentSlots; k++ ) SetAS( r, k, new Vector4( 0f, 0f, 0f, 0f ) );
		SetAS( r, 7, new Vector4( Kv271, Kv272, Kv269, Kv270 ) );   // CHAR_YAW, CHAR_LEGS
		SetAS( r, 8, new Vector4( 1f, 1f, 1f, 0f ) );
		Feedback[r] = 0;
	}

	/// <summary>The balancer's Config this think (nm::dbm_config, size = legs.1 / CHAR_LEGS.1).</summary>
	DbmConfig AgentDbmConfig( int r )
	{
		var cfg = AS( r, 2 ); var a3 = AS( r, 3 ); var a5 = AS( r, 5 ); var a7 = AS( r, 7 );
		return DbmConfigOf( cfg.x, cfg.y, cfg.z, cfg.w, a3.x > 0.5f, (int)MathF.Round( a5.x ), AS( r, 0 ).w, a7.x, a7.y, a7.z, a7.w, a7.w / Kv270 );
	}

	// ---- the Agent's messages ----------------------------------------------------------------------------------------
	/// <summary>Agent::set_stiffness (and set_stiffness_mask: "fb" also sets the body's stiffness).</summary>
	void AgentSetStiffness( int r, float k, float d, int mask )
	{
		if ( mask == MaskFb ) { var a = AS( r, 1 ); a.x = k; a.y = d; SetAS( r, 1, a ); }
		SetStiffnessMask( r, k, d, mask, -1f );
	}
	/// <summary>Agent::body_relax_full.</summary>
	void AgentBodyRelax( int r, float relaxation, float damping, bool hasDamping, int mask, bool holdPose )
	{
		float x = (Kv26 - relaxation) * Kv51;
		int bits = MaskJoints( mask );
		for ( int j = 0; j < Joints; j++ )
		{
			if ( ((bits >> j) & 1) == 0 ) continue;
			if ( holdPose ) SetDesired( r, j, Actual( r, j ) );
			EffSetRelaxation( r, j, x );
			if ( hasDamping ) EffSetDampingRelaxation( r, j, damping );
		}
		var a = AS( r, 1 ); a.z = 1f; a.w = relaxation / Kv26; SetAS( r, 1, a );
	}
	/// <summary>Agent::configure_balance.</summary>
	void AgentConfigureBalance( int r, float stepHeight, float legStiffness, float abort, float stepClamp, bool taper )
	{
		if ( BalanceOn( r ) && DbmOn( r ) ) { var p = LoadParams( r ); p.taper = taper; StoreParams( r, p ); }
		SetAS( r, 2, new Vector4( stepHeight, legStiffness, abort, stepClamp ) );
		var a = AS( r, 3 ); a.x = B( taper ); SetAS( r, 3, a );
	}
	/// <summary>Agent::body_balance_with: update a running balance's params, or start bodyBalance and the balancer.</summary>
	void AgentBodyBalance( int r, BbParams p )
	{
		bool on = BalanceOn( r ) && (DbmOn( r ) || !BbOn( r ));
		SetAS( r, 4, new Vector4( p.body_stiffness, p.damping, p.elbow, p.shoulder ) );
		var a5 = AS( r, 5 ); a5.x = (float)p.max_steps; a5.y = p.head_look_always_timeout; a5.z = p.body_turn_timeout; SetAS( r, 5, a5 );
		if ( on )
		{
			if ( BbOn( r ) ) StoreBbParams( r, p );
			return;
		}
		BbActivate( r, p );
		if ( p.use_head_look ) { SetAS( r, 12, new Vector4( p.head_look_pos, 1f ) ); SetAS( r, 13, new Vector4( 0f, 0f, 0f, Kv117 ) ); }
		var cfg = AS( r, 2 ); cfg.y = Kv21; SetAS( r, 2, cfg );
		bool held = DbmNew( r, AgentDbmConfig( r ) );
		DbmActivate( r );
		var a0 = AS( r, 0 ); a0.w = -Kv206; SetAS( r, 0, a0 );
		SetBalanceFlags( r, true, true, true );
		a5 = AS( r, 5 ); a5.w = 0f; SetAS( r, 5, a5 );
		SetAS( r, 6, new Vector4( MathF.Max( LoadParams( r ).pelvis_height, Kv74 ), 0f, 0f, 0f ) );
		if ( !held ) { }   // the reference keeps the balance; the next tick's holding() decides
	}
	/// <summary>Agent::body_balance_stop.</summary>
	void AgentBodyBalanceStop( int r )
	{
		if ( !(BalanceOn( r ) && BbOn( r )) ) return;
		SetCharStabilise( r, false, 0f, 0f );
		SetBalanceFlags( r, false, false, false );
		SetAS( r, 11, new Vector4( 0f, 0f, 0f, 0f ) );
		SetAS( r, 12, new Vector4( 0f, 0f, 0f, 0f ) );
	}
	/// <summary>Agent::stop_all_behaviours: everything off, effectors reset holding the current pose, body stiffness
	/// kv64 with damping 0.5.</summary>
	void AgentStopAll( int r )
	{
		if ( BbOn( r ) ) SetCharStabilise( r, false, 0f, 0f );
		SetBalanceFlags( r, false, false, false );
		for ( int k = 9; k < 14; k++ ) SetAS( r, k, new Vector4( 0f, 0f, 0f, 0f ) );
		var a8 = AS( r, 8 ); a8.w = 0f; SetAS( r, 8, a8 );
		var a1 = AS( r, 1 ); a1.z = 0f; SetAS( r, 1, a1 );
		for ( int j = 0; j < Joints; j++ ) { var now = Actual( r, j ); EffReset( r, j ); SetDesired( r, j, now ); }
		AgentSetStiffness( r, Kv64, 0.5f, MaskFb );
	}
	/// <summary>Agent::catch_fall: the request the catchFall behaviour picks up; the balance stops.</summary>
	void AgentCatchFall( int r, float legs, float torso, float arms )
	{
		SetAS( r, 11, new Vector4( legs, torso, arms, 1f ) );
		SetBalanceFlags( r, false, false, false );
		Feedback[r] |= FbCatchFall;
	}

	/// <summary>One queued message (nm::msg's dispatch of Delirium's message set), the first half: the extension blocks, the
	/// health and get-up messages, the extras / tasks / animation input. Returns true when the message is consumed.</summary>
	bool ApplyMessageA( int r, int msg, Vector4 p, Vector4 at )
	{
		if ( XApplyExt( r, msg, p ) ) return true;      // the extension blocks (MsgExt0..9) for the message that follows
		if ( HpDrops( r, msg ) ) return true;           // a dead agent takes only stopAll, relax, taskStop, impulses (RagdollBHealth.gs)
		if ( HpApplyMessage( r, msg, p, at ) ) return true;   // damage, revive
		GuMessage( r, msg, p );                         // getUp / getUpStop, and a behaviour that takes over ends a get-up (RagdollXRise.gs)
		if ( msg == MsgGetUp || msg == MsgGetUpStop ) return true;
		return XApplyMessage( r, msg, p, at );          // extras, tasks, animation input, bodyBalance's long form (RagdollX*.gs)
	}
	/// <summary>The second half: the behaviours' messages and the agent's own (the entries the first half consumed are flagged in QueueDone).</summary>
	void ApplyMessageB( int r, int msg, Vector4 p, Vector4 at )
	{
		if ( HpDrops( r, msg ) ) return;
		if ( GbApplyMessage( r, msg, p, at ) ) return;  // writhe .. fallOverWall (RagdollBBehave.gs)
		if ( FallsApplyMessage( r, msg, p, at ) ) return; // shot, shotRelax, headLook, catchFall, upperBodyFlinch (RagdollBFalls.gs)
		if ( msg == MsgBodyBalance )
		{
			var b = BbDefaults();
			if ( p.x > 0f ) b.body_stiffness = p.x;
			if ( p.y > 0f ) b.damping = p.y;
			if ( p.z > 0f ) b.elbow = p.z;
			if ( p.w > 0f ) b.shoulder = p.w;
			if ( at.w > 0.5f ) { b.use_head_look = true; b.head_look_pos = at.xyz; }
			AgentBodyBalance( r, b );
		}
		else if ( msg == MsgStopBalance ) { bool hadBb = BalanceOn( r ) && BbOn( r ); AgentBodyBalanceStop( r ); if ( hadBb ) FallsBodyBalanceStop( r ); }
		else if ( msg == MsgConfigureBalance )
		{
			var c = AS( r, 2 );
			AgentConfigureBalance( r, p.x > 0f ? p.x : c.x, p.y > 0f ? p.y : c.y, p.z > 0f ? p.z : c.z, p.w > 0f ? p.w : c.w, at.w > 0.5f ? at.x > 0.5f : AS( r, 3 ).x > 0.5f );
		}
		else if ( msg == MsgConfigureBalanceReset ) AgentConfigureBalance( r, Kv78, Kv21, Kv119, 1f, true );
		else if ( msg == MsgSetStiffness ) AgentSetStiffness( r, p.x, p.y, (int)MathF.Round( p.z ) );
		else if ( msg == MsgMuscleStiffness ) { for ( int j = 0; j < Joints; j++ ) SetMuscleStiffness( r, j, DefMuscle( j ) * p.x ); }
		else if ( msg == MsgBodyRelax ) AgentBodyRelax( r, p.x, p.y, p.y >= 0f, (int)MathF.Round( p.z ), p.w > 0.5f );
		else if ( msg == MsgStayUpright ) SetCharStabilise( r, p.x > 0.5f, p.y, p.z );
		else if ( msg == MsgLeanInDirection ) { SetAS( r, 9, new Vector4( VNorm( p.xyz ), p.w ) ); var a8 = AS( r, 8 ); a8.w = 1f; SetAS( r, 8, a8 ); SetAS( r, 10, new Vector4( at.w > 0.5f ? at.x : 1e30f, at.w > 0.5f ? at.y : 0f, 0f, 0f ) ); }
		else if ( msg == MsgLeanToPosition ) { SetAS( r, 9, new Vector4( at.xyz, p.x ) ); var a8 = AS( r, 8 ); a8.w = 2f; SetAS( r, 8, a8 ); SetAS( r, 10, new Vector4( 1e30f, p.y, 0f, 0f ) ); }
		else if ( msg == MsgWalk ) WalkMessage( r, p, at );
		else if ( msg == MsgStopLean ) { var a8 = AS( r, 8 ); a8.w = 0f; SetAS( r, 8, a8 ); }
		else if ( msg == MsgCatchFall ) AgentCatchFall( r, p.y, p.x, p.z );
		else if ( msg == MsgStopCatchFall ) SetAS( r, 11, new Vector4( 0f, 0f, 0f, 0f ) );
		else if ( msg == MsgStopAllBehaviours ) { ExtrasStopAll( r ); GbStopAll( r ); AgentStopAll( r ); FallsStopAll( r ); }
	}

	// ---- the think ---------------------------------------------------------------------------------------------------
	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void Think( uint id )
	{
		int r = (int)id;
		var solver = Scene.First<Ragdoll>();
		for ( int k = 0; k < Parts; k++ )
		{
			PartTorque[r * Parts + k] = new Vector4( 0f, 0f, 0f, 0f );
			PartForce[r * Parts + k] = new Vector4( 0f, 0f, 0f, 0f );
			PartImpulse[r * Parts + k] = new Vector4( 0f, 0f, 0f, 0f );
		}
		if ( !solver.IsValid() || solver.Alive[r] == 0 || !JointModelLoaded() )
		{
			DriveOn[r] = 0;
			Status[r] = new Vector4( 0f, 0f, 0f, 0f );
			var a0 = AS( r, 0 ); a0.x = 0f; SetAS( r, 0, a0 );
			QueueCount[r] = 0;
			ThinkLive[r] = 0;
			return;
		}
		ThinkLive[r] = 1;
		// the body, read once (the solver's parts and Delirium's touch bits)
		for ( int k = 0; k < Parts; k++ )
		{
			int i = r * Parts + k;
			BPos[i] = solver.PartPosition[i];
			BRot[i] = QNorm( solver.PartRotation[i] );
			BVel[i] = solver.PartVelocity[i];
			BAng[i] = solver.PartAngular[i];
			BTouch[i] = solver.Touch[i];
		}
		// Character::actual: every joint's angles now
		for ( int j = 0; j < Joints; j++ ) EffActual[EI( r, j )] = new Vector4( AngleAt( j, PRot( r, JointParent( j ) ), PRot( r, JointChild( j ) ) ), 0f );
		CacheBody( r );
		float dt = MathF.Max( Time.Delta, 1e-4f );
		if ( !AgentInited( r ) )
		{
			AgentNew( r );
			HpNew( r );
			if ( BalanceOnSpawn ) AgentBodyBalance( r, BbDefaults() );
		}
		Feedback[r] = 0;
	}

	// The think runs as a chain of kernels (one thread per ragdoll each, in declaration order, each after the last
	// finished): one shader per stage of Agent::behave keeps every program small (the driver compiles them in seconds,
	// not as one giant kernel in many minutes) and lets ragdolls that run nothing in a stage leave it at once. Values
	// that cross stages travel in ThinkScratch.
	[Buffer( MaxRagdolls )] public int[] ThinkLive;
	const int ScrSlots = 16;
	[Buffer( MaxRagdolls * ScrSlots )] public Vector4[] ThinkScratch;
	Vector4 Scr( int r, int k ) => ThinkScratch[r * ScrSlots + k];
	void SetScr( int r, int k, Vector4 v ) { ThinkScratch[r * ScrSlots + k] = v; }
	static float ThinkDt() => MathF.Max( Time.Delta, 1e-4f );

	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkMessages( uint id )
	{
		int r = (int)id;
		if ( ThinkLive[r] == 0 ) return;
		HpTick( r, ThinkDt() );   // impacts, burns and the death (RagdollBHealth.gs)
		int n = Math.Min( QueueCount[r], QueueLength );
		// The queue is drained in two programs (the driver compiles one with the whole dispatch for minutes): this one
		// applies the extension blocks, the health and get-up messages and the extras / tasks / animation input
		// (ApplyMessageA); ThinkMessagesB the behaviours' and the agent's own (ApplyMessageB), then clears the queue. The
		// loops are rolled: unrolled, the dispatch (17.6k inlined lines) was copied QueueLength times.
		for ( int q = 0; q < Loop.Rolled( QueueLength ) && q < n; q++ ) QueueDone[r * QueueLength + q] = ApplyMessageA( r, QueueMsg[r * QueueLength + q], QueueParam[r * QueueLength + q], QueuePos[r * QueueLength + q] ) ? 1 : 0;
	}
	/// <summary>Per queue entry: 1 once ThinkMessages consumed it (ThinkMessagesB skips it).</summary>
	[Buffer( MaxRagdolls * QueueLength )] public int[] QueueDone;
	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkMessagesB( uint id )
	{
		int r = (int)id;
		if ( ThinkLive[r] == 0 ) return;
		int n = Math.Min( QueueCount[r], QueueLength );
		for ( int q = 0; q < Loop.Rolled( QueueLength ) && q < n; q++ ) if ( QueueDone[r * QueueLength + q] == 0 ) ApplyMessageB( r, QueueMsg[r * QueueLength + q], QueueParam[r * QueueLength + q], QueuePos[r * QueueLength + q] );
		QueueCount[r] = 0;
		HpAfterDrain( r );
		WalkInput( r );   // the walk's input (walk_input: the push and bodyBalance's turn and look), after the queue as the room sends it (RagdollXLocomotion.gs)
	}
	/// <summary>A training job due now starts on its start frames, so this tick's think is the job's. Its own kernel
	/// (dispatching nothing while no training runs): inside ThinkMessages it doubled that program's inlined size.</summary>
	[Kernel( Threads = MaxRagdolls, Count = nameof( LnJobCount ) )]
	// A training build calls LnJobStartIfDue( r ) here (RagdollXLearnTrain.gs, TrainingBuild): the call must be absent from the
	// source, not merely behind a false condition: the driver compiles the plain program with the dead branch kept (37k
	// inlined lines, 300 s); only the optimised variant drops it.
	void ThinkJobStart( uint id ) { int r = (int)id; if ( ThinkLive[r] == 0 ) return; }

	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkBalance( uint id ) { int r = (int)id; if ( ThinkLive[r] != 0 ) BehaveBalance( r, ThinkDt() ); }
	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkBehaveA( uint id ) { int r = (int)id; if ( ThinkLive[r] == 0 ) return; var s2 = Scr( r, 2 ); NmBehavioursA( r, ThinkDt(), s2.x > 0.5f, (int)MathF.Round( s2.z ) ); }
	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkBehaveB( uint id ) { int r = (int)id; if ( ThinkLive[r] != 0 ) NmBehavioursB( r, ThinkDt(), Scr( r, 2 ).x > 0.5f ); }
	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkBehaveC( uint id ) { int r = (int)id; if ( ThinkLive[r] != 0 ) NmBehavioursC( r, ThinkDt(), Scr( r, 2 ).x > 0.5f ); }
	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkBehaveC2( uint id ) { int r = (int)id; if ( ThinkLive[r] != 0 ) NmBehavioursC2( r, ThinkDt(), Scr( r, 2 ).x > 0.5f ); }
	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkFinish( uint id ) { int r = (int)id; if ( ThinkLive[r] != 0 ) BehaveFinish( r, ThinkDt() ); }
	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkGetUp( uint id ) { int r = (int)id; if ( ThinkLive[r] != 0 ) GuTick( r, ThinkDt() ); }   // getting up after a fall (RagdollXRise.gs)
	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkDrive( uint id )
	{
		int r = (int)id;
		if ( ThinkLive[r] == 0 ) return;
		DriveOn[r] = 1;
		AgentPhysicsDriveA( r, ThinkDt() );
	}
	/// <summary>The drive's second program: the tasks and the outbox, the drive written to the solver.</summary>
	[Kernel( Threads = MaxRagdolls, Count = nameof( Count ) )]
	void ThinkDriveB( uint id )
	{
		int r = (int)id;
		if ( ThinkLive[r] == 0 ) return;
		float dt = ThinkDt();
		var a8 = AS( r, 8 );
		AgentPhysicsDriveB( r, dt );
		WriteDrive( r, dt, a8.x * a8.z, a8.y );
		LnTeleportIfPending( r );
	}

	/// <summary>Agent::behave: the balancer (Dbm tick and apply, bodyBalance and its catchFall handoff), then the
	/// behaviours, then the external torques the reference adds before the physics step (foot_yaw, oppose_gravity,
	/// stabilise).</summary>
	void BehaveBalance( int r, float dt )
	{
		var a0 = AS( r, 0 ); a0.z += dt; SetAS( r, 0, a0 );
		var a6z = AS( r, 6 ); a6z.w = 0f; SetAS( r, 6, a6z );   // dbm lost: this think's only
		NmBehaveTop( r, dt );   // nm.rs 1403-1440: the shot's started step, braceForImpact's activation (before ch.up = Z)
		SetCharUp( r, WorldUp() );
		bool dbmLost = false;
		Vector3 catchFall = new Vector3( 0f, 0f, 0f );
		bool catching = AS( r, 11 ).w > 0.5f;
		if ( BalanceOn( r ) && DbmOn( r ) )
		{
			var c = AgentDbmConfig( r );
			// Dbm.lean from the Agent's lean
			var d = LoadMisc( r );
			var a8 = AS( r, 8 ); var a9 = AS( r, 9 );
			d.lean_mode = (int)MathF.Round( a8.w ); d.lean_target = a9.xyz; d.lean_amount = a9.w; d.lean_as_force = AS( r, 10 ).y > 0.5f;
			StoreMisc( r, d );
			int was = LoadFeet( r ).stepping;
			Snap s;
			bool holds = DbmTick( r, c, dt, out s );
			d = LoadMisc( r );
			if ( d.lean_mode == 0 ) { a8.w = 0f; SetAS( r, 8, a8 ); }
			SetCharUp( r, LoadParams( r ).up );
			bool failed;
			var a5 = AS( r, 5 ); var a6 = AS( r, 6 );
			if ( holds )
			{
				DbmApply( r, s );
				int stepping = LoadFeet( r ).stepping;
				if ( was == 0 && stepping != 0 ) { a5.w += 1f; Feedback[r] |= FbStepped; }
				if ( d.success ) Feedback[r] |= FbBalanceSuccess;
				if ( d.has_event ) { Feedback[r] |= FbBalanceEvent; }
				float vh = s.hvel.Length;
				a6.y = vh < Kv17 && stepping == 0 ? a6.y + dt : 0f;
				failed = false;
			}
			else
			{
				Feedback[r] |= FbBalanceLost;
				SetFallen( r, true );
				dbmLost = true;
				failed = true;
			}
			a6.w = dbmLost ? 1f : 0f;
			SetAS( r, 5, a5 ); SetAS( r, 6, a6 );
			if ( BbOn( r ) )
			{
				bool turnOn, lookOn; Vector3 turn, lookPos, lookVel; float stepClamp, lookK;
				BbTick( r, LoadFeet( r ).stepping, failed, catching, dt, out catchFall, out turnOn, out turn, out stepClamp, out lookOn, out lookPos, out lookVel, out lookK );
				var pv = LoadPelvis( r ); pv.fixed_vel = turnOn; pv.vel = turnOn ? turn : new Vector3( 0f, 0f, 0f ); StorePelvis( r, pv );
				if ( stepClamp >= 0f ) { var cfg = AS( r, 2 ); cfg.w = stepClamp; SetAS( r, 2, cfg ); }
				if ( lookOn ) { SetAS( r, 12, new Vector4( lookPos, 1f ) ); SetAS( r, 13, new Vector4( lookVel, lookK ) ); }
			}
		}
		else if ( BalanceOn( r ) && BbOn( r ) && AS( r, 6 ).z < 0.5f )
		{
			bool turnOn, lookOn; Vector3 turn, lookPos, lookVel; float stepClamp, lookK;
			BbTick( r, 0, false, catching, dt, out catchFall, out turnOn, out turn, out stepClamp, out lookOn, out lookPos, out lookVel, out lookK );
			if ( stepClamp >= 0f ) { var cfg = AS( r, 2 ); cfg.w = stepClamp; SetAS( r, 2, cfg ); }
			if ( lookOn ) { SetAS( r, 12, new Vector4( lookPos, 1f ) ); SetAS( r, 13, new Vector4( lookVel, lookK ) ); }
		}
		// bodyBalance's catchFall when the balancer failed: the balance stays idle (no Dbm), the catchFall starts
		if ( catchFall.x > 0f )
		{
			AgentCatchFall( r, catchFall.x, catchFall.y, catchFall.z );
			SetBalanceFlags( r, true, false, true );
			var a6 = AS( r, 6 ); a6.z = 1f; SetAS( r, 6, a6 );
		}
		// (the behaviours tick here, in the reference's order: brace, foetal, shot, catchFall, flinch, fallOverWall,
		// highFall, writhe, windmill, pedal, rollUp, rollDownStairs, grab, pointArm, headLook, spineTwist, extras)
		int bbWalked = FallsBalanceHandoff( r, dbmLost, catchFall.x > 0f );
		SetScr( r, 2, new Vector4( B( dbmLost ), B( catchFall.x > 0f ), (float)bbWalked, 0f ) );
	}

	/// <summary>After the behaviours: their end of think, the external torques and pushes, the balance's end, the lean.</summary>
	void BehaveFinish( int r, float dt )
	{
		FallsAfterBehaviours( r, dt );
		// the external torques and pushes
		var up = CharUp( r );
		FootYaw( r, up, dt );
		OpposeGravity( r, up );
		var cf = CharFlags[r];
		if ( cf.z > 0.5f ) Stabilise( r, up, cf.w, dt );
		// fallen: a balance that isn't the idle one kept for catchFall ends
		if ( Fallen( r ) && BalanceOn( r ) && AS( r, 6 ).z < 0.5f && (!BbOn( r ) || DbmOn( r )) ) SetBalanceFlags( r, false, false, false );
		// the lean's time runs out
		if ( AS( r, 8 ).w > 0.5f )
		{
			var lt = AS( r, 10 ); lt.x -= dt; SetAS( r, 10, lt );
			if ( lt.x <= 0f ) { var l8 = AS( r, 8 ); l8.w = 0f; SetAS( r, 8, l8 ); }
		}
		Status[r] = new Vector4( BalanceOn( r ) && DbmOn( r ) ? 1f : 0f, Fallen( r ) ? 1f : 0f, AS( r, 5 ).w, LoadMisc( r ).ratio );
	}
}
