using static Sandbox.Gpu.Glsl;

public static class CardDeck
{
	public const int Stats = 30, Singles = 30, Pairs = 30, Types = Singles + Pairs, Rarities = 4, Count = Types * Rarities;
	public const int Common = 0, Rare = 1, Epic = 2, Legendary = 3;
	public const int PrimaryDamage = 0, PrimaryRate = 1, PrimaryCooling = 2, PrimaryRange = 3, PrimaryPierce = 4, PrimaryCrit = 5;
	public const int SquadDamage = 6, PistolDamage = 7, RifleDamage = 8, SquadSize = 9;
	public const int SentryDamage = 10, SentryRate = 11, SentryRange = 12, SentrySlots = 13, SentryArmour = 14;
	public const int CellHealth = 15, BarricadeHealth = 16, Scrap = 17, WaveBonus = 18, BuildCost = 19, WeakDead = 20, SelfRepair = 21;
	public const int FlakRounds = 22, Meltdown = 23, TwinFeed = 24, Interest = 25, HeatSinks = 26;
	public const int DropChance = 27, DropWorth = 28, DropCard = 29;

	public static readonly string[] StatName = { "GUN DAMAGE", "GUN FIRE RATE", "GUN COOLING", "GUN RANGE", "GUN PIERCE", "GUN CRIT CHANCE",
		"SQUAD DAMAGE", "PISTOL DAMAGE", "RIFLE DAMAGE", "SURVIVORS", "SENTRY DAMAGE", "SENTRY FIRE RATE", "SENTRY RANGE", "SENTRY GUNS", "SENTRY VS ARMOUR",
		"CELL HEALTH", "BARRICADE HEALTH", "KILL SCRAP", "SCRAP PER WAVE", "BUILD COST", "ZOMBIE HEALTH", "CELL REPAIR / SEC",
		"BURST CHANCE", "OVERHEAT BLAST", "TWIN SHOT CHANCE", "SCRAP INTEREST", "IDLE COOLING",
		"SUPPLY DROP CHANCE", "SUPPLY DROP CONTENTS", "FREE CARD FROM A SUPPLY DROP" };
	// what a common card of two stats gives of each (one of a single stat gives twice it); 0 percent, 1 metres, 2 a count (one a rarity), 3 scrap, 4 a percent taken off
	public static readonly float[] Base = { 0.05f, 0.05f, 0.05f, 1f, 1f, 0.03f, 0.05f, 0.1f, 0.08f, 1f, 0.06f, 0.05f, 1f, 1f, 0.05f, 0.08f, 0.1f, 0.05f, 10f, 0.03f, 0.02f, 0.01f, 0.03f, 0.2f, 0.05f, 0.01f, 0.1f, 0.03f, 0.08f, 0.01f };
	public static readonly int[] Unit = { 0, 0, 0, 1, 2, 0, 0, 0, 0, 2, 0, 0, 1, 2, 0, 0, 0, 0, 3, 4, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
	public static readonly float[] Worth = { 1f, 2f, 3f, 5f };
	public static readonly string[] RarityName = { "COMMON", "RARE", "VERY RARE", "LEGENDARY" };
	// a single card is named for its stat; a pair card joins two stats of one build path, or bridges two paths
	public static readonly string[] SingleName = { "HEAVIER ROUNDS", "OILED FEED", "WET RAGS", "RANGE CARD", "HARDENED TIPS", "SPOTTER", "LIVE DRILLS", "SIDEARM PRACTICE", "RIFLE RANGE", "FRESH FACES",
		"HOT LOADS", "OVERCLOCK", "TALL MOUNTS", "SPARE PARTS", "ARMOUR BELTS", "CROSS BRACING", "DUG IN POSTS", "PICKERS", "SUPPLY RUN", "OFFCUTS", "ROT", "PATCH KITS", "FLAK ROUNDS", "MELTDOWN", "TWIN FEED", "COMPOUND INTEREST", "HEAT SINKS", "RADIO BEACON", "FAT PALLETS", "MANIFEST" };
	public static readonly int[] PairA = { 0, 0, 1, 3, 4, 0, 6, 6, 7, 8, 6, 10, 10, 11, 12, 13, 15, 15, 16, 21, 17, 17, 18, 19, 0, 6, 10, 15, 20, 5 };
	public static readonly int[] PairB = { 1, 5, 2, 5, 3, 2, 9, 8, 6, 9, 7, 11, 14, 12, 13, 10, 16, 21, 21, 19, 18, 19, 9, 13, 6, 10, 15, 17, 17, 20 };
	public static readonly string[] PairName = { "BELT AND BARREL", "MARKED TARGETS", "SUSTAINED FIRE", "LONG SHOT", "THROUGH AND THROUGH", "COLD STEEL", "FULL BUNKS", "FIRE TEAM", "CLOSE QUARTERS", "RIFLE SECTION", "VETERAN CADRE",
		"AUTOLOADERS", "PIERCING BELTS", "WATCHTOWERS", "GRID EXPANSION", "KILLING FIELD", "FORTRESS", "LIVING WALLS", "MENDED FENCES", "SALVAGED FRAMES", "WAR CHEST", "THRIFT", "RECRUITING DRIVE", "MACHINE SHOP",
		"COMBINED ARMS", "MAN AND MACHINE", "HARD POINTS", "SCRAP ARMOUR", "CARRION", "CULLING" };

	public static int First( int type ) => type < Singles ? type : PairA[type - Singles];
	public static int Second( int type ) => type < Singles ? -1 : PairB[type - Singles];
	public static float Value( int stat, int rarity, bool paired ) => Unit[stat] == 2 ? rarity + 1f : Base[stat] * Worth[rarity] * (paired ? 1f : 2f);
	public static int Path( int stat ) => stat >= 27 ? 4 : stat == 24 ? 2 : stat == 25 ? 4 : stat >= 22 ? 0 : stat < 6 ? 0 : stat < 10 ? 1 : stat < 15 ? 2 : stat < 17 || stat == 21 ? 3 : stat < 20 ? 4 : 5;
	public static int Icon( int stat ) => stat >= 27 ? HudKit.Crate : stat == 24 ? HudKit.Range : stat == 25 ? HudKit.Workshop : stat >= 22 ? HudKit.Gun : stat < 6 ? HudKit.Gun : stat < 10 ? HudKit.Barracks : stat < 15 ? HudKit.Range : stat < 17 || stat == 21 ? HudKit.Guard : stat < 20 ? HudKit.Workshop : HudKit.Down;
}

[Title( "Cards" ), Category( "Base Defense" ), Icon( "style" ), Order( 29 )]
public sealed class Cards : GpuComponent
{
	public const int Hand = 5;
	const float Leave = 0.78f, Fly = 0.34f, Land = Fly * 0.55f;
	const int Bits = 16;
	static readonly float[] Note = { 1f, 1.122f, 1.26f, 1.498f, 1.682f };
	static readonly string[] Paths = { "PRIMARY GUN", "SURVIVORS", "SENTRY GUNS", "FORTIFICATION", "ECONOMY", "THE DEAD" };
	static readonly string[] Suffix = { "%", " M", "", "", "%" };
	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Sheet { get; set; } = "image:upgrade-cards:5440x1000:rgba16f";
	[Property] public bool Test { get; set; }
	[Property] public bool TestRelic { get; set; }
	[Local] public bool Started;
	[Local] public bool Pending;
	[Local] public bool Boss;
	[Local] public int Dealt;
	[Local] public int Seen;
	[Local] public int Restarted;
	[Local] public int Taken;
	[Local] public int Hot;
	[Local] public int Wanted;
	[Local] public int Heard;
	[Local] public int Owed;

	[Message] public void Bonus() { Owed++; }
	[Local] public int Chosen;
	[Local] public float ChosenAt;
	[Local] public float Wide;
	[Local] public float DealtAt;
	[Local, Size( Hand )] public int[] Offer;
	[Local, Size( Hand )] public Vector4[] Pose;
	[Local, Size( Hand )] public Vector4[] Look;
	[Local, Size( Hand )] public Vector4[] Glint;
	[Local, Size( Hand )] public float[] Warm;
	[Local, Size( Hand )] public float[] Push;
	[Local] public Vector2 Burst;
	[Local] public int Dropped;
	[Local] public bool Plain;
	[Local] public float Veil;
	[Local] public int Fresh;
	[Local] public int Stamp;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;

	static string Says( int stat, int rarity, bool paired )
	{
		int unit = CardDeck.Unit[stat];
		float v = CardDeck.Value( stat, rarity, paired ) * (unit == 0 || unit == 4 ? 100f : 1f);
		if ( unit == 4 ) return $"-{MathF.Round( v ):F0}{Suffix[unit]}";
		return $"+{MathF.Round( v ):F0}{Suffix[unit]}";
	}
	Element Line( int stat, int rarity, bool paired ) =>
		<row class="up-line"><span class="up-val">{Says( stat, rarity, paired )}</span><span class="up-says-text">{CardDeck.StatName[stat]}</span></row>;
	static Color Hue( int rarity ) => rarity == 4 ? Ui.Hex( "#3fb3a8" ) : rarity == CardDeck.Legendary ? Ui.Hex( "#f6c12c" ) : rarity == CardDeck.Epic ? Ui.Hex( "#9a6bc9" ) : rarity == CardDeck.Rare ? Ui.Hex( "#d5402b" ) : Ui.Hex( "#f4e7c6" );
	static float Sat( float v ) => clamp( v, 0f, 1f );
	static float Out( float t ) => 1f - (1f - t) * (1f - t) * (1f - t);
	static float Back( float t ) { float u = t - 1f; return 1f + u * u * (2.4f * u + 1.4f); }
	float Starts( int slot ) => DealtAt + (Boss ? 0.34f + slot * 0.2f : 0.2f + slot * 0.085f);
	int Rarity( int slot ) => Boss ? 4 : Offer[slot] % CardDeck.Rarities;

	void Take( int slot )
	{
		var game = Scene.First<Game>();
		if ( !Pending || Chosen >= 0 || slot < 0 || slot >= Dealt || !game.IsValid() ) return;
		int rarity = 4;
		if ( Boss ) game.AddRelic( Offer[slot] );
		else
		{
			int card = Offer[slot], type = card / CardDeck.Rarities, a = CardDeck.First( type ), b = CardDeck.Second( type );
			rarity = card % CardDeck.Rarities;
			game.AddMod( a, CardDeck.Value( a, rarity, b >= 0 ) );
			if ( b >= 0 ) game.AddMod( b, CardDeck.Value( b, rarity, true ) );
		}
		int path = Boss ? -1 : CardDeck.Path( CardDeck.First( Offer[slot] / CardDeck.Rarities ) );
		var hud = Scene.First<GameHud>(); var fort = Scene.First<Stronghold>();
		if ( path >= 0 && hud.IsValid() ) hud.Boost( path );
		if ( path >= 0 && fort.IsValid() ) fort.Boost( path );
		Chosen = slot; ChosenAt = Time.Now; Taken++; Hot = 0;
		Burst = new Vector2( Pose[slot].x, Pose[slot].y );
		Sfx.Flat( BaseSounds.CardTake + Taken % BaseSounds.CardTakeCount, 1f, 1.04f - 0.05f * rarity );
		Sfx.Flat( BaseSounds.Place + Taken % BaseSounds.PlaceCount, 0.5f, 0.8f );
		Sfx.Flat( BaseSounds.Swish, 0.45f, 0.9f );
	}

	const float CardW = 300f, CardH = 460f, Gap = 34f;
	const int TileW = 680, TileH = 1000, SheetW = TileW * (Hand + 3), Texels = SheetW * TileH;

	static Vector4 Tile( int k ) => new Vector4( (float)(k * TileW) / SheetW, 0f, (float)((k + 1) * TileW) / SheetW, 1f );

	void Lay()
	{
		float wide = Dealt * CardW + (Dealt - 1) * Gap, now = Time.Now, dt = min( Time.Delta, 0.05f ), mid = Wide * 0.5f;
		float gone = Chosen >= 0 ? now - ChosenAt : 0f;
		Veil = Sat( (now - DealtAt) / 0.22f ) * (Chosen >= 0 ? 1f - Sat( (gone - 0.42f) / 0.36f ) : 1f);
		int stamp = Dealt * 7 + (Boss ? 3 : 0) + Hot * 1009 + (Chosen + 1) * 5003;
		for ( int slot = 0; slot < Hand; slot++ )
		{
			if ( slot >= Dealt ) { Pose[slot] = Vector4.Zero; Look[slot] = Vector4.Zero; Glint[slot] = new Vector4( 0f, 2f, 1f, 0f ); continue; }
			bool hot = Hot == slot + 1 && Chosen < 0, mine = Chosen == slot;
			int rarity = Rarity( slot );
			float since = now - Starts( slot ), come = Sat( since / Fly ), eased = Back( come ), landed = since - Land;
			if ( Plain ) eased = since > 0f ? 1f : 0f;
			Push[slot] += (430f * ((hot ? 1f : 0f) - Warm[slot]) - 26f * Push[slot]) * dt;
			Warm[slot] += Push[slot] * dt;
			float warm = Warm[slot], shove = 0f;
			for ( int other = 0; other < Dealt; other++ ) if ( other != slot ) shove += Warm[other] * (slot > other ? 13f : -13f);
			float home = (Wide - wide) * 0.5f + slot * (CardW + Gap) + CardW * 0.5f;
			float x = mix( mid, home, eased ) + shove;
			float y = 400f + CardH * 0.5f + (Boss ? -760f : 320f) * (1f - eased) - 20f * warm + (Boss ? Motion.Shake( landed ) * 0.8f : 0f);
			if ( !Plain ) y += sin( now * 1.7f + slot * 1.9f ) * 3.5f * Sat( (since - Fly) / 0.5f ) * (1f - Sat( warm ));
			float size = (0.62f + 0.38f * eased) * (1f + 0.07f * warm), see = Sat( since / 0.1f );
			float flash = landed < 0f ? 0f : (Boss ? 1f : rarity > 0 ? 0.8f : 0.42f) * (1f - Sat( landed / (Boss ? 0.45f : 0.3f) ));
			float sweep = rarity == 0 || Plain || landed < 0f ? 2f : (rarity >= CardDeck.Legendary ? fract( landed / 3.4f ) * 3.4f : landed) / 0.6f;
			float ring = rarity > 0 && landed > 0.3f ? fract( (landed - 0.3f) * (0.4f + 0.12f * rarity) ) : 0f;
			float grow = 1f + 0.1f * ring, halo = rarity > 0 && landed > 0.3f && !Plain ? 0.6f * (1f - ring) : 0f;
			if ( mine )
			{
				float away = Sat( (gone - 0.42f) / 0.32f ), pull = away * away, burst = Sat( gone / 0.5f );
				size *= (1f + 0.16f * Back( Sat( gone / 0.16f ) )) * (1f - 0.78f * pull);
				x = mix( x, mid, pull ); y = mix( y, 1010f, pull ); see *= 1f - pull * pull;
				flash = 0.9f * (1f - Sat( gone / 0.3f ));
				grow = 1f + 0.5f * Out( burst ); halo = Plain ? 0f : 0.9f * (1f - burst);
			}
			else if ( Chosen >= 0 )
			{
				float drop = Sat( (gone - 0.035f * abs( slot - Chosen )) / 0.26f );
				x += (slot > Chosen ? 70f : -70f) * drop; y += 420f * drop * drop;
				size *= 1f - 0.2f * drop; see *= 1f - drop; halo = 0f; sweep = 2f;
			}
			Pose[slot] = new Vector4( x, y, size, see );
			Glint[slot] = new Vector4( flash, sweep, grow, halo );
			Look[slot] = new Vector4( rarity, hot || mine ? 1f : 0f, 0f, 0f );
			stamp += Offer[slot] * (slot * 131 + 17);
		}
		Fresh = stamp != Stamp || now - DealtAt < 0.1f ? Texels : 0;
		Stamp = stamp;
	}

	Element Spark( int k )
	{
		float u = Sat( (Time.Now - ChosenAt) / 0.6f ), far = Out( u ), roll = Random.Float( Random.Hash( (uint)k, (uint)Taken ) ), more = Random.Float( Random.Hash( (uint)k, 77u ) );
		float turn = (k + roll) * (6.2831853f / Bits), reach = (210f + 330f * more) * far, size = (14f + 20f * roll) * (1f - u * u);
		return <div class={k % 3 == 0 ? "up-spark up-spark-red" : k % 3 == 1 ? "up-spark up-spark-cream" : "up-spark"} style={{ Left = Burst.x + cos( turn ) * reach - size * 0.5f, Top = Burst.y + sin( turn ) * reach * 0.85f + 170f * u * u - size * 0.5f, Width = size, Height = size, Opacity = 1f - u * u }} />;
	}

	Element Card( int slot )
	{
		int card = Offer[slot], type = Boss ? 0 : card / CardDeck.Rarities, rarity = Boss ? 4 : card % CardDeck.Rarities, a = CardDeck.First( type ), b = Boss ? -1 : CardDeck.Second( type );
		var pose = Pose[slot]; var glint = Glint[slot];
		bool hot = Look[slot].y > 0.5f;
		return
			<button class="up-card" style={{ Left = pose.x - CardW * 0.5f, Top = pose.y - CardH * 0.5f, Scale = pose.z, Opacity = pose.w }} onMouseEnter={() => { Hot = slot + 1; Heard = 1; }} onMouseLeave={() => { if ( Hot == slot + 1 ) Hot = 0; }} onClick={() => { Wanted = slot + 1; }}>
				<img class="sh-under" src={Sheet} uv={Tile( Hand + 1 )} style={{ Left = -20f - 170f * (glint.z - 1f), Top = -20f - 250f * (glint.z - 1f), Width = 340f * glint.z, Height = 500f * glint.z, Tint = Hue( rarity ), Opacity = glint.w }} />
				<img class="sh-under" src={Sheet} uv={Tile( slot )} style={{ Left = -20f, Top = -20f, Width = 340f, Height = 500f }} />
				<div class="up-art"><img src={Kit} uv={HudKit.At( Boss ? HudKit.Up : CardDeck.Icon( a ) )} style={{ Width = 104f, Height = 104f, Tint = Ui.Hex( "#14233a" ) }} /></div>
				<div class="up-badge"><span class={hot ? "up-num up-navy" : "up-num"}>{slot + 1}</span></div>
				<div class="up-name"><span class="up-name-text">{Boss ? Relic.Name[card] : type < CardDeck.Singles ? CardDeck.SingleName[type] : CardDeck.PairName[type - CardDeck.Singles]}</span></div>
				<div class="up-says">
					<span class="up-rarity">{Boss ? "RELIC" : CardDeck.RarityName[rarity]}</span>
					{Boss ? <span class="up-says-text">{Relic.Does[card]}</span> : <Line stat={a} rarity={rarity} paired={b >= 0} />}
					{b >= 0 && <Line stat={b} rarity={rarity} paired={true} />}
				</div>
				<div class="up-clip"><img class="sh-under" src={Sheet} uv={Tile( Hand + 2 )} style={{ Left = -340f + 640f * glint.y, Top = -26f, Width = 340f, Height = 500f, Opacity = glint.y < 1f ? 0.55f : 0f }} /></div>
				<div class="up-flash" style={{ Opacity = glint.x }} />
			</button>;
	}

	Element Deal()
	{
		float since = Time.Now - DealtAt, slam = Back( Sat( (since - 0.04f) / (Boss ? 0.42f : 0.3f) ) ), spread = Out( Sat( (since - 0.1f) / 0.32f ) );
		float mid = Wide * 0.5f, reach = (Boss ? 385f : 430f) + 280f * (1f - spread), top = 268f - 30f * (1f - Veil);
		return
			<div class="sh-hud">
				<div class="up-shade" style={{ Left = 0f, Top = 0f, Width = Wide, Height = 1080f, Opacity = Veil }} />
				<img class="sh-under" src={Sheet} uv={Tile( Hand )} style={{ Left = mid - reach - 170f, Top = top - 205f, Width = 340f, Height = 500f, Opacity = Veil * spread }} />
				<img class="sh-under" src={Sheet} uv={Tile( Hand )} style={{ Left = mid + reach - 170f, Top = top - 205f, Width = 340f, Height = 500f, Opacity = Veil * spread }} />
				<div class="up-title" style={{ Left = mid - 600f, Top = top, Opacity = Veil * Sat( since / 0.1f ), Scale = (Boss ? 2.1f : 1.4f) - (Boss ? 1.1f : 0.4f) * slam }}>
					<span class="up-title-text">{Boss ? "CHOOSE ONE RELIC" : "CHOOSE ONE UPGRADE"}</span>
				</div>
				{for ( int slot = 0; slot < Loop.Rolled( Dealt ); slot++ ) <Card slot={slot} />}
				{for ( int k = 0; k < Bits; k++ ) if ( Chosen >= 0 && !Plain ) <Spark k={k} />}
			</div>;
	}

	protected override void OnUpdate()
	{
		var game = Scene.First<Game>();
		if ( !game.IsValid() ) return;
		if ( !Started || game.Restarts != Restarted ) { Started = true; Restarted = game.Restarts; Seen = game.Wave; Pending = false; Taken = 0; Chosen = -1; Owed = 0; }
		if ( Pending && Chosen >= 0 && Time.Now - ChosenAt > Leave ) { Pending = false; Chosen = -1; }
		bool bonus = game.Phase == Game.Building && Owed > 0 && game.Wave <= Seen && game.PhaseClock > 1.2f;
		if ( !Pending && (bonus || (game.Phase == Game.Building && game.Wave > Seen && game.PhaseClock > 1.2f) || ((Test || TestRelic) && Taken == 0 && Time.Now > 0.5f)) )
		{
			if ( bonus ) Owed--;
			Boss = !bonus && (TestRelic || (game.Wave > 0 && game.Wave % 5 == 0 && game.Relics != (1 << Relic.Count) - 1 && !Test));
			Seen = game.Wave; Pending = true; DealtAt = Time.Now; Chosen = -1; Dropped = 0;
			for ( int slot = 0; slot < Hand; slot++ ) { Warm[slot] = 0f; Push[slot] = 0f; }
			Dealt = Boss ? 3 : min( 3 + game.Tech[Tech.CardDraw] + (Game.R( Relic.WarBonds ) ? 1 : 0) + Works.Cards(), Hand );
			if ( !Boss ) { var works = Scene.First<Works>(); if ( works.IsValid() ) works.Dealt(); }
			for ( int i = 0; i < Dealt; i++ )
			{
				uint seed = (uint)(game.Wave * 7919 + i * 104729 + Taken * 31 + game.Kills * 13 + game.Prestige * 977);
				float roll = Random.Float( seed );
				if ( Game.R( Relic.WarBonds ) ) roll *= 0.5f;
				int rarity = roll < 0.03f ? CardDeck.Legendary : roll < 0.13f ? CardDeck.Epic : roll < 0.4f ? CardDeck.Rare : CardDeck.Common;
				int pick = (int)(Random.Float( seed + 1u ) * (Boss ? Relic.Count : CardDeck.Types)) % (Boss ? Relic.Count : CardDeck.Types);
				bool lucky = !Boss && rarity == CardDeck.Legendary && Game.M( CardDeck.DropCard ) <= 0f;
				if ( lucky && Random.Float( seed + 2u ) < 0.3f ) pick = CardDeck.DropCard;
				for ( int again = 0; again < Relic.Count; again++ )
				{
					bool twice = (Boss && Game.R( pick )) || (!Boss && pick == CardDeck.DropCard && !lucky);
					for ( int j = 0; j < i; j++ ) if ( (Boss ? Offer[j] : Offer[j] / CardDeck.Rarities) == pick ) twice = true;
					if ( !twice ) break;
					pick = (pick + (Boss ? 1 : 7)) % (Boss ? Relic.Count : CardDeck.Types);
				}
				Offer[i] = Boss ? pick : pick * CardDeck.Rarities + rarity;
			}
			Sfx.Flat( BaseSounds.Reward, 0.75f, Boss ? 0.86f : 1f );
		}
		if ( !Pending ) { Hot = 0; Veil = 0f; Fresh = 0; return; }
		for ( int key = 0; key < Dealt; key++ ) if ( sgKeyPressed( 49 + key ) > 0.5f ) Wanted = key + 1;
		if ( Wanted != 0 ) { Take( Wanted - 1 ); Wanted = 0; }
		if ( Heard != 0 ) { Heard = 0; if ( Hot > 0 ) Sfx.Flat( BaseSounds.Hover, 0.4f, Note[Hot - 1] ); }
		if ( Dropped < Dealt && Chosen < 0 && Time.Now > Starts( Dropped ) + Land )
		{
			int rarity = Rarity( Dropped );
			Sfx.Flat( BaseSounds.CardDeal + Dropped % BaseSounds.CardDealCount, 0.7f, Boss ? 0.7f : Note[Dropped] );
			if ( Boss ) Sfx.Flat( BaseSounds.Place + Dropped % BaseSounds.PlaceCount, 0.7f, 0.7f );
			if ( rarity > 0 ) Sfx.Flat( BaseSounds.Shine, 0.16f + 0.1f * rarity, 1.24f - 0.1f * rarity );
			Dropped++;
		}
		var effects = Scene.First<SyntyEffects>();
		Plain = effects.IsValid() && (effects.CardFlourishOff || effects.UiMotionOff);
		Ui.Begin();
		var view = View();
		Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
		Lay();
		if ( Gsx.Begin() ) Gsx.Mount( Deal() );
		Ui.End();
	}

	static float Box( Vector2 p, Vector2 half, float cut )
	{
		var q = new Vector2( abs( p.x ), abs( p.y ) ) - half;
		return max( max( q.x, q.y ), (q.x + q.y + cut) * 0.70710678f );
	}
	static float In( float d ) => 1f - smoothstep( -0.5f, 0.5f, d );

	[Kernel( Threads = Texels, Local = 256, Stage = KernelStage.Frame, Count = nameof( Fresh ) )]
	void Bake( uint id )
	{
		int x = (int)(id % (uint)SheetW), y = (int)(id / (uint)SheetW), slot = x / TileW;
		var q = new Vector2( ((x % TileW) + 0.5f) * 0.5f - 170f, (y + 0.5f) * 0.5f - 250f );
		var navy = new Vector3( 0.078f, 0.137f, 0.227f ); var cream = new Vector3( 0.957f, 0.906f, 0.776f );
		var red = new Vector3( 0.835f, 0.251f, 0.169f ); var gold = new Vector3( 0.965f, 0.757f, 0.173f );
		var texel = new Vector2Int( x, y );
		if ( slot == Hand + 1 )
		{
			float rim = Box( q, new Vector2( CardW * 0.5f, CardH * 0.5f ), 10f );
			Sheet.Store( texel, new Vector4( 1f, 1f, 1f, In( rim ) * (1f - In( rim + 9f )) ) );
			return;
		}
		if ( slot == Hand + 2 )
		{
			float lean = q.x + q.y * 0.42f;
			Sheet.Store( texel, new Vector4( 1f, 0.97f, 0.88f, max( In( abs( lean ) - 30f ), 0.7f * In( abs( lean - 58f ) - 7f ) ) ) );
			return;
		}
		if ( slot >= Hand )
		{
			float lit = 0f;
			for ( int k = 0; k < 3; k++ ) lit = max( lit, In( max( abs( q.x - (k - 1) * 27f + q.y * 0.42f ) - 7.5f, abs( q.y ) - 28f ) ) );
			Sheet.Store( texel, new Vector4( red, lit ) );
			return;
		}
		var look = Look[slot];
		bool hot = look.y > 0.5f;
		var size = new Vector2( CardW * 0.5f, CardH * 0.5f );
		float d = Box( q, size, 10f ), shade = 0.6f * (1f - smoothstep( -1f, 1f, Box( q - new Vector2( 8f, 11f ), size, 10f ) ));
		if ( d > 1f ) { Sheet.Store( texel, new Vector4( 0.02f, 0.035f, 0.07f, shade ) ); return; }

		float grain = Random.Float( Random.Hash( (uint)x, (uint)y ) );
		var c = cream * (0.972f + 0.045f * grain);
		c = mix( c, hot ? gold : navy, 1f - In( d + (hot ? 11f : 5f) ) );
		if ( hot ) c = mix( c, navy, 1f - In( d + 2.5f ) );

		var art = new Vector2( 136f, 118f );
		var v = q - new Vector2( 0f, 132f - CardH * 0.5f );
		float da = Box( v, art, 7f );
		if ( da < 1f )
		{
			int rarity = (int)(look.x + 0.5f);
			var ink = rarity == 0 ? new Vector3( 0.2f, 0.45f, 0.63f ) : rarity == 1 ? red : rarity == 2 ? new Vector3( 0.47f, 0.31f, 0.6f ) : rarity == 3 ? new Vector3( 0.93f, 0.6f, 0.13f ) : new Vector3( 0.12f, 0.42f, 0.4f );
			float turn = atan( v.y, v.x ) / 6.2831853f, far = length( v );
			float wedge = abs( fract( turn * 14f + 0.15f ) - 0.5f ) * 2f;
			float ray = (1f - smoothstep( 0.5f - 0.6f / max( far, 1f ), 0.5f + 0.6f / max( far, 1f ), wedge )) * smoothstep( 30f, 70f, far );
			var paint = mix( ink, mix( ink, new Vector3( 0.99f, 0.86f, 0.45f ), 0.74f ), ray );
			var grid = new Vector2( v.x + v.y, v.x - v.y ) * (0.70710678f / 11f);
			var cell = new Vector2( fract( grid.x ) - 0.5f, fract( grid.y ) - 0.5f );
			float edge = clamp( (length( v / art ) - 0.78f) / 0.55f, 0f, 1f ), dots = 0.2f + 0.28f * edge;
			paint = mix( paint, navy, (1f - smoothstep( dots - 0.05f, dots + 0.05f, length( cell ) )) * step( 0.005f, edge ) * 0.92f );
			float jag = abs( fract( turn * 12f ) - 0.5f ) * 2f, star = 66f + 20f * jag;
			paint = mix( paint, navy, 1f - smoothstep( -0.5f, 0.5f, far - star - 4f ) );
			paint = mix( paint, mix( cream, gold, 0.22f ), 1f - smoothstep( -0.5f, 0.5f, far - star ) );
			paint = mix( paint, navy, 1f - In( da + 3.5f ) );
			c = mix( c, paint, In( da ) );
		}
		float badge = Box( q - new Vector2( 114f, 36f - CardH * 0.5f ), new Vector2( 23f, 23f ), 6f );
		c = mix( c, hot ? gold : navy, In( badge ) );
		c = mix( c, hot ? navy : cream, In( badge ) * (1f - In( badge + 2.5f )) );
		c = mix( c, red, In( Box( q - new Vector2( 0f, 340f - CardH * 0.5f ), new Vector2( 124f, 3f ), 1f ) ) );
		float body = In( d );
		Sheet.Store( texel, new Vector4( mix( new Vector3( 0.02f, 0.035f, 0.07f ), c, body ), body + (1f - body) * shade ) );
	}
}
