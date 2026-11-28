using static Sandbox.Gpu.Glsl;

/// <summary>
/// The skyline storey: a model city, and every seat a helicopter over it. Cargo turns up in the streets, usually one
/// piece, at most three; a helicopter that comes down over a piece hooks it, and carries it home to its own tower's
/// pad to score what it is worth. Heavy cargo slows its carrier. Two helicopters that touch both go down burning,
/// drop what they carry where they fall, and fly again from their towers a few seconds later: every race for a piece
/// is a game of chicken. The action is a short burst of speed. Nobody goes out; the storey is placed by what each
/// seat brought home. This component moves every body here; Party copies Body() and Going(). The city's layout is
/// SkyTable (tools/sky-table.mjs).
/// </summary>
[Title( "Sky" ), Category( "Party" ), Icon( "flight" ), Order( 28 )]
public sealed class Sky : GpuComponent
{
	public const int Cargos = 3, Kinds = 8, Crashes = 8;
	public const int NoCargo = 0, Waiting = 1, Slung = 2, Falling = 3;
	public const float Speed = 6.2f, Grip = 3.6f, Girth = 0.95f, HookReach = 1.5f, HookSeconds = 0.5f, RopeLong = 1.6f;
	public const float BurstSpeed = 10.5f, BurstSeconds = 0.35f, BurstCooldown = 3f, DownSeconds = 3.2f, Weighs = 0.14f;
	public const float Hover = 2.4f, BurstGrip = 3f, Turns = 10f, Hull = 0.8f, SpireKeeps = 0.4f, SpireHard = 3f, WallSoft = 2f, WallPush = 20f, WallOver = 1f;
	public const float GraceSeconds = 2f, GraceHolds = 0.3f, GraceMost = 3.5f, OpenSeconds = 3f, SpinSeconds = 1.1f, SpinRate = 14f, SpinTurns = 8f, SpinWide = 1.3f, SpinRests = 0.4f;
	public const float PerilSeconds = 1.1f, PerilWide = 1.5f, FirstCall = 1f, CallSeconds = 1f, CallHigh = 9f, CallGap = 0.4f, CargoFalls = 20f, CargoKeeps = 0.7f;
	public const float Swing = 22f, SwingDamps = 1.4f, Winch = 10f, RopeDrop = 0.2f, Frantic = 8f, SecondFrom = 0.64f, ChainSeconds = 0.9f;
	public const int RotorVoice = 16, NearVoice = 17, AlarmVoice = 6;

	/// <summary>Start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>The bots do nothing.</summary>
	[Property] public bool TestStill { get; set; }
	/// <summary>Seat 0 flies this way whatever its keys or its bot say (x, z; both 0: as they say).</summary>
	[Property] public float TestWishX { get; set; }
	[Property] public float TestWishZ { get; set; }
	/// <summary>Seat 0 bursts this many seconds in (0: only by its action).</summary>
	[Property] public float TestBurst { get; set; }
	/// <summary>This many pieces lie waiting from the start, worth 1, 2 and 3 (-1: no cargo ever turns up).</summary>
	[Property] public int TestCargo { get; set; }
	/// <summary>The first of those pieces lies here (x, z; both 0: at its own place in the table).</summary>
	[Property] public float TestCargoX { get; set; }
	[Property] public float TestCargoZ { get; set; }
	/// <summary>Seats that start with a piece slung, one bit each, three at most; they start 3.5 m in from their towers.</summary>
	[Property] public int TestCarry { get; set; }
	/// <summary>What every test piece is worth (0: 1, 2 and 3 in turn).</summary>
	[Property] public int TestWorth { get; set; }
	/// <summary>Seats 0 and 1 are set flying at each other this many seconds in (0: never), TestGap metres apart, seat 1's line TestMiss metres aside.</summary>
	[Property] public float TestCrash { get; set; }
	[Property] public float TestGap { get; set; } = 10f;
	[Property] public float TestMiss { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public int Wanted;            // how many pieces the city should hold just now (1..Cargos)
	[Local] public int Brought;           // pieces brought home this round, by everyone
	[Local] public int CrashNext;
	[Local] public bool Opened;           // play has begun this round
	[Local] public bool Ended;            // the places have been sent
	[Local] public bool Broke;            // the storey has begun to break
	[Local] public float BrokeAt;         // Clock it did
	[Local] public float SupplyAt;        // Clock from which the next piece may be called
	[Local] public int LastDrop;          // the place the last piece turned up (-1: none yet)
	[Local] public int LastKind;
	[Local] public int Calls;             // pieces called this round
	[Local] public int Downs;             // crashes this round (two helicopters each)
	[Local] public int Hooks;             // pieces hooked this round
	[Local] public int Bumps;             // hard knocks against a spire this round
	[Local] public float LoudAt;          // Clock of the last crash heard at full volume
	[Local] public float StagedAt;        // seconds into play at which TestCrash sets its two seats
	[Local] public float Driven;          // Clock until which TestCrash flies them
	[Local] public Vector4 Engine;        // the two rotor voices: the human's volume, pitch, the nearest other's volume, pitch
	[Local] public float Alert;           // the collision alarm's volume
	[Buffer( Party.Max )] public Vector4[] Craft;    // x, its height above the storey's floor, z, heading (radians, 0 = +z)
	[Buffer( Party.Max )] public Vector4[] CraftGo;  // velocity x, y, z, how hard it is turning
	[Buffer( Party.Max )] public Vector4[] Load;     // the piece it carries + 1 (0: none), Clock it hooked it, what it has brought home (the storey's score), times it has gone down
	[Buffer( Party.Max )] public Vector4[] Fell;     // Clock it went down (0: flying), where x, z, Clock it flies again
	[Buffer( Party.Max )] public Vector4[] Burst;    // Clock its last burst of speed began, Clock it may burst again, Clock it last brought a piece home, what that piece was worth
	[Buffer( Party.Max )] public int[] Rank;         // its place so far, 0 the best
	[Buffer( Party.Max )] public Vector4[] Hook;     // the waiting piece it is over + 1 (0: none), Clock it came over it (it hooks HookSeconds later), Clock until which it cannot crash or be crashed into (the round's first seconds, the grace after coming back), Clock that grace began
	[Buffer( Party.Max )] public Vector4[] Peril;    // how near a crash it is 0..1, the seat that threatens it + 1 (0: none), seconds until they touch, how far apart they would pass (metres, centre to centre)
	[Buffer( Party.Max )] public Vector4[] Hand;     // 1 while its action was held, its burst's direction x, z, Clock it last struck a spire
	[Buffer( Cargos )] public Vector4[] Cargo;       // x, its height above the floor, z, its state (NoCargo, Waiting, Slung, Falling)
	[Buffer( Cargos )] public Vector4[] CargoIs;     // which thing it is (0..Kinds-1), the seat that carries it + 1, Clock it turned up, what it is worth (1..3: also how heavy)
	[Buffer( Cargos )] public Vector4[] CargoGo;     // velocity x, y, z, how long its rope is just now (it is reeled in to RopeLong)
	[Buffer( Crashes )] public Vector4[] Crash;      // x, z, Clock (0: none), the two seats (a + 8 b; b = 8: a spire or the like)

	/// <summary>Seat k's tower: on the ring, the same every match.</summary>
	public static Vector2 TowerAt( int k )
	{
		float turn = 6.2831853f * (k * 3 % Party.Max) / Party.Max + 0.3927f;
		return new Vector2( sin( turn ), cos( turn ) ) * SkyTable.TowerRing;
	}
	public static Vector2 SpawnAt( int k ) => TowerAt( k );
	/// <summary>How much of its speed a carrier keeps under a piece worth that much.</summary>
	public static float Laden( float worth ) => 1f - Weighs * worth;
	static float Wrapped( float a ) => a - 6.2831853f * floor( (a + 3.1415927f) / 6.2831853f );
	static Vector2 Capped( Vector2 v, float most ) { float far = length( v ); return far > most ? v * (most / far) : v; }
	static Vector2 Ahead( float heading ) => new Vector2( sin( heading ), cos( heading ) );
	static Vector3 World( Party party, Vector3 at ) => new Vector3( at.x, party.Ground + at.y, at.z );

	public bool Flying( int seat ) => Fell[seat].x <= 0f;
	public int Carries( int seat ) => (int)Load[seat].x - 1;
	/// <summary>Whether a seat is in the grace in which it cannot crash.</summary>
	public bool Spared( int seat ) { var party = Scene.First<Party>(); return party.IsValid() && party.Clock < Hook[seat].z; }
	/// <summary>What Party keeps as the seat's place: x, the storey's floor plus its height, z, heading.</summary>
	public Vector4 Body( int seat ) => new Vector4( Craft[seat].x, Party.Level( Party.Sky ) + Craft[seat].y, Craft[seat].z, Craft[seat].w );
	public Vector4 Going( int seat ) => new Vector4( CraftGo[seat].x, CraftGo[seat].y, CraftGo[seat].z, 0f );

	bool In( Party party, int k ) => k < party.Players && party.State[k] == Party.Alive;

	/// <summary>Where a piece that comes down at p may lie: on the table, clear of the spires and the towers.</summary>
	[Rolled]
	public static Vector2 Legal( Vector2 p )
	{
		float wall = SkyTable.Half - 1.5f;
		p = new Vector2( clamp( p.x, -wall, wall ), clamp( p.y, -wall, wall ) );
		for ( int i = 0; i < SkyTable.Spires; i++ )
		{
			var mid = new Vector2( SkyTable.SpireX[i], SkyTable.SpireZ[i] );
			var off = p - mid;
			float far = length( off ), keep = SkyTable.SpireR[i] + CargoKeeps;
			if ( far < keep ) p = mid + (far > 1e-3f ? off / far : new Vector2( 1f, 0f )) * keep;
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			var mid = TowerAt( k );
			var off = p - mid;
			float far = length( off ), keep = SkyTable.Pad + 0.5f;
			if ( far < keep ) p = mid + (far > 1e-3f ? off / far : mid * (-1f / SkyTable.TowerRing)) * keep;
		}
		return p;
	}

	[Rolled]
	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Wanted = 1; Brought = 0; CrashNext = 0;
		Opened = false; Ended = false; Broke = false; BrokeAt = 0f; SupplyAt = 0f; LastDrop = -1; LastKind = 0; Calls = 0; Downs = 0; Hooks = 0; Bumps = 0;
		LoudAt = -10f; StagedAt = TestCrash; Driven = 0f; Engine = new Vector4( 0f, 1f, 0f, 1f ); Alert = 0f;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var at = TowerAt( k );
			Craft[k] = new Vector4( at.x, SkyTable.Altitude, at.y, atan( -at.x, -at.y ) );
			int staged = (max( party.TestTake, 1 ) - 1) * TutorialTakes.Seats + min( k, TutorialTakes.Seats - 1 );
			if ( party.TestTake > 0 && k < TutorialTakes.Seats && TutorialTakes.Placed[staged] != 0 ) Craft[k] = new Vector4( TutorialTakes.Stand[staged * 3], SkyTable.Altitude, TutorialTakes.Stand[staged * 3 + 1], TutorialTakes.Stand[staged * 3 + 2] );
			CraftGo[k] = Vector4.Zero; Load[k] = Vector4.Zero; Fell[k] = Vector4.Zero; Burst[k] = new Vector4( -10f, 0f, -10f, 0f ); Rank[k] = k;
			Hook[k] = Vector4.Zero; Peril[k] = Vector4.Zero; Hand[k] = new Vector4( 0f, 0f, 0f, -10f );
		}
		for ( int i = 0; i < Cargos; i++ ) { Cargo[i] = Vector4.Zero; CargoIs[i] = Vector4.Zero; CargoGo[i] = Vector4.Zero; }
		for ( int i = 0; i < Crashes; i++ ) Crash[i] = Vector4.Zero;
		int piece = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			if ( (TestCarry >> k & 1) == 0 || piece >= Cargos ) continue;
			var off = TowerAt( k ) * (1f - 3.5f / SkyTable.TowerRing);
			Craft[k] = new Vector4( off.x, SkyTable.Altitude, off.y, Craft[k].w );
			Cargo[piece] = new Vector4( Craft[k].x, SkyTable.Altitude - RopeDrop - RopeLong, Craft[k].z, Slung );
			CargoIs[piece] = new Vector4( piece % Kinds, k + 1, 0f, TestWorth > 0 ? min( TestWorth, 3 ) : piece + 1 );
			CargoGo[piece] = new Vector4( 0f, 0f, 0f, RopeLong );
			Load[k] = new Vector4( piece + 1, -10f, 0f, 0f );
			piece++;
		}
		for ( int n = 0; n < TestCargo && piece < Cargos; n++ )
		{
			int drop = (n * 4 + 1) % SkyTable.Drops;
			var at = n == 0 && (TestCargoX != 0f || TestCargoZ != 0f) ? new Vector2( TestCargoX, TestCargoZ ) : new Vector2( SkyTable.DropX[drop], SkyTable.DropZ[drop] );
			Cargo[piece] = new Vector4( at.x, 0f, at.y, Waiting );
			CargoIs[piece] = new Vector4( (piece + 3) % Kinds, 0f, 0f, TestWorth > 0 ? min( TestWorth, 3 ) : n + 1 );
			piece++;
		}
	}

	void Open( Party party, float now )
	{
		Opened = true;
		SupplyAt = now + max( FirstCall - Elapsed, 0f );
		float spared = now + max( OpenSeconds - party.Since, 0f );
		for ( int k = 0; k < Party.Max; k++ ) Hook[k] = new Vector4( 0f, 0f, spared, now );
	}

	/// <summary>What a seat asks this tick: its keys or its bot, or what a test makes of it.</summary>
	Vector4 Asked( Party party, int k, float now )
	{
		var wish = party.Wish[k];
		if ( TestStill && party.Bot[k] != 0 ) wish = Vector4.Zero;
		if ( k == 0 && (TestWishX != 0f || TestWishZ != 0f) ) wish = new Vector4( TestWishX, TestWishZ, wish.z, 0f );
		if ( k == 0 && TestBurst > 0f && party.Since >= TestBurst && party.Since < TestBurst + 0.1f ) wish.z = 1f;
		if ( k < 2 && now < Driven ) wish = new Vector4( k == 0 ? 1f : -1f, 0f, 0f, 0f );
		return wish;
	}

	void Marked( Vector2 at, float seats, float now )
	{
		int slot = CrashNext % Crashes;
		CrashNext++;
		Crash[slot] = new Vector4( at.x, at.y, now, seats );
	}

	/// <summary>The burst: on the action's press, off cooldown, the helicopter is thrown the way it asks, or the way it faces.</summary>
	void Ordered( Party party, int k, float now )
	{
		var wish = Asked( party, k, now );
		var hand = Hand[k];
		bool act = wish.z > 0.5f, pressed = act && hand.x < 0.5f;
		hand.x = act ? 1f : 0f;
		var burst = Burst[k];
		if ( pressed && Fell[k].x <= 0f && now >= burst.y )
		{
			var want = Capped( new Vector2( wish.x, wish.y ), 1f );
			float push = length( want );
			var way = push > 0.2f ? want / push : Ahead( Craft[k].w );
			int piece = Carries( k );
			float fast = BurstSpeed * (piece >= 0 ? Laden( CargoIs[piece].w ) : 1f);
			CraftGo[k] = new Vector4( way.x * fast, 0f, way.y * fast, CraftGo[k].w );
			Burst[k] = new Vector4( now, now + BurstCooldown, burst.z, burst.w );
			hand.y = way.x; hand.z = way.y;
			Sfx.At( Sounds.HeliBurst, World( party, new Vector3( Craft[k].x, Craft[k].y, Craft[k].z ) ), party.Bot[k] == 0 ? 0.85f : 0.4f, 0.96f + 0.02f * k );
		}
		Hand[k] = hand;
	}

	/// <summary>One seat, one step of time: a helicopter with weight, the table's soft edge and the spires; or, down, its spiral to the ground.</summary>
	[Rolled]
	void Flown( Party party, int k, float h, float now )
	{
		var c = Craft[k]; var g = CraftGo[k]; var fell = Fell[k];
		var at = new Vector2( c.x, c.z );
		if ( fell.x > 0f )
		{
			float u = clamp( (now - fell.x) / SpinSeconds, 0f, 1f ), spin = SpinRate * (1f - u);
			var spot = new Vector2( fell.y, fell.z ) + Ahead( 0.785f * k + 2.4f * Round + SpinTurns * u ) * (SpinWide * sin( 3.1416f * u ) * (1f - 0.5f * u) + SpinRests * u);
			float high = SkyTable.Altitude * (1f - u * u);
			Craft[k] = new Vector4( spot.x, high, spot.y, c.w + spin * h );
			CraftGo[k] = new Vector4( (spot.x - at.x) / h, (high - c.y) / h, (spot.y - at.y) / h, spin );
			return;
		}
		var wish = Asked( party, k, now );
		var want = Capped( new Vector2( wish.x, wish.y ), 1f );
		int piece = Carries( k );
		float push = length( want ), laden = piece >= 0 ? Laden( CargoIs[piece].w ) : 1f;
		var v = new Vector2( g.x, g.z );
		var burst = Burst[k]; var hand = Hand[k];
		if ( now - burst.x < BurstSeconds )
		{
			var way = push > 0.2f ? want / push : new Vector2( hand.y, hand.z );
			v = mix( v, way * (BurstSpeed * laden), 1f - exp( -BurstGrip * h ) );
		}
		else v = mix( v, want * (Speed * laden), 1f - exp( -(push > 0.05f ? Grip : Hover) * h ) );
		float soft = SkyTable.Half - WallSoft, most = SkyTable.Half + WallOver;
		if ( abs( at.x ) > soft ) v.x -= sign( at.x ) * WallPush * (abs( at.x ) - soft) * h;
		if ( abs( at.y ) > soft ) v.y -= sign( at.y ) * WallPush * (abs( at.y ) - soft) * h;
		var next = at + v * h;
		if ( abs( next.x ) > most ) { next.x = sign( next.x ) * most; if ( v.x * next.x > 0f ) v.x = 0f; }
		if ( abs( next.y ) > most ) { next.y = sign( next.y ) * most; if ( v.y * next.y > 0f ) v.y = 0f; }
		for ( int i = 0; i < SkyTable.Spires; i++ )
		{
			var mid = new Vector2( SkyTable.SpireX[i], SkyTable.SpireZ[i] );
			var off = next - mid;
			float far = length( off ), keep = SkyTable.SpireR[i] + Hull;
			if ( far >= keep ) continue;
			var n = far > 1e-3f ? off / far : Ahead( c.w ) * -1f;
			next = mid + n * keep;
			float into = dot( v, n );
			if ( into >= 0f ) continue;
			if ( into > -1.5f ) { v -= n * into; continue; }
			v = (v - n * (into * 1.5f)) * SpireKeeps;
			Burst[k] = new Vector4( min( burst.x, now - BurstSeconds ), burst.y, burst.z, burst.w );
			if ( into > -SpireHard || now - hand.w < 0.3f ) continue;
			hand.w = now; Hand[k] = hand; Bumps++;
			Marked( mid + n * SkyTable.SpireR[i], k + 64f, now );
			Sfx.At( Sounds.Hit, World( party, new Vector3( next.x, c.y, next.y ) ), clamp( -into / 12f, 0.4f, 1f ) * (party.Bot[k] == 0 ? 1f : 0.5f), 0.7f + 0.02f * k );
			if ( party.Bot[k] == 0 ) party.Jolt( clamp( -into / 20f, 0.2f, 0.5f ) );
		}
		float rate = g.w, wanted = length( v ) > 0.8f ? clamp( Wrapped( atan( v.x, v.y ) - c.w ) * 10f, -Turns, Turns ) : 0f;
		rate = mix( rate, wanted, 1f - exp( -14f * h ) );
		Craft[k] = new Vector4( next.x, SkyTable.Altitude, next.y, c.w + rate * h );
		CraftGo[k] = new Vector4( v.x, 0f, v.y, rate );
	}

	/// <summary>A helicopter goes down where it is, and lets go of what it carried.</summary>
	void Downed( int k, float now, float again )
	{
		var c = Craft[k];
		Fell[k] = new Vector4( now, c.x, c.z, again );
		int piece = Carries( k );
		if ( piece >= 0 )
		{
			Cargo[piece] = new Vector4( Cargo[piece].x, Cargo[piece].y, Cargo[piece].z, Falling );
			CargoIs[piece] = new Vector4( CargoIs[piece].x, 0f, CargoIs[piece].z, CargoIs[piece].w );
			CargoGo[piece] = new Vector4( 0f, min( CargoGo[piece].y, 0f ), 0f, 0f );
		}
		Load[k] = new Vector4( 0f, Load[k].y, Load[k].z, Load[k].w + 1f );
		Burst[k] = new Vector4( min( Burst[k].x, now - BurstSeconds ), Burst[k].y, Burst[k].z, Burst[k].w );
		Hook[k] = new Vector4( 0f, 0f, Hook[k].z, Hook[k].w );
		Peril[k] = Vector4.Zero;
	}

	void Crashed( Party party, int i, int j, float now )
	{
		var mid = new Vector2( Craft[i].x + Craft[j].x, Craft[i].z + Craft[j].z ) * 0.5f;
		Downed( i, now, now + DownSeconds ); Downed( j, now, now + DownSeconds );
		Marked( mid, i + 8f * j, now );
		Downs++;
		bool loud = now - LoudAt > 0.15f, mine = party.Bot[i] == 0 || party.Bot[j] == 0;
		if ( loud ) LoudAt = now;
		Sfx.At( Sounds.HeliCrash, World( party, new Vector3( mid.x, SkyTable.Altitude, mid.y ) ), (loud ? 1f : 0.45f) * (mine ? 1f : 0.8f), 0.92f + 0.16f * Random.Float( Random.Hash( (uint)Downs, (uint)Round ) ) );
		party.Jolt( mine ? 1f : 0.55f );
	}

	/// <summary>The heart of it: two flying helicopters that touch both go down. One in its grace is passed through, and keeps its grace while it is.</summary>
	[Rolled]
	void Struck( Party party, float now )
	{
		for ( int i = 0; i < party.Players; i++ )
			for ( int j = i + 1; j < party.Players; j++ )
			{
				if ( !In( party, i ) || !In( party, j ) || Fell[i].x > 0f || Fell[j].x > 0f ) continue;
				if ( length( new Vector2( Craft[j].x - Craft[i].x, Craft[j].z - Craft[i].z ) ) >= 2f * Girth ) continue;
				var a = Hook[i]; var b = Hook[j];
				bool first = now < a.z, second = now < b.z;
				if ( first ) Hook[i] = new Vector4( a.x, a.y, max( a.z, min( now + GraceHolds, a.w + GraceMost ) ), a.w );
				if ( second ) Hook[j] = new Vector4( b.x, b.y, max( b.z, min( now + GraceHolds, b.w + GraceMost ) ), b.w );
				if ( !first && !second ) Crashed( party, i, j, now );
			}
	}

	/// <summary>One piece, one step of time: coming in, swinging under its carrier on the rope, or falling from a crash.</summary>
	[Rolled]
	void Swung( Party party, int i, float h, float now )
	{
		var c = Cargo[i]; var its = CargoIs[i]; var go = CargoGo[i];
		int state = (int)c.w;
		if ( state == Waiting )
		{
			if ( c.y <= 0f ) return;
			float u = 1f - clamp( (its.z - now) / CallSeconds, 0f, 1f ), high = CallHigh * (1f - u * u);
			if ( u >= 1f ) Sfx.At( Sounds.CargoThud, World( party, new Vector3( c.x, 0.3f, c.z ) ), 0.6f, 1.1f - 0.08f * its.w );
			Cargo[i] = new Vector4( c.x, high, c.z, Waiting );
			CargoGo[i] = new Vector4( 0f, (high - c.y) / h, 0f, 0f );
			return;
		}
		if ( state == Falling )
		{
			var rest = Legal( new Vector2( c.x, c.z ) );
			var q = mix( new Vector2( c.x, c.z ), rest, 1f - exp( -8f * h ) );
			float drop = go.y - CargoFalls * h, high = c.y + drop * h;
			if ( high > 0f ) { Cargo[i] = new Vector4( q.x, high, q.y, Falling ); CargoGo[i] = new Vector4( 0f, drop, 0f, 0f ); return; }
			Cargo[i] = new Vector4( rest.x, 0f, rest.y, Waiting );
			CargoIs[i] = new Vector4( its.x, 0f, now, its.w );
			CargoGo[i] = Vector4.Zero;
			Sfx.At( Sounds.CargoThud, World( party, new Vector3( rest.x, 0.3f, rest.y ) ), 1f, 1.05f - 0.1f * its.w );
			return;
		}
		if ( state != Slung ) return;
		int k = clamp( (int)its.y - 1, 0, Party.Max - 1 );
		var anchor = new Vector3( Craft[k].x, Craft[k].y - RopeDrop, Craft[k].z );
		float rope = max( RopeLong, SkyTable.Altitude + 0.5f - Winch * (now - Load[k].y) );
		var p = new Vector3( c.x, c.y, c.z );
		var v = new Vector3( go.x, go.y - Swing * h, go.z ) * exp( -SwingDamps * h );
		var to = p + v * h;
		var d = to - anchor;
		float len = length( d );
		if ( len > rope ) to = anchor + d * (rope / len);
		to.y = clamp( to.y, 0f, anchor.y - 0.35f * min( rope, RopeLong ) );
		v = (to - p) / h;
		float fast = length( v );
		if ( fast > 30f ) v *= 30f / fast;
		Cargo[i] = new Vector4( to.x, to.y, to.z, Slung );
		CargoGo[i] = new Vector4( v.x, v.y, v.z, rope );
	}

	void Returned( int k, float now )
	{
		var at = TowerAt( k );
		Craft[k] = new Vector4( at.x, SkyTable.Altitude, at.y, atan( -at.x, -at.y ) );
		CraftGo[k] = Vector4.Zero; Fell[k] = Vector4.Zero;
		Hook[k] = new Vector4( 0f, 0f, now + GraceSeconds, now );
	}

	void Delivered( Party party, int k, int piece, float now )
	{
		float worth = CargoIs[piece].w;
		Load[k] = new Vector4( 0f, Load[k].y, Load[k].z + worth, Load[k].w );
		Burst[k] = new Vector4( Burst[k].x, Burst[k].y, now, worth );
		Cargo[piece] = new Vector4( Cargo[piece].x, Cargo[piece].y, Cargo[piece].z, NoCargo );
		CargoIs[piece] = new Vector4( CargoIs[piece].x, 0f, CargoIs[piece].z, worth );
		CargoGo[piece] = Vector4.Zero;
		Brought++;
		SupplyAt = max( SupplyAt, now + CallGap );
		var tower = TowerAt( k );
		Sfx.At( Sounds.DeliverChime, World( party, new Vector3( tower.x, SkyTable.Altitude, tower.y ) ), party.Bot[k] == 0 ? 1f : 0.6f, 0.88f + 0.12f * worth );
	}

	/// <summary>Each seat's business: coming back from a crash, bringing its piece home, hooking the piece it has stayed over.</summary>
	[Rolled]
	void Worked( Party party, float now )
	{
		for ( int n = 0; n < party.Players; n++ )
		{
			int k = (n + party.Frames) % party.Players;
			if ( !In( party, k ) ) continue;
			if ( Fell[k].x > 0f )
			{
				if ( now >= Fell[k].w ) Returned( k, now );
				continue;
			}
			var at = new Vector2( Craft[k].x, Craft[k].z );
			int piece = Carries( k );
			if ( piece >= 0 )
			{
				if ( length( at - TowerAt( k ) ) < SkyTable.Pad ) Delivered( party, k, piece, now );
				continue;
			}
			int over = -1;
			float nearest = HookReach;
			for ( int i = 0; i < Cargos; i++ )
			{
				if ( (int)Cargo[i].w != Waiting || now < CargoIs[i].z ) continue;
				float far = length( new Vector2( Cargo[i].x, Cargo[i].z ) - at );
				if ( far < nearest ) { nearest = far; over = i; }
			}
			var hook = Hook[k];
			if ( over < 0 ) { Hook[k] = new Vector4( 0f, 0f, hook.z, hook.w ); continue; }
			if ( (int)hook.x - 1 != over ) { Hook[k] = new Vector4( over + 1, now, hook.z, hook.w ); continue; }
			if ( now - hook.y < HookSeconds ) continue;
			Hook[k] = new Vector4( 0f, 0f, hook.z, hook.w );
			Load[k] = new Vector4( over + 1, now, Load[k].z, Load[k].w );
			Cargo[over] = new Vector4( Cargo[over].x, Cargo[over].y, Cargo[over].z, Slung );
			CargoIs[over] = new Vector4( CargoIs[over].x, k + 1, CargoIs[over].z, CargoIs[over].w );
			CargoGo[over] = new Vector4( 0f, 0f, 0f, SkyTable.Altitude + 0.5f );
			Hooks++;
			Sfx.At( Sounds.HookClunk, World( party, new Vector3( at.x, SkyTable.Altitude - 0.5f, at.y ) ), party.Bot[k] == 0 ? 0.9f : 0.5f, 1.08f - 0.08f * CargoIs[over].w );
		}
	}

	/// <summary>How many pieces the city holds this far into the round: one, two in the last third, three in the last seconds; fewer seats, fewer pieces.</summary>
	int Wants( Party party, float left )
	{
		float part = Elapsed / max( party.RoundSeconds, 1f );
		bool frantic = left < Frantic;
		int want = frantic ? 3 : part >= (party.Players >= 7 ? 0.5f : SecondFrom) ? 2 : 1;
		int most = party.Players <= 2 ? (frantic ? 2 : 1) : party.Players == 3 ? 2 : Cargos;
		return min( want, most );
	}

	/// <summary>The city is short of a piece: one is called to a place that is not the last, clear of the others and by choice far from the leader's tower.</summary>
	[Rolled]
	void Supplied( Party party, float left, float now )
	{
		if ( TestCargo < 0 || now < SupplyAt ) return;
		int live = 0, free = -1;
		for ( int i = 0; i < Cargos; i++ )
		{
			if ( (int)Cargo[i].w != NoCargo ) live++;
			else if ( free < 0 ) free = i;
		}
		if ( live >= Wanted || free < 0 ) return;
		int leader = -1;
		for ( int k = 0; k < party.Players; k++ ) if ( Rank[k] == 0 && Load[k].z > 0f ) leader = k;
		uint h = Random.Hash( (uint)(Calls * 13 + 7), (uint)(party.Luck + Round * 131) );
		int pick = -1;
		float best = -1e9f;
		for ( int d = 0; d < SkyTable.Drops; d++ )
		{
			if ( d == LastDrop ) continue;
			var p = new Vector2( SkyTable.DropX[d], SkyTable.DropZ[d] );
			bool taken = false;
			for ( int s = 0; s < SkyTable.Spires; s++ )
				if ( length( p - new Vector2( SkyTable.SpireX[s], SkyTable.SpireZ[s] ) ) < SkyTable.SpireR[s] + 0.3f ) taken = true;
			for ( int i = 0; i < Cargos; i++ )
				if ( (int)Cargo[i].w != NoCargo && length( p - new Vector2( Cargo[i].x, Cargo[i].z ) ) < 5f ) taken = true;
			if ( taken ) continue;
			float score = 5f * Random.Float( h + 16u + (uint)d );
			if ( leader >= 0 ) score += 0.35f * min( length( p - TowerAt( leader ) ), 14f );
			for ( int k = 0; k < party.Players; k++ )
				if ( Fell[k].x <= 0f && length( p - new Vector2( Craft[k].x, Craft[k].z ) ) < 3f ) score -= 2.5f;
			if ( score > best ) { best = score; pick = d; }
		}
		if ( pick < 0 ) return;
		float late = clamp( Elapsed / max( party.RoundSeconds, 1f ), 0f, 1f ), roll = Random.Float( h + 1u );
		bool frantic = left < Frantic;
		float three = frantic ? 0.4f : 0.06f + 0.2f * late * late, two = frantic ? 0.35f : 0.2f + 0.2f * late;
		int worth = roll < three ? 3 : roll < three + two ? 2 : 1;
		int kind = (LastKind + 1 + (int)(Random.Hash( h, 3u ) % (uint)(Kinds - 1))) % Kinds;
		Cargo[free] = new Vector4( SkyTable.DropX[pick], CallHigh, SkyTable.DropZ[pick], Waiting );
		CargoIs[free] = new Vector4( kind, 0f, now + CallSeconds, worth );
		CargoGo[free] = Vector4.Zero;
		LastDrop = pick; LastKind = kind; Calls++;
		SupplyAt = now + CallGap;
		Sfx.Flat( Sounds.CargoCall, 0.55f, 0.94f + 0.08f * worth );
	}

	/// <summary>Each seat's warning: the flying helicopter it will touch soonest as both are going, and how soon.</summary>
	[Rolled]
	void Warned( Party party, float now )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			var peril = Vector4.Zero;
			if ( In( party, k ) && Fell[k].x <= 0f && now >= Hook[k].z )
				for ( int j = 0; j < party.Players; j++ )
				{
					if ( j == k || !In( party, j ) || Fell[j].x > 0f || now < Hook[j].z ) continue;
					var r = new Vector2( Craft[j].x - Craft[k].x, Craft[j].z - Craft[k].z );
					var w = new Vector2( CraftGo[j].x - CraftGo[k].x, CraftGo[j].z - CraftGo[k].z );
					float closing = -dot( r, w ), ww = dot( w, w );
					if ( closing <= 0f || ww < 0.25f ) continue;
					float nearest = min( closing / ww, PerilSeconds * 2f ), miss = length( r + w * nearest ), touch = 2f * Girth;
					float when = max( nearest - sqrt( max( touch * touch - miss * miss, 0f ) / ww ), 0f );
					float danger = (1f - smoothstep( touch, touch * PerilWide, miss )) * clamp( 1.15f - when / PerilSeconds, 0f, 1f );
					if ( danger > peril.x ) peril = new Vector4( danger, j + 1, when, miss );
				}
			Peril[k] = peril;
		}
	}

	[Rolled]
	void Ranked( Party party )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			var mine = Load[k];
			for ( int j = 0; j < party.Players; j++ )
			{
				var its = Load[j];
				if ( j != k && (its.z > mine.z || (its.z == mine.z && (its.w < mine.w || (its.w == mine.w && j < k)))) ) ahead++;
			}
			Rank[k] = k < party.Players ? ahead : k;
		}
	}

	/// <summary>The storey breaks: the helicopters still up go down one after another.</summary>
	[Rolled]
	void Chained( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( !In( party, k ) || Fell[k].x > 0f || now - BrokeAt < 0.08f + ChainSeconds * k / max( party.Players, 1 ) ) continue;
			var at = new Vector2( Craft[k].x, Craft[k].z );
			Downed( k, now, now + 1000f );
			Load[k] = new Vector4( 0f, Load[k].y, Load[k].z, Load[k].w - 1f );
			Marked( at, k + 64f, now );
			Sfx.At( Sounds.HeliCrash, World( party, new Vector3( at.x, SkyTable.Altitude, at.y ) ), 0.5f, 0.85f + 0.05f * k );
		}
	}

	/// <summary>For pictures: seats 0 and 1 set on one line over the table's north, flying at each other.</summary>
	void Staged( Party party, float now )
	{
		StagedAt += 100000f; Driven = now + 1.6f;
		for ( int k = 0; k < 2; k++ )
		{
			float side = k == 0 ? -1f : 1f;
			Craft[k] = new Vector4( side * TestGap * 0.5f, SkyTable.Altitude, 8.5f + (k == 1 ? TestMiss : 0f), -side * 1.5708f );
			CraftGo[k] = new Vector4( -side * Speed * (Carries( k ) >= 0 ? Laden( CargoIs[Carries( k )].w ) : 1f), 0f, 0f, 0f );
			Fell[k] = Vector4.Zero;
			Hook[k] = new Vector4( 0f, 0f, 0f, now - 10f );
		}
	}

	/// <summary>The human's own rotor and the nearest other's, and the alarm when another helicopter is about to touch it.</summary>
	[Rolled]
	void Heard( Party party, bool live, float dt, float now )
	{
		int ear = -1;
		for ( int k = 0; k < party.Players; k++ ) if ( party.Bot[k] == 0 && ear < 0 ) ear = k;
		var from = ear >= 0 ? new Vector2( Craft[ear].x, Craft[ear].z ) : Vector2.Zero;
		float own = 0f, ownPitch = 1f, near = 0f, nearPitch = 1f, alarm = 0f;
		if ( live )
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( !In( party, k ) ) continue;
				float up = Fell[k].x <= 0f ? 1f : clamp( 1f - (now - Fell[k].x) / SpinSeconds, 0f, 1f );
				float pace = min( length( new Vector2( CraftGo[k].x, CraftGo[k].z ) ) / Speed, 1.8f ), loud = (0.3f + 0.14f * pace) * up, pitch = (0.92f + 0.16f * pace) * (0.55f + 0.45f * up);
				if ( k == ear ) { own = loud; ownPitch = pitch; continue; }
				float far = length( new Vector2( Craft[k].x, Craft[k].z ) - from );
				loud *= 0.6f / (1f + far * far / 40f);
				if ( loud > near ) { near = loud; nearPitch = pitch * 1.07f; }
			}
		if ( live && ear >= 0 ) alarm = Peril[ear].x;
		float ease = 1f - exp( -8f * dt ), gain = Profile.Gain( Profile.Effects );
		Engine = new Vector4( mix( Engine.x, own, ease ), mix( Engine.y, ownPitch, ease ), mix( Engine.z, near, ease ), mix( Engine.w, nearPitch, ease ) );
		Alert = mix( Alert, alarm, 1f - exp( -(alarm > Alert ? 30f : 10f) * dt ) );
		Vol.Loop2D( RotorVoice, Sounds.HeliRotor, max( Engine.x * gain, 0.002f ), Engine.y );
		Vol.Loop2D( NearVoice, Sounds.HeliRotor, max( Engine.z * gain, 0.002f ), Engine.w );
		Vol.Loop2D( AlarmVoice, Sounds.HeliAlarm, max( Alert * 0.55f * gain, 0.002f ), 1f + 0.3f * Alert );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Sky;
		bool coming = party.Floor == Party.Sky - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set || (here && Opened && party.Phase == Party.Intro) ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool playing = party.Phase == Party.Play && !Ended, ending = party.Phase == Party.Break || party.Phase == Party.Fall;
		if ( party.Phase == Party.Play ) Elapsed = party.Since + TestElapsed;
		float left = max( party.RoundSeconds - Elapsed, 0f );
		int steps = clamp( (int)ceil( dt / 0.0125f ), 1, 4 );
		float h = dt / steps;
		if ( playing )
		{
			if ( !Opened ) Open( party, now );
			Wanted = Wants( party, left );
			if ( TestCrash > 0f && party.Since >= StagedAt ) Staged( party, now );
			for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) ) Ordered( party, k, now );
			for ( int s = 0; s < steps; s++ )
			{
				float at = now - dt + h * (s + 1);
				for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) ) Flown( party, k, h, at );
				Struck( party, at );
				for ( int i = 0; i < Cargos; i++ ) Swung( party, i, h, at );
			}
			Worked( party, now );
			Ranked( party );
			Supplied( party, left, now );
			Warned( party, now );
			party.Bounds( new Vector4( 0f, 0f, SkyTable.Half - WallSoft, 0f ), Vector4.Zero );
		}
		else if ( ending )
		{
			if ( !Broke )
			{
				Broke = true; BrokeAt = now;
				for ( int k = 0; k < Party.Max; k++ ) Peril[k] = Vector4.Zero;
			}
			Chained( party, now );
			for ( int s = 0; s < steps; s++ )
			{
				float at = now - dt + h * (s + 1);
				for ( int k = 0; k < party.Players; k++ ) if ( In( party, k ) ) Flown( party, k, h, at );
				for ( int i = 0; i < Cargos; i++ ) Swung( party, i, h, at );
			}
		}
		Ranked( party );
		Heard( party, party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break, dt, now );
		if ( !playing || left >= 0.12f ) return;
		Ended = true;
		for ( int k = 0; k < party.Players; k++ ) party.Placed( k, Rank[k] + 1 );
		party.Finish();
	}
}
