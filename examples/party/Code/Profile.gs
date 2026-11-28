using static Sandbox.Gpu.Glsl;

/// <summary>Every sound the game makes passes here, at the level the player set.</summary>
public static class Vol
{
	public static void PlayAt( int sound, Vector3 at, float volume, float pitch, float range ) { float sent = volume * Profile.Gain( Profile.Effects ); Sound.PlayAt( sound, at, sent, pitch, range ); Tell( sound, sent, 0 ); }
	public static void Play2D( int sound, float volume, float pitch, int flags ) { float sent = volume * Profile.Gain( Profile.Effects ); Sound.Play2D( sound, sent, pitch, flags ); Tell( sound, sent, 0 ); }
	public static void Loop2D( int slot, int sound, float volume, float pitch ) { Sound.Loop2D( slot, sound, volume, pitch ); Tell( sound, volume, 1 ); }
	public static void Loop( int slot, int sound, Vector3 at, float volume, float pitch, float range ) { Sound.Loop( slot, sound, at, volume, pitch, range ); Tell( sound, volume, 1 ); }
	public static void Tell( int sound, float volume, int looped )
	{
		var desk = Scene.First<SoundDesk>();
		if ( desk.IsValid() && desk.Open ) desk.Heard( sound, volume, looped );
	}
}

/// <summary>
/// What the player has set, and what outlasts the game: the four volumes, the picture's grade and switches, how many
/// seats a match has, and the player's own look. The settings change it through its messages; it hands the switches
/// to SyntyEffects, the look to Look (seat 0) and keeps itself in the player's save slot 1 (launch.ps1 puts it back).
/// The look is a choice for each of Look's eight slots. Six are the slot's third number, packed from the lowest bit up
/// as body 6 bits, skin 4, hair 5, legs 5, shoes 4, head 6; the face is 5 bits of the first number, from bit 24, above
/// the levels, the grade and the seats; the shirt is 5 bits of the second, from bit 16, above the switches (a save from
/// before there were shirts has none there: the seat's own colour). A kept choice the slot no longer has is its first.
/// </summary>
[Title( "Profile" ), Category( "Party" ), Icon( "badge" ), Order( 4 )]
public sealed class Profile : GpuComponent
{
	public const int Master = 0, Music = 1, Effects = 2, Ambience = 3, Levels = 4;
	public const int Lamps = 0, LampShadows = 1, Volumetrics = 2, AmbientOcclusion = 3, Figures = 4, Water = 5, Ice = 6, Particles = 7, PartyLights = 8, Shake = 9, Moving = 10, Switched = 11;
	public const int TutorialsOff = 15; // a switch above the picture's, kept with them: set once the player has put the tutorials away (T), so a save from before there were any shows them
	public const int Low = 0, Medium = 1, High = 2;
	const int Graded = 1 << LampShadows | 1 << Volumetrics | 1 << AmbientOcclusion;
	const int Bare = 0, Dressing = 1, Dressed = 2;
	const int InThird = 0, InFirst = 1, InSecond = 2, SwitchBits = 0xffff;
	static readonly int[] LookAt = { 0, 6, 10, 15, 20, 24, 24, 16 };
	static readonly int[] LookBits = { 6, 4, 5, 5, 4, 6, 5, 5 };
	static int Where( int slot ) => slot == Look.Face ? InFirst : slot == Look.Shirt ? InSecond : InThird;

	[Property] public int SavedA1 { get; set; }
	[Property] public int SavedB1 { get; set; }
	[Property] public int SavedC1 { get; set; }
	[Property] public float SavedX1 { get; set; }
	[Local] public bool Started;
	[Local, Size( Levels )] public int[] Level;
	[Local] public int Quality;
	[Local] public int Switches;
	[Local] public int Seats;
	[Local] public int Dirty;
	[Local] public int Applied;
	[Local] public int Seated;
	[Local] public int Dress;       // Bare until Look has been handed the kept look, Dressing until it wears it, then Dressed: its changes are kept
	[Local] public int Wore;        // seat 0's look, packed: all of it but the face
	[Local] public int WoreFace;    // and its face, where the first number has it
	[Local] public int WoreShirt;   // and its shirt, where the second has it
	[Local] public int Awaited;

	[Glsl( "sgEmit(1101u, uint({0}), uint({1}), uint({2}), vec4(float({3}), 0.0, 0.0, 0.0))" )] static void KeepOne( int a, int b, int c, float x ) { }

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

	/// <summary>The tutorials play as everyone falls to a storey, unless the player has put them away.</summary>
	public static bool Tutorials()
	{
		var p = Scene.First<Profile>();
		return !p.IsValid() || !p.Started || (p.Switches >> TutorialsOff & 1) == 0;
	}

	/// <summary>The choice a packed look has for a slot (0 if the slot has no such choice today).</summary>
	public static int Kept( int packed, int slot )
	{
		int choice = packed >> LookAt[slot] & ((1 << LookBits[slot]) - 1);
		return choice < LookTable.Choices[slot] ? choice : 0;
	}
	/// <summary>Seat 0's look as it is kept: the part of it one of the three numbers has (InFirst the face, InSecond the shirt, InThird the rest).</summary>
	static int Packed( Look look, int where )
	{
		int packed = 0;
		for ( int slot = 0; slot < Look.Slots; slot++ )
		{
			int worn = look.Worn( 0, slot );
			if ( Where( slot ) == where ) packed |= (worn < 1 << LookBits[slot] ? worn : 0) << LookAt[slot];
		}
		return packed;
	}

	[Message] public void SetLevel( int channel, int level ) { Level[channel] = clamp( level, 0, 10 ); Dirty = 1; }
	[Message] public void Flip( int what ) { Switches ^= 1 << what; Dirty = 1; }
	[Message] public void SetQuality( int quality )
	{
		Quality = quality; Dirty = 1;
		Switches = (Switches & ~Graded) | (quality == Low ? 0 : quality == Medium ? 1 << LampShadows | 1 << AmbientOcclusion : Graded);
	}
	[Message] public void SetSeats( int seats ) { Seats = clamp( seats, 2, Party.Max ); Dirty = 1; }
	[Message] public void Flush() { Dirty = 1; }

	/// <summary>The one place the number of seats reaches the match.</summary>
	static void SeatTheMatch( Party party, int seats )
	{
		party.SetSeats( seats );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !Started )
		{
			Started = true; Applied = -1;
			bool kept = SavedX1 > 0.5f;
			for ( int k = 0; k < Levels; k++ ) Level[k] = kept ? clamp( SavedA1 >> (k * 4) & 15, 0, 10 ) : 8;
			Quality = kept ? clamp( SavedA1 >> 16 & 3, 0, 2 ) : High;
			Seats = kept ? clamp( SavedA1 >> 20 & 15, 2, Party.Max ) : party.IsValid() ? clamp( party.Seats, 2, Party.Max ) : 6;
			Switches = kept ? SavedB1 & SwitchBits : (1 << Switched) - 1;
			Seated = Seats;
		}
		if ( Applied != Switches )
		{
			Applied = Switches;
			var fx = Scene.First<SyntyEffects>();
			if ( fx.IsValid() ) fx.Apply( Switches );
		}
		if ( Seated != Seats && party.IsValid() ) { Seated = Seats; SeatTheMatch( party, Seats ); }
		var look = Scene.First<Look>();
		if ( look.IsValid() && look.Started )
		{
			int worn = Packed( look, InThird ), face = Packed( look, InFirst ), shirt = Packed( look, InSecond );
			if ( Dress == Bare )
			{
				Dress = SavedX1 > 0.5f ? Dressing : Dressed; Wore = worn; WoreFace = face; WoreShirt = shirt;
				if ( Dress == Dressing )
				{
					Wore = 0; WoreFace = Kept( SavedA1, Look.Face ) << LookAt[Look.Face]; WoreShirt = Kept( SavedB1, Look.Shirt ) << LookAt[Look.Shirt];
					for ( int slot = 0; slot < Look.Slots; slot++ )
					{
						int choice = Kept( slot == Look.Face ? SavedA1 : slot == Look.Shirt ? SavedB1 : SavedC1, slot );
						look.Choose( 0, slot, choice );
						if ( Where( slot ) == InThird ) Wore |= choice << LookAt[slot];
					}
				}
			}
			else if ( Dress == Dressing ) { if ( (worn == Wore && face == WoreFace && shirt == WoreShirt) || ++Awaited > 8 ) { Dress = Dressed; Wore = worn; WoreFace = face; WoreShirt = shirt; } }
			else if ( worn != Wore || face != WoreFace || shirt != WoreShirt ) { Wore = worn; WoreFace = face; WoreShirt = shirt; Dirty = 1; }
		}
		if ( Dirty != 0 )
		{
			Dirty = 0;
			int levels = Quality << 16 | Seats << 20 | (Dress == Bare ? SavedA1 & 31 << LookAt[Look.Face] : WoreFace);
			for ( int k = 0; k < Levels; k++ ) levels |= Level[k] << (k * 4);
			KeepOne( levels, (Switches & SwitchBits) | (Dress == Bare ? SavedB1 & 31 << LookAt[Look.Shirt] : WoreShirt), Dress == Bare ? SavedC1 : Wore, 1f );
		}
	}
}
