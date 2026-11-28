// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/extras_fall.rs: teeter, stumble, staggerFall, smartFall,
// balancerCollisionsReaction, injuredOnGround, learnedCrawl), a reconstruction of GTA IV's Euphoria, ported to the GPU.

/// <summary>
/// extras_fall.rs: the extras for falling and being on the ground. Each keeps its state in its XStore block (float
/// indices listed per extra), and its outbox lines go to the ragdoll's own queue for the next think. The "#say" lines
/// are room narration and go nowhere. CHEST here is SPINE[kv0] + 1 (part 10).
/// </summary>
public sealed partial class RagdollBrain
{
	int XChest() => Spine3 + 1;

	// ---- teeter -------------------------------------------------------------------------------------------------------
	// floats: 0..2 end a, 3..5 end b, 6 react, 7 restart, 8 head, 9 high fall, 10 lean, 11 pre, 12 lean time,
	// 13 teeter time, 14 lean scale, 15..17 normal, 18 state (0 PRE, 1 TEETERING, 2 FALLING, kv0 RECOVERED), 19 t
	/// <summary>Teeter::new. Slots: 0..2 edgeLeft, 3..5 edgeRight (both zero: 0.5 m ahead of his feet, 1 m wide),
	/// 6 reactDistance (0.5), 7 restartDistance (kv20), 8 useHeadLook (true), 9 callHighFall (true), 10 leanAway (true),
	/// 11 preTeeterTime (kv60), 12 leanAwayTime (kv20), 13 teeterTime (2), 14 leanAwayScale (kv78).</summary>
	void XNewTeeter( int r )
	{
		int T = XtTeeter;
		XSV( r, T, 0, InV( r, 0, new Vector3( 0f, 0f, 0f ) ) ); XSV( r, T, 3, InV( r, 3, new Vector3( 0f, 0f, 0f ) ) );
		XSF( r, T, 6, In( r, 6, 0.5f ) ); XSF( r, T, 7, In( r, 7, Kv20 ) ); XSB( r, T, 8, InB( r, 8, true ) );
		XSB( r, T, 9, InB( r, 9, true ) ); XSB( r, T, 10, InB( r, 10, true ) ); XSF( r, T, 11, In( r, 11, Kv60 ) );
		XSF( r, T, 12, In( r, 12, Kv20 ) ); XSF( r, T, 13, In( r, 13, 2f ) ); XSF( r, T, 14, In( r, 14, Kv78 ) );
	}
	void XTeeterTo( int r, int state ) { XSF( r, XtTeeter, 18, (float)state ); XSF( r, XtTeeter, 19, 0f ); }
	void XTeeterLook( int r, Vector3 p ) { if ( XBF( r, XtTeeter, 8 ) ) XHeadLook( r, p, Kv117, 1f, XUnset ); }
	void XTickTeeter( int r, XCtx c, float dt )
	{
		int T = XtTeeter;
		var com = c.com; var vel = c.vel;
		if ( XZero( XVF( r, T, 15 ) ) )
		{
			if ( XZero( XVF( r, T, 0 ) - XVF( r, T, 3 ) ) )
			{
				var fwd = XFwdOf( r );
				var side = Vector3.Cross( WorldUp(), fwd );
				var at = XWithHeight( com, XHeight( PartOf( r, AnkleL + 1 ).m.d ) ) + fwd * 0.5f;
				XSV( r, T, 0, at + side * 0.5f ); XSV( r, T, 3, at - side * 0.5f );
			}
			var n0 = XFlat( Vector3.Cross( WorldUp(), XVF( r, T, 3 ) - XVF( r, T, 0 ) ) );
			XSV( r, T, 15, Vector3.Dot( XVF( r, T, 0 ) - com, n0 ) > 0f ? n0 : -n0 );
		}
		var a = XVF( r, T, 0 ); var b = XVF( r, T, 3 ); var normal = XVF( r, T, 15 );
		float com2edge = Vector3.Dot( a - com, normal );
		float vel2edge = Vector3.Dot( vel, normal );
		float t = XF( r, T, 19 ) + dt;
		XSF( r, T, 19, t );
		int state = XIF( r, T, 18 );
		if ( state < 2 && (com2edge < 0f || XHeight( com ) < XHeight( a ) - Kv24) )
		{
			XTeeterTo( r, 2 );
			XSetDone( r, T );
			XTeeterLook( r, com + vel );
			XLean( r, WorldUp(), 0f );
			if ( XBF( r, T, 9 ) ) XPostStart( r, MsgHighFall, true );
			return;
		}
		if ( state == 0 )
		{
			if ( t >= XF( r, T, 11 ) && com2edge < XF( r, T, 6 ) )
			{
				XTeeterTo( r, 1 );
				float u = Saturate( Vector3.Dot( com - a, b - a ) / MathF.Max( Vector3.Dot( b - a, b - a ), Kv50 ) );
				XTeeterLook( r, a + (b - a) * u );
				if ( XBF( r, T, 10 ) ) XLean( r, XHoriz( -normal ), XF( r, T, 14 ) );
			}
		}
		else if ( state == 1 )
		{
			if ( XBF( r, T, 10 ) && t >= XF( r, T, 12 ) && t - dt < XF( r, T, 12 ) ) XLean( r, WorldUp(), 0f );
			float urgency = Clamp( 1f - com2edge / MathF.Max( XF( r, T, 6 ), Kv51 ) + MathF.Max( vel2edge, 0f ), Kv24, 1f );
			SetStiffnessMask( r, Kv21, 0.5f, MaskUa, -1f );
			XWindmill( r, t * Kv65, Kv28 * urgency );
			for ( int k = 0; k < 4; k++ ) SetRelative( r, SpineJ( k ), 2, Kv24 * urgency * MathF.Sin( t * Kv64 ) );
			if ( t >= XF( r, T, 13 ) && com2edge > XF( r, T, 7 ) )
			{
				XTeeterTo( r, Ki0 );
				if ( XBF( r, T, 8 ) ) XHeadLookStop( r );
			}
		}
		if ( XIF( r, T, 18 ) >= 2 ) XSetDone( r, T );
	}

	// ---- stumble ------------------------------------------------------------------------------------------------------
	// floats: 0 legs, 1 torso, 2 arms_k, 3 twist, 4 fwd_off, 5 back_off, 6 brace, 7 rate, 8 max_back, 9 max_fwd,
	// 10 towards, 11 z_spin, 12 damp_pelvis, 13 twist_spine, 14 head, 15 stagger, 16 drop, 17 different, 18 lean,
	// 19 sent, 20 z0, 21 state, 22 t
	/// <summary>Stumble::new. Slots: 0 legsStiffness (kv21), 1 torsoStiffness (kv31), 2 armsStiffness (kv31), 3 armTwist
	/// (kv24), 4 forwardMaxArmOffset (kv28), 5 backwardsMinArmOffset (kv60), 6 useArmsBrace (true), 7 leanRate (0.5),
	/// 8 maxLeanBack (kv78), 9 maxLeanForward (kv24), 10 leanTowards (kv60), 11 zAxisSpinReduction (0.5), 12 dampPelvis
	/// (0), 13 twistSpine (true), 14 useHeadLook (true), 15 staggerTime (kv12), 16 dropVal (kv116), 17 different (false).</summary>
	void XNewStumble( int r )
	{
		int T = XtStumble;
		XSF( r, T, 0, In( r, 0, Kv21 ) ); XSF( r, T, 1, In( r, 1, Kv31 ) ); XSF( r, T, 2, In( r, 2, Kv31 ) );
		XSF( r, T, 3, In( r, 3, Kv24 ) ); XSF( r, T, 4, In( r, 4, Kv28 ) ); XSF( r, T, 5, In( r, 5, Kv60 ) );
		XSB( r, T, 6, InB( r, 6, true ) ); XSF( r, T, 7, In( r, 7, 0.5f ) ); XSF( r, T, 8, In( r, 8, Kv78 ) );
		XSF( r, T, 9, In( r, 9, Kv24 ) ); XSF( r, T, 10, In( r, 10, Kv60 ) ); XSF( r, T, 11, In( r, 11, 0.5f ) );
		XSF( r, T, 12, In( r, 12, 0f ) ); XSB( r, T, 13, InB( r, 13, true ) ); XSB( r, T, 14, InB( r, 14, true ) );
		XSF( r, T, 15, In( r, 15, Kv12 ) ); XSF( r, T, 16, In( r, 16, Kv116 ) ); XSB( r, T, 17, InB( r, 17, false ) );
	}
	void XStumbleEnd( int r, int state )
	{
		int T = XtStumble;
		XSF( r, T, 21, (float)state );
		bool head = XBF( r, T, 14 );
		if ( head ) XHeadLookStop( r );
		if ( state == 2 ) XCatchFall( r, head ? 1f : 0f, XF( r, T, 2 ), XF( r, T, 1 ), XF( r, T, 0 ), XF( r, T, 4 ), XF( r, T, 5 ), XF( r, T, 11 ) );
		XLean( r, WorldUp(), 0f );
		XSetDone( r, T );
	}
	void XTickStumble( int r, XCtx c, float dt )
	{
		int T = XtStumble;
		float w = XWeight( r );
		var d = XTravel( c, XAheadAxis() );
		if ( XF( r, T, 22 ) == 0f )
		{
			XSF( r, T, 20, XHeight( c.com ) );
			// "bodyBalance start=true bodyStiffness={torso} useHeadLook=false"
			XBalanceBegin( r ); XMsgSet( r, 0, XF( r, T, 1 ) ); XMsgSet( r, 36, 0f ); XBalancePost( r, XUnset );
			if ( XBF( r, T, 14 ) ) XHeadLook( r, c.com + d * 2f, Kv117, 1f, XUnset );
		}
		float t = XF( r, T, 22 ) + dt;
		XSF( r, T, 22, t );
		if ( XIF( r, T, 21 ) != 0 ) { XSetDone( r, T ); return; }
		if ( XHeight( c.com ) < XF( r, T, 20 ) - XF( r, T, 16 ) || t >= XF( r, T, 15 ) ) { XStumbleEnd( r, 2 ); return; }
		if ( t > 0.5f && XHLen( c.vel ) < Kv24 ) { XStumbleEnd( r, 1 ); return; }
		SetStiffnessMask( r, XF( r, T, 1 ), 0.5f, MaskUb, -1f );
		SetStiffnessMask( r, MathF.Max( XF( r, T, 2 ) - 1f, 0f ), 0.5f, MaskUa, -1f );
		SetStiffnessMask( r, XF( r, T, 0 ), 0.5f, MaskLb, -1f );
		float maxBack = XF( r, T, 8 ), maxFwd = XF( r, T, 9 ), rate = XF( r, T, 7 );
		float goal = Clamp( XF( r, T, 10 ), -maxBack, maxFwd );
		float lean = XF( r, T, 18 );
		lean += Clamp( goal - lean, -rate * dt, rate * dt );
		XSF( r, T, 18, lean );
		if ( MathF.Abs( lean - XF( r, T, 19 ) ) > Kv118 ) { XSF( r, T, 19, lean ); XLean( r, XHoriz( d ), lean ); }
		var up = WorldUp();
		AddPartTorque( r, 0, -up * (Vector3.Dot( c.angvel, up ) * XF( r, T, 11 ) * w * Kv78) );
		if ( XF( r, T, 12 ) > 0f ) AddPartTorque( r, 0, -c.angvel * (XF( r, T, 12 ) * w * Kv78) );
		if ( XBF( r, T, 6 ) )
		{
			float u = Saturate( lean / MathF.Max( maxFwd, Kv51 ) );
			float reach = XF( r, T, 5 ) + (XF( r, T, 4 ) - XF( r, T, 5 )) * u;
			for ( int i = 0; i < 2; i++ )
			{
				float s = i == 0 ? 1f : -1f;
				float rr = XBF( r, T, 17 ) && i == 1 ? reach * Kv119 : reach;
				SetRelative( r, ShoulderOf( i ), 0, rr );
				SetRelative( r, ShoulderOf( i ), 1, Kv24 );
				SetRelative( r, ShoulderOf( i ), 2, s * XF( r, T, 3 ) );
				SetRelative( r, ElbowOf( i ), 0, -Kv60 );
			}
		}
		if ( XBF( r, T, 13 ) ) for ( int k = 0; k < 4; k++ ) SetRelative( r, SpineJ( k ), 2, Kv60 * MathF.Sin( t * Kv84 ) );
	}

	// ---- staggerFall --------------------------------------------------------------------------------------------------
	// floats: 0,1 arm (k, d), 2,3 arm start, 4,5 spine, 6,7 spine start, 8 hold, 9 ramp, 10 legs, 11 legs end, 12 prob,
	// 13 steps end, 14 time end, 15 ramp end, 16 reduce, 17 push dist, 18 push vel, 19 lean rate, 20,21 lean max (F, B),
	// 22,23 hips max, 24,25 lean2, 26 hip bend, 27 spine bend, 28 always fwd, 29..31 head pos, 32 head vel prob, 33 head,
	// 34 t, 35 t_end, 36 steps, 37 side, 38 push, 39 state, 40..46 the body turn (off, 2target, 2vel, away, left, right, use)
	[Buffer( MaxRagdolls )] public uint[] XStaggerSeed;
	/// <summary>StaggerFall::new. Slots: 0 armStiffness (kv35), 1 armDamping (0.5), 2 spineStiffness (kv65), 3 spineDamping
	/// (0.5), 4 armStiffnessStart (kv21), 5 armDampingStart (1), 6 spineStiffnessStart (kv21), 7 spineDampingStart (1),
	/// 8 timeAtStartValues (0.5), 9 rampTimeFromStartValues (1), 10 lowerBodyStiffness (kv21), 11 lowerBodyStiffnessEnd
	/// (kv5), 12 staggerStepProb (0.5), 13 stepsTillStartEnd (kv6), 14 timeStartEnd (kv35), 15 rampTimeToEndValues (2),
	/// 16 perStepReduction1 (kv19), 17 pushOffDist (kv78), 18 maxPushoffVel (1), 19 leanInDirRate (1), 20 leanInDirMaxF
	/// (kv24), 21 leanInDirMaxB (kv9), 22 leanHipsMaxF (kv24), 23 leanHipsMaxB (kv78), 24 lean2multF (1), 25 lean2multB (1),
	/// 26 hipBendMult (1), 27 spineBendMult (1), 28 alwaysBendForwards (false), 29..31 headLookPos (zero), 32
	/// headLookAtVelProb (0.5), 33 turnOffProb (kv24), 34 turn2TargetProb (kv78), 35 turn2VelProb (kv24), 36 turnAwayProb
	/// (kv78), 37 turnLeftProb (kv78), 38 turnRightProb (kv78), 39 useBodyTurn (true), 40 useHeadLook (true).</summary>
	void XNewStagger( int r )
	{
		int T = XtStagger;
		XSF( r, T, 0, In( r, 0, Kv35 ) ); XSF( r, T, 1, In( r, 1, 0.5f ) ); XSF( r, T, 4, In( r, 2, Kv65 ) ); XSF( r, T, 5, In( r, 3, 0.5f ) );
		XSF( r, T, 2, In( r, 4, Kv21 ) ); XSF( r, T, 3, In( r, 5, 1f ) ); XSF( r, T, 6, In( r, 6, Kv21 ) ); XSF( r, T, 7, In( r, 7, 1f ) );
		XSF( r, T, 8, In( r, 8, 0.5f ) ); XSF( r, T, 9, In( r, 9, 1f ) ); XSF( r, T, 10, In( r, 10, Kv21 ) ); XSF( r, T, 11, In( r, 11, Kv5 ) );
		XSF( r, T, 12, In( r, 12, 0.5f ) ); XSF( r, T, 13, (float)InI( r, 13, Ki6 ) ); XSF( r, T, 14, In( r, 14, Kv35 ) ); XSF( r, T, 15, In( r, 15, 2f ) );
		XSF( r, T, 16, In( r, 16, Kv19 ) ); XSF( r, T, 17, In( r, 17, Kv78 ) ); XSF( r, T, 18, In( r, 18, 1f ) ); XSF( r, T, 19, In( r, 19, 1f ) );
		XSF( r, T, 20, In( r, 20, Kv24 ) ); XSF( r, T, 21, In( r, 21, Kv9 ) ); XSF( r, T, 22, In( r, 22, Kv24 ) ); XSF( r, T, 23, In( r, 23, Kv78 ) );
		XSF( r, T, 24, In( r, 24, 1f ) ); XSF( r, T, 25, In( r, 25, 1f ) ); XSF( r, T, 26, In( r, 26, 1f ) ); XSF( r, T, 27, In( r, 27, 1f ) );
		XSB( r, T, 28, InB( r, 28, false ) ); XSV( r, T, 29, InV( r, 29, new Vector3( 0f, 0f, 0f ) ) ); XSF( r, T, 32, In( r, 32, 0.5f ) );
		XSF( r, T, 40, In( r, 33, Kv24 ) ); XSF( r, T, 41, In( r, 34, Kv78 ) ); XSF( r, T, 42, In( r, 35, Kv24 ) ); XSF( r, T, 43, In( r, 36, Kv78 ) );
		XSF( r, T, 44, In( r, 37, Kv78 ) ); XSF( r, T, 45, In( r, 38, Kv78 ) ); XSB( r, T, 46, InB( r, 39, true ) ); XSB( r, T, 33, InB( r, 40, true ) );
		XStaggerSeed[r] = (uint)Ki120;
	}
	/// <summary>StaggerFall::rand: its own LCG (seed * kv121 + kv122), 24 bits.</summary>
	float XStaggerRand( int r )
	{
		uint s = XStaggerSeed[r] * (uint)Ki121 + (uint)Ki122;
		XStaggerSeed[r] = s;
		return (float)(s >> Ki23) / (float)(1u << Ki107);
	}
	void XTickStagger( int r, XCtx c, float dt )
	{
		int T = XtStagger;
		var fwd = XFwdOf( r );
		var dir = XTravel( c, fwd );
		if ( XF( r, T, 34 ) == 0f )
		{
			XBalanceBegin( r ); XMsgSet( r, 0, XF( r, T, 10 ) ); XMsgSet( r, 36, 0f );
			XMsgSet( r, 22, XF( r, T, 40 ) ); XMsgSet( r, 23, XF( r, T, 41 ) ); XMsgSet( r, 24, XF( r, T, 42 ) ); XMsgSet( r, 25, XF( r, T, 43 ) );
			XMsgSet( r, 26, XF( r, T, 44 ) ); XMsgSet( r, 27, XF( r, T, 45 ) ); XMsgSet( r, 28, XF( r, T, 46 ) );
			XBalancePost( r, XUnset );
		}
		float t = XF( r, T, 34 ) + dt;
		XSF( r, T, 34, t );
		float s = Vector3.Dot( PartOf( r, AnkleL + 1 ).m.d - PartOf( r, AnkleR + 1 ).m.d, dir );
		float side = XF( r, T, 37 );
		bool stepped = MathF.Abs( s ) > Kv68 && side != 0f && XSignum( s ) != side;
		if ( MathF.Abs( s ) > Kv68 ) XSF( r, T, 37, XSignum( s ) );
		float fwdDot = Vector3.Dot( dir, fwd );
		int k = fwdDot < 0f ? 1 : 0;
		int steps = XIF( r, T, 36 );
		if ( stepped )
		{
			steps++;
			XSF( r, T, 36, (float)steps );
			if ( XStaggerRand( r ) < XF( r, T, 12 ) ) XSF( r, T, 38, Kv9 );
			float amount = MathF.Min( XF( r, T, 19 ) * t, XF( r, T, 20 + k ) );
			XLean( r, dir, amount );
			if ( XBF( r, T, 33 ) )
			{
				float v = XF( r, T, 32 );
				bool atVel = v > 1f;
				if ( !atVel && v < 0f ) atVel = XStaggerRand( r ) < 0.5f;
				if ( !atVel && v > 0f ) atVel = XStaggerRand( r ) < v;
				var hp = XVF( r, T, 29 );
				var at = XZero( hp ) ? c.com + dir * 2f : hp;
				if ( atVel ) XHeadLookVel( r, c.vel, Kv117, 1f ); else XHeadLook( r, at, Kv117, 1f, XUnset );
			}
		}
		int state = XIF( r, T, 39 );
		if ( state == 0 && ((float)steps >= XF( r, T, 13 ) || t >= XF( r, T, 14 )) ) { state = 1; XSF( r, T, 39, 1f ); XSF( r, T, 35, 0f ); }
		if ( state == 1 ) XSF( r, T, 35, XF( r, T, 35 ) + dt );
		float tEnd = XF( r, T, 35 );
		float u = Saturate( (t - XF( r, T, 8 )) / MathF.Max( XF( r, T, 9 ), dt ) );
		float e = state == 1 ? MathF.Min( tEnd / MathF.Max( XF( r, T, 15 ), dt ), 1f ) : 0f;
		float fat = MathF.Max( MathF.Pow( XF( r, T, 16 ), (float)steps ), Kv60 );
		float ak = (XF( r, T, 2 ) + (XF( r, T, 0 ) - XF( r, T, 2 )) * u) * fat * (1f - e) + e;
		float ad = (XF( r, T, 3 ) + (XF( r, T, 1 ) - XF( r, T, 3 )) * u) * fat * (1f - e) + e;
		float sk = (XF( r, T, 6 ) + (XF( r, T, 4 ) - XF( r, T, 6 )) * u) * fat * (1f - e) + e;
		float sd = (XF( r, T, 7 ) + (XF( r, T, 5 ) - XF( r, T, 7 )) * u) * fat * (1f - e) + e;
		SetStiffnessMask( r, ak, ad, MaskUa, -1f );
		SetStiffnessMask( r, sk, sd, MaskUs, -1f );
		SetStiffnessMask( r, XF( r, T, 10 ) + (XF( r, T, 11 ) - XF( r, T, 10 )) * e, 0.5f, MaskLb, -1f );
		SetOpposeGravity( r, Neck0, 0f ); SetOpposeGravity( r, Neck1, 0f );
		for ( int q = 0; q < Ki0; q++ ) SetOpposeGravity( r, SpineJ( q ), 0f );
		SetOpposeGravity( r, ClavL, 0f ); SetOpposeGravity( r, ClavR, 0f );
		float sign = XBF( r, T, 28 ) || fwdDot >= 0f ? 1f : -1f;
		float lean = MathF.Min( XF( r, T, 19 ) * t, 1f );
		float hips = MathF.Min( Kv24 * XF( r, T, 26 ) + XF( r, T, 22 + k ) * XF( r, T, 24 + k ) * lean, 1f );
		for ( int i = 0; i < 2; i++ ) SetRelative( r, Hip( i ), 0, -sign * hips );
		for ( int q = 0; q < Ki0; q++ ) SetRelative( r, SpineJ( q ), 0, sign * MathF.Min( Kv24 * XF( r, T, 27 ), 1f ) );
		if ( XF( r, T, 38 ) > 0f )
		{
			XSF( r, T, 38, XF( r, T, 38 ) - dt );
			float v = MathF.Min( XF( r, T, 17 ) / Kv9, XF( r, T, 18 ) );
			AddPartForce( r, 0, dir * (BodyMass() * v / Kv9) );
		}
		if ( (c.dbmFailed && t > 0.5f) || tEnd > XF( r, T, 15 ) + Kv84 )
		{
			XSF( r, T, 39, 2f );
			SetOpposeGravity( r, Neck0, 1f ); SetOpposeGravity( r, Neck1, 1f );
			for ( int q = 0; q < Ki0; q++ ) SetOpposeGravity( r, SpineJ( q ), 1f );
			SetOpposeGravity( r, ClavL, 1f ); SetOpposeGravity( r, ClavR, 1f );
			for ( int i = 0; i < 2; i++ ) { SetOpposeGravity( r, Ankle( i ), 1f ); SetOpposeGravity( r, Knee( i ), 1f ); SetOpposeGravity( r, Hip( i ), 1f ); }
			if ( XBF( r, T, 33 ) ) XHeadLookStop( r );
		}
		if ( XIF( r, T, 39 ) == 2 ) XSetDone( r, T );
	}

	// ---- smartFall ----------------------------------------------------------------------------------------------------
	// floats: 0,1 stiff, 2 catch time, 3 cutoff, 4 end time, 5..9 arms (up, rate, amp, phase, bend), 10 leg radius,
	// 11 leg speed, 12 leg asymmetry, 13 leg L, 14 leg fwd, 15 leg strength, 16..18 orient (on, twist, max), 19 brace,
	// 20 max, 21..23 normal, 24 balance, 25 fwd roll, 26 limp, 27 rds, 28 tumble, 29..31 axis, 32 z0, 33 state
	// (0 AIR, 1 LAND, 2 ROLL, kv0 CRASH, kv1 DONE), 34 t, 35 peak, 36 air, 37 started (bits: 1 pedalLegs,
	// 2 rollDownStairs, 4 bodyRollUp, 8 catchFall, 16 bodyBalance)
	/// <summary>SmartFall::new. Slots: 0 bodyStiffness (kv31), 1 bodydamping (kv119), 2 catchfalltime (kv12),
	/// 3 catchFallCutOff (kv24), 4 crashOrLandCutOff (kv84), 5 armsUp (kv119), 6 armAngSpeed (kv65), 7 armAmplitude (kv74),
	/// 8 armPhase (kv123), 9 armBendElbows (kv24), 10 legRadius (kv9), 11 legAngSpeed (kv65), 12 legAsymmetry (0),
	/// 13 legL (true), 14 forwardOffsetOfLegIK (0), 15 legStrength (kv65), 16 orientateBodyToFallDirection (true),
	/// 17 orientateTwist (kv24), 18 orientateMax (kv20), 19 minSpeedForBrace (kv84), 20 maxSpeedForRecoverableFall (kv21),
	/// 21..23 landingNormal (up), 24 balance (true), 25 forwardRoll (false), 26 alanRickman (false), 27 rdsForceMag (2),
	/// 28 tumble (0).</summary>
	void XNewSmartFall( int r )
	{
		int T = XtSmartFall;
		XSF( r, T, 0, In( r, 0, Kv31 ) ); XSF( r, T, 1, In( r, 1, Kv119 ) ); XSF( r, T, 2, In( r, 2, Kv12 ) ); XSF( r, T, 3, In( r, 3, Kv24 ) );
		XSF( r, T, 4, In( r, 4, Kv84 ) ); XSF( r, T, 5, In( r, 5, Kv119 ) ); XSF( r, T, 6, In( r, 6, Kv65 ) ); XSF( r, T, 7, In( r, 7, Kv74 ) );
		XSF( r, T, 8, In( r, 8, Kv123 ) ); XSF( r, T, 9, In( r, 9, Kv24 ) ); XSF( r, T, 10, In( r, 10, Kv9 ) ); XSF( r, T, 11, In( r, 11, Kv65 ) );
		XSF( r, T, 12, In( r, 12, 0f ) ); XSB( r, T, 13, InB( r, 13, true ) ); XSF( r, T, 14, In( r, 14, 0f ) ); XSF( r, T, 15, In( r, 15, Kv65 ) );
		XSB( r, T, 16, InB( r, 16, true ) ); XSF( r, T, 17, In( r, 17, Kv24 ) ); XSF( r, T, 18, In( r, 18, Kv20 ) );
		XSF( r, T, 19, In( r, 19, Kv84 ) ); XSF( r, T, 20, In( r, 20, Kv21 ) );
		XSV( r, T, 21, XNormOr( InV( r, 21, WorldUp() ), WorldUp() ) );
		XSB( r, T, 24, InB( r, 24, true ) ); XSB( r, T, 25, InB( r, 25, false ) ); XSB( r, T, 26, InB( r, 26, false ) );
		XSF( r, T, 27, In( r, 27, 2f ) ); XSF( r, T, 28, In( r, 28, 0f ) );
	}
	void XSmartTo( int r, int state ) { XSF( r, XtSmartFall, 33, (float)state ); XSF( r, XtSmartFall, 34, 0f ); }
	void XSmartStarted( int r, int bit ) { XSF( r, XtSmartFall, 37, (float)(XIF( r, XtSmartFall, 37 ) | bit) ); }
	/// <summary>SmartFall::stop(name): "{name} start=false" if it started it.</summary>
	void XSmartStop( int r, int bit )
	{
		int s = XIF( r, XtSmartFall, 37 );
		if ( (s & bit) == 0 ) return;
		XSF( r, XtSmartFall, 37, (float)(s & ~bit) );
		XStopBehaviourBit( r, bit );
	}
	void XStopBehaviourBit( int r, int bit )
	{
		if ( bit == 1 ) XPostStart( r, MsgPedalLegs, false );
		else if ( bit == 2 ) XPostStart( r, MsgRollDownStairs, false );
		else if ( bit == 4 ) XPostStart( r, MsgBodyRollUp, false );
		else if ( bit == 8 ) XCatchFallStop( r );
		else if ( bit == 16 ) XBalanceStop( r );
	}
	/// <summary>"rollDownStairs start=true [forcemag=F] useCustomRollDir=true customRollDir=D".</summary>
	void XRollDownStairs( int r, float forcemag, Vector3 dir )
	{
		XMsgBegin( r ); XMsgSet( r, 2, forcemag ); XMsgSet( r, 13, 1f ); XMsgSetV( r, 15, dir );
		XMsgPost( r, MsgRollDownStairs, 1f );
	}
	void XTickSmartFall( int r, XCtx c, float dt )
	{
		int T = XtSmartFall;
		float t = XF( r, T, 34 ) + dt;
		XSF( r, T, 34, t );
		float w = XWeight( r );
		var up = WorldUp();
		int state = XIF( r, T, 33 );
		if ( state == 0 )
		{
			float peak = MathF.Max( XF( r, T, 35 ), -XHeight( c.vel ) );
			XSF( r, T, 35, peak );
			if ( peak < Kv12 ) return;
			bool limp = XBF( r, T, 26 );
			if ( !XBF( r, T, 36 ) )
			{
				XSB( r, T, 36, true );
				XSF( r, T, 34, 0f ); t = 0f;
				var fwd0 = XFwdOf( r );
				var d0 = XHLen( c.vel ) > Kv24 ? XFlat( c.vel ) : fwd0;
				XSV( r, T, 29, VNorm( Vector3.Cross( up, d0 ) ) );
				XSF( r, T, 32, XHeight( c.com ) );
				if ( !limp )
				{
					// "pedalLegs start=true radius angularSpeed speedAsymmetry pedalLeftLeg pedalRightLeg=true centreForwards legStiffness"
					XMsgBegin( r ); XMsgSet( r, 1, XF( r, T, 10 ) ); XMsgSet( r, 2, XF( r, T, 11 ) ); XMsgSet( r, 4, XF( r, T, 12 ) );
					XMsgSet( r, 8, XF( r, T, 13 ) ); XMsgSet( r, 9, 1f ); XMsgSet( r, 13, XF( r, T, 14 ) ); XMsgSet( r, 0, XF( r, T, 15 ) );
					XMsgPost( r, MsgPedalLegs, 1f );
					XSmartStarted( r, 1 );
				}
			}
			if ( limp ) SetStiffnessMask( r, 2f, Kv20, MaskFb, -1f );
			else
			{
				SetStiffnessMask( r, XF( r, T, 0 ), XF( r, T, 1 ), MaskFb, -1f );
				for ( int i = 0; i < 2; i++ )
				{
					float ph = t * XF( r, T, 6 ) + (float)i * XF( r, T, 8 );
					SetRelative( r, ShoulderOf( i ), 0, Clamp( XF( r, T, 5 ) + XF( r, T, 7 ) * MathF.Sin( ph ), -1f, 1f ) );
					SetRelative( r, ShoulderOf( i ), 1, Clamp( XF( r, T, 7 ) * MathF.Cos( ph ), -1f, 1f ) );
					SetRelative( r, ElbowOf( i ), 0, -XF( r, T, 9 ) );
				}
				if ( XBF( r, T, 16 ) && XHLen( c.vel ) > 0.5f )
				{
					var fwd = XFwdOf( r );
					var d = XFlat( c.vel );
					float a = Clamp( MathF.Atan2( Vector3.Dot( Vector3.Cross( fwd, d ), up ), Vector3.Dot( fwd, d ) ) / MathF.Max( XF( r, T, 18 ), Kv51 ), -1f, 1f );
					AddPartTorque( r, 0, up * (w * (Kv9 * a - Kv118 * Vector3.Dot( c.angvel, up ))) );
					for ( int k = 0; k < 4; k++ ) SetRelative( r, SpineJ( k ), 2, XF( r, T, 17 ) * a );
				}
			}
			float tumble = XF( r, T, 28 );
			var axis = XVF( r, T, 29 );
			if ( tumble != 0f && !XZero( axis ) ) AddPartTorque( r, 0, axis * (w * Kv78 * (tumble - Vector3.Dot( c.angvel, axis ))) );
			if ( t > Kv9 && XTouchedAny( r ) && (tumble == 0f || (XHeight( c.com ) < XF( r, T, 32 ) - 1f && XHeight( c.vel ) > -Kv119 * peak)) )
			{
				var normal = XVF( r, T, 21 );
				var dn = XFlat( -normal );
				bool slope = XHeight( normal ) < Kv124;
				if ( limp || peak > XF( r, T, 20 ) )
				{
					XSmartTo( r, Ki0 );
					if ( slope ) { XRollDownStairs( r, XF( r, T, 27 ), dn ); XSmartStarted( r, 2 ); }
					XCatchFall( r, 1f, Kv31, Kv31, Kv21, Kv28, Kv60, 0.5f );
				}
				else if ( peak > XF( r, T, 19 ) )
				{
					XSmartTo( r, 2 );
					if ( slope && !XBF( r, T, 25 ) ) { XRollDownStairs( r, XUnset, dn ); XSmartStarted( r, 2 ); }
					else { XPostStart( r, MsgBodyRollUp, true ); XSmartStarted( r, 4 ); }
				}
				else
				{
					XSmartTo( r, 1 );
					XCatchFallStart( r ); XSmartStarted( r, 8 );
					if ( XBF( r, T, 24 ) ) { XBalanceBegin( r ); XBalancePost( r, XUnset ); XSmartStarted( r, 16 ); }
				}
				XSmartStop( r, 1 );
			}
		}
		else
		{
			if ( state == 1 && t >= XF( r, T, 2 ) ) XSmartStop( r, 8 );
			if ( t > 0.5f && (c.vel.Length < XF( r, T, 3 ) || t >= XF( r, T, 4 )) )
			{
				XSmartTo( r, Ki1 );
				int s = XIF( r, T, 37 );
				for ( int b = 0; b < 5; b++ ) if ( ((s >> b) & 1) != 0 ) XStopBehaviourBit( r, 1 << b );
				XSF( r, T, 37, 0f );
			}
		}
		if ( XIF( r, T, 33 ) == Ki1 ) XSetDone( r, T );
	}

	// ---- balancerCollisionsReaction -----------------------------------------------------------------------------------
	// floats: 0..2 pos, 3..5 normal, 6 steps, 7 stable, 8 leg_red, 9 slump_red, 10 slump_rate, 11 react, 12 exag,
	// 13 spin_t, 14 spin_mag, 15 spin_decay, 16 given, 17 virt, 18 first (0 = first), 19 state (0 normal, 1 impact,
	// 2 rebound, 3 drape, 4 drapeForward, 5 slump, 7 end), 20 t, 21 calm, 22 hit_t, 23..25 ub_n, 26..28 lb_n, 29 ub,
	// 30 lb, 31 glance, 32 fall
	/// <summary>Collide::new. Slots: 0..2 objectBehindVictimPos (zero: a hip-high wall 0.4 m behind), 3..5
	/// objectBehindVictimNormal (zero: from the contact), 6 numStepsTillSlump (kv0), 7 stable2SlumpTime (1),
	/// 8 impactLegStiffReduction (kv24), 9 slumpLegStiffReduction (kv20), 10 slumpLegStiffRate (1), 11 reactTime (kv17),
	/// 12 impactExagTime (kv60), 13 glanceSpinTime (0.5), 14 glanceSpinMag (kv24), 15 glanceSpinDecayMult (kv20).</summary>
	void XNewCollide( int r )
	{
		int T = XtCollide;
		XSV( r, T, 0, InV( r, 0, new Vector3( 0f, 0f, 0f ) ) ); XSV( r, T, 3, InV( r, 3, new Vector3( 0f, 0f, 0f ) ) );
		XSF( r, T, 6, (float)InI( r, 6, Ki0 ) ); XSF( r, T, 7, In( r, 7, 1f ) ); XSF( r, T, 8, In( r, 8, Kv24 ) );
		XSF( r, T, 9, In( r, 9, Kv20 ) ); XSF( r, T, 10, In( r, 10, 1f ) ); XSF( r, T, 11, In( r, 11, Kv17 ) );
		XSF( r, T, 12, In( r, 12, Kv60 ) ); XSF( r, T, 13, In( r, 13, 0.5f ) ); XSF( r, T, 14, In( r, 14, Kv24 ) ); XSF( r, T, 15, In( r, 15, Kv20 ) );
	}
	void XCollideTo( int r, int state ) { XSF( r, XtCollide, 19, (float)state ); XSF( r, XtCollide, 20, 0f ); }
	/// <summary>Collide::catch_fall: once.</summary>
	void XCollideCatchFall( int r )
	{
		if ( XBF( r, XtCollide, 32 ) ) return;
		XSB( r, XtCollide, 32, true );
		XCatchFall( r, 1f, 10f, 10f, 12f, 0.9f, 0.2f, 0.5f );
	}
	/// <summary>Collide::stop: a reaction under way ends in catchFall.</summary>
	void XStopCollide( int r )
	{
		int s = XIF( r, XtCollide, 19 );
		if ( s != 0 && s != 7 ) XCollideCatchFall( r );
	}
	void XCollideLeg( int r, float k ) { SetStiffnessMask( r, Kv126 * MathF.Max( k, Kv68 ), Kv119, MaskLb, -1f ); }
	void XTickCollide( int r, XCtx c, float dt )
	{
		int T = XtCollide;
		float w = XWeight( r );
		var com = c.com; var vel = c.vel;
		var up = WorldUp();
		var facing = XFwdOf( r );
		if ( !XBF( r, T, 18 ) )
		{
			XSB( r, T, 18, true );
			bool given = !XZero( XVF( r, T, 0 ) );
			XSB( r, T, 16, given ); XSB( r, T, 17, !given );
			if ( !given ) { XSV( r, T, 0, com - facing * Kv116 ); XSV( r, T, 3, facing ); }
			else if ( XZero( XVF( r, T, 3 ) ) ) XSV( r, T, 3, XFlat( com - XVF( r, T, 0 ) ) );
			XSV( r, T, 3, XFlat( XVF( r, T, 3 ) ) );
		}
		float t = XF( r, T, 20 ) + dt; XSF( r, T, 20, t );
		XSF( r, T, 22, XF( r, T, 22 ) + dt );
		var nObj = XVF( r, T, 3 ); var opos = XVF( r, T, 0 );
		float top = XHeight( PPos( r, AnkleL + 1 ) ) + Kv28;
		int l0 = 0, l1 = Spine0 + 1, l2 = Spine1 + 1, u0 = Spine2 + 1, u1 = Spine3 + 1;
		bool lb = false, ub = false;
		var n = new Vector3( 0f, 0f, 0f );
		bool rl0 = XTouched( r, l0 ), rl1 = XTouched( r, l1 ), rl2 = XTouched( r, l2 ), ru0 = XTouched( r, u0 ), ru1 = XTouched( r, u1 );
		if ( rl0 || rl1 || rl2 || ru0 || ru1 )
		{
			XSB( r, T, 17, false );
			lb = rl0 || rl1 || rl2; ub = ru0 || ru1;
			var sum = new Vector3( 0f, 0f, 0f );
			if ( rl0 ) sum += PPos( r, l0 ) - com;
			if ( rl1 ) sum += PPos( r, l1 ) - com;
			if ( rl2 ) sum += PPos( r, l2 ) - com;
			if ( ru0 ) sum += PPos( r, u0 ) - com;
			if ( ru1 ) sum += PPos( r, u1 ) - com;
			var away = -sum;
			if ( XBF( r, T, 16 ) ) n = nObj;
			else if ( XHLen( away ) > Kv68 ) n = XFlat( away );
			else if ( XHLen( vel ) > Kv24 ) n = -XFlat( vel );
			else n = facing;
		}
		else if ( XBF( r, T, 17 ) )
		{
			for ( int q = 0; q < 3; q++ )
			{
				int k = q == 0 ? l0 : (q == 1 ? l1 : l2);
				var p = PPos( r, k );
				float pen = Kv125 - Vector3.Dot( p - opos, nObj );
				if ( pen > 0f && XHeight( p ) < top )
				{
					lb = true; n = nObj;
					AddPartForce( r, k, nObj * (w * (pen * Kv27 + Kv24 * MathF.Max( -Vector3.Dot( vel, nObj ), 0f ))) );
				}
			}
		}
		int state = XIF( r, T, 19 );
		if ( lb || ub )
		{
			if ( state == 0 )
			{
				XCollideTo( r, 1 ); state = 1; t = 0f;
				XSV( r, T, 23, new Vector3( 0f, 0f, 0f ) ); XSV( r, T, 26, new Vector3( 0f, 0f, 0f ) );
				XSB( r, T, 29, false ); XSB( r, T, 30, false ); XSF( r, T, 22, 0f );
				var normal0 = XZero( n ) ? nObj : n;
				XSV( r, T, 3, normal0 );
				var vt = vel - normal0 * Vector3.Dot( vel, normal0 );
				float side = Vector3.Dot( Vector3.Cross( normal0, vt ), up );
				XSF( r, T, 31, XHLen( vt ) > Kv78 ? XSignum( side ) * XF( r, T, 14 ) : 0f );
			}
			if ( state == 1 )
			{
				if ( ub ) { XSB( r, T, 29, true ); XSV( r, T, 23, XVF( r, T, 23 ) + n ); }
				if ( lb ) { XSB( r, T, 30, true ); XSV( r, T, 26, XVF( r, T, 26 ) + n ); }
			}
		}
		var normal = XVF( r, T, 3 );
		float fExag = state == 1 ? Saturate( 1f - t / MathF.Max( XF( r, T, 12 ), dt ) ) : 0f;
		bool still = XHLen( vel ) < Kv24;
		float calm = still ? XF( r, T, 21 ) + dt : 0f;
		XSF( r, T, 21, calm );
		int chest = XChest();
		float stepT = XF( r, T, 6 ) * Kv24;
		if ( state == 0 )
		{
			if ( XBF( r, T, 17 ) && t < Kv17 ) AddPartForce( r, chest, -normal * (w * Kv119) );
			if ( t > 2f && t - dt <= 2f ) XCollideTo( r, 7 );
		}
		else if ( state == 1 )
		{
			XCollideLeg( r, 1f - XF( r, T, 8 ) );
			AddPartForce( r, chest, normal * (w * Kv24 * fExag) );
			if ( t < XF( r, T, 13 ) )
			{
				float g = XF( r, T, 31 ) * MathF.Pow( XF( r, T, 15 ), dt * Kv31 );
				XSF( r, T, 31, g );
				AddPartTorque( r, 0, up * (g * w * 0.5f) );
			}
			for ( int i = 0; i < 2; i++ ) { SetRelative( r, ShoulderOf( i ), 1, 0.5f ); SetRelative( r, ElbowOf( i ), 0, -Kv24 ); }
			if ( t >= XF( r, T, 11 ) )
			{
				var acc = XFlat( XVF( r, T, 23 ) + XVF( r, T, 26 ) );
				if ( !XZero( acc ) && !XBF( r, T, 16 ) ) { XSV( r, T, 3, acc ); normal = acc; }
				bool sub = XBF( r, T, 29 ), slb = XBF( r, T, 30 );
				int s = sub && slb ? 5 : (slb ? (Vector3.Dot( facing, normal ) > 0f ? 3 : 4) : 2);
				XCollideTo( r, s );
				XSF( r, T, 21, 0f );
				if ( s != 3 && s != 4 ) XCollideCatchFall( r );
			}
		}
		else if ( state == 2 )
		{
			XCollideLeg( r, 1f - XF( r, T, 8 ) * 0.5f );
			if ( t > Kv116 && still ) { XCollideTo( r, 7 ); XCatchFallStop( r ); }
			else if ( XF( r, T, 22 ) > stepT ) XCollideTo( r, 5 );
		}
		else if ( state == 3 || state == 4 )
		{
			float dir = state == 3 ? 1f : -1f;
			XCollideLeg( r, 1f - XF( r, T, 8 ) );
			SetStiffnessMask( r, Kv5, Kv119, MaskUb, -1f );
			AddPartForce( r, chest, -normal * (w * Kv17 * dir) );
			for ( int k = 0; k < 4; k++ ) SetRelative( r, SpineJ( k ), 0, -Kv24 * dir );
			if ( t >= stepT || calm >= XF( r, T, 7 ) ) { XCollideTo( r, 5 ); XCollideCatchFall( r ); }
		}
		else if ( state == 5 )
		{
			XCollideLeg( r, 1f - XF( r, T, 9 ) * MathF.Min( XF( r, T, 10 ) * t, 1f ) );
			if ( (t > Kv78 && c.dbmFailed) || t > Kv12 ) XCollideTo( r, 7 );
		}
		if ( XIF( r, T, 19 ) == 7 ) XSetDone( r, T );
	}

	// ---- injuredOnGround ----------------------------------------------------------------------------------------------
	// floats: 0 n, 1..3 wound 1 position, 4..6 its normal, 7 its part, 8..10 wound 2 position, 11..13 its normal,
	// 14 its part, 15..17 attacker, 18,19 no reach (L, R), 20 strong, 21 t, 22 pedal cd, 23 pedalling, 24 state
	/// <summary>Injured::new. Slots: 0 numInjuries (0, clamped 0..2), 1..3 injury1LocalPosition, 4..6 injury1LocalNormal,
	/// 7 injury1Component (spine0 + 1), 8..10 injury2LocalPosition, 11..13 injury2LocalNormal, 14 injury2Component,
	/// 15..17 attackerPos (zero: 2 m beyond his head along the ground), 18 dontReachWithLeft, 19 dontReachWithRight,
	/// 20 strongRollForce (all false).</summary>
	void XNewInjured( int r )
	{
		int T = XtInjured;
		var zero = new Vector3( 0f, 0f, 0f );
		XSF( r, T, 0, (float)Math.Min( Math.Max( InI( r, 0, 0 ), 0 ), 2 ) );
		XSV( r, T, 1, InV( r, 1, zero ) ); XSV( r, T, 4, InV( r, 4, zero ) ); XSF( r, T, 7, (float)Math.Min( Math.Max( InI( r, 7, Spine0 + 1 ), 0 ), Ki127 ) );
		XSV( r, T, 8, InV( r, 8, zero ) ); XSV( r, T, 11, InV( r, 11, zero ) ); XSF( r, T, 14, (float)Math.Min( Math.Max( InI( r, 14, Spine0 + 1 ), 0 ), Ki127 ) );
		XSV( r, T, 15, InV( r, 15, zero ) ); XSB( r, T, 18, InB( r, 18, false ) ); XSB( r, T, 19, InB( r, 19, false ) ); XSB( r, T, 20, InB( r, 20, false ) );
		XSF( r, T, 22, Kv12 );
	}
	void XTickInjured( int r, XCtx c, float dt )
	{
		int T = XtInjured;
		bool first = XF( r, T, 21 ) == 0f;
		float t = XF( r, T, 21 ) + dt; XSF( r, T, 21, t );
		if ( first ) XBalanceStop( r );
		var up = VNorm( CharUp( r ) );
		var pelvis = PartOf( r, 0 ).m.d;
		var spine = VNorm( PartOf( r, Neck0 + 1 ).m.d - pelvis );
		var side = VNorm( PartOf( r, ClavL + 1 ).m.d - PartOf( r, ClavR + 1 ).m.d );
		var front = Vector3.Cross( side, spine );
		int state = Vector3.Dot( spine, up ) > Kv74 ? 0
			: (MathF.Abs( Vector3.Dot( front, up ) ) > Kv119 ? (Vector3.Dot( front, up ) < 0f ? 1 : 2)
			: (Vector3.Dot( side, up ) > 0f ? Ki1 : Ki0));
		float w = XWeight( r );
		float g = 1f - 0.5f * MathF.Min( t / Kv65, 1f );
		if ( state != XIF( r, T, 24 ) )
		{
			XSF( r, T, 24, (float)state );
			if ( state != 0 )
			{
				var att = XVF( r, T, 15 );
				var a = !XZero( att ) ? att : pelvis + VNorm( spine - up * Vector3.Dot( spine, up ) ) * 2f;
				XHeadLook( r, a, Kv117, 1f, 1f );
			}
		}
		SetStiffnessMask( r, Kv5, Kv119, MaskFb, -1f );
		bool pedalling = XBF( r, T, 23 );
		for ( int i = 0; i < 2; i++ )
		{
			if ( pedalling ) continue;
			SetRelative( r, Hip( i ), 0, -Kv119 * g );
			SetRelative( r, Knee( i ), 0, Kv74 * g );
		}
		for ( int k = 0; k < 4; k++ ) SetRelative( r, SpineJ( k ), 0, Kv116 * g );
		if ( state == 0 ) return;
		float cd = XF( r, T, 22 ) - dt;
		if ( cd <= 0f )
		{
			pedalling = !pedalling;
			XSB( r, T, 23, pedalling );
			cd = pedalling ? 2f : Kv12;
			if ( pedalling ) { XMsgBegin( r ); XMsgSet( r, 0, Kv32 ); XMsgPost( r, MsgPedalLegs, 1f ); }
			else XPostStart( r, MsgPedalLegs, false );
		}
		XSF( r, T, 22, cd );
		float cyc = MathF.Floor( (t - 1f) / Kv128 );
		float u = ((t - 1f) % Kv128) / Kv74;
		int chest = XChest();
		if ( t > 1f && u < 1f )
		{
			float s = ((int)cyc) % 2 == 0 ? 1f : -1f;
			var torque = spine * (s * w * (XBF( r, T, 20 ) ? Kv129 : Kv130) * g * MathF.Sin( u * 3.14159265f ));
			AddPartTorque( r, 0, torque );
			AddPartTorque( r, chest, torque );
		}
		int brace = t > 2f && (t - 2f) % Kv84 < Kv119 ? ((int)((t - 2f) / Kv84)) % 2 : -1;
		int n = XIF( r, T, 0 );
		bool t0 = false, t1 = false;
		var tg0 = new Vector3( 0f, 0f, 0f ); var tg1 = new Vector3( 0f, 0f, 0f );
		int count = n == 0 ? 1 : n;
		for ( int q = 0; q < 2; q++ )
		{
			if ( q >= count ) break;
			Vector3 wd;
			if ( n == 0 ) wd = PartOf( r, Spine0 + 1 ).m.d + side * Kv125;
			else
			{
				int b = q == 0 ? 1 : 8;
				var m = PartOf( r, XIF( r, T, b + 6 ) ).m;
				wd = MPoint( m, XVF( r, T, b ) ) + VNorm( MWorld( m, XVF( r, T, b + 3 ) ) ) * Kv131;
			}
			bool f0 = !XBF( r, T, 18 ) && !t0, f1 = !XBF( r, T, 19 ) && !t1;
			float d0 = (PartOf( r, ShoulderOf( 0 ) + 1 ).m.d - wd).Length, d1 = (PartOf( r, ShoulderOf( 1 ) + 1 ).m.d - wd).Length;
			int pick = f0 && f1 ? (d0 <= d1 ? 0 : 1) : (f0 ? 0 : (f1 ? 1 : -1));
			if ( pick == 0 ) { t0 = true; tg0 = wd; }
			else if ( pick == 1 ) { t1 = true; tg1 = wd; }
		}
		for ( int i = 0; i < 2; i++ )
		{
			bool braced = brace == i;
			Vector3 at;
			if ( braced ) at = PartOf( r, ShoulderOf( i ) + 1 ).m.d - up * 0.5f;
			else if ( i == 0 && t0 ) at = tg0;
			else if ( i == 1 && t1 ) at = tg1;
			else continue;
			float k = braced ? Kv126 : Kv21 * g;
			EffSetStiffness( r, LimbE( i, 1 ), k, Kv119, -1f );
			EffSetStiffness( r, LimbE( i, 2 ), k, Kv119, -1f );
			LimbIk( r, LimbE( i, 1 ), LimbE( i, 2 ), LimbP( i, 0 ), LimbP( i, Ki0 ), at, 0f, 0f, 1f - 2f * (float)i, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
		}
	}

	// ---- learnedCrawl -------------------------------------------------------------------------------------------------
	// floats: 0,1 k, 2 speed, 3..5 target, 6 yaw, 7 twister, 8 t, 9,10 best (dist, t), 11 over, 12 best set
	/// <summary>Crawl::new. Slots: 0 stiffness (kv31), 1 damping (kv119), 2 speed (kv20), 3..5 targetPosition (zero:
	/// kv5 m ahead), 6 yawOffset (0), 7 useTwister (true). The crawl cycle is Delirium's own (nothing learned).</summary>
	void XNewCrawl( int r )
	{
		int T = XtCrawl;
		XSF( r, T, 0, In( r, 0, Kv31 ) ); XSF( r, T, 1, In( r, 1, Kv119 ) ); XSF( r, T, 2, In( r, 2, Kv20 ) );
		XSV( r, T, 3, InV( r, 3, new Vector3( 0f, 0f, 0f ) ) ); XSF( r, T, 6, In( r, 6, 0f ) ); XSB( r, T, 7, InB( r, 7, true ) );
	}
	void XTickCrawl( int r, XCtx c, float dt )
	{
		int T = XtCrawl;
		float Down = 1f;
		var up = WorldUp();
		var pelvis = PartOf( r, 0 ).m.d;
		var front = XFlat( PartOf( r, Neck1 + 1 ).m.d - pelvis );
		if ( XF( r, T, 8 ) == 0f ) XBalanceStop( r );
		float t = XF( r, T, 8 ) + dt; XSF( r, T, 8, t );
		float w = XWeight( r );
		SetStiffnessMask( r, XF( r, T, 0 ), XF( r, T, 1 ), MaskFb, -1f );
		int chest = XChest();
		for ( int q = 0; q < 2; q++ )
		{
			int k = q == 0 ? 0 : chest;
			float h = q == 0 ? 0.5f : Kv10;
			var p = PartOf( r, k );
			// the reference's heights are above the room's floor (z = 0)
			AddPartForce( r, k, up * Clamp( (h - XHeight( p.m.d )) * w * Kv84 - XHeight( p.v ) * w * Kv116, 0f, w * 0.5f ) );
		}
		if ( t < Down )
		{
			for ( int i = 0; i < 2; i++ )
			{
				SetRelative( r, Hip( i ), 0, -0.5f );
				SetRelative( r, Knee( i ), 0, Kv74 );
				SetRelative( r, ShoulderOf( i ), 0, -Kv119 );
			}
			return;
		}
		if ( XZero( XVF( r, T, 3 ) ) ) XSV( r, T, 3, pelvis + front * Kv5 );
		if ( !XBF( r, T, 12 ) ) XSF( r, T, 10, t );
		var to = XVF( r, T, 3 ) - pelvis;
		float dist = XHLen( to );
		if ( dist < 0.5f ) { XSB( r, T, 11, true ); XSetDone( r, T ); return; }
		if ( !XBF( r, T, 12 ) || dist < XF( r, T, 9 ) - Kv60 ) { XSF( r, T, 9, dist ); XSF( r, T, 10, t ); XSB( r, T, 12, true ); }
		else if ( t - XF( r, T, 10 ) > Kv84 ) { XSB( r, T, 11, true ); XSetDone( r, T ); return; }
		var heading = QRot( QAxis( up, XF( r, T, 6 ) ), XFlat( to ) );
		float ph = (t - Down) * XF( r, T, 2 ) * 6.28318531f;
		for ( int i = 0; i < 2; i++ )
		{
			float a = ph + (float)i * 6.28318531f * 0.5f;
			float l = ph + (float)(1 - i) * 6.28318531f * 0.5f;
			var reach = PartOf( r, LimbP( i, 0 ) ).m.d + heading * (Kv24 * MathF.Sin( a )) - up * (Kv132 - Kv125 * MathF.Max( MathF.Cos( a ), 0f ));
			LimbIk( r, LimbE( i, 1 ), LimbE( i, 2 ), LimbP( i, 0 ), LimbP( i, Ki0 ), reach, 0f, 0f, 1f - 2f * (float)i, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
			SetRelative( r, Hip( i ), 0, -0.5f + Kv116 * MathF.Sin( l ) );
			SetRelative( r, Knee( i ), 0, Kv119 + Kv24 * MathF.Cos( l ) );
		}
		float turn = Clamp( Vector3.Dot( Vector3.Cross( front, heading ), up ), -1f, 1f );
		if ( XBF( r, T, 7 ) ) for ( int k = 0; k < 4; k++ ) SetDesiredK( r, SpineJ( k ), 2, turn * Kv9 );
		AddPartTorque( r, 0, up * (turn * w * Kv9) );
		AddPartForce( r, 0, heading * (w * Kv130) );
		AddPartForce( r, chest, heading * (w * Kv133) );
	}
}
