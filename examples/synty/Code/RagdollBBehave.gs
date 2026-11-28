// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nm.rs: Agent::behave's behaviour section (nm.rs 1403-1440 and
// 1537-1866), the Agent's behaviour messages and Options, stop_all_behaviours, brace_for_impact, grab, the
// msg::State of the group-B messages; msg.rs: send / set / reset for them), a reconstruction of GTA IV's Euphoria,
// ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>
/// Group B's messages and the behaviour section of Agent::behave.
///
/// Messages (the flat layout of RagdollXMsg.gs: slots 0..2 = p.xyz, 3..5 = at.xyz when sent with SendAt, 6 + 4b..9 + 4b
/// = extension block b; p.w is start: 1 start=true, 0 start=false, XUnset no start (msg::update_params); XUnset in a slot
/// keeps msg::State's value, the message default until something set it). The layouts, slot: parameter:
/// - MsgBodyWrithe (24): 0 armStiffness, 1 backStiffness, 2 legStiffness, 3 armPeriod, 4 backPeriod, 5 legPeriod,
///   6 armAmplitude, 7 backAmplitude, 8 legAmplitude, 9 kneeAmplitude, 10 elbowAmplitude, 11 armDamping, 12 backDamping,
///   13 legDamping, 14 rollOverFlag, 15 mask. start=true starts it (only stopAllBehaviours stops it, as the reference).
/// - MsgArmsWindmillAdaptive (70): 0 armStiffness (also sets bodyStiffness), 1 bodyStiffness, 2 period, 3 amplitude,
///   4 phase, 5 disableOnImpact. start=true starts it.
/// - MsgPedalLegs (26): 0 legStiffness, 1 radius, 2 angularSpeed, 3 pedalOffset, 4 speedAsymmetry, 5 backPedal,
///   6 adaptivePedal4Dragging, 7 angSpeedMultiplier4Dragging, 8 pedalLeftLeg, 9 pedalRightLeg, 10 radiusVariance,
///   11 randomSeed, 12 legAngleVariance, 13 centreForwards, 14 centreUp. start=true / false.
/// - MsgBodyFoetal (22): 0 stiffness, 1 dampingFactor, 2 asymmetry, 3 backTwist, 4 randomSeed, 5 mask. start true / false.
/// - MsgBodyRollUp (23): 0 stiffness, 1 legPush, 2 armReachAmount, 3 useArmToSlowDown, 4 asymmetricalLegs, 5 mask
///   (-1 None). start true / false.
/// - MsgRollDownStairs (12): 0 stiffness, 1 damping, 2 forcemag, 3 asymmetry, 4 asymmetricalLegs, 5 m_useArmToSlowDown,
///   6 m_armReachAmount, 7 useZeroPose, 8 spinWhenInAir, 9 m_legPush, 10 armReachLength, 11 stiffnessDecayTime,
///   12 stiffnessDecayTarget, 13 useCustomRollDir, 14 zAxisSpinReduction, 15..17 customRollDir. start true / false.
/// - MsgPointArm (17): 0..2 target, 3 twist, 4 armStraightness, 5 armStiffness, 6 armDamping, 7 instanceIndex,
///   8 pointSwingLimit, 9 useLeftArm, 10 useZeroPoseWhenNotPointing. start=true resets the State to the defaults first;
///   otherwise it starts from the running params (held_params). start true / false / unset (update).
/// - MsgGrab (15): 0 justbrace, 1 linegrab, 2 surfaceGrab, 3 useRight, 4 useLeft, 5 dontLetGo, 6..8 pos1, 9..11 pos2,
///   12..14 pos3, 15..17 pos4, 18..20 normalR, 21..23 normalL, 24 grabStrength, 25 armStiffness, 26 grabDist,
///   27 reachAngle, 28 oneSideReachAngle, 29 bodyStiffness, 30 pullUpTime, 31 pullUpStrengthLeft, 32 pullUpStrengthRight,
///   33 grabHoldMaxTimer, 34 reachDistance, 35 (hold stiffness, no message field), 36 instanceIndex, 37 instancePartIndex.
///   start=true grabs now, false lets go now.
/// - MsgBraceForImpact (13): 0 bodyStiffness, 1..3 pos, 4 instanceIndex, 5 braceDistance, 6 targetPredictionTime,
///   7 reachAbsorbtionTime, 8..10 look, 11 grabStrength, 12 grabDistance, 13 grabReachAngle, 14 grabHoldTimer,
///   15 (max grab speed), 16 hash_4f7c0f0b (behind time), 17 grabDontLetGo, 18 legStiffness. start=true braces; unset
///   moves the target (brace_at: pos, look, instance).
/// - MsgHighFall (11): 0 bodyStiffness, 1 bodydamping, 2 catchfalltime, 3 crashOrLandCutOff (landCutOffVelocity too),
///   4 pdStrength, 5 catchFallCutOff, 6 armsUp, 7 legRadius, 8 legAngSpeed, 9 armPeriod, 10 armAmplitude,
///   11 aimAngleBase, 12 fowardVelRotation, 13 footVelCompScale, 14 legL, 15 sideD, 16 fowardOffsetOfLegIK,
///   17 fowardVelCutOff, 18 legStrength, 19 orientateBodyToFallDirection, 20 fowardRoll, 21 zeroPoseRoll,
///   22 ignorWorldCollisions. start=true.
/// - MsgFallOverWall (14): 0..2 fallOverPoint, 3..5 fallOverEdge, 6 damping, 7 bodyStiffness, 8 magOfForce, 9 (max time),
///   10 (min up), 11 maxDistanceFromPelToHitPoint, 12 (twist min), 13 (twist max), 14 useSpecifiedPoint, 15 bodyTwist
///   (writes 12 / 13 through FallOverWallParams::body_twist). start=true.
/// Feedback (FeedbackB, this think): the behaviours' Out::send.
/// </summary>
public sealed partial class RagdollBrain
{
	public const int MsgArmsWindmillAdaptive = 70;

	// ---- feedback: the behaviours' Out::send, this think --------------------------------------------------------------
	public const int FbRollUpSuccess = 1, FbGrabNotGrabbing = 2, FbLeftArmGrab = 4, FbRightArmGrab = 8, FbBraceEvent = 16;
	public const int FbHighFallFailure = 32, FbHighFallSuccess = 64, FbFallOverWallSuccess = 128;
	[Buffer( MaxRagdolls )] public int[] FeedbackB;
	void GbSend( int r, int bit ) { FeedbackB[r] |= bit; }

	/// <summary>nm_tick: the body is awake (Ragdoll::awake).</summary>
	bool NmTick( int r ) => !Scene.First<Ragdoll>().Sleeping( r );

	// ---- msg::State for the group-B messages (persistent per ragdoll), and the Agent's pending copies ---------------
	const int GmCount = 11, GmVec = 47;
	[Buffer( MaxRagdolls * GmVec )] public Vector4[] GbMsgSt;
	[Buffer( MaxRagdolls * GmVec )] public Vector4[] GbMsgPend;
	static int GmBase( int gm ) => gm == 0 ? 0 : (gm == 1 ? 4 : (gm == 2 ? 6 : (gm == 3 ? 10 : (gm == 4 ? 12 : (gm == 5 ? 14 : (gm == 6 ? 19 : (gm == 7 ? 22 : (gm == 8 ? 32 : (gm == 9 ? 37 : 43)))))))));
	static int GmFloats( int gm ) => gm == 0 ? 16 : (gm == 1 ? 6 : (gm == 2 ? 15 : (gm == 3 ? 6 : (gm == 4 ? 7 : (gm == 5 ? 18 : (gm == 6 ? 11 : (gm == 7 ? 38 : (gm == 8 ? 19 : (gm == 9 ? 23 : 15)))))))));
	/// <summary>The group-B message a message id belongs to, or -1.</summary>
	static int GmOf( int msg )
	{
		if ( msg == MsgBodyWrithe ) return 0;
		if ( msg == MsgArmsWindmillAdaptive ) return 1;
		if ( msg == MsgPedalLegs ) return 2;
		if ( msg == MsgBodyFoetal ) return 3;
		if ( msg == MsgBodyRollUp ) return 4;
		if ( msg == MsgRollDownStairs ) return 5;
		if ( msg == MsgPointArm ) return 6;
		if ( msg == MsgGrab ) return 7;
		if ( msg == MsgBraceForImpact ) return 8;
		if ( msg == MsgHighFall ) return 9;
		if ( msg == MsgFallOverWall ) return 10;
		return -1;
	}
	float GmSt( int r, int gm, int s ) => V4C( GbMsgSt[r * GmVec + GmBase( gm ) + s / 4], s % 4 );
	void SetGmSt( int r, int gm, int s, float v ) { int i = r * GmVec + GmBase( gm ) + s / 4; GbMsgSt[i] = V4Set( GbMsgSt[i], s % 4, v ); }
	float GmPend( int r, int gm, int s ) => V4C( GbMsgPend[r * GmVec + GmBase( gm ) + s / 4], s % 4 );
	Vector3 GmPendV( int r, int gm, int s ) => new Vector3( GmPend( r, gm, s ), GmPend( r, gm, s + 1 ), GmPend( r, gm, s + 2 ) );
	/// <summary>The Agent's Some(message) copy (nm_*_msg = Some(st.clone())).</summary>
	void GmTake( int r, int gm )
	{
		int n = (GmFloats( gm ) + 3) / 4;
		for ( int k = 0; k < n; k++ ) GbMsgPend[r * GmVec + GmBase( gm ) + k] = GbMsgSt[r * GmVec + GmBase( gm ) + k];
	}
	void SetGmV( int r, int gm, int s, Vector3 v ) { SetGmSt( r, gm, s, v.x ); SetGmSt( r, gm, s + 1, v.y ); SetGmSt( r, gm, s + 2, v.z ); }

	/// <summary>msg::State's default for the message (the parameter structs' Default impls).</summary>
	void GmDefaults( int r, int gm )
	{
		if ( gm == 0 )
		{
			for ( int k = 0; k < 3; k++ ) SetGmSt( r, 0, k, Kv201 );
			for ( int k = 3; k < 11; k++ ) SetGmSt( r, 0, k, 1f );
			for ( int k = 11; k < 14; k++ ) SetGmSt( r, 0, k, 0.5f );
			SetGmSt( r, 0, 14, 0f ); SetGmSt( r, 0, 15, (float)MaskFb );
		}
		else if ( gm == 1 )
		{
			SetGmSt( r, 1, 0, Kv202 ); SetGmSt( r, 1, 1, Kv117 ); SetGmSt( r, 1, 2, 1f ); SetGmSt( r, 1, 3, Kv119 ); SetGmSt( r, 1, 4, 0f ); SetGmSt( r, 1, 5, 1f );
		}
		else if ( gm == 2 )
		{
			var d = PdDefault();
			SetGmSt( r, 2, 0, d.leg_stiffness ); SetGmSt( r, 2, 1, d.radius ); SetGmSt( r, 2, 2, d.angular_speed ); SetGmSt( r, 2, 3, d.pedal_offset );
			SetGmSt( r, 2, 4, d.speed_asymmetry ); SetGmSt( r, 2, 5, B( d.back_pedal ) ); SetGmSt( r, 2, 6, B( d.adaptive ) ); SetGmSt( r, 2, 7, d.drag_multiplier );
			SetGmSt( r, 2, 8, B( d.left ) ); SetGmSt( r, 2, 9, B( d.right ) ); SetGmSt( r, 2, 10, d.radius_variance ); SetGmSt( r, 2, 11, (float)d.random_seed );
			SetGmSt( r, 2, 12, d.leg_angle_variance ); SetGmSt( r, 2, 13, d.centre_forwards ); SetGmSt( r, 2, 14, d.centre_up );
		}
		else if ( gm == 3 )
		{
			var d = BfDefault();
			SetGmSt( r, 3, 0, d.stiffness ); SetGmSt( r, 3, 1, d.damping_factor ); SetGmSt( r, 3, 2, d.asymmetry ); SetGmSt( r, 3, 3, d.back_twist );
			SetGmSt( r, 3, 4, (float)d.random_seed ); SetGmSt( r, 3, 5, (float)d.mask );
		}
		else if ( gm == 4 )
		{
			SetGmSt( r, 4, 0, Kv31 ); SetGmSt( r, 4, 1, 0f ); SetGmSt( r, 4, 2, Kv179 ); SetGmSt( r, 4, 3, Kv80 ); SetGmSt( r, 4, 4, 0f );
			SetGmSt( r, 4, 5, -1f ); SetGmSt( r, 4, 6, -1f );
		}
		else if ( gm == 5 )
		{
			var d = RdsDefault();
			SetGmSt( r, 5, 0, d.stiffness ); SetGmSt( r, 5, 1, d.damping ); SetGmSt( r, 5, 2, d.forcemag ); SetGmSt( r, 5, 3, d.asymmetry );
			SetGmSt( r, 5, 4, d.asymmetrical_legs ); SetGmSt( r, 5, 5, d.use_arm_to_slow_down ); SetGmSt( r, 5, 6, d.arm_reach_amount );
			SetGmSt( r, 5, 7, B( d.use_zero_pose ) ); SetGmSt( r, 5, 8, B( d.spin_when_in_air ) ); SetGmSt( r, 5, 9, d.leg_push );
			SetGmSt( r, 5, 10, d.arm_reach_length ); SetGmSt( r, 5, 11, d.stiffness_decay_time ); SetGmSt( r, 5, 12, d.stiffness_decay_target );
			SetGmSt( r, 5, 13, B( d.use_custom_roll_dir ) ); SetGmSt( r, 5, 14, d.z_axis_spin_reduction ); SetGmV( r, 5, 15, d.custom_roll_dir );
		}
		else if ( gm == 6 ) GmFromPa( r, PaDefaults() );
		else if ( gm == 7 )
		{
			var p = GrDefaults();
			SetGmSt( r, 7, 0, B( p.justbrace ) ); SetGmSt( r, 7, 1, B( p.linegrab ) ); SetGmSt( r, 7, 2, B( p.surface_grab ) ); SetGmSt( r, 7, 3, B( p.use_right ) );
			SetGmSt( r, 7, 4, B( p.use_left ) ); SetGmSt( r, 7, 5, B( p.dont_let_go ) );
			SetGmV( r, 7, 6, p.pos0 ); SetGmV( r, 7, 9, p.pos1 ); SetGmV( r, 7, 12, p.pos2 ); SetGmV( r, 7, 15, p.pos3 ); SetGmV( r, 7, 18, p.normal_r ); SetGmV( r, 7, 21, p.normal_l );
			SetGmSt( r, 7, 24, p.grab_strength ); SetGmSt( r, 7, 25, p.arm_stiffness ); SetGmSt( r, 7, 26, p.grab_dist ); SetGmSt( r, 7, 27, p.reach_angle );
			SetGmSt( r, 7, 28, p.one_side_reach_angle ); SetGmSt( r, 7, 29, p.body_stiffness ); SetGmSt( r, 7, 30, p.pull_up_time ); SetGmSt( r, 7, 31, p.pull_up_strength0 );
			SetGmSt( r, 7, 32, p.pull_up_strength1 ); SetGmSt( r, 7, 33, p.grab_hold_max_timer ); SetGmSt( r, 7, 34, p.max_reach ); SetGmSt( r, 7, 35, p.hold_stiffness );
			SetGmSt( r, 7, 36, (float)p.instance ); SetGmSt( r, 7, 37, (float)p.part );
		}
		else if ( gm == 8 )
		{
			var p = BrDefaults();
			SetGmSt( r, 8, 0, p.body_stiffness ); SetGmV( r, 8, 1, p.pos ); SetGmSt( r, 8, 4, (float)p.instance_index ); SetGmSt( r, 8, 5, p.brace_distance );
			SetGmSt( r, 8, 6, p.target_prediction_time ); SetGmSt( r, 8, 7, p.reach_absorbtion_time ); SetGmV( r, 8, 8, p.look ); SetGmSt( r, 8, 11, p.grab_strength );
			SetGmSt( r, 8, 12, p.grab_distance ); SetGmSt( r, 8, 13, p.grab_reach_angle ); SetGmSt( r, 8, 14, p.grab_hold_timer ); SetGmSt( r, 8, 15, p.max_grab_speed );
			SetGmSt( r, 8, 16, p.behind_time ); SetGmSt( r, 8, 17, B( p.grab_dont_let_go ) ); SetGmSt( r, 8, 18, p.leg_stiffness );
		}
		else if ( gm == 9 )
		{
			var p = HfDefaults();
			SetGmSt( r, 9, 0, p.body_stiffness ); SetGmSt( r, 9, 1, p.bodydamping ); SetGmSt( r, 9, 2, p.catchfalltime ); SetGmSt( r, 9, 3, p.crash_or_land_cut_off );
			SetGmSt( r, 9, 4, p.pd_strength ); SetGmSt( r, 9, 5, p.catch_fall_cut_off ); SetGmSt( r, 9, 6, p.arms_up ); SetGmSt( r, 9, 7, p.leg_radius );
			SetGmSt( r, 9, 8, p.leg_ang_speed ); SetGmSt( r, 9, 9, p.arm_period ); SetGmSt( r, 9, 10, p.arm_amplitude ); SetGmSt( r, 9, 11, p.aim_angle_base );
			SetGmSt( r, 9, 12, p.foward_vel_rotation ); SetGmSt( r, 9, 13, p.foot_vel_comp_scale ); SetGmSt( r, 9, 14, p.leg_l ); SetGmSt( r, 9, 15, p.side_d );
			SetGmSt( r, 9, 16, p.foward_offset_of_leg_ik ); SetGmSt( r, 9, 17, p.foward_vel_cut_off ); SetGmSt( r, 9, 18, p.leg_strength );
			SetGmSt( r, 9, 19, B( p.orientate_body_to_fall_direction ) ); SetGmSt( r, 9, 20, B( p.foward_roll ) ); SetGmSt( r, 9, 21, B( p.zero_pose_roll ) );
			SetGmSt( r, 9, 22, B( p.ignor_world_collisions ) );
		}
		else
		{
			var p = FowDefaults();
			SetGmV( r, 10, 0, p.fall_over_point ); SetGmV( r, 10, 3, p.fall_over_edge ); SetGmSt( r, 10, 6, p.damping ); SetGmSt( r, 10, 7, p.body_stiffness );
			SetGmSt( r, 10, 8, p.mag_of_force ); SetGmSt( r, 10, 9, p.max_time ); SetGmSt( r, 10, 10, p.min_up ); SetGmSt( r, 10, 11, p.max_distance_from_pel_to_hit_point );
			SetGmSt( r, 10, 12, p.twist_min ); SetGmSt( r, 10, 13, p.twist_max ); SetGmSt( r, 10, 14, B( p.use_specified_point ) );
		}
	}
	void GmFromPa( int r, PaParams p )
	{
		SetGmV( r, 6, 0, p.target ); SetGmSt( r, 6, 3, p.twist ); SetGmSt( r, 6, 4, p.arm_straightness ); SetGmSt( r, 6, 5, p.arm_stiffness );
		SetGmSt( r, 6, 6, p.arm_damping ); SetGmSt( r, 6, 7, (float)p.instance_index ); SetGmSt( r, 6, 8, p.point_swing_limit );
		SetGmSt( r, 6, 9, B( p.use_left_arm ) ); SetGmSt( r, 6, 10, B( p.use_zero_pose_when_not_pointing ) );
	}
	PaParams PaFromGm( int r, bool pend )
	{
		PaParams p;
		float[] f = new float[11];
		for ( int k = 0; k < 11; k++ ) f[k] = pend ? GmPend( r, 6, k ) : GmSt( r, 6, k );
		p.target = new Vector3( f[0], f[1], f[2] ); p.twist = f[3]; p.arm_straightness = f[4]; p.arm_stiffness = f[5]; p.arm_damping = f[6];
		p.instance_index = (int)MathF.Round( f[7] ); p.point_swing_limit = f[8]; p.use_left_arm = On( f[9] ); p.use_zero_pose_when_not_pointing = On( f[10] );
		return p;
	}

	// ---- the Agent's group-B Options and pending messages -------------------------------------------------------------
	// slot 0: writhe, windmill, pedal, roll_up (Some = 1)
	// slot 1: x rds_on, y the Agent's brace option, z catchFall message seen this think, w 0
	// slot 2: x nm_bw_msg, y nm_aw_msg, z nm_pd_msg, w nm_ru_msg (1 = Some)
	// slot 3: x nm_rds_msg (1 = Some), y nm_bf_msg, z nm_pa_msg, w nm_hf_msg (0 None, 1 Some(None), 2 Some(Some))
	// slot 4: x nm_fow_msg, y nm_br_msg (0, 1, 2 as above), z nm_br_started (1 = Some), w its leg_stiffness (NaN-free: z says)
	// slot 5: x nm_br_started has leg_stiffness
	const int GaSlots = 6;
	[Buffer( MaxRagdolls * GaSlots )] public Vector4[] GbAgent;
	float GA( int r, int k, int c ) => V4C( GbAgent[r * GaSlots + k], c );
	void SetGA( int r, int k, int c, float v ) { int i = r * GaSlots + k; GbAgent[i] = V4Set( GbAgent[i], c, v ); }
	bool WritheOn( int r ) => On( GA( r, 0, 0 ) );
	bool WindmillOn( int r ) => On( GA( r, 0, 1 ) );
	bool PedalOn( int r ) => On( GA( r, 0, 2 ) );
	bool RollUpOn( int r ) => On( GA( r, 0, 3 ) );
	bool RdsOn( int r ) => On( GA( r, 1, 0 ) );
	/// <summary>Agent.roll_up.is_some() (the shot's out.roll_up gate).</summary>
	bool RuRequested( int r ) => RollUpOn( r );
	bool RuMsgPending( int r ) => On( GA( r, 2, 3 ) );

	/// <summary>Agent::new for group B: nm_bw = Writhe::new(ch) (draws noise_at), every behaviour at its default, the
	/// msg::State defaults, no Options or pending messages.</summary>
	void GbNew( int r )
	{
		StoreBw( r, BwNew( r ) );
		StoreAw( r, AwDefault() );
		StorePd( r, PdDefault() );
		StoreBf( r, BfDefault() );
		StoreRu( r, RuDefault() );
		StoreRds( r, RdsDefault() );
		PaReset( r );
		GrReset( r );
		BrReset( r );
		HfReset( r );
		FowReset( r );
		for ( int gm = 0; gm < GmCount; gm++ ) GmDefaults( r, gm );
		for ( int k = 0; k < GaSlots; k++ ) GbAgent[r * GaSlots + k] = new Vector4( 0f, 0f, 0f, 0f );
		for ( int k = 0; k < 6; k++ ) GrabGrip[r * 6 + k] = new Vector4( -1f, 0f, 0f, 0f );
		GrabContactOff[r] = 0;
		FeedbackB[r] = 0;
		GbTasksNew( r );
	}

	/// <summary>Agent::stop_all_behaviours, group B's lines (before the effectors are reset): writhe / windmill / pedal /
	/// roll_up / brace None, rds off, pointArm / highFall / fallOverWall / brace / foetal messages Some(None), the grab
	/// deactivated (with the balance already dropped).</summary>
	void GbStopAll( int r )
	{
		SetGA( r, 0, 0, 0f ); SetGA( r, 0, 1, 0f ); SetGA( r, 0, 2, 0f ); SetGA( r, 0, 3, 0f );
		SetGA( r, 1, 0, 0f ); SetGA( r, 1, 1, 0f );
		SetGA( r, 3, 2, 1f ); SetGA( r, 3, 3, 1f ); SetGA( r, 4, 0, 1f ); SetGA( r, 4, 1, 1f ); SetGA( r, 3, 1, 1f );
		GrDeactivateWith( r, false );
	}

	/// <summary>The group-B part of msg::send for one message (set the params onto msg::State, then the Agent's call).
	/// Also notes catchFall (Agent::catch_fall drops windmill and pedal) and lets it through. True when handled.</summary>
	bool GbApplyMessage( int r, int msg, Vector4 p, Vector4 at )
	{
		if ( msg == MsgCatchFall ) { GbOnCatchFall( r ); return false; }
		int gm = GmOf( msg );
		if ( gm < 0 ) return false;
		float start = p.w;
		bool on = Given( start ) && start > 0.5f;
		bool off = Given( start ) && start <= 0.5f;
		if ( gm == 6 )
		{
			if ( on ) GmDefaults( r, 6 );
			else
			{
				int code = (int)MathF.Round( GA( r, 3, 2 ) );
				GmFromPa( r, code == 2 ? PaFromGm( r, true ) : LoadPa( r ) );
			}
		}
		int n = GmFloats( gm );
		for ( int k = 0; k < n; k++ )
		{
			float v = XSlot( r, p, at, k );
			if ( !Given( v ) ) continue;
			SetGmSt( r, gm, k, v );
			if ( gm == 1 && k == 0 ) SetGmSt( r, 1, 1, v );
		}
		if ( gm == 10 )
		{
			float tw = XSlot( r, p, at, 15 );
			if ( Given( tw ) ) { float lo, hi; FowBodyTwist( tw, out lo, out hi ); SetGmSt( r, 10, 12, lo ); SetGmSt( r, 10, 13, hi ); }
		}
		GbHandle( r, gm, on, off );
		return true;
	}

	/// <summary>Agent::catch_fall's side effect on group B: (windmill, pedal) = None.</summary>
	void GbOnCatchFall( int r )
	{
		SetGA( r, 0, 1, 0f ); SetGA( r, 0, 2, 0f );
		SetGA( r, 1, 2, 1f );
	}

	/// <summary>msg::send's dispatch for a group-B message whose params are in msg::State (on: start=true, off:
	/// start=false, neither: the update form).</summary>
	void GbHandle( int r, int gm, bool on, bool off )
	{
		if ( gm == 0 ) { if ( on ) { SetGA( r, 0, 0, 1f ); GmTake( r, 0 ); SetGA( r, 2, 0, 1f ); } }
		else if ( gm == 1 ) { if ( on ) { SetGA( r, 0, 1, 1f ); GmTake( r, 1 ); SetGA( r, 2, 1, 1f ); } }
		else if ( gm == 2 )
		{
			if ( on ) { SetGA( r, 0, 2, 1f ); GmTake( r, 2 ); SetGA( r, 2, 2, 1f ); }
			else if ( off ) SetGA( r, 0, 2, 0f );
		}
		else if ( gm == 3 )
		{
			if ( on ) { GmTake( r, 3 ); SetGA( r, 3, 1, 2f ); }
			else if ( off ) SetGA( r, 3, 1, 1f );
		}
		else if ( gm == 4 )
		{
			if ( on ) { SetGA( r, 0, 3, 1f ); GmTake( r, 4 ); SetGA( r, 2, 3, 1f ); }
			else if ( off ) SetGA( r, 0, 3, 0f );
		}
		else if ( gm == 5 )
		{
			if ( on ) { GmTake( r, 5 ); SetGA( r, 3, 0, 1f ); SetGA( r, 1, 0, 1f ); }
			else if ( off ) SetGA( r, 1, 0, 0f );
		}
		else if ( gm == 6 )
		{
			if ( on ) { GmTake( r, 6 ); SetGA( r, 3, 2, 2f ); }
			else if ( off ) SetGA( r, 3, 2, 1f );
			else
			{
				if ( (int)MathF.Round( GA( r, 3, 2 ) ) == 2 ) GmTake( r, 6 );
				var pa = PaFromGm( r, false );
				StorePa( r, pa );
			}
		}
		else if ( gm == 7 )
		{
			if ( on ) { GmTake( r, 7 ); GbGrabMessage( r, true ); }
			else if ( off ) GbGrabMessage( r, false );
		}
		else if ( gm == 8 )
		{
			if ( on ) { GmTake( r, 8 ); GbBraceMessage( r ); }
			else if ( !off ) GbBraceAt( r );
		}
		else if ( gm == 9 ) { if ( on ) { GmTake( r, 9 ); SetGA( r, 3, 3, 2f ); } }
		else { if ( on ) { GmTake( r, 10 ); SetGA( r, 4, 0, 2f ); } }
	}

	/// <summary>The pending message's params as each behaviour's struct.</summary>
	GrParams GrParamsFromPend( int r )
	{
		GrParams p;
		p.justbrace = On( GmPend( r, 7, 0 ) ); p.linegrab = On( GmPend( r, 7, 1 ) ); p.surface_grab = On( GmPend( r, 7, 2 ) ); p.use_right = On( GmPend( r, 7, 3 ) );
		p.use_left = On( GmPend( r, 7, 4 ) ); p.dont_let_go = On( GmPend( r, 7, 5 ) );
		p.pos0 = GmPendV( r, 7, 6 ); p.pos1 = GmPendV( r, 7, 9 ); p.pos2 = GmPendV( r, 7, 12 ); p.pos3 = GmPendV( r, 7, 15 );
		p.normal_r = GmPendV( r, 7, 18 ); p.normal_l = GmPendV( r, 7, 21 );
		p.grab_strength = GmPend( r, 7, 24 ); p.arm_stiffness = GmPend( r, 7, 25 ); p.grab_dist = GmPend( r, 7, 26 ); p.reach_angle = GmPend( r, 7, 27 );
		p.one_side_reach_angle = GmPend( r, 7, 28 ); p.body_stiffness = GmPend( r, 7, 29 ); p.pull_up_time = GmPend( r, 7, 30 );
		p.pull_up_strength0 = GmPend( r, 7, 31 ); p.pull_up_strength1 = GmPend( r, 7, 32 ); p.grab_hold_max_timer = GmPend( r, 7, 33 );
		p.max_reach = GmPend( r, 7, 34 ); p.hold_stiffness = GmPend( r, 7, 35 );
		p.instance = (int)MathF.Round( GmPend( r, 7, 36 ) ); p.part = (int)MathF.Round( GmPend( r, 7, 37 ) );
		return p;
	}
	BrParams BrParamsFromPend( int r )
	{
		BrParams p;
		p.body_stiffness = GmPend( r, 8, 0 ); p.pos = GmPendV( r, 8, 1 ); p.instance_index = (int)MathF.Round( GmPend( r, 8, 4 ) );
		p.brace_distance = GmPend( r, 8, 5 ); p.target_prediction_time = GmPend( r, 8, 6 ); p.reach_absorbtion_time = GmPend( r, 8, 7 );
		p.look = GmPendV( r, 8, 8 ); p.grab_strength = GmPend( r, 8, 11 ); p.grab_distance = GmPend( r, 8, 12 ); p.grab_reach_angle = GmPend( r, 8, 13 );
		p.grab_hold_timer = GmPend( r, 8, 14 ); p.max_grab_speed = GmPend( r, 8, 15 ); p.behind_time = GmPend( r, 8, 16 );
		p.grab_dont_let_go = On( GmPend( r, 8, 17 ) ); p.leg_stiffness = GmPend( r, 8, 18 );
		return p;
	}
	HfParams HfParamsFromPend( int r )
	{
		HfParams p;
		p.body_stiffness = GmPend( r, 9, 0 ); p.bodydamping = GmPend( r, 9, 1 ); p.catchfalltime = GmPend( r, 9, 2 ); p.crash_or_land_cut_off = GmPend( r, 9, 3 );
		p.pd_strength = GmPend( r, 9, 4 ); p.catch_fall_cut_off = GmPend( r, 9, 5 ); p.arms_up = GmPend( r, 9, 6 ); p.leg_radius = GmPend( r, 9, 7 );
		p.leg_ang_speed = GmPend( r, 9, 8 ); p.arm_period = GmPend( r, 9, 9 ); p.arm_amplitude = GmPend( r, 9, 10 ); p.aim_angle_base = GmPend( r, 9, 11 );
		p.foward_vel_rotation = GmPend( r, 9, 12 ); p.foot_vel_comp_scale = GmPend( r, 9, 13 ); p.leg_l = GmPend( r, 9, 14 ); p.side_d = GmPend( r, 9, 15 );
		p.foward_offset_of_leg_ik = GmPend( r, 9, 16 ); p.foward_vel_cut_off = GmPend( r, 9, 17 ); p.leg_strength = GmPend( r, 9, 18 );
		p.orientate_body_to_fall_direction = On( GmPend( r, 9, 19 ) ); p.foward_roll = On( GmPend( r, 9, 20 ) ); p.zero_pose_roll = On( GmPend( r, 9, 21 ) );
		p.ignor_world_collisions = On( GmPend( r, 9, 22 ) );
		return p;
	}
	FowParams FowParamsFromPend( int r )
	{
		FowParams p;
		p.fall_over_point = GmPendV( r, 10, 0 ); p.fall_over_edge = GmPendV( r, 10, 3 ); p.damping = GmPend( r, 10, 6 ); p.body_stiffness = GmPend( r, 10, 7 );
		p.mag_of_force = GmPend( r, 10, 8 ); p.max_time = GmPend( r, 10, 9 ); p.min_up = GmPend( r, 10, 10 ); p.max_distance_from_pel_to_hit_point = GmPend( r, 10, 11 );
		p.twist_min = GmPend( r, 10, 12 ); p.twist_max = GmPend( r, 10, 13 ); p.use_specified_point = On( GmPend( r, 10, 14 ) );
		return p;
	}

	/// <summary>Agent::grab: Some(p) places and activates now (a tick with dt 0), None deactivates now.</summary>
	void GbGrabMessage( int r, bool on )
	{
		if ( on )
		{
			StoreGrParams( r, GrParamsFromPend( r ) );
			GrPlace( r );
			GrActivate( r, CtxOf( r, false ) );
		}
		else GrDeactivate( r );
	}
	/// <summary>Grab::deactivate with or without the running balancer (stop_all drops the balance first).</summary>
	void GrDeactivateWith( int r, bool withDbm )
	{
		if ( withDbm ) { GrDeactivate( r ); return; }
		var s = LoadGr( r );
		if ( !s.active ) return;
		HlDeactivate( r );
		StDeactivate( r );
		GrReset( r );
		SetStiffnessMask( r, Kv31, 1f, MaskFb, 1f );
	}

	/// <summary>Agent::brace_for_impact: activate now unless braced (then pending), and hand the legs' stiffness to a
	/// running balancer now.</summary>
	void GbBraceMessage( int r )
	{
		SetGA( r, 1, 1, 1f );
		if ( BrActive( r ) ) { SetGA( r, 4, 1, 2f ); return; }
		var started = BrActivate( r, BrParamsFromPend( r ), CtxOf( r, false ) );
		if ( started.has_leg_stiffness && !Fallen( r ) && BalanceOn( r ) && DbmOn( r ) )
		{
			GbBraceLegs( r, started.leg_stiffness, true );
			started.has_leg_stiffness = false;
		}
		SetGA( r, 4, 2, 1f ); SetGA( r, 4, 3, started.leg_stiffness ); SetGA( r, 5, 0, B( started.has_leg_stiffness ) );
		SetGA( r, 4, 1, 0f );
	}
	/// <summary>Agent::brace_at (the braceForImpact update form): pos, look and instance onto the brace and its pending
	/// message.</summary>
	void GbBraceAt( int r )
	{
		var pos = new Vector3( GmSt( r, 8, 1 ), GmSt( r, 8, 2 ), GmSt( r, 8, 3 ) );
		var look = new Vector3( GmSt( r, 8, 8 ), GmSt( r, 8, 9 ), GmSt( r, 8, 10 ) );
		float inst = GmSt( r, 8, 4 );
		var p = LoadBrParams( r ); p.pos = pos; p.look = look; p.instance_index = (int)MathF.Round( inst ); StoreBrParams( r, p );
		if ( (int)MathF.Round( GA( r, 4, 1 ) ) == 2 )
		{
			int b = r * GmVec + GmBase( 8 );
			GbMsgPend[b] = V4Set( V4Set( V4Set( GbMsgPend[b], 1, pos.x ), 2, pos.y ), 3, pos.z );
			GbMsgPend[b + 1] = V4Set( GbMsgPend[b + 1], 0, inst );
			GbMsgPend[b + 2] = V4Set( V4Set( V4Set( GbMsgPend[b + 2], 0, look.x ), 1, look.y ), 2, look.z );
		}
	}
	/// <summary>The brace's leg stiffness for the balancer (config.leg_stiffness; the running Dbm's countdown, legs and
	/// stiffen; else, standing, a fresh Dbm when it holds).</summary>
	void GbBraceLegs( int r, float s, bool dbmOnly )
	{
		var cfg = AS( r, 2 ); cfg.y = s; SetAS( r, 2, cfg );
		if ( Fallen( r ) ) return;
		if ( BalanceOn( r ) && DbmOn( r ) )
		{
			var f = LoadFeet( r ); f.countdown = Ki203; StoreFeet( r, f );
			var dp = LoadParams( r ); dp.leg_stiffness = s; StoreParams( r, dp );
			DbmStiffen( r );
			return;
		}
		if ( dbmOnly ) return;
		var bb = BbDefaults();
		var a3 = AS( r, 3 ); var a7 = AS( r, 7 );
		var c = DbmConfigOf( cfg.x, cfg.y, cfg.z, cfg.w, a3.x > 0.5f, Ki203, -Kv206, a7.x, a7.y, a7.z, a7.w, a7.w / Kv270 );
		bool held = DbmNew( r, c );
		if ( !held ) return;
		DbmActivate( r );
		SetBalanceFlags( r, true, true, false );
		SetAS( r, 4, new Vector4( bb.body_stiffness, bb.damping, bb.elbow, bb.shoulder ) );
		SetAS( r, 5, new Vector4( (float)Ki203, bb.head_look_always_timeout, bb.body_turn_timeout, 0f ) );
		SetAS( r, 6, new Vector4( MathF.Max( LoadParams( r ).pelvis_height, Kv74 ), 0f, 0f, 0f ) );
	}

	// ---- behave: before the balancer (nm.rs 1403-1440) ----------------------------------------------------------------
	/// <summary>The top of Agent::behave: the shot's started step, then braceForImpact's pending activation (or the
	/// placing of the one the message started) and its legs' stiffness for the balancer; the group-B tasks first.</summary>
	void NmBehaveTop( int r, float dt )
	{
		FeedbackB[r] = 0;
		bool tick = NmTick( r );
		if ( tick ) ShotStartIfPending( r, dt );
		bool has = false; float legs = 0f;
		if ( tick && (int)MathF.Round( GA( r, 4, 1 ) ) == 2 )
		{
			SetGA( r, 4, 1, 0f );
			var o = BrActivate( r, BrParamsFromPend( r ), CtxOf( r, false ) );
			has = o.has_leg_stiffness; legs = o.leg_stiffness;
		}
		else if ( tick && On( GA( r, 4, 2 ) ) )
		{
			SetGA( r, 4, 2, 0f );
			BrPlace( r );
			has = On( GA( r, 5, 0 ) ); legs = GA( r, 4, 3 );
		}
		if ( has ) GbBraceLegs( r, legs, false );
	}

	// ---- behave: the behaviours (nm.rs 1537-1824) ---------------------------------------------------------------------
	/// <summary>The behaviour section of Agent::behave, in the reference's order with its gating and walked mask.</summary>
	void NmBehavioursA( int r, float dt, bool dbmLost, int bbWalked )
	{
		SetScr( r, 0, new Vector4( 1f, 0f, 0f, 0f ) );   // skipped unless the nm tick runs
		// Agent::catch_fall from bodyBalance's handoff this think drops windmill and pedal (the message path did it at
		// message time)
		if ( (Feedback[r] & FbCatchFall) != 0 && !On( GA( r, 1, 2 ) ) ) { SetGA( r, 0, 1, 0f ); SetGA( r, 0, 2, 0f ); }
		SetGA( r, 1, 2, 0f );
		// the balancer's push (shot_out.force(pelvis, d.push)), every think
		if ( BalanceOn( r ) && DbmOn( r ) ) OutForce( r, 0, LoadMisc( r ).push );
		if ( !NmTick( r ) ) { GrHandOff( r ); return; }
		int walked = bbWalked;
		bool stopDbm = false;
		var c = CtxOf( r, dbmLost );
		// braceForImpact
		{
			int before = WalkActives( r );
			BrOut o = BrOutNone();
			if ( (int)MathF.Round( GA( r, 4, 1 ) ) == 1 ) o = BrDeactivate( r, c );
			SetGA( r, 4, 1, 0f );
			var t = BrTick( r, c, Fallen( r ), dt );
			bool tickCf = t.has_catch_fall;
			int mid = WalkActives( r );
			walked |= mid & ~before;
			if ( t.has_catch_fall ) { o.has_catch_fall = true; o.catch_fall = t.catch_fall; }
			o.stop_catch_fall = o.stop_catch_fall || t.stop_catch_fall;
			o.stop_dbm = o.stop_dbm || t.stop_dbm;
			if ( o.has_catch_fall )
			{
				SetAS( r, 11, new Vector4( o.catch_fall.legs_stiffness, o.catch_fall.torso_stiffness, o.catch_fall.arms_stiffness, 1f ) );
				CfStart( r, o.catch_fall );
			}
			if ( o.stop_catch_fall ) { SetAS( r, 11, new Vector4( 0f, 0f, 0f, 0f ) ); CfDeactivate( r ); }
			stopDbm = stopDbm || o.stop_dbm;
			if ( tickCf ) walked |= WalkActives( r ) & ~before;
		}
		// bodyFoetal
		{
			int code = (int)MathF.Round( GA( r, 3, 1 ) );
			SetGA( r, 3, 1, 0f );
			if ( code == 2 )
			{
				var bf = LoadBf( r );
				bf.stiffness = GmPend( r, 3, 0 ); bf.damping_factor = GmPend( r, 3, 1 ); bf.asymmetry = GmPend( r, 3, 2 ); bf.back_twist = GmPend( r, 3, 3 );
				bf.random_seed = (int)MathF.Round( GmPend( r, 3, 4 ) ); bf.mask = (int)MathF.Round( GmPend( r, 3, 5 ) );
				StoreBf( r, bf );
				BfActivate( r );
			}
			else if ( code == 1 ) BfDeactivate( r );
			BfTick( r );
		}
		bool hlWas = HlActive( r );
		bool msgCf = CfMsgPending( r ) || CfActive( r ), msgRu = RuMsgPending( r ) || RuActive( r );
		int b = WalkActives( r );
		ShotOut so;
		ShotStep( r, dbmLost, dt, true, out so );
		walked |= WalkActives( r ) & ~b & (WCf | WTwist);
		bool shotCf = !msgCf && CfMsgPending( r ), shotRu = !msgRu && RuMsgPending( r );
		// the shot's spine twist
		if ( so.has_twist )
		{
			if ( !StActive( r ) )
			{
				StReset( r );
				var st0 = LoadSt( r ); st0.stiffness = so.twist_k; st0.always = true; StoreSt( r, st0 );
				StActivate( r );
				walked |= WTwist;
			}
			var st1 = LoadSt( r ); st1.pos = so.twist_pos; StoreSt( r, st1 );
		}
		if ( so.twist_stop ) StDeactivate( r );
		// catchFall's pending message, and its end when the Agent's catch_fall is gone
		CfParams cfp;
		if ( CfTakeMsg( r, out cfp ) )
		{
			int b2 = WalkActives( r );
			CfStart( r, cfp );
			if ( shotCf ) walked |= WalkActives( r ) & ~b2;
		}
		if ( !CatchFallRequested( r ) ) CfDeactivate( r );
		FlMessages( r );
		// fallOverWall
		{
			int code = (int)MathF.Round( GA( r, 4, 0 ) );
			SetGA( r, 4, 0, 0f );
			if ( code == 2 ) { StoreFowParams( r, FowParamsFromPend( r ) ); FowActivate( r ); }
			else if ( code == 1 ) FowDeactivate( r );
		}
		// carried to stage B
		SetScr( r, 0, new Vector4( 0f, (float)walked, B( stopDbm ), 0f ) );
		SetScr( r, 1, new Vector4( B( hlWas ), B( so.head_look_start ), B( so.head_look_activate ), B( shotRu ) ) );
	}

	/// <summary>Stage B of the behaviours: highFall .. pointArm's activations, the head look, the first ticks.</summary>
	void NmBehavioursB( int r, float dt, bool dbmLost )
	{
		var s0 = Scr( r, 0 ); var s1 = Scr( r, 1 );
		if ( s0.x > 0.5f ) return;
		int walked = (int)MathF.Round( s0.y );
		bool stopDbm = s0.z > 0.5f;
		bool shotRu = s1.w > 0.5f;
		var c = CtxOf( r, dbmLost );
		// highFall
		var hf = HfOutNone();
		{
			int code = (int)MathF.Round( GA( r, 3, 3 ) );
			SetGA( r, 3, 3, 0f );
			if ( code == 2 ) { StoreHfParams( r, HfParamsFromPend( r ) ); HfActivate( r, c, dt ); }
			else if ( code == 1 ) hf = HfDeactivate( r, CfActive( r ), HfBalancing( r ) );
		}
		// bodyWrithe
		if ( On( GA( r, 2, 0 ) ) )
		{
			SetGA( r, 2, 0, 0f );
			var w = LoadBw( r );
			w.arm_stiffness = GmPend( r, 0, 0 ); w.back_stiffness = GmPend( r, 0, 1 ); w.leg_stiffness = GmPend( r, 0, 2 );
			w.arm_damping = GmPend( r, 0, 11 ); w.back_damping = GmPend( r, 0, 12 ); w.leg_damping = GmPend( r, 0, 13 );
			w.roll_over = On( GmPend( r, 0, 14 ) ); w.mask = (int)MathF.Round( GmPend( r, 0, 15 ) );
			w.arm_period = GmPend( r, 0, 3 ); w.back_period = GmPend( r, 0, 4 ); w.leg_period = GmPend( r, 0, 5 );
			w.arm_amplitude = GmPend( r, 0, 6 ); w.back_amplitude = GmPend( r, 0, 7 ); w.leg_amplitude = GmPend( r, 0, 8 );
			w.elbow_amplitude = GmPend( r, 0, 10 ); w.knee_amplitude = GmPend( r, 0, 9 );
			StoreBw( r, w );
			BwActivate( r );
		}
		if ( !WritheOn( r ) ) BwDeactivate( r );
		// armsWindmillAdaptive
		if ( On( GA( r, 2, 1 ) ) )
		{
			SetGA( r, 2, 1, 0f );
			var w = LoadAw( r );
			w.body_stiffness = GmPend( r, 1, 1 ); w.period = GmPend( r, 1, 2 ); w.amplitude = GmPend( r, 1, 3 ); w.phase = GmPend( r, 1, 4 );
			w.disable_on_impact = On( GmPend( r, 1, 5 ) );
			StoreAw( r, w );
			AwActivate( r );
		}
		if ( !WindmillOn( r ) && !HfActive( r ) ) AwDeactivate( r );
		// pedalLegs
		if ( On( GA( r, 2, 2 ) ) )
		{
			SetGA( r, 2, 2, 0f );
			var pd = LoadPd( r );
			pd.leg_stiffness = GmPend( r, 2, 0 ); pd.radius = GmPend( r, 2, 1 ); pd.angular_speed = GmPend( r, 2, 2 );
			pd.pedal_offset = GmPend( r, 2, 3 ); pd.speed_asymmetry = GmPend( r, 2, 4 ); pd.back_pedal = On( GmPend( r, 2, 5 ) );
			pd.adaptive = On( GmPend( r, 2, 6 ) ); pd.drag_multiplier = GmPend( r, 2, 7 );
			pd.left = On( GmPend( r, 2, 8 ) ); pd.right = On( GmPend( r, 2, 9 ) ); pd.radius_variance = GmPend( r, 2, 10 ); pd.random_seed = (int)MathF.Round( GmPend( r, 2, 11 ) );
			pd.leg_angle_variance = GmPend( r, 2, 12 ); pd.centre_forwards = GmPend( r, 2, 13 ); pd.centre_up = GmPend( r, 2, 14 );
			StorePd( r, pd );
			PdActivate( r, c );
		}
		if ( !PedalOn( r ) && !BrActive( r ) && !HfActive( r ) ) PdDeactivate( r );
		// bodyRollUp
		if ( RuMsgPending( r ) )
		{
			SetGA( r, 2, 3, 0f );
			var ru = LoadRu( r );
			ru.stiffness = GmPend( r, 4, 0 ); ru.leg_push = GmPend( r, 4, 1 ); ru.arm_reach_amount = GmPend( r, 4, 2 );
			ru.use_arm_to_slow_down = GmPend( r, 4, 3 ); ru.asymmetrical_legs = GmPend( r, 4, 4 );
			float mk = GmPend( r, 4, 5 ), hv = GmPend( r, 4, 6 );
			if ( mk >= 0f ) ru.mask = (int)MathF.Round( mk );
			if ( hv >= 0f ) ru.hips_from_vel = hv > 0.5f;
			StoreRu( r, ru );
			RuActivate( r );
			if ( shotRu ) walked |= WRu;
		}
		if ( !RollUpOn( r ) && !RdsOn( r ) && !BrActive( r ) && !HfActive( r ) ) RuDeactivate( r );
		// rollDownStairs
		if ( On( GA( r, 3, 0 ) ) )
		{
			SetGA( r, 3, 0, 0f );
			var rd = LoadRds( r );
			rd.stiffness = GmPend( r, 5, 0 ); rd.damping = GmPend( r, 5, 1 ); rd.forcemag = GmPend( r, 5, 2 ); rd.asymmetry = GmPend( r, 5, 3 );
			rd.asymmetrical_legs = GmPend( r, 5, 4 ); rd.use_arm_to_slow_down = GmPend( r, 5, 5 ); rd.arm_reach_amount = GmPend( r, 5, 6 );
			rd.use_zero_pose = On( GmPend( r, 5, 7 ) ); rd.spin_when_in_air = On( GmPend( r, 5, 8 ) ); rd.leg_push = GmPend( r, 5, 9 );
			rd.arm_reach_length = GmPend( r, 5, 10 ); rd.stiffness_decay_time = GmPend( r, 5, 11 ); rd.stiffness_decay_target = GmPend( r, 5, 12 );
			rd.use_custom_roll_dir = On( GmPend( r, 5, 13 ) ); rd.z_axis_spin_reduction = GmPend( r, 5, 14 ); rd.custom_roll_dir = GmPendV( r, 5, 15 );
			StoreRds( r, rd );
			RdsActivate( r, c );
		}
		if ( !RdsOn( r ) && !BrActive( r ) && !HfActive( r ) ) RdsDeactivate( r );
		// pointArm
		{
			int code = (int)MathF.Round( GA( r, 3, 2 ) );
			SetGA( r, 3, 2, 0f );
			if ( code == 2 ) PaActivate( r, PaFromGm( r, true ) );
			else if ( code == 1 ) PaDeactivate( r );
		}
		// the Agent's head look, unless a behaviour owns the head
		if ( !CfUsesHeadLook( r ) && !FlActive( r ) && !GrActive( r ) && !BrActive( r ) && !HfActive( r ) )
		{
			Vector3 pos;
			if ( AgentHeadLookFirst( r, out pos ) )
			{
				var h = LoadHl( r ); h.pos = pos; StoreHl( r, h );
				HlActivate( r );
			}
			else HlDeactivate( r );
		}
		// the ticks; a behaviour started during this behave waits for the next one
		int b0 = WalkActives( r );
		if ( !GbWaits( walked, WalkActives( r ), b0, WTwist ) ) StTick( r );
		if ( !GbWaits( walked, WalkActives( r ), b0, WCf ) ) CfTick( r, dt );
		if ( !GbWaits( walked, WalkActives( r ), b0, WRu ) ) RuTick( r, c, BrActive( r ), dt );
		FlTick( r, Fallen( r ), dt );
		FowTick( r, c, dt );
		{
			var t = HfTick( r, c, HfFallen( r ), HfBalancing( r ), CfActive( r ), dt );
			if ( t.has_catch_fall ) { hf.has_catch_fall = true; hf.catch_fall = t.catch_fall; }
			if ( t.has_balance ) { hf.has_balance = true; hf.balance = t.balance; }
			if ( t.has_dbm_set ) { hf.has_dbm_set = true; hf.dbm_acc = t.dbm_acc; hf.dbm_knee = t.dbm_knee; }
			hf.neck_after = hf.neck_after || t.neck_after;
			hf.stop_catch_fall = hf.stop_catch_fall || t.stop_catch_fall;
			hf.stop_balance = hf.stop_balance || t.stop_balance;
			if ( t.taper_off ) { var a3 = AS( r, 3 ); a3.x = 0f; SetAS( r, 3, a3 ); }
		}
		if ( hf.has_catch_fall )
		{
			SetAS( r, 11, new Vector4( hf.catch_fall.legs_stiffness, hf.catch_fall.torso_stiffness, hf.catch_fall.arms_stiffness, 1f ) );
			CfStart( r, hf.catch_fall );
		}
		if ( hf.neck_after ) HfCatchNeck( r, c );
		if ( hf.stop_catch_fall ) { SetAS( r, 11, new Vector4( 0f, 0f, 0f, 0f ) ); CfDeactivate( r ); }
		stopDbm = stopDbm || hf.stop_balance;
		// carried to stage C
		SetScr( r, 0, new Vector4( 0f, (float)walked, B( stopDbm ), (float)b0 ) );
		SetScr( r, 3, new Vector4( B( hf.has_balance ), B( hf.has_dbm_set ), hf.dbm_acc, hf.dbm_knee ) );
		if ( hf.has_balance ) PackBb( r, 4, hf.balance );
	}

	/// <summary>Stage C of the behaviours, its first half (ThinkBehaveC): the rollDownStairs, the balancer's walk and the extras'
	/// ticks. One program with the whole stage took the driver 65 to 165 s to compile; the second half is NmBehavioursC2.</summary>
	void NmBehavioursC( int r, float dt, bool dbmLost )
	{
		var s0 = Scr( r, 0 );
		if ( s0.x > 0.5f ) return;
		int walked = (int)MathF.Round( s0.y );
		int b0 = (int)MathF.Round( s0.w );
		var c = CtxOf( r, dbmLost );
		if ( !GbWaits( walked, WalkActives( r ), b0, WRds ) ) RdsTick( r, c, dt );
		BwTick( r, c, dt );
		ExtrasTick( r, dt );
	}
	/// <summary>Stage C's second half (ThinkBehaveC2): the remaining ticks, then the dropped balance and highFall's bodyBalance.</summary>
	void NmBehavioursC2( int r, float dt, bool dbmLost )
	{
		var s0 = Scr( r, 0 ); var s1 = Scr( r, 1 ); var s3 = Scr( r, 3 );
		if ( s0.x > 0.5f ) { GrHandOff( r ); return; }
		int walked = (int)MathF.Round( s0.y );
		bool stopDbm = s0.z > 0.5f;
		int b0 = (int)MathF.Round( s0.w );
		bool hlWas = s1.x > 0.5f;
		ShotOut so; so.head_look_start = s1.y > 0.5f; so.head_look_activate = s1.z > 0.5f; so.has_twist = false; so.twist_stop = false; so.twist_pos = new Vector3( 0f, 0f, 0f ); so.twist_k = 0f;
		var hf = HfOutNone();
		hf.has_balance = s3.x > 0.5f; hf.has_dbm_set = s3.y > 0.5f; hf.dbm_acc = s3.z; hf.dbm_knee = s3.w;
		if ( hf.has_balance ) hf.balance = UnpackBb( r, 4 );
		var c = CtxOf( r, dbmLost );
		if ( !GbWaits( walked, WalkActives( r ), b0, WPd ) ) PdTick( r, c, dt );
		if ( !GbWaits( walked, WalkActives( r ), b0, WAw ) ) AwTick( r, c, dt );
		if ( !GbWaits( walked, WalkActives( r ), b0, WGr ) ) { GrPlace( r ); GrTick( r, c, dt ); }
		if ( (hlWas || (!so.head_look_start && !so.head_look_activate)) && !GbWaits( walked, WalkActives( r ), b0, WHead ) ) HlTick( r );
		PaTick( r, c );
		// after the behaviours: a dropped balance, highFall's bodyBalance
		if ( stopDbm )
		{
			SetBalanceFlags( r, false, false, false );
			var a6 = AS( r, 6 ); a6.z = 0f; SetAS( r, 6, a6 );
		}
		if ( hf.has_balance )
		{
			AgentBodyBalance( r, hf.balance );
			if ( hf.has_dbm_set && BalanceOn( r ) && DbmOn( r ) )
			{
				var dp = LoadParams( r ); dp.taper = false; StoreParams( r, dp );
				var m = LoadMisc( r ); m.acc = hf.dbm_acc; m.knee_scale = hf.dbm_knee; StoreMisc( r, m );
			}
		}
		GrHandOff( r );
	}
	/// <summary>nm.rs behave's waits(now, bit): started during this behave (walked, or since b0).</summary>
	static bool GbWaits( int walked, int now, int b0, int bit ) => ((walked | (now & ~b0)) & bit) != 0;

	/// <summary>Agent::body_roll_up (the shot's out.roll_up: mask and hips_from_vel given).</summary>
	void AgentBodyRollUp( int r, float stiffness, float legPush, float armReach, float useArmToSlowDown, float asymmetricalLegs, int mask, bool hipsFromVel )
	{
		// (roll_up, nm_ru_msg) = Some(r): the shot's BodyRollUp, not msg::State
		SetGmPend( r, 4, 0, stiffness ); SetGmPend( r, 4, 1, legPush ); SetGmPend( r, 4, 2, armReach ); SetGmPend( r, 4, 3, useArmToSlowDown );
		SetGmPend( r, 4, 4, asymmetricalLegs ); SetGmPend( r, 4, 5, (float)mask ); SetGmPend( r, 4, 6, B( hipsFromVel ) );
		SetGA( r, 0, 3, 1f ); SetGA( r, 2, 3, 1f );
	}
	void SetGmPend( int r, int gm, int s, float v ) { int i = r * GmVec + GmBase( gm ) + s / 4; GbMsgPend[i] = V4Set( GbMsgPend[i], s % 4, v ); }
	/// <summary>Agent::stop_roll_up.</summary>
	void AgentStopRollUp( int r ) { SetGA( r, 0, 3, 0f ); }
}
