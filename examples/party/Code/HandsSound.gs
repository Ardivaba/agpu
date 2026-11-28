using static Sandbox.Gpu.Glsl;

/// <summary>
/// What rock paper scissors sounds like, heard from Hands' ledgers and never written into its rules. Each sign is a
/// material, so that a throw and a win are known with eyes shut: rock is iron and stone, low and dull; paper is a flat
/// slap and a rustle, broad; scissors are steel, a high dry clack of two blades. The ring and the clock are wood, which
/// is none of them. A throw of whoever plays is the arm, then the sign, short and dry, never twice quite the same, and
/// a tiny tick when the hand has rested and may throw again; a rival's throw is the sign alone, small, each seat on
/// its own note and only so many in a second. A sign that beats another is the same material as an impact: rock
/// cracks and crushes with steel crumpling under it, paper slaps down and whips over with a stone knocked dull under
/// it and a rustle settling, scissors snip twice and ring and paper tears. When whoever plays wins it is bright, with
/// the floor in it and the beaten one stumbling away; when they are beaten it is the sign that beat them an octave
/// duller with a body's thud and nothing bright; between rivals it is the sign alone, well under both. Two equal
/// signs are one neutral knock of their material; when one of them catches the other with its hand still resting it is
/// a sharp snap on that knock, bright for whoever plays catching and low and dull for whoever plays caught. A seat that can be touched again is two feet set down; one that is
/// out is a crash below, and a seat whoever plays has put out the stage struck. The truce ends on a wooden bang. Each
/// time the ring has closed further something heavy is dragged and groans, more the nearer the end, and when it has
/// closed all the way it locks; in the last seconds a wood block ticks, quicker and higher to the end. The round ends
/// in one great hit, and a small crowd for whoever plays. Nothing is placed in the world and no voice goes round:
/// every sound is struck once.
/// </summary>
[Title( "Hands Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 48 )]
public sealed class HandsSound : GpuComponent
{
	public const int Lanes = 4, Snip = 0, Tumble = 1, Tail = 2, Cheer = 3, Log = 128, Ring = 32;
	/// <summary>What every sound of the floor is turned down to.</summary>
	public const float Whole = 0.72f;
	/// <summary>How many of the rivals' throws and ties together are heard in a second and how many may be struck at once; no sound of a rival's is struck once Spare have been in the last second, nothing that only dresses a sound of whoever plays (the arm, a footfall, the tick of the rested hand) once Trim have, and no second layer, second blade or tick of the last seconds once Full have: after that only the one sound that says what happened.</summary>
	public const float Thins = 2.5f, Throng = 2f;
	public const int Spare = 4, Trim = 7, Full = 10;
	/// <summary>The rivals' sounds are Ducked for Ducks seconds after whoever plays has beaten someone or been beaten.</summary>
	public const float Ducked = 0.5f, Ducks = 1f;
	/// <summary>The last seconds, and their tick: seconds between two at the start and at the end.</summary>
	public const float LastSeconds = 10f, PulseSlow = 1f, PulseQuick = 0.33f;
	/// <summary>The rehearsal: seconds of the track alone, and its places.</summary>
	public const float TestLead = 4f;
	public const int TestThrow = 1, TestRun = 7, TestWin = 10, TestLose = 13, TestRival = 16, TestTie = 19, TestBack = 23, TestGone = 24, TestClose = 27, TestBusy = 30, TestFinal = 32, TestWon = 40, TestLost = 43, TestCatch = 45;

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off), after four seconds of the track alone: the truce ending; whoever plays throwing rock, paper, scissors; a rival throwing each; whoever plays throwing four in a row as fast as the hand rests, with the tick of the rested hand (three places); whoever plays beating a rival with rock, paper, scissors; beaten by each; a rival beating a rival with each; whoever plays tied in rock, paper, scissors, two rivals tied in rock; whoever plays back in the round; whoever plays out, a rival put out by whoever plays, a rival put out by a rival; the ring closing early, late, and locked; a busy moment, everything at once (two places); the last ten seconds (eight places); the round won by whoever plays (three places) and by a rival (two places); whoever plays catching a rival of their own sign, caught by one, a rival catching a rival.</summary>
	[Property] public float TestEvery { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Place;       // the rehearsal's place + 1
	[Local] public int Sounded;     // sounds struck this round
	[Local] public int Dropped;     // sounds left out because the second was full
	[Local] public int Thinned;     // rivals' throws and ties not struck this round
	[Local] public int Pulses;      // ticks of the last seconds this round
	[Local] public int Clicks;      // ticks of the rested hand this round
	[Local] public int Sec;         // the second of the round being counted
	[Local] public int Most;        // the most sounds struck within any one second this round
	[Local] public float Now;       // the Clock
	[Local] public bool Late;       // the last seconds have begun
	[Local] public bool Over;       // the round is won
	[Local] public bool Open;       // the truce has been heard ending
	[Local] public float Crowd;     // rivals' throws and ties struck of late
	[Local] public float PulseNext; // Clock of the next tick
	[Local] public float Ends;      // Clock the round ends
	[Local] public float MineAt;    // Clock whoever plays last beat someone or was beaten
	[Local] public float Rested;    // the Clock the hand of whoever plays was to have rested by, when its tick was last struck
	[Local] public float Was;       // the round's seconds a frame ago
	[Local] public int MockLeft;    // the rehearsal's run of throws: throws still to come
	[Local] public int MockShape;   // the sign of the next
	[Local] public float MockAt;    // Clock of the next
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
	/// <summary>The sound a sign is made of, the pitch it is struck at as a throw, and how loud whoever plays hears their own.</summary>
	public static int Stuff( int shape ) => shape == Hands.Rock ? Sounds.BombPlace : shape == Hands.Paper ? Sounds.BodySlap : Sounds.FlipperClack;
	public static float Tuned( int shape ) => shape == Hands.Rock ? 1.25f : shape == Hands.Paper ? 1.2f : 1.25f;
	public static float Loud( int shape ) => shape == Hands.Rock ? 0.56f : shape == Hands.Paper ? 0.58f : 0.62f;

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
	void Hush()
	{
		for ( int i = 0; i < Lanes; i++ ) Lane[i] = Vector4.Zero;
	}
	/// <summary>Whether one more of the rivals' throws or ties is struck now.</summary>
	bool Room()
	{
		if ( Crowd > Throng ) { Thinned++; return false; }
		Crowd += 1f;
		return true;
	}
	/// <summary>What a rival's sound is turned down to now.</summary>
	float Under( float now ) => now < MineAt + Ducks ? Ducked : 1f;

	/// <summary>A seat has thrown this sign.</summary>
	void Throws( bool mine, int shape, int seat, float now )
	{
		if ( !mine )
		{
			if ( Room() ) Soft( Stuff( shape ), 0.32f * Loud( shape ) * Under( now ), Tuned( shape ) * Note( seat ), Spare );
			return;
		}
		float sway = 1f + 0.025f * Vary( 3, now );
		Soft( Sounds.Shove, 0.13f, 1.5f, Trim );
		Dry( Stuff( shape ), Loud( shape ), Tuned( shape ) * sway );
		if ( shape == Hands.Rock ) Soft( Sounds.SoccerBounce, 0.3f, 0.95f * sway, Full );
		else if ( shape == Hands.Paper ) Soft( Sounds.DinerCheese, 0.3f, 1.35f * sway, Full );
		else Runs( Snip, 1, 0.1f, Sounds.TargetDrop, 0.4f, 1.8f * sway, 1f, 1f, 1f, 0f, now + 0.045f );
	}

	/// <summary>The hand of whoever plays has rested.</summary>
	void Ticks()
	{
		Clicks++;
		Soft( Sounds.UiHover, 0.24f, 0.7f, Trim );
	}

	/// <summary>Whoever plays has beaten a rival with this sign.</summary>
	void Wins( int shape, float now )
	{
		MineAt = now;
		if ( shape == Hands.Rock )
		{
			Dry( Sounds.FloorCrack, 0.55f, 1.2f );
			Soft( Sounds.BombPlace, 0.5f, 0.8f, Full );
			Soft( Sounds.RackBump, 0.2f, 1.3f, Trim );
		}
		else if ( shape == Hands.Paper )
		{
			Dry( Sounds.BodySlap, 0.8f, 0.85f );
			Soft( Sounds.SoccerNet, 0.4f, 1.2f, Full );
			Soft( Sounds.DinerCheese, 0.4f, 0.8f, Full );
			Soft( Sounds.BombPlace, 0.15f, 0.7f, Trim );
			Runs( Tail, 1, 0.1f, Sounds.DinerLettuce, 0.3f, 1.2f, 1f, 1f, 1f, 0f, now + 0.08f );
		}
		else
		{
			Dry( Sounds.FlipperClack, 0.8f, 1f );
			Soft( Sounds.BallClank, 0.4f, 1.5f, Full );
			Runs( Snip, 1, 0.1f, Sounds.TargetDrop, 0.5f, 1.6f, 1f, 1f, 1f, 0f, now + 0.05f );
			Runs( Tail, 1, 0.1f, Sounds.DinerLettuce, 0.4f, 1.6f, 1f, 1f, 1f, 0f, now + 0.06f );
		}
		Soft( Sounds.LavaBonk, 0.16f, 1.1f, Full );
		Soft( Sounds.FloorSlam, 0.16f, 1.15f, Full );
		Soft( Sounds.Dash, 0.2f, 0.85f, Trim );
		Runs( Tumble, 2, 0.1f, Sounds.LavaTap, 0.3f, 1f, 0.75f, 0.92f, 1.25f, 0.04f, now + 0.12f );
	}

	/// <summary>Whoever plays was beaten by this sign.</summary>
	void Loses( int shape, float now )
	{
		MineAt = now;
		Lane[Tumble] = Vector4.Zero;
		if ( shape == Hands.Rock )
		{
			Dry( Sounds.BombPlace, 0.55f, 0.56f );
			Soft( Sounds.FloorCrack, 0.3f, 0.8f, Full );
		}
		else if ( shape == Hands.Paper )
		{
			Dry( Sounds.BodySlap, 0.7f, 0.6f );
			Soft( Sounds.DinerCheese, 0.4f, 0.6f, Full );
		}
		else
		{
			Dry( Sounds.FlipperClack, 0.7f, 0.6f );
			Soft( Sounds.BallClank, 0.25f, 0.8f, Full );
			Runs( Snip, 1, 0.1f, Sounds.TargetDrop, 0.3f, 0.9f, 1f, 1f, 1f, 0f, now + 0.06f );
		}
		Soft( Sounds.Thud, 0.35f, 0.62f, Full );
		Soft( Sounds.FloorSlam, 0.15f, 0.7f, Full );
	}

	/// <summary>A rival has beaten a rival with this sign.</summary>
	void Rivals( int shape, int seat, float now )
	{
		float loud = Under( now );
		Soft( Stuff( shape ), 0.34f * loud, (shape == Hands.Rock ? 0.8f : shape == Hands.Paper ? 0.85f : 1f) * Note( seat ), Spare + 2 );
		Soft( Sounds.Thud, 0.1f * loud, 0.8f, Spare );
	}

	/// <summary>A seat has caught another of this same sign with its hand resting: `mine` when whoever plays did it, `too` when it was done to them.</summary>
	void Catches( bool mine, bool too, int shape, int seat, float now )
	{
		if ( !mine && !too )
		{
			float loud = Under( now );
			Soft( Sounds.SkatePop, 0.24f * loud, 1.2f * Note( seat ), Spare + 2 );
			Soft( Stuff( shape ), 0.14f * loud, Note( seat ), Spare );
			return;
		}
		MineAt = now;
		if ( mine )
		{
			Dry( Sounds.SkatePop, 0.65f, 1.4f );
			Soft( shape == Hands.Scissors ? Sounds.BallClank : Stuff( shape ), 0.45f, shape == Hands.Scissors ? 1.25f : 1f, Full );
			Soft( Sounds.FloorSlam, 0.16f, 1.15f, Full );
			Soft( Sounds.Dash, 0.2f, 0.85f, Trim );
			Runs( Tumble, 2, 0.1f, Sounds.LavaTap, 0.3f, 1f, 0.75f, 0.92f, 1.25f, 0.04f, now + 0.12f );
			return;
		}
		Lane[Tumble] = Vector4.Zero;
		Dry( Sounds.SkatePop, 0.55f, 0.7f );
		Soft( shape == Hands.Scissors ? Sounds.BallClank : Stuff( shape ), 0.4f, shape == Hands.Scissors ? 0.8f : 0.6f, Full );
		Soft( Sounds.Thud, 0.35f, 0.62f, Full );
		Soft( Sounds.FloorSlam, 0.15f, 0.7f, Full );
	}

	/// <summary>Two seats with this sign have bumped.</summary>
	void Bumps( bool mine, int shape, int seat, float now )
	{
		if ( !mine )
		{
			if ( Room() ) Soft( shape == Hands.Scissors ? Sounds.BallClank : Stuff( shape ), 0.14f * Under( now ), Note( seat ), Spare );
			return;
		}
		if ( shape == Hands.Rock ) { Dry( Sounds.BombPlace, 0.42f, 1f ); Soft( Sounds.SoccerBounce, 0.3f, 1.2f, Full ); }
		else if ( shape == Hands.Paper ) { Dry( Sounds.BodySlap, 0.55f, 1f ); Soft( Sounds.DinerCheese, 0.3f, 1f, Full ); }
		else { Dry( Sounds.BallClank, 0.45f, 1.25f ); Soft( Sounds.FlipperClack, 0.32f, 1.5f, Full ); }
	}

	/// <summary>The ring has closed to this many metres to either side.</summary>
	void Closes( float much )
	{
		float shut = clamp( (Hands.Wide - much) / (Hands.Wide - Hands.WideLeast), 0f, 1f );
		if ( shut > 0.995f )
		{
			Dry( Sounds.Morph, 0.2f, 0.7f );
			Soft( Sounds.BlockLand, 0.25f, 0.9f, Full );
			return;
		}
		Dry( Sounds.DinerDrag, 0.3f + 0.12f * shut, 0.75f );
		Soft( Sounds.IceCreak, 0.34f + 0.12f * shut, 0.6f, Full );
		Soft( Sounds.BlockLand, 0.22f, 0.9f + 0.2f * shut, Full );
	}

	/// <summary>The truce has ended: seats can be beaten.</summary>
	void Unlocks()
	{
		if ( Open ) return;
		Open = true;
		Dry( Sounds.SoccerBoards, 0.5f, 0.95f );
		Soft( Sounds.FloorSlam, 0.14f, 1.2f, Full );
	}

	/// <summary>The last seconds have begun.</summary>
	void Hurries( float now )
	{
		Late = true; PulseNext = now + 0.4f;
		Soft( Sounds.SoccerBoards, 0.3f, 0.7f, Full );
	}

	/// <summary>The last seconds' tick, quicker and higher the less of the round is left.</summary>
	void Pulse( float now )
	{
		float left = Ends - now;
		if ( !Late || Over || left <= 0.05f || now < PulseNext ) return;
		float near = 1f - clamp( left / LastSeconds, 0f, 1f );
		PulseNext = now + mix( PulseSlow, PulseQuick, near );
		bool last = left < 3f;
		Soft( Sounds.RoofCountdown, (last ? 0.4f : 0.2f) + 0.18f * near, 0.7f + 0.35f * near, Full );
		Pulses++;
	}

	/// <summary>An event of the ring: `shape`, `other` and `much` are what the ring's EventIs holds in y, z and w.</summary>
	void Heard( Party party, int what, int seat, int shape, int other, float much, float now )
	{
		bool mine = Plays( party, seat ), too = Plays( party, other );
		if ( Over ) return;
		if ( what == Hands.Closer ) Closes( much );
		else if ( what == Hands.Opened ) Unlocks();
		else if ( seat < 0 || seat >= Party.Max ) return;
		else if ( what == Hands.Thrown ) Throws( mine, shape, seat, now );
		else if ( what == Hands.Beat )
		{
			if ( mine ) Wins( shape, now );
			else if ( too ) Loses( shape, now );
			else Rivals( shape, seat, now );
		}
		else if ( what == Hands.Caught ) Catches( mine, too, shape, seat, now );
		else if ( what == Hands.Tied ) Bumps( mine || too, shape, seat, now );
		else if ( what == Hands.Back )
		{
			if ( !mine ) return;
			Dry( Sounds.LavaTap, 0.4f, 1.15f );
			Soft( Sounds.TileLand, 0.2f, 1.3f, Trim );
		}
		else if ( what == Hands.Gone )
		{
			if ( mine ) Dry( Sounds.CargoThud, 0.3f, 0.6f );
			else if ( too ) Dry( Sounds.PodiumLand, 0.35f, 1f );
		}
		else if ( what == Hands.Won )
		{
			if ( mine )
			{
				Dry( Sounds.FloorSlam, 0.3f, 1f );
				if ( now > MineAt + 0.3f ) Dry( Sounds.PodiumLand, 0.4f, 0.85f );
				Runs( Cheer, 1, 0.1f, Sounds.SkateCheer, 0.5f, 1f, 1f, 1f, 1f, 0f, now + 0.15f );
			}
			else
			{
				Dry( Sounds.PodiumLand, 0.3f, 0.7f );
				Soft( Sounds.Thud, 0.3f, 0.55f, Full );
			}
			Over = true;
		}
	}

	void Rehearse( Party party, float now )
	{
		float every = max( TestEvery, 0.1f ), secs = party.Since - TestLead;
		if ( secs < 0f ) return;
		int me = 0, bot = 1, rival = 2;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else { rival = bot; bot = k; } }
		if ( MockLeft > 0 && now >= MockAt )
		{
			if ( MockLeft < 4 ) Ticks();
			Heard( party, Hands.Thrown, me, MockShape, -1, 0f, now );
			MockShape = (MockShape + 1) % 3; MockLeft--; MockAt = now + Hands.Rests;
		}
		int cue = (int)floor( secs / every );
		bool struck = cue != Place - 1;
		Place = cue + 1;
		if ( !struck ) return;
		Crowd = 0f;
		if ( cue == 0 ) Unlocks();
		else if ( cue >= TestThrow && cue < TestThrow + 3 ) Heard( party, Hands.Thrown, me, cue - TestThrow, -1, 0f, now );
		else if ( cue >= TestThrow + 3 && cue < TestThrow + 6 ) Heard( party, Hands.Thrown, bot, cue - TestThrow - 3, -1, 0f, now );
		else if ( cue == TestRun ) { MockLeft = 4; MockShape = 0; MockAt = now; }
		else if ( cue >= TestWin && cue < TestWin + 3 ) Heard( party, Hands.Beat, me, cue - TestWin, bot, 2f, now );
		else if ( cue >= TestLose && cue < TestLose + 3 ) Heard( party, Hands.Beat, bot, cue - TestLose, me, 2f, now );
		else if ( cue >= TestRival && cue < TestRival + 3 ) { MineAt = -100f; Heard( party, Hands.Beat, bot, cue - TestRival, rival, 2f, now ); }
		else if ( cue >= TestTie && cue < TestTie + 3 ) Heard( party, Hands.Tied, me, cue - TestTie, bot, 0f, now );
		else if ( cue == TestTie + 3 ) Heard( party, Hands.Tied, bot, Hands.Rock, rival, 0f, now );
		else if ( cue == TestBack ) Heard( party, Hands.Back, me, 0, -1, 2f, now );
		else if ( cue == TestGone )
		{
			Heard( party, Hands.Beat, bot, Hands.Paper, me, 0f, now ); Heard( party, Hands.Gone, me, Hands.Rock, bot, 0f, now );
			Sfx.Flat( Sounds.PlacedOut, 0.45f, 0.92f + 0.04f * me );
		}
		else if ( cue == TestGone + 1 )
		{
			Heard( party, Hands.Beat, me, Hands.Scissors, bot, 0f, now ); Heard( party, Hands.Gone, bot, Hands.Paper, me, 0f, now );
			Sfx.Flat( Sounds.PlacedOut, 0.45f, 0.92f + 0.04f * bot );
		}
		else if ( cue == TestGone + 2 )
		{
			MineAt = -100f;
			Heard( party, Hands.Beat, bot, Hands.Rock, rival, 0f, now ); Heard( party, Hands.Gone, rival, Hands.Scissors, bot, 0f, now );
			Sfx.Flat( Sounds.PlacedOut, 0.45f, 0.92f + 0.04f * rival );
		}
		else if ( cue == TestClose ) Heard( party, Hands.Closer, -1, -1, -1, Hands.HalfAt( 10f ).x, now );
		else if ( cue == TestClose + 1 ) Heard( party, Hands.Closer, -1, -1, -1, Hands.HalfAt( 40f ).x, now );
		else if ( cue == TestClose + 2 ) Heard( party, Hands.Closer, -1, -1, -1, Hands.WideLeast, now );
		else if ( cue == TestBusy )
		{
			MineAt = -100f; Late = true; Ends = now + 1.5f; PulseNext = now;
			Heard( party, Hands.Thrown, bot, Hands.Rock, -1, 0f, now );
			Heard( party, Hands.Thrown, rival, Hands.Paper, -1, 0f, now );
			Heard( party, Hands.Thrown, bot, Hands.Scissors, -1, 0f, now );
			Heard( party, Hands.Thrown, rival, Hands.Rock, -1, 0f, now );
			Heard( party, Hands.Tied, bot, Hands.Paper, rival, 0f, now );
			Heard( party, Hands.Beat, bot, Hands.Scissors, rival, 1f, now );
			Heard( party, Hands.Beat, rival, Hands.Rock, bot, 1f, now );
			Heard( party, Hands.Thrown, me, Hands.Scissors, -1, 0f, now );
			Heard( party, Hands.Beat, me, Hands.Rock, bot, 1f, now );
			Heard( party, Hands.Closer, -1, -1, -1, Hands.HalfAt( 30f ).x, now );
			Heard( party, Hands.Back, me, 0, -1, 2f, now );
			Heard( party, Hands.Tied, me, Hands.Rock, bot, 0f, now );
		}
		else if ( cue == TestBusy + 1 ) Late = false;
		else if ( cue == TestFinal ) { Ends = now + LastSeconds; Hurries( now ); }
		else if ( cue == TestWon ) { MineAt = -100f; Heard( party, Hands.Won, me, Hands.Rock, -1, 0f, now ); }
		else if ( cue == TestCatch ) { Over = false; Heard( party, Hands.Caught, me, Hands.Paper, bot, 2f, now ); }
		else if ( cue == TestCatch + 1 ) Heard( party, Hands.Caught, bot, Hands.Paper, me, 2f, now );
		else if ( cue == TestCatch + 2 ) { MineAt = -100f; Heard( party, Hands.Caught, bot, Hands.Rock, rival, 2f, now ); }
		else if ( cue == TestLost ) { Over = false; Late = false; Heard( party, Hands.Won, bot, Hands.Rock, -1, 0f, now ); }
	}

	/// <summary>The hand of whoever plays: a tick the moment it has rested.</summary>
	void Rests( Party party, Hands hands, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			var hand = hands.Hand[k];
			if ( party.Bot[k] == 0 && party.State[k] == Party.Alive && hand.y > 0f && now >= hand.z && hand.z > Rested + 0.01f ) { Rested = hand.z; Ticks(); }
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var hands = Scene.First<Hands>();
		if ( !party.IsValid() || !party.Started || !hands.IsValid() || party.Floor != Party.Hands ) { Hush(); return; }
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		Now = now;
		Crowd = max( Crowd - Thins * dt, 0f );
		int next = hands.EventNext;
		if ( hands.Round != Round || next < Handled )
		{
			Round = hands.Round; Handled = 0; Place = 0; Sounded = 0; Dropped = 0; Thinned = 0; Pulses = 0; Clicks = 0; Most = 0;
			Late = false; Over = false; Open = false; Crowd = 0f; PulseNext = 0f; Ends = 0f; MineAt = -100f; Rested = -100f; Was = hands.Elapsed; MockLeft = 0; Hush();
			for ( int s = 0; s < Log; s++ ) Per[s] = 0f;
			for ( int s = 0; s < Ring; s++ ) Struck[s] = -100f;
		}
		bool playing = party.Phase == Party.Play && hands.Set;
		Sec = clamp( (int)party.Since, 0, Log - 1 );
		if ( TestEvery > 0f ) Rehearse( party, now );
		else
		{
			if ( playing )
			{
				Ends = now + party.Left;
				if ( !Late && !Over && party.Left <= LastSeconds && party.Left > 0.05f ) Hurries( now );
			}
			int from = max( Handled, next - Hands.Events );
			for ( int e = 0; e < Hands.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = hands.Event[n % Hands.Events]; var its = hands.EventIs[n % Hands.Events];
				Heard( party, (int)was.w, (int)its.x, (int)its.y, (int)its.z, its.w, now );
			}
			if ( playing && !Over && Was < Hands.Opens && hands.Elapsed >= Hands.Opens ) Unlocks();
			if ( playing && !Over ) Rests( party, hands, now );
		}
		Was = hands.Elapsed;
		Handled = next;
		Pulse( now );
		for ( int i = 0; i < Lanes; i++ )
		{
			var lane = Lane[i]; var how = LaneIs[i]; var by = LaneBy[i];
			if ( lane.x < 0.5f || now < lane.y ) continue;
			if ( i == Cheer ) Dry( (int)lane.w, how.x, how.y );
			else Soft( (int)lane.w, how.x, how.y * (1f + how.z * Vary( 51 + i, now )), i == Snip ? Full : Trim );
			Lane[i] = new Vector4( lane.x - 1f, lane.y + lane.z, lane.z * by.z, lane.w );
			LaneIs[i] = new Vector4( how.x * by.x, how.y * by.y, how.z, 0f );
		}
		Most = max( Most, Busy() );
	}
}
