// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmhl.rs: headLook, the neck and head aiming the eyes at a point;
// nm.rs: Agent::head_look, the agent's head_look list, walk_actives; nmbb.rs: own, from_own, to_own), a
// reconstruction of GTA IV's Euphoria, ported to the GPU. See docs/ragdoll-port.md.

/// <summary>nmhl::HeadLook.</summary>
public struct HeadLookState
{
	public Vector3 pos, vel, local;
	public float stiffness, damping, cone, len;
	public bool active, visible, always_look, always_eyes_horizontal, has_local;
}

public sealed partial class RagdollBrain
{
	// the part indices nmhl / nmcf / nmshot / nmfl name (kv.map kind-0 records): SPINE3 the chest, NECK_PART, HEAD
	const int PartChest = Ki81, PartNeck = Ki113, PartHead = Ki55;

	const int HlSlots = 8;
	/// <summary>Per ragdoll: 0 pos, stiffness; 1 vel, damping; 2 active, visible, always_look, always_eyes_horizontal;
	/// 3 cone, len, has_local; 4 local; 5 the Agent's head_look entry (pos, time left); 6 x entry present, y
	/// Agent.shot_look, z Agent.bb_on (bodyBalance was on last think); 7 a headLook message's velocity waiting for its MsgHeadLook (xyz, w present).</summary>
	[Buffer( MaxRagdolls * HlSlots )] public Vector4[] HlStore;
	Vector4 HLS( int r, int k ) => HlStore[r * HlSlots + k];
	void SetHLS( int r, int k, Vector4 v ) { HlStore[r * HlSlots + k] = v; }

	HeadLookState LoadHl( int r )
	{
		HeadLookState h;
		var a = HLS( r, 0 ); h.pos = a.xyz; h.stiffness = a.w;
		a = HLS( r, 1 ); h.vel = a.xyz; h.damping = a.w;
		a = HLS( r, 2 ); h.active = On( a.x ); h.visible = On( a.y ); h.always_look = On( a.z ); h.always_eyes_horizontal = On( a.w );
		a = HLS( r, 3 ); h.cone = a.x; h.len = a.y; h.has_local = On( a.z );
		h.local = HLS( r, 4 ).xyz;
		return h;
	}
	void StoreHl( int r, HeadLookState h )
	{
		SetHLS( r, 0, new Vector4( h.pos, h.stiffness ) );
		SetHLS( r, 1, new Vector4( h.vel, h.damping ) );
		SetHLS( r, 2, new Vector4( B( h.active ), B( h.visible ), B( h.always_look ), B( h.always_eyes_horizontal ) ) );
		SetHLS( r, 3, new Vector4( h.cone, h.len, B( h.has_local ), 0f ) );
		SetHLS( r, 4, new Vector4( h.local, 0f ) );
	}
	bool HlActive( int r ) => On( HLS( r, 2 ).x );

	/// <summary>HeadLook::default (stiffness kv31, damping 1, eyes horizontal).</summary>
	void HlReset( int r )
	{
		HeadLookState h;
		h.pos = new Vector3( 0f, 0f, 0f ); h.vel = h.pos; h.local = h.pos;
		h.stiffness = Kv31; h.damping = 1f; h.cone = 0f; h.len = 0f;
		h.active = false; h.visible = false; h.always_look = false; h.always_eyes_horizontal = true; h.has_local = false;
		StoreHl( r, h );
	}

	/// <summary>HeadLook::activate: the cone (60 degrees), the head's distance from the chest, the neck's stiffness.</summary>
	void HlActivate( int r )
	{
		var h = LoadHl( r );
		if ( h.active ) return;
		h.active = true;
		h.cone = 1.04719755f;
		h.visible = false;
		h.len = (HlAt( r, PartHead ) - HlAt( r, PartChest )).Length;
		StoreHl( r, h );
		SetStiffnessMask( r, h.stiffness, h.damping, MaskUn, -1f );
	}

	/// <summary>HeadLook::deactivate.</summary>
	void HlDeactivate( int r )
	{
		if ( HlActive( r ) ) HlReset( r );
	}

	/// <summary>Body::at: a part's link origin.</summary>
	Vector3 HlAt( int r, int k ) => PartOf( r, k ).m.d;

	/// <summary>nmhl::split: an angle shared between the neck and the head by their ranges.</summary>
	static Vector2 HlSplit( float x, float a, float b, float c, float d )
	{
		float l = 1f / (a + c), h = 1f / (b + d);
		return x >= 0f ? new Vector2( h * b * x, h * d * x ) : new Vector2( l * a * x, l * c * x );
	}
	static float HlSign( float x ) => x < 0f ? -1f : 1f;

	/// <summary>HeadLook::tick: the eyes' direction from the chest (velocity-led target), whether it's in view, the twist
	/// beyond the neck's range pushed into the spine, the eyes level, and the neck and head angles that point them.</summary>
	void HlTick( int r )
	{
		var hs = LoadHl( r );
		if ( !hs.active ) return;
		if ( hs.has_local )
		{
			Vector3 at, av;
			HlFromOwn( r, hs.local, out at, out av );
			hs.pos = at; hs.vel = av;
		}
		SetStiffnessMask( r, hs.stiffness, hs.damping, MaskUn, -1f );
		int neck = Neck0, head = Neck1;
		float strength = (Strength( r, head ) + Strength( r, neck )) * 0.5f;
		float damping = (Damping( r, head ) + Damping( r, neck )) * Kv17;
		var sp = PartOf( r, PartChest );
		var m = sp.m;
		var q = RotvecQuat( m.b * -Kv521 );
		var a = QRot( q, m.a ); var c = QRot( q, m.c );
		var h = a * hs.len + HlAt( r, PartChest );
		var t = ((Vector3.Cross( hs.pos - m.d, sp.w ) - sp.v) + hs.vel) * (damping / strength) + hs.pos;
		var dir = VNorm( t - m.d );
		float x = Vector3.Dot( dir, a );
		float kc = x > 0f ? 1.57079633f - hs.cone : hs.cone - 1.57079633f;
		hs.visible = Vector3.Dot( c, dir ) < MathF.Cos( kc * x + hs.cone );
		if ( !hs.visible && !hs.always_look ) { StoreHl( r, hs ); return; }
		var n = VNorm( (t - h) * -1f );
		var p = VNorm( Vector3.Cross( Vector3.Cross( a, n ), a ) );
		float tw = SafeAcos( Vector3.Dot( p, c ) );
		float max = (CharLimit( neck, Ki2 ) + CharLimit( head, Ki2 )) * Kv136;
		float over = 0f;
		if ( tw > max )
		{
			over = max - tw;
			if ( Vector3.Dot( m.b, p ) < 0f ) over *= -1f;
			n = QRot( QAxis( a, -over ), n );
		}
		var up = CharUp( r );
		float ua = Vector3.Dot( up, a );
		Vector3 s;
		if ( ua * ua <= Kv17 && !hs.always_eyes_horizontal ) s = Vector3.Cross( a, n );
		else if ( MathF.Abs( Vector3.Dot( up, n ) ) < Kv28 ) s = Vector3.Cross( up, n );
		else
		{
			// (Vec3::ONE - up) * head.a in Delirium's axes (x = x, y = -z, z = y): (1 - u.x, 1 - u.y, 1 + u.z) in the chart's
			var ha = PartOf( r, PartHead ).m.a;
			s = new Vector3( (1f - up.x) * ha.x, (1f - up.y) * ha.y, (1f + up.z) * ha.z );
		}
		s = VNorm( s );
		var w = VNorm( Vector3.Cross( n, s ) );
		var rq = RotvecQuat( VNorm( Vector3.Cross( w, a ) ) * SafeAcos( Vector3.Dot( w, a ) ) );
		var n2 = VNorm( QRot( rq, n ) );
		float twist = SafeAcos( Vector3.Dot( n2, c ) ) * HlSign( -Vector3.Dot( n2, m.b ) );
		var u1 = VNorm( -Vector3.Cross( Vector3.Cross( w, m.b ), m.b ) );
		float lean1 = SafeAcos( Vector3.Dot( u1, a ) ) * HlSign( -Vector3.Dot( u1, c ) );
		var u2 = VNorm( -Vector3.Cross( Vector3.Cross( w, c ), c ) );
		float lean2 = SafeAcos( Vector3.Dot( u2, a ) ) * HlSign( Vector3.Dot( u2, m.b ) );
		int s2 = SpineJ( 2 ), s3 = SpineJ( Ki0 );
		float x3 = over * Kv8 + DesiredK( r, s3, 2 );
		SetDesiredK( r, s3, 2, MathF.Min( MathF.Max( x3, CharLimit( s3, Ki1 ) * Kv522 ), CharLimit( s3, Ki2 ) * Kv522 ) );
		float x2 = over * Kv140 + DesiredK( r, s2, 2 );
		SetDesiredK( r, s2, 2, MathF.Min( MathF.Max( x2, CharLimit( s2, Ki1 ) * Kv522 ), CharLimit( s2, Ki2 ) * Kv522 ) );
		for ( int e = 0; e < 3; e++ )
		{
			int axis = e == 0 ? 2 : (e == 1 ? 0 : 1);
			float xe = e == 0 ? twist : (e == 1 ? lean1 : lean2);
			int lo = e == 0 ? Ki1 : (e == 1 ? 0 : 2);
			int hi = e == 0 ? Ki2 : (e == 1 ? 1 : Ki0);
			var sh = HlSplit( xe, CharLimit( neck, lo ), CharLimit( neck, hi ), CharLimit( head, lo ), CharLimit( head, hi ) );
			SetDesiredK( r, neck, axis, Clamp( sh.x, -Kv137, Kv137 ) );
			SetDesiredK( r, head, axis, Clamp( sh.y, -Kv137, Kv137 ) );
		}
		StoreHl( r, hs );
	}

	// ---- nmbb::own / from_own / to_own: the instance frame (the pelvis's rage_link, the "V" frame: a = right, b = up,
	// c = back) at the pelvis. The reference adds and removes the asset's cg between the two; it cancels.
	M34 HlOwn( int r )
	{
		var s = PartOf( r, 0 ).m;
		M34 o;
		o.a = -s.b; o.b = s.a; o.c = s.c; o.d = PPos( r, 0 );
		return o;
	}
	/// <summary>nmbb::from_own: an instance-space point to the world, with the pelvis's velocity there.</summary>
	void HlFromOwn( int r, Vector3 x, out Vector3 at, out Vector3 vel )
	{
		var o = HlOwn( r );
		at = MPoint( o, x );
		var rr = at - o.d;
		vel = PVel( r, 0 ) + Vector3.Cross( PAng( r, 0 ), rr );
	}
	/// <summary>nmbb::to_own: a world point in the instance frame.</summary>
	Vector3 HlToOwn( int r, Vector3 at ) => MLocal( HlOwn( r ), at - HlOwn( r ).d );

	// ---- the Agent's head_look list (nm.rs: Vec<(pos, time left)>, at most one entry) and Agent::head_look -----------
	void AgentHeadLookSet( int r, Vector3 pos, float time ) { SetHLS( r, 5, new Vector4( pos, time ) ); var f = HLS( r, 6 ); f.x = 1f; SetHLS( r, 6, f ); }
	void AgentHeadLookClear( int r ) { var f = HLS( r, 6 ); f.x = 0f; SetHLS( r, 6, f ); }
	bool AgentHeadLookFirst( int r, out Vector3 pos ) { pos = HLS( r, 5 ).xyz; return On( HLS( r, 6 ).x ); }
	bool AgentShotLook( int r ) => On( HLS( r, 6 ).y );
	void SetAgentShotLook( int r, bool on ) { var f = HLS( r, 6 ); f.y = B( on ); SetHLS( r, 6, f ); }

	/// <summary>Agent::head_look: a look (pos, vel) held until stopped, or none (stop). The head looks at once unless a
	/// behaviour owns it (catchFall with its head look, flinch, grab, brace, highFall).</summary>
	void AgentHeadLook( int r, bool on, Vector3 pos, Vector3 vel, float stiffness, float damping, bool alwaysLook, bool alwaysEyesHorizontal )
	{
		if ( !on )
		{
			AgentHeadLookClear( r );
			HlDeactivate( r );
			return;
		}
		AgentHeadLookSet( r, pos, 3.40282347e38f );
		var h = LoadHl( r );
		h.vel = vel; h.stiffness = stiffness; h.damping = damping; h.always_look = alwaysLook; h.always_eyes_horizontal = alwaysEyesHorizontal;
		StoreHl( r, h );
		bool owned = CfUsesHeadLook( r ) || FlActive( r ) || GrActive( r ) || BrActive( r ) || HfActive( r );
		if ( !owned )
		{
			h = LoadHl( r ); h.pos = pos; StoreHl( r, h );
			HlActivate( r );
		}
	}

	/// <summary>Agent::update_params("headLook"): a headLook message without start updates the head look in place
	/// (the list keeps looking, at the new point, when it was).</summary>
	void HeadLookUpdate( int r, Vector3 pos, Vector3 vel, float stiffness, float damping, bool alwaysLook, bool alwaysEyesHorizontal )
	{
		var h = LoadHl( r );
		h.pos = pos; h.vel = vel; h.stiffness = stiffness; h.damping = damping;
		h.always_look = alwaysLook; h.always_eyes_horizontal = alwaysEyesHorizontal;
		StoreHl( r, h );
		Vector3 was;
		if ( AgentHeadLookFirst( r, out was ) ) AgentHeadLookSet( r, pos, 3.40282347e38f );
	}
	/// <summary>The head look's state on a new agent.</summary>
	void HlNew( int r )
	{
		HlReset( r );
		for ( int k = 5; k < HlSlots; k++ ) SetHLS( r, k, new Vector4( 0f, 0f, 0f, 0f ) );
	}

	/// <summary>nm.rs walk_actives!: the behaviours active now, one bit each (W_TWIST, W_CF, W_RU, W_RDS, W_PD, W_AW,
	/// W_GR, W_HEAD).</summary>
	int WalkActives( int r )
	{
		int w = 0;
		if ( StActive( r ) ) w |= 1 << Ki2;
		if ( CfActive( r ) ) w |= 1 << Ki6;
		if ( RuActive( r ) ) w |= 1 << Ki22;
		if ( RdsActive( r ) ) w |= 1 << Ki113;
		if ( PdActive( r ) ) w |= 1 << Ki114;
		if ( AwActive( r ) ) w |= 1 << Ki56;
		if ( GrActive( r ) ) w |= 1 << Ki189;
		if ( HlActive( r ) ) w |= 1 << Ki54;
		return w;
	}
	const int WTwist = 1 << Ki2, WCf = 1 << Ki6, WRu = 1 << Ki22, WRds = 1 << Ki113, WPd = 1 << Ki114, WAw = 1 << Ki56, WGr = 1 << Ki189, WHead = 1 << Ki54;
}
