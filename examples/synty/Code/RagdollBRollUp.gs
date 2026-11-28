// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmru.rs: bodyRollUp; nmrs.rs: Character::lock / unlock;
// ragdoll.rs: Ragdoll::collided; rigid.rs: qrot), a reconstruction of GTA IV's Euphoria, ported to the GPU.
// The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>nmru::RollUp: the parameters and the behaviour's own state.</summary>
public struct RuState
{
	public float stiffness, use_arm_to_slow_down, arm_reach_amount, leg_push, asymmetrical_legs, arm_reach_length;
	public bool hips_from_vel;
	public int mask;
	public float t, shoulder, damping, reach0, reach1, still, roll, asym, rate, phase;
	public bool active;
}

public sealed partial class RagdollBrain
{
	// ---- shared helpers of the group-B behaviours ---------------------------------------------------------------------
	/// <summary>Character::agent: the core never calls set_agent, so it stays 0 (Character::new).</summary>
	const float ChAgent = 0f;
	/// <summary>Character::mode: 1 for the citizen (2 is Marge).</summary>
	const int ChMode = 1;
	/// <summary>Ragdoll::collided for one part: a world contact this step that isn't a self contact.</summary>
	bool DollCollided( int r, int k ) => (Touch( r, k ) & Ki95) == Ki7;
	/// <summary>Ragdoll::collided over every part.</summary>
	bool DollCollidedAny( int r )
	{
		bool any = false;
		for ( int k = 0; k < Parts; k++ ) if ( DollCollided( r, k ) ) any = true;
		return any;
	}
	/// <summary>Ragdoll::hit[k]: the part's contact point, normal and instance this step (Some while touching). The
	/// solver reports world contacts only, so the instance is -1 (the world).</summary>
	bool DollHit( int r, int k, out Vector3 at, out Vector3 n, out int inst )
	{
		var solver = Scene.First<Ragdoll>();
		var h = solver.Hit[r * Parts + k];
		at = h.xyz; n = solver.HitNormal[r * Parts + k].xyz; inst = -1;
		return h.w > 0.5f;
	}
	/// <summary>rigid::qrot with inv = true: v turned by the conjugate.</summary>
	static Vector3 QRotInv( Vector4 q, Vector3 v ) => QRot( QConj( q ), v );
	/// <summary>f32::signum (+0 gives 1).</summary>
	static float Signum( float x ) => x >= 0f ? 1f : -1f;
	/// <summary>The reference's game obstacles (ragdoll::Obstacle::find). The GPU has no obstacle list yet, so every
	/// instance index resolves to the world (the reference's behaviour for -1 or an unknown id).</summary>
	static bool ObstacleFind( int inst, out Vector3 at, out Vector4 rot, out Vector3 vel )
	{
		at = new Vector3( 0f, 0f, 0f ); rot = new Vector4( 0f, 0f, 0f, 1f ); vel = at;
		return false;
	}
	/// <summary>Obstacle::to_world of the instance, or the point itself (nmbr::world).</summary>
	static Vector3 ObstacleWorld( Vector3 pos, int inst )
	{
		Vector3 at, vel; Vector4 rot;
		if ( ObstacleFind( inst, out at, out rot, out vel ) ) return at + QRot( rot, pos );
		return pos;
	}

	// ---- Character::lock / unlock: the effectors outside a behaviour's mask kept as they were ------------------------
	[Buffer( MaxRagdolls * Joints )] public Vector4[] GbLockDesired;
	[Buffer( MaxRagdolls * Joints )] public Vector4[] GbLockGain;
	[Buffer( MaxRagdolls * Joints )] public Vector4[] GbLockZero;
	[Buffer( MaxRagdolls * Joints * 3 )] public Vector4[] GbLockSoft;
	/// <summary>Character::lock: a copy of every effector unless the mask is "fb".</summary>
	void EffLock( int r, int mask )
	{
		if ( mask == MaskFb ) return;
		for ( int j = 0; j < Joints; j++ )
		{
			int i = EI( r, j );
			GbLockDesired[i] = EffDesired[i]; GbLockGain[i] = EffGain[i]; GbLockZero[i] = EffZero[i];
			for ( int k = 0; k < 3; k++ ) GbLockSoft[i * 3 + k] = EffSoft[i * 3 + k];
		}
	}
	/// <summary>Character::unlock: the effectors outside the mask back to the copy.</summary>
	void EffUnlock( int r, int mask )
	{
		if ( mask == MaskFb ) return;
		int open = MaskJoints( mask );
		for ( int j = 0; j < Joints; j++ )
		{
			if ( ((open >> j) & 1) != 0 ) continue;
			int i = EI( r, j );
			EffDesired[i] = GbLockDesired[i]; EffGain[i] = GbLockGain[i]; EffZero[i] = GbLockZero[i];
			for ( int k = 0; k < 3; k++ ) EffSoft[i * 3 + k] = GbLockSoft[i * 3 + k];
		}
	}

	// ---- nmru::RollUp ------------------------------------------------------------------------------------------------
	const int RuSlots = 5;
	[Buffer( MaxRagdolls * RuSlots )] public Vector4[] RuStore;
	RuState LoadRu( int r )
	{
		RuState s;
		var a = RuStore[r * RuSlots]; s.stiffness = a.x; s.use_arm_to_slow_down = a.y; s.arm_reach_amount = a.z; s.leg_push = a.w;
		a = RuStore[r * RuSlots + 1]; s.asymmetrical_legs = a.x; s.arm_reach_length = a.y; s.hips_from_vel = On( a.z ); s.mask = (int)MathF.Round( a.w );
		a = RuStore[r * RuSlots + 2]; s.t = a.x; s.shoulder = a.y; s.damping = a.z; s.still = a.w;
		a = RuStore[r * RuSlots + 3]; s.reach0 = a.x; s.reach1 = a.y; s.roll = a.z; s.asym = a.w;
		a = RuStore[r * RuSlots + 4]; s.rate = a.x; s.phase = a.y; s.active = On( a.z );
		return s;
	}
	void StoreRu( int r, RuState s )
	{
		RuStore[r * RuSlots] = new Vector4( s.stiffness, s.use_arm_to_slow_down, s.arm_reach_amount, s.leg_push );
		RuStore[r * RuSlots + 1] = new Vector4( s.asymmetrical_legs, s.arm_reach_length, B( s.hips_from_vel ), (float)s.mask );
		RuStore[r * RuSlots + 2] = new Vector4( s.t, s.shoulder, s.damping, s.still );
		RuStore[r * RuSlots + 3] = new Vector4( s.reach0, s.reach1, s.roll, s.asym );
		RuStore[r * RuSlots + 4] = new Vector4( s.rate, s.phase, B( s.active ), 0f );
	}
	/// <summary>RollUp::default.</summary>
	static RuState RuDefault()
	{
		RuState s;
		s.stiffness = Kv31; s.use_arm_to_slow_down = Kv80; s.arm_reach_amount = Kv179; s.leg_push = 0f; s.asymmetrical_legs = 0f;
		s.arm_reach_length = Kv119; s.hips_from_vel = false; s.mask = MaskFb; s.t = 0f; s.shoulder = 0f; s.damping = 0f;
		s.reach0 = 0f; s.reach1 = 0f; s.still = 0f; s.roll = 0f; s.asym = 0f; s.rate = 0f; s.phase = 0f; s.active = false;
		return s;
	}
	bool RuActive( int r ) => On( RuStore[r * RuSlots + 4].z );

	/// <summary>RollUp::roll_asym.</summary>
	void RuRollAsym( int r, ref RuState s )
	{
		float x = 2f * CharRandom( r ) - 1f;
		s.asym = Signum( x ) * s.asymmetrical_legs - s.asymmetrical_legs * x * Kv24;
	}

	/// <summary>RollUp::activate (on the stored parameters).</summary>
	void RuActivate( int r )
	{
		var s = LoadRu( r );
		if ( s.active ) return;
		s.t = 0f; s.active = true;
		EffLock( r, s.mask );
		RuStart( r, ref s );
		EffUnlock( r, s.mask );
		StoreRu( r, s );
	}
	/// <summary>RollUp::start.</summary>
	void RuStart( int r, ref RuState s )
	{
		s.roll = 0f; s.still = 0f; s.damping = 0.5f;
		for ( int j = 0; j < Joints; j++ ) { EffReset( r, j ); SetDesired( r, j, new Vector3( 0f, 0f, 0f ) ); }
		for ( int j = 0; j < Joints; j++ ) SetMuscleStiffness( r, j, MuscleStiffness( r, j ) * Kv18 );
		for ( int i = 2; i < Ki1; i++ ) { var l = LimbOf4( i ); SetMuscleStiffness( r, l.e3, MuscleStiffness( r, l.e3 ) * 2f ); }
		SetStiffnessMask( r, s.stiffness, s.damping, MaskFb, -1f );
		SetStiffnessMask( r, s.stiffness + 2f, 1f, MaskUa, -1f );
		SetStiffnessMask( r, s.stiffness + 2f, 1f, MaskUc, -1f );
		s.reach0 = 0f; s.reach1 = 0f;
		RuRollAsym( r, ref s );
		s.rate = Kv533 + Kv534 * CharRandom( r );
		s.phase = Kv533 * CharRandom( r );
		s.shoulder = ChMode == 1 ? CharRandom( r ) - 1f : 0f;
	}
	/// <summary>RollUp::deactivate.</summary>
	void RuDeactivate( int r )
	{
		if ( RuActive( r ) ) StoreRu( r, RuDefault() );
	}

	/// <summary>RollUp::tick (brace: braceForImpact is active).</summary>
	void RuTick( int r, NmCtx c, bool brace, float dt )
	{
		var s = LoadRu( r );
		s.t += dt;
		if ( !s.active ) { StoreRu( r, s ); return; }
		EffLock( r, s.mask );
		RuRoll( r, c, ref s, brace, dt );
		EffUnlock( r, s.mask );
		StoreRu( r, s );
	}

	/// <summary>RollUp::roll.</summary>
	void RuRoll( int r, NmCtx c, ref RuState s, bool brace, float dt )
	{
		var m = c.m; var w = c.angvel; var v = c.vel; var up = c.up;
		float spin = Clamp( Vector3.Dot( m.b, w ) * Kv193, -1f, 1f );
		float speed = w.Length + v.Length;
		float slow = Clamp( (MathF.Abs( s.use_arm_to_slow_down ) - Vector3.Dot( up, m.c )) - 1f, 0f, Kv31 );
		float back = -Vector3.Dot( PVel( r, Ki81 ), m.c );
		var c2 = QRot( RotvecQuat( w * Kv78 ), m.c );
		float u = Vector3.Dot( up, c2 );
		float push = u * s.leg_push * -0.5f;
		float armL = 1f, armR = 1f;
		if ( s.use_arm_to_slow_down * spin > 0f ) armL = -MathF.Abs( spin ) * slow + 1f;
		else armR = -MathF.Abs( spin ) * slow + 1f;
		float sp = speed * 0.5f;
		float k = (s.roll * 2f + Clamp( sp, 0f, 1f )) * Kv535;
		s.roll = k;
		if ( sp < Kv60 )
		{
			s.still += dt;
			if ( s.still > 0.5f ) GbSend( r, FbRollUpSuccess );
		}
		float slack = brace ? (Clamp( v.Length, Kv60, Kv536 ) - Kv60) * 0.5f : 1f;
		float st = Clamp( -(-slack * k + 1f) * Kv64 + s.stiffness, 1f, Kv139 );
		SetStiffnessMask( r, st, s.damping, MaskFb, -1f );
		if ( u > 0f && u < Kv78 && w.Length > Kv537 ) RuRollAsym( r, ref s );
		float hip = s.hips_from_vel ? Clamp( Kv24 - back, 0f, 1f ) : Kv491;
		float a = s.asym;
		var l = LimbOf4( 2 ); var rl = LimbOf4( Ki0 );
		SetDesiredK( r, l.e1, 0, ((hip - push) - Kv193) * k + a + Kv193 );
		SetDesiredK( r, rl.e1, 0, ((hip - push) - Kv193) * k - a + Kv193 );
		float knee = -push * Kv5 + Kv237;
		float rt = s.rate * s.t;
		float sl = MathF.Sin( s.rate * s.t + s.phase ), sr = MathF.Sin( rt * Kv538 + s.phase + Kv5 );
		SetDesiredK( r, l.e2, 0, (-sl * Kv18 + -knee + 0.5f) * k + -a - 0.5f );
		SetDesiredK( r, rl.e2, 0, (-sr * Kv18 + -knee + 0.5f) * k + a - 0.5f );
		float spread = ChMode == 2 ? Kv78 : Kv140;
		float s4 = MathF.Sin( rt * Kv116 + s.phase ), s3 = MathF.Sin( rt * Kv24 + s.phase );
		SetDesiredK( r, l.e1, 1, -((s4 + 1f) * spread) * 0.5f + (a * -0.5f + -((Kv80 - armL) * Kv24)) );
		SetDesiredK( r, rl.e1, 1, -((s3 + 1f) * spread) * 0.5f + (a * 0.5f + -((Kv179 - armR) * Kv24)) );
		for ( int q = 0; q < 4; q++ ) SetDesired( r, SpineJ( q ), new Vector3( (k + 0.5f) * Kv17, 0f, a * Kv17 ) );
		SetDesiredK( r, SpineJ( 0 ), 0, k * Kv140 );
		SetDesiredK( r, Neck1, 0, k * Kv24 + Kv60 );
		SetDesiredK( r, Neck0, 0, k * Kv24 + Kv60 );
		for ( int i = 0; i < 2; i++ )
		{
			float arm = i == 0 ? armL : armR;
			var li = LimbOf4( i );
			SetDesired( r, li.e1, new Vector3( arm * Kv66 + s.shoulder, -0.5f, -1f ) );
			SetDesiredK( r, li.e2, 0, k * Kv539 + Kv12 );
		}
		SetDesiredK( r, l.e3, 0, -a - Kv12 );
		SetDesiredK( r, rl.e3, 0, a - Kv12 );
		if ( sp < Kv64 )
		{
			var n = PartOf( r, Ki113 ).m;
			SetDesiredK( r, Neck0, 0, -Vector3.Dot( n.c, up ) ); SetDesiredK( r, Neck0, 1, -Vector3.Dot( n.a, up ) );
			SetDesiredK( r, Neck1, 0, -Vector3.Dot( n.c, up ) ); SetDesiredK( r, Neck1, 1, -Vector3.Dot( n.a, up ) );
		}
		for ( int i = 0; i < 2; i++ )
		{
			float side = i == 0 ? 1f : -1f;
			int mask = i == 0 ? MaskUl : MaskUr;
			float reach = i == 0 ? s.reach0 : s.reach1;
			float outv = RuArm( r, c, s, i, side, ref reach );
			if ( i == 0 ) s.reach0 = reach; else s.reach1 = reach;
			float sa = Clamp( ((-outv * 2f + Kv84) * (k - 1f) + outv * Kv5) + s.stiffness, 0.5f, Kv25 );
			SetStiffnessMask( r, sa, 1f, mask, -1f );
		}
	}

	/// <summary>RollUp::arm: the arm reaching out to slow the roll; returns its weight, reach updated.</summary>
	float RuArm( int r, NmCtx c, RuState s, int i, float side, ref float reach )
	{
		var l = LimbOf4( i );
		var m = c.m; var up = c.up;
		var at = JointPos( r, l.e1 );
		var s3 = PartOf( r, Ki81 );
		float outv = 1f;
		float rise = Vector3.Dot( up, s3.v );
		if ( rise > 0f ) outv = Clamp( -rise * 0.5f + 1f, 0f, 1f );
		var dir = VNorm( up * -Kv540 + s3.v + (m.b - m.c) );
		var p = Vector3.Cross( s3.w, up ) * Kv541 + (dir * 0.5f + at);
		var dir2 = VNorm( p - at );
		var target = dir2 * s.arm_reach_length + at;
		var n = VNorm( s3.m.c * -2f + s3.m.b * side );
		float d = Vector3.Dot( n, dir2 );
		float hi = MathF.Min( (d - ((Kv80 - s.arm_reach_amount) - Kv24)) * Kv542, 1f );
		float lo = MathF.Max( (d - (Kv74 - s.arm_reach_amount)) * Kv542, 0f );
		reach = MathF.Min( MathF.Max( reach, hi ), lo );
		outv *= reach;
		if ( outv > 0f )
		{
			var vel = PVel( r, l.p0 );
			LimbIkW( r, l.e1, l.e2, l.p0, l.p3, target, 0f, 1f, side, 1f, vel, false, 0f, 0f, outv, false );
			CfClavFollow( r, l.e0, l.e1 );
			SetDesiredK( r, l.e3, 1, outv * -Kv20 );
		}
		return outv;
	}
}
