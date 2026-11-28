using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the bell tower sounds like, heard from Bell's ledgers and never written into its rules. Everything here is
/// bronze or timber and none of it a joke. A ring let go is a bell struck: the lift's bell pitched far down and laid
/// over itself at a bell's own partials (the strike note, the minor third above it, the octave, and for a deep one
/// the hum an octave under and a twin a hair sharp that makes it waver), with a steel clank for the clapper, a
/// goalpost's clang for the body and a low thump for the air it moves. A tap is a small high bell that is soon gone;
/// the full is a deep toll that hangs for seconds; every seat's bell is its own note. Everyone hears every ring:
/// whoever plays theirs whole, a rival's lower, its clapper, body and air in the world. While a seat winds up, a wooden
/// ratchet clicks quicker and higher and hollow iron thrums up an octave under it, so that the wind is heard to
/// rise; at the full the ratchet stops and the metal trembles through the moment before the ring goes off by
/// itself. A wind stops the frame its ring does, so a broken one is cut dead: a short cracked clank with nothing
/// ringing after it, a rattle and a dull thud; a firm clean hit for whoever plays and did the breaking, a harsher
/// crack for whoever plays and was broken. A seat thrown is a body hit and the air out of a cushion, harder by how
/// hard. Two balls that meet hard are a hollow knock of boards and a rattle of the cage, louder and lower the
/// harder: whole when whoever plays is one of them, and never on top of a wind it broke. The ball of whoever plays
/// is heard to roll: a dull knock for every plank it crosses, so quicker with its speed, and louder and higher from
/// a walk to a run; a rival's is not heard at all. The ring of planks that goes next creaks and rattles somewhere along the rim, more and higher through its
/// warning, and drops as timber smashing loose and boards knocking away down the shaft, whole for everyone. Going
/// over the edge is a scuff and the air of a long fall: whole and with a deep hit for whoever plays; and when it was
/// whoever plays that put a rival over, one low toll under it. The last one standing is the great bell, once, after
/// which the tower says nothing more. No voice goes round: every sound is struck once.
/// </summary>
[Title( "Bell Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 39 )]
public sealed class BellSound : GpuComponent
{
	public const int Lanes = 1, Shaft = 0;
	/// <summary>Metres from the camera within which a sound in the world is whole (Sfx.Carries); what the lift's bell is pitched by to be the strike note of a tap, of a full ring and of the great bell; a bell's partials over its strike note (the third, the octave, the twelfth, the hum, the wavering twin); how loud a rival's bell is beside one's own; the seconds the lift's bell rings at its own pitch.</summary>
	public const float Whole = Sfx.Carries * 0.05f * Isl.Inch, TapPitch = 0.38f, FullPitch = 0.1f, GreatPitch = 0.085f, Third = 1.2f, Octave = 2f, Twelfth = 3f, Hum = 0.5f, Twin = 1.007f, Clear = 0.6f, Rings = 0.92f;
	/// <summary>The seconds between two clicks of the ratchet as a wind begins and as it is full, between two thrums of the iron, two trembles of the hold, two creaks of the planks as their warning begins and as it ends; the seconds of bell still ringing (all its voices' together) over which a rival's ring is struck with its strike note alone, and how many of them ring out in a second.</summary>
	public const float ClickSlow = 0.15f, ClickQuick = 0.05f, ThrumEvery = 0.1f, TrembleEvery = 0.08f, CreakSlow = 0.4f, CreakQuick = 0.22f, Crowded = 40f, Drains = 30f;
	/// <summary>The metres a ball rolls between two knocks of the planks under it, the metres a second under which it is not heard, at which it begins to grow loud and at which it is loudest; the metres a second two balls close at for the heaviest knock.</summary>
	public const float Seam = 0.55f, RollsLeast = 0.6f, RollsFrom = 2f, RollsFull = 9f, KnockFull = 12f;
	/// <summary>The rehearsal: seconds before its first sound, and the places at which the planks' warning begins, whoever plays winds up, a rival winds up, balls meet, the ball of whoever plays rolls, and the round is won.</summary>
	public const float TestLead = 2f;
	public const int TestPlanks = 10, TestWind = 15, TestRival = 18, TestBump = 21, TestRoll = 24, TestWon = 27;

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off): a tap of whoever plays, a rival's, a ring half wound of whoever plays, a rival's, whoever plays thrown, a rival thrown by whoever plays, a rival thrown by a rival, whoever plays broken, a rival broken by whoever plays, a rival broken by a rival, the planks' warning as it is played and their drop (two places), whoever plays over the edge, a rival put over it by whoever plays, a rival over it, a wind of whoever plays as it is played, to the full and going off by itself (three places), the same of a rival (three places), the ball of whoever plays met lightly, met hard, two rivals' balls met hard, the ball of whoever plays rolling from a standstill to its fastest and back (three places), the great bell.</summary>
	[Property] public float TestEvery { get; set; }
	/// <summary>For pictures: with TestEvery, none of the sounds, only what lies under them: the track.</summary>
	[Property] public bool TestBed { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Cue;         // the rehearsal's place + 1
	[Local] public float Passed;    // seconds of the rehearsal a frame ago
	[Local] public float Away;      // what a rival's sound is raised by, for how far off the camera stands
	[Local] public float Busy;      // seconds of bell still ringing, all its voices' together
	[Local] public float CreakAt;   // Clock of the planks' last creak
	[Local] public float Rolled;    // metres the ball of whoever plays has rolled since the last knock of the planks under it
	[Buffer( Party.Max )] public Vector4[] Wind;   // Clock of the last click or tremble of each seat's wind, Clock of its last thrum
	[Buffer( Lanes )] public Vector4[] Lane;     // a run of beats still to be struck: how many, Clock of the next, seconds between them, the sound
	[Buffer( Lanes )] public Vector4[] LaneIs;   // its volume, the next beat's pitch, what the pitch is multiplied by from beat to beat, 1 if it is heard whole and not in the world
	[Buffer( Lanes )] public Vector4[] LaneAt;   // where in the world it is struck, what the volume is multiplied by from beat to beat

	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	static bool Plays( Party party, int k ) => k >= 0 && k < party.Players && party.Bot[k] == 0;
	/// <summary>Every seat's own note.</summary>
	static float Note( int k ) => 0.94f + 0.025f * k;
	Vector3 World( Party party, Vector2 at ) => new Vector3( at.x, party.Ground + 1f, at.y );
	/// <summary>A sound heard whole and dry (`mine`) or in the world and lower (`theirs`), as loud however far off the camera stands.</summary>
	void Says( Party party, bool whole, int sound, Vector2 at, float mine, float theirs, float pitch )
	{
		if ( whole ) Sfx.Flat( sound, mine, pitch );
		else Sfx.At( sound, World( party, at ), theirs * Away, pitch );
	}
	/// <summary>A run of beats of one sound, the first struck at `first`.</summary>
	void Runs( int lane, int beats, float gap, int sound, float volume, float fades, float pitch, float climbs, bool whole, Vector3 where, float first )
	{
		Lane[lane] = new Vector4( beats, first, gap, sound );
		LaneIs[lane] = new Vector4( volume, pitch, climbs, whole ? 1f : 0f );
		LaneAt[lane] = new Vector4( where.x, where.y, where.z, fades );
	}
	void Hush()
	{
		for ( int i = 0; i < Lanes; i++ ) Lane[i] = Vector4.Zero;
	}

	/// <summary>One partial of a bell: the lift's bell at `pitch`, which rings the longer the lower it is. A rival's is lower and as dry as one's own: a long pure note in the world wavers with every frame the camera moves.</summary>
	void Partial( Party party, bool whole, Vector2 at, float volume, float pitch )
	{
		Sfx.Flat( Sounds.LiftDing, whole ? volume : volume * Clear, pitch );
		Busy += Rings / pitch;
	}

	/// <summary>A bell struck as hard as `strong` 0..1, its strike note the lift's bell at `prime`; `deep`: with its hum and its waver.</summary>
	void Tolls( Party party, bool whole, Vector2 at, float strong, float prime, float loud, bool deep )
	{
		bool lean = !whole && Busy > Crowded;
		Partial( party, whole, at, 0.5f * loud, prime );
		float clank = (0.2f + 0.1f * strong) * loud;
		Says( party, whole, Sounds.BallClank, at, clank, clank * Clear, mix( 1.4f, 0.7f, strong ) );
		if ( lean ) return;
		Partial( party, whole, at, 0.22f * loud, prime * Octave );
		if ( strong > 0.25f )
		{
			float body = (0.15f + 0.25f * strong) * loud;
			Partial( party, whole, at, 0.28f * loud, prime * Third );
			Says( party, whole, Sounds.SoccerPost, at, body, body * Clear, mix( 1.2f, 0.55f, strong ) );
		}
		if ( strong > 0.5f ) Partial( party, whole, at, 0.1f * loud, prime * Twelfth );
		if ( deep )
		{
			Partial( party, whole, at, 0.3f * loud, prime * Hum );
			Partial( party, whole, at, 0.2f * loud, prime * Twin );
		}
		float air = (0.15f + 0.35f * strong) * loud;
		if ( strong > 0.2f ) Says( party, whole, Sounds.LavaStomp, at, air, air * Clear, mix( 1.4f, 0.85f, strong ) );
		else Says( party, whole, Sounds.Thud, at, 0.3f * loud, 0.3f * loud * Clear, 1.1f );
	}

	/// <summary>Seat k's ring while it winds up, `wound` 0..1 and `since` seconds into it: the ratchet and the iron, and past the full the tremble.</summary>
	void Winding( Party party, int k, float wound, float since, float now )
	{
		if ( since > Bell.WindSeconds + Bell.HoldMost + 0.1f ) return;
		bool mine = Plays( party, k ), held = since >= Bell.WindSeconds;
		var at = new Vector2( party.At[k].x, party.At[k].z );
		float note = Note( k ), over = clamp( (since - Bell.WindSeconds) / Bell.HoldMost, 0f, 1f );
		var wind = Wind[k];
		if ( !held && now - wind.x >= mix( ClickSlow, ClickQuick, wound ) )
		{
			wind.x = now;
			Says( party, mine, Sounds.RoofCountdown, at, 0.3f + 0.25f * wound, 0.32f + 0.24f * wound, (0.7f + 0.9f * wound) * note );
		}
		if ( held && now - wind.x >= TrembleEvery )
		{
			wind.x = now;
			Says( party, mine, Sounds.GlassClink, at, 0.16f + 0.1f * over, 0.16f + 0.1f * over, (0.56f + 0.08f * over + 0.03f * Vary( k + 23, now )) * note );
		}
		if ( now - wind.y >= ThrumEvery )
		{
			wind.y = now;
			Says( party, mine, Sounds.RaisedStep, at, 0.3f + 0.3f * wound, 0.3f + 0.27f * wound, (1.5f + 1.5f * wound + 0.3f * over) * note );
		}
		Wind[k] = wind;
	}

	/// <summary>The ball of whoever plays rolling at `speed` metres a second: a knock for every plank it crosses.</summary>
	void Rolls( float speed, float dt, float now )
	{
		if ( speed < RollsLeast ) { Rolled = 0f; return; }
		Rolled += speed * dt;
		if ( Rolled < Seam ) return;
		Rolled = min( Rolled - Seam, Seam );
		float fast = clamp( (speed - RollsFrom) / (RollsFull - RollsFrom), 0f, 1f ), loud = 0.07f * clamp( speed / RollsFrom, 0f, 1f ) + 0.25f * fast;
		float turn = Vary( 41, now );
		Sfx.Flat( turn > 0f ? Sounds.BombPlace : Sounds.TileLand, loud * (1f + 0.2f * Vary( 43, now )), (0.75f + 0.35f * fast) * (1f + 0.08f * turn) );
	}

	/// <summary>Two balls met at `hard` metres a second: boards and cage, `whole` when whoever plays is in one of them.</summary>
	void Knocks( Party party, bool whole, Vector2 at, float hard, float note )
	{
		float heft = clamp( (hard - Bell.Clacks) / (KnockFull - Bell.Clacks), 0f, 1f );
		Says( party, whole, Sounds.SoccerBoards, at, 0.3f + 0.3f * heft, 0.25f + 0.25f * heft, (1.1f - 0.35f * heft) * note );
		Says( party, whole, Sounds.RackBump, at, 0.12f + 0.16f * heft, 0.1f + 0.12f * heft, (0.9f - 0.2f * heft) * note );
		if ( whole ) Sfx.Flat( Sounds.Thud, 0.15f + 0.2f * heft, 0.85f );
	}

	/// <summary>The ring of planks at `rim` metres under strain, `left` seconds before it drops: a creak and a rattle somewhere along it.</summary>
	void Strains( Party party, float rim, float left, float now )
	{
		if ( left <= 0f || left > Bell.Warns ) return;
		float along = 1f - left / Bell.Warns;
		if ( now - CreakAt < mix( CreakSlow, CreakQuick, along ) ) return;
		CreakAt = now;
		float turn = 3.14159f * Vary( 17, now );
		var where = World( party, new Vector2( sin( turn ), cos( turn ) ) * (rim - Bell.RingWide * 0.5f) );
		Sfx.At( Sounds.IceCreak, where, (0.45f + 0.55f * along) * Away, 0.55f + 0.35f * along + 0.05f * Vary( 5, now ) );
		Sfx.At( Sounds.SoccerBoards, where, (0.2f + 0.35f * along) * Away, 1.1f + 0.3f * along );
	}

	/// <summary>An event of the ring: `much`, `other` and `far` are what the ring's EventIs holds in y, z and w; `won`: the round ends with it.</summary>
	void Heard( Party party, int what, int seat, float much, int other, float far, Vector2 at, bool won, float now )
	{
		bool mine = Plays( party, seat ), did = Plays( party, other );
		float note = Note( seat ) + 0.01f * Vary( seat + 3, now );
		if ( what == Bell.Dropped )
		{
			Sfx.Flat( Sounds.DeskDebris, 0.8f, 0.8f );
			Sfx.Flat( Sounds.CargoThud, 0.5f, 0.75f );
			Sfx.Flat( Sounds.LavaAir, 0.35f, 0.6f );
			Runs( Shaft, 3, 0.26f, Sounds.SoccerBoards, 0.4f, 0.6f, 0.9f, 0.85f, true, Vector3.Zero, now + 0.3f );
		}
		else if ( seat < 0 || seat >= Party.Max ) return;
		else if ( what == Bell.Bumped ) Knocks( party, mine || did, at, far, note );
		else if ( what == Bell.Wound ) Says( party, mine, Sounds.HookClunk, at, 0.45f, 0.25f, 1.15f * note );
		else if ( what == Bell.Rang ) Tolls( party, mine, at, much, mix( TapPitch, FullPitch, pow( clamp( much, 0f, 1f ), 0.8f ) ) * note, 0.7f + 0.3f * much, mine && much > 0.55f );
		else if ( what == Bell.Thrown )
		{
			float least = Bell.ThrowLeast * Bell.RimShare, blow = clamp( (far - least) / (Bell.ThrowMost - least), 0f, 1f );
			Says( party, mine, Sounds.Hit, at, 0.21f + 0.21f * blow, did ? 0.37f + 0.13f * blow : 0.33f + 0.1f * blow, (1.05f - 0.2f * blow) * note );
			Says( party, mine, Sounds.DinerBun, at, 0.28f + 0.21f * blow, did ? 0.25f + 0.1f * blow : 0.22f + 0.07f * blow, 1.15f * note );
			if ( mine ) Sfx.Flat( Sounds.Thud, 0.21f + 0.14f * blow, 0.8f );
		}
		else if ( what == Bell.Broken )
		{
			if ( mine )
			{
				Sfx.Flat( Sounds.BallClank, 0.6f, 0.55f );
				Sfx.Flat( Sounds.RackBump, 0.45f, 0.7f );
				Sfx.Flat( Sounds.FloorCrack, 0.5f, 1.3f );
				Sfx.Flat( Sounds.Hit, 0.7f, 0.7f );
				Sfx.Flat( Sounds.Thud, 0.8f, 0.75f );
			}
			else if ( did )
			{
				Sfx.Flat( Sounds.BallClank, 0.5f, 0.7f );
				Sfx.Flat( Sounds.SkatePop, 0.7f, 1f );
				Sfx.Flat( Sounds.Hit, 0.6f, 1f );
				Sfx.Flat( Sounds.Thud, 0.5f, 0.9f );
			}
			else
			{
				Sfx.At( Sounds.BallClank, World( party, at ), 0.6f * Away, 0.66f * note );
				Sfx.At( Sounds.RackBump, World( party, at ), 0.25f * Away, 0.75f );
				Sfx.At( Sounds.Thud, World( party, at ), 0.5f * Away, 0.9f );
			}
		}
		else if ( what == Bell.Fell )
		{
			Says( party, mine, Sounds.Dash, at, 0.38f, 0.4f, 0.75f * (mine ? 1f : note) );
			Says( party, mine, Sounds.LavaAir, at, 0.25f, 0.4f, mine ? 0.6f : 0.75f * note );
			if ( mine ) Sfx.Flat( Sounds.FloorSlam, 0.17f, 0.6f );
			else if ( did && !won )
			{
				Partial( party, true, at, 0.4f, FullPitch * 1.1f * Note( other ) );
				Partial( party, true, at, 0.14f, FullPitch * 1.1f * Octave * Note( other ) );
			}
		}
		else if ( what == Bell.Won )
		{
			Hush();
			Tolls( party, true, at, 1f, GreatPitch, 1.3f, true );
			Sfx.Flat( Sounds.PodiumLand, 0.8f, 0.75f );
		}
	}

	void Rehearse( Party party, float now )
	{
		float every = max( TestEvery, 0.1f ), secs = party.Since - TestLead;
		if ( party.Since < TestLead || TestBed ) return;
		int cue = (int)floor( secs / every );
		bool struck = cue != Cue - 1;
		Cue = cue + 1;
		int me = 0, bot = 1;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else bot = k; }
		int next = (bot + 1) % party.Players == me ? (bot + 2) % party.Players : (bot + 1) % party.Players;
		var mine = Bell.SpawnAt( me ); var theirs = Bell.SpawnAt( bot );
		float was = Passed, lets = Bell.WindSeconds + Bell.HoldMost;
		Passed = secs;
		float planks = secs - TestPlanks * every, own = secs - TestWind * every, rival = secs - TestRival * every, gone = secs - was;
		Strains( party, Bell.Radius, Bell.Warns - planks, now );
		if ( planks >= Bell.Warns && planks - gone < Bell.Warns ) Heard( party, Bell.Dropped, -1, 1f, -1, Bell.Radius - Bell.RingWide, Vector2.Zero, false, now );
		if ( own >= 0f && own < lets ) Winding( party, me, clamp( own / Bell.WindSeconds, 0f, 1f ), own, now );
		if ( own >= lets && own - gone < lets ) Heard( party, Bell.Rang, me, 1f, -1, Bell.ReachMost, mine, false, now );
		if ( rival >= 0f && rival < lets ) Winding( party, bot, clamp( rival / Bell.WindSeconds, 0f, 1f ), rival, now );
		if ( rival >= lets && rival - gone < lets ) Heard( party, Bell.Rang, bot, 1f, -1, Bell.ReachMost, theirs, false, now );
		float roll = (secs - TestRoll * every) / every;
		if ( roll >= 0f && roll < 3f ) Rolls( 11f * clamp( min( roll, 3f - roll ) / 1.4f, 0f, 1f ), gone, now );
		if ( !struck ) return;
		if ( cue == 0 ) Heard( party, Bell.Rang, me, 0f, -1, Bell.ReachLeast, mine, false, now );
		else if ( cue == 1 ) Heard( party, Bell.Rang, bot, 0f, -1, Bell.ReachLeast, theirs, false, now );
		else if ( cue == 2 ) Heard( party, Bell.Rang, me, 0.5f, -1, Bell.Reach( 0.5f ), mine, false, now );
		else if ( cue == 3 ) Heard( party, Bell.Rang, bot, 0.5f, -1, Bell.Reach( 0.5f ), theirs, false, now );
		else if ( cue == 4 ) Heard( party, Bell.Thrown, me, 0.6f, bot, 7.5f, mine, false, now );
		else if ( cue == 5 ) Heard( party, Bell.Thrown, bot, 1f, me, 11f, theirs, false, now );
		else if ( cue == 6 ) Heard( party, Bell.Thrown, bot, 0.2f, next, 3.6f, theirs, false, now );
		else if ( cue == 7 ) Heard( party, Bell.Broken, me, 0f, bot, 0f, mine, false, now );
		else if ( cue == 8 ) Heard( party, Bell.Broken, bot, 0f, me, 0f, theirs, false, now );
		else if ( cue == 9 ) Heard( party, Bell.Broken, bot, 0f, next, 0f, theirs, false, now );
		else if ( cue == 12 ) { Heard( party, Bell.Fell, me, 0f, -1, 6f, mine, false, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * me ); }
		else if ( cue == 13 ) { Heard( party, Bell.Fell, bot, 0f, me, 12f, theirs, false, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * bot ); }
		else if ( cue == 14 ) { Heard( party, Bell.Fell, bot, 0f, -1, 6f, theirs, false, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * bot ); }
		else if ( cue == TestWind ) Heard( party, Bell.Wound, me, 0f, -1, 0f, mine, false, now );
		else if ( cue == TestRival ) Heard( party, Bell.Wound, bot, 0f, -1, 0f, theirs, false, now );
		else if ( cue == TestBump ) Heard( party, Bell.Bumped, me, 0f, bot, 4f, mine, false, now );
		else if ( cue == TestBump + 1 ) Heard( party, Bell.Bumped, bot, 0f, me, 11f, mine, false, now );
		else if ( cue == TestBump + 2 ) Heard( party, Bell.Bumped, bot, 0f, next, 11f, theirs, false, now );
		else if ( cue == TestWon ) Heard( party, Bell.Won, me, 0f, -1, 0f, mine, true, now );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var bell = Scene.First<Bell>();
		if ( !party.IsValid() || !party.Started || !bell.IsValid() || party.Floor != Party.Bell ) { Hush(); Busy = 0f; return; }
		float now = party.Clock;
		var camera = Scene.First<PartyCamera>();
		Away = camera.IsValid() ? clamp( camera.Distance / Whole, 1f, 6f ) : 3f;
		Busy = max( Busy - Drains * min( Time.Delta, 0.05f ), 0f );
		if ( TestEvery > 0f ) Rehearse( party, now );
		else
		{
			int next = bell.EventNext;
			if ( bell.Round != Round || next < Handled )
			{
				Round = bell.Round; Handled = 0; CreakAt = -100f; Hush();
				for ( int k = 0; k < Party.Max; k++ ) Wind[k] = new Vector4( -100f, -100f, 0f, 0f );
			}
			int from = max( Handled, next - Bell.Events );
			bool won = false;
			for ( int e = 0; e < Bell.Events; e++ )
			{
				int n = from + e;
				if ( n < next && (int)bell.Event[n % Bell.Events].w == Bell.Won ) won = true;
			}
			for ( int e = 0; e < Bell.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = bell.Event[n % Bell.Events]; var its = bell.EventIs[n % Bell.Events];
				bool broke = false;
				for ( int o = 0; o < Bell.Events; o++ )
				{
					int m = from + o;
					if ( m >= next || (int)was.w != Bell.Bumped ) continue;
					var then = bell.Event[m % Bell.Events]; var theirs = bell.EventIs[m % Bell.Events];
					if ( (int)then.w == Bell.Broken && then.z == was.z && (((int)theirs.x == (int)its.x && (int)theirs.z == (int)its.z) || ((int)theirs.x == (int)its.z && (int)theirs.z == (int)its.x)) ) broke = true;
				}
				if ( broke ) continue;
				Heard( party, (int)was.w, (int)its.x, its.y, (int)its.z, its.w, new Vector2( was.x, was.y ), won, now );
			}
			Handled = next;
			if ( party.Phase == Party.Play && bell.Set && bell.Winner < 0 )
			{
				for ( int k = 0; k < party.Players; k++ )
				{
					var hand = bell.Hand[k];
					if ( hand.y > 0f && party.State[k] == Party.Alive ) Winding( party, k, hand.x, now - hand.y, now );
				}
				Strains( party, bell.Floor, bell.Drops(), now );
				for ( int k = 0; k < party.Players; k++ )
					if ( party.Bot[k] == 0 && party.State[k] == Party.Alive ) Rolls( length( new Vector2( party.Go[k].x, party.Go[k].z ) ), min( Time.Delta, 0.05f ), now );
			}
		}
		for ( int i = 0; i < Lanes; i++ )
		{
			var lane = Lane[i]; var how = LaneIs[i]; var where = LaneAt[i];
			if ( lane.x < 0.5f || now < lane.y ) continue;
			if ( how.w > 0.5f ) Sfx.Flat( (int)lane.w, how.x, how.y );
			else Sfx.At( (int)lane.w, new Vector3( where.x, where.y, where.z ), how.x, how.y );
			Lane[i] = new Vector4( lane.x - 1f, lane.y + lane.z, lane.z, lane.w );
			LaneIs[i] = new Vector4( how.x * where.w, how.y * how.z, how.z, how.w );
		}
	}
}
