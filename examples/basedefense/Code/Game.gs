using static Sandbox.Gpu.Glsl;

public static class T
{
	public const int M2Damage = 0, M2FireRate = 1, M2Cooling = 2, M2Range = 3, M2Explosive = 4;
	public const int PistolDamage = 11, PistolRate = 12, PistolRange = 13;
	public const int RifleUnlock = 20, RifleDamage = 21, RifleRate = 22, RifleRange = 23, RiflePierce = 24;
	public const int GrenadeUnlock = 30, GrenadeDamage = 31, GrenadeRadius = 32, GrenadeCooldown = 33, GrenadeCluster = 34;
	public const int RocketUnlock = 40, RocketDamage = 41, RocketRadius = 42, RocketReload = 43, RocketHoming = 44;
	public const int EngineerUnlock = 50, RepairSpeed = 51, RepairReach = 52;
	public const int CellArmor = 55, Barricades = 56, Spikes = 57, Floodlights = 58;
	public const int Salvage = 60, SquadSize = 61, BuildCost = 62, Storeys = 63;
	public const int Count = 72;
}

public static class Perk
{
	public const int Veterans = 0, Gunsmith = 1, Automation = 2, Hardened = 3, HeadStart = 4, Scavengers = 5, Grid = 6, Bunks = 7, Old = 8, Count = 25, Paths = 6;
	public static readonly string[] PathName = { "PRIMARY GUN", "SURVIVORS", "FORTIFICATION", "SUPPORT", "ECONOMY", "SENTRY GUNS" };
	public static readonly int[] PathIcon = { HudKit.Gun, HudKit.Barracks, HudKit.Guard, HudKit.Build, HudKit.Scrap, HudKit.Range };
	public static readonly string[] Name = { "VETERANS", "GUNSMITH", "AUTOMATION", "HARDENED", "HEAD START", "SCAVENGERS", "POWER GRID", "BUNKHOUSE",
		"COLD BARRELS", "LONG SIGHTS", "BELT LOADER", "SPOTTER", "SIDEARMS", "RIFLE CORPS", "DRILL", "THICK PLATE", "DEEP POSTS", "QUARTERMASTER", "PATCH CREWS", "ROT", "SUPPLY LINES", "WAR BANK", "OVERCLOCK", "TALL MOUNTS", "AP BELTS" };
	public static readonly string[] Does = { "+10% SURVIVOR DAMAGE", "+10% PRIMARY GUN DAMAGE", "+10% SENTRY DAMAGE", "+15% STRUCTURE HEALTH", "+100 STARTING SCRAP", "+8% SCRAP FROM KILLS", "+1 SENTRY GUN", "+1 SURVIVOR",
		"-5% HEAT A SHOT", "+2 M PRIMARY RANGE", "+5% PRIMARY RATE OF FIRE", "+3% PRIMARY CRITICAL CHANCE", "+10% PISTOL DAMAGE", "+8% RIFLE DAMAGE", "+5% SURVIVOR DAMAGE", "+8% CELL HEALTH", "+10% BARRICADE HEALTH",
		"-3% BUILDING COST", "+1% CELL REPAIR A SECOND", "-2% ZOMBIE HEALTH", "+10 SCRAP A WAVE", "+1% INTEREST ON SCRAP A WAVE", "+5% SENTRY RATE OF FIRE", "+1 M SENTRY RANGE", "+5% SENTRY DAMAGE TO ARMOUR" };
	public static readonly int[] Most = { 10, 10, 10, 10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 3, 5, 5, 5, 5, 5, 5 };
	public static readonly int[] Icon = { HudKit.Barracks, HudKit.Gun, HudKit.Range, HudKit.Guard, HudKit.Up, HudKit.Scrap, HudKit.Target, HudKit.Home,
		HudKit.Clock, HudKit.Range, HudKit.Speed, HudKit.Crit, HudKit.Pistol, HudKit.Rifle, HudKit.Star, HudKit.Armor, HudKit.Mine, HudKit.Build, HudKit.Workshop, HudKit.Skull, HudKit.Crate, HudKit.Money, HudKit.Speed, HudKit.Range, HudKit.Bullets };
	public static readonly int[] Path = { 1, 0, 5, 2, 4, 4, 5, 1, 0, 0, 0, 0, 1, 1, 1, 2, 2, 3, 3, 3, 4, 4, 5, 5, 5 };
	public static readonly int[] Row = { 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 1, 2, 2, 1, 1, 0, 1, 1, 1, 1, 1, 2, 2 };
	public static readonly int[] Column = { 0, 0, 0, 0, -1, 1, -1, -1, -1, 1, -1, 1, 1, 1, -1, -1, 1, 0, -1, 1, -1, 1, 1, -1, 1 };
	public static readonly int[] Needs = { -1, -1, -1, -1, -1, -1, 2, 0, 1, 1, 8, 9, 0, 12, 7, 3, 3, -1, 17, 17, 4, 5, 2, 6, 22 };
	public static readonly int[] Stat = { -1, -1, -1, -1, -1, -1, -1, -1, CardDeck.PrimaryCooling, CardDeck.PrimaryRange, CardDeck.PrimaryRate, CardDeck.PrimaryCrit, CardDeck.PistolDamage, CardDeck.RifleDamage, CardDeck.SquadDamage,
		CardDeck.CellHealth, CardDeck.BarricadeHealth, CardDeck.BuildCost, CardDeck.SelfRepair, CardDeck.WeakDead, CardDeck.WaveBonus, CardDeck.Interest, CardDeck.SentryRate, CardDeck.SentryRange, CardDeck.SentryArmour };
	public static readonly float[] Step = { 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0.05f, 2f, 0.05f, 0.03f, 0.1f, 0.08f, 0.05f, 0.08f, 0.1f, 0.03f, 0.01f, 0.02f, 10f, 0.01f, 0.05f, 1f, 0.05f };
}

public static class Relic
{
	public const int RedBarrel = 0, DeadMansSwitch = 1, ScrapMagnet = 2, Overwatch = 3, TwinLink = 4, KillingFloor = 5, WarBonds = 6, Adrenaline = 7, GlassCannon = 8, Payday = 9, Thunderclap = 10, IronCurtain = 11, Count = 12;
	public static readonly string[] Name = { "RED BARREL", "DEAD MAN'S SWITCH", "SCRAP MAGNET", "OVERWATCH", "TWIN LINK", "KILLING FLOOR", "WAR BONDS", "ADRENALINE", "GLASS CANNON", "PAYDAY", "THUNDERCLAP", "IRON CURTAIN" };
	public static readonly string[] Does = { "THE HOTTER THE BARREL, THE HARDER IT HITS: UP TO DOUBLE", "A CELL THAT FALLS TAKES EVERYTHING WITHIN 8 M WITH IT", "EVERY TENTH KILL PAYS FOUR TIMES OVER", "SENTRIES FIRE HALF AGAIN AS FAST WHILE YOU ARE FIRING",
		"THE PRIMARY GUN FIRES TWO ROUNDS A SHOT, AND HEATS TWICE AS FAST", "ANYTHING INSIDE THE INNER RING TAKES HALF AGAIN AS MUCH DAMAGE", "ONE MORE CARD IN EVERY DEAL, AND BETTER ODDS OF A RARE ONE", "WHILE THE COMMAND POST IS BELOW HALF, EVERYONE HITS 60% HARDER",
		"THE PRIMARY GUN HITS TWICE AS HARD; EVERY CELL IS 30% WEAKER", "A WAVE CLEARED WITH THE COMMAND POST UNTOUCHED PAYS A BONUS", "EVERY TWENTIETH ROUND FROM THE PRIMARY GUN IS A BLAST", "BARRICADES MEND THEMSELVES, AND STAND BACK UP" };
}

[Title( "Game" ), Category( "Base Defense" ), Icon( "sports_esports" ), Order( 5 )]
public sealed class Game : GpuComponent
{
	public const int Building = 0, Fighting = 1, Lost = 2;
	public const int LastPrestige = 25;
	[Property] public int StartScrap { get; set; } = 150;
	[Property] public int TestTech { get; set; }
	[Property] public int TestWave { get; set; }
	[Property] public int TestPoints { get; set; }
	[Property] public int TestRelics { get; set; }
	[Property] public int TestPhase { get; set; }
	[Property] public int SavedPrestige { get; set; }
	[Property] public int SavedPoints { get; set; }
	[Property] public int SavedPerks { get; set; }
	[Property] public int SavedMore0 { get; set; }
	[Property] public int SavedMore1 { get; set; }
	[Property] public int SavedMore2 { get; set; }
	[Property] public int SavedBest { get; set; }
	[Local] public bool Started;
	[Local] public int Phase;
	[Local] public int Wave;
	[Local] public int Scrap;
	[Local] public int Kills;
	[Local] public float PhaseClock;
	[Local] public int Restarts;
	[Local] public int Prestige;
	[Local] public int Points;
	[Local] public float PrestigedAt;
	[Local] public int Unsaved;
	[Local] public int Best;
	[Local] public int Relics;
	[Local, Size( T.Count )] public int[] Tech;
	[Local, Size( Perk.Count )] public int[] Perks;
	[Local, Size( CardDeck.Stats )] public float[] Mod;
	[Local, Size( CardDeck.Stats )] public float[] Boon;

	[Glsl( "sgEmit(1100u, uint({0}), uint({1}), uint({2}), vec4(float({3}), float({4}), float({5}), float({6})))" )] static void Save( int prestige, int points, int perks, int more0, int more1, int more2, int best ) { }

	public static int Target( int prestige ) => 30 + 10 * prestige;
	public static int Grant( int prestige ) => 4 + prestige;
	public int Goal() => Target( Prestige );
	public bool CanPrestige() => Prestige < LastPrestige && Phase == Building && Wave >= Goal();
	public bool Won() => Prestige >= LastPrestige;
	public static int P( int perk )
	{
		var game = Scene.First<Game>();
		return game.IsValid() ? game.Perks[perk] : 0;
	}
	public static float M( int stat )
	{
		var game = Scene.First<Game>();
		return game.IsValid() ? game.Mod[stat] + game.Boon[stat] : 0f;
	}
	[Message] public void AddMod( int stat, float value ) { if ( stat >= 0 && stat < CardDeck.Stats ) Mod[stat] += value; }
	public static bool R( int relic )
	{
		var game = Scene.First<Game>();
		return game.IsValid() && (game.Relics >> relic & 1) != 0;
	}
	public static float Rage()
	{
		var fort = Scene.First<Stronghold>();
		return R( Relic.Adrenaline ) && fort.IsValid() && fort.Hp[Stronghold.Core] < fort.MaxHp( Stronghold.Core ) * 0.5f ? 1.6f : 1f;
	}
	[Message] public void AddRelic( int relic ) { if ( relic >= 0 && relic < Relic.Count ) Relics |= 1 << relic; }
	public static float SquadVersus( int zombie ) => (zombie == 1 ? 0.6f : zombie == 2 || zombie == 4 ? 1.3f : 1f) * Rage();
	public int Opening() => StartScrap + 100 * Perks[Perk.HeadStart];

	[Message] public void Earn( int scrap ) { Scrap += scrap; }
	[Message] public void Spend( int scrap ) { Scrap = max( Scrap - scrap, 0 ); }
	[Message] public void SetTech( int id, int level ) { Tech[id] = level; }
	[Message] public void SetPhase( int phase )
	{
		if ( phase == Building && Phase == Fighting ) Scrap += (int)(Mod[CardDeck.WaveBonus] + Boon[CardDeck.WaveBonus]) + (int)min( Scrap * (Mod[CardDeck.Interest] + Boon[CardDeck.Interest]), 400f );
		Phase = phase; PhaseClock = 0f;
		if ( phase == Fighting ) Wave++;
	}
	[Message] public void Killed( int scrap ) { Kills++; Scrap += (int)MathF.Round( scrap * (1f + 0.08f * Perks[Perk.Scavengers]) * (1f + Mod[CardDeck.Scrap] + Boon[CardDeck.Scrap]) * ((Relics >> Relic.ScrapMagnet & 1) != 0 && Kills % 10 == 0 ? 4f : 1f) ); }
	[Message] public void Restart()
	{
		Phase = Building; Wave = 0; Kills = 0; Scrap = Opening(); PhaseClock = 0f; Restarts++;
		for ( int i = 0; i < T.Count; i++ ) Tech[i] = 0;
		for ( int i = 0; i < CardDeck.Stats; i++ ) Mod[i] = 0f;
		Relics = 0;
	}
	[Message] public void Ascend()
	{
		if ( !CanPrestige() ) return;
		Points += Grant( Prestige ); Prestige++; PrestigedAt = Time.Now; Unsaved = 1;
		Phase = Building; Wave = 0; Kills = 0; Scrap = Opening(); PhaseClock = 0f; Restarts++;
		for ( int i = 0; i < T.Count; i++ ) Tech[i] = 0;
		for ( int i = 0; i < CardDeck.Stats; i++ ) Mod[i] = 0f;
		Relics = 0;
	}
	[Message] public void Forget()
	{
		Prestige = 0; Points = 0; Best = 0; Unsaved = 1;
		for ( int i = 0; i < Perk.Count; i++ ) Perks[i] = 0;
		Settle(); Restart();
	}
	[Message] public void BuyPerk( int perk )
	{
		if ( perk < 0 || perk >= Perk.Count || Perks[perk] >= Perk.Most[perk] || Points < Perks[perk] + 1 ) return;
		if ( Perk.Needs[perk] >= 0 && Perks[Perk.Needs[perk]] <= 0 ) return;
		Points -= Perks[perk] + 1; Perks[perk]++; Unsaved = 1;
		Settle();
	}
	void Settle()
	{
		for ( int i = 0; i < CardDeck.Stats; i++ ) Boon[i] = 0f;
		for ( int i = Perk.Old; i < Perk.Count; i++ ) Boon[Perk.Stat[i]] += Perks[i] * Perk.Step[i];
	}

	protected override void OnUpdate()
	{
		if ( !Started )
		{
			Started = true; Scrap = StartScrap; PrestigedAt = -100f; Best = SavedBest;
			if ( TestTech > 0 ) for ( int i = 0; i < T.Count; i++ ) Tech[i] = TestTech;
			Wave = TestWave; Points = TestPoints; Relics = TestRelics; Phase = TestPhase;
			if ( SavedPrestige > 0 || SavedPoints > 0 || SavedPerks != 0 )
			{
				Prestige = SavedPrestige; Points = SavedPoints;
				for ( int i = 0; i < Perk.Old; i++ ) Perks[i] = min( SavedPerks >> (i * 4) & 15, Perk.Most[i] );
				for ( int i = Perk.Old; i < Perk.Count; i++ )
				{
					int k = i - Perk.Old, word = k < 6 ? SavedMore0 : k < 12 ? SavedMore1 : SavedMore2;
					Perks[i] = min( word >> (k % 6 * 3) & 7, Perk.Most[i] );
				}
				Scrap = Opening();
			}
			Settle();
		}
		if ( Phase == Lost && Wave > Best ) { Best = Wave; Unsaved = 1; }
		if ( Unsaved != 0 )
		{
			Unsaved = 0;
			int packed = 0, more0 = 0, more1 = 0, more2 = 0;
			for ( int i = 0; i < Perk.Old; i++ ) packed |= Perks[i] << (i * 4);
			for ( int i = Perk.Old; i < Perk.Count; i++ )
			{
				int k = i - Perk.Old, bits = Perks[i] << (k % 6 * 3);
				if ( k < 6 ) more0 |= bits; else if ( k < 12 ) more1 |= bits; else more2 |= bits;
			}
			Save( Prestige, Points, packed, more0, more1, more2, Best );
		}
		PhaseClock += min( Time.Delta, 0.05f );
	}
}
