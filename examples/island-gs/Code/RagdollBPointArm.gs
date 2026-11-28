// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmpa.rs: pointArm, share, swing), a reconstruction of GTA IV's
// Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>nmpa::PointArmParams.</summary>
public struct PaParams
{
	public Vector3 target;
	public float twist, arm_straightness, arm_stiffness, arm_damping;
	public int instance_index;
	public float point_swing_limit;
	public bool use_left_arm, use_zero_pose_when_not_pointing;
}

public sealed partial class RagdollBrain
{
	// Store layout: the message layout (0..2 target, 3 twist, 4 armStraightness, 5 armStiffness, 6 armDamping,
	// 7 instanceIndex, 8 pointSwingLimit, 9 useLeftArm, 10 useZeroPoseWhenNotPointing), 11 reach, then active, pointing.
	const int PaSlots = 4;
	[Buffer( MaxRagdolls * PaSlots )] public Vector4[] PaStore;
	PaParams LoadPa( int r )
	{
		PaParams p;
		var a = PaStore[r * PaSlots]; p.target = a.xyz; p.twist = a.w;
		a = PaStore[r * PaSlots + 1]; p.arm_straightness = a.x; p.arm_stiffness = a.y; p.arm_damping = a.z; p.instance_index = (int)MathF.Round( a.w );
		a = PaStore[r * PaSlots + 2]; p.point_swing_limit = a.x; p.use_left_arm = On( a.y ); p.use_zero_pose_when_not_pointing = On( a.z );
		return p;
	}
	void StorePa( int r, PaParams p )
	{
		PaStore[r * PaSlots] = new Vector4( p.target, p.twist );
		PaStore[r * PaSlots + 1] = new Vector4( p.arm_straightness, p.arm_stiffness, p.arm_damping, (float)p.instance_index );
		var a = PaStore[r * PaSlots + 2];
		PaStore[r * PaSlots + 2] = new Vector4( p.point_swing_limit, B( p.use_left_arm ), B( p.use_zero_pose_when_not_pointing ), a.w );
	}
	float PaReach( int r ) => PaStore[r * PaSlots + 2].w;
	bool PaActive( int r ) => On( PaStore[r * PaSlots + 3].x );
	bool PaPointing( int r ) => On( PaStore[r * PaSlots + 3].y );
	void SetPaFlags( int r, bool active, bool pointing ) { PaStore[r * PaSlots + 3] = new Vector4( B( active ), B( pointing ), 0f, 0f ); }
	/// <summary>PointArmParams::default.</summary>
	static PaParams PaDefaults()
	{
		PaParams p;
		p.target = new Vector3( 0f, 0f, 0f ); p.twist = Kv24; p.arm_straightness = Kv20; p.arm_stiffness = Kv30; p.arm_damping = 1f;
		p.instance_index = -1; p.point_swing_limit = Kv12; p.use_left_arm = false; p.use_zero_pose_when_not_pointing = false;
		return p;
	}
	/// <summary>PointArm::default.</summary>
	void PaReset( int r )
	{
		StorePa( r, PaDefaults() );
		var a = PaStore[r * PaSlots + 2]; a.w = Kv74; PaStore[r * PaSlots + 2] = a;
		SetPaFlags( r, false, false );
	}

	/// <summary>nmpa::swing: how far the effector's leans are toward their ellipse (1 at the limit).</summary>
	float PaSwing( int r, int j )
	{
		var l0 = EffLimits( j, 0 ); var l1 = EffLimits( j, 1 );
		var d = Desired( r, j );
		float m0 = (l0.x + l0.y) * 0.5f, h0 = (l0.y - l0.x) * 0.5f;
		float m1 = (l1.x + l1.y) * 0.5f, h1 = (l1.y - l1.x) * 0.5f;
		float u = (d.x - m0) / h0, v = (d.y - m1) / h1;
		return MathF.Sqrt( u * u + v * v );
	}
	/// <summary>nmpa::share: the clavicle and shoulder split the arm's lean by their ranges.</summary>
	void PaShare( int r, int clav, int shoulder )
	{
		var now = Actual( r, clav );
		for ( int k = 0; k < 2; k++ )
		{
			var cl = EffLimits( clav, k ); var sl = EffLimits( shoulder, k );
			float t = V4C( new Vector4( now, 0f ), k ) + DesiredK( r, shoulder, k );
			float ci = t >= 0f ? cl.y : cl.x, si = t >= 0f ? sl.y : sl.x;
			float s = 1f / (ci + si);
			SetDesiredK( r, clav, k, ci * s * t );
			SetDesiredK( r, shoulder, k, si * s * t );
		}
	}

	/// <summary>PointArm::activate.</summary>
	void PaActivate( int r, PaParams p )
	{
		StorePa( r, p );
		if ( !PaActive( r ) ) SetPaFlags( r, true, true );
	}
	/// <summary>PointArm::deactivate.</summary>
	void PaDeactivate( int r ) { SetPaFlags( r, false, PaPointing( r ) ); }

	/// <summary>PointArm::tick: the arm aims at the target (IK), with the wrist and clavicle following.</summary>
	void PaTick( int r, NmCtx c )
	{
		if ( !PaActive( r ) ) return;
		var p = LoadPa( r );
		bool pointing = PaPointing( r );
		var l = LimbOf4( p.use_left_arm ? 0 : 1 );
		float side = p.use_left_arm ? 1f : -1f;
		int mask = p.use_left_arm ? MaskUl : MaskUr;
		var at = JointPos( r, l.e1 );
		var t = VNorm( p.target - at ) * PaReach( r ) * p.arm_straightness + at;
		var clav = Desired( r, l.e0 ); var sh = Desired( r, l.e1 );
		SetStiffnessMask( r, p.arm_stiffness, p.arm_damping, mask, -1f );
		LimbIk( r, l.e1, l.e2, l.p0, l.p3, t, p.twist, 1f, side, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
		PaShare( r, l.e0, l.e1 );
		float s = PaSwing( r, l.e0 );
		if ( !pointing && s < p.point_swing_limit - Kv78 ) pointing = true;
		if ( pointing && s > p.point_swing_limit + Kv78 ) pointing = false;
		if ( pointing )
		{
			SetOpposeGravity( r, l.e0, 1f ); SetOpposeGravity( r, l.e1, 1f ); SetOpposeGravity( r, l.e2, 1f ); SetOpposeGravity( r, l.e3, 1f );
			SetDesired( r, l.e3, new Vector3( 0f, 0f, 0f ) );
			SetMuscleStiffness( r, l.e0, Kv12 );
			SetMuscleStiffness( r, l.e1, 0.5f );
			SetMuscleStiffness( r, l.e2, 0.5f );
			SetDesiredK( r, l.e3, 0, DesiredK( r, l.e2, 0 ) * -0.5f );
		}
		else if ( p.use_zero_pose_when_not_pointing )
		{
			SetDesired( r, l.e0, new Vector3( 0f, 0f, 0f ) );
			SetDesired( r, l.e1, new Vector3( 0f, 0.5f, 0f ) );
			SetDesiredK( r, l.e2, 0, 0.5f );
			int bits = MaskJoints( mask );
			for ( int j = 0; j < Joints; j++ ) if ( ((bits >> j) & 1) != 0 ) EffBlendToZero( r, j, 1f );
			SetStiffnessMask( r, Kv65, 1f, mask, -1f );
		}
		else
		{
			SetDesired( r, l.e0, clav );
			SetDesired( r, l.e1, sh );
		}
		SetPaFlags( r, true, pointing );
	}
}
