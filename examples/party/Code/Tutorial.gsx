using static Sandbox.Gpu.Glsl;

/// <summary>
/// The tutorial: while everyone falls to a storey that has a film in TutorialTable, one card comes down in the middle
/// of the screen, the film looping in it under the storey's name, and under the film the keys, each cap going down
/// and filling with the player's colour in the frames the film's player holds it. T puts it away or brings it back,
/// only as the floor breaks and during the fall (in play T is the second action); Profile keeps that. The fall lasts
/// as long as the film while the card is wanted, and the film's own sound plays with it. A storey's film
/// is a take of tools/takes, a row of TutorialTable once it is filmed, and a texture here, drawn by Film.
/// </summary>
[Title( "Tutorial" ), Category( "Party" ), Icon( "smart_display" ), Order( 61 )]
public sealed class Tutorial : GpuComponent
{
	public const float CardWide = 800f, CardTall = 622f, CardTop = 108f, FilmWide = 768f, FilmTall = 432f;
	const float ComeAt = 0.1f, Lands = 0.5f, LeaveBefore = 0.3f, Loud = 0.8f, Pitch = 60f, Key = 54f, Bar = 300f, KeysLeft = 143f, KeysTop = 488f;
	const int W = 0, A = 1, S = 2, D = 3, Space = 4, Second = 5, Voice = 31, Recall = (int)(TutorialTable.Fps / 2f);
	static readonly string[] KeyName = { "W", "A", "S", "D", "SPACE", "T" };

	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Kit { get; set; } = "textures/ui-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Freezer { get; set; } = "textures/tutorial-freezer.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Pool { get; set; } = "textures/tutorial-pool.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Office { get; set; } = "textures/tutorial-office.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Dark { get; set; } = "textures/tutorial-dark.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Arcade { get; set; } = "textures/tutorial-arcade.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture War { get; set; } = "textures/tutorial-war.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Sky { get; set; } = "textures/tutorial-sky.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Race { get; set; } = "textures/tutorial-race.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Beat { get; set; } = "textures/tutorial-beat.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Skate { get; set; } = "textures/tutorial-skate.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Moto { get; set; } = "textures/tutorial-moto.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Lava { get; set; } = "textures/tutorial-lava.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Diner { get; set; } = "textures/tutorial-diner.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Soccer { get; set; } = "textures/tutorial-soccer.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Seesaw { get; set; } = "textures/tutorial-seesaw.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Tictac { get; set; } = "textures/tutorial-tictac.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Lift { get; set; } = "textures/tutorial-lift.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Bell { get; set; } = "textures/tutorial-bell.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Carousel { get; set; } = "textures/tutorial-carousel.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Court { get; set; } = "textures/tutorial-court.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Cue { get; set; } = "textures/tutorial-cue.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Alley { get; set; } = "textures/tutorial-alley.dds";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Conga { get; set; } = "textures/tutorial-conga.dds";
	/// <summary>For pictures: the storey whose film to show all the time, whatever the match is doing (-1: as the game has it).</summary>
	[Property] public int TestShow { get; set; } = -1;
	/// <summary>For pictures: the tutorial put away.</summary>
	[Property] public bool TestOff { get; set; }

	[Local] public bool Started;
	[Local] public bool Synced;
	/// <summary>The player has put the tutorial away.</summary>
	[Local] public bool Off;
	/// <summary>It is the time for it: the floor is breaking or everyone is falling, to a storey with a film.</summary>
	[Local] public bool Open;
	/// <summary>The card is up.</summary>
	[Local] public bool Showing;
	[Local] public float Clock;
	[Local] public float Wide;
	[Local] public float OpenAt;
	[Local] public float ShutAt;
	[Local] public float ShownAt;
	[Local] public float GoneAt;
	[Local] public float ToggledAt;
	[Local] public int Clip;
	/// <summary>The film's sound is on.</summary>
	[Local] public bool Heard;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;

	[Glsl( "sgSoundInSlot({0}, {1}, vec3(0.0), {2}, {3}, 0.0, true)" )] static void PutOn( int slot, int sound, float volume, float pitch ) { }

	static int SoundOf( int storey ) =>
		storey == Party.Freezer ? Sounds.FilmFreezer :
		storey == Party.Flood ? Sounds.FilmPool :
		storey == Party.Office ? Sounds.FilmOffice :
		storey == Party.Dark ? Sounds.FilmDark :
		storey == Party.Arcade ? Sounds.FilmArcade :
		storey == Party.War ? Sounds.FilmWar :
		storey == Party.Sky ? Sounds.FilmSky :
		storey == Party.Race ? Sounds.FilmRace :
		storey == Party.Beat ? Sounds.FilmBeat :
		storey == Party.Skate ? Sounds.FilmSkate :
		storey == Party.Moto ? Sounds.FilmMoto :
		storey == Party.Lava ? Sounds.FilmLava :
		storey == Party.Diner ? Sounds.FilmDiner :
		storey == Party.Soccer ? Sounds.FilmSoccer :
		storey == Party.Seesaw ? Sounds.FilmSeesaw :
		storey == Party.Tictac ? Sounds.FilmTictac :
		storey == Party.Lift ? Sounds.FilmLift :
		storey == Party.Bell ? Sounds.FilmBell :
		storey == Party.Carousel ? Sounds.FilmCarousel :
		storey == Party.Court ? Sounds.FilmCourt :
		storey == Party.Cue ? Sounds.FilmCue :
		storey == Party.Alley ? Sounds.FilmAlley :
		storey == Party.Conga ? Sounds.FilmConga :
		-1;

	/// <summary>Seconds the fall to a storey takes: as long as its film while the card is wanted, the usual without.</summary>
	public float Fall( int storey ) => ClipOf( storey ) >= 0 && !Off ? max( ComeAt + Lands + TutorialTable.Seconds + LeaveBefore - Party.BreakSeconds, Party.FallSeconds ) : Party.FallSeconds;

	/// <summary>The film that teaches a storey (-1: it has none).</summary>
	static int ClipOf( int storey )
	{
		int clip = -1;
		for ( int i = TutorialTable.Clips - 1; i >= 0; i-- ) if ( TutorialTable.Storey[i] == storey ) clip = i;
		return clip;
	}
	static bool Down( int clip, int frame, int bit )
	{
		int f = ((frame % TutorialTable.Frames) + TutorialTable.Frames) % TutorialTable.Frames;
		return (TutorialTable.Held[clip * TutorialTable.Beats + f * TutorialTable.Beats / TutorialTable.Frames] & bit) != 0;
	}
	/// <summary>Seconds the key has been as it is now, down or up (no more than half a second is told apart).</summary>
	static float Lasted( int clip, float at, int bit )
	{
		int frame = (int)at, run = 0;
		bool down = Down( clip, frame, bit ), same = true;
		for ( int k = 1; k <= Recall; k++ ) { same = same && Down( clip, frame - k, bit ) == down; if ( same ) run++; }
		return (run + fract( at )) / TutorialTable.Fps;
	}
	static Vector4 Cell( int picture )
	{
		int frame = picture % TutorialTable.Frames;
		float across = TutorialTable.Across, rows = TutorialTable.Down, x = frame % TutorialTable.Across, y = frame / TutorialTable.Across;
		float edge = 0.5f / TutorialTable.Wide, lip = 0.5f / TutorialTable.Tall;
		return new Vector4( (x + edge) / across, (y + lip) / rows, (x + 1f - edge) / across, (y + 1f - lip) / rows );
	}
	static Color Blend( Vector3 from, Vector3 to, float t ) => new Color( from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, from.z + (to.z - from.z) * t, 1f );
	static Vector3 Mine()
	{
		var party = Scene.First<Party>();
		return party.IsValid() && party.Started ? new Vector3( party.Tint[0].x, party.Tint[0].y, party.Tint[0].z ) : Party.Colour( 0 );
	}

	/// <summary>Where the film is, in frames. In a match it waits for the card to land and plays once, ending as the card leaves; shown for pictures it goes round. Half a frame on, so a screen that runs as fast as the film shows every frame once.</summary>
	float Reel()
	{
		float wait = TestShow >= 0 ? 0f : Lands;
		float frames = max( Clock - ShownAt - wait, 0f ) * TutorialTable.Fps + 0.5f;
		return TestShow >= 0 ? frames - TutorialTable.Frames * floor( frames / TutorialTable.Frames ) : min( frames, TutorialTable.Frames - 0.5f );
	}

	Element Cap( int bit, int glyph, float left, float top )
	{
		float at = Reel(), since = Lasted( Clip, at, bit ), wide = glyph == Space ? Bar : Key;
		bool down = Down( Clip, (int)at, bit ), still = Motion.Still();
		float lit = down ? 1f : still ? 0f : 1f - Motion.Fade( since / (glyph == Space ? 0.4f : 0.14f) );
		float sunk = still ? 0f : down ? 6f * Motion.Out( since / 0.05f ) : 6f * (1f - Motion.Out( since / 0.1f ));
		float size = still ? 1f : down ? 0.96f - 0.05f * exp( -since * 26f ) : 1f;
		var mine = Mine();
		return
			<div class="tu-cap" style={{ Left = left, Top = top, Width = wide }}>
				<div class="tu-cap-base" style={{ Width = wide, BackgroundColor = Blend( new Vector3( 0.435f, 0.416f, 0.549f ), mine * 0.5f, lit ) }} />
				<div class="tu-cap-face" style={{ Width = wide, TranslateY = sunk, Scale = size, BackgroundColor = Blend( new Vector3( 0.169f, 0.141f, 0.322f ), mine, lit ) }}>
					<span class={down ? "tu-key-text tu-ink" : "tu-key-text"}>{KeyName[glyph]}</span>
				</div>
			</div>;
	}

	/// <summary>The storey's film at the frame it is on.</summary>
	Element Film( int storey, int frame )
	{
		var uv = Cell( frame );
		return
			<>
				{storey == Party.Freezer && <img class="tu-img" src={Freezer} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Flood && <img class="tu-img" src={Pool} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Office && <img class="tu-img" src={Office} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Dark && <img class="tu-img" src={Dark} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Arcade && <img class="tu-img" src={Arcade} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.War && <img class="tu-img" src={War} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Sky && <img class="tu-img" src={Sky} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Race && <img class="tu-img" src={Race} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Beat && <img class="tu-img" src={Beat} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Skate && <img class="tu-img" src={Skate} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Moto && <img class="tu-img" src={Moto} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Lava && <img class="tu-img" src={Lava} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Diner && <img class="tu-img" src={Diner} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Soccer && <img class="tu-img" src={Soccer} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Seesaw && <img class="tu-img" src={Seesaw} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Tictac && <img class="tu-img" src={Tictac} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Lift && <img class="tu-img" src={Lift} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Bell && <img class="tu-img" src={Bell} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Carousel && <img class="tu-img" src={Carousel} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Court && <img class="tu-img" src={Court} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Cue && <img class="tu-img" src={Cue} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Alley && <img class="tu-img" src={Alley} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
				{storey == Party.Conga && <img class="tu-img" src={Conga} uv={uv} style={{ Left = 0f, Top = 0f, Width = FilmWide, Height = FilmTall }} />}
			</>;
	}

	Element Screen()
	{
		float at = Reel();
		var mine = Mine();
		return
			<>
				<div class="tu-screen">
					<Film storey={TutorialTable.Storey[Clip]} frame={(int)at} />
					<div class="tu-track" />
					<div class="tu-played" style={{ Width = FilmWide * at / TutorialTable.Frames, BackgroundColor = new Color( mine.x, mine.y, mine.z, 1f ) }} />
				</div>
				<div class="tu-frame" />
			</>;
	}

	/// <summary>The key that puts the card away, on its corner: gold while the card is up.</summary>
	Element Lid()
	{
		bool still = Motion.Still();
		float come = (Clock - OpenAt - 0.3f) / 0.26f, shut = Open ? 0f : Motion.Fade( (Clock - ShutAt) / 0.2f ), pressed = Clock - ToggledAt;
		float sunk = still || pressed > 0.2f ? 0f : 5f * (1f - Motion.Out( pressed / 0.2f ));
		return
			<div class="tu-lid" style={{ Left = CardWide - 30f, Top = -26f, Scale = (still ? 1f : Motion.Back( come )) * Motion.Squeeze( pressed ), Opacity = Motion.Fade( come * 3f ) * (1f - shut) * (Off ? 0.8f : 1f) }}>
				<div class={Off ? "tu-lid-base" : "tu-lid-base tu-lid-base-on"} />
				<div class={Off ? "tu-lid-face" : "tu-lid-face tu-lid-face-on"} style={{ TranslateY = sunk }}>
					<span class={Off ? "tu-key-text tu-dim" : "tu-key-text tu-ink"}>T</span>
				</div>
			</div>;
	}

	Element Card()
	{
		bool still = Motion.Still();
		float come = (Clock - ShownAt) / 0.4f, gone = Showing ? 0f : Motion.In( (Clock - GoneAt) / 0.2f );
		float drop = still ? 0f : -200f * (1f - Motion.Back( come )) - 200f * gone, size = still ? 1f : (0.86f + 0.14f * Motion.Back( come )) * (1f - 0.1f * gone);
		return
			<div class="tu-card" style={{ TranslateY = drop, Scale = size, Opacity = Motion.Fade( come * 6f ) * (1f - gone) }}>
				<div class="tu-panel">
					<img class="tu-img" src={Kit} uv={UiKit.At( UiKit.Halftone )} style={{ Left = 0f, Top = 430f, Width = 792f, Height = 240f, Tint = Ui.Hex( "#e840c2" ), Opacity = 0.16f }} />
				</div>
				<Screen />
				<img class="tu-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 30f, Top = -24f, Width = 420f, Height = 72f, Tint = Ui.Hex( "#e840c2" ) }} />
				<img class="tu-img" src={Kit} uv={UiKit.At( UiKit.Tape )} style={{ Left = 24f, Top = -30f, Width = 420f, Height = 72f, Tint = Ui.Hex( "#ffc208" ) }} />
				<div class="tu-title" style={{ Left = 24f, Top = -30f }}><span class="tu-title-text">{Hud.Slams[TutorialTable.Storey[Clip]]}</span></div>
				<Cap bit={TutorialTable.KeyUp} glyph={W} left={KeysLeft + Pitch} top={KeysTop} />
				<Cap bit={TutorialTable.KeyLeft} glyph={A} left={KeysLeft} top={KeysTop + Pitch} />
				<Cap bit={TutorialTable.KeyDown} glyph={S} left={KeysLeft + Pitch} top={KeysTop + Pitch} />
				<Cap bit={TutorialTable.KeyRight} glyph={D} left={KeysLeft + Pitch * 2f} top={KeysTop + Pitch} />
				<Cap bit={TutorialTable.KeyAction} glyph={Space} left={KeysLeft + Pitch * 2f + Key + 40f} top={KeysTop + Pitch} />
				{TutorialTable.Second[Clip] != 0 && <Cap bit={TutorialTable.KeySecond} glyph={Second} left={KeysLeft + Pitch * 2f + Key + 40f + Bar + 20f} top={KeysTop + Pitch} />}
			</div>;
	}

	Element Group()
	{
		return
			<div class="tu-group" style={{ Left = (Wide - CardWide) * 0.5f, Top = CardTop, Scale = min( 1f, (Wide - 110f) / CardWide ) }}>
				{(Showing || Clock - GoneAt < 0.3f) && <Card />}
				<Lid />
			</div>;
	}

	Element Root() => <div class="tu-hud"><Group /></div>;

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		var profile = Scene.First<Profile>();
		var menu = Scene.First<Menu>();
		var wardrobe = Scene.First<Wardrobe>();
		Clock = party.Clock;
		if ( !Started ) { Started = true; OpenAt = -10f; ShutAt = -10f; ShownAt = -10f; GoneAt = -10f; ToggledAt = -10f; Off = TestOff; }
		if ( !Synced && profile.IsValid() && profile.Started ) { Synced = true; Off = TestOff || !Profile.Tutorials(); }

		bool falling = party.Phase == Party.Break || party.Phase == Party.Fall, covered = (menu.IsValid() && menu.Up) || (wardrobe.IsValid() && wardrobe.Open);
		int clip = ClipOf( TestShow >= 0 ? TestShow : party.Floor + 1 );
		bool open = clip >= 0 && (TestShow >= 0 || (falling && party.Fallen >= ComeAt && party.Fallen < Party.BreakSeconds + party.Falls - LeaveBefore));
		if ( falling && !covered && clip >= 0 && sgKeyPressed( 84 ) > 0.5f )
		{
			Off = !Off; ToggledAt = Clock;
			if ( profile.IsValid() ) profile.Flip( Profile.TutorialsOff );
			Sfx.Flat( Sounds.UiClick, 0.5f, Off ? 0.9f : 1.1f );
		}
		if ( open != Open )
		{
			Open = open;
			if ( open ) { OpenAt = Clock; Clip = clip; } else ShutAt = Clock;
		}
		bool showing = Open && !Off;
		if ( showing != Showing )
		{
			Showing = showing;
			if ( showing ) { ShownAt = Clock; Sfx.Flat( Sounds.UiHover, 0.4f, 0.9f ); } else GoneAt = Clock;
		}
		bool rolling = Showing && TestShow < 0 && Clock - ShownAt >= Lands && Clock - ShownAt < Lands + TutorialTable.Seconds;
		if ( rolling && !Heard )
		{
			int sound = SoundOf( TutorialTable.Storey[Clip] );
			if ( sound >= 0 ) PutOn( Voice, sound, max( Loud * Profile.Gain( Profile.Effects ), 0.002f ), 1f );
		}
		if ( !rolling && Heard ) Sound.Stop( Voice, 0.25f );
		Heard = rolling;

		if ( covered || !(Open || Clock - ShutAt < 0.3f || Clock - GoneAt < 0.3f) ) return;
		Ui.Begin();
		var view = View();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
