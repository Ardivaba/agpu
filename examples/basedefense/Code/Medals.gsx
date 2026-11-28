using static Sandbox.Gpu.Glsl;

/// <summary>
/// The medals, a page of the menu: all twenty-four on one board, the pinned ones in gold, the rest as blanks that say
/// what they want when pointed at. It also slides a plate in from the side whenever one is pinned, wherever the player is.
/// </summary>
[Title( "Medals" ), Category( "Base Defense" ), Icon( "military_tech" ), Order( 63 )]
public sealed class Medals : GpuComponent
{
	const int Across = 8;
	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";
	[Local] public int Hot;
	[Local] public int Heard;
	[Local] public float Clock;
	[Local] public float Wide;
	[Local] public float OpenAt;
	[Local] public bool Shown;
	[Local] public int Told;
	[Local] public int Seen;
	[Local] public float ToldAt;

	Element Pin( int k, float left )
	{
		var profile = Scene.First<Profile>();
		bool has = profile.Has( k ), hot = Hot == k + 1, fresh = profile.Fresh == k + 1 && Told != profile.Fresh;
		float come = (Clock - OpenAt - 0.12f - (k % Across) * 0.035f - (k / Across) * 0.08f) / 0.28f;
		float size = Motion.Back( come ) * (hot ? 1.08f : 1f) * (has ? 1f + 0.04f * sin( Clock * 2.2f + k ) * (fresh ? 3f : 0f) : 1f);
		return
			<button class="md-pin" style={{ Left = left + 62f + (k % Across) * 176f, Top = 316f + (k / Across) * 182f, Opacity = clamp( come * 3f, 0f, 1f ) }} onMouseEnter={() => { Hot = k + 1; Heard = 1; }} onMouseLeave={() => { if ( Hot == k + 1 ) Hot = 0; }}>
				{has && <img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Slashes )} style={{ Left = 34f, Top = 92f, Width = 96f, Height = 52f, Tint = Ui.Hex( "#d5402b" ), Scale = size }} />}
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Node )} style={{ Left = 22f, Top = 0f, Width = 120f, Height = 120f, Tint = has ? Ui.Hex( "#f6c12c" ) : Ui.Hex( "#c9bd9c" ), Scale = size }} />
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Frame )} style={{ Left = 22f, Top = 0f, Width = 120f, Height = 120f, Tint = Ui.Hex( "#d5402b" ), Opacity = hot ? 1f : 0f, Scale = size }} />
				<img class="md-icon" src={Kit} uv={HudKit.At( has ? Medal.Icon[k] : HudKit.Lock )} style={{ Left = 54f, Top = 32f, Width = 56f, Height = 56f, Tint = has ? Ui.Hex( "#14233a" ) : Ui.Hex( "#a39878" ), Scale = size }} />
				{!has && Medal.Counts[k] >= 0 && <div class="md-way"><div class="md-way-fill" style={{ Width = 76f * clamp( profile.Done[Medal.Counts[k]] / Medal.Goal[k], 0f, 1f ) }} /></div>}
				<div class="md-label"><span class={has ? "md-name" : "md-name md-blank"}>{Medal.Name[k]}</span></div>
			</button>;
	}

	Element Board()
	{
		var profile = Scene.First<Profile>();
		float wide = 1500f, tall = 800f, left = (Wide - wide) * 0.5f, come = clamp( (Clock - OpenAt) / 0.22f, 0f, 1f ), slid = 1f - (1f - come) * (1f - come);
		int worn = profile.Worn(), told = Hot > 0 ? Hot - 1 : -1;
		float fill = clamp( (Clock - OpenAt - 0.3f) / 0.7f, 0f, 1f );
		return
			<div class="md-root" style={{ Opacity = come, TranslateY = 40f * (1f - slid) }}>
				<div class="pk-wrap" style={{ Left = left, Top = 150f, Width = wide, Height = tall }}>
					{for ( int k = 0; k < 9; k++ ) <img class="pk-img" src={Print} uv={PrintKit.Nine( k % 3, k / 3 )} style={{ Left = k % 3 == 0 ? 0f : k % 3 == 1 ? 32f : wide - 32f, Top = k / 3 == 0 ? 0f : k / 3 == 1 ? 32f : tall - 32f, Width = k % 3 == 1 ? wide - 64f : 32f, Height = k / 3 == 1 ? tall - 64f : 32f, Tint = Ui.Hex( "#f4e7c6" ) }} />}
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Corner )} style={{ Left = wide - 425f, Top = tall - 425f, Width = 420f, Height = 420f, Tint = Ui.Hex( "#14233a" ), Opacity = 0.12f }} />
				</div>
				<span class="st-title" style={{ Left = left + 60f }}>MEDALS</span>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Slashes )} style={{ Left = left + 270f, Top = 62f, Width = 120f, Height = 64f, Tint = Ui.Hex( "#d5402b" ) }} />
				<span class="st-motto" style={{ Left = left + 410f }}>FOR SERVICE ABOVE AND BEYOND A SENSIBLE PERSON'S</span>
				<row class="md-count" style={{ Left = left + 62f }}>
					<span class="md-worn" style={{ Scale = Motion.Pop( Clock - OpenAt - 0.3f, 0.3f ) }}>{worn}</span>
					<span class="md-of">OF {Medal.Count} PINNED</span>
					<div class="md-bar"><div class="md-fill" style={{ Width = 900f * fill * worn / Medal.Count }} /></div>
				</row>
				{for ( int k = 0; k < Medal.Count; k++ ) <Pin k={k} left={left} />}
				<row class="md-told" style={{ Left = left + 62f }}>
					{told >= 0 && <img src={Kit} uv={HudKit.At( profile.Has( told ) ? HudKit.Star : HudKit.Lock )} style={{ Width = 34f, Height = 34f, Tint = profile.Has( told ) ? Ui.Hex( "#d5402b" ) : Ui.Hex( "#4a5a70" ) }} />}
					{told >= 0 && <span class="md-told-name">{Medal.Name[told]}</span>}
					{told >= 0 && <span class="md-told-how">{Medal.How[told]}</span>}
					{told >= 0 && !profile.Has( told ) && Medal.Counts[told] >= 0 && <span class="md-told-far">{MathF.Floor( min( profile.Done[Medal.Counts[told]], Medal.Goal[told] ) )} / {Medal.Goal[told]:F0}</span>}
					{told < 0 && worn == 0 && <span class="md-told-how">A CLEAN CHEST. GO AND GET SHOT AT.</span>}
					{told < 0 && worn > 0 && worn < Medal.Count && <span class="md-told-how">{Medal.Count - worn} BLANKS LEFT. THEY WON'T PIN THEMSELVES.</span>}
					{told < 0 && worn == Medal.Count && <span class="md-told-how">ALL OF THEM. THERE IS NO ROOM LEFT ON THE JACKET.</span>}
				</row>
			</div>;
	}

	Element Toast()
	{
		var profile = Scene.First<Profile>();
		int k = profile.Fresh - 1;
		float t = Clock - ToldAt, slide = Motion.Back( t / 0.35f ) * (1f - clamp( (t - 4.4f) / 0.4f, 0f, 1f ));
		return
			<div class="md-toast" style={{ Left = Wide - 470f * slide, Top = 196f }}>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 440f * PrintKit.PlateWide, Height = 104f * PrintKit.PlateTall, Tint = Ui.Hex( "#f6c12c" ) }} />
				<img src={Kit} uv={HudKit.At( Medal.Icon[k] )} style={{ Width = 56f, Height = 56f, Tint = Ui.Hex( "#14233a" ), Scale = Motion.Pop( t - 0.3f, 0.6f ) }} />
				<div class="md-toast-words">
					<span class="md-toast-top">MEDAL PINNED</span>
					<span class="md-toast-name">{Medal.Name[k]}</span>
				</div>
			</div>;
	}

	Element Root( bool board, bool toast ) => <div class="gh-hud">{board && <Board />}{toast && <Toast />}</div>;

	protected override void OnUpdate()
	{
		var menu = Scene.First<Menu>();
		var profile = Scene.First<Profile>();
		if ( !menu.IsValid() || !profile.IsValid() || !profile.Started ) return;
		bool shown = menu.Up && menu.Page == Menu.Medals;
		Clock = menu.Clock; Wide = menu.Wide;
		if ( shown != Shown ) { Shown = shown; OpenAt = menu.Swift ? Clock - 5f : Clock; Hot = 0; }
		if ( shown ) Seen = profile.Fresh;
		if ( profile.Fresh != Told && !menu.Up ) { Told = profile.Fresh; ToldAt = Clock; }
		bool toast = Told > 0 && Told == profile.Fresh && Clock - ToldAt < 4.8f && !menu.Up;
		if ( !shown && !toast ) return;
		if ( Heard != 0 ) { Heard = 0; Sfx.Flat( BaseSounds.Hover, 0.25f, profile.Has( max( Hot - 1, 0 ) ) ? 1.2f : 0.9f ); }
		Ui.Begin();
		if ( shown ) Ui.BeginModal();
		if ( Gsx.Begin() ) Gsx.Mount( Root( shown, toast ) );
		Ui.End();
	}
}
