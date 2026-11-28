using static Sandbox.Gpu.Glsl;

[Title( "Pointer" ), Category( "Base Defense" ), Icon( "mouse" ), Order( 70 )]
public sealed class Pointer : GpuComponent
{
	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property] public bool Show { get; set; }
	[Local] public Vector2 At;
	[Local] public float Pressed;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;
	[Glsl( "vec2(sgUiF_(SG_UI_MOUSE), sgUiF_(SG_UI_MOUSE + 1u))" )] static Vector2 Mouse() => Vector2.Zero;

	Element Arrow() =>
		<div class="gh-hud">
			<img class="pk-img" src={Kit} uv={HudKit.At( HudKit.Pointer )} style={{ Left = At.x - 5f, Top = At.y - 3f, Width = 44f, Height = 44f, Tint = Ui.Hex( "#14233a" ), Scale = 1.12f - 0.1f * Pressed }} />
			<img class="pk-img" src={Kit} uv={HudKit.At( HudKit.Pointer )} style={{ Left = At.x - 2f, Top = At.y, Width = 38f, Height = 38f, Tint = Ui.Hex( "#fff6dc" ), Scale = 1f - 0.1f * Pressed }} />
		</div>;

	protected override void OnUpdate()
	{
		if ( !Show ) return;
		var game = Scene.First<Game>();
		var fort = Scene.First<Stronghold>();
		var tree = Scene.First<TechTree>();
		var ranks = Scene.First<RankTree>();
		var deal = Scene.First<Cards>();
		var fx = Scene.First<SyntyEffects>();
		bool menu = (tree.IsValid() && tree.Open) || (ranks.IsValid() && ranks.Open) || (deal.IsValid() && deal.Pending) || (fx.IsValid() && fx.Open) || (game.IsValid() && game.Phase == Game.Lost);
		if ( !menu && fort.IsValid() && !fort.Building ) return;
		Pressed = mix( Pressed, sgKeyDown( Keys.MouseLeft ) ? 1f : 0f, 0.5f );
		Ui.Begin();
		var view = View();
		At = view.y > 1f ? Mouse() * (1080f / view.y) : new Vector2( -500f, -500f );
		if ( Gsx.Begin() ) Gsx.Mount( Arrow() );
		Ui.End();
	}
}
