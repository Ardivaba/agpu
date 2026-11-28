// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmdbm.rs: Body, Snap, Block, the joint and part frames,
// oppose_gravity, foot_yaw, stabilise; rigid.rs: block), a reconstruction of GTA IV's Euphoria, ported to the GPU.

/// <summary>A frame as the reference reads it (nmdbm::M34): a, b, c are the frame's axes in the world, d its origin.</summary>
public struct M34
{
	public Vector3 a, b, c, d;
}

/// <summary>A part as the balancer reads it (nmdbm::Part): its link frame, velocity and angular velocity.</summary>
public struct BodyPart
{
	public M34 m;
	public Vector3 v, w;
}

/// <summary>A three-axis effector as the balancer reads it (nmdbm::Eff3): the joint frame on the parent side, the
/// limits' halves and (flipped) mids, the effector's desired and actual angles, strength and damping.</summary>
public struct Eff3
{
	public M34 m;
	public Vector3 pos;
	public float damping, strength, half_twist, half_lean1, half_lean2, mid_lean1, mid_lean2, mid_twist;
	public Vector3 desired, actual;
}

/// <summary>A hinge as the balancer reads it (nmdbm::Eff1): its frames on both sides.</summary>
public struct Eff1
{
	public M34 m, child;
	public Vector3 pos;
	public float damping, strength, half, mid, desired, actual;
}

/// <summary>A leg (nmdbm::Leg).</summary>
public struct BodyLeg
{
	public Eff3 hip;
	public BodyPart thigh;
	public Eff1 knee;
	public BodyPart shin;
	public Eff3 ankle;
	public BodyPart foot;
	public M34 limb;
}

/// <summary>The balancer's view of the body this think (nmdbm::Snap).</summary>
public struct Snap
{
	public Vector3 com, vel, hvel, angvel;
	public M34 m;
	public BodyLeg leg0, leg1;
	public Eff3 spine;
	public BodyPart pelvis;
	public int flags;
	public float height;
}

public sealed partial class RagdollBrain
{
	/// <summary>World up (Delirium's Z; the chart's Y).</summary>
	static Vector3 WorldUp() => new Vector3( 0f, 1f, 0f );
	const float Gravity = 9.81f;

	// ---- math (the reference's helpers: nmdbm sdot / slen / shz / sat / vnorm / clamp_length / arc / rotvec_quat) ----
	static float Saturate( float x ) => MathX.Clamp( x, 0f, 1f );
	static float Clamp( float x, float a, float b ) => MathX.Clamp( x, a, b );
	static Vector4 QMul( Vector4 a, Vector4 b ) => new Vector4(
		a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
		a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
		a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
		a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z );
	static Vector4 QConj( Vector4 q ) => new Vector4( -q.x, -q.y, -q.z, q.w );
	static Vector3 QRot( Vector4 q, Vector3 v ) { var u = q.xyz; return v + Vector3.Cross( u, Vector3.Cross( u, v ) + v * q.w ) * 2f; }
	static Vector4 QNorm( Vector4 q ) { float l = MathF.Sqrt( q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w ); return l > 1e-8f ? q * (1f / l) : new Vector4( 0f, 0f, 0f, 1f ); }
	static Vector4 QIdentity() => new Vector4( 0f, 0f, 0f, 1f );
	static Vector4 QAxis( Vector3 axis, float angle ) { float h = angle * 0.5f; float s = MathF.Sin( h ); return new Vector4( axis * s, MathF.Cos( h ) ); }
	/// <summary>The rotation whose columns are x, y, z (an orthonormal right-handed basis).</summary>
	static Vector4 QFromBasis( Vector3 x, Vector3 y, Vector3 z )
	{
		float m00 = x.x, m11 = y.y, m22 = z.z, tr = m00 + m11 + m22;
		if ( tr > 0f ) { float s = MathF.Sqrt( tr + 1f ) * 2f; return QNorm( new Vector4( (y.z - z.y) / s, (z.x - x.z) / s, (x.y - y.x) / s, 0.25f * s ) ); }
		if ( m00 > m11 && m00 > m22 ) { float s = MathF.Sqrt( 1f + m00 - m11 - m22 ) * 2f; return QNorm( new Vector4( 0.25f * s, (y.x + x.y) / s, (z.x + x.z) / s, (y.z - z.y) / s ) ); }
		if ( m11 > m22 ) { float s = MathF.Sqrt( 1f + m11 - m00 - m22 ) * 2f; return QNorm( new Vector4( (y.x + x.y) / s, 0.25f * s, (z.y + y.z) / s, (z.x - x.z) / s ) ); }
		float s2 = MathF.Sqrt( 1f + m22 - m00 - m11 ) * 2f;
		return QNorm( new Vector4( (z.x + x.z) / s2, (z.y + y.z) / s2, 0.25f * s2, (x.y - y.x) / s2 ) );
	}
	static M34 M34Of( Vector4 q, Vector3 d )
	{
		M34 m;
		m.a = QRot( q, new Vector3( 1f, 0f, 0f ) ); m.b = QRot( q, new Vector3( 0f, 1f, 0f ) ); m.c = QRot( q, new Vector3( 0f, 0f, 1f ) ); m.d = d;
		return m;
	}
	/// <summary>nmdbm::local: v in the frame's axes.</summary>
	static Vector3 MLocal( M34 m, Vector3 v ) => new Vector3( Vector3.Dot( m.a, v ), Vector3.Dot( m.b, v ), Vector3.Dot( m.c, v ) );
	/// <summary>nmdbm::world: frame coordinates back to the world (rotation only).</summary>
	static Vector3 MWorld( M34 m, Vector3 v ) => m.a * v.x + m.b * v.y + m.c * v.z;
	/// <summary>crate::vm4: a point in the frame to the world.</summary>
	static Vector3 MPoint( M34 m, Vector3 v ) => m.a * v.x + m.b * v.y + m.c * v.z + m.d;
	static Vector3 VNorm( Vector3 v ) { float n = Vector3.Dot( v, v ); return n > 0f ? v * (1f / MathF.Sqrt( n )) : new Vector3( 0f, 0f, 0f ); }
	/// <summary>nmrs::nrm_or_y.</summary>
	static Vector3 VNormOrUp( Vector3 v ) => Vector3.Dot( v, v ) > Kv50 ? VNorm( v ) : new Vector3( 0f, 0f, -1f );   // Delirium +Y is the chart's -Z
	/// <summary>nmdbm::shz: v without its component along up.</summary>
	static Vector3 Shz( Vector3 v, Vector3 up ) => v - up * Vector3.Dot( v, up );
	/// <summary>nmdbm::sat: v with its component along up set to h.</summary>
	static Vector3 Sat( Vector3 v, Vector3 up, float h ) => v + up * (h - Vector3.Dot( v, up ));
	static float SafeAcos( float x ) => x <= -1f ? 3.14159265f : (x >= 1f ? 0f : MathF.Acos( x ));
	static float SafeAsin( float x ) => x <= -1f ? -1.57079633f : (x >= 1f ? 1.57079633f : MathF.Asin( x ));
	/// <summary>nmdbm::clamp_length.</summary>
	static Vector3 ClampLength( Vector3 v, float lo, float hi )
	{
		float n2 = Vector3.Dot( v, v );
		float k;
		if ( n2 > hi * hi ) k = hi; else if ( n2 < lo * lo ) k = lo; else return v;
		if ( n2 <= 0f ) return new Vector3( 0f, 0f, 0f );
		return v * (k / MathF.Sqrt( n2 ));
	}
	/// <summary>nmdbm::rotvec_quat: a rotation vector (axis x angle) as a quaternion.</summary>
	static Vector4 RotvecQuat( Vector3 r )
	{
		float n2 = Vector3.Dot( r, r );
		if ( n2 <= 0f ) return QIdentity();
		float len = MathF.Sqrt( n2 );
		var axis = r * (1f / len);
		float h = len * 0.5f, s = MathF.Sin( h );
		return new Vector4( axis * s, MathF.Cos( h ) );
	}
	/// <summary>nmdbm::arc: the shortest rotation taking a onto b.</summary>
	static Vector4 Arc( Vector3 a, Vector3 b )
	{
		var na = VNorm( a ); var nb = VNorm( b );
		float d = Vector3.Dot( na, nb );
		if ( MathF.Abs( d - 1f ) < Kv50 ) return QIdentity();
		float c = d + 1f;
		if ( MathF.Abs( c ) < Kv50 )
		{
			bool bigZ = a.x < a.y ? a.y < a.z : a.x < a.z;
			nb = bigZ ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f );
		}
		var x = Vector3.Cross( na, nb );
		float n2 = c * c + Vector3.Dot( x, x );
		float r = n2 <= 0f ? 0f : 1f / MathF.Sqrt( n2 );
		return new Vector4( x * r, c * r );
	}
	/// <summary>nmdbm::quat_rows (sqrt 2 scaled): the rotation's rows.</summary>
	static M34 QuatRows( Vector4 q )
	{
		var m = M34Of( q, new Vector3( 0f, 0f, 0f ) );
		M34 rows;
		rows.a = new Vector3( m.a.x, m.b.x, m.c.x ); rows.b = new Vector3( m.a.y, m.b.y, m.c.y ); rows.c = new Vector3( m.a.z, m.b.z, m.c.z ); rows.d = new Vector3( 0f, 0f, 0f );
		return rows;
	}

	// ---- the body this think: the solver's parts, copied at the start of Think ---------------------------------------
	[Buffer( MaxRagdolls * Parts )] public Vector4[] BPos;
	[Buffer( MaxRagdolls * Parts )] public Vector4[] BRot;
	[Buffer( MaxRagdolls * Parts )] public Vector4[] BVel;
	[Buffer( MaxRagdolls * Parts )] public Vector4[] BAng;
	/// <summary>Delirium's per-part touch bits as the solver reports them (32 contact, 4 contact kept from the last step).</summary>
	[Buffer( MaxRagdolls * Parts )] public int[] BTouch;
	Vector3 PPos( int r, int k ) => BPos[r * Parts + k].xyz;
	Vector4 PRot( int r, int k ) => BRot[r * Parts + k];
	Vector3 PVel( int r, int k ) => BVel[r * Parts + k].xyz;
	Vector3 PAng( int r, int k ) => BAng[r * Parts + k].xyz;
	int Touch( int r, int k ) => BTouch[r * Parts + k];

	/// <summary>Each part's link frame (GTA IV's bone frame, with the pelvis's rage_link turn) at the zero pose, as world
	/// axes in the chart: a, b codes 0..5 = +X -X +Y -Y +Z -Z (chart: the citizen faces +Z, its right is -X, up +Y),
	/// c = a x b. The reference's axis roles from every use in the crate (C:\w\kv\link-frames.md): every frame has
	/// c = back; "V" (legs, feet, neck, head, arms, hands) a = right, b = up; "S" (pelvis as the behaviours read it,
	/// spine0..chest) a = up along the spine, b = left. Left and right parts share one orientation (nothing mirrors).</summary>
	static readonly int[] LinkA = { 2, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1 };
	static readonly int[] LinkB = { 0, 2, 2, 2, 2, 2, 2, 0, 0, 0, 0, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2 };
	static Vector3 AxisCode( int c ) => c == 0 ? new Vector3( 1f, 0f, 0f ) : (c == 1 ? new Vector3( -1f, 0f, 0f ) : (c == 2 ? new Vector3( 0f, 1f, 0f ) : (c == 3 ? new Vector3( 0f, -1f, 0f ) : (c == 4 ? new Vector3( 0f, 0f, 1f ) : new Vector3( 0f, 0f, -1f )))));
	/// <summary>The link frame in the part's own frame (constant): conj(bind rotation) x the link's bind basis.</summary>
	Vector4 LinkLocal( int k )
	{
		var a = AxisCode( LinkA[k] ); var b = AxisCode( LinkB[k] );
		return QNorm( QMul( QConj( BindRotation( k ) ), QFromBasis( a, b, Vector3.Cross( a, b ) ) ) );
	}
	/// <summary>nmdbm::Body::part: a part's link frame now, with its motion.</summary>
	BodyPart PartOf( int r, int k )
	{
		BodyPart p;
		p.m = M34Of( LinkCache[r * Parts + k], PPos( r, k ) );
		p.v = PVel( r, k ); p.w = PAng( r, k );
		return p;
	}
	/// <summary>nmdbm::Body::joint_pos (rigid::pos): the joint's pivot, carried by the child part.</summary>
	Vector3 JointPos( int r, int j ) => JointCache[(r * Joints + j) * 3 + 2].xyz;
	Vector3 JointPosCompute( int r, int j ) => PPos( r, JointChild( j ) ) + QRot( PRot( r, JointChild( j ) ), PivotInChild( j ) );
	/// <summary>The joint frame on the parent side (rage_parent) and on the child side (rage_child), in the world.</summary>
	Vector4 FrameParent( int r, int j ) => JointCache[(r * Joints + j) * 3];
	Vector4 FrameChild( int r, int j ) => JointCache[(r * Joints + j) * 3 + 1];
	/// <summary>Per joint, cached each think (CacheBody): the parent-side frame, the child-side frame, the pivot.</summary>
	[Buffer( MaxRagdolls * Joints * 3 )] public Vector4[] JointCache;

	/// <summary>nmdbm::Body::eff3.</summary>
	Eff3 Eff3Of( int r, int j )
	{
		Eff3 e;
		e.pos = JointPos( r, j );
		e.m = M34Of( FrameParent( r, j ), e.pos );
		e.damping = Damping( r, j ); e.strength = Strength( r, j );
		e.half_lean1 = LimHalf( j, 0 ); e.half_lean2 = LimHalf( j, 1 ); e.half_twist = LimHalf( j, 2 );
		e.mid_lean1 = FlipF( j, 0 ) * LimMid( j, 0 ); e.mid_lean2 = FlipF( j, 1 ) * LimMid( j, 1 ); e.mid_twist = FlipF( j, 2 ) * LimMid( j, 2 );
		e.desired = Desired( r, j ); e.actual = Actual( r, j );
		return e;
	}
	/// <summary>nmdbm::Body::eff1.</summary>
	Eff1 Eff1Of( int r, int j )
	{
		Eff1 e;
		e.pos = JointPos( r, j );
		e.m = M34Of( FrameParent( r, j ), e.pos );
		e.child = M34Of( FrameChild( r, j ), e.pos );
		e.damping = Damping( r, j ); e.strength = Strength( r, j );
		e.half = LimHalf( j, 0 ); e.mid = LimMid( j, 0 );
		e.desired = DesiredK( r, j, 0 ); e.actual = ActualK( r, j, 0 );
		return e;
	}
	/// <summary>nmdbm::Body::limb: the knee's parent-side frame and pivot in the hip's child-side frame (both ride on
	/// the thigh, so it's constant).</summary>
	M34 LimbOf( int hip, int knee )
	{
		var toHip = QConj( RageChild( hip ) );
		var q = QMul( toHip, RageParent( knee ) );
		var m = M34Of( q, QRot( toHip, PivotInParent( knee ) - PivotInChild( hip ) ) );
		return m;
	}

	/// <summary>rigid::block: the whole-body frame (the mass-weighted part rotation relative to the zero pose, b up and
	/// c the zero pose's back), the centre of mass, its velocity and the mean angular velocity.</summary>
	// ---- the body cache: what every stage reads of the whole body, computed once per think (the body doesn't change
	// within a think): the block frame, the centre of mass and its velocity, the mean angular velocity, the kinetic
	// energy, each part's link rotation.
	[Buffer( MaxRagdolls * 6 )] public Vector4[] BodyCache;
	[Buffer( MaxRagdolls * Parts )] public Vector4[] LinkCache;
	/// <summary>Fill the body cache from the body view (BPos / BRot / BVel / BAng).</summary>
	void CacheBody( int r )
	{
		M34 m; Vector3 vel, angvel;
		BlockCompute( r, out m, out vel, out angvel );
		int b = r * 6;
		BodyCache[b] = new Vector4( m.a, 0f ); BodyCache[b + 1] = new Vector4( m.b, 0f ); BodyCache[b + 2] = new Vector4( m.c, 0f );
		BodyCache[b + 3] = new Vector4( m.d, 0f ); BodyCache[b + 4] = new Vector4( vel, 0f ); BodyCache[b + 5] = new Vector4( angvel, KineticCompute( r ) );
		for ( int k = 0; k < Parts; k++ ) LinkCache[r * Parts + k] = QMul( PRot( r, k ), LinkLocal( k ) );
		for ( int j = 0; j < Joints; j++ )
		{
			int i = (r * Joints + j) * 3;
			JointCache[i] = QMul( PRot( r, JointParent( j ) ), RageParent( j ) );
			JointCache[i + 1] = QMul( PRot( r, JointChild( j ) ), RageChild( j ) );
			JointCache[i + 2] = new Vector4( JointPosCompute( r, j ), 0f );
		}
	}
	/// <summary>rigid::block (cached: CacheBody).</summary>
	void BlockOf( int r, out M34 m, out Vector3 vel, out Vector3 angvel )
	{
		int b = r * 6;
		m.a = BodyCache[b].xyz; m.b = BodyCache[b + 1].xyz; m.c = BodyCache[b + 2].xyz; m.d = BodyCache[b + 3].xyz;
		vel = BodyCache[b + 4].xyz; angvel = BodyCache[b + 5].xyz;
	}
	void BlockCompute( int r, out M34 m, out Vector3 vel, out Vector3 angvel )
	{
		var s0 = new Vector3( 0f, 0f, 0f ); var s1 = new Vector3( 0f, 0f, 0f ); var s2 = new Vector3( 0f, 0f, 0f );
		var d = new Vector3( 0f, 0f, 0f ); var v = new Vector3( 0f, 0f, 0f ); var w = new Vector3( 0f, 0f, 0f );
		float mass = 0f;
		for ( int k = 0; k < Parts; k++ )
		{
			float mk = PartMass( k );
			var delta = M34Of( QMul( PRot( r, k ), QConj( BindRotation( k ) ) ), new Vector3( 0f, 0f, 0f ) );
			// the rows of the delta rotation, summed by mass
			s0 += new Vector3( delta.a.x, delta.b.x, delta.c.x ) * mk;
			s1 += new Vector3( delta.a.y, delta.b.y, delta.c.y ) * mk;
			s2 += new Vector3( delta.a.z, delta.b.z, delta.c.z ) * mk;
			w += PAng( r, k ) * mk; d += PPos( r, k ) * mk; v += PVel( r, k ) * mk;
			mass += mk;
		}
		s0 = VNorm( s0 ); s1 = VNorm( s1 ); s2 = VNorm( s2 );
		// columns of the normalised rows: the zero pose's up (chart Y) and the zero pose's forward (chart Z), swapped as
		// rigid::block does (b = col(up), c = -col(forward))
		var colUp = new Vector3( s0.y, s1.y, s2.y );
		var colFwd = new Vector3( s0.z, s1.z, s2.z );
		var b = colUp; var c = VNorm( -colFwd );
		var a = VNorm( Vector3.Cross( b, c ) );
		float k1 = 1f / MathF.Max( mass, Kv50 );
		m.a = a; m.b = Vector3.Cross( c, a ); m.c = c; m.d = d * k1;
		vel = v * k1; angvel = w * k1;
	}

	/// <summary>nmdbm::Body::snap: the balancer's view of the body.</summary>
	Snap SnapOf( int r, Vector3 up )
	{
		Snap s;
		Vector3 vel, angvel; M34 m;
		BlockOf( r, out m, out vel, out angvel );
		s.com = m.d; s.vel = vel; s.hvel = Shz( vel, up ); s.angvel = angvel; s.m = m;
		s.leg0 = LegOf( r, 0 ); s.leg1 = LegOf( r, 1 );
		s.spine = Eff3Of( r, Spine0 );
		s.pelvis = PartOf( r, JointParent( HipL ) );
		int l = Touch( r, JointChild( AnkleL ) ), rt = Touch( r, JointChild( AnkleR ) );
		s.flags = ((l & Ki7) << 2) | ((l & Ki1) << Ki1) | (rt & Ki7) | ((rt & Ki1) << 2);
		s.height = 0f;
		return s;
	}
	BodyLeg LegOf( int r, int i )
	{
		BodyLeg leg;
		leg.hip = Eff3Of( r, Hip( i ) );
		leg.thigh = PartOf( r, JointChild( Hip( i ) ) );
		leg.knee = Eff1Of( r, Knee( i ) );
		leg.shin = PartOf( r, JointChild( Knee( i ) ) );
		leg.ankle = Eff3Of( r, Ankle( i ) );
		leg.foot = PartOf( r, JointChild( Ankle( i ) ) );
		leg.limb = LimbOf( Hip( i ), Knee( i ) );
		return leg;
	}
	static BodyLeg SnapLeg( Snap s, int i ) => i == 0 ? s.leg0 : s.leg1;
	static void SetSnapLeg( ref Snap s, int i, BodyLeg leg ) { if ( i == 0 ) s.leg0 = leg; else s.leg1 = leg; }
	/// <summary>The body's centre of mass and its velocity (Ragdoll::com).</summary>
	void ComOf( int r, out Vector3 com, out Vector3 vel ) { com = BodyCache[r * 6 + 3].xyz; vel = BodyCache[r * 6 + 4].xyz; }
	float BodyMass() { float m = 0f; for ( int k = 0; k < Parts; k++ ) m += PartMass( k ); return m; }
	/// <summary>Ragdoll::kinetic: the body's kinetic energy per unit mass, linear plus rotational (each part's average principal inertia, kv579 = 1/3).</summary>
	float KineticOf( int r ) => BodyCache[r * 6 + 5].w;
	float KineticCompute( int r )
	{
		float e = 0f, mass = 0f;
		var solver = Scene.First<Ragdoll>();
		for ( int k = 0; k < Parts; k++ )
		{
			float mk = PartMass( k ); var v = PVel( r, k ); var w = PAng( r, k ); var i = solver.PartInertia[k];
			e += 0.5f * mk * Vector3.Dot( v, v ) + 0.5f * Vector3.Dot( w, w ) * ((i.x + i.y + i.z) * Kv579);
			mass += mk;
		}
		return e / MathF.Max( mass, Kv50 );
	}

	/// <summary>nmdbm::support_at: the signed distance of pc inside the feet's support rectangle (negative outside)
	/// and the support point nearest it.</summary>
	static float SupportAt( Vector3 pc, M34 l, M34 rr, float w, float len, Vector3 up, out Vector3 point )
	{
		var c0 = l.d - l.a * w - l.c * len;
		var c1 = rr.d + rr.a * w - rr.c * len;
		var c2 = rr.d + rr.a * w + rr.c * len;
		var c3 = l.d - l.a * w + l.c * len;
		var n0 = VNorm( Vector3.Cross( c1 - c0, up ) ); var n1 = VNorm( Vector3.Cross( c2 - c1, up ) );
		var n2 = VNorm( Vector3.Cross( c3 - c2, up ) ); var n3 = VNorm( Vector3.Cross( c0 - c3, up ) );
		var d3 = pc - c3; var d1 = pc - c1;
		float a = Vector3.Dot( n2, d3 ), b = Vector3.Dot( n3, d3 ), c = Vector3.Dot( n1, d1 ), e = Vector3.Dot( n0, d1 );
		float dist = MathF.Min( MathF.Min( a, b ), MathF.Min( c, e ) );
		var p = pc + up * Vector3.Dot( up, (l.d + rr.d) * 0.5f - pc );
		point = p;
		if ( dist < 0f )
		{
			int edge = -1;
			Vector3 u = c0, v = c0;
			if ( b < 0f && b < e && b < a ) { u = c3; v = c0; edge = 0; }
			else if ( c < 0f && c < e && c < a ) { u = c2; v = c1; edge = 1; }
			else if ( e < 0f ) { u = c0; v = c1; edge = 2; }
			else if ( a < 0f ) { u = c3; v = c2; edge = 3; }
			if ( edge >= 0 )
			{
				float t = Saturate( Vector3.Dot( p - u, v - u ) / MathF.Max( Vector3.Dot( v - u, v - u ), 1e-12f ) );
				point = u + (v - u) * t;
			}
		}
		return dist;
	}

	// ---- external torques and pushes: nmdbm::oppose_gravity, foot_yaw, stabilise ----------------------------------
	/// <summary>nmdbm::oppose_gravity: per joint with oppose_gravity on, the torque that holds the mass beyond it up
	/// against gravity (aimed at the support point), clamped by the effector's strength; added to PartTorque.</summary>
	void OpposeGravity( int r, Vector3 up )
	{
		const float Ahead = Kv78, Scale = Kv60;
		// the feet on the ground (Character::support: -2 by touch, else a part index, -1 none)
		int downL = -1, downR = -1;
		var sup = CharSupport( r );
		int fL = JointChild( AnkleL ), fR = JointChild( AnkleR );
		if ( sup.x == -2 ) { if ( (Touch( r, fL ) & Ki7) != 0 ) downL = fL; } else if ( sup.x >= 0 ) downL = sup.x;
		if ( sup.y == -2 ) { if ( (Touch( r, fR ) & Ki7) != 0 ) downR = fR; } else if ( sup.y >= 0 ) downR = sup.y;
		int lo = Ki282, hi = -Ki282;
		if ( downL >= 0 ) { lo = Math.Min( lo, downL - Ki0 ); hi = Math.Max( hi, downL - 1 ); }
		if ( downR >= 0 ) { lo = Math.Min( lo, downR - Ki0 ); hi = Math.Max( hi, downR - 1 ); }
		lo = Math.Min( lo, Ki282 ); hi = Math.Max( hi, -Ki282 );
		bool pair = hi > lo + Ki0;
		Vector3 com, comVel; ComOf( r, out com, out comVel );
		var g = up * -Gravity;
		int nFeet = (downL >= 0 ? 1 : 0) + (downR >= 0 ? 1 : 0);
		if ( nFeet > 0 )
		{
			int first = downL >= 0 ? downL : downR, last = downR >= 0 ? downR : downL;
			Vector3 sp;
			SupportAt( com, PartOf( r, first ).m, PartOf( r, last ).m, Kv68, Kv9, up, out sp );
			var dn = VNorm( sp - com );
			g = dn * Vector3.Dot( g, dn );
		}
		else g = new Vector3( 0f, 0f, 0f );
		// m[k] = (mass, mass-weighted position, mass-weighted velocity), gathered toward the pelvis off the support chain
		// and down the support chain toward the feet
		float[] mm = new float[21];
		Vector3[] mp = new Vector3[21];
		Vector3[] mv = new Vector3[21];
		for ( int k = 0; k < Parts; k++ ) { float mk = PartMass( k ); mm[k] = mk; mp[k] = PPos( r, k ) * mk; mv[k] = PVel( r, k ) * mk; }
		for ( int q = 0; q < Joints; q++ )
		{
			int i = Joints - 1 - q;
			if ( i >= lo && i <= hi ) continue;
			int pa = JointParent( i ), ch = JointChild( i );
			mm[pa] += mm[ch]; mp[pa] += mp[ch]; mv[pa] += mv[ch];
		}
		for ( int i = 0; i < Joints; i++ )
		{
			if ( !(i >= lo && i <= hi) ) continue;
			int pa = JointParent( i ), ch = JointChild( i );
			mm[ch] += mm[pa]; mp[ch] += mp[pa]; mv[ch] += mv[pa];
		}
		for ( int i = 0; i < Joints; i++ )
		{
			float og = OpposeGravity( r, i );
			if ( og == 0f ) continue;
			bool chain = i >= lo && i <= hi;
			Vector3 lever, force;
			if ( chain && pair )
			{
				int o = i < lo + Ki0 ? i + Ki0 : i - Ki0;
				int ka = JointParent( i ), kb = JointParent( o );
				float half = (mm[kb] + mm[ka]) * 0.5f;
				var mb = mv[kb] * Ahead + mp[kb];
				var ma = mv[ka] * Ahead + mp[ka];
				var c = ((ma - mb) * 0.5f + mb) / MathF.Max( half, Kv50 );
				var pa = PredictedJoint( r, i, ka, Ahead ); var pb = PredictedJoint( r, o, kb, Ahead );
				var d = pb - pa; var dn = VNorm( d );
				float s = Vector3.Dot( c - pa, dn ) / MathF.Max( Vector3.Dot( d, dn ), 1e-9f );
				var f = g * half;
				lever = d * s + pa - c;
				force = f - dn * Vector3.Dot( f, dn );
			}
			else
			{
				int k = chain ? JointParent( i ) : JointChild( i );
				var ahead = (mv[k] * Ahead + mp[k]) / MathF.Max( mm[k], Kv50 );
				lever = PredictedJoint( r, i, k, Ahead ) - ahead;
				force = g * mm[k];
			}
			var t = Vector3.Cross( lever, force );
			if ( chain ) t = -t;
			float max = og * Strength( r, i ) * Scale;
			if ( Three( i ) )
			{
				t = ClampLength( t, 0f, max );
				if ( i == AnkleL || i == AnkleR )
				{
					var fm = PartOf( r, JointChild( i ) ).m;
					float x = Vector3.Dot( t, fm.a );
					if ( x > max * Kv17 ) t = t - fm.a * (x - max * Kv17);
					float z = Vector3.Dot( t, fm.c );
					float h = max * 0.5f;
					float sz = z > h ? z - h : (z < -h ? z + h : 0f);
					t = t - fm.c * sz;
				}
			}
			else
			{
				var axis = QRot( FrameChild( r, i ), new Vector3( 0f, 0f, 1f ) );
				t = axis * Clamp( Vector3.Dot( axis, t ), -max, max );
			}
			AddPartTorque( r, JointChild( i ), t );
			AddPartTorque( r, JointParent( i ), -t );
		}
	}
	/// <summary>A joint's pivot moved ahead by the velocity part k gives it.</summary>
	Vector3 PredictedJoint( int r, int j, int k, float ahead )
	{
		var p = JointPos( r, j );
		var vp = PVel( r, k ) + Vector3.Cross( PAng( r, k ), p - PPos( r, k ) );
		return p + vp * ahead;
	}

	/// <summary>nmdbm::foot_yaw: a planted foot holds the yaw it landed with (a torque about up on the foot).</summary>
	void FootYaw( int r, Vector3 up, float dt )
	{
		var yaw = CharFootYaw( r );
		for ( int i = 0; i < 2; i++ )
		{
			int k = JointChild( Ankle( i ) );
			int t = Touch( r, k );
			if ( (t & Ki7) == 0 ) continue;
			var m = PartOf( r, k ).m;
			float upright = Vector3.Dot( up, m.b );
			if ( upright <= 0f ) upright = 0f;
			var x = new Vector3( 1f, 0f, 0f );
			var u = -Vector3.Cross( x, up );
			float now = MathF.Atan2( m.c.x, Vector3.Dot( m.c, u ) );
			float yi = i == 0 ? yaw.x : yaw.y;
			if ( (t & Ki1) == 0 ) yi = now;
			float d = now - yi;
			if ( d > 3.14159265f ) d -= 6.28318531f;
			if ( d < -3.14159265f ) d += 6.28318531f;
			float w = Vector3.Dot( PAng( r, k ), up );
			AddPartTorque( r, k, up * ((d * Kv103 - w * Kv31) * upright) / (dt * Kv103) );
			if ( i == 0 ) yaw.x = yi; else yaw.y = yi;
		}
		SetCharFootYaw( r, yaw );
	}

	/// <summary>nmdbm::stabilise: while a foot is planted, a horizontal push between the feet and the pelvis that
	/// steers the predicted centre of mass over the feet (bodyBalance's stayUpright-like helper, Character::stabilise).</summary>
	void Stabilise( int r, Vector3 up, float k, float dt )
	{
		int fL = JointChild( AnkleL ), fR = JointChild( AnkleR );
		if ( (Touch( r, fL ) & Ki95) != Ki7 && (Touch( r, fR ) & Ki95) != Ki7 ) return;
		Vector3 com, vel; ComOf( r, out com, out vel );
		var mid = (PPos( r, fL ) + PPos( r, fR )) * 0.5f;
		var fv = (PVel( r, fL ) + PVel( r, fR )) * 0.5f;
		var d = com - mid;
		float c = Vector3.Dot( VNorm( d ), up );
		if ( c <= 0f ) c = 0f;
		c = c * c;
		float s = c * c * k;
		s = s * s;
		var f = (vel * Kv78 + com - mid) * s + (vel - fv) * (s * Kv283);
		f = Shz( f, up ) * (dt * Kv103);
		AddPartImpulse( r, fL, f * 0.5f );
		AddPartImpulse( r, fR, f * 0.5f );
		AddPartImpulse( r, JointParent( HipL ), -f );
	}
}
