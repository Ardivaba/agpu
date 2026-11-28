using static Sandbox.Gpu.Glsl;

/// <summary>
/// The walker's place at a blackjack table that plays (SyntyBlackjack, where PalmCasino has seated them: AtTable).
/// Nothing of it is on the screen but a dot in the middle of the view: it is on the table, as panels in the room
/// (Ui.BeginWorld) that the middle of the view points at and the left button presses, while the head turns freely.
/// Each is there only while it has something to say:
///
///   by the dealer's cards and by the walker's, what each hand comes to;
///   by the walker's bet, how much rides on the hand;
///   over the middle of the table, on their turn: a card, stay or double, and how long the table will wait; and when
///   a hand is settled, how it went;
///   on the rail before them, between hands: their chips, the bet they put on every hand (a chip chosen stays chosen
///   until it is pressed again), dollars to change for chips when they have some, and the way out.
///
/// The pieces are Synty's (SyntyKit), the game is the table's and the cards are the ones on its felt.
/// </summary>
[Title( "Palm blackjack table" ), Category( "Palm Island" ), Icon( "style" ), Order( 27 )]
public sealed class PalmBlackjack : GpuComponent
{
	[Property] public Texture Kit { get; set; } = "textures/ui-kit.png";
	/// <summary>Where the panel over the table hangs and the one on the rail lies (the table's own metres), and the
	/// tags by the two hands and by the bet (from the table's places for those). Over is above the line from the
	/// chair to the dealer's cards and under the one to her face.</summary>
	[Property] public Vector3 Deck { get; set; } = new Vector3( 0f, 1.36f, 0.8f );
	[Property] public Vector3 Rail { get; set; } = new Vector3( 0f, 1.1f, 1.27f );
	[Property] public Vector3 MineBy { get; set; } = new Vector3( 0.02f, 0.1f, -0.1f );
	[Property] public Vector3 HersBy { get; set; } = new Vector3( -0.2f, 0.1f, 0f );
	[Property] public Vector3 StakeBy { get; set; } = new Vector3( 0f, 0.14f, 0f );

	[Local] public int Seen;
	[Local] public float SeenAt = -100f;
	[Local] public int Hot;

	/// <summary>A piece of the kit, so big and of such a colour; Under: laid under what follows it, from the corner.</summary>
	Element Piece( int piece, float wide, float tall, Color tint ) =>
		<img src={Kit} uv={SyntyKit.At( piece )} style={{ Width = wide, Height = tall, Tint = tint }} />;
	Element Under( int piece, float left, float top, float wide, float tall, Color tint, float see ) =>
		<img class="kit-under" src={Kit} uv={SyntyKit.At( piece )} style={{ Left = left, Top = top, Width = wide, Height = tall, Tint = tint, Opacity = see }} />;

	Element Act( int what, string name, Color tint, bool can )
	{
		var game = Scene.First<SyntyBlackjack>();
		return
			<button class={Hot == what && can ? "bjw-act bjw-act-hot" : "bjw-act"} disabled={!can}
				onMouseEnter={() => Hot = what} onMouseLeave={() => { if ( Hot == what ) Hot = 0; }} onClick={() => game.Play( what )}>
				<Under piece={SyntyKit.Capsule} left={0f} top={0f} wide={270f} tall={104f} tint={can ? tint : Ui.Hex( "#4a5650" )} see={can ? 1f : 0.55f} />
				<span class={can ? "bjw-act-text" : "bjw-act-text bjw-dim"}>{name}</span>
			</button>;
	}

	Element Chip( int chips, Color tint )
	{
		var seat = Scene.First<PalmCasino>();
		bool chosen = seat.TableBet == chips, can = seat.Chips >= chips || chosen;
		return
			<button class={Hot == 10 + chips && can ? "bjw-chip bjw-chip-hot" : chosen ? "bjw-chip bjw-chip-on" : "bjw-chip"} disabled={!can}
				onMouseEnter={() => Hot = 10 + chips} onMouseLeave={() => { if ( Hot == 10 + chips ) Hot = 0; }} onClick={() => seat.Press( 10 + chips )}>
				<Under piece={SyntyKit.Chip} left={0f} top={0f} wide={104f} tall={104f} tint={can ? tint : Ui.Hex( "#48524d" )} see={can ? 1f : 0.5f} />
				{chosen && <Under piece={SyntyKit.Ring} left={-8f} top={-8f} wide={120f} tall={120f} tint={Ui.Hex( "#ffd76a" )} see={1f} />}
				<span class={can ? "bjw-chip-text" : "bjw-chip-text bjw-dim"}>{chips}</span>
			</button>;
	}

	/// <summary>Over the middle of the table: how the hand went, or the walker's turn.</summary>
	Element Over()
	{
		var seat = Scene.First<PalmCasino>();
		var game = Scene.First<SyntyBlackjack>();
		bool told = Time.Now - SeenAt < 3.4f && game.Outcome != 0;
		bool won = game.Outcome == 1 || game.Outcome == 4;
		float rise = clamp( (Time.Now - SeenAt) * 3f, 0f, 1f );
		return
			<div class="bjw-over">
				{told &&
					<div class="bjw-told" style={{ Opacity = rise, Top = 40f - 26f * rise }}>
						<Under piece={SyntyKit.Banner} left={0f} top={0f} wide={600f} tall={300f} tint={won ? Ui.Hex( "#ffcf40" ) : game.Outcome == 3 ? Ui.Hex( "#9fb4c4" ) : Ui.Hex( "#6b7480" )} see={1f} />
						<span class={won ? "bjw-told-text bjw-told-won" : "bjw-told-text"}>
							{game.Outcome == 4 ? <>BLACKJACK  +{game.Gain}</> : game.Outcome == 1 ? <>WIN  +{game.Gain}</> : game.Outcome == 3 ? <>PUSH</> : game.Outcome == 5 ? <>BUST  {game.Gain}</> : <>DEALER WINS  {game.Gain}</>}
						</span>
					</div>}
				{!told && game.Waits == 2 &&
					<div class="bjw-turn">
						<row class="bjw-acts">
							<Act what={1} name="HIT" tint={Ui.Hex( "#ff6b4a" )} can={true} />
							<Act what={2} name="STAND" tint={Ui.Hex( "#35c9a4" )} can={true} />
							<Act what={3} name="DOUBLE" tint={Ui.Hex( "#ffc23d" )} can={game.Count[3] == 2 && seat.Chips >= game.Wager} />
						</row>
						<div class="bjw-time"><div class={game.WaitLeft < 0.25f ? "bjw-time-left bjw-time-short" : "bjw-time-left"} style={{ Width = Length.Percent( game.WaitLeft * 100f ) }} /></div>
					</div>}
			</div>;
	}

	/// <summary>On the rail before the walker, between hands: their chips, their bet, dollars for chips, the way out.</summary>
	Element Bank()
	{
		var seat = Scene.First<PalmCasino>();
		var pack = Scene.First<SyntyInventory>();
		int wallet = pack.IsValid() ? pack.Wallet : 0;
		float chips = Ui.Animate( 1, (float)seat.Chips, 9f );
		return
			<div class="bjw-over">
					<row class="bjw-bank">
						<row class="bjw-purse">
							<Piece piece={SyntyKit.Coin} wide={62f} tall={62f} tint={Ui.Hex( "#ffffff" )} />
							<span class="bjw-purse-text">{MathF.Round( chips )}</span>
						</row>
						<row class="bjw-chips">
							<Chip chips={10} tint={Ui.Hex( "#4f93ff" )} />
							<Chip chips={20} tint={Ui.Hex( "#36c27a" )} />
							<Chip chips={50} tint={Ui.Hex( "#ff5f52" )} />
							<Chip chips={100} tint={Ui.Hex( "#5b6076" )} />
						</row>
						<row class="bjw-side">
							{wallet > 0 &&
								<button class={Hot == 7 ? "bjw-buy bjw-buy-hot" : "bjw-buy"} onMouseEnter={() => Hot = 7} onMouseLeave={() => { if ( Hot == 7 ) Hot = 0; }} onClick={() => seat.Press( 7 )}>
									<Piece piece={SyntyKit.Notes} wide={50f} tall={50f} tint={Ui.Hex( "#ffffff" )} />
									<span class="bjw-buy-text">{MathF.Min( wallet, 100 )}</span>
									<Piece piece={SyntyKit.Coin} wide={44f} tall={44f} tint={Ui.Hex( "#ffffff" )} />
								</button>}
							<button class={Hot == 5 ? "bjw-leave bjw-leave-hot" : "bjw-leave"} onMouseEnter={() => Hot = 5} onMouseLeave={() => { if ( Hot == 5 ) Hot = 0; }} onClick={() => seat.Press( 5 )}>
								<Piece piece={SyntyKit.Back} wide={46f} tall={46f} tint={Ui.Hex( "#dfe8f0" )} />
							</button>
						</row>
					</row>
			</div>;
	}

	/// <summary>What a hand comes to, by its cards.</summary>
	Element Tag( int total, bool mine )
	{
		bool over = total > 21, best = total == 21;
		return
			<div class="bjw-tag">
				<Under piece={SyntyKit.Badge} left={0f} top={0f} wide={130f} tall={130f} tint={over ? Ui.Hex( "#ff8a7a" ) : best ? Ui.Hex( "#ffd76a" ) : mine ? Ui.Hex( "#dff6ec" ) : Ui.Hex( "#ffffff" )} see={0.92f} />
				<span class={over ? "bjw-tag-text bjw-tag-text-over" : best ? "bjw-tag-text bjw-tag-text-best" : "bjw-tag-text"}>{total}</span>
			</div>;
	}

	Element Riding( int chips ) =>
		<row class="bjw-riding">
			<Piece piece={SyntyKit.Coin} wide={46f} tall={46f} tint={Ui.Hex( "#ffffff" )} />
			<span class="bjw-riding-text">{chips}</span>
		</row>;

	/// <summary>A panel in the room is begun: so many units wide and tall, so many metres wide, at a place of the table,
	/// facing the walker. (What goes on it is made after this: an element belongs to the panel it is made in.)</summary>
	void Hang( int id, Vector3 at, Vector2 size, float metres )
	{
		var game = Scene.First<SyntyBlackjack>();
		var there = Isl.ToSbox( PlanetSpace.ToWorld( game.Origin + at ) );
		Ui.BeginWorld( there, Rotation.LookAt( Camera.Main.WorldPosition - there ), size, metres / (size.x * Isl.Inch), id );
	}

	protected override void OnUpdate()
	{
		var seat = Scene.First<PalmCasino>();
		var game = Scene.First<SyntyBlackjack>();
		var fx = Scene.First<SyntyEffects>();
		if ( !seat.IsValid() || !game.IsValid() || seat.ActiveStation == 0 || seat.AtTable != 1 || (fx.IsValid() && fx.Open) ) { Hot = 0; return; }
		if ( game.Outcomes != Seen ) { Seen = game.Outcomes; SeenAt = Time.Now; }
		Ui.Begin();
		if ( Gsx.Begin() ) Gsx.Mount( <div class="bj-aim"><Piece piece={SyntyKit.Crosshair} wide={Hot != 0 ? 30f : 22f} tall={Hot != 0 ? 30f : 22f} tint={Hot != 0 ? Ui.Hex( "#ffd76a" ) : Ui.Hex( "#f6ecd0" )} /></div> );
		Ui.End();
		Hang( 1, Deck, new Vector2( 900f, 300f ), 0.8f );
		if ( Gsx.Begin() ) Gsx.Mount( Over() );
		Ui.End();
		if ( game.Wager == 0 )
		{
			Hang( 5, Rail, new Vector2( 1060f, 200f ), 0.62f );
			if ( Gsx.Begin() ) Gsx.Mount( Bank() );
			Ui.End();
		}
		if ( game.Count[3] > 0 )
		{
			Hang( 2, game.GuestAt + MineBy, new Vector2( 130f, 130f ), 0.11f );
			if ( Gsx.Begin() ) Gsx.Mount( Tag( game.GuestTotal, true ) );
			Ui.End();
		}
		if ( game.DealerShows > 0 )
		{
			Hang( 3, game.DealerAt + HersBy, new Vector2( 130f, 130f ), 0.12f );
			if ( Gsx.Begin() ) Gsx.Mount( Tag( game.DealerShows, false ) );
			Ui.End();
		}
		if ( game.Wager > 0 )
		{
			Hang( 4, game.StakeAt + StakeBy, new Vector2( 170f, 76f ), 0.13f );
			if ( Gsx.Begin() ) Gsx.Mount( Riding( game.Wager ) );
			Ui.End();
		}
	}
}
