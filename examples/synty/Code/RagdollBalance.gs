// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmdbm.rs: the dynamic balancer Dbm: foot_placement, decide,
// reach, hip_leans, hip_room, pelvis_control, yaw, leg_ik, lead, predict_knee, balance_solve, phase3, apply, stiffen,
// activate, holding, probe, tilt, lean), a reconstruction of GTA IV's Euphoria, ported to the GPU.

/// <summary>nmdbm::Params.</summary>
public struct DbmParams
{
	public float size, dt, pelvis_height, hip_dist, leg_length, foot_width, p148, p152, step_offset, abort, lead, p168, p172;
	public float lean_bias, step_height, leg_stiffness, step_clamp;
	public bool taper, low_abort, contact0, contact1;
	public Vector3 up, gup, target0, target1, normal0, normal1, gvel0, gvel1;
}

/// <summary>nmdbm::Feet.</summary>
public struct DbmFeet
{
	public Vector3 pos0, pos1, centre, start, prev_target, prev_sole;
	public float height0, height1, dist0, dist1;
	public int countdown, stepping, flags;
}

/// <summary>nmdbm::Pelvis.</summary>
public struct DbmPelvis
{
	public Vector3 off, vel, centre;
	public float acc, p52, p56, p68, yaw0, yaw1, out0, out1;
	public bool planted0, planted1, fixed_vel;
}

/// <summary>nmdbm::Dbm's own fields (besides p, f, pv) and its Lean.</summary>
public struct DbmMisc
{
	public float acc, leg_offset, knee_scale, ratio, event_value, lean_amount;
	public bool held, success, down, as_force, has_event, lean_as_force;
	public int lean_mode;   // 0 none, 1 dir, 2 pos, 3 object
	public Vector3 lean_vec, push, last_b, last_angvel, lean_target;
}

/// <summary>nmdbm::Config (built per think by nm::dbm_config).</summary>
public struct DbmConfig
{
	public float step_height, leg_stiffness, abort, step_clamp, lean_bias, hip_yaw0, hip_yaw1, legs0, legs1, size;
	public int max_steps;
	public bool taper;
}

/// <summary>nmdbm::LegIk.</summary>
public struct LegIkArgs
{
	public Vector3 target;
	public float lead, yaw, side, bend, w, reach, lift;
	public bool swing, free;
}

public sealed partial class RagdollBrain
{
	const int DbmSlots = 40;
	/// <summary>The balancer's state per ragdoll (DbmParams, DbmFeet, DbmPelvis, DbmMisc packed in Vector4 slots).</summary>
	[Buffer( MaxRagdolls * DbmSlots )] public Vector4[] DbmState;

	// ---- the packing -------------------------------------------------------------------------------------------------
	Vector4 DS( int r, int k ) => DbmState[r * DbmSlots + k];
	void SetDS( int r, int k, Vector4 v ) { DbmState[r * DbmSlots + k] = v; }
	static float B( bool b ) => b ? 1f : 0f;
	static bool On( float f ) => f > 0.5f;

	DbmParams LoadParams( int r )
	{
		DbmParams p;
		var a = DS( r, 0 ); p.size = a.x; p.dt = a.y; p.pelvis_height = a.z; p.hip_dist = a.w;
		a = DS( r, 1 ); p.leg_length = a.x; p.foot_width = a.y; p.p148 = a.z; p.p152 = a.w;
		a = DS( r, 2 ); p.step_offset = a.x; p.abort = a.y; p.lead = a.z; p.p168 = a.w;
		a = DS( r, 3 ); p.p172 = a.x; p.lean_bias = a.y; p.step_height = a.z; p.leg_stiffness = a.w;
		a = DS( r, 4 ); p.step_clamp = a.x; p.taper = On( a.y ); p.low_abort = On( a.z ); int cb = (int)a.w; p.contact0 = (cb & 1) != 0; p.contact1 = (cb & 2) != 0;
		p.up = DS( r, 5 ).xyz; p.gup = DS( r, 6 ).xyz; p.target0 = DS( r, 7 ).xyz; p.target1 = DS( r, 8 ).xyz;
		p.normal0 = DS( r, 9 ).xyz; p.normal1 = DS( r, 10 ).xyz; p.gvel0 = DS( r, 11 ).xyz; p.gvel1 = DS( r, 12 ).xyz;
		return p;
	}
	void StoreParams( int r, DbmParams p )
	{
		SetDS( r, 0, new Vector4( p.size, p.dt, p.pelvis_height, p.hip_dist ) );
		SetDS( r, 1, new Vector4( p.leg_length, p.foot_width, p.p148, p.p152 ) );
		SetDS( r, 2, new Vector4( p.step_offset, p.abort, p.lead, p.p168 ) );
		SetDS( r, 3, new Vector4( p.p172, p.lean_bias, p.step_height, p.leg_stiffness ) );
		SetDS( r, 4, new Vector4( p.step_clamp, B( p.taper ), B( p.low_abort ), (float)((p.contact0 ? 1 : 0) | (p.contact1 ? 2 : 0)) ) );
		SetDS( r, 5, new Vector4( p.up, 0f ) ); SetDS( r, 6, new Vector4( p.gup, 0f ) );
		SetDS( r, 7, new Vector4( p.target0, 0f ) ); SetDS( r, 8, new Vector4( p.target1, 0f ) );
		SetDS( r, 9, new Vector4( p.normal0, 0f ) ); SetDS( r, 10, new Vector4( p.normal1, 0f ) );
		SetDS( r, 11, new Vector4( p.gvel0, 0f ) ); SetDS( r, 12, new Vector4( p.gvel1, 0f ) );
	}
	DbmFeet LoadFeet( int r )
	{
		DbmFeet f;
		var a = DS( r, 13 ); f.pos0 = a.xyz; f.height0 = a.w;
		a = DS( r, 14 ); f.pos1 = a.xyz; f.height1 = a.w;
		a = DS( r, 15 ); f.centre = a.xyz; f.dist0 = a.w;
		a = DS( r, 16 ); f.start = a.xyz; f.dist1 = a.w;
		f.prev_target = DS( r, 17 ).xyz; f.prev_sole = DS( r, 18 ).xyz;
		a = DS( r, 19 ); f.countdown = (int)MathF.Round( a.x ); f.stepping = (int)MathF.Round( a.y ); f.flags = (int)MathF.Round( a.z );
		return f;
	}
	void StoreFeet( int r, DbmFeet f )
	{
		SetDS( r, 13, new Vector4( f.pos0, f.height0 ) ); SetDS( r, 14, new Vector4( f.pos1, f.height1 ) );
		SetDS( r, 15, new Vector4( f.centre, f.dist0 ) ); SetDS( r, 16, new Vector4( f.start, f.dist1 ) );
		SetDS( r, 17, new Vector4( f.prev_target, 0f ) ); SetDS( r, 18, new Vector4( f.prev_sole, 0f ) );
		SetDS( r, 19, new Vector4( (float)f.countdown, (float)f.stepping, (float)f.flags, 0f ) );
	}
	DbmPelvis LoadPelvis( int r )
	{
		DbmPelvis pv;
		pv.off = DS( r, 20 ).xyz; pv.vel = DS( r, 21 ).xyz; pv.centre = DS( r, 22 ).xyz;
		var a = DS( r, 23 ); pv.acc = a.x; pv.p52 = a.y; pv.p56 = a.z; pv.p68 = a.w;
		a = DS( r, 24 ); pv.yaw0 = a.x; pv.yaw1 = a.y; pv.out0 = a.z; pv.out1 = a.w;
		a = DS( r, 25 ); pv.planted0 = On( a.x ); pv.planted1 = On( a.y ); pv.fixed_vel = On( a.z );
		return pv;
	}
	void StorePelvis( int r, DbmPelvis pv )
	{
		SetDS( r, 20, new Vector4( pv.off, 0f ) ); SetDS( r, 21, new Vector4( pv.vel, 0f ) ); SetDS( r, 22, new Vector4( pv.centre, 0f ) );
		SetDS( r, 23, new Vector4( pv.acc, pv.p52, pv.p56, pv.p68 ) );
		SetDS( r, 24, new Vector4( pv.yaw0, pv.yaw1, pv.out0, pv.out1 ) );
		SetDS( r, 25, new Vector4( B( pv.planted0 ), B( pv.planted1 ), B( pv.fixed_vel ), 0f ) );
	}
	DbmMisc LoadMisc( int r )
	{
		DbmMisc d;
		var a = DS( r, 26 ); d.acc = a.x; d.leg_offset = a.y; d.knee_scale = a.z; d.ratio = a.w;
		a = DS( r, 27 ); d.held = On( a.x ); d.success = On( a.y ); d.down = On( a.z ); d.as_force = On( a.w );
		a = DS( r, 28 ); d.has_event = On( a.x ); d.event_value = a.y; d.lean_mode = (int)MathF.Round( a.z ); d.lean_amount = a.w;
		a = DS( r, 29 ); d.lean_target = a.xyz; d.lean_as_force = On( a.w );
		d.lean_vec = DS( r, 30 ).xyz; d.push = DS( r, 31 ).xyz; d.last_b = DS( r, 32 ).xyz; d.last_angvel = DS( r, 33 ).xyz;
		return d;
	}
	void StoreMisc( int r, DbmMisc d )
	{
		SetDS( r, 26, new Vector4( d.acc, d.leg_offset, d.knee_scale, d.ratio ) );
		SetDS( r, 27, new Vector4( B( d.held ), B( d.success ), B( d.down ), B( d.as_force ) ) );
		SetDS( r, 28, new Vector4( B( d.has_event ), d.event_value, (float)d.lean_mode, d.lean_amount ) );
		SetDS( r, 29, new Vector4( d.lean_target, B( d.lean_as_force ) ) );
		SetDS( r, 30, new Vector4( d.lean_vec, 0f ) ); SetDS( r, 31, new Vector4( d.push, 0f ) );
		SetDS( r, 32, new Vector4( d.last_b, 0f ) ); SetDS( r, 33, new Vector4( d.last_angvel, 0f ) );
	}
	static Vector3 FPos( DbmFeet f, int i ) => i == 0 ? f.pos0 : f.pos1;
	static void SetFPos( ref DbmFeet f, int i, Vector3 v ) { if ( i == 0 ) f.pos0 = v; else f.pos1 = v; }
	static Vector3 PTarget( DbmParams p, int i ) => i == 0 ? p.target0 : p.target1;
	static Vector3 PNormal( DbmParams p, int i ) => i == 0 ? p.normal0 : p.normal1;
	static float PvYaw( DbmPelvis pv, int i ) => i == 0 ? pv.yaw0 : pv.yaw1;

	// ---- nmdbm free functions ----------------------------------------------------------------------------------------
	static void Separate( ref Vector3 a, ref Vector3 b, float min )
	{
		var d = b - a;
		float n = d.Length;
		if ( n >= min ) return;
		var dir = VNorm( d );
		a = dir * ((n - min) * 0.5f) + a;
		b = dir * ((min - n) * 0.5f) + b;
	}
	static float Support( Vector3 pc, BodyPart l, BodyPart r, float w, float len, Vector3 up ) { Vector3 pt; return SupportAt( pc, l.m, r.m, w, len, up, out pt ); }

	/// <summary>nmdbm::reach: a foot target pulled inside the hip's reach ellipse around the pelvis.</summary>
	static Vector3 Reach( Vector3 t, Vector3 up, M34 pelvis, float f1, float f2 )
	{
		float uc = Vector3.Dot( up, pelvis.c );
		var fwd = VNorm( Shz( pelvis.c, up ) );
		var side = Vector3.Cross( fwd, up );
		var centre = side * (Vector3.Dot( up, pelvis.b ) * Kv116) + fwd * (uc * Kv116) + pelvis.d;
		centre = up * (Vector3.Dot( t, up ) - Vector3.Dot( centre, up )) + centre;
		var rel = t - centre;
		float x = Vector3.Dot( rel, fwd ) * (1f / (f1 * Kv12)), y = Vector3.Dot( rel, side ) * (1f / (f2 * Kv33));
		float rr = MathF.Sqrt( y * y + x * x );
		float s = MathF.Min( 1f / (rr + Kv50), 1f );
		float x2 = Vector3.Dot( rel, fwd ), y2 = Vector3.Dot( rel, side );
		return side * (s * y2) + fwd * (s * x2) + centre;
	}

	/// <summary>nmdbm::hip_leans: the hip leans that point the leg at t.</summary>
	static Vector2 HipLeans( Eff3 hip, Vector3 t, float mid1, float mid2, float side )
	{
		var d = t - hip.m.d;
		var v = VNorm( new Vector3( Vector3.Dot( hip.m.a, d ), Vector3.Dot( hip.m.b, d ), Vector3.Dot( hip.m.c, d ) ) );
		float th = SafeAcos( v.z );
		float k = 1f / (MathF.Sqrt( v.y * v.y + v.x * v.x ) + Kv50);
		return new Vector2( v.x * k * th + mid1, v.y * k * th * side + mid2 );
	}

	/// <summary>nmdbm::hip_room: how far the hip can still swing toward (l1, l2) from (l3, l4) inside its limit ellipse.</summary>
	static float HipRoom( Eff3 hip, float l1, float l2, float l3, float l4 )
	{
		float a1 = hip.actual.x, a2 = hip.actual.y;
		float s1 = hip.half_lean1 * Kv12, s2 = hip.half_lean2 * Kv12;
		float m1 = hip.mid_lean1, m2 = hip.mid_lean2;
		float i1 = 1f / s1, i2 = 1f / s2;
		float c1 = ((a1 + l3) * 0.5f - m1) * i1, c2 = ((a2 + l4) * 0.5f - m2) * i2;
		float d1 = (l1 - m1) * i1 - (l3 - m1) * i1;
		float d2 = (l2 - m2) * i2 - (l4 - m2) * i2;
		float num = d2 * c2 + d1 * c1;
		float den = num - ((d2 + c2) * d2 + (d1 + c1) * d1);
		float t = MathF.Abs( den ) > Kv134 ? 0f : num / den;
		float p1 = t * d1 + c1, p2 = t * d2 + c2;
		float k = 1f / (MathF.Sqrt( d2 * d2 + d1 * d1 ) + Kv50);
		float u1 = k * d1, u2 = k * d2;
		float off = MathF.Abs( p1 * u2 - p2 * u1 );
		float e1, e2;
		if ( off >= 1f ) { e1 = a1; e2 = a2; }
		else
		{
			float h = MathF.Sqrt( -off * off + 1f );
			e1 = (h * u1 + p1) * s1 + m1; e2 = (h * u2 + p2) * s2 + m2;
		}
		float g1 = l1 - l3, g2 = l2 - l4;
		float k2 = 1f / (MathF.Sqrt( g2 * g2 + g1 * g1 ) + Kv50);
		return (k2 * g2) * (e2 - a2) + k2 * g1 * (e1 - a1);
	}

	/// <summary>nmdbm::decide: whether to start a step and with which foot (the step countdown counts them).</summary>
	static void Decide( Snap s, ref DbmFeet f )
	{
		bool free = (f.flags & Ki1) == 0;
		bool a = f.dist0 > f.dist1 && free;
		bool b = f.dist1 > f.dist0 && free;
		if ( f.stepping != 0 ) return;
		bool lc = (s.flags & Ki257) != 0, rc = (s.flags & Ki7) != 0;
		bool left = rc ? (a || !lc) : (!lc && b);
		bool right = lc ? (b || !rc) : (!rc && a);
		if ( left || right )
		{
			if ( f.countdown >= 0 ) f.countdown -= 1;
			if ( f.countdown <= 0 ) { left = false; right = false; }
		}
		bool alone, far;
		if ( left ) { f.stepping = 1; alone = rc && !lc; far = f.dist0 < f.dist1; }
		else if ( right ) { f.stepping = 2; alone = lc && !rc; far = f.dist1 < f.dist0; }
		else return;
		f.flags = (f.flags & ~Ki107) | ((alone ? 1 : 0) << Ki1) | ((far ? 1 : 0) << Ki0);
		f.start = FPos( f, f.stepping - 1 );
	}

	/// <summary>nmdbm::foot_placement: where the feet go: step targets beside the predicted centre of mass, the swing
	/// foot's path, landing.</summary>
	static void FootPlacement( DbmParams p, Snap s, ref DbmFeet f )
	{
		var up = p.up;
		f.height0 = Vector3.Dot( p.target0, up ); f.height1 = Vector3.Dot( p.target1, up );
		f.pos0 = Sat( s.leg0.foot.m.d, up, f.height0 );
		f.pos1 = Sat( s.leg1.foot.m.d, up, f.height1 );
		if ( (s.flags & Ki257) == 0 || (s.flags & Ki7) == 0 ) { var l = f.pos0; var rr = f.pos1; Separate( ref l, ref rr, p.foot_width ); f.pos0 = l; f.pos1 = rr; }
		f.centre = (f.pos0 + f.pos1) * 0.5f;
		f.dist0 = 0f; f.dist1 = 0f;
		var pc = Sat( s.hvel * p.lead + s.com, up, Vector3.Dot( f.centre, up ) );
		bool inside = Support( pc, s.leg0.foot, s.leg1.foot, Kv68 * p.size, Kv9 * p.size, up ) > p.p172;
		f.flags = (f.flags & ~Ki1) | ((inside ? 1 : 0) << 2);
		var lpos = s.leg0.foot.m.d; var rpos = s.leg1.foot.m.d;
		if ( (f.flags & Ki1) != 0 && Shz( rpos - lpos, up ).Length > p.foot_width + Kv60 * p.size ) f.flags &= ~Ki1;
		var a = s.m.a; var c = s.m.c; float so = p.step_offset;
		var dirB = VNorm( Shz( pc - rpos, up ) );
		var targetA = (c * Vector3.Dot( c, dirB ) * Vector3.Dot( a, dirB )) * -so + pc - a * so;
		var dirA = VNorm( Shz( pc - lpos, up ) );
		var targetB = a * so + (c * Vector3.Dot( c, dirA ) * Vector3.Dot( a, dirA )) * so + pc;
		f.dist0 = Shz( targetA - lpos, up ).Length; f.dist1 = Shz( targetB - rpos, up ).Length;
		Decide( s, ref f );
		if ( f.stepping == 0 )
		{
			f.flags = (f.flags & Ki258) | (s.flags & Ki257) | ((s.flags & Ki7) << 1);
			return;
		}
		bool two = f.stepping == 2;
		int i = two ? 1 : 0;
		float side = two ? -1f : 1f;
		var t = two ? targetB : targetA;
		bool contact = two ? (s.flags & Ki7) != 0 : (s.flags & Ki257) != 0;
		var leg = SnapLeg( s, i );
		var stance = FPos( f, 1 - i );
		if ( two ? f.dist0 > f.dist1 : f.dist0 < f.dist1 ) f.flags |= Ki23;
		if ( !contact ) f.flags |= Ki54;
		f.centre = s.hvel * Kv9 + s.com;
		t = Reach( t, up, s.pelvis.m, p.step_clamp * leg.hip.half_lean1, p.step_clamp * leg.hip.half_lean2 );
		var fp = leg.foot.m.d;
		var dirT = VNorm( Shz( t - f.start, up ) );
		float ahead = Vector3.Dot( t, dirT ) - Vector3.Dot( fp, dirT );
		float closing = Vector3.Dot( s.vel, dirT ) - Vector3.Dot( leg.foot.v, dirT );
		float leftFrac = Shz( t - fp, up ).Length / (Shz( f.start - fp, up ).Length + Kv50);
		var sole = fp - leg.foot.m.c * Kv60 * 0.5f;
		bool passed = Shz( sole - f.prev_target, up ).Length > Shz( f.prev_sole - t, up ).Length;
		float speed = (Shz( f.prev_sole - f.prev_target, up ).Length - Shz( sole - t, up ).Length) / p.dt;
		f.prev_target = t;
		f.prev_sole = sole;
		var t1 = up * (Vector3.Dot( FPos( f, i ), up ) - Vector3.Dot( t, up )) + t;
		var r8 = HipLeans( leg.hip, t1, leg.hip.mid_lean1, leg.hip.mid_lean2, side );
		var r9 = HipLeans( leg.hip, f.start, leg.hip.mid_lean1, leg.hip.mid_lean2, side );
		float lift = Clamp( (MathF.Min( closing, 0f ) * (Kv78 * p.size) + ahead) * 0.5f, -p.step_height, p.step_height );
		var n = PNormal( p, i );
		var foot = leg.foot;
		var c2 = Vector3.Cross( foot.w, foot.m.c ) * Kv112 + foot.m.c;
		float tilt = Kv12 / (Vector3.Dot( n, up ) + 0.5f);
		float toe = Vector3.Dot( n, c2 );
		float room = HipRoom( leg.hip, r8.x, r8.y, r9.x, r9.y );
		float h = MathF.Min( MathF.Min( MathF.Abs( toe ), 1f ) * (Kv78 * p.size) + lift, room );
		var g = PTarget( p, i );
		if ( (f.flags & Ki54) == 0 )
		{
			h += Kv112 * p.size;
			g = p.gup * MathF.Max( Vector3.Dot( p.gup, f.start - g ), 0f ) + g;
		}
		float hh = Vector3.Dot( g, up ) + tilt * h;
		if ( toe < 0f || passed ) speed = -1f;
		var t2 = Sat( t1, up, hh );
		var t3 = Reach( t2 + ClampLength( Shz( t2 - FPos( f, i ), up ), 0f, Kv78 ), up, s.pelvis.m, p.step_clamp * leg.hip.half_lean1, p.step_clamp * leg.hip.half_lean2 );
		SetFPos( ref f, i, t3 );
		var mid = (t3 + stance) * 0.5f;
		f.centre = up * (Vector3.Dot( mid, up ) - Vector3.Dot( f.centre, up )) + f.centre;
		f.flags = (f.flags & Ki258) | (two ? Ki257 : Ki188);
		bool other = two ? (s.flags & Ki257) != 0 : (s.flags & Ki7) != 0;
		bool landed = contact && speed < 0f && (leftFrac < 0.5f || ((f.flags & Ki23) != 0 && (f.flags & Ki54) != 0));
		if ( landed || (contact && !other) )
		{
			f.flags |= two ? Ki188 : Ki257;
			f.stepping = 0;
			Decide( s, ref f );
		}
	}

	/// <summary>nmdbm::yaw: the pelvis yaw toward (or away from) the velocity.</summary>
	static float Yaw( float k, M34 pelvis, Vector3 w, bool toward, bool predict, Vector3 angvel )
	{
		var w1 = predict ? QRot( RotvecQuat( angvel * -Kv60 ), w ) : w;
		float a = MathF.Atan2( -Vector3.Dot( pelvis.c, w1 ), -Vector3.Dot( pelvis.b, w1 ) * k );
		const float Half = 1.57079633f;
		if ( toward ) a = a >= 0f ? a - Half : a + Half;
		else
		{
			a = a - Half;
			if ( a < -3.14159265f ) a += 6.28318531f;
			if ( !(a >= -Kv259 && a <= Kv259) ) a = 0f;
		}
		if ( predict ) a = MathF.Min( w.Length, 1f ) * a * Kv260;
		return a;
	}

	/// <summary>nmdbm::pelvis_control: the pelvis PID: out0 lateral (hip heights, spine lean), out1 fore-aft (ankles);
	/// the hip yaws.</summary>
	static void PelvisControl( DbmParams p, Snap s, ref DbmPelvis pv )
	{
		var up = p.up;
		bool pl = pv.planted0, pr = pv.planted1, both = pl && pr;
		pv.off = Shz( s.pelvis.m.d - s.com, up );
		var w = pv.fixed_vel ? pv.vel : s.hvel;
		bool toward = !pv.fixed_vel;
		var m = s.pelvis.m;
		float wk = MathF.Min( w.Length * 2f, 1f );
		if ( pl && !pr )
		{
			float y = Yaw( 1f, m, w, toward, false, s.angvel );
			pv.yaw0 = (Clamp( y, -Kv119, Kv119 ) - pv.yaw0) * wk * Kv60 + pv.yaw0;
			pv.yaw1 = pv.yaw0 * 0.5f;
		}
		else if ( pr && !pl )
		{
			float y = Yaw( -1f, m, w, toward, false, s.angvel );
			pv.yaw1 = (Clamp( y, -Kv119, Kv119 ) - pv.yaw1) * wk * Kv60 + pv.yaw1;
			pv.yaw0 = pv.yaw1 * 0.5f;
		}
		else if ( pv.fixed_vel )
		{
			pv.yaw0 = Clamp( Yaw( 1f, m, w, toward, true, s.angvel ) + (pv.yaw0 - pv.yaw1) * 0.5f, -Kv119, Kv119 );
			pv.yaw1 = -pv.yaw0;
		}
		else
		{
			float step = p.dt * 0.5f;
			float goal0 = p.p152 - p.p148, goal1 = -p.p152 - p.p148;
			pv.yaw0 = pv.yaw0 > goal0 ? MathF.Max( pv.yaw0 - step, goal0 ) : MathF.Min( pv.yaw0 + step, goal0 );
			pv.yaw1 = pv.yaw1 > goal1 ? MathF.Max( pv.yaw1 - step, goal1 ) : MathF.Min( pv.yaw1 + step, goal1 );
		}
		var hz = Shz( s.m.c, up );
		var hx = Shz( -s.m.a, up );
		var d = s.com - pv.centre;
		float a = Clamp( -Vector3.Dot( d, hz ), -Kv232, Kv9 );
		float b = -Vector3.Dot( d, hx );
		float c = -Vector3.Dot( s.hvel, hz );
		float e = -Vector3.Dot( s.hvel, hx );
		float f4 = p.lead * Kv261;
		if ( both )
		{
			pv.p52 = Clamp( p.dt * a + pv.p52, p.lean_bias - Kv78, p.lean_bias + Kv78 );
			pv.p56 = Clamp( p.dt * b + pv.p56, -Kv78, Kv78 );
		}
		pv.out0 = (b * Kv262 + ((f4 * 0.5f) * e + pv.p56 * Kv263)) * Kv264;
		if ( both ) pv.out1 = (a * Kv261 + (c * f4 + pv.p52 * Kv265)) * -Kv266;
		else
		{
			pv.out1 = 0f;
			pv.acc -= Clamp( -Kv60 * c, 0f, 0.5f );
		}
		float g = -Vector3.Dot( p.normal1, s.leg1.foot.m.c ) + -Vector3.Dot( p.normal0, s.leg0.foot.m.c );
		if ( g > Kv68 ) pv.out1 = MathF.Min( (g - Kv68) * Kv5, 1f ) * -pv.out1 + pv.out1;
	}

	/// <summary>nmdbm::lead: a swing target led by the pelvis's turn and velocity.</summary>
	static Vector3 Lead( LegIkArgs c, Eff3 hip, BodyPart pelvis, Vector3 vel )
	{
		var r = c.target - hip.m.d;
		float k = hip.damping / (hip.strength + Kv78) * c.lead;
		var cr = Vector3.Cross( r, pelvis.w ) * k;
		var turned = r + cr;
		var outp = (VNorm( turned ) * (r.Length - turned.Length) + cr - (pelvis.v - vel) * k) + c.target;
		var n = VNorm( r );
		float along = Vector3.Dot( n, outp - hip.m.d );
		if ( along < Kv78 ) outp = n * (Kv78 - along) + outp;
		return outp;
	}

	/// <summary>nmdbm::leg_ik: hip and knee angles that put the foot at the target (with the hip's yaw), easing a
	/// swinging leg from its actual angles.</summary>
	static void LegIk( ref LegIkArgs c, M34 limb, ref Eff1 knee, ref Eff3 hip, BodyPart foot, BodyPart pelvis, Vector3 vel )
	{
		float f25 = 0f;
		var x = c.lead > 0f ? Lead( c, hip, pelvis, vel ) : c.target;
		if ( c.swing )
		{
			var d = x - foot.m.d;
			float m = MathF.Min( d.Length, hip.damping / hip.strength * c.reach ) + Kv72;
			float f0 = MathF.Max( 1f - Kv78 / m, 0f );
			float f12 = c.lift > f0 ? (c.lift + f0) * 0.5f : c.lift;
			x = (VNorm( d ) * m) * (1f - f12) + foot.m.d;
			f25 = 1f / (Kv267 - f12);
			c.lead *= 1f - f12;
		}
		var kv = MWorld( limb, MLocal( knee.child, foot.m.d - knee.child.d ) );
		float ld = limb.d.Length, lk = kv.Length;
		float off = SafeAsin( Vector3.Dot( limb.c, Vector3.Cross( kv, limb.d ) ) / (lk * ld) );
		var h = MLocal( hip.m, x - hip.m.d );
		float hl = h.Length;
		if ( hl > lk + ld ) h *= (lk + ld) / hl;
		float arg = (-hl * hl + lk * lk + ld * ld) / (lk * ld * 2f);
		float bend = (3.14159265f - SafeAcos( arg )) * c.bend + off;
		var v = QRot( RotvecQuat( limb.c * bend ), kv ) + limb.d;
		float ys = c.yaw * c.side;
		var vn = VNorm( v );
		var ang = MrpAngles( QMul( Arc( v, h ), RotvecQuat( vn * ys ) ) );   // [tw, l1, l2]
		float tw = ang.x, l1 = ang.y, l2 = ang.z;
		if ( MathF.Abs( tw ) > hip.half_twist )
		{
			float excess = tw - Clamp( tw, -hip.half_twist, hip.half_twist );
			var a2 = MrpAngles( QMul( Arc( v, h ), RotvecQuat( vn * (c.yaw * c.side - excess) ) ) );
			l1 = a2.y; l2 = a2.z;
		}
		float s1 = l1 * l1, s2 = l2 * l2;
		float e = s2 / (hip.half_lean2 * hip.half_lean2) + s1 / (hip.half_lean1 * hip.half_lean1);
		if ( e > 1f && !c.free ) bend += Clamp( (1f - 1f / MathF.Sqrt( e )) * MathF.Sqrt( s1 + s2 ) * c.bend, -0.5f, 0.5f );
		float w = c.w, u = 1f - c.w;
		knee.desired = knee.desired * u + w * bend;
		var want = new Vector3( hip.mid_lean1 + l1, c.side * l2 + hip.mid_lean2, c.side * tw + hip.mid_twist );
		hip.desired = want * w + hip.desired * u;
		if ( c.swing )
		{
			float u2 = 1f - f25;
			hip.desired = hip.actual * u2 + hip.desired * f25;
			knee.desired = knee.actual * u2 + knee.desired * f25;
		}
	}

	/// <summary>nmdbm::predict_knee: where the knee goes with the hip at its desired angles.</summary>
	static Vector3 PredictKnee( Eff3 hip, Eff1 knee, float side )
	{
		float len = (hip.m.d - knee.m.d).Length;
		var q = MrpRotation( (hip.desired.z - hip.mid_twist) * side, hip.desired.x - hip.mid_lean1, (hip.desired.y - hip.mid_lean2) * side );
		var v = QRot( q, new Vector3( 0f, 0f, len ) );
		return MPoint( hip.m, v );
	}

	/// <summary>nmdbm::balance_solve: the legs' and spine's desired angles: the pelvis over the feet, the planted feet
	/// reached through the desired pelvis, the ankles flat (or pitched by the PID), hip lean overflow redistributed.</summary>
	static void BalanceSolve( DbmParams p, DbmFeet f, DbmPelvis pv, ref Snap s )
	{
		var up = p.up;
		bool lp = (f.flags & Ki257) != 0, rp = (f.flags & Ki188) != 0;
		float r = p.pelvis_height;
		float e0 = MathF.Min( MathF.Pow( (Shz( f.pos0 - f.centre, up ).Length - p.hip_dist) * Kv80, 2f ), r * r * Kv57 );
		float e1 = MathF.Min( MathF.Pow( (Shz( f.pos1 - f.centre, up ).Length - p.hip_dist) * Kv80, 2f ), r * r * Kv57 );
		float drop0 = r - MathF.Sqrt( r * r - e0 ), drop1 = r - MathF.Sqrt( r * r - e1 );
		float low = MathF.Min( Vector3.Dot( f.pos0, up ) - drop0, Vector3.Dot( f.pos1, up ) - drop1 );
		var t0 = f.pos0; var t1 = f.pos1;
		if ( lp ) t0 = up * (pv.out0 * p.hip_dist) + t0;
		if ( rp ) t1 = up * -(pv.out0 * p.hip_dist) + t1;
		float lean = Clamp( pv.out0, -Kv60, Kv60 );
		s.spine.desired.y = lean;
		s.height = r * p.leg_length - (Vector3.Dot( f.centre, up ) - low) + (lp && rp ? 0f : Kv131);
		var target0 = t0; var target1 = t1;
		var normal0 = p.normal0; var normal1 = p.normal1;
		if ( lp || rp )
		{
			var side = VNorm( Vector3.Cross( s.pelvis.m.c, up ) );
			var fwd = Vector3.Cross( up, side );
			float cy = MathF.Cos( -pv.acc ), sy = MathF.Sin( -pv.acc ), cz = MathF.Cos( -pv.out0 ), sz = MathF.Sin( -pv.out0 );
			var q = RotvecQuat( s.pelvis.w * -Kv78 );
			// the desired pelvis frame: rows e in (up, side, fwd), turned by the pelvis's counter-spin
			var pd0 = QRot( q, up * (cz * cy) + side * (sz * cy) + fwd * -sy );
			var pd1 = QRot( q, up * -sz + side * cz );
			var pd2 = QRot( q, up * (cz * sy) + side * (sz * sy) + fwd * cy );
			M34 pdm; pdm.a = pd0; pdm.b = pd1; pdm.c = pd2; pdm.d = up * pv.p68 + f.centre + pv.off;
			var pel = s.pelvis.m;
			if ( lp )
			{
				var tr = Reach( t0, up, pdm, p.step_clamp * s.leg0.hip.half_lean1, p.step_clamp * s.leg0.hip.half_lean2 );
				target0 = MPoint( pel, MLocal( pdm, tr - pdm.d ) );
				normal0 = MWorld( pel, MLocal( pdm, p.normal0 ) );
			}
			if ( rp )
			{
				var tr = Reach( t1, up, pdm, p.step_clamp * s.leg1.hip.half_lean1, p.step_clamp * s.leg1.hip.half_lean2 );
				target1 = MPoint( pel, MLocal( pdm, tr - pdm.d ) );
				normal1 = MWorld( pel, MLocal( pdm, p.normal1 ) );
			}
		}
		var vel = s.vel;
		var pelvis = s.pelvis;
		var lfootV = s.leg0.foot.v;
		for ( int i = 0; i < 2; i++ )
		{
			bool planted = i == 0 ? lp : rp;
			var leg = SnapLeg( s, i );
			LegIkArgs c;
			c.target = i == 0 ? target0 : target1; c.lead = 0f; c.yaw = PvYaw( pv, i ); c.side = i == 0 ? 1f : -1f; c.bend = -1f;
			c.w = 1f; c.reach = 0f; c.lift = 0f; c.swing = !planted; c.free = false;
			if ( !planted )
			{
				var ahead = c.target - ((lfootV - (i == 0 ? p.gvel0 : p.gvel0)) * Kv68 + leg.foot.m.d);
				c.lead = p.p168; c.reach = Kv64;
				c.lift = Clamp( Vector3.Dot( up, ahead ) * (Kv84 / p.size) + Kv78, Kv9, Kv119 );
			}
			var knee = leg.knee; var hip = leg.hip;
			LegIk( ref c, leg.limb, ref knee, ref hip, leg.foot, pelvis, vel );
			leg.knee = knee; leg.hip = hip;
			SetSnapLeg( ref s, i, leg );
		}
		for ( int i = 0; i < 2; i++ )
		{
			bool planted = i == 0 ? lp : rp;
			float side = i == 0 ? 1f : -1f;
			var leg = SnapLeg( s, i );
			var n = i == 0 ? normal0 : normal1;
			float a;
			if ( !planted )
			{
				var sh = leg.shin;
				a = -Vector3.Dot( sh.w, sh.m.a ) * (leg.ankle.damping / leg.ankle.strength) + Vector3.Dot( sh.m.c, n );
				a = Vector3.Dot( PNormal( p, i ), VNorm( Vector3.Cross( leg.foot.m.a, up ) ) ) * Kv20 + a * Kv60;
				if ( Vector3.Dot( leg.foot.v, s.m.c ) < 0f ) a -= Kv60;
				a += SafeAcos( Clamp( p.leg_length, Kv72, Kv268 ) );
			}
			else
			{
				var k = PredictKnee( leg.hip, leg.knee, side );
				a = SafeAsin( Vector3.Dot( leg.knee.m.c, Vector3.Cross( VNorm( k - (i == 0 ? target0 : target1) ), n ) ) );
			}
			leg.ankle.desired.x = a;
			SetSnapLeg( ref s, i, leg );
		}
		float ol = HipOver( s.leg0.hip ), orr = HipOver( s.leg1.hip );
		var l0 = s.leg0; var l1 = s.leg1;
		if ( lp ) l0.ankle.desired.x = pv.out1 + l0.ankle.desired.x + lean;
		l0.ankle.desired.y = pv.yaw0 * 0.5f;
		if ( rp ) l1.ankle.desired.x += pv.out1 - lean;
		l1.ankle.desired.y = pv.yaw1 * 0.5f;
		float aa = MathF.Max( ol, -orr ), bb = MathF.Max( orr, -ol );
		if ( aa > 0f && bb <= 0f )
		{
			l1.hip.desired.y += aa;
			if ( lp ) l0.hip.desired.y -= aa;
			s.spine.desired.y -= aa;
		}
		if ( bb > 0f && aa <= 0f )
		{
			l0.hip.desired.y += bb;
			if ( rp ) l1.hip.desired.y -= bb;
			s.spine.desired.y -= bb;
		}
		s.leg0 = l0; s.leg1 = l1;
	}
	static float HipOver( Eff3 h )
	{
		float l1 = (h.desired.x - h.mid_lean1) / h.half_lean1, l2 = (h.desired.y - h.mid_lean2) / h.half_lean2;
		float e = MathF.Sqrt( l2 * l2 + l1 * l1 );
		return MathF.Max( e - 1f, 0f ) / (e + Kv50) * (h.desired.y - h.mid_lean2);
	}

	// ---- Dbm ---------------------------------------------------------------------------------------------------------
	static DbmConfig DbmConfigOf( float stepHeight, float legStiffness, float abort, float stepClamp, bool taper, int maxSteps, float leanBias, float hy0, float hy1, float l0, float l1, float size )
	{
		DbmConfig c;
		c.step_height = stepHeight; c.leg_stiffness = legStiffness; c.abort = abort; c.step_clamp = stepClamp; c.max_steps = maxSteps;
		c.taper = taper; c.lean_bias = leanBias; c.hip_yaw0 = hy0; c.hip_yaw1 = hy1; c.legs0 = l0; c.legs1 = l1; c.size = size;
		return c;
	}

	/// <summary>Dbm::new: the balancer's start from the body as it stands; returns whether it holds (Dbm.held).</summary>
	bool DbmNew( int r, DbmConfig c )
	{
		var up = WorldUp();
		var l = PartOf( r, JointChild( AnkleL ) ).m.d; var rt = PartOf( r, JointChild( AnkleR ) ).m.d;
		var pelvis = PPos( r, JointParent( HipL ) );
		var cu = CharUp( r );
		float hipDist = Vector3.Cross( Eff3Of( r, HipL ).m.d - pelvis, cu ).Length;
		float width = c.legs1, step = c.legs1;
		if ( c.size != 1f )
		{
			step = c.legs1 * hipDist / (Kv279 * c.size) / MathF.Min( c.size, 1f );
			width = step * MathF.Sqrt( MathF.Min( c.size, 1f ) );
		}
		DbmParams p;
		p.up = up; p.gup = up; p.dt = 1f / Kv103;
		p.pelvis_height = Vector3.Dot( up, BindCentre( 0 ) - (BindCentre( JointChild( AnkleL ) ) + BindCentre( JointChild( AnkleR ) )) * 0.5f );
		p.hip_dist = hipDist; p.leg_length = c.legs0; p.foot_width = width; p.p148 = c.hip_yaw0; p.p152 = c.hip_yaw1;
		p.step_offset = step * Kv24 + Kv130 * c.size; p.abort = c.abort; p.lead = Kv60 * c.size; p.p168 = 1f; p.p172 = 0f; p.lean_bias = c.lean_bias;
		p.step_height = c.step_height * c.size; p.leg_stiffness = c.leg_stiffness;
		p.step_clamp = c.step_clamp; p.taper = c.taper; p.low_abort = c.taper; p.size = c.size;
		p.target0 = new Vector3( 0f, 0f, 0f ); p.target1 = p.target0; p.normal0 = p.target0; p.normal1 = p.target0; p.gvel0 = p.target0; p.gvel1 = p.target0;
		p.contact0 = false; p.contact1 = false;
		DbmFeet f;
		f.pos0 = l; f.pos1 = rt; f.centre = (l + rt) * 0.5f; f.start = new Vector3( 0f, 0f, 0f ); f.prev_target = f.start; f.prev_sole = f.start;
		f.height0 = Vector3.Dot( up, l ); f.height1 = Vector3.Dot( up, rt );
		f.countdown = c.max_steps; f.dist0 = 0f; f.dist1 = 0f; f.stepping = 0; f.flags = Ki2;
		var fl = PartOf( r, JointChild( AnkleL ) ).m; var fr = PartOf( r, JointChild( AnkleR ) ).m;
		var pm = PartOf( r, JointParent( HipL ) ).m;
		float splay = SafeAsin( Vector3.Dot( cu, Vector3.Cross( fr.c, fl.c ) ) ) * Kv17;
		float turn = SafeAsin( Vector3.Dot( cu, Vector3.Cross( VNorm( fl.c + fr.c ), pm.c ) ) ) * 0.5f;
		DbmPelvis pv;
		pv.off = new Vector3( 0f, 0f, 0f ); pv.vel = pv.off; pv.centre = f.centre;
		pv.acc = 0f; pv.p52 = p.lean_bias; pv.p56 = 0f; pv.p68 = Kv26; pv.yaw0 = turn - splay; pv.yaw1 = -turn - splay;
		pv.out0 = 0f; pv.out1 = 0f; pv.planted0 = false; pv.planted1 = false; pv.fixed_vel = false;
		DbmMisc d;
		d.acc = 0f; d.leg_offset = 0f; d.knee_scale = 1f; d.ratio = 0f; d.event_value = 0f; d.lean_amount = 0f;
		d.held = false; d.success = false; d.as_force = false; d.has_event = false; d.lean_as_force = false; d.lean_mode = 0;
		d.lean_vec = pv.off; d.push = pv.off; d.last_b = up; d.last_angvel = pv.off; d.lean_target = pv.off;
		d.down = (Touch( r, JointChild( AnkleL ) ) & Ki7) != 0 || (Touch( r, JointChild( AnkleR ) ) & Ki7) != 0;
		var s = SnapOf( r, up );
		d.held = Holding( p, ref f, ref d, s, l, rt );
		StoreParams( r, p ); StoreFeet( r, f ); StorePelvis( r, pv ); StoreMisc( r, d );
		return d.held;
	}

	/// <summary>Dbm::holding: whether the body is still balanceable (the centre of mass within abort x height of the
	/// feet, not too low, steps left); sets success and the balance event.</summary>
	static bool Holding( DbmParams p, ref DbmFeet f, ref DbmMisc d, Snap s, Vector3 l, Vector3 r )
	{
		var up = p.up;
		float h = Vector3.Dot( up, s.com ) - MathF.Min( Vector3.Dot( up, l ), Vector3.Dot( up, r ) );
		float off = MathF.Min( MathF.Min( Shz( s.com - l, up ).Length, Shz( s.com - r, up ).Length ), Shz( s.com - (l + r) * 0.5f, up ).Length );
		if ( off > p.abort * h || (h < 0.5f * p.size && p.low_abort) || f.countdown == -1 ) return false;
		d.success = s.vel.Length < Kv17 && s.angvel.Length < Kv17;
		float x = off / (h * Kv142);
		d.ratio = x > d.ratio ? x : (x - d.ratio) * Kv17 + d.ratio;
		if ( d.ratio < 1f && h > Kv74 * p.size && f.countdown > 2 ) { d.has_event = true; d.event_value = d.ratio; }
		return true;
	}

	/// <summary>Dbm::probe: the ground under each foot (a segment down from the knee's height), its normal and speed.</summary>
	void Probe( int r, ref DbmParams p, DbmFeet f )
	{
		var up = p.up;
		var planet = PlanetSpace.ActiveBody();
		bool flat = PlanetSpace.FlatWorld();
		for ( int i = 0; i < 2; i++ )
		{
			var start = Sat( FPos( f, i ), up, Vector3.Dot( up, JointPos( r, Knee( i ) ) ) );
			var old = PTarget( p, i );
			float len = MathF.Max( p.size, 1f );
			// Dbm::probe's segment: one ray down on a flat world (the ray scene, its normal the slope); the island's
			// height field with three samples
			float ground; Vector3 normal = up; bool hit;
			if ( flat )
			{
				var rayHit = Scene.Trace( Isl.ToSbox( start ), Isl.DirToSbox( new Vector3( 0f, -1f, 0f ) ), len / Isl.Inch );
				hit = rayHit.Hit;
				ground = hit ? Isl.FromSbox( rayHit.Position ).y : start.y - len;
				if ( hit ) { normal = Isl.DirFromSbox( rayHit.Normal ).Normal; if ( normal.y < 0f ) normal = normal * -1f; }
			}
			else
			{
				ground = WalkableDeck.GroundOn( planet, new Vector2( start.x, start.z ), start.y );
				hit = start.y - ground <= len && start.y >= ground;
				if ( hit )
				{
					const float E = 0.05f;
					float gx = WalkableDeck.GroundOn( planet, new Vector2( start.x + E, start.z ), start.y );
					float gz = WalkableDeck.GroundOn( planet, new Vector2( start.x, start.z + E ), start.y );
					normal = VNorm( new Vector3( -(gx - ground) / E, 1f, -(gz - ground) / E ) );
				}
			}
			Vector3 target;
			if ( hit ) target = new Vector3( start.x, ground, start.z ) + up * (Kv131 * p.size);
			else target = start - up * (p.leg_length * p.pelvis_height);
			var gvel = (target - old) / p.dt;
			if ( i == 0 ) { p.contact0 = hit; p.target0 = target; p.normal0 = normal; p.gvel0 = gvel; }
			else { p.contact1 = hit; p.target1 = target; p.normal1 = normal; p.gvel1 = gvel; }
		}
	}

	/// <summary>Dbm::lean_vector: the lean (leanInDirection / leanToPosition / leanTowardsObject) as a vector.</summary>
	static Vector3 LeanVector( ref DbmMisc d, Vector3 com )
	{
		if ( d.lean_mode != 0 ) d.as_force = d.lean_as_force;
		if ( d.lean_mode == 0 ) return new Vector3( 0f, 0f, 0f );
		if ( d.lean_mode == 1 ) return d.lean_target * d.lean_amount;
		var to = d.lean_target - com;
		if ( Vector3.Dot( to, to ) > Kv78 ) return VNorm( to ) * d.lean_amount;
		d.lean_mode = 0;
		return to;
	}

	/// <summary>Dbm::tick: one think of the balancer. Returns false when balance is lost (the Snap is not applied).</summary>
	bool DbmTick( int r, DbmConfig c, float dt, out Snap snap )
	{
		var p = LoadParams( r ); var f = LoadFeet( r ); var pv = LoadPelvis( r ); var d = LoadMisc( r );
		p.dt = dt;
		p.step_clamp = c.step_clamp;
		p.abort = c.abort;
		p.step_height = c.step_height * c.size;
		// tilt: up is the world's, leaned when leaning (not as a force) once a foot is down
		var z = WorldUp();
		p.up = z; d.push = new Vector3( 0f, 0f, 0f );
		bool nowDown = (Touch( r, JointChild( AnkleL ) ) & Ki7) != 0 || (Touch( r, JointChild( AnkleR ) ) & Ki7) != 0;
		bool wasDown = d.down;
		d.down = nowDown;
		if ( wasDown )
		{
			var u = VNorm( z + Shz( d.lean_vec, z ) );
			if ( !d.as_force ) p.up = u;
		}
		var s = SnapOf( r, p.up );
		d.last_b = s.m.b; d.last_angvel = s.angvel;
		d.has_event = false; d.success = false;
		bool holds = Holding( p, ref f, ref d, s, PartOf( r, JointChild( AnkleL ) ).m.d, PartOf( r, JointChild( AnkleR ) ).m.d );
		snap = s;
		if ( !holds )
		{
			StoreParams( r, p ); StoreFeet( r, f ); StorePelvis( r, pv ); StoreMisc( r, d );
			return false;
		}
		pv.centre = f.centre;
		pv.planted0 = (f.flags & Ki257) != 0; pv.planted1 = (f.flags & Ki188) != 0;
		p.leg_stiffness = c.leg_stiffness;
		p.leg_length = c.legs0 + d.leg_offset;
		pv.acc = d.acc;
		d.lean_vec = LeanVector( ref d, s.com );
		// lean_force
		if ( d.down && d.as_force )
		{
			var u = VNorm( z + Shz( d.lean_vec, z ) );
			var g = -z * Gravity * BodyMass();
			d.push = Shz( g - u * Vector3.Dot( u, g ), z );
		}
		Probe( r, ref p, f );
		FootPlacement( p, s, ref f );
		PelvisControl( p, s, ref pv );
		BalanceSolve( p, f, pv, ref s );
		// phase3
		pv.p68 = s.height;
		var l0 = s.leg0; var l1 = s.leg1;
		l0.ankle.desired.x = l0.ankle.desired.x >= -Kv280 ? MathF.Min( l0.ankle.desired.x, Kv280 ) : -Kv280;
		l1.ankle.desired.x = l1.ankle.desired.x >= -Kv280 ? MathF.Min( l1.ankle.desired.x, Kv280 ) : -Kv280;
		s.leg0 = l0; s.leg1 = l1;
		snap = s;
		StoreParams( r, p ); StoreFeet( r, f ); StorePelvis( r, pv ); StoreMisc( r, d );
		return true;
	}

	/// <summary>Dbm::stiffen: the legs and the first spine joint at the leg stiffness.</summary>
	void DbmStiffen( int r )
	{
		float k = LoadParams( r ).leg_stiffness;
		for ( int q = 0; q < 7; q++ )
		{
			int i = DbmJoint( q );
			SetStrength( r, i, k * k ); SetDamping( r, i, 2f * k );
		}
		for ( int i = 0; i < 2; i++ )
		{
			SetMuscleStiffness( r, Knee( i ), 2f );
			SetMuscleStiffness( r, Hip( i ), Kv12 );
		}
	}
	int DbmJoint( int q ) => q == 0 ? HipL : (q == 1 ? KneeL : (q == 2 ? AnkleL : (q == 3 ? HipR : (q == 4 ? KneeR : (q == 5 ? AnkleR : Spine0)))));

	/// <summary>Dbm::activate: stiffen and oppose gravity (ankles and knees twice) once the balancer holds.</summary>
	void DbmActivate( int r )
	{
		if ( !LoadMisc( r ).held ) return;
		DbmStiffen( r );
		for ( int q = 0; q < 7; q++ )
		{
			int i = DbmJoint( q );
			bool twice = i == AnkleL || i == AnkleR || i == KneeL || i == KneeR;
			SetOpposeGravity( r, i, twice ? 2f : 1f );
		}
	}

	/// <summary>Dbm::apply: the solved angles onto the effectors, the support feet, the ankles' muscle stiffness, the knees'
	/// strength (tapered when deeply bent), the ankles' gravity opposition by the ground's slope.</summary>
	void DbmApply( int r, Snap s )
	{
		var p = LoadParams( r ); var f = LoadFeet( r ); var d = LoadMisc( r );
		for ( int i = 0; i < 2; i++ )
		{
			var leg = SnapLeg( s, i );
			SetDesired( r, Hip( i ), leg.hip.desired );
			SetDesiredK( r, Knee( i ), 0, leg.knee.desired );
			SetDesired( r, Ankle( i ), leg.ankle.desired );
		}
		SetDesired( r, Spine0, s.spine.desired );
		int footL = JointChild( AnkleL ), footR = JointChild( AnkleR );
		if ( f.stepping == 0 ) SetCharSupport( r, -2, -2 );
		else if ( f.stepping == 1 ) SetCharSupport( r, -1, footR );
		else if ( f.stepping == 2 ) SetCharSupport( r, footL, -1 );
		float soft = Clamp( (p.dt * Kv103 - 1f) * Kv84 + 1f, 1f, Kv64 );
		float k = p.leg_stiffness * d.knee_scale;
		for ( int i = 0; i < 2; i++ )
		{
			bool touching = (s.flags & (i == 0 ? Ki257 : Ki7)) != 0;
			SetMuscleStiffness( r, Ankle( i ), touching ? Kv31 : soft );
			bool planted = (f.flags & (i == 0 ? Ki257 : Ki188)) != 0;
			var leg = SnapLeg( s, i );
			if ( planted )
			{
				float tf = p.taper ? Clamp( (leg.knee.actual + Kv12) * Kv281 + 1f, Kv60, 1f ) : 1f;
				SetStrength( r, Knee( i ), (tf * k) * (tf * k) ); SetMuscleStiffness( r, Knee( i ), Kv12 );
			}
			else { SetStrength( r, Knee( i ), k * k ); SetMuscleStiffness( r, Knee( i ), 2f ); }
			float nb = Vector3.Dot( PNormal( p, i ), leg.foot.m.b );
			SetOpposeGravity( r, Ankle( i ), nb * nb * 2f );
		}
	}
}
