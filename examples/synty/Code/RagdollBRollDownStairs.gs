// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmrds.rs: rollDownStairs), a reconstruction of GTA IV's
// Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>nmrds::RollDownStairs: the parameters and the behaviour's own state.</summary>
public struct RdsState
{
	public float stiffness, damping, forcemag, asymmetry, asymmetrical_legs, use_arm_to_slow_down, arm_reach_amount;
	public bool use_zero_pose, spin_when_in_air;
	public float leg_push, arm_reach_length, stiffness_decay_time, stiffness_decay_target;
	public bool use_custom_roll_dir;
	public float z_axis_spin_reduction;
	public Vector3 custom_roll_dir;
	public bool helper_only;
	public float mass;
	public Vector3 dir, sum;
	public float t, slope;
	public bool active;
}

public sealed partial class RagdollBrain
{
	// The message layout (MsgRollDownStairs params, float slots): 0 stiffness, 1 damping, 2 forcemag, 3 asymmetry,
	// 4 asymmetricalLegs, 5 m_useArmToSlowDown, 6 m_armReachAmount, 7 useZeroPose, 8 spinWhenInAir, 9 m_legPush,
	// 10 armReachLength, 11 stiffnessDecayTime, 12 stiffnessDecayTarget, 13 useCustomRollDir, 14 zAxisSpinReduction,
	// 15..17 customRollDir. The store adds 18 helper_only, 19 mass, then dir/t, sum/slope, active.
	public const int RdsMsgFloats = 18;
	const int RdsSlots = 8;
	[Buffer( MaxRagdolls * RdsSlots )] public Vector4[] RdsStore;
	static float V4C( Vector4 v, int c ) => c == 0 ? v.x : (c == 1 ? v.y : (c == 2 ? v.z : v.w));
	static Vector4 V4Set( Vector4 v, int c, float x ) { if ( c == 0 ) v.x = x; else if ( c == 1 ) v.y = x; else if ( c == 2 ) v.z = x; else v.w = x; return v; }

	RdsState LoadRds( int r )
	{
		RdsState s;
		var a = RdsStore[r * RdsSlots]; s.stiffness = a.x; s.damping = a.y; s.forcemag = a.z; s.asymmetry = a.w;
		a = RdsStore[r * RdsSlots + 1]; s.asymmetrical_legs = a.x; s.use_arm_to_slow_down = a.y; s.arm_reach_amount = a.z; s.use_zero_pose = On( a.w );
		a = RdsStore[r * RdsSlots + 2]; s.spin_when_in_air = On( a.x ); s.leg_push = a.y; s.arm_reach_length = a.z; s.stiffness_decay_time = a.w;
		a = RdsStore[r * RdsSlots + 3]; s.stiffness_decay_target = a.x; s.use_custom_roll_dir = On( a.y ); s.z_axis_spin_reduction = a.z; float cx = a.w;
		a = RdsStore[r * RdsSlots + 4]; s.custom_roll_dir = new Vector3( cx, a.x, a.y ); s.helper_only = On( a.z ); s.mass = a.w;
		a = RdsStore[r * RdsSlots + 5]; s.dir = a.xyz; s.t = a.w;
		a = RdsStore[r * RdsSlots + 6]; s.sum = a.xyz; s.slope = a.w;
		s.active = On( RdsStore[r * RdsSlots + 7].x );
		return s;
	}
	void StoreRds( int r, RdsState s )
	{
		RdsStore[r * RdsSlots] = new Vector4( s.stiffness, s.damping, s.forcemag, s.asymmetry );
		RdsStore[r * RdsSlots + 1] = new Vector4( s.asymmetrical_legs, s.use_arm_to_slow_down, s.arm_reach_amount, B( s.use_zero_pose ) );
		RdsStore[r * RdsSlots + 2] = new Vector4( B( s.spin_when_in_air ), s.leg_push, s.arm_reach_length, s.stiffness_decay_time );
		RdsStore[r * RdsSlots + 3] = new Vector4( s.stiffness_decay_target, B( s.use_custom_roll_dir ), s.z_axis_spin_reduction, s.custom_roll_dir.x );
		RdsStore[r * RdsSlots + 4] = new Vector4( s.custom_roll_dir.y, s.custom_roll_dir.z, B( s.helper_only ), s.mass );
		RdsStore[r * RdsSlots + 5] = new Vector4( s.dir, s.t );
		RdsStore[r * RdsSlots + 6] = new Vector4( s.sum, s.slope );
		RdsStore[r * RdsSlots + 7] = new Vector4( B( s.active ), 0f, 0f, 0f );
	}
	/// <summary>RollDownStairs::default.</summary>
	static RdsState RdsDefault()
	{
		RdsState s;
		s.stiffness = Kv117; s.damping = Kv179; s.forcemag = Kv132; s.asymmetry = 0f; s.asymmetrical_legs = 0f;
		s.use_arm_to_slow_down = -Kv192; s.arm_reach_amount = Kv179; s.use_zero_pose = false; s.spin_when_in_air = false;
		s.leg_push = 1f; s.arm_reach_length = Kv116; s.stiffness_decay_time = -1f; s.stiffness_decay_target = Kv137;
		s.use_custom_roll_dir = false; s.z_axis_spin_reduction = 0f; s.custom_roll_dir = new Vector3( 0f, 0f, 0f ); s.helper_only = false;
		s.mass = -1f; s.dir = s.custom_roll_dir; s.sum = s.custom_roll_dir; s.t = 0f; s.slope = 0f; s.active = false;
		return s;
	}
	bool RdsActive( int r ) => On( RdsStore[r * RdsSlots + 7].x );

	/// <summary>rollDownStairs' safe_normalize.</summary>
	static Vector3 RdsSafeNormalize( Vector3 v )
	{
		float m = MathF.Max( MathF.Abs( v.x ), MathF.Max( MathF.Abs( v.y ), MathF.Abs( v.z ) ) );
		return m > Kv4 ? VNorm( v ) : new Vector3( 0f, 0f, 0f );
	}

	/// <summary>RollDownStairs::activate (on the stored parameters; the rollUp helper unless helper_only).</summary>
	void RdsActivate( int r, NmCtx c )
	{
		var s = LoadRds( r );
		if ( s.active ) return;
		s.active = true;
		if ( !s.helper_only )
		{
			var ru = LoadRu( r );
			ru.use_arm_to_slow_down = s.use_arm_to_slow_down; ru.arm_reach_amount = s.arm_reach_amount; ru.stiffness = s.stiffness;
			ru.leg_push = s.leg_push; ru.arm_reach_length = s.arm_reach_length; ru.asymmetrical_legs = s.asymmetrical_legs;
			StoreRu( r, ru );
			RuActivate( r );
		}
		SetStiffnessMask( r, s.stiffness, s.damping, MaskFb, -1f );
		s.dir = RdsSafeNormalize( s.use_custom_roll_dir ? s.custom_roll_dir : c.vel );
		s.slope = SafeAsin( Clamp( Vector3.Dot( s.dir, c.up ), -1f, 1f ) );
		s.sum = -c.up;
		s.t = 0f;
		if ( s.mass < 0f ) s.mass = BodyMass();
		StoreRds( r, s );
	}
	/// <summary>RollDownStairs::deactivate: the rollUp too.</summary>
	void RdsDeactivate( int r )
	{
		if ( !RdsActive( r ) ) return;
		RuDeactivate( r );
		StoreRds( r, RdsDefault() );
	}

	/// <summary>RollDownStairs::tick.</summary>
	void RdsTick( int r, NmCtx c, float dt )
	{
		var s = LoadRds( r );
		if ( !s.active ) return;
		s.t += dt;
		if ( !s.helper_only && s.stiffness_decay_time > 0f )
		{
			float k = MathF.Min( s.t / s.stiffness_decay_time, 1f );
			SetStiffnessMask( r, (1f - k) * s.stiffness + s.stiffness_decay_target * k, s.damping, MaskFb, -1f );
		}
		s.sum = RdsSafeNormalize( s.sum + c.vel );
		s.dir = RdsSafeNormalize( s.use_custom_roll_dir ? s.custom_roll_dir : s.sum );
		s.sum *= Kv64;
		s.slope = SafeAsin( Clamp( Vector3.Dot( s.dir, c.up ), -1f, 1f ) );
		if ( s.use_zero_pose && !s.helper_only )
		{
			float k = -Clamp( c.angvel.Length, 0f, Kv31 ) * Kv78 + 1f;
			for ( int j = 0; j < Joints; j++ ) EffBlendToZero( r, j, k );
		}
		StoreRds( r, s );
		RdsRollForce( r, c, s );
	}

	/// <summary>RollDownStairs::roll_force: the torque that keeps the body rolling down the slope.</summary>
	void RdsRollForce( int r, NmCtx c, RdsState s )
	{
		bool touching = DollCollidedAny( r );
		var w = c.angvel; var up = c.up;
		float spin = w.Length, speed = c.vel.Length;
		float fwd = Clamp( -spin * Kv140 + speed, -1f, 1f );
		Vector3 axis;
		if ( MathF.Abs( s.slope ) > Kv179 && !s.use_custom_roll_dir ) axis = spin > 0.5f ? -RdsSafeNormalize( w - up * Vector3.Dot( up, w ) ) : c.m.a;
		else axis = RdsSafeNormalize( Vector3.Cross( s.dir, up ) );
		float f = -Kv79 * s.forcemag;
		if ( !touching && s.spin_when_in_air )
		{
			touching = true;
			f = (1f - Clamp( spin * Kv78, 0f, 1f )) * f * Kv9;
		}
		float k = Clamp( MathF.Abs( fwd ) * (1f / s.mass) * f, -2f, 2f );
		if ( fwd > 0f && speed > 0.5f && touching )
		{
			OutTorque( r, 0, axis * (PartMass( 0 ) * k * Kv31) );
			OutTorque( r, Ki22, axis * (PartMass( Ki22 ) * k * Kv31) );
			OutTorque( r, Ki23, axis * (PartMass( Ki23 ) * k * Kv31) );
			OutTorque( r, Ki104, axis * (PartMass( Ki104 ) * k * Kv31) );
			OutTorque( r, Ki81, axis * (PartMass( Ki81 ) * k * Kv31) );
			if ( s.z_axis_spin_reduction > 0f ) CfSpinReduction( r, c, s.z_axis_spin_reduction );
		}
	}
}
