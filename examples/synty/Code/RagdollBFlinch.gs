// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmfl.rs: upperBodyFlinch, the hands up and the body turned from
// a threat, with its Perlin noise; nm.rs: Agent::upper_body_flinch / flinch_at, start_flinch, flinch_params), a
// reconstruction of GTA IV's Euphoria, ported to the GPU. See docs/ragdoll-port.md.

/// <summary>nm::UpperBodyFlinch (the upperBodyFlinch message). new_hit: -1 none, 0 false, 1 true.</summary>
public struct UbfParams
{
	public Vector3 pos;
	public float body_stiffness, body_damping, back_bend_amount, hand_distance_vertical, hand_distance_left_right, hand_distance_front_back, noise_scale;
	public bool left_handed, right_handed, use_left_arm, use_right_arm;
	public int new_hit, turn_towards;
}

/// <summary>nmfl::Flinch.</summary>
public struct FlState
{
	public Vector3 pos, dir;
	public float hand_distance_vertical, hand_distance_left_right, hand_distance_front_back, body_stiffness, body_damping, back_bend_amount, noise_scale;
	public float t_behind, t_front, leg_offset, bearing, noise_at, t_hands, t_ramp, ramp, ms;
	public int turn_towards;
	public bool use_right_arm, use_left_arm, new_hit, turn, active, hands_off, behind, right;
}

public sealed partial class RagdollBrain
{
	const int FlSlots = 11;
	/// <summary>Per ragdoll: 0..5 nm_fl (Flinch); 6.x Agent.flinch is Some; 7..10 msg::State.upper_body_flinch (the
	/// message's params as last sent).</summary>
	[Buffer( MaxRagdolls * FlSlots )] public Vector4[] FlStore;
	Vector4 FLS( int r, int k ) => FlStore[r * FlSlots + k];
	void SetFLS( int r, int k, Vector4 v ) { FlStore[r * FlSlots + k] = v; }

	FlState LoadFl( int r )
	{
		FlState f;
		var a = FLS( r, 0 ); f.pos = a.xyz; f.hand_distance_vertical = a.w;
		a = FLS( r, 1 ); f.dir = a.xyz; f.hand_distance_left_right = a.w;
		a = FLS( r, 2 ); f.hand_distance_front_back = a.x; f.body_stiffness = a.y; f.body_damping = a.z; f.back_bend_amount = a.w;
		a = FLS( r, 3 ); f.noise_scale = a.x; f.turn_towards = (int)MathF.Round( a.y ); f.t_behind = a.z; f.t_front = a.w;
		a = FLS( r, 4 ); f.leg_offset = a.x; f.bearing = a.y; f.noise_at = a.z; f.t_hands = a.w;
		a = FLS( r, 5 ); f.t_ramp = a.x; f.ramp = a.y; f.ms = a.z; int b = (int)a.w;
		f.use_right_arm = (b & 1) != 0; f.use_left_arm = (b & 2) != 0; f.new_hit = (b & 4) != 0; f.turn = (b & 8) != 0;
		f.active = (b & 16) != 0; f.hands_off = (b & 32) != 0; f.behind = (b & 64) != 0; f.right = (b & 128) != 0;
		return f;
	}
	void StoreFl( int r, FlState f )
	{
		SetFLS( r, 0, new Vector4( f.pos, f.hand_distance_vertical ) );
		SetFLS( r, 1, new Vector4( f.dir, f.hand_distance_left_right ) );
		SetFLS( r, 2, new Vector4( f.hand_distance_front_back, f.body_stiffness, f.body_damping, f.back_bend_amount ) );
		SetFLS( r, 3, new Vector4( f.noise_scale, (float)f.turn_towards, f.t_behind, f.t_front ) );
		SetFLS( r, 4, new Vector4( f.leg_offset, f.bearing, f.noise_at, f.t_hands ) );
		int b = (f.use_right_arm ? 1 : 0) | (f.use_left_arm ? 2 : 0) | (f.new_hit ? 4 : 0) | (f.turn ? 8 : 0)
			| (f.active ? 16 : 0) | (f.hands_off ? 32 : 0) | (f.behind ? 64 : 0) | (f.right ? 128 : 0);
		SetFLS( r, 5, new Vector4( f.t_ramp, f.ramp, f.ms, (float)b ) );
	}
	bool FlActive( int r ) => (((int)FLS( r, 5 ).w) & 16) != 0;
	bool FlHandsOff( int r ) => (((int)FLS( r, 5 ).w) & 32) != 0;

	/// <summary>Flinch::default.</summary>
	static FlState FlDefaults()
	{
		FlState f;
		f.pos = new Vector3( 0f, 0f, 0f ); f.dir = f.pos;
		f.hand_distance_vertical = Kv78; f.hand_distance_left_right = Kv78; f.hand_distance_front_back = Kv146;
		f.body_stiffness = Kv117; f.body_damping = 1f; f.back_bend_amount = -Kv132; f.use_right_arm = true; f.use_left_arm = true;
		f.noise_scale = Kv78; f.new_hit = true; f.turn_towards = 1; f.turn = true; f.t_behind = 0f; f.t_front = 0f;
		f.leg_offset = 0f; f.bearing = 0f; f.noise_at = 0f; f.t_hands = 0f; f.t_ramp = 0f; f.ramp = Kv116; f.ms = Kv51;
		f.active = false; f.hands_off = false; f.behind = false; f.right = false;
		return f;
	}
	/// <summary>nm::UpperBodyFlinch::default.</summary>
	static UbfParams UbfDefaults()
	{
		UbfParams m;
		m.pos = new Vector3( 0f, 0f, 0f ); m.body_stiffness = Kv117; m.body_damping = 1f; m.back_bend_amount = -Kv132;
		m.left_handed = false; m.right_handed = false; m.use_left_arm = true; m.use_right_arm = true; m.new_hit = -1;
		m.hand_distance_vertical = Kv78; m.hand_distance_left_right = Kv78; m.hand_distance_front_back = Kv146; m.noise_scale = Kv78; m.turn_towards = 1;
		return m;
	}
	UbfParams UbfMsgState( int r )
	{
		UbfParams m;
		var a = FLS( r, 7 ); m.pos = a.xyz; m.body_stiffness = a.w;
		a = FLS( r, 8 ); m.body_damping = a.x; m.back_bend_amount = a.y; m.hand_distance_vertical = a.z; m.hand_distance_left_right = a.w;
		a = FLS( r, 9 ); m.hand_distance_front_back = a.x; m.noise_scale = a.y; m.turn_towards = (int)MathF.Round( a.z ); int b = (int)a.w;
		m.left_handed = (b & 1) != 0; m.right_handed = (b & 2) != 0; m.use_left_arm = (b & 4) != 0; m.use_right_arm = (b & 8) != 0;
		m.new_hit = (int)MathF.Round( FLS( r, 10 ).x );
		return m;
	}
	void SetUbfMsgState( int r, UbfParams m )
	{
		SetFLS( r, 7, new Vector4( m.pos, m.body_stiffness ) );
		SetFLS( r, 8, new Vector4( m.body_damping, m.back_bend_amount, m.hand_distance_vertical, m.hand_distance_left_right ) );
		int b = (m.left_handed ? 1 : 0) | (m.right_handed ? 2 : 0) | (m.use_left_arm ? 4 : 0) | (m.use_right_arm ? 8 : 0);
		SetFLS( r, 9, new Vector4( m.hand_distance_front_back, m.noise_scale, (float)m.turn_towards, (float)b ) );
		SetFLS( r, 10, new Vector4( (float)m.new_hit, 0f, 0f, 0f ) );
	}
	/// <summary>The flinch's state on a new agent.</summary>
	void FlNew( int r )
	{
		StoreFl( r, FlDefaults() );
		SetFLS( r, 6, new Vector4( 0f, 0f, 0f, 0f ) );
		SetUbfMsgState( r, UbfDefaults() );
	}

	// ---- the Agent's flinch ---------------------------------------------------------------------------------------
	bool AgentFlinchOn( int r ) => On( FLS( r, 6 ).x );
	/// <summary>self.flinch = None (catch_fall, stop_all_behaviours).</summary>
	void AgentFlinchClear( int r ) { SetFLS( r, 6, new Vector4( 0f, 0f, 0f, 0f ) ); }
	/// <summary>Agent::upper_body_flinch: the flinch is on and starts now (the agent always has a character on the
	/// GPU, so nm_fl_msg is never needed).</summary>
	void AgentUpperBodyFlinch( int r, UbfParams m )
	{
		SetFLS( r, 6, new Vector4( 1f, 0f, 0f, 0f ) );
		FlParams( r, m );
		FlActivate( r );
	}
	/// <summary>Agent::update_params("upperBodyFlinch"): the running flinch takes the message's params.</summary>
	void AgentFlinchUpdate( int r, UbfParams m ) { FlParams( r, m ); }
	/// <summary>Agent::flinch_at: the flinch's threat moves.</summary>
	void AgentFlinchAt( int r, Vector3 pos ) { var f = LoadFl( r ); f.pos = pos; StoreFl( r, f ); }
	/// <summary>nm.rs 1623-1628: (nm_fl_msg only exists without a character) and the flinch ends once Agent.flinch is
	/// None.</summary>
	void FlMessages( int r )
	{
		if ( !AgentFlinchOn( r ) ) FlDeactivate( r );
	}

	/// <summary>nm.rs flinch_params.</summary>
	void FlParams( int r, UbfParams m )
	{
		var f = LoadFl( r );
		f.pos = m.pos; f.body_stiffness = m.body_stiffness; f.body_damping = m.body_damping; f.back_bend_amount = m.back_bend_amount;
		f.hand_distance_vertical = m.hand_distance_vertical; f.hand_distance_left_right = m.hand_distance_left_right;
		f.hand_distance_front_back = m.hand_distance_front_back; f.noise_scale = m.noise_scale;
		f.use_left_arm = m.use_left_arm; f.use_right_arm = m.use_right_arm; f.turn_towards = m.turn_towards;
		if ( m.new_hit >= 0 ) f.new_hit = m.new_hit != 0;
		StoreFl( r, f );
	}

	/// <summary>Flinch::activate: a random leg offset, noise phase and turn; the upper body opposes gravity; the
	/// spine twist and head look start; aim and stiffen.</summary>
	void FlActivate( int r )
	{
		var f = LoadFl( r );
		if ( f.active ) return;
		f.active = true; f.right = true;
		f.leg_offset = Kv78 * CharRandom( r ) - Kv78;
		f.noise_at = Kv244 * CharRandom( r );
		f.turn = (CharRandomBits( r ) & 1u) != 0u;
		int ub = MaskJoints( MaskUb );
		for ( int j = 0; j < Joints; j++ ) if ( ((ub >> j) & 1) != 0 ) SetOpposeGravity( r, j, 1f );
		var st = LoadSt( r ); st.vel = new Vector3( 0f, 0f, 0f ); StoreSt( r, st );
		StActivate( r );
		var hl = LoadHl( r ); hl.vel = new Vector3( 0f, 0f, 0f ); StoreHl( r, hl );
		HlActivate( r );
		var c = CtxOf( r, false );
		FlAim( r, ref f, c );
		FlStiffen( r, ref f );
		StoreFl( r, f );
	}

	/// <summary>Flinch::deactivate: the upper body's effectors reset, the flinch to its defaults, the twist and the
	/// head look end.</summary>
	void FlDeactivate( int r )
	{
		if ( !FlActive( r ) ) return;
		int ub = MaskJoints( MaskUb );
		for ( int j = 0; j < Joints; j++ ) if ( ((ub >> j) & 1) != 0 ) EffReset( r, j );
		StoreFl( r, FlDefaults() );
		StDeactivate( r );
		HlDeactivate( r );
	}

	/// <summary>Flinch::tick (nm.rs: the balancer only when not fallen; dbm_failed = fallen).</summary>
	void FlTick( int r, bool fallen, float dt )
	{
		var f = LoadFl( r );
		if ( !f.active ) return;
		var c = CtxOf( r, FallsDbmLost( r ) );
		if ( f.hands_off )
		{
			f.t_hands -= dt;
			if ( f.t_hands <= 0f ) f.hands_off = false;
		}
		FlAim( r, ref f, c );
		bool dbmOn = BalanceOn( r ) && DbmOn( r ) && !fallen;
		if ( dbmOn )
		{
			var v = f.pos - c.com;
			if ( MathF.Abs( f.bearing ) > Kv178 ) v = c.m.a * (f.bearing > 0f ? 1f : (f.bearing < 0f ? -1f : 0f));
			var n = VNorm( v );
			var pv = LoadPelvis( r );
			if ( f.turn && f.turn_towards != 0 ) { pv.fixed_vel = true; pv.vel = VNorm( n * (float)f.turn_towards ); }
			else { pv.fixed_vel = false; pv.vel = n; }
			StorePelvis( r, pv );
			var d = LoadMisc( r ); d.leg_offset = f.behind ? f.leg_offset : 0f; StoreMisc( r, d );
		}
		if ( f.new_hit ) { FlStiffen( r, ref f ); f.new_hit = false; }
		else FlSoften( r, ref f, dt );
		if ( f.behind )
		{
			f.t_behind += dt; f.t_front = 0f;
			FlTurnedAway( r, f, c, !dbmOn && fallen );
		}
		else
		{
			f.t_behind = 0f; f.t_front += dt;
			FlFront( r, f, c );
		}
		StoreFl( r, f );
	}

	/// <summary>Flinch::aim: the threat's direction and bearing (in front / behind, left / right with the hands
	/// swapping), the spine twist's and the head's targets wobbled by noise.</summary>
	void FlAim( int r, ref FlState f, NmCtx c )
	{
		var up = c.up;
		var rr = f.pos - c.com;
		f.dir = VNorm( up * -Vector3.Dot( up, rr ) + rr );
		var loc = MLocal( c.m, f.pos - c.m.d );
		f.bearing = Atan2F( loc.x, -loc.z );
		if ( MathF.Abs( f.bearing ) < Kv12 ) f.behind = false;
		else if ( MathF.Abs( f.bearing ) > Kv491 ) f.behind = true;
		if ( f.bearing > Kv116 )
		{
			if ( !f.right ) { f.hands_off = true; f.t_hands = Kv12; }
			f.right = true;
		}
		else if ( f.bearing < -Kv116 )
		{
			if ( f.right ) { f.hands_off = true; f.t_hands = Kv12; }
			f.right = false;
		}
		float wob = Noise01( ChAgent, (f.t_behind + f.t_front) * Kv18, f.noise_at * 0.5f ) - 0.5f;
		var side = Vector3.Cross( f.dir, up ) * (wob * Kv18);
		var st = LoadSt( r );
		st.pos = (f.behind ? HlAt( r, PartChest ) - f.dir : f.pos) + side;
		st.stiffness = f.body_stiffness;
		StoreSt( r, st );
		var look = f.behind ? (HlAt( r, LimbOf4( 2 ).p3 ) + HlAt( r, LimbOf4( Ki0 ).p3 )) * 0.5f : f.pos;
		var hl = LoadHl( r );
		hl.pos = look - side * Kv18;
		hl.stiffness = f.body_stiffness; hl.damping = f.body_damping;
		StoreHl( r, hl );
	}

	/// <summary>Flinch::stiffen.</summary>
	void FlStiffen( int r, ref FlState f )
	{
		f.t_ramp = 0f;
		float s = f.body_stiffness * 0.5f;
		SetStiffnessMask( r, s, 0.5f, MaskUs, Kv51 );
		SetStiffnessMask( r, s, 0.5f, MaskUa, Kv51 );
		SetStiffnessMask( r, s, Kv24, MaskUw, Kv51 );
		SetStiffnessMask( r, s, Kv24, MaskUn, Kv51 );
	}

	/// <summary>Flinch::soften: the stiffness ramps up from a hit, the spine's gravity opposition eases off.</summary>
	void FlSoften( int r, ref FlState f, float dt )
	{
		f.t_ramp = MathF.Min( f.t_ramp + dt, f.ramp );
		float x = Saturate( 1f - (f.t_ramp + Kv4) / (f.ramp + Kv4) );
		for ( int q = 0; q < 4; q++ ) SetOpposeGravity( r, SpineJ( q ), x + 1f );
		SetOpposeGravity( r, Neck0, 1f ); SetOpposeGravity( r, Neck1, 1f );
		for ( int i = 0; i < 2; i++ )
		{
			SetOpposeGravity( r, ClavicleOf( i ), 1f ); SetOpposeGravity( r, ShoulderOf( i ), 1f ); SetOpposeGravity( r, ElbowOf( i ), 1f );
		}
		float f29 = (f.ms + 1f) * 0.5f;
		float s = (1f - x * 0.5f) * f.body_stiffness;
		float f25 = (1f - f29) * 0.5f + f29;
		float cap = Kv31 / (dt * Kv103) + Kv31;
		SetStiffnessMask( r, s, f25 * 2f, MaskUs, f29 * Kv136 );
		SetStiffnessMask( r, s, f25 * 2f, MaskUa, f29 * 0.5f );
		SetStiffnessMask( r, s, f25 * 2f, MaskUc, f25 * Kv136 );
		SetStiffnessMask( r, MathF.Min( s, cap ), 2f, MaskUw, f25 * 0.5f );
		SetStiffnessMask( r, MathF.Min( s, cap ), f29 * 2f, MaskUn, f29 * 0.5f );
		f.ms = MathF.Min( dt * Kv226 + f.ms, 1f );
	}

	/// <summary>Flinch::front: the back bends from a threat ahead and the hands come up between it and the chest,
	/// wandering on noise; for the first kv78 seconds a fixed guard pose.</summary>
	void FlFront( int r, FlState f, NmCtx c )
	{
		var up = c.up;
		float t = f.t_front * Kv18;
		float h = Clamp( Vector3.Dot( f.pos, up ) - Vector3.Dot( c.com, up ), -0.5f, 2f );
		float agent = ChAgent;
		float n1 = (Noise01( t, f.noise_at, agent ) - 0.5f) * f.noise_scale;
		float n2 = (Noise01( t, agent, f.noise_at ) - 0.5f) * f.noise_scale;
		float n3 = (Noise01( agent, t, f.noise_at ) - 0.5f) * f.noise_scale;
		var side = Vector3.Cross( f.dir, up ) * (f.hand_distance_left_right + n1);
		var rise = up * h;
		var fwd = VNorm( f.dir + rise ) * Kv492;
		var vert = VNorm( rise ) * (f.hand_distance_vertical + n2);
		var fb = fwd * (n3 - f.hand_distance_front_back);
		var centre = HlAt( r, PartChest ) + fwd;
		if ( f.right ) { vert = -vert; fb = -fb; }
		var tl = centre + side + fb + vert;
		var tr = centre - side - fb - vert;
		float b = Clamp( f.bearing, -1f, 1f );
		float l1 = (1f - MathF.Abs( b )) * f.back_bend_amount, l2 = f.back_bend_amount * b * -0.5f;
		for ( int k = 0; k < 4; k++ )
		{
			float a0 = k == 0 ? Kv78 : (k == 1 ? Kv60 : (k == 2 ? Kv24 : Kv116));
			float a1 = k == 0 ? Kv60 : (k == 1 ? Kv24 : (k == 2 ? Kv24 : Kv60));
			SetDesiredK( r, SpineJ( k ), 0, l1 * a0 );
			SetDesiredK( r, SpineJ( k ), 1, l2 * a1 );
		}
		if ( f.t_front < Kv78 )
		{
			for ( int e = 0; e < 2; e++ )
			{
				int i = e == 0 ? 1 : 0;
				bool on = e == 0 ? f.use_right_arm : f.use_left_arm;
				float gl1 = e == 0 ? Kv124 : Kv493, elbow = e == 0 ? Kv24 : Kv119, w1 = e == 0 ? Kv78 : Kv60;
				if ( !on ) continue;
				SetDesired( r, ShoulderOf( i ), new Vector3( gl1, -0.5f, -Kv12 ) );
				SetDesiredK( r, ElbowOf( i ), 0, elbow );
				SetDesiredK( r, WristOf( i ), 1, 0f ); SetDesiredK( r, WristOf( i ), 0, w1 );
				EffBlendToZero( r, WristOf( i ), Kv140 );
			}
			return;
		}
		var n = NrmOrY( HlAt( r, PartChest ) - f.pos );
		float yaw = Kv68;
		if ( !CharBusy( r, 0 ) && f.use_left_arm )
		{
			float ll2;
			if ( f.right ) { yaw = -Kv78; ll2 = -Kv24; } else ll2 = -0.5f;
			FlReach( r, c, 0, tl, n, Kv68, ll2, 1f );
		}
		if ( !CharBusy( r, 1 ) && f.use_right_arm )
		{
			float ry, rl2;
			if ( f.right ) { ry = yaw; rl2 = -0.5f; } else { ry = -Kv78; rl2 = -Kv24; }
			FlReach( r, c, 1, tr, n, ry, rl2, -1f );
			EffBlendToZero( r, WristOf( 1 ), Kv17 );
		}
	}

	/// <summary>Flinch::reach: the arm to the guard point, the clavicle following, the palm toward the threat.</summary>
	void FlReach( int r, NmCtx c, int i, Vector3 t, Vector3 n, float yaw, float clavLean2, float side )
	{
		var l = LimbOf4( i );
		LimbIk( r, l.e1, l.e2, l.p0, l.p3, t, yaw, 0f, side, 1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
		CfClavFollow( r, l.e0, l.e1 );
		SetDesiredK( r, l.e0, 1, clavLean2 );
		ShotWrist( r, l, t, n, side );
		float tw = ActualK( r, l.e3, 2 );
		SetDesiredK( r, l.e3, 0, MathF.Sin( tw ) );
		SetDesiredK( r, l.e3, 1, -MathF.Cos( tw ) );
	}

	/// <summary>Flinch::turned_away: hunched from a threat behind, the arms over the head (later the held pose), the
	/// legs folding when the balance is gone.</summary>
	void FlTurnedAway( int r, FlState f, NmCtx c, bool fallen )
	{
		for ( int e = 0; e < 2; e++ )
		{
			int i = e == 0 ? 1 : 0;
			bool on = e == 0 ? f.use_right_arm : f.use_left_arm;
			if ( on ) { SetDesiredK( r, ClavicleOf( i ), 0, -Kv116 ); SetDesiredK( r, ClavicleOf( i ), 1, -0.5f ); }
		}
		float s = MathF.Sin( Vector3.Dot( c.m.a, VNorm( f.pos - c.com ) ) );
		for ( int k = 0; k < 4; k++ )
		{
			float a0 = k == 0 ? Kv494 : (k == 1 ? Kv495 : (k == 2 ? Kv496 : Kv497));
			float a1 = k == 0 ? Kv60 : (k == 1 ? Kv24 : (k == 2 ? Kv24 : Kv60));
			SetDesiredK( r, SpineJ( k ), 0, a0 );
			SetDesiredK( r, SpineJ( k ), 1, s * a1 );
		}
		bool late = f.t_behind > Kv498;
		for ( int e = 0; e < 2; e++ )
		{
			int i = e == 0 ? 1 : 0;
			bool on = e == 0 ? f.use_right_arm : f.use_left_arm;
			if ( !on ) continue;
			float l1, elbow, w2, w1;
			if ( e == 0 ) { l1 = late ? Kv499 : 1f; elbow = late ? Kv500 : Kv24; w2 = Kv74; w1 = 0.5f; }
			else { l1 = late ? Kv501 : 1f; elbow = late ? Kv502 : Kv119; w2 = Kv119; w1 = Kv116; }
			SetDesired( r, ShoulderOf( i ), new Vector3( l1, -0.5f, -Kv12 ) );
			SetDesiredK( r, ElbowOf( i ), 0, elbow );
			SetDesiredK( r, WristOf( i ), 1, w2 ); SetDesiredK( r, WristOf( i ), 0, w1 );
		}
		if ( fallen )
		{
			for ( int i = 0; i < 2; i++ ) { SetDesiredK( r, Hip( i ), 0, Kv12 ); SetDesiredK( r, Knee( i ), 0, -2f ); }
		}
	}

	/// <summary>nmdbm::atan2f: atan2 with a dead zone of kv70 on both axes.</summary>
	static float Atan2F( float y, float x )
	{
		float e = Kv70;
		if ( x > e ) return MathF.Abs( y ) > e ? MathF.Atan( y / x ) : 0f;
		if ( x < -e )
		{
			if ( y > e ) return 3.14159265f - MathF.Atan( -(y / x) );
			if ( y < -e ) return MathF.Atan( y / x ) - 3.14159265f;
			return 3.14159265f;
		}
		if ( y > e ) return 1.57079633f;
		if ( y < -e ) return -1.57079633f;
		return 0f;
	}
	/// <summary>rigid::nrm_or_y: Delirium's Y is the chart's -Z.</summary>
	static Vector3 NrmOrY( Vector3 v ) => Vector3.Dot( v, v ) > Kv50 ? VNorm( v ) : new Vector3( 0f, 0f, -1f );

	// ---- nmfl's Perlin noise ------------------------------------------------------------------------------------------
	/// <summary>nmfl::PERM: the permutation (kv slots of Ken Perlin's table).</summary>
	static readonly int[] FlPerm = {
		Ki284, Ki88, Ki285, Ki286, Ki287, Ki189, Ki288, Ki114, Ki289, Ki290, Ki291, Ki292, Ki293, Ki294, Ki22, Ki295, Ki296, Ki94, Ki297, Ki282, Ki298,
		Ki299, Ki23, Ki300, Ki301, Ki302, Ki111, Ki81, Ki106, Ki303, Ki6, Ki304, Ki305, Ki306, Ki307, Ki308, 0, Ki109, Ki309, Ki310, Ki311, Ki312, Ki313,
		Ki314, Ki315, Ki316, Ki113, Ki7, Ki317, Ki318, Ki319, Ki320, Ki321, Ki322, Ki323, Ki324, Ki325, Ki127, Ki326, Ki327, Ki328, Ki329, Ki330, Ki331,
		Ki332, Ki333, Ki334, Ki335, Ki336, Ki93, Ki337, Ki338, Ki339, Ki340, Ki341, Ki342, Ki343, Ki344, Ki345, Ki346, Ki347, Ki348, Ki349, Ki350, Ki351,
		Ki352, Ki353, Ki354, Ki355, Ki356, Ki357, Ki95, Ki358, Ki359, Ki360, Ki37, Ki361, Ki108, Ki258, Ki362, 1, Ki363, Ki364, Ki365, Ki366, Ki367, Ki368,
		Ki369, Ki370, Ki371, Ki217, Ki372, Ki89, Ki373, Ki374, Ki375, Ki376, Ki377, Ki378, Ki379, Ki380, Ki203, Ki381, Ki382, Ki383, Ki384, Ki0, Ki188,
		Ki385, Ki386, Ki387, Ki39, Ki388, Ki389, Ki2, Ki390, Ki391, Ki392, Ki393, Ki394, Ki395, Ki396, Ki397, Ki398, Ki399, Ki400, Ki401, Ki402, Ki403, Ki54,
		Ki404, Ki110, Ki405, Ki406, Ki85, Ki407, Ki408, Ki409, Ki410, Ki411, Ki412, Ki413, Ki414, 2, Ki415, Ki416, Ki417, Ki418, Ki419, Ki420, Ki421, Ki422,
		Ki423, Ki424, Ki425, Ki104, Ki426, Ki105, Ki427, Ki428, Ki204, Ki429, Ki430, Ki431, Ki432, Ki433, Ki434, Ki99, Ki435, Ki436, Ki437, Ki438, Ki439,
		Ki440, Ki441, Ki92, Ki442, Ki443, Ki444, Ki445, Ki446, Ki447, Ki87, Ki55, Ki448, Ki449, Ki450, Ki451, Ki452, Ki453, Ki454, Ki455, Ki456, Ki56, Ki457,
		Ki458, Ki459, Ki460, Ki461, Ki462, Ki463, Ki464, Ki465, Ki466, Ki467, Ki468, Ki469, Ki91, Ki470, Ki471, Ki36, Ki472, Ki191, Ki1, Ki473, Ki474, Ki475,
		Ki90, Ki476, Ki477, Ki478, Ki479, Ki480, Ki481, Ki107, Ki482, Ki483, Ki484, Ki257, Ki485, Ki486, Ki487, Ki488, Ki489, Ki490, Ki97 };
	/// <summary>nmfl::GRAD (16 x 3).</summary>
	static readonly float[] FlGrad = {
		1f, 1f, 0f, -1f, 1f, 0f, 1f, -1f, 0f, -1f, -1f, 0f, 1f, 0f, 1f, -1f, 0f, 1f,
		1f, 0f, -1f, -1f, 0f, -1f, 0f, 1f, 1f, 0f, 1f, -1f, 0f, -1f, 1f, 0f, -1f, -1f,
		1f, 1f, 0f, -1f, 1f, 0f, 0f, -1f, 1f, 0f, -1f, -1f };
	static int FlP( int i ) => FlPerm[i & Ki395];
	static float FlFade( float t ) => ((t * Kv35 - Kv30) * t + Kv31) * (t * (t * t));
	static float FlG( int h, float x, float y, float z ) { int k = (h & Ki189) * 3; return FlGrad[k] * x + FlGrad[k + 1] * y + FlGrad[k + 2] * z; }
	static float FlLerp( float t, float a, float b ) => (b - a) * t + a;
	/// <summary>nmfl::noise3 (the reference's last corner reads (x, y, z) as it does).</summary>
	static float Noise3( float x, float y, float z )
	{
		float fx = MathF.Floor( x ), fy = MathF.Floor( y ), fz = MathF.Floor( z );
		int xi = ((int)fx) & Ki395, yi = ((int)fy) & Ki395, zi = ((int)fz) & Ki395;
		float px = x - fx, py = y - fy, pz = z - fz;
		float u = FlFade( px ), v = FlFade( py ), w = FlFade( pz );
		int a = FlP( xi ) + yi, b = FlP( xi + 1 ) + yi;
		int aa = FlP( a ) + zi, ab = FlP( a + 1 ) + zi, ba = FlP( b ) + zi, bb = FlP( b + 1 ) + zi;
		return FlLerp( w,
			FlLerp( v, FlLerp( u, FlG( FlP( aa ), px, py, pz ), FlG( FlP( ba ), px - 1f, py, pz ) ),
				FlLerp( u, FlG( FlP( ab ), px, py - 1f, pz ), FlG( FlP( bb ), px - 1f, py - 1f, pz ) ) ),
			FlLerp( v, FlLerp( u, FlG( FlP( aa + 1 ), px, py, pz - 1f ), FlG( FlP( ba + 1 ), px - 1f, py, pz - 1f ) ),
				FlLerp( u, FlG( FlP( ab + 1 ), px, py - 1f, pz - 1f ), FlG( FlP( bb + 1 ), px, py, pz ) ) ) );
	}
	/// <summary>nmfl::noise01.</summary>
	static float Noise01( float x, float y, float z ) => Clamp( Noise3( x, y, z ) + 0.5f, 0f, 1f );
}
