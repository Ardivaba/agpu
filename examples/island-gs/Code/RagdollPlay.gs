using static Sandbox.Gpu.Glsl;

/// <summary>
/// The ragdolls in play: crowds spawned on the beach and in the city, and the walker's hands on them. Keys: T spawns
/// one ragdoll ahead, Y a ring of GroupSize; F toggles follow (every ragdoll walks after the walker: GTA IV's player
/// control of a balancing ped, a push and bodyBalance's turn, through MsgWalk). Left click punches the part under the crosshair (an impulse
/// and a flinch), R shoots it (a bullet impulse and the shot reaction with injury), E grabs the part under the crosshair and drags it with the camera until E again (the
/// solver's attach), G blasts around the aim point (every part by distance), and the starfighter's hull knocks what
/// it hits (its hull is in the ray scene, so the solver's contacts carry it; this adds the hull's own velocity as the
/// contact's). Everything runs through the solver's and the brain's public surface: Ragdoll (parts, impulses,
/// attach, blast) and RagdollBrain (messages).
/// </summary>
[Title( "Ragdoll play" ), Category( "Island" ), Icon( "sports_mma" ), Order( 64 )]
public sealed class RagdollPlay : GpuComponent
{
	[Property] public bool Active { get; set; } = true;
	/// <summary>Crowd groups: how many to stand at each chart point (x, height, z), in a radius, facing a yaw.</summary>
	[Property] public int BeachCount { get; set; } = 12;
	[Property] public Vector3 BeachChart { get; set; } = new Vector3( 30f, 0f, 50f );
	[Property] public float BeachRadius { get; set; } = 6f;
	[Property] public int CityCount { get; set; } = 48;
	[Property] public Vector3 CityChart { get; set; } = new Vector3( 539f, 2.5f, -413f );
	[Property] public float CityRadius { get; set; } = 30f;
	/// <summary>The hands: punch impulse (N·s), bullet impulse, blast impulse at the centre and radius (m), grab reach (m).</summary>
	[Property] public float PunchImpulse { get; set; } = 180f;
	[Property] public float BulletImpulse { get; set; } = 60f;
	[Property] public float BlastImpulse { get; set; } = 1500f;
	[Property] public float BlastRadius { get; set; } = 8f;
	[Property] public float Reach { get; set; } = 3.5f;
	/// <summary>The damage the hands do through the brain's ped::damage: a shot the SDK's default pistol (WEAPONS_DEFAULT
	/// pistol: push 30, damage 25), a punch the room's melee swing (BAT_DAMAGE 30), a blast the room's BLAST_DAMAGE (250)
	/// at the centre falling to 0 at BlastRadius.</summary>
	[Property] public float ShotDamage { get; set; } = 25f;
	[Property] public float PunchDamage { get; set; } = 30f;
	[Property] public float BlastDamage { get; set; } = 250f;
	/// <summary>The readout stays this many ticks on the last ragdoll the crosshair picked.</summary>
	[Property] public int ReadoutHold { get; set; } = 180;
	[Local] public int ShowRagdoll = -1;
	[Local] public float ShowHealth;
	[Local] public int ShowState;
	[Local] public int ShowUntil;
	[Local] public Vector3 BlastAt;
	[Local] public int BlastHurtCount;
	[Property] public float GrabStrength { get; set; } = 900f;
	/// <summary>T spawns one ragdoll this far ahead of the walker, Shift + T a ring of GroupSize; at most MaxLive in play
	/// (the scene's citizen figures: one skinned instance per ragdoll slot).</summary>
	[Property] public float SpawnAhead { get; set; } = 3f;
	[Property] public int GroupSize { get; set; } = 10;
	[Property] public int MaxLive { get; set; } = 128;

	[State] public bool Spawned;
	[State] public int Held;          // the grabbed ragdoll, -1 none
	[State] public int HeldPart;
	[State] public float HeldDistance;
	[State] public int LastPunchTick;
	/// <summary>F: follow the walker. Each ragdoll farther than FollowStop walks toward the walker (MsgWalk: the player
	/// control's push and bodyBalance's body turn, RagdollXLocomotion.gs) with the stick deflected FollowSpeed (1 = full),
	/// re-aimed every FollowEvery ticks.</summary>
	[Property] public float FollowSpeed { get; set; } = 1f;
	[Property] public float FollowStop { get; set; } = 2.5f;
	[Property] public int FollowEvery { get; set; } = 15;
	[Local] public int Following;
	[Local] public Vector3 FollowAt;
	[Local] public int FollowCount;

	protected override void OnFixedUpdate()
	{
		BlastHurtCount = 0;
		if ( !Active ) return;
		var solver = Scene.First<Ragdoll>();
		if ( !solver.IsValid() ) return;
		var brain = Scene.First<RagdollBrain>();
		// the readout: the ragdoll under the crosshair, held ReadoutHold ticks after the crosshair leaves it
		if ( brain.IsValid() && ShowRagdoll >= 0 && ShowRagdoll < solver.Count )
		{
			var hs = brain.HealthState[ShowRagdoll];
			ShowHealth = hs.x; ShowState = (int)hs.z;
			if ( Time.Tick > ShowUntil || solver.Alive[ShowRagdoll] == 0 ) ShowRagdoll = -1;
		}
		if ( !Spawned )
		{
			// the crowds, once the body's chart is ready: a ring of them, each facing out, the brain's balance on by default
			if ( !PlanetSpace.OnSceneBody() ) return;
			Held = -1;
			SpawnRing( solver, BeachChart, BeachRadius, BeachCount, 0 );
			SpawnRing( solver, CityChart, CityRadius, CityCount, BeachCount );
			Spawned = true;
			return;
		}
		var player = Scene.First<IslandPlayer>();
		var ship = Scene.First<IslandShip>();
		// on foot: the island's walker (not flying the ship), or a flat world's walker (FlatWalker)
		bool walking = (player.IsValid() && player.CanonicalReady && !(ship.IsValid() && ship.Piloting))
			|| (PlanetSpace.FlatWorld() && Scene.First<FlatWalker>().IsValid());
		if ( !walking ) { if ( Held >= 0 ) { solver.Detach( Held, HeldPart ); Held = -1; } return; }

		// the crosshair's ray from the camera, in chart space for the solver's queries
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var forward = PlanetSpace.DirectionToLocal( eye, Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ) ).Normal;
		var picked = solver.Pick( eye, forward, Reach * 4f );   // x distance along the ray, y ragdoll, z part (-1 none)
		float along = picked.x;
		int ragdoll = (int)picked.y, part = (int)picked.z;
		bool clickDown = sgKeyPressed( Keys.MouseLeft ) > 0.5f;
		if ( ragdoll >= 0 ) { ShowRagdoll = ragdoll; ShowUntil = Time.Tick + ReadoutHold; }

		// F: follow the walker (toggle); the follow kernel leans every ragdoll toward the walker's feet
		if ( sgKeyPressed( Keys.F ) > 0.5f ) Following = 1 - Following;
		FollowAt = eye - new Vector3( 0f, Isl.EyeHeight, 0f );
		FollowCount = brain.IsValid() && (Following != 0 || sgKeyPressed( Keys.F ) > 0.5f) ? solver.Count : 0;
		// T: a ragdoll in front of the walker, standing, facing back at them; Y: a ring of GroupSize round that point
		bool spawnOne = sgKeyPressed( Keys.T ) > 0.5f, spawnRing = sgKeyPressed( Keys.Y ) > 0.5f;
		if ( (spawnOne || spawnRing) && solver.Count < MaxLive )
		{
			var flat = new Vector3( forward.x, 0f, forward.z );
			flat = flat.Length > 1e-3f ? flat.Normal : new Vector3( 0f, 0f, 1f );
			var at = eye + flat * SpawnAhead;
			float feet = eye.y - Isl.EyeHeight;
			if ( spawnRing ) SpawnRing( solver, new Vector3( at.x, feet, at.z ), 2.5f, Math.Min( GroupSize, MaxLive - solver.Count ), Time.Tick );
			else
			{
				var body = PlanetSpace.ActiveBody();
				var xz = new Vector2( at.x, at.z );
				float ground = MathF.Max( WalkableDeck.GroundOn( body, xz, feet + 1f ), IslandPlayer.TracedGround( new Vector3( at.x, 0f, at.z ), feet + 1f ) );
				solver.Spawn( new Vector3( at.x, ground, at.z ), atan( -flat.x, -flat.z ) );
			}
		}

		if ( Held >= 0 )
		{
			// dragging: the held part follows a point Reach ahead of the camera, loosely (the solver's attach spring)
			var target = eye + forward * HeldDistance;
			solver.Attach( Held, HeldPart, target, GrabStrength );
			if ( brain.IsValid() ) brain.Send( Held, RagdollBrain.MsgDragged, new Vector4( target, 1f ) );
			if ( sgKeyPressed( Keys.E ) > 0.5f ) { solver.Detach( Held, HeldPart ); if ( brain.IsValid() ) brain.Send( Held, RagdollBrain.MsgDragged, new Vector4( 0f, 0f, 0f, 0f ) ); Held = -1; }
			return;
		}
		if ( ragdoll >= 0 && along <= Reach && sgKeyPressed( Keys.E ) > 0.5f )
		{
			Held = ragdoll; HeldPart = part; HeldDistance = MathF.Max( along, 1f );
			solver.Attach( Held, HeldPart, eye + forward * HeldDistance, GrabStrength );
			if ( brain.IsValid() ) brain.Send( Held, RagdollBrain.MsgDragged, new Vector4( eye + forward * HeldDistance, 1f ) );
			return;
		}
		bool shoot = sgKeyPressed( Keys.R ) > 0.5f;
		if ( ragdoll >= 0 && (clickDown || shoot) )
		{
			if ( shoot )
			{
				// a bullet: a small sharp impulse along the aim and the shot reaction (the hit part, the direction, injury)
				solver.AddImpulse( ragdoll, part, forward * BulletImpulse );
				// the damage first, as the room's fire(): ped::damage, then the reaction (a dead agent drops it)
				if ( brain.IsValid() ) brain.SendAt( ragdoll, RagdollBrain.MsgDamage, forward, new Vector4( ShotDamage, (float)RagdollBrain.DtBullet, (float)part, (float)RagdollBrain.DmgPlayer ) );
				if ( brain.IsValid() ) brain.SendAt( ragdoll, RagdollBrain.MsgShot, eye + forward * along, new Vector4( forward, (float)part ) );
			}
			else if ( along <= Reach && Time.Tick > LastPunchTick + 15 )
			{
				// a punch: a heavier shove with a flinch; the brain decides whether it staggers or falls
				LastPunchTick = Time.Tick;
				solver.AddImpulse( ragdoll, part, (forward + new Vector3( 0f, 0.25f, 0f )).Normal * PunchImpulse );
				if ( brain.IsValid() ) brain.SendAt( ragdoll, RagdollBrain.MsgDamage, forward, new Vector4( PunchDamage, (float)RagdollBrain.DtMelee, (float)part, (float)RagdollBrain.DmgPlayer ) );
				if ( brain.IsValid() ) brain.SendAt( ragdoll, RagdollBrain.MsgFlinch, eye + forward * along, new Vector4( forward, (float)part ) );
			}
		}
		if ( sgKeyPressed( Keys.G ) > 0.5f )
		{
			// a blast at the aim point: the ground under the crosshair, or Reach * 3 ahead
			var at = eye + forward * (ragdoll >= 0 ? along : Reach * 3f);
			solver.Blast( at, BlastRadius, BlastImpulse );
			BlastAt = at;
			BlastHurtCount = brain.IsValid() ? solver.Count : 0;
		}
	}

	/// <summary>The blast's damage, as the room's blast_on: BLAST_DAMAGE x (1 - near / radius), near the closest part's
	/// distance, through the brain's ped::damage (explosive), from the closest part toward it.</summary>
	[Kernel( Threads = 512, Local = 64, Stage = KernelStage.Tick, Count = nameof( BlastHurtCount ) )]
	void BlastHurt( uint id )
	{
		int i = (int)id;
		var solver = Scene.First<Ragdoll>();
		var brain = Scene.First<RagdollBrain>();
		if ( !solver.IsValid() || !brain.IsValid() || solver.Alive[i] == 0 ) return;
		float near = 1e30f;
		int part = 0;
		for ( int k = 0; k < 21; k++ )
		{
			float d = length( solver.PartPosition[i * 21 + k].xyz - BlastAt );
			if ( d < near ) { near = d; part = k; }
		}
		if ( near >= BlastRadius ) return;
		var dir = solver.PartPosition[i * 21 + part].xyz - BlastAt;
		dir = length( dir ) > 1e-4f ? dir * (1f / length( dir )) : new Vector3( 0f, 1f, 0f );
		brain.SendAt( i, RagdollBrain.MsgDamage, dir, new Vector4( BlastDamage * (1f - near / BlastRadius), (float)RagdollBrain.DtExplosive, (float)part, (float)RagdollBrain.DmgPlayer ) );
	}

	/// <summary>The readout: under the crosshair, the picked ragdoll's health (a bar and the number) and its state
	/// (OK, INJURED, FATAL: no get-up, DEAD).</summary>
	[Draw( After = Stage.Lighting )]
	Color DrawHealth( in ScreenPixel px )
	{
		if ( ShowRagdoll < 0 ) return px.Color;
		float aspect = iResolution.x / iResolution.y;
		var uv = new Vector2( (px.Uv.x * 2f - 1f) * aspect, px.Uv.y * 2f - 1f );
		float one = 2f / max( iResolution.y, 1f );
		float font = one * max( round( iResolution.y / 360f ), 1f );
		var at = floor( new Vector2( -font * 26f, -0.12f ) / one ) * one;
		bool panel = uv.x >= at.x - font * 2f && uv.x <= at.x + font * 54f && uv.y >= at.y - font * 7f && uv.y <= at.y + font * 7f;
		if ( !panel ) return px.Color;
		var color = px.Color.Rgb * 0.45f;
		float f = clamp( ShowHealth / 200f, 0f, 1f );
		var bar = at + new Vector2( 0f, -font * 5f );
		bool inBar = uv.y >= bar.y && uv.y <= bar.y + font * 2f && uv.x >= bar.x && uv.x <= bar.x + font * 52f;
		var tint = ShowState >= 3 ? new Vector3( 0.6f, 0.6f, 0.6f ) : (ShowState >= 2 ? new Vector3( 1f, 0.25f, 0.2f ) : (ShowState >= 1 ? new Vector3( 1f, 0.75f, 0.2f ) : new Vector3( 0.35f, 1f, 0.62f )));
		if ( inBar ) color = uv.x <= bar.x + font * 52f * f ? tint : new Vector3( 0.15f, 0.15f, 0.15f );
		float text = RinggateHud.Label( uv, at, font, 72 | (80 << 8), 0, 0, 2 );   // HP
		text += RinggateHud.Number( uv, at + new Vector2( font * 20f, 0f ), font, ShowHealth, 3, 0 );
		var wordAt = at + new Vector2( font * 24f, 0f );
		if ( ShowState >= 3 ) text += RinggateHud.Label( uv, wordAt, font, 68 | (69 << 8) | (65 << 16) | (68 << 24), 0, 0, 4 );                 // DEAD
		else if ( ShowState == 2 ) text += RinggateHud.Label( uv, wordAt, font, 70 | (65 << 8) | (84 << 16) | (65 << 24), 76, 0, 5 );         // FATAL
		else if ( ShowState == 1 ) text += RinggateHud.Label( uv, wordAt, font, 73 | (78 << 8) | (74 << 16) | (85 << 24), 82 | (69 << 8) | (68 << 16), 0, 7 );   // INJURED
		else text += RinggateHud.Label( uv, wordAt, font, 79 | (75 << 8), 0, 0, 2 );   // OK
		color = mix( color, tint * 1.3f, clamp( text, 0f, 1f ) );
		return new Color( color, 1f );
	}

	/// <summary>Follow (F): every live ragdoll farther than FollowStop from the walker walks toward the walker's feet
	/// (MsgWalk, re-aimed every FollowEvery ticks); within FollowStop the walk arrives by itself, and when follow is
	/// switched off it stops (MsgWalk 0).</summary>
	[Kernel( Threads = 512, Local = 64, Stage = KernelStage.Tick, Count = nameof( FollowCount ) )]
	void FollowStep( uint id )
	{
		int i = (int)id;
		var solver = Scene.First<Ragdoll>();
		var brain = Scene.First<RagdollBrain>();
		if ( !solver.IsValid() || !brain.IsValid() || solver.Alive[i] == 0 ) return;
		if ( ((Time.Tick + i) % Math.Max( FollowEvery, 1 )) != 0 && Following != 0 ) return;
		var pelvis = solver.PartPosition[i * 21].xyz;
		var flat = new Vector2( FollowAt.x - pelvis.x, FollowAt.z - pelvis.z );
		if ( Following == 0 ) { brain.Send( i, RagdollBrain.MsgWalk, new Vector4( 0f, 0f, 0f, 0f ) ); return; }
		if ( flat.Length < FollowStop ) return;   // close enough: the walk stops itself at the brain's WalkArrive
		brain.SendAt( i, RagdollBrain.MsgWalk, FollowAt, new Vector4( FollowSpeed, 0f, 0f, 0f ) );
	}

	/// <summary>A ring of standing ragdolls round a chart point, on the ground there, each facing outward.</summary>
	void SpawnRing( Ragdoll solver, Vector3 centre, float radius, int count, int seed )
	{
		var body = PlanetSpace.ActiveBody();
		for ( int i = 0; i < count; i++ )
		{
			float a = (i + 0.37f * seed) / MathF.Max( count, 1 ) * 6.2831853f;
			float r = radius * (0.35f + 0.65f * fract( sin( (i + seed) * 12.9898f ) * 43758.5453f ));
			var xz = new Vector2( centre.x + cos( a ) * r, centre.z + sin( a ) * r );
			float ground = WalkableDeck.GroundOn( body, xz, centre.y + 1f );
			float traced = IslandPlayer.TracedGround( new Vector3( xz.x, 0f, xz.y ), centre.y );
			float y = MathF.Max( MathF.Max( ground, traced ), centre.y );
			solver.Spawn( new Vector3( xz.x, y, xz.y ), a + 3.14159f );
		}
	}
}
