// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmfow.rs: fallOverWall), a reconstruction of GTA IV's Euphoria,
// ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>nmfow::FallOverWallParams.</summary>
public struct FowParams
{
	public Vector3 fall_over_point, fall_over_edge;
	public float damping, body_stiffness, mag_of_force, max_time, min_up, max_distance_from_pel_to_hit_point, twist_min, twist_max;
	public bool use_specified_point;
}

/// <summary>nmfow::FallOverWall's own state.</summary>
public struct FowState
{
	public Vector3 edge, at;
	public float t, vb, vu, split, force;
	public bool found, side, active;
}

public sealed partial class RagdollBrain
{
	// Store layout: float slots 0..14 the message layout (see GbMsgDefault), then edge/t, at/vb, vu/split/force/flags.
	const int FowSlots = 7;
	[Buffer( MaxRagdolls * FowSlots )] public Vector4[] FowStore;
	FowParams LoadFowParams( int r )
	{
		FowParams p;
		var a = FowStore[r * FowSlots]; p.fall_over_point = a.xyz; float ex = a.w;
		a = FowStore[r * FowSlots + 1]; p.fall_over_edge = new Vector3( ex, a.x, a.y ); p.damping = a.z; p.body_stiffness = a.w;
		a = FowStore[r * FowSlots + 2]; p.mag_of_force = a.x; p.max_time = a.y; p.min_up = a.z; p.max_distance_from_pel_to_hit_point = a.w;
		a = FowStore[r * FowSlots + 3]; p.twist_min = a.x; p.twist_max = a.y; p.use_specified_point = On( a.z );
		return p;
	}
	void StoreFowParams( int r, FowParams p )
	{
		FowStore[r * FowSlots] = new Vector4( p.fall_over_point, p.fall_over_edge.x );
		FowStore[r * FowSlots + 1] = new Vector4( p.fall_over_edge.y, p.fall_over_edge.z, p.damping, p.body_stiffness );
		FowStore[r * FowSlots + 2] = new Vector4( p.mag_of_force, p.max_time, p.min_up, p.max_distance_from_pel_to_hit_point );
		FowStore[r * FowSlots + 3] = new Vector4( p.twist_min, p.twist_max, B( p.use_specified_point ), 0f );
	}
	/// <summary>FallOverWallParams::default.</summary>
	static FowParams FowDefaults()
	{
		FowParams p;
		p.fall_over_point = new Vector3( 0f, 0f, 0f ); p.fall_over_edge = p.fall_over_point; p.damping = 0.5f; p.body_stiffness = Kv137;
		p.mag_of_force = Kv24; p.max_time = 1f; p.min_up = -Kv60; p.max_distance_from_pel_to_hit_point = Kv17;
		p.twist_min = Kv38; p.twist_max = Kv503; p.use_specified_point = false;
		return p;
	}
	/// <summary>FallOverWallParams::body_twist.</summary>
	static void FowBodyTwist( float t, out float lo, out float hi )
	{
		float k = Clamp( t, 0f, 1f );
		lo = k * Kv503; hi = k * Kv195;
	}
	FowState LoadFow( int r )
	{
		FowState s;
		var a = FowStore[r * FowSlots + 4]; s.edge = a.xyz; s.t = a.w;
		a = FowStore[r * FowSlots + 5]; s.at = a.xyz; s.vb = a.w;
		a = FowStore[r * FowSlots + 6]; s.vu = a.x; s.split = a.y; s.force = a.z; int f = (int)MathF.Round( a.w );
		s.found = (f & 1) != 0; s.side = (f & 2) != 0; s.active = (f & 4) != 0;
		return s;
	}
	void StoreFow( int r, FowState s )
	{
		FowStore[r * FowSlots + 4] = new Vector4( s.edge, s.t );
		FowStore[r * FowSlots + 5] = new Vector4( s.at, s.vb );
		FowStore[r * FowSlots + 6] = new Vector4( s.vu, s.split, s.force, (float)((s.found ? 1 : 0) | (s.side ? 2 : 0) | (s.active ? 4 : 0)) );
	}
	/// <summary>FallOverWall::default's state (the params are kept: FallOverWall::init).</summary>
	static FowState FowZero()
	{
		FowState s;
		s.edge = new Vector3( 0f, 0f, 0f ); s.at = s.edge; s.t = 0f; s.vb = 0f; s.vu = 0f; s.split = 0f; s.force = Kv48;
		s.found = false; s.side = false; s.active = false;
		return s;
	}
	void FowReset( int r ) { StoreFowParams( r, FowDefaults() ); StoreFow( r, FowZero() ); }
	bool FowActive( int r ) => LoadFow( r ).active;

	/// <summary>FallOverWall::activate.</summary>
	void FowActivate( int r ) { var s = LoadFow( r ); s.active = true; StoreFow( r, s ); }
	/// <summary>FallOverWall::deactivate (init: the params stay).</summary>
	void FowDeactivate( int r ) { if ( LoadFow( r ).active ) StoreFow( r, FowZero() ); }

	/// <summary>FallOverWall::push_force: the push that rolls a part over the edge (Delirium's z is the chart's up).</summary>
	bool FowPushForce( FowParams p, FowState s, Vector3 pos, float mk, float mass, float scale, out Vector3 force )
	{
		var d = pos - s.at;
		var dir = Vector3.Cross( s.edge, VNorm( d ) );
		if ( dir.y < 0f ) dir.y = 0f;
		float f = Clamp( mk / mass * s.force * p.mag_of_force, -Kv504, Kv504 ) * scale * Kv103;
		force = dir * f;
		return MathF.Sqrt( d.z * d.z + d.x * d.x ) < p.max_distance_from_pel_to_hit_point * 2f && d.y > 0f;
	}
	void FowPush( int r, FowParams p, FowState s, int k, float mass, float scale )
	{
		Vector3 f;
		if ( FowPushForce( p, s, PPos( r, k ), PartMass( k ), mass, scale, out f ) ) OutForce( r, k, f );
	}

	/// <summary>FallOverWall::tick: find the wall (contacts, or the given point), then roll the body over its edge.</summary>
	bool FowTick( int r, NmCtx c, float dt )
	{
		var s = LoadFow( r );
		if ( !s.active ) return false;
		var p = LoadFowParams( r );
		var up = c.up;
		var pel = PPos( r, 0 );
		int sp0 = JointChild( SpineJ( 0 ) ), sp1 = JointChild( SpineJ( 1 ) ), sp2 = JointChild( SpineJ( 2 ) ), sp3 = JointChild( SpineJ( 3 ) );
		if ( s.found ) s.t += dt;
		else
		{
			if ( !p.use_specified_point )
			{
				var normal = new Vector3( 0f, 0f, 0f );
				for ( int q = 0; q < 3 && !s.found; q++ )
				{
					int k = q == 0 ? 0 : (q == 1 ? sp0 : sp1);
					if ( DollCollided( r, k ) )
					{
						Vector3 pt, n; int inst;
						if ( DollHit( r, k, out pt, out n, out inst ) ) normal = n;
						s.found = true;
					}
				}
				var l0 = LimbOf4( 0 ); var l1 = LimbOf4( 1 ); var l2 = LimbOf4( 2 ); var l3 = LimbOf4( Ki0 );
				for ( int q = 0; q < 6; q++ )
				{
					if ( s.found ) break;
					int k = q == 0 ? l2.p1 : (q == 1 ? l3.p1 : (q == 2 ? l1.p2 : (q == 3 ? l0.p2 : (q == 4 ? l0.p3 : l1.p3))));
					bool flat = q < 2;
					if ( DollCollided( r, k ) )
					{
						Vector3 pt, n; int inst;
						if ( DollHit( r, k, out pt, out n, out inst ) )
						{
							normal = n;
							var d = pel - pt;
							bool near = flat ? MathF.Sqrt( d.x * d.x + d.z * d.z ) < p.max_distance_from_pel_to_hit_point && d.y < Kv116 : d.Length < p.max_distance_from_pel_to_hit_point;
							if ( near ) s.found = true;
						}
					}
				}
				s.at = PPos( r, sp1 );
				if ( s.found )
				{
					var fl = PPos( r, l2.p3 ) - pel; var fr = PPos( r, l3.p3 ) - pel;
					bool f0 = (up * Vector3.Dot( up, fl )).Length > 0.5f, f1 = (up * Vector3.Dot( up, fr )).Length > 0.5f;
					if ( f0 && f1 && MathF.Abs( Vector3.Dot( up, normal ) ) < Kv74 )
					{
						s.edge = VNorm( Vector3.Cross( normal, up ) );
						var pm = PartOf( r, 0 ).m; var v = VNorm( c.vel );
						s.vb = Vector3.Dot( v, pm.c ); s.vu = Vector3.Dot( v, pm.b );
					}
					else s.found = false;
				}
			}
			else if ( (pel - p.fall_over_point).Length < p.max_distance_from_pel_to_hit_point )
			{
				s.found = true;
				s.at = p.fall_over_point;
				s.edge = VNorm( p.fall_over_edge );
				s.force *= 1f / Kv201;
				var dpa = pel - s.at; float dl = dpa.Length;
				var dpn = dl > 0f ? dpa / dl : new Vector3( 0f, 0f, 0f );
				if ( Vector3.Dot( Vector3.Cross( dpn, s.edge ), up ) > 0f ) s.force = -s.force;
			}
			if ( s.found )
			{
				SetStiffnessMask( r, p.body_stiffness, p.damping, MaskFb, -1f );
				s.split = (float)(CharRandomBits( r ) & (uint)Ki196) * Kv505 - Kv60;
				s.side = (CharRandomBits( r ) & 1u) != 0u;
			}
		}
		if ( !s.found ) { StoreFow( r, s ); return false; }
		float tip = Vector3.Dot( c.m.b, up );
		if ( tip < p.min_up || s.t > p.max_time )
		{
			GbSend( r, FbFallOverWallSuccess );
			StoreFow( r, FowZero() );
			return true;
		}
		float a = 3.14159265f - Kv24;
		float sn = MathF.Sin( a ), co = MathF.Cos( a );
		for ( int i = 0; i < 2; i++ )
		{
			var l = LimbOf4( i );
			float elbow = i == 0 ? Kv506 : Kv507;
			var cl = i == 0 ? new Vector2( sn * Kv119 - Kv60, co - 0.5f ) : new Vector2( sn * Kv508 - Kv145, co - Kv74 );
			var sh = i == 0 ? new Vector3( sn * 0.5f, co * Kv12, sn * -Kv33 - 1f ) : new Vector3( sn * Kv116, co * Kv491, sn * -Kv509 - Kv138 );
			SetDesiredK( r, l.e2, 0, elbow );
			SetDesiredK( r, l.e0, 0, cl.x ); SetDesiredK( r, l.e0, 1, cl.y );
			SetDesired( r, l.e1, sh );
		}
		CtxSpineLean( r, s.vb * -Kv5, s.vu * Kv84 );
		var pmm = PartOf( r, 0 ).m;
		var lift = pmm.a * -Clamp( -((1f - MathF.Abs( tip )) * Kv80 - Kv20), 0f, 1f );
		for ( int q = 0; q < 2; q++ )
		{
			var l = LimbOf4( q == 0 ? 2 : Ki0 );
			float side = q == 0 ? 1f : -1f;
			if ( !DollCollided( r, l.p3 ) )
			{
				var t = JointPos( r, l.e1 ) + lift;
				LimbIk( r, l.e1, l.e2, l.p0, l.p3, t, 0f, 1f, side, -1f, new Vector3( 0f, 0f, 0f ), false, 0f, 0f );
			}
		}
		float mass = BodyMass();
		int nk0 = JointChild( Neck0 ), nk1 = JointChild( Neck1 );
		var a0 = LimbOf4( 0 ); var a1 = LimbOf4( 1 ); var g2 = LimbOf4( 2 ); var g3 = LimbOf4( Ki0 );
		FowPush( r, p, s, 0, mass, 1f );
		FowPush( r, p, s, sp0, mass, 1f );
		FowPush( r, p, s, sp1, mass, Kv28 );
		FowPush( r, p, s, sp2, mass, Kv20 );
		FowPush( r, p, s, sp3, mass, Kv18 );
		FowPush( r, p, s, nk0, mass, 0.5f );
		FowPush( r, p, s, nk1, mass, Kv17 );
		FowPush( r, p, s, a0.p1, mass, Kv119 );
		FowPush( r, p, s, a1.p1, mass, Kv116 );
		FowPush( r, p, s, a0.p0, mass, Kv20 );
		FowPush( r, p, s, a1.p0, mass, Kv119 );
		FowPush( r, p, s, g2.p1, mass, 1f + s.split );
		FowPush( r, p, s, g3.p1, mass, 1f - s.split );
		var d2 = VNorm( JointPos( r, SpineJ( Ki0 ) ) - JointPos( r, SpineJ( 0 ) ) );
		if ( s.side ) d2 = -d2;
		float rr = (float)(CharRandomBits( r ) & (uint)Ki196) * Kv230;
		float k2 = p.twist_min + (p.twist_max - p.twist_min) * rr;
		OutTorque( r, sp0, d2 * k2 );
		OutTorque( r, sp1, d2 * k2 );
		OutTorque( r, sp2, d2 * k2 * Kv119 );
		OutTorque( r, sp3, d2 * k2 * Kv119 );
		StoreFow( r, s );
		return false;
	}
}
