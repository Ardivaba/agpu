using static Sandbox.Gpu.Glsl;

/// <summary>
/// The switch of every visual effect, and the quick panel that flips them (F1). The settings show the same switches;
/// Profile keeps them, so a flip here goes through it when it is there.
/// </summary>
[Title( "Synty effects" ), Category( "Synty" ), Icon( "tune" ), Order( 60 )]
public sealed class SyntyEffects : GpuComponent
{
	public const int Count = 11;
	public static readonly string[] Names = { "LAMPS", "LAMP SHADOWS", "LIGHT SHAFTS", "CONTACT SHADOWS", "CHARACTERS", "WATER", "ICE", "PARTICLES", "PARTY LIGHTS", "CAMERA SHAKE", "UI MOTION" };
	public const int Half = (Party.Street + 2) / 2;
	public static readonly string[] Storeys = { "ROOF", "FREEZER", "POOL", "OFFICE", "LIGHTS OUT", "ARCADE", "WAR ROOM", "SKYLINE", "GRAND PRIX", "THE BEAT", "SKATEPARK", "DIRT TRACK", "LAVA", "DINER", "PITCH", "SEESAW", "TIC TAC TOE", "LIFT", "BELL", "CAROUSEL", "COURT", "EIGHT BALL", "ALLEY", "CONGA", "RO SHAM BO", "STREET" };
	[Local] public bool Open;
	[Local] public bool LampsOff;
	[Local] public bool LampShadowsOff;
	[Local] public bool VolumetricsOff;
	[Local] public bool AmbientOcclusionOff;
	[Local] public bool FiguresOff;
	[Local] public bool WaterOff;
	[Local] public bool IceOff;
	[Local] public bool ParticlesOff;
	[Local] public bool PartyLightsOff;
	[Local] public bool ShakeOff;
	[Local] public bool UiMotionOff;
	[Local] public float FrameMs;
	[Local] public float Wide;
	[Local] public int Hot;
	[Local] public int Want;
	[Local] public float Clock;
	[Local] public float OpenAt;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;
	[Glsl( "float(sg_ui[SG_UI_FRAME])" )] static float Frame() => 0f;

	public int Switches() => (LampsOff ? 0 : 1) | (LampShadowsOff ? 0 : 2) | (VolumetricsOff ? 0 : 4) | (AmbientOcclusionOff ? 0 : 8) | (FiguresOff ? 0 : 16) | (WaterOff ? 0 : 32) | (IceOff ? 0 : 64)
		| (ParticlesOff ? 0 : 128) | (PartyLightsOff ? 0 : 256) | (ShakeOff ? 0 : 512) | (UiMotionOff ? 0 : 1024);

	[Message] public void Apply( int switches )
	{
		LampsOff = (switches & 1) == 0; LampShadowsOff = (switches & 2) == 0; VolumetricsOff = (switches & 4) == 0; AmbientOcclusionOff = (switches & 8) == 0;
		FiguresOff = (switches & 16) == 0; WaterOff = (switches & 32) == 0; IceOff = (switches & 64) == 0; ParticlesOff = (switches & 128) == 0;
		PartyLightsOff = (switches & 256) == 0; ShakeOff = (switches & 512) == 0; UiMotionOff = (switches & 1024) == 0;
	}

	Element Row( int k )
	{
		bool on = (Switches() >> k & 1) != 0, hot = Hot == k + 1;
		float come = (Clock - OpenAt - 0.03f * k) / 0.18f;
		return
			<button class="fx-row" style={{ Opacity = Motion.Fade( come * 2f ), TranslateX = Motion.Slide( come, 24f ) + (hot ? 6f : 0f) }} onMouseEnter={() => { Hot = k + 1; }} onMouseLeave={() => { if ( Hot == k + 1 ) Hot = 0; }} onClick={() => { Want = k + 1; }}>
				<div class={on ? "fx-lamp fx-lamp-on" : "fx-lamp"} />
				<span class={hot ? "fx-name fx-hot" : on ? "fx-name" : "fx-name fx-dim"}>{Names[k]}</span>
			</button>;
	}

	Element Storey( int floor )
	{
		var party = Scene.First<Party>();
		bool on = party.IsValid() && party.Floor == floor && party.Phase != Party.Title, hot = Hot == 200 + floor;
		float come = (Clock - OpenAt - 0.03f * (Count + floor)) / 0.18f;
		return
			<button class="fx-row fx-half" style={{ Opacity = Motion.Fade( come * 2f ), TranslateX = Motion.Slide( come, 24f ) + (hot ? 6f : 0f) }} onMouseEnter={() => { Hot = 200 + floor; }} onMouseLeave={() => { if ( Hot == 200 + floor ) Hot = 0; }} onClick={() => { Want = 200 + floor; }}>
				<div class={on ? "fx-lamp fx-lamp-on" : "fx-lamp"} />
				<span class={hot ? "fx-name fx-hot" : on ? "fx-name" : "fx-name fx-dim"}>{Storeys[floor]}</span>
			</button>;
	}

	Element Panel()
	{
		bool close = Hot == 100;
		float come = (Clock - OpenAt) / 0.2f;
		return
			<div class="fx-root" style={{ Left = Wide - 470f, Top = 34f, Opacity = Motion.Fade( come * 2f ), TranslateX = Motion.Slide( come, 60f ) }}>
				<row class="fx-head">
					<span class="fx-title">EFFECTS</span>
					<span class="fx-ms">{FrameMs:F1} MS</span>
				</row>
				<div class="fx-rule" />
				<div class="fx-rows">{for ( int k = 0; k < Count; k++ ) <Row k={k} />}</div>
				<div class="fx-rule" />
				<row class="fx-cols">
					<div class="fx-rows">{for ( int f = 0; f < Half; f++ ) <Storey floor={f} />}</div>
					<div class="fx-rows">{for ( int f = Half; f <= Party.Street; f++ ) <Storey floor={f} />}</div>
				</row>
				<button class={close ? "fx-close fx-close-hot" : "fx-close"} onMouseEnter={() => { Hot = 100; }} onMouseLeave={() => { if ( Hot == 100 ) Hot = 0; }} onClick={() => { Want = 100; }}>
					<div class="fx-key"><span class="fx-key-text">F1</span></div>
					<span class="fx-close-text">CLOSE</span>
				</button>
			</div>;
	}

	Element Root() => <div class="fx-hud"><Panel /></div>;

	protected override void OnUpdate()
	{
		var profile = Scene.First<Profile>();
		var menu = Scene.First<Menu>();
		bool covered = menu.IsValid() && menu.Up;
		FrameMs = mix( FrameMs, Time.Delta * 1000f, 0.08f );
		if ( !covered && (sgKeyPressed( 112 ) > 0.5f || (Open && sgKeyPressed( 27 ) > 0.5f)) ) { Open = !Open; Hot = 0; OpenAt = -10f; Sfx.Flat( Open ? Sounds.UiClick : Sounds.UiBack, 0.5f, 1f ); }
		if ( covered ) Open = false;
		if ( !Open ) { Want = 0; return; }
		if ( Want == 100 ) { Open = false; Sfx.Flat( Sounds.UiBack, 0.5f, 1f ); }
		else if ( Want >= 200 && Want <= 200 + Party.Street )
		{
			var party = Scene.First<Party>();
			if ( party.IsValid() ) { party.Jump( Want - 200 ); Open = false; Sfx.Flat( Sounds.LiftDing, 0.6f, 1f ); }
		}
		else if ( Want > 0 )
		{
			if ( profile.IsValid() ) profile.Flip( Want - 1 ); else Apply( Switches() ^ 1 << (Want - 1) );
			Sfx.Flat( Sounds.UiClick, 0.5f, (Switches() >> (Want - 1) & 1) != 0 ? 0.9f : 1.1f );
		}
		Want = 0;
		if ( !Open ) return;
		Ui.Begin();
		Clock = Frame() / 60f;
		if ( OpenAt < 0f ) OpenAt = Clock;
		var view = View();
		Ui.BeginModal();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
