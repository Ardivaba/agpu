using static Sandbox.Gpu.Glsl;

/// <summary>
/// The settings, a page of the menu: how loud each part of the night is (a belt of ten rounds each), what the picture
/// draws, how the game behaves, and the keys. Profile keeps what is chosen here.
/// </summary>
[Title( "Settings" ), Category( "Base Defense" ), Icon( "tune" ), Order( 63 )]
public sealed class Settings : GpuComponent
{
	const int Noise = 0, Picture = 1, Play = 2, Keys = 3, Tabs = 4, KeyRows = 18;
	static readonly string[] TabName = { "SOUND", "PICTURE", "PLAY", "KEYS" };
	static readonly string[] Channel = { "THE WHOLE RACKET", "MUSIC", "GUNS AND BLASTS", "FOREST AND FIRE", "THE DEAD" };
	static readonly string[] ChannelSub = { "EVERYTHING AT ONCE", "THE BAND PLAYS ON", "YOURS, MOSTLY", "CRICKETS, WIND, THE CAMPFIRE", "GROANS, SCREECHES, FOOTSTEPS" };
	static readonly string[] Grade = { "LOW", "MEDIUM", "HIGH" };
	static readonly string[] GradeSub = { "POTATO RATIONS", "STANDARD ISSUE", "OFFICER'S MESS" };
	static readonly string[] Switch = { "LAMP SHADOWS", "LIGHT SHAFTS", "CONTACT SHADOWS", "BLOOD", "TRACERS AND BLASTS", "DAMAGE NUMBERS", "UI MOTION", "CARD FLOURISHES", "SCREEN SHAKE", "SUPPLY FLARES" };
	static readonly string[] SwitchSub = { "EVERY LAMP CASTS ONE", "BEAMS THROUGH THE SMOKE", "DARK WHERE THINGS MEET", "IT STAYS WHERE IT LANDS", "SEE EVERY ROUND FLY", "WHAT EACH HIT DID", "THINGS THAT SLIDE AND BOUNCE", "THE DEAL, WITH A FLOURISH", "THE GUN KICKS THE CAMERA", "RED LIGHT ON EVERY DROP" };
	static readonly int[] PictureBits = { Profile.LampShadows, Profile.Shafts, Profile.Contact, Profile.Gore, Profile.Tracers, Profile.Flares };
	static readonly int[] PlayBits = { Profile.Numbers, Profile.Moving, Profile.Flourish, Profile.Shaking };
	static readonly string[] KeyCap = { "MOUSE", "W A S D", "WHEEL", "B", "F", "T", "O", "Q", "ESC", "E", "1 2 3 H", "G", "Y", "X", "4 - 9", "R", "1 - 0", "F1" };
	static readonly string[] KeyDoes = { "AIM AND FIRE THE GUN", "MOVE THE CAMERA", "ZOOM", "BUILD OR DEFEND", "START THE WAVE", "RESEARCH", "PRESTIGE", "SWITCH GUN", "PAUSE", "ADD A STOREY", "FIT OUT A SCAFFOLD", "MOUNT THE GUN HERE", "BUILD A SENTRY", "REMOVE", "RECRUIT", "PROMOTE", "ORDERS, WHEN DEFENDING", "EFFECTS PANEL" };

	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";
	[Property] public int TestTab { get; set; }
	[Local] public bool Started;
	[Local] public int Tab;
	[Local] public float TabAt;
	[Local] public int Hot;
	[Local] public int Want;
	[Local] public int Heard;
	[Local] public int Sure;
	[Local] public float SureAt;
	[Local] public float Clock;
	[Local] public float Wide;
	[Local] public float OpenAt;
	[Local] public bool Shown;
	[Local] public int Touched;
	[Local] public float TouchedAt;

	Element Pip( int channel, int level )
	{
		var profile = Scene.First<Profile>();
		int id = 1000 + channel * 16 + level, set = profile.Level[channel];
		bool lit = level <= set && level > 0, hot = Hot == id, mute = level == 0;
		float pop = Touched == channel + 1 && level == set ? Motion.Pop( Clock - TouchedAt, 0.5f ) : 1f;
		return
			<button class={mute ? "st-mute" : "st-pip"} style={{ TranslateY = hot ? -4f : 0f, Scale = pop }} onMouseEnter={() => { Hot = id; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				{mute && <div class={set == 0 ? "st-mute-box st-mute-on" : "st-mute-box"}><div class="st-mute-bar" /></div>}
				{!mute && <div class={lit ? (level > 8 ? "st-round st-round-hot" : "st-round st-round-on") : "st-round"}><div class={lit ? "st-tip st-tip-on" : "st-tip"} /></div>}
			</button>;
	}

	Element Belt( int channel )
	{
		var profile = Scene.First<Profile>();
		float come = (Clock - TabAt - 0.04f - channel * 0.05f) / 0.26f;
		return
			<row class="st-row" style={{ TranslateX = 40f * (1f - Motion.Back( come )), Opacity = clamp( come * 3f, 0f, 1f ) }}>
				<div class="st-label">
					<span class="st-name">{Channel[channel]}</span>
					<span class="st-sub">{ChannelSub[channel]}</span>
				</div>
				<row class="st-belt">{for ( int level = 0; level <= 10; level++ ) <Pip channel={channel} level={level} />}</row>
				<span class={profile.Level[channel] == 0 ? "st-value st-off" : "st-value"}>{profile.Level[channel]}</span>
			</row>;
	}

	Element Toggle( int bit, int place )
	{
		var profile = Scene.First<Profile>();
		int id = 3000 + bit;
		bool on = (profile.Switches >> bit & 1) != 0, hot = Hot == id;
		float come = (Clock - TabAt - 0.1f - place * 0.04f) / 0.26f;
		return
			<button class="st-toggle" style={{ TranslateX = 40f * (1f - Motion.Back( come )) + (hot ? 8f : 0f), Opacity = clamp( come * 3f, 0f, 1f ) }} onMouseEnter={() => { Hot = id; Heard = 1; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				<div class={on ? "fx-box fx-box-on" : "fx-box"}><div class={on ? "fx-tick" : "fx-tick fx-tick-off"} /></div>
				<span class={hot ? "st-name st-red" : on ? "st-name" : "st-name st-dim"}>{Switch[bit]}</span>
				<span class="st-sub">{SwitchSub[bit]}</span>
			</button>;
	}

	Element Quality( int grade )
	{
		var profile = Scene.First<Profile>();
		int id = 2000 + grade;
		bool on = profile.Quality == grade, hot = Hot == id;
		float come = (Clock - TabAt - grade * 0.06f) / 0.26f;
		return
			<button class="st-grade" style={{ TranslateY = 26f * (1f - Motion.Back( come )) + (hot ? -5f : 0f), Opacity = clamp( come * 3f, 0f, 1f ) }} onMouseEnter={() => { Hot = id; Heard = 1; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = 0f, Top = 0f, Width = 320f * PrintKit.ButtonWide, Height = 96f * PrintKit.ButtonTall, Tint = on ? Ui.Hex( "#d5402b" ) : hot ? Ui.Hex( "#2c5f8a" ) : Ui.Hex( "#14233a" ) }} />
				<span class="st-grade-name">{Grade[grade]}</span>
				<span class={on ? "st-grade-sub st-cream" : "st-grade-sub"}>{GradeSub[grade]}</span>
			</button>;
	}

	Element KeyLine( int k )
	{
		float come = (Clock - TabAt - 0.02f * k) / 0.22f;
		return
			<row class="st-key" style={{ Opacity = clamp( come * 3f, 0f, 1f ), TranslateX = 20f * (1f - clamp( come, 0f, 1f )) }}>
				<div class="st-cap"><span class="st-cap-text">{KeyCap[k]}</span></div>
				<span class="st-name">{KeyDoes[k]}</span>
			</row>;
	}

	Element TabButton( int k, float left )
	{
		int id = 100 + k;
		bool on = Tab == k, hot = Hot == id;
		return
			<button class="st-tab" style={{ Left = left + 60f + k * 232f, TranslateY = on ? 0f : hot ? -4f : 4f }} onMouseEnter={() => { Hot = id; Heard = 1; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = 0f, Top = 0f, Width = 220f * PrintKit.ButtonWide, Height = 58f * PrintKit.ButtonTall, Tint = on ? Ui.Hex( "#f6c12c" ) : hot ? Ui.Hex( "#2c5f8a" ) : Ui.Hex( "#14233a" ) }} />
				<span class={on ? "st-tab-text st-navy" : "st-tab-text"}>{TabName[k]}</span>
			</button>;
	}

	Element Sheet()
	{
		float wide = 1240f, tall = 800f, left = (Wide - wide) * 0.5f, come = clamp( (Clock - OpenAt) / 0.22f, 0f, 1f ), slid = 1f - (1f - come) * (1f - come);
		bool burn = Hot == 4000;
		return
			<div class="st-root" style={{ Opacity = come, TranslateY = 40f * (1f - slid) }}>
				<div class="pk-wrap" style={{ Left = left, Top = 150f, Width = wide, Height = tall }}>
					{for ( int k = 0; k < 9; k++ ) <img class="pk-img" src={Print} uv={PrintKit.Nine( k % 3, k / 3 )} style={{ Left = k % 3 == 0 ? 0f : k % 3 == 1 ? 32f : wide - 32f, Top = k / 3 == 0 ? 0f : k / 3 == 1 ? 32f : tall - 32f, Width = k % 3 == 1 ? wide - 64f : 32f, Height = k / 3 == 1 ? tall - 64f : 32f, Tint = Ui.Hex( "#f4e7c6" ) }} />}
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Corner )} style={{ Left = wide - 425f, Top = tall - 425f, Width = 420f, Height = 420f, Tint = Ui.Hex( "#14233a" ), Opacity = 0.14f }} />
				</div>
				<span class="st-title" style={{ Left = left + 60f }}>SETTINGS</span>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Slashes )} style={{ Left = left + 330f, Top = 62f, Width = 120f, Height = 64f, Tint = Ui.Hex( "#d5402b" ) }} />
				<span class="st-motto" style={{ Left = left + 470f }}>SOUND, PICTURE AND NERVES</span>
				{for ( int k = 0; k < Tabs; k++ ) <TabButton k={k} left={left} />}
				{Tab == Noise && <div class="st-body" style={{ Left = left + 70f }}>{for ( int c = 0; c < Profile.Levels; c++ ) <Belt channel={c} />}</div>}
				{Tab == Picture &&
					<div class="st-body" style={{ Left = left + 70f }}>
						<row class="st-grades">{for ( int g = 0; g < 3; g++ ) <Quality grade={g} />}</row>
						<div class="st-list">{for ( int k = 0; k < 6; k++ ) <Toggle bit={PictureBits[k]} place={k} />}</div>
					</div>}
				{Tab == Play &&
					<div class="st-body" style={{ Left = left + 70f }}>
						<div class="st-list">{for ( int k = 0; k < 4; k++ ) <Toggle bit={PlayBits[k]} place={k} />}</div>
						<button class="st-burn" style={{ TranslateX = burn ? 8f : 0f }} onMouseEnter={() => { Hot = 4000; Heard = 1; }} onMouseLeave={() => { if ( Hot == 4000 ) Hot = 0; }} onClick={() => { Want = 4000; }}>
							<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = 0f, Top = 0f, Width = 460f * PrintKit.ButtonWide, Height = 78f * PrintKit.ButtonTall, Tint = Sure != 0 ? Ui.Hex( "#e8553c" ) : burn ? Ui.Hex( "#8f2a1c" ) : Ui.Hex( "#3a2630" ) }} />
							<img src={Kit} uv={HudKit.At( HudKit.Fire )} style={{ Width = 36f, Height = 36f, Tint = Ui.Hex( "#f4e7c6" ) }} />
							{Sure == 0 && <span class="st-burn-text">BURN THE RECORDS</span>}
							{Sure != 0 && <span class="st-burn-text">SURE? AGAIN TO BURN</span>}
						</button>
						<span class="st-sub st-burn-sub">MEDALS, THE LEDGER AND YOUR PRESTIGE, ALL OF IT. SETTINGS STAY.</span>
					</div>}
				{Tab == Keys &&
					<div class="st-body st-keys" style={{ Left = left + 70f }}>{for ( int k = 0; k < KeyRows; k++ ) <KeyLine k={k} />}</div>}
			</div>;
	}

	Element Root() => <div class="gh-hud"><Sheet /></div>;

	protected override void OnUpdate()
	{
		var menu = Scene.First<Menu>();
		var profile = Scene.First<Profile>();
		var game = Scene.First<Game>();
		if ( !menu.IsValid() || !profile.IsValid() || !profile.Started ) return;
		if ( !Started ) { Started = true; Tab = TestTab; TouchedAt = -10f; }
		bool shown = menu.Up && menu.Page == Menu.Settings;
		Clock = menu.Clock; Wide = menu.Wide;
		if ( shown != Shown ) { Shown = shown; OpenAt = menu.Swift ? Clock - 5f : Clock; TabAt = OpenAt; Hot = 0; Sure = 0; }
		if ( !shown ) { Want = 0; return; }
		if ( sgKeyPressed( 39 ) > 0.5f || sgKeyPressed( 68 ) > 0.5f ) Want = 100 + (Tab + 1) % Tabs;
		if ( sgKeyPressed( 37 ) > 0.5f || sgKeyPressed( 65 ) > 0.5f ) Want = 100 + (Tab + Tabs - 1) % Tabs;
		if ( Sure != 0 && Clock - SureAt > 3f ) Sure = 0;
		if ( Want >= 100 && Want < 100 + Tabs ) { if ( Tab != Want - 100 ) { Tab = Want - 100; TabAt = Clock; Sfx.Flat( BaseSounds.Click, 0.6f, 1f + 0.06f * Tab ); } }
		else if ( Want >= 1000 && Want < 2000 )
		{
			int channel = (Want - 1000) / 16, level = (Want - 1000) % 16;
			profile.SetLevel( channel, level ); Touched = channel + 1; TouchedAt = Clock;
			Sound.Play2D( channel == Profile.Voices ? BaseSounds.WalkerGroan : channel == Profile.Music ? BaseSounds.Shine : channel == Profile.Ambience ? BaseSounds.Hover : BaseSounds.Shot, 0.7f * (channel == Profile.Master ? level * profile.Level[Profile.Effects] : profile.Level[Profile.Master] * level) / 64f, 0.8f + 0.04f * level, 0 );
		}
		else if ( Want >= 2000 && Want < 2003 ) { profile.SetQuality( Want - 2000 ); Sfx.Flat( BaseSounds.Stamp, 0.7f, 0.9f + 0.1f * (Want - 2000) ); }
		else if ( Want >= 3000 && Want < 3000 + Profile.Switched ) { profile.Flip( Want - 3000 ); Sfx.Flat( BaseSounds.Click, 0.6f, (profile.Switches >> (Want - 3000) & 1) != 0 ? 0.9f : 1.1f ); }
		else if ( Want == 4000 )
		{
			if ( Sure == 0 ) { Sure = 1; SureAt = Clock; Sfx.Flat( BaseSounds.Deny, 0.6f, 1.1f ); }
			else { Sure = 0; profile.Forget(); if ( game.IsValid() ) game.Forget(); Sfx.Flat( BaseSounds.StructureBreak, 0.8f, 0.8f ); Sfx.Flat( BaseSounds.Stamp, 0.9f, 0.7f ); }
		}
		Want = 0;
		if ( Heard != 0 ) { Heard = 0; Sfx.Flat( BaseSounds.Hover, 0.25f, 1.05f ); }
		Ui.Begin();
		Ui.BeginModal();
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
