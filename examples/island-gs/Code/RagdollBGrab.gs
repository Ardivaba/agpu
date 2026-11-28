// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmgr.rs: grab, on_line, on_quad, apart, the grips; rigid.rs:
// grip_local), a reconstruction of GTA IV's Euphoria, ported to the GPU. The ragdoll code of this branch is
// GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>nmgr::GrabParams.</summary>
public struct GrParams
{
	public bool justbrace, linegrab, surface_grab, use_right, use_left, dont_let_go;
	public Vector3 pos0, pos1, pos2, pos3, normal_r, normal_l;
	public float grab_strength, arm_stiffness, grab_dist, reach_angle, one_side_reach_angle, body_stiffness, pull_up_time;
	public float pull_up_strength0, pull_up_strength1, grab_hold_max_timer, max_reach, hold_stiffness;
	public int instance, part;
}

/// <summary>nmgr::Grip (an Option: some).</summary>
public struct GrGrip
{
	public bool some, broken, has_at;
	public Vector3 local, at, to, on;
	public float len;
}

/// <summary>nmgr::Grab's own state (besides p).</summary>
public struct GrState
{
	public GrGrip grip0, grip1;
	public Vector3 target0, target1, normal0, normal1;
	public float held0, held1, len0, len1;
	public bool told0, told1, grabbing, look_ahead, active;
	public int older, contact_off;
	public Vector3 fa, fb, fc, fd;   // frame: the obstacle's axes and origin
}

public sealed partial class RagdollBrain
{
	// Store layout: float slots 0..37 the message layout (see GbMsgDefault), then the grips, targets, timers, flags
	// and the frame.
	public const int GrMsgFloats = 38;
	const int GrSlots = 31;
	[Buffer( MaxRagdolls * GrSlots )] public Vector4[] GrStore;
	/// <summary>The grips handed to the physics each think (nm.rs: doll.grips = nm_gr.grips()): per grip x part (-1
	/// none), yzw the point in the part's own frame; then xyz the world point it holds to, w the length; then x the
	/// strength. Older grip first. The solver reads these.</summary>
	[Buffer( MaxRagdolls * 2 * 3 )] public Vector4[] GrabGrip;
	/// <summary>doll.contact_off: the parts whose world contacts are off while grabbing (bits).</summary>
	[Buffer( MaxRagdolls )] public int[] GrabContactOff;

	float GrF( int r, int s ) => V4C( GrStore[r * GrSlots + s / 4], s % 4 );
	void SetGrF( int r, int s, float v ) { int i = r * GrSlots + s / 4; GrStore[i] = V4Set( GrStore[i], s % 4, v ); }
	Vector3 GrV( int r, int s ) => new Vector3( GrF( r, s ), GrF( r, s + 1 ), GrF( r, s + 2 ) );
	void SetGrV( int r, int s, Vector3 v ) { SetGrF( r, s, v.x ); SetGrF( r, s + 1, v.y ); SetGrF( r, s + 2, v.z ); }

	GrParams LoadGrParams( int r )
	{
		GrParams p;
		p.justbrace = On( GrF( r, 0 ) ); p.linegrab = On( GrF( r, 1 ) ); p.surface_grab = On( GrF( r, 2 ) ); p.use_right = On( GrF( r, 3 ) );
		p.use_left = On( GrF( r, 4 ) ); p.dont_let_go = On( GrF( r, 5 ) );
		p.pos0 = GrV( r, 6 ); p.pos1 = GrV( r, 9 ); p.pos2 = GrV( r, 12 ); p.pos3 = GrV( r, 15 ); p.normal_r = GrV( r, 18 ); p.normal_l = GrV( r, 21 );
		p.grab_strength = GrF( r, 24 ); p.arm_stiffness = GrF( r, 25 ); p.grab_dist = GrF( r, 26 ); p.reach_angle = GrF( r, 27 );
		p.one_side_reach_angle = GrF( r, 28 ); p.body_stiffness = GrF( r, 29 ); p.pull_up_time = GrF( r, 30 ); p.pull_up_strength0 = GrF( r, 31 );
		p.pull_up_strength1 = GrF( r, 32 ); p.grab_hold_max_timer = GrF( r, 33 ); p.max_reach = GrF( r, 34 ); p.hold_stiffness = GrF( r, 35 );
		p.instance = (int)MathF.Round( GrF( r, 36 ) ); p.part = (int)MathF.Round( GrF( r, 37 ) );
		return p;
	}
	void StoreGrParams( int r, GrParams p )
	{
		SetGrF( r, 0, B( p.justbrace ) ); SetGrF( r, 1, B( p.linegrab ) ); SetGrF( r, 2, B( p.surface_grab ) ); SetGrF( r, 3, B( p.use_right ) );
		SetGrF( r, 4, B( p.use_left ) ); SetGrF( r, 5, B( p.dont_let_go ) );
		SetGrV( r, 6, p.pos0 ); SetGrV( r, 9, p.pos1 ); SetGrV( r, 12, p.pos2 ); SetGrV( r, 15, p.pos3 ); SetGrV( r, 18, p.normal_r ); SetGrV( r, 21, p.normal_l );
		SetGrF( r, 24, p.grab_strength ); SetGrF( r, 25, p.arm_stiffness ); SetGrF( r, 26, p.grab_dist ); SetGrF( r, 27, p.reach_angle );
		SetGrF( r, 28, p.one_side_reach_angle ); SetGrF( r, 29, p.body_stiffness ); SetGrF( r, 30, p.pull_up_time ); SetGrF( r, 31, p.pull_up_strength0 );
		SetGrF( r, 32, p.pull_up_strength1 ); SetGrF( r, 33, p.grab_hold_max_timer ); SetGrF( r, 34, p.max_reach ); SetGrF( r, 35, p.hold_stiffness );
		SetGrF( r, 36, (float)p.instance ); SetGrF( r, 37, (float)p.part );
	}
	/// <summary>GrabParams::default.</summary>
	static GrParams GrDefaults()
	{
		GrParams p;
		var z = new Vector3( 0f, 0f, 0f );
		p.justbrace = false; p.linegrab = false; p.surface_grab = false; p.use_right = false; p.use_left = false; p.dont_let_go = false;
		p.pos0 = z; p.pos1 = z; p.pos2 = z; p.pos3 = z; p.normal_r = z; p.normal_l = z; p.grab_strength = -1f;
		p.arm_stiffness = Kv126; p.grab_dist = 1f; p.reach_angle = Kv178; p.one_side_reach_angle = Kv179; p.body_stiffness = Kv117;
		p.pull_up_time = 1f; p.pull_up_strength0 = 0f; p.pull_up_strength1 = 0f; p.grab_hold_max_timer = Kv26; p.max_reach = Kv74;
		p.hold_stiffness = Kv84; p.instance = -1; p.part = 0;
		return p;
	}
	GrGrip LoadGrip( int r, int i )
	{
		int o = r * GrSlots + 10 + i * 5;
		GrGrip g;
		var a = GrStore[o]; g.some = On( a.x ); g.broken = On( a.y ); g.has_at = On( a.z ); g.len = a.w;
		g.local = GrStore[o + 1].xyz; g.at = GrStore[o + 2].xyz; g.to = GrStore[o + 3].xyz; g.on = GrStore[o + 4].xyz;
		return g;
	}
	void StoreGrip( int r, int i, GrGrip g )
	{
		int o = r * GrSlots + 10 + i * 5;
		GrStore[o] = new Vector4( B( g.some ), B( g.broken ), B( g.has_at ), g.len );
		GrStore[o + 1] = new Vector4( g.local, 0f ); GrStore[o + 2] = new Vector4( g.at, 0f );
		GrStore[o + 3] = new Vector4( g.to, 0f ); GrStore[o + 4] = new Vector4( g.on, 0f );
	}
	static GrGrip GrNone()
	{
		GrGrip g;
		g.some = false; g.broken = false; g.has_at = false; g.local = new Vector3( 0f, 0f, 0f ); g.at = g.local; g.to = g.local; g.on = g.local; g.len = 0f;
		return g;
	}
	GrState LoadGr( int r )
	{
		GrState s;
		int o = r * GrSlots;
		s.grip0 = LoadGrip( r, 0 ); s.grip1 = LoadGrip( r, 1 );
		s.target0 = GrStore[o + 20].xyz; s.target1 = GrStore[o + 21].xyz; s.normal0 = GrStore[o + 22].xyz; s.normal1 = GrStore[o + 23].xyz;
		var a = GrStore[o + 24]; s.held0 = a.x; s.held1 = a.y; s.len0 = a.z; s.len1 = a.w;
		a = GrStore[o + 25]; s.told0 = On( a.x ); s.told1 = On( a.y ); s.grabbing = On( a.z ); s.look_ahead = On( a.w );
		a = GrStore[o + 26]; s.older = (int)MathF.Round( a.x ); s.contact_off = (int)MathF.Round( a.y ); s.active = On( a.z );
		s.fa = GrStore[o + 27].xyz; s.fb = GrStore[o + 28].xyz; s.fc = GrStore[o + 29].xyz; s.fd = GrStore[o + 30].xyz;
		return s;
	}
	void StoreGr( int r, GrState s )
	{
		int o = r * GrSlots;
		StoreGrip( r, 0, s.grip0 ); StoreGrip( r, 1, s.grip1 );
		GrStore[o + 20] = new Vector4( s.target0, 0f ); GrStore[o + 21] = new Vector4( s.target1, 0f );
		GrStore[o + 22] = new Vector4( s.normal0, 0f ); GrStore[o + 23] = new Vector4( s.normal1, 0f );
		GrStore[o + 24] = new Vector4( s.held0, s.held1, s.len0, s.len1 );
		GrStore[o + 25] = new Vector4( B( s.told0 ), B( s.told1 ), B( s.grabbing ), B( s.look_ahead ) );
		GrStore[o + 26] = new Vector4( (float)s.older, (float)s.contact_off, B( s.active ), 0f );
		GrStore[o + 27] = new Vector4( s.fa, 0f ); GrStore[o + 28] = new Vector4( s.fb, 0f );
		GrStore[o + 29] = new Vector4( s.fc, 0f ); GrStore[o + 30] = new Vector4( s.fd, 0f );
	}
	/// <summary>Grab::default (params included).</summary>
	void GrReset( int r )
	{
		StoreGrParams( r, GrDefaults() );
		GrState s;
		s.grip0 = GrNone(); s.grip1 = GrNone();
		var z = new Vector3( 0f, 0f, 0f );
		s.target0 = z; s.target1 = z; s.normal0 = z; s.normal1 = z; s.held0 = 0f; s.held1 = 0f; s.len0 = 0f; s.len1 = 0f;
		s.told0 = false; s.told1 = false; s.grabbing = false; s.look_ahead = true; s.active = false; s.older = 0; s.contact_off = 0;
		s.fa = new Vector3( 1f, 0f, 0f ); s.fb = new Vector3( 0f, 1f, 0f ); s.fc = new Vector3( 0f, 0f, 1f ); s.fd = z;   // ID
		StoreGr( r, s );
	}
	bool GrActive( int r ) => On( GrStore[r * GrSlots + 26].z );
	/// <summary>Any grip held (k.grab.grip.iter().any(Option::is_some)).</summary>
	bool GrAnyGrip( int r ) => On( GrStore[r * GrSlots + 10].x ) || On( GrStore[r * GrSlots + 15].x );

	// ---- the frame (the obstacle the points live in) ------------------------------------------------------------------
	static Vector3 GrToWorld( GrState s, Vector3 x ) => s.fa * x.x + s.fb * x.y + s.fc * x.z + s.fd;
	static Vector3 GrDirWorld( GrState s, Vector3 n ) => s.fa * n.x + s.fb * n.y + s.fc * n.z;
	/// <summary>Grab::to_local: the inverse of the frame (lift::inverse_affine), or the frame itself when singular.</summary>
	static Vector3 GrToLocal( GrState s, Vector3 x )
	{
		var a = s.fa; var b = s.fb; var c = s.fc;
		var bc = Vector3.Cross( b, c );
		float det = Vector3.Dot( a, bc );
		float big = MathF.Max( MathF.Max( MathF.Max( MathF.Abs( a.x ), MathF.Abs( a.y ) ), MathF.Abs( a.z ) ),
			MathF.Max( MathF.Max( MathF.Max( MathF.Abs( b.x ), MathF.Abs( b.y ) ), MathF.Abs( b.z ) ), MathF.Max( MathF.Max( MathF.Abs( c.x ), MathF.Abs( c.y ) ), MathF.Abs( c.z ) ) ) );
		if ( !(MathF.Abs( det ) > big * 3.6e-7f) ) return GrToWorld( s, x );
		var v = x - s.fd;
		float k = 1f / det;
		return new Vector3( Vector3.Dot( bc, v ), Vector3.Dot( Vector3.Cross( c, a ), v ), Vector3.Dot( Vector3.Cross( a, b ), v ) ) * k;
	}
	/// <summary>rigid::grip_local with no component: the point in the frame's axes.</summary>
	static Vector3 GrGripLocal( GrState s, Vector3 p ) { var v = p - s.fd; return new Vector3( Vector3.Dot( s.fa, v ), Vector3.Dot( s.fb, v ), Vector3.Dot( s.fc, v ) ); }

	/// <summary>Grab::place: the frame from the obstacle (identity for the world), and each grip's hold point in it.</summary>
	void GrPlace( int r )
	{
		var p = LoadGrParams( r ); var s = LoadGr( r );
		Vector3 at, vel; Vector4 rot;
		if ( ObstacleFind( p.instance, out at, out rot, out vel ) )
		{
			s.fa = QRot( rot, new Vector3( 1f, 0f, 0f ) ); s.fb = QRot( rot, new Vector3( 0f, 1f, 0f ) ); s.fc = QRot( rot, new Vector3( 0f, 0f, 1f ) ); s.fd = at;
		}
		else { s.fa = new Vector3( 1f, 0f, 0f ); s.fb = new Vector3( 0f, 1f, 0f ); s.fc = new Vector3( 0f, 0f, 1f ); s.fd = new Vector3( 0f, 0f, 0f ); }
		if ( s.grip0.some ) s.grip0.to = GrToWorld( s, s.grip0.on );
		if ( s.grip1.some ) s.grip1.to = GrToWorld( s, s.grip1.on );
		StoreGr( r, s );
	}

	// ---- geometry ----------------------------------------------------------------------------------------------------
	/// <summary>nmgr::on_line: x's nearest point on the segment b..a.</summary>
	static Vector3 GrOnLine( Vector3 a, Vector3 b, Vector3 x )
	{
		var d = a - b;
		var n = VNorm( d );
		float len = d.Length;
		float t = Vector3.Dot( x - b, n );
		t = t >= 0f ? t : 0f;
		t = t - len >= 0f ? len : t;
		return n * t + b;
	}
	/// <summary>nmgr::on_quad: x on the quad (or its nearest edge), and the quad's normal toward x.</summary>
	static Vector3 GrOnQuad( GrParams p, bool justbrace, Vector3 x, float edge, out Vector3 normal )
	{
		var q0 = p.pos0; var q1 = p.pos1; var q2 = p.pos2; var q3 = p.pos3;
		var e0 = GrOnLine( q0, q1, x ); var e1 = GrOnLine( q1, q2, x ); var e2 = GrOnLine( q2, q3, x ); var e3 = GrOnLine( q3, q0, x );
		var n = Vector3.Cross( VNorm( q0 - q1 ), VNorm( q2 - q1 ) ) * -1f;
		var rel = x - q0;
		float h = Vector3.Dot( n, rel );
		var pp = (rel - n * h) + q0;
		float d0 = (pp - e0).Length, d1 = (pp - e1).Length, d2 = (pp - e2).Length, d3 = (pp - e3).Length;
		float best = d0; var at = e0; var endA = q0; var endB = q1;
		if ( d1 < best ) { best = d1; at = e1; endA = q1; endB = q2; }
		if ( d2 < best ) { best = d2; at = e2; endA = q2; endB = q3; }
		if ( d3 < best ) { best = d3; at = e3; endA = q3; endB = q0; }
		var u = VNorm( endB - endA );
		var w = VNorm( at - pp );
		bool outside = Vector3.Dot( Vector3.Cross( w, u ), n ) < 0f;
		normal = h < 0f ? n * -1f : n;
		return (outside || (!justbrace && best < edge)) ? at : pp;
	}
	/// <summary>nmgr::apart: a target moved away from the other hand's along the line.</summary>
	static Vector3 GrApart( Vector3 self, Vector3 other, Vector3 a, Vector3 b )
	{
		var u = VNorm( other - self );
		var end = Vector3.Dot( VNorm( a - b ), u ) > 0f ? b : a;
		float len = (other - end).Length;
		return self - u * (len - Kv9 >= 0f ? Kv9 : len);
	}

	// ---- activate / deactivate / tick ---------------------------------------------------------------------------------
	/// <summary>Grab::activate (the Agent's grab message: params set, placed, then a tick with dt 0).</summary>
	void GrActivate( int r, NmCtx c )
	{
		var s = LoadGr( r );
		if ( s.active ) return;
		var p = LoadGrParams( r );
		s.active = true; s.grip0 = GrNone(); s.grip1 = GrNone(); s.look_ahead = true;
		if ( p.use_left && !p.justbrace ) s.contact_off |= 1 << LimbOf4( 0 ).p3;
		if ( p.use_right && !p.justbrace ) s.contact_off |= 1 << LimbOf4( 1 ).p3;
		StoreGr( r, s );
		GrTick( r, c, 0f );
	}
	/// <summary>Grab::deactivate: head look and spine twist off, the balancer's fixed heading released, back to the
	/// defaults (params too), the body at kv31.</summary>
	void GrDeactivate( int r )
	{
		var s = LoadGr( r );
		if ( !s.active ) return;
		HlDeactivate( r );
		StDeactivate( r );
		if ( BalanceOn( r ) && DbmOn( r ) ) { var pv = LoadPelvis( r ); pv.fixed_vel = false; pv.vel = s.target1; StorePelvis( r, pv ); }
		GrReset( r );
		SetStiffnessMask( r, Kv31, 1f, MaskFb, 1f );
	}

	/// <summary>Grab::tick.</summary>
	void GrTick( int r, NmCtx c, float dt )
	{
		var s = LoadGr( r );
		if ( !s.active ) return;
		var p = LoadGrParams( r );
		bool dbm = BalanceOn( r ) && DbmOn( r );
		bool left = p.use_left, right = p.use_right;
		if ( left || right ) GrDecide( r, c, p, ref s, ref left, ref right );
		else s.grabbing = false;
		if ( s.grabbing && (left || right) )
		{
			if ( right && !s.grip1.some )
			{
				var l = LimbOf4( 1 ); Vector3 n;
				s.target1 = GrAim( p, s, p.pos0, p.pos1, p.normal_r, GrToLocal( s, PPos( r, l.p3 ) ), JointPos( r, l.e1 ), out n );
				s.normal1 = n;
			}
			if ( left && !s.grip0.some )
			{
				var l = LimbOf4( 0 ); Vector3 n;
				s.target0 = GrAim( p, s, p.pos1, p.pos0, p.normal_l, GrToLocal( s, PPos( r, l.p3 ) ), JointPos( r, l.e1 ), out n );
				s.normal0 = n;
			}
			if ( p.linegrab && (s.target0 - s.target1).Length < Kv9 )
			{
				var lt = s.target0; var rt = s.target1;
				if ( left && !s.grip0.some ) s.target0 = GrApart( s.target0, rt, p.pos0, p.pos1 );
				else if ( right && !s.grip1.some ) s.target1 = GrApart( s.target1, lt, p.pos1, p.pos0 );
			}
			var w0 = GrToWorld( s, s.target0 ); var n0 = GrDirWorld( s, s.normal0 );
			var w1 = GrToWorld( s, s.target1 ); var n1 = GrDirWorld( s, s.normal1 );
			if ( left && !p.justbrace ) s.contact_off |= 1 << LimbOf4( 0 ).p3;
			if ( left ) GrArm( r, c, p, ref s, 0, w0, n0, MaskUl, -1f, dt );
			if ( right && !p.justbrace ) s.contact_off |= 1 << LimbOf4( 1 ).p3;
			if ( right ) GrArm( r, c, p, ref s, 1, w1, n1, MaskUr, 1f, dt );
			var mid = left && right ? (w0 + w1) * 0.5f : (left ? w0 : w1);
			float t = MathF.Max( s.held0, s.held1 );
			if ( t > Kv491 ) GrLookOff( r, ref s );
			else if ( t < Kv68 || HlActive( r ) )
			{
				if ( !HlActive( r ) ) HlActivate( r );
				var h = LoadHl( r );
				h.pos = mid; h.has_local = false; h.always_look = true; h.stiffness = p.body_stiffness; h.damping = Kv136;
				h.vel = new Vector3( 0f, 0f, 0f );
				StoreHl( r, h );
			}
			if ( !LoadSt( r ).active ) StActivate( r );
			var st = LoadSt( r );
			st.pos = mid; st.stiffness = p.body_stiffness; st.always = true; st.arms = false;
			StoreSt( r, st );
			if ( p.justbrace ? left : left && right )
			{
				if ( dbm )
				{
					var v = mid - c.com;
					float n2 = Vector3.Dot( v, v );
					var pv = LoadPelvis( r ); pv.fixed_vel = true; pv.vel = v * (n2 > 0f ? 1f / MathF.Sqrt( n2 ) : 0f); StorePelvis( r, pv );
				}
			}
		}
		else
		{
			GrLookOff( r, ref s );
			StDeactivate( r );
			GbSend( r, FbGrabNotGrabbing );
			if ( dbm ) { var pv = LoadPelvis( r ); pv.fixed_vel = false; pv.vel = s.target1; StorePelvis( r, pv ); }
		}
		if ( !right && s.grip1.some ) { s.grip1 = GrNone(); if ( p.grab_hold_max_timer > 0f ) s.held1 = p.grab_hold_max_timer + Kv60; }
		if ( !right ) s.contact_off &= ~(1 << LimbOf4( 1 ).p3);
		if ( !left && s.grip0.some ) { s.grip0 = GrNone(); if ( p.grab_hold_max_timer > 0f ) s.held0 = p.grab_hold_max_timer + Kv60; }
		if ( !left ) s.contact_off &= ~(1 << LimbOf4( 0 ).p3);
		if ( !p.use_left ) s.held0 = 0f;
		if ( !p.use_right ) s.held1 = 0f;
		StoreGr( r, s );
	}

	/// <summary>Grab::look_off: the head looks ahead of the chest, in the body's own frame, once.</summary>
	void GrLookOff( int r, ref GrState s )
	{
		if ( !s.look_ahead ) return;
		s.look_ahead = false;
		var m = PartOf( r, Ki81 ).m;
		var h = LoadHl( r );
		h.local = HlToOwn( r, (m.b * Kv116 - m.c) + PPos( r, Ki81 ) ); h.has_local = true;
		StoreHl( r, h );
	}

	/// <summary>Grab::decide: grab at all (distance and approach) and with which arms (the reach angle from the chest).</summary>
	void GrDecide( int r, NmCtx c, GrParams p, ref GrState s, ref bool left, ref bool right )
	{
		var s3 = PartOf( r, Ki81 ).m;
		var at = GrToLocal( s, s3.d );
		float dist = p.justbrace ? p.grab_dist : p.grab_dist * Kv13;
		Vector3 g;
		if ( p.linegrab ) g = GrOnLine( p.pos0, p.pos1, at );
		else if ( p.surface_grab ) { Vector3 nq; g = GrOnQuad( p, p.justbrace, at, 0f, out nq ); }
		else if ( p.use_left && p.use_right ) g = (p.pos0 + p.pos1) * 0.5f;
		else if ( p.use_left ) g = p.pos1;
		else if ( p.use_right ) g = p.pos0;
		else g = at;
		g = GrToWorld( s, g );
		var atw = s3.d;
		float k = p.justbrace ? Kv510 : Kv10;
		var d = g - atw;
		float len = d.Length;
		var dn = len > 0f ? d / len : new Vector3( 0f, 0f, 0f );
		float closing = MathF.Min( MathF.Max( Vector3.Dot( c.vel, dn ) * k, 0f ), len );
		float leftOver = len - closing;
		s.grabbing = leftOver < (s.grabbing ? dist + Kv60 : dist);
		var v = g - s3.d;
		var local = new Vector3( Vector3.Dot( s3.a, v ), Vector3.Dot( s3.b, v ), Vector3.Dot( s3.c, v ) );
		float ang = MathF.Atan2( local.y, -local.z );
		if ( ang < p.reach_angle && ang > -p.reach_angle )
		{
			right = ang > p.reach_angle - p.one_side_reach_angle ? false : p.use_right;
			left = ang < p.one_side_reach_angle - p.reach_angle ? false : p.use_left;
		}
		else { s.grabbing = false; left = false; right = false; }
		if ( p.dont_let_go && (s.grip0.some || s.grip1.some) ) { s.grabbing = true; right = p.use_right; left = p.use_left; }
		if ( p.grab_hold_max_timer > 0f )
		{
			if ( s.held1 > p.grab_hold_max_timer ) right = false;
			if ( s.held0 > p.grab_hold_max_timer ) left = false;
		}
		left = left && !CharBusy( r, 0 );
		right = right && !CharBusy( r, 1 );
	}

	/// <summary>Grab::aim: the hand's target and the surface normal (frame space).</summary>
	static Vector3 GrAim( GrParams p, GrState s, Vector3 a, Vector3 b, Vector3 normal, Vector3 hand, Vector3 shoulderW, out Vector3 n )
	{
		bool none = normal.x == 0f && normal.y == 0f && normal.z == 0f;
		var shoulder = GrToLocal( s, shoulderW );
		var t = a;
		n = VNorm( none ? shoulder - a : normal );
		if ( p.linegrab )
		{
			t = GrOnLine( a, b, hand );
			if ( none )
			{
				var d = VNorm( a - b );
				n = -VNorm( Vector3.Cross( Vector3.Cross( VNorm( shoulder - t ), d ), d ) );
			}
		}
		if ( p.surface_grab ) t = GrOnQuad( p, p.justbrace, hand, Kv20, out n );
		return t;
	}

	/// <summary>Grab::arm: reach for the point (IK, wrist toward the surface, pulled in), or hold it once gripped.</summary>
	void GrArm( int r, NmCtx c, GrParams p, ref GrState s, int i, Vector3 w, Vector3 n, int mask, float side, float dt )
	{
		var l = LimbOf4( i );
		float pull = (i == 0 ? p.pull_up_strength0 : p.pull_up_strength1) * Kv5;
		float speed = c.vel.Length;
		var dir = VNorm( c.vel );
		var at = JointPos( r, l.e1 );
		float k = (Clamp( speed, Kv64, Kv25 ) - Kv64) * (1f / Kv30);
		var wc = w - c.com;
		var t = c.com + (dir * -((Vector3.Dot( dir, wc ) * k) * -0.5f) + wc);
		bool touching = DollCollidedAny( r );
		if ( !touching ) t = c.up * k + t;
		float a = Clamp( speed, 0f, 1f );
		float reach = (t - at).Length * (1f - (1f - a)) + Clamp( p.max_reach, Kv78, Kv5 ) * (1f - a);
		t = VNorm( t - at ) * reach + at;
		float yaw = Clamp( reach, 0f, Kv511 );
		float ikSide = i == 0 ? 1f : -1f;
		bool gripped = i == 0 ? s.grip0.some : s.grip1.some;
		if ( !gripped )
		{
			SetStiffnessMask( r, p.arm_stiffness, 1f, mask, 1f );
			LimbIk( r, l.e1, l.e2, l.p0, l.p3, t, yaw, Kv18, ikSide, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
			PaShare( r, l.e0, l.e1 );
			var hand = PPos( r, l.p3 );
			if ( Vector3.Dot( n, VNorm( hand - at ) ) > Kv124 ) { SetDesiredK( r, l.e3, 2, 0f ); SetDesiredK( r, l.e3, 0, 0f ); }
			else ShotWrist( r, l, t, n, ikSide );
			float strength = p.justbrace ? 0f : Kv84;
			SetRelative( r, l.e3, 1, -1f );
			GrPull( r, ref s, i, l, w, side, strength, !p.justbrace, dt );
			return;
		}
		if ( i == 0 ) s.held0 += dt; else s.held1 += dt;
		float held = i == 0 ? s.held0 : s.held1;
		float armK = p.hold_stiffness;
		if ( touching ) armK *= Kv260;
		float top = (i == 0 ? p.pull_up_strength0 : p.pull_up_strength1) * Kv137;
		float st = MathF.Min( MathF.Max( top / (p.pull_up_time + Kv51) * held + Kv64, Kv64 ), top );
		bool told = i == 0 ? s.told0 : s.told1;
		if ( !told )
		{
			if ( i == 0 ) s.told0 = true; else s.told1 = true;
			GbSend( r, i == 0 ? FbLeftArmGrab : FbRightArmGrab );
		}
		SetStiffnessMask( r, st, 0.5f, mask, Kv32 );
		SetMuscleStiffness( r, l.e3, Kv25 ); SetStrength( r, l.e3, Kv512 ); SetDamping( r, l.e3, Kv136 );
		GrPull( r, ref s, i, l, w, side, armK, !p.justbrace, dt );
		SetDesired( r, l.e3, Actual( r, l.e3 ) );
		SetDesired( r, l.e1, Actual( r, l.e1 ) );
		GrTurnHand( r, l, n, side, dt );
		if ( pull > 0f )
		{
			SetDesiredK( r, l.e2, 0, pull );
			SetDesiredK( r, l.e1, 0, Clamp( pull * Kv74, 0f, 2f ) );
			SetDesiredK( r, l.e0, 0, pull * Kv60 );
		}
		var ll = LimbOf4( 2 ); var rl = LimbOf4( Ki0 );
		bool legsL = DollCollided( r, ll.p1 ) || DollCollided( r, ll.p2 ) || DollCollided( r, ll.p3 );
		bool legsR = DollCollided( r, rl.p1 ) || DollCollided( r, rl.p2 ) || DollCollided( r, rl.p3 );
		float trunk;
		if ( !legsL && !legsR ) { SetStiffnessMask( r, Kv84, 1f, MaskUs, 1f ); trunk = Kv32; }
		else { SetStiffnessMask( r, Kv31, 1f, MaskUs, 1f ); trunk = Kv31; }
		SetStiffnessMask( r, trunk, 1f, MaskUc, 1f );
	}

	/// <summary>Grab::pull: the hand pulled toward the point by an impulse, the grip made when close enough, a held
	/// grip's length shortened.</summary>
	void GrPull( int r, ref GrState s, int i, NmLimb l, Vector3 w, float side, float strength, bool canGrip, float dt )
	{
		const float Dist = Kv60;
		var hand = PartOf( r, l.p3 );
		var at = hand.m.d - hand.m.a * (side * Kv118);
		var g = w - at;
		float d = MathF.Sqrt( g.y * g.y + (g.z * g.z + g.x * g.x) );
		bool gripped = i == 0 ? s.grip0.some : s.grip1.some;
		if ( d < Kv5 * Dist && !gripped )
		{
			float k = Clamp( (Kv5 * Dist - d) / (2f * Dist), 0f, 1f ) * strength;
			var imp = (new Vector3( 0f, 0f, 0f ) - hand.v) * (k * Kv60) + (w - at) * (k * k);
			if ( dt < 1f / Kv103 ) imp *= dt * Kv103;
			OutImpulse( r, l.p3, JointPos( r, l.e3 ), imp );
		}
		if ( canGrip && d < Dist && !gripped )
		{
			if ( i == 0 ) s.len0 = d; else s.len1 = d;
			bool otherNone = i == 0 ? !s.grip1.some : !s.grip0.some;
			if ( otherNone ) s.older = i;
			GrGrip gp;
			gp.some = true; gp.broken = false; gp.local = new Vector3( 0f, 0f, 0f ); gp.has_at = true; gp.at = at; gp.to = w; gp.len = d; gp.on = GrGripLocal( s, w );
			if ( i == 0 ) s.grip0 = gp; else s.grip1 = gp;
		}
		else if ( gripped )
		{
			if ( i == 0 ) { s.len0 = MathF.Min( MathF.Max( s.len0 - dt * Kv119, 0f ), d ); s.grip0.len = s.len0; }
			else { s.len1 = MathF.Min( MathF.Max( s.len1 - dt * Kv119, 0f ), d ); s.grip1.len = s.len1; }
		}
	}

	/// <summary>Grab::turn_hand: a torque that turns the palm onto the surface normal.</summary>
	void GrTurnHand( int r, NmLimb l, Vector3 n, float k, float dt )
	{
		var a = PartOf( r, l.p3 ).m.a * k;
		float cs = n.x * a.x + (n.y * a.y + n.z * a.z);
		float ang = SafeAcos( cs );
		var x = Vector3.Cross( a, n );
		if ( Vector3.Dot( x, x ) > Kv50 && dt > 0f ) OutTorque( r, l.p3, VNorm( x ) * (ang / (dt * Kv103)) );
	}

	/// <summary>Grab::hold_points, Grab::grips and contact_off handed to the physics (nm.rs end of behave).</summary>
	void GrHandOff( int r )
	{
		var s = LoadGr( r ); var p = LoadGrParams( r );
		if ( s.grip0.some && s.grip0.has_at ) { int k = LimbOf4( 0 ).p3; s.grip0.local = QRotInv( PRot( r, k ), s.grip0.at - PPos( r, k ) ); s.grip0.has_at = false; }
		if ( s.grip1.some && s.grip1.has_at ) { int k = LimbOf4( 1 ).p3; s.grip1.local = QRotInv( PRot( r, k ), s.grip1.at - PPos( r, k ) ); s.grip1.has_at = false; }
		StoreGr( r, s );
		for ( int q = 0; q < 2; q++ )
		{
			int i = q == 0 ? s.older : 1 - s.older;
			var g = i == 0 ? s.grip0 : s.grip1;
			int o = (r * 2 + q) * 3;
			if ( g.some && !g.broken )
			{
				GrabGrip[o] = new Vector4( (float)LimbOf4( i ).p3, g.local.x, g.local.y, g.local.z );
				GrabGrip[o + 1] = new Vector4( g.to, g.len );
				GrabGrip[o + 2] = new Vector4( p.grab_strength, 0f, 0f, 0f );
			}
			else GrabGrip[o] = new Vector4( -1f, 0f, 0f, 0f );
		}
		GrabContactOff[r] = s.contact_off;
	}
}
