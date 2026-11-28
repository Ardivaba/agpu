using static Sandbox.Gpu.Glsl;

[Title( "Turrets" ), Category( "Base Defense" ), Icon( "gps_fixed" ), Order( 26 )]
public sealed class Turrets : GpuComponent
{
	public const int Max = 12, Price = 120;
	const int Walker = 0, Runner = 1, Brute = 2, Spitter = 3, Boss = 4;
	[Property] public float Damage { get; set; } = 9f;
	[Property] public float Rate { get; set; } = 6f;
	[Property] public float BaseRange { get; set; } = 9.5f;
	[Property] public float RangeByStorey { get; set; } = 4f;
	[Property] public int Test { get; set; } = -1;
	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";
	[Local] public bool Started;
	[Local] public int Restarted;
	[Local] public int Count;
	[Local] public int Hot;
	[Local] public Vector2 Warm;
	[Local] public int Warmed;
	[Local] public int Hit;
	[Local] public float HitAt;
	[Local] public bool Refused;
	[Local] public float BuiltAt;
	[Local, Size( Max )] public float[] Born;
	[Local] public float Wide;
	[Local, Size( Max )] public int[] Cell;
	[Local, Size( Max )] public Vector3[] Aim;
	[Local, Size( Max )] public float[] Cool;
	[Local, Size( Max )] public float[] Shot;
	[Local, Size( Max )] public Vector4[] Ring;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;
	[Glsl( "(sg_ui[SG_UI_FRAME] - sg_ui[SG_UI_SCREEN_HOT] <= 1u)" )] static bool Covered() => false;

	static int L( int id )
	{
		var game = Scene.First<Game>();
		return game.IsValid() ? game.Tech[id] : 0;
	}
	public bool Unlocked() => L( Tech.TurretUnlock ) > 0;
	public int Slots() => min( 2 + L( Tech.TurretSlots ) + Game.P( Perk.Grid ) + (int)Game.M( CardDeck.SentrySlots ), Max );
	public int On( int cell )
	{
		for ( int i = 0; i < Max; i++ ) if ( Cell[i] == cell ) return i;
		return -1;
	}
	public Vector3 At( int i ) => Stronghold.Deck( Cell[i] ) + new Vector3( 2.5f, 0f, 2.5f );
	public float Reach( int i ) => BaseRange + RangeByStorey * (Stronghold.Level( Cell[i] ) + 1) + 2.5f * L( Tech.TurretRange ) + 1f * L( T.Floodlights ) + Game.M( CardDeck.SentryRange );
	public static float Versus( int zombie ) => zombie == Brute || zombie == Boss ? 0.3f + 0.2f * L( Tech.TurretAP ) + Game.M( CardDeck.SentryArmour ) : zombie == Spitter ? 0.8f : 1.4f;

	float Lift( int id ) => Warmed == id ? Warm.x : 0f;
	float Since( int id ) => Hit == id ? Time.Now - HitAt : 9f;

	[Message] public void Build( int cell )
	{
		var game = Scene.First<Game>();
		var fort = Scene.First<Stronghold>();
		if ( !game.IsValid() || !fort.IsValid() || cell < 0 || fort.Kind[cell] == 0 ) return;
		int have = On( cell );
		Hit = 1; HitAt = Time.Now; Refused = false;
		if ( have >= 0 ) { Cell[have] = -1; Count--; game.Earn( Price / 2 ); Sfx.Flat( BaseSounds.Remove, 0.7f, 1.2f ); return; }
		if ( !Unlocked() || Count >= Slots() || game.Scrap < Price ) { Refused = true; Sfx.Flat( BaseSounds.Deny, 0.5f, 1f ); return; }
		for ( int i = 0; i < Max; i++ )
		{
			if ( Cell[i] >= 0 ) continue;
			BuiltAt = Time.Now; Born[i] = Time.Now; Cell[i] = cell; Cool[i] = 0.6f; Aim[i] = At( i ) + new Vector3( 6f, 0f, 0f ); Shot[i] = -10f; Count++;
			game.Spend( Price ); Sfx.Flat( BaseSounds.Mount, 0.9f, 1.15f );
			return;
		}
	}

	Element Plate()
	{
		var fort = Scene.First<Stronghold>();
		int cell = fort.Selected;
		bool here = On( cell ) >= 0, can = here || (Unlocked() && Count < Slots());
		bool hot = Hot == 1;
		return
			<div class="sh-hud">
				<button class={hot ? "sh-tile sh-abs sh-tile-hot" : "sh-tile sh-abs"} style={{ Left = 40f + 1190f - 30f - 132f, Top = 1080f - 340f + 62f, TranslateY = -3f * Lift( 1 ), TranslateX = Refused ? Motion.Shake( Since( 1 ) ) : 0f, Scale = (1f + 0.04f * Lift( 1 )) * Motion.Press( Since( 1 ) ) }} onMouseEnter={() => { Hot = 1; Sfx.Flat( BaseSounds.Hover, 0.25f, 1f ); }} onMouseLeave={() => { if ( Hot == 1 ) Hot = 0; }} onClick={() => Build( cell )}>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Node )} style={{ Left = 0f, Top = 0f, Width = 132f, Height = 132f, Tint = Refused && Since( 1 ) < 0.22f ? Ui.Hex( "#d5402b" ) : here && Time.Now - BuiltAt > 0.26f ? Ui.Hex( "#f6c12c" ) : !can ? Ui.Hex( "#7a8490" ) : hot ? Ui.Hex( "#2c5f8a" ) : Ui.Hex( "#14233a" ) }} />
					<div class="pk-wrap" style={{ Left = 0f, Top = 0f, Width = 132f * clamp( (Time.Now - BuiltAt) / 0.26f, 0f, 1f ), Height = 132f, Opacity = here && Time.Now - BuiltAt <= 0.26f ? 1f : 0f }}><img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Node )} style={{ Left = 0f, Top = 0f, Width = 132f, Height = 132f, Tint = Ui.Hex( "#f6c12c" ) }} /></div>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Frame )} style={{ Left = 0f, Top = 0f, Width = 132f, Height = 132f, Tint = Ui.Hex( "#f6c12c" ), Opacity = hot ? 1f : 0f }} />
					<img src={Kit} uv={HudKit.At( Unlocked() ? HudKit.Range : HudKit.Lock )} style={{ Width = 44f, Height = 44f, Tint = here ? Ui.Hex( "#14233a" ) : Ui.Hex( "#f4e7c6" ) }} />
					<span class={here ? "sh-tile-text sh-dark" : "sh-tile-text"}>SENTRY</span>
					<span class={here ? "sh-tile-text sh-dark" : "sh-tile-text sh-gold"} style={{ Scale = Motion.Pop( Time.Now - BuiltAt, 0.5f ) }}>{here ? $"{Count} / {Slots()}" : $"{Price}"}</span>
					<div class="sh-key" style={{ Scale = Motion.Cap( Since( 1 ) ) }}><span class="sh-key-text">Y</span></div>
				</button>
			</div>;
	}

	protected override void OnUpdate()
	{
		var game = Scene.First<Game>();
		var fort = Scene.First<Stronghold>();
		var horde = Scene.First<Horde>();
		if ( !game.IsValid() || !fort.IsValid() || !fort.Started ) return;
		if ( !Started || game.Restarts != Restarted )
		{
			Started = true; Restarted = game.Restarts; Count = 0;
			for ( int i = 0; i < Max; i++ ) { Cell[i] = -1; Shot[i] = -10f; }
			if ( Test >= 0 ) { Cell[0] = Test; Count = 1; Aim[0] = At( 0 ) + new Vector3( 6f, 0f, 0f ); }
		}
		float now = Time.Now, dt = min( Time.Delta, 0.05f );
		for ( int i = 0; i < Max; i++ )
		{
			Ring[i] = Vector4.Zero;
			if ( Cell[i] < 0 ) continue;
			if ( fort.Kind[Cell[i]] == 0 ) { Cell[i] = -1; Count--; continue; }
			var stands = At( i );
			float high = stands.y + 1.5f, far = Reach( i );
			Ring[i] = new Vector4( stands.x, stands.z, sqrt( max( far * far - high * high, 1f ) ), fort.Building && fort.Selected == Cell[i] ? 2f : 1f );
			Cool[i] = max( Cool[i] - dt, 0f );
			if ( !horde.IsValid() || game.Phase != Game.Fighting ) continue;
			var from = At( i ) + new Vector3( 0f, 1.5f, 0f );
			int mark = horde.Nearest( from, Reach( i ) );
			if ( mark < 0 ) continue;
			var chest = horde.Chest( mark );
			Aim[i] = mix( Aim[i], chest, 1f - exp( -14f * dt ) );
			if ( Cool[i] > 0f ) continue;
			Cool[i] = 1f / (Rate * Works.Sentries() * (1f + 0.15f * L( Tech.TurretRate )) * (1f + Game.M( CardDeck.SentryRate )) * (Game.R( Relic.Overwatch ) && fort.Kick > 0.01f ? 1.5f : 1f));
			Shot[i] = now;
			if ( Random.Float( (uint)(i * 131 + (int)(now * 97f)) ) < Game.M( CardDeck.TwinFeed ) ) Cool[i] *= 0.15f;
			float harm = Damage * (1f + 0.25f * L( Tech.TurretDamage )) * (1f + 0.1f * Game.P( Perk.Automation )) * (1f + Game.M( CardDeck.SentryDamage )) * Versus( horde.Kind[mark] );
			horde.Hurt( mark, harm, from );
			var ordnance = Scene.First<Ordnance>();
			if ( ordnance.IsValid() ) ordnance.Bullet( from + normalize( chest - from ) * 0.8f, chest, Ordnance.Sentry );
		}

		var fx = Scene.First<SyntyEffects>();
		var tree = Scene.First<TechTree>();
		bool shown = fort.Building && fort.Selected >= 0 && fort.Kind[fort.Selected] != 0 && fort.GunCell != fort.Selected
			&& !(fx.IsValid() && fx.Open) && !(tree.IsValid() && tree.Open) && game.Phase != Game.Lost;
		if ( !shown ) { Hot = 0; return; }
		if ( sgKeyPressed( 89 ) > 0.5f ) Build( fort.Selected );
		if ( Hot != 0 && Hot != Warmed ) { Warmed = Hot; Warm = Vector2.Zero; }
		Warm = Motion.Spring( Warm, Hot != 0 && Hot == Warmed ? 1f : 0f, min( Time.Delta, 0.05f ) );
		Ui.Begin();
		var view = View(); bool covered = Covered();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		if ( Gsx.Begin() ) Gsx.Mount( Plate() );
		Ui.End();
		if ( !covered ) Hot = 0;
	}

	[Draw( After = Stage.Lighting )]
	Color Overlay( in ScreenPixel px )
	{
		if ( !Started || Count == 0 || (Scene.First<Menu>().IsValid() && Scene.First<Menu>().Up) ) return px.Color;
		var fx = Scene.First<SyntyEffects>();
		if ( fx.IsValid() && fx.SentryRangeOff ) return px.Color;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		var p = Isl.FromSbox( Render.CameraPosition ) + Isl.DirFromSbox( px.ViewDir ).Normal * depth;
		if ( depth > 1e5f || p.y > 0.3f ) return px.Color;
		var col = px.Color.Rgb;
		for ( int i = 0; i < Max; i++ )
		{
			var ring = Ring[i];
			if ( ring.w < 0.5f ) continue;
			var d = new Vector2( p.x - ring.x, p.z - ring.y );
			float swept = clamp( (Time.Now - Born[i]) / 0.5f, 0f, 1f ), reach = 1f - (1f - swept) * (1f - swept) * (1f - swept);
			float line = (1f - smoothstep( 0.04f, 0.17f + 0.2f * (1f - swept), abs( d.Length - ring.z * reach ) )) * (1f + 2.5f * (1f - swept));
			float dash = step( 0.5f, fract( atan( d.y, d.x ) * ring.z / 1.4f - Time.Now * 0.12f ) );
			col += new Vector3( 1f, 0.42f, 0.24f ) * line * (0.25f + 0.75f * dash) * (ring.w > 1.5f ? 0.9f : 0.4f);
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}

[Title( "Turret part" ), Category( "Base Defense" ), Order( 27 )]
public sealed class TurretPart : GpuComponent
{
	[Property] public int Index { get; set; }
	[Property] public Vector3 Offset { get; set; }
	[Property] public bool Aims { get; set; }
	[Property] public float Size { get; set; } = 1f;
	[Local] public float Up;

	protected override void OnUpdate()
	{
		var all = Scene.First<Turrets>();
		if ( !all.IsValid() || !all.Started ) return;
		bool there = all.Cell[Index] >= 0;
		Up = clamp( Up + (there ? 1f : -1f) * min( Time.Delta, 0.05f ) * 4f, 0f, 1f );
		if ( !there || Up < 0.01f ) { WorldPosition = Isl.ToSbox( new Vector3( 0f, -90f, 0f ) ); return; }
		var at = all.At( Index ) + Offset;
		float back = Up - 1f, grown = 1f + 3.2f * back * back * back + 2.2f * back * back;
		if ( Aims )
		{
			var d = normalize( all.Aim[Index] - at );
			at -= d * (max( 1f - (Time.Now - all.Shot[Index]) / 0.08f, 0f ) * 0.05f);
			float yaw = atan( -d.z, d.x ) * 0.5f, pitch = asin( clamp( d.y, -1f, 1f ) ) * 0.5f;
			float sy = sin( yaw ), cy = cos( yaw ), sp = sin( pitch ), cp = cos( pitch );
			WorldRotation = FigGl.fgQuatToSbox( new Vector4( sy * sp, sy * cp, cy * sp, cy * cp ) );
		}
		WorldPosition = Isl.ToSbox( at );
		WorldScale = new Vector3( grown, grown, grown ) * Size;
	}
}
