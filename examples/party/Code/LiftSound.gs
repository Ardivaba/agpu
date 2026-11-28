using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the lifts sound like, heard from Lift's ledgers and never written into its rules. Every event of the ring is
/// a sound, all of them a lift's own machinery and none of them a joke. A call is the only bell of the floor: one
/// soft ding at each called lift, struck in the order they will come and each a tone lower than the one before, so
/// that the order is heard. A lift counts its own last second down with a quiet wooden tick at its place, and opens
/// with a winch and a relay's clunk and hum there; the first of a lap is also a relay's clack for everyone: go.
/// From then on the floor's counter ticks for everyone, quicker and higher the nearer the lap's last lift is to
/// shutting, which is when the floor goes. A gate sliding shut is its winch at that lift, and under the last one of
/// a lap a whine rises for exactly as long as the gate takes, its relay falling in as it shuts. A lift shut is steel
/// plates locked and a thunk at its place, lightly; the lap's end is the same slam whole and heavy for everyone with
/// a deep hit under it, unless the round is won with it. Whoever plays and rides hears the car's winch run down and set itself the moment their lift
/// shuts on them; a rival's ride is a soft latch at their lift. Being put off an over-full lift is a body thrown
/// against sheet metal. Through a lap's last second and a half the strip of the lobby that goes next creaks under
/// its load, along the edge, louder and higher each time; a moment after the lap's slam it lets go, concrete
/// cracking and a slab falling away, whole for everyone, and those left behind go with it: only whoever plays hears
/// their own trapdoor in it, a clack, a heavy hatch and the air of the fall. Going over the lobby's edge is a scuff
/// and the air of a long fall: whole and with a deep hit for whoever plays, and a rival's loud in the world, since
/// it can end the round. A lap nobody rode is a dull double clunk. The last ride, whenever it comes, is a deep hit
/// and a short swell, after which the lifts say nothing more. Whoever plays hears their own whole and dry and a rival's in the world, raised for how far off the
/// camera stands and still lower. No voice goes round: every sound is struck once.
/// </summary>
[Title( "Lift Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 37 )]
public sealed class LiftSound : GpuComponent
{
	public const int Lanes = Lift.Cars + 1, Dull = Lift.Cars;
	/// <summary>Metres from the camera within which a sound in the world is whole (Sfx.Carries), the seconds between two ticks of the floor's counter as a lap's first lift opens and as its last shuts, between a call and its first bell (the call comes with the slam of the lap before), two bells of a call and two ticks of a lift's countdown, the seconds before it opens that a lift counts down, what a bell's pitch is multiplied by from one lift to the next, how far into the surge's sound its relay falls in, the seconds before a lap's end that the lobby's next strip strains for and between two of its creaks, and the seconds after the lap's slam that it drops.</summary>
	public const float Whole = Sfx.Carries * 0.05f * Isl.Inch, TickSlow = 0.45f, TickQuick = 0.09f, BellAfter = 0.45f, BellEvery = 0.17f, CountEvery = 0.33f, CountFrom = 1f, BellFalls = 0.891f, SurgeRelay = 0.65f, StrainFrom = 1.5f, StrainEvery = 0.4f, DropAfter = 0.15f;
	/// <summary>The rehearsal: seconds before its first sound, the place at which its lap begins and the place its sounds go on from after that lap; in that lap one lift opens TestFirst seconds in and another Lift.Stagger after it.</summary>
	public const float TestLead = 2f, TestFirst = 1f;
	public const int TestLap = 1, TestAfter = 7, Gives = 1, Trap = 2;

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off): a call of four lifts, then a first lap of two lifts as it is played (each lift's countdown, its opening, the floor's counter, each gate shutting, each lift shut, the lap's end), and from the eighth place on a ride of whoever plays, a rival's ride, whoever plays put off, a rival put off, the floor giving way under whoever plays, the lobby's strip dropping alone, whoever plays going over the edge, a rival going over it, a lap nobody rode, the last ride (two places).</summary>
	[Property] public float TestEvery { get; set; }
	/// <summary>For pictures: with TestEvery, none of the sounds, only what lies under them: the track.</summary>
	[Property] public bool TestBed { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Cue;         // the rehearsal's place + 1
	[Local] public float Lapped;    // seconds of the rehearsal's lap a frame ago
	[Local] public float Away;      // what a rival's sound is raised by, for how far off the camera stands
	[Local] public float TickAt;    // Clock of the counter's last tick
	[Local] public float StrainAt;  // Clock of the strip's last creak
	[Local] public float Dropped;   // Lift.EdgeAt of the last strip heard to drop
	[Local] public float DropAt;    // Clock the strip's drop is to be struck (0: none is due)
	[Local] public int DropIs;      // what is struck then: Gives (the strip letting go) | Trap (the trapdoor of whoever plays)
	[Buffer( Lift.Cars )] public float[] Counted;   // Clock of the last tick of each lift's countdown
	[Buffer( Lanes )] public Vector4[] Lane;     // a run of beats still to be struck: how many, Clock of the next, seconds between them, the sound; a lane a lift for its bell, then the dull clunk
	[Buffer( Lanes )] public Vector4[] LaneIs;   // its volume, the next beat's pitch, what the pitch is multiplied by from beat to beat, 1 if it is heard whole and not in the world
	[Buffer( Lanes )] public Vector4[] LaneAt;   // where in the world it is struck

	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	static bool Plays( Party party, int k ) => k >= 0 && k < party.Players && party.Bot[k] == 0;
	Vector3 World( Party party, Vector2 at ) => new Vector3( at.x, party.Ground + 1f, at.y );
	/// <summary>Where lift i is heard from: the front of its platform.</summary>
	Vector3 Place( Party party, int i ) => World( party, new Vector2( Lift.CarAt( i ).x, -Lift.Front ) );
	/// <summary>A run of beats of one sound, the first struck at `first`.</summary>
	void Runs( int lane, int beats, float gap, int sound, float volume, float pitch, float climbs, bool whole, Vector3 where, float first )
	{
		Lane[lane] = new Vector4( beats, first, gap, sound );
		LaneIs[lane] = new Vector4( volume, pitch, climbs, whole ? 1f : 0f );
		LaneAt[lane] = new Vector4( where.x, where.y, where.z, 0f );
	}
	void Hush()
	{
		for ( int i = 0; i < Lanes; i++ ) Lane[i] = Vector4.Zero;
	}

	/// <summary>The bell of called lift i, the `rank`th of its lap to come.</summary>
	void Rings( Party party, int i, int rank, float now )
	{
		Runs( i, 1, 0f, Sounds.LiftDing, 0.55f * Away, 1.19f * pow( BellFalls, (float)rank ), 1f, false, Place( party, i ), now + BellAfter + BellEvery * rank );
	}

	/// <summary>Lift i's own countdown, `comes` seconds before it opens.</summary>
	void Counts( Party party, int i, float comes, float now )
	{
		if ( comes <= 0f || comes > CountFrom || now - Counted[i] < CountEvery ) return;
		Counted[i] = now;
		Sfx.At( Sounds.RoofCountdown, Place( party, i ), 0.4f * Away, 1f + 0.4f * (1f - comes / CountFrom) );
	}

	/// <summary>The floor's counter, `since` seconds into the `span` between a lap's first lift opening and its last shutting.</summary>
	void Ticking( float since, float span, float now )
	{
		float along = clamp( since / max( span, 0.1f ), 0f, 1f );
		if ( now - TickAt < mix( TickSlow, TickQuick, along ) ) return;
		TickAt = now;
		Sfx.Flat( Sounds.Tick, 0.35f + 0.25f * along, 0.9f + 0.6f * along );
	}

	/// <summary>The lobby's next strip under strain, `left` seconds before the lap ends: a creak somewhere along the edge at `edge`.</summary>
	void Strains( Party party, float edge, float left, float now )
	{
		if ( left <= 0f || left > StrainFrom || now - StrainAt < StrainEvery ) return;
		StrainAt = now;
		float along = 1f - left / StrainFrom;
		Sfx.At( Sounds.IceCreak, World( party, new Vector2( Vary( 17, now ) * Lift.Wide * 0.6f, edge - Lift.Strip * 0.5f ) ), (0.5f + 0.5f * along) * Away, 0.7f + 0.3f * along );
	}

	/// <summary>Something is struck DropAfter seconds from now, with whatever is already due then.</summary>
	void Drops( int what, float now )
	{
		if ( DropIs == 0 ) DropAt = now + DropAfter;
		DropIs |= what;
	}

	/// <summary>An event of the ring. `marked`: the lift is its lap's first to open (Opened) or last to shut (Closing), or the ride is the round's last (Rode).</summary>
	void Heard( Party party, int what, int seat, int car, Vector2 at, bool marked, float now )
	{
		bool mine = Plays( party, seat );
		float tone = 0.94f + 0.025f * seat + 0.02f * Vary( seat + 3, now );
		if ( what == Lift.Opened && car >= 0 )
		{
			Sfx.At( Sounds.KartRescue, Place( party, car ), 0.3f * Away, 1.5f );
			Sfx.At( Sounds.SkateSpot, Place( party, car ), 0.3f * Away, 1.2f );
			if ( !marked ) return;
			Sfx.Flat( Sounds.FlipperClack, 0.7f, 0.7f );
			Sfx.Flat( Sounds.SkateSpot, 0.35f, 1.2f );
			TickAt = -100f;
		}
		else if ( what == Lift.Closing && car >= 0 )
		{
			Sfx.At( Sounds.KartRescue, Place( party, car ), 0.35f * Away, 1.25f );
			if ( marked ) Sfx.Flat( Sounds.PowerSurge, 0.4f, SurgeRelay / Lift.CloseSeconds );
		}
		else if ( what == Lift.Met && car >= 0 )
		{
			Sfx.At( Sounds.Morph, Place( party, car ), 0.4f * Away, 0.9f );
			Sfx.At( Sounds.BombPlace, Place( party, car ), 0.35f * Away, 0.7f );
		}
		else if ( what == Lift.Lapped )
		{
			Sfx.Flat( Sounds.Morph, 0.75f, 0.8f );
			Sfx.Flat( Sounds.FloorSlam, 0.35f, 0.7f );
		}
		else if ( what == Lift.Empty ) Runs( Dull, 2, 0.26f, Sounds.HookClunk, 0.7f, 0.7f, 0.9f, true, Vector3.Zero, now );
		else if ( what == Lift.Won )
		{
			Hush();
			DropIs &= Trap;
			Sfx.Flat( Sounds.PodiumLand, 1f, 0.75f );
			Sfx.Flat( Sounds.SkateSpot, 0.7f, 0.85f );
		}
		else if ( seat < 0 || seat >= Party.Max ) return;
		else if ( what == Lift.Rode )
		{
			if ( !mine ) Sfx.At( Sounds.HookClunk, World( party, at ), 0.45f * Away, 1.25f * tone );
			else if ( !marked ) Sfx.Flat( Sounds.KartRescue, 0.7f, 0.7f );
		}
		else if ( what == Lift.PutOff )
		{
			if ( !mine ) { Sfx.At( Sounds.RackBump, World( party, at ), 0.7f * Away, 0.9f * tone ); return; }
			Sfx.Flat( Sounds.RackBump, 0.7f, 0.8f );
			Sfx.Flat( Sounds.Hit, 0.45f, 0.7f );
			Sfx.Flat( Sounds.Thud, 0.55f, 0.75f );
		}
		else if ( what == Lift.Left && mine ) Drops( Trap, now );
		else if ( what == Lift.Fell )
		{
			if ( !mine )
			{
				Sfx.At( Sounds.Dash, World( party, at ), 0.8f * Away, 0.75f * tone );
				Sfx.At( Sounds.LavaAir, World( party, at ), 0.8f * Away, 0.75f * tone );
				return;
			}
			Sfx.Flat( Sounds.Dash, 0.9f, 0.75f );
			Sfx.Flat( Sounds.LavaAir, 0.75f, 0.6f );
			Sfx.Flat( Sounds.FloorSlam, 0.4f, 0.6f );
		}
	}

	void Rehearse( Party party, float now )
	{
		float every = max( TestEvery, 0.1f ), place = (party.Since - TestLead) / every;
		if ( party.Since < TestLead || TestBed ) return;
		int cue = (int)floor( place );
		bool struck = cue != Cue - 1;
		Cue = cue + 1;
		int me = 0, bot = 1;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else bot = k; }
		var mine = new Vector2( party.At[me].x, party.At[me].z ); var theirs = new Vector2( party.At[bot].x, party.At[bot].z );
		float since = (place - TestLap) * every, was = Lapped, second = TestFirst + Lift.Stagger, opens = Lift.OpenFirst, slides = opens - Lift.CloseSeconds;
		Lapped = since;
		Counts( party, 2, TestFirst - since, now );
		Counts( party, 0, second - since, now );
		Strains( party, Lift.Near, second + opens - since, now );
		if ( since >= TestFirst && since < second + opens ) Ticking( since - TestFirst, second + opens - TestFirst, now );
		if ( was < TestFirst && since >= TestFirst ) Heard( party, Lift.Opened, -1, 2, Vector2.Zero, true, now );
		if ( was < second && since >= second ) Heard( party, Lift.Opened, -1, 0, Vector2.Zero, false, now );
		if ( was < TestFirst + slides && since >= TestFirst + slides ) Heard( party, Lift.Closing, -1, 2, Vector2.Zero, false, now );
		if ( was < TestFirst + opens && since >= TestFirst + opens ) Heard( party, Lift.Met, -1, 2, Vector2.Zero, false, now );
		if ( was < second + slides && since >= second + slides ) Heard( party, Lift.Closing, -1, 0, Vector2.Zero, true, now );
		if ( was < second + opens && since >= second + opens ) { Heard( party, Lift.Met, -1, 0, Vector2.Zero, false, now ); Heard( party, Lift.Lapped, -1, -1, Vector2.Zero, false, now ); Drops( Gives, now ); }
		if ( !struck ) return;
		if ( cue == 0 ) { Rings( party, 2, 0, now ); Rings( party, 0, 1, now ); Rings( party, 4, 2, now ); Rings( party, 3, 3, now ); }
		else if ( cue == TestAfter ) Heard( party, Lift.Rode, me, 2, mine, false, now );
		else if ( cue == TestAfter + 1 ) Heard( party, Lift.Rode, bot, 2, theirs, false, now );
		else if ( cue == TestAfter + 2 ) Heard( party, Lift.PutOff, me, 2, mine, false, now );
		else if ( cue == TestAfter + 3 ) Heard( party, Lift.PutOff, bot, 2, theirs, false, now );
		else if ( cue == TestAfter + 4 ) { Heard( party, Lift.Left, me, -1, mine, false, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * me ); }
		else if ( cue == TestAfter + 5 ) Drops( Gives, now );
		else if ( cue == TestAfter + 6 ) { Heard( party, Lift.Fell, me, -1, mine, false, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * me ); }
		else if ( cue == TestAfter + 7 ) { Heard( party, Lift.Fell, bot, -1, theirs, false, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * bot ); }
		else if ( cue == TestAfter + 8 ) Heard( party, Lift.Empty, -1, -1, Vector2.Zero, false, now );
		else if ( cue == TestAfter + 9 ) Heard( party, Lift.Won, me, 2, mine, false, now );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var lift = Scene.First<Lift>();
		if ( !party.IsValid() || !party.Started || !lift.IsValid() || party.Floor != Party.Lift ) { Hush(); return; }
		float now = party.Clock;
		var camera = Scene.First<PartyCamera>();
		Away = camera.IsValid() ? clamp( camera.Distance / Whole, 1f, 6f ) : 3f;
		if ( TestEvery > 0f ) Rehearse( party, now );
		else
		{
			int next = lift.EventNext;
			if ( lift.Round != Round || next < Handled )
			{
				Round = lift.Round; Handled = 0; TickAt = -100f; StrainAt = -100f; Dropped = lift.EdgeAt; DropAt = 0f; DropIs = 0; Hush();
				for ( int i = 0; i < Lift.Cars; i++ ) Counted[i] = -100f;
			}
			float first = 1e9f, latest = -1e9f;
			for ( int i = 0; i < Lift.Cars; i++ )
			{
				var door = lift.Doors[i];
				if ( door.y < 0.5f ) continue;
				first = min( first, door.z ); latest = max( latest, door.w );
			}
			int from = max( Handled, next - Lift.Events );
			bool won = false;
			for ( int e = 0; e < Lift.Events; e++ )
			{
				int n = from + e;
				if ( n < next && (int)lift.Event[n % Lift.Events].w == Lift.Won ) won = true;
			}
			for ( int e = 0; e < Lift.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = lift.Event[n % Lift.Events]; var its = lift.EventIs[n % Lift.Events];
				int what = (int)was.w, car = (int)its.y;
				if ( what == Lift.Called )
				{
					for ( int i = 0; i < Lift.Cars; i++ )
					{
						if ( lift.Doors[i].y < 0.5f ) continue;
						int rank = 0;
						for ( int j = 0; j < Lift.Cars; j++ ) if ( lift.Doors[j].y > 0.5f && lift.Doors[j].z < lift.Doors[i].z ) rank++;
						Rings( party, i, rank, now );
					}
					continue;
				}
				if ( what == Lift.Lapped && won ) continue;
				bool marked = what == Lift.Rode ? lift.Room == 1 : car >= 0 && car < Lift.Cars && (what == Lift.Opened ? lift.Doors[car].z <= first + 0.01f : what == Lift.Closing && lift.Doors[car].w >= latest - 0.01f);
				Heard( party, what, (int)its.x, car, new Vector2( was.x, was.y ), marked, now );
			}
			Handled = next;
			if ( lift.EdgeAt != Dropped ) { Dropped = lift.EdgeAt; if ( lift.Stage != Lift.Over ) Drops( Gives, now ); }
			if ( party.Phase == Party.Play && lift.Stage == Lift.Lap && !lift.TestOpen )
			{
				for ( int i = 0; i < Lift.Cars; i++ ) Counts( party, i, lift.Comes( i, now ), now );
				if ( now >= first && now < latest ) Ticking( now - first, latest - first, now );
				if ( lift.Edge > Lift.EdgeLeast ) Strains( party, lift.Edge, latest - now, now );
			}
		}
		if ( DropIs != 0 && now >= DropAt )
		{
			if ( (DropIs & Gives) != 0 )
			{
				Sfx.Flat( Sounds.FloorCrack, 0.8f, 0.7f );
				Sfx.Flat( Sounds.CeilingSlam, 0.6f, 0.6f );
			}
			if ( (DropIs & Trap) != 0 )
			{
				Sfx.Flat( Sounds.TileDrop, 0.85f, 0.85f );
				Sfx.Flat( Sounds.HatchDrop, 0.65f, 0.7f );
				Sfx.Flat( Sounds.LavaAir, 0.6f, 0.7f );
			}
			DropIs = 0;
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
