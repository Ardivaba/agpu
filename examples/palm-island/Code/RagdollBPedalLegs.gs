// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmpd.rs: pedalLegs), a reconstruction of GTA IV's Euphoria,
// ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>nmpd::Pedal: the parameters and the behaviour's own state.</summary>
public struct PdState
{
	public float leg_stiffness, radius, angular_speed, pedal_offset, speed_asymmetry;
	public bool back_pedal, adaptive;
	public float drag_multiplier;
	public bool left, right;
	public float radius_variance;
	public int random_seed;
	public float leg_angle_variance, centre_forwards, centre_up;
	public float t, t2, damping, speed0, speed1;
	public Vector3 axis0, axis1, at0, at1, centre0, centre1;
	public bool active;
}

public sealed partial class RagdollBrain
{
	// Store layout: slots 0..3 the message layout (0 legStiffness, 1 radius, 2 angularSpeed, 3 pedalOffset,
	// 4 speedAsymmetry, 5 backPedal, 6 adaptivePedal4Dragging, 7 angSpeedMultiplier4Dragging, 8 pedalLeftLeg,
	// 9 pedalRightLeg, 10 radiusVariance, 11 randomSeed, 12 legAngleVariance, 13 centreForwards, 14 centreUp), 15 t;
	// then t2, damping, speeds, axes, the pedal points and their centres, active.
	const int PdSlots = 11;
	[Buffer( MaxRagdolls * PdSlots )] public Vector4[] PdStore;
	PdState LoadPd( int r )
	{
		PdState s;
		int o = r * PdSlots;
		var a = PdStore[o]; s.leg_stiffness = a.x; s.radius = a.y; s.angular_speed = a.z; s.pedal_offset = a.w;
		a = PdStore[o + 1]; s.speed_asymmetry = a.x; s.back_pedal = On( a.y ); s.adaptive = On( a.z ); s.drag_multiplier = a.w;
		a = PdStore[o + 2]; s.left = On( a.x ); s.right = On( a.y ); s.radius_variance = a.z; s.random_seed = (int)MathF.Round( a.w );
		a = PdStore[o + 3]; s.leg_angle_variance = a.x; s.centre_forwards = a.y; s.centre_up = a.z; s.t = a.w;
		a = PdStore[o + 4]; s.t2 = a.x; s.damping = a.y; s.speed0 = a.z; s.speed1 = a.w;
		a = PdStore[o + 5]; s.axis0 = a.xyz; s.active = On( a.w );
		s.axis1 = PdStore[o + 6].xyz; s.at0 = PdStore[o + 7].xyz; s.at1 = PdStore[o + 8].xyz;
		s.centre0 = PdStore[o + 9].xyz; s.centre1 = PdStore[o + 10].xyz;
		return s;
	}
	void StorePd( int r, PdState s )
	{
		int o = r * PdSlots;
		PdStore[o] = new Vector4( s.leg_stiffness, s.radius, s.angular_speed, s.pedal_offset );
		PdStore[o + 1] = new Vector4( s.speed_asymmetry, B( s.back_pedal ), B( s.adaptive ), s.drag_multiplier );
		PdStore[o + 2] = new Vector4( B( s.left ), B( s.right ), s.radius_variance, (float)s.random_seed );
		PdStore[o + 3] = new Vector4( s.leg_angle_variance, s.centre_forwards, s.centre_up, s.t );
		PdStore[o + 4] = new Vector4( s.t2, s.damping, s.speed0, s.speed1 );
		PdStore[o + 5] = new Vector4( s.axis0, B( s.active ) );
		PdStore[o + 6] = new Vector4( s.axis1, 0f ); PdStore[o + 7] = new Vector4( s.at0, 0f ); PdStore[o + 8] = new Vector4( s.at1, 0f );
		PdStore[o + 9] = new Vector4( s.centre0, 0f ); PdStore[o + 10] = new Vector4( s.centre1, 0f );
	}
	/// <summary>Pedal::default.</summary>
	static PdState PdDefault()
	{
		PdState s;
		s.radius = Kv17; s.radius_variance = Kv116; s.random_seed = Ki203; s.pedal_offset = Kv9; s.leg_stiffness = Kv31; s.angular_speed = Kv31;
		s.speed_asymmetry = Kv65; s.leg_angle_variance = 0.5f; s.drag_multiplier = Kv24; s.centre_forwards = 0f; s.centre_up = 0f;
		s.left = true; s.right = true; s.back_pedal = false; s.adaptive = false; s.t = 0f; s.t2 = 0f; s.damping = 0.5f; s.speed0 = 0f; s.speed1 = 0f;
		s.axis0 = new Vector3( 0f, 0f, 0f ); s.axis1 = s.axis0; s.at0 = s.axis0; s.at1 = s.axis0; s.centre0 = s.axis0; s.centre1 = s.axis0; s.active = false;
		return s;
	}
	bool PdActive( int r ) => On( PdStore[r * PdSlots + 5].w );

	/// <summary>Pedal::stiffness.</summary>
	void PdStiffness( int r, PdState s )
	{
		for ( int i = 2; i < Ki1; i++ )
		{
			var l = LimbOf4( i );
			EffSetStiffness( r, l.e1, s.leg_stiffness, s.damping, -1f );
			EffSetStiffness( r, l.e2, s.leg_stiffness, s.damping, -1f );
			EffSetStiffness( r, l.e3, s.leg_stiffness * Kv12, s.damping, -1f );
		}
	}
	/// <summary>Pedal::speeds.</summary>
	static void PdSpeeds( ref PdState s, float w, float agent )
	{
		float a = (Noise01( s.t, agent, s.t2 ) - 0.5f) * 2f;
		float b = (Noise01( s.t2, agent, s.t ) - 0.5f) * 2f;
		float sa = a * s.speed_asymmetry + w, sb = b * s.speed_asymmetry + w;
		s.speed0 = sa < 0f ? Kv60 : sa;
		s.speed1 = sb < 0f ? Kv60 : sb;
	}
	/// <summary>Pedal::centres: each pedal circle's centre in its hip's joint frame.</summary>
	void PdCentres( int r, NmCtx c, ref PdState s )
	{
		float rr = s.radius + (Noise01( s.t + Kv31, s.t2, ChAgent ) - 0.5f) * s.radius_variance - Kv523;
		var p = PartOf( r, 0 ).m;
		for ( int i = 0; i < 2; i++ )
		{
			float k = i == 0 ? -s.pedal_offset - s.centre_up : s.pedal_offset - s.centre_up;
			var m = Eff3Of( r, LimbOf4( i + 2 ).e1 ).m;
			var v = p.c * -s.centre_forwards + p.a * rr;
			var ce = c.up * k + new Vector3( Vector3.Dot( m.a, v ), Vector3.Dot( m.b, v ), Vector3.Dot( m.c, v ) );
			if ( i == 0 ) s.centre0 = ce; else s.centre1 = ce;
		}
	}
	/// <summary>Pedal::activate (on the stored parameters).</summary>
	void PdActivate( int r, NmCtx c )
	{
		var s = LoadPd( r );
		if ( s.active ) return;
		s.active = true;
		s.t = Kv221 * CharRandom( r );
		s.t2 = Kv221 * CharRandom( r );
		s.radius = Clamp( s.radius, 0f, Kv10 );
		PdCentres( r, c, ref s );
		s.axis0 = new Vector3( 0f, -1f, 0f ); s.axis1 = s.axis0;   // Vec3::NEG_Y in the hip joint's own frame
		PdSpeeds( ref s, s.angular_speed, ChAgent );
		var n = -PartOf( r, 0 ).m.c;
		var l = LimbOf4( Ki0 );
		var foot = PartOf( r, l.p3 ).m.d - MPoint( Eff3Of( r, l.e1 ).m, s.centre1 );
		float rad = Vector3.Dot( foot, n ) >= 0f ? s.radius : -s.radius;
		s.at0 = new Vector3( rad, 0f, 0f ); s.at1 = new Vector3( -rad, 0f, 0f );
		PdStiffness( r, s );
		StorePd( r, s );
	}
	/// <summary>Pedal::deactivate.</summary>
	void PdDeactivate( int r )
	{
		if ( PdActive( r ) ) StorePd( r, PdDefault() );
	}

	/// <summary>Pedal::tick: each foot follows a point turning on a circle around its centre (leg IK).</summary>
	void PdTick( int r, NmCtx c, float dt )
	{
		var s = LoadPd( r );
		if ( !s.active ) return;
		s.t += dt;
		PdStiffness( r, s );
		PdCentres( r, c, ref s );
		bool back = s.back_pedal, legL = s.left, legR = s.right;
		float w = s.angular_speed;
		if ( s.adaptive )
		{
			var sp = PartOf( r, Ki22 );
			var v = sp.v;
			w = Clamp( MathF.Sqrt( v.x * v.x + (v.y * v.y + v.z * v.z) ) / s.radius * s.drag_multiplier, 0f, Kv201 );
			if ( Vector3.Dot( Vector3.Cross( VNorm( v ), c.up ), sp.m.b ) > 0f ) back = !s.back_pedal;
			if ( Vector3.Dot( c.up, sp.m.a ) < -Kv116 ) { legL = false; legR = false; }
		}
		PdSpeeds( ref s, w, ChAgent );
		for ( int i = 0; i < 2; i++ )
		{
			if ( !(i == 0 ? legL : legR) ) continue;
			float yaw = (Noise01( ChAgent, s.t * 0.5f, s.t2 ) - 0.5f) * s.leg_angle_variance;
			float h = (i == 0 ? s.speed0 : s.speed1) * dt * 0.5f;
			float sn = MathF.Sin( h ), co = MathF.Cos( h );
			var axis = i == 0 ? s.axis0 : s.axis1;
			var q = new Vector4( axis * sn, co );
			var at = i == 0 ? s.at0 : s.at1;
			at = back ? QRotInv( q, at ) : QRot( q, at );
			if ( i == 0 ) s.at0 = at; else s.at1 = at;
			var l = LimbOf4( i + 2 );
			var t = MPoint( Eff3Of( r, l.e1 ).m, at + (i == 0 ? s.centre0 : s.centre1) );
			float side = i == 0 ? 1f : -1f;
			LimbIkW( r, l.e1, l.e2, l.p0, l.p3, t, yaw, 0f, side, -1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f, 1f, true );
		}
		StorePd( r, s );
	}
}
