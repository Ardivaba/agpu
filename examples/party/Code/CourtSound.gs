using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the court sounds like, heard from Court's ledgers and never written into its rules. Everything here is rubber,
/// strings, a wooden floor, a glass wall, a body or air, and none of it a joke. The ball's speed is heard: a hit is a
/// racquet's crack on rubber, struck a step higher for every step the ball is faster, from the slowest serve to the
/// fastest it may fly, so a rally winds up hit by hit; above a middling speed the hollow of the ball comes into it and
/// near the top the boards of the court, and all of it grows a little louder. A smash is that and more: a second,
/// deeper crack, a dry snap, a thump from under the floor and a short burst of air after it. The ball off a wall is a
/// tight rubber pop, higher and louder the faster, the glass answering a fast one: always under
/// a hit, and only so many in a second. A fast ball that passes close by whoever plays without touching is a rush of
/// air, higher the faster. A swing is a quiet cut of air, a swing that met nothing a longer, emptier one after it. A
/// seat struck is a body hit, rubber smacking and the air going out of it; one struck out is the stage under it as
/// well: whole and deep for whoever plays, in the world for a rival, with a thud for whoever plays when the ball was
/// theirs. A new ball is a clip closing on it and a snap as it is let go. The slowest speed rising is
/// two low knocks, the second higher. The last one in is one deep hit, and after it the court makes no sound. Whoever
/// plays hears their own whole and a rival's lower, and nothing is placed in the world: the court's walls would hide it
/// from the camera, which stands too far off to tell left from right. Rivals' swings are thinned out. No voice goes
/// round: every sound is struck once.
/// </summary>
[Title( "Court Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 41 )]
public sealed class CourtSound : GpuComponent
{
	public const int Lanes = 1, Knock = 0;
	/// <summary>How many octaves a hit rises from the slowest ball to the fastest; a rival's sound against the same one of whoever plays.</summary>
	public const float Octaves = 1.1f, Theirs = 0.75f;
	/// <summary>How many of the rivals' swings and whiffs together are heard in a second and how many may be struck at once; the same for the balls off the walls.</summary>
	public const float Thins = 4f, Throng = 2f, WallThins = 8f, WallThrong = 3f;
	/// <summary>A ball at least this fast is heard passing whoever plays within PassWide metres of them, PassLead seconds before it is beside them.</summary>
	public const float PassFrom = 14f, PassWide = 2.6f, PassLead = 0.07f, PassClear = Court.Ball + Court.Body + 0.15f;
	/// <summary>The rehearsal: seconds before its first sound, and the places at which the hits of a rival, the smashes, the walls, the passes, the swings, the seats struck, the serve, the notch and the win begin.</summary>
	public const float TestLead = 2f;
	public const int TestRival = 8, TestSmash = 12, TestWall = 16, TestPass = 20, TestSwing = 22, TestStruck = 26, TestServe = 30, TestNotch = 32, TestWon = 33;
	static readonly float[] TestSpeeds = { 7f, 12f, 17f, 22f, 27f, 32f, 38f, 44f };

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off): whoever plays hitting a ball of 7, 12, 17, 22, 27, 32, 38 and 44 metres a second; a rival hitting one of 7, 22, 32 and 44; whoever plays smashing one of 12, 27 and 44 and a rival one of 27; a wall met at 7, 22, 32 and 44; a ball of 22 and of 44 passing; whoever plays swinging, whiffing, a rival swinging, whiffing; whoever plays struck, struck out, a rival struck by whoever plays, a rival struck out; a ball come, a ball let go; the slowest speed risen; the round won.</summary>
	[Property] public float TestEvery { get; set; }
	/// <summary>For pictures: with TestEvery, none of the sounds, only what lies under them: the track.</summary>
	[Property] public bool TestBed { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Place;       // the rehearsal's place + 1
	[Local] public int Sounded;     // sounds struck this round
	[Local] public int Thinned;     // rivals' swings and whiffs not struck this round
	[Local] public int Walled;      // walls heard this round
	[Local] public int Muffled;     // walls not struck this round
	[Local] public int Passed;      // balls heard passing whoever plays this round
	[Local] public int Second;      // the whole second of the Clock being counted
	[Local] public int Within;      // sounds struck before it began
	[Local] public int Most;        // the most sounds struck in one second this round
	[Local] public bool Over;       // the round is won: the court is quiet
	[Local] public float Crowd;     // rivals' swings and whiffs struck of late
	[Local] public float Walls;     // walls struck of late
	[Buffer( Court.Balls )] public float[] Hung;                   // what each ball was a frame ago: 0 not come, 1 hanging, 2 in play
	[Buffer( Party.Max * Court.Balls )] public float[] Ahead;      // how far ahead of each ball each seat was a frame ago, less the pass's lead (-100: none)
	[Buffer( Lanes )] public Vector4[] Lane;     // a run of beats still to be struck: how many, Clock of the next, seconds between them, the sound
	[Buffer( Lanes )] public Vector4[] LaneIs;   // its volume, the next beat's pitch
	[Buffer( Lanes )] public Vector4[] LaneBy;   // what the volume, the pitch and the seconds between are multiplied by from beat to beat

	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	static bool Plays( Party party, int k ) => k >= 0 && k < party.Players && party.Bot[k] == 0;
	/// <summary>Every seat's own note.</summary>
	static float Note( int k ) => 0.94f + 0.025f * k;
	/// <summary>How far a ball's speed is from the slowest serve to the fastest it may fly, 0..1.</summary>
	public static float Quick( float speed ) => clamp( (speed - Court.Slowest) / (Court.Fastest - Court.Slowest), 0f, 1f );
	/// <summary>What a hit of a ball this fast is pitched by: 1 at the slowest, Octaves higher at the fastest.</summary>
	public static float Rung( float speed ) => pow( 2f, Octaves * Quick( speed ) );
	void Dry( int sound, float volume, float pitch ) { Sfx.Flat( sound, volume, pitch ); Sounded++; }
	/// <summary>A sound at one level for whoever plays (`mine`) and at another for a rival (`theirs`).</summary>
	void Says( bool whole, int sound, float mine, float theirs, float pitch ) { Dry( sound, whole ? mine : theirs, pitch ); }
	/// <summary>The same sound for whoever plays and, lower, for a rival.</summary>
	void Both( bool whole, int sound, float volume, float pitch ) { Dry( sound, whole ? volume : volume * Theirs, pitch ); }
	/// <summary>A run of beats of one sound heard whole, the first struck at `first`.</summary>
	void Runs( int lane, int beats, float gap, int sound, float volume, float pitch, float fades, float climbs, float slows, float first )
	{
		Lane[lane] = new Vector4( beats, first, gap, sound );
		LaneIs[lane] = new Vector4( volume, pitch, 0f, 0f );
		LaneBy[lane] = new Vector4( fades, climbs, slows, 0f );
	}
	void Hush()
	{
		for ( int i = 0; i < Lanes; i++ ) Lane[i] = Vector4.Zero;
	}

	/// <summary>Whether one more of the rivals' swings or whiffs is struck now.</summary>
	bool Room()
	{
		if ( Crowd > Throng ) { Thinned++; return false; }
		Crowd += 1f;
		return true;
	}

	/// <summary>A swing that connected with a ball now this fast.</summary>
	void Cracks( bool mine, bool smash, float speed, float now )
	{
		float quick = Quick( speed ), up = Rung( speed ) * (1f + 0.008f * Vary( 17, now ));
		float hollow = smoothstep( 18f, 36f, speed ), boards = smoothstep( 30f, 44f, speed );
		Both( mine, Sounds.SkatePop, 0.3f + 0.12f * quick, 0.78f * up );
		Both( mine, Sounds.SoccerKick, 0.24f + 0.08f * quick, 0.9f * up );
		Both( mine, Sounds.BodySlap, 0.08f + 0.34f * quick, 0.8f * up );
		if ( hollow > 0.01f ) Both( mine, Sounds.SoccerBounce, 0.2f * hollow, 0.8f * up );
		if ( boards > 0.01f ) Both( mine, Sounds.SoccerBoards, 0.18f * boards, 0.75f * up );
		if ( !smash ) return;
		Both( mine, Sounds.FlipperClack, 0.42f, 0.8f + 0.3f * quick );
		Both( mine, Sounds.SoccerKick, 0.3f, 0.6f + 0.2f * quick );
		Both( mine, Sounds.FloorSlam, 0.18f, 0.8f );
		Both( mine, Sounds.LavaAir, 0.3f, 2.3f + 0.5f * quick );
		Both( mine, Sounds.Dash, 0.25f, 1.5f );
	}

	/// <summary>A ball this fast off a wall.</summary>
	void Pops( float speed, float now )
	{
		if ( Walls > WallThrong ) { Muffled++; return; }
		bool lone = Walls < 1f;
		Walls += 1f; Walled++;
		float quick = Quick( speed ), up = Rung( speed ) * (1f + 0.012f * Vary( 23, now )), glass = smoothstep( 16f, 40f, speed );
		Dry( Sounds.LavaTap, 0.26f + 0.22f * quick, 0.85f * up );
		if ( glass > 0.05f && lone ) Dry( Sounds.TileLand, 0.16f * glass, 1.5f * up );
	}

	/// <summary>A ball this fast passing whoever plays, `close` (0..1) for how near.</summary>
	void Rushes( float speed, float close )
	{
		float quick = Quick( speed );
		Dry( Sounds.LavaAir, (0.14f + 0.26f * quick) * (0.5f + 0.5f * close), 1.9f + 1f * quick );
		Dry( Sounds.Dash, (0.08f + 0.12f * quick) * close, 1.3f + 0.5f * quick );
		Passed++;
	}

	/// <summary>A ball come to hang.</summary>
	void Clips()
	{
		Dry( Sounds.HookClunk, 0.3f, 1.25f );
		Dry( Sounds.TargetDrop, 0.28f, 0.8f );
	}

	/// <summary>A ball let go.</summary>
	void Lets()
	{
		Dry( Sounds.SkatePop, 0.36f, 1.3f );
		Dry( Sounds.FlipperClack, 0.2f, 1f );
		Dry( Sounds.LavaAir, 0.14f, 2.6f );
	}

	/// <summary>An event of the ring: `other` and `much` are what the ring's EventIs holds in z and w.</summary>
	void Heard( Party party, int what, int seat, int other, float much, float now )
	{
		bool mine = Plays( party, seat ), did = Plays( party, other );
		float note = Note( seat ) + 0.01f * Vary( seat + 3, now ), quick = Quick( abs( much ) );
		if ( Over ) return;
		if ( what == Court.Bounced ) Pops( much, now );
		else if ( what == Court.Served ) Clips();
		else if ( what == Court.Faster )
		{
			Dry( Sounds.Thud, 0.14f, 0.6f );
			Runs( Knock, 2, 0.13f, Sounds.BombPlace, 0.24f, 0.55f, 0.9f, 1.26f, 1f, now );
		}
		else if ( seat < 0 || seat >= Party.Max ) return;
		else if ( what == Court.Hit ) Cracks( mine, much < 0f, abs( much ), now );
		else if ( what == Court.Swung )
		{
			if ( mine )
			{
				Dry( Sounds.LavaAir, 0.14f, 3f + 0.1f * Vary( 11, now ) );
				Dry( Sounds.Shove, 0.08f, 1.6f );
			}
			else if ( Room() ) Dry( Sounds.LavaAir, 0.06f, 2.8f * note );
		}
		else if ( what == Court.Missed )
		{
			if ( mine )
			{
				Dry( Sounds.LavaAir, 0.13f, 1.9f + 0.06f * Vary( 13, now ) );
				Dry( Sounds.TauntDab, 0.1f, 1.25f );
			}
			else if ( Room() ) Dry( Sounds.LavaAir, 0.055f, 2f * note );
		}
		else if ( what == Court.Struck )
		{
			Says( mine, Sounds.Hit, 0.34f + 0.08f * quick, 0.24f + 0.06f * quick, (mine ? 0.72f : 0.85f * note) - 0.08f * quick );
			Says( mine, Sounds.BodySlap, 0.34f, 0.26f, (mine ? 0.75f : 0.8f * note) );
			Says( mine, Sounds.SoccerBounce, 0.3f, 0.22f, 0.7f + 0.2f * quick );
			Says( mine, Sounds.LavaAir, 0.18f, 0.12f, mine ? 1.5f : 1.6f * note );
			if ( mine ) Dry( Sounds.Thud, 0.25f, 0.7f );
			if ( did && !mine ) Dry( Sounds.Thud, 0.28f, 0.8f );
		}
		else if ( what == Court.Gone )
		{
			Says( mine, Sounds.PodiumLand, 0.38f, 0.26f, mine ? 0.7f : 0.85f * note );
			Says( mine, Sounds.MotoKick, 0.3f, 0.2f, mine ? 0.7f : 0.8f * note );
			if ( mine ) Dry( Sounds.FloorSlam, 0.18f, 0.6f );
			if ( did && !mine ) Dry( Sounds.FloorSlam, 0.14f, 0.7f );
		}
		else if ( what == Court.Won )
		{
			Hush();
			Dry( Sounds.SoccerKick, 0.5f, 0.55f );
			Dry( Sounds.PodiumLand, 0.4f, 0.7f );
			Dry( Sounds.SoccerBoards, 0.3f, 0.6f );
			Over = true;
		}
	}

	void Rehearse( Party party, float now )
	{
		float every = max( TestEvery, 0.1f ), secs = party.Since - TestLead;
		if ( party.Since < TestLead || TestBed ) return;
		int cue = (int)floor( secs / every );
		bool struck = cue != Place - 1;
		Place = cue + 1;
		if ( !struck ) return;
		int me = 0, bot = 1;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else bot = k; }
		if ( cue < TestRival ) Heard( party, Court.Hit, me, -1, TestSpeeds[cue], now );
		else if ( cue < TestSmash ) Heard( party, Court.Hit, bot, -1, cue == TestRival ? 7f : cue == TestRival + 1 ? 22f : cue == TestRival + 2 ? 32f : 44f, now );
		else if ( cue < TestSmash + 3 ) Heard( party, Court.Hit, me, -1, cue == TestSmash ? -12f : cue == TestSmash + 1 ? -27f : -44f, now );
		else if ( cue == TestSmash + 3 ) Heard( party, Court.Hit, bot, -1, -27f, now );
		else if ( cue < TestPass ) { Walls = 0f; Heard( party, Court.Bounced, -1, -1, cue == TestWall ? 7f : cue == TestWall + 1 ? 22f : cue == TestWall + 2 ? 32f : 44f, now ); }
		else if ( cue == TestPass ) Rushes( 22f, 0.8f );
		else if ( cue == TestPass + 1 ) Rushes( 44f, 0.8f );
		else if ( cue == TestSwing ) Heard( party, Court.Swung, me, -1, 0f, now );
		else if ( cue == TestSwing + 1 ) Heard( party, Court.Missed, me, -1, 0f, now );
		else if ( cue == TestSwing + 2 ) Heard( party, Court.Swung, bot, -1, 0f, now );
		else if ( cue == TestSwing + 3 ) Heard( party, Court.Missed, bot, -1, 0f, now );
		else if ( cue == TestStruck ) Heard( party, Court.Struck, me, bot, 20f, now );
		else if ( cue == TestStruck + 1 ) { Heard( party, Court.Struck, me, bot, 20f, now ); Heard( party, Court.Gone, me, bot, 20f, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * me ); }
		else if ( cue == TestStruck + 2 ) Heard( party, Court.Struck, bot, me, 20f, now );
		else if ( cue == TestStruck + 3 ) { Heard( party, Court.Struck, bot, -1, 20f, now ); Heard( party, Court.Gone, bot, -1, 20f, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * bot ); }
		else if ( cue == TestServe ) Clips();
		else if ( cue == TestServe + 1 ) Lets();
		else if ( cue == TestNotch ) Heard( party, Court.Faster, -1, -1, 9f, now );
		else if ( cue == TestWon ) Heard( party, Court.Won, me, -1, 0f, now );
	}

	/// <summary>The balls as they are now: one let go this frame, and the air of a fast one passing close by whoever plays.</summary>
	void Watches( Party party, Court court, float now )
	{
		for ( int b = 0; b < Court.Balls; b++ )
		{
			var orb = court.Orb[b]; var its = court.OrbIs[b];
			var lies = new Vector2( orb.x, orb.y ); var way = new Vector2( orb.z, orb.w );
			bool flies = its.z > 1.5f;
			if ( flies && Hung[b] > 0.5f && Hung[b] < 1.5f ) Lets();
			Hung[b] = its.z;
			float lead = its.x * PassLead;
			bool heard = flies && its.x >= PassFrom && court.Rally[b].w < now - 1e-4f && its.w < now - 1e-4f;
			for ( int k = 0; k < party.Players; k++ )
			{
				int slot = k * Court.Balls + b;
				var off = new Vector2( party.At[k].x, party.At[k].z ) - lies;
				float was = Ahead[slot], ahead = flies ? off.x * way.x + off.y * way.y - lead : -100f, beside = abs( off.x * way.y - off.y * way.x );
				Ahead[slot] = ahead;
				bool passes = heard && party.Bot[k] == 0 && party.State[k] == Party.Alive && was > 0f && ahead <= 0f && beside > PassClear && beside < PassWide;
				if ( passes ) Rushes( its.x, clamp( 1f - (beside - PassClear) / (PassWide - PassClear), 0f, 1f ) );
			}
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var court = Scene.First<Court>();
		if ( !party.IsValid() || !party.Started || !court.IsValid() || party.Floor != Party.Court ) { Hush(); return; }
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		Crowd = max( Crowd - Thins * dt, 0f );
		Walls = max( Walls - WallThins * dt, 0f );
		int next = court.EventNext;
		if ( court.Round != Round || next < Handled )
		{
			Round = court.Round; Handled = 0; Sounded = 0; Thinned = 0; Walled = 0; Muffled = 0; Passed = 0; Within = 0; Most = 0; Second = (int)now; Crowd = 0f; Walls = 0f; Over = false; Hush();
			for ( int b = 0; b < Court.Balls; b++ ) Hung[b] = 0f;
			for ( int s = 0; s < Party.Max * Court.Balls; s++ ) Ahead[s] = -100f;
		}
		bool playing = party.Phase == Party.Play && court.Set;
		if ( TestEvery > 0f ) Rehearse( party, now );
		else
		{
			int from = max( Handled, next - Court.Events );
			for ( int e = 0; e < Court.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = court.Event[n % Court.Events]; var its = court.EventIs[n % Court.Events];
				Heard( party, (int)was.w, (int)its.x, (int)its.z, its.w, now );
			}
			if ( playing && !Over ) Watches( party, court, now );
		}
		Handled = next;
		for ( int i = 0; i < Lanes; i++ )
		{
			var lane = Lane[i]; var how = LaneIs[i]; var by = LaneBy[i];
			if ( lane.x < 0.5f || now < lane.y ) continue;
			Dry( (int)lane.w, how.x, how.y );
			Lane[i] = new Vector4( lane.x - 1f, lane.y + lane.z, lane.z * by.z, lane.w );
			LaneIs[i] = new Vector4( how.x * by.x, how.y * by.y, 0f, 0f );
		}
		if ( (int)now != Second )
		{
			Most = max( Most, Sounded - Within );
			Second = (int)now; Within = Sounded;
		}
	}
}
