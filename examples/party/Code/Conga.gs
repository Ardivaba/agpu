using static Sandbox.Gpu.Glsl;

/// <summary>
/// The conga: a dance floor full of party guests, and every seat leads a conga line. A guest who dances alone joins
/// the line of the first seat to walk into them, at its tail, and from then on follows the one ahead. A seat that
/// dashes through another seat's line cuts it there: the guest it went through and everyone behind them leave that
/// line and join the tail of the dasher's. The front of a line holds on: only its back half can be cut loose. After a
/// cut neither line, the robber's nor what is left of the robbed one, can be cut for a moment. A conga has to keep
/// moving: a line whose leader dawdles loses its last guest, again and again, who strolls off to dance alone elsewhere.
/// Nobody is ever out: when the round's time is up the longest line wins, and between equal lines the one that has
/// held more guests for longer. A long line is slow to lead and hard to hide, so the seat ahead is always the one
/// to rob. Guests come onto the floor in waves; the music gets faster all round long, and in the last seconds the
/// lines hold tighter (only the back third comes loose) but are safe for half as long.
/// Party walks the seats (asking Kept and Pace); CongaGuests moves the guests' bodies, CongaBots plays the bots,
/// CongaFx draws the marks, CongaSound plays the sounds, all from these ledgers.
/// </summary>
[Title( "Conga" ), Category( "Party" ), Icon( "groups" ), Order( 45 )]
public sealed class Conga : GpuComponent
{
	public const int Guests = 32, Waves = 3, Events = 32;
	public const int Came = 1, Joined = 2, Cut = 3, Led = 4, Final = 5, Won = 6, Left = 7;
	/// <summary>The dance floor is Wide metres to either side of its middle and Deep to the front and back; a seat is Body metres in radius.</summary>
	public const float Wide = 11f, Deep = 7.5f, Body = 0.35f;
	/// <summary>A guest who dances alone joins a seat that comes within Takes metres; a dashing seat cuts a line at a guest it comes within Cuts metres of; a guest keeps Gap metres behind the one ahead and runs at up to Runs metres a second to get there.</summary>
	public const float Takes = 0.9f, Cuts = 0.85f, Gap = 0.95f, Runs = 13f;
	/// <summary>After a cut both lines are safe for Safe seconds (SafeLate in the round's last LastSeconds); only the back Share of a line can be cut loose (ShareLate in those last seconds), never less than its last guest; nobody can be robbed in the round's first Opens seconds.</summary>
	public const float Safe = 4f, SafeLate = 2f, Share = 0.6f, ShareLate = 0.4f, LastSeconds = 12f, Opens = 3f;
	/// <summary>A seat walks Drag slower for every guest in its line, never more than DragMost slower; everyone walks Quickens faster by the round's end.</summary>
	public const float Drag = 0.012f, DragMost = 0.25f, Quickens = 0.25f;
	/// <summary>A leader slower than Slow metres a second for Bores seconds loses its last guest, and another every Sheds seconds while it dawdles on; the guest strolls off at Strolls metres a second and cannot be taken for Wanders seconds.</summary>
	public const float Slow = 2.5f, Bores = 1.5f, Sheds = 0.7f, Strolls = 5f, Wanders = 1.2f;

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: every guest is on the floor from the start and seat k leads TestLine of them already.</summary>
	[Property] public int TestLine { get; set; }
	/// <summary>For pictures: nobody can be robbed.</summary>
	[Property] public bool TestSpare { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public int Wave;           // waves of guests that have come
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Robberies;      // lines cut this round
	[Local] public int Leader;         // the seat with the longest line (-1: nobody leads one)
	[Local] public bool Late;          // the round's last seconds have begun
	[Local] public bool Ranked;        // the seats were placed when the round ran out of time
	[Buffer( Guests )] public Vector4[] Guest;      // where it is (x, z), the way it faces (radians, 0 = +Z), how fast it moves (metres a second)
	[Buffer( Guests )] public Vector4[] GuestIs;    // the seat whose line it is in + 1 (0: it dances alone), its place in that line (0: right behind the seat), Clock until which it cannot be taken, 1 once it is on the floor
	[Buffer( Party.Max * Guests )] public int[] Slot;   // the guest at each place of each seat's line (-1: none)
	[Buffer( Party.Max )] public Vector4[] Line;    // guests in its line, the most it has had, guests it has taken from others, guests taken from it
	[Buffer( Guests )] public Vector4[] Stroll;     // where a guest who left a line is going (x, z), 1 while it is on its way, unused
	[Buffer( Party.Max )] public Vector4[] Idle;    // seconds it has dawdled with a line, Clock it last lost a guest that way, unused, unused
	[Buffer( Party.Max )] public Vector4[] Held;    // guests times seconds it has led them, Clock of its last cut, Clock it was last robbed, the seat that robbed it + 1
	[Buffer( Events )] public Vector4[] Event;      // what happened: x, z, Clock, Came .. Won
	[Buffer( Events )] public Vector4[] EventIs;    // the seat it was about (-1: none), the guest (-1: none), the other seat (who was robbed; -1: nobody), how many

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	public static Vector2 SpawnAt( int k ) { int place = ((k & 1) << 2) | (k & 2) | ((k >> 2) & 1); float turn = 0.7853982f * place + 0.3926991f; return new Vector2( sin( turn ) * 9.5f, cos( turn ) * 6.2f ); }
	/// <summary>The round's second at which wave w of guests comes, and how many guests have come once it has.</summary>
	public static float ComesAt( int w ) => w == 0 ? 0f : w == 1 ? 9f : 20f;
	public static int ComeBy( int w ) => w == 0 ? 12 : w == 1 ? 22 : Guests;
	/// <summary>Where guest g first dances: scattered over the floor's middle, each wave a little further out.</summary>
	public Vector2 StandAt( int g, int luck )
	{
		uint h = Random.Hash( (uint)(g * 37 + 11), (uint)(Round * 7 + luck) );
		float turn = 6.2831855f * (g * 0.381966f + 0.2f * Random.Float( h )), far = 0.25f + 0.6f * sqrt( Random.Float( h + 1u ) );
		return new Vector2( sin( turn ) * (Wide - 2.5f) * far, cos( turn ) * (Deep - 2f) * far );
	}
	/// <summary>How many guests seat k leads.</summary>
	public int Count( int k ) => (int)floor( Line[k].x + 0.5f );
	/// <summary>How fast seat k walks beside the usual: slower with a long line, faster as the round goes on.</summary>
	public float Pace( int k ) => (1f - min( Line[k].x * Drag, DragMost )) * (1f + Quickens * clamp( Elapsed / 60f, 0f, 1f ));
	/// <summary>Where the floor's edge keeps a seat that would stand at a spot.</summary>
	public Vector2 Kept( Vector2 at, int k ) => new Vector2( clamp( at.x, -Wide + Body, Wide - Body ), clamp( at.y, -Deep + Body, Deep - Body ) );
	/// <summary>The first place of seat j's line that can be cut loose: the places before it hold on.</summary>
	public int Front( int j ) { int n = Count( j ); return n - max( 1, (int)floor( n * (Late ? ShareLate : Share) + 0.5f ) ); }
	/// <summary>Whether guest g can be taken out of the line it is in now.</summary>
	public bool Loose( int g, float now ) => GuestIs[g].w > 0.5f && now >= GuestIs[g].z && (GuestIs[g].x < 0.5f || GuestIs[g].y >= Front( (int)floor( GuestIs[g].x + 0.5f ) - 1 ) - 0.5f);

	void Told( int what, Vector2 at, int seat, int guest, int other, float much, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, guest, other, much );
	}

	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Wave = 0; EventNext = 0; Robberies = 0; Leader = -1; Late = false; Ranked = false;
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		for ( int k = 0; k < Party.Max; k++ ) { Line[k] = Vector4.Zero; Idle[k] = new Vector4( 0f, -100f, 0f, 0f ); Held[k] = new Vector4( 0f, -100f, -100f, 0f ); }
		for ( int s = 0; s < Party.Max * Guests; s++ ) Slot[s] = -1;
		for ( int g = 0; g < Guests; g++ )
		{
			var stand = StandAt( g, party.Luck );
			Guest[g] = new Vector4( stand.x, stand.y, 0f, 0f );
			GuestIs[g] = Vector4.Zero; Stroll[g] = Vector4.Zero;
		}
		if ( TestLine <= 0 ) return;
		Wave = Waves;
		for ( int g = 0; g < Guests; g++ )
		{
			int k = g % max( party.Players, 1 ), place = g / max( party.Players, 1 );
			bool led = place < TestLine;
			var head = SpawnAt( k );
			if ( led ) Guest[g] = new Vector4( head.x * (1f - 0.09f * (place + 1)), head.y * (1f - 0.09f * (place + 1)), 0f, 0f );
			GuestIs[g] = new Vector4( led ? k + 1 : 0, led ? place : 0, 0f, 1f );
			if ( led ) { Slot[k * Guests + place] = g; Line[k] = new Vector4( place + 1, place + 1, 0f, 0f ); }
		}
	}

	/// <summary>The waves of guests that come onto the floor.</summary>
	void Comes( Party party, float now )
	{
		if ( Wave >= Waves || Elapsed < ComesAt( Wave ) ) return;
		int from = Wave == 0 ? 0 : ComeBy( Wave - 1 ), to = ComeBy( Wave );
		for ( int g = from; g < to; g++ ) GuestIs[g] = new Vector4( 0f, 0f, now + 0.4f, 1f );
		Told( Came, Vector2.Zero, -1, -1, -1, to - from, now );
		Wave++;
	}

	/// <summary>Guests who dance alone join the line of a seat that walks into them.</summary>
	[Rolled]
	void Joins( Party party, float now )
	{
		for ( int g = 0; g < Guests; g++ )
		{
			var its = GuestIs[g];
			if ( its.w < 0.5f || its.x > 0.5f || now < its.z ) continue;
			var at = new Vector2( Guest[g].x, Guest[g].y );
			int taker = -1; float near = Takes;
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( party.State[k] != Party.Alive || party.Stunned[k] > 0f ) continue;
				float far = length( Flat( party.At[k] ) - at );
				if ( far < near ) { near = far; taker = k; }
			}
			if ( taker < 0 ) continue;
			int place = Count( taker );
			GuestIs[g] = new Vector4( taker + 1, place, now + 0.5f, 1f ); Stroll[g] = Vector4.Zero;
			Slot[taker * Guests + place] = g;
			Line[taker] = new Vector4( place + 1, max( Line[taker].y, place + 1 ), Line[taker].z, Line[taker].w );
			Told( Joined, at, taker, g, -1, place + 1, now );
		}
	}

	/// <summary>A dashing seat cuts every line it goes through: the guest it reached and all behind them join its own tail.</summary>
	[Rolled]
	void Robs( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || party.Dash[k] <= 0f ) continue;
			var at = Flat( party.At[k] );
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k ) continue;
				int theirs = Count( j ), cut = -1;
				for ( int p = 0; p < theirs; p++ )
				{
					int g = Slot[j * Guests + p];
					if ( cut >= 0 || g < 0 || !Loose( g, now ) ) continue;
					if ( length( new Vector2( Guest[g].x, Guest[g].y ) - at ) < Cuts ) cut = p;
				}
				if ( cut < 0 ) continue;
				int mine = Count( k ), taken = theirs - cut;
				float safe = now + (Late ? SafeLate : Safe);
				for ( int p = cut; p < theirs; p++ )
				{
					int g = Slot[j * Guests + p];
					Slot[j * Guests + p] = -1;
					if ( g < 0 ) continue;
					int place = mine + p - cut;
					Slot[k * Guests + place] = g;
					GuestIs[g] = new Vector4( k + 1, place, safe, 1f );
				}
				for ( int p = 0; p < cut; p++ ) { int g = Slot[j * Guests + p]; if ( g >= 0 ) GuestIs[g] = new Vector4( GuestIs[g].x, GuestIs[g].y, safe, 1f ); }
				for ( int p = 0; p < mine; p++ ) { int g = Slot[k * Guests + p]; if ( g >= 0 ) GuestIs[g] = new Vector4( GuestIs[g].x, GuestIs[g].y, safe, 1f ); }
				Line[j] = new Vector4( cut, Line[j].y, Line[j].z, Line[j].w + taken );
				Line[k] = new Vector4( mine + taken, max( Line[k].y, mine + taken ), Line[k].z + taken, Line[k].w );
				Held[k] = new Vector4( Held[k].x, now, Held[k].z, Held[k].w );
				Held[j] = new Vector4( Held[j].x, Held[j].y, now, k + 1 );
				Robberies++;
				Told( Cut, at, k, Slot[k * Guests + mine], j, taken, now );
				party.Jolt( (party.Bot[k] == 0 || party.Bot[j] == 0 ? 0.35f : 0.15f) + 0.04f * taken );
			}
		}
	}

	/// <summary>Every line's guests follow the one ahead of them.</summary>
	[Rolled]
	void Follows( Party party, float dt )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			int mine = Count( k );
			var ahead = Flat( party.At[k] );
			for ( int p = 0; p < mine; p++ )
			{
				int g = Slot[k * Guests + p];
				if ( g < 0 ) continue;
				var at = new Vector2( Guest[g].x, Guest[g].y );
				var off = ahead - at;
				float far = length( off ), moved = clamp( far - Gap, 0f, Runs * dt );
				float facing = Guest[g].z;
				if ( far > 1e-3f )
				{
					at += off / far * moved;
					float want = atan( off.x, off.y ), turn = want - facing;
					turn -= 6.2832f * floor( (turn + 3.1416f) / 6.2832f );
					facing += clamp( turn, -12f * dt, 12f * dt );
				}
				Guest[g] = new Vector4( at.x, at.y, facing, mix( Guest[g].w, moved / dt, 1f - exp( -10f * dt ) ) );
				ahead = at;
			}
		}
		for ( int g = 0; g < Guests; g++ )
		{
			if ( GuestIs[g].x > 0.5f ) continue;
			var at = new Vector2( Guest[g].x, Guest[g].y ); var off = new Vector2( Stroll[g].x, Stroll[g].y ) - at;
			float far = length( off );
			if ( Stroll[g].z < 0.5f || far < 0.3f ) { Stroll[g] = Vector4.Zero; Guest[g] = new Vector4( at.x, at.y, Guest[g].z, 0f ); continue; }
			at += off / far * min( far, Strolls * dt );
			Guest[g] = new Vector4( at.x, at.y, atan( off.x, off.y ), Strolls );
		}
	}

	/// <summary>A line whose leader dawdles loses its last guest, who strolls off to the emptier side of the floor.</summary>
	[Rolled]
	void Bored( Party party, float dt, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			int mine = Count( k );
			var idle = Idle[k];
			bool slow = mine > 0 && party.State[k] == Party.Alive && party.Stunned[k] <= 0f && length( Flat( party.Go[k] ) ) < Slow;
			idle.x = slow ? idle.x + dt : max( idle.x - 2f * dt, 0f );
			if ( !slow || idle.x < Bores || now - idle.y < Sheds ) { Idle[k] = idle; continue; }
			int g = Slot[k * Guests + mine - 1];
			Idle[k] = new Vector4( idle.x, now, 0f, 0f );
			if ( g < 0 ) continue;
			var here = Flat( party.At[k] );
			uint h = Random.Hash( (uint)(g * 13 + EventNext), (uint)(Round * 5 + k) );
			var one = new Vector2( (Random.Float( h ) * 2f - 1f) * (Wide - 2f), (Random.Float( h + 1u ) * 2f - 1f) * (Deep - 2f) );
			var two = new Vector2( (Random.Float( h + 2u ) * 2f - 1f) * (Wide - 2f), (Random.Float( h + 3u ) * 2f - 1f) * (Deep - 2f) );
			var to = length( one - here ) > length( two - here ) ? one : two;
			Slot[k * Guests + mine - 1] = -1;
			GuestIs[g] = new Vector4( 0f, 0f, now + Wanders, 1f );
			Stroll[g] = new Vector4( to.x, to.y, 1f, 0f );
			Line[k] = new Vector4( mine - 1, Line[k].y, Line[k].z, Line[k].w );
			Told( Left, new Vector2( Guest[g].x, Guest[g].y ), k, g, -1, mine - 1, now );
		}
	}

	/// <summary>The round ran out of time: the seats are placed by their lines, the longest first; between equal lines, by the guests they have led for longer.</summary>
	[Rolled]
	void Ranks( Party party )
	{
		Ranked = true;
		int best = -1; float most = -1f;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			float mine = Line[k].x * 10000f + min( Held[k].x, 9999f );
			if ( mine > most ) { most = mine; best = k; }
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				if ( Line[j].x * 10000f + min( Held[j].x, 9999f ) > mine ) ahead++;
			}
			party.Placed( k, 1 + ahead );
		}
		if ( best >= 0 ) Told( Won, Flat( party.At[best] ), best, -1, -1, Line[best].x, party.Clock );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Conga;
		bool coming = party.Floor == Party.Conga - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float now = party.Clock, dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		bool playing = party.Phase == Party.Play;
		if ( playing ) Elapsed = party.Since + TestElapsed;
		party.Bounds( Vector4.Zero, Vector4.Zero );
		if ( party.Phase == Party.Intro || playing ) Follows( party, dt );
		if ( !playing || Ranked ) return;
		if ( party.Left <= dt * 2f ) { Ranks( party ); return; }
		if ( !Late && party.Left <= LastSeconds ) { Late = true; Told( Final, Vector2.Zero, -1, -1, -1, 0f, now ); party.Jolt( 0.3f ); }
		Comes( party, now );
		Joins( party, now );
		if ( Elapsed >= Opens && !TestSpare ) Robs( party, now );
		if ( Elapsed >= Opens && TestLine <= 0 ) Bored( party, dt, now );
		int lead = -1; float longest = 0.5f;
		for ( int k = 0; k < party.Players; k++ )
		{
			Held[k] = new Vector4( Held[k].x + Line[k].x * dt, Held[k].y, Held[k].z, Held[k].w );
			if ( Line[k].x > longest || (Line[k].x == longest && k == Leader) ) { longest = Line[k].x; lead = k; }
		}
		if ( lead != Leader )
		{
			Leader = lead;
			if ( lead >= 0 ) Told( Led, Flat( party.At[lead] ), lead, -1, -1, longest, now );
		}
	}
}

/// <summary>
/// The conga's guests in the flesh: the street's spectators (Crowd lays their bodies out; tools/scene-crowd.mjs) come
/// up to dance here. Each is put where Conga has its guest: one who dances alone dances on the spot, one in a line
/// runs behind the one ahead and bobs to the music, one who has just been taken sprints to its new place. A guest
/// who has not come onto the floor yet is out of sight, and comes up out of it over Rises seconds.
/// </summary>
[Title( "Conga guests" ), Category( "Party" ), Icon( "emoji_people" ), Order( 46 )]
public sealed class CongaGuests : GpuComponent
{
	public const float Rises = 0.35f, Size = 0.95f;
	[Buffer( Conga.Guests )] public int[] Clip;
	[Buffer( Conga.Guests )] public float[] Came;   // Clock it came onto the floor (0: it has not)
	[Local] public bool Begun;

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var conga = Scene.First<Conga>();
		if ( !party.IsValid() || !party.Started ) return;
		if ( !Begun ) { Begun = true; for ( int g = 0; g < Conga.Guests; g++ ) { Clip[g] = -1; Came[g] = 0f; } }
		if ( party.Floor != Party.Conga || !conga.IsValid() || !conga.Set ) return;
		var fx = Scene.First<SyntyEffects>();
		bool away = party.Phase == Party.Fall || (fx.IsValid() && fx.FiguresOff);
		for ( int g = 0; g < Loop.Rolled( Conga.Guests ); g++ ) Dance( party, conga, g, away );
	}

	void Dance( Party party, Conga conga, int g, bool away )
	{
		uint slot = sgEntitySlot( CrowdIds.Bodies + (uint)g );
		var its = conga.GuestIs[g]; var guest = conga.Guest[g];
		bool there = its.w > 0.5f && !away && RevGl.rvRigged( slot );
		if ( !there )
		{
			if ( Clip[g] >= 0 ) { RevGl.rvStop( slot ); Clip[g] = -1; }
			Came[g] = 0f;
			RevGl.rvPlace( slot, new Vector3( 0f, -400f, 0f ), new Vector4( 0f, 0f, 0f, 1f ), 1f, false );
			return;
		}
		float now = party.Clock;
		if ( Came[g] <= 0f ) Came[g] = now;
		float risen = clamp( (now - Came[g]) / Rises, 0f, 1f ), big = Size * (0.94f + 0.12f * Random.Float( Random.Hash( (uint)g, 3u ) )) * (1f + 2.2f * (risen - 1f) * (risen - 1f) * (risen - 1f) + 1.2f * (risen - 1f) * (risen - 1f));
		bool led = its.x > 0.5f;
		float yaw = led || guest.w > 1.2f ? guest.z : 0.7854f + 0.6f * sin( now * 0.7f + g * 1.7f );
		float bob = led ? 0.06f * abs( sin( now * 7.5f + its.y * 0.9f ) ) : 0f;
		float floor0 = party.Ground - (party.Phase == Party.Break ? 0.5f * 22f * max( party.Since - Party.Loosens( new Vector2( guest.x, guest.y ) ), 0f ) * max( party.Since - Party.Loosens( new Vector2( guest.x, guest.y ) ), 0f ) : 0f);
		RevGl.rvPlace( slot, new Vector3( guest.x, floor0 + bob, guest.y ), RevGl.rvTurnAbout( new Vector3( 0f, 1f, 0f ), yaw ), big, true );
		int clip = !led ? (guest.w > 1.2f ? RevGl.RV_WALK : RevGl.RV_DANCE_0 + 2 * (g % 4)) : guest.w > 8f ? RevGl.RV_SPRINT : guest.w > 1.2f ? RevGl.RV_GLEE_RUN : RevGl.RV_DANCE_0 + 2 * ((g + 1) % 4);
		clip += RevGl.rvCrowdFeminine( g );
		if ( clip == Clip[g] ) return;
		RevGl.rvPlay( slot, clip, 1f, true, Clip[g] < 0 ? 0f : 0.18f, 0f );
		Clip[g] = clip;
	}
}
