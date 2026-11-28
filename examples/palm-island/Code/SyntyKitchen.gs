using static Sandbox.Gpu.Glsl;

/// <summary>
/// A kitchen at work: six people (the figures placed by hand with Persons P0..P5, on SyntyStroll's legs) and what they
/// do, which is a script (tools/kitchen-shift.mjs, made into SyntyShift's tables): the night's story first, once, beat
/// after beat (somebody is sent to a station, says something, takes food out of the fridge, lays it on the grill, turns
/// it, plates it, carries it out), and after it the routines, one order after another in no order, for as long as the
/// kitchen is open. This plays it.
///
/// A seat is a place in the crew (0..5, the script's order). What each is doing is here for the others to read:
/// Station (where the script has them) and Sent (where they are to be now: SyntyStroll walks them there by the baked
/// ground, goal WayFirst + the station, and turns them as the station has it, to whoever they FaceTo, or to what their
/// hands are at), Speaking, Carry (how many things they have in hand), Work (the job they are at) and Doing (the same
/// once they stand where it is done: then it is heard, and their hands are at it), Gesture. Places holds the stations
/// (row 0: x, y, z, degrees) and the spots things lie at (row 1).
///
/// The script waits for what it says it waits for: a line to be said, somebody to arrive, a number of seconds, a plate
/// to be back on its stack. Lines said in passing (a server at a table) do not hold it up.
///
/// Nobody stands about meanwhile. Whoever the script has had nothing for these two or three seconds is at their own
/// job (SyntyShift.Job*: beats of the same kind, round and round: the wash-up of whatever has come back from the floor,
/// an onion out of the crates and cut, the chef going round his cooks with an opinion, the manager and his clipboard),
/// dropped the moment the script wants them and taken up again at its last mark. And while the script waits the
/// kitchen talks: one of the short exchanges of SyntyShift.Talk*; the script's next line waits for it to be said.
///
/// The things (SyntyShift.Items of them; SyntyProp draws each): ItemAt says where one is: nowhere (-1: in the fridge,
/// eaten), at a spot (0.. : things at one spot lie on one another), in somebody's hands (100 + the seat) or on another
/// thing (200 + it: a fish on its plate goes where the plate goes). ItemPos is where that comes to (x, y, z, degrees;
/// far below the floor when it is nowhere). ItemDone: cooked, cut, garnished.
///
/// The hands: Reach* is where each palm is wanted (in their own frame: x to their left, y up from their feet, z ahead;
/// w how much), Aim* which way the fingers go (w how far they close), Palm* which way the palm faces. RagdollSkin bends
/// the arm to it and turns the hand; a tool (SyntyProp) is in the hand itself. A knife comes down on what lies on the
/// board; the tongs go over the grill; palms are up under plates; a hand goes out to a thing as it is taken or put down.
///
/// The floor: the restaurant's guests (SyntyShift.Guests of them, the figures with Persons GuestFirst on; guest g is
/// seat Crew + g) sit at their tables all night (Places row 2: where each sits and the way they face) and are in the
/// same script: they speak in it, turn to somebody, make a gesture, and the script waits for them as for anybody.
/// A guest with a plate of food before them eats (the right hand between the plate and the mouth, not while they
/// speak); their eyes are for whoever near them speaks, else for their plate (Look). And when nobody of the floor is
/// speaking the tables talk among themselves (SyntyShift.Floor*: a table at a time, each exchange once the night has
/// come to what it is about, and none twice until the story is over). The kitchen's own talk and the floor's do not
/// wait for one another: they are two rooms.
/// </summary>
[Title( "Synty kitchen" ), Category( "Synty" ), Icon( "restaurant" ), Order( 36 )]
public sealed class SyntyKitchen : GpuComponent
{
	public const int Crew = 6;
	/// <summary>The crew and the floor together: no more seats than this.</summary>
	public const int Cast = 18;
	/// <summary>The person of the first guest (the others follow), and the first of their voices.</summary>
	[Property] public int GuestFirst { get; set; } = 20;
	[Property] public int GuestSlot { get; set; } = 70;
	[Property] public int P0 { get; set; } = 14;
	[Property] public int P1 { get; set; } = 15;
	[Property] public int P2 { get; set; } = 16;
	[Property] public int P3 { get; set; } = 17;
	[Property] public int P4 { get; set; } = 18;
	[Property] public int P5 { get; set; } = 19;
	[Property] public DataTexture Places { get; set; } = "nav/kitchen-places.bin";
	[Property] public int WayFirst { get; set; } = 0;
	/// <summary>The first of the crew's six voices; the six after them are their jobs' sounds, then the grill's and the stove's.</summary>
	[Property] public int Slot { get; set; } = 55;
	[Property] public DataTexture MouthTrack { get; set; } = "ragdoll/voice-mouth.bin";
	/// <summary>The blade of the knife of seat 1 and of seat 2: its length from where the handle ends, how far its edge
	/// is below that, and how far back the middle of the handle is (metres).</summary>
	[Property] public Vector3 Blade1 { get; set; } = new Vector3( 0.235f, 0.03f, 0.035f );
	[Property] public Vector3 Blade2 { get; set; } = new Vector3( 0.19f, 0.077f, 0.04f );
	/// <summary>The seat that goes about with a clipboard on the left hand (-1: nobody).</summary>
	[Property] public int Clerk { get; set; } = 3;

	[Local] public int Pc;
	[Local] public int Part;
	[Local] public int PartsDone;
	[Local] public int PartLast;
	[Local] public uint Rng;
	[Local] public int Due;
	/// <summary>What the script waits for: 0 nothing, 1 HoldWho to finish speaking, 2 HoldWho to arrive, 3 the thing HoldWho to be back where it begins.</summary>
	[Local] public int Hold;
	[Local] public int HoldWho;
	[Local] public int HoldSince;
	[Local] public int HoldFor;
	[Local, Size( 6 )] public int[] Station;
	[Local, Size( 6 )] public int[] Sent;
	[Local, Size( 18 )] public int[] Speaking;
	[Local, Size( 18 )] public int[] SpokenAt;
	[Local, Size( 18 )] public int[] SubtitleText;
	[Local, Size( 18 )] public int[] SubtitleUntil;
	[Local, Size( 6 )] public int[] Carry;
	[Local, Size( 6 )] public int[] Work;
	[Local, Size( 6 )] public int[] WorkUntil;
	[Local, Size( 6 )] public int[] Own;
	[Local, Size( 18 )] public int[] Doing;
	[Local, Size( 6 )] public int[] WasDoing;
	[Local, Size( 18 )] public int[] Gesture;
	[Local, Size( 18 )] public float[] GestureTime;
	[Local, Size( 18 )] public int[] FaceTo;
	[Local, Size( 18 )] public Vector3[] Feet;
	[Local, Size( 18 )] public Vector3[] Heads;
	[Local, Size( 18 )] public float[] Yaws;
	[Local, Size( 18 )] public Vector4[] Lips;
	/// <summary>Eyes: where (xyz) and whether (w) a guest has something to look at (whoever near them speaks, else their
	/// plate), or a server a guest who speaks; whom a guest attends to and until when; since when food has been before them.</summary>
	[Local, Size( 18 )] public Vector4[] Look;
	[Local, Size( 18 )] public int[] Minds;
	[Local, Size( 18 )] public int[] MindUntil;
	[Local, Size( 18 )] public int[] FoodSince;
	[Local, Size( 6 )] public int[] Touched;
	/// <summary>Each one's own job: the beat it is at (-1: with the script), the mark it is taken up at, what it waits
	/// for (2 to arrive, 4 an exchange to be said), since when, until when; how many asides they have said.</summary>
	[Local, Size( 6 )] public int[] JobPc;
	[Local, Size( 6 )] public int[] JobMark;
	[Local, Size( 6 )] public int[] JobHold;
	[Local, Size( 6 )] public int[] JobSince;
	[Local, Size( 6 )] public int[] JobDue;
	[Local, Size( 16 )] public int[] Pattered;
	[Local, Size( 8 )] public int[] Remarked;
	[Local, Size( 18 )] public Vector4[] ReachL;
	[Local, Size( 18 )] public Vector4[] ReachR;
	[Local, Size( 18 )] public Vector4[] AimL;
	[Local, Size( 18 )] public Vector4[] AimR;
	[Local, Size( 18 )] public Vector3[] PalmL;
	[Local, Size( 18 )] public Vector3[] PalmR;
	[Local, Size( 6 )] public Vector3[] GrabAt;
	[Local, Size( 6 )] public float[] GrabTime;
	[Local, Size( 6 )] public Vector3[] TurnAt;
	[Local, Size( 6 )] public int[] TurnUntil;
	[Local, Size( 32 )] public int[] ItemAt;
	[Local, Size( 32 )] public Vector4[] ItemPos;
	[Local, Size( 32 )] public int[] ItemDone;
	/// <summary>Who has the room's ear (the seat of the last line waited for; -1 nobody).</summary>
	[Local] public int Talker = -1;
	[Local] public int Beat;
	[Local] public int BeatAt;
	[Local] public int Begun;
	/// <summary>The exchange being had (-1: none), its next line and when; when the next may begin, how many there have
	/// been, when the kitchen was last heard and since when the script has been waiting.</summary>
	[Local] public int Chat = -1;
	[Local] public int ChatLine;
	[Local] public int ChatDue;
	[Local] public int ChatNext;
	[Local] public int Chats;
	[Local] public int Heard;
	[Local] public int LullSince;
	/// <summary>The floor's own talk: the exchange being had (-1: none), its next line and when; when the next may begin,
	/// whose turn it is, when the floor was last heard, and which of each table's have been had (a bit each).</summary>
	[Local] public int FloorChat = -1;
	[Local] public int FloorLine;
	[Local] public int FloorDue;
	[Local] public int FloorNext;
	[Local] public int FloorTurn;
	[Local] public int FloorHeard;
	[Local, Size( 8 )] public int[] TableDone;

	public int Seat( int person ) => person < 0 ? -1 : person == P0 ? 0 : person == P1 ? 1 : person == P2 ? 2 : person == P3 ? 3 : person == P4 ? 4 : person == P5 ? 5
		: person >= GuestFirst && person < GuestFirst + SyntyShift.Guests ? Crew + person - GuestFirst : -1;
	int VoiceOf( int seat ) => seat < Crew ? Slot + seat : GuestSlot + seat - Crew;
	/// <summary>Out in the restaurant: a guest, or a server away from the pass.</summary>
	bool OnFloor( int seat ) => seat >= Crew || (seat >= 4 && length( Heads[seat] - Heads[0] ) > 8f);
	public Vector4 Place( int station ) => Places.Load( station, 0 );
	public bool There( int seat, int station )
	{
		var want = Place( station );
		return length( new Vector3( want.x - Feet[seat].x, 0f, want.z - Feet[seat].z ) ) < 0.6f;
	}

	void Say( int seat, int said, int tick, float dt )
	{
		int s = SyntyShift.First + said;
		int line = SyntyLines.StoryFirst + s;
		float seconds = SyntyLines.Seconds[line];
		Sound.PlayVoice( VoiceOf( seat ), SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( Heads[seat] ) ), SyntyEar.Heard( Heads[seat] ), 1f, SyntyEar.Carries / Isl.Inch );
		Speaking[seat] = line;
		SpokenAt[seat] = tick;
		SubtitleText[seat] = SyntyLines.StoryText + s;
		SubtitleUntil[seat] = tick + (int)((seconds + 0.4f) / dt);
	}

	/// <summary>The script has somebody: their own job is dropped (what they had of it goes back where it begins; a
	/// plate of the wash-up back on the dirty pile).</summary>
	void Touch( int seat, int until )
	{
		Touched[seat] = max( Touched[seat], until );
		if ( JobPc[seat] >= 0 )
		{
			JobPc[seat] = -1; JobHold[seat] = 0; FaceTo[seat] = 0;
			for ( int i = 0; i < SyntyShift.Items; i++ )
			{
				if ( SyntyShift.ItemJob[i] == seat + 1 && (SyntyShift.ItemStays[i] == 0 || ItemAt[i] == 100 + seat) ) { ItemAt[i] = SyntyShift.ItemStart[i]; ItemDone[i] = 0; }
				else if ( ItemAt[i] == 100 + seat || (seat == SyntyShift.Washer && ItemAt[i] == SyntyShift.SpotSink) ) ItemAt[i] = SyntyShift.SpotDirty;
			}
		}
		if ( Own[seat] != 0 ) { Work[seat] = 0; Own[seat] = 0; }
		Sent[seat] = Station[seat];
	}

	/// <summary>A beat done by somebody: the script's (their own job gives way), or their own job's.</summary>
	void Act( int verb, int who, int arg, float secs, int tick, float dt, bool own )
	{
		if ( who >= Crew )
		{
			// a guest: they speak, turn to somebody, make a gesture
			if ( verb == 2 || verb == 3 ) Say( who, arg, tick, dt );
			else if ( verb == 6 ) { Minds[who] = arg; MindUntil[who] = tick + (int)(6f / dt); }
			else if ( verb == 7 ) { Gesture[who] = arg; GestureTime[who] = Time.Now + 0.1f; }
			return;
		}
		if ( verb == 0 )
		{
			if ( own ) Sent[who] = arg;
			else { Station[who] = arg; Work[who] = 0; Own[who] = 0; Touch( who, tick ); }
			FaceTo[who] = 0;
		}
		else if ( verb == 2 || verb == 3 )
		{
			if ( !own ) Touch( who, tick );
			Say( who, arg, tick, dt );
			if ( !own ) Touched[who] = max( Touched[who], tick + (int)(SyntyLines.Seconds[Speaking[who]] / dt) );
		}
		else if ( verb == 6 ) { if ( !own ) Touch( who, tick ); FaceTo[who] = arg + 1; }
		else if ( verb == 7 ) { if ( !own ) Touch( who, tick ); Gesture[who] = arg; GestureTime[who] = Time.Now + 0.1f; }
		else if ( verb == 8 )
		{
			if ( !own ) Touch( who, tick + (int)(secs / dt) );
			Work[who] = arg; WorkUntil[who] = tick + (int)(secs / dt); Own[who] = own ? 1 : 0;
		}
		else if ( verb == 9 || verb == 10 || verb == 11 )
		{
			// taken (out of the fridge or a crate, when it was nowhere), put down, set on another thing
			if ( !own ) Touch( who, tick + (int)(1.5f / dt) );
			int item = verb == 9 ? arg : arg / 64, was = ItemAt[item];
			int now = verb == 9 ? 100 + who : verb == 10 ? arg % 64 : 200 + arg % 64;
			bool onStove = now >= SyntyShift.SpotStove && now < SyntyShift.SpotStove + SyntyShift.StoveSpots;
			int heard = verb == 9 ? (was < 0 ? SyntySounds.Kfridge : was == SyntyShift.SpotMicro ? SyntySounds.Kmicro : SyntySounds.Kplate)
				: now == SyntyShift.SpotMicro ? SyntySounds.Kmicro : now == SyntyShift.SpotSink ? -1 : onStove ? SyntySounds.Kignite : verb == 11 ? SyntySounds.Packput : SyntySounds.Kplate;
			// they turn to where their hands go, and a hand goes out to it: where the thing lay, where it is put, what it is set on
			var where = verb == 9 ? ItemPos[item] : verb == 10 ? Places.Load( now, 1 ) : ItemPos[arg % 64];
			if ( where.y > -1000f && (verb != 9 || was < 100) )
			{
				TurnAt[who] = new Vector3( where.x, where.y, where.z ); TurnUntil[who] = tick + (int)(1.4f / dt);
				GrabAt[who] = new Vector3( where.x, where.y + 0.04f, where.z ); GrabTime[who] = Time.Now;
			}
			else if ( verb == 9 ) { float facing = radians( Yaws[who] ); GrabAt[who] = Feet[who] + new Vector3( sin( facing ) * 0.6f, 1.25f, cos( facing ) * 0.6f ); GrabTime[who] = Time.Now; }
			ItemAt[item] = now;
			var hands = Heads[who] - new Vector3( 0f, 0.5f, 0f );
			if ( heard >= 0 ) Sound.PlayAt( heard, Isl.ToSbox( PlanetSpace.ToWorld( hands ) ), 0.5f * SyntyEar.Near( hands ), 1f, 10f / Isl.Inch );
		}
		else if ( verb == 12 ) { var bell = Place( 0 ); var rung = new Vector3( bell.x, bell.y + 1f, bell.z ); Sound.PlayAt( SyntySounds.Bell, Isl.ToSbox( PlanetSpace.ToWorld( rung ) ), 0.7f * SyntyEar.Near( rung ), 1f, 16f / Isl.Inch ); }
		else if ( verb == 13 ) { Beat = arg; BeatAt = tick; }
		else if ( verb == 14 ) { ItemAt[arg] = -1; ItemDone[arg] = 0; }
		else if ( verb == 15 ) ItemDone[arg] = 1;
		else if ( verb == 16 )
		{
			int words = SyntyShift.PatterFrom[arg + 1] - SyntyShift.PatterFrom[arg];
			bool alone = Speaking[who] < 0 && words > 0 && (OnFloor( who ) ? FloorChat < 0 && tick - FloorHeard > (int)(1f / dt) : Chat < 0);
			for ( int o = 0; o < Crew; o++ ) if ( o != who && Speaking[o] >= 0 && length( Heads[o] - Heads[who] ) < 7f ) alone = false;
			if ( alone ) { Say( who, SyntyShift.PatterFirst + SyntyShift.PatterFrom[arg] + Pattered[arg] % words, tick, dt ); Pattered[arg]++; }
		}
		else if ( verb == 21 )
		{
			// off a pile, the top first
			var pile = Places.Load( arg, 1 );
			int taken = 0;
			for ( int i = SyntyShift.Items - 1; i >= 0; i-- ) if ( ItemAt[i] == arg && taken < (int)secs ) { ItemAt[i] = 100 + who; taken++; }
			if ( taken > 0 ) { TurnAt[who] = new Vector3( pile.x, pile.y, pile.z ); TurnUntil[who] = tick + (int)(1.2f / dt); GrabAt[who] = new Vector3( pile.x, pile.y + 0.05f, pile.z ); GrabTime[who] = Time.Now; }
		}
		else if ( verb == 22 || verb == 23 )
		{
			for ( int i = 0; i < SyntyShift.Items; i++ )
			{
				if ( ItemAt[i] != 100 + who ) continue;
				ItemAt[i] = verb == 22 ? arg : SyntyShift.ItemStart[i];
				if ( verb == 23 ) ItemDone[i] = 0;
			}
			var down = verb == 22 ? Places.Load( arg, 1 ) : Places.Load( SyntyShift.ItemStart[0], 1 );
			GrabAt[who] = new Vector3( down.x, down.y + 0.05f, down.z ); GrabTime[who] = Time.Now;
			if ( arg != SyntyShift.SpotSink || verb == 23 ) Sound.PlayAt( SyntySounds.Kplate, Isl.ToSbox( PlanetSpace.ToWorld( GrabAt[who] ) ), 0.45f * SyntyEar.Near( GrabAt[who] ), 1f, 10f / Isl.Inch );
		}
	}

	[Local] public int Hushed;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (one of the crew or of the guests has been knocked down or shot: the evening is over, nothing more is said or done)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() )
		{
			bool over = gone.Gone( P0 ) || gone.Gone( P1 ) || gone.Gone( P2 ) || gone.Gone( P3 ) || gone.Gone( P4 ) || gone.Gone( P5 );
			for ( int g = 0; g < SyntyShift.Guests; g++ ) if ( gone.Gone( GuestFirst + g ) ) over = true;
			if ( over )
			{
				if ( Hushed == 0 )
				{
					Hushed = 1; Talker = -1;
					for ( int k = 0; k < Crew; k++ ) Sound.Stop( Slot + k, 0.1f );
					for ( int g = 0; g < SyntyShift.Guests; g++ ) Sound.Stop( GuestSlot + g, 0.1f );
					for ( int k = 0; k < 18; k++ ) { Speaking[k] = -1; SubtitleUntil[k] = 0; }
				}
				return;
			}
		}
		if ( Begun == 0 )
		{
			Begun = 1; Talker = -1; Chat = -1; Part = 0; Pc = 0; PartLast = -1;
			for ( int s = 0; s < Crew; s++ )
			{
				Speaking[s] = -1; Gesture[s] = -1; JobPc[s] = -1; JobMark[s] = -1; GrabTime[s] = -100f; Station[s] = s; Sent[s] = s; Touched[s] = tick;
				var home = Place( s );
				Feet[s] = new Vector3( home.x, home.y, home.z ); Heads[s] = Feet[s] + new Vector3( 0f, 1.62f, 0f );
			}
			for ( int i = 0; i < SyntyShift.Items; i++ ) { ItemAt[i] = SyntyShift.ItemStart[i]; ItemDone[i] = 0; ItemPos[i] = new Vector4( 0f, -1e6f, 0f, 0f ); }
			for ( int g = 0; g < SyntyShift.Guests; g++ )
			{
				int s = Crew + g;
				var sits = Places.Load( g, 2 );
				Speaking[s] = -1; Gesture[s] = -1; Minds[s] = -1; FoodSince[s] = -1;
				Feet[s] = new Vector3( sits.x, sits.y, sits.z ); Yaws[s] = sits.w;
				Heads[s] = Feet[s] + new Vector3( sin( radians( sits.w ) ) * 0.06f, 1.2f, cos( radians( sits.w ) ) * 0.06f );
			}
			FloorChat = -1; FloorNext = tick + (int)(6f / dt);
			Due = tick + (int)(3f / dt);
		}
		foreach ( var legs in Scene.All<SyntyStroll>() )
		{
			int seat = Seat( legs.Person );
			if ( seat < 0 || legs.Begun == 0 ) continue;
			Feet[seat] = legs.At; Yaws[seat] = legs.Yaw;
			Heads[seat] = legs.At + new Vector3( 0f, 1.62f, 0f );
		}
		for ( int s = 0; s < Crew + SyntyShift.Guests; s++ )
		{
			var lips = new Vector4( 0f, 0f, 0f, 0f );
			if ( Speaking[s] >= 0 )
			{
				float into = (float)(tick - SpokenAt[s]) * dt;
				if ( into > SyntyLines.Seconds[Speaking[s]] ) { Speaking[s] = -1; if ( Talker == s ) Talker = -1; }
				else
				{
					float t = into * SyntyLines.MouthRate;
					int k = (int)t;
					if ( k < SyntyLines.MouthSamples - 1 ) lips = MouthTrack.Load( k, Speaking[s] ) + (MouthTrack.Load( k + 1, Speaking[s] ) - MouthTrack.Load( k, Speaking[s] )) * (t - (float)k);
				}
				if ( length( Heads[s] - Heads[0] ) < 12f ) Heard = tick;
				if ( OnFloor( s ) ) FloorHeard = tick;
				SyntyEar.Follow( VoiceOf( s ), Heads[s] );
			}
			Lips[s] = lips;
		}

		// what each is at, once they stand where it is done; a board somebody takes the knife to has something whole on
		// it, and it is cut when they are through
		for ( int s = 0; s < Crew; s++ )
		{
			int board = SyntyShift.ChopItem[s];
			if ( Work[s] != 0 && tick >= WorkUntil[s] )
			{
				if ( Work[s] == 4 ) Sound.PlayAt( SyntySounds.Notebeep, Isl.ToSbox( PlanetSpace.ToWorld( Heads[s] ) ), 0.5f * SyntyEar.Near( Heads[s] ), 1.2f, 10f / Isl.Inch );
				if ( Work[s] == 1 && board >= 0 && ItemAt[board] == SyntyShift.ChopSpot[s] ) ItemDone[board] = 1;
				Work[s] = 0; Own[s] = 0;
			}
			Doing[s] = Work[s] != 0 && There( s, Sent[s] ) ? Work[s] : 0;
			if ( Doing[s] == 1 && WasDoing[s] != 1 && board >= 0 ) { if ( ItemAt[board] != SyntyShift.ChopSpot[s] ) ItemAt[board] = SyntyShift.ChopSpot[s]; ItemDone[board] = 0; }
			WasDoing[s] = Doing[s];
			if ( Doing[s] == 0 ) continue;
			var mouth = Isl.ToSbox( PlanetSpace.ToWorld( Heads[s] - new Vector3( 0f, 0.6f, 0f ) ) );
			float heard = SyntyEar.Near( Heads[s] );
			if ( Doing[s] == 1 ) Sound.Loop( Slot + Crew + s, SyntySounds.Kchop, mouth, 0.5f * heard, 1f, 10f / Isl.Inch );
			else if ( Doing[s] == 2 ) Sound.Loop( Slot + Crew + s, SyntySounds.Kwash, mouth, 0.45f * heard, 1f, 10f / Isl.Inch );
			else if ( Doing[s] == 4 ) Sound.Loop( Slot + Crew + s, SyntySounds.Kheat, mouth, 0.4f * heard, 1f, 10f / Isl.Inch );
		}
		// what lies on the grill is heard there, and a pan on a lit burner
		bool grilling = false, frying = false;
		for ( int i = 0; i < SyntyShift.Items; i++ )
		{
			if ( ItemAt[i] >= SyntyShift.SpotGrill && ItemAt[i] < SyntyShift.SpotGrill + SyntyShift.GrillSpots ) grilling = true;
			if ( ItemAt[i] >= SyntyShift.SpotStove && ItemAt[i] < SyntyShift.SpotStove + SyntyShift.StoveSpots ) frying = true;
		}
		for ( int s = 0; s < Crew; s++ ) if ( Doing[s] == 7 ) frying = true;
		if ( grilling ) { var grill = Places.Load( SyntyShift.SpotGrill, 1 ); var hot = new Vector3( grill.x, grill.y, grill.z ); Sound.Loop( Slot + 2 * Crew, SyntySounds.Ksizzle, Isl.ToSbox( PlanetSpace.ToWorld( hot ) ), 0.55f * SyntyEar.Near( hot ), 1f, 12f / Isl.Inch ); }
		if ( frying ) { var ring = Places.Load( SyntyShift.SpotStove, 1 ); var lit = new Vector3( ring.x, ring.y, ring.z ); Sound.Loop( Slot + 2 * Crew + 1, SyntySounds.Kstove, Isl.ToSbox( PlanetSpace.ToWorld( lit ) ), 0.5f * SyntyEar.Near( lit ), 1f, 12f / Isl.Inch ); }

		// the hands
		for ( int s = 0; s < Crew; s++ )
		{
			float turn = radians( Yaws[s] ), clock = Time.Now + (float)s;
			var up = new Vector3( 0f, 1f, 0f );
			var left = new Vector3( 0.15f, 1.03f, 0.36f );
			var right = new Vector3( -0.15f, 1.03f, 0.36f );
			var aimL = new Vector3( -0.2f, 0f, 0.98f );
			var aimR = new Vector3( 0.2f, 0f, 0.98f );
			var palmL = up;
			var palmR = up;
			float leftNow = 0f, rightNow = 0f, curlL = 0.15f, curlR = 0.15f;
			if ( Carry[s] > 0 )
			{
				// palms up under what is carried: a plate between the hands, or one on each
				float apart = Carry[s] >= 2 ? 0.23f : 0.12f;
				left = new Vector3( apart, 1.035f, 0.37f ); right = new Vector3( -apart, 1.035f, 0.37f );
				leftNow = 1f; rightNow = 1f;
			}
			else if ( Doing[s] == 1 )
			{
				// the knife comes down on what lies on the board (its point stays down beyond it, the handle rocks), and
				// the left hand holds what is cut
				int cut = SyntyShift.ChopItem[s];
				var blade = s == 2 ? Blade2 : Blade1;
				var food = new Vector3( 0.09f, 0.99f, 0.46f );
				if ( cut >= 0 && ItemAt[cut] == SyntyShift.ChopSpot[s] && ItemPos[cut].y > -1000f )
				{
					var lies = new Vector3( ItemPos[cut].x, ItemPos[cut].y, ItemPos[cut].z ) - Feet[s];
					food = new Vector3( lies.x * cos( turn ) - lies.z * sin( turn ), lies.y, lies.x * sin( turn ) + lies.z * cos( turn ) );
				}
				float tipped = radians( 5f + 32f * abs( sin( Time.Now * 9.5f + (float)s ) ) );
				var heading = normalize( new Vector3( 0.3f, 0f, 0.954f ) );
				var along = heading * cos( tipped ) - up * sin( tipped );
				var edge = -(up * cos( tipped ) + heading * sin( tipped ));
				var point = food + heading * 0.085f + up * 0.012f;
				var hilt = point - along * blade.x - edge * blade.y;
				right = hilt - along * blade.z + edge * 0.012f;
				aimR = edge; palmR = cross( along, edge ); curlR = 1f;
				left = food + new Vector3( 0.055f, 0.06f, -0.02f );
				aimL = normalize( new Vector3( -0.45f, -0.35f, 0.82f ) ); palmL = -up; curlL = 0.35f;
				leftNow = 1f; rightNow = 1f;
			}
			else if ( Doing[s] == 2 )
			{
				right = new Vector3( -0.11f + cos( clock * 5f ) * 0.05f, 0.93f, 0.43f + sin( clock * 5f ) * 0.05f );
				left = new Vector3( 0.11f - cos( clock * 5f ) * 0.04f, 0.93f, 0.43f - sin( clock * 5f ) * 0.04f );
				aimL = new Vector3( 0f, -0.55f, 0.83f ); aimR = aimL; palmL = new Vector3( -1f, 0f, 0f ); palmR = new Vector3( 1f, 0f, 0f ); curlL = 0.45f; curlR = 0.45f;
				leftNow = 1f; rightNow = 1f;
			}
			else if ( Doing[s] == 3 )
			{
				right = new Vector3( -0.13f, 1.03f + max( sin( clock * 3.2f ), 0f ) * 0.06f, 0.43f );
				left = new Vector3( 0.13f, 1.03f + max( -sin( clock * 3.2f ), 0f ) * 0.06f, 0.43f );
				aimL = new Vector3( 0f, -0.3f, 0.95f ); aimR = aimL; palmL = -up; palmR = -up; curlL = 0.3f; curlR = 0.3f;
				leftNow = 1f; rightNow = 1f;
			}
			else if ( Doing[s] == 5 )
			{
				right = new Vector3( -0.08f + sin( clock * 2.6f ) * 0.2f, 1.0f, 0.42f + cos( clock * 5.2f ) * 0.04f );
				aimR = new Vector3( 0f, -0.1f, 0.99f ); palmR = -up; curlR = 0.1f;
				rightNow = 1f;
			}
			else if ( Doing[s] == 6 || Doing[s] == 7 )
			{
				// the tongs over the grill, the spatula round the pan: held as a knife is, their end down at the food
				var shaft = normalize( new Vector3( 0f, -0.34f, 0.94f ) );
				var under = normalize( new Vector3( 0f, -0.94f, -0.34f ) );
				var end = Doing[s] == 6 ? new Vector3( -0.08f + sin( clock * 1.3f ) * 0.14f, 1.09f + abs( sin( clock * 2.6f ) ) * 0.04f, 0.72f )
					: new Vector3( -0.1f + cos( clock * 3f ) * 0.07f, 1.07f, 0.64f + sin( clock * 3f ) * 0.06f );
				right = end - shaft * 0.32f;
				aimR = under; palmR = cross( shaft, under ); curlR = 0.9f;
				rightNow = 1f;
			}
			else if ( Doing[s] == 8 )
			{
				// a pen at the clipboard
				right = new Vector3( 0.06f + sin( clock * 7f ) * 0.03f, 1.2f, 0.33f + cos( clock * 3f ) * 0.015f );
				aimR = normalize( new Vector3( 0.5f, -0.5f, 0.7f ) ); palmR = normalize( new Vector3( 0.5f, -0.7f, -0.5f ) ); curlR = 0.8f;
				rightNow = 1f;
			}
			if ( s == Clerk && Carry[s] == 0 )
			{
				// the clipboard on the left palm, before the chest
				left = new Vector3( 0.13f, 1.14f, 0.3f );
				aimL = normalize( new Vector3( -0.5f, 0.15f, 0.85f ) ); palmL = normalize( new Vector3( 0.15f, 0.95f, -0.2f ) ); curlL = 0.2f;
				leftNow = 1f;
			}
			// a thing taken or set down: the right hand goes out to it and comes back
			float since = Time.Now - GrabTime[s];
			if ( since >= 0f && since < 0.8f )
			{
				var off = GrabAt[s] - Feet[s];
				var there = new Vector3( off.x * cos( turn ) - off.z * sin( turn ), clamp( off.y, 0.7f, 1.7f ), max( off.x * sin( turn ) + off.z * cos( turn ), 0.2f ) );
				float out2 = smoothstep( 0f, 0.2f, since ) * (1f - smoothstep( 0.45f, 0.8f, since ));
				if ( rightNow <= 0f || Carry[s] == 0 ) { aimR = normalize( there - new Vector3( -0.18f, 1.38f, 0f ) ); palmR = -up; curlR = 0.5f; }
				right = rightNow > 0f ? right + (there - right) * out2 : there;
				rightNow = max( rightNow, out2 );
			}
			var wasL = ReachL[s];
			var wasR = ReachR[s];
			var wasAimL = AimL[s];
			var wasAimR = AimR[s];
			float eased = min( dt * 16f, 1f );
			bool freshL = wasL.w < 0.05f, freshR = wasR.w < 0.05f;
			if ( leftNow > 0f )
			{
				var p = freshL ? left : new Vector3( wasL.x, wasL.y, wasL.z ) + (left - new Vector3( wasL.x, wasL.y, wasL.z )) * eased;
				var a = freshL ? aimL : new Vector3( wasAimL.x, wasAimL.y, wasAimL.z ) + (aimL - new Vector3( wasAimL.x, wasAimL.y, wasAimL.z )) * eased;
				ReachL[s] = new Vector4( p.x, p.y, p.z, wasL.w + (1f - wasL.w) * min( dt * 8f, 1f ) );
				AimL[s] = new Vector4( a.x, a.y, a.z, freshL ? curlL : wasAimL.w + (curlL - wasAimL.w) * eased );
				PalmL[s] = freshL ? palmL : PalmL[s] + (palmL - PalmL[s]) * eased;
			}
			else ReachL[s] = new Vector4( wasL.x, wasL.y, wasL.z, wasL.w - wasL.w * min( dt * 8f, 1f ) );
			if ( rightNow > 0f )
			{
				var p = freshR ? right : new Vector3( wasR.x, wasR.y, wasR.z ) + (right - new Vector3( wasR.x, wasR.y, wasR.z )) * eased;
				var a = freshR ? aimR : new Vector3( wasAimR.x, wasAimR.y, wasAimR.z ) + (aimR - new Vector3( wasAimR.x, wasAimR.y, wasAimR.z )) * eased;
				ReachR[s] = new Vector4( p.x, p.y, p.z, wasR.w + (rightNow - wasR.w) * min( dt * 8f, 1f ) );
				AimR[s] = new Vector4( a.x, a.y, a.z, freshR ? curlR : wasAimR.w + (curlR - wasAimR.w) * eased );
				PalmR[s] = freshR ? palmR : PalmR[s] + (palmR - PalmR[s]) * eased;
			}
			else ReachR[s] = new Vector4( wasR.x, wasR.y, wasR.z, wasR.w - wasR.w * min( dt * 8f, 1f ) );
		}

		// the floor: who has food before them eats it, and everybody has eyes for whoever near them speaks
		for ( int g = 0; g < SyntyShift.Guests; g++ )
		{
			int s = Crew + g, plate = -1;
			bool food = false;
			for ( int i = 0; i < SyntyShift.Items; i++ ) if ( ItemAt[i] == SyntyShift.GuestSpot[g] ) plate = i;
			if ( plate >= 0 ) for ( int i = 0; i < SyntyShift.Items; i++ ) if ( ItemAt[i] == 200 + plate && SyntyShift.ItemFood[i] != 0 ) food = true;
			if ( !food ) FoodSince[s] = -1;
			else if ( FoodSince[s] < 0 ) FoodSince[s] = tick;
			bool eats = food && tick - FoodSince[s] > (int)(2.5f / dt);
			Doing[s] = eats ? 9 : 0;
			float turn = radians( Yaws[s] );
			var wasR = ReachR[s];
			if ( eats )
			{
				// the right hand goes from the plate to the mouth and back, a mouthful every few seconds; it waits on the
				// plate while they speak
				var lies = new Vector3( ItemPos[plate].x, ItemPos[plate].y, ItemPos[plate].z ) - Feet[s];
				var dish = new Vector3( lies.x * cos( turn ) - lies.z * sin( turn ), lies.y, lies.x * sin( turn ) + lies.z * cos( turn ) );
				float round = fract( (Time.Now + (float)g * 1.7f) / (4.4f + (float)(g % 3) * 0.5f) );
				float lifted = Speaking[s] >= 0 ? 0f : smoothstep( 0.3f, 0.5f, round ) * (1f - smoothstep( 0.62f, 0.82f, round ));
				// the fork (SyntyProp: in the fist, out of its thumb's side) points down into the food, and at the mouth as
				// it comes up; the fingers lie across it and the palm follows from the two
				var tool = normalize( mix( new Vector3( 0.1f, -0.8f, 0.6f ), new Vector3( 0.3f, 0.3f, -0.9f ), lifted ) );
				var across = new Vector3( -0.9f, 0.1f, 0.3f );
				var fingers = normalize( across - tool * dot( across, tool ) );
				var palm = cross( tool, fingers );
				var tip = mix( dish + new Vector3( sin( Time.Now * 4f + (float)g ) * 0.025f, 0.035f, cos( Time.Now * 3.1f + (float)g ) * 0.02f ), new Vector3( 0f, 1.115f, 0.17f ), lifted );
				var hand = tip - tool * 0.12f;
				float eased = min( dt * 10f, 1f );
				bool fresh = wasR.w < 0.05f;
				var p = fresh ? hand : new Vector3( wasR.x, wasR.y, wasR.z ) + (hand - new Vector3( wasR.x, wasR.y, wasR.z )) * eased;
				ReachR[s] = new Vector4( p.x, p.y, p.z, wasR.w + (1f - wasR.w) * min( dt * 5f, 1f ) );
				AimR[s] = new Vector4( fingers.x, fingers.y, fingers.z, 0.8f );
				PalmR[s] = palm;
			}
			else ReachR[s] = new Vector4( wasR.x, wasR.y, wasR.z, wasR.w - wasR.w * min( dt * 5f, 1f ) );
			// eyes: for whoever near speaks (the one last heard while speaking oneself), else for the plate
			int mind = -1;
			float nearest = 4.5f;
			for ( int o = 0; o < Crew + SyntyShift.Guests; o++ )
			{
				if ( o == s || Speaking[o] < 0 ) continue;
				float far = length( Heads[o] - Heads[s] );
				if ( far < nearest ) { nearest = far; mind = o; }
			}
			if ( mind >= 0 ) { Minds[s] = mind; MindUntil[s] = tick + (int)((Speaking[s] >= 0 ? 0.3f : 1.4f) / dt); }
			else if ( Speaking[s] >= 0 && Minds[s] >= 0 ) MindUntil[s] = max( MindUntil[s], tick + (int)(0.6f / dt) );
			if ( tick >= MindUntil[s] ) Minds[s] = -1;
			if ( Minds[s] >= 0 ) Look[s] = new Vector4( Heads[Minds[s]].x, Heads[Minds[s]].y, Heads[Minds[s]].z, 1f );
			else if ( eats ) Look[s] = new Vector4( ItemPos[plate].x, ItemPos[plate].y, ItemPos[plate].z, 1f );
			else Look[s] = new Vector4( 0f, 0f, 0f, 0f );
		}
		// a server at a table has eyes for the guest who speaks
		for ( int s = 4; s < Crew; s++ )
		{
			int heard = -1;
			float within = 4.5f;
			for ( int o = Crew; o < Crew + SyntyShift.Guests; o++ )
			{
				if ( Speaking[o] < 0 ) continue;
				float off = length( Heads[o] - Heads[s] );
				if ( off < within ) { within = off; heard = o; }
			}
			Look[s] = heard >= 0 ? new Vector4( Heads[heard].x, Heads[heard].y, Heads[heard].z, 1f ) : new Vector4( 0f, 0f, 0f, 0f );
		}

		// where every thing is: by the spot, the hands or the thing its chain of "on" ends at
		for ( int s = 0; s < Crew; s++ ) Carry[s] = 0;
		for ( int i = 0; i < SyntyShift.Items; i++ ) if ( ItemAt[i] >= 100 && ItemAt[i] < 200 ) Carry[ItemAt[i] - 100]++;
		for ( int i = 0; i < SyntyShift.Items; i++ )
		{
			int at = ItemAt[i], root = i;
			float rise = 0f;
			for ( int hop = 0; hop < 3; hop++ ) if ( at >= 200 ) { root = at - 200; rise += SyntyShift.ItemRise[root]; at = ItemAt[root]; }
			if ( at < 0 || at >= 200 ) { ItemPos[i] = new Vector4( 0f, -1e6f, 0f, 0f ); continue; }
			int below = 0;
			for ( int j = 0; j < root; j++ ) if ( ItemAt[j] == at ) below++;
			if ( at < 100 )
			{
				var spot = Places.Load( at, 1 );
				ItemPos[i] = new Vector4( spot.x, spot.y + rise + (float)below * 0.034f, spot.z, spot.w );
				continue;
			}
			int holder = at - 100;
			float facing = radians( Yaws[holder] );
			var ahead = new Vector3( sin( facing ), 0f, cos( facing ) );
			var aside = new Vector3( cos( facing ), 0f, -sin( facing ) );
			// in their hands: one thing between the two, two side by side, a third resting on both
			int has = Carry[holder];
			var hands = Feet[holder] + ahead * 0.43f + new Vector3( 0f, 1.045f, 0f );
			var held = hands + aside * (below >= 2 || has < 2 ? 0f : below == 0 ? -0.23f : 0.23f) + ahead * (below >= 2 ? 0.1f : 0f) + new Vector3( 0f, (below >= 2 ? 0.13f : 0f) + rise, 0f );
			ItemPos[i] = new Vector4( held.x, held.y, held.z, Yaws[holder] );
		}

		// what the kitchen says to itself while the script waits, and what the chef and his cooks have begun
		bool lull = Hold == 2 ? !There( HoldWho, Station[HoldWho] ) : Hold == 1 ? HoldWho >= 4 && length( Heads[HoldWho] - Heads[0] ) > 8f : Hold == 3 || Due - tick > (int)(2f / dt);
		if ( !lull ) LullSince = tick;
		if ( Chat < 0 && tick - LullSince > (int)(2f / dt) && tick - Heard > (int)(1.6f / dt) && tick >= ChatNext )
		{
			Chat = (Chats * 11) % SyntyShift.SmallCount; Chats++;
			ChatLine = SyntyShift.TalkFrom[Chat]; ChatDue = tick;
		}
		if ( Chat >= 0 && tick >= ChatDue )
		{
			if ( ChatLine < SyntyShift.TalkFrom[Chat + 1] )
			{
				int speaker = SyntyShift.TalkSpeaker[ChatLine];
				Say( speaker, SyntyShift.SmallFirst + ChatLine, tick, dt );
				Talker = speaker;
				ChatDue = tick + (int)((SyntyLines.Seconds[Speaking[speaker]] + 0.35f) / dt);
				ChatLine++;
			}
			else { Chat = -1; ChatNext = tick + (int)((3f + (float)(Chats % 3) * 2f) / dt); }
		}

		// what the tables say among themselves: a table at a time, while nobody of the floor is speaking and no server
		// is at that table; each exchange once the night has come to it, and none again until the story is over
		int reached = Part > 0 ? 99 : Beat;
		if ( FloorChat < 0 && tick >= FloorNext && tick - FloorHeard > (int)(2.2f / dt) && !(Hold == 1 && OnFloor( HoldWho )) )
		{
			for ( int n = 0; n < SyntyShift.Tables; n++ )
			{
				int t = (FloorTurn + n) % SyntyShift.Tables;
				int first = SyntyShift.TableFrom[t], many = SyntyShift.TableFrom[t + 1] - first;
				bool served = false;
				for ( int s = 4; s < Crew; s++ ) if ( Sent[s] == SyntyShift.TableStation[t] || Station[s] == SyntyShift.TableStation[t] ) served = true;
				if ( FloorChat >= 0 || served || many <= 0 ) continue;
				bool left = false;
				for ( int k = 0; k < many; k++ )
				{
					if ( (TableDone[t] & (1 << k)) != 0 ) continue;
					left = true;
					if ( FloorChat < 0 && SyntyShift.FloorAfter[first + k] <= reached ) { FloorChat = first + k; TableDone[t] |= 1 << k; FloorTurn = t + 1; }
				}
				if ( !left && reached >= 99 ) TableDone[t] = 0;
			}
			if ( FloorChat >= 0 ) { FloorLine = SyntyShift.FloorFrom[FloorChat]; FloorDue = tick; }
			else FloorNext = tick + (int)(3f / dt);
		}
		if ( FloorChat >= 0 && tick >= FloorDue )
		{
			if ( FloorLine < SyntyShift.FloorFrom[FloorChat + 1] )
			{
				int speaker = SyntyShift.FloorSpeaker[FloorLine];
				Say( speaker, SyntyShift.FloorFirst + FloorLine, tick, dt );
				FloorDue = tick + (int)((SyntyLines.Seconds[Speaking[speaker]] + 0.4f) / dt);
				FloorLine++;
			}
			else { FloorChat = -1; FloorNext = tick + (int)((5f + (float)(FloorTurn % 3) * 3f) / dt); }
		}

		// their own jobs
		for ( int s = 0; s < Crew; s++ )
		{
			int from = SyntyShift.JobFrom[s], to = SyntyShift.JobFrom[s + 1];
			if ( to == from ) continue;
			if ( JobPc[s] < 0 )
			{
				bool free = tick - Touched[s] > (int)((2.2f + 0.4f * (float)s) / dt) && Carry[s] == 0 && Work[s] == 0 && Speaking[s] < 0 && !((Hold == 1 || Hold == 2) && HoldWho == s);
				if ( !free ) continue;
				JobPc[s] = JobMark[s] >= from && JobMark[s] < to ? JobMark[s] : from; JobHold[s] = 0; JobDue[s] = tick;
			}
			bool going = true;
			for ( int n = 0; n < 4; n++ )
			{
				if ( !going || JobPc[s] < 0 ) continue;
				if ( tick < JobDue[s] || (JobHold[s] == 4 && Chat >= 0) || (JobHold[s] == 2 && !There( s, Sent[s] ) && tick - JobSince[s] < (int)(22f / dt)) ) { going = false; continue; }
				JobHold[s] = 0;
				int beat = JobPc[s], job = SyntyShift.JobVerb[beat], what = SyntyShift.JobArg[beat];
				float lasts = SyntyShift.JobSecs[beat];
				int next = beat + 1 >= to ? from : beat + 1;
				JobPc[s] = next;
				if ( job == 1 ) { JobHold[s] = 2; JobSince[s] = tick; }
				else if ( job == 5 ) JobDue[s] = tick + (int)(lasts / dt);
				else if ( job == 18 ) JobMark[s] = next;
				else if ( job == 20 )
				{
					bool any = false;
					for ( int i = 0; i < SyntyShift.Items; i++ ) if ( ItemAt[i] == what ) any = true;
					int past = beat + 1 + (int)lasts;
					if ( !any ) JobPc[s] = past >= to ? from : past;
				}
				else if ( job == 17 )
				{
					// an opinion, if whoever it is for is by and the room is quiet
					int many = SyntyShift.RemarkFrom[what + 1] - SyntyShift.RemarkFrom[what];
					int talk = SyntyShift.RemarkFrom[what] + Remarked[what] % max( many, 1 );
					int other = SyntyShift.TalkSpeaker[SyntyShift.TalkFrom[talk] + 1];
					if ( many > 0 && Chat < 0 && Hold != 1 && tick - Heard > (int)(1.2f / dt) && length( Feet[other] - Feet[s] ) < 4.5f )
					{
						Remarked[what]++;
						Chat = talk; ChatLine = SyntyShift.TalkFrom[talk]; ChatDue = tick; JobHold[s] = 4;
					}
				}
				else
				{
					Act( job, s, what, lasts, tick, dt, true );
					if ( job == 8 ) JobDue[s] = WorkUntil[s];
					else if ( job == 9 || job == 10 || job == 11 || job == 21 || job == 22 || job == 23 ) JobDue[s] = tick + (int)(0.5f / dt);
				}
			}
		}

		// the script
		for ( int n = 0; n < 6; n++ )
		{
			if ( tick < Due ) return;
			if ( Hold == 1 && Speaking[HoldWho] >= 0 ) return;
			if ( Hold == 2 && !There( HoldWho, Station[HoldWho] ) && tick - HoldSince < HoldFor ) return;
			if ( Hold == 3 && ItemAt[HoldWho] != SyntyShift.ItemStart[HoldWho] )
			{
				if ( tick - HoldSince < (int)(50f / dt) ) return;
				ItemAt[HoldWho] = SyntyShift.ItemStart[HoldWho]; ItemDone[HoldWho] = 0;
			}
			if ( Hold == 1 ) { Hold = 0; Due = tick + (int)(0.28f / dt); return; }
			Hold = 0;
			if ( Pc >= SyntyShift.PartFrom[Part + 1] )
			{
				// the part is over: one of the routines next, each once before any comes again, never the last one
				int routines = SyntyShift.Parts - 1, all = (1 << routines) - 1;
				Rng = Rng * 1664525u + 1013904223u + (uint)tick;
				if ( (PartsDone & all) == all ) PartsDone = 0;
				int first = (int)((Rng >> 8) % (uint)routines), chosen = -1;
				for ( int k = 0; k < routines; k++ )
				{
					int r = (first + k) % routines;
					if ( chosen < 0 && r != PartLast && (PartsDone & (1 << r)) == 0 ) chosen = r;
				}
				if ( chosen < 0 ) chosen = (PartLast + 1) % routines;
				PartsDone |= 1 << chosen; PartLast = chosen;
				Part = 1 + chosen; Pc = SyntyShift.PartFrom[Part];
				Due = tick + (int)(4f / dt);
				return;
			}
			int verb = SyntyShift.Verb[Pc], who = SyntyShift.Who[Pc], arg = SyntyShift.Arg[Pc];
			float secs = SyntyShift.Secs[Pc];
			if ( (verb == 2 || verb == 3) && (OnFloor( who ) ? FloorChat >= 0 : Chat >= 0) ) return;
			Pc++;
			if ( verb == 1 )
			{
				var want = Place( Station[who] );
				Hold = 2; HoldWho = who; HoldSince = tick;
				HoldFor = (int)((8f + 1.4f * length( new Vector3( want.x - Feet[who].x, 0f, want.z - Feet[who].z ) )) / dt);
				Touch( who, tick );
			}
			else if ( verb == 4 ) { Hold = 1; HoldWho = who; }
			else if ( verb == 5 ) Due = tick + (int)(secs / dt);
			else if ( verb == 19 ) { Hold = 3; HoldWho = arg; HoldSince = tick; }
			else
			{
				Act( verb, who, arg, secs, tick, dt, false );
				if ( verb == 2 ) { if ( who < Crew ) Talker = who; Hold = 1; HoldWho = who; }
			}
		}
	}
}
