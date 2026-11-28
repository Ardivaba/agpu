// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/msg.rs: the message dispatch and its held State; extras.rs:
// Extras::send; learned.rs: send_line, the outbox lines sent back as messages), a reconstruction of GTA IV's Euphoria,
// ported to the GPU. See docs/ragdoll-port.md.

/// <summary>
/// The message transport for long parameter lists, plus the group-C message dispatch.
///
/// Delirium's messages carry named parameters (msg::send(name, [(param, Value)])). The GPU queue carries two Vector4s per
/// entry (p, at), so a message's parameters live in a flat float layout: slots 0..2 are p.xyz, slots 3..5 are at.xyz
/// (present when at.w = 1, i.e. sent with SendAt), and slot 6 + 4b .. 9 + 4b is extension block b (b 0..9). Block b
/// travels as its own queue entry, MsgExt0 + b, right before the message it belongs to. p.w is the start flag:
/// 1 is start=true, 0 is start=false, XUnset is no start parameter (the update form, msg::update_params). Any slot that
/// is XUnset means "not given": the message's default, or the held value, as msg::State keeps it. Bools are 0/1, ints
/// are floats, Character::mask strings are MaskXx codes, and part / joint lists are bit masks.
///
/// Extras and tasks post their messages with XMsgBegin / XMsgSet / XMsgPost. They go into the ragdoll's own queue for
/// the next think, as the room forwards extras.outbox through msg::send at the start of the next frame.
/// </summary>
public sealed partial class RagdollBrain
{
	/// <summary>A parameter that wasn't given (keeps the default or the held value).</summary>
	public const float XUnset = -3.0e38f;
	static bool Given( float x ) => x > -1.0e38f;
	static float Or( float x, float d ) => Given( x ) ? x : d;
	static Vector3 OrV( Vector3 v, Vector3 d ) => Given( v.x ) ? v : d;

	// ---- group C message ids (Delirium's message names in comments) -------------------------------------------------
	public const int MsgFollow = 80, MsgHold = 81, MsgEffOverride = 82, MsgTask = 83, MsgTaskControl = 84, MsgTaskStop = 85;
	public const int MsgLearned = 88;
	public const int MsgExt0 = 90, ExtBlocks = 10, XSlots = 6 + 4 * ExtBlocks;

	// ---- extension blocks ------------------------------------------------------------------------------------------
	[Buffer( MaxRagdolls * ExtBlocks )] public Vector4[] XExtBuf;
	/// <summary>x the blocks present (bits), y 1 while blocks are being gathered for the next message.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] XExtState;
	/// <summary>Extension block b of the message being applied (all XUnset when it wasn't sent).</summary>
	Vector4 XExt( int r, int b ) => XHasExt( r, b ) ? XExtBuf[r * ExtBlocks + b] : new Vector4( XUnset, XUnset, XUnset, XUnset );
	bool XHasExt( int r, int b ) => (((int)XExtState[r].x >> b) & 1) != 0;
	void XClearExt( int r ) { XExtState[r] = new Vector4( 0f, 0f, 0f, 0f ); }
	/// <summary>The top of ApplyMessage: an extension block is stored and consumed (true). Any other message closes
	/// the gathering; if no block came right before it, the old blocks are cleared, so a message never sees another's.</summary>
	bool XApplyExt( int r, int msg, Vector4 p )
	{
		XEnsure( r );
		var s = XExtState[r];
		if ( msg >= MsgExt0 && msg < MsgExt0 + ExtBlocks )
		{
			if ( s.y < 0.5f ) s = new Vector4( 0f, 0f, 0f, 0f );
			int b = msg - MsgExt0;
			XExtBuf[r * ExtBlocks + b] = p;
			s.x = (float)((int)s.x | (1 << b));
			s.y = 1f;
			XExtState[r] = s;
			return true;
		}
		if ( s.y < 0.5f ) XExtState[r] = new Vector4( 0f, 0f, 0f, 0f );
		else { s.y = 0f; XExtState[r] = s; }
		return false;
	}
	/// <summary>Flat slot k of the message being applied (see the summary above).</summary>
	float XSlot( int r, Vector4 p, Vector4 at, int k )
	{
		if ( k < 3 ) return k == 0 ? p.x : (k == 1 ? p.y : p.z);
		if ( k < 6 ) { if ( at.w < 0.5f ) return XUnset; return k == 3 ? at.x : (k == 4 ? at.y : at.z); }
		int b = (k - 6) / 4, c = (k - 6) % 4;
		var e = XExt( r, b );
		return c == 0 ? e.x : (c == 1 ? e.y : (c == 2 ? e.z : e.w));
	}
	Vector3 XSlotV( int r, Vector4 p, Vector4 at, int k ) => new Vector3( XSlot( r, p, at, k ), XSlot( r, p, at, k + 1 ), XSlot( r, p, at, k + 2 ) );

	// ---- the message being applied, decoded into slots (the constructors read In / InV / InB / InI) -----------------
	[Buffer( MaxRagdolls * XSlots )] public float[] XIn;
	void XDecode( int r, Vector4 p, Vector4 at )
	{
		for ( int k = 0; k < XSlots; k++ ) XIn[r * XSlots + k] = XSlot( r, p, at, k );
	}
	float In( int r, int k, float d ) => Or( XIn[r * XSlots + k], d );
	bool InB( int r, int k, bool d ) { float x = XIn[r * XSlots + k]; return Given( x ) ? x > 0.5f : d; }
	int InI( int r, int k, int d ) { float x = XIn[r * XSlots + k]; return Given( x ) ? (int)MathF.Round( x ) : d; }
	Vector3 InV( int r, int k, Vector3 d )
	{
		float x = XIn[r * XSlots + k];
		if ( !Given( x ) ) return d;
		return new Vector3( x, Or( XIn[r * XSlots + k + 1], 0f ), Or( XIn[r * XSlots + k + 2], 0f ) );
	}

	// ---- posting messages to the ragdoll itself (the outbox) ---------------------------------------------------------
	[Buffer( MaxRagdolls * XSlots )] public float[] XOut;
	void XMsgBegin( int r ) { for ( int k = 0; k < XSlots; k++ ) XOut[r * XSlots + k] = XUnset; }
	void XMsgSet( int r, int k, float v ) { XOut[r * XSlots + k] = v; }
	void XMsgSetB( int r, int k, bool v ) { XOut[r * XSlots + k] = v ? 1f : 0f; }
	void XMsgSetV( int r, int k, Vector3 v ) { XOut[r * XSlots + k] = v.x; XOut[r * XSlots + k + 1] = v.y; XOut[r * XSlots + k + 2] = v.z; }
	/// <summary>The outbox (Extras.outbox, and the tasks' message lists): what this think posts, moved into the queue by
	/// XFlushOutbox at the end of the think (the physics drive). Think clears the queue after its drain, so a message
	/// posted while the queue drains must wait here.</summary>
	const int XOutboxLen = 32;
	[Buffer( MaxRagdolls * XOutboxLen )] public int[] XOutboxMsg;
	[Buffer( MaxRagdolls * XOutboxLen * 2 )] public Vector4[] XOutboxArg;
	[Buffer( MaxRagdolls )] public int[] XOutboxCount;
	/// <summary>Post raw to the outbox (a full outbox drops the message, as a full queue does).</summary>
	void XQueue( int r, int msg, Vector4 p, Vector4 at )
	{
		int n = XOutboxCount[r];
		if ( n >= XOutboxLen ) return;
		XOutboxMsg[r * XOutboxLen + n] = msg;
		XOutboxArg[(r * XOutboxLen + n) * 2] = p;
		XOutboxArg[(r * XOutboxLen + n) * 2 + 1] = at;
		XOutboxCount[r] = n + 1;
	}
	/// <summary>The outbox into the queue, for the next think's drain (the room's extras_frame, msg::send next frame).</summary>
	void XFlushOutbox( int r )
	{
		int n = XOutboxCount[r];
		for ( int i = 0; i < XOutboxLen; i++ )
		{
			if ( i >= n ) break;
			int q = QueueCount[r];
			if ( q >= QueueLength ) break;
			QueueMsg[r * QueueLength + q] = XOutboxMsg[r * XOutboxLen + i];
			QueueParam[r * QueueLength + q] = XOutboxArg[(r * XOutboxLen + i) * 2];
			QueuePos[r * QueueLength + q] = XOutboxArg[(r * XOutboxLen + i) * 2 + 1];
			QueueCount[r] = q + 1;
		}
		XOutboxCount[r] = 0;
	}
	/// <summary>Post the message built with XMsgBegin / XMsgSet: its extension blocks first, then the message with
	/// p.w = pw (the start flag, or the field the message keeps there).</summary>
	void XMsgPost( int r, int msg, float pw )
	{
		int o = r * XSlots;
		int need = 1;
		for ( int b = 0; b < ExtBlocks; b++ )
		{
			int k = 6 + b * 4;
			if ( Given( XOut[o + k] ) || Given( XOut[o + k + 1] ) || Given( XOut[o + k + 2] ) || Given( XOut[o + k + 3] ) ) need++;
		}
		if ( XOutboxCount[r] + need > XOutboxLen ) return;
		for ( int b = 0; b < ExtBlocks; b++ )
		{
			int k = 6 + b * 4;
			if ( Given( XOut[o + k] ) || Given( XOut[o + k + 1] ) || Given( XOut[o + k + 2] ) || Given( XOut[o + k + 3] ) )
				XQueue( r, MsgExt0 + b, new Vector4( XOut[o + k], XOut[o + k + 1], XOut[o + k + 2], XOut[o + k + 3] ), new Vector4( 0f, 0f, 0f, 0f ) );
		}
		bool hasAt = Given( XOut[o + 3] ) || Given( XOut[o + 4] ) || Given( XOut[o + 5] );
		var at = hasAt ? new Vector4( Or( XOut[o + 3], 0f ), Or( XOut[o + 4], 0f ), Or( XOut[o + 5], 0f ), 1f ) : new Vector4( 0f, 0f, 0f, 0f );
		XQueue( r, msg, new Vector4( XOut[o], XOut[o + 1], XOut[o + 2], pw ), at );
	}
	/// <summary>A message with no parameters but start (e.g. "highFall start=true", "pedalLegs start=false").</summary>
	void XPostStart( int r, int msg, bool start ) { XMsgBegin( r ); XMsgPost( r, msg, start ? 1f : 0f ); }

	// ---- the outbox lines the extras and tasks send (the encodings agreed with the behaviour owners) -----------------
	/// <summary>"headLook start=true pos=P stiffness=S damping=D [alwaysLook=A]" (MsgHeadLook: p = (stiffness, damping,
	/// alwaysLook, start), at = pos, Ext0 = (vel, 1) for the vel= form).</summary>
	void XHeadLook( int r, Vector3 pos, float stiffness, float damping, float alwaysLook )
	{
		XMsgBegin( r ); XMsgSet( r, 0, stiffness ); XMsgSet( r, 1, damping ); XMsgSet( r, 2, alwaysLook ); XMsgSetV( r, 3, pos );
		XMsgPost( r, MsgHeadLook, 1f );
	}
	void XHeadLookVel( int r, Vector3 vel, float stiffness, float damping )
	{
		XMsgBegin( r ); XMsgSet( r, 0, stiffness ); XMsgSet( r, 1, damping ); XMsgSetV( r, 6, vel ); XMsgSet( r, 9, 1f );
		XMsgPost( r, MsgHeadLook, 1f );
	}
	void XHeadLookStop( int r ) { XPostStart( r, MsgHeadLook, false ); }
	/// <summary>"leanInDirection dir=D leanAmount=A" (the core's MsgLeanInDirection: p = (dir, amount)).</summary>
	void XLean( int r, Vector3 dir, float amount ) { XQueue( r, MsgLeanInDirection, new Vector4( dir, amount ), new Vector4( 0f, 0f, 0f, 0f ) ); }
	/// <summary>"catchFall start=true useHeadLook armsStiffness torsoStiffness legsStiffness forwardMaxArmOffset
	/// backwardsMinArmOffset zAxisSpinReduction" (MsgCatchFall: p = (torso, legs, arms), Ext0 = (fwd, back, zSpin, useHeadLook)).</summary>
	void XCatchFall( int r, float useHeadLook, float arms, float torso, float legs, float fwd, float back, float zSpin )
	{
		XMsgBegin( r ); XMsgSet( r, 0, torso ); XMsgSet( r, 1, legs ); XMsgSet( r, 2, arms );
		XMsgSet( r, 6, fwd ); XMsgSet( r, 7, back ); XMsgSet( r, 8, zSpin ); XMsgSet( r, 9, useHeadLook );
		XMsgPost( r, MsgCatchFall, 0f );
	}
	void XCatchFallStart( int r ) { XMsgBegin( r ); XMsgPost( r, MsgCatchFall, 0f ); }
	void XCatchFallStop( int r ) { XQueue( r, MsgStopCatchFall, new Vector4( 0f, 0f, 0f, 0f ), new Vector4( 0f, 0f, 0f, 0f ) ); }
	/// <summary>"bodyBalance start=true [bodyStiffness=K] [useHeadLook=false]" (MsgBodyBalance: p = (stiffness, damping,
	/// elbow, shoulder), at = headLookPos, Ext4/5 the body turn, Ext7 = (armsOutOnPushTimeout, maxSteps, useHeadLook, start)).</summary>
	void XBalanceBegin( int r ) { XMsgBegin( r ); }
	void XBalancePost( int r, float shoulder ) { XMsgSet( r, 37, 1f ); XMsgPost( r, MsgBodyBalance, shoulder ); }
	void XBalanceStop( int r ) { XQueue( r, MsgStopBalance, new Vector4( 0f, 0f, 0f, 0f ), new Vector4( 0f, 0f, 0f, 0f ) ); }
	void XStopAll( int r ) { XQueue( r, MsgStopAllBehaviours, new Vector4( 0f, 0f, 0f, 0f ), new Vector4( 0f, 0f, 0f, 0f ) ); }

	/// <summary>Group C's dispatch (called at the top of ApplyMessage, after XApplyExt): msg::send for the extras
	/// (Extras::send runs first in the reference), bodyBalance's full parameter list, activePose, incomingTransforms, the
	/// follow / hold / eff_override lists and the tasks. True when the message was consumed.</summary>
	bool XApplyMessage( int r, int msg, Vector4 p, Vector4 at )
	{
		if ( msg == MsgBodyBalance ) { XBodyBalanceMsg( r, p, at ); return true; }
		if ( msg == MsgArmsWindmill || (msg >= MsgElectrocute && msg <= MsgCrushReaction) )
		{
			XDecode( r, p, at );
			ExtrasSend( r, msg, p.w );
			return true;
		}
		if ( msg == MsgActivePose ) { XDecode( r, p, at ); AgentActivePose( r, InI( r, 0, -1 ) ); return true; }
		if ( msg == MsgIncomingTransforms )
		{
			// "incomingTransforms" => incoming_state = start ? 2 : kv!(1 int)
			if ( Given( p.w ) ) XSetIncomingState( r, p.w > 0.5f ? 2 : Ki1 );
			return true;
		}
		if ( msg == MsgFollow || msg == MsgHold || msg == MsgEffOverride ) { XDecode( r, p, at ); XAnimMessage( r, msg ); return true; }
		if ( msg == MsgTask || msg == MsgTaskControl || msg == MsgTaskStop ) { XDecode( r, p, at ); TaskMessage( r, msg ); return true; }
		if ( msg == MsgLearned ) { XDecode( r, p, at ); LearnedMessage( r ); return true; }
		return false;
	}

	/// <summary>"bodyBalance": start=true resets msg::State's bodyBalance (msg.rs reset) and starts it with the given
	/// params (Agent::body_balance_full); start=false stops it; no start updates a running bodyBalance with its held
	/// params plus the given ones (update_params -> body_balance_full).</summary>
	void XBodyBalanceMsg( int r, Vector4 p, Vector4 at )
	{
		// Ext7.w: absent or 1 start=true, 0 start=false, 2 no start parameter (the update form)
		var e7 = XExt( r, 7 );
		float sw = Given( e7.w ) ? e7.w : 1f;
		if ( sw < 0.5f ) { AgentBodyBalanceStop( r ); return; }
		bool update = sw > 1.5f;
		BbParams b;
		if ( update ) { if ( !(BalanceOn( r ) && BbOn( r )) ) return; b = LoadBbParams( r ); }
		else b = BbDefaults();
		XDecode( r, p, at );
		// the core's p: a value above 0 is given
		if ( p.x > 0f ) b.body_stiffness = p.x;
		if ( p.y > 0f ) b.damping = p.y;
		if ( p.z > 0f ) b.elbow = p.z;
		if ( p.w > 0f ) b.shoulder = p.w;
		if ( Given( XIn[r * XSlots + 3] ) ) { b.head_look_pos = InV( r, 3, b.head_look_pos ); b.use_head_look = true; }
		b.somersault_angle = In( r, 6, b.somersault_angle ); b.somersault_angle_threshold = In( r, 7, b.somersault_angle_threshold );
		b.side_somersault_angle = In( r, 8, b.side_somersault_angle ); b.side_somersault_angle_threshold = In( r, 9, b.side_somersault_angle_threshold );
		b.ang_vel_multiplier = InV( r, 10, b.ang_vel_multiplier ); b.returning_to_balance_arms_out = In( r, 13, b.returning_to_balance_arms_out );
		b.ang_vel_threshold = InV( r, 14, b.ang_vel_threshold ); b.elbow_angle_on_contact = In( r, 17, b.elbow_angle_on_contact );
		b.bend_elbows_time = In( r, 18, b.bend_elbows_time ); b.bend_elbows_gait = In( r, 19, b.bend_elbows_gait );
		b.head_look_at_vel_prob = In( r, 20, b.head_look_at_vel_prob ); b.head_look_always_timeout = In( r, 21, b.head_look_always_timeout );
		b.turn_off_prob = In( r, 22, b.turn_off_prob ); b.turn2_target_prob = In( r, 23, b.turn2_target_prob );
		b.turn2_vel_prob = In( r, 24, b.turn2_vel_prob ); b.turn_away_prob = In( r, 25, b.turn_away_prob );
		b.turn_left_prob = In( r, 26, b.turn_left_prob ); b.turn_right_prob = In( r, 27, b.turn_right_prob );
		b.use_body_turn = InB( r, 28, b.use_body_turn ); b.body_turn_timeout = In( r, 29, b.body_turn_timeout );
		b.arms_out_on_push = InB( r, 30, b.arms_out_on_push ); b.arms_out_straighten_elbows = In( r, 31, b.arms_out_straighten_elbows );
		b.arms_out_min_lean2 = In( r, 32, b.arms_out_min_lean2 ); b.arms_out_on_push_multiplier = In( r, 33, b.arms_out_on_push_multiplier );
		b.arms_out_on_push_timeout = In( r, 34, b.arms_out_on_push_timeout ); b.max_steps = InI( r, 35, b.max_steps );
		b.use_head_look = InB( r, 36, b.use_head_look );
		AgentBodyBalance( r, b );
	}
}
