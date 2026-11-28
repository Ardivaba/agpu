using static Sandbox.Gpu.Glsl;

[Title( "Horde" ), Category( "Base Defense" ), Icon( "coronavirus" ), Order( 30 )]
public sealed class Horde : GpuComponent
{
	public const int Max = 256;
	public const int HitSlots = 12;
	public const int Free = 0, Walking = 1, Attacking = 2, Dying = 3;
	public const int Walker = 0, Runner = 1, Brute = 2, Spitter = 3, Boss = 4, Kinds = 5;
	public const float DieTime = 2.6f, StrikeAt = 0.45f, SpitRange = 9f, SpitFlight = 0.5f, Arena = 36f, FlareRange = 20f;
	public const int Wall = 100;
	const float Tau = 6.2831853f;

	[Property] public float SpawnRadius { get; set; } = 29f;
	[Property] public float HealthScale { get; set; } = 1f;
	[Property] public float DamageScale { get; set; } = 1f;
	[Property] public float SpeedScale { get; set; } = 1f;
	[Property] public float CountScale { get; set; } = 1f;
	[Property] public float AutoStart { get; set; }
	[Property] public int WaveOffset { get; set; }
	[Property] public bool ShowBodies { get; set; }

	[Local, Size( Max )] public Vector4[] At;
	[Local, Size( Max )] public float[] Health;
	[Local, Size( Max )] public int[] State;
	[Local, Size( Max )] public int[] Kind;
	[Local, Size( Max )] public float[] Clock;
	[Local, Size( Max )] public float[] Speed;
	[Local, Size( Max )] public float[] Full;
	[Local, Size( HitSlots )] public Vector4[] HitSpot;
	[Local, Size( HitSlots )] public Vector4[] HitInfo;
	[Local, Size( HitSlots )] public Vector4[] HitNum;
	[Local] public int HitNext;
	[Local] public float Ticked;
	[Local, Size( Max )] public float[] Stun;
	[Local, Size( Max )] public int[] Look;
	[Local, Size( Max )] public Vector4[] Aim;
	[Local, Size( Max )] public float[] Hits;
	[Local, Size( Max )] public float[] Daze;
	[Local, Size( Max )] public float[] Strike;
	[Local, Size( Max )] public Vector4[] Want;
	[Local, Size( Max )] public Vector2[] Shove;

	[Local] public bool Started;
	[Local] public int Alive;
	[Local] public int Used;
	[Local] public int Ground;
	[Local, Size( Stronghold.MaxRings )] public int[] Walls;
	[Local] public float Slow;
	[Local] public int Wave;
	[Local] public bool Running;
	[Local] public int Total;
	[Local] public int Spawned;
	[Local] public int Left;
	[Local] public int BossesLeft;
	[Local] public float Pace;
	[Local] public float BossPace;
	[Local] public float Began;
	[Local] public float Cleared;
	[Local] public int Cursor;
	[Local] public int Restarted;
	[Local] public int Packs;
	[Local] public int Spawns;
	[Local] public int Swings;
	[Local] public int Deaths;
	[Local] public Vector4 LastSpawn;
	[Local] public Vector4 LastSwing;
	[Local] public Vector4 LastDeath;

	public static float Radius( int kind ) => kind == Runner ? 0.34f : kind == Brute ? 0.62f : kind == Spitter ? 0.4f : kind == Boss ? 1.15f : 0.38f;
	public static float Height( int kind ) => kind == Runner ? 1.7f : kind == Brute ? 2.3f : kind == Spitter ? 1.75f : kind == Boss ? 3.6f : 1.8f;
	public static float BaseHealth( int kind ) => kind == Runner ? 36f : kind == Brute ? 300f : kind == Spitter ? 72f : kind == Boss ? 2400f : 54f;
	public static float BaseSpeed( int kind ) => kind == Runner ? 3.1f : kind == Brute ? 0.95f : kind == Spitter ? 1.4f : kind == Boss ? 0.8f : 1.25f;
	public static float BaseDamage( int kind ) => kind == Runner ? 4f : kind == Brute ? 24f : kind == Spitter ? 8f : kind == Boss ? 70f : 6f;
	public static float Period( int kind ) => kind == Runner ? 0.8f : kind == Brute ? 1.7f : kind == Spitter ? 2.4f : kind == Boss ? 2.1f : 1.2f;
	public static float Mass( int kind ) => kind == Runner ? 0.8f : kind == Brute ? 4f : kind == Boss ? 20f : 1f;
	public static float StunTime( int kind ) => kind == Runner ? 0.22f : kind == Brute ? 0.35f : kind == Spitter ? 0.4f : kind == Boss ? 0.6f : 0.3f;
	public static float StunNeed( int kind ) => kind == Brute ? 0.22f : kind == Boss ? 0.12f : 0f;
	public static int Scrap( int kind, int wave ) => kind == Runner ? 6 : kind == Brute ? 20 : kind == Spitter ? 10 : kind == Boss ? 100 + 10 * wave : 5;
	public static float Reach( int kind ) => kind == Spitter ? SpitRange : Radius( kind ) + 0.4f;
	public static float WallReach( int kind ) => kind == Spitter ? 3f : Radius( kind ) + 0.4f;
	public static float ReachOf( int kind, int target ) => target >= Wall ? WallReach( kind ) : Reach( kind );
	public static int Sector( Vector2 p )
	{
		float bearing = atan( p.y, p.x );
		if ( bearing < 0f ) bearing += Tau;
		return clamp( (int)(bearing / Tau * Stronghold.RingSize), 0, Stronghold.RingSize - 1 );
	}

	public static int Regulars( int wave ) => (int)(6f + 4.2f * wave + 0.16f * wave * wave);
	public static int Bosses( int wave ) => wave > 0 && wave % 5 == 0 ? 1 + wave / 15 : 0;
	public static int Count( int wave ) => Regulars( wave ) + Bosses( wave );
	public static bool BossWave( int wave ) => Bosses( wave ) > 0;
	public static float Tough( int wave )
	{
		float w = min( wave - 1, 29 ), past = max( wave - 30, 0 );
		return (1f + 0.12f * w + 0.006f * w * w + 0.2f * past) * (1f + 0.12f * Scene.First<Game>().Prestige) * max( 1f - Game.M( CardDeck.WeakDead ), 0.5f );
	}
	public static float Haste( int wave ) => min( 1f + 0.012f * (wave - 1), 1.35f );
	public static float Might( int wave ) => 1f + 0.05f * (wave - 1);
	public static float Arc( int wave ) => min( 0.45f + 0.24f * (wave - 1), 3.1416f );
	public static float Interval( int wave ) => (22f + 2.2f * wave) / Regulars( wave );
	public static int Bonus( int wave ) => 10 + 5 * wave;
	public static int Pick( int wave, int n )
	{
		if ( n == 2 && wave == 3 ) return Runner;
		if ( n == 2 && wave == 6 ) return Brute;
		if ( n == 2 && wave == 9 ) return Spitter;
		float roll = Random.Float( Random.Hash( (uint)(wave * 7919 + 13), (uint)n ) );
		float spit = wave >= 9 ? min( 0.05f + 0.02f * (wave - 9), 0.16f ) : 0f;
		float brute = wave >= 6 ? min( 0.05f + 0.012f * (wave - 6), 0.14f ) : 0f;
		float run = wave >= 3 ? min( 0.12f + 0.03f * (wave - 3), 0.34f ) : 0f;
		return roll < spit ? Spitter : roll < spit + brute ? Brute : roll < spit + brute + run ? Runner : Walker;
	}

	public bool Living( int i ) => i >= 0 && i < Max && (State[i] == Walking || State[i] == Attacking);
	public Vector3 Feet( int i ) => new Vector3( At[i].x, At[i].y, At[i].z );
	public Vector3 Chest( int i ) => new Vector3( At[i].x, At[i].y + Height( Kind[i] ) * 0.62f, At[i].z );
	public Vector3 Facing( int i ) => new Vector3( cos( At[i].w ), 0f, sin( At[i].w ) );
	public int Target( int i ) => (int)Aim[i].z;

	public int Nearest( Vector3 from, float range )
	{
		int found = -1;
		float best = range * range;
		for ( int i = 0; i < Used; i++ )
		{
			if ( State[i] != Walking && State[i] != Attacking ) continue;
			var d = Chest( i ) - from;
			float far = dot( d, d );
			if ( far < best ) { best = far; found = i; }
		}
		return found;
	}

	public int Struck( Vector3 from, Vector3 dir, float reach )
	{
		int found = -1;
		float best = reach;
		for ( int i = 0; i < Used; i++ )
		{
			if ( State[i] != Walking && State[i] != Attacking ) continue;
			float r = Radius( Kind[i] ), tall = Height( Kind[i] );
			var foot = Feet( i ) + new Vector3( 0f, r, 0f );
			float t = Capsule( from, dir, foot, foot + new Vector3( 0f, max( tall - 2f * r, 0.02f ), 0f ), r );
			if ( t >= 0f && t < best ) { best = t; found = i; }
		}
		return found;
	}

	static float Capsule( Vector3 ro, Vector3 rd, Vector3 pa, Vector3 pb, float r )
	{
		var ba = pb - pa; var oa = ro - pa;
		float baba = dot( ba, ba ), bard = dot( ba, rd ), baoa = dot( ba, oa ), rdoa = dot( rd, oa ), oaoa = dot( oa, oa );
		float a = baba - bard * bard, b = baba * rdoa - baoa * bard, c = baba * oaoa - baoa * baoa - r * r * baba;
		float h = b * b - a * c;
		if ( h < 0f || abs( a ) < 1e-6f ) return -1f;
		float t = (-b - sqrt( h )) / a;
		float y = baoa + t * bard;
		if ( y > 0f && y < baba ) return t;
		var oc = y <= 0f ? oa : ro - pb;
		b = dot( rd, oc ); c = dot( oc, oc ) - r * r; h = b * b - c;
		return h > 0f ? -b - sqrt( h ) : -1f;
	}

	void Wound( int i, float damage, Vector3 from, float fling, bool daze )
	{
		if ( i < 0 || i >= Max || (State[i] != Walking && State[i] != Attacking) || damage <= 0f ) return;
		int kind = Kind[i];
		if ( Game.R( Relic.KillingFloor ) && At[i].x * At[i].x + At[i].z * At[i].z < 14f * 14f ) damage *= 1.5f;
		var away = new Vector2( At[i].x - from.x, At[i].z - from.z );
		float far = length( away );
		away = far > 1e-3f ? away / far : new Vector2( cos( At[i].w ), sin( At[i].w ) ) * -1f;
		float whole = max( Full[i], 1f ), before = clamp( Health[i] / whole, 0f, 1f );
		Health[i] -= damage;
		int mark = -1;
		for ( int k = 0; k < HitSlots; k++ ) if ( HitInfo[k].w > 0f && (int)HitInfo[k].y == i && Ticked - HitInfo[k].x < 0.6f ) mark = k;
		if ( mark < 0 ) { mark = HitNext; HitNext = (HitNext + 1) % HitSlots; HitNum[mark] = new Vector4( 0f, -10f, 0f, 0f ); HitInfo[mark] = new Vector4( 0f, i, 0f, max( before, 0.001f ) ); }
		HitSpot[mark] = At[i];
		if ( damage >= 0.15f * whole || (Health[i] <= 0f && damage >= 1f) ) HitNum[mark] = new Vector4( (Ticked - HitNum[mark].y < 0.25f ? HitNum[mark].x : 0f) + damage, Ticked, 0f, 0f );
		HitInfo[mark] = new Vector4( Ticked, i, clamp( Health[i] / whole, 0f, 1f ), HitInfo[mark].w );
		var blood = Scene.First<Blood>();
		if ( blood.IsValid() && damage >= 1f ) blood.Spray( Chest( i ), new Vector3( away.x, 0.12f, away.y ), Health[i] <= 0f ? 1.5f : clamp( 0.3f + damage / whole * 1.6f, 0.3f, 1.2f ) );
		if ( blood.IsValid() && Health[i] <= 0f ) blood.Fall( i, new Vector3( At[i].x, 0f, At[i].z ) );
		Shove[i] += away * (min( damage * 0.12f, 4f ) * fling / Mass( kind ));
		if ( Health[i] <= 0f )
		{
			State[i] = Dying; Clock[i] = 0f; Stun[i] = 0f; Strike[i] = 0f;
			Shove[i] += away * (2.5f * fling / Mass( kind ));
			Deaths++; LastDeath = new Vector4( At[i].x, At[i].y, At[i].z, kind );
			var game = Scene.First<Game>();
			if ( game.IsValid() ) game.Killed( (int)MathF.Round( Scrap( kind, Wave ) * (1f + 0.15f * game.Tech[T.Salvage]) ) );
			return;
		}
		if ( !daze ) return;
		Daze[i] += damage;
		if ( Daze[i] >= StunNeed( kind ) * Full[i] )
		{
			Daze[i] = 0f;
			Stun[i] = max( Stun[i], StunTime( kind ) );
			if ( State[i] == Attacking ) Clock[i] = 0f;
		}
	}

	[Message] public void Hurt( int index, float damage, Vector3 from ) { Wound( index, damage, from, 1f, true ); }

	[Message]
	public void Blast( Vector3 at, float radius, float damage )
	{
		for ( int i = 0; i < Used; i++ )
		{
			if ( State[i] != Walking && State[i] != Attacking ) continue;
			float far = max( length( Chest( i ) - at ) - Radius( Kind[i] ), 0f );
			if ( far >= radius ) continue;
			Wound( i, damage * (1f - 0.65f * far / max( radius, 0.01f )), at, 2.5f, true );
		}
	}

	[Message]
	public void StartWave()
	{
		var game = Scene.First<Game>();
		if ( Running || !game.IsValid() || game.Phase != Game.Building ) return;
		var deal = Scene.First<Cards>();
		if ( deal.IsValid() && deal.Pending ) return;
		Wave = game.Wave + 1 + WaveOffset;
		Running = true;
		Total = max( (int)(Regulars( Wave ) * CountScale), 1 ) + Bosses( Wave );
		BossesLeft = Bosses( Wave );
		Spawned = 0; Packs = 0; Pace = 1.5f; BossPace = 0f; Began = Time.Now;
		Left = Total;
		game.SetPhase( Game.Fighting );
	}

	[Message]
	public void Reset()
	{
		for ( int i = 0; i < Loop.Rolled( Max ); i++ ) { State[i] = Free; Health[i] = 0f; Strike[i] = 0f; }
		Used = 0; Alive = 0; Running = false; Wave = 0; Total = 0; Spawned = 0; Left = 0; BossesLeft = 0;
	}

	bool Spawn( int kind, float angle, float out_, uint seed )
	{
		int slot = -1;
		for ( int n = 0; n < Loop.Rolled( Max ) && slot < 0; n++ )
		{
			int at = (Cursor + n) % Max;
			if ( State[at] == Free ) slot = at;
		}
		if ( slot < 0 ) return false;
		Cursor = (slot + 1) % Max;
		var p = new Vector2( cos( angle ), sin( angle ) ) * (SpawnRadius + out_);
		At[slot] = new Vector4( p.x, 0f, p.y, angle + 3.14159265f );
		Kind[slot] = kind;
		float boss = kind == Boss ? 1f + 0.4f * (Wave / 5 - 1) : 1f;
		Full[slot] = BaseHealth( kind ) * Tough( Wave ) * boss * HealthScale;
		Health[slot] = Full[slot];
		Speed[slot] = BaseSpeed( kind ) * Haste( Wave ) * SpeedScale * (0.86f + 0.28f * Random.Float( seed + 5u ));
		Hits[slot] = BaseDamage( kind ) * Might( Wave ) * DamageScale;
		State[slot] = Walking; Clock[slot] = 0f; Stun[slot] = 0f; Daze[slot] = 0f; Strike[slot] = 0f;
		Shove[slot] = new Vector2( 0f, 0f ); Want[slot] = new Vector4( 0f, 0f, 0f, 0f ); Aim[slot] = new Vector4( -p.x, -p.y, -1f, 1e9f );
		Look[slot] = (int)(Random.Hash( seed, 77u ) & 0xffffu);
		Used = max( Used, slot + 1 );
		Spawned++; Spawns++; LastSpawn = new Vector4( p.x, 0f, p.y, kind );
		return true;
	}

	protected override void OnFixedUpdate()
	{
		var game = Scene.First<Game>();
		var fort = Scene.First<Stronghold>();
		float dt = Time.Delta;
		Ticked = Time.Now;
		if ( !Started ) { Started = true; Cleared = -100f; Began = -100f; }

		Ground = 0;
		if ( fort.IsValid() && fort.Started )
			for ( int c = 0; c < 9; c++ ) if ( fort.Kind[c] != 0 && fort.Hp[c] > 0f ) Ground |= 1 << c;

		for ( int ring = 0; ring < Stronghold.MaxRings; ring++ )
		{
			int stands = 0;
			if ( fort.IsValid() && fort.Started )
				for ( int k = 0; k < Stronghold.RingSize; k++ ) if ( fort.BarrierStands( ring * Stronghold.RingSize + k ) ) stands |= 1 << k;
			Walls[ring] = stands;
		}
		float spikes = game.IsValid() ? 6f * game.Tech[T.Spikes] * dt : 0f;
		Slow = (game.IsValid() ? max( 1f - 0.08f * game.Tech[Tech.TripFlares], 0.2f ) : 1f) * Works.Slowing();

		var blows = new float[9];
		var breaks = new float[Stronghold.Barriers];
		int alive = 0, high = 0;
		for ( int i = 0; i < Used; i++ )
		{
			if ( State[i] == Free ) continue;
			high = i + 1;
			int aimed = (int)Aim[i].z;
			if ( Strike[i] > 0f )
			{
				if ( aimed >= Wall && aimed < Wall + Stronghold.Barriers ) breaks[aimed - Wall] += Strike[i];
				else if ( aimed >= 0 && aimed < 9 ) blows[aimed] += Strike[i];
				Strike[i] = 0f; Swings++; LastSwing = new Vector4( At[i].x, At[i].y, At[i].z, Kind[i] );
			}
			if ( spikes > 0f && State[i] == Attacking && aimed >= Wall ) Wound( i, spikes, Feet( i ) + new Vector3( Aim[i].x, 0f, Aim[i].y ), 0f, false );
			if ( State[i] == Walking || State[i] == Attacking ) alive++;
		}
		Used = high; Alive = alive;
		if ( fort.IsValid() )
		{
			for ( int c = 0; c < 9; c++ ) if ( blows[c] > 0f ) fort.Damage( c, blows[c] );
			for ( int b = 0; b < Loop.Rolled( Stronghold.Barriers ); b++ ) if ( breaks[b] > 0f ) fort.DamageBarrier( b, breaks[b] );
		}

		if ( !game.IsValid() ) return;
		if ( game.Phase == Game.Lost ) Running = false;
		if ( game.Restarts != Restarted || (!Running && game.Phase == Game.Building && game.Wave + WaveOffset < Wave) ) { Restarted = game.Restarts; Reset(); }
		if ( !Running && AutoStart > 0f && game.Phase == Game.Building && game.PhaseClock >= AutoStart ) StartWave();
		if ( !Running ) { Left = Alive; return; }

		if ( Spawned < Total )
		{
			Pace -= dt; BossPace -= dt;
			int regular = Total - Bosses( Wave ), sent = Spawned - (Bosses( Wave ) - BossesLeft);
			if ( BossesLeft > 0 && BossPace <= 0f && (sent * 2 >= regular || sent >= regular) )
			{
				uint seed = Random.Hash( (uint)(Wave * 31 + 7), (uint)BossesLeft );
				if ( Spawn( Boss, (Random.Float( seed ) - 0.5f) * 0.6f, 1.5f, seed ) ) { BossesLeft--; BossPace = 4f; }
			}
			else if ( Pace <= 0f && sent < regular )
			{
				uint pack = Random.Hash( (uint)(Wave * 131 + 3), (uint)Packs );
				int size = min( min( 2 + (int)(pack % 3u) + Wave / 6, 8 ), regular - sent );
				float angle = (Random.Float( pack + 1u ) - 0.5f) * 2f * Arc( Wave );
				int made = 0;
				for ( int k = 0; k < size; k++ )
				{
					uint seed = Random.Hash( pack, (uint)(k + 11) );
					if ( Spawn( Pick( Wave, sent + k ), angle + (Random.Float( seed ) - 0.5f) * 0.3f, Random.Float( seed + 1u ) * 3.5f, seed ) ) made++;
				}
				Packs++;
				Pace += made > 0 ? Interval( Wave ) * made / max( CountScale, 0.1f ) : 0.5f;
			}
		}
		Left = Total - Spawned + Alive;
		if ( Spawned >= Total && Alive == 0 && game.Phase == Game.Fighting )
		{
			Running = false; Cleared = Time.Now;
			game.Earn( Bonus( Wave ) );
			game.SetPhase( Game.Building );
		}
	}

	[Kernel( Threads = Max, Local = 64, Count = nameof( Used ) )]
	void Steer( uint id )
	{
		int i = (int)id, state = State[i];
		if ( state != Walking && state != Attacking ) { Want[i] = new Vector4( 0f, 0f, 0f, 0f ); return; }
		int kind = Kind[i];
		float r = Radius( kind );
		var p = new Vector2( At[i].x, At[i].z );

		int cell = -1;
		float gap = 1e9f;
		var goal = p;
		for ( int c = 0; c < 9; c++ )
		{
			if ( (Ground >> c & 1) == 0 ) continue;
			var low = new Vector2( -7.5f + (c % 3) * Stronghold.Span, -7.5f + (c / 3) * Stronghold.Span );
			var q = clamp( p, low, low + new Vector2( Stronghold.Span, Stronghold.Span ) );
			float d = length( q - p );
			if ( d < gap ) { gap = d; cell = c; goal = q; }
		}
		var dir = gap > 1e-3f && cell >= 0 ? (goal - p) / gap : new Vector2( cos( At[i].w ), sin( At[i].w ) );

		float rho = length( p );
		int target = cell;
		if ( cell >= 0 && !(kind == Spitter && gap <= SpitRange) )
		{
			int sector = Sector( p ), ring = -1;
			for ( int k = Stronghold.MaxRings - 1; k >= 0; k-- )
				if ( ring < 0 && rho > Stronghold.RingRadius( k ) - 0.2f && (Walls[k] >> sector & 1) != 0 ) ring = k;
			if ( ring >= 0 )
			{
				float around = Stronghold.RingRadius( ring );
				int before = (sector + Stronghold.RingSize - 1) % Stronghold.RingSize, after = (sector + 1) % Stronghold.RingSize;
				bool openBefore = (Walls[ring] >> before & 1) == 0, openAfter = (Walls[ring] >> after & 1) == 0;
				if ( openBefore || openAfter )
				{
					float bearing = atan( p.y, p.x );
					if ( bearing < 0f ) bearing += Tau;
					float within = bearing / Tau * Stronghold.RingSize - sector;
					var through = Stronghold.BarrierAt( ring * Stronghold.RingSize + (openBefore && (!openAfter || within < 0.5f) ? before : after) );
					var way = new Vector2( through.x, through.y ) * ((around + r + 0.3f) / around) - p;
					dir = length( way ) > 1e-3f ? way / length( way ) : dir;
					gap = max( gap, Reach( kind ) + 1f );
				}
				else
				{
					dir = -p / max( rho, 1e-3f );
					gap = max( rho - around, 0f );
					target = Wall + ring * Stronghold.RingSize + sector;
				}
			}
		}

		// a supply crate on the ground draws three in four of the dead that come near it, unless a barricade stands between
		var drop = Scene.First<Events>();
		bool lured = false;
		float crateGap = 0f;
		if ( drop.IsValid() && drop.Stage == Events.Landed && kind != Boss && state == Walking && (Random.Hash( (uint)Look[i], 11u ) & 3u) != 0u )
		{
			var to = new Vector2( drop.At.x, drop.At.z ) - p;
			crateGap = length( to );
			float crateRho = length( new Vector2( drop.At.x, drop.At.z ) );
			bool barred = false;
			for ( int k = 0; k < Stronghold.MaxRings; k++ )
				if ( (Walls[k] >> Sector( p ) & 1) != 0 && (rho - Stronghold.RingRadius( k )) * (crateRho - Stronghold.RingRadius( k )) < 0f ) barred = true;
			if ( crateGap < Events.Lure && !barred )
			{
				lured = true;
				dir = crateGap > 1e-3f ? to / crateGap : dir;
				gap = 99f;
			}
		}

		var push = new Vector2( 0f, 0f );
		for ( int j = 0; j < Used; j++ )
		{
			int other = State[j];
			if ( j == i || (other != Walking && other != Attacking) ) continue;
			float theirs = Radius( Kind[j] ), both = r + theirs + 0.08f;
			var d = p - new Vector2( At[j].x, At[j].z );
			float d2 = dot( d, d );
			if ( d2 >= both * both ) continue;
			float far = sqrt( d2 );
			var n = far > 1e-4f ? d / far : new Vector2( cos( i * 2.4f ), sin( i * 2.4f ) );
			float share = other == Attacking && state == Walking ? 1f : theirs / (r + theirs);
			push += n * ((both - far) * share);
		}
		push *= state == Attacking ? 2f : 7f;
		float shoved = length( push );
		if ( shoved > 3f ) push *= 3f / shoved;

		var drive = new Vector2( 0f, 0f );
		if ( lured ) drive = crateGap > 1.5f + r ? dir * Speed[i] : new Vector2( 0f, 0f );
		else if ( state == Walking && cell >= 0 && gap > ReachOf( kind, target ) )
		{
			float jam = clamp( -dot( push, dir ) * 0.8f, 0f, 1f );
			float turn = (Random.Hash( (uint)Look[i], 3u ) & 1u) == 0u ? 1f : -1f;
			drive = (dir * (1f - 0.5f * jam) + new Vector2( -dir.y, dir.x ) * (turn * jam)) * (Speed[i] * (rho < FlareRange ? Slow : 1f));
		}
		else if ( state == Walking && cell < 0 && length( p ) > 3f )
		{
			dir = -p / length( p );
			drive = dir * (Speed[i] * 0.6f);
		}
		Want[i] = new Vector4( drive.x, drive.y, push.x, push.y );
		Aim[i] = new Vector4( dir.x, dir.y, target, gap );
	}

	[Kernel( Threads = Max, Local = 64, Count = nameof( Used ) )]
	void Move( uint id )
	{
		int i = (int)id, state = State[i];
		if ( state == Free ) return;
		float dt = Time.Delta;
		int kind = Kind[i];
		float r = Radius( kind ), before = Clock[i];
		Clock[i] = before + dt;
		var p = new Vector2( At[i].x, At[i].z );
		var shove = Shove[i];
		Shove[i] = shove * exp( -6f * dt );

		if ( state == Dying )
		{
			p += shove * dt;
			At[i] = new Vector4( p.x, 0f, p.y, At[i].w );
			if ( Clock[i] >= DieTime ) State[i] = Free;
			return;
		}

		bool stunned = Stun[i] > 0f;
		Stun[i] = max( Stun[i] - dt, 0f );
		var want = Want[i];
		var aim = Aim[i];
		int cell = (int)aim.z;
		p += ((stunned ? new Vector2( 0f, 0f ) : new Vector2( want.x, want.y )) + new Vector2( want.z, want.w ) + shove) * dt;

		for ( int c = 0; c < 9; c++ )
		{
			if ( (Ground >> c & 1) == 0 ) continue;
			var low = new Vector2( -7.5f + (c % 3) * Stronghold.Span - r, -7.5f + (c / 3) * Stronghold.Span - r );
			var high = low + new Vector2( Stronghold.Span + 2f * r, Stronghold.Span + 2f * r );
			if ( p.x <= low.x || p.y <= low.y || p.x >= high.x || p.y >= high.y ) continue;
			float left = p.x - low.x, right = high.x - p.x, down = p.y - low.y, up = high.y - p.y;
			float least = min( min( left, right ), min( down, up ) );
			if ( least == left ) p.x = low.x; else if ( least == right ) p.x = high.x; else if ( least == down ) p.y = low.y; else p.y = high.y;
		}
		float outside = length( p );
		if ( outside > Arena ) { p *= Arena / outside; outside = Arena; }
		int sector = Sector( p );
		for ( int k = 0; k < Stronghold.MaxRings; k++ )
		{
			float around = Stronghold.RingRadius( k );
			if ( (Walls[k] >> sector & 1) == 0 || abs( outside - around ) >= r || outside < 1e-3f ) continue;
			float held = outside >= around ? around + r : around - r;
			p *= held / outside; outside = held;
		}

		float yaw = At[i].w;
		if ( !stunned )
		{
			float turn = atan( aim.y, aim.x ) - yaw;
			turn -= Tau * floor( (turn + 3.14159265f) / Tau );
			yaw += turn * (1f - exp( -8f * dt ));
		}
		At[i] = new Vector4( p.x, 0f, p.y, yaw );

		float reach = ReachOf( kind, cell );
		if ( state == Walking )
		{
			if ( cell >= 0 && aim.w <= reach && !stunned ) { State[i] = Attacking; Clock[i] = 0f; }
		}
		else if ( cell < 0 || aim.w > reach + 0.6f ) { State[i] = Walking; Clock[i] = 0f; }
		else if ( stunned ) Clock[i] = 0f;
		else
		{
			float period = Period( kind ), lands = period * StrikeAt;
			if ( floor( (Clock[i] - lands) / period ) > floor( (before - lands) / period ) ) Strike[i] = Hits[i];
		}
	}

	bool Bodies()
	{
		var fx = Scene.First<SyntyEffects>();
		return ShowBodies || (fx.IsValid() && fx.HordeBodies);
	}

	protected override bool ShouldDraw() => Used > 0 && Bodies();

	static Vector3 Tint( int kind ) => kind == Runner ? new Vector3( 0.85f, 0.72f, 0.18f ) : kind == Brute ? new Vector3( 0.8f, 0.22f, 0.14f ) : kind == Spitter ? new Vector3( 0.6f, 0.32f, 0.9f ) : kind == Boss ? new Vector3( 1f, 0.1f, 0.35f ) : new Vector3( 0.38f, 0.62f, 0.3f );

	[Draw( After = Stage.Lighting )]
	Color BodiesPass( in ScreenPixel px )
	{
		if ( Used == 0 || !Bodies() ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		if ( rd.y > -1e-4f && eye.y > 8f ) return px.Color;

		float best = depth;
		int found = -1;
		bool nose = false, glob = false;
		for ( int i = 0; i < Used; i++ )
		{
			int state = State[i];
			if ( state == Free ) continue;
			int kind = Kind[i];
			float r = Radius( kind ), tall = Height( kind );
			var foot = Feet( i );
			var oc = foot + new Vector3( 0f, tall * 0.5f, 0f ) - eye;
			float along = dot( oc, rd ), bound = tall * 0.5f + r + (kind == Spitter && state == Attacking ? SpitRange : 0.3f);
			if ( along < 0f || along - bound > best || dot( oc, oc ) - along * along > bound * bound ) continue;
			var fwd = Facing( i );
			var top = new Vector3( 0f, max( tall - 2f * r, 0.02f ), 0f );
			if ( state == Dying )
			{
				float fall = clamp( Clock[i] / 0.5f, 0f, 1f );
				fall = fall * fall;
				top = (new Vector3( 0f, 1f, 0f ) * (1f - fall) - fwd * fall).Normal * top.y;
				foot.y -= max( Clock[i] - 1.6f, 0f ) * 1.1f * r;
			}
			var low = foot + new Vector3( 0f, r, 0f );
			float t = Capsule( eye, rd, low, low + top, r );
			if ( t >= 0f && t < best ) { best = t; found = i; nose = false; glob = false; }
			if ( state == Dying ) continue;
			var head = low + top + fwd * (r * 0.75f);
			var oh = eye - head;
			float b = dot( rd, oh ), h = b * b - (dot( oh, oh ) - r * r * 0.2f);
			if ( h > 0f && -b - sqrt( h ) > 0f && -b - sqrt( h ) < best ) { best = -b - sqrt( h ); found = i; nose = true; glob = false; }
			if ( kind == Spitter && state == Attacking )
			{
				float period = Period( kind ), phase = Clock[i] - period * floor( Clock[i] / period ), flown = (phase - (period * StrikeAt - SpitFlight)) / SpitFlight;
				if ( flown > 0f && flown < 1f )
				{
					var at = low + top + new Vector3( Aim[i].x, 0f, Aim[i].y ) * (Aim[i].w * flown) + new Vector3( 0f, 2.2f * flown * (1f - flown) - (tall - 1.2f) * flown, 0f );
					var og = eye - at;
					b = dot( rd, og ); h = b * b - (dot( og, og ) - 0.03f);
					if ( h > 0f && -b - sqrt( h ) > 0f && -b - sqrt( h ) < best ) { best = -b - sqrt( h ); found = i; glob = true; nose = false; }
				}
			}
		}
		if ( found < 0 ) return px.Color;

		int k = Kind[found], st = State[found];
		float rad = Radius( k ), height = Height( k );
		var hit = eye + rd * best;
		var base_ = Feet( found );
		var axis = new Vector3( base_.x, hit.y, base_.z );
		var normal = (hit - axis).Normal;
		float up = (hit.y - base_.y) / height;
		if ( up > 1f - rad / height ) normal = (hit - (base_ + new Vector3( 0f, height - rad, 0f ))).Normal;
		var tint = Tint( k );
		if ( glob ) return new Color( 0.5f, 1.6f, 0.2f, px.Color.a );
		if ( nose ) tint = new Vector3( 0.9f, 0.9f, 0.85f );
		else if ( st != Dying && up > Health[found] / max( Full[found], 1f ) ) tint *= 0.22f;
		float lit = 0.3f + 0.7f * max( dot( normal, new Vector3( 0.35f, 0.8f, 0.45f ) ), 0f );
		var col = tint * lit * 0.55f;
		if ( st == Attacking )
		{
			float period = Period( k ), phase = (Clock[found] - period * floor( Clock[found] / period )) / period;
			col += new Vector3( 1f, 0.8f, 0.5f ) * (0.5f * max( 1f - abs( phase - StrikeAt ) * 8f, 0f ));
		}
		if ( Stun[found] > 0f ) col = mix( col, new Vector3( 1f, 1f, 1f ), 0.6f );
		if ( st == Dying ) col *= 0.45f;
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
