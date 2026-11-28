// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmcf.rs: catchFall, the arms reaching for the ground while the
// body curls; nm.rs: Agent::catch_fall / catch_fall_full / stop_catch_fall, start_catch_fall; ragdoll.rs: kinetic),
// a reconstruction of GTA IV's Euphoria, ported to the GPU. See docs/ragdoll-port.md.

/// <summary>nmcf::Params (the catchFall message).</summary>
public struct CfParams
{
	public float legs_stiffness, torso_stiffness, arms_stiffness, forward_max_arm_offset, backwards_min_arm_offset, z_axis_spin_reduction;
	public bool use_head_look;
}

/// <summary>nmcf::Arm.</summary>
public struct CfArm
{
	public Vector3 vel;
	public float k, clav_lean1, clav_lean2, elbow;
	public bool left;
}

/// <summary>nmcf::CatchFall (its arms apart).</summary>
public struct CfState
{
	public CfParams p;
	public Vector3 dir;
	public float forward, k, upright, leg0, leg1, lean2;
	public bool touched, active;
}

public sealed partial class RagdollBrain
{
	const int CfSlots = 13;
	/// <summary>Per ragdoll: 0..1 the running catchFall's Params (1.w: nm_cf is Some); 2 dir, forward; 3 k, upright,
	/// leg[0], leg[1]; 4 lean2, touched, active; 5..6 arm[0] (vel, k; clav_lean1, clav_lean2, elbow, left); 7..8 arm[1];
	/// 9..10 the Agent's nm_cf_msg (Params, 10.w present); 11..12 msg::State.catch_fall (the catchFall message's
	/// params as last sent: they persist between messages).</summary>
	[Buffer( MaxRagdolls * CfSlots )] public Vector4[] CfStore;
	Vector4 CFS( int r, int k ) => CfStore[r * CfSlots + k];
	void SetCFS( int r, int k, Vector4 v ) { CfStore[r * CfSlots + k] = v; }

	const float FallG = 1f, Soften = 0.5f;

	/// <summary>nmcf::Params::default.</summary>
	static CfParams CfDefaults()
	{
		CfParams p;
		p.legs_stiffness = Kv35; p.torso_stiffness = Kv137; p.arms_stiffness = Kv30; p.forward_max_arm_offset = Kv140;
		p.backwards_min_arm_offset = -Kv17; p.z_axis_spin_reduction = 0f; p.use_head_look = true;
		return p;
	}
	CfParams LoadCfParams( int r, int k )
	{
		CfParams p;
		var a = CFS( r, k ); p.legs_stiffness = a.x; p.torso_stiffness = a.y; p.arms_stiffness = a.z; p.forward_max_arm_offset = a.w;
		a = CFS( r, k + 1 ); p.backwards_min_arm_offset = a.x; p.z_axis_spin_reduction = a.y; p.use_head_look = On( a.z );
		return p;
	}
	void StoreCfParams( int r, int k, CfParams p, bool flag )
	{
		SetCFS( r, k, new Vector4( p.legs_stiffness, p.torso_stiffness, p.arms_stiffness, p.forward_max_arm_offset ) );
		SetCFS( r, k + 1, new Vector4( p.backwards_min_arm_offset, p.z_axis_spin_reduction, B( p.use_head_look ), B( flag ) ) );
	}
	CfState LoadCf( int r )
	{
		CfState s;
		s.p = LoadCfParams( r, 0 );
		var a = CFS( r, 2 ); s.dir = a.xyz; s.forward = a.w;
		a = CFS( r, 3 ); s.k = a.x; s.upright = a.y; s.leg0 = a.z; s.leg1 = a.w;
		a = CFS( r, 4 ); s.lean2 = a.x; s.touched = On( a.y ); s.active = On( a.z );
		return s;
	}
	void StoreCf( int r, CfState s )
	{
		StoreCfParams( r, 0, s.p, CfExists( r ) );
		SetCFS( r, 2, new Vector4( s.dir, s.forward ) );
		SetCFS( r, 3, new Vector4( s.k, s.upright, s.leg0, s.leg1 ) );
		SetCFS( r, 4, new Vector4( s.lean2, B( s.touched ), B( s.active ), 0f ) );
	}
	CfArm LoadCfArm( int r, int i )
	{
		CfArm a;
		var x = CFS( r, 5 + i * 2 ); a.vel = x.xyz; a.k = x.w;
		x = CFS( r, 6 + i * 2 ); a.clav_lean1 = x.x; a.clav_lean2 = x.y; a.elbow = x.z; a.left = On( x.w );
		return a;
	}
	void StoreCfArm( int r, int i, CfArm a )
	{
		SetCFS( r, 5 + i * 2, new Vector4( a.vel, a.k ) );
		SetCFS( r, 6 + i * 2, new Vector4( a.clav_lean1, a.clav_lean2, a.elbow, B( a.left ) ) );
	}
	/// <summary>nm_cf.is_some().</summary>
	bool CfExists( int r ) => On( CFS( r, 1 ).w );
	void SetCfExists( int r, bool on ) { var a = CFS( r, 1 ); a.w = B( on ); SetCFS( r, 1, a ); }
	/// <summary>nm_cf.is_some_and(|f| f.active).</summary>
	bool CfActive( int r ) => CfExists( r ) && On( CFS( r, 4 ).z );
	/// <summary>nm_cf.is_some_and(|f| f.p.use_head_look).</summary>
	bool CfUsesHeadLook( int r ) => CfExists( r ) && On( CFS( r, 1 ).z );

	// ---- the Agent's catchFall: catch_fall (AgentState slot 11, the core's) and nm_cf_msg (here) --------------------
	/// <summary>Agent.catch_fall.is_some().</summary>
	bool CatchFallRequested( int r ) => AS( r, 11 ).w > 0.5f;
	bool CfMsgPending( int r ) => On( CFS( r, 10 ).w );
	CfParams CfMsgState( int r ) => LoadCfParams( r, 11 );
	void SetCfMsgState( int r, CfParams p ) { StoreCfParams( r, 11, p, false ); }
	/// <summary>The catchFall's state on a new agent: no catchFall, no message, msg::State's defaults.</summary>
	void CfNew( int r )
	{
		for ( int k = 0; k < CfSlots; k++ ) SetCFS( r, k, new Vector4( 0f, 0f, 0f, 0f ) );
		SetCfMsgState( r, CfDefaults() );
	}
	void CfSetMsg( int r, CfParams p ) { StoreCfParams( r, 9, p, true ); }
	/// <summary>nm_cf_msg.take().</summary>
	bool CfTakeMsg( int r, out CfParams p )
	{
		p = LoadCfParams( r, 9 );
		bool had = CfMsgPending( r );
		var a = CFS( r, 10 ); a.w = 0f; SetCFS( r, 10, a );
		return had;
	}
	/// <summary>Agent::catch_fall_msg: self.catch_fall = Some(c) and nm_cf_msg = Params { stiffnesses, spin reduction,
	/// ..default }. (Not Agent::catch_fall: the balance, flinch, windmill and pedal stay.)</summary>
	void AgentCatchFallMsg( int r, float torso, float legs, float arms, float zSpin )
	{
		SetAS( r, 11, new Vector4( legs, torso, arms, 1f ) );
		var p = CfDefaults();
		p.torso_stiffness = torso; p.legs_stiffness = legs; p.arms_stiffness = arms; p.z_axis_spin_reduction = zSpin;
		CfSetMsg( r, p );
	}
	/// <summary>Agent::catch_fall_full: Agent::catch_fall (the balance, flinch, windmill, pedal off: the core's
	/// AgentCatchFall flags it), nm_cf_msg = p, and the catchFall starts now.</summary>
	void AgentCatchFallFull( int r, CfParams p )
	{
		AgentCatchFall( r, p.legs_stiffness, p.torso_stiffness, p.arms_stiffness );
		AgentFlinchClear( r );
		CfSetMsg( r, p );
		CfStart( r, p );
	}
	/// <summary>Agent::stop_catch_fall.</summary>
	void AgentStopCatchFall( int r ) { SetAS( r, 11, new Vector4( 0f, 0f, 0f, 0f ) ); }

	/// <summary>nm.rs start_catch_fall: a running catchFall takes the new params, else CatchFall::start.</summary>
	void CfStart( int r, CfParams p )
	{
		if ( CfActive( r ) )
		{
			StoreCfParams( r, 0, p, true );
			return;
		}
		CfBegin( r, p );
	}
	/// <summary>nm_cf.take() and CatchFall::deactivate: the head look (when it owned it) and the spine twist end.</summary>
	void CfDeactivate( int r )
	{
		if ( !CfExists( r ) ) return;
		bool active = On( CFS( r, 4 ).z );
		bool look = On( CFS( r, 1 ).z );
		SetCfExists( r, false );
		var a = CFS( r, 4 ); a.z = 0f; SetCFS( r, 4, a );
		if ( !active ) return;
		if ( look ) HlDeactivate( r );
		StDeactivate( r );
	}

	/// <summary>CatchFall::start: every effector reset to zero; the spine, neck, arms and legs at the params'
	/// stiffness; gravity opposed everywhere; the legs bent by a random amount each; the arms' random poses; the spine
	/// twist (with the clavicles) and the head look (when used) started fresh.</summary>
	void CfBegin( int r, CfParams p )
	{
		for ( int j = 0; j < Joints; j++ ) { EffReset( r, j ); SetDesired( r, j, new Vector3( 0f, 0f, 0f ) ); }
		float k = p.torso_stiffness, h = 0.5f;
		SetStiffnessMask( r, k, h, MaskUs, -1f );
		if ( p.use_head_look ) SetStiffnessMask( r, k, h, MaskUn, -1f );
		SetStiffnessMask( r, p.arms_stiffness - 1f, 1f, MaskUa, -1f );
		SetStiffnessMask( r, p.legs_stiffness, 0.5f, MaskLb, -1f );
		for ( int i = 0; i < 2; i++ ) SetStrength( r, LimbOf4( i ).e3, Kv31 );
		for ( int j = 0; j < Joints; j++ ) SetOpposeGravity( r, j, 1f );
		float leg0 = 0.5f + 0.5f * CharRandom( r );
		float leg1 = 0.5f + 0.5f * CharRandom( r );
		float lean2 = CharRandom( r ) * Kv60 - Kv78;
		for ( int i = 0; i < 2; i++ )
		{
			float li = i == 0 ? leg0 : leg1;
			SetDesiredK( r, Ankle( i ), 0, -li );
			SetDesiredK( r, Hip( i ), 0, li );
			SetDesiredK( r, Knee( i ), 0, li * -2f );
		}
		StoreCfArm( r, 0, CfArmInit( r, true ) );
		StoreCfArm( r, 1, CfArmInit( r, false ) );
		StReset( r );
		var st = LoadSt( r ); st.stiffness = p.torso_stiffness; st.arms = true; StoreSt( r, st );
		StActivate( r );
		if ( p.use_head_look )
		{
			HlReset( r );
			var hl = LoadHl( r ); hl.stiffness = p.torso_stiffness; StoreHl( r, hl );
			HlActivate( r );
		}
		CfState s;
		s.p = p; s.dir = new Vector3( 0f, 0f, 0f ); s.forward = 0f; s.k = 1f; s.upright = 0f; s.leg0 = leg0; s.leg1 = leg1; s.lean2 = lean2;
		s.touched = false; s.active = true;
		SetCfExists( r, true );
		StoreCf( r, s );
	}

	/// <summary>Arm::init: the clavicle's and elbow's random pose for a reach that finds no ground.</summary>
	CfArm CfArmInit( int r, bool left )
	{
		CfArm a;
		float r1 = (float)(CharRandomBits( r ) & (uint)Ki196);
		a.clav_lean1 = r1 * Kv253 - Kv116;
		float r2 = (float)(CharRandomBits( r ) & (uint)Ki196);
		a.clav_lean2 = r2 * Kv254;
		float r3 = (float)(CharRandomBits( r ) & (uint)Ki196);
		a.elbow = r3 * Kv255 + Kv74;
		a.vel = new Vector3( 0f, 0f, 0f ); a.k = 1f; a.left = left;
		return a;
	}

	/// <summary>CatchFall::tick (the Agent's nm_cf, when it exists).</summary>
	void CfTick( int r, float dt )
	{
		if ( !CfExists( r ) ) return;
		var cf = LoadCf( r );
		if ( !cf.active ) return;
		var c = CtxOf( r, FallsDbmLost( r ) );
		var p = cf.p;
		if ( p.z_axis_spin_reduction > 0f ) CfSpinReduction( r, c, p.z_axis_spin_reduction );
		var arm0 = LoadCfArm( r, 0 ); var arm1 = LoadCfArm( r, 1 );
		float fl = MathF.Max( arm0.k, Kv24 ), fr = MathF.Max( arm1.k, Kv24 );
		float ke = DollKinetic( r );
		cf.k = MathF.Min( MathF.Max( ((MathF.Sqrt( 2f * ke ) * 2f - cf.k) * dt) * Kv64 + cf.k, Kv60 ), 1f );
		float k = cf.k;
		float weak = MathF.Min( fl, fr );
		if ( weak == Kv24 ) OutSend( r, FbCatchFallKv54 );
		if ( weak < Kv28 && k < 1f ) OutSend( r, FbCatchFallKv55 );
		SetStiffnessMask( r, p.torso_stiffness * k, 0.5f, MaskUs, -1f );
		if ( p.use_head_look ) SetStiffnessMask( r, p.torso_stiffness * k, 0.5f, MaskUn, -1f );
		SetStiffnessMask( r, fl * p.arms_stiffness, 1f, MaskUl, -1f );
		SetStiffnessMask( r, fr * p.arms_stiffness, 1f, MaskUr, -1f );
		SetStiffnessMask( r, p.legs_stiffness * k, 0.5f, MaskLb, -1f );
		for ( int i = 0; i < 2; i++ )
		{
			float f = i == 0 ? fl : fr;
			EffSetStiffness( r, LimbOf4( i ).e3, (p.arms_stiffness + Kv201) * f * 0.5f, 1f, -1f );
			EffSetStiffness( r, Ankle( i ), Kv31, 1f, -1f );
		}
		var under = (arm0.vel + arm1.vel) * 0.5f;
		var s3 = PartOf( r, PartChest );
		var d = s3.v - under; var up = c.up;
		float du = Vector3.Dot( up, d );
		cf.dir = VNorm( up * ((-FallG * Kv252 + du) - du) + d );
		var m = c.m;
		cf.forward = -Vector3.Dot( m.c, cf.dir );
		float back = -Vector3.Dot( m.c, c.vel - under );
		cf.upright = Saturate( Vector3.Dot( m.b, up ) );
		float onBack = Saturate( Vector3.Dot( m.c, up ) );
		SetDesiredK( r, Ankle( 0 ), 0, -cf.leg0 );
		SetDesiredK( r, Ankle( 1 ), 0, -cf.leg1 );
		float curl = Saturate( Saturate( back * -2f ) * cf.upright - cf.forward * 0.5f );
		for ( int q = 0; q < 4; q++ )
		{
			SetDesiredK( r, SpineJ( q ), 0, curl * k * Kv60 );
			SetDesiredK( r, SpineJ( q ), 1, cf.lean2 );
		}
		if ( !LoadSt( r ).twisting )
		{
			float decay = 1f / (dt * Kv21 + 1f);
			for ( int q = 0; q < 4; q++ ) SetDesiredK( r, SpineJ( q ), 2, DesiredK( r, SpineJ( q ), 2 ) * decay );
		}
		EffBlendToZero( r, Hip( 0 ), 1f ); EffBlendToZero( r, Hip( 1 ), 1f );
		SetDesiredK( r, Hip( 0 ), 0, (cf.leg0 + curl) * k );
		SetDesiredK( r, Hip( 1 ), 0, (cf.leg1 + curl) * k );
		float bend = (onBack + 1f) * k - onBack;
		SetDesiredK( r, Knee( 0 ), 0, cf.leg0 * bend * -2f );
		SetDesiredK( r, Knee( 1 ), 0, cf.leg1 * bend * -2f );
		var look = PartOf( r, PartHead ).m.d + cf.dir;
		if ( p.use_head_look )
		{
			var hl = LoadHl( r );
			hl.pos = look; hl.vel = s3.v;
			hl.stiffness = (p.torso_stiffness + 2f) * (fl >= fr ? fl : fr);
			StoreHl( r, hl );
		}
		var st = LoadSt( r ); st.pos = look; StoreSt( r, st );
		float twist = st.twist;
		StoreCf( r, cf );
		arm0 = CfArmTick( r, arm0, cf, c, twist, 0, dt );
		StoreCfArm( r, 0, arm0 );
		arm1 = CfArmTick( r, arm1, cf, c, twist, 1, dt );
		StoreCfArm( r, 1, arm1 );
		bool hit = false;
		for ( int i = 0; i < 2; i++ )
		{
			var l = LimbOf4( i );
			if ( DollCollided( r, l.p0 ) || DollCollided( r, l.p1 ) || DollCollided( r, l.p2 ) || DollCollided( r, l.p3 ) ) hit = true;
		}
		if ( hit ) cf.touched = true;
		if ( cf.touched )
		{
			var n = PartOf( r, PartNeck ).m;
			var v = -cf.dir;
			SetDesiredK( r, Neck0, 0, -Vector3.Dot( n.c, v ) ); SetDesiredK( r, Neck0, 1, -Vector3.Dot( n.a, v ) );
			SetDesiredK( r, Neck1, 0, -Vector3.Dot( n.c, v ) ); SetDesiredK( r, Neck1, 1, -Vector3.Dot( n.a, v ) );
		}
		var a4 = CFS( r, 4 ); a4.y = B( cf.touched ); SetCFS( r, 4, a4 );
	}

	/// <summary>nmcf::spin_reduction: a torque against the body's spin about up on the pelvis and spine.</summary>
	void CfSpinReduction( int r, NmCtx c, float k )
	{
		var t = CfSpinTorque( c.up, c.angvel, BodyMass(), k );
		OutTorque( r, 0, t ); OutTorque( r, Ki22, t ); OutTorque( r, Ki23, t ); OutTorque( r, Ki104, t ); OutTorque( r, Ki81, t );
	}
	static Vector3 CfSpinTorque( Vector3 up, Vector3 w, float mass, float k )
	{
		float along = Vector3.Dot( up, w );
		return VNorm( up ) * (mass * Saturate( k ) * along * -Kv60);
	}

	/// <summary>Arm::tick: probe for the ground ahead of the shoulder along the fall, reach the hand there (or keep it
	/// where it touched), the arm's stiffness easing up on contact, the clavicle following or posed, the wrist laid
	/// on the ground's normal.</summary>
	CfArm CfArmTick( int r, CfArm arm, CfState cf, NmCtx c, float twist, int i, float dt )
	{
		var l = LimbOf4( i );
		var m = c.m;
		var s = Vector3.Cross( m.b, c.up );
		if ( Vector3.Dot( s, s ) > Kv256 ) s = VNorm( s );
		var outv = cf.forward > 0f ? VNorm( m.b + Vector3.Cross( m.b, s ) ) * (Saturate( cf.upright ) * Kv119 + Kv116) : m.b;
		var p = cf.p;
		var from = outv * MathF.Min( MathF.Max( cf.forward, p.backwards_min_arm_offset ), p.forward_max_arm_offset ) + JointPos( r, l.e1 );
		var to = cf.dir * Kv251 + from;
		var hand = PartOf( r, l.p3 ).m.d;
		var dir = VNorm( to - from );
		float ht; Vector3 hn, hv;
		bool hit = CfCast( r, from, dir, Kv251, out ht, out hn, out hv );
		Vector3 at, normal;
		if ( hit ) { at = from + dir * ht; normal = hn; } else { at = to; normal = c.up; }
		arm.vel = hit ? hv : new Vector3( 0f, 0f, 0f );
		bool touching = DollCollided( r, l.p0 ) || DollCollided( r, l.p1 ) || DollCollided( r, l.p2 ) || DollCollided( r, l.p3 );
		arm.k = touching ? MathF.Max( cf.k, -Soften * dt + arm.k ) : MathF.Min( dt * 2f + arm.k, MathF.Min( Kv5 * cf.k, 1f ) );
		var shoulder = JointPos( r, l.e1 );
		var aim = touching ? (at + hand) * 0.5f : at;
		var d = aim - shoulder;
		float len = d.Length;
		if ( len > Kv119 ) d *= Kv119 / len;
		else if ( len < Kv116 ) d *= Kv116 / (len + Kv72);
		var target = shoulder + d;
		float side = arm.left ? 1f : -1f;
		float yaw = 1f - cf.forward;
		Vector3 t, vel; float lead;
		if ( touching && hit ) { t = target; lead = 0f; vel = new Vector3( 0f, 0f, 0f ); }
		else if ( touching ) { t = hand; lead = 0f; vel = new Vector3( 0f, 0f, 0f ); }
		else { t = target; lead = 0.5f; vel = PartOf( r, l.p0 ).v; }
		LimbIk( r, l.e1, l.e2, l.p0, l.p3, t, yaw, lead, side, 1f, vel, true, Kv15, Kv116 );
		if ( cf.forward < -Kv24 ) SetDesiredK( r, l.e2, 0, MathF.Min( DesiredK( r, l.e2, 0 ), arm.elbow ) );
		int clav = l.e0;
		SetDesiredK( r, clav, 2, 0f );
		if ( cf.forward >= 0f && touching )
		{
			SetDesiredK( r, clav, 1, 0f );
			SetDesiredK( r, SpineJ( Ki0 ), 0, -1f );
			SetDesiredK( r, SpineJ( 2 ), 0, -1f );
			SetDesiredK( r, clav, 2, ActualK( r, clav, 2 ) );
		}
		else
		{
			float saved = DesiredK( r, clav, 0 );
			CfClavFollow( r, clav, l.e1 );
			if ( MathF.Abs( twist ) < 2f ) SetDesiredK( r, clav, 0, saved );
			else SetDesired( r, clav, new Vector3( arm.clav_lean1, arm.clav_lean2, Kv24 ) );
		}
		if ( hit ) ShotWrist( r, l, target, normal, side );
		else SetDesired( r, l.e3, new Vector3( Kv24, -0.5f, 1f ) );
		return arm;
	}

	/// <summary>nmcf::clav_follow: the clavicle leans with the shoulder, in proportion to their ranges.</summary>
	void CfClavFollow( int r, int clav, int shoulder )
	{
		var sd = Desired( r, shoulder );
		float l1 = sd.x, l2 = sd.y;
		SetDesiredK( r, clav, 0, l1 * (l1 >= 0f ? CharLimit( clav, 1 ) / CharLimit( shoulder, 1 ) : CharLimit( clav, 0 ) / CharLimit( shoulder, 0 )) );
		SetDesiredK( r, clav, 1, l2 * (l2 >= 0f ? CharLimit( clav, Ki0 ) / CharLimit( shoulder, Ki0 ) : CharLimit( clav, 2 ) / CharLimit( shoulder, 2 )) );
	}

	/// <summary>nmcf::cast: the world along a segment (the walkable ground, then the ray scene, which carries the
	/// reference's obstacles): the distance, the surface normal and the hit surface's velocity (zero: the ray scene
	/// has no per-surface velocity).</summary>
	bool CfCast( int r, Vector3 from, Vector3 dir, float len, out float t, out Vector3 n, out Vector3 vel )
	{
		t = len; n = WorldUp(); vel = new Vector3( 0f, 0f, 0f );
		bool found = false;
		var body = PlanetSpace.ActiveBody();
		// the ground: the island's height field marched and bisected (a flat world has no height field: its ground is in
		// the ray scene, found below)
		if ( !PlanetSpace.FlatWorld() )
		{
			// the ground: the first sample below it, then bisected
			float prev = 0f;
			for ( int q = 0; q <= 8; q++ )
			{
				float s = len * q / 8f;
				var x = from + dir * s;
				float g = WalkableDeck.GroundOn( body, new Vector2( x.x, x.z ), x.y + 0.5f );
				if ( x.y <= g ) { found = true; t = s; break; }
				prev = s;
			}
			if ( found && t > 0f )
			{
				float lo = prev, hi = t;
				for ( int q = 0; q < 6; q++ )
				{
					float mid = (lo + hi) * 0.5f;
					var x = from + dir * mid;
					float g = WalkableDeck.GroundOn( body, new Vector2( x.x, x.z ), x.y + 0.5f );
					if ( x.y <= g ) hi = mid; else lo = mid;
				}
				t = hi;
			}
			if ( found )
			{
				var x = from + dir * t;
				const float E = 0.05f;
				float g0 = WalkableDeck.GroundOn( body, new Vector2( x.x, x.z ), x.y + 0.5f );
				float gx = WalkableDeck.GroundOn( body, new Vector2( x.x + E, x.z ), x.y + 0.5f );
				float gz = WalkableDeck.GroundOn( body, new Vector2( x.x, x.z + E ), x.y + 0.5f );
				n = VNorm( new Vector3( -(gx - g0) / E, 1f, -(gz - g0) / E ) );
			}
		}
		if ( Scene.RayTracing )
		{
			var frame = PlanetSpace.Frame();
			var ex = PlanetSpace.DirectionToWorldIn( frame, from, new Vector3( 1f, 0f, 0f ) ).Normal;
			var ey = PlanetSpace.DirectionToWorldIn( frame, from, WorldUp() ).Normal;
			var ez = PlanetSpace.DirectionToWorldIn( frame, from, new Vector3( 0f, 0f, 1f ) ).Normal;
			var wd = (ex * dir.x + ey * dir.y + ez * dir.z).Normal;
			float skip = 0f;
			for ( int k = 0; k < 3; k++ )
			{
				var hitS = Scene.Trace( Isl.ToSbox( PlanetSpace.ToWorldIn( frame, from + dir * skip ) ), Isl.DirToSbox( wd ), (len - skip) / Isl.Inch );
				if ( !hitS.Hit ) break;
				float dist = skip + hitS.Distance * Isl.Inch;
				if ( hitS.Entity >= Ragdoll.SkinEntityBase && hitS.Entity < Ragdoll.SkinEntityBase + (uint)MaxRagdolls )
				{
					skip = dist + 0.01f;
					if ( skip >= len ) break;
					continue;
				}
				if ( dist <= len && (!found || dist < t) )
				{
					var nw = Isl.DirFromSbox( hitS.Normal );
					var nn = VNorm( new Vector3( Vector3.Dot( nw, ex ), Vector3.Dot( nw, ey ), Vector3.Dot( nw, ez ) ) );
					if ( Vector3.Dot( nn, dir ) > 0f ) nn = nn * -1f;
					t = dist; n = nn; found = true;
				}
				break;
			}
		}
		return found;
	}

	/// <summary>Ragdoll::kinetic: the body's kinetic energy per unit mass, translation and rotation (the parts'
	/// inertia from the solver).</summary>
	float DollKinetic( int r )
	{
		var solver = Scene.First<Ragdoll>();
		float e = 0f, mass = 0f;
		for ( int k = 0; k < Parts; k++ )
		{
			var ii = solver.PartInertia[k];
			float m = ii.w;
			var v = PVel( r, k ); var w = PAng( r, k );
			e = Vector3.Dot( v, v ) * m * 0.5f + e;
			e = Vector3.Dot( w, w ) * ((ii.z + ii.y + ii.x) * Kv579) * 0.5f + e;
			mass += m;
		}
		return e / MathF.Max( mass, Kv50 );
	}
}
