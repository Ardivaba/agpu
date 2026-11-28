using static Sandbox.Gpu.Glsl;

/// <summary>
/// What a match shows over the picture, with next to no words: the lift's display counting the floors down, the round's
/// bar, a lift button per seat with its score, the storey's name slamming in, the power-up seat 0 carries, the way to
/// the hatch in the lobby, and the standings: the buttons reorder as everyone falls. On the street it frames the
/// finale from the screen's edges: a ladder of lift buttons that fills from the last place up as each seat lands, the
/// winner's card and headline at the crown, the scores counted up, and the bar of the time left before the lift goes
/// back up. It runs on the match's own clock, so a pause holds it still; the finale is drawn from the seconds into it alone.
/// In the office every button carries its seat's kit over it (a bomb per bomb it may have down, dark while that one
/// lies; a cell per cell its blast reaches; a chevron per step of speed; a boot once it kicks), seat 0's bombs and
/// reach stand large beside its button, a tape at the right edge tells who blew up whom (the bomb's owner, a bomb,
/// the one it took; an arrow down for the ceiling), a button whose seat is out is scorched, and once the ceiling
/// starts down the round's bar turns to red hazard stripes and the lift's display flickers.
/// In the dark the HUD loses its power with the storey: black panels with thin amber outlines, each button an outline
/// in its seat's colour, lit again in flickers ahead of a surge and through it. Over every button a red bar is the
/// time that seat has been it, the crown on whoever stands best; who is it sits on a red jagged burst that beats like
/// a heart (faster in the last seconds) under a bolt, sparks fly along the row from the old it to the new, and the
/// tape at the right edge tells who tagged whom. When the human is it the screen's edges throb red and its button is
/// larger; when it is near in the dark its burst shows at the edge on its side; a shut eye marks the human as hidden.
/// In the arcade the HUD is dressed as the machine: the round's bar in a chrome frame with bulbs chasing round it
/// (red in the last seconds, every colour in a frenzy), bulbs running down the lift's panel, the buttons on an apron,
/// the steel balls in play in a trough beside the bar, a new one dropping in. Over every button is its seat's flipper
/// in its colour: it snaps up when fired, is grey while it cools, sparks when it strikes a ball; the human's stands
/// large beside its button in a ring of bulbs that fills as it cools, and pulses as the storey begins. A seat a ball
/// puts out has its button slammed flat with a dent, the tape at the right edge tells whose flipper sent the ball
/// (or the ball alone, or the drain), and a frenzy runs lights along the screen's top and bottom.
/// In the war room the HUD is an operations board: olive plates, stencilled edges, a brass rim on the round's bar.
/// Over every button a plate shows what its seat is (a soldier, a tank, a plane) with the wait before it may change
/// again as a bar and its weapon's reload as a lamp; a seat put out keeps the kind it died as, scorched. Beside the
/// human's button stand its kind, an arrow and the kind its action will make it, in a ring that fills as the change
/// comes ready, and under them its weapon: the tank's range filling, the soldier's lock closing, the plane's bomb
/// loading. When something that can kill it is about to land the board flashes red, and the next kind blazes when
/// changing now would save it. The storey's name comes in under the three kinds in their order; the tape at the
/// right edge tells who took whom with what (or the barrage), and whose change has just saved it from a blast; when
/// the barrage begins red hatching creeps in from both ends of the round's bar.
/// Over the skyline an arrow bounces over every piece waiting in the streets, in the colour of its worth, and over
/// the human's own pad while they carry. Beside the human's button a panel holds the burst, a bolt in a ring of bulbs
/// that fills as it comes ready, and the hook: what hangs on it, by name, and what it is worth; the panel flashes red
/// while another helicopter is about to touch theirs. The tape at the right edge tells who crashed into whom and who
/// brought home how much.
/// At the grand prix a panel at the right, the lift's twin, carries the human's place in the race, large, gold, silver
/// or bronze on the podium, and under it a chequered flag and the lap they are on; below it is the slot of the item they
/// hold, its three pictures flicking past while the box's roulette runs. Three lamps in the middle come on red a beat
/// apart and go green with GO; the buttons stand in the order of the race with the crown on whoever leads, each
/// counting its seat's laps; the last lap is called on a yellow tape, facing back down the road on a red one that
/// blinks, and crossing the line for the last time brings the flag's word and the place they took.
/// At the beat a panel at the right, the lift's twin, carries a drum that fills to each beat and bangs on it, under it
/// a pip for every beat until the floor changes (yellow for the last two, red for the last) and the human's perfects by
/// a gold star; a perfect slams its word in on a gold tape, and flashes gold behind the button of whoever stepped it.
/// At the skatepark a panel at the right, the lift's twin, carries the human's score, large, counting up as a combo is
/// banked, and under it their place; a gold sticker on its corner says x2 or x4 while the spot or the last seconds
/// double what they do. Over every skater floats its combo, the points not yet banked and what multiplies them,
/// larger with every trick and shaking as the multiplier climbs: banked it flies into its seat's button, lost it
/// breaks in two and falls. The human's tricks stack into a feed above the buttons, over a bar that fills as they
/// roll away clean; a bail slams its word in on a red tape. The buttons stand in the order of the scores, each with
/// its score, the crown on whoever leads.
/// On the dirt track a panel at the right, the lift's twin, carries the human's place, large, and under it the metres
/// they have ridden. Under the round's bar a line is the stretch of course the picture holds, every seat a sticker on
/// it where it rides, the leader at its right end, the human's the larger. Over the human's button stand their
/// engine, a flame and eight cells that fill from yellow to red, shaking and blinking red near the stall, dark and
/// steaming while stalled, blue for a moment through a cooler, and their boot over a bar that fills as the kick comes
/// ready. The buttons stand in the order of the race, the leader's with the crown and its metres, every other with
/// how far behind it is. The start's three lamps and GO are the grand prix's; the wall, the lead taken or lost and a
/// clean landing each slam their word in on a tape.
/// On the floor that is lava a panel at the right, the lift's twin, carries a tall glass with the lava rising in it,
/// the stretch it will fill in the next three seconds dim above it, a cream bar where the pile's top is and the
/// human's sticker beside it at the height they stand; beside the glass is how many still stand, large, over a dot
/// for every seat, dark once it is out. The panel turns red and beats while the lava is within a layer of the
/// human's feet. When the lava starts its word slams in on a tape; the tape at the right edge tells who went out and
/// how (a flame, or an arrow down for a block; a boot after whoever shoved them in), and the buttons stand in the
/// order of the round: those still up first, then whoever went out last, scorched or pressed flat.
/// On the pitch every button counts its seat's points of the round, the crown on whoever has the most. A goal throws
/// a gold burst behind the scorer's button, which jumps, and +1 rises from it; the button of the seat that let it in
/// shakes on a red burst and -1 drops onto it when it had a point to lose. An own goal is its own thing: the button
/// sags flat and sways on a jagged burst of its own colour, and its -1 is purple and swings as it drops.
/// At the lift a short strip under the round's bar is the lap: a disc for every seat still in, the first of them the
/// places on the lap's lifts, lift by lift in the order they open (cream while free, rimmed in the colour of whoever
/// stands on that lift, filled with it round a dark dot once the lift has shut on them), the rest hollow and red:
/// those who will go. It pops in when the lifts are called; when the lap ends whatever was not ridden drops out of it
/// and the rest close up, and it shakes when nobody rode. During a lap every button has a disc under it: filled in
/// its colour once a lift has shut on its seat, holed while it only stands on an open lift, a red ring that
/// beats (faster as the last lift is about to shut) while it has no place; it shakes when a lift shuts and puts the
/// seat off. Whoever a lift shuts on flashes gold.
/// At the bell every button has its ring under it: a bar that fills in the seat's colour as the ring winds up, is
/// white and beats at the full, faster until it goes off by itself, flashes and empties when the ring is let go, and
/// shakes and splits on a red crack when it is broken; after a ring it fills dimly until the seat may wind again.
/// Beside the bar is a dot for every seat this one has put over the edge, in that seat's colour. Under the round's
/// bar a row of planks is the floor from its rim to its middle: those that have dropped are dark, the one that goes
/// next blinks red, faster as its time runs out, and trembles before it falls out of the row; the round one at the
/// end is the middle, which stays. The last seat on the floor flashes gold.
/// On the court a speedometer stands under the round's bar: a disc for each ball, dark until it comes, blinking while
/// it hangs, then in the colour of whoever hit it last; a gauge that fills with the fastest ball's speed in its
/// owner's colour, a gold tick held at the round's record, and the speed in kilometres an hour, which jumps at every
/// hit and harder, gold, at a smash. Under every button is a disc for each life (the one just lost falls out red, on
/// a red burst behind the button) and the fastest ball that seat has hit, gold while it is the round's record.
/// </summary>
[Title( "HUD" ), Category( "Party" ), Icon( "dashboard" ), Order( 61 )]
public sealed class Hud : GpuComponent
{
	const float RowTop = 926f, Apart = 112f, FloorsApart = 10f;
	const float LadderLeft = 40f, LadderTop = 292f, CardTall = 124f, RungPitch = 78f, HeadlineHold = 3.5f, CountSeconds = 0.9f;
	const float FeedHold = 2f, FeedTop = 150f, FeedPitch = 76f;
	const int Feeds = 3, Unknown = -1, Ceiling = -2, Drain = -3, Barrage = -4, Homed = -5, Dodge = 9;
	static readonly string[] Loads = { "CRATE", "PIANO", "TOILET", "CAR", "SAFE", "TEDDY", "SOFA", "VENDING" };
	const float CutSeconds = 1.2f, ZapSeconds = 0.3f;
	const int Sockets = 8, Bulbs = 26, Ringed = 12;
	const float BlazeSeconds = 1.3f;
	const int Tape = 5, Grind = 6, Aired = 7, Gap = 8, Spins = 8;
	const int Cells = 8;
	const int Tolls = 34, Deck = 32;
	const int Whirls = Party.Max + 2, Rink = Party.Max;
	const int Strokes = 15, Stings = 4;
	static readonly string[] Moves = { "OLLIE", "KICKFLIP", "HEELFLIP", "SHUVIT", "VARIAL", "GRAB", "GRIND", "AIR", "GAP", "180", "360", "540", "720", "900", "1080" };
	static readonly string[] Storeys = { "ROOF", "FREEZER", "POOL", "OFFICE", "DARK", "ARCADE", "WAR ROOM", "SKYLINE", "GRAND PRIX", "BEAT", "SKATEPARK", "DIRT TRACK", "LAVA", "DINER", "PITCH", "SEESAW", "TIC TAC TOE", "LIFT", "BELL", "CAROUSEL", "COURT", "EIGHT BALL", "ALLEY", "CONGA", "RO SHAM BO", "STREET" };
	/// <summary>How wide each of Slams is set at 64, so its tape can be cut to it.</summary>
	static readonly float[] SlamWide = { 252f, 354f, 252f, 320f, 320f, 320f, 371f, 354f, 439f, 252f, 422f, 439f, 524f, 286f, 286f, 354f, 388f, 252f, 252f, 405f, 303f, 354f, 337f, 354f, 592f, 320f };
	public static readonly string[] Slams = { "THE ROOF", "THE FREEZER", "THE POOL", "THE OFFICE", "LIGHTS OUT", "THE ARCADE", "THE WAR ROOM", "THE SKYLINE", "THE GRAND PRIX", "THE BEAT", "THE SKATEPARK", "THE DIRT TRACK", "THE FLOOR IS LAVA", "THE DINER", "THE PITCH", "THE SEESAW", "TIC TAC TOE", "THE LIFT", "THE BELL", "THE CAROUSEL", "THE COURT", "EIGHT BALL", "THE ALLEY", "THE CONGA", "ROCK PAPER SCISSORS", "THE STREET" };
	static readonly string[] Places = { "1ST", "2ND", "3RD", "4TH", "5TH", "6TH", "7TH", "8TH" };
	static readonly int[] Pretend ={ 9, 4, 12, 7, 2, 10, 5, 1 };
	static readonly int[] PretendWon = { 3, 1, 6, 4, 0, 5, 2, 0 };

	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Kit { get; set; } = "textures/ui-kit.png";
	/// <summary>Made-up scores, for pictures.</summary>
	[Property] public bool TestScores { get; set; }
	/// <summary>The power-up seat 0 seems to hold (Flood's numbers), for pictures.</summary>
	[Property] public int TestHeld { get; set; }
	/// <summary>A seat (1..8) that seems to have just been hit, for pictures.</summary>
	[Property] public int TestStun { get; set; }
	/// <summary>Every seat seems to carry a different kit, some of its bombs down, for pictures.</summary>
	[Property] public bool TestKits { get; set; }
	/// <summary>The office's ceiling seems to be coming down, for pictures.</summary>
	[Property] public bool TestAlarm { get; set; }
	/// <summary>Three made-up tapes of who blew up whom, for pictures.</summary>
	[Property] public bool TestFeed { get; set; }
	/// <summary>The dark's HUD on any storey with made-up tags, for pictures: it changes hands every three seconds, a surge every seven.</summary>
	[Property] public bool TestDark { get; set; }
	/// <summary>The arcade's HUD on any storey with made-up flippers, balls, tapes and a frenzy every nine seconds, for pictures.</summary>
	[Property] public bool TestArcade { get; set; }
	/// <summary>The war room's HUD on any storey from WarDrill's made-up round, with tapes, a threat every five seconds and the barrage, for pictures.</summary>
	[Property] public bool TestWar { get; set; }
	/// <summary>The grand prix's HUD on any storey from a made-up race sixteen seconds long: the lights, places changing hands, the laps, the roulette and each item, a wrong way, the last lap and the finish, for pictures.</summary>
	[Property] public bool TestRace { get; set; }
	/// <summary>The beat's HUD on any storey from a made-up song: a change every four beats, a perfect for the human every three seconds and for the others between, for pictures.</summary>
	[Property] public bool TestBeat { get; set; }
	/// <summary>The skatepark's HUD on any storey from SkateFxDrill's made-up round: combos building, banking and lost, the feed of tricks, places changing hands, the spot and the last seconds coming and going, the bail's word every nine seconds, for pictures.</summary>
	[Property] public bool TestSkate { get; set; }
	/// <summary>The dirt track's HUD on any storey from MotoFxDrill's made-up race: the gaps changing, the engine heating, the kick, a clean landing, the lead taken and lost, and the start's lamps every eighteen seconds; the engine stalls and is cooled every eleven seconds and the wall's word comes every thirteen, for pictures.</summary>
	[Property] public bool TestMoto { get; set; }
	/// <summary>The lava floor's HUD on any storey from LavaFxDrill's made-up round thirty seconds long: the lava starting at six seconds and rising, the human climbing ahead of it and then caught by it, five seats going out burned, squashed and shoved, for pictures.</summary>
	[Property] public bool TestLava { get; set; }
	/// <summary>The diner's HUD on any storey from DinerFxDrill's made-up round twelve seconds long: every seat's burger at a different height, layers going on, one pried off, a seat left one layer from whole and a burger finished, for pictures.</summary>
	[Property] public bool TestDiner { get; set; }
	/// <summary>The pitch's HUD on any storey from SoccerFxDrill's made-up round twelve seconds long: a goal at 3.7 seconds that gives seat 0 a point and costs seat 1 one, and seat 5's own goal at 9.5, for pictures.</summary>
	[Property] public bool TestSoccer { get; set; }
	/// <summary>Tic tac toe's HUD on any storey from a made-up round sixteen seconds long: every seat's row growing at its own pace, seat 3 ahead first; seat 1 takes a shape of seat 3's from 3.5 to 6.5 seconds, whose row drops; seat 0 has four at 6.3, a swap that would win broken at 9.5, and another from 10.5 that makes five at 13.5, for pictures.</summary>
	[Property] public bool TestTictac { get; set; }
	/// <summary>For pictures: the lift's HUD on any storey from a made-up round twenty-four seconds long: six seats in and lifts 0, 1 and 3 called at 0.5 seconds, opening at 2, 3 and 4 and shutting at 4.5, 5.5 and 6.5; seats 0 and 1 are shut in the first and seat 4 put off it, seat 2 in the second, seat 3 in the third after seat 5 leaves it; seat 5 goes over the lobby's edge at 5.8 and seat 4 is out when the lap ends; then laps of four, three and two seats, a put-off or a shove in each, seat 2 over the edge at 11.4 so that everyone left has a place, and seat 0 riding alone at 21.</summary>
	[Property] public bool TestLift { get; set; }
	/// <summary>For pictures: the bell's HUD on any storey from a made-up round sixteen seconds long: seat 4 winds to the full from 0.5 seconds and its ring goes off by itself at 2.7; seat 0 lets a short one go at 1.8, winds to the full from 6 until it goes off at 8.2 and lets another go at 12.9; seat 1's ring is broken at 3.3, seat 3's at 6.6 and seat 4's at 7.6; rings of planks drop at 6 and 10.5 and a third is due at 15; seats 3, 5, 4, 1 and 2 go over the edge at 8.9, 13.4, 14.2, 14.6 and 15 (seat 0's five pips) and, where eight play, seat 6 at 5.2 (seat 2's pip) and seat 7 by itself at 10.2; seat 0 wins at 15.</summary>
	[Property] public bool TestBell { get; set; }
	/// <summary>For pictures: the carousel's HUD on any storey from a made-up round of sixty-four seconds told in sixteen: the deck a notch faster every two and a half, the arms coming at their own seconds; seat 5 comes down on seat 2 at 14 and seat 1 on seat 0 at 34, seat 4 jumps at 5, 25 and 45; seat 3 is out at 22 and, where eight play, seat 6 at 46.</summary>
	[Property] public bool TestCarousel { get; set; }
	/// <summary>For pictures: the court's HUD on any storey from a made-up round sixteen seconds long (1), or held still that many tenths of a second into it (2 and up): the first ball hangs until 1.3 seconds and is hit at 2, 2.9, 3.7 (a smash), 4.4 and 5; it takes a life from seat 1 at 5.6 and falls back to its slowest; the second comes at 4, is let go at 5.3 and is hit ten times from 6.4 to 10.9, four of them smashes, up to the fastest a ball flies; it takes a life from seat 4 at 11.5; the third comes at 12; seat 1 loses lives again at 12.4 and 13.6 and is out.</summary>
	[Property] public int TestCourt { get; set; }
	/// <summary>Nothing is drawn over the picture, for footage.</summary>
	[Property] public bool TestHide { get; set; }
	[Local] public bool Kicking;
	[Local] public float Pitched;           // seconds into the pitch's made-up round, for pictures
	[Local, Size( Party.Max )] public int[] Goals;          // a seat's points on the pitch
	[Local, Size( Party.Max )] public int[] LetIn;          // goals against it
	[Local, Size( Party.Max )] public int[] OwnIn;          // of those its own
	[Local, Size( Party.Max )] public int[] Docked;         // 1: the last one against it cost it a point
	[Local, Size( Party.Max )] public float[] GoalAt;       // Clock it last gained a point
	[Local, Size( Party.Max )] public float[] LetAt;        // Clock one last went into its goal
	[Local, Size( Party.Max )] public float[] OwnAt;        // Clock it last put one into its own
	[Local] public bool Boarding;
	[Local] public float Lapped;            // seconds into the lift's made-up round, for pictures
	[Local] public int Calling;             // the lap's stage, Wait .. Over
	[Local] public float CalledAt;          // Clock the lap was called
	[Local] public float MetAt;             // Clock it ended with somebody riding
	[Local] public float VoidAt;            // Clock it ended with nobody riding
	[Local] public bool Voided;             // it ended so, and is played again
	[Local] public bool Shutting;           // its last lift is about to shut
	[Local] public int Berths;              // places on its lifts
	[Local] public int Queue;               // discs in its strip: the seats that were in when it was called
	[Local] public int Riding;              // seats a lift has shut on
	[Local] public float Span;              // how wide its strip is
	[Local] public int Inside;              // seats in now
	[Local] public float FellAt;            // Clock one last went over the lobby's edge during a lap
	[Local, Size( Party.Max )] public int[] Holder;         // the seat on a place + 1 (0: free)
	[Local, Size( Party.Max )] public int[] Locked;         // 1: that seat rides it
	[Local, Size( Party.Max )] public int[] Packed;         // 1: its lift is open with more seats on it than it takes
	[Local, Size( Party.Max )] public int[] Crowded;        // 1: a seat stands on such a lift
	[Local, Size( Party.Max )] public float[] PipAt;        // where a disc of the strip stands in it
	[Local, Size( Party.Max )] public int[] Kept;           // where it closes up to once the lap has ended (-1: it drops out)
	[Local, Size( Party.Max )] public int[] Berth;          // the lift a seat stands on + 1 (0: none)
	[Local, Size( Party.Max )] public int[] Hold;           // 1: it stands on an open lift; 2: it rides
	[Local, Size( Party.Max )] public float[] BerthAt;      // Clock it stepped onto one
	[Local, Size( Party.Max )] public float[] BumpedAt;     // Clock one shut and put it off
	[Local, Size( Party.Max )] public float[] RodeAt;       // Clock one shut on it
	[Local, Size( Party.Max )] public int[] Ousted;         // 1: it is out of the round
	[Local] public bool Tolling;
	/// <summary>The bell, four ledgers of a seat each and then two of the floor: how far its ring is wound 0..1 (0: it does not wind), how far it was when it was let go or broken, how far through the hold at the full it is, how far through its rest after a ring (1: it may wind); Clock its ring was last let go, was last broken, its rest ended, it last put a seat over the edge; the bell's own clock of the last ring read and of the last break, seats it has put over the edge; the seat that put it over the edge + 1 (0: nobody), Clock it went, 1 once it is out; seconds into the made-up round, rings of planks gone, Clock one last dropped, the blinks of the one that drops next counted up; 1 while another will drop, 1 while it trembles, the last seat on the floor + 1 (0: nobody yet), Clock it was that.</summary>
	[Local, Size( Tolls )] public Vector4[] Chime;
	[Local] public bool Whirling;
	/// <summary>The carousel, a ledger of each seat and then two of the deck: the seat that last came down on it + 1 (0: nobody), Clock of that, how high its feet are off the deck, 1 once the made-up round has it out; seconds into the round, arms that have come, times the deck was told to be faster, the round's second from which the newest arm can touch; Clock the deck was last told to be faster, Clock an arm last came.</summary>
	[Local, Size( Whirls )] public Vector4[] Whirl;
	[Local] public bool Stamping;
	[Local] public float Stamped;           // seconds into tic tac toe's made-up round, for pictures
	[Local] public int Ahead;               // the seat whose row leads + 1 (0: nobody has two in a row)
	[Local, Size( Party.Max )] public int[] Rows;           // a seat's longest row
	[Local, Size( Party.Max )] public float[] RowAt;        // Clock it last grew
	[Local, Size( Party.Max )] public int[] Lost;           // how long its row was before a shape was taken out of it
	[Local, Size( Party.Max )] public float[] LostAt;       // Clock that happened
	[Local, Size( Party.Max )] public float[] Taking;       // how far along its swap is, 0..1 (below 0: it is not swapping)
	[Local, Size( Party.Max )] public int[] Dire;           // 1: that swap would make its five in a row
	[Local] public bool Dining;
	[Local, Size( Party.Max )] public int[] Stack;          // layers on a seat's plate
	[Local, Size( Party.Max )] public float[] StackAt;      // Clock that last changed
	[Local, Size( Party.Max )] public int[] Robber;         // the seat that pries its plate + 1 (0: none)
	[Local] public bool Hopping;
	[Local] public bool Erupted;            // the lava has begun to rise
	[Local] public float EruptAt;           // Clock it did
	[Local] public float Magma;             // how high it stands over the floor
	[Local] public float MagmaSoon;         // how high it will stand three seconds on
	[Local] public float Summit;            // how high the pile's top is
	[Local] public float Perch;             // how high the human stands
	[Local] public float Sounding;          // metres the glass holds
	[Local] public bool Singed;             // the lava is within a layer of the human's feet
	[Local] public int Upright;             // seats still standing
	[Local] public float UprightAt;         // Clock one last went out
	[Local] public int Fallen;              // seats out so far
	[Local, Size( Party.Max )] public int[] FellAs;         // the order a seat went out in, 1 the first (0: it stands)
	[Local, Size( Party.Max )] public int[] FellFlat;       // 1: it was squashed
	[Local, Size( Feeds )] public int[] FeedFlat;
	[Local, Size( Party.Max )] public float[] TrodAt;       // Clock a seat's stomp last knocked someone
	[Local, Size( Party.Max )] public float[] ReeledAt;     // Clock it was last knocked
	[Local, Size( Party.Max )] public float[] CreditAt;     // Clock one it had knocked went out
	[Local] public int Doom;                // how the round ended for the human: 1 burned, 2 squashed, 3 the last one up (0: it has not)
	[Local] public float DoomAt;
	[Local, Size( Lava.Events )] public float[] Scalded;    // the Clock of what was last read from each slot of the Lava's events
	[Local] public bool Motoring;
	[Local] public float Warmth;            // how hot the human's engine is, 0..1
	[Local] public bool Seized;             // it has stalled
	[Local] public float SeizedAt;
	[Local] public float ChilledAt;         // Clock a cooler last took its heat
	[Local] public float Boot;              // how far the human's kick has come ready, 0..1
	[Local] public float BootAt;            // Clock it last came ready or was thrown
	[Local] public float WalledAt;          // Clock the human was last put into the wall
	[Local] public float FrontAt;           // Clock the human last took the lead or lost it
	[Local] public bool Fronted;            // they took it
	[Local] public float CleanAt;           // Clock of the human's last clean landing
	[Local] public float Front;             // how far along the course the leader is
	[Local, Size( Party.Max )] public float[] Metres;       // how far each seat has ridden
	[Local, Size( Moto.Events )] public float[] Ridden;     // the Clock of what was last read from each slot of the Moto's events
	[Local] public bool Skating;
	[Local] public float PaidAt;            // Clock the human last banked a combo
	[Local] public float WipedAt;           // Clock the human last bailed
	[Local] public float Clean;             // how far the human's roll-away has come toward the bank, 0..1
	[Local] public int Doubled;             // what a trick counts for the human now: 1, 2 or 4
	[Local] public float DoubledAt;
	[Local] public int Said;                // tricks in the human's feed
	[Local] public float SaidAt;
	[Local] public int SaidWas;             // tricks in the feed that last ended
	[Local] public float HushAt;            // Clock it ended
	[Local] public bool Hushed;             // it ended in a bail
	[Local, Size( Tape )] public int[] Say;
	[Local, Size( Tape )] public int[] SayWas;
	[Local, Size( Skate.Events )] public float[] Noted;     // the Clock of what was last read from each slot of the Skate's events
	[Local, Size( Party.Max )] public Vector3[] Over;       // where on the screen a skater's combo floats (z 0: off it)
	[Local, Size( Party.Max )] public Vector4[] Stake;      // its combo: points, multiplier, Clock of its last trick, tricks
	[Local, Size( Party.Max )] public float[] GainAt;       // Clock its combo last grew
	[Local, Size( Party.Max )] public Vector4[] Paid;       // how its last combo ended: Clock, what it came to, 1 banked or 2 lost
	[Local, Size( Party.Max )] public Vector2[] PaidFrom;   // where on the screen it ended
	[Local, Size( Party.Max )] public float[] Banked;       // its points banked
	[Local] public bool Dancing;
	[Local] public int Tempo;               // beats of the song gone by
	[Local] public float Pulse;             // how far through the beat it is, 0..1
	[Local] public float PulseAt;           // Clock of the last beat
	[Local] public int Bars;                // pips shown: the beats between changes
	[Local] public int Until;               // beats until the floor changes
	[Local] public int Perfects;            // the human's
	[Local, Size( Party.Max )] public float[] PerfAt;   // Clock of a seat's last perfect
	[Local] public bool Racing;
	[Local] public bool Flagged;            // the lights have gone out
	[Local] public float Lamps;             // seconds into the start's lights (below 0: they are not counting)
	[Local] public float GoneAt;            // Clock they went out
	[Local] public int Standing;            // the human's place in the race, 0 the best
	[Local] public float StandingAt;
	[Local] public bool Gained;
	[Local] public int LapOn;               // the lap the human is on, 1 ..
	[Local] public float LapAt;
	[Local] public int Pocketed;            // the item the human holds
	[Local] public float RollsUntil;        // Clock its box's roulette stops
	[Local] public float SpentAt;
	[Local] public float HomeAt;            // Clock the human finished (0: they have not)
	[Local] public int HomeAs;              // the place they took, 0 the best
	[Local] public float AstrayFor;
	[Local] public bool Astray;             // the human faces back down the road
	[Local] public float AstrayAt;
	[Local, Size( Party.Max )] public int[] Order;
	[Local, Size( Party.Max )] public int[] Laps;
	[Local] public bool Warring;
	[Local] public bool Raided;
	[Local] public float Raid;
	[Local] public bool Peril;
	[Local] public bool Spared;
	[Local] public bool Ready;
	[Local] public float ReadyAt;
	[Local] public float Wind;
	[Local] public bool Locking;
	[Local] public float BlastSeen;
	[Local, Size( Party.Max )] public int[] KindOf;
	[Local, Size( Party.Max )] public float[] KindAt;
	[Local, Size( Party.Max )] public float[] Cooled;
	[Local, Size( Party.Max )] public float[] Loaded;
	[Local, Size( Party.Max )] public float[] FateAt;
	[Local, Size( Party.Max )] public int[] DiedAs;
	[Local, Size( Feeds )] public int[] FeedArm;
	[Local, Size( Feeds )] public int[] FeedAs;
	[Local, Size( Feeds )] public int[] FeedWith;
	[Local] public bool Started;
	[Local] public bool Pinning;
	[Local] public bool Frenzied;
	[Local] public float FrenzyAt;
	[Local] public int Rolling;
	[Local] public int RollingFrom;
	[Local] public float RolledAt;
	[Local, Size( Party.Max )] public float[] FlipUp;
	[Local, Size( Party.Max )] public float[] FlipAt;
	[Local, Size( Party.Max )] public float[] StruckAt;
	[Local, Size( Party.Max )] public int[] Owns;
	[Local] public bool Tagging;
	[Local] public bool Dimmed;
	[Local] public bool Lit;
	[Local] public float DimAt;
	[Local] public int It;
	[Local] public int Tagger;
	[Local] public float ZapAt;
	[Local] public float Most;
	[Local] public float Pound;
	[Local] public bool Hid;
	[Local] public float HidAt;
	[Local] public Vector3 Scent;
	[Local, Size( Party.Max )] public float[] HeldOf;
	[Local, Size( Party.Max )] public int[] Stands;
	[Local] public bool Digging;
	[Local] public bool Alarmed;
	[Local] public float AlarmAt;
	[Local, Size( Party.Max )] public Vector4[] KitOf;
	[Local, Size( Party.Max )] public float[] Lying;
	[Local, Size( Party.Max )] public float[] KitAt;
	[Local, Size( Party.Max )] public int[] StateWas;
	[Local, Size( Party.Max )] public float[] OutAt;
	[Local, Size( Feeds )] public float[] FeedAt;
	[Local, Size( Feeds )] public int[] FeedWho;
	[Local, Size( Feeds )] public int[] FeedBy;
	[Local] public float Wide;
	[Local] public float Now;
	[Local] public int PhaseWas;
	[Local] public int Number;
	[Local] public float NumberAt;
	[Local] public int Second;
	[Local] public float SecondAt;
	[Local] public int Carried;
	[Local] public float CarriedAt;
	[Local] public int Leader;
	[Local] public int Blipped;
	[Local] public Vector2 Rise;
	[Local] public Vector3 Hatch;
	[Local] public bool Hauling;
	[Local, Size( Sky.Cargos )] public Vector3[] Freight;   // where on the screen a piece waits, and what it is worth (0: none)
	[Local] public Vector3 Homeward;                        // where on the screen the human's pad is while they carry (z 0: they do not)
	[Local] public bool Flying;                             // the skyline's round is being followed
	[Local] public float Thrust;                            // how far the human's burst has come ready, 0..1
	[Local] public float ThrustAt;                          // Clock it last came ready or was spent
	[Local] public int Slung;                               // what hangs on the human's hook: its kind + 1 (0: nothing)
	[Local] public int SlungWorth;
	[Local] public float SlungAt;
	[Local] public bool Close;                              // another helicopter is about to touch the human's
	[Local, Size( Sky.Crashes )] public float[] CrashRead;  // the Clock of what was last read from each slot of the Sky's crashes
	[Local, Size( Party.Max )] public float[] HomeRead;     // the Clock of each seat's last delivery read
	[Local] public float Show;
	[Local] public float ShowWas;
	[Local] public float Crown;
	[Local] public float LeftAt;
	[Local] public float Away;
	[Local] public float Sunk;
	[Local] public float CountAt;
	[Local] public int Cast;
	[Local] public int Champ;
	[Local, Size( Party.Max )] public int[] Points;
	[Local, Size( Party.Max )] public int[] Before;
	[Local, Size( Party.Max )] public int[] Final;
	[Local, Size( Party.Max )] public float[] Shown;
	[Local, Size( Party.Max )] public float[] BlipAt;
	[Local, Size( Party.Max )] public float[] HitAt;
	[Local, Size( Party.Max )] public float[] HitWas;
	[Local, Size( Party.Max )] public int[] Rank;
	[Local, Size( Party.Max )] public Vector2[] Slot;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;

	static Color Accent( int floor ) => floor == Party.Hands ? Ui.Hex( "#3ad1ff" ) : floor == Party.Conga ? Ui.Hex( "#ff3fb4" ) : floor == Party.Alley ? Ui.Hex( "#ff8a3c" ) : floor == Party.Cue ? Ui.Hex( "#1fbf6b" ) : floor == Party.Court ? Ui.Hex( "#c8f03c" ) : floor == Party.Carousel ? Ui.Hex( "#ff6b4a" ) : floor == Party.Bell ? Ui.Hex( "#e9b24a" ) : floor == Party.Lift ? Ui.Hex( "#ffd23a" ) : floor == Party.Tictac ? Ui.Hex( "#ff4fa3" ) : floor == Party.Seesaw ? Ui.Hex( "#ffb020" ) : floor == Party.Soccer ? Ui.Hex( "#3ddc5a" ) : floor == Party.Diner ? Ui.Hex( "#ff5a3c" ) : floor == Party.Freezer ? Ui.Hex( "#33e6db" ) : floor == Party.Flood ? Ui.Hex( "#2196f2" ) : floor == Party.Office ? Ui.Hex( "#b4f03a" ) : floor == Party.Dark ? Ui.Hex( "#ff9a2e" ) : floor == Party.Arcade ? Ui.Hex( "#b45cff" ) : floor == Party.War ? Khaki() : floor == Party.Sky ? Ui.Hex( "#7fd4ff" ) : floor == Party.Race ? Ui.Hex( "#ff4d2e" ) : floor == Party.Beat ? Ui.Hex( "#ff3df0" ) : floor == Party.Skate ? Ui.Hex( "#3dffb0" ) : floor == Party.Moto ? Ui.Hex( "#ff8a1f" ) : floor == Party.Lava ? Ui.Hex( "#ff3b1a" ) : Ui.Hex( "#ffc208" );
	/// <summary>A layer of the diner's burger: its colour, and where it lies on the plate over a seat's button.</summary>
	static Color Slice( int layer ) => layer == Diner.BunBottom ? Ui.Hex( "#d98a3a" ) : layer == Diner.Patty ? Ui.Hex( "#5a2e1a" ) : layer == Diner.Cheese ? Ui.Hex( "#ffc61a" ) : layer == Diner.Lettuce ? Ui.Hex( "#57c443" ) : Ui.Hex( "#e09a45" );
	static float SliceTop( int layer ) => layer == Diner.BunBottom ? 45f : layer == Diner.Patty ? 35f : layer == Diner.Cheese ? 29f : layer == Diner.Lettuce ? 22f : 6f;
	static float SliceTall( int layer ) => layer == Diner.BunBottom ? 10f : layer == Diner.Patty ? 8f : layer == Diner.Cheese ? 4f : layer == Diner.Lettuce ? 5f : 14f;
	static float SliceLeft( int layer ) => layer == Diner.Patty ? 9f : layer == Diner.Cheese ? 6f : layer == Diner.Lettuce ? 7f : 11f;
	static Color Khaki() => Ui.Hex( "#c4b05a" );
	static Color Brass() => Ui.Hex( "#d9a441" );
	static Color Olive() => Ui.Hex( "#4b5320" );
	static Color Drab() => Ui.Hex( "#5c5a40" );
	static int ItemGlyph( int item ) => item == Race.Turbo ? UiKit.Boost : item == Race.Oil ? UiKit.Scorch : UiKit.Rocket;
	static Color ItemTone( int item ) => item == Race.Turbo ? Ui.Hex( "#ffc208" ) : item == Race.Oil ? Ui.Hex( "#b45cff" ) : Ui.Hex( "#ff4d2e" );
	static int KindGlyph( int kind ) => kind == War.Tank ? UiKit.Tank : kind == War.Plane ? UiKit.Plane : UiKit.Soldier;
	static int ArmGlyph( int weapon ) => weapon == War.Bomb ? UiKit.Airbomb : weapon == War.Shell ? UiKit.Shell : weapon == War.Missile ? UiKit.Missile : UiKit.Rocket;
	/// <summary>The kind that fires a weapon.</summary>
	static int Fires( int weapon ) => weapon == War.Bomb ? War.Plane : weapon == War.Shell ? War.Tank : War.Soldier;
	static Color Chrome() => Ui.Hex( "#d9deea" );
	static Color Steel() => Ui.Hex( "#b9c0d2" );
	/// <summary>The party's colours in turn, for the bulbs of a frenzy.</summary>
	static Color Gaudy( int n ) { int k = n % 5; return k == 0 ? Ui.Hex( "#ffc208" ) : k == 1 ? Ui.Hex( "#e840c2" ) : k == 2 ? Ui.Hex( "#33e6db" ) : k == 3 ? Ui.Hex( "#b4f03a" ) : Ui.Hex( "#b45cff" ); }
	static Vector4 Sideways( Vector4 uv ) => new Vector4( uv.z, uv.y, uv.x, uv.w );
	/// <summary>How many steps the chasing bulbs have gone: none when motion is off.</summary>
	static int Chase( float clock, float rate ) => Motion.Still() ? 0 : (int)(clock * rate);
	static Color Paint( Vector4 tint ) => new Color( tint.x, tint.y, tint.z, 1f );
	/// <summary>A seat's colour on the HUD's battery: half as bright.</summary>
	static Color Dusk( Vector4 tint ) => new Color( tint.x * 0.5f, tint.y * 0.5f, tint.z * 0.5f, 1f );
	static Color Red() => Ui.Hex( "#ff2a1f" );
	static Color Ember() => Ui.Hex( "#b0661c" );
	static Color Pitch() => Ui.Hex( "#06050c" );
	static Color Charred( Vector4 tint ) => new Color( tint.x * 0.55f + 0.03f, tint.y * 0.55f + 0.03f, tint.z * 0.55f + 0.04f, 1f );
	/// <summary>The colour of the n-th cell of a blast's reach: yellow by the bomb, red at its tip.</summary>
	static Color Heat( int n ) => new Color( 1f, mix( 0.76f, 0.26f, n / 7f ), mix( 0.03f, 0.21f, n / 7f ), 1f );
	static float Flicker( float clock ) => Motion.Still() || Random.Float( Random.Hash( (uint)(clock * 17f), 7u ) ) > 0.24f ? 1f : 0.22f;
	static int Glyph( int held ) => held == Flood.Boost ? UiKit.Boost : held == Flood.Mine ? UiKit.Mine : held == Flood.Wave ? UiKit.Wave : held == Flood.Anchor ? UiKit.Anchor : UiKit.Magnet;
	static Vector4 Upward( Vector4 uv ) => new Vector4( uv.x, uv.w, uv.z, uv.y );
	static float Ease( float t ) => Motion.Still() ? (t > 0f ? 1f : 0f) : Motion.Out( t );
	static float RungTop( int rank ) => rank == 0 ? LadderTop : LadderTop + CardTall + 16f + (rank - 1) * RungPitch;
	/// <summary>Seconds after the crown at which a rank's score begins to count in the ladder.</summary>
	static float CountsAt( int rank ) => HeadlineHold + 0.15f + 0.16f * (rank - 1);
	static int Counted( float since, float seconds, int total )
	{
		float u = clamp( since / seconds, 0f, 1f );
		return Motion.Still() ? total : (int)floor( total * (1f - (1f - u) * (1f - u)) + 0.5f );
	}

	Vector2 Place( int k )
	{
		float rise = clamp( Rise.x, 0f, 1.2f );
		return new Vector2( Wide * 0.5f + Slot[k].x * Apart * (1f + 0.3f * rise) - 48f, RowTop - 130f * rise + Sunk );
	}

	Element Lift()
	{
		var party = Scene.First<Party>();
		bool street = party.Phase == Party.Results, up = street && Show >= Crown + Party.FinaleSkip;
		bool moving = party.Phase == Party.Break || party.Phase == Party.Fall || (street && Number > 0);
		float flash = moving ? 0.55f + 0.45f * sin( Now * 14f ) : 1f, tick = (Now - NumberAt) / 0.12f;
		int storey = street ? Party.Street : min( party.Floor, Party.Street );
		var arrow = UiKit.At( UiKit.Arrow );
		bool alarm = Alarmed && !moving, low = !Lit;
		return
			<div class={low ? "hd-lift hd-lift-low" : Pinning ? "hd-lift hd-lift-pin" : Warring ? "hd-lift hd-lift-war" : "hd-lift"} style={{ Left = 40f, Top = 36f }}>
				<img class="hd-lift-arrow" src={Kit} uv={up ? Upward( arrow ) : arrow} style={{ Tint = alarm ? Ui.Hex( "#ff4236" ) : low ? Ui.Hex( "#4a2c0e" ) : moving || up ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#3a3070" ), Opacity = alarm ? 0.55f + 0.45f * sin( Now * 12.6f ) : flash, TranslateY = moving ? Motion.Bob( Now * 2f, 4f ) : up ? Motion.Bob( Now * 0.7f, 3f ) : 0f }} />
				<div class={low ? "hd-lift-window hd-pitch" : "hd-lift-window"} style={{ Opacity = alarm ? Flicker( Now ) : 1f }}>
					{!street && <span class={low ? "hd-lift-number hd-amber" : "hd-lift-number"} style={{ TranslateY = Motion.Slide( tick, -22f ), Opacity = Motion.Fade( tick * 2f + 0.3f ) }}>{Number}</span>}
					{street && Number > 0 && <span class="hd-lift-number" style={{ TranslateY = Motion.Slide( tick, 22f ), Opacity = Motion.Fade( tick * 2f + 0.3f ) }}>{Number}</span>}
					{street && Number == 0 && <span class="hd-lift-number" style={{ TranslateY = Motion.Slide( tick, -22f ), Opacity = Motion.Fade( tick * 2f + 0.3f ) }}>G</span>}
				</div>
				<span class={low ? "hd-lift-name hd-amber" : "hd-lift-name"}>{Storeys[storey]}</span>
			</div>;
	}

	Element Timer()
	{
		var party = Scene.First<Party>();
		float left = clamp( party.Left / max( party.RoundSeconds, 1f ), 0f, 1f ), since = Now - SecondAt;
		bool last = party.Left <= 5f && party.Left > 0f, beat = fract( Now * 3f ) < 0.5f;
		float crawl = Motion.Still() ? 0f : fract( Now * 2.5f ) * 14f;
		bool low = !Lit;
		return
			<>
				<div class={low ? "hd-timer hd-timer-low" : Pinning ? "hd-timer hd-timer-pin" : Warring ? "hd-timer hd-timer-war" : "hd-timer"} style={{ Left = Wide * 0.5f - 330f, BorderColor = Alarmed && beat ? Ui.Hex( "#ff4236" ) : low ? Ember() : Warring ? Brass() : Ui.Hex( "#fff4dc" ), Scale = Alarmed ? Motion.Pop( Now - AlarmAt, 0.1f ) : 1f }}>
					<div class="hd-timer-fill" style={{ Width = 644f * left, BackgroundColor = Alarmed ? (beat ? Ui.Hex( "#ff4236" ) : Ui.Hex( "#ffc208" )) : last && beat ? Ui.Hex( "#ff4236" ) : Accent( party.Floor ) }}>
						{Alarmed && <>{for ( int i = 0; i < 7; i++ ) <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Stripes )} style={{ Left = i * 112f - 28f + crawl, Top = 0f, Width = 112f, Height = 14f, Tint = Ui.Hex( "#15102b" ) }} />}</>}
					</div>
				</div>
				{last && <div class="hd-last" style={{ Left = Wide * 0.5f - 60f, Top = Motoring || Boarding || Tolling || Whirling || Rallying( party ) ? 172f : 112f, Scale = 1.7f * Motion.Pop( since, 0.3f ), Opacity = Motion.Fade( since * 12f ) }}><span class="hd-last-text">{Second}</span></div>}
			</>;
	}

	/// <summary>Whether a bulb of the round's frame is lit: one in four chasing round it, all of them blinking in the last seconds, every other one in a frenzy.</summary>
	static bool Lights( int around, int step, bool frenzy, bool last, bool beat ) => frenzy ? ((around + step) & 1) == 0 : last ? beat : (around + 4 - step % 4) % 4 == 0;
	static Color Bulb( int around, int step, bool lit, bool frenzy, bool last ) => !lit ? (last && !frenzy ? Ui.Hex( "#4a1512" ) : Ui.Hex( "#3a3070" )) : frenzy ? Gaudy( around + step ) : last ? Ui.Hex( "#ff4236" ) : Ui.Hex( "#ffc208" );

	/// <summary>A steel ball in a square of the given side at its parent's corner (the ball fills four fifths of it).</summary>
	Element Ball( float left, float top, float box, float grown = 1f, float shown = 1f )
	{
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim1 )} style={{ Left = left, Top = top, Width = box, Height = box, Tint = Ui.Hex( "#0b0a14" ), Scale = grown, Opacity = shown }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Mark1 )} style={{ Left = left, Top = top, Width = box, Height = box, Tint = Steel(), Scale = grown, Opacity = shown }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Shine )} style={{ Left = left, Top = top, Width = box, Height = box * 0.4375f, Tint = Ui.Hex( "#ffffff" ), Scale = grown, Opacity = shown }} />
			</>;
	}

	/// <summary>The arcade's dressing: the chrome frame about the round's bar with its bulbs chasing round, and the bulbs running down the lift's panel.</summary>
	Element Marquee()
	{
		var party = Scene.First<Party>();
		bool play = party.Phase == Party.Play, last = play && party.Left <= 5f && party.Left > 0f, beat = fract( Now * 3f ) < 0.5f;
		int step = Chase( Now, Frenzied ? 14f : 9f );
		float left = Wide * 0.5f - 330f;
		return
			<>
				{play && <div class="hd-marquee" style={{ Left = Wide * 0.5f - 354f }} />}
				{play && <div class="hd-marquee-in" style={{ Left = Wide * 0.5f - 346f }} />}
				{play && <>{for ( int i = 0; i < Bulbs; i++ ) <div class="hd-bulb" style={{ Left = left + i * 26f, Top = 32f, BackgroundColor = Bulb( i, step, Lights( i, step, Frenzied, last, beat ), Frenzied, last ) }} />}</>}
				{play && <>{for ( int i = 0; i < Bulbs; i++ ) <div class="hd-bulb" style={{ Left = left + i * 26f, Top = 77f, BackgroundColor = Bulb( Bulbs * 2 - 1 - i, step, Lights( Bulbs * 2 - 1 - i, step, Frenzied, last, beat ), Frenzied, last ) }} />}</>}
				{for ( int i = 0; i < 14; i++ ) <div class="hd-bulb-small" style={{ Left = i < 7 ? 48f : 174f, Top = 58f + (i % 7) * 23f, BackgroundColor = Bulb( i % 7, step, Frenzied ? ((i + step) & 1) == 0 : (i % 7 + 3 - step % 3) % 3 == 0, Frenzied, false ) }} />}
			</>;
	}

	/// <summary>The steel balls in play, in a trough beside the round's bar: a new one drops in.</summary>
	Element Trough()
	{
		float left = Wide * 0.5f + 372f, since = Now - RolledAt;
		return
			<>
				<div class="hd-trough" style={{ Left = left }}>
					{for ( int i = 0; i < Sockets; i++ ) <div class="hd-socket" style={{ Left = 7f + i * 29f }} />}
				</div>
				{for ( int i = 0; i < min( Rolling, Sockets ); i++ ) <Ball left={left + 6f + i * 29f} top={46f + (i >= RollingFrom ? Motion.Slide( since / 0.2f, -46f ) : 0f)} box={30f} grown={i >= RollingFrom ? Motion.Pop( since - 0.18f, 0.35f ) : 1f} shown={i >= RollingFrom ? Motion.Fade( since * 12f ) : 1f} />}
			</>;
	}

	/// <summary>The apron the buttons sit on in the arcade.</summary>
	Element Apron()
	{
		var party = Scene.First<Party>();
		float span = (party.Players - 1) * Apart + 96f, more = party.Bot[0] == 0 ? 150f : 0f;
		float wide = span + 76f + more;
		return
			<div class="hd-apron" style={{ Left = Wide * 0.5f - span * 0.5f - 38f - more, Top = RowTop - 26f + Sunk, Width = wide }}>
				<div class="hd-stripe" style={{ Width = wide - 56f, BackgroundColor = Accent( Party.Arcade ) }} />
			</div>;
	}

	/// <summary>A seat's flipper over its button, in its colour: up while it is fired, grey while it cools, a spark and a ball at its tip when it strikes one.</summary>
	Element Flipper( int k )
	{
		var party = Scene.First<Party>();
		var uv = UiKit.At( UiKit.Flipper );
		float fired = Now - FlipAt[k], struck = Now - StruckAt[k];
		bool up = FlipUp[k] > 0.5f, cooling = fired < Arcade.FlipCooldown, right = (k & 1) != 0;
		if ( up ) uv = Upward( uv );
		if ( right ) uv = Sideways( uv );
		float tip = right ? 28f : 68f, lift = up ? -4f : 0f;
		return
			<>
				<img class="hd-img" src={Kit} uv={uv} style={{ Left = 19f, Top = -47f + lift, Width = 64f, Height = 56f, Tint = Ui.Hex( "#0b0a14" ) }} />
				<img class="hd-img" src={Kit} uv={uv} style={{ Left = 16f, Top = -50f + lift, Width = 64f, Height = 56f, Tint = cooling && !up ? Ui.Hex( "#6f6a8c" ) : Paint( party.Tint[k] ), Scale = Motion.Pop( fired, 0.22f ) }} />
				{struck < 0.4f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Spike )} style={{ Left = tip - 20f, Top = -60f, Width = 40f, Height = 40f, Tint = Ui.Hex( "#fff4dc" ), Scale = 0.5f + 0.7f * Ease( struck / 0.18f ), Opacity = 1f - Motion.Fade( (struck - 0.2f) / 0.2f ) }} />}
				{struck < 0.4f && <Ball left={tip - 10f + (right ? -30f : 30f) * Ease( struck / 0.3f )} top={-50f - 22f * Ease( struck / 0.3f )} box={20f} shown={1f - Motion.Fade( (struck - 0.25f) / 0.15f )} />}
			</>;
	}

	/// <summary>The human's own flipper, large beside its button, in a ring of bulbs that fills as it cools; it pulses as the storey begins.</summary>
	Element Paddle()
	{
		var party = Scene.First<Party>();
		var at = Place( 0 );
		var uv = UiKit.At( UiKit.Flipper );
		float fired = Now - FlipAt[0], ready = clamp( fired / Arcade.FlipCooldown, 0f, 1f ), struck = Now - StruckAt[0];
		bool up = FlipUp[0] > 0.5f, owned = Owns[0] != 0, intro = party.Phase == Party.Intro;
		float throb = intro ? 1f + abs( Motion.Bob( party.Since * 0.9f, 0.2f ) ) : 1f, left = at.x - 154f, top = at.y - 8f;
		if ( up ) uv = Upward( uv );
		return
			<>
				{intro && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = left - 30f, Top = top - 30f, Width = 184f, Height = 184f, Tint = Paint( party.Tint[0] ), Scale = throb, Opacity = Motion.Fade( party.Since * 6f ) }} />}
				<div class={owned ? "hd-pad" : "hd-pad hd-pad-off"} style={{ Left = left, Top = top, Scale = throb * Motion.Pop( fired, 0.14f ) }}>
					{for ( int i = 0; i < Ringed; i++ ) <div class="hd-bulb" style={{ Left = 57f + 46f * sin( i * 0.5236f ), Top = 57f - 46f * cos( i * 0.5236f ), BackgroundColor = !owned || i + 0.5f > ready * Ringed ? Ui.Hex( "#3a3070" ) : ready >= 1f ? Paint( party.Tint[0] ) : Ui.Hex( "#fff4dc" ) }} />}
					<img class="hd-img" src={Kit} uv={uv} style={{ Left = 30f, Top = 35f, Width = 70f, Height = 61f, Tint = Ui.Hex( "#0b0a14" ) }} />
					<img class="hd-img" src={Kit} uv={uv} style={{ Left = 27f, Top = 31f + (up ? -5f : 0f), Width = 70f, Height = 61f, Tint = !owned || (ready < 1f && !up) ? Ui.Hex( "#6f6a8c" ) : Paint( party.Tint[0] ) }} />
					{owned && struck < 0.4f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Spike )} style={{ Left = 60f, Top = 12f, Width = 52f, Height = 52f, Tint = Ui.Hex( "#fff4dc" ), Scale = 0.5f + 0.7f * Ease( struck / 0.18f ), Opacity = 1f - Motion.Fade( (struck - 0.2f) / 0.2f ) }} />}
				</div>
			</>;
	}

	/// <summary>A frenzy begins: lights in every colour run along the top and the bottom of the screen.</summary>
	Element Blaze()
	{
		float since = Now - FrenzyAt, shown = 1f - Motion.In( (since - 0.9f) / 0.4f );
		int step = Chase( Now, 18f );
		return
			<>
				{for ( int i = 0; i * 48f < Wide; i++ ) <div class="hd-bulb-big" style={{ Left = i * 48f + 15f, Top = 10f, BackgroundColor = Gaudy( i + step ), Opacity = shown * ((i + step) % 3 == 0 ? 0.25f : 1f) }} />}
				{for ( int i = 0; i * 48f < Wide; i++ ) <div class="hd-bulb-big" style={{ Left = Wide - i * 48f - 33f, Top = 1052f, BackgroundColor = Gaudy( i + step + 2 ), Opacity = shown * ((i + step) % 3 == 0 ? 0.25f : 1f) }} />}
			</>;
	}

	Element Slam()
	{
		var party = Scene.First<Party>();
		float t = party.Since - 0.1f, come = t / 0.14f, go = Motion.In( (t - 1.05f) / 0.2f ), shown = Motion.Fade( come * 2f ) * (1f - go);
		float away = Motion.Still() ? 0f : 260f * go, grow = Motion.Slam( come );
		int storey = clamp( party.Floor, 0, Party.Street );
		float tape = clamp( SlamWide[storey] * 2.3f + 140f, 880f, Wide - 200f ), set = min( 2.3f, (tape - 140f) / SlamWide[storey] );
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = (Wide - tape) * 0.5f + 14f + away, Top = 394f, Width = tape, Height = 200f, Tint = Ui.Hex( "#e840c2" ), Opacity = shown, Scale = grow }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = (Wide - tape) * 0.5f + away, Top = 380f, Width = tape, Height = 200f, Tint = Accent( storey ), Opacity = shown, Scale = grow }} />
				<div class="hd-slam" style={{ Left = Wide * 0.5f - 440f + away, Opacity = shown, Scale = set * grow }}><span class="hd-slam-text">{Slams[storey]}</span></div>
				{storey == Party.War && party.Phase == Party.Intro && <>{for ( int i = 0; i < War.Kinds; i++ ) <Triad i={i} />}</>}
			</>;
	}

	/// <summary>One of the three kinds over the war room's name, turning into its place in their order, a tail of dots running on to the next.</summary>
	Element Triad( int i )
	{
		var party = Scene.First<Party>();
		float t = party.Since - 0.16f - 0.07f * i, come = t / 0.34f, go = Motion.In( (party.Since - 1.15f) / 0.2f ), shown = Motion.Fade( come * 3f ) * (1f - go);
		float turn = -1.5708f + i * 2.0944f + (Motion.Still() ? 0f : 2.4f * (1f - Motion.Out( come ))), far = 96f;
		float x = Wide * 0.5f + far * cos( turn ), y = 258f + far * sin( turn ) - (Motion.Still() ? 0f : 200f * go);
		return
			<>
				{for ( int n = 0; n < 3; n++ ) <div class="hd-dot" style={{ Left = Wide * 0.5f + far * cos( turn + 0.72f + 0.33f * n ) - 6f, Top = y - far * sin( turn ) + far * sin( turn + 0.72f + 0.33f * n ) - 6f, BackgroundColor = Khaki(), Scale = 0.8f + 0.35f * n, Opacity = shown }} />}
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim1 )} style={{ Left = x - 51f, Top = y - 51f, Width = 110f, Height = 110f, Tint = Ui.Hex( "#e840c2" ), Opacity = shown, Scale = Motion.Pop( t - 0.2f, 0.3f ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim1 )} style={{ Left = x - 55f, Top = y - 55f, Width = 110f, Height = 110f, Tint = Ui.Hex( "#15102b" ), Opacity = shown, Scale = Motion.Pop( t - 0.2f, 0.3f ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( KindGlyph( i ) )} style={{ Left = x - 30f, Top = y - 30f, Width = 60f, Height = 60f, Tint = Khaki(), Opacity = shown, Scale = Motion.Pop( t - 0.2f, 0.4f ) }} />
			</>;
	}

	/// <summary>What a seat is, on a plate over its button: its kind, the wait before it may change again as a bar, its weapon's reload as a lamp. Put out, the kind it died as, scorched.</summary>
	Element Emblem( int k, bool wrecked )
	{
		var party = Scene.First<Party>();
		float flip = Now - KindAt[k];
		int kind = wrecked ? DiedAs[k] : KindOf[k];
		return
			<div class={wrecked ? "hd-rank hd-rank-out" : "hd-rank"} style={{ Top = -64f, Scale = Motion.Pop( flip, 0.4f ) }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( KindGlyph( kind ) )} style={{ Left = 16f, Top = wrecked ? 4f : -1f + Motion.Slide( flip / 0.14f, -20f ), Width = 38f, Height = 38f, Tint = wrecked ? Ui.Hex( "#8a8660" ) : Ui.Hex( "#fff4dc" ), Opacity = Motion.Fade( flip * 14f + 0.2f ) }} />
				{wrecked && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Scorch )} style={{ Left = 40f, Top = 20f, Width = 26f, Height = 26f, Tint = Ui.Hex( "#0b0a14" ) }} />}
				{!wrecked && <div class="hd-rank-bar"><div class="hd-rank-fill" style={{ Width = 58f * Cooled[k], BackgroundColor = Cooled[k] >= 1f ? Paint( party.Tint[k] ) : Drab() }} /></div>}
				{!wrecked && <div class="hd-rank-pip" style={{ BackgroundColor = Loaded[k] >= 1f ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#15102b" ) }} />}
			</div>;
	}

	/// <summary>The human's weapon under its kinds: the tank's range filling, the soldier's lock closing on a plane, the plane's bomb loading.</summary>
	Element Arsenal()
	{
		int kind = KindOf[0];
		bool loaded = Loaded[0] >= 1f, held = Locking && Wind >= 1f;
		float shut = clamp( Wind, 0f, 1f ), fill = kind == War.Tank ? shut : Loaded[0];
		var bracket = UiKit.At( UiKit.Bracket );
		return
			<>
				{kind != War.Soldier && <img class="hd-img" src={Kit} uv={UiKit.At( kind == War.Tank ? UiKit.Shell : UiKit.Airbomb )} style={{ Left = 12f, Top = 88f, Width = 26f, Height = 26f, Tint = loaded ? Ui.Hex( "#fff4dc" ) : Drab() }} />}
				{kind != War.Soldier && <div class="hd-gauge"><div class="hd-gauge-fill" style={{ Width = 180f * fill, BackgroundColor = kind == War.Tank ? Heat( (int)(shut * 7f) ) : loaded ? Ui.Hex( "#ffc208" ) : Drab() }} /></div>}
				{kind == War.Soldier && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Missile )} style={{ Left = 12f, Top = 88f, Width = 26f, Height = 26f, Tint = loaded ? Ui.Hex( "#fff4dc" ) : Drab() }} />}
				{kind == War.Soldier && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Plane )} style={{ Left = 123f, Top = 90f, Width = 22f, Height = 22f, Tint = held ? Red() : Locking ? Ui.Hex( "#fff4dc" ) : Drab(), Scale = held ? 1f + abs( Motion.Bob( Now * 2f, 0.2f ) ) : 1f }} />}
				{kind == War.Soldier && <img class="hd-img" src={Kit} uv={bracket} style={{ Left = 123f - 12f - 64f * (1f - shut), Top = 88f, Width = 13f, Height = 26f, Tint = held ? Red() : Locking ? Ui.Hex( "#ffc208" ) : Drab() }} />}
				{kind == War.Soldier && <img class="hd-img" src={Kit} uv={Sideways( bracket )} style={{ Left = 123f + 21f + 64f * (1f - shut), Top = 88f, Width = 13f, Height = 26f, Tint = held ? Red() : Locking ? Ui.Hex( "#ffc208" ) : Drab() }} />}
			</>;
	}

	/// <summary>The human's own state beside its button: what it is, an arrow, what its action will make it, in a ring that fills as the change comes ready; red while something that can kill it is about to land, the next kind blazing when changing now would save it.</summary>
	Element Corps()
	{
		var party = Scene.First<Party>();
		var at = Place( 0 );
		int kind = KindOf[0], next = War.Next( kind );
		float ready = Cooled[0], since = Now - ReadyAt, flip = Now - KindAt[0];
		bool alarm = Peril && (Motion.Still() || fract( Now * 5f ) < 0.5f), full = ready >= 1f;
		float pulse = Spared ? 1.15f + abs( Motion.Bob( Now * 2.2f, 0.2f ) ) : 1f;
		return
			<div class={alarm ? "hd-corps hd-corps-peril" : "hd-corps"} style={{ Left = at.x - 268f, Top = at.y - 8f, Scale = Motion.Pop( flip, 0.1f ) }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( KindGlyph( kind ) )} style={{ Left = 15f, Top = 11f, Width = 72f, Height = 72f, Tint = Ui.Hex( "#0b0a14" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( KindGlyph( kind ) )} style={{ Left = 11f, Top = 7f + Motion.Slide( flip / 0.14f, -26f ), Width = 72f, Height = 72f, Tint = Paint( party.Tint[0] ), Scale = Motion.Pop( flip, 0.3f ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Pointer )} style={{ Left = 88f, Top = 30f, Width = 30f, Height = 30f, Tint = Peril && !Spared ? Drab() : Khaki() }} />
				{Spared && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = 112f, Top = -9f, Width = 108f, Height = 108f, Tint = Ui.Hex( "#ffc208" ), Scale = pulse }} />}
				{for ( int i = 0; i < Ringed; i++ ) <div class="hd-bulb" style={{ Left = 161f + 40f * sin( i * 0.5236f ), Top = 40f - 40f * cos( i * 0.5236f ), BackgroundColor = i + 0.5f > ready * Ringed ? Ui.Hex( "#15102b" ) : full ? (Spared ? Ui.Hex( "#ffffff" ) : Khaki()) : Ui.Hex( "#fff4dc" ) }} />}
				<img class="hd-img" src={Kit} uv={UiKit.At( KindGlyph( next ) )} style={{ Left = 142f, Top = 21f, Width = 48f, Height = 48f, Tint = Spared ? Ui.Hex( "#15102b" ) : Peril || !full ? Drab() : Ui.Hex( "#fff4dc" ), Scale = pulse * Motion.Pop( since, full ? 0.4f : 0f ) }} />
				<Arsenal />
			</div>;
	}

	/// <summary>The barrage has begun: red hatching creeps in from both ends of the round's bar.</summary>
	Element Raidbar()
	{
		float wide = 326f * clamp( Raid, 0f, 1f ) + 11f, crawl = Motion.Still() ? 0f : fract( Now * 1.6f ) * 44f;
		return
			<>
				<div class="hd-raid" style={{ Left = Wide * 0.5f - 326f, Width = wide }}>
					{for ( int i = 0; i < 4; i++ ) <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Stripes )} style={{ Left = i * 176f - 176f + crawl, Top = 0f, Width = 176f, Height = 22f, Tint = Ui.Hex( "#ff4236" ) }} />}
				</div>
				<div class="hd-raid" style={{ Left = Wide * 0.5f + 326f - wide, Width = wide }}>
					{for ( int i = 0; i < 4; i++ ) <img class="hd-img" src={Kit} uv={Sideways( UiKit.At( UiKit.Stripes ) )} style={{ Left = wide - i * 176f - crawl, Top = 0f, Width = 176f, Height = 22f, Tint = Ui.Hex( "#ff4236" ) }} />}
				</div>
			</>;
	}

	/// <summary>Stencil bridges: breaks in the rims of the lift's panel and of the round's bar.</summary>
	Element Stencils()
	{
		var party = Scene.First<Party>();
		float bar = Wide * 0.5f - 330f;
		return
			<>
				{for ( int i = 0; i < 2; i++ ) <div class="hd-stencil" style={{ Left = 76f + i * 66f, Top = 35f, Width = 12f, Height = 6f }} />}
				{for ( int i = 0; i < 2; i++ ) <div class="hd-stencil" style={{ Left = 76f + i * 66f, Top = 227f, Width = 12f, Height = 6f }} />}
				{for ( int i = 0; i < 2; i++ ) <div class="hd-stencil" style={{ Left = 39f + i * 146f, Top = 96f + i * 60f, Width = 6f, Height = 12f }} />}
				{party.Phase == Party.Play && <>{for ( int i = 0; i < 3; i++ ) <div class="hd-stencil" style={{ Left = bar + 158f + i * 166f, Top = 43f, Width = 12f, Height = 6f }} />}</>}
				{party.Phase == Party.Play && <>{for ( int i = 0; i < 3; i++ ) <div class="hd-stencil" style={{ Left = bar + 158f + i * 166f, Top = 69f, Width = 12f, Height = 6f }} />}</>}
			</>;
	}

	/// <summary>A kind on a dark tab, at its parent's corner: who was what, on the tapes.</summary>
	Element Tab( int kind, float left, float top )
	{
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim1 )} style={{ Left = left, Top = top, Width = 36f, Height = 36f, Tint = Ui.Hex( "#15102b" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( KindGlyph( kind ) )} style={{ Left = left + 6f, Top = top + 6f, Width = 24f, Height = 24f, Tint = Ui.Hex( "#fff4dc" ) }} />
			</>;
	}

	/// <summary>The war room's tape at the right edge: who took whom with what, each with the kind it was (the barrage alone); or a seat a change has just saved, what it was, what it became, and a shield.</summary>
	Element Dispatch( int i )
	{
		int who = FeedWho[i], by = FeedBy[i], arm = FeedArm[i];
		bool pair = by >= 0, dodged = arm == Dodge;
		float since = Now - FeedAt[i], come = since / 0.22f, gone = Motion.In( (since - FeedHold) / 0.25f ), wide = dodged || pair ? 232f : 166f;
		return
			<div class="hd-feed" style={{ Left = Wide - 44f - wide + Motion.Slide( come, 300f ) + (Motion.Still() ? 0f : 300f * gone), Top = FeedTop + FeedPitch * i, Width = wide, Opacity = Motion.Fade( come * 3f ) * (1f - gone) }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 7f, Top = 7f, Width = wide, Height = 64f, Tint = dodged ? Ui.Hex( "#33e6db" ) : Olive() }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 0f, Top = 0f, Width = wide, Height = 64f, Tint = Ui.Hex( "#fff4dc" ) }} />
				{dodged && <div class="hd-feed-chip" style={{ Left = 14f }}><Chip k={who} size={52f} dark={true} /></div>}
				{dodged && <img class="hd-img" src={Kit} uv={UiKit.At( KindGlyph( FeedWith[i] ) )} style={{ Left = 74f, Top = 16f, Width = 32f, Height = 32f, Tint = Ui.Hex( "#8a8660" ) }} />}
				{dodged && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Pointer )} style={{ Left = 107f, Top = 23f, Width = 18f, Height = 18f, Tint = Ui.Hex( "#15102b" ) }} />}
				{dodged && <img class="hd-img" src={Kit} uv={UiKit.At( KindGlyph( FeedAs[i] ) )} style={{ Left = 126f, Top = 14f, Width = 36f, Height = 36f, Tint = Ui.Hex( "#15102b" ), Scale = Motion.Pop( since - 0.12f, 0.35f ) }} />}
				{dodged && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Shield )} style={{ Left = 172f, Top = 9f, Width = 46f, Height = 46f, Tint = Ui.Hex( "#12a39a" ), Scale = Motion.Pop( since - 0.18f, 0.4f ) }} />}
				{!dodged && pair && <div class="hd-feed-chip" style={{ Left = 12f }}><Chip k={by} size={52f} dark={true} /><Tab kind={Fires( arm )} left={28f} top={24f} /></div>}
				{!dodged && <img class="hd-img" src={Kit} uv={UiKit.At( by == Barrage ? UiKit.Barrage : ArmGlyph( arm ) )} style={{ Left = pair ? 86f : 18f, Top = 9f, Width = 46f, Height = 46f, Tint = by == Barrage ? Red() : Ui.Hex( "#15102b" ), Scale = Motion.Pop( since - 0.12f, 0.35f ) }} />}
				{!dodged && <div class="hd-feed-chip" style={{ Left = pair ? 144f : 76f, Scale = Motion.Pop( since - 0.18f, 0.25f ) }}><Chip k={who} size={52f} dark={true} burnt={true} /><Tab kind={FeedAs[i]} left={28f} top={24f} /></div>}
			</div>;
	}

	Element Carry()
	{
		var at = Place( 0 );
		float since = Now - CarriedAt;
		return
			<div class={Carried != 0 ? "hd-carry hd-carry-full" : "hd-carry"} style={{ Left = at.x + 4f, Top = at.y - 136f, Scale = Motion.Pop( since, 0.35f ) }}>
				{Carried != 0 && <img class="hd-carry-icon" src={Kit} uv={UiKit.At( Glyph( Carried ) )} style={{ Tint = Ui.Hex( "#ffc208" ) }} />}
			</div>;
	}

	Element Beacon()
	{
		var roof = Scene.First<Roof>();
		var party = Scene.First<Party>();
		float left = roof.IsValid() ? roof.Remaining( party.Clock ) : 0f;
		bool counting = left > 0f;
		int number = (int)ceil( left );
		float beat = left > 0f ? number - left : 0f;
		return
			<>
				{!counting && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Drop )} style={{ Left = Hatch.x - 53f, Top = Hatch.y - 183f + Motion.Bob( Now, 12f ), Width = 120f, Height = 120f, Tint = Ui.Hex( "#e840c2" ) }} />}
				{!counting && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Drop )} style={{ Left = Hatch.x - 60f, Top = Hatch.y - 190f + Motion.Bob( Now, 12f ), Width = 120f, Height = 120f, Tint = Ui.Hex( "#ffc208" ) }} />}
				{counting && <div class="hd-count" style={{ Left = Hatch.x - 60f, Top = Hatch.y - 220f, Scale = 2.4f * Motion.Pop( beat, 0.4f ), Opacity = Motion.Fade( beat * 12f ) }}><span class="hd-count-text">{number}</span></div>}
			</>;
	}

	/// <summary>How tall a seat's kit stands over its button: two rows, and a third once it has speed or the boot.</summary>
	float KitTall( int k ) => KitOf[k].z > 0.5f || KitOf[k].w > 0.5f ? 68f : 50f;

	/// <summary>A seat's kit over its button: its bombs (dark while they lie), its blast's reach, its speed and its boot.</summary>
	Element Pips( int k )
	{
		var kit = KitOf[k];
		int bombs = clamp( (int)kit.x, 1, Office.MostBombs ), ready = bombs - (int)Lying[k], reach = clamp( (int)kit.y, 1, Office.MostRange ), speed = clamp( (int)kit.z, 0, Office.MostSpeed );
		bool kicks = kit.w > 0.5f;
		return
			<div class="hd-kit" style={{ Top = -16f - KitTall( k ), Height = KitTall( k ), Scale = Motion.Pop( Now - KitAt[k], 0.28f ) }}>
				<div class="hd-kit-row">
					{for ( int i = 0; i < bombs; i++ ) <img class="hd-kit-bomb" src={Kit} uv={UiKit.At( UiKit.Bomb )} style={{ Tint = i < ready ? Ui.Hex( "#fff4dc" ) : Ui.Hex( "#4a4080" ) }} />}
				</div>
				<div class="hd-kit-row">
					<img class="hd-kit-flame" src={Kit} uv={UiKit.At( UiKit.Flame )} style={{ Tint = Ui.Hex( "#ffc208" ) }} />
					{for ( int i = 0; i < reach; i++ ) <div class="hd-kit-cell" style={{ BackgroundColor = Heat( i ) }} />}
				</div>
				{(speed > 0 || kicks) && <div class="hd-kit-row">
					{for ( int i = 0; i < speed; i++ ) <img class="hd-kit-step" src={Kit} uv={UiKit.At( UiKit.Chevron )} style={{ Tint = Ui.Hex( "#33e6db" ) }} />}
					{kicks && <img class="hd-kit-boot" src={Kit} uv={UiKit.At( UiKit.Boot )} style={{ Tint = Ui.Hex( "#e840c2" ) }} />}
				</div>}
			</div>;
	}

	/// <summary>Seat 0's own bombs and reach, large, beside its button: the power-up slot's box.</summary>
	Element Mine()
	{
		var at = Place( 0 );
		var kit = KitOf[0];
		int bombs = clamp( (int)kit.x, 1, Office.MostBombs ), ready = bombs - (int)Lying[0], reach = clamp( (int)kit.y, 1, Office.MostRange );
		float wide = max( bombs * 39f, 38f + reach * 21f ) + 30f;
		return
			<div class="hd-mine" style={{ Left = at.x - 24f - wide, Top = at.y + 2f, Width = wide, Scale = Motion.Pop( Now - KitAt[0], 0.2f ) }}>
				<div class="hd-mine-row">
					{for ( int i = 0; i < bombs; i++ ) <img class="hd-mine-bomb" src={Kit} uv={UiKit.At( UiKit.Bomb )} style={{ Tint = i < ready ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#3a3070" ) }} />}
				</div>
				<div class="hd-mine-row">
					<img class="hd-mine-flame" src={Kit} uv={UiKit.At( UiKit.Flame )} style={{ Tint = Ui.Hex( "#ffc208" ) }} />
					{for ( int i = 0; i < reach; i++ ) <div class="hd-mine-cell" style={{ BackgroundColor = Heat( i ) }} />}
				</div>
			</div>;
	}

	/// <summary>A seat's burger over its button, on a plate: the five layers in their colours, bottom bun lowest; one that is on is solid, the one it needs next blinks, the rest are hollows. One layer from whole the plate's rim turns red and it beats; whoever pries at it shows at its corner and it shakes.</summary>
	Element Burger( int k )
	{
		var party = Scene.First<Party>();
		int layers = clamp( Stack[k], 0, Diner.Layers ), thief = Robber[k] - 1;
		bool last = layers == Diner.Layers - 1, whole = layers >= Diner.Layers;
		float since = Now - StackAt[k], beat = Motion.Still() ? 0f : 0.5f + 0.5f * sin( Now * 9f );
		return
			<div class={whole ? "hd-dn hd-dn-whole" : last ? "hd-dn hd-dn-last" : "hd-dn"} style={{ Left = 8f + (thief >= 0 && !Motion.Still() ? 3f * sin( Now * 46f ) : 0f), Scale = Motion.Pop( since, 0.4f ) * (last ? 1.06f + 0.08f * beat : 1f) }}>
				{last && since < 0.6f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -37f, Top = -44f, Width = 148f, Height = 148f, Tint = Accent( Party.Diner ), Scale = 0.7f + 0.5f * Motion.Out( since / 0.25f ), Opacity = 1f - Motion.Fade( (since - 0.35f) / 0.25f ) }} />}
				{for ( int i = 0; i < Diner.Layers; i++ ) <div class={i == Diner.BunTop ? "hd-dn-slice hd-dn-top" : i == Diner.BunBottom ? "hd-dn-slice hd-dn-bun" : "hd-dn-slice"} style={{ Left = SliceLeft( i ), Top = SliceTop( i ), Width = 74f - 2f * SliceLeft( i ), Height = SliceTall( i ), BackgroundColor = i < layers ? (i == layers - 1 && thief >= 0 && beat > 0.5f ? Paint( party.Tint[thief] ) : Slice( i )) : i == layers ? Slice( i ) : Ui.Hex( "#dccfb0" ), Opacity = i == layers ? (Motion.Still() ? 0.45f : 0.25f + 0.55f * beat) : 1f }} />}
				{thief >= 0 && <div class="hd-dn-thief"><Chip k={thief} size={34f} dark={true} /></div>}
			</div>;
	}

	/// <summary>The made-up round of tic tac toe: how long seat k's longest row is `at` seconds into it.</summary>
	static int Drawn( int k, float at )
	{
		if ( k == 0 ) return at < 0.6f ? 0 : at < 2.5f ? 1 : at < 4.4f ? 2 : at < 6.3f ? 3 : at < 13.5f ? 4 : 5;
		if ( k == 1 ) return at < 0.9f ? 0 : at < 3f ? 1 : at < 6.5f ? 2 : 3;
		if ( k == 3 ) return at < 0.3f ? 0 : at < 1.8f ? 1 : at < 3.3f ? 2 : at < 6.5f ? 3 : 2;
		if ( k == 5 ) return at < 2.6f ? 0 : at < 7.7f ? 1 : at < 11f ? 2 : 1;
		return at < 0.4f + 0.45f * k ? 0 : at < 3f + 0.95f * k ? 1 : 2;
	}
	/// <summary>The made-up round's swaps: how far along seat k's is (below 0: none), and 1 if it would win.</summary>
	static Vector2 Prised( int k, float at ) => k == 0 && at >= 8f && at < 9.5f ? new Vector2( (at - 8f) / Tictac.SwapSeconds, 1f ) : k == 0 && at >= 10.5f && at < 13.5f ? new Vector2( (at - 10.5f) / Tictac.SwapSeconds, 1f ) : k == 1 && at >= 3.5f && at < 6.5f ? new Vector2( (at - 3.5f) / Tictac.SwapSeconds, 0f ) : new Vector2( -1f, 0f );

	/// <summary>A seat's longest row under its button, as five cells in a line: those it has are in its colour, the rest dark, and the one that fills pops; one taken out of it drops away and the strip shakes. While the seat takes a rival's shape the strip fills behind the cells, and flashes red and white if that would make five. With four the strip's rim turns red, it beats and the cell it lacks blinks; with five it flashes gold.</summary>
	Element Row( int k )
	{
		var party = Scene.First<Party>();
		int row = clamp( Rows[k], 0, Tictac.Line ), lost = clamp( Lost[k], 0, Tictac.Line );
		bool four = row == Tictac.Line - 1, whole = row >= Tictac.Line;
		float since = Now - RowAt[k], fell = Now - LostAt[k], taking = Taking[k], beat = Motion.Still() ? 0f : 0.5f + 0.5f * sin( Now * 11f );
		bool flash = whole && since < 1.4f && !Motion.Still() && sin( since * 34f ) > 0f, falls = fell >= 0f && fell < 0.5f && !Motion.Still();
		bool dire = taking >= 0f && Dire[k] != 0, flare = dire && (Motion.Still() || sin( Now * 26f ) > 0f);
		return
			<div class={whole ? "hd-tt hd-tt-whole" : (dire ? flare : four) ? "hd-tt hd-tt-four" : "hd-tt"} style={{ Left = Motion.Shake( fell ), Scale = whole ? Motion.Pop( since, 0.5f ) : dire ? 1f + 0.05f * beat : four ? 1.03f + 0.09f * beat : 1f }}>
				{taking >= 0f && <div class="hd-tt-fill" style={{ Width = 92f * clamp( taking, 0.05f, 1f ), BackgroundColor = flare ? Red() : Ui.Hex( "#fff4dc" ) }} />}
				{for ( int i = 0; i < Tictac.Line; i++ ) <div class="hd-tt-pip" style={{ Left = 3f + 18f * i, Top = 3f + (i >= row && i < lost && falls ? 16f * Motion.In( fell / 0.45f ) : 0f), BackgroundColor = i >= row && !(i < lost && falls) ? Ui.Hex( "#3a3260" ) : flash || flare ? Ui.Hex( "#fff4dc" ) : whole ? Ui.Hex( "#ffc208" ) : Paint( party.Tint[k] ), Opacity = i >= row && i < lost && falls ? 1f - Motion.Fade( (fell - 0.25f) / 0.25f ) : four && i == row && taking < 0f ? 0.35f + 0.65f * beat : 1f, Scale = i < row && (i == row - 1 || whole) ? Motion.Pop( since - (whole ? 0.04f * i : 0f), whole ? 0.6f : 0.7f ) : 1f }} />}
			</div>;
	}

	/// <summary>The made-up round of the lift: the lap, 0 .. 3, that `at` seconds into it falls in.</summary>
	static int Leg( float at ) => at < 7.5f ? 0 : at < 13f ? 1 : at < 17.5f ? 2 : 3;
	/// <summary>When that lap is called, when its first lift opens and when its last has shut.</summary>
	static Vector3 Legs( int lap ) => lap == 0 ? new Vector3( 0.5f, 2f, 6.5f ) : lap == 1 ? new Vector3( 7.5f, 9f, 12f ) : lap == 2 ? new Vector3( 13f, 14.5f, 16.5f ) : new Vector3( 17.5f, 19f, 21f );
	static int Staging( float at )
	{
		int lap = Leg( at );
		var t = Legs( lap );
		return at < t.x ? global::Lift.Wait : at < t.z ? global::Lift.Lap : lap == 3 ? global::Lift.Over : global::Lift.Shut;
	}
	/// <summary>The n-th lift that lap calls, in the order they open (-1: it calls fewer).</summary>
	static int Hailed( int lap, int n ) => lap == 0 ? (n == 0 ? 0 : n == 1 ? 1 : n == 2 ? 3 : -1) : lap == 1 ? (n == 0 ? 4 : n == 1 ? 3 : -1) : n != 0 ? -1 : lap == 2 ? 0 : 1;
	/// <summary>Seconds after that lap's first lift opens at which its n-th shuts: they open a second apart.</summary>
	static float Cages( int lap, int n ) => n + (lap == 0 ? 2.5f : 2f);
	/// <summary>Whether that lift of the lap has shut, `into` seconds after the lap's first lift opened.</summary>
	static bool Caged( int lap, int car, float into )
	{
		bool shut = false;
		for ( int n = 0; n < 3; n++ ) if ( Hailed( lap, n ) == car && into >= Cages( lap, n ) ) shut = true;
		return shut;
	}
	/// <summary>The lap, 1 .. 4, that puts seat k out (0: it wins; -1: it was never in).</summary>
	static int Dropped( int k ) => k == 0 ? 0 : k == 1 ? 4 : k == 2 ? 2 : k == 3 ? 3 : k < 6 ? 1 : -1;
	/// <summary>Whether seat k is still in: it goes out when its lap ends, but seat 5 goes over the lobby's edge 5.8 seconds in and seat 2 at 11.4, both in the middle of a lap.</summary>
	static bool Stays( int k, float at ) { int lap = Dropped( k ); return lap == 0 || (lap > 0 && at < (k == 5 ? 5.8f : k == 2 ? 11.4f : Legs( lap - 1 ).z)); }
	/// <summary>Seat k's platform in a lap: the seconds after the lap's first lift opens at which it steps on and is off again (still on past the shut, it rides; off at the very shut, it was put off), and which of the lap's lifts (x below 0: none).</summary>
	static Vector3 Boards( int k, int lap )
	{
		if ( lap == 0 ) return k == 0 ? new Vector3( 0.5f, 99f, 0f ) : k == 1 ? new Vector3( 0.8f, 99f, 0f ) : k == 2 ? new Vector3( 1.6f, 99f, 1f ) : k == 3 ? new Vector3( 2.6f, 99f, 2f ) : k == 4 ? new Vector3( 1.2f, 2.5f, 0f ) : k == 5 ? new Vector3( 2.2f, 3.2f, 2f ) : new Vector3( -1f, 0f, 0f );
		if ( lap == 1 ) return k == 0 ? new Vector3( 0.6f, 99f, 0f ) : k == 1 ? new Vector3( 1.5f, 99f, 1f ) : k == 2 ? new Vector3( 0.7f, 2f, 0f ) : k == 3 ? new Vector3( 0.9f, 99f, 0f ) : new Vector3( -1f, 0f, 0f );
		if ( lap == 2 ) return k == 0 ? new Vector3( 1f, 99f, 0f ) : k == 1 ? new Vector3( 0.5f, 99f, 0f ) : k == 3 ? new Vector3( 0.7f, 2f, 0f ) : new Vector3( -1f, 0f, 0f );
		return k == 0 ? new Vector3( 1.4f, 99f, 0f ) : k == 1 ? new Vector3( 0.4f, 1.3f, 0f ) : new Vector3( -1f, 0f, 0f );
	}
	/// <summary>Where seat k is `at` seconds into the made-up round: the lift it stands on + 1 (0: none), and 1 if it rides.</summary>
	static Vector2 Holds( int k, float at )
	{
		int lap = Leg( at );
		var b = Boards( k, lap );
		int n = (int)b.z;
		float since = at - Legs( lap ).y, shut = Cages( lap, n );
		if ( !Stays( k, at ) || b.x < 0f || since < max( b.x, (float)n ) ) return Vector2.Zero;
		bool rides = since >= shut && b.y > shut;
		return rides || since < min( b.y, shut ) ? new Vector2( Hailed( lap, n ) + 1, rides ? 1f : 0f ) : Vector2.Zero;
	}

	/// <summary>A disc of the lap's strip: a place on one of the lap's lifts, cream while free, rimmed in the colour of whoever stands on that lift, and filled with it round a dark dot once that lift has shut on them; or a red ring for a seat there is no place for. When the lap ends it drops out unless it was ridden, and those that stay close up.</summary>
	Element Pip( int i, float since, float close, float beat )
	{
		var party = Scene.First<Party>();
		bool met = since >= 0f, place = i < Berths, goes = met && Kept[i] < 0, locked = place && Locked[i] != 0;
		int holder = place ? Holder[i] : 0, who = max( holder - 1, 0 );
		var tint = Paint( party.Tint[who] );
		float left = mix( PipAt[i], 5f + 28f * max( Kept[i], 0 ), goes ? 0f : close );
		float took = holder == 0 ? -1f : locked ? Now - RodeAt[who] : Now - BerthAt[who];
		bool packed = place && !locked && !met && Packed[i] != 0;
		float throb = Motion.Still() ? 1f : 0.5f + 0.5f * sin( Now * 17f );
		return
			<div class={!place ? "hd-lf-pip hd-lf-pip-none" : locked ? "hd-lf-pip hd-lf-pip-held" : holder != 0 ? "hd-lf-pip hd-lf-pip-on" : "hd-lf-pip"} style={{ Left = left, Top = 5f + (goes ? 34f * Motion.In( since / 0.45f ) : 0f), BackgroundColor = !place ? Ui.Hex( "#15102b" ) : locked ? tint : packed ? (throb > 0.5f ? Ui.Hex( "#ffb020" ) : Red()) : Ui.Hex( "#fff4dc" ), BorderColor = !place ? Red() : locked || holder == 0 ? Ui.Hex( "#fff4dc" ) : tint, Opacity = goes ? 1f - Motion.Fade( (since - 0.25f) / 0.25f ) : place ? 1f : 0.6f + 0.4f * beat, Scale = Motion.Pop( Now - CalledAt - 0.04f * i, 0.5f ) * Motion.Pop( took, locked ? 0.7f : 0.4f ) * (packed && !Motion.Still() ? 0.92f + 0.2f * throb : 1f) }}>
				{locked && <div class="hd-lf-dot" />}
			</div>;
	}

	/// <summary>The lap, under the round's bar: a disc for every seat still in, the places on the lap's lifts first, lift by lift in the order they open, and then a red ring for each seat there is no place for.</summary>
	Element Headcount()
	{
		bool met = (Calling == global::Lift.Shut || Calling == global::Lift.Over) && !Voided;
		float called = Now - CalledAt, since = met ? max( Now - MetAt, 0f ) : -1f, close = met ? Ease( (since - 0.3f) / 0.3f ) : 0f;
		float beat = Motion.Still() ? 1f : 0.5f + 0.5f * sin( Now * (Shutting ? 18f : 7f) );
		bool falls = met && since < 0.5f && !Motion.Still();
		float fell = Now - FellAt;
		float wide = mix( Span, 10f + 28f * max( Riding, 1 ), close );
		float shown = Motion.Fade( called * 10f ) * (Calling == global::Lift.Over ? 1f - Motion.Fade( (since - 1.6f) / 0.3f ) : 1f);
		return
			<div class="hd-lf-count" style={{ Left = Wide * 0.5f - wide * 0.5f + Motion.Shake( Now - VoidAt ), Width = wide, Scale = Motion.Pop( called, 0.35f ) * Motion.Pop( since, 0.2f ), Opacity = shown }}>
				{for ( int i = 0; i < Queue; i++ ) { if ( !met || Kept[i] >= 0 || falls ) <Pip i={i} since={since} close={close} beat={beat} /> }}
				{!met && fell >= 0f && fell < 0.5f && !Motion.Still() && <div class="hd-lf-pip hd-lf-pip-none" style={{ Left = PipAt[min( Queue, Party.Max - 1 )], Top = 5f + 34f * Motion.In( fell / 0.45f ), BackgroundColor = Ui.Hex( "#15102b" ), BorderColor = Red(), Opacity = 1f - Motion.Fade( (fell - 0.25f) / 0.25f ) }} />}
			</div>;
	}

	/// <summary>Under a seat's button during a lap: a disc in its colour once a lift has shut on it, the same with a dark hole in it while it stands on an open lift (blinking amber and red while more stand on that lift than it takes, as that lift's places in the strip do), a red ring that beats while it has no place; it pops as it steps on and as it is shut in, and shakes when a lift shuts and puts it off.</summary>
	Element Stand( int k )
	{
		var party = Scene.First<Party>();
		bool rides = Hold[k] == 2, on = Hold[k] == 1, crowded = on && Crowded[k] != 0;
		float throb = Motion.Still() ? 1f : 0.5f + 0.5f * sin( Now * 17f );
		float beat = Motion.Still() ? 1f : 0.5f + 0.5f * sin( Now * (Shutting ? 18f : 7f) );
		return
			<div class={rides || on ? "hd-lf-stand" : "hd-lf-stand hd-lf-stand-none"} style={{ Left = 36f + Motion.Shake( Now - BumpedAt[k] ), BackgroundColor = crowded ? (throb > 0.5f ? Ui.Hex( "#ffb020" ) : Red()) : rides || on ? Paint( party.Tint[k] ) : Ui.Hex( "#15102b" ), Opacity = rides || on ? 1f : 0.55f + 0.45f * beat, Scale = rides ? Motion.Pop( Now - RodeAt[k], 0.7f ) : crowded && !Motion.Still() ? 0.95f + 0.2f * throb : on ? Motion.Pop( Now - BerthAt[k], 0.5f ) : 1f + 0.14f * beat }}>
				{on && <div class="hd-lf-hole" />}
			</div>;
	}

	/// <summary>The made-up round of the bell: the n-th ring seat k winds up: when it begins, when it ends, and 1 if it ends broken (x below 0: none).</summary>
	static Vector3 Peals( int k, int n )
	{
		if ( k == 0 ) return n == 0 ? new Vector3( 1f, 1.8f, 0f ) : n == 1 ? new Vector3( 6f, 8.2f, 0f ) : new Vector3( 12f, 12.9f, 0f );
		if ( k == 1 ) return n == 0 ? new Vector3( 2.5f, 3.3f, 1f ) : n == 1 ? new Vector3( 9.5f, 10.5f, 0f ) : new Vector3( -1f, 0f, 0f );
		if ( k == 2 ) return n == 0 ? new Vector3( 4f, 4.4f, 0f ) : n == 1 ? new Vector3( 10.8f, 13f, 0f ) : new Vector3( -1f, 0f, 0f );
		if ( k == 3 ) return n == 0 ? new Vector3( 5.5f, 6.6f, 1f ) : new Vector3( -1f, 0f, 0f );
		if ( k == 4 ) return n == 0 ? new Vector3( 0.5f, 2.7f, 0f ) : n == 1 ? new Vector3( 7f, 7.6f, 1f ) : new Vector3( -1f, 0f, 0f );
		if ( k == 5 ) return n == 0 ? new Vector3( 3f, 4.2f, 0f ) : new Vector3( -1f, 0f, 0f );
		return new Vector3( -1f, 0f, 0f );
	}
	/// <summary>Seat k's hand `at` seconds into the made-up round, as the bell keeps it: how far its ring is wound, when it began, and until when it rests.</summary>
	static Vector4 Hands( int k, float at )
	{
		float wound = 0f, began = 0f, until = 0f;
		for ( int n = 0; n < 3; n++ )
		{
			var p = Peals( k, n );
			if ( p.x < 0f || at < p.x ) continue;
			float much = clamp( (at - p.x) / global::Bell.WindSeconds, 0.001f, 1f );
			if ( at < p.y ) { wound = much; began = p.x; }
			else until = p.y + (p.z > 0.5f ? global::Bell.RestLeast : mix( global::Bell.RestLeast, global::Bell.RestMost, clamp( (p.y - p.x) / global::Bell.WindSeconds, 0f, 1f ) ));
		}
		return new Vector4( wound, began, until, 0f );
	}
	/// <summary>When seat k's ring was last let go and when it was last broken, `at` seconds into the made-up round.</summary>
	static Vector2 Rung( int k, float at )
	{
		var rung = new Vector2( -100f, -100f );
		for ( int n = 0; n < 3; n++ )
		{
			var p = Peals( k, n );
			if ( p.x < 0f || at < p.y ) continue;
			if ( p.z > 0.5f ) rung.y = p.y; else rung.x = p.y;
		}
		return rung;
	}
	/// <summary>When the made-up round puts seat k over the edge, and the seat that does it (-1: nobody).</summary>
	static Vector2 Tipping( int k ) => k == 6 ? new Vector2( 5.2f, 2f ) : k == 3 ? new Vector2( 8.9f, 0f ) : k == 7 ? new Vector2( 10.2f, -1f ) : k == 5 ? new Vector2( 13.4f, 0f ) : k == 4 ? new Vector2( 14.2f, 0f ) : k == 1 ? new Vector2( 14.6f, 0f ) : k == 2 ? new Vector2( 15f, 0f ) : new Vector2( 99f, -1f );
	/// <summary>The made-up round's floor: rings of planks gone, and seconds until the next drops.</summary>
	static Vector2 Shedding( float at ) => at < 6f ? new Vector2( 0f, 6f - at ) : at < 10.5f ? new Vector2( 1f, 10.5f - at ) : new Vector2( 2f, max( 15f - at, 0f ) );

	/// <summary>One of the dots beside a seat's ring: the i-th seat it has put over the edge, in that seat's colour (cream if it is not known who); the newest pops in.</summary>
	Element Scalp( int k, int i )
	{
		var party = Scene.First<Party>();
		int who = 0, count = (int)Chime[2 * Party.Max + k].z;
		for ( int j = 0; j < Party.Max; j++ )
		{
			var fate = Chime[3 * Party.Max + j];
			if ( (int)fate.x != k + 1 ) continue;
			int before = 0;
			for ( int o = 0; o < Party.Max; o++ ) { var other = Chime[3 * Party.Max + o]; if ( o != j && (int)other.x == k + 1 && (other.y < fate.y || (other.y == fate.y && o < j)) ) before++; }
			if ( before == i ) who = j + 1;
		}
		return <div class="hd-bl-pip" style={{ Left = 82f + 10f * (i % 4), Top = (count > 4 ? 124f : 130f) + 11f * (i / 4), BackgroundColor = who > 0 ? Paint( party.Tint[who - 1] ) : Ui.Hex( "#fff4dc" ), Scale = i == count - 1 ? Motion.Pop( Now - Chime[Party.Max + k].w, 1.1f ) : 1f }} />;
	}

	/// <summary>A seat's ring under its button: a bar that fills in its colour as the ring winds up, white and beating at the full, faster until it goes off by itself; let go, it flashes and empties; broken, it shakes and its halves part on a red crack; while the seat rests after a ring it fills dimly, and pops when the seat may wind again. Beside it a dot for every seat this one has put over the edge.</summary>
	Element Charge( int k )
	{
		var party = Scene.First<Party>();
		var ring = Chime[k]; var when = Chime[Party.Max + k];
		bool gone = Chime[3 * Party.Max + k].z > 0.5f;
		int count = (int)Chime[2 * Party.Max + k].z;
		float wound = gone ? 0f : ring.x, brim = ring.z, rang = Now - when.x, snapped = Now - when.y, ready = Now - when.z, held = brim * global::Bell.HoldMost;
		bool full = wound >= 1f, cracked = snapped >= 0f && snapped < 0.6f, drains = !cracked && rang >= 0f && rang < 0.3f && wound <= 0f, rests = !gone && !cracked && !drains && wound <= 0f && ring.w < 1f;
		float beat = Motion.Still() ? 1f : 0.5f + 0.5f * cos( held * (16f + 14f * held) );
		float part = cracked ? 4f * Ease( snapped / 0.12f ) : 0f, fade = cracked ? 1f - Motion.Fade( (snapped - 0.4f) / 0.2f ) : 1f;
		float spent = clamp( ring.y, 0.15f, 1f );
		bool glare = cracked && snapped < 0.24f && !Motion.Still() && sin( snapped * 52f ) > 0f;
		var tint = Paint( party.Tint[k] );
		return
			<>
				<div class={cracked ? "hd-bl hd-bl-snap" : full ? "hd-bl hd-bl-full" : rests ? "hd-bl hd-bl-rest" : "hd-bl"} style={{ Left = 16f + Motion.Shake( snapped ), Scale = Motion.Pop( rang, 0.4f ) * Motion.Pop( ready, 0.25f ) * (full && !Motion.Still() ? 1.03f + 0.11f * beat * (0.5f + 0.5f * brim) : 1f) }}>
					{wound > 0f && <div class="hd-bl-fill" style={{ Width = 56f * clamp( wound, 0.06f, 1f ), BackgroundColor = full ? (beat > 0.5f || brim < 0.5f ? Ui.Hex( "#ffffff" ) : Ui.Hex( "#ffc208" )) : tint }} />}
					{rests && <div class="hd-bl-fill" style={{ Width = 56f * clamp( ring.w, 0.04f, 1f ), BackgroundColor = Ui.Hex( "#4a4374" ) }} />}
					{drains && <div class="hd-bl-fill" style={{ Width = 56f * spent * (1f - Ease( rang / 0.22f )), BackgroundColor = Ui.Hex( "#ffffff" ) }} />}
					{drains && <div class="hd-bl-flash" style={{ Opacity = 1f - Motion.Fade( rang / 0.26f ) }} />}
					{cracked && <div class="hd-bl-fill" style={{ Left = 2f - part, Top = 2f + 0.5f * part, Width = 27f, BackgroundColor = glare ? Ui.Hex( "#fff4dc" ) : Red(), Opacity = fade }} />}
					{cracked && <div class="hd-bl-fill" style={{ Left = 31f + part, Top = 2f - 0.5f * part, Width = 27f, BackgroundColor = glare ? Ui.Hex( "#fff4dc" ) : Red(), Opacity = fade }} />}
					{cracked && <>{for ( int i = 0; i < 4; i++ ) <div class="hd-bl-crack" style={{ Left = (i % 2 == 0 ? 30f : 27f), Top = -6f + 6f * i, Opacity = fade }} />}</>}
				</div>
				{for ( int i = 0; i < count; i++ ) <Scalp k={k} i={i} />}
			</>;
	}

	/// <summary>The floor, under the round's bar, as a row of planks from its rim to its middle: those that have dropped are dark, the one that drops next blinks red, faster as its time runs out, and trembles through the warning; when it drops it falls out of the row. The round one at the end is the middle, which never goes.</summary>
	Element Planks()
	{
		var deck = Chime[Deck]; var edge = Chime[Deck + 1];
		int shed = (int)deck.y, rings = global::Bell.Rings;
		float since = Now - deck.z;
		bool falls = since >= 0f && since < 0.5f && !Motion.Still(), totters = edge.y > 0.5f && !Motion.Still();
		float blink = Motion.Still() ? 1f : 0.5f + 0.5f * cos( deck.w * 6.2832f ), tremble = totters ? 1.6f * sin( Now * 64f ) : 0f;
		int next = edge.x > 0.5f && edge.z < 0.5f ? shed : -1;
		return
			<div class="hd-bl-floor" style={{ Left = Wide * 0.5f - 107f, Scale = Motion.Pop( since, 0.16f ) }}>
				{for ( int i = 0; i <= rings; i++ ) <div class={i == rings ? "hd-bl-plank hd-bl-hub" : "hd-bl-plank"} style={{ Left = 7f + 22f * i + (i == rings ? 2f : 0f), Top = 5f + (i == next ? tremble : 0f), BackgroundColor = i < shed ? Ui.Hex( "#2c2450" ) : i == next ? (blink > 0.5f ? Red() : Ui.Hex( "#6a1712" )) : i == rings ? Ui.Hex( "#fff4dc" ) : Accent( Party.Bell ), Scale = i == next && totters ? 1f + 0.14f * blink : 1f }} />}
				{falls && <div class="hd-bl-plank" style={{ Left = 7f + 22f * max( shed - 1, 0 ), Top = 5f + 34f * Motion.In( since / 0.45f ), BackgroundColor = Red(), Opacity = 1f - Motion.Fade( (since - 0.25f) / 0.25f ) }} />}
			</div>;
	}

	/// <summary>How high a jump of the made-up round stands this many seconds after it left the deck.</summary>
	static float Sprung( float since ) => since < 0f ? 0f : max( global::Carousel.JumpSpeed * since - 0.5f * global::Carousel.Gravity * since * since, 0f );
	/// <summary>The made-up round's second at which seat k is come down on, and the seat that does it (-1: nobody).</summary>
	static Vector2 Trodden( int k ) => k == 2 ? new Vector2( 14f, 5f ) : k == 0 ? new Vector2( 34f, 1f ) : new Vector2( 999f, -1f );
	/// <summary>The made-up round's second at which seat k goes out.</summary>
	static float Flung( int k ) => k == 3 ? 22f : k == 6 ? 46f : 999f;
	/// <summary>How high seat k's feet are `at` seconds into the made-up round, which runs four times as fast as it is told.</summary>
	static float Aloft( int k, float at )
	{
		float air = 2f * global::Carousel.JumpSpeed / global::Carousel.Gravity, high = 0f;
		if ( k == 4 ) return Sprung( (at - (at < 20f ? 5f : at < 40f ? 25f : 45f)) / 4f );
		for ( int j = 0; j < Party.Max; j++ ) if ( (int)Trodden( j ).y == k ) high = Sprung( (at - Trodden( j ).x) / 4f + air ) + Sprung( (at - Trodden( j ).x) / 4f );
		return high;
	}

	/// <summary>The deck's speed and its arms, under the round's bar. On the left a stair of notches, one for every time the deck is told to be faster: the one being earned fills from its foot, a full one is cream, then amber, then red, and the newest kicks as the deck does. On the right the six arms in the order they come, a bar low and flat, a gate tall with its gap: one to come is dark, the next fills as its second nears, a new one blinks until it can touch.</summary>
	Element Revs()
	{
		var party = Scene.First<Party>();
		var deck = Whirl[Rink]; var when = Whirl[Rink + 1];
		float elapsed = deck.x, kicked = Now - when.x, came = Now - when.y;
		int count = (int)deck.y, notches = (int)deck.z, marks = clamp( (int)ceil( (TestCarousel ? 64f : party.RoundSeconds) / global::Carousel.Notch - 0.01f ), 2, 8 );
		float earned = fract( elapsed / global::Carousel.Notch ), wide = 16f * marks + 164f, arms = 16f * marks + 26f;
		bool warns = count > 0 && elapsed < deck.w, blink = Motion.Still() || fract( Now * 5f ) < 0.5f;
		float due = count < global::Carousel.Arms && count > 0 ? clamp( (elapsed - global::Carousel.ComesAt( count - 1 )) / (global::Carousel.ComesAt( count ) - global::Carousel.ComesAt( count - 1 )), 0f, 1f ) : 0f;
		return
			<div class="hd-cr" style={{ Left = Wide * 0.5f - wide * 0.5f + Motion.Shake( kicked ), Width = wide, Scale = Motion.Pop( kicked, 0.14f ) }}>
				{for ( int i = 0; i < marks; i++ ) <Notch i={i} marks={marks} notches={notches} earned={earned} kicked={kicked} />}
				<div class="hd-cr-rule" style={{ Left = 16f * marks + 12f }} />
				{for ( int i = 0; i < global::Carousel.Arms; i++ ) <Sweep i={i} left={arms + 22f * i} count={count} due={due} warns={warns && blink} came={came} />}
			</div>;
	}

	/// <summary>One notch of the deck's speed.</summary>
	Element Notch( int i, int marks, int notches, float earned, float kicked )
	{
		float tall = mix( 8f, 24f, i / max( marks - 1f, 1f ) ), part = i < notches ? 1f : i == notches ? earned : 0f;
		bool newest = i == notches - 1, glare = newest && kicked >= 0f && kicked < 0.18f && !Motion.Still();
		var paint = glare ? Ui.Hex( "#ffffff" ) : i * 3 < marks ? Ui.Hex( "#fff4dc" ) : i * 3 < 2 * marks ? Ui.Hex( "#ffc208" ) : Red();
		return
			<>
				<div class="hd-cr-notch" style={{ Left = 10f + 16f * i, Top = 27f - tall, Height = tall, BackgroundColor = Ui.Hex( "#2c2450" ) }} />
				{part > 0f && <div class="hd-cr-notch" style={{ Left = 10f + 16f * i, Top = 27f - tall * part, Height = max( tall * part, 2f ), BackgroundColor = paint, Opacity = i < notches ? 1f : 0.55f, Scale = newest ? Motion.Pop( kicked, 0.6f ) : 1f }} />}
			</>;
	}

	/// <summary>One arm of the deck's row.</summary>
	Element Sweep( int i, float left, int count, float due, bool warns, float came )
	{
		bool gate = global::Carousel.KindOf( i ) == global::Carousel.Gate, here = i < count, newest = i == count - 1, next = i == count;
		var dark = Ui.Hex( "#2c2450" ); var paint = newest && warns ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#fff4dc" );
		float grown = newest ? Motion.Pop( came, 0.3f ) : 1f, filled = 18f * due;
		if ( gate ) return
			<>
				<div class="hd-cr-post" style={{ Left = left, BackgroundColor = here ? paint : dark, Scale = grown }} />
				<div class="hd-cr-post" style={{ Left = left + 12f, BackgroundColor = here ? paint : dark, Scale = grown }} />
				{next && filled > 0.5f && <div class="hd-cr-post" style={{ Left = left, Width = clamp( filled, 0f, 6f ), BackgroundColor = Ui.Hex( "#8f8ab0" ) }} />}
				{next && filled > 12.5f && <div class="hd-cr-post" style={{ Left = left + 12f, Width = clamp( filled - 12f, 0f, 6f ), BackgroundColor = Ui.Hex( "#8f8ab0" ) }} />}
			</>;
		return
			<>
				<div class="hd-cr-bar" style={{ Left = left, BackgroundColor = here ? paint : dark, Scale = grown }} />
				{next && filled > 0.5f && <div class="hd-cr-bar" style={{ Left = left, Width = filled, BackgroundColor = Ui.Hex( "#8f8ab0" ) }} />}
			</>;
	}

	/// <summary>A hit of the court's made-up round: its second, the seat, the ball, and the ball's speed after it (negative: a smash).</summary>
	static Vector4 Stroke( int i ) => i == 0 ? new Vector4( 2f, 0f, 0f, 8.6f ) : i == 1 ? new Vector4( 2.9f, 1f, 0f, 10.4f ) : i == 2 ? new Vector4( 3.7f, 2f, 0f, -14.2f ) : i == 3 ? new Vector4( 4.4f, 0f, 0f, 16.6f ) : i == 4 ? new Vector4( 5f, 3f, 0f, 19.1f ) : i == 5 ? new Vector4( 6.4f, 4f, 1f, 9.1f ) : i == 6 ? new Vector4( 7f, 0f, 0f, 9.1f ) : i == 7 ? new Vector4( 7.6f, 5f, 1f, -12.7f ) : i == 8 ? new Vector4( 8.2f, 0f, 1f, 14.9f ) : i == 9 ? new Vector4( 8.7f, 4f, 1f, -19.8f ) : i == 10 ? new Vector4( 9.2f, 5f, 1f, 22.7f ) : i == 11 ? new Vector4( 9.7f, 0f, 1f, -29.3f ) : i == 12 ? new Vector4( 10.1f, 4f, 1f, 33.1f ) : i == 13 ? new Vector4( 10.5f, 5f, 1f, -42f ) : new Vector4( 10.9f, 0f, 1f, 44f );
	/// <summary>A life taken in the court's made-up round: its second, the seat that loses it, the ball, and the seat whose ball it was.</summary>
	static Vector4 Sting( int j ) => j == 0 ? new Vector4( 5.6f, 1f, 0f, 3f ) : j == 1 ? new Vector4( 11.5f, 4f, 1f, 0f ) : j == 2 ? new Vector4( 12.4f, 1f, 0f, 0f ) : new Vector4( 13.6f, 1f, 1f, 0f );
	/// <summary>Seconds into the court's made-up round.</summary>
	float Rehearsal() => TestCourt > 1 ? TestCourt * 0.1f : fract( Now / 16f ) * 16f;

	/// <summary>Whether the court's HUD shows.</summary>
	bool Rallying( Party party )
	{
		var court = Scene.First<Court>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		return round && (TestCourt > 0 || (court.IsValid() && court.Set && party.Floor == Party.Court));
	}

	/// <summary>Ball b of the court: its speed, the seat that hit it last + 1 (0: nobody), 0 while it has not come, 1 while it hangs and 2 in play, Clock it was last hit.</summary>
	Vector4 Shuttle( int b )
	{
		var court = Scene.First<Court>();
		if ( TestCourt <= 0 ) return court.OrbIs[b];
		float at = Rehearsal(), comes = b == 0 ? 0f : b == 1 ? 4f : 12f, speed = global::Court.Slowest, owner = 0f, hit = -100f;
		if ( at < comes ) return Vector4.Zero;
		if ( at < comes + global::Court.ServeWarns ) return new Vector4( 0f, 0f, 1f, Now - (at - comes) );
		for ( int i = 0; i < Strokes; i++ ) { var s = Stroke( i ); if ( (int)s.z == b && at >= s.x ) { speed = abs( s.w ); owner = s.y + 1f; hit = s.x; } }
		for ( int j = 0; j < Stings; j++ ) { var s = Sting( j ); if ( (int)s.z == b && at >= s.x && s.x > hit ) speed = global::Court.SlowestAt( at * 4f ); }
		return new Vector4( speed, owner, 2f, Now - (at - hit) );
	}

	/// <summary>The court's last hit and its record: Clock of the hit, the ball's speed after it (negative: a smash), the fastest a ball has flown this round.</summary>
	Vector3 Clout()
	{
		var court = Scene.First<Court>();
		float when = -100f, much = 0f, best = 0f;
		if ( TestCourt > 0 )
		{
			float at = Rehearsal();
			for ( int i = 0; i < Strokes; i++ ) { var s = Stroke( i ); if ( at >= s.x ) { when = Now - (at - s.x); much = s.w; best = max( best, abs( s.w ) ); } }
			return new Vector3( when, much, best );
		}
		for ( int e = 0; e < global::Court.Events; e++ ) { var told = court.Event[e]; if ( (int)told.w == global::Court.Hit && told.z > when ) { when = told.z; much = court.EventIs[e].w; } }
		return new Vector3( when, much, court.Top );
	}

	/// <summary>Seat k on the court: lives left, Clock it last lost one, the fastest ball it has hit this round, the seat whose ball took the life + 1 (0: nobody).</summary>
	Vector4 Wounds( int k )
	{
		var party = Scene.First<Party>();
		var court = Scene.First<Court>();
		var cue = Scene.First<Cue>();
		var alley = Scene.First<Alley>();
		var hands = Scene.First<Hands>();
		if ( TestCourt <= 0 && party.Floor == Party.Hands && hands.IsValid() ) return new Vector4( hands.Life[k].x, hands.Life[k].z, hands.Tally[k].x / 3.6f, hands.Life[k].w );
		if ( TestCourt <= 0 && party.Floor == Party.Alley && alley.IsValid() ) return new Vector4( alley.Life[k].x, alley.Fell[k].z, alley.Tally[k].z / 3.6f, 0f );
		if ( TestCourt <= 0 && party.Floor == Party.Cue && cue.IsValid() ) return new Vector4( cue.Life[k].x, cue.Life[k].z > 0f ? cue.Life[k].z - global::Cue.Returns : -100f, cue.Tally[k].y / 3.6f, 0f );
		var deck = Scene.First<Carousel>();
		if ( TestCourt <= 0 && Whirling && deck.IsValid() ) return new Vector4( deck.Life[k].x, deck.Hurt[k].y, 0f, 0f );
		if ( TestCourt <= 0 ) return new Vector4( court.Life[k].x, court.Life[k].w, court.Tally[k].w, court.Life[k].z );
		float at = Rehearsal(), left = global::Court.LivesFor( party.Players ), when = -100f, best = 0f, by = 0f;
		for ( int i = 0; i < Strokes; i++ ) { var s = Stroke( i ); if ( (int)s.y == k && at >= s.x ) best = max( best, abs( s.w ) ); }
		for ( int j = 0; j < Stings; j++ ) { var s = Sting( j ); if ( (int)s.y == k && at >= s.x && left > 0.5f ) { left -= 1f; when = Now - (at - s.x); by = s.w + 1f; } }
		return new Vector4( left, when, best, by );
	}

	/// <summary>The court's speedometer, under the round's bar: a disc for each ball (dark until it comes, blinking while it hangs, then in the colour of whoever hit it last), a gauge that fills from the slowest a ball flies to the fastest in the colour of the fastest ball's owner, a gold tick held at the round's record, and that ball's speed in kilometres an hour, which jumps at every hit and jumps harder, gold, at a smash.</summary>
	Element Speedo()
	{
		var party = Scene.First<Party>();
		var clout = Clout();
		float fastest = 0f, span = global::Court.Fastest - global::Court.Slowest;
		int owner = 0;
		for ( int b = 0; b < global::Court.Balls; b++ ) { var orb = Shuttle( b ); if ( orb.z > 1.5f && orb.x > fastest ) { fastest = orb.x; owner = (int)orb.y; } }
		float since = Now - clout.x, part = clamp( (fastest - global::Court.Slowest) / span, 0f, 1f ), held = clamp( (clout.z - global::Court.Slowest) / span, 0f, 1f );
		bool smash = clout.y < 0f && since >= 0f && since < 0.7f, glare = smash && since < 0.12f && !Motion.Still();
		int shown = (int)floor( fastest * 3.6f + 0.5f );
		return
			<div class="hd-ct" style={{ Left = Wide * 0.5f - 330f + (smash ? Motion.Shake( since ) : 0f), Scale = smash ? Motion.Pop( since, 0.08f ) : 1f }}>
				{for ( int b = 0; b < global::Court.Balls; b++ ) <Birdie b={b} />}
				<div class="hd-ct-rule" />
				<div class="hd-ct-track" />
				{fastest > 0f && <div class="hd-ct-fill" style={{ Width = max( 378f * part, 6f ), BackgroundColor = glare ? Ui.Hex( "#ffffff" ) : owner > 0 ? Paint( party.Tint[owner - 1] ) : Ui.Hex( "#fff4dc" ) }} />}
				{for ( int i = 1; i < 8; i++ ) <div class="hd-ct-tick" style={{ Left = 109f + 48f * i }} />}
				{clout.z > global::Court.Slowest && <div class="hd-ct-peak" style={{ Left = 111f + 378f * held, Scale = held <= part + 0.005f ? Motion.Pop( since, 0.5f ) : 1f }} />}
				<div class="hd-ct-read" style={{ Scale = Motion.Pop( since, clout.y < 0f ? 0.4f : 0.25f ) }}><span class={smash ? "hd-ct-n hd-ct-gold" : "hd-ct-n"}>{shown}</span></div>
				<div class="hd-ct-unit-box"><span class="hd-ct-unit">KM/H</span></div>
			</div>;
	}

	/// <summary>One ball of the court's row.</summary>
	Element Birdie( int b )
	{
		var party = Scene.First<Party>();
		var orb = Shuttle( b );
		bool hangs = orb.z > 0.5f && orb.z < 1.5f, flies = orb.z > 1.5f, blink = Motion.Still() || fract( Now * 5f ) < 0.5f;
		int owner = (int)orb.y;
		return <div class="hd-ct-ball" style={{ Left = 14f + 26f * b, BackgroundColor = flies ? (owner > 0 ? Paint( party.Tint[owner - 1] ) : Ui.Hex( "#fff4dc" )) : hangs && blink ? Ui.Hex( "#fff4dc" ) : Ui.Hex( "#2c2450" ), BorderColor = flies || hangs ? Ui.Hex( "#fff4dc" ) : Ui.Hex( "#4a4374" ), Scale = flies ? Motion.Pop( Now - orb.w, 0.5f ) : hangs ? Motion.Pop( Now - orb.w, 0.8f ) : 1f }} />;
	}

	/// <summary>Behind a seat's button on the court: a red burst as it loses a life.</summary>
	Element Welt( int k )
	{
		float since = Now - Wounds( k ).y;
		return <>{since >= 0f && since < 0.5f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -34f, Top = -36f, Width = 164f, Height = 164f, Tint = Red(), Scale = 0.75f + 0.4f * Motion.Out( since / 0.15f ), Opacity = 1f - Motion.Fade( (since - 0.3f) / 0.2f ) }} />}</>;
	}

	/// <summary>Under a seat's button on the court: a disc for every life it began with, in its colour while it has it and dark once lost, the one just lost red and dropping out of the row; beside them the fastest ball it has hit this round in kilometres an hour, gold while that is the round's record.</summary>
	Element Lifeline( int k )
	{
		var party = Scene.First<Party>();
		var wounds = Wounds( k );
		int full = party.Floor == Party.Hands && TestCourt <= 0 ? global::Hands.LivesFor( party.Players ) : party.Floor == Party.Alley && TestCourt <= 0 ? global::Alley.LivesFor( party.Players ) : party.Floor == Party.Cue && TestCourt <= 0 ? global::Cue.LivesFor( party.Players ) : Whirling && TestCourt <= 0 ? global::Carousel.LivesFor( party.Players ) : global::Court.LivesFor( party.Players ), left = (int)floor( wounds.x + 0.5f ), best = (int)floor( wounds.z * 3.6f + 0.5f );
		float since = Now - wounds.y;
		bool lost = since >= 0f && since < 0.6f && left < full && !Motion.Still(), record = wounds.z >= Clout().z - 0.01f;
		return
			<>
				{for ( int i = 0; i < full; i++ ) <div class="hd-ct-life" style={{ Left = 2f + 19f * i + (i < left ? Motion.Shake( since ) * 0.4f : 0f), BackgroundColor = i < left ? Paint( party.Tint[k] ) : Ui.Hex( "#2c2450" ), BorderColor = i < left ? Ui.Hex( "#fff4dc" ) : Ui.Hex( "#4a4374" ) }} />}
				{lost && <div class="hd-ct-life" style={{ Left = 2f + 19f * left, Top = 128f + 26f * Motion.In( since / 0.5f ), BackgroundColor = Red(), Scale = Motion.Pop( since, 0.9f ), Opacity = 1f - Motion.Fade( (since - 0.35f) / 0.25f ) }} />}
				{best > 0 && <div class="hd-ct-best"><span class={record ? "hd-ct-best-n hd-ct-gold" : "hd-ct-best-n"}>{best}</span></div>}
			</>;
	}

	Element Badge( int k )
	{
		var party = Scene.First<Party>();
		var at = Place( k );
		bool falling = party.Phase == Party.Fall, courting = Rallying( party );
		bool away = (party.State[k] == Party.Down && (party.Phase == Party.Play || party.Phase == Party.Break) && !TestLava) || (TestLift && Boarding && Ousted[k] != 0) || (TestBell && Tolling && Chime[3 * Party.Max + k].z > 0.5f) || (TestCarousel && Whirling && Whirl[k].w > 0.5f) || (TestCourt > 0 && courting && Wounds( k ).x < 0.5f);
		float stomped = Whirling && Whirl[k].x > 0.5f ? Now - Whirl[k].y : -1f, hop = Whirling && !away ? 13f * Whirl[k].z : 0f;
		bool squashed = stomped >= 0f && stomped < global::Carousel.StompStuns && !away;
		float rode = Boarding ? Now - RodeAt[k] : Tolling && (int)Chime[Deck + 1].z == k + 1 ? Now - Chime[Deck + 1].w : -1f, tipped = Tolling ? Now - Chime[Party.Max + k].w : -1f;
		bool felled = Hopping && FellAs[k] != 0, flat = felled && FellFlat[k] != 0;
		bool wrecked = Warring && (away || (TestWar && FateAt[k] > 0f)), burnt = (away && Digging) || wrecked || (felled && !flat), low = !Lit, it = Tagging && It == k, human = k == 0 && party.Bot[0] == 0;
		bool leads = Tagging ? party.Phase == Party.Play && It >= 0 && Stands[k] == 0 : Stamping ? Ahead == k + 1 : Leader == k + 1;
		float rowed = Stamping && Rows[k] >= Tictac.Line ? Now - RowAt[k] : -1f;
		bool dire = Stamping && Taking[k] >= 0f && Dire[k] != 0, flare = dire && (Motion.Still() || sin( Now * 26f ) > 0f);
		int won = Points[k] - Before[k];
		float rise = clamp( Rise.x, 0f, 1.2f ), gone = squashed ? stomped : Now - OutAt[k];
		float thump = !it ? 0f : Motion.Still() ? 0.5f : Motion.Heart( Pound ), struck = it ? Now - ZapAt - ZapSeconds : -1f;
		float trod = Hopping ? Now - TrodAt[k] : -1f, reeled = Hopping ? Now - ReeledAt[k] : -1f, credited = Hopping ? Now - CreditAt[k] : -1f;
		float scored = Kicking ? Now - GoalAt[k] : -1f, conceded = Kicking ? Now - LetAt[k] : -1f, fumbled = Kicking ? Now - OwnAt[k] : -1f;
		bool blundered = fumbled >= 0f && fumbled < 1.2f, docked = conceded >= 0f && conceded < 1.1f && Docked[k] != 0;
		float sway = blundered && !Motion.Still() ? 13f * sin( fumbled * 15f ) * exp( -fumbled * 2.6f ) : 0f, above = leads ? -52f : 0f;
		float grown = (1f + 0.3f * rise) * (it ? (human ? 1.2f : 1.05f) + 0.07f * thump : 1f) * Motion.Pop( struck, 0.3f ) * Motion.Pop( trod, 0.35f ) * Motion.Pop( credited, 0.45f ) * Motion.Pop( scored, 0.35f ) * Motion.Pop( rowed, 0.35f ) * Motion.Pop( rode, 0.35f ) * Motion.Pop( tipped, 0.3f ) * Motion.Pop( stomped - global::Carousel.StompStuns, 0.3f );
		bool pressed = (away && Pinning) || flat || squashed;
		float press = pressed ? Ease( gone / 0.09f ) : blundered ? 0.6f * Ease( fumbled / 0.1f ) * (1f - Ease( (fumbled - 0.8f) / 0.4f )) : 0f, tall = mix( 116f, 32f * (pressed ? Motion.Pop( gone - 0.09f, 0.5f ) : 1f), press ), broad = 116f * (1f + 0.2f * press);
		float flatLeft = -10f - (broad - 116f) * 0.5f, flatTop = -12f + (116f - tall) * 0.88f;
		return
			<div class="hd-badge" style={{ Left = at.x + Motion.Shake( Now - HitAt[k] ) + (wrecked ? Motion.Shake( Now - FateAt[k] ) : 0f) + (blundered ? sway : Kicking ? Motion.Shake( conceded ) : 0f), Top = at.y - hop, Scale = grown, Opacity = burnt || (pressed && !squashed) ? 0.8f : away ? 0.38f : 1f }}>
				{it && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Spike )} style={{ Left = -40f, Top = -42f, Width = 176f, Height = 176f, Tint = Red(), Scale = 0.92f + 0.14f * thump }} />}
				{Dancing && Now - PerfAt[k] < 0.5f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -34f, Top = -36f, Width = 164f, Height = 164f, Tint = Ui.Hex( "#ffc208" ), Scale = 0.7f + 0.4f * Motion.Out( (Now - PerfAt[k]) / 0.2f ), Opacity = 1f - Motion.Fade( (Now - PerfAt[k] - 0.3f) / 0.2f ) }} />}
				{trod >= 0f && trod < 0.5f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -34f, Top = -36f, Width = 164f, Height = 164f, Tint = Ui.Hex( "#ffc208" ), Scale = 0.7f + 0.4f * Motion.Out( trod / 0.2f ), Opacity = 1f - Motion.Fade( (trod - 0.3f) / 0.2f ) }} />}
				{courting && <Welt k={k} />}
				{reeled >= 0f && reeled < 0.4f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -18f, Top = -20f, Width = 132f, Height = 132f, Tint = Red(), Scale = 0.75f + 0.35f * Motion.Out( reeled / 0.15f ), Opacity = 1f - Motion.Fade( (reeled - 0.2f) / 0.2f ) }} />}
				{scored >= 0f && scored < 0.7f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -34f, Top = -36f, Width = 164f, Height = 164f, Tint = Ui.Hex( "#ffc208" ), Scale = 0.7f + 0.4f * Motion.Out( scored / 0.2f ), Opacity = 1f - Motion.Fade( (scored - 0.4f) / 0.25f ) }} />}
				{dire && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Spike )} style={{ Left = -40f, Top = -42f, Width = 176f, Height = 176f, Tint = flare ? Red() : Ui.Hex( "#fff4dc" ) }} />}
				{rowed >= 0f && rowed < 0.7f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -34f, Top = -36f, Width = 164f, Height = 164f, Tint = Ui.Hex( "#ffc208" ), Scale = 0.7f + 0.4f * Motion.Out( rowed / 0.2f ), Opacity = 1f - Motion.Fade( (rowed - 0.4f) / 0.25f ) }} />}
				{rode >= 0f && rode < 0.7f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -34f, Top = -36f, Width = 164f, Height = 164f, Tint = Ui.Hex( "#ffc208" ), Scale = 0.7f + 0.4f * Motion.Out( rode / 0.2f ), Opacity = 1f - Motion.Fade( (rode - 0.4f) / 0.25f ) }} />}
				{conceded >= 0f && conceded < 0.5f && !blundered && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -24f, Top = -26f, Width = 144f, Height = 144f, Tint = Red(), Scale = 0.75f + 0.35f * Motion.Out( conceded / 0.15f ), Opacity = 1f - Motion.Fade( (conceded - 0.3f) / 0.2f ) }} />}
				{blundered && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Spike )} style={{ Left = -40f, Top = -42f, Width = 176f, Height = 176f, Tint = Paint( party.Tint[k] ), Scale = 0.85f + 0.1f * Motion.Bob( Now * 2.4f, 1f ), Opacity = 1f - Motion.Fade( (fumbled - 0.9f) / 0.3f ) }} />}
				{k == 0 && !it && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -24f, Top = -26f + (116f - tall) * 1.02f, Width = 144f, Height = 144f * tall / 116f, Tint = low ? Ui.Hex( "#5f3d17" ) : rode >= 0f && rode < 0.55f ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#fff4dc" ), Scale = Motion.Pop( rode, 0.25f ) }} />}
				{!low && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim0 + k % 4 )} style={{ Left = flatLeft + 5f, Top = flatTop + 5f, Width = broad, Height = tall, Tint = Ui.Hex( "#0b0a14" ) }} />}
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim0 + k % 4 )} style={{ Left = flatLeft, Top = flatTop, Width = broad, Height = tall, Tint = !low ? Ui.Hex( "#15102b" ) : it ? Pitch() : Paint( party.Tint[k] ) }} />
				{low && !it && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim0 + k % 4 )} style={{ Left = -6f, Top = -8f, Width = 108f, Height = 108f, Tint = Pitch() }} />}
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Mark0 + k % 4 )} style={{ Left = flatLeft, Top = flatTop, Width = broad, Height = tall, Tint = burnt || (pressed && !squashed) ? Charred( party.Tint[k] ) : away ? Ui.Hex( "#6f6a8c" ) : low && !it ? Dusk( party.Tint[k] ) : Paint( party.Tint[k] ) }} />
				{dire && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Mark0 + k % 4 )} style={{ Left = flatLeft, Top = flatTop, Width = broad, Height = tall, Tint = flare ? Ui.Hex( "#fff4dc" ) : Red(), Opacity = Motion.Still() ? 0.5f : 0.85f }} />}
				{reeled >= 0f && reeled < 0.2f && !pressed && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Mark0 + k % 4 )} style={{ Left = flatLeft, Top = flatTop, Width = broad, Height = tall, Tint = Ui.Hex( "#fff4dc" ), Opacity = 1f - Motion.Fade( reeled / 0.2f ) }} />}
				{pressed && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim1 )} style={{ Left = 24f, Top = flatTop + tall * 0.5f - 7f, Width = 48f, Height = 14f, Tint = Ui.Hex( "#0b0a14" ), Opacity = 0.6f * press }} />}
				{pressed && Pinning && gone < 0.5f && !Motion.Still() && <Ball left={10f + 260f * gone} top={flatTop - 52f + 60f * gone} box={64f} shown={1f - Motion.Fade( (gone - 0.3f) / 0.2f )} />}
				{squashed && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Boot )} style={{ Left = 28f, Top = flatTop - 41f - Motion.Slide( gone / 0.1f, 40f ), Width = 46f, Height = 46f, Tint = Ui.Hex( "#0b0a14" ) }} />}
				{squashed && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Boot )} style={{ Left = 25f, Top = flatTop - 44f - Motion.Slide( gone / 0.1f, 40f ), Width = 46f, Height = 46f, Tint = Paint( party.Tint[(int)Whirl[k].x - 1] ) }} />}
				{Pinning && Owns[k] != 0 && <Flipper k={k} />}
				{burnt && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Scorch )} style={{ Left = 7f, Top = 5f, Width = 82f, Height = 82f, Tint = Ui.Hex( "#0b0a14" ), Scale = Motion.Slam( gone / 0.16f ) * Motion.Pop( gone - 0.14f, 0.25f ), Opacity = Motion.Fade( gone * 12f ) }} />}
				{!Skating && !Motoring && <div class={low ? "hd-score hd-score-low" : "hd-score"} style={{ Scale = Motion.Pop( Now - BlipAt[k], 0.3f ) }}><span class="hd-score-text">{(int)Shown[k]}</span></div>}
				{Skating && <div class="hd-score hd-score-wide" style={{ Scale = (Shown[k] >= 100000f ? 0.9f : 1f) * Motion.Pop( Now - BlipAt[k], 0.3f ) }}><Amount value={(int)Shown[k]} face={0} /></div>}
				{Motoring && <Behind k={k} />}
				{Motoring && human && !falling && party.Phase != Party.Intro && <Gauge />}
				{Digging && !away && <Pips k={k} />}
				{Dining && <Burger k={k} />}
				{Stamping && !falling && <Row k={k} />}
				{Boarding && Calling == global::Lift.Lap && Ousted[k] == 0 && !falling && <Stand k={k} />}
				{Tolling && !falling && <Charge k={k} />}
				{(courting || (Whirling && !TestCarousel) || ((party.Floor == Party.Cue || party.Floor == Party.Alley || party.Floor == Party.Hands) && party.Phase == Party.Play)) && !falling && <Lifeline k={k} />}
				{Warring && <Emblem k={k} wrecked={wrecked} />}
				{Tagging && <div class={low ? "hd-held hd-held-low" : "hd-held"}><div class="hd-held-fill" style={{ Width = 76f * clamp( HeldOf[k] / Most, 0f, 1f ), BackgroundColor = Red() }} /></div>}
				{it && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Boost )} style={{ Left = 29f, Top = -79f + Motion.Bob( Now * 1.6f, 4f ), Width = 46f, Height = 46f, Tint = Pitch() }} />}
				{it && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Boost )} style={{ Left = 26f, Top = -82f + Motion.Bob( Now * 1.6f, 4f ), Width = 46f, Height = 46f, Tint = Ui.Hex( "#ffc208" ), Scale = 1f + 0.12f * thump }} />}
				{human && Hid && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim1 )} style={{ Left = 58f, Top = -16f, Width = 54f, Height = 54f, Tint = Pitch() }} />}
				{human && Hid && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.EyeShut )} style={{ Left = 68f, Top = -7f, Width = 34f, Height = 34f, Tint = Ui.Hex( "#fff4dc" ), Scale = Motion.Pop( Now - HidAt, 0.35f ) }} />}
				{leads && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Crown )} style={{ Left = 22f, Top = Tagging ? -80f : Dining ? -140f : Digging && !away ? -62f - KitTall( k ) : Pinning && Owns[k] != 0 ? -108f : Warring ? -112f : Motoring && human ? -140f : -50f, Width = 52f, Height = 52f, Tint = Ui.Hex( "#ffc208" ), Scale = Motion.Pop( rowed, 0.6f ) }} />}
				{scored >= 0f && scored < 1.1f && <div class="hd-sc-pop" style={{ Top = -112f + above + Motion.Slide( scored / 0.3f, 60f ), Scale = Motion.Pop( scored - 0.05f, 0.6f ), Opacity = Motion.Fade( scored * 10f ) * (1f - Motion.Fade( (scored - 0.8f) / 0.3f )) }}><span class="hd-sc-up">+1</span></div>}
				{docked && !blundered && <div class="hd-sc-pop" style={{ Top = -52f + above - Motion.Slide( conceded / 0.35f, 60f ), Scale = Motion.Pop( conceded - 0.3f, 0.35f ), Opacity = Motion.Fade( conceded * 10f ) * (1f - Motion.Fade( (conceded - 0.8f) / 0.3f )) }}><span class="hd-sc-down">-1</span></div>}
				{docked && blundered && <div class="hd-sc-pop" style={{ Left = -12f - 1.6f * sway, Top = -52f + above - Motion.Slide( conceded / 0.6f, 60f ), Opacity = Motion.Fade( conceded * 10f ) * (1f - Motion.Fade( (conceded - 0.8f) / 0.3f )) }}><span class="hd-sc-own">-1</span></div>}
				{credited >= 0f && credited < 1.2f && !falling && <div class="hd-won" style={{ Top = 126f - Motion.Slide( credited / 0.25f, 26f ), Scale = Motion.Pop( credited - 0.05f, 0.6f ), Opacity = Motion.Fade( credited * 10f ) * (1f - Motion.Fade( (credited - 0.9f) / 0.3f )) }}><span class="hd-won-text">+1</span></div>}
				{falling && won > 0 && <div class="hd-won" style={{ Opacity = Motion.Fade( (party.Since - 0.3f) * 6f ) * Motion.Fade( (party.Falls - 0.3f - party.Since) * 4f ) }}><span class="hd-won-text">+{won}</span></div>}
			</div>;
	}

	/// <summary>A seat's shape in its colour, as a sticker of the given size at its parent's corner; burnt: scorched by a blast.</summary>
	Element Chip( int k, float size, bool dark, bool burnt = false, bool flat = false )
	{
		var party = Scene.First<Party>();
		float tall = flat ? size * 0.36f : size, top = (size - tall) * 0.7f;
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim0 + k % 4 )} style={{ Left = size * 0.05f, Top = top + size * 0.05f, Width = size, Height = tall, Tint = Ui.Hex( "#0b0a14" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim0 + k % 4 )} style={{ Left = 0f, Top = top, Width = size, Height = tall, Tint = dark ? Ui.Hex( "#15102b" ) : Ui.Hex( "#fff4dc" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Mark0 + k % 4 )} style={{ Left = 0f, Top = top, Width = size, Height = tall, Tint = burnt ? Charred( party.Tint[k] ) : Paint( party.Tint[k] ) }} />
				{burnt && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Scorch )} style={{ Left = size * 0.18f, Top = size * 0.18f, Width = size * 0.64f, Height = size * 0.64f, Tint = Ui.Hex( "#0b0a14" ) }} />}
				{flat && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim1 )} style={{ Left = size * 0.28f, Top = top + tall * 0.3f, Width = size * 0.44f, Height = tall * 0.4f, Tint = Ui.Hex( "#0b0a14" ), Opacity = 0.6f }} />}
			</>;
	}

	/// <summary>Who blew up whom, on a tape at the right edge: the bomb's owner, a bomb, the one it took; the ceiling is an arrow down.</summary>
	Element Feed( int i )
	{
		int who = FeedWho[i], by = FeedBy[i];
		bool pair = by >= 0, tag = Tagging, low = tag && !Lit, pin = Pinning, ball = pin && by != Drain;
		float since = Now - FeedAt[i], come = since / 0.22f, gone = Motion.In( (since - FeedHold) / 0.25f ), wide = pair ? 216f : 152f;
		return
			<div class="hd-feed" style={{ Left = Wide - 44f - wide + Motion.Slide( come, 300f ) + (Motion.Still() ? 0f : 300f * gone), Top = FeedTop + FeedPitch * i, Width = wide, Opacity = Motion.Fade( come * 3f ) * (1f - gone) }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = low ? -2f : 7f, Top = low ? -2f : 7f, Width = low ? wide + 4f : wide, Height = low ? 68f : 64f, Tint = low ? Ember() : tag ? Red() : Ui.Hex( "#e840c2" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 0f, Top = 0f, Width = wide, Height = 64f, Tint = low ? Pitch() : Ui.Hex( "#fff4dc" ) }} />
				{pair && <div class="hd-feed-chip" style={{ Left = 14f }}><Chip k={by} size={52f} dark={true} /></div>}
				{!ball && <img class="hd-img" src={Kit} uv={UiKit.At( tag ? UiKit.Boost : pin ? UiKit.Drain : by == Ceiling ? UiKit.Drop : UiKit.Bomb )} style={{ Left = pair ? 80f : 16f, Top = 9f, Width = 46f, Height = 46f, Tint = low ? Ui.Hex( "#ffc208" ) : tag ? Red() : Ui.Hex( "#15102b" ), Scale = Motion.Pop( since - 0.12f, 0.35f ) }} />}
				{ball && <Ball left={pair ? 75f : 11f} top={4f} box={56f} grown={Motion.Pop( since - 0.12f, 0.35f )} />}
				<div class="hd-feed-chip" style={{ Left = pair ? 142f : 78f, Scale = Motion.Pop( since - 0.18f, 0.25f ) }}>
					{tag && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Spike )} style={{ Left = -12f, Top = -12f, Width = 76f, Height = 76f, Tint = Red() }} />}
					<Chip k={who} size={52f} dark={true} burnt={!tag && !pin} flat={pin} />
				</div>
			</div>;
	}

	/// <summary>One spark of the tag's zap on its way from the old it's button to the new one's: i = 0 the head, the rest its tail.</summary>
	Element Spark( int i )
	{
		var from = Place( Tagger ); var to = Place( It );
		float t = (Now - ZapAt) / ZapSeconds - 0.13f * i, u = clamp( t, 0f, 1f ), e = u * u * (3f - 2f * u), size = 64f - 9f * i;
		return <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Boost )} style={{ Left = mix( from.x, to.x, e ) + 48f - size * 0.5f, Top = mix( from.y, to.y, e ) + 46f - size * 0.5f - 110f * sin( 3.1416f * e ), Width = size, Height = size, Tint = i == 0 ? Ui.Hex( "#fff4dc" ) : i == 1 ? Ui.Hex( "#ffc208" ) : Red(), Opacity = t <= 0f || t >= 1.05f ? 0f : 1f - 0.2f * i }} />;
	}

	/// <summary>The tag on the row of buttons: sparks from who was it to who is now, and a burst where they land.</summary>
	Element Zap()
	{
		var to = Place( It );
		float after = (Now - ZapAt - ZapSeconds) / 0.4f;
		return
			<>
				{for ( int i = 3; i >= 0; i-- ) <Spark i={i} />}
				{after > 0f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Spike )} style={{ Left = to.x - 72f, Top = to.y - 74f, Width = 240f, Height = 240f, Tint = Ui.Hex( "#fff4dc" ), Scale = 0.5f + 0.7f * Motion.Out( after ), Opacity = 0.9f * (1f - Motion.Fade( after )) }} />}
			</>;
	}

	/// <summary>The human is it: the screen's edges throb red with its heart, in halftone.</summary>
	Element Dread()
	{
		float thump = Motion.Still() ? 0.5f : Motion.Heart( Pound ), glow = 0.18f + 0.5f * thump, cell = 210f;
		var dots = UiKit.At( UiKit.Halftone );
		var right = new Vector4( dots.x, dots.y, -dots.z, dots.w ); var left = new Vector4( dots.x, dots.w, -dots.z, dots.y );
		return
			<>
				{for ( int i = 0; i * cell < Wide; i++ ) <img class="hd-img" src={Kit} uv={dots} style={{ Left = i * cell, Top = 0f, Width = cell, Height = cell, Tint = Red(), Opacity = glow }} />}
				{for ( int i = 0; i * cell < Wide; i++ ) <img class="hd-img" src={Kit} uv={Upward( dots )} style={{ Left = i * cell, Top = 1080f - cell, Width = cell, Height = cell, Tint = Red(), Opacity = glow }} />}
				{for ( int i = 0; i * cell < 1080f; i++ ) <img class="hd-img" src={Kit} uv={left} style={{ Left = 0f, Top = i * cell, Width = cell, Height = cell, Tint = Red(), Opacity = glow }} />}
				{for ( int i = 0; i * cell < 1080f; i++ ) <img class="hd-img" src={Kit} uv={right} style={{ Left = Wide - cell, Top = i * cell, Width = cell, Height = cell, Tint = Red(), Opacity = glow }} />}
			</>;
	}

	/// <summary>It is near the human in the dark: its red burst shows at the screen's edge on the side it is on.</summary>
	Element Whiff()
	{
		float thump = Motion.Still() ? 0.5f : Motion.Heart( Pound ), size = 300f;
		return <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Spike )} style={{ Left = Scent.x - size * 0.5f, Top = Scent.y - size * 0.5f, Width = size, Height = size, Tint = Red(), Opacity = (0.2f + 0.4f * Scent.z) * (0.7f + 0.3f * thump), Scale = 0.75f + 0.25f * Scent.z + 0.06f * thump }} />;
	}

	Element Rung( int k )
	{
		var party = Scene.First<Party>();
		int rank = (int)party.Finale[k].x, value = Counted( Show - Crown - CountsAt( rank ), 0.55f, Final[k] );
		float landed = Show - party.Finale[k].y, crowned = Show - Crown, counts = crowned - CountsAt( rank );
		float come = (Show - 0.45f - 0.06f * (Cast - 1 - rank)) / 0.25f, open = Ease( counts / 0.22f ), found = Ease( (crowned - HeadlineHold) / 0.2f );
		bool on = landed >= 0f, human = k == 0 && party.Bot[0] == 0, mine = human && crowned >= HeadlineHold, medal = rank <= 2 && counts >= 0f;
		float wide = 168f + 104f * open, left = LadderLeft + Motion.Slide( come, -360f ) + 0.7f * Motion.Shake( landed - 0.08f ) + (mine ? 18f * found : 0f) - 420f * Away;
		return
			<div class="hd-rung" style={{ Left = left, Top = RungTop( rank ), Opacity = Motion.Fade( come * 3f ) * (1f - Away), Scale = mine ? Motion.Pop( crowned - HeadlineHold, 0.12f ) : 1f }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 6f, Top = 6f, Width = wide, Height = 64f, Tint = mine ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#e840c2" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = wide, Height = 64f, Tint = mine ? Ui.Hex( "#fff4dc" ) : Ui.Hex( "#15102b" ) }} />
				{on && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = wide, Height = 64f, Tint = Paint( party.Tint[k] ), Opacity = Motion.Still() ? 0f : 1f - Motion.Out( landed / 0.55f ) }} />}
				<div class="hd-lamp" style={{ BackgroundColor = medal ? (rank == 1 ? Ui.Hex( "#d3dbe8" ) : Ui.Hex( "#e58a4b" )) : Ui.Hex( "#15102b" ), BorderColor = mine ? Ui.Hex( "#15102b" ) : Ui.Hex( "#fff4dc" ), Scale = Motion.Pop( counts, medal ? 0.45f : 0f ) }}>
					<span class={medal ? "hd-lamp-text hd-ink" : "hd-lamp-text"}>{rank + 1}</span>
				</div>
				{on && <div class="hd-chip" style={{ Scale = Motion.Slam( landed / 0.16f ) * Motion.Pop( landed - 0.14f, 0.3f ), Opacity = Motion.Fade( landed * 14f ) }}>
					{human && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -13f, Top = -13f, Width = 86f, Height = 86f, Tint = mine ? Ui.Hex( "#e840c2" ) : Ui.Hex( "#fff4dc" ), Scale = mine ? 1.08f + Motion.Bob( Now * 1.2f, 0.08f ) : 1f }} />}
					<Chip k={k} size={60f} dark={mine} />
				</div>}
				{counts >= 0f && <div class="hd-tally" style={{ Opacity = open, Scale = Motion.Pop( counts - 0.55f, 0.3f ) }}><span class={mine ? "hd-tally-text hd-ink" : "hd-tally-text"}>{value}</span></div>}
			</div>;
	}

	Element Card()
	{
		float crowned = Show - Crown, come = (Show - 0.45f - 0.06f * (Cast - 1)) / 0.25f, worn = Ease( (crowned - 0.12f) / 0.2f );
		bool won = crowned >= 0f;
		int value = Counted( crowned - 0.15f, CountSeconds, Final[Champ] );
		var party = Scene.First<Party>();
		return
			<div class="hd-card" style={{ Left = LadderLeft + Motion.Slide( come, -420f ) + Motion.Shake( crowned - 0.08f ) - 480f * Away, Top = LadderTop, Opacity = Motion.Fade( come * 3f ) * (1f - Away) }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 8f, Top = 8f, Width = 336f, Height = CardTall, Tint = won ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#e840c2" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 336f, Height = CardTall, Tint = Ui.Hex( "#15102b" ) }} />
				{won && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 336f, Height = CardTall, Tint = Paint( party.Tint[Champ] ), Opacity = Motion.Still() ? 0f : 1f - Motion.Out( crowned / 0.8f ) }} />}
				<div class="hd-lamp hd-lamp-one" style={{ BackgroundColor = won ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#15102b" ), Scale = Motion.Pop( crowned - 0.1f, 0.5f ) }}>
					<span class={won ? "hd-lamp-text hd-ink" : "hd-lamp-text"}>1</span>
				</div>
				{won && <div class="hd-chip hd-chip-big" style={{ Scale = Motion.Slam( crowned / 0.18f ) * Motion.Pop( crowned - 0.16f, 0.3f ), Opacity = Motion.Fade( crowned * 14f ) }}>
					<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -18f, Top = -18f, Width = 132f, Height = 132f, Tint = Ui.Hex( "#e840c2" ), Scale = 1.04f + Motion.Bob( Now * 1.4f, 0.06f ) }} />
					<Chip k={Champ} size={96f} dark={false} />
				</div>}
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Crown )} style={{ Left = 118f, Top = mix( 36f, -34f, worn ), Width = 52f, Height = 52f, Tint = won ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#3a3070" ), Scale = Motion.Pop( crowned - 0.3f, 0.6f ) }} />
				{won && <div class="hd-total" style={{ Scale = Motion.Pop( crowned - 0.15f - CountSeconds, 0.4f ), Opacity = Motion.Fade( (crowned - 0.1f) * 10f ) }}><span class="hd-total-text">{value}</span></div>}
			</div>;
	}

	Element Headline()
	{
		var party = Scene.First<Party>();
		float h = Show - Crown, come = h / 0.16f, small = Ease( (h - HeadlineHold) / 0.4f ), drop = (h - 0.14f) / 0.22f;
		bool you = Champ == 0 && party.Bot[0] == 0;
		return
			<div class="hd-head" style={{ Left = Wide * 0.5f - 380f, Top = mix( 764f, 912f, small ) + 320f * Away, Scale = Motion.Slam( come ) * Motion.Pop( h - 0.16f, 0.1f ) * mix( 1f, 0.44f, small ), Opacity = Motion.Fade( come * 2f ) * (1f - Away) }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 14f, Top = 14f, Width = 760f, Height = 180f, Tint = Champ == 4 ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#e840c2" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 0f, Top = 0f, Width = 760f, Height = 180f, Tint = Paint( party.Tint[Champ] ) }} />
				<div class="hd-chip hd-chip-head" style={{ Scale = Motion.Pop( h - 0.2f, 0.35f ) }}>
					<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -28f, Top = -28f, Width = 176f, Height = 176f, Tint = Ui.Hex( "#fff4dc" ), Scale = 1.04f + Motion.Bob( Now * 1.4f, 0.06f ) }} />
					<Chip k={Champ} size={120f} dark={true} />
					<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Crown )} style={{ Left = 33f, Top = -52f + Motion.Slide( drop, -120f ), Width = 62f, Height = 62f, Tint = Ui.Hex( "#15102b" ), Opacity = Motion.Fade( drop * 4f ) }} />
					<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Crown )} style={{ Left = 29f, Top = -56f + Motion.Slide( drop, -120f ), Width = 62f, Height = 62f, Tint = Ui.Hex( "#ffc208" ), Opacity = Motion.Fade( drop * 4f ) }} />
				</div>
				<div class="hd-head-word" style={{ Scale = 2.3f }}>
					{you && <span class="hd-head-text">YOU WIN</span>}
					{!you && <span class="hd-head-text">WINNER</span>}
				</div>
			</div>;
	}

	Element Recall()
	{
		float since = Show - Crown - Party.FinaleSkip, span = Party.FinaleHold - Party.FinaleSkip, left = clamp( 1f - since / span, 0f, 1f );
		bool last = left * span <= 3f;
		return
			<div class="hd-timer" style={{ Left = Wide * 0.5f - 330f, Top = 44f + Motion.Slide( since / 0.3f, -120f ) - 120f * Away, Opacity = Motion.Fade( since * 8f ) }}>
				<div class="hd-timer-fill" style={{ Width = 644f * left, BackgroundColor = last && fract( Now * 3f ) < 0.5f ? Ui.Hex( "#ff4236" ) : Ui.Hex( "#ffc208" ) }} />
			</div>;
	}

	Element Finale()
	{
		var party = Scene.First<Party>();
		return
			<>
				{for ( int k = 0; k < Cast; k++ ) { if ( k != Champ ) <Rung k={k} /> }}
				<Card />
				{Show >= Crown + Party.FinaleSkip && <Recall />}
				{Show >= Crown && <Headline />}
			</>;
	}

	/// <summary>Over a piece waiting in the streets: an arrow down onto it, bigger and warmer the more it is worth, faint while the human already carries one.</summary>
	Element Parcel( int i )
	{
		var at = Freight[i];
		float size = 84f + 22f * at.z, top = at.y - size - 30f + Motion.Bob( Now + 0.4f * i, 9f ), seen = Homeward.z > 0.5f ? 0.3f : 1f;
		var tone = at.z < 1.5f ? Ui.Hex( "#fff3d6" ) : at.z < 2.5f ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#ff5cc0" );
		return
			<>
				{at.z > 0.5f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Drop )} style={{ Left = at.x - size * 0.5f + 5f, Top = top + 5f, Width = size, Height = size, Tint = Ui.Hex( "#0b0a14" ), Opacity = seen }} />}
				{at.z > 0.5f && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Drop )} style={{ Left = at.x - size * 0.5f, Top = top, Width = size, Height = size, Tint = tone, Opacity = seen }} />}
			</>;
	}

	/// <summary>Over the human's own pad while they carry: an arrow down onto it in their colour.</summary>
	Element Homing()
	{
		var party = Scene.First<Party>();
		float top = Homeward.y - 150f + Motion.Bob( Now, 12f );
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Drop )} style={{ Left = Homeward.x - 55f, Top = top + 6f, Width = 120f, Height = 120f, Tint = Ui.Hex( "#0b0a14" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Drop )} style={{ Left = Homeward.x - 60f, Top = top, Width = 120f, Height = 120f, Tint = Paint( party.Tint[0] ) }} />
			</>;
	}

	/// <summary>Beside the human's button over the skyline: the burst in a ring of bulbs that fills as it comes ready, and what hangs on the hook with what it is worth; the panel flashes red while another helicopter is about to touch theirs.</summary>
	Element Rig()
	{
		var party = Scene.First<Party>();
		var at = Place( 0 );
		bool full = Thrust >= 1f, alarm = Close && (Motion.Still() || fract( Now * 5f ) < 0.5f), laden = Slung != 0;
		float since = Now - ThrustAt, hung = Now - SlungAt;
		return
			<div class={alarm ? "hd-rig hd-rig-peril" : "hd-rig"} style={{ Left = at.x - 268f, Top = at.y - 8f, Scale = Motion.Pop( since, full ? 0.06f : 0.12f ) }}>
				{for ( int i = 0; i < Ringed; i++ ) <div class="hd-bulb" style={{ Left = 53f + 46f * sin( i * 0.5236f ), Top = 53f - 46f * cos( i * 0.5236f ), BackgroundColor = i + 0.5f > Thrust * Ringed ? Ui.Hex( "#3a3070" ) : full ? Paint( party.Tint[0] ) : Ui.Hex( "#fff4dc" ) }} />}
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Boost )} style={{ Left = 31f, Top = 31f, Width = 60f, Height = 60f, Tint = Ui.Hex( "#0b0a14" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Boost )} style={{ Left = 28f, Top = 27f, Width = 60f, Height = 60f, Tint = full ? Paint( party.Tint[0] ) : Ui.Hex( "#6f6a8c" ), Scale = Motion.Pop( since, full ? 0.4f : 0f ) }} />
				<div class={laden ? "hd-rig-hook hd-rig-hook-full" : "hd-rig-hook"} style={{ Scale = Motion.Pop( hung, 0.3f ) }}>
					{laden && <span class="hd-rig-name">{Loads[Slung - 1]}</span>}
					{laden && <span class={SlungWorth >= 3 ? "hd-rig-worth hd-pink" : SlungWorth == 2 ? "hd-rig-worth hd-gold" : "hd-rig-worth"}>+{SlungWorth}</span>}
				</div>
			</div>;
	}

	/// <summary>The skyline's news on a tape at the right edge: two seats that crashed, a burst between them; or a seat and what it brought home.</summary>
	Element Wire( int i )
	{
		var party = Scene.First<Party>();
		int who = FeedWho[i], by = FeedBy[i];
		bool pair = by >= 0;
		float since = Now - FeedAt[i], come = since / 0.22f, gone = Motion.In( (since - FeedHold) / 0.25f ), wide = pair ? 216f : 152f;
		return
			<div class="hd-feed" style={{ Left = Wide - 44f - wide + Motion.Slide( come, 300f ) + (Motion.Still() ? 0f : 300f * gone), Top = FeedTop + FeedPitch * i, Width = wide, Opacity = Motion.Fade( come * 3f ) * (1f - gone) }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 7f, Top = 7f, Width = wide, Height = 64f, Tint = pair ? Red() : Paint( party.Tint[who] ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 0f, Top = 0f, Width = wide, Height = 64f, Tint = Ui.Hex( "#fff4dc" ) }} />
				{pair && <div class="hd-feed-chip" style={{ Left = 14f }}><Chip k={by} size={52f} dark={true} burnt={true} /></div>}
				{pair && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Spike )} style={{ Left = 76f, Top = 5f, Width = 54f, Height = 54f, Tint = Red(), Scale = Motion.Pop( since - 0.12f, 0.35f ) }} />}
				<div class="hd-feed-chip" style={{ Left = pair ? 142f : 14f, Scale = Motion.Pop( since - 0.18f, 0.25f ) }}><Chip k={who} size={52f} dark={true} burnt={pair} /></div>
				{!pair && <div class="hd-feed-worth" style={{ Left = 76f, Scale = Motion.Pop( since - 0.12f, 0.35f ) }}><span class="hd-feed-worth-text">+{FeedArm[i]}</span></div>}
			</div>;
	}

	/// <summary>The human's place in the race, large, in a panel that is the lift's twin; under it a chequered flag and the lap they are on.</summary>
	Element Standings()
	{
		float since = Now - StandingAt, lapped = Now - LapAt;
		return
			<div class="hd-place" style={{ Left = Wide - 230f, Top = 36f, Scale = Motion.Pop( since, Gained ? 0.12f : 0.05f ) }}>
				<div class="hd-place-word" style={{ Scale = 1.25f * Motion.Pop( since, Gained ? 0.4f : 0.2f ) }}><span class={Standing == 0 ? "hd-place-text hd-gold" : Standing == 1 ? "hd-place-text hd-silver" : Standing == 2 ? "hd-place-text hd-bronze" : "hd-place-text"}>{Places[Standing]}</span></div>
				<div class="hd-lap" style={{ Scale = Motion.Pop( lapped, 0.3f ) }}>
					<div class="hd-flag">
						{for ( int i = 0; i < 6; i++ ) <div class="hd-flag-cell" style={{ Left = (i % 2 * 2 + i / 2 % 2) * 11f, Top = i / 2 * 11f }} />}
					</div>
					<span class="hd-lap-text">{LapOn}/{RaceTable.Laps}</span>
				</div>
			</div>;
	}

	/// <summary>The slot of the item the human holds: its three pictures flick past while the box's roulette runs, and the one it stops on stands bright.</summary>
	Element Pocket()
	{
		bool full = Pocketed != Race.NoItem, rolling = full && Now < RollsUntil;
		int shown = rolling ? 1 + Chase( Now, 11f ) % 3 : Pocketed;
		float flick = rolling ? fract( Now * 11f ) : 1f;
		return
			<div class={full && !rolling ? "hd-item hd-item-full" : "hd-item"} style={{ Left = Wide - 191f, Top = 258f, Scale = rolling ? 1f : Motion.Pop( full ? Now - RollsUntil : Now - SpentAt, full ? 0.4f : 0.15f ) }}>
				{shown != Race.NoItem && <img class="hd-item-icon" src={Kit} uv={UiKit.At( ItemGlyph( shown ) )} style={{ Tint = rolling ? Ui.Hex( "#8f8ab0" ) : ItemTone( shown ), TranslateY = Motion.Slide( flick * 1.6f, -34f ), Opacity = rolling ? Motion.Fade( flick * 4f ) : 1f }} />}
			</div>;
	}

	/// <summary>The start: three lamps come on red, a beat apart, and go green with GO.</summary>
	Element Signal()
	{
		bool counting = Lamps >= 0f;
		float gone = Now - GoneAt, beat = Race.Lights / 3f, away = counting ? 0f : Motion.In( (gone - 0.75f) / 0.25f );
		int lit = counting ? 1 + (int)(Lamps / beat) : 0;
		return
			<>
				<div class="hd-signal" style={{ Left = Wide * 0.5f - 209f, Top = 236f, Opacity = (counting ? Motion.Fade( Lamps * 8f ) : 1f) * (1f - away), Scale = counting ? Motion.Pop( Lamps - (lit - 1) * beat, 0.05f ) : Motion.Pop( gone, 0.1f ) }}>
					{for ( int i = 0; i < 3; i++ ) <div class="hd-signal-lamp" style={{ Left = 27f + 126f * i, BackgroundColor = !counting ? Ui.Hex( "#3df07a" ) : i < lit ? Red() : Ui.Hex( "#3a1512" ), Scale = counting && i == lit - 1 ? Motion.Pop( Lamps - i * beat, 0.3f ) : 1f }} />}
				</div>
				{!counting && <div class="hd-go" style={{ Left = Wide * 0.5f - 200f, Top = 452f, Scale = 3.4f * Motion.Slam( gone / 0.14f ) * Motion.Pop( gone - 0.14f, 0.15f ), Opacity = Motion.Fade( gone * 10f ) * (1f - away) }}><span class="hd-go-text">GO</span></div>}
			</>;
	}

	/// <summary>The human's last lap begins: called on a yellow tape under the round's bar.</summary>
	Element Lastlap()
	{
		float since = Now - LapAt, come = since / 0.14f, go = Motion.In( (since - 1.6f) / 0.2f ), shown = Motion.Fade( come * 2f ) * (1f - go);
		float away = Motion.Still() ? 0f : 260f * go, grow = Motion.Slam( come );
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - 250f + away, Top = 204f, Width = 520f, Height = 118f, Tint = Ui.Hex( "#e840c2" ), Opacity = shown, Scale = grow }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - 260f + away, Top = 194f, Width = 520f, Height = 118f, Tint = Ui.Hex( "#ffc208" ), Opacity = shown, Scale = grow }} />
				<div class="hd-slam" style={{ Left = Wide * 0.5f - 440f + away, Top = 221f, Opacity = shown, Scale = 1.3f * grow }}><span class="hd-slam-text">FINAL LAP</span></div>
			</>;
	}

	/// <summary>The human faces back down the road: a red tape that blinks.</summary>
	Element Wrongway()
	{
		float since = Now - AstrayAt, shown = Motion.Fade( since * 10f ) * (Motion.Still() || fract( since * 2.2f ) < 0.62f ? 1f : 0.3f), grow = Motion.Pop( since, 0.12f );
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - 280f, Top = 264f, Width = 580f, Height = 124f, Tint = Ui.Hex( "#15102b" ), Opacity = shown, Scale = grow }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - 290f, Top = 254f, Width = 580f, Height = 124f, Tint = Red(), Opacity = shown, Scale = grow }} />
				<div class="hd-slam" style={{ Left = Wide * 0.5f - 440f, Top = 284f, Opacity = shown, Scale = 1.3f * grow }}><span class="hd-slam-text hd-cream">WRONG WAY</span></div>
			</>;
	}

	/// <summary>The human is home: the flag's word slams in on the storey's red, and the place they took stands under it.</summary>
	Element Home()
	{
		float since = Now - HomeAt, come = since / 0.14f, grow = Motion.Slam( come ), shown = Motion.Fade( come * 2f ), placed = since - 0.45f;
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - 306f, Top = 232f, Width = 640f, Height = 150f, Tint = Ui.Hex( "#e840c2" ), Opacity = shown, Scale = grow }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - 320f, Top = 218f, Width = 640f, Height = 150f, Tint = Accent( Party.Race ), Opacity = shown, Scale = grow }} />
				<div class="hd-slam" style={{ Left = Wide * 0.5f - 440f, Top = 261f, Opacity = shown, Scale = 1.7f * grow }}><span class="hd-slam-text">FINISH</span></div>
				{placed > 0f && <div class="hd-go" style={{ Left = Wide * 0.5f - 200f, Top = 470f, Scale = 3.2f * Motion.Slam( placed / 0.14f ) * Motion.Pop( placed - 0.14f, 0.2f ), Opacity = Motion.Fade( placed * 10f ) }}><span class={HomeAs == 0 ? "hd-go-text hd-gold" : HomeAs == 1 ? "hd-go-text hd-silver" : HomeAs == 2 ? "hd-go-text hd-bronze" : "hd-go-text hd-cream"}>{Places[HomeAs]}</span></div>}
			</>;
	}

	/// <summary>A seat's button on the dirt track: the leader's metres, in gold, or how far behind the leader it is.</summary>
	Element Behind( int k )
	{
		bool first = Order[k] == 0 || !Flagged;
		int along = (int)max( Metres[k], 0f ), gap = (int)floor( max( Front - Metres[k], 0f ) + 0.5f );
		return
			<div class="hd-score hd-score-wide" style={{ Scale = k == 0 ? Motion.Pop( Now - StandingAt, 0.25f ) : 1f }}>
				{first && <span class="hd-score-text hd-gold">{along}M</span>}
				{!first && <span class="hd-score-text">-{gap}</span>}
			</div>;
	}

	/// <summary>The human's engine and boot over their button: a flame and eight cells that fill from yellow to red, shaking and blinking near the stall, dark under steam while stalled, blue through a cooler; and under them the bar of how high the front wheel stands, with a tick where it balances.</summary>
	Element Gauge()
	{
		var party = Scene.First<Party>();
		int lit = Seized ? 0 : clamp( (int)ceil( Warmth * Cells - 0.05f ), 0, Cells );
		bool hot = !Seized && Warmth >= 0.75f, blink = hot && (Motion.Still() || fract( Now * 6f ) < 0.5f), cold = Now - ChilledAt < 0.35f, up = Boot > Moto.Risk / Moto.FlipMine, ready = Boot >= 0.75f * Moto.Balance / Moto.FlipMine, over = Boot > Moto.Balance / Moto.FlipMine;
		float shake = hot && !Motion.Still() ? 4f * (Warmth - 0.75f) / 0.25f * sin( Now * 61f ) : 0f, steamed = Now - SeizedAt;
		return
			<div class={cold ? "hd-mx hd-mx-cold" : hot || Seized ? "hd-mx hd-mx-hot" : "hd-mx"} style={{ TranslateX = shake, Scale = Motion.Pop( Now - ChilledAt, 0.3f ) * Motion.Pop( steamed, 0.3f ) }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Flame )} style={{ Left = 8f, Top = 5f, Width = 26f, Height = 26f, Tint = cold ? Ui.Hex( "#33e6db" ) : Seized ? Ui.Hex( "#6f6a8c" ) : blink ? Red() : Ui.Hex( "#ffc208" ), Scale = hot ? Motion.Pop( fract( Now * 3f ) / 3f, 0.25f ) : 1f }} />
				{for ( int i = 0; i < Cells; i++ ) <div class="hd-mx-cell" style={{ Left = 40f + 14f * i, BackgroundColor = cold ? Ui.Hex( "#33e6db" ) : i >= lit ? Ui.Hex( "#3a3070" ) : blink ? Red() : Heat( i ) }} />}
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Chevron )} style={{ Left = 8f, Top = 34f, Width = 26f, Height = 26f, Tint = over ? Red() : ready ? Paint( party.Tint[0] ) : up ? Ui.Hex( "#fff4dc" ) : Ui.Hex( "#6f6a8c" ), Scale = Motion.Pop( Now - BootAt, 0.3f ) }} />
				<div class="hd-mx-bar"><div class="hd-mx-fill" style={{ Width = 106f * Boot, BackgroundColor = over ? Red() : ready ? Paint( party.Tint[0] ) : Ui.Hex( "#8f8ab0" ) }} /><div class="hd-mx-tick" style={{ Left = 2f + 106f * Moto.Balance / Moto.FlipMine }} /></div>
				{Seized && <>{for ( int i = 0; i < 3; i++ ) <Steam i={i} since={steamed} />}</>}
			</div>;
	}

	/// <summary>A puff of the steam over a stalled engine's gauge, rising and thinning.</summary>
	Element Steam( int i, float since )
	{
		float p = Motion.Still() ? 0.3f + 0.2f * i : fract( since * 0.9f + i * 0.34f ), size = 24f + 26f * p;
		return <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Rim1 )} style={{ Left = 52f + 34f * i + 7f * sin( since * 5f + i * 2f ) - size * 0.5f, Top = -6f - 40f * p - size * 0.5f, Width = size, Height = size, Tint = Ui.Hex( "#fff4dc" ), Opacity = 0.95f * (1f - p) * Motion.Fade( since * 6f ) }} />;
	}

	/// <summary>The human's place on the dirt track, large, in a panel that is the lift's twin; under it the metres they have ridden.</summary>
	Element Placing()
	{
		float since = Now - StandingAt;
		int along = (int)max( Metres[0], 0f );
		return
			<div class="hd-place" style={{ Left = Wide - 230f, Top = 36f, Scale = Motion.Pop( since, Gained ? 0.12f : 0.05f ) }}>
				<div class="hd-place-word" style={{ Scale = 1.25f * Motion.Pop( since, Gained ? 0.4f : 0.2f ) }}><span class={Standing == 0 ? "hd-place-text hd-gold" : Standing == 1 ? "hd-place-text hd-silver" : Standing == 2 ? "hd-place-text hd-bronze" : "hd-place-text"}>{Places[Standing]}</span></div>
				<div class="hd-lap"><span class="hd-lap-text">{along}M</span></div>
			</div>;
	}

	/// <summary>A seat's sticker on the line of the course, where it rides between the last and the leader; the human's is the larger, on a light rim.</summary>
	Element Rider( int k )
	{
		var party = Scene.First<Party>();
		bool mine = k == 0 && party.Bot[0] == 0;
		float size = mine ? 46f : 30f, at = 1f - clamp( (Front - Metres[k]) / MotoTable.Span, 0f, 1f );
		return <div class="hd-mx-mark" style={{ Left = Wide * 0.5f - 312f + 624f * at - size * 0.5f, Top = 99f - size * 0.5f, Scale = mine ? Motion.Pop( Now - StandingAt, 0.3f ) : 1f }}><Chip k={k} size={size} dark={!mine} /></div>;
	}

	/// <summary>The stretch of course the picture holds as a line under the round's bar, its leader's end notched, with every seat's sticker on it.</summary>
	Element Stretch()
	{
		var party = Scene.First<Party>();
		return
			<>
				<div class="hd-mx-line" style={{ Left = Wide * 0.5f - 330f }} />
				<div class="hd-mx-end" style={{ Left = Wide * 0.5f + 324f }} />
				{for ( int k = Party.Max - 1; k >= 0; k-- ) { if ( k < party.Players ) <Rider k={k} /> }}
			</>;
	}

	/// <summary>A word of the dirt track slams in on a tape: 0 the wall, on red, shaking; 1 the lead taken, on gold; 2 the lead lost, on red; 3 a clean landing, on gold beside the place.</summary>
	Element Shout( int word, float since )
	{
		bool small = word == 3, bad = word == 0 || word == 2;
		float come = since / 0.1f, go = Motion.In( (since - (small ? 0.6f : 0.75f)) / 0.2f ), shown = Motion.Fade( come * 2f ) * (1f - go), grow = Motion.Slam( come ) * Motion.Pop( since - 0.1f, 0.12f );
		float jolt = word == 0 ? Motion.Shake( since - 0.08f ) : 0f, half = word == 0 ? 210f : 250f;
		return
			<>
				{!small && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - half + 10f + jolt, Top = 264f, Width = half * 2f, Height = 124f, Tint = bad ? Ui.Hex( "#15102b" ) : Ui.Hex( "#e840c2" ), Opacity = shown, Scale = grow }} />}
				{!small && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - half + jolt, Top = 254f, Width = half * 2f, Height = 124f, Tint = bad ? Red() : Ui.Hex( "#ffc208" ), Opacity = shown, Scale = grow }} />}
				{word == 0 && <div class="hd-slam" style={{ Left = Wide * 0.5f - 440f + jolt, Top = 284f, Opacity = shown, Scale = 1.5f * grow }}><span class="hd-slam-text hd-cream">WALLED!</span></div>}
				{word == 1 && <div class="hd-slam" style={{ Left = Wide * 0.5f - 440f, Top = 284f, Opacity = shown, Scale = 1.4f * grow }}><span class="hd-slam-text">IN THE LEAD</span></div>}
				{word == 2 && <div class="hd-slam" style={{ Left = Wide * 0.5f - 440f, Top = 284f, Opacity = shown, Scale = 1.4f * grow }}><span class="hd-slam-text hd-cream">OVERTAKEN</span></div>}
				{small && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide - 240f, Top = 258f, Width = 210f, Height = 60f, Tint = Ui.Hex( "#e840c2" ), Opacity = shown, Scale = grow }} />}
				{small && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide - 246f, Top = 252f, Width = 210f, Height = 60f, Tint = Ui.Hex( "#ffc208" ), Opacity = shown, Scale = grow }} />}
				{small && <div class="hd-flawless" style={{ Left = Wide - 246f, Top = 252f, Opacity = shown, Scale = grow }}><span class="hd-flawless-text">PERFECT</span></div>}
			</>;
	}

	/// <summary>How far down the lava floor's glass a height stands (0 its top, 154 its foot).</summary>
	float Sounded( float high ) => 154f * (1f - clamp( high / max( Sounding, 1f ), 0f, 1f ));

	/// <summary>The lava, in a panel that is the lift's twin: a glass with the lava rising in it and the stretch it will fill next dim above it, a cream bar at the pile's top, the human's sticker at the height they stand; beside it how many still stand over a dot a seat. Red and beating while the lava is within a layer of the human's feet.</summary>
	Element Kiln()
	{
		var party = Scene.First<Party>();
		float fill = 154f - Sounded( max( Magma, 0f ) ), soon = max( 154f - Sounded( max( MagmaSoon, 0f ) ) - fill, 0f ), since = Now - UprightAt;
		bool mine = party.Bot[0] == 0 && FellAs[0] == 0 && (TestLava || party.State[0] == Party.Alive), blink = Singed && (Motion.Still() || fract( Now * 4f ) < 0.5f);
		float beat = Singed && !Motion.Still() ? 1f + 0.035f * sin( Now * 25f ) : 1f;
		return
			<div class={Singed ? "hd-lv hd-lv-near" : "hd-lv"} style={{ Left = Wide - 230f, Top = 36f, Scale = beat * Motion.Pop( Now - EruptAt, 0.12f ) }}>
				<div class="hd-lv-tube" style={{ BorderColor = blink ? Red() : Ui.Hex( "#fff4dc" ) }}>
					<div class="hd-lv-soon" style={{ Top = 154f - fill - soon, Height = soon }} />
					<div class="hd-lv-fill" style={{ Top = 154f - fill, Height = fill }} />
				</div>
				<div class="hd-lv-peak" style={{ Top = 15f + Sounded( Summit ) }} />
				{mine && <div class="hd-lv-at" style={{ Top = 14f + Sounded( Perch ), BackgroundColor = Paint( party.Tint[0] ) }} />}
				{mine && <div class="hd-lv-me" style={{ Top = 1f + Sounded( Perch ), TranslateX = Singed ? Motion.Shake( fract( Now * 2f ) * 0.5f ) * 0.4f : 0f }}><Chip k={0} size={32f} dark={false} /></div>}
				<div class="hd-lv-count" style={{ Scale = Motion.Pop( since, 0.45f ) }}><span class="hd-place-text">{Upright}</span></div>
				{for ( int k = 0; k < party.Players; k++ ) <div class="hd-lv-pip" style={{ Left = 96f + (k % 4) * 21f, Top = 118f + (k / 4) * 22f, BackgroundColor = FellAs[k] == 0 ? Paint( party.Tint[k] ) : Ui.Hex( "#3a3070" ), Scale = FellAs[k] == Fallen && Fallen > 0 ? Motion.Pop( since, 0.6f ) : 1f }} />}
			</div>;
	}

	/// <summary>The lava starts: its word slams in on a tape, shaking.</summary>
	Element Erupt()
	{
		float since = Now - EruptAt, come = since / 0.1f, go = Motion.In( (since - 0.85f) / 0.2f ), shown = Motion.Fade( come * 2f ) * (1f - go), grow = Motion.Slam( come ) * Motion.Pop( since - 0.1f, 0.14f ), jolt = Motion.Shake( since - 0.08f );
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - 200f + jolt, Top = 264f, Width = 420f, Height = 124f, Tint = Red(), Opacity = shown, Scale = grow }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - 210f + jolt, Top = 254f, Width = 420f, Height = 124f, Tint = Ui.Hex( "#ffc208" ), Opacity = shown, Scale = grow }} />
				<div class="hd-slam" style={{ Left = Wide * 0.5f - 440f + jolt, Top = 284f, Opacity = shown, Scale = 1.6f * grow }}><span class="hd-slam-text">LAVA!</span></div>
			</>;
	}

	/// <summary>The round ends for the human on the lava floor: burned or squashed on a red tape, the last one up on a yellow one.</summary>
	Element Fate()
	{
		float since = Now - DoomAt, come = since / 0.1f, go = Motion.In( (since - 1.25f) / 0.2f ), shown = Motion.Fade( come * 2f ) * (1f - go), grow = Motion.Slam( come ) * Motion.Pop( since - 0.1f, 0.16f ), jolt = Doom == 3 ? 0f : Motion.Shake( since - 0.08f );
		float wide = Doom == 2 ? 620f : 500f;
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - wide * 0.5f + 10f + jolt, Top = 264f, Width = wide, Height = 124f, Tint = Doom == 3 ? Ui.Hex( "#e840c2" ) : Ui.Hex( "#15102b" ), Opacity = shown, Scale = grow }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - wide * 0.5f + jolt, Top = 254f, Width = wide, Height = 124f, Tint = Doom == 3 ? Ui.Hex( "#ffc208" ) : Red(), Opacity = shown, Scale = grow }} />
				{Doom == 1 && <div class="hd-slam" style={{ Left = Wide * 0.5f - 440f + jolt, Top = 284f, Opacity = shown, Scale = 1.5f * grow }}><span class="hd-slam-text hd-cream">BURNED</span></div>}
				{Doom == 2 && <div class="hd-slam" style={{ Left = Wide * 0.5f - 440f + jolt, Top = 284f, Opacity = shown, Scale = 1.5f * grow }}><span class="hd-slam-text hd-cream">SQUASHED</span></div>}
				{Doom == 3 && <div class="hd-slam" style={{ Left = Wide * 0.5f - 440f, Top = 284f, Opacity = shown, Scale = 1.5f * grow }}><span class="hd-slam-text">WINNER</span></div>}
			</>;
	}

	/// <summary>Who went out on the lava floor and how, on a tape at the right edge: a flame for the lava, an arrow down for a block; whoever shoved them in stands before it with a boot.</summary>
	Element Toll( int i )
	{
		int who = FeedWho[i], by = FeedBy[i];
		var party = Scene.First<Party>();
		bool pair = by >= 0, flat = FeedFlat[i] != 0, mine = party.Bot[0] == 0 && (who == 0 || by == 0);
		float since = Now - FeedAt[i], come = since / (mine ? 0.14f : 0.22f), gone = Motion.In( (since - FeedHold) / 0.25f ), wide = pair ? 264f : 152f, from = pair ? 128f : 16f;
		return
			<div class="hd-feed" style={{ Left = Wide - (mine ? 68f : 44f) - wide + Motion.Slide( come, 300f ) + (Motion.Still() ? 0f : 300f * gone) + (mine ? Motion.Shake( since - 0.12f ) : 0f), Top = 254f + FeedPitch * i, Width = wide, Opacity = Motion.Fade( come * 3f ) * (1f - gone), Scale = (mine ? 1.16f : 1f) * Motion.Pop( since - 0.1f, mine ? 0.4f : 0.2f ) }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 7f, Top = 7f, Width = wide, Height = 64f, Tint = Accent( Party.Lava ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 0f, Top = 0f, Width = wide, Height = 64f, Tint = Ui.Hex( "#fff4dc" ) }} />
				{pair && <div class="hd-feed-chip" style={{ Left = 14f }}><Chip k={by} size={52f} dark={true} /></div>}
				{pair && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Boot )} style={{ Left = 76f, Top = 11f, Width = 42f, Height = 42f, Tint = Ui.Hex( "#15102b" ), Scale = Motion.Pop( since - 0.1f, 0.35f ) }} />}
				<img class="hd-img" src={Kit} uv={UiKit.At( flat ? UiKit.Drop : UiKit.Flame )} style={{ Left = from, Top = 9f, Width = 46f, Height = 46f, Tint = flat ? Ui.Hex( "#15102b" ) : Red(), Scale = Motion.Pop( since - 0.14f, 0.4f ) }} />
				<div class="hd-feed-chip" style={{ Left = from + 62f, Scale = Motion.Pop( since - 0.18f, 0.25f ) }}><Chip k={who} size={52f} dark={true} burnt={!flat} flat={flat} /></div>
			</div>;
	}

	/// <summary>The beat, in a panel that is the lift's twin: a drum that fills to each beat and bangs on it, a pip for every beat until the floor changes, and the human's perfects.</summary>
	Element Drum()
	{
		var party = Scene.First<Party>();
		float since = Now - PulseAt, fill = Motion.Still() ? 1f : 0.2f + 0.8f * Pulse * Pulse, scored = Now - PerfAt[0];
		bool bang = since >= 0f && since < 0.09f, human = party.Bot[0] == 0;
		var tone = Until == 1 ? Red() : Until == 2 ? Ui.Hex( "#ffc208" ) : Accent( Party.Beat );
		return
			<div class="hd-beat" style={{ Left = Wide - 230f, Top = 36f, Scale = Motion.Pop( since, 0.04f ) }}>
				<div class="hd-drum" style={{ Scale = Motion.Pop( since, 0.16f ), BorderColor = bang ? tone : Ui.Hex( "#fff4dc" ) }}>
					<div class="hd-drum-fill" style={{ Scale = fill, BackgroundColor = bang ? Ui.Hex( "#fff4dc" ) : tone }} />
				</div>
				{for ( int i = 0; i < Bars; i++ ) <div class="hd-dot" style={{ Left = 94f - Bars * 9f + i * 18f, Top = 122f, BackgroundColor = i < Until ? tone : Ui.Hex( "#3a3070" ), Scale = i == Until - 1 ? Motion.Pop( since, 0.5f ) : 1f }} />}
				{human && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = 36f, Top = 142f, Width = 42f, Height = 42f, Tint = Ui.Hex( "#ffc208" ), Scale = Motion.Pop( scored, 0.5f ) }} />}
				{human && <div class="hd-perf" style={{ Scale = Motion.Pop( scored, 0.45f ) }}><span class="hd-lap-text">{Perfects}</span></div>}
			</div>;
	}

	/// <summary>The human steps a perfect: its word slams in on a gold tape under the beat's panel, and is gone.</summary>
	Element Flawless()
	{
		float since = Now - PerfAt[0], come = since / 0.12f, go = Motion.In( (since - 0.6f) / 0.25f ), shown = Motion.Fade( come * 2f ) * (1f - go), grow = Motion.Slam( come ) * Motion.Pop( since - 0.12f, 0.1f );
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide - 240f, Top = 258f, Width = 210f, Height = 60f, Tint = Ui.Hex( "#e840c2" ), Opacity = shown, Scale = grow }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide - 246f, Top = 252f, Width = 210f, Height = 60f, Tint = Ui.Hex( "#ffc208" ), Opacity = shown, Scale = grow }} />
				<div class="hd-flawless" style={{ Left = Wide - 246f, Top = 252f, Opacity = shown, Scale = grow }}><span class="hd-flawless-text">PERFECT</span></div>
			</>;
	}

	/// <summary>Points, with a comma after the thousands: face 0 a button's, 1 a skater's combo, 2 the human's, 3 the score's, 4 and 5 a lost combo's.</summary>
	Element Amount( int value, int face )
	{
		int shown = clamp( value, 0, 999999 );
		return
			<>
				{shown >= 1000 && <span class={face == 0 ? "hd-score-text" : face == 1 ? "hd-sk-n24" : face == 2 ? "hd-sk-n44" : face == 3 ? "hd-sk-n64" : face == 4 ? "hd-sk-n44 hd-sk-red" : "hd-sk-n24 hd-sk-red"}>{shown / 1000},{shown / 100 % 10}{shown / 10 % 10}{shown % 10}</span>}
				{shown < 1000 && <span class={face == 0 ? "hd-score-text" : face == 1 ? "hd-sk-n24" : face == 2 ? "hd-sk-n44" : face == 3 ? "hd-sk-n64" : face == 4 ? "hd-sk-n44 hd-sk-red" : "hd-sk-n24 hd-sk-red"}>{shown}</span>}
			</>;
	}

	/// <summary>A skater's combo over its head: the points not yet banked and what they will be multiplied by, larger with every trick, shaking as the multiplier climbs.</summary>
	Element Stakes( int k )
	{
		var party = Scene.First<Party>();
		bool mine = k == 0 && party.Bot[0] == 0;
		var at = Over[k]; var stake = Stake[k];
		float risk = clamp( (stake.y - 1f) / 5f, 0f, 1f ), shake = Motion.Still() ? 0f : (mine ? 5f : 3f) * risk;
		return
			<div class="hd-sk-stake" style={{ Left = at.x - 150f + shake * sin( Now * 53f + k ), Top = at.y - 24f + shake * cos( Now * 47f + 2f * k ), Scale = (mine ? 1f : 0.85f) * (1f + 0.07f * min( stake.w, 6f )) * Motion.Pop( Now - GainAt[k], 0.35f ) }}>
				<Amount value={(int)stake.x} face={mine ? 2 : 1} />
				{stake.y > 1.5f && <span class={mine ? "hd-sk-n44 hd-sk-mint" : "hd-sk-n24 hd-sk-mint"}>×{(int)stake.y}</span>}
			</div>;
	}

	/// <summary>Half of a lost combo's number, falling away from the other half.</summary>
	Element Shard( int k, int side )
	{
		var party = Scene.First<Party>();
		bool mine = k == 0 && party.Bot[0] == 0;
		var from = PaidFrom[k];
		float since = Now - Paid[k].x, away = (side == 0 ? -1f : 1f) * (24f + 190f * since);
		return
			<div class="hd-sk-half" style={{ Left = from.x + (side == 0 ? -150f : 0f) + away, Top = from.y - 24f + 620f * since * since - 120f * since, Opacity = 1f - Motion.Fade( (since - 0.3f) / 0.25f ), Scale = mine ? 1f : 0.85f }}>
				<div class="hd-sk-stake" style={{ Left = side == 0 ? 0f : -150f, Top = 0f }}><Amount value={(int)Paid[k].y} face={mine ? 4 : 5} /></div>
			</div>;
	}

	/// <summary>A combo has ended: banked, what it came to flies into its seat's button; lost, it bursts red, breaks in two and falls.</summary>
	Element Payout( int k )
	{
		var party = Scene.First<Party>();
		bool mine = k == 0 && party.Bot[0] == 0, banked = Paid[k].z < 1.5f;
		float since = Now - Paid[k].x, u = clamp( since / 0.5f, 0f, 1f ), e = Motion.Still() ? 0f : Motion.In( u ), grown = mine ? 1f : 0.85f;
		var from = PaidFrom[k]; var to = Place( k );
		return
			<>
				{banked && <div class="hd-sk-stake" style={{ Left = mix( from.x, to.x + 48f, e ) - 150f, Top = mix( from.y, to.y + 60f, e ) - 24f - (Motion.Still() ? 0f : 70f * sin( 3.1416f * u )), Scale = grown * (1.35f - 0.75f * e) * Motion.Pop( since, 0.3f ), Opacity = 1f - Motion.Fade( (u - 0.85f) / 0.15f ) }}><Amount value={(int)Paid[k].y} face={mine ? 2 : 1} /></div>}
				{!banked && <img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Spike )} style={{ Left = from.x - 70f, Top = from.y - 70f, Width = 140f, Height = 140f, Tint = Red(), Scale = grown * (0.5f + 0.9f * Motion.Out( since / 0.2f )), Opacity = 0.9f * (1f - Motion.Fade( (since - 0.15f) / 0.25f )) }} />}
				{!banked && !Motion.Still() && <Shard k={k} side={0} />}
				{!banked && !Motion.Still() && <Shard k={k} side={1} />}
			</>;
	}

	/// <summary>The human's score, large, in a panel that is the lift's twin, counting up as a combo is banked; under it their place.</summary>
	Element Tab()
	{
		int score = (int)Shown[0];
		return
			<div class="hd-sk-panel" style={{ Left = Wide - 320f, Top = 36f, Scale = Motion.Pop( Now - PaidAt, 0.05f ) }}>
				<div class="hd-sk-line" style={{ Scale = (score >= 100000 ? 0.86f : 1f) * Motion.Pop( Now - PaidAt, 0.16f ) }}><Amount value={score} face={3} /></div>
				<div class="hd-sk-line hd-sk-line-low" style={{ Scale = Motion.Pop( Now - StandingAt, Gained ? 0.45f : 0.2f ) }}><span class={Standing == 0 ? "hd-sk-rank hd-gold" : Standing == 1 ? "hd-sk-rank hd-silver" : Standing == 2 ? "hd-sk-rank hd-bronze" : "hd-sk-rank"}>{Places[Standing]}</span></div>
			</div>;
	}

	/// <summary>What the human does counts double, or double twice: a gold sticker on the corner of the score's panel.</summary>
	Element Twofold()
	{
		float since = Now - DoubledAt, beat = Motion.Still() ? 1f : 1f + 0.05f * sin( Now * 6f );
		return
			<div class="hd-sk-x" style={{ Left = Wide - 376f, Top = 166f, Scale = beat * Motion.Slam( since / 0.14f ) * Motion.Pop( since - 0.14f, 0.3f ) }}>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = 6f, Top = 6f, Width = 112f, Height = 112f, Tint = Ui.Hex( "#0b0a14" ) }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = 0f, Top = 0f, Width = 112f, Height = 112f, Tint = Ui.Hex( "#ffc208" ) }} />
				<span class="hd-sk-x-text">×{Doubled}</span>
			</div>;
	}

	/// <summary>One trick of the feed, a plus before all but the first.</summary>
	Element Word( int i, int move, bool fresh, bool lost )
	{
		return
			<>
				{i > 0 && <span class="hd-sk-word hd-sk-mint">+</span>}
				<span class={lost ? "hd-sk-word hd-sk-red" : "hd-sk-word"} style={{ Scale = fresh ? Motion.Pop( Now - SaidAt, 0.4f ) : 1f }}>{Moves[move]}</span>
			</>;
	}

	/// <summary>The human's combo, trick by trick, above the buttons: banked it lifts away, lost it reddens and drops; under it the bar that fills as they roll away clean.</summary>
	Element Tricks()
	{
		float ended = Now - HushAt, gone = Motion.Fade( ended / 0.5f );
		return
			<>
				{Said > 0 && <div class="hd-sk-feed" style={{ Left = Wide * 0.5f - 600f, Top = 796f }}>
					{for ( int i = 0; i < Said; i++ ) <Word i={i} move={Say[i]} fresh={i == Said - 1} lost={false} />}
				</div>}
				{Said == 0 && ended < 0.5f && <div class="hd-sk-feed" style={{ Left = Wide * 0.5f - 600f, Top = 796f + (Motion.Still() ? 0f : Hushed ? 90f * gone * gone : -46f * gone), Opacity = 1f - gone }}>
					{for ( int i = 0; i < SaidWas; i++ ) <Word i={i} move={SayWas[i]} fresh={false} lost={Hushed} />}
				</div>}
				{Stake[0].x > 0.5f && <div class="hd-sk-bank" style={{ Left = Wide * 0.5f - 150f, Top = 852f }}>
					<div class="hd-sk-bank-fill" style={{ Width = 288f * Clean, BackgroundColor = Clean > 0.8f ? Ui.Hex( "#ffc208" ) : Accent( Party.Skate ) }} />
				</div>}
			</>;
	}

	/// <summary>The human bails: the word slams in on a red tape.</summary>
	Element Wipeout()
	{
		float since = Now - WipedAt, come = since / 0.1f, go = Motion.In( (since - 0.65f) / 0.2f ), shown = Motion.Fade( come * 2f ) * (1f - go), grow = Motion.Slam( come ) * Motion.Pop( since - 0.1f, 0.12f );
		float jolt = Motion.Shake( since - 0.08f );
		return
			<>
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - 170f + jolt, Top = 264f, Width = 360f, Height = 124f, Tint = Ui.Hex( "#15102b" ), Opacity = shown, Scale = grow }} />
				<img class="hd-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = Wide * 0.5f - 180f + jolt, Top = 254f, Width = 360f, Height = 124f, Tint = Red(), Opacity = shown, Scale = grow }} />
				<div class="hd-slam" style={{ Left = Wide * 0.5f - 440f + jolt, Top = 284f, Opacity = shown, Scale = 1.5f * grow }}><span class="hd-slam-text hd-cream">BAIL</span></div>
			</>;
	}

	Element Root()
	{
		var party = Scene.First<Party>();
		bool street = party.Phase == Party.Results, finale = street || (!Motion.Still() && Now - LeftAt < 0.3f);
		bool row = !street || (!Motion.Still() && party.Since < 0.35f);
		bool flood = party.Floor == Party.Flood && (party.Phase == Party.Intro || party.Phase == Party.Play);
		bool dread = Tagging && It == 0 && party.Bot[0] == 0 && party.Phase == Party.Play;
		bool driving = Racing && party.Bot[0] == 0 && party.Phase != Party.Intro;
		bool boarding = Skating && party.Bot[0] == 0 && party.Phase != Party.Intro;
		bool biking = Motoring && party.Bot[0] == 0 && party.Phase != Party.Intro;
		return
			<div class="hd-hud">
				{dread && <Dread />}
				{Scent.z > 0.02f && <Whiff />}
				{Pinning && Now - FrenzyAt < BlazeSeconds && <Blaze />}
				<Lift />
				{Pinning && <Marquee />}
				{party.Phase == Party.Play && <Timer />}
				{Pinning && party.Phase == Party.Play && <Trough />}
				{Boarding && Calling != global::Lift.Wait && row && <Headcount />}
				{Tolling && row && <Planks />}
				{Whirling && row && party.Phase != Party.Intro && <Revs />}
				{Rallying( party ) && row && party.Phase != Party.Intro && <Speedo />}
				{party.Phase == Party.Lobby && Hatch.z > 0f && <Beacon />}
				{Hauling && <>{for ( int i = 0; i < Sky.Cargos; i++ ) <Parcel i={i} />}</>}
				{Hauling && Homeward.z > 0.5f && <Homing />}
				{Flying && row && party.Bot[0] == 0 && party.Phase != Party.Break && <Rig />}
				{Flying && <>{for ( int i = 0; i < Feeds; i++ ) { if ( Now - FeedAt[i] < FeedHold + 0.3f ) <Wire i={i} /> }}</>}
				{Pinning && row && <Apron />}
				{row && <>{for ( int k = 0; k < party.Players; k++ ) <Badge k={k} />}</>}
				{flood && <Carry />}
				{Digging && party.Bot[0] == 0 && party.State[0] == Party.Alive && <Mine />}
				{Pinning && party.Bot[0] == 0 && <Paddle />}
				{driving && row && <Standings />}
				{driving && row && <Pocket />}
				{(Racing || Motoring) && (Lamps >= 0f || Now - GoneAt < 1f) && <Signal />}
				{driving && LapOn == RaceTable.Laps && HomeAt <= 0f && Now - LapAt < 1.85f && <Lastlap />}
				{driving && Astray && <Wrongway />}
				{driving && HomeAt > 0f && <Home />}
				{Dancing && row && <Drum />}
				{Dancing && party.Bot[0] == 0 && Now - PerfAt[0] < 0.9f && <Flawless />}
				{Skating && row && <>{for ( int k = 0; k < party.Players; k++ ) { if ( Stake[k].x > 0.5f && Over[k].z > 0.5f ) <Stakes k={k} /> }}</>}
				{Skating && row && <>{for ( int k = 0; k < party.Players; k++ ) { if ( Now - Paid[k].x < 0.55f ) <Payout k={k} /> }}</>}
				{boarding && row && <Tab />}
				{boarding && row && Doubled > 1 && <Twofold />}
				{boarding && row && <Tricks />}
				{boarding && Now - WipedAt < 0.9f && <Wipeout />}
				{Motoring && row && party.Phase == Party.Play && <Stretch />}
				{biking && row && <Placing />}
				{biking && Now - CleanAt < 0.9f && <Shout word={3} since={Now - CleanAt} />}
				{biking && Now - FrontAt < 1.05f && Now - WalledAt >= 1.05f && <Shout word={Fronted ? 1 : 2} since={Now - FrontAt} />}
				{biking && Now - WalledAt < 1.05f && <Shout word={0} since={Now - WalledAt} />}
				{Hopping && row && <Kiln />}
				{Hopping && <>{for ( int i = 0; i < Feeds; i++ ) { if ( Now - FeedAt[i] < FeedHold + 0.3f ) <Toll i={i} /> }}</>}
				{Hopping && Now - EruptAt < 1.05f && <Erupt />}
				{Hopping && Doom != 0 && Now - DoomAt < 1.5f && <Fate />}
				{Warring && <Stencils />}
				{Warring && Raided && party.Phase == Party.Play && <Raidbar />}
				{Warring && party.Bot[0] == 0 && row && (party.State[0] == Party.Alive || TestWar) && <Corps />}
				{Warring && <>{for ( int i = 0; i < Feeds; i++ ) { if ( Now - FeedAt[i] < FeedHold + 0.3f ) <Dispatch i={i} /> }}</>}
				{(Digging || Tagging || Pinning) && <>{for ( int i = 0; i < Feeds; i++ ) { if ( Now - FeedAt[i] < FeedHold + 0.3f ) <Feed i={i} /> }}</>}
				{Tagging && Tagger >= 0 && It >= 0 && Now - ZapAt < ZapSeconds + 0.45f && !Motion.Still() && <Zap />}
				{finale && <Finale />}
				{(party.Phase == Party.Intro || street) && party.Since < 1.4f && <Slam />}
			</div>;
	}

	void Staged( Party party )
	{
		bool street = party.Phase == Party.Results;
		if ( street )
		{
			Show = party.Since; Crown = party.CrownAt; Cast = party.Players; LeftAt = -10f;
			for ( int k = 0; k < Party.Max; k++ ) { Final[k] = Points[k]; if ( k < Cast && party.Finale[k].x < 0.5f ) Champ = k; }
			if ( !Started || PhaseWas != Party.Results ) ShowWas = Show;
			int count = Counted( Show - Crown - 0.15f, CountSeconds, Final[Champ] );
			if ( count != Counted( ShowWas - Crown - 0.15f, CountSeconds, Final[Champ] ) && Now - CountAt >= 0.06f )
			{
				CountAt = Now;
				Sfx.Flat( Sounds.ScoreBlip, 0.4f, 0.9f + 0.6f * count / max( Final[Champ], 1 ) );
			}
			for ( int rank = 1; rank < Cast; rank++ )
			{
				float at = Crown + CountsAt( rank );
				if ( ShowWas < at && Show >= at && !Motion.Still() ) Sfx.Flat( Sounds.Tick, 0.22f, 1.25f - 0.05f * rank );
			}
			ShowWas = Show;
		}
		else if ( Started && PhaseWas == Party.Results ) LeftAt = Now;
		Away = street || Motion.Still() ? 0f : Motion.In( (Now - LeftAt) / 0.25f );
		Sunk = Motion.Still() ? 0f : street ? 260f * Motion.In( party.Since / 0.3f ) : Motion.Slide( (Now - LeftAt) / 0.35f, 260f );
	}

	/// <summary>A seat has just been put out in the office: whose blast was it? The one that lit the cell it is in, or, thrown out of that cell already, the latest whose cross lies over it; none, and it was the ceiling.</summary>
	void Told( Office office, Party party, int who )
	{
		var at = new Vector2( party.At[who].x, party.At[who].z );
		float latest = 0f, lane = Office.Cell * 0.5f + 0.6f;
		int by = Alarmed ? Ceiling : Unknown, slot = 0;
		for ( int i = 0; i < Office.Blasts; i++ )
		{
			var blast = office.Blast[i]; var arms = office.BlastArms[i];
			if ( blast.z <= latest || Now - blast.z > Office.Burns + 0.25f ) continue;
			var off = at - new Vector2( blast.x, blast.y );
			bool alongX = abs( off.y ) < lane && off.x < arms.x * Office.Cell + lane && off.x > -arms.y * Office.Cell - lane;
			bool alongZ = abs( off.x ) < lane && off.y < arms.z * Office.Cell + lane && off.y > -arms.w * Office.Cell - lane;
			if ( !alongX && !alongZ ) continue;
			int owner = (int)floor( blast.w + 0.5f );
			latest = blast.z; by = owner >= 0 && owner < Party.Max ? owner : Unknown;
		}
		int cell = Office.CellOf( at ), lit = office.FireOf[cell] - 1;
		if ( lit >= 0 && office.Fire[cell] > Now - 0.1f )
		{
			int owner = (int)floor( office.Blast[lit].w + 0.5f );
			by = owner >= 0 && owner < Party.Max ? owner : Unknown;
		}
		for ( int i = 1; i < Feeds; i++ ) if ( FeedAt[i] < FeedAt[slot] ) slot = i;
		FeedAt[slot] = Now; FeedWho[slot] = who; FeedBy[slot] = by;
	}

	/// <summary>The office: every seat's kit, the ceiling's alarm, and who has just been put out by whom.</summary>
	void Dug( Party party )
	{
		var office = Scene.First<Office>();
		bool there = office.IsValid() && office.Set && party.Floor == Party.Office;
		Digging = there && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		bool alarm = Digging && (TestAlarm || (party.Phase == Party.Play && office.Elapsed >= office.ClosingAt));
		if ( alarm != Alarmed ) { Alarmed = alarm; AlarmAt = Now; }
		for ( int k = 0; k < Party.Max; k++ )
		{
			var kit = there ? office.Kit[k] : new Vector4( 1f, 2f, 0f, 0f );
			float lying = there ? office.Walks[k].x : 0f;
			if ( TestKits ) { kit = new Vector4( 1 + k % 6, 2 + (k * 3) % 7, (k + 1) % 5, k & 1 ); lying = min( k % 3, kit.x ); }
			if ( Started && Digging && kit.x + kit.y + kit.z + kit.w > KitOf[k].x + KitOf[k].y + KitOf[k].z + KitOf[k].w ) KitAt[k] = Now;
			KitOf[k] = kit; Lying[k] = lying;
			int state = party.State[k];
			if ( Started && state == Party.Down && StateWas[k] == Party.Alive )
			{
				OutAt[k] = Now;
				if ( Digging && party.Phase == Party.Play ) Told( office, party, k );
			}
			StateWas[k] = state;
		}
		if ( TestFeed && Digging && Now - FeedAt[0] > FeedHold )
		{
			FeedAt[0] = Now; FeedWho[0] = 3; FeedBy[0] = 1;
			FeedAt[1] = Now - 0.4f; FeedWho[1] = 2; FeedBy[1] = 2;
			FeedAt[2] = Now - 0.8f; FeedWho[2] = 5; FeedBy[2] = Ceiling;
		}
	}

	/// <summary>
	/// The dark: who is it and since whom (the zap and the tape), the seconds each seat has been it and where that
	/// stands it, whether the human is hidden, and the HUD's own power: cut a moment into the storey, back for a
	/// surge with a flicker ahead of it, and back for good when the floor goes.
	/// </summary>
	void Darkened( Party party )
	{
		var dark = Scene.First<Dark>();
		var revelers = Scene.First<Revelers>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = dark.IsValid() && dark.Set && party.Floor == Party.Dark && !TestDark, played = Tagging;
		Tagging = (there || TestDark) && round;
		int it = !Tagging ? -1 : TestDark ? ((int)floor( Now / 3f ) * 5 + 1) % party.Players : dark.It, slot = 0;
		bool surge = TestDark ? fract( Now / 7f ) > 0.8f : there && dark.SurgeUntil > Now;
		bool warned = there && party.Phase == Party.Play && dark.SurgeWarn > 0f && Now >= dark.SurgeWarn && Now < dark.SurgeNext;
		float most = 15f;
		for ( int k = 0; k < Party.Max; k++ )
		{
			HeldOf[k] = TestDark ? ((k * 5 + 3) & 7) * 2.5f + (k == it ? 3f * fract( Now / 3f ) : 0f) : there ? dark.Held[k] : 0f;
			if ( k < party.Players ) most = max( most, HeldOf[k] );
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			for ( int j = 0; j < party.Players; j++ ) if ( j != k && (k == it || (j != it && (HeldOf[j] < HeldOf[k] || (HeldOf[j] == HeldOf[k] && j < k)))) ) ahead++;
			Stands[k] = there ? dark.Rank[k] : ahead;
		}
		Most = most;
		if ( Started && played && Tagging && it != It && it >= 0 )
		{
			ZapAt = Now; Tagger = It;
			if ( It >= 0 )
			{
				for ( int i = 1; i < Feeds; i++ ) if ( FeedAt[i] < FeedAt[slot] ) slot = i;
				FeedAt[slot] = Now; FeedWho[slot] = it; FeedBy[slot] = It;
			}
		}
		It = it;
		if ( revelers.IsValid() ) Pound = revelers.Throb;
		bool human = party.Bot[0] == 0 && party.State[0] == Party.Alive, hid = Tagging && human && it != 0 && party.Phase == Party.Play && (TestDark ? fract( Now / 3f ) > 0.5f : dark.Gait[0].w < 0.5f);
		if ( hid && !Hid ) HidAt = Now;
		Hid = hid;
		bool dim = Tagging && party.Phase != Party.Break && !(party.Phase == Party.Intro && party.Since < CutSeconds);
		if ( dim != Dimmed ) { Dimmed = dim; DimAt = Now; }
		float since = Now - DimAt;
		if ( Motion.Still() ) Lit = !Dimmed;
		else if ( Dimmed ) Lit = since < 0.5f ? Motion.Flick( Now, 0.45f, 3u ) : surge ? Motion.Flick( Now, 0.82f, 5u ) : warned && Motion.Flick( Now, 0.3f, 7u );
		else Lit = since > 0.45f || Motion.Flick( Now, 0.6f, 9u );
	}

	/// <summary>
	/// The arcade: every seat's flipper (how far it is up, when it fired, when it struck a ball, whether the seat still
	/// holds it), the balls in play, the frenzy, and who has just been put out: by a ball a seat's flipper sent, by a
	/// ball alone, or by the drain.
	/// </summary>
	void Pinned( Party party )
	{
		var arcade = Scene.First<Arcade>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = arcade.IsValid() && arcade.Set && party.Floor == Party.Arcade && !TestArcade;
		Pinning = (there || TestArcade) && round;
		bool frenzy = Pinning && (TestArcade ? fract( Now / 9f ) > 0.6f : arcade.FrenzyUntil > Now);
		if ( frenzy && !Frenzied ) FrenzyAt = Now;
		Frenzied = frenzy;
		int rolling = !Pinning ? 0 : TestArcade ? 1 + (int)(Now / 2.5f) % 6 : arcade.Live;
		if ( rolling > Rolling ) { RollingFrom = Rolling; RolledAt = Now; }
		Rolling = rolling;
		for ( int k = 0; k < Party.Max; k++ )
		{
			float period = 1.3f + 0.2f * k, since = fract( Now / period ) * period;
			var flip = there ? arcade.Flip[k] : new Vector4( 0f, -10f, 0f, -10f );
			if ( TestArcade ) flip = new Vector4( Arcade.Raised( since ), Now - since, party.State[k] == Party.Alive ? 1f : 0f, (k & 1) == 0 ? Now - since + 0.05f : -10f );
			FlipUp[k] = flip.x; FlipAt[k] = flip.y; Owns[k] = Pinning && flip.z > 0.5f ? 1 : 0; StruckAt[k] = flip.w;
			if ( !there || OutAt[k] != Now || party.Phase != Party.Play ) continue;
			var hit = arcade.Hit[k];
			int ball = (int)floor( hit.y + 0.5f ), by = ball < 0 || hit.x <= 0f ? Drain : Unknown, slot = 0;
			if ( by == Unknown )
			{
				var its = arcade.BallIs[clamp( ball, 0, Arcade.Balls - 1 )];
				int owner = (int)floor( its.z + 0.5f ) - 1;
				if ( owner >= 0 && owner < party.Players && owner != k && hit.x - its.w < Arcade.CreditSeconds ) by = owner;
			}
			for ( int i = 1; i < Feeds; i++ ) if ( FeedAt[i] < FeedAt[slot] ) slot = i;
			FeedAt[slot] = Now; FeedWho[slot] = k; FeedBy[slot] = by;
		}
		if ( TestArcade && Pinning && Now - FeedAt[0] > FeedHold )
		{
			FeedAt[0] = Now; FeedWho[0] = 3; FeedBy[0] = 1;
			FeedAt[1] = Now - 0.4f; FeedWho[1] = 2; FeedBy[1] = Unknown;
			FeedAt[2] = Now - 0.8f; FeedWho[2] = 5; FeedBy[2] = Drain;
		}
	}

	void Tell( int who, int by, int arm, int was, int with )
	{
		int slot = 0;
		for ( int i = 1; i < Feeds; i++ ) if ( FeedAt[i] < FeedAt[slot] ) slot = i;
		FeedAt[slot] = Now; FeedWho[slot] = who; FeedBy[slot] = by; FeedArm[slot] = arm; FeedAs[slot] = was; FeedWith[slot] = with;
	}

	/// <summary>
	/// The war room: what every seat is and when it became it, how far its change and its weapon have come ready, who
	/// has just been put out by whom with what (Fate), whose change has just saved it from a blast it stood in, the
	/// barrage's reach, and for the human what is about to land on it and whether changing now would save it.
	/// </summary>
	void Warred( Party party )
	{
		var war = Scene.First<War>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = war.IsValid() && war.Set && party.Floor == Party.War && !TestWar, played = Warring;
		Warring = (there || TestWar) && round;
		if ( !Warring ) { Raided = false; Peril = false; Spared = false; Ready = false; return; }
		Raided = TestWar ? fract( Now / 12f ) > 0.5f : party.Phase == Party.Play && war.Elapsed >= war.ClosingAt;
		Raid = !Raided ? 0f : TestWar ? fract( Now / 12f ) * 2f - 1f : clamp( (war.Elapsed - war.ClosingAt) / max( party.RoundSeconds - war.ClosingAt, 1f ), 0f, 1f );
		for ( int k = 0; k < Party.Max; k++ )
		{
			var form = TestWar ? WarDrill.Form( k, Now ) : war.Form[k]; var aim = TestWar ? WarDrill.Aim( k, Now ) : war.Aim[k]; var fate = TestWar ? WarDrill.Fate( k, Now ) : war.Fate[k];
			int kind = (int)floor( form.x + 0.5f ), weapon = (int)floor( fate.y + 0.5f ), by = (int)floor( fate.z + 0.5f );
			if ( played && kind != KindOf[k] ) KindAt[k] = Now;
			KindOf[k] = kind;
			Cooled[k] = clamp( 1f - (form.w - Now) / War.ChangeCooldown, 0f, 1f );
			Loaded[k] = clamp( 1f - (aim.w - Now) / (kind == War.Plane ? War.BombReload : kind == War.Tank ? War.ShellReload : War.LauncherReload), 0f, 1f );
			DiedAs[k] = fate.x > 0f ? (int)floor( fate.w + 0.5f ) : kind;
			if ( played && fate.x > 0f && FateAt[k] <= 0f && k < party.Players ) Tell( k, by >= 0 && by < Party.Max && by != k ? by : Barrage, weapon, DiedAs[k], Fires( weapon ) );
			FateAt[k] = fate.x > 0f ? (FateAt[k] > 0f ? FateAt[k] : Now) : 0f;
			if ( k == 0 ) { Wind = aim.x; Locking = aim.y > 0.5f; }
		}
		float seen = BlastSeen;
		for ( int i = 0; i < War.Blasts && there; i++ )
		{
			var blast = war.Blast[i];
			if ( blast.z <= BlastSeen ) continue;
			seen = max( seen, blast.z );
			int weapon = (int)floor( blast.w + 0.5f );
			for ( int k = 0; k < party.Players; k++ )
			{
				var form = war.Form[k];
				int before = (int)floor( form.z + 0.5f );
				if ( party.State[k] != Party.Alive || form.y <= 0f || blast.z < form.y || blast.z - form.y > 0.4f ) continue;
				if ( War.Kills( weapon, KindOf[k] ) || !War.Kills( weapon, before ) ) continue;
				if ( length( new Vector2( blast.x - war.Unit[k].x, blast.y - war.Unit[k].z ) ) <= war.BlastIs[i].y ) Tell( k, Unknown, Dodge, KindOf[k], before );
			}
		}
		BlastSeen = seen;
		if ( TestWar && Now - FeedAt[0] > FeedHold )
		{
			FeedAt[0] = Now; FeedWho[0] = 3; FeedBy[0] = 1; FeedArm[0] = War.Bomb; FeedAs[0] = War.Tank; FeedWith[0] = War.Plane;
			FeedAt[1] = Now - 0.4f; FeedWho[1] = 2; FeedBy[1] = Barrage; FeedArm[1] = War.Shell; FeedAs[1] = War.Soldier; FeedWith[1] = War.Tank;
			FeedAt[2] = Now - 0.8f; FeedWho[2] = 4; FeedBy[2] = Unknown; FeedArm[2] = Dodge; FeedAs[2] = War.Plane; FeedWith[2] = War.Tank;
		}
		int mine = KindOf[0], threat = 0;
		bool playing = party.Bot[0] == 0 && party.Phase == Party.Play && (TestWar || party.State[0] == Party.Alive);
		if ( playing && TestWar ) threat = fract( Now / 5f ) > 0.6f ? WarWatch.Bit( mine == War.Soldier ? War.Shell : mine == War.Tank ? War.Bomb : War.Missile ) : 0;
		else if ( playing ) threat = WarWatch.Threat( war, 0, new Vector3( war.Unit[0].x, war.Unit[0].y, war.Unit[0].z ), Now );
		bool ready = Cooled[0] >= 1f;
		if ( ready && !Ready ) ReadyAt = Now;
		Ready = ready;
		Peril = WarWatch.Deadly( threat, mine );
		Spared = Peril && ready && !WarWatch.Deadly( threat, War.Next( mine ) );
	}

	/// <summary>The grand prix as the HUD shows it: the lights, every seat's place and laps, and for the human the lap, the item, the way they face and the finish.</summary>
	void Raced( Party party, float dt )
	{
		var race = Scene.First<Race>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = race.IsValid() && race.Set && party.Floor == Party.Race && !TestRace, raced = Racing;
		Racing = (there || TestRace) && round;
		if ( !Racing ) { Lamps = -1f; Flagged = false; Astray = false; AstrayFor = 0f; HomeAt = 0f; return; }
		float loop = fract( Now / 16f ) * 16f;
		bool open = TestRace ? loop >= Race.Lights : race.Opened;
		float lamps = TestRace ? (loop < Race.Lights ? loop : -1f) : party.Phase == Party.Play && !race.Opened ? clamp( race.Elapsed, 0f, Race.Lights ) : -1f;
		if ( !raced ) { GoneAt = -10f; StandingAt = -10f; LapAt = -10f; SpentAt = -10f; AstrayAt = -10f; Standing = -1; LapOn = 0; Pocketed = Race.NoItem; }
		if ( raced && Lamps >= 0f && lamps < 0f && open ) GoneAt = Now;
		Lamps = lamps; Flagged = open;
		int cast = max( party.Players, 1 );
		for ( int k = 0; k < Party.Max; k++ )
		{
			Order[k] = TestRace ? (k + (int)(Now / 2.5f)) % cast : race.Rank[k];
			Laps[k] = TestRace ? clamp( (int)((loop - Race.Lights) / 2.4f) - (Order[k] > 3 ? 1 : 0), 0, RaceTable.Laps ) : clamp( (int)floor( race.Run[k].y + 0.5f ), 0, RaceTable.Laps );
		}
		int standing = clamp( Order[0], 0, Party.Max - 1 ), lap = clamp( Laps[0] + 1, 1, RaceTable.Laps );
		if ( standing != Standing ) { if ( raced && Standing >= 0 && open ) { StandingAt = Now; Gained = standing < Standing; } Standing = standing; }
		if ( lap != LapOn ) { if ( raced && lap > LapOn && open ) LapAt = Now; LapOn = lap; }
		float turn = fract( Now / 5f ) * 5f;
		var item = TestRace ? new Vector4( turn < 4f && open ? 1 + (int)(Now / 5f) % 3 : Race.NoItem, Now - turn, Now - turn + 1.2f, 0f ) : race.Item[0];
		int pocketed = (int)floor( item.x + 0.5f );
		if ( pocketed != Pocketed ) { if ( pocketed == Race.NoItem ) SpentAt = Now; Pocketed = pocketed; }
		RollsUntil = item.z;
		HomeAt = TestRace ? (loop > 13.2f ? Now - loop + 13.2f : 0f) : race.Done[0].x;
		HomeAs = clamp( TestRace ? Standing : (int)floor( race.Done[0].y + 0.5f ) - 1, 0, Party.Max - 1 );
		bool back = open && HomeAt <= 0f && party.Phase == Party.Play && (TestRace ? loop > 8.6f && loop < 11f : race.Run[0].w < 0.5f && race.Push[0].z <= Now && race.Push[0].w <= Now && RaceFx.Backward( race.Kart[0].w, race.Run[0].x ));
		AstrayFor = back ? AstrayFor + dt : 0f;
		bool astray = AstrayFor > 0.6f;
		if ( astray && !Astray ) AstrayAt = Now;
		Astray = astray;
	}

	/// <summary>The beat as the HUD shows it: how far through the beat it is, the beats until the floor changes, and every seat's last perfect.</summary>
	void Danced( Party party )
	{
		var beat = Scene.First<Beat>();
		bool there = beat.IsValid() && beat.Set && party.Floor == Party.Beat && !TestBeat, danced = Dancing;
		Dancing = (there || TestBeat) && (party.Phase == Party.Intro || party.Phase == Party.Play);
		if ( !Dancing ) return;
		float beats = Now / Beat.BeatSeconds;
		int count = TestBeat ? (int)beats : beat.Count, every = TestBeat ? 4 : max( beat.Every, 1 ), change = TestBeat ? ((int)beats / 4 + 1) * 4 : beat.ChangeAt;
		if ( !danced ) PulseAt = -10f;
		else if ( count != Tempo && count >= 0 ) PulseAt = Now;
		Tempo = count; Pulse = TestBeat ? fract( beats ) : count < 0 ? 0f : beat.Part;
		Bars = min( every, 8 ); Until = clamp( change - max( count, 0 ), 0, Bars );
		Perfects = TestBeat ? (int)(Now / 3f) : (int)floor( beat.Dancer[0].z + 0.5f );
		for ( int k = 0; k < Party.Max; k++ ) PerfAt[k] = TestBeat ? floor( (Now - 0.4f * k) / 3f ) * 3f + 0.4f * k : beat.Dancer[k].w;
	}

	/// <summary>Something has happened on the dirt track: what of it is the human's.</summary>
	void Heeded( int what, Vector4 about )
	{
		int seat = (int)floor( about.x + 0.5f ), other = (int)floor( about.y + 0.5f );
		if ( what == Moto.Walled && seat == 0 ) WalledAt = Now;
		if ( what == Moto.Cooled && seat == 0 ) ChilledAt = Now;
		if ( what == Moto.Landed && seat == 0 && MotoFx.Perfect( about ) ) CleanAt = Now;
		if ( what == Moto.Passed && (seat == 0 || other == 0) ) { FrontAt = Now; Fronted = seat == 0; }
	}

	/// <summary>The dirt track as the HUD shows it: the start's lamps, how far every seat has ridden and its place, and for the human the engine's heat, the stall, how high the front wheel stands, and the wall, the lead and a clean landing as they happen.</summary>
	void Rode( Party party, float dt )
	{
		var moto = Scene.First<Moto>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = moto.IsValid() && moto.Set && party.Floor == Party.Moto && !TestMoto, rode = Motoring;
		Motoring = (there || TestMoto) && round;
		if ( !Motoring ) return;
		float loop = fract( Now / 18f ) * 18f;
		bool open = TestMoto ? loop >= Moto.Lights : moto.Opened;
		float lamps = TestMoto ? (loop < Moto.Lights ? loop : -1f) : party.Phase == Party.Play && !moto.Opened ? clamp( moto.Elapsed, 0f, Moto.Lights ) : -1f;
		if ( !rode )
		{
			GoneAt = -10f; StandingAt = -10f; SeizedAt = -10f; ChilledAt = -10f; BootAt = -10f; WalledAt = -10f; FrontAt = -10f; CleanAt = -10f; Standing = -1; Seized = false; Boot = 0f; Lamps = -1f;
			for ( int e = 0; e < Moto.Events; e++ ) Ridden[e] = there ? moto.Event[e].z : 0f;
		}
		if ( rode && Lamps >= 0f && lamps < 0f && open ) GoneAt = Now;
		Lamps = lamps; Flagged = open;
		int cast = max( party.Players, 1 );
		float front = -1e9f, heat = 0f, wheelie = 0f;
		bool seized = false;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var bike = moto.Bike[k]; var ride = moto.Ride[k]; var lean = moto.Lean[k];
			if ( TestMoto ) { Vector4 go, rider, kick; MotoFxDrill.Pose( k, Now, 0, out bike, out go, out ride, out rider, out lean, out kick ); }
			Metres[k] = bike.x + (TestMoto ? 0f : moto.Laps * MotoTable.Length);
			if ( k < cast ) front = max( front, Metres[k] );
			if ( k == 0 ) { heat = ride.w; seized = (int)floor( ride.x + 0.5f ) == Moto.Stalled; wheelie = TestMoto ? 0f : moto.Wheel[0].x; }
		}
		Front = front;
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			for ( int j = 0; j < cast; j++ ) if ( j != k && (Metres[j] > Metres[k] || (Metres[j] == Metres[k] && j < k)) ) ahead++;
			Order[k] = there ? moto.Rank[k] : k < cast ? ahead : k;
		}
		int standing = clamp( Order[0], 0, Party.Max - 1 );
		if ( standing != Standing ) { if ( rode && Standing >= 0 && open ) { StandingAt = Now; Gained = standing < Standing; } Standing = standing; }
		if ( TestMoto )
		{
			float turn = fract( Now / 11f ) * 11f;
			heat = turn < 5f ? 0.2f + 0.16f * turn : turn < 7f ? 1f : 0.05f + 0.03f * (turn - 7f); seized = turn >= 5f && turn < 7f;
			wheelie = 0.6f + 0.6f * sin( Now * 1.7f );
			if ( rode && turn >= 7f && turn - dt < 7f ) ChilledAt = Now;
			if ( rode && floor( Now / 13f ) != floor( (Now - dt) / 13f ) ) WalledAt = Now;
			for ( int k = 0; k < cast; k++ )
			{
				Vector4 ev, about;
				MotoFxDrill.Told( k, Now - dt, Now, 0, out ev, out about );
				if ( rode && (int)ev.w != 0 ) Heeded( (int)ev.w, about );
			}
		}
		else
			for ( int e = 0; e < Moto.Events; e++ )
			{
				var ev = moto.Event[e];
				if ( ev.z <= Ridden[e] ) continue;
				Ridden[e] = ev.z;
				if ( rode ) Heeded( (int)floor( ev.w + 0.5f ), moto.EventIs[e] );
			}
		if ( seized != Seized ) { if ( seized ) SeizedAt = Now; Seized = seized; }
		Warmth = clamp( heat, 0f, 1f );
		float boot = clamp( wheelie / Moto.FlipMine, 0f, 1f ), risk = Moto.Risk / Moto.FlipMine;
		if ( rode && boot > risk != Boot > risk ) BootAt = Now;
		Boot = boot;
	}

	/// <summary>A seat has gone out on the lava floor: squashed (flat) or burned, shoved in by a seat or by nobody (-1).</summary>
	void Felled( int who, bool flat, int by )
	{
		if ( who < 0 || who >= Party.Max || FellAs[who] != 0 ) return;
		int slot = 0;
		for ( int i = 1; i < Feeds; i++ ) if ( FeedAt[i] < FeedAt[slot] ) slot = i;
		Fallen++; FellAs[who] = Fallen; FellFlat[who] = flat ? 1 : 0; UprightAt = Now; OutAt[who] = Now;
		FeedAt[slot] = Now; FeedWho[slot] = who; FeedBy[slot] = by >= 0 && by < Party.Max && by != who ? by : Unknown; FeedFlat[slot] = flat ? 1 : 0;
		var party = Scene.First<Party>();
		if ( who == 0 && party.Bot[0] == 0 && !TestLava ) { Doom = flat ? 2 : 1; DoomAt = Now; }
	}

	/// <summary>The floor that is lava as the HUD shows it: how high the lava stands and will stand, the pile's top and the human's own height, who still stands, and who has gone out, how and by whom, in the order they went.</summary>
	void Hopped( Party party, float dt )
	{
		var lava = Scene.First<Lava>();
		var drop = Scene.First<LavaDrop>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = lava.IsValid() && lava.Set && party.Floor == Party.Lava && !TestLava, hopped = Hopping;
		Hopping = (there || TestLava) && round;
		if ( !Hopping ) return;
		bool again = TestLava && LavaFxDrill.Into( Now ) < LavaFxDrill.Into( Now - dt ), fresh = !hopped || again || (there && party.Phase == Party.Intro);
		bool rising = TestLava ? LavaFxDrill.Rising( Now ) : lava.Rising;
		if ( fresh )
		{
			Fallen = 0; Erupted = rising && !again; Singed = false; Sounding = 6f * LavaTable.Layer;
			if ( !hopped ) { EruptAt = -10f; UprightAt = -10f; }
			for ( int k = 0; k < Party.Max; k++ ) { FellAs[k] = 0; FellFlat[k] = 0; TrodAt[k] = -10f; ReeledAt[k] = -10f; CreditAt[k] = -10f; }
			Doom = 0; DoomAt = -10f;
			for ( int e = 0; e < Lava.Events; e++ ) Scalded[e] = there ? lava.Event[e].z : 0f;
		}
		if ( rising && !Erupted ) EruptAt = Now;
		Erupted = rising;
		float summit = 0f, perch = 0f;
		if ( TestLava )
		{
			Vector4 hopper, go, act;
			LavaFxDrill.Pose( 0, Now, out hopper, out go, out act );
			Magma = LavaFxDrill.Level( Now ); MagmaSoon = Magma + LavaFxDrill.Rate( Now ) * LavaFx.Ahead; summit = LavaFxDrill.Summit( Now ); perch = LavaFxDrill.Stood( Now ) + hopper.y;
			for ( int k = 0; k < party.Players; k++ )
			{
				Vector4 ev, about;
				LavaFxDrill.Told( k, Now - dt, Now, out ev, out about );
				int what = (int)ev.w;
				if ( !fresh && (what == Lava.Burned || what == Lava.Squashed) ) Felled( k, what == Lava.Squashed, (int)floor( about.y + 0.5f ) );
			}
		}
		else
		{
			Magma = lava.Level; MagmaSoon = lava.Later( LavaFx.Ahead ); perch = lava.Hopper[0].y;
			for ( int c = 0; c < LavaTable.Cells; c++ ) summit = max( summit, lava.Tops( drop, c % LavaTable.N, c / LavaTable.N ) );
			for ( int e = 0; e < Lava.Events; e++ )
			{
				var ev = lava.Event[e];
				if ( ev.z <= Scalded[e] ) continue;
				Scalded[e] = ev.z;
				int what = (int)floor( ev.w + 0.5f ), seat = (int)floor( lava.EventIs[e].x + 0.5f ), other = (int)floor( lava.EventIs[e].y + 0.5f );
				bool paired = other >= 0 && other < Party.Max && other != seat;
				if ( seat < 0 || seat >= Party.Max ) continue;
				if ( what == Lava.Knocked ) { ReeledAt[seat] = Now; if ( paired ) TrodAt[other] = Now; }
				if ( what != Lava.Burned && what != Lava.Squashed ) continue;
				if ( paired ) CreditAt[other] = Now;
				var knock = lava.Stomp[seat];
				Felled( seat, what == Lava.Squashed, what == Lava.Burned && Now - knock.z < 4f ? (int)floor( knock.w + 0.5f ) : Unknown );
			}
			for ( int k = 0; k < party.Players; k++ ) if ( FellAs[k] == 0 && party.State[k] == Party.Down && party.Phase == Party.Play ) Felled( k, (int)floor( lava.Act[k].w + 0.5f ) == 1, Unknown );
		}
		Summit = summit; Perch = perch;
		Sounding = mix( Sounding, max( summit + 2f * LavaTable.Layer, 6f * LavaTable.Layer ), 1f - exp( -3f * dt ) );
		int up = 0;
		for ( int k = 0; k < party.Players; k++ ) if ( FellAs[k] == 0 ) up++;
		Upright = up;
		bool last = (party.Phase == Party.Play && party.DecidedAt > 0f && up <= 1) || (party.Phase == Party.Break && party.Place[0] == 1);
		if ( there && Doom == 0 && last && party.Bot[0] == 0 && FellAs[0] == 0 && party.State[0] != Party.Down ) { Doom = 3; DoomAt = Now; }
		for ( int k = 0; k < Party.Max; k++ )
		{
			int before = 0;
			for ( int j = 0; j < k; j++ ) if ( j < party.Players && FellAs[j] == 0 ) before++;
			Order[k] = k >= party.Players ? k : FellAs[k] == 0 ? before : up + Fallen - FellAs[k];
		}
		Singed = rising && party.Bot[0] == 0 && FellAs[0] == 0 && Magma > -0.5f && perch - Magma < LavaTable.Layer;
	}

	/// <summary>Whether what seat k does now counts double for the spot: it stands on it, grinds it or a rail over it, or left the ground from it.</summary>
	static bool Spotted( Skate skate, int k )
	{
		if ( skate.Spot < 0 ) return false;
		int state = (int)floor( skate.Ride[k].x + 0.5f );
		int part = state == Skate.Grinding ? SkateTable.Shapes + (int)floor( skate.Ride[k].z + 0.5f ) : state == Skate.Flying ? (int)floor( skate.Air[k].z + 0.5f ) : Skate.Under( new Vector2( skate.Rider[k].x, skate.Rider[k].z ) );
		return part >= 0 && (part == skate.Spot || (part >= SkateTable.Shapes && Skate.Under( Skate.Middle( part ) ) == skate.Spot));
	}

	/// <summary>A trick of the human's goes on the end of the feed.</summary>
	void Heard( int what, Vector4 about )
	{
		int other = (int)floor( about.y + 0.5f ), move = -1;
		if ( what == Skate.Flipped ) move = clamp( other, 0, Skate.Grab );
		else if ( what == Skate.Spun ) move = Spins + clamp( other, 1, 6 );
		else if ( what == Skate.Ground && about.w < 0.5f ) move = Grind;
		else if ( what == Skate.Aired ) move = Aired;
		else if ( what == Skate.Gapped ) move = Gap;
		if ( move < 0 ) return;
		if ( Said == Tape ) { for ( int i = 1; i < Tape; i++ ) Say[i - 1] = Say[i]; Said--; }
		Say[Said] = move; Said++; SaidAt = Now;
	}

	/// <summary>The skatepark as the HUD shows it: every seat's combo and how its last one ended, its score and place, and for the human the feed of tricks, the roll-away, and whether the spot or the last seconds double what they do.</summary>
	void Skated( Party party, float dt )
	{
		var skate = Scene.First<Skate>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = skate.IsValid() && skate.Set && party.Floor == Party.Skate && !TestSkate, skated = Skating;
		Skating = (there || TestSkate) && round;
		if ( !Skating ) { Doubled = 1; return; }
		if ( !skated )
		{
			PaidAt = -10f; WipedAt = -10f; HushAt = -10f; SaidAt = -10f; DoubledAt = -10f; StandingAt = -10f; Said = 0; SaidWas = 0; Standing = -1; Doubled = 1; Clean = 0f;
			for ( int k = 0; k < Party.Max; k++ ) { Stake[k] = Vector4.Zero; Paid[k] = new Vector4( -10f, 0f, 0f, 0f ); GainAt[k] = -10f; Banked[k] = 0f; }
			for ( int e = 0; e < Skate.Events; e++ ) Noted[e] = there ? skate.Event[e].z : 0f;
		}
		if ( TestSkate )
		{
			Vector4 ev, about;
			SkateFxDrill.Told( 0, Now - dt, Now, out ev, out about );
			if ( skated && (int)ev.w != 0 ) Heard( (int)ev.w, about );
			if ( skated && floor( Now / 9f ) != floor( (Now - dt) / 9f ) ) WipedAt = Now;
		}
		else
			for ( int e = 0; e < Skate.Events; e++ )
			{
				var ev = skate.Event[e];
				if ( ev.z <= Noted[e] ) continue;
				Noted[e] = ev.z;
				if ( (int)floor( skate.EventIs[e].x + 0.5f ) == 0 ) Heard( (int)ev.w, skate.EventIs[e] );
			}
		int cast = max( party.Players, 1 );
		for ( int k = 0; k < Party.Max; k++ )
		{
			var combo = skate.Combo[k]; var score = skate.Score[k];
			if ( TestSkate ) SkateFxDrill.Tally( k, Now, out combo, out score );
			if ( skated && combo.x > Stake[k].x + 0.5f ) GainAt[k] = Now;
			if ( skated && Stake[k].x > 0.5f && combo.x < 0.5f )
			{
				bool banked = score.x > Banked[k] + 0.5f;
				Paid[k] = new Vector4( Now, floor( Stake[k].x * Stake[k].y + 0.5f ), banked ? 1f : 2f, 0f ); PaidFrom[k] = new Vector2( Over[k].x, Over[k].y );
				if ( k == 0 )
				{
					for ( int i = 0; i < Tape; i++ ) SayWas[i] = Say[i];
					SaidWas = Said; Said = 0; HushAt = Now; Hushed = !banked;
					if ( banked ) PaidAt = Now; else WipedAt = Now;
				}
			}
			Stake[k] = combo; Banked[k] = score.x;
		}
		if ( Stake[0].x < 0.5f && Said > 0 && Now - SaidAt > 0.3f ) Said = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			int ahead = 0;
			for ( int j = 0; j < cast; j++ ) if ( j != k && (Banked[j] > Banked[k] || (Banked[j] == Banked[k] && j < k)) ) ahead++;
			Order[k] = there ? skate.Rank[k] : k < cast ? ahead : k;
		}
		int standing = clamp( Order[0], 0, Party.Max - 1 );
		if ( standing != Standing ) { if ( skated && Standing >= 0 ) { StandingAt = Now; Gained = standing < Standing; } Standing = standing; }
		Clean = Stake[0].x > 0.5f ? clamp( (Now - Stake[0].z) / Skate.BankAfter, 0f, 1f ) : 0f;
		bool last = TestSkate ? fract( Now / 14f ) > 0.6f : party.Phase == Party.Play && party.RoundSeconds - skate.Elapsed <= Skate.LastSeconds;
		bool spot = TestSkate ? fract( Now / 6f ) > 0.5f : Spotted( skate, 0 );
		int doubled = (spot ? 2 : 1) * (last ? 2 : 1);
		if ( doubled > Doubled ) DoubledAt = Now;
		Doubled = doubled;
	}

	/// <summary>The diner's burgers: how many layers each plate holds and who pries at it.</summary>
	void Dined( Party party )
	{
		var diner = Scene.First<Diner>();
		var fx = Scene.First<DinerFx>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = diner.IsValid() && diner.Set && party.Floor == Party.Diner && !TestDiner, dined = Dining;
		Dining = (there || TestDiner) && round;
		if ( !Dining ) return;
		float at = fx.IsValid() && fx.Live ? fx.Staged : Now;
		for ( int k = 0; k < Party.Max; k++ )
		{
			int layers = TestDiner ? DinerFxDrill.Height( k, at ) : diner.Height[k];
			if ( !dined ) { Stack[k] = layers; StackAt[k] = -10f; }
			if ( layers != Stack[k] ) { Stack[k] = layers; StackAt[k] = Now; }
			Robber[k] = 0;
		}
		for ( int k = 0; k < party.Players; k++ )
		{
			int whose = TestDiner ? (int)floor( DinerFxDrill.Pries( k, at ).x + 0.5f ) : (int)floor( diner.Pry[k].x + 0.5f ) - 1;
			if ( whose >= 0 && whose < Party.Max ) Robber[whose] = k + 1;
		}
	}

	/// <summary>Tic tac toe's rows: how long each seat's longest is, the moment it grows or a shape is taken out of it, how far along its swap is and whether that would win, and who leads once somebody has two in a row.</summary>
	void Lined( Party party )
	{
		var tictac = Scene.First<Tictac>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = tictac.IsValid() && tictac.Set && party.Floor == Party.Tictac && !TestTictac, stamped = Stamping;
		Stamping = (there || TestTictac) && round;
		if ( !Stamping ) return;
		float at = fract( Now / 16f ) * 16f;
		bool fresh = !stamped || (TestTictac && at < Stamped) || (there && party.Phase == Party.Intro);
		Stamped = at;
		int ahead = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			int row = k >= party.Players ? 0 : TestTictac ? Drawn( k, at ) : tictac.Best[k];
			var swap = k >= party.Players ? new Vector2( -1f, 0f ) : TestTictac ? Prised( k, at ) : new Vector2( tictac.Swap[k].x > 0.5f ? tictac.Swap[k].y : -1f, tictac.Swap[k].z );
			if ( fresh ) { RowAt[k] = -10f; LostAt[k] = -10f; }
			else if ( row > Rows[k] ) RowAt[k] = Now;
			else if ( row < Rows[k] ) { Lost[k] = Rows[k]; LostAt[k] = Now; RowAt[k] = -10f; }
			Rows[k] = row; Taking[k] = swap.x; Dire[k] = swap.y > 0.5f ? 1 : 0;
		}
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( Rows[k] < 2 ) continue;
			int before = 0;
			for ( int j = 0; j < party.Players; j++ ) if ( j != k && (Rows[j] > Rows[k] || (Rows[j] == Rows[k] && (RowAt[j] < RowAt[k] || (RowAt[j] == RowAt[k] && j < k)))) ) before++;
			if ( TestTictac ? before == 0 : tictac.Rank[k] == 0 ) ahead = k + 1;
		}
		Ahead = ahead;
	}

	/// <summary>The lift's laps: the stage of the one being played, the places on its lifts in the order they open and who stands on or rides each, how many seats are in, and the moment a lap is called, a seat steps onto a lift, is shut in or is put off, and the lap ends, ridden or empty.</summary>
	void Boarded( Party party )
	{
		var lift = Scene.First<Lift>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = lift.IsValid() && lift.Set && party.Floor == Party.Lift && !TestLift, boarded = Boarding;
		Boarding = (there || TestLift) && round;
		if ( !Boarding ) return;
		float at = fract( Now / 24f ) * 24f;
		bool fresh = !boarded || (TestLift && at < Lapped) || (there && party.Phase == Party.Intro);
		Lapped = at;
		int stage = TestLift ? Staging( at ) : lift.Stage, lap = Leg( at ), inside = 0, riders = 0;
		float into = at - Legs( lap ).y;
		bool lapping = stage == global::Lift.Lap, ended = (stage == global::Lift.Shut || stage == global::Lift.Over) && Calling == global::Lift.Lap && !fresh;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool stays = k < party.Players && (TestLift ? Stays( k, at ) : party.State[k] == Party.Alive && lift.In( k ));
			var held = !stays ? Vector2.Zero : TestLift ? Holds( k, at ) : new Vector2( lift.Seat[k].x, lift.Seat[k].y );
			int berth = clamp( (int)floor( held.x + 0.5f ), 0, global::Lift.Cars ), hold = stage == global::Lift.Over && stays ? 2 : berth == 0 ? 0 : held.y > 0.5f ? 2 : 1, was = max( Berth[k] - 1, 0 );
			bool off = Hold[k] == 1 && hold != 2 && (TestLift ? Caged( lap, was, into ) : lift.Load[was].y > 0.5f);
			if ( fresh ) { BerthAt[k] = -10f; BumpedAt[k] = -10f; RodeAt[k] = -10f; }
			else if ( hold == 2 && Hold[k] != 2 ) RodeAt[k] = Now;
			else if ( hold == 1 && (Hold[k] != 1 || berth != Berth[k]) ) BerthAt[k] = Now;
			else if ( off ) BumpedAt[k] = Now;
			Berth[k] = berth; Hold[k] = hold; Ousted[k] = stays ? 0 : 1; Crowded[k] = 0;
			if ( stays ) inside++;
			if ( hold == 2 ) riders++;
		}
		for ( int p = 0; p < Party.Max; p++ ) { Holder[p] = 0; Locked[p] = 0; Packed[p] = 0; }
		int places = 0, bays = 0;
		float last = 0f;
		for ( int n = 0; n < global::Lift.Cars; n++ )
		{
			int car = TestLift ? Hailed( lap, n ) : -1;
			if ( !TestLift )
				for ( int i = 0; i < global::Lift.Cars; i++ )
				{
					if ( lift.Doors[i].y < 0.5f ) continue;
					int before = 0;
					for ( int j = 0; j < global::Lift.Cars; j++ ) if ( j != i && lift.Doors[j].y > 0.5f && (lift.Doors[j].z < lift.Doors[i].z || (lift.Doors[j].z == lift.Doors[i].z && j < i)) ) before++;
					if ( before == n ) car = i;
				}
			if ( car < 0 ) continue;
			int takes = global::Lift.Takes( car ), taken = 0, on = 0;
			for ( int k = 0; k < Party.Max; k++ ) if ( Berth[k] == car + 1 && Hold[k] == 1 ) on++;
			if ( !TestLift ) on = max( on, (int)floor( lift.Load[car].x + 0.5f ) * (lift.Load[car].y < 0.5f ? 1 : 0) );
			if ( on > takes ) for ( int k = 0; k < Party.Max; k++ ) if ( Berth[k] == car + 1 && Hold[k] == 1 ) Crowded[k] = 1;
			if ( !TestLift ) last = max( last, lift.Doors[car].w );
			for ( int pass = 2; pass >= 1; pass-- )
				for ( int k = 0; k < Party.Max; k++ )
				{
					if ( Berth[k] != car + 1 || Hold[k] != pass || taken >= takes || places + taken >= Party.Max ) continue;
					Holder[places + taken] = k + 1; Locked[places + taken] = pass == 2 ? 1 : 0;
					taken++;
				}
			for ( int t = 0; t < takes; t++ ) if ( places + t < Party.Max ) { PipAt[places + t] = 5f + 28f * (places + t) + 6f * bays; Packed[places + t] = on > takes ? 1 : 0; }
			places += takes; bays++;
		}
		places = min( places, Party.Max );
		if ( stage == global::Lift.Over )
		{
			for ( int p = 0; p < Party.Max; p++ ) { Holder[p] = 0; Locked[p] = 0; }
			for ( int k = 0; k < Party.Max; k++ ) if ( Hold[k] == 2 ) { Holder[0] = k + 1; Locked[0] = 1; }
			places = max( places, 1 );
		}
		float gaps = 6f * max( bays - 1, 0 );
		int kept = 0;
		for ( int p = 0; p < Party.Max; p++ )
		{
			bool rides = p < places && Locked[p] != 0;
			if ( p >= places ) PipAt[p] = 15f + 28f * p + gaps;
			Kept[p] = rides ? kept : -1;
			if ( rides ) kept++;
		}
		if ( fresh ) { CalledAt = -10f; MetAt = -10f; VoidAt = -10f; }
		else if ( lapping && Calling != global::Lift.Lap ) CalledAt = Now;
		else if ( ended && riders == 0 ) VoidAt = Now;
		else if ( ended || (stage == global::Lift.Over && Calling != global::Lift.Over) ) MetAt = Now;
		if ( fresh ) FellAt = -10f;
		else if ( lapping && Calling == global::Lift.Lap && inside < Inside ) FellAt = Now;
		Inside = inside;
		Voided = stage == global::Lift.Shut && riders == 0;
		if ( lapping || fresh || Voided ) Queue = min( max( inside, places ), Party.Max );
		Berths = places; Riding = riders; Calling = stage;
		Span = 10f + 28f * Queue + gaps + (Queue > places ? 10f : 0f);
		Shutting = lapping && (TestLift ? Legs( lap ).z - at : last - party.Clock) < 1.5f;
	}

	/// <summary>The bell's rings and floor: how far each seat's ring is wound and how far through its hold or its rest it is, the moment a ring is let go or broken and a rest ends, whom each seat has put over the edge, how many rings of planks have dropped and how soon the next will, and the last seat on the floor.</summary>
	void Pealed( Party party, float dt )
	{
		var bell = Scene.First<Bell>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = bell.IsValid() && bell.Set && party.Floor == Party.Bell && !TestBell, tolled = Tolling;
		Tolling = (there || TestBell) && round;
		if ( !Tolling ) return;
		float at = fract( Now / 16f ) * 16f, clock = TestBell ? at : Now;
		bool fresh = !tolled || (TestBell && at < Chime[Deck].x) || (there && party.Phase == Party.Intro);
		for ( int k = 0; k < Party.Max; k++ )
		{
			var ring = Chime[k]; var when = Chime[Party.Max + k]; var seen = Chime[2 * Party.Max + k]; var fate = Chime[3 * Party.Max + k];
			bool seated = k < party.Players, away = seated && (TestBell ? at >= Tipping( k ).x : party.State[k] != Party.Alive);
			var hand = !seated ? Vector4.Zero : TestBell ? Hands( k, at ) : bell.Hand[k];
			var rung = !seated ? new Vector2( -100f, -100f ) : TestBell ? Rung( k, at ) : new Vector2( bell.Last[k].x, bell.Last[k].z );
			bool winds = seated && !away && hand.y > 0f;
			float from = max( rung.x, rung.y ), lull = winds || away || clock >= hand.z ? 1f : clamp( (clock - from) / max( hand.z - from, 0.05f ), 0f, 0.999f );
			int by = !seated ? -1 : TestBell ? (int)Tipping( k ).y : Now - bell.Hurt[k].y < global::Bell.Credits + 0.25f ? (int)bell.Hurt[k].x - 1 : -1;
			int tally = 0;
			if ( TestBell ) { for ( int j = 0; j < party.Players; j++ ) if ( j != k && at >= Tipping( j ).x && (int)Tipping( j ).y == k ) tally++; }
			else if ( seated ) tally = (int)floor( bell.Tally[k].w + 0.5f );
			if ( fresh ) { when = new Vector4( -10f, -10f, -10f, -10f ); ring.y = 0f; fate = away ? new Vector4( by + 1, -10f, 1f, 0f ) : Vector4.Zero; }
			else
			{
				if ( rung.x != seen.x ) { when.x = Now; ring.y = ring.x; }
				if ( rung.y != seen.y ) { when.y = Now; ring.y = ring.x; }
				if ( ring.w < 1f && lull >= 1f && !winds && !away ) when.z = Now;
				if ( tally > (int)seen.z ) when.w = Now;
				if ( away && fate.z < 0.5f ) fate = new Vector4( by + 1, Now, 1f, 0f );
				if ( !away ) fate = Vector4.Zero;
			}
			float brim = winds && hand.x >= 1f ? clamp( (clock - hand.y - global::Bell.WindSeconds) / global::Bell.HoldMost, 0f, 1f ) : 0f;
			Chime[k] = new Vector4( winds ? clamp( hand.x, 0.001f, 1f ) : 0f, ring.y, brim, lull );
			Chime[Party.Max + k] = when;
			Chime[2 * Party.Max + k] = new Vector4( rung.x, rung.y, min( tally, Party.Max - 1 ), 0f );
			Chime[3 * Party.Max + k] = fate;
		}
		var deck = Chime[Deck]; var edge = Chime[Deck + 1];
		int shed = TestBell ? (int)Shedding( at ).x : bell.Gone, victor = (TestBell ? (at >= 15f ? 0 : -1) : bell.Winner) + 1;
		float drops = TestBell ? Shedding( at ).y : bell.Drops();
		if ( fresh ) { deck.z = -10f; deck.w = 0f; edge.w = -10f; }
		else
		{
			if ( shed > (int)deck.y ) deck.z = Now;
			if ( victor != 0 && edge.z < 0.5f ) edge.w = Now;
		}
		bool sheds = shed < global::Bell.Rings && drops < 1e5f, totters = sheds && victor == 0 && drops < global::Bell.Warns && (TestBell || party.Phase == Party.Play);
		Chime[Deck] = new Vector4( at, shed, deck.z, deck.w + dt * mix( 6.5f, 1.1f, clamp( drops / global::Bell.DropEvery, 0f, 1f ) ) );
		Chime[Deck + 1] = new Vector4( sheds ? 1f : 0f, totters ? 1f : 0f, victor, edge.w );
	}

	/// <summary>The carousel's deck and seats: how far into the round it is, the arms that have come and the times it was told to be faster, the moment either changes, who last came down on each seat and how high each seat's feet are.</summary>
	void Whirled( Party party )
	{
		var carousel = Scene.First<Carousel>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = carousel.IsValid() && carousel.Set && party.Floor == Party.Carousel && !TestCarousel, whirled = Whirling;
		Whirling = (there || TestCarousel) && round;
		if ( !Whirling ) return;
		float at = fract( Now / 16f ) * 64f;
		var deck = Whirl[Rink]; var when = Whirl[Rink + 1];
		float elapsed = TestCarousel ? at : carousel.Elapsed;
		int count = 0, notches = TestCarousel ? (int)(at / global::Carousel.Notch) : carousel.Notches;
		if ( TestCarousel ) { for ( int i = 0; i < global::Carousel.Arms; i++ ) if ( at >= global::Carousel.ComesAt( i ) ) count = i + 1; }
		else count = carousel.Count;
		float solid = count <= 0 ? 0f : TestCarousel ? global::Carousel.ComesAt( count - 1 ) + global::Carousel.ArmWarns * 4f : carousel.Arm[count - 1].w;
		bool fresh = !whirled || elapsed < deck.x - 1f || (there && party.Phase == Party.Intro);
		if ( fresh ) when = new Vector4( -10f, -10f, 0f, 0f );
		else
		{
			if ( notches > (int)deck.z ) when.x = Now;
			if ( count > (int)deck.y ) when.y = Now;
		}
		Whirl[Rink] = new Vector4( elapsed, count, notches, solid );
		Whirl[Rink + 1] = when;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool seated = k < party.Players;
			var trod = Trodden( k );
			if ( !seated ) Whirl[k] = Vector4.Zero;
			else if ( TestCarousel ) Whirl[k] = new Vector4( at >= trod.x && (int)trod.y < party.Players ? trod.y + 1f : 0f, Now - (at - trod.x) / 4f, at >= Flung( k ) ? 0f : Aloft( k, at ), at >= Flung( k ) ? 1f : 0f );
			else Whirl[k] = new Vector4( carousel.Hurt[k].x, carousel.Hurt[k].y, carousel.Air[k].x, 0f );
		}
	}

	/// <summary>The pitch's points: what each seat has, and the moment one gains a point, lets a ball in, or puts one into its own goal.</summary>
	void Kicked( Party party )
	{
		var soccer = Scene.First<Soccer>();
		var fx = Scene.First<SoccerFx>();
		bool round = party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break;
		bool there = soccer.IsValid() && soccer.Set && party.Floor == Party.Soccer && !TestSoccer, kicked = Kicking;
		Kicking = (there || TestSoccer) && round;
		if ( !Kicking ) return;
		float at = SoccerFxDrill.Into( fx.IsValid() && fx.Live ? fx.Staged : Now );
		bool fresh = !kicked || (TestSoccer && at < Pitched) || (there && party.Phase == Party.Intro);
		Pitched = at;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var tally = TestSoccer ? SoccerFxDrill.Tally( k, at ) : new Vector3( soccer.Tally[k].x, soccer.Tally[k].y, soccer.Tally[k].z );
			int points = TestSoccer ? SoccerFxDrill.Points( k, at ) : soccer.Points[k], against = (int)floor( tally.y + 0.5f ), own = (int)floor( tally.z + 0.5f );
			if ( fresh ) { GoalAt[k] = -10f; LetAt[k] = -10f; OwnAt[k] = -10f; Docked[k] = 0; }
			if ( !fresh && points > Goals[k] ) GoalAt[k] = Now;
			if ( !fresh && against > LetIn[k] ) { LetAt[k] = Now; Docked[k] = points < Goals[k] ? 1 : 0; if ( own > OwnIn[k] ) OwnAt[k] = Now; }
			Goals[k] = points; LetIn[k] = against; OwnIn[k] = own;
		}
	}

	/// <summary>Where on the screen every skater's combo floats: over its head and its mark, the human's over its arrow.</summary>
	void Floated( Party party )
	{
		if ( !Skating ) return;
		var skate = Scene.First<Skate>();
		for ( int k = 0; k < Party.Max; k++ )
		{
			var rider = skate.Rider[k];
			if ( TestSkate ) { Vector4 go, ride, trick; SkateFxDrill.Pose( k, Now, out rider, out go, out ride, out trick ); }
			var on = Ui.WorldToScreen( Isl.ToSbox( new Vector3( rider.x, party.Ground + rider.y + 1f, rider.z ) ) );
			Over[k] = on.z > 0f ? new Vector3( on.x, max( on.y - (k == 0 && party.Bot[0] == 0 ? 170f : 84f), 130f ), 1f ) : Vector3.Zero;
		}
	}

	/// <summary>The skyline's pieces and the human's pad, as places on the screen.</summary>
	void Hauled( Party party )
	{
		var sky = Scene.First<Sky>();
		bool there = sky.IsValid() && sky.Set && party.Floor == Party.Sky, flew = Flying;
		Hauling = there && party.Phase == Party.Play;
		Flying = there && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		Homeward = Vector3.Zero;
		for ( int i = 0; i < Sky.Cargos; i++ ) Freight[i] = Vector3.Zero;
		if ( !Flying ) { Slung = 0; Close = false; Thrust = 1f; return; }
		for ( int i = 0; i < Sky.Crashes; i++ )
		{
			var crash = sky.Crash[i];
			int pair = (int)floor( crash.w + 0.5f );
			if ( flew && Hauling && crash.z > 0f && crash.z != CrashRead[i] && pair / 8 < Party.Max ) Tell( pair % 8, pair / 8, 0, 0, 0 );
			CrashRead[i] = crash.z;
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			var burst = sky.Burst[k];
			if ( flew && Hauling && k < party.Players && burst.z > HomeRead[k] + 0.001f ) Tell( k, Homed, (int)floor( burst.w + 0.5f ), 0, 0 );
			HomeRead[k] = burst.z;
		}
		float thrust = clamp( 1f - (sky.Burst[0].y - Now) / Sky.BurstCooldown, 0f, 1f );
		if ( !flew || thrust >= 1f != Thrust >= 1f ) ThrustAt = flew ? Now : -10f;
		Thrust = thrust;
		int hung = sky.Carries( 0 ), slung = hung >= 0 && hung < Sky.Cargos && sky.Flying( 0 ) ? clamp( (int)floor( sky.CargoIs[clamp( hung, 0, Sky.Cargos - 1 )].x + 0.5f ), 0, Sky.Kinds - 1 ) + 1 : 0;
		if ( slung != Slung ) { SlungAt = flew ? Now : -10f; if ( slung != 0 ) SlungWorth = clamp( (int)floor( sky.CargoIs[clamp( hung, 0, Sky.Cargos - 1 )].w + 0.5f ), 1, 3 ); }
		Slung = slung;
		Close = Hauling && sky.Flying( 0 ) && sky.Peril[0].x > 0.25f;
		if ( !Hauling ) return;
		float high = Party.Level( Party.Sky ) + SkyTable.Altitude;
		for ( int i = 0; i < Sky.Cargos; i++ )
		{
			var c = sky.Cargo[i];
			if ( (int)c.w != Sky.Waiting ) continue;
			var on = Ui.WorldToScreen( Isl.ToSbox( new Vector3( c.x, high, c.z ) ) );
			if ( on.z > 0f ) Freight[i] = new Vector3( on.x, on.y, sky.CargoIs[i].w );
		}
		if ( party.Bot[0] != 0 || party.State[0] != Party.Alive || !sky.Flying( 0 ) || sky.Carries( 0 ) < 0 ) return;
		var pad = Sky.TowerAt( 0 );
		var home = Ui.WorldToScreen( Isl.ToSbox( new Vector3( pad.x, high + 1f, pad.y ) ) );
		if ( home.z > 0f ) Homeward = new Vector3( home.x, home.y, 1f );
	}

	/// <summary>Where on the screen's edge it is from the human, and how near (z, 0 beyond the heartbeat's reach).</summary>
	void Scented( Party party )
	{
		Scent = Vector3.Zero;
		if ( !Tagging || It <= 0 || party.Bot[0] != 0 || party.Phase != Party.Play || party.State[0] != Party.Alive ) return;
		var me = party.At[0]; var them = party.At[It];
		float far = length( new Vector2( them.x - me.x, them.z - me.z ) );
		if ( far >= Dark.HeartReach ) return;
		var a = Ui.WorldToScreen( Isl.ToSbox( new Vector3( me.x, me.y + 1f, me.z ) ) ); var b = Ui.WorldToScreen( Isl.ToSbox( new Vector3( them.x, them.y + 1f, them.z ) ) );
		var way = new Vector2( b.x - a.x, b.y - a.y );
		float span = length( way );
		if ( span < 1f ) return;
		way /= span;
		float reach = min( Wide * 0.5f / max( abs( way.x ), 0.001f ), 540f / max( abs( way.y ), 0.001f ) );
		Scent = new Vector3( Wide * 0.5f + way.x * reach, 540f + way.y * reach, 1f - far / Dark.HeartReach );
	}

	void Follow( Party party, float dt )
	{
		Dug( party );
		Darkened( party );
		Pinned( party );
		Warred( party );
		Raced( party, dt );
		Danced( party );
		Skated( party, dt );
		Rode( party, dt );
		Hopped( party, dt );
		Dined( party );
		Kicked( party );
		Lined( party );
		Boarded( party );
		Pealed( party, dt );
		Whirled( party );
		var flood = Scene.First<Flood>();
		bool turned = party.Phase != PhaseWas, standings = party.Phase == Party.Results || (party.Phase == Party.Fall && party.Since > 0.5f);
		bool held = party.Phase == Party.Break || (party.Phase == Party.Fall && party.Since < 0.9f);
		var sky = Scene.First<Sky>();
		bool hauling = sky.IsValid() && sky.Set && party.Floor == Party.Sky && (party.Phase == Party.Intro || party.Phase == Party.Play);
		bool lapping = Racing && (party.Phase == Party.Intro || party.Phase == Party.Play), lined = (Racing && Flagged) || Skating || (Motoring && Flagged) || (Hopping && Fallen > 0);
		bool scoring = Skating && (party.Phase == Party.Intro || party.Phase == Party.Play);
		bool chasing = Motoring && (party.Phase == Party.Intro || party.Phase == Party.Play);
		bool netting = Kicking && (party.Phase == Party.Intro || party.Phase == Party.Play);
		int leader = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			Points[k] = TestScores ? Pretend[k] : hauling ? (int)sky.Load[k].z : lapping ? Laps[k] : scoring ? (int)Banked[k] : netting ? Goals[k] : party.Score[k];
			if ( !Started || (turned && (party.Phase == Party.Intro || party.Phase == Party.Lobby)) ) Before[k] = netting ? party.Score[k] : Points[k];
			if ( TestScores ) Before[k] = Pretend[k] - PretendWon[k];
			if ( !Started ) Shown[k] = party.Phase == Party.Fall || party.Phase == Party.Break ? Before[k] : Points[k];
		}
		Blipped = 0;
		for ( int k = 0; k < party.Players; k++ )
		{
			int rank = 0;
			for ( int j = 0; j < party.Players; j++ ) if ( j != k && (Points[j] > Points[k] || (Points[j] == Points[k] && j < k)) ) rank++;
			Rank[k] = rank;
			if ( lapping || chasing ? lined && Order[k] == 0 : rank == 0 && Points[k] > 0 ) leader = k + 1;
			float target = (standings ? rank : lined ? Order[k] : k) - (party.Players - 1) * 0.5f;
			Slot[k] = !Started ? new Vector2( target, 0f ) : Motion.Glide( Slot[k], target, dt );
			if ( !held && Shown[k] != Points[k] )
			{
				float was = floor( Shown[k] );
				Shown[k] = Shown[k] > Points[k] ? Points[k] : min( Shown[k] + max( scoring ? 60f : 5f, (Points[k] - Shown[k]) * (scoring ? 5f : 3f) ) * dt, (float)Points[k] );
				if ( scoring ) { if ( Shown[k] == Points[k] ) BlipAt[k] = Now; }
				else if ( floor( Shown[k] ) > was ) { BlipAt[k] = Now; Blipped = k + 1; }
			}
			float stun = party.Stunned[k];
			if ( stun > HitWas[k] + 0.05f ) HitAt[k] = Now;
			if ( TestStun == k + 1 ) HitAt[k] = Now - 0.08f;
			HitWas[k] = stun;
		}
		Leader = held ? Leader : leader;
		if ( Blipped != 0 && party.Phase != Party.Results ) Sfx.Flat( Sounds.ScoreBlip, 0.45f, 0.9f + 0.02f * Shown[Blipped - 1] );
		Rise = Motion.Glide( Rise, party.Phase == Party.Fall && party.Since > 0.3f && party.Since < party.Falls - 0.3f ? 1f : 0f, dt );
		Staged( party );

		float storey = (Party.Floors - party.Floor) * FloorsApart;
		if ( party.Phase == Party.Fall ) storey -= FloorsApart * smoothstep( 0f, 1f, party.Since / max( party.Falls, 0.1f ) );
		int number = (int)ceil( storey - 0.001f );
		if ( party.Phase == Party.Results ) number = (int)(FloorsApart * clamp( ceil( (Show - Crown - Party.FinaleHold + 1f) * Party.Floors ), 0f, (float)Party.Floors ));
		if ( number != Number )
		{
			if ( Started && (party.Phase == Party.Fall || (party.Phase == Party.Results && number > 0)) ) Sfx.Flat( Sounds.Tick, 0.25f, party.Phase == Party.Fall ? 0.7f : 0.7f + 0.01f * number );
			Number = number; NumberAt = Now;
		}

		int second = party.Phase == Party.Play && party.Left <= 5f ? (int)ceil( party.Left ) : 0;
		if ( second != Second ) { Second = second; SecondAt = Now; if ( second > 3 ) Sfx.Flat( Sounds.Tick, 0.8f, 1f ); else if ( second > 0 ) Sfx.Flat( Sounds.Countdown, 0.7f, 1f + 0.12f * (3 - second) ); }

		int carried = TestHeld != 0 ? TestHeld : flood.IsValid() ? flood.Held[0] : 0;
		if ( carried != Carried ) { Carried = carried; CarriedAt = Now; }

		if ( turned && Started )
		{
			if ( party.Phase == Party.Intro ) { Sfx.Flat( Sounds.LiftDing, 0.8f, 1f ); Sfx.Flat( Sounds.FloorSlam, 0.9f, 1f ); }
			if ( party.Phase == Party.Results ) Sfx.Flat( Sounds.FloorSlam, 0.9f, 1f );
		}
		PhaseWas = party.Phase;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		Now = party.Clock;
		if ( !Started ) { NumberAt = -10f; SecondAt = -10f; CarriedAt = -10f; LeftAt = -10f; CountAt = -10f; FrenzyAt = -10f; RolledAt = -10f; for ( int k = 0; k < Party.Max; k++ ) { BlipAt[k] = -10f; HitAt[k] = -10f; KitAt[k] = -10f; OutAt[k] = -10f; FlipAt[k] = -10f; StruckAt[k] = -10f; KindAt[k] = -10f; PerfAt[k] = -10f; } ReadyAt = -10f; GoneAt = -10f; StandingAt = -10f; LapAt = -10f; SpentAt = -10f; AstrayAt = -10f; Lamps = -1f; for ( int i = 0; i < Feeds; i++ ) FeedAt[i] = -10f; AlarmAt = -10f; DimAt = -10f; ZapAt = -10f; HidAt = -10f; It = -1; Tagger = -1; Lit = true; }
		Follow( party, min( Time.Delta, 0.05f ) );
		Started = true;
		if ( party.Phase == Party.Title || TestHide ) return;
		var wardrobe = Scene.First<Wardrobe>();
		if ( wardrobe.IsValid() && wardrobe.Open ) return;
		Ui.Begin();
		var view = View();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		Hatch = Ui.WorldToScreen( Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Roof ) + 0.3f, 0f ) ) );
		Scented( party );
		Hauled( party );
		Floated( party );
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
