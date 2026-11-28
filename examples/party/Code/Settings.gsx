using static Sandbox.Gpu.Glsl;

/// <summary>
/// The settings, a page of the menu: how loud each part of the party is (ten lamps each), what the picture draws, and
/// how many seats a match has. Profile keeps what is chosen here. The pointer works everything; so do the keys (up and
/// down a line, left and right to change it, the top line being the tabs).
/// </summary>
[Title( "Settings" ), Category( "Party" ), Icon( "tune" ), Order( 63 )]
public sealed class Settings : GpuComponent
{
	const int Noise = 0, Picture = 1, Seating = 2, Tabs = 3;
	const float PanelWide = 1200f, PanelTop = 210f, PanelTall = 690f;
	static readonly string[] TabName = { "SOUND", "PICTURE", "SEATS" };
	static readonly string[] Channel = { "MASTER", "MUSIC", "EFFECTS", "AMBIENCE" };
	static readonly string[] Grade = { "LOW", "MEDIUM", "HIGH" };
	static readonly int[] Lines = { Profile.Levels, 1 + Profile.Switched, 1 };

	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Kit { get; set; } = "textures/ui-kit.png";
	[Property] public int TestTab { get; set; }
	[Local] public bool Started;
	[Local] public int Tab;
	[Local] public float TabAt;
	[Local] public int Hot;
	[Local] public int Want;
	[Local] public int Heard;
	[Local] public int Line;
	[Local] public bool Keyed;
	[Local] public float Clock;
	[Local] public float Wide;
	[Local] public float OpenAt;
	[Local] public bool Shown;
	[Local] public int Touched;
	[Local] public float TouchedAt;

	static Color Hue( int channel ) => channel == 0 ? Ui.Hex( "#ffc208" ) : channel == 1 ? Ui.Hex( "#e840c2" ) : channel == 2 ? Ui.Hex( "#33e6db" ) : Ui.Hex( "#4dd159" );
	static Color Seat( int k ) { var c = Party.Colour( k ); return new Color( c.x, c.y, c.z, 1f ); }
	bool At( int line ) => Keyed && Line == line;

	Element Mark( int line, float top ) => <img class="st-mark" src={Kit} uv={UiKit.At( UiKit.Pointer )} style={{ Top = top, Opacity = At( line ) ? 1f : 0f, Tint = Ui.Hex( "#ffc208" ) }} />;

	Element Pip( int channel, int level )
	{
		var profile = Scene.First<Profile>();
		int id = 1000 + channel * 16 + level, set = profile.Level[channel];
		bool lit = level <= set && level > 0, hot = Hot == id, mute = level == 0;
		float pop = Touched == id ? Motion.Pop( Clock - TouchedAt, 0.35f ) : 1f;
		return
			<button class="st-pip" style={{ TranslateY = hot ? -4f : 0f, Scale = pop }} onMouseEnter={() => { Hot = id; Keyed = false; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				{mute && <div class={set == 0 ? "st-mute st-mute-on" : "st-mute"}><div class="st-mute-bar" /></div>}
				{!mute && <div class="st-floor" style={{ BackgroundColor = lit ? Hue( channel ) : Ui.Hex( "#2b2452" ), Height = 22f + 3.6f * level }} />}
			</button>;
	}

	Element Belt( int channel )
	{
		var profile = Scene.First<Profile>();
		float come = (Clock - TabAt - 0.04f - channel * 0.05f) / 0.24f;
		return
			<row class="st-row" style={{ TranslateX = Motion.Slide( come, 44f ), Opacity = Motion.Fade( come * 3f ) }}>
				<Mark line={channel} top={46f} />
				<span class={At( channel ) ? "st-name st-gold" : "st-name"}>{Channel[channel]}</span>
				<row class="st-belt">{for ( int level = 0; level <= 10; level++ ) <Pip channel={channel} level={level} />}</row>
				<span class={profile.Level[channel] == 0 ? "st-value st-dim" : "st-value"}>{profile.Level[channel]}</span>
			</row>;
	}

	Element Toggle( int bit )
	{
		var profile = Scene.First<Profile>();
		int id = 3000 + bit;
		bool on = (profile.Switches >> bit & 1) != 0, hot = Hot == id || At( bit + 1 );
		float come = (Clock - TabAt - 0.08f - (bit % 6) * 0.035f) / 0.24f;
		return
			<button class="st-toggle" style={{ TranslateX = Motion.Slide( come, 44f ) + (hot ? 8f : 0f), Opacity = Motion.Fade( come * 3f ) }} onMouseEnter={() => { Hot = id; Heard = 1; Keyed = false; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				<Mark line={bit + 1} top={10f} />
				<div class={on ? "st-lamp st-lamp-on" : "st-lamp"} />
				<span class={hot ? "st-label st-gold" : on ? "st-label" : "st-label st-dim"}>{SyntyEffects.Names[bit]}</span>
			</button>;
	}

	Element Quality( int grade )
	{
		var profile = Scene.First<Profile>();
		int id = 2000 + grade;
		bool on = profile.Quality == grade, hot = Hot == id;
		float come = (Clock - TabAt - grade * 0.05f) / 0.24f;
		return
			<button class="st-grade" style={{ TranslateY = Motion.Slide( come, -26f ) + (hot ? -4f : 0f), Opacity = Motion.Fade( come * 3f ), Scale = Touched == id ? Motion.Squeeze( Clock - TouchedAt ) : 1f }} onMouseEnter={() => { Hot = id; Heard = 1; Keyed = false; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				<img class="st-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 6f, Top = 6f, Width = 300f, Height = 72f, Tint = on ? Ui.Hex( "#e840c2" ) : Ui.Hex( "#0b0a14" ) }} />
				<img class="st-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 300f, Height = 72f, Tint = on ? Ui.Hex( "#ffc208" ) : hot ? Ui.Hex( "#3a3070" ) : Ui.Hex( "#2b2452" ) }} />
				<span class={on ? "st-grade-name st-ink" : "st-grade-name"}>{Grade[grade]}</span>
			</button>;
	}

	Element Chair( int k )
	{
		var profile = Scene.First<Profile>();
		int id = 4000 + k;
		bool taken = k < profile.Seats, hot = Hot == id;
		float come = (Clock - TabAt - 0.05f * k) / 0.24f, pop = Touched == id ? Motion.Pop( Clock - TouchedAt, 0.3f ) : 1f;
		return
			<button class="st-chair" style={{ TranslateY = Motion.Slide( come, 40f ) + (hot ? -6f : 0f), Opacity = Motion.Fade( come * 3f ), Scale = pop }} onMouseEnter={() => { Hot = id; Heard = 1; Keyed = false; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				{k == 0 && <img class="st-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -20f, Top = -22f, Width = 148f, Height = 148f, Tint = Ui.Hex( "#e840c2" ) }} />}
				<img class="st-img" src={Kit} uv={UiKit.At( UiKit.Rim0 + k % 4 )} style={{ Left = 6f, Top = 6f, Width = 108f, Height = 108f, Tint = Ui.Hex( "#0b0a14" ) }} />
				<img class="st-img" src={Kit} uv={UiKit.At( UiKit.Rim0 + k % 4 )} style={{ Left = 0f, Top = 0f, Width = 108f, Height = 108f, Tint = taken ? Ui.Hex( "#fff4dc" ) : Ui.Hex( "#6f6a8c" ) }} />
				<img class="st-img" src={Kit} uv={UiKit.At( UiKit.Mark0 + k % 4 )} style={{ Left = 0f, Top = 0f, Width = 108f, Height = 108f, Tint = taken ? Seat( k ) : Ui.Hex( "#2b2452" ) }} />
			</button>;
	}

	Element TabButton( int k, float left )
	{
		int id = 100 + k;
		bool on = Tab == k, hot = Hot == id;
		return
			<button class="st-tab" style={{ Left = left + 44f + k * 262f, TranslateY = on ? 0f : hot ? -4f : 4f }} onMouseEnter={() => { Hot = id; Heard = 1; Keyed = false; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				<img class="st-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 250f, Height = 64f, Tint = on ? Ui.Hex( "#ffc208" ) : hot ? Ui.Hex( "#3a3070" ) : Ui.Hex( "#2b2452" ) }} />
				<span class={on ? "st-tab-text st-ink" : "st-tab-text"}>{TabName[k]}</span>
			</button>;
	}

	Element Sheet()
	{
		float left = (Wide - PanelWide) * 0.5f, come = (Clock - OpenAt) / 0.22f;
		return
			<div class="st-root" style={{ Opacity = Motion.Fade( come * 2f ), TranslateY = Motion.Slide( come, 40f ) }}>
				<div class="st-panel st-panel-shadow" style={{ Left = left + 12f, Top = PanelTop + 12f, Width = PanelWide, Height = PanelTall }} />
				<div class="st-panel" style={{ Left = left, Top = PanelTop, Width = PanelWide, Height = PanelTall }} />
				<img class="st-img" src={Kit} uv={UiKit.At( UiKit.Arrow )} style={{ Left = left + 4f, Top = 62f, Width = 64f, Height = 64f, Tint = Ui.Hex( "#e840c2" ) }} />
				<span class="st-title" style={{ Left = left + 84f }}>SETTINGS</span>
				{for ( int k = 0; k < Tabs; k++ ) <TabButton k={k} left={left} />}
				{Tab == Noise && <div class="st-body" style={{ Left = left + 110f }}>{for ( int c = 0; c < Profile.Levels; c++ ) <Belt channel={c} />}</div>}
				{Tab == Picture &&
					<div class="st-body" style={{ Left = left + 110f }}>
						<row class="st-grades"><Mark line={0} top={26f} />{for ( int g = 0; g < 3; g++ ) <Quality grade={g} />}</row>
						<row class="st-columns">
							<div class="st-list">{for ( int k = 0; k < 6; k++ ) <Toggle bit={k} />}</div>
							<div class="st-list">{for ( int k = 6; k < Profile.Switched; k++ ) <Toggle bit={k} />}</div>
						</row>
					</div>}
				{Tab == Seating && <row class="st-body st-chairs" style={{ Left = left + 110f }}>{for ( int k = 0; k < Party.Max; k++ ) <Chair k={k} />}</row>}
			</div>;
	}

	Element Root() => <div class="st-hud"><Sheet /></div>;

	void Touch( int id ) { Touched = id; TouchedAt = Clock; }

	void Turn( int by )
	{
		var profile = Scene.First<Profile>();
		if ( Line < 0 ) { Want = 100 + (Tab + Tabs + by) % Tabs; return; }
		if ( Tab == Noise ) Want = 1000 + Line * 16 + clamp( profile.Level[Line] + by, 0, 10 );
		else if ( Tab == Seating ) Want = 4000 + clamp( profile.Seats + by, 2, Party.Max ) - 1;
		else if ( Line == 0 ) Want = 2000 + clamp( profile.Quality + by, 0, 2 );
		else Want = 3000 + Line - 1;
	}

	protected override void OnUpdate()
	{
		var menu = Scene.First<Menu>();
		var profile = Scene.First<Profile>();
		if ( !menu.IsValid() || !profile.IsValid() || !profile.Started ) return;
		if ( !Started ) { Started = true; Tab = clamp( TestTab, 0, Tabs - 1 ); TouchedAt = -10f; Line = -1; }
		bool shown = menu.Up && menu.Page == Menu.Settings;
		Clock = menu.Clock; Wide = menu.Wide;
		if ( shown != Shown ) { Shown = shown; OpenAt = menu.Swift ? Clock - 5f : Clock; TabAt = OpenAt; Hot = 0; Line = -1; Keyed = false; }
		if ( !shown ) { Want = 0; return; }
		if ( sgKeyPressed( 40 ) > 0.5f || sgKeyPressed( 83 ) > 0.5f ) { Line = Keyed || Line >= 0 ? min( Line + 1, Lines[Tab] - 1 ) : 0; Keyed = true; Hot = 0; }
		if ( sgKeyPressed( 38 ) > 0.5f || sgKeyPressed( 87 ) > 0.5f ) { Line = max( Line - 1, -1 ); Keyed = true; Hot = 0; }
		if ( sgKeyPressed( 39 ) > 0.5f || sgKeyPressed( 68 ) > 0.5f ) Turn( 1 );
		if ( sgKeyPressed( 37 ) > 0.5f || sgKeyPressed( 65 ) > 0.5f ) Turn( -1 );
		if ( (sgKeyPressed( 13 ) > 0.5f || sgKeyPressed( 32 ) > 0.5f) && Keyed && Tab == Picture && Line > 0 ) Want = 3000 + Line - 1;
		bool keyed = Keyed && Hot == 0;
		if ( Want >= 100 && Want < 100 + Tabs )
		{
			if ( Tab != Want - 100 ) { Tab = Want - 100; TabAt = keyed ? Clock - 5f : Clock; Line = -1; Sfx.Flat( Sounds.UiClick, 0.6f, 1f + 0.06f * Tab ); }
		}
		else if ( Want >= 1000 && Want < 2000 )
		{
			int channel = (Want - 1000) / 16, level = (Want - 1000) % 16;
			profile.SetLevel( channel, level );
			if ( !keyed ) Touch( Want );
			float sent = 0.7f * (channel == Profile.Master ? level * profile.Level[Profile.Effects] : profile.Level[Profile.Master] * level) / 64f;
			Sound.Play2D( Sounds.ScoreBlip, sent, 0.8f + 0.04f * level, 0 ); Vol.Tell( Sounds.ScoreBlip, sent, 0 );
		}
		else if ( Want >= 2000 && Want < 2003 )
		{
			if ( profile.Quality != Want - 2000 ) { profile.SetQuality( Want - 2000 ); if ( !keyed ) Touch( Want ); Sfx.Flat( Sounds.UiClick, 0.7f, 0.9f + 0.1f * (Want - 2000) ); }
		}
		else if ( Want >= 3000 && Want < 3000 + Profile.Switched ) { profile.Flip( Want - 3000 ); Sfx.Flat( Sounds.UiClick, 0.6f, (profile.Switches >> (Want - 3000) & 1) != 0 ? 1.1f : 0.9f ); }
		else if ( Want >= 4000 && Want < 4000 + Party.Max )
		{
			int seats = max( Want - 4000 + 1, 2 );
			if ( seats != profile.Seats ) { profile.SetSeats( seats ); if ( !keyed ) Touch( 4000 + seats - 1 ); Sfx.Flat( Sounds.UiClick, 0.6f, 0.8f + 0.05f * seats ); }
		}
		Want = 0;
		if ( Heard != 0 ) { Heard = 0; Sfx.Flat( Sounds.UiHover, 0.25f, 1.05f ); }
		Ui.Begin();
		Ui.BeginModal();
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
