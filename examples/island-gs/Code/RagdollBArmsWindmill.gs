// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmaw.rs: armsWindmillAdaptive), a reconstruction of GTA IV's
// Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>nmaw::Windmill: the parameters and the behaviour's own state.</summary>
public struct AwState
{
	public float body_stiffness, arm_stiffness, period, amplitude, phase;
	public bool disable_on_impact;
	public float t;
	public Vector4 elbow0, elbow1;   // (lo, hi, min, rate) per arm
	public bool active, hit0, hit1, going0, going1;
}

public sealed partial class RagdollBrain
{
	const int AwSlots = 5;
	[Buffer( MaxRagdolls * AwSlots )] public Vector4[] AwStore;
	AwState LoadAw( int r )
	{
		AwState s;
		var a = AwStore[r * AwSlots]; s.body_stiffness = a.x; s.arm_stiffness = a.y; s.period = a.z; s.amplitude = a.w;
		a = AwStore[r * AwSlots + 1]; s.phase = a.x; s.disable_on_impact = On( a.y ); s.t = a.z; s.active = On( a.w );
		s.elbow0 = AwStore[r * AwSlots + 2]; s.elbow1 = AwStore[r * AwSlots + 3];
		a = AwStore[r * AwSlots + 4]; s.hit0 = On( a.x ); s.hit1 = On( a.y ); s.going0 = On( a.z ); s.going1 = On( a.w );
		return s;
	}
	void StoreAw( int r, AwState s )
	{
		AwStore[r * AwSlots] = new Vector4( s.body_stiffness, s.arm_stiffness, s.period, s.amplitude );
		AwStore[r * AwSlots + 1] = new Vector4( s.phase, B( s.disable_on_impact ), s.t, B( s.active ) );
		AwStore[r * AwSlots + 2] = s.elbow0; AwStore[r * AwSlots + 3] = s.elbow1;
		AwStore[r * AwSlots + 4] = new Vector4( B( s.hit0 ), B( s.hit1 ), B( s.going0 ), B( s.going1 ) );
	}
	/// <summary>Windmill::default.</summary>
	static AwState AwDefault()
	{
		AwState s;
		s.body_stiffness = Kv117; s.arm_stiffness = Kv202; s.period = 1f; s.amplitude = Kv119; s.phase = 0f; s.disable_on_impact = true;
		s.t = 0f; s.elbow0 = new Vector4( 0f, 0f, 0f, 0f ); s.elbow1 = s.elbow0; s.active = false;
		s.hit0 = false; s.hit1 = false; s.going0 = false; s.going1 = false;
		return s;
	}
	bool AwActive( int r ) => On( AwStore[r * AwSlots + 1].w );

	/// <summary>Windmill::stiffness.</summary>
	void AwStiffness( int r, AwState s )
	{
		SetStiffnessMask( r, s.body_stiffness, 0.5f, MaskUb, -1f );
		SetStiffnessMask( r, s.arm_stiffness, 1f, MaskUa, -1f );
	}
	/// <summary>Windmill::activate (on the stored parameters).</summary>
	void AwActivate( int r )
	{
		var s = LoadAw( r );
		if ( s.active ) return;
		s.active = true;
		s.t = Kv221 * CharRandom( r );
		var l0 = EffLimits( LimbOf4( 0 ).e2, 0 ); var l1 = EffLimits( LimbOf4( 1 ).e2, 0 );
		s.elbow0 = new Vector4( l0.x, l0.y, Kv222, Kv30 );
		s.elbow1 = new Vector4( l1.x, l1.y, Kv222, Kv30 );
		s.hit0 = false; s.hit1 = false; s.going0 = true; s.going1 = true;
		AwStiffness( r, s );
		StoreAw( r, s );
	}
	/// <summary>Windmill::deactivate.</summary>
	void AwDeactivate( int r )
	{
		if ( AwActive( r ) ) StoreAw( r, AwDefault() );
	}

	/// <summary>Windmill::tick: the arms circle (a spin-aware direction), the elbows straighten, the spine sways.</summary>
	void AwTick( int r, NmCtx c, float dt )
	{
		var s = LoadAw( r );
		if ( !s.active ) return;
		if ( s.disable_on_impact && !s.hit0 && DollCollided( r, LimbOf4( 0 ).p3 ) ) s.hit0 = true;
		if ( s.disable_on_impact && s.hit0 ) s.going0 = false;
		if ( s.disable_on_impact && !s.hit1 && DollCollided( r, LimbOf4( 1 ).p3 ) ) s.hit1 = true;
		if ( s.disable_on_impact && s.hit1 ) s.going1 = false;
		if ( !s.going0 && !s.going1 )
		{
			for ( int j = 0; j < Joints; j++ ) { SetStrength( r, j, Strength( r, j ) * Kv223 ); SetDamping( r, j, Damping( r, j ) * Kv223 ); }
			StoreAw( r, s );
			return;
		}
		AwStiffness( r, s );
		s.t += dt;
		float w = 6.28318531f / s.period * (Vector3.Dot( c.angvel, c.m.a ) >= 0f ? -1f : 1f);
		float x = w * s.t;
		float amp = s.amplitude;
		for ( int i = 0; i < 2; i++ )
		{
			if ( !(i == 0 ? s.going0 : s.going1) ) continue;
			float at = i == 0 ? x : s.phase + x;
			var l = LimbOf4( i );
			float sn = MathF.Sin( at ), co = MathF.Cos( at );
			SetDesiredK( r, l.e0, 0, -((sn * Kv18 + Kv17) * amp) );
			SetDesiredK( r, l.e0, 1, amp * co - Kv9 );
			SetDesiredK( r, l.e1, 0, -(amp * sn) - Kv24 );
			SetDesiredK( r, l.e1, 1, amp * co );
			var e = i == 0 ? s.elbow0 : s.elbow1;
			float now = ActualK( r, l.e2, 0 );
			if ( now < e.z ) SetDesiredK( r, l.e2, 0, Clamp( e.w * dt + now, e.x, e.y ) );
		}
		float sx = MathF.Sin( x );
		for ( int q = 0; q < 4; q++ ) SetDesired( r, SpineJ( q ), new Vector3( 0f, 0f, sx * Kv116 * Kv17 ) );
		SetDesiredK( r, Neck0, 2, sx * -Kv24 );
		StoreAw( r, s );
	}
}
