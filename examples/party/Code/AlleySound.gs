using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the alley sounds like, heard from Alley's ledgers and never written into its rules. Everything here is a heavy
/// ball, a wooden lane, a hollow wooden pin, a rail, the pit or air, and none of it a joke. The ball is the loudest
/// thing on the floor. It is set down at the far end with a deep thunk, bigger and lower the bigger it is. While it
/// waits the lane groans under it and a low knock quickens and climbs until it goes. It is bowled with a kick of
/// iron and a thump from under the lane. As it rolls its rolling on the boards comes up three times, at the far end,
/// half way and as it reaches the pins, each louder and higher than the last and each made to end as the ball drops
/// into the pit, the first and the last with a deep swell under them. Over them there is a rumble of lumps on the
/// boards, quicker, higher and louder the faster a ball is and the nearer the pins it has come; in the lumps three
/// balls are little more than one. A ball off a rail is a hard
/// hollow knock, and one that is gone is a crash in the pit. A pin a ball takes is a hollow wooden crack, two notes
/// of a wood block over a board, and it tumbles after it; whoever plays has the floor in theirs, and the pins taken
/// in the same moment after the first are only the crack. A pin taken by a
/// pin, and every pin of the lane's that goes down, is a lighter knock, each pin on its own note, only so many at
/// once; several in a moment are answered once by wood bursting and a scatter of knocks. A pin out of the round
/// rattles to rest in the pit a moment later. A jump is a scuff and a little air, a landing a wooden knock, a ball
/// gone under whoever plays a rush of air with the ball's weight in it, one that only just missed a low short one. A
/// kick is a boot on iron, hollow and proud. A pin set back up is the pinsetter's clunk, the lane's pins set back up
/// its machinery and a knock for each. The last pin standing is one deep hit, and after it the lane makes no sound.
/// Whoever plays hears their own whole and a rival's lower, the rivals' jumps and landings are thinned out, and
/// nothing is placed in the world. No voice goes round: every sound is struck once.
/// </summary>
[Title( "Alley Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 44 )]
public sealed class AlleySound : GpuComponent
{
	public const int Lanes = 8, Wait = 0, Tumble = 3, Scatter = 5, Final = 6, Setter = 7, Log = 128;
	/// <summary>A rival's sound against the same one of whoever plays; the crack of whoever plays, which has the floor under it besides.</summary>
	public const float Theirs = 0.7f, Mine = 0.8f;
	/// <summary>What every sound of the lane is turned down to, so that a ball, a crack and a strike together stay under the limiter.</summary>
	public const float Whole = 0.7f;
	/// <summary>How many of the rivals' jumps, landings and clears together are heard in a second and how many may be struck at once; the same for the light knocks of pins.</summary>
	public const float Thins = 3f, Throng = 2f, KnockThins = 8f, KnockThrong = 3f;
	/// <summary>Pins that went down of late are forgotten StrikeFades a second; StrikeFrom of them together are a strike, answered once in StrikeRests seconds.</summary>
	public const float StrikeFrom = 2.2f, StrikeFades = 2.5f, StrikeRests = 1.2f;
	/// <summary>The rumble: lumps a second at the least and what the most adds; what a second and a third ball add to the first.</summary>
	public const float RollRate = 2f, RollGain = 3f, RollSecond = 0.35f, RollThird = 0.2f;
	/// <summary>A ball's second swell comes up as it passes SwellMid down the lane, its third at SwellNear; a swell begins to die SwellLasts seconds into its sound, the ball's rolling ends RollLasts seconds into its own.</summary>
	public const float SwellMid = -4f, SwellNear = 1f, SwellLasts = 2.1f, RollLasts = 2.25f;
	/// <summary>The rehearsal's places: the first ball's life (five places), the last ball's (three), the rails, the pins struck, toppled, the lane's pins, a strike (two places), the pins out, the jumps and landings, the clears, the kicks, the pins set back up, the lane's (two places) and the win.</summary>
	public const int TestBig = 5, TestRail = 8, TestStruck = 10, TestToppled = 13, TestFelled = 15, TestStrike = 17, TestGone = 19, TestJump = 21, TestClear = 25, TestKick = 28, TestStood = 30, TestRacked = 32, TestWon = 34;

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off): the first ball set down, waiting, bowled, rolling and gone; the biggest and fastest the same; a rail met at 9 and at 17 metres a second; whoever plays struck, a rival struck by whoever plays, a rival struck by nobody; whoever plays toppled, a rival toppled; the lane's first pin and its last; six of them in a moment; whoever plays struck out, a rival struck out; whoever plays jumping, landing, a rival jumping, landing; a ball gone under whoever plays, one that only just missed them, one gone under a rival; whoever plays kicking a ball, a rival kicking one; whoever plays set back up, a rival; five of the lane's pins set back up; the round won.</summary>
	[Property] public float TestEvery { get; set; }
	/// <summary>For pictures: with TestEvery, the round's own events are heard for this many seconds first.</summary>
	[Property] public float TestAfter { get; set; } = 2f;
	/// <summary>For pictures: the rumble is not heard.</summary>
	[Property] public bool TestNoRoll { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Place;       // the rehearsal's place + 1
	[Local] public int Sounded;     // sounds struck this round
	[Local] public int Felt;        // light knocks heard this round
	[Local] public int Dropped;     // light knocks not struck this round
	[Local] public int Thinned;     // rivals' jumps, landings and clears not struck this round
	[Local] public int Grains;      // lumps of the rumble this round
	[Local] public int Tumbled;     // pins that tumbled this round
	[Local] public int Strikes;     // strikes answered this round
	[Local] public int Sec;         // the second of the round being counted
	[Local] public int Second;      // the whole second of the Clock being counted
	[Local] public int Within;      // sounds struck before it began
	[Local] public int Most;        // the most sounds struck in one second this round
	[Local] public bool Over;       // the round is won: the lane is quiet
	[Local] public float Clatter;   // light knocks struck of late
	[Local] public float Crowd;     // rivals' jumps, landings and clears struck of late
	[Local] public float Burst;     // pins that went down of late
	[Local] public float StrikeAt;  // Clock of the last strike answered
	[Local] public float RollNext;  // Clock of the rumble's next lump
	[Local] public float Rolling;   // how much of the rumble is up, 0..1
	[Local] public int MockIs;      // the rehearsal's ball: 0 none, 1 waiting, 2 rolling
	[Local] public float MockAt;    // Clock it is bowled (while it waits) or was bowled
	[Local] public float MockSpeed;
	[Local] public float MockSize;
	[Local] public int ChainLeft;   // the rehearsal's strike: pins still to go down
	[Local] public float ChainAt;   // Clock the next of them goes down
	[Buffer( Log )] public float[] Per;        // sounds struck in each second of the round
	[Buffer( Log )] public float[] Rolled;     // the most of the rumble that was up in each second of the round
	[Buffer( Alley.Balls )] public float[] Stage;   // swells that have come up under each ball as it rolls
	[Buffer( Lanes )] public Vector4[] Lane;     // a run of beats still to be struck: how many, Clock of the next, seconds between them, the sound
	[Buffer( Lanes )] public Vector4[] LaneIs;   // its volume, the next beat's pitch, how far a beat's pitch strays
	[Buffer( Lanes )] public Vector4[] LaneBy;   // what the volume, the pitch and the seconds between are multiplied by from beat to beat

	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	static bool Plays( Party party, int k ) => k >= 0 && k < party.Players && party.Bot[k] == 0;
	/// <summary>Every seat's own note.</summary>
	static float Note( int k ) => 0.95f + 0.02f * k;
	/// <summary>Every pin of the lane's own note.</summary>
	static float Peg( int p ) => 0.84f + 0.05f * clamp( p, 0, Alley.Pins - 1 );
	/// <summary>How fast a ball rolls, from the first ball's speed to the fastest, 0..1.</summary>
	public static float Pace( float speed ) => clamp( (speed - Alley.SpeedFirst) / (Alley.SpeedMost - Alley.SpeedFirst), 0f, 1f );
	/// <summary>How big a ball is, from the first to the biggest, 0..1.</summary>
	public static float Bulk( float radius ) => clamp( (radius - Alley.BallFirst) / (Alley.BallMost - Alley.BallFirst), 0f, 1f );
	/// <summary>How much of the rumble a ball this far down the lane is, this fast and this big, 0..1.</summary>
	public static float Weighs( float along, float speed, float radius )
	{
		float near = clamp( (along - Alley.Far) / (Alley.Back - Alley.Far), 0f, 1f );
		return (0.05f + 0.95f * pow( near, 2.2f )) * (0.85f + 0.15f * Pace( speed )) * (0.85f + 0.15f * Bulk( radius ));
	}
	void Dry( int sound, float volume, float pitch )
	{
		if ( volume < 0.004f ) return;
		Sfx.Flat( sound, volume * Whole, pitch ); Sounded++;
		Per[Sec] = Per[Sec] + 1f;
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

	/// <summary>Whether one more of the rivals' jumps, landings or clears is struck now.</summary>
	bool Room()
	{
		if ( Crowd > Throng ) { Thinned++; return false; }
		Crowd += 1f;
		return true;
	}

	/// <summary>A ball of this radius set down at the far end, to wait this long in voice `slot`.</summary>
	void Sets( int slot, float radius, float wait, float now )
	{
		float bulk = Bulk( radius ), held = max( wait, 0.3f );
		Dry( Sounds.BombPlace, 0.4f + 0.15f * bulk, 0.62f - 0.1f * bulk );
		Dry( Sounds.BlockLand, 0.3f + 0.15f * bulk, 1.05f - 0.15f * bulk );
		Dry( Sounds.PileThud, 0.25f, 0.6f );
		Dry( Sounds.IceCreak, 0.8f, 1.1f / held );
		Runs( Wait + slot, 4, 0.36f * held, Sounds.TileLand, 0.3f, 0.72f, 1.3f, 1.07f, 0.745f, 0.02f, now + 0.08f * held );
	}

	/// <summary>A ball bowled at this speed; `mine` when it is bowled at whoever plays.</summary>
	void Goes( float speed, bool mine )
	{
		float pace = Pace( speed );
		Dry( Sounds.BombKick, 0.3f + 0.1f * pace, 0.72f + 0.1f * pace );
		Dry( Sounds.LavaStomp, 0.18f + 0.08f * pace, 0.95f );
		if ( mine ) Dry( Sounds.SkatePop, 0.3f, 0.62f );
	}

	/// <summary>The swells under ball b, this far down the lane, rolling down it this fast: the next of them when the ball has come to it.</summary>
	void Swells( int b, float along, float down, float radius )
	{
		int stage = (int)Stage[b];
		if ( TestNoRoll || stage > 2 || (stage == 1 && along < SwellMid) || (stage == 2 && along < SwellNear) ) return;
		float left = max( (Alley.Back + Alley.Pit + radius - along) / max( down, 1f ), 0.3f ), heft = 0.85f + 0.15f * Bulk( radius );
		Dry( Sounds.BallRoll, (stage == 0 ? 0.14f : stage == 1 ? 0.2f : 0.32f) * heft, clamp( RollLasts / left, 0.6f, 1.7f ) );
		if ( stage != 1 ) Dry( Sounds.LavaSurge, (stage == 0 ? 0.1f : 0.28f) * heft, clamp( SwellLasts / left, 0.5f, 3f ) );
		Stage[b] = stage + 1;
	}

	/// <summary>The rumble of balls rolling, `much` of its most, the nearest of them this fast: its next lump when it is due.</summary>
	void Rumbles( float much, float pace, float now )
	{
		Rolling = much;
		Rolled[Sec] = max( Rolled[Sec], much );
		if ( much <= 0f || now < RollNext || TestNoRoll ) return;
		RollNext = now + (1f + 0.25f * Vary( 41, now )) / ((RollRate + RollGain * much) * (0.85f + 0.3f * pace));
		Grains++;
		float lift = pow( much, 1.3f );
		if ( (Grains & 1) == 0 ) Dry( Sounds.PileThud, 0.02f + 0.5f * lift, (0.45f + 0.15f * pace) * (1f + 0.08f * Vary( 43, now )) );
		else Dry( Sounds.KartWall, 0.02f + 0.5f * lift, (0.55f + 0.15f * pace) * (1f + 0.06f * Vary( 47, now )) );
	}

	/// <summary>A ball off a rail at this many metres a second.</summary>
	void Rails( float speed, float now )
	{
		float quick = clamp( (speed - 6f) / 12f, 0f, 1f ), sway = 1f + 0.03f * Vary( 23, now );
		Dry( Sounds.SoccerBoards, 0.35f + 0.2f * quick, 0.72f * sway );
		Dry( Sounds.MotoKick, 0.25f + 0.15f * quick, 0.85f );
		Dry( Sounds.SkatePop, 0.2f + 0.15f * quick, 0.7f * sway );
	}

	/// <summary>A ball gone into the pit.</summary>
	void Crashes( float speed, float now )
	{
		float pace = Pace( speed );
		Dry( Sounds.CargoThud, 0.34f + 0.1f * pace, 0.72f * (1f + 0.03f * Vary( 27, now )) );
		Dry( Sounds.BlockLand, 0.3f + 0.1f * pace, 0.9f );
		Dry( Sounds.SoccerBoards, 0.3f, 0.5f );
	}

	/// <summary>Whether enough pins went down in a moment for a strike: it is answered once.</summary>
	void Accents( float now )
	{
		if ( Burst < StrikeFrom || now < StrikeAt + StrikeRests ) return;
		StrikeAt = now; Strikes++;
		Dry( Sounds.DeskDebris, 0.3f, 1.2f );
		Dry( Sounds.SoccerBoards, 0.4f, 0.8f );
		Dry( Sounds.CargoThud, 0.22f, 1.25f );
		Runs( Scatter, 4, 0.05f, Sounds.RoofCountdown, 0.3f, 1.5f, 0.8f, 0.95f, 1.35f, 0.15f, now + 0.04f );
	}

	/// <summary>A pin a ball took: `mine` when it is whoever plays, `did` when the ball was theirs, `lone` when no other pin went down in the same moment before it.</summary>
	void Cracks( bool mine, bool did, bool lone, float note, float now )
	{
		float loud = mine ? Mine : Theirs;
		Dry( Sounds.SkatePop, 0.6f * loud, 0.92f * note );
		Dry( Sounds.RoofCountdown, 0.55f * loud, 0.74f * note );
		Dry( Sounds.SoccerBoards, 0.45f * loud, note );
		if ( mine ) { Dry( Sounds.FloorSlam, 0.15f, 0.75f ); Dry( Sounds.Thud, 0.22f, 0.7f ); }
		else if ( did ) Dry( Sounds.Thud, 0.26f, 0.85f );
		if ( !lone ) return;
		Dry( Sounds.RoofCountdown, 0.35f * loud, 1.1f * note );
		Dry( Sounds.SoccerKick, 0.35f * loud, 0.8f );
		Runs( Tumble + (Tumbled & 1), 1, 0.11f, Sounds.RoofCountdown, 0.22f * loud, 0.62f * note, 0.7f, 0.93f, 1.3f, 0.05f, now + 0.1f );
		Tumbled++;
	}

	/// <summary>A pin knocked down lightly, on this note, `loud` of the whole; whether it was struck.</summary>
	bool Clatters( float note, float loud )
	{
		if ( Clatter > KnockThrong ) { Dropped++; return false; }
		Clatter += 1f; Felt++;
		Dry( Sounds.RoofCountdown, 0.4f * loud, 0.9f * note );
		Dry( Sounds.SkatePop, 0.3f * loud, 1.15f * note );
		return true;
	}

	/// <summary>This many of the lane's pins set back up.</summary>
	void Resets( int stood, float now )
	{
		Dry( Sounds.Morph, 0.32f, 0.8f );
		Dry( Sounds.KartRescue, 0.2f, 1.1f );
		Runs( Setter, clamp( stood, 1, Alley.Pins ), 0.08f, Sounds.BombPlace, 0.2f, 1.25f, 0.95f, 1.03f, 1f, 0.04f, now + 0.45f );
	}

	/// <summary>An event of the ring: `thing`, `other` and `much` are what the ring's EventIs holds in y, z and w; `span` the seconds a ball set down waits.</summary>
	void Heard( Party party, int what, int seat, int thing, int other, float much, float span, float now )
	{
		bool mine = Plays( party, seat ), did = Plays( party, other );
		float loud = mine ? 1f : Theirs, note = Note( seat ) + 0.01f * Vary( seat + 3, now );
		if ( Over ) return;
		if ( what == Alley.Came ) Sets( clamp( thing, 0, Alley.Balls - 1 ), much, span, now );
		else if ( what == Alley.Bowled ) Goes( much, mine );
		else if ( what == Alley.Railed ) Rails( much, now );
		else if ( what == Alley.Passed ) Crashes( much, now );
		else if ( what == Alley.Racked ) Resets( (int)much, now );
		else if ( what == Alley.Felled )
		{
			Burst += 1f;
			Clatters( Peg( thing ), (0.6f + 0.4f * clamp( much / 14f, 0f, 1f )) * (did ? 1f : 0.85f) );
			Accents( now );
		}
		else if ( seat < 0 || seat >= Party.Max ) return;
		else if ( what == Alley.Struck )
		{
			bool lone = Burst < 0.9f;
			Burst += 1f;
			Cracks( mine, did, lone, note, now );
			Accents( now );
		}
		else if ( what == Alley.Toppled )
		{
			Burst += 1f;
			if ( mine ) Clatter = min( Clatter, KnockThrong );
			if ( Clatters( note, loud * 1.2f ) )
			{
				Dry( Sounds.SoccerBoards, 0.22f * loud, 1.1f * note );
				if ( mine ) Dry( Sounds.Thud, 0.25f, 0.75f );
			}
			Accents( now );
		}
		else if ( what == Alley.Gone )
		{
			Runs( Final, 3, 0.12f, Sounds.RoofCountdown, 0.2f * loud, 0.55f * note, 0.7f, 0.92f, 1.35f, 0.04f, now + 0.35f );
		}
		else if ( what == Alley.Jumped )
		{
			if ( mine )
			{
				Dry( Sounds.Dash, 0.3f, 1.3f + 0.04f * Vary( 11, now ) );
				Dry( Sounds.LavaAir, 0.18f, 2.6f );
			}
			else if ( Room() ) Dry( Sounds.Dash, 0.09f, 1.25f * note );
		}
		else if ( what == Alley.Landed )
		{
			if ( mine )
			{
				Dry( Sounds.RoofCountdown, 0.28f, 0.7f + 0.02f * Vary( 13, now ) );
				Dry( Sounds.TileLand, 0.22f, 1.1f );
			}
			else if ( Room() ) Dry( Sounds.RoofCountdown, 0.1f, 0.72f * note );
		}
		else if ( what == Alley.Cleared )
		{
			if ( mine )
			{
				Dry( Sounds.LavaAir, 0.34f, 2f );
				Dry( Sounds.SoccerNet, 0.2f, 0.8f );
				Dry( Sounds.SoccerTap, 0.2f, 0.75f );
			}
			else if ( Room() ) Dry( Sounds.LavaAir, 0.1f, 2f * note );
		}
		else if ( what == Alley.Close )
		{
			if ( !mine ) return;
			Dry( Sounds.LavaAir, 0.24f, 1.3f );
			Dry( Sounds.Dash, 0.12f, 0.7f );
		}
		else if ( what == Alley.Kicked )
		{
			Dry( Sounds.SoccerKick, 0.5f * loud, 0.68f );
			Dry( Sounds.BombKick, 0.38f * loud, 0.8f );
			Dry( Sounds.MotoKick, 0.26f * loud, 0.9f );
			if ( mine ) Dry( Sounds.SkatePop, 0.28f, 0.6f );
		}
		else if ( what == Alley.Stood )
		{
			Dry( Sounds.HookClunk, 0.32f * loud, 1.25f * note );
			Dry( Sounds.TargetDrop, 0.3f * loud, 0.7f * note );
		}
		else if ( what == Alley.Won )
		{
			Hush();
			Dry( Sounds.PodiumLand, 0.4f, 0.7f );
			Dry( Sounds.SoccerBoards, 0.3f, 0.6f );
			Dry( Sounds.RoofCountdown, 0.3f, 0.6f );
			Over = true; Rolling = 0f;
		}
	}

	/// <summary>The rehearsal's ball: bowled when its wait is over, rumbling down the lane, gone into the pit.</summary>
	void Mocks( Party party, float now )
	{
		if ( MockIs == 1 && now >= MockAt )
		{
			MockIs = 2; MockAt = now;
			Heard( party, Alley.Bowled, -1, 0, -1, MockSpeed, 0f, now );
		}
		if ( MockIs != 2 ) { Rolling = 0f; Stage[0] = 0f; return; }
		float along = Alley.Far + MockSpeed * (now - MockAt);
		if ( along > Alley.Back + Alley.Pit + MockSize )
		{
			MockIs = 0; Rolling = 0f;
			Heard( party, Alley.Passed, -1, 0, -1, MockSpeed, 0f, now );
		}
		else { Swells( 0, along, MockSpeed, MockSize ); Rumbles( Weighs( along, MockSpeed, MockSize ), Pace( MockSpeed ), now ); }
	}

	void Rehearse( Party party, float now )
	{
		float every = max( TestEvery, 0.1f ), secs = party.Since - TestAfter;
		int cue = (int)floor( secs / every );
		Mocks( party, now );
		if ( ChainLeft > 0 && now >= ChainAt )
		{
			Heard( party, Alley.Felled, -1, 6 - ChainLeft, -1, 11f, 0f, now );
			ChainLeft--; ChainAt = now + 0.06f;
		}
		bool struck = cue != Place - 1;
		Place = cue + 1;
		if ( !struck ) return;
		int me = 0, bot = 1;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else bot = k; }
		Clatter = 0f; Crowd = 0f; Burst = 0f;
		if ( cue == 0 || cue == TestBig )
		{
			int n = cue == 0 ? 0 : 99;
			MockIs = 1; MockSpeed = Alley.SpeedOf( n ); MockSize = Alley.RadiusOf( n ); MockAt = now + Alley.WaitOf( n );
			Heard( party, Alley.Came, -1, 0, -1, MockSize, Alley.WaitOf( n ), now );
		}
		else if ( cue == TestRail ) Heard( party, Alley.Railed, -1, 0, -1, 9f, 0f, now );
		else if ( cue == TestRail + 1 ) Heard( party, Alley.Railed, -1, 0, -1, 17f, 0f, now );
		else if ( cue == TestStruck ) Heard( party, Alley.Struck, me, 0, -1, 2f, 0f, now );
		else if ( cue == TestStruck + 1 ) Heard( party, Alley.Struck, bot, 0, me, 2f, 0f, now );
		else if ( cue == TestStruck + 2 ) Heard( party, Alley.Struck, bot, 0, -1, 2f, 0f, now );
		else if ( cue == TestToppled ) Heard( party, Alley.Toppled, me, 0, -1, 2f, 0f, now );
		else if ( cue == TestToppled + 1 ) Heard( party, Alley.Toppled, bot, 0, -1, 2f, 0f, now );
		else if ( cue == TestFelled ) Heard( party, Alley.Felled, -1, 0, -1, 11f, 0f, now );
		else if ( cue == TestFelled + 1 ) Heard( party, Alley.Felled, -1, Alley.Pins - 1, -1, 11f, 0f, now );
		else if ( cue == TestStrike ) { ChainLeft = 6; ChainAt = now; StrikeAt = -100f; }
		else if ( cue == TestGone ) { Heard( party, Alley.Struck, me, 0, -1, 0f, 0f, now ); Heard( party, Alley.Gone, me, 0, -1, 0f, 0f, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * me ); }
		else if ( cue == TestGone + 1 ) { Heard( party, Alley.Struck, bot, 0, -1, 0f, 0f, now ); Heard( party, Alley.Gone, bot, 0, -1, 0f, 0f, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * bot ); }
		else if ( cue == TestJump ) Heard( party, Alley.Jumped, me, -1, -1, 0f, 0f, now );
		else if ( cue == TestJump + 1 ) Heard( party, Alley.Landed, me, -1, -1, 0f, 0f, now );
		else if ( cue == TestJump + 2 ) Heard( party, Alley.Jumped, bot, -1, -1, 0f, 0f, now );
		else if ( cue == TestJump + 3 ) Heard( party, Alley.Landed, bot, -1, -1, 0f, 0f, now );
		else if ( cue == TestClear ) Heard( party, Alley.Cleared, me, 0, -1, 0.2f, 0f, now );
		else if ( cue == TestClear + 1 ) Heard( party, Alley.Close, me, 0, -1, 0.2f, 0f, now );
		else if ( cue == TestClear + 2 ) Heard( party, Alley.Cleared, bot, 0, -1, 0.2f, 0f, now );
		else if ( cue == TestKick ) Heard( party, Alley.Kicked, me, 0, -1, 1f, 0f, now );
		else if ( cue == TestKick + 1 ) Heard( party, Alley.Kicked, bot, 0, -1, 1f, 0f, now );
		else if ( cue == TestStood ) Heard( party, Alley.Stood, me, -1, -1, 2f, 0f, now );
		else if ( cue == TestStood + 1 ) Heard( party, Alley.Stood, bot, -1, -1, 2f, 0f, now );
		else if ( cue == TestRacked ) Heard( party, Alley.Racked, -1, -1, -1, 5f, 0f, now );
		else if ( cue == TestWon ) Heard( party, Alley.Won, me, -1, -1, 0f, 0f, now );
	}

	/// <summary>The balls as they are now: how much the three of them rumble together.</summary>
	[Rolled]
	void Watches( Alley table, float now )
	{
		float top = 0f, second = 0f, third = 0f, pace = 0f;
		for ( int b = 0; b < Alley.Balls; b++ )
		{
			if ( table.OrbIs[b].x < 1.5f ) { Stage[b] = 0f; continue; }
			Swells( b, table.Orb[b].y, table.Orb[b].w, table.OrbIs[b].y );
			float speed = length( new Vector2( table.Orb[b].z, table.Orb[b].w ) );
			float much = Weighs( table.Orb[b].y, speed, table.OrbIs[b].y );
			if ( much > top ) { third = second; second = top; top = much; pace = Pace( speed ); }
			else if ( much > second ) { third = second; second = much; }
			else if ( much > third ) third = much;
		}
		Rumbles( min( top + RollSecond * second + RollThird * third, 1f ), pace, now );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var table = Scene.First<Alley>();
		if ( !party.IsValid() || !party.Started || !table.IsValid() || party.Floor != Party.Alley ) { Hush(); return; }
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		Clatter = max( Clatter - KnockThins * dt, 0f );
		Crowd = max( Crowd - Thins * dt, 0f );
		Burst = max( Burst - StrikeFades * dt, 0f );
		int next = table.EventNext;
		if ( table.Round != Round || next < Handled )
		{
			Round = table.Round; Handled = 0; Place = 0; Sounded = 0; Felt = 0; Dropped = 0; Thinned = 0; Grains = 0; Tumbled = 0; Strikes = 0; Within = 0; Most = 0; Second = (int)now;
			Clatter = 0f; Crowd = 0f; Burst = 0f; StrikeAt = -100f; RollNext = 0f; Rolling = 0f; MockIs = 0; ChainLeft = 0; Over = false; Hush();
			for ( int b = 0; b < Alley.Balls; b++ ) Stage[b] = 0f;
			for ( int s = 0; s < Log; s++ ) { Per[s] = 0f; Rolled[s] = 0f; }
		}
		bool playing = party.Phase == Party.Play && table.Set;
		Sec = clamp( (int)party.Since, 0, Log - 1 );
		if ( TestEvery > 0f && party.Since >= TestAfter ) Rehearse( party, now );
		else
		{
			int from = max( Handled, next - Alley.Events );
			for ( int e = 0; e < Alley.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = table.Event[n % Alley.Events]; var its = table.EventIs[n % Alley.Events];
				int what = (int)was.w, thing = (int)its.y;
				float span = what == Alley.Came ? table.OrbIs[clamp( thing, 0, Alley.Balls - 1 )].z - now : 0f;
				Heard( party, what, (int)its.x, thing, (int)its.z, its.w, span, now );
			}
			if ( playing && !Over && table.Winner < 0 ) Watches( table, now );
			else Rolling = 0f;
		}
		Handled = next;
		for ( int i = 0; i < Lanes; i++ )
		{
			var lane = Lane[i]; var how = LaneIs[i]; var by = LaneBy[i];
			if ( lane.x < 0.5f || now < lane.y ) continue;
			Dry( (int)lane.w, how.x, how.y * (1f + how.z * Vary( 51 + i, now )) );
			Lane[i] = new Vector4( lane.x - 1f, lane.y + lane.z, lane.z * by.z, lane.w );
			LaneIs[i] = new Vector4( how.x * by.x, how.y * by.y, how.z, 0f );
		}
		if ( (int)now != Second )
		{
			Most = max( Most, Sounded - Within );
			Second = (int)now; Within = Sounded;
		}
	}
}
