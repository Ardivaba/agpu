using static Sandbox.Gpu.Glsl;

/// <summary>
/// What a room is for. Every room has three orders: the first from the day it is built, the second once its research
/// is done, the third from wave eight. This keeps what the orders cost, how long they last and when they are ready
/// again, the lab's long study, and the bioplant's store of biomass; the others ask it how hard to push.
/// </summary>
[Title( "Works" ), Category( "Base Defense" ), Icon( "bolt" ), Order( 22 )]
public sealed class Works : GpuComponent
{
	public const int Orders = 15, LateWave = 8, MaxDesks = 4, MaxQueue = 2;
	public const int Study = 0, NightShift = 1, FieldNotes = 2, PatchUp = 3, Redline = 4, ColdBelts = 5, Rally = 6, FocusFire = 7, Overwatch = 8, Siren = 9, Airstrike = 10, SalvageRun = 11, Render = 12, Pumps = 13, Transfusion = 14;
	public const float StudySeconds = 75f, Load = 30f, Transfused = 40f;
	static readonly string[] Name = { "LONG STUDY", "NIGHT SHIFT", "FIELD NOTES", "PATCH UP", "REDLINE", "COLD BELTS", "RALLY", "FOCUS FIRE", "OVERWATCH", "SIREN", "AIRSTRIKE", "SALVAGE RUN", "RENDER", "PUMPS", "TRANSFUSION" };
	static readonly string[] Does = {
		"PICK AN UPGRADE: HALF PRICE, PAID WHEN DONE, 75 S LATER", "HALVES THE TIME LEFT ON EVERY STUDY", "ONE MORE CARD IN THE NEXT DEAL",
		"EVERY CELL AND BARRICADE GETS 30% OF ITS HEALTH BACK", "SENTRIES FIRE HALF AGAIN AS FAST FOR 20 S", "THE PRIMARY GUN BUILDS NO HEAT FOR 12 S",
		"SURVIVORS FIRE 40% FASTER FOR 20 S", "SURVIVORS HIT HALF AGAIN AS HARD FOR 20 S", "SURVIVORS REACH 35% FURTHER FOR 30 S",
		"THE DEAD MOVE 40% SLOWER FOR 10 S", "THREE BOMBS ON THE THICKEST CROWD", "A SCAVENGING PARTY BRINGS BACK 15 SCRAP A WAVE SURVIVED",
		"TURNS ALL THE BIOMASS IN STORE INTO SCRAP", "SWEEPERS WORK TWICE AS FAST FOR 30 S", "40 BIOMASS GIVES EVERY CELL 40% OF ITS HEALTH BACK" };
	static readonly string[] About = {
		"WHERE RESEARCH IS DONE. EVERY LAB AFTER THE FIRST TAKES", "10% OFF RESEARCH, AND EVERY LAB RUNS A STUDY OF ITS OWN.",
		"WHERE ENGINEERS WORK FROM. EVERY WORKSHOP", "MAKES ALL REPAIRS 25% FASTER.",
		"WHERE THE SQUAD SLEEPS. EVERY BARRACKS", "HOUSES THREE MORE SURVIVORS.",
		"THE HEART OF THE BASE. IF IT FALLS, THE RUN IS OVER.", "IT CALLS IN HELP FROM OUTSIDE.",
		"RENDERS BLOOD INTO SCRAP. ITS SWEEPERS BRING BLOOD", "IN FROM THE FIELD, TWO SWEEPERS A PLANT." };
	static readonly int[] Price = { 0, 40, 80, 35, 50, 60, 30, 45, 60, 30, 90, 0, 0, 40, 0 };
	static readonly float[] Wait = { 0f, 20f, 0f, 40f, 60f, 60f, 45f, 60f, 75f, 50f, 60f, 120f, 0f, 60f, 30f };
	static readonly float[] Lasts = { 0f, 0f, 0f, 0f, 20f, 12f, 20f, 20f, 30f, 10f, 0f, 0f, 0f, 30f, 0f };
	static readonly int[] Glyph = { HudKit.Lab, HudKit.Clock, HudKit.Star, HudKit.Health, HudKit.Fire, HudKit.Clock, HudKit.Speed, HudKit.Target, HudKit.Range, HudKit.Danger, HudKit.Explosive, HudKit.Crate, HudKit.Money, HudKit.Speed, HudKit.Medic };
	static readonly int[] Needs = { -1, Tech.NightShift, -1, -1, Tech.Redline, -1, -1, Tech.FocusFire, -1, -1, Tech.Airstrike, -1, -1, Tech.Pumps, -1 };
	static readonly string[] Caps = { "1", "2", "3" };
	static readonly int[] Codes = { 49, 50, 51 };

	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";
	[Property] public float TestBiomass { get; set; }
	[Local, Size( Orders )] public float[] ReadyAt;
	[Local, Size( Orders )] public float[] Until;
	[Local, Size( Orders )] public float[] DoneAt;
	[Local] public bool Started;
	[Local] public float Now;
	[Local] public float SquadRate;
	[Local] public float SquadHarm;
	[Local] public float SquadReach;
	[Local] public float SentryRate;
	[Local] public float Heat;
	[Local] public float Slow;
	[Local] public float Haste;
	[Local] public int Armed;
	[Local, Size( MaxDesks )] public int[] StudyId;
	[Local, Size( MaxDesks )] public int[] StudyCost;
	[Local, Size( MaxDesks )] public float[] StudyLeft;
	[Local] public int Studies;
	[Local] public int Desks;
	[Local] public float Soonest;
	[Local, Size( MaxQueue )] public int[] QueueId;
	[Local, Size( MaxQueue )] public int[] QueueCost;
	[Local] public int Queued;
	[Local, Size( Orders )] public int[] Slot;
	[Local] public int Listed;
	[Local] public bool Quick;
	[Local] public int ExtraCard;
	[Local] public float Biomass;
	[Local] public float BiomassAt;
	[Local] public int Plant;
	[Local] public int Hot;
	[Local] public int Want;
	[Local] public int Refused;
	[Local] public float RefusedAt;
	[Local] public int Shown;
	[Local] public float ShownAt;
	[Local] public int Heard;
	[Local] public int Fired;
	[Local] public int Restarted;
	[Local] public bool Running;
	[Local] public float Hauled;
	[Local] public int Learned;

	public static float Rate() { var w = Scene.First<Works>(); return w.IsValid() && w.Started ? w.SquadRate : 1f; }
	public static float Harm() { var w = Scene.First<Works>(); return w.IsValid() && w.Started ? w.SquadHarm : 1f; }
	public static float Reach() { var w = Scene.First<Works>(); return w.IsValid() && w.Started ? w.SquadReach : 1f; }
	public static float Sentries() { var w = Scene.First<Works>(); return w.IsValid() && w.Started ? w.SentryRate : 1f; }
	public static float Heating() { var w = Scene.First<Works>(); return w.IsValid() && w.Started ? w.Heat : 1f; }
	public static float Slowing() { var w = Scene.First<Works>(); return w.IsValid() && w.Started ? w.Slow : 1f; }
	public static float Hurry() { var w = Scene.First<Works>(); return w.IsValid() && w.Started ? w.Haste : 1f; }
	public static bool Lending() { var w = Scene.First<Works>(); return w.IsValid() && w.Armed != 0; }
	public static int Cards() { var w = Scene.First<Works>(); return w.IsValid() ? w.ExtraCard : 0; }

	[Message] public void Begin( int id, int cost )
	{
		int desk = -1;
		for ( int k = 0; k < MaxDesks; k++ ) { if ( StudyId[k] == id ) desk = MaxDesks; else if ( desk < 0 && k < Desks && StudyId[k] < 0 ) desk = k; }
		for ( int k = 0; k < Queued; k++ ) if ( QueueId[k] == id ) desk = MaxDesks;
		if ( desk >= MaxDesks || (desk < 0 && Queued >= MaxQueue) ) { Sfx.Flat( BaseSounds.Deny, 0.6f, 1f ); return; }
		if ( desk < 0 ) { QueueId[Queued] = id; QueueCost[Queued] = cost; Queued++; Armed = 0; }
		else { StudyId[desk] = id; StudyCost[desk] = cost; StudyLeft[desk] = StudySeconds; Armed = 0; Studies++; }
		var tree = Scene.First<TechTree>();
		if ( tree.IsValid() && tree.Open ) tree.Toggle();
		Sfx.Flat( BaseSounds.Stamp, 0.7f, 1f );
	}
	[Message] public void Deliver( float amount ) { Biomass += amount; Hauled += amount; BiomassAt = Now; }
	[Message] public void Dealt() { ExtraCard = 0; }

	bool Open( int order )
	{
		var game = Scene.First<Game>();
		int slot = order % 3;
		return slot == 0 || (slot == 1 ? game.Tech[Needs[order]] > 0 : game.Wave >= LateWave);
	}
	bool Busy( int order ) => Now < ReadyAt[order];
	bool Fits( int order )
	{
		var game = Scene.First<Game>();
		if ( !Open( order ) || Busy( order ) || game.Scrap < Price[order] ) return false;
		if ( order == Study ) return Desks > 0 && (Studies < Desks || Queued < MaxQueue) && Armed == 0;
		if ( order == NightShift ) return Studies > 0;
		if ( order == FieldNotes ) return ExtraCard == 0;
		if ( order == Render ) return Biomass >= 1f;
		if ( order == Transfusion ) return Biomass >= Transfused;
		if ( order == Airstrike ) { var horde = Scene.First<Horde>(); return horde.IsValid() && horde.Alive > 0; }
		return true;
	}

	void Mend( float share )
	{
		var fort = Scene.First<Stronghold>();
		for ( int cell = 0; cell < Stronghold.Cells; cell++ ) if ( fort.Kind[cell] != 0 ) fort.Repair( cell, fort.MaxHp( cell ) * share );
	}

	void Bomb()
	{
		var horde = Scene.First<Horde>();
		var ordnance = Scene.First<Ordnance>();
		int best = -1, most = -1, seen = min( horde.Used, 96 );
		for ( int i = 0; i < seen; i++ )
		{
			if ( horde.State[i] != Horde.Walking && horde.State[i] != Horde.Attacking ) continue;
			int near = 0;
			for ( int k = 0; k < seen; k++ )
				if ( (horde.State[k] == Horde.Walking || horde.State[k] == Horde.Attacking) && length( new Vector2( horde.At[k].x - horde.At[i].x, horde.At[k].z - horde.At[i].z ) ) < 6f ) near++;
			if ( near > most ) { most = near; best = i; }
		}
		if ( best < 0 || !ordnance.IsValid() ) return;
		var at = new Vector3( horde.At[best].x, 0f, horde.At[best].z );
		var along = normalize( new Vector3( at.z, 0f, -at.x ) + new Vector3( 0.001f, 0f, 0f ) );
		for ( int k = -1; k <= 1; k++ ) ordnance.Grenade( at + along * (k * 4f) + new Vector3( -along.x * 30f, 46f, -along.z * 30f ), at + along * (k * 4f), 1.1f + 0.22f * (k + 1), 6.5f, 420f );
	}

	void Run( int order )
	{
		var game = Scene.First<Game>();
		var fort = Scene.First<Stronghold>();
		var hud = Scene.First<GameHud>();
		if ( !Fits( order ) ) { Refused = order + 1; RefusedAt = Now; Sfx.Flat( BaseSounds.Deny, 0.5f, 1f ); return; }
		if ( Price[order] > 0 ) game.Spend( Price[order] );
		ReadyAt[order] = Now + Wait[order]; Until[order] = Now + Lasts[order]; DoneAt[order] = Now; Fired++;
		int room = Shown >= 0 ? Shown : Room( order / 3 + Stronghold.Lab );
		var from = Stronghold.Corner( max( room, 0 ) ) + new Vector3( 2.5f, 1.6f, 2.5f );
		if ( order == Study )
		{
			Armed = 1;
			var tree = Scene.First<TechTree>();
			if ( tree.IsValid() && !tree.Open ) tree.Toggle();
		}
		else if ( order == NightShift ) { for ( int k = 0; k < MaxDesks; k++ ) StudyLeft[k] *= 0.5f; }
		else if ( order == FieldNotes ) ExtraCard = 1;
		else if ( order == PatchUp )
		{
			Mend( 0.3f );
			for ( int i = 0; i < Stronghold.Barriers; i++ ) fort.RepairBarrier( i, fort.BarrierMax() * 0.3f );
		}
		else if ( order == Airstrike ) Bomb();
		else if ( order == SalvageRun ) { int pay = 15 * max( game.Wave, 1 ); game.Earn( pay ); if ( hud.IsValid() ) hud.Fly( from, pay ); }
		else if ( order == Render ) { int pay = (int)Biomass; game.Earn( pay ); Biomass -= pay; BiomassAt = Now; if ( hud.IsValid() ) hud.Fly( from, pay ); }
		else if ( order == Transfusion ) { Biomass -= Transfused; BiomassAt = Now; Mend( 0.4f ); }
		Sfx.Flat( order == Siren || order == Airstrike ? BaseSounds.Klaxon : order == Render || order == SalvageRun ? BaseSounds.Tally : BaseSounds.Upgrade + Fired % BaseSounds.UpgradeCount, 0.8f, order == Study ? 1.1f : 1f );
	}

	Element Tile( int order )
	{
		var game = Scene.First<Game>();
		int slot = order % 3, id = order + 1;
		bool hot = Hot == id, open = Open( order ), busy = Busy( order ), fits = Fits( order ), live = Now < Until[order] && Lasts[order] > 0f, no = Refused == id && Now - RefusedAt < 0.22f;
		bool choosing = order == Study && Armed != 0, study = choosing || (order == Study && Studies > 0 && Studies >= Desks && Queued >= MaxQueue);
		float come = (Now - ShownAt - 0.05f - slot * 0.04f) / 0.24f, since = Now - DoneAt[order], left = ReadyAt[order] - Now;
		float fill = live ? (Until[order] - Now) / max( Lasts[order], 1f ) : busy ? left / max( Wait[order], 1f ) : study && !choosing ? Soonest / StudySeconds : 0f;
		var tint = no ? Ui.Hex( "#d5402b" ) : !open ? Ui.Hex( "#5f6c7e" ) : live || study ? Ui.Hex( "#b8862a" ) : busy ? Ui.Hex( "#3a4a60" ) : hot ? Ui.Hex( "#2c5f8a" ) : Ui.Hex( "#14233a" );
		return
			<button class={hot ? "wk-tile wk-tile-hot" : "wk-tile"} style={{ TranslateY = 22f * (1f - Motion.Back( come )), Opacity = clamp( come * 3f, 0f, 1f ), TranslateX = no ? Motion.Shake( Now - RefusedAt ) : 0f, Scale = Motion.Press( since ) }} onMouseEnter={() => { Hot = id; Heard = 1; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Node )} style={{ Left = 0f, Top = 0f, Width = 132f, Height = 132f, Tint = tint, Opacity = 0.96f }} />
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Frame )} style={{ Left = 0f, Top = 0f, Width = 132f, Height = 132f, Tint = Ui.Hex( "#f6c12c" ), Opacity = hot && open ? 1f : 0f }} />
				<img src={Kit} uv={HudKit.At( open ? Glyph[order] : HudKit.Lock )} style={{ Width = 44f, Height = 44f, Tint = Ui.Hex( "#f4e7c6" ), Opacity = open ? 1f : 0.7f }} />
				<span class="wk-tile-text">{Name[order]}</span>
				{!open && slot == 1 && <span class="wk-tile-text wk-dim">RESEARCH</span>}
				{!open && slot == 2 && <span class="wk-tile-text wk-dim">WAVE {LateWave}</span>}
				{open && live && <span class="wk-tile-text">{MathF.Ceiling( Until[order] - Now )} S</span>}
				{open && !live && busy && <span class="wk-tile-text wk-dim">{MathF.Ceiling( left )} S</span>}
				{open && !live && !busy && study && !choosing && <span class="wk-tile-text">{MathF.Ceiling( Soonest )} S</span>}
				{open && !busy && order == Study && !study && <span class="wk-tile-text wk-gold">{Studies + Queued} / {Desks + MaxQueue}</span>}
				{open && !live && !busy && choosing && <span class="wk-tile-text">CHOOSE</span>}
				{open && !live && !busy && !study && Price[order] > 0 && <span class={game.Scrap >= Price[order] ? "wk-tile-text wk-gold" : "wk-tile-text wk-short"}>{Price[order]}</span>}
				{open && !busy && order == SalvageRun && <span class="wk-tile-text wk-gold">+{15 * max( game.Wave, 1 )}</span>}
				{open && !busy && order == Render && <span class={fits ? "wk-tile-text wk-gold" : "wk-tile-text wk-dim"}>+{(int)Biomass}</span>}
				{open && !busy && order == Transfusion && <span class={fits ? "wk-tile-text wk-gold" : "wk-tile-text wk-short"}>{Transfused:F0} BIO</span>}
				{fill > 0f && <div class="wk-bar"><div class={live || study ? "wk-bar-fill wk-bar-live" : "wk-bar-fill"} style={{ Width = 64f * clamp( fill, 0f, 1f ) }} /></div>}
				<div class="sh-key" style={{ Opacity = open ? 1f : 0.45f }}><span class="sh-key-text">{Caps[slot]}</span></div>
			</button>;
	}

	Element Panel()
	{
		var fort = Scene.First<Stronghold>();
		int kind = fort.Kind[Shown], row = kind - Stronghold.Lab, first = row * 3;
		float rise = clamp( (Now - ShownAt) / 0.2f, 0f, 1f ), slid = 1f - (1f - rise) * (1f - rise), wide = 580f;
		int rows = kind == Stronghold.Lab ? Studies + Queued : 0;
		float more = 23f * max( rows - 4, 0 ), tall = 292f + more;
		bool told = Hot > first && Hot <= first + 3;
		bool plant = kind == Stronghold.Bioplant, lab = kind == Stronghold.Lab && Studies > 0 && !told;
		return
			<div class="wk-panel" style={{ Left = 40f - 30f * (1f - slid), Top = 196f, Height = tall, Opacity = rise }}>
				<div class="pk-wrap" style={{ Left = 0f, Top = 0f, Width = wide, Height = tall }}>
					{for ( int k = 0; k < 9; k++ ) <img class="pk-img" src={Print} uv={PrintKit.Nine( k % 3, k / 3 )} style={{ Left = k % 3 == 0 ? 0f : k % 3 == 1 ? 32f : wide - 32f, Top = k / 3 == 0 ? 0f : k / 3 == 1 ? 32f : tall - 32f, Width = k % 3 == 1 ? wide - 64f : 32f, Height = k / 3 == 1 ? tall - 64f : 32f, Tint = Ui.Hex( "#f4e7c6" ) }} />}
				</div>
				<div class="wk-words" style={{ Height = 96f + more }}>
					{!told && !lab && <span class="wk-line">{About[row * 2]}</span>}
					{!told && !lab && <span class="wk-line">{About[row * 2 + 1]}</span>}
					{told && <span class="wk-name">{Name[Hot - 1]}</span>}
					{told && <span class="wk-line wk-red">{Does[Hot - 1]}</span>}
					{plant && <row class="wk-store"><img src={Kit} uv={HudKit.At( HudKit.Medic )} style={{ Width = 30f, Height = 30f, Tint = Ui.Hex( "#d5402b" ) }} /><span class="wk-num" style={{ Scale = Motion.Pop( Now - BiomassAt, 0.3f ) }}>{(int)Biomass}</span><span class="wk-line">BIOMASS IN STORE</span></row>}
					{for ( int k = 0; k < MaxDesks; k++ ) if ( lab && StudyId[k] >= 0 ) <Desk desk={k} />}
					{for ( int k = 0; k < MaxQueue; k++ ) if ( lab && k < Queued ) <Waiting place={k} />}
				</div>
				<row class="wk-tiles">{for ( int k = 0; k < 3; k++ ) <Tile order={first + k} />}</row>
			</div>;
	}

	Element Desk( int desk )
	{
		var game = Scene.First<Game>();
		int id = StudyId[desk];
		bool waits = StudyLeft[desk] <= 0f;
		return
			<row class="wk-desk">
				<img src={Kit} uv={HudKit.At( Tech.Icon[id] )} style={{ Width = 22f, Height = 22f, Tint = Ui.Hex( "#14233a" ) }} />
				<span class="wk-line wk-navy wk-desk-name">{Tech.Name[id]}</span>
				<div class="wk-desk-bar"><div class="wk-desk-fill" style={{ Width = 90f * (1f - clamp( StudyLeft[desk] / StudySeconds, 0f, 1f )) }} /></div>
				<span class="wk-line wk-desk-time">{MathF.Ceiling( StudyLeft[desk] )} S</span>
				<img src={Kit} uv={HudKit.At( HudKit.Scrap )} style={{ Width = 20f, Height = 20f, Tint = waits && game.Scrap < StudyCost[desk] ? Ui.Hex( "#d5402b" ) : Ui.Hex( "#4a5a70" ) }} />
				<span class={waits && game.Scrap < StudyCost[desk] ? "wk-line wk-red" : "wk-line"}>{StudyCost[desk]}</span>
			</row>;
	}

	Element Waiting( int place ) =>
		<row class="wk-desk">
			<img src={Kit} uv={HudKit.At( Tech.Icon[QueueId[place]] )} style={{ Width = 22f, Height = 22f, Tint = Ui.Hex( "#4a5a70" ) }} />
			<span class="wk-line wk-desk-name">{Tech.Name[QueueId[place]]}</span>
			<div class="wk-desk-bar" />
			<span class="wk-line wk-desk-time">NEXT</span>
			<img src={Kit} uv={HudKit.At( HudKit.Scrap )} style={{ Width = 20f, Height = 20f, Tint = Ui.Hex( "#4a5a70" ) }} />
			<span class="wk-line">{QueueCost[place]}</span>
		</row>;

	int Room( int kind )
	{
		var fort = Scene.First<Stronghold>();
		for ( int cell = 0; cell < Stronghold.Cells; cell++ ) if ( fort.Kind[cell] == kind ) return cell;
		return -1;
	}

	Element Fast( int order )
	{
		var game = Scene.First<Game>();
		int id = order + 1, place = Slot[order];
		bool hot = Hot == id, busy = Busy( order ), fits = Fits( order ), live = Now < Until[order] && Lasts[order] > 0f, no = Refused == id && Now - RefusedAt < 0.22f;
		bool full = order == Study && !fits && !busy;
		float since = Now - DoneAt[order], left = ReadyAt[order] - Now;
		var tint = no ? Ui.Hex( "#d5402b" ) : live ? Ui.Hex( "#b8862a" ) : busy || full ? Ui.Hex( "#3a4a60" ) : hot ? Ui.Hex( "#2c5f8a" ) : Ui.Hex( "#14233a" );
		return
			<button class="wk-quick" style={{ TranslateY = hot ? -4f : 0f, TranslateX = no ? Motion.Shake( Now - RefusedAt ) : 0f, Scale = Motion.Press( since ) }} onMouseEnter={() => { Hot = id; Heard = 1; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Node )} style={{ Left = 0f, Top = 0f, Width = 76f, Height = 76f, Tint = tint, Opacity = 0.96f }} />
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Frame )} style={{ Left = 0f, Top = 0f, Width = 76f, Height = 76f, Tint = Ui.Hex( "#f6c12c" ), Opacity = hot ? 1f : 0f }} />
				<img src={Kit} uv={HudKit.At( Glyph[order] )} style={{ Width = 30f, Height = 30f, Tint = Ui.Hex( "#f4e7c6" ), Opacity = busy && !live ? 0.5f : 1f }} />
				{live && <span class="wk-tile-text">{MathF.Ceiling( Until[order] - Now )} S</span>}
				{!live && busy && <span class="wk-tile-text wk-dim">{MathF.Ceiling( left )} S</span>}
				{!live && !busy && order == Study && <span class="wk-tile-text wk-gold">{Studies + Queued} / {Desks + MaxQueue}</span>}
				{!live && !busy && order == SalvageRun && <span class="wk-tile-text wk-gold">+{15 * max( game.Wave, 1 )}</span>}
				{!live && !busy && order == Render && <span class={fits ? "wk-tile-text wk-gold" : "wk-tile-text wk-dim"}>+{(int)Biomass}</span>}
				{!live && !busy && order == Transfusion && <span class={fits ? "wk-tile-text wk-gold" : "wk-tile-text wk-short"}>{Transfused:F0} BIO</span>}
				{!live && !busy && Price[order] > 0 && <span class={game.Scrap >= Price[order] ? "wk-tile-text wk-gold" : "wk-tile-text wk-short"}>{Price[order]}</span>}
				{place < 10 && <div class="wk-quick-key"><span class="wk-quick-key-text">{(place + 1) % 10}</span></div>}
			</button>;
	}

	Element Bar()
	{
		bool told = Hot > 0 && Hot <= Orders && Slot[Hot - 1] >= 0;
		int at = told ? Slot[Hot - 1] : 0;
		return
			<div class="wk-quick-root">
				<row class="wk-quick-row" style={{ Left = 40f, Top = 888f }}>{for ( int k = 0; k < Orders; k++ ) if ( Slot[k] >= 0 ) <Fast order={k} />}</row>
				{told && <div class="wk-tip" style={{ Left = min( 40f + 82f * at, 700f ), Top = 796f, Width = 640f, Height = 76f }}><span class="wk-tip-name">{Name[Hot - 1]}</span><span class="wk-chip-text wk-gold">{Does[Hot - 1]}</span></div>}
			</div>;
	}

	Element Learning( int desk ) =>
		<row class="wk-chip"><img src={Kit} uv={HudKit.At( HudKit.Lab )} style={{ Width = 24f, Height = 24f, Tint = Ui.Hex( "#f6c12c" ) }} /><span class="wk-chip-text">{Tech.Name[StudyId[desk]]}</span><span class="wk-chip-text wk-gold">{MathF.Ceiling( StudyLeft[desk] )} S</span></row>;

	Element Chip( int order )
	{
		float left = Until[order] - Now;
		return
			<row class="wk-chip" style={{ Scale = Motion.Pop( Now - DoneAt[order], 0.25f ), Opacity = clamp( left / 0.4f, 0f, 1f ) }}>
				<img src={Kit} uv={HudKit.At( Glyph[order] )} style={{ Width = 24f, Height = 24f, Tint = Ui.Hex( "#f6c12c" ) }} />
				<span class="wk-chip-text">{Name[order]}</span>
				<span class="wk-chip-text wk-gold">{MathF.Ceiling( left )} S</span>
			</row>;
	}

	Element Chips() =>
		<row class="wk-chips" style={{ Left = 40f, Top = Shown >= 0 ? 500f : 196f }}>
			{for ( int k = 0; k < Orders; k++ ) if ( Lasts[k] > 0f && Now < Until[k] ) <Chip order={k} />}
			{for ( int k = 0; k < MaxDesks; k++ ) if ( StudyId[k] >= 0 ) <Learning desk={k} />}
		</row>;

	Element Root() => <div class="gh-hud">{Shown >= 0 && <Panel />}{Running && <Chips />}{Quick && <Bar />}</div>;

	protected override void OnUpdate()
	{
		var game = Scene.First<Game>();
		var fort = Scene.First<Stronghold>();
		if ( !game.IsValid() || !fort.IsValid() ) return;
		float dt = min( Time.Delta, 0.05f );
		Now = Time.Now;
		if ( !Started || game.Restarts != Restarted )
		{
			Started = true; Restarted = game.Restarts; Armed = 0; Studies = 0; Queued = 0;
			for ( int k = 0; k < MaxDesks; k++ ) StudyId[k] = -1;
			 ExtraCard = 0; Biomass = TestBiomass; Shown = -1; Fired = 0; BiomassAt = -10f; RefusedAt = -10f;
			for ( int k = 0; k < Orders; k++ ) { ReadyAt[k] = 0f; Until[k] = 0f; DoneAt[k] = -10f; }
		}
		SquadRate = Now < Until[Rally] ? 1.4f : 1f;
		SquadHarm = Now < Until[FocusFire] ? 1.5f : 1f;
		SquadReach = Now < Until[Overwatch] ? 1.35f : 1f;
		SentryRate = Now < Until[Redline] ? 1.5f : 1f;
		Heat = Now < Until[ColdBelts] ? 0f : 1f;
		Slow = Now < Until[Siren] ? 0.6f : 1f;
		Haste = Now < Until[Pumps] ? 2f : 1f;
		Plant = -1;
		for ( int cell = 0; cell < Stronghold.Cells; cell++ ) if ( Plant < 0 && fort.Kind[cell] == Stronghold.Bioplant ) Plant = cell;

		var tree = Scene.First<TechTree>();
		if ( Armed != 0 && tree.IsValid() && !tree.Open && Now - DoneAt[Study] > 0.5f ) { Armed = 0; ReadyAt[Study] = 0f; }
		Desks = min( fort.Rooms( Stronghold.Lab ), MaxDesks );
		Studies = 0; Soonest = StudySeconds;
		int funds = game.Scrap;
		for ( int k = 0; k < MaxDesks; k++ )
		{
			int id = StudyId[k];
			if ( id < 0 ) continue;
			StudyLeft[k] = max( StudyLeft[k] - dt, 0f );
			if ( StudyLeft[k] <= 0f && funds >= StudyCost[k] )
			{
				if ( game.Tech[id] < Tech.Max[id] ) { funds -= StudyCost[k]; game.Spend( StudyCost[k] ); game.SetTech( id, game.Tech[id] + 1 ); Learned++; Sfx.Flat( BaseSounds.Research, 0.9f, 1f ); }
				StudyId[k] = -1;
				continue;
			}
			Studies++; Soonest = min( Soonest, StudyLeft[k] );
		}
		for ( int k = 0; k < MaxDesks; k++ )
		{
			if ( Queued == 0 || k >= Desks || StudyId[k] >= 0 ) continue;
			StudyId[k] = QueueId[0]; StudyCost[k] = QueueCost[0]; StudyLeft[k] = StudySeconds; Studies++;
			for ( int q = 1; q < MaxQueue; q++ ) { QueueId[q - 1] = QueueId[q]; QueueCost[q - 1] = QueueCost[q]; }
			Queued--;
		}
		Listed = 0;
		for ( int k = 0; k < Orders; k++ )
		{
			Slot[k] = Room( k / 3 + Stronghold.Lab ) >= 0 && Open( k ) ? Listed : -1;
			if ( Slot[k] >= 0 ) Listed++;
		}

		var fx = Scene.First<SyntyEffects>();
		var ranks = Scene.First<RankTree>();
		var deal = Scene.First<Cards>();
		int pick = fort.Building && fort.Selected >= 0 && fort.Kind[fort.Selected] >= Stronghold.Lab ? fort.Selected : -1;
		bool away = game.Phase == Game.Lost || (fx.IsValid() && fx.Open) || (tree.IsValid() && tree.Open) || (ranks.IsValid() && ranks.Open) || (deal.IsValid() && deal.Pending);
		if ( away ) pick = -1;
		if ( pick != Shown ) { Shown = pick; ShownAt = Now; Hot = 0; }
		Running = Studies > 0;
		Quick = !fort.Building && !away && Listed > 0 && game.Phase != Game.Lost;
		if ( Quick && Hot > 0 && Slot[Hot - 1] < 0 ) Hot = 0;
		for ( int k = 0; k < Orders; k++ ) if ( Lasts[k] > 0f && Now < Until[k] ) Running = true;
		if ( away || (Shown < 0 && !Running && !Quick) ) { Want = 0; return; }
		if ( Quick )
		{
			for ( int k = 0; k < Orders; k++ ) if ( Slot[k] >= 0 && Slot[k] < 10 && sgKeyPressed( Slot[k] == 9 ? 48 : 49 + Slot[k] ) > 0.5f ) Want = k + 1;
			if ( Want > 0 ) Run( Want - 1 );
		}
		if ( Shown >= 0 )
		{
			int first = (fort.Kind[Shown] - Stronghold.Lab) * 3;
			for ( int k = 0; k < 3; k++ ) if ( sgKeyPressed( Codes[k] ) > 0.5f ) Want = first + k + 1;
			if ( Want > 0 ) Run( Want - 1 );
		}
		Want = 0;
		if ( Heard != 0 ) { Heard = 0; Sfx.Flat( BaseSounds.Hover, 0.25f, 1.1f ); }
		Ui.Begin();
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
