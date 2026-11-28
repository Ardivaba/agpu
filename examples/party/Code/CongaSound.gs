using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the conga sounds like, heard from Conga's ledgers and never written into its rules. The music carries the
/// floor; over it there is the room: a crowd having a good time, struck again and again so that it never stops,
/// louder when a wave of guests comes, after a big robbery and all through the round's last seconds. A guest who
/// joins a line is a cork, a glass and two feet stepping in, a note higher for every guest the line already has, so
/// a line that grows climbs a scale; a rival's is the cork alone, low, and only so many in a second. A cut is the
/// event: the snatch, a crack and a smack as the line is cut, then the taken guests running over, a footfall each up to four,
/// climbing, and the cork on the note of the line they have made; three or more and the room cheers, six or more
/// and it roars. Whoever plays being robbed is another thing altogether: a low thud and a slam, the line torn away
/// low, the footfalls falling, fading and slowing as they leave, and the room going "ooh" or groaning. A rival
/// robbing a rival is the snatch alone, low, thinned out and lower still for a moment after a cut of whoever plays;
/// only a big one stirs the room, and not often. Whoever plays dawdling with a line hears two soft ticks, the second
/// higher, before a guest strolls off: the cork an octave down, a slip of cloth and two footfalls dying away; a
/// rival's is next to nothing. The lead changing hands is one wooden bang with a clack on it:
/// high and with a slam under it when whoever plays takes it, low and dull when they lose it, small between rivals.
/// The last seconds begin with a slam and a swell from under the floor, and from then a wood block ticks, quicker
/// and higher to the end. The round ends in the room cheering the winner's line, whole when whoever plays has won.
/// Nothing is placed in the world and no voice goes round: every sound is struck once.
/// </summary>
[Title( "Conga Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 47 )]
public sealed class CongaSound : GpuComponent
{
	public const int Lanes = 4, Steps = 0, Flee = 1, Tail = 2, Echo = 3, Log = 128, Ring = 32;
	/// <summary>What every sound of the floor is turned down to; what the room is turned down to besides.</summary>
	public const float Whole = 0.72f, Air = 1f;
	/// <summary>The room: struck every RoomEvery seconds, RoomLow loud at the least, RoomSwell more when it is stirred, RoomLate more in the last seconds; it calms by Calms a second.</summary>
	public const float RoomEvery = 1.7f, RoomLow = 0.45f, RoomSwell = 0.25f, RoomLate = 0.2f, Calms = 0.35f;
	/// <summary>How many of the rivals' joins and cuts together are heard in a second and how many may be struck at once; no sound of a rival's is struck once Spare have been in the last second, the room's roar for a rival once Stir have, the lesser layers of a join and of the lead once Trim have, no tick of the last seconds once Throb have, no footfall once Ceiling have.</summary>
	public const float Thins = 2.5f, Throng = 2f;
	public const int Spare = 5, Stir = 7, Trim = 10, Throb = 13, Ceiling = 14;
	/// <summary>A cut of this many guests makes the room cheer, of this many roar; a line's scale stops climbing after Climbs guests; at most Running footfalls are heard.</summary>
	public const int CheerFrom = 3, RoarFrom = 6, Climbs = 15, Running = 4;
	/// <summary>The room answers a cut Answers seconds after it.</summary>
	public const float Answers = 0.14f;
	/// <summary>The rivals' sounds are Ducked for Ducks seconds after a cut of whoever plays; the room roars for rivals once in RoarRests seconds, the lead between rivals is heard once in LedRests.</summary>
	public const float Ducked = 0.45f, Ducks = 1.2f, RoarRests = 4f, LedRests = 1.5f;
	/// <summary>Whoever plays is warned as their dawdling passes WarnFirst and WarnLast of what bores a guest.</summary>
	public const float WarnFirst = 0.6f, WarnLast = 0.85f;
	/// <summary>The last seconds' tick: seconds between two at the start and at the end.</summary>
	public const float PulseSlow = 1f, PulseQuick = 0.33f;
	/// <summary>The rehearsal: seconds of the track alone, seconds before its first sound, and its places.</summary>
	public const float TestRoom = 3f, TestLead = 6f;
	public const int TestJoin = 1, TestCut = 7, TestRobbed = 11, TestRivals = 15, TestLed = 17, TestBusy = 20, TestFinal = 22, TestWon = 32, TestLost = 36, TestLeft = 40;
	static readonly float[] Scale = { 1f, 1.1225f, 1.2599f, 1.3348f, 1.4983f, 1.6818f, 1.8877f };
	static readonly float[] TestLines = { 1f, 2f, 3f, 8f, 15f };
	static readonly float[] TestTaken = { 1f, 3f, 8f };

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off), after three seconds of the track alone and three more of the room: a wave of guests; whoever plays joined by a first, second, third, eighth and fifteenth guest, a rival by a third; whoever plays cutting off one guest, three and eight (two places); whoever plays robbed of one, three and eight (two places); a rival robbing a rival of two and of eight; whoever plays taking the lead, losing it, a rival taking it from a rival; a busy moment, everything at once (two places); the last twelve seconds; the round won by whoever plays (four places) and by a rival (four places); whoever plays dawdling, warned twice, a guest leaving their line of five, and one leaving a rival's.</summary>
	[Property] public float TestEvery { get; set; }
	/// <summary>For pictures: the room is not heard.</summary>
	[Property] public bool TestNoRoom { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Place;       // the rehearsal's place + 1
	[Local] public int Sounded;     // sounds struck this round
	[Local] public int Dropped;     // sounds left out because the second was full
	[Local] public int Thinned;     // rivals' joins and cuts not struck this round
	[Local] public int Rooms;       // times the room was struck this round
	[Local] public int Pulses;      // ticks of the last seconds this round
	[Local] public int Sec;         // the second of the round being counted
	[Local] public int Most;        // the most sounds struck within any one second this round
	[Local] public float Now;       // the Clock
	[Local] public int Head;        // the seat that led when the lead was last heard (-1: nobody)
	[Local] public bool Late;       // the last seconds have begun
	[Local] public bool Over;       // the round is won
	[Local] public float Crowd;     // rivals' joins and cuts struck of late
	[Local] public float Swell;     // how stirred the room is, 0..1
	[Local] public float RoomNext;  // Clock the room is struck next
	[Local] public float PulseNext; // Clock of the next tick
	[Local] public float Ends;      // Clock the round ends
	[Local] public float MineAt;    // Clock of the last cut whoever plays made or suffered
	[Local] public float JoinAt;    // Clock whoever plays was last joined
	[Local] public float RoarAt;    // Clock the room last roared for rivals
	[Local] public float LedAt;     // Clock the lead was last heard changing between rivals
	[Local] public float Dawdled;   // how long whoever plays had dawdled a frame ago, of what bores a guest
	[Buffer( Log )] public float[] Per;        // sounds struck in each second of the round
	[Buffer( Ring )] public float[] Struck;    // Clock of each of the last sounds struck
	[Buffer( Lanes )] public Vector4[] Lane;     // a run of beats still to be struck: how many, Clock of the next, seconds between them, the sound
	[Buffer( Lanes )] public Vector4[] LaneIs;   // its volume, the next beat's pitch, how far a beat's pitch strays
	[Buffer( Lanes )] public Vector4[] LaneBy;   // what the volume, the pitch and the seconds between are multiplied by from beat to beat

	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	static bool Plays( Party party, int k ) => k >= 0 && k < party.Players && party.Bot[k] == 0;
	/// <summary>Every seat's own note.</summary>
	static float Note( int k ) => 0.95f + 0.02f * k;
	/// <summary>The note of a line this many guests long: a step up a major scale for every guest.</summary>
	public static float Rung( int guests )
	{
		int n = clamp( guests - 1, 0, Climbs - 1 ), octave = n / 7;
		return 0.8f * Scale[n - 7 * octave] * (octave == 0 ? 1f : octave == 1 ? 2f : 4f);
	}
	/// <summary>How big a cut of this many guests is, 0..1.</summary>
	public static float Haul( float taken ) => clamp( (taken - 1f) / 4f, 0f, 1f );

	/// <summary>How many sounds were struck in the last second.</summary>
	int Busy()
	{
		int n = 0;
		for ( int i = 0; i < Ring; i++ ) if ( Now - Struck[i] < 1f ) n++;
		return n;
	}
	void Dry( int sound, float volume, float pitch )
	{
		if ( volume < 0.004f ) return;
		Sfx.Flat( sound, volume * Whole, pitch );
		Struck[Sounded % Ring] = Now; Sounded++;
		Per[Sec] = Per[Sec] + 1f;
	}
	/// <summary>A sound that is left out once `most` have been struck in the last second.</summary>
	void Soft( int sound, float volume, float pitch, int most )
	{
		if ( Busy() >= most ) { Dropped++; return; }
		Dry( sound, volume, pitch );
	}
	/// <summary>A run of beats of one sound, the first struck at `first`, every beat's pitch straying by up to `strays` of itself.</summary>
	void Runs( int lane, int beats, float gap, int sound, float volume, float pitch, float fades, float climbs, float slows, float strays, float first )
	{
		Lane[lane] = new Vector4( beats, first, gap, sound );
		LaneIs[lane] = new Vector4( volume, pitch, strays, 0f );
		LaneBy[lane] = new Vector4( fades, climbs, slows, 0f );
	}
	/// <summary>The room's answer, a moment from now.</summary>
	void Answer( int sound, float volume, float pitch, float now )
	{
		Runs( Echo, 1, 0.1f, sound, volume, pitch, 1f, 1f, 1f, 0f, now + Answers );
	}
	void Hush()
	{
		for ( int i = 0; i < Lanes; i++ ) Lane[i] = Vector4.Zero;
	}

	/// <summary>Whether one more of the rivals' joins or cuts is struck now.</summary>
	bool Room()
	{
		if ( Crowd > Throng ) { Thinned++; return false; }
		Crowd += 1f;
		return true;
	}

	/// <summary>The room, struck again when it is due: `air` of the whole.</summary>
	void Murmurs( float air, float now )
	{
		if ( now < RoomNext || TestNoRoom ) return;
		RoomNext = now + RoomEvery * (1f + 0.08f * Vary( 61, now ));
		float loud = (RoomLow + RoomSwell * clamp( Swell, 0f, 1f ) + (Late ? RoomLate : 0f)) * Air * air;
		Dry( (Rooms & 1) == 0 ? Sounds.StreetCrowd : Sounds.CrowdMurmur, (Rooms & 1) == 0 ? loud : loud * 0.85f, (Late ? 1.05f : 1f) + 0.03f * Vary( 63, now ) );
		Rooms++;
	}

	/// <summary>The last seconds' tick, quicker and higher the less of the round is left.</summary>
	void Pulse( float now )
	{
		float left = Ends - now;
		if ( !Late || Over || left <= 0.05f || now < PulseNext ) return;
		float near = 1f - clamp( left / Conga.LastSeconds, 0f, 1f );
		PulseNext = now + mix( PulseSlow, PulseQuick, near );
		bool last = left < 3f;
		Soft( Sounds.RoofCountdown, (last ? 0.5f : 0.24f) + 0.22f * near, (last ? 1f : 0.8f) + 0.45f * near, Throb );
		Pulses++;
	}

	/// <summary>A wave of guests has come; the round's first is only the room.</summary>
	void Arrives( bool first, float now )
	{
		Swell = max( Swell, first ? 0.5f : 1f );
		RoomNext = min( RoomNext, now + 0.15f );
		if ( !first ) Dry( Sounds.DinerCheer, 0.4f, 1f + 0.02f * Vary( 65, now ) );
	}

	/// <summary>A guest joined a line that is now this many long.</summary>
	void Picks( bool mine, int guests, float now )
	{
		float note = Rung( guests );
		if ( !mine )
		{
			if ( Room() ) Soft( Sounds.ColourPick, 0.22f * (now < MineAt + Ducks ? Ducked : 1f), note, Spare );
			return;
		}
		Dry( Sounds.ColourPick, 0.5f, note );
		Soft( Sounds.GlassClink, 0.17f, 0.75f * note, Trim );
		if ( now >= JoinAt + 0.3f && now >= MineAt + 0.5f ) Soft( Sounds.LavaTap, 0.24f, 1.1f + 0.03f * Vary( 67, now ), Trim );
		JoinAt = now;
	}

	/// <summary>Whoever plays cut this many guests off a rival's line; their own is now `guests` long.</summary>
	void Takes( float taken, int guests, float now )
	{
		float big = Haul( taken );
		int beats = clamp( (int)taken, 1, Running );
		MineAt = now;
		Dry( Sounds.SoccerNet, 0.36f + 0.14f * big, 1.45f - 0.2f * big );
		Dry( Sounds.SkatePop, 0.42f + 0.08f * big, 1.25f );
		Dry( Sounds.LavaBonk, 0.24f + 0.16f * big, 1f - 0.1f * big );
		if ( taken > 2.5f ) Dry( Sounds.Hit, 0.1f + 0.14f * big, 0.85f );
		Runs( Steps, beats, 0.075f, Sounds.LavaStep, 0.4f, 1f, 1f, 1.07f, 0.97f, 0.03f, now + 0.09f );
		Runs( Tail, 1, 0.1f, Sounds.ColourPick, 0.45f, Rung( guests ), 1f, 1f, 1f, 0f, now + 0.12f + 0.075f * beats );
		if ( taken >= RoarFrom ) { Answer( Sounds.SoccerRoar, 0.5f + 0.35f * clamp( (taken - RoarFrom) / 8f, 0f, 1f ), 1f, now ); Swell = 1f; }
		else if ( taken >= CheerFrom ) { Answer( Sounds.SkateCheer, 0.7f + 0.1f * (taken - CheerFrom), 1f, now ); Swell = max( Swell, 0.7f ); }
	}

	/// <summary>Whoever plays was robbed of this many guests.</summary>
	void Loses( float taken, float now )
	{
		float big = Haul( taken );
		MineAt = now;
		Dry( Sounds.Thud, 0.48f, 0.62f );
		Dry( Sounds.FloorSlam, 0.16f + 0.1f * big, 0.7f );
		Dry( Sounds.SoccerNet, 0.32f + 0.1f * big, 0.72f );
		Runs( Steps, clamp( (int)taken, 1, Running ), 0.085f, Sounds.LavaStep, 0.36f, 0.95f, 0.82f, 0.93f, 1.08f, 0.03f, now + 0.1f );
		Lane[Tail] = Vector4.Zero;
		if ( taken >= RoarFrom ) { Answer( Sounds.SoccerGroan, 0.5f + 0.3f * clamp( (taken - RoarFrom) / 8f, 0f, 1f ), 0.95f, now ); Swell = 1f; }
		else if ( taken >= CheerFrom ) Answer( Sounds.CrowdOoh, 0.28f + 0.08f * (taken - CheerFrom), 0.9f, now );
	}

	/// <summary>A guest strolled off a line that dawdled and is now this many long.</summary>
	void Strays( bool mine, int guests, float now )
	{
		if ( !mine ) { if ( Room() ) Soft( Sounds.LavaTap, 0.07f, 0.8f, Spare ); return; }
		Dry( Sounds.ColourPick, 0.3f, 0.5f * Rung( guests + 1 ) );
		Soft( Sounds.TauntDab, 0.22f, 0.8f, Trim );
		if ( Lane[Steps].x < 0.5f ) Runs( Steps, 2, 0.17f, Sounds.LavaStep, 0.2f, 0.85f, 0.7f, 0.9f, 1.15f, 0.03f, now + 0.12f );
	}

	/// <summary>Whoever plays has dawdled from `was` to `much` of what bores a guest: a soft tick as it passes each warning.</summary>
	void Warns( float was, float much )
	{
		if ( was < WarnFirst && much >= WarnFirst ) Soft( Sounds.UiHover, 0.28f, 0.8f, Trim );
		else if ( was < WarnLast && much >= WarnLast ) Soft( Sounds.UiHover, 0.36f, 1.05f, Trim );
	}

	/// <summary>A rival cut this many guests off a rival's line.</summary>
	void Snatches( int seat, float taken, float now )
	{
		float big = Haul( taken ), note = Note( seat );
		bool ducked = now < MineAt + Ducks;
		float loud = ducked ? Ducked : 1f;
		if ( Room() )
		{
			Soft( Sounds.SoccerNet, (0.12f + 0.1f * big) * loud, 1.2f * note, Spare );
			Soft( Sounds.SkatePop, (0.1f + 0.1f * big) * loud, note, Spare );
			if ( taken > 3.5f && Lane[Flee].x < 0.5f ) Runs( Flee, 3, 0.08f, Sounds.LavaStep, 0.14f * loud, 1.1f * note, 0.9f, 1.05f, 1f, 0.03f, now + 0.09f );
		}
		if ( taken < RoarFrom || ducked || now < RoarAt + RoarRests ) return;
		RoarAt = now; Swell = max( Swell, 0.7f );
		Soft( Sounds.SoccerRoar, 0.22f + 0.2f * clamp( (taken - RoarFrom) / 16f, 0f, 1f ), 1.08f, Stir );
	}

	/// <summary>The lead has changed hands.</summary>
	void Leads( bool mine, bool lost, float now )
	{
		if ( mine )
		{
			Dry( Sounds.SoccerBoards, 0.4f, 1.3f );
			Soft( Sounds.FlipperClack, 0.4f, 1.15f, Trim );
			if ( now >= MineAt + 0.5f ) Soft( Sounds.FloorSlam, 0.3f, 1.1f, Trim );
		}
		else if ( lost )
		{
			Dry( Sounds.SoccerBoards, 0.4f, 0.7f );
			Soft( Sounds.FlipperClack, 0.35f, 0.8f, Trim );
			if ( now >= MineAt + 0.5f ) Soft( Sounds.Thud, 0.3f, 0.55f, Trim );
		}
		else if ( now >= LedAt + LedRests )
		{
			LedAt = now;
			Soft( Sounds.FlipperClack, 0.26f, 1f, Spare );
			Soft( Sounds.SoccerBoards, 0.2f, 1f, Spare );
		}
	}

	/// <summary>An event of the ring: `other` and `much` are what the ring's EventIs holds in z and w, `guests` how long the seat's line is now, `first` whether the round has only begun.</summary>
	void Heard( Party party, int what, int seat, int other, float much, int guests, bool first, float now )
	{
		bool mine = Plays( party, seat );
		if ( Over ) return;
		if ( what == Conga.Came ) Arrives( first, now );
		else if ( what == Conga.Final )
		{
			Late = true; PulseNext = now + 0.5f; Swell = 1f;
			RoomNext = min( RoomNext, now + 0.2f );
			Dry( Sounds.FloorSlam, 0.55f, 0.8f );
			Dry( Sounds.LavaSurge, 0.15f, 1f );
			Dry( Sounds.SkateCheer, 0.6f, 0.95f );
		}
		else if ( seat < 0 || seat >= Party.Max ) return;
		else if ( what == Conga.Joined ) Picks( mine, guests, now );
		else if ( what == Conga.Cut )
		{
			if ( mine ) Takes( much, guests, now );
			else if ( Plays( party, other ) ) Loses( much, now );
			else Snatches( seat, much, now );
		}
		else if ( what == Conga.Left ) Strays( mine, guests, now );
		else if ( what == Conga.Led )
		{
			Leads( mine, Plays( party, Head ), now );
			Head = seat;
		}
		else if ( what == Conga.Won )
		{
			Hush();
			Dry( Sounds.CrowdCheer, mine ? 0.7f : 0.5f, mine ? 1f : 0.96f );
			if ( mine )
			{
				Answer( Sounds.SoccerRoar, 0.4f, 1f, now );
				Dry( Sounds.ConfettiCannon, 0.38f, 1f );
				Dry( Sounds.PodiumLand, 0.28f, 0.9f );
			}
			else Dry( Sounds.SkateCheer, 0.5f, 1f );
			Over = true;
		}
	}

	void Rehearse( Party party, float now )
	{
		float every = max( TestEvery, 0.1f ), secs = party.Since - TestLead;
		if ( secs < 0f ) return;
		int cue = (int)floor( secs / every );
		bool struck = cue != Place - 1;
		Place = cue + 1;
		if ( !struck ) return;
		int me = 0, bot = 1, rival = 2;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else { rival = bot; bot = k; } }
		Crowd = 0f;
		if ( cue == 0 ) Heard( party, Conga.Came, -1, -1, 10f, 0, false, now );
		else if ( cue >= TestJoin && cue < TestJoin + 5 ) Heard( party, Conga.Joined, me, -1, 0f, (int)TestLines[cue - TestJoin], false, now );
		else if ( cue == TestJoin + 5 ) Heard( party, Conga.Joined, bot, -1, 0f, 3, false, now );
		else if ( cue >= TestCut && cue < TestCut + 3 ) Heard( party, Conga.Cut, me, bot, TestTaken[cue - TestCut], 4 + (int)TestTaken[cue - TestCut], false, now );
		else if ( cue >= TestRobbed && cue < TestRobbed + 3 ) Heard( party, Conga.Cut, bot, me, TestTaken[cue - TestRobbed], 0, false, now );
		else if ( cue == TestRivals ) { MineAt = -100f; Heard( party, Conga.Cut, bot, rival, 2f, 0, false, now ); }
		else if ( cue == TestRivals + 1 ) { RoarAt = -100f; Heard( party, Conga.Cut, bot, rival, 8f, 0, false, now ); }
		else if ( cue == TestLed ) { Head = bot; Heard( party, Conga.Led, me, -1, 5f, 0, false, now ); }
		else if ( cue == TestLed + 1 ) Heard( party, Conga.Led, bot, -1, 6f, 0, false, now );
		else if ( cue == TestLed + 2 ) { LedAt = -100f; Heard( party, Conga.Led, rival, -1, 7f, 0, false, now ); }
		else if ( cue == TestBusy )
		{
			RoarAt = -100f; LedAt = -100f; Late = true; Ends = now + 1.5f; PulseNext = now;
			Heard( party, Conga.Cut, bot, rival, 6f, 0, false, now );
			Heard( party, Conga.Joined, bot, -1, 0f, 4, false, now );
			Heard( party, Conga.Joined, rival, -1, 0f, 2, false, now );
			Heard( party, Conga.Cut, rival, bot, 7f, 0, false, now );
			Heard( party, Conga.Led, rival, -1, 9f, 0, false, now );
			Heard( party, Conga.Joined, me, -1, 0f, 5, false, now );
			Heard( party, Conga.Cut, me, rival, 8f, 13, false, now );
			Heard( party, Conga.Led, me, -1, 13f, 0, false, now );
			Heard( party, Conga.Cut, bot, rival, 2f, 0, false, now );
			Heard( party, Conga.Joined, bot, -1, 0f, 6, false, now );
		}
		else if ( cue == TestBusy + 1 ) { Late = false; Swell = 0f; }
		else if ( cue == TestFinal ) { Ends = now + Conga.LastSeconds; Heard( party, Conga.Final, -1, -1, 0f, 0, false, now ); }
		else if ( cue == TestWon ) Heard( party, Conga.Won, me, -1, 12f, 0, false, now );
		else if ( cue == TestLeft ) { Over = false; Warns( 0f, WarnFirst ); }
		else if ( cue == TestLeft + 1 ) Warns( WarnFirst, WarnLast );
		else if ( cue == TestLeft + 2 ) Heard( party, Conga.Left, me, -1, 4f, 4, false, now );
		else if ( cue == TestLeft + 3 ) Heard( party, Conga.Left, bot, -1, 4f, 4, false, now );
		else if ( cue == TestLost ) { Over = false; Late = false; Heard( party, Conga.Won, bot, -1, 12f, 0, false, now ); }
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var conga = Scene.First<Conga>();
		if ( !party.IsValid() || !party.Started || !conga.IsValid() || party.Floor != Party.Conga ) { Hush(); return; }
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		Now = now;
		Crowd = max( Crowd - Thins * dt, 0f );
		Swell = max( Swell - Calms * dt, 0f );
		int next = conga.EventNext;
		if ( conga.Round != Round || next < Handled )
		{
			Round = conga.Round; Handled = 0; Place = 0; Sounded = 0; Dropped = 0; Thinned = 0; Rooms = 0; Pulses = 0; Most = 0; Head = -1;
			Late = false; Over = false; Crowd = 0f; Swell = 0f; RoomNext = 0f; PulseNext = 0f; Ends = 0f; MineAt = -100f; JoinAt = -100f; RoarAt = -100f; LedAt = -100f; Dawdled = 0f; Hush();
			for ( int s = 0; s < Log; s++ ) Per[s] = 0f;
			for ( int s = 0; s < Ring; s++ ) Struck[s] = -100f;
		}
		bool playing = party.Phase == Party.Play && conga.Set, rehearsed = TestEvery > 0f;
		Sec = clamp( (int)party.Since, 0, Log - 1 );
		if ( rehearsed ) Rehearse( party, now );
		else
		{
			if ( playing ) Ends = now + party.Left;
			int from = max( Handled, next - Conga.Events );
			for ( int e = 0; e < Conga.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = conga.Event[n % Conga.Events]; var its = conga.EventIs[n % Conga.Events];
				int seat = (int)its.x;
				Heard( party, (int)was.w, seat, (int)its.z, its.w, seat >= 0 && seat < Party.Max ? conga.Count( seat ) : 0, conga.Elapsed < 2f, now );
			}
			float dawdles = 0f;
			for ( int k = 0; k < party.Players; k++ ) if ( party.Bot[k] == 0 && conga.Count( k ) > 0 ) dawdles = max( dawdles, conga.Idle[k].x / Conga.Bores );
			if ( playing && !Over ) Warns( Dawdled, dawdles );
			Dawdled = dawdles;
		}
		Handled = next;
		var audio = Scene.First<Audio>();
		bool roomy = !Over && (playing || party.Phase == Party.Intro) && (!rehearsed || party.Since >= TestRoom);
		if ( roomy ) Murmurs( (audio.IsValid() ? audio.Air * 2f : 1f) * Profile.Gain( Profile.Ambience ), now );
		Pulse( now );
		for ( int i = 0; i < Lanes; i++ )
		{
			var lane = Lane[i]; var how = LaneIs[i]; var by = LaneBy[i];
			if ( lane.x < 0.5f || now < lane.y ) continue;
			if ( i == Tail || i == Echo ) Dry( (int)lane.w, how.x, how.y );
			else Soft( (int)lane.w, how.x, how.y * (1f + how.z * Vary( 51 + i, now )), i == Flee ? Spare : Ceiling );
			Lane[i] = new Vector4( lane.x - 1f, lane.y + lane.z, lane.z * by.z, lane.w );
			LaneIs[i] = new Vector4( how.x * by.x, how.y * by.y, how.z, 0f );
		}
		Most = max( Most, Busy() );
	}
}
