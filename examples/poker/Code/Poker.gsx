/// <summary>
/// Texas hold'em against three players, the whole table in GSX: the deal, the betting rounds, the hand ranking and
/// the opponents are GPU# in this component, the table is its render. Blinds 10 / 20; a raise is capped to what the
/// players still in can cover, so there is one pot.
/// </summary>
[Title( "Poker" ), Category( "GSX" ), Icon( "style" )]
public sealed class Poker : GpuComponent
{
	[Property] public Texture Spade { get; set; } = "textures/spade.png";
	[Property] public Texture Heart { get; set; } = "textures/heart.png";
	[Property] public Texture Diamond { get; set; } = "textures/diamond.png";
	[Property] public Texture Club { get; set; } = "textures/club.png";
	[Property] public Texture Light { get; set; } = "textures/light.png";
	[Property] public Texture Back { get; set; } = "textures/back.png";
	[Property] public Texture Chip { get; set; } = "textures/chip.png";
	/// <summary>What everybody sits down with.</summary>
	[Property] public int BuyIn { get; set; } = 2000;

	const int Seats = 4;
	const int Small = 10;
	const int Big = 20;

	// a seat: 0 in the hand, 1 folded, 2 all in
	[Local, Size( 4 )] public int[] Stack;
	[Local, Size( 4 )] public int[] Bet;
	[Local, Size( 4 )] public int[] State;
	[Local, Size( 4 )] public int[] Say;
	[Local, Size( 4 )] public float[] SayAt;
	[Local, Size( 8 )] public int[] Hole;
	[Local, Size( 5 )] public int[] Board;

	/// <summary>0 between hands, 1 pre-flop, 2 flop, 3 turn, 4 river, 5 showdown.</summary>
	[Local] public int Phase;
	[Local] public int Hand;
	[Local] public int Dealer;
	[Local] public int Turn = -1;
	[Local] public int Pending;
	[Local] public int ToCall;
	[Local] public int LastRaise;
	[Local] public int Pot;
	[Local] public int BoardShown;
	[Local] public int Winners;
	[Local] public int WinRank = -1;
	[Local] public int RaiseTo;
	[Local] public float Clock;
	[Local] public float Wait;
	[Local] public float TurnAt;
	[Local] public float DealAt;
	[Local] public float StreetAt;
	[Local] public uint Seed;

	static readonly string[] Names = { "You", "Mia", "Viktor", "Lena" };
	static readonly string[] Ranks = { "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A" };
	static readonly string[] Says = { "", "Fold", "Check", "Call", "Raise", "All in", "Bet", "Small blind", "Big blind" };
	static readonly string[] HandNames = { "High card", "A pair", "Two pair", "Three of a kind", "A straight", "A flush", "A full house", "Four of a kind", "A straight flush" };
	static readonly string[] Streets = { "", "Pre-flop", "Flop", "Turn", "River", "Showdown" };
	static readonly float[] SeatX = { 810, 70, 810, 1550 };
	static readonly float[] SeatY = { 668, 372, 44, 372 };
	static readonly float[] BetX = { 860, 430, 860, 1290 };
	static readonly float[] BetY = { 606, 478, 288, 478 };

	// ---------------------------------------------------------------- the game

	uint Next()
	{
		Seed = Random.Hash( Seed + 0x9E3779B9u );
		return Seed;
	}

	float Chance() => (Next() & 0xFFFFu) / 65536f;

	int After( int seat )
	{
		for ( int k = 1; k <= Seats; k++ )
		{
			int s = (seat + k) % Seats;
			if ( State[s] == 0 ) return s;
		}
		return -1;
	}

	int Count( int state )
	{
		int n = 0;
		for ( int i = 0; i < Seats; i++ ) if ( State[i] == state ) n++;
		return n;
	}

	/// <summary>The most a seat can bet in this round: what it has, and no more than the others in the hand can cover.</summary>
	int MaxBet( int seat )
	{
		int own = Bet[seat] + Stack[seat];
		int cover = 0;
		for ( int i = 0; i < Seats; i++ )
			if ( i != seat && State[i] == 0 && Bet[i] + Stack[i] > cover ) cover = Bet[i] + Stack[i];
		return own < cover ? own : (cover > ToCall ? cover : ToCall);
	}

	void Pay( int seat, int amount )
	{
		if ( amount > Stack[seat] ) amount = Stack[seat];
		Stack[seat] -= amount;
		Bet[seat] += amount;
		Pot += amount;
		if ( Stack[seat] == 0 ) State[seat] = 2;
	}

	void Deal()
	{
		if ( Hand == 0 ) Seed = Random.Hash( (uint)(Clock * 100000f) + 77u );
		bool reseat = Hand == 0 || Stack[0] <= 0;
		int funded = 0;
		for ( int i = 0; i < Seats; i++ ) if ( Stack[i] > 0 ) funded++;
		if ( funded < 2 ) reseat = true;
		for ( int i = 0; i < Seats; i++ )
		{
			if ( reseat || Stack[i] <= 0 ) Stack[i] = BuyIn;
			Bet[i] = 0;
			State[i] = 0;
			Say[i] = 0;
		}
		Hand++;
		Dealer = (Dealer + 1) % Seats;

		uint low = 0u, high = 0u;
		for ( int k = 0; k < 13; k++ )
		{
			int card = 0;
			for ( int tries = 0; tries < 64; tries++ )
			{
				card = (int)(Next() % 52u);
				bool used = card < 32 ? ((low >> card) & 1u) != 0u : ((high >> (card - 32)) & 1u) != 0u;
				if ( !used ) break;
			}
			if ( card < 32 ) low |= 1u << card; else high |= 1u << (card - 32);
			if ( k < 8 ) Hole[k] = card; else Board[k - 8] = card;
		}

		Pot = 0;
		BoardShown = 0;
		Winners = 0;
		WinRank = -1;
		int small = After( Dealer );
		int big = After( small );
		Pay( small, Small );
		Pay( big, Big );
		Say[small] = 7; SayAt[small] = Clock;
		Say[big] = 8; SayAt[big] = Clock;
		ToCall = Big;
		LastRaise = Big;
		Phase = 1;
		Pending = Count( 0 );
		Turn = After( big );
		DealAt = Clock;
		StreetAt = Clock;
		Wait = Clock + 1.6f;
		TurnAt = Wait;
		RaiseTo = Big * 2;
	}

	static int Bits( uint m )
	{
		int n = 0;
		for ( int i = 0; i < 13; i++ ) n += (int)((m >> i) & 1u);
		return n;
	}

	/// <summary>The highest count ranks of a mask as hex digits, highest first.</summary>
	static uint Top( uint m, int count )
	{
		uint digits = 0u;
		for ( int r = 12; r >= 0 && count > 0; r-- )
			if ( ((m >> r) & 1u) != 0u ) { digits = (digits << 4) | (uint)r; count--; }
		return digits << (count * 4);
	}

	/// <summary>The top rank of five in a row in a mask (the ace also plays low), or -1.</summary>
	static int Straight( uint m )
	{
		uint wheel = (m << 1) | ((m >> 12) & 1u);
		for ( int high = 13; high >= 4; high-- )
			if ( ((wheel >> (high - 4)) & 31u) == 31u ) return high - 1;
		return -1;
	}

	/// <summary>A seat's best five of its two cards and the first `shown` of the board: category &lt;&lt; 20, then the ranks that break ties.</summary>
	uint Score( int seat, int shown )
	{
		uint s0 = 0u, s1 = 0u, s2 = 0u, s3 = 0u;
		for ( int i = 0; i < 2 + shown; i++ )
		{
			int card = i < 2 ? Hole[seat * 2 + i] : Board[i - 2];
			uint bit = 1u << (card % 13);
			int suit = card / 13;
			if ( suit == 0 ) s0 |= bit; else if ( suit == 1 ) s1 |= bit; else if ( suit == 2 ) s2 |= bit; else s3 |= bit;
		}
		uint any = s0 | s1 | s2 | s3;
		uint flush = Bits( s0 ) >= 5 ? s0 : Bits( s1 ) >= 5 ? s1 : Bits( s2 ) >= 5 ? s2 : Bits( s3 ) >= 5 ? s3 : 0u;
		if ( flush != 0u )
		{
			int run = Straight( flush );
			if ( run >= 0 ) return (8u << 20) | ((uint)run << 16);
		}
		uint fours = 0u, threes = 0u, pairs = 0u;
		for ( int r = 0; r < 13; r++ )
		{
			int n = (int)(((s0 >> r) & 1u) + ((s1 >> r) & 1u) + ((s2 >> r) & 1u) + ((s3 >> r) & 1u));
			if ( n == 4 ) fours |= 1u << r; else if ( n == 3 ) threes |= 1u << r; else if ( n == 2 ) pairs |= 1u << r;
		}
		if ( fours != 0u ) return (7u << 20) | (Top( fours, 1 ) << 16) | (Top( any & ~fours, 1 ) << 12);
		if ( threes != 0u )
		{
			uint three = Top( threes, 1 );
			uint rest = (threes & ~(1u << (int)three)) | pairs;
			if ( rest != 0u ) return (6u << 20) | (three << 16) | (Top( rest, 1 ) << 12);
		}
		if ( flush != 0u ) return (5u << 20) | Top( flush, 5 );
		int straight = Straight( any );
		if ( straight >= 0 ) return (4u << 20) | ((uint)straight << 16);
		if ( threes != 0u ) return (3u << 20) | (Top( threes, 1 ) << 16) | (Top( any & ~threes, 2 ) << 8);
		if ( Bits( pairs ) >= 2 )
		{
			uint two = Top( pairs, 2 );
			uint made = (1u << (int)(two >> 4)) | (1u << (int)(two & 15u));
			return (2u << 20) | (two << 12) | (Top( any & ~made, 1 ) << 8);
		}
		if ( pairs != 0u ) return (1u << 20) | (Top( pairs, 1 ) << 16) | (Top( any & ~pairs, 3 ) << 4);
		return Top( any, 5 );
	}

	void Showdown()
	{
		uint best = 0u;
		for ( int i = 0; i < Seats; i++ )
			if ( State[i] != 1 ) { uint s = Score( i, 5 ); if ( s > best ) best = s; }
		int winners = 0, count = 0;
		for ( int i = 0; i < Seats; i++ )
			if ( State[i] != 1 && Score( i, 5 ) == best ) { winners |= 1 << i; count++; }
		for ( int i = 0; i < Seats; i++ )
			if ( ((winners >> i) & 1) != 0 ) Stack[i] += Pot / count;
		Winners = winners;
		WinRank = (int)(best >> 20);
		Phase = 5;
		Turn = -1;
		BoardShown = 5;
		Wait = Clock + 6f;
	}

	void Street()
	{
		for ( int i = 0; i < Seats; i++ ) { Bet[i] = 0; if ( State[i] != 1 ) Say[i] = 0; }
		ToCall = 0;
		LastRaise = Big;
		if ( Phase == 4 ) { Showdown(); return; }
		Phase++;
		BoardShown = Phase == 2 ? 3 : Phase == 3 ? 4 : 5;
		StreetAt = Clock;
		Pending = Count( 0 );
		// nobody left to bet against: the board runs out
		Turn = Pending > 1 ? After( Dealer ) : -1;
		Wait = Clock + 1.3f;
		TurnAt = Wait;
		RaiseTo = Big;
	}

	/// <summary>A seat's move: 0 fold, 1 check or call, 2 bet or raise to `amount`.</summary>
	void Act( int seat, int move, int amount )
	{
		int owed = ToCall - Bet[seat];
		if ( move == 2 )
		{
			int most = MaxBet( seat );
			int least = ToCall + LastRaise;
			if ( amount < least ) amount = least;
			if ( amount > most ) amount = most;
			if ( amount <= ToCall ) move = 1;
			else
			{
				Say[seat] = ToCall == 0 ? 6 : 4;
				LastRaise = amount - ToCall > LastRaise ? amount - ToCall : LastRaise;
				ToCall = amount;
				Pay( seat, amount - Bet[seat] );
				Pending = Count( 0 ) + (State[seat] == 2 ? 1 : 0);
			}
		}
		if ( move == 1 )
		{
			Say[seat] = owed > 0 ? 3 : 2;
			Pay( seat, owed );
		}
		if ( move == 0 ) { State[seat] = 1; Say[seat] = 1; }
		if ( State[seat] == 2 ) Say[seat] = 5;
		SayAt[seat] = Clock;
		Pending--;

		if ( Count( 0 ) + Count( 2 ) == 1 )
		{
			// everybody else folded
			for ( int i = 0; i < Seats; i++ )
				if ( State[i] != 1 ) { Winners = 1 << i; Stack[i] += Pot; }
			WinRank = -1;
			Phase = 5;
			Turn = -1;
			Wait = Clock + 3f;
			return;
		}
		if ( Pending <= 0 || Count( 0 ) == 0 ) { Turn = -1; Wait = Clock + 0.7f; return; }
		Turn = After( seat );
		TurnAt = Clock;
		Wait = Clock + 0.9f + Chance() * 1.1f;
		int open = ToCall + LastRaise;
		if ( RaiseTo < open ) RaiseTo = open;
	}

	/// <summary>How good a seat's cards are, 0..1, from what is on the table.</summary>
	float Strength( int seat )
	{
		int a = Hole[seat * 2] % 13, b = Hole[seat * 2 + 1] % 13;
		int high = a > b ? a : b, low = a > b ? b : a;
		if ( BoardShown == 0 )
		{
			if ( a == b ) return 0.55f + high * 0.035f;
			float s = (high * 2 + low) / 36f * 0.55f;
			if ( Hole[seat * 2] / 13 == Hole[seat * 2 + 1] / 13 ) s += 0.07f;
			if ( high - low == 1 ) s += 0.04f;
			return s;
		}
		uint score = Score( seat, BoardShown );
		int rank = (int)(score >> 20);
		float made = rank == 0 ? 0.12f : rank == 1 ? 0.42f : rank == 2 ? 0.66f : rank == 3 ? 0.78f : rank == 4 ? 0.86f : rank == 5 ? 0.9f : 0.97f;
		return made + ((score >> 16) & 15u) * 0.008f;
	}

	void Opponent( int seat )
	{
		float strength = Strength( seat );
		float luck = Chance();
		int owed = ToCall - Bet[seat];
		int third = Pot / 3 / 10 * 10;
		int raise = ToCall + (LastRaise > third ? LastRaise : third);
		if ( owed <= 0 )
		{
			if ( strength > 0.62f && luck < 0.6f || luck < 0.06f ) Act( seat, 2, raise );
			else Act( seat, 1, 0 );
			return;
		}
		float price = owed / (float)(Pot + owed);
		if ( strength < price * 1.1f + 0.14f && luck > 0.07f ) Act( seat, 0, 0 );
		else if ( strength > 0.8f && luck < 0.4f ) Act( seat, 2, raise );
		else Act( seat, 1, 0 );
	}

	void Step()
	{
		Clock += Time.Delta;
		if ( Clock < Wait ) return;
		if ( Phase == 0 || Phase == 5 ) { Deal(); return; }
		if ( Turn < 0 ) { Street(); return; }
		if ( Turn > 0 ) Opponent( Turn );
	}

	// ---------------------------------------------------------------- the table

	static float Ease( float t )
	{
		t = MathX.Clamp( t, 0f, 1f );
		return 1f - (1f - t) * (1f - t) * (1f - t);
	}

	Element Suit( int suit, bool big ) =>
		suit == 0 ? <img class={big ? "pip" : "suit"} src={Spade} tint="#1b2430" />
		: suit == 1 ? <img class={big ? "pip" : "suit"} src={Heart} tint="#d42a45" />
		: suit == 2 ? <img class={big ? "pip" : "suit"} src={Diamond} tint="#d42a45" />
		: <img class={big ? "pip" : "suit"} src={Club} tint="#1b2430" />;

	/// <summary>A card dealt at `born`: it drops in, face up or showing its back.</summary>
	Element Card( int card, bool up, float born, bool lit, bool dim )
	{
		float t = Ease( (Clock - born) * 3.2f );
		int suit = card / 13;
		return
			<div class={up ? "card face" : "card back"} class:lit={lit}
				style={{ Opacity = t * (dim ? 0.35f : 1f), TranslateY = (1f - t) * -70f, Scale = 0.86f + 0.14f * t }}>
				{up
					? <>
						<div class="corner">
							<span class="rank" style={{ Color = suit == 1 || suit == 2 ? "#d42a45" : "#1b2430" }}>{Ranks[card % 13]}</span>
							<Suit suit={suit} big={false} />
						</div>
						<div class="middle"><Suit suit={suit} big={true} /></div>
					</>
					: <div class="back-frame"><img class="back-pattern" src={Back} tint="#9db8ff" /></div>}
			</div>;
	}

	Element Chips( int amount ) =>
		<div class="chips">
			<img class="chip" src={Chip} tint={amount >= 500 ? "#9a6bff" : amount >= 100 ? "#3f8cff" : "#e8455c"} />
			<span class="chip-amount">{amount:N0}</span>
		</div>;

	Element Seat( int i )
	{
		bool acting = Turn == i && Phase > 0 && Phase < 5 && Clock >= TurnAt;
		bool folded = State[i] == 1;
		bool won = Phase == 5 && ((Winners >> i) & 1) != 0;
		bool shown = i == 0 || (Phase == 5 && WinRank >= 0 && !folded);
		float said = Clock - SayAt[i];
		return
			<div class="seat" style={{ Left = SeatX[i], Top = SeatY[i] }}>
				<div class="hole">
					{for ( int k = 0; k < 2; k++ )
						<Card key={k} card={Hole[i * 2 + k]} up={shown} born={DealAt + 0.12f * (i * 2 + k)} lit={won} dim={folded} />}
				</div>
				<div class="plate" class:acting={acting} class:won={won} class:folded={folded}>
					<div class="avatar" style={{ Background = i == 0 ? "#f0ae66" : i == 1 ? "#e0607a" : i == 2 ? "#5aa9e6" : "#7bd389" }}>
						<span>{Names[i].Substring( 0, 1 )}</span>
					</div>
					<div class="who">
						<span class="name">{Names[i]}</span>
						<span class="stack">$ {Stack[i]:N0}</span>
					</div>
					{Dealer == i && <div class="dealer"><span>D</span></div>}
				</div>
				{i == 0 && BoardShown >= 3 && !folded &&
					<div class="holding"><span>{HandNames[(int)(Score( 0, BoardShown ) >> 20)]}</span></div>}
				{acting && <div class="clock"><div class="clock-fill" style={{ Width = Length.Percent( i == 0 ? 100f : MathX.Clamp( (Wait - Clock) / (Wait - TurnAt) * 100f, 0f, 100f ) ) }} /></div>}
				{Say[i] != 0 && said < 2.4f && Phase < 5 &&
					<div class={Say[i] == 1 ? "say say-fold" : Say[i] >= 4 && Say[i] <= 6 ? "say say-raise" : "say"}
						style={{ Opacity = MathX.Clamp( (2.4f - said) * 3f, 0f, 1f ), TranslateY = (1f - Ease( said * 5f )) * 14f }}>
						<span>{Says[Say[i]]}</span>
					</div>}
			</div>;
	}

	Element Controls()
	{
		int owed = ToCall - Bet[0];
		int least = ToCall + LastRaise;
		int most = MaxBet( 0 );
		bool canRaise = most > ToCall;
		if ( least > most ) least = most;
		int to = RaiseTo < least ? least : RaiseTo > most ? most : RaiseTo;
		return
			<div class="controls">
				<div class="bet-row">
					<button class="chip-button" disabled={!canRaise} onClick={() => RaiseTo = least}>Min</button>
					<button class="chip-button" disabled={!canRaise} onClick={() => RaiseTo = ToCall + Pot / 2 / 10 * 10}>Half pot</button>
					<button class="chip-button" disabled={!canRaise} onClick={() => RaiseTo = ToCall + Pot}>Pot</button>
					<button class="chip-button" disabled={!canRaise} onClick={() => RaiseTo = most}>All in</button>
					<input type="range" min={least} max={most > least ? most : least + 1} step={10} value={to} disabled={!canRaise}
						onChange={v => RaiseTo = (int)v} style={{ FlexGrow = 1 }} />
					<span class="bet-value">$ {to:N0}</span>
				</div>
				<div class="move-row">
					<button class="move fold" onClick={() => Act( 0, 0, 0 )}>Fold</button>
					<button class="move call" onClick={() => Act( 0, 1, 0 )}>
						{owed > 0 ? <>Call $ {(owed < Stack[0] ? owed : Stack[0]):N0}</> : <>Check</>}
					</button>
					<button class="move raise" disabled={!canRaise} onClick={() => Act( 0, 2, to )}>
						{to >= most ? <>All in $ {to:N0}</> : ToCall == 0 ? <>Bet $ {to:N0}</> : <>Raise to $ {to:N0}</>}
					</button>
				</div>
			</div>;
	}

	Element Render()
	{
		bool mine = Turn == 0 && Phase > 0 && Phase < 5 && Clock >= TurnAt;
		float bar = UseAnimation( mine ? 1f : 0f, 9f );
		float banner = UseAnimation( Phase == 5 ? 1f : 0f, 7f );
		return
			<div class="room" modal>
				<div class="rim">
					<div class="felt">
						<img class="light" src={Light} tint="#b9ffd9" />
						<div class="line" />
						<span class="mark">HOLD'EM</span>
					</div>
				</div>

				<div class="top">
					<h1>GSX POKER</h1>
					<span class="info">Hand {Hand} • Blinds {Small} / {Big} • {Streets[Phase]}</span>
				</div>

				<div class="pot" style={{ Opacity = Pot > 0 && Phase < 5 ? 1f : 0f }}>
					<span class="pot-label">POT</span>
					<span class="pot-value">$ {Pot:N0}</span>
				</div>
				<div class="board">
					{for ( int k = 0; k < 5; k++ )
						<div key={k} class="slot">
							{k < BoardShown && <Card card={Board[k]} up={true} born={StreetAt + (k < 3 && Phase <= 2 ? k * 0.14f : 0f)} lit={false} dim={false} />}
						</div>}
				</div>

				{for ( int i = 0; i < Seats; i++ )
					<>
						<Seat key={i} i={i} />
						{Bet[i] > 0 && Phase < 5 &&
							<div key={i} class="wager" style={{ Left = BetX[i], Top = BetY[i] }}>
								<Chips amount={Bet[i]} />
							</div>}
					</>}

				{banner > 0.01f &&
					<div class="banner" style={{ Opacity = banner, Scale = 0.9f + 0.1f * banner }}>
						<span class="banner-title">
							{Winners == 1 ? <>You win</> : (Winners & (Winners - 1)) != 0 ? <>Split pot</>
								: <>{Names[Winners == 2 ? 1 : Winners == 4 ? 2 : 3]} wins</>} $ {Pot:N0}
						</span>
						<span class="banner-hand">{WinRank >= 0 ? HandNames[WinRank] : "Everybody else folded"}</span>
					</div>}

				{bar > 0.01f &&
					<div class="dock" style={{ Opacity = bar, TranslateY = (1f - bar) * 60f }} disabled={!mine}>
						<Controls />
					</div>}
			</div>;
	}

	protected override void OnUpdate()
	{
		Step();
		Ui.Begin();
		if ( Gsx.Begin() ) Gsx.Mount( Render() );
		Ui.End();
	}
}
