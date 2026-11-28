// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmshot.rs: Ctx; extras_fall.rs / extras_held.rs: weight, flat,
// travel, facing, spring, pos, windmill), a reconstruction of GTA IV's Euphoria, ported to the GPU.

/// <summary>nmshot::Ctx as the extras read it: the body's snapshot (com, vel, angvel from the block), the character's up
/// when the context was made, and whether the balancer failed this think.</summary>
public struct XCtx
{
	public Vector3 com, vel, angvel, up;
	public bool dbmFailed;
}

/// <summary>
/// The helpers the extras share. Delirium's world is Z up with the character facing -Y; the chart is Y up and facing +Z
/// (Delirium (x, y, z) is chart (x, z, -y)). So Vec3::Z is WorldUp(), `v.truncate()` / `Vec3::new(v.x, v.y, 0)` is v
/// without its up component, `.z` is the height along up, and Delirium's -Y (the default "ahead") is chart +Z.
/// </summary>
public sealed partial class RagdollBrain
{
	/// <summary>nmshot::Ctx::new: Body::snap(ch.up) gives com, vel, angvel (rigid::block); dbm_failed is the balancer's
	/// loss this think.</summary>
	XCtx XCtxOf( int r )
	{
		XCtx c;
		M34 m; Vector3 v, w;
		BlockOf( r, out m, out v, out w );
		c.com = m.d; c.vel = v; c.angvel = w;
		c.up = CharUp( r );
		c.dbmFailed = AS( r, 6 ).w > 0.5f;
		return c;
	}
	/// <summary>Delirium's -Y as a chart vector (the zero pose's ahead).</summary>
	static Vector3 XAheadAxis() => new Vector3( 0f, 0f, 1f );
	static float XHeight( Vector3 v ) => Vector3.Dot( v, WorldUp() );
	static Vector3 XWithHeight( Vector3 v, float h ) => Sat( v, WorldUp(), h );
	/// <summary>v.truncate().length(): the length without the up component.</summary>
	static float XHLen( Vector3 v ) => Shz( v, WorldUp() ).Length;
	/// <summary>extras_fall::flat: horizontal and normalised (zero stays zero).</summary>
	static Vector3 XFlat( Vector3 v ) => VNorm( Shz( v, WorldUp() ) );
	/// <summary>Vec3::new(v.x, v.y, 0): v without its up component.</summary>
	static Vector3 XHoriz( Vector3 v ) => Shz( v, WorldUp() );
	static Vector3 XNormOr( Vector3 v, Vector3 d ) { float n = Vector3.Dot( v, v ); return n > 0f ? v * (1f / MathF.Sqrt( n )) : d; }
	static Vector3 XClampMax( Vector3 v, float max ) => XClampLen( v, max );
	/// <summary>f32::signum (0 counts as +1).</summary>
	static float XSignum( float x ) => x < 0f ? -1f : 1f;
	/// <summary>The body's weight (doll.mass() * kv115).</summary>
	float XWeight( int r ) => BodyMass() * Kv115;
	Vector3 XPos( int r, int k ) => PPos( r, k );
	/// <summary>Ragdoll::collided(&amp;[k]): touch &amp; kv95 == kv7 (a contact this step).</summary>
	bool XTouched( int r, int k ) => (Touch( r, k ) & Ki95) == Ki7;
	bool XTouchedAny( int r ) { for ( int k = 0; k < Parts; k++ ) if ( XTouched( r, k ) ) return true; return false; }
	/// <summary>extras_fall::travel: the way he's going (horizontal velocity) when he moves faster than kv116, else d.</summary>
	static Vector3 XTravel( XCtx c, Vector3 d ) => XHLen( c.vel ) > Kv116 ? XFlat( c.vel ) : XFlat( d );
	/// <summary>extras_fall's facing: flat((part(clavicle L + 1) - part(clavicle R + 1)) x Z).</summary>
	Vector3 XFwdOf( int r ) => XFlat( Vector3.Cross( XPos( r, ClavL + 1 ) - XPos( r, ClavR + 1 ), WorldUp() ) );
	/// <summary>extras_held::facing: the same across the clavicles, with the character's up.</summary>
	Vector3 XFacing( int r )
	{
		var up = VNorm( CharUp( r ) );
		var f = Vector3.Cross( XPos( r, ClavL + 1 ) - XPos( r, ClavR + 1 ), up );
		return VNorm( f - up * Vector3.Dot( f, up ) );
	}
	/// <summary>extras_held::spring: a capped spring-damper force pulling the part to a point.</summary>
	void XSpring( int r, int part, Vector3 to, float k, float d, float cap )
	{
		var f = (to - XPos( r, part )) * k - PVel( r, part ) * d;
		AddPartForce( r, part, XClampMax( f, cap ) );
	}
	/// <summary>extras_fall::windmill: both shoulders circle (lean1 by sin, lean2 by cos), the elbows bent kv24.</summary>
	void XWindmill( int r, float t, float amp )
	{
		for ( int i = 0; i < 2; i++ )
		{
			float ph = t + (float)i * 6.28318531f * 0.5f;
			SetRelative( r, ShoulderOf( i ), 0, amp * MathF.Sin( ph ) );
			SetRelative( r, ShoulderOf( i ), 1, amp * MathF.Cos( ph ) );
			SetRelative( r, ElbowOf( i ), 0, -Kv24 );
		}
	}
	/// <summary>Character::limits(j)[k] in effector space: k 0..5 = lean1 lo, hi, lean2 lo, hi, twist lo, hi.</summary>
	float XLimit( int j, int k ) { var l = EffLimits( j, k / 2 ); return (k & 1) == 0 ? l.x : l.y; }
	/// <summary>glam's Quat::to_scaled_axis (the angle 2 acos w, not folded to the short way).</summary>
	static Vector3 XScaledAxis( Vector4 q )
	{
		float w = Clamp( q.w, -1f, 1f );
		float s = MathF.Sqrt( MathF.Max( 1f - w * w, 0f ) );
		if ( s < 1e-6f ) return new Vector3( 0f, 0f, 0f );
		return q.xyz * (2f * MathF.Acos( w ) / s);
	}
	/// <summary>extras_held::short_turn: the rotation vector of q the short way.</summary>
	static Vector3 XShortTurn( Vector4 q ) => XScaledAxis( q.w < 0f ? -q : q );
	/// <summary>glam's Quat::slerp.</summary>
	static Vector4 XSlerp( Vector4 a, Vector4 b, float t )
	{
		float d = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
		if ( d < 0f ) { b = -b; d = -d; }
		if ( d > 0.9995f ) return QNorm( a + (b - a) * t );
		float th = MathF.Acos( d );
		float s = 1f / MathF.Sin( th );
		return QNorm( a * (MathF.Sin( (1f - t) * th ) * s) + b * (MathF.Sin( t * th ) * s) );
	}
	static Vector3 XLerp( Vector3 a, Vector3 b, float t ) => a + (b - a) * t;
	/// <summary>v == Vec3::ZERO.</summary>
	static bool XZero( Vector3 v ) => v.x == 0f && v.y == 0f && v.z == 0f;
}
