// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmbr.rs: braceForImpact), a reconstruction of GTA IV's
// Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>nmbr::BraceParams.</summary>
public struct BrParams
{
	public float body_stiffness;
	public Vector3 pos;
	public int instance_index;
	public float brace_distance, target_prediction_time, reach_absorbtion_time;
	public Vector3 look;
	public float grab_strength, grab_distance, grab_reach_angle, grab_hold_timer, max_grab_speed, behind_time;
	public bool grab_dont_let_go;
	public float leg_stiffness;
}

/// <summary>nmbr::Brace's own state.</summary>
public struct BrState
{
	public Vector3 target, short_, tvel, to, reach0, reach1, normal0, normal1, contact0, contact1;
	public float clock, dist, lean, lean2, head_t, delay, side0, side1, crouch, split, scale, legs;
	public bool active, braced, fell, on_target0, on_target1, left_farther, pick, grabbed, arm0, arm1, head_at;
}

/// <summary>nmbr::BraceOut.</summary>
public struct BrOut
{
	public bool has_catch_fall, stop_catch_fall, stop_dbm, has_leg_stiffness;
	public CfParams catch_fall;
	public float leg_stiffness;
}

public sealed partial class RagdollBrain
{
	// Store layout: float slots 0..18 the message layout (see GbMsgDefault), then the state.
	const int BrSlots = 19;
	[Buffer( MaxRagdolls * BrSlots )] public Vector4[] BrStore;
	float BrF( int r, int s ) => V4C( BrStore[r * BrSlots + s / 4], s % 4 );
	void SetBrF( int r, int s, float v ) { int i = r * BrSlots + s / 4; BrStore[i] = V4Set( BrStore[i], s % 4, v ); }
	BrParams LoadBrParams( int r )
	{
		BrParams p;
		p.body_stiffness = BrF( r, 0 ); p.pos = new Vector3( BrF( r, 1 ), BrF( r, 2 ), BrF( r, 3 ) ); p.instance_index = (int)MathF.Round( BrF( r, 4 ) );
		p.brace_distance = BrF( r, 5 ); p.target_prediction_time = BrF( r, 6 ); p.reach_absorbtion_time = BrF( r, 7 );
		p.look = new Vector3( BrF( r, 8 ), BrF( r, 9 ), BrF( r, 10 ) ); p.grab_strength = BrF( r, 11 ); p.grab_distance = BrF( r, 12 );
		p.grab_reach_angle = BrF( r, 13 ); p.grab_hold_timer = BrF( r, 14 ); p.max_grab_speed = BrF( r, 15 ); p.behind_time = BrF( r, 16 );
		p.grab_dont_let_go = On( BrF( r, 17 ) ); p.leg_stiffness = BrF( r, 18 );
		return p;
	}
	void StoreBrParams( int r, BrParams p )
	{
		SetBrF( r, 0, p.body_stiffness ); SetBrF( r, 1, p.pos.x ); SetBrF( r, 2, p.pos.y ); SetBrF( r, 3, p.pos.z ); SetBrF( r, 4, (float)p.instance_index );
		SetBrF( r, 5, p.brace_distance ); SetBrF( r, 6, p.target_prediction_time ); SetBrF( r, 7, p.reach_absorbtion_time );
		SetBrF( r, 8, p.look.x ); SetBrF( r, 9, p.look.y ); SetBrF( r, 10, p.look.z ); SetBrF( r, 11, p.grab_strength ); SetBrF( r, 12, p.grab_distance );
		SetBrF( r, 13, p.grab_reach_angle ); SetBrF( r, 14, p.grab_hold_timer ); SetBrF( r, 15, p.max_grab_speed ); SetBrF( r, 16, p.behind_time );
		SetBrF( r, 17, B( p.grab_dont_let_go ) ); SetBrF( r, 18, p.leg_stiffness );
	}
	/// <summary>BraceParams::default (pos: Delirium's (0, 1, -kv12) in the chart).</summary>
	static BrParams BrDefaults()
	{
		BrParams p;
		p.body_stiffness = Kv21; p.pos = new Vector3( 0f, -Kv12, -1f ); p.instance_index = -1; p.brace_distance = Kv8;
		p.target_prediction_time = Kv24; p.reach_absorbtion_time = Kv232; p.look = new Vector3( 0f, 0f, 0f ); p.grab_strength = Kv11;
		p.grab_distance = 2f; p.grab_reach_angle = Kv12; p.grab_hold_timer = Kv33; p.max_grab_speed = Kv233; p.behind_time = 1f;
		p.grab_dont_let_go = false; p.leg_stiffness = Kv21;
		return p;
	}
	BrState LoadBr( int r )
	{
		BrState s;
		int o = r * BrSlots + 5;
		s.target = BrStore[o].xyz; s.short_ = BrStore[o + 1].xyz; s.tvel = BrStore[o + 2].xyz; s.to = BrStore[o + 3].xyz;
		s.reach0 = BrStore[o + 4].xyz; s.reach1 = BrStore[o + 5].xyz; s.normal0 = BrStore[o + 6].xyz; s.normal1 = BrStore[o + 7].xyz;
		s.contact0 = BrStore[o + 8].xyz; s.contact1 = BrStore[o + 9].xyz;
		var a = BrStore[o + 10]; s.clock = a.x; s.dist = a.y; s.lean = a.z; s.lean2 = a.w;
		a = BrStore[o + 11]; s.head_t = a.x; s.delay = a.y; s.side0 = a.z; s.side1 = a.w;
		a = BrStore[o + 12]; s.crouch = a.x; s.split = a.y; s.scale = a.z; s.legs = a.w;
		int f = (int)MathF.Round( BrStore[o + 13].x );
		s.active = (f & 1) != 0; s.braced = (f & 2) != 0; s.fell = (f & 4) != 0; s.on_target0 = (f & 8) != 0; s.on_target1 = (f & 16) != 0;
		s.left_farther = (f & 32) != 0; s.pick = (f & 64) != 0; s.grabbed = (f & 128) != 0; s.arm0 = (f & 256) != 0; s.arm1 = (f & 512) != 0; s.head_at = (f & 1024) != 0;
		return s;
	}
	void StoreBr( int r, BrState s )
	{
		int o = r * BrSlots + 5;
		BrStore[o] = new Vector4( s.target, 0f ); BrStore[o + 1] = new Vector4( s.short_, 0f ); BrStore[o + 2] = new Vector4( s.tvel, 0f ); BrStore[o + 3] = new Vector4( s.to, 0f );
		BrStore[o + 4] = new Vector4( s.reach0, 0f ); BrStore[o + 5] = new Vector4( s.reach1, 0f ); BrStore[o + 6] = new Vector4( s.normal0, 0f ); BrStore[o + 7] = new Vector4( s.normal1, 0f );
		BrStore[o + 8] = new Vector4( s.contact0, 0f ); BrStore[o + 9] = new Vector4( s.contact1, 0f );
		BrStore[o + 10] = new Vector4( s.clock, s.dist, s.lean, s.lean2 );
		BrStore[o + 11] = new Vector4( s.head_t, s.delay, s.side0, s.side1 );
		BrStore[o + 12] = new Vector4( s.crouch, s.split, s.scale, s.legs );
		int f = (s.active ? 1 : 0) | (s.braced ? 2 : 0) | (s.fell ? 4 : 0) | (s.on_target0 ? 8 : 0) | (s.on_target1 ? 16 : 0) | (s.left_farther ? 32 : 0)
			| (s.pick ? 64 : 0) | (s.grabbed ? 128 : 0) | (s.arm0 ? 256 : 0) | (s.arm1 ? 512 : 0) | (s.head_at ? 1024 : 0);
		BrStore[o + 13] = new Vector4( (float)f, 0f, 0f, 0f );
	}
	/// <summary>Brace::default (all zero, params included).</summary>
	static BrState BrZero()
	{
		BrState s;
		var z = new Vector3( 0f, 0f, 0f );
		s.target = z; s.short_ = z; s.tvel = z; s.to = z; s.reach0 = z; s.reach1 = z; s.normal0 = z; s.normal1 = z; s.contact0 = z; s.contact1 = z;
		s.clock = 0f; s.dist = 0f; s.lean = 0f; s.lean2 = 0f; s.head_t = 0f; s.delay = 0f; s.side0 = 0f; s.side1 = 0f; s.crouch = 0f; s.split = 0f; s.scale = 0f; s.legs = 0f;
		s.active = false; s.braced = false; s.fell = false; s.on_target0 = false; s.on_target1 = false; s.left_farther = false; s.pick = false;
		s.grabbed = false; s.arm0 = false; s.arm1 = false; s.head_at = false;
		return s;
	}
	/// <summary>Brace::default: BraceParams::default and a zero state.</summary>
	void BrReset( int r )
	{
		StoreBrParams( r, BrDefaults() );
		StoreBr( r, BrZero() );
	}
	bool BrActive( int r ) => ((int)MathF.Round( BrStore[r * BrSlots + 18].x ) & 1) != 0;
	static BrOut BrOutNone()
	{
		BrOut o;
		o.has_catch_fall = false; o.stop_catch_fall = false; o.stop_dbm = false; o.has_leg_stiffness = false; o.catch_fall = CfDefaults(); o.leg_stiffness = 0f;
		return o;
	}

	/// <summary>nmbr::touching.</summary>
	bool BrTouching( int r, int k ) => DollCollided( r, k );
	/// <summary>nmbr::contact: the hand's (or forearm's) contact point, normal and instance.</summary>
	bool BrContact( int r, int i, out Vector3 at, out Vector3 n, out int inst )
	{
		var l = LimbOf4( i );
		int k = BrTouching( r, l.p3 ) ? l.p3 : l.p2;
		return DollHit( r, k, out at, out n, out inst );
	}
	/// <summary>nmbr::flat: v without its component along up.</summary>
	static Vector3 BrFlat( Vector3 v, Vector3 up ) => up * -Vector3.Dot( up, v ) + v;

	/// <summary>nmbr::brace_wrist: the wrist turned so the palm meets the surface normal.</summary>
	void BrWrist( int r, NmLimb l, Vector3 n, float side )
	{
		var w = Eff3Of( r, l.e3 );
		var pa = w.m.a; var pb = Vector3.Cross( w.m.c, w.m.a ); var pc = w.m.c;
		var b2 = pb * side;
		float na = Vector3.Dot( n, pa ), nb = -Vector3.Dot( n, b2 ), npc = Vector3.Dot( n, pc );
		float len = MathF.Sqrt( nb * nb + na * na ) + Kv50;
		float inv = 1f / len;
		float tw = MathF.Atan2( inv * na, inv * nb );
		tw = Clamp( tw, -len, len );
		float s = MathF.Sin( tw ), co = MathF.Cos( tw );
		var pp = b2 * -co + pa * s;
		float phi = MathF.Atan2( npc, Vector3.Dot( n, pp ) );
		SetDesired( r, l.e3, new Vector3( -(phi * s), phi * co, tw ) );
	}

	/// <summary>Brace::place.</summary>
	void BrPlace( int r )
	{
		var p = LoadBrParams( r ); var s = LoadBr( r );
		s.target = ObstacleWorld( p.pos, p.instance_index );
		StoreBr( r, s );
	}
	/// <summary>Brace::draw_sides.</summary>
	void BrDrawSides( int r, ref BrState s )
	{
		float a = ChMode == 2 ? Kv232 : Kv235, b = ChMode == 2 ? Kv234 : Kv236;
		s.side0 = CharRandom( r ) * b + a;
		s.side1 = CharRandom( r ) * b + a;
	}

	/// <summary>Brace::activate (p: the params to brace with).</summary>
	BrOut BrActivate( int r, BrParams p, NmCtx c )
	{
		var o = BrOutNone();
		if ( BrActive( r ) ) return o;
		var s = BrZero();
		StoreBrParams( r, p );
		s.active = true;
		for ( int j = 0; j < Joints; j++ ) { EffReset( r, j ); SetOpposeGravity( r, j, 1f ); }
		s.target = ObstacleWorld( p.pos, p.instance_index );
		s.dist = Kv26; s.legs = p.leg_stiffness;
		o.has_leg_stiffness = true; o.leg_stiffness = p.leg_stiffness;
		HlActivate( r );
		var h = LoadHl( r ); h.always_look = true; StoreHl( r, h );
		s.pick = true;
		BrDrawSides( r, ref s );
		s.crouch = CharRandom( r ) * Kv130 + Kv118;
		s.split = CharRandom( r ) - 0.5f;
		s.scale = CharRandom( r ) * Kv116 + Kv60;
		if ( s.crouch < Kv68 ) s.scale = CharRandom( r ) * Kv9 + Kv60;
		StoreBr( r, s );
		return o;
	}

	/// <summary>Brace::deactivate.</summary>
	BrOut BrDeactivate( int r, NmCtx c )
	{
		var o = BrOutNone();
		var s = LoadBr( r );
		if ( !s.active ) return o;
		s.active = false;
		StoreBr( r, s );
		if ( BalanceOn( r ) && DbmOn( r ) )
		{
			var pv = LoadPelvis( r ); pv.fixed_vel = false; pv.vel = new Vector3( 0f, 0f, 0f ); StorePelvis( r, pv );
			var d = LoadMisc( r ); d.leg_offset = 0f; StoreMisc( r, d );
			o.stop_dbm = true;
		}
		HlDeactivate( r );
		StDeactivate( r );
		if ( s.fell )
		{
			GrDeactivate( r );
			o.stop_catch_fall = true;
			RdsDeactivate( r );
			PdDeactivate( r );
		}
		GbSend( r, FbBraceEvent );
		return o;
	}

	/// <summary>Brace::tick (fallen: the Kids' flag).</summary>
	BrOut BrTick( int r, NmCtx c, bool fallen, float dt )
	{
		var o = BrOutNone();
		var s = LoadBr( r );
		if ( !s.active ) return o;
		var p = LoadBrParams( r );
		s.clock += dt;
		if ( !fallen )
		{
			BrStand( r, c, p, ref s, dt, ref o );
			StoreBr( r, s );
			return o;
		}
		bool dbm = BalanceOn( r ) && DbmOn( r );
		if ( GrAnyGrip( r ) )
		{
			var pd = LoadPd( r );
			pd.random_seed = Ki203; pd.pedal_offset = Kv118; pd.speed_asymmetry = Kv84; pd.radius = Kv24; pd.drag_multiplier = Kv24;
			pd.left = true; pd.right = true; pd.back_pedal = false; pd.adaptive = true;
			pd.leg_stiffness = Clamp( p.body_stiffness - 1f, 1f, Kv25 );
			StorePd( r, pd );
			PdActivate( r, c );
		}
		else
		{
			PdDeactivate( r );
			if ( s.fell ) GrDeactivate( r );
		}
		if ( !s.fell )
		{
			s.fell = true;
			if ( dbm )
			{
				var pv = LoadPelvis( r ); pv.fixed_vel = false; pv.vel = new Vector3( 0f, 0f, 0f ); StorePelvis( r, pv );
				var d = LoadMisc( r ); d.leg_offset = 0f; StoreMisc( r, d );
			}
			o.stop_dbm = true;
			StDeactivate( r );
			HlDeactivate( r );
			int ub = MaskJoints( MaskUb );
			bool touched = false;
			for ( int j = 0; j < Joints; j++ ) if ( ((ub >> j) & 1) != 0 && DollCollided( r, JointChild( j ) ) ) touched = true;
			bool roll = (CharRandomBits( r ) & 1u) != 0u;
			if ( !touched )
			{
				var ll = LimbOf4( 2 ); var rl = LimbOf4( Ki0 );
				bool feet = BrTouching( r, ll.p3 ) || BrTouching( r, rl.p3 );
				bool rest = BrTouching( r, ll.p2 ) || BrTouching( r, rl.p2 ) || BrTouching( r, ll.p1 ) || BrTouching( r, rl.p1 ) || BrTouching( r, 0 );
				if ( feet && !rest ) roll = false;
			}
			if ( roll )
			{
				var rd = LoadRds( r );
				rd.asymmetrical_legs = Kv116; rd.forcemag = Kv116; rd.spin_when_in_air = true; rd.use_arm_to_slow_down = -Kv28;
				rd.asymmetry = 0f; rd.arm_reach_amount = Kv179; rd.leg_push = Kv60; rd.arm_reach_length = Kv119;
				rd.stiffness = Clamp( p.body_stiffness - Kv5, 1f, Kv30 );
				rd.asymmetrical_legs = Kv60 + Kv119 * CharRandom( r );
				StoreRds( r, rd );
				RdsActivate( r, c );
			}
			else
			{
				float k = p.body_stiffness;
				var cf = CfDefaults();
				cf.legs_stiffness = k * 0.5f; cf.torso_stiffness = k * Kv18; cf.arms_stiffness = k * Kv237;
				cf.forward_max_arm_offset = Kv140; cf.backwards_min_arm_offset = -Kv17; cf.z_axis_spin_reduction = 0f; cf.use_head_look = true;
				o.has_catch_fall = true; o.catch_fall = cf;
			}
		}
		if ( s.grabbed ) { StoreBr( r, s ); return o; }
		Vector3 oat, ovel; Vector4 orot;
		float speed = ObstacleFind( p.instance_index, out oat, out orot, out ovel ) ? ovel.Length : 0f;
		bool on0 = false, on1 = false;
		for ( int q = 0; q < 2; q++ )
		{
			int i = 1 - q;
			var l = LimbOf4( i );
			if ( BrTouching( r, l.p3 ) || BrTouching( r, l.p2 ) )
			{
				Vector3 at, n; int inst;
				if ( BrContact( r, i, out at, out n, out inst ) )
				{
					bool on = inst >= 0 && inst == p.instance_index;
					if ( i == 0 ) { s.contact0 = at; s.normal0 = n; on0 = on; } else { s.contact1 = at; s.normal1 = n; on1 = on; }
				}
			}
		}
		if ( (on0 || on1) && speed < p.max_grab_speed && !GrActive( r ) )
		{
			s.grabbed = true;
			var g = LoadGrParams( r );
			g.dont_let_go = p.grab_dont_let_go; g.grab_strength = p.grab_strength; g.grab_dist = p.grab_distance;
			g.reach_angle = p.grab_reach_angle; g.grab_hold_max_timer = p.grab_hold_timer; g.linegrab = false;
			g.use_left = on0; g.use_right = on1; g.instance = p.instance_index;
			StoreGrParams( r, g );
			GrPlace( r );
			var gs = LoadGr( r );
			if ( on0 ) { g.pos1 = GrToLocal( gs, s.contact0 ); g.normal_l = s.normal0; }
			if ( on1 ) { g.pos0 = GrToLocal( gs, s.contact1 ); g.normal_r = s.normal1; }
			StoreGrParams( r, g );
			StoreBr( r, s );
			GrActivate( r, c );
			return o;
		}
		StoreBr( r, s );
		return o;
	}

	/// <summary>Brace::stand: still on the feet; track the target, brace the arms, lean, crouch, look.</summary>
	void BrStand( int r, NmCtx c, BrParams p, ref BrState s, float dt, ref BrOut o )
	{
		var up = c.up;
		bool dbm = BalanceOn( r ) && DbmOn( r );
		var now = ObstacleWorld( p.pos, p.instance_index );
		s.tvel = (now - s.target) * (1f / dt);
		float len = s.tvel.Length;
		if ( len > Kv31 ) s.tvel *= Kv31 / len;
		s.target = now;
		var s2 = PPos( r, Ki104 );
		var rel = c.vel - s.tvel;
		float d = (s.target - s2).Length;
		var dir = VNorm( s.target - s2 );
		float close = Vector3.Dot( rel, dir );
		float pred = MathF.Max( -close * p.target_prediction_time + d, Kv78 );
		s.short_ = dir * -MathF.Min( MathF.Max( close * p.reach_absorbtion_time, d - p.brace_distance ), d - Kv24 );
		s.dist = MathF.Min( pred, (1f - 2f * dt) * s.dist + 2f * dt * pred );
		s.braced = s.dist < p.brace_distance + (s.braced ? Kv78 : 0f);
		if ( !s.braced ) { s.arm0 = false; s.arm1 = false; }
		else
		{
			var b = BrFlat( PartOf( r, Ki104 ).m.b, up );
			for ( int i = 0; i < 2; i++ )
			{
				float a = SafeAcos( Vector3.Dot( VNorm( BrFlat( s.target - JointPos( r, LimbOf4( i ).e1 ), up ) ), b ) );
				float x = i == 0 ? Kv238 - a : a - Kv17;
				bool arm = i == 0 ? s.arm0 : s.arm1;
				if ( !arm ) { if ( x > Kv60 && !CharBusy( r, i ) ) arm = true; }
				else if ( x < -Kv60 ) arm = false;
				if ( i == 0 ) s.arm0 = arm; else s.arm1 = arm;
			}
		}
		if ( s.braced && s.clock < p.behind_time && -Vector3.Dot( c.m.c, BrFlat( s.target - c.com, up ) ) < 0f ) { s.arm0 = false; s.arm1 = false; s.braced = false; }
		var lv = ((PPos( r, Ki81 ) - PPos( r, 0 )) * 0.5f + (PVel( r, Ki81 ) - PVel( r, 0 )) * Kv24) * 2f;
		float lean = Clamp( lv.Length - Kv9, 0f, 1f );
		if ( !s.arm0 ) BrGuard( r, p, 0, lv, lean );
		if ( !s.arm1 ) BrGuard( r, p, 1, lv, lean );
		if ( (s.arm1 && !s.arm0) || (!s.arm1 && s.arm0) ) { s.delay = 0f; s.pick = false; }
		if ( s.arm0 && s.arm1 && s.pick )
		{
			float dl = (s.target - JointPos( r, LimbOf4( 0 ).e3 )).Length;
			float dr = (s.target - JointPos( r, LimbOf4( 1 ).e3 )).Length;
			s.left_farther = dl > dr;
			s.delay = (float)(CharRandomBits( r ) & (uint)Ki196) * Kv239;
		}
		s.to = VNorm( s.target - c.com );
		if ( dbm ) { var pv = LoadPelvis( r ); pv.fixed_vel = true; pv.vel = s.to; StorePelvis( r, pv ); }
		BrSpine( r, ref s, dbm, dt );
		if ( s.braced )
		{
			if ( dbm ) { var m = LoadMisc( r ); m.leg_offset = -s.crouch; StoreMisc( r, m ); }
			s.pick = false;
			if ( p.leg_stiffness != s.legs )
			{
				if ( dbm ) { o.has_leg_stiffness = true; o.leg_stiffness = p.leg_stiffness; s.legs = p.leg_stiffness; }
			}
			BrBracedTick( r, c, p, ref s, dt );
		}
		else
		{
			s.delay = 0f; s.pick = true;
			BrDrawSides( r, ref s );
			if ( dbm ) { var m = LoadMisc( r ); m.leg_offset = 0f; StoreMisc( r, m ); }
			StDeactivate( r );
		}
		s.head_t -= dt;
		if ( s.head_t <= 0f )
		{
			s.head_t = (float)(CharRandomBits( r ) & (uint)Ki196) * Kv240 + Kv17;
			s.head_at = (CharRandomBits( r ) & 1u) != 0u;
		}
		var at = ObstacleWorld( p.pos, p.instance_index );
		bool behind = Vector3.Dot( c.m.c, VNorm( at - c.com ) ) > Kv74;
		var h = LoadHl( r );
		h.pos = s.head_at && s.braced && (s.arm0 || s.arm1) && !behind ? ObstacleWorld( p.pos * Kv241 + p.look * Kv235, p.instance_index ) : ObstacleWorld( p.look, p.instance_index );
		h.stiffness = p.body_stiffness - 1f;
		h.always_look = true;
		StoreHl( r, h );
	}

	/// <summary>Brace::guard: the arm that isn't bracing guards (raised by the lean).</summary>
	void BrGuard( int r, BrParams p, int i, Vector3 lv, float lean )
	{
		var l = LimbOf4( i );
		SetStiffnessMask( r, lean * Kv5 + Kv32, 1f, i == 0 ? MaskUl : MaskUr, -1f );
		var m = Eff3Of( r, l.e1 ).m;
		float a = Vector3.Dot( m.a, lv ) * Kv84;
		var side = (i == 0 ? m.c - m.b : m.c + m.b) * Kv229;
		float b = Vector3.Dot( side, lv ) * Kv84;
		float sn = MathF.Sin( a ), cs = MathF.Cos( a );
		float lift = -lean * 0.5f + (cs + Clamp( b, -Kv65, Kv65 ));
		var sl0 = EffLimits( l.e1, 0 ); var sl1 = EffLimits( l.e1, 1 ); var cl1 = EffLimits( l.e0, 1 );
		SetOpposeGravity( r, l.e1, lean );
		SetOpposeGravity( r, l.e0, lean );
		SetDesiredK( r, l.e1, 0, ((sl0.x + sl0.y) * 0.5f - sn) * lean );
		SetDesiredK( r, l.e1, 1, ((sl1.x + sl1.y) * 0.5f + lift) * lean + (1f - lean) * Kv60 );
		SetDesiredK( r, l.e1, 2, i == 0 ? 0f : -Kv78 );
		if ( i == 0 )
		{
			SetDesired( r, l.e0, new Vector3( 0f, ((cl1.x + cl1.y) * 0.5f + lift) * lean, 0f ) );
			SetDesired( r, l.e3, new Vector3( 0f, 0f, 0f ) );
			SetDesiredK( r, l.e2, 0, (1f - lean) * Kv74 + lean );
		}
		else
		{
			SetDesired( r, l.e0, new Vector3( 0f, 0f, 0f ) );
			SetDesiredK( r, l.e3, 2, 0f );
			SetDesiredK( r, l.e2, 0, ((1f - lean) + lean) * Kv20 );
		}
		if ( CharBusy( r, i ) ) EffSetStiffness( r, l.e3, p.body_stiffness, Kv12, -1f );
	}

	/// <summary>Brace::spine: the lean into the target, split across the spine, and the balancer's acceleration.</summary>
	void BrSpine( int r, ref BrState s, bool dbm, float dt )
	{
		float l1 = s.lean * Kv12, l2 = s.lean2;
		for ( int n = 0; n < 4; n++ )
		{
			int j = SpineJ( n );
			bool lo = n < 2;
			SetDesiredK( r, j, 0, lo ? 2f * l1 / Kv35 : l1 / Kv35 );
			SetDesiredK( r, j, 1, lo ? 0.5f * l2 : Kv17 * l2 );
		}
		float q = s.lean * Kv17;
		SetDesiredK( r, SpineJ( 0 ), 0, (s.split + Kv12) * q );
		SetDesiredK( r, SpineJ( 1 ), 0, (s.split + Kv12) * q );
		SetDesiredK( r, SpineJ( 2 ), 0, (Kv12 - s.split) * q );
		SetDesiredK( r, SpineJ( Ki0 ), 0, (Kv12 - s.split) * q );
		if ( dbm ) { var m = LoadMisc( r ); m.acc = s.lean * -Kv242; StoreMisc( r, m ); }
		s.lean /= dt * Kv243 + 1f;
	}

	/// <summary>Brace::braced_tick: the spine twists toward the target with both arms out, the lean, the reach.</summary>
	void BrBracedTick( int r, NmCtx c, BrParams p, ref BrState s, float dt )
	{
		var up = c.up;
		var st = LoadSt( r ); st.pos = s.target; st.vel = s.tvel; StoreSt( r, st );
		var d = c.com - s.target;
		var away = VNorm( up * -Vector3.Dot( up, d ) + d );
		float h = Vector3.Dot( up, PPos( r, Ki81 ) ) - Vector3.Dot( up, s.target );
		s.lean = (h * s.scale) * Vector3.Dot( c.m.c, away ) + Kv60;
		if ( s.arm0 && s.arm1 )
		{
			st = LoadSt( r ); st.stiffness = p.body_stiffness; st.arms = false; StoreSt( r, st );
			StActivate( r );
		}
		else StDeactivate( r );
		BrReachArms( r, c, p, ref s, LoadSt( r ).twisting, dt );
	}

	/// <summary>Brace::reach_arms: the bracing arms reach for the target (IK), the wrists meet the surface.</summary>
	void BrReachArms( int r, NmCtx c, BrParams p, ref BrState s, bool twisting, float dt )
	{
		var up = c.up;
		var s2 = PartOf( r, Ki104 );
		var rr = s.target + s.short_ - s2.m.d;
		var side = VNorm( Vector3.Cross( s.target - s2.m.d, up ) );
		var r2 = rr + Vector3.Cross( rr, s2.w ) * Kv78;
		var bas = s2.m.d + VNorm( r2 ) * rr.Length;
		float yaw = 0f, sense = 1f, most = Kv132;
		if ( !twisting && s.arm0 && s.arm1 ) { yaw = 1f; sense = -1f; most = Kv8; }
		if ( !(s.arm0 && s.arm1) ) sense = 0f;
		for ( int i = 0; i < 2; i++ )
		{
			if ( !(i == 0 ? s.arm0 : s.arm1) ) continue;
			bool wait = i == 0 ? s.left_farther : !s.left_farther;
			if ( s.delay >= 0f && wait && !CharBusy( r, 1 - i ) ) continue;
			var l = LimbOf4( i );
			float k = p.body_stiffness;
			SetStiffnessMask( r, k, 1f, i == 0 ? MaskUl : MaskUr, -1f );
			EffSetStiffness( r, l.e2, k, Kv18, -1f );
			EffSetStiffness( r, l.e3, k - 1f, Kv13, -1f );
			float off = i == 0 ? s.side0 * -sense * 0.5f : s.side1 * sense;
			var at = JointPos( r, l.e1 );
			var d = bas + side * off - at;
			float pad = BrTouching( r, l.p3 ) ? 0f : Kv68;
			var t = at + VNorm( d ) * MathF.Min( d.Length + pad, most );
			if ( i == 0 ) s.reach0 = t; else s.reach1 = t;
			var vel = PVel( r, l.p0 );
			float handSide = i == 0 ? 1f : -1f;
			LimbIk( r, l.e1, l.e2, l.p0, l.p3, t, yaw, 1f, handSide, 1f, vel, false, 0f, 0f );
			CfClavFollow( r, l.e0, l.e1 );
			SetDesired( r, l.e3, new Vector3( Kv116, -Kv116, 1f ) );
			var hand = PPos( r, l.p3 );
			if ( !BrTouching( r, l.p3 ) && !BrTouching( r, l.p2 ) )
			{
				if ( (hand - s.target).Length < 0.5f )
				{
					s.normal0 = VNorm( hand - s.target );
					BrWrist( r, l, s.normal0, handSide );
				}
			}
			else
			{
				Vector3 pt, n; int inst;
				if ( BrContact( r, i, out pt, out n, out inst ) )
				{
					if ( i == 0 ) { s.normal0 = n; } else { s.normal1 = n; }
					BrWrist( r, l, n, handSide );
					if ( i == 0 ) { s.contact0 = pt; s.reach0 = pt; s.on_target0 = inst == p.instance_index; }
					else { s.contact1 = pt; s.reach1 = pt; s.on_target1 = inst == p.instance_index; }
				}
			}
		}
		if ( s.arm0 && s.delay >= 0f && s.left_farther ) s.delay -= dt;
		if ( s.delay >= 0f && !s.left_farther ) s.delay -= dt;
	}
}
