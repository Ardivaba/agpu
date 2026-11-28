// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium-data/src/ped.rs: Health, scale, damage, instant, bone_share;
// crates/delirium/src/bump.rs: damage_prop, ContactRecord::consume; crates/delirium-data/src/fall.rs: quadrant,
// knocks_down, pick, death_clip; crates/delirium-room/src/main.rs: the game's health, its death in shot_frame, the
// "he's dead" gate, fire and blast damage; crates/delirium-sdk/src/lib.rs: should_get_up), a reconstruction of
// GTA IV's Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>
/// Health, damage and death per ragdoll: the game side of Delirium, the way its room and SDK keep a ped's health.
///
/// Health starts at ped.rs START (kv15 = 200). Every hit goes through ped::damage: bone_share scales limbs, a
/// melee hit to the head can knock out, a bullet to the head or neck from the player kills at once (instant). Below
/// INJURED_BELOW (kv26 = 100) the ped is injured, and at 0 it is killed.
///
/// Impacts follow GTA's ragdoll impact path. The solver records doll.contact (bump::ContactRecord) every tick, and
/// bump::damage turns it into an amount. The amount is the body's velocity change from the contacts, less a gravity
/// allowance (kv34 * dt * kv32 for shins and feet, kv33 for the rest), times kv5. A landing after a drop of more than
/// kv31 (10 m) is lethal (health * kv26). The amount then goes to ped::damage as FALL damage (weapon kv37).
///
/// Death is the room's (shot_frame, main.rs:3209). The first think at health 0 stops the task and all behaviours and
/// relaxes the body (bodyRelax start=true, relaxation kv79). After that only stopAll, bodyRelax, taskStop,
/// applyImpulse, damage and revive messages reach a dead agent (the room's gate, main.rs:3791). Get-up is refused
/// below FATAL (kv79 = 50, main.rs:1536; the SDK's dead |= health &lt; 50): HpNoGetUp.
///
/// MsgDamage (76): p = (amount, damage type DtXx, part, flags: 1 the player did it (Attacker::Player { sure }),
/// 2 non-lethal (the room's .max(1.0))), at = the hit's travel direction (w 1 when given). MsgRevive (77):
/// p.x health (unset or 0: START); the room's Reset pose (health 200, dead false).
/// </summary>
public sealed partial class RagdollBrain
{
	public const int MsgDamage = 76, MsgRevive = 77;
	/// <summary>ped.rs damage_type: the weapon's damage kind.</summary>
	public const int DtNone = 0, DtMelee = 1, DtBullet = 2, DtExplosive = 3, DtFire = 4, DtCollision = 5, DtFall = 6, DtDrown = 7;
	public const int DmgPlayer = 1, DmgNonLethal = 2;
	/// <summary>HealthState.z: 0 standing, 1 injured (under kv26), 2 fatally injured (under kv79: no get-up), 3 dead.</summary>
	public const int HpStanding = 0, HpInjured = 1, HpFatal = 2, HpDeadState = 3;
	/// <summary>fall.rs groups for HealthHit.z: DAMAGE_REACT (a flinch), DAMAGE_KO (knocked down, and every death
	/// clip), DAMAGE_REACT_FLOOR (hit while down).</summary>
	public const int HpGroupReact = 1, HpGroupKo = 2, HpGroupFloor = 3;
	/// <summary>How long a measured drop waits for bump::damage's !(vz &lt; 0) landing (s). The game's job: GTA keeps the
	/// ped's fall height until its impact is processed; ours is an estimate.</summary>
	const float HpDropHold = 1f;

	/// <summary>Off, a hit never takes the last point: health stops at 1, as the room's impacts and swings do
	/// ((health - amount).max(1.0)). On (default), ped::damage kills, as it does for the room's crowd.</summary>
	[Property] public bool ImpactsKill { get; set; } = true;

	/// <summary>x health, y armour, z state (HpXx), w the last hit's loss.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] HealthState;
	/// <summary>The last hit: x damage type, y ped::damage Outcome flags (KNOCKED_OUT kv1, INSTANT kv23, INJURED kv54,
	/// KILLED kv7), z the fall.rs group (HpGroupXx), w its quarter (0 front, 1 left, 2 back, 3 right); once dead, z
	/// DAMAGE_KO and w the death clip id (fall.rs death_clip: KO_FRONT 0xBA, KO_LEFT 188, KO_BACK 187, KO_RIGHT 189,
	/// KO_COLLAPSE 190).</summary>
	[Buffer( MaxRagdolls )] public Vector4[] HealthHit;
	/// <summary>The drop: x the highest root height while airborne, y the measured drop (m), z its hold left (s), w airborne.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] HealthFall;
	/// <summary>The game's Rand for damage (rng::Rand, seed 1).</summary>
	[Buffer( MaxRagdolls )] public uint[] HealthSeed;

	public float HpHealth( int r ) => HealthState[r].x;
	public bool HpDead( int r ) => HealthState[r].z > 2.5f;
	/// <summary>The reference's get-up gate: the room gets up only at health &gt;= FATAL (kv79).</summary>
	public bool HpNoGetUp( int r ) => HealthState[r].x < Kv79;

	/// <summary>ped::Health::default: health and max START (kv15), no armour.</summary>
	void HpNew( int r )
	{
		HealthState[r] = new Vector4( Kv15, 0f, 0f, 0f );
		HealthHit[r] = new Vector4( 0f, 0f, 0f, 0f );
		HealthFall[r] = new Vector4( 0f, 0f, 0f, 0f );
		HealthSeed[r] = 1u;
	}

	static int HpStateOf( float health ) => health <= 0f ? HpDeadState : (health < Kv79 ? HpFatal : (health < Kv26 ? HpInjured : HpStanding));

	/// <summary>nm_asset::PART_BONES: the GTA bone tag of each part.</summary>
	static int PartBone( int k )
	{
		if ( k == 0 ) return 417; if ( k == 1 ) return 418; if ( k == 2 ) return 419; if ( k == 3 ) return 420;
		if ( k == 4 ) return 423; if ( k == 5 ) return 424; if ( k == 6 ) return 425; if ( k == 7 ) return 1202;
		if ( k == 8 ) return 1203; if ( k == 9 ) return 13984; if ( k == 10 ) return 13985; if ( k == 11 ) return 1204;
		if ( k == 12 ) return 1205; if ( k == 13 ) return 1216; if ( k == 14 ) return 1217; if ( k == 15 ) return 1218;
		if ( k == 16 ) return 1219; if ( k == 17 ) return 1223; if ( k == 18 ) return 1224; if ( k == 19 ) return 1225;
		return 1232;
	}
	/// <summary>ped.rs bone_share: upper and lower limbs kv18, hands and feet half.</summary>
	static float BoneShare( int bone )
	{
		if ( bone == 0x4C1 || bone == 0x4C2 || bone == 0x4C8 || bone == 0x4C9 || bone == 0x1A2 || bone == 0x1A3 || bone == 0x1A7 || bone == 0x1A8 ) return Kv18;
		if ( bone == 0x4C3 || bone == 0x4D0 || bone == 0x1A4 || bone == 0x1A9 ) return 0.5f;
		return 1f;
	}
	/// <summary>ped.rs instant: a bullet to the head or neck (not a shotgun) kills when the player is sure of it, or on
	/// a 1 in kv189 + 1 draw. Victim::default (not the player, not critical-proof, not in a vehicle, no SWAT).</summary>
	static bool HpInstant( int kind, int bone, bool sure, ref uint seed )
	{
		if ( kind != DtBullet ) return false;
		if ( bone == Ki209 || bone == Ki210 )
		{
			if ( sure ) return true;
			if ( (GbRandNext( ref seed ) & (uint)Ki189) == 0u ) return true;
		}
		return false;
	}

	/// <summary>ped::damage (with scale) for Victim::default, every hit allowed (no proofs, no vest, no groups), and
	/// fall.rs pick's group for the hit. Returns the health lost.</summary>
	float PedDamage( int r, float amount, int kind, int part, bool sure, bool nonLethal, Vector3 dir, bool hasDir )
	{
		var hs = HealthState[r];
		float health = hs.x, armour = hs.y;
		uint seed = HealthSeed[r];
		int bone = PartBone( Math.Clamp( part, 0, Parts - 1 ) );
		// scale: not the player (factor 1), the bone's share, no vehicle, no friendly-fire cut
		float a = amount;
		float share = BoneShare( bone );
		if ( share != 1f ) a *= share;
		int flags = 0;
		float absorbed = 0f;
		if ( armour > 0f )
		{
			if ( a > armour ) { absorbed = armour; armour = 0f; }
			else { absorbed = a; armour -= a; }
		}
		if ( kind == DtMelee && bone == Ki209 && a > Kv35 && GbRandFloatInRange( ref seed, 0f, 1f ) < Kv60 )
		{
			if ( health - a > Kv26 ) a = health - Kv26 + 1f;
			flags |= Ki1;   // KNOCKED_OUT
		}
		float lost;
		if ( HpInstant( kind, bone, sure, ref seed ) )
		{
			flags |= Ki23 | Ki7;   // INSTANT | KILLED
			lost = health; health = 0f; armour = 0f;
		}
		else
		{
			float d = MathF.Max( a - absorbed, 0f );
			if ( health - d >= Kv26 ) { lost = d; health -= d; }
			else if ( health - d >= 1f ) { lost = d; flags |= Ki54; health -= d; }   // INJURED
			else { flags |= Ki7; lost = health; health = 0f; }                         // KILLED
		}
		if ( nonLethal && health < 1f ) { lost = hs.x - 1f; health = 1f; flags &= ~Ki7; flags &= ~Ki23; }
		HealthSeed[r] = seed;
		bool dead = hs.z > 2.5f;
		HealthState[r] = new Vector4( health, armour, dead ? (float)HpDeadState : (float)Math.Min( HpStateOf( health ), HpFatal ), lost );
		// fall.rs pick: hit while down (DAMAGE_REACT_FLOOR), knocks_down (an explosion; shotgun torso hits and objects'
		// fall damage don't occur here) DAMAGE_KO, else the flinch DAMAGE_REACT, in the hit's quarter
		int quarter = hasDir ? HpQuadrant( r, dir ) : 0;
		int group = Fallen( r ) ? HpGroupFloor : (kind == DtExplosive && !dead ? HpGroupKo : HpGroupReact);
		HealthHit[r] = new Vector4( (float)kind, (float)flags, (float)group, (float)quarter );
		return lost;
	}

	/// <summary>fall.rs quadrant(bearing(toward, heading)): the side the hit came from, 0 front, 1 left, 2 back, 3 right.
	/// Delirium's angles are atan2(-x, y) in its Z-up world (chart x, -z).</summary>
	int HpQuadrant( int r, Vector3 dir )
	{
		var f = AgentForward( r );
		float toward = MathF.Atan2( dir.x, dir.z );       // the source -dir in Delirium's world: (-dir.x, dir.z)
		float heading = MathF.Atan2( -f.x, -f.z );
		float d = toward - heading;
		float a = MathF.Atan2( MathF.Sin( d ), MathF.Cos( d ) ) + 0.7853982f;
		if ( a < 0f ) a += 6.2831853f;
		return Math.Clamp( (int)(a * 0.63661977f), 0, 3 );
	}

	/// <summary>bump::damage_prop for a world (Building) impact on a ped: not woke, not tough, not the player, no car.
	/// usedDrop: the lethal drop path (drop &gt; kv31 and no longer falling).</summary>
	static float HpBumpDamage( float health, float invMass, float drop, float vz, float impulse, float dt, int component, out bool usedDrop )
	{
		usedDrop = drop > Kv31 && !(vz < 0f);
		if ( usedDrop ) return health * Kv26;
		float k = component == 2 || component == 3 || component == 5 || component == 6 ? Kv32 : Kv33;
		float f = -(Kv34 * dt) * k + invMass * impulse;
		return f < 0f ? 0f : f * Kv5;
	}

	/// <summary>The top of ThinkMessages: the drop, the last tick's impacts (ContactRecord::consume, bump::damage, the
	/// room's amount &gt;= 1 filter), the fire's burn (the room: kv38 a second while burning), and the death.</summary>
	void HpTick( int r, float dt )
	{
		var solver = Scene.First<Ragdoll>();
		bool dead = HpDead( r );
		var fl = HealthFall[r];
		float h = XHeight( PPos( r, 0 ) );
		bool touching = false;
		for ( int k = 0; k < Parts; k++ ) if ( (BTouch[r * Parts + k] & Ki7) != 0 ) touching = true;
		if ( !touching )
		{
			if ( fl.w < 0.5f ) { fl.w = 1f; fl.x = h; }
			else fl.x = MathF.Max( fl.x, h );
		}
		else if ( fl.w > 0.5f ) { fl.w = 0f; fl.y = MathF.Max( fl.x - h, 0f ); fl.z = HpDropHold; }
		if ( fl.z > 0f ) { fl.z -= dt; if ( fl.z <= 0f ) { fl.y = 0f; fl.z = 0f; } }
		var rec = solver.ContactRec[r];
		if ( !dead && rec.x > 0f && rec.y > 0f )
		{
			bool usedDrop;
			int comp = Math.Clamp( (int)MathF.Round( rec.z ), 0, Parts - 1 );
			float amount = HpBumpDamage( HpHealth( r ), 1f / MathF.Max( BodyMass(), 1f ), fl.z > 0f ? fl.y : 0f, XHeight( PVel( r, 0 ) ), rec.y, dt, comp, out usedDrop );
			if ( usedDrop ) { fl.y = 0f; fl.z = 0f; }
			if ( amount >= 1f ) PedDamage( r, amount, DtFall, comp, false, !ImpactsKill, new Vector3( 0f, -1f, 0f ), false );
		}
		HealthFall[r] = fl;
		if ( !dead && TI( r, 0 ) == TkOnFire && TF( r, 52 ) > 0.5f ) PedDamage( r, Kv38 * dt, DtFire, 0, false, false, new Vector3( 0f, -1f, 0f ), false );
		if ( !dead && HpHealth( r ) <= 0f ) HpDie( r );
	}

	/// <summary>The room's death (shot_frame): dead, the tasks gone, STOP all, relax. The queue restarts with the three
	/// messages; what was queued would meet the dead gate anyway.</summary>
	void HpDie( int r )
	{
		var hs = HealthState[r]; hs.x = 0f; hs.z = (float)HpDeadState; HealthState[r] = hs;
		var hh = HealthHit[r];
		// death_clip: (DAMAGE_KO, KO_COLLAPSE kv303) for fall damage, else KO_FRONT 0xBA / LEFT kv377 / BACK kv369 /
		// RIGHT kv406 by the quarter (drowning and the on-floor reacts don't arise here); w holds the clip id from now on
		int q = (int)MathF.Round( hh.w );
		hh.z = (float)HpGroupKo;
		hh.w = (int)MathF.Round( hh.x ) == DtFall ? (float)Ki303 : (float)(q == 1 ? Ki377 : (q == 2 ? Ki369 : (q == 3 ? Ki406 : 0xBA)));
		HealthHit[r] = hh;
		HpQueue( r, 0, MsgTaskStop, new Vector4( 0f, 0f, 0f, 0f ) );
		HpQueue( r, 1, MsgStopAllBehaviours, new Vector4( 0f, 0f, 0f, 0f ) );
		HpQueue( r, 2, MsgBodyRelax, new Vector4( Kv79, -1f, (float)MaskFb, 0f ) );   // bodyRelax start=true: msg::State's default
		QueueCount[r] = 3;
	}
	void HpQueue( int r, int n, int msg, Vector4 p )
	{
		QueueMsg[r * QueueLength + n] = msg;
		QueueParam[r * QueueLength + n] = p;
		QueuePos[r * QueueLength + n] = new Vector4( 0f, 0f, 0f, 0f );
	}

	/// <summary>The end of ThinkMessages: the task's Hit sees the ragdoll's health every think (the room's hit() and
	/// the onfire update's dead = health &lt;= 0).</summary>
	void HpAfterDrain( int r )
	{
		float health = HpHealth( r );
		TSF( r, TkHealth, health );
		int flags = TI( r, TkFlags );
		flags = health <= 0f ? (flags | HitDying) : (flags & ~HitDying);
		TSF( r, TkFlags, (float)flags );
	}

	/// <summary>The room's gate for a dead ped: only stopAll, relax, the task's end, impulses, damage and revive.</summary>
	bool HpDrops( int r, int msg ) => HpDead( r ) && !(msg == MsgStopAllBehaviours || msg == MsgBodyRelax || msg == MsgTaskStop
		|| msg == MsgApplyImpulse || msg == MsgDamage || msg == MsgRevive);

	bool HpApplyMessage( int r, int msg, Vector4 p, Vector4 at )
	{
		if ( msg == MsgDamage )
		{
			int flags = Given( p.w ) ? (int)MathF.Round( p.w ) : 0;
			int kind = Given( p.y ) ? (int)MathF.Round( p.y ) : DtNone;
			int part = Given( p.z ) ? (int)MathF.Round( p.z ) : 0;
			if ( Given( p.x ) && p.x > 0f && !HpDead( r ) )
				PedDamage( r, p.x, kind, part, (flags & DmgPlayer) != 0, (flags & DmgNonLethal) != 0 || !ImpactsKill && kind == DtMelee, at.xyz, at.w > 0.5f );
			return true;
		}
		if ( msg == MsgRevive )
		{
			float health = Given( p.x ) && p.x > 0f ? p.x : Kv15;
			HealthState[r] = new Vector4( health, 0f, (float)HpStateOf( health ), 0f );
			HealthHit[r] = new Vector4( 0f, 0f, 0f, 0f );
			return true;
		}
		return false;
	}
}
