// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nm.rs: Agent::incoming / incoming_pose / active_pose, the follow and
// hold lists, eff_override, physics_drive; nmrs.rs: incoming_rows / incoming_quat / incoming_angle; ragdoll.rs:
// start_motion, set_body, constrain), a reconstruction of GTA IV's Euphoria, ported to the GPU.

/// <summary>
/// The animation input (Delirium's Agent.incoming): the pose the game's animation wants, per part.
///
/// Our incoming pose is RagdollSkin's AnimTarget, which holds the clip chosen with PlayClip (the rest pose while none
/// plays): per joint, the child part's rotation relative to its parent part. Or it's the brain's own pose
/// (XIncomingOwn / XSetIncomingRel), which task_pose_control, task_sit and the learned drive set. nmrs::incoming_angle(j,
/// incoming_rows) is the joint's angle between the two incoming part frames: conj(parent * rage_parent) * (child *
/// rage_child), with rage_parent's pelvis turn already in our joint frames. That is AngleAt(j, identity, rel), the same
/// function Character::actual uses on the live parts, so the incoming angles and the actual angles share one convention.
/// Where the reference reads an incoming part's world transform (incoming_pose's set_body, hard_step's targets), the
/// pose is built by forward kinematics from the live pelvis frame through the joint pivots. Our animation has no world
/// root of its own; it plays in place on the ragdoll.
///
/// physics_drive (AgentPhysicsDrive, right before the drive is written): incoming_pose, Extras::hard_step, start_shot
/// (nmshot's teammate), eff_override, the follow list (desired angles toward the incoming pose by weight), the hold list
/// (strength, damping and gravity opposition raised to a floor), then rigid() (WriteDrive).
/// </summary>
public sealed partial class RagdollBrain
{
	// ---- the solver reads these (Ragdoll::constrain and Ragdoll::set_body; docs/ragdoll-port.md) -------------
	/// <summary>[i*2] the held translation target (xyz, w 1 held), [i*2+1] the held rotation (xyzw); i = r*21 + k.</summary>
	[Buffer( MaxRagdolls * Parts * 2 )] public Vector4[] PartConstrain;
	/// <summary>bit0 translation held, bit1 orientation held (0: released, constrain(k, None, None)).</summary>
	[Buffer( MaxRagdolls * Parts )] public int[] PartConstrainOn;
	/// <summary>One-shot teleports (set_body): [i*4] pos + w on, [i*4+1] rot, [i*4+2] v, [i*4+3] angular w. Zeroed at the
	/// start of every think's physics drive.</summary>
	[Buffer( MaxRagdolls * Parts * 4 )] public Vector4[] PartSetBody;

	/// <summary>Ragdoll::constrain(k, at, turn).</summary>
	void DollConstrain( int r, int k, bool hasAt, Vector3 at, bool hasTurn, Vector4 turn )
	{
		int i = r * Parts + k;
		PartConstrain[i * 2] = new Vector4( at, hasAt ? 1f : 0f );
		PartConstrain[i * 2 + 1] = hasTurn ? turn : QIdentity();
		PartConstrainOn[i] = (hasAt ? 1 : 0) | (hasTurn ? 2 : 0);
	}
	void DollRelease( int r, int k ) { DollConstrain( r, k, false, new Vector3( 0f, 0f, 0f ), false, QIdentity() ); }
	/// <summary>Ragdoll::set_body(k, x, q, v, w).</summary>
	void DollSetBody( int r, int k, Vector3 x, Vector4 q, Vector3 v, Vector3 w )
	{
		int i = (r * Parts + k) * 4;
		PartSetBody[i] = new Vector4( x, 1f );
		PartSetBody[i + 1] = QNorm( q );
		PartSetBody[i + 2] = new Vector4( v, 0f );
		PartSetBody[i + 3] = new Vector4( w, 0f );
	}

	// ---- the incoming pose ------------------------------------------------------------------------------------------
	/// <summary>x 1 own pose (else RagdollSkin's AnimTarget), y incoming_state, z 1 when incoming_prev holds a pose.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] XInState;
	[Buffer( MaxRagdolls * Joints )] public Vector4[] XInRel;
	/// <summary>incoming_prev: the last physics drive's incoming world frames ([k*2] pos, [k*2+1] rot).</summary>
	[Buffer( MaxRagdolls * Parts * 2 )] public Vector4[] XInPrev;
	void XIncomingOwn( int r, bool on ) { var s = XInState[r]; s.x = on ? 1f : 0f; XInState[r] = s; }
	void XSetIncomingRel( int r, int j, Vector4 q ) { XInRel[r * Joints + j] = QNorm( q ); }
	void XSetIncomingState( int r, int st ) { var s = XInState[r]; s.y = (float)st; XInState[r] = s; }
	/// <summary>Agent.incoming is non-empty: the own pose, or a RagdollSkin to read.</summary>
	bool XHasIncoming( int r ) => XInState[r].x > 0.5f || Scene.First<RagdollSkin>().IsValid();
	/// <summary>Joint j's incoming rotation, child part relative to parent part.</summary>
	Vector4 XIncomingRel( int r, int j )
	{
		if ( XInState[r].x > 0.5f ) return XInRel[r * Joints + j];
		var skin = Scene.First<RagdollSkin>();
		if ( !skin.IsValid() ) return QIdentity();
		return QNorm( skin.AnimTarget[r * Joints + j] );
	}
	/// <summary>Character::incoming_angle(j, incoming_rows(links, incoming)).</summary>
	Vector3 XIncomingAngle( int r, int j ) => AngleAt( j, QIdentity(), XIncomingRel( r, j ) );
	/// <summary>The incoming world frame of part k: forward kinematics from the live pelvis through the joint pivots.</summary>
	void XIncomingWorld( int r, int k, out Vector3 pos, out Vector4 rot )
	{
		// the chain from part k up to the pelvis (at most 6 links in the citizen)
		int[] chain = new int[8];
		int n = 0;
		int c = k;
		for ( int s = 0; s < 8; s++ )
		{
			if ( c == 0 ) break;
			chain[n] = c - 1; n++;
			c = JointParent( c - 1 );
		}
		var p = PPos( r, 0 ); var q = PRot( r, 0 );
		for ( int s = 0; s < 8; s++ )
		{
			if ( s >= n ) break;
			int j = chain[n - 1 - s];
			var qc = QNorm( QMul( q, XIncomingRel( r, j ) ) );
			var pivot = p + QRot( q, PivotInParent( j ) );
			p = pivot - QRot( qc, PivotInChild( j ) );
			q = qc;
		}
		pos = p; rot = q;
	}

	/// <summary>Agent::active_pose: the masked joints' desired angles to the incoming pose (mask -1: all).</summary>
	void AgentActivePose( int r, int mask )
	{
		if ( !XHasIncoming( r ) ) return;
		int bits = mask < 0 ? (1 << Joints) - 1 : MaskJoints( mask );
		for ( int j = 0; j < Joints; j++ ) if ( ((bits >> j) & 1) != 0 ) SetDesired( r, j, XIncomingAngle( r, j ) );
	}

	/// <summary>The rotation vector (axis x angle) of q, the shortest way round (nmhf::axis_angle of quat_of).</summary>
	static Vector3 XRotvec( Vector4 q )
	{
		if ( q.w < 0f ) q = -q;
		float s = MathF.Sqrt( q.x * q.x + q.y * q.y + q.z * q.z );
		if ( s <= 1e-12f ) return new Vector3( 0f, 0f, 0f );
		float a = 2f * MathF.Atan2( s, q.w );
		return q.xyz * (a / s);
	}
	/// <summary>ragdoll::clamp_len.</summary>
	static Vector3 XClampLen( Vector3 v, float max )
	{
		float l2 = Vector3.Dot( v, v );
		if ( l2 <= max * max ) return v;
		return v * (max / MathF.Sqrt( l2 ));
	}
	/// <summary>ragdoll::start_motion(a, b, c, inv_dt, scale, max_v, max_w, v_ref): the velocity and spin that take frame a
	/// to frame b in one step (the point c of the frame moves with the turn), scaled and clamped about v_ref.</summary>
	static void XStartMotion( Vector3 pa, Vector4 qa, Vector3 pb, Vector4 qb, Vector3 c, float invDt, float scale, float maxV, float maxW, Vector3 vRef, out Vector3 v, out Vector3 w )
	{
		// mv = c . (rows of b - rows of a) + (pb - pa): the frame point c's move, with c in the frame's coordinates
		var ax = QRot( qa, new Vector3( 1f, 0f, 0f ) ); var ay = QRot( qa, new Vector3( 0f, 1f, 0f ) ); var az = QRot( qa, new Vector3( 0f, 0f, 1f ) );
		var bx = QRot( qb, new Vector3( 1f, 0f, 0f ) ); var by = QRot( qb, new Vector3( 0f, 1f, 0f ) ); var bz = QRot( qb, new Vector3( 0f, 0f, 1f ) );
		var mv = new Vector3( Vector3.Dot( c, bx - ax ), Vector3.Dot( c, by - ay ), Vector3.Dot( c, bz - az ) ) + (pb - pa);
		var turn = XRotvec( QMul( qa, QConj( qb ) ) );
		var vv = mv * invDt * scale - vRef;
		v = XClampLen( vv, maxV ) + vRef;
		w = XClampLen( turn * (-invDt * scale), maxW );
	}

	/// <summary>Agent::incoming_pose: while incomingTransforms is on, every part is put on the incoming pose, moving as
	/// the pose moved since the last step (start_motion, half scale, kv5 m/s, 2 rad/s), or still in state kv0 (3).</summary>
	void XIncomingPose( int r, float dt )
	{
		var st = XInState[r];
		int state = (int)MathF.Round( st.y );
		bool has = XHasIncoming( r );
		if ( state != 0 && has )
		{
			bool moving = state != Ki0 && st.z > 0.5f;
			for ( int k = 0; k < Parts; k++ )
			{
				Vector3 p; Vector4 q;
				XIncomingWorld( r, k, out p, out q );
				var v = new Vector3( 0f, 0f, 0f ); var w = new Vector3( 0f, 0f, 0f );
				if ( moving )
				{
					var pp = XInPrev[(r * Parts + k) * 2].xyz; var pq = XInPrev[(r * Parts + k) * 2 + 1];
					XStartMotion( pp, pq, p, q, new Vector3( 0f, 0f, 0f ), 1f / dt, 0.5f, Kv5, 2f, XInVRef[r].xyz, out v, out w );
				}
				DollSetBody( r, k, p, q, v, w );
			}
		}
		st.y = (state == 2 || state == 3) ? (float)Ki0 : 0f;
		// incoming_prev = incoming
		if ( has )
		{
			for ( int k = 0; k < Parts; k++ )
			{
				Vector3 p; Vector4 q;
				XIncomingWorld( r, k, out p, out q );
				XInPrev[(r * Parts + k) * 2] = new Vector4( p, 0f );
				XInPrev[(r * Parts + k) * 2 + 1] = q;
			}
		}
		st.z = has ? 1f : 0f;
		XInState[r] = st;
	}
	/// <summary>Agent.incoming_v_ref: the velocity the incoming pose's motion is measured against.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] XInVRef;

	// ---- the follow / hold lists and eff_override (Agent.follow, Agent.hold, Agent.eff_override) ------------------
	const int XListLen = 4;
	/// <summary>follow: (mask, weight, 1 on, 0).</summary>
	[Buffer( MaxRagdolls * XListLen )] public Vector4[] XFollow;
	/// <summary>hold: (mask, stiffness, damping, oppose_gravity), x -1 off.</summary>
	[Buffer( MaxRagdolls * XListLen )] public Vector4[] XHold;
	/// <summary>eff_override per joint: [j*2] (desired, 1 on), [j*2+1] (muscle stiffness, strength, damping, oppose gravity or XUnset).</summary>
	[Buffer( MaxRagdolls * Joints * 2 )] public Vector4[] XOverride;

	/// <summary>MsgFollow: slot 0 mask (-1 clears the list), 1 weight. MsgHold: 0 mask (-1 clears), 1 stiffness, 2 damping,
	/// 3 oppose_gravity. MsgEffOverride: 0 joint, 1 muscle stiffness, 2 strength, 6..8 desired, 9 damping, 10 oppose
	/// gravity (unset: None); consumed by the next physics drive.</summary>
	void XAnimMessage( int r, int msg )
	{
		if ( msg == MsgFollow )
		{
			int mask = InI( r, 0, -1 );
			if ( mask < 0 ) { for ( int i = 0; i < XListLen; i++ ) XFollow[r * XListLen + i] = new Vector4( 0f, 0f, 0f, 0f ); return; }
			for ( int i = 0; i < XListLen; i++ )
			{
				if ( XFollow[r * XListLen + i].z > 0.5f ) continue;
				XFollow[r * XListLen + i] = new Vector4( (float)mask, In( r, 1, 1f ), 1f, 0f );
				return;
			}
		}
		else if ( msg == MsgHold )
		{
			int mask = InI( r, 0, -1 );
			if ( mask < 0 ) { for ( int i = 0; i < XListLen; i++ ) XHold[r * XListLen + i] = new Vector4( -1f, 0f, 0f, 0f ); return; }
			for ( int i = 0; i < XListLen; i++ )
			{
				if ( XHold[r * XListLen + i].x >= 0f ) continue;
				XHold[r * XListLen + i] = new Vector4( (float)mask, In( r, 1, 0f ), In( r, 2, 0f ), In( r, 3, 0f ) );
				return;
			}
		}
		else if ( msg == MsgEffOverride )
		{
			int j = InI( r, 0, -1 );
			if ( j < 0 || j >= Joints ) return;
			int i = (r * Joints + j) * 2;
			XOverride[i] = new Vector4( InV( r, 6, Desired( r, j ) ), 1f );
			XOverride[i + 1] = new Vector4( In( r, 1, MuscleStiffness( r, j ) ), In( r, 2, Strength( r, j ) ), In( r, 9, Damping( r, j ) ), XIn[r * XSlots + 10] );
		}
	}
	/// <summary>Agent::new's list state (the hold list starts empty: mask -1).</summary>
	void XAnimNew( int r )
	{
		for ( int i = 0; i < XListLen; i++ ) { XFollow[r * XListLen + i] = new Vector4( 0f, 0f, 0f, 0f ); XHold[r * XListLen + i] = new Vector4( -1f, 0f, 0f, 0f ); }
		for ( int j = 0; j < Joints * 2; j++ ) XOverride[r * Joints * 2 + j] = new Vector4( 0f, 0f, 0f, 0f );
		XInState[r] = new Vector4( 0f, 0f, 0f, 0f );
		XInVRef[r] = new Vector4( 0f, 0f, 0f, 0f );
		XClearExt( r );
	}

	/// <summary>Agent::physics_drive, everything before rigid(), in two halves run by two programs (ThinkDrive, ThinkDriveB:
	/// one program with the whole drive took the driver 90 s to compile): the learned nets, the incoming pose, the extras'
	/// hard step, the override, follow and hold lists; then (AgentPhysicsDriveB) the tasks and the outbox.</summary>
	void AgentPhysicsDriveA( int r, float dt )
	{
		XEnsure( r );
		for ( int k = 0; k < Parts; k++ ) { var s = PartSetBody[(r * Parts + k) * 4]; s.w = 0f; PartSetBody[(r * Parts + k) * 4] = s; }
		// learned::step / drive_walk: the net drives before a.step, i.e. before the physics drive and its step
		LearnedStep( r, dt );
		LearnedWalkStep( r, dt );
		XIncomingPose( r, dt );
		ExtrasHardStep( r, dt );
		// eff_override: desired, muscle stiffness, strength, damping, and oppose_gravity when given; then cleared
		for ( int j = 0; j < Joints; j++ )
		{
			int i = (r * Joints + j) * 2;
			var o = XOverride[i];
			if ( o.w < 0.5f ) continue;
			var g = XOverride[i + 1];
			SetDesired( r, j, o.xyz );
			SetMuscleStiffness( r, j, g.x ); SetStrength( r, j, g.y ); SetDamping( r, j, g.z );
			if ( Given( g.w ) ) SetOpposeGravity( r, j, g.w );
			XOverride[i] = new Vector4( 0f, 0f, 0f, 0f );
		}
		// follow: desired toward the incoming angles by weight (the kv0 = 3 axes), only with an incoming pose
		if ( XHasIncoming( r ) )
		{
			for ( int f = 0; f < XListLen; f++ )
			{
				var e = XFollow[r * XListLen + f];
				if ( e.z < 0.5f ) continue;
				int bits = MaskJoints( (int)MathF.Round( e.x ) );
				for ( int j = 0; j < Joints; j++ )
				{
					if ( ((bits >> j) & 1) == 0 ) continue;
					var to = XIncomingAngle( r, j );
					var d = Desired( r, j );
					SetDesired( r, j, d + (to - d) * e.y );
				}
			}
		}
		// hold: strength, damping and gravity opposition raised to (s^2, 2 s d, og)
		for ( int h = 0; h < XListLen; h++ )
		{
			var e = XHold[r * XListLen + h];
			if ( e.x < 0f ) continue;
			int bits = MaskJoints( (int)MathF.Round( e.x ) );
			for ( int j = 0; j < Joints; j++ )
			{
				if ( ((bits >> j) & 1) == 0 ) continue;
				SetStrength( r, j, MathF.Max( Strength( r, j ), e.y * e.y ) );
				SetDamping( r, j, MathF.Max( Damping( r, j ), 2f * e.y * e.z ) );
				SetOpposeGravity( r, j, MathF.Max( OpposeGravity( r, j ), e.w ) );
			}
		}
	}
	/// <summary>The drive's second half: the tasks (the game side's per-frame task update), then this think's outbox into the
	/// queue for the next drain.</summary>
	void AgentPhysicsDriveB( int r, float dt )
	{
		TaskTick( r, dt );
		XFlushOutbox( r );
		// a message stream cut off by a full queue must not leave blocks for the next think's first message
		XClearExt( r );
	}
	/// <summary>Group C's part of Agent::new, run once per agent: the agent's clock (AgentState slot 0 z) restarts at 0 when
	/// the slot spawns a new agent.</summary>
	void XEnsure( int r )
	{
		float t = AS( r, 0 ).z;
		if ( XAnimFresh[r] == 0 || t < XLastTime[r] ) { XAnimNew( r ); ExtrasNew( r ); TaskNew( r ); XAnimFresh[r] = 1; }
		XLastTime[r] = t;
	}
	[Buffer( MaxRagdolls )] public float[] XLastTime;
	[Buffer( MaxRagdolls )] public int[] XAnimFresh;
}
