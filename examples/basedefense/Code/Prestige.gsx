using static Sandbox.Gpu.Glsl;

[Title( "Prestige" ), Category( "Base Defense" ), Icon( "military_tech" ), Order( 28 )]
public sealed class Prestige : GpuComponent
{
	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";
	[Property] public bool StartOpen { get; set; }
	[Local] public bool Started;
	[Local] public bool Open;
	[Local] public int Hot;
	[Local] public Vector2 Warm;
	[Local] public int Warmed;
	[Local] public int Hit;
	[Local] public float HitAt;
	[Local] public bool Refused;
	[Local] public int Want;
	[Local] public float Wide;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;
	[Glsl( "(sg_ui[SG_UI_FRAME] - sg_ui[SG_UI_SCREEN_HOT] <= 1u)" )] static bool Covered() => false;

	float Lift( int id ) => Warmed == id ? Warm.x : 0f;
	float Since( int id ) => Hit == id ? Time.Now - HitAt : 9f;

	Element Badge()
	{
		var game = Scene.First<Game>();
		bool can = game.CanPrestige(), hot = Hot == 2;
		return
			<div class="sh-hud">
				<button class={hot ? "pr-badge pr-perk-hot" : "pr-badge"} style={{ Left = 448f, Top = 982f, TranslateY = -3f * Lift( 2 ), Scale = (1f + 0.03f * Lift( 2 )) * Motion.Press( Since( 2 ) ) }} onMouseEnter={() => { Hot = 2; }} onMouseLeave={() => { if ( Hot == 2 ) Hot = 0; }} onClick={() => { Want = 2; }}>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = -6f * Lift( 2 ), Top = 6f * Lift( 2 ), Width = 214f * PrintKit.ButtonWide, Height = 58f * PrintKit.ButtonTall, Tint = Ui.Hex( "#d5402b" ), Opacity = clamp( Lift( 2 ), 0f, 1f ) }} />
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = 0f, Top = 0f, Width = 214f * PrintKit.ButtonWide, Height = 58f * PrintKit.ButtonTall, Tint = can ? Ui.Hex( "#f6c12c" ) : hot ? Ui.Hex( "#fff6dc" ) : Ui.Hex( "#f4e7c6" ) }} />
					<img src={Kit} uv={HudKit.At( HudKit.Up )} style={{ Width = 28f, Height = 28f, Tint = Ui.Hex( "#14233a" ) }} />
					<span class="pr-badge-text">PRESTIGE</span>
				</button>
			</div>;
	}

	protected override void OnUpdate()
	{
		var game = Scene.First<Game>();
		if ( !game.IsValid() ) return;
		var fx = Scene.First<SyntyEffects>();
		var tree = Scene.First<TechTree>();
		var ranks = Scene.First<RankTree>();
		var deal = Scene.First<Cards>();
		if ( !Started ) { Started = true; if ( StartOpen && ranks.IsValid() ) ranks.Toggle(); }
		if ( Want == 2 ) { Hit = 2; HitAt = Time.Now; }
		if ( Want == 2 && ranks.IsValid() ) ranks.Toggle();
		Want = 0;
		if ( (fx.IsValid() && fx.Open) || (tree.IsValid() && tree.Open) || (ranks.IsValid() && ranks.Open) || (deal.IsValid() && deal.Pending) || game.Phase == Game.Lost ) { Hot = 0; return; }
		if ( Hot != 0 && Hot != Warmed ) { Warmed = Hot; Warm = Vector2.Zero; }
		Warm = Motion.Spring( Warm, Hot != 0 && Hot == Warmed ? 1f : 0f, min( Time.Delta, 0.05f ) );
		Ui.Begin();
		var view = View(); bool covered = Covered();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		if ( Gsx.Begin() ) Gsx.Mount( Badge() );
		Ui.End();
		if ( !covered ) Hot = 0;
	}
}
