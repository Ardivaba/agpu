using static Sandbox.Gpu.Glsl;

/// <summary>The flood's shapes, shared by its simulation and its drawing: the pool's ripples, the whirlpool's flow and funnel, the swell.</summary>
public static class FloodSea
{
	public const float Tau = 6.2831853f, Pi = 3.14159265f;

	public static float Hash( Vector2 p )
	{
		var q = fract( new Vector3( p.x, p.y, p.x ) * 0.1031f );
		q += dot( q, new Vector3( q.y, q.z, q.x ) + 33.33f );
		return fract( (q.x + q.y) * q.z );
	}

	public static float Noise( Vector2 p )
	{
		var i = floor( p );
		var f = fract( p );
		f = f * f * (new Vector2( 3f, 3f ) - 2f * f);
		float a = Hash( i ), b = Hash( i + new Vector2( 1f, 0f ) ), c = Hash( i + new Vector2( 0f, 1f ) ), d = Hash( i + new Vector2( 1f, 1f ) );
		return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
	}

	static Vector2 Slope( Vector2 p, Vector2 d, float wavelength, float amplitude, float speed, float time )
	{
		float k = Tau / wavelength;
		return d * (amplitude * k * cos( k * dot( d, p ) - speed * k * time ));
	}

	static float Wave( Vector2 p, Vector2 d, float wavelength, float amplitude, float speed, float time )
	{
		float k = Tau / wavelength;
		return amplitude * sin( k * dot( d, p ) - speed * k * time );
	}

	public static Vector2 RippleSlope( Vector2 p, float time, float steep )
	{
		return Slope( p, new Vector2( 0.82f, 0.57f ), 5.2f, 0.05f * steep, 1.3f, time )
			+ Slope( p, new Vector2( -0.45f, 0.89f ), 2.9f, 0.03f * steep, 1.1f, time )
			+ Slope( p, new Vector2( 0.3f, -0.95f ), 1.6f, 0.016f * steep, 0.9f, time )
			+ Slope( p, new Vector2( -0.9f, -0.44f ), 0.85f, 0.008f * steep, 0.7f, time );
	}

	public static float Ripple( Vector2 p, float time, float steep )
	{
		return Wave( p, new Vector2( 0.82f, 0.57f ), 5.2f, 0.05f * steep, 1.3f, time )
			+ Wave( p, new Vector2( -0.45f, 0.89f ), 2.9f, 0.03f * steep, 1.1f, time )
			+ Wave( p, new Vector2( 0.3f, -0.95f ), 1.6f, 0.016f * steep, 0.9f, time )
			+ Wave( p, new Vector2( -0.9f, -0.44f ), 0.85f, 0.008f * steep, 0.7f, time );
	}

	public static float Caustic( Vector2 p, float time )
	{
		float a = Noise( p * 0.9f + new Vector2( time * 0.21f, time * 0.13f ) );
		float b = Noise( p * 1.7f - new Vector2( time * 0.17f, -time * 0.23f ) );
		float c = Noise( p * 0.5f + new Vector2( -time * 0.07f, time * 0.11f ) );
		return pow( clamp( 1f - abs( a + b - 1f ) - 0.35f * abs( c - 0.5f ), 0f, 1f ), 4f );
	}

	public static float Wrap( float angle ) => angle - Tau * floor( (angle + Pi) / Tau );
	public static Vector2 Ahead( float heading ) => new Vector2( sin( heading ), cos( heading ) );

	public static Vector4 Mul( Vector4 a, Vector4 b )
	{
		var av = new Vector3( a.x, a.y, a.z ); var bv = new Vector3( b.x, b.y, b.z );
		var v = av * b.w + bv * a.w + cross( av, bv );
		return new Vector4( v.x, v.y, v.z, a.w * b.w - dot( av, bv ) );
	}

	/// <summary>A hull's rotation (metres, +Y up, the bow along +Z): rolled about its length, pitched about its beam, then turned to its heading.</summary>
	public static Vector4 Pose( float heading, float pitch, float roll )
	{
		var turned = new Vector4( 0f, sin( heading * 0.5f ), 0f, cos( heading * 0.5f ) );
		var pitched = new Vector4( sin( pitch * 0.5f ), 0f, 0f, cos( pitch * 0.5f ) );
		var rolled = new Vector4( 0f, 0f, sin( roll * 0.5f ), cos( roll * 0.5f ) );
		return Mul( turned, Mul( pitched, rolled ) );
	}

	/// <summary>The water's own velocity: round the plughole and into it inside the whirlpool, a slow creep toward it outside.</summary>
	public static Vector2 Flow( Vector2 p, float radius, float drain )
	{
		float d = length( p );
		if ( d < 0.02f ) return Vector2.Zero;
		var inward = p * (-1f / d);
		var round = new Vector2( -p.y, p.x ) / d;
		float s = clamp( 1f - d / max( radius, 0.1f ), 0f, 1f );
		return round * ((2.2f + 4.5f * drain) * pow( s, 0.6f )) + inward * ((0.5f + 2.4f * drain) * s + 0.2f * drain);
	}

	public static float Pull( Vector2 p, float radius ) => clamp( 1f - length( p ) / max( radius, 0.1f ), 0f, 1f );

	public static float Funnel( Vector2 p, float radius, float dip )
	{
		float s = Pull( p, radius ), s2 = s * s;
		return dip * (0.35f * s2 + 0.65f * s2 * s2 * s2);
	}

	/// <summary>The swell's crest over the level: a ridge across the pool at `swell.z` along (swell.x, swell.y), `swell.w` high.</summary>
	public static float Swell( Vector2 p, Vector4 swell )
	{
		if ( swell.w <= 0f ) return 0f;
		float off = (dot( p, new Vector2( swell.x, swell.y ) ) - swell.z) / 1.3f;
		return swell.w * exp( -off * off );
	}
}

/// <summary>
/// The flooded storey: eight bumper boats on a pool that drains into a whirlpool over the plughole. It steers and moves
/// the boats, decides the rams, runs the mines, the swell, the crates and their power-ups, and ends its round.
/// FloodWater draws the pool and its effects from this state; FloodPiece moves the hulls, the mines and the crates.
/// </summary>
[Title( "Flood" ), Category( "Party" ), Icon( "sailing" ), Order( 22 )]
public sealed class Flood : GpuComponent
{
	public const int None = 0, Boost = 1, Mine = 2, Wave = 3, Anchor = 4, Magnet = 5;
	public const int Mines = 8, Crates = 3, Rings = 8, Bursts = 8, Hulls = 4, N = 256;
	public const int Gone = 0, Afloat = 1, Capsized = 2;
	public const int Cruise = 0, Flank = 1, Ram = 2, Peel = 3, Fetch = 4, Face = 5;
	public const int RingWave = 1, RingBlast = 2, RingPop = 3, RingDrop = 4;
	public const int BurstSplash = 1, BurstCapsize = 2, BurstBlast = 3;
	public const float Half = Party.Half, Cell = 2f * Half / N;
	public const float WaveReach = 6.5f, BlastReach = 4.6f, BlastKill = 2.3f;

	[Property] public float Depth { get; set; } = 2.2f;
	[Property] public float Shallows { get; set; } = 0.26f;
	[Property] public float WhirlStart { get; set; } = 1.6f;
	/// <summary>Seconds over which the bots come to hunt in earnest; before, they mostly cruise and fetch crates.</summary>
	[Property] public float WarmUp { get; set; } = 14f;
	/// <summary>How wide of a mine a bot means to pass.</summary>
	[Property] public float MineBerth { get; set; } = 3.2f;
	/// <summary>Seconds a bot cruises to gather itself after a ram, a dodge or a stand-off, before it picks a new boat.</summary>
	[Property] public float Breather { get; set; } = 3.2f;
	/// <summary>A bot whose goal is nearer than this and not ahead of it turns on the spot first, so it does not circle what it cannot reach.</summary>
	[Property] public float TurnRoom { get; set; } = 5f;
	[Property] public float WhirlEnd { get; set; } = 10.5f;
	[Property] public float BoatRadius { get; set; } = 0.95f;
	[Property] public float TopSpeed { get; set; } = 6f;
	[Property] public float Thrust { get; set; } = 9f;
	[Property] public float Keel { get; set; } = 3.2f;
	[Property] public float TurnRate { get; set; } = 3.2f;
	[Property] public float BumpSpeed { get; set; } = 0.9f;
	[Property] public float RamSpeed { get; set; } = 4f;
	[Property] public float Grace { get; set; } = 3.5f;
	[Property] public float BoostSeconds { get; set; } = 2.5f;
	[Property] public float AnchorSeconds { get; set; } = 3.5f;
	[Property] public float MagnetSeconds { get; set; } = 2.5f;
	[Property] public float SwellEvery { get; set; } = 9f;
	[Property] public float SwellPush { get; set; } = 13f;
	[Property] public float CrateEvery { get; set; } = 5f;
	[Property] public float MineEvery { get; set; } = 8f;
	[Property] public int MineStart { get; set; } = 4;
	[Property] public int MineMost { get; set; } = 6;
	[Property] public int GurgleVoice { get; set; } = 20;
	[Property] public int MotorVoice { get; set; } = 21;
	/// <summary>For pictures: pretend this many seconds of the round have passed.</summary>
	[Property] public float TestDrain { get; set; }
	/// <summary>For pictures: every seat starts holding this power-up.</summary>
	[Property] public int TestHeld { get; set; }
	/// <summary>For pictures: the seats of this bitmask start capsized.</summary>
	[Property] public int TestCapsized { get; set; }
	/// <summary>For pictures: seat 0 presses its action this many seconds in (0: never).</summary>
	[Property] public float TestAct { get; set; }
	/// <summary>For pictures: a mine goes off this many seconds in (0: never).</summary>
	[Property] public float TestBlast { get; set; }

	/// <summary>For pictures: the first swell sets out this many seconds in (0: when it would).</summary>
	[Property] public float TestSwell { get; set; }

	[Buffer( Party.Max )] public int[] Held;        // the power-up each seat carries
	[Local] public float Water;                     // the surface's height above the storey's floor (metres)
	[Local] public bool Live;
	[Local] public bool Set;
	[Local] public float Now;
	[Local] public float Elapsed;
	[Local] public float Drain;
	[Local] public float Whirl;
	[Local] public float Core;
	[Local] public float Dip;
	[Local] public float Spin;
	[Local] public Vector4 Swell;                   // direction x, z, the crest's place along it, its height
	[Local] public float SwellFrom;
	[Local] public float SwellAt;
	[Local] public int SwellCount;
	[Local] public float CrateAt;
	[Local] public float MineAt;
	[Local] public float LoneAt;
	[Local] public float BrokeAt;
	[Local] public float WaterAtBreak;
	[Local] public float Fell;                      // seconds since the drained floor let the hulls go
	[Local] public float Throttle;
	[Local] public int Spawned;
	[Local] public int RingNext;
	[Local] public int BurstNext;
	[Local] public int FoamLive;
	[Local] public int FoamReset;
	[Local] public bool Acted;
	[Local] public bool Blasted;
	[Buffer( Party.Max )] public int[] Sail;        // Gone, Afloat, Capsized
	[Buffer( Party.Max )] public Vector4[] Boat;    // x, z, heading (radians, 0 = +Z), turning rate
	[Buffer( Party.Max )] public Vector4[] BoatGo;  // velocity x, z, throttle, the hull's height (y)
	[Buffer( Party.Max )] public Vector4[] BoatTilt; // roll, pitch, Now when it went over (0: upright), how far it has sunk
	[Buffer( Party.Max )] public Vector4[] BoatFx;  // boosted until, anchored until, magnet until, honked at
	[Buffer( Party.Max )] public Vector4[] BoatIs;  // action was held, magnet's seat + 1, safe from mines until, bumped at
	[Buffer( Party.Max )] public Vector4[] Helm;    // a bot's plan, Now it ends, the seat it is after + 1, Now it next looks (Flank) or the side it peels to (Peel)
	[Buffer( Party.Max )] public Vector4[] Way;     // a bot: where it was (x, z) at its last check, Now of that check, seconds it has made no way
	[Buffer( Mines )] public Vector4[] Bomb;        // x, z, Now when it was laid (0: none), armed at
	[Buffer( Mines )] public Vector4[] BombGo;      // velocity x, z, the seat that laid it + 1, fuse runs out at
	[Buffer( Crates )] public Vector4[] Crate;      // x, z, the power-up inside (0: none), Now when it surfaced
	[Buffer( Rings )] public Vector4[] Ring;        // x, z, born at, kind
	[Buffer( Bursts )] public Vector4[] Burst;      // x, z, born at, kind
	[Buffer( N * N )] public float[] Foam;
	[Buffer( N * N )] public float[] FoamNext;

	public static int HullOf( int seat ) => seat % Hulls;
	public static float SeatHeight( int hull ) => hull == 1 ? 0.45f : hull == 2 ? 0.35f : 0.3f;
	public float FloorY => Party.Level( Party.Flood );
	public float Macro( Vector2 p ) => FloodSea.Swell( p, Swell ) - FloodSea.Funnel( p, Whirl, Dip );
	public float SurfaceAt( Vector2 p ) => FloorY + Water + Macro( p ) + FloodSea.Ripple( p, Time.Now, 1f ) * min( Water * 2f, 1f );
	public Vector3 Over( Vector2 p ) => new Vector3( p.x, FloorY + Water, p.y );
	public bool Boosted( int seat ) => BoatFx[seat].x > Now;
	public bool Anchored( int seat ) => BoatFx[seat].y > Now;
	public bool Pulling( int seat ) => BoatFx[seat].z > Now;
	/// <summary>For pictures: a tutorial take steers this seat by the keys written for it, a bot's seat too.</summary>
	static bool Scripted( Party party, int seat ) => party.TestTake > 0 && seat < TutorialTakes.Seats && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + min( seat, TutorialTakes.Seats - 1 )] == TutorialTakes.Keyed;

	/// <summary>Where a seat's rider sits: x, y, z and facing, on the hull as it bobs.</summary>
	public Vector4 Rider( int seat )
	{
		var b = Boat[seat];
		return new Vector4( b.x, BoatGo[seat].w + SeatHeight( HullOf( seat ) ), b.y, b.z );
	}

	public float FoamAt( Vector2 p )
	{
		var grid = (p + new Vector2( Half, Half )) / Cell - new Vector2( 0.5f, 0.5f );
		var b = floor( grid ); var f = grid - b;
		int x0 = clamp( (int)b.x, 0, N - 1 ), x1 = clamp( (int)b.x + 1, 0, N - 1 ), z0 = clamp( (int)b.y, 0, N - 1 ), z1 = clamp( (int)b.y + 1, 0, N - 1 );
		return mix( mix( Foam[x0 + z0 * N], Foam[x1 + z0 * N], f.x ), mix( Foam[x0 + z1 * N], Foam[x1 + z1 * N], f.x ), f.y );
	}

	void AddRing( Vector2 at, int kind ) { Ring[RingNext % Rings] = new Vector4( at.x, at.y, Now, kind ); RingNext++; }
	void AddBurst( Vector2 at, int kind ) { Burst[BurstNext % Bursts] = new Vector4( at.x, at.y, Now, kind ); BurstNext++; }

	bool Clear( Vector2 at, float fromBoats, float fromHole )
	{
		if ( length( at ) < Whirl + fromHole ) return false;
		for ( int k = 0; k < Party.Max; k++ )
			if ( Sail[k] == Afloat && length( new Vector2( Boat[k].x, Boat[k].y ) - at ) < fromBoats ) return false;
		return true;
	}

	Vector2 Somewhere( int roll )
	{
		uint h = Random.Hash( (uint)(roll * 7 + 3), (uint)Time.Tick );
		return new Vector2( Random.Float( h, -11f, 11f ), Random.Float( h + 1u, -11f, 11f ) );
	}

	void Lay( Vector2 at, Vector2 go, int owner, float arms )
	{
		int slot = 0;
		float oldest = 1e9f;
		for ( int i = 0; i < Mines; i++ )
		{
			float born = Bomb[i].z;
			if ( born <= 0f ) { slot = i; break; }
			if ( born < oldest ) { oldest = born; slot = i; }
		}
		Bomb[slot] = new Vector4( at.x, at.y, Now, Now + arms );
		BombGo[slot] = new Vector4( go.x, go.y, owner + 1, 0f );
		AddRing( at, RingDrop );
	}

	void Setup()
	{
		var party = Scene.First<Party>();
		Set = true;
		Elapsed = TestDrain; LoneAt = 0f; BrokeAt = 0f; Fell = 0f; Throttle = 0f; Acted = false; Blasted = false;
		Swell = Vector4.Zero; SwellFrom = -100f; SwellAt = TestDrain + (TestSwell > 0f ? TestSwell : 6f); SwellCount = 0;
		CrateAt = TestDrain + 2.5f; MineAt = TestDrain + MineEvery; Spawned = 0; RingNext = 0; BurstNext = 0; FoamReset = 1;
		Water = Depth;
		for ( int i = 0; i < Rings; i++ ) Ring[i] = Vector4.Zero;
		for ( int i = 0; i < Bursts; i++ ) Burst[i] = Vector4.Zero;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var at = party.At[k];
			bool present = party.State[k] != Party.Absent;
			Sail[k] = present ? Afloat : Gone;
			Boat[k] = new Vector4( at.x, at.z, at.w, 0f );
			BoatGo[k] = new Vector4( 0f, 0f, 0f, FloorY + Depth );
			BoatTilt[k] = Vector4.Zero; BoatFx[k] = new Vector4( 0f, 0f, 0f, -10f ); BoatIs[k] = Vector4.Zero; Helm[k] = new Vector4( Cruise, Now + 0.3f + 0.25f * k, 0f, 0f ); Way[k] = Vector4.Zero;
			Held[k] = present ? clamp( TestHeld, None, Magnet ) : None;
			if ( present && (TestCapsized >> k & 1) != 0 )
			{
				Sail[k] = Capsized; Held[k] = None;
				BoatTilt[k] = new Vector4( 0f, 0f, max( Now, 0.001f ), 0f );
				AddBurst( new Vector2( at.x, at.z ), BurstCapsize );
				party.Out( k );
			}
		}
		for ( int i = 0; i < Mines; i++ )
		{
			float turn = 0.7854f + 1.5708f * i;
			bool laid = i < MineStart;
			Bomb[i] = laid ? new Vector4( sin( turn ) * (9.6f + (i & 1)), cos( turn ) * (9.6f + (i & 1)), max( Now - 5f, 0.001f ), Now ) : Vector4.Zero;
			BombGo[i] = Vector4.Zero;
		}
		for ( int i = 0; i < Crates; i++ )
		{
			float turn = 2.1f * i + 0.4f;
			Crate[i] = TestDrain > 0f ? new Vector4( sin( turn ) * 10.5f, cos( turn ) * 10.5f, 1 + i, max( Now - 5f, 0.001f ) ) : Vector4.Zero;
		}
	}

	void Capsize( int k, int by, Vector2 push )
	{
		if ( Sail[k] != Afloat ) return;
		var party = Scene.First<Party>();
		var p = new Vector2( Boat[k].x, Boat[k].y );
		Sail[k] = Capsized; Held[k] = None;
		BoatTilt[k] = new Vector4( BoatTilt[k].x, BoatTilt[k].y, Now, 0f );
		BoatGo[k] = new Vector4( BoatGo[k].x + push.x, BoatGo[k].y + push.y, 0f, BoatGo[k].w );
		BoatFx[k] = new Vector4( 0f, 0f, 0f, BoatFx[k].w );
		party.Out( k );
		if ( by >= 0 && by != k ) party.Give( by, 1 );
		Sfx.At( Sounds.Capsize, Over( p ), 1f, 0.9f + 0.05f * (k & 3) );
		AddBurst( p, BurstCapsize );
		party.Jolt( 0.35f );
	}

	void Explode( int i )
	{
		var at = new Vector2( Bomb[i].x, Bomb[i].y );
		int owner = (int)BombGo[i].z - 1;
		Bomb[i] = Vector4.Zero; BombGo[i] = Vector4.Zero;
		AddRing( at, RingBlast ); AddBurst( at, BurstBlast );
		Scene.First<Party>().Jolt( 0.8f );
		Sfx.At( Sounds.Hit, Over( at ), 1f, 0.55f );
		Sfx.At( Sounds.Capsize, Over( at ), 0.9f, 0.7f );
		for ( int k = 0; k < Party.Max; k++ )
		{
			if ( Sail[k] == Gone ) continue;
			var away = new Vector2( Boat[k].x, Boat[k].y ) - at;
			float far = length( away );
			if ( far > BlastReach || (Sail[k] == Afloat && Anchored( k )) ) continue;
			var push = (far > 0.05f ? away / far : new Vector2( 0f, 1f )) * (10f * (1f - far / BlastReach));
			if ( Sail[k] == Afloat && far < BlastKill ) Capsize( k, owner, push );
			else BoatGo[k] = new Vector4( BoatGo[k].x + push.x, BoatGo[k].y + push.y, BoatGo[k].z, BoatGo[k].w );
		}
		for ( int j = 0; j < Mines; j++ )
			if ( Bomb[j].z > 0f && BombGo[j].w <= 0f && length( new Vector2( Bomb[j].x, Bomb[j].y ) - at ) < 3f )
				BombGo[j] = new Vector4( BombGo[j].x, BombGo[j].y, BombGo[j].z, Now + 0.18f );
	}

	void Use( int k )
	{
		var b = Boat[k];
		var p = new Vector2( b.x, b.y );
		var fwd = FloodSea.Ahead( b.z );
		var fx = BoatFx[k];
		var at = Over( p );
		int held = Held[k];
		if ( held == None )
		{
			if ( Now - fx.w < 0.9f ) return;
			BoatFx[k] = new Vector4( fx.x, fx.y, fx.z, Now );
			Sfx.At( Sounds.PaddleSlap, at, Scene.First<Party>().Bot[k] == 0 ? 0.5f : 0.18f, 0.94f + 0.025f * k );
			return;
		}
		Held[k] = None;
		if ( held == Boost )
		{
			fx.x = Now + BoostSeconds;
			Sfx.At( Sounds.Motor, at, 0.7f, 1.9f );
		}
		else if ( held == Mine )
		{
			Lay( p - fwd * (BoatRadius + 0.9f), fwd * -1.2f, k, 0.7f );
			BoatIs[k] = new Vector4( BoatIs[k].x, BoatIs[k].y, Now + 1.5f, BoatIs[k].w );
			Sfx.At( Sounds.Thud, at, 0.7f, 1.4f );
		}
		else if ( held == Wave )
		{
			AddRing( p, RingWave );
			Sfx.At( Sounds.Capsize, at, 0.6f, 1.6f );
			for ( int j = 0; j < Party.Max; j++ )
			{
				if ( j == k || Sail[j] == Gone || (Sail[j] == Afloat && Anchored( j )) ) continue;
				var away = new Vector2( Boat[j].x, Boat[j].y ) - p;
				float far = length( away );
				if ( far > WaveReach || far < 0.05f ) continue;
				var push = away / far * (3f + 8f * (1f - far / WaveReach));
				BoatGo[j] = new Vector4( BoatGo[j].x + push.x, BoatGo[j].y + push.y, BoatGo[j].z, BoatGo[j].w );
			}
			for ( int j = 0; j < Mines; j++ )
			{
				if ( Bomb[j].z <= 0f ) continue;
				var away = new Vector2( Bomb[j].x, Bomb[j].y ) - p;
				float far = length( away );
				if ( far > WaveReach || far < 0.05f ) continue;
				var push = away / far * (2f + 5f * (1f - far / WaveReach));
				BombGo[j] = new Vector4( BombGo[j].x + push.x, BombGo[j].y + push.y, BombGo[j].z, BombGo[j].w );
			}
		}
		else if ( held == Anchor )
		{
			fx.y = Now + AnchorSeconds;
			Sfx.At( Sounds.HullBump, at, 0.9f, 0.5f );
			Sfx.At( Sounds.Thud, at, 0.6f, 0.7f );
		}
		else if ( held == Magnet )
		{
			int target = -1;
			float least = 1e9f;
			for ( int j = 0; j < Party.Max; j++ )
			{
				if ( j == k || Sail[j] != Afloat ) continue;
				float far = length( new Vector2( Boat[j].x, Boat[j].y ) - p );
				if ( far < least ) { least = far; target = j; }
			}
			fx.z = Now + MagnetSeconds;
			BoatIs[k] = new Vector4( BoatIs[k].x, target + 1, BoatIs[k].z, BoatIs[k].w );
			Sfx.At( Sounds.CratePop, at, 0.8f, 0.5f );
		}
		BoatFx[k] = fx;
	}

	/// <summary>
	/// A bot's helm: where it wants to go (x, z), whether it presses its action, whether it backs its engine. It holds a
	/// plan for a while (cruise, come round a boat's side, ram it, peel off, fetch a crate) and looks about only now and
	/// then, sooner the better its skill; a boat that has made no way, or has just been bumped, peels off astern.
	/// </summary>
	Vector4 Think( int k )
	{
		var party = Scene.First<Party>();
		var me = Boat[k];
		var p = new Vector2( me.x, me.y );
		var fwd = FloodSea.Ahead( me.z );
		var mine = new Vector2( BoatGo[k].x, BoatGo[k].y );
		float d = max( length( p ), 0.01f );
		uint self = Random.Hash( (uint)(k * 31 + 5), (uint)(party.IsValid() ? party.Luck : 0) );
		float skill = 0.4f + 0.6f * Random.Float( self ), nerve = Random.Float( self + 1u );
		uint mood = Random.Hash( self, (uint)(int)(Elapsed / 4f) );
		var helm = Helm[k]; var wake = Way[k];
		int plan = (int)helm.x, victim = (int)helm.z - 1;

		int near = -1, crate = -1;
		float nearFar = 1e9f, crateFar = 1e9f;
		for ( int j = 0; j < Party.Max; j++ )
		{
			if ( j == k || Sail[j] != Afloat ) continue;
			float far = length( new Vector2( Boat[j].x, Boat[j].y ) - p );
			if ( far < nearFar ) { nearFar = far; near = j; }
		}
		if ( Held[k] == None )
			for ( int i = 0; i < Crates; i++ )
			{
				var c = new Vector2( Crate[i].x, Crate[i].y );
				if ( Crate[i].z < 0.5f || length( c ) < Whirl + 1f ) continue;
				float far = length( c - p );
				if ( far < crateFar ) { crateFar = far; crate = i; }
			}

		if ( Now - wake.z > 0.5f )
		{
			float made = length( p - new Vector2( wake.x, wake.y ) );
			wake = new Vector4( p.x, p.y, Now, made < 0.7f && plan != Peel ? wake.w + 0.5f : 0f );
		}
		uint roll = Random.Hash( self + 40u, (uint)Time.Tick );
		bool bumped = Now - BoatIs[k].w < 0.06f, stalled = wake.w >= 1f;
		if ( plan != Peel && (stalled || (bumped && (plan == Ram || Random.Float( roll ) < 0.6f))) )
		{
			plan = Peel; wake = new Vector4( wake.x, wake.y, wake.z, 0f );
			helm = new Vector4( Peel, Now + 0.8f + 1.1f * Random.Float( roll + 1u ), 0f, Random.Float( roll + 2u ) < 0.5f ? -1f : 1f );
		}
		if ( plan == Cruise || plan == Flank || plan == Fetch )
			for ( int j = 0; j < Party.Max; j++ )
			{
				if ( j == k || Sail[j] != Afloat ) continue;
				var from = p - new Vector2( Boat[j].x, Boat[j].y );
				float far = max( length( from ), 0.01f );
				var bow = FloodSea.Ahead( Boat[j].z );
				bool coming = far < 7f && dot( bow, from / far ) > 0.8f && dot( new Vector2( BoatGo[j].x, BoatGo[j].y ), from / far ) > 2f;
				if ( !coming || abs( dot( fwd, from / far ) ) > 0.75f ) continue;
				if ( Random.Float( roll + 8u + (uint)j ) > min( Time.Delta, 0.05f ) * (2f + 6f * skill) ) continue;
				plan = Face; victim = j; helm = new Vector4( Face, Now + 0.8f + 0.7f * Random.Float( roll + 9u ), j + 1, 0f );
			}
		if ( victim >= 0 && Sail[victim] != Afloat ) { victim = -1; helm.y = 0f; }
		if ( Now >= helm.y )
		{
			float best = 1e9f;
			int pick = -1;
			for ( int j = 0; j < Party.Max; j++ )
			{
				if ( j == k || Sail[j] != Afloat ) continue;
				var at = new Vector2( Boat[j].x, Boat[j].y );
				float far = length( at - p ), side = abs( dot( (p - at) / max( far, 0.01f ), FloodSea.Ahead( Boat[j].z ) ) );
				float cost = far * (0.6f + 0.8f * Random.Float( mood + (uint)j )) + 3f * side - (j == victim ? 1.5f : 0f);
				if ( cost < best ) { best = cost; pick = j; }
			}
			float whim = Random.Float( roll + 3u );
			bool spent = plan == Peel || plan == Ram || plan == Face;
			if ( spent && Random.Float( roll + 10u ) > 0.25f * nerve ) { plan = Cruise; victim = -1; helm = new Vector4( Cruise, Now + Breather * (0.6f + 0.8f * Random.Float( roll + 11u )) * (1.3f - 0.6f * nerve), 0f, 0f ); }
			else if ( crate >= 0 && crateFar < 10f && whim < 0.75f ) { plan = Fetch; victim = -1; helm = new Vector4( Fetch, Now + 4f, 0f, 0f ); }
			else if ( pick >= 0 && whim > 0.22f + 0.3f * (1f - nerve) + 0.55f * clamp( 1f - (Elapsed - TestDrain) / WarmUp, 0f, 1f ) ) { plan = Flank; victim = pick; helm = new Vector4( Flank, Now + 3.5f + 2.5f * Random.Float( roll + 4u ), pick + 1, Now ); }
			else { plan = Cruise; victim = -1; helm = new Vector4( Cruise, Now + 1.5f + 2f * Random.Float( roll + 5u ), 0f, 0f ); }
		}
		if ( plan == Fetch && crate < 0 ) { plan = Cruise; helm = new Vector4( Cruise, Now + 0.4f, 0f, 0f ); }

		var goal = p;
		var victimAt = p; var toVictim = fwd;
		float victimFar = 1e9f;
		bool charging = false, astern = false, facing = false;
		if ( victim >= 0 )
		{
			victimAt = new Vector2( Boat[victim].x, Boat[victim].y );
			victimFar = max( length( victimAt - p ), 0.01f );
			toVictim = (victimAt - p) / victimFar;
		}
		if ( plan == Flank && victim >= 0 )
		{
			var bow = FloodSea.Ahead( Boat[victim].z );
			var beam = new Vector2( bow.y, -bow.x );
			float abeam = dot( toVictim * -1f, bow );
			bool looked = Now >= helm.w;
			if ( looked ) helm.w = Now + 0.15f + 0.45f * (1f - skill);
			if ( looked && abs( abeam ) < 0.62f && victimFar < 7.5f && dot( fwd, toVictim ) > 0.5f ) { plan = Ram; helm = new Vector4( Ram, Now + 2.4f, victim + 1, 0f ); }
			else if ( looked && abeam > 0.8f && victimFar < 4.5f && Random.Float( roll + 6u ) < skill )
			{
				plan = Peel; helm = new Vector4( Peel, Now + 0.7f + 0.6f * Random.Float( roll + 7u ), 0f, dot( p - victimAt, beam ) >= 0f ? 1f : -1f );
			}
			else goal = victimAt + beam * (dot( p - victimAt, beam ) >= 0f ? 3.2f : -3.2f) - bow * 0.4f + new Vector2( BoatGo[victim].x, BoatGo[victim].y ) * 0.5f;
		}
		if ( plan == Face && victim >= 0 )
		{
			goal = victimAt; facing = true;
			if ( dot( fwd, toVictim ) > 0.9f && victimFar < 4.5f && nerve > 0.4f ) { plan = Ram; helm = new Vector4( Ram, Now + 1.4f, victim + 1, 0f ); }
		}
		if ( plan == Ram && victim >= 0 )
		{
			goal = victimAt + new Vector2( BoatGo[victim].x, BoatGo[victim].y ) * (min( victimFar / TopSpeed, 0.8f ) * skill);
			charging = true;
		}
		else if ( plan == Fetch && crate >= 0 ) goal = new Vector2( Crate[crate].x, Crate[crate].y );
		else if ( plan == Peel )
		{
			var from = near >= 0 ? p - new Vector2( Boat[near].x, Boat[near].y ) : p;
			float far = max( length( from ), 0.01f );
			var away = from / far;
			goal = p + away * 4f + new Vector2( -away.y, away.x ) * (3f * helm.w);
			astern = near >= 0 && nearFar < 3f && dot( fwd, away ) < -0.3f && (d > Whirl + 6f || dot( fwd, p / d ) < 0.2f);
		}
		else if ( plan == Cruise ) goal = p + new Vector2( -p.y, p.x ) / d * (nerve < 0.5f ? 3f : -3f) + p / d * ((Whirl + Half) * 0.5f - d);
		Helm[k] = helm; Way[k] = wake;

		var want = goal - p;
		float reach = length( want );
		want = reach > 0.05f ? want / reach : fwd;
		var outward = p / d;
		var round = new Vector2( -outward.y, outward.x );
		float margin = 0.8f + 1.6f * Random.Float( mood + 8u ), rim = Whirl + margin;
		if ( d < rim )
		{
			float deep = clamp( (rim - d) / margin, 0f, 1f ) * (charging && victimFar < 6f ? 0.15f : 1f);
			want = normalize( mix( want, outward + round * 0.6f, deep ) + outward * 0.001f );
			astern = false;
		}
		else
		{
			var closest = p + want * clamp( dot( p * -1f, want ), 0f, reach );
			if ( length( closest ) < Whirl + 1.4f ) want = normalize( want + round * ((p.x * want.y - p.y * want.x) >= 0f ? 1.3f : -1.3f) );
		}
		for ( int i = 0; i < Mines; i++ )
		{
			if ( Bomb[i].z <= 0f ) continue;
			var away = p - new Vector2( Bomb[i].x, Bomb[i].y );
			float far = max( length( away ), 0.01f );
			if ( far < 3.4f && dot( want, away ) < 0f ) want += away / far * (1.6f * (1f - far / 3.4f));
			float ahead = dot( away * -1f, want );
			var miss = away * -1f - want * ahead;
			float wide = length( miss );
			if ( ahead > 0f && ahead < 7f && wide < MineBerth ) want = normalize( want - miss / max( wide, 0.01f ) * (1.8f * (1f - wide / MineBerth) * (1f - ahead / 9f)) );
		}
		float edge = Half - 2.2f;
		if ( abs( p.x ) > edge ) want.x -= sign( p.x ) * (abs( p.x ) - edge) * 0.8f;
		if ( abs( p.y ) > edge ) want.y -= sign( p.y ) * (abs( p.y ) - edge) * 0.8f;
		want = length( want ) > 0.05f ? normalize( want ) : fwd;

		bool act = false;
		int held = Held[k];
		if ( held == Boost ) act = charging && victimFar < 7f && dot( fwd, toVictim ) > 0.85f;
		else if ( held == Wave ) act = nearFar < 4.2f;
		else if ( held == Magnet ) act = victim >= 0 && victimFar < 9f && (length( victimAt ) < d || dot( fwd, toVictim ) > 0.8f);
		else if ( near >= 0 )
		{
			var nearAt = new Vector2( Boat[near].x, Boat[near].y );
			var toNear = (nearAt - p) / max( nearFar, 0.01f );
			float closing = dot( new Vector2( BoatGo[near].x, BoatGo[near].y ) - mine, toNear * -1f );
			if ( held == Mine ) act = nearFar < 5.5f && dot( toNear, fwd ) < -0.5f;
			else if ( held == Anchor ) act = d < Whirl + 0.6f || (nearFar < 4f && closing > 3f);
			else act = nearFar < 4f && Random.Float( mood + 99u + (uint)Time.Tick ) < 0.006f;
		}
		bool ready = Random.Float( Random.Hash( (uint)(k * 131 + 7), (uint)Time.Tick ) ) < min( Time.Delta, 0.05f ) * 3f;
		float pace = (0.78f + 0.22f * Random.Float( mood + 7u )) * (plan == Cruise ? 0.7f : 1f);
		bool searoom = d > rim + 2.5f;
		if ( facing && searoom ) pace *= dot( fwd, want ) > 0.85f ? 0.45f : 0.15f;
		else if ( !charging && !astern && searoom && reach < TurnRoom && dot( fwd, want ) < 0.35f ) pace *= 0.15f;
		return new Vector4( want.x * pace, want.y * pace, act && ready ? 1f : 0f, astern ? 1f : 0f );
	}

	void Sink( int k, float dt )
	{
		var b = Boat[k]; var go = BoatGo[k]; var tilt = BoatTilt[k];
		var p = new Vector2( b.x, b.y );
		var v = new Vector2( go.x, go.y );
		float d = max( length( p ), 0.01f );
		var flow = FloodSea.Flow( p, Whirl, Drain );
		v += (flow - v) * (min( 0.5f + 2f * FloodSea.Pull( p, Whirl ), 1f ) * dt) - p / d * ((0.5f + (3f + 26f * Drain) * FloodSea.Pull( p, Whirl ) * 0.5f) * dt);
		v += new Vector2( Swell.x, Swell.y ) * (SwellPush * 0.5f * FloodSea.Swell( p, Swell ) / max( Swell.w, 0.01f ) * dt);
		p += v * dt;
		float limit = Half - BoatRadius;
		if ( abs( p.x ) > limit ) { p.x = sign( p.x ) * limit; v.x *= -0.4f; }
		if ( abs( p.y ) > limit ) { p.y = sign( p.y ) * limit; v.y *= -0.4f; }
		float over = clamp( (Now - tilt.z) / 0.7f, 0f, 1f );
		float sunk = tilt.w;
		if ( d < Core + 0.4f || Water < 0.2f && d < 2f ) sunk = min( sunk + dt / 1.1f, 1f );
		float y = SurfaceAt( p ) + sin( over * FloodSea.Pi ) * 0.7f - sunk * 2.6f;
		Boat[k] = new Vector4( p.x, p.y, b.z + (b.w + 2.5f * sunk + 0.4f * FloodSea.Pull( p, Whirl )) * dt, b.w * exp( -1.2f * dt ) );
		BoatGo[k] = new Vector4( v.x, v.y, 0f, y );
		BoatTilt[k] = new Vector4( FloodSea.Pi * over * over * (3f - 2f * over), 0.15f * sin( over * FloodSea.Pi ), tilt.z, sunk );
	}

	void Steer( int k, Vector2 wish, bool astern, bool playing, float dt )
	{
		var b = Boat[k]; var go = BoatGo[k]; var tilt = BoatTilt[k];
		var p = new Vector2( b.x, b.y );
		var v = new Vector2( go.x, go.y );
		float heading = b.z, turning = b.w;
		var fwd = FloodSea.Ahead( heading );
		var side = new Vector2( fwd.y, -fwd.x );
		bool boosted = Boosted( k ), anchored = Anchored( k );
		if ( boosted ) wish = length( wish ) > 0.1f ? normalize( wish ) : fwd;
		float push = min( length( wish ), 1f );
		float throttle = 0f, wantTurn = 0f;
		if ( push > 0.1f )
		{
			float off = FloodSea.Wrap( atan( wish.x, wish.y ) - heading );
			wantTurn = clamp( off * 4f, -TurnRate, TurnRate ) * (boosted ? 0.55f : 1f);
			throttle = push * (0.3f + 0.7f * max( cos( off ), 0f ));
		}
		if ( boosted ) throttle = 1f;
		else if ( astern ) throttle = -0.7f * push;
		turning += (wantTurn - turning) * (1f - exp( -8f * dt ));
		heading = FloodSea.Wrap( heading + turning * dt );
		float power = Thrust * (boosted ? 1.9f : anchored ? 0.2f : 1f), drag = Thrust / max( TopSpeed, 0.1f ) * (anchored ? 5f : 1f);
		float along = dot( v, fwd ), across = dot( v, side );
		v += (fwd * (throttle * power - along * drag) - side * (across * Keel * (anchored ? 3f : 1f))) * dt;

		float pull = FloodSea.Pull( p, Whirl );
		var flow = FloodSea.Flow( p, Whirl, Drain );
		v += (flow - v) * (2.4f * pull * (anchored ? 0.25f : 1f) * dt) + flow * ((1f - pull) * 0.3f * dt);
		v -= p * ((3f + 26f * Drain) * pull * (anchored ? 0.25f : 1f) * dt / max( length( p ), 0.01f ));
		if ( !anchored && Swell.w > 0f ) v += new Vector2( Swell.x, Swell.y ) * (SwellPush * FloodSea.Swell( p, Swell ) / Swell.w * dt);
		if ( Pulling( k ) )
		{
			int target = (int)BoatIs[k].y - 1;
			if ( target >= 0 && Sail[target] == Afloat && !Anchored( target ) )
			{
				var to = p + fwd * (BoatRadius * 1.6f) - new Vector2( Boat[target].x, Boat[target].y );
				float far = length( to );
				if ( far > 0.3f ) BoatGo[target] = new Vector4( BoatGo[target].x + to.x / far * 16f * dt, BoatGo[target].y + to.y / far * 16f * dt, BoatGo[target].z, BoatGo[target].w );
			}
		}
		p += v * dt;

		float limit = Half - BoatRadius;
		float knock = 0f;
		if ( abs( p.x ) > limit ) { knock = max( knock, v.x * sign( p.x ) ); p.x = sign( p.x ) * limit; v.x *= -0.45f; }
		if ( abs( p.y ) > limit ) { knock = max( knock, v.y * sign( p.y ) ); p.y = sign( p.y ) * limit; v.y *= -0.45f; }
		if ( knock > 2f && Now - BoatIs[k].w > 0.25f )
		{
			Sfx.At( Sounds.HullBump, Over( p ), clamp( knock / 7f, 0.2f, 0.8f ), 0.7f );
			BoatIs[k] = new Vector4( BoatIs[k].x, BoatIs[k].y, BoatIs[k].z, Now );
		}

		float y = SurfaceAt( p );
		float rise = (SurfaceAt( p + fwd * 0.7f ) - SurfaceAt( p - fwd * 0.7f )) / 1.4f, lean = (SurfaceAt( p + side * 0.6f ) - SurfaceAt( p - side * 0.6f )) / 1.2f;
		float speed = length( v );
		float roll = clamp( atan( lean ) - turning * speed * 0.035f, -0.45f, 0.45f ), pitch = clamp( -atan( rise ) - throttle * (boosted ? 0.16f : 0.07f), -0.4f, 0.4f );
		float ease = 1f - exp( -7f * dt );
		Boat[k] = new Vector4( p.x, p.y, heading, turning );
		BoatGo[k] = new Vector4( v.x, v.y, throttle, mix( go.w, y, 1f - exp( -14f * dt ) ) );
		BoatTilt[k] = new Vector4( mix( tilt.x, roll, ease ), mix( tilt.y, pitch, ease ), 0f, 0f );

		if ( playing && length( p ) < Core )
		{
			Capsize( k, -1, Vector2.Zero );
			Sfx.At( Sounds.Gurgle, Over( p ), 0.9f, 1.5f );
		}
	}

	void Collide( bool playing )
	{
		float reach = BoatRadius * 2f;
		for ( int i = 0; i < Party.Max; i++ )
		{
			if ( Sail[i] != Afloat ) continue;
			for ( int j = i + 1; j < Party.Max; j++ )
			{
				if ( Sail[j] != Afloat || Sail[i] != Afloat ) continue;
				var a = new Vector2( Boat[i].x, Boat[i].y ); var b = new Vector2( Boat[j].x, Boat[j].y );
				float far = length( b - a );
				if ( far >= reach || far < 1e-4f ) continue;
				var n = (b - a) / far;
				var va = new Vector2( BoatGo[i].x, BoatGo[i].y ); var vb = new Vector2( BoatGo[j].x, BoatGo[j].y );
				bool heldA = Anchored( i ), heldB = Anchored( j );
				float share = heldA == heldB ? 0.5f : heldA ? 0f : 1f;
				float overlap = reach - far;
				a -= n * (overlap * share); b += n * (overlap * (1f - share));
				float closing = dot( va - vb, n );
				float pushA = dot( va, n ), pushB = dot( vb, n * -1f );
				if ( closing > 0f )
				{
					va -= n * (closing * 1.55f * share); vb += n * (closing * 1.55f * (1f - share));
				}
				Boat[i] = new Vector4( a.x, a.y, Boat[i].z, Boat[i].w ); Boat[j] = new Vector4( b.x, b.y, Boat[j].z, Boat[j].w );
				BoatGo[i] = new Vector4( va.x, va.y, BoatGo[i].z, BoatGo[i].w ); BoatGo[j] = new Vector4( vb.x, vb.y, BoatGo[j].z, BoatGo[j].w );
				if ( closing < BumpSpeed ) continue;
				var mid = (a + b) * 0.5f;
				if ( Now - max( BoatIs[i].w, BoatIs[j].w ) > 0.15f )
				{
					Sfx.At( Sounds.HullBump, Over( mid ), clamp( closing / 6f, 0.25f, 1f ), 0.85f + 0.06f * ((i + j) % 5) );
					if ( closing > 2f ) AddBurst( mid, BurstSplash );
				}
				BoatIs[i] = new Vector4( BoatIs[i].x, BoatIs[i].y, BoatIs[i].z, Now ); BoatIs[j] = new Vector4( BoatIs[j].x, BoatIs[j].y, BoatIs[j].z, Now );
				float spin = closing * 0.25f * (dot( FloodSea.Ahead( Boat[i].z ), new Vector2( -n.y, n.x ) ) >= 0f ? 1f : -1f);
				Boat[i] = new Vector4( a.x, a.y, Boat[i].z, Boat[i].w + (heldA ? 0f : spin) ); Boat[j] = new Vector4( b.x, b.y, Boat[j].z, Boat[j].w - (heldB ? 0f : spin) );
				if ( !playing || Elapsed - TestDrain < Grace ) continue;
				float bowA = dot( FloodSea.Ahead( Boat[i].z ), n ), bowB = dot( FloodSea.Ahead( Boat[j].z ), n * -1f );
				bool fastA = Boosted( i ), fastB = Boosted( j );
				bool ramA = bowA > 0.55f && pushA > RamSpeed * (fastA ? 0.5f : 1f), ramB = bowB > 0.55f && pushB > RamSpeed * (fastB ? 0.5f : 1f);
				bool overB = ramA && !heldB && (fastA || bowB < 0.5f || pushA > pushB + 1.5f);
				bool overA = ramB && !heldA && (fastB || bowA < 0.5f || pushB > pushA + 1.5f);
				if ( overB ) Capsize( j, i, n * 2.5f );
				if ( overA ) Capsize( i, j, n * -2.5f );
				if ( (overA || overB) ) Sfx.At( Sounds.Hit, Over( mid ), 0.8f, 1f );
			}
		}
	}

	void Hazards( bool playing, float dt )
	{
		for ( int i = 0; i < Mines; i++ )
		{
			var m = Bomb[i]; var go = BombGo[i];
			if ( m.z <= 0f ) continue;
			var p = new Vector2( m.x, m.y ); var v = new Vector2( go.x, go.y );
			v += (FloodSea.Flow( p, Whirl, Drain ) * 0.6f - v) * dt;
			if ( Swell.w > 0f ) v += new Vector2( Swell.x, Swell.y ) * (SwellPush * 0.5f * FloodSea.Swell( p, Swell ) / Swell.w * dt);
			p += v * dt;
			float limit = Half - 0.5f;
			if ( abs( p.x ) > limit ) { p.x = sign( p.x ) * limit; v.x *= -0.5f; }
			if ( abs( p.y ) > limit ) { p.y = sign( p.y ) * limit; v.y *= -0.5f; }
			Bomb[i] = new Vector4( p.x, p.y, m.z, m.w ); BombGo[i] = new Vector4( v.x, v.y, go.z, go.w );
			bool off = (go.w > 0f && Now >= go.w) || length( p ) < Core;
			if ( playing && Now >= m.w )
				for ( int k = 0; k < Party.Max; k++ )
				{
					if ( Sail[k] != Afloat || ((int)go.z - 1 == k && Now < BoatIs[k].z) ) continue;
					if ( length( new Vector2( Boat[k].x, Boat[k].y ) - p ) < BoatRadius + 0.5f ) off = true;
				}
			if ( off ) Explode( i );
		}
		for ( int i = 0; i < Crates; i++ )
		{
			var c = Crate[i];
			if ( c.z < 0.5f ) continue;
			var p = new Vector2( c.x, c.y );
			p += FloodSea.Flow( p, Whirl, Drain ) * (0.5f * dt);
			Crate[i] = new Vector4( p.x, p.y, c.z, c.w );
			if ( length( p ) < Core + 0.3f ) { Crate[i] = Vector4.Zero; continue; }
			if ( !playing ) continue;
			for ( int k = 0; k < Party.Max; k++ )
			{
				if ( Sail[k] != Afloat || Held[k] != None || length( new Vector2( Boat[k].x, Boat[k].y ) - p ) > BoatRadius + 0.55f ) continue;
				Held[k] = (int)c.z;
				Crate[i] = Vector4.Zero;
				Sfx.At( Sounds.CratePop, Over( p ), 0.9f, 0.94f + 0.06f * (int)c.z );
				AddRing( p, RingPop );
				break;
			}
		}
		if ( !playing ) return;
		if ( Elapsed >= CrateAt )
		{
			var at = Somewhere( 1 );
			int free = -1;
			for ( int i = 0; i < Crates; i++ ) if ( Crate[i].z < 0.5f ) free = i;
			if ( free < 0 ) CrateAt = Elapsed + 1f;
			else if ( Clear( at, 2.5f, 1f ) )
			{
				Spawned++;
				Crate[free] = new Vector4( at.x, at.y, 1 + (int)(Random.Hash( (uint)Spawned, (uint)Time.Tick ) % 5u), Now );
				AddRing( at, RingDrop );
				CrateAt = Elapsed + CrateEvery;
			}
		}
		if ( Elapsed >= MineAt )
		{
			var at = Somewhere( 2 );
			int laid = 0;
			for ( int i = 0; i < Mines; i++ ) if ( Bomb[i].z > 0f ) laid++;
			if ( laid >= MineMost ) MineAt = Elapsed + 2f;
			else if ( Clear( at, 4f, 1.5f ) ) { Lay( at, Vector2.Zero, -1, 1.2f ); MineAt = Elapsed + MineEvery; }
		}
		if ( TestBlast > 0f && !Blasted && Elapsed - TestDrain >= TestBlast ) { Blasted = true; if ( Bomb[1].z > 0f ) Explode( 1 ); }
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() ) { Live = false; FoamLive = 0; return; }
		float dt = min( Time.Delta, 0.05f );
		Now = party.Clock;
		bool here = party.Floor == Party.Flood;
		bool coming = party.Floor == Party.Flood - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Live = false; Set = false; FoamLive = 0; Water = 0f; return; }
		Live = true;
		bool playing = here && party.Phase == Party.Play, breaking = here && party.Phase == Party.Break;
		if ( here && !Set && (party.Phase == Party.Intro || playing || breaking) ) Setup();
		var fx = Scene.First<SyntyEffects>();
		if ( !Set )
		{
			Water = Depth; Drain = 0f; Whirl = WhirlStart; Core = 0.7f; Dip = 0.3f; Swell = Vector4.Zero; FoamLive = 0;
			Spin += 0.8f * dt;
			return;
		}

		if ( playing ) Elapsed = party.Since + TestDrain;
		float lasts = max( party.RoundSeconds - 5f, 10f );
		Drain = clamp( Elapsed / lasts, 0f, 1f );
		float filled = mix( Depth, Shallows, pow( Drain, 1.25f ) );
		if ( breaking && BrokeAt <= 0f ) { BrokeAt = Now; WaterAtBreak = Water; }
		float gone = BrokeAt > 0f ? clamp( (Now - BrokeAt) / (Party.BreakSeconds * 0.8f), 0f, 1f ) : 0f;
		Water = BrokeAt > 0f ? WaterAtBreak * (1f - gone) * (1f - gone) : filled;
		Fell = BrokeAt > 0f ? max( Now - BrokeAt - Party.BreakSeconds, 0f ) : 0f;
		Whirl = mix( mix( WhirlStart, WhirlEnd, pow( Drain, 1.15f ) ), Half, gone );
		Core = 0.7f + 0.12f * Whirl;
		Dip = min( Water * 0.9f, 0.3f + 1.5f * Drain );
		Spin += (0.8f + 2.6f * Drain + 4f * gone) * dt;

		if ( playing && Elapsed >= SwellAt )
		{
			float turn = Random.Float( Random.Hash( (uint)SwellCount, (uint)Time.Tick ) ) * FloodSea.Tau;
			Swell = new Vector4( sin( turn ), cos( turn ), -19f, 0.4f );
			SwellFrom = Elapsed; SwellCount++;
			SwellAt = Elapsed + SwellEvery * (0.8f + 0.4f * Random.Float( Random.Hash( (uint)SwellCount, 77u ) ));
		}
		if ( Swell.w > 0f )
		{
			float front = -19f + 8.5f * (Elapsed - SwellFrom);
			Swell = front > 19f || !playing ? Vector4.Zero : new Vector4( Swell.x, Swell.y, front, 0.4f * min( Water * 2f, 1f ) );
		}

		int afloat = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			if ( Sail[k] == Gone ) continue;
			if ( Sail[k] == Capsized ) { Sink( k, dt ); continue; }
			afloat++;
			var wish = Vector2.Zero;
			bool act = false, astern = false;
			if ( playing && party.State[k] == Party.Alive && party.Stunned[k] <= 0f )
			{
				if ( party.Bot[k] != 0 && !Scripted( party, k ) ) { var helm = Think( k ); wish = new Vector2( helm.x, helm.y ); act = helm.z > 0.5f; astern = helm.w > 0.5f; }
				else { wish = new Vector2( party.Wish[k].x, party.Wish[k].y ); act = party.Wish[k].z > 0.5f; }
				if ( k == 0 && TestAct > 0f && !Acted && Elapsed - TestDrain >= TestAct ) { Acted = true; act = true; }
			}
			if ( act && BoatIs[k].x < 0.5f ) Use( k );
			BoatIs[k] = new Vector4( act ? 1f : 0f, BoatIs[k].y, BoatIs[k].z, BoatIs[k].w );
			Steer( k, wish, astern, playing, dt );
		}
		Collide( playing );
		Hazards( playing, dt );

		party.Bounds( new Vector4( 0f, 0f, Half - 1.5f, 0f ), new Vector4( 0f, 0f, Whirl + 1f, 0f ) );
		if ( playing )
		{
			if ( afloat <= 1 && party.Players > 1 ) { if ( LoneAt <= 0f ) LoneAt = Now; }
			else LoneAt = 0f;
			if ( Drain >= 1f || (LoneAt > 0f && Now - LoneAt > 1.4f) ) party.Finish();
		}

		if ( playing || breaking )
		{
			float gain = Profile.Gain( Profile.Effects );
			Vol.Loop( GurgleVoice, Sounds.Gurgle, Isl.ToSbox( new Vector3( 0f, FloorY, 0f ) ), (0.12f + 0.88f * max( Drain, gone )) * gain, 0.75f + 0.5f * Drain + 0.4f * gone, Sfx.Carries );
			float throttle = 0f, speed = 0f;
			bool rides = false;
			for ( int k = 0; k < Party.Max; k++ )
				if ( party.Bot[k] == 0 && Sail[k] == Afloat && !rides ) { rides = true; throttle = BoatGo[k].z; speed = length( new Vector2( BoatGo[k].x, BoatGo[k].y ) ) / TopSpeed; }
			Throttle = mix( Throttle, throttle, 1f - exp( -5f * dt ) );
			if ( rides ) Vol.Loop2D( MotorVoice, Sounds.Motor, (0.22f + 0.45f * Throttle) * gain, 0.7f + 0.5f * min( speed, 1.9f ) + 0.25f * Throttle );
		}
		FoamLive = !(fx.IsValid() && fx.WaterOff) && Water > 0.05f ? N * N : 0;
	}

	float Wake( Vector2 p, int k )
	{
		var b = Boat[k];
		var rel = p - new Vector2( b.x, b.y );
		float far = length( rel );
		if ( far > 3.6f ) return 0f;
		if ( Sail[k] == Capsized ) return BoatTilt[k].w < 0.5f ? 0.5f * (1f - smoothstep( 0.15f, 0.4f, abs( far - BoatRadius ) )) : 0f;
		var fwd = FloodSea.Ahead( b.z );
		float along = dot( rel, fwd ), across = abs( dot( rel, new Vector2( fwd.y, -fwd.x ) ) );
		float pace = clamp( length( new Vector2( BoatGo[k].x, BoatGo[k].y ) ) / TopSpeed, 0f, 1.6f );
		float behind = -along - BoatRadius * 0.7f;
		float stern = behind > -0.3f && behind < 1.3f ? (1f - smoothstep( 0.2f, 0.45f + 0.3f * behind, across )) * (1f - behind / 1.3f) : 0f;
		float bow = along > 0f ? (1f - smoothstep( 0.1f, 0.3f, abs( far - BoatRadius * 1.05f ) )) * along / max( far, 0.1f ) : 0f;
		return (stern * (1.2f + (Boosted( k ) ? 1.5f : 0f)) + bow * 0.9f) * pace * (0.5f + BoatGo[k].z);
	}

	/// <summary>The foam on the pool: carried by the water's flow, fading, laid by hulls, blasts, the swell's crest and the whirlpool's rim.</summary>
	[Kernel( Threads = N * N, Local = 64, Stage = KernelStage.Frame, Count = nameof( FoamLive ) )]
	void Churn( uint id )
	{
		if ( FoamReset != 0 ) { FoamNext[id] = 0f; return; }
		int x = (int)id % N, z = (int)id / N;
		var p = new Vector2( (x + 0.5f) * Cell - Half, (z + 0.5f) * Cell - Half );
		float dt = min( Time.Delta, 0.05f );
		float foam = FoamAt( p - FloodSea.Flow( p, Whirl, Drain ) * dt ) * exp( -dt / 2.4f );
		float pull = FloodSea.Pull( p, Whirl );
		float rim = smoothstep( 0f, 0.15f, pull ) * (1f - smoothstep( 0.3f, 0.6f, pull ));
		foam += dt * rim * (0.2f + 1.1f * Drain) * smoothstep( 0.6f, 0.8f, FloodSea.Noise( p * 1.4f + new Vector2( Now * 0.3f, -Now * 0.2f ) ) );
		foam += dt * 1.2f * smoothstep( 0.55f, 1f, FloodSea.Swell( p, Swell ) / max( Swell.w, 0.01f ) ) * (Swell.w > 0f ? 1f : 0f);
		for ( int k = 0; k < Party.Max; k++ )
			if ( Sail[k] != Gone ) foam += dt * 5f * Wake( p, k );
		for ( int i = 0; i < Bursts; i++ )
		{
			var burst = Burst[i];
			float age = Now - burst.z;
			if ( burst.w < 0.5f || age > 0.5f ) continue;
			float wide = burst.w > 2.5f ? 3.4f : burst.w > 1.5f ? 2f : 0.9f;
			float far = length( p - new Vector2( burst.x, burst.y ) );
			foam += dt * 9f * (1f - smoothstep( wide * 0.5f, wide, far )) * (0.4f + 0.6f * FloodSea.Noise( p * 5f ));
		}
		FoamNext[id] = clamp( foam, 0f, 1.6f );
	}

	[Kernel( Threads = N * N, Local = 64, Stage = KernelStage.Frame, Count = nameof( FoamLive ) )]
	void Settle( uint id )
	{
		Foam[id] = FoamNext[id];
		if ( id == 0u ) FoamReset = 0;
	}
}
