using static Sandbox.Gpu.Glsl;

[Title( "Marks" ), Category( "Base Defense" ), Icon( "healing" ), Order( 21 )]
public sealed class Marks : GpuComponent
{
	[Local] public float Wide;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;

	Vector2 Spot( Vector3 world )
	{
		var rot = Camera.Main.WorldRotation;
		var off = world - Isl.FromSbox( Camera.Main.WorldPosition );
		float deep = max( dot( off, Isl.DirFromSbox( rot.Forward ).Normal ), 0.1f ) * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		return new Vector2( (0.5f + 0.5f * dot( off, Isl.DirFromSbox( rot.Right ).Normal ) / (deep * max( Wide, 1f ) / 1080f)) * Wide, (0.5f - 0.5f * dot( off, Isl.DirFromSbox( rot.Up ).Normal ) / deep) * 1080f );
	}

	Element Hit( int k )
	{
		var horde = Scene.First<Horde>();
		var info = horde.HitInfo[k]; var spot = horde.HitSpot[k]; var num = horde.HitNum[k];
		int who = (int)info.y;
		float t = horde.Ticked - info.x, said = horde.Ticked - num.y, rise = clamp( said / 0.6f, 0f, 1f ), up = 1f - (1f - rise) * (1f - rise), see = 1f - clamp( (t - 0.6f) / 0.3f, 0f, 1f );
		float ghost = mix( info.w, info.z, clamp( (t - 0.12f) / 0.3f, 0f, 1f ) );
		bool dead = info.z <= 0f, big = dead || num.x >= 0.4f * horde.Full[who];
		var on = dead ? new Vector3( spot.x, spot.y, spot.z ) : new Vector3( horde.At[who].x, horde.At[who].y, horde.At[who].z );
		var p = Spot( on + new Vector3( 0f, 2.25f, 0f ) );
		return
			<div class="mk-hit" style={{ Left = p.x - 70f, Top = p.y - 62f }}>
				<span class={big ? "mk-num mk-big" : "mk-num"} style={{ TranslateY = -30f * up, Scale = Motion.Pop( said, big ? 0.7f : 0.4f ), Opacity = num.x >= 0.5f ? 1f - clamp( (said - 0.5f) / 0.3f, 0f, 1f ) : 0f }}>{(int)MathF.Round( num.x )}</span>
				<div class="mk-bar" style={{ Opacity = dead ? 1f - clamp( t / 0.25f, 0f, 1f ) : see }}>
					<div class="mk-ghost" style={{ Width = 60f * ghost }} />
					<div class="mk-fill" style={{ Width = 60f * info.z }} />
				</div>
			</div>;
	}

	Element Wall( int k )
	{
		var fort = Scene.First<Stronghold>();
		var hit = fort.WallHit[k];
		var b = Stronghold.BarrierAt( (int)hit.x );
		float t = fort.Beat - hit.w, see = clamp( t / 0.1f, 0f, 1f ) * (1f - clamp( (t - 1.3f) / 0.3f, 0f, 1f )), ghost = mix( hit.y, hit.z, clamp( (t - 0.15f) / 0.4f, 0f, 1f ) );
		var p = Spot( new Vector3( b.x, 1.9f, b.y ) );
		return
			<div class="mk-hit" style={{ Left = p.x - 70f, Top = p.y - 62f }}>
				<div class="mk-bar mk-wall" style={{ Opacity = see }}>
					<div class="mk-ghost" style={{ Width = 76f * ghost }} />
					<div class={hit.z < 0.35f ? "mk-fill mk-low" : "mk-fill mk-sound"} style={{ Width = 76f * hit.z }} />
				</div>
			</div>;
	}

	Element Carry( int i )
	{
		var squad = Scene.First<Squad>();
		var p = Spot( new Vector3( squad.At[i].x, squad.At[i].y + 2.15f, squad.At[i].z ) );
		return
			<div class="mk-hit" style={{ Left = p.x - 70f, Top = p.y - 62f }}>
				<div class="mk-bar"><div class="mk-fill mk-low" style={{ Width = 60f * clamp( squad.Bank[i] / Works.Load, 0f, 1f ) }} /></div>
			</div>;
	}

	Element BossBar()
	{
		var horde = Scene.First<Horde>();
		var dread = Scene.First<Dread>();
		float whole = clamp( horde.Health[dread.Boss] / max( horde.Full[dread.Boss], 1f ), 0f, 1f );
		return
			<div class="mk-boss" style={{ Left = Wide * 0.5f - 300f }}>
				<span class="mk-boss-name">BOSS</span>
				<div class="mk-boss-bar"><div class="mk-boss-fill" style={{ Width = 492f * whole }} /></div>
			</div>;
	}

	Element All()
	{
		var horde = Scene.First<Horde>();
		var fort = Scene.First<Stronghold>();
		return
			<div class="gh-hud">
				{for ( int i = 0; i < Squad.Max; i++ ) if ( Scene.First<Squad>().Kind[i] == Squad.Sweeper && Scene.First<Squad>().Bank[i] > 0.5f ) <Carry i={i} />}
				{Scene.First<Dread>().IsValid() && Scene.First<Dread>().Boss >= 0 && <BossBar />}
				{for ( int k = 0; k < Stronghold.WallSlots; k++ ) if ( fort.WallHit[k].y > 0f && fort.Beat - fort.WallHit[k].w < 1.6f ) <Wall k={k} />}
				{for ( int k = 0; k < Horde.HitSlots; k++ ) if ( horde.HitInfo[k].w > 0f && horde.Ticked - horde.HitInfo[k].x < 0.9f ) <Hit k={k} />}
			</div>;
	}

	protected override void OnUpdate()
	{
		var game = Scene.First<Game>();
		var horde = Scene.First<Horde>();
		var fort = Scene.First<Stronghold>();
		var fx = Scene.First<SyntyEffects>();
		if ( !game.IsValid() || !horde.IsValid() || !fort.IsValid() || !Scene.First<Squad>().IsValid() || game.Phase == Game.Lost ) return;
		if ( fx.IsValid() && (fx.Open || fx.HitMarksOff) ) return;
		var tree = Scene.First<TechTree>();
		var ranks = Scene.First<RankTree>();
		if ( (tree.IsValid() && tree.Open) || (ranks.IsValid() && ranks.Open) ) return;
		Ui.Begin();
		var view = View();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		if ( Gsx.Begin() ) Gsx.Mount( All() );
		Ui.End();
	}
}
