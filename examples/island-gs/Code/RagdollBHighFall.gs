// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmhf.rs: highFall, catch_neck, axis_angle, inverse3, quat_of),
// a reconstruction of GTA IV's Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see
// docs/ragdoll-port.md.

/// <summary>nmhf::HighFallParams.</summary>
public struct HfParams
{
	public float body_stiffness, bodydamping, catchfalltime, crash_or_land_cut_off, pd_strength, catch_fall_cut_off, arms_up;
	public float leg_radius, leg_ang_speed, arm_period, arm_amplitude, aim_angle_base, foward_vel_rotation, foot_vel_comp_scale;
	public float leg_l, side_d, foward_offset_of_leg_ik, foward_vel_cut_off, leg_strength;
	public bool orientate_body_to_fall_direction, foward_roll, zero_pose_roll, ignor_world_collisions;
}

/// <summary>nmhf::HighFall's own state (s and f are the reference's u8 flag bytes).</summary>
public struct HfState
{
	public float t, land, fwd, timer, speed;
	public int s, f;
}

/// <summary>nmhf::HighFallOut.</summary>
public struct HfOut
{
	public bool has_catch_fall, stop_catch_fall, has_balance, stop_balance, taper_off, has_dbm_set, neck_after;
	public CfParams catch_fall;
	public BbParams balance;
	public float dbm_acc, dbm_knee;
}

public sealed partial class RagdollBrain
{
	// Store layout: float slots 0..22 the message layout (see GbMsgDefault), then t, land, fwd, timer, speed, s, f.
	const int HfSlots = 8;
	[Buffer( MaxRagdolls * HfSlots )] public Vector4[] HfStore;
	float HfF( int r, int s ) => V4C( HfStore[r * HfSlots + s / 4], s % 4 );
	void SetHfF( int r, int s, float v ) { int i = r * HfSlots + s / 4; HfStore[i] = V4Set( HfStore[i], s % 4, v ); }
	HfParams LoadHfParams( int r )
	{
		HfParams p;
		p.body_stiffness = HfF( r, 0 ); p.bodydamping = HfF( r, 1 ); p.catchfalltime = HfF( r, 2 ); p.crash_or_land_cut_off = HfF( r, 3 );
		p.pd_strength = HfF( r, 4 ); p.catch_fall_cut_off = HfF( r, 5 ); p.arms_up = HfF( r, 6 ); p.leg_radius = HfF( r, 7 );
		p.leg_ang_speed = HfF( r, 8 ); p.arm_period = HfF( r, 9 ); p.arm_amplitude = HfF( r, 10 ); p.aim_angle_base = HfF( r, 11 );
		p.foward_vel_rotation = HfF( r, 12 ); p.foot_vel_comp_scale = HfF( r, 13 ); p.leg_l = HfF( r, 14 ); p.side_d = HfF( r, 15 );
		p.foward_offset_of_leg_ik = HfF( r, 16 ); p.foward_vel_cut_off = HfF( r, 17 ); p.leg_strength = HfF( r, 18 );
		p.orientate_body_to_fall_direction = On( HfF( r, 19 ) ); p.foward_roll = On( HfF( r, 20 ) ); p.zero_pose_roll = On( HfF( r, 21 ) );
		p.ignor_world_collisions = On( HfF( r, 22 ) );
		return p;
	}
	void StoreHfParams( int r, HfParams p )
	{
		SetHfF( r, 0, p.body_stiffness ); SetHfF( r, 1, p.bodydamping ); SetHfF( r, 2, p.catchfalltime ); SetHfF( r, 3, p.crash_or_land_cut_off );
		SetHfF( r, 4, p.pd_strength ); SetHfF( r, 5, p.catch_fall_cut_off ); SetHfF( r, 6, p.arms_up ); SetHfF( r, 7, p.leg_radius );
		SetHfF( r, 8, p.leg_ang_speed ); SetHfF( r, 9, p.arm_period ); SetHfF( r, 10, p.arm_amplitude ); SetHfF( r, 11, p.aim_angle_base );
		SetHfF( r, 12, p.foward_vel_rotation ); SetHfF( r, 13, p.foot_vel_comp_scale ); SetHfF( r, 14, p.leg_l ); SetHfF( r, 15, p.side_d );
		SetHfF( r, 16, p.foward_offset_of_leg_ik ); SetHfF( r, 17, p.foward_vel_cut_off ); SetHfF( r, 18, p.leg_strength );
		SetHfF( r, 19, B( p.orientate_body_to_fall_direction ) ); SetHfF( r, 20, B( p.foward_roll ) ); SetHfF( r, 21, B( p.zero_pose_roll ) );
		SetHfF( r, 22, B( p.ignor_world_collisions ) );
	}
	/// <summary>HighFallParams::default.</summary>
	static HfParams HfDefaults()
	{
		HfParams p;
		p.body_stiffness = Kv117; p.bodydamping = 1f; p.catchfalltime = Kv24; p.crash_or_land_cut_off = Kv248; p.pd_strength = Kv24;
		p.catch_fall_cut_off = 0.5f; p.arms_up = 1f; p.leg_radius = Kv17; p.leg_ang_speed = Kv207; p.arm_period = 1f;
		p.arm_amplitude = 2f; p.aim_angle_base = Kv142; p.foward_vel_rotation = -Kv118; p.foot_vel_comp_scale = Kv68;
		p.leg_l = Kv20; p.side_d = Kv9; p.foward_offset_of_leg_ik = Kv60; p.foward_vel_cut_off = Kv64; p.leg_strength = Kv21;
		p.orientate_body_to_fall_direction = true; p.foward_roll = false; p.zero_pose_roll = false; p.ignor_world_collisions = false;
		return p;
	}
	HfState LoadHf( int r )
	{
		HfState s;
		var a = HfStore[r * HfSlots + 5]; s.t = a.w;
		a = HfStore[r * HfSlots + 6]; s.land = a.x; s.fwd = a.y; s.timer = a.z; s.speed = a.w;
		a = HfStore[r * HfSlots + 7]; s.s = (int)MathF.Round( a.x ); s.f = (int)MathF.Round( a.y );
		return s;
	}
	void StoreHf( int r, HfState s )
	{
		var a = HfStore[r * HfSlots + 5]; a.w = s.t; HfStore[r * HfSlots + 5] = a;
		HfStore[r * HfSlots + 6] = new Vector4( s.land, s.fwd, s.timer, s.speed );
		HfStore[r * HfSlots + 7] = new Vector4( (float)(s.s & 255), (float)(s.f & 255), 0f, 0f );
	}
	/// <summary>HighFall::default.</summary>
	void HfReset( int r )
	{
		StoreHfParams( r, HfDefaults() );
		HfState s;
		s.t = 0f; s.land = Kv79; s.fwd = 0f; s.timer = 0f; s.speed = 0f; s.s = Ki203 & 255; s.f = 0;
		StoreHf( r, s );
	}
	/// <summary>HighFall::active.</summary>
	bool HfActive( int r ) => (((int)MathF.Round( HfStore[r * HfSlots + 7].x )) & Ki257) != 0;
	static HfOut HfOutNone()
	{
		HfOut o;
		o.has_catch_fall = false; o.stop_catch_fall = false; o.has_balance = false; o.stop_balance = false; o.taper_off = false;
		o.has_dbm_set = false; o.neck_after = false; o.catch_fall = CfDefaults(); o.balance = BbDefaults(); o.dbm_acc = 0f; o.dbm_knee = 0f;
		return o;
	}
	/// <summary>The Kids flags (nm.rs: balancing = the balance has a bodyBalance, fallen = fallen or no balance on).</summary>
	bool HfBalancing( int r ) => BalanceOn( r ) && BbOn( r );
	bool HfFallen( int r ) => Fallen( r ) || !(BalanceOn( r ) && (DbmOn( r ) || !BbOn( r )));

	// ---- the math helpers ----------------------------------------------------------------------------------------------
	/// <summary>nmhf::axis_angle.</summary>
	static Vector3 HfAxisAngle( Vector4 q, out float angle )
	{
		var v = q.xyz;
		var axis = Vector3.Dot( v, v ) > Kv50 ? VNorm( v ) : new Vector3( 0f, 0f, 0f );
		angle = q.w <= -1f ? 3.14159265f : (q.w >= 1f ? 0f : MathF.Abs( MathF.Acos( q.w ) * 2f ));
		return axis;
	}
	/// <summary>nmhf::inverse3: the rows of the inverse of the matrix with rows r0, r1, r2.</summary>
	static void HfInverse3( Vector3 r0, Vector3 r1, Vector3 r2, out Vector3 i0, out Vector3 i1, out Vector3 i2 )
	{
		float c0 = r1.y * r2.z - r1.z * r2.y;
		float c1 = r1.x * r2.z - r2.x * r1.z;
		float c2 = r1.x * r2.y - r2.x * r1.y;
		float det = r0.z * c2 + (r0.x * c0 - r0.y * c1);
		float i = 1f / det;
		float d0 = r0.y * r2.z - r2.y * r0.z;
		float d1 = r2.y * r0.x - r0.y * r2.x;
		float d2 = r2.z * r0.x - r0.z * r2.x;
		float e0 = r1.z * r0.x - r1.x * r0.z;
		float e1 = r1.y * r0.x - r1.x * r0.y;
		float e2 = r1.z * r0.y - r1.y * r0.z;
		i0 = new Vector3( i * c0, -(d0 * i), e2 * i );
		i1 = new Vector3( -(i * c1), i * d2, -(i * e0) );
		i2 = new Vector3( i * c2, -(i * d1), i * e1 );
	}
	/// <summary>nmhf::quat_of: the matrix with columns a, b, c as a quaternion.</summary>
	static Vector4 HfQuatOf( Vector3 a, Vector3 b, Vector3 c )
	{
		float t = a.x + b.y + c.z;
		if ( t >= a.x && t >= b.y && t >= c.z )
		{
			float w = MathF.Sqrt( t + 1f ) * 0.5f;
			float f = Kv17 / w;
			return new Vector4( (b.z - c.y) * f, (c.x - a.z) * f, (a.y - b.x) * f, w );
		}
		if ( a.x >= b.y && a.x >= c.z )
		{
			float x = MathF.Sqrt( a.x * 2f - t + 1f ) * 0.5f;
			float f = Kv17 / x;
			return new Vector4( x, (b.x + a.y) * f, (c.x + a.z) * f, (b.z - c.y) * f );
		}
		if ( b.y >= c.z )
		{
			float y = MathF.Sqrt( b.y * 2f - t + 1f ) * 0.5f;
			float f = Kv17 / y;
			return new Vector4( (b.x + a.y) * f, y, (c.y + b.z) * f, (c.x - a.z) * f );
		}
		float z = MathF.Sqrt( c.z * 2f - t + 1f ) * 0.5f;
		float fz = Kv17 / z;
		return new Vector4( (c.x + a.z) * fz, (c.y + b.z) * fz, z, (a.y - b.x) * fz );
	}

	// ---- activate / deactivate / tick ---------------------------------------------------------------------------------
	/// <summary>HighFall::activate (nm.rs keeps out's torques from before it: the orientation torque is dropped).</summary>
	void HfActivate( int r, NmCtx c, float dt )
	{
		var s = LoadHf( r );
		if ( (s.s & Ki257) != 0 ) return;
		s.s |= Ki257;
		HfOrient( r, c, LoadHfParams( r ), ref s, dt, false );
		StoreHf( r, s );
	}
	/// <summary>HighFall::deactivate.</summary>
	HfOut HfDeactivate( int r, bool catching, bool balancing )
	{
		var o = HfOutNone();
		if ( !HfActive( r ) ) return o;
		HfReset( r );
		RuDeactivate( r );
		RdsDeactivate( r );
		o.stop_catch_fall = catching;
		o.stop_balance = balancing;
		HlDeactivate( r );
		PdDeactivate( r );
		AwDeactivate( r );
		return o;
	}

	/// <summary>HighFall::tick.</summary>
	HfOut HfTick( int r, NmCtx c, bool fallen, bool balancing, bool catching, float dt )
	{
		var o = HfOutNone();
		var s = LoadHf( r );
		if ( (s.s & Ki257) == 0 ) return o;
		var p = LoadHfParams( r );
		s.t += dt;
		bool contact = DollCollidedAny( r );
		if ( (s.f & Ki188) != 0 )
		{
			if ( s.timer > Kv78 && (s.f & Ki54) != 0 ) s.f = (s.f & Ki258) | Ki257;
			if ( (s.s & Ki54) != 0 ) s.f = (s.f & Ki378) | Ki7;
		}
		if ( (s.s & 1) != 0 )
		{
			bool slow = contact && s.fwd < p.foward_vel_cut_off;
			bool crash = contact && ((s.f & Ki23) != 0 || (s.s & Ki23) != 0);
			bool landed;
			if ( p.foward_roll ) { s.f |= Ki188; landed = true; }
			else if ( crash ) { s.f |= Ki7; landed = true; }
			else if ( slow ) { s.f |= Ki364; landed = true; }
			else landed = false;
			if ( landed ) s.s &= Ki303;
		}
		if ( (s.s & Ki1) != 0 )
		{
			bool late = s.t > s.land - p.catchfalltime - Kv9;
			bool go = (late && (s.s & Ki7) == 0) || (contact && s.t > Kv116);
			if ( go && !p.ignor_world_collisions ) s.s = (s.s & Ki436) | 2;
			else if ( late ) s.s = (s.s & Ki39) | 1;
		}
		s.s &= 255; s.f &= 255;
		HfOrient( r, c, p, ref s, dt, true );
		HfFlail( r, c, p, ref s );
		HfRollUp( r, c, p, ref s );
		if ( (s.s & 1) != 0 ) HfLanding( r, c, p, s );
		HfBalance( r, c, p, ref s, ref o, fallen, balancing, dt );
		HfRoll( r, c, p, ref s, dt );
		HfCatch( r, c, p, ref s, ref o, catching );
		StoreHf( r, s );
		return o;
	}

	/// <summary>HighFall::orient: predict the landing (a cast along the fall), and turn the pelvis toward the fall's aim
	/// with a PD torque (emit false: nm.rs drops it on activate).</summary>
	void HfOrient( int r, NmCtx c, HfParams p, ref HfState s, float dt, bool emit )
	{
		if ( (s.f & Ki257) == 0 && (s.f & Ki7) == 0 && (s.s & 2) == 0 ) SetStiffnessMask( r, p.body_stiffness, p.bodydamping, MaskFb, -1f );
		var up = c.up; var vel = c.vel;
		float vz = Vector3.Dot( up, vel );
		float rot = p.foward_vel_rotation, bas = p.aim_angle_base;
		if ( p.foward_roll ) { rot = 0f; bas = bas + Kv60; }
		var feet = (PPos( r, LimbOf4( 2 ).p3 ) + PPos( r, LimbOf4( Ki0 ).p3 )) * 0.5f;
		var d = vel * Kv64;
		float dl = d.Length;
		var dn = dl > 0f ? d / dl : new Vector3( 0f, 0f, 0f );
		float ht; Vector3 hn, hv;
		bool hit = CfCast( r, feet, dn, dl, out ht, out hn, out hv ) && MathF.Abs( Vector3.Dot( hn, up ) ) >= Kv119;
		float g = Kv34;
		if ( hit )
		{
			var v = dn * ht;
			float h = (v - Shz( v, up )).Length;
			s.land = ((MathF.Sqrt( vz * vz + g * h * 2f ) - MathF.Abs( vz )) / g) + s.t;
		}
		else s.land = s.t + Kv27;
		float frac = 1f - (s.land - s.t) / s.land;
		var hvel = Shz( vel, up );
		s.fwd = Vector3.Dot( c.m.c, -hvel );
		Vector3 b, cc;
		if ( MathF.Abs( s.fwd ) >= 1f && p.orientate_body_to_fall_direction )
		{
			var v = VNorm( Shz( -vel, up ) );
			b = Vector3.Cross( v, up ); cc = v;
		}
		else
		{
			var ha = Shz( c.m.a, up );
			b = -ha; cc = Vector3.Cross( ha, up );
		}
		float th = Clamp( rot * s.fwd + bas, -0.5f, Kv74 );
		float sn = MathF.Sin( th ), cs = MathF.Cos( th );
		var a = -cc * sn + up * cs;
		cc = up * sn + cc * cs;
		var pm = PartOf( r, 0 ).m;
		Vector3 i0, i1, i2;
		HfInverse3( pm.a, pm.b, pm.c, out i0, out i1, out i2 );
		var col0 = cc * i0.z + (b * i0.y + a * i0.x);
		var col1 = cc * i1.z + (b * i1.y + a * i1.x);
		var col2 = cc * i2.z + (b * i2.y + a * i2.x);
		float angle;
		var axis = HfAxisAngle( HfQuatOf( col0, col1, col2 ), out angle );
		if ( MathF.Abs( s.fwd ) < Kv74 ) axis = b * Vector3.Dot( b, axis );
		s.s |= Ki7;
		if ( MathF.Abs( angle * frac ) > p.crash_or_land_cut_off ) s.s &= ~Ki7;
		if ( angle > p.catch_fall_cut_off ) s.s |= Ki23; else s.s &= ~Ki23;
		s.s &= 255;
		if ( emit && (s.s & Ki188) != 0 )
		{
			float k = (angle * Kv513 - Vector3.Dot( c.angvel, axis ) * Kv103) * p.pd_strength / (dt * Kv103);
			OutTorque( r, 0, axis * k );
		}
	}

	/// <summary>HighFall::flail: in the air, head look along the fall, pedal the legs, windmill the arms.</summary>
	void HfFlail( int r, NmCtx c, HfParams p, ref HfState s )
	{
		if ( (s.s & Ki1) == 0 )
		{
			if ( HlActive( r ) && (s.f & Ki257) == 0 && (s.f & Ki7) == 0 ) HlDeactivate( r );
			PdDeactivate( r );
			AwDeactivate( r );
			return;
		}
		if ( !HlActive( r ) )
		{
			HlActivate( r );
			var h0 = LoadHl( r ); h0.always_look = true; StoreHl( r, h0 );
		}
		if ( !PdActive( r ) )
		{
			var pd = LoadPd( r );
			pd.random_seed = Ki203; pd.pedal_offset = Kv78; pd.left = true; pd.right = true; pd.speed_asymmetry = Kv84;
			pd.radius = p.leg_radius; pd.angular_speed = p.leg_ang_speed; pd.back_pedal = false; pd.leg_stiffness = p.body_stiffness; pd.adaptive = false;
			StorePd( r, pd );
			PdActivate( r, c );
		}
		if ( !AwActive( r ) )
		{
			AwActivate( r );
			var w0 = LoadAw( r ); w0.disable_on_impact = true; StoreAw( r, w0 );
		}
		CtxSpineLean( r, 0f, 0f );
		var up = c.up;
		var h = LoadHl( r );
		h.pos = ((c.com + Shz( -c.m.c, up )) - up) - up;
		h.stiffness = p.body_stiffness; h.damping = p.bodydamping; h.vel = c.vel;
		StoreHl( r, h );
		var w = LoadAw( r );
		w.body_stiffness = p.body_stiffness; w.arm_stiffness = p.body_stiffness * Kv514; w.period = p.arm_period; w.amplitude = p.arm_amplitude; w.phase = 1f;
		StoreAw( r, w );
	}

	/// <summary>HighFall::roll_up: once committed to the ground (s bit 2), roll up.</summary>
	void HfRollUp( int r, NmCtx c, HfParams p, ref HfState s )
	{
		if ( (s.s & 2) == 0 ) { RuDeactivate( r ); return; }
		if ( !RuActive( r ) )
		{
			RuActivate( r );
			var ru = LoadRu( r );
			ru.use_arm_to_slow_down = Kv192; ru.arm_reach_amount = Kv515; ru.stiffness = p.body_stiffness; ru.leg_push = 0f; ru.asymmetrical_legs = Kv18; ru.mask = MaskFb;
			StoreRu( r, ru );
		}
		if ( c.vel.Length < Kv68 && (s.s & Ki54) == 0 )
		{
			s.s |= Ki54;
			GbSend( r, FbHighFallFailure );
		}
	}

	/// <summary>HighFall::landing: feet first, arms up, the legs reaching under the fall.</summary>
	void HfLanding( int r, NmCtx c, HfParams p, HfState s )
	{
		for ( int i = 2; i < Ki1; i++ ) SetMuscleStiffness( r, LimbOf4( i ).e2, 1f );
		for ( int i = 2; i < Ki1; i++ ) SetMuscleStiffness( r, LimbOf4( i ).e1, Kv516 );
		var up = VNorm( c.up );
		SetDesiredK( r, Neck0, 0, Kv116 );
		SetDesiredK( r, Neck1, 0, Kv24 );
		CtxSpineLean( r, 0f, 0f );
		var pv = PVel( r, 0 );
		var head = PartOf( r, JointChild( Neck1 ) ).m;
		var side = VNorm( head.a );
		var t = side * Kv24 + (up * p.arms_up + head.d);
		var l0 = LimbOf4( 0 ); var l1 = LimbOf4( 1 );
		LimbIk( r, l1.e1, l1.e2, l1.p0, l1.p3, t, 0f, 0f, -1f, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
		LimbIk( r, l0.e1, l0.e2, l0.p0, l0.p3, side * -Kv119 + t, 0f, 0f, 1f, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
		int uw = MaskJoints( MaskUw );
		for ( int j = 0; j < Joints; j++ ) if ( ((uw >> j) & 1) != 0 ) { EffReset( r, j ); SetDesired( r, j, new Vector3( 0f, 0f, 0f ) ); }
		var cu = c.up;
		var side2 = VNorm( Shz( c.m.a, cu ) );
		var front = VNorm( Shz( -c.m.c, cu ) );
		var l2 = LimbOf4( 2 ); var l3 = LimbOf4( Ki0 );
		var mid = (JointPos( r, l2.e1 ) + JointPos( r, l3.e1 )) * 0.5f;
		var at = (mid - Shz( mid, cu )) + Shz( c.com, cu );
		var ahead = front * p.foward_offset_of_leg_ik + (VNorm( c.vel ) * p.leg_l + at);
		var t2 = side2 * -p.side_d + (VNorm( ahead - at ) * p.leg_l + at);
		LimbIk( r, l2.e1, l2.e2, l2.p0, l2.p3, t2, 0f, 0f, 1f, -1f, pv, false, 0f, 0f );
		LimbIk( r, l3.e1, l3.e2, l3.p0, l3.p3, side2 * (p.side_d * 2f) + t2, 0f, 0f, -1f, -1f, pv, false, 0f, 0f );
		float x = MathF.Abs( s.fwd ) * -Kv78;
		SetDesiredK( r, l3.e3, 0, x );
		SetDesiredK( r, l2.e3, 0, x );
	}

	/// <summary>HighFall::balance: landed on the feet: a bodyBalance with the high-fall settings, the knees tapering in.</summary>
	void HfBalance( int r, NmCtx c, HfParams p, ref HfState s, ref HfOut o, bool fallen, bool balancing, float dt )
	{
		if ( (s.f & Ki257) == 0 ) return;
		bool dbm = BalanceOn( r ) && DbmOn( r );
		if ( !balancing )
		{
			o.taper_off = true;
			if ( dbm ) { var dp = LoadParams( r ); dp.taper = false; StoreParams( r, dp ); }
			bool turn = (CharRandomBits( r ) & 1u) != 0u;
			var b = BbDefaults();
			b.body_stiffness = p.body_stiffness * Kv517; b.elbow = Kv136; b.shoulder = Kv28; b.damping = Kv74; b.max_steps = Ki203;
			b.head_look_pos = new Vector3( 0f, -Kv84, 0f );   // Delirium's (0, 0, -kv84)
			b.head_look_instance_index = 0; b.head_look_always_timeout = Kv31; b.head_look_at_vel_prob = Kv28;
			b.somersault_angle = 1f; b.somersault_angle_threshold = Kv17; b.side_somersault_angle = 1f; b.side_somersault_angle_threshold = Kv17;
			b.ang_vel_multiplier = new Vector3( Kv33, Kv28, Kv33 ); b.ang_vel_threshold = new Vector3( Kv136, Kv5, Kv136 );
			b.arms_out_on_push_multiplier = 1f; b.arms_out_on_push_timeout = 1f; b.returning_to_balance_arms_out = Kv78; b.arms_out_straighten_elbows = 0f;
			b.arms_out_min_lean2 = -Kv31; b.body_turn_timeout = 1f; b.turn_off_prob = Kv68; b.turn2_target_prob = Kv68; b.turn2_vel_prob = Kv74;
			b.turn_away_prob = 0f; b.turn_left_prob = Kv78; b.turn_right_prob = Kv78; b.elbow_angle_on_contact = Kv74; b.bend_elbows_time = 0f;
			b.bend_elbows_gait = Kv74; b.use_head_look = true; b.arms_out_on_push = true; b.use_body_turn = turn;
			o.has_balance = true; o.balance = b;
			s.timer = 0f;
		}
		s.timer += dt;
		if ( !fallen || o.has_balance )
		{
			o.taper_off = true;
			float acc = Clamp( s.timer - 0.5f, -0.5f, 0f );
			float ls = Clamp( p.leg_strength, 1f, Kv21 ) * Kv518, t = s.timer + 1f;
			float knee = Clamp( ls * (t * t - 0.5f), 0.5f, 1f );
			if ( dbm )
			{
				var dp = LoadParams( r ); dp.taper = false; StoreParams( r, dp );
				var m = LoadMisc( r ); m.acc = acc; m.knee_scale = knee; StoreMisc( r, m );
			}
			else { o.has_dbm_set = true; o.dbm_acc = acc; o.dbm_knee = knee; }
		}
		if ( (s.s & Ki54) == 0 && c.vel.Length < Kv9 )
		{
			s.s |= Ki54;
			GbSend( r, fallen && !o.has_balance ? FbHighFallFailure : FbHighFallSuccess );
		}
	}

	/// <summary>HighFall::roll: the forward roll (tucked, rollDownStairs as a helper).</summary>
	void HfRoll( int r, NmCtx c, HfParams p, ref HfState s, float dt )
	{
		if ( (s.f & Ki188) == 0 ) { RdsDeactivate( r ); return; }
		s.timer += dt;
		for ( int q = 0; q < 4; q++ ) SetDesiredK( r, SpineJ( 3 - q ), 0, 1f );
		for ( int q = 0; q < 2; q++ )
		{
			int i = 1 - q;
			float elbow = i == 1 ? Kv179 : Kv491;
			var l = LimbOf4( i );
			SetDesired( r, l.e0, new Vector3( 0f, 0f, 0f ) );
			SetDesired( r, l.e1, new Vector3( 2f, -2f, -Kv20 ) );
			SetDesiredK( r, l.e2, 0, elbow );
		}
		var l2 = LimbOf4( 2 ); var l3 = LimbOf4( Ki0 );
		SetDesiredK( r, l2.e1, 0, Kv141 );
		SetDesiredK( r, l3.e1, 0, Kv500 );
		SetDesiredK( r, l2.e2, 0, -2f );
		SetDesiredK( r, l3.e2, 0, -2f );
		SetDesired( r, Neck0, new Vector3( Kv5, 0f, 0f ) );
		SetDesired( r, Neck1, new Vector3( Kv5, 0f, 0f ) );
		float st = Clamp( p.body_stiffness - s.timer * Kv21, Kv65, Kv21 );
		s.speed = (s.speed * Kv137 + c.vel.Length) * Kv78;
		SetStiffnessMask( r, st, p.bodydamping, MaskFb, -1f );
		float x = Vector3.Dot( c.up, c.m.b );
		SetDesiredK( r, l2.e2, 0, x - Kv13 );
		SetDesiredK( r, l3.e2, 0, x - Kv519 );
		if ( p.zero_pose_roll ) CtxRelax( r, 1f, MaskFb );
		if ( !RdsActive( r ) && (s.f & Ki54) == 0 )
		{
			var rd = LoadRds( r ); rd.forcemag = 1f; rd.spin_when_in_air = false; rd.helper_only = true; StoreRds( r, rd );
			RdsActivate( r, c );
		}
		if ( s.timer > Kv491 && (s.s & Ki54) == 0 )
		{
			s.s |= Ki54;
			GbSend( r, FbHighFallFailure );
		}
	}

	/// <summary>HighFall::catch: crashing: catchFall (started by the Agent) and the neck held.</summary>
	void HfCatch( int r, NmCtx c, HfParams p, ref HfState s, ref HfOut o, bool catching )
	{
		if ( (s.f & Ki7) == 0 ) return;
		if ( !catching )
		{
			float k = p.body_stiffness;
			var cf = CfDefaults();
			cf.legs_stiffness = k * Kv119; cf.torso_stiffness = k * Kv124; cf.arms_stiffness = k * Kv520;
			cf.forward_max_arm_offset = Kv140; cf.backwards_min_arm_offset = -Kv17; cf.z_axis_spin_reduction = 0f; cf.use_head_look = true;
			o.has_catch_fall = true; o.catch_fall = cf;
			o.neck_after = true;
		}
		else HfCatchNeck( r, c );
		if ( (s.s & Ki54) == 0 ) GbSend( r, FbHighFallFailure );
		s.s |= Ki54;
	}

	/// <summary>nmhf::catch_neck: the neck holds the head level against the body's tilt.</summary>
	void HfCatchNeck( int r, NmCtx c )
	{
		var n = PartOf( r, JointChild( Neck0 ) ).m; var up = c.up;
		SetDesiredK( r, Neck0, 0, -(Vector3.Dot( n.c, up ) * 2f) ); SetDesiredK( r, Neck0, 1, -(Vector3.Dot( n.a, up ) * 2f) );
		SetDesiredK( r, Neck1, 0, -(Vector3.Dot( n.c, up ) * 2f) ); SetDesiredK( r, Neck1, 1, -(Vector3.Dot( n.a, up ) * 2f) );
	}
}
