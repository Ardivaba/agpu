// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmbf.rs: bodyFoetal), a reconstruction of GTA IV's Euphoria,
// ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>nmbf::Foetal.</summary>
public struct BfState
{
	public float stiffness, damping_factor, asymmetry, back_twist;
	public int random_seed, mask;
	public bool active;
}

public sealed partial class RagdollBrain
{
	// Store layout = the message layout (0 stiffness, 1 dampingFactor, 2 asymmetry, 3 backTwist, 4 randomSeed, 5 mask), 6 active.
	const int BfSlots = 2;
	[Buffer( MaxRagdolls * BfSlots )] public Vector4[] BfStore;
	BfState LoadBf( int r )
	{
		BfState s;
		var a = BfStore[r * BfSlots]; s.stiffness = a.x; s.damping_factor = a.y; s.asymmetry = a.z; s.back_twist = a.w;
		a = BfStore[r * BfSlots + 1]; s.random_seed = (int)MathF.Round( a.x ); s.mask = (int)MathF.Round( a.y ); s.active = On( a.z );
		return s;
	}
	void StoreBf( int r, BfState s )
	{
		BfStore[r * BfSlots] = new Vector4( s.stiffness, s.damping_factor, s.asymmetry, s.back_twist );
		BfStore[r * BfSlots + 1] = new Vector4( (float)s.random_seed, (float)s.mask, B( s.active ), 0f );
	}
	/// <summary>Foetal::default.</summary>
	static BfState BfDefault()
	{
		BfState s;
		s.stiffness = Kv137; s.damping_factor = Kv179; s.asymmetry = 0f; s.back_twist = 0f; s.random_seed = Ki203; s.mask = MaskFb; s.active = false;
		return s;
	}

	/// <summary>Foetal::activate.</summary>
	void BfActivate( int r )
	{
		var s = LoadBf( r );
		if ( s.active ) return;
		s.active = true;
		StoreBf( r, s );
		BfPose( r, s );
	}
	/// <summary>Foetal::deactivate.</summary>
	void BfDeactivate( int r )
	{
		if ( LoadBf( r ).active ) StoreBf( r, BfDefault() );
	}
	/// <summary>Foetal::tick.</summary>
	void BfTick( int r )
	{
		var s = LoadBf( r );
		if ( s.active ) BfPose( r, s );
	}
	/// <summary>Foetal::pose: the curl inside the mask.</summary>
	void BfPose( int r, BfState s )
	{
		EffLock( r, s.mask );
		BfCurl( r, s );
		EffUnlock( r, s.mask );
	}

	/// <summary>nmbf's Rng::next: a multiply-with-carry step, 23 bits as a float.</summary>
	static float BfRngNext( ref uint a, ref uint b )
	{
		uint lo, hi;
		Mul64( a, Ku198, b, out lo, out hi );
		a = lo; b = hi;
		return (float)(a & (uint)Ki196) * Kv230;
	}

	/// <summary>Foetal::curl.</summary>
	void BfCurl( int r, BfState s )
	{
		uint seed = (uint)s.random_seed;
		int rot = Ki54 & 31;
		uint ra = seed + (seed == 0u ? 1u : 0u);
		uint rb = ((seed << rot) | (rot == 0 ? 0u : (seed >> (32 - rot)))) ^ seed;
		if ( s.asymmetry == 0f ) SetStiffnessMask( r, s.stiffness, s.damping_factor, MaskFb, -1f );
		else
		{
			float a = s.asymmetry * Kv24;
			float s0 = (1f - s.asymmetry * 0.5f) * s.stiffness, s1 = (a + 1f) * s.stiffness;
			float d0 = (1f - a) * s.damping_factor, d1 = (a + 1f) * s.damping_factor;
			for ( int j = 0; j < Joints; j++ )
			{
				float sj = BfRngNext( ref ra, ref rb ) * (s1 - s0) + s0;
				float dj = BfRngNext( ref ra, ref rb ) * (d1 - d0) + d0;
				SetStrength( r, j, sj * sj ); SetDamping( r, j, dj * sj * 2f );
			}
		}
		float twist = BfRngNext( ref ra, ref rb ) * s.back_twist;
		for ( int i = 2; i < Ki1; i++ )
		{
			var l = LimbOf4( i );
			SetDesiredK( r, l.e1, 0, 2f );
			SetDesiredK( r, l.e2, 0, -2f );
		}
		for ( int q = 0; q < 4; q++ ) SetDesired( r, SpineJ( q ), new Vector3( 0.5f, 0f, twist * Kv17 ) );
		SetDesiredK( r, Neck0, 0, 0.5f );
		for ( int q = 0; q < 2; q++ )
		{
			var l = LimbOf4( 1 - q );
			SetDesiredK( r, l.e1, 2, -Kv24 );
			SetDesiredK( r, l.e1, 0, Kv231 );
			SetDesiredK( r, l.e2, 0, 2f );
		}
		for ( int i = 2; i < Ki1; i++ )
		{
			int j = LimbOf4( i ).e3;
			SetStrength( r, j, Kv25 ); SetDamping( r, j, Kv64 ); SetDesiredK( r, j, 0, -1f );
		}
	}
}
