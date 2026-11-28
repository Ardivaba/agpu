using static Sandbox.Gpu.Glsl;

/// <summary>
/// The match: who is playing, where each of them is, which storey they are on and what part of the round it is.
/// Every other component reads this one; the storeys and hazards change it only through its messages.
/// Metres, +Y up, the building's axis at x = z = 0; storey k has its floor at Level( k ).
/// Floor stays the storey being left through Break and Fall and becomes the next one when Intro begins.
/// A Falling seat that has landed lies at the next storey's level with no velocity until Intro stands it up.
/// </summary>
[Title( "Party" ), Category( "Party" ), Icon( "celebration" ), Order( 5 )]
public sealed class Party : GpuComponent
{
	public const int Max = 8;
	public const int Title = 0, Lobby = 1, Intro = 2, Play = 3, Break = 4, Fall = 5, Results = 6;
	public const int Roof = 0, Freezer = 1, Flood = 2, Office = 3, Dark = 4, Arcade = 5, War = 6, Sky = 7, Race = 8, Beat = 9, Skate = 10, Moto = 11, Lava = 12, Diner = 13, Soccer = 14, Seesaw = 15, Tictac = 16, Lift = 17, Bell = 18, Carousel = 19, Court = 20, Cue = 21, Alley = 22, Conga = 23, Hands = 24, Floors = 25, Street = 25;
	public const int Walk = 0, Slide = 1, Boat = 2, Dig = 3, Field = 4, Flight = 5, Drive = 6, Board = 7, Ride = 8, Hop = 9;
	public const int Absent = 0, Alive = 1, Down = 2, Falling = 3;
	public const float Storey = 14f, Half = 13f, Reach = 0.45f;
	public const float IntroSeconds = 2.2f, BreakSeconds = 1.4f, FallSeconds = 4.5f;
	public const float FinaleDrop = 1.15f, FinaleHeight = 12.5f, FinaleHold = 18f, FinaleSkip = 3f;
	public const int Waiting = 0, Dropping = 1, Landed = 2;
	public const float WalkSpeed = 6.4f, SlideSpeed = 9f, SlidePush = 10f, DashSpeed = 15f, DashKick = 8f, DashSeconds = 0.22f, DashCooldown = 1.1f;
	public const float WalkShove = 10.5f, SlideShove = 7.5f, Sink = Storey, Parapet = Half - Reach - 0.35f, DecidedSeconds = 0.9f;

	public static float Level( int floor ) => -floor * Storey;
	public static int ModeOf( int floor ) => floor == Freezer || floor == Bell || floor == Cue ? Slide : floor == Flood ? Boat : floor == Office ? Dig : floor == War ? Field : floor == Sky ? Flight : floor == Race ? Drive : floor == Skate ? Board : floor == Moto ? Ride : floor == Lava ? Hop : Walk;
	public static Vector3 Colour( int who ) =>
		who == 0 ? new Vector3( 1f, 0.26f, 0.21f ) : who == 1 ? new Vector3( 0.13f, 0.59f, 0.95f ) : who == 2 ? new Vector3( 1f, 0.76f, 0.03f ) : who == 3 ? new Vector3( 0.3f, 0.82f, 0.35f )
		: who == 4 ? new Vector3( 0.91f, 0.25f, 0.76f ) : who == 5 ? new Vector3( 1f, 0.5f, 0.1f ) : who == 6 ? new Vector3( 0.2f, 0.9f, 0.86f ) : new Vector3( 0.62f, 0.4f, 1f );
	/// <summary>The street's finale faces this way (x, z): toward where the camera rests. Right is the picture's right.</summary>
	public static Vector2 Front() => new Vector2( 0.7071f, 0.7071f );
	public static Vector2 Right() => new Vector2( 0.7071f, -0.7071f );
	/// <summary>A podium step: x and z on the street, y the height of its top above the street. The winner's in the middle, second on the picture's left, third on its right.</summary>
	public static Vector3 PodiumAt( int rank )
	{
		var p = Front() * -1.5f + Right() * (rank == 1 ? -2.3f : rank == 2 ? 2.3f : 0f);
		return new Vector3( p.x, rank == 0 ? 1.8f : rank == 1 ? 1.2f : 0.75f, p.y );
	}
	/// <summary>Where one who missed the podium lands, in a heap on the street in front of it.</summary>
	public static Vector3 PileAt( int rank, int players )
	{
		var p = Front() * ((rank & 1) == 0 ? 4.4f : 3.3f) + Right() * (((rank - 3) - (players - 4) * 0.5f) * 1.5f);
		return new Vector3( p.x, 0f, p.y );
	}
	/// <summary>The four confetti cannons, two a side of the podium (x, z on the street).</summary>
	public static Vector2 CannonAt( int which ) => Front() * ((which & 2) == 0 ? 0.6f : 3f) + Right() * (((which & 1) == 0 ? -1f : 1f) * ((which & 2) == 0 ? 4.8f : 6.6f));
	/// <summary>The parked car whose alarm the first landing sets off (x, z on the street).</summary>
	public static Vector2 AlarmCar() => Front() * 1.5f + Right() * -9.5f;
	public static Vector3 FinaleSpot( int rank, int players ) => rank < 3 ? PodiumAt( rank ) : PileAt( rank, players );
	/// <summary>Seconds into Results at which a rank touches down: the last place first, then third, second, and the winner alone.</summary>
	public static float FinaleLands( int rank, int players )
	{
		float podium = 3.9f + 0.55f * max( players - 3, 0 );
		return rank >= 3 ? 2.6f + 0.55f * (players - 1 - rank) : rank == 2 ? podium : rank == 1 ? podium + (players > 2 ? 2.2f : 0f) : podium + (players > 2 ? 5.6f : 3.2f);
	}

	/// <summary>Seconds into Break at which the floor at this spot lets go: the middle first, the corners last.</summary>
	public static float Loosens( Vector2 at ) => 0.12f + 0.85f * clamp( length( at ) / 18f, 0f, 1f );

	/// <summary>Start on this storey, already playing (-1: the title). For pictures and for working on one storey.</summary>
	[Property] public int TestFloor { get; set; } = -1;
	/// <summary>Hold this phase and never leave it (-1: the match runs).</summary>
	[Property] public int TestPhase { get; set; } = -1;
	/// <summary>Start as if this much of the phase had already passed.</summary>
	[Property] public float TestSeconds { get; set; }
	/// <summary>Seats already out of the round at the start, one bit each.</summary>
	[Property] public int TestOut { get; set; }
	/// <summary>Seat 0 is played by a bot too.</summary>
	[Property] public bool TestBots { get; set; }
	/// <summary>For pictures: the storey the match started on breaks this many seconds in (0: as the match has it).</summary>
	[Property] public float TestCrack { get; set; }
	/// <summary>For pictures: a round runs its whole time, even with one seat left standing.</summary>
	[Property] public bool TestFull { get; set; }
	/// <summary>A tutorial take (1 the first; 0: none): every seat stands where TutorialTakes puts it and is played by the keys written there, seat 0 too.</summary>
	[Property] public int TestTake { get; set; }
	[Property, Range( 2, 8 )] public int Seats { get; set; } = 6;
	[Property] public float RoundSeconds { get; set; } = 60f;

	[Local] public bool Started;
	[Local] public int Phase;
	[Local] public float PhaseAt;
	/// <summary>Seconds this fall takes: the usual, or as long as the next storey's tutorial film.</summary>
	[Local] public float Falls;
	[Local] public float Clock;
	[Local] public int Floor;
	[Local] public int Players;
	[Local] public int Standing;
	[Local] public Vector4 Safe;    // x, z, radius: bots keep inside (radius 0: anywhere)
	[Local] public Vector4 Avoid;   // x, z, radius: bots keep outside
	[Local] public int Shoves;
	[Local] public int Hits;
	[Local] public int Lands;
	[Local] public int Outs;
	[Local] public int Match;
	[Local] public int SeatsWanted;
	[Local] public int Luck;
	[Local] public int Frames;
	[Local] public float Shake;     // 0..1, fading: the camera's
	[Local] public float OutAt;
	[Local] public int OutPlace;
	[Local] public float DecidedAt; // Clock when one or none was left standing (0: still open)
	[Local] public float CrownAt;   // seconds into Results at which the winner lands
	[Buffer( Max )] public Vector4[] At;      // x, y, z, facing (radians, 0 = +Z)
	[Buffer( Max )] public Vector4[] Go;      // velocity x, y, z; w = tumble angle while falling
	[Buffer( Max )] public Vector4[] Wish;    // move x, move z (world, length 0..1), action held, taunt held
	[Buffer( Max )] public Vector4[] Tint;    // rgb
	[Buffer( Max )] public int[] State;
	[Buffer( Max )] public int[] Bot;
	[Buffer( Max )] public int[] Score;
	[Buffer( Max )] public int[] Place;       // this storey's finishing place, 1 = won it, 0 = still in
	[Buffer( Max )] public float[] Stunned;   // seconds left
	[Buffer( Max )] public float[] ActedAt;   // Clock of the last action (dash, honk, power-up)
	[Buffer( Max )] public float[] Dash;      // seconds of dash left
	[Buffer( Max )] public Vector4[] Drop;    // the fall: where it began (x, y, z) and when (seconds since Break began)
	[Buffer( Max )] public Vector4[] Spot;    // the fall: landing x, landing z, when it lands, tumble rate
	[Buffer( Max )] public Vector4[] Lean;    // the fall: steered offset x, z; z = 0 standing, 1 dropping, 2 landed
	[Buffer( Max )] public Vector4[] Mind;    // bots: target seat, Clock of the next thought, roaming x, roaming z
	[Buffer( Max )] public Vector4[] Finale;  // the street: final rank (0 = the winner), seconds into Results it lands, Waiting / Dropping / Landed
	[Buffer( Max )] public Vector4[] Feet;    // bots: where it was (x, z) at its last check, Clock of that check, seconds it has pushed on without getting anywhere
	[Buffer( Max )] public Vector4[] Poise;   // bots: Clock at which a wound-up dash goes (0: none), stands watching until, the seat that last shoved it + 1, holds that grudge until
	[Buffer( Max )] public Vector4[] Press;   // action was held, taunt was held, bot holds action until, bot taunts until

	public float Since => Clock - PhaseAt;
	public float Left => max( RoundSeconds - Since, 0f );
	public float Ground => Level( Floor );
	public int Mode => ModeOf( Floor );
	/// <summary>Seconds since the floor began to break, through Break and Fall.</summary>
	public float Fallen => Phase == Break ? min( Since, BreakSeconds ) : Phase == Fall ? BreakSeconds + min( Since, Falls ) : 0f;

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static Vector2 Unit( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }
	static Vector2 Capped( Vector2 v, float most ) { float far = length( v ); return far > most ? v * (most / far) : v; }
	/// <summary>Where a seat may come to rest on the storey below: off the middle and well inside the walls.</summary>
	static Vector2 Ringed( Vector2 v ) => Unit( v ) * clamp( length( v ), 4.5f, 9f );
	/// <summary>Where seat k comes to rest on a storey: its own cell in the office, anywhere on the ring elsewhere.</summary>
	static Vector2 Settled( Vector2 v, int k, int floor ) => floor == Office ? global::Office.SpawnAt( k ) : floor == Dark ? global::Dark.SpawnAt( k ) : floor == Arcade ? global::Arcade.SpawnAt( k ) : floor == War ? global::War.SpawnAt( k ) : floor == Sky ? global::Sky.SpawnAt( k ) : floor == Race ? global::Race.SpawnAt( k ) : floor == Beat ? global::Beat.SpawnAt( k ) : floor == Skate ? global::Skate.SpawnAt( k ) : floor == Moto ? global::Moto.SpawnAt( k ) : floor == Hands ? global::Hands.SpawnAt( k ) : floor == Conga ? global::Conga.SpawnAt( k ) : floor == Alley ? global::Alley.SpawnAt( k ) : floor == Cue ? global::Cue.SpawnAt( k ) : floor == Court ? global::Court.SpawnAt( k ) : floor == Carousel ? global::Carousel.SpawnAt( k ) : floor == Bell ? global::Bell.SpawnAt( k ) : floor == Lift ? global::Lift.SpawnAt( k ) : floor == Tictac ? global::Tictac.SpawnAt( k ) : floor == Seesaw ? global::Seesaw.SpawnAt( k ) : floor == Soccer ? global::Soccer.SpawnAt( k ) : floor == Diner ? global::Diner.SpawnAt( k ) : floor == Lava ? global::Lava.SpawnAt( k ) : Ringed( v );
	/// <summary>Storeys whose own component thinks for the bots (party.Will) in place of Party.</summary>
	public static bool Steered( int floor ) => floor == Office || floor == Dark || floor == Arcade || floor == War || floor == Sky || floor == Race || floor == Beat || floor == Skate || floor == Moto || floor == Lava || floor == Diner || floor == Soccer || floor == Seesaw || floor == Tictac || floor == Lift || floor == Bell || floor == Carousel || floor == Court || floor == Cue || floor == Alley || floor == Conga || floor == Hands;
	/// <summary>Storeys the camera stands square to, so the keys run along their lines.</summary>
	public static bool Squared( int floor ) => floor == Office || floor == Dark || floor == Arcade || floor == Race || floor == Beat || floor == Skate || floor == Moto || floor == Lava || floor == Lift || floor == Court || floor == Cue || floor == Alley || floor == Conga || floor == Hands;
	/// <summary>Storeys whose own component moves the bodies; Party copies where they are.</summary>
	public static bool Carried( int mode ) => mode == Boat || mode == Field || mode == Flight || mode == Drive || mode == Board || mode == Ride || mode == Hop;
	/// <summary>Storeys where one put out of the round is thrown and comes to lie on the floor, not dropped through it.</summary>
	public static bool Thrown( int floor ) => floor == Office || floor == Arcade || floor == War || floor == Dark || floor == Alley || floor == Hands;
	static float Turned( float from, float to, float most )
	{
		float d = to - from;
		d -= 6.2832f * floor( (d + 3.1416f) / 6.2832f );
		return from + clamp( d, -most, most );
	}

	/// <summary>A storey puts a player out of its round (fell through, capsized). Their place is the number still in.</summary>
	[Message] public void Out( int who )
	{
		if ( who < 0 || who >= Max || State[who] != Alive || Phase != Play ) return;
		State[who] = Down;
		if ( Clock - OutAt > 0.12f || OutPlace <= 0 ) { OutAt = Clock; OutPlace = max( Standing, 1 ); }
		Place[who] = OutPlace;
		Standing = max( Standing - 1, 0 );
		Outs++;
		Dash[who] = 0f;
		Go[who] = new Vector4( Go[who].x, min( Go[who].y, 0f ), Go[who].z, 0f );
		Sfx.Flat( Sounds.PlacedOut, Floor == Hands ? 0.3f : Floor == Cue || Floor == Alley ? 0.45f : 0.7f, 0.92f + 0.04f * who );
		Shake = max( Shake, 0.25f );
	}

	/// <summary>A push from a hazard or another player: added to the velocity (metres a second).</summary>
	[Message] public void Shove( int who, Vector3 push )
	{
		if ( who < 0 || who >= Max || State[who] != Alive ) return;
		Go[who] = new Vector4( Go[who].x + push.x, Go[who].y + push.y, Go[who].z + push.z, Go[who].w );
	}

	/// <summary>The office: a blast takes a player out of the round and throws the body (metres a second); it comes to lie where it lands.</summary>
	[Message] public void Blow( int who, Vector3 push )
	{
		if ( who < 0 || who >= Max || State[who] != Alive || Phase != Play ) return;
		Out( who );
		Go[who] = new Vector4( push.x, push.y, push.z, 0f );
		Shake = max( Shake, 0.6f );
	}
	/// <summary>The office's own bots: what seat who wants this tick (Wish's layout). Party's own bot thinking is off there.</summary>
	[Message] public void Will( int who, Vector4 wish ) { if ( who >= 0 && who < Max && Bot[who] != 0 && Steered( Floor ) && !(TestTake > 0 && TutorialTakes.Plays[(TestTake - 1) * TutorialTakes.Seats + who] == TutorialTakes.Keyed) ) Wish[who] = wish; }
	/// <summary>A storey that places by its own count (Lights Out): seat who finishes this storey in this place. Sent before Finish().</summary>
	[Message] public void Placed( int who, int place ) { if ( who >= 0 && who < Max && Phase == Play ) Place[who] = clamp( place, 1, Max ); }

	/// <summary>A storey puts a seat that is still in somewhere else on its floor, at rest (a ball back on its spot).</summary>
	[Message] public void Put( int who, Vector2 at ) { if ( who >= 0 && who < Max && State[who] == Alive ) { At[who] = new Vector4( at.x, At[who].y, at.y, At[who].w ); Go[who] = Vector4.Zero; } }
	[Message] public void Stun( int who, float seconds ) { if ( who >= 0 && who < Max ) { Stunned[who] = max( Stunned[who], seconds ); Dash[who] = 0f; } }
	[Message] public void Give( int who, int points ) { if ( who >= 0 && who < Max ) Score[who] += points; }
	[Message] public void Bounds( Vector4 safe, Vector4 avoid ) { Safe = safe; Avoid = avoid; }
	/// <summary>The storey's own ending (the last tile gone, the water drained, the roof's hatch): the round is over now.</summary>
	[Message] public void Finish() { if ( Phase == Play || Phase == Lobby ) Crack(); }
	/// <summary>From the title or the lobby: the match begins.</summary>
	[Message] public void Begin() { if ( Phase == Title ) { Phase = Lobby; PhaseAt = Clock; Luck = (int)(Random.Hash( (uint)Frames, (uint)Match ) & 0xffffu); Sfx.Flat( Sounds.Join, 0.8f, 1f ); } }
	/// <summary>The effects panel's storey buttons: the match goes straight to that storey, the street's finale included; to a storey with a tutorial film, while the cards are on, by the fall from the storey above, so the film is seen.</summary>
	[Message] public void Jump( int floor )
	{
		if ( Phase == Title ) return;
		floor = clamp( floor, Roof, Street );
		DecidedAt = 0f; OutPlace = 0;
		if ( floor == Roof ) { Floor = Roof; Phase = Lobby; PhaseAt = Clock; Seat( Roof ); return; }
		if ( floor == Street )
		{
			int scored = 0;
			for ( int k = 0; k < Players; k++ ) scored += Score[k];
			if ( scored == 0 ) for ( int k = 0; k < Players; k++ ) Score[k] = (Players - k) * 3 + (k == 2 ? 5 : 0);
			Floor = Floors - 1; Seat( Floor ); Curtain();
			return;
		}
		var tutorial = Scene.First<Tutorial>();
		if ( tutorial.IsValid() && tutorial.Fall( floor ) > FallSeconds )
		{
			Floor = floor - 1; Seat( Floor ); Phase = Break; PhaseAt = Clock; Falls = tutorial.Fall( floor );
			Plunge(); Sfx.Flat( Sounds.FloorCrack, 1f, 1f ); Shake = 1f;
			return;
		}
		Floor = floor; Phase = Intro; PhaseAt = Clock; Seat( floor );
	}

	/// <summary>From the pause: the match is dropped and the title comes back.</summary>
	[Message] public void Reset() { Again(); Phase = Title; }
	/// <summary>The settings change how many seats play: at once on the title or in the lobby, else from the next match.</summary>
	[Message] public void SetSeats( int seats )
	{
		SeatsWanted = clamp( seats, 2, Max );
		if ( Phase == Title || Phase == Lobby ) { Players = SeatsWanted; Seat( Roof ); }
	}
	/// <summary>A hard knock the camera should feel (0..1).</summary>
	[Message] public void Jolt( float hard ) { Shake = max( Shake, clamp( hard, 0f, 1f ) ); }

	void Roomy() { Safe = new Vector4( 0f, 0f, Half - 2.5f, 0f ); Avoid = Vector4.Zero; }

	void Seat( int floor )
	{
		for ( int k = 0; k < Max; k++ )
		{
			float turn = 6.2832f * k / max( Players, 1 );
			var stand = floor == Office ? global::Office.SpawnAt( k ) : floor == Dark ? global::Dark.SpawnAt( k ) : floor == Arcade ? global::Arcade.SpawnAt( k ) : floor == War ? global::War.SpawnAt( k ) : floor == Sky ? global::Sky.SpawnAt( k ) : floor == Race ? global::Race.SpawnAt( k ) : floor == Beat ? global::Beat.SpawnAt( k ) : floor == Skate ? global::Skate.SpawnAt( k ) : floor == Moto ? global::Moto.SpawnAt( k ) : floor == Hands ? global::Hands.SpawnAt( k ) : floor == Conga ? global::Conga.SpawnAt( k ) : floor == Alley ? global::Alley.SpawnAt( k ) : floor == Cue ? global::Cue.SpawnAt( k ) : floor == Court ? global::Court.SpawnAt( k ) : floor == Carousel ? global::Carousel.SpawnAt( k ) : floor == Bell ? global::Bell.SpawnAt( k ) : floor == Lift ? global::Lift.SpawnAt( k ) : floor == Tictac ? global::Tictac.SpawnAt( k ) : floor == Seesaw ? global::Seesaw.SpawnAt( k ) : floor == Soccer ? global::Soccer.SpawnAt( k ) : floor == Diner ? global::Diner.SpawnAt( k ) : floor == Lava ? global::Lava.SpawnAt( k ) : new Vector2( sin( turn ) * 6f, cos( turn ) * 6f );
			At[k] = new Vector4( stand.x, Level( floor ), stand.y, atan( -stand.x, -stand.y ) );
			Go[k] = Vector4.Zero; Wish[k] = Vector4.Zero; Place[k] = 0; Stunned[k] = 0f; Dash[k] = 0f;
			Lean[k] = Vector4.Zero; Press[k] = Vector4.Zero; Mind[k] = new Vector4( -1f, 0f, At[k].x, At[k].z );
			Feet[k] = new Vector4( At[k].x, At[k].z, Clock, 0f ); Poise[k] = Vector4.Zero;
			State[k] = k < Players ? Alive : Absent;
		}
		Standing = Players;
		DecidedAt = 0f; OutPlace = 0;
		Roomy();
	}

	void Begun()
	{
		Started = true;
		Players = clamp( Seats, 2, Max );
		for ( int k = 0; k < Max; k++ ) { Tint[k] = new Vector4( Colour( k ), 1f ); Bot[k] = k == 0 && !TestBots ? 0 : 1; Score[k] = 0; ActedAt[k] = -10f; }
		bool street = TestFloor >= Street || TestPhase == Results;
		Floor = TestFloor >= 0 ? clamp( TestFloor, 0, Floors - 1 ) : Roof;
		Phase = TestPhase >= 0 ? clamp( TestPhase, Title, Results ) : TestFloor > 0 ? Play : TestFloor == 0 ? Lobby : Title;
		Seat( Floor );
		Falls = FallSeconds;
		if ( TestTake > 0 )
			for ( int k = 0; k < Players; k++ )
			{
				int seat = (TestTake - 1) * TutorialTakes.Seats + k, row = seat * 3;
				if ( TutorialTakes.Placed[seat] != 0 ) At[k] = new Vector4( TutorialTakes.Stand[row], At[k].y, TutorialTakes.Stand[row + 1], TutorialTakes.Stand[row + 2] );
			}
		if ( street ) { for ( int k = 0; k < Players; k++ ) Score[k] = (Players - k) * 3 + (k == 2 ? 5 : 0); Curtain(); }
		PhaseAt = -max( TestSeconds, 0f );
		int gone = 0;
		for ( int k = 0; k < Players; k++ )
		{
			if ( (TestOut >> k & 1) == 0 ) continue;
			State[k] = Down; Place[k] = Players - gone; gone++;
			At[k] = new Vector4( At[k].x, Floor + 1 < Floors ? Level( Floor + 1 ) : Level( Floor ) - 12f, At[k].z, At[k].w );
		}
		Standing = Players - gone;
		if ( Phase == Break || Phase == Fall ) Plunge();
	}

	void Plunge()
	{
		bool lands = Floor + 1 < Floors;
		for ( int k = 0; k < Players; k++ )
		{
			uint h = Random.Hash( (uint)(k * 31 + Floor * 7 + 3), (uint)Luck );
			float turn = 6.2832f * k / Players + (Random.Float( h ) - 0.5f) * 0.5f, far = 4.2f + 2.6f * Random.Float( h + 1u );
			float touch = lands ? BreakSeconds + Falls - 1.05f + 0.85f * Random.Float( h + 2u ) : BreakSeconds + Falls + 2.5f;
			float tumble = (3.5f + 4f * Random.Float( h + 3u )) * (Random.Float( h + 4u ) < 0.5f ? -1f : 1f);
			var land = Floor + 1 == Office ? global::Office.SpawnAt( k ) : Floor + 1 == Dark ? global::Dark.SpawnAt( k ) : Floor + 1 == Arcade ? global::Arcade.SpawnAt( k ) : Floor + 1 == War ? global::War.SpawnAt( k ) : Floor + 1 == Sky ? global::Sky.SpawnAt( k ) : Floor + 1 == Race ? global::Race.SpawnAt( k ) : Floor + 1 == Beat ? global::Beat.SpawnAt( k ) : Floor + 1 == Skate ? global::Skate.SpawnAt( k ) : Floor + 1 == Moto ? global::Moto.SpawnAt( k ) : Floor + 1 == Hands ? global::Hands.SpawnAt( k ) : Floor + 1 == Conga ? global::Conga.SpawnAt( k ) : Floor + 1 == Alley ? global::Alley.SpawnAt( k ) : Floor + 1 == Cue ? global::Cue.SpawnAt( k ) : Floor + 1 == Court ? global::Court.SpawnAt( k ) : Floor + 1 == Carousel ? global::Carousel.SpawnAt( k ) : Floor + 1 == Bell ? global::Bell.SpawnAt( k ) : Floor + 1 == Lift ? global::Lift.SpawnAt( k ) : Floor + 1 == Tictac ? global::Tictac.SpawnAt( k ) : Floor + 1 == Seesaw ? global::Seesaw.SpawnAt( k ) : Floor + 1 == Soccer ? global::Soccer.SpawnAt( k ) : Floor + 1 == Diner ? global::Diner.SpawnAt( k ) : Floor + 1 == Lava ? global::Lava.SpawnAt( k ) : new Vector2( sin( turn ) * far, cos( turn ) * far );
			Spot[k] = new Vector4( land.x, land.y, touch, tumble );
			Drop[k] = new Vector4( At[k].x, At[k].y, At[k].z, 0.2f + 0.6f * Random.Float( h + 5u ) );
			Lean[k] = Vector4.Zero;
		}
	}

	void Crack()
	{
		Phase = Break; PhaseAt = Clock; DecidedAt = 0f;
		var tutorial = Scene.First<Tutorial>();
		Falls = tutorial.IsValid() ? tutorial.Fall( Floor + 1 ) : FallSeconds;
		if ( Floor != Roof )
			for ( int k = 0; k < Players; k++ )
			{
				if ( State[k] == Alive && Place[k] == 0 ) Place[k] = 1;
				if ( Place[k] > 0 ) Score[k] += Players - Place[k] + 1;
			}
		Plunge();
		Sfx.Flat( Sounds.FloorCrack, 1f, 1f );
		Sfx.Flat( Sounds.CrowdOoh, 0.75f, 1f );
		Shake = 1f;
	}

	void Arrive()
	{
		if ( Floor + 1 >= Floors ) { Curtain(); return; }
		Floor++; Phase = Intro; PhaseAt = Clock; DecidedAt = 0f; OutPlace = 0;
		for ( int k = 0; k < Max; k++ )
		{
			var to = Settled( Lean[k].z > 1.5f ? new Vector2( At[k].x, At[k].z ) : new Vector2( Spot[k].x, Spot[k].y ), k, Floor );
			At[k] = new Vector4( to.x, Level( Floor ), to.y, atan( -to.x, -to.y ) );
			Go[k] = Vector4.Zero; Wish[k] = Vector4.Zero; Place[k] = 0; Stunned[k] = 0f; Dash[k] = 0f; Lean[k] = Vector4.Zero;
			Mind[k] = new Vector4( -1f, 0f, to.x, to.y );
			State[k] = k < Players ? Alive : Absent;
		}
		Standing = Players;
		Roomy();
	}

	int Rank( int k )
	{
		int ahead = 0;
		for ( int j = 0; j < Players; j++ ) if ( j != k && (Score[j] > Score[k] || (Score[j] == Score[k] && j < k)) ) ahead++;
		return ahead;
	}

	/// <summary>The match is over: everyone comes down the shaft onto the street, each to the spot its rank has earned.</summary>
	void Curtain()
	{
		Floor = Street; Phase = Results; PhaseAt = Clock; DecidedAt = 0f; OutPlace = 0;
		CrownAt = FinaleLands( 0, Players );
		for ( int k = 0; k < Max; k++ )
		{
			int rank = k < Players ? Rank( k ) : k;
			var spot = FinaleSpot( rank, Players );
			Finale[k] = new Vector4( rank, FinaleLands( rank, Players ), Waiting, 0f );
			At[k] = new Vector4( spot.x, Ground + spot.y + FinaleHeight, spot.z, atan( Front().x, Front().y ) );
			Go[k] = Vector4.Zero; Wish[k] = Vector4.Zero; Place[k] = 0; Stunned[k] = 0f; Dash[k] = 0f; Lean[k] = new Vector4( 0f, 0f, 1f, 0f );
			State[k] = k < Players ? Falling : Absent;
		}
		Standing = 0;
		Roomy();
	}

	void Staged( int k )
	{
		var f = Finale[k];
		if ( State[k] == Absent || f.z > 1.5f ) return;
		int rank = (int)f.x;
		var spot = FinaleSpot( rank, Players );
		float u = clamp( (Since - (f.y - FinaleDrop)) / FinaleDrop, 0f, 1f ), top = Ground + spot.y, facing = atan( Front().x, Front().y );
		if ( u >= 1f )
		{
			State[k] = Alive; At[k] = new Vector4( spot.x, top, spot.z, facing ); Go[k] = Vector4.Zero; Finale[k] = new Vector4( f.x, f.y, Landed, 0f );
			Lands++;
			var where = new Vector3( spot.x, top, spot.z );
			if ( rank >= 3 ) { Sfx.At( Sounds.PileThud, where, 0.9f, 0.85f + 0.07f * (rank & 3) ); Shake = max( Shake, 0.45f ); }
			else { Sfx.Flat( Sounds.PodiumLand, rank == 0 ? 1f : 0.8f, rank == 0 ? 0.85f : rank == 1 ? 1f : 1.12f ); Shake = max( Shake, rank == 0 ? 1f : 0.7f ); }
			return;
		}
		bool loser = rank >= 3;
		At[k] = new Vector4( spot.x, top + FinaleHeight * (1f - u * u), spot.z, facing + (loser ? Since * (2f + (k & 3)) : 0f) );
		Go[k] = new Vector4( 0f, -2f * FinaleHeight * u / FinaleDrop, 0f, loser ? Since * (5f + k) : 0f );
		Finale[k] = new Vector4( f.x, f.y, u > 0f ? Dropping : Waiting, 0f );
	}

	void Again()
	{
		Match++; Luck = (int)(Random.Hash( (uint)Frames, (uint)Match ) & 0xffffu);
		for ( int k = 0; k < Max; k++ ) Score[k] = 0;
		if ( SeatsWanted >= 2 ) Players = SeatsWanted;
		Floor = Roof; Phase = Lobby; PhaseAt = Clock;
		Seat( Roof );
	}

	void Listen()
	{
		if ( Bot[0] != 0 || TestTake > 0 ) return;
		var fx = Scene.First<SyntyEffects>();
		if ( Phase == Results ) { Wish[0] = new Vector4( 0f, 0f, 0f, Finale[0].z > 1.5f && sgKeyDown( 84 ) ? 1f : 0f ); return; }
		if ( (fx.IsValid() && fx.Open) || Phase == Title || Phase == Intro ) { Wish[0] = Vector4.Zero; return; }
		var cam = Scene.First<PartyCamera>();
		float yaw = radians( cam.IsValid() ? cam.Yaw + cam.Swing : 45f );
		var ahead = new Vector2( -sin( yaw ), -cos( yaw ) ); var side = new Vector2( cos( yaw ), -sin( yaw ) );
		float right = (sgKeyDown( 68 ) || sgKeyDown( 39 ) ? 1f : 0f) - (sgKeyDown( 65 ) || sgKeyDown( 37 ) ? 1f : 0f);
		float up = (sgKeyDown( 87 ) || sgKeyDown( 38 ) ? 1f : 0f) - (sgKeyDown( 83 ) || sgKeyDown( 40 ) ? 1f : 0f);
		var move = Capped( side * right + ahead * up, 1f );
		bool second = (sgKeyDown( 84 ) && Phase != Break && Phase != Fall) || (Mode == Field && (sgKeyDown( 70 ) || sgKeyDown( 69 ) || sgKeyDown( 13 ) || sgKeyDown( 16 )));
		Wish[0] = new Vector4( move.x, move.y, sgKeyDown( 32 ) ? 1f : 0f, second ? 1f : 0f );
	}

	/// <summary>A tutorial take: seat k holds the keys TutorialTakes has for this moment, pushed the way the camera shows them.</summary>
	void Puppet( int k, float dt )
	{
		var cam = Scene.First<PartyCamera>();
		float yaw = radians( cam.IsValid() ? cam.Yaw + cam.Swing : 45f );
		var ahead = new Vector2( -sin( yaw ), -cos( yaw ) ); var side = new Vector2( cos( yaw ), -sin( yaw ) );
		int frame = clamp( (int)floor( (Since - 0.5f * dt) * TutorialTakes.Rate ), 0, TutorialTakes.Frames - 1 );
		int keys = TutorialTakes.Keys[((TestTake - 1) * TutorialTakes.Seats + k) * TutorialTakes.Frames + frame];
		float right = ((keys & TutorialTable.KeyRight) != 0 ? 1f : 0f) - ((keys & TutorialTable.KeyLeft) != 0 ? 1f : 0f), up = ((keys & TutorialTable.KeyUp) != 0 ? 1f : 0f) - ((keys & TutorialTable.KeyDown) != 0 ? 1f : 0f);
		var move = Capped( side * right + ahead * up, 1f );
		Wish[k] = new Vector4( move.x, move.y, (keys & TutorialTable.KeyAction) != 0 ? 1f : 0f, (keys & TutorialTakes.KeyTaunt) != 0 ? 1f : 0f );
	}

	[Rolled]
	void Think( int k, float dt )
	{
		uint h = Random.Hash( (uint)(k * 97 + 11), (uint)Luck );
		float skill = 0.4f + 0.6f * Random.Float( h ), aggro = 0.25f + 0.75f * Random.Float( h + 1u );
		var press = Press[k];
		if ( State[k] == Falling )
		{
			Wish[k] = new Vector4( sin( Clock * 0.9f + k * 2.1f ) * 0.6f, cos( Clock * 0.7f + k * 1.3f ) * 0.6f, 0f, 0f );
			return;
		}
		if ( State[k] != Alive || Phase == Intro || Phase == Results ) { Wish[k] = Vector4.Zero; return; }
		bool slide = Mode == Slide, boat = Mode == Boat, calm = Phase == Title, lobby = Phase == Lobby;
		var at = Flat( At[k] ); var go = Flat( Go[k] );
		var hub = Safe.z > 0f ? new Vector2( Safe.x, Safe.y ) : Vector2.Zero;
		float room = Safe.z > 0f ? Safe.z : Half - 2.5f;
		uint r = Random.Hash( h + 9u, (uint)Frames );
		var mind = Mind[k]; var feet = Feet[k]; var poise = Poise[k];
		if ( Clock - feet.z > 0.5f )
		{
			bool pushing = length( new Vector2( Wish[k].x, Wish[k].y ) ) > 0.4f && !slide && !boat && Stunned[k] <= 0f;
			feet = new Vector4( at.x, at.y, Clock, pushing && length( at - new Vector2( feet.x, feet.y ) ) < 0.5f ? feet.w + 0.5f : 0f );
		}
		if ( feet.w >= 1f )
		{
			var aside = new Vector2( cos( At[k].w ), -sin( At[k].w ) ) * (Random.Float( r + 40u ) < 0.5f ? 3.5f : -3.5f) - new Vector2( sin( At[k].w ), cos( At[k].w ) ) * 1.5f;
			mind = new Vector4( -1f, Clock + 1f + Random.Float( r + 41u ), at.x + aside.x, at.y + aside.y );
			Mind[k] = mind; feet.w = 0f; poise.x = 0f;
		}
		int grudge = Clock < poise.w ? (int)poise.z - 1 : -1;
		if ( Clock >= mind.y )
		{
			float turn = 6.2832f * Random.Float( r + 20u ), far = sqrt( Random.Float( r + 21u ) ) * room * 0.6f;
			int pick = -1;
			float best = 1e9f;
			if ( !calm && Random.Float( r + 22u ) < (lobby ? aggro * 0.35f : 0.25f + aggro * 0.75f) )
				for ( int j = 0; j < Players; j++ )
				{
					if ( j == k || State[j] != Alive ) continue;
					var other = Flat( At[j] );
					float cost = length( other - at ) * (0.6f + 0.8f * Random.Float( r + 30u + (uint)j )) - length( other - hub ) * 0.5f * aggro;
					if ( cost < best ) { best = cost; pick = j; }
				}
			if ( grudge >= 0 && State[grudge] == Alive && !calm && Random.Float( r + 24u ) < 0.75f ) pick = grudge;
			mind = new Vector4( pick, Clock + (0.7f + 1.6f * Random.Float( r + 23u )) * (lobby || calm ? 2.5f : 1f), hub.x + sin( turn ) * far, hub.y + cos( turn ) * far );
			Mind[k] = mind;
		}
		int target = (int)floor( mind.x + 0.5f );
		if ( target >= 0 && State[target] != Alive ) target = -1;
		var want = Vector2.Zero; var toward = new Vector2( sin( At[k].w ), cos( At[k].w ) );
		float gap = 1e9f;
		if ( target >= 0 )
		{
			var prey = Flat( At[target] );
			gap = length( prey - at );
			toward = Unit( prey + Flat( Go[target] ) * (slide || boat ? 0.45f : 0.2f) - at );
			want = toward;
		}
		else
		{
			var off = new Vector2( mind.z, mind.w ) - at;
			float far = length( off );
			if ( far > 0.8f ) want = off / far * (calm ? 0.4f : 0.65f);
		}
		want += new Vector2( sin( Clock * 1.7f + k * 1.9f ), cos( Clock * 1.3f + k * 2.7f ) ) * (0.35f * (1f - skill));
		for ( int j = 0; j < Players; j++ )
		{
			if ( j == k || State[j] != Alive || Dash[j] <= 0f ) continue;
			var from = at - Flat( At[j] ); var rush = Flat( Go[j] );
			float far = length( from );
			if ( far > 4.5f || far < 0.01f || dot( rush, from ) < 0.7f * length( rush ) * far ) continue;
			if ( Random.Float( Random.Hash( h + 5u, (uint)(ActedAt[j] * 100f) ) ) > skill ) continue;
			want += new Vector2( -from.y, from.x ) / far * (Random.Float( h + 6u + (uint)j ) < 0.5f ? 1.4f : -1.4f);
		}
		float look = slide ? 0.55f + 0.5f * skill : boat ? 0.8f : 0.25f, buffer = (slide ? 3.4f : boat ? 3f : 1.4f) * (0.55f + 0.45f * skill);
		var soon = at + go * look; var inward = hub - soon;
		float danger = 0f;
		if ( Safe.z > 0f )
		{
			danger = 1f - smoothstep( 0f, buffer, Safe.z - length( inward ) );
			want = mix( want, Unit( inward ), danger );
		}
		if ( Avoid.z > 0f )
		{
			var away = soon - new Vector2( Avoid.x, Avoid.y );
			float near = 1f - smoothstep( 0f, buffer, length( away ) - Avoid.z );
			want = mix( want, Unit( away ), near );
			danger = max( danger, near );
		}
		want = Capped( want, 1f );
		var wish = slide ? Capped( (want * (SlideSpeed * (1f - 0.5f * danger)) - go) / 3.5f, 1f ) : want;
		bool act = false;
		bool ready = Clock - ActedAt[k] >= DashCooldown + 0.5f * (1f - aggro) && Stunned[k] <= 0f && (Phase == Play || lobby);
		float roll = Random.Float( r );
		if ( ready && target >= 0 && gap < (slide ? 4.2f : boat ? 6f : 2.7f) )
		{
			var heading = boat || length( go ) < 1f ? new Vector2( sin( At[k].w ), cos( At[k].w ) ) : Unit( go );
			var after = at + toward * (slide ? 5f : boat ? 3f : 2.6f);
			bool safe = (Safe.z <= 0f || length( after - hub ) < Safe.z - 0.4f) && (Avoid.z <= 0f || length( after - new Vector2( Avoid.x, Avoid.y ) ) > Avoid.z + 0.5f);
			if ( dot( heading, toward ) > 0.7f && (safe || Random.Float( r + 1u ) > skill) && roll < (lobby ? 1.2f : 2.5f + 5f * aggro) * dt ) { act = true; wish = toward; }
		}
		if ( slide && ready && !act && danger > 0.8f && dot( go, inward ) < -2.5f * length( inward ) && roll < skill * 6f * dt ) { act = true; wish = Unit( inward ); }
		if ( act && !slide && poise.x <= 0f ) { poise.x = Clock + 0.1f + 0.28f * (1f - skill); act = false; }
		else if ( poise.x > 0f )
		{
			act = Clock >= poise.x;
			wish = toward * (act ? 1f : 0.2f);
			if ( act || target < 0 || gap > 4.5f ) poise.x = 0f;
		}
		if ( Clock < poise.y && !act ) wish = Vector2.Zero;
		Feet[k] = feet; Poise[k] = poise;
		if ( act ) press.z = Clock + 0.12f;
		if ( (lobby || calm) && Random.Float( r + 2u ) < 0.02f * dt ) press.w = Clock + 1.2f;
		var now = act ? wish : mix( new Vector2( Wish[k].x, Wish[k].y ), wish, 1f - exp( -(5f + 9f * skill) * dt ) );
		Wish[k] = new Vector4( now.x, now.y, Clock < press.z ? 1f : 0f, Clock < press.w ? 1f : 0f );
		Press[k] = new Vector4( Press[k].x, Press[k].y, press.z, press.w );
	}

	void Step( int k, float dt )
	{
		bool slide = Mode == Slide, stunned = Stunned[k] > 0f;
		var at = Flat( At[k] ); var go = Flat( Go[k] );
		var wish = stunned ? Vector2.Zero : Capped( new Vector2( Wish[k].x, Wish[k].y ), 1f );
		float facing = At[k].w;
		bool held = Wish[k].z > 0.5f, pressed = held && Press[k].x < 0.5f;
		var counter = Scene.First<Diner>();
		if ( pressed && Mode == Dig ) ActedAt[k] = Clock;
		else if ( pressed && Floor == Diner && counter.IsValid() && counter.Takes( k ) ) { }
		else if ( pressed && Floor == Tictac ) { }
		else if ( pressed && Floor == Carousel ) { }
		else if ( pressed && Floor == Court ) { }
		else if ( pressed && Floor == Cue ) { }
		else if ( pressed && Floor == Alley ) { }
		else if ( pressed && Floor == Hands ) { }
		else if ( pressed && !stunned && Clock - ActedAt[k] >= DashCooldown && Phase != Title )
		{
			var way = length( wish ) > 0.2f ? Unit( wish ) : new Vector2( sin( facing ), cos( facing ) );
			ActedAt[k] = Clock; Dash[k] = DashSeconds;
			go = slide ? Capped( go + way * DashKick, 16f ) : way * DashSpeed;
			Sfx.At( Sounds.Dash, new Vector3( at.x, Ground + 1f, at.y ), Bot[k] == 0 ? 0.85f : 0.4f, (slide ? 1.12f : 0.96f) + 0.03f * k );
		}
		Dash[k] = max( Dash[k] - dt, 0f );
		var bell = Scene.First<Bell>();
		bool winds = Floor == Bell && bell.IsValid() && bell.Set && bell.Winds( k );
		if ( winds ) { wish = Vector2.Zero; go *= exp( -global::Bell.Brakes * dt ); }
		if ( slide )
		{
			float along = dot( go, Unit( wish ) );
			if ( Floor != Cue ) go += wish * (SlidePush * (along < SlideSpeed ? 1f : 0.15f) * dt);
			if ( Floor == Cue ) go = global::Cue.Rolled( go, dt );
			else go *= exp( -(stunned ? 0.3f : Floor == Bell ? global::Bell.Drag : 0.5f) * dt );
			go = Capped( go, Floor == Cue ? 26f : 17f );
		}
		else
		{
			float grip = stunned ? 3f : Dash[k] > 0f ? 1.5f : length( wish ) > 0.05f ? 13f : 16f;
			var office = Scene.First<Office>();
			bool desks = Mode == Dig && office.IsValid() && office.Set;
			go = mix( go, wish * (WalkSpeed * (desks ? office.Pace( k ) : 1f)), 1f - exp( -grip * dt ) );
			if ( desks )
			{
				var kept = office.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
			var arcade = Scene.First<Arcade>();
			if ( Floor == Arcade && arcade.IsValid() && arcade.Set )
			{
				var kept = arcade.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
			var dark = Scene.First<Dark>();
			if ( Floor == Dark && dark.IsValid() && dark.Set )
			{
				if ( Dash[k] <= 0f ) go = mix( go, wish * (WalkSpeed * dark.Pace( k )), 1f - exp( -grip * dt ) );
				var kept = dark.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
			var diner = Scene.First<Diner>();
			if ( Floor == Diner && diner.IsValid() && diner.Set )
			{
				if ( Dash[k] <= 0f ) go = mix( go, wish * (WalkSpeed * diner.Pace( k )), 1f - exp( -grip * dt ) );
				var kept = diner.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
			var soccer = Scene.First<Soccer>();
			if ( Floor == Soccer && soccer.IsValid() && soccer.Set )
			{
				var kept = soccer.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
			var lift = Scene.First<Lift>();
			if ( Floor == Lift && lift.IsValid() && lift.Set )
			{
				var kept = lift.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
			var court = Scene.First<Court>();
			if ( Floor == Court && court.IsValid() && court.Set )
			{
				var kept = court.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
			var ring = Scene.First<Hands>();
			if ( Floor == Hands && ring.IsValid() && ring.Set )
			{
				if ( !stunned ) go = mix( go, wish * (WalkSpeed * ring.Pace( this, k )), 1f - exp( -grip * dt ) );
				var kept = ring.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
			var dance = Scene.First<Conga>();
			if ( Floor == Conga && dance.IsValid() && dance.Set )
			{
				if ( Dash[k] <= 0f ) go = mix( go, wish * (WalkSpeed * dance.Pace( k )), 1f - exp( -grip * dt ) );
				var kept = dance.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
			var lane = Scene.First<Alley>();
			if ( Floor == Alley && lane.IsValid() && lane.Set )
			{
				var kept = lane.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
			var seesaw = Scene.First<Seesaw>();
			if ( Floor == Seesaw && seesaw.IsValid() && seesaw.Set )
			{
				go += seesaw.Drift( at, stunned ) * (1f - exp( -grip * dt ));
				var kept = seesaw.Kept( at + go * dt, k );
				go = (kept - at) / dt;
			}
		}
		at += go * dt;
		var carousel = Scene.First<Carousel>();
		bool spun = Floor == Carousel && carousel.IsValid() && carousel.Set;
		if ( spun ) at = carousel.Carried( at, k, dt );
		var table = Scene.First<Cue>();
		if ( Floor == Cue && table.IsValid() && table.Set && !table.Away( k ) )
		{
			var banked = table.Banked( at, go );
			at = new Vector2( banked.x, banked.y ); go = new Vector2( banked.z, banked.w );
		}
		if ( Floor == Roof )
		{
			if ( abs( at.x ) > Parapet ) { at.x = clamp( at.x, -Parapet, Parapet ); go.x *= -0.35f; }
			if ( abs( at.y ) > Parapet ) { at.y = clamp( at.y, -Parapet, Parapet ); go.y *= -0.35f; }
		}
		if ( stunned ) facing += 9f * dt;
		else if ( slide && length( wish ) > 0.2f ) facing = Turned( facing, atan( wish.x, wish.y ), (Floor != Cue ? 8f : held ? 1.6f : 3.6f) * dt );
		else if ( length( go ) > 0.6f ) facing = Turned( facing, atan( go.x, go.y ), (slide ? 6f : 14f) * dt );
		var plate = Scene.First<Seesaw>();
		var pins = Scene.First<Alley>();
		At[k] = new Vector4( at.x, Ground + (spun ? carousel.Height( k ) : Floor == Alley && pins.IsValid() && pins.Set ? pins.Height( k ) : Floor == Seesaw && plate.IsValid() ? plate.Rise( at ) : 0f), at.y, facing );
		Go[k] = new Vector4( go.x, 0f, go.y, 0f );
	}

	/// <summary>A body a blast threw: it flies, comes down on the office's floor and lies there until the floor goes.</summary>
	void Flung( int k, float dt )
	{
		var at = At[k]; var go = Go[k];
		if ( at.y <= Ground && go.y <= 0f ) { At[k] = new Vector4( at.x, Ground, at.z, at.w ); Go[k] = new Vector4( 0f, 0f, 0f, go.w ); return; }
		float reach = Half - Reach, east = Floor == Arcade ? ArcadeTable.Lane - Reach : reach;
		go = new Vector4( go.x * exp( -0.6f * dt ), go.y - 24f * dt, go.z * exp( -0.6f * dt ), go.w + 9f * dt );
		at = new Vector4( clamp( at.x + go.x * dt, -reach, east ), max( at.y + go.y * dt, Ground ), clamp( at.z + go.z * dt, -reach, reach ), at.w + 3f * dt );
		if ( at.y <= Ground && go.y < 0f ) { Lands++; Sfx.At( Sounds.Thud, new Vector3( at.x, Ground, at.z ), 0.6f, 0.8f + 0.06f * k ); go = new Vector4( 0f, 0f, 0f, go.w ); }
		At[k] = at; Go[k] = go;
	}

	void Sunk( int k, float dt )
	{
		var at = At[k]; var go = Go[k];
		bool lands = Floor + 1 < Floors;
		float low = lands ? Level( Floor + 1 ) : Ground - 12f;
		if ( at.y <= low ) return;
		var rest = Ringed( new Vector2( at.x, at.z ) );
		float drag = exp( -1.5f * dt ), pull = 1f - exp( -2.5f * dt );
		go = new Vector4( go.x * drag, go.y - 22f * dt, go.z * drag, go.w + 7f * dt );
		at = new Vector4( mix( at.x + go.x * dt, rest.x, pull ), at.y + go.y * dt, mix( at.z + go.z * dt, rest.y, pull ), at.w + 2f * dt );
		if ( at.y > low ) { At[k] = at; Go[k] = go; return; }
		At[k] = new Vector4( at.x, low, at.z, at.w );
		Go[k] = Vector4.Zero;
		if ( !lands ) return;
		Lands++;
		Sfx.At( Sounds.Thud, new Vector3( at.x, low, at.z ), 0.6f, 0.8f + 0.06f * k );
	}

	void Descend( int k, float dt )
	{
		bool lands = Floor + 1 < Floors;
		float fallen = Fallen;
		var lean = Lean[k];
		if ( lean.z < 0.5f )
		{
			if ( State[k] == Down && lands && At[k].y <= Level( Floor + 1 ) + 0.05f )
			{
				State[k] = Falling; Go[k] = Vector4.Zero; Lean[k] = new Vector4( 0f, 0f, 2f, 0f );
				return;
			}
			float starts = State[k] == Down ? 0f : Mode == Boat ? Drop[k].w : Loosens( Flat( At[k] ) ) + 0.05f;
			if ( Phase != Fall && fallen < starts ) return;
			Drop[k] = new Vector4( At[k].x, At[k].y, At[k].z, fallen );
			lean = new Vector4( 0f, 0f, 1f, 0f );
			State[k] = Falling; Dash[k] = 0f; Stunned[k] = 0f;
			Go[k] = new Vector4( Go[k].x, 0f, Go[k].z, 0f );
		}
		if ( lean.z > 1.5f ) { Lean[k] = lean; return; }
		var spot = Spot[k]; var drop = Drop[k]; var was = At[k];
		float u = clamp( (fallen - drop.w) / max( spot.z - drop.w, 0.5f ), 0f, 1f ), glide = u * u * (3f - 2f * u);
		float bottom = Level( Floor + 1 ) - (lands ? 0f : 12f);
		var steer = Capped( new Vector2( lean.x, lean.y ) + new Vector2( Wish[k].x, Wish[k].y ) * (3.5f * dt), 2.6f );
		var to = Settled( new Vector2( spot.x + steer.x, spot.y + steer.y ), k, Floor + 1 );
		var now = new Vector3( mix( drop.x, to.x, glide ), min( drop.y - 0.8f * u, mix( Ground, bottom, u * u * sqrt( u ) ) ), mix( drop.z, to.y, glide ) );
		float tumble = Go[k].w + spot.w * dt;
		if ( u >= 1f && lands )
		{
			At[k] = new Vector4( now.x, bottom, now.z, was.w );
			Go[k] = Vector4.Zero;
			Lean[k] = new Vector4( steer.x, steer.y, 2f, 0f );
			Lands++;
			Sfx.At( Sounds.Land, new Vector3( now.x, bottom, now.z ), 0.9f, 0.88f + 0.05f * k );
			Sfx.At( Sounds.Thud, new Vector3( now.x, bottom, now.z ), 0.7f, 0.8f + 0.06f * k );
			Shake = max( Shake, 0.4f );
			return;
		}
		At[k] = new Vector4( now.x, now.y, now.z, was.w + spot.w * 0.3f * dt );
		Go[k] = new Vector4( (now.x - was.x) / dt, (now.y - was.y) / dt, (now.z - was.z) / dt, tumble );
		Lean[k] = new Vector4( steer.x, steer.y, 1f, 0f );
	}

	[Rolled]
	void Collide()
	{
		bool slide = Mode == Slide, turned = (Frames & 1) == 1;
		float wide = (Floor == Bell ? global::Bell.Ball : Floor == Cue ? global::Cue.Ball : Reach) * 2f;
		for ( int u = 0; u < Players; u++ )
			for ( int v = u + 1; v < Players; v++ )
			{
				int i = turned ? Players - 1 - u : u, j = turned ? Players - 1 - v : v;
				if ( State[i] != Alive || State[j] != Alive ) continue;
				var a = Flat( At[i] ); var b = Flat( At[j] );
				var off = b - a;
				float far = length( off );
				if ( far >= wide ) continue;
				var n = Unit( off );
				float lap = (wide - far) * 0.5f;
				a -= n * lap; b += n * lap;
				var va = Flat( Go[i] ); var vb = Flat( Go[j] );
				if ( Floor == Cue )
				{
					var rel = va - vb;
					float fast = dot( rel, rel ), nears = dot( off, rel ), short0 = dot( off, off ) - wide * wide;
					if ( fast > 1e-4f && nears > 0f ) n = Unit( off + rel * min( (-nears + sqrt( max( nears * nears - fast * short0, 0f ) )) / fast, 0.05f ) );
				}
				float closing = dot( va - vb, n );
				bool first = Dash[i] > 0f && dot( va, n ) > 3f, second = Dash[j] > 0f && dot( vb, n ) < -3f;
				var mid = new Vector3( (a.x + b.x) * 0.5f, Ground + 1f, (a.y + b.y) * 0.5f );
				if ( first || second )
				{
					float power = slide ? SlideShove : WalkShove, dizzy = slide ? 0.5f : 0.45f;
					if ( first && second )
					{
						va = n * (-power * 0.7f); vb = n * (power * 0.7f);
						Stunned[i] = max( Stunned[i], dizzy ); Stunned[j] = max( Stunned[j], dizzy );
					}
					else if ( first )
					{
						vb = vb * 0.2f + n * (power + max( closing - 8f, 0f ) * 0.35f); va = va * (slide ? 0.3f : 0.12f);
						Stunned[j] = max( Stunned[j], dizzy );
						if ( Bot[i] != 0 && Random.Float( Random.Hash( (uint)(Frames + i), 5u ) ) < 0.35f ) Press[i] = new Vector4( Press[i].x, Press[i].y, Press[i].z, Clock + 1f );
						Poise[i] = new Vector4( 0f, Clock + 0.3f + 0.5f * Random.Float( Random.Hash( (uint)(Frames + i), 6u ) ), Poise[i].z, Poise[i].w );
						Poise[j] = new Vector4( 0f, 0f, i + 1, Clock + 7f );
					}
					else
					{
						va = va * 0.2f - n * (power + max( closing - 8f, 0f ) * 0.35f); vb = vb * (slide ? 0.3f : 0.12f);
						Stunned[i] = max( Stunned[i], dizzy );
						if ( Bot[j] != 0 && Random.Float( Random.Hash( (uint)(Frames + j), 5u ) ) < 0.35f ) Press[j] = new Vector4( Press[j].x, Press[j].y, Press[j].z, Clock + 1f );
						Poise[j] = new Vector4( 0f, Clock + 0.3f + 0.5f * Random.Float( Random.Hash( (uint)(Frames + j), 6u ) ), Poise[j].z, Poise[j].w );
						Poise[i] = new Vector4( 0f, 0f, j + 1, Clock + 7f );
					}
					Dash[i] = 0f; Dash[j] = 0f;
					Shoves++;
					Sfx.At( Sounds.Shove, mid, Floor == Conga ? 0.45f : 1f, 0.92f + 0.03f * (i + j) );
					Sfx.At( slide ? Sounds.BodySlap : Sounds.Hit, mid, Floor == Conga ? 0.35f : 0.8f, 1f );
					Shake = max( Shake, 0.55f );
				}
				else if ( closing > 0f )
				{
					float bounce = Floor == Cue ? global::Cue.Bounce : slide ? 0.85f : 0.2f, kick = (1f + bounce) * closing * 0.5f;
					va -= n * kick; vb += n * kick;
					if ( closing > 4.5f )
					{
						Hits++;
						if ( Floor != Bell && Floor != Cue && Floor != Alley && Floor != Conga && Floor != Hands ) Sfx.At( slide ? Sounds.BodySlap : Sounds.Hit, mid, clamp( closing / 10f, 0.35f, 1f ), 0.95f + 0.02f * (i + j) );
						Shake = max( Shake, clamp( closing / 22f, 0.15f, 0.45f ) );
					}
				}
				At[i] = new Vector4( a.x, At[i].y, a.y, At[i].w ); At[j] = new Vector4( b.x, At[j].y, b.y, At[j].w );
				Go[i] = new Vector4( va.x, Go[i].y, va.y, Go[i].w ); Go[j] = new Vector4( vb.x, Go[j].y, vb.y, Go[j].w );
			}
	}

	void Rule()
	{
		bool held = TestPhase >= 0;
		if ( TestCrack > 0f && Clock >= TestCrack && Floor == TestFloor && (Phase == Lobby || Phase == Play) ) Crack();
		if ( Phase == Intro ) { if ( !held && Since >= IntroSeconds ) { Phase = Play; PhaseAt = Clock; } }
		else if ( Phase == Play && Floor != Roof )
		{
			if ( DecidedAt <= 0f && Standing <= 1 )
			{
				DecidedAt = Clock;
				for ( int k = 0; k < Players; k++ ) if ( State[k] == Alive && Bot[k] != 0 ) Press[k] = new Vector4( Press[k].x, Press[k].y, Press[k].z, Clock + 1.5f );
			}
			if ( !held && (Left <= 0f || (!TestFull && DecidedAt > 0f && Clock - DecidedAt >= DecidedSeconds)) ) Crack();
		}
		else if ( Phase == Break ) { if ( !held && Since >= BreakSeconds ) { Phase = Fall; PhaseAt = Clock; } }
		else if ( Phase == Fall ) { if ( !held && Since >= Falls ) Arrive(); }
		else if ( Phase == Results )
		{
			var menu = Scene.First<Menu>();
			bool asked = !(menu.IsValid() && menu.Up) && (sgKeyPressed( 32 ) > 0.5f || sgKeyPressed( 13 ) > 0.5f);
			if ( !held && (Since >= CrownAt + FinaleHold || (asked && Since >= CrownAt + FinaleSkip)) ) Again();
		}
	}

	protected override void OnUpdate()
	{
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		if ( !Started ) Begun();
		Clock += dt; Frames++;
		Shake = max( Shake - dt * 2.2f, 0f );
		Rule();
		Listen();
		bool digging = Steered( Floor ) && (Phase == Play || Phase == Intro);
		for ( int k = 0; k < Loop.Rolled( Players ); k++ ) { if ( TestTake > 0 && Phase == Play && TutorialTakes.Plays[(TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed ) Puppet( k, dt ); else if ( Bot[k] != 0 && !digging ) Think( k, dt ); }
		bool breaking = Phase == Break || Phase == Fall, moving = !Carried( Mode ) && (Phase == Title || Phase == Lobby || Phase == Play || Phase == Break);
		for ( int k = 0; k < Loop.Rolled( Players ); k++ )
		{
			Stunned[k] = max( Stunned[k] - dt, 0f );
			if ( Phase == Results ) Staged( k );
			if ( breaking && State[k] != Absent ) Descend( k, dt );
			if ( State[k] == Alive && moving ) Step( k, dt );
			else if ( State[k] == Down && Thrown( Floor ) && !breaking ) Flung( k, dt );
			else if ( State[k] == Down && !Carried( Mode ) && !breaking ) Sunk( k, dt );
			bool taunts = Wish[k].w > 0.5f;
			if ( taunts && Press[k].y < 0.5f && State[k] == Alive && !Carried( Mode ) && Phase != Title ) Sfx.At( Sounds.TauntLaugh + (k & 3), new Vector3( At[k].x, At[k].y + 1.5f, At[k].z ), Bot[k] == 0 ? 0.7f : 0.3f, 0.96f + 0.02f * (k >> 2) );
			if ( Carried( Mode ) && State[k] == Alive && Wish[k].z > 0.5f && Press[k].x < 0.5f ) ActedAt[k] = Clock;
			if ( Mode == Field && State[k] == Alive && !breaking && Phase != Break )
			{
				var war = Scene.First<War>();
				if ( war.IsValid() && war.Set ) { At[k] = war.Body( k ); Go[k] = war.Going( k ); }
			}
			if ( Mode == Flight && State[k] == Alive && !breaking && Phase != Break )
			{
				var sky = Scene.First<Sky>();
				if ( sky.IsValid() && sky.Set ) { At[k] = sky.Body( k ); Go[k] = sky.Going( k ); }
			}
			if ( Mode == Hop && State[k] == Alive && !breaking && Phase != Break )
			{
				var lava = Scene.First<Lava>();
				if ( lava.IsValid() && lava.Set ) { At[k] = lava.Body( k ); Go[k] = lava.Going( k ); }
			}
			if ( Mode == Ride && State[k] == Alive && !breaking && Phase != Break )
			{
				var moto = Scene.First<Moto>();
				if ( moto.IsValid() && moto.Set ) { At[k] = moto.Body( k ); Go[k] = moto.Going( k ); }
			}
			if ( Mode == Board && State[k] == Alive && !breaking && Phase != Break )
			{
				var skate = Scene.First<Skate>();
				if ( skate.IsValid() && skate.Set ) { At[k] = skate.Body( k ); Go[k] = skate.Going( k ); }
			}
			if ( Mode == Drive && State[k] == Alive && !breaking && Phase != Break )
			{
				var race = Scene.First<Race>();
				if ( race.IsValid() && race.Set ) { At[k] = race.Body( k ); Go[k] = race.Going( k ); }
			}
			if ( Mode == Boat && State[k] == Alive && !breaking && Phase == Play )
			{
				var flood = Scene.First<Flood>();
				if ( flood.IsValid() && flood.Set ) { At[k] = flood.Rider( k ); Go[k] = new Vector4( flood.BoatGo[k].x, 0f, flood.BoatGo[k].y, 0f ); }
			}
			Press[k] = new Vector4( Wish[k].z > 0.5f ? 1f : 0f, taunts ? 1f : 0f, Press[k].z, Press[k].w );
		}
		if ( moving ) Collide();
		int standing = 0;
		for ( int k = 0; k < Max; k++ ) if ( State[k] == Alive ) standing++;
		Standing = standing;
	}
}
