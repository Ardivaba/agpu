using static Sandbox.Gpu.Glsl;

/// <summary>
/// The ledger, a page of the menu: everything the player has done, across every run. Three big figures and a column of
/// entries that count up as the page opens, and a closing remark that depends on how it has been going.
/// </summary>
[Title( "Ledger" ), Category( "Base Defense" ), Icon( "receipt_long" ), Order( 63 )]
public sealed class Ledger : GpuComponent
{
	const int Rows = 12;
	static readonly string[] Entry = { "RUNS BEGUN", "BEST NIGHT", "PRESTIGE RANK", "SCRAP BANKED", "ROUNDS FIRED", "ROUNDS A KILL", "SUPPLY DROPS OPENED", "SUPPLY DROPS LOST TO THE DEAD", "BIOMASS HAULED IN", "ORDERS GIVEN", "CARDS TAKEN", "RESEARCH LEVELS" };
	static readonly int[] Glyph = { HudKit.Flag, HudKit.Light, HudKit.Rank, HudKit.Scrap, HudKit.Bullets, HudKit.Target, HudKit.Crate, HudKit.Danger, HudKit.Medic, HudKit.Comms, HudKit.Star, HudKit.Lab };
	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";
	[Local] public float Clock;
	[Local] public float Wide;
	[Local] public float OpenAt;
	[Local] public bool Shown;
	[Local] public int Ticked;

	float Sum( int row )
	{
		var profile = Scene.First<Profile>();
		var game = Scene.First<Game>();
		return row == 0 ? profile.Done[Profile.Runs] : row == 1 ? game.Best : row == 2 ? game.Prestige : row == 3 ? profile.Done[Profile.Scrap] : row == 4 ? profile.Done[Profile.Rounds]
			: row == 5 ? profile.Done[Profile.Rounds] / max( profile.Done[Profile.Kills], 1f ) : row == 6 ? profile.Done[Profile.Drops] : row == 7 ? profile.Done[Profile.LostDrops] : row == 8 ? profile.Done[Profile.Biomass]
			: row == 9 ? profile.Done[Profile.Orders] : row == 10 ? profile.Done[Profile.Cards] : profile.Done[Profile.Research];
	}
	float Rolled( float sum, float after )
	{
		float t = clamp( (Clock - OpenAt - after) / 0.9f, 0f, 1f );
		return floor( sum * (1f - (1f - t) * (1f - t) * (1f - t)) + 0.5f );
	}

	Element Line( int row, float left )
	{
		float come = (Clock - OpenAt - 0.25f - row * 0.05f) / 0.26f, sum = Sum( row );
		return
			<row class="lg-line" style={{ Left = left + 690f, Top = 286f + row * 47f, TranslateX = 50f * (1f - Motion.Back( come )), Opacity = clamp( come * 3f, 0f, 1f ) }}>
				<img src={Kit} uv={HudKit.At( Glyph[row] )} style={{ Width = 28f, Height = 28f, Tint = Ui.Hex( "#14233a" ) }} />
				<span class="lg-entry">{Entry[row]}</span>
				<div class="lg-dots" />
				{row == 1 && <span class="lg-sum">WAVE {Rolled( sum, 0.3f + row * 0.05f ):F0}</span>}
				{row == 5 && <span class="lg-sum">{sum:F1}</span>}
				{row != 1 && row != 5 && <span class="lg-sum">{Rolled( sum, 0.3f + row * 0.05f ):F0}</span>}
			</row>;
	}

	Element Hero( int k, float left )
	{
		var profile = Scene.First<Profile>();
		float come = (Clock - OpenAt - 0.1f - k * 0.12f) / 0.3f;
		float seconds = profile.Done[Profile.Seconds], hours = floor( seconds / 3600f ), minutes = floor( (seconds - hours * 3600f) / 60f );
		float sum = k == 0 ? profile.Done[Profile.Kills] : profile.Done[Profile.Waves];
		return
			<div class="lg-hero" style={{ Left = left + 70f, Top = 300f + k * 188f, TranslateX = -60f * (1f - Motion.Back( come )), Opacity = clamp( come * 3f, 0f, 1f ) }}>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 540f * PrintKit.PlateWide, Height = 160f * PrintKit.PlateTall, Tint = k == 0 ? Ui.Hex( "#d5402b" ) : k == 1 ? Ui.Hex( "#14233a" ) : Ui.Hex( "#f6c12c" ) }} />
				<img src={Kit} uv={HudKit.At( k == 0 ? HudKit.Skull : k == 1 ? HudKit.Flag : HudKit.Clock )} style={{ Width = 72f, Height = 72f, Tint = k == 2 ? Ui.Hex( "#14233a" ) : Ui.Hex( "#f4e7c6" ) }} />
				<div class="lg-hero-words">
					{k < 2 && <span class="lg-big">{Rolled( sum, 0.15f + k * 0.12f ):F0}</span>}
					{k == 2 && <row class="lg-time"><span class="lg-big lg-navy">{Rolled( hours, 0.4f ):F0}</span><span class="lg-unit">H</span><span class="lg-big lg-navy">{Rolled( minutes, 0.4f ):F0}</span><span class="lg-unit">M</span></row>}
					{k == 0 && <span class="lg-what">OF THE DEAD PUT BACK DOWN</span>}
					{k == 1 && <span class="lg-what">WAVES SEEN OFF</span>}
					{k == 2 && <span class="lg-what lg-navy">ON THE GUN</span>}
				</div>
			</div>;
	}

	Element Book()
	{
		var profile = Scene.First<Profile>();
		float wide = 1500f, tall = 800f, left = (Wide - wide) * 0.5f, come = clamp( (Clock - OpenAt) / 0.22f, 0f, 1f ), slid = 1f - (1f - come) * (1f - come);
		float kills = profile.Done[Profile.Kills], deaths = profile.Done[Profile.Deaths], last = clamp( (Clock - OpenAt - 1.3f) / 0.4f, 0f, 1f );
		return
			<div class="md-root" style={{ Opacity = come, TranslateY = 40f * (1f - slid) }}>
				<div class="pk-wrap" style={{ Left = left, Top = 150f, Width = wide, Height = tall }}>
					{for ( int k = 0; k < 9; k++ ) <img class="pk-img" src={Print} uv={PrintKit.Nine( k % 3, k / 3 )} style={{ Left = k % 3 == 0 ? 0f : k % 3 == 1 ? 32f : wide - 32f, Top = k / 3 == 0 ? 0f : k / 3 == 1 ? 32f : tall - 32f, Width = k % 3 == 1 ? wide - 64f : 32f, Height = k / 3 == 1 ? tall - 64f : 32f, Tint = Ui.Hex( "#f4e7c6" ) }} />}
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Corner )} style={{ Left = wide - 425f, Top = tall - 425f, Width = 420f, Height = 420f, Tint = Ui.Hex( "#14233a" ), Opacity = 0.12f }} />
				</div>
				<span class="st-title" style={{ Left = left + 60f }}>THE LEDGER</span>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Slashes )} style={{ Left = left + 380f, Top = 62f, Width = 120f, Height = 64f, Tint = Ui.Hex( "#d5402b" ) }} />
				<span class="st-motto" style={{ Left = left + 520f }}>EVERY ROUND, EVERY BODY, EVERY MINUTE</span>
				<span class="lg-head" style={{ Left = left + 70f }}>IN ALL</span>
				<span class="lg-head" style={{ Left = left + 690f }}>THE SMALL PRINT</span>
				<div class="lg-rule" style={{ Left = left + 70f, Width = 560f }} />
				<div class="lg-rule" style={{ Left = left + 690f, Width = 740f }} />
				{for ( int k = 0; k < 3; k++ ) <Hero k={k} left={left} />}
				{for ( int row = 0; row < Rows; row++ ) <Line row={row} left={left} />}
				<row class="lg-last" style={{ Left = left + 70f, Opacity = last, TranslateY = 12f * (1f - last) }}>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Slashes )} style={{ Left = 0f, Top = 0f, Width = 60f, Height = 32f, Tint = Ui.Hex( "#d5402b" ) }} />
					{kills < 1f && <span class="lg-remark">NOTHING TO REPORT. YET.</span>}
					{kills >= 1f && deaths > 0f && kills / deaths < 150f && <span class="lg-remark">THE DEAD ARE AHEAD ON POINTS.</span>}
					{kills >= 1f && deaths > 0f && kills / deaths >= 150f && <span class="lg-remark">KEEP THIS UP AND THEY WILL RUN OUT OF DEAD.</span>}
					{kills >= 1f && deaths <= 0f && <span class="lg-remark">NOT ONE COMMAND POST LOST. SUSPICIOUS.</span>}
				</row>
			</div>;
	}

	Element Root() => <div class="gh-hud"><Book /></div>;

	protected override void OnUpdate()
	{
		var menu = Scene.First<Menu>();
		var profile = Scene.First<Profile>();
		if ( !menu.IsValid() || !profile.IsValid() || !profile.Started ) return;
		bool shown = menu.Up && menu.Page == Menu.Ledger;
		Clock = menu.Clock; Wide = menu.Wide;
		if ( shown != Shown ) { Shown = shown; OpenAt = menu.Swift ? Clock - 5f : Clock; Ticked = 0; }
		if ( !shown ) return;
		int beat = (int)((Clock - OpenAt - 0.3f) / 0.07f);
		if ( beat > Ticked && beat < 16 ) { Ticked = beat; Sfx.Flat( BaseSounds.Tally, 0.25f, 0.9f + 0.03f * beat ); }
		Ui.Begin();
		Ui.BeginModal();
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
