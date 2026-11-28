using static Sandbox.Gpu.Glsl;

/// <summary>
/// The walker's place at the poker game (PalmCasino: AtTable 2; the game is SyntyPoker's, played for real while they
/// sit). Everything is on panels in the room: over the middle of the table their turn (fold, check or call, bet or
/// raise, and the time left for it) or how their hand went; on the pot what is in it; by their two cards what those
/// make with the board; and at their left hand their chips, dollars for chips and the way out. Their cards are the
/// table's own, stood up before them. The head is free and the dot in the middle of the view is what the left
/// button presses.
/// </summary>
[Title( "Palm poker" ), Category( "Palm Island" ), Icon( "style" ), Order( 27 )]
public sealed class PalmPoker : GpuComponent
{
	[Property] public Texture Kit { get; set; } = "textures/ui-kit.png";
	/// <summary>How high over the table's middle, the pot, the guest's cards and the rail the panels hang (metres).</summary>
	[Property] public float OverUp { get; set; } = 0.27f;
	[Property] public float PotUp { get; set; } = 0.13f;
	[Property] public float MadeUp { get; set; } = 0.15f;
	[Property] public float RailUp { get; set; } = 0.06f;
	static readonly string[] Made = { "HIGH CARD", "PAIR", "TWO PAIR", "THREE OF A KIND", "STRAIGHT", "FLUSH", "FULL HOUSE", "FOUR OF A KIND", "STRAIGHT FLUSH" };

	[Local] public int Seen;
	[Local] public float SeenAt = -100f;
	[Local] public int Hot;

	Element Piece( int piece, float wide, float tall, Color tint ) =>
		<img src={Kit} uv={SyntyKit.At( piece )} style={{ Width = wide, Height = tall, Tint = tint }} />;
	Element Under( int piece, float left, float top, float wide, float tall, Color tint, float see ) =>
		<img class="kit-under" src={Kit} uv={SyntyKit.At( piece )} style={{ Left = left, Top = top, Width = wide, Height = tall, Tint = tint, Opacity = see }} />;

	Element Act( int what, string name, int chips, Color tint )
	{
		var game = Scene.First<SyntyPoker>();
		return
			<button class={Hot == what ? "bjw-act bjw-act-hot" : "bjw-act"}
				onMouseEnter={() => Hot = what} onMouseLeave={() => { if ( Hot == what ) Hot = 0; }} onClick={() => game.Play( what )}>
				<Under piece={SyntyKit.Capsule} left={0f} top={0f} wide={270f} tall={104f} tint={tint} see={1f} />
				<row class="pkw-act-row"><span class="pkw-act-text">{name}</span>{chips > 0 && <span class="pkw-act-text">{chips}</span>}</row>
			</button>;
	}

	Element Over()
	{
		var seat = Scene.First<PalmCasino>();
		var game = Scene.First<SyntyPoker>();
		bool told = Time.Now - SeenAt < 3.6f && game.Outcome != 0;
		bool won = game.Outcome == 1 || game.Outcome == 3;
		float rise = clamp( (Time.Now - SeenAt) * 3f, 0f, 1f );
		int owed = game.Owed, more = owed + game.Unit;
		return
			<div class="bjw-over">
				{told &&
					<div class="bjw-told" style={{ Opacity = rise, Top = 40f - 26f * rise }}>
						<Under piece={SyntyKit.Banner} left={0f} top={0f} wide={600f} tall={300f} tint={won ? Ui.Hex( "#ffcf40" ) : Ui.Hex( "#6b7480" )} see={1f} />
						<span class={won ? "bjw-told-text bjw-told-won" : "bjw-told-text"}>
							{game.Outcome == 1 ? <>WIN  +{game.Gain}</> : game.Outcome == 3 ? <>SPLIT  +{game.Gain}</> : <>LOST  {game.Gain}</>}
						</span>
					</div>}
				{!told && game.Waits != 0 &&
					<div class="bjw-turn">
						<row class="bjw-acts">
							{owed > 0 && <Act what={1} name="FOLD" chips={0} tint={Ui.Hex( "#6b7480" )} />}
							{owed > 0 ? <Act what={2} name="CALL" chips={min( owed, seat.Chips )} tint={Ui.Hex( "#35c9a4" )} /> : <Act what={2} name="CHECK" chips={0} tint={Ui.Hex( "#35c9a4" )} />}
							{game.Raisable && seat.Chips >= more && (owed > 0 ? <Act what={3} name="RAISE" chips={more} tint={Ui.Hex( "#ff6b4a" )} /> : <Act what={3} name="BET" chips={more} tint={Ui.Hex( "#ff6b4a" )} />)}
						</row>
						<div class="bjw-time"><div class={game.WaitLeft < 0.25f ? "bjw-time-left bjw-time-short" : "bjw-time-left"} style={{ Width = Length.Percent( game.WaitLeft * 100f ) }} /></div>
					</div>}
			</div>;
	}

	Element Count( int chips ) =>
		<row class="bjw-riding">
			<Piece piece={SyntyKit.Coin} wide={46f} tall={46f} tint={Ui.Hex( "#ffffff" )} />
			<span class="bjw-riding-text">{chips}</span>
		</row>;

	Element Makes( int kind ) =>
		<div class="pkw-made"><span class="pkw-made-text">{Made[kind]}</span></div>;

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

	void Hang( int id, Vector3 at, Vector2 size, float metres )
	{
		var game = Scene.First<SyntyPoker>();
		var there = Isl.ToSbox( PlanetSpace.ToWorld( game.Origin + at ) );
		Ui.BeginWorld( there, Rotation.LookAt( Camera.Main.WorldPosition - there ), size, metres / (size.x * Isl.Inch), id );
	}

	protected override void OnUpdate()
	{
		var seat = Scene.First<PalmCasino>();
		var game = Scene.First<SyntyPoker>();
		var fx = Scene.First<SyntyEffects>();
		if ( !seat.IsValid() || !game.IsValid() || seat.ActiveStation == 0 || seat.AtTable != 2 || (fx.IsValid() && fx.Open) ) { Hot = 0; return; }
		if ( game.Outcomes != Seen ) { Seen = game.Outcomes; SeenAt = Time.Now; }
		Ui.Begin();
		if ( Gsx.Begin() ) Gsx.Mount( <div class="bj-aim"><Piece piece={SyntyKit.Crosshair} wide={Hot != 0 ? 30f : 22f} tall={Hot != 0 ? 30f : 22f} tint={Hot != 0 ? Ui.Hex( "#ffd76a" ) : Ui.Hex( "#f6ecd0" )} /></div> );
		Ui.End();
		Hang( 41, game.Spot( 0 ) + (game.Middle - game.Spot( 0 )) * 0.36f + new Vector3( 0f, OverUp, 0f ), new Vector2( 900f, 300f ), 0.72f );
		if ( Gsx.Begin() ) Gsx.Mount( Over() );
		Ui.End();
		int middle = game.Middling();
		if ( game.Live != 0 && middle > 0 )
		{
			Hang( 42, game.PotAt() + new Vector3( 0f, PotUp, 0f ), new Vector2( 170f, 76f ), 0.13f );
			if ( Gsx.Begin() ) Gsx.Mount( Count( middle ) );
			Ui.End();
		}
		if ( game.Live != 0 && game.In[0] != 0 && game.GuestKind > 0 )
		{
			Hang( 43, game.Spot( 0 ) + new Vector3( 0f, MadeUp, 0f ), new Vector2( 420f, 76f ), 0.24f );
			if ( Gsx.Begin() ) Gsx.Mount( Makes( game.GuestKind ) );
			Ui.End();
		}
		Hang( 44, game.GuestRail() + new Vector3( 0f, RailUp, 0f ), new Vector2( 620f, 200f ), 0.34f );
		if ( Gsx.Begin() ) Gsx.Mount( Bank() );
		Ui.End();
	}
}
