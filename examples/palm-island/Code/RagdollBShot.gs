// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmshot.rs: the shot reaction, its Ctx / Out / limb / wrist /
// pull; nmdbm.rs: limb_ik; ragdoll.rs / ragstart.rs: the self probe, seg_capsule, seg_box), a reconstruction of GTA
// IV's Euphoria, ported to the GPU. See docs/ragdoll-port.md.

/// <summary>nmshot::Limb: a limb's effectors (clavicle or -1, shoulder / hip, elbow / knee, wrist / ankle) and parts.</summary>
public struct NmLimb
{
	public int e0, e1, e2, e3, p0, p1, p2, p3;
}

/// <summary>nmshot::Ctx's snapshot: the whole-body frame, centre of mass, velocity, spin and up as the context opened.</summary>
public struct NmCtx
{
	public M34 m;
	public Vector3 com, vel, angvel, up;
	public bool dbm_failed;
}

/// <summary>nmshot::Params (the shot message).</summary>
public struct ShotParams
{
	public Vector3 normal, head_look, hit_point, bullet_vel;
	public float spine_pain_twist_multiplier, fling_width, time_before_collapse_wound_leg, grab_hold_time, spine_pain_time, body_stiffness;
	public float looseness_amount, spine_pain_multiplier, time_before_reach_for_wound, p84, head_look_at_wound_min_timer, head_look_at_wound_max_timer;
	public float head_look_at_head_pos_max_timer, head_look_at_head_pos_min_timer, shock_spin_min, shock_spin_max, shock_spin_lift_force_mult;
	public float shock_spin_decay_mult, shock_spin_scale_per_component;
	public int body_part, max_steps;
	public bool chicken_arms, always_add_shock_spin, randomize_shock_spin_direction, add_shock_spin, use_head_look, crouching, fling, melee;
	public bool no_reach0, no_reach1, stable_hands_and_neck, use_catch_fall_on_fall, reach_for_wound;
}

/// <summary>nmshot::Shot's own state (the params apart). Reach is nmshot::Reach, one per arm.</summary>
public struct ShotState
{
	public float since_hit, reach_t0, reach_t1, time, s150, s154, s158, s15c, s160, s164, s168, s16c, s170, t174, head_t, fall0, fall1;
	public float spin, spin_blend, t190, t194, behind, side, loose, chicken_t, react_t, react_elbow, react_phase;
	public float m228, m248, m24c, m250, m254, f258, f25c, f260, f264, f268, f270, f274;
	public int reach_part0, reach_part1, cur_reach, cur_arm, f26c, flags, sub;
	public bool new_hit, no_balance, f278_0, f278_1, grab_front;
	public Vector3 wound, hit_local, normal_local, reach_pos0, reach_pos1, reach_normal0, reach_normal1;
	public Vector3 r0_pos, r0_normal, r1_pos, r1_normal;
	public int r0_arm, r0_part, r1_arm, r1_part;
	public float r0_off, r0_sign, r1_off, r1_sign;
}

/// <summary>nmshot::Out's requests that nm_shot_step applies after the shot (the torques, forces, impulses and
/// feedback go straight into the brain's buffers). dbm: -1 none, 0 Some(false), 1 Some(true).</summary>
public struct ShotOutAcc
{
	public int dbm, dbm_steps;
	public bool has_steps, has_leg_offset, has_knee_scale, has_acc, has_turn, hold_stiffness, has_look_start, has_look_target;
	public bool head_look_activate, head_look_stop, has_catch_fall, has_roll_up, fall_stop, has_twist, twist_stop, ctx_tick;
	public float leg_offset, knee_scale, acc, look_stiffness, look_damping, cf_legs, cf_torso, cf_arms, roll_up, twist_k;
	public Vector3 turn, look_target, twist_pos;
}

/// <summary>What nm.rs reads of nm_shot_step's Out afterwards: the melee spine twist and the head-look flags.</summary>
public struct ShotOut
{
	public bool has_twist, twist_stop, head_look_start, head_look_activate;
	public Vector3 twist_pos;
	public float twist_k;
}

public sealed partial class RagdollBrain
{
	// ---- nmshot::limb -------------------------------------------------------------------------------------------------
	/// <summary>nmshot::limb(i): 0 / 1 the arms (clavicle, shoulder, elbow, wrist), 2 / 3 the legs (-1, hip, knee, ankle;
	/// parts from the pelvis).</summary>
	// the four limbs' effectors (clavicle / shoulder / elbow / wrist, or none / hip / knee / ankle) and their parts: tables,
	// since this is inlined at hundreds of call sites
	static readonly int[] LimbE0 = { 12, 16, -1, -1 };
	static readonly int[] LimbE1 = { 13, 17, 0, 3 };
	static readonly int[] LimbE2 = { 14, 18, 1, 4 };
	static readonly int[] LimbE3 = { 15, 19, 2, 5 };
	NmLimb LimbOf4( int i )
	{
		NmLimb l;
		l.e0 = LimbE0[i]; l.e1 = LimbE1[i]; l.e2 = LimbE2[i]; l.e3 = LimbE3[i];
		l.p0 = l.e0 + 1; l.p1 = l.e1 + 1; l.p2 = l.e2 + 1; l.p3 = l.e3 + 1;
		return l;
	}
	int LimbE( int i, int k ) { var l = LimbOf4( i ); return k == 0 ? l.e0 : (k == 1 ? l.e1 : (k == 2 ? l.e2 : l.e3)); }
	int LimbP( int i, int k ) { var l = LimbOf4( i ); return k == 0 ? l.p0 : (k == 1 ? l.p1 : (k == 2 ? l.p2 : l.p3)); }
	static bool LimbHasPart( NmLimb l, int k, bool fromOne ) => (!fromOne && l.p0 == k) || l.p1 == k || l.p2 == k || l.p3 == k;

	// ---- nmshot::Ctx ------------------------------------------------------------------------------------------------
	/// <summary>Ctx::new: the body's snapshot about the character's up (Body::snap's m, com, vel, angvel).</summary>
	NmCtx CtxOf( int r, bool dbmFailed )
	{
		NmCtx c;
		Vector3 v, w; M34 m;
		BlockOf( r, out m, out v, out w );
		c.m = m; c.com = m.d; c.vel = v; c.angvel = w; c.up = CharUp( r ); c.dbm_failed = dbmFailed;
		return c;
	}
	float CtxRand( int r, float a, float b ) => a + (b - a) * CharRandom( r );
	/// <summary>Ctx::spine_all.</summary>
	void CtxSpineAll( int r, float l1, float l2, float tw )
	{
		for ( int k = 0; k < 4; k++ ) SetDesired( r, SpineJ( k ), new Vector3( l1 * Kv17, l2 * Kv17, tw * Kv17 ) );
	}
	/// <summary>Ctx::spine_lean.</summary>
	void CtxSpineLean( int r, float l1, float l2 )
	{
		for ( int k = 0; k < 4; k++ )
		{
			bool lo = k < 2;
			SetDesiredK( r, SpineJ( k ), 0, lo ? 2f * l1 / Kv35 : l1 / Kv35 );
			SetDesiredK( r, SpineJ( k ), 1, lo ? 0.5f * l2 : Kv17 * l2 );
		}
	}
	/// <summary>Ctx::relax: the mask's effectors blended toward the zero pose.</summary>
	void CtxRelax( int r, float x, int mask )
	{
		int bits = MaskJoints( mask );
		for ( int j = 0; j < Joints; j++ ) if ( ((bits >> j) & 1) != 0 ) EffBlendToZero( r, j, x );
	}

	// ---- nmshot::Out: straight into the brain's external buffers --------------------------------------------------
	public const int FbCatchFallKv54 = 1024, FbCatchFallKv55 = 2048, FbShotKv55 = 4096, FbShotKv127 = 8192;
	/// <summary>Out::send: a feedback this think (bits: catchFall kv54 / kv55, shot kv55 / kv127).</summary>
	void OutSend( int r, int fb ) { Feedback[r] |= fb; }
	/// <summary>Out::torque.</summary>
	void OutTorque( int r, int k, Vector3 t ) { AddPartTorque( r, k, t ); }
	/// <summary>Out::force, as nm.rs folds it into the drive: the force, and its moment about the root
	/// (Ragdoll::force_moment) into the part's torque.</summary>
	void OutForce( int r, int k, Vector3 f )
	{
		AddPartForce( r, k, f );
		AddPartTorque( r, k, Vector3.Cross( PPos( r, k ) - PPos( r, 0 ), f ) );
	}
	/// <summary>Out.impulse (Ragdoll::impulse at a point): the impulse at the part's centre, and its moment about the
	/// centre as a torque over this think (the same angular impulse).</summary>
	void OutImpulse( int r, int k, Vector3 at, Vector3 imp )
	{
		AddPartImpulse( r, k, imp );
		float dt = MathF.Max( Time.Delta, 1e-4f );
		AddPartTorque( r, k, Vector3.Cross( at - PPos( r, k ), imp ) / dt );
	}

	// ---- nmdbm::limb_ik ---------------------------------------------------------------------------------------------
	void LimbIk( int r, int j3, int j1, int root, int end, Vector3 target, float yaw, float lead, float side, float bend, Vector3 vel, bool swing, float reach, float lift )
	{
		LimbIkW( r, j3, j1, root, end, target, yaw, lead, side, bend, vel, swing, reach, lift, 1f, false );
	}
	/// <summary>nmdbm::limb_ik_w: leg_ik on any three-axis + hinge pair (arms too), written onto the effectors.</summary>
	void LimbIkW( int r, int j3, int j1, int root, int end, Vector3 target, float yaw, float lead, float side, float bend, Vector3 vel, bool swing, float reach, float lift, float w, bool free )
	{
		var hip = Eff3Of( r, j3 );
		var knee = Eff1Of( r, j1 );
		LegIkArgs a;
		a.target = target; a.lead = lead; a.yaw = yaw; a.side = side; a.bend = bend; a.w = w;
		a.reach = swing ? reach : 0f; a.lift = swing ? lift : 0f; a.swing = swing; a.free = free;
		LegIk( ref a, LimbOf( j3, j1 ), ref knee, ref hip, PartOf( r, end ), PartOf( r, root ), vel );
		SetDesired( r, j3, hip.desired );
		SetDesiredK( r, j1, 0, knee.desired );
	}

	// ---- nmshot::Shot::wrist / pull ---------------------------------------------------------------------------------
	/// <summary>Shot::wrist: the wrist turned so the palm lies on the normal n at t (from the forearm's predicted
	/// direction); returns the palm's facing along n.</summary>
	float ShotWrist( int r, NmLimb l, Vector3 t, Vector3 n, float side )
	{
		var sh = Eff3Of( r, l.e1 );
		var el = Eff1Of( r, l.e2 );
		var w = Eff3Of( r, l.e3 );
		var e = PredictKnee( sh, el, side );
		var fore = t - e;
		var c1 = Vector3.Cross( fore, sh.m.d - e );
		Vector3 pa, pb, pc;
		if ( c1.Length > Kv68 )
		{
			var d = VNorm( fore ); var cn = VNorm( c1 );
			pa = Vector3.Cross( cn, d ); pb = cn; pc = d;
		}
		else { pa = w.m.a; pb = Vector3.Cross( w.m.c, w.m.a ); pc = w.m.c; }
		var b2 = pb * side;
		float na = Vector3.Dot( n, pa ), nb = -Vector3.Dot( n, b2 ), npc = Vector3.Dot( n, pc );
		float len = MathF.Sqrt( nb * nb + na * na ) + Kv50;
		float inv = 1f / len, max = len * Kv559;
		float tw = Clamp( MathF.Atan2( inv * na, inv * nb ), -max, max );
		float s = MathF.Sin( tw ), co = MathF.Cos( tw );
		var pp = b2 * -co + pa * s;
		float phi = MathF.Atan2( npc, Vector3.Dot( n, pp ) );
		SetDesired( r, l.e3, new Vector3( -(phi * s), phi * co, tw ) );
		return -Vector3.Dot( n, b2 );
	}
	/// <summary>Shot::pull: the hand pressed onto the wound by a pair of impulses (hand and wounded part) when close.</summary>
	void ShotPull( int r, NmLimb l, Vector3 t, float sign, float strength, float dist, int part, float dt )
	{
		var hand = PartOf( r, l.p3 );
		var at = hand.m.d - hand.m.a * (sign * Kv118);
		float d = (t - at).Length;
		var wrist = JointPos( r, l.e3 );
		if ( d >= Kv5 * dist ) return;
		float k = Saturate( (Kv5 * dist - d) / (2f * dist) ) * strength;
		var wv = PartOf( r, part ).v;
		var imp = (wv - hand.v) * (k * Kv60) + (t - at) * (k * k);
		if ( dt < 1f / Kv103 ) imp *= dt * Kv103;
		OutImpulse( r, l.p3, wrist, imp );
		OutImpulse( r, part, t, -imp );
	}

	// ---- the shot's storage -------------------------------------------------------------------------------------------
	const int ShotPSlots = 9;
	const int ShotNextMax = QueueLength;
	const int ShotStateBase = ShotPSlots * 2 + ShotPSlots * ShotNextMax;
	const int ShotSlots = ShotStateBase + 27;
	/// <summary>Per ragdoll: nm_shot.p, nm_hit, nm_hit_next[..], the Shot's state, then the Agent's shot fields
	/// (ShotStateBase + 25: x nm_shot is Some, y nm_hit is Some, z nm_hit_next's count, w nm_hit_hold; + 26: x
	/// nm_relax is Some, y its period, z the next hits' body_part bits, w dbm lost this think).</summary>
	[Buffer( MaxRagdolls * ShotSlots )] public Vector4[] ShotStore;
	Vector4 SHS( int r, int k ) => ShotStore[r * ShotSlots + k];
	void SetSHS( int r, int k, Vector4 v ) { ShotStore[r * ShotSlots + k] = v; }
	const int ShotPHit = ShotPSlots, ShotPNext = ShotPSlots * 2, ShotAgentA = ShotStateBase + 25, ShotAgentB = ShotStateBase + 26;

	/// <summary>nmshot::Params::default. Delirium's literal axes in the chart (x = x, y = -z, z = y): the normal (0, 0, -1)
	/// is chart down, the bullet's velocity (0, 0, kv25) chart up.</summary>
	static ShotParams ShotDefaults()
	{
		ShotParams p;
		p.normal = new Vector3( 0f, -1f, 0f ); p.head_look = new Vector3( 0f, 0f, 0f ); p.hit_point = p.head_look; p.bullet_vel = new Vector3( 0f, Kv25, 0f );
		p.spine_pain_twist_multiplier = 0.5f; p.fling_width = 0.5f; p.time_before_collapse_wound_leg = Kv24; p.grab_hold_time = 2f;
		p.spine_pain_time = Kv12; p.body_stiffness = Kv117; p.looseness_amount = 1f; p.spine_pain_multiplier = 1f;
		p.time_before_reach_for_wound = Kv60; p.p84 = 1f; p.head_look_at_wound_min_timer = Kv17; p.head_look_at_wound_max_timer = Kv20;
		p.head_look_at_head_pos_max_timer = Kv66; p.head_look_at_head_pos_min_timer = Kv119; p.body_part = 0; p.max_steps = Ki203;
		p.shock_spin_min = Kv79; p.shock_spin_max = Kv544; p.shock_spin_lift_force_mult = 0f; p.shock_spin_decay_mult = Kv84;
		p.shock_spin_scale_per_component = 0.5f; p.chicken_arms = false; p.always_add_shock_spin = false;
		p.randomize_shock_spin_direction = false; p.add_shock_spin = false; p.use_head_look = false; p.crouching = false; p.fling = false;
		p.melee = false; p.no_reach0 = false; p.no_reach1 = false; p.stable_hands_and_neck = false; p.use_catch_fall_on_fall = false; p.reach_for_wound = true;
		return p;
	}
	ShotParams LoadShotParams( int r, int k )
	{
		ShotParams p;
		var a = SHS( r, k ); p.normal = a.xyz; p.spine_pain_twist_multiplier = a.w;
		a = SHS( r, k + 1 ); p.head_look = a.xyz; p.fling_width = a.w;
		a = SHS( r, k + 2 ); p.hit_point = a.xyz; p.time_before_collapse_wound_leg = a.w;
		a = SHS( r, k + 3 ); p.bullet_vel = a.xyz; p.grab_hold_time = a.w;
		a = SHS( r, k + 4 ); p.spine_pain_time = a.x; p.body_stiffness = a.y; p.looseness_amount = a.z; p.spine_pain_multiplier = a.w;
		a = SHS( r, k + 5 ); p.time_before_reach_for_wound = a.x; p.p84 = a.y; p.head_look_at_wound_min_timer = a.z; p.head_look_at_wound_max_timer = a.w;
		a = SHS( r, k + 6 ); p.head_look_at_head_pos_max_timer = a.x; p.head_look_at_head_pos_min_timer = a.y; p.body_part = (int)MathF.Round( a.z ); p.max_steps = (int)MathF.Round( a.w );
		a = SHS( r, k + 7 ); p.shock_spin_min = a.x; p.shock_spin_max = a.y; p.shock_spin_lift_force_mult = a.z; p.shock_spin_decay_mult = a.w;
		a = SHS( r, k + 8 ); p.shock_spin_scale_per_component = a.x; int b = (int)a.y;
		p.chicken_arms = (b & 1) != 0; p.always_add_shock_spin = (b & 2) != 0; p.randomize_shock_spin_direction = (b & 4) != 0; p.add_shock_spin = (b & 8) != 0;
		p.use_head_look = (b & 16) != 0; p.crouching = (b & 32) != 0; p.fling = (b & 64) != 0; p.melee = (b & 128) != 0; p.no_reach0 = (b & 256) != 0;
		p.no_reach1 = (b & 512) != 0; p.stable_hands_and_neck = (b & 1024) != 0; p.use_catch_fall_on_fall = (b & 2048) != 0; p.reach_for_wound = (b & 4096) != 0;
		return p;
	}
	void StoreShotParams( int r, int k, ShotParams p )
	{
		SetSHS( r, k, new Vector4( p.normal, p.spine_pain_twist_multiplier ) );
		SetSHS( r, k + 1, new Vector4( p.head_look, p.fling_width ) );
		SetSHS( r, k + 2, new Vector4( p.hit_point, p.time_before_collapse_wound_leg ) );
		SetSHS( r, k + 3, new Vector4( p.bullet_vel, p.grab_hold_time ) );
		SetSHS( r, k + 4, new Vector4( p.spine_pain_time, p.body_stiffness, p.looseness_amount, p.spine_pain_multiplier ) );
		SetSHS( r, k + 5, new Vector4( p.time_before_reach_for_wound, p.p84, p.head_look_at_wound_min_timer, p.head_look_at_wound_max_timer ) );
		SetSHS( r, k + 6, new Vector4( p.head_look_at_head_pos_max_timer, p.head_look_at_head_pos_min_timer, (float)p.body_part, (float)p.max_steps ) );
		SetSHS( r, k + 7, new Vector4( p.shock_spin_min, p.shock_spin_max, p.shock_spin_lift_force_mult, p.shock_spin_decay_mult ) );
		int b = (p.chicken_arms ? 1 : 0) | (p.always_add_shock_spin ? 2 : 0) | (p.randomize_shock_spin_direction ? 4 : 0) | (p.add_shock_spin ? 8 : 0)
			| (p.use_head_look ? 16 : 0) | (p.crouching ? 32 : 0) | (p.fling ? 64 : 0) | (p.melee ? 128 : 0) | (p.no_reach0 ? 256 : 0)
			| (p.no_reach1 ? 512 : 0) | (p.stable_hands_and_neck ? 1024 : 0) | (p.use_catch_fall_on_fall ? 2048 : 0) | (p.reach_for_wound ? 4096 : 0);
		SetSHS( r, k + 8, new Vector4( p.shock_spin_scale_per_component, (float)b, 0f, 0f ) );
	}
	ShotState LoadShot( int r )
	{
		ShotState s;
		int o = ShotStateBase;
		var a = SHS( r, o ); s.since_hit = a.x; s.reach_t0 = a.y; s.reach_t1 = a.z; s.time = a.w;
		a = SHS( r, o + 1 ); s.s150 = a.x; s.s154 = a.y; s.s158 = a.z; s.s15c = a.w;
		a = SHS( r, o + 2 ); s.s160 = a.x; s.s164 = a.y; s.s168 = a.z; s.s16c = a.w;
		a = SHS( r, o + 3 ); s.s170 = a.x; s.t174 = a.y; s.head_t = a.z; s.fall0 = a.w;
		a = SHS( r, o + 4 ); s.fall1 = a.x; s.spin = a.y; s.spin_blend = a.z; s.t190 = a.w;
		a = SHS( r, o + 5 ); s.t194 = a.x; s.behind = a.y; s.side = a.z; s.loose = a.w;
		a = SHS( r, o + 6 ); s.reach_part0 = (int)MathF.Round( a.x ); s.reach_part1 = (int)MathF.Round( a.y ); s.chicken_t = a.z; s.react_t = a.w;
		a = SHS( r, o + 7 ); s.react_elbow = a.x; s.react_phase = a.y; s.cur_reach = (int)MathF.Round( a.z ); s.cur_arm = (int)MathF.Round( a.w );
		a = SHS( r, o + 8 ); s.m228 = a.x; s.m248 = a.y; s.m24c = a.z; s.m250 = a.w;
		a = SHS( r, o + 9 ); s.m254 = a.x; s.f258 = a.y; s.f25c = a.z; s.f260 = a.w;
		a = SHS( r, o + 10 ); s.f264 = a.x; s.f268 = a.y; s.f26c = (int)MathF.Round( a.z ); s.f270 = a.w;
		a = SHS( r, o + 11 ); s.f274 = a.x; s.flags = (int)MathF.Round( a.y ); int b = (int)MathF.Round( a.z ); s.sub = (int)MathF.Round( a.w );
		s.new_hit = (b & 1) != 0; s.no_balance = (b & 2) != 0; s.f278_0 = (b & 4) != 0; s.f278_1 = (b & 8) != 0; s.grab_front = (b & 16) != 0;
		s.wound = SHS( r, o + 12 ).xyz; s.hit_local = SHS( r, o + 13 ).xyz; s.normal_local = SHS( r, o + 14 ).xyz;
		s.reach_pos0 = SHS( r, o + 15 ).xyz; s.reach_pos1 = SHS( r, o + 16 ).xyz; s.reach_normal0 = SHS( r, o + 17 ).xyz; s.reach_normal1 = SHS( r, o + 18 ).xyz;
		a = SHS( r, o + 19 ); s.r0_pos = a.xyz; s.r0_arm = (int)MathF.Round( a.w );
		a = SHS( r, o + 20 ); s.r0_normal = a.xyz; s.r0_part = (int)MathF.Round( a.w );
		a = SHS( r, o + 21 ); s.r0_off = a.x; s.r0_sign = a.y; s.r1_off = a.z; s.r1_sign = a.w;
		a = SHS( r, o + 22 ); s.r1_pos = a.xyz; s.r1_arm = (int)MathF.Round( a.w );
		a = SHS( r, o + 23 ); s.r1_normal = a.xyz; s.r1_part = (int)MathF.Round( a.w );
		return s;
	}
	void StoreShot( int r, ShotState s )
	{
		int o = ShotStateBase;
		SetSHS( r, o, new Vector4( s.since_hit, s.reach_t0, s.reach_t1, s.time ) );
		SetSHS( r, o + 1, new Vector4( s.s150, s.s154, s.s158, s.s15c ) );
		SetSHS( r, o + 2, new Vector4( s.s160, s.s164, s.s168, s.s16c ) );
		SetSHS( r, o + 3, new Vector4( s.s170, s.t174, s.head_t, s.fall0 ) );
		SetSHS( r, o + 4, new Vector4( s.fall1, s.spin, s.spin_blend, s.t190 ) );
		SetSHS( r, o + 5, new Vector4( s.t194, s.behind, s.side, s.loose ) );
		SetSHS( r, o + 6, new Vector4( (float)s.reach_part0, (float)s.reach_part1, s.chicken_t, s.react_t ) );
		SetSHS( r, o + 7, new Vector4( s.react_elbow, s.react_phase, (float)s.cur_reach, (float)s.cur_arm ) );
		SetSHS( r, o + 8, new Vector4( s.m228, s.m248, s.m24c, s.m250 ) );
		SetSHS( r, o + 9, new Vector4( s.m254, s.f258, s.f25c, s.f260 ) );
		SetSHS( r, o + 10, new Vector4( s.f264, s.f268, (float)s.f26c, s.f270 ) );
		int b = (s.new_hit ? 1 : 0) | (s.no_balance ? 2 : 0) | (s.f278_0 ? 4 : 0) | (s.f278_1 ? 8 : 0) | (s.grab_front ? 16 : 0);
		SetSHS( r, o + 11, new Vector4( s.f274, (float)s.flags, (float)b, (float)s.sub ) );
		SetSHS( r, o + 12, new Vector4( s.wound, 0f ) ); SetSHS( r, o + 13, new Vector4( s.hit_local, 0f ) ); SetSHS( r, o + 14, new Vector4( s.normal_local, 0f ) );
		SetSHS( r, o + 15, new Vector4( s.reach_pos0, 0f ) ); SetSHS( r, o + 16, new Vector4( s.reach_pos1, 0f ) );
		SetSHS( r, o + 17, new Vector4( s.reach_normal0, 0f ) ); SetSHS( r, o + 18, new Vector4( s.reach_normal1, 0f ) );
		SetSHS( r, o + 19, new Vector4( s.r0_pos, (float)s.r0_arm ) ); SetSHS( r, o + 20, new Vector4( s.r0_normal, (float)s.r0_part ) );
		SetSHS( r, o + 21, new Vector4( s.r0_off, s.r0_sign, s.r1_off, s.r1_sign ) );
		SetSHS( r, o + 22, new Vector4( s.r1_pos, (float)s.r1_arm ) ); SetSHS( r, o + 23, new Vector4( s.r1_normal, (float)s.r1_part ) );
	}
	bool ShotExists( int r ) => On( SHS( r, ShotAgentA ).x );
	bool ShotHitPending( int r ) => On( SHS( r, ShotAgentA ).y );
	void SetShotAgent( int r, bool exists, bool hit, int next, bool hold ) { SetSHS( r, ShotAgentA, new Vector4( B( exists ), B( hit ), (float)next, B( hold ) ) ); }
	int ShotNextCount( int r ) => (int)MathF.Round( SHS( r, ShotAgentA ).z );
	bool ShotHitHold( int r ) => On( SHS( r, ShotAgentA ).w );
	bool ShotFailedNow( int r ) => ShotExists( r ) && ((int)MathF.Round( SHS( r, ShotStateBase + 11 ).y ) & 1) != 0;
	/// <summary>The dbm lost this think (FallsBalanceHandoff keeps it, the contexts read it).</summary>
	bool FallsDbmLost( int r ) => On( SHS( r, ShotAgentB ).w );
	void SetFallsDbmLost( int r, bool lost ) { var a = SHS( r, ShotAgentB ); a.w = B( lost ); SetSHS( r, ShotAgentB, a ); }
	void ShotNew( int r )
	{
		for ( int k = 0; k < ShotSlots; k++ ) SetSHS( r, k, new Vector4( 0f, 0f, 0f, 0f ) );
	}

	// ---- the sub-behaviours' switch (Shot::run) -----------------------------------------------------------------------
	const int SubLooseL = 0, SubLooseR = 1, SubCollapseL = 2, SubCollapseR = Ki0, SubReact = Ki1, SubHit = Ki2, SubReachL = Ki6, SubReachR = Ki22;
	const int SubStiff = Ki23, SubLook = Ki104, SubFall = 10, SubChicken = Ki113, SubFling = Ki55, SubMelee = Ki114, SubCrouch = Ki56;
	static bool SubOn( ShotState s, int k ) => ((s.sub >> k) & 1) != 0;
	static void SetSub( ref ShotState s, int k, bool on ) { if ( on ) s.sub |= 1 << k; else s.sub &= ~(1 << k); }
	static bool ShotFailed( ShotState s ) => (s.flags & 1) != 0;
	bool BothBusy( int r ) => CharBusy( r, 0 ) && CharBusy( r, 1 );

	bool ShotEnterCheck( int r, ref ShotState s, ShotParams p, int k )
	{
		if ( k == SubHit ) return s.new_hit;
		if ( k == SubCrouch ) return p.crouching && !ShotFailed( s );
		if ( k == SubStiff ) return s.new_hit && !ShotFailed( s );
		if ( k == SubReact ) return !BothBusy( r );
		if ( k == SubLooseL ) return s.time > 1f && (s.flags & Ki54) != 0 && !p.melee;
		if ( k == SubLooseR ) return s.time > 1f && (s.flags & Ki23) != 0 && !p.melee;
		if ( k == SubFall ) return ShotFailed( s );
		if ( k == SubChicken ) return p.chicken_arms && s.new_hit;
		if ( k == SubFling ) return p.fling && s.new_hit;
		if ( k == SubReachL ) return ShotReachCheck( r, s, p, 0 );
		if ( k == SubReachR ) return ShotReachCheck( r, s, p, 1 );
		if ( k == SubCollapseL ) return (s.flags & Ki1) != 0 && !p.melee && s.since_hit > p.time_before_collapse_wound_leg;
		if ( k == SubCollapseR ) return (s.flags & 2) != 0 && !p.melee && s.since_hit > p.time_before_collapse_wound_leg;
		if ( k == SubLook ) return (s.grab_front && s.since_hit > Kv548) || p.use_head_look;
		if ( k == SubMelee ) return p.melee && s.new_hit;
		return false;
	}
	/// <summary>The exit checks (None for collapse and fall: they never leave).</summary>
	bool ShotExitCheck( int r, ref ShotState s, ShotParams p, int k )
	{
		if ( k == SubHit ) return !s.new_hit;
		if ( k == SubCrouch ) return ShotFailed( s );
		if ( k == SubStiff ) return s.new_hit || ShotFailed( s );
		if ( k == SubReact ) return s.new_hit || ShotFailed( s );
		if ( k == SubLooseL || k == SubLooseR ) return ShotFailed( s );
		if ( k == SubChicken ) return s.since_hit > s.t174 || s.new_hit;
		if ( k == SubFling ) return s.t174 < s.since_hit || s.new_hit;
		if ( k == SubReachL ) return ShotReachDone( r, s, p, 0 );
		if ( k == SubReachR ) return ShotReachDone( r, s, p, 1 );
		if ( k == SubLook ) return !p.use_head_look && (!s.grab_front || s.new_hit);
		if ( k == SubMelee ) return ShotFailed( s ) || s.new_hit;
		return false;
	}
	void ShotEnter( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, int k )
	{
		if ( k == SubHit ) ShotHitEnter( r, ref s, ref p, c );
		else if ( k == SubStiff ) ShotStiffEnter( r, s );
		else if ( k == SubReact ) ShotReactEnter( r, ref s );
		else if ( k == SubFall ) ShotFallEnter( r );
		else if ( k == SubChicken ) ShotChickenEnter( ref s, p );
		else if ( k == SubFling ) ShotFlingEnter( r, ref s, p );
		else if ( k == SubReachL ) ShotReachEnter( ref s, 0 );
		else if ( k == SubReachR ) ShotReachEnter( ref s, 1 );
		else if ( k == SubLook ) { o.has_look_start = true; o.look_stiffness = p.body_stiffness + 1f; o.look_damping = Kv12; }
		else if ( k == SubMelee ) ShotMeleeEnter( r, ref s );
	}
	void ShotTickSub( int r, ref ShotState s, ShotParams p, NmCtx c, ref ShotOutAcc o, int k, float dt )
	{
		if ( k == SubHit ) ShotHitTick( r, ref s, p, ref o );
		else if ( k == SubCrouch ) { if ( c.vel.Length < Kv68 && s.time > Kv116 ) OutSend( r, FbShotKv55 ); }
		else if ( k == SubStiff ) ShotStiffTick( r, ref s, p, dt );
		else if ( k == SubReact ) ShotReactTick( r, ref s, p, c, dt );
		else if ( k == SubLooseL || k == SubLooseR ) ShotLooseTick( r, s );
		else if ( k == SubFall ) ShotFallTick( r, ref s, p, ref o );
		else if ( k == SubChicken ) ShotChickenTick( r, ref s, dt );
		else if ( k == SubFling ) ShotFlingTick( r, ref s, p, c, dt );
		else if ( k == SubReachL || k == SubReachR ) ShotReachTick( r, ref s, c, dt );
		else if ( k == SubCollapseL ) ShotCollapse( r, MaskLl, ref o );
		else if ( k == SubCollapseR ) ShotCollapse( r, MaskLr, ref o );
		else if ( k == SubMelee ) ShotMeleeTick( r, ref s, p, c, ref o, dt );
	}
	void ShotExit( int r, ref ShotState s, ShotParams p, ref ShotOutAcc o, int k )
	{
		if ( k == SubStiff ) { if ( !(s.new_hit && s.loose < 1f) ) s.loose = 0f; }
		else if ( k == SubFling ) ShotFlingExit( r, ref s );
		else if ( k == SubReachL || k == SubReachR ) ShotReachExit( ref s, p );
		else if ( k == SubLook ) o.head_look_stop = true;
		else if ( k == SubMelee ) o.twist_stop = true;
		else if ( k == SubFall ) o.fall_stop = true;
	}
	// ---- Shot::run specialised per sub-behaviour (generated from the five switch functions above: a generic run(k)
	// inlined fifteen times carried every case fifteen times) ----
	void ShotRunHit( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubHit ) && (!s.new_hit) ) { SetSub( ref s, SubHit, false );  }
		if ( !SubOn( s, SubHit ) && (s.new_hit) ) { SetSub( ref s, SubHit, true ); ShotHitEnter( r, ref s, ref p, c ); }
		if ( SubOn( s, SubHit ) ) ShotHitTick( r, ref s, p, ref o );
	}
	void ShotRunCrouch( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubCrouch ) && (ShotFailed( s )) ) { SetSub( ref s, SubCrouch, false );  }
		if ( !SubOn( s, SubCrouch ) && (p.crouching && !ShotFailed( s )) ) { SetSub( ref s, SubCrouch, true );  }
		if ( SubOn( s, SubCrouch ) ) { if ( c.vel.Length < Kv68 && s.time > Kv116 ) OutSend( r, FbShotKv55 ); }
	}
	void ShotRunStiff( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubStiff ) && (s.new_hit || ShotFailed( s )) ) { SetSub( ref s, SubStiff, false ); { if ( !(s.new_hit && s.loose < 1f) ) s.loose = 0f; } }
		if ( !SubOn( s, SubStiff ) && (s.new_hit && !ShotFailed( s )) ) { SetSub( ref s, SubStiff, true ); ShotStiffEnter( r, s ); }
		if ( SubOn( s, SubStiff ) ) ShotStiffTick( r, ref s, p, dt );
	}
	void ShotRunReact( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubReact ) && (s.new_hit || ShotFailed( s )) ) { SetSub( ref s, SubReact, false );  }
		if ( !SubOn( s, SubReact ) && (!BothBusy( r )) ) { SetSub( ref s, SubReact, true ); ShotReactEnter( r, ref s ); }
		if ( SubOn( s, SubReact ) ) ShotReactTick( r, ref s, p, c, dt );
	}
	void ShotRunLooseL( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubLooseL ) && (ShotFailed( s )) ) { SetSub( ref s, SubLooseL, false );  }
		if ( !SubOn( s, SubLooseL ) && (s.time > 1f && (s.flags & Ki54) != 0 && !p.melee) ) { SetSub( ref s, SubLooseL, true );  }
		if ( SubOn( s, SubLooseL ) ) ShotLooseTick( r, s );
	}
	void ShotRunLooseR( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubLooseR ) && (ShotFailed( s )) ) { SetSub( ref s, SubLooseR, false );  }
		if ( !SubOn( s, SubLooseR ) && (s.time > 1f && (s.flags & Ki23) != 0 && !p.melee) ) { SetSub( ref s, SubLooseR, true );  }
		if ( SubOn( s, SubLooseR ) ) ShotLooseTick( r, s );
	}
	void ShotRunFall( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubFall ) && (false) ) { SetSub( ref s, SubFall, false ); o.fall_stop = true; }
		if ( !SubOn( s, SubFall ) && (ShotFailed( s )) ) { SetSub( ref s, SubFall, true ); ShotFallEnter( r ); }
		if ( SubOn( s, SubFall ) ) ShotFallTick( r, ref s, p, ref o );
	}
	void ShotRunChicken( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubChicken ) && (s.since_hit > s.t174 || s.new_hit) ) { SetSub( ref s, SubChicken, false );  }
		if ( !SubOn( s, SubChicken ) && (p.chicken_arms && s.new_hit) ) { SetSub( ref s, SubChicken, true ); ShotChickenEnter( ref s, p ); }
		if ( SubOn( s, SubChicken ) ) ShotChickenTick( r, ref s, dt );
	}
	void ShotRunFling( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubFling ) && (s.t174 < s.since_hit || s.new_hit) ) { SetSub( ref s, SubFling, false ); ShotFlingExit( r, ref s ); }
		if ( !SubOn( s, SubFling ) && (p.fling && s.new_hit) ) { SetSub( ref s, SubFling, true ); ShotFlingEnter( r, ref s, p ); }
		if ( SubOn( s, SubFling ) ) ShotFlingTick( r, ref s, p, c, dt );
	}
	void ShotRunReachL( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubReachL ) && (ShotReachDone( r, s, p, 0 )) ) { SetSub( ref s, SubReachL, false ); ShotReachExit( ref s, p ); }
		if ( !SubOn( s, SubReachL ) && (ShotReachCheck( r, s, p, 0 )) ) { SetSub( ref s, SubReachL, true ); ShotReachEnter( ref s, 0 ); }
		if ( SubOn( s, SubReachL ) ) ShotReachTick( r, ref s, c, dt );
	}
	void ShotRunReachR( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubReachR ) && (ShotReachDone( r, s, p, 1 )) ) { SetSub( ref s, SubReachR, false ); ShotReachExit( ref s, p ); }
		if ( !SubOn( s, SubReachR ) && (ShotReachCheck( r, s, p, 1 )) ) { SetSub( ref s, SubReachR, true ); ShotReachEnter( ref s, 1 ); }
		if ( SubOn( s, SubReachR ) ) ShotReachTick( r, ref s, c, dt );
	}
	void ShotRunCollapseL( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubCollapseL ) && (false) ) { SetSub( ref s, SubCollapseL, false );  }
		if ( !SubOn( s, SubCollapseL ) && ((s.flags & Ki1) != 0 && !p.melee && s.since_hit > p.time_before_collapse_wound_leg) ) { SetSub( ref s, SubCollapseL, true );  }
		if ( SubOn( s, SubCollapseL ) ) ShotCollapse( r, MaskLl, ref o );
	}
	void ShotRunCollapseR( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubCollapseR ) && (false) ) { SetSub( ref s, SubCollapseR, false );  }
		if ( !SubOn( s, SubCollapseR ) && ((s.flags & 2) != 0 && !p.melee && s.since_hit > p.time_before_collapse_wound_leg) ) { SetSub( ref s, SubCollapseR, true );  }
		if ( SubOn( s, SubCollapseR ) ) ShotCollapse( r, MaskLr, ref o );
	}
	void ShotRunLook( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubLook ) && (!p.use_head_look && (!s.grab_front || s.new_hit)) ) { SetSub( ref s, SubLook, false ); o.head_look_stop = true; }
		if ( !SubOn( s, SubLook ) && ((s.grab_front && s.since_hit > Kv548) || p.use_head_look) ) { SetSub( ref s, SubLook, true ); { o.has_look_start = true; o.look_stiffness = p.body_stiffness + 1f; o.look_damping = Kv12; } }
	}
	void ShotRunMelee( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		if ( SubOn( s, SubMelee ) && (ShotFailed( s ) || s.new_hit) ) { SetSub( ref s, SubMelee, false ); o.twist_stop = true; }
		if ( !SubOn( s, SubMelee ) && (p.melee && s.new_hit) ) { SetSub( ref s, SubMelee, true ); ShotMeleeEnter( r, ref s ); }
		if ( SubOn( s, SubMelee ) ) ShotMeleeTick( r, ref s, p, c, ref o, dt );
	}
	/// <summary>Shot::run: leave (exit check, exit), enter (check, enter), then tick while on.</summary>
	void ShotRun( int r, ref ShotState s, ref ShotParams p, NmCtx c, ref ShotOutAcc o, int k, float dt )
	{
		if ( SubOn( s, k ) && ShotExitCheck( r, ref s, p, k ) )
		{
			SetSub( ref s, k, false );
			ShotExit( r, ref s, p, ref o, k );
		}
		if ( !SubOn( s, k ) && ShotEnterCheck( r, ref s, p, k ) )
		{
			SetSub( ref s, k, true );
			ShotEnter( r, ref s, ref p, c, ref o, k );
		}
		if ( SubOn( s, k ) ) ShotTickSub( r, ref s, p, c, ref o, k, dt );
	}

	// ---- Shot::activate / hit / tick / deactivate -------------------------------------------------------------------
	/// <summary>Shot::activate: the shot's timers from the body stiffness; every effector reset to zero with gravity
	/// opposed; the balancer (re)started with the leg offset and steps; the hit taken.</summary>
	void ShotActivate( int r, ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		float bs = p.body_stiffness;
		ShotState s;
		s.new_hit = false; s.no_balance = false; s.since_hit = 0f; s.reach_t0 = 0f; s.reach_t1 = 0f; s.time = 0f;
		s.s150 = Kv117; s.s154 = bs; s.s158 = 1f; s.s15c = bs * Kv545; s.s160 = 1f; s.s164 = bs / Kv117 * Kv25; s.s168 = Kv27 * dt;
		s.s16c = bs * Kv546; s.s170 = Kv27 * dt; s.t174 = p.fling ? Kv207 : Kv547; s.head_t = p.head_look_at_wound_max_timer;
		s.fall0 = 1f; s.fall1 = 1f; s.spin = 0f; s.spin_blend = -1f; s.t190 = 0f; s.t194 = 0f; s.behind = 0f; s.side = 0f;
		s.reach_part0 = -1; s.reach_part1 = -1; s.loose = Kv51; s.wound = new Vector3( 0f, 0f, 0f ); s.hit_local = s.wound; s.normal_local = s.wound;
		s.reach_pos0 = s.wound; s.reach_pos1 = s.wound; s.reach_normal0 = s.wound; s.reach_normal1 = s.wound;
		s.chicken_t = 0f; s.react_t = 0f; s.react_elbow = 0f; s.react_phase = 0f;
		s.r0_pos = s.wound; s.r0_normal = s.wound; s.r1_pos = s.wound; s.r1_normal = s.wound; s.r0_arm = 0; s.r0_part = 0; s.r1_arm = 0; s.r1_part = 0;
		s.r0_off = 0f; s.r0_sign = 0f; s.r1_off = 0f; s.r1_sign = 0f;
		s.cur_reach = 0; s.cur_arm = 0; s.m228 = 0f; s.m248 = 0f; s.m24c = 0f; s.m250 = 0f; s.m254 = 0f;
		s.f258 = 0f; s.f25c = 0f; s.f260 = 0f; s.f264 = 0f; s.f268 = 0f; s.f26c = 0; s.f270 = 0f; s.f274 = 0f; s.f278_0 = false; s.f278_1 = false;
		s.flags = Ki257; s.grab_front = false; s.sub = 0;
		for ( int j = 0; j < Joints; j++ )
		{
			EffReset( r, j );
			SetDesired( r, j, new Vector3( 0f, 0f, 0f ) );
			SetOpposeGravity( r, j, 1f );
		}
		if ( !s.no_balance )
		{
			o.dbm = 1;
			if ( !p.chicken_arms ) { o.has_leg_offset = true; o.leg_offset = -Kv131; }
			o.has_steps = true; o.dbm_steps = p.max_steps + 1;
			if ( p.crouching ) { o.has_knee_scale = true; o.knee_scale = 0.5f; }
		}
		if ( p.use_catch_fall_on_fall )
		{
			if ( (s.flags & 1) == 0 ) o.hold_stiffness = true;
		}
		if ( BothBusy( r ) )
		{
			CtxRelax( r, 1f, MaskUa );
			SetStiffnessMask( r, Kv21, 1f, MaskUa, -1f );
		}
		s.new_hit = true;
		StoreShotParams( r, 0, p );
		StoreShot( r, s );
	}

	/// <summary>Shot::tick.</summary>
	void ShotTick( int r, NmCtx c, ref ShotOutAcc o, float dt )
	{
		var p = LoadShotParams( r, 0 );
		var s = LoadShot( r );
		s.t190 = MathF.Min( s.t190 + dt, s.t194 );
		s.fall0 = 1f - s.t190 / (s.t194 + Kv4);
		s.fall1 = s.t190 <= Kv78 * s.t194 ? 1f : 0f;
		s.s170 = Kv27 * dt; s.s168 = Kv27 * dt;
		s.time += dt; s.since_hit += dt; s.reach_t0 += dt; s.reach_t1 += dt;
		if ( s.t190 == s.t194 && s.t194 != 0f )
		{
			OutSend( r, FbShotKv55 );
			s.flags |= 1;
		}
		if ( c.dbm_failed ) s.flags |= 1;
		if ( p.spine_pain_time > 0f && !p.melee )
		{
			float k = (p.spine_pain_time - s.since_hit) / p.spine_pain_time;
			if ( k > 0f )
			{
				float lean = p.spine_pain_multiplier * k;
				if ( s.behind > 0f ) lean *= Kv18;
				int bp = p.body_part;
				if ( bp == Hip( 0 ) + 1 || bp == Knee( 0 ) + 1 || bp == Hip( 1 ) + 1 || bp == Knee( 1 ) + 1 ) lean *= Kv237;
				float tw = s.side * p.spine_pain_twist_multiplier * k * -Kv31;
				CtxSpineAll( r, lean, tw, tw );
				for ( int q = 0; q < 4; q++ ) EffBlendToZero( r, SpineJ( q ), 1f - lean );
			}
		}
		if ( ShotFailed( s ) || s.no_balance ) o.dbm = 0;
		ShotRunHit( r, ref s, ref p, c, ref o, dt );
		s.wound = MPoint( PartOf( r, p.body_part ).m, s.hit_local );
		ShotShockSpin( r, ref s, p, c, dt );
		if ( s.head_t < 0f && p.use_head_look )
		{
			s.head_t += dt;
			o.has_look_target = true; o.look_target = p.head_look;
			if ( s.head_t > 0f ) s.head_t = CtxRand( r, p.head_look_at_wound_min_timer, p.head_look_at_wound_max_timer );
		}
		else
		{
			s.head_t -= dt;
			o.has_look_target = true; o.look_target = s.wound;
			if ( s.head_t < 0f )
			{
				s.head_t = -CtxRand( r, p.head_look_at_head_pos_max_timer, p.head_look_at_head_pos_min_timer );
				OutSend( r, FbShotKv127 );
			}
		}
		ShotRunCrouch( r, ref s, ref p, c, ref o, dt );
		ShotRunStiff( r, ref s, ref p, c, ref o, dt );
		ShotRunReact( r, ref s, ref p, c, ref o, dt );
		s.cur_arm = 0;
		ShotRunLooseL( r, ref s, ref p, c, ref o, dt );
		s.cur_arm = 1;
		ShotRunLooseR( r, ref s, ref p, c, ref o, dt );
		ShotRunFall( r, ref s, ref p, c, ref o, dt );
		ShotRunChicken( r, ref s, ref p, c, ref o, dt );
		ShotRunFling( r, ref s, ref p, c, ref o, dt );
		s.cur_reach = 0;
		ShotRunReachL( r, ref s, ref p, c, ref o, dt );
		s.cur_reach = 1;
		ShotRunReachR( r, ref s, ref p, c, ref o, dt );
		ShotRunCollapseL( r, ref s, ref p, c, ref o, dt );
		ShotRunCollapseR( r, ref s, ref p, c, ref o, dt );
		ShotRunLook( r, ref s, ref p, c, ref o, dt );
		ShotRunMelee( r, ref s, ref p, c, ref o, dt );
		s.new_hit = false;
		StoreShotParams( r, 0, p );
		StoreShot( r, s );
	}

	/// <summary>Shot::deactivate: the running sub-behaviours' exits, the active flag cleared.</summary>
	void ShotDeactivate( int r, ref ShotOutAcc o )
	{
		var s = LoadShot( r ); var p = LoadShotParams( r, 0 );
		if ( (s.flags & Ki257) == 0 ) return;
		for ( int e = 0; e < 7; e++ )
		{
			int k = e == 0 ? SubReachL : (e == 1 ? SubReachR : (e == 2 ? SubStiff : (e == 3 ? SubLook : (e == 4 ? SubFall : (e == 5 ? SubFling : SubMelee)))));
			if ( !SubOn( s, k ) ) continue;
			SetSub( ref s, k, false );
			ShotExit( r, ref s, p, ref o, k );
		}
		s.flags &= Ki191;
		StoreShot( r, s );
	}

	/// <summary>Shot::shock_spin: a hit on the trunk (or always) spins the spine about its axis, decaying.</summary>
	void ShotShockSpin( int r, ref ShotState s, ShotParams p, NmCtx c, float dt )
	{
		int bp = p.body_part;
		bool there = (bp == 0 || bp == Ki22 || bp == Ki23 || bp == Ki104 || bp == Ki81 || bp == Ki113 || bp == Ki55)
			|| bp == ClavicleOf( 0 ) + 1 || bp == ShoulderOf( 0 ) + 1 || bp == ClavicleOf( 1 ) + 1 || bp == ShoulderOf( 1 ) + 1;
		if ( !(p.add_shock_spin && (p.always_add_shock_spin || there)) ) return;
		if ( s.new_hit && s.spin_blend < 0f )
		{
			if ( p.randomize_shock_spin_direction )
			{
				s.spin = CtxRand( r, p.shock_spin_min, p.shock_spin_max );
				if ( (((uint)(CharRandom( r ) * Kv531)) & 1u) != 0u ) s.spin = -s.spin;
			}
			else
			{
				var up = c.up;
				var v = p.hit_point - c.com;
				var d = up * -Vector3.Dot( up, v ) + v;
				if ( bp == PartHead && p.melee ) d = VNorm( d );
				float rr = CtxRand( r, p.shock_spin_min, p.shock_spin_max );
				var x = Vector3.Cross( VNorm( p.bullet_vel ), d );
				s.spin = -(rr * Vector3.Dot( up, x ));
			}
			s.spin_blend = 1f;
		}
		if ( s.spin_blend >= 0f )
		{
			var axis = VNorm( JointPos( r, SpineJ( Ki0 ) ) - JointPos( r, SpineJ( 0 ) ) ) * (s.spin * s.spin_blend);
			float k = p.shock_spin_scale_per_component;
			OutTorque( r, Ki104, axis );
			OutTorque( r, Ki23, axis * k );
			OutTorque( r, Ki81, axis * k );
			OutTorque( r, Ki22, axis * k * k );
			OutTorque( r, bp, axis * k * k );
			if ( p.shock_spin_lift_force_mult > 0f )
			{
				var ak = axis * k * k;
				var f = new Vector3( MathF.Abs( ak.x ), MathF.Abs( ak.y ), MathF.Abs( ak.z ) ) * p.shock_spin_lift_force_mult;
				OutForce( r, Ki104, f );
				OutForce( r, Ki81, f * k );
				OutForce( r, Ki22, f * k * k );
				OutForce( r, bp, f * k * k );
			}
			s.spin_blend = (p.shock_spin_decay_mult * dt) * (-1f - s.spin_blend) + s.spin_blend;
		}
	}

	/// <summary>Shot::hit_enter: from behind, the exit wound on the front (the self probe back along the bullet); the
	/// hit point and normal in the hit part's frame; which side of the body was hit.</summary>
	void ShotHitEnter( int r, ref ShotState s, ref ShotParams p, NmCtx c )
	{
		s.since_hit = 0f;
		s.behind = -Vector3.Dot( p.bullet_vel, c.m.c );
		var at = p.hit_point; var normal = p.normal;
		if ( s.behind >= 0f )
		{
			var far = at + VNorm( p.bullet_vel ) * Kv116;
			int hk; Vector3 hx, hn;
			if ( DollProbe( r, far, at, out hk, out hx, out hn ) ) { p.body_part = hk; at = hx; normal = hn; }
		}
		var m = PartOf( r, p.body_part ).m;
		s.hit_local = MLocal( m, at - m.d );
		s.normal_local = new Vector3( Vector3.Dot( m.a, normal ), Vector3.Dot( m.b, normal ), Vector3.Dot( m.c, normal ) );
		int bp = p.body_part;
		bool trunk = bp == 0 || bp == Ki22 || bp == Ki23 || bp == Ki104 || bp == Ki81 || bp == Ki113 || bp == Ki55;
		var from = trunk ? HlAt( r, bp ) : c.com;
		s.side = Clamp( Vector3.Dot( at - from, c.m.a ), -2f, 2f );
	}

	/// <summary>Shot::hit_tick: which leg collapses, which arm hangs loose, which hands reach for the wound.</summary>
	void ShotHitTick( int r, ref ShotState s, ShotParams p, ref ShotOutAcc o )
	{
		int part = p.body_part;
		s.grab_front = p.reach_for_wound && s.behind < 0f && part != Ki55 && part != Ki113;
		var ll = LimbOf4( 2 ); var rl = LimbOf4( Ki0 ); var la = LimbOf4( 0 ); var ra = LimbOf4( 1 );
		if ( LimbHasPart( ll, part, true ) ) s.flags |= Ki1;
		if ( LimbHasPart( rl, part, true ) ) s.flags |= 2;
		o.has_steps = true; o.dbm_steps = p.max_steps + 1;
		bool lhit = LimbHasPart( la, part, false );
		bool rhit = LimbHasPart( ra, part, false );
		bool thigh = (part == ll.p1 || part == rl.p1) && s.reach_part0 < 0 && s.reach_part1 < 0;
		if ( lhit && part != la.p0 && s.reach_part0 < 0 ) s.flags |= Ki54;
		if ( rhit && part != ra.p0 && s.reach_part1 < 0 ) s.flags |= Ki23;
		bool r7 = s.side > -Kv68 && !lhit;
		bool r8 = s.side <= Kv68 && !rhit;
		if ( CharBusy( r, 0 ) && !lhit ) r8 = true;
		if ( CharBusy( r, 1 ) && !rhit ) r7 = true;
		if ( p.no_reach0 ) r7 = false;
		if ( p.no_reach1 ) r8 = false;
		if ( (rhit || thigh || r7) && (s.flags & Ki54) == 0 )
		{
			s.reach_part0 = part; s.reach_pos0 = s.hit_local; s.reach_normal0 = s.normal_local; s.reach_t0 = 0f;
			s.flags |= Ki188;
		}
		if ( (lhit || thigh || r8) && (s.flags & Ki23) == 0 )
		{
			s.reach_part1 = part; s.reach_pos1 = s.hit_local; s.reach_normal1 = s.normal_local; s.reach_t1 = -Kv78;
			s.flags |= Ki7;
		}
	}

	/// <summary>Shot::stiff_enter.</summary>
	void ShotStiffEnter( int r, ShotState s )
	{
		SetStiffnessMask( r, Kv35, 0.5f, MaskLb, -1f );
		SetStiffnessMask( r, s.s154 * 0.5f, 0.5f, MaskUs, Kv51 );
		SetStiffnessMask( r, s.s15c * 0.5f, 0.5f, MaskUa, Kv51 );
		SetStiffnessMask( r, s.s16c * 0.5f, Kv24, MaskUw, Kv51 );
		SetStiffnessMask( r, s.s164 * 0.5f, Kv24, MaskUn, Kv51 );
	}

	/// <summary>Shot::stiff_tick: the body's gravity opposition and stiffness fading as the shot runs out, the looseness
	/// recovering, the knees going when the legs fold.</summary>
	void ShotStiffTick( int r, ref ShotState s, ShotParams p, float dt )
	{
		float og = (s.fall0 + 1f) * 0.5f;
		bool both = BothBusy( r );
		for ( int i = 0; i < 2; i++ )
		{
			var l = LimbOf4( i );
			SetOpposeGravity( r, l.e0, both ? 1f : og ); SetOpposeGravity( r, l.e1, both ? 1f : og ); SetOpposeGravity( r, l.e2, both ? 1f : og );
			SetOpposeGravity( r, l.e3, og );
		}
		for ( int q = 0; q < 4; q++ ) SetOpposeGravity( r, SpineJ( q ), s.fall0 + 1f );
		SetOpposeGravity( r, Neck0, 1f ); SetOpposeGravity( r, Neck1, 1f );
		for ( int i = 0; i < 2; i++ )
		{
			SetOpposeGravity( r, Hip( i ), og ); SetOpposeGravity( r, Knee( i ), og ); SetOpposeGravity( r, Ankle( i ), s.fall1 * 2f );
		}
		SetStiffnessMask( r, s.fall1 * Kv32 + Kv64, (s.fall1 + 1f) * 0.5f, MaskLb, -1f );
		for ( int i = 0; i < 2; i++ )
		{
			SetMuscleStiffness( r, Ankle( i ), Kv31 );
			EffSetStiffness( r, Ankle( i ), s.fall1 * Kv137 + Kv5, 1f, -1f );
		}
		float f27 = Kv31 / (Kv103 * dt) + Kv31;
		float f29 = p.looseness_amount * s.loose + (1f - p.looseness_amount);
		SetStiffnessMask( r, s.s154 * og, s.s158 * f29, MaskUs, f29 );
		SetStiffnessMask( r, s.s15c * og, s.s160 * f29, MaskUa, f29 * 0.5f );
		SetStiffnessMask( r, s.s154 * og, s.s158 * f29, MaskUc, f29 );
		SetStiffnessMask( r, MathF.Min( s.s16c * og, f27 ), s.s170, MaskUw, f29 * 0.5f );
		SetStiffnessMask( r, MathF.Min( s.s164 * og, f27 ), s.s168 * f29, MaskUn, f29 * 0.5f );
		if ( p.stable_hands_and_neck )
		{
			SetStiffnessMask( r, p.body_stiffness + 1f, 1f, MaskUw, -1f );
			SetStiffnessMask( r, p.body_stiffness + 1f, 1f, MaskUn, -1f );
		}
		if ( p.reach_for_wound && s.reach_t0 > p.grab_hold_time && s.reach_t1 > p.grab_hold_time )
		{
			SetStiffnessMask( r, p.body_stiffness + 1f, Kv12, MaskUn, 0.5f );
			SetDesired( r, Neck0, new Vector3( 0f, 0f, 0f ) ); SetDesired( r, Neck1, new Vector3( 0f, 0f, 0f ) );
		}
		s.loose = MathF.Min( dt * Kv33 + s.loose, 1f );
		if ( s.fall0 < Kv24 ) { SetMuscleStiffness( r, Knee( 0 ), s.fall0 * 2f + 0.5f ); SetMuscleStiffness( r, Knee( 1 ), s.fall0 * 2f + 0.5f ); }
		if ( both ) SetStiffnessMask( r, Kv21, 1f, MaskUa, -1f );
	}

	/// <summary>Shot::react_enter: the arms' flail phase and elbow.</summary>
	void ShotReactEnter( int r, ref ShotState s )
	{
		s.react_t = 0f;
		s.react_elbow = (float)(CharRandomBits( r ) & (uint)Ki196) * Kv549 + Kv116;
		s.react_phase = CharRandom( r ) - 0.5f;
		if ( s.behind > 0f ) s.react_phase = CharRandom( r ) * Kv84 - 2f;
	}

	static float Deadzone( float x, float d ) => x > d ? x - d : (x < -d ? x + d : 0f);

	/// <summary>Shot::react_tick: the arms flail out against the chest's motion, more the less upright the body.</summary>
	void ShotReactTick( int r, ref ShotState s, ShotParams p, NmCtx c, float dt )
	{
		s.react_t += dt;
		var v = PartOf( r, Ki81 ).v;
		float ratio = (s.t190 + Kv72) / (s.t194 + Kv72);
		float f10 = ((1f - ratio) + 1f) * 0.5f;
		var h = c.up * -Vector3.Dot( c.m.b, c.up ) + c.m.b;
		float f13 = (1f - h.Length) * p.p84 * f10;
		float va = Vector3.Dot( v, c.m.a ), vc = Vector3.Dot( v, c.m.c );
		float f28 = Deadzone( va - vc, Kv68 );
		float f27 = Deadzone( -vc - va, Kv68 );
		float f25 = MathF.Min( MathF.Abs( f28 ) * f13 * 0.5f, 1f );
		float f23 = MathF.Min( MathF.Abs( f27 ) * f13 * 0.5f, 1f );
		float ph = s.react_t * Kv64 + s.react_phase;
		ph += s.behind < 0f ? Kv550 : -Kv551;
		float f24 = -MathF.Sin( ph ) * Kv80;
		float sn = -Kv80 * MathF.Cos( ph );
		float f22 = f28 < 0f ? -sn : sn;
		float f12 = f27 < 0f ? -sn : sn;
		if ( p.melee ) { f25 *= Kv74; f23 *= Kv20; }
		for ( int i = 0; i < 2; i++ )
		{
			float f = i == 0 ? f22 : f12, k = i == 0 ? f25 : f23;
			var l = LimbOf4( i );
			float tw = i == 0 ? (f24 * Kv119 - Kv119) * k : (f24 * 0.5f - Kv74) * k;
			SetDesiredK( r, l.e0, 0, f * k * 0.5f );
			SetDesiredK( r, l.e0, 1, (f24 * k - Kv179) * Kv116 );
			SetDesired( r, l.e1, new Vector3( f * k * Kv136, ((f24 - 2f) * k + Kv136) * Kv119, tw ) );
			SetDesiredK( r, l.e2, 0, ((f + 2f) * k) * 0.5f + s.react_elbow );
			SetOpposeGravity( r, l.e0, 0f ); SetOpposeGravity( r, l.e1, 0f ); SetOpposeGravity( r, l.e2, 0f );
			if ( k < 0.5f )
			{
				float w = 2f * k;
				for ( int q = 0; q < 3; q++ )
				{
					int j = q == 0 ? l.e1 : (q == 1 ? l.e0 : l.e2);
					var a = Actual( r, j );
					SetDesired( r, j, a * (1f - w) + Desired( r, j ) * w );
				}
			}
			var wd = Desired( r, l.e3 );
			SetDesired( r, l.e3, new Vector3( wd.x * 0.5f, wd.y * 0.5f, 0f ) );
		}
	}

	/// <summary>Shot::loose_tick: the hit arm hangs.</summary>
	void ShotLooseTick( int r, ShotState s )
	{
		var l = LimbOf4( s.cur_arm );
		SetDesiredK( r, l.e0, 1, CharLimit( l.e0, 2 ) * 0.5f );
		SetDesired( r, l.e1, new Vector3( 1f, Kv74, 0.5f ) );
		SetDesiredK( r, l.e2, 0, 1f );
	}

	/// <summary>Shot::fall_enter: everything reset, soft, holding the pose it falls in.</summary>
	void ShotFallEnter( int r )
	{
		for ( int j = 0; j < Joints; j++ ) EffReset( r, j );
		SetStiffnessMask( r, Kv64, Kv18, MaskLb, -1f );
		SetStiffnessMask( r, Kv137, Kv18, MaskUb, -1f );
		for ( int j = 0; j < Joints; j++ ) SetDesired( r, j, Actual( r, j ) );
	}

	/// <summary>Shot::fall_tick: the spine and hips oppose gravity; a roll-up, or (useCatchFallOnFall) a catchFall
	/// started at once in the main step.</summary>
	void ShotFallTick( int r, ref ShotState s, ShotParams p, ref ShotOutAcc o )
	{
		float k = p.body_stiffness / s.s150;
		if ( s.new_hit )
		{
			for ( int j = 0; j < Joints; j++ ) EffReset( r, j );
			SetStiffnessMask( r, k * Kv64, Kv18, MaskLb, -1f );
			SetStiffnessMask( r, k * Kv137, Kv18, MaskUb, -1f );
		}
		for ( int q = 0; q < 4; q++ ) SetOpposeGravity( r, SpineJ( q ), 2f );
		SetOpposeGravity( r, Neck0, 2f ); SetOpposeGravity( r, Neck1, 2f );
		SetOpposeGravity( r, Hip( 0 ), 2f ); SetOpposeGravity( r, Hip( 1 ), 2f );
		if ( !p.use_catch_fall_on_fall ) { o.has_roll_up = true; o.roll_up = k * Kv137; }
		else
		{
			float bs = p.body_stiffness;
			float legs = bs * Kv24, torso = bs * Kv74, arms = bs * Kv28;
			if ( !p.melee )
			{
				float a = (s.fall0 + 1f) * 0.5f;
				arms *= a; torso *= a;
				legs *= (s.fall1 + 1f) * 0.5f;
			}
			o.has_catch_fall = true; o.cf_legs = legs; o.cf_torso = torso; o.cf_arms = arms;
			if ( o.ctx_tick && !CfActive( r ) )
			{
				var cp = CfDefaults();
				cp.torso_stiffness = torso; cp.legs_stiffness = legs; cp.arms_stiffness = arms;
				CfBegin( r, cp );
			}
		}
	}

	/// <summary>Shot::chicken_enter.</summary>
	void ShotChickenEnter( ref ShotState s, ShotParams p )
	{
		float k = (1f / s.s150) * p.body_stiffness;
		s.chicken_t = 0f;
		s.s158 = 1f; s.s160 = 1f;
		s.s154 = k * Kv126; s.s15c = k * Kv126;
		s.s16c = k * Kv25; s.s164 = k * Kv25;
	}

	/// <summary>Shot::chicken_tick: the arms tucked like wings, flapping down.</summary>
	void ShotChickenTick( int r, ref ShotState s, float dt )
	{
		var l = LimbOf4( 0 ); var rt = LimbOf4( 1 );
		SetDesired( r, l.e0, new Vector3( -Kv116, -Kv9, 0f ) );
		SetDesired( r, l.e1, new Vector3( 0f, Kv552, -Kv140 ) );
		SetDesiredK( r, l.e2, 0, 1f );
		SetDesired( r, l.e3, new Vector3( -Kv116, Kv9, Kv116 ) );
		SetDesired( r, rt.e0, new Vector3( -0.5f, -Kv9, 0f ) );
		SetDesired( r, rt.e1, new Vector3( Kv68, Kv552, -Kv116 ) );
		SetDesiredK( r, rt.e2, 0, Kv12 );
		SetDesired( r, rt.e3, new Vector3( -Kv17, Kv17, Kv116 ) );
		SetDesiredK( r, SpineJ( 0 ), 0, Kv68 ); SetDesiredK( r, SpineJ( 1 ), 0, Kv68 ); SetDesiredK( r, SpineJ( 2 ), 0, Kv68 );
		SetDesiredK( r, SpineJ( 3 ), 0, -Kv24 );
		SetDesiredK( r, Neck1, 0, -Kv24 );
		SetDesiredK( r, Neck1, 1, -Kv60 );
		SetDesiredK( r, Neck0, 0, -Kv24 );
		s.chicken_t += dt;
		float t = s.chicken_t;
		float k = 1f - MathF.Min( t / s.t174, 1f );
		SetDesiredK( r, l.e1, 2, MathF.Cos( Kv201 * t ) * k + DesiredK( r, l.e1, 2 ) );
		SetDesiredK( r, rt.e1, 2, MathF.Cos( t * Kv31 + 0.5f ) * k + DesiredK( r, rt.e1, 2 ) );
		s.s15c = (MathF.Min( 2f * t, 1f ) + 1f) * Kv32;
		EffSetStiffness( r, ElbowOf( 0 ), s.s15c, 1f, -1f ); EffSetStiffness( r, ElbowOf( 1 ), s.s15c, 1f, -1f );
	}

	/// <summary>Shot::fling_enter: which limb flings (by the hit part), the timers, the bullet's direction in the chest
	/// frame.</summary>
	void ShotFlingEnter( int r, ref ShotState s, ShotParams p )
	{
		s.f258 = 0f; s.f264 = 0f; s.f25c = 0f; s.f260 = 0f;
		s.f278_0 = true; s.f278_1 = true;
		s.f26c = 0;
		if ( ShotFailed( s ) )
		{
			SetStiffnessMask( r, Kv30, 0.5f, MaskUk, -1f );
			s.f278_0 = false; s.f278_1 = false;
			s.f264 = Kv5;
		}
		else
		{
			int part = p.body_part;
			var ll = LimbOf4( 2 ); var rl = LimbOf4( Ki0 ); var la = LimbOf4( 0 ); var ra = LimbOf4( 1 );
			if ( part == ll.p3 || part == ll.p2 ) s.f26c = 1;
			else if ( part == rl.p2 || part == rl.p3 ) s.f26c = 2;
			else if ( part == la.p3 || part == ra.p3 || part == la.p2 || part == ra.p2 ) s.f26c = Ki0;
			else { s.f264 = 1f; s.f25c = 1f; s.f260 = 1f; s.f26c = Ki1; }
			if ( s.f26c <= 2 ) s.no_balance = true;
		}
		var v = VNorm( p.bullet_vel );
		var m = PartOf( r, Ki104 ).m;
		float k = (1f / s.s150) * p.body_stiffness;
		s.f268 = s.t174 * Kv553;
		s.s164 = k * Kv31; s.s16c = k * Kv31;
		s.s154 = k * Kv21;
		s.s15c = k * Kv126;
		s.f270 = Vector3.Dot( v, m.b );
		s.f274 = Vector3.Dot( v, m.c );
		for ( int i = 0; i < 2; i++ )
		{
			var l = LimbOf4( i );
			SetOpposeGravity( r, l.e1, 1f ); SetOpposeGravity( r, l.e0, 1f ); SetOpposeGravity( r, l.e2, 1f );
		}
	}

	/// <summary>Shot::fling_tick: the arms swing out round the wound and the hit leg kicks up.</summary>
	void ShotFlingTick( int r, ref ShotState s, ShotParams p, NmCtx c, float dt )
	{
		s.f258 += dt;
		if ( ShotFailed( s ) )
		{
			SetStiffnessMask( r, Kv139, 0.5f, MaskUk, 0.5f );
			SetStiffnessMask( r, Kv21, 0.5f, MaskUa, 0.5f );
			CtxSpineLean( r, s.f274 * Kv32, -s.f270 );
			return;
		}
		var a = VNorm( Shz( c.m.a, c.up ) );
		var d = VNorm( Shz( s.wound - c.com, c.up ) );
		float f27 = -(a.x * d.x) * Kv17 + ((a.z * d.z) * -Kv17 - (a.y * d.y) * Kv17);
		SetStiffnessMask( r, Kv126, 0.5f, MaskUa, Kv17 );
		SetStiffnessMask( r, Kv21, 0.5f, MaskUw, -1f );
		float f30 = 0f;
		const float Pi = 3.14159265f;
		if ( s.f278_0 )
		{
			float x = MathF.Min( MathF.Abs( s.f25c ) * ((s.f258 / s.f268) * Pi - f27 + Kv74), Kv64 );
			if ( x == Kv64 ) s.f278_0 = false;
			x = Clamp( x, 0f, Kv554 );
			f30 = x;
			var l = LimbOf4( 0 );
			SetDesiredK( r, l.e2, 0, MathF.Abs( s.f25c ) * MathF.Min( Kv84 - x, Kv555 ) * Kv128 );
			SetDesiredK( r, l.e0, 0, MathF.Sin( x ) * Kv119 + (p.fling_width * Kv556 - Kv60) );
			SetDesiredK( r, l.e0, 1, MathF.Cos( x ) - 0.5f );
			SetDesiredK( r, l.e1, 0, MathF.Sin( x ) * 0.5f );
			SetDesiredK( r, l.e1, 1, (Kv12 - p.fling_width) * MathF.Cos( x ) );
			SetDesiredK( r, l.e1, 2, MathF.Sin( x ) * -Kv33 - 1f );
		}
		else SetStiffnessMask( r, Kv137, 0.5f, MaskUl, -1f );
		if ( s.f278_1 )
		{
			float x = MathF.Min( MathF.Abs( s.f260 ) * ((s.f258 / s.f268) * Pi + f27 + Kv74), Kv186 );
			if ( x == Kv186 ) s.f278_1 = false;
			x = Clamp( x, 0f, Kv557 );
			f30 = x;
			var l = LimbOf4( 1 );
			SetDesiredK( r, l.e2, 0, MathF.Abs( s.f260 ) * MathF.Min( Kv84 - x, Kv555 ) * Kv33 );
			SetDesiredK( r, l.e0, 0, MathF.Sin( x ) * Kv119 + (p.fling_width * Kv10 - Kv17) );
			SetDesiredK( r, l.e0, 1, MathF.Cos( x ) - 0.5f );
			SetDesiredK( r, l.e1, 0, MathF.Sin( x ) * 0.5f );
			SetDesiredK( r, l.e1, 1, (Kv519 - p.fling_width) * MathF.Cos( x ) );
			SetDesiredK( r, l.e1, 2, MathF.Sin( x ) * -Kv33 - 1f );
		}
		else SetStiffnessMask( r, Kv137, 0.5f, MaskUr, -1f );
		SetDesiredK( r, Neck0, 2, MathF.Sin( f30 ) * -Kv24 );
		CtxSpineLean( r, s.f274 * s.f264 * -Kv24, s.f270 * Kv9 );
		SetDesiredK( r, Neck0, 0, -(MathF.Abs( s.f274 ) * s.f264 ) ); SetDesiredK( r, Neck0, 1, s.f270 );
		SetDesiredK( r, Neck1, 0, -(MathF.Abs( s.f274 ) * s.f264 ) ); SetDesiredK( r, Neck1, 1, s.f270 );
		for ( int i = 0; i < 2; i++ )
		{
			int n = i + 1;
			bool on = i == 0 ? s.f278_0 : s.f278_1;
			if ( s.f26c != n || !on ) continue;
			var lg = LimbOf4( 2 + i );
			var t = c.up * Kv119 + PartOf( r, lg.p3 ).m.d;
			float side = i == 0 ? 1f : -1f;
			LimbIk( r, lg.e1, lg.e2, lg.p0, lg.p3, t, 0f, 1f, side, -1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
		}
		if ( s.f258 > Kv60 && (s.f26c == 1 || s.f26c == 2) ) s.no_balance = false;
	}

	/// <summary>Shot::fling_exit.</summary>
	void ShotFlingExit( int r, ref ShotState s )
	{
		SetDesired( r, Neck1, new Vector3( 0f, 0f, 0f ) ); SetDesired( r, Neck0, new Vector3( 0f, 0f, 0f ) );
		CtxSpineLean( r, 0f, 0f );
		s.s154 = Kv21; s.s15c = Kv21;
		s.s164 = Kv558; s.s16c = Kv558;
	}

	bool ShotReachCheck( int r, ShotState s, ShotParams p, int i )
	{
		int bit = i == 0 ? Ki188 : Ki7;
		float rt = i == 0 ? s.reach_t0 : s.reach_t1;
		return !BothBusy( r ) && p.reach_for_wound && s.since_hit > p.time_before_reach_for_wound && (s.flags & bit) != 0 && rt < p.grab_hold_time && !CharBusy( r, i );
	}
	void ShotReachEnter( ref ShotState s, int i )
	{
		if ( i == 0 ) { s.r0_pos = s.reach_pos0; s.r0_normal = s.reach_normal0; s.r0_arm = 0; s.r0_part = s.reach_part0 < 0 ? 0 : s.reach_part0; s.r0_off = Kv60; s.r0_sign = 1f; s.flags &= ~Ki188; }
		else { s.r1_pos = s.reach_pos1; s.r1_normal = s.reach_normal1; s.r1_arm = 1; s.r1_part = s.reach_part1 < 0 ? 0 : s.reach_part1; s.r1_off = -Kv60; s.r1_sign = 1f; s.flags &= ~Ki7; }
	}
	bool ShotReachDone( int r, ShotState s, ShotParams p, int i )
	{
		int bit = i == 0 ? Ki188 : Ki7;
		float rt = i == 0 ? s.reach_t0 : s.reach_t1;
		return (s.flags & bit) != 0 || rt > p.grab_hold_time || CharBusy( r, i ) || !p.reach_for_wound;
	}
	void ShotReachExit( ref ShotState s, ShotParams p )
	{
		float g = p.grab_hold_time;
		if ( s.reach_t0 > g && s.reach_t1 > g ) s.grab_front = false;
	}

	/// <summary>Shot::reach_tick: the hand to the wound (offset off the body), the palm on it, the pull holding it there.</summary>
	void ShotReachTick( int r, ref ShotState s, NmCtx c, float dt )
	{
		int i = s.cur_reach;
		var rpos = i == 0 ? s.r0_pos : s.r1_pos; var rnormal = i == 0 ? s.r0_normal : s.r1_normal;
		int rarm = i == 0 ? s.r0_arm : s.r1_arm, rpart = i == 0 ? s.r0_part : s.r1_part;
		float rsign = i == 0 ? s.r0_sign : s.r1_sign;
		var l = LimbOf4( rarm );
		if ( rpart == 0 || rpart == Ki22 || rpart == Ki23 )
		{
			SetDesiredK( r, l.e0, 0, CharLimit( l.e0, 1 ) );
			SetDesiredK( r, l.e0, 1, CharLimit( l.e0, Ki0 ) * 0.5f );
		}
		else
		{
			SetDesiredK( r, l.e0, 0, CharLimit( l.e0, 1 ) * 0.5f );
			SetDesiredK( r, l.e0, 1, CharLimit( l.e0, 2 ) * Kv119 );
		}
		SetOpposeGravity( r, l.e1, 1f ); SetOpposeGravity( r, l.e0, 1f ); SetOpposeGravity( r, l.e2, 1f );
		var m = PartOf( r, rpart ).m;
		var t = MPoint( m, rpos );
		var n = MWorld( m, rnormal ) * rsign;
		var v = VNorm( n - c.m.c );
		var dh = HlAt( r, l.p3 ) - t;
		float sd = Vector3.Dot( dh, v );
		dh -= v * (-sd >= 0f ? 0f : sd);
		float len = dh.Length;
		var t2 = v * MathF.Min( len * 0.5f - Kv68, Kv17 ) + t;
		var pelvis = HlAt( r, 0 );
		var av = t - pelvis; var bv = HlAt( r, Ki81 ) - pelvis;
		float along = Clamp( Vector3.Dot( av, bv ) / Vector3.Dot( bv, bv ), 0f, Kv20 );
		float yaw = -along * Kv33 + 1f;
		if ( yaw < 0f ) yaw *= 1f - MathF.Min( len * Kv33, 1f );
		var lg2 = LimbOf4( 2 ); var lg3 = LimbOf4( Ki0 );
		if ( rpart == lg2.p1 || rpart == lg3.p1 || rpart == lg2.p2 || rpart == lg3.p2 ) yaw = 1f;
		float side = i == 0 ? 1f : -1f;
		LimbIk( r, l.e1, l.e2, l.p0, l.p3, t2, yaw + Kv78 * side, 0f, side, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
		float ret = ShotWrist( r, l, t, n, side );
		if ( ret < 0f && rpart != PartHead )
		{
			if ( i == 0 ) s.r0_sign = -s.r0_sign; else s.r1_sign = -s.r1_sign;
		}
		float strength = s.t190 >= s.t194 && s.t194 != 0f ? 0.5f : Kv84;
		ShotPull( r, l, t, i == 0 ? s.r0_sign : s.r1_sign, strength, Kv78, rpart, dt );
		EffBlendToZero( r, l.e0, 0.5f );
	}

	/// <summary>Shot::collapse: the hit leg gives (the balancer's knees soften, its acceleration goes negative).</summary>
	void ShotCollapse( int r, int mask, ref ShotOutAcc o )
	{
		SetStiffnessMask( r, Kv64, 1f, mask, -1f );
		o.has_knee_scale = true; o.knee_scale = Kv560;
		o.has_acc = true; o.acc = -0.5f;
	}

	/// <summary>Shot::melee_enter: the stance's yaw, the spine straight.</summary>
	void ShotMeleeEnter( int r, ref ShotState s )
	{
		float a = Kv272, b = Kv277;   // Character::stance_yaw = (CHAR_YAW.1, CHAR_HEAD)
		s.m228 = 0f; s.m250 = b; s.m254 = Kv116;
		s.m248 = a * 2f; s.m24c = a * 2f;
		CtxSpineAll( r, 0f, 0f, 0f );
	}

	/// <summary>Shot::melee_tick's turn: `to` turned about up by angle a through Delirium's XYZ Euler matrix (the
	/// reference works in its own axes: x = x, y = -z, z = y).</summary>
	static Vector3 ShotTurn( Vector3 upC, Vector3 toC, float a )
	{
		var up = new Vector3( upC.x, -upC.z, upC.y ); var to = new Vector3( toC.x, -toC.z, toC.y );
		float ax = up.x * a, ay = up.y * a, az = up.z * a;
		float sx = ax == 0f ? 0f : MathF.Sin( ax ), cx = ax == 0f ? 1f : MathF.Cos( ax );
		float sy = ay == 0f ? 0f : MathF.Sin( ay ), cy = ay == 0f ? 1f : MathF.Cos( ay );
		float sz = az == 0f ? 0f : MathF.Sin( az ), cz = az == 0f ? 1f : MathF.Cos( az );
		float czsy = cz * sy, szsy = sz * sy;
		var m0 = new Vector3( cz * cy, sz * cy, -sy );
		var m1 = new Vector3( czsy * sx - sz * cx, szsy * sx + cz * cx, cy * sx );
		var m2 = new Vector3( czsy * cx + sz * sx, szsy * cx - cz * sx, cy * cx );
		var outD = new Vector3( Vector3.Dot( to, new Vector3( m0.x, m1.x, m2.x ) ), Vector3.Dot( to, new Vector3( m0.y, m1.y, m2.y ) ), Vector3.Dot( to, new Vector3( m0.z, m1.z, m2.z ) ) );
		return new Vector3( outD.x, outD.z, -outD.y );
	}

	/// <summary>Shot::melee_tick: the head looks ahead then at the attacker, the balancer and the spine turn to face
	/// them, the spine and arms relax with the body's speed.</summary>
	void ShotMeleeTick( int r, ref ShotState s, ShotParams p, NmCtx c, ref ShotOutAcc o, float dt )
	{
		Vector3 target;
		if ( s.m254 > 0f )
		{
			s.m254 -= dt;
			var hm = PartOf( r, Ki55 ).m;
			target = hm.c * -Kv64 + hm.d;
		}
		else target = p.head_look;
		o.has_look_target = true; o.look_target = target;
		o.head_look_activate = true;
		var to = VNorm( Shz( VNorm( p.head_look - c.com ), c.up ) );
		o.has_turn = true; o.turn = ShotTurn( c.up, to, s.m248 - s.m250 );
		o.has_leg_offset = true; o.leg_offset = 0f; o.has_acc = true; o.acc = 0f;
		o.has_twist = true; o.twist_pos = ShotTurn( c.up, to, s.m24c - s.m250 ) + c.com; o.twist_k = p.body_stiffness;
		s.m228 = MathF.Min( (-s.m228 * Kv78 + c.vel.Length) * (dt * Kv561), 1f );
		if ( s.m228 < Kv78 ) s.m228 = Kv134;
		CtxSpineLean( r, 0f, 0f );
		CtxRelax( r, -s.m228 * 0.5f + 1f, MaskUs );
		float x = MathF.Sin( Clamp( s.since_hit, 0f, Kv252 ) * Kv562 );
		if ( s.since_hit < Kv74 ) CtxRelax( r, Saturate( x ), MaskUa );
		else CtxRelax( r, -s.m228 * Kv8 + 1f, MaskUa );
	}

	// ---- nm.rs: the Agent's shot ------------------------------------------------------------------------------------

	/// <summary>nm.rs hold_stiffness.</summary>
	void HoldStiffness( int r )
	{
		SetStiffnessMask( r, Kv35, Kv78, MaskUb, 0f );
		SetStiffnessMask( r, Kv35, Kv78, MaskLb, -1f );
		EffSetStiffness( r, Ankle( 0 ), Kv21, 1f, -1f ); EffSetStiffness( r, Ankle( 1 ), Kv21, 1f, -1f );
	}

	/// <summary>Agent::shot (the agent has a character: the hit waits for the next shot step).</summary>
	void AgentShot( int r, ShotParams p )
	{
		StoreShotParams( r, ShotPHit, p );
		var a = SHS( r, ShotAgentA ); a.y = 1f; SetSHS( r, ShotAgentA, a );
	}
	/// <summary>Agent::shot_start: a shot only starts when none is running or waiting.</summary>
	void AgentShotStart( int r, ShotParams p )
	{
		if ( !ShotExists( r ) && !ShotHitPending( r ) ) AgentShot( r, p );
	}
	/// <summary>The shot message's held params (msg held_params: nm_hit, else the running shot's).</summary>
	ShotParams ShotHeld( int r )
	{
		if ( ShotHitPending( r ) ) return LoadShotParams( r, ShotPHit );
		if ( ShotExists( r ) ) return LoadShotParams( r, 0 );
		return ShotDefaults();
	}
	/// <summary>Agent::update_params("shot"): a waiting hit queues the next; a running shot takes new params, or a new
	/// hit (bodyPart given) which holds the stiffness unless it has failed.</summary>
	void AgentShotUpdate( int r, ShotParams p, bool bodyPart )
	{
		if ( ShotHitPending( r ) )
		{
			int n = ShotNextCount( r );
			if ( n >= ShotNextMax ) return;
			StoreShotParams( r, ShotPNext + n * ShotPSlots, p );
			var b = SHS( r, ShotAgentB );
			int bits = (int)MathF.Round( b.z );
			if ( bodyPart ) bits |= 1 << n; else bits &= ~(1 << n);
			b.z = (float)bits; SetSHS( r, ShotAgentB, b );
			var a = SHS( r, ShotAgentA ); a.z = (float)(n + 1); SetSHS( r, ShotAgentA, a );
		}
		else if ( ShotExists( r ) )
		{
			if ( !bodyPart ) StoreShotParams( r, 0, p );
			else
			{
				StoreShotParams( r, 0, p );
				var s = LoadShot( r ); s.new_hit = true; StoreShot( r, s );
				if ( !ShotFailedNow( r ) ) HoldStiffness( r );
			}
		}
	}
	void SetShotHitHold( int r, bool hold ) { var a = SHS( r, ShotAgentA ); a.w = B( hold ); SetSHS( r, ShotAgentA, a ); }
	/// <summary>Agent::shot_look: the waiting and the running shot look at pos.</summary>
	void AgentShotLook( int r, Vector3 pos )
	{
		if ( ShotHitPending( r ) ) { var p = LoadShotParams( r, ShotPHit ); p.use_head_look = true; p.head_look = pos; StoreShotParams( r, ShotPHit, p ); }
		if ( ShotExists( r ) ) { var q = LoadShotParams( r, 0 ); q.use_head_look = true; q.head_look = pos; StoreShotParams( r, 0, q ); }
	}
	/// <summary>Agent::shot_relax: the shot runs out over the period (Shot.t194).</summary>
	void AgentShotRelax( int r, float period ) { var b = SHS( r, ShotAgentB ); b.x = 1f; b.y = period; SetSHS( r, ShotAgentB, b ); }
	/// <summary>stop_all_behaviours' shot lines: no shot, no hit, no next hits, no hold.</summary>
	void ShotClear( int r ) { SetShotAgent( r, false, false, 0, false ); var b = SHS( r, ShotAgentB ); b.z = 0f; SetSHS( r, ShotAgentB, b ); }

	/// <summary>nm.rs start_shot / behave's `started`: the waiting hit is taken before the balancer ticks.</summary>
	void ShotStartIfPending( int r, float dt )
	{
		if ( !ShotHitPending( r ) ) return;
		ShotOut so;
		ShotStep( r, false, dt, false, out so );
	}

	/// <summary>nm.rs nm_shot_step: take the waiting hit (activate or hit the running shot), the next hits, tick it
	/// (tick: the main step, whose context also starts a catchFall), then apply its Out: the balancer started or
	/// stopped and tuned, the stiffness held, the head look, the catchFall / rollUp requests.</summary>
	void ShotStep( int r, bool dbmLost, float dt, bool tick, out ShotOut so )
	{
		so.has_twist = false; so.twist_stop = false; so.head_look_start = false; so.head_look_activate = false;
		so.twist_pos = new Vector3( 0f, 0f, 0f ); so.twist_k = 0f;
		ShotOutAcc o;
		o.dbm = -1; o.dbm_steps = 0; o.has_steps = false; o.has_leg_offset = false; o.has_knee_scale = false; o.has_acc = false; o.has_turn = false;
		o.hold_stiffness = false; o.has_look_start = false; o.has_look_target = false; o.head_look_activate = false; o.head_look_stop = false;
		o.has_catch_fall = false; o.has_roll_up = false; o.fall_stop = false; o.has_twist = false; o.twist_stop = false;
		o.leg_offset = 0f; o.knee_scale = 0f; o.acc = 0f; o.look_stiffness = 0f; o.look_damping = 0f; o.cf_legs = 0f; o.cf_torso = 0f; o.cf_arms = 0f;
		o.roll_up = 0f; o.twist_k = 0f; o.turn = so.twist_pos; o.look_target = so.twist_pos; o.twist_pos = so.twist_pos;
		bool cfWas = CfActive( r );
		var c = CtxOf( r, dbmLost );
		o.ctx_tick = tick;
		if ( ShotHitPending( r ) )
		{
			var hp = LoadShotParams( r, ShotPHit );
			var ag = SHS( r, ShotAgentA ); ag.y = 0f; SetSHS( r, ShotAgentA, ag );
			if ( ShotExists( r ) )
			{
				StoreShotParams( r, 0, hp );
				var sh = LoadShot( r ); sh.new_hit = true; StoreShot( r, sh );
			}
			else
			{
				ShotActivate( r, hp, c, ref o, dt );
				ag = SHS( r, ShotAgentA ); ag.x = 1f; SetSHS( r, ShotAgentA, ag );
			}
			if ( ShotHitHold( r ) && !ShotFailedNow( r ) ) o.hold_stiffness = true;
			SetShotHitHold( r, false );
			int n = ShotNextCount( r );
			int bits = (int)MathF.Round( SHS( r, ShotAgentB ).z );
			for ( int q = 0; q < ShotNextMax; q++ )
			{
				if ( q >= n ) break;
				var np = LoadShotParams( r, ShotPNext + q * ShotPSlots );
				StoreShotParams( r, 0, np );
				if ( ((bits >> q) & 1) != 0 )
				{
					var sn = LoadShot( r ); sn.new_hit = true; StoreShot( r, sn );
					if ( !ShotFailedNow( r ) ) o.hold_stiffness = true;
				}
			}
			ag = SHS( r, ShotAgentA ); ag.z = 0f; SetSHS( r, ShotAgentA, ag );
			var bb = SHS( r, ShotAgentB ); bb.z = 0f; SetSHS( r, ShotAgentB, bb );
		}
		if ( !ShotExists( r ) ) return;
		if ( tick )
		{
			var rb = SHS( r, ShotAgentB );
			if ( On( rb.x ) )
			{
				var sr = LoadShot( r ); sr.t194 = rb.y; StoreShot( r, sr );
				rb.x = 0f; SetSHS( r, ShotAgentB, rb );
			}
			ShotTick( r, c, ref o, dt );
			if ( ShotFailedNow( r ) ) SetFallen( r, true );
		}
		ShotApplyOut( r, o, cfWas, dt );
		so.has_twist = o.has_twist; so.twist_stop = o.twist_stop; so.head_look_start = o.has_look_start; so.head_look_activate = o.head_look_activate;
		so.twist_pos = o.twist_pos; so.twist_k = o.twist_k;
	}

	/// <summary>nm_shot_step's handling of the shot's Out.</summary>
	void ShotApplyOut( int r, ShotOutAcc o, bool cfWas, float dt )
	{
		if ( o.dbm == 1 )
		{
			var a0 = AS( r, 0 ); a0.w = 0f; SetAS( r, 0, a0 );
			var a2 = AS( r, 2 ); a2.y = Kv21; SetAS( r, 2, a2 );
			var a8 = AS( r, 8 ); a8.w = 0f; SetAS( r, 8, a8 );
			bool had = BalanceOn( r );
			if ( !had )
			{
				SetAS( r, 4, new Vector4( 0f, 0f, 0f, 0f ) );
				SetAS( r, 5, new Vector4( (float)Math.Max( o.has_steps ? o.dbm_steps : Ki203, 0 ), 0f, 0f, 0f ) );
			}
			bool old = had && DbmOn( r );
			var oldPv = LoadPelvis( r ); var oldMisc = LoadMisc( r );
			DbmNew( r, AgentDbmConfig( r ) );
			if ( old )
			{
				var pv = LoadPelvis( r ); pv.off = oldPv.off; pv.out0 = oldPv.out0; pv.out1 = oldPv.out1; StorePelvis( r, pv );
				var dm = LoadMisc( r ); dm.lean_vec = oldMisc.lean_vec; dm.as_force = oldMisc.as_force; StoreMisc( r, dm );
			}
			DbmActivate( r );
			float stand = MathF.Max( LoadParams( r ).pelvis_height, Kv74 );
			if ( had )
			{
				SetBalanceFlags( r, true, true, BbOn( r ) );
				var a6 = AS( r, 6 ); a6.z = 0f; SetAS( r, 6, a6 );
			}
			else
			{
				SetBalanceFlags( r, true, true, false );
				var a5 = AS( r, 5 ); a5.w = 0f; SetAS( r, 5, a5 );
				SetAS( r, 6, new Vector4( stand, 0f, 0f, AS( r, 6 ).w ) );
			}
		}
		else if ( o.dbm == 0 )
		{
			if ( BalanceOn( r ) && BbOn( r ) ) { if ( DbmOn( r ) ) SetBalanceFlags( r, true, false, true ); }
			else if ( BalanceOn( r ) ) SetBalanceFlags( r, false, false, false );
		}
		if ( o.hold_stiffness ) HoldStiffness( r );
		if ( BalanceOn( r ) && DbmOn( r ) )
		{
			if ( o.has_steps )
			{
				var f = LoadFeet( r );
				float size = AS( r, 7 ).w / Kv270;
				f.countdown = size < 1f ? (int)MathF.Round( (float)o.dbm_steps / size ) : o.dbm_steps;
				StoreFeet( r, f );
			}
			var d = LoadMisc( r );
			if ( o.has_leg_offset ) d.leg_offset = o.leg_offset;
			if ( o.has_knee_scale ) d.knee_scale = o.knee_scale;
			if ( o.has_acc ) d.acc = o.acc;
			StoreMisc( r, d );
			if ( o.has_turn ) { var pv = LoadPelvis( r ); pv.fixed_vel = true; pv.vel = o.turn; StorePelvis( r, pv ); }
		}
		if ( o.head_look_stop )
		{
			HlDeactivate( r );
			AgentHeadLookClear( r );
			SetAgentShotLook( r, false );
		}
		if ( o.has_look_start )
		{
			HlReset( r );
			var h = LoadHl( r ); h.stiffness = o.look_stiffness; h.damping = o.look_damping; h.always_look = true; StoreHl( r, h );
			SetAgentShotLook( r, true );
		}
		if ( o.has_look_target )
		{
			if ( AgentShotLook( r ) || o.head_look_activate ) AgentHeadLookSet( r, o.look_target, dt );
			if ( cfWas || !CfActive( r ) ) { var h = LoadHl( r ); h.pos = o.look_target; h.vel = new Vector3( 0f, 0f, 0f ); StoreHl( r, h ); }
		}
		if ( o.fall_stop )
		{
			AgentStopCatchFall( r );
			AgentStopRollUp( r );
		}
		if ( o.has_catch_fall ) AgentCatchFallMsg( r, o.cf_torso, o.cf_legs, o.cf_arms, 0f );
		if ( o.has_roll_up && !RuRequested( r ) ) AgentBodyRollUp( r, o.roll_up, 0f, 0f, 2f, Kv18, MaskFb, true );
	}

	// ---- Ragdoll::probe: a segment against the ragdoll's own parts (ragstart::probe_parts) ----------------------------
	/// <summary>The part the segment a -> b enters first (the deepest entry from b), the entry point and normal.</summary>
	bool DollProbe( int r, Vector3 a, Vector3 b, out int part, out Vector3 at, out Vector3 normal )
	{
		var solver = Scene.First<Ragdoll>();
		part = 0; at = b; normal = WorldUp();
		float best = -1f;
		bool found = false;
		for ( int k = 0; k < Parts; k++ )
		{
			var q = PRot( r, k ); var iq = QConj( q ); var x = PPos( r, k );
			var sa = QRot( iq, a - x ); var sb = QRot( iq, b - x );
			var d = sb - sa;
			var pc = solver.PartC[k * 3];
			float t; int id; Vector3 n;
			bool hit;
			if ( pc.z > 0.5f )
			{
				var ext = solver.PartC[k * 3 + 2].xyz;
				hit = SegBox( sa, d, ext, out t, out id );
				n = new Vector3( 0f, 0f, 0f );
				if ( hit )
				{
					float sg = (id % 2) == 0 ? 1f : -1f;
					int ax = id / 2;
					n = ax == 0 ? new Vector3( sg, 0f, 0f ) : (ax == 1 ? new Vector3( 0f, sg, 0f ) : new Vector3( 0f, 0f, sg ));
				}
			}
			else
			{
				var rec = solver.Rec[k * 6];
				float len = 2f * rec.y;
				hit = SegCapsule( sa, sb, len, rec.x, out t, out id );
				n = new Vector3( 0f, 0f, 0f );
				if ( hit )
				{
					var qq = d * t + sa;
					qq.y = id == 2 ? 0f : (id == 1 ? -len * 0.5f + qq.y : len * 0.5f + qq.y);
					n = VNorm( qq );
				}
			}
			if ( !hit ) continue;
			if ( Vector3.Dot( n, d ) > 0f ) continue;
			var la = d * t + sa;
			float depth = (la - sb).Length;
			if ( !(depth > 0f) || (found && !(depth > best)) ) continue;
			found = true; best = depth; part = k;
			at = QRot( q, la ) + x; normal = QRot( q, n );
		}
		return found;
	}

	/// <summary>ragstart::seg_capsule: the segment s -> e against a Y capsule (length len between the caps, radius r):
	/// the entry's parameter and which surface (0 the low cap, 1 the high cap, 2 the side).</summary>
	static bool SegCapsule( Vector3 s, Vector3 e, float len, float rad, out float tOut, out int idOut )
	{
		tOut = 0f; idOut = -1;
		float r2 = rad * rad, h = len * 0.5f;
		var d = e - s;
		float t1 = 0f, t2 = 0f;
		int id1 = -1, id2 = -1;
		float a = d.x * d.x + d.z * d.z;
		if ( a > Kv50 )
		{
			float cr = s.z * d.x - s.x * d.z;
			if ( cr * cr > r2 * a ) return false;
			float b = s.z * d.z + s.x * d.x;
			float c = (s.z * s.z + s.x * s.x - r2) * a;
			float disc = b * b - c;
			float q = disc > 0f ? MathF.Sqrt( disc ) : 0f;
			float ia = 1f / a;
			t1 = (-b - q) * ia; t2 = (q - b) * ia;
			float y1 = t1 * d.y + s.y, y2 = t2 * d.y + s.y;
			bool side1 = !(y1 < -h) && !(y1 > h);
			bool side2 = !(y2 < -h) && !(y2 > h);
			if ( side1 ) id1 = 2;
			bool both = false;
			if ( side2 ) { id2 = 2; both = id1 == 2; }
			if ( !both )
			{
				float dd = d.y * d.y + a;
				float idd = 1f / dd;
				for ( int cap = 0; cap < 2; cap++ )
				{
					bool below = cap == 0;
					bool want = below ? (y1 < -h || y2 < -h) : (y1 > h || y2 > h);
					if ( !want ) continue;
					float o = below ? s.y + h : s.y - h;
					int cid = below ? 0 : 1;
					float bb = s.x * d.x + o * d.y + s.z * d.z;
					float cc = (s.x * s.x + s.z * s.z + o * o - r2) * dd;
					float cdisc = bb * bb - cc;
					if ( cdisc > 0f )
					{
						float cq = MathF.Sqrt( cdisc );
						bool out1 = below ? y1 < -h : y1 > h;
						bool out2 = below ? y2 < -h : y2 > h;
						if ( out1 ) { id1 = cid; t1 = (-bb - cq) * idd; }
						if ( out2 ) { id2 = cid; t2 = (cq - bb) * idd; }
					}
				}
			}
		}
		else
		{
			if ( !(MathF.Abs( d.y ) > Kv50) ) return false;
			float rr = r2 - (e.x * e.x + e.z * e.z);
			if ( !(rr > 0f) ) return false;
			float top = MathF.Sqrt( rr ) + h;
			float lo, hi;
			if ( s.y > e.y ) { lo = top; hi = -top; id1 = 1; id2 = 0; }
			else { lo = -top; hi = top; id1 = 0; id2 = 1; }
			float k = 1f / d.y;
			t1 = (lo - s.y) * k; t2 = (hi - s.y) * k;
		}
		bool w1 = !(t1 < 0f) && !(t1 > 1f);
		bool w2 = !(t2 < 0f) && !(t2 > 1f);
		if ( id1 != -1 && w1 )
		{
			if ( id2 != -1 && w2 && t1 > t2 ) { tOut = t2; idOut = id2; }
			else { tOut = t1; idOut = id1; }
			return true;
		}
		if ( id2 != -1 && w2 ) { tOut = t2; idOut = id2; return true; }
		return false;
	}

	/// <summary>ragstart::seg_box: the segment s + d t against a box of half extents ext: the entry (or exit) parameter
	/// and face (2 axis + (1 when negative)).</summary>
	static bool SegBox( Vector3 s, Vector3 d, Vector3 ext, out float tOut, out int idOut )
	{
		float tIn = -1f, tOutV = 2f;
		int fIn = -1, fOut = -1;
		tOut = 0f; idOut = -1;
		for ( int i = 0; i < Ki0; i++ )
		{
			float p = i == 0 ? s.x : (i == 1 ? s.y : s.z);
			float v = i == 0 ? d.x : (i == 1 ? d.y : d.z);
			float x = i == 0 ? ext.x : (i == 1 ? ext.y : ext.z);
			int f = 2 * i;
			bool away = !(v * p < 0f);
			float av = MathF.Abs( v );
			float m = x - MathF.Abs( p );
			if ( m < 0f )
			{
				if ( away || m < -av ) return false;
				float k = 1f / av;
				float tt = -(k * m);
				if ( tt > tIn ) { fIn = p > 0f ? f : f + 1; tIn = tt; }
				float to = (x * 2f - m) * k;
				if ( to < tOutV && to < 1f ) { fOut = p > 0f ? f + 1 : f; tOutV = to; }
			}
			else
			{
				float far = away ? m : x * 2f - m;
				if ( far < av && far < av * tOutV )
				{
					if ( p > 0f ) fOut = away ? f : f + 1;
					else if ( p < 0f ) fOut = away ? f + 1 : f;
					else fOut = v > 0f ? f : f + 1;
					tOutV = far / av;
				}
			}
			if ( tIn > tOutV ) return false;
		}
		if ( fIn >= 0 ) { tOut = tIn; idOut = fIn; return true; }
		if ( fOut >= 0 ) { tOut = tOutV; idOut = fOut; return true; }
		return false;
	}
}
