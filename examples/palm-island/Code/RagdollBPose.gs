// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmpose.rs: the animated-pose task), a reconstruction of GTA IV's
// Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

public sealed partial class RagdollBrain
{
	/// <summary>nmpose::TYPE.</summary>
	static uint NmPoseType() => (uint)Ki524;

	/// <summary>Pose::new.</summary>
	void PoseNew( int r, float low, float high, uint table, uint clip, bool looped )
	{
		GbTaskF[r * GtF + 2] = new Vector4( low, high, 0f, B( looped ) );
		SetTU( r, 5, clip ); SetTU( r, 6, table ); SetTU( r, 7, 0u ); SetTU( r, 8, 0u );
	}
	/// <summary>Pose::update: the first time, stop everything and set the stiffness (a draw in [low, high], kv84 when
	/// negative).</summary>
	void PoseUpdate( int r, uint now, ref uint seed )
	{
		if ( TU( r, 7 ) != 0u ) return;
		SetTU( r, 7, 1u ); SetTU( r, 8, now );
		GbStopAllMsg( r );
		var f = GbTaskF[r * GtF + 2];
		float k = GbRandFloatInRange( ref seed, f.x, f.y );
		// "setStiffness start bodyStiffness" (damping and mask at the message defaults: 1, "fb")
		AgentSetStiffness( r, k >= 0f ? k : Kv84, 1f, MaskFb );
	}
	/// <summary>Pose::control: advance a looped clip's phase and drive the active pose (length &lt; 0: no clip, nothing).</summary>
	void PoseControl( int r, float step, float length )
	{
		if ( length < 0f ) return;
		var f = GbTaskF[r * GtF + 2];
		if ( f.w > 0.5f )
		{
			f.z += step / length;
			if ( f.z > 1f ) f.z -= 1f;
			GbTaskF[r * GtF + 2] = f;
		}
		AgentActivePose( r, -1 );   // control_msgs: "activePose start"
	}
	float PosePhase( int r ) => GbTaskF[r * GtF + 2].z;
}
