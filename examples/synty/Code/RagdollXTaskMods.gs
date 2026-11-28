// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/explosion.rs, onfire.rs, falldown.rs, jumproll.rs, highfall.rs,
// brace.rs: the game side's task modules; nm.rs 2262-2893: the Agent's Explosion / OnFire / FallDown wrappers,
// fall_down_try, task_jump_roll, jump_roll_push, jump_roll_up_time, task_jump_roll_up, task_high_fall, task_brace,
// task_brace_control, and task_finish_in / finish_82617140 as FallDown::update calls them), a reconstruction of GTA
// IV's Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>
/// The task modules: per ragdoll per frame they build the message lists that shottask::apply sends to the agent
/// (msg::send). Here every message goes into the ragdoll's outbox (XMsgPost / XQueue, RagdollXMsg.gs), which the next
/// think drains in order: msg::send's timing is shifted by one think, the order inside a list is kept. FallDown's doll
/// impulses go to PartImpulse (applied on the next physics step).
///
/// TaskParams: Set::read reads tp.get(table, set, name, or) through TpGet(table, set, name, or) (RagdollXTask.gs; no
/// table ships, so it returns `or`). TaskParams is immutable, so reading a value when it is used is Set::read at the
/// task's start. Table codes: TpExplosion "NMExplosion", TpJumpRoll "NMJumpRollFromRoadVehicle", TpOnFire "NMOnFire",
/// TpHFall "NMHFall", TpBrace "NMBrace"; set code SetAny is "*" (the callers pass the other set codes). A name code
/// is the name's position in its table's list:
/// - TpExplosion: 0..26 explosion::NAMES (windmillArmStiffness, windmillBodyStiffness, windmillPeriode,
///   windmillAmplitude, windmillPhase, pedalLegStiffness, pedalRadius, pedalSpeed, pedalOffset, pedalAsymmetry,
///   writheArmStiffness, writheLegStiffness, writheBackStiffness, writheLegPeriod, writheArmPeriod, writheBackPeriod,
///   writheDamping, writheLegAmplitude, writheArmAmplitude, writheBackAmplitude, writheKneeAmplitude,
///   writheElbowAmplitude, rollupStiffness, rollupLegPush, rollupArmReachAmount, rollupArmToSlowDown,
///   rollupAsymmetricalLegs), 27 minPedalTimeInRollUp, 28 maxPedalTimeInRollUp.
/// - TpJumpRoll: 0..3 jumproll::PUSH (velocityMultiplier, velocityMaxMag, initialUpwardsLift, catchFallBodyStiffness),
///   4 timeTillRollUp, 5..16 jumproll::ROLL (rollUpStiffness, rollUpDamping, rollUpForceMag, rollUpAsymmetry,
///   rollUpArmsToSlow, rollUpLegPush, rollUpArmReachLength, rollUpArmReachAmount, rollUpDecayTime, rollUpDecayTarget,
///   rollUpAsymmetricalLegs, zAxisSpinReduction), 17 rollUpUseZeroPose, 18 rollUpSpinInAir.
/// - TpOnFire: 0..23 onfire::NAMES (onFireStumbleLeanAmount, writheStanding{ArmStiffness, ArmDamping, ArmPeriod,
///   ArmAmplitude, ElbowAmplitude, BackStiffness, BackDamping, BackPeriod, BackAmplitude}, writheLying{ArmStiffness,
///   ArmDamping, ArmPeriod, ArmAmplitude, ElbowAmplitude, BackStiffness, BackDamping, BackPeriod, BackAmplitude,
///   LegStiffness, LegDamping, LegPeriod, LegAmplitude, KneeAmplitude}), 24 timePeriodBetweenDirectionRethink,
///   25 rangeOfDirectionVariance.
/// - TpHFall: 0..14 highfall::NAMES (pdStrengthPlayer, pdStrengthAI, hfBodyStiffness, hfBodyDamping, hfCutOffVelocity,
///   hfCatchFallTime, hfArmsUp, hfLegRadius, hfLegAngularSpeed, hfArmPeriod, hfArmAmplitude, hfAimAngle,
///   hfLegSideDistance, hfFowardIKOffset, hfFowardVelCompOnAngle), 15 hfForwardRoll, 16 hfOrientateBodyToFallDirection,
///   17 hfUseZeroPose.
/// - TpBrace: 0..8 brace::F (stayUprightStiffness, braceDistance, braceReachAbsorbtionTime, braceTargetPredictionTime,
///   braceGrabStrength, braceGrabDistance, braceGrabReachAngle, braceGrabHoldTimerL, braceGrabHoldTimerH), 9..12
///   brace::GUN (braceMinTimeBeforeGunThreaten, braceMaxTimeBeforeGunThreaten, braceMinTimeBetweenFireGun,
///   braceMaxTimeBetweenFireGun), 13..19 brace::ARM (bracePointArmTwistL, bracePointArmTwistH,
///   bracePointArmStraightnessL, bracePointArmStraightnessH, braceAimAngleDPThreshold, braceLegStiffness,
///   balanceStepClampScale), 20 braceGrabDontLetGo, 21 braceUseGunThreatening.
///
/// Delirium's world is Z up and faces -Y; the chart is Y up. `.z` heights are XHeight, `with_z(0)` is XHoriz, Vec3::Z
/// is WorldUp(), and component-wise operations (jumproll::push's max / min) run in Delirium's coordinates (TxToD /
/// TxFromD). A part frame's `rotation * Vec3::X / Y / Z` is the part's link-frame axis PartOf(r, k).m.a / b / c.
/// </summary>
public sealed partial class RagdollBrain
{
	// ---- TaskParams codes ------------------------------------------------------------------------------------------
	public const int TpExplosion = 101, TpJumpRoll = 102, TpOnFire = 103, TpHFall = 104, TpBrace = 105;
	const int TpExMinPedal = 27, TpExMaxPedal = 28;
	const int TpJrPush0 = 0, TpJrTimeTillRollUp = 4, TpJrRoll0 = 5, TpJrUseZeroPose = 17, TpJrSpinInAir = 18;
	const int TpJrCatchFallBodyStiffness = 3, TpJrZAxisSpinReduction = 16;
	const int TpOfRethink = 24, TpOfVariance = 25;
	const int TpHfForwardRoll = 15, TpHfOrientate = 16, TpHfUseZeroPose = 17;
	const int TpBrGun0 = 9, TpBrArm0 = 13, TpBrGrabDontLetGo = 20, TpBrUseGunThreatening = 21;

	// ---- coordinates -----------------------------------------------------------------------------------------------
	/// <summary>A chart vector in Delirium's coordinates (x, y, z) = (x, -z, y).</summary>
	static Vector3 TxToD( Vector3 v ) => new Vector3( v.x, -v.z, v.y );
	/// <summary>A Delirium vector in the chart: (x, z, -y).</summary>
	static Vector3 TxFromD( Vector3 d ) => new Vector3( d.x, d.z, -d.y );
	/// <summary>Rust's `f as u32` (saturating, NaN 0).</summary>
	static uint TxU32( float f ) => f > 0f ? (f >= 4294967040f ? 4294967295u : (uint)f) : 0u;
	/// <summary>Rust's `f as i32` (saturating, NaN 0).</summary>
	static int TxI32( float f ) => f > 0f ? (f >= 2147483520f ? 2147483647 : (int)f) : (f < 0f ? (f <= -2147483648f ? -2147483647 - 1 : (int)f) : 0);

	// ---- the bodyWrithe names -> MsgBodyWrithe slots ---------------------------------------------------------------
	/// <summary>onfire::WRITHE (armStiffness, armDamping, armPeriod, armAmplitude, elbowAmplitude, backStiffness,
	/// backDamping, backPeriod, backAmplitude, legStiffness, legDamping, legPeriod, legAmplitude, kneeAmplitude) as
	/// MsgBodyWrithe slots.</summary>
	static readonly int[] TxWritheSlot = { 0, 11, 3, 6, 10, 1, 12, 4, 7, 2, 13, 5, 8, 9 };
	/// <summary>Explosion's writhe names (armStiffness, legStiffness, backStiffness, legPeriod, armPeriod, backPeriod)
	/// as slots.</summary>
	static readonly int[] TxExWritheA = { 0, 2, 1, 5, 3, 4 };
	/// <summary>Explosion's (legAmplitude, armAmplitude, backAmplitude, kneeAmplitude, elbowAmplitude) as slots.</summary>
	static readonly int[] TxExWritheB = { 8, 6, 7, 9, 10 };

	// =================================================================================================================
	// explosion.rs
	// =================================================================================================================

	/// <summary>explosion::MASS.</summary>
	static float TxExplosionMass() => Kv102;

	/// <summary>delirium_data::pedbodies::PARTS[k]: (z, half, core, round).</summary>
	static Vector4 TxPedBody( int k ) => k == 0 ? new Vector4( 0.085f, 1.27f * 0.5f, 0.15f, 0.1f )
		: (k == 1 ? new Vector4( -0.875f, 0.65f * 0.5f, 0f, 0.1f )
		: (k == 2 ? new Vector4( 0.085f, 0.97f * 0.5f, 0f, 0.25f ) : new Vector4( -0.55f, 0.3f * 0.5f, 0.15f, 0.1f )));
	/// <summary>ragdoll::ped_parts()[k] as compositebox rows (x_axis, y_axis, z_axis, at) in Delirium's coordinates: parts
	/// 0 and 3 identity, the others `upright` (cols X, (0, cos, sin), (0, -sin, cos) of pi/2, f64 cos / sin).</summary>
	static Vector3 TxPedRow( int k, int i )
	{
		bool curved = k == 0 || k == 3;
		// (f64 cos(pi/2), sin(pi/2)) as f32
		float c = 6.123234e-17f, s = 1f;
		if ( i == 3 ) return new Vector3( 0f, 0f, TxPedBody( k ).x );
		if ( i == 0 ) return new Vector3( 1f, 0f, 0f );
		if ( curved ) return i == 1 ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f );
		return i == 1 ? new Vector3( 0f, c, s ) : new Vector3( 0f, -s, c );
	}
	/// <summary>ped_parts()[k]'s half extent (hi = half, lo = -half).</summary>
	static Vector3 TxPedHalf( int k )
	{
		var q = TxPedBody( k );
		if ( k == 0 || k == 3 ) return new Vector3( q.z + q.w, q.z + q.w, q.y + q.w );
		return new Vector3( q.w, q.y + q.w, q.w );
	}
	static float TxC( Vector3 v, int i ) => i == 0 ? v.x : (i == 1 ? v.y : v.z);
	static Vector3 TxSetC( Vector3 v, int i, float x ) { if ( i == 0 ) v.x = x; else if ( i == 1 ) v.y = x; else v.z = x; return v; }
	/// <summary>compositebox's vmax / vmin (the -0 / +0 bit tie-break is dropped: the radius only reads squares).</summary>
	static float TxVmax( float p, float q ) => p > q ? p : q;
	static float TxVmin( float p, float q ) => p < q ? p : q;
	/// <summary>explosion::ped_bound_radius: compositebox::extents(ped_parts boxes, rows, rows).bound.radius (vmsum3 /
	/// vmsum4 are f64 sums in the reference, f32 here).</summary>
	static float TxPedBoundRadius()
	{
		var mn = new Vector3( 3.40282347e38f, 3.40282347e38f, 3.40282347e38f );
		var mx = new Vector3( -3.40282347e38f, -3.40282347e38f, -3.40282347e38f );
		for ( int ii = 0; ii < 4; ii++ )
		{
			int k = 3 - ii;
			var high = TxPedHalf( k ); var low = -high;
			// cur == last: d = l[3] - c[3] = 0, r[a][j] = l[a] . c[j], t[j] = d . c[j]
			var d = TxPedRow( k, 3 ) - TxPedRow( k, 3 );
			var mid = (low + high) * 0.5f;
			var half = high - mid;
			var hi = new Vector3( 0f, 0f, 0f ); var lo = new Vector3( 0f, 0f, 0f );
			for ( int j = 0; j < 3; j++ )
			{
				float r0 = Vector3.Dot( TxPedRow( k, 0 ), TxPedRow( k, j ) );
				float r1 = Vector3.Dot( TxPedRow( k, 1 ), TxPedRow( k, j ) );
				float r2 = Vector3.Dot( TxPedRow( k, 2 ), TxPedRow( k, j ) );
				float t = Vector3.Dot( d, TxPedRow( k, j ) );
				float p = mid.x * r0 + mid.y * r1 + mid.z * r2 + t;
				float e = half.x * MathF.Abs( r0 ) + half.y * MathF.Abs( r1 ) + half.z * MathF.Abs( r2 );
				hi = TxSetC( hi, j, TxVmax( TxC( half, j ) + TxC( mid, j ), e + p ) );
				lo = TxSetC( lo, j, TxVmin( TxC( mid, j ) - TxC( half, j ), p - e ) );
			}
			var mid2 = (lo + hi) * 0.5f;
			var half2 = hi - mid2;
			for ( int jj = 0; jj < 3; jj++ )
			{
				var c0 = TxPedRow( k, 0 ); var c1 = TxPedRow( k, 1 ); var c2 = TxPedRow( k, 2 ); var c3 = TxPedRow( k, 3 );
				float w = mid2.x * TxC( c0, jj ) + mid2.y * TxC( c1, jj ) + mid2.z * TxC( c2, jj ) + TxC( c3, jj );
				float e2 = half2.x * MathF.Abs( TxC( c0, jj ) ) + half2.y * MathF.Abs( TxC( c1, jj ) ) + half2.z * MathF.Abs( TxC( c2, jj ) );
				mn = TxSetC( mn, jj, TxVmin( TxC( mn, jj ), w - e2 ) );
				mx = TxSetC( mx, jj, TxVmax( TxC( mx, jj ), e2 + w ) );
			}
		}
		var centroid = (mx + mn) * 0.5f;
		var o = mx - centroid;
		return MathF.Sqrt( o.z * o.z + o.y * o.y + o.x * o.x );
	}

	/// <summary>delirium_data::damage::Explosion::ragdoll_push.</summary>
	static float TxBlastRagdollPush( float force, float ragdoll, float area, float closing, float mass )
		=> closing <= 0f ? 0f : MathF.Min( force * area * closing * closing * Kv60 * ragdoll, mass * Kv25 );
	/// <summary>explosion::push(b, c, spine2, clavicle, vel, speed, radius) (always Some): the blast's fields as
	/// parameters (force, ragdoll, directed[0], dir: hasDir / bdir). Out: the impulse / kv103, the clavicle point, the
	/// shove there, strength * test.</summary>
	static void TxExplosionPush( float force, float ragdoll, float directed0, bool hasDir, Vector3 bdir, Vector3 c, Vector3 spine2, Vector3 clavicle,
		Vector3 vel, float speed, float radius, out Vector3 impulse, out Vector3 at, out Vector3 shove, out float strengthOut )
	{
		var dir = VNorm( spine2 - c );
		bool directed = hasDir && directed0 > 0f;
		if ( directed ) dir = VNorm( dir * (1f - Kv24) + bdir * Kv24 );
		float closing = speed - Vector3.Dot( vel, dir );
		float area = radius * radius * 6.28318531f;
		float strength;
		if ( !directed ) strength = TxBlastRagdollPush( force, ragdoll, area, closing, TxExplosionMass() );
		else if ( closing <= 0f ) strength = 0f;
		else strength = MathF.Min( force * area * closing * closing * Kv60 * Kv38 * ragdoll, TxExplosionMass() * Kv25 );
		float dz = XHeight( dir );
		if ( dz > 0f ) dir = XWithHeight( dir, MathF.Min( dz + Kv24, 1f ) );
		var j = dir * strength;
		float sh = directed ? Kv31 : Kv64;
		float test = directed ? Kv31 : 1f;
		impulse = j / Kv103;
		at = clavicle;
		shove = VNorm( clavicle - c ) * j.Length * sh;
		strengthOut = strength * test;
	}

	// explosion::Set (read through TpGet when used)
	float TxExF( int i ) => TpGet( TpExplosion, SetAny, i, 0f );
	int TxExPedal( int i ) => TxI32( TpGet( TpExplosion, SetAny, i == 0 ? TpExMinPedal : TpExMaxPedal, 0f ) );
	float TxExCatch( int i ) => TpGet( TpJumpRoll, SetAny, i == 0 ? TpJrCatchFallBodyStiffness : TpJrZAxisSpinReduction, 0f );

	// explosion::Explosion + nm::Explosion: TxExU 0 started (0/1), 1 t0, 2 state, 3 pedal (i32 bits), 4 catch; TxExMs ms
	const int TxExN = 5;
	[Buffer( MaxRagdolls * TxExN )] public uint[] TxExU;
	[Buffer( MaxRagdolls )] public float[] TxExMs;

	/// <summary>explosion's coin: rand.next() &lt; kv49.</summary>
	static bool TxCoin( ref uint seed ) => GbRandNext( ref seed ) < (uint)Ki49;

	/// <summary>explosion::pedal_legs(set, back).</summary>
	void TxExPedalLegs( int r, bool back )
	{
		XMsgBegin( r );
		XMsgSetB( r, 5, back ); XMsgSet( r, 0, TxExF( Ki2 ) ); XMsgSetB( r, 8, true ); XMsgSetB( r, 9, true );
		XMsgSet( r, 1, TxExF( Ki6 ) ); XMsgSet( r, 2, TxExF( Ki22 ) ); XMsgSet( r, 3, TxExF( Ki23 ) );
		XMsgSet( r, 4, TxExF( Ki104 ) ); XMsgSetB( r, 6, false );
		XMsgPost( r, MsgPedalLegs, 1f );
	}

	/// <summary>nm::Explosion::start: a new task (Explosion::default, Set::read, ms 0), then control(dt 0, vz 0, far).</summary>
	void TxExplosionStart( int r, ref uint seed )
	{
		for ( int k = 0; k < TxExN; k++ ) TxExU[r * TxExN + k] = 0u;
		TxExMs[r] = 0f;
		TxExplosionControl( r, ref seed, 0f, 0f, false );
	}
	/// <summary>nm::Explosion::state.</summary>
	uint TxExplosionState( int r ) => TxExU[r * TxExN + 2];
	/// <summary>nm::Explosion::control: ms += dt * kv82, then Explosion::update(set, rand, ms as u32, vz, near).</summary>
	void TxExplosionControl( int r, ref uint seed, float dt, float vz, bool near )
	{
		TxExMs[r] += dt * Kv82;
		uint now = TxU32( TxExMs[r] );
		int o = r * TxExN;
		if ( TxExU[o] == 0u )
		{
			TxExU[o] = 1u; TxExU[o + 1] = now;
			XStopAll( r );
			TxExStartTask( r, ref seed );
		}
		else TxExControlTask( r, now, TxExU[o + 1], vz, near );
	}
	/// <summary>Explosion::start.</summary>
	void TxExStartTask( int r, ref uint seed )
	{
		int o = r * TxExN;
		bool roll = TxCoin( ref seed );
		bool writhe = TxCoin( ref seed );
		TxExU[o + 4] = TxCoin( ref seed ) ? 1u : 0u;
		TxExU[o + 3] = (uint)XRandIntInRange( ref seed, TxExPedal( 0 ), TxExPedal( 1 ) );
		if ( roll )
		{
			TxExPedalLegs( r, TxCoin( ref seed ) );
			XMsgBegin( r );
			XMsgSet( r, 5, (float)MaskFb ); XMsgSet( r, 0, TxExF( Ki105 ) ); XMsgSet( r, 1, TxExF( Ki106 ) );
			XMsgSet( r, 2, TxExF( Ki107 ) ); XMsgSet( r, 3, TxExF( Ki108 ) ); XMsgSet( r, 4, TxExF( Ki109 ) );
			XMsgPost( r, MsgBodyRollUp, 1f );
			TxExU[o + 2] = 2u;
		}
		else if ( writhe )
		{
			XMsgBegin( r );
			// ["armStiffness", "legStiffness", "backStiffness", "legPeriod", "armPeriod", "backPeriod"] zip f[kv81..kv54]
			for ( int i = 0; i < 6; i++ ) { if ( Ki81 + i < Ki54 ) XMsgSet( r, TxExWritheA[i], TxExF( Ki81 + i ) ); }
			// legDamping, armDamping, backDamping = f[kv54]
			XMsgSet( r, 13, TxExF( Ki54 ) ); XMsgSet( r, 11, TxExF( Ki54 ) ); XMsgSet( r, 12, TxExF( Ki54 ) );
			// ["legAmplitude", "armAmplitude", "backAmplitude", "kneeAmplitude", "elbowAmplitude"] zip f[kv110..kv105]
			for ( int i2 = 0; i2 < 5; i2++ ) { if ( Ki110 + i2 < Ki105 ) XMsgSet( r, TxExWritheB[i2], TxExF( Ki110 + i2 ) ); }
			XMsgSet( r, 15, (float)MaskFb ); XMsgSetB( r, 14, false );
			XMsgPost( r, MsgBodyWrithe, 1f );
			TxExU[o + 2] = 1u;
		}
		else
		{
			XMsgBegin( r );
			XMsgSet( r, 0, TxExF( 0 ) ); XMsgSet( r, 1, TxExF( 1 ) ); XMsgSet( r, 2, TxExF( 2 ) );
			XMsgSet( r, 3, TxExF( Ki0 ) ); XMsgSet( r, 4, TxExF( Ki1 ) ); XMsgSetB( r, 5, true );
			XMsgPost( r, MsgArmsWindmillAdaptive, 1f );
			TxExPedalLegs( r, TxCoin( ref seed ) );
			TxExU[o + 2] = 0u;
		}
	}
	/// <summary>Explosion::control.</summary>
	void TxExControlTask( int r, uint now, uint t0, float vz, bool near )
	{
		int o = r * TxExN;
		if ( TxExU[o + 2] < (uint)Ki0 && vz < -Kv65 && near )
		{
			if ( TxExU[o + 4] != 0u )
			{
				float k = TxExCatch( 0 ), spin = TxExCatch( 1 );
				XStopAll( r );
				XCatchFall( r, XUnset, k, k, k, XUnset, XUnset, spin );
				TxExU[o + 2] = (uint)Ki1;
			}
			else
			{
				XPostStart( r, MsgPedalLegs, false );
				TxExU[o + 2] = (uint)Ki0;
			}
		}
		int pedal = (int)TxExU[o + 3];
		if ( TxExU[o + 2] == 2u && pedal > 0 && now > t0 + (uint)pedal )
		{
			XPostStart( r, MsgPedalLegs, false );
			TxExU[o + 2] = (uint)Ki0;
		}
	}

	// =================================================================================================================
	// onfire.rs
	// =================================================================================================================

	// onfire::OnFire + nm::OnFire: TxOfU 0 min, 1 max, 2 started (0/1), 3 t0, 4 flags, 5 free, 6 lying, 7 rethink,
	// 8 roll, 9 set code, 10 params read (Set::read ran: before it, Set::default's zeros); TxOfF (lean, dir); TxOfMs ms
	const int TxOfN = 11;
	[Buffer( MaxRagdolls * TxOfN )] public uint[] TxOfU;
	[Buffer( MaxRagdolls )] public Vector4[] TxOfF;
	[Buffer( MaxRagdolls )] public float[] TxOfMs;
	uint TxOf( int r, int k ) => TxOfU[r * TxOfN + k];
	void TxSetOf( int r, int k, uint v ) { TxOfU[r * TxOfN + k] = v; }

	/// <summary>onfire::Set: f[i] (i 0..23), rethink (as u32), variance.</summary>
	float TxOfP( int r, int i ) => TxOf( r, 10 ) != 0u ? TpGet( TpOnFire, (int)TxOf( r, 9 ), i, 0f ) : 0f;
	uint TxOfRethinkP( int r ) => TxU32( TxOfP( r, TpOfRethink ) );

	/// <summary>onfire::heading: fwd without its height, or side when that is too short, normalised.</summary>
	static Vector3 TxOfHeading( Vector3 side, Vector3 fwd )
	{
		var d = XHoriz( fwd );
		if ( !(Vector3.Dot( d, d ) > Kv51) ) d = XHoriz( side );
		return VNorm( d );
	}

	/// <summary>nm::OnFire::new(set): OnFire::new(kv41, kv216, kv24, None), ms kv82.</summary>
	void TxOnFireNew( int r, int set )
	{
		TxSetOf( r, 0, (uint)Ki41 ); TxSetOf( r, 1, (uint)Ki216 ); TxSetOf( r, 2, 0u ); TxSetOf( r, 3, 0u ); TxSetOf( r, 4, 0u );
		TxSetOf( r, 5, 1u ); TxSetOf( r, 6, 0u ); TxSetOf( r, 7, 0u ); TxSetOf( r, 8, 0u ); TxSetOf( r, 9, (uint)set ); TxSetOf( r, 10, 0u );
		TxOfF[r] = new Vector4( Kv24, 0f, 0f, 0f );
		TxOfMs[r] = Kv82;
	}
	/// <summary>nm::OnFire::start: Set::read, then step(burning false, health kv15, dead false).</summary>
	void TxOnFireStart( int r, ref uint seed )
	{
		TxSetOf( r, 10, 1u );
		TxOnFireStep( r, ref seed, false, Kv15, false );
	}
	bool TxOnFireLying( int r ) => TxOf( r, 6 ) != 0u;
	/// <summary>nm::OnFire::balance_failed: feedback("balance").</summary>
	void TxOnFireBalanceFailed( int r ) { TxSetOf( r, 4, TxOf( r, 4 ) | 2u ); TxSetOf( r, 6, 1u ); }
	/// <summary>nm::OnFire::update: ms += dt * kv82, then step. -1 None, 0 Some(false) (blend), 1 Some(true) (relax).</summary>
	int TxOnFireUpdate( int r, ref uint seed, float dt, bool burning, float health, bool dead )
	{
		TxOfMs[r] += dt * Kv82;
		return TxOnFireStep( r, ref seed, burning, health, dead );
	}
	/// <summary>nm::OnFire::step: the Ped from part 0's frame (side r*X, fwd r*Y), the com velocity; OnFire::update;
	/// s.done.then_some(next == Relax). Step.activity (kv564) is dropped by the reference's step as well.</summary>
	int TxOnFireStep( int r, ref uint seed, bool burning, float health, bool dead )
	{
		var f0 = PartOf( r, 0 ).m;
		Vector3 com, vel; ComOf( r, out com, out vel );
		uint now = TxU32( TxOfMs[r] );
		// OnFire::update
		if ( TxOf( r, 2 ) == 0u )
		{
			TxSetOf( r, 2, 1u ); TxSetOf( r, 3, now );
			XStopAll( r );
			TxOfStartTask( r, ref seed, f0.a, f0.b, now );
			return -1;
		}
		TxOfControl( r, ref seed, f0.a, f0.b );
		int next;
		bool done = TxOfFinish( r, ref seed, f0.a, f0.b, vel, health, dead, burning, false, false, now, TxOf( r, 3 ), out next );
		if ( !done ) return -1;
		return next == 1 ? 1 : 0;
	}
	/// <summary>OnFire::start.</summary>
	void TxOfStartTask( int r, ref uint seed, Vector3 side, Vector3 fwd, uint now )
	{
		XBalanceBegin( r ); XBalancePost( r, XUnset );
		XMsgBegin( r );
		// WRITHE[..kv104] zip f[1..kv81]
		for ( int i = 0; i < 14; i++ ) { if ( i < Ki104 && 1 + i < Ki81 ) XMsgSet( r, TxWritheSlot[i], TxOfP( r, 1 + i ) ); }
		XMsgSet( r, 15, (float)MaskUb );
		XMsgPost( r, MsgBodyWrithe, 1f );
		TxSetOf( r, 4, TxOf( r, 4 ) | 1u );
		if ( TxOf( r, 5 ) != 0u ) TxSetOf( r, 7, now + TxOfRethinkP( r ) );
		TxOfControl( r, ref seed, side, fwd );
	}
	/// <summary>OnFire::control.</summary>
	void TxOfControl( int r, ref uint seed, Vector3 side, Vector3 fwd )
	{
		uint flags = TxOf( r, 4 );
		var lf = TxOfF[r];
		if ( (flags & 2u) != 0u )
		{
			TxSetOf( r, 4, flags & ~(uint)Ki0 );
			XBalanceStop( r );
			XMsgBegin( r );
			// WRITHE zip f[kv81..kv107]
			for ( int i = 0; i < 14; i++ ) { if ( Ki81 + i < Ki107 ) XMsgSet( r, TxWritheSlot[i], TxOfP( r, Ki81 + i ) ); }
			XMsgSet( r, 15, (float)MaskFb );
			XMsgSetB( r, 14, (GbRandNext( ref seed ) & (uint)Ki0) != 0u );
			XMsgPost( r, MsgBodyWrithe, 1f );
		}
		else if ( !(lf.x < 0f) && (flags & 1u) != 0u )
		{
			if ( lf.x == 0f ) lf.x = TxOfP( r, 0 );
			if ( lf.y == 0f && lf.z == 0f && lf.w == 0f )
			{
				var h = TxOfHeading( side, fwd );
				lf.y = h.x; lf.z = h.y; lf.w = h.z;
			}
			TxOfF[r] = lf;
			// "leanInDirection start=true applyAsForce=false dir leanAmount"
			XLean( r, new Vector3( lf.y, lf.z, lf.w ), lf.x );
		}
	}
	/// <summary>OnFire::finish: (done, next) with next 1 Relax, 0 Blend, -1 None.</summary>
	bool TxOfFinish( int r, ref uint seed, Vector3 side, Vector3 fwd, Vector3 v, float health, bool dying, bool burning, bool noLie, bool player,
		uint now, uint t0, out int next )
	{
		next = -1;
		bool dead = !(health > 0f) && dying;
		bool pastMin = now > t0 + TxOf( r, 0 );
		if ( dead || !burning && pastMin )
		{
			next = dead || (TxOf( r, 4 ) & 2u) != 0u ? 1 : 0;
			return true;
		}
		float still = player ? Kv24 : Kv60;
		if ( pastMin && v.x * v.x + (v.y * v.y + v.z * v.z) < still * still && !noLie )
		{
			if ( TxOf( r, 4 ) == 1u ) { TxSetOf( r, 4, (uint)Ki0 ); TxSetOf( r, 6, 1u ); }
			else if ( !burning || health < Kv25 ) { next = 1; return true; }
		}
		uint max = TxOf( r, 1 );
		if ( (TxOf( r, 4 ) & 2u) != 0u )
		{
			if ( max != 0u && now > t0 + max ) { next = 1; return true; }
		}
		else if ( max != 0u && now > t0 + (max - max / (uint)Ki2) )
		{
			TxSetOf( r, 4, TxOf( r, 4 ) | 2u ); TxSetOf( r, 6, 1u );
		}
		if ( TxOf( r, 5 ) != 0u && TxOf( r, 7 ) != 0u && (TxOf( r, 4 ) & 1u) != 0u && now > TxOf( r, 7 ) )
		{
			TxSetOf( r, 7, TxOfRethinkP( r ) + now );
			float half = TxOfP( r, TpOfVariance ) * Kv565 * 0.5f;
			// the rotation about Delirium's Z, in Delirium's coordinates
			var d = TxToD( TxOfHeading( side, fwd ) );
			float a = GbRandFloatInRange( ref seed, 0f - half, half );
			float sn = MathF.Sin( a ), cs = MathF.Cos( a );
			var nd = TxFromD( new Vector3( d.x * cs - d.y * sn, d.y * cs + d.x * sn, d.z ) );
			var lf = TxOfF[r];
			TxOfF[r] = new Vector4( lf.x, nd.x, nd.y, nd.z );
			// "leanInDirection dir" (one-shot: leanAmount and applyAsForce reset to Lean::default, kv60 / false)
			XLean( r, nd, Kv60 );
		}
		if ( TxOf( r, 8 ) == 0u )
		{
			if ( TxOf( r, 6 ) != 0u && XRandIntInRange( ref seed, 0, Ki566 ) < Ki40 )
			{
				TxSetOf( r, 8, (uint)XRandIntInRange( ref seed, Ki40, Ki218 ) + now );
				XMsgBegin( r ); XMsgSet( r, 15, (float)MaskLb ); XMsgPost( r, MsgBodyWrithe, XUnset );
				XMsgBegin( r );
				XMsgSet( r, 5, (float)MaskUb ); XMsgSet( r, 0, Kv201 ); XMsgSet( r, 2, Kv12 ); XMsgSet( r, 3, 0f );
				XMsgPost( r, MsgBodyRollUp, 1f );
			}
		}
		else if ( now > TxOf( r, 8 ) )
		{
			XMsgBegin( r ); XMsgSet( r, 15, (float)MaskFb ); XMsgPost( r, MsgBodyWrithe, XUnset );
			XPostStart( r, MsgBodyRollUp, false );
			TxSetOf( r, 8, 0u );
		}
		return false;
	}

	// =================================================================================================================
	// falldown.rs (+ nm::FallDown, fall_down_try, task_finish_in for Task::FallDown)
	// =================================================================================================================

	// TxFdU: 0 state, 1 stage, 2 pushed, 3 started (0/1), 4 t0, 5 health_one (nm), 6 done, 7 next + 1 (0 None, 1 Blend,
	// 2 Relax) of the last update; TxFdF: [0] (dir, height), [1] (spine_z, ms, 0, 0)
	const int TxFdN = 8;
	[Buffer( MaxRagdolls * TxFdN )] public uint[] TxFdU;
	[Buffer( MaxRagdolls * 2 )] public Vector4[] TxFdF;
	uint TxFd( int r, int k ) => TxFdU[r * TxFdN + k];
	void TxSetFd( int r, int k, uint v ) { TxFdU[r * TxFdN + k] = v; }

	/// <summary>falldown::facing: how much the spine's Z axis (flattened, negated, nrm_or_y) points along d, 0..1.</summary>
	static float TxFdFacing( Vector3 spineZ, Vector3 d )
	{
		var n = NrmOrY( -XHoriz( spineZ ) );
		return (Vector3.Dot( n, d ) + 1f) * 0.5f;
	}

	/// <summary>nm::fall_down_try with the world's answers as parameters (the GPU has no world.cast / ground_stairs):
	/// the caller casts from TxFallDownTryFrom(root) along TxFallDownTryDir(rr) for 2 m (wallHit), runs ground_stairs at
	/// from + dir * 2 within kv84 (hasGround, ground height, stairs), and casts from from - up * kv116 along dir for 2 m
	/// (lowHit). Returns the state (kv2 / kv1 / kv6) or 0xFFFFFFFF for None; dir and height out.</summary>
	uint TxFallDownTry( Vector3 root, float rr, bool wallHit, bool hasGround, float ground, bool stairs, bool lowHit, out Vector3 dir, out float height )
	{
		dir = TxFallDownTryDir( rr );
		height = 0f;
		if ( wallHit ) return 0xFFFFFFFFu;
		var from = TxFallDownTryFrom( root );
		var end = from + dir * 2f;
		float z = XHeight( root );
		uint state;
		if ( lowHit && (!hasGround || ground < z - 1f - 0.5f) ) state = (uint)Ki2;
		else if ( !hasGround ) state = (uint)Ki1;
		else if ( ground < z - 1f - 2f || stairs && ground < z - 2f ) state = (uint)Ki6;
		else return 0xFFFFFFFFu;
		height = hasGround && state != 6u ? ground : XHeight( end ) - Kv84;
		return state;
	}
	/// <summary>fall_down_try's direction: a = -pi + tau r, Vec3::new(-sin a, cos a, 0) in the chart.</summary>
	static Vector3 TxFallDownTryDir( float rr )
	{
		float a = -3.14159265f + 6.28318531f * rr;
		return TxFromD( new Vector3( -MathF.Sin( a ), MathF.Cos( a ), 0f ) );
	}
	/// <summary>fall_down_try's cast origin: root + Z * kv60.</summary>
	static Vector3 TxFallDownTryFrom( Vector3 root ) => root + WorldUp() * Kv60;

	/// <summary>nm::FallDown::start: FallDown::new(state, dir, height), ms kv82, then step(dt 0).</summary>
	void TxFallDownStart( int r, uint state, Vector3 dir, float height )
	{
		for ( int k = 0; k < TxFdN; k++ ) TxSetFd( r, k, 0u );
		TxSetFd( r, 0, state );
		TxFdF[r * 2] = new Vector4( dir, height );
		TxFdF[r * 2 + 1] = new Vector4( 0f, Kv82, 0f, 0f );
		TxFdStep( r, 0f );
	}
	/// <summary>nm::FallDown::balance_failed: feedback("balance", ms as u32).</summary>
	void TxFallDownBalanceFailed( int r ) { TxSetFd( r, 2, TxU32( TxFdF[r * 2 + 1].y ) ); }
	/// <summary>nm::FallDown::control: ms += dt * kv82, then step(dt).</summary>
	void TxFallDownControl( int r, float dt )
	{
		var g = TxFdF[r * 2 + 1];
		g.y += dt * Kv82;
		TxFdF[r * 2 + 1] = g;
		TxFdStep( r, dt );
	}
	bool TxFallDownRelaxed( int r ) => TxFd( r, 1 ) == (uint)Ki2;
	uint TxFallDownStage( int r ) => TxFd( r, 1 );
	bool TxFallDownHealthOne( int r ) => TxFd( r, 5 ) != 0u;
	/// <summary>The last update's task_finish_in (done, next + 1); nm::FallDown::step drops them, the reference's
	/// FallDown wrapper exposes neither.</summary>
	uint TxFallDownFinished( int r ) => TxFd( r, 6 ) != 0u ? TxFd( r, 7 ) : 0u;

	/// <summary>A falldown Push applied as nm::FallDown::step does: a.doll.impulse(part, pos + at, impulse ? v : v * dt).
	/// Every push's point is its part's own frame translation (b6 / b10 / b12 / root), which is Ragdoll::centre(k), so
	/// the impulse at the part's centre (AddPartImpulse) is the reference's impulse exactly.</summary>
	void TxFdPush( int r, int part, Vector3 v, bool impulse, float dt ) { AddPartImpulse( r, part, impulse ? v : v * dt ); }

	/// <summary>nm::FallDown::step: the Ped (spine = part kv22's frame axes and centre, b6 / b10 / b12 the part centres,
	/// pos the root, the doll's mass and com velocity, health kv15, the rest Default), FallDown::update, health_one |=,
	/// the pushes.</summary>
	void TxFdStep( int r, float dt )
	{
		var sp = PartOf( r, Ki22 ).m;
		var spineZ = sp.c;
		float spineH = XHeight( PPos( r, Ki22 ) );
		var pos = PPos( r, 0 );
		float mass = BodyMass();
		Vector3 com, vel; ComOf( r, out com, out vel );
		uint now = TxU32( TxFdF[r * 2 + 1].y );
		// FallDown::update
		if ( TxFd( r, 3 ) == 0u )
		{
			TxSetFd( r, 3, 1u ); TxSetFd( r, 4, now );
			XStopAll( r );
			TxFdStartTask( r, spineZ, spineH, mass, dt );
			return;
		}
		bool healthOne = TxFdControl( r, spineZ, spineH, pos, mass, now, TxFd( r, 4 ), dt );
		// task_finish_in(Task::FallDown, (now - t0) / kv82, [2, kv31], |vel|, pos.z, false, stage, health, player,
		// Ground { stand: None, deep_water: false, dead: false, fall_state: state })
		bool done; int next;
		bool hOne = TxFinishFallDown( (float)(now - TxFd( r, 4 )) / Kv82, 2f, Kv31, vel.Length, XHeight( pos ), TxFd( r, 1 ), Kv15, false,
			false, false, TxFd( r, 0 ), out done, out next );
		TxSetFd( r, 6, done ? 1u : 0u ); TxSetFd( r, 7, (uint)(next + 1) );
		if ( healthOne || hOne ) TxSetFd( r, 5, 1u );
	}
	/// <summary>FallDown::start.</summary>
	void TxFdStartTask( int r, Vector3 spineZ, float spineH, float mass, float dt )
	{
		uint state = TxFd( r, 0 );
		var df = TxFdF[r * 2];
		var dir = df.xyz;
		bool roll = state == 2u || state == 6u, wall = state == 1u || state == 5u;
		float f = TxFdFacing( spineZ, dir );
		// "bodyBalance start=true maxSteps"
		XBalanceBegin( r ); XMsgSet( r, 35, (float)(roll ? Ki2 : Ki81) ); XBalancePost( r, XUnset );
		// "configureBalance start=true balanceAbortThreshold stepClampScale" (p = (stepHeight, legStiffness, abort, clamp); 0 keeps)
		XQueue( r, MsgConfigureBalance, new Vector4( 0f, 0f, roll ? Kv74 : Kv132, Kv119 ), new Vector4( 0f, 0f, 0f, 0f ) );
		float lean = (wall ? Kv17 : Kv10) * f + (1f - f) * Kv17;
		// "leanInDirection start=true dir leanAmount applyAsForce=false"
		XLean( r, dir, lean );
		if ( wall )
		{
			// "fallOverWall start=true magOfForce maxDistanceFromPelToHitPoint"
			XMsgBegin( r ); XMsgSet( r, 8, Kv9 ); XMsgSet( r, 11, Kv17 ); XMsgPost( r, MsgFallOverWall, 1f );
		}
		float k = mass * (((1f - f) + f) * Kv119);
		TxFdPush( r, Ki81, dir * k, true, dt );
		var g = TxFdF[r * 2 + 1];
		g.x = spineH;
		TxFdF[r * 2 + 1] = g;
		TxSetFd( r, 2, 0u ); TxSetFd( r, 1, 1u );
	}
	/// <summary>FallDown::control; returns Step.health_one. (Step.sink, state &gt; kv0 and stage &lt; kv2, is dropped by
	/// nm::FallDown::step as in the reference.)</summary>
	bool TxFdControl( int r, Vector3 spineZ, float spineH, Vector3 pos, float mass, uint now, uint t0, float dt )
	{
		uint state = TxFd( r, 0 ), stage = TxFd( r, 1 );
		var df = TxFdF[r * 2];
		var d = df.xyz;
		bool healthOne = false;
		bool ledge = stage == (uint)Ki1 && XHeight( pos ) < df.w + 1f;
		if ( stage == 2u || ledge )
		{
			// "bodyRelax start=true relaxation=kv147" (one-shot: mask None = every joint, damping None, holdPose false)
			XQueue( r, MsgBodyRelax, new Vector4( Kv147, -1f, (float)MaskFb, 0f ), new Vector4( 0f, 0f, 0f, 0f ) );
			healthOne = state > (uint)Ki0;
			TxSetFd( r, 1, (uint)Ki2 );
		}
		else if ( stage == 1u )
		{
			float f = TxFdFacing( spineZ, d );
			bool dropped = !(spineH >= TxFdF[r * 2 + 1].x - Kv24);
			uint pushed = TxFd( r, 2 );
			bool go;
			if ( state == 0u || state == 4u ) go = pushed > 0u || dropped;
			else if ( state == 1u || state == 5u ) go = dropped || pushed != 0u && now > pushed + (uint)Ki42;
			else if ( state == 2u || state == 6u ) go = pushed > 0u;
			else go = false;
			go = go || now > t0 + (uint)Ki148;
			if ( go )
			{
				TxSetFd( r, 2, now );
				XStopAll( r );
				if ( state == 2u || state == 6u )
				{
					// "rollDownStairs start=true customRollDir useCustomRollDir=true"
					XMsgBegin( r ); XMsgSetV( r, 15, d ); XMsgSetB( r, 13, true ); XMsgPost( r, MsgRollDownStairs, 1f );
				}
				else
				{
					// "catchFall start=true armsStiffness=kv31 torsoStiffness=kv32", "pedalLegs start=true legStiffness=kv32"
					XCatchFall( r, XUnset, Kv31, Kv32, XUnset, XUnset, XUnset, XUnset );
					XMsgBegin( r ); XMsgSet( r, 0, Kv32 ); XMsgPost( r, MsgPedalLegs, 1f );
					var v = d * (mass * ((1f - f) * Kv60 + f * Kv119));
					TxFdPush( r, Ki55, v, true, dt );
					TxFdPush( r, Ki6, new Vector3( 0f, 0f, 0f ) - v, true, dt );
				}
				TxSetFd( r, 1, (uint)Ki1 );
			}
			else TxFdPush( r, Ki81, d * (mass * ((1f - f) * Kv24 + f * Kv28)), false, dt );
		}
		return healthOne;
	}
	/// <summary>nm::task_finish_in(Task::FallDown, ...) (finish_82617140's FallDown row, then FallDown's health_one): the
	/// Ground's stand is None as nm::FallDown::step builds it (the Boat speed and the Car push need a Stand), so speed2 is
	/// v * v and the push is None. Returns Finish.health_one; done and next (1 Relax, 0 Blend, -1 None) out.</summary>
	static bool TxFinishFallDown( float since, float min, float max, float v, float z, uint fall, float health, bool player, bool dead,
		bool deepWater, uint fallState, out bool done, out int next )
	{
		uint flags = (fall == 4u || fall == 5u) ? (uint)Ki104 : (uint)Ki23;
		float slow = player ? Kv24 : Kv60;   // [[kv78, kv60], [kv60, kv24]][player][row 1]
		float speed2 = v * v;
		done = false; next = -1;
		bool decided = false;
		if ( (flags & 1u) != 0u && since > min )
		{
			if ( speed2 < slow * slow )
			{
				done = true;
				next = health < Kv46 && !player && (flags & (uint)Ki23) != 0u ? 1 : 0;
				decided = true;
			}
		}
		if ( !decided )
		{
			float limit = max != 0f && (speed2 < Kv84 || z < 0f) ? max : Kv26;
			if ( since > limit ) { done = true; next = 0; }
			else if ( dead && !deepWater && (flags & 2u) == 0u ) { done = true; next = -1; }
			else { done = (flags & (uint)Ki54) != 0u && deepWater; next = -1; }
		}
		return done && fallState > (uint)Ki0;
	}

	// =================================================================================================================
	// jumproll.rs
	// =================================================================================================================

	float TxJrF( int name ) => TpGet( TpJumpRoll, SetAny, name, 0f );
	/// <summary>jumproll::Set: push[i], roll[i], roll_after, flags.</summary>
	float TxJrPush( int i ) => TxJrF( TpJrPush0 + i );
	float TxJrRoll( int i ) => TxJrF( TpJrRoll0 + i );

	/// <summary>roll_up's ["m_legPush", "armReachLength", "m_armReachAmount", "stiffnessDecayTime", "stiffnessDecayTarget",
	/// "asymmetricalLegs", "zAxisSpinReduction"] as MsgRollDownStairs slots.</summary>
	static readonly int[] TxJrRollSlots = { 9, 10, 6, 11, 12, 4, 14 };

	/// <summary>nm::task_jump_roll: stopAllBehaviours, then jumproll::start ("catchFall start=true legsStiffness
	/// armsStiffness torsoStiffness = push[kv0], zAxisSpinReduction = roll[kv113]").</summary>
	void TxJumpRoll( int r )
	{
		XStopAll( r );
		float k = TxJrPush( Ki0 ), spin = TxJrRoll( Ki113 );
		XCatchFall( r, XUnset, k, k, k, XUnset, XUnset, spin );
	}
	/// <summary>nm::jump_roll_push: jumproll::push(set, v, v0, rolled).unwrap_or(ZERO); the component-wise max / min run in
	/// Delirium's coordinates.</summary>
	Vector3 TxJumpRollPush( Vector3 v, Vector3 v0, bool rolled )
	{
		if ( v0 == new Vector3( 0f, 0f, 0f ) || v.x * v.x + (v.y * v.y + v.z * v.z) <= Kv38 ) return new Vector3( 0f, 0f, 0f );
		var vd = TxToD( v ); var v0d = TxToD( v0 );
		var m = Vector3.Min( Vector3.Max( vd, new Vector3( 0f, 0f, 0f ) ), v0d ) * (1f / TxJrPush( 1 ));
		var a = Vector3.Min( m, new Vector3( 1f, 1f, 1f ) ) * TxJrPush( 0 );
		a.z = rolled ? 0f : TxJrPush( 2 );
		return TxFromD( a );
	}
	/// <summary>nm::jump_roll_up_time: roll_after (timeTillRollUp as u32) * kv134.</summary>
	float TxJumpRollUpTime() => (float)TxU32( TxJrF( TpJrTimeTillRollUp ) ) * Kv134;
	/// <summary>nm::task_jump_roll_up: jumproll::roll_up(set, vel): catchFall stop, rollDownStairs, pedalLegs.</summary>
	void TxJumpRollUp( int r, Vector3 vel )
	{
		XCatchFallStop( r );
		XMsgBegin( r );
		// (0 stiffness), (1 damping), (kv0 asymmetry), (2 forcemag), (kv1 m_useArmToSlowDown)
		XMsgSet( r, 0, TxJrRoll( 0 ) ); XMsgSet( r, 1, TxJrRoll( 1 ) ); XMsgSet( r, 3, TxJrRoll( Ki0 ) ); XMsgSet( r, 2, TxJrRoll( 2 ) );
		XMsgSet( r, 5, TxJrRoll( Ki1 ) );
		XMsgSetB( r, 7, TxJrF( TpJrUseZeroPose ) != 0f ); XMsgSetB( r, 8, TxJrF( TpJrSpinInAir ) != 0f );
		// ["m_legPush", "armReachLength", "m_armReachAmount", "stiffnessDecayTime", "stiffnessDecayTarget",
		//  "asymmetricalLegs", "zAxisSpinReduction"] zip roll[kv2..]
		for ( int i = 0; i < 7; i++ ) { if ( Ki2 + i < 12 ) XMsgSet( r, TxJrRollSlots[i], TxJrRoll( Ki2 + i ) ); }
		var d = XHoriz( vel );
		if ( Vector3.Dot( d, d ) > Kv51 ) { XMsgSetB( r, 13, true ); XMsgSetV( r, 15, VNorm( d ) ); }
		XMsgPost( r, MsgRollDownStairs, 1f );
		XMsgBegin( r );
		XMsgSetB( r, 6, true ); XMsgSet( r, 7, Kv119 ); XMsgSetB( r, 5, false ); XMsgSet( r, 0, Kv65 ); XMsgSet( r, 1, Kv116 );
		XMsgSet( r, 3, Kv78 ); XMsgSet( r, 4, 0.5f ); XMsgSet( r, 2, Kv64 );
		XMsgPost( r, MsgPedalLegs, 1f );
	}

	// =================================================================================================================
	// highfall.rs
	// =================================================================================================================

	/// <summary>highfall::NAMES' defaults (the `or` of tp.get).</summary>
	static float TxHfDefault( int i ) => i == 0 ? 1f : (i == 1 ? Kv60 : (i == 2 ? Kv21 : (i == 3 ? 1f : (i == 4 ? Kv11 : (i == 5 ? Kv24
		: (i == 6 ? Kv78 : (i == 7 ? Kv24 : (i == 8 ? Kv128 : (i == 9 ? Kv13 : (i == 10 ? 0.5f : (i == 11 ? Kv60 : (i == 12 ? Kv17
		: (i == 13 ? Kv9 : -Kv118)))))))))))));
	float TxHfF( int set, int i ) => TpGet( TpHFall, set, i, TxHfDefault( i ) );
	/// <summary>highfall::start's ["aimAngleBase", "sideD", "fowardOffsetOfLegIK", "fowardVelRotation"] as MsgHighFall slots.</summary>
	static readonly int[] TxHfTailSlots = { 11, 15, 16, 12 };
	/// <summary>nm::task_high_fall: highfall::start(Set::read(tp, set), player). useZeroPose is an unused highFall
	/// parameter (msg::send counts and drops it), so it isn't posted.</summary>
	void TxHighFall( int r, int set, bool player )
	{
		XMsgBegin( r );
		XMsgSet( r, 4, TxHfF( set, player ? 0 : 1 ) );
		// (2 bodyStiffness), (kv0 bodydamping), (kv2 catchfalltime), (kv1 landCutOffVelocity -> crashOrLandCutOff),
		// (kv6 armsUp), (kv22 legRadius), (kv23 legAngSpeed), (kv104 armPeriod), (kv81 armAmplitude)
		XMsgSet( r, 0, TxHfF( set, 2 ) ); XMsgSet( r, 1, TxHfF( set, Ki0 ) ); XMsgSet( r, 2, TxHfF( set, Ki2 ) );
		XMsgSet( r, 3, TxHfF( set, Ki1 ) ); XMsgSet( r, 6, TxHfF( set, Ki6 ) ); XMsgSet( r, 7, TxHfF( set, Ki22 ) );
		XMsgSet( r, 8, TxHfF( set, Ki23 ) ); XMsgSet( r, 9, TxHfF( set, Ki104 ) ); XMsgSet( r, 10, TxHfF( set, Ki81 ) );
		XMsgSetB( r, 20, TpGet( TpHFall, set, TpHfForwardRoll, 0f ) != 0f );
		// ["aimAngleBase", "sideD", "fowardOffsetOfLegIK", "fowardVelRotation"] zip f[kv113..]
		for ( int i = 0; i < 4; i++ ) { if ( Ki113 + i < 15 ) XMsgSet( r, TxHfTailSlots[i], TxHfF( set, Ki113 + i ) ); }
		XMsgSetB( r, 19, TpGet( TpHFall, set, TpHfOrientate, 1f ) != 0f );
		XMsgPost( r, MsgHighFall, 1f );
	}

	// =================================================================================================================
	// brace.rs
	// =================================================================================================================

	/// <summary>brace::F / GUN / ARM defaults.</summary>
	static float TxBrFDefault( int i ) => i == 0 ? Kv5 : (i == 1 ? Kv8 : (i == 2 ? Kv9 : (i == 3 ? Kv10 : (i == 4 ? Kv11 : (i == 5 ? 2f
		: (i == 6 ? Kv12 : (i == 7 ? 0.5f : Kv13)))))));
	static float TxBrGunDefault( int i ) => i == 0 ? 0f : (i == 1 ? Kv14 : (i == 2 ? Kv15 : Kv16));
	static float TxBrArmDefault( int i ) => i == 0 ? 0f : (i == 1 ? Kv17 : (i == 2 ? Kv18 : (i == 3 ? Kv19 : (i == 4 ? Kv20 : (i == 5 ? Kv21 : 1f)))));
	/// <summary>brace::Set: f[i], gun[i] (as i32), arm[i], flags (grabDontLetGo, useGunThreatening).</summary>
	float TxBraceF( int set, int i ) => TpGet( TpBrace, set, i, TxBrFDefault( i ) );
	int TxBraceGun( int set, int i ) => TxI32( TpGet( TpBrace, set, TpBrGun0 + i, TxBrGunDefault( i ) ) );
	float TxBraceArm( int set, int i ) => TpGet( TpBrace, set, TpBrArm0 + i, TxBrArmDefault( i ) );
	bool TxBraceDontLetGo( int set ) => TpGet( TpBrace, set, TpBrGrabDontLetGo, 0f ) != 0f;
	bool TxBraceUseGunThreatening( int set ) => TpGet( TpBrace, set, TpBrUseGunThreatening, 1f ) != 0f;

	/// <summary>nm::task_brace: brace::start(Set::read(tp, set), rand, few_steps).</summary>
	void TxBrace( int r, int set, ref uint seed, bool fewSteps )
	{
		XMsgBegin( r );
		// (1 braceDistance), (2 reachAbsorbtionTime), (kv0 targetPredictionTime)
		XMsgSet( r, 5, TxBraceF( set, 1 ) ); XMsgSet( r, 7, TxBraceF( set, 2 ) ); XMsgSet( r, 6, TxBraceF( set, Ki0 ) );
		XMsgSetB( r, 17, TxBraceDontLetGo( set ) );
		// (kv1 grabStrength), (kv2 grabDistance), (kv6 grabReachAngle)
		XMsgSet( r, 11, TxBraceF( set, Ki1 ) ); XMsgSet( r, 12, TxBraceF( set, Ki2 ) ); XMsgSet( r, 13, TxBraceF( set, Ki6 ) );
		XMsgSet( r, 14, GbRandFloatInRange( ref seed, TxBraceF( set, Ki22 ), TxBraceF( set, Ki23 ) ) );
		XMsgSet( r, 18, TxBraceArm( set, Ki2 ) );
		XMsgPost( r, MsgBraceForImpact, 1f );
		if ( fewSteps )
		{
			// "configureBalance stepClampScale=kv24"
			XQueue( r, MsgConfigureBalance, new Vector4( 0f, 0f, 0f, Kv24 ), new Vector4( 0f, 0f, 0f, 0f ) );
		}
		else
		{
			// "stayUpright start=true stiffness=f[0]" (dampingScale: msg::State's held value, StayUpright::default 0.5 until a
			// stayUpright message sets it; the core's MsgStayUpright carries it absolute)
			XQueue( r, MsgStayUpright, new Vector4( 1f, TxBraceF( set, 0 ), 0.5f, 0f ), new Vector4( 0f, 0f, 0f, 0f ) );
			XQueue( r, MsgConfigureBalance, new Vector4( 0f, 0f, 0f, TxBraceArm( set, Ki6 ) ), new Vector4( 0f, 0f, 0f, 0f ) );
		}
		GbRandNext( ref seed );
	}
	/// <summary>nm::task_brace_control: brace::control(m, hit, place, look, inst): "braceForImpact pos look instanceIndex"
	/// (no start: the update form, brace_at), the points in the frame m (axes a, b, c, origin d).</summary>
	void TxBraceControl( int r, M34 m, bool hasHit, Vector3 hit, Vector3 place, Vector3 look, int inst )
	{
		var pos = hasHit ? hit : XWithHeight( place, XHeight( place ) - Kv24 );
		var dp = pos - m.d;
		var dl = look - m.d;
		XMsgBegin( r );
		XMsgSetV( r, 1, new Vector3( Vector3.Dot( m.a, dp ), Vector3.Dot( m.b, dp ), Vector3.Dot( m.c, dp ) ) );
		XMsgSetV( r, 8, new Vector3( Vector3.Dot( m.a, dl ), Vector3.Dot( m.b, dl ), Vector3.Dot( m.c, dl ) ) );
		XMsgSet( r, 4, (float)inst );
		XMsgPost( r, MsgBraceForImpact, XUnset );
	}
}
