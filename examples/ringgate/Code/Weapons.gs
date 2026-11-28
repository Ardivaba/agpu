// Ringgate's dogfight (from "Wormhole Between Stars"): each player's laser cannons, heat-seeking missiles and flares,
// hull, kills and deaths. One Weapons per Starfighter GameObject (same Slot). Split over Weapons*.gs:
//   Weapons.gs        state, commands (the owner's input), the network calls
//   WeaponsFlight.gs  bolts, missiles and flares flying (through the wormhole's throat too), hits, the seeker
//   WeaponsDraw.gs    drawing them (traced: bolts, missiles, smoke, flares, explosions)
//   WeaponsHud.gs     the combat HUD (this machine's player): weapon, hull, score, seeker, lock and missile warnings
//   WeaponsAudio.gs   their sound (OnAudio): lasers, missile motors, explosions, hits, the seeker's and warning tones
//
// Networking, as the Starfighter's: the owner's machine is authoritative for its own player. It simulates its own
// shots and missiles, sends them to the others ([Rpc(Others)]: fired bolts and flare bursts as events, missiles as
// their state 20 times a second), and decides what they hit; a hit goes to the victim's machine ([Rpc(Owner)]
// TakeHit), which applies it once to its own hull and, on a kill, credits the shooter ([Rpc(Owner)] CreditKill).
// Every machine flies what it was sent from the shared clock (the host's, rg_view.glsl) the event was stamped with.

using static Sandbox.Gpu.Glsl;

/// <summary>The GLSL that the weapons call: the wormhole's throat (rg_throat.glsl), the clock (rg_view.glsl), the
/// missile's mesh and the light (rg_weapons.glsl), the HUD font (rg_hud.glsl).</summary>
[GlslBuiltins]
[Include( "rg_common.glsl" ), Include( "wormhole.glsl" ), Include( "rg_throat.glsl" ), Include( "rg_view.glsl" )]
[Include( "rg_weapons.glsl" ), Include( "rg_hud.glsl" ), Include( "rg_planet_hit.glsl" )]
public static class Rg
{
	public static float L_ESC => 0;
	public static float wR( float l ) => 0;
	public static void wMoveThrough( ref float l, ref Vector3 n, ref Vector3 f, ref Vector3 u, ref Vector3 v, Vector3 dX, int steps ) { }
	public static bool rgEnterThroat( Vector3 p, out uint throat, out uint exitM, out float l, out Vector3 n ) { throat = 0; exitM = 0; l = 0; n = default; return false; }
	public static Vector3 rgRepToWorld( uint throat, uint exitM, Vector3 v, float l, Vector3 n ) => default;
	public static Vector3 rgWorldToRep( uint throat, uint exitM, Vector3 w, float l, Vector3 n ) => default;
	public static Vector3 rgThroatPoint( uint throat, uint exitM, float l, Vector3 n ) => default;
	public static Vector3 rgQuatRotate( Vector4 q, Vector3 v ) => default;
	/// <summary>The game's clock as the last tick left it, and as this frame sees it.</summary>
	public static float rgClock() => 0;
	public static float rgFrameClock() => 0;
	public static uint Starfighter_Get_Meshes( uint i ) => 0;
	public static float rgwMissileHit( uint slot, Vector3 o, Vector3 d, out int tri ) { tri = 0; return 0; }
	public static Vector3 rgwMissileShade( uint slot, int tri, Vector3 d, Vector3 L, Vector3 sun ) => default;
	public static Vector3 rgwLightAt( Vector3 p, out Vector3 colour ) { colour = default; return default; }
	/// <summary>How high p is over the nearest whole Terrain Planet's ground (metres), that planet, p in its frame.</summary>
	public static float rgwOverPlanet( Vector3 p, out GameObject planet, out Vector3 q ) { planet = default; q = default; return 0; }
	public static float label( Vector2 uv, Vector2 at, float px, int a, int b, int c, int n ) => 0;
	public static float number( Vector2 uv, Vector2 at, float px, float v, int whole, int frac ) => 0;
}

/// <summary>Something flying: a bolt or a missile. Out in space it is a point of the scene; inside a wormhole mouth's
/// sphere it is kept in the wormhole's own coordinates (throat Th, its side l &gt; 0; exit Ex), as the Starfighter
/// keeps its ship (rg_throat.glsl), so it goes through to the other mouth.</summary>
public struct Flyer
{
	public Vector3 P;      // where (inches); in a throat, worked out from (L, N)
	public Vector3 V;      // velocity (units a second): a scene vector, or in a throat a wormhole-space one
	public Vector3 F;      // forward
	public Vector3 U;      // up
	public Vector3 N;      // in a throat: (L, N)
	public float L;
	public uint Th;
	public uint Ex;
	public int State;      // 0 none, 1 in space, 2 in a throat, 3 gone off
}

[Title( "Weapons" ), Category( "Ringgate" ), Icon( "gps_fixed" ), Order( 20 )]
[Description( "A player's weapons, on their Starfighter: left mouse fires the laser cannons (or launches a missile), 1 / 2 pick guns / missiles, hold right mouse to lock a missile on another player's ship, X drops flares. Hull, kills and deaths; shot down, you come back at the gate. Bolts and missiles fly through the wormhole." )]
public sealed partial class Weapons : GpuComponent
{
	// ---------------------------------------------------------------- tuning (Wormhole Between Stars' numbers)
	public const float UNIT = 393.700787f;        // inches per Ringgate unit (10 m)
	public const int BOLTS = 10;                  // bolts in flight per player
	public const int MISSILES = 4;                // missiles in flight per player
	public const int BURSTS = 4;                  // flare bursts in the air per player
	public const int TRAIL = 16;                  // smoke trail points per missile
	public const float BOLT_SPEED = 780;          // units a second, on top of the ship's own velocity
	public const float BOLT_LIFE = 1.2f;
	public const float GUN_GAP = 0.16f;           // the cannons fire in turn, this far apart
	public const float BOLT_DAMAGE = 20;
	public const float HIT_RADIUS = 1.1f;
	public const float HULL = 100;
	public const float RESPAWN_TIME = 5;
	public const float MISSILES_CARRIED = 6;
	public const float FLARES_CARRIED = 6;
	public const float MISSILE_SPEED = 300;
	public const float MISSILE_LIFE = 9;
	public const float MISSILE_DROP = 0.3f;       // it falls clear this long before its motor lights
	public const float MISSILE_GAP = 1;
	public const float MISSILE_FUSE = 3.5f;       // the proximity fuse's reach (units)
	public const float MISSILE_BLAST = 7;
	public const float MISSILE_DAMAGE = 50;
	public const float MISSILE_LENGTH = 0.55f;
	public const float LOCK_TIME = 2.2f;
	public const float LOCK_RANGE = 1600;
	public const float SEEKER_R0 = 0.11f;         // the seeker ring's radius as the lock starts (a tangent: x / z) ...
	public const float SEEKER_R1 = 0.022f;        // ... and locked
	public const float SEEKER_GIMBAL = 0.45f;
	public const float SEEKER_SLEW = 0.35f;
	public const int FLARES_PER_BURST = 5;
	public const float FLARE_LIFE = 3;
	public const float FLARE_GAP = 0.6f;
	public const float FLARE_STAGGER = 0.12f;
	public const float TRAIL_DT = 0.12f;
	public const float SMOKE_LIFE = 1.92f;        // TRAIL * TRAIL_DT
	public const int KEY_GUNS = 49;               // 1
	public const int KEY_MISSILES = 50;           // 2
	public const int KEY_FLARES = 88;             // X
	public const int KEY_BUSTER = 51;             // 3: the planet buster
	public const int KEY_SHATTER = 75;            // K: shatter the nearest planet (testing)
	public const float BUSTERS_CARRIED = 1;

	// ---------------------------------------------------------------- state
	[Property, Owner, Range( 0, 7 ), Title( "Player slot" )] public int Slot { get; set; } = 0;

	// the owner's (kept by its machine, sent to the host every tick: SyncState)
	[State, Predicted] public Vector4 Arms = new Vector4( 0, 6, 6, 1 );          // weapon (0 guns, 1 missiles, 2 the buster), missiles, flare bursts, busters left
	[State, Predicted] public Vector4 Seeker = new Vector4( -1, 0, 0, 0 );       // target slot (-1 none), lock 0..1, the ring's middle (x / z, y / z ship space)
	[State, Predicted] public Vector4 Life = new Vector4( 100, -1, 0, 0 );       // hull, when shot down (clock; -1 flying), kills, deaths
	[State, Predicted] public float AudioClock;                                 // this machine's frame clock (OnAudio ramps it across a block)

	// this machine's: the other ships as shown here (each tick): where (w: 0 not a target, 1 flying, 2 in a throat), velocity, frame
	[Local, Size( 8 )] public Vector4[] ShipP;
	[Local, Size( 8 )] public Vector4[] ShipV;
	[Local, Size( 8 )] public Vector4[] ShipF;
	[Local, Size( 8 )] public Vector4[] ShipU;

	// bolts: (P, L), (N, fired at), (V, state), (F, 0), throat, exit
	[Local, Size( BOLTS )] public Vector4[] BoltP;
	[Local, Size( BOLTS )] public Vector4[] BoltN;
	[Local, Size( BOLTS )] public Vector4[] BoltV;
	[Local, Size( BOLTS )] public Vector4[] BoltF;
	[Local, Size( BOLTS )] public uint[] BoltTh;
	[Local, Size( BOLTS )] public uint[] BoltEx;

	// missiles: (P, L), (N, launched at), (V, state), (F, 0), (U, 0), throat, exit,
	// (target: a slot, 100 + a slot = that player's flares, -1 none; lock; the last flare burst judged; when it went off)
	[Local, Size( MISSILES )] public Vector4[] MisP;
	[Local, Size( MISSILES )] public Vector4[] MisN;
	[Local, Size( MISSILES )] public Vector4[] MisV;
	[Local, Size( MISSILES )] public Vector4[] MisF;
	[Local, Size( MISSILES )] public Vector4[] MisU;
	[Local, Size( MISSILES )] public uint[] MisTh;
	[Local, Size( MISSILES )] public uint[] MisEx;
	[Local, Size( MISSILES )] public Vector4[] MisT;
	[Local, Size( MISSILES )] public float[] MisKind;             // the owner's: 1 a planet buster
	[Local, Size( TRAIL )] public Vector4[] Trail0;             // each missile's smoke trail, TRAIL points: where its motor was, when
	[Local, Size( TRAIL )] public Vector4[] Trail1;
	[Local, Size( TRAIL )] public Vector4[] Trail2;
	[Local, Size( TRAIL )] public Vector4[] Trail3;
	[Local, Size( MISSILES )] public Vector4[] TrailB;           // each missile's smoke: centre, radius (inches)

	// flare bursts: (where, when), (velocity (units/s), 0), (forward, 0)
	[Local, Size( BURSTS )] public Vector4[] FlP;
	[Local, Size( BURSTS )] public Vector4[] FlV;
	[Local, Size( BURSTS )] public Vector4[] FlF;

	[Local] public Vector4 BoomP = new Vector4( 0, 0, 0, -100 );    // this player's ship blowing up: where, when
	[Local] public Vector4 BoomV;                                   // its velocity then, who shot it down
	[Local] public Vector4 HitMark = new Vector4( -100, -1, 0, 0 ); // this player's last hit: when, on whom, 0 guns / 1 missile / 2 kill
	[Local] public Vector4 Hurt = new Vector4( -100, -1, 0, 0 );    // this player was last hit: when, by whom, how much, how
	[Local] public Vector4 Gun = new Vector4( 0, 0, -100, -100 );   // the owner's: cannon cooldown, which cannon, last missile, last flare burst
	[Local] public Vector4 Next;                                    // the owner's: next bolt, missile and flare slot
	[Local] public Vector4 Bounds;                                  // all this player's shots, for drawing: centre, radius (inches; 0 nothing)
	[Local] public int ThroatCount;                                 // how many of its bolts and missiles are in a throat (the mouths draw them)

	// this machine's player's HUD, gathered each frame (WeaponsHud.gs): its view (eye + mode, camera forward, ship
	// forward, ship up, ship), every slot's ship as shown (w: 1 a target), score (w: 1 playing; kills, deaths),
	// the warnings (strongest lock on you, nearest missile coming (units), from whom) and the missiles coming
	[Local, Size( 5 )] public Vector4[] HudView;
	[Local, Size( 8 )] public Vector4[] HudShip;
	[Local, Size( 8 )] public Vector4[] HudScore;
	[Local] public Vector4 HudWarn;
	[Local, Size( 8 )] public Vector4[] HudMis;
	// and what it hears (WeaponsAudio.gs): each other player's latest shot (where it was fired, when), the missiles
	// flying (where, motor burn), explosions (where, when; AudBoomK: 1 a ship, 0 a missile), flare bursts (where, when)
	[Local, Size( 8 )] public Vector4[] AudShot;
	[Local, Size( 8 )] public Vector4[] AudMis;
	[Local, Size( 8 )] public Vector4[] AudBoom;
	[Local, Size( 8 )] public float[] AudBoomK;
	[Local, Size( 8 )] public Vector4[] AudFlare;

	// ---------------------------------------------------------------- who and where

	/// <summary>This machine plays this slot (a client that hasn't been given its slot yet plays none).</summary>
	bool Mine => Slot == Players.Local && !(Networking.IsClient && Players.Count < 2);

	/// <summary>The Fly Camera has the controls (the host's only).</summary>
	static bool FreeCamera()
	{
		if ( Networking.IsClient ) return false;
		foreach ( var f in Scene.All<FlyCamera>() )
			if ( f.Free ) return true;
		return false;
	}

	/// <summary>The other ships as this machine shows them, each tick (a remote player where it was shown last).</summary>
	void GatherShips()
	{
		for ( int j = 0; j < 8; j++ ) ShipP[j] = Vector4.Zero;
		bool joining = Networking.IsClient && Players.Count < 2;
		foreach ( var s in Scene.All<Starfighter>() )
		{
			int j = s.Slot;
			if ( j < 0 || j > 7 || !s.Connected || s.Mode != 1 ) continue;
			bool remote = j != Players.Local || joining;
			Vector3 p = s.ShipPos;
			if ( remote && s.Throat == 0 && s.Track[5].xyz.LengthSquared > 0.5f ) p = s.Track[4].xyz;
			ShipP[j] = new Vector4( p, s.Throat != 0 ? 2 : 1 );
			ShipV[j] = new Vector4( s.ShipVel, 0 );
			ShipF[j] = new Vector4( s.ShipFwd, 0 );
			ShipU[j] = new Vector4( s.ShipUp, 0 );
		}
		foreach ( var w in Scene.All<Weapons>() )
		{
			int j = w.Slot;
			if ( j >= 0 && j < 8 && w.Life.y >= 0 ) ShipP[j].w = 0;      // shot down
		}
	}

	bool Flying => Slot >= 0 && Slot < 8 && ShipP[Slot].w > 0.5f;

	// ---------------------------------------------------------------- every tick

	protected override void OnStart()
	{
		Arms = new Vector4( 0, MISSILES_CARRIED, FLARES_CARRIED, BUSTERS_CARRIED );
		Seeker = new Vector4( -1, 0, 0, 0 );
		Life = new Vector4( HULL, -1, 0, 0 );
		for ( int b = 0; b < BURSTS; b++ ) FlP[b] = new Vector4( 0, 0, 0, -100 );
		for ( int k = 0; k < MISSILES; k++ ) MisT[k] = new Vector4( -1, 0, -100, -100 );
	}

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		float now = Rg.rgClock();
		GatherShips();
		bool mine = Mine;
		if ( mine ) Command( dt, now );
		FlyBolts( dt, now, mine );
		FlyMissiles( dt, now, mine );
		if ( mine && Networking.IsClient ) SyncState( Seeker, Life );
	}

	protected override void OnUpdate()
	{
		AudioClock = Rg.rgFrameClock();
		UpdateBounds();
		if ( Slot == Players.Local ) GatherHud();
	}

	/// <summary>The owner's player: what its input asks of the weapons, and coming back after being shot down.</summary>
	void Command( float dt, float now )
	{
		int mode = 0;
		foreach ( var s in Scene.All<Starfighter>() )
			if ( s.Slot == Slot ) mode = s.Connected ? s.Mode : 0;
		if ( Life.y >= 0 )
		{
			// shot down: back at the gate after a while, the ship repaired and rearmed
			Seeker = new Vector4( -1, 0, 0, 0 );
			if ( now - Life.y > RESPAWN_TIME || now < Life.y )
			{
				Life = new Vector4( HULL, -1, Life.z, Life.w );
				Arms = new Vector4( Arms.x, MISSILES_CARRIED, FLARES_CARRIED, BUSTERS_CARRIED );
				foreach ( var s in Scene.All<Starfighter>() )
					if ( s.Slot == Slot ) s.Respawn();
			}
			return;
		}
		// K (testing): the nearest planet goes to pieces
		{
			var keys = Players.Input( Slot );
			if ( keys.KeyPressed( KEY_SHATTER ) && !FreeCamera() )
			{
				Vector3 eye = Vector3.Zero;
				foreach ( var s in Scene.All<Starfighter>() )
					if ( s.Slot == Slot ) eye = s.Cam[0].xyz;
				GameObject pe;
				Vector3 q;
				if ( Rg.rgwOverPlanet( eye, out pe, out q ) < 8000 ) BreakPlanet( pe, q, 1 );
			}
		}
		if ( mode != 1 )
		{
			// on foot (or starting again): the ship is repaired and rearmed on the ground
			Life = new Vector4( HULL, -1, Life.z, Life.w );
			Arms = new Vector4( Arms.x, MISSILES_CARRIED, FLARES_CARRIED, BUSTERS_CARRIED );
			Seeker = new Vector4( -1, 0, 0, 0 );
			return;
		}
		var input = Players.Input( Slot );
		bool controls = !FreeCamera();
		if ( controls && input.KeyPressed( KEY_GUNS ) ) Arms.x = 0;
		if ( controls && input.KeyPressed( KEY_MISSILES ) ) Arms.x = 1;
		if ( controls && input.KeyPressed( KEY_BUSTER ) && Arms.w >= 1 ) Arms.x = 2;

		Vector3 P = ShipP[Slot].xyz;
		Vector3 fwd = ShipF[Slot].xyz.Normal;
		Vector3 up = ShipU[Slot].xyz.Normal;
		Vector3 vel = ShipV[Slot].xyz;
		bool flat = ShipP[Slot].w < 1.5f;

		// the guns: in turn, every GUN_GAP while the trigger is held
		Gun.x = MathF.Max( Gun.x - dt, -dt );
		if ( controls && Arms.x < 0.5f && input.KeyDown( Keys.MouseLeft ) && Gun.x <= 0 )
		{
			Gun.x += GUN_GAP;
			Gun.y = 1 - Gun.y;
			FireBolt( P, fwd, up, vel, Gun.y > 0.5f ? 1 : -1, now );
		}
		if ( Gun.x < 0 ) Gun.x = 0;

		// a missile: a click, with the missiles picked
		if ( controls && Arms.x > 0.5f && Arms.x < 1.5f && input.KeyPressed( Keys.MouseLeft ) && Arms.y >= 1 && now - Gun.z > MISSILE_GAP )
		{
			Arms.y -= 1;
			Gun.z = now;
			LaunchMissile( P, fwd, up, vel, now, false );
		}
		// the planet buster: a missile that flies straight on and breaks the planet it hits
		if ( controls && Arms.x > 1.5f && input.KeyPressed( Keys.MouseLeft ) && Arms.w >= 1 && now - Gun.z > MISSILE_GAP )
		{
			Arms.w -= 1;
			Arms.x = 1;
			Gun.z = now;
			LaunchMissile( P, fwd, up, vel, now, true );
		}

		// flares
		if ( controls && input.KeyPressed( KEY_FLARES ) && Arms.z >= 1 && now - Gun.w > FLARE_GAP )
		{
			Arms.z -= 1;
			Gun.w = now;
			int b = (int)Next.z;
			Next.z = (b + 1) % BURSTS;
			SetBurst( b, P, vel, fwd, now, now );
			FlaresDropped( b, P, vel, fwd, now );
		}

		// the seeker: right mouse, with the missiles picked
		SeekerStep( dt, controls && flat && Arms.x > 0.5f && Arms.x < 1.5f && Arms.y >= 1 && input.KeyDown( Keys.MouseRight ), P, fwd, up );
	}

	/// <summary>A bolt from the cannon on the given side (+1 right, -1 left): from its muzzle, along the nose at
	/// BOLT_SPEED on top of the ship's velocity, so seen from the ship it flies straight out of the barrel.</summary>
	void FireBolt( Vector3 P, Vector3 fwd, Vector3 up, Vector3 vel, float side, float now )
	{
		int k = (int)Next.x;
		Next.x = (k + 1) % BOLTS;
		Vector3 right = fwd.Cross( up ).Normal;
		Vector3 tip = right * (0.74f * side) - up * 0.25f + fwd * 0.13f;
		Vector3 pos = P + tip * UNIT;
		Vector3 v = fwd * BOLT_SPEED + vel;
		SpawnBolt( k, pos, v, fwd, now );
		BoltFired( k, pos, v, fwd, now );
	}

	/// <summary>A missile from under a wing (the slots take turns, right and left): it keeps the ship's velocity with a
	/// push down, points the way the ship does, and goes for what the seeker held as it left, as well as it was held.</summary>
	void LaunchMissile( Vector3 P, Vector3 fwd, Vector3 up, Vector3 vel, float now, bool buster )
	{
		int k = (int)Next.y;
		Next.y = (k + 1) % MISSILES;
		Vector3 right = fwd.Cross( up ).Normal;
		Vector3 at = right * (k % 2 == 0 ? 0.42f : -0.42f) - up * 0.28f + fwd * 0.05f;
		bool held = !buster && Seeker.x > -0.5f && Seeker.y > 0.02f;
		MisKind[k] = buster ? 1 : 0;
		int target = held ? (int)(Seeker.x + 0.5f) : -1;
		Flyer b = Launch( P + at * UNIT, vel - up * 4, fwd, up );
		StoreMissile( k, b );
		NewMissile( k, now, target, held ? Seeker.y : 0 );
		Flyer w = ToWorld( b );
		MissileSync( k | ((target + 1) << 4) | 4096, w.P, w.V, w.F, now );
	}

	/// <summary>The planet (GameObject) goes to pieces, hit at q (its frame) this hard: TerrainPlanet.Shatter, on the host.</summary>
	void BreakPlanet( GameObject planet, Vector3 q, float strength )
	{
		foreach ( var tp in Scene.All<TerrainPlanet>() )
			if ( tp.GameObject == planet ) tp.Shatter( q, strength );
	}

	// ---------------------------------------------------------------- hits, kills, coming back

	/// <summary>The shooter's machine: a hit on the player in slot victim (guns 0; missile 1, info its slot).</summary>
	void Hit( int victim, float damage, int kind, float info, float now )
	{
		foreach ( var w in Scene.All<Weapons>() )
			if ( w.Slot == victim ) w.TakeHit( Slot, damage, kind, info );
		if ( HitMark.x < now - 0.05f || HitMark.z < 1.5f ) HitMark = new Vector4( now, victim, kind, 0 );
	}

	/// <summary>On the victim's machine, once per hit: the hull takes it; at nothing the ship blows up and whoever fired
	/// gets the kill. Missiles that flares fooled (a burst after the missile was launched, both as this machine has them) do
	/// no harm.</summary>
	[Rpc( To = Rpc.Owner )]
	public void TakeHit( int from, float damage, int kind, float info )
	{
		if ( Life.y >= 0 || !Flying ) return;
		if ( kind == 1 && LastFlare() > LaunchedHere( from, (int)(info + 0.5f) ) ) return;
		float now = Rg.rgClock();
		Life.x = MathF.Max( Life.x - damage, 0 );
		Hurt = new Vector4( now, from, damage, kind );
		if ( Life.x > 0 ) return;
		Life.y = now;
		Life.w += 1;
		Vector3 p = ShipP[Slot].xyz;
		Vector3 v = ShipV[Slot].xyz;
		BoomP = new Vector4( p, now );
		BoomV = new Vector4( v, from );
		ShipDown( p, v, now, from );
		foreach ( var w in Scene.All<Weapons>() )
			if ( w.Slot == from && from != Slot ) w.CreditKill( Slot );
	}

	/// <summary>On the shooter's machine: its hit brought the victim down.</summary>
	[Rpc( To = Rpc.Owner )]
	public void CreditKill( int victim )
	{
		Life.z += 1;
		HitMark = new Vector4( Rg.rgClock(), victim, 2, 0 );
	}

	// ---------------------------------------------------------------- what the others are told

	/// <summary>The owner's state for the host (which shows it to everyone): the seeker (for the lock warnings) and the
	/// hull, being down, the score.</summary>
	[Rpc( To = Rpc.Host )]
	public void SyncState( Vector4 seeker, Vector4 life )
	{
		Seeker = seeker;
		Life = life;
	}

	[Rpc( To = Rpc.Others )]
	public void BoltFired( int k, Vector3 pos, Vector3 vel, Vector3 dir, float stamp )
	{
		if ( k < 0 || k >= BOLTS ) return;
		stamp = Stamp( stamp );
		SpawnBolt( k, pos, vel, dir, stamp );
		// (it left a little while ago: on to where it is by now)
		float late = MathX.Clamp( Rg.rgClock() - stamp, 0, 0.5f );
		if ( late > 0 ) StoreBolt( k, Fly( LoadBolt( k ), late ), stamp );
	}

	[Rpc( To = Rpc.Others )]
	public void BoltGone( int k )
	{
		if ( k >= 0 && k < BOLTS ) BoltV[k].w = 0;
	}

	/// <summary>A missile's state, 20 times a second (k | (target + 1) &lt;&lt; 4, | 4096 when just launched).</summary>
	[Rpc( To = Rpc.Others )]
	public void MissileSync( int kt, Vector3 pos, Vector3 vel, Vector3 dir, float stamp )
	{
		int k = kt & 15;
		if ( k >= MISSILES ) return;
		bool fresh = (kt & 4096) != 0;
		if ( !fresh && (MisV[k].w > 2.5f || MisV[k].w < 0.5f) ) return;      // (gone off here already)
		stamp = Stamp( stamp );
		Flyer b = Launch( pos, vel, dir, dir.Perpendicular );
		float late = MathX.Clamp( Rg.rgClock() - stamp, 0, 0.5f );
		if ( late > 0 ) b = Fly( b, late );
		StoreMissile( k, b );
		if ( fresh ) NewMissile( k, stamp, ((kt >> 4) & 255) - 1, 0 );
		else MisT[k].x = ((kt >> 4) & 255) - 1;
	}

	[Rpc( To = Rpc.Others )]
	public void MissileBoom( int k, Vector3 pos, float stamp )
	{
		if ( k < 0 || k >= MISSILES ) return;
		MisV[k].w = 3;
		MisP[k] = new Vector4( pos, 0 );
		MisT[k].w = Stamp( stamp );
	}

	[Rpc( To = Rpc.Others )]
	public void FlaresDropped( int b, Vector3 pos, Vector3 vel, Vector3 fwd, float stamp )
	{
		if ( b >= 0 && b < BURSTS ) SetBurst( b, pos, vel, fwd, Stamp( stamp ), stamp );
	}

	/// <summary>This player's ship blew up (from its own machine, ShipDown).</summary>
	[Rpc( To = Rpc.Others )]
	public void ShipDown( Vector3 pos, Vector3 vel, float stamp, int by )
	{
		BoomP = new Vector4( pos, Stamp( stamp ) );
		BoomV = new Vector4( vel, by );
	}

	/// <summary>An event's time (the sender's clock) on this machine's clock: never in its future (the clocks follow
	/// the host's, but not exactly).</summary>
	static float Stamp( float stamp ) => MathF.Min( stamp, Rg.rgClock() );
}
