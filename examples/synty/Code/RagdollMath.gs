// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/artic.rs, rigid.rs, ragdoll.rs), a reconstruction of GTA IV's
// Euphoria, ported to the GPU in G#. See docs/ragdoll-port.md.
using static Sandbox.Gpu.Glsl;

/// <summary>A 3x3 matrix as three rows (Delirium's [Vec3; 3]: rigid::ldot multiplies rows by a vector).</summary>
public struct Mat3R
{
	public Vector3 r0;
	public Vector3 r1;
	public Vector3 r2;
}

/// <summary>artic::Sym: a symmetric spatial inertia (or its inverse) as three 3x3 blocks a, b, d.</summary>
public struct Sym6
{
	public Mat3R a;
	public Mat3R b;
	public Mat3R d;
}

/// <summary>artic::P2: a spatial pair, (force, torque) going in and (angular, linear) velocity coming out.</summary>
public struct Pair6
{
	public Vector3 a;
	public Vector3 b;
}

/// <summary>artic::Side3: a ball joint's projection across the joint.</summary>
public struct Side3
{
	public Mat3R a;
	public Mat3R t;
	public Mat3R dm;
	public Mat3R g;
	public Mat3R h;
}

/// <summary>artic::Side1: a hinge's projection across the joint.</summary>
public struct Side1
{
	public Vector3 v0;
	public Vector3 v1;
	public float c;
	public float dd;
}

/// <summary>rigid::Link: a part's rows, centre, mass and velocities.</summary>
public struct Link6
{
	public Mat3R r;
	public Vector3 d;
	public float m;
	public Vector3 v;
	public Vector3 w;
}

/// <summary>rigid::Swing: a ball joint's swing (axis s, angle theta) and twist about the bisector.</summary>
public struct SwingSt
{
	public Mat3R pr;
	public Vector3 s;
	public float theta;
	public Vector3 bis;
	public Vector3 across;
	public float k;
	public float twist;
}

/// <summary>rigid::JointConst plus the joint's kind and limits (ragdoll.rs Joint).</summary>
public struct JointK
{
	public Mat3R pm;
	public Vector3 pa;
	public Vector3 ca;
	public Mat3R cm;
	public bool hinge;
	public float lean0;
	public float lean1;
	public float twist;
	public float lo;
	public float hi;
	public float stiff;
	public int mode;
	public int parent;
}

/// <summary>Delirium's math (artic.rs, rigid.rs, ragdoll.rs helpers), exactly as the reference writes it, in f32.</summary>
public static class Dm
{
	public const float MaxF = 3.4028235e38f;
	const float Kv3 = 3.4028234663852886e+38f;   // kv!(3): the reciprocal of zero
	const float Kv4 = 1e-7f;                      // kv!(4): ldl pivot floor (relative)
	const float Kv70 = 1e-10f;                    // kv!(70)
	const float Kv250 = 1e-8f;                    // kv!(250)
	const float Kv574 = 0.00001f;                 // kv!(574): solve3 tolerance

	public static Mat3R M( Vector3 a, Vector3 b, Vector3 c ) { var m = new Mat3R(); m.r0 = a; m.r1 = b; m.r2 = c; return m; }
	public static Mat3R Zero() => M( Vector3.Zero, Vector3.Zero, Vector3.Zero );
	public static Mat3R Eye() => M( new Vector3( 1f, 0f, 0f ), new Vector3( 0f, 1f, 0f ), new Vector3( 0f, 0f, 1f ) );
	public static Pair6 P( Vector3 a, Vector3 b ) { var p = new Pair6(); p.a = a; p.b = b; return p; }
	public static Pair6 P0() => P( Vector3.Zero, Vector3.Zero );
	public static Pair6 PAdd( Pair6 x, Pair6 y ) => P( x.a + y.a, x.b + y.b );
	public static Pair6 PSub( Pair6 x, Pair6 y ) => P( x.a - y.a, x.b - y.b );
	public static bool PZero( Pair6 x ) => x.a.x == 0f && x.a.y == 0f && x.a.z == 0f && x.b.x == 0f && x.b.y == 0f && x.b.z == 0f;
	public static float Comp( Vector3 v, int i ) => i == 0 ? v.x : (i == 1 ? v.y : v.z);
	public static Vector3 SetComp( Vector3 v, int i, float x ) { if ( i == 0 ) v.x = x; else if ( i == 1 ) v.y = x; else v.z = x; return v; }
	public static Vector3 Row( Mat3R m, int i ) => i == 0 ? m.r0 : (i == 1 ? m.r1 : m.r2);
	public static float MaxAbs( Vector3 v ) => max( max( abs( v.x ), abs( v.y ) ), abs( v.z ) );
	public static float MaxEl( Vector3 v ) => max( max( v.x, v.y ), v.z );

	// ---- rigid.rs row algebra
	public static Vector3 Ldot( Mat3R l, Vector3 v ) => new Vector3( dot( l.r0, v ), dot( l.r1, v ), dot( l.r2, v ) );
	public static Vector3 RowMul( Vector3 r, Mat3R j ) => j.r0 * r.x + j.r1 * r.y + j.r2 * r.z;
	public static Mat3R RowsMul( Mat3R l, Mat3R j ) => M( RowMul( l.r0, j ), RowMul( l.r1, j ), RowMul( l.r2, j ) );
	public static Vector3 Col0( Mat3R m ) => new Vector3( m.r0.x, m.r1.x, m.r2.x );
	public static Vector3 Col1( Mat3R m ) => new Vector3( m.r0.y, m.r1.y, m.r2.y );
	public static Vector3 Col2( Mat3R m ) => new Vector3( m.r0.z, m.r1.z, m.r2.z );
	public static Vector3 Col( Mat3R m, int k ) => k == 0 ? Col0( m ) : (k == 1 ? Col1( m ) : Col2( m ));
	public static Mat3R Cols( Mat3R m ) => M( Col0( m ), Col1( m ), Col2( m ) );
	/// <summary>artic::dcols: (v . col0, v . col1, v . col2), the transpose times v.</summary>
	public static Vector3 Dcols( Mat3R m, Vector3 v ) => m.r0 * v.x + m.r1 * v.y + m.r2 * v.z;
	public static Mat3R Add( Mat3R a, Mat3R b ) => M( a.r0 + b.r0, a.r1 + b.r1, a.r2 + b.r2 );
	public static Mat3R Sub( Mat3R a, Mat3R b ) => M( a.r0 - b.r0, a.r1 - b.r1, a.r2 - b.r2 );
	public static Mat3R Neg( Mat3R a ) => M( a.r0 * -1f, a.r1 * -1f, a.r2 * -1f );
	public static Mat3R AddDiag( Mat3R m, float s ) => M( m.r0 + new Vector3( s, 0f, 0f ), m.r1 + new Vector3( 0f, s, 0f ), m.r2 + new Vector3( 0f, 0f, s ) );
	/// <summary>artic::ex: the rows e_i x v (the cross-product matrix of v).</summary>
	public static Mat3R Ex( Vector3 v ) => M( new Vector3( 0f, -v.z, v.y ), new Vector3( v.z, 0f, -v.x ), new Vector3( -v.y, v.x, 0f ) );
	public static float Tr( Mat3R m ) => (m.r2.z + m.r1.y) + m.r0.x;
	/// <summary>pass1's row(v, u): rows v_i * u.</summary>
	public static Mat3R Outer( Vector3 v, Vector3 u ) => M( u * v.x, u * v.y, u * v.z );

	/// <summary>artic::inverse3: the inverse of a symmetric 3x3 from its lower triangle.</summary>
	public static Mat3R Inverse3( Mat3R m )
	{
		float a00 = m.r0.x, a10 = m.r1.x, a11 = m.r1.y, a20 = m.r2.x, a21 = m.r2.y, a22 = m.r2.z;
		float f5 = a00 * a22 - a20 * a20;
		float f8 = a20 * a21 - a10 * a22;
		float f7 = a10 * a21 - a20 * a11;
		float f6 = a10 * a20 - a00 * a21;
		float f13 = a10 * f8;
		float f12 = a11 * a22 - a21 * a21;
		float f9 = a00 * a11 - a10 * a10;
		float det = a20 * f7 + (a00 * f12 + f13);
		float inv = det == 0f ? Kv3 : 1f / det;
		return M( new Vector3( inv * f12, inv * f8, inv * f7 ), new Vector3( inv * f8, inv * f5, inv * f6 ), new Vector3( inv * f7, inv * f6, inv * f9 ) );
	}

	/// <summary>artic::ldl_inverse: an LDL^T inverse with pivots floored at trace * kv!(4).</summary>
	public static Mat3R LdlInverse( Mat3R m )
	{
		float a00 = m.r0.x, a10 = m.r1.x, a11 = m.r1.y, a20 = m.r2.x, a21 = m.r2.y, a22 = m.r2.z;
		float eps = ((a11 + a22) + a00) * Kv4;
		float d0 = eps - a00 >= 0f ? eps : a00;
		float i0 = 1f / d0;
		float l10 = a10 * i0, l20 = a20 * i0;
		float d1r = a11 - a10 * l10;
		float c21 = a21 - a10 * l20;
		float c22 = a22 - a20 * l20;
		float d1 = eps - d1r >= 0f ? eps : d1r;
		float i1 = 1f / d1;
		float l21 = i1 * c21;
		float f7 = i1 * l10;
		float d2r = c22 - l21 * c21;
		float f4 = f7 * l10;
		float f9 = l21 * l10 - l20;
		float d2 = eps - d2r >= 0f ? eps : d2r;
		float i2 = 1f / d2;
		float f11 = i2 * l21;
		float f12 = f9 * i2;
		float o12 = -f11;
		float o11 = i1 - o12 * l21;
		float o01 = -(f12 * l21) - f7;
		float o00 = f12 * f9 + f4 + i0;
		return M( new Vector3( o00, o01, f12 ), new Vector3( o01, o11, o12 ), new Vector3( f12, o12, i2 ) );
	}

	/// <summary>A general 3x3 inverse (glam's Mat3::inverse, which soft_limits uses through DMat3).</summary>
	public static Mat3R InverseGeneral( Mat3R m )
	{
		var c0 = cross( m.r1, m.r2 );
		var c1 = cross( m.r2, m.r0 );
		var c2 = cross( m.r0, m.r1 );
		float det = dot( m.r0, c0 );
		float inv = det == 0f ? 0f : 1f / det;
		return Cols( M( c0 * inv, c1 * inv, c2 * inv ) );
	}

	// ---- artic.rs: spatial inertias
	public static Sym6 S( Mat3R a, Mat3R b, Mat3R d ) { var s = new Sym6(); s.a = a; s.b = b; s.d = d; return s; }
	public static Sym6 SymAdd( Sym6 x, Sym6 o ) => S( Add( x.a, o.a ), Add( x.b, o.b ), Add( x.d, o.d ) );
	/// <summary>Sym::neg_add: o - x.</summary>
	public static Sym6 SymNegAdd( Sym6 x, Sym6 o ) => S( Sub( o.a, x.a ), Sub( o.b, x.b ), Sub( o.d, x.d ) );
	/// <summary>Sym::answer / momentum: (b^T f + a t, b t + d f).</summary>
	public static Pair6 SymAnswer( Sym6 s, Pair6 x ) => P( Dcols( s.b, x.a ) + Ldot( s.a, x.b ), Ldot( s.b, x.b ) + Ldot( s.d, x.a ) );
	/// <summary>Sym::point: the point response c^T a c + b c + (b c)^T + d of a point r.</summary>
	public static Mat3R SymPoint( Sym6 s, Vector3 r )
	{
		var c = Ex( r );
		var n = RowsMul( Cols( c ), RowsMul( s.a, c ) );
		var p = RowsMul( s.b, c );
		return Add( Add( Add( n, p ), Cols( p ) ), s.d );
	}

	/// <summary>artic::link_sym: a part's spatial inertia about the root (x relative to the root).</summary>
	public static Sym6 LinkSym( Mat3R r, Vector3 x, float m, Vector3 inertia )
	{
		var b = Ex( x * m );
		var i0 = inertia * r.r0; var i1 = inertia * r.r1; var i2 = inertia * r.r2;
		var mm = M( new Vector3( dot( i0, r.r0 ), dot( i0, r.r1 ), dot( i0, r.r2 ) ), new Vector3( dot( i1, r.r0 ), dot( i1, r.r1 ), dot( i1, r.r2 ) ),
			new Vector3( dot( i2, r.r0 ), dot( i2, r.r1 ), dot( i2, r.r2 ) ) );
		var d = Sub( mm, RowsMul( Ex( x ), b ) );
		return S( M( new Vector3( m, 0f, 0f ), new Vector3( 0f, m, 0f ), new Vector3( 0f, 0f, m ) ), b, d );
	}

	/// <summary>artic::invert: the inverse of a spatial inertia by its Schur complement.</summary>
	public static Sym6 Invert( Sym6 m )
	{
		var dinv = Inverse3( m.d );
		var w = RowsMul( Cols( m.b ), dinv );
		var x = RowsMul( w, m.b );
		var s = Sub( m.a, x );
		var sinv = LdlInverse( s );
		var yb = RowsMul( sinv, w );
		var z = Add( RowsMul( m.b, yb ), Eye() );
		return S( RowsMul( dinv, z ), Neg( yb ), sinv );
	}

	/// <summary>artic::across3 (arm given when hasArm).</summary>
	public static Side3 Across3( Sym6 i, Vector3 p, float s, bool hasArm, float armIn, float kv5, out float armOut )
	{
		var c = Ex( p );
		var n = Neg( c );
		var t = Add( RowsMul( n, i.a ), i.b );
		var u = RowsMul( t, c );
		var cb = M( Ldot( i.b, c.r0 ), Ldot( i.b, c.r1 ), Ldot( i.b, c.r2 ) );
		var dm = Add( Sub( u, cb ), i.d );
		var side = new Side3();
		side.a = i.a; side.t = t; side.dm = dm; side.g = Zero(); side.h = Zero();
		if ( s == 1f ) { armOut = hasArm ? armIn : MaxF; return side; }
		float tr = Tr( dm );
		float arm = hasArm ? armIn : ((tr / (1f - s)) * s) * (1f / kv5);
		var reg = AddDiag( dm, arm );
		var inv = Inverse3( reg );
		side.h = RowsMul( inv, dm );
		side.g = RowsMul( inv, t );
		armOut = arm;
		return side;
	}

	public static Sym6 FreePass( Vector3 p, Mat3R a )
	{
		var c = Ex( p );
		var b = RowsMul( c, a );
		return S( a, b, Neg( RowsMul( b, c ) ) );
	}

	/// <summary>artic::pass3: what a ball joint passes to its parent.</summary>
	public static Sym6 Pass3( Side3 side, Vector3 p, float s, int mode )
	{
		var a = Add( Neg( RowsMul( Cols( side.t ), side.g ) ), side.a );
		if ( s == 0f && mode != 1 && mode != 3 ) return FreePass( p, a );
		var k = Ex( p * -1f );
		var y = RowsMul( Neg( k ), a );
		var w = RowsMul( side.dm, side.g );
		var z = Sub( side.t, w );
		var b = Add( y, z );
		var e = RowsMul( b, k );
		var f = M( Ldot( z, k.r0 ), Ldot( z, k.r1 ), Ldot( z, k.r2 ) );
		var q = RowsMul( side.dm, side.h );
		var d = Add( Sub( e, f ), Sub( side.dm, q ) );
		return S( a, b, d );
	}

	/// <summary>artic::across1 (child dd given when hasChild).</summary>
	public static Side1 Across1( Sym6 i, Vector3 a, Vector3 n, float s, bool hasChild, float dc )
	{
		var side = new Side1();
		side.v0 = Dcols( i.b, a ) + Ldot( i.a, n );
		side.v1 = Ldot( i.b, n ) + Ldot( i.d, a );
		side.dd = dot( side.v1, a ) + dot( side.v0, n );
		float one = 1f - s;
		if ( hasChild ) side.c = one * (1f / (one * side.dd + s * dc));
		else side.c = one * (side.dd == 0f ? MaxF : 1f / side.dd);
		return side;
	}

	public static Sym6 Pass1( Side1 side, Sym6 i )
	{
		var u = side.v0 * side.c;
		var w = side.v1 * side.c;
		return SymNegAdd( S( Outer( side.v0, u ), Outer( side.v1, u ), Outer( side.v1, w ) ), i );
	}

	public static Pair6 Project3( Mat3R g, Mat3R h, Vector3 p, Pair6 x )
	{
		var tau = x.b + cross( x.a, p );
		var y = Ldot( g, tau ) + Ldot( h, x.a );
		var o0 = x.a - y;
		return P( o0, tau + cross( p, o0 ) );
	}

	public static Pair6 Bias3( Mat3R g, Mat3R h, Vector3 p, Pair6 x )
	{
		var tau = x.b + cross( x.a, p );
		var u = tau - Dcols( h, tau );
		var o0 = x.a - Dcols( g, tau );
		return P( o0, u + cross( p, o0 ) );
	}

	public static Pair6 Project1( Vector3 v0, Vector3 v1, float c, Vector3 a, Vector3 n, Pair6 x )
	{
		float q = dot( x.b, v0 ) + dot( x.a, v1 );
		float y = -(q * c);
		return P( a * y + x.a, n * y + x.b );
	}

	public static Pair6 Bias1( Vector3 v0, Vector3 v1, float c, Vector3 a, Vector3 n, Pair6 x )
	{
		float q = dot( x.b, a ) + dot( x.a, n );
		float y = -(q * c);
		return P( v0 * y + x.a, v1 * y + x.b );
	}

	/// <summary>artic::at_point: the velocity of the point r under the spatial velocity (w, l).</summary>
	public static Vector3 AtPoint( Pair6 wl, Vector3 r ) => wl.b + cross( wl.a, r );

	/// <summary>artic::frame_k: a point response in the contact frame f (rows).</summary>
	public static Mat3R FrameK( Mat3R kp, Mat3R f )
	{
		var g = RowsMul( f, Cols( kp ) );
		return M( new Vector3( dot( g.r0, f.r0 ), dot( g.r1, f.r0 ), dot( g.r2, f.r0 ) ), new Vector3( dot( g.r0, f.r1 ), dot( g.r1, f.r1 ), dot( g.r2, f.r1 ) ),
			new Vector3( dot( g.r0, f.r2 ), dot( g.r1, f.r2 ), dot( g.r2, f.r2 ) ) );
	}

	// ---- rigid.rs
	public static Vector3 Vnorm( Vector3 v ) { float n = dot( v, v ); return n > 0f ? v * (1f / sqrt( n )) : Vector3.Zero; }
	public static Vector3 Perp( Vector3 v )
	{
		bool small = !(v.x > 0.5f || v.x < -0.5f || v.y > 0.5f || v.y < -0.5f);
		return Vnorm( small ? new Vector3( 0f, v.z, -v.y ) : new Vector3( v.y, -v.x, 0f ) );
	}

	public static Mat3R TurnRows( float c, float s, Vector3 a )
	{
		float t = 1f - c;
		float xt = a.x * t, zyt = a.z * a.y * t;
		return M( new Vector3( a.x * a.x * t + c, a.y * xt - a.z * s, a.y * s + a.z * xt ),
			new Vector3( a.z * s + a.y * xt, a.y * a.y * t + c, zyt - a.x * s ),
			new Vector3( a.z * xt - a.y * s, a.x * s + zyt, a.z * a.z * t + c ) );
	}

	/// <summary>rigid::arc: the rows turning a onto b (identity when parallel).</summary>
	public static Mat3R Arc( Vector3 a, Vector3 b )
	{
		var c = cross( a, b );
		float n2 = dot( c, c );
		if ( !(n2 >= Kv70) ) return Eye();
		float sl = sqrt( n2 );
		float x = dot( b, b ) * dot( a, a );
		float r = x > 0f ? 1f / sqrt( x ) : Kv3;
		return TurnRows( dot( b, a ) * r, r * sl, c * (1f / sl) );
	}

	public static Vector3 HingeAxis( JointK j, Link6 c ) => Ldot( c.r, Col2( j.cm ) );

	public static float HingeAbout( JointK j, Link6 p, Link6 c, Vector3 axis )
	{
		var pu = Ldot( p.r, Col0( j.pm ) );
		var cv = Ldot( c.r, Col0( j.cm ) );
		var w = cross( axis, pu );
		float x = dot( pu, cv ), y = dot( w, cv );
		return x == 0f && y == 0f ? 0f : atan( y, x );
	}

	public static float Hinge( JointK j, Link6 p, Link6 c ) => HingeAbout( j, p, c, HingeAxis( j, c ) );

	public static Vector3 Pos( JointK j, Link6 c ) => Ldot( c.r, j.ca ) + c.d;

	/// <summary>rigid::swing3.</summary>
	public static SwingSt Swing3( JointK j, Link6 p, Link6 c )
	{
		var st = new SwingSt();
		st.pr = RowsMul( p.r, j.pm );
		var t = Ldot( c.r, Col2( j.cm ) );
		var pz = Col2( st.pr );
		var s = cross( pz, t );
		float n2 = dot( s, s );
		var u = Ldot( c.r, Col0( j.cm ) );
		if ( n2 < Kv70 )
		{
			st.s = Perp( pz );
			st.twist = atan( dot( u, Col1( st.pr ) ), dot( u, Col0( st.pr ) ) );
			st.theta = 0f; st.bis = pz; st.across = cross( st.s, pz ); st.k = 1f;
			return st;
		}
		float len = sqrt( n2 );
		st.s = s * (1f / len);
		st.theta = atan( len, dot( pz, t ) );
		var b = pz + t;
		float hh = length( b );
		if ( abs( hh ) < Kv70 ) { st.bis = pz; st.across = cross( st.s, pz ); st.k = 1f; st.twist = 0f; return st; }
		st.k = 2f / hh;
		st.bis = b * (st.k * 0.5f);
		st.across = cross( st.s, st.bis );
		float ub = dot( st.bis, u ), uq = dot( st.across, u );
		float cs = cos( st.theta ), sn = sin( st.theta );
		var u2 = u + st.bis * (sn * uq + cs * ub - ub);
		var u3 = u2 + st.across * (cs * uq - sn * ub - uq);
		float x = dot( u3, Col0( st.pr ) ), y = dot( u3, Col1( st.pr ) );
		st.twist = x == 0f && y == 0f ? 0f : atan( y, x );
		return st;
	}

	// ---- quaternions and rows
	public static Mat3R RowsFromQuat( Vector4 q )
	{
		float x = q.x, y = q.y, z = q.z, w = q.w;
		return M( new Vector3( 1f - 2f * (y * y + z * z), 2f * (x * y - w * z), 2f * (x * z + w * y) ),
			new Vector3( 2f * (x * y + w * z), 1f - 2f * (x * x + z * z), 2f * (y * z - w * x) ),
			new Vector3( 2f * (x * z - w * y), 2f * (y * z + w * x), 1f - 2f * (x * x + y * y) ) );
	}

	/// <summary>Body::set_r: the quaternion of the rows (normalised).</summary>
	public static Vector4 QuatFromRows( Mat3R m )
	{
		float m00 = m.r0.x, m01 = m.r0.y, m02 = m.r0.z, m10 = m.r1.x, m11 = m.r1.y, m12 = m.r1.z, m20 = m.r2.x, m21 = m.r2.y, m22 = m.r2.z;
		float tr = m00 + m11 + m22;
		Vector4 q;
		if ( tr > 0f ) { float s = sqrt( tr + 1f ) * 2f; q = new Vector4( (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25f * s ); }
		else if ( m00 > m11 && m00 > m22 ) { float s = sqrt( 1f + m00 - m11 - m22 ) * 2f; q = new Vector4( 0.25f * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s ); }
		else if ( m11 > m22 ) { float s = sqrt( 1f + m11 - m00 - m22 ) * 2f; q = new Vector4( (m01 + m10) / s, 0.25f * s, (m12 + m21) / s, (m02 - m20) / s ); }
		else { float s = sqrt( 1f + m22 - m00 - m11 ) * 2f; q = new Vector4( (m02 + m20) / s, (m12 + m21) / s, 0.25f * s, (m10 - m01) / s ); }
		float l = length( q );
		return l > 1e-12f ? q * (1f / l) : new Vector4( 0f, 0f, 0f, 1f );
	}

	public static Vector4 QMul( Vector4 a, Vector4 b ) => new Vector4(
		a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
		a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
		a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
		a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z );
	public static Vector4 QConj( Vector4 q ) => new Vector4( -q.x, -q.y, -q.z, q.w );
	public static Vector3 QRot( Vector4 q, Vector3 v ) { var u = q.xyz; return v + cross( u, cross( u, v ) + v * q.w ) * 2f; }
	public static Vector4 QNorm( Vector4 q ) { float l = length( q ); return l > 1e-8f ? q * (1f / l) : new Vector4( 0f, 0f, 0f, 1f ); }
	/// <summary>Quat::to_scaled_axis of the shortest arc (ragdoll.rs short()).</summary>
	public static Vector3 ScaledAxis( Vector4 e )
	{
		if ( e.w < 0f ) e = e * -1f;
		float s = length( e.xyz );
		if ( s < 1e-9f ) return Vector3.Zero;
		return e.xyz * (2f * atan( s, e.w ) / s);
	}

	/// <summary>ragdoll::frame: the contact frame rows [n, t, n x t].</summary>
	public static Mat3R FrameN( Vector3 n )
	{
		var t = Vnorm( abs( n.x ) >= abs( n.y ) ? new Vector3( -n.z, 0f, n.x ) : new Vector3( 0f, n.z, -n.y ) );
		return M( n, t, cross( n, t ) );
	}

	/// <summary>ragdoll::solve3: a robust solve of the 3x3 with rows r0..r2 (rank-deficient cases by least squares).</summary>
	public static Vector3 Solve3( Mat3R a, Vector3 b )
	{
		var r0 = a.r0; var r1 = a.r1; var r2 = a.r2;
		float big = max( max( MaxAbs( r0 ), MaxAbs( r1 ) ), MaxAbs( r2 ) );
		if ( big < Kv250 ) return Vector3.Zero;
		int row = MaxAbs( r0 ) == big ? 0 : (MaxAbs( r1 ) == big ? 1 : 2);
		var rr = Row( a, row );
		int col = abs( rr.x ) == big ? 0 : (abs( rr.y ) == big ? 1 : 2);
		var c1 = new Vector3( r1.y * r2.z - r1.z * r2.y, -r1.x * r2.z + r2.x * r1.z, r1.x * r2.y - r2.x * r1.y );
		var c2 = new Vector3( -r0.y * r2.z + r0.z * r2.y, r0.x * r2.z - r0.z * r2.x, -r0.x * r2.y + r0.y * r2.x );
		var c0 = new Vector3( r0.y * r1.z - r0.z * r1.y, -r0.x * r1.z + r0.z * r1.x, r0.x * r1.y - r0.y * r1.x );
		var rowmax = new Vector3( MaxAbs( c1 ), MaxAbs( c2 ), MaxAbs( c0 ) );
		float top = MaxEl( rowmax );
		float det = c1.y * r0.y + (r0.x * c1.x + c1.z * r0.z);
		float tol = big * Kv574;
		float t3 = tol * tol * tol, tm = top * tol;
		float thr = t3 - tm >= 0f ? t3 : tm;
		if ( !(abs( det ) > thr && Comp( rowmax, (row + 1) % 3 ) > tol * tol && Comp( rowmax, (row + 2) % 3 ) > tol * tol) )
		{
			if ( top > tol * tol )
			{
				int at = rowmax.x == top ? 0 : (rowmax.y == top ? 1 : 2);
				var n = at == 0 ? c1 : (at == 1 ? c2 : c0);
				float rm = Comp( rowmax, at );
				int bigN = abs( n.x ) == rm ? 0 : (abs( n.y ) == rm ? 1 : 2);
				float bn = n.x * b.x + (b.y * n.y + b.z * n.z), nn = n.x * n.x + (n.y * n.y + n.z * n.z);
				var bb = b - n * (bn / nn);
				int p = (at + 1) % 3, q = (at + 2) % 3, j = (bigN + 1) % 3, k = (bigN + 2) % 3;
				var rp = Row( a, p ); var rq = Row( a, q );
				float mqk = Comp( rq, k ), mpj = Comp( rp, j ), mqj = Comp( rq, j ), mpk = Comp( rp, k );
				float d = 1f / (mqk * mpj - mqj * mpk);
				var x = Vector3.Zero;
				x = SetComp( x, p, (mqk * Comp( bb, j ) - mqj * Comp( bb, k )) * d );
				x = SetComp( x, q, -((mpk * Comp( bb, j ) - mpj * Comp( bb, k )) * d) );
				var cj = Col( a, j ); var ck = Col( a, k );
				var w = new Vector3( ck.y * cj.z - ck.z * cj.y, ck.z * cj.x - ck.x * cj.z, ck.x * cj.y - ck.y * cj.x ) * -1f;
				float xw = w.x * x.x + (x.y * w.y + x.z * w.z), ww = w.x * w.x + (w.y * w.y + w.z * w.z);
				return x - w * (xw / ww);
			}
			float lam = (rr.y * b.y + (b.x * rr.x + rr.z * b.z)) / (rr.y * rr.y + (rr.z * rr.z + rr.x * rr.x));
			var cc = Col( a, col );
			float mu = Comp( rr * lam, col ) / (cc.x * cc.x + (cc.z * cc.z + cc.y * cc.y));
			return cc * mu;
		}
		float rd = 1f / det;
		return new Vector3( dot( c1, b ) * rd, dot( c2, b ) * rd, dot( c0, b ) * rd );
	}

	/// <summary>ragdoll::nearest: the closest points of two segments.</summary>
	public static void Nearest( Vector3 a0, Vector3 a1, Vector3 b0, Vector3 b1, out Vector3 pa, out Vector3 pb )
	{
		const float Kv76 = 1e-9f;
		var d1 = a1 - a0; var d2 = b1 - b0; var rr = a0 - b0;
		float a = dot( d1, d1 ), e = dot( d2, d2 ), f = dot( d2, rr );
		float c = dot( d1, rr ), bb = dot( d1, d2 );
		float den = a * e - bb * bb;
		float s = den > Kv76 ? clamp( (bb * f - c * e) / den, 0f, 1f ) : 0f;
		float t = e > Kv76 ? (bb * s + f) / e : 0f;
		if ( t < 0f ) { t = 0f; s = a > Kv76 ? clamp( -c / a, 0f, 1f ) : 0f; }
		else if ( t > 1f ) { t = 1f; s = a > Kv76 ? clamp( (bb - c) / a, 0f, 1f ) : 0f; }
		pa = a0 + d1 * s;
		pb = b0 + d2 * t;
	}

	/// <summary>ragdoll::self_box: a part's box swept from its last frame (axes rows w, centre wt) to now.</summary>
	public static void SelfBox( Mat3R w, Vector3 wt, Mat3R l, Vector3 lt, Vector3 h, out Vector3 centre, out Vector3 half )
	{
		var c0 = new Vector3( dot( l.r0, w.r0 ), dot( l.r1, w.r0 ), dot( l.r2, w.r0 ) );
		var c1 = new Vector3( dot( l.r0, w.r1 ), dot( l.r1, w.r1 ), dot( l.r2, w.r1 ) );
		var c2 = new Vector3( dot( l.r0, w.r2 ), dot( l.r1, w.r2 ), dot( l.r2, w.r2 ) );
		var reach = new Vector3( dot( abs( c0 ), h ), dot( abs( c1 ), h ), dot( abs( c2 ), h ) );
		var t = Ldot( w, lt - wt );
		var hi = max( h, t + reach );
		var lo = min( h * -1f, t - reach );
		var mid = (lo + hi) * 0.5f;
		centre = w.r0 * mid.x + w.r1 * mid.y + w.r2 * mid.z + wt;
		half = hi - mid;
	}

	/// <summary>ragdoll::self_boxes_meet: the 15-axis separating test of two boxes (axes rows ra / rb).</summary>
	public static bool SelfBoxesMeet( Mat3R ra, Vector3 ca, Vector3 ha, Mat3R rb, Vector3 cb, Vector3 hb )
	{
		const float Kv50 = 0.000001f;
		var m = M( Ldot( rb, ra.r0 ), Ldot( rb, ra.r1 ), Ldot( rb, ra.r2 ) );
		var d = Ldot( m, Ldot( rb, ca - cb ) );
		var e = M( abs( m.r0 ) + new Vector3( Kv50, Kv50, Kv50 ), abs( m.r1 ) + new Vector3( Kv50, Kv50, Kv50 ), abs( m.r2 ) + new Vector3( Kv50, Kv50, Kv50 ) );
		var nd = d * -1f;
		for ( int i = 0; i < 3; i++ ) if ( !(Comp( ha, i ) + dot( Row( e, i ), hb ) > abs( Comp( d, i ) )) ) return false;
		for ( int j = 0; j < 3; j++ ) if ( !(Comp( hb, j ) + dot( Col( e, j ), ha ) > abs( dot( Col( m, j ), nd ) )) ) return false;
		var q0 = new Vector3( 0f, ha.z, ha.y ); var q1 = new Vector3( ha.z, 0f, ha.x ); var q2 = new Vector3( ha.y, ha.x, 0f );
		var w0 = new Vector3( 0f, nd.z, -nd.y ); var w1 = new Vector3( -nd.z, 0f, nd.x ); var w2 = new Vector3( nd.y, -nd.x, 0f );
		var p1 = new Vector3( 0f, hb.z, hb.y ); var p2 = new Vector3( hb.z, 0f, hb.x ); var p3 = new Vector3( hb.y, hb.x, 0f );
		for ( int i2 = 0; i2 < 3; i2++ )
		{
			var ei = Row( e, i2 );
			var qi = i2 == 0 ? q0 : (i2 == 1 ? q1 : q2);
			var wi = i2 == 0 ? w0 : (i2 == 1 ? w1 : w2);
			for ( int j2 = 0; j2 < 3; j2++ )
			{
				float k = Comp( p3, j2 ) * ei.z + (Comp( p2, j2 ) * ei.y + Comp( p1, j2 ) * ei.x);
				if ( !(k + dot( Col( e, j2 ), qi ) > abs( dot( Col( m, j2 ), wi ) )) ) return false;
			}
		}
		return true;
	}
}
