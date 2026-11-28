using static Sandbox.Gpu.Glsl;

/// <summary>
/// The office storey: an open-plan floor packed with desks, partitions and crates on a grid of eleven by eleven
/// two-metre cells, concrete pillars on every other one. Players lay bombs (the action); a blast runs along the four
/// lanes from its cell, stops at a pillar, takes the first desk it meets (which may leave an item behind), sets off
/// any bomb it reaches, and puts out of the round whoever stands in it. Late in the round the ceiling comes down cell
/// by cell from the walls inward. Party moves the players and asks Kept() where the grid lets them be.
/// </summary>
[Title( "Office" ), Category( "Party" ), Icon( "work" ), Order( 24 )]
public sealed class Office : GpuComponent
{
	public const int N = 11, Cells = N * N, Bombs = 32, Blasts = 32;
	public const float Cell = 2f, Half = N * Cell * 0.5f;
	public const int Empty = 0, Soft = 1, Hard = 2, Fallen = 3;
	public const int NoItem = 0, MoreBombs = 1, MoreRange = 2, Faster = 3, Kick = 4, Items = 5;
	public const float Fuse = 2.4f, Burns = 0.55f, BombRadius = 0.55f;
	public const int MostBombs = 6, MostRange = 8, MostSpeed = 4, Closes = Cells - 25;
	public const float LastFuse = 1.5f, WarnSeconds = 1.2f, KickSpeed = 9f, KickAfter = 0.1f, PickReach = 0.8f, Nudge = 0.35f;
	public const int FuseVoice = 16, SprinklerVoice = 17, AlarmVoice = 18;

	/// <summary>Start as if this many seconds of the round had passed (the ceiling's closing, for pictures).</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: this many bombs lie in rows across the middle when play starts, their cells cleared.</summary>
	[Property] public int TestBombs { get; set; }
	/// <summary>For pictures: the first of TestBombs goes off this many seconds in and the rest wait for its chain (0: all at their fuse).</summary>
	[Property] public float TestBlast { get; set; }
	/// <summary>For pictures: this many cells of the ceiling are already down.</summary>
	[Property] public int TestClosed { get; set; }
	/// <summary>For pictures: this many items lie in a cleared row.</summary>
	[Property] public int TestItems { get; set; }
	/// <summary>For pictures: every seat starts with this many of each item picked up.</summary>
	[Property] public int TestKit { get; set; }
	/// <summary>For pictures: every desk a blast takes leaves this item behind (0: what its own luck hid in it).</summary>
	[Property] public int TestHidden { get; set; }
	[Property, Range( 0f, 1f )] public float Desks { get; set; } = 0.78f;
	[Property, Range( 0f, 1f )] public float ItemChance { get; set; } = 0.38f;
	[Property] public float ClosingAt { get; set; } = 34f;
	[Property] public float ClosingEvery { get; set; } = 0.21f;
	/// <summary>Charges that join the bombs still lying when the floor breaks.</summary>
	[Property] public int Charges { get; set; } = 20;

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public int Closed;           // cells the ceiling has come down on, in Spiral order
	[Local] public int Warns;            // cells the ceiling has been called down on, in Spiral order
	[Local] public int BlastNext;
	[Local] public float Fuses;          // the fuse a bomb laid now gets
	[Local] public bool Tested;
	[Local] public float BrokeAt;
	[Local] public float LoudAt;
	[Local] public float ClatterAt;
	[Local] public float SlamAt;
	[Local] public float PhoneAt;
	[Local] public float Hiss;
	[Local] public float Alarm;
	[Buffer( Cells )] public Vector4[] Grid;      // kind, Clock it last changed (0: as built), item lying here, a 0..1 roll for which prop stands here
	[Buffer( Cells )] public float[] Fire;        // Clock until which a blast burns here
	[Buffer( Cells )] public int[] FireOf;        // the Blast slot + 1 that last lit it
	[Buffer( Cells )] public float[] Warned;      // Clock at which the ceiling lands here (0: not coming)
	[Buffer( Cells )] public float[] Danger;      // Clock at which a blast will reach here, chains counted (0: none is coming); while it burns, Fire's
	[Buffer( Cells )] public int[] BombAt;        // the bomb slot + 1 lying here
	[Buffer( Bombs )] public Vector4[] Bomb;      // x, z (metres), Clock it goes off (0: a free slot), Clock it was laid
	[Buffer( Bombs )] public Vector4[] BombIs;    // owner's seat (-1: nobody's), range in cells, velocity x, z (kicked)
	[Buffer( Bombs )] public float[] Due;         // Clock it will go off at, counting the blasts that reach it first (0: a free slot)
	[Buffer( Blasts )] public Vector4[] Blast;    // x, z of its cell's centre, Clock it went off (0: none), owner's seat
	[Buffer( Blasts )] public Vector4[] BlastArms; // cells its flame reached toward +x, -x, +z, -z
	[Buffer( Party.Max )] public Vector4[] Kit;   // bombs it may have down, range in cells, steps of speed, 1 = kicks bombs
	[Buffer( Party.Max )] public Vector4[] Walks; // bombs it has down, Clock it last laid, the bomb slot it still stands on + 1, Clock it last picked an item up
	[Buffer( Party.Max )] public Vector4[] Hands; // the bomb slot it pushes against + 1, seconds it has pushed, 1 while its action was held, Clock it was put out (0: still in)

	public static int Index( int x, int z ) => x + z * N;
	public static bool Inside( int x, int z ) => x >= 0 && x < N && z >= 0 && z < N;
	public static int CellX( float x ) => clamp( (int)floor( (x + Half) / Cell ), 0, N - 1 );
	public static int CellOf( Vector2 at ) => Index( CellX( at.x ), CellX( at.y ) );
	public static Vector2 Centre( int x, int z ) => new Vector2( (x + 0.5f) * Cell - Half, (z + 0.5f) * Cell - Half );
	public static Vector2 Centre( int cell ) => Centre( cell % N, cell / N );
	public static bool Pillar( int x, int z ) => (x & 1) == 1 && (z & 1) == 1;
	/// <summary>Seat k's own cell: the four corners first, then the middles of the four walls.</summary>
	public static int SpawnCell( int k )
	{
		int e = N - 1, m = N / 2;
		return k == 0 ? Index( 0, 0 ) : k == 1 ? Index( e, e ) : k == 2 ? Index( e, 0 ) : k == 3 ? Index( 0, e ) : k == 4 ? Index( m, 0 ) : k == 5 ? Index( m, e ) : k == 6 ? Index( 0, m ) : Index( e, m );
	}
	public static Vector2 SpawnAt( int k ) => Centre( SpawnCell( k ) );
	/// <summary>The cell round the corner from seat k's own, out of the lanes of a bomb laid there.</summary>
	public static int SpawnNook( int k )
	{
		int spawn = SpawnCell( k ), x = spawn % N, z = spawn / N, e = N - 1;
		int inX = x == 0 ? 1 : x == e ? -1 : 0, inZ = z == 0 ? 1 : z == e ? -1 : 0;
		return inZ == 0 ? Index( x + inX, z + 2 ) : Index( x + (inX == 0 ? 2 : 2 * inX), z + inZ );
	}
	/// <summary>The order the ceiling comes down in: round the walls and inward, n = 0 the first cell.</summary>
	public static int Spiral( int n )
	{
		int ring = 0, left = n;
		for ( int r = 0; r < N / 2 && left >= 4 * (N - 1 - 2 * r); r++ ) { left -= 4 * (N - 1 - 2 * r); ring = r + 1; }
		int side = N - 1 - 2 * ring, lo = ring, hi = N - 1 - ring;
		if ( side <= 0 ) return Index( N / 2, N / 2 );
		int leg = left / side, along = left % side;
		return leg == 0 ? Index( lo + along, lo ) : leg == 1 ? Index( hi, lo + along ) : leg == 2 ? Index( hi - along, hi ) : Index( lo, hi - along );
	}
	/// <summary>Seconds after a blast reaches bomb `slot` that it goes off.</summary>
	public static float Chain( int slot ) => 0.08f + 0.04f * Random.Float( Random.Hash( (uint)slot, 77u ) );

	public int Kind( int cell ) => (int)Grid[cell].x;
	public bool Solid( int cell ) => Kind( cell ) != Empty;
	public bool Open( int x, int z ) => Inside( x, z ) && !Solid( Index( x, z ) );
	public bool Burning( int cell ) { var party = Scene.First<Party>(); return party.IsValid() && Fire[cell] > party.Clock; }
	public float Pace( int who ) => 1f + 0.14f * Kit[who].z;

	[Rolled]
	Vector2 Freed( Vector2 to, int who )
	{
		float reach = Party.Reach, wall = Half - reach;
		var p = new Vector2( clamp( to.x, -wall, wall ), clamp( to.y, -wall, wall ) );
		int cx = CellX( p.x ), cz = CellX( p.y );
		for ( int dz = -1; dz <= 1; dz++ )
			for ( int dx = -1; dx <= 1; dx++ )
			{
				int x = cx + dx, z = cz + dz;
				if ( !Inside( x, z ) || !Solid( Index( x, z ) ) ) continue;
				var mid = Centre( x, z );
				var near = new Vector2( clamp( p.x, mid.x - Cell * 0.5f, mid.x + Cell * 0.5f ), clamp( p.y, mid.y - Cell * 0.5f, mid.y + Cell * 0.5f ) );
				var off = p - near;
				float far = length( off );
				if ( far >= reach ) continue;
				if ( far > 1e-4f ) p = near + off * (reach / far);
				else { var from = p - mid; p = abs( from.x ) > abs( from.y ) ? new Vector2( mid.x + sign( from.x ) * (Cell * 0.5f + reach), p.y ) : new Vector2( p.x, mid.y + sign( from.y ) * (Cell * 0.5f + reach) ); }
			}
		int under = (int)Walks[who].z - 1;
		for ( int i = 0; i < Bombs; i++ )
		{
			if ( Bomb[i].z <= 0f || i == under ) continue;
			var off = p - new Vector2( Bomb[i].x, Bomb[i].y );
			float far = length( off ), keep = reach + BombRadius;
			if ( far < keep && far > 1e-4f ) p = new Vector2( Bomb[i].x, Bomb[i].y ) + off * (keep / far);
		}
		return p;
	}

	/// <summary>Where the grid lets a body be that wants to be at `to`: out of the desks, pillars and walls, and off every bomb but the one it has just laid under itself. A body stopped head-on beside a free lane slides round the corner into it.</summary>
	public Vector2 Kept( Vector2 to, int who )
	{
		var p = Freed( to, who );
		var party = Scene.First<Party>();
		if ( !party.IsValid() ) return p;
		var from = new Vector2( party.At[who].x, party.At[who].z );
		var want = to - from; var lost = to - p;
		bool alongX = abs( want.x ) >= abs( want.y );
		float ahead = alongX ? want.x : want.y, across = alongX ? want.y : want.x, held = alongX ? lost.x : lost.y;
		if ( abs( ahead ) < 1e-5f || abs( across ) > abs( ahead ) * 0.6f || held * sign( ahead ) < abs( ahead ) * 0.4f ) return p;
		int cx = CellX( from.x ), cz = CellX( from.y ), step = ahead > 0f ? 1 : -1;
		var mid = Centre( cx, cz );
		float off = alongX ? from.y - mid.y : from.x - mid.x, room = Cell * 0.5f - Party.Reach;
		int side = off > 0f ? 1 : -1;
		bool front = alongX ? Open( cx + step, cz ) : Open( cx, cz + step );
		bool beside = alongX ? Open( cx, cz + side ) : Open( cx + side, cz );
		bool corner = alongX ? Open( cx + step, cz + side ) : Open( cx + side, cz + step );
		float slide = 0f;
		if ( front ) { if ( !corner && abs( off ) > room ) slide = -side * min( abs( ahead ), abs( off ) - room + 0.01f ); }
		else if ( beside && corner && abs( off ) >= Cell * (0.5f - Nudge) ) slide = side * abs( ahead );
		if ( slide == 0f ) return p;
		return Freed( alongX ? new Vector2( p.x, p.y + slide ) : new Vector2( p.x + slide, p.y ), who );
	}

	int Hidden( int cell, int luck )
	{
		uint h = Random.Hash( (uint)(cell * 3 + 1), (uint)(luck * 131 + Round) );
		if ( TestHidden > 0 ) return min( TestHidden, Items - 1 );
		if ( Random.Float( h ) >= ItemChance ) return NoItem;
		float roll = Random.Float( h + 1u );
		return roll < 0.35f ? MoreBombs : roll < 0.7f ? MoreRange : roll < 0.9f ? Faster : Kick;
	}

	[Rolled]
	bool Stood( Party party, int cell )
	{
		for ( int k = 0; k < party.Players; k++ )
			if ( party.State[k] == Party.Alive && CellOf( new Vector2( party.At[k].x, party.At[k].z ) ) == cell ) return true;
		return false;
	}

	[Rolled]
	void Furnish( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; BlastNext = 0; Tested = false; BrokeAt = 0f; Fuses = Fuse;
		LoudAt = -10f; ClatterAt = -10f; SlamAt = -10f; PhoneAt = TestElapsed + 5f;
		Closed = clamp( TestClosed, 0, Closes ); Warns = Closed;
		uint luck = Random.Hash( (uint)party.Luck, (uint)Round );
		for ( int cell = 0; cell < Cells; cell++ )
		{
			int x = cell % N, z = cell / N;
			uint h = Random.Hash( (uint)cell, luck );
			int kind = Pillar( x, z ) ? Hard : Random.Float( h ) < Desks ? Soft : Empty;
			for ( int k = 0; k < party.Players; k++ )
			{
				int spawn = SpawnCell( k );
				if ( kind == Soft && (abs( x - spawn % N ) + abs( z - spawn / N ) <= 2 || cell == SpawnNook( k )) ) kind = Empty;
			}
			Grid[cell] = new Vector4( kind, 0f, NoItem, Random.Float( h + 1u ) );
			Fire[cell] = 0f; FireOf[cell] = 0; Warned[cell] = 0f; Danger[cell] = 0f; BombAt[cell] = 0;
		}
		for ( int n = 0; n < Closed; n++ )
		{
			int cell = Spiral( n );
			Grid[cell] = new Vector4( Fallen, 0f, NoItem, Grid[cell].w );
			Warned[cell] = 0.001f;
		}
		for ( int j = 0; j < min( TestItems, 11 ); j++ )
		{
			int cell = Index( 1 + j, 4 );
			Grid[cell] = new Vector4( Empty, 0f, 1 + j % (Items - 1), Grid[cell].w );
		}
		for ( int i = 0; i < Bombs; i++ ) { Bomb[i] = Vector4.Zero; BombIs[i] = Vector4.Zero; Due[i] = 0f; }
		for ( int i = 0; i < Blasts; i++ ) { Blast[i] = Vector4.Zero; BlastArms[i] = Vector4.Zero; }
		int more = max( TestKit, 0 );
		for ( int k = 0; k < Party.Max; k++ )
		{
			Kit[k] = new Vector4( min( 1 + more, MostBombs ), min( 2 + more, MostRange ), min( more, MostSpeed ), more > 0 ? 1f : 0f );
			Walks[k] = Vector4.Zero; Hands[k] = Vector4.Zero;
		}
	}

	[Rolled]
	void Staged( Party party )
	{
		float now = party.Clock;
		for ( int j = 0; j < min( TestBombs, Bombs ); j++ )
		{
			int cell = Index( 1 + j % (N - 2), min( N / 2 + 2 * (j / (N - 2)), N - 1 ) );
			var mid = Centre( cell );
			int owner = j % party.Players;
			Grid[cell] = new Vector4( Empty, 0f, NoItem, Grid[cell].w );
			Bomb[j] = new Vector4( mid.x, mid.y, now + (TestBlast <= 0f ? Fuse : j == 0 ? TestBlast : 99f), now );
			BombIs[j] = new Vector4( owner, Kit[owner].y, 0f, 0f );
			Walks[owner] = new Vector4( Walks[owner].x + 1f, now, 0f, 0f );
		}
	}

	[Rolled]
	void Mapped()
	{
		for ( int cell = 0; cell < Cells; cell++ ) BombAt[cell] = 0;
		for ( int i = 0; i < Bombs; i++ )
			if ( Bomb[i].z > 0f ) BombAt[CellOf( new Vector2( Bomb[i].x, Bomb[i].y ) )] = i + 1;
	}

	[Rolled]
	void Laid( Party party )
	{
		float now = party.Clock;
		for ( int k = 0; k < party.Players; k++ )
		{
			var hands = Hands[k];
			bool held = party.Wish[k].z > 0.5f, pressed = held && hands.z < 0.5f;
			Hands[k] = new Vector4( hands.x, hands.y, held ? 1f : 0f, hands.w );
			if ( !pressed || party.State[k] != Party.Alive || hands.w > 0f || party.Stunned[k] > 0f ) continue;
			var at = new Vector2( party.At[k].x, party.At[k].z );
			int cell = CellOf( at );
			if ( Walks[k].x >= Kit[k].x || BombAt[cell] != 0 || Fire[cell] > now || Solid( cell ) ) continue;
			int slot = -1;
			for ( int i = 0; i < Bombs; i++ ) if ( slot < 0 && Bomb[i].z <= 0f ) slot = i;
			if ( slot < 0 ) continue;
			var mid = Centre( cell );
			Bomb[slot] = new Vector4( mid.x, mid.y, now + Fuses, now );
			BombIs[slot] = new Vector4( k, Kit[k].y, 0f, 0f );
			BombAt[cell] = slot + 1;
			Walks[k] = new Vector4( Walks[k].x + 1f, now, slot + 1, Walks[k].w );
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive || Walks[j].z > 0.5f ) continue;
				if ( length( new Vector2( party.At[j].x, party.At[j].z ) - mid ) < Party.Reach + BombRadius ) Walks[j] = new Vector4( Walks[j].x, Walks[j].y, slot + 1, Walks[j].w );
			}
			Sfx.At( Sounds.BombPlace, new Vector3( mid.x, party.Ground + 0.3f, mid.y ), party.Bot[k] == 0 ? 0.85f : 0.45f, 0.94f + 0.03f * k );
		}
	}

	[Rolled]
	void Kicked( Party party, float dt )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			var hands = Hands[k];
			int found = 0;
			var way = Vector2.Zero;
			var wish = new Vector2( party.Wish[k].x, party.Wish[k].y );
			if ( Kit[k].w > 0.5f && party.State[k] == Party.Alive && hands.w <= 0f && length( wish ) > 0.3f )
			{
				var at = new Vector2( party.At[k].x, party.At[k].z );
				int under = (int)Walks[k].z - 1;
				for ( int i = 0; i < Bombs; i++ )
				{
					if ( Bomb[i].z <= 0f || i == under || abs( BombIs[i].z ) + abs( BombIs[i].w ) > 0f ) continue;
					var off = new Vector2( Bomb[i].x, Bomb[i].y ) - at;
					var lane = abs( off.x ) >= abs( off.y ) ? new Vector2( sign( off.x ), 0f ) : new Vector2( 0f, sign( off.y ) );
					if ( length( off ) > Party.Reach + BombRadius + 0.12f || dot( wish, lane ) < 0.5f ) continue;
					found = i + 1; way = lane;
				}
			}
			float pushed = found != 0 && found == (int)hands.x ? hands.y + dt : 0f;
			if ( found != 0 && pushed >= KickAfter )
			{
				int i = found - 1;
				int cell = CellOf( new Vector2( Bomb[i].x, Bomb[i].y ) ), x = cell % N + (int)way.x, z = cell / N + (int)way.y;
				if ( Open( x, z ) && BombAt[Index( x, z )] == 0 && !Stood( party, Index( x, z ) ) )
				{
					var mid = Centre( cell );
					Bomb[i] = new Vector4( mid.x, mid.y, Bomb[i].z, Bomb[i].w );
					BombIs[i] = new Vector4( BombIs[i].x, BombIs[i].y, way.x * KickSpeed, way.y * KickSpeed );
					Sfx.At( Sounds.BombKick, new Vector3( mid.x, party.Ground + 0.4f, mid.y ), party.Bot[k] == 0 ? 0.9f : 0.5f, 0.95f + 0.03f * k );
				}
				found = 0; pushed = 0f;
			}
			Hands[k] = new Vector4( found, pushed, Hands[k].z, hands.w );
		}
	}

	[Rolled]
	void Slid( Party party, float dt )
	{
		for ( int i = 0; i < Bombs; i++ )
		{
			var b = Bomb[i]; var its = BombIs[i];
			if ( b.z <= 0f || abs( its.z ) + abs( its.w ) <= 0f ) continue;
			var at = new Vector2( b.x, b.y ); var way = new Vector2( sign( its.z ), sign( its.w ) );
			int cell = CellOf( at ), x = cell % N + (int)way.x, z = cell / N + (int)way.y;
			var mid = Centre( cell );
			bool stopped = !Open( x, z ) || BombAt[Index( x, z )] != 0 || Stood( party, Index( x, z ) );
			if ( stopped && dot( at - mid, way ) + KickSpeed * dt >= 0f )
			{
				Bomb[i] = new Vector4( mid.x, mid.y, b.z, b.w );
				BombIs[i] = new Vector4( its.x, its.y, 0f, 0f );
				continue;
			}
			at += way * (KickSpeed * dt);
			Bomb[i] = new Vector4( at.x, at.y, b.z, b.w );
			int into = CellOf( at );
			if ( into != cell && BombAt[into] == 0 ) { BombAt[cell] = 0; BombAt[into] = i + 1; }
		}
	}

	[Rolled]
	void Parted( Party party )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			int under = (int)Walks[k].z - 1;
			if ( under < 0 ) continue;
			bool off = Bomb[under].z <= 0f || party.State[k] != Party.Alive
				|| length( new Vector2( party.At[k].x, party.At[k].z ) - new Vector2( Bomb[under].x, Bomb[under].y ) ) >= Party.Reach + BombRadius;
			if ( off ) Walks[k] = new Vector4( Walks[k].x, Walks[k].y, 0f, Walks[k].w );
		}
	}

	[Rolled]
	void Slam( Party party, int cell, float late )
	{
		float now = party.Clock;
		var mid = Centre( cell );
		Grid[cell] = new Vector4( Fallen, max( now - late, 0.001f ), NoItem, Grid[cell].w );
		int lying = BombAt[cell] - 1;
		if ( lying >= 0 )
		{
			Bomb[lying] = new Vector4( mid.x, mid.y, now, Bomb[lying].w );
			BombIs[lying] = new Vector4( BombIs[lying].x, BombIs[lying].y, 0f, 0f );
		}
		if ( late > 0.3f ) return;
		for ( int k = 0; k < party.Players; k++ )
		{
			var at = new Vector2( party.At[k].x, party.At[k].z );
			if ( party.State[k] != Party.Alive || Hands[k].w > 0f || CellOf( at ) != cell ) continue;
			float far = max( length( at ), 0.01f );
			party.Blow( k, new Vector3( -at.x / far * 4f, 5f, -at.y / far * 4f ) );
			Hands[k] = new Vector4( Hands[k].x, Hands[k].y, Hands[k].z, now );
		}
		party.Jolt( 0.22f );
		if ( now - SlamAt < 0.28f ) return;
		SlamAt = now;
		Sfx.At( Sounds.CeilingSlam, new Vector3( mid.x, party.Ground + 1f, mid.y ), 0.6f, 0.85f + 0.3f * Random.Float( Random.Hash( (uint)cell, 5u ) ) );
	}

	[Rolled]
	void Lowered( Party party )
	{
		float now = party.Clock;
		for ( int n = 0; n < Cells && Warns < Closes && Elapsed >= ClosingAt + Warns * ClosingEvery; n++ )
		{
			Warned[Spiral( Warns )] = max( now + WarnSeconds - (Elapsed - ClosingAt - Warns * ClosingEvery), 0.001f );
			Warns++;
		}
		for ( int n = 0; n < Cells && Closed < Warns && Elapsed >= ClosingAt + Closed * ClosingEvery + WarnSeconds; n++ )
		{
			Slam( party, Spiral( Closed ), Elapsed - (ClosingAt + Closed * ClosingEvery + WarnSeconds) );
			Closed++;
		}
	}

	[Rolled]
	void Burst( Party party, int i, Vector3 ear )
	{
		float now = party.Clock;
		var b = Bomb[i]; var its = BombIs[i];
		int owner = (int)floor( its.x + 0.5f ), range = (int)its.y;
		int cell = CellOf( new Vector2( b.x, b.y ) ), cx = cell % N, cz = cell / N;
		var mid = Centre( cell );
		Bomb[i] = Vector4.Zero; BombIs[i] = Vector4.Zero; Due[i] = 0f;
		if ( BombAt[cell] == i + 1 ) BombAt[cell] = 0;
		if ( owner >= 0 && owner < Party.Max ) Walks[owner] = new Vector4( max( Walks[owner].x - 1f, 0f ), Walks[owner].y, Walks[owner].z, Walks[owner].w );
		int slot = BlastNext % Blasts, broke = 0;
		BlastNext++;
		Fire[cell] = now + Burns; FireOf[cell] = slot + 1;
		var arms = Vector4.Zero;
		for ( int way = 0; way < 4; way++ )
		{
			int sx = way == 0 ? 1 : way == 1 ? -1 : 0, sz = way == 2 ? 1 : way == 3 ? -1 : 0, reached = 0;
			for ( int s = 1; s <= range; s++ )
			{
				int x = cx + sx * s, z = cz + sz * s;
				if ( !Inside( x, z ) ) break;
				int c = Index( x, z ), kind = Kind( c );
				if ( kind == Hard || kind == Fallen ) break;
				var g = Grid[c];
				Fire[c] = now + Burns; FireOf[c] = slot + 1; reached = s;
				if ( kind == Soft ) { Grid[c] = new Vector4( Empty, now, Hidden( c, party.Luck ), g.w ); broke++; break; }
				if ( g.z > 0.5f && now - g.y > Burns ) Grid[c] = new Vector4( g.x, g.y, NoItem, g.w );
			}
			if ( way == 0 ) arms.x = reached; else if ( way == 1 ) arms.y = reached; else if ( way == 2 ) arms.z = reached; else arms.w = reached;
		}
		Blast[slot] = new Vector4( mid.x, mid.y, now, owner );
		BlastArms[slot] = arms;
		var where = new Vector3( mid.x, party.Ground + 0.6f, mid.y );
		bool loud = now - LoudAt > 0.06f;
		if ( loud ) LoudAt = now;
		Sfx.At( Sounds.OfficeBlast, where, loud ? 1f : 0.35f, 1.2f - 0.05f * range + 0.06f * Random.Float( Random.Hash( (uint)slot, (uint)Round ) ) );
		if ( broke > 0 && now - ClatterAt > 0.09f )
		{
			ClatterAt = now;
			Sfx.At( Sounds.DeskDebris, where, 0.65f, 0.88f + 0.24f * Random.Float( Random.Hash( (uint)slot, 9u ) ) );
		}
		float far = length( new Vector2( ear.x, ear.y ) - mid );
		party.Jolt( ear.z > 0.5f ? clamp( 0.7f - far / 26f + 0.03f * range, 0.12f, 0.8f ) : 0.3f );
	}

	[Rolled]
	void Burnt( Party party )
	{
		float now = party.Clock;
		for ( int k = 0; k < party.Players; k++ )
		{
			var at = new Vector2( party.At[k].x, party.At[k].z );
			int cell = CellOf( at ), lit = FireOf[cell] - 1;
			if ( party.State[k] != Party.Alive || Hands[k].w > 0f || Fire[cell] <= now ) continue;
			uint h = Random.Hash( (uint)(k * 13 + 5), (uint)party.Frames );
			var from = lit >= 0 ? new Vector2( Blast[lit].x, Blast[lit].y ) : at;
			int owner = lit >= 0 ? (int)floor( Blast[lit].w + 0.5f ) : -1;
			var away = at - from;
			float far = length( away ), turn = 6.2832f * Random.Float( h );
			var thrown = (far > 0.2f ? away / far : new Vector2( sin( turn ), cos( turn ) )) * (5f + 3f * Random.Float( h + 1u ));
			party.Blow( k, new Vector3( thrown.x, 9f + 2f * Random.Float( h + 2u ), thrown.y ) );
			if ( owner >= 0 && owner != k ) party.Give( owner, 1 );
			Hands[k] = new Vector4( Hands[k].x, Hands[k].y, Hands[k].z, now );
		}
	}

	[Rolled]
	void Picked( Party party )
	{
		float now = party.Clock;
		for ( int k = 0; k < party.Players; k++ )
		{
			var at = new Vector2( party.At[k].x, party.At[k].z );
			int cell = CellOf( at );
			var g = Grid[cell];
			int item = (int)g.z;
			if ( party.State[k] != Party.Alive || Hands[k].w > 0f || item == NoItem || Solid( cell ) || Fire[cell] > now || length( at - Centre( cell ) ) > PickReach ) continue;
			var kit = Kit[k];
			if ( item == MoreBombs ) kit.x = min( kit.x + 1f, MostBombs );
			else if ( item == MoreRange ) kit.y = min( kit.y + 1f, MostRange );
			else if ( item == Faster ) kit.z = min( kit.z + 1f, MostSpeed );
			else kit.w = 1f;
			Kit[k] = kit;
			Grid[cell] = new Vector4( g.x, g.y, NoItem, g.w );
			Walks[k] = new Vector4( Walks[k].x, Walks[k].y, Walks[k].z, now );
			Sfx.At( Sounds.CratePop, new Vector3( at.x, party.Ground + 0.8f, at.y ), party.Bot[k] == 0 ? 0.85f : 0.45f, 0.9f + 0.07f * item );
		}
	}

	[Rolled]
	void Foreseen( float now )
	{
		for ( int cell = 0; cell < Cells; cell++ ) Danger[cell] = 0f;
		for ( int i = 0; i < Bombs; i++ ) Due[i] = Bomb[i].z > 0f ? Bomb[i].z : 0f;
		uint done = 0u;
		for ( int n = 0; n < Bombs; n++ )
		{
			int pick = -1;
			float soonest = 1e9f;
			for ( int i = 0; i < Bombs; i++ )
				if ( Due[i] > 0f && (done >> i & 1u) == 0u && Due[i] < soonest ) { soonest = Due[i]; pick = i; }
			if ( pick < 0 ) break;
			done |= 1u << pick;
			int cell = CellOf( new Vector2( Bomb[pick].x, Bomb[pick].y ) ), cx = cell % N, cz = cell / N, range = (int)BombIs[pick].y;
			if ( Danger[cell] <= 0f || soonest < Danger[cell] ) Danger[cell] = soonest;
			for ( int way = 0; way < 4; way++ )
			{
				int sx = way == 0 ? 1 : way == 1 ? -1 : 0, sz = way == 2 ? 1 : way == 3 ? -1 : 0;
				for ( int s = 1; s <= range; s++ )
				{
					int x = cx + sx * s, z = cz + sz * s;
					if ( !Inside( x, z ) ) break;
					int c = Index( x, z ), kind = Kind( c );
					if ( kind == Hard || kind == Fallen ) break;
					bool gone = Danger[c] > 0f && Danger[c] < soonest - 0.01f;
					if ( Danger[c] <= 0f || soonest < Danger[c] ) Danger[c] = soonest;
					if ( kind == Soft && !gone ) break;
					int other = BombAt[c] - 1;
					if ( other >= 0 && (done >> other & 1u) == 0u ) Due[other] = min( Due[other], soonest + Chain( other ) );
				}
			}
		}
		for ( int cell = 0; cell < Cells; cell++ ) if ( Fire[cell] > now ) Danger[cell] = Fire[cell];
	}

	[Rolled]
	void Rigged( Party party )
	{
		float now = party.Clock;
		int laid = 0;
		for ( int i = 0; i < Bombs; i++ )
		{
			if ( Bomb[i].z > 0f )
			{
				var lies = Centre( CellOf( new Vector2( Bomb[i].x, Bomb[i].y ) ) );
				Bomb[i] = new Vector4( lies.x, lies.y, now + max( Party.Loosens( lies ) - 0.1f, 0.03f ), Bomb[i].w );
				BombIs[i] = new Vector4( BombIs[i].x, BombIs[i].y, 0f, 0f );
				continue;
			}
			if ( laid >= Charges ) continue;
			int cell = -1;
			for ( int tries = 0; tries < 4; tries++ )
			{
				int c = (int)(Random.Hash( (uint)(i * 4 + tries), (uint)(party.Luck + Round * 131) ) % (uint)Cells);
				if ( cell < 0 && Kind( c ) == Empty && BombAt[c] == 0 ) cell = c;
			}
			if ( cell < 0 ) continue;
			var mid = Centre( cell );
			Bomb[i] = new Vector4( mid.x, mid.y, now + max( Party.Loosens( mid ) - 0.1f, 0.03f ), now );
			BombIs[i] = new Vector4( -1f, 3f, 0f, 0f );
			BombAt[cell] = i + 1;
			laid++;
		}
	}

	[Rolled]
	void Heard( Party party, Vector3 ear, float closing, bool playing, float dt )
	{
		float gain = Profile.Gain( Profile.Effects ), air = Profile.Gain( Profile.Ambience ), hiss = 0f;
		for ( int i = 0; i < Bombs; i++ )
		{
			if ( Bomb[i].z <= 0f ) continue;
			float far = ear.z > 0.5f ? length( new Vector2( Bomb[i].x, Bomb[i].y ) - new Vector2( ear.x, ear.y ) ) : 7f;
			hiss += 1f / (1f + far * far / 40f);
		}
		Hiss = mix( Hiss, clamp( hiss * 0.3f, 0f, 0.7f ), 1f - exp( -10f * dt ) );
		Vol.Loop2D( FuseVoice, Sounds.FuseHiss, max( Hiss * gain, 0.002f ), 1f + 0.25f * closing );
		bool closes = Elapsed >= ClosingAt && (playing || party.Phase == Party.Break);
		Alarm += clamp( (closes ? 1f : 0f) - Alarm, -dt * 1.5f, dt / 6f );
		Vol.Loop2D( SprinklerVoice, Sounds.SprinklerHiss, max( min( Alarm * 3f, 1f ) * 0.22f * air, 0.002f ), 1f );
		Vol.Loop2D( AlarmVoice, Sounds.FireAlarm, max( Alarm * 0.2f * air, 0.002f ), 1f );
		if ( !playing || Elapsed >= ClosingAt || Elapsed < PhoneAt ) return;
		uint h = Random.Hash( (uint)party.Frames, (uint)(party.Luck + Round) );
		var desk = Centre( (int)(h % (uint)Cells) );
		PhoneAt = Elapsed + 8f + 7f * Random.Float( h + 1u );
		Sfx.At( Sounds.OfficePhone, new Vector3( desk.x, party.Ground + 0.9f, desk.y ), 0.3f, 0.96f + 0.08f * Random.Float( h + 2u ) );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Office;
		bool coming = party.Floor == Party.Office - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Furnish( party );
		if ( !here ) return;
		float dt = min( Time.Delta, 0.05f ), now = party.Clock;
		bool playing = party.Phase == Party.Play, ending = party.Phase == Party.Break || party.Phase == Party.Fall;
		if ( playing ) Elapsed = party.Since + TestElapsed;
		float closing = clamp( (Elapsed - ClosingAt) / max( ClosingEvery * Closes, 1f ), 0f, 1f );
		Fuses = mix( Fuse, LastFuse, closing );
		var ear = Vector3.Zero;
		for ( int k = 0; k < party.Players; k++ )
			if ( party.Bot[k] == 0 && ear.z < 0.5f ) ear = new Vector3( party.At[k].x, party.At[k].z, 1f );

		if ( playing && !Tested ) { Tested = true; Staged( party ); }
		Mapped();
		if ( ending && BrokeAt <= 0f ) { BrokeAt = now; Rigged( party ); }
		if ( playing ) { Laid( party ); Kicked( party, dt ); }
		Slid( party, dt );
		Parted( party );
		if ( playing ) Lowered( party );
		for ( int i = 0; i < Bombs; i++ )
			if ( Bomb[i].z > 0f && Fire[CellOf( new Vector2( Bomb[i].x, Bomb[i].y ) )] > now ) Bomb[i] = new Vector4( Bomb[i].x, Bomb[i].y, min( Bomb[i].z, now + Chain( i ) ), Bomb[i].w );
		for ( int i = 0; i < Bombs; i++ )
			if ( Bomb[i].z > 0f && now >= Bomb[i].z ) Burst( party, i, ear );
		for ( int i = 0; i < Bombs; i++ )
			if ( Bomb[i].z > 0f && Fire[CellOf( new Vector2( Bomb[i].x, Bomb[i].y ) )] > now ) Bomb[i] = new Vector4( Bomb[i].x, Bomb[i].y, min( Bomb[i].z, now + Chain( i ) ), Bomb[i].w );
		if ( playing ) { Burnt( party ); Picked( party ); }
		Mapped();
		Foreseen( now );
		Heard( party, ear, closing, playing, dt );
		if ( playing ) party.Bounds( new Vector4( 0f, 0f, Half - 1f, 0f ), Vector4.Zero );
	}
}
