// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/shottask.rs, meleetask.rs, nm.rs: Hit, Random, task_shot,
// task_shot_msgs, task_balance, task_catch_fall, task_flinch, task_relax, task_control, PointGun, task_finish_in,
// task_ends, balance_bar, weapon_set, balance_set, relax_period, gun_threat_failed; bump.rs: pain_line;
// delirium-data rng.rs: int_from_draw; taskparams.rs: TaskParams::get), a reconstruction of GTA IV's Euphoria, ported to
// the GPU.

/// <summary>
/// The task layer: the game side of Delirium's NM tasks (GTA's CTaskNM*), one per ragdoll. The game hands a task a Hit
/// and its parameter set, then calls its update every frame; the task answers with message lists that shottask::apply
/// sends with msg::send. Here the task starts with MsgTask, the game's per-frame inputs come with MsgTaskControl, and
/// TaskTick runs the update once per think, right before the outbox flush. Its messages reach the agent at the next
/// think's drain, one think after the reference's msg::send.
///
/// TaskParams: the game's task parameter tables (NMShot_Standing, NMBalance, NMFlinch, ...) don't ship, so
/// tp.get(task, set, name, or) returns `or`, the reference's own fallback (TpGet).
///
/// MsgTask (83) slots: 0 kind (TkShot 1, TkBalance 2, TkFlinch 3, TkCatchFall 4, TkRelax 5, TkExplosion 6, TkOnFire 7,
/// TkFallDown 8, TkJumpRoll 9, TkHighFall 10, TkBrace 11, TkRollUpAndRelax 12, TkPose 13, TkSit 14, TkScript 15,
/// TkMeleeBalance 16, TkMeleeFlinch 17), 1 set (SetAny 0, SetMelee 1, SetMeleeBaseball 2, SetExplosion 3, SetWeak 4,
/// SetAggressive 5, SetPowerful 6, SetWeakPowerful 7, SetSniper 8, SetWeakSniper 9, SetShotgun 10, SetWeakShotgun 11),
/// 2 shot body part, 3..5 the hit point (chart), 6..8 bullet velocity, 9..11 the hit normal, 12 health (kv15),
/// 13 flags (HitDying 1, HitMoving 2, HitRunning 4, HitFewSteps 8, HitGun 16, HitTwoHanded 32, HitWeaponBusy 64,
/// HitPlayerHits 128, HitNext 256: task_shot's next hit, HitPlayer 512), 14..16 attacker head, 17..19 attacker neck,
/// 20..22 look, 23 look turns the body, 24..26 attacker position (unset vectors: None), 27 fire period (ms), 28 blend
/// group (unset: None), 29 the task Rand's seed (unset: keep), 30.. the kind's own (see TaskStart).
/// MsgTaskControl (84): slot 0 the op (see TaskControl). MsgTaskStop (85): the task ends.
/// </summary>
public sealed partial class RagdollBrain
{
	public const int TkShot = 1, TkBalance = 2, TkFlinch = 3, TkCatchFall = 4, TkRelax = 5, TkExplosion = 6, TkOnFire = 7, TkFallDown = 8;
	public const int TkJumpRoll = 9, TkHighFall = 10, TkBrace = 11, TkRollUpAndRelax = 12, TkPose = 13, TkSit = 14, TkScript = 15;
	public const int TkMeleeBalance = 16, TkMeleeFlinch = 17;
	public const int SetAny = 0, SetMelee = 1, SetMeleeBaseball = 2, SetExplosion = 3, SetWeak = 4, SetAggressive = 5, SetPowerful = 6;
	public const int SetWeakPowerful = 7, SetSniper = 8, SetWeakSniper = 9, SetShotgun = 10, SetWeakShotgun = 11;
	public const int HitDying = 1, HitMoving = 2, HitRunning = 4, HitFewSteps = 8, HitGun = 16, HitTwoHanded = 32, HitWeaponBusy = 64;
	public const int HitPlayerHits = 128, HitNext = 256, HitPlayer = 512, HitHasHead = 1024, HitHasNeck = 2048, HitHasLook = 4096;
	public const int HitHasAt = 8192, HitHasBlend = 16384;
	// TaskParams tables (tp.get's first argument)
	public const int TpNMShotStanding = 1, TpNMShotIsMoving = 2, TpNMBalance = 3, TpNMFlinch = 4;

	/// <summary>TaskParams::get(task, set, name, or): the table entry, else the "*" set's, else `or`. No tables ship.</summary>
	static float TpGet( int task, int set, int name, float or ) => or;

	/// <summary>rng::Rand::int_in_range (rng::int_from_draw on the next draw).</summary>
	static int XRandIntInRange( ref uint seed, int min, int max )
	{
		uint draw = GbRandNext( ref seed );
		float unit = (float)(draw & (uint)Ki53) * Kv968;
		float scaled = unit * (float)(max - min);
		return (int)scaled + min;
	}

	// ---- the task's state ---------------------------------------------------------------------------------------------
	const int TPer = 20;   // Vector4s per ragdoll (80 floats)
	[Buffer( MaxRagdolls * TPer )] public Vector4[] TaskStore;
	/// <summary>The task's Rand (delirium_data::rng::Rand), and the Agent's own Random (nm::Random: low, carry).</summary>
	[Buffer( MaxRagdolls )] public uint[] TaskSeed;
	[Buffer( MaxRagdolls * 2 )] public uint[] AgentRng;
	/// <summary>The task's answers for the game: x fire (blind fire or a PointGun shot this think), y done, z blind fire
	/// time (s), w the task's Finish next (0 none, 1 Blend, 2 Relax, 3 Climb).</summary>
	[Buffer( MaxRagdolls )] public Vector4[] TaskOut;
	float TF( int r, int i )
	{
		var v = TaskStore[r * TPer + (i >> 2)];
		int c = i & 3;
		return c == 0 ? v.x : (c == 1 ? v.y : (c == 2 ? v.z : v.w));
	}
	void TSF( int r, int i, float x )
	{
		int o = r * TPer + (i >> 2);
		var v = TaskStore[o];
		int c = i & 3;
		if ( c == 0 ) v.x = x; else if ( c == 1 ) v.y = x; else if ( c == 2 ) v.z = x; else v.w = x;
		TaskStore[o] = v;
	}
	Vector3 TV( int r, int i ) => new Vector3( TF( r, i ), TF( r, i + 1 ), TF( r, i + 2 ) );
	void TSV( int r, int i, Vector3 v ) { TSF( r, i, v.x ); TSF( r, i + 1, v.y ); TSF( r, i + 2, v.z ); }
	int TI( int r, int i ) => (int)MathF.Round( TF( r, i ) );
	// floats: 0 kind, 1 set, 2 now (ms), 3 shot started, 4 t0, 5 part, 6..8 at (from the root), 9..11 vel, 12..14 normal,
	// 15 lean_until, 16 blind_until, 17 blind_next, 18 balance, 19 look, 20 task_look (-1 None, 0, 1), 21 melee started,
	// 22 melee clock / lean_until, 23 flinch failed, 30 health, 31 hit flags, 32..34 attacker head, 35..37 attacker neck,
	// 38..40 look, 41 look turn, 42..44 attacker at, 45 fire period, 46 blend group, 50..69 the kind's own
	const int TkHealth = 30, TkFlags = 31, TkHead = 32, TkNeck = 35, TkLook = 38, TkLookTurn = 41, TkAt = 42, TkFirePeriod = 45, TkBlend = 46;
	bool THit( int r, int bit ) => (TI( r, TkFlags ) & bit) != 0;

	void TaskNew( int r )
	{
		for ( int k = 0; k < TPer; k++ ) TaskStore[r * TPer + k] = new Vector4( 0f, 0f, 0f, 0f );
		TSF( r, 20, -1f );
		TaskSeed[r] = 1u;
		// Agent::new: Random::new((seed * kv82) as u32 + 1) with the room's seed 0
		AgentRng[r * 2] = 1u; AgentRng[r * 2 + 1] = 1u;
		TaskOut[r] = new Vector4( 0f, 0f, 0f, 0f );
		for ( int k = 0; k < 2; k++ ) TaskPg[r * 2 + k] = new Vector4( 0f, 0f, 0f, 0f );
	}
	/// <summary>nm::Random::next: the Agent's own multiply-with-carry, 23 bits over 2^kv106.</summary>
	float AgentRandomNext( int r )
	{
		uint lo, hi;
		Mul64( AgentRng[r * 2], Ku198, AgentRng[r * 2 + 1], out lo, out hi );
		AgentRng[r * 2] = lo; AgentRng[r * 2 + 1] = hi;
		return (float)(lo & (uint)Ki196) / (float)(1 << Ki106);
	}

	// ---- Hit ----------------------------------------------------------------------------------------------------------
	/// <summary>nm::forward: the pelvis frame's Y flattened (Delirium's Vec3::Y fallback is chart -Z). The pelvis frame
	/// the reference reads (doll.frames()[0], the raw GTA pelvis) is our link frame PartOf(r, 0).m.</summary>
	Vector3 AgentForward( int r ) => XNormOr( XHoriz( PartOf( r, 0 ).m.b ), new Vector3( 0f, 0f, -1f ) );
	/// <summary>Hit::ragdoll: vel = the root part's velocity, root = pos = the root, fwd = forward.</summary>
	Vector3 HitVel( int r ) => PVel( r, 0 );
	Vector3 HitRoot( int r ) => PPos( r, 0 );
	/// <summary>Read the Hit fields of a MsgTask / MsgTaskControl (op 0) into the task (only the ones given).</summary>
	void TaskReadHit( int r )
	{
		TSF( r, TkHealth, In( r, 12, TF( r, TkHealth ) ) );
		int flags = InI( r, 13, TI( r, TkFlags ) & 1023 ) & 1023;
		if ( Given( XIn[r * XSlots + 14] ) ) { TSV( r, TkHead, InV( r, 14, TV( r, TkHead ) ) ); flags |= HitHasHead; }
		else flags |= TI( r, TkFlags ) & HitHasHead;
		if ( Given( XIn[r * XSlots + 17] ) ) { TSV( r, TkNeck, InV( r, 17, TV( r, TkNeck ) ) ); flags |= HitHasNeck; }
		else flags |= TI( r, TkFlags ) & HitHasNeck;
		if ( Given( XIn[r * XSlots + 20] ) ) { TSV( r, TkLook, InV( r, 20, TV( r, TkLook ) ) ); TSF( r, TkLookTurn, In( r, 23, 0f ) ); flags |= HitHasLook; }
		else flags |= TI( r, TkFlags ) & HitHasLook;
		if ( Given( XIn[r * XSlots + 24] ) ) { TSV( r, TkAt, InV( r, 24, TV( r, TkAt ) ) ); flags |= HitHasAt; }
		else flags |= TI( r, TkFlags ) & HitHasAt;
		TSF( r, TkFirePeriod, In( r, 27, TF( r, TkFirePeriod ) ) );
		if ( Given( XIn[r * XSlots + 28] ) ) { TSF( r, TkBlend, In( r, 28, 0f ) ); flags |= HitHasBlend; }
		else flags |= TI( r, TkFlags ) & HitHasBlend;
		TSF( r, TkFlags, (float)flags );
	}

	// ---- shottask -----------------------------------------------------------------------------------------------------
	/// <summary>shottask::flat: v without its up part, normalised (vrsqrte), or `or` when shorter than sqrt(kv51).</summary>
	static Vector3 TaskFlat( Vector3 v, Vector3 or )
	{
		var h = XHoriz( v );
		return Vector3.Dot( h, h ) > Kv51 ? h * (1f / MathF.Sqrt( Vector3.Dot( h, h ) )) : or;
	}
	/// <summary>shottask::bullet: the shot impulse along hit - from (the horizontal part normalised when it's longer
	/// than kv68), soft shots kv78 of the force.</summary>
	static Vector3 TaskBullet( Vector3 hit, Vector3 from, float force, bool soft )
	{
		var d = VNorm( hit - from );
		var h = XHoriz( d );
		float l = h.Length;
		if ( l > Kv68 ) d = h * (1f / l) + WorldUp() * XHeight( d );
		return d * (soft ? force * Kv78 : force);
	}
	/// <summary>bump::pain_line's draw: unless muted (dead and dying), pick -1 draws Rand::int_in_range(0, kv0).</summary>
	void TaskPainLine( int r )
	{
		float health = TF( r, TkHealth );
		int state = THit( r, HitDying ) ? 1 : 0;
		bool muted = !(health > 0f) && (state == 1 || state == 2);
		if ( muted ) return;
		uint s = TaskSeed[r];
		XRandIntInRange( ref s, 0, Ki0 );
		TaskSeed[r] = s;
	}
	float St( int r, float or ) => TpGet( TpNMShotStanding, TI( r, 1 ), 0, or );
	/// <summary>ShotTask::start: the shot (or, moving, a balance), stayUpright or shotRelax, blind fire, the lean.</summary>
	void ShotStart( int r, bool first )
	{
		float now = TF( r, 2 );
		TaskPainLine( r );
		TSF( r, 15, 0f ); TSF( r, 16, 0f ); TSF( r, 17, 0f ); TSF( r, 18, 0f ); TSF( r, 19, 0f );
		var v = HitVel( r );
		var fwd = AgentForward( r );
		if ( THit( r, HitMoving ) && v.Length > 1f )
		{
			TSF( r, 18, 1f );
			// "bodyBalance start bodyStiffness damping elbow shoulder maxSteps", NMShot_IsMoving
			XBalanceBegin( r );
			XMsgSet( r, 0, TpGet( TpNMShotIsMoving, SetAny, 0, Kv21 ) ); XMsgSet( r, 1, TpGet( TpNMShotIsMoving, SetAny, 0, Kv28 ) );
			XMsgSet( r, 2, TpGet( TpNMShotIsMoving, SetAny, 0, Kv12 ) );
			XMsgSet( r, 35, (float)(int)TpGet( TpNMShotIsMoving, SetAny, 0, Kv5 ) );
			XBalancePost( r, TpGet( TpNMShotIsMoving, SetAny, 0, Kv12 ) );
			XQueue( r, MsgConfigureBalance, new Vector4( XUnset, XUnset, TpGet( TpNMShotIsMoving, SetAny, 0, 1f ), XUnset ), new Vector4( 0f, 0f, 0f, 0f ) );
			bool force0 = TpGet( TpNMShotIsMoving, SetAny, 0, 0f ) != 0f;
			XQueue( r, MsgLeanInDirection, new Vector4( TaskFlat( v, fwd ), TpGet( TpNMShotIsMoving, SetAny, 0, Kv116 ) ), new Vector4( 1e30f, force0 ? 1f : 0f, 0f, 1f ) );
			return;
		}
		int set = TI( r, 1 );
		bool melee = set == SetMelee || set == SetMeleeBaseball;
		if ( melee && TpGet( TpNMBalance, SetMelee, 0, 0f ) > 0f ) { ShotMeleeBalance( r, first ); return; }
		uint seed = TaskSeed[r];
		var root = HitRoot( r );
		// shot: p = (bulletVel, bodyPart), at = hitPoint, Ext0 = (normal, start), Ext1 = (headLook, bools given),
		// Ext2 = (bools, grabHoldTime, maxSteps, loosenessAmount), Ext3..6 the rest (RagdollBShot's layout)
		XMsgBegin( r );
		XMsgSetV( r, 0, TV( r, 9 ) );
		XMsgSetV( r, 3, root + TV( r, 6 ) );
		XMsgSetV( r, 6, TV( r, 12 ) );
		XMsgSet( r, 9, first ? 1f : 0f );
		int given = 4 | 8 | 16 | 32 | 64 | 128 | 256 | 512 | 1024, bools = 0;
		if ( THit( r, HitHasHead ) ) { XMsgSetV( r, 10, TV( r, TkHead ) ); TSF( r, 19, 1f ); }
		if ( melee ) { given |= 1 | 2; bools |= 1 | 2; }
		if ( !melee ) bools |= 8;
		int maxSteps = THit( r, HitFewSteps ) ? Ki1 : (int)St( r, Kv35 );
		if ( St( r, 0f ) != 0f ) bools |= 64;
		XMsgSet( r, 15, St( r, Kv5 ) ); XMsgSet( r, 16, (float)maxSteps ); XMsgSet( r, 17, St( r, 1f ) );
		XMsgSet( r, 18, St( r, Kv208 ) );
		XMsgSet( r, 19, GbRandFloatInRange( ref seed, St( r, Kv78 ), St( r, Kv60 ) ) );   // timeBeforeReachForWound L/H
		XMsgSet( r, 20, St( r, 1f ) );
		XMsgSet( r, 21, GbRandFloatInRange( ref seed, St( r, 0.5f ), St( r, Kv12 ) ) );   // spinePainTime
		XMsgSet( r, 22, GbRandFloatInRange( ref seed, St( r, 1f ), St( r, 2f ) ) );       // spinePainMultiplier
		XMsgSet( r, 23, GbRandFloatInRange( ref seed, St( r, 0.5f ), St( r, Kv12 ) ) );   // spinePainTwistMultiplier
		float health = TF( r, TkHealth );
		if ( health >= Kv26 ) bools |= 128;
		XMsgSet( r, 24, St( r, Kv78 ) ); XMsgSet( r, 25, St( r, Kv18 ) ); XMsgSet( r, 26, St( r, Kv18 ) ); XMsgSet( r, 27, St( r, Kv12 ) );
		if ( St( r, 1f ) != 0f ) bools |= 256;
		if ( St( r, 0f ) != 0f ) bools |= 512;
		if ( St( r, 0f ) != 0f ) bools |= 1024;
		XMsgSet( r, 28, St( r, Kv11 ) ); XMsgSet( r, 29, St( r, Kv63 ) ); XMsgSet( r, 30, St( r, -1f ) ); XMsgSet( r, 31, St( r, Kv84 ) );
		XMsgSet( r, 32, St( r, 0.5f ) );
		XMsgSet( r, 13, (float)given ); XMsgSet( r, 14, (float)bools );
		XMsgPost( r, MsgShot, (float)TI( r, 5 ) );
		if ( health >= Kv26 )
		{
			int bg = TI( r, TkBlend );
			bool skip = THit( r, HitHasBlend ) && ((bg >= 53 && bg <= 55) || bg == 57);
			if ( !skip ) XQueue( r, MsgStayUpright, new Vector4( 1f, St( r, Kv5 ), XUnset, 0f ), new Vector4( 0f, 0f, 0f, 0f ) );
		}
		else
		{
			bool fatal = health < Kv79;
			XQueue( r, MsgShotRelax, new Vector4( St( r, fatal ? 0.5f : Kv12 ), 0f, 0f, 0f ), new Vector4( 0f, 0f, 0f, 0f ) );
		}
		if ( THit( r, HitGun ) )
		{
			int chance = (int)(St( r, Kv78 ) * Kv26);
			if ( chance >= (int)(GbRandNext( ref seed ) & (uint)Ki203) )
			{
				int ms = XRandIntInRange( ref seed, (int)St( r, Kv48 ), (int)St( r, Kv82 ) );
				TSF( r, 16, (float)ms + now ); TSF( r, 17, now );
			}
		}
		float amount = St( r, Kv24 );
		if ( amount > 0f )
		{
			var d = TaskFlat( -TV( r, 12 ), fwd );
			int ms = XRandIntInRange( ref seed, (int)St( r, Kv176 ), (int)St( r, Kv605 ) );
			float until = (float)ms + now;
			if ( THit( r, HitRunning ) )
			{
				until += (float)(int)St( r, Kv82 );
				amount *= St( r, Kv12 );
			}
			TSF( r, 15, until );
			bool asForce = TpGet( TpNMShotStanding, SetAny, 0, 1f ) != 0f;
			// task_shot_msgs: the lean's time left is lean_until * kv134 s
			XQueue( r, MsgLeanInDirection, new Vector4( TaskFlat( v + d, d ), amount ), new Vector4( until * Kv134, asForce ? 1f : 0f, 0f, 1f ) );
		}
		TaskSeed[r] = seed;
	}
	/// <summary>ShotTask::melee_balance (NMBalance MELEE, when its balanceStiffness is set).</summary>
	void ShotMeleeBalance( int r, bool first )
	{
		TSF( r, 18, 1f );
		XBalanceBegin( r );
		MeleeBalanceParams( r, SetMelee );
		if ( THit( r, HitHasHead ) || THit( r, HitHasAt ) )
		{
			var at = THit( r, HitHasHead ) ? TV( r, TkHead ) : TV( r, TkAt );
			if ( THit( r, HitHasHead ) )
			{
				if ( TpGet( TpNMBalance, SetMelee, 0, 1f ) != 0f ) MeleeArmsOut( r, SetMelee );
				if ( TpGet( TpNMBalance, SetMelee, 0, 1f ) != 0f ) { XMsgSet( r, 28, 1f ); XMsgSet( r, 29, TpGet( TpNMBalance, SetMelee, 0, 1f ) ); }
			}
			XMsgSet( r, 36, 1f ); XMsgSetV( r, 3, at ); XMsgSet( r, 21, TpGet( TpNMBalance, SetMelee, 0, Kv31 ) );
			TSF( r, 19, 1f );
		}
		XMsgSet( r, 37, first ? 1f : 2f );
		XMsgPost( r, MsgBodyBalance, XUnset );
	}
	/// <summary>The NMBalance parameters melee_balance and balance_start share (somersaults, angVel, elbows).</summary>
	void MeleeBalanceParams( int r, int set )
	{
		XMsgSet( r, 6, TpGet( TpNMBalance, set, 0, 1f ) ); XMsgSet( r, 7, TpGet( TpNMBalance, set, 0, Kv17 ) );
		XMsgSet( r, 8, TpGet( TpNMBalance, set, 0, 1f ) ); XMsgSet( r, 9, TpGet( TpNMBalance, set, 0, Kv17 ) );
		XMsgSet( r, 13, TpGet( TpNMBalance, set, 0, 0f ) );
		XMsgSetV( r, 10, new Vector3( Kv84, 1f, Kv84 ) );    // meleetask::tp_vec3 balanceAngVelMultiplier
		XMsgSetV( r, 14, new Vector3( Kv136, Kv5, Kv136 ) ); // balanceAngVelThreshold
		XMsgSet( r, 17, TpGet( TpNMBalance, set, 0, Kv192 ) ); XMsgSet( r, 18, TpGet( TpNMBalance, set, 0, Kv24 ) );
		XMsgSet( r, 19, TpGet( TpNMBalance, set, 0, Kv74 ) );
	}
	void MeleeArmsOut( int r, int set )
	{
		XMsgSet( r, 30, 1f ); XMsgSet( r, 31, TpGet( TpNMBalance, set, 0, 0f ) ); XMsgSet( r, 32, TpGet( TpNMBalance, set, 0, -Kv194 ) );
		XMsgSet( r, 33, TpGet( TpNMBalance, set, 0, 1f ) ); XMsgSet( r, 34, TpGet( TpNMBalance, set, 0, Kv138 ) );
	}
	/// <summary>ShotTask::control: the look follows the attacker's head, the lean stops, blind fire.</summary>
	bool ShotControl( int r )
	{
		float now = TF( r, 2 );
		if ( TF( r, 19 ) > 0.5f && THit( r, HitHasHead ) )
		{
			var look = TV( r, TkHead );
			if ( TF( r, 18 ) > 0.5f ) TaskBalanceLook( r, look );
			else XQueue( r, MsgShotLook, new Vector4( 0f, 0f, 0f, 0f ), new Vector4( look, 1f ) );
		}
		float lu = TF( r, 15 );
		if ( lu != 0f && now > lu ) { XLean( r, WorldUp(), Kv60 ); TSF( r, 15, 0f ); }
		bool fire = false;
		float bu = TF( r, 16 );
		if ( bu != 0f )
		{
			if ( now >= bu ) { TSF( r, 16, 0f ); TSF( r, 17, 0f ); }
			else if ( now >= TF( r, 17 ) && TF( r, TkHealth ) >= Kv26 && THit( r, HitGun ) && !THit( r, HitWeaponBusy ) )
			{
				fire = true;
				TSF( r, 17, now + TF( r, TkFirePeriod ) );
			}
		}
		return fire;
	}
	/// <summary>Agent::body_balance_look through the bodyBalance update form (useHeadLook, headLookPos).</summary>
	void TaskBalanceLook( int r, Vector3 pos )
	{
		XMsgBegin( r ); XMsgSetV( r, 3, pos ); XMsgSet( r, 36, 1f ); XMsgSet( r, 37, 2f );
		XMsgPost( r, MsgBodyBalance, XUnset );
	}
	/// <summary>ShotTask::update: the first call stops everything and starts; then control, done after kv61 ms (slow or
	/// below 0) or kv604 ms.</summary>
	void ShotUpdate( int r )
	{
		float now = TF( r, 2 );
		if ( TF( r, 3 ) < 0.5f )
		{
			TSF( r, 3, 1f ); TSF( r, 4, now );
			XStopAll( r );
			TaskHold( r );
			ShotStart( r, true );
			return;
		}
		bool fire = ShotControl( r );
		var v = HitVel( r );
		int max = Vector3.Dot( v, v ) < Kv84 || XHeight( HitRoot( r ) ) < 0f ? Ki61 : Ki604;
		bool done = now > TF( r, 4 ) + (float)max;
		var o = TaskOut[r]; o.x = fire ? 1f : 0f; o.y = done ? 1f : 0f; TaskOut[r] = o;
	}
	/// <summary>Agent::hold(gun, two_handed): Character.busy = [weapon && two_handed, weapon].</summary>
	void TaskHold( int r )
	{
		bool gun = THit( r, HitGun ), two = THit( r, HitTwoHanded );
		var f = CharFlags[r]; f.x = gun && two ? 1f : 0f; f.y = gun ? 1f : 0f; CharFlags[r] = f;
	}

	// ---- meleetask ----------------------------------------------------------------------------------------------------
	/// <summary>meleetask::balance_start: bodyBalance with the NMBalance set, then configureBalance's step clamp.</summary>
	void MeleeBalanceStart( int r, int set )
	{
		XBalanceBegin( r );
		XMsgSet( r, 0, TpGet( TpNMBalance, set, 0, Kv137 ) ); XMsgSet( r, 1, TpGet( TpNMBalance, set, 0, Kv74 ) ); XMsgSet( r, 2, TpGet( TpNMBalance, set, 0, Kv13 ) );
		MeleeBalanceParams( r, set );
		XMsgSet( r, 20, TpGet( TpNMBalance, set, 0, -1f ) );
		XMsgSet( r, 22, TpGet( TpNMBalance, set, 0, Kv78 ) ); XMsgSet( r, 24, TpGet( TpNMBalance, set, 0, Kv24 ) );
		XMsgSet( r, 25, TpGet( TpNMBalance, set, 0, Kv9 ) ); XMsgSet( r, 26, TpGet( TpNMBalance, set, 0, Kv193 ) );
		XMsgSet( r, 27, TpGet( TpNMBalance, set, 0, Kv193 ) ); XMsgSet( r, 23, TpGet( TpNMBalance, set, 0, Kv60 ) );
		bool head = THit( r, HitHasHead );
		if ( head )
		{
			if ( TpGet( TpNMBalance, set, 0, 1f ) != 0f ) MeleeArmsOut( r, set );
			XMsgSet( r, 36, 1f ); XMsgSetV( r, 3, TV( r, TkHead ) ); XMsgSet( r, 21, TpGet( TpNMBalance, set, 0, Kv31 ) );
		}
		bool hasLook = head || THit( r, HitHasLook );
		if ( hasLook )
		{
			bool turn = head || TF( r, TkLookTurn ) > 0.5f;
			if ( !head ) { XMsgSet( r, 36, 1f ); XMsgSetV( r, 3, TV( r, TkLook ) ); XMsgSet( r, 21, TpGet( TpNMBalance, set, 0, Kv31 ) ); }
			if ( turn && TpGet( TpNMBalance, set, 0, 1f ) != 0f ) { XMsgSet( r, 28, 1f ); XMsgSet( r, 29, TpGet( TpNMBalance, set, 0, 1f ) ); }
		}
		if ( THit( r, HitFewSteps ) ) XMsgSet( r, 35, (float)Ki1 );
		XBalancePost( r, TpGet( TpNMBalance, set, 0, 1f ) );
		float clamp = THit( r, HitFewSteps ) ? Kv24 : TpGet( TpNMBalance, set, 0, 1f );
		XQueue( r, MsgConfigureBalance, new Vector4( XUnset, XUnset, XUnset, clamp ), new Vector4( 0f, 0f, 0f, 0f ) );
	}
	/// <summary>meleetask::balance_control: the look follows the attacker's head (or position).</summary>
	void MeleeBalanceControl( int r )
	{
		if ( THit( r, HitHasHead ) ) TaskBalanceLook( r, TV( r, TkHead ) );
		else if ( THit( r, HitHasAt ) ) TaskBalanceLook( r, TV( r, TkAt ) );
	}
	/// <summary>meleetask::flinch_start: upperBodyFlinch at the attacker's neck, bodyBalance, the lean away.</summary>
	void MeleeFlinchStart( int r, int set )
	{
		float now = TF( r, 2 );
		uint seed = TaskSeed[r];
		var at = THit( r, HitHasNeck ) ? TV( r, TkNeck ) : HitRoot( r );
		bool left = GbRandNext( ref seed ) < (uint)Ki49;
		XMsgBegin( r );
		XMsgSetV( r, 3, at );
		XMsgSet( r, 0, TpGet( TpNMFlinch, set, 0, Kv21 ) ); XMsgSet( r, 1, TpGet( TpNMFlinch, set, 0, 1f ) ); XMsgSet( r, 2, TpGet( TpNMFlinch, set, 0, -Kv132 ) );
		XMsgSet( r, 6, TpGet( TpNMFlinch, set, 0, Kv9 ) ); XMsgSet( r, 7, TpGet( TpNMFlinch, set, 0, Kv68 ) ); XMsgSet( r, 8, TpGet( TpNMFlinch, set, 0, Kv9 ) );
		XMsgSet( r, 9, TpGet( TpNMFlinch, set, 0, Kv78 ) );
		XMsgSet( r, 12, (float)(int)TpGet( TpNMFlinch, set, 0, 1f ) );
		XMsgSet( r, 14, left ? 1f : 0f ); XMsgSet( r, 15, left ? 0f : 1f );
		XMsgPost( r, MsgUpperBodyFlinch, 1f );
		XBalanceBegin( r );
		if ( set == SetExplosion ) XMsgSet( r, 35, (float)XRandIntInRange( ref seed, (int)TpGet( TpNMFlinch, set, 0, Kv5 ), (int)TpGet( TpNMFlinch, set, 0, Kv65 ) ) );
		XBalancePost( r, XUnset );
		float until = 0f;
		if ( TpGet( TpNMFlinch, set, 0, 0f ) != 0f )
		{
			var d = TaskFlat( HitRoot( r ) - at, AgentForward( r ) );
			until = (float)XRandIntInRange( ref seed, (int)TpGet( TpNMFlinch, set, 0, Kv82 ), (int)TpGet( TpNMFlinch, set, 0, Kv73 ) ) + now;
			XQueue( r, MsgLeanInDirection, new Vector4( d, TpGet( TpNMFlinch, set, 0, Kv60 ) ), new Vector4( until * Kv134, 0f, 0f, 1f ) );
		}
		TSF( r, 22, until );
		TaskSeed[r] = seed;
	}
	/// <summary>meleetask::flinch_control: the flinch follows the attacker's neck; the lean away ends on time.</summary>
	void MeleeFlinchControl( int r, int set, bool failed )
	{
		float now = TF( r, 2 );
		if ( THit( r, HitHasNeck ) ) { XMsgBegin( r ); XMsgSetV( r, 3, TV( r, TkNeck ) ); XMsgPost( r, MsgUpperBodyFlinch, XUnset ); }
		float lu = TF( r, 22 );
		if ( !failed && TpGet( TpNMFlinch, set, 0, 0f ) != 0f && lu != 0f && now > lu ) { XLean( r, WorldUp(), Kv60 ); TSF( r, 22, 0f ); }
	}
	/// <summary>meleetask::flinch_fails: on a "balance" failure the flinch stops, once.</summary>
	void MeleeFlinchFails( int r )
	{
		if ( TF( r, 23 ) > 0.5f || !TaskFails( r, TkFlinch ) ) return;
		TSF( r, 23, 1f );
		XPostStart( r, MsgUpperBodyFlinch, false );
	}
	/// <summary>MeleeTask::update.</summary>
	void MeleeUpdate( int r, bool failed )
	{
		float now = TF( r, 2 );
		int kind = TI( r, 0 ), set = TI( r, 1 );
		bool first = TF( r, 21 ) < 0.5f;
		TSF( r, 21, 1f );
		if ( kind == TkMeleeBalance && first ) TSF( r, 22, now );
		if ( first ) XStopAll( r );
		if ( kind == TkMeleeBalance )
		{
			if ( first ) MeleeBalanceStart( r, set );
			else { if ( THit( r, HitPlayerHits ) ) TSF( r, 22, now ); MeleeBalanceControl( r ); }
		}
		else
		{
			if ( first ) MeleeFlinchStart( r, set );
			MeleeFlinchControl( r, set, failed );
		}
	}
	/// <summary>meleetask::balance_lean: the lean the task holds (stops when holding or when its time runs out).</summary>
	void MeleeBalanceLean( int r, ref float amount, Vector3 dir, ref float left, bool holding, Vector3 fwd, float dt )
	{
		if ( amount <= 0f ) return;
		bool stop = holding;
		if ( !stop && left > 0f ) { left -= dt; stop = left <= 0f; }
		if ( stop ) { amount = 0f; XLean( r, WorldUp(), Kv60 ); return; }
		var d = TaskFlat( dir, fwd );
		XQueue( r, MsgLeanInDirection, new Vector4( d, amount ), new Vector4( 1e30f, 1f, 0f, 1f ) );
	}
	/// <summary>meleetask::grab_pedal: pedalLegs while held by a grab (NMBalance balanceGrabPedal*).</summary>
	void MeleeGrabPedal( int r, int set, ref bool pedalling, bool holding, Vector3 vel )
	{
		if ( !holding )
		{
			if ( pedalling ) { pedalling = false; XPostStart( r, MsgPedalLegs, false ); }
			return;
		}
		bool start = !pedalling;
		pedalling = true;
		float max = TpGet( TpNMBalance, set, 0, 0f );
		float speed = max;
		if ( TpGet( TpNMBalance, set, 0, 0f ) != 0f )
		{
			float s = vel.Length * TpGet( TpNMBalance, set, 0, 0f );
			speed = MathF.Max( s, 0f ) >= max ? max : MathF.Max( s, 0f );
		}
		float drag = TpGet( TpNMBalance, set, 0, 0f );
		XMsgBegin( r );
		XMsgSet( r, 0, TpGet( TpNMBalance, set, 0, 0f ) ); XMsgSet( r, 1, TpGet( TpNMBalance, set, 0, 0f ) ); XMsgSet( r, 2, speed );
		XMsgSet( r, 3, TpGet( TpNMBalance, set, 0, 0f ) ); XMsgSet( r, 4, TpGet( TpNMBalance, set, 0, 0f ) );
		XMsgSet( r, 6, drag >= 0f ? 1f : 0f ); XMsgSet( r, 7, drag ); XMsgSet( r, 5, 0f );
		XMsgPost( r, MsgPedalLegs, start ? 1f : XUnset );
	}
	/// <summary>meleetask::flinch_point: the attacker's neck, else its place, else the given point.</summary>
	static Vector3 MeleeFlinchPoint( Vector3 vec, bool hasAttacker, Vector3 place, bool hasNeck, Vector3 neck ) => !hasAttacker ? vec : (hasNeck ? neck : place);

	// ---- nm.rs task_* -------------------------------------------------------------------------------------------------
	/// <summary>nm::task_fails: the feedback is a failure of the task's own (HighFall: "HighFal..."; else "balance").
	/// The brain's feedback carries the balancer's failure as FbBalanceLost; highFall's own feedback name isn't in it.</summary>
	bool TaskFails( int r, int task ) => task != TkHighFall && (Feedback[r] & FbBalanceLost) != 0;
	/// <summary>nm::balance_bar.</summary>
	static float BalanceBar( bool player, int kind, float health )
	{
		bool k = kind >= Ki0, h = health > Kv219;
		if ( player || (k && h) ) return 1f;
		if ( (k && !h) || (!k && h) ) return Kv24;
		return -1f;   // None
	}
	/// <summary>nm::balance_set: WEAK under kv0 agility or low health, AGGRESSIVE with a gun, else "*".</summary>
	static int BalanceSet( int agility, float health, bool player, bool gun )
	{
		if ( agility < Ki0 || health < (player ? Kv46 : Kv47) ) return SetWeak;
		return gun ? SetAggressive : SetAny;
	}
	/// <summary>nm::weapon_set (weapon slot codes: 0 other, 1 RIFLE, 2 SNIPER, 3 SHOTGUN).</summary>
	static int WeaponSet( bool melee, bool club, int slot, int agility )
	{
		bool weak = agility < Ki0;
		if ( melee ) return club ? SetMeleeBaseball : SetMelee;
		if ( slot == 1 ) return weak ? SetWeakPowerful : SetPowerful;
		if ( slot == 2 ) return weak ? SetWeakSniper : SetSniper;
		if ( slot == 3 ) return weak ? SetWeakShotgun : SetShotgun;
		return weak ? SetWeak : SetAny;
	}
	/// <summary>nm::relax_period.</summary>
	static float RelaxPeriod( int set, bool dead ) => TpGet( TpNMShotStanding, set, 0, dead ? 0.5f : Kv12 );
	/// <summary>Task::min_time / max_time.</summary>
	static float TaskMinTime( int task ) => task == TkFallDown ? 2f : 1f;
	static float TaskMaxTime( int task ) => task == TkBrace ? Kv27 : Kv31;
	/// <summary>nm::gun_threat_failed: a Shot or Brace task pointing a gun gets a delay (ms) on its failure; -1 None.</summary>
	int GunThreatFailed( int r, int task, bool pointing )
	{
		if ( !((task == TkShot || task == TkBrace) && pointing && TaskFails( r, task )) ) return -1;
		uint s = TaskSeed[r];
		int ms = XRandIntInRange( ref s, Ki40, Ki218 );
		TaskSeed[r] = s;
		return ms;
	}
	/// <summary>nm::finish_82617140 / task_finish_in: when the task is over and what follows (0 none, 1 Blend, 2 Relax,
	/// 3 Climb); push = a car's push for the player. stand: 0 none, 1 boat (rel given), 2 car.</summary>
	static int TaskFinish( int task, float since, float min, float max, float v, float z, bool failed, int fall, float health, bool player,
		int stand, Vector3 rel, Vector3 axis, float mass, bool deepWater, bool dead, bool handL, bool handR, out bool done, out Vector3 push, out bool hasPush )
	{
		done = false; push = new Vector3( 0f, 0f, 0f ); hasPush = false;
		int flags = 0, row = 1;
		bool late = player && since > Kv64;
		if ( task == TkBalance ) flags = Ki54 | ((failed || late) ? 1 : 0);
		else if ( task == TkBrace ) flags = Ki23 | ((failed || late) ? 1 : 0);
		else if ( task == TkFlinch ) flags = Ki104;
		else if ( task == TkFallDown ) flags = fall == 4 || fall == 5 ? Ki104 : Ki23;
		else if ( task == TkHighFall ) flags = (failed && !(handL || handR) ? Ki104 : 0) | (player && since > Kv31 ? 1 : 0);
		else if ( task == TkShot ) flags = Ki217 | (failed ? 1 : 0);
		else if ( task == TkRelax ) { flags = Ki0; row = 0; }
		else if ( task == TkOnFire ) return 0;
		else if ( task == TkScript ) { int nx = max > 0f && since > max ? 1 : 0; done = nx != 0; return nx; }
		else if ( task == TkSit ) { if ( z > Kv84 ) { done = true; return 2; } flags = Ki104; }
		float slow = player ? (row == 0 ? Kv60 : Kv24) : (row == 0 ? Kv78 : Kv60);
		float speed2 = stand == 1 ? Vector3.Dot( rel, rel ) : v * v;
		if ( (flags & 1) != 0 && since > min )
		{
			if ( speed2 < slow * slow )
			{
				done = true;
				return health < Kv46 && !player && (flags & Ki23) != 0 ? 2 : 1;
			}
			if ( stand == 2 && player && since > Kv31 ) { push = axis * mass * Kv25; hasPush = true; }
		}
		float limit = max != 0f && (speed2 < Kv84 || z < 0f) ? max : Kv26;
		if ( since > limit ) { done = true; return 1; }
		if ( dead && !deepWater && (flags & 2) == 0 ) { done = true; return 0; }
		done = (flags & Ki54) != 0 && deepWater;
		return 0;
	}
	/// <summary>nm::task_finish_in's per-task next: Balance relaxes with a hand held, HighFall climbs with both.</summary>
	static int TaskFinishNext( int task, int next, bool done, bool handL, bool handR )
	{
		if ( !done ) return next;
		if ( task == TkBalance ) return handL || handR ? 2 : 1;
		if ( task == TkHighFall && handL && handR ) return 3;
		return next;
	}
	/// <summary>nm::task_end_state on this think's feedback: slot 12 is the balancer's success (FbBalanceSuccess), slot
	/// 20 its event (FbBalanceEvent with value Status.w). -1 None. HighFall's own feedback isn't in the brain's bits.</summary>
	int TaskEndState( int r, int task, bool pastMin, float bar, bool atOnce )
	{
		int fb = Feedback[r];
		if ( (fb & FbBalanceSuccess) != 0 )
		{
			if ( (task == TkShot || task == TkBrace) && pastMin ) return Ki1;
			if ( task == TkFlinch && pastMin ) return 0;
			if ( task == TkBalance && pastMin ) return Ki1;
		}
		if ( (fb & FbBalanceEvent) != 0 && (task == TkBrace || task == TkFlinch || task == TkHighFall || task == TkBalance) )
			if ( pastMin && bar >= 0f && Status[r].w < bar ) return Ki1;
		return -1;
	}

	// ---- PointGun (nm::PointGun: the right arm points the gun, the shot when it's ready) -------------------------------
	/// <summary>[r*2] (fire, bone, start, next), [r*2+1] (started, gang, on, 0).</summary>
	[Buffer( MaxRagdolls * 2 )] public Vector4[] TaskPg;
	/// <summary>PointGun::draw: the bone (0..kv1), the start and next times (ms ranges, in s).</summary>
	void PointGunDraw( int r, bool fire, int t0, int t1, int t2, int t3, bool gang )
	{
		uint s = TaskSeed[r];
		int bone = XRandIntInRange( ref s, 0, Ki1 );
		float start = (float)XRandIntInRange( ref s, t0, t1 ) * Kv134;
		float next = (float)XRandIntInRange( ref s, t2, t3 ) * Kv134;
		TaskSeed[r] = s;
		TaskPg[r * 2] = new Vector4( fire ? 1f : 0f, (float)bone, start, next );
		TaskPg[r * 2 + 1] = new Vector4( 0f, gang ? 1f : 0f, 1f, 0f );
	}
	/// <summary>PointGun::control: after its start delay the arm starts pointing (pointArm with a random twist and
	/// straightness from the Agent's Random), then follows the target.</summary>
	void PointGunControl( int r, float dt, Vector3 target )
	{
		var a = TaskPg[r * 2]; var b = TaskPg[r * 2 + 1];
		if ( b.z < 0.5f ) return;
		a.z -= dt; a.w -= dt;
		if ( b.x < 0.5f && a.z <= 0f )
		{
			bool gang = b.y > 0.5f;
			float lo = gang ? -Kv116 : -Kv214, hi = gang ? Kv60 : Kv215;
			float twist = lo + (hi - lo) * AgentRandomNext( r );
			float straight = Kv18 + Kv60 * AgentRandomNext( r );
			XMsgBegin( r ); XMsgSetV( r, 0, target ); XMsgSet( r, 3, twist ); XMsgSet( r, 4, straight ); XMsgSet( r, 7, -1f );
			XMsgSet( r, 8, 1f ); XMsgSet( r, 10, 1f );
			XMsgPost( r, MsgPointArm, 1f );
			b.x = 1f;
		}
		else { XMsgBegin( r ); XMsgSetV( r, 0, target ); XMsgPost( r, MsgPointArm, XUnset ); }
		TaskPg[r * 2] = a; TaskPg[r * 2 + 1] = b;
	}
	bool PointGunReady( int r ) { var a = TaskPg[r * 2]; return TaskPg[r * 2 + 1].z > 0.5f && a.x > 0.5f && a.w <= 0f && TF( r, TkHealth ) >= Kv26; }
	void PointGunStop( int r )
	{
		if ( TaskPg[r * 2 + 1].x > 0.5f ) XPostStart( r, MsgPointArm, false );
		TaskPg[r * 2 + 1] = new Vector4( 0f, 0f, 0f, 0f );
	}

	// ---- the messages ------------------------------------------------------------------------------------------------
	void TaskMessage( int r, int msg )
	{
		XEnsure( r );
		if ( msg == MsgTaskStop ) { TSF( r, 0, 0f ); return; }
		if ( msg == MsgTaskControl ) { TaskControl( r ); return; }
		int kind = InI( r, 0, 0 );
		TSF( r, 0, (float)kind ); TSF( r, 1, (float)InI( r, 1, SetAny ) ); TSF( r, 2, 0f );
		for ( int k = 3; k < 24; k++ ) TSF( r, k, 0f );
		TSF( r, 20, -1f );
		TSF( r, TkFlags, 0f ); TSF( r, TkHealth, HpHealth( r ) );   // the Hit's health: the ragdoll's own (RagdollBHealth.gs) unless slot 12 gives one
		TaskReadHit( r );
		if ( Given( XIn[r * XSlots + 29] ) ) TaskSeed[r] = (uint)InI( r, 29, 1 );
		TaskOut[r] = new Vector4( 0f, 0f, 0f, 0f );
		TaskStart( r, kind );
	}
	/// <summary>The task's start: nm::task_shot / task_balance / task_flinch / task_catch_fall / task_relax and the
	/// starts of the task objects. Kind params from slot 30: Relax (30 stiffness, 31 damping); RollUpAndRelax (30, 31,
	/// 32 roll ms); OnFire (30 its set); FallDown (30 state, 31..33 dir, 34 height); Pose (30 low, 31 high, 32 table,
	/// 33 clip, 34 looped); Sit (30..32 point, 33..35 seat, 36 clip); Script (30 ms, 31 flag).</summary>
	void TaskStart( int r, int kind )
	{
		int set = TI( r, 1 );
		uint seed = TaskSeed[r];
		if ( kind == TkShot )
		{
			// task_shot: ShotTask::new (at relative to the root), next_hit (start without stopAll) or update(0)
			TSF( r, 5, (float)InI( r, 2, 0 ) );
			TSV( r, 6, InV( r, 3, HitRoot( r ) ) - HitRoot( r ) );
			TSV( r, 9, InV( r, 6, new Vector3( 0f, 0f, 0f ) ) );
			TSV( r, 12, InV( r, 9, new Vector3( 0f, 0f, 0f ) ) );
			bool next = THit( r, HitNext );
			if ( next ) { TaskHold( r ); TSF( r, 3, 1f ); TSF( r, 4, 0f ); ShotStart( r, false ); }
			else ShotUpdate( r );
			// task_shot_msgs: task_look = look ? Some(balance) : None; the blind fire time
			TSF( r, 20, TF( r, 19 ) > 0.5f ? TF( r, 18 ) : -1f );
			var o = TaskOut[r]; o.z = TF( r, 16 ) != 0f ? TF( r, 16 ) * Kv134 : 0f; TaskOut[r] = o;
		}
		else if ( kind == TkBalance )
		{
			// task_balance: stopAllBehaviours, meleetask::balance_start; task_look = Some(true)
			XStopAll( r );
			MeleeBalanceStart( r, set );
			TSF( r, 20, 1f );
		}
		else if ( kind == TkFlinch )
		{
			// task_flinch: a MeleeTask::Flinch update at 0 with the attacker's neck = from (slots 17..19)
			TSF( r, 0, (float)TkMeleeFlinch );
			MeleeUpdate( r, false );
			TSF( r, 0, (float)TkFlinch );
		}
		else if ( kind == TkMeleeBalance || kind == TkMeleeFlinch ) MeleeUpdate( r, false );
		else if ( kind == TkCatchFall )
		{
			// task_catch_fall: catchFall with torso k * kv74, legs k * 0.5, arms k (k = shotBodyStiffness)
			float k = St( r, Kv208 );
			XCatchFall( r, XUnset, k, k * Kv74, k * 0.5f, XUnset, XUnset, 0f );
		}
		else if ( kind == TkRelax )
		{
			// task_relax: body_relax_full(nmrelax::relaxation(stiffness), nmrelax::damping(damping), None, hold pose)
			float d = NmRelaxDamping( In( r, 31, -1f ) );
			AgentBodyRelax( r, NmRelaxRelaxation( In( r, 30, -1f ) ), d, d >= 0f, MaskFb, true );
		}
		else if ( kind == TkExplosion ) TxExplosionStart( r, ref seed );
		else if ( kind == TkOnFire ) { TxOnFireNew( r, InI( r, 30, set ) ); TxOnFireStart( r, ref seed ); }
		else if ( kind == TkFallDown ) TxFallDownStart( r, (uint)InI( r, 30, 0 ), InV( r, 31, AgentForward( r ) ), In( r, 34, 0f ) );
		else if ( kind == TkJumpRoll ) TxJumpRoll( r );
		else if ( kind == TkHighFall ) TxHighFall( r, set, THit( r, HitPlayer ) );
		else if ( kind == TkBrace ) TxBrace( r, set, ref seed, THit( r, HitFewSteps ) );
		else if ( kind == TkRollUpAndRelax ) RollUpAndRelaxNew( r, In( r, 30, -1f ), In( r, 31, -1f ), (uint)InI( r, 32, 0 ) );
		else if ( kind == TkPose ) { PoseNew( r, In( r, 30, 0f ), In( r, 31, 0f ), (uint)InI( r, 32, 0 ), (uint)InI( r, 33, 0 ), InB( r, 34, false ) ); PoseUpdate( r, 0u, ref seed ); }
		else if ( kind == TkSit ) SitNew( r, InV( r, 30, HitRoot( r ) ), InV( r, 33, HitRoot( r ) ), InB( r, 36, false ) );
		else if ( kind == TkScript ) ScriptNew( r, (uint)InI( r, 30, 0 ), InB( r, 31, false ) );
		// the kinds that draw through `ref seed` write it back (the others draw on TaskSeed themselves)
		if ( kind >= TkExplosion && kind <= TkScript ) TaskSeed[r] = seed;
	}
	/// <summary>MsgTaskControl, the game's per-frame inputs. Slot 0 op: 0 the hit (slots 12..28 as MsgTask) and
	/// nm::task_control (the look follows the attacker: head slots 14..16, neck 17..19); 1 explosion (30 vz, 31 near);
	/// 2 onFire (32 burning, 12 health, 13 flags: dying = dead); 3 PointGun (36 op: 1 draw with 37 fire, 38 gang,
	/// 39..42 times in ms; 2 stop; 33..35 its target); 4 pose control (43 step, 44 length, unset: None); 5 sit (20..22
	/// place, 23 has entity, 24..26 head, 27 ped); 6 brace control (20..22 hit point, unset: None, 24..26 place,
	/// 33..35 look, 30 instance); 7 jump roll up (6..8 velocity).</summary>
	void TaskControl( int r )
	{
		int op = InI( r, 0, 0 );
		if ( op == 0 )
		{
			TaskReadHit( r );
			int task = TI( r, 0 );
			bool head = Given( XIn[r * XSlots + 14] ), neck = Given( XIn[r * XSlots + 17] );
			if ( (task == TkShot || task == TkBalance) && head )
			{
				int tl = TI( r, 20 );
				if ( tl == 1 ) TaskBalanceLook( r, TV( r, TkHead ) );
				else if ( tl == 0 ) XQueue( r, MsgShotLook, new Vector4( 0f, 0f, 0f, 0f ), new Vector4( TV( r, TkHead ), 1f ) );
			}
			else if ( task == TkFlinch && neck ) XQueue( r, MsgFlinchAt, new Vector4( 0f, 0f, 0f, 0f ), new Vector4( TV( r, TkNeck ), 1f ) );
			else if ( task == TkRelax ) { float d = NmRelaxDamping( -1f ); AgentBodyRelax( r, NmRelaxRelaxation( -1f ), d, d >= 0f, MaskFb, true ); }
		}
		else if ( op == 1 ) { TSF( r, 50, In( r, 30, 0f ) ); TSF( r, 51, InB( r, 31, false ) ? 1f : 0f ); }
		else if ( op == 2 ) { TSF( r, 52, InB( r, 32, false ) ? 1f : 0f ); TaskReadHit( r ); }
		else if ( op == 3 )
		{
			int pg = InI( r, 36, 0 );
			if ( pg == 1 ) PointGunDraw( r, InB( r, 37, false ), InI( r, 39, 0 ), InI( r, 40, 0 ), InI( r, 41, 0 ), InI( r, 42, 0 ), InB( r, 38, false ) );
			else if ( pg == 2 ) PointGunStop( r );
			if ( Given( XIn[r * XSlots + 33] ) ) TSV( r, 53, InV( r, 33, new Vector3( 0f, 0f, 0f ) ) );
		}
		else if ( op == 4 ) PoseControl( r, In( r, 43, 0f ), In( r, 44, -1f ) );
		else if ( op == 5 )
		{
			TSV( r, 56, InV( r, 20, new Vector3( 0f, 0f, 0f ) ) ); TSF( r, 59, InB( r, 23, false ) ? 1f : 0f );
			TSV( r, 60, InV( r, 24, new Vector3( 0f, 0f, 0f ) ) ); TSF( r, 63, (float)InI( r, 27, -1 ) );
		}
		else if ( op == 6 )
		{
			M34 m = SnapOf( r, CharUp( r ) ).m;
			bool hasHit = Given( XIn[r * XSlots + 20] );
			TxBraceControl( r, m, hasHit, InV( r, 20, new Vector3( 0f, 0f, 0f ) ), InV( r, 24, HitRoot( r ) ), InV( r, 33, HitRoot( r ) ), InI( r, 30, -1 ) );
		}
		else if ( op == 7 ) TxJumpRollUp( r, InV( r, 6, HitVel( r ) ) );
	}

	/// <summary>The game's per-frame task update (once per think, before the outbox flush): ShotTask::update,
	/// MeleeTask::update, Explosion::control, OnFire::update, FallDown::control, RollUpAndRelax::control,
	/// task_pose_start, task_sit, the script task, the PointGun.</summary>
	void TaskTick( int r, float dt )
	{
		XEnsure( r );
		var o = TaskOut[r]; o.x = 0f; TaskOut[r] = o;
		int kind = TI( r, 0 );
		if ( TaskPg[r * 2 + 1].z > 0.5f )
		{
			PointGunControl( r, dt, TV( r, 53 ) );
			if ( PointGunReady( r ) ) { var po = TaskOut[r]; po.x = 1f; TaskOut[r] = po; }
		}
		if ( kind == 0 ) return;
		float now = TF( r, 2 ) + dt * Kv82;
		TSF( r, 2, now );
		uint unow = (uint)now;
		uint seed = TaskSeed[r];
		if ( kind == TkShot ) ShotUpdate( r );
		else if ( kind == TkMeleeBalance || kind == TkMeleeFlinch ) { MeleeFlinchFails( r ); MeleeUpdate( r, TF( r, 23 ) > 0.5f ); }
		else if ( kind == TkFlinch ) MeleeFlinchFails( r );
		else if ( kind == TkExplosion ) TxExplosionControl( r, ref seed, dt, TF( r, 50 ), TF( r, 51 ) > 0.5f );
		else if ( kind == TkOnFire )
		{
			if ( TaskFails( r, TkOnFire ) ) TxOnFireBalanceFailed( r );
			int res = TxOnFireUpdate( r, ref seed, dt, TF( r, 52 ) > 0.5f, TF( r, TkHealth ), THit( r, HitDying ) );
			if ( res >= 0 ) { var oo = TaskOut[r]; oo.y = 1f; oo.w = res == 1 ? 2f : 0f; TaskOut[r] = oo; }
		}
		else if ( kind == TkFallDown )
		{
			if ( TaskFails( r, TkFallDown ) ) TxFallDownBalanceFailed( r );
			TxFallDownControl( r, dt );
		}
		else if ( kind == TkRollUpAndRelax ) RollUpAndRelaxUpdate( r, unow, ref seed, TpGet( 0, SetAny, 0, 0f ), TpGet( 0, SetAny, 0, 0f ), TpGet( 0, SetAny, 0, 0f ) );
		else if ( kind == TkPose ) PoseUpdate( r, unow, ref seed );
		else if ( kind == TkSit ) SitUpdate( r, unow, TF( r, 59 ) > 0.5f, TV( r, 56 ), TV( r, 60 ), TI( r, 63 ) );
		else if ( kind == TkScript )
		{
			uint pedFlags = 0u;
			bool done = ScriptUpdate( r, unow, ref pedFlags );
			if ( done ) { var so = TaskOut[r]; so.y = 1f; TaskOut[r] = so; }
		}
		if ( kind >= TkExplosion && kind <= TkScript ) TaskSeed[r] = seed;
		if ( TaskOut[r].y > 0.5f ) TSF( r, 0, 0f );
	}
}
