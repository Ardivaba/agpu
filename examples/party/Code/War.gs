using static Sandbox.Gpu.Glsl;

/// <summary>
/// The war room: a sand table on which every seat is a soldier, a tank or a plane and changes between them with its
/// action: soldier, plane, tank and round again. Each fires with its second key: the soldier a homing missile at a
/// plane it has locked or a straight rocket; the tank a lobbed shell whose range it sets by holding; the plane a bomb
/// that falls on ahead of it. A weapon kills the kind the triangle names and its own (Kills): a bomb tanks and
/// planes, a shell soldiers and tanks, a missile or rocket planes and soldiers; nothing else can touch a tank but a
/// plane or a tank, a plane but a soldier or a plane, a soldier but a tank or a soldier. One change is the way out of
/// the attack a kind is weak to and the death of it against its own kind's. One hit and a seat is out. This component moves every body here; Party copies
/// Body() and Going(). The table's cover is WarTable (tools/war-table.mjs).
/// </summary>
[Title( "War" ), Category( "Party" ), Icon( "military_tech" ), Order( 27 )]
public sealed class War : GpuComponent
{
	public const int Soldier = 0, Tank = 1, Plane = 2, Kinds = 3;
	public const int NoShot = 0, Bomb = 1, Shell = 2, Missile = 3, Rocket = 4;
	public const int Shots = 48, Blasts = 32;
	public const float Altitude = 5f, ChangeCooldown = 2.2f, ChangeSeconds = 0.3f;
	public const float SoldierSpeed = 5.2f, TankSpeed = 3.4f, TankTurn = 2.2f, PlaneSpeed = 9.5f, PlaneTurn = 1.9f;
	public const float BombFalls = 0.95f, BombBlast = 2.7f, BombReload = 1.8f;
	public const float ShellSpeed = 15f, ShellNear = 3.2f, ShellFar = 22f, ShellCharge = 1.1f, ShellBlast = 2.3f, ShellReload = 1.6f, BombStrikes = 1.5f;
	public const float LockSeconds = 0.8f, LockReach = 20f, LockCone = 0.5f, MissileSpeed = 15f, MissileTurn = 2.6f, MissileLives = 3.2f, MissileStrikes = 1f;
	public const float RocketSpeed = 22f, RocketSpread = 0.11f, RocketLives = 1.4f, RocketStrikes = 0.85f, RocketFoot = 0.6f, LauncherReload = 1.5f;
	public const float TankReach = 1.3f, TankPush = 5f, TankBrake = 9f, SoldierGrip = 14f, SoldierTurns = 20f, PlaneRoll = 7f, EdgeAhead = 4f, EdgeOver = 1f, EdgeMost = 7f, EdgeTurn = 2.85f, EdgeRoll = 12f;
	public const float Muzzle = 1.4f, MuzzleHigh = 1.6f, ShellLow = 2.4f, ShellHigh = 6.5f, RocketHigh = 1.2f, MissileHigh = 1.5f, MissileClimb = 0.5f, BodyHigh = 0.8f, CoverBlast = 1.15f, Reaches = 2.5f;
	public const float BarrageBlast = 2.3f, BarrageWarns = 1f, BarrageHigh = 16f, FrontEnd = 6f, FrontCloses = 3f, FrontClear = 1f;
	public const int SalvoShots = 26, PlaneVoice = 16, TankVoice = 17, LockVoice = 6, RaidVoice = 7;

	/// <summary>Start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>Every seat starts as this kind (-1: a soldier, a tank, a plane in turn round the table).</summary>
	[Property] public int TestKind { get; set; } = -1;
	/// <summary>Each seat's own starting kind, two bits a seat: 1 a soldier, 2 a tank, 3 a plane, 0 as TestKind says.</summary>
	[Property] public int TestKinds { get; set; }
	/// <summary>Seat 1 starts this many metres straight ahead of seat 0, heading the same way; negative: as far, heading back at it (0: on its own spot).</summary>
	[Property] public float TestGap { get; set; }
	/// <summary>Seat 0 starts turned this many degrees off the table's middle.</summary>
	[Property] public float TestBearing { get; set; }
	/// <summary>The bots do nothing.</summary>
	[Property] public bool TestStill { get; set; }
	/// <summary>One of each shot is loosed over the table this many seconds in, and every 2.5 s after (0: never).</summary>
	[Property] public float TestShots { get; set; }
	/// <summary>The barrage has closed to this radius (0: as the clock says).</summary>
	[Property] public float TestFront { get; set; }
	/// <summary>Every seat changes kind this many seconds in, and every 3 s after (0: only by its action).</summary>
	[Property] public float TestChange { get; set; }
	[Property] public float ClosingAt { get; set; } = 34f;
	/// <summary>Seconds of play in which nobody can fire.</summary>
	[Property] public float Grace { get; set; } = 2f;

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public float Front;           // the radius the barrage has closed to; outside it shells fall
	[Local] public int ShotNext;
	[Local] public int BlastNext;
	[Local] public bool Opened;           // play has begun this round
	[Local] public bool Ended;            // the table's back is breaking
	[Local] public float BrokeAt;         // Clock the storey began to break
	[Local] public int Salvo;             // the last barrage's blasts so far
	[Local] public int Outs;              // seats put out this round
	[Local] public int Barrages;          // barrage shells called this round
	[Local] public float BarrageAt;       // Elapsed at which the next one is called
	[Local] public float StagedAt;        // seconds into play at which TestShots next looses
	[Local] public float ChangeAt;        // seconds into play at which TestChange next changes everyone
	[Local] public float LoudAt;          // Clock of the last blast heard at full volume
	[Local] public Vector4 Engine;        // the two engine voices: the plane's volume, pitch, the tank's volume, pitch
	[Local] public Vector4 Alert;         // the lock tone's volume, pitch, how far the siren is up
	[Buffer( Party.Max )] public Vector4[] Form;    // its kind, Clock it last changed, the kind it was before, Clock it may change again
	[Buffer( Party.Max )] public Vector4[] Unit;    // x, y, z (metres; y is its height above the storey's floor), heading (radians, 0 = +z)
	[Buffer( Party.Max )] public Vector4[] UnitGo;  // velocity x, y, z, how hard it is turning (its bank or its tracks)
	[Buffer( Party.Max )] public Vector4[] Aim;     // what it is winding up 0..1 (the tank's range, the soldier's lock), the seat it has locked + 1, Clock it last fired, Clock it may fire again
	[Buffer( Party.Max )] public Vector4[] Fate;    // Clock it was put out (0: not), the weapon that did it, the seat that fired it (-1: the barrage), the kind it was
	[Buffer( Party.Max )] public Vector4[] Hand;    // 1 while its action was held, 1 while its second key was, unused, the way the table's edge is turning a plane back (-1, 1; 0: it flies free)
	[Buffer( Party.Max )] public Vector4[] Path;    // a change's glide over ChangeSeconds: from x, z, to x, z
	[Buffer( Shots )] public Vector4[] Shot;        // x, y, z, its weapon (NoShot: a free slot)
	[Buffer( Shots )] public Vector4[] ShotGo;      // velocity x, y, z, Clock it was fired
	[Buffer( Shots )] public Vector4[] ShotIs;      // the seat that fired it (-1: the barrage), the seat a missile is after + 1, Clock it lands or gives out, where a lobbed one will land along its line (metres from where it was fired)
	[Buffer( Shots )] public Vector4[] ShotTo;      // a bomb's or a shell's burst: x, its height above the floor, z, its blast's radius
	[Buffer( Blasts )] public Vector4[] Blast;      // x, z, Clock it went off (0: none), its weapon
	[Buffer( Blasts )] public Vector4[] BlastIs;    // the seat that fired it, its radius, its height above the floor, 1 = it took someone

	public static int Next( int kind ) => (kind + 2) % Kinds;
	/// <summary>Whether a weapon can kill a kind at all: the kind the triangle names, and the kind that fires it.</summary>
	public static bool Kills( int weapon, int kind ) => weapon == Bomb ? kind != Soldier : weapon == Shell ? kind != Plane : weapon != NoShot && kind != Tank;
	/// <summary>The kill the triangle names: the bomb on a tank, the shell on a soldier, the missile on a plane.</summary>
	public static bool Easy( int weapon, int kind ) => (weapon == Bomb && kind == Tank) || (weapon == Shell && kind == Soldier) || (weapon == Missile && kind == Plane);
	public static Vector2 SpawnAt( int k )
	{
		float turn = 6.2831853f * (k * 3 % Party.Max) / Party.Max + 0.3927f;
		return new Vector2( sin( turn ), cos( turn ) ) * WarTable.SpawnRing;
	}
	/// <summary>How far from the tank a shell wound up this much (0..1) lands.</summary>
	public static float Range( float wound ) => mix( ShellNear, ShellFar, clamp( wound, 0f, 1f ) );
	/// <summary>The top of that shell's arc above the floor. It is in the air for Range / ShellSpeed seconds.</summary>
	public static float Apex( float wound ) => mix( ShellLow, ShellHigh, clamp( wound, 0f, 1f ) );
	/// <summary>The body radius of a kind on the ground.</summary>
	public static float Girth( int kind ) => kind == Tank ? TankReach : Party.Reach;
	static float Wrapped( float a ) => a - 6.2831853f * floor( (a + 3.1415927f) / 6.2831853f );
	static float Turned( float from, float to, float most ) => from + clamp( Wrapped( to - from ), -most, most );
	static float Eased( float u ) => u * u * (3f - 2f * u);
	static Vector2 Capped( Vector2 v, float most ) { float far = length( v ); return far > most ? v * (most / far) : v; }
	static Vector2 Ahead( float heading ) => new Vector2( sin( heading ), cos( heading ) );
	/// <summary>How near a point comes to the stretch from a to b.</summary>
	static float Away( Vector3 p, Vector3 a, Vector3 b )
	{
		var along = b - a;
		return length( p - (a + along * clamp( dot( p - a, along ) / max( dot( along, along ), 1e-6f ), 0f, 1f )) );
	}

	public int Kind( int seat ) => (int)Form[seat].x;
	/// <summary>What Party keeps as the seat's place: x, the storey's floor plus its height, z, heading.</summary>
	public Vector4 Body( int seat ) => new Vector4( Unit[seat].x, Party.Level( Party.War ) + Unit[seat].y, Unit[seat].z, Unit[seat].w );
	public Vector4 Going( int seat ) => new Vector4( UnitGo[seat].x, UnitGo[seat].y, UnitGo[seat].z, 0f );
	/// <summary>Where on the table (x, z) what the seat would loose now comes down: the tank's shell at the range it has wound, the plane's bomb; a soldier, its own spot.</summary>
	public Vector2 Falls( int seat )
	{
		var u = Unit[seat];
		var at = new Vector2( u.x, u.z );
		int kind = (int)Form[seat].x;
		return kind == Tank ? at + Ahead( u.w ) * Range( Aim[seat].x ) : kind == Plane ? at + new Vector2( UnitGo[seat].x, UnitGo[seat].z ) * BombFalls : at;
	}
	/// <summary>The radius the barrage has closed to this far into a round of that length.</summary>
	public float Closed( float elapsed, float round )
	{
		float closing = clamp( (elapsed - ClosingAt) / max( round - FrontCloses - ClosingAt, 1f ), 0f, 1f );
		return TestFront > 0f ? TestFront : mix( WarTable.Half * 1.5f, FrontEnd, closing );
	}

	/// <summary>Where the cover and the table's edge let a body on the ground be that wants to be at `to`.</summary>
	[Rolled]
	public static Vector2 Kept( Vector2 to, float reach )
	{
		float wall = WarTable.Half - reach;
		var p = new Vector2( clamp( to.x, -wall, wall ), clamp( to.y, -wall, wall ) );
		for ( int i = 0; i < WarTable.Covers; i++ )
		{
			var mid = new Vector2( WarTable.CoverX[i], WarTable.CoverZ[i] ); var half = new Vector2( WarTable.CoverHalfX[i], WarTable.CoverHalfZ[i] );
			var near = new Vector2( clamp( p.x, mid.x - half.x, mid.x + half.x ), clamp( p.y, mid.y - half.y, mid.y + half.y ) );
			var off = p - near;
			float far = length( off );
			if ( far >= reach ) continue;
			if ( far > 1e-4f ) p = near + off * (reach / far);
			else { var from = p - mid; p = abs( from.x ) / half.x > abs( from.y ) / half.y ? new Vector2( mid.x + sign( from.x ) * (half.x + reach), p.y ) : new Vector2( p.x, mid.y + sign( from.y ) * (half.y + reach) ); }
		}
		return p;
	}

	/// <summary>Whether a body of that radius can stand at p: on the table and clear of all cover.</summary>
	[Rolled]
	public static bool Free( Vector2 p, float reach )
	{
		float wall = WarTable.Half - reach + 0.02f;
		bool free = abs( p.x ) <= wall && abs( p.y ) <= wall;
		for ( int i = 0; i < WarTable.Covers; i++ )
		{
			var mid = new Vector2( WarTable.CoverX[i], WarTable.CoverZ[i] ); var half = new Vector2( WarTable.CoverHalfX[i], WarTable.CoverHalfZ[i] );
			var near = new Vector2( clamp( p.x, mid.x - half.x, mid.x + half.x ), clamp( p.y, mid.y - half.y, mid.y + half.y ) );
			if ( length( p - near ) < reach - 0.03f ) free = false;
		}
		return free;
	}

	/// <summary>The nearest spot to `to` at which a body of that radius can stand.</summary>
	[Rolled]
	public static Vector2 Settled( Vector2 to, float reach )
	{
		var best = Kept( to, reach );
		if ( Free( best, reach ) ) return best;
		bool found = false;
		float nearest = 1e9f;
		for ( int ring = 1; ring <= 24 && !found; ring++ )
			for ( int a = 0; a < 16; a++ )
			{
				var spot = Kept( to + Ahead( 0.3927f * a ) * (0.4f * ring), reach );
				float far = length( spot - to );
				if ( far >= nearest || !Free( spot, reach ) ) continue;
				nearest = far; best = spot; found = true;
			}
		return best;
	}

	/// <summary>Whether cover stands at a spot up to that height.</summary>
	[Rolled]
	public static bool Covered( Vector2 p, float high, float pad )
	{
		bool covered = false;
		for ( int i = 0; i < WarTable.Covers; i++ )
			if ( abs( p.x - WarTable.CoverX[i] ) < WarTable.CoverHalfX[i] + pad && abs( p.y - WarTable.CoverZ[i] ) < WarTable.CoverHalfZ[i] + pad && high < WarTable.CoverHigh[i] ) covered = true;
		return covered;
	}

	/// <summary>A seat still in the round.</summary>
	bool In( Party party, int k ) => k < party.Players && party.State[k] == Party.Alive && Fate[k].x <= 0f;
	bool Gliding( int k, float now ) => Form[k].y > 0f && now - Form[k].y < ChangeSeconds;
	Vector3 Chest( int k ) => new Vector3( Unit[k].x, Unit[k].y + ((int)Form[k].x == Tank ? BodyHigh : 0f), Unit[k].z );
	/// <summary>Where a shot on its line strikes a seat: a soldier at the height a rocket flies.</summary>
	Vector3 Struck( int k ) => new Vector3( Unit[k].x, Unit[k].y + ((int)Form[k].x == Soldier ? RocketHigh : 0f), Unit[k].z );
	static Vector3 World( Party party, Vector3 at ) => new Vector3( at.x, party.Ground + at.y, at.z );

	[Rolled]
	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Front = WarTable.Half * 1.5f; ShotNext = 0; BlastNext = 0;
		Opened = false; Ended = false; BrokeAt = 0f; Salvo = 0; Outs = 0; Barrages = 0; BarrageAt = 0f; StagedAt = TestShots; ChangeAt = TestChange; LoudAt = -10f;
		Engine = new Vector4( 0f, 1f, 0f, 1f ); Alert = new Vector4( 0f, 1f, 0f, 0f );
		var first = SpawnAt( 0 );
		float bearing = atan( -first.x, -first.y ) + radians( TestBearing );
		for ( int k = 0; k < Party.Max; k++ )
		{
			int own = (TestKinds >> (k * 2)) & 3;
			int kind = own > 0 ? own - 1 : TestKind >= 0 ? clamp( TestKind, 0, Kinds - 1 ) : (k + Round) % Kinds;
			var at = SpawnAt( k );
			float heading = k == 0 ? bearing : atan( -at.x, -at.y );
			if ( k == 1 && TestGap != 0f ) { at = first + Ahead( bearing ) * abs( TestGap ); heading = TestGap > 0f ? bearing : bearing + 3.1415927f; }
			int staged = (max( party.TestTake, 1 ) - 1) * TutorialTakes.Seats + min( k, TutorialTakes.Seats - 1 );
			if ( party.TestTake > 0 && k < TutorialTakes.Seats && TutorialTakes.Placed[staged] != 0 ) { at = new Vector2( TutorialTakes.Stand[staged * 3], TutorialTakes.Stand[staged * 3 + 1] ); heading = TutorialTakes.Stand[staged * 3 + 2]; }
			if ( kind != Plane ) at = Settled( at, Girth( kind ) );
			Form[k] = new Vector4( kind, 0f, kind, 0f );
			Unit[k] = new Vector4( at.x, kind == Plane ? Altitude : 0f, at.y, heading );
			UnitGo[k] = kind == Plane ? new Vector4( sin( heading ) * PlaneSpeed, 0f, cos( heading ) * PlaneSpeed, 0f ) : Vector4.Zero;
			Aim[k] = Vector4.Zero; Fate[k] = Vector4.Zero; Hand[k] = Vector4.Zero; Path[k] = new Vector4( at.x, at.y, at.x, at.y );
		}
		for ( int i = 0; i < Shots; i++ ) { Shot[i] = Vector4.Zero; ShotGo[i] = Vector4.Zero; ShotIs[i] = Vector4.Zero; ShotTo[i] = Vector4.Zero; }
		for ( int i = 0; i < Blasts; i++ ) { Blast[i] = Vector4.Zero; BlastIs[i] = Vector4.Zero; }
	}

	void Loosed( int weapon, Vector3 at, Vector3 go, Vector4 its, Vector4 to, float now )
	{
		int slot = ShotNext % Shots;
		ShotNext++;
		Shot[slot] = new Vector4( at.x, at.y, at.z, weapon );
		ShotGo[slot] = new Vector4( go.x, go.y, go.z, now );
		ShotIs[slot] = its; ShotTo[slot] = to;
	}

	/// <summary>A shell on its arc: from `at` along `way` to come down `far` metres on after `time` seconds, its top `apex` above the floor.</summary>
	void Lobbed( int firer, Vector3 at, Vector2 way, float far, float apex, float time, float now )
	{
		float top = max( apex, at.y + 0.3f ), rise = time / (1f + sqrt( top / (top - at.y) )), pull = 2f * (top - at.y) / (rise * rise);
		var lands = new Vector2( at.x, at.z ) + way * far;
		Loosed( Shell, at, new Vector3( way.x * far / time, pull * rise, way.y * far / time ), new Vector4( firer, 0f, now + time, far ), new Vector4( lands.x, 0f, lands.y, ShellBlast ), now );
	}

	void Dropped( int firer, Vector3 at, Vector2 go, float now )
	{
		var lands = new Vector2( at.x, at.z ) + go * BombFalls;
		Loosed( Bomb, at, new Vector3( go.x, 0f, go.y ), new Vector4( firer, 0f, now + BombFalls, length( go ) * BombFalls ), new Vector4( lands.x, 0f, lands.y, BombBlast ), now );
	}

	/// <summary>A seat is hit: out of the round, its body thrown.</summary>
	void Lost( Party party, int k, int weapon, int firer, Vector3 push, float now )
	{
		if ( Fate[k].x > 0f ) return;
		int kind = Kind( k );
		Fate[k] = new Vector4( now, weapon, firer, kind );
		Aim[k] = new Vector4( 0f, 0f, Aim[k].z, Aim[k].w );
		var go = UnitGo[k];
		UnitGo[k] = Vector4.Zero;
		party.Blow( k, kind == Plane ? new Vector3( go.x * 0.7f + push.x * 0.4f, 2f, go.z * 0.7f + push.z * 0.4f ) : push );
		if ( firer >= 0 && firer != k ) party.Give( firer, 1 );
		party.Jolt( party.Bot[k] == 0 ? 0.9f : 0.5f );
		Outs++;
		if ( kind == Plane ) Sfx.At( Sounds.PlaneDown, World( party, new Vector3( Unit[k].x, Unit[k].y, Unit[k].z ) ), 0.9f, 0.94f + 0.03f * k );
	}

	/// <summary>A burst at a spot: its mark for the effects, its sound, and (lethal) whoever of the kinds it kills stands in it.</summary>
	[Rolled]
	void Blown( Party party, Vector3 at, int weapon, int firer, float radius, bool lethal, bool took, float now )
	{
		var mid = new Vector2( at.x, at.z );
		if ( lethal )
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( !In( party, k ) ) continue;
				int kind = Kind( k );
				var u = Unit[k];
				var off = new Vector2( u.x, u.z ) - mid;
				float far = length( off );
				bool dies = firer < 0 || Kills( weapon, kind );
				if ( !dies || far > radius || abs( u.y - at.y ) > Reaches ) continue;
				uint h = Random.Hash( (uint)(k * 13 + 5), (uint)party.Frames );
				float turn = 6.2832f * Random.Float( h );
				var thrown = (far > 0.2f ? off / far : Ahead( turn )) * (4.5f + 3f * Random.Float( h + 1u ));
				Lost( party, k, weapon, firer, new Vector3( thrown.x, 8.5f + 2.5f * Random.Float( h + 2u ), thrown.y ), now );
				took = true;
			}
		int slot = BlastNext % Blasts;
		BlastNext++;
		Blast[slot] = new Vector4( at.x, at.z, now, weapon );
		BlastIs[slot] = new Vector4( firer, radius, at.y, took ? 1f : 0f );
		bool loud = now - LoudAt > 0.07f;
		if ( loud ) LoudAt = now;
		float pitch = 0.92f + 0.16f * Random.Float( Random.Hash( (uint)slot, (uint)(Round + BlastNext) ) );
		int sound = weapon == Bomb ? Sounds.BombBlast : weapon == Shell ? Sounds.ShellLand : Sounds.RocketHit;
		Sfx.At( sound, World( party, new Vector3( at.x, at.y + 0.5f, at.z ) ), (loud ? 1f : 0.4f) * (firer < 0 ? 0.6f : 1f) * (lethal || took ? 1f : 0.6f), pitch );
		party.Jolt( weapon == Bomb ? 0.4f : weapon == Shell ? (firer < 0 ? 0.16f : 0.3f) : 0.12f );
	}

	/// <summary>The plane a soldier's launcher has in its sights: the one it already holds while it can, else the one nearest its line.</summary>
	[Rolled]
	int Sought( Party party, int k, int held )
	{
		var u = Unit[k];
		var at = new Vector2( u.x, u.z ); var way = Ahead( u.w );
		int pick = -1;
		float best = 1e9f;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || !In( party, j ) || Kind( j ) != Plane ) continue;
			var off = new Vector2( Unit[j].x, Unit[j].z ) - at;
			float far = length( off ), ease = j == held ? 1.25f : 1f;
			if ( far > LockReach * ease ) continue;
			float wide = far < 1.5f ? 0f : acos( clamp( dot( off, way ) / far, -1f, 1f ) );
			if ( wide > LockCone * ease ) continue;
			float cost = j == held ? -1f : wide + far * 0.01f;
			if ( cost < best ) { best = cost; pick = j; }
		}
		return pick;
	}

	/// <summary>The next kind: on the spot, clear of cover; a tank takes off as it is heading, a plane comes down where it is.</summary>
	[Rolled]
	void Changed( Party party, int k, float now )
	{
		int was = Kind( k ), kind = Next( was );
		var u = Unit[k];
		var at = new Vector2( u.x, u.z ); var to = at;
		if ( kind != Plane ) to = Settled( at, Girth( kind ) );
		Form[k] = new Vector4( kind, now, was, now + ChangeCooldown );
		Path[k] = new Vector4( at.x, at.y, to.x, to.y );
		Aim[k] = new Vector4( 0f, 0f, Aim[k].z, max( Aim[k].w, now + ChangeSeconds ) );
		Hand[k] = new Vector4( Hand[k].x, Hand[k].y, 0f, 0f );
		UnitGo[k] = kind == Plane ? new Vector4( sin( u.w ) * PlaneSpeed, 0f, cos( u.w ) * PlaneSpeed, 0f ) : Vector4.Zero;
		Sfx.At( Sounds.Morph, World( party, new Vector3( u.x, u.y + 1f, u.z ) ), party.Bot[k] == 0 ? 0.9f : 0.45f, 0.86f + 0.14f * kind );
	}

	/// <summary>What a seat's keys ask this tick: the change on its action's press, its weapon on its second key.</summary>
	[Rolled]
	void Ordered( Party party, int k, float now, float dt, bool armed, bool turned )
	{
		var wish = party.Wish[k];
		if ( TestStill && party.Bot[k] != 0 ) wish = Vector4.Zero;
		var hand = Hand[k];
		bool act = wish.z > 0.5f, fire = wish.w > 0.5f;
		bool acted = act && hand.x < 0.5f, pressed = fire && hand.y < 0.5f, released = !fire && hand.y > 0.5f;
		Hand[k] = new Vector4( act ? 1f : 0f, fire ? 1f : 0f, hand.z, hand.w );
		if ( (acted || turned) && now >= Form[k].w ) Changed( party, k, now );
		int kind = Kind( k );
		var aim = Aim[k]; var u = Unit[k];
		bool ready = armed && now >= aim.w, mine = party.Bot[k] == 0;
		var way = Ahead( u.w );
		if ( kind == Soldier )
		{
			if ( fire && ready )
			{
				int held = (int)aim.y - 1, pick = Sought( party, k, held );
				aim.x = pick < 0 ? 0f : min( (pick == held ? aim.x : 0f) + dt / LockSeconds, 1f );
				aim.y = pick + 1;
			}
			else if ( released && ready )
			{
				int after = (int)aim.y - 1;
				bool homes = aim.x >= 1f && after >= 0 && In( party, after ) && Kind( after ) == Plane;
				if ( homes )
				{
					float climb = MissileClimb;
					Loosed( Missile, new Vector3( u.x + way.x * 0.4f, MissileHigh, u.z + way.y * 0.4f ), new Vector3( way.x * cos( climb ), sin( climb ), way.y * cos( climb ) ) * MissileSpeed, new Vector4( k, after + 1, now + MissileLives, 0f ), Vector4.Zero, now );
				}
				else
				{
					float off = (Random.Float( Random.Hash( (uint)(party.Frames + k * 31), (uint)(party.Luck + Round) ) ) * 2f - 1f) * RocketSpread;
					var line = Ahead( u.w + off );
					Loosed( Rocket, new Vector3( u.x + line.x * 0.6f, RocketHigh, u.z + line.y * 0.6f ), new Vector3( line.x, 0f, line.y ) * RocketSpeed, new Vector4( k, 0f, now + RocketLives, 0f ), Vector4.Zero, now );
				}
				Sfx.At( Sounds.MissileLaunch, World( party, new Vector3( u.x, 1.4f, u.z ) ), mine ? 0.9f : 0.6f, homes ? 1f : 1.3f );
				aim = new Vector4( 0f, 0f, now, now + LauncherReload );
			}
			else { aim.x = 0f; aim.y = 0f; }
		}
		else if ( kind == Tank )
		{
			aim.y = 0f;
			if ( fire && ready ) aim.x = min( aim.x + dt / ShellCharge, 1f );
			else if ( released && ready )
			{
				float far = Range( aim.x );
				Lobbed( k, new Vector3( u.x + way.x * Muzzle, MuzzleHigh, u.z + way.y * Muzzle ), way, far - Muzzle, Apex( aim.x ), far / ShellSpeed, now );
				Sfx.At( Sounds.TankShot, World( party, new Vector3( u.x + way.x * Muzzle, MuzzleHigh, u.z + way.y * Muzzle ) ), mine ? 1f : 0.7f, 1.06f - 0.12f * aim.x );
				if ( mine ) party.Jolt( 0.22f );
				aim = new Vector4( 0f, 0f, now, now + ShellReload );
			}
			else aim.x = 0f;
		}
		else
		{
			aim.x = 0f; aim.y = 0f;
			if ( pressed && ready )
			{
				Dropped( k, new Vector3( u.x, max( u.y - 0.4f, 0.5f ), u.z ), new Vector2( UnitGo[k].x, UnitGo[k].z ), now );
				Sfx.At( Sounds.BombFall, World( party, new Vector3( u.x, u.y, u.z ) ), mine ? 0.9f : 0.6f, 0.96f + 0.02f * k );
				aim = new Vector4( 0f, 0f, now, now + BombReload );
			}
		}
		Aim[k] = aim;
	}

	/// <summary>One seat, one step of time: each kind its own way of moving.</summary>
	[Rolled]
	void Moved( Party party, int k, float h, float now )
	{
		int kind = Kind( k );
		var form = Form[k]; var u = Unit[k]; var go = UnitGo[k];
		var wish4 = party.Wish[k];
		var wish = TestStill && party.Bot[k] != 0 ? Vector2.Zero : Capped( new Vector2( wish4.x, wish4.y ), 1f );
		float since = form.y > 0f ? clamp( (now - form.y) / ChangeSeconds, 0f, 1f ) : 1f, push = length( wish );
		var at = new Vector2( u.x, u.z );
		if ( kind == Plane )
		{
			float rate = go.w, want = push > 0.15f ? clamp( Wrapped( atan( wish.x, wish.y ) - u.w ) * 5f, -PlaneTurn, PlaneTurn ) : 0f, edge = Hand[k].w, rim = WarTable.Half + EdgeOver;
			var nose = at + Ahead( u.w ) * EdgeAhead;
			bool beyond = (max( abs( at.x ), abs( at.y ) ) > rim || abs( edge ) > 0.5f) && dot( Ahead( u.w ), at ) > -0.5f * length( at );
			if ( max( abs( nose.x ), abs( nose.y ) ) > rim || beyond )
			{
				float home = Wrapped( atan( -at.x, -at.y ) - u.w );
				if ( abs( edge ) < 0.5f ) edge = abs( home ) > 2.4f && abs( want ) > 0.3f ? sign( want ) : home >= 0f ? 1f : -1f;
				want = edge * EdgeTurn;
			}
			else edge = 0f;
			rate = mix( rate, want, 1f - exp( -(abs( edge ) > 0.5f ? EdgeRoll : PlaneRoll) * h ) );
			float heading = u.w + rate * h, most = WarTable.Half + EdgeMost;
			var way = Ahead( heading );
			var next = at + way * (PlaneSpeed * h);
			next = new Vector2( clamp( next.x, -most, most ), clamp( next.y, -most, most ) );
			float high = (int)form.z == Tank ? Altitude * Eased( since ) : Altitude;
			Unit[k] = new Vector4( next.x, high, next.y, heading );
			UnitGo[k] = new Vector4( way.x * PlaneSpeed, (high - u.y) / h, way.y * PlaneSpeed, rate );
			Hand[k] = new Vector4( Hand[k].x, Hand[k].y, Hand[k].z, edge );
			return;
		}
		if ( since < 1f )
		{
			var path = Path[k];
			var next = mix( new Vector2( path.x, path.y ), new Vector2( path.z, path.w ), Eased( since ) );
			float high = (int)form.z == Plane ? Altitude * (1f - since * since) : 0f;
			Unit[k] = new Vector4( next.x, high, next.y, u.w );
			UnitGo[k] = new Vector4( (next.x - at.x) / h, (high - u.y) / h, (next.y - at.y) / h, 0f );
			return;
		}
		if ( kind == Soldier )
		{
			var v = mix( new Vector2( go.x, go.z ), wish * SoldierSpeed, 1f - exp( -SoldierGrip * h ) );
			var next = Kept( at + v * h, Party.Reach );
			v = (next - at) / h;
			Unit[k] = new Vector4( next.x, 0f, next.y, push > 0.2f ? Turned( u.w, atan( wish.x, wish.y ), SoldierTurns * h ) : u.w );
			UnitGo[k] = new Vector4( v.x, 0f, v.y, 0f );
			return;
		}
		float speed = max( dot( new Vector2( go.x, go.z ), Ahead( u.w ) ), 0f ), turning = go.w, wanted = 0f, pace = 0f;
		if ( push > 0.15f )
		{
			float off = Wrapped( atan( wish.x, wish.y ) - u.w );
			wanted = clamp( off * 6f, -TankTurn, TankTurn );
			pace = TankSpeed * push * clamp( (cos( off ) - 0.25f) / 0.6f, 0f, 1f );
		}
		turning = mix( turning, wanted, 1f - exp( -12f * h ) );
		float facing = u.w + turning * h;
		speed = pace > speed ? min( speed + TankPush * h, pace ) : max( speed - TankBrake * h, pace );
		var hull = Ahead( facing );
		var kept = Kept( at + hull * (speed * h), TankReach );
		if ( !Free( kept, TankReach ) ) kept = at;
		speed = clamp( dot( kept - at, hull ) / h, 0f, speed );
		Unit[k] = new Vector4( kept.x, 0f, kept.y, facing );
		UnitGo[k] = new Vector4( hull.x * speed, 0f, hull.y * speed, turning );
	}

	/// <summary>Bodies on the ground against each other: tanks block tanks and push soldiers aside, soldiers ease apart.</summary>
	[Rolled]
	void Pushed( Party party, float h, float now )
	{
		for ( int i = 0; i < party.Players; i++ )
			for ( int j = i + 1; j < party.Players; j++ )
			{
				if ( !In( party, i ) || !In( party, j ) || Gliding( i, now ) || Gliding( j, now ) ) continue;
				int first = Kind( i ), second = Kind( j );
				if ( first == Plane || second == Plane ) continue;
				var a = new Vector2( Unit[i].x, Unit[i].z ); var b = new Vector2( Unit[j].x, Unit[j].z );
				var off = b - a;
				float far = length( off ), keep = Girth( first ) + Girth( second );
				if ( far >= keep ) continue;
				var n = far > 1e-4f ? off / far : new Vector2( 1f, 0f );
				float lap = keep - far, soft = first == Soldier && second == Soldier ? min( 12f * h, 1f ) : 1f;
				float mine = first == second ? 0.5f : first == Soldier ? 1f : 0f;
				var movedA = Kept( a - n * (lap * mine * soft), Girth( first ) ); var movedB = Kept( b + n * (lap * (1f - mine) * soft), Girth( second ) );
				if ( first == Tank && !Free( movedA, TankReach ) ) movedA = a;
				if ( second == Tank && !Free( movedB, TankReach ) ) movedB = b;
				Unit[i] = new Vector4( movedA.x, Unit[i].y, movedA.y, Unit[i].w ); Unit[j] = new Vector4( movedB.x, Unit[j].y, movedB.y, Unit[j].w );
			}
	}

	/// <summary>One shot, one step of time: its flight, what it strikes, where it bursts.</summary>
	[Rolled]
	void Flown( Party party, int i, float h, float now )
	{
		var s = Shot[i]; var g = ShotGo[i]; var its = ShotIs[i]; var to = ShotTo[i];
		int weapon = (int)s.w, firer = (int)floor( its.x + 0.5f );
		var p = new Vector3( s.x, s.y, s.z ); var v = new Vector3( g.x, g.y, g.z );
		var q = p;
		bool hit = false, spent = false;
		if ( weapon == Bomb || weapon == Shell )
		{
			float left = its.z - (now - h);
			if ( left <= h )
			{
				Shot[i] = Vector4.Zero;
				Blown( party, new Vector3( to.x, to.y, to.z ), weapon, firer, to.w, true, false, now );
				return;
			}
			float pull = 2f * (p.y - to.y + v.y * left) / (left * left);
			q = new Vector3( p.x + v.x * h, p.y + v.y * h - 0.5f * pull * h * h, p.z + v.z * h );
			v.y -= pull * h;
			if ( weapon == Bomb && firer >= 0 && q.y > Altitude - Reaches )
			{
				for ( int j = 0; j < party.Players; j++ )
				{
					if ( j == firer || !In( party, j ) || Kind( j ) != Plane || Away( Chest( j ), p, q ) > BombStrikes ) continue;
					Lost( party, j, Bomb, firer, new Vector3( v.x * 0.3f, 3f, v.z * 0.3f ), now );
					hit = true;
				}
				if ( hit )
				{
					Shot[i] = Vector4.Zero;
					Blown( party, q, Bomb, firer, 1.2f, false, true, now );
					return;
				}
			}
			if ( weapon == Shell && firer >= 0 && Covered( new Vector2( q.x, q.z ), q.y, 0.1f ) )
			{
				Shot[i] = Vector4.Zero;
				Blown( party, q, Shell, firer, CoverBlast, true, false, now );
				return;
			}
		}
		else if ( weapon == Missile )
		{
			int after = (int)its.y - 1;
			if ( after >= 0 && (!In( party, after ) || Kind( after ) != Plane) ) { after = -1; its.y = 0f; }
			var d = v / max( length( v ), 1e-4f );
			if ( after >= 0 )
			{
				var want = Chest( after ) - p;
				float far = length( want );
				if ( far > 1e-3f )
				{
					want /= far;
					float wide = acos( clamp( dot( d, want ), -1f, 1f ) ), step = MissileTurn * h, sine = sin( wide );
					if ( wide <= step ) d = want;
					else if ( sine < 0.02f ) d = d + new Vector3( d.z, 0.3f, -d.x ) * 0.05f;
					else d = d * (sin( wide - step ) / sine) + want * (sin( step ) / sine);
					d /= max( length( d ), 1e-4f );
				}
			}
			v = d * MissileSpeed;
			q = p + v * h;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == firer || !In( party, j ) || Kind( j ) == Tank || (after >= 0 && j != after) || Away( Struck( j ), p, q ) > MissileStrikes ) continue;
				Lost( party, j, Missile, firer, new Vector3( d.x * 4f, 7f, d.z * 4f ), now );
				hit = true;
			}
			spent = max( abs( q.x ), abs( q.z ) ) > WarTable.Half + EdgeMost + 3f;
			if ( hit || q.y <= 0.15f || now >= its.z || spent )
			{
				Shot[i] = Vector4.Zero;
				if ( !spent ) Blown( party, new Vector3( q.x, max( q.y, 0.15f ), q.z ), Missile, firer, 1f, false, hit, now );
				return;
			}
		}
		else
		{
			q = p + v * h;
			bool glanced = false;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == firer || !In( party, j ) ) continue;
				if ( Kind( j ) == Tank ) { if ( Away( Chest( j ), p, q ) <= TankReach ) glanced = true; continue; }
				if ( Away( Struck( j ), p, q ) > (Kind( j ) == Soldier ? RocketFoot : RocketStrikes) ) continue;
				Lost( party, j, Rocket, firer, new Vector3( v.x * 0.2f, 7f, v.z * 0.2f ), now );
				hit = true;
			}
			bool wall = glanced || Covered( new Vector2( q.x, q.z ), q.y, 0.1f ) || max( abs( q.x ), abs( q.z ) ) > WarTable.Half + 0.5f;
			if ( hit || wall || now >= its.z )
			{
				Shot[i] = Vector4.Zero;
				Blown( party, q, Rocket, firer, 0.8f, false, hit, now );
				return;
			}
		}
		Shot[i] = new Vector4( q.x, q.y, q.z, weapon );
		ShotGo[i] = new Vector4( v.x, v.y, v.z, g.w );
		ShotIs[i] = its;
	}

	/// <summary>The barrage: outside the Front shells are called down, each a second ahead, now and then on whoever is still out there; on a plane it bursts at its height.</summary>
	[Rolled]
	void Shelled( Party party, float now )
	{
		bool closing = Elapsed >= ClosingAt || TestFront > 0f;
		if ( !closing || Elapsed < BarrageAt ) return;
		float far = clamp( (Elapsed - ClosingAt) / max( party.RoundSeconds - FrontCloses - ClosingAt, 1f ), 0f, 1f ), edge = WarTable.Half + 1f;
		BarrageAt = Elapsed + mix( 0.42f, 0.15f, far );
		uint h = Random.Hash( (uint)(Barrages * 7 + 3), (uint)(party.Luck + Round * 131) );
		int aimed = -1;
		if ( (Barrages & 1) == 1 )
			for ( int n = 0; n < party.Players; n++ )
			{
				int k = (n + Barrages / 2) % party.Players;
				if ( aimed < 0 && In( party, k ) && length( new Vector2( Unit[k].x, Unit[k].z ) ) > Front ) aimed = k;
			}
		Barrages++;
		var spot = new Vector2( Random.Float( h ) * 2f - 1f, Random.Float( h + 1u ) * 2f - 1f ) * edge;
		float high = (Barrages & 3) == 0 ? Altitude : 0f;
		if ( aimed >= 0 )
		{
			float turn = 6.2832f * Random.Float( h + 2u );
			float ahead = BarrageWarns * (0.7f + 0.3f * Random.Float( h + 3u )), bank = UnitGo[aimed].w, heading = Unit[aimed].w;
			bool flies = Kind( aimed ) == Plane;
			var gone = flies && abs( bank ) > 0.05f ? new Vector2( cos( heading ) - cos( heading + bank * ahead ), sin( heading + bank * ahead ) - sin( heading ) ) * (PlaneSpeed / bank) : new Vector2( UnitGo[aimed].x, UnitGo[aimed].z ) * ahead;
			spot = new Vector2( Unit[aimed].x, Unit[aimed].z ) + gone + Ahead( turn ) * (1.2f * Random.Float( h + 4u ));
			high = flies ? Altitude : 0f;
		}
		float middle = length( spot ), least = Front + FrontClear;
		if ( middle < least ) spot = middle > 0.01f ? spot * (least / middle) : new Vector2( least, 0f );
		if ( max( abs( spot.x ), abs( spot.y ) ) > WarTable.Half + (aimed >= 0 ? EdgeMost : EdgeOver) ) return;
		Loosed( Shell, new Vector3( spot.x, BarrageHigh, spot.y ), new Vector3( 0f, -6f, 0f ), new Vector4( -1f, 0f, now + BarrageWarns, 0f ), new Vector4( spot.x, high, spot.y, BarrageBlast ), now );
	}

	/// <summary>The storey's end: a barrage rolls out from the middle over the whole table, each burst where the floor is about to let go.</summary>
	[Rolled]
	void Salvoed( Party party, float now )
	{
		for ( int n = 0; n < 6 && Salvo < SalvoShots; n++ )
		{
			float reach = WarTable.Half - 0.5f;
			var spot = Ahead( 2.39996f * Salvo ) * (sqrt( (Salvo + 0.5f) / SalvoShots ) * 17f);
			spot = new Vector2( clamp( spot.x, -reach, reach ), clamp( spot.y, -reach, reach ) );
			if ( now - BrokeAt < max( Party.Loosens( spot ) - 0.1f, 0.03f ) ) break;
			Blown( party, new Vector3( spot.x, 0f, spot.y ), (Salvo & 1) == 0 ? Shell : Bomb, -1, BarrageBlast, false, false, now );
			Salvo++;
		}
	}

	/// <summary>For pictures: one of each shot over the table, as if seat 0 had fired them.</summary>
	void Staged( Party party, float now )
	{
		Dropped( 0, new Vector3( -6f, Altitude, -2f ), new Vector2( PlaneSpeed, 0f ), now );
		Lobbed( 0, new Vector3( -8f, MuzzleHigh, 4f ), new Vector2( 1f, 0f ), 14f, Apex( 0.6f ), 14f / ShellSpeed, now );
		Loosed( Rocket, new Vector3( -9f, RocketHigh, -8.5f ), new Vector3( RocketSpeed, 0f, 0f ), new Vector4( 0f, 0f, now + RocketLives, 0f ), Vector4.Zero, now );
		bool homes = In( party, 1 ) && Kind( 1 ) == Plane;
		Loosed( Missile, new Vector3( 0f, MissileHigh, 6f ), new Vector3( 0f, sin( MissileClimb ), -cos( MissileClimb ) ) * MissileSpeed, new Vector4( 0f, homes ? 2f : 0f, now + MissileLives, 0f ), Vector4.Zero, now );
		Loosed( Shell, new Vector3( 6f, BarrageHigh, 3f ), new Vector3( 0f, -6f, 0f ), new Vector4( -1f, 0f, now + BarrageWarns, 0f ), new Vector4( 6f, 0f, 3f, BarrageBlast ), now );
	}

	/// <summary>The engines of the human's own kind and of whoever is nearest, the launcher's tone for the one locking and the one locked, the siren.</summary>
	[Rolled]
	void Heard( Party party, bool playing, float dt, float now )
	{
		int ear = -1;
		for ( int k = 0; k < party.Players; k++ ) if ( party.Bot[k] == 0 && ear < 0 ) ear = k;
		var from = ear >= 0 ? new Vector2( Unit[ear].x, Unit[ear].z ) : Vector2.Zero;
		float plane = 0f, planePitch = 1f, tank = 0f, tankPitch = 0.8f, tone = 0f, tonePitch = 1f;
		if ( playing )
		{
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( !In( party, k ) ) continue;
				int kind = Kind( k );
				var go = UnitGo[k];
				float far = length( new Vector2( Unit[k].x, Unit[k].z ) - from ), near = k == ear ? 1f : 0.55f / (1f + far * far / 120f);
				if ( kind == Plane && 0.5f * near > plane ) { plane = 0.5f * near; planePitch = 0.92f + 0.2f * abs( go.w ) / PlaneTurn + 0.1f * (1f - Unit[k].y / Altitude); }
				float pace = length( new Vector2( go.x, go.z ) ) / TankSpeed, tracks = abs( go.w ) / TankTurn, loud = (0.28f + 0.3f * pace + 0.12f * tracks) * near;
				if ( kind == Tank && loud > tank ) { tank = loud; tankPitch = 0.8f + 0.35f * pace + 0.1f * tracks; }
				int locked = (int)Aim[k].y - 1;
				if ( kind != Soldier || locked < 0 || ear < 0 ) continue;
				if ( k == ear && tone < 0.3f ) { tone = 0.3f; tonePitch = 0.8f + 0.4f * Aim[k].x; }
				else if ( locked == ear && tone < 0.4f ) { tone = 0.4f; tonePitch = 1.3f + 0.3f * Aim[k].x; }
			}
			for ( int i = 0; i < Shots; i++ )
				if ( ear >= 0 && (int)Shot[i].w == Missile && (int)ShotIs[i].y - 1 == ear ) { tone = 0.55f; tonePitch = 1.9f; }
		}
		float ease = 1f - exp( -8f * dt ), gain = Profile.Gain( Profile.Effects ), air = Profile.Gain( Profile.Ambience );
		Engine = new Vector4( mix( Engine.x, plane, ease ), mix( Engine.y, planePitch, ease ), mix( Engine.z, tank, ease ), mix( Engine.w, tankPitch, ease ) );
		Vol.Loop2D( PlaneVoice, Sounds.PlaneEngine, max( Engine.x * gain, 0.002f ), Engine.y );
		Vol.Loop2D( TankVoice, Sounds.TankEngine, max( Engine.z * gain, 0.002f ), Engine.w );
		bool raid = playing && (Elapsed >= ClosingAt || TestFront > 0f);
		Alert = new Vector4( mix( Alert.x, tone, 1f - exp( -25f * dt ) ), tone > 0f ? tonePitch : Alert.y, Alert.z + clamp( (raid ? 1f : 0f) - Alert.z, -dt * 1.5f, dt / 3f ), 0f );
		Vol.Loop2D( LockVoice, Sounds.LockTone, max( Alert.x * gain, 0.002f ), Alert.y );
		Vol.Loop2D( RaidVoice, Sounds.AirRaid, max( Alert.z * 0.3f * air, 0.002f ), 1f );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.War;
		bool coming = party.Floor == Party.War - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set || (here && Opened && party.Phase == Party.Intro) ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool playing = party.Phase == Party.Play, ending = party.Phase == Party.Break || party.Phase == Party.Fall;
		if ( playing )
		{
			Opened = true;
			Elapsed = party.Since + TestElapsed;
			Front = Closed( Elapsed, party.RoundSeconds );
			bool armed = party.Since >= Grace, turned = TestChange > 0f && party.Since >= ChangeAt;
			if ( turned ) ChangeAt += 3f;
			if ( TestShots > 0f && party.Since >= StagedAt ) { StagedAt += 2.5f; Staged( party, now ); }
			for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) ) Ordered( party, k, now, dt, armed, turned );
			int steps = clamp( (int)ceil( dt * RocketSpeed / 0.4f ), 1, 4 );
			float h = dt / steps;
			for ( int s = 0; s < steps; s++ )
			{
				float at = now - dt + h * (s + 1);
				for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) ) Moved( party, k, h, at );
				Pushed( party, h, at );
				for ( int i = 0; i < Shots; i++ ) if ( Shot[i].w > 0.5f ) Flown( party, i, h, at );
			}
			Shelled( party, now );
			party.Bounds( new Vector4( 0f, 0f, min( Front - 1f, WarTable.Half - 1.5f ), 0f ), Vector4.Zero );
		}
		else if ( ending )
		{
			if ( !Ended )
			{
				Ended = true; BrokeAt = now;
				for ( int i = 0; i < Shots; i++ ) { Shot[i] = Vector4.Zero; ShotGo[i] = Vector4.Zero; ShotIs[i] = Vector4.Zero; ShotTo[i] = Vector4.Zero; }
				for ( int k = 0; k < Party.Max; k++ ) { UnitGo[k] = Vector4.Zero; Aim[k] = new Vector4( 0f, 0f, Aim[k].z, Aim[k].w ); }
			}
			Salvoed( party, now );
		}
		Heard( party, playing, dt, now );
	}
}
