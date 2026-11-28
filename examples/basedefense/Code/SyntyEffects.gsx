using static Sandbox.Gpu.Glsl;

[Title( "Synty effects" ), Category( "Synty" ), Icon( "tune" ), Order( 60 )]
public sealed class SyntyEffects : GpuComponent
{
	const int Count = 17;
	static readonly string[] Names = { "LAMPS", "LAMP SHADOWS", "VOLUMETRIC LIGHT", "AMBIENT OCCLUSION", "HORDE BODIES", "SQUAD MARKERS", "INCENDIARY GLOW", "SENTRY RANGES",
		"CARD FLOURISHES", "UI MOTION", "DAMAGE NUMBERS AND BARS", "BLASTS AND TRACERS", "BLAST LIGHT", "FIGURES", "BLOOD", "ZOMBIE OUTLINES", "SUPPLY FLARES" };
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";
	[Local] public bool Open;
	[Local] public bool Mine;
	[Local] public bool Began;
	[Local] public bool LampsOff;
	[Local] public bool LampShadowsOff;
	[Local] public bool VolumetricsOff;
	[Local] public bool AmbientOcclusionOff;
	[Local] public bool HordeBodies;
	[Local] public bool SquadMarkersOff;
	[Local] public bool SquadFireOff;
	[Local] public bool SentryRangeOff;
	[Local] public bool CardFlourishOff;
	[Local] public bool UiMotionOff;
	[Local] public bool HitMarksOff;
	[Local] public bool OrdnanceOff;
	[Local] public bool OrdnanceLightOff;
	[Local] public bool FiguresOff;
	[Local] public bool BloodOff;
	[Local] public bool HordeGlowOff;
	[Local] public bool DropFlareOff;
	[Local] public float FrameMs;
	[Local] public float Wide;
	[Local] public int Hot;
	[Local] public int Want;
	[Local] public float OpenAt;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;

	bool On( int k ) => k == 0 ? !LampsOff : k == 1 ? !LampShadowsOff : k == 2 ? !VolumetricsOff : k == 3 ? !AmbientOcclusionOff : k == 4 ? HordeBodies : k == 5 ? !SquadMarkersOff
		: k == 6 ? !SquadFireOff : k == 7 ? !SentryRangeOff : k == 8 ? !CardFlourishOff : k == 9 ? !UiMotionOff : k == 10 ? !HitMarksOff : k == 11 ? !OrdnanceOff : k == 12 ? !OrdnanceLightOff : k == 13 ? !FiguresOff : k == 14 ? !BloodOff : k == 15 ? !HordeGlowOff : !DropFlareOff;

	void Flip( int k )
	{
		if ( k == 0 ) LampsOff = !LampsOff; else if ( k == 1 ) LampShadowsOff = !LampShadowsOff; else if ( k == 2 ) VolumetricsOff = !VolumetricsOff;
		else if ( k == 3 ) AmbientOcclusionOff = !AmbientOcclusionOff; else if ( k == 4 ) HordeBodies = !HordeBodies; else if ( k == 5 ) SquadMarkersOff = !SquadMarkersOff;
		else if ( k == 6 ) SquadFireOff = !SquadFireOff; else if ( k == 7 ) SentryRangeOff = !SentryRangeOff; else if ( k == 8 ) CardFlourishOff = !CardFlourishOff;
		else if ( k == 9 ) UiMotionOff = !UiMotionOff; else if ( k == 10 ) HitMarksOff = !HitMarksOff; else if ( k == 11 ) OrdnanceOff = !OrdnanceOff;
		else if ( k == 12 ) OrdnanceLightOff = !OrdnanceLightOff; else if ( k == 13 ) FiguresOff = !FiguresOff; else if ( k == 14 ) BloodOff = !BloodOff; else if ( k == 15 ) HordeGlowOff = !HordeGlowOff; else DropFlareOff = !DropFlareOff;
	}

	[Message] public void Apply( int switches )
	{
		LampShadowsOff = (switches >> Profile.LampShadows & 1) == 0; VolumetricsOff = (switches >> Profile.Shafts & 1) == 0; AmbientOcclusionOff = (switches >> Profile.Contact & 1) == 0;
		BloodOff = (switches >> Profile.Gore & 1) == 0; OrdnanceOff = (switches >> Profile.Tracers & 1) == 0; HitMarksOff = (switches >> Profile.Numbers & 1) == 0;
		UiMotionOff = (switches >> Profile.Moving & 1) == 0; CardFlourishOff = (switches >> Profile.Flourish & 1) == 0; DropFlareOff = (switches >> Profile.Flares & 1) == 0;
	}

	Element Row( int k )
	{
		bool on = On( k ), hot = Hot == k + 1;
		float come = (Time.Now - OpenAt - 0.04f - k * 0.02f) / 0.2f;
		return
			<button class="fx-row" style={{ TranslateX = 26f * (1f - Motion.Back( come )), Opacity = clamp( come * 3f, 0f, 1f ) }} onMouseEnter={() => { Hot = k + 1; }} onMouseLeave={() => { if ( Hot == k + 1 ) Hot = 0; }} onClick={() => { Want = k + 1; }}>
				<div class={on ? "fx-box fx-box-on" : "fx-box"}><div class={on ? "fx-tick" : "fx-tick fx-tick-off"} /></div>
				<span class={hot ? "fx-name fx-red" : on ? "fx-name" : "fx-name fx-dim"}>{Names[k]}</span>
			</button>;
	}

	Element Panel()
	{
		float wide = 460f, tall = 190f + Count * 42f, left = Wide - wide - 40f, come = clamp( (Time.Now - OpenAt) / 0.18f, 0f, 1f ), slid = 1f - (1f - come) * (1f - come);
		bool close = Hot == 100;
		return
			<div class="fx-root" style={{ Left = left + 60f * (1f - slid), Top = 30f, Width = wide, Height = tall, Opacity = come }}>
				<div class="pk-wrap" style={{ Left = 0f, Top = 0f, Width = wide, Height = tall }}>
					{for ( int k = 0; k < 9; k++ ) <img class="pk-img" src={Print} uv={PrintKit.Nine( k % 3, k / 3 )} style={{ Left = k % 3 == 0 ? 0f : k % 3 == 1 ? 32f : wide - 32f, Top = k / 3 == 0 ? 0f : k / 3 == 1 ? 32f : tall - 32f, Width = k % 3 == 1 ? wide - 64f : 32f, Height = k / 3 == 1 ? tall - 64f : 32f, Tint = Ui.Hex( "#f4e7c6" ) }} />}
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Corner )} style={{ Left = wide - 261f, Top = tall - 261f, Width = 256f, Height = 256f, Tint = Ui.Hex( "#14233a" ), Opacity = 0.3f }} />
				</div>
				<row class="fx-head">
					<span class="fx-title">EFFECTS</span>
					<img class="fx-slashes" src={Print} uv={PrintKit.At( PrintKit.Slashes )} style={{ Width = 84f, Height = 46f, Tint = Ui.Hex( "#d5402b" ) }} />
					<span class="fx-ms">{FrameMs:F1} MS</span>
				</row>
				<div class="fx-rule" />
				<div class="fx-rows">{for ( int k = 0; k < Count; k++ ) <Row k={k} />}</div>
				<button class="fx-close" onMouseEnter={() => { Hot = 100; }} onMouseLeave={() => { if ( Hot == 100 ) Hot = 0; }} onClick={() => { Want = 100; }}>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = 0f, Top = 0f, Width = 200f * PrintKit.ButtonWide, Height = 52f * PrintKit.ButtonTall, Tint = close ? Ui.Hex( "#e8553c" ) : Ui.Hex( "#d5402b" ) }} />
					<span class="fx-close-text">CLOSE</span>
					<div class="fx-key"><span class="fx-key-text">F1</span></div>
				</button>
			</div>;
	}

	Element Root() => <div class="gh-hud"><Panel /></div>;

	protected override void OnUpdate()
	{
		if ( !Began ) { Began = true; SquadMarkersOff = true; HordeGlowOff = true; OpenAt = -10f; }
		var menu = Scene.First<Menu>();
		bool held = menu.IsValid() && menu.Up;
		if ( held ) Mine = false;
		else if ( sgKeyPressed( 112 ) > 0.5f || (Mine && sgKeyPressed( 27 ) > 0.5f) ) { Mine = !Mine; Hot = 0; if ( Mine ) OpenAt = Time.Now; Sfx.Flat( Mine ? BaseSounds.PanelOpen : BaseSounds.PanelClose, 0.6f, 1f ); }
		Open = Mine || held;
		FrameMs = mix( FrameMs, Time.Delta * 1000f, 0.08f );
		if ( !Mine ) return;
		if ( Want == 100 ) { Mine = false; Open = held; Sfx.Flat( BaseSounds.PanelClose, 0.6f, 1f ); }
		else if ( Want > 0 ) { Flip( Want - 1 ); Sfx.Flat( BaseSounds.Click, 0.6f, On( Want - 1 ) ? 1.1f : 0.9f ); }
		Want = 0;
		if ( !Mine ) return;
		Ui.Begin();
		var view = View();
		Ui.BeginModal();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
