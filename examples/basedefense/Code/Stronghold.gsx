using static Sandbox.Gpu.Glsl;

[Title( "Stronghold" ), Category( "Base Defense" ), Icon( "fort" ), Order( 20 )]
public sealed class Stronghold : GpuComponent
{
	public const int NX = 3, NZ = 3, Levels = 4, Cells = 36, Core = 4;
	public const int Empty = 0, Scaffold = 1, Lab = 2, Workshop = 3, Barracks = 4, Command = 5, Bioplant = 6;
	public const float Span = 5f, Storey = 3.2f;
	public const int Shots = 16, Flashes = 4;
	public const int RingSize = 16, MaxRings = 3, Barriers = RingSize * MaxRings;
	const int Mount = 10, Guard = 11, Remove = 12, Build = 13, Raise = 14;
	static readonly string[] Names = { "", "SCAFFOLD", "RESEARCH LAB", "WORKSHOP", "BARRACKS", "COMMAND POST", "BIOPLANT" };

	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";
	[Property] public int Preset { get; set; }
	[Property] public int Peek { get; set; } = -1;
	[Property] public int Pick { get; set; }
	[Property] public float BaseRange { get; set; } = 13f;
	[Property] public float RangeByStorey { get; set; } = 7f;
	[Property] public float FireRate { get; set; } = 9f;
	[Property] public float BulletSpeed { get; set; } = 170f;
	[Property] public float Spread { get; set; } = 0.006f;

	[Local, Size( Cells )] public int[] Kind;
	[Local, Size( Cells )] public int[] Post;
	[Local, Size( Cells )] public int[] Slot;
	[Local, Size( Cells )] public float[] Hp;
	[Local, Size( Cells )] public float[] HurtAt;
	[Local, Size( Barriers )] public float[] BarrierHp;
	[Local] public int RingsUp;
	[Local] public bool Started;
	[Local] public int Restarted;
	[Local] public int Selected;
	[Local] public bool Building;
	[Local] public bool Over;
	[Local] public int GunCell;
	[Local] public int HoverCell;
	[Local] public int HoverFace;
	[Local] public int HoverWho;
	[Local] public int Asked;
	[Local] public float AskedAt;
	[Local] public int PeekCell;
	[Local] public float Dwell;
	[Local] public float Placed;
	[Local] public int Hot;
	[Local] public int Want;
	[Local] public int WasPhase;
	[Local] public float WaveBegan;
	[Local] public int WantCell;
	[Local] public int Heard;
	[Local] public Vector2 Warm;
	[Local] public int Warmed;
	[Local] public int Hit;
	[Local] public float HitAt;
	[Local] public bool Refused;
	[Local] public float Wide;
	[Local] public Vector2 Cursor;

	[Local] public Vector3 AimPoint;
	[Local] public Vector3 AimDir;
	[Local] public bool InRange;
	[Local] public float Cooldown;
	[Local] public float Heat;
	[Local] public int Weapon;
	[Local] public float Spin;
	[Local] public bool Jammed;
	[Local] public float JamAt;
	[Local] public float CoolAt;
	[Local] public float Reach;
	[Local] public float ReachAt;
	[Local] public float ModeAt;
	[Local] public float Grid;
	[Local] public int Carded;
	[Local] public float PickAt;
	[Local] public float Ghost;
	[Local] public float HpWas;
	[Local] public float HealAt;
	[Local] public float RazedAt;
	[Local] public int Razed;
	[Local] public float HoverAt;
	[Local] public int Boosted;
	[Local] public float BoostAt;
	[Local] public int Dead;
	[Local] public float KillAt;
	[Local] public float WarnAt;
	[Local, Size( WallSlots )] public Vector4[] WallHit;
	[Local] public int WallNext;
	[Local] public float Beat;
	public const int WallSlots = 4;
	[Local] public float Kick;
	[Local] public float Shake;
	[Local] public int Fired;
	[Local, Size( Shots )] public Vector3[] ShotFrom;
	[Local, Size( Shots )] public Vector4[] ShotTo;
	[Local, Size( Shots )] public Vector4[] ShotBend;
	[Local, Size( Shots )] public float[] ShotAt;
	[Local, Size( Shots )] public int[] ShotHeard;
	[Local, Size( Shots )] public int[] ShotGun;
	[Local] public int FlashCount;
	[Local, Size( Flashes )] public Vector4[] FlashAt;
	[Local, Size( Flashes )] public Vector4[] FlashTint;

	[Glsl( "vec2(sgUiF_(SG_UI_MOUSE), sgUiF_(SG_UI_MOUSE + 1u))" )] static Vector2 Mouse() => Vector2.Zero;
	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;
	[Glsl( "int(sg_ui[SG_UI_MFLAGS])" )] static int Pointer() => 0;
	[Glsl( "(sg_ui[SG_UI_FRAME] - sg_ui[SG_UI_SCREEN_HOT] <= 1u)" )] static bool Covered() => false;

	static float Fly( float speed, int gun ) => speed * (gun == 1 ? 0.9f : gun == 2 ? 2.6f : 1f);
	public static int Index( int i, int k, int l ) => (l * NZ + k) * NX + i;
	public static int Along( int cell ) => cell % NX;
	public static int Across( int cell ) => cell / NX % NZ;
	public static int Level( int cell ) => cell / (NX * NZ);
	public static Vector3 Corner( int cell ) => new Vector3( -7.5f + Along( cell ) * Span, Level( cell ) * Storey, -7.5f + Across( cell ) * Span );
	public static Vector3 Deck( int cell ) => Corner( cell ) + new Vector3( 0f, Storey + 0.05f, 0f );
	public Vector3 GunAt() => Deck( GunCell ) + new Vector3( 2.5f, 1.05f, 2.5f );

	public int At( int i, int k, int l ) => i < 0 || k < 0 || l < 0 || i >= NX || k >= NZ || l >= Levels ? 0 : Kind[Index( i, k, l )];
	public int Beside( int cell, int side )
	{
		int i = Along( cell ) + (side == 0 ? 1 : side == 1 ? -1 : 0), k = Across( cell ) + (side == 2 ? 1 : side == 3 ? -1 : 0);
		return At( i, k, Level( cell ) );
	}
	public bool OpenTop( int cell ) => At( Along( cell ), Across( cell ), Level( cell ) + 1 ) == 0;
	public int Storeys()
	{
		var game = Scene.First<Game>();
		return min( 2 + (game.IsValid() ? game.Tech[T.Storeys] : 2), Levels );
	}
	public int Rooms( int kind )
	{
		int n = 0;
		for ( int cell = 0; cell < Cells; cell++ ) if ( Kind[cell] == kind ) n++;
		return n;
	}
	public int Cost( int kind )
	{
		var game = Scene.First<Game>();
		float less = (1f - 0.1f * (game.IsValid() ? game.Tech[T.BuildCost] : 0)) * max( 1f - Game.M( CardDeck.BuildCost ), 0.4f );
		return (int)MathF.Round( (kind == Scaffold ? 40f : kind == Lab ? 90f : kind == Workshop ? 80f : kind == Barracks ? 70f : kind == Bioplant ? 110f : 0f) * less );
	}
	public bool Affords( int kind )
	{
		var game = Scene.First<Game>();
		return !game.IsValid() || game.Scrap >= Cost( kind );
	}
	void Pay( int kind )
	{
		var game = Scene.First<Game>();
		if ( game.IsValid() ) game.Spend( Cost( kind ) );
	}
	public float MaxHp( int cell )
	{
		var game = Scene.First<Game>();
		float armour = (1f + 0.25f * (game.IsValid() ? game.Tech[T.CellArmor] : 0)) * (1f + 0.15f * Game.P( Perk.Hardened )) * (1f + Game.M( CardDeck.CellHealth )) * (Game.R( Relic.GlassCannon ) ? 0.7f : 1f);
		return (Kind[cell] == Scaffold ? 120f : Kind[cell] == Command ? 420f * (1f + 0.5f * game.Tech[Tech.CoreArmor]) : 260f) * armour;
	}
	public int Rings() => min( L( T.Barricades ), MaxRings );
	public static float RingRadius( int ring ) => 14f + 3.2f * ring;
	public static Vector4 BarrierAt( int i )
	{
		float bearing = ((i % RingSize) + 0.5f) / RingSize * 6.2831853f, r = RingRadius( i / RingSize );
		return new Vector4( cos( bearing ) * r, sin( bearing ) * r, bearing, r * 3.14159265f / RingSize );
	}
	public float BarrierMax() => 160f * (1f + 0.35f * L( Tech.BarricadeArmor )) * (1f + 0.15f * Game.P( Perk.Hardened )) * (1f + Game.M( CardDeck.BarricadeHealth ));
	public bool BarrierStands( int i ) => i >= 0 && i < Barriers && i / RingSize < Rings() && BarrierHp[i] > 0f;
	[Message] public void DamageBarrier( int i, float amount )
	{
		if ( i < 0 || i >= Barriers ) return;
		float full = max( BarrierMax(), 1f ), before = BarrierHp[i] / full;
		BarrierHp[i] = max( BarrierHp[i] - amount, 0f );
		int slot = -1;
		for ( int k = 0; k < WallSlots; k++ ) if ( WallHit[k].y > 0f && (int)WallHit[k].x == i && Beat - WallHit[k].w < 1.2f ) slot = k;
		if ( slot < 0 ) { slot = WallNext; WallNext = (WallNext + 1) % WallSlots; WallHit[slot] = new Vector4( i, before, 0f, 0f ); }
		WallHit[slot] = new Vector4( i, WallHit[slot].y, BarrierHp[i] / full, Beat );
	}
	[Message] public void RepairBarrier( int i, float amount ) { if ( i >= 0 && i < Barriers && i / RingSize < Rings() ) BarrierHp[i] = min( BarrierHp[i] + amount, BarrierMax() ); }

	[Message] public void Damage( int cell, float amount )
	{
		if ( cell < 0 || cell >= Cells || Kind[cell] == 0 ) return;
		Hp[cell] -= amount;
		if ( Time.Now - HurtAt[cell] > 0.25f ) Vol.PlayAt( BaseSounds.StructureHit + (int)(Time.Now * 7f) % BaseSounds.StructureHitCount, Isl.ToSbox( Corner( cell ) + new Vector3( Span * 0.5f, 1.2f, Span * 0.5f ) ), 0.7f, 0.9f + 0.2f * fract( Time.Now * 3.7f ), 6000f );
		HurtAt[cell] = Time.Now;
	}
	[Message] public void Repair( int cell, float amount ) { if ( cell >= 0 && cell < Cells && Kind[cell] != 0 ) Hp[cell] = min( Hp[cell] + amount, MaxHp( cell ) ); }

	public bool CanPlace( int cell )
	{
		if ( Kind[cell] != 0 || Level( cell ) >= Storeys() ) return false;
		if ( Level( cell ) > 0 ) return At( Along( cell ), Across( cell ), Level( cell ) - 1 ) != 0;
		return Beside( cell, 0 ) != 0 || Beside( cell, 1 ) != 0 || Beside( cell, 2 ) != 0 || Beside( cell, 3 ) != 0;
	}
	public bool CanRemove( int cell ) => cell != Core && Kind[cell] != 0 && OpenTop( cell ) && GunCell != cell;
	int L( int id )
	{
		var game = Scene.First<Game>();
		return game.IsValid() ? game.Tech[id] : 0;
	}
	static readonly string[] Guns = { "M2 .50 CAL", "MINIGUN", "ANTI-MATERIEL RIFLE" };
	public bool Owns( int weapon ) => weapon == 0 || (weapon == 1 && L( Tech.MinigunUnlock ) > 0) || (weapon == 2 && L( Tech.SniperUnlock ) > 0);
	float GunDamage() => (Weapon == 1 ? 11f : Weapon == 2 ? 280f : 30f) * (1f + 0.25f * L( T.M2Damage )) * (1f + 0.1f * Game.P( Perk.Gunsmith )) * (1f + Game.M( CardDeck.PrimaryDamage )) * (Game.R( Relic.RedBarrel ) ? 1f + Heat : 1f) * (Game.R( Relic.GlassCannon ) ? 2f : 1f) * Game.Rage();
	float GunRate() => (Weapon == 1 ? 12f + 20f * Spin : Weapon == 2 ? 0.9f : FireRate) * (1f + 0.15f * L( T.M2FireRate )) * (1f + Game.M( CardDeck.PrimaryRate ));
	float GunHeat() => Works.Heating() * (Weapon == 1 ? 0.017f : Weapon == 2 ? 0.22f : 0.045f) * max( 1f - 0.15f * L( T.M2Cooling ), 0.2f ) * max( 1f - Game.M( CardDeck.PrimaryCooling ), 0.25f );
	float GunSpread() => (Weapon == 1 ? 0.02f : Weapon == 2 ? 0.0005f : Spread) * max( 1f - 0.25f * L( Tech.M2Stability ), 0.1f );
	int GunPierce() => L( Tech.M2Pierce ) + L( Tech.SniperPierce ) + (Weapon == 2 ? 2 : 0) + (int)Game.M( CardDeck.PrimaryPierce );
	public float Range() => (Weapon == 1 ? -4f : Weapon == 2 ? 14f : 0f) + BaseRange + RangeByStorey * (Level( GunCell ) + 1) + 4f * L( T.M2Range ) + 2f * L( T.Floodlights ) + Game.M( CardDeck.PrimaryRange );

	void Say( int sound, int count, float loud, float pitch )
	{
		Vol.PlayAt( sound + (count > 1 ? Fired % count : 0), Camera.Main.WorldPosition, loud, pitch, 4000f );
	}

	float Lift( int id ) => Warmed == id ? Warm.x : 0f;
	float Since( int id ) => Hit == id ? Time.Now - HitAt : 9f;

	[Message] public void Boost( int path ) { Boosted = path + 1; BoostAt = Time.Now + 0.85f; }

	void Press( int what, int cell )
	{
		bool done = false;
		if ( what == Lab || what == Workshop || what == Barracks || what == Bioplant )
		{
			if ( Kind[cell] == Scaffold && Affords( what ) && (what != Bioplant || L( Tech.Bioplant ) > 0) ) { Pay( what ); Kind[cell] = what; Hp[cell] = MaxHp( cell ); Placed = Time.Now; Say( BaseSounds.Upgrade, 1, 0.8f, 1f ); done = true; }
		}
		else if ( what == Raise )
		{
			int up = cell + NX * NZ;
			if ( Level( cell ) < Levels - 1 && CanPlace( up ) && Affords( Scaffold ) )
			{
				Pay( Scaffold ); Kind[up] = Scaffold; Hp[up] = MaxHp( up );
				Selected = up; Placed = Time.Now; Say( BaseSounds.Place, BaseSounds.PlaceCount, 0.9f, 0.92f + 0.07f * Level( up ) ); Fired++; done = true;
			}
		}
		else if ( what == Mount ) { if ( Kind[cell] != 0 && GunCell != cell ) { GunCell = cell; Post[cell] = 0; Say( BaseSounds.Mount, 1, 0.9f, 1f ); done = true; } }
		else if ( what == Remove ) { if ( CanRemove( cell ) ) { var bank = Scene.First<Game>(); if ( bank.IsValid() && L( Tech.Recycling ) > 0 ) { int back = (int)(Cost( Kind[cell] == Scaffold ? Scaffold : Kind[cell] ) * 0.25f * L( Tech.Recycling )); bank.Earn( back ); var hud = Scene.First<GameHud>(); if ( hud.IsValid() && back > 0 ) hud.Fly( Corner( cell ) + new Vector3( Span * 0.5f, Storey * 0.5f, Span * 0.5f ), back ); } Razed = cell; RazedAt = Time.Now; Kind[cell] = 0; Post[cell] = 0; Selected = -1; Say( BaseSounds.Remove, 1, 0.8f, 1f ); done = true; } }
		else if ( what == Build ) { Building = !Building; ModeAt = Time.Now; Selected = -1; Say( BaseSounds.Click, 1, 0.6f, Building ? 1.1f : 0.9f ); done = true; }
		Refused = !done;
		if ( !done ) Say( BaseSounds.Deny, 1, 0.5f, 1f );
	}

	static int IconOf( int kind ) => kind == Lab ? HudKit.Lab : kind == Workshop ? HudKit.Workshop : kind == Barracks ? HudKit.Barracks : kind == Command ? HudKit.Comms : kind == Bioplant ? HudKit.Medic : HudKit.Build;

	Element Under( int piece, float wide, float tall, Color tint, float see )
	{
		bool frame = piece == HudKit.OctagonFrame, panel = piece == HudKit.Panel || piece == HudKit.Header, plate = piece == HudKit.Angled, slant = piece == HudKit.Button || piece == HudKit.Tab;
		float show = see < 0.9f ? see : 1f, x = 0f, y = 0f, dots = min( min( wide, tall ) - 10f, 256f );
		return plate || slant
			? <img class="pk-img" src={Print} uv={PrintKit.At( plate ? PrintKit.Plate : PrintKit.Button )} style={{ Left = x, Top = y, Width = wide * (plate ? PrintKit.PlateWide : PrintKit.ButtonWide), Height = tall * (plate ? PrintKit.PlateTall : PrintKit.ButtonTall), Tint = tint, Opacity = show }} />
			: panel
			? <div class="pk-wrap" style={{ Left = x, Top = y, Width = wide, Height = tall, Opacity = show }}>
				{for ( int k = 0; k < 9; k++ ) <img class="pk-img" src={Print} uv={PrintKit.Nine( k % 3, k / 3 )} style={{ Left = k % 3 == 0 ? 0f : k % 3 == 1 ? 32f : wide - 32f, Top = k / 3 == 0 ? 0f : k / 3 == 1 ? 32f : tall - 32f, Width = k % 3 == 1 ? wide - 64f : 32f, Height = k / 3 == 1 ? tall - 64f : 32f, Tint = Ui.Hex( "#f4e7c6" ) }} />}
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Corner )} style={{ Left = wide - 261f, Top = tall - 261f, Width = 256f, Height = 256f, Tint = Ui.Hex( "#14233a" ), Opacity = 0.3f }} />
			</div>
			: <img class="pk-img" src={Print} uv={PrintKit.At( frame ? PrintKit.Frame : PrintKit.Node )} style={{ Left = x, Top = y, Width = wide, Height = tall, Tint = tint, Opacity = show }} />;
	}
	Element Icon( int piece, float size, Color tint ) =>
		<img src={Kit} uv={HudKit.At( piece )} style={{ Width = size, Height = size, Tint = tint }} />;

	static readonly int[] TileWhat = { Raise, Lab, Workshop, Barracks, Bioplant, Mount, Remove };
	static readonly int[] TileIcon = { HudKit.Up, HudKit.Lab, HudKit.Workshop, HudKit.Barracks, HudKit.Medic, HudKit.Gun, HudKit.Down };
	static readonly string[] TileName = { "STOREY", "LAB", "WORKSHOP", "BARRACKS", "BIOPLANT", "MOUNT M2", "REMOVE" };
	static readonly string[] TileCap = { "E", "1", "2", "3", "H", "G", "X" };
	bool TileShown( int k, int cell ) => k == 0 ? Level( cell ) < Levels - 1 && CanPlace( cell + NX * NZ ) : k < 4 ? Kind[cell] == Scaffold : k == 4 ? Kind[cell] == Scaffold && L( Tech.Bioplant ) > 0 : k == 5 ? GunCell != cell : CanRemove( cell );

	Element Tile( int k, int cell )
	{
		int what = TileWhat[k], id = 5000 + what;
		bool hot = Hot == id, danger = k == 6;
		int price = k == 0 ? Scaffold : what;
		float come = (Time.Now - PickAt - 0.03f - k * 0.035f) / 0.24f;
		float since = Since( id );
		bool no = Refused && since < 0.22f;
		return
			<button class={hot ? "sh-tile sh-tile-hot" : "sh-tile"} style={{ TranslateY = -3f * Lift( id ) + 22f * (1f - Motion.Back( come )), Opacity = clamp( come * 3f, 0f, 1f ), TranslateX = Refused ? Motion.Shake( since ) : 0f, Scale = (1f + 0.04f * Lift( id )) * Motion.Press( since ) }} onMouseEnter={() => { Hot = id; Heard = 1; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = what; WantCell = cell; }}>
				<Under piece={HudKit.Octagon} wide={132f} tall={132f} tint={no ? Ui.Hex( "#d5402b" ) : danger ? (hot ? Ui.Hex( "#d5402b" ) : Ui.Hex( "#8f2a1c" )) : hot ? Ui.Hex( "#2c5f8a" ) : Ui.Hex( "#14233a" )} see={0.96f} />
				<Under piece={HudKit.OctagonFrame} wide={132f} tall={132f} tint={Ui.Hex( "#f6c12c" )} see={hot ? 1f : 0f} />
				<Icon piece={TileIcon[k]} size={44f} tint={Ui.Hex( "#f4e7c6" )} />
				<span class="sh-tile-text">{TileName[k]}</span>
				{k < 5 && <span class={Affords( price ) ? "sh-tile-text sh-gold" : "sh-tile-text sh-short"}>{Cost( price )}</span>}
				<div class="sh-key" style={{ Scale = Motion.Cap( since ) }}><span class="sh-key-text">{TileCap[k]}</span></div>
			</button>;
	}

	Element RelicLine( int relic ) => Game.R( relic ) ? <span class="sh-relic">{Relic.Name[relic]}</span> : <div class="sh-none" />;

	Element Card()
	{
		int cell = Selected, kind = Kind[cell];
		bool open = OpenTop( cell ), gun = GunCell == cell;
		var sentries = Scene.First<Turrets>();
		bool sentry = sentries.IsValid() && sentries.On( cell ) >= 0;
		float rise = Ui.Animate( 2, 1f, 14f ), fresh = clamp( (Time.Now - PickAt) / 0.18f, 0f, 1f ), healed = Time.Now - HealAt;
		return
			<div class="sh-card" style={{ Left = 40f, Top = 1080f - 340f * rise, Opacity = rise }}>
				<Under piece={HudKit.Panel} wide={1190f} tall={226f} tint={Ui.Hex( "#10170f" )} see={0.93f} />
				<row class="sh-head" style={{ Opacity = fresh, TranslateX = -14f * (1f - fresh) * (1f - fresh) }}>
					<Icon piece={IconOf( kind )} size={40f} tint={Ui.Hex( "#14233a" )} />
					<span class="sh-title">{Names[kind]}</span>
					<span class="sh-sub">STOREY {Level( cell ) + 1}</span>
					<div class="sh-hp" style={{ Scale = Motion.Pop( healed, 0.14f ) }}><div class="sh-hp-ghost" style={{ Width = Length.Percent( MathF.Round( Ghost * 100f ) ) }} /><div class={healed < 0.22f ? "sh-hp-fill sh-hp-heal" : Hp[cell] < MaxHp( cell ) * 0.35f ? "sh-hp-fill sh-hp-low" : "sh-hp-fill"} style={{ Width = Length.Percent( MathF.Round( clamp( Hp[cell] / max( MaxHp( cell ), 1f ), 0f, 1f ) * 100f ) ) }} /></div>
					<span class="sh-sub">{MathF.Round( max( Hp[cell], 0f ) )} / {MathF.Round( MaxHp( cell ) )}</span>
					{sentry && <span class="sh-sub sh-amber">SENTRY: STRONG VS WALKERS AND RUNNERS, WEAK VS BRUTES</span>}
					{kind == Barracks && <span class="sh-sub sh-amber">+3 SURVIVORS</span>}
					{kind == Lab && <span class="sh-sub sh-amber">RESEARCH</span>}
					{kind == Workshop && <span class="sh-sub sh-amber">+25% REPAIR</span>}
					{kind == Bioplant && <span class="sh-sub sh-amber">BLOOD TO SCRAP</span>}
					{gun && <span class="sh-sub sh-amber">M2 HERE   RANGE {MathF.Round( Range() )} M</span>}
					{!gun && open && !sentry && <span class="sh-sub">M2 REACH {MathF.Round( BaseRange + RangeByStorey * (Level( cell ) + 1) )} M</span>}
				</row>
				<row class="sh-tiles">
					{for ( int k = 0; k < 7; k++ ) if ( TileShown( k, cell ) ) <Tile k={k} cell={cell} />}
				</row>
			</div>;
	}

	Element Reticle()
	{
		float open = 40f + Kick * 26f + Heat * 18f, hit = clamp( (Time.Now - KillAt) / 0.3f, 0f, 1f ), wide = open * (1f + 0.9f * (1f - (1f - hit) * (1f - hit))), round = open + 20f;
		float full = Jammed ? clamp( (Heat - 0.25f) / 0.75f, 0f, 1f ) : Heat;
		int lit = (int)MathF.Round( full * 24f );
		bool hot = Jammed || (Heat > 0.72f && fract( Time.Now * 5f ) < 0.5f);
		var tint = Jammed ? Ui.Hex( "#d5402b" ) : InRange ? Ui.Hex( "#f4e7c6" ) : Ui.Hex( "#7a8490" );
		return
			<div class="sh-reticle" style={{ Left = Cursor.x, Top = Cursor.y }}>
				<img class="sh-under" src={Kit} uv={HudKit.At( HudKit.Ring )} style={{ Left = -open - 3f, Top = -open - 3f, Width = open * 2f + 6f, Height = open * 2f + 6f, Tint = Ui.Hex( "#14233a" ), Opacity = 0.9f }} />
				<img class="sh-under" src={Kit} uv={HudKit.At( HudKit.Ring )} style={{ Left = -open, Top = -open, Width = open * 2f, Height = open * 2f, Tint = tint }} />
				<img class="sh-under" src={Kit} uv={HudKit.At( HudKit.Ring )} style={{ Left = -wide, Top = -wide, Width = wide * 2f, Height = wide * 2f, Tint = Ui.Hex( "#f6c12c" ), Opacity = hit < 1f ? 1f - hit : 0f }} />
				{for ( int k = 0; k < 24; k++ ) if ( Heat > 0.01f ) <div class={k < lit ? (hot ? "sh-pip sh-pip-hot" : "sh-pip sh-pip-on") : "sh-pip"} style={{ Left = sin( k * 0.2617994f ) * round - 4.5f, Top = -cos( k * 0.2617994f ) * round - 4.5f }} />}
				<div class="sh-dot" style={{ Opacity = InRange ? 1f : 0.5f, Scale = Motion.Pop( Time.Now - KillAt, 1.2f ) }} />
			</div>;
	}

	Element Hud()
	{
		bool modeHot = Hot == 5000 + Build;
		float now = Time.Now, jam = now - JamAt, cool = clamp( (now - CoolAt) / 0.45f, 0f, 1f ), turn = clamp( (now - ModeAt) / 0.2f, 0f, 1f ), slid = 1f - (1f - turn) * (1f - turn);
		bool near = !Jammed && Heat > 0.72f, blink = near && fract( now * 5f ) < 0.5f;
		return
			<div class="sh-hud">
				<div class="sh-gun" style={{ TranslateX = Motion.Shake( jam ), Scale = Boosted == 1 ? Motion.Pop( now - BoostAt, 0.16f ) : 1f }}>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Plate )} style={{ Left = -10f, Top = 14f, Width = 250f * PrintKit.PlateWide, Height = 132f * PrintKit.PlateTall, Tint = Ui.Hex( "#d5402b" ) }} />
					<Under piece={HudKit.Angled} wide={500f} tall={132f} tint={jam >= 0f && jam < 0.16f ? Ui.Hex( "#f09a86" ) : Ui.Hex( "#f4e7c6" )} see={0.9f} />
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Slashes )} style={{ Left = 10f + 360f * cool, Top = 22f, Width = 160f, Height = 88f, Tint = Ui.Hex( "#fffaf0" ), Opacity = 0.85f * sin( cool * 3.14159f ) }} />
					<img src={Kit} uv={HudKit.At( HudKit.MachineGun )} style={{ Width = 168f, Height = 84f, Tint = Jammed ? Ui.Hex( "#d5402b" ) : Ui.Hex( "#14233a" ) }} />
					<div class="sh-gun-text">
						<span class="sh-title">{Guns[Weapon]}</span>
						<row class="sh-gun-row">
							<Icon piece={HudKit.Range} size={24f} tint={Ui.Hex( "#14233a" )} />
							<span class="sh-num sh-red" style={{ Scale = Motion.Pop( now - ReachAt, 0.4f ) }}>{MathF.Round( Range() )} M</span>
							<span class="sh-sub">STOREY {Level( GunCell ) + 1}</span>
							{(Owns( 1 ) || Owns( 2 )) && <div class="sh-key sh-key-gun"><span class="sh-key-text">Q</span></div>}
						</row>
						<div class="sh-heat" style={{ Scale = near ? 1f + 0.05f * abs( sin( now * 15.7f ) ) : 1f }}><div class={Jammed || blink ? "sh-heat-fill sh-heat-hot" : "sh-heat-fill"} style={{ Width = Length.Percent( MathF.Round( Heat * 100f ) ) }} /></div>
					</div>
				</div>
				<button class={modeHot ? "sh-mode sh-mode-hot" : "sh-mode"} style={{ TranslateY = -3f * Lift( 5000 + Build ), Scale = (1f + 0.03f * Lift( 5000 + Build )) * Motion.Press( Since( 5000 + Build ) ) * (Boosted >= 2 && Boosted <= 4 ? Motion.Pop( now - BoostAt, 0.25f ) : 1f) }} onMouseEnter={() => { Hot = 5000 + Build; Heard = 1; }} onMouseLeave={() => { if ( Hot == 5000 + Build ) Hot = 0; }} onClick={() => { Want = Build; WantCell = 0; }}>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = -6f * Lift( 5000 + Build ), Top = 6f * Lift( 5000 + Build ), Width = 214f * PrintKit.ButtonWide, Height = 58f * PrintKit.ButtonTall, Tint = Ui.Hex( "#d5402b" ), Opacity = clamp( Lift( 5000 + Build ), 0f, 1f ) }} />
					<Under piece={HudKit.Button} wide={214f} tall={58f} tint={Building ? Ui.Hex( "#f6c12c" ) : modeHot ? Ui.Hex( "#2c5f8a" ) : Ui.Hex( "#14233a" )} see={0.96f} />
					<div class="sh-mode-turn" style={{ TranslateY = (Building ? 22f : -22f) * (1f - slid), Opacity = slid }}><Icon piece={Building ? HudKit.Build : HudKit.Gun} size={30f} tint={Building ? Ui.Hex( "#14233a" ) : Ui.Hex( "#f4e7c6" )} /></div>
					<span class={Building ? "sh-mode-text sh-dark" : "sh-mode-text"} style={{ TranslateY = (Building ? 22f : -22f) * (1f - slid), Opacity = slid }}>{Building ? "BUILD" : "DEFEND"}</span>
				</button>
				{Building && Selected >= 0 && Kind[Selected] != 0 && <Card />}
				{Building && HoverCell >= 0 && Slot[HoverCell] == 1 &&
					<div class="sh-price" style={{ Left = Cursor.x + 26f, Top = Cursor.y + 18f }}>
						<Icon piece={HudKit.Build} size={22f} tint={Affords( Scaffold ) ? Ui.Hex( "#14233a" ) : Ui.Hex( "#d5402b" )} />
						<span class={Affords( Scaffold ) ? "sh-price-text" : "sh-price-text sh-price-short"}>{Cost( Scaffold )}</span>
					</div>}
				{!Building && <Reticle />}
				<div class="sh-relics">{for ( int r = 0; r < Relic.Count; r++ ) <RelicLine relic={r} />}</div>
			</div>;
	}

	void Fire( float now )
	{
		var from = GunAt() + AimDir * 0.9f;
		uint seed = (uint)(Fired * 7919 + 17);
		var side = normalize( cross( AimDir, new Vector3( 0f, 1f, 0f ) ) );
		var up = cross( side, AimDir );
		float wander = GunSpread() * (1f + 2.5f * Heat * Heat) + (Weapon == 2 ? 0f : 0.004f * Heat);
		var dir = normalize( AimDir + side * ((Random.Float( seed ) - 0.5f) * 2f * wander) + up * ((Random.Float( seed + 1u ) - 0.5f) * 2f * wander) );
		float reach = Range();
		var low = new Vector3( -8.3f, -1f, -8.3f ); var high = new Vector3( 8.3f, 40f, 8.3f );
		var out3 = max( (low - from) / dir, (high - from) / dir );
		float clear = clamp( min( out3.x, min( out3.y, out3.z ) ) + 0.05f, 1.2f, reach - 0.5f );
		var hit = Scene.Trace( Isl.ToSbox( from + dir * clear ), Isl.DirToSbox( dir ), (reach - clear) / Isl.Inch );
		var to = hit.Hit ? Isl.FromSbox( hit.Position ) : from + dir * reach;
		float landed = hit.Hit ? 1f : 0f, damage = GunDamage() * (Random.Float( seed + 5u ) < Game.M( CardDeck.PrimaryCrit ) ? 2f : 1f);
		var horde = Scene.First<Horde>();
		if ( horde.IsValid() )
		{
			var drop = Scene.First<Events>();
			float crate = drop.IsValid() ? drop.Ray( from, dir, reach ) : -1f;
			int struck = horde.Struck( from, dir, crate > 0f ? crate : reach );
			if ( struck < 0 && crate > 0f ) { to = from + dir * crate; landed = 1f; drop.Shoot( damage ); }
			if ( struck >= 0 && dot( horde.Chest( struck ) - from, dir ) > (to - from).Length + 1.2f ) struck = -1;
			if ( struck >= 0 )
			{
				to = horde.Chest( struck ); landed = 2f;
				horde.Hurt( struck, damage, from );
				if ( Random.Float( seed + 7u ) < Game.M( CardDeck.FlakRounds ) ) horde.Blast( to, 1.7f, damage * 0.6f );
				var on = to;
				float through = damage;
				for ( int more = 0; more < 8 && more < GunPierce(); more++ )
				{
					float left = reach - dot( on - from, dir ) - 0.9f;
					int next = left > 0f ? horde.Struck( on + dir * 0.9f, dir, left ) : -1;
					if ( next < 0 ) break;
					through *= 0.7f; on = horde.Chest( next );
					horde.Hurt( next, through, from );
					to = on;
				}
			}
			if ( landed > 0f && L( T.M2Explosive ) > 0 ) horde.Blast( to, 0.5f + 0.5f * L( T.M2Explosive ), damage * 0.4f );
			if ( Game.R( Relic.Thunderclap ) && Fired % 20 == 19 )
			{
				horde.Blast( to, 5f, 150f );
				var clap = Scene.First<Ordnance>();
				if ( clap.IsValid() ) clap.Explode( to, 5f );
			}
		}
		var bend = (from + to) * 0.5f;
		float path = (to - from).Length;
		if ( landed < 0.5f )
		{
			var flat = normalize( new Vector3( dir.x, 0f, dir.z ) );
			float ground = sqrt( max( reach * reach - from.y * from.y, 1f ) );
			var fall = new Vector3( from.x, 0f, from.z ) + flat * ground;
			bend = from + dir * (reach * 0.62f); to = fall; landed = 1f;
			path = (bend - from).Length + (to - bend).Length;
		}
		int slot = Fired % Shots;
		ShotBend[slot] = new Vector4( bend, max( path, 0.5f ) );
		ShotFrom[slot] = from; ShotTo[slot] = new Vector4( to, landed ); ShotAt[slot] = now; ShotHeard[slot] = 0; ShotGun[slot] = Weapon;
		Fired++;
		Kick = 1f; Shake = min( Shake + 0.35f, 1f );
		Heat = min( Heat + GunHeat(), 1f );
		if ( Heat >= 1f )
		{
			Jammed = true; JamAt = Time.Now; Say( BaseSounds.Overheat, 1, 1f, 1f );
			var swarm = Scene.First<Horde>();
			var blasts = Scene.First<Ordnance>();
			if ( Game.M( CardDeck.Meltdown ) > 0f && swarm.IsValid() ) { swarm.Blast( AimPoint, 4.5f, 220f * Game.M( CardDeck.Meltdown ) ); if ( blasts.IsValid() ) blasts.Explode( AimPoint, 4.5f ); }
		}
		Vol.PlayAt( BaseSounds.Shot + Fired % BaseSounds.ShotCount, Isl.ToSbox( from ), Weapon == 1 ? 0.55f : 1f, (Weapon == 1 ? 1.5f : Weapon == 2 ? 0.62f : 0.94f) + 0.12f * Random.Float( seed + 2u ), 9000f );
		if ( Weapon == 2 ) { Kick = 2.2f; Shake = 1f; }
	}

	protected override void OnUpdate()
	{
		float now = Time.Now, dt = min( Time.Delta, 0.05f );
		var rules = Scene.First<Game>();
		if ( rules.IsValid() && rules.Restarts != Restarted ) { Restarted = rules.Restarts; Started = false; }
		if ( !Started )
		{
			for ( int cell = 0; cell < Cells; cell++ ) { Kind[cell] = 0; Post[cell] = 0; Hp[cell] = 0f; HurtAt[cell] = 0f; }
			Heat = 0f; Jammed = false; Fired = 0; RingsUp = 0;
			for ( int i = 0; i < Barriers; i++ ) BarrierHp[i] = 0f;
			Started = true; Selected = -1; HoverCell = -1; HoverWho = -1; Asked = -1; PeekCell = -1; GunCell = Core; Building = true; JamAt = -10f; CoolAt = -10f; ReachAt = -10f; ModeAt = -10f; HealAt = -10f; RazedAt = -10f; KillAt = -10f; BoostAt = -10f; Carded = -2; AimDir = new Vector3( 1f, 0f, 0f ); Placed = -10f;
			for ( int i = 0; i < Shots; i++ ) { ShotAt[i] = -100f; ShotHeard[i] = 1; }
			Kind[Core] = Command;
			if ( Preset >= 1 ) { Kind[Index( 1, 0, 0 )] = Workshop; Kind[Index( 1, 2, 0 )] = Lab; Kind[Index( 1, 1, 1 )] = Scaffold; GunCell = Index( 1, 1, 1 ); Post[Index( 1, 0, 0 )] = 1; }
			if ( Preset >= 2 ) { Kind[Index( 1, 1, 2 )] = Scaffold; GunCell = Index( 1, 1, 2 ); Kind[Index( 2, 1, 0 )] = Barracks; Selected = Index( 1, 0, 0 ); }
			if ( Preset >= 3 ) { Selected = -1; Building = false; }
			if ( Pick > 0 ) Selected = Pick;
			for ( int cell = 0; cell < Cells; cell++ ) if ( Kind[cell] != 0 ) Hp[cell] = MaxHp( cell );
		}
		for ( int cell = Cells - 1; cell >= 0; cell-- )
		{
			if ( Kind[cell] != 0 && Hp[cell] > 0f ) Hp[cell] = min( Hp[cell] + MaxHp( cell ) * (0.005f * L( Tech.SelfRepair ) + Game.M( CardDeck.SelfRepair )) * dt, MaxHp( cell ) );
			if ( Kind[cell] == 0 || Hp[cell] > 0f ) continue;
			for ( int l = Level( cell ); l < Levels; l++ ) { int up = Index( Along( cell ), Across( cell ), l ); Kind[up] = 0; Post[up] = 0; if ( GunCell == up ) GunCell = Core; if ( Selected == up ) Selected = -1; }
			Say( BaseSounds.StructureBreak, 1, 1f, 1f );
			if ( Game.R( Relic.DeadMansSwitch ) )
			{
				var middle = Corner( cell ) + new Vector3( Span * 0.5f, 1f, Span * 0.5f );
				var mob = Scene.First<Horde>(); var bang = Scene.First<Ordnance>();
				if ( mob.IsValid() ) mob.Blast( middle, 8f, 600f );
				if ( bang.IsValid() ) bang.Explode( middle, 8f );
			}
			Shake = 1f;
			var game = Scene.First<Game>();
			if ( cell == Core && game.IsValid() && game.Phase != Game.Lost ) game.SetPhase( Game.Lost );
		}
		for ( int ring = 0; ring < MaxRings && RingsUp < Rings(); ring++ ) { for ( int i = 0; i < RingSize; i++ ) BarrierHp[RingsUp * RingSize + i] = BarrierMax(); RingsUp++; Say( BaseSounds.Place, BaseSounds.PlaceCount, 1f, 0.8f ); }
		if ( Want != 0 ) { Hit = 5000 + Want; HitAt = now; Press( Want, WantCell ); Want = 0; }
		Over = rules.IsValid() && rules.Phase == Game.Lost;
		if ( Game.R( Relic.IronCurtain ) ) for ( int i = 0; i < Barriers; i++ ) if ( i / RingSize < Rings() ) BarrierHp[i] = min( BarrierHp[i] + BarrierMax() * 0.02f * dt, BarrierMax() );
		if ( rules.IsValid() && rules.Phase != WasPhase )
		{
			if ( rules.Phase == Game.Fighting ) WaveBegan = now;
			if ( WasPhase == Game.Fighting && rules.Phase == Game.Building && Game.R( Relic.Payday ) && HurtAt[Core] < WaveBegan ) rules.Earn( 100 + 10 * rules.Wave );
			WasPhase = rules.Phase;
		}
		if ( Hot != 0 && Hot != Warmed ) { Warmed = Hot; Warm = Vector2.Zero; }
		Warm = Motion.Spring( Warm, Hot != 0 && Hot == Warmed ? 1f : 0f, dt );
		if ( Selected != Carded )
		{
			Carded = Selected; PickAt = now;
			Ghost = Selected >= 0 ? clamp( Hp[Selected] / max( MaxHp( Selected ), 1f ), 0f, 1f ) : 0f; HpWas = Ghost;
		}
		if ( Selected >= 0 )
		{
			float part = clamp( Hp[Selected] / max( MaxHp( Selected ), 1f ), 0f, 1f );
			if ( part > HpWas + 0.002f ) HealAt = now;
			HpWas = part; Ghost = max( part, Ghost - dt * 0.4f );
		}
		var herd = Scene.First<Horde>();
		if ( herd.IsValid() && herd.Deaths != Dead ) { if ( herd.Deaths > Dead ) KillAt = now; Dead = herd.Deaths; }
		if ( !Jammed && Heat > 0.72f && now - WarnAt > 0.2f ) { WarnAt = now; Say( BaseSounds.Tally, 1, 0.35f, 0.8f + Heat * 0.5f ); }
		Beat = now;
		float reach = MathF.Round( Range() );
		if ( reach != Reach ) { if ( Reach != 0f ) ReachAt = now; Reach = reach; }
		Grid = Building ? min( Grid + dt / 0.5f, 1f ) : max( Grid - dt / 0.22f, 0f );
		if ( Heard != 0 ) { Heard = 0; Say( BaseSounds.Hover, 1, 0.25f, 1f ); }
		Kick = max( Kick - dt * 9f, 0f );
		Shake = max( Shake - dt * 5f, 0f );
		Cooldown = max( Cooldown - dt, 0f );
		for ( int cell = 0; cell < Cells; cell++ ) Slot[cell] = Kind[cell] != 0 ? 2 : (Building || Grid > 0f) && CanPlace( cell ) ? 1 : 0;

		// what the shots light: the muzzle while it flashes, the last hits as they land
		FlashCount = 0;
		int last = (Fired + Shots - 1) % Shots;
		if ( Fired > 0 && now - ShotAt[last] < 0.07f )
		{
			float left = 1f - (now - ShotAt[last]) / 0.07f;
			FlashAt[FlashCount] = new Vector4( ShotFrom[last] + new Vector3( 0f, 0.25f, 0f ), 11f ); FlashTint[FlashCount] = new Vector4( 1f, 0.72f, 0.36f, 7f * left ); FlashCount++;
		}
		for ( int i = 0; i < Shots; i++ )
		{
			var to = ShotTo[i];
			var end = new Vector3( to.x, to.y, to.z );
			float lands = ShotAt[i] + ShotBend[i].w / Fly( BulletSpeed, ShotGun[i] ), since = now - lands;
			if ( to.w < 0.5f || since < 0f ) continue;
			if ( ShotHeard[i] == 0 )
			{
				ShotHeard[i] = 1;
				bool wood = end.y > 0.35f;
				if ( to.w > 1.5f ) Vol.PlayAt( BaseSounds.ImpactFlesh + i % BaseSounds.ImpactFleshCount, Isl.ToSbox( end ), 0.8f, 0.9f + 0.2f * Random.Float( (uint)(i * 31 + Fired) ), 7000f );
				else Vol.PlayAt( wood ? BaseSounds.ImpactWood + i % BaseSounds.ImpactWoodCount : BaseSounds.ImpactDirt + i % BaseSounds.ImpactDirtCount, Isl.ToSbox( end ), 0.8f, 0.9f + 0.2f * Random.Float( (uint)(i * 31 + Fired) ), 7000f );
			}
			if ( since < 0.09f && FlashCount < Flashes )
			{
				FlashAt[FlashCount] = new Vector4( end + new Vector3( 0f, 0.3f, 0f ), 5f ); FlashTint[FlashCount] = new Vector4( 1f, 0.6f, 0.25f, 3.5f * (1f - since / 0.09f) ); FlashCount++;
			}
		}

		var fx = Scene.First<SyntyEffects>();
		var tree = Scene.First<TechTree>();
		var ranks = Scene.First<RankTree>();
		var deal = Scene.First<Cards>();
		if ( (deal.IsValid() && deal.Pending) || (fx.IsValid() && fx.Open) || (tree.IsValid() && tree.Open) || (ranks.IsValid() && ranks.Open) || (rules.IsValid() && rules.Phase == Game.Lost) ) { HoverCell = -1; PeekCell = -1; return; }
		if ( sgKeyPressed( 66 ) > 0.5f ) { Want = Build; WantCell = 0; }
		if ( sgKeyPressed( 81 ) > 0.5f )
		{
			for ( int step = 1; step <= 2; step++ ) { int next = (Weapon + step) % 3; if ( Owns( next ) ) { Weapon = next; Heat = 0f; Jammed = false; Spin = 0f; Say( BaseSounds.Mount, 1, 0.8f, 1f + 0.15f * next ); break; } }
		}
		if ( !Owns( Weapon ) ) Weapon = 0;

		Ui.Begin();
		var mouse = Mouse(); var view = View(); int pointer = Pointer(); bool covered = Covered();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		Cursor = view.y > 1f ? mouse * (1080f / view.y) : new Vector2( -500f, -500f );
		if ( Gsx.Begin() ) Gsx.Mount( Hud() );
		Ui.End();

		if ( !covered ) Hot = 0;
		bool pointing = (pointer & 1) == 0 && (pointer & 2) != 0 && view.x > 2f && !covered && Hot == 0;
		var eye = Isl.FromSbox( Camera.Main.WorldPosition );
		var rot = Camera.Main.WorldRotation;
		float tanHalf = MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ), aspect = view.x / max( view.y, 1f );
		var ray = normalize( Isl.DirFromSbox( rot.Forward ).Normal + Isl.DirFromSbox( rot.Right ).Normal * ((mouse.x / max( view.x, 1f ) * 2f - 1f) * tanHalf * aspect) + Isl.DirFromSbox( rot.Up ).Normal * ((1f - mouse.y / max( view.y, 1f ) * 2f) * tanHalf) );

		int was = HoverCell, wasFace = HoverFace;
		HoverCell = -1; HoverFace = 0; HoverWho = -1;
		if ( Building && pointing )
		{
			float nearest = 1e9f;
			for ( int cell = 0; cell < Cells; cell++ )
			{
				if ( Kind[cell] == 0 ) continue;
				var low = Corner( cell );
				var a = (low - eye) / ray; var b = (low + new Vector3( Span, Storey, Span ) - eye) / ray;
				var lo = min( a, b ); var hi = max( a, b );
				float enter = max( lo.x, max( lo.y, lo.z ) ), leave = min( hi.x, min( hi.y, hi.z ) );
				if ( enter > leave || leave < 0f || enter > nearest ) continue;
				nearest = enter; HoverCell = cell; HoverFace = lo.y >= max( lo.x, lo.z ) ? 1 : 2;
			}
			if ( ray.y < -1e-3f && -eye.y / ray.y < nearest )
			{
				var ground = eye + ray * (-eye.y / ray.y);
				int i = (int)floor( (ground.x + 7.5f) / Span ), k = (int)floor( (ground.z + 7.5f) / Span );
				if ( i >= 0 && k >= 0 && i < NX && k < NZ && Slot[Index( i, k, 0 )] == 1 ) { HoverCell = Index( i, k, 0 ); HoverFace = 0; nearest = -eye.y / ray.y; }
			}
			var squad = Scene.First<Squad>();
			if ( squad.IsValid() )
			{
				float close = 0.4f;
				for ( int who = 0; who < Squad.Max; who++ )
				{
					if ( squad.Kind[who] == 0 || Kind[squad.Cell[who]] == 0 ) continue;
					var feet = new Vector3( squad.At[who].x, squad.At[who].y, squad.At[who].z );
					var body = Closest( eye, ray, feet + new Vector3( 0f, 0.2f, 0f ), feet + new Vector3( 0f, 1.6f, 0f ) );
					if ( body.x > close || body.y > nearest + 1.5f ) continue;
					close = body.x; HoverWho = who;
				}
				if ( HoverWho >= 0 ) { HoverCell = squad.Cell[HoverWho]; HoverFace = 1; }
			}
		}
		if ( HoverFace != wasFace ) Dwell = 0f;
		if ( HoverCell != was || HoverFace != wasFace ) HoverAt = now;
		if ( HoverCell != was ) { Dwell = 0f; if ( HoverCell >= 0 ) Say( BaseSounds.Hover, 1, Slot[HoverCell] == 1 ? 0.3f : 0.18f, Slot[HoverCell] == 1 ? 1.25f : 1f ); }
		Dwell += dt;
		PeekCell = Peek >= 0 ? Peek : HoverCell >= 0 && HoverFace == 2 && Kind[HoverCell] >= Lab && Dwell > 0.45f ? HoverCell : -1;

		if ( Building )
		{
			if ( pointing && sgKeyPressed( Keys.MouseLeft ) > 0.5f )
			{
				if ( HoverCell < 0 ) Selected = -1;
				else if ( Slot[HoverCell] == 1 && !Affords( Scaffold ) ) Say( BaseSounds.Deny, 1, 0.5f, 1f );
				else if ( Slot[HoverCell] == 1 ) { Pay( Scaffold ); Kind[HoverCell] = Scaffold; Hp[HoverCell] = MaxHp( HoverCell ); Selected = HoverCell; Placed = now; Say( BaseSounds.Place, BaseSounds.PlaceCount, 0.9f, 0.92f + 0.07f * Level( HoverCell ) ); Fired++; }
				else if ( HoverWho >= 0 ) { Selected = HoverCell; Asked = HoverWho; AskedAt = now; Say( BaseSounds.Select, 1, 0.6f, 1f ); }
				else { Selected = Selected == HoverCell ? -1 : HoverCell; Say( BaseSounds.Click, 1, 0.5f, 1f ); }
			}
			if ( pointing && sgKeyPressed( Keys.MouseRight ) > 0.5f && HoverCell >= 0 && Slot[HoverCell] == 2 ) { Want = Remove; WantCell = HoverCell; }
			if ( Selected >= 0 && Kind[Selected] != 0 )
			{
				if ( sgKeyPressed( 69 ) > 0.5f ) { Want = Raise; WantCell = Selected; }
				else if ( Kind[Selected] == Scaffold && sgKeyPressed( 49 ) > 0.5f ) { Want = Lab; WantCell = Selected; }
				else if ( Kind[Selected] == Scaffold && sgKeyPressed( 50 ) > 0.5f ) { Want = Workshop; WantCell = Selected; }
				else if ( Kind[Selected] == Scaffold && sgKeyPressed( 51 ) > 0.5f ) { Want = Barracks; WantCell = Selected; }
				else if ( Kind[Selected] == Scaffold && sgKeyPressed( 72 ) > 0.5f ) { Want = Bioplant; WantCell = Selected; }
				else if ( sgKeyPressed( 71 ) > 0.5f ) { Want = Mount; WantCell = Selected; }
				else if ( sgKeyPressed( 88 ) > 0.5f ) { Want = Remove; WantCell = Selected; }
			}
			Heat = max( Heat - dt * 0.5f, 0f );
			if ( Jammed && Heat < 0.25f ) { Jammed = false; CoolAt = Time.Now; Say( BaseSounds.Cooled, 1, 0.8f, 1f ); }
			return;
		}

		// defending: the gun follows the pointer and fires while the button is held
		var seen = Scene.Trace( Isl.ToSbox( eye ), Isl.DirToSbox( ray ), 400f / Isl.Inch );
		var target = seen.Hit ? Isl.FromSbox( seen.Position ) : eye + ray * (abs( ray.y ) > 1e-3f ? max( -eye.y / ray.y, 1f ) : 60f);
		var pack = Scene.First<Horde>();
		if ( pack.IsValid() )
		{
			int marked = pack.Struck( eye, ray, 400f );
			if ( marked < 0 ) marked = pack.Nearest( target, 1.4f );
			if ( marked >= 0 ) target = pack.Chest( marked );
			else if ( Weapon == 2 ) target.y += 1.1f;
		}
		var gun = GunAt();
		var want = target - gun;
		float far = want.Length;
		InRange = far <= Range();
		AimPoint = target;
		if ( far > 0.5f ) AimDir = normalize( mix( AimDir, want / far, 1f - exp( -16f * dt ) ) );
		bool trigger = pointing && sgKeyDown( Keys.MouseLeft );
		Spin = clamp( Spin + (trigger && !Jammed ? dt / 0.9f : -dt / 0.5f), 0f, 1f );
		if ( trigger && !Jammed && Cooldown <= 0f )
		{
			int rounds = Game.R( Relic.TwinLink ) ? 2 : 1;
			for ( int round = 0; round < rounds; round++ ) Fire( now );
			Cooldown = 1f / GunRate();
		}
		if ( !trigger || Jammed ) Heat = max( Heat - dt * (Jammed ? 0.38f : 0.6f) * (1f + Game.M( CardDeck.HeatSinks )), 0f );
		if ( Jammed && Heat < 0.25f ) { Jammed = false; CoolAt = Time.Now; Say( BaseSounds.Cooled, 1, 0.8f, 1f ); }
	}

	static Vector2 Closest( Vector3 eye, Vector3 rd, Vector3 a, Vector3 b )
	{
		var u = b - a; var w = eye - a;
		float bb = dot( rd, u ), c = dot( u, u ), d = dot( rd, w ), e = dot( u, w ), den = c - bb * bb;
		float s = den < 1e-6f ? 0f : clamp( (e - bb * d) / den, 0f, 1f );
		float t = max( bb * s * c > -1e9f ? bb * s - d : 0f, 0f );
		return new Vector2( length( eye + rd * t - (a + u * s) ), t );
	}

	static float BoxLines( Vector3 eye, Vector3 rd, Vector3 low, Vector3 size, float depth, float thick )
	{
		var a = (low - eye) / rd; var b = (low + size - eye) / rd;
		var lo = min( a, b ); var hi = max( a, b );
		float enter = max( lo.x, max( lo.y, lo.z ) ), leave = min( hi.x, min( hi.y, hi.z ) );
		if ( enter > leave || leave < 0f ) return 0f;
		float lines = 0f;
		for ( int pass = 0; pass < 2; pass++ )
		{
			float t = pass == 0 ? enter : leave;
			if ( t < 0f || t > depth ) continue;
			var q = (eye + rd * t - low) / size;
			var edge = min( q, new Vector3( 1f, 1f, 1f ) - q ) * size;
			float least = min( edge.x, min( edge.y, edge.z ) ), most = max( edge.x, max( edge.y, edge.z ) );
			float middle = edge.x + edge.y + edge.z - least - most;
			float w = thick * (0.6f + t * 0.012f);
			lines = max( lines, (1f - smoothstep( w * 0.5f, w, middle )) * (pass == 0 ? 1f : 0.35f) );
		}
		return lines;
	}

	static float BoxFill( Vector3 eye, Vector3 rd, Vector3 low, Vector3 size, float depth )
	{
		var a = (low - eye) / rd; var b = (low + size - eye) / rd;
		var lo = min( a, b ); var hi = max( a, b );
		float enter = max( lo.x, max( lo.y, lo.z ) ), leave = min( hi.x, min( hi.y, hi.z ) );
		if ( enter > leave || leave < 0f ) return 0f;
		return clamp( (min( leave, depth ) - enter) / 8f, 0f, 1f );
	}

	[Draw( After = Stage.Lighting )]
	Color Overlay( in ScreenPixel px )
	{
		if ( !Started || (Scene.First<Menu>().IsValid() && Scene.First<Menu>().Up) ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		var p = eye + rd * depth;
		var col = px.Color.Rgb;
		float now = Time.Now;
		var gun = GunAt();

		// where the gun reaches, on the ground
		if ( depth < 1e5f && p.y < 0.25f )
		{
			var d = new Vector2( p.x - gun.x, p.z - gun.z );
			float far = d.Length, range = sqrt( max( Range() * Range() - gun.y * gun.y, 1f ) );
			float line = 1f - smoothstep( 0.05f, 0.22f, abs( far - range ) );
			float dash = step( 0.45f, fract( atan( d.y, d.x ) * range / 3f + now * 0.15f ) );
			float lit = line * (0.25f + 0.75f * dash) * (Building ? 0.3f : 0.55f);
			col += new Vector3( 0.96f, 0.9f, 0.72f ) * lit;
			// what the shots left on it
			for ( int i = 0; i < Shots; i++ )
			{
				var to = ShotTo[i];
				if ( to.w < 0.5f || to.y > 0.35f ) continue;
				float lands = ShotAt[i] + ShotBend[i].w / Fly( BulletSpeed, ShotGun[i] );
				if ( now < lands ) continue;
				float r = length( new Vector2( p.x - to.x, p.z - to.z ) );
				col *= 1f - 0.55f * (1f - smoothstep( 0.08f, 0.42f, r )) * (1f - smoothstep( 6f, 14f, now - lands ));
			}
		}

		// a cell that has been hurt: it flashes when struck and smoulders red the worse it is
		for ( int cell = 0; cell < Cells; cell++ )
		{
			if ( Kind[cell] == 0 ) continue;
			float worn = 1f - clamp( Hp[cell] / max( MaxHp( cell ), 1f ), 0f, 1f ), struck = max( 1f - (now - HurtAt[cell]) / 0.3f, 0f );
			if ( worn < 0.02f && struck <= 0f ) continue;
			var low = Corner( cell ); var size = new Vector3( Span, Storey, Span );
			var inside = (p - low) / size;
			if ( depth > 1e5f || inside.x < -0.03f || inside.y < -0.01f || inside.z < -0.03f || inside.x > 1.03f || inside.y > 1.06f || inside.z > 1.03f ) continue;
			float ember = worn * worn * (0.35f + 0.25f * sin( now * (3f + 6f * worn) + cell ));
			col += new Vector3( 1f, 0.16f, 0.06f ) * (ember * 0.5f + struck * 0.9f) * (0.25f + dot( col, new Vector3( 0.4f, 0.4f, 0.4f ) ));
		}

		// the build grid: where a cell can go, the cell pointed at, the cell chosen
		if ( (Building || Grid > 0f) && !Over )
		{
			var size = new Vector3( Span, Storey, Span );
			float pulse = 0.75f + 0.25f * sin( now * 5f );
			for ( int cell = 0; cell < Cells; cell++ )
			{
				int slot = Slot[cell];
				bool hover = cell == HoverCell, chosen = cell == Selected;
				if ( slot == 0 || (slot == 2 && !hover && !chosen) ) continue;
				var low = Corner( cell );
				float show = clamp( Grid * 7f - (abs( Along( cell ) - Along( Core ) ) + abs( Across( cell ) - Across( Core ) ) + Level( cell )) * 1.2f, 0f, 1f ) * (hover && !chosen ? 0.25f + 0.75f * clamp( (now - HoverAt) / 0.14f, 0f, 1f ) : 1f);
				if ( slot == 1 )
				{
					bool next = Selected >= 0 && cell == Selected + NX * NZ && Hot == 5000 + Raise;
					if ( Level( cell ) > 0 && !next ) continue;
					var tint = hover || next ? new Vector3( 1f, 0.8f, 0.25f ) : new Vector3( 0.75f, 0.7f, 0.56f );
					if ( hover || next )
					{
						col += tint * BoxLines( eye, rd, low + new Vector3( 0.06f, 0.02f, 0.06f ), size - new Vector3( 0.12f, 0.04f, 0.12f ), depth, 0.11f ) * 1.5f * pulse * show;
						col += tint * BoxFill( eye, rd, low, size, depth ) * 0.16f * pulse * show;
					}
					else col += tint * BoxLines( eye, rd, low + new Vector3( 0.3f, 0f, 0.3f ), new Vector3( Span - 0.6f, 0.06f, Span - 0.6f ), depth + 0.3f, 0.09f ) * 0.45f * show;
				}
				else
				{
					var tint = chosen ? new Vector3( 1f, 0.76f, 0.2f ) : new Vector3( 0.96f, 0.9f, 0.78f );
					bool deck = OpenTop( cell ) && (chosen || HoverFace == 1);
					float lines = BoxLines( eye, rd, low - new Vector3( 0.05f, 0f, 0.05f ), size + new Vector3( 0.1f, 0.12f, 0.1f ), depth + 0.4f, chosen ? 0.1f : 0.06f );
					col += tint * lines * (chosen ? 1.3f : deck ? 0.25f : 0.6f) * show;
					if ( deck ) col += tint * BoxLines( eye, rd, low + new Vector3( 0.3f, Storey + 0.04f, 0.3f ), new Vector3( Span - 0.6f, 0.06f, Span - 0.6f ), depth + 0.7f, 0.13f ) * (chosen ? 1.2f : 0.9f * pulse) * show;
				}
			}
			// a cell just placed flares once
			float flare = 1f - clamp( (now - Placed) / 0.35f, 0f, 1f );
			float spread = clamp( (now - Placed) / 0.5f, 0f, 1f ), wide = 2.2f * (1f - (1f - spread) * (1f - spread));
			if ( spread < 1f && Selected >= 0 ) col += new Vector3( 1f, 0.8f, 0.3f ) * BoxLines( eye, rd, Corner( Selected ) - new Vector3( wide, 0f, wide ), new Vector3( Span + wide * 2f, 0.08f, Span + wide * 2f ), depth + 0.5f, 0.12f ) * (1f - spread) * 1.6f;
			float fell = clamp( (now - RazedAt) / 0.4f, 0f, 1f );
			if ( fell < 1f ) col += new Vector3( 1f, 0.3f, 0.18f ) * BoxLines( eye, rd, Corner( Razed ), new Vector3( Span, Storey * (1f - fell) + 0.06f, Span ), depth + 0.5f, 0.11f ) * (1f - fell) * 1.5f;
			if ( flare > 0f && Selected >= 0 ) col += new Vector3( 1f, 0.85f, 0.45f ) * BoxFill( eye, rd, Corner( Selected ), size, depth + 0.5f ) * flare * flare * 0.5f;
		}

		// the rounds in the air, and what they do where they land
		for ( int i = 0; i < Shots; i++ )
		{
			float age = now - ShotAt[i];
			if ( age < 0f || age > 1.1f ) continue;
			var from = ShotFrom[i];
			var to4 = ShotTo[i];
			var to = new Vector3( to4.x, to4.y, to4.z );
			var bend4 = ShotBend[i];
			var mid = new Vector3( bend4.x, bend4.y, bend4.z );
			int arm = ShotGun[i];
			float fly = Fly( BulletSpeed, arm ), tail = arm == 1 ? 4.5f : arm == 2 ? 36f : 14f;
			float run = bend4.w, flown = age * fly;
			var along = normalize( to - mid );
			var leaving = normalize( mid - from );
			if ( flown < run + tail )
			{
				float sh = min( flown / run, 1f ), st = clamp( (flown - tail) / run, 0f, 1f );
				var c = Closest( eye, rd, mix( mix( from, mid, st ), mix( mid, to, st ), st ), mix( mix( from, mid, sh ), mix( mid, to, sh ), sh ) );
				if ( c.y < depth + 0.3f )
				{
					float wide = (arm == 1 ? 0.013f : arm == 2 ? 0.034f : 0.022f) + c.y * 0.0011f;
					var hot = arm == 1 ? new Vector3( 1f, 0.55f, 0.3f ) * 8f : arm == 2 ? new Vector3( 0.82f, 0.94f, 1f ) * 15f : new Vector3( 1f, 0.82f, 0.45f ) * 9f;
					var glow = arm == 1 ? new Vector3( 1f, 0.2f, 0.06f ) * 0.6f : arm == 2 ? new Vector3( 0.4f, 0.68f, 1f ) * 1.7f : new Vector3( 1f, 0.45f, 0.12f ) * 0.9f;
					float core = exp( -c.x * c.x / (wide * wide) ), halo = exp( -c.x * c.x / (wide * wide * 30f) );
					col += hot * core + glow * halo;
				}
			}
			if ( age < 0.06f )
			{
				var m = Closest( eye, rd, from, from + leaving * (0.9f + 5f * age) );
				float burst = 1f - age / 0.06f;
				if ( m.y < depth + 0.5f ) col += new Vector3( 1f, 0.75f, 0.35f ) * exp( -m.x * m.x / (0.05f + 0.25f * burst * burst) ) * 5f * burst;
			}
			float since = age - run / fly;
			if ( to4.w > 0.5f && since > 0f && since < 0.9f )
			{
				var toHit = to - eye;
				float t = dot( toHit, rd );
				if ( t > 0f && t < depth + 2.5f )
				{
					var off = eye + rd * t - to;
					float r = length( off );
					col += new Vector3( 1f, 0.7f, 0.3f ) * exp( -r * r / 0.03f ) * 12f * max( 1f - since / 0.07f, 0f );
					// sparks: a handful thrown up and out, falling
					for ( int k = 0; k < 6; k++ )
					{
						float h = fract( sin( (float)(i * 17 + k * 7) * 12.9898f ) * 43758.5453f ), g = fract( h * 91.7f );
						var v = new Vector3( cos( h * 6.283f ) * (2f + 5f * g), 3.5f + 6f * fract( g * 13.1f ), sin( h * 6.283f ) * (2f + 5f * g) ) - along * 2f;
						var at = to + v * since + new Vector3( 0f, -9.8f * since * since * 0.5f, 0f );
						var s = Closest( eye, rd, at - v * 0.018f, at );
						float life = max( 1f - since / (0.25f + 0.3f * g), 0f );
						if ( at.y > 0f && s.y < depth + 0.2f ) col += new Vector3( 1f, 0.62f, 0.2f ) * exp( -s.x * s.x / 0.0009f ) * 6f * life;
					}
					// dust: a puff that swells and thins, lit by whatever lights the ground there
					float swell = 0.25f + 1.6f * sqrt( since ), puff = exp( -dot( off - new Vector3( 0f, 0.4f + since * 0.8f, 0f ), off - new Vector3( 0f, 0.4f + since * 0.8f, 0f ) ) / (swell * swell * 0.35f) );
					float thin = (1f - since / 0.9f) * 0.5f * puff * (t < depth ? 1f : 0.4f);
					col = mix( col, new Vector3( 0.22f, 0.2f, 0.17f ) + col * 0.6f, clamp( thin, 0f, 0.6f ) );
				}
			}
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}

[Title( "Stronghold piece" ), Category( "Base Defense" ), Order( 22 )]
public sealed class StrongholdPiece : GpuComponent
{
	[Property] public int Cell { get; set; }
	[Property] public int Show { get; set; }
	[Property] public int Rule { get; set; }
	[Property] public int Side { get; set; }
	[Property] public bool Lift { get; set; }
	[Property] public float Delay { get; set; }
	[Property] public float Size { get; set; } = 1f;
	[Property] public Vector3 Home { get; set; }
	[Local] public bool Started;
	[Local] public float Clock;
	[Local] public float Cut;

	protected override void OnUpdate()
	{
		var fort = Scene.First<Stronghold>();
		if ( !fort.IsValid() || !fort.Started ) return;
		bool shown = (Show >> fort.Kind[Cell] & 1) != 0;
		if ( shown && Rule == 1 ) shown = fort.OpenTop( Cell );
		else if ( shown && Rule == 2 ) shown = fort.OpenTop( Cell ) && fort.Beside( Cell, Side ) == 0;
		else if ( shown && Rule == 3 ) shown = fort.OpenTop( Cell ) && fort.Post[Cell] != 0;
		else if ( shown && Rule == 4 ) shown = fort.Beside( Cell, Side ) == 0;
		if ( !Started ) { Started = true; Clock = shown ? 4f : 0f; }
		float dt = min( Time.Delta, 0.05f );
		Clock = clamp( Clock + (shown ? dt : -dt * 5f), 0f, 4f );
		int peek = fort.PeekCell;
		var squad = Scene.First<Squad>();
		bool held = Lift && Rule == 0 && (Show >> Stronghold.Scaffold & 1) == 0 && squad.IsValid() && squad.Within[Cell] > 0;
		bool cut = held || peek >= 0 && Stronghold.Along( peek ) == Stronghold.Along( Cell ) && Stronghold.Across( peek ) == Stronghold.Across( Cell )
			&& (Stronghold.Level( Cell ) > Stronghold.Level( peek ) || (Cell == peek && Lift));
		Cut = clamp( Cut + (cut ? dt : -dt) * 7f, 0f, 1f );
		float a = clamp( (Clock - Delay * 1.1f) / 0.3f, 0f, 1f );
		float back = a - 1f;
		float grown = (1f + 3.2f * back * back * back + 2.2f * back * back) * (1f - Cut * Cut * (3f - 2f * Cut));
		if ( grown < 0.004f )
		{
			WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -80f, 0f ) );
			WorldScale = new Vector3( 0.004f, 0.004f, 0.004f ) * Size;
			return;
		}
		WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, (1f - a) * (1f - a) * 1.6f, 0f ) );
		WorldScale = new Vector3( grown, grown, grown ) * Size;
	}
}

[Title( "Stronghold barrier" ), Category( "Base Defense" ), Order( 24 )]
public sealed class StrongholdBarrier : GpuComponent
{
	[Property] public int Index { get; set; }
	[Property] public float Size { get; set; } = 1f;
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public float Up;

	protected override void OnUpdate()
	{
		var fort = Scene.First<Stronghold>();
		if ( !fort.IsValid() || !fort.Started ) return;
		if ( !Started ) { Started = true; Home = Isl.FromSbox( WorldPosition ); Home.y = 0f; }
		bool stands = fort.BarrierStands( Index );
		Up = clamp( Up + (stands ? 1f : -1f) * min( Time.Delta, 0.05f ) * 3f, 0f, 1f );
		float worn = stands ? 1f - clamp( fort.BarrierHp[Index] / fort.BarrierMax(), 0f, 1f ) : 0f;
		float back = Up - 1f, grown = 1f + 3.2f * back * back * back + 2.2f * back * back;
		if ( grown < 0.004f ) { WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -80f, 0f ) ); WorldScale = new Vector3( 0.004f, 0.004f, 0.004f ); return; }
		WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -0.55f * worn, 0f ) );
		WorldScale = new Vector3( grown, grown * (1f - 0.25f * worn), grown ) * Size;
	}
}

[Title( "Stronghold mount" ), Category( "Base Defense" ), Order( 23 )]
public sealed class StrongholdMount : GpuComponent
{
	[Property] public Vector3 Offset { get; set; }
	[Property] public bool Aims { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 At;

	protected override void OnUpdate()
	{
		var fort = Scene.First<Stronghold>();
		if ( !fort.IsValid() || !fort.Started ) return;
		var want = Stronghold.Deck( fort.GunCell ) + Offset;
		if ( !Started ) { Started = true; At = want; }
		At = mix( At, want, 1f - exp( -8f * min( Time.Delta, 0.05f ) ) );
		int peek = fort.PeekCell;
		bool cut = peek >= 0 && Stronghold.Along( peek ) == Stronghold.Along( fort.GunCell ) && Stronghold.Across( peek ) == Stronghold.Across( fort.GunCell ) && Stronghold.Level( fort.GunCell ) >= Stronghold.Level( peek );
		var at = cut ? At + new Vector3( 0f, -80f, 0f ) : At;
		if ( Aims )
		{
			at -= fort.AimDir * (fort.Kick * 0.09f);
			var d = fort.AimDir;
			float yaw = atan( -d.z, d.x ) * 0.5f, pitch = asin( clamp( d.y, -1f, 1f ) ) * 0.5f;
			float sy = sin( yaw ), cy = cos( yaw ), sp = sin( pitch ), cp = cos( pitch );
			WorldRotation = FigGl.fgQuatToSbox( new Vector4( sy * sp, sy * cp, cy * sp, cy * cp ) );
		}
		WorldPosition = Isl.ToSbox( at );
	}
}
