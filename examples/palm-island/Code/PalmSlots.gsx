using static Sandbox.Gpu.Glsl;

/// <summary>
/// A slot machine while the walker sits at it (PalmCasino: ActiveStation, Kind 1). The game is PalmCasino's and the
/// reels are the machine's own, turning in the room (PalmCasinoReel); this is what the walker does at it, on panels
/// in the room: before them, under the reels, their chips (the backpack's), the stake, the spin, dollars for chips
/// and the way out; over the reels, what a spin paid. The head is free and the dot in the middle of the view is what
/// the left button presses. The keys still work (1 2 3, Space, Q).
/// </summary>
[Title( "Palm slots" ), Category( "Palm Island" ), Icon( "casino" ), Order( 27 )]
public sealed class PalmSlots : GpuComponent
{
	[Property] public Texture Kit { get; set; } = "textures/ui-kit.png";
	/// <summary>Where the two panels are from the seat's eye: metres up and metres ahead.</summary>
	[Property] public Vector2 Deck { get; set; } = new Vector2( -0.3f, 0.58f );
	[Property] public Vector2 Over { get; set; } = new Vector2( 0.25f, 0.6f );
	[Local] public int Hot;

	Element Piece( int piece, float wide, float tall, Color tint ) =>
		<img src={Kit} uv={SyntyKit.At( piece )} style={{ Width = wide, Height = tall, Tint = tint }} />;
	Element Under( int piece, float left, float top, float wide, float tall, Color tint, float see ) =>
		<img class="kit-under" src={Kit} uv={SyntyKit.At( piece )} style={{ Left = left, Top = top, Width = wide, Height = tall, Tint = tint, Opacity = see }} />;

	Element Chip( int what, int chips, Color tint, bool idle )
	{
		var game = Scene.First<PalmCasino>();
		bool chosen = game.Bet == chips, can = idle && (game.Chips >= chips || chosen);
		return
			<button class={Hot == what && can ? "bjw-chip bjw-chip-hot" : chosen ? "bjw-chip bjw-chip-on" : "bjw-chip"} disabled={!can}
				onMouseEnter={() => Hot = what} onMouseLeave={() => { if ( Hot == what ) Hot = 0; }} onClick={() => game.Press( what )}>
				<Under piece={SyntyKit.Chip} left={0f} top={0f} wide={104f} tall={104f} tint={can || chosen ? tint : Ui.Hex( "#48524d" )} see={can || chosen ? 1f : 0.5f} />
				{chosen && <Under piece={SyntyKit.Ring} left={-8f} top={-8f} wide={120f} tall={120f} tint={Ui.Hex( "#ffd76a" )} see={1f} />}
				<span class={can || chosen ? "bjw-chip-text" : "bjw-chip-text bjw-dim"}>{chips}</span>
			</button>;
	}

	Element Bank()
	{
		var game = Scene.First<PalmCasino>();
		var pack = Scene.First<SyntyInventory>();
		int wallet = pack.IsValid() ? pack.Wallet : 0;
		float chips = Ui.Animate( 1, (float)game.Chips, 9f );
		bool idle = game.Phase != 1, spins = idle && game.Chips >= game.Bet;
		return
			<div class="bjw-over">
				<row class="bjw-bank">
					<row class="bjw-purse">
						<Piece piece={SyntyKit.Coin} wide={62f} tall={62f} tint={Ui.Hex( "#ffffff" )} />
						<span class="bjw-purse-text">{MathF.Round( chips )}</span>
					</row>
					<row class="bjw-chips">
						<Chip what={1} chips={10} tint={Ui.Hex( "#4f93ff" )} idle={idle} />
						<Chip what={2} chips={20} tint={Ui.Hex( "#36c27a" )} idle={idle} />
						<Chip what={3} chips={50} tint={Ui.Hex( "#ff5f52" )} idle={idle} />
					</row>
					<button class={Hot == 4 && spins ? "bjw-act bjw-act-hot" : "bjw-act"} disabled={!spins}
						onMouseEnter={() => Hot = 4} onMouseLeave={() => { if ( Hot == 4 ) Hot = 0; }} onClick={() => game.Press( 4 )}>
						<Under piece={SyntyKit.Capsule} left={0f} top={0f} wide={270f} tall={104f} tint={spins ? Ui.Hex( "#ff6b4a" ) : Ui.Hex( "#4a5650" )} see={spins ? 1f : 0.55f} />
						<span class={spins ? "bjw-act-text" : "bjw-act-text bjw-dim"}>SPIN</span>
					</button>
					<row class="bjw-side">
						{wallet > 0 &&
							<button class={Hot == 7 ? "bjw-buy bjw-buy-hot" : "bjw-buy"} onMouseEnter={() => Hot = 7} onMouseLeave={() => { if ( Hot == 7 ) Hot = 0; }} onClick={() => game.Press( 7 )}>
								<Piece piece={SyntyKit.Notes} wide={50f} tall={50f} tint={Ui.Hex( "#ffffff" )} />
								<span class="bjw-buy-text">{MathF.Min( wallet, 100 )}</span>
								<Piece piece={SyntyKit.Coin} wide={44f} tall={44f} tint={Ui.Hex( "#ffffff" )} />
							</button>}
						<button class={Hot == 5 ? "bjw-leave bjw-leave-hot" : "bjw-leave"} onMouseEnter={() => Hot = 5} onMouseLeave={() => { if ( Hot == 5 ) Hot = 0; }} onClick={() => game.Press( 5 )}>
							<Piece piece={SyntyKit.Back} wide={46f} tall={46f} tint={Ui.Hex( "#dfe8f0" )} />
						</button>
					</row>
				</row>
			</div>;
	}

	Element Told()
	{
		var game = Scene.First<PalmCasino>();
		bool won = game.Result == 1;
		float rise = clamp( (float)((int)Time.Tick - game.PaidAt) / 20f, 0f, 1f );
		return
			<div class="bjw-over">
				<div class="bjw-told" style={{ Left = 0f, Opacity = rise, Top = 40f - 26f * rise }}>
					<Under piece={SyntyKit.Banner} left={0f} top={0f} wide={600f} tall={300f} tint={won ? Ui.Hex( "#ffcf40" ) : Ui.Hex( "#9fb4c4" )} see={1f} />
					<span class={won ? "bjw-told-text bjw-told-won" : "bjw-told-text"}>{won ? <>WIN  +{game.Paid}</> : <>STAKE BACK</>}</span>
				</div>
			</div>;
	}

	void Hang( int id, PalmCasinoStation seat, Vector2 by, Vector2 size, float metres )
	{
		var there = Isl.ToSbox( seat.Eye() + seat.Front() * by.y + new Vector3( 0f, by.x, 0f ) );
		Ui.BeginWorld( there, Rotation.LookAt( Camera.Main.WorldPosition - there ), size, metres / (size.x * Isl.Inch), id );
	}

	protected override void OnUpdate()
	{
		var game = Scene.First<PalmCasino>();
		var fx = Scene.First<SyntyEffects>();
		if ( !game.IsValid() || game.ActiveStation == 0 || game.Kind != 1 || (fx.IsValid() && fx.Open) ) { Hot = 0; return; }
		Ui.Begin();
		if ( Gsx.Begin() ) Gsx.Mount( <div class="bj-aim"><Piece piece={SyntyKit.Crosshair} wide={Hot != 0 ? 30f : 22f} tall={Hot != 0 ? 30f : 22f} tint={Hot != 0 ? Ui.Hex( "#ffd76a" ) : Ui.Hex( "#f6ecd0" )} /></div> );
		Ui.End();
		foreach ( var seat in Scene.All<PalmCasinoStation>() )
		{
			if ( (int)seat.GameObject.Id != game.ActiveStation ) continue;
			Hang( 31, seat, Deck, new Vector2( 1280f, 200f ), 0.7f );
			if ( Gsx.Begin() ) Gsx.Mount( Bank() );
			Ui.End();
			if ( game.Phase == 3 && game.Result != 2 )
			{
				Hang( 32, seat, Over, new Vector2( 600f, 300f ), 0.4f );
				if ( Gsx.Begin() ) Gsx.Mount( Told() );
				Ui.End();
			}
		}
	}
}
