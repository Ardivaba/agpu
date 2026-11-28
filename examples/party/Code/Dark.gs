using static Sandbox.Gpu.Glsl;

/// <summary>
/// Lights Out: a server floor after a power cut, rows of racks with aisles between, the only light the lamp each
/// player carries. One seat is "it" and glows red; touching another passes it on. Nobody goes out: the round is
/// placed by how long each seat was it, whoever is it at the end last. A lamp dims when its carrier stands still,
/// so the dark hides those who dare to stop. Party walks the players and asks Kept() where the racks let them be.
/// </summary>
[Title( "Dark" ), Category( "Party" ), Icon( "flashlight_on" ), Order( 25 )]
public sealed class Dark : GpuComponent
{
	public const int N = 13, Cells = N * N;
	public const float Cell = 2f, Half = N * Cell * 0.5f;
	public const float TagReach = 1.25f, Shock = 0.7f, NoTagBack = 2f, ItPace = 1.1f;

	public const float FirstAt = 1.2f, FirstShock = 1f, Lunge = 1f, Knock = 5f, Ember = 0.06f, Dims = 0.9f, Flare = 0.45f;
	public const float SurgeSeconds = 1.3f, SurgeWarns = 0.5f, SurgeFirst = 10f, Frantic = 10f, FranticEvery = 4f;
	public const float StaleAfter = 9f, StaleFull = 19f, StalePace = 0.25f, StaleReach = 0.3f, FranticPace = 0.12f, FranticReach = 0.15f;
	public const float BumpSpeed = 5.5f, BumpDazes = 10f, Stride = 1.7f, StepGap = 0.12f, HeartReach = 6f;
	public const int AlarmVoice = 22, HeartVoice = 23, HumVoice = 26, BuzzVoice = 27;

	/// <summary>Start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>The seat that starts as it (-1: drawn by the match's luck, -2: nobody ever is).</summary>
	[Property] public int TestIt { get; set; } = -1;
	/// <summary>Seconds before the round's end at which whoever is it blows up, and how far the blast throws the others.</summary>
	[Property] public float BlowsBefore { get; set; } = 1.3f;
	[Property] public float BlowReach { get; set; } = 6.5f;
	/// <summary>For pictures: the first surge comes this many seconds into the round (0: by its own schedule).</summary>
	[Property] public float TestSurge { get; set; }
	/// <summary>For pictures: the emergency lights stay up.</summary>
	[Property] public bool TestLit { get; set; }
	/// <summary>For pictures: seats start having been it for this many seconds times a number of their own (seat 0..7: 3, 0, 5, 2, 7, 4, 1, 6).</summary>
	[Property] public float TestHeld { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public int It;               // the seat that is it (-1: nobody yet)
	[Local] public int Was;              // the seat that was it before, safe from a tag back until SafeUntil
	[Local] public float TaggedAt;       // Clock of the last tag
	[Local] public float SafeUntil;
	[Local] public float SurgeUntil;     // Clock until which the emergency lights are up, showing everyone
	[Local] public float SurgeNext;
	[Local] public float SurgeWarn;      // Clock at which the flicker ahead of the next surge begins (SurgeNext - SurgeWarns)
	[Local] public float SurgeAt;        // Clock the last surge began (0: none yet)
	[Local] public int Surges;           // surges so far this round
	[Local] public bool SurgeCalled;     // the coming surge's sound has begun
	[Local] public int Tags;             // times it has changed hands this round
	[Local] public float Hot;            // 0..1: how far it's catch-up has come, from StaleAfter seconds without a tag
	[Local] public float Haste;          // it's pace now, catch-up and the last seconds counted (Pace's answer)
	[Local] public float Grasp;          // it's reach now (metres), catch-up and the last seconds counted; a dash adds Lunge
	[Local] public bool Opened;          // play has begun this round
	[Local] public bool Ended;           // the places have been sent
	[Local] public Vector4 Blew;         // the round's last moment, when whoever is it goes up: x, z, Clock (0: not yet), its seat
	[Local] public float StepAt;         // Clock of the last bot's footstep heard
	[Local] public float Pulse;          // the heartbeat's volume
	[Local] public float Beat;           // the heartbeat's pitch
	[Local] public float Buzz;           // the lamp buzz's volume
	[Local] public float Air;            // how much of the hum is up
	[Buffer( Party.Max )] public float[] Held;     // seconds each seat has been it this round
	[Buffer( Party.Max )] public Vector4[] Lamp;   // how bright its lamp is (0..1), Clock it was last tagged (became it), Clock it last tagged another, Clock it last bumped a rack
	[Buffer( Party.Max )] public int[] Rank;       // where each seat stands now, 0 the best: least time as it first, ties by seat, it itself last
	[Buffer( Party.Max )] public Vector4[] Gait;   // velocity x, z a tick ago, metres walked since its last footstep, its lamp's steady level under the flicker

	public static int Index( int x, int z ) => x + z * N;
	public static bool Inside( int x, int z ) => x >= 0 && x < N && z >= 0 && z < N;
	public static int CellX( float x ) => clamp( (int)floor( (x + Half) / Cell ), 0, N - 1 );
	public static int CellOf( Vector2 at ) => Index( CellX( at.x ), CellX( at.y ) );
	public static Vector2 Centre( int x, int z ) => new Vector2( (x + 0.5f) * Cell - Half, (z + 0.5f) * Cell - Half );
	public static Vector2 Centre( int cell ) => Centre( cell % N, cell / N );

	/// <summary>
	/// The racks, the same every match: six rows along x on the odd z lines, each broken by three cross aisles (one
	/// always down the middle), the ring by the walls and the square in the middle left open.
	/// tools/scene-dark.mjs lays the racks out by this same rule.
	/// </summary>
	public static bool Rack( int x, int z )
	{
		if ( x <= 0 || z <= 0 || x >= N - 1 || z >= N - 1 || (z & 1) == 0 ) return false;
		if ( x == N / 2 || (abs( x - N / 2 ) <= 1 && abs( z - N / 2 ) <= 1) ) return false;
		int row = z / 2, left = 1 + (row * 3 + 1) % 4, right = N - 2 - (row * 5 + 2) % 4;
		return x != left && x != right;
	}
	public static bool Solid( int cell ) => Rack( cell % N, cell / N );

	/// <summary>Seat k's own cell, in an aisle or by a wall.</summary>
	public static Vector2 SpawnAt( int k )
	{
		int e = N - 1, m = N / 2;
		return k == 0 ? Centre( 2, 2 ) : k == 1 ? Centre( e - 2, e - 2 ) : k == 2 ? Centre( e - 2, 2 ) : k == 3 ? Centre( 2, e - 2 ) : k == 4 ? Centre( m, 0 ) : k == 5 ? Centre( m, e ) : k == 6 ? Centre( 0, m ) : Centre( e, m );
	}

	public float Pace( int who ) => who == It ? max( Haste, ItPace ) : 1f;
	/// <summary>Whether it could tag seat who now, were it within reach: not it itself, not the one it just had it from.</summary>
	public bool Prey( int who ) { var party = Scene.First<Party>(); return party.IsValid() && who != It && !(who == Was && party.Clock < SafeUntil); }
	public bool Surging { get { var party = Scene.First<Party>(); return party.IsValid() && SurgeUntil > party.Clock; } }

	/// <summary>Where the racks and walls let a body be that wants to be at `to`.</summary>
	public Vector2 Kept( Vector2 to, int who )
	{
		float reach = Party.Reach, wall = Half - reach;
		var p = new Vector2( clamp( to.x, -wall, wall ), clamp( to.y, -wall, wall ) );
		int cx = CellX( p.x ), cz = CellX( p.y );
		for ( int dz = -1; dz <= 1; dz++ )
			for ( int dx = -1; dx <= 1; dx++ )
			{
				int x = cx + dx, z = cz + dz;
				if ( !Inside( x, z ) || !Rack( x, z ) ) continue;
				var mid = Centre( x, z );
				var near = new Vector2( clamp( p.x, mid.x - Cell * 0.5f, mid.x + Cell * 0.5f ), clamp( p.y, mid.y - Cell * 0.5f, mid.y + Cell * 0.5f ) );
				var off = p - near;
				float far = length( off );
				if ( far >= reach ) continue;
				if ( far > 1e-4f ) p = near + off * (reach / far);
				else { var from = p - mid; p = abs( from.x ) > abs( from.y ) ? new Vector2( mid.x + sign( from.x ) * (Cell * 0.5f + reach), p.y ) : new Vector2( p.x, mid.y + sign( from.y ) * (Cell * 0.5f + reach) ); }
			}
		return p;
	}

	void Begin( Party party )
	{
		Blew = Vector4.Zero;
		Round++; Set = true; Elapsed = TestElapsed; It = -1; Was = -1; TaggedAt = 0f; SafeUntil = 0f; SurgeUntil = 0f; SurgeNext = 0f;
		SurgeWarn = 0f; SurgeAt = 0f; Surges = 0; SurgeCalled = false; Tags = 0; Hot = 0f; Haste = ItPace; Grasp = TagReach;
		Opened = false; Ended = false; StepAt = 0f; Pulse = 0f; Beat = 1f; Buzz = 0f;
		for ( int k = 0; k < Party.Max; k++ )
		{
			Held[k] = max( TestHeld, 0f ) * ((k * 5 + 3) & 7); Lamp[k] = new Vector4( 1f, 0f, 0f, 0f );
			Rank[k] = k; Gait[k] = new Vector4( 0f, 0f, 0f, 1f );
		}
	}

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );

	/// <summary>No rack stands between two bodies.</summary>
	static bool Clear( Vector2 a, Vector2 b )
	{
		for ( int s = 1; s < 4; s++ ) if ( Solid( CellOf( mix( a, b, s * 0.25f ) ) ) ) return false;
		return true;
	}

	void Open( Party party, float now )
	{
		Opened = true;
		uint h = Random.Hash( (uint)(party.Luck + 5), (uint)(Round * 131 + 7) );
		float first = TestSurge > 0f ? TestSurge : SurgeFirst + 5f * Random.Float( h );
		SurgeNext = TestSurge <= 0f && first - Elapsed < 2f ? now + 2f + 3f * Random.Float( h + 1u ) : now + first - Elapsed;
		SurgeWarn = SurgeNext - SurgeWarns;
	}

	[Rolled]
	void Draw( Party party, float now )
	{
		int pick = TestIt >= 0 ? TestIt % party.Players : (int)(Random.Hash( (uint)(party.Luck + 1), (uint)(Round * 7 + 3) ) % (uint)party.Players);
		for ( int n = 0; n < Party.Max && party.State[pick] != Party.Alive; n++ ) pick = (pick + 1) % party.Players;
		if ( party.State[pick] != Party.Alive ) return;
		It = pick; Was = -1; TaggedAt = now; SafeUntil = now;
		Lamp[pick] = new Vector4( Lamp[pick].x, now, Lamp[pick].z, Lamp[pick].w );
		party.Stun( pick, FirstShock );
		party.Jolt( 0.45f );
		Sfx.Flat( Sounds.TagZap, 0.9f, 0.8f );
	}

	[Rolled]
	void Touched( Party party, float now, int ear )
	{
		if ( It < 0 || party.State[It] != Party.Alive || party.Stunned[It] > 0f || now - TaggedAt < (Was < 0 ? FirstShock : Shock) ) return;
		var a = Flat( party.At[It] ); var rush = Flat( party.Go[It] );
		bool lunging = party.Dash[It] > 0f && length( rush ) > 6f;
		int caught = -1;
		float nearest = 1e9f;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == It || party.State[j] != Party.Alive || (j == Was && now < SafeUntil) ) continue;
			var off = Flat( party.At[j] ) - a;
			float far = length( off ), reach = Grasp + (lunging && dot( rush, off ) > 0.75f * length( rush ) * far ? Lunge : 0f);
			if ( far >= reach || far >= nearest || !Clear( a, a + off ) ) continue;
			nearest = far; caught = j;
		}
		if ( caught < 0 ) return;
		int from = It;
		var b = Flat( party.At[caught] );
		var away = nearest > 0.01f ? (b - a) / nearest : new Vector2( 0f, 1f );
		Was = from; It = caught; TaggedAt = now; SafeUntil = now + NoTagBack; Tags++;
		Lamp[caught] = new Vector4( Lamp[caught].x, now, Lamp[caught].z, Lamp[caught].w );
		Lamp[from] = new Vector4( Lamp[from].x, Lamp[from].y, now, Lamp[from].w );
		party.Stun( caught, Shock );
		party.Shove( caught, new Vector3( away.x * Knock, 0f, away.y * Knock ) );
		party.Jolt( caught == ear || from == ear ? 0.65f : 0.3f );
		Sfx.At( Sounds.TagZap, new Vector3( (a.x + b.x) * 0.5f, party.Ground + 1.1f, (a.y + b.y) * 0.5f ), 1f, 0.94f + 0.14f * Random.Float( Random.Hash( (uint)Tags, (uint)Round ) ) );
		if ( caught == ear ) Sfx.Flat( Sounds.TagZap, 0.5f, 0.8f );
		Sfx.At( Sounds.TauntLaugh + (from & 3), new Vector3( a.x, party.Ground + 1.5f, a.y ), from == ear ? 0.5f : 0.3f, 1.04f + 0.02f * (from >> 2) );
	}

	void Surged( Party party, float now, float left )
	{
		if ( TestLit ) SurgeUntil = now + 1f;
		if ( !SurgeCalled && now >= SurgeWarn ) { SurgeCalled = true; Sfx.Flat( Sounds.PowerSurge, 0.75f, 1f ); }
		if ( now < SurgeNext ) return;
		SurgeAt = now; SurgeUntil = max( SurgeUntil, now + SurgeSeconds ); Surges++; SurgeCalled = false;
		float gap = 13f + 7f * Random.Float( Random.Hash( (uint)(party.Luck + 5), (uint)(Round * 131 + Surges) ) );
		if ( left - gap < Frantic ) gap = left > Frantic + FranticEvery ? left - Frantic : FranticEvery;
		SurgeNext = now + gap; SurgeWarn = SurgeNext - SurgeWarns;
		party.Jolt( 0.25f );
	}

	[Rolled]
	void Lit( Party party, float now, float dt, bool playing, int ear )
	{
		var hear = ear >= 0 ? Flat( party.At[ear] ) : Vector2.Zero;
		for ( int k = 0; k < party.Players; k++ )
		{
			var at = Flat( party.At[k] ); var go = Flat( party.Go[k] );
			var gait = Gait[k]; var lamp = Lamp[k];
			bool alive = party.State[k] == Party.Alive, stunned = party.Stunned[k] > 0f;
			float speed = alive ? length( go ) : 0f, glow = gait.w, stride = gait.z;
			var before = new Vector2( gait.x, gait.y );
			float was = length( before );
			uint h = Random.Hash( (uint)(party.Frames + k * 977), (uint)Round );
			if ( playing && alive && was > BumpSpeed && now - lamp.w > 0.5f )
			{
				var way = before / was;
				var probe = at + way * 0.3f;
				if ( dot( go, way ) < was * 0.4f && dot( probe - Kept( probe, k ), way ) > 0.2f )
				{
					lamp.w = now; glow = 1f;
					Sfx.At( Sounds.RackBump, new Vector3( at.x + way.x * 0.5f, party.Ground + 1f, at.y + way.y * 0.5f ), clamp( was / 13f, 0.4f, 1f ) * (k == ear ? 1f : 0.7f), 0.88f + 0.26f * Random.Float( h ) );
					if ( was > BumpDazes && !stunned ) party.Stun( k, 0.25f );
					if ( k == ear ) party.Jolt( clamp( was / 22f, 0.2f, 0.5f ) );
				}
			}
			bool lit = !playing || k == It || speed > 1f;
			glow = lit ? min( glow + dt * 5f, 1f ) : max( glow - dt * (1f - Ember) / Dims, Ember );
			float shown = glow;
			if ( playing && (stunned || (k == It && now - TaggedAt < Shock)) )
				shown *= Random.Float( Random.Hash( (uint)(now * 24f), (uint)(k + 17) ) ) < 0.45f ? 0.2f : 1f;
			if ( lamp.w > 0f ) shown = max( shown, clamp( 1f - (now - lamp.w) / Flare, 0f, 1f ) );
			if ( playing && alive && !stunned && speed > 1f ) stride += speed * dt;
			if ( stride >= Stride )
			{
				stride = 0f;
				bool own = k == ear, close = ear < 0 || length( at - hear ) < 8f;
				if ( own || ((glow > 0.3f || close) && now - StepAt >= StepGap) )
				{
					if ( !own ) StepAt = now;
					Sfx.At( Sounds.RaisedStep, new Vector3( at.x, party.Ground + 0.1f, at.y ), (own ? 0.3f : 0.15f) * (k == It ? 1.5f : 1f), (k == It ? 0.8f : 0.95f) + 0.2f * Random.Float( h + 1u ) );
				}
			}
			Gait[k] = new Vector4( go.x, go.y, stride, glow );
			Lamp[k] = new Vector4( shown, lamp.y, lamp.z, lamp.w );
		}
	}

	[Rolled]
	void Ranked( Party party )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ )
				if ( j != k && (k == It || (j != It && (Held[j] < Held[k] || (Held[j] == Held[k] && j < k)))) ) ahead++;
			Rank[k] = k < party.Players ? ahead : k;
		}
	}

	void Heard( Party party, float now, float dt, bool playing, float frantic, int ear )
	{
		float gain = Profile.Gain( Profile.Effects ), air = Profile.Gain( Profile.Ambience );
		bool up = party.Phase == Party.Play || party.Phase == Party.Intro, warned = playing && now >= SurgeWarn && now < SurgeNext;
		Air += clamp( (up ? 1f : 0f) - Air, -dt * 1.5f, dt * 0.8f );
		Vol.Loop2D( HumVoice, Sounds.ServerHum, max( Air * 0.16f * air, 0.002f ), SurgeUntil > now ? 1.05f : 1f );
		float beats = 0f, rate = 1f, buzzes = warned ? 0.2f + 0.3f * clamp( (now - SurgeWarn) / SurgeWarns, 0f, 1f ) : 0f;
		if ( playing && It >= 0 )
		{
			var where = new Vector3( party.At[It].x, party.Ground + 1.2f, party.At[It].z );
			Vol.Loop( AlarmVoice, Sounds.ItAlarm, Isl.ToSbox( where ), (It == ear ? 0.2f : 0.34f) * gain, 1f + 0.22f * Hot + 0.1f * frantic, Sfx.Carries );
			if ( ear == It )
			{
				float worn = clamp( Held[ear] / 25f, 0f, 1f );
				beats = 0.5f + 0.35f * worn; rate = 1f + 0.45f * worn + 0.15f * frantic;
			}
			else if ( ear >= 0 )
			{
				float close = clamp( 1f - length( Flat( party.At[It] ) - Flat( party.At[ear] ) ) / HeartReach, 0f, 1f );
				beats = 0.8f * sqrt( close ); rate = 1f + 0.6f * close;
			}
		}
		if ( playing && ear >= 0 )
		{
			float glow = Gait[ear].w;
			if ( party.Stunned[ear] > 0f ) buzzes = max( buzzes, 0.5f );
			else if ( ear != It && party.State[ear] == Party.Alive && glow < 0.97f && glow > Ember + 0.01f && length( Flat( party.Go[ear] ) ) <= 1f ) buzzes = max( buzzes, 0.35f );
			if ( Lamp[ear].w > 0f && now - Lamp[ear].w < Flare ) buzzes = max( buzzes, 0.4f );
		}
		Pulse = mix( Pulse, beats, 1f - exp( -5f * dt ) );
		Beat = mix( Beat, rate, 1f - exp( -3f * dt ) );
		Buzz = mix( Buzz, buzzes, 1f - exp( -12f * dt ) );
		Vol.Loop2D( HeartVoice, Sounds.Heartbeat, max( Pulse * gain, 0.002f ), Beat );
		Vol.Loop2D( BuzzVoice, Sounds.LampBuzz, max( Buzz * gain, 0.002f ), 1f + 0.25f * (warned ? clamp( (now - SurgeWarn) / SurgeWarns, 0f, 1f ) : 0f) );
	}

	[Rolled]
	/// <summary>Time is up for whoever is it: it goes up in a blast that throws it and knocks back everyone near.</summary>
	void Blown( Party party, float now )
	{
		var at = party.At[It];
		Blew = new Vector4( at.x, at.z, now, It );
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( k == It || party.State[k] != Party.Alive ) continue;
			var off = new Vector2( party.At[k].x - at.x, party.At[k].z - at.z );
			float far = max( length( off ), 0.05f );
			if ( far > BlowReach ) continue;
			var push = off / far * (13f * (1f - far / BlowReach));
			party.Shove( k, new Vector3( push.x, 0f, push.y ) ); party.Stun( k, 0.55f );
		}
		float turn = Random.Float( Random.Hash( (uint)Round, (uint)It ) ) * 6.2831853f;
		party.Blow( It, new Vector3( sin( turn ) * 3.5f, 14f, cos( turn ) * 3.5f ) );
		party.Jolt( 1f );
		Sfx.Flat( Sounds.OfficeBlast, 1f, 0.85f ); Sfx.Flat( Sounds.TagZap, 0.9f, 0.6f );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Dark;
		bool coming = party.Floor == Party.Dark - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set || (here && Opened && party.Phase == Party.Intro) ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool playing = party.Phase == Party.Play && !Ended;
		if ( party.Phase == Party.Play ) Elapsed = party.Since + TestElapsed;
		float left = max( party.RoundSeconds - Elapsed, 0f ), frantic = playing ? clamp( 1f - left / Frantic, 0f, 1f ) : 0f;
		int ear = -1;
		for ( int k = 0; k < party.Players; k++ ) if ( party.Bot[k] == 0 && ear < 0 ) ear = k;
		if ( playing )
		{
			if ( !Opened ) Open( party, now );
			if ( It < 0 && Elapsed >= FirstAt && TestIt >= -1 ) Draw( party, now );
			Hot = It >= 0 ? smoothstep( StaleAfter, StaleFull, now - TaggedAt ) : 0f;
			Haste = ItPace * (1f + StalePace * Hot + FranticPace * frantic);
			Grasp = TagReach * (1f + StaleReach * Hot + FranticReach * frantic);
			if ( It >= 0 ) Held[It] += dt;
			if ( Blew.z <= 0f ) Touched( party, now, ear );
			if ( Blew.z <= 0f && It >= 0 && left < BlowsBefore && party.State[It] == Party.Alive ) Blown( party, now );
			Surged( party, now, left );
			party.Bounds( new Vector4( 0f, 0f, Half - 1f, 0f ), Vector4.Zero );
		}
		Lit( party, now, dt, playing, ear );
		Ranked( party );
		Heard( party, now, dt, playing, frantic, ear );
		if ( !playing || left >= 0.12f ) return;
		Ended = true;
		for ( int k = 0; k < party.Players; k++ ) party.Placed( k, Rank[k] + 1 );
		party.Finish();
	}
}
