// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/extras_held.rs: yanked, dragged, dangle, carried, buoyancy,
// animPose, armsWindmill, spineTwist, wave, breathe, softKeyframe, splitBody, shootDodge, armHang, crushReaction), a
// reconstruction of GTA IV's Euphoria, ported to the GPU.

/// <summary>
/// extras_held.rs: the extras for being held, pulled, carried, floating or posed. CHEST here is kv81 (part 10), HANDS
/// are parts kv54 and kv127, and FEET are parts kv0 and kv6. Obstacles (Extra::objects: armHang's carrier frame,
/// crushReaction's obstacle box) come from the room's obstacle list. No obstacle list reaches the brain, so they take
/// the reference's path for "no obstacle found" (the given or default point).
/// </summary>
public sealed partial class RagdollBrain
{
	int XHand( int i ) => i == 0 ? Ki54 : Ki127;
	int XFoot( int i ) => i == 0 ? Ki0 : Ki6;
	int XHChest() => Ki81;
	/// <summary>extras_held::ramp.</summary>
	static float XRamp( float a, float b, float t, float t0, float time ) => a + (b - a) * Saturate( (t - t0) / MathF.Max( time, Kv134 ) );
	/// <summary>extras_held::reach: the arm's mask stiffened, limb_ik to the point.</summary>
	void XReach( int r, int i, Vector3 at, float s, float d )
	{
		SetStiffnessMask( r, s, d, i == 0 ? MaskUl : MaskUr, -1f );
		LimbIk( r, LimbE( i, 1 ), LimbE( i, 2 ), LimbP( i, 0 ), LimbP( i, Ki0 ), at, 0f, 0f, 1f - 2f * (float)i, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
	}
	/// <summary>extras_held::aim: the arm points at the target (straight ahead when zero), kv132 m out.</summary>
	void XAim( int r, int i, Vector3 at, float s, float d )
	{
		var shoulder = XPos( r, LimbP( i, 0 ) );
		var f = XFacing( r );
		var dir = XZero( at ) ? f : XNormOr( at - shoulder, f );
		XReach( r, i, shoulder + dir * Kv132, s, d );
	}
	/// <summary>"pedalLegs start=B".</summary>
	void XPedal( int r, bool on ) { XPostStart( r, MsgPedalLegs, on ); }
	/// <summary>"pointArm start=true useLeftArm=false target=P".</summary>
	void XPointArmRight( int r, Vector3 to ) { XMsgBegin( r ); XMsgSetV( r, 0, to ); XMsgSet( r, 9, 0f ); XMsgPost( r, MsgPointArm, 1f ); }
	/// <summary>"spineTwist start=true pos=P" (the extras' Twist).</summary>
	void XSpineTwistAt( int r, Vector3 to ) { XMsgBegin( r ); XMsgSetV( r, 0, to ); XMsgPost( r, MsgSpineTwist, 1f ); }
	/// <summary>"upperBodyFlinch start=true useLeftArm=false useRightArm=false pos=P".</summary>
	void XFlinchNoArms( int r, Vector3 pos ) { XMsgBegin( r ); XMsgSetV( r, 3, pos ); XMsgSet( r, 10, 0f ); XMsgSet( r, 11, 0f ); XMsgPost( r, MsgUpperBodyFlinch, 1f ); }

	// ---- yanked -------------------------------------------------------------------------------------------------------
	// floats: 0..2 point, 3 part, 4 force, 5 pull, 6..9 arm (start k, start d, k, d), 10..13 spine, 14 start time,
	// 15 ramp from, 16 time end, 17 ramp to, 18,19 legs, 20,21 pitch, 22 bend, 23 thresh, 24..26 hula, 27,28 relax,
	// 29 roll, 30..35 ground (leg k, d, arm k, d, spine k, d), 36 head, 37..39 head pos, 40 head index, 41 t,
	// 42 next relax, 43 down, 44 still, 45 finished
	/// <summary>Yanked::new. Slots: 0..2 point (zero: 2 m ahead of the chest), 3 part (chest), 4 force (1), 5 pull (kv60),
	/// 6 armStiffness (kv117), 7 armDamping (1), 8 spineStiffness (kv117), 9 spineDamping (1), 10 armStiffnessStart (kv5),
	/// 11 armDampingStart (kv78), 12 spineStiffnessStart (kv5), 13 spineDampingStart (kv78), 14 timeAtStartValues (kv116),
	/// 15 rampTimeFromStartValues (kv78), 16 timeStartEnd (kv5), 17 rampTimeToEndValues (1), 18 lowerBodyStiffness (kv21),
	/// 19 lowerBodyStiffnessEnd (kv65), 20 hipPitchForward (kv119), 21 hipPitchBack (1), 22 spineBend (kv74),
	/// 23 comVelRDSThresh (kv84), 24 hulaPeriod (kv17), 25 hipAmplitude (1), 26 spineAmplitude (1), 27 minRelaxPeriod
	/// (kv24), 28 maxRelaxPeriod (kv12), 29 rollHelp (0.5), 30 groundLegStiffness, 31 groundArmStiffness,
	/// 32 groundSpineStiffness (kv117), 33 groundLegDamping, 34 groundArmDamping, 35 groundSpineDamping (1),
	/// 36 useHeadLook (true), 37..39 headLookPos (zero: the pull point), 40 headLookInstanceIndex (-1).</summary>
	void XNewYanked( int r )
	{
		int T = XtYanked;
		XSV( r, T, 0, InV( r, 0, new Vector3( 0f, 0f, 0f ) ) );
		XSF( r, T, 3, (float)Math.Min( Math.Max( InI( r, 3, XHChest() ), 0 ), Ki127 ) );
		XSF( r, T, 4, In( r, 4, 1f ) ); XSF( r, T, 5, In( r, 5, Kv60 ) );
		XSF( r, T, 6, In( r, 10, Kv5 ) ); XSF( r, T, 7, In( r, 11, Kv78 ) ); XSF( r, T, 8, In( r, 6, Kv117 ) ); XSF( r, T, 9, In( r, 7, 1f ) );
		XSF( r, T, 10, In( r, 12, Kv5 ) ); XSF( r, T, 11, In( r, 13, Kv78 ) ); XSF( r, T, 12, In( r, 8, Kv117 ) ); XSF( r, T, 13, In( r, 9, 1f ) );
		XSF( r, T, 14, In( r, 14, Kv116 ) ); XSF( r, T, 15, In( r, 15, Kv78 ) ); XSF( r, T, 16, In( r, 16, Kv5 ) ); XSF( r, T, 17, In( r, 17, 1f ) );
		XSF( r, T, 18, In( r, 18, Kv21 ) ); XSF( r, T, 19, In( r, 19, Kv65 ) ); XSF( r, T, 20, In( r, 20, Kv119 ) ); XSF( r, T, 21, In( r, 21, 1f ) );
		XSF( r, T, 22, In( r, 22, Kv74 ) ); XSF( r, T, 23, In( r, 23, Kv84 ) ); XSF( r, T, 24, In( r, 24, Kv17 ) ); XSF( r, T, 25, In( r, 25, 1f ) );
		XSF( r, T, 26, In( r, 26, 1f ) ); XSF( r, T, 27, In( r, 27, Kv24 ) ); XSF( r, T, 28, In( r, 28, Kv12 ) ); XSF( r, T, 29, In( r, 29, 0.5f ) );
		XSF( r, T, 30, In( r, 30, Kv117 ) ); XSF( r, T, 31, In( r, 33, 1f ) ); XSF( r, T, 32, In( r, 31, Kv117 ) );
		XSF( r, T, 33, In( r, 34, 1f ) ); XSF( r, T, 34, In( r, 32, Kv117 ) ); XSF( r, T, 35, In( r, 35, 1f ) );
		XSB( r, T, 36, InB( r, 36, true ) ); XSV( r, T, 37, InV( r, 37, new Vector3( 0f, 0f, 0f ) ) ); XSF( r, T, 40, (float)InI( r, 40, -1 ) );
	}
	void XYankedEnd( int r )
	{
		XSB( r, XtYanked, 45, true );
		if ( XBF( r, XtYanked, 36 ) ) XHeadLookStop( r );
		XSetDone( r, XtYanked );
	}
	void XTickYanked( int r, XCtx c, float dt )
	{
		int T = XtYanked;
		var zero = new Vector3( 0f, 0f, 0f );
		var up = WorldUp();
		if ( XF( r, T, 41 ) == 0f )
		{
			if ( XZero( XVF( r, T, 0 ) ) ) XSV( r, T, 0, XPos( r, XHChest() ) + XFacing( r ) * 2f );
			if ( XZero( XVF( r, T, 37 ) ) ) XSV( r, T, 37, XVF( r, T, 0 ) );
			XBalanceBegin( r ); XBalancePost( r, XUnset );
			// "headLook start=true instanceIndex pos stiffness=kv117 damping=1" (the instance index rides in Ext1.x)
			if ( XBF( r, T, 36 ) )
			{
				XMsgBegin( r ); XMsgSet( r, 0, Kv117 ); XMsgSet( r, 1, 1f ); XMsgSetV( r, 3, XVF( r, T, 37 ) ); XMsgSet( r, 10, XF( r, T, 40 ) );
				XMsgPost( r, MsgHeadLook, 1f );
			}
			XSF( r, T, 42, XF( r, T, 28 ) );
		}
		float t = XF( r, T, 41 ) + dt; XSF( r, T, 41, t );
		float w = XWeight( r );
		int part = XIF( r, T, 3 );
		var point = XVF( r, T, 0 );
		var to = point - XPos( r, part );
		var dir = VNorm( XHoriz( to ) );
		if ( t < XF( r, T, 5 ) && XF( r, T, 4 ) > 0f ) XSpring( r, part, point, w * Kv5, w, w * XF( r, T, 4 ) );
		float feet = MathF.Min( XHeight( XPos( r, XFoot( 0 ) ) ), XHeight( XPos( r, XFoot( 1 ) ) ) );
		if ( !XBF( r, T, 43 ) && (c.vel.Length > XF( r, T, 23 ) || XHeight( c.com ) - feet < Kv10) ) XSB( r, T, 43, true );
		float speed = c.vel.Length;
		float still = speed < Kv24 ? XF( r, T, 44 ) + dt : 0f;
		XSF( r, T, 44, still );
		if ( XBF( r, T, 43 ) )
		{
			SetStiffnessMask( r, XF( r, T, 30 ), XF( r, T, 31 ), MaskLb, -1f );
			SetStiffnessMask( r, XF( r, T, 32 ), XF( r, T, 33 ), MaskUa, -1f );
			SetStiffnessMask( r, XF( r, T, 34 ), XF( r, T, 35 ), MaskUk, -1f );
			AddPartTorque( r, 0, Vector3.Cross( up, dir ) * (w * XF( r, T, 29 ) * Kv78) );
			if ( still > 1f ) XYankedEnd( r );
			return;
		}
		float st = XF( r, T, 14 ), rf = XF( r, T, 15 );
		float ak = XRamp( XF( r, T, 6 ), XF( r, T, 8 ), t, st, rf ), ad = XRamp( XF( r, T, 7 ), XF( r, T, 9 ), t, st, rf );
		float sk = XRamp( XF( r, T, 10 ), XF( r, T, 12 ), t, st, rf ), sd = XRamp( XF( r, T, 11 ), XF( r, T, 13 ), t, st, rf );
		float lk = XRamp( XF( r, T, 18 ), XF( r, T, 19 ), t, XF( r, T, 16 ), XF( r, T, 17 ) );
		float next = XF( r, T, 42 ) - dt;
		if ( next < 0f ) { float rr = CharRandom( r ); next = XF( r, T, 27 ) + (XF( r, T, 28 ) - XF( r, T, 27 )) * rr; }
		XSF( r, T, 42, next );
		float relax = next < Kv9 ? Kv135 : 1f;
		SetStiffnessMask( r, ak * relax, ad, MaskUa, -1f );
		SetStiffnessMask( r, sk * relax, sd, MaskUk, -1f );
		SetStiffnessMask( r, lk, 1f, MaskLb, -1f );
		float along = Vector3.Dot( dir, XFacing( r ) );
		float pull = XF( r, T, 5 );
		float fade = t < pull ? 1f : XRamp( 1f, 0f, t, pull, 1f );
		float pitch = (along > 0f ? XF( r, T, 20 ) : XF( r, T, 21 )) * along * fade;
		float sway = MathF.Sin( t / MathF.Max( XF( r, T, 24 ), Kv68 ) * 6.28318531f ) * fade;
		SetRelative( r, Spine0, 0, 0.5f * pitch );
		SetRelative( r, Spine0, 1, Kv24 * XF( r, T, 25 ) * sway );
		for ( int k = 1; k < 4; k++ )
		{
			SetRelative( r, SpineJ( k ), 0, -Kv17 * XF( r, T, 22 ) * along * fade );
			SetRelative( r, SpineJ( k ), 1, -Kv24 * XF( r, T, 26 ) * sway );
		}
		if ( t > XF( r, T, 16 ) + XF( r, T, 17 ) && still > 0.5f ) XYankedEnd( r );
	}

	// ---- dragged ------------------------------------------------------------------------------------------------------
	// floats: 0..2 arm (k, d, muscle), 3 radius tol, 4 length tol, 5..7 anchor, 8 part, 9 player, 10,11 want, 12 reach,
	// 13 twist, 14..16 dir, 17 speed, 18 delay, 19 force, 20 length, 21,22 grabbed s, 23,24 grabbed, 25 pulled, 26 t
	/// <summary>Dragged::new. Slots: 0 armStiffness (kv117), 1 armDamping (1), 2 armMuscleStiffness (1), 3 radiusTolerance
	/// (kv17), 4 lengthTolerance (kv78), 5..7 ropePos (zero: 2 m ahead of the chest), 8 ropedBodyPart (-1), 9 playerControl
	/// (false), 10 grabLeft, 11 grabRight (true), 12 reach (kv74), 13 armTwist (0), 14..16 direction (zero: facing),
	/// 17 speed (kv136), 18 delay (kv74), 19 force (kv119).</summary>
	void XNewDragged( int r )
	{
		int T = XtDragged;
		XSF( r, T, 0, In( r, 0, Kv117 ) ); XSF( r, T, 1, In( r, 1, 1f ) ); XSF( r, T, 2, In( r, 2, 1f ) );
		XSF( r, T, 3, In( r, 3, Kv17 ) ); XSF( r, T, 4, In( r, 4, Kv78 ) ); XSV( r, T, 5, InV( r, 5, new Vector3( 0f, 0f, 0f ) ) );
		XSF( r, T, 8, (float)Math.Min( Math.Max( InI( r, 8, -1 ), -1 ), Ki127 ) ); XSB( r, T, 9, InB( r, 9, false ) );
		XSB( r, T, 10, InB( r, 10, true ) ); XSB( r, T, 11, InB( r, 11, true ) ); XSF( r, T, 12, In( r, 12, Kv74 ) );
		XSF( r, T, 13, In( r, 13, 0f ) ); XSV( r, T, 14, InV( r, 14, new Vector3( 0f, 0f, 0f ) ) ); XSF( r, T, 17, In( r, 17, Kv136 ) );
		XSF( r, T, 18, In( r, 18, Kv74 ) ); XSF( r, T, 19, In( r, 19, Kv119 ) );
	}
	void XTickDragged( int r, XCtx c, float dt )
	{
		int T = XtDragged;
		var up = WorldUp();
		var chest = XPos( r, XHChest() );
		int part = XIF( r, T, 8 );
		if ( XF( r, T, 26 ) == 0f )
		{
			XBalanceBegin( r ); XBalancePost( r, XUnset );
			if ( XZero( XVF( r, T, 14 ) ) ) XSV( r, T, 14, XFacing( r ) );
			XSV( r, T, 14, XNormOr( XHoriz( XVF( r, T, 14 ) ), XAheadAxis() ) );
			if ( XZero( XVF( r, T, 5 ) ) ) XSV( r, T, 5, chest + XVF( r, T, 14 ) * 2f - up * Kv60 );
			XSF( r, T, 20, part == -1 ? (XVF( r, T, 5 ) - chest).Length - Kv24 : (XVF( r, T, 5 ) - XPos( r, part )).Length );
		}
		float t = XF( r, T, 26 ) + dt; XSF( r, T, 26, t );
		var dir = XVF( r, T, 14 );
		if ( t > XF( r, T, 18 ) ) XSV( r, T, 5, XVF( r, T, 5 ) + dir * (XF( r, T, 17 ) * dt) );
		var anchor = XVF( r, T, 5 );
		float w = XWeight( r );
		float cap = XF( r, T, 19 ) * w;
		float length = XF( r, T, 20 ), ltol = XF( r, T, 4 );
		bool taut = false;
		if ( part >= 0 )
		{
			float over = (anchor - XPos( r, part )).Length - length - ltol;
			if ( over > 0f ) { taut = true; XSpring( r, part, anchor, w * Kv5, w, cap ); }
		}
		if ( XBF( r, T, 25 ) ) SetStiffnessMask( r, Kv5, Kv119, MaskFb, -1f );
		for ( int i = 0; i < 2; i++ )
		{
			bool use = XBF( r, T, 9 ) ? XBF( r, T, 10 + i ) : part < 0;
			if ( !use ) continue;
			int hand = XHand( i );
			if ( XBF( r, T, 23 + i ) )
			{
				var to = anchor - dir * XF( r, T, 21 + i );
				if ( (to - XPos( r, hand )).Length > ltol ) taut = true;
				XSpring( r, hand, to, w * Kv35, w, cap * 0.5f );
				EffSetStiffness( r, LimbE( i, 1 ), XF( r, T, 0 ), XF( r, T, 1 ), XF( r, T, 2 ) );
				EffSetStiffness( r, LimbE( i, 2 ), XF( r, T, 0 ), XF( r, T, 1 ), XF( r, T, 2 ) );
			}
			else
			{
				var h = XPos( r, hand );
				float s = Clamp( Vector3.Dot( anchor - h, dir ), 0f, length );
				var to = anchor - dir * s;
				if ( (to - h).Length < XF( r, T, 3 ) ) { XSF( r, T, 21 + i, s ); XSB( r, T, 23 + i, true ); continue; }
				var target = chest + XClampMax( to - chest, XF( r, T, 12 ) );
				EffSetStiffness( r, LimbE( i, 1 ), XF( r, T, 0 ), XF( r, T, 1 ), XF( r, T, 2 ) );
				EffSetStiffness( r, LimbE( i, 2 ), XF( r, T, 0 ), XF( r, T, 1 ), XF( r, T, 2 ) );
				LimbIk( r, LimbE( i, 1 ), LimbE( i, 2 ), LimbP( i, 0 ), LimbP( i, Ki0 ), target, XF( r, T, 13 ), 0f, 1f - 2f * (float)i, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
			}
		}
		if ( taut != XBF( r, T, 25 ) )
		{
			XSB( r, T, 25, taut );
			XPedal( r, taut );
			if ( taut ) XBalanceStop( r );
		}
	}

	// ---- dangle -------------------------------------------------------------------------------------------------------
	// floats: 0 grab, 1 freq, 2..4 point, 5 hold, 6 t, 7,8 pedal (on, left), 9,10 hang (on, left), 11 reach, 12 reaching
	/// <summary>Dangle::new. Slots: 0 doGrab (false), 1 grabFrequency (0.5, clamped 0..1), 2..4 point (zero: 1 m over his
	/// head), 5 hold (true).</summary>
	void XNewDangle( int r )
	{
		int T = XtDangle;
		XSB( r, T, 0, InB( r, 0, false ) ); XSF( r, T, 1, Saturate( In( r, 1, 0.5f ) ) ); XSV( r, T, 2, InV( r, 2, new Vector3( 0f, 0f, 0f ) ) );
		XSB( r, T, 5, InB( r, 5, true ) ); XSF( r, T, 8, 1f ); XSF( r, T, 10, 2f ); XSF( r, T, 11, 1f );
	}
	float XDangleWait( int r ) => 1f + Kv5 * CharRandom( r );
	void XTickDangle( int r, XCtx c, float dt )
	{
		int T = XtDangle;
		var up = WorldUp();
		if ( XZero( XVF( r, T, 2 ) ) )
		{
			XSV( r, T, 2, XPos( r, Neck1 + 1 ) + up * 1f );
			XBalanceStop( r );
		}
		var point = XVF( r, T, 2 );
		float t = XF( r, T, 6 ) + dt; XSF( r, T, 6, t );
		float w = XWeight( r );
		if ( XBF( r, T, 5 ) )
		{
			for ( int i = 0; i < 2; i++ )
			{
				var at = point + Vector3.Cross( up, XFacing( r ) ) * (i == 0 ? Kv9 : -Kv9);
				XSpring( r, XHand( i ), at, w * 2f, w * Kv24, w * Kv24 );
			}
			XSpring( r, XHChest(), point - up * Kv18, w * Kv35, w * Kv12, w * Kv136 );
		}
		for ( int i = 0; i < 2; i++ )
		{
			EffSetStiffness( r, ClavicleOf( i ), Kv137, Kv137 / Kv31, -1f );
			EffSetStiffness( r, ShoulderOf( i ), Kv65, Kv65 / Kv31, -1f );
			EffSetStiffness( r, ElbowOf( i ), Kv32, Kv32 / Kv31, -1f );
			EffSetStiffness( r, LimbE( i, Ki0 ), Kv35, Kv35 / Kv31, -1f );
		}
		SetStiffnessMask( r, Kv5, Kv24, MaskUs, -1f );
		SetStiffnessMask( r, Kv5, Kv24, MaskLb, -1f );
		float hl = XF( r, T, 10 ) - dt;
		if ( hl < 0f ) { XSB( r, T, 9, !XBF( r, T, 9 ) ); hl = XDangleWait( r ); }
		XSF( r, T, 10, hl );
		if ( XBF( r, T, 9 ) )
		{
			float s = MathF.Sin( t * Kv33 ) * Kv116;
			SetRelative( r, HipL, 0, s ); SetRelative( r, HipR, 0, s );
		}
		float pl = XF( r, T, 8 ) - dt;
		if ( pl < 0f ) { bool p = !XBF( r, T, 7 ); XSB( r, T, 7, p ); pl = XDangleWait( r ); XPedal( r, p ); }
		XSF( r, T, 8, pl );
		if ( !XBF( r, T, 0 ) ) return;
		float reach = XF( r, T, 11 ) - dt;
		if ( reach < 0f )
		{
			bool reaching = !XBF( r, T, 12 );
			XSB( r, T, 12, reaching );
			reach = reaching ? 1f : XDangleWait( r ) * (1f + Kv5 * (1f - XF( r, T, 1 )));
			if ( reaching ) XHeadLook( r, point, Kv117, 1f, XUnset ); else XHeadLookStop( r );
		}
		XSF( r, T, 11, reach );
		if ( XBF( r, T, 12 ) )
		{
			for ( int i = 0; i < 2; i++ )
				LimbIk( r, LimbE( i, 1 ), LimbE( i, 2 ), LimbP( i, 0 ), LimbP( i, Ki0 ), point + up * Kv9, 0f, 0f, 1f - 2f * (float)i, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
		}
	}

	// ---- carried ------------------------------------------------------------------------------------------------------
	// floats: 0..2 point, 3 hold, 4..9 stiffness (trunk, leg, arm, clavicle, neck, still leg)
	/// <summary>Carried::new. Slots: 0..2 point (zero: kv119 over his pelvis), 3 hold (true), 4 trunkStiffness (kv64),
	/// 5 legStiffness (2), 6 armStiffness (kv12), 7 clavicleStiffness (kv84), 8 neckStiffness (kv32), 9 stillLegStiffness (kv84).</summary>
	void XNewCarried( int r )
	{
		int T = XtCarried;
		XSV( r, T, 0, InV( r, 0, new Vector3( 0f, 0f, 0f ) ) ); XSB( r, T, 3, InB( r, 3, true ) );
		XSF( r, T, 4, In( r, 4, Kv64 ) ); XSF( r, T, 5, In( r, 5, 2f ) ); XSF( r, T, 6, In( r, 6, Kv12 ) );
		XSF( r, T, 7, In( r, 7, Kv84 ) ); XSF( r, T, 8, In( r, 8, Kv32 ) ); XSF( r, T, 9, In( r, 9, Kv84 ) );
	}
	void XTickCarried( int r, XCtx c, float dt )
	{
		int T = XtCarried;
		if ( XZero( XVF( r, T, 0 ) ) ) XSV( r, T, 0, XPos( r, 0 ) + WorldUp() * Kv119 );
		bool still = PVel( r, 0 ).Length < Kv24;
		SetStiffnessMask( r, XF( r, T, 4 ), 0.5f, MaskUs, -1f );
		SetStiffnessMask( r, still ? XF( r, T, 9 ) : XF( r, T, 5 ), 0.5f, MaskLl, -1f );
		SetStiffnessMask( r, XF( r, T, 9 ), 0.5f, MaskLr, -1f );
		SetStiffnessMask( r, XF( r, T, 6 ), 0.5f, MaskUa, -1f );
		SetStiffnessMask( r, XF( r, T, 7 ), 0.5f, MaskUc, -1f );
		SetStiffnessMask( r, XF( r, T, 8 ), 1f, MaskUn, -1f );
		if ( XBF( r, T, 3 ) )
		{
			float w = XWeight( r );
			XSpring( r, 0, XVF( r, T, 0 ), w * Kv38, w * Kv64, w * 2f );
		}
	}

	// ---- buoyancy -----------------------------------------------------------------------------------------------------
	// floats: 0 buoyancy, 1 chest, 2 damping, 3..5 point, 6..8 normal, 9 righting, 10 strength, 11 time, 12 t
	/// <summary>Buoyancy::new. Slots: 0 buoyancy (kv138), 1 chestBuoyancy (0.5), 2 damping (kv5), 3..5 surfacePoint (zero:
	/// the chest when it starts), 6..8 surfaceNormal (up), 9 righting (true), 10 rightingStrength (kv24), 11 rightingTime (2).</summary>
	void XNewBuoyancy( int r )
	{
		int T = XtBuoyancy;
		XSF( r, T, 0, In( r, 0, Kv138 ) ); XSF( r, T, 1, In( r, 1, 0.5f ) ); XSF( r, T, 2, In( r, 2, Kv5 ) );
		XSV( r, T, 3, InV( r, 3, new Vector3( 0f, 0f, 0f ) ) ); XSV( r, T, 6, XNormOr( InV( r, 6, WorldUp() ), WorldUp() ) );
		XSB( r, T, 9, InB( r, 9, true ) ); XSF( r, T, 10, In( r, 10, Kv24 ) ); XSF( r, T, 11, In( r, 11, 2f ) );
	}
	void XTickBuoyancy( int r, XCtx c, float dt )
	{
		int T = XtBuoyancy;
		int chest = XHChest();
		if ( XZero( XVF( r, T, 3 ) ) ) XSV( r, T, 3, XPos( r, chest ) );
		var point = XVF( r, T, 3 ); var n = XVF( r, T, 6 );
		bool wet = false;
		float weight = XWeight( r );
		for ( int k = 0; k < Ki111; k++ )
		{
			var p = PartOf( r, k );
			float m = PartMass( k );
			float under = Saturate( Vector3.Dot( point - p.m.d, n ) / Kv60 );
			if ( under > 0f )
			{
				wet = true;
				float ch = k == chest ? XF( r, T, 1 ) * weight * Kv78 : 0f;
				AddPartForce( r, k, (n * (m * Kv115 * XF( r, T, 0 ) + ch) - p.v * (m * XF( r, T, 2 ))) * under );
			}
		}
		if ( !wet ) return;
		float t = XF( r, T, 12 ) + dt; XSF( r, T, 12, t );
		SetStiffnessMask( r, Kv35, Kv20, MaskFb, -1f );
		if ( XBF( r, T, 9 ) && t < XF( r, T, 11 ) )
		{
			var spine = VNorm( XPos( r, chest ) - XPos( r, 0 ) );
			var front = VNorm( Vector3.Cross( XPos( r, ClavL + 1 ) - XPos( r, ClavR + 1 ), spine ) );
			float ease = 1f - t / MathF.Max( XF( r, T, 11 ), Kv51 );
			var tq = Vector3.Cross( front, n ) * (XF( r, T, 10 ) * weight * ease);
			AddPartTorque( r, chest, tq );
			AddPartTorque( r, 0, tq );
		}
	}

	// ---- animPose -----------------------------------------------------------------------------------------------------
	// floats: 0 mask, 1..4 global (stiffness, damping, muscle stiffness, grav comp), 5..24 regions (LeftArm, RightArm,
	// Spine, LeftLeg, RightLeg; 4 each), 25..27 overrides (headlook, pointArm, pointGun), 28..31 connected (L hand,
	// R hand, L foot, R foot), 32..34 plane, 35 frozen; XaAnimPose: the pose per joint (w 1 set)
	/// <summary>AnimPose::new. Slots: 0 pose (1: the joints posted with XPoseJoint, the reference's "pose" string; else
	/// empty, i.e. hold the pose he is in), 1 mask (fb), 2 stiffness (kv21), 3 damping (1), 4 muscleStiffness (-1),
	/// 5 gravityCompensation (0), 6..25 per region (LeftArm, RightArm, Spine, LeftLeg, RightLeg) stiffness, damping,
	/// muscleStiffness, gravComp (-1: the global one), 26 overideHeadlook, 27 overidePointArm, 28 overidePointGun (false),
	/// 29 connectedLeftHand, 30 connectedRightHand, 31 connectedLeftFoot, 32 connectedRightFoot (0), 33..35
	/// vDampenPlaneNormal (zero: off).</summary>
	void XNewAnimPose( int r )
	{
		int T = XtAnimPose;
		XSF( r, T, 0, (float)InI( r, 1, MaskFb ) );
		XSF( r, T, 1, In( r, 2, Kv21 ) ); XSF( r, T, 2, In( r, 3, 1f ) ); XSF( r, T, 3, In( r, 4, -1f ) ); XSF( r, T, 4, In( r, 5, 0f ) );
		for ( int k = 0; k < 20; k++ ) XSF( r, T, 5 + k, In( r, 6 + k, -1f ) );
		XSB( r, T, 25, InB( r, 26, false ) ); XSB( r, T, 26, InB( r, 27, false ) ); XSB( r, T, 27, InB( r, 28, false ) );
		for ( int k = 0; k < 4; k++ ) XSB( r, T, 28 + k, InI( r, 29 + k, 0 ) != 0 );
		XSV( r, T, 32, VNorm( InV( r, 33, new Vector3( 0f, 0f, 0f ) ) ) );
		bool posted = InI( r, 0, 0 ) == 1;
		for ( int j = 0; j < Parts; j++ ) XSA( r, XaAnimPose, j, posted && j < Joints ? XA( r, XaPoseIn, j ) : new Vector4( 0f, 0f, 0f, 0f ) );
	}
	void XTickAnimPose( int r, XCtx c, float dt )
	{
		int T = XtAnimPose;
		int mine = MaskJoints( XIF( r, T, 0 ) );
		if ( !XBF( r, T, 35 ) )
		{
			XSB( r, T, 35, true );
			bool empty = true;
			for ( int j = 0; j < Joints; j++ ) if ( XA( r, XaAnimPose, j ).w > 0.5f ) empty = false;
			if ( empty ) for ( int j = 0; j < Joints; j++ ) if ( ((mine >> j) & 1) != 0 ) XSA( r, XaAnimPose, j, new Vector4( Actual( r, j ), 1f ) );
		}
		int skip = 0;
		if ( XBF( r, T, 25 ) ) skip |= (1 << Neck0) | (1 << Neck1);
		if ( XBF( r, T, 26 ) ) skip |= MaskJoints( MaskUl );
		if ( XBF( r, T, 27 ) ) skip |= MaskJoints( MaskUr );
		for ( int i = 0; i < 5; i++ )
		{
			// connected = [left hand, right hand, false, left foot, right foot]
			bool conn = i == 0 ? XBF( r, T, 28 ) : (i == 1 ? XBF( r, T, 29 ) : (i == 2 ? false : (i == 3 ? XBF( r, T, 30 ) : XBF( r, T, 31 ))));
			float v0 = XF( r, T, 5 + i * 4 ) < 0f ? XF( r, T, 1 ) : XF( r, T, 5 + i * 4 );
			float v1 = XF( r, T, 6 + i * 4 ) < 0f ? XF( r, T, 2 ) : XF( r, T, 6 + i * 4 );
			float v2 = XF( r, T, 7 + i * 4 ) < 0f ? XF( r, T, 3 ) : XF( r, T, 7 + i * 4 );
			float v3 = XF( r, T, 8 + i * 4 ) < 0f ? XF( r, T, 4 ) : XF( r, T, 8 + i * 4 );
			float s = conn ? v0 * 0.5f : v0;
			int region = MaskJoints( i == 0 ? MaskUl : (i == 1 ? MaskUr : (i == 2 ? MaskUk : (i == 3 ? MaskLl : MaskLr))) );
			for ( int j = 0; j < Joints; j++ )
			{
				if ( ((region >> j) & 1) == 0 || ((skip >> j) & 1) != 0 || ((mine >> j) & 1) == 0 ) continue;
				bool tip = j == WristL || j == WristR || j == AnkleL || j == AnkleR;
				float ms = tip ? Kv139 : (v2 >= 0f ? v2 : -1f);
				EffSetStiffness( r, j, s, v1, ms );
				SetOpposeGravity( r, j, v3 );
			}
		}
		for ( int j = 0; j < Joints; j++ )
		{
			var a = XA( r, XaAnimPose, j );
			if ( a.w > 0.5f && ((skip >> j) & 1) == 0 ) SetDesired( r, j, a.xyz );
		}
		var plane = XVF( r, T, 32 );
		if ( !XZero( plane ) )
		{
			for ( int k = 0; k < Ki111; k++ )
			{
				float v = Vector3.Dot( PVel( r, k ), plane );
				AddPartForce( r, k, plane * (-v * PartMass( k ) * Kv31) );
			}
		}
	}

	// ---- armsWindmill -------------------------------------------------------------------------------------------------
	// floats: 0..9 left circle (normal 3, centre 3, part, r1, r2, speed), 10..19 right, 20..24 deltas, 25..28 gains
	// (shoulder k, d, elbow k, d), 29 phase, 30 twist, 31,32 spin (threshold, gain), 33,34 elbow min, 35 mirror,
	// 36 adaptive, 37,38 use, 39 disable on impact, 40,41 angle, 42,43 hit
	/// <summary>ArmsWindmill::new. Slots: 0..2 leftNormal (his frame: x forward, y left, z up; (0 1 0)), 3..5 leftCentre
	/// (kv9, kv17, kv68), 6 leftPartID (chest), 7 leftRadius1, 8 leftRadius2 (kv10), 9 leftSpeed (1), 10..19 the same for
	/// the right ((0 -1 0), (kv9, -kv17, kv68)), 20 radius1Delta, 21 radius2Delta, 22 speedDelta (0), 23 shoulderStiffness
	/// (kv21), 24 shoulderDamping (1), 25 elbowStiffness (kv21), 26 elbowDamping (1), 27 shoulderStiffnessDelta,
	/// 28 elbowStiffnessDelta (0), 29 phaseOffset (pi), 30 IKtwist (0), 31 angVelThreshold (kv78), 32 angVelGain (1),
	/// 33 leftElbowMin, 34 rightElbowMin (kv24), 35 mirrorMode (0), 36 adaptiveMode (false), 37 forceSync (false),
	/// 38 useLeft, 39 useRight, 40 disableOnImpact (true).</summary>
	void XNewWindmill( int r )
	{
		int T = XtWindmill;
		for ( int i = 0; i < 2; i++ )
		{
			float y = i == 0 ? 1f : -1f;
			int b = i * 10;
			XSV( r, T, b, XNormOr( InV( r, b, new Vector3( 0f, y, 0f ) ), new Vector3( 0f, 1f, 0f ) ) );
			XSV( r, T, b + 3, InV( r, b + 3, new Vector3( Kv9, Kv17 * y, Kv68 ) ) );
			XSF( r, T, b + 6, (float)Math.Min( Math.Max( InI( r, b + 6, XHChest() ), 0 ), Ki127 ) );
			XSF( r, T, b + 7, In( r, b + 7, Kv10 ) ); XSF( r, T, b + 8, In( r, b + 8, Kv10 ) ); XSF( r, T, b + 9, In( r, b + 9, 1f ) );
		}
		XSF( r, T, 20, In( r, 20, 0f ) ); XSF( r, T, 21, In( r, 21, 0f ) ); XSF( r, T, 22, In( r, 22, 0f ) );
		XSF( r, T, 23, In( r, 27, 0f ) ); XSF( r, T, 24, In( r, 28, 0f ) );
		XSF( r, T, 25, In( r, 23, Kv21 ) ); XSF( r, T, 26, In( r, 24, 1f ) ); XSF( r, T, 27, In( r, 25, Kv21 ) ); XSF( r, T, 28, In( r, 26, 1f ) );
		XSF( r, T, 29, InB( r, 37, false ) ? 0f : In( r, 29, 3.14159265f ) );
		XSF( r, T, 30, In( r, 30, 0f ) ); XSF( r, T, 31, In( r, 31, Kv78 ) ); XSF( r, T, 32, In( r, 32, 1f ) );
		XSF( r, T, 33, In( r, 33, Kv24 ) ); XSF( r, T, 34, In( r, 34, Kv24 ) ); XSF( r, T, 35, (float)InI( r, 35, 0 ) );
		XSB( r, T, 36, InB( r, 36, false ) ); XSB( r, T, 37, InB( r, 38, true ) ); XSB( r, T, 38, InB( r, 39, true ) ); XSB( r, T, 39, InB( r, 40, true ) );
	}
	void XTickWindmill( int r, XCtx c, float dt )
	{
		int T = XtWindmill;
		float over = XBF( r, T, 36 ) ? MathF.Max( c.angvel.Length - XF( r, T, 31 ), 0f ) : 0f;
		if ( over > 0f )
		{
			for ( int i = 0; i < 2; i++ )
			{
				int b = i * 10;
				XSF( r, T, b + 7, XF( r, T, b + 7 ) + XF( r, T, 20 ) * dt );
				XSF( r, T, b + 8, XF( r, T, b + 8 ) + XF( r, T, 21 ) * dt );
				XSF( r, T, b + 9, XF( r, T, b + 9 ) + XF( r, T, 22 ) * dt );
			}
			XSF( r, T, 25, XF( r, T, 25 ) + XF( r, T, 23 ) * dt );
			XSF( r, T, 27, XF( r, T, 27 ) + XF( r, T, 24 ) * dt );
		}
		var fwd = XFacing( r );
		var up = XNormOr( CharUp( r ), WorldUp() );
		var left = Vector3.Cross( up, fwd );
		for ( int i = 0; i < 2; i++ )
		{
			if ( XBF( r, T, 39 ) && XTouched( r, XHand( i ) ) ) XSB( r, T, 42 + i, true );
			if ( !XBF( r, T, 37 + i ) || XBF( r, T, 42 + i ) ) continue;
			int b = i * 10;
			float dir = i == 1 && XIF( r, T, 35 ) == 1 ? -1f : 1f;
			float ang = XF( r, T, 40 + i ) + dir * XF( r, T, b + 9 ) * (1f + over * XF( r, T, 32 )) * 6.28318531f * dt;
			XSF( r, T, 40 + i, ang );
			float th = ang - (i == 1 ? XF( r, T, 29 ) : 0f);
			var nl = XVF( r, T, b ); var cl = XVF( r, T, b + 3 );
			var n = XNormOr( fwd * nl.x + left * nl.y + up * nl.z, left );
			var u = VNorm( Vector3.Cross( n, MathF.Abs( Vector3.Dot( n, up ) ) > Kv28 ? fwd : up ) );
			var v = Vector3.Cross( n, u );
			var target = XPos( r, XIF( r, T, b + 6 ) ) + (fwd * cl.x + left * cl.y + up * cl.z) + u * (XF( r, T, b + 7 ) * MathF.Cos( th )) + v * (XF( r, T, b + 8 ) * MathF.Sin( th ));
			EffSetStiffness( r, LimbE( i, 1 ), XF( r, T, 25 ), XF( r, T, 26 ), -1f );
			EffSetStiffness( r, LimbE( i, 2 ), XF( r, T, 27 ), XF( r, T, 28 ), -1f );
			LimbIk( r, LimbE( i, 1 ), LimbE( i, 2 ), LimbP( i, 0 ), LimbP( i, Ki0 ), target, XF( r, T, 30 ), 0f, 1f - 2f * (float)i, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
			int e2 = LimbE( i, 2 );
			SetDesiredK( r, e2, 0, MathF.Max( DesiredK( r, e2, 0 ), XF( r, T, 33 + i ) ) );
		}
	}

	// ---- spineTwist ---------------------------------------------------------------------------------------------------
	// floats: 0..2 pos, 3 offset, 4..6 vel, 7 excess, 8,9 k, 10 clavicles, 11 always, 12 twisting (0 none, 1 off, 2 on)
	/// <summary>Twist::new. Slots: 0..2 pos (zero: off to his left, a little behind), 3 offset (0), 4 velX, 5 velY,
	/// 6 velZ (0), 7 spineTwistExcess (kv140), 8 spStrength (kv21), 9 spDamping (2), 10 twistClavicles (true),
	/// 11 allwaysTwist (false).</summary>
	void XNewTwist( int r )
	{
		int T = XtTwist;
		XSV( r, T, 0, InV( r, 0, new Vector3( 0f, 0f, 0f ) ) ); XSF( r, T, 3, In( r, 3, 0f ) );
		XSV( r, T, 4, new Vector3( In( r, 4, 0f ), In( r, 5, 0f ), In( r, 6, 0f ) ) ); XSF( r, T, 7, In( r, 7, Kv140 ) );
		XSF( r, T, 8, In( r, 8, Kv21 ) ); XSF( r, T, 9, In( r, 9, 2f ) ); XSB( r, T, 10, InB( r, 10, true ) ); XSB( r, T, 11, InB( r, 11, false ) );
	}
	void XTickTwist( int r, XCtx c, float dt )
	{
		int T = XtTwist;
		int chest = XHChest();
		var f = XFacing( r );
		if ( XZero( XVF( r, T, 0 ) ) ) XSV( r, T, 0, XPos( r, chest ) + Vector3.Cross( WorldUp(), f ) * Kv12 - f * 0.5f );
		var vel = XVF( r, T, 4 );
		var pos = XVF( r, T, 0 ) + vel * dt;
		XSV( r, T, 0, pos );
		var p = PartOf( r, 0 );
		var n = VNorm( pos + (vel - p.v) * Kv78 - p.m.d );
		float twist = MathF.Atan2( Vector3.Dot( p.m.b, n ), -Vector3.Dot( p.m.c, n ) ) + XF( r, T, 3 );
		bool on = XBF( r, T, 11 ) || MathF.Abs( twist ) < Kv20 * 3.14159265f;
		XSF( r, T, 12, on ? 2f : 1f );
		if ( !on ) return;
		SetStiffnessMask( r, XF( r, T, 8 ), XF( r, T, 9 ), MaskUs, -1f );
		float ex = XF( r, T, 7 );
		float sum0 = 0f, sum1 = 0f;
		for ( int k = 0; k < 4; k++ ) { sum0 += XLimit( SpineJ( k ), Ki1 ) * (1f + ex); sum1 += XLimit( SpineJ( k ), Ki2 ) * (1f + ex); }
		float upz = MathF.Abs( XHeight( VNorm( XPos( r, chest ) - XPos( r, 0 ) ) ) );
		float x = Clamp( upz * twist, sum0, sum1 );
		for ( int k = 0; k < 4; k++ )
		{
			int j = SpineJ( k );
			float lo = XLimit( j, Ki1 ) * (1f + ex), hi = XLimit( j, Ki2 ) * (1f + ex);
			SetDesiredK( r, j, 2, (x >= 0f ? hi / sum1 : lo / sum0) * x );
		}
		if ( XBF( r, T, 10 ) )
		{
			SetDesiredK( r, ClavR, 0, x );
			SetDesiredK( r, ClavL, 0, -x );
		}
	}

	// ---- wave ---------------------------------------------------------------------------------------------------------
	// floats: 0 side (1 right), 1 time, 2 rate, 3 size, 4 t
	/// <summary>Wave::new. Slots: 0 right (true), 1 time (kv141), 2 rate (2), 3 size (kv142).</summary>
	void XNewWave( int r )
	{
		int T = XtWave;
		XSB( r, T, 0, InB( r, 0, true ) ); XSF( r, T, 1, In( r, 1, Kv141 ) ); XSF( r, T, 2, In( r, 2, 2f ) ); XSF( r, T, 3, In( r, 3, Kv142 ) );
	}
	void XTickWave( int r, XCtx c, float dt )
	{
		int T = XtWave;
		float Up = Kv24, Down = Kv24;
		float t = XF( r, T, 4 ) + dt; XSF( r, T, 4, t );
		int i = XIF( r, T, 0 );
		var f = XFacing( r );
		var left = Vector3.Cross( WorldUp(), f );
		var outv = i == 0 ? left : -left;
		var shoulder = XPos( r, LimbP( i, 0 ) );
		float time = XF( r, T, 1 );
		Vector3 to;
		if ( t < Up + time )
		{
			float rise = MathF.Min( t / Up, 1f );
			float sway = MathF.Sin( t * XF( r, T, 2 ) * 6.28318531f ) * XF( r, T, 3 ) * rise;
			to = shoulder + outv * (Kv140 + sway) + WorldUp() * Kv10 * rise + f * Kv68;
		}
		else to = shoulder + outv * Kv8;
		SetStiffnessMask( r, Kv21, 1f, i == 0 ? MaskUl : MaskUr, -1f );
		LimbIk( r, LimbE( i, 1 ), LimbE( i, 2 ), LimbP( i, 0 ), LimbP( i, Ki0 ), to, 0f, 0f, 1f - 2f * (float)i, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
		if ( t > Up + time + Down ) XSetDone( r, T );
	}

	// ---- breathe (also inside splitBody and shootDodge) --------------------------------------------------------------
	// floats at base b: b s, b+1 joints (bits), b+2 scale, b+3 t, b+4 last; the wrote array: x the value, w 1 written
	/// <summary>Breathe::new. Slots: 0 stiffness (kv31), 1 effectorMask (us), 2 breathingScale (1).</summary>
	void XNewBreathe( int r )
	{
		XInitBreathe( r, XtBreathe, 0, XaBreatheWrote, In( r, 0, Kv31 ), MaskJoints( InI( r, 1, MaskUs ) ), In( r, 2, 1f ) );
	}
	void XInitBreathe( int r, int t, int b, int a, float s, int joints, float scale )
	{
		XSF( r, t, b, s ); XSF( r, t, b + 1, (float)joints ); XSF( r, t, b + 2, scale ); XSF( r, t, b + 3, 0f ); XSF( r, t, b + 4, 0f );
		for ( int j = 0; j < Parts; j++ ) XSA( r, a, j, new Vector4( 0f, 0f, 0f, 0f ) );
	}
	/// <summary>Breathe::tick: the spine's lean1 breathes in and out over kv84 s, kv131 deep; a joint someone else wrote
	/// since takes the whole lean, one it kept takes only the change.</summary>
	void XTickBreathe( int r, int t, int b, int a, float dt )
	{
		float time = XF( r, t, b + 3 ) + dt; XSF( r, t, b + 3, time );
		float s = XF( r, t, b );
		float lean = -Kv131 * XF( r, t, b + 2 ) * (0.5f - 0.5f * MathF.Cos( time * 6.28318531f / Kv84 ));
		int joints = XIF( r, t, b + 1 );
		float last = XF( r, t, b + 4 );
		for ( int j = 0; j < Joints; j++ )
		{
			if ( ((joints >> j) & 1) == 0 ) continue;
			EffSetStiffness( r, j, s, 1f, -1f );
			float d = DesiredK( r, j, 0 );
			var wr = XA( r, a, j );
			d += wr.w > 0.5f && d == wr.x ? lean - last : lean;
			SetDesiredK( r, j, 0, d );
			XSA( r, a, j, new Vector4( d, 0f, 0f, 1f ) );
		}
		EffSetStiffness( r, Neck0, s * Kv28, 1f, -1f );
		XSF( r, t, b + 4, lean );
	}

	// ---- softKeyframe (also inside splitBody) -------------------------------------------------------------------------
	// floats at base b: b follow, b+1 most, b+2 slower, b+3 yaw, b+4..6 target, b+7 parts (bits), b+8 pose taken
	/// <summary>SoftKeyframe::new. Slots: 0 followMultiplier (kv31), 1 maxAcceleration (kv25), 2 goSlowerWhenWeaker (true),
	/// 3 yawOffset (0), 4..6 targetPosition (zero: wherever his pelvis is), 7 mask (fb; the parts are the joints' children).</summary>
	void XNewSoftKf( int r )
	{
		XInitSoftKf( r, XtSoftKf, 0, In( r, 0, Kv31 ), In( r, 1, Kv25 ), InB( r, 2, true ), In( r, 3, 0f ), InV( r, 4, new Vector3( 0f, 0f, 0f ) ), MaskJoints( InI( r, 7, MaskFb ) ) << 1 );
	}
	void XInitSoftKf( int r, int t, int b, float follow, float most, bool slower, float yaw, Vector3 target, int parts )
	{
		XSF( r, t, b, follow ); XSF( r, t, b + 1, most ); XSB( r, t, b + 2, slower ); XSF( r, t, b + 3, yaw );
		XSV( r, t, b + 4, target ); XSF( r, t, b + 7, (float)parts ); XSF( r, t, b + 8, 0f );
	}
	void XTickSoftKf( int r, int t, int b, int a, XCtx c )
	{
		var pelvis = XPos( r, 0 );
		int parts = XIF( r, t, b + 7 );
		if ( !XBF( r, t, b + 8 ) )
		{
			XSB( r, t, b + 8, true );
			for ( int k = 0; k < Parts; k++ ) if ( ((parts >> k) & 1) != 0 ) XSA( r, a, k, new Vector4( XPos( r, k ) - pelvis, 0f ) );
		}
		var target = XVF( r, t, b + 4 );
		bool none = XZero( target );
		var anchor = none ? pelvis : target;
		var v0 = none ? PVel( r, 0 ) : new Vector3( 0f, 0f, 0f );
		var turn = QAxis( WorldUp(), XF( r, t, b + 3 ) );
		float follow = XF( r, t, b ), most = XF( r, t, b + 1 );
		for ( int k = 0; k < Parts; k++ )
		{
			if ( ((parts >> k) & 1) == 0 ) continue;
			var gap = anchor + QRot( turn, XA( r, a, k ).xyz ) - XPos( r, k );
			var acc = XClampMax( gap * follow - (PVel( r, k ) - v0) * 2f * MathF.Sqrt( MathF.Max( follow, 0f ) ), most );
			if ( XBF( r, t, b + 2 ) ) acc *= MathF.Min( MathF.Sqrt( MathF.Max( Strength( r, k - 1 ), 0f ) ) / Kv21, 1f );
			AddPartForce( r, k, acc * PartMass( k ) );
		}
	}

	// ---- splitBody ----------------------------------------------------------------------------------------------------
	// floats: 0..2 aim, 3 pose mask (bits), 4 hard (part bits), 5 grav (bits), 6,7 s, 8,9 ctrl, 10 gun (-1), 11 support
	// (-1), 12 constrain, 13 orient, 14 limits, 15 stable on, 16,17 stable, 18 recoil on, 19,20 recoil (amount, time),
	// 21 relax, 22 kick, 23 t, 24 pose taken, 25..28 turn, 29..31 start 0, 32..34 start 1, 40..48 soft keyframe,
	// 50..54 breathe
	/// <summary>SplitBody::new. Slots: 0..2 aimTarget (zero: straight ahead), 3 activePoseMask (uk), 4 hardConstraintMask
	/// (none), 5 softConstraintMask (none), 6 gravityCompensationMask (ub), 7 stiffness (kv21), 8 damping (1),
	/// 9 controllerStiffness (kv126), 10 controllerDamping (1), 11 leftHandWeaponIndex (-1), 12 rightHandWeaponIndex (0),
	/// 13 constrainHands (true), 14 controlHandOrientation (true), 15 leftHandStatus (2), 16 rightHandStatus (1),
	/// 17 adjustJointLimits (true), 18 handStable (false), 19 handStableStiff (kv126), 20 handStableDamp (1),
	/// 21 recoilRelax (true), 22 recoilRelaxAmount (0.5), 23 recoilRelaxTime (kv24), 24 breathingScale (1),
	/// 25 fireWeapon (sent alone while it runs: a shot).</summary>
	void XNewSplit( int r )
	{
		int T = XtSplit;
		XSV( r, T, 0, InV( r, 0, new Vector3( 0f, 0f, 0f ) ) );
		XSF( r, T, 3, (float)MaskJoints( InI( r, 3, MaskUk ) ) );
		int hard = InI( r, 4, -1 ), soft = InI( r, 5, -1 );
		XSF( r, T, 4, hard < 0 ? 0f : (float)(MaskJoints( hard ) << 1) );
		XSF( r, T, 5, (float)MaskJoints( InI( r, 6, MaskUb ) ) );
		XSF( r, T, 6, In( r, 7, Kv21 ) ); XSF( r, T, 7, In( r, 8, 1f ) ); XSF( r, T, 8, In( r, 9, Kv126 ) ); XSF( r, T, 9, In( r, 10, 1f ) );
		int w0 = InI( r, 11, -1 ), w1 = InI( r, 12, 0 ), s0 = InI( r, 15, 2 ), s1 = InI( r, 16, 1 );
		int gun = s0 == 1 && w0 >= 0 ? 0 : (s1 == 1 && w1 >= 0 ? 1 : -1);
		int support = -1;
		if ( gun >= 0 && (gun == 0 ? s1 : s0) == 2 ) support = 1 - gun;
		XSF( r, T, 10, (float)gun ); XSF( r, T, 11, (float)support );
		XSB( r, T, 12, InB( r, 13, true ) ); XSB( r, T, 13, InB( r, 14, true ) ); XSB( r, T, 14, InB( r, 17, true ) );
		XSB( r, T, 15, InB( r, 18, false ) ); XSF( r, T, 16, In( r, 19, Kv126 ) ); XSF( r, T, 17, In( r, 20, 1f ) );
		XSB( r, T, 18, InB( r, 21, true ) ); XSF( r, T, 19, In( r, 22, 0.5f ) ); XSF( r, T, 20, In( r, 23, Kv24 ) );
		XInitSoftKf( r, T, 40, Kv31, Kv25, true, 0f, new Vector3( 0f, 0f, 0f ), soft < 0 ? 0 : MaskJoints( soft ) << 1 );
		XInitBreathe( r, T, 50, XaSplitBreatheWrote, XF( r, T, 6 ), MaskJoints( MaskUs ), In( r, 24, 1f ) );
	}
	int XSplitHand( int i ) => LimbP( i, Ki0 );
	void XFireSplit( int r )
	{
		XSB( r, XtSplit, 22, true );
		if ( XBF( r, XtSplit, 18 ) ) XSF( r, XtSplit, 21, XF( r, XtSplit, 20 ) );
	}
	void XStopSplit( int r )
	{
		if ( !XBF( r, XtSplit, 14 ) ) return;
		EffSetSoftLimit( r, ElbowL, 0, 0f, 0f, 0f, 0f, false, false );
		EffSetSoftLimit( r, ElbowR, 0, 0f, 0f, 0f, 0f, false, false );
	}
	void XTickSplit( int r, XCtx c, float dt )
	{
		int T = XtSplit;
		var up = WorldUp();
		int gun = XIF( r, T, 10 ), support = XIF( r, T, 11 );
		if ( !XBF( r, T, 24 ) )
		{
			XSB( r, T, 24, true );
			int pm = XIF( r, T, 3 );
			for ( int j = 0; j < Joints; j++ ) XSA( r, XaSplitPose, j, ((pm >> j) & 1) != 0 ? new Vector4( Actual( r, j ), 1f ) : new Vector4( 0f, 0f, 0f, 0f ) );
			int hp = XIF( r, T, 4 );
			for ( int k = 0; k < Parts; k++ ) if ( ((hp >> k) & 1) != 0 ) { XSA( r, XaSplitHoldPos, k, new Vector4( PPos( r, k ), 1f ) ); XSA( r, XaSplitHoldRot, k, PRot( r, k ) ); }
			if ( gun >= 0 && support >= 0 ) XSQ( r, T, 25, QMul( QConj( PRot( r, XSplitHand( gun ) ) ), PRot( r, XSplitHand( support ) ) ) );
			XSV( r, T, 29, PPos( r, XSplitHand( 0 ) ) ); XSV( r, T, 32, PPos( r, XSplitHand( 1 ) ) );
		}
		float t = XF( r, T, 23 ) + dt; XSF( r, T, 23, t );
		float relaxT = XF( r, T, 21 );
		float give = XBF( r, T, 18 ) && relaxT > 0f ? 1f - XF( r, T, 19 ) * (relaxT / MathF.Max( XF( r, T, 20 ), Kv134 )) : 1f;
		XSF( r, T, 21, MathF.Max( relaxT - dt, 0f ) );
		int grav = XIF( r, T, 5 );
		for ( int j = 0; j < Joints; j++ )
		{
			var a = XA( r, XaSplitPose, j );
			if ( a.w < 0.5f ) continue;
			EffSetStiffness( r, j, XF( r, T, 6 ) * give, XF( r, T, 7 ), -1f );
			SetDesired( r, j, a.xyz );
			SetOpposeGravity( r, j, ((grav >> j) & 1) != 0 ? 1f : 0f );
		}
		XTickBreathe( r, T, 50, XaSplitBreatheWrote, dt );
		for ( int k = 0; k < Parts; k++ )
		{
			var hp = XA( r, XaSplitHoldPos, k );
			if ( hp.w > 0.5f ) XWant( r, k, true, hp.xyz, true, XA( r, XaSplitHoldRot, k ) );
		}
		XTickSoftKf( r, T, 40, XaSplitSoftPose, c );
		if ( gun < 0 ) return;
		float cs = XF( r, T, 8 ) * give, cd = XF( r, T, 9 );
		XAim( r, gun, XVF( r, T, 0 ), cs, cd );
		if ( XBF( r, T, 14 ) )
		{
			for ( int i = 0; i < 2; i++ )
			{
				int e = ElbowOf( i );
				float at = DesiredK( r, e, 0 );
				EffSetSoftLimit( r, e, 0, Kv15, 1f, at + Kv9 * XSignum( at ), XSignum( at ), false, true );
			}
		}
		if ( XBF( r, T, 15 ) ) EffSetStiffness( r, WristOf( gun ), XF( r, T, 16 ) * give, XF( r, T, 17 ), -1f );
		int gh = XSplitHand( gun );
		if ( XBF( r, T, 22 ) )
		{
			XSB( r, T, 22, false );
			var back = -XFacing( r );
			AddPartForce( r, gh, VNorm( up + back ) * (2f / dt) );
		}
		if ( support >= 0 && XBF( r, T, 12 ) )
		{
			int h = support;
			var across = Vector3.Cross( up, XFacing( r ) ) * (h == 0 ? 1f : -1f);
			var grip = PPos( r, gh ) + across * Kv112 - up * Kv131;
			float on = MathF.Min( t / Kv116, 1f );
			int hand = XSplitHand( h );
			var to = XLerp( XVF( r, T, h == 0 ? 29 : 32 ), grip, on );
			XReach( r, h, to, cs, cd );
			float m = PartMass( hand ), w = Kv38;
			var pa = PartOf( r, hand ); var pb = PartOf( r, gh );
			var pull = XClampMax( (to - pa.m.d) * (m * w * w) - (pa.v - pb.v) * (2f * m * w), Kv15 );
			AddPartForce( r, hand, pull );
			AddPartForce( r, gh, -pull );
			if ( XBF( r, T, 13 ) )
			{
				var toq = XSlerp( PRot( r, hand ), QMul( PRot( r, gh ), XQF( r, T, 25 ) ), on );
				float inertia = m * Kv143;
				var twist = XClampMax( XShortTurn( QMul( toq, QConj( PRot( r, hand ) ) ) ) * (inertia * w * w) - (pa.w - pb.w) * (2f * inertia * w), Kv15 * Kv68 );
				AddPartTorque( r, hand, twist );
				AddPartTorque( r, gh, -twist );
			}
		}
	}

	// ---- shootDodge ---------------------------------------------------------------------------------------------------
	// floats: 0..2 left arm target, 3..5 right arm target, 6 valid, 7..9 ends (time, accel, vel), 10 reaction,
	// 11,12 trunk, 13..15 legs (k, d, taper), 16,17 aiming, 18..20 loose (k, d, taper), 21,22 head, 23 wrist ms,
	// 24..26 ori (stiff, damp, split), 27 noise, 28 state (0 enter, 1 hold), 29 t, 30 touching, 31..33 last vel,
	// 34 last vel set, 35..38 attitude, 39 done, 40 leg pose taken, 50..54 breathe
	/// <summary>ShootDodge::new. Slots: 0..2 rightArmTarget, 3..5 leftArmTarget (zero: not aiming), 6 targetValid (true),
	/// 7 collisionTimeThreshold (kv60), 8 collisionAccelThreshold (kv11), 9 collisionVelThreshold (2), 10 collisionReaction
	/// (0), 11 trunkStiffness (kv21), 12 trunkDamping (1), 13 legStiffness (kv31), 14 legDamping (1), 15 legTaper (kv20),
	/// 16 aimingArmStiffness (kv126), 17 aimingArmDamping (1), 18 notAimingArmStiffness (kv35), 19 notAimingArmDamping
	/// (kv74), 20 notAimingArmTaper (kv74), 21 headStiffness (kv31), 22 headDamping (1), 23 wristMuscleStiffness (kv31),
	/// 24 oriStiff (kv27), 25 oriDamp (kv65), 26 oriSplit (0.5, clamped 0..1), 27 legNoiseScale (kv68), 28 breathingScale
	/// (1), 29 state (0 enter, 1 hold).</summary>
	void XNewDodge( int r )
	{
		int T = XtDodge;
		var zero = new Vector3( 0f, 0f, 0f );
		XSV( r, T, 0, InV( r, 3, zero ) ); XSV( r, T, 3, InV( r, 0, zero ) ); XSB( r, T, 6, InB( r, 6, true ) );
		XSF( r, T, 7, In( r, 7, Kv60 ) ); XSF( r, T, 8, In( r, 8, Kv11 ) ); XSF( r, T, 9, In( r, 9, 2f ) ); XSF( r, T, 10, (float)InI( r, 10, 0 ) );
		XSF( r, T, 11, In( r, 11, Kv21 ) ); XSF( r, T, 12, In( r, 12, 1f ) );
		XSF( r, T, 13, In( r, 13, Kv31 ) ); XSF( r, T, 14, In( r, 14, 1f ) ); XSF( r, T, 15, In( r, 15, Kv20 ) );
		XSF( r, T, 16, In( r, 16, Kv126 ) ); XSF( r, T, 17, In( r, 17, 1f ) );
		XSF( r, T, 18, In( r, 18, Kv35 ) ); XSF( r, T, 19, In( r, 19, Kv74 ) ); XSF( r, T, 20, In( r, 20, Kv74 ) );
		XSF( r, T, 21, In( r, 21, Kv31 ) ); XSF( r, T, 22, In( r, 22, 1f ) ); XSF( r, T, 23, In( r, 23, Kv31 ) );
		XSF( r, T, 24, In( r, 24, Kv27 ) ); XSF( r, T, 25, In( r, 25, Kv65 ) ); XSF( r, T, 26, Saturate( In( r, 26, 0.5f ) ) );
		XSF( r, T, 27, In( r, 27, Kv68 ) );
		XSF( r, T, 28, InI( r, 29, 0 ) == 1 ? 1f : 0f );
		XInitBreathe( r, T, 50, XaDodgeBreatheWrote, Kv21, MaskJoints( MaskUs ), In( r, 28, 1f ) );
	}
	int XDodgeAiming( int r )
	{
		if ( !XBF( r, XtDodge, 6 ) ) return -1;
		if ( !XZero( XVF( r, XtDodge, 3 ) ) ) return 1;
		if ( !XZero( XVF( r, XtDodge, 0 ) ) ) return 0;
		return -1;
	}
	/// <summary>Character::mask("lb") order: knee, hip, ankle of the left leg, then the right.</summary>
	int XLbJoint( int k ) { int side = k / 3, m = k % 3; return m == 0 ? Knee( side ) : (m == 1 ? Hip( side ) : Ankle( side )); }
	void XTickDodge( int r, XCtx c, float dt )
	{
		int T = XtDodge;
		if ( XBF( r, T, 39 ) ) return;
		float t = XF( r, T, 29 ) + dt; XSF( r, T, 29, t );
		if ( XIF( r, T, 28 ) == 0 || !XBF( r, T, 40 ) )
		{
			XSQ( r, T, 35, PRot( r, 0 ) );
			for ( int k = 0; k < 6; k++ ) XSA( r, XaDodgeLegs, k, new Vector4( Actual( r, XLbJoint( k ) ), 1f ) );
			XSB( r, T, 40, true );
			int aim0 = XDodgeAiming( r );
			var look = aim0 < 0 ? XPos( r, Ki55 ) + XFacing( r ) * Kv64 : XVF( r, T, aim0 * 3 );
			XHeadLook( r, look, XF( r, T, 21 ), XF( r, T, 22 ), XUnset );
			XSF( r, T, 28, 1f );
		}
		SetStiffnessMask( r, XF( r, T, 11 ), XF( r, T, 12 ), MaskUs, -1f );
		SetStiffnessMask( r, XF( r, T, 21 ), XF( r, T, 22 ), MaskUn, -1f );
		float ls = XF( r, T, 13 ), ld = XF( r, T, 14 ), lt = XF( r, T, 15 );
		for ( int k = 0; k < 6; k++ )
		{
			int j = XLbJoint( k );
			int down = k % 3 == 1 ? 0 : (k % 3 == 0 ? 1 : 2);   // the joint's set in [HIP, KNEE, ANKLE]
			EffSetStiffness( r, j, ls * MathF.Pow( lt, (float)down ), ld, -1f );
			float drift = XF( r, T, 27 ) * MathF.Sin( t * Kv66 + (float)k * Kv144 );
			var a = XA( r, XaDodgeLegs, k );
			SetDesired( r, j, new Vector3( a.x + drift, a.y, a.z ) );
		}
		int arm = XDodgeAiming( r );
		for ( int i = 0; i < 2; i++ )
		{
			if ( i == arm )
			{
				XAim( r, i, XVF( r, T, i * 3 ), XF( r, T, 16 ), XF( r, T, 17 ) );
				SetMuscleStiffness( r, WristOf( i ), XF( r, T, 23 ) );
			}
			else
			{
				float s = XF( r, T, 18 ), d = XF( r, T, 19 ), taper = XF( r, T, 20 );
				EffSetStiffness( r, ClavicleOf( i ), s, d, -1f );
				EffSetStiffness( r, ShoulderOf( i ), s, d, -1f );
				EffSetStiffness( r, ElbowOf( i ), s * taper, d, -1f );
				EffSetStiffness( r, WristOf( i ), s * taper * taper, d, -1f );
			}
		}
		var att = XQF( r, T, 35 );
		var err = XShortTurn( QMul( att, QConj( PRot( r, 0 ) ) ) );
		var w0 = PAng( r, 0 );
		float split = XF( r, T, 26 );
		AddPartTorque( r, 0, (err * XF( r, T, 24 ) - w0 * XF( r, T, 25 )) * (PartMass( 0 ) * Kv78 * split) );
		AddPartTorque( r, Ki81, (err * XF( r, T, 24 ) - w0 * XF( r, T, 25 )) * (PartMass( Ki81 ) * Kv78 * (1f - split)) );
		XTickBreathe( r, T, 50, XaDodgeBreatheWrote, dt );
		bool touching = XTouchedAny( r );
		float tt = touching ? XF( r, T, 30 ) + dt : 0f;
		XSF( r, T, 30, tt );
		float accel = 0f, lost = 0f;
		if ( XBF( r, T, 34 ) )
		{
			var v = XVF( r, T, 31 );
			accel = (c.vel - v).Length / dt;
			lost = v.Length - c.vel.Length;
		}
		XSV( r, T, 31, c.vel ); XSB( r, T, 34, true );
		if ( touching && (accel > XF( r, T, 8 ) || lost > XF( r, T, 9 ) || tt > XF( r, T, 7 )) )
		{
			XHeadLookStop( r );
			int reaction = XIF( r, T, 10 );
			if ( reaction == 0 ) XCatchFallStart( r );
			else if ( reaction == 1 ) XPostStart( r, MsgBodyRollUp, true );
			else if ( reaction == 2 ) { XBalanceBegin( r ); XBalancePost( r, XUnset ); }
			XSB( r, T, 39, true );
			XSetDone( r, T );
		}
	}

	// ---- armHang ------------------------------------------------------------------------------------------------------
	// floats: 0..2 anchor, 3..5 target, 6,7 instance (index, bound), 16..18 start 0, 19..21 start 1, 22 started,
	// 23..25 across, 26 t, 27,28 free
	/// <summary>ArmHang::new. Slots: 0..2 constraintPosition (zero: between his hands), 3..5 targetPosition (zero: the
	/// anchor), 6 instanceIndex (-1), 7 boundIndex (0), 8 letGo (no start: that hand lets go).</summary>
	void XNewHang( int r )
	{
		int T = XtHang;
		XSV( r, T, 0, InV( r, 0, new Vector3( 0f, 0f, 0f ) ) ); XSV( r, T, 3, InV( r, 3, new Vector3( 0f, 0f, 0f ) ) );
		XSF( r, T, 6, (float)InI( r, 6, -1 ) ); XSF( r, T, 7, (float)InI( r, 7, 0 ) ); XSV( r, T, 23, new Vector3( 1f, 0f, 0f ) );
	}
	void XLetGoHang( int r, int hand ) { XSB( r, XtHang, 27 + hand, true ); }
	void XStopHang( int r )
	{
		XPostStart( r, MsgPointArm, false );
		XHeadLookStop( r );
		XPostStart( r, MsgSpineTwist, false );
		XPostStart( r, MsgPedalLegs, false );
	}
	void XTickHang( int r, XCtx c, float dt )
	{
		int T = XtHang;
		var up = WorldUp();
		if ( !XBF( r, T, 22 ) )
		{
			XSB( r, T, 22, true );
			XSV( r, T, 16, XPos( r, XHand( 0 ) ) ); XSV( r, T, 19, XPos( r, XHand( 1 ) ) );
			XSV( r, T, 23, Vector3.Cross( up, XFacing( r ) ) );
			if ( XZero( XVF( r, T, 0 ) ) ) XSV( r, T, 0, (XVF( r, T, 16 ) + XVF( r, T, 19 )) * 0.5f );
			var to = XZero( XVF( r, T, 3 ) ) ? XVF( r, T, 0 ) : XVF( r, T, 3 );
			XBalanceStop( r );
			XPointArmRight( r, to );
			XHeadLook( r, to, Kv31, 1f, XUnset );
			XSpineTwistAt( r, to );
			XPedal( r, true );
		}
		float t = XF( r, T, 26 ) + dt; XSF( r, T, 26, t );
		float on = MathF.Min( t / 0.5f, 1f );
		var anchor = XVF( r, T, 0 ); var across = XVF( r, T, 23 );
		for ( int i = 0; i < 2; i++ )
		{
			if ( XBF( r, T, 27 + i ) ) continue;
			var pin = anchor + across * (Kv9 - Kv24 * (float)i);
			var at = XLerp( XVF( r, T, i == 0 ? 16 : 19 ), pin, on );
			XWant( r, XHand( i ), true, at, false, QIdentity() );
			XReach( r, i, at, Kv65, Kv20 );
		}
		SetStiffnessMask( r, Kv5, Kv24, MaskUs, -1f );
		if ( XBF( r, T, 27 ) && XBF( r, T, 28 ) ) XSetDone( r, T );
	}

	// ---- crushReaction ------------------------------------------------------------------------------------------------
	// floats: 0 mask (bits), 1,2 s, 3 mode, 4 id, 5 use hurt, 6..8 obstacle, 9 started, 10 fell
	/// <summary>CrushReaction::new. Slots: 0 effectorMask (ub), 1 stiffness (kv21), 2 damping (1), 3 obstacleID (-1),
	/// 4 flinchMode (0), 5 useInjuries (false), 6..8 obstaclePosition (zero: 1 m over his head).</summary>
	void XNewCrush( int r )
	{
		int T = XtCrush;
		XSF( r, T, 0, (float)MaskJoints( InI( r, 0, MaskUb ) ) ); XSF( r, T, 1, In( r, 1, Kv21 ) ); XSF( r, T, 2, In( r, 2, 1f ) );
		XSF( r, T, 4, (float)InI( r, 3, -1 ) ); XSF( r, T, 3, (float)InI( r, 4, 0 ) ); XSB( r, T, 5, InB( r, 5, false ) );
		XSV( r, T, 6, InV( r, 6, new Vector3( 0f, 0f, 0f ) ) );
	}
	void XStopCrush( int r )
	{
		XPostStart( r, MsgUpperBodyFlinch, false );
		XHeadLookStop( r );
		XBalanceStop( r );
		if ( XBF( r, XtCrush, 10 ) ) XCatchFallStop( r );
	}
	void XTickCrush( int r, XCtx c, float dt )
	{
		int T = XtCrush;
		var up = WorldUp();
		var head = XPos( r, Neck1 + 1 );
		int chest = XHChest();
		int mode = XIF( r, T, 3 );
		if ( !XBF( r, T, 9 ) )
		{
			XSB( r, T, 9, true );
			if ( XZero( XVF( r, T, 6 ) ) ) XSV( r, T, 6, head + up );
			var look = mode == 1 ? XVF( r, T, 6 ) : XPos( r, chest ) + XFacing( r ) - up * Kv12;
			XBalanceBegin( r ); XBalancePost( r, XUnset );
			XFlinchNoArms( r, XVF( r, T, 6 ) );
			XHeadLook( r, look, XF( r, T, 1 ), XF( r, T, 2 ), XUnset );
		}
		int mask = XIF( r, T, 0 );
		float s = XF( r, T, 1 ), d = XF( r, T, 2 );
		for ( int j = 0; j < Joints; j++ ) if ( ((mask >> j) & 1) != 0 ) EffSetStiffness( r, j, s, d, -1f );
		var f = XFacing( r );
		var across = Vector3.Cross( up, f );
		var obstacle = XVF( r, T, 6 );
		for ( int i = 0; i < 2; i++ )
		{
			int a0 = ClavicleOf( i ), a1 = ShoulderOf( i ), a2 = ElbowOf( i ), a3 = WristOf( i );
			bool hurt = Injury( r, a0 ) > 0f || Injury( r, a1 ) > 0f || Injury( r, a2 ) > 0f || Injury( r, a3 ) > 0f;
			bool all = ((mask >> a0) & 1) != 0 && ((mask >> a1) & 1) != 0 && ((mask >> a2) & 1) != 0 && ((mask >> a3) & 1) != 0;
			if ( (XBF( r, T, 5 ) && hurt) || !all ) continue;
			Vector3 at;
			if ( mode == 1 )
			{
				var shoulder = XPos( r, LimbP( i, 0 ) );
				var gap = obstacle - shoulder;
				at = shoulder + XNormOr( gap, up ) * MathF.Min( gap.Length, Kv119 );
			}
			else at = head + across * (Kv125 - Kv145 * (float)i) + up * Kv78 + f * Kv146;
			XReach( r, i, at, s, d );
		}
		if ( c.dbmFailed && !XBF( r, T, 10 ) ) { XSB( r, T, 10, true ); XCatchFallStart( r ); }
	}
}
