// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/extras.rs: Extras (send, tick, take_off, stop_all, hard_step), the
// injury message, HardConstraint, Electrocute), a reconstruction of GTA IV's Euphoria, ported to the GPU.

/// <summary>
/// Delirium's extra messages (extras.rs, extras_fall.rs, extras_held.rs): the Extras list of running extras per ragdoll,
/// in the order they started, each with its own state; the injury queue; the hard constraint; and the constraints the
/// extras want held this step (Extras::hard_step, called from the physics drive).
///
/// Message layouts are flat slots (RagdollXMsg.gs). p.w is start: 1 starts the extra (a running one of the same name is
/// taken off first), 0 takes it off, XUnset is the no-start form (splitBody fireWeapon, armHang letGo). Each extra's
/// slots are listed at its constructor (XNew*). An unset slot takes the reference's default.
/// </summary>
public sealed partial class RagdollBrain
{
	// ---- the extras' types (the order of extras::build / extras_fall::build / extras_held::build) --------------------
	const int XtElectrocute = 0, XtTeeter = 1, XtStumble = 2, XtStagger = 3, XtSmartFall = 4, XtCollide = 5, XtInjured = 6;
	const int XtCrawl = 7, XtYanked = 8, XtDragged = 9, XtDangle = 10, XtCarried = 11, XtBuoyancy = 12, XtAnimPose = 13;
	const int XtWindmill = 14, XtTwist = 15, XtWave = 16, XtBreathe = 17, XtSoftKf = 18, XtSplit = 19, XtDodge = 20;
	const int XtHang = 21, XtCrush = 22, XTypes = 23;
	int XTypeOf( int msg )
	{
		if ( msg == MsgElectrocute ) return XtElectrocute;
		if ( msg == MsgTeeter ) return XtTeeter;
		if ( msg == MsgStumble ) return XtStumble;
		if ( msg == MsgStaggerFall ) return XtStagger;
		if ( msg == MsgSmartFall ) return XtSmartFall;
		if ( msg == MsgBalancerCollisionsReaction ) return XtCollide;
		if ( msg == MsgInjuredOnGround ) return XtInjured;
		if ( msg == MsgLearnedCrawl ) return XtCrawl;
		if ( msg == MsgYanked ) return XtYanked;
		if ( msg == MsgDragged ) return XtDragged;
		if ( msg == MsgDangle ) return XtDangle;
		if ( msg == MsgCarried ) return XtCarried;
		if ( msg == MsgBuoyancy ) return XtBuoyancy;
		if ( msg == MsgAnimPose ) return XtAnimPose;
		if ( msg == MsgArmsWindmill ) return XtWindmill;
		if ( msg == MsgSpineTwist ) return XtTwist;
		if ( msg == MsgWave ) return XtWave;
		if ( msg == MsgBreathe ) return XtBreathe;
		if ( msg == MsgSoftKeyframe ) return XtSoftKf;
		if ( msg == MsgSplitBody ) return XtSplit;
		if ( msg == MsgShootDodge ) return XtDodge;
		if ( msg == MsgArmHang ) return XtHang;
		if ( msg == MsgCrushReaction ) return XtCrush;
		return -1;
	}

	// ---- storage ------------------------------------------------------------------------------------------------------
	const int XPer = 32;   // Vector4s of state per extra (128 floats, indexed by float)
	[Buffer( MaxRagdolls * XTypes * XPer )] public Vector4[] XStore;
	float XF( int r, int t, int i )
	{
		var v = XStore[(r * XTypes + t) * XPer + (i >> 2)];
		int c = i & 3;
		return c == 0 ? v.x : (c == 1 ? v.y : (c == 2 ? v.z : v.w));
	}
	void XSF( int r, int t, int i, float x )
	{
		int o = (r * XTypes + t) * XPer + (i >> 2);
		var v = XStore[o];
		int c = i & 3;
		if ( c == 0 ) v.x = x; else if ( c == 1 ) v.y = x; else if ( c == 2 ) v.z = x; else v.w = x;
		XStore[o] = v;
	}
	bool XBF( int r, int t, int i ) => XF( r, t, i ) > 0.5f;
	void XSB( int r, int t, int i, bool b ) { XSF( r, t, i, b ? 1f : 0f ); }
	int XIF( int r, int t, int i ) => (int)MathF.Round( XF( r, t, i ) );
	Vector3 XVF( int r, int t, int i ) => new Vector3( XF( r, t, i ), XF( r, t, i + 1 ), XF( r, t, i + 2 ) );
	void XSV( int r, int t, int i, Vector3 v ) { XSF( r, t, i, v.x ); XSF( r, t, i + 1, v.y ); XSF( r, t, i + 2, v.z ); }
	Vector4 XQF( int r, int t, int i ) => new Vector4( XF( r, t, i ), XF( r, t, i + 1 ), XF( r, t, i + 2 ), XF( r, t, i + 3 ) );
	void XSQ( int r, int t, int i, Vector4 q ) { XSF( r, t, i, q.x ); XSF( r, t, i + 1, q.y ); XSF( r, t, i + 2, q.z ); XSF( r, t, i + 3, q.w ); }
	void XClearType( int r, int t ) { for ( int k = 0; k < XPer; k++ ) XStore[(r * XTypes + t) * XPer + k] = new Vector4( 0f, 0f, 0f, 0f ); }

	/// <summary>Per-part (or per-joint) arrays of the extras' state.</summary>
	const int XaElLast = 0, XaHardPrevPos = 1, XaHardPrevRot = 2, XaHardLastPos = 3, XaHardLastRot = 4, XaSoftPose = 5;
	const int XaSplitSoftPose = 6, XaSplitHoldPos = 7, XaSplitHoldRot = 8, XaAnimPose = 9, XaSplitPose = 10, XaDodgeLegs = 11;
	const int XaBreatheWrote = 12, XaSplitBreatheWrote = 13, XaDodgeBreatheWrote = 14, XaWantPos = 15, XaWantRot = 16, XaPoseIn = 17;
	const int XArrs = 18;
	[Buffer( MaxRagdolls * XArrs * Parts )] public Vector4[] XArr;
	Vector4 XA( int r, int a, int k ) => XArr[(r * XArrs + a) * Parts + k];
	void XSA( int r, int a, int k, Vector4 v ) { XArr[(r * XArrs + a) * Parts + k] = v; }

	/// <summary>The list: [0..22] the running extras' types in start order, [24] their count, [25] stopping (bits),
	/// [26] done this tick (bits), [27] want (parts, this tick), [28] wanted (parts held at the last hard_step),
	/// [29] release (parts).</summary>
	[Buffer( MaxRagdolls * 32 )] public int[] XReg;
	int XCount( int r ) => XReg[r * 32 + 24];
	int XAt( int r, int i ) => XReg[r * 32 + i];
	bool XIsOn( int r, int t ) { int n = XCount( r ); for ( int i = 0; i < XTypes; i++ ) { if ( i >= n ) break; if ( XAt( r, i ) == t ) return true; } return false; }
	void XSetDone( int r, int t ) { XReg[r * 32 + 26] |= 1 << t; }
	/// <summary>The injury queue (Extras.injure): (joint bits, amount, 1 queued, 0).</summary>
	[Buffer( MaxRagdolls * 4 )] public Vector4[] XInjure;
	/// <summary>The hard constraint: [0] (on, stop, first, teleport), [1] (head, carry, prev valid parts, last valid parts),
	/// [2] (parts, orientation parts, translation parts, blend parts).</summary>
	[Buffer( MaxRagdolls * 4 )] public Vector4[] XHardS;
	/// <summary>A pose for animPose, posted joint by joint (the "pose" string "joint:a,b,c;..." as data): XPoseJoint
	/// sets joint j's effector angles; animPose with slot 0 = 1 uses the joints set.</summary>
	[Message]
	public void XPoseJoint( int ragdoll, int joint, Vector3 angles )
	{
		if ( ragdoll < 0 || ragdoll >= MaxRagdolls || joint < 0 || joint >= Joints ) return;
		XArr[(ragdoll * XArrs + XaPoseIn) * Parts + joint] = new Vector4( angles, 1f );
	}
	[Message]
	public void XPoseClear( int ragdoll )
	{
		if ( ragdoll < 0 || ragdoll >= MaxRagdolls ) return;
		for ( int j = 0; j < Parts; j++ ) XArr[(ragdoll * XArrs + XaPoseIn) * Parts + j] = new Vector4( 0f, 0f, 0f, 0f );
	}

	/// <summary>Extras::default.</summary>
	void ExtrasNew( int r )
	{
		for ( int k = 0; k < 32; k++ ) XReg[r * 32 + k] = 0;
		for ( int k = 0; k < 4; k++ ) { XInjure[r * 4 + k] = new Vector4( 0f, 0f, 0f, 0f ); XHardS[r * 4 + k] = new Vector4( 0f, 0f, 0f, 0f ); }
	}

	/// <summary>Extras::take_off of one type: off the list (the others keep their order), onto the stopping list.</summary>
	void XTakeOff( int r, int t )
	{
		int n = XCount( r ), w = 0;
		bool found = false;
		for ( int i = 0; i < XTypes; i++ )
		{
			if ( i >= n ) break;
			int e = XAt( r, i );
			if ( e == t ) { found = true; continue; }
			XReg[r * 32 + w] = e; w++;
		}
		XReg[r * 32 + 24] = w;
		if ( found ) XReg[r * 32 + 25] |= 1 << t;
	}
	/// <summary>Extra::stop for a type on the stopping list.</summary>
	void XStopNow( int r, int t, XCtx c )
	{
		XReg[r * 32 + 25] &= ~(1 << t);
		if ( t == XtCollide ) XStopCollide( r );
		else if ( t == XtSplit ) XStopSplit( r );
		else if ( t == XtHang ) XStopHang( r );
		else if ( t == XtCrush ) XStopCrush( r );
	}

	/// <summary>Extras::send (msg is an extras message; start is p.w).</summary>
	void ExtrasSend( int r, int msg, float start )
	{
		if ( msg == MsgInjury ) { XInjury( r ); return; }
		bool hasStart = Given( start );
		bool on = hasStart && start > 0.5f;
		if ( !hasStart )
		{
			// no start: "fireWeapon" fires the running extra of that name, "letGo" lets that hand go
			int t0 = XTypeOf( msg );
			if ( t0 == XtSplit && InB( r, 25, false ) && XIsOn( r, XtSplit ) ) XFireSplit( r );
			if ( t0 == XtHang && Given( XIn[r * XSlots + 8] ) && XIsOn( r, XtHang ) ) XLetGoHang( r, Math.Clamp( InI( r, 8, 0 ), 0, 1 ) );
			return;
		}
		if ( msg == MsgHardConstraint )
		{
			var h0 = XHardS[r * 4];
			if ( !on )
			{
				if ( h0.x > 0.5f ) { h0.y = 1f; XHardS[r * 4] = h0; }
				return;
			}
			if ( h0.x > 0.5f ) XReg[r * 32 + 29] |= XHardParts( r );
			XNewHard( r );
			return;
		}
		int t = XTypeOf( msg );
		if ( t < 0 ) return;
		var c = XCtxOf( r );
		if ( ((XReg[r * 32 + 25] >> t) & 1) != 0 ) XStopNow( r, t, c );
		bool was = XIsOn( r, t );
		XTakeOff( r, t );
		if ( was ) XStopNow( r, t, c );
		if ( !on ) return;
		XClearType( r, t );
		XConstruct( r, t );
		int n = XCount( r );
		if ( n < XTypes ) { XReg[r * 32 + n] = t; XReg[r * 32 + 24] = n + 1; }
	}
	void XConstruct( int r, int t )
	{
		if ( t == XtElectrocute ) XNewElectrocute( r );
		else if ( t == XtTeeter ) XNewTeeter( r );
		else if ( t == XtStumble ) XNewStumble( r );
		else if ( t == XtStagger ) XNewStagger( r );
		else if ( t == XtSmartFall ) XNewSmartFall( r );
		else if ( t == XtCollide ) XNewCollide( r );
		else if ( t == XtInjured ) XNewInjured( r );
		else if ( t == XtCrawl ) XNewCrawl( r );
		else if ( t == XtYanked ) XNewYanked( r );
		else if ( t == XtDragged ) XNewDragged( r );
		else if ( t == XtDangle ) XNewDangle( r );
		else if ( t == XtCarried ) XNewCarried( r );
		else if ( t == XtBuoyancy ) XNewBuoyancy( r );
		else if ( t == XtAnimPose ) XNewAnimPose( r );
		else if ( t == XtWindmill ) XNewWindmill( r );
		else if ( t == XtTwist ) XNewTwist( r );
		else if ( t == XtWave ) XNewWave( r );
		else if ( t == XtBreathe ) XNewBreathe( r );
		else if ( t == XtSoftKf ) XNewSoftKf( r );
		else if ( t == XtSplit ) XNewSplit( r );
		else if ( t == XtDodge ) XNewDodge( r );
		else if ( t == XtHang ) XNewHang( r );
		else if ( t == XtCrush ) XNewCrush( r );
	}
	void XTickOne( int r, int t, XCtx c, float dt )
	{
		if ( t == XtElectrocute ) XTickElectrocute( r, c, dt );
		else if ( t == XtTeeter ) XTickTeeter( r, c, dt );
		else if ( t == XtStumble ) XTickStumble( r, c, dt );
		else if ( t == XtStagger ) XTickStagger( r, c, dt );
		else if ( t == XtSmartFall ) XTickSmartFall( r, c, dt );
		else if ( t == XtCollide ) XTickCollide( r, c, dt );
		else if ( t == XtInjured ) XTickInjured( r, c, dt );
		else if ( t == XtCrawl ) XTickCrawl( r, c, dt );
		else if ( t == XtYanked ) XTickYanked( r, c, dt );
		else if ( t == XtDragged ) XTickDragged( r, c, dt );
		else if ( t == XtDangle ) XTickDangle( r, c, dt );
		else if ( t == XtCarried ) XTickCarried( r, c, dt );
		else if ( t == XtBuoyancy ) XTickBuoyancy( r, c, dt );
		else if ( t == XtAnimPose ) XTickAnimPose( r, c, dt );
		else if ( t == XtWindmill ) XTickWindmill( r, c, dt );
		else if ( t == XtTwist ) XTickTwist( r, c, dt );
		else if ( t == XtWave ) XTickWave( r, c, dt );
		else if ( t == XtBreathe ) XTickBreathe( r, XtBreathe, 0, XaBreatheWrote, dt );
		else if ( t == XtSoftKf ) XTickSoftKf( r, XtSoftKf, 0, XaSoftPose, c );
		else if ( t == XtSplit ) XTickSplit( r, c, dt );
		else if ( t == XtDodge ) XTickDodge( r, c, dt );
		else if ( t == XtHang ) XTickHang( r, c, dt );
		else if ( t == XtCrush ) XTickCrush( r, c, dt );
	}

	/// <summary>Extras::tick: the queued injuries, the stopped extras' stop(), then every running extra in start order
	/// (tick, and the constraints it wants), then the done ones come off. Called by the behaviours block between the
	/// writhe and pedal ticks (nm.rs behave), with the Ctx of that block.</summary>
	void ExtrasTick( int r, float dt )
	{
		XEnsure( r );
		var c = XCtxOf( r );
		for ( int q = 0; q < 4; q++ )
		{
			var e = XInjure[r * 4 + q];
			if ( e.z < 0.5f ) continue;
			int bits = (int)e.x;
			for ( int j = 0; j < Joints; j++ ) if ( ((bits >> j) & 1) != 0 ) SetInjury( r, j, e.y );
			XInjure[r * 4 + q] = new Vector4( 0f, 0f, 0f, 0f );
		}
		int stopping = XReg[r * 32 + 25];
		for ( int t = 0; t < XTypes; t++ ) if ( ((stopping >> t) & 1) != 0 ) XStopNow( r, t, c );
		// want.clear()
		XReg[r * 32 + 27] = 0;
		XReg[r * 32 + 26] = 0;
		int n = XCount( r );
		for ( int i = 0; i < XTypes; i++ )
		{
			if ( i >= n ) break;
			XTickOne( r, XAt( r, i ), c, dt );
		}
		int done = XReg[r * 32 + 26];
		for ( int t2 = 0; t2 < XTypes; t2++ ) if ( ((done >> t2) & 1) != 0 ) XTakeOff( r, t2 );
	}
	/// <summary>Extra::constraints: a part an extra wants held this step (at and / or turn).</summary>
	void XWant( int r, int k, bool hasAt, Vector3 at, bool hasTurn, Vector4 turn )
	{
		XReg[r * 32 + 27] |= 1 << k;
		XSA( r, XaWantPos, k, new Vector4( at, (hasAt ? 1f : 0f) + (hasTurn ? 2f : 0f) ) );
		XSA( r, XaWantRot, k, turn );
	}

	/// <summary>Extras::stop_all (Agent::stop_all_behaviours): everything off; the held parts are released at the next
	/// hard_step.</summary>
	void ExtrasStopAll( int r )
	{
		int held = XReg[r * 32 + 28];
		if ( XHardS[r * 4].x > 0.5f ) held |= XHardParts( r );
		ExtrasNew( r );
		XReg[r * 32 + 29] = held;
	}

	/// <summary>Extras::hard_step, in physics_drive: releases, the extras' wanted constraints, then the hard constraint
	/// (the incoming pose's part frames, or the last ones, or where the part is).</summary>
	void ExtrasHardStep( int r, float dt )
	{
		int release = XReg[r * 32 + 29];
		for ( int k = 0; k < Parts; k++ ) if ( ((release >> k) & 1) != 0 ) DollRelease( r, k );
		XReg[r * 32 + 29] = 0;
		int want = XReg[r * 32 + 27], wanted = XReg[r * 32 + 28];
		for ( int k = 0; k < Parts; k++ ) if ( ((wanted >> k) & 1) != 0 && ((want >> k) & 1) == 0 ) DollRelease( r, k );
		for ( int k = 0; k < Parts; k++ )
		{
			if ( ((want >> k) & 1) == 0 ) continue;
			var p = XA( r, XaWantPos, k );
			int f = (int)MathF.Round( p.w );
			DollConstrain( r, k, (f & 1) != 0, p.xyz, (f & 2) != 0, XA( r, XaWantRot, k ) );
		}
		XReg[r * 32 + 28] = want;
		var h0 = XHardS[r * 4];
		if ( h0.x < 0.5f ) return;
		var h1 = XHardS[r * 4 + 1]; var h2 = XHardS[r * 4 + 2];
		int parts = (int)h2.x, orient = (int)h2.y, trans = (int)h2.z, blend = (int)h2.w;
		int prevOk = (int)h1.z, lastOk = (int)h1.w;
		if ( h0.y > 0.5f )
		{
			int all = XHardParts( r );
			for ( int k = 0; k < Parts; k++ ) if ( ((all >> k) & 1) != 0 ) DollRelease( r, k );
			if ( h1.y > 0.5f )
			{
				for ( int k = 0; k < Parts; k++ )
				{
					if ( ((parts >> k) & 1) == 0 || ((prevOk >> k) & 1) == 0 || ((lastOk >> k) & 1) == 0 ) continue;
					var t0p = XA( r, XaHardPrevPos, k ).xyz; var t0q = XA( r, XaHardPrevRot, k );
					var t1p = XA( r, XaHardLastPos, k ).xyz; var t1q = XA( r, XaHardLastRot, k );
					var w = XScaledAxis( QMul( t1q, QConj( t0q ) ) ) / dt;
					DollSetBody( r, k, PPos( r, k ), PRot( r, k ), (t1p - t0p) / dt, w );
				}
			}
			XHardS[r * 4] = new Vector4( 0f, 0f, 0f, 0f );
			return;
		}
		// held: the slots, plus the head (orientation only) with stabiliseHead
		int held = parts;
		if ( h1.x > 0.5f && ((parts >> Ki55) & 1) == 0 ) { held |= 1 << Ki55; orient |= 1 << Ki55; trans &= ~(1 << Ki55); blend &= ~(1 << Ki55); }
		bool inc = XHasIncoming( r );
		for ( int k = 0; k < Parts; k++ )
		{
			if ( ((held >> k) & 1) == 0 ) continue;
			Vector3 tp; Vector4 tq;
			if ( inc ) XIncomingWorld( r, k, out tp, out tq );
			else if ( ((lastOk >> k) & 1) != 0 ) { tp = XA( r, XaHardLastPos, k ).xyz; tq = XA( r, XaHardLastRot, k ); }
			else { tp = PPos( r, k ); tq = PRot( r, k ); }
			if ( ((blend >> k) & 1) != 0 && ((lastOk >> k) & 1) != 0 )
			{
				tp = XLerp( XA( r, XaHardLastPos, k ).xyz, tp, 0.5f );
				tq = XSlerp( XA( r, XaHardLastRot, k ), tq, 0.5f );
			}
			if ( h0.z > 0.5f && h0.w > 0.5f ) DollSetBody( r, k, tp, tq, new Vector3( 0f, 0f, 0f ), new Vector3( 0f, 0f, 0f ) );
			DollConstrain( r, k, ((trans >> k) & 1) != 0, tp, ((orient >> k) & 1) != 0, tq );
			// (prev, last) = (last.or(Some(t)), Some(t))
			if ( ((lastOk >> k) & 1) != 0 ) { XSA( r, XaHardPrevPos, k, XA( r, XaHardLastPos, k ) ); XSA( r, XaHardPrevRot, k, XA( r, XaHardLastRot, k ) ); }
			else { XSA( r, XaHardPrevPos, k, new Vector4( tp, 0f ) ); XSA( r, XaHardPrevRot, k, tq ); }
			XSA( r, XaHardLastPos, k, new Vector4( tp, 0f ) ); XSA( r, XaHardLastRot, k, tq );
			prevOk |= 1 << k; lastOk |= 1 << k;
		}
		h0.z = 0f;
		XHardS[r * 4] = h0;
		h1.z = (float)prevOk; h1.w = (float)lastOk;
		XHardS[r * 4 + 1] = h1;
	}

	/// <summary>HardConstraint::parts: the slots' parts, and the head with stabiliseHead.</summary>
	int XHardParts( int r )
	{
		int p = (int)XHardS[r * 4 + 2].x;
		if ( XHardS[r * 4 + 1].x > 0.5f ) p |= 1 << Ki55;
		return p;
	}
	/// <summary>HardConstraint::new. Slots: 0 partIndex (part bits), 1 constrainOrientation (bits, unset: all),
	/// 2 constrainTranslation (bits, unset: all), 6 blendWithPreviousFrame (bits, unset: none), 7 applyTeleporation,
	/// 8 stabiliseHead, 9 telportedVelOnDeactivation. A part list outside 0..kv111 is an Error::Param (dropped).</summary>
	void XNewHard( int r )
	{
		int parts = InI( r, 0, 0 );
		if ( parts < 0 || (parts >> Ki111) != 0 ) return;
		int orient = InI( r, 1, -1 ) & parts, trans = InI( r, 2, -1 ) & parts, blend = InI( r, 6, 0 ) & parts;
		XHardS[r * 4] = new Vector4( 1f, 0f, 1f, InB( r, 7, false ) ? 1f : 0f );
		XHardS[r * 4 + 1] = new Vector4( InB( r, 8, false ) ? 1f : 0f, InB( r, 9, false ) ? 1f : 0f, 0f, 0f );
		XHardS[r * 4 + 2] = new Vector4( (float)parts, (float)orient, (float)trans, (float)blend );
	}

	/// <summary>extras::injury. Slots: 0 part (-1), 1 mask (a MaskXx code, unset: none), 2 amount (0.5, clamped 0..1).
	/// Without a mask, the arm or leg of the part hit (the first of ul, ur, ll, lr holding joint part - 1).</summary>
	void XInjury( int r )
	{
		int part = InI( r, 0, -1 ), mask = InI( r, 1, -1 );
		float amount = Clamp( In( r, 2, 0.5f ), 0f, 1f );
		int bits = 0;
		if ( mask >= 0 ) bits = MaskJoints( mask );
		else if ( part >= 1 )
		{
			if ( InMask( MaskUl, part - 1 ) ) bits = MaskJoints( MaskUl );
			else if ( InMask( MaskUr, part - 1 ) ) bits = MaskJoints( MaskUr );
			else if ( InMask( MaskLl, part - 1 ) ) bits = MaskJoints( MaskLl );
			else if ( InMask( MaskLr, part - 1 ) ) bits = MaskJoints( MaskLr );
		}
		for ( int q = 0; q < 4; q++ )
		{
			if ( XInjure[r * 4 + q].z > 0.5f ) continue;
			XInjure[r * 4 + q] = new Vector4( (float)bits, amount, 1f, 0f );
			return;
		}
	}

	// ---- electrocute ------------------------------------------------------------------------------------------------
	// floats: 0 mag, 1 initial, 2..4 large (mult, min, max), 5..7 mult (moving, balancing, airborne), 8 moving thresh,
	// 9 interval, 10 random, 11 parts (bits), 12 phased, 13 stiff, 14 torques, 15 t, 16 next_large, 17 jolts
	/// <summary>Electrocute::new. Slots: 0 stunMag (kv17), 1 initialMult (1), 2 largeMult (1), 3 largeMinTime (1),
	/// 4 largeMaxTime (2), 5 movingMult (1), 6 balancingMult (1), 7 airborneMult (1), 8 movingThresh (1), 9 stunInterval
	/// (kv112), 10 directionRandomness (0.5), 11 hipType (0), 12 leftLeg, 13 rightLeg, 14 leftArm, 15 rightArm, 16 spine,
	/// 17 neck (true), 18 phasedLegs (false), 19 applyStiffness (true), 20 useTorques (true).</summary>
	void XNewElectrocute( int r )
	{
		int T = XtElectrocute;
		XSF( r, T, 0, In( r, 0, Kv17 ) ); XSF( r, T, 1, In( r, 1, 1f ) );
		XSF( r, T, 2, In( r, 2, 1f ) ); XSF( r, T, 3, In( r, 3, 1f ) ); XSF( r, T, 4, In( r, 4, 2f ) );
		XSF( r, T, 5, In( r, 5, 1f ) ); XSF( r, T, 6, In( r, 6, 1f ) ); XSF( r, T, 7, In( r, 7, 1f ) );
		XSF( r, T, 8, In( r, 8, 1f ) ); XSF( r, T, 9, In( r, 9, Kv112 ) ); XSF( r, T, 10, In( r, 10, 0.5f ) );
		int parts = 0;
		if ( InI( r, 11, 0 ) != 0 ) parts |= 1;
		if ( InB( r, 12, true ) ) for ( int k = 1; k < Ki1; k++ ) parts |= 1 << k;
		if ( InB( r, 13, true ) ) for ( int k = Ki1; k < Ki22; k++ ) parts |= 1 << k;
		if ( InB( r, 16, true ) ) for ( int k = Ki22; k < Ki113; k++ ) parts |= 1 << k;
		if ( InB( r, 17, true ) ) for ( int k = Ki113; k < Ki114; k++ ) parts |= 1 << k;
		if ( InB( r, 14, true ) ) for ( int k = Ki114; k < Ki110; k++ ) parts |= 1 << k;
		if ( InB( r, 15, true ) ) for ( int k = Ki110; k < Ki111; k++ ) parts |= 1 << k;
		XSF( r, T, 11, (float)parts );
		XSB( r, T, 12, InB( r, 18, false ) ); XSB( r, T, 13, InB( r, 19, true ) ); XSB( r, T, 14, InB( r, 20, true ) );
		XSF( r, T, 15, 0f ); XSF( r, T, 16, XF( r, T, 3 ) ); XSF( r, T, 17, 0f );
		for ( int k = 0; k < Parts; k++ ) XSA( r, XaElLast, k, new Vector4( 1f, 0f, 0f, 0f ) );
	}
	void XTickElectrocute( int r, XCtx c, float dt )
	{
		int T = XtElectrocute;
		if ( XBF( r, T, 13 ) ) SetStiffnessMask( r, Kv21, 1f, MaskFb, -1f );
		XSF( r, T, 16, XF( r, T, 16 ) - dt );
		XSF( r, T, 15, XF( r, T, 15 ) - dt );
		if ( XF( r, T, 15 ) > 0f ) return;
		XSF( r, T, 15, XF( r, T, 15 ) + MathF.Max( XF( r, T, 9 ), dt ) );
		int jolts = XIF( r, T, 17 ) + 1;
		XSF( r, T, 17, (float)jolts );
		int state = !(XTouched( r, Ki0 ) || XTouched( r, Ki6 )) ? 2 : (XHLen( c.vel ) > XF( r, T, 8 ) ? 0 : 1);
		float m = XF( r, T, 0 ) * XF( r, T, 5 + state );
		if ( jolts <= Ki0 ) m *= XF( r, T, 1 );
		if ( XF( r, T, 16 ) < 0f )
		{
			m *= XF( r, T, 2 );
			XSF( r, T, 16, XF( r, T, 3 ) + (XF( r, T, 4 ) - XF( r, T, 3 )) * CharRandom( r ) );
		}
		int parts = XIF( r, T, 11 );
		bool phased = XBF( r, T, 12 ), torques = XBF( r, T, 14 );
		float rnd = XF( r, T, 10 );
		for ( int k = 0; k < Parts; k++ )
		{
			if ( ((parts >> k) & 1) == 0 ) continue;
			if ( phased && k >= 1 && k < Ki22 && ((k < Ki1) == (jolts % 2 == 0)) ) continue;
			float rx = CharRandom( r ), ry = CharRandom( r ), rz = CharRandom( r );
			var rv = new Vector3( rx, ry, rz ) * 2f - new Vector3( 1f, 1f, 1f );
			var last = XA( r, XaElLast, k ).xyz;
			var d = XNormOr( XLerp( -last, XNormOr( rv, WorldUp() ), rnd ), WorldUp() );
			XSA( r, XaElLast, k, new Vector4( d, 0f ) );
			float mass = PartMass( k );
			if ( torques ) AddPartTorque( r, k, d * (mass * Kv51 * m * Kv63 / dt) );
			else AddPartForce( r, k, d * (mass * m * Kv84 / dt) );
		}
	}
}
