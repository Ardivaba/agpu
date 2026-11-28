// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmscript.rs: the scripted task; taskctor.rs: script_start), a
// reconstruction of GTA IV's Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see
// docs/ragdoll-port.md.

public sealed partial class RagdollBrain
{
	/// <summary>nmscript::TYPE.</summary>
	static uint NmScriptType() => (uint)Ki543;
	public const int ScriptFailure = 8, ScriptSuccess = 12;
	/// <summary>nmscript::FINISH.</summary>
	static int ScriptFinish() => Ki54;

	/// <summary>Script::new (ms: the time it runs, min = max).</summary>
	void ScriptNew( int r, uint ms, bool flag )
	{
		uint m = ms & 0xFFFFu;
		SetTU( r, 9, flag ? 1u : 0u ); SetTU( r, 10, m | (m << 16) ); SetTU( r, 11, 0u ); SetTU( r, 12, 0u );
		SetTU( r, 13, 0u ); SetTU( r, 14, 0u ); SetTU( r, 15, 0u );
	}
	/// <summary>Script::update: the ped flag (taskctor::script_start), the start time, done once max ms passed.</summary>
	bool ScriptUpdate( int r, uint now, ref uint pedFlags )
	{
		if ( TU( r, 9 ) != 0u ) pedFlags |= 1u << Ki481;
		if ( TU( r, 11 ) == 0u ) { SetTU( r, 11, 1u ); SetTU( r, 12, now ); return false; }
		uint max = TU( r, 10 ) >> 16;
		return max != 0u && now > TU( r, 12 ) + max;
	}
	/// <summary>Script::feedback (bits: Table::bits of the message name, looked up by the task layer).</summary>
	void ScriptFeedback( int r, int slot, uint bits )
	{
		int k = slot == ScriptFailure ? 14 : (slot == ScriptSuccess ? 13 : 15);
		SetTU( r, k, TU( r, k ) | bits );
	}
	/// <summary>Script::seen (probe: Table::probe of the message id).</summary>
	bool ScriptSeen( int r, int slot, uint probe )
	{
		uint m = slot == ScriptFailure ? TU( r, 14 ) : (slot == ScriptSuccess ? TU( r, 13 ) : TU( r, 15 ));
		return (m & probe) != 0u;
	}
}
