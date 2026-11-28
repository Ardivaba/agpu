using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the table sounds like, heard from Cue's ledgers and never written into its rules. Everything here is a ball,
/// cloth, a rubber cushion, a wooden rail, a leather pocket or chalk, and none of it a joke. The break is two sounds as
/// it is two things: the cue driving the white, and a third of a second later, the moment the white meets the rack,
/// the crack: every hard layer at once over a low body of the table, a second clack a moment behind it and the balls
/// scattering after it; nothing on the floor is louder. Two balls that meet are a click, a step higher and louder for
/// every step they met faster, and a hard one has a lower knock under it; only so many in a second, the softest left
/// out first. A cushion is a soft dull thump, a seat's as well as a table ball's. A shot is the tip's dry knock and a
/// scuff of cloth, and the harder it was drawn the heavier the ball leaves. Under all of it the balls that roll fast
/// are a low rumble, quicker and higher the faster the fastest three go. A ball that goes down is a hollow knock in
/// the pocket and a rattle down the return that slows and dies; a table ball's is small, the one of whoever plays has
/// a low thump of the table in it, one that whoever plays sent down is answered by a click and a clunk, and a seat's
/// last is followed by a wooden clunk. A ball put back is one tock on the slate. A shot knocked away is a slip of
/// cloth and a dead tap. The pockets growing is leather stretching. Whoever plays hears their own shot being drawn:
/// chalk on the tip, soft taps that climb, and a tick when it is drawn full. The last ball down is a deep drop and a
/// slow rattle, and after it the table makes no sound. Whoever plays hears their own whole and a rival's lower, and
/// nothing is placed in the world. Rivals' shots are thinned out. No voice goes round: every sound is struck once.
/// </summary>
[Title( "Cue Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 42 )]
public sealed class CueSound : GpuComponent
{
	public const int Lanes = 5, Rattle = 0, Clunk = 2, Scatter = 3, Final = 4;
	/// <summary>How many octaves a click rises from the slowest meeting that is told to the break's speed; a rival's sound against the same one of whoever plays.</summary>
	public const float Octaves = 0.9f, Theirs = 0.7f;
	/// <summary>How many clicks are heard in a second and how many may be struck at once (SprayThrong while the rack scatters); a click at least Always hard is struck whatever; the same for the cushions and for the rivals' shots.</summary>
	public const float ClickThins = 7f, ClickThrong = 3f, SprayThrong = 7f, Always = 0.7f, BankThins = 6f, BankThrong = 2f, Thins = 3f, Throng = 2f;
	/// <summary>The first table ball met within BreakWaits seconds of the break is the rack; the scatter is heard whole for Sprays seconds after it.</summary>
	public const float BreakWaits = 1.2f, Sprays = 0.7f;
	/// <summary>The rumble: nothing while the fastest ball rolls slower than RollFrom; the speeds of the fastest three together that are the most of it; grains a second at the least and what the most adds.</summary>
	public const float RollFrom = 2f, RollFull = 45f, RollRate = 5f, RollGain = 6f;
	/// <summary>The taps a shot being drawn climbs through.</summary>
	public const float Notches = 6f;
	/// <summary>The rehearsal: seconds before its first sound, and the places at which the shots, the clicks, the table balls' clicks, the cushions, the seats potted, the table balls potted, the balls put back, the shot lost, the pockets growing, the shot drawn, the rumble and the win begin.</summary>
	public const float TestLead = 2f;
	public const int TestShot = 2, TestClick = 7, TestKnock = 13, TestBank = 15, TestSunk = 19, TestPotted = 24, TestSpotted = 26, TestLost = 28, TestWider = 29, TestDraw = 31, TestRoll = 33, TestWon = 36;
	static readonly float[] TestSpeeds = { 3f, 6f, 10f, 15f, 22f, 30f };

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off): the break (two places); whoever plays shooting a shot drawn not at all, a third, two thirds and full, and a rival shooting a full one; whoever plays meeting a seat at 3, 6, 10, 15, 22 and 30 metres a second; two table balls meeting at 6 and at 22; a cushion at 3, 10, 20 and 30; whoever plays potted by a rival, a rival potted by whoever plays, a rival potted by nobody, whoever plays potted out, a rival potted out; a table ball potted by whoever plays and by nobody; a table ball put back, whoever plays put back; the shot of whoever plays knocked away; the pockets grown (two places); a shot drawn to the full (two places); the rumble at a third, two thirds and the whole of its most; the round won.</summary>
	[Property] public float TestEvery { get; set; }
	/// <summary>For pictures: with TestEvery, none of the sounds, only what lies under them: the track.</summary>
	[Property] public bool TestBed { get; set; }
	/// <summary>For pictures: the rumble is not heard.</summary>
	[Property] public bool TestNoRoll { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Place;       // the rehearsal's place + 1
	[Local] public int Sounded;     // sounds struck this round
	[Local] public int Clicked;     // clicks heard this round
	[Local] public int Dropped;     // clicks not struck this round
	[Local] public int Thumped;     // cushions heard this round
	[Local] public int Muffled;     // cushions not struck this round
	[Local] public int Thinned;     // rivals' shots not struck this round
	[Local] public int Grains;      // grains of the rumble this round
	[Local] public int Rattled;     // returns rattled down this round
	[Local] public int Second;      // the whole second of the Clock being counted
	[Local] public int Within;      // sounds struck before it began
	[Local] public int Most;        // the most sounds struck in one second this round
	[Local] public bool Over;       // the round is won: the table is quiet
	[Local] public bool Sank;       // a seat went down this frame
	[Local] public float Clatter;   // clicks struck of late
	[Local] public float Thuds;     // cushions struck of late
	[Local] public float Crowd;     // rivals' shots struck of late
	[Local] public float Breaks;    // Clock until which the first table ball met is the rack (0: no break is on its way)
	[Local] public float Spray;     // Clock until which the rack scatters
	[Local] public float RackAt;    // the rehearsal: Clock its rack is struck (0: none)
	[Local] public float RollNext;  // Clock of the rumble's next grain
	[Local] public float Rolling;   // how much of the rumble is up, 0..1
	[Local] public float Mock;      // the rehearsal: how far its shot is drawn
	[Buffer( Party.Max )] public float[] Drew;       // how far each seat's shot was drawn a frame ago
	[Buffer( Lanes )] public Vector4[] Lane;     // a run of beats still to be struck: how many, Clock of the next, seconds between them, the sound
	[Buffer( Lanes )] public Vector4[] LaneIs;   // its volume, the next beat's pitch, how far a beat's pitch strays
	[Buffer( Lanes )] public Vector4[] LaneBy;   // what the volume, the pitch and the seconds between are multiplied by from beat to beat

	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	static bool Plays( Party party, int k ) => k >= 0 && k < party.Players && party.Bot[k] == 0;
	/// <summary>Every seat's own note.</summary>
	static float Note( int k ) => 0.95f + 0.02f * k;
	/// <summary>How hard two balls met, from the slowest meeting that is told to the break's speed, 0..1.</summary>
	public static float Quick( float speed ) => clamp( (speed - Cue.Clacks) / (Cue.BreakSpeed - Cue.Clacks), 0f, 1f );
	/// <summary>What the click of a meeting this hard is pitched by: 1 at the slowest, Octaves higher at the hardest.</summary>
	public static float Rung( float speed ) => pow( 2f, Octaves * Quick( speed ) );
	void Dry( int sound, float volume, float pitch )
	{
		if ( volume < 0.004f ) return;
		Sfx.Flat( sound, volume, pitch ); Sounded++;
	}
	/// <summary>A run of beats of one sound, the first struck at `first`, every beat's pitch straying by up to `strays` of itself.</summary>
	void Runs( int lane, int beats, float gap, int sound, float volume, float pitch, float fades, float climbs, float slows, float strays, float first )
	{
		Lane[lane] = new Vector4( beats, first, gap, sound );
		LaneIs[lane] = new Vector4( volume, pitch, strays, 0f );
		LaneBy[lane] = new Vector4( fades, climbs, slows, 0f );
	}
	void Hush()
	{
		for ( int i = 0; i < Lanes; i++ ) Lane[i] = Vector4.Zero;
	}

	/// <summary>Whether one more of the rivals' shots is struck now.</summary>
	bool Room()
	{
		if ( Crowd > Throng ) { Thinned++; return false; }
		Crowd += 1f;
		return true;
	}

	/// <summary>Two balls meeting at this many metres a second, heard at `loud` of the whole.</summary>
	void Click( float speed, float loud, float now )
	{
		float quick = Quick( speed ), hard = smoothstep( 0.4f, 0.85f, quick );
		bool spraying = now < Spray;
		if ( Clatter > (spraying ? SprayThrong : ClickThrong) && (quick < Always || Clatter > SprayThrong) ) { Dropped++; return; }
		Clatter += 1f; Clicked++;
		float up = Rung( speed ) * (1f + 0.025f * Vary( 17, now ));
		Dry( Sounds.RoofCountdown, (0.18f + 0.2f * quick) * loud, 1.5f * up );
		Dry( Sounds.SkatePop, (0.09f + 0.17f * quick) * loud, 1.25f * up );
		if ( quick > 0.2f ) Dry( Sounds.UiHover, 0.16f * quick * loud, 0.5f * up );
		Dry( Sounds.SkatePop, 0.24f * hard * loud, 0.8f * up );
		Dry( Sounds.SoccerKick, 0.17f * hard * loud, 1f );
	}

	/// <summary>A ball into a cushion at this many metres a second.</summary>
	void Thump( float speed, float now )
	{
		if ( Thuds > BankThrong ) { Muffled++; return; }
		Thuds += 1f; Thumped++;
		float quick = Quick( speed ), hard = smoothstep( 0.35f, 0.9f, quick ), sway = 1f + 0.03f * Vary( 23, now );
		Dry( Sounds.BombPlace, 0.1f + 0.2f * quick, (0.8f + 0.2f * quick) * sway );
		Dry( Sounds.SoccerTap, 0.1f + 0.2f * quick, (0.9f + 0.2f * quick) * sway );
		Dry( Sounds.PileThud, 0.16f * hard, 0.9f );
		Dry( Sounds.RoofCountdown, 0.07f * hard, 0.6f );
	}

	/// <summary>A ball shot off the tip, drawn this far (the break's is past the full), heard at `loud` of the whole.</summary>
	void Stroke( float drawn, float loud, float now )
	{
		float heavy = smoothstep( 0.55f, 1f, drawn ), sway = 1f + 0.02f * Vary( 29, now );
		Dry( Sounds.SkatePop, (0.2f + 0.22f * drawn) * loud, (0.74f - 0.1f * drawn) * sway );
		Dry( Sounds.LavaTap, (0.2f + 0.12f * drawn) * loud, 0.9f * sway );
		Dry( Sounds.BombKick, (0.1f + 0.3f * drawn) * loud, 0.98f - 0.16f * drawn );
		Dry( Sounds.TauntDab, (0.07f + 0.05f * drawn) * loud, 1.5f );
		Dry( Sounds.Thud, 0.24f * heavy * loud, 0.72f );
		Dry( Sounds.RoofCountdown, 0.22f * heavy * loud, 1.25f );
	}

	/// <summary>The white meets the rack.</summary>
	void Rack( float now )
	{
		Dry( Sounds.SoccerKick, 0.5f, 1.3f );
		Dry( Sounds.SkatePop, 0.75f, 1.7f );
		Dry( Sounds.RoofCountdown, 0.8f, 2.4f );
		Dry( Sounds.FlipperClack, 0.7f, 1.05f );
		Dry( Sounds.UiHover, 0.5f, 0.55f );
		Dry( Sounds.SkatePop, 0.44f, 0.85f );
		Runs( Clunk, 1, 0.1f, Sounds.Thud, 0.42f, 0.75f, 1f, 1f, 1f, 0f, now + 0.03f );
		Runs( Final, 1, 0.1f, Sounds.PodiumLand, 0.36f, 0.85f, 1f, 1f, 1f, 0f, now + 0.07f );
		Dry( Sounds.SoccerBoards, 0.4f, 0.65f );
		Dry( Sounds.FloorSlam, 0.26f, 0.6f );
		Runs( Scatter, 5, 0.04f, Sounds.RoofCountdown, 0.4f, 2.2f, 0.8f, 0.97f, 1.32f, 0.16f, now + 0.035f );
		Clatter = 0f;
	}

	/// <summary>A ball down a pocket: the knock in it and the rattle down the return, `loud` of the whole, `beats` long.</summary>
	void Sinks( float loud, int beats, float low, float now )
	{
		Dry( Sounds.MotoKick, 0.28f * loud, 1.1f * low );
		Dry( Sounds.TargetDrop, 0.32f * loud, 0.7f * low );
		Dry( Sounds.SoccerBoards, 0.22f * loud, 0.85f * low );
		Runs( Rattle + (Rattled & 1), beats, 0.075f, Sounds.RoofCountdown, 0.2f * loud, 0.9f * low, 0.74f, 0.95f, 1.2f, 0.05f, now + 0.1f );
		Rattled++;
	}

	/// <summary>A ball set back on its spot.</summary>
	void Tock( float loud, float pitch )
	{
		Dry( Sounds.BombPlace, 0.3f * loud, 1.15f * pitch );
		Dry( Sounds.RoofCountdown, 0.14f * loud, 0.75f * pitch );
		Dry( Sounds.LavaTap, 0.15f * loud, 0.8f * pitch );
	}

	/// <summary>The pockets a notch wider.</summary>
	void Stretch()
	{
		Dry( Sounds.IceCreak, 0.24f, 0.55f );
		Dry( Sounds.DinerGrab, 0.12f, 0.6f );
		Dry( Sounds.Thud, 0.12f, 0.5f );
	}

	/// <summary>A shot of whoever plays drawn from `was` to `drawn` in a frame.</summary>
	void Winds( float was, float drawn )
	{
		if ( drawn <= 0f ) return;
		if ( was <= 0f ) { Dry( Sounds.TauntDab, 0.1f, 1.9f ); return; }
		if ( drawn >= 1f && was < 1f )
		{
			Dry( Sounds.UiHover, 0.22f, 0.8f );
			Dry( Sounds.RoofCountdown, 0.09f, 2.2f );
			return;
		}
		if ( (int)(drawn * Notches) > (int)(was * Notches) && drawn < 1f ) Dry( Sounds.LavaTap, 0.07f + 0.06f * drawn, 1f + drawn );
	}

	/// <summary>The rumble of balls rolling, `much` of its most: its next grain when it is due.</summary>
	void Rumbles( float much, float now )
	{
		Rolling = much;
		if ( much <= 0f || now < RollNext || TestNoRoll ) return;
		float sway = Vary( 41, now );
		RollNext = now + (1f + 0.25f * sway) / (RollRate + RollGain * much);
		Grains++;
		Dry( Sounds.SoccerTap, 0.05f + 0.15f * much, (0.75f + 0.45f * much) * (1f + 0.08f * Vary( 43, now )) );
		if ( (Grains & 1) == 0 ) Dry( Sounds.LavaStep, 0.04f + 0.08f * much, 0.6f + 0.3f * much );
	}

	/// <summary>An event of the ring: `other` and `much` are what the ring's EventIs holds in z and w.</summary>
	void Heard( Party party, int what, int seat, int other, float much, float now )
	{
		bool mine = Plays( party, seat ), did = Plays( party, other );
		float loud = mine ? 1f : Theirs, note = Note( seat ) + 0.01f * Vary( seat + 3, now );
		if ( Over ) return;
		if ( what == Cue.Broke ) { Stroke( 1.25f, 1f, now ); Breaks = now + BreakWaits; }
		else if ( what == Cue.Knock && now < Breaks ) { Breaks = 0f; Spray = now + Sprays; Rack( now ); }
		else if ( what == Cue.Knock || what == Cue.Clack ) Click( much, mine || did || now < Spray ? 1f : Theirs, now );
		else if ( what == Cue.Bank ) Thump( much, now );
		else if ( what == Cue.Wider ) Stretch();
		else if ( what == Cue.Potted )
		{
			Sinks( mine ? 0.55f : 0.4f, 3, 1.25f, now );
			if ( mine ) Dry( Sounds.RoofCountdown, 0.2f, 1.1f );
		}
		else if ( what == Cue.Spotted ) Tock( seat < 0 ? 0.8f : loud, seat < 0 ? 1f : 0.9f * note );
		else if ( seat < 0 || seat >= Party.Max ) return;
		else if ( what == Cue.Shot )
		{
			if ( mine || Room() ) Stroke( much, loud, now );
		}
		else if ( what == Cue.Sunk )
		{
			Sank = true;
			Sinks( mine ? 0.85f : loud, 5, mine ? 0.9f : note, now );
			if ( mine ) Dry( Sounds.Thud, 0.18f, 0.6f );
			if ( did )
			{
				Dry( Sounds.RoofCountdown, 0.3f, 1.2f );
				Dry( Sounds.FlipperClack, 0.22f, 0.8f );
				Dry( Sounds.Thud, 0.25f, 0.85f );
				Runs( Clunk, 1, 0.1f, Sounds.BombPlace, 0.42f, 0.7f, 1f, 1f, 1f, 0f, now + 0.14f );
			}
		}
		else if ( what == Cue.Gone ) Runs( Final, 1, 0.1f, Sounds.SoccerBoards, 0.28f * loud, 0.55f, 1f, 1f, 1f, 0f, now + 0.4f );
		else if ( what == Cue.Lost )
		{
			if ( !mine && !Room() ) return;
			Dry( Sounds.TauntDab, 0.25f * loud, 1.3f );
			Dry( Sounds.Dash, 0.14f * loud, 1.4f );
			Dry( Sounds.LavaTap, 0.15f * loud, 0.6f );
		}
		else if ( what == Cue.Won )
		{
			Hush();
			if ( !Sank )
			{
				Dry( Sounds.MotoKick, 0.26f, 0.8f );
				Dry( Sounds.TargetDrop, 0.3f, 0.6f );
			}
			Dry( Sounds.Thud, 0.16f, 0.55f );
			Dry( Sounds.SoccerBoards, 0.2f, 0.55f );
			Runs( Rattle, 6, 0.11f, Sounds.RoofCountdown, 0.24f, 0.7f, 0.72f, 0.94f, 1.25f, 0.04f, now + 0.12f );
			Over = true; Rolling = 0f;
		}
	}

	void Rehearse( Party party, float now )
	{
		float every = max( TestEvery, 0.1f ), secs = party.Since - TestLead;
		if ( party.Since < TestLead || TestBed ) return;
		int cue = (int)floor( secs / every );
		if ( RackAt > 0f && now >= RackAt ) { RackAt = 0f; Heard( party, Cue.Knock, -1, -1, 28f, now ); }
		if ( cue >= TestDraw && cue < TestDraw + 2 )
		{
			float drawn = clamp( (secs - TestDraw * every) / Cue.DrawSeconds, 0.001f, 1f );
			Winds( Mock, drawn ); Mock = drawn;
		}
		else Mock = 0f;
		if ( cue >= TestRoll && cue < TestRoll + 3 ) Rumbles( (cue - TestRoll + 1) / 3f, now );
		else Rolling = 0f;
		bool struck = cue != Place - 1;
		Place = cue + 1;
		if ( !struck ) return;
		int me = 0, bot = 1;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else bot = k; }
		Clatter = 0f; Thuds = 0f; Crowd = 0f;
		if ( cue == 0 ) { Heard( party, Cue.Broke, -1, -1, Cue.BreakSpeed, now ); RackAt = now + 0.33f; }
		else if ( cue >= TestShot && cue < TestShot + 4 ) Heard( party, Cue.Shot, me, -1, (cue - TestShot) / 3f, now );
		else if ( cue == TestShot + 4 ) Heard( party, Cue.Shot, bot, -1, 1f, now );
		else if ( cue >= TestClick && cue < TestKnock ) Heard( party, Cue.Clack, me, bot, TestSpeeds[cue - TestClick], now );
		else if ( cue == TestKnock ) Heard( party, Cue.Knock, -1, -1, 6f, now );
		else if ( cue == TestKnock + 1 ) Heard( party, Cue.Knock, -1, -1, 22f, now );
		else if ( cue >= TestBank && cue < TestSunk ) Heard( party, Cue.Bank, -1, -1, cue == TestBank ? 3f : cue == TestBank + 1 ? 10f : cue == TestBank + 2 ? 20f : 30f, now );
		else if ( cue == TestSunk ) Heard( party, Cue.Sunk, me, bot, 2f, now );
		else if ( cue == TestSunk + 1 ) Heard( party, Cue.Sunk, bot, me, 2f, now );
		else if ( cue == TestSunk + 2 ) Heard( party, Cue.Sunk, bot, -1, 2f, now );
		else if ( cue == TestSunk + 3 ) { Heard( party, Cue.Sunk, me, bot, 0f, now ); Heard( party, Cue.Gone, me, bot, 0f, now ); }
		else if ( cue == TestSunk + 4 ) { Heard( party, Cue.Sunk, bot, -1, 0f, now ); Heard( party, Cue.Gone, bot, -1, 0f, now ); }
		else if ( cue == TestPotted ) Heard( party, Cue.Potted, me, 0, 8f, now );
		else if ( cue == TestPotted + 1 ) Heard( party, Cue.Potted, -1, 0, 8f, now );
		else if ( cue == TestSpotted ) Heard( party, Cue.Spotted, -1, -1, 0f, now );
		else if ( cue == TestSpotted + 1 ) Heard( party, Cue.Spotted, me, -1, 2f, now );
		else if ( cue == TestLost ) Heard( party, Cue.Lost, me, bot, 0.6f, now );
		else if ( cue == TestWider ) Heard( party, Cue.Wider, -1, -1, 2f, now );
		else if ( cue == TestWon ) { Sank = false; Heard( party, Cue.Won, me, -1, 0f, now ); }
	}

	/// <summary>The table as it is now: the shot whoever plays is drawing, and how fast the fastest three balls roll.</summary>
	void Watches( Party party, Cue table, float now )
	{
		float first = 0f, second = 0f, third = 0f;
		for ( int k = 0; k < party.Players; k++ )
		{
			bool on = party.State[k] == Party.Alive && !table.Away( k );
			var go = new Vector2( party.Go[k].x, party.Go[k].z );
			float drawn = on ? table.Hand[k].x : 0f;
			if ( party.Bot[k] == 0 ) Winds( Drew[k], drawn );
			Drew[k] = drawn;
			if ( !on ) continue;
			float fast = length( go );
			if ( fast > first ) { third = second; second = first; first = fast; }
			else if ( fast > second ) { third = second; second = fast; }
			else if ( fast > third ) third = fast;
		}
		for ( int b = 0; b < Cue.Balls; b++ )
		{
			if ( table.OrbIs[b].x < 0.5f ) continue;
			float fast = length( new Vector2( table.Orb[b].z, table.Orb[b].w ) );
			if ( fast > first ) { third = second; second = first; first = fast; }
			else if ( fast > second ) { third = second; second = fast; }
			else if ( fast > third ) third = fast;
		}
		Rumbles( first < RollFrom ? 0f : clamp( (first + second + third) / RollFull, 0f, 1f ), now );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var table = Scene.First<Cue>();
		if ( !party.IsValid() || !party.Started || !table.IsValid() || party.Floor != Party.Cue ) { Hush(); return; }
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		Clatter = max( Clatter - ClickThins * dt, 0f );
		Thuds = max( Thuds - BankThins * dt, 0f );
		Crowd = max( Crowd - Thins * dt, 0f );
		int next = table.EventNext;
		if ( table.Round != Round || next < Handled )
		{
			Round = table.Round; Handled = 0; Sounded = 0; Clicked = 0; Dropped = 0; Thumped = 0; Muffled = 0; Thinned = 0; Grains = 0; Rattled = 0; Within = 0; Most = 0; Second = (int)now;
			Clatter = 0f; Thuds = 0f; Crowd = 0f; Breaks = 0f; Spray = 0f; RackAt = 0f; RollNext = 0f; Rolling = 0f; Mock = 0f; Over = false; Hush();
			for ( int k = 0; k < Party.Max; k++ ) Drew[k] = 0f;
		}
		bool playing = party.Phase == Party.Play && table.Set;
		Sank = false;
		if ( TestEvery > 0f ) Rehearse( party, now );
		else
		{
			int from = max( Handled, next - Cue.Events );
			for ( int e = 0; e < Cue.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = table.Event[n % Cue.Events]; var its = table.EventIs[n % Cue.Events];
				Heard( party, (int)was.w, (int)its.x, (int)its.z, its.w, now );
			}
			if ( playing && !Over ) Watches( party, table, now );
			else Rolling = 0f;
		}
		Handled = next;
		for ( int i = 0; i < Lanes; i++ )
		{
			var lane = Lane[i]; var how = LaneIs[i]; var by = LaneBy[i];
			if ( lane.x < 0.5f || now < lane.y ) continue;
			Dry( (int)lane.w, how.x, how.y * (1f + how.z * Vary( 51 + i, now )) );
			Lane[i] = new Vector4( lane.x - 1f, lane.y + lane.z, lane.z * by.z, lane.w );
			LaneIs[i] = new Vector4( how.x * by.x, how.y * by.y, how.z, 0f );
		}
		if ( (int)now != Second )
		{
			Most = max( Most, Sounded - Within );
			Second = (int)now; Within = Sounded;
		}
	}
}
