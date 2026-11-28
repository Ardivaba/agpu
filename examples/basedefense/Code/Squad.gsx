using static Sandbox.Gpu.Glsl;

[Title( "Squad" ), Category( "Base Defense" ), Icon( "groups" ), Order( 25 )]
public sealed class Squad : GpuComponent
{
	public const int Max = 24, Spots = 4, MaxRank = 3;
	public const int None = 0, Pistol = 1, Rifle = 2, Grenadier = 3, Rocketeer = 4, Engineer = 5, Sweeper = 6;
	public const int Idle = 0, Firing = 1, Walking = 2, Repairing = 3;
	const int Promote = 7, Move = 8, Dismiss = 9, Tiles = 9;
	static readonly string[] Names = { "", "PISTOL", "RIFLE", "GRENADIER", "ROCKETEER", "ENGINEER", "SWEEPER", "PROMOTE", "MOVE HERE", "DISMISS" };
	static readonly string[] Caps = { "", "4", "5", "6", "7", "8", "9", "R", "M", "Z" };
	static readonly int[] Codes = { 0, 52, 53, 54, 55, 56, 57, 82, 77, 90 };
	static readonly int[] Prices = { 0, 30, 70, 110, 150, 90, 60 };

	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";
	[Property] public float WalkSpeed { get; set; } = 3.4f;
	[Property] public bool TestSquad { get; set; }

	[Local, Size( Max )] public Vector4[] At;
	[Local, Size( Max )] public int[] Kind;
	[Local, Size( Max )] public int[] Act;
	[Local, Size( Max )] public Vector3[] Aim;
	[Local, Size( Max )] public float[] Clock;
	[Local, Size( Max )] public int[] Cell;
	[Local, Size( Max )] public int[] Level;
	[Local, Size( Max )] public int[] Spot;
	[Local, Size( Max )] public float[] Wound;
	[Local, Size( Max )] public int[] Mark;
	[Local, Size( Max )] public int[] Job;
	[Local, Size( Max )] public float[] Cool;
	[Local, Size( Max )] public float[] Bank;
	[Local, Size( Max )] public float[] Shot;
	[Local, Size( Max )] public Vector4[] Target;
	[Local, Size( Max )] public int[] Rounds;
	[Local, Size( Max )] public int[] Was;
	[Local, Size( Max )] public int[] Was2;
	[Local, Size( Max )] public Vector4[] Burn;
	[Local, Size( Max )] public int[] Burns;

	[Local] public bool Started;
	[Local] public int Restarted;
	[Local] public int Count;
	[Local] public int Sweepers;
	[Local, Size( Stronghold.Cells )] public int[] Within;
	[Local] public int Picked;
	[Local] public int Carried;
	[Local] public int Shown;
	[Local] public int Hot;
	[Local] public int Want;
	[Local] public int WantSeat;
	[Local] public int ShownWas;
	[Local, Size( Max )] public int[] On;
	[Local, Size( 40 )] public int[] Seen;
	[Local, Size( 40 )] public int[] First;
	[Local, Size( 40 )] public int[] Line;
	[Local] public int Tail;
	[Local] public int Dragged;
	[Local] public Vector2 DragFrom;
	[Local] public int RingDeck;
	[Local] public float OpenAt;
	[Local] public int Joined;
	[Local] public float JoinAt;
	[Local] public Vector2 Warm;
	[Local] public int Warmed;
	[Local] public int Hit;
	[Local] public float HitAt;
	[Local] public bool Refused;
	[Local] public int Fired;
	[Local] public float Wide;
	[Local] public Vector3 Ground;
	[Local] public bool Preview;
	[Local] public bool PreviewInReach;
	[Local] public float PreviewBlast;
	[Local] public Vector4 PickedReach;

	[Glsl( "vec2(sgUiF_(SG_UI_MOUSE), sgUiF_(SG_UI_MOUSE + 1u))" )] static Vector2 Mouse() => Vector2.Zero;
	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;
	[Glsl( "int(sg_ui[SG_UI_MFLAGS])" )] static int Pointer() => 0;
	[Glsl( "(sg_ui[SG_UI_FRAME] - sg_ui[SG_UI_SCREEN_HOT] <= 1u)" )] static bool Covered() => false;

	public static Vector3 SpotAt( int spot ) => new Vector3( spot < 2 ? 4.1f : 0.9f, 0f, spot == 0 || spot == 3 ? 1.1f : 3.9f );
	static float Front( Vector3 home ) => atan( home.z * 0.12f, 1f );
	public static Vector3 Home( int cell, int spot )
	{
		var fort = Scene.First<Stronghold>();
		bool roofed = fort.IsValid() && cell + Storey < Stronghold.Cells && fort.Kind[cell + Storey] >= Stronghold.Lab;
		return Stronghold.Deck( cell ) + (roofed ? new Vector3( 4.25f, 0f, 0.75f + 1.17f * spot ) : SpotAt( spot ));
	}
	public static Vector3 Tint( int kind ) => kind == Pistol ? new Vector3( 1f, 0.92f, 0.55f ) : kind == Rifle ? new Vector3( 0.5f, 1f, 0.5f ) : kind == Grenadier ? new Vector3( 1f, 0.6f, 0.2f ) : kind == Rocketeer ? new Vector3( 1f, 0.3f, 0.25f ) : new Vector3( 0.4f, 0.75f, 1f );
	static int IconOf( int what ) => what == Pistol ? HudKit.Pistol : what == Rifle ? HudKit.Rifle : what == Grenadier ? HudKit.Grenade : what == Rocketeer ? HudKit.Rocket : what == Engineer ? HudKit.Build : what == Sweeper ? HudKit.Medic : what == Promote ? HudKit.Star : what == Move ? HudKit.Up : HudKit.Down;

	int L( int id )
	{
		var game = Scene.First<Game>();
		return game.IsValid() ? game.Tech[id] : 0;
	}
	int Scrap()
	{
		var game = Scene.First<Game>();
		return game.IsValid() ? game.Scrap : 1000000;
	}
	int Workshops()
	{
		var fort = Scene.First<Stronghold>();
		return fort.IsValid() ? fort.Rooms( Stronghold.Workshop ) : 0;
	}

	int Plants()
	{
		var fort = Scene.First<Stronghold>();
		return fort.IsValid() ? fort.Rooms( Stronghold.Bioplant ) : 0;
	}

	public int Capacity()
	{
		var fort = Scene.First<Stronghold>();
		return min( 2 + 3 * (fort.IsValid() ? fort.Rooms( Stronghold.Barracks ) : 0) + L( T.SquadSize ) + Game.P( Perk.Bunks ) + (int)Game.M( CardDeck.SquadSize ), Max );
	}
	public bool Unlocked( int kind ) =>
		kind == Pistol || (kind == Rifle && L( T.RifleUnlock ) > 0) || (kind == Grenadier && L( T.GrenadeUnlock ) > 0) || (kind == Rocketeer && L( T.RocketUnlock ) > 0) || (kind == Engineer && L( T.EngineerUnlock ) > 0 && Workshops() > 0) || (kind == Sweeper && Plants() > 0);
	public static int Price( int kind ) => Prices[kind];
	public int PromoteCost( int i ) => Prices[Kind[i]] / 2 * (Level[i] + 1);
	public float Damage( int kind, int rank )
	{
		float held = kind == Pistol ? 14f * (1f + 0.25f * L( T.PistolDamage ) ) : kind == Rifle ? 24f * (1f + 0.25f * L( T.RifleDamage ) ) : kind == Grenadier ? 90f * (1f + 0.25f * L( T.GrenadeDamage ) ) : kind == Rocketeer ? 160f * (1f + 0.25f * L( T.RocketDamage ) ) : 0f;
		return held * (1f + 0.2f * rank) * Works.Harm();
	}
	public float Every( int kind ) =>
		kind == Pistol ? 0.5f / (1f + 0.2f * L( T.PistolRate ) ) : kind == Rifle ? 0.32f / (1f + 0.2f * L( T.RifleRate ) ) : kind == Grenadier ? 6f * pow( 0.85f, (float)L( T.GrenadeCooldown ) ) : kind == Rocketeer ? 5f * pow( 0.85f, (float)L( T.RocketReload ) ) : 1f;
	public float Reach( int kind, int storey ) =>
		kind == Engineer ? 3.5f + 2.5f * L( T.RepairReach ) : Works.Reach() * (2f * L( T.Floodlights ) + (kind == Pistol ? 9f + 4f * (storey + 1) + 2.5f * L( T.PistolRange ) : kind == Rifle ? 13f + 6f * (storey + 1) + 4f * L( T.RifleRange ) : kind == Grenadier ? 14f + 5f * (storey + 1) + 5f * L( Tech.GrenadeRange ) : 18f + 7f * (storey + 1) + 6f * L( Tech.RocketRange )));
	public int Volley( int kind ) => kind == Pistol ? 1 + min( L( Tech.PistolAkimbo ), 1 ) : kind == Rifle ? 1 + 2 * min( L( Tech.RifleBurst ), 1 ) : kind == Rocketeer ? 1 + L( Tech.RocketSalvo ) : 1;
	public float Crit( int kind ) => kind == Pistol ? 0.1f * L( Tech.PistolCrit ) : kind == Rifle ? 0.12f * L( Tech.RifleCrit ) : 0f;
	public float Pace( int kind ) => WalkSpeed * (kind == Engineer ? 1f + 0.25f * L( Tech.EngineerPace ) : kind == Sweeper ? Works.Hurry() : 1f);
	public float Blast( int kind ) => kind == Grenadier ? 3.2f + 0.5f * L( T.GrenadeRadius ) : kind == Rocketeer ? 2.6f + 0.4f * L( T.RocketRadius ) : 0f;
	public float Mend( int rank ) => 22f * (1f + 0.25f * L( T.RepairSpeed )) * (1f + 0.25f * Workshops()) * (1f + 0.2f * rank);

	public int Holder( int cell, int spot )
	{
		for ( int i = 0; i < Max; i++ ) if ( Kind[i] != 0 && Cell[i] == cell && Spot[i] == spot ) return i;
		return -1;
	}
	public int FreeSpot( int cell )
	{
		for ( int s = 0; s < Spots; s++ ) if ( Holder( cell, s ) < 0 ) return s;
		return -1;
	}
	int FreeIndex()
	{
		for ( int i = 0; i < Max; i++ ) if ( Kind[i] == 0 ) return i;
		return -1;
	}

	public bool Can( int what, int deck )
	{
		if ( deck < 0 ) return false;
		if ( what <= Sweeper ) return (what == Sweeper ? Sweepers < 2 * Plants() : Count < Capacity()) && Unlocked( what ) && Scrap() >= Prices[what] && FreeSpot( deck ) >= 0;
		if ( what == Promote ) return Picked >= 0 && Level[Picked] < MaxRank && Scrap() >= PromoteCost( Picked );
		if ( what == Move ) return Carried >= 0 && Kind[Carried] != 0 && Cell[Carried] != deck && FreeSpot( deck ) >= 0;
		return Picked >= 0;
	}
	bool Shows( int what ) => what <= Engineer || (what == Sweeper ? Plants() > 0 : what == Move ? Carried >= 0 && Kind[Carried] != 0 : Picked >= 0 && (what != Promote || Kind[Picked] != Sweeper));

	void Say( int sound, float loud, float pitch )
	{
		Vol.PlayAt( sound, Camera.Main.WorldPosition, loud, pitch, 4000f );
	}

	int Enlist( int kind, int cell, int spot )
	{
		int i = FreeIndex();
		if ( i < 0 ) return -1;
		var home = Home( cell, spot );
		Kind[i] = kind; Cell[i] = cell; On[i] = cell; Spot[i] = spot; Level[i] = 0; Act[i] = Idle; Clock[i] = 0f; Mark[i] = -1; Job[i] = -1; Rounds[i] = 0; Was[i] = -1; Was2[i] = -1; Burns[i] = 3; Cool[i] = 0.3f; Bank[i] = 0f; Shot[i] = -100f;
		At[i] = new Vector4( home, Front( home ) ); Aim[i] = home + new Vector3( home.x, 1.4f, home.z );
		Target[i] = new Vector4( 0f, 0f, 0f, 0f );
		return i;
	}

	void Do( int what, int deck )
	{
		var game = Scene.First<Game>();
		if ( !Can( what, deck ) ) { Say( BaseSounds.Deny, 0.5f, 1f ); return; }
		if ( what <= Sweeper )
		{
			int i = Enlist( what, deck, FreeSpot( deck ) );
			if ( game.IsValid() ) game.Spend( Prices[what] );
			Picked = i; Count++; Joined = i; JoinAt = Time.Now;
			Say( BaseSounds.Recruit, 0.9f, 1f );
			Say( BaseSounds.Stamp, 0.5f, 1.2f );
		}
		else if ( what == Promote )
		{
			if ( game.IsValid() ) game.Spend( PromoteCost( Picked ) );
			Level[Picked]++;
			Say( BaseSounds.Upgrade, 0.8f, 1f + 0.1f * Level[Picked] );
		}
		else if ( what == Move )
		{
			Spot[Carried] = FreeSpot( deck ); Cell[Carried] = deck; Job[Carried] = -1;
			Picked = Carried; Carried = -1;
			Say( BaseSounds.Mount, 0.8f, 1.1f );
		}
		else
		{
			if ( game.IsValid() ) game.Earn( Prices[Kind[Picked]] / 2 );
			Kind[Picked] = 0; Picked = -1; Hot = 0;
			Say( BaseSounds.Remove, 0.7f, 1.2f );
		}
	}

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

	float Lift( int id ) => Warmed == id ? Warm.x : 0f;
	float Since( int id ) => Hit == id ? Time.Now - HitAt : 9f;

	Element Tile( int what, int deck )
	{
		int id = 6000 + what;
		bool hot = Hot == id, recruit = what <= Sweeper, danger = what == Dismiss;
		bool locked = recruit && !Unlocked( what ), can = Can( what, deck );
		int cost = recruit ? Prices[what] : what == Promote && Picked >= 0 && Level[Picked] < MaxRank ? PromoteCost( Picked ) : 0;
		bool poor = cost > Scrap();
		float since = Since( id );
		bool no = Refused && since < 0.22f;
		float come = (Time.Now - OpenAt - 0.16f - what * 0.03f) / 0.24f;
		int icon = locked ? HudKit.Lock : what == Move && Carried >= 0 ? IconOf( Kind[Carried] ) : IconOf( what );
		return
			<button class={hot && can ? "sq-tile sq-tile-hot" : "sq-tile"} style={{ TranslateY = (can ? -3f * Lift( id ) : 0f) + 18f * (1f - Motion.Back( come )), Opacity = clamp( come * 3f, 0f, 1f ), TranslateX = Refused ? Motion.Shake( since ) : 0f, Scale = (1f + (can ? 0.04f : 0f) * Lift( id )) * Motion.Press( since ) }} onMouseEnter={() => { Hot = id; Say( BaseSounds.Hover, 0.25f, 1f ); }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => Want = what}>
				<Under piece={HudKit.Octagon} wide={120f} tall={120f} tint={no ? Ui.Hex( "#d5402b" ) : danger ? (hot ? Ui.Hex( "#d5402b" ) : Ui.Hex( "#8f2a1c" )) : !can ? Ui.Hex( "#7a8490" ) : hot ? Ui.Hex( "#2c5f8a" ) : Ui.Hex( "#14233a" )} see={0.96f} />
				<Under piece={HudKit.OctagonFrame} wide={120f} tall={120f} tint={Ui.Hex( "#f6c12c" )} see={hot && can ? 1f : 0f} />
				<Icon piece={icon} size={38f} tint={can ? Ui.Hex( "#f4e7c6" ) : Ui.Hex( "#c9cfd6" )} />
				<span class={can ? "sq-tile-text" : "sq-tile-text sq-dim"}>{Names[what]}</span>
				{cost > 0 && <span class={poor ? "sq-cost sq-short" : "sq-cost"}>{cost}</span>}
				<div class="sq-key" style={{ Scale = Motion.Cap( since ) }}><span class="sq-key-text">{Caps[what]}</span></div>
			</button>;
	}

	Element Seat( int deck, int spot )
	{
		int id = 6100 + spot, who = Holder( deck, spot );
		bool hot = Hot == id, on = who >= 0 && who == Picked;
		float come = (Time.Now - OpenAt - 0.05f - spot * 0.03f) / 0.24f, join = who >= 0 && who == Joined ? Time.Now - JoinAt : 9f, echo = clamp( join / 0.45f, 0f, 1f ), grown = 1f + 0.7f * (1f - (1f - echo) * (1f - echo));
		return
			<button class={hot && who >= 0 ? "sq-seat sq-seat-hot" : "sq-seat"} style={{ TranslateY = (who >= 0 ? -2f * Lift( id ) : 0f) + 16f * (1f - Motion.Back( come )), Opacity = clamp( come * 3f, 0f, 1f ), Scale = (1f + (who >= 0 ? 0.06f : 0f) * Lift( id )) * Motion.Press( Since( id ) ) }} onMouseEnter={() => { Hot = id; if ( who >= 0 ) Say( BaseSounds.Hover, 0.25f, 1.1f ); }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => WantSeat = spot + 1}>
				<Under piece={HudKit.Octagon} wide={86f} tall={86f} tint={on ? Ui.Hex( "#f6c12c" ) : who < 0 ? Ui.Hex( "#b9ad8c" ) : hot ? Ui.Hex( "#2c5f8a" ) : Ui.Hex( "#14233a" )} see={0.96f} />
				<Under piece={HudKit.OctagonFrame} wide={86f} tall={86f} tint={Ui.Hex( "#f6c12c" )} see={hot && who >= 0 ? 1f : 0f} />
				<img class="sq-under" src={Print} uv={PrintKit.At( PrintKit.Frame )} style={{ Left = -43f * (grown - 1f), Top = -43f * (grown - 1f), Width = 86f * grown, Height = 86f * grown, Tint = Ui.Hex( "#f6c12c" ), Opacity = join < 0.45f ? 1f - echo : 0f }} />
				{who >= 0 && <div class="sq-stamp" style={{ Scale = 1f + 0.9f * (1f - Motion.Back( join / 0.22f )) }}><Icon piece={IconOf( Kind[who] )} size={44f} tint={on ? Ui.Hex( "#14233a" ) : Ui.Hex( "#f4e7c6" )} /></div>}
				{who >= 0 && Level[who] > 0 && <div class="sq-pips">{for ( int r = 0; r < Level[who]; r++ ) <div class={on ? "sq-pip sq-pip-dark" : "sq-pip"} />}</div>}
			</button>;
	}

	Element Detail()
	{
		int who = Picked, kind = Kind[who], storey = Stronghold.Level( Cell[who] );
		float wait = Every( kind );
		return
			<div class="sq-detail">
				<row class="sq-line">
					<Icon piece={IconOf( kind )} size={30f} tint={Ui.Hex( "#14233a" )} />
					<span class="sq-name">{Names[kind]}</span>
					<span class="sq-sub">RANK {Level[who] + 1}</span>
					<span class="sq-sub">STOREY {storey + 1}</span>
				</row>
				{kind <= Rifle && <span class="sq-stat">DMG {Damage( kind, Level[who] ):F0}   {1f / wait:F1} / S   {Reach( kind, storey ):F0} M</span>}
				{(kind == Grenadier || kind == Rocketeer) && <span class="sq-stat">DMG {Damage( kind, Level[who] ):F0}   BLAST {Blast( kind ):F1} M   {wait:F1} S   {Reach( kind, storey ):F0} M</span>}
				{kind == Engineer && <span class="sq-stat">REPAIR {Mend( Level[who] ):F0} / S   REACH {Reach( kind, storey ):F1} M</span>}
				{kind == Sweeper && <span class="sq-stat">CARRYING {Bank[who]:F0} / {Works.Load:F0} BIOMASS</span>}
				{(kind == Grenadier || kind == Rocketeer) && <div class="sq-bar"><div class={Cool[who] <= 0.3f ? "sq-bar-fill sq-bar-ready" : "sq-bar-fill"} style={{ Width = Length.Percent( MathF.Round( clamp( 1f - Cool[who] / wait, 0f, 1f ) * 100f ) ) }} /></div>}
			</div>;
	}

	Element Card( int deck )
	{
		float rise = Ui.Animate( 3, 1f, 14f );
		float left = Wide - 460f;
		int room = Capacity();
		return
			<div class="sq-card" style={{ Left = left + 40f * (1f - rise), Top = 240f, Opacity = rise }}>
				<Under piece={HudKit.Panel} wide={420f} tall={690f} tint={Ui.Hex( "#10170f" )} see={0.93f} />
				<row class="sq-head">
					<Icon piece={HudKit.Barracks} size={36f} tint={Ui.Hex( "#14233a" )} />
					<span class="sq-title">SQUAD</span>
					<span class={Count >= room ? "sq-num sq-short" : "sq-num"} style={{ Scale = Motion.Pop( Time.Now - JoinAt, 0.45f ) }}>{Count} / {room}</span>
				</row>
				<span class="sq-note">BULLETS: WEAK VS RUNNERS, STRONG VS BRUTES</span>
				<row class="sq-roster">{for ( int s = 0; s < Spots; s++ ) <Seat deck={deck} spot={s} />}</row>
				{Picked >= 0 ? <Detail /> : <div class="sq-detail" />}
				<div class="sq-tiles">{for ( int k = 1; k <= Tiles; k++ ) if ( Shows( k ) ) <Tile what={k} deck={deck} />}</div>
			</div>;
	}

	Element Hud() =>
		<div class="sq-hud">
			{Shown >= 0 && <Card deck={Shown} />}
		</div>;

	static float Turn( float yaw, float want, float k )
	{
		float d = want - yaw;
		d -= 6.2831853f * floor( (d + 3.14159265f) / 6.2831853f );
		return yaw + d * k;
	}

	public const int BarrierJob = 100, Outside = Stronghold.Cells, Storey = Stronghold.NX * Stronghold.NZ;
	static float High( int node ) => node >= Outside ? 0f : Stronghold.Deck( node ).y;
	bool Climbs( int cell )
	{
		var fort = Scene.First<Stronghold>();
		return fort.Kind[cell] != 0 && (Stronghold.Along( cell ) + 1 >= Stronghold.NX || fort.Kind[cell + 1] == 0);
	}
	int Foot( int cell )
	{
		var fort = Scene.First<Stronghold>();
		if ( Stronghold.Along( cell ) + 1 >= Stronghold.NX ) return Outside;
		for ( int below = cell + 1 - Storey; below >= 0; below -= Storey ) if ( fort.Kind[below] != 0 ) return below;
		return Outside;
	}
	void Push( int node, int first )
	{
		if ( Seen[node] != 0 ) return;
		Seen[node] = 1; First[node] = first < 0 ? node : first; Line[Tail] = node; Tail++;
	}
	void Visit( int at, int first )
	{
		var fort = Scene.First<Stronghold>();
		if ( at == Outside ) { for ( int c = 0; c < Stronghold.Cells; c++ ) if ( Climbs( c ) && Foot( c ) == Outside ) Push( c, first ); return; }
		int i = Stronghold.Along( at ), k = Stronghold.Across( at );
		if ( i > 0 && fort.Kind[at - 1] != 0 ) Push( at - 1, first );
		if ( i + 1 < Stronghold.NX && fort.Kind[at + 1] != 0 ) Push( at + 1, first );
		if ( k > 0 && fort.Kind[at - Stronghold.NX] != 0 ) Push( at - Stronghold.NX, first );
		if ( k + 1 < Stronghold.NZ && fort.Kind[at + Stronghold.NX] != 0 ) Push( at + Stronghold.NX, first );
		if ( Climbs( at ) ) Push( Foot( at ), first );
		if ( i > 0 ) for ( int up = at - 1 + Storey; up < Stronghold.Cells; up += Storey ) if ( Climbs( up ) && Foot( up ) == at ) Push( up, first );
	}
	int Toward( int from, int to )
	{
		if ( from == to ) return to;
		for ( int n = 0; n <= Outside; n++ ) Seen[n] = 0;
		int head = 0;
		Tail = 0; Seen[from] = 1;
		Visit( from, -1 );
		for ( int guard = 0; guard < 40 && head < Tail; guard++ )
		{
			int at = Line[head];
			head++;
			if ( at == to ) return First[at];
			Visit( at, First[at] );
		}
		return -1;
	}
	static Vector3 Middle( int job )
	{
		if ( job < BarrierJob ) return Stronghold.Corner( job ) + new Vector3( 2.5f, 0.05f, 2.5f );
		var b = Stronghold.BarrierAt( job - BarrierJob );
		return new Vector3( b.x, 0f, b.y );
	}
	static Vector3 Stand( int job )
	{
		var mid = Middle( job );
		if ( job < BarrierJob && Stronghold.Level( job ) > 0 ) return mid;
		var flat = new Vector2( mid.x, mid.z );
		var away = flat.Length > 0.5f ? flat / flat.Length : new Vector2( 1f, 0f );
		float off = job < BarrierJob ? 3.2f : -1.3f;
		return new Vector3( mid.x + away.x * off, 0f, mid.z + away.y * off );
	}
	bool Mended( int job )
	{
		var fort = Scene.First<Stronghold>();
		if ( job >= BarrierJob ) return (job - BarrierJob) / Stronghold.RingSize >= fort.Rings() || fort.BarrierHp[job - BarrierJob] >= fort.BarrierMax() - 0.5f;
		return fort.Kind[job] == 0 || fort.Hp[job] >= fort.MaxHp( job ) - 0.5f;
	}

	int Worst()
	{
		var fort = Scene.First<Stronghold>();
		int worst = -1;
		float least = 0.995f;
		for ( int cell = 0; cell < Stronghold.Cells; cell++ )
		{
			if ( fort.Kind[cell] == 0 ) continue;
			float whole = fort.Hp[cell] / max( fort.MaxHp( cell ), 1f );
			if ( whole < least ) { least = whole; worst = cell; }
		}
		if ( fort.Hp[Stronghold.Core] < fort.MaxHp( Stronghold.Core ) - 0.5f ) return worst;
		int stretches = fort.Rings() * Stronghold.RingSize;
		float full = max( fort.BarrierMax(), 1f );
		for ( int b = 0; b < Stronghold.Barriers; b++ )
		{
			if ( b >= stretches ) continue;
			float whole = fort.BarrierHp[b] / full;
			if ( whole < least ) { least = whole; worst = BarrierJob + b; }
		}
		return worst;
	}

	int Other( Vector3 from, float reach, int a, int b )
	{
		var horde = Scene.First<Horde>();
		int best = -1;
		float least = reach;
		for ( int z = 0; z < Horde.Max; z++ )
		{
			if ( z == a || z == b || horde.Health[z] <= 0f || horde.State[z] == 0 || horde.State[z] == 3 ) continue;
			float far = length( horde.Chest( z ) - from );
			if ( far < least ) { least = far; best = z; }
		}
		return best;
	}

	void Shoot( int i, int kind, int mark, Vector3 muzzle, float reach, float now )
	{
		var horde = Scene.First<Horde>();
		var ordnance = Scene.First<Ordnance>();
		uint seed = Random.Hash( (uint)Fired, (uint)i );
		Fired++;
		float harm = Damage( kind, Level[i] );
		if ( Rounds[i] <= 0 ) { Rounds[i] = Volley( kind ); Was[i] = -1; Was2[i] = -1; }
		Rounds[i]--;
		if ( kind == Rocketeer )
		{
			int aim = mark;
			if ( Was[i] >= 0 ) { int next = Other( muzzle, reach, Was[i], Was2[i] ); if ( next >= 0 ) aim = next; }
			Was2[i] = Was[i]; Was[i] = aim;
			var a = horde.At[aim];
			var feet = new Vector3( a.x, a.y, a.z );
			int homing = L( T.RocketHoming );
			float speed = 30f * (1f + 0.15f * homing), flight = length( feet - muzzle ) / speed;
			var onward = horde.Facing( aim );
			float lead = horde.State[aim] == 1 ? horde.Speed[aim] * flight * min( homing * 0.5f, 1f ) : 0f;
			float stray = 2f * max( 1f - 0.35f * homing, 0f ) * sqrt( Random.Float( seed ) ), turn = Random.Float( seed + 1u ) * 6.2831853f;
			var to = feet + new Vector3( onward.x * lead + cos( turn ) * stray, 0f, onward.z * lead + sin( turn ) * stray );
			if ( ordnance.IsValid() ) ordnance.Rocket( muzzle, to, speed, Blast( Rocketeer ), harm );
		}
		else
		{
			float spread = kind == Pistol ? 0.03f : 0.012f;
			if ( Random.Float( seed + 3u ) < Crit( kind ) ) harm *= 3f;
			var dir = normalize( normalize( horde.Chest( mark ) - muzzle ) + (new Vector3( Random.Float( seed ), Random.Float( seed + 1u ), Random.Float( seed + 2u ) ) - new Vector3( 0.5f, 0.5f, 0.5f )) * (2f * spread) );
			var end = muzzle + dir * (dir.y < -1e-3f ? min( -muzzle.y / dir.y, reach ) : reach);
			int hit = horde.Struck( muzzle, dir, reach );
			if ( hit >= 0 )
			{
				end = horde.Chest( hit );
				horde.Hurt( hit, harm * Game.SquadVersus( horde.Kind[hit] ) * (1f + 0.1f * Game.P( Perk.Veterans )) * (1f + Game.M( CardDeck.SquadDamage ) + (kind == Pistol ? Game.M( CardDeck.PistolDamage ) : kind == Rifle ? Game.M( CardDeck.RifleDamage ) : 0f)), muzzle );
				int more = kind == Rifle ? L( T.RiflePierce ) : 0, last = hit;
				for ( int p = 0; p < 4 && p < more; p++ )
				{
					var on = end + dir * 1.2f;
					float left = reach - length( on - muzzle );
					int next = left > 0f ? horde.Struck( on, dir, left ) : -1;
					if ( next < 0 || next == last ) break;
					harm *= 0.7f;
					horde.Hurt( next, harm * Game.SquadVersus( horde.Kind[next] ) * (1f + 0.1f * Game.P( Perk.Veterans )), muzzle );
					end = horde.Chest( next ); last = next;
				}
			}
			if ( ordnance.IsValid() ) ordnance.Bullet( muzzle, end, kind - 1 );
		}
		Cool[i] = Rounds[i] > 0 ? (kind == Rocketeer ? 0.3f : kind == Rifle ? 0.08f : 0.12f) : Every( kind ) / Works.Rate();
		Shot[i] = now;
	}

	void Lob( int i, Vector3 from, Vector3 to, float now )
	{
		var ordnance = Scene.First<Ordnance>();
		float wide = Blast( Grenadier ), harm = Damage( Grenadier, Level[i] );
		float flight = 0.8f + length( to - from ) / 20f;
		uint seed = Random.Hash( (uint)Fired, (uint)i );
		Fired++;
		if ( ordnance.IsValid() )
		{
			ordnance.Grenade( from, to, flight, wide, harm );
			int extra = 2 * L( T.GrenadeCluster );
			float turn = Random.Float( seed ) * 6.2831853f;
			for ( int k = 0; k < 6 && k < extra; k++ )
			{
				float around = turn + k * 6.2831853f / max( extra, 1 );
				ordnance.Grenade( from, to + new Vector3( cos( around ), 0f, sin( around ) ) * (wide * 0.9f), flight + 0.4f + 0.07f * k, wide * 0.6f, harm * 0.4f );
			}
		}
		if ( L( Tech.GrenadeFire ) > 0 ) { Burn[i] = new Vector4( to, now + flight ); Burns[i] = 0; }
		Cool[i] = Every( Grenadier ); Shot[i] = now;
	}

	static Vector3 Hand( int i, int kind, Vector3 otherwise )
	{
		var hand = Figures.Muzzle( i, kind );
		return length( hand - otherwise ) < 2.5f ? hand : otherwise;
	}

	void Step( int i, float now, float dt )
	{
		var fort = Scene.First<Stronghold>();
		var horde = Scene.First<Horde>();
		int top = Cell[i];
		for ( int guard = 0; guard < Stronghold.Levels && top >= Storey && fort.Kind[top] == 0; guard++ ) top -= Storey;
		if ( fort.Kind[top] == 0 ) { Kind[i] = 0; if ( Picked == i ) Picked = -1; if ( Carried == i ) Carried = -1; return; }
		Cell[i] = top;

		int kind = Kind[i], storey = Stronghold.Level( top ), act = Idle;
		var a = At[i];
		var pos = new Vector3( a.x, a.y, a.z );
		float yaw = a.w, ease = 1f - exp( -10f * dt );
		var home = Home( top, Spot[i] );
		var goal = home;
		bool working = false;
		int need = top;
		Cool[i] = max( Cool[i] - dt, 0f );
		if ( Burns[i] < 3 && now >= Burn[i].w + 1f + Burns[i] )
		{
			Burns[i]++;
			if ( horde.IsValid() ) horde.Blast( new Vector3( Burn[i].x, Burn[i].y, Burn[i].z ), Blast( Grenadier ), Damage( Grenadier, Level[i] ) * 0.15f * L( Tech.GrenadeFire ) );
		}

		if ( kind == Engineer )
		{
			if ( Cool[i] <= 0f ) { Cool[i] = 0.4f; Job[i] = Workshops() > 0 ? Worst() : -1; }
			int job = Job[i];
			if ( job >= 0 && Mended( job ) ) { job = -1; Job[i] = -1; }
			if ( job >= 0 )
			{
				goal = Stand( job );
				need = job < BarrierJob && Stronghold.Level( job ) > 0 ? job - Storey : Outside;
				working = length( pos - goal ) <= max( Reach( Engineer, 0 ) - 3f, 0.3f );
			}
		}

		bool sweeping = false;
		if ( kind == Sweeper )
		{
			var works = Scene.First<Works>();
			var gore = Scene.First<Blood>();
			int plant = works.IsValid() ? works.Plant : -1;
			if ( plant >= 0 && gore.IsValid() )
			{
				if ( On[i] == Outside && !gore.Safe( pos, 1.4f ) )
				{
					Wound[i] += 70f * dt;
					if ( Wound[i] >= 100f ) gore.Spray( pos + new Vector3( 0f, 1.1f, 0f ), new Vector3( 0f, 1f, 0f ), 2f );
				}
				else Wound[i] = max( Wound[i] - 10f * dt, 0f );
				if ( On[i] == Outside && !gore.Safe( pos, 6f ) ) { if ( Job[i] >= 0 ) gore.Claim( Job[i], 0 ); Job[i] = -1; Cool[i] = 1f; }
				if ( Job[i] >= 0 && (gore.Pool[Job[i]].z <= 0f || (int)gore.Pool[Job[i]].w != i + 1) ) Job[i] = -1;
				if ( Job[i] < 0 && Bank[i] < Works.Load && Cool[i] <= 0f ) { Cool[i] = 0.5f; Job[i] = gore.Nearest( pos, i ); if ( Job[i] >= 0 ) gore.Claim( Job[i], i + 1 ); }
				if ( Bank[i] >= Works.Load || (Bank[i] > 0f && Job[i] < 0) )
				{
					goal = Stand( plant ); need = Stronghold.Level( plant ) > 0 ? plant - Storey : Outside;
					if ( length( pos - goal ) < 0.5f ) { works.Deliver( Bank[i] ); Bank[i] = 0f; Sfx.At( BaseSounds.Tally, pos, 0.6f, 1.1f ); }
				}
				else if ( Job[i] >= 0 )
				{
					goal = new Vector3( gore.Pool[Job[i]].x, 0f, gore.Pool[Job[i]].y ); need = Outside;
					sweeping = length( pos - goal ) < 0.9f;
				}
			}
			else Job[i] = -1;
		}

		if ( On[i] < Outside && fort.Kind[On[i]] == 0 ) { On[i] = Outside; pos.y = 0f; }
		var to = goal - pos;
		bool climbing = false;
		if ( On[i] != need )
		{
			int next = Toward( On[i], need );
			if ( next < 0 ) { pos = goal; On[i] = need; to = Vector3.Zero; }
			else if ( next < Outside && On[i] < Outside && Stronghold.Level( next ) == Stronghold.Level( On[i] ) )
			{
				to = (next == need ? goal : Stronghold.Deck( next ) + new Vector3( 2.5f, 0f, 2.5f )) - pos;
				to.y = 0f;
				var inside = pos - Stronghold.Corner( next );
				if ( inside.x > 0.15f && inside.x < 4.85f && inside.z > 0.15f && inside.z < 4.85f ) On[i] = next;
			}
			else
			{
				int upper = High( next ) > High( On[i] ) ? next : On[i];
				var rung = Stronghold.Corner( upper ) + new Vector3( 5.2f, 0f, 1.1f );
				float aim = High( next );
				if ( length( new Vector2( rung.x - pos.x, rung.z - pos.z ) ) > 0.08f && abs( pos.y - High( On[i] ) ) < 0.12f ) to = new Vector3( rung.x - pos.x, 0f, rung.z - pos.z );
				else
				{
					to = new Vector3( 0f, aim - pos.y, 0f ); climbing = true;
					if ( abs( aim - pos.y ) < 0.04f ) { On[i] = next; pos.y = aim; }
				}
			}
		}
		float far = length( to );
		if ( !working && !sweeping && far > 0.05f )
		{
			pos += to / far * min( Pace( kind ) * dt, far );
			act = Walking;
			if ( abs( to.x ) + abs( to.z ) > 0.05f ) yaw = Turn( yaw, atan( to.z, to.x ), ease );
			if ( climbing ) yaw = Turn( yaw, 3.14159265f, ease );
			Aim[i] = pos + new Vector3( cos( yaw ), 1.4f, sin( yaw ) );
			Mark[i] = -1;
		}
		else if ( sweeping )
		{
			var gore = Scene.First<Blood>();
			int pool = Job[i];
			float took = min( min( 5f * Works.Hurry() * dt, gore.Pool[pool].z ), Works.Load - Bank[i] );
			act = Repairing; Aim[i] = goal + new Vector3( 0f, 0.2f, 0f );
			if ( abs( goal.x - pos.x ) + abs( goal.z - pos.z ) > 0.05f ) yaw = Turn( yaw, atan( goal.z - pos.z, goal.x - pos.x ), ease );
			Bank[i] += took;
			gore.Sweep( pool, took, exp( -2.5f * dt ) );
			if ( now - Shot[i] > 0.7f ) { Shot[i] = now; Fired++; Sfx.At( BaseSounds.Scrape, pos, 0.3f, 0.75f + 0.3f * Random.Float( (uint)Fired ) ); }
		}
		else if ( working )
		{
			int job = Job[i];
			var mid = Middle( job ) + new Vector3( 0f, 1.2f, 0f );
			act = Repairing;
			Aim[i] = mid;
			if ( abs( mid.x - pos.x ) + abs( mid.z - pos.z ) > 0.05f ) yaw = Turn( yaw, atan( mid.z - pos.z, mid.x - pos.x ), ease );
			Bank[i] += dt;
			if ( Bank[i] >= 0.25f )
			{
				if ( job >= BarrierJob ) fort.RepairBarrier( job - BarrierJob, Mend( Level[i] ) * Bank[i] );
				else fort.Repair( job, Mend( Level[i] ) * Bank[i] );
				Bank[i] = 0f; Fired++;
				if ( Fired % 2 == 0 ) Sfx.At( BaseSounds.Repair + Fired / 2 % BaseSounds.RepairCount, pos, 0.7f, 0.92f + 0.16f * Random.Float( (uint)Fired ) );
			}
		}
		else if ( kind == Grenadier )
		{
			var t = Target[i];
			var at = new Vector3( t.x, t.y, t.z );
			float want = Front( home );
			if ( t.w > 0.5f )
			{
				Aim[i] = at;
				want = atan( at.z - pos.z, at.x - pos.x );
				if ( Cool[i] <= 0f )
				{
					if ( horde.IsValid() && horde.Alive > 0 && horde.Nearest( at + new Vector3( 0f, 1f, 0f ), Blast( Grenadier ) + 2.5f ) >= 0 ) Lob( i, Hand( i, kind, pos + new Vector3( 0f, 1.7f, 0f ) ), at, now );
					else Cool[i] = 0.25f;
				}
				if ( now - Shot[i] < 0.7f ) act = Firing;
			}
			yaw = Turn( yaw, want, ease );
		}
		else if ( kind < Engineer )
		{
			var muzzle = pos + new Vector3( 0f, 1.45f, 0f );
			float reach = Reach( kind, storey );
			int mark = horde.IsValid() ? Mark[i] : -1;
			if ( mark >= 0 && (horde.Health[mark] <= 0f || horde.State[mark] == 0 || horde.State[mark] == 3 || length( horde.Chest( mark ) - muzzle ) > reach) ) mark = -1;
			if ( mark < 0 && horde.IsValid() && Cool[i] <= 0f )
			{
				mark = horde.Alive > 0 ? horde.Nearest( muzzle, reach ) : -1;
				if ( mark < 0 ) Cool[i] = 0.2f;
			}
			Mark[i] = mark;
			float want = Front( home );
			if ( mark >= 0 )
			{
				var chest = horde.Chest( mark );
				act = Firing;
				Aim[i] = chest;
				want = atan( chest.z - pos.z, chest.x - pos.x );
				if ( Cool[i] <= 0f ) Shoot( i, kind, mark, Hand( i, kind, muzzle ), reach, now );
			}
			else Aim[i] = pos + new Vector3( cos( yaw ), 1.4f, sin( yaw ) );
			yaw = Turn( yaw, want, ease );
		}
		else
		{
			yaw = Turn( yaw, Front( home ), ease );
			Aim[i] = pos + new Vector3( cos( yaw ), 1.4f, sin( yaw ) );
		}

		if ( act != Act[i] ) { Act[i] = act; Clock[i] = 0f; }
		else Clock[i] += dt;
		At[i] = new Vector4( pos, yaw );
	}

	protected override void OnUpdate()
	{
		float now = Time.Now, dt = min( Time.Delta, 0.05f );
		var fort = Scene.First<Stronghold>();
		if ( !fort.IsValid() || !fort.Started ) return;
		var rules = Scene.First<Game>();
		if ( rules.IsValid() && rules.Restarts != Restarted ) { Restarted = rules.Restarts; Started = false; }
		if ( !Started )
		{
			for ( int i = 0; i < Max; i++ ) Kind[i] = 0;
			Hot = 0;
			Started = true; Picked = -1; Carried = -1; Shown = -1; Dragged = -1; RingDeck = -1;
			if ( TestSquad )
			{
				int low = Stronghold.Index( 1, 0, 0 ), side = Stronghold.Index( 1, 2, 0 );
				if ( fort.Kind[low] == 0 ) low = Stronghold.Core;
				if ( fort.Kind[side] == 0 ) side = Stronghold.Core;
				Enlist( Rifle, low, 0 ); Enlist( Pistol, low, 1 ); Enlist( Engineer, low, 2 );
				int thrower = Enlist( Grenadier, side, side == low ? 3 : 1 );
				Target[thrower] = new Vector4( 13f, 0f, 9f, 1f );
				if ( fort.GunCell != low ) { Enlist( Rocketeer, fort.GunCell, 0 ); Enlist( Rifle, fort.GunCell, 1 ); }
				Level[0] = 2;
			}
		}

		Count = 0; Sweepers = 0;
		for ( int i = 0; i < Max; i++ ) { if ( Kind[i] == Sweeper ) Sweepers++; else if ( Kind[i] != 0 ) Count++; }
		var guns = Scene.First<Turrets>();
		for ( int c = 0; c < Stronghold.Cells; c++ ) Within[c] = c >= Storey && (fort.GunCell == c - Storey || (guns.IsValid() && guns.On( c - Storey ) >= 0)) ? 1 : 0;
		for ( int i = 0; i < Max; i++ ) if ( Kind[i] != 0 && Cell[i] + Storey < Stronghold.Cells ) Within[Cell[i] + Storey]++;
		var spitters = Scene.First<Horde>();
		var state = Scene.First<Game>();
		for ( int i = 0; i < Max; i++ )
		{
			if ( Kind[i] == 0 ) { Wound[i] = 0f; continue; }
			if ( !state.IsValid() || state.Phase != Game.Fighting || !spitters.IsValid() ) { Wound[i] = max( Wound[i] - 12f * dt, 0f ); continue; }
			var me = new Vector3( At[i].x, At[i].y, At[i].z );
			for ( int z = 0; z < spitters.Used; z++ )
			{
				if ( spitters.State[z] != Horde.Attacking || spitters.Kind[z] != Horde.Spitter ) continue;
				var gap = spitters.Feet( z ) - me;
				if ( dot( gap, gap ) < 13f * 13f ) Wound[i] += 3.5f * dt;
			}
			if ( Wound[i] >= 100f )
			{
				Kind[i] = 0; Wound[i] = 0f;
				if ( Picked == i ) Picked = -1;
				if ( Carried == i ) Carried = -1;
				Sfx.Flat( BaseSounds.StructureBreak, 0.6f, 1.4f );
			}
		}
		for ( int i = 0; i < Max; i++ ) if ( Kind[i] != 0 ) Step( i, now, dt );

		int deck = fort.Building && fort.Selected >= 0 && fort.Kind[fort.Selected] != 0 ? fort.Selected : -1;
		if ( Picked >= 0 && Kind[Picked] == 0 ) Picked = -1;
		if ( Carried >= 0 && Kind[Carried] == 0 ) Carried = -1;
		if ( !fort.Building ) { Picked = -1; Carried = -1; }
		if ( deck != Shown )
		{
			if ( deck >= 0 )
			{
				if ( Picked >= 0 && Cell[Picked] != deck ) Carried = Picked;
				else if ( Carried >= 0 && Cell[Carried] == deck ) Carried = -1;
				Picked = -1;
				for ( int s = Spots - 1; s >= 0; s-- ) { int who = Holder( deck, s ); if ( who >= 0 ) Picked = who; }
			}
			Shown = deck; Hot = 0;
		}
		RingDeck = Shown;
		if ( fort.Asked >= 0 && now - fort.AskedAt < 0.3f && Kind[fort.Asked] != 0 && Cell[fort.Asked] == Shown ) Picked = fort.Asked;

		Preview = false;
		PickedReach = new Vector4( 0f, 0f, 0f, 0f );
		PreviewBlast = Blast( Grenadier );
		if ( Picked >= 0 && Kind[Picked] < Engineer )
		{
			var home = Home( Cell[Picked], Spot[Picked] );
			float reach = Reach( Kind[Picked], Stronghold.Level( Cell[Picked] ) ), high = home.y + 1.45f;
			PickedReach = new Vector4( home.x, home.z, sqrt( max( reach * reach - high * high, 1f ) ), 1f );
		}

		var fx = Scene.First<SyntyEffects>();
		if ( fx.IsValid() && fx.Open ) return;
		var tree = Scene.First<TechTree>();
		if ( tree.IsValid() && tree.Open ) return;

		Want = 0; WantSeat = 0;
		if ( Shown != ShownWas ) { if ( ShownWas < 0 ) OpenAt = Time.Now; ShownWas = Shown; }
		if ( Hot != 0 && Hot != Warmed ) { Warmed = Hot; Warm = Vector2.Zero; }
		Warm = Motion.Spring( Warm, Hot != 0 && Hot == Warmed ? 1f : 0f, min( Time.Delta, 0.05f ) );
		Ui.Begin();
		var mouse = Mouse(); var view = View(); int pointer = Pointer(); bool covered = Covered();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		if ( Gsx.Begin() ) Gsx.Mount( Hud() );
		Ui.End();

		if ( Shown >= 0 )
		{
			for ( int k = 1; k <= Tiles; k++ ) if ( Shows( k ) && sgKeyPressed( Codes[k] ) > 0.5f ) Want = k;
			if ( WantSeat > 0 )
			{
				int who = Holder( Shown, WantSeat - 1 );
				if ( who >= 0 ) { Picked = who; Hit = 6100 + WantSeat - 1; HitAt = Time.Now; Refused = false; Say( BaseSounds.Select, 0.6f, 1f ); }
			}
			if ( Want > 0 ) { Hit = 6000 + Want; HitAt = Time.Now; Refused = !Can( Want, Shown ); Do( Want, Shown ); }
		}

		bool pointing = (pointer & 1) == 0 && (pointer & 2) != 0 && view.x > 2f && !covered && Hot == 0 && fort.Hot == 0;
		var eye = Isl.FromSbox( Camera.Main.WorldPosition );
		var rot = Camera.Main.WorldRotation;
		float tanHalf = MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ), aspect = view.x / max( view.y, 1f );
		var ray = normalize( Isl.DirFromSbox( rot.Forward ).Normal + Isl.DirFromSbox( rot.Right ).Normal * ((mouse.x / max( view.x, 1f ) * 2f - 1f) * tanHalf * aspect) + Isl.DirFromSbox( rot.Up ).Normal * ((1f - mouse.y / max( view.y, 1f ) * 2f) * tanHalf) );
		if ( fort.Building && pointing && sgKeyPressed( Keys.MouseLeft ) > 0.5f && fort.HoverWho >= 0 ) { Dragged = fort.HoverWho; DragFrom = mouse; }
		if ( Dragged >= 0 && (Kind[Dragged] == 0 || !fort.Building) ) Dragged = -1;
		if ( Dragged >= 0 )
		{
			int drop = fort.HoverCell >= 0 && fort.Kind[fort.HoverCell] != 0 && length( mouse - DragFrom ) > 14f ? fort.HoverCell : -1;
			if ( drop >= 0 ) RingDeck = drop;
			if ( !sgKeyDown( Keys.MouseLeft ) )
			{
				if ( drop >= 0 )
				{
					var deckAt = Stronghold.Deck( drop );
					var on = eye + ray * (ray.y < -1e-3f ? (deckAt.y - eye.y) / ray.y : 0f) - deckAt;
					int best = -1;
					float least = 1e9f;
					for ( int spot = 0; spot < Spots; spot++ )
					{
						int who = Holder( drop, spot );
						if ( who >= 0 && who != Dragged ) continue;
						float away = length( new Vector2( on.x - SpotAt( spot ).x, on.z - SpotAt( spot ).z ) );
						if ( away < least ) { least = away; best = spot; }
					}
					if ( best >= 0 ) { Cell[Dragged] = drop; Spot[Dragged] = best; Job[Dragged] = -1; Say( BaseSounds.Order, 0.8f, 1f ); }
					else Say( BaseSounds.Deny, 0.5f, 1f );
				}
				Dragged = -1;
			}
		}
		if ( !(fort.Building && pointing && fort.HoverCell < 0 && Picked >= 0 && Kind[Picked] == Grenadier) ) return;
		if ( ray.y > -1e-3f ) return;
		Ground = eye + ray * (-eye.y / ray.y);
		Preview = true;
		PreviewInReach = length( new Vector2( Ground.x - PickedReach.x, Ground.z - PickedReach.y ) ) <= PickedReach.z && max( abs( Ground.x ), abs( Ground.z ) ) > 8.5f;
		if ( sgKeyPressed( Keys.MouseLeft ) > 0.5f )
		{
			if ( PreviewInReach ) { Target[Picked] = new Vector4( Ground.x, 0f, Ground.z, 1f ); Say( BaseSounds.Order, 0.8f, 1f ); }
			else Say( BaseSounds.Deny, 0.5f, 1f );
		}
	}

	static Vector2 Closest( Vector3 eye, Vector3 rd, Vector3 a, Vector3 b )
	{
		var u = b - a; var w = eye - a;
		float bb = dot( rd, u ), c = dot( u, u ), d = dot( rd, w ), e = dot( u, w ), den = c - bb * bb;
		float s = den < 1e-6f ? 0f : clamp( (e - bb * d) / den, 0f, 1f );
		float t = max( bb * s - d, 0f );
		return new Vector2( length( eye + rd * t - (a + u * s) ), t );
	}

	static float Ring( Vector2 d, float radius, float thick, float dashes, float spin )
	{
		float far = d.Length;
		float line = 1f - smoothstep( thick * 0.4f, thick, abs( far - radius ) );
		float dash = dashes > 0f ? step( 0.4f, fract( atan( d.y, d.x ) * radius / dashes + spin ) ) : 1f;
		return line * (0.3f + 0.7f * dash);
	}

	[Draw( After = Stage.Lighting )]
	Color Overlay( in ScreenPixel px )
	{
		if ( !Started || (Count == 0 && !Preview && RingDeck < 0) || (Scene.First<Menu>().IsValid() && Scene.First<Menu>().Up) ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		var p = eye + rd * depth;
		var col = px.Color.Rgb;
		float now = Time.Now;
		bool ground = depth < 1e5f && p.y < 0.3f;
		var flat = new Vector2( p.x, p.z );
		var fx = Scene.First<SyntyEffects>();
		bool markers = !(fx.IsValid() && fx.SquadMarkersOff);

		for ( int i = 0; i < Max; i++ )
		{
			int kind = Kind[i];
			if ( kind == 0 ) continue;
			var a = At[i];
			var feet = new Vector3( a.x, a.y, a.z );
			var tint = Tint( kind );
			if ( ground && kind == Grenadier && Target[i].w > 0.5f )
			{
				var d = flat - new Vector2( Target[i].x, Target[i].z );
				bool chosen = i == Picked;
				float ready = Cool[i] <= 0.3f ? 1f : 0.45f, thrown = max( 1f - (now - Shot[i]) / 0.5f, 0f );
				float lit = Ring( d, PreviewBlast, chosen ? 0.16f : 0.1f, 1.1f, now * 0.25f ) * (chosen ? 1.3f : 0.7f) * ready;
				lit += (1f - smoothstep( 0.1f, 0.22f, d.Length )) * 0.9f + (1f - smoothstep( 0f, PreviewBlast, d.Length )) * (0.05f + 0.3f * thrown);
				col += new Vector3( 1f, 0.55f, 0.18f ) * lit;
			}
			if ( ground && kind == Grenadier && Burns[i] < 3 && now > Burn[i].w && !(fx.IsValid() && fx.SquadFireOff) )
			{
				var d = flat - new Vector2( Burn[i].x, Burn[i].z );
				float left = clamp( 1f - (now - Burn[i].w) / 3.2f, 0f, 1f );
				float lick = 0.6f + 0.4f * sin( now * 17f + d.x * 5f ) * sin( now * 13f + d.y * 6f );
				col += new Vector3( 1f, 0.38f, 0.08f ) * (1f - smoothstep( PreviewBlast * 0.3f, PreviewBlast, d.Length )) * lick * left * 0.8f;
			}
			if ( !markers ) continue;
			var body = Closest( eye, rd, feet + new Vector3( 0f, 0.2f, 0f ), feet + new Vector3( 0f, 1.35f, 0f ) );
			if ( body.y < depth + 0.1f )
			{
				float solid = 1f - smoothstep( 0.17f, 0.21f, body.x );
				col = mix( col, tint * (i == Picked ? 1.1f : 0.55f), solid );
			}
			var head = feet + new Vector3( 0f, 1.62f, 0f );
			float along = dot( head - eye, rd );
			if ( along > 0f && along < depth + 0.1f ) col = mix( col, tint * 0.9f + new Vector3( 0.1f, 0.1f, 0.1f ), 1f - smoothstep( 0.15f, 0.19f, length( eye + rd * along - head ) ) );
			if ( Act[i] != Walking )
			{
				var look = Aim[i] - head;
				var nose = Closest( eye, rd, head, head + look / max( length( look ), 0.01f ) * 0.7f );
				if ( nose.y < depth + 0.1f ) col = mix( col, new Vector3( 0.05f, 0.05f, 0.05f ), 1f - smoothstep( 0.04f, 0.06f, nose.x ) );
			}
		}

		if ( RingDeck >= 0 && rd.y < -1e-3f )
		{
			float high = Stronghold.Deck( RingDeck ).y + 0.06f, t = (high - eye.y) / rd.y;
			if ( t > 0f && t < depth + 0.7f )
			{
				var on = eye + rd * t;
				for ( int s = 0; s < Spots; s++ )
				{
					var seat = Home( RingDeck, s );
					float far = length( new Vector2( on.x - seat.x, on.z - seat.z ) );
					if ( far > 0.6f ) continue;
					int who = Holder( RingDeck, s );
					bool pointed = Hot == 6100 + s;
					float joined = who >= 0 && who == Joined ? clamp( (now - JoinAt) / 0.5f, 0f, 1f ) : 1f;
					if ( joined < 1f ) col += new Vector3( 1f, 0.8f, 0.3f ) * ((1f - smoothstep( 0.36f, 0.42f, far )) * (1f - joined) * 0.9f);
					if ( pointed ) col += new Vector3( 1f, 0.9f, 0.6f ) * (1f - smoothstep( 0.03f, 0.08f, abs( far - 0.5f - 0.04f * sin( now * 9f ) ) )) * (0.9f + 0.4f * sin( now * 9f ));
					col += (who < 0 ? new Vector3( 0.75f, 0.9f, 0.65f ) * 0.55f : who == Picked ? new Vector3( 1f, 0.78f, 0.3f ) * 1.5f : Tint( Kind[who] ) * 0.8f) * (1f - smoothstep( 0.03f, 0.07f, abs( far - 0.42f ) ));
				}
			}
		}
		if ( ground && PickedReach.w > 0.5f )
			col += new Vector3( 0.5f, 0.85f, 1f ) * Ring( flat - new Vector2( PickedReach.x, PickedReach.y ), PickedReach.z, 0.18f, 3f, now * 0.15f ) * 0.4f;
		if ( ground && Preview )
		{
			var d = flat - new Vector2( Ground.x, Ground.z );
			var tint = PreviewInReach ? new Vector3( 1f, 0.8f, 0.4f ) : new Vector3( 1f, 0.25f, 0.2f );
			col += tint * (Ring( d, PreviewBlast, 0.14f, 0f, 0f ) * (0.8f + 0.2f * sin( now * 6f )) + (1f - smoothstep( 0f, PreviewBlast, d.Length )) * 0.12f + (1f - smoothstep( 0.08f, 0.18f, d.Length )));
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
