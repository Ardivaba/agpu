// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmbb.rs: bodyBalance, the upper body while the balancer stands),
// a reconstruction of GTA IV's Euphoria, ported to the GPU.

/// <summary>nmbb::Params (the bodyBalance message).</summary>
public struct BbParams
{
	public float body_stiffness, elbow, shoulder, damping, head_look_always_timeout, head_look_at_vel_prob;
	public float somersault_angle, somersault_angle_threshold, side_somersault_angle, side_somersault_angle_threshold;
	public float arms_out_on_push_multiplier, arms_out_on_push_timeout, returning_to_balance_arms_out, arms_out_straighten_elbows, arms_out_min_lean2;
	public float body_turn_timeout, turn_off_prob, turn2_target_prob, turn2_vel_prob, turn_away_prob, turn_left_prob, turn_right_prob;
	public float elbow_angle_on_contact, bend_elbows_time, bend_elbows_gait;
	public int max_steps, head_look_instance_index;
	public bool use_head_look, arms_out_on_push, use_body_turn;
	public Vector3 head_look_pos, ang_vel_multiplier, ang_vel_threshold;
}

/// <summary>nmbb::BodyBalance's own state.</summary>
public struct BbState
{
	public float arms_out, floor, bend, cut, look_time, look_rand, turn_rand, turn_time;
	public int stepping;
	public bool look_vel, use_char_frame;
	public Vector3 euler, frame0, frame1, frame2;
}

public sealed partial class RagdollBrain
{
	const int BbSlots = 20;
	[Buffer( MaxRagdolls * BbSlots )] public Vector4[] BbStore;
	Vector4 BS( int r, int k ) => BbStore[r * BbSlots + k];
	void SetBS( int r, int k, Vector4 v ) { BbStore[r * BbSlots + k] = v; }

	/// <summary>nmbb::Params::default (kv slots per the reference).</summary>
	static BbParams BbDefaults()
	{
		BbParams p;
		p.body_stiffness = Kv137; p.elbow = Kv13; p.shoulder = 1f; p.damping = Kv74; p.max_steps = Ki203; p.head_look_pos = new Vector3( 0f, 0f, 0f );
		p.head_look_instance_index = -1; p.head_look_always_timeout = Kv31; p.head_look_at_vel_prob = -1f;
		p.somersault_angle = 1f; p.somersault_angle_threshold = Kv17; p.side_somersault_angle = 1f; p.side_somersault_angle_threshold = Kv17;
		p.ang_vel_multiplier = new Vector3( Kv84, 1f, Kv84 ); p.ang_vel_threshold = new Vector3( Kv136, Kv5, Kv136 );
		p.arms_out_on_push_multiplier = 0f; p.arms_out_on_push_timeout = 1f; p.returning_to_balance_arms_out = 0f; p.arms_out_straighten_elbows = 0f;
		p.arms_out_min_lean2 = -Kv194; p.body_turn_timeout = 1f; p.turn_off_prob = Kv78; p.turn2_target_prob = Kv60; p.turn2_vel_prob = Kv24;
		p.turn_away_prob = Kv9; p.turn_left_prob = Kv193; p.turn_right_prob = Kv193; p.elbow_angle_on_contact = Kv192; p.bend_elbows_time = 0.5f;
		p.bend_elbows_gait = Kv74; p.use_head_look = false; p.arms_out_on_push = false; p.use_body_turn = false;
		return p;
	}
	BbParams LoadBbParams( int r )
	{
		BbParams p;
		var a = BS( r, 0 ); p.body_stiffness = a.x; p.elbow = a.y; p.shoulder = a.z; p.damping = a.w;
		a = BS( r, 1 ); p.head_look_always_timeout = a.x; p.head_look_at_vel_prob = a.y; p.max_steps = (int)MathF.Round( a.z ); p.head_look_instance_index = (int)MathF.Round( a.w );
		a = BS( r, 2 ); p.somersault_angle = a.x; p.somersault_angle_threshold = a.y; p.side_somersault_angle = a.z; p.side_somersault_angle_threshold = a.w;
		a = BS( r, 3 ); p.arms_out_on_push_multiplier = a.x; p.arms_out_on_push_timeout = a.y; p.returning_to_balance_arms_out = a.z; p.arms_out_straighten_elbows = a.w;
		a = BS( r, 4 ); p.arms_out_min_lean2 = a.x; p.body_turn_timeout = a.y; p.turn_off_prob = a.z; p.turn2_target_prob = a.w;
		a = BS( r, 5 ); p.turn2_vel_prob = a.x; p.turn_away_prob = a.y; p.turn_left_prob = a.z; p.turn_right_prob = a.w;
		a = BS( r, 6 ); p.elbow_angle_on_contact = a.x; p.bend_elbows_time = a.y; p.bend_elbows_gait = a.z; int fl = (int)a.w;
		p.use_head_look = (fl & 1) != 0; p.arms_out_on_push = (fl & 2) != 0; p.use_body_turn = (fl & 4) != 0;
		p.head_look_pos = BS( r, 7 ).xyz; p.ang_vel_multiplier = BS( r, 8 ).xyz; p.ang_vel_threshold = BS( r, 9 ).xyz;
		return p;
	}
	void StoreBbParams( int r, BbParams p )
	{
		SetBS( r, 0, new Vector4( p.body_stiffness, p.elbow, p.shoulder, p.damping ) );
		SetBS( r, 1, new Vector4( p.head_look_always_timeout, p.head_look_at_vel_prob, (float)p.max_steps, (float)p.head_look_instance_index ) );
		SetBS( r, 2, new Vector4( p.somersault_angle, p.somersault_angle_threshold, p.side_somersault_angle, p.side_somersault_angle_threshold ) );
		SetBS( r, 3, new Vector4( p.arms_out_on_push_multiplier, p.arms_out_on_push_timeout, p.returning_to_balance_arms_out, p.arms_out_straighten_elbows ) );
		SetBS( r, 4, new Vector4( p.arms_out_min_lean2, p.body_turn_timeout, p.turn_off_prob, p.turn2_target_prob ) );
		SetBS( r, 5, new Vector4( p.turn2_vel_prob, p.turn_away_prob, p.turn_left_prob, p.turn_right_prob ) );
		SetBS( r, 6, new Vector4( p.elbow_angle_on_contact, p.bend_elbows_time, p.bend_elbows_gait, (float)((p.use_head_look ? 1 : 0) | (p.arms_out_on_push ? 2 : 0) | (p.use_body_turn ? 4 : 0)) ) );
		SetBS( r, 7, new Vector4( p.head_look_pos, 0f ) ); SetBS( r, 8, new Vector4( p.ang_vel_multiplier, 0f ) ); SetBS( r, 9, new Vector4( p.ang_vel_threshold, 0f ) );
	}
	/// <summary>LoadBbParams from ThinkScratch slots base..base+9 (highFall's bodyBalance carried across think stages).</summary>
	BbParams UnpackBb( int r, int b )
	{
		BbParams p;
		var a = Scr( r, b + 0 ); p.body_stiffness = a.x; p.elbow = a.y; p.shoulder = a.z; p.damping = a.w;
		a = Scr( r, b + 1 ); p.head_look_always_timeout = a.x; p.head_look_at_vel_prob = a.y; p.max_steps = (int)MathF.Round( a.z ); p.head_look_instance_index = (int)MathF.Round( a.w );
		a = Scr( r, b + 2 ); p.somersault_angle = a.x; p.somersault_angle_threshold = a.y; p.side_somersault_angle = a.z; p.side_somersault_angle_threshold = a.w;
		a = Scr( r, b + 3 ); p.arms_out_on_push_multiplier = a.x; p.arms_out_on_push_timeout = a.y; p.returning_to_balance_arms_out = a.z; p.arms_out_straighten_elbows = a.w;
		a = Scr( r, b + 4 ); p.arms_out_min_lean2 = a.x; p.body_turn_timeout = a.y; p.turn_off_prob = a.z; p.turn2_target_prob = a.w;
		a = Scr( r, b + 5 ); p.turn2_vel_prob = a.x; p.turn_away_prob = a.y; p.turn_left_prob = a.z; p.turn_right_prob = a.w;
		a = Scr( r, b + 6 ); p.elbow_angle_on_contact = a.x; p.bend_elbows_time = a.y; p.bend_elbows_gait = a.z; int fl = (int)a.w;
		p.use_head_look = (fl & 1) != 0; p.arms_out_on_push = (fl & 2) != 0; p.use_body_turn = (fl & 4) != 0;
		p.head_look_pos = Scr( r, b + 7 ).xyz; p.ang_vel_multiplier = Scr( r, b + 8 ).xyz; p.ang_vel_threshold = Scr( r, b + 9 ).xyz;
		return p;
	}
	void PackBb( int r, int b, BbParams p )
	{
		SetScr( r, b + 0, new Vector4( p.body_stiffness, p.elbow, p.shoulder, p.damping ) );
		SetScr( r, b + 1, new Vector4( p.head_look_always_timeout, p.head_look_at_vel_prob, (float)p.max_steps, (float)p.head_look_instance_index ) );
		SetScr( r, b + 2, new Vector4( p.somersault_angle, p.somersault_angle_threshold, p.side_somersault_angle, p.side_somersault_angle_threshold ) );
		SetScr( r, b + 3, new Vector4( p.arms_out_on_push_multiplier, p.arms_out_on_push_timeout, p.returning_to_balance_arms_out, p.arms_out_straighten_elbows ) );
		SetScr( r, b + 4, new Vector4( p.arms_out_min_lean2, p.body_turn_timeout, p.turn_off_prob, p.turn2_target_prob ) );
		SetScr( r, b + 5, new Vector4( p.turn2_vel_prob, p.turn_away_prob, p.turn_left_prob, p.turn_right_prob ) );
		SetScr( r, b + 6, new Vector4( p.elbow_angle_on_contact, p.bend_elbows_time, p.bend_elbows_gait, (float)((p.use_head_look ? 1 : 0) | (p.arms_out_on_push ? 2 : 0) | (p.use_body_turn ? 4 : 0)) ) );
		SetScr( r, b + 7, new Vector4( p.head_look_pos, 0f ) ); SetScr( r, b + 8, new Vector4( p.ang_vel_multiplier, 0f ) ); SetScr( r, b + 9, new Vector4( p.ang_vel_threshold, 0f ) );
	}
	BbState LoadBb( int r )
	{
		BbState b;
		var a = BS( r, 10 ); b.arms_out = a.x; b.floor = a.y; b.bend = a.z; b.cut = a.w;
		a = BS( r, 11 ); b.look_time = a.x; b.look_rand = a.y; b.turn_rand = a.z; b.turn_time = a.w;
		a = BS( r, 12 ); b.stepping = (int)MathF.Round( a.x ); b.look_vel = On( a.y ); b.use_char_frame = On( a.z );
		b.euler = BS( r, 13 ).xyz; b.frame0 = BS( r, 14 ).xyz; b.frame1 = BS( r, 15 ).xyz; b.frame2 = BS( r, 16 ).xyz;
		return b;
	}
	void StoreBb( int r, BbState b )
	{
		SetBS( r, 10, new Vector4( b.arms_out, b.floor, b.bend, b.cut ) );
		SetBS( r, 11, new Vector4( b.look_time, b.look_rand, b.turn_rand, b.turn_time ) );
		SetBS( r, 12, new Vector4( (float)b.stepping, B( b.look_vel ), B( b.use_char_frame ), 0f ) );
		SetBS( r, 13, new Vector4( b.euler, 0f ) ); SetBS( r, 14, new Vector4( b.frame0, 0f ) );
		SetBS( r, 15, new Vector4( b.frame1, 0f ) ); SetBS( r, 16, new Vector4( b.frame2, 0f ) );
	}

	/// <summary>BodyBalance::frame: the chest's (spine2's child) frame [a, -b, c], or the body frame [b, a, c].</summary>
	void BbFrame( int r, bool useChar, out Vector3 f0, out Vector3 f1, out Vector3 f2 )
	{
		if ( useChar ) { var m = SnapOf( r, WorldUp() ).m; f0 = m.b; f1 = m.a; f2 = m.c; return; }
		var c = PartOf( r, JointChild( Spine2 ) ).m;
		f0 = c.a; f1 = -c.b; f2 = c.c;
	}
	/// <summary>BodyBalance::angles: the frame's Euler angles. Delirium's world (Z up, the character facing -Y) maps to
	/// the chart as x = x, y = -z, z = y.</summary>
	static Vector3 BbAngles( Vector3 f1, Vector3 f2 )
	{
		float y = SafeAsin( f2.y );
		float k = 1f / MathF.Cos( y );
		return new Vector3( SafeAsin( -f1.y * k ), y, SafeAsin( f2.z * k ) );
	}

	/// <summary>BodyBalance::activate: effectors reset to their defaults with zero desired angles, gravity opposed in the
	/// neck (1) and the spine and clavicles (2), the clavicles to their zero pose.</summary>
	void BbActivate( int r, BbParams p )
	{
		for ( int j = 0; j < Joints; j++ ) { EffReset( r, j ); SetDesired( r, j, new Vector3( 0f, 0f, 0f ) ); }
		SetOpposeGravity( r, Neck0, 1f ); SetOpposeGravity( r, Neck1, 1f );
		SetOpposeGravity( r, Spine0, 2f ); SetOpposeGravity( r, Spine1, 2f ); SetOpposeGravity( r, Spine2, 2f );
		SetOpposeGravity( r, ClavL, 2f ); SetOpposeGravity( r, ClavR, 2f );
		EffBlendToZero( r, ClavL, 1f ); EffBlendToZero( r, ClavR, 1f );
		BbState s;
		s.arms_out = p.arms_out_on_push_timeout; s.floor = Kv131; s.euler = new Vector3( 0f, 0f, 0f ); s.bend = 0f; s.cut = CharRandom( r ) * Kv20;
		s.stepping = 0; s.look_time = 0f; s.look_rand = 0f; s.turn_rand = 0f; s.turn_time = 0f; s.look_vel = false; s.use_char_frame = false;
		s.look_rand = CharRandom( r );
		s.turn_rand = CharRandom( r );
		Vector3 f0, f1, f2;
		BbFrame( r, false, out f0, out f1, out f2 );
		s.frame0 = f0; s.frame1 = f1; s.frame2 = f2;
		s.euler = BbAngles( f1, f2 );
		StoreBbParams( r, p ); StoreBb( r, s );
	}

	/// <summary>BodyBalance::tick. Outputs: catchFall stiffnesses when the balancer failed (x &gt; 0), a turn direction,
	/// a step clamp, a head-look target.</summary>
	void BbTick( int r, int stepping, bool failed, bool catching, float dt, out Vector3 catchFall, out bool turnOn, out Vector3 turn, out float stepClamp, out bool lookOn, out Vector3 lookPos, out Vector3 lookVel, out float lookStiffness )
	{
		var p = LoadBbParams( r ); var bs = LoadBb( r );
		catchFall = new Vector3( 0f, 0f, 0f ); turnOn = false; turn = catchFall; stepClamp = -1f; lookOn = false; lookPos = catchFall; lookVel = catchFall; lookStiffness = 0f;
		var up = WorldUp();
		if ( failed )
		{
			if ( !catching )
			{
				SetCharStabilise( r, false, 0f, 0f );
				float k0 = p.body_stiffness;
				catchFall = new Vector3( k0 * Kv224, k0 * Kv225, k0 * Kv226 );
			}
			return;
		}
		if ( stepping != 0 && bs.stepping != stepping )
		{
			bs.stepping = stepping;
			bs.cut = CharRandom( r ) * Kv20;
			if ( p.arms_out_on_push_timeout > Kv227 && p.arms_out_on_push_timeout < Kv228 ) stepClamp = CharRandom( r ) * Kv136 + Kv24;
		}
		for ( int q = 0; q < 4; q++ ) SetMuscleStiffness( r, SpineJ( q ), Kv12 );
		SetMuscleStiffness( r, Neck0, Kv12 ); SetMuscleStiffness( r, Neck1, Kv12 );
		SetStiffnessMask( r, p.head_look_always_timeout, p.body_turn_timeout, MaskUb, -1f );
		SetStiffnessMask( r, p.body_stiffness, p.damping, MaskUa, -1f );
		SetStiffnessMask( r, p.body_stiffness, 1f, MaskUn, -1f );
		SetStiffnessMask( r, Kv137, 1f, MaskUc, -1f );
		float k = p.body_stiffness * Kv28;
		for ( int i = 0; i < 2; i++ ) { SetDamping( r, ElbowOf( i ), p.damping * Kv20 * k * 2f ); SetStrength( r, ElbowOf( i ), k * k ); }
		float speed = MathF.Sqrt( KineticOf( r ) * 2f );
		var snap = SnapOf( r, up );
		if ( p.use_head_look )
		{
			lookStiffness = p.head_look_always_timeout + 1f;
			lookOn = true; lookPos = p.head_look_pos; lookVel = new Vector3( 0f, 0f, 0f );
			if ( stepping != 0 )
			{
				bs.look_time -= dt;
				if ( bs.look_time < 0f )
				{
					bs.look_time = CharRandom( r ) * Kv60 + Kv60;
					if ( p.head_look_at_vel_prob < -Kv134 ) p.head_look_at_vel_prob = bs.look_rand;
					bs.look_vel = p.head_look_at_vel_prob > CharRandom( r );
				}
				if ( bs.look_vel )
				{
					var head = PPos( r, JointChild( Neck1 ) );
					var chest = PVel( r, JointChild( SpineJ( Ki0 ) ) );
					float n = snap.vel.Length;
					lookPos = snap.vel * (n > 0f ? 1f / n : 0f) + head; lookVel = chest;
				}
			}
			else bs.look_time = 0f;
		}
		float f19 = Clamp( speed, Kv134, 1f );
		if ( p.use_body_turn )
		{
			bs.turn_time -= dt;
			if ( bs.turn_time < 0f ) { bs.turn_time = CharRandom( r ) * Kv119 + Kv116; bs.turn_rand = CharRandom( r ); }
			float sum = p.turn_off_prob + p.turn2_target_prob + p.turn2_vel_prob + p.turn_away_prob + p.turn_left_prob + p.turn_right_prob;
			if ( sum > Kv72 )
			{
				float inv = 1f / sum;
				float e0 = inv * p.turn2_target_prob, e1 = inv * p.turn2_vel_prob + e0, e2 = inv * p.turn_away_prob + e1;
				float e3 = inv * p.turn_left_prob + e2, e4 = inv * p.turn_right_prob + e3;
				float rr = bs.turn_rand;
				var root = PartOf( r, JointParent( HipL ) ).m;
				bool has = true; Vector3 dir;
				if ( rr <= e0 ) dir = p.head_look_pos - snap.com;
				else if ( rr <= e1 ) dir = snap.vel;
				else if ( rr <= e2 ) dir = -(p.head_look_pos - snap.com);
				else if ( rr <= e3 ) dir = root.d - root.a - snap.com;
				else if ( rr <= e4 ) dir = root.d + root.a - snap.com;
				else { has = false; dir = new Vector3( 0f, 0f, 0f ); }
				if ( has && rr < e4 ) { turnOn = true; turn = VNorm( dir ); }
			}
		}
		if ( f19 < Kv146 ) turnOn = false;
		SetDesired( r, Neck0, new Vector3( 0f, 0f, 0f ) ); SetDesired( r, Neck1, new Vector3( 0f, 0f, 0f ) );
		var m = snap.m;
		var side = Vector3.Cross( m.b, CharUp( r ) );
		float pitch = MathF.Sin( Vector3.Dot( side, m.a ) ) * -2f;
		float roll = MathF.Sin( Vector3.Dot( side, m.c ) ) * 2f;
		SetDesiredK( r, Spine0, 0, -Kv112 ); SetDesiredK( r, Spine0, 1, 0f );
		SetDesiredK( r, Spine1, 0, Kv17 ); SetDesiredK( r, Spine1, 1, 0f );
		SetDesiredK( r, Spine2, 0, -Kv112 ); SetDesiredK( r, Spine2, 1, 0f );
		SetDesiredK( r, Spine3, 0, Kv112 ); SetDesiredK( r, Spine3, 1, 0f );
		float tw = (DesiredK( r, HipL, 0 ) - DesiredK( r, HipR, 0 )) * Kv9 + (ActualK( r, HipL, 0 ) - ActualK( r, HipR, 0 ));
		SetDesiredK( r, Spine0, 2, tw * Kv140 ); SetDesiredK( r, Spine1, 2, tw * Kv24 ); SetDesiredK( r, Spine2, 2, tw * Kv60 ); SetDesiredK( r, Spine3, 2, tw * Kv9 );
		float tilt = MathF.Min( MathF.Max( MathF.Abs( pitch ), p.somersault_angle_threshold ), Kv20 ) - p.somersault_angle_threshold;
		float sideTilt = MathF.Min( MathF.Max( MathF.Abs( roll ), p.side_somersault_angle_threshold ), Kv20 ) - p.side_somersault_angle_threshold;
		Vector3 g0, g1, g2;
		BbFrame( r, bs.use_char_frame, out g0, out g1, out g2 );
		bs.frame0 = g0; bs.frame1 = g1; bs.frame2 = g2;
		var now = BbAngles( g1, g2 );
		float inv2 = 1f / dt;
		var rate = -(now - bs.euler) * inv2;
		bs.euler = now;
		float f5 = rate.y * pitch < 0f ? p.returning_to_balance_arms_out : 1f;
		float f4 = rate.x * roll < 0f ? 1f : p.returning_to_balance_arms_out;
		var t = p.ang_vel_threshold; var mm = p.ang_vel_multiplier;
		float f27 = -(p.side_somersault_angle * f4) * sideTilt + -(p.somersault_angle * f5 * tilt);
		float f28 = -(Spin( rate.y, t.x ) * mm.x) * f5 + f27;
		f28 = -Spin( rate.z, t.y ) * mm.y + f28;
		f28 = -(Spin( rate.x, t.z ) * mm.z) * f4 + f28;
		float push = 0f;
		if ( bs.arms_out > 0f ) { bs.arms_out -= dt; push = p.arms_out_on_push_multiplier; }
		if ( bs.bend > 0f ) bs.bend -= dt;
		if ( UpperBodyCollided( r ) ) bs.bend = p.bend_elbows_time;
		bool grounded = FootDown( Touch( r, JointChild( AnkleL ) ) ) || FootDown( Touch( r, JointChild( AnkleR ) ) );
		float f30 = 0f;
		for ( int sd = 0; sd < 2; sd++ )
		{
			if ( CharBusy( r, sd ) || !grounded ) continue;
			int other = 1 - sd;
			var hoDes = Desired( r, Hip( other ) ); var hoAct = Actual( r, Hip( other ) ); var hsAct = Actual( r, Hip( sd ) );
			float x = -hoAct.x * Kv136 + hoDes.x;
			x = -(hoAct.x * Kv138 - hsAct.x) * Kv119 + x;
			SetDesiredK( r, ShoulderOf( sd ), 0, x * p.shoulder + ActualK( r, ShoulderOf( sd ), 0 ) );
			SetDesiredK( r, ShoulderOf( sd ), 2, -Kv140 );
			float elbow = (hoDes.x - hoAct.x) * p.elbow + ActualK( r, ElbowOf( sd ), 0 );
			if ( p.arms_out_on_push ) elbow = p.arms_out_straighten_elbows * (sd == 0 ? f28 : f30 + f28) + elbow;
			float cut = 0f;
			if ( bs.bend > 0f )
			{
				var v = VNorm( snap.vel );
				float fwd = Vector3.Dot( bs.frame2, v ), lat = Vector3.Dot( bs.frame1, v );
				bool toward = sd == 0 ? lat > 0f : lat < 0f;
				if ( (fwd > 0f && toward) || fwd > 0.5f ) elbow = MathF.Max( elbow, p.elbow_angle_on_contact );
				else cut = bs.cut;
			}
			SetDesiredK( r, ElbowOf( sd ), 0, MathF.Min( MathF.Max( elbow, p.bend_elbows_gait ), Kv35 ) );
			float hsL2 = ActualK( r, Hip( sd ), 1 );
			float l2 = hsL2 * Kv24 + 0.5f;
			if ( p.arms_out_on_push )
			{
				float max = l2 - cut;
				float a = ArmsC( DesiredK( r, Hip( sd ), 1 ), bs.floor ) * push, bb = ArmsC( hsL2, bs.floor ) * push;
				float cc = ArmsC( DesiredK( r, Hip( other ), 1 ), bs.floor ) * push, dd = ArmsC( ActualK( r, Hip( other ), 1 ), bs.floor ) * push;
				float o = cc * -0.5f + -(a * Kv17);
				o = -dd * 0.5f + o;
				o = -bb * Kv17 + o;
				if ( sd == 0 ) f30 = o;
				l2 = MathF.Min( MathF.Max( l2 + o + f28, p.arms_out_min_lean2 ), max );
			}
			SetDesiredK( r, ShoulderOf( sd ), 1, l2 );
		}
		SetDesired( r, WristL, new Vector3( 0f, 0f, 0f ) ); SetDesired( r, WristR, new Vector3( 0f, 0f, 0f ) );
		float kz = (1f - f19) * Kv20 + Kv60;
		int ub = MaskJoints( MaskUb );
		for ( int j = 0; j < Joints; j++ ) if ( ((ub >> j) & 1) != 0 ) EffBlendToZero( r, j, kz );
		SetCharStabilise( r, true, 2f, Kv229 );
		StoreBbParams( r, p ); StoreBb( r, bs );
	}
	static float Spin( float x, float thr ) => MathF.Min( MathF.Max( MathF.Abs( x ), thr ), Kv32 ) - thr;
	static float ArmsC( float x, float floor ) => MathF.Min( MathF.Max( MathF.Abs( x ), floor ), Kv31 ) - floor;
	/// <summary>nmbb's grounded test: a foot touching (32) without bit 8.</summary>
	static bool FootDown( int t ) => (t & Ki7) != 0 && (t & Ki23) == 0;
	/// <summary>Ragdoll::collided over the upper body's parts (the "ub" joints' children).</summary>
	bool UpperBodyCollided( int r )
	{
		int ub = MaskJoints( MaskUb );
		for ( int j = 0; j < Joints; j++ ) if ( ((ub >> j) & 1) != 0 && (Touch( r, JointChild( j ) ) & Ki95) == Ki7 ) return true;   // a contact that is not a self contact
		return false;
	}
}
