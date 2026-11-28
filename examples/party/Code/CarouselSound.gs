using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the carousel sounds like, heard from Carousel's ledgers and never written into its rules. Everything here is
/// timber, steel, rubber, air or a body, and none of it a joke. Under the deck a wooden pawl knocks over a ratchet,
/// once for every tooth of the deck's turn, with a hollow steel clank for every fourth: so the faster the deck goes
/// round the quicker it knocks, and it knocks a step higher after every notch. A notch is a lever thrown, a motor's
/// whine rising into its relay, steel plates locking and the pawl racing over a run of teeth: the deck has just been
/// made faster. A new arm is a hook latching and a winch at the arm itself, a bar's higher than a gate's, and a dry
/// clack there the moment it can touch anyone. A gate's gap unlatches and whirs where it is going and clicks home
/// when it is there. A jump is a sole leaving the boards and cloth, a landing a hollow thump of the deck: whole for
/// whoever plays, small in the world for a rival, and only so many of a rival's in a second. A seat squashed is a
/// meaty hit, a padded thump and the spring of the one who bounces off it. A bar that takes a seat is a padded steel
/// tube ringing, a rubber thump and a body hit; a gate is sheet metal rattling and a hollow panel; both throw the
/// body off with a rush of air, harder the faster the deck: whole and with a deep hit for whoever plays. Going over
/// the rim is a scuff, a gritty slide and the air of a long fall. An arm that comes up on whoever plays is heard a
/// moment before it is there: a short rush of air, higher the faster it closes, a wider one for a gate. The last one
/// on is a deep hit of the stage and the brake locking, and the pawl knocks slower and lower as the deck runs down to a stand. No voice goes round:
/// every sound is struck once.
/// </summary>
[Title( "Carousel Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 40 )]
public sealed class CarouselSound : GpuComponent
{
	public const int Lanes = 1, Gear = 0, Spoke = 4;
	/// <summary>Metres from the camera within which a sound in the world is whole (Sfx.Carries); the radians of the deck's turn between two knocks of the pawl; what the pawl's pitch is at the start, what a notch and the deck's whole gain in speed add to it; how loud it is at the start and what the gain adds.</summary>
	public const float Whole = Sfx.Carries * 0.05f * Isl.Inch, Tooth = 6.2831855f / 20f, PawlPitch = 0.72f, NotchPitch = 0.07f, SpinPitch = 0.12f, PawlLoud = 0.18f, PawlGain = 0.12f;
	/// <summary>How many of the rivals' jumps and landings together are heard in a second and how many may be struck at once; the seconds before an arm reaches whoever plays that its air is heard, and the metres a second it closes at for the highest and loudest.</summary>
	public const float Thins = 4f, Throng = 2f, AirLead = 0.16f, ClosesFull = 20f;
	/// <summary>The rehearsal: seconds before its first sound, and the places at which a bar comes, a gate comes, a gap moves, and the round is won.</summary>
	public const float TestLead = 2f;
	public const int TestCame = 13, TestGate = 15, TestMoved = 17, TestWon = 23;

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off): whoever plays jumping, landing, a rival jumping, landing, whoever plays squashed, a rival squashed by whoever plays, a rival squashed by a rival, whoever plays taken by a bar, a rival taken by a bar, whoever plays taken by a gate, a rival taken by a gate, whoever plays over the rim, a rival over the rim, a bar coming and being able to touch (two places), a gate the same (two places), a gap moving and coming home (two places), a notch (two places), a bar's air, a gate's air, the round won.</summary>
	[Property] public float TestEvery { get; set; }
	/// <summary>For pictures: with TestEvery, none of the sounds, only what lies under them: the track.</summary>
	[Property] public bool TestBed { get; set; }
	/// <summary>For pictures: the pawl is not heard.</summary>
	[Property] public bool TestNoPawl { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Cue;         // the rehearsal's place + 1
	[Local] public int Teeth;       // teeth of the deck's turn the pawl has knocked over
	[Local] public int Knocks;      // knocks of the pawl this round
	[Local] public int Sounded;     // sounds struck this round, the pawl's too
	[Local] public int Thinned;     // rivals' jumps and landings not struck this round
	[Local] public float Away;      // what a rival's sound is raised by, for how far off the camera stands
	[Local] public float Crowd;     // rivals' jumps and landings struck of late
	[Local] public float Before;    // Carousel.Elapsed a frame ago
	[Buffer( Carousel.Arms )] public float[] Slides;               // 1 while a gate's gap is on its way
	[Buffer( Party.Max * Carousel.Arms )] public float[] Side;     // how far to the side of each arm each seat stood a frame ago
	[Buffer( Lanes )] public Vector4[] Lane;     // a run of beats still to be struck: how many, Clock of the next, seconds between them, the sound
	[Buffer( Lanes )] public Vector4[] LaneIs;   // its volume, the next beat's pitch
	[Buffer( Lanes )] public Vector4[] LaneBy;   // what the volume, the pitch and the seconds between are multiplied by from beat to beat

	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	static bool Plays( Party party, int k ) => k >= 0 && k < party.Players && party.Bot[k] == 0;
	/// <summary>Every seat's own note.</summary>
	static float Note( int k ) => 0.94f + 0.025f * k;
	/// <summary>How far the deck is from its first speed to its last, 0..1.</summary>
	static float Quick( float speed ) => clamp( (speed - Carousel.SpinFirst) / (Carousel.SpinMost - Carousel.SpinFirst), 0f, 1f );
	Vector3 World( Party party, Vector2 at ) => new Vector3( at.x, party.Ground + 1f, at.y );
	void Dry( int sound, float volume, float pitch ) { Sfx.Flat( sound, volume, pitch ); Sounded++; }
	void There( Party party, int sound, Vector2 at, float volume, float pitch ) { Sfx.At( sound, World( party, at ), volume * Away, pitch ); Sounded++; }
	/// <summary>A sound heard whole and dry (`mine`) or in the world and lower (`theirs`), as loud however far off the camera stands.</summary>
	void Says( Party party, bool whole, int sound, Vector2 at, float mine, float theirs, float pitch )
	{
		if ( whole ) Dry( sound, mine, pitch );
		else There( party, sound, at, theirs, pitch );
	}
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

	/// <summary>What the pawl's knock is pitched by, after this many notches and at this speed of the deck.</summary>
	static float PawlAt( int notches, float speed ) => PawlPitch + NotchPitch * min( notches, 7 ) + SpinPitch * Quick( speed );

	/// <summary>The pawl under the deck: a knock for every tooth the deck has turned past, a steel clank with every fourth.</summary>
	void Ratchets( Carousel carousel, float now )
	{
		int teeth = (int)(carousel.Turn / Tooth);
		if ( teeth == Teeth ) return;
		Teeth = teeth;
		if ( TestNoPawl ) return;
		Knocks++;
		float quick = Quick( carousel.Speed ), pitch = PawlAt( carousel.Notches, carousel.Speed ) * (0.8f + 0.2f * clamp( carousel.Speed / Carousel.SpinFirst, 0f, 1f )) * (1f + 0.015f * Vary( 61, now ));
		Dry( Sounds.RoofCountdown, PawlLoud + PawlGain * quick, pitch );
		if ( teeth % Spoke == 0 ) Dry( Sounds.RaisedStep, 0.1f + 0.08f * quick, 0.62f * pitch );
	}

	/// <summary>The deck made faster, turning at `speed` from now.</summary>
	void Shifts( int notches, float speed, float now )
	{
		float pitch = PawlAt( notches, speed );
		Dry( Sounds.FlipperClack, 0.52f, 0.62f );
		Dry( Sounds.Morph, 0.36f, 0.95f );
		Dry( Sounds.PowerSurge, 0.32f, 1.4f + 0.06f * min( notches, 7 ) );
		Dry( Sounds.FloorSlam, 0.2f, 0.6f );
		Runs( Gear, 7, 0.085f, Sounds.RoofCountdown, 0.42f, pitch * 0.9f, 0.95f, 1.06f, 0.9f, now + 0.1f );
	}

	/// <summary>Arm i of this kind has come into sight: a hook and a winch where it stands.</summary>
	void Comes( Party party, int kind, Vector2 at )
	{
		float low = kind == Carousel.Gate ? 0.78f : 1f;
		There( party, Sounds.HookClunk, at, 0.55f, 0.95f * low );
		There( party, Sounds.KartRescue, at, 0.3f, 1.35f * low );
		if ( kind == Carousel.Gate ) There( party, Sounds.RackBump, at, 0.2f, 0.7f );
	}

	/// <summary>An arm of this kind can touch from now.</summary>
	void Locks( Party party, int kind, Vector2 at )
	{
		float low = kind == Carousel.Gate ? 0.78f : 1f;
		There( party, Sounds.FlipperClack, at, 0.5f, 0.85f * low );
		There( party, Sounds.BombPlace, at, 0.35f, 0.8f * low );
	}

	/// <summary>A gate's gap has come home.</summary>
	void Homes( Party party, Vector2 at )
	{
		There( party, Sounds.TargetDrop, at, 0.6f, 0.8f );
		There( party, Sounds.Tick, at, 0.45f, 0.7f );
	}

	/// <summary>An arm of this kind about to reach whoever plays, closing at this many metres a second: its air.</summary>
	void Passes( int kind, float closes )
	{
		float hard = clamp( closes / ClosesFull, 0f, 1f );
		if ( kind == Carousel.Gate )
		{
			Dry( Sounds.LavaAir, 0.2f + 0.14f * hard, 1.35f + 0.5f * hard );
			Dry( Sounds.LavaAir, 0.14f + 0.1f * hard, 1.8f + 0.6f * hard );
		}
		else Dry( Sounds.LavaAir, 0.3f + 0.24f * hard, 1.9f + 0.9f * hard );
	}

	/// <summary>Whether one more of the rivals' jumps or landings is struck now.</summary>
	bool Room()
	{
		if ( Crowd > Throng ) { Thinned++; return false; }
		Crowd += 1f;
		return true;
	}

	/// <summary>An event of the ring: `arm`, `other` and `much` are what the ring's EventIs holds in y, z and w; `kind`: the arm's.</summary>
	void Heard( Party party, int what, int seat, int kind, int other, float much, Vector2 at, int notches, float speed, float now )
	{
		bool mine = Plays( party, seat ), did = Plays( party, other );
		float note = Note( seat ) + 0.01f * Vary( seat + 3, now ), quick = Quick( speed );
		if ( what == Carousel.Faster ) Shifts( notches, much, now );
		else if ( what == Carousel.Came ) Comes( party, kind, at );
		else if ( what == Carousel.Moved )
		{
			There( party, Sounds.HatchDrop, at, 0.32f, 1.3f );
			There( party, Sounds.KartRescue, at, 0.28f, 1.7f );
		}
		else if ( seat < 0 || seat >= Party.Max ) return;
		else if ( what == Carousel.Jumped )
		{
			if ( mine )
			{
				Dry( Sounds.LavaStep, 0.35f, 1.15f + 0.05f * Vary( 11, now ) );
				Dry( Sounds.TauntDab, 0.2f, 1.5f );
			}
			else if ( Room() ) There( party, Sounds.LavaStep, at, 0.12f, 1.05f * note );
		}
		else if ( what == Carousel.Landed )
		{
			if ( mine )
			{
				Dry( Sounds.TileLand, 0.4f, 0.85f + 0.04f * Vary( 13, now ) );
				Dry( Sounds.Land, 0.25f, 0.9f );
			}
			else if ( Room() ) There( party, Sounds.TileLand, at, 0.15f, 0.95f * note );
		}
		else if ( what == Carousel.Stomped )
		{
			bool whole = mine || did;
			Says( party, whole, Sounds.Hit, at, 0.4f, 0.35f, (mine ? 0.72f : 0.82f) * note );
			Says( party, whole, Sounds.DinerBun, at, 0.4f, 0.3f, 0.85f * note );
			Says( party, whole, Sounds.SoccerBounce, at, 0.35f, 0.22f, 1.1f * Note( other ) );
			if ( whole ) Dry( Sounds.Thud, 0.3f, 0.7f );
			if ( mine ) Dry( Sounds.KartWall, 0.22f, 0.8f );
		}
		else if ( what == Carousel.Struck )
		{
			if ( kind == Carousel.Gate )
			{
				Says( party, mine, Sounds.RackBump, at, 0.5f + 0.1f * quick, 0.47f + 0.1f * quick, (0.72f - 0.1f * quick) * note );
				Says( party, mine, Sounds.MotoKick, at, 0.38f, 0.32f, 0.7f * note );
			}
			else
			{
				Says( party, mine, Sounds.SoccerPost, at, 0.42f + 0.1f * quick, 0.43f + 0.1f * quick, (0.58f - 0.1f * quick) * note );
				Says( party, mine, Sounds.KartWall, at, 0.38f, 0.32f, 0.85f * note );
			}
			Says( party, mine, Sounds.Hit, at, 0.4f + 0.1f * quick, 0.34f + 0.1f * quick, (0.75f - 0.1f * quick) * note );
			Says( party, mine, Sounds.LavaAir, at, 0.3f, 0.3f, mine ? 0.75f : 0.9f * note );
			if ( mine ) Dry( Sounds.FloorSlam, 0.2f, 0.6f );
			else Says( party, false, Sounds.Dash, at, 0f, 0.3f, 0.65f * note );
			if ( did && !mine ) Dry( Sounds.Thud, 0.4f, 0.8f );
		}
		else if ( what == Carousel.Fell )
		{
			Says( party, mine, Sounds.Dash, at, 0.42f, 0.34f, 0.72f * (mine ? 1f : note) );
			Says( party, mine, Sounds.MotoSkid, at, 0.3f, 0.22f, 1.45f );
			Says( party, mine, Sounds.LavaAir, at, 0.32f, 0.34f, mine ? 0.6f : 0.75f * note );
			if ( mine ) Dry( Sounds.FloorSlam, 0.17f, 0.6f );
			if ( did && !mine ) Dry( Sounds.Thud, 0.4f, 0.8f );
		}
		else if ( what == Carousel.Won )
		{
			Hush();
			Dry( Sounds.PodiumLand, 0.65f, 0.75f );
			Dry( Sounds.Morph, 0.4f, 0.6f );
		}
	}

	void Rehearse( Party party, Carousel carousel, float now )
	{
		float every = max( TestEvery, 0.1f ), secs = party.Since - TestLead;
		if ( party.Since < TestLead || TestBed ) return;
		int cue = (int)floor( secs / every );
		bool struck = cue != Cue - 1;
		Cue = cue + 1;
		if ( !struck ) return;
		int me = 0, bot = 1;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else bot = k; }
		int next = (bot + 1) % party.Players == me ? (bot + 2) % party.Players : (bot + 1) % party.Players;
		var mine = Carousel.SpawnAt( me ); var theirs = Carousel.SpawnAt( bot );
		int notches = carousel.Notches; float speed = carousel.Speed;
		if ( cue == 0 ) Heard( party, Carousel.Jumped, me, 0, -1, 0f, mine, notches, speed, now );
		else if ( cue == 1 ) Heard( party, Carousel.Landed, me, 0, -1, 0f, mine, notches, speed, now );
		else if ( cue == 2 ) Heard( party, Carousel.Jumped, bot, 0, -1, 0f, theirs, notches, speed, now );
		else if ( cue == 3 ) Heard( party, Carousel.Landed, bot, 0, -1, 0f, theirs, notches, speed, now );
		else if ( cue == 4 ) Heard( party, Carousel.Stomped, me, 0, bot, 0f, mine, notches, speed, now );
		else if ( cue == 5 ) Heard( party, Carousel.Stomped, bot, 0, me, 0f, theirs, notches, speed, now );
		else if ( cue == 6 ) Heard( party, Carousel.Stomped, bot, 0, next, 0f, theirs, notches, speed, now );
		else if ( cue == 7 ) { Heard( party, Carousel.Struck, me, Carousel.Bar, -1, speed, mine, notches, speed, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * me ); }
		else if ( cue == 8 ) { Heard( party, Carousel.Struck, bot, Carousel.Bar, -1, speed, theirs, notches, speed, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * bot ); }
		else if ( cue == 9 ) { Heard( party, Carousel.Struck, me, Carousel.Gate, -1, speed, mine, notches, speed, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * me ); }
		else if ( cue == 10 ) { Heard( party, Carousel.Struck, bot, Carousel.Gate, -1, speed, theirs, notches, speed, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * bot ); }
		else if ( cue == 11 ) { Heard( party, Carousel.Fell, me, 0, -1, speed, mine, notches, speed, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * me ); }
		else if ( cue == 12 ) { Heard( party, Carousel.Fell, bot, 0, -1, speed, theirs, notches, speed, now ); Sfx.Flat( Sounds.PlacedOut, 0.7f, 0.92f + 0.04f * bot ); }
		else if ( cue == TestCame ) Comes( party, Carousel.Bar, theirs );
		else if ( cue == TestCame + 1 ) Locks( party, Carousel.Bar, theirs );
		else if ( cue == TestGate ) Comes( party, Carousel.Gate, theirs );
		else if ( cue == TestGate + 1 ) Locks( party, Carousel.Gate, theirs );
		else if ( cue == TestMoved ) Heard( party, Carousel.Moved, -1, Carousel.Gate, -1, 4f, theirs, notches, speed, now );
		else if ( cue == TestMoved + 1 ) Homes( party, theirs );
		else if ( cue == TestMoved + 2 ) Heard( party, Carousel.Faster, -1, 0, -1, speed, Vector2.Zero, notches + 1, speed, now );
		else if ( cue == TestMoved + 4 ) Passes( Carousel.Bar, 12f );
		else if ( cue == TestMoved + 5 ) Passes( Carousel.Gate, 12f );
		else if ( cue == TestWon ) Heard( party, Carousel.Won, me, 0, -1, 0f, mine, notches, speed, now );
	}

	/// <summary>The arms as they are now: one that can touch from this frame on, a gap come home, and the air of one about to reach whoever plays.</summary>
	void Watches( Party party, Carousel carousel, float dt )
	{
		for ( int i = 0; i < Carousel.Arms; i++ )
		{
			var arm = carousel.Arm[i]; var gap = carousel.Gap[i];
			int kind = (int)arm.z;
			bool comes = arm.z > 0.5f, solid = comes && carousel.Elapsed >= arm.w, slides = comes && kind == Carousel.Gate && abs( gap.y - gap.x ) > 0.02f;
			var way = new Vector2( sin( arm.x ), cos( arm.x ) );
			if ( comes && Before < arm.w && solid ) Locks( party, kind, way * (Carousel.Radius * 0.6f) );
			if ( Slides[i] > 0.5f && !slides && comes ) Homes( party, way * gap.x );
			Slides[i] = slides ? 1f : 0f;
			for ( int k = 0; k < party.Players; k++ )
			{
				int slot = k * Carousel.Arms + i;
				float was = Side[slot], beside = comes ? carousel.Beside( i, new Vector2( party.At[k].x, party.At[k].z ) ) : 100f;
				Side[slot] = beside;
				if ( !solid || party.Bot[k] != 0 || party.State[k] != Party.Alive || abs( was ) > 50f || abs( beside ) > 50f || was * beside <= 0f ) continue;
				float closes = (abs( was ) - abs( beside )) / max( dt, 1e-3f ), reach = closes * AirLead + (kind == Carousel.Bar ? Carousel.BarNear : Carousel.Thick + Carousel.Body);
				if ( closes > 2f && abs( beside ) < reach && abs( was ) >= reach ) Passes( kind, closes );
			}
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var carousel = Scene.First<Carousel>();
		if ( !party.IsValid() || !party.Started || !carousel.IsValid() || party.Floor != Party.Carousel ) { Hush(); return; }
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		var camera = Scene.First<PartyCamera>();
		Away = camera.IsValid() ? clamp( camera.Distance / Whole, 1f, 6f ) : 3f;
		Crowd = max( Crowd - Thins * dt, 0f );
		int next = carousel.EventNext;
		if ( carousel.Round != Round || next < Handled )
		{
			Round = carousel.Round; Handled = 0; Knocks = 0; Sounded = 0; Thinned = 0; Crowd = 0f; Before = carousel.Elapsed; Hush();
			Teeth = (int)(carousel.Turn / Tooth);
			for ( int i = 0; i < Carousel.Arms; i++ ) Slides[i] = 0f;
			for ( int s = 0; s < Party.Max * Carousel.Arms; s++ ) Side[s] = 100f;
		}
		bool playing = party.Phase == Party.Play && carousel.Set && carousel.Winner < 0, turning = carousel.Set && (playing || carousel.Winner >= 0);
		if ( TestEvery > 0f ) Rehearse( party, carousel, now );
		else
		{
			int from = max( Handled, next - Carousel.Events );
			for ( int e = 0; e < Carousel.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = carousel.Event[n % Carousel.Events]; var its = carousel.EventIs[n % Carousel.Events];
				int arm = (int)its.y, kind = arm >= 0 && arm < Carousel.Arms ? (int)carousel.Arm[arm].z : 0;
				Heard( party, (int)was.w, (int)its.x, kind, (int)its.z, its.w, new Vector2( was.x, was.y ), carousel.Notches, carousel.Speed, now );
			}
			if ( playing ) Watches( party, carousel, dt );
		}
		Handled = next;
		Before = carousel.Elapsed;
		if ( turning && !TestBed ) Ratchets( carousel, now );
		else Teeth = (int)(carousel.Turn / Tooth);
		for ( int i = 0; i < Lanes; i++ )
		{
			var lane = Lane[i]; var how = LaneIs[i]; var by = LaneBy[i];
			if ( lane.x < 0.5f || now < lane.y ) continue;
			Dry( (int)lane.w, how.x, how.y );
			Lane[i] = new Vector4( lane.x - 1f, lane.y + lane.z, lane.z * by.z, lane.w );
			LaneIs[i] = new Vector4( how.x * by.x, how.y * by.y, 0f, 0f );
		}
	}
}
