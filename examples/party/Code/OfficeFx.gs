using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything that moves in the office, drawn from the Office's ledgers and never changing them. Each frame the grid,
/// the bombs and the blasts are copied into this component's own tables (or staged by the Test fields, for pictures),
/// and what changed since the last frame becomes an event: a desk gone, a slab landed, an item taken or burnt, the
/// floor going. Bombs are ray-traced iron balls on the carpet; a blast is a cross of flame marched through the air
/// over the cells it reached, its light on the room, its smoke after, its scorch burnt into a carpet-wide buffer that
/// lasts the round. Paper, splinters, rubble, embers, fuse sparks and the sprinklers' water are particles in buffers,
/// flown, lit and splatted into a per-pixel grid as the street's confetti is. The floor says what is coming: hazard
/// stripes where a blast will reach, a growing shadow in a hatched frame where the ceiling will land. PARTICLES and
/// PARTY LIGHTS in the effects panel (F1) switch them; the warnings and a plain flame cross always show.
/// </summary>
[Title( "Office effects" ), Category( "Party" ), Icon( "local_fire_department" ), Order( 95 )]
public sealed class OfficeFx : GpuComponent
{
	public const int Pool = 12288, Drops = 2048, DropFrom = Pool, PerBlast = 48, EmberFrom = DropFrom + Drops;
	public const int Balls = 16, PerBomb = 8, FuseFrom = EmberFrom + PerBlast * Office.Blasts, N = 16384;
	public const int Cap = 2560 * 1440, Span = 72, Fine = 8, Side = Office.N * Fine, Texels = Side * Side;
	public const int Shots = 16, Births = 8, Glows = 8, Plans = 8, StageFrom = 24, Heads = 16;
	public const int Paper = 0, Wood = 1, Panel = 2, Rubble = 3, Glitter = 4;
	public const int DeskBurst = 1, SlabLand = 2, Taken = 3, Burnt = 4, Storm = 5;
	public const float Tau = 6.2831853f, FlameSeconds = 0.7f, SmokeSeconds = 3.2f, Creep = 0.035f, BombSize = 0.45f;
	const uint Nothing = 0xffffffffu;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.035f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Yellow = new Vector3( 1f, 0.62f, 0.03f );
	static readonly Vector3 Pink = new Vector3( 0.9f, 0.1f, 0.6f );
	static readonly Vector3 Teal = new Vector3( 0.06f, 0.85f, 0.78f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>The ceiling's height over the carpet (metres): where the sprinklers hang and the smoke gathers.</summary>
	[Property] public float Ceiling { get; set; } = 3.6f;
	[Property, Range( 0.3f, 3f )] public float PaperSize { get; set; } = 0.85f;
	[Property, Range( 0f, 1f )] public float ScorchDark { get; set; } = 0.5f;
	[Property] public int PaperPerDesk { get; set; } = 22;
	[Property, Range( 0f, 4f )] public float BlastLight { get; set; } = 1f;
	/// <summary>For pictures: a bomb staged in this cell (x + 11 z; -1: none), without the rules.</summary>
	[Property] public int TestBomb { get; set; } = -1;
	/// <summary>The Clock at which the staged bomb goes off (0: it never does).</summary>
	[Property] public float TestBlast { get; set; }
	[Property] public int TestRange { get; set; } = 3;
	/// <summary>This many more staged bombs, each two cells on along +x and 0.12 s later.</summary>
	[Property] public int TestChain { get; set; }
	/// <summary>The staged bomb slides along +x at this speed (metres a second).</summary>
	[Property] public float TestSlide { get; set; }
	/// <summary>The Clock at which a desk's worth of paper and splinters bursts from the staged bomb's cell (the middle without one).</summary>
	[Property] public float TestPaper { get; set; }
	/// <summary>One item of each kind lies on the middle row.</summary>
	[Property] public bool TestItems { get; set; }
	/// <summary>The Clock at which the staged items are taken (0: never).</summary>
	[Property] public float TestTaken { get; set; }
	/// <summary>The Clock at which the ceiling starts to come down, staged (0: as the Office says).</summary>
	[Property] public float TestClosing { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Dt;
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool LampsOn;
	[Local] public bool Stirred;
	[Local] public bool Clearing;
	[Local] public int Serial;
	[Local] public int First;
	[Local] public int Cursor;
	[Local] public int Fresh;
	[Local] public int ShotNext;
	[Local] public float ShotAt;
	[Local] public float Hot;
	[Local] public float CharUntil;
	[Local] public float Closing;
	[Local] public float Haze;
	[Local] public float EndAt;
	[Local] public int PlanCount;
	[Local] public int BallCount;
	[Local] public int GlowCount;
	[Local] public int FlyCount;
	[Local] public int LookCount;
	[Local] public int GridCount;
	[Local] public int CharCount;
	[Local] public int GridW;
	[Local] public int GridH;
	[Local] public Vector3 Eye;
	[Local] public Vector3 Fwd;
	[Local] public Vector3 Rgt;
	[Local] public Vector3 Upw;
	[Local] public float Lens;
	[Local, Size( Shots )] public Vector4[] Shot;        // an event: x, z, the Clock, its kind
	[Local, Size( Shots )] public Vector4[] ShotIs;      // its first particle, how many, its serial, the item it was about
	[Local, Size( Balls )] public Vector4[] Ball;        // a live bomb: x, z, seconds left, seconds since it was laid
	[Local, Size( Balls )] public Vector4[] BallIs;      // its owner's seat, its range, velocity x, z
	[Local, Size( Office.Blasts )] public Vector4[] Bang;     // the Office's Blast, or the staged one
	[Local, Size( Office.Blasts )] public Vector4[] BangArms;
	[Local, Size( Office.Blasts )] public float[] BangSeen;
	[Local, Size( Glows )] public Vector4[] Glow;        // a blast's light: x, y, z, reach
	[Local, Size( Glows )] public Vector4[] GlowTint;    // rgb, 1: shadowed
	[Local, Size( Glows )] public float[] GlowAge;
	[Local, Size( Plans )] public Vector4[] Plan;        // a staged bomb: its cell's x, z, the Clock it goes off, its owner
	[Local, Size( Plans )] public Vector4[] PlanArms;
	[Buffer( Office.Cells )] public Vector4[] Tile;      // kind, Clock it changed, item, Clock the item showed
	[Buffer( Office.Cells )] public Vector4[] Heat;      // Danger, Warned, Fire, Clock the warning was first seen
	[Buffer( Office.Cells )] public Vector4[] Flame;     // Clock the flame took the cell, cells from the bomb, owner, sides with no flame beyond (+x 1, -x 2, +z 4, -z 8)
	[Buffer( Texels )] public float[] Scorch;
	[Buffer( Cap )] public uint[] Grid;                  // per pixel: the nearest particle (depth, index, coverage)
	[Buffer( N )] public Vector4[] Pos;                  // x, y, z, age
	[Buffer( N )] public Vector4[] Vel;                  // velocity; w = 0 flying, 1 at rest, 2 gone
	[Buffer( N )] public Vector4[] Lay;                  // at rest: the surface's normal; glitter: its colour
	[Buffer( N )] public Vector4[] Tone;                 // as lit this frame: rgb; w = 1 added, 0 laid over
	[Buffer( N )] public int[] Tag;                      // the event a particle came from * 8 + what it is

	protected override bool ShouldDraw() => Live;

	static float Band( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Pop( float x ) { float back = clamp( x, 0f, 1f ) - 1f; return 1f + 3.2f * back * back * back + 2.2f * back * back; }
	static float Hash( Vector2 p )
	{
		var q = fract( new Vector3( p.x, p.y, p.x ) * 0.1031f );
		q += dot( q, new Vector3( q.y, q.z, q.x ) + 33.33f );
		return fract( (q.x + q.y) * q.z );
	}
	static float Noise( Vector2 p )
	{
		var i = floor( p );
		var f = fract( p );
		f = f * f * (new Vector2( 3f, 3f ) - 2f * f);
		float a = Hash( i ), b = Hash( i + new Vector2( 1f, 0f ) ), c = Hash( i + new Vector2( 0f, 1f ) ), d = Hash( i + new Vector2( 1f, 1f ) );
		return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
	}
	static Vector3 Turned( Vector3 v, Vector3 axis, float angle ) => v * cos( angle ) + cross( axis, v ) * sin( angle ) + axis * (dot( axis, v ) * (1f - cos( angle )));
	static Vector3 Hue( int item ) => item == Office.MoreBombs ? Yellow : item == Office.MoreRange ? Pink : item == Office.Faster ? Teal : Cream;
	static Vector3 Blaze( float t )
	{
		var c = mix( new Vector3( 0.5f, 0.04f, 0f ), new Vector3( 1f, 0.33f, 0.03f ), smoothstep( 0f, 0.4f, t ) );
		c = mix( c, new Vector3( 1f, 0.72f, 0.2f ), smoothstep( 0.35f, 0.75f, t ) );
		return mix( c, new Vector3( 1f, 0.95f, 0.8f ), smoothstep( 0.7f, 1.1f, t ) );
	}
	/// <summary>How much of a burning cell's flame stands at a point of it (local: -1..1 across the cell): it thins toward the sides no flame lies beyond.</summary>
	static float Sides( Vector2 local, int open, Vector2 xz, float rough )
	{
		float wob = (Noise( xz * 1.7f ) - 0.5f) * rough, m = 1f;
		if ( (open & 1) != 0 ) m *= 1f - smoothstep( 0.62f, 0.98f, local.x + wob );
		if ( (open & 2) != 0 ) m *= 1f - smoothstep( 0.62f, 0.98f, wob - local.x );
		if ( (open & 4) != 0 ) m *= 1f - smoothstep( 0.62f, 0.98f, local.y + wob );
		if ( (open & 8) != 0 ) m *= 1f - smoothstep( 0.62f, 0.98f, wob - local.y );
		return m;
	}
	static bool Within( Vector2 xz ) => abs( xz.x ) < Office.Half && abs( xz.y ) < Office.Half;
	/// <summary>Where cell (x, z) comes in the order the ceiling comes down: Office.Spiral, turned round.</summary>
	static int Turn( int x, int z )
	{
		int e = Office.N - 1, ring = min( min( x, z ), min( e - x, e - z ) ), lo = ring, hi = e - ring, side = max( e - 2 * ring, 1 );
		int before = 4 * ring * (Office.N - ring);
		if ( z == lo && x < hi ) return before + x - lo;
		if ( x == hi && z < hi ) return before + side + z - lo;
		if ( z == hi && x > lo ) return before + 2 * side + hi - x;
		return before + 3 * side + hi - z;
	}
	bool Crossed( float t ) => Was < t && Now >= t;
	static Vector3 Seat( Party party, float owner ) { var tint = party.Tint[clamp( (int)owner, 0, Party.Max - 1 )]; return owner < -0.5f ? Cream : new Vector3( tint.x, tint.y, tint.z ); }

	void Emit( int kind, Vector2 at, int count, float about )
	{
		Serial++;
		Shot[ShotNext] = new Vector4( at.x, at.y, Now, kind );
		ShotIs[ShotNext] = new Vector4( Cursor, count, Serial, about );
		Cursor = (Cursor + count) % Pool; ShotNext = (ShotNext + 1) % Shots;
		Fresh++; Stirred = true; ShotAt = Now;
	}

	void Stamp( int cell, float at, float far, float owner, int open )
	{
		var f = Flame[cell];
		if ( f.x > 0f && at - f.x < FlameSeconds ) open &= (int)f.w;
		Flame[cell] = new Vector4( at, far, owner, open );
	}

	void Ignite( int i )
	{
		var bang = Bang[i]; var arms = BangArms[i];
		int cell = Office.CellOf( new Vector2( bang.x, bang.y ) ), x = cell % Office.N, z = cell / Office.N;
		int east = (int)arms.x, west = (int)arms.y, north = (int)arms.z, south = (int)arms.w;
		Stamp( cell, bang.z, 0f, bang.w, (east > 0 ? 0 : 1) | (west > 0 ? 0 : 2) | (north > 0 ? 0 : 4) | (south > 0 ? 0 : 8) );
		for ( int s = 1; s < Loop.Rolled( Office.N ); s++ )
		{
			float at = bang.z + Creep * s;
			if ( s <= east && x + s < Office.N ) Stamp( Office.Index( x + s, z ), at, s, bang.w, 12 | (s == east ? 1 : 0) );
			if ( s <= west && x - s >= 0 ) Stamp( Office.Index( x - s, z ), at, s, bang.w, 12 | (s == west ? 2 : 0) );
			if ( s <= north && z + s < Office.N ) Stamp( Office.Index( x, z + s ), at, s, bang.w, 3 | (s == north ? 4 : 0) );
			if ( s <= south && z - s >= 0 ) Stamp( Office.Index( x, z - s ), at, s, bang.w, 3 | (s == south ? 8 : 0) );
		}
		Hot = max( Hot, bang.z + SmokeSeconds + Creep * Office.N );
		CharUntil = max( CharUntil, Now + 0.6f );
		Stirred = true;
	}

	float Arm( int x, int z, int dx, int dz )
	{
		var office = Scene.First<Office>();
		int reach = 0;
		for ( int s = 1; s <= Loop.Rolled( Office.N ); s++ )
		{
			int cx = x + dx * s, cz = z + dz * s;
			if ( s > TestRange || !Office.Inside( cx, cz ) ) break;
			int kind = (int)office.Grid[Office.Index( cx, cz )].x;
			if ( kind == Office.Hard || kind == Office.Fallen ) break;
			reach = s;
			if ( kind == Office.Soft ) break;
		}
		return reach;
	}

	void Staging( Party party )
	{
		PlanCount = 0;
		if ( TestBomb < 0 || TestBomb >= Office.Cells ) return;
		for ( int j = 0; j < Plans; j++ )
		{
			if ( j > TestChain ) break;
			int x = min( TestBomb % Office.N + 2 * j, Office.N - 1 ), z = TestBomb / Office.N;
			Plan[j] = new Vector4( x, z, TestBlast > 0f ? TestBlast + 0.12f * j : 1e9f, j % max( party.Players, 1 ) );
			PlanArms[j] = new Vector4( Arm( x, z, 1, 0 ), Arm( x, z, -1, 0 ), Arm( x, z, 0, 1 ), Arm( x, z, 0, -1 ) );
			PlanCount++;
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var office = Scene.First<Office>();
		bool coming = party.IsValid() && party.Floor == Party.Office - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool on = Active && party.IsValid() && party.Started && office.IsValid() && office.Set && (party.Floor == Party.Office || coming);
		if ( !on ) { Live = false; FlyCount = 0; LookCount = 0; GridCount = 0; CharCount = 0; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool entered = !Live || office.Round != Round;
		if ( entered )
		{
			Live = true; Round = office.Round; Was = Now - dt; First = Serial + 1; Cursor = 0; ShotNext = 0; ShotAt = -100f;
			Hot = 0f; CharUntil = 0f; Closing = 0f; Haze = 0f; EndAt = 0f; Stirred = false;
			for ( int e = 0; e < Shots; e++ ) { Shot[e] = Vector4.Zero; ShotIs[e] = Vector4.Zero; }
			Staging( party );
		}
		Clearing = entered;
		Dt = dt; Ground = Party.Level( Party.Office ); Fresh = 0;
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff); LampsOn = !(fx.IsValid() && fx.LampsOff);
		Haze = max( Haze - dt * 0.05f, 0f );

		bool warning = office.Closed > 0;
		for ( int cell = 0; cell < Loop.Rolled( Office.Cells ); cell++ )
		{
			int x = cell % Office.N, z = cell / Office.N;
			var g = office.Grid[cell];
			int kind = (int)g.x, item = (int)g.z;
			float fire = office.Fire[cell], warned = office.Warned[cell], danger = office.Danger[cell];
			for ( int j = 0; j < Loop.Rolled( Plans ); j++ )
			{
				if ( j >= PlanCount ) break;
				var plan = Plan[j]; var arms = PlanArms[j];
				int dx = x - (int)plan.x, dz = z - (int)plan.y;
				bool reached = (dz == 0 && dx <= (int)arms.x && -dx <= (int)arms.y) || (dx == 0 && dz <= (int)arms.z && -dz <= (int)arms.w);
				if ( !reached ) continue;
				if ( Now < plan.z ) { if ( Now > plan.z - Office.Fuse ) danger = danger > Now ? min( danger, plan.z ) : plan.z; }
				else
				{
					if ( kind == Office.Soft ) kind = Office.Empty;
					if ( Now < plan.z + Office.Burns ) fire = plan.z + Office.Burns;
				}
			}
			if ( TestItems && z == Office.N / 2 && (x & 1) == 1 && x >= 3 && x <= 9 )
			{
				kind = Office.Empty;
				item = Now < 0.3f || (TestTaken > 0f && Now >= TestTaken) ? Office.NoItem : (x - 1) / 2;
			}
			if ( TestClosing > 0f )
			{
				float lands = TestClosing + 1.4f + 0.42f * Turn( x, z );
				if ( Now >= lands ) { kind = Office.Fallen; item = Office.NoItem; }
				else if ( Now >= lands - 1.4f ) warned = lands;
			}

			var tile = Tile[cell]; var heat = Heat[cell];
			int had = (int)tile.x, held = (int)tile.z;
			if ( entered ) { tile = new Vector4( kind, 0f, item, -10f ); heat = Vector4.Zero; Flame[cell] = Vector4.Zero; had = kind; held = item; }
			var mid = Office.Centre( cell );
			if ( kind != had || item != held )
			{
				if ( Fresh >= Births - 1 ) continue;
				if ( had == Office.Soft && kind == Office.Empty ) Emit( DeskBurst, mid, party.Phase == Party.Play ? PaperPerDesk : PaperPerDesk / 2, 0f );
				if ( kind == Office.Fallen && had != Office.Fallen ) { Emit( SlabLand, mid, 40, 0f ); Haze = min( Haze + 0.1f, 1f ); }
				else if ( held != Office.NoItem && item == Office.NoItem ) Emit( fire > Now ? Burnt : Taken, mid, fire > Now ? 12 : 24, held );
			}
			tile = new Vector4( kind, kind != had ? Now : tile.y, item, item != held || (kind != had && item != Office.NoItem) ? Now : tile.w );
			Tile[cell] = tile;
			Heat[cell] = new Vector4( danger, warned, fire, warned > 0f ? (heat.w > 0f ? heat.w : Now) : 0f );
			if ( warned > Now || kind == Office.Fallen ) warning = true;
		}
		if ( TestClosing > 0f && Now < TestClosing ) warning = false;
		Closing = warning ? (Closing > 0f ? Closing : Now) : 0f;

		int centre = TestBomb >= 0 && TestBomb < Office.Cells ? TestBomb : Office.Index( Office.N / 2, Office.N / 2 );
		if ( TestPaper > 0f && Crossed( TestPaper ) ) Emit( DeskBurst, Office.Centre( centre ), 150, 0f );
		bool ending = party.Floor == Party.Office && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( ending && EndAt <= 0f ) { EndAt = Now - (party.Phase == Party.Break ? party.Since : Party.BreakSeconds + party.Since); Emit( Storm, Vector2.Zero, 1400, 0f ); }
		if ( !ending ) EndAt = 0f;

		BallCount = 0;
		for ( int i = 0; i < Loop.Rolled( Office.Blasts ); i++ )
		{
			Bang[i] = office.Blast[i]; BangArms[i] = office.BlastArms[i];
			int j = i - StageFrom;
			if ( j >= 0 && j < PlanCount )
			{
				var plan = Plan[j];
				var mid = Office.Centre( (int)plan.x, (int)plan.y );
				Bang[i] = Now >= plan.z ? new Vector4( mid.x, mid.y, plan.z, plan.w ) : Vector4.Zero; BangArms[i] = PlanArms[j];
				float laid = max( plan.z - Office.Fuse, 0f );
				if ( Now < plan.z && Now >= laid && BallCount < Balls )
				{
					Ball[BallCount] = new Vector4( min( mid.x + TestSlide * (Now - laid), Office.Half - 0.6f ), mid.y, plan.z - Now, Now - laid );
					BallIs[BallCount] = new Vector4( plan.w, TestRange, TestSlide, 0f );
					BallCount++;
				}
			}
			var bomb = office.Bomb[i];
			if ( bomb.z > Now - 0.02f && BallCount < Balls )
			{
				float due = office.Due[i];
				Ball[BallCount] = new Vector4( bomb.x, bomb.y, (due > 0f ? min( due, bomb.z ) : bomb.z) - Now, Now - bomb.w );
				BallIs[BallCount] = office.BombIs[i];
				BallCount++;
			}
			if ( Bang[i].z > 0f && Bang[i].z != BangSeen[i] )
			{
				BangSeen[i] = Bang[i].z;
				if ( !entered && Now - Bang[i].z < 1f ) Ignite( i );
			}
			if ( Bang[i].z <= 0f ) BangSeen[i] = 0f;
		}

		GlowCount = 0;
		for ( int pass = 0; pass < 2; pass++ )
			for ( int i = 0; i < Loop.Rolled( Office.Blasts ); i++ )
			{
				float age = Now - Bang[i].z;
				bool young = age < 0.25f;
				if ( Bang[i].z <= 0f || age < 0f || age > 0.9f || GlowCount >= Glows || young != (pass == 0) ) continue;
				float bright = BlastLight * 9f * smoothstep( 0f, 0.04f, age ) * exp( -5f * age ) * (1f - age / 0.9f);
				Glow[GlowCount] = new Vector4( Bang[i].x, Ground + 1.4f, Bang[i].y, 15f );
				GlowTint[GlowCount] = new Vector4( new Vector3( 1f, 0.5f, 0.16f ) * bright, GlowCount < 2 ? 1f : 0f );
				GlowAge[GlowCount] = age;
				GlowCount++;
			}

		if ( BallCount > 0 || Closing > 0f ) Stirred = true;
		FlyCount = Sparkle && Stirred ? N : 0;
		LookCount = FlyCount > 0 ? 64 : 0;
		if ( FlyCount == 0 ) GridCount = 0;
		CharCount = Clearing || CharUntil > Now ? Texels : 0;
		Was = Now;
	}

	[Kernel( Stage = KernelStage.Frame, Threads = Texels, Local = 64, Count = nameof( CharCount ) )]
	void Char( uint id )
	{
		if ( Clearing ) { Scorch[id] = 0f; return; }
		int tx = (int)id % Side, tz = (int)id / Side;
		int cell = Office.Index( tx / Fine, tz / Fine );
		var f = Flame[cell];
		float age = Now - f.x;
		if ( f.x <= 0f || age < 0f || age > 0.5f ) return;
		var xz = new Vector2( tx + 0.5f, tz + 0.5f ) * (Office.Cell / Fine) - new Vector2( Office.Half, Office.Half );
		var local = (xz - Office.Centre( cell )) / (Office.Cell * 0.5f);
		float burn = Sides( local, (int)f.w, xz, 0.5f ) * (0.5f + 0.5f * Noise( xz * 2.3f ));
		Scorch[id] = max( Scorch[id], burn );
	}

	[Kernel( Stage = KernelStage.AfterOpaque, Threads = 64, Local = 64, Count = nameof( LookCount ) )]
	void Look( uint id )
	{
		if ( id != 0u ) return;
		var rot = Camera.Main.WorldRotation;
		Eye = Isl.FromSbox( Camera.Main.WorldPosition );
		Fwd = Isl.DirFromSbox( rot.Forward ).Normal; Rgt = Isl.DirFromSbox( rot.Right ).Normal; Upw = Isl.DirFromSbox( rot.Up ).Normal;
		Lens = MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		var size = Scene.Resolution;
		int scale = size.x * size.y > Cap ? 2 : 1;
		GridW = (int)size.x / scale; GridH = (int)size.y / scale;
		GridCount = FlyCount > 0 ? min( GridW * GridH, Cap ) : 0;
	}

	[Kernel( Stage = KernelStage.AfterOpaque, Threads = Cap, Local = 256, Count = nameof( GridCount ) )]
	void Wipe( uint id )
	{
		Grid[id] = Nothing;
	}

	static void Tumble( uint h, float age, out Vector3 along, out Vector3 normal )
	{
		float turn = Random.Float( h + 20u ) * Tau, tilt = (Random.Float( h + 21u ) - 0.5f) * 1.3f;
		along = new Vector3( cos( turn ) * cos( tilt ), sin( tilt ), sin( turn ) * cos( tilt ) );
		var side = normalize( cross( along, Up ) );
		var other = cross( along, side );
		float spin = Random.Float( h + 22u ) * Tau + age * (4f + 8f * Random.Float( h + 23u )) * (Random.Float( h + 24u ) < 0.5f ? -1f : 1f);
		normal = side * cos( spin ) + other * sin( spin );
	}

	Vector3 Wind( Vector3 p ) => new Vector3( sin( p.z * 0.6f + Now * 0.9f + p.y ), 0.2f * sin( p.x * 0.7f - Now * 0.6f ), cos( p.x * 0.5f - Now * 0.7f + p.y * 0.8f ) ) * 0.4f;

	void Launch( int i, int kind, Vector4 shot, int nth, int count, uint h, out Vector3 at, out Vector3 go, out int sort )
	{
		float turn = Tau * Random.Float( h + 1u ), fast = Random.Float( h + 2u ), high = Random.Float( h + 3u );
		var away = new Vector3( sin( turn ), 0f, cos( turn ) );
		var mid = new Vector3( shot.x, Ground, shot.y );
		if ( kind == DeskBurst )
		{
			sort = nth * 5 < count * 4 ? Paper : Random.Float( h + 4u ) < 0.6f ? Wood : Panel;
			at = mid + away * (0.75f * sqrt( fast )) + Up * (0.35f + 0.75f * Random.Float( h + 5u ));
			go = sort == Paper ? away * (0.4f + 5.5f * fast * fast) + Up * (3.5f + 8.5f * pow( high, 0.7f )) : away * (2f + 7f * fast) + Up * (2.5f + 6f * high);
		}
		else if ( kind == SlabLand )
		{
			sort = Rubble;
			at = mid + away * (0.5f + 0.5f * fast) + Up * (0.15f + 0.3f * high);
			go = away * (2f + 5.5f * fast) + Up * (1.2f + 4.5f * high);
		}
		else if ( kind == Storm )
		{
			sort = Paper;
			at = new Vector3( (Random.Float( h + 6u ) * 2f - 1f) * (Office.Half - 0.5f), Ground + 0.1f + 1.1f * Random.Float( h + 5u ), (Random.Float( h + 7u ) * 2f - 1f) * (Office.Half - 0.5f) );
			go = Up * (4f + 11f * high) + away * (4f * fast);
		}
		else
		{
			sort = Glitter;
			at = mid + Up * 1f;
			go = (Random.Direction( h + 8u ) + Up * 0.5f) * (1.5f + 4.5f * fast);
		}
	}

	/// <summary>One particle a thread: born when its event fires, then moved for this frame; paper settles on whatever is under it and stays.</summary>
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = N, Local = 64, Count = nameof( FlyCount ) )]
	void Fly( uint id )
	{
		int i = (int)id;
		if ( i >= Pool ) return;
		for ( int e = 0; e < Loop.Rolled( Births ); e++ )
		{
			if ( e >= Fresh ) break;
			int slot = (ShotNext + Shots * 2 - 1 - e) % Shots;
			var about = ShotIs[slot];
			int nth = (i - (int)about.x + Pool) % Pool, count = (int)about.y, serial = (int)about.z;
			if ( nth >= count || Tag[i] / 8 == serial ) continue;
			var shot = Shot[slot];
			Vector3 at, go;
			int sort;
			Launch( i, (int)shot.w, shot, nth, count, Random.Hash( id * 3u + 1u, (uint)serial ), out at, out go, out sort );
			Tag[i] = serial * 8 + sort;
			Pos[i] = new Vector4( at, 0f );
			Vel[i] = new Vector4( go, 0f );
			Lay[i] = new Vector4( Hue( (int)about.w ), 0f );
			return;
		}
		int tag = Tag[i];
		if ( tag / 8 < First ) return;
		var vel = Vel[i];
		if ( vel.w > 1.5f ) return;
		int what = tag % 8;
		uint h = Random.Hash( id * 3u + 1u, (uint)(tag / 8) );
		var pos = Pos[i];
		var p = new Vector3( pos.x, pos.y, pos.z ); var v = new Vector3( vel.x, vel.y, vel.z );
		var xz = new Vector2( p.x, p.z );
		float age = pos.w + Dt;
		bool open = EndAt > 0f && Now - EndAt > Party.Loosens( xz );
		int cell = Office.CellOf( xz );

		if ( vel.w > 0.5f )
		{
			var flame = Flame[cell]; var tile = Tile[cell];
			bool lit = flame.x > 0f && Was < flame.x + 0.05f && Now >= flame.x + 0.05f;
			bool moved = tile.y > Was && (int)tile.x != Office.Fallen;
			if ( (int)tile.x == Office.Fallen && Within( xz ) ) { Vel[i] = new Vector4( 0f, 0f, 0f, 2f ); return; }
			if ( lit && Random.Float( h + 40u ) < (what == Paper ? 0.4f : 0f) ) { Vel[i] = new Vector4( 0f, 0f, 0f, 2f ); return; }
			if ( lit || moved || open )
			{
				uint again = Random.Hash( h, (uint)(Now * 60f) );
				var kick = lit ? Random.InSphere( again ) * 3f + Up * (3f + 5f * Random.Float( again + 1u )) : open ? Random.InSphere( again ) * 1.5f + Up * (1f + 3f * Random.Float( again + 1u )) : Random.InSphere( again ) * 0.8f + Up * 1.5f;
				Vel[i] = new Vector4( kick, 0f );
				Pos[i] = new Vector4( p + Up * 0.05f, max( age, 1f ) );
			}
			return;
		}

		if ( what == Glitter )
		{
			v += (new Vector3( 0f, -7f, 0f ) - v * 1.6f) * Dt;
			p += v * Dt;
			Pos[i] = new Vector4( p, age );
			Vel[i] = new Vector4( v, age > 0.45f + 0.4f * Random.Float( h + 30u ) || p.y < Ground ? 2f : 0f );
			return;
		}

		var air = v - Wind( p ) - (open ? new Vector3( 0f, -7f, 0f ) : Vector3.Zero);
		Vector3 along, normal;
		Tumble( h, age, out along, out normal );
		bool sheet = what == Paper;
		float spread = sheet ? smoothstep( 0.1f, 0.7f, age ) : 1f;
		float slip = sheet ? 1.6f * spread + 0.25f : 0.5f, drag = sheet ? 7f * spread : 1.5f;
		v += (new Vector3( 0f, -9.8f, 0f ) - air * slip - normal * (dot( air, normal ) * drag)) * Dt;
		for ( int k = 0; k < Loop.Rolled( Glows ); k++ )
		{
			if ( k >= GlowCount ) break;
			if ( GlowAge[k] > 0.3f ) continue;
			var from = p - new Vector3( Glow[k].x, Ground, Glow[k].z );
			float far = length( from ) + 1e-3f;
			v += (from / far + Up * 0.5f) * ((sheet ? 60f : 25f) * exp( -far * 0.3f ) * (1f - GlowAge[k] / 0.3f) * Dt);
		}

		float speed = length( v ), reach = Office.Half - 0.15f;
		bool landed = false;
		var surface = Up;
		if ( v.y < 0f && age > 0.3f && speed > 1e-3f && !open && Scene.RayTracing )
		{
			var hit = Scene.Trace( Isl.ToSbox( p ), Isl.DirToSbox( v / speed ), (speed * Dt + 0.03f) / Isl.Inch );
			if ( hit.Hit )
			{
				var face = Isl.DirFromSbox( hit.Normal ).Normal;
				var where = Isl.FromSbox( hit.Position );
				if ( face.y > 0.55f ) { p = where + face * 0.015f; surface = face; landed = true; }
				else { p = where + face * 0.03f; v -= face * (min( dot( v, face ), 0f ) * 1.3f); }
			}
			else p += v * Dt;
		}
		else p += v * Dt;
		if ( !open )
		{
			if ( abs( p.x ) > reach ) { p.x = clamp( p.x, -reach, reach ); v.x *= -0.3f; }
			if ( abs( p.z ) > reach ) { p.z = clamp( p.z, -reach, reach ); v.z *= -0.3f; }
			if ( p.y < Ground + 0.012f ) { p = new Vector3( p.x, Ground + 0.012f, p.z ); surface = Up; landed = true; }
		}
		Pos[i] = new Vector4( p, age );
		if ( p.y < Ground - 20f ) Vel[i] = new Vector4( 0f, 0f, 0f, 2f );
		else if ( landed ) { Vel[i] = new Vector4( 0f, 0f, 0f, 1f ); Lay[i] = new Vector4( surface, Now ); }
		else Vel[i] = new Vector4( v, 0f );
	}

	/// <summary>The lamp grid's light and the blasts' at a point: what a surface facing n takes of it, and its glint toward the eye.</summary>
	void Lamps( Vector3 p, Vector3 n, Vector3 view, float both, float gloss, out Vector3 light, out Vector3 glint )
	{
		light = Vector3.Zero; glint = Vector3.Zero;
		var lights = Scene.First<SyntyLights>();
		if ( LampsOn && lights.IsValid() && lights.GridReady )
		{
			var c = floor( (new Vector2( p.x, p.z ) - lights.GridOrigin) / SyntyLights.Cell );
			if ( c.x >= 0f && c.y >= 0f && c.x < SyntyLights.Cells && c.y < SyntyLights.Cells )
			{
				int cell = (int)c.y * SyntyLights.Cells + (int)c.x;
				int count = min( lights.CellCount[cell], SyntyLights.Slots ), first = cell * SyntyLights.Slots;
				for ( int k = 0; k < Loop.Rolled( SyntyLights.Slots ); k++ )
				{
					if ( k >= count ) break;
					var lamp = lights.CellLamp[first + k];
					var delta = new Vector3( lamp.x, lamp.y, lamp.z ) - p;
					float d2 = dot( delta, delta ), radius = max( lamp.w, 0.1f );
					if ( d2 >= radius * radius ) continue;
					var l = delta / sqrt( max( d2, 1e-6f ) );
					var cone = lights.CellCone[first + k];
					float spot = cone.w > 0f ? smoothstep( cone.w, mix( cone.w, 1f, 0.3f ), dot( l * -1f, new Vector3( cone.x, cone.y, cone.z ) ) ) : 1f;
					float window = 1f - d2 / (radius * radius);
					var tint = lights.CellTint[first + k];
					var radiance = new Vector3( tint.x, tint.y, tint.z ) * (tint.w * window * window * spot);
					float facing = dot( n, l );
					light += radiance * mix( max( facing, 0f ), 0.2f + 0.8f * abs( facing ), both );
					glint += radiance * pow( max( dot( n, (l + view).Normal ), 0f ), gloss );
				}
			}
		}
		if ( !Glowing ) return;
		for ( int k = 0; k < Loop.Rolled( Glows ); k++ )
		{
			if ( k >= GlowCount ) break;
			var delta = new Vector3( Glow[k].x, Glow[k].y, Glow[k].z ) - p;
			float d2 = dot( delta, delta ), reach = Glow[k].w;
			if ( d2 >= reach * reach ) continue;
			var l = delta / sqrt( max( d2, 1e-4f ) );
			float window = 1f - d2 / (reach * reach), facing = dot( n, l );
			var radiance = new Vector3( GlowTint[k].x, GlowTint[k].y, GlowTint[k].z ) * (window * window);
			light += radiance * mix( max( facing, 0f ), 0.25f + 0.75f * abs( facing ), both );
			glint += radiance * pow( max( dot( n, (l + view).Normal ), 0f ), gloss );
		}
	}

	Vector3 Shade( Vector3 p, Vector3 n, Vector3 ink )
	{
		Vector3 light, glint;
		Lamps( p, n, (Eye - p).Normal, 1f, 32f, out light, out glint );
		light += new Vector3( 0.2f, 0.2f, 0.22f ) * (0.6f + 0.4f * abs( n.y ));
		if ( Glowing && Closing > 0f ) light += Strobe( p, n ) * 0.6f;
		light /= 1f + 0.4f * max( light.x, max( light.y, light.z ) );
		return ink * (light * 1.25f);
	}

	Vector3 Trail( Vector3 from, Vector3 way, float fast, float drag, float fall, float t )
	{
		float gone = (1f - exp( -drag * t )) / drag;
		return from + way * (fast * gone) - Up * (fall / drag * (t - gone));
	}

	Vector3 HeadAt( int head ) => new Vector3( (head % 4 - 1.5f) * 6.5f, Ground + Ceiling - 0.12f, (head / 4 - 1.5f) * 6.5f );

	void Pose( int n, out Vector3 centre, out Vector3 radii, out float urgency, out float beat )
	{
		var ball = Ball[n];
		float left = max( ball.z, 0f ), burnt = max( Office.Fuse - left, 0f );
		urgency = 1f - clamp( left / Office.Fuse, 0f, 1f );
		beat = 0.5f - 0.5f * cos( burnt * burnt * 4.5f + burnt * 5f );
		float r = BombSize * Pop( ball.w / 0.2f ), squash = (0.04f + 0.13f * urgency) * (beat * 2f - 1f);
		radii = new Vector3( r * (1f + 0.5f * squash), r * (1f - squash), r * (1f + 0.5f * squash) );
		centre = new Vector3( ball.x, Ground + radii.y, ball.y );
	}

	Vector3 FuseTip( int n, Vector3 centre, Vector3 radii )
	{
		float burnt = clamp( 1f - Ball[n].z / Office.Fuse, 0f, 1f ), tall = radii.y / BombSize;
		return centre + new Vector3( 0.1f * sin( Now * 3.1f + n ) + 0.08f, radii.y + (0.42f - 0.24f * burnt) * tall, 0.07f * cos( Now * 2.7f + n ) );
	}

	/// <summary>The particles nothing is kept of: the sprinklers' drops, a blast's embers, a fuse's sparks, each where the clock puts it.</summary>
	bool Loose( int i, out Vector3 at, out Vector3 half, out Vector3 side, out Vector3 tone )
	{
		at = Vector3.Zero; half = Vector3.Zero; side = Vector3.Zero; tone = Vector3.Zero;
		Vector3 tail;
		float wide;
		if ( i < EmberFrom )
		{
			if ( Closing <= 0f ) return false;
			int j = i - DropFrom, head = j % Heads;
			uint h = Random.Hash( (uint)(j * 7 + 3), 51u );
			float every = 0.95f, beat = (Now - Closing) / every + Random.Float( h ), t = fract( beat ) * every;
			if ( beat < 1f + 2f * Random.Float( h + 1u ) ) return false;
			uint drop = Random.Hash( h, (uint)floor( beat ) );
			float turn = Tau * Random.Float( drop ), out2 = 0.6f + 4.4f * Random.Float( drop + 1u );
			var go = new Vector3( sin( turn ) * out2, -0.6f - 1.5f * Random.Float( drop + 2u ), cos( turn ) * out2 );
			var from = HeadAt( head );
			at = from + go * t + new Vector3( 0f, -4.9f * t * t, 0f );
			if ( at.y < Ground + 0.02f || !Within( new Vector2( at.x, at.z ) ) ) return false;
			tail = at - (go + new Vector3( 0f, -9.8f * t, 0f )) * 0.06f;
			tone = new Vector3( 0.55f, 0.68f, 0.8f ) * 1.1f;
			wide = 0.03f;
		}
		else if ( i < FuseFrom )
		{
			int b = (i - EmberFrom) / PerBlast;
			var bang = Bang[b]; var arms = BangArms[b];
			float age = Now - bang.z;
			uint h = Random.Hash( (uint)(i * 5 + 2), (uint)(bang.z * 97f) );
			float life = 0.7f + 1.3f * Random.Float( h );
			if ( bang.z <= 0f || age < 0f || age > life ) return false;
			float pick = Random.Float( h + 1u ) * (arms.x + arms.y + arms.z + arms.w + 1f), run = 0f;
			var way = Vector2.Zero;
			if ( pick < arms.x ) { way = new Vector2( 1f, 0f ); run = pick + 0.5f; }
			else if ( pick < arms.x + arms.y ) { way = new Vector2( -1f, 0f ); run = pick - arms.x + 0.5f; }
			else if ( pick < arms.x + arms.y + arms.z ) { way = new Vector2( 0f, 1f ); run = pick - arms.x - arms.y + 0.5f; }
			else if ( pick < arms.x + arms.y + arms.z + arms.w ) { way = new Vector2( 0f, -1f ); run = pick - arms.x - arms.y - arms.z + 0.5f; }
			var from = new Vector3( bang.x + way.x * run * Office.Cell + (Random.Float( h + 2u ) - 0.5f) * 1.6f, Ground + 0.2f + 1.6f * Random.Float( h + 3u ), bang.y + way.y * run * Office.Cell + (Random.Float( h + 4u ) - 0.5f) * 1.6f );
			var fling = (Random.Direction( h + 5u ) + Up * 1.2f).Normal;
			float fast = 3f + 7f * Random.Float( h + 6u ), fall = 3.5f * Random.Float( h + 7u ) - 1.2f;
			at = Trail( from, fling, fast, 2.2f, fall, age ); tail = Trail( from, fling, fast, 2.2f, fall, max( age - 0.05f, 0f ) );
			float fade = 1f - age / life, blink = Random.Float( Random.Hash( (uint)i, (uint)(Now * 24f) ) );
			tone = mix( new Vector3( 1f, 0.18f, 0.02f ), new Vector3( 1f, 0.7f, 0.25f ), fade ) * (7f * fade * (0.5f + blink));
			wide = 0.045f;
		}
		else
		{
			int n = (i - FuseFrom) / PerBomb;
			if ( n >= BallCount ) return false;
			Vector3 centre, radii;
			float urgency, pulse;
			Pose( n, out centre, out radii, out urgency, out pulse );
			uint h = Random.Hash( (uint)(i * 3 + 1), 77u );
			float every = 0.32f, beat = Now / every + Random.Float( h ), t = fract( beat ) * every;
			uint spark = Random.Hash( h, (uint)floor( beat ) );
			var go = (Random.Direction( spark ) + Up * 0.9f) * (1.2f + 2.4f * Random.Float( spark + 1u ));
			at = FuseTip( n, centre, radii ) + go * t + new Vector3( 0f, -4.9f * t * t, 0f );
			tail = at - (go + new Vector3( 0f, -9.8f * t, 0f )) * 0.03f;
			tone = new Vector3( 1f, 0.75f, 0.3f ) * (9f * (1f - t / every));
			wide = 0.035f;
		}
		var run2 = at - tail;
		at = (at + tail) * 0.5f; half = run2 * 0.5f;
		if ( length( half ) < wide * 0.5f ) half = Up * (wide * 0.5f);
		side = normalize( cross( half, at - Eye ) ) * (wide * 0.5f);
		return true;
	}

	bool Unseen( Vector3 at )
	{
		var d = at - Eye;
		float z = dot( d, Fwd );
		return z < 0.6f || abs( dot( d, Upw ) ) > z * Lens * 1.15f + 0.5f || abs( dot( d, Rgt ) ) * GridH > (z * Lens * 1.15f + 0.5f) * GridW;
	}

	void Raster( uint id, Vector3 at, Vector3 half, Vector3 side, Vector4 tone )
	{
		var d = at - Eye;
		float z = dot( d, Fwd );
		if ( z < 0.6f || GridCount <= 0 ) return;
		float x = dot( d, Rgt ) / z, y = dot( d, Upw ) / z, focal = 0.5f * GridH / Lens;
		var c = new Vector2( GridW * 0.5f + x * focal, GridH * 0.5f + y * focal );
		var e1 = new Vector2( dot( half, Rgt ) - x * dot( half, Fwd ), dot( half, Upw ) - y * dot( half, Fwd ) ) * (focal / z);
		var e2 = new Vector2( dot( side, Rgt ) - x * dot( side, Fwd ), dot( side, Upw ) - y * dot( side, Fwd ) ) * (focal / z);
		float l1 = length( e1 ), thin = 1f;
		if ( l1 < 0.45f ) { e1 = new Vector2( 0.45f, 0f ); l1 = 0.45f; }
		float det = e1.x * e2.y - e1.y * e2.x;
		if ( abs( det ) < 0.45f * l1 )
		{
			thin = max( abs( det ) / (0.45f * l1), tone.w > 0.5f ? 0.6f : 0.3f );
			e2 = new Vector2( -e1.y, e1.x ) * (0.45f / l1);
			det = e1.x * e2.y - e1.y * e2.x;
		}
		else if ( tone.w > 0.5f && abs( det ) > 1.5f * l1 )
		{
			e2 *= 1.5f * l1 / abs( det );
			det = e1.x * e2.y - e1.y * e2.x;
		}
		float l2 = length( e2 );
		var reach = new Vector2( abs( e1.x ) + abs( e2.x ) + 0.5f, abs( e1.y ) + abs( e2.y ) + 0.5f );
		if ( c.x + reach.x < 0f || c.y + reach.y < 0f || c.x - reach.x >= GridW || c.y - reach.y >= GridH ) return;
		if ( c.x > 0f && c.y > 0f && c.x < GridW && c.y < GridH )
		{
			float seen = Scene.Color.Depth( new Vector2( c.x / GridW, c.y / GridH ) );
			if ( seen < 1e29f && seen * Isl.Inch < length( d ) - max( length( half ) + length( side ), 0.3f ) ) return;
		}
		Tone[id] = tone;
		uint packed = ((uint)(clamp( log2( 1f + z ) / log2( 501f ), 0f, 1f ) * 32766f) << 17) | (id << 3);
		int x0 = max( (int)floor( c.x - reach.x ), 0 ), y0 = max( (int)floor( c.y - reach.y ), 0 );
		int x1 = min( min( (int)floor( c.x + reach.x ), GridW - 1 ), x0 + Span - 1 ), y1 = min( min( (int)floor( c.y + reach.y ), GridH - 1 ), y0 + Span - 1 );
		float inv = 1f / det, alongEdge = abs( det ) / l2, acrossEdge = abs( det ) / l1;
		for ( int row = y0; row <= y1; row++ )
			for ( int column = x0; column <= x1; column++ )
			{
				var q = new Vector2( column + 0.5f, row + 0.5f ) - c;
				float u = (q.x * e2.y - q.y * e2.x) * inv, w = (e1.x * q.y - e1.y * q.x) * inv;
				float cover = clamp( (1f - abs( u )) * alongEdge + 0.5f, 0f, 1f ) * clamp( (1f - abs( w )) * acrossEdge + 0.5f, 0f, 1f ) * thin;
				if ( cover < 0.1f ) continue;
				Atomic.Min( ref Grid[row * GridW + column], packed | (uint)clamp( cover * 7f + 0.5f, 1f, 7f ) );
			}
	}

	/// <summary>One particle a thread: its quad as the camera sees it, lit once, written into the grid wherever it is the nearest.</summary>
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = N, Local = 64, Count = nameof( FlyCount ) )]
	void Splat( uint id )
	{
		int i = (int)id;
		Vector3 at, half, side, tone;
		if ( i >= Pool )
		{
			if ( Loose( i, out at, out half, out side, out tone ) && !Unseen( at ) ) Raster( id, at, half, side, new Vector4( tone, 1f ) );
			return;
		}
		int tag = Tag[i];
		if ( tag / 8 < First ) return;
		var vel = Vel[i];
		if ( vel.w > 1.5f ) return;
		var pos = Pos[i];
		var p = new Vector3( pos.x, pos.y, pos.z );
		if ( Unseen( p ) ) return;
		int what = tag % 8;
		uint h = Random.Hash( id * 3u + 1u, (uint)(tag / 8) );
		float age = pos.w;
		if ( what == Glitter )
		{
			var v = new Vector3( vel.x, vel.y, vel.z );
			half = v * 0.025f;
			if ( length( half ) < 0.025f ) half = Up * 0.025f;
			side = normalize( cross( half, p - Eye ) ) * 0.02f;
			float blink = Random.Float( Random.Hash( id, (uint)(Now * 30f) ) );
			Raster( id, p, half, side, new Vector4( new Vector3( Lay[i].x, Lay[i].y, Lay[i].z ) * (6f * clamp( 1f - age / 0.85f, 0f, 1f ) * (0.4f + 1.2f * blink)), 1f ) );
			return;
		}
		Vector3 along, normal;
		Tumble( h, age, out along, out normal );
		if ( vel.w > 0.5f )
		{
			normal = new Vector3( Lay[i].x, Lay[i].y, Lay[i].z );
			var flat = cross( normal, along );
			along = normalize( length( flat ) > 0.05f ? flat : cross( normal, new Vector3( 1f, 0f, 0.3f ) ) );
		}
		Vector3 colour;
		float longer, wider, roll = Random.Float( h + 31u ), size = Random.Float( h + 33u );
		if ( what == Paper )
		{
			colour = roll < 0.84f ? new Vector3( 0.86f, 0.85f, 0.8f ) * (0.82f + 0.18f * Random.Float( h + 32u )) : roll < 0.92f ? Yellow : roll < 0.96f ? Pink : Teal;
			longer = 0.148f * PaperSize; wider = 0.105f * PaperSize;
			if ( roll >= 0.84f ) { longer *= 0.5f; wider = longer; }
			float soot = ScorchAt( new Vector2( p.x, p.z ) );
			if ( vel.w > 0.5f && p.y < Ground + 0.05f ) colour *= 1f - 0.45f * soot * step( Lay[i].w, Hot - SmokeSeconds );
		}
		else if ( what == Wood )
		{
			colour = new Vector3( 0.42f, 0.27f, 0.13f ) * (0.6f + 0.7f * roll);
			longer = 0.1f + 0.16f * size; wider = 0.025f + 0.03f * Random.Float( h + 34u );
		}
		else if ( what == Panel )
		{
			colour = roll < 0.4f ? new Vector3( 0.02f, 0.02f, 0.025f ) : roll < 0.75f ? new Vector3( 0.32f, 0.36f, 0.42f ) : new Vector3( 0.7f, 0.7f, 0.68f );
			longer = 0.07f + 0.1f * size; wider = longer * (0.5f + 0.5f * Random.Float( h + 34u ));
		}
		else
		{
			colour = new Vector3( 0.4f, 0.39f, 0.37f ) * (0.6f + 0.6f * roll);
			longer = 0.07f + 0.12f * size; wider = longer * (0.6f + 0.4f * Random.Float( h + 34u ));
		}
		half = along * longer; side = cross( along, normal ) * wider;
		Raster( id, p, half, side, new Vector4( Shade( p, normal, colour ), 0f ) );
	}

	float ScorchAt( Vector2 xz )
	{
		var g = (xz + new Vector2( Office.Half, Office.Half )) / (Office.Cell / Fine) - new Vector2( 0.5f, 0.5f );
		var i = floor( g );
		var f = g - i;
		int x0 = clamp( (int)i.x, 0, Side - 1 ), x1 = min( x0 + 1, Side - 1 ), z0 = clamp( (int)i.y, 0, Side - 1 ), z1 = min( z0 + 1, Side - 1 );
		return mix( mix( Scorch[x0 + z0 * Side], Scorch[x1 + z0 * Side], f.x ), mix( Scorch[x0 + z1 * Side], Scorch[x1 + z1 * Side], f.x ), f.y );
	}

	bool Hidden( Vector3 p, Vector3 n, Vector3 to, float run ) => Scene.Occluded( Isl.ToSbox( p + n * 0.04f ), Isl.DirToSbox( to ), max( run - 0.9f, 0.05f ) / Isl.Inch );

	/// <summary>The fire alarm's two turning lamps, washing red over what faces them.</summary>
	Vector3 Strobe( Vector3 p, Vector3 n )
	{
		var col = Vector3.Zero;
		float on = smoothstep( 0f, 0.5f, Now - Closing );
		for ( int k = 0; k < 2; k++ )
		{
			float side = k == 0 ? -1f : 1f;
			var delta = new Vector3( side * 9.5f, Ground + Ceiling - 0.4f, side * -9.5f ) - p;
			float run = delta.Length;
			if ( run > 34f ) continue;
			var l = delta / run;
			float sweep = pow( max( cos( atan( l.x, l.z ) - Now * 2.4f - k * 1.6f ), 0f ), 5f ), window = 1f - run * run / 1156f;
			col += new Vector3( 1f, 0.05f, 0.03f ) * (on * 1.6f * sweep * window * window * (0.25f + 0.75f * max( dot( n, l ), 0f )));
		}
		return col;
	}

	Vector3 Lit( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var col = Vector3.Zero;
		for ( int k = 0; k < Loop.Rolled( Glows ); k++ )
		{
			if ( k >= GlowCount ) break;
			var delta = new Vector3( Glow[k].x, Glow[k].y, Glow[k].z ) - p;
			float d2 = dot( delta, delta ), reach = Glow[k].w;
			if ( d2 >= reach * reach ) continue;
			float run = sqrt( max( d2, 1e-4f ) ), window = 1f - d2 / (reach * reach);
			var l = delta / run;
			var radiance = new Vector3( GlowTint[k].x, GlowTint[k].y, GlowTint[k].z ) * (window * window * (0.15f + 0.85f * max( dot( n, l ), 0f )) / (1f + d2 * 0.04f));
			float most = max( radiance.x, max( radiance.y, radiance.z ) );
			if ( most < 0.004f ) continue;
			if ( GlowTint[k].w > 0.5f && most > 0.06f && dot( n, l ) > 0f && run > 1.6f && Hidden( p, n, l, run ) ) radiance *= 0.15f;
			col += albedo * radiance;
		}
		if ( Closing > 0f ) col += albedo * Strobe( p, n );
		return col;
	}

	/// <summary>What the carpet shows: scorch, the sprinklers' wet, a bomb's shadow, where a blast will reach, where the ceiling will land, a burning lane, an item's pool of light, a landing's ring.</summary>
	Vector3 Marks( Vector3 col, Vector3 p, Vector3 albedo )
	{
		var party = Scene.First<Party>();
		var xz = new Vector2( p.x, p.z );
		int cell = Office.CellOf( xz );
		var local = (xz - Office.Centre( cell )) / (Office.Cell * 0.5f);
		float edge = max( abs( local.x ), abs( local.y ) ), round = length( local );
		var tile = Tile[cell]; var heat = Heat[cell]; var flame = Flame[cell];
		int kind = (int)tile.x, item = (int)tile.z;

		float soot = ScorchAt( xz ), grain = Noise( xz * 7f );
		col *= 1f - ScorchDark * smoothstep( 0.08f, 0.6f, soot * (0.75f + 0.5f * grain) );
		float burnt = Now - flame.x;
		if ( flame.x > 0f && burnt > 0.3f && burnt < 4f ) col += new Vector3( 1f, 0.25f, 0.03f ) * (0.9f * soot * pow( Noise( xz * 5f + new Vector2( 0f, Now * 0.4f ) ), 6f ) * (1f - burnt / 4f) * (1f - burnt / 4f));

		if ( Closing > 0f )
		{
			float wet = smoothstep( 0f, 6f, Now - Closing ) * smoothstep( 0.25f, 0.7f, Noise( xz * 0.45f ) + 0.5f * smoothstep( 0f, 14f, Now - Closing ) );
			var drip = floor( xz * 3f );
			float ring = fract( Now * 1.7f + Hash( drip ) ), far = length( fract( xz * 3f ) - new Vector2( 0.5f, 0.5f ) );
			col *= 1f - 0.42f * wet;
			col += new Vector3( 0.12f, 0.15f, 0.2f ) * (wet * (0.25f * pow( Noise( xz * 2.2f + new Vector2( Now * 0.2f, 0f ) ), 3f ) + (Sparkle && Hash( drip + new Vector2( 3f, floor( Now * 1.7f + Hash( drip ) ) ) ) < 0.3f ? Band( far - 0.4f * ring, 0.05f ) * (1f - ring) : 0f)));
		}

		for ( int n = 0; n < Loop.Rolled( Balls ); n++ )
		{
			if ( n >= BallCount ) break;
			float far = length( xz - new Vector2( Ball[n].x, Ball[n].y ) );
			if ( far > 1.6f ) continue;
			var tint = Seat( party, BallIs[n].x );
			col *= 1f - 0.8f * (1f - smoothstep( 0.15f, 0.62f, far ));
			if ( Glowing ) col += albedo * tint * (0.55f * Band( far - 0.62f, 0.3f ));
		}

		float danger = heat.x - Now;
		if ( danger > 0f && heat.z <= Now && kind != Office.Fallen )
		{
			float near = 1f - clamp( danger / Office.Fuse, 0f, 1f ), since = max( Office.Fuse - danger, 0f );
			float beat = 0.5f - 0.5f * cos( since * since * 4.5f + since * 5f );
			float stripe = smoothstep( 0.42f, 0.5f, abs( fract( (p.x + p.z) * 0.9f - Now * (0.5f + 1.5f * near) ) - 0.5f ) * 2f * 0.5f + 0.25f );
			float inset = 1f - smoothstep( 0.84f, 0.9f, edge ), frame = (1f - smoothstep( 0.9f, 0.95f, edge )) * smoothstep( 0.78f, 0.84f, edge );
			var alarm = mix( new Vector3( 1f, 0.42f, 0.03f ), new Vector3( 1f, 0.06f, 0.02f ), near );
			float fill = inset * (0.2f + 0.3f * near + 0.3f * beat * near) * (0.35f + 0.65f * stripe);
			col = mix( col, alarm * (1.1f + 1.4f * near), clamp( fill + frame * (0.55f + 0.45f * beat), 0f, 0.95f ) );
			if ( danger < 0.35f ) col = mix( col, new Vector3( 2.6f, 1.6f, 1f ), inset * 0.55f * step( 0.5f, fract( danger * 11f ) ) );
		}

		float falls = heat.y - Now;
		if ( falls > 0f )
		{
			float lead = max( heat.y - heat.w, 0.3f ), near = 1f - clamp( falls / lead, 0f, 1f );
			float shadow = 1f - smoothstep( near * 0.95f - 0.12f, near * 0.95f + 0.04f, mix( round, edge, near ) );
			col *= 1f - 0.82f * shadow * (0.45f + 0.55f * near);
			float hatch = step( 0.5f, fract( (local.x + local.y) * 2f + Now * 1.2f ) ), frame = smoothstep( 0.76f, 0.8f, edge ) * (1f - smoothstep( 0.95f, 0.99f, edge ));
			col = mix( col, mix( new Vector3( 1.5f, 1.4f, 1.3f ), new Vector3( 1.7f, 0.08f, 0.05f ), hatch ), frame * 0.95f );
			float dial = atan( local.x, local.y ) / Tau + 0.5f;
			col = mix( col, new Vector3( 2.2f, 2.1f, 1.9f ), (1f - smoothstep( 0.05f, 0.08f, abs( round - 0.5f ) )) * step( dial, 1f - near ) );
		}

		if ( flame.x > 0f && burnt >= 0f && burnt < FlameSeconds )
		{
			var owner = Seat( party, flame.z );
			float body = Sides( local, (int)flame.w, xz, 0.3f ), fade = 1f - burnt / FlameSeconds;
			float rim = smoothstep( 0.1f, 0.5f, body ) * (1f - smoothstep( 0.5f, 0.9f, body ));
			var fire = mix( Blaze( 0.35f + 0.8f * fade ) * (1.5f + 3f * fade), owner * 4f, rim );
			col = mix( col, fire, smoothstep( 0.05f, 0.4f, body ) * (Sparkle ? 0.75f : 1f) * smoothstep( 0f, 0.25f, fade ) );
		}

		if ( item != Office.NoItem && kind == Office.Empty && Glowing )
			col += albedo * Hue( item ) * ((0.55f + 0.2f * sin( Now * 3f + cell )) * exp( -round * round * 3.2f ) * Pop( (Now - max( tile.w, tile.y )) / 0.4f ));

		if ( Now - ShotAt < 1.2f )
			for ( int e = 0; e < Loop.Rolled( Shots ); e++ )
			{
				var shot = Shot[e];
				float age = Now - shot.z;
				int what = (int)shot.w;
				if ( what == 0 || what == Storm || age < 0f || age > 0.8f ) continue;
				float far = length( xz - new Vector2( shot.x, shot.y ) );
				if ( what == SlabLand ) col += new Vector3( 0.6f, 0.56f, 0.5f ) * (0.7f * Band( far - 1.2f - 4.5f * Ease( age / 0.6f ), 0.25f ) * (1f - age / 0.8f));
				else if ( what == DeskBurst ) col += new Vector3( 0.8f, 0.6f, 0.35f ) * (0.45f * Band( far - 0.8f - 2.6f * Ease( age / 0.45f ), 0.18f ) * clamp( 1f - age / 0.5f, 0f, 1f ));
				else if ( what == Taken ) col += Hue( (int)ShotIs[e].w ) * (2f * Band( far - 1.7f * Ease( age / 0.35f ), 0.1f ) * clamp( 1f - age / 0.45f, 0f, 1f ));
			}
		return col;
	}

	static float Box( Vector2 q, float cx, float cy, float hx, float hy ) => 1f - smoothstep( -0.02f, 0.03f, max( abs( q.x - cx ) - hx, abs( q.y - cy ) - hy ) );
	static float Disc( Vector2 q, float cx, float cy, float r ) => 1f - smoothstep( r - 0.025f, r + 0.025f, length( q - new Vector2( cx, cy ) ) );

	/// <summary>An item's sign on its token (q: -1..1, y up): rgb, and how much of the token's face it covers.</summary>
	static Vector4 Glyph( int item, Vector2 q )
	{
		if ( item == Office.MoreBombs )
		{
			float body = Disc( q, -0.14f, -0.14f, 0.44f ), cap = Box( q, 0.2f, 0.3f, 0.13f, 0.1f ), spark = Disc( q, 0.42f, 0.56f, 0.1f );
			float plus = max( Box( q, 0.6f, -0.46f, 0.22f, 0.07f ), Box( q, 0.6f, -0.46f, 0.07f, 0.22f ) ), shine = Disc( q, -0.3f, 0.02f, 0.09f );
			var c = mix( Cream, Ink, shine );
			c = mix( c, Yellow, max( spark, plus ) );
			return new Vector4( c, max( max( body, cap ), max( spark, plus ) ) );
		}
		if ( item == Office.MoreRange )
		{
			float tall = clamp( (q.y + 0.2f) / 0.9f, 0f, 1f ), wide = 0.38f * pow( 1f - tall, 0.8f );
			float tongue = (1f - smoothstep( wide - 0.03f, wide + 0.03f, abs( q.x ) )) * step( -0.2f, q.y ) * step( q.y, 0.7f );
			float flame = max( Disc( q, 0f, -0.2f, 0.38f ), tongue ), heart = Disc( q, 0f, -0.26f, 0.17f );
			float ax = abs( q.x ), head = step( 0.66f, ax ) * (1f - smoothstep( -0.02f, 0.03f, abs( q.y + 0.2f ) - 0.26f * (0.98f - ax) / 0.3f )) * step( ax, 0.98f );
			float shaft = Box( new Vector2( ax, q.y ), 0.58f, -0.2f, 0.1f, 0.06f );
			var c = mix( Pink, Yellow, heart );
			c = mix( c, Cream, max( head, shaft ) * (1f - flame) );
			return new Vector4( c, max( flame, max( head, shaft ) ) );
		}
		if ( item == Office.Faster )
		{
			float mark = 0f;
			for ( int k = 0; k < 3; k++ ) mark = max( mark, 1f - smoothstep( 0.08f, 0.12f, abs( q.x - (0.5f * k - 0.28f) + abs( q.y ) * 0.75f ) ) );
			return new Vector4( Teal, mark * step( abs( q.y ), 0.52f ) );
		}
		float leg = Box( q, -0.2f, 0.2f, 0.2f, 0.44f ), foot = max( Box( q, 0f, -0.36f, 0.4f, 0.2f ), Disc( q, 0.38f, -0.34f, 0.22f ) );
		float sole = Box( q, 0.08f, -0.62f, 0.54f, 0.05f ), dash = max( Box( q, 0.84f, -0.3f, 0.1f, 0.035f ), Box( q, 0.8f, 0f, 0.12f, 0.035f ) );
		return new Vector4( mix( Pink, Cream, max( sole, dash ) ), max( max( leg, foot ), max( sole, dash ) ) );
	}

	/// <summary>The items' tokens: a disc of ink in a cream rim, its sign glowing, rocking over its cell.</summary>
	Vector3 Tokens( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		if ( rd.y > -0.05f ) return col;
		float high = (Ground + 2f - eye.y) / rd.y, low = (Ground + 0.25f - eye.y) / rd.y;
		int last = -1;
		for ( int s = 0; s < 3; s++ )
		{
			var on = eye + rd * mix( high, low, s * 0.5f );
			var xz = new Vector2( on.x, on.z );
			if ( !Within( xz ) ) continue;
			int cell = Office.CellOf( xz );
			if ( cell == last ) continue;
			last = cell;
			var tile = Tile[cell];
			int item = (int)tile.z;
			var mid = Office.Centre( cell );
			if ( item == Office.NoItem || (int)tile.x != Office.Empty || (EndAt > 0f && Now - EndAt > Party.Loosens( mid )) ) continue;
			var c = new Vector3( mid.x, Ground + 1.1f + 0.09f * sin( Now * 2.2f + cell ), mid.y );
			float size = 0.56f * Pop( (Now - max( tile.w, tile.y )) / 0.4f ), yaw = atan( eye.x - c.x, eye.z - c.z ) + 0.9f * sin( Now * 1.5f + cell * 1.3f );
			if ( size < 0.01f ) continue;
			var face = new Vector3( sin( yaw ) * 0.9f, 0.436f, cos( yaw ) * 0.9f );
			float t = dot( c - eye, face ) / min( dot( rd, face ), -1e-3f );
			if ( t <= 0f || t > depth ) continue;
			var off = eye + rd * t - c;
			var right = normalize( cross( Up, face ) );
			var q = new Vector2( dot( off, right ), dot( off, cross( face, right ) ) ) / size;
			float r = length( q );
			if ( r > 1.6f ) continue;
			var hue = Hue( item );
			if ( Glowing ) col += hue * (0.5f * exp( -r * r * 1.4f ) * (0.8f + 0.2f * sin( Now * 3f + cell )));
			var sign = Glyph( item, q / 0.74f );
			var front = mix( Ink, Cream * 1.3f, smoothstep( 0.8f, 0.85f, r ) );
			front = mix( front, new Vector3( sign.x, sign.y, sign.z ) * 1.9f, sign.w * (1f - smoothstep( 0.76f, 0.8f, r )) );
			col = mix( col, front, 1f - smoothstep( 0.97f, 1.02f, r ) );
		}
		return col;
	}

	static float Strike( Vector3 from, Vector3 rd, Vector3 radii )
	{
		var o = new Vector3( from.x / radii.x, from.y / radii.y, from.z / radii.z ); var d = new Vector3( rd.x / radii.x, rd.y / radii.y, rd.z / radii.z );
		float a = dot( d, d ), b = dot( o, d ), c = dot( o, o ) - 1f, disc = b * b - a * c;
		return disc < 0f ? -1f : (-b - sqrt( disc )) / a;
	}

	static Vector2 Closest( Vector3 eye, Vector3 rd, Vector3 a, Vector3 b )
	{
		var ab = b - a; var ao = a - eye;
		float e = dot( ab, ab ), f = dot( ab, rd ), g = dot( ao, rd ), h = dot( ao, ab );
		float span = e - f * f;
		float s = span > 1e-6f ? clamp( (f * g - h) / span, 0f, 1f ) : 0f;
		var on = a + ab * s;
		float t = max( dot( on - eye, rd ), 0f );
		return new Vector2( length( eye + rd * t - on ), t );
	}

	/// <summary>The bombs: an iron ball with a brass cap, its owner's band, a fuse burning down; it beats faster and glows hotter as its time nears, and rolls when kicked.</summary>
	Vector3 Bombs( Vector3 col, Vector3 eye, Vector3 rd, float depth, out float nearest )
	{
		var party = Scene.First<Party>();
		nearest = depth;
		for ( int n = 0; n < Loop.Rolled( Balls ); n++ )
		{
			if ( n >= BallCount ) break;
			Vector3 centre, radii;
			float urgency, beat;
			Pose( n, out centre, out radii, out urgency, out beat );
			var hub = centre - eye;
			float along = dot( hub, rd );
			if ( along < 0f || length( hub - rd * along ) > 1.3f ) continue;
			var ball = Ball[n];
			var tint = Seat( party, BallIs[n].x );
			float tall = radii.y / BombSize, flash = ball.z < 0.5f ? 0.5f + 0.5f * sin( ball.z * 44f ) : 0f;
			var hot = mix( new Vector3( 1f, 0.2f, 0.03f ), new Vector3( 1f, 0.6f, 0.2f ), urgency ) * (urgency * urgency * (0.25f + 0.75f * beat));

			float t = Strike( eye - centre, rd, radii );
			var capAt = centre + Up * (radii.y * 0.97f);
			var capSize = new Vector3( 0.15f, 0.1f, 0.15f ) * tall;
			float tc = Strike( eye - capAt, rd, capSize );
			bool brass = tc > 0f && (t <= 0f || tc < t);
			float th = brass ? tc : t;
			if ( th > 0f && th < nearest )
			{
				var p = eye + rd * th;
				var from = brass ? p - capAt : p - centre; var size = brass ? capSize : radii;
				var nrm = new Vector3( from.x / (size.x * size.x), from.y / (size.y * size.y), from.z / (size.z * size.z) ).Normal;
				var view = rd * -1f;
				Vector3 light, glint;
				Lamps( p, nrm, view, 0f, brass ? 40f : 90f, out light, out glint );
				var key = new Vector3( 0.35f, 0.84f, 0.42f );
				float rim = pow( 1f - max( dot( nrm, view ), 0f ), 3f );
				light += new Vector3( 0.2f, 0.21f, 0.25f ) * (0.5f + 0.5f * nrm.y) + new Vector3( 0.5f, 0.48f, 0.44f ) * max( dot( nrm, key ), 0f );
				glint += new Vector3( 1f, 0.97f, 0.9f ) * (1.6f * pow( max( dot( nrm, (key + view).Normal ), 0f ), 70f ) + 0.12f * pow( max( dot( nrm, (key + view).Normal ), 0f ), 6f ));
				var m = nrm;
				var go = new Vector2( BallIs[n].z, BallIs[n].w );
				float fast = length( go );
				if ( fast > 0.3f ) { var way = go / fast; m = Turned( nrm, new Vector3( way.y, 0f, -way.x ), -dot( new Vector2( ball.x, ball.y ), way ) / BombSize ); }
				float band = 1f - smoothstep( 0.13f, 0.17f, abs( m.y ) ), stud = smoothstep( 0.9f, 0.93f, abs( m.y ) );
				var surface = brass ? new Vector3( 0.85f, 0.55f, 0.16f ) : mix( new Vector3( 0.022f, 0.022f, 0.028f ), new Vector3( 0.7f, 0.45f, 0.14f ), stud );
				float shine = brass ? 0.6f : 0.35f + 0.5f * stud;
				var lit = surface * light + glint * shine + new Vector3( 0.1f, 0.12f, 0.17f ) * (rim * 0.5f);
				if ( !brass )
				{
					lit = mix( lit, tint * (0.5f * (light + new Vector3( 0.5f, 0.5f, 0.5f )) + new Vector3( 1f, 1f, 1f ) * (0.5f + 1.5f * beat * urgency)) + glint * 0.3f, band );
					lit += hot * (1.6f * (1f - band) * (0.4f + 0.6f * pow( max( dot( nrm, view ), 0f ), 2f )));
					lit *= 0.55f + 0.45f * smoothstep( -0.9f, -0.2f, nrm.y );
				}
				col = mix( lit, new Vector3( 5f, 4.6f, 4f ), flash * 0.85f );
				nearest = th;
			}

			var root = capAt + Up * (capSize.y * 0.8f); var tip = FuseTip( n, centre, radii );
			var bend = (root + tip) * 0.5f + new Vector3( 0.05f, 0.08f, 0f ) * tall;
			var cord = Closest( eye, rd, root, bend ); var cord2 = Closest( eye, rd, bend, tip );
			if ( cord2.x < cord.x ) cord = cord2;
			if ( cord.x < 0.028f && cord.y < nearest ) { col = mix( col, new Vector3( 0.5f, 0.42f, 0.28f ), 1f - smoothstep( 0.018f, 0.028f, cord.x ) ); nearest = min( nearest, cord.y ); }
			var ember = tip - eye;
			float deep = dot( ember, rd );
			if ( deep < depth + 0.2f )
			{
				float miss = dot( ember - rd * deep, ember - rd * deep ), flick = 0.7f + 0.3f * sin( Now * 47f + n * 2f );
				col += new Vector3( 1f, 0.72f, 0.3f ) * (flick * (4f * exp( -miss / 0.0018f ) + (Glowing ? 0.5f : 0.15f) * exp( -miss / 0.06f )));
			}
			if ( Glowing && urgency > 0.3f )
			{
				float miss = dot( hub - rd * along, hub - rd * along );
				col += hot * (0.5f * exp( -miss / 0.5f ) * (along < depth + 0.5f ? 1f : 0f));
			}
		}
		return col;
	}

	/// <summary>The fire in the air: each burning cell's flame, tall and tongued, white at its heart and in its owner's colour as it arrives, then its smoke; and the dust and mist that hang in the room.</summary>
	Vector3 Burn( Vector3 col, Vector2 uv, Vector3 eye, Vector3 rd, float depth )
	{
		bool burning = Hot > Now;
		float mist = Sparkle ? Haze * 0.02f + (Closing > 0f ? 0.005f * smoothstep( 0f, 5f, Now - Closing ) : 0f) : 0f;
		if ( !burning && mist <= 0f ) return col;
		if ( abs( rd.y ) < 1e-3f ) return col;
		float top = (Ground + Ceiling - eye.y) / rd.y, bottom = (Ground - eye.y) / rd.y;
		float t0 = max( min( top, bottom ), 0f ), t1 = min( max( top, bottom ), depth );
		if ( abs( rd.x ) > 1e-4f ) { float a = (-Office.Half - eye.x) / rd.x, b = (Office.Half - eye.x) / rd.x; t0 = max( t0, min( a, b ) ); t1 = min( t1, max( a, b ) ); }
		else if ( abs( eye.x ) > Office.Half ) return col;
		if ( abs( rd.z ) > 1e-4f ) { float a = (-Office.Half - eye.z) / rd.z, b = (Office.Half - eye.z) / rd.z; t0 = max( t0, min( a, b ) ); t1 = min( t1, max( a, b ) ); }
		else if ( abs( eye.z ) > Office.Half ) return col;
		if ( t1 <= t0 ) return col;
		var glow = Vector3.Zero;
		float through = 1f;
		if ( burning )
		{
			var party = Scene.First<Party>();
			const int Steps = 14;
			float step1 = (t1 - t0) / Steps, jitter = Hash( uv * 937f + new Vector2( Now * 61f, Now * 37f ) );
			for ( int s = 0; s < Loop.Rolled( Steps ); s++ )
			{
				var q = eye + rd * (t0 + (s + jitter) * step1);
				var xz = new Vector2( q.x, q.z );
				int cell = Office.CellOf( xz );
				var f = Flame[cell];
				float age = Now - f.x;
				if ( f.x <= 0f || age < 0f || age > SmokeSeconds ) continue;
				var local = (xz - Office.Centre( cell )) / (Office.Cell * 0.5f);
				float body = Sides( local, (int)f.w, xz, 0.3f ), y = q.y - Ground;
				if ( body < 0.01f ) continue;
				if ( age < FlameSeconds )
				{
					float die = 1f - smoothstep( 0.3f, FlameSeconds, age ), dense, warmth;
					if ( Sparkle )
					{
						float lick = Noise( xz * 1.3f + new Vector2( f.x * 7f, Now * 2.6f ) ), curl = Noise( new Vector2( q.x * 2.4f + q.z * 1.9f, y * 2.1f - Now * 7.5f ) );
						float tongue = 2.9f * Ease( age / 0.1f ) * (0.4f + 0.8f * lick) * (0.3f + 0.7f * die);
						dense = (1f - smoothstep( tongue * 0.3f, tongue, y + (curl - 0.5f) * 0.9f )) * body * die;
						warmth = dense * (1.05f - 0.75f * age / FlameSeconds) * (0.55f + 0.7f * curl) * (1f - 0.25f * y / 2.9f);
					}
					else { dense = y < 1.2f ? body * die : 0f; warmth = 0.7f * dense; }
					if ( dense > 0.005f )
					{
						var owner = Seat( party, f.z );
						float arrive = 1f - smoothstep( 0.03f, 0.22f, age ), rim = smoothstep( 0.03f, 0.3f, body ) * (1f - smoothstep( 0.3f, 0.75f, body ));
						var fire = Blaze( warmth + 0.9f * (1f - smoothstep( 0f, 0.12f, age )) ) * (0.6f + 4.2f * warmth * warmth);
						fire = mix( fire, owner * 4.5f, clamp( arrive * 0.55f * (1f - 0.5f * y) + rim * 0.6f * arrive, 0f, 0.85f ) );
						float cover = 1f - exp( -dense * 3.4f * step1 );
						glow += fire * (through * cover);
						through *= 1f - cover;
					}
				}
				if ( age > 0.15f && Sparkle )
				{
					float old = (age - 0.15f) / (SmokeSeconds - 0.15f), lift = 0.9f + 1.5f * age;
					float puff = Noise( new Vector2( q.x * 1.3f + q.z * 1.1f + f.y * 3f, y * 1.2f - Now * 1.3f ) );
					float column = smoothstep( lift + 0.9f, lift - 0.5f, y ) * smoothstep( age * 0.7f - 1f, age * 0.7f - 0.2f, y );
					float dense = sqrt( body ) * column * (1f - old) * (1f - old) * smoothstep( 0.3f, 0.7f, puff ) * smoothstep( 0.15f, 0.4f, age );
					float cover = 1f - exp( -dense * 1.5f * step1 );
					glow += (new Vector3( 0.03f, 0.027f, 0.025f ) + new Vector3( 0.5f, 0.16f, 0.03f ) * (0.5f * max( 1f - age / 0.9f, 0f ))) * (through * cover);
					through *= 1f - cover;
				}
				if ( through < 0.03f ) break;
			}
		}
		col = col * through + glow;
		if ( mist > 0f )
		{
			var air = new Vector3( 0.21f, 0.2f, 0.19f );
			if ( Glowing && Closing > 0f ) air += new Vector3( 0.25f, 0.015f, 0.01f ) * (0.5f + 0.5f * sin( Now * 2.4f )) * smoothstep( 0f, 0.5f, Now - Closing );
			col = mix( col, air, 1f - exp( -(t1 - t0) * mist ) );
		}
		return col;
	}

	/// <summary>The air over a burning lane bends what is seen through it.</summary>
	Vector3 Shimmer( Vector3 col, Vector2 uv, Vector3 eye, Vector3 rd, float depth )
	{
		if ( Hot <= Now || rd.y > -0.05f ) return col;
		float t = (Ground + 2.2f - eye.y) / rd.y;
		if ( t <= 0f || t > depth ) return col;
		var q = eye + rd * t;
		var xz = new Vector2( q.x, q.z );
		if ( !Within( xz ) ) return col;
		var f = Flame[Office.CellOf( xz )];
		float age = Now - f.x;
		if ( f.x <= 0f || age < 0f || age > 1.4f ) return col;
		float bend = 1f - age / 1.4f;
		var wobble = new Vector2( Noise( new Vector2( q.x * 3f, q.z * 3f - Now * 6f ) ), Noise( new Vector2( q.z * 3f + 9f, q.x * 3f + Now * 5f ) ) ) - new Vector2( 0.5f, 0.5f );
		var bent = clamp( uv + wobble * (0.009f * bend), new Vector2( 0.001f, 0.001f ), new Vector2( 0.999f, 0.999f ) );
		return Scene.Color.Sample( bent ).Rgb;
	}

	/// <summary>What an event throws into the air: a landed slab's rolling dust, a desk's puff, a taken item's ring, a burnt one's smoke.</summary>
	Vector3 Puffs( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		if ( Now - ShotAt > 2.4f ) return col;
		for ( int e = 0; e < Loop.Rolled( Shots ); e++ )
		{
			var shot = Shot[e];
			int what = (int)shot.w;
			float age = Now - shot.z, life = what == SlabLand ? 2.2f : what == DeskBurst ? 0.9f : 0.5f;
			if ( what == 0 || what == Storm || age < 0f || age > life ) continue;
			var from = new Vector3( shot.x, Ground, shot.y );
			var hub = from + Up * 0.8f - eye;
			float along = dot( hub, rd );
			if ( along < 0f || length( hub - rd * along ) > 5f ) continue;
			if ( what == Taken || what == Burnt )
			{
				var at = from + Up * 1f - eye;
				float deep = dot( at, rd ), near = length( at - rd * deep );
				if ( deep > depth + 0.3f ) continue;
				var hue = what == Taken ? Hue( (int)ShotIs[e].w ) : new Vector3( 1f, 0.4f, 0.08f );
				col += hue * ((3f * Band( near - 1.1f * Ease( age / 0.3f ), 0.07f ) + 2.5f * exp( -near * near / 0.1f ) * max( 1f - age / 0.15f, 0f )) * (1f - age / life));
				continue;
			}
			if ( !Sparkle ) continue;
			float a = age / life, fade = (1f - a) * (1f - a), throwOut = what == SlabLand ? 1.9f : 1.1f, thick = what == SlabLand ? 0.75f : 0.45f;
			var dusty = (what == SlabLand ? new Vector3( 0.24f, 0.23f, 0.21f ) : new Vector3( 0.3f, 0.25f, 0.19f )) + col * 0.45f;
			for ( int j = 0; j < 6; j++ )
			{
				float turn = Tau * (j + Random.Float( Random.Hash( (uint)(e * 8 + j), (uint)(shot.z * 60f) ) )) / 6f;
				var puff = from + new Vector3( sin( turn ), 0f, cos( turn ) ) * (0.4f + throwOut * Ease( age / 0.8f )) + Up * (0.3f + 0.7f * age) - eye;
				float deep = dot( puff, rd ), size = 0.5f + 0.8f * age;
				if ( deep < 0f || deep - size > depth ) continue;
				var miss = puff - rd * deep;
				var on = eye + rd * deep;
				float body = exp( -dot( miss, miss ) / (size * size) ) * (0.5f + 0.5f * Noise( new Vector2( on.x * 2.6f + on.z * 2.1f + j, on.y * 2.4f - age * 2f ) ));
				col = mix( col, dusty, clamp( body * fade * thick * clamp( (depth - deep + size) / size, 0f, 1f ), 0f, 0.85f ) );
			}
		}
		return col;
	}

	Vector3 Leaves( Vector3 col, Vector2 uv, Vector3 view, float depth )
	{
		if ( GridCount <= 0 ) return col;
		int x = clamp( (int)(uv.x * GridW), 0, GridW - 1 ), y = clamp( (int)(uv.y * GridH), 0, GridH - 1 );
		uint cell = Grid[y * GridW + x];
		if ( cell == Nothing ) return col;
		float z = exp2( (float)(cell >> 17) / 32766f * log2( 501f ) ) - 1f;
		if ( z / max( dot( view, Fwd ), 0.05f ) > depth + 0.03f ) return col;
		var tone = Tone[(int)((cell >> 3) & 0x3fffu)];
		float cover = (float)(cell & 7u) / 7f;
		var ink = new Vector3( tone.x, tone.y, tone.z );
		return tone.w > 0.5f ? col + ink * cover : mix( col, ink, cover );
	}

	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		bool sky = px.Depth > 1e29f;
		float depth = sky ? 1e6f : px.Depth * Isl.Inch;
		var col = px.Color.Rgb;
		if ( Sparkle ) col = Shimmer( col, px.Uv, eye, rd, depth );
		if ( !sky )
		{
			var p = eye + rd * depth;
			float y = p.y - Ground;
			if ( y > -0.6f && y < Ceiling + 1.5f && abs( p.x ) < Office.Half + 9f && abs( p.z ) < Office.Half + 9f )
			{
				var albedo = Scene.Albedo.Sample( px.Uv );
				var n = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
				if ( albedo.a >= 0.5f && n.Length > 0.5f )
				{
					n = n.Normal;
					if ( Glowing && (GlowCount > 0 || Closing > 0f) ) col += Lit( p, n, albedo.Rgb );
					if ( n.y > 0.6f && abs( y ) < 0.12f && Within( new Vector2( p.x, p.z ) ) ) col = Marks( col, p, albedo.Rgb );
				}
			}
		}
		float nearest = depth;
		if ( BallCount > 0 ) col = Bombs( col, eye, rd, depth, out nearest );
		if ( Sparkle ) col = Leaves( col, px.Uv, rd, nearest );
		col = Burn( col, px.Uv, eye, rd, nearest );
		col = Tokens( col, eye, rd, nearest );
		col = Puffs( col, eye, rd, nearest );
		if ( EndAt > 0f && Glowing )
		{
			float gone = Now - EndAt;
			col = mix( col, new Vector3( 3.2f, 3f, 2.7f ), 0.92f * smoothstep( 0.5f, 1.05f, gone ) * exp( -max( gone - 1.05f, 0f ) * 2.4f ) );
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
