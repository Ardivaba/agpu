/// <summary>
/// The game's screen UI, all on the GPU: a main menu, a settings page and the in-game HUD (health and armour bars, a
/// timer, the score, ammo, name tags over the runners, a minimap from a view camera, a scoreboard while Tab is held).
/// Escape / Backspace goes back a page. Mouse, or the arrows / Tab with Enter / Space.
/// </summary>
[Title( "Game UI" ), Category( "UI Kit" ), Icon( "dashboard" )]
public sealed class GameUi : GpuComponent
{
	/// <summary>The minimap: a view camera's feed (project.json sgpu.views[0], MapCam).</summary>
	[Property] public Texture Minimap { get; set; } = "view:0";
	/// <summary>0 menu, 1 settings, 2 playing.</summary>
	[Property, Range( 0, 2 )] public int StartPage { get; set; } = 0;

	// the page and the settings: this machine's own values ([Local]), kept by the component, shown by the widgets
	[Local] public int Page = -1;
	[Local] public float Volume = 0.8f;
	[Local] public float Sensitivity = 1.5f;
	[Local] public float FieldOfView = 90;
	[Local] public bool Music = true;
	[Local] public bool ShowMinimap = true;
	[Local] public bool Subtitles;
	[Local] public int Difficulty = 1;
	[Local] public int Plays;
	// the "game"
	[Local] public float PlayTime;
	[Local] public float Health = 100;
	[Local] public int Ammo = 30;

	static readonly string[] Names = { "Terry", "Garry", "Layla", "Kenji", "Ada", "Boris" };
	static readonly string[] Levels = { "Easy", "Normal", "Hard" };

	protected override void OnUpdate()
	{
		if ( Page < 0 ) Page = StartPage;
		Ui.Begin();
		Ui.Accent = Ui.Hex( "#3d8bff" );
		if ( Page == 2 ) Hud();
		else Menu();
		Ui.End();
	}

	// ------------------------------------------------------------------ menus

	void Menu()
	{
		var screen = Ui.Screen;
		int title = Ui.Font( "fonts/Poppins-Bold.ttf" );
		// a Panel, not a Box: it blocks the mouse for the world behind the menu (the kiosk)
		// the backdrop covers the whole screen, a phone's notch too (Ui.Screen is the safe area the widgets stay inside)
		Ui.Panel( Ui.FullScreen, UiStyle.None with { Background = Ui.Hex( "#0b1020e0" ), GradientTo = Ui.Hex( "#050711f0" ) } );

		// responsive: the margins, the title and the menu follow the safe area's width (UI units: 1080 tall, so a phone in
		// portrait is about 500 wide and a desktop 1920): narrow screens get smaller margins, a title that shrinks to fit
		// (Ui.FitText) and a subtitle and footer that wrap
		bool narrow = screen.Width < 900;
		float margin = narrow ? 36 : 140;
		float x0 = screen.Left + margin, w = screen.Width - margin * 2;

		// the title slides in from the left
		float slide = Ui.Animate( 1, Page == 0 || narrow ? 0 : -60, 8 );
		var head = new Rect( x0 + slide, screen.Top + (narrow ? 110 : 150), MathF.Min( w, 900 ), 120 );
		var titleStyle = UiStyle.Text with { Font = title, FontSize = 96, FontColor = Color.White };
		float titleSize = Ui.FitFontSize( head, "A&GPU UI KIT", titleStyle, 40 );
		Ui.FitText( head.TakeTop( titleSize * 1.25f ), "A&GPU UI KIT", titleStyle, 40 );
		Ui.Text( head.SkipTop( titleSize * 1.3f ).TakeTop( 90 ), "Immediate-mode widgets, laid out and drawn on the GPU",
			UiStyle.Text with { FontSize = 30, FontColor = Ui.Hex( "#9fb0cc" ), TextAlign = TextAlign.TopLeft | TextAlign.Wrap } );

		if ( Page == 0 )
		{
			Ui.BeginColumn( new Rect( x0, screen.Top + (narrow ? 380 : 420), MathF.Min( w, 420 ), 400 ), 16 );
			var big = UiStyle.Button with { FontSize = 34, Font = title, FontWeight = 0, TextAlign = TextAlign.MiddleLeft, Padding = new Vector4( 32, 0, 32, 0 ) };
			if ( Ui.Button( Ui.Next( 78 ), "Play", big ) ) { Page = 2; Plays++; }
			if ( Ui.Button( Ui.Next( 78 ), "Settings", big ) ) Page = 1;
			Ui.Button( Ui.Next( 78 ), "Credits", big );
			Ui.EndLayout();
			Ui.Text( new Rect( x0, screen.Bottom - (narrow ? 130 : 90), w, narrow ? 100 : 40 ), $"Played {Plays} times  •  Arrows / Tab to move, Enter to choose, Esc to go back",
				UiStyle.Text with { FontSize = 24, FontColor = Ui.Hex( "#6c7a92" ), TextAlign = TextAlign.BottomLeft | TextAlign.Wrap } );
		}
		else Settings( screen, title );
	}

	void Settings( Rect screen, int title )
	{
		bool narrow = screen.Width < 900;
		float margin = narrow ? 24 : 140;
		var card = new Rect( screen.Left + margin, screen.Top + (narrow ? 300 : 340), MathF.Min( screen.Width - margin * 2, 820 ), 700 );
		float label = MathF.Min( 300, card.Width * 0.36f );
		Ui.BeginPanel( card, UiStyle.Panel with { Padding = new Vector4( 36, 28, 36, 28 ) }, 14 );
		Ui.Text( Ui.Next( 56 ), "Settings", UiStyle.Text with { Font = title, FontSize = 44 } );
		Volume = Ui.Slider( "Volume", Volume, 0, 1, 0.05f, 2 );
		Sensitivity = Ui.Slider( "Mouse sensitivity", Sensitivity, 0.1f, 5, 0.1f, 1 );
		FieldOfView = Ui.Slider( "Field of view", FieldOfView, 60, 120, 1, 0 );
		Music = Ui.Toggle( "Music", Music );
		ShowMinimap = Ui.Toggle( "Show minimap", ShowMinimap );
		Subtitles = Ui.Toggle( "Subtitles", Subtitles );

		// difficulty: three tabs
		var row = Ui.Next( 52 );
		Ui.FitText( row.TakeLeft( label ), "Difficulty", UiStyle.Text with { FontColor = Ui.Hex( "#ebebeb" ) }, 16 );
		var tabs = row.SkipLeft( label );
		for ( int i = 0; i < 3; i++ )
			if ( Ui.Button( tabs.Column( i, 3, 8 ), Levels[i], Difficulty == i ) ) Difficulty = i;

		Ui.Space( 6 );
		var name = Ui.TextEntry( "Your name" );
		var bottom = Ui.Next( 60 );
		if ( Ui.Button( bottom.TakeLeft( narrow ? 130 : 180 ), "Back" ) || Ui.Back ) Page = 0;
		Ui.Text( bottom.SkipLeft( narrow ? 150 : 200 ), name.Length > 0 ? $"Hello, {name}!" : "Type a name above",
			UiStyle.Text with { FontColor = Ui.Hex( "#9fb0cc" ), FontSize = 26 } );
		Ui.EndPanel();
	}

	// ------------------------------------------------------------------ the HUD

	void Hud()
	{
		PlayTime += Time.Delta;
		Health = 55 + 40 * MathF.Sin( PlayTime * 0.7f );
		Ammo = 30 - (int)(PlayTime * 3) % 31;
		if ( Ui.Back ) Page = 0;

		var screen = Ui.Screen;
		int mono = Ui.Font( "fonts/RobotoMono-Medium.ttf" );
		int title = Ui.Font( "fonts/Poppins-Bold.ttf" );
		var card = UiStyle.Panel with { Padding = new Vector4( 20, 14, 20, 14 ), BorderRadius = 12, ShadowBlur = 16 };

		// name tags over the runners: world positions on the screen
		foreach ( var r in Scene.All<Runner>() )
		{
			var p = Ui.WorldToScreen( r.WorldPosition + Vector3.Up * 30 );
			if ( p.z < 0.5f ) continue;
			var tag = Names[r.PlayerName % 6];
			var size = Ui.MeasureText( tag, UiStyle.Button with { FontSize = 22 } );
			var at = new Rect( p.x - size.x * 0.5f, p.y - size.y, size.x, size.y );
			Ui.Box( at, UiStyle.None with { Background = Ui.Hex( "#000000a0" ), BorderRadius = size.y * 0.5f } );
			Ui.Text( at, tag, UiStyle.Text with { FontSize = 22, TextAlign = TextAlign.MiddleCenter, FontWeight = 0.4f } );
		}

		// a phone in portrait (the safe area under 900 units wide): the cards stack, the map shrinks, the hint moves up
		bool narrow = screen.Width < 900;
		float m = narrow ? 24 : 40;

		// top left: the player card
		var me = new Rect( screen.Left + m, screen.Top + m, MathF.Min( 460, screen.Width - m * 2 ), 150 );
		Ui.Box( me, card );
		var inside = me.Shrink( 22, 16, 22, 16 );
		Ui.Text( inside.TakeTop( 40 ), Names[0], UiStyle.Text with { Font = title, FontSize = 32 } );
		var hp = inside.SkipTop( 50 ).TakeTop( 26 );
		var hpColor = Health > 50 ? Ui.Hex( "#3ddc84" ) : Health > 25 ? Ui.Hex( "#ffb02e" ) : Ui.Hex( "#ff4d4d" );
		Ui.ProgressBar( hp.SkipRight( 90 ), Health / 100, hpColor );
		Ui.Text( hp.TakeRight( 80 ), $"{Health:F0}", UiStyle.Text with { Font = mono, FontSize = 26, TextAlign = TextAlign.MiddleRight } );
		var armor = inside.SkipTop( 86 ).TakeTop( 14 );
		Ui.ProgressBar( armor.SkipRight( 90 ), 0.6f, Ui.Hex( "#5aa9ff" ) );

		// top centre: time and score
		var clock = narrow ? new Rect( screen.Left + m, me.Bottom + 16, 260, 96 )
			: screen.Place( new Vector2( 0.5f, 0 ), new Vector2( 260, 96 ), new Vector2( 0, 40 ) );
		Ui.Box( clock, card );
		Ui.Text( clock.TakeTop( 60 ), Format.Time( PlayTime ), UiStyle.Text with { Font = mono, FontSize = 44, TextAlign = TextAlign.MiddleCenter } );
		Ui.Text( clock.SkipTop( 54 ), $"{Levels[Difficulty]}  •  wave {1 + (int)(PlayTime / 20)}",
			UiStyle.Text with { FontSize = 20, TextAlign = TextAlign.MiddleCenter, FontColor = Ui.Hex( "#9fb0cc" ) } );

		// top right: the minimap (a view camera's feed)
		if ( ShowMinimap )
		{
			float side = narrow ? MathF.Min( 180, screen.Width - m * 3 - 260 ) : 300;
			var map = narrow ? new Rect( screen.Right - m - side, me.Bottom + 16, side, side )
				: screen.Place( new Vector2( 1, 0 ), new Vector2( 300, 300 ), new Vector2( -40, 40 ) );
			Ui.Box( map.Grow( 6 ), UiStyle.Panel with { BorderRadius = 22, Padding = Vector4.Zero } );
			Ui.Feed( map, Minimap, 16 );
			Ui.Outline( map, Color.White.WithAlpha( 0.25f ), 2, 16 );
			Ui.Text( map.TakeBottom( 40 ), "MAP", UiStyle.Text with { FontSize = 20, TextAlign = TextAlign.MiddleCenter, FontWeight = 0.8f } );
		}

		// bottom right: ammo
		var ammo = screen.Place( new Vector2( 1, 1 ), new Vector2( 260, 110 ), new Vector2( -m, -m ) );
		Ui.Box( ammo, card );
		Ui.Text( ammo.Shrink( 20, 6, 20, 30 ), $"{Ammo,2} / 90", UiStyle.Text with { Font = mono, FontSize = 52, TextAlign = TextAlign.MiddleRight } );
		Ui.Text( ammo.TakeBottom( 36 ).Shrink( 20, 0, 20, 6 ), "PULSE RIFLE", UiStyle.Text with { FontSize = 18, TextAlign = TextAlign.MiddleRight, FontColor = Ui.Hex( "#9fb0cc" ) } );

		// bottom left: hint
		var hint = narrow ? new Rect( screen.Left + m, ammo.Top - 70, screen.Width - m * 2, 60 ) : new Rect( screen.Left + 40, screen.Bottom - 70, 900, 40 );
		Ui.Text( hint, "Hold Tab: scoreboard  •  Esc: menu",
			UiStyle.Text with { FontSize = 22, FontColor = Color.White.WithAlpha( 0.6f ), TextAlign = TextAlign.BottomLeft | TextAlign.Wrap } );

		// an arrival title card, typed in, then faded out; a narrator's subtitle, word by word
		if ( PlayTime < 4 )
			Ui.TitleCard( Format.Reveal( "01  THE ARENA", PlayTime * 24 ), "a GPU UI kit demo", narrow ? screen.Top + 520 : 330, MathX.Clamp( 4 - PlayTime, 0, 1 ) );
		// (portrait: the narrator's line sits above the hint, clear of the ammo card)
		if ( narrow ) Ui.Text( new Rect( screen.Left + m, hint.Top - 130, screen.Width - m * 2, 120 ), Format.Words( "Every widget here is laid out, hit-tested and drawn on the GPU.", (int)(PlayTime * 3) ),
			UiStyle.Subtitle with { Opacity = MathX.Clamp( 8 - PlayTime, 0, 1 ) } );
		else Ui.Subtitle( Format.Words( "Every widget here is laid out, hit-tested and drawn on the GPU.", (int)(PlayTime * 3) ),
			MathX.Clamp( 8 - PlayTime, 0, 1 ) );

		// the scoreboard fades and slides in while Tab is held
		float open = Ui.Animate( 2, Input.Down( "Score" ) ? 1 : 0, 14 );
		if ( open > 0.01f ) Scoreboard( screen, title, mono, open );
	}

	void Scoreboard( Rect screen, int title, int mono, float open )
	{
		Ui.Opacity = open;
		// narrower than 760 + margins: the columns and type scale down with the board
		float bw = MathF.Min( 760, screen.Width - 32 ), k = bw / 760;
		var board = screen.Place( new Vector2( 0.5f, 0.5f ), new Vector2( bw, 330 ), new Vector2( 0, 40 * (1 - open) ) );
		Ui.BeginPanel( board, UiStyle.Panel with { Padding = new Vector4( 30, 24, 30, 24 ) }, 4 );
		Ui.Text( Ui.Next( 56 ), "SCOREBOARD", UiStyle.Text with { Font = title, FontSize = 36 } );
		var header = Ui.Next( 36 );
		var hs = UiStyle.Text with { FontSize = 20, FontColor = Ui.Hex( "#7f8ca3" ), FontWeight = 0.5f };
		Ui.Text( header.Span( 12 * k, 300 * k ), "PLAYER", hs );
		Ui.Text( header.Span( 330 * k, 120 * k ), "SCORE", hs with { TextAlign = TextAlign.MiddleRight } );
		Ui.Text( header.Span( 470 * k, 100 * k ), "PING", hs with { TextAlign = TextAlign.MiddleRight } );
		Ui.Text( header.Span( 590 * k, 90 * k ), "K / D", hs with { TextAlign = TextAlign.MiddleRight } );
		int i = 0;
		foreach ( var r in Scene.All<Runner>() )
		{
			var row = Ui.Next( 50 );
			Ui.Fill( row, i % 2 == 0 ? Color.White.WithAlpha( 0.05f ) : Color.White.WithAlpha( 0 ), 8 );
			if ( i == 0 ) Ui.Fill( row.TakeLeft( 4 ), Ui.Accent, 2 );
			var cell = UiStyle.Text with { FontSize = 26 * MathF.Max( k, 0.7f ) };
			var num = cell with { Font = mono, TextAlign = TextAlign.MiddleRight };
			Ui.Text( row.Span( 12 * k, 300 * k ), $"{i + 1}.  {Names[r.PlayerName % 6]}", cell );
			Ui.Text( row.Span( 330 * k, 120 * k ), $"{r.Score:N0}", num );
			Ui.Text( row.Span( 470 * k, 100 * k ), $"{18 + r.PlayerName * 23}", num );
			Ui.Text( row.Span( 590 * k, 90 * k ), $"{r.Score / 7}/{2 + r.PlayerName}", num );
			i++;
		}
		Ui.EndPanel();
		Ui.Opacity = 1;
	}
}
