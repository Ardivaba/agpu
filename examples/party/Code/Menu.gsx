using static Sandbox.Gpu.Glsl;

/// <summary>
/// The front of the game and its pause. The title is a poster pasted over the live roof: the lockup stands where the
/// loading screen left it, its letters stepping down like storeys, and falls away when the match begins. A pause
/// holds the game's clock still. The settings and the wardrobe are screens of their own (Settings.gsx, Wardrobe.gsx),
/// shown while Page says so; the wardrobe is on offer while the player stands on the roof (the title and the lobby).
/// </summary>
[Title( "Menu" ), Category( "Party" ), Icon( "menu_book" ), Order( 62 )]
public sealed class Menu : GpuComponent
{
	public const int Playing = 0, Title = 1, Paused = 2;
	public const int Main = 0, Settings = 1, Wardrobe = 2;
	public const int Items = 4, BackId = 90;
	const int Go = 0, Dress = 1, Tune = 2, Quit = 3;
	public const float LockupLeft = 96f, LockupTop = 56f;
	static readonly string[] Names = { "PLAY", "WARDROBE", "SETTINGS", "QUIT", "RESUME", "WARDROBE", "SETTINGS", "QUIT TO TITLE" };
	static readonly float[] LetterLeft = { 0f, 144.5f, 289f, 507.5f };

	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Kit { get; set; } = "textures/ui-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Plate { get; set; } = "textures/loading.png";
	/// <summary>Start in this state (2: paused), for pictures.</summary>
	[Property] public int TestState { get; set; }
	[Property] public int TestPage { get; set; }
	/// <summary>Hold the title's exit at this many seconds in, for pictures (0: off).</summary>
	[Property] public float TestLeaving { get; set; }
	[Local] public bool Started;
	[Local] public bool Up;
	[Local] public int State;
	[Local] public int Page;
	[Local] public float Clock;
	[Local] public float StateAt;
	[Local] public float PageAt;
	[Local] public float LeaveAt;
	[Local] public float Wide;
	[Local] public int Hot;
	[Local] public int Cursor;
	[Local] public bool Dressing;
	[Local] public int Count;
	[Local] public int Want;
	[Local] public int Heard;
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
	[Local] public bool WasBusy;

	[Glsl( "float(sg_ui[SG_UI_FRAME])" )] static float Frame() => 0f;
	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;
	[Glsl( "sgEmit(1110u, 0u, 0u, 0u, vec4(float({0}), 0.0, 0.0, 0.0))" )] static void Run( float scale ) { }
	[Glsl( "sgEmit(1111u, 0u, 0u, 0u, vec4(0.0))" )] static void Leave() { }

	/// <summary>The one place the menu sends the match back to the title. Party has no message for it yet: party.Reset() goes here.</summary>
	static void ReturnToTitle( Party party )
	{
		party.Reset();
	}

	[Message] public void Back() { Page = Main; PageAt = Clock; Hot = 0; }

	public static Vector4 Cell( float x, float y, float wide, float tall ) => new Vector4( x / 2048f, y / 1536f, (x + wide) / 2048f, (y + tall) / 1536f );
	public bool Leaving => Clock - LeaveAt < 0.6f;
	int Does( int k ) => !Dressing && k >= Dress ? k + 1 : k;

	Element Item( int k )
	{
		int id = k + 1, does = Does( k ), at = (State == Paused ? Items : 0) + does;
		bool still = Motion.Still(), lit = Lean[k].x > 0.5f;
		float lean = clamp( Lean[k].x, 0f, 1f ), come = (Clock - StateAt - 0.12f - k * 0.05f) / 0.22f, since = Done == id ? Clock - DoneAt : 9f;
		float going = Going != 0 ? clamp( (Clock - GoAt) / 0.1f, 0f, 1f ) : 0f, stays = Going != 0 && Going != id ? 1f - 0.6f * going : 1f;
		float gone = Leaving ? Motion.In( (Clock - LeaveAt - k * 0.03f) / 0.18f ) : 0f;
		var colour = does == Go ? Ui.Hex( "#ffc208" ) : does == Dress ? Ui.Hex( "#4dd159" ) : does == Tune ? Ui.Hex( "#33e6db" ) : Ui.Hex( "#ff4236" );
		return
			<div class="mn-item" style={{ Left = 104f + (still ? 0f : 18f * lean - 60f * (1f - Motion.Out( come )) - 90f * gone), Top = Count == Items ? 566f + k * 104f : 612f + k * 106f, Opacity = Motion.Fade( come * 2.5f ) * stays * (1f - gone) }}>
				<button class="mn-button" style={{ Scale = Motion.Squeeze( since ) }} onMouseEnter={() => { Hot = id; Heard = 1; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Clicked = id; }}>
					<img class="mn-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 7f + 5f * lean, Top = 7f + 5f * lean, Width = 452f, Height = 86f, Tint = Ui.Hex( "#e840c2" ) }} />
					<img class="mn-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 452f, Height = 86f, Tint = Ui.Hex( "#231b47" ) }} />
					<img class="mn-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 452f, Height = 86f, Tint = colour, Opacity = lean }} />
					<div class={lit ? "mn-lamp mn-lamp-lit" : "mn-lamp"}><span class={lit ? "mn-lamp-text mn-ink" : "mn-lamp-text"}>{id}</span></div>
					<span class={lit ? "mn-name mn-ink" : "mn-name"}>{Names[at]}</span>
				</button>
			</div>;
	}

	Element Letter( int k )
	{
		float t = Clock - StateAt, come = (t - 0.1f - k * 0.06f) / 0.26f, gone = Leaving ? Motion.In( (Clock - LeaveAt - k * 0.05f) / 0.3f ) : 0f;
		bool still = Motion.Still();
		return <img class="mn-img" src={Plate} uv={Cell( 8f + 508f * k, 300f, 500f, 540f )} style={{ Left = LockupLeft + LetterLeft[k] - 5f, Top = LockupTop + 123f + 30f * k + (still ? 0f : -90f * (1f - Motion.Back( come )) + 1100f * gone), Width = 250f, Height = 270f, Opacity = Motion.Fade( come * 3f ) * (still ? 1f - gone : 1f) }} />;
	}

	Element Lockup()
	{
		float t = Clock - StateAt, tape = (t - 0.02f) / 0.24f, press = (t - 0.42f) / 0.24f, gone = Leaving ? Motion.In( (Clock - LeaveAt) / 0.2f ) : 0f;
		bool still = Motion.Still();
		return
			<>
				<img class="mn-img" src={Plate} uv={Cell( 8f, 8f, 760f, 280f )} style={{ Left = LockupLeft - 22f + (still ? 0f : -420f * (1f - Motion.Back( tape )) - 500f * gone), Top = LockupTop, Width = 380f, Height = 140f, Opacity = Motion.Fade( tape * 3f ) * (1f - gone) }} />
				{for ( int k = 0; k < 4; k++ ) <Letter k={k} />}
				<img class="mn-img" src={Plate} uv={Cell( 8f, 860f, 300f, 300f )} style={{ Left = LockupLeft + 652f, Top = LockupTop + 338f + Motion.Bob( Clock, 5f ) + (still ? 0f : 1100f * (Leaving ? Motion.In( (Clock - LeaveAt - 0.2f) / 0.3f ) : 0f)), Width = 150f, Height = 150f, Scale = still ? 1f : Motion.Back( press ), Opacity = Motion.Fade( press * 3f ) * (still ? 1f - gone : 1f) }} />
			</>;
	}

	Element Hold()
	{
		float come = Motion.Out( (Clock - StateAt) / 0.2f );
		return
			<>
				<div class="mn-bar mn-bar-shadow" style={{ Left = 122f, Top = 302f }} />
				<div class="mn-bar mn-bar-shadow" style={{ Left = 232f, Top = 302f }} />
				<div class="mn-bar" style={{ Left = 110f, Top = 290f, Opacity = come }} />
				<div class="mn-bar" style={{ Left = 220f, Top = 290f, Opacity = come }} />
			</>;
	}

	Element Cover()
	{
		bool paused = State == Paused;
		float gone = Leaving ? Motion.Fade( (Clock - LeaveAt) / 0.3f ) : 0f, shown = Motion.Fade( (Clock - StateAt) / 0.2f ) * (1f - gone);
		return
			<div class="mn-cover">
				{paused && <div class="mn-veil" style={{ Width = Wide, Opacity = 0.7f * shown }} />}
				{for ( int k = 0; k < 24; k++ ) <div class="mn-shade" style={{ Width = 300f + 30f * k, Opacity = paused ? 0f : 0.034f * shown }} />}
				{for ( int k = 0; k < 5; k++ ) <img class="mn-img" src={Kit} uv={UiKit.At( UiKit.Halftone )} style={{ Left = k * 448f, Top = 0f, Width = 448f, Height = 150f, Tint = Ui.Hex( "#e840c2" ), Opacity = (paused ? 0.22f : 0.4f) * shown }} />}
				{!paused && <Lockup />}
				{paused && <Hold />}
				{for ( int k = 0; k < Count; k++ ) <Item k={k} />}
			</div>;
	}

	Element Sheet()
	{
		float come = Motion.Out( (Clock - PageAt) / 0.2f ), lean = clamp( BackLean.x, 0f, 1f );
		bool lit = lean > 0.5f;
		return
			<div class="mn-cover">
				<div class="mn-veil" style={{ Width = Wide, Opacity = 0.86f * come }} />
				{for ( int k = 0; k < 5; k++ ) <img class="mn-img" src={Kit} uv={UiKit.At( UiKit.Halftone )} style={{ Left = k * 448f, Top = 0f, Width = 448f, Height = 150f, Tint = Ui.Hex( "#e840c2" ), Opacity = 0.3f * come }} />}
				<button class="mn-button mn-back" style={{ Left = 60f + (Motion.Still() ? 0f : 10f * lean), Opacity = come, Scale = Motion.Squeeze( Done == BackId ? Clock - DoneAt : 9f ) }} onMouseEnter={() => { Hot = BackId; Heard = 1; }} onMouseLeave={() => { if ( Hot == BackId ) Hot = 0; }} onClick={() => { Clicked = BackId; }}>
					<img class="mn-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 6f + 4f * lean, Top = 6f + 4f * lean, Width = 250f, Height = 68f, Tint = Ui.Hex( "#e840c2" ) }} />
					<img class="mn-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 250f, Height = 68f, Tint = Ui.Hex( "#231b47" ) }} />
					<img class="mn-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 250f, Height = 68f, Tint = Ui.Hex( "#ffc208" ), Opacity = lean }} />
					<div class={lit ? "mn-lamp mn-lamp-esc mn-lamp-lit" : "mn-lamp mn-lamp-esc"}><span class={lit ? "mn-esc mn-ink" : "mn-esc"}>ESC</span></div>
					<span class={lit ? "mn-back-text mn-ink" : "mn-back-text"}>BACK</span>
				</button>
			</div>;
	}

	Element Root() => <div class="mn-hud">{Page == Main && <Cover />}{Page == Settings && <Sheet />}</div>;

	void Act( int id )
	{
		var party = Scene.First<Party>();
		var profile = Scene.First<Profile>();
		if ( id == BackId ) { Back(); Sfx.Flat( Sounds.UiBack, 0.6f, 1f ); return; }
		int does = Does( id - 1 );
		if ( does == Tune ) { Page = Settings; PageAt = Swift ? Clock - 5f : Clock; Hot = 0; Sfx.Flat( Sounds.UiClick, 0.6f, 0.9f ); return; }
		if ( does == Dress ) { Page = Wardrobe; PageAt = Swift ? Clock - 5f : Clock; Hot = 0; Sfx.Flat( Sounds.UiClick, 0.6f, 1.1f ); return; }
		if ( State == Title )
		{
			if ( does == Go ) { party.Begin(); State = Playing; LeaveAt = Clock; Hot = 0; Sfx.Flat( Sounds.LiftDing, 0.9f, 1f ); return; }
			if ( profile.IsValid() ) profile.Flush();
			Leave();
			return;
		}
		if ( does == Quit ) { ReturnToTitle( party ); Sfx.Flat( Sounds.UiBack, 0.7f, 0.8f ); }
		else Sfx.Flat( Sounds.UiBack, 0.6f, 1.1f );
		State = Playing; StateAt = Clock; Hot = 0;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var fx = Scene.First<SyntyEffects>();
		if ( !party.IsValid() || !party.Started ) return;
		Ui.Begin();
		Clock = Frame() / 60f;
		var view = View();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		if ( !Started )
		{
			Started = true; Page = TestPage; StateAt = TestPage != 0 || TestState == Paused ? Clock - 5f : Clock; PageAt = Clock - 5f; Pace = 1f; DoneAt = -10f; LeaveAt = -10f;
			State = TestState != 0 ? TestState : party.Phase == Party.Title ? Title : Playing;
		}
		if ( TestLeaving > 0f ) { State = Playing; LeaveAt = Clock - TestLeaving; StateAt = Clock - 5f; }
		bool escape = sgKeyPressed( 27 ) > 0.5f, busy = fx.IsValid() && fx.Open;
		if ( State == Playing )
		{
			if ( party.Phase == Party.Title && !Leaving ) { State = Title; StateAt = Clock; Page = Main; Cursor = 0; Hot = 0; Going = 0; }
			else if ( escape && !busy && !WasBusy && party.Phase != Party.Title ) { State = Paused; StateAt = Clock; Page = Main; Cursor = 0; Hot = 0; Going = 0; Sfx.Flat( Sounds.UiClick, 0.6f, 0.8f ); }
		}
		else if ( escape )
		{
			if ( Page != Main ) Want = BackId;
			else if ( State == Paused ) Want = 1;
		}
		else if ( State == Title && party.Phase != Party.Title && TestState == 0 ) State = Playing;
		WasBusy = busy;
		Up = State != Playing;
		Dressing = party.Floor == Party.Roof && (party.Phase == Party.Title || party.Phase == Party.Lobby);
		Count = Dressing ? Items : Items - 1;
		Cursor = min( Cursor, Count - 1 );
		float pace = State == Paused ? 0f : 1f;
		if ( pace != Pace ) { Pace = pace; Run( pace ); }
		if ( !Up && !Leaving ) { Ui.End(); Want = 0; Clicked = 0; return; }

		float tick = clamp( Clock - ClockWas, 0f, 0.05f );
		ClockWas = Clock;
		bool snap = false;
		if ( Up && Page == Main )
		{
			if ( sgKeyPressed( 40 ) > 0.5f || sgKeyPressed( 83 ) > 0.5f ) { Cursor = (Cursor + 1) % Count; Hot = 0; Heard = 1; snap = true; }
			if ( sgKeyPressed( 38 ) > 0.5f || sgKeyPressed( 87 ) > 0.5f ) { Cursor = (Cursor + Count - 1) % Count; Hot = 0; Heard = 1; snap = true; }
			if ( sgKeyPressed( 13 ) > 0.5f || sgKeyPressed( 32 ) > 0.5f ) Want = Hot > 0 && Hot <= Count ? Hot : Cursor + 1;
			for ( int k = 0; k < Count; k++ ) if ( sgKeyPressed( 49 + k ) > 0.5f ) Want = k + 1;
			if ( Hot > 0 && Hot <= Count ) Cursor = Hot - 1;
		}
		if ( !Up ) { Want = 0; Clicked = 0; Going = 0; }
		if ( Clicked != 0 && Going == 0 && Want == 0 )
		{
			Going = Clicked; GoAt = Clock; Done = Clicked; DoneAt = Clock;
			Sfx.Flat( Sounds.UiClick, 0.6f, Clicked == BackId ? 0.9f : 1f + 0.05f * Clicked );
		}
		Clicked = 0;
		if ( Want != 0 ) { Swift = true; Going = 0; Act( Want ); }
		else if ( Going != 0 && Clock - GoAt >= (Motion.Still() ? 0f : 0.14f) ) { int go = Going; Going = 0; Swift = false; Act( go ); }
		Want = 0;
		for ( int k = 0; k < Items; k++ )
		{
			bool lit = Page == Main && (Going != 0 ? Going == k + 1 : Hot == k + 1 || (Hot == 0 && Cursor == k));
			var eased = snap ? new Vector2( lit ? 1f : 0f, 0f ) : Motion.Spring( new Vector2( Lean[k].x, Lean[k].y ), lit ? 1f : 0f, tick );
			Lean[k] = new Vector4( eased.x, eased.y, 0f, 0f );
		}
		BackLean = Motion.Spring( BackLean, Page != Main && (Hot == BackId || Going == BackId) ? 1f : 0f, tick );
		if ( Heard != 0 ) { Heard = 0; Sfx.Flat( Sounds.UiHover, 0.3f, 0.9f + 0.06f * Cursor ); }
		if ( Up ) Ui.BeginModal();
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
