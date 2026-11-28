using static Sandbox.Gpu.Glsl;

/// <summary>
/// A poker table that plays itself: four places round it and the house's dealer (the figures placed by hand with
/// Persons P0..P4; -1: nobody sits there, and that place is dealt in all the same; the last chair is the dealer's)
/// and a night of hold'em, which is a script (tools/poker-night.mjs, made into SyntyPokerNight's tables): hand after
/// hand with the cards the night gives each place, what everybody does with them and everything they say about it;
/// from the first shuffle to the last hand, and then the night again. One of them speaks at a time and the game
/// waits for it: the talk is the pace.
///
/// The cards are a deck of 52, each a thing of its own (SyntyCard with Poker set): this says where each is to lie
/// (CardAt: the table's own metres and the way it is turned; CardFace: 0 face up, 180 down; CardTip: its near end
/// lifted, degrees, while whoever has it looks at it) and the card goes there. Where a card is: in the deck, one of
/// a place's two, on the board, or in the muck. The chips are piles (SyntyPokerChips) that grow and shrink with what
/// each place has left (Stack), has out before it (Bet), and with the middle (Pot).
///
/// The layout is the table's (its own metres, y the felt's height): Spot is where a chair's two cards lie and Pile
/// where its chips stand; what it bets goes out before its cards; Middle is the board's (laid from the dealer's left
/// to his right), PotPlace, MuckPlace and DeckPlace what they say.
///
/// What they do, their right hands do (Doing, by chair; Reach, Aim and Palm are where that puts the hand, in their
/// own frame, for RagdollSkin to bend the arm to, and the back with it when the arm is short): chips pushed out, a
/// knock on the felt for a check, cards thrown to the muck, a look at their own two, the dealer's hand from the deck
/// toward each place and onto the board, cards turned up, a pot pushed out and drawn in. Look is where each has
/// their eyes: on whoever speaks, the one speaking on whoever spoke before, on their own cards while they look at
/// them, else on the middle of the table. None of it happens to two of them on the same beat: antes go in one after
/// another in an order that changes, heads come round to a speaker each in its own time (and for a dealer's call
/// mostly not at all), a pot is pushed before it is drawn.
///
/// The first chair is the empty one, and it can be taken (Chair: the seat; Sit says somebody is on it). Then the
/// night stops where it is and the table is played for real (Live), with them: limit hold'em, an ante from each
/// (Ante), bets of Small before the turn and Big from it, three raises to a street. The cards are shuffled (Dealt),
/// the three play what they hold, each their own way (Tight: what they throw away; Bold: what they bet), and say so
/// (SyntyPokerNight's Talk tables); the dealer says what the guest did, turns the board, calls the hands and pushes
/// the pot. The guest's chips are the backpack's (SyntyInventory: Purse), and their two cards stand tipped towards
/// them. What the game waits on them for is Waits (until WaitUntil; then they have checked, or folded), and what
/// they answer is Play (1 fold, 2 check or call, 3 bet or raise). When they get up the hand is played out without
/// them and the night goes on from the hand it had come to (SavedPc, Saved).
/// </summary>
[Title( "Synty poker" ), Category( "Synty" ), Icon( "style" ), Order( 34 )]
public sealed class SyntyPoker : GpuComponent
{
	public const int Chairs = 5;
	public const int House = Chairs - 1;
	[Property] public GameObject Table { get; set; }
	/// <summary>The table's own place (chart metres), and on it (its own metres) the board's middle, the pot, the muck and the deck.</summary>
	[Property] public Vector3 Origin { get; set; }
	[Property] public Vector3 Middle { get; set; }
	[Property] public Vector3 PotPlace { get; set; }
	[Property] public Vector3 MuckPlace { get; set; }
	[Property] public Vector3 DeckPlace { get; set; }
	[Property] public int P0 { get; set; } = -1;
	[Property] public int P1 { get; set; } = -1;
	[Property] public int P2 { get; set; } = -1;
	[Property] public int P3 { get; set; } = -1;
	[Property] public int P4 { get; set; } = -1;
	/// <summary>Where whoever sits on each chair is put (chart metres) and the way they face (degrees).</summary>
	[Property] public Vector3 Seat0 { get; set; }
	[Property] public Vector3 Seat1 { get; set; }
	[Property] public Vector3 Seat2 { get; set; }
	[Property] public Vector3 Seat3 { get; set; }
	[Property] public Vector3 Seat4 { get; set; }
	[Property] public float Yaw0 { get; set; }
	[Property] public float Yaw1 { get; set; }
	[Property] public float Yaw2 { get; set; }
	[Property] public float Yaw3 { get; set; }
	[Property] public float Yaw4 { get; set; }
	/// <summary>Where each chair's two cards lie and its chips stand (the table's own metres; the dealer's: where his hands work).</summary>
	[Property] public Vector3 Spot0 { get; set; }
	[Property] public Vector3 Spot1 { get; set; }
	[Property] public Vector3 Spot2 { get; set; }
	[Property] public Vector3 Spot3 { get; set; }
	[Property] public Vector3 Spot4 { get; set; }
	[Property] public Vector3 Pile0 { get; set; }
	[Property] public Vector3 Pile1 { get; set; }
	[Property] public Vector3 Pile2 { get; set; }
	[Property] public Vector3 Pile3 { get; set; }
	[Property] public Vector3 Pile4 { get; set; }
	[Property] public GameObject Chair { get; set; }
	[Property] public int Ante { get; set; } = 5;
	[Property] public int Small { get; set; } = 10;
	[Property] public int Big { get; set; } = 20;
	[Property] public int LiveStake { get; set; } = 300;
	[Property] public float ActWait { get; set; } = 30f;
	[Property] public int Slot { get; set; } = 81;
	[Property] public DataTexture MouthTrack { get; set; } = "ragdoll/voice-mouth.bin";
	/// <summary>How the guest's two cards stand before them: how far apart, how far back from where cards lie, how
	/// high, and how steeply tipped (degrees).</summary>
	[Property] public float GuestApart { get; set; } = 0.05f;
	[Property] public float GuestBack { get; set; } = 0.06f;
	[Property] public float GuestUp { get; set; } = 0.05f;
	[Property] public float GuestTip { get; set; } = -48f;

	/// <summary>Where each card is: 0 in the deck, 1 + place * 2 + which one of a place's two, 9 + its place on the board, 14 in the muck; its place in a pile; and whether its face shows.</summary>
	[Buffer( 52 )] public int[] Where;
	[Buffer( 52 )] public int[] Depth;
	[Buffer( 52 )] public int[] Up;
	[Buffer( 52 )] public Vector4[] CardAt;
	[Buffer( 52 )] public float[] CardFace;
	[Buffer( 52 )] public float[] CardTip;
	[Local, Size( 5 )] public int[] Stack;
	[Local, Size( 5 )] public int[] Bet;
	[Local, Size( 5 )] public int[] PeekUntil;
	[Local, Size( 5 )] public int[] Gesture;
	[Local, Size( 5 )] public float[] GestureTime;
	/// <summary>What each does with a hand (0 nothing, 1 a knock, 2 chips pushed out, 3 cards thrown in, 4 a look at
	/// their cards, 5 a card dealt, 6 a pot drawn in, 7 cards turned up, 8 a card to the board, 9 a pot pushed out),
	/// since when, and to where on the table.</summary>
	[Local, Size( 5 )] public int[] Doing;
	[Local, Size( 5 )] public float[] DoingAt;
	[Local, Size( 5 )] public Vector3[] DoingTo;
	[Local, Size( 5 )] public Vector4[] Reach;
	[Local, Size( 5 )] public Vector4[] Aim;
	[Local, Size( 5 )] public Vector3[] Palm;
	[Local, Size( 5 )] public Vector4[] Look;
	/// <summary>Nobody at a table does anything on the same beat as the others. OweAt: when a place puts its ante in
	/// (a tick; 0: it has). Heeds: whom each has their eyes on (a chair; -1 the table); HeedTo and HeedAt: whom they
	/// turn to next and when: a head comes round to a speaker a moment after they begin, each in its own time, and
	/// not every head for everything that is said. DrawAt / DrawWho: the pot the dealer has pushed out is drawn in.</summary>
	[Local, Size( 5 )] public int[] OweAt;
	[Local, Size( 5 )] public int[] Heeds;
	[Local, Size( 5 )] public int[] HeedTo;
	[Local, Size( 5 )] public int[] HeedAt;
	[Local] public int DrawAt;
	[Local] public int DrawWho;
	[Local] public int Pot;
	[Local] public int Pc;
	[Local] public int Due;
	[Local] public int Hand;
	[Local] public int DealLeft;
	[Local] public int BoardLeft;
	[Local] public int BoardShown;
	[Local] public int Mucked;
	[Local] public Vector4 Lips;
	/// <summary>Who is speaking (their chair; -1 nobody), who spoke before them, and where the speaker's head is.</summary>
	[Local] public int Speaker = -1;
	[Local] public int Before = -1;
	[Local] public int Speaking = -1;
	[Local] public int SpokenAt;
	[Local] public Vector3 SpeakerHead;
	[Local] public int SubtitleText;
	[Local] public int SubtitleUntil;
	[Local] public int Begun;

	[Local] public int Guest;
	[Local] public int Parted;
	[Local] public int Live;
	/// <summary>Where a hand played for real has come to: 1 the guest is welcomed, 2 antes, 3 the deal, 4 a street
	/// begins, 5 it is bet, 6 it is over, 7 and 71 to 74 the showdown, 8 nobody called, 9 the hand is over.</summary>
	[Local] public int Stage;
	[Local] public int Street;
	[Local] public int Turn;
	[Local] public int Left;
	[Local] public int Raises;
	[Local] public int Level;
	[Local] public int LiveHands;
	[Local] public int Shown;
	[Local] public int Winner;
	[Local] public int Split;
	[Local] public int Best;
	[Local] public int Broke;
	[Local, Size( 5 )] public int[] In;
	[Local, Size( 5 )] public int[] Peeked;
	[Local, Size( 13 )] public int[] Dealt;
	[Local, Size( 5 )] public int[] Saved;
	[Local] public int SavedPc;
	[Local, Size( 5 * SyntyPokerNight.Kinds )] public int[] Told;
	/// <summary>The guest: Waits, they are waited on (WaitLeft: how much of the time is left, 1 to 0); Ask, what they
	/// answered; Paid, what they have put into this hand; GuestKind, what their cards make with the board (0 high
	/// card to 8 straight flush); Outcome, how their last hand went (1 won, 2 lost, 3 shared) and Gain, by how much
	/// (Outcomes counts them).</summary>
	[Local] public int Waits;
	[Local] public int WaitUntil;
	[Local] public float WaitLeft;
	[Local] public int Ask;
	[Local] public int Prompted;
	[Local] public int Paid;
	[Local] public int GuestKind;
	[Local] public int Outcome;
	[Local] public int Gain;
	[Local] public int Outcomes;
	static readonly float[] Tight = { 0f, 0.14f, 0.42f, 0.6f, 0f };
	static readonly float[] Bold = { 0f, 0.6f, 0.75f, 0.2f, 0f };

	[Message]
	public void Sit( int on ) { if ( on == 0 && Guest != 0 ) Parted = 1; Guest = on; }
	[Message]
	public void Play( int what ) { Ask = what; }

	public int Owed => max( Level - Bet[0], 0 );
	public int Unit => Street < 2 ? Small : Big;
	public bool Raisable => Raises < 3;
	public int Middling() { int all = Pot; for ( int c = 0; c < Chairs; c++ ) all += Bet[c]; return all; }
	public Vector3 GuestRail() => Spot( 0 ) - Inward( 0 ) * 0.1f - Aside( 0 ) * 0.36f;

	public int ChairOf( int person ) => person < 0 ? -1 : person == P0 ? 0 : person == P1 ? 1 : person == P2 ? 2 : person == P3 ? 3 : person == P4 ? 4 : -1;
	int Sitter( int c ) => c == 0 ? P0 : c == 1 ? P1 : c == 2 ? P2 : c == 3 ? P3 : P4;
	Vector3 SeatAt( int c ) => c == 0 ? Seat0 : c == 1 ? Seat1 : c == 2 ? Seat2 : c == 3 ? Seat3 : Seat4;
	float YawOf( int c ) => c == 0 ? Yaw0 : c == 1 ? Yaw1 : c == 2 ? Yaw2 : c == 3 ? Yaw3 : Yaw4;
	public Vector3 Spot( int c ) => c == 0 ? Spot0 : c == 1 ? Spot1 : c == 2 ? Spot2 : c == 3 ? Spot3 : Spot4;
	public Vector3 StackAt( int c ) => c == 0 ? Pile0 : c == 1 ? Pile1 : c == 2 ? Pile2 : c == 3 ? Pile3 : Pile4;
	public Vector3 Head( int c ) => SeatAt( c ) + new Vector3( 0f, 1.2f, 0f );
	Vector3 Inward( int c )
	{
		float turn = radians( YawOf( c ) );
		return new Vector3( sin( turn ), 0f, cos( turn ) );
	}
	Vector3 Aside( int c )
	{
		var f = Inward( c );
		return new Vector3( -f.z, 0f, f.x );
	}
	public Vector3 BetAt( int c ) => Spot( c ) + Inward( c ) * 0.2f - Aside( c ) * 0.07f;
	public Vector3 PotAt() => PotPlace;
	Vector3 DeckAt() => DeckPlace;
	Vector3 BoardAt( int k ) => Middle - Aside( House ) * (0.26f - 0.13f * (float)k);
	Vector3 MuckAt() => MuckPlace;

	/// <summary>A place on the table as chair c has it: x to their left, y up from where they sit, z ahead.</summary>
	Vector3 Mine( int c, Vector3 local )
	{
		var off = Origin + local - SeatAt( c );
		float turn = radians( YawOf( c ) );
		return new Vector3( off.x * cos( turn ) - off.z * sin( turn ), off.y, off.x * sin( turn ) + off.z * cos( turn ) );
	}

	void Does( int c, int what, Vector3 to )
	{
		Doing[c] = what; DoingAt[c] = Time.Now; DoingTo[c] = to;
	}

	void Chips( int c, int dollars )
	{
		dollars = min( dollars, Stack[c] );
		Stack[c] -= dollars; Bet[c] += dollars;
		if ( c == 0 && Live != 0 && Guest != 0 )
		{
			Paid += dollars;
			var pack = Scene.First<SyntyInventory>();
			if ( pack.IsValid() ) pack.Chip( -dollars );
		}
		Does( c, 2, BetAt( c ) );
		Sound.PlayAt( SyntySounds.Slotcoin + (c + dollars) % SyntySounds.SlotcoinCount, Isl.ToSbox( PlanetSpace.ToWorld( Origin + BetAt( c ) ) ), 0.22f, 0.85f + 0.1f * fract( (float)(c + dollars) * 0.618f ), 10f / Isl.Inch );
	}

	void Gathered()
	{
		for ( int c = 0; c < Chairs; c++ ) { Pot += Bet[c]; Bet[c] = 0; }
	}

	int HoleCard( int c, int which ) => Live != 0 ? Dealt[c * 2 + which] : SyntyPokerNight.Holes[Hand * House * 2 + c * 2 + which];
	int BoardCard( int k ) => Live != 0 ? Dealt[House * 2 + k] : SyntyPokerNight.Board[Hand * 5 + k];
	static int High( int card ) => (card % 13 + 12) % 13 + 2;

	/// <summary>Story line First + s, said by who: the others turn to them, each in their own time, and the game waits.</summary>
	void Speak( int who, int s, int tick, float dt )
	{
		int said = SyntyPokerNight.First + s, line = SyntyLines.StoryFirst + said;
		float seconds = SyntyLines.Seconds[line];
		for ( int c = 0; c < Chairs; c++ )
		{
			uint roll = Random.Hash( (uint)((Pc + tick) * 8 + c), 17u );
			if ( c == who ) { if ( Before >= 0 && Before != who ) { HeedTo[c] = Before; HeedAt[c] = tick + (int)(Random.Float( roll, 0.05f, 0.35f ) / dt); } }
			else if ( c == Before || Random.Float( roll + 1u, 0f, 1f ) < (who == House ? 0.3f : 0.8f) ) { HeedTo[c] = who; HeedAt[c] = tick + (int)(Random.Float( roll, 0.12f, 0.7f ) / dt); }
		}
		Speaker = who; SpeakerHead = Head( who );
		Sound.PlayVoice( Slot, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( SpeakerHead ) ), SyntyEar.Heard( SpeakerHead ), 1f, SyntyEar.Carries / Isl.Inch );
		Speaking = line; SpokenAt = tick;
		SubtitleText = SyntyLines.StoryText + said;
		SubtitleUntil = tick + (int)((seconds + 0.4f) / dt);
		Due = tick + (int)((seconds + 0.32f) / dt);
	}

	/// <summary>One of who's ways of saying a kind of thing (SyntyPokerNight's Talk tables), the next in turn.</summary>
	void Talk( int who, int kind, int tick, float dt )
	{
		int row = who * SyntyPokerNight.Kinds + kind, count = SyntyPokerNight.TalkCount[row];
		if ( count == 0 ) return;
		int way = Told[row] % count;
		Told[row] = Told[row] + 1;
		Speak( who, SyntyPokerNight.TalkAt[row] + way, tick, dt );
	}

	static int Straight( int ranks )
	{
		if ( (ranks & (1 << 14)) != 0 ) ranks |= 2;
		for ( int top = 14; top >= 5; top-- ) if ( ((ranks >> (top - 4)) & 31) == 31 ) return top;
		return 0;
	}
	static int Kickers( int ranks, int many )
	{
		int packed = 0, got = 0;
		for ( int rank = 14; rank >= 2; rank-- ) if ( (ranks & (1 << rank)) != 0 && got < many ) { packed = packed * 16 + rank; got++; }
		return packed;
	}

	/// <summary>What two cards (none: -1) and the board's first cards are worth together, as a number that compares:
	/// the kind of hand (0 high card .. 8 straight flush) times 2^20, then what decides between two of a kind.</summary>
	int Worth( int a, int b, int shown )
	{
		int[] count = new int[15];
		int[] suited = new int[4];
		int all = 0;
		for ( int k = 0; k < shown + 2; k++ )
		{
			int card = k == 0 ? a : k == 1 ? b : Dealt[House * 2 + k - 2];
			if ( card < 0 ) continue;
			int rank = High( card ), suit = card / 13;
			count[rank] = count[rank] + 1; suited[suit] = suited[suit] | (1 << rank); all |= 1 << rank;
		}
		int flush = 0;
		for ( int suit = 0; suit < 4; suit++ )
		{
			int held = 0;
			for ( int rank = 2; rank <= 14; rank++ ) if ( (suited[suit] & (1 << rank)) != 0 ) held++;
			if ( held >= 5 ) flush = suited[suit];
		}
		if ( flush != 0 && Straight( flush ) != 0 ) return (8 << 20) | (Straight( flush ) << 16);
		int four = 0, three = 0, pair = 0, second = 0;
		for ( int rank = 14; rank >= 2; rank-- )
		{
			if ( count[rank] == 4 ) four = rank;
			else if ( count[rank] == 3 && three == 0 ) three = rank;
			else if ( count[rank] >= 2 && pair == 0 ) pair = rank;
			else if ( count[rank] >= 2 && second == 0 ) second = rank;
		}
		if ( four != 0 ) return (7 << 20) | (four << 16) | Kickers( all & ~(1 << four), 1 );
		if ( three != 0 && pair != 0 ) return (6 << 20) | (three << 16) | (pair << 12);
		if ( flush != 0 ) return (5 << 20) | Kickers( flush, 5 );
		if ( Straight( all ) != 0 ) return (4 << 20) | (Straight( all ) << 16);
		if ( three != 0 ) return (3 << 20) | (three << 16) | Kickers( all & ~(1 << three), 2 );
		if ( pair != 0 && second != 0 ) return (2 << 20) | (pair << 16) | (second << 12) | Kickers( all & ~(1 << pair) & ~(1 << second), 1 );
		if ( pair != 0 ) return (1 << 20) | (pair << 16) | Kickers( all & ~(1 << pair), 3 );
		return Kickers( all, 5 );
	}

	/// <summary>How good a place thinks its cards are, 0 to 1: before the flop by what the two are, after it by what
	/// they make with the board, and little if the board makes as much by itself.</summary>
	float Strength( int c )
	{
		int a = Dealt[c * 2], b = Dealt[c * 2 + 1];
		int hi = max( High( a ), High( b ) ), lo = min( High( a ), High( b ) );
		if ( BoardShown == 0 )
			return hi == lo ? 0.55f + 0.45f * (float)(hi - 2) / 12f
				: 0.55f * (float)(hi + lo) / 27f + (a / 13 == b / 13 ? 0.06f : 0f) + (hi - lo == 1 ? 0.04f : 0f) + (hi == 14 ? 0.08f : 0f);
		int worth = Worth( a, b, BoardShown ), mine = worth >> 20, table = Worth( -1, -1, BoardShown ) >> 20;
		float good = mine == 0 ? 0.12f + 0.1f * (float)(hi - 2) / 12f : mine == 1 ? 0.42f + 0.2f * (float)(((worth >> 16) & 15) - 2) / 12f : mine == 2 ? 0.68f : mine == 3 ? 0.8f : 0.93f;
		return mine <= table ? min( good, 0.3f + 0.1f * (float)(hi - 2) / 12f ) : good;
	}

	int Alive() { int n = 0; for ( int c = 0; c < House; c++ ) n += In[c]; return n; }
	int After( int c ) { for ( int k = 1; k <= House; k++ ) if ( In[(c + k) % House] != 0 ) return (c + k) % House; return c; }

	/// <summary>A place does one of the three things (1 fold, 2 check or call, 3 bet or raise), and it is said.</summary>
	void Act( int c, int what, int tick, float dt )
	{
		int owe = Level - Bet[c];
		if ( what == 1 && owe <= 0 ) what = 2;
		if ( what == 3 && (Raises >= 3 || Stack[c] <= owe) ) what = 2;
		uint roll = Random.Hash( (uint)(tick * 8 + c), 43u );
		bool says = c == 0 || what != 2 || Random.Float( roll, 0f, 1f ) < 0.6f;
		if ( what == 1 )
		{
			for ( int k = 0; k < 52; k++ ) if ( Where[k] == 1 + c * 2 || Where[k] == 2 + c * 2 ) { Where[k] = 14; Up[k] = 0; Mucked++; Depth[k] = Mucked; }
			Does( c, 3, MuckAt() );
			Sound.PlayAt( SyntySounds.Packput, Isl.ToSbox( PlanetSpace.ToWorld( Origin + MuckAt() ) ), 0.28f, 1.1f, 10f / Isl.Inch );
			In[c] = 0; Left--;
		}
		else if ( what == 3 )
		{
			Level += Street < 2 ? Small : Big; Raises++;
			Chips( c, Level - Bet[c] );
			Left = Alive() - 1;
		}
		else if ( owe > 0 ) { Chips( c, owe ); Left--; }
		else
		{
			Does( c, 1, Spot( c ) );
			Sound.PlayAt( SyntySounds.Putdown, Isl.ToSbox( PlanetSpace.ToWorld( Origin + Spot( c ) ) ), 0.3f, 0.8f, 10f / Isl.Inch );
			Left--;
		}
		Due = tick + (int)(Random.Float( roll + 3u, 0.8f, 1.5f ) / dt);
		if ( says ) Talk( c == 0 ? House : c, c == 0 ? (what == 1 ? 35 : what == 3 ? 34 : owe > 0 ? 33 : 32) : what == 1 ? 3 : what == 3 ? 2 : owe > 0 ? 1 : 0, tick, dt );
		Turn = After( c );
	}

	/// <summary>The pot goes to whoever the Split's bits say (one, or shared), pushed out by the dealer to the first of them.</summary>
	void Award( int tick, float dt )
	{
		Gathered();
		int first = (Split & 1) != 0 ? 0 : (Split & 2) != 0 ? 1 : (Split & 4) != 0 ? 2 : 3;
		Does( House, 9, PotAt() + (StackAt( first ) - PotAt()) * 0.5f );
		DrawWho = first; DrawAt = tick + (int)(0.6f / dt);
		int sharers = (Split & 1) + ((Split >> 1) & 1) + ((Split >> 2) & 1) + ((Split >> 3) & 1);
		if ( Paid > 0 && (In[0] != 0 || (Split & 1) != 0) )
		{
			bool theirs = (Split & 1) != 0;
			Outcome = theirs ? (sharers > 1 ? 3 : 1) : 2;
			Gain = (theirs ? Pot / sharers : 0) - Paid;
			Outcomes++;
		}
	}

	void Played( int tick, float dt )
	{
		var pack = Scene.First<SyntyInventory>();
		int purse = pack.IsValid() ? pack.Purse : 0;
		if ( Stage == 1 )
		{
			Talk( House, 9, tick, dt );
			Stage = 11;
		}
		else if ( Stage == 11 )
		{
			Talk( 1 + LiveHands % 3, 6, tick, dt );
			Stage = 2;
		}
		else if ( Stage == 2 )
		{
			if ( Guest == 0 )
			{
				// they have got up: the night, from the hand it had come to
				Live = 0; Pc = SavedPc; Pot = 0; Waits = 0;
				for ( int c = 0; c < Chairs; c++ ) { Stack[c] = Saved[c]; Bet[c] = 0; In[c] = 0; }
				for ( int k = 0; k < 52; k++ ) { Where[k] = 0; Up[k] = 0; Depth[k] = k; }
				Due = tick + (int)(2f / dt);
				return;
			}
			for ( int c = 1; c < House; c++ ) { if ( Stack[c] < Ante + Big * 3 ) Stack[c] = LiveStake; In[c] = 1; Peeked[c] = 0; }
			In[0] = purse >= Ante ? 1 : 0;
			Paid = 0; Outcome = 0; GuestKind = 0; Split = 0;
			if ( In[0] == 0 && Broke == 0 ) { Broke = 1; Talk( House, 36, tick, dt ); return; }
			if ( In[0] != 0 ) Broke = 0;
			for ( int c = 0; c < House; c++ )
				if ( In[c] != 0 ) OweAt[c] = tick + (int)((0.12f + 0.42f * (float)((c + LiveHands * 3) % House) + Random.Float( Random.Hash( (uint)(tick * 8 + c), 5u ), 0f, 0.2f )) / dt);
			Stage = 3;
			Due = tick + (int)(2.3f / dt);
			if ( LiveHands % 2 == 0 ) Talk( House, 10, tick, dt );
		}
		else if ( Stage == 3 )
		{
			uint taken = 0u, more = 0u;
			for ( int k = 0; k < 13; k++ )
			{
				int card = (int)(Random.Hash( (uint)(tick * 16 + k), 71u ) % 52u);
				for ( int tries = 0; tries < 52; tries++ )
				{
					bool used = card < 32 ? (taken & (1u << card)) != 0u : (more & (1u << (card - 32))) != 0u;
					if ( !used ) break;
					card = (card + 1) % 52;
				}
				if ( card < 32 ) taken |= 1u << card; else more |= 1u << (card - 32);
				Dealt[k] = card;
			}
			for ( int k = 0; k < 52; k++ ) { Where[k] = 0; Up[k] = 0; Depth[k] = (k * 37 + LiveHands * 11 + tick) % 52; }
			for ( int c = 0; c < Chairs; c++ ) PeekUntil[c] = 0;
			DealLeft = House * 2; BoardLeft = 0; BoardShown = 0; Mucked = 0; Street = 0;
			Stage = 4;
			Due = tick + (int)(1.6f / dt);
		}
		else if ( Stage == 4 )
		{
			Gathered();
			Level = 0; Raises = 0; Left = Alive(); Turn = After( (LiveHands + House - 1) % House ); Waits = 0;
			if ( In[0] != 0 ) GuestKind = Worth( Dealt[0], Dealt[1], BoardShown ) >> 20;
			Stage = 5;
		}
		else if ( Stage == 5 )
		{
			if ( Alive() <= 1 ) { Stage = 8; Waits = 0; return; }
			if ( Left <= 0 ) { Stage = 6; Waits = 0; return; }
			int c = Turn;
			if ( In[c] == 0 ) { Turn = After( c ); return; }
			if ( Stack[c] <= 0 ) { Left--; Turn = After( c ); return; }
			if ( c == 0 )
			{
				if ( Guest == 0 ) { Waits = 0; Act( 0, 1, tick, dt ); if ( In[0] != 0 ) { In[0] = 0; Left = max( Left, 0 ); } return; }
				if ( Waits == 0 )
				{
					Waits = 1; Ask = 0; Prompted = 0; WaitUntil = tick + (int)(ActWait / dt);
					for ( int n = 1; n < House; n++ ) if ( Random.Float( Random.Hash( (uint)(tick * 8 + n), 61u ), 0f, 1f ) < 0.6f ) { HeedTo[n] = 0; HeedAt[n] = tick + (int)(Random.Float( Random.Hash( (uint)(tick * 8 + n), 62u ), 0.2f, 1.4f ) / dt); }
					return;
				}
				if ( Ask != 0 ) { Waits = 0; Act( 0, Ask, tick, dt ); Ask = 0; return; }
				if ( tick >= WaitUntil ) { Waits = 0; Act( 0, 1, tick, dt ); return; }
				if ( Prompted == 0 && tick > WaitUntil - (int)((ActWait - 8f) / dt) ) { Prompted = 1; Talk( House, 11, tick, dt ); }
				return;
			}
			if ( Street == 0 && Peeked[c] == 0 )
			{
				Peeked[c] = 1; PeekUntil[c] = tick + (int)(1.6f / dt); Does( c, 4, Spot( c ) );
				Due = tick + (int)(1.3f / dt);
				return;
			}
			float good = Strength( c ), luck = Random.Float( Random.Hash( (uint)(tick * 8 + c), 41u ), 0f, 1f );
			int owe = Level - Bet[c];
			int what = owe <= 0 ? (good + luck * 0.35f * Bold[c] > 0.62f ? 3 : 2)
				: good + luck * 0.3f < Tight[c] * (0.75f + 0.2f * (float)Raises) ? 1 : good + luck * 0.25f * Bold[c] > 0.8f ? 3 : 2;
			Act( c, what, tick, dt );
		}
		else if ( Stage == 6 )
		{
			if ( Street == 3 ) { Stage = 7; return; }
			Gathered();
			Street++;
			BoardLeft = Street == 1 ? 3 : 1;
			Stage = 4;
			Due = tick + (int)(0.7f / dt);
			Talk( House, 11 + Street, tick, dt );
		}
		else if ( Stage == 7 )
		{
			Gathered();
			Shown = 0; Stage = 71;
			Talk( House, 15, tick, dt );
		}
		else if ( Stage == 71 )
		{
			for ( int c = Shown; c < House; c++ )
			{
				if ( In[c] == 0 ) continue;
				for ( int k = 0; k < 52; k++ ) if ( Where[k] == 1 + c * 2 || Where[k] == 2 + c * 2 ) Up[k] = 1;
				Does( c, 7, Spot( c ) );
				Sound.PlayAt( SyntySounds.Packput, Isl.ToSbox( PlanetSpace.ToWorld( Origin + Spot( c ) ) ), 0.3f, 1.25f, 10f / Isl.Inch );
				Shown = c + 1;
				Due = tick + (int)(0.9f / dt);
				return;
			}
			Best = 0; Split = 0;
			for ( int c = 0; c < House; c++ )
			{
				if ( In[c] == 0 ) continue;
				int worth = Worth( Dealt[c * 2], Dealt[c * 2 + 1], 5 );
				if ( worth > Best ) { Best = worth; Split = 1 << c; }
				else if ( worth == Best ) Split |= 1 << c;
			}
			Stage = 72;
			Due = tick + (int)(0.5f / dt);
		}
		else if ( Stage == 72 )
		{
			Talk( House, 16 + (Best >> 20), tick, dt );
			Stage = 73;
		}
		else if ( Stage == 73 )
		{
			Winner = (Split & 1) != 0 ? 0 : (Split & 2) != 0 ? 1 : (Split & 4) != 0 ? 2 : 3;
			bool shared = Split != (1 << Winner);
			Award( tick, dt );
			Stage = 74;
			Due = tick + (int)(1.6f / dt);
			Talk( House, shared ? 31 : 25 + Winner, tick, dt );
		}
		else if ( Stage == 74 )
		{
			uint roll = Random.Hash( (uint)(tick * 8), 47u );
			int other = 1 + (int)(roll % 3u);
			Stage = 9;
			if ( Winner == 0 ) Talk( other, 8, tick, dt );
			else if ( Random.Float( roll + 1u, 0f, 1f ) < 0.6f ) Talk( Winner, 4, tick, dt );
			else if ( other != Winner && In[other] != 0 ) Talk( other, 5, tick, dt );
		}
		else if ( Stage == 8 )
		{
			Winner = After( 0 );
			if ( In[0] != 0 ) Winner = 0;
			Split = 1 << Winner;
			Award( tick, dt );
			Stage = 9;
			Due = tick + (int)(1.6f / dt);
			Talk( House, LiveHands % 2 == 0 ? 29 : 25 + Winner, tick, dt );
		}
		else if ( Stage == 9 )
		{
			LiveHands++;
			Stage = 2;
			Due = tick + (int)(2.6f / dt);
			if ( Guest == 0 && Parted != 0 ) { Parted = 0; Talk( House, 30, tick, dt ); }
		}
	}

	[Local] public int Hushed;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (somebody of this has been knocked down or shot: nothing more is said or done here)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() && (gone.Gone( P0 ) || gone.Gone( P1 ) || gone.Gone( P2 ) || gone.Gone( P3 ) || gone.Gone( P4 )) )
		{
			if ( Hushed == 0 ) { Hushed = 1; SubtitleUntil = 0; Sound.Stop( Slot, 0.1f ); Speaker = -1; Speaking = -1; Lips = new Vector4( 0f, 0f, 0f, 0f ); }
			return;
		}
		if ( Begun == 0 )
		{
			Begun = 1; Speaking = -1; Speaker = -1; Before = -1; Pc = 0; Pot = 0; SavedPc = 0;
			for ( int c = 0; c < Chairs; c++ ) { Stack[c] = c < House ? SyntyPokerNight.Stake : 0; Saved[c] = Stack[c]; Bet[c] = 0; Gesture[c] = -1; DoingAt[c] = -100f; Heeds[c] = -1; HeedTo[c] = -1; }
			for ( int k = 0; k < 52; k++ ) { Where[k] = 0; Depth[k] = k; Up[k] = 0; }
			Due = tick + (int)(2f / dt);
		}
		if ( Live != 0 && Guest != 0 )
		{
			var purse = Scene.First<SyntyInventory>();
			if ( purse.IsValid() ) Stack[0] = purse.Purse;
		}
		WaitLeft = Waits == 0 ? 0f : clamp( (float)(WaitUntil - tick) * dt / ActWait, 0f, 1f );
		if ( tick < SubtitleUntil && Speaker >= 0 ) SyntyEar.Follow( Slot, SpeakerHead );
		if ( Speaking >= 0 )
		{
			float into = (float)(tick - SpokenAt) * dt;
			if ( into > SyntyLines.Seconds[Speaking] )
			{
				// said: eyes stay where they are a while, each pair as long as it likes, and go back to the table
				for ( int c = 0; c < Chairs; c++ )
					if ( c == Speaker || Heeds[c] == Speaker || (HeedAt[c] != 0 && HeedTo[c] == Speaker) ) { HeedTo[c] = -1; HeedAt[c] = tick + (int)(Random.Float( Random.Hash( (uint)(Pc * 8 + c), 29u ), 0.5f, 2.6f ) / dt); }
				Speaking = -1; Before = Speaker; Speaker = -1;
			}
			else
			{
				float t = into * SyntyLines.MouthRate;
				int k = (int)t;
				Lips = k < SyntyLines.MouthSamples - 1 ? MouthTrack.Load( k, Speaking ) + (MouthTrack.Load( k + 1, Speaking ) - MouthTrack.Load( k, Speaking )) * (t - (float)k) : new Vector4( 0f, 0f, 0f, 0f );
			}
		}
		if ( Speaking < 0 ) Lips = new Vector4( 0f, 0f, 0f, 0f );

		// where every card is to lie
		for ( int k = 0; k < 52; k++ )
		{
			int at = Where[k];
			var lies = DeckAt() + new Vector3( 0f, (float)Depth[k] * 0.0009f, 0f );
			float turned = YawOf( House ), tipped = 0f;
			if ( at >= 1 && at <= 8 )
			{
				int c = (at - 1) / 2, which = (at - 1) % 2;
				var f = Inward( c );
				bool lifted = tick < PeekUntil[c] && Up[k] == 0;
				bool held = c == 0 && Live != 0 && Guest != 0 && Up[k] == 0;
				lies = Spot( c ) + Aside( c ) * (which == 0 ? -0.036f : 0.036f) - f * (lifted ? 0.03f : 0f) + new Vector3( 0f, lifted ? 0.03f : 0f, 0f );
				turned = YawOf( c ) + (which == 0 ? 4f : -4f);
				tipped = lifted ? -38f : 0f;
				if ( held )
				{
					lies = Spot( c ) + Aside( c ) * (which == 0 ? -GuestApart : GuestApart) - f * GuestBack + new Vector3( 0f, GuestUp, 0f );
					turned = YawOf( c );
					tipped = GuestTip;
				}
			}
			else if ( at >= 9 && at <= 13 ) { lies = BoardAt( at - 9 ); turned = YawOf( House ) + 180f; }
			else if ( at == 14 ) { lies = MuckAt() + new Vector3( 0f, (float)Depth[k] * 0.0009f, 0f ); turned = YawOf( House ) + 37f * fract( (float)k * 0.618f ) - 18f; }
			CardAt[k] = new Vector4( lies.x, lies.y, lies.z, turned );
			CardFace[k] = Up[k] != 0 || (at >= 1 && at <= 2 && Live != 0 && Guest != 0) ? 0f : 180f;
			CardTip[k] = tipped;
		}

		// the hands, and the eyes
		for ( int c = 0; c < Chairs; c++ )
		{
			float since = Time.Now - DoingAt[c];
			var shoulder = new Vector3( -0.18f, 0.9f, 0.02f );
			var there = Mine( c, Spot( c ) );
			var fingers = new Vector3( 0f, -0.3f, 0.95f );
			var palm = new Vector3( 0f, -1f, 0f );
			float now = 0f, curl = 0.2f, lasts = Doing[c] == 1 ? 1.1f : Doing[c] == 2 ? 0.9f : Doing[c] == 4 ? 1.6f : Doing[c] == 6 ? 1.4f : Doing[c] == 9 ? 1.2f : Doing[c] == 5 ? 0.5f : 0.7f;
			if ( Doing[c] != 0 && since < lasts )
			{
				float along = smoothstep( 0.1f, 0.75f, since / lasts ), lift = 0.05f;
				var from = Spot( c );
				var to = DoingTo[c];
				if ( Doing[c] == 1 ) { from = Spot( c ) + Inward( c ) * 0.1f; to = from; lift = 0.03f + 0.07f * abs( sin( max( since - 0.18f, 0f ) * 8.5f ) ) * (1f - smoothstep( 0.75f, 0.9f, since )); curl = 0.75f; }
				else if ( Doing[c] == 2 ) { from = StackAt( c ); curl = 0.35f; }
				else if ( Doing[c] == 3 ) { curl = 0.3f; }
				else if ( Doing[c] == 4 ) { from = Spot( c ) - Inward( c ) * 0.06f; to = from; lift = 0.05f; curl = 0.4f; palm = normalize( new Vector3( 0.3f, -0.6f, 0.75f ) ); }
				else if ( Doing[c] == 5 || Doing[c] == 8 ) { from = DeckAt(); curl = 0.35f; }
				else if ( Doing[c] == 6 ) { from = PotAt() + (StackAt( c ) - PotAt()) * 0.45f; to = StackAt( c ); curl = 0.1f; }
				else if ( Doing[c] == 9 ) { from = PotAt(); curl = 0.1f; }
				there = Mine( c, from + (to - from) * along ) + new Vector3( 0f, lift, 0f );
				fingers = normalize( new Vector3( there.x - shoulder.x, -0.28f, max( there.z, 0.1f ) ) );
				// (a card dealt follows the one before it: the hand stays out over the deck between them)
				now = (Doing[c] == 5 ? 1f : smoothstep( 0f, 0.18f, since / lasts )) * (1f - smoothstep( 0.8f, 1f, since / lasts ));
			}
			// as far as an arm and a back bent to it go
			var arm = there - shoulder;
			float far = length( arm );
			if ( far > 0.8f ) there = shoulder + arm / far * 0.8f;
			var was = Reach[c];
			var held = was.w < 0.03f ? there : new Vector3( was.x, was.y, was.z ) + (there - new Vector3( was.x, was.y, was.z )) * min( dt * 16f, 1f );
			if ( now > 0f )
			{
				Reach[c] = new Vector4( held.x, held.y, held.z, was.w + (now - was.w) * min( dt * 12f, 1f ) );
				Aim[c] = new Vector4( fingers.x, fingers.y, fingers.z, curl );
				Palm[c] = palm;
			}
			else Reach[c] = new Vector4( was.x, was.y, was.z, was.w - was.w * min( dt * 7f, 1f ) );
			if ( HeedAt[c] != 0 && tick >= HeedAt[c] ) { Heeds[c] = HeedTo[c]; HeedAt[c] = 0; }
			var eyes = Origin + Middle;
			if ( tick < PeekUntil[c] ) eyes = Origin + Spot( c );
			else if ( Heeds[c] >= 0 && Heeds[c] != c ) eyes = Head( Heeds[c] );
			Look[c] = new Vector4( eyes.x, eyes.y, eyes.z, 1f );
			if ( OweAt[c] != 0 && tick >= OweAt[c] ) { OweAt[c] = 0; Chips( c, Live != 0 ? Ante : 1 ); }
		}
		if ( DrawAt != 0 && tick >= DrawAt )
		{
			DrawAt = 0;
			if ( Live != 0 )
			{
				int sharers = (Split & 1) + ((Split >> 1) & 1) + ((Split >> 2) & 1) + ((Split >> 3) & 1);
				for ( int c = 1; c < House; c++ ) if ( (Split & (1 << c)) != 0 ) Stack[c] += Pot / max( sharers, 1 );
				var pack = Scene.First<SyntyInventory>();
				if ( (Split & 1) != 0 && Guest != 0 && pack.IsValid() ) pack.Chip( Pot / max( sharers, 1 ) );
			}
			else Stack[DrawWho] += Pot;
			Pot = 0;
			Does( DrawWho, 6, StackAt( DrawWho ) );
			Sound.PlayAt( SyntySounds.Slotcoin, Isl.ToSbox( PlanetSpace.ToWorld( Origin + StackAt( DrawWho ) ) ), 0.28f, 0.8f, 10f / Isl.Inch );
		}
		if ( tick < Due || Speaking >= 0 ) return;

		// a hand being dealt: twice round the table from the dealer's left, the empty place too
		if ( DealLeft > 0 )
		{
			int n = House * 2 - DealLeft, c = n % House, card = HoleCard( c, n / House );
			Where[card] = 1 + c * 2 + n / House;
			DealLeft--;
			Does( House, 5, Spot( c ) );
			Sound.PlayAt( SyntySounds.Packput, Isl.ToSbox( PlanetSpace.ToWorld( Origin + Middle ) ), 0.3f, 1.5f + 0.2f * fract( (float)n * 0.618f ), 10f / Isl.Inch );
			Due = tick + (int)((DealLeft > 0 ? 0.3f : 0.9f) / dt);
			return;
		}
		if ( BoardLeft > 0 )
		{
			int card = BoardCard( BoardShown );
			Where[card] = 9 + BoardShown; Up[card] = 1;
			Does( House, 8, BoardAt( BoardShown ) );
			BoardShown++; BoardLeft--;
			Sound.PlayAt( SyntySounds.Packput, Isl.ToSbox( PlanetSpace.ToWorld( Origin + Middle ) ), 0.32f, 1.3f, 10f / Isl.Inch );
			Due = tick + (int)((BoardLeft > 0 ? 0.42f : 1f) / dt);
			return;
		}
		if ( Live != 0 ) { Played( tick, dt ); return; }
		if ( Guest != 0 )
		{
			// somebody has taken the chair: the night stops here, the table is cleared and played for real
			Live = 1; Stage = 1; LiveHands = 0; Pot = 0; DrawAt = 0; Waits = 0; Parted = 0; Broke = 0; Outcome = 0;
			for ( int c = 0; c < Chairs; c++ ) { Stack[c] = c > 0 && c < House ? LiveStake : 0; Bet[c] = 0; In[c] = 0; OweAt[c] = 0; PeekUntil[c] = 0; }
			for ( int k = 0; k < 52; k++ ) { Where[k] = 0; Up[k] = 0; Depth[k] = k; }
			DealLeft = 0; BoardLeft = 0; BoardShown = 0;
			Due = tick + (int)(0.8f / dt);
			return;
		}
		if ( Pc >= SyntyPokerNight.Count )
		{
			// another night: every place has what it began with
			Pc = 0; Pot = 0; SavedPc = 0;
			for ( int c = 0; c < Chairs; c++ ) { Stack[c] = c < House ? SyntyPokerNight.Stake : 0; Saved[c] = Stack[c]; Bet[c] = 0; }
			return;
		}
		int verb = SyntyPokerNight.Verb[Pc], who = SyntyPokerNight.Who[Pc], arg = SyntyPokerNight.Arg[Pc];
		float secs = SyntyPokerNight.Secs[Pc];
		Pc++;
		if ( verb == 0 )
		{
			// the cards gathered and shuffled, and a new hand dealt
			Gathered();
			for ( int k = 0; k < 52; k++ ) { Where[k] = 0; Up[k] = 0; Depth[k] = (k * 37 + arg * 11) % 52; }
			Hand = arg; DealLeft = House * 2; BoardLeft = 0; BoardShown = 0; Mucked = 0;
			for ( int c = 0; c < Chairs; c++ ) PeekUntil[c] = 0;
			Due = tick + (int)(1.8f / dt);
		}
		else if ( verb == 1 )
		{
			SavedPc = Pc - 1;
			for ( int c = 0; c < Chairs; c++ ) Saved[c] = Stack[c] + Bet[c];
			// each in their own time, and in another order every hand
			for ( int c = 0; c < House; c++ )
				if ( Sitter( c ) >= 0 ) OweAt[c] = tick + (int)((0.12f + 0.42f * (float)((c + Hand * 3 + Pc) % House) + Random.Float( Random.Hash( (uint)(Pc * 8 + c), 5u ), 0f, 0.2f )) / dt);
			Due = tick + (int)(2.3f / dt);
		}
		else if ( verb == 2 )
		{
			Speak( who, arg, tick, dt );
		}
		else if ( verb == 3 ) Due = tick + (int)(secs / dt);
		else if ( verb == 4 ) { PeekUntil[who] = tick + (int)(1.6f / dt); Does( who, 4, Spot( who ) ); Due = tick + (int)(1.3f / dt); }
		else if ( verb == 5 ) { Chips( who, arg ); Due = tick + (int)(0.8f / dt); }
		else if ( verb == 6 ) { Chips( who, Stack[who] ); Due = tick + (int)(1.2f / dt); }
		else if ( verb == 7 )
		{
			Does( who, 1, Spot( who ) );
			Sound.PlayAt( SyntySounds.Putdown, Isl.ToSbox( PlanetSpace.ToWorld( Origin + Spot( who ) ) ), 0.3f, 0.8f, 10f / Isl.Inch );
			Due = tick + (int)(0.9f / dt);
		}
		else if ( verb == 8 )
		{
			for ( int k = 0; k < 52; k++ ) if ( Where[k] == 1 + who * 2 || Where[k] == 2 + who * 2 ) { Where[k] = 14; Up[k] = 0; Mucked++; Depth[k] = Mucked; }
			Does( who, 3, MuckAt() );
			Sound.PlayAt( SyntySounds.Packput, Isl.ToSbox( PlanetSpace.ToWorld( Origin + MuckAt() ) ), 0.28f, 1.1f, 10f / Isl.Inch );
			Due = tick + (int)(0.8f / dt);
		}
		else if ( verb == 9 || verb == 10 || verb == 11 )
		{
			Gathered();
			BoardLeft = verb == 9 ? 3 : 1;
			Due = tick + (int)(0.7f / dt);
		}
		else if ( verb == 12 )
		{
			for ( int k = 0; k < 52; k++ ) if ( Where[k] == 1 + who * 2 || Where[k] == 2 + who * 2 ) Up[k] = 1;
			Does( Sitter( who ) >= 0 ? who : House, 7, Spot( who ) );
			Sound.PlayAt( SyntySounds.Packput, Isl.ToSbox( PlanetSpace.ToWorld( Origin + Spot( who ) ) ), 0.3f, 1.25f, 10f / Isl.Inch );
			Due = tick + (int)(0.9f / dt);
		}
		else if ( verb == 13 )
		{
			// the dealer pushes it out; whoever it is for draws it in after that
			Gathered();
			Does( House, 9, PotAt() + (StackAt( who ) - PotAt()) * 0.5f );
			DrawWho = who; DrawAt = tick + (int)(0.6f / dt);
			Due = tick + (int)(2f / dt);
		}
		else if ( verb == 14 ) { Gesture[who] = arg; GestureTime[who] = Time.Now; }
	}
}
