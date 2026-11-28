// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nm.rs: Agent::behave's balance handoff (bodyBalance's head look and
// catchFall), its post-behaviour rules, stop_all_behaviours / body_balance_stop's lines for the falls and reactions;
// msg.rs: the shot / headLook / catchFall / upperBodyFlinch messages), a reconstruction of GTA IV's Euphoria, ported
// to the GPU. See docs/ragdoll-port.md.

public sealed partial class RagdollBrain
{
	// the falls' messages beyond the core's (ids 64-69)
	public const int MsgFlinchAt = 64, MsgShotLook = 65;

	/// <summary>The falls' and reactions' state on a new agent (Agent::new: nm_head, nm_twist, nm_fl defaults, no
	/// catchFall, no shot).</summary>
	void FallsNew( int r )
	{
		StReset( r );
		HlNew( r );
		CfNew( r );
		FlNew( r );
		ShotNew( r );
	}

	/// <summary>Agent::stop_all_behaviours' lines for these behaviours: no shot, catchFall or flinch; the head look and
	/// the spine twist end, the head-look list and shot_look clear.</summary>
	void FallsStopAll( int r )
	{
		AgentStopCatchFall( r );
		AgentFlinchClear( r );
		ShotClear( r );
		HlDeactivate( r );
		StDeactivate( r );
		AgentHeadLookClear( r );
		SetAgentShotLook( r, false );
		AgentBbOnClear( r );
	}

	/// <summary>Agent::body_balance_stop's lines (when bodyBalance was on): no catchFall or its message, the catchFall
	/// ends, the head look ends.</summary>
	void FallsBodyBalanceStop( int r )
	{
		AgentStopCatchFall( r );
		CfParams dropped;
		CfTakeMsg( r, out dropped );
		CfDeactivate( r );
		AgentHeadLookClear( r );
		HlDeactivate( r );
		AgentBbOnClear( r );
	}

	/// <summary>nm.rs behave, after the balancer: bodyBalance's head look (the core leaves it in AgentState slots 12 / 13)
	/// becomes the head-look list's entry for this think and activates the head; bodyBalance's catchFall (the core
	/// already ran Agent::catch_fall) starts at once on the dbm-lost context. Returns bb_walked.</summary>
	int FallsBalanceHandoff( int r, bool dbmLost, bool bbCatch )
	{
		SetFallsDbmLost( r, dbmLost );
		var a12 = AS( r, 12 );
		if ( a12.w > 0.5f )
		{
			var a13 = AS( r, 13 );
			AgentHeadLookSet( r, a12.xyz, 0f );
			var h = LoadHl( r );
			h.pos = a12.xyz; h.vel = a13.xyz; h.stiffness = a13.w; h.damping = 1f; h.always_look = true;
			StoreHl( r, h );
			HlActivate( r );
			a12.w = 0f; SetAS( r, 12, a12 );
		}
		int walked = 0;
		if ( bbCatch )
		{
			int before = WalkActives( r );
			var a11 = AS( r, 11 );
			var p = CfDefaults();
			p.legs_stiffness = a11.x; p.torso_stiffness = a11.y; p.arms_stiffness = a11.z; p.z_axis_spin_reduction = 0f;
			CfSetMsg( r, p );
			CfParams q;
			if ( CfTakeMsg( r, out q ) ) CfStart( r, q );
			walked = WalkActives( r ) & ~before;
		}
		// nm.rs 1531-1535: bodyBalance gone since the last think (dropped without body_balance_stop): BodyBalance::deactivate
		bool bbOn = BalanceOn( r ) && BbOn( r );
		var f6 = HLS( r, 6 );
		if ( On( f6.z ) && !bbOn ) SetCharStabilise( r, false, 0f, 0f );
		f6.z = B( bbOn ); SetHLS( r, 6, f6 );
		return walked;
	}

	/// <summary>nm.rs behave after the behaviours: the head-look list's entry runs out.</summary>
	void FallsAfterBehaviours( int r, float dt )
	{
		// (the fallen rule, a balance that isn't idle ends, is the core's: Behave's last lines)
		Vector3 pos;
		if ( AgentHeadLookFirst( r, out pos ) )
		{
			var e = HLS( r, 5 );
			e.w -= dt;
			SetHLS( r, 5, e );
			if ( e.w <= 0f ) AgentHeadLookClear( r );
		}
	}

	/// <summary>bb_on = false (stop_all_behaviours, body_balance_stop).</summary>
	void AgentBbOnClear( int r ) { var f6 = HLS( r, 6 ); f6.z = 0f; SetHLS( r, 6, f6 ); }

	// ---- the messages ---------------------------------------------------------------------------------------------------
	Vector4 FallsExt( int r, int b ) => XHasExt( r, b ) ? XExt( r, b ) : new Vector4( XUnset, XUnset, XUnset, XUnset );

	/// <summary>The falls' messages (msg::send for shot, shotRelax, headLook, catchFall, upperBodyFlinch, and the
	/// shot-look / flinch-at updates). Returns whether it took the message.</summary>
	bool FallsApplyMessage( int r, int msg, Vector4 p, Vector4 at )
	{
		if ( msg == MsgShot ) { FallsShotMessage( r, p, at ); return true; }
		if ( msg == MsgShotRelax ) { AgentShotRelax( r, p.x ); return true; }
		if ( msg == MsgShotLook ) { AgentShotLook( r, at.xyz ); return true; }
		if ( msg == MsgFlinchAt ) { AgentFlinchAt( r, at.xyz ); return true; }
		if ( msg == MsgHeadLook ) { FallsHeadLookMessage( r, p, at ); return true; }
		if ( msg == MsgCatchFall ) { FallsCatchFallMessage( r, p ); return true; }
		if ( msg == MsgUpperBodyFlinch ) { FallsFlinchMessage( r, p, at ); return true; }
		return false;
	}

	/// <summary>The shot message: p = (bulletVel, bodyPart), at = hitPoint, Ext0..6 the rest (see the encoding in
	/// RagdollBrain's message ids). With start (Ext0.w 1 or not given) Agent::shot_start on Params::default with the
	/// given fields; without, update_params on the held params. A plain Send (RagdollPlay's shot: direction, part, no
	/// point) is the task's first hit, then its next hits: start when nothing runs, else the bodyPart update.</summary>
	void FallsShotMessage( int r, Vector4 p, Vector4 at )
	{
		var e0 = FallsExt( r, 0 );
		bool plain = !XHasExt( r, 0 );   // a plain send (the playtest's hits), with or without the hit point
		bool start = plain ? (!ShotExists( r ) && !ShotHitPending( r )) : (!Given( e0.w ) || e0.w > 0.5f);
		var s = start ? ShotDefaults() : ShotHeld( r );
		bool bodyPart = Given( p.w );
		if ( bodyPart ) s.body_part = Math.Clamp( (int)MathF.Round( p.w ), 0, Parts - 1 );
		if ( Given( p.x ) ) s.bullet_vel = p.xyz;
		if ( at.w > 0.5f ) s.hit_point = at.xyz;
		else if ( bodyPart ) s.hit_point = PPos( r, s.body_part );
		if ( Given( e0.x ) ) s.normal = e0.xyz;
		var e1 = FallsExt( r, 1 );
		if ( Given( e1.x ) ) s.head_look = e1.xyz;
		var e2 = FallsExt( r, 2 );
		int given = Given( e1.w ) ? (int)MathF.Round( e1.w ) : 0;
		int value = Given( e2.x ) ? (int)MathF.Round( e2.x ) : 0;
		if ( (given & 1) != 0 ) s.use_head_look = (value & 1) != 0;
		if ( (given & 2) != 0 ) s.melee = (value & 2) != 0;
		if ( (given & 4) != 0 ) s.crouching = (value & 4) != 0;
		if ( (given & 8) != 0 ) s.reach_for_wound = (value & 8) != 0;
		if ( (given & 16) != 0 ) s.fling = (value & 16) != 0;
		if ( (given & 32) != 0 ) s.chicken_arms = (value & 32) != 0;
		if ( (given & 64) != 0 ) s.stable_hands_and_neck = (value & 64) != 0;
		if ( (given & 128) != 0 ) s.use_catch_fall_on_fall = (value & 128) != 0;
		if ( (given & 256) != 0 ) s.add_shock_spin = (value & 256) != 0;
		if ( (given & 512) != 0 ) s.randomize_shock_spin_direction = (value & 512) != 0;
		if ( (given & 1024) != 0 ) s.always_add_shock_spin = (value & 1024) != 0;
		if ( Given( e2.y ) ) s.grab_hold_time = e2.y;
		if ( Given( e2.z ) ) s.max_steps = (int)MathF.Round( e2.z );
		if ( Given( e2.w ) ) s.looseness_amount = e2.w;
		var e3 = FallsExt( r, 3 );
		if ( Given( e3.x ) ) s.body_stiffness = e3.x;
		if ( Given( e3.y ) ) s.time_before_reach_for_wound = e3.y;
		if ( Given( e3.z ) ) s.time_before_collapse_wound_leg = e3.z;
		if ( Given( e3.w ) ) s.spine_pain_time = e3.w;
		var e4 = FallsExt( r, 4 );
		if ( Given( e4.x ) ) s.spine_pain_multiplier = e4.x;
		if ( Given( e4.y ) ) s.spine_pain_twist_multiplier = e4.y;
		if ( Given( e4.z ) ) s.head_look_at_wound_min_timer = e4.z;
		if ( Given( e4.w ) ) s.head_look_at_wound_max_timer = e4.w;
		var e5 = FallsExt( r, 5 );
		if ( Given( e5.x ) ) s.head_look_at_head_pos_min_timer = e5.x;
		if ( Given( e5.y ) ) s.head_look_at_head_pos_max_timer = e5.y;
		if ( Given( e5.z ) ) s.shock_spin_min = e5.z;
		if ( Given( e5.w ) ) s.shock_spin_max = e5.w;
		var e6 = FallsExt( r, 6 );
		if ( Given( e6.x ) ) s.shock_spin_lift_force_mult = e6.x;
		if ( Given( e6.y ) ) s.shock_spin_decay_mult = e6.y;
		if ( Given( e6.z ) ) s.shock_spin_scale_per_component = e6.z;
		if ( start )
		{
			AgentShotStart( r, s );
			SetShotHitHold( r, bodyPart );
		}
		else AgentShotUpdate( r, s, bodyPart );
	}

	/// <summary>The headLook message: SendAt(pos, (stiffness, damping, alwaysLook, start)), Ext0 = (vel, given), Ext1 =
	/// (instanceIndex, alwaysEyesHorizontal). Unset fields keep the head look's held values; start 1 looks, 0 stops,
	/// unset updates.</summary>
	void FallsHeadLookMessage( int r, Vector4 p, Vector4 at )
	{
		var h = LoadHl( r );
		var pos = at.w > 0.5f ? at.xyz : h.pos;
		float stiffness = Given( p.x ) ? p.x : h.stiffness;
		float damping = Given( p.y ) ? p.y : h.damping;
		bool always = Given( p.z ) ? p.z > 0.5f : h.always_look;
		var e0 = FallsExt( r, 0 );
		var vel = Given( e0.w ) && e0.w > 0.5f ? e0.xyz : h.vel;
		var e1 = FallsExt( r, 1 );
		bool eyes = Given( e1.y ) ? e1.y > 0.5f : h.always_eyes_horizontal;
		if ( !Given( p.w ) ) HeadLookUpdate( r, pos, vel, stiffness, damping, always, eyes );
		else AgentHeadLook( r, p.w > 0.5f, pos, vel, stiffness, damping, always, eyes );
	}

	/// <summary>The catchFall message (start): p = (torso, legs, arms), Ext0 = (forwardMaxArmOffset,
	/// backwardsMinArmOffset, zAxisSpinReduction, useHeadLook) onto msg::State's catchFall, then
	/// Agent::catch_fall_full.</summary>
	void FallsCatchFallMessage( int r, Vector4 p )
	{
		var c = CfMsgState( r );
		if ( Given( p.x ) ) c.torso_stiffness = p.x;
		if ( Given( p.y ) ) c.legs_stiffness = p.y;
		if ( Given( p.z ) ) c.arms_stiffness = p.z;
		var e0 = FallsExt( r, 0 );
		if ( Given( e0.x ) ) c.forward_max_arm_offset = e0.x;
		if ( Given( e0.y ) ) c.backwards_min_arm_offset = e0.y;
		if ( Given( e0.z ) ) c.z_axis_spin_reduction = e0.z;
		if ( Given( e0.w ) ) c.use_head_look = e0.w > 0.5f;
		SetCfMsgState( r, c );
		AgentCatchFallFull( r, c );
	}

	/// <summary>The upperBodyFlinch message: SendAt(pos, (bodyStiffness, bodyDamping, backBendAmount, start)), Ext0..2
	/// the rest, onto msg::State's flinch; start 1 flinches, unset updates, 0 does nothing (as msg::send). A plain Send
	/// (RagdollPlay's punch: direction, part) flinches from the point the punch came from (the hit part back along
	/// the direction).</summary>
	void FallsFlinchMessage( int r, Vector4 p, Vector4 at )
	{
		var m = UbfMsgState( r );
		if ( !XHasExt( r, 0 ) )
		{
			// a plain send: the threat stands a metre back along the hit's direction from the hit point (or the part)
			int part = Math.Clamp( (int)MathF.Round( p.w ), 0, Parts - 1 );
			m.pos = (at.w > 0.5f ? at.xyz : PPos( r, part )) - VNorm( p.xyz );
			SetUbfMsgState( r, m );
			AgentUpperBodyFlinch( r, m );
			m.new_hit = -1; SetUbfMsgState( r, m );
			return;
		}
		if ( at.w > 0.5f ) m.pos = at.xyz;
		if ( Given( p.x ) ) m.body_stiffness = p.x;
		if ( Given( p.y ) ) m.body_damping = p.y;
		if ( Given( p.z ) ) m.back_bend_amount = p.z;
		var e0 = FallsExt( r, 0 );
		if ( Given( e0.x ) ) m.hand_distance_vertical = e0.x;
		if ( Given( e0.y ) ) m.hand_distance_left_right = e0.y;
		if ( Given( e0.z ) ) m.hand_distance_front_back = e0.z;
		if ( Given( e0.w ) ) m.noise_scale = e0.w;
		var e1 = FallsExt( r, 1 );
		if ( Given( e1.x ) ) m.use_left_arm = e1.x > 0.5f;
		if ( Given( e1.y ) ) m.use_right_arm = e1.y > 0.5f;
		if ( Given( e1.z ) ) m.turn_towards = (int)MathF.Round( e1.z );
		if ( Given( e1.w ) ) m.new_hit = e1.w > 0.5f ? 1 : 0;
		var e2 = FallsExt( r, 2 );
		if ( Given( e2.x ) ) m.left_handed = e2.x > 0.5f;
		if ( Given( e2.y ) ) m.right_handed = e2.y > 0.5f;
		SetUbfMsgState( r, m );
		if ( !Given( p.w ) )
		{
			AgentFlinchUpdate( r, m );
			m.new_hit = -1; SetUbfMsgState( r, m );
		}
		else if ( p.w > 0.5f )
		{
			AgentUpperBodyFlinch( r, m );
			m.new_hit = -1; SetUbfMsgState( r, m );
		}
	}
}
