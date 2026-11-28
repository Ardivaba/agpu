using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the board sounds like, heard from Tictac's ledgers and never written into its rules. Every event of the ring
/// is a sound, all of them things knocked on wood, stone and iron and none of them a joke: a shape going down is a
/// stamp's thock, an iron thunk under a wooden block, a little higher or lower for every seat; the cells it opens
/// clack up into place in one short ripple; a row of three is two soft notes going up; a row of four is a warning
/// pulse that everyone hears whole, since it threatens the whole floor: three bright beats for whoever plays, four
/// dark quick ones over a double heartbeat for a rival, and never more than one a second however many fours there
/// are; the row of five is a deep hit and a short swell, after which the board says nothing more. A shape being
/// taken is a hook's clunk and then a creak under load, struck again and again and higher the further the swap has
/// come, which stops when the hold does; one that would make five in a row is a beep for the whole floor as long as
/// it is held, quicker and higher toward its end, with a dark blip under it when it is a rival's. A swap broken is a
/// snap and a thud: a clean hit for whoever broke it, a harsher crack for the one broken. A shape taken is a stone
/// slam with a gritty scrape. A press on a taken cell is the faintest tap and a stamp that is ready again a quiet
/// tick, both only for whoever plays. Whoever plays hears their own whole and dry and a rival's in the world, raised
/// for how far off the camera stands and still lower; what is done to their own shape they hear whole too.
/// No voice goes round: every sound is struck once.
/// </summary>
[Title( "Tictac Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 36 )]
public sealed class TictacSound : GpuComponent
{
	public const int Lanes = 3, Ripple = 0, Rise = 1, Pulse = 2;
	/// <summary>Metres from the camera within which a sound in the world is whole (Sfx.Carries), the least seconds between two rows of four being heard, the seconds between two creaks of one swap, and between two beeps of the danger as it begins and as it ends.</summary>
	public const float Whole = Sfx.Carries * 0.05f * Isl.Inch, FourEvery = 1f, CreakEvery = 0.75f, BeepSlow = 0.5f, BeepQuick = 0.2f;
	/// <summary>The rehearsal: seconds before its first sound, how many places a pass has, and the places at which a swap is held, becomes one that would win, and ends.</summary>
	public const float TestLead = 2f;
	public const int TestPass = 18, TestHeld = 7, TestDanger = 9, TestLet = 11;

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off): a shape put down, cells opening, a row of three, a row of four (two places), a refused press, the stamp ready again, a swap held (two places), a swap that would win held (two places), a swap broken, the same heard by the one broken, a shape taken, the row of five (two places). First as whoever plays; then a rival's, whose swaps are of a shape of whoever plays; then, of the swaps only, a rival's of another rival's.</summary>
	[Property] public float TestEvery { get; set; }
	/// <summary>For pictures: with TestEvery, none of the sounds, only what lies under them: the track.</summary>
	[Property] public bool TestBed { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Cue;         // the rehearsal's place + 1
	[Local] public float Away;      // what a rival's sound is raised by, for how far off the camera stands
	[Local] public float FourAt;    // Clock of the last row of four heard
	[Local] public float BeepAt;    // Clock of the danger's last beep
	[Local] public int Charged;     // a bit for every seat whose stamp was ready a frame ago
	[Buffer( Party.Max )] public float[] Creaked;   // Clock of the last creak of each seat's swap
	[Buffer( Lanes )] public Vector4[] Lane;     // a run of beats still to be struck: how many, Clock of the next, seconds between them, the sound
	[Buffer( Lanes )] public Vector4[] LaneIs;   // its volume, the next beat's pitch, what the pitch is multiplied by from beat to beat, 1 if it is heard whole and not in the world
	[Buffer( Lanes )] public Vector4[] LaneAt;   // where in the world it is struck

	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	static bool Plays( Party party, int k ) => k >= 0 && k < party.Players && party.Bot[k] == 0;
	Vector3 World( Party party, Vector2 at ) => new Vector3( at.x, party.Ground + 1f, at.y );
	/// <summary>A sound heard whole and dry (`mine`) or in the world and lower (`theirs`), as loud however far off the camera stands.</summary>
	void Says( Party party, bool whole, int sound, Vector2 at, float mine, float theirs, float pitch )
	{
		if ( whole ) Sfx.Flat( sound, mine, pitch );
		else Sfx.At( sound, World( party, at ), theirs * Away, pitch );
	}
	/// <summary>A run of beats of one sound, the first struck this frame.</summary>
	void Runs( int lane, int beats, float gap, int sound, float volume, float pitch, float climbs, bool whole, Vector3 where, float now )
	{
		Lane[lane] = new Vector4( beats, now, gap, sound );
		LaneIs[lane] = new Vector4( volume, pitch, climbs, whole ? 1f : 0f );
		LaneAt[lane] = new Vector4( where.x, where.y, where.z, 0f );
	}
	void Hush()
	{
		for ( int i = 0; i < Lanes; i++ ) Lane[i] = Vector4.Zero;
	}

	/// <summary>An event of the ring: `much` and `way` are what the ring's EventIs holds in z and w.</summary>
	void Heard( Party party, int what, int seat, float much, float way, Vector2 at, float now )
	{
		bool mine = Plays( party, seat );
		float tone = (mine ? 1f : 0.9f) * (0.94f + 0.025f * seat) + 0.02f * Vary( seat + 3, now );
		if ( what == Tictac.Put )
		{
			Says( party, mine, Sounds.BombPlace, at, 0.9f, 0.6f, 0.85f * tone );
			Says( party, mine, Sounds.RoofCountdown, at, 0.5f, 0.35f, 0.75f * tone );
		}
		else if ( what == Tictac.Opened ) Runs( Ripple, much >= 8f ? 4 : much >= 3f ? 3 : 2, 0.07f, Sounds.TargetDrop, 0.8f * Away, 0.9f * tone, 1.08f, false, World( party, at ), now );
		else if ( what == Tictac.Longer && much >= Tictac.Line - 1 )
		{
			if ( now - FourAt < FourEvery ) return;
			FourAt = now;
			if ( mine ) Runs( Pulse, 3, 0.18f, Sounds.TileWarn, 1f, 1.25f, 1f, true, Vector3.Zero, now );
			else
			{
				Runs( Pulse, 4, 0.12f, Sounds.TileWarn, 1f, 0.7f, 1f, true, Vector3.Zero, now );
				Sfx.Flat( Sounds.Heartbeat, 0.9f, 1.2f );
			}
		}
		else if ( what == Tictac.Longer && much >= Tictac.Line - 2 )
			Runs( Rise, 2, 0.14f, Sounds.TileLight, mine ? 0.45f : 0.3f * Away, mine ? 1f : 0.84f, 1.335f, mine, World( party, at ), now );
		else if ( what == Tictac.Won )
		{
			Hush();
			Sfx.Flat( Sounds.PodiumLand, 1f, 0.75f );
			Sfx.Flat( Sounds.SkateSpot, 0.7f, 0.85f );
		}
		else if ( what == Tictac.Refused && mine ) Sfx.Flat( Sounds.LavaStep, 0.18f, 0.7f );
		else if ( what == Tictac.Swapping )
		{
			bool robbed = Plays( party, (int)much - 1 );
			Says( party, mine || robbed, Sounds.HookClunk, at, robbed ? 0.85f : 0.6f, 0.5f, robbed ? 0.9f : 1f );
		}
		else if ( what == Tictac.Swapped )
		{
			bool whole = mine || Plays( party, (int)much - 1 );
			Says( party, whole, Sounds.BlockLand, at, 0.8f, 0.45f, 1.15f * tone );
			Says( party, whole, Sounds.BombPlace, at, 0.9f, 0.45f, 0.6f * tone );
			Says( party, whole, Sounds.MotoSkid, at, 0.3f, 0.22f, 1.4f );
		}
		else if ( what == Tictac.Broken )
		{
			if ( Plays( party, (int)much ) )
			{
				Sfx.Flat( Sounds.SkatePop, 0.8f, 1f );
				Sfx.Flat( Sounds.Hit, 0.6f, 1f );
				Sfx.Flat( Sounds.Thud, 0.5f, 0.9f );
			}
			else if ( mine )
			{
				Sfx.Flat( Sounds.FloorCrack, 0.6f, 1.3f );
				Sfx.Flat( Sounds.Hit, 0.7f, 0.7f );
				Sfx.Flat( Sounds.Thud, 0.8f, 0.75f );
			}
			else
			{
				Sfx.At( Sounds.SkatePop, World( party, at ), 0.4f * Away, 0.95f );
				Sfx.At( Sounds.Thud, World( party, at ), 0.35f * Away, 0.9f );
			}
		}
	}

	static void Ticks() { Sfx.Flat( Sounds.Tick, 0.2f, 1.3f ); }

	/// <summary>Seat k's swap of `robbed`'s shape while it is held, `along` 0..1: its creak, struck again every CreakEvery.</summary>
	void Creaks( Party party, int k, int robbed, float along, Vector2 at, float now )
	{
		if ( now - Creaked[k] < CreakEvery ) return;
		Creaked[k] = now;
		float pitch = 0.8f + 0.5f * along + 0.03f * Vary( k + 11, now );
		if ( Plays( party, robbed ) ) Sfx.Flat( Sounds.IceCreak, 1.6f, pitch );
		else if ( Plays( party, k ) ) Sfx.Flat( Sounds.IceCreak, 0.8f + 0.3f * along, pitch );
		else Sfx.At( Sounds.IceCreak, World( party, at ), 0.45f * Away, pitch );
	}

	/// <summary>The danger while a swap that would make five in a row is held, `along` 0..1: a beep for the whole floor, `own` if whoever plays holds it.</summary>
	void Beeps( float along, bool own, float now )
	{
		if ( now - BeepAt < mix( BeepSlow, BeepQuick, along ) ) return;
		BeepAt = now;
		Sfx.Flat( Sounds.RaceBeep, 0.5f, (own ? 1.25f : 1f) * (1f + 0.5f * along) );
		if ( !own ) Sfx.Flat( Sounds.TileWarn, 0.35f, 0.6f + 0.3f * along );
	}

	void Rehearse( Party party, float now )
	{
		float place = (party.Since - TestLead) / max( TestEvery, 0.1f );
		if ( party.Since < TestLead || TestBed ) return;
		int cue = (int)floor( place ), pass = cue / TestPass, c = cue % TestPass;
		if ( pass > 2 ) return;
		bool struck = cue != Cue - 1;
		Cue = cue + 1;
		int me = 0, bot = 1;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else bot = k; }
		int next = (bot + 1) % party.Players == me ? (bot + 2) % party.Players : (bot + 1) % party.Players;
		int seat = pass == 0 ? me : bot, robbed = pass == 0 ? bot : pass == 1 ? me : next;
		var at = new Vector2( party.At[seat].x, party.At[seat].z );
		float spot = place - pass * TestPass;
		if ( spot >= TestHeld && spot < TestLet )
		{
			float along = spot < TestDanger ? (spot - TestHeld) / (TestDanger - TestHeld) : (spot - TestDanger) / (TestLet - TestDanger);
			Creaks( party, seat, robbed, along, at, now );
			if ( spot >= TestDanger ) Beeps( along, pass == 0, now );
		}
		if ( !struck ) return;
		if ( c == TestHeld || c == TestDanger ) Heard( party, Tictac.Swapping, seat, robbed + 1, c == TestDanger ? 1f : 0f, at, now );
		else if ( c == 11 ) Heard( party, Tictac.Broken, pass == 0 ? bot : seat, pass == 0 ? me : next, 0f, at, now );
		else if ( c == 12 && pass == 0 ) Heard( party, Tictac.Broken, me, bot, 0f, at, now );
		else if ( c == 13 ) Heard( party, Tictac.Swapped, seat, robbed + 1, 0f, at, now );
		else if ( pass > 1 ) return;
		else if ( c == 0 ) Heard( party, Tictac.Put, seat, 1f, 0f, at, now );
		else if ( c == 1 ) Heard( party, Tictac.Opened, seat, 9f, 0f, at, now );
		else if ( c == 2 ) Heard( party, Tictac.Longer, seat, 3f, 0f, at, now );
		else if ( c == 3 ) Heard( party, Tictac.Longer, seat, 4f, 0f, at, now );
		else if ( c == 5 ) Heard( party, Tictac.Refused, seat, 0f, 0f, at, now );
		else if ( c == 6 && pass == 0 ) Ticks();
		else if ( c == 14 ) Heard( party, Tictac.Won, seat, 5f, 0f, at, now );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var tictac = Scene.First<Tictac>();
		if ( !party.IsValid() || !party.Started || !tictac.IsValid() || party.Floor != Party.Tictac ) { Hush(); Charged = -1; return; }
		float now = party.Clock;
		var camera = Scene.First<PartyCamera>();
		Away = camera.IsValid() ? clamp( camera.Distance / Whole, 1f, 6f ) : 3f;
		if ( TestEvery > 0f ) Rehearse( party, now );
		else
		{
			int next = tictac.EventNext;
			if ( tictac.Round != Round || next < Handled )
			{
				Round = tictac.Round; Handled = 0; FourAt = -100f; BeepAt = -100f; Hush();
				for ( int k = 0; k < Party.Max; k++ ) Creaked[k] = -100f;
			}
			int from = max( Handled, next - Tictac.Events );
			for ( int e = 0; e < Tictac.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = tictac.Event[n % Tictac.Events]; var its = tictac.EventIs[n % Tictac.Events];
				Heard( party, (int)was.w, (int)its.x, its.z, its.w, new Vector2( was.x, was.y ), now );
			}
			Handled = next;
			int charged = 0;
			bool live = party.Phase == Party.Play && tictac.Winner < 0, own = false;
			float danger = -1f;
			for ( int k = 0; k < party.Players; k++ )
			{
				var swap = tictac.Swap[k];
				int cell = (int)swap.x - 1;
				if ( live && cell >= 0 )
				{
					Creaks( party, k, tictac.Owner[cell] - 1, swap.y, Tictac.Centre( cell ), now );
					if ( swap.z > 0.5f ) { danger = max( danger, swap.y ); own = own || party.Bot[k] == 0; }
				}
				else Creaked[k] = -100f;
				if ( tictac.Ready( k, now ) < 1f ) continue;
				charged |= 1 << k;
				if ( live && party.Bot[k] == 0 && (Charged & (1 << k)) == 0 ) Ticks();
			}
			if ( danger >= 0f ) Beeps( danger, own, now );
			Charged = charged;
		}
		for ( int i = 0; i < Lanes; i++ )
		{
			var lane = Lane[i]; var how = LaneIs[i]; var where = LaneAt[i];
			if ( lane.x < 0.5f || now < lane.y ) continue;
			if ( how.w > 0.5f ) Sfx.Flat( (int)lane.w, how.x, how.y );
			else Sfx.At( (int)lane.w, new Vector3( where.x, where.y, where.z ), how.x, how.y );
			Lane[i] = new Vector4( lane.x - 1f, lane.y + lane.z, lane.z, lane.w );
			LaneIs[i] = new Vector4( how.x, how.y * how.z, how.z, how.w );
		}
	}
}
