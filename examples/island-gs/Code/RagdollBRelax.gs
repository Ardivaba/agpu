// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmrelax.rs: the relax task; delirium-data rng.rs: Rand), a
// reconstruction of GTA IV's Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see
// docs/ragdoll-port.md.

public sealed partial class RagdollBrain
{
	// ---- the group-B tasks' state (one of each task per ragdoll; the task layer of RagdollX*.gs drives them) ---------
	// GbTaskF: 0 relax (stiffness, damping), 1 rollUpAndRelax (stiffness, damping, relaxed), 2 pose (low, high, phase,
	// looped), 3 sit (point, clip), 4 sit seat.
	// GbTaskU: 0/1 relax started (flag, ms); 2 rollUpAndRelax roll, 3/4 its started; 5 pose clip, 6 table, 7/8 started;
	// 9 script flag, 10 min | max << 16, 11/12 started, 13 success, 14 failure, 15 finish; 16/17 sit started.
	const int GtF = 5, GtU = 18;
	[Buffer( MaxRagdolls * GtF )] public Vector4[] GbTaskF;
	[Buffer( MaxRagdolls * GtU )] public uint[] GbTaskU;
	uint TU( int r, int k ) => GbTaskU[r * GtU + k];
	void SetTU( int r, int k, uint v ) { GbTaskU[r * GtU + k] = v; }
	void GbTasksNew( int r )
	{
		for ( int k = 0; k < GtF; k++ ) GbTaskF[r * GtF + k] = new Vector4( 0f, 0f, 0f, 0f );
		for ( int k = 0; k < GtU; k++ ) GbTaskU[r * GtU + k] = 0u;
	}

	// ---- delirium_data::rng::Rand (the task layer's random numbers) -----------------------------------------------
	/// <summary>Rand::next: a 15-bit draw from the linear congruential state.</summary>
	static uint GbRandNext( ref uint seed )
	{
		seed = seed * Ku966 + Ku967;
		return (seed >> Ki54) & (uint)Ki566;
	}
	/// <summary>Rand::float_in_range (rng::float_from_draw).</summary>
	static float GbRandFloatInRange( ref uint seed, float lo, float hi )
	{
		float unit = (float)GbRandNext( ref seed ) * Kv100;
		return unit * (hi - lo) + lo;
	}

	/// <summary>The stopAllBehaviours message as msg::send applies it (ApplyMessage's branch).</summary>
	void GbStopAllMsg( int r )
	{
		GbStopAll( r );
		AgentStopAll( r );
		FallsStopAll( r );
	}

	// ---- nmrelax ---------------------------------------------------------------------------------------------------
	/// <summary>nmrelax::relaxation.</summary>
	static float NmRelaxRelaxation( float stiffness ) => stiffness >= 0f ? MathF.Max( Kv26 - stiffness, Kv31 ) : Kv103;
	/// <summary>nmrelax::damping (-1 = None).</summary>
	static float NmRelaxDamping( float damping ) => damping >= 0f ? damping : -1f;
	/// <summary>nmrelax::msgs: "bodyRelax holdPose relaxation [damping]" applied (start rides along; bodyRelax is one-shot
	/// with mask None, every joint).</summary>
	void NmRelaxMsgs( int r, float stiffness, float damping, bool start )
	{
		float d = NmRelaxDamping( damping );
		AgentBodyRelax( r, NmRelaxRelaxation( stiffness ), d, d >= 0f, MaskFb, true );
	}

	/// <summary>Relax::new.</summary>
	void RelaxNew( int r, float stiffness, float damping )
	{
		GbTaskF[r * GtF] = new Vector4( stiffness, damping, 0f, 0f );
		SetTU( r, 0, 0u ); SetTU( r, 1, 0u );
	}
	/// <summary>Relax::update: stop everything the first time, then relax every update.</summary>
	void RelaxUpdate( int r, uint now )
	{
		bool first = TU( r, 0 ) == 0u;
		if ( first ) { SetTU( r, 0, 1u ); SetTU( r, 1, now ); }
		if ( first ) GbStopAllMsg( r );
		var f = GbTaskF[r * GtF];
		NmRelaxMsgs( r, f.x, f.y, first );
	}
}
