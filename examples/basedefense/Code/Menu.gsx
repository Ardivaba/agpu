using static Sandbox.Gpu.Glsl;

/// <summary>
/// The front of the game and its pause: a pulp cover over the live camp at night, with the way in to the settings, the
/// medals and the ledger (each a screen of its own, shown while Page says so). While it is up everything else stands
/// back (SyntyEffects.Open), and a pause holds the game's clock still.
/// </summary>
[Title( "Menu" ), Category( "Base Defense" ), Icon( "menu_book" ), Order( 62 )]
public sealed class Menu : GpuComponent
{
	public const int Playing = 0, Title = 1, Paused = 2;
	public const int Main = 0, Settings = 1, Medals = 2, Ledger = 3;
	const int Items = 5, Lines = 6;
	static readonly string[] Names = { "MAN THE GUN", "MEDALS", "THE LEDGER", "SETTINGS", "DESERT", "BACK TO THE GUN", "MEDALS", "THE LEDGER", "SETTINGS", "ABANDON THE RUN" };
	static readonly string[] Subs = { "THE NIGHT WON'T HOLD ITSELF", "", "EVERY ROUND, EVERY BODY, EVERY MINUTE", "SOUND, PICTURE AND NERVES", "QUIT TO THE DESKTOP. WE WON'T TELL.",
		"THEY ARE STILL OUT THERE", "", "EVERY ROUND, EVERY BODY, EVERY MINUTE", "SOUND, PICTURE AND NERVES", "BACK TO THE COVER. THE BASE IS LOST." };
	static readonly string[] Taglines = { "THEY COME AT NIGHT. SO DO THE BILLS.", "BUILD HIGH. SHOOT LOW.", "THE DEAD DON'T KNOCK.", "HOLD THE LINE. MIND THE LADDER.", "EVERY ROUND HAS A NAME ON IT. MOSTLY 'WALKER'.", "SCRAP TODAY. SUNRISE TOMORROW." };

	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";
	[Property] public bool SkipTitle { get; set; }
	[Property] public int TestPage { get; set; }
	[Local] public bool Started;
	[Local] public bool Up;
	[Local] public int State;
	[Local] public int Page;
	[Local] public float Clock;
	[Local] public float StateAt;
	[Local] public float PageAt;
	[Local] public float Wide;
	[Local] public int Hot;
	[Local] public int Cursor;
	[Local] public int Want;
	[Local] public int Sure;
	[Local] public float SureAt;
	[Local] public int Heard;
	[Local] public bool WasBusy;
	[Local] public float Pace;
	[Local] public int Done;
	[Local] public float DoneAt;
	[Local, Size( Items )] public Vector4[] Lean;
	[Local] public Vector2 BackLean;
	[Local] public float ClockWas;
	[Local] public int Clicked;
	[Local] public int Going;
	[Local] public float GoAt;
	[Local] public bool Swift;

	[Glsl( "float(sg_ui[SG_UI_FRAME])" )] static float Frame() => 0f;
	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;
	[Glsl( "sgEmit(1110u, 0u, 0u, 0u, vec4(float({0}), 0.0, 0.0, 0.0))" )] static void Run( float scale ) { }
	[Glsl( "sgEmit(1111u, 0u, 0u, 0u, vec4(0.0))" )] static void Leave() { }

	[Message] public void Back() { Page = Main; PageAt = Clock; Hot = 0; }

	Element Item( int k )
	{
		var profile = Scene.First<Profile>();
		int id = k + 1, at = (State == Paused ? Items : 0) + k;
		bool first = k == 0, last = k == Items - 1, sure = last && State == Paused && Sure != 0, still = Motion.Still();
		float lean = clamp( Lean[k].x, 0f, 1f ), come = (Clock - StateAt - 0.16f - k * 0.05f) / 0.24f, arrived = Motion.Out( come ), since = Done == id ? Clock - DoneAt : 9f;
		float going = Going != 0 ? clamp( (Clock - GoAt) / 0.1f, 0f, 1f ) : 0f, stays = Going != 0 && Going != id ? 1f - 0.6f * going : 1f;
		return
			<div class="mn-item" style={{ Left = 110f + (still ? 0f : 16f * lean - 44f * (1f - arrived)), Top = 556f + k * 92f, Opacity = clamp( come * 2.5f, 0f, 1f ) * stays }}>
				<button class="mn-button" style={{ Scale = Motion.Squeeze( since ) }} onMouseEnter={() => { Hot = id; Heard = 1; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Clicked = id; }}>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = 0f, Top = 0f, Width = 470f * PrintKit.ButtonWide, Height = 78f * PrintKit.ButtonTall, Tint = first ? Ui.Hex( "#d5402b" ) : last ? Ui.Hex( "#3a2630" ) : Ui.Hex( "#14233a" ) }} />
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = 0f, Top = 0f, Width = 470f * PrintKit.ButtonWide, Height = 78f * PrintKit.ButtonTall, Tint = first ? Ui.Hex( "#f0664a" ) : last ? Ui.Hex( "#8f2a1c" ) : Ui.Hex( "#2c5f8a" ), Opacity = lean }} />
					<div class="mn-cap"><span class="mn-cap-text">{id}</span></div>
					{!sure && <span class="mn-name">{Names[at]}</span>}
					{sure && <span class="mn-name">SURE? AGAIN TO GO</span>}
					{k == 1 && profile.Fresh > 0 && Scene.First<Medals>().Seen != profile.Fresh && <div class="mn-new"><span class="mn-new-text">NEW</span></div>}
				</button>
				{lean > 0.03f && k != 1 && <span class="mn-sub" style={{ Opacity = lean * stays, TranslateX = still ? 0f : -12f * (1f - lean) }}>{Subs[at]}</span>}
				{lean > 0.03f && k == 1 && <span class="mn-sub" style={{ Opacity = lean * stays, TranslateX = still ? 0f : -12f * (1f - lean) }}>{profile.Worn()} OF {Medal.Count} PINNED TO YOUR CHEST</span>}
			</div>;
	}

	Element Cover()
	{
		var game = Scene.First<Game>();
		float t = Clock - StateAt, slam = clamp( t / 0.22f, 0f, 1f ), grow = 1f + 1.4f * (1f - slam) * (1f - slam);
		float second = clamp( (t - 0.16f) / 0.22f, 0f, 1f ), grow2 = 1f + 1.4f * (1f - second) * (1f - second);
		int line = (int)(Clock / 6f) % Lines;
		float turn = Clock - floor( Clock / 6f ) * 6f, said = clamp( turn / 0.4f, 0f, 1f ) * (1f - clamp( (turn - 5.5f) / 0.5f, 0f, 1f ));
		bool paused = State == Paused;
		return
			<div class="mn-cover">
				<div class="mn-veil" style={{ Width = Wide, Opacity = paused ? 0.72f : 0.42f }} />
				{for ( int k = 0; k < 48; k++ ) <div class="mn-shade" style={{ Width = 300f + 14f * k, Opacity = paused ? 0f : 0.017f }} />}
				{for ( int k = 0; k < 5; k++ ) <img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Band )} style={{ Left = k * 512f, Top = 0f, Width = 512f, Height = 128f, Tint = Ui.Hex( "#d5402b" ), Opacity = 0.5f }} />}
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Corner )} style={{ Left = Wide - 524f, Top = 556f, Width = 600f, Height = 600f, Tint = Ui.Hex( "#f4e7c6" ), Opacity = 0.1f }} />
				<row class="mn-issue" style={{ TranslateX = -420f * (1f - Motion.Back( (t - 0.3f) / 0.3f )) }}>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 430f * PrintKit.PlateWide, Height = 64f * PrintKit.PlateTall, Tint = Ui.Hex( "#f6c12c" ) }} />
					<img src={Kit} uv={HudKit.At( HudKit.Skull )} style={{ Width = 34f, Height = 34f, Tint = Ui.Hex( "#14233a" ) }} />
					<span class="mn-issue-text">{paused ? "HOLD FIRE" : "BEST NIGHT"}</span>
					{!paused && <span class="mn-issue-num">WAVE {game.Best}</span>}
					{paused && <span class="mn-issue-num">WAVE {max( game.Wave, 1 )}</span>}
					{game.Prestige > 0 && <span class="mn-issue-text">RANK {game.Prestige}</span>}
				</row>
				<span class="mn-word mn-shadow" style={{ Left = 301f, Top = 221f, Scale = 2.3f * grow, Opacity = slam }}>{paused ? "HOLD" : "BASE"}</span>
				<span class="mn-word" style={{ Left = 293f, Top = 212f, Scale = 2.3f * grow, Opacity = slam }}>{paused ? "HOLD" : "BASE"}</span>
				<span class="mn-word mn-shadow-cream" style={{ Left = 301f, Top = 363f, Scale = 2.3f * grow2, Opacity = second }}>{paused ? "FIRE" : "DEFENSE"}</span>
				<span class="mn-word mn-red" style={{ Left = 293f, Top = 354f, Scale = 2.3f * grow2, Opacity = second }}>{paused ? "FIRE" : "DEFENSE"}</span>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Slashes )} style={{ Left = 118f + 90f * (1f - Motion.Back( (t - 0.4f) / 0.3f )), Top = 462f, Width = 130f, Height = 68f, Tint = Ui.Hex( "#d5402b" ), Opacity = clamp( (t - 0.4f) * 5f, 0f, 1f ) }} />
				<span class="mn-tag" style={{ Left = 268f, Top = 482f, Opacity = said * clamp( (t - 0.6f) * 3f, 0f, 1f ), TranslateX = 14f * (1f - said) }}>{paused ? "THE DEAD WAIT FOR NOBODY. EXCEPT NOW." : Taglines[line]}</span>
				{for ( int k = 0; k < Items; k++ ) <Item k={k} />}
				<span class="mn-foot" style={{ Left = Wide - 470f, Opacity = 0.7f }}>PINE CAMP  ·  NIGHT EDITION</span>
			</div>;
	}

	Element Sheet()
	{
		float come = Motion.Out( (Clock - PageAt) / 0.2f ), lean = clamp( BackLean.x, 0f, 1f );
		return
			<div class="mn-cover">
				<div class="mn-veil" style={{ Width = Wide, Opacity = 0.84f * come }} />
				{for ( int k = 0; k < 5; k++ ) <img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Band )} style={{ Left = k * 512f, Top = 0f, Width = 512f, Height = 128f, Tint = Ui.Hex( "#d5402b" ), Opacity = 0.22f * come }} />}
				<button class="mn-back" style={{ Left = 56f + (Motion.Still() ? 0f : 10f * lean), Opacity = come, Scale = Motion.Squeeze( Done == 90 ? Clock - DoneAt : 9f ) }} onMouseEnter={() => { Hot = 90; Heard = 1; }} onMouseLeave={() => { if ( Hot == 90 ) Hot = 0; }} onClick={() => { Clicked = 90; }}>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = 0f, Top = 0f, Width = 230f * PrintKit.ButtonWide, Height = 62f * PrintKit.ButtonTall, Tint = Ui.Hex( "#d5402b" ) }} />
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = 0f, Top = 0f, Width = 230f * PrintKit.ButtonWide, Height = 62f * PrintKit.ButtonTall, Tint = Ui.Hex( "#f0664a" ), Opacity = lean }} />
					<span class="mn-back-text">BACK</span>
					<div class="mn-cap mn-cap-back"><span class="mn-cap-text mn-cap-esc">ESC</span></div>
				</button>
			</div>;
	}

	Element Root() => <div class="gh-hud">{Page == Main && <Cover />}{Page != Main && <Sheet />}</div>;

	void Act( int id )
	{
		var game = Scene.First<Game>();
		var profile = Scene.First<Profile>();
		if ( id == 90 ) { Back(); Sfx.Flat( BaseSounds.PanelClose, 0.6f, 1f ); return; }
		if ( id == 1 )
		{
			if ( State == Title && game.Phase == Game.Lost ) game.Restart();
			State = Playing; StateAt = Clock; Hot = 0;
			Sfx.Flat( BaseSounds.Stamp, 0.9f, 1f ); Sfx.Flat( BaseSounds.Select, 0.8f, 0.9f );
			return;
		}
		if ( id >= 2 && id <= 4 ) { Page = id == 2 ? Medals : id == 3 ? Ledger : Settings; PageAt = Swift ? Clock - 5f : Clock; Hot = 0; Sfx.Flat( BaseSounds.PanelOpen, 0.7f, 1f ); return; }
		if ( State == Title ) { if ( profile.IsValid() ) profile.Flush(); Leave(); return; }
		if ( Sure == 0 ) { Sure = 1; SureAt = Clock; Sfx.Flat( BaseSounds.Deny, 0.5f, 1.2f ); return; }
		Sure = 0; game.Restart(); State = Title; StateAt = Swift ? Clock - 5f : Clock; Cursor = 0; Hot = 0;
		Sfx.Flat( BaseSounds.Stamp, 0.9f, 0.8f );
	}

	protected override void OnUpdate()
	{
		var game = Scene.First<Game>();
		var fx = Scene.First<SyntyEffects>();
		var tree = Scene.First<TechTree>();
		var ranks = Scene.First<RankTree>();
		var deal = Scene.First<Cards>();
		if ( !game.IsValid() ) return;
		Ui.Begin();
		Clock = Frame() / 60f;
		var view = View();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		if ( !Started )
		{
			Started = true; State = SkipTitle ? Playing : Title; Page = TestPage; StateAt = Clock; PageAt = Clock; Pace = 1f; DoneAt = -10f;
			if ( TestPage != 0 ) State = Title;
		}
		bool busy = (fx.IsValid() && fx.Mine) || (tree.IsValid() && tree.Open) || (ranks.IsValid() && ranks.Open) || (deal.IsValid() && deal.Pending);
		bool escape = sgKeyPressed( 27 ) > 0.5f;
		if ( State == Playing )
		{
			if ( escape && !busy && !WasBusy ) { State = Paused; StateAt = Clock - 5f; Page = Main; Cursor = 0; Hot = 0; Sure = 0; Going = 0; Sfx.Flat( BaseSounds.PanelOpen, 0.7f, 0.9f ); }
		}
		else if ( escape )
		{
			if ( Page != Main ) Want = 90;
			else if ( State == Paused ) Want = 1;
		}
		WasBusy = busy;
		Up = State != Playing;
		float pace = State == Paused ? 0f : 1f;
		if ( pace != Pace ) { Pace = pace; Run( pace ); }
		if ( Sure != 0 && Clock - SureAt > 3f ) Sure = 0;
		if ( !Up ) { Ui.End(); Want = 0; return; }

		float tick = clamp( Clock - ClockWas, 0f, 0.05f );
		ClockWas = Clock;
		bool snap = false;
		if ( Page == Main )
		{
			if ( sgKeyPressed( 40 ) > 0.5f || sgKeyPressed( 83 ) > 0.5f ) { Cursor = (Cursor + 1) % Items; Hot = 0; Heard = 1; snap = true; }
			if ( sgKeyPressed( 38 ) > 0.5f || sgKeyPressed( 87 ) > 0.5f ) { Cursor = (Cursor + Items - 1) % Items; Hot = 0; Heard = 1; snap = true; }
			if ( sgKeyPressed( 13 ) > 0.5f || sgKeyPressed( 32 ) > 0.5f ) Want = (Hot > 0 && Hot <= Items ? Hot : Cursor + 1);
			for ( int k = 0; k < Items; k++ ) if ( sgKeyPressed( 49 + k ) > 0.5f ) Want = k + 1;
			if ( Hot > 0 && Hot <= Items ) Cursor = Hot - 1;
		}
		// a key acts at once and nothing moves for it; a click is pressed first, and acts when the press is done
		if ( Clicked != 0 && Going == 0 && Want == 0 )
		{
			Going = Clicked; GoAt = Clock; Done = Clicked; DoneAt = Clock;
			Sfx.Flat( BaseSounds.Click, 0.7f, Clicked == 90 ? 0.9f : 1f + 0.04f * Clicked );
		}
		Clicked = 0;
		if ( Want != 0 ) { Swift = true; Going = 0; Act( Want ); }
		else if ( Going != 0 && Clock - GoAt >= (Motion.Still() ? 0f : 0.14f) ) { int go = Going; Going = 0; Swift = false; Act( go ); }
		Want = 0;
		for ( int k = 0; k < Items; k++ )
		{
			bool lit = Page == Main && (Going != 0 ? Going == k + 1 : Hot == k + 1 || (Hot == 0 && Cursor == k));
			var eased = snap || Swift && Clock - StateAt > 4.9f && Clock - StateAt < 5.1f ? new Vector2( lit ? 1f : 0f, 0f ) : Motion.Glide( new Vector2( Lean[k].x, Lean[k].y ), lit ? 1f : 0f, tick );
			Lean[k] = new Vector4( eased.x, eased.y, 0f, 0f );
		}
		BackLean = Motion.Glide( BackLean, Page != Main && (Hot == 90 || Going == 90) ? 1f : 0f, tick );
		if ( Heard != 0 ) { Heard = 0; Sfx.Flat( BaseSounds.Hover, 0.3f, 0.9f + 0.05f * Cursor ); }
		if ( Up )
		{
			Ui.BeginModal();
			if ( Gsx.Begin() ) Gsx.Mount( Root() );
		}
		Ui.End();
	}
}
