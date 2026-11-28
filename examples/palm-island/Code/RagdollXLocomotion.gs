// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/playerctl.rs: GTA IV's player control of a balancing ped;
// learned.rs start_walk_balance and walk_input: the walk every controller of the room drives the Agent with;
// nm/locomotion_drive.rs: the locomotion drive a controller that owns the legs hands the Agent every step), a
// reconstruction of GTA IV's Euphoria, ported to the GPU.

/// <summary>nm::locomotion_drive::LocomotionDrive: targets for the six leg joints, which feet stand, how much of the
/// legs the drive owns (weight) and of their gains (gain_weight), the legs' stiffness and muscle response.</summary>
public struct LocoDrive
{
	public Vector3 t0, t1, t2, t3, t4, t5;
	public bool stance0, stance1;
	public float weight, gain_weight, leg_stiffness0, leg_stiffness1, response0, response1;
}

/// <summary>
/// Walking, the way the reference walks: Euphoria has no walk behaviour. A balancing ped walks because the player
/// control (playerctl.rs frame / control) pushes its pelvis along the stick every second step (the stick's deflection
/// x kv118 x the body's mass: 2.54 N per kg at full deflection, kv191) and sends bodyBalance useBodyTurn, useHeadLook,
/// headLookPos kv5 metres ahead: the dynamic balancer's steps under the push are the walk, bodyBalance's body turn
/// (Dbm's fixed velocity) faces it and the head looks where it goes. The room's walk (learned.rs walk_input, main.rs
/// walk_frame, locomotion.rs) is exactly that, on a balance started with the walk's step budget (start_walk_balance:
/// bodyBalance maxSteps kv61); its learned walk net only tunes the balance on top (tune_walk: WalkConfig, here with the
/// constant action WalkTune in place of the net), and its leg-owning locomotion drive (engine_drive, below) is fed by
/// that net, so nothing feeds it here yet.
/// Message: SendAt( r, MsgWalk, target, (deflection, 0, 0, 0) ): walk to target with the stick deflected that much
/// (1 = full, the room's (0, -127)); 0 stops. The walk arrives WalkArrive from the target, holds its input while the
/// Agent recovers (take_locomotion_drive's gate: fallen, no balance, a shot, catchFall, any behaviour or extra, a
/// get-up; the room's "let go of W and press it again once he's up") and resumes once it stands, and ends for good
/// when the ped dies.
/// </summary>
public sealed partial class RagdollBrain
{
	/// <summary>The walk stops this close to its target (metres).</summary>
	[Property] public float WalkArrive { get; set; } = 1.8f;
	/// <summary>learned.rs walk_config / tune_walk: the walk net's four actions (each -1..1) that tune the balance under the
	/// stick every step: leg stiffness kv21 + kv84 x a0, step height kv78 x kv84^a1, step clamp 2^a2, every muscle's
	/// stiffness x 2^a3. The net has no port; this constant action stands in for it (the strong end of its range: the
	/// balancer's default tuning stands against a half stick and falls at a full one, this walks at 0.5 m/s at full
	/// stick); training the net replaces it.</summary>
	[Property] public Vector4 WalkTune { get; set; } = new Vector4( 1f, 1f, 1f, 1f );

	/// <summary>Per ragdoll: [0] (walking, stick deflection, 0, 0), [1] the target xyz, w the ticks walked (the input
	/// every second one: the room's elapsed % 2).</summary>
	[Buffer( MaxRagdolls * 2 )] public Vector4[] LocoState;
	bool Walking( int r ) => LocoState[r * 2].x > 0.5f;

	/// <summary>The walk message: start toward a point with a stick deflection, re-aim a running walk, or stop (0).</summary>
	void WalkMessage( int r, Vector4 p, Vector4 at )
	{
		float deflection = p.x;
		if ( deflection <= 0f || at.w < 0.5f ) { WalkStop( r ); return; }
		var s = LocoState[r * 2];
		var t = LocoState[r * 2 + 1];
		if ( s.x < 0.5f ) { WalkBalanceStart( r ); t.w = 0f; }
		LocoState[r * 2] = new Vector4( 1f, MathF.Min( deflection, 1f ), 0f, 0f );
		LocoState[r * 2 + 1] = new Vector4( at.xyz, t.w );
	}
	/// <summary>The walk ends: the balance returns to its spawned tuning (configureBalance's defaults, the muscles' own).</summary>
	void WalkStop( int r )
	{
		if ( Walking( r ) ) WalkConfig( r, new Vector4( 0f, 0f, 0f, 0f ) );
		LocoState[r * 2] = new Vector4( 0f, 0f, 0f, 0f );
	}

	/// <summary>learned.rs tune_walk( act ): configure_balance( walk_config( act ) ) and muscle_stiffness_x( 2^a3 ).</summary>
	void WalkConfig( int r, Vector4 act )
	{
		AgentConfigureBalance( r, Kv78 * MathF.Pow( Kv84, act.y ), Kv21 + Kv84 * act.x, Kv119, MathF.Pow( 2f, act.z ), true );
		float x = MathF.Pow( 2f, act.w );
		for ( int j = 0; j < Joints; j++ ) SetMuscleStiffness( r, j, DefMuscle( j ) * x );
	}

	/// <summary>learned.rs start_walk_balance: "bodyBalance maxSteps=kv61 start=true" on a standing Agent. A balance
	/// already on takes the params (body_balance_with) and its step countdown the walk's budget: the room's walking agent
	/// starts its balance with it (a fresh Dbm counts kv61 steps) where ours stood balancing since it spawned.</summary>
	void WalkBalanceStart( int r )
	{
		if ( Fallen( r ) || GuActive( r ) || HpDead( r ) ) return;   // the get-up's own bodyBalance stands him up first
		var b = BbDefaults(); b.max_steps = Ki61;
		AgentBodyBalance( r, b );
		if ( BalanceOn( r ) && DbmOn( r ) )
		{
			var f = LoadFeet( r );
			if ( f.countdown >= 0 && f.countdown < Ki61 ) { f.countdown = Ki61; StoreFeet( r, f ); }
		}
	}

	/// <summary>Agent::take_locomotion_drive's gate: a walking drive stands down while the Agent recovers.</summary>
	bool LocoRecovering( int r )
	{
		return GuActive( r ) || HpNoGetUp( r ) || Fallen( r ) || !BalanceOn( r ) || ShotExists( r ) || ShotHitPending( r ) || CatchFallRequested( r ) || CfActive( r )
			|| RuActive( r ) || RdsActive( r ) || PdActive( r ) || LoadBf( r ).active || HfActive( r ) || BrActive( r )
			|| LoadBw( r ).active || RollUpOn( r ) || XCount( r ) > 0 || XHardS[r * 4].x > 0.5f;
	}

	/// <summary>learned.rs walk_input (playerctl::control with the stick at (0, -kv191) turned to the direction, then
	/// shottask::apply of its message), every second step, after the queue is drained (the room sends it before the
	/// Agent's step): the push on the pelvis (Agent::push: a force at the root's centre for this step) and
	/// "bodyBalance useBodyTurn=true useHeadLook=true headLookPos=ped + dir x kv5".</summary>
	void WalkInput( int r )
	{
		if ( !Walking( r ) ) return;
		var s = LocoState[r * 2]; var tg = LocoState[r * 2 + 1];
		var up = WorldUp();
		var ped = PPos( r, 0 );
		var to = Shz( tg.xyz - ped, up );
		if ( to.Length < WalkArrive || HpDead( r ) ) { WalkStop( r ); return; }
		LocoState[r * 2 + 1] = new Vector4( tg.xyz, tg.w + 1f );
		if ( LocoRecovering( r ) ) return;
		WalkConfig( r, WalkTune );   // drive_walk: tune_walk every step
		if ( ((int)tg.w & 1) != 0 ) return;
		var dir = VNorm( to );
		float push = s.y * Kv191 * Kv118 * BodyMass();
		AddPartForce( r, 0, dir * push );
		var b = BbDefaults();
		b.use_body_turn = true; b.use_head_look = true; b.head_look_pos = ped + dir * Kv5;
		AgentBodyBalance( r, b );
	}

	/// <summary>Agent::apply_locomotion_drive (weight 1: the native foot yaw, gravity opposition and stabilise of this
	/// think are replaced by the walking stance's; below 1 they blend). The drive of a controller that owns the legs
	/// (the room's engine_drive, fed by its learned walk); nothing feeds it until that controller is ported.</summary>
	void ApplyLocomotionDrive( int r, LocoDrive d, float dt )
	{
		if ( LocoRecovering( r ) ) return;   // take_locomotion_drive
		// actual_stance: a stance foot must be touching
		bool st0 = d.stance0 && (Touch( r, JointChild( AnkleL ) ) & Ki7) != 0;
		bool st1 = d.stance1 && (Touch( r, JointChild( AnkleR ) ) & Ki7) != 0;
		// apply_targets
		for ( int i = 0; i < Ki6; i++ )
		{
			var t = i == 0 ? d.t0 : (i == 1 ? d.t1 : (i == 2 ? d.t2 : (i == 3 ? d.t3 : (i == 4 ? d.t4 : d.t5))));
			var l0 = EffLimits( i, 0 ); var l1 = EffLimits( i, 1 ); var l2 = EffLimits( i, 2 );
			int leg = i / Ki0;
			bool stance = leg == 0 ? st0 : st1;
			SetDesired( r, i, new Vector3( Clamp( t.x, l0.x, l0.y ), Clamp( t.y, l1.x, l1.y ), Clamp( t.z, l2.x, l2.y ) ) );
			float k = leg == 0 ? d.leg_stiffness0 : d.leg_stiffness1;
			float resp = leg == 0 ? d.response0 : d.response1;
			SetStrength( r, i, Strength( r, i ) + (k * k - Strength( r, i )) * d.gain_weight );
			SetDamping( r, i, Damping( r, i ) + (2f * k - Damping( r, i )) * d.gain_weight );
			float response = (i == AnkleL || i == AnkleR) ? (stance ? Kv31 : 1f) : ((i == KneeL || i == KneeR) ? (stance ? Kv12 : 2f) : Kv12);
			SetMuscleStiffness( r, i, MuscleStiffness( r, i ) + (response * resp - MuscleStiffness( r, i )) * d.gain_weight );
		}
		// the native terms redone for the walking stance (support_character, foot_yaw without swinging feet,
		// oppose_gravity, stabilise_on); with no behaviour running they are all of this think's torques and pushes
		var keepSupport = CharSupport( r );
		SetCharSupport( r, st0 ? JointChild( AnkleL ) : -1, st1 ? JointChild( AnkleR ) : -1 );
		var keep = new Vector4[21];
		var keepImp = new Vector4[21];
		for ( int k2 = 0; k2 < Parts; k2++ )
		{
			keep[k2] = PartTorque[r * Parts + k2]; keepImp[k2] = PartImpulse[r * Parts + k2];
			PartTorque[r * Parts + k2] = new Vector4( 0f, 0f, 0f, 0f ); PartImpulse[r * Parts + k2] = new Vector4( 0f, 0f, 0f, 0f );
		}
		var up = CharUp( r );
		FootYaw( r, up, dt );
		if ( !st0 ) PartTorque[r * Parts + JointChild( AnkleL )] = new Vector4( 0f, 0f, 0f, 0f );
		if ( !st1 ) PartTorque[r * Parts + JointChild( AnkleR )] = new Vector4( 0f, 0f, 0f, 0f );
		OpposeGravity( r, up );
		var cf = CharFlags[r];
		if ( cf.z > 0.5f ) StabiliseOn( r, up, cf.w, dt, st0, st1 );
		for ( int k3 = 0; k3 < Parts; k3++ )
		{
			int i3 = r * Parts + k3;
			PartTorque[i3] = keep[k3] + (PartTorque[i3] - keep[k3]) * d.weight;
			PartImpulse[i3] = keepImp[k3] + (PartImpulse[i3] - keepImp[k3]) * d.weight;
		}
		if ( d.weight < 1f ) SetCharSupport( r, keepSupport.x, keepSupport.y );
	}

	/// <summary>locomotion_drive::stabilise_on: stabilise over both stance feet, or over the one.</summary>
	void StabiliseOn( int r, Vector3 up, float k, float dt, bool st0, bool st1 )
	{
		int fL = JointChild( AnkleL ), fR = JointChild( AnkleR );
		bool okL = st0 && (Touch( r, fL ) & Ki95) == Ki7, okR = st1 && (Touch( r, fR ) & Ki95) == Ki7;
		if ( okL && okR ) { Stabilise( r, up, k, dt ); return; }
		if ( !okL && !okR ) return;
		int foot = okL ? fL : fR;
		Vector3 com, vel; ComOf( r, out com, out vel );
		var mid = PPos( r, foot );
		var fv = PVel( r, foot );
		float c = MathF.Max( Vector3.Dot( VNorm( com - mid ), up ), 0f );
		float s = c * c * c * c * k; s = s * s;
		var f = (com + vel * Kv78 - mid) * s + (vel - fv) * (Kv60 * s);
		f = Shz( f, up ) * (dt * Kv103);
		AddPartImpulse( r, foot, f );
		AddPartImpulse( r, JointParent( HipL ), -f );
	}
}
