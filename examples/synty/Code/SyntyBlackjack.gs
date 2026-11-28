using static Sandbox.Gpu.Glsl;

/// <summary>
/// A blackjack table that plays itself, with real cards: a dealer and two players (the figures placed by hand with
/// Persons Dealer, Risky and Cautious) and a deck of 52 cards, each a thing of its own on the Table (SyntyCard: the
/// card asks where it lies, Place, and goes there). The deck is shuffled, two cards are dealt to each and to the
/// dealer (one of hers face down), the players have their turns, the dealer turns her card over and draws to
/// seventeen, the cards are gathered onto the discards, and round follows round until the deck runs low and is
/// shuffled again.
///
/// The players are who they are. Risky cannot leave it alone: another card on anything short of nineteen, as often as
/// not on nineteen too, loudly. Cautious stays on twelve and cannot believe what he is watching, and says so: before
/// the card when Risky hits on fifteen or more, after it when that goes wrong, and when it does not. The dealer says
/// what a dealer says. One of them speaks at a time (SyntyLines.Table*, tools/voice-story.mjs), and the game waits
/// for it: the talk is the pace.
///
/// The chair between the two is free (Chair). Whoever sits down on it is a guest at the table (Sit; in Palm Island
/// PalmCasino seats the walker): the dealer says so, and from the next hand waits a little for their bet (Bet: what
/// they put on every hand until they say otherwise; chips out of the backpack, SyntyInventory, onto the felt). With a bet down the guest is dealt in between the two, has
/// their turn after Risky (Play: a card, stay, or double on their first two), and is paid when the dealer has played:
/// even money, three to two for a blackjack, the bet back for a push. Without one the hand goes on without them. The
/// two have a word for how the guest plays as they have for each other.
///
/// Hands: 0 the dealer's, 1 Risky's, 2 Cautious's, 3 the guest's. Layout: where the deck, the discards and each hand
/// lie, in the Table's own metres (y: the felt's height): the dealer's cards on the felt before her chip tray, not on it.
///
/// What they say they do, they do (Doing, by seat: 0 the dealer, 1 Risky, 2 Cautious): a player who wants a card taps
/// the felt before them, one who stays passes a flat hand over it; the dealer's hand goes from the deck toward whoever
/// the card is for, to her own card as she turns it, and across the felt to the discards as she gathers. Reach, Aim
/// and Palm are where that puts each right hand (their own frame: x to their left, y up from where they stand or
/// sit, z ahead), which RagdollSkin bends the arm to; a hand that cannot get there goes as far as the arm does.
/// </summary>
[Title( "Synty blackjack" ), Category( "Synty" ), Icon( "style" ), Order( 34 )]
public sealed class SyntyBlackjack : GpuComponent
{
	[Property] public GameObject Table { get; set; }
	[Property] public int Dealer { get; set; } = 9;
	[Property] public int Risky { get; set; } = 10;
	[Property] public int Cautious { get; set; } = 11;
	[Property] public Vector3 HeadDealer { get; set; }
	[Property] public Vector3 HeadRisky { get; set; }
	[Property] public Vector3 HeadCautious { get; set; }
	/// <summary>The middle of the felt (chart metres): where they look while nobody speaks.</summary>
	[Property] public Vector3 Felt { get; set; }
	[Property] public Vector3 DeckAt { get; set; } = new Vector3( 0.8f, 1.003f, 0.22f );
	[Property] public Vector3 DiscardAt { get; set; } = new Vector3( -0.8f, 1.003f, 0.22f );
	[Property] public Vector3 DealerAt { get; set; } = new Vector3( -0.12f, 1.003f, 0.6f );
	[Property] public Vector3 RiskyAt { get; set; } = new Vector3( -0.52f, 1.003f, 0.98f );
	[Property] public Vector3 CautiousAt { get; set; } = new Vector3( 0.3f, 1.003f, 0.98f );
	/// <summary>The guest's chair (the scene's), where their cards lie and where their bet stands.</summary>
	[Property] public GameObject Chair { get; set; }
	[Property] public Vector3 GuestAt { get; set; } = new Vector3( -0.11f, 1.003f, 1.04f );
	[Property] public Vector3 StakeAt { get; set; } = new Vector3( -0.24f, 1.003f, 1.03f );
	/// <summary>The table's own place (chart metres), where each of the three stands or sits, and the way each faces (degrees).</summary>
	[Property] public Vector3 Origin { get; set; }
	[Property] public Vector3 SeatDealer { get; set; }
	[Property] public Vector3 SeatRisky { get; set; }
	[Property] public Vector3 SeatCautious { get; set; }
	[Property] public float YawDealer { get; set; }
	[Property] public float YawRisky { get; set; } = 180f;
	[Property] public float YawCautious { get; set; } = 180f;
	[Property] public int Slot { get; set; } = 52;
	[Property] public DataTexture MouthTrack { get; set; } = "ragdoll/voice-mouth.bin";
	[Property] public float Carries { get; set; } = 18f;
	/// <summary>Seconds the table waits for a guest's bet, and for their play.</summary>
	[Property] public float BetWait { get; set; } = 8f;
	[Property] public float PlayWait { get; set; } = 30f;

	/// <summary>The deck's order (Order[n]: the card n from the top), each card's place in it (Rank), and where each
	/// card is (Place: 0 in the deck; 1 + hand * 16 + its place in the hand, + 256 face up; below 0 on the discards,
	/// -1 the first put there).</summary>
	[Buffer( 52 )] public int[] Order;
	[Buffer( 52 )] public int[] Rank;
	[Buffer( 52 )] public int[] Place;
	[Local, Size( 32 )] public int[] Held;
	[Local, Size( 4 )] public int[] Count;
	[Local, Size( 3 )] public int[] Gesture;
	[Local, Size( 3 )] public float[] GestureTime;
	/// <summary>What each is doing with a hand (0 nothing, 1 a tap on the felt, 2 a flat hand over it, 3 a card dealt,
	/// 4 a card turned, 5 the cards swept up), since when, and to where on the table (its own metres).</summary>
	[Local, Size( 3 )] public int[] Doing;
	[Local, Size( 3 )] public float[] DoingAt;
	[Local, Size( 3 )] public Vector3[] DoingTo;
	[Local, Size( 3 )] public Vector4[] Reach;
	[Local, Size( 3 )] public Vector4[] Aim;
	[Local, Size( 3 )] public Vector3[] Palm;
	[Local, Size( 40 )] public int[] Said;
	/// <summary>0 shuffling, 1 dealing, 2 the players, 3 the dealer, 4 gathering.</summary>
	[Local] public int Phase;
	[Local] public int Step;
	[Local] public int Turn;
	[Local] public int Due;
	[Local] public int Top;
	[Local] public int Discarded;
	[Local] public int Awe;
	[Local] public int Dared;
	[Local] public int Bust;
	[Local] public uint RandomState;
	[Local] public Vector4 Lips;
	/// <summary>Who is speaking: -1 nobody, 0 the dealer, 1 Risky, 2 Cautious.</summary>
	[Local] public int Speaker = -1;
	[Local] public int Speaking = -1;
	[Local] public int SpokenAt;
	[Local] public int SubtitleText;
	[Local] public int SubtitleUntil;
	[Local] public int Begun;
	/// <summary>The guest. Guest: somebody sits on Chair. Bid: what they bet on every hand until they say otherwise. Wager:
	/// what rides on the hand being played (0: they are not in it). Ask: what they want done with it (1 a card, 2
	/// stay, 3 double). Waits: what the table waits on them for (1 their bet, 2 their play), until WaitUntil.
	/// Outcome: how their last hand went (1 won, 2 lost, 3 a push, 4 a blackjack, 5 too many), Won what came back of
	/// it, Gain what they are up or down by it, and Outcomes how many there have been. GuestTotal and DealerShows: what their cards come to, and what of
	/// the dealer's can be seen.</summary>
	[Local] public int Guest;
	[Local] public int Bid;
	[Local] public int Wager;
	[Local] public int Ask;
	[Local] public int Waits;
	[Local] public int WaitUntil;
	[Local] public int Outcome;
	[Local] public int Won;
	[Local] public int Gain;
	[Local] public int Outcomes;
	[Local] public int GuestTotal;
	/// <summary>How much of the time the table gives the guest is left (1 all of it, 0 none, or nothing asked).</summary>
	[Local] public float WaitLeft;
	[Local] public int DealerShows;
	[Local] public int Natural;
	[Local] public int Greeted;
	[Local] public int Parted;
	[Local] public int Prompted;

	[Message]
	public void Sit( int on ) { if ( on != 0 && Guest == 0 ) Greeted = 0; if ( on == 0 && Guest != 0 ) { Parted = 1; Bid = 0; } Guest = on; }
	[Message]
	public void Bet( int chips ) { Bid = chips; }
	[Message]
	public void Play( int what ) { Ask = what; }

	int Random( int count )
	{
		RandomState = RandomState * 1664525u + 1013904223u;
		return (int)((RandomState >> 8) % (uint)count);
	}

	/// <summary>What a hand is worth: aces eleven while that does not break it.</summary>
	int Total( int hand )
	{
		int sum = 0, aces = 0;
		for ( int s = 0; s < 8; s++ )
		{
			if ( s >= Count[hand] ) continue;
			int rank = Held[hand * 8 + s] % 13;
			if ( rank == 0 ) { aces++; sum += 11; }
			else sum += rank >= 9 ? 10 : rank + 1;
		}
		for ( int a = 0; a < 4; a++ ) if ( sum > 21 && a < aces ) sum -= 10;
		return sum;
	}

	void Does( int seat, int what, Vector3 to )
	{
		Doing[seat] = what; DoingAt[seat] = Time.Now; DoingTo[seat] = to;
	}

	/// <summary>The next card of the deck to a hand; the dealer's arm goes with it.</summary>
	void Deal( int hand, bool up, int tick, float dt )
	{
		if ( Top >= 52 || Count[hand] >= 8 ) return;
		int card = Order[Top];
		Top++;
		int slot = Count[hand];
		Count[hand] = slot + 1;
		Held[hand * 8 + slot] = card;
		Place[card] = 1 + hand * 16 + slot + (up ? 256 : 0);
		Does( 0, 3, hand == 0 ? DealerAt + new Vector3( 0.078f * (float)slot, 0f, 0f ) : hand == 1 ? RiskyAt : hand == 2 ? CautiousAt : GuestAt );
		Sound.PlayAt( SyntySounds.Packput, Isl.ToSbox( PlanetSpace.ToWorld( Felt ) ), 0.35f, 1.5f + 0.2f * fract( (float)Top * 0.618f ), 10f / Isl.Inch );
		Due = tick + (int)(0.6f / dt);
	}

	/// <summary>A hand's cards onto the discards.</summary>
	void Taken( int hand )
	{
		for ( int s = 0; s < 8; s++ ) if ( s < Count[hand] ) { Discarded++; Place[Held[hand * 8 + s]] = -Discarded; }
		Count[hand] = 0;
	}

	/// <summary>One of a kind's lines (first, count: SyntyLines.Table*), each in its turn; the game goes on when it has been heard.</summary>
	void Say( int kind, int first, int count, int who, int tick, float dt )
	{
		int variant = Said[kind] % count;
		Said[kind] = Said[kind] + 1;
		int s = SyntyLines.TableFirst + first + variant;
		int line = SyntyLines.StoryFirst + s;
		float seconds = SyntyLines.Seconds[line];
		Speaker = who;
		Sound.PlayVoice( Slot, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( who == 0 ? HeadDealer : who == 1 ? HeadRisky : HeadCautious ) ), SyntyEar.Heard( who == 0 ? HeadDealer : who == 1 ? HeadRisky : HeadCautious ), 1f, SyntyEar.Carries / Isl.Inch );
		Speaking = line;
		SpokenAt = tick;
		SubtitleText = SyntyLines.StoryText + s;
		SubtitleUntil = tick + (int)((seconds + 0.4f) / dt);
		Due = tick + (int)((seconds + 0.35f) / dt);
	}

	/// <summary>Chips heard on the felt where the guest's bet stands.</summary>
	void Clink( float pitch )
	{
		Sound.PlayAt( SyntySounds.Slotcoin, Isl.ToSbox( PlanetSpace.ToWorld( Origin + StakeAt ) ), 0.3f, pitch, 10f / Isl.Inch );
	}

	[Local] public int Hushed;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (somebody of this has been knocked down or shot: nothing more is said or done here)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() && (gone.Gone( Dealer ) || gone.Gone( Risky ) || gone.Gone( Cautious )) )
		{
			if ( Hushed == 0 ) { Hushed = 1; SubtitleUntil = 0; Sound.Stop( Slot, 0.1f ); Speaker = -1; }
			return;
		}
		if ( tick < SubtitleUntil ) SyntyEar.Follow( Slot, Speaker == 0 ? HeadDealer : Speaker == 1 ? HeadRisky : HeadCautious );
		if ( Begun == 0 )
		{
			Begun = 1; Speaking = -1; Speaker = -1; Greeted = 1;
			RandomState = (uint)(Dealer * 7919 + Risky * 104729 + 17);
			for ( int s = 0; s < 3; s++ ) Gesture[s] = -1;
			for ( int c = 0; c < 52; c++ ) { Order[c] = c; Rank[c] = c; Place[c] = 0; }
			Due = tick + (int)(4f / dt);
		}
		if ( Speaking >= 0 )
		{
			float into = (float)(tick - SpokenAt) * dt;
			if ( into > SyntyLines.Seconds[Speaking] ) { Speaking = -1; Speaker = -1; }
			else
			{
				float t = into * SyntyLines.MouthRate;
				int k = (int)t;
				Lips = k < SyntyLines.MouthSamples - 1 ? MouthTrack.Load( k, Speaking ) + (MouthTrack.Load( k + 1, Speaking ) - MouthTrack.Load( k, Speaking )) * (t - (float)k) : new Vector4( 0f, 0f, 0f, 0f );
			}
		}
		if ( Speaking < 0 ) Lips = new Vector4( 0f, 0f, 0f, 0f );
		// the hands
		for ( int s = 0; s < 3; s++ )
		{
			var seat = s == 0 ? SeatDealer : s == 1 ? SeatRisky : SeatCautious;
			float turn = radians( s == 0 ? YawDealer : s == 1 ? YawRisky : YawCautious ), since = Time.Now - DoingAt[s], felt = Felt.y - seat.y;
			var shoulder = new Vector3( -0.18f, s == 0 ? 1.38f : 0.9f, 0.02f );
			var there = new Vector3( -0.14f, felt + 0.04f, 0.5f );
			var fingers = new Vector3( 0f, -0.3f, 0.95f );
			var palm = new Vector3( 0f, -1f, 0f );
			float now = 0f, curl = 0.15f;
			if ( Doing[s] == 1 && since < 1.3f )
			{
				// two taps of the fingers on the felt before them
				there = new Vector3( -0.14f, felt + 0.035f + 0.07f * abs( sin( max( since - 0.2f, 0f ) * 8.5f ) ) * (1f - smoothstep( 0.9f, 1.05f, since )), 0.62f );
				fingers = new Vector3( 0f, -0.45f, 0.89f ); curl = 0.25f;
				now = smoothstep( 0f, 0.22f, since ) * (1f - smoothstep( 1.05f, 1.3f, since ));
			}
			else if ( Doing[s] == 2 && since < 1.5f )
			{
				// a flat hand passed over the cards, there and back and there again
				there = new Vector3( -0.1f + 0.17f * sin( since * 7.5f ), felt + 0.09f, 0.56f );
				fingers = new Vector3( 0f, -0.08f, 1f ); curl = 0.03f;
				now = smoothstep( 0f, 0.22f, since ) * (1f - smoothstep( 1.2f, 1.5f, since ));
			}
			else if ( Doing[s] >= 3 && since < (Doing[s] == 5 ? 1.5f : 0.75f) )
			{
				// the dealer: from the deck toward whom the card is for; to her own card; across the felt to the discards
				float lasts = Doing[s] == 5 ? 1.5f : 0.75f, along = smoothstep( 0.1f, 0.7f, since / lasts );
				var from = Doing[s] == 3 ? DeckAt : Doing[s] == 5 ? CautiousAt : DoingTo[s];
				var to = Doing[s] == 5 ? DiscardAt : DoingTo[s];
				var over = Origin + from + (to - from) * along + new Vector3( 0f, 0.06f, 0f ) - seat;
				there = new Vector3( over.x * cos( turn ) - over.z * sin( turn ), over.y, over.x * sin( turn ) + over.z * cos( turn ) );
				fingers = normalize( new Vector3( there.x - shoulder.x, -0.25f, there.z ) ); curl = Doing[s] == 5 ? 0.05f : 0.35f;
				now = smoothstep( 0f, 0.15f, since / lasts ) * (1f - smoothstep( 0.8f, 1f, since / lasts ));
			}
			var arm = there - shoulder;
			float far = length( arm );
			if ( far > 0.62f ) there = shoulder + arm / far * 0.62f;
			var was = Reach[s];
			var held = was.w < 0.03f ? there : new Vector3( was.x, was.y, was.z ) + (there - new Vector3( was.x, was.y, was.z )) * min( dt * 16f, 1f );
			if ( now > 0f )
			{
				Reach[s] = new Vector4( held.x, held.y, held.z, was.w + (now - was.w) * min( dt * 12f, 1f ) );
				Aim[s] = new Vector4( fingers.x, fingers.y, fingers.z, curl );
				Palm[s] = palm;
			}
			else Reach[s] = new Vector4( was.x, was.y, was.z, was.w - was.w * min( dt * 7f, 1f ) );
		}
		// what the guest's cards come to, and what of the dealer's can be seen
		int dealer = Total( 0 ), guest = Total( 3 );
		int first = Held[0] % 13;
		GuestTotal = guest;
		DealerShows = Count[0] == 0 ? 0 : Count[0] >= 2 && (Place[Held[1]] & 256) == 0 ? (first == 0 ? 11 : first >= 9 ? 10 : first + 1) : dealer;
		WaitLeft = Waits == 0 ? 0f : clamp( (float)(WaitUntil - tick) * dt / (Waits == 1 ? BetWait : PlayWait), 0f, 1f );
		if ( tick < Due || Speaking >= 0 ) return;
		var pack = Scene.First<SyntyInventory>();
		int purse = pack.IsValid() ? pack.Purse : 0;

		if ( Phase == 0 )
		{
			// every card back, and the deck shuffled
			RandomState ^= (uint)tick * 747796405u;
			for ( int c = 0; c < 52; c++ ) Place[c] = 0;
			for ( int i = 51; i > 0; i-- ) { int j = Random( i + 1 ), card = Order[i]; Order[i] = Order[j]; Order[j] = card; }
			for ( int n = 0; n < 52; n++ ) Rank[Order[n]] = n;
			Top = 0; Discarded = 0;
			for ( int s = 0; s < 4; s++ ) Count[s] = 0;
			Phase = 1; Step = 0;
			Due = tick + (int)(3f / dt);
			return;
		}
		if ( Phase == 1 )
		{
			if ( Step == 0 )
			{
				// a word for a guest who has sat down, or got up, since the last hand
				if ( Parted != 0 ) { Parted = 0; if ( Guest == 0 ) { Say( 29, SyntyLines.TableGuestLeaves, SyntyLines.TableGuestLeavesCount, 0, tick, dt ); return; } }
				if ( Guest != 0 && Greeted == 0 ) { Greeted = 1; Say( 20, SyntyLines.TableGuestSits, SyntyLines.TableGuestSitsCount, 0, tick, dt ); return; }
				Dared = 0; Bust = 0; Awe = 0; Wager = 0; Natural = 0; Ask = 0; Prompted = 0;
				Say( 0, SyntyLines.TableDeal, SyntyLines.TableDealCount, 0, tick, dt );
				Step = 1;
				Waits = Guest != 0 ? 1 : 0; WaitUntil = tick + (int)(BetWait / dt);
				return;
			}
			if ( Waits == 1 )
			{
				// the guest's bet: the cards come as soon as it is down; it is asked for once; without one the hand goes
				// on without them
				if ( Guest != 0 && Bid > 0 && Bid <= purse )
				{
					Wager = Bid; Waits = 0;
					pack.Chip( -Wager );
					Clink( 0.9f );
					Due = tick + (int)(0.7f / dt);
					return;
				}
				if ( Guest == 0 || tick >= WaitUntil ) { Waits = 0; return; }
				if ( Prompted == 0 && tick >= WaitUntil - (int)((BetWait - 3.5f) / dt) ) { Prompted = 1; Say( 21, SyntyLines.TableGuestBet, SyntyLines.TableGuestBetCount, 0, tick, dt ); }
				return;
			}
			// round the table twice: Risky, the guest if they are in, Cautious, the dealer; her second card face down
			int seats = Wager > 0 ? 4 : 3;
			if ( Step <= seats * 2 )
			{
				int n = (Step - 1) % seats;
				int to = seats == 4 ? (n == 0 ? 1 : n == 1 ? 3 : n == 2 ? 2 : 0) : (n == 0 ? 1 : n == 1 ? 2 : 0);
				Deal( to, !(to == 0 && Step > seats), tick, dt );
				Step++;
				return;
			}
			Phase = 2; Turn = 1; Step = 0;
			Due = tick + (int)(0.9f / dt);
			return;
		}
		int after = Wager > 0 ? 3 : 2;
		if ( Phase == 2 && Turn == 1 )
		{
			int total = Total( 1 );
			if ( Step == 0 )
			{
				if ( total >= 21 ) { Say( 6, SyntyLines.TableTwentyOne, SyntyLines.TableTwentyOneCount, 1, tick, dt ); Turn = after; return; }
				bool more = total < 19 || (total == 19 && Random( 2 ) == 0);
				if ( !more )
				{
					Say( 5, SyntyLines.TableSit, SyntyLines.TableSitCount, 1, tick, dt );
					Does( 1, 2, RiskyAt );
					Turn = after;
					return;
				}
				Say( 4, SyntyLines.TableHit, SyntyLines.TableHitCount, 1, tick, dt );
				Does( 1, 1, RiskyAt );
				Awe = total >= 15 ? total : 0;
				if ( Awe != 0 ) Dared = 1;
				Step = 1;
				return;
			}
			if ( Step == 1 )
			{
				// the other one, before the card comes
				Step = 2;
				if ( Awe == 17 ) Say( 12, SyntyLines.TableAwe17, SyntyLines.TableAwe17Count, 2, tick, dt );
				else if ( Awe == 18 ) Say( 13, SyntyLines.TableAwe18, SyntyLines.TableAwe18Count, 2, tick, dt );
				else if ( Awe == 19 ) Say( 14, SyntyLines.TableAwe19, SyntyLines.TableAwe19Count, 2, tick, dt );
				else if ( Awe != 0 && Random( 3 ) != 0 ) Say( 15, SyntyLines.TableAwe, SyntyLines.TableAweCount, 2, tick, dt );
				if ( Awe != 0 ) { Gesture[2] = SyntyActs.Facepalm; GestureTime[2] = Time.Now + 0.2f; }
				return;
			}
			if ( Step == 2 ) { Deal( 1, true, tick, dt ); Due = tick + (int)(0.9f / dt); Step = 3; return; }
			if ( Step == 3 )
			{
				if ( total > 21 ) { Say( 1, SyntyLines.TableBust, SyntyLines.TableBustCount, 0, tick, dt ); Step = 4; }
				else Step = 0;
				return;
			}
			if ( Step == 4 ) { Say( 7, SyntyLines.TableRayBust, SyntyLines.TableRayBustCount, 1, tick, dt ); Gesture[1] = SyntyActs.Facepalm; GestureTime[1] = Time.Now; Step = 5; return; }
			// his cards are taken; the other may have a word
			Bust = 1;
			Does( 0, 5, DiscardAt );
			Taken( 1 );
			if ( Random( 2 ) == 0 ) Say( 16, SyntyLines.TableTold, SyntyLines.TableToldCount, 2, tick, dt );
			else Due = tick + (int)(0.7f / dt);
			Turn = after; Step = 0;
			return;
		}
		if ( Phase == 2 && Turn == 3 )
		{
			// The guest. Step 0 they are asked; 1 the table waits for what they want; 2 a card is coming, 3 the one card
			// of a double; 4 and 5 that card is down; 6 it was one too many.
			if ( Step == 0 )
			{
				if ( guest == 21 ) { Natural = 1; Say( 25, SyntyLines.TableGuestBlackjack, SyntyLines.TableGuestBlackjackCount, 0, tick, dt ); Turn = 2; return; }
				Say( 22, SyntyLines.TableGuestTurn, SyntyLines.TableGuestTurnCount, 0, tick, dt );
				Step = 1; Waits = 2; Ask = 0; WaitUntil = tick + (int)(PlayWait / dt);
				return;
			}
			if ( Step == 1 )
			{
				// left alone long enough, or gone from the chair, they stay; a double they cannot have is not heard
				int ask = Guest == 0 || tick >= WaitUntil ? 2 : Ask;
				Ask = 0;
				if ( ask == 3 && (Count[3] != 2 || purse < Wager) ) ask = 0;
				if ( ask == 0 ) return;
				Waits = 0;
				if ( ask == 2 )
				{
					Turn = 2; Step = 0;
					if ( guest <= 14 && Random( 2 ) == 0 ) Say( 31, SyntyLines.TableRayGuestStand, SyntyLines.TableRayGuestStandCount, 1, tick, dt );
					else if ( guest >= 12 && guest <= 16 && Random( 3 ) == 0 ) Say( 34, SyntyLines.TableHowardGuestStand, SyntyLines.TableHowardGuestStandCount, 2, tick, dt );
					else Due = tick + (int)(0.5f / dt);
					return;
				}
				if ( ask == 3 )
				{
					pack.Chip( -Wager ); Wager *= 2;
					Clink( 1f );
					Say( 23, SyntyLines.TableGuestDouble, SyntyLines.TableGuestDoubleCount, 0, tick, dt );
					Step = 3;
					return;
				}
				// a card: the two first, on what the guest takes it on
				Step = 2;
				if ( guest >= 17 ) { Say( 33, SyntyLines.TableHowardGuestHit, SyntyLines.TableHowardGuestHitCount, 2, tick, dt ); Gesture[2] = SyntyActs.Facepalm; GestureTime[2] = Time.Now + 0.2f; }
				else if ( guest >= 15 && Random( 2 ) == 0 ) Say( 30, SyntyLines.TableRayGuestHit, SyntyLines.TableRayGuestHitCount, 1, tick, dt );
				return;
			}
			if ( Step == 2 || Step == 3 ) { Deal( 3, true, tick, dt ); Due = tick + (int)(0.9f / dt); Step += 2; return; }
			if ( guest > 21 )
			{
				if ( Step < 6 ) { Say( 24, SyntyLines.TableGuestBust, SyntyLines.TableGuestBustCount, 0, tick, dt ); Step = 6; return; }
				// their cards and their chips are taken
				Does( 0, 5, DiscardAt );
				Taken( 3 );
				Gain = -Wager; Wager = 0; Outcome = 5; Won = 0; Outcomes++;
				if ( Random( 3 ) == 0 ) Say( 35, SyntyLines.TableHowardGuestBust, SyntyLines.TableHowardGuestBustCount, 2, tick, dt );
				else Due = tick + (int)(0.7f / dt);
				Turn = 2; Step = 0;
				return;
			}
			// (a double is the one card; on twenty-one there is nothing more to ask)
			if ( Step == 5 || guest == 21 ) { Turn = 2; Step = 0; Due = tick + (int)(0.5f / dt); return; }
			Step = 1; Waits = 2; Ask = 0; WaitUntil = tick + (int)(PlayWait / dt);
			return;
		}
		if ( Phase == 2 )
		{
			if ( Total( 2 ) <= 11 )
			{
				if ( Step == 0 ) { Say( 10, SyntyLines.TableCard, SyntyLines.TableCardCount, 2, tick, dt ); Does( 2, 1, CautiousAt ); Step = 1; return; }
				Deal( 2, true, tick, dt );
				Due = tick + (int)(1f / dt);
				Step = 0;
				return;
			}
			Say( 11, SyntyLines.TableStand, SyntyLines.TableStandCount, 2, tick, dt );
			Does( 2, 2, CautiousAt );
			Phase = 3; Step = 0;
			return;
		}
		if ( Phase == 3 )
		{
			int risky = Total( 1 ), cautious = Total( 2 );
			if ( Step == 0 ) { Place[Held[1]] = Place[Held[1]] | 256; Does( 0, 4, DealerAt + new Vector3( 0.078f, 0f, 0f ) ); Due = tick + (int)(1.1f / dt); Step = 1; return; }
			if ( Step == 1 )
			{
				if ( dealer < 17 ) { Deal( 0, true, tick, dt ); Due = tick + (int)(0.95f / dt); return; }
				if ( dealer > 21 ) Say( 2, SyntyLines.TableDealerBust, SyntyLines.TableDealerBustCount, 0, tick, dt );
				else Say( 3, SyntyLines.TableDealerStands, SyntyLines.TableDealerStandsCount, 0, tick, dt );
				Step = 2;
				return;
			}
			bool rayWon = Bust == 0 && (dealer > 21 || risky > dealer), rayLost = Bust == 0 && dealer <= 21 && risky < dealer;
			if ( Step == 2 )
			{
				// the guest is paid first: three to two for a blackjack the dealer has not got too, even money for a
				// better hand, the bet back for the same
				Step = 3;
				if ( Wager > 0 )
				{
					bool hers = dealer == 21 && Count[0] == 2;
					int back = Natural != 0 ? (hers ? Wager : Wager * 5 / 2) : hers ? 0 : dealer > 21 || guest > dealer ? Wager * 2 : guest == dealer ? Wager : 0;
					Outcome = Natural != 0 && !hers ? 4 : back > Wager ? 1 : back == Wager ? 3 : 2;
					Won = back; Gain = back - Wager; Outcomes++;
					if ( back > 0 && pack.IsValid() ) pack.Chip( back );
					Wager = 0;
					Clink( back > 0 ? 1.15f : 0.75f );
					if ( Outcome == 3 ) Say( 28, SyntyLines.TableGuestPush, SyntyLines.TableGuestPushCount, 0, tick, dt );
					else if ( Outcome == 2 ) Say( 27, SyntyLines.TableGuestLoses, SyntyLines.TableGuestLosesCount, 0, tick, dt );
					else Say( 26, SyntyLines.TableGuestWins, SyntyLines.TableGuestWinsCount, 0, tick, dt );
					return;
				}
			}
			if ( Step == 3 )
			{
				Step = 4;
				if ( rayWon ) { Say( 8, SyntyLines.TableRayWin, SyntyLines.TableRayWinCount, 1, tick, dt ); Gesture[1] = SyntyActs.ThumbsUp; GestureTime[1] = Time.Now; }
				else if ( rayLost ) Say( 9, SyntyLines.TableRayLose, SyntyLines.TableRayLoseCount, 1, tick, dt );
				else if ( Count[3] > 0 && (Outcome == 1 || Outcome == 4) && Random( 2 ) == 0 ) { Say( 32, SyntyLines.TableRayGuestWin, SyntyLines.TableRayGuestWinCount, 1, tick, dt ); Gesture[1] = SyntyActs.ThumbsUp; GestureTime[1] = Time.Now; }
				return;
			}
			if ( Step == 4 )
			{
				Step = 5;
				if ( rayWon && Dared != 0 ) { Say( 17, SyntyLines.TableStunned, SyntyLines.TableStunnedCount, 2, tick, dt ); Gesture[2] = SyntyActs.HeadshakeDisappointed; GestureTime[2] = Time.Now; }
				return;
			}
			if ( Step == 5 )
			{
				Step = 6;
				bool won = dealer > 21 || cautious > dealer, lost = dealer <= 21 && cautious < dealer;
				if ( won && Random( 5 ) < 3 ) Say( 18, SyntyLines.TableHowardWin, SyntyLines.TableHowardWinCount, 2, tick, dt );
				else if ( lost && Random( 5 ) < 3 ) Say( 19, SyntyLines.TableHowardLose, SyntyLines.TableHowardLoseCount, 2, tick, dt );
				return;
			}
			Phase = 4;
			Due = tick + (int)(2.4f / dt);
			return;
		}
		// the cards gathered onto the discards; the deck shuffled when it runs low
		for ( int hand = 0; hand < 4; hand++ ) Taken( hand );
		Does( 0, 5, DiscardAt );
		Phase = Top > 30 ? 0 : 1;
		Step = 0;
		Due = tick + (int)(1.8f / dt);
	}
}
