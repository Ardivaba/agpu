using static Sandbox.Gpu.Glsl;

/// <summary>
/// The lift: five platform lifts stand in a row along the far wall of a lobby, at the top of the picture, and the
/// round is played in laps. A lift is as wide as the seats it takes: one, two or three, and each is always the same
/// size. In a lap some of them are called, with room between them for fewer seats than are still in. Each called
/// lift counts down to its own arrival, one after another, so it can be seen which comes next and how much it
/// takes; it opens, stays open a few seconds and shuts. Whoever stands on its platform when it shuts rides; if more
/// stand on it than it takes, the ones furthest from its middle are put off. A lift that has shut is a cage: its
/// riders are safe in it and nobody else gets on. When the last called lift has shut, everyone who is not riding
/// goes through the floor and is out. The lifts open, the riders step off and the next lap is called at once, its
/// lifts open for less time; a lap prefers lifts the one before did not use. A platform has no side walls: the dash shoves a seat along the wall off it, as
/// everywhere. Two go out a lap while six or more are in, one a lap after that, until one seat rides alone and
/// wins; a lap nobody rides is played again. The lobby itself runs out: after every lap a strip of its floor at the
/// near end drops away, so there is less and less room in front of the lifts, and whoever is shoved or walks over
/// that edge is out at once; when only one seat is left in, it has won.
/// Party walks the seats and asks Kept; LiftBots plays the bots, LiftPiece moves the gates' and lamps' models,
/// LiftFx draws the marks, LiftSound plays the sounds, all from these ledgers.
/// </summary>
[Title( "Lift" ), Category( "Party" ), Icon( "elevator" ), Order( 36 )]
public sealed class Lift : GpuComponent
{
	public const int Cars = 5, Events = 32;
	public const int Wait = 0, Lap = 1, Shut = 2, Over = 3;
	public const int Called = 1, Opened = 2, Closing = 3, Met = 4, Rode = 5, Left = 6, Won = 7, PutOff = 8, Lapped = 9, Empty = 10, Fell = 11;
	/// <summary>The lobby reaches Wide metres either side of its middle and Near metres toward the camera; the platforms' fronts are on a line Front metres up the picture from the middle and each is Deep metres deep, to the wall behind.</summary>
	public const float Wide = 12.4f, Near = 12f, Front = 9f, Deep = 1.7f;
	/// <summary>The lobby's floor ends at an edge that starts Near metres toward the camera; after every lap a strip Strip metres deep drops away and the edge comes that much nearer the lifts, no nearer than EdgeLeast.</summary>
	public const float Strip = 4f, EdgeLeast = -4f;
	/// <summary>A lap: the first is called FirstAt seconds into the round; its first lift arrives CallSeconds after the call and each further one Stagger seconds after the one before; a lift is open OpenFirst seconds in the first lap and OpenLess fewer each lap after, never fewer than OpenLeast, the last CloseSeconds of which its gate slides shut; the lifts stay shut ShutSeconds after the last of a lap.</summary>
	public const float FirstAt = 1.2f, CallSeconds = 1.8f, Stagger = 1.1f, OpenFirst = 4.2f, OpenLess = 0.3f, OpenLeast = 2.2f, CloseSeconds = 0.8f, ShutSeconds = 1.1f;

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: the lifts called in the first lap, a bit a lift (0: as the round has it).</summary>
	[Property] public int TestCars { get; set; }
	/// <summary>For pictures: the called lifts stay open and never shut.</summary>
	[Property] public bool TestOpen { get; set; }
	/// <summary>For pictures: nobody is put out when a lap ends.</summary>
	[Property] public bool TestSpare { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public int Stage;          // Wait .. Over
	[Local] public float StageAt;      // Clock the stage began
	[Local] public int Laps;           // laps begun this round
	[Local] public int Room;           // seats this lap's lifts take between them
	[Local] public int Mask;           // this lap's lifts, a bit a lift
	[Local] public float OpenFor;      // seconds a lift of this lap is open, the closing included
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Shoves;         // seats put off a platform by the count this round
	[Local] public int Falls;          // seats that went over the lobby's edge this round
	[Local] public float Edge;         // where the lobby's floor ends now, toward the camera
	[Local] public float EdgeAt;       // Clock the last strip dropped (-100: none yet)
	[Buffer( Cars )] public Vector4[] Doors;       // each lift: how far its gate is open 0..1, 1 = it is called this lap, Clock it opens, Clock it shuts
	[Buffer( Cars )] public Vector4[] Load;        // each lift: seats on its platform now, 1 = it has shut this lap, seats that rode it this lap, unused
	[Buffer( Party.Max )] public Vector4[] Seat;   // the lift whose platform it stands on + 1 (0: none), 1 = it rides (its lift has shut on it), the lap it rode last, the lap it was put out in (0: still in)
	[Buffer( Events )] public Vector4[] Event;     // what happened: x, z, Clock, Called .. Empty
	[Buffer( Events )] public Vector4[] EventIs;   // the seat it was about (-1: nobody), the lift (-1: none), the lap, how many (the lap's room, a lift's riders)

	/// <summary>How many seats lift i takes.</summary>
	public static int Takes( int i ) => i == 2 ? 3 : i == 1 || i == 3 ? 1 : 2;
	/// <summary>How wide lift i's platform is (metres).</summary>
	public static float Width( int i ) => Takes( i ) * 0.9f + 0.6f;
	/// <summary>The middle of lift i's platform.</summary>
	public static Vector2 CarAt( int i ) => new Vector2( i == 0 ? -7.55f : i == 1 ? -4f : i == 2 ? 0f : i == 3 ? 4f : 7.55f, -(Front + Deep * 0.5f) );
	/// <summary>Everyone starts in one knot at the near end of the lobby, two rows of four, so no seat is nearer a lift than another by more than a step.</summary>
	public static Vector2 SpawnAt( int k ) => new Vector2( ((k & 3) - 1.5f) * 1.15f, 8.2f + (k >> 2) * 1.15f );
	/// <summary>How many seats a lap puts out when this many are in.</summary>
	public static int Drops( int inside ) => inside >= 6 ? 2 : 1;
	/// <summary>Whether a spot of the floor is on lift i's platform.</summary>
	public static bool On( Vector2 at, int i )
	{
		var c = CarAt( i );
		return abs( at.x - c.x ) < Width( i ) * 0.5f && abs( at.y - c.y ) < Deep * 0.5f;
	}

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	/// <summary>Whether seat k is still in the round.</summary>
	public bool In( int k ) => Seat[k].w < 0.5f;
	/// <summary>Whether lift i is open now.</summary>
	public bool IsOpen( int i ) => Doors[i].y > 0.5f && Load[i].y < 0.5f && Doors[i].x > 0f;
	/// <summary>Seconds until lift i opens (0: it is open or has been), while it is called.</summary>
	public float Comes( int i, float now ) => Doors[i].y > 0.5f ? max( Doors[i].z - now, 0f ) : 0f;

	/// <summary>Where the lobby's walls and the shut lifts let a body be that wants to be at `to`: a rider stays on its platform, and nobody else gets onto a lift that has shut.</summary>
	public Vector2 Kept( Vector2 to, int k )
	{
		float r = Party.Reach;
		var p = new Vector2( clamp( to.x, -Wide, Wide ), clamp( to.y, -(Front + Deep) + r, min( Near, Edge + 1.5f ) ) );
		int rides = Seat[k].y > 0.5f ? (int)Seat[k].x - 1 : -1;
		for ( int i = 0; i < Cars; i++ )
		{
			if ( Load[i].y < 0.5f ) continue;
			var c = CarAt( i );
			float half = Width( i ) * 0.5f, across = p.x - c.x, front = -Front;
			if ( i == rides ) { p = new Vector2( c.x + clamp( across, -max( half - r, 0.05f ), max( half - r, 0.05f ) ), min( p.y, front - r ) ); continue; }
			if ( abs( across ) >= half + r || p.y >= front + r ) continue;
			float side = half + r - abs( across ), ahead = front + r - p.y;
			if ( ahead < side ) p.y = front + r; else p.x = c.x + (across < 0f ? -1f : 1f) * (half + r);
		}
		return p;
	}

	/// <summary>How many lifts two laps have in common. A lap prefers lifts the lap before did not use, so nobody starts it standing on a lift that is coming.</summary>
	static int Shared( int a, int b )
	{
		int both = a & b, count = 0;
		for ( int i = 0; i < Cars; i++ ) if ( (both & (1 << i)) != 0 ) count++;
		return count;
	}

	void Told( int what, Vector2 at, int seat, int car, float many, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, car, Laps, many );
	}

	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Stage = Wait; StageAt = party.Clock; Laps = 0; Room = 0; Mask = 0; OpenFor = OpenFirst; EventNext = 0; Shoves = 0; Falls = 0; Edge = Near; EdgeAt = -100f;
		for ( int i = 0; i < Cars; i++ ) { Doors[i] = Vector4.Zero; Load[i] = Vector4.Zero; }
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		for ( int k = 0; k < Party.Max; k++ ) Seat[k] = Vector4.Zero;
	}

	/// <summary>A lap begins: some of the lifts are called, taking between them fewer seats than are in, and each is given its second to arrive, one after another, the smallest first and the biggest last.</summary>
	[Rolled]
	void Calls( Party party, float now )
	{
		int inside = 0;
		for ( int k = 0; k < party.Players; k++ ) if ( party.State[k] == Party.Alive && In( k ) ) inside++;
		Laps++;
		Room = max( inside - Drops( inside ), 1 );
		OpenFor = max( OpenFirst - OpenLess * (Laps - 1), OpenLeast );
		int pick = 0;
		float best = -1f;
		for ( int m = 1; m < 32; m++ )
		{
			int takes = 0;
			for ( int i = 0; i < Cars; i++ ) if ( (m & (1 << i)) != 0 ) takes += Takes( i );
			if ( takes != Room ) continue;
			float liked = Random.Float( Random.Hash( (uint)(party.Frames + m * 131 + Laps * 17), (uint)(Round * 977 + party.Luck) ) ) - 0.45f * Shared( m, Mask );
			if ( liked > best ) { best = liked; pick = m; }
		}
		if ( Laps == 1 && TestCars > 0 ) pick = TestCars & 31;
		Mask = pick;
		int turn = (int)(Random.Float( Random.Hash( (uint)(party.Frames + Laps), 311u ) ) * 4.999f), order = 0;
		for ( int i = 0; i < Cars; i++ ) { Doors[i] = Vector4.Zero; Load[i] = Vector4.Zero; }
		for ( int size = 1; size <= 3; size++ )
			for ( int j = 0; j < Cars; j++ )
			{
				int i = (j * 2 + turn) % Cars;
				if ( (pick & (1 << i)) == 0 || Takes( i ) != size ) continue;
				float opens = now + CallSeconds + Stagger * order;
				order++;
				Doors[i] = new Vector4( 0f, 1f, opens, opens + OpenFor );
			}
		for ( int k = 0; k < Party.Max; k++ ) Seat[k] = new Vector4( 0f, 0f, Seat[k].z, Seat[k].w );
		Stage = Lap; StageAt = now;
		Told( Called, new Vector2( 0f, -Front ), -1, -1, Room, now );
	}

	/// <summary>Lift i shuts: of those on its platform the nearest its middle ride, as many as it takes, and the rest are put off.</summary>
	[Rolled]
	void Shuts( Party party, int i, float now )
	{
		var c = CarAt( i );
		int riders = 0;
		for ( int n = 0; n < Takes( i ); n++ )
		{
			int best = -1;
			float least = 1e9f;
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( party.State[k] != Party.Alive || !In( k ) || Seat[k].y > 0.5f || !On( Flat( party.At[k] ), i ) ) continue;
				float far = length( Flat( party.At[k] ) - c );
				if ( far < least ) { least = far; best = k; }
			}
			if ( best < 0 ) continue;
			riders++;
			Seat[best] = new Vector4( i + 1, 1f, Laps, 0f );
			Told( Rode, Flat( party.At[best] ), best, i, riders, now );
		}
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || !In( k ) || Seat[k].y > 0.5f || !On( Flat( party.At[k] ), i ) ) continue;
			Shoves++;
			Told( PutOff, Flat( party.At[k] ), k, i, 0f, now );
			party.Shove( k, new Vector3( 0f, 0f, 7f ) ); party.Stun( k, 0.3f );
		}
		Doors[i] = new Vector4( 0f, 1f, Doors[i].z, now );
		Load[i] = new Vector4( riders, 1f, riders, 0f );
		Told( Met, new Vector2( c.x, -Front ), -1, i, riders, now );
		party.Jolt( 0.35f );
	}

	/// <summary>The lap is over: whoever is still in and does not ride is out; one rider alone has won; with no rider at all the lap is played again.</summary>
	[Rolled]
	void Ends( Party party, float now )
	{
		int riders = 0, last = -1;
		for ( int k = 0; k < party.Players; k++ ) if ( party.State[k] == Party.Alive && In( k ) && Seat[k].y > 0.5f ) { riders++; last = k; }
		Stage = Shut; StageAt = now;
		if ( riders == 0 ) { Told( Empty, new Vector2( 0f, -Front ), -1, -1, 0f, now ); Laps--; return; }
		Told( Lapped, new Vector2( 0f, -Front ), -1, -1, riders, now );
		if ( TestSpare ) return;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || !In( k ) || Seat[k].y > 0.5f ) continue;
			Seat[k] = new Vector4( 0f, 0f, Seat[k].z, Laps );
			Told( Left, Flat( party.At[k] ), k, -1, 0f, now );
			party.Out( k );
		}
		party.Jolt( 0.5f );
		Edge = max( Edge - Strip, EdgeLeast ); EdgeAt = now;
		if ( riders > 1 ) return;
		Told( Won, Flat( party.At[last] ), last, (int)Seat[last].x - 1, 0f, now );
		Stage = Over;
	}

	/// <summary>Whoever is over the lobby's edge is out at once; and one seat left in has won, whatever the lap.</summary>
	[Rolled]
	void Stands( Party party, float now )
	{
		int inside = 0, last = -1;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || !In( k ) ) continue;
			if ( Seat[k].y < 0.5f && party.At[k].z > Edge + 0.25f )
			{
				Falls++;
				Seat[k] = new Vector4( 0f, 0f, Seat[k].z, max( Laps, 1 ) );
				Told( Fell, Flat( party.At[k] ), k, -1, 0f, now );
				party.Out( k );
				continue;
			}
			inside++; last = k;
		}
		if ( inside != 1 || Stage == Over ) return;
		Told( Won, Flat( party.At[last] ), last, (int)Seat[last].x - 1, 0f, now );
		Stage = Over;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Lift;
		bool coming = party.Floor == Party.Lift - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float now = party.Clock, since = now - StageAt;
		bool playing = party.Phase == Party.Play;
		if ( playing ) Elapsed = party.Since + TestElapsed;
		party.Bounds( new Vector4( 0f, 1f, 10.5f, 0f ), Vector4.Zero );
		if ( !playing ) return;
		if ( Stage == Wait && Elapsed >= FirstAt ) Calls( party, now );
		else if ( Stage == Lap )
		{
			bool every = true;
			for ( int i = 0; i < Loop.Rolled( Cars ); i++ )
			{
				var door = Doors[i];
				if ( door.y < 0.5f || Load[i].y > 0.5f ) continue;
				every = false;
				if ( now < door.z ) continue;
				float left = TestOpen ? OpenFor : door.w - now, gap = left > CloseSeconds ? min( (now - door.z) / 0.3f, 1f ) : clamp( left / CloseSeconds, 0f, 1f );
				if ( door.x <= 0f && left > CloseSeconds ) Told( Opened, new Vector2( CarAt( i ).x, -Front ), -1, i, Takes( i ), now );
				if ( door.x >= 1f && gap < 1f ) Told( Closing, new Vector2( CarAt( i ).x, -Front ), -1, i, 0f, now );
				Doors[i] = new Vector4( max( gap, 0.001f ), 1f, door.z, door.w );
				int on = 0;
				for ( int k = 0; k < party.Players; k++ ) if ( party.State[k] == Party.Alive && In( k ) && On( Flat( party.At[k] ), i ) ) on++;
				Load[i] = new Vector4( on, 0f, 0f, 0f );
				if ( left <= 0f ) Shuts( party, i, now );
			}
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( Seat[k].y > 0.5f || party.State[k] != Party.Alive || !In( k ) ) continue;
				int stands = 0;
				for ( int i = 0; i < Cars; i++ ) if ( IsOpen( i ) && On( Flat( party.At[k] ), i ) ) stands = i + 1;
				Seat[k] = new Vector4( stands, 0f, Seat[k].z, Seat[k].w );
			}
			if ( every ) Ends( party, now );
		}
		if ( Stage == Lap || Stage == Shut ) Stands( party, now );
		if ( Stage == Shut && since >= ShutSeconds )
		{
			for ( int i = 0; i < Cars; i++ ) { Doors[i] = Vector4.Zero; Load[i] = Vector4.Zero; }
			Calls( party, now );
		}
	}
}
