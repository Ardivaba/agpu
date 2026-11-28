// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmst.rs: spineTwist, the spine turning toward a point), a
// reconstruction of GTA IV's Euphoria, ported to the GPU. See docs/ragdoll-port.md.

/// <summary>nmst::SpineTwist's public fields (range, sum and inv live in their own slots).</summary>
public struct SpineTwistState
{
	public Vector3 pos, vel;
	public float stiffness, twist;
	public bool active, arms, always, twisting;
}

public sealed partial class RagdollBrain
{
	const int StSlots = 6;
	/// <summary>Per ragdoll: 0 pos, stiffness; 1 vel, twist; 2 active, arms, always, twisting; 3 range[0], range[1]
	/// (lo, hi); 4 range[2], range[3]; 5 sum (lo, hi), inv (lo, hi).</summary>
	[Buffer( MaxRagdolls * StSlots )] public Vector4[] StStore;
	Vector4 STS( int r, int k ) => StStore[r * StSlots + k];
	void SetSTS( int r, int k, Vector4 v ) { StStore[r * StSlots + k] = v; }

	SpineTwistState LoadSt( int r )
	{
		SpineTwistState s;
		var a = STS( r, 0 ); s.pos = a.xyz; s.stiffness = a.w;
		a = STS( r, 1 ); s.vel = a.xyz; s.twist = a.w;
		a = STS( r, 2 ); s.active = On( a.x ); s.arms = On( a.y ); s.always = On( a.z ); s.twisting = On( a.w );
		return s;
	}
	void StoreSt( int r, SpineTwistState s )
	{
		SetSTS( r, 0, new Vector4( s.pos, s.stiffness ) );
		SetSTS( r, 1, new Vector4( s.vel, s.twist ) );
		SetSTS( r, 2, new Vector4( B( s.active ), B( s.arms ), B( s.always ), B( s.twisting ) ) );
	}
	bool StActive( int r ) => On( STS( r, 2 ).x );
	/// <summary>The spine joint k's twist range (x lo, y hi) as activate() scaled it.</summary>
	Vector2 StRange( int r, int k ) { var a = STS( r, k < 2 ? 3 : 4 ); return (k & 1) == 0 ? a.xy : a.zw; }

	/// <summary>SpineTwist::default.</summary>
	void StReset( int r )
	{
		SetSTS( r, 0, new Vector4( 0f, 0f, 0f, Kv21 ) );
		for ( int k = 1; k < StSlots; k++ ) SetSTS( r, k, new Vector4( 0f, 0f, 0f, 0f ) );
	}

	/// <summary>Character::limits(j)[i]: the six (lo, hi) values of lean1, lean2, twist in effector space.</summary>
	float CharLimit( int j, int i ) { var l = EffLimits( j, i >> 1 ); return (i & 1) == 0 ? l.x : l.y; }

	/// <summary>SpineTwist::activate: each spine joint's twist range (the first scaled by kv522, the rest by kv140 + 1),
	/// their sums, and the spine at the twist's stiffness.</summary>
	void StActivate( int r )
	{
		var s = LoadSt( r );
		if ( s.active ) return;
		s.active = true; s.twist = 0f; s.twisting = true;
		float[] lo = new float[4];
		float[] hi = new float[4];
		for ( int k = 0; k < 4; k++ )
		{
			int j = SpineJ( k );
			float f = k == 0 ? Kv522 : Kv140 + 1f;
			lo[k] = CharLimit( j, Ki1 ) * f; hi[k] = CharLimit( j, Ki2 ) * f;
		}
		float sum0 = ((lo[2] + lo[1]) + lo[0]) + lo[Ki0];
		float sum1 = ((hi[Ki0] + hi[2]) + hi[1]) + hi[0];
		SetSTS( r, 3, new Vector4( lo[0], hi[0], lo[1], hi[1] ) );
		SetSTS( r, 4, new Vector4( lo[2], hi[2], lo[3], hi[3] ) );
		SetSTS( r, 5, new Vector4( sum0, sum1, 1f / sum0, 1f / sum1 ) );
		StoreSt( r, s );
		SetStiffnessMask( r, s.stiffness, 2f, MaskUs, -1f );
	}

	/// <summary>SpineTwist::deactivate.</summary>
	void StDeactivate( int r )
	{
		if ( StActive( r ) ) StReset( r );
	}

	/// <summary>SpineTwist::tick: the twist toward the (velocity-led) target about the pelvis, shared over the spine by
	/// each joint's range, scaled by how upright the body is; the clavicles follow when arms is set.</summary>
	void StTick( int r )
	{
		var s = LoadSt( r );
		if ( !s.active ) return;
		var p = PartOf( r, 0 );
		var t = (s.vel - p.v) * Kv78 + s.pos;
		var n = VNorm( t - p.m.d );
		s.twist = MathF.Atan2( Vector3.Dot( p.m.b, n ), -Vector3.Dot( p.m.c, n ) );
		float lim = Kv259;
		if ( !(s.twist < lim && s.twist > -lim) && !s.always )
		{
			s.twisting = false;
			StoreSt( r, s );
			return;
		}
		s.twisting = true;
		M34 bm; Vector3 bv, bw;
		BlockOf( r, out bm, out bv, out bw );
		float up = MathF.Abs( Vector3.Dot( bm.b, CharUp( r ) ) );
		var sm = STS( r, 5 );
		float x = MathF.Min( MathF.Max( up * s.twist, sm.x ), sm.y );
		for ( int k = 0; k < 4; k++ )
		{
			var rg = StRange( r, k );
			float share = x >= 0f ? rg.y * sm.w : rg.x * sm.z;
			SetDesiredK( r, SpineJ( k ), 2, share * x );
		}
		if ( s.arms )
		{
			SetDesiredK( r, ClavicleOf( 1 ), 0, x );
			SetDesiredK( r, ClavicleOf( 0 ), 0, -x );
		}
		StoreSt( r, s );
	}
}
