// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmrollrelax.rs: the roll-up-and-relax task), a reconstruction of
// GTA IV's Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

public sealed partial class RagdollBrain
{
	/// <summary>RollUpAndRelax::new (roll: how long it rolls up, ms).</summary>
	void RollUpAndRelaxNew( int r, float stiffness, float damping, uint roll )
	{
		GbTaskF[r * GtF + 1] = new Vector4( stiffness, damping, 0f, 0f );
		SetTU( r, 2, roll ); SetTU( r, 3, 0u ); SetTU( r, 4, 0u );
	}

	/// <summary>RollUpAndRelax::update: stop everything and roll up (the explosion Set's three rollUp values), then
	/// after `roll` ms stop rolling and relax. setLegPush / setArmReachAmount / setUseArmToSlowDown are the Set's
	/// f[kv106] / f[kv107] / f[kv108].</summary>
	void RollUpAndRelaxUpdate( int r, uint now, ref uint seed, float setLegPush, float setArmReachAmount, float setUseArmToSlowDown )
	{
		if ( TU( r, 3 ) == 0u )
		{
			SetTU( r, 3, 1u ); SetTU( r, 4, now );
			GbStopAllMsg( r );
			// "bodyRollUp start mask=fb stiffness legPush armReachAmount useArmToSlowDown asymmetricalLegs"
			float stiffness = (float)GbRandNext( ref seed ) * Kv100 * 2f + Kv31;
			float asym = (float)GbRandNext( ref seed ) * Kv100 * Kv24 + Kv78;
			SetGmSt( r, 4, 5, (float)MaskFb ); SetGmSt( r, 4, 0, stiffness ); SetGmSt( r, 4, 1, setLegPush );
			SetGmSt( r, 4, 2, setArmReachAmount ); SetGmSt( r, 4, 3, setUseArmToSlowDown ); SetGmSt( r, 4, 4, asym );
			GbHandle( r, 4, true, false );
			return;
		}
		RollUpAndRelaxControl( r, now, TU( r, 4 ) );
	}

	/// <summary>RollUpAndRelax::control.</summary>
	void RollUpAndRelaxControl( int r, uint now, uint t0 )
	{
		var f = GbTaskF[r * GtF + 1];
		if ( f.z > 0.5f ) { NmRelaxMsgs( r, f.x, f.y, false ); return; }
		if ( now <= TU( r, 2 ) + t0 ) return;
		f.z = 1f; GbTaskF[r * GtF + 1] = f;
		GbHandle( r, 4, false, true );   // "bodyRollUp start=false"
		NmRelaxMsgs( r, f.x, f.y, true );
	}
}
