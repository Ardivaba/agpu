using static Sandbox.Gpu.Glsl;

/// <summary>
/// Things that may happen in a wave, each on a roll of its own. The first is the supply drop: a crate comes down on a
/// parachute, lit by a flare. The gun has to break it open before the dead break it up; it keeps two healths, one for
/// each. What it holds and how much both sides must do grow with the wave.
/// </summary>
[Title( "Events" ), Category( "Base Defense" ), Icon( "redeem" ), Order( 23 )]
public sealed class Events : GpuComponent
{
	public const int None = 0, Falling = 1, Landed = 2, Open = 3, Lost = 4;
	public const float From = 42f, Speed = 6.5f, Reach = 3.4f, Lure = 11f;
	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property] public float TestChance { get; set; }
	[Local] public bool Started;
	[Local] public int Restarted;
	[Local] public float Now;
	[Local] public int Stage;
	[Local] public float StageAt;
	[Local] public Vector3 At;
	[Local] public float Height;
	[Local] public float Mine;
	[Local] public float MineFull;
	[Local] public float Theirs;
	[Local] public float TheirsFull;
	[Local] public int Worth;
	[Local] public int Rolled;
	[Local] public float Due;
	[Local] public float HitAt;
	[Local] public float BitAt;
	[Local] public int Count;
	[Local] public int Opened;
	[Local] public int Missed;
	[Local] public float Wide;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;

	public static float Chance( Game game ) => clamp( 0.3f + 0.1f * game.Tech[Tech.DropChance] + Game.M( CardDeck.DropChance ), 0f, 0.95f );
	public static int Holds( Game game, int wave ) => (int)((50f + 22f * wave) * (1f + 0.3f * game.Tech[Tech.DropWorth] + Game.M( CardDeck.DropWorth )));
	public static float Lid( int wave ) => 140f * (1f + 0.3f * (wave - 1));
	public static float Shell( int wave ) => 90f * (1f + 0.2f * (wave - 1));
	public Vector3 Crate() => new Vector3( At.x, Height, At.z );

	public float Ray( Vector3 from, Vector3 dir, float reach )
	{
		if ( Stage != Landed ) return -1f;
		var off = from - (At + new Vector3( 0f, 0.7f, 0f ));
		float b = dot( off, dir ), c = dot( off, off ) - 1.15f * 1.15f, under = b * b - c;
		if ( under < 0f ) return -1f;
		float t = -b - sqrt( under );
		return t > 0f && t < reach ? t : -1f;
	}

	[Message] public void Shoot( float damage ) { if ( Stage == Landed ) { Mine -= damage; HitAt = Now; } }

	Vector2 Spot( Vector3 world )
	{
		var rot = Camera.Main.WorldRotation;
		var off = world - Isl.FromSbox( Camera.Main.WorldPosition );
		float deep = max( dot( off, Isl.DirFromSbox( rot.Forward ).Normal ), 0.1f ) * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		return new Vector2( (0.5f + 0.5f * dot( off, Isl.DirFromSbox( rot.Right ).Normal ) / (deep * max( Wide, 1f ) / 1080f)) * Wide, (0.5f - 0.5f * dot( off, Isl.DirFromSbox( rot.Up ).Normal ) / deep) * 1080f );
	}

	Element Mark()
	{
		var p = Spot( Crate() + new Vector3( 0f, 2.6f, 0f ) );
		float x = clamp( p.x, 90f, Wide - 90f ), y = clamp( p.y, 230f, 850f ), since = Now - StageAt;
		bool down = Stage == Landed, done = Stage == Open || Stage == Lost;
		float see = done ? 1f - clamp( since / 0.9f, 0f, 1f ) : clamp( since / 0.25f, 0f, 1f );
		return
			<div class="ev-mark" style={{ Left = x - 70f, Top = y - 70f - (done ? 30f * clamp( since / 0.9f, 0f, 1f ) : 0f), Opacity = see }}>
				<row class="ev-head" style={{ Scale = Motion.Pop( since, 0.35f ) }}>
					<img src={Kit} uv={HudKit.At( Stage == Lost ? HudKit.Skull : HudKit.Crate )} style={{ Width = 26f, Height = 26f, Tint = Stage == Lost ? Ui.Hex( "#d5402b" ) : Ui.Hex( "#f6c12c" ) }} />
					<span class={Stage == Lost ? "ev-worth ev-lost" : "ev-worth"}>{Stage == Lost ? 0 : Worth}</span>
				</row>
				{down && <div class="ev-bar" style={{ Scale = Motion.Pop( Now - HitAt, 0.2f ) }}><div class="ev-fill ev-mine" style={{ Width = 120f * clamp( Mine / max( MineFull, 1f ), 0f, 1f ) }} /></div>}
				{down && <div class="ev-bar" style={{ TranslateX = Motion.Shake( Now - BitAt ) * 0.4f }}><div class="ev-fill ev-theirs" style={{ Width = 120f * clamp( Theirs / max( TheirsFull, 1f ), 0f, 1f ) }} /></div>}
			</div>;
	}

	Element Root() => <div class="gh-hud"><Mark /></div>;

	protected override void OnUpdate()
	{
		var game = Scene.First<Game>();
		var horde = Scene.First<Horde>();
		if ( !game.IsValid() || !horde.IsValid() ) return;
		float dt = min( Time.Delta, 0.05f );
		Now = Time.Now;
		if ( !Started || game.Restarts != Restarted ) { Started = true; Restarted = game.Restarts; Stage = None; Rolled = game.Wave; Due = -1f; HitAt = -10f; BitAt = -10f; StageAt = -10f; }

		if ( game.Phase == Game.Fighting && game.Wave != Rolled )
		{
			Rolled = game.Wave;
			uint seed = Random.Hash( (uint)(game.Wave * 977 + game.Restarts * 131 + Count * 17), (uint)(game.Kills + game.Prestige * 31) );
			bool comes = Stage == None && game.Wave >= 2 && Random.Float( seed ) < Chance( game );
			if ( TestChance > 0f ) comes = Stage == None && Random.Float( seed ) < TestChance;
			Due = comes ? 5f + 10f * Random.Float( seed + 1u ) : -1f;
			if ( TestChance >= 1f ) Due = 2f;
		}
		if ( Due >= 0f && Stage == None && game.Phase == Game.Fighting && game.PhaseClock >= Due )
		{
			uint seed = Random.Hash( (uint)(game.Wave * 31 + Count), (uint)game.Kills );
			float bearing = Random.Float( seed ) * 6.2831853f, far = 13f + 7f * Random.Float( seed + 1u );
			At = new Vector3( cos( bearing ) * far, 0f, sin( bearing ) * far );
			Height = From; Stage = Falling; StageAt = Now; Due = -1f; Count++;
			MineFull = Lid( game.Wave ); Mine = MineFull; TheirsFull = Shell( game.Wave ); Theirs = TheirsFull;
			Worth = Holds( game, game.Wave );
			Sfx.Flat( BaseSounds.Klaxon, 0.7f, 1.15f );
		}

		if ( Stage == Falling )
		{
			Height = max( Height - Speed * dt, 0f );
			if ( Height <= 0f ) { Stage = Landed; StageAt = Now; Sfx.At( BaseSounds.Place, At, 1f, 0.7f ); }
		}
		else if ( Stage == Landed )
		{
			float bite = 0f;
			for ( int z = 0; z < horde.Used; z++ )
			{
				if ( horde.State[z] != Horde.Walking && horde.State[z] != Horde.Attacking ) continue;
				float dx = horde.At[z].x - At.x, dz = horde.At[z].z - At.z;
				if ( dx * dx + dz * dz < Reach * Reach ) bite += Horde.BaseDamage( horde.Kind[z] ) * Horde.Might( max( game.Wave, 1 ) );
			}
			if ( bite > 0f )
			{
				Theirs -= bite * dt;
				if ( Now - BitAt > 0.45f ) { BitAt = Now; Sfx.At( BaseSounds.StructureHit, At, 0.6f, 1.2f ); }
			}
			if ( Mine <= 0f )
			{
				Stage = Open; StageAt = Now; Opened++;
				game.Earn( Worth );
				var hud = Scene.First<GameHud>();
				if ( hud.IsValid() ) hud.Fly( At + new Vector3( 0f, 1f, 0f ), Worth );
				Sfx.Flat( BaseSounds.Tally, 0.9f, 1f ); Sfx.At( BaseSounds.StructureBreak, At, 0.7f, 1.3f );
				var cards = Scene.First<Cards>();
				if ( cards.IsValid() && Random.Float( Random.Hash( (uint)(Count * 7919), (uint)game.Kills ) ) < Game.M( CardDeck.DropCard ) ) cards.Bonus();
			}
			else if ( Theirs <= 0f ) { Stage = Lost; StageAt = Now; Missed++; Sfx.At( BaseSounds.StructureBreak, At, 0.9f, 0.8f ); Sfx.Flat( BaseSounds.Deny, 0.6f, 0.8f ); }
		}
		else if ( (Stage == Open || Stage == Lost) && Now - StageAt > 1f ) Stage = None;

		if ( Stage == None || game.Phase == Game.Lost ) return;
		var fx = Scene.First<SyntyEffects>();
		var tree = Scene.First<TechTree>();
		var ranks = Scene.First<RankTree>();
		var deal = Scene.First<Cards>();
		if ( (fx.IsValid() && fx.Open) || (tree.IsValid() && tree.Open) || (ranks.IsValid() && ranks.Open) || (deal.IsValid() && deal.Pending) ) return;
		Ui.Begin();
		var view = View();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}

/// <summary>A piece of the supply drop in the scene: the crate, its parachute or its flare.</summary>
[Title( "Supply drop piece" ), Category( "Base Defense" ), Order( 24 )]
public sealed class EventPiece : GpuComponent
{
	public const int Crate = 0, Chute = 1, Flare = 2;
	[Property] public int Part { get; set; }
	[Property] public float Size { get; set; } = 1f;
	[Local] public float Shown;

	protected override void OnUpdate()
	{
		var drop = Scene.First<Events>();
		var fx = Scene.First<SyntyEffects>();
		bool on = drop.IsValid() && drop.Started && (drop.Stage == Events.Falling || drop.Stage == Events.Landed);
		if ( Part == Chute ) on = on && drop.Stage == Events.Falling;
		if ( Part == Flare ) on = on && !(fx.IsValid() && fx.DropFlareOff);
		Shown = clamp( Shown + (on ? 1f : -1f) * min( Time.Delta, 0.05f ) * 4f, 0f, 1f );
		if ( !drop.IsValid() || Shown <= 0.004f ) { WorldPosition = Isl.ToSbox( new Vector3( 0f, -90f, 0f ) ); return; }
		var at = drop.Crate();
		float sway = drop.Stage == Events.Falling ? sin( Time.Now * 1.7f ) * 0.5f : 0f;
		if ( Part == Crate ) at += new Vector3( sway, 0f, 0f );
		else if ( Part == Chute ) at += new Vector3( sway * 1.6f, 4.2f, 0f );
		else at += new Vector3( 0f, 1.9f, 0f );
		WorldPosition = Isl.ToSbox( at );
		if ( Part != Flare ) WorldScale = new Vector3( Shown, Shown, Shown ) * Size;
	}
}
