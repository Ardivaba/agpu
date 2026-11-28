// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmsit.rs: the sit task), a reconstruction of GTA IV's Euphoria,
// ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

public sealed partial class RagdollBrain
{
	/// <summary>nmsit::TYPE.</summary>
	static uint NmSitType() => (uint)Ki563;

	/// <summary>nmsit::look: where a sitter looks (the entity's head, its place raised kv74 for a non-ped, or the point).
	/// ped: -1 None, 0 false, 1 true.</summary>
	static Vector3 SitLook( Vector3 point, bool hasEntity, Vector3 place, Vector3 head, int ped )
	{
		if ( !hasEntity ) return point;
		if ( ped == 1 ) return head;
		if ( ped == 0 ) return place + WorldUp() * Kv74;
		return place;
	}
	/// <summary>Sit::new.</summary>
	void SitNew( int r, Vector3 point, Vector3 seat, bool clip )
	{
		GbTaskF[r * GtF + 3] = new Vector4( point, B( clip ) );
		GbTaskF[r * GtF + 4] = new Vector4( seat, 0f );
		SetTU( r, 16, 0u ); SetTU( r, 17, 0u );
	}
	/// <summary>Sit::update: the first time stop everything, hold the clip's pose, catchFall without head look; every
	/// update the head looks at the entity or point (started the first time).</summary>
	void SitUpdate( int r, uint now, bool hasEntity, Vector3 place, Vector3 head, int ped )
	{
		var f = GbTaskF[r * GtF + 3];
		bool start = TU( r, 16 ) == 0u;
		if ( start )
		{
			SetTU( r, 16, 1u ); SetTU( r, 17, now );
			GbStopAllMsg( r );
			if ( f.w > 0.5f ) AgentActivePose( r, -1 );
			// "catchFall start useHeadLook=false" (Agent::catch_fall drops windmill and pedal)
			GbOnCatchFall( r );
			var cf = CfMsgState( r ); cf.use_head_look = false; SetCfMsgState( r, cf );
			AgentCatchFallFull( r, cf );
		}
		var p = SitLook( f.xyz, hasEntity, place, head, ped );
		if ( p.x != 0f || p.y != 0f || p.z != 0f )
		{
			var h = LoadHl( r );
			if ( start ) AgentHeadLook( r, true, p, h.vel, h.stiffness, h.damping, h.always_look, h.always_eyes_horizontal );
			else HeadLookUpdate( r, p, h.vel, h.stiffness, h.damping, h.always_look, h.always_eyes_horizontal );
		}
	}
	/// <summary>Sit::d2: the squared distance from the seat.</summary>
	float SitD2( int r, Vector3 place ) { var d = place - GbTaskF[r * GtF + 4].xyz; return d.z * d.z + (d.y * d.y + d.x * d.x); }
}
