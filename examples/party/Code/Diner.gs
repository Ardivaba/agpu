using static Sandbox.Gpu.Glsl;

/// <summary>
/// The diner: every seat builds the same giant burger on its own plate, bottom bun first. The layers fall into the
/// middle of the floor from a deck that holds one of each for every seat, half of each kind first and the rest later,
/// so each wave is fought over and nobody is left without; one that lands on a seat knocks it. A seat drags one layer
/// at a time (the action, held, by a loose layer), slower than it walks; let go, or knocked, it drops it. A layer
/// brought to its own plate goes on if it is the next the burger needs, and lies loose there if not. Only the top
/// layer of a plate can be taken: stand by another's plate and hold the action for PrySeconds, in plain sight, and it
/// comes away in the hands; the work done belongs to the plate, so a thief knocked off it, or the next one, goes on
/// where it stopped, and left alone the layer settles back. The first whole burger ends the round and wins it; when the clock runs out the tallest
/// burger is first, the earlier built ahead of its equal. Party walks the seats and asks Pace, Kept and Takes;
/// DinerBots plays the bots, DinerPiece moves the layers' models, DinerFx draws the marks, all from these ledgers.
/// </summary>
[Title( "Diner" ), Category( "Party" ), Icon( "lunch_dining" ), Order( 27 )]
public sealed class Diner : GpuComponent
{
	public const int Layers = 5, Copies = Party.Max, Pieces = Layers * Copies, Events = 16;
	public const int BunBottom = 0, Patty = 1, Cheese = 2, Lettuce = 3, BunTop = 4;
	public const int Away = 0, Falling = 1, Loose = 2, Held = 3, Stacked = 4;
	public const int Landed = 1, Grabbed = 2, Dropped = 3, Placed = 4, Prying = 5, Pried = 6, Finished = 7;
	public const float Half = Party.Half, Ring = 10f, PlateRadius = 1.9f, Wide = 1.5f;
	public const float GrabReach = 1.7f, PryReach = 2.6f, PrySeconds = 3f, DragPace = 0.62f, Trails = 1.2f;
	public const float FallSeconds = 1.3f, FallFrom = 18f, DropRadius = 4.5f, FirstAt = 1.5f;
	/// <summary>The deck, in a round of sixty seconds: a kind's first half begins KindEvery seconds after the kind before it, its second half LaterBy seconds after its first, and the layers of one half fall DealEvery seconds apart.</summary>
	public const float KindEvery = 10.5f, LaterBy = 8f, DealEvery = 0.35f;
	/// <summary>A layer that lands on a seat knocks it for Thump seconds and pushes it away this fast; a dragged layer rides Lifted over the floor; loose layers lie no nearer each other than Apart and no nearer a plate's middle than Aside, and slide apart at Slides metres a second; the round's ending is sent Savour seconds after the burger that won it is whole.</summary>
	public const float Thump = 0.45f, ThumpPush = 5f, Lifted = 0.15f, Apart = 1.35f, Aside = 1.6f, Slides = 3f, Savour = 0.7f;
	/// <summary>A plate nobody pries keeps how far its top layer has been worked loose for PryHolds seconds, then loses PrySinks of it a second.</summary>
	public const float PryHolds = 1f, PrySinks = 0.25f;
	/// <summary>How high each layer stands on the one under it (metres), bottom bun first.</summary>
	public static readonly float[] Tall = { 0.6f, 0.4f, 0.1f, 0.2f, 0.75f };

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: every plate starts with this many layers on it.</summary>
	[Property] public int TestBuilt { get; set; }
	/// <summary>For pictures: with TestBuilt, each plate starts lower by a number of its own (seat 0..7: 0, 1, 2, 0, 1, 2, 0, 1).</summary>
	[Property] public bool TestUneven { get; set; }
	/// <summary>For pictures: this many layers of each kind lie loose in the middle from the start.</summary>
	[Property] public int TestLoose { get; set; }
	/// <summary>For pictures: the first this many seats start dragging the layer their burger needs next, and their action stays held.</summary>
	[Property] public int TestCarry { get; set; }
	/// <summary>For pictures: the deck deals this many times as fast (0: as it does).</summary>
	[Property] public float TestDeal { get; set; }
	/// <summary>For pictures: a plate's top layer is already worked this far loose when a seat begins to pry it (0..1).</summary>
	[Property] public float TestPry { get; set; }
	/// <summary>For pictures: with TestBuilt, these seats' plates start one layer lower (a bit a seat).</summary>
	[Property] public int TestShort { get; set; }
	/// <summary>For pictures: the round goes on after the burger that would end it is whole.</summary>
	[Property] public bool TestStay { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public int Dealt;          // layers the deck has let fall so far
	[Local] public int Finisher;       // the seat whose burger is whole (-1: nobody's yet)
	[Local] public float FinishedAt;   // Clock of that
	[Local] public bool Ended;         // the places have been sent
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Pries;          // pries begun this round
	[Local] public int Thefts;         // layers that have come away from a plate this round
	[Buffer( Pieces )] public Vector4[] Piece;      // x, z, its underside's height over the floor (metres), Away / Falling / Loose / Held / Stacked
	[Buffer( Pieces )] public Vector4[] PieceIs;    // the seat that holds it or whose plate it is on (-1: nobody's), Clock its state last changed, Clock it lands (while Falling), its heading (radians)
	[Buffer( Party.Max )] public int[] Height;      // layers on each seat's plate
	[Buffer( Party.Max )] public int[] Holds;       // the layer a seat drags + 1 (0: none)
	[Buffer( Party.Max )] public Vector4[] Pry;     // the seat whose plate it pries + 1 (0: none), how far that has come (0..1), Clock it last put a layer on its own plate, Clock its own plate was last robbed
	[Buffer( Party.Max )] public Vector4[] Hands;   // 1 while its action was held, Clock it last took a layer up, Clock it last let one go, unused
	[Buffer( Party.Max )] public int[] Rank;        // where each seat stands now, 0 the best
	[Buffer( Events )] public Vector4[] Event;      // what happened: x, z, Clock, Landed .. Finished
	[Buffer( Events )] public Vector4[] EventIs;    // the seat it was about, the layer (its index), the other seat (-1: none), the layer's kind
	[Buffer( Party.Max )] public float[] Loosened;  // how far the top layer of its plate has been worked loose (0..1); while a seat pries it, that seat's Pry.y is this
	[Buffer( Party.Max )] public float[] PriedAt;   // Clock its plate was last pried at
	[Buffer( Party.Max )] public float[] Built;     // Clock the layer now on top of its plate was put there (0: the plate is bare)

	public static int KindOf( int piece ) => piece / Copies;
	public static int CopyOf( int piece ) => piece % Copies;
	/// <summary>Seat k's plate: eight places on one ring, opposite seats first, so every plate is as far from the middle.</summary>
	public static Vector2 Plate( int k )
	{
		int eighth = k == 0 ? 0 : k == 1 ? 4 : k == 2 ? 2 : k == 3 ? 6 : k == 4 ? 1 : k == 5 ? 5 : k == 6 ? 3 : 7;
		float turn = 0.7853982f * eighth + 0.3926991f;
		return new Vector2( sin( turn ), cos( turn ) ) * Ring;
	}
	public static Vector2 SpawnAt( int k ) => Plate( k ) * ((Ring - 2.6f) / Ring);
	/// <summary>How high the top of a plate's burger of this many layers stands over the floor.</summary>
	public static float Stood( int layers )
	{
		float high = 0f;
		for ( int c = 0; c < Layers; c++ ) if ( c < layers ) high += Tall[c];
		return high;
	}
	/// <summary>The second of a sixty second round at which the deck lets a layer fall, among this many seats: a kind's first half (its low copies), then its second.</summary>
	public static float Due( int piece, int players )
	{
		int first = (players + 1) / 2, copy = CopyOf( piece );
		return FirstAt + KindOf( piece ) * KindEvery + (copy >= first ? LaterBy + (copy - first) * DealEvery : copy * DealEvery);
	}

	/// <summary>The layer on top of seat k's plate (-1: the plate is bare).</summary>
	public int TopOf( int k )
	{
		int top = -1;
		if ( Height[k] <= 0 ) return top;
		for ( int j = 0; j < Copies; j++ )
		{
			int i = (Height[k] - 1) * Copies + j;
			if ( (int)Piece[i].w == Stacked && (int)PieceIs[i].x == k ) top = i;
		}
		return top;
	}
	/// <summary>The loose layer nearest a point within reach (-1: none).</summary>
	public int Near( Vector2 at, float reach )
	{
		int found = -1;
		float least = reach;
		for ( int i = 0; i < Pieces; i++ )
		{
			if ( (int)Piece[i].w != Loose ) continue;
			float far = length( new Vector2( Piece[i].x, Piece[i].y ) - at );
			if ( far < least ) { least = far; found = i; }
		}
		return found;
	}
	/// <summary>The seat whose plate, with a layer on it, seat k stands by (-1: none); never its own.</summary>
	public int Beside( int k, Vector2 at )
	{
		int found = -1;
		float least = PryReach;
		for ( int j = 0; j < Party.Max; j++ )
		{
			if ( j == k || Height[j] <= 0 ) continue;
			float far = length( Plate( j ) - at );
			if ( far < least ) { least = far; found = j; }
		}
		return found;
	}
	/// <summary>Whether seat k's action, pressed now, is for a layer (to take one up, to hold on to one, to pry one loose) and not for a dash.</summary>
	public bool Takes( int k )
	{
		var party = Scene.First<Party>();
		if ( !Set || !party.IsValid() || party.Phase != Party.Play ) return false;
		var at = new Vector2( party.At[k].x, party.At[k].z );
		return Holds[k] != 0 || Near( at, GrabReach ) >= 0 || Beside( k, at ) >= 0;
	}
	public float Pace( int k ) => Holds[k] != 0 ? DragPace : 1f;
	/// <summary>Where the walls let a body be that wants to be at `to`.</summary>
	public Vector2 Kept( Vector2 to, int k )
	{
		float wall = Half - Party.Reach;
		return new Vector2( clamp( to.x, -wall, wall ), clamp( to.y, -wall, wall ) );
	}

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static Vector2 Lies( Vector4 piece ) => new Vector2( piece.x, piece.y );
	/// <summary>Where the walls let a layer lie.</summary>
	static Vector2 Within( Vector2 at ) { float room = Half - Wide * 0.5f - 0.1f; return new Vector2( clamp( at.x, -room, room ), clamp( at.y, -room, room ) ); }
	/// <summary>Whether seat k's action is held: its keys' or its bot's, or a test's.</summary>
	bool Acts( Party party, int k ) => party.Wish[k].z > 0.5f || k < TestCarry;
	/// <summary>How many layers TestBuilt puts on seat k's plate.</summary>
	int Staged( int k ) => clamp( TestBuilt - (TestUneven ? k % 3 : 0) - (TestShort >> k & 1), 0, Layers );

	void Told( int what, Vector2 at, int seat, int piece, int other, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, piece, other, KindOf( piece ) );
	}

	/// <summary>Where a layer comes down: of a few places in the middle drawn by the match's luck, the one with the most room around it.</summary>
	[Rolled]
	Vector2 Spot( Party party, int piece )
	{
		var best = Vector2.Zero;
		float most = -1f;
		for ( int t = 0; t < 4; t++ )
		{
			uint h = Random.Hash( (uint)(party.Luck + piece * 31 + t * 977), (uint)(Round * 131 + 11) );
			float turn = 6.2831853f * Random.Float( h ), reach = DropRadius * sqrt( Random.Float( h + 1u ) ), room = 1e9f;
			var at = new Vector2( sin( turn ), cos( turn ) ) * reach;
			for ( int i = 0; i < Pieces; i++ )
			{
				int state = (int)Piece[i].w;
				if ( i == piece || (state != Falling && state != Loose) ) continue;
				room = min( room, length( Lies( Piece[i] ) - at ) );
			}
			if ( room > most ) { most = room; best = at; }
		}
		return best;
	}

	[Rolled]
	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Dealt = 0; Finisher = -1; FinishedAt = 0f; Ended = false; EventNext = 0; Pries = 0; Thefts = 0;
		for ( int i = 0; i < Pieces; i++ ) { Piece[i] = Vector4.Zero; PieceIs[i] = new Vector4( -1f, 0f, 0f, 0f ); }
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		for ( int k = 0; k < Party.Max; k++ ) { Height[k] = 0; Holds[k] = 0; Pry[k] = Vector4.Zero; Hands[k] = Vector4.Zero; Rank[k] = k; Built[k] = 0f; Loosened[k] = 0f; PriedAt[k] = 0f; }
		for ( int k = 0; k < party.Players; k++ )
		{
			var plate = Plate( k );
			int built = Staged( k );
			for ( int c = 0; c < Layers; c++ )
			{
				if ( c >= built ) continue;
				Piece[c * Copies + k] = new Vector4( plate.x, plate.y, Stood( c ), Stacked );
				PieceIs[c * Copies + k] = new Vector4( k, 0f, 0f, 0f );
			}
			Height[k] = built; Built[k] = built > 0 ? 1e-3f : 0f;
			if ( k >= TestCarry || built >= Layers ) continue;
			var behind = SpawnAt( k ) * (1f + Trails / (Ring - 2.6f));
			Piece[built * Copies + k] = new Vector4( behind.x, behind.y, Lifted, Held );
			PieceIs[built * Copies + k] = new Vector4( k, 0f, 0f, atan( -behind.x, -behind.y ) );
			Holds[k] = built * Copies + k + 1; Hands[k] = new Vector4( 1f, 0f, 0f, 0f );
		}
		for ( int c = 0; c < Layers; c++ )
		{
			int lying = 0;
			for ( int j = 0; j < party.Players; j++ )
			{
				int i = c * Copies + j;
				if ( lying >= TestLoose || (int)Piece[i].w != Away ) continue;
				var at = Spot( party, i );
				Piece[i] = new Vector4( at.x, at.y, 0f, Loose );
				PieceIs[i] = new Vector4( -1f, 0f, 0f, 0.7853982f * (i % 8) );
				lying++; Dealt++;
			}
		}
	}

	/// <summary>The deck: a layer whose second has come begins to fall on its place in the middle. One whose fall would be long over (a test's late start) lies there already.</summary>
	[Rolled]
	void Deal( Party party, float now, float pace )
	{
		for ( int i = 0; i < Pieces; i++ )
		{
			if ( (int)Piece[i].w != Away || CopyOf( i ) >= party.Players ) continue;
			float late = Elapsed - Due( i, party.Players ) * pace;
			if ( late < 0f ) continue;
			var at = Spot( party, i );
			float turn = 6.2831853f * Random.Float( Random.Hash( (uint)(i + 3), (uint)(Round * 17 + party.Luck) ) );
			bool down = late >= FallSeconds;
			Dealt++;
			Piece[i] = new Vector4( at.x, at.y, down ? 0f : FallFrom, down ? Loose : Falling );
			PieceIs[i] = new Vector4( -1f, now, now + max( FallSeconds - late, 0f ), turn );
		}
	}

	/// <summary>The layers in the air come down, faster and faster; one that lands knocks whoever stands under it away.</summary>
	[Rolled]
	void Fall( Party party, float now, bool playing )
	{
		for ( int i = 0; i < Pieces; i++ )
		{
			if ( (int)Piece[i].w != Falling ) continue;
			var at = Lies( Piece[i] );
			float left = PieceIs[i].z - now, u = clamp( 1f - left / FallSeconds, 0f, 1f );
			if ( left > 0f ) { Piece[i] = new Vector4( at.x, at.y, FallFrom * (1f - u * u), Falling ); continue; }
			Piece[i] = new Vector4( at.x, at.y, 0f, Loose );
			PieceIs[i] = new Vector4( -1f, now, PieceIs[i].z, PieceIs[i].w );
			Told( Landed, at, -1, i, -1, now );
			if ( !playing ) continue;
			for ( int k = 0; k < party.Players; k++ )
			{
				var off = Flat( party.At[k] ) - at;
				float far = length( off );
				if ( party.State[k] != Party.Alive || far >= Wide * 0.5f + Party.Reach ) continue;
				var away = far > 0.05f ? off / far : new Vector2( sin( PieceIs[i].w ), cos( PieceIs[i].w ) );
				party.Stun( k, Thump ); party.Shove( k, new Vector3( away.x * ThumpPush, 0f, away.y * ThumpPush ) );
				if ( party.Bot[k] == 0 ) party.Jolt( 0.45f );
			}
		}
	}

	/// <summary>Whether a loose layer is seat k's to take up now: no other seat with free hands and its action held stands nearer it.</summary>
	[Rolled]
	bool Mine( Party party, int k, int piece, Vector2 at )
	{
		var lies = Lies( Piece[piece] );
		float mine = length( lies - at );
		bool free = true;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( j == k || party.State[j] != Party.Alive || party.Stunned[j] > 0f || Holds[j] != 0 || (int)Pry[j].x != 0 || !Acts( party, j ) ) continue;
			float theirs = length( lies - Flat( party.At[j] ) );
			if ( theirs < mine || (theirs == mine && j < k) ) free = false;
		}
		return free;
	}

	/// <summary>The top layer of a plate comes away into seat k's hands; whoever else was prying there begins on the layer under it.</summary>
	[Rolled]
	void Robs( Party party, int k, int from, float now )
	{
		int top = TopOf( from );
		if ( top < 0 ) return;
		var plate = Plate( from ); var at = Flat( party.At[k] );
		Height[from] = Height[from] - 1;
		Piece[top] = new Vector4( plate.x, plate.y, Lifted, Held );
		PieceIs[top] = new Vector4( k, now, 0f, atan( at.x - plate.x, at.y - plate.y ) );
		Holds[k] = top + 1; Thefts++; Loosened[from] = 0f;
		Hands[k] = new Vector4( Hands[k].x, now, Hands[k].z, 0f );
		Pry[k] = new Vector4( 0f, 0f, Pry[k].z, Pry[k].w );
		int under = TopOf( from );
		Built[from] = under >= 0 ? max( PieceIs[under].y, 1e-3f ) : 0f;
		Pry[from] = new Vector4( Pry[from].x, Pry[from].y, Pry[from].z, now );
		for ( int j = 0; j < party.Players; j++ ) if ( j != k && (int)Pry[j].x == from + 1 ) Pry[j] = new Vector4( 0f, 0f, Pry[j].z, Pry[j].w );
		Told( Pried, plate, k, top, from, now );
		if ( party.Bot[k] == 0 || party.Bot[from] == 0 ) party.Jolt( 0.3f );
	}

	/// <summary>
	/// What each seat's hands do, the seats taken in another order every tick: a layer is let go when the action is, or
	/// when its seat is knocked; with the action held and the hands free a seat takes up the loose layer in its reach,
	/// or failing one pries at the plate it stands by (Worked moves that along); a dragged layer that reaches its seat's own plate goes on if it
	/// is the next the burger needs.
	/// </summary>
	[Rolled]
	void Handle( Party party, float now, float dt )
	{
		int first = party.Frames % party.Players;
		for ( int n = 0; n < party.Players; n++ )
		{
			int k = (first + n) % party.Players, piece = Holds[k] - 1, prying = (int)Pry[k].x - 1;
			var at = Flat( party.At[k] );
			bool pressed = Acts( party, k ), held = pressed && party.State[k] == Party.Alive && party.Stunned[k] <= 0f;
			float took = Hands[k].y, let = Hands[k].z;
			if ( piece >= 0 && !held )
			{
				Piece[piece] = new Vector4( Piece[piece].x, Piece[piece].y, 0f, Loose );
				PieceIs[piece] = new Vector4( -1f, now, 0f, PieceIs[piece].w );
				Told( Dropped, Lies( Piece[piece] ), k, piece, -1, now );
				Holds[k] = 0; piece = -1; let = now;
			}
			int by = held && piece < 0 ? Beside( k, at ) : -1;
			int near = held && piece < 0 && !(prying >= 0 && by == prying) ? Near( at, GrabReach ) : -1;
			if ( near >= 0 )
			{
				prying = -1;
				if ( Mine( party, k, near, at ) )
				{
					var lies = Lies( Piece[near] );
					Piece[near] = new Vector4( lies.x, lies.y, Lifted, Held );
					PieceIs[near] = new Vector4( k, now, 0f, atan( at.x - lies.x, at.y - lies.y ) );
					Holds[k] = near + 1; piece = near; took = now;
					Told( Grabbed, lies, k, near, -1, now );
				}
			}
			else if ( by >= 0 && by != prying )
			{
				prying = by; Pries++;
				Loosened[by] = max( Loosened[by], clamp( TestPry, 0f, 0.95f ) );
				Told( Prying, Plate( by ), k, TopOf( by ), by, now );
			}
			else if ( by < 0 ) prying = -1;
			float put = Pry[k].z;
			if ( piece >= 0 && Height[k] < Layers && KindOf( piece ) == Height[k] && length( Plate( k ) - at ) < PlateRadius )
			{
				var plate = Plate( k );
				float turn = (Random.Float( Random.Hash( (uint)piece, (uint)(Round * 7 + k) ) ) - 0.5f) * 0.5f;
				Piece[piece] = new Vector4( plate.x, plate.y, Stood( Height[k] ), Stacked );
				PieceIs[piece] = new Vector4( k, now, 0f, turn );
				Height[k] = Height[k] + 1; Holds[k] = 0; Built[k] = now; Loosened[k] = 0f; put = now; let = now;
				Told( Placed, plate, k, piece, -1, now );
				if ( party.Bot[k] == 0 ) party.Jolt( 0.2f );
				if ( Height[k] >= Layers && Finisher < 0 )
				{
					Finisher = k; FinishedAt = now;
					Told( Finished, plate, k, piece, -1, now );
					party.Jolt( 0.6f );
				}
			}
			Hands[k] = new Vector4( pressed ? 1f : 0f, took, let, 0f );
			Pry[k] = new Vector4( prying + 1, prying >= 0 ? Loosened[prying] : 0f, put, Pry[k].w );
		}
	}

	/// <summary>
	/// The plates' top layers: one that is pried works loose at the same pace however many pry it, and at 1 comes away
	/// into the hands of the nearest of them; one left alone holds for a moment and then settles back; a bare plate has
	/// nothing to loosen. Each prying seat's Pry.y is its plate's.
	/// </summary>
	[Rolled]
	void Worked( Party party, float now, float dt )
	{
		for ( int j = 0; j < party.Players; j++ )
		{
			int thief = -1;
			float least = 1e9f;
			for ( int k = 0; k < party.Players; k++ )
			{
				float far = length( Plate( j ) - Flat( party.At[k] ) );
				if ( (int)Pry[k].x != j + 1 || far >= least ) continue;
				least = far; thief = k;
			}
			if ( Height[j] <= 0 ) Loosened[j] = 0f;
			else if ( thief >= 0 ) { Loosened[j] = Loosened[j] + dt / PrySeconds; PriedAt[j] = now; }
			else if ( now - PriedAt[j] >= PryHolds ) Loosened[j] = max( Loosened[j] - PrySinks * dt, 0f );
			if ( thief >= 0 && Loosened[j] >= 1f ) Robs( party, thief, j, now );
			for ( int k = 0; k < party.Players; k++ ) if ( (int)Pry[k].x == j + 1 ) Pry[k] = new Vector4( Pry[k].x, Loosened[j], Pry[k].z, Pry[k].w );
		}
	}

	/// <summary>A dragged layer trails behind its seat as on a rope, turned toward it.</summary>
	[Rolled]
	void Trail( Party party, float dt )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			int piece = Holds[k] - 1;
			if ( piece < 0 ) continue;
			var at = Flat( party.At[k] ); var lies = Lies( Piece[piece] );
			var off = lies - at;
			float far = length( off ), facing = party.At[k].w;
			var back = far > 0.05f ? off / far : new Vector2( -sin( facing ), -cos( facing ) );
			lies = Within( mix( lies, at + back * clamp( far, Trails * 0.6f, Trails ), 1f - exp( -16f * dt ) ) );
			Piece[piece] = new Vector4( lies.x, lies.y, Lifted, Held );
			PieceIs[piece] = new Vector4( k, PieceIs[piece].y, 0f, atan( -back.x, -back.y ) );
		}
	}

	/// <summary>Loose layers slide off each other and off the plates, so that each can be told from the next and none lies as if it were on a burger.</summary>
	[Rolled]
	void Spread( Party party, float dt )
	{
		for ( int i = 0; i < Pieces; i++ )
		{
			if ( (int)Piece[i].w != Loose ) continue;
			var lies = Lies( Piece[i] ); var push = Vector2.Zero;
			for ( int j = 0; j < Pieces; j++ )
			{
				if ( j == i || (int)Piece[j].w != Loose ) continue;
				var off = lies - Lies( Piece[j] );
				float far = length( off );
				if ( far < Apart ) push += (far > 0.01f ? off / far : new Vector2( sin( i * 2.4f ), cos( i * 2.4f ) )) * (Apart - far);
			}
			for ( int k = 0; k < party.Players; k++ )
			{
				var off = lies - Plate( k );
				float far = length( off );
				if ( far < Aside ) push += (far > 0.01f ? off / far : new Vector2( sin( i * 2.4f ), cos( i * 2.4f ) )) * (Aside - far);
			}
			float hard = length( push );
			if ( hard < 1e-3f ) continue;
			lies = Within( lies + push * (min( hard * 6f, Slides ) * dt / hard) );
			Piece[i] = new Vector4( lies.x, lies.y, 0f, Loose );
		}
	}

	/// <summary>Where each seat stands: the whole burger first, then the taller, of two as tall the one whose top layer went on earlier.</summary>
	[Rolled]
	void Ranked( Party party )
	{
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || k == Finisher ) continue;
				if ( j == Finisher || Height[j] > Height[k] || (Height[j] == Height[k] && (Built[j] < Built[k] || (Built[j] == Built[k] && j < k))) ) ahead++;
			}
			Rank[k] = k < party.Players ? ahead : k;
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Diner;
		bool coming = party.Floor == Party.Diner - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool live = party.Phase == Party.Play && !Ended, playing = live && Finisher < 0;
		if ( party.Phase == Party.Play ) Elapsed = party.Since + TestElapsed;
		float left = max( party.RoundSeconds - Elapsed, 0f );
		if ( playing )
		{
			Deal( party, now, party.RoundSeconds / 60f / (TestDeal > 0f ? TestDeal : 1f) );
			Handle( party, now, dt );
			Worked( party, now, dt );
			Spread( party, dt );
			party.Bounds( new Vector4( 0f, 0f, Half - 1f, 0f ), Vector4.Zero );
		}
		if ( party.Phase == Party.Play || party.Phase == Party.Break )
		{
			Fall( party, now, playing );
			Trail( party, dt );
		}
		Ranked( party );
		if ( !live || (left >= 0.12f && (Finisher < 0 || TestStay || now - FinishedAt < Savour)) ) return;
		Ended = true;
		for ( int k = 0; k < party.Players; k++ ) party.Placed( k, Rank[k] + 1 );
		party.Finish();
	}
}
