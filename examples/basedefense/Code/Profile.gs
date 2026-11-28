using static Sandbox.Gpu.Glsl;

/// <summary>Every sound the game makes passes here, at the level the player set.</summary>
public static class Vol
{
	public static void PlayAt( int sound, Vector3 at, float volume, float pitch, float range ) { Sound.PlayAt( sound, at, volume * Profile.Gain( Profile.Effects ), pitch, range ); }
	public static void Play2D( int sound, float volume, float pitch, int flags ) { Sound.Play2D( sound, volume * Profile.Gain( Profile.Effects ), pitch, flags ); }
}

/// <summary>The medals: what each is called, what earns it, and its picture.</summary>
public static class Medal
{
	public const int Count = 24;
	public static readonly string[] Name = { "FIRST BLOOD", "CENTURION", "THOUSAND YARD STARE", "GRAVEDIGGER", "STILL STANDING", "DOUBLE DIGITS", "NO SLEEP", "DAWN PATROL",
		"HIGH RISE", "FULL HOUSE", "SKELETON CREW", "SPECIAL DELIVERY", "AIR MAIL", "RETURN TO SENDER", "BLOOD MONEY", "NIGHT SCHOOL",
		"HOARDER", "RED HOT", "CARD SHARK", "BRASS RAIN", "BACKSEAT GENERAL", "LIGHTS OUT", "ONE MORE NIGHT", "EGGHEAD" };
	public static readonly string[] How = { "PUT ONE OF THE DEAD BACK DOWN", "100 OF THEM, ALL TOLD", "1,000 OF THEM, ALL TOLD", "10,000 OF THEM. SOMEBODY HAS TO.", "SEE OFF WAVE 5", "SEE OFF WAVE 10", "SEE OFF WAVE 20", "SEE OFF WAVE 30",
		"BUILD ON THE FOURTH STOREY", "TEN SURVIVORS UNDER ONE ROOF", "SEE OFF WAVE 5 WITH NOBODY BUT YOU", "OPEN A SUPPLY DROP", "OPEN TEN SUPPLY DROPS", "LET THE DEAD HAVE A SUPPLY DROP", "500 BIOMASS HAULED IN", "FINISH A LONG STUDY",
		"SIT ON 2,000 SCRAP", "JAM THE GUN", "TAKE 25 CARDS", "10,000 ROUNDS DOWN RANGE", "GIVE 50 ORDERS", "LOSE THE COMMAND POST", "PRESTIGE ONCE", "50 LEVELS OF RESEARCH" };
	// what a medal counts (an entry of Profile.Done) and how many it wants; -1 for a medal that is a moment, not a count
	public static readonly int[] Counts = { 0, 0, 0, 0, -1, -1, -1, -1, -1, -1, -1, 5, 5, 11, 8, 12, -1, -1, 6, 7, 9, 13, -1, 10 };
	public static readonly float[] Goal = { 1f, 100f, 1000f, 10000f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 1f, 10f, 1f, 500f, 1f, 0f, 0f, 25f, 10000f, 50f, 1f, 0f, 50f };
	public static readonly int[] Icon = { HudKit.Skull, HudKit.Skull, HudKit.Target, HudKit.Mine, HudKit.Flag, HudKit.Flag, HudKit.Clock, HudKit.Light,
		HudKit.Up, HudKit.Barracks, HudKit.Gun, HudKit.Crate, HudKit.Crate, HudKit.Danger, HudKit.Medic, HudKit.Lab,
		HudKit.Money, HudKit.Fire, HudKit.Star, HudKit.Bullets, HudKit.Comms, HudKit.Home, HudKit.Rank, HudKit.Lab };
}

/// <summary>
/// What outlasts a run: the player's settings, the medals pinned and the ledger of everything done. It watches the other
/// parts and counts, hands the levels and switches to whoever asks, and keeps itself in three of the player's save slots.
/// </summary>
[Title( "Profile" ), Category( "Base Defense" ), Icon( "badge" ), Order( 4 )]
public sealed class Profile : GpuComponent
{
	public const int Master = 0, Music = 1, Effects = 2, Ambience = 3, Voices = 4, Levels = 5;
	public const int LampShadows = 0, Shafts = 1, Contact = 2, Gore = 3, Tracers = 4, Numbers = 5, Moving = 6, Flourish = 7, Shaking = 8, Flares = 9, Switched = 10;
	public const int Kills = 0, Scrap = 1, Seconds = 2, Runs = 3, Waves = 4, Drops = 5, Cards = 6, Rounds = 7, Biomass = 8, Orders = 9, Research = 10, LostDrops = 11, Studies = 12, Deaths = 13, Counts = 14;
	[Property] public int SavedA1 { get; set; }
	[Property] public int SavedB1 { get; set; }
	[Property] public int SavedC1 { get; set; }
	[Property] public float SavedX1 { get; set; }
	[Property] public int SavedA2 { get; set; }
	[Property] public int SavedB2 { get; set; }
	[Property] public int SavedC2 { get; set; }
	[Property] public float SavedX2 { get; set; }
	[Property] public float SavedY2 { get; set; }
	[Property] public float SavedZ2 { get; set; }
	[Property] public float SavedW2 { get; set; }
	[Property] public int SavedA3 { get; set; }
	[Property] public int SavedB3 { get; set; }
	[Property] public int SavedC3 { get; set; }
	[Property] public float SavedX3 { get; set; }
	[Property] public float SavedY3 { get; set; }
	[Property] public float SavedZ3 { get; set; }
	[Property] public float SavedW3 { get; set; }
	[Property] public int TestMedals { get; set; }
	[Local] public bool Started;
	[Local, Size( Levels )] public int[] Level;
	[Local] public int Quality;
	[Local] public int Switches;
	[Local] public int Pinned;
	[Local, Size( Counts )] public float[] Done;
	[Local, Size( Counts )] public float[] Was;
	[Local] public int Fresh;
	[Local] public float FreshAt;
	[Local] public float Clock;
	[Local] public int Dirty;
	[Local] public int Stale;
	[Local] public float KeptAt;
	[Local] public int PhaseWas;
	[Local] public int WaveWas;
	[Local] public int Applied;

	[Glsl( "float(sg_ui[SG_UI_FRAME])" )] static float Frame() => 0f;
	[Glsl( "sgEmit(1101u, uint({0}), uint({1}), uint({2}), vec4(float({3}), 0.0, 0.0, 0.0))" )] static void KeepOne( int a, int b, int c, float x ) { }
	[Glsl( "sgEmit(1102u, uint({0}), uint({1}), uint({2}), vec4(float({3}), float({4}), float({5}), float({6})))" )] static void KeepTwo( int a, int b, int c, float x, float y, float z, float w ) { }
	[Glsl( "sgEmit(1103u, uint({0}), uint({1}), uint({2}), vec4(float({3}), float({4}), float({5}), float({6})))" )] static void KeepThree( int a, int b, int c, float x, float y, float z, float w ) { }

	public static float Gain( int channel )
	{
		var p = Scene.First<Profile>();
		return p.IsValid() && p.Started ? p.Level[Master] * p.Level[channel] / 64f : 1f;
	}
	public static bool On( int what )
	{
		var p = Scene.First<Profile>();
		return !p.IsValid() || !p.Started || (p.Switches >> what & 1) != 0;
	}
	public bool Has( int medal ) => (Pinned >> medal & 1) != 0;
	public int Worn()
	{
		int n = 0;
		for ( int k = 0; k < Medal.Count; k++ ) if ( Has( k ) ) n++;
		return n;
	}

	[Message] public void SetLevel( int channel, int level ) { Level[channel] = clamp( level, 0, 10 ); Dirty = 1; }
	[Message] public void Flip( int what ) { Switches ^= 1 << what; Dirty = 1; }
	[Message] public void SetQuality( int quality )
	{
		Quality = quality; Dirty = 1;
		Switches = (Switches & ~7) | (quality == 0 ? 0 : quality == 1 ? 1 : 7);
	}
	[Message] public void Flush() { Stale = 1; KeptAt = -100f; }
	[Message] public void Forget()
	{
		for ( int k = 0; k < Counts; k++ ) Done[k] = 0f;
		Pinned = 0; Fresh = 0; Dirty = 1; Stale = 1; KeptAt = -100f;
	}

	void Count( int what, float now )
	{
		if ( now > Was[what] ) { Done[what] += now - Was[what]; Stale = 1; }
		Was[what] = now;
	}

	bool Earned( int k )
	{
		var game = Scene.First<Game>();
		var fort = Scene.First<Stronghold>();
		var squad = Scene.First<Squad>();
		if ( k == 0 ) return Done[Kills] >= 1f;
		if ( k == 1 ) return Done[Kills] >= 100f;
		if ( k == 2 ) return Done[Kills] >= 1000f;
		if ( k == 3 ) return Done[Kills] >= 10000f;
		if ( k >= 4 && k <= 7 ) return game.Phase == Game.Building && game.Wave >= (k == 4 ? 5 : k == 5 ? 10 : k == 6 ? 20 : 30);
		if ( k == 8 )
		{
			bool high = false;
			for ( int cell = 27; cell < Stronghold.Cells; cell++ ) if ( fort.Kind[cell] != 0 ) high = true;
			return high;
		}
		if ( k == 9 ) return squad.IsValid() && squad.Count >= 10;
		if ( k == 10 ) return game.Phase == Game.Building && game.Wave >= 5 && squad.IsValid() && squad.Count == 0 && squad.Sweepers == 0;
		if ( k == 11 ) return Done[Drops] >= 1f;
		if ( k == 12 ) return Done[Drops] >= 10f;
		if ( k == 13 ) return Done[LostDrops] >= 1f;
		if ( k == 14 ) return Done[Biomass] >= 500f;
		if ( k == 15 ) return Done[Studies] >= 1f;
		if ( k == 16 ) return game.Scrap >= 2000;
		if ( k == 17 ) return fort.Jammed;
		if ( k == 18 ) return Done[Cards] >= 25f;
		if ( k == 19 ) return Done[Rounds] >= 10000f;
		if ( k == 20 ) return Done[Orders] >= 50f;
		if ( k == 21 ) return Done[Deaths] >= 1f;
		if ( k == 22 ) return game.Prestige >= 1;
		return Done[Research] >= 50f;
	}

	protected override void OnUpdate()
	{
		var game = Scene.First<Game>();
		var fort = Scene.First<Stronghold>();
		if ( !game.IsValid() || !fort.IsValid() || !fort.Started ) return;
		Ui.Begin();
		Clock = Frame() / 60f;
		Ui.End();
		if ( !Started )
		{
			Started = true; KeptAt = Clock; FreshAt = -100f; Applied = -1;
			bool kept = SavedX1 > 0.5f;
			for ( int k = 0; k < Levels; k++ ) Level[k] = kept ? clamp( SavedA1 >> (k * 4) & 15, 0, 10 ) : 8;
			Quality = kept ? clamp( SavedA1 >> 20 & 3, 0, 2 ) : 2;
			Switches = kept ? SavedB1 : (1 << Switched) - 1;
			Pinned = SavedC1 | TestMedals;
			Done[Kills] = SavedA2; Done[Scrap] = SavedB2; Done[Seconds] = SavedC2; Done[Runs] = SavedX2; Done[Waves] = SavedY2; Done[Drops] = SavedZ2; Done[Cards] = SavedW2;
			Done[Rounds] = SavedA3; Done[Biomass] = SavedB3; Done[Orders] = SavedC3; Done[Research] = SavedX3; Done[LostDrops] = SavedY3; Done[Studies] = SavedZ3; Done[Deaths] = SavedW3;
			Was[Kills] = game.Kills; Was[Scrap] = game.Scrap; Was[Rounds] = fort.Fired; PhaseWas = game.Phase; WaveWas = game.Wave;
			for ( int k = 0; k < Counts; k++ ) if ( k != Kills && k != Scrap && k != Rounds ) Was[k] = 1e9f;
		}

		var menu = Scene.First<Menu>();
		var works = Scene.First<Works>();
		var drops = Scene.First<Events>();
		var cards = Scene.First<Cards>();
		bool playing = !menu.IsValid() || menu.State == Menu.Playing;
		Count( Kills, game.Kills );
		Count( Scrap, game.Scrap );
		Count( Rounds, fort.Fired );
		if ( playing && game.Phase != Game.Lost ) { Done[Seconds] += min( Time.Delta, 0.1f ); }
		if ( game.Wave != WaveWas ) { if ( game.Wave == 1 && WaveWas == 0 ) { Done[Runs] += 1f; Stale = 1; } WaveWas = game.Wave; }
		if ( game.Phase != PhaseWas )
		{
			if ( game.Phase == Game.Building && PhaseWas == Game.Fighting ) { Done[Waves] += 1f; Stale = 1; KeptAt = -100f; }
			if ( game.Phase == Game.Lost ) { Done[Deaths] += 1f; Stale = 1; KeptAt = -100f; }
			PhaseWas = game.Phase;
		}
		if ( works.IsValid() ) { Count( Biomass, works.Hauled ); Count( Orders, works.Fired ); Count( Studies, works.Learned ); }
		if ( drops.IsValid() ) { Count( Drops, drops.Opened ); Count( LostDrops, drops.Missed ); }
		if ( cards.IsValid() ) Count( Cards, cards.Taken );
		int learned = 0;
		for ( int k = 0; k < T.Count; k++ ) learned += game.Tech[k];
		if ( game.TestTech == 0 ) Count( Research, learned );

		for ( int k = 0; k < Medal.Count; k++ )
		{
			if ( Has( k ) || !Earned( k ) ) continue;
			Pinned |= 1 << k; Fresh = k + 1; FreshAt = Clock; Dirty = 1;
			Sfx.Flat( BaseSounds.Rank, 0.8f, 1.1f ); Sfx.Flat( BaseSounds.Stamp, 0.9f, 0.9f );
		}

		if ( Applied != Switches )
		{
			Applied = Switches;
			var fx = Scene.First<SyntyEffects>();
			if ( fx.IsValid() ) fx.Apply( Switches );
		}
		if ( Dirty != 0 )
		{
			Dirty = 0;
			int levels = Quality << 20;
			for ( int k = 0; k < Levels; k++ ) levels |= Level[k] << (k * 4);
			KeepOne( levels, Switches, Pinned, 1f );
		}
		if ( Stale != 0 && Clock - KeptAt > 12f )
		{
			Stale = 0; KeptAt = Clock;
			KeepTwo( (int)Done[Kills], (int)Done[Scrap], (int)Done[Seconds], Done[Runs], Done[Waves], Done[Drops], Done[Cards] );
			KeepThree( (int)Done[Rounds], (int)Done[Biomass], (int)Done[Orders], Done[Research], Done[LostDrops], Done[Studies], Done[Deaths] );
		}
	}
}
