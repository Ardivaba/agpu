/// <summary>
/// The base of every room's show (Code/Rooms/*.gs): a component on the room's GameObject, next to its Room. The base
/// keeps the show asleep while no one is near, so nine heavy rooms never run at once: override the hooks below instead of
/// OnFixedUpdate / OnUpdate, and start every draw, OnAudio and OnPhysicsStep with `if ( !Awake ) return ...;`.
/// See ROOMS.md for the rules (budgets, story hooks, testing a room on its own).
/// </summary>
public abstract class RoomShow : GpuComponent
{
	public const float Half = Room.Half, Pitch = Room.Pitch;

	/// <summary>The room is awake: a visitor is inside or at one of its open hatches. Gate everything on it.</summary>
	/// <summary>0 asleep .. 1 awake (eased: rises in 0.4 s, falls in 1 s). Fade the show in and out with it.</summary>
	[State] public float Wake;
	/// <summary>A visitor is inside the room (not just at its door).</summary>
	/// <summary>Seconds since the room woke (0 while asleep) and since the first visitor came in (0 while empty).</summary>
	[State] public float AwakeFor, OccupiedFor;
	/// <summary>This machine's camera is inside the room (0..1, eased): gate screen effects on it.</summary>
	[Local] public float Seen;

	// ---- story events (ROOMS.md, "Events for the narrator"): counts every machine agrees on, and when each last happened
	public const int Events = 8;
	public const int EvWoke = 0, EvEntered = 1, EvExited = 2, EvIdle = 3, EvA = 4, EvB = 5, EvC = 6, EvD = 7;
	/// <summary>EvD is "solved" in every room (PUZZLES.md 0): Solve() raises it.</summary>
	public const int EvSolved = 7;

	// ---- the puzzle (PUZZLES.md 0): the next hatch stays shut until Solve(); deaths, the reset, what the narrator reads
	/// <summary>The puzzle is solved (Solve, or the debug N); mirrored from the Room every tick.</summary>
	/// <summary>Deaths in this room: ever, and since the visitor last came in (the narrator's hint ladder reads DeathsHere).</summary>
	[State] public int Deaths;
	/// <summary>What killed him last: the room's own code (KillVisitor's cause; per room, PUZZLES.md).</summary>
	/// <summary>0..1: how far through the puzzle he is (the narrator, a HUD).</summary>
	[State] public float Progress;
	/// <summary>How many times the room has shown its danger's tell (the narrator's first-time lines: Tell()).</summary>
	/// <summary>The room's one secondary story beat happened (Moment(); the narrator reads it: PUZZLES.md, the narrator's list).</summary>
	// ---- being stuck (PUZZLE_RESEARCH.md, "the stuck/fast system"): the stall clock and the hint ladder
	/// <summary>The hint tier reached in this visit: -1 none yet, 0 nudge (the room brightens its tell), 1 oblique, 2 direct (the room points), 3 the skip offer. One tier at a time, at most one every 20 s.</summary>
	/// <summary>Seconds without progress (Progress rising): alive, out of the safe spot, deaths don't reset it.</summary>
	/// <summary>Deaths in a row with the same DeathCause.</summary>
	/// <summary>The room was skipped (Room.Skip: the narrator's offer): solved, but not clean (ASSISTED).</summary>
	/// <summary>Solved under par (the next room's early hints wait twice as long), and Clean: under par, no deaths, no hint past the nudge.</summary>
	/// <summary>Seconds he spent in the room before it was solved (the lab report).</summary>
	[State] public float SolveTime;
	/// <summary>Packed: x Progress at the last progress, y when the last hint tier rose, z the hint timers' scale (2 after a fast room), w deaths counted up to this time.</summary>
	[State] Vector4 Stall = new Vector4( 0, -100, 1, -100 );

	// ---- packed (a show has at most 64 fields, comp.h COMP_MAX_FIELDS, and every show carries these): the flags, the
	// counters and the times behind the read-only properties below
	/// <summary>Flags: 1 Awake, 2 Occupied, 4 Solved, 8 Skipped, 16 Fast, 32 Clean, 64 Asked.</summary>
	[State] int Bits;
	/// <summary>Counters: 0 DeathsHere, 1 DeathCause, 2 Tells, 3 Moments, 4 HintTier + 1, 5 SameCause.</summary>
	[State, Size( 8 )] int[] Tally;
	/// <summary>Times: x SolvedAt, y the last revive seen, z StallTime, w Quiet.</summary>
	[State] Vector4 Times = new Vector4( -100, -100, 0, 0 );
	/// <summary>The narrator's mood, mirrored from the Room: x Duck, y Warmth.</summary>
	[State] Vector3 Mood;
	/// <summary>Pacing (PACING.md 6.1): x EngagedAt, y Strain, z a hush's start, w its end.</summary>
	[State] Vector4 Pacing = new Vector4( -100, 0, -100, -100 );
	/// <summary>Pacing, more: x the eased Bed, y the breather's end, z the hush's level, w since when Peril has been under 0.1.</summary>
	[State] Vector4 PaceKeep = new Vector4( 0.35f, -100, 0.1f, 0 );

	// ---- pacing (PACING.md 6.1)
	public const int PaceArrive = 0, PaceBuild = 1, PacePeak = 2, PaceHold = 3, PaceExhale = 4, PaceDead = 5;
	/// <summary>The room's pacing phase: 0 Arrive (safe spot, not engaged), 1 Build, 2 Peak (Peril > 0.6), 3 Hold (1.8 s after the solve), 4 Exhale (solved), 5 Dead (the visitor is dead in here).</summary>
	public int Pace => Tally[6];
	/// <summary>His first step out of the safe spot in this life (-100: not yet; reset on a revive). Start hazard clocks here.</summary>
	public float EngagedAt => Pacing.x;
	public bool Engaged => Pacing.x > -50;
	/// <summary>The bed gain for the room's loops (0..1, eased over about 1 s): Arrive 0.35, Build BuildBed, Peak 1, Hold 0.25, Exhale and Dead 0.2; x0.15 while the narrator is Intimate; the hush's level during a Hush. Multiply every Seg2D bed by it.</summary>
	public float Bed => PaceKeep.x;
	/// <summary>The bed in Build (per room).</summary>
	protected virtual float BuildBed => 0.6f;
	/// <summary>Leaky integral of Peril (tau 20 s). Above 8, one 6 s breather (CanEscalate false), at most every 60 s, only after a death in this visit.</summary>
	public float Strain => Pacing.y;
	/// <summary>False during a breather: hold the next escalation back.</summary>
	public bool CanEscalate => Time.Now >= PaceKeep.y;
	/// <summary>A rest: solved, or every living visitor in the safe spot, or Peril under 0.1 for 5 s. The narrator's barks wait for it.</summary>
	public bool Rest => Solved || Time.Now - PaceKeep.w > 5 || AllSafe();
	/// <summary>The narrator is Intimate (Room.SetIntimate): beds x0.15, non-essential one-shots x0.6.</summary>
	public bool Intimate => Mood.z > 0.5f;
	/// <summary>Solve()'s chime volume (0: the room plays its own reward instead).</summary>
	protected virtual float SolveVolume => 0.9f;
	/// <summary>0..1: the room silences everything (room 9's blackout): the shell's hum and the beds scale by 1 - Silence.</summary>
	public virtual float Silence => 0;

	/// <summary>A scheduled silence: the bed sits at `level` from `from` to `to` (Time.Now). Seg2D beds change per 2 s segment: schedule at least 2 s ahead.</summary>
	protected void Hush( float from, float to, float level = 0.1f )
	{
		Pacing.z = from;
		Pacing.w = to;
		PaceKeep.z = level;
	}

	bool AllSafe()
	{
		bool any = false;
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Living && v.InRoom == Room.Number ) { any = true; if ( !InSafeSpot( v ) ) return false; }
		return any;
	}

	/// <summary>The pacing phase, the bed, the strain and its breather, the engage; a Pace change is logged (a user event: the playthrough's beat log).</summary>
	void Pacer()
	{
		float dt = Time.Delta;
		var room = Room;
		bool dead = false;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Alive || v.InRoom != room.Number ) continue;
			if ( v.Dead ) dead = true;
			else if ( !Engaged && Occupied && !InSafeSpot( v ) ) Pacing.x = Time.Now;   // his first step out: the room engages
		}
		int pace = dead ? PaceDead : Solved ? (Time.Now - SolvedAt < 1.8f ? PaceHold : PaceExhale) : Peril > 0.6f ? PacePeak : Engaged ? PaceBuild : PaceArrive;
		if ( pace != Tally[6] && Occupied ) Glsl.sgEmit( 1024u + 61u, (uint)room.Number, (uint)pace, (uint)(Peril * 1000), new Vector4( Peril, PaceKeep.x, Strain, Time.Now ) );
		Tally[6] = pace;
		float bed = pace == PaceArrive ? 0.35f : pace == PaceBuild ? BuildBed : pace == PacePeak ? 1 : pace == PaceHold ? 0.25f : pace == PaceDead ? 0.05f : 0.2f;   // dead: near silence
		if ( Intimate ) bed *= 0.15f;
		bed *= 1 - Silence;
		if ( Time.Now >= Pacing.z && Time.Now < Pacing.w ) bed = PaceKeep.z;
		PaceKeep.x = PaceKeep.x.LerpTo( bed, 1 - MathF.Exp( -3 * dt ) );
		// the strain, and one 6 s breather when it runs high (after a death in this visit, at most every 60 s)
		Pacing.y += (Peril - Pacing.y / 20) * dt;
		if ( Pacing.y > 8 && DeathsHere > 0 && Time.Now - PaceKeep.y > 54 ) PaceKeep.y = Time.Now + 6;
		if ( Peril >= 0.1f ) PaceKeep.w = Time.Now;
	}

	/// <summary>The room is awake: a visitor is inside or at one of its open hatches. Gate everything on it.</summary>
	public bool Awake => (Bits & 1) != 0;
	/// <summary>A visitor is inside the room (not just at its door).</summary>
	public bool Occupied => (Bits & 2) != 0;
	/// <summary>The puzzle is solved (Solve, or the debug N).</summary>
	public bool Solved => (Bits & 4) != 0;
	/// <summary>The room was skipped (Room.Skip: the narrator's offer): solved, but ASSISTED.</summary>
	public bool Skipped => (Bits & 8) != 0;
	/// <summary>Solved under par (the next room's early hints wait twice as long).</summary>
	public bool Fast => (Bits & 16) != 0;
	/// <summary>Under par, no deaths, no hint past the nudge, not skipped.</summary>
	public bool Clean => (Bits & 32) != 0;
	/// <summary>The narrator has asked its question here (room 9's handshake).</summary>
	public bool Asked => (Bits & 64) != 0;
	public float SolvedAt => Times.x;
	/// <summary>Deaths since the visitor last came in (the narrator's hint ladder).</summary>
	public int DeathsHere => Tally[0];
	/// <summary>What killed him last: the room's own code.</summary>
	public int DeathCause => Tally[1];
	/// <summary>How many times the room has shown its danger's tell (Tell()).</summary>
	public int Tells => Tally[2];
	/// <summary>The room's secondary story beat happened (Moment()).</summary>
	public int Moments => Tally[3];
	/// <summary>The hint tier reached in this visit: -1 none, 0 nudge, 1 oblique, 2 direct, 3 the skip offer.</summary>
	public int HintTier => Tally[4] - 1;
	/// <summary>Deaths in a row with the same DeathCause.</summary>
	public int SameCause => Tally[5];
	/// <summary>Seconds without progress (alive, out of the safe spot).</summary>
	public float StallTime => Times.z;
	/// <summary>Seconds the visitors inside have stood still (EvIdle every 15 s of it).</summary>
	public float Quiet => Times.w;
	/// <summary>0..1: the narrator is speaking; multiply loud audio by (1 - 0.5 * Duck).</summary>
	public float Duck => Mood.x;
	/// <summary>0..1: how warm the narrator is.</summary>
	public float Warmth => Mood.y;

	void SetBit( int bit, bool on ) => Bits = on ? Bits | bit : Bits & ~bit;

	/// <summary>Par times per room (s): a first-timer who reads the room solves it in about this.</summary>
	public static readonly float[] Pars = { 20, 35, 25, 30, 45, 25, 40, 45, 70 };
	/// <summary>The hint ladder: seconds stalled (scaled by the room's par, floors 15/30/60/120) or deaths in this visit, whichever first.</summary>
	static readonly float[] StallFloor = { 15, 30, 60, 120 };
	static readonly float[] StallBase = { 30, 60, 120, 240 };
	static readonly int[] DeathTier = { 1, 2, 4, 6 };
	/// <summary>How many times event k happened in this room (0-3 the base's, 4-7 the show's own: ROOMS.md).</summary>
	[State, Size( 8 )] public int[] EventCount;
	/// <summary>When event k last happened (Time.Now).</summary>
	[State, Size( 8 )] public float[] EventAt;
	/// <summary>Seconds the visitors inside have stood still (EvIdle every 15 s of it).</summary>
	/// <summary>
	/// 0..1: how close the room is to killing a visitor right now (0 when safe). The show sets it every tick; the base
	/// zeroes it while asleep. The narrator's near-miss: Peril above 0.8, then below 0.3 within 4 s.
	/// </summary>
	[State] public float Peril;

	// ---- the narrator's mood, mirrored from the Room every tick (Room.SetMood / SetAsked)
	/// <summary>0..1: the narrator is speaking; multiply loud audio (and music) by (1 - 0.5 * Duck) in OnAudio.</summary>
	/// <summary>0..1: how warm the narrator is; the shell already warms the room's glow by up to 10%.</summary>
	/// <summary>The narrator has asked its question here (room 9's handshake).</summary>
	[State, Size( 6 )] float[] HatchWish;

	/// <summary>The shell this show lives in.</summary>
	public Room Room => GetComponent<Room>();
	/// <summary>The centre of the room's floor.</summary>
	public Vector3 Floor => WorldPosition + new Vector3( 0, 0, -Half );
	/// <summary>p in room axes (the room's centre is 0; walls at ±Half).</summary>
	public Vector3 Local( Vector3 p ) => p - WorldPosition;
	/// <summary>p is inside the room's walls.</summary>
	public bool Inside( Vector3 p )
	{
		var l = (p - WorldPosition).Abs();
		return MathF.Max( MathF.Max( l.x, l.y ), l.z ) < Half;
	}

	/// <summary>Hypercube is native only (no web tier): always false, kept so older show code compiles.</summary>
	public static bool Web => false;

	/// <summary>
	/// Open the hatch in face f to `open` (0 shut .. 1 open; passable above 0.98): any face, the floor (4) and the ceiling
	/// (5) included. It slides there at the shell's pace. Sent to the Room only when it changes; shut again on sleep.
	/// </summary>
	protected void OpenHatch( int face, float open )
	{
		if ( face < 0 || face >= 6 || MathF.Abs( HatchWish[face] - open ) < 0.001f ) return;
		HatchWish[face] = open;
		Room.SetHatch( face, open );
	}

	protected override void OnFixedUpdate()
	{
		var room = Room;
		bool was = Awake, wasIn = Occupied;
		Wake = room.Wake;
		SetBit( 1, room.Awake || Wake > 0 );        // keep running while it fades out
		SetBit( 2, room.Occupants > 0 );
		Mood = new Vector3( room.Duck, room.Warmth, room.Intimate ? 1 : 0 );
		SetBit( 64, room.Asked );
		AwakeFor = Awake ? AwakeFor + Time.Delta : 0;
		OccupiedFor = Occupied ? OccupiedFor + Time.Delta : 0;
		if ( Awake && !was ) { Raise( EvWoke ); OnWake(); }
		if ( Occupied && !wasIn ) { Raise( EvEntered ); Arrived(); OnEnter(); }
		// the puzzle: solved by the show or by the debug N (Room.ForceSolve); a visitor revived in here resets it
		SetBit( 8, Skipped || room.Skipped );
		if ( room.Solved && !Solved ) { SetBit( 4, true ); Times.x = Time.Now; Raise( EvSolved ); Judge(); }
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Alive && v.InRoom == room.Number && v.RespawnedAt > Times.y + 0.01f )
			{
				Times.y = v.RespawnedAt;
				Pacing.x = -100;   // the room waits for his next step out of the safe spot
				if ( Occupied && Awake ) OnReset();   // a revive here (Arrived records the stamp he came in with)
			}
		if ( !Occupied && wasIn ) { Raise( EvExited ); OnExit(); }
		if ( !Awake && was )
		{
			OnSleep();
			Peril = 0;
			for ( int f = 0; f < 6; f++ ) OpenHatch( f, 0 );
		}
		bool still = Occupied;
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Alive && Inside( v.Centre ) && v.Velocity.WithZ( 0 ).Length > 20 ) still = false;
		Times.w = still ? Times.w + Time.Delta : 0;
		if ( Times.w > 15 ) { Times.w = 0; Raise( EvIdle ); }
		if ( Awake ) OnShowTick();
		Stuck();
		Pacer();
	}

	/// <summary>A new visit (the first visitor came in, alive): the visit's counters start over.</summary>
	void Arrived()
	{
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Alive && v.Dead && v.InRoom == Room.Number ) return;   // a death inside: not a new visit
		Tally[0] = 0;   // DeathsHere
		Tally[5] = 0;   // SameCause
		Times.z = 0;    // StallTime
		Tally[4] = 0;   // HintTier -1
		Pacing.x = -100;
		Stall = new Vector4( Progress, -100, 1, Stall.w );
		// the respawn stamp he came in with: only a later one is a revive in here
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Alive && v.RespawnedAt > Times.y ) Times.y = v.RespawnedAt;
		// a fast solve in the room before: this room's early hints wait twice as long
		foreach ( var show in Scene.All<RoomShow>() )
			if ( show.Room.Number == Room.Number - 1 && show.Fast ) Stall.z = 2;
	}

	/// <summary>The stall clock, the hint ladder, Fast/Clean, and counting the visitor's own deaths here (a fall: FallCause).</summary>
	void Stuck()
	{
		var room = Room;
		bool alive = false, stalled = false;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Alive || v.InRoom != room.Number ) continue;
			// a death the room didn't count itself (KillVisitor): his own fall into the room's pit or gap
			if ( v.Dead && v.DiedAt > Stall.w + 0.01f ) { Stall.w = v.DiedAt; CountDeath( FallCause ); }
			if ( v.Living ) { alive = true; stalled = stalled || !InSafeSpot( v ); }
		}
		if ( Solved || !Occupied ) return;
		if ( Progress > Stall.x + 0.001f ) { Stall.x = Progress; Times.z = 0; }
		else if ( alive && stalled ) Times.z += Time.Delta;
		// one tier at a time, at most one every 20 s; the early tiers wait longer after a fast room
		int next = HintTier + 1;
		if ( next > 3 || Time.Now - Stall.y < 20 ) return;
		float par = Pars[Math.Clamp( room.Number, 1, 9 ) - 1];
		float wait = MathF.Max( StallFloor[next], StallBase[next] * par / 30 ) * (next < 2 ? Stall.z : 1);
		if ( StallTime >= wait || DeathsHere >= DeathTier[next] )
		{
			Tally[4] = next + 1;
			Stall.y = Time.Now;
			OnNudge( next );
		}
	}

	void CountDeath( int cause )
	{
		Deaths++;
		Tally[0]++;
		Tally[5] = cause == Tally[1] && Tally[0] > 1 ? Tally[5] + 1 : 1;
		Tally[1] = cause;
	}

	/// <summary>The DeathCause of a death the room didn't cause itself (he fell into its pit or gap): override per room.</summary>
	protected virtual int FallCause => 0;

	/// <summary>
	/// The visitor is in the room's safe spot: the mouth of the hatch he came in by (within 80 in of its wall, 70 in either
	/// side of the hatch). No hazard should reach him there, the stall clock doesn't run, and the hints wait for him there.
	/// </summary>
	public bool InSafeSpot( Visitor v )
	{
		var room = Room;
		var back = room.Prev >= 0 ? Room.Faces[room.Prev] : Room.Faces[Math.Max( room.Next, 0 )] * -1;
		var l = v.Feet - WorldPosition;
		float depth = Half - l.Dot( back );
		var side = (l - back * l.Dot( back )).WithZ( 0 );
		return depth < 80 && side.Length < 70;
	}

	/// <summary>The hint ladder rose to `tier` (0 nudge: brighten the tell; 2 direct: point at the answer). Called once per tier.</summary>
	protected virtual void OnNudge( int tier ) { }

	protected override void OnUpdate()
	{
		Seen = Seen.LerpTo( Inside( Camera.Main.WorldPosition ) ? 1 : 0, 1 - MathF.Exp( -4 * Time.Delta ) );
		if ( Awake ) OnShowFrame();
	}

	/// <summary>Count story event k (EvA..EvD are the show's own; ROOMS.md lists what each room's mean).</summary>
	protected void Raise( int k )
	{
		EventCount[k]++;
		EventAt[k] = Time.Now;
	}

	/// <summary>
	/// The show's own solids, for the visitor (a pull hook he calls in his collision, after the walls, every tick): where a
	/// sphere at p (radius r) has to be to stay out of them. Return p when it touches nothing. Read-only (it runs on the
	/// visitor's thread): corridors, door frames, a fractal's SDF.
	/// </summary>
	public virtual Vector3 Solid( Vector3 p, float r ) => p;

	/// <summary>
	/// The show's portals, for the visitor (a pull hook he calls right after moving, before colliding): if his eye went
	/// from `from` to `to` through a portal this tick, the rigid map that carries him through, as (x, y, z) = a move and
	/// w = a yaw in degrees: p' = Rotation.FromYaw( w ) * p + xyz (world). Vector4.Zero = no portal crossed. Read-only.
	/// </summary>
	public virtual Vector4 Warp( Vector3 from, Vector3 to ) => Vector4.Zero;

	/// <summary>
	/// An outside force on the visitor at p, as an acceleration (in/s²), added after gravity every tick while the room is
	/// awake and he is in it (a pull hook: read-only). A black hole's pull, a wind, a current.
	/// </summary>
	public virtual Vector3 Pull( Vector3 p ) => Vector3.Zero;

	/// <summary>Solve the puzzle: the next hatch unlocks (Room.SetSolved), EvD (EvSolved) is raised. Once only.</summary>
	protected void Solve()
	{
		if ( Solved ) return;
		SetBit( 4, true );
		Times.x = Time.Now;
		Progress = 1;
		Raise( EvSolved );
		Judge();
		Room.SetSolved( true );
		Glsl.sgEmit( 1024u + 62u, (uint)Room.Number, 0u, 0u, new Vector4( Time.Now, 0, 0, 0 ) );   // the solve, for playthrough --check (any SolveVolume)
		if ( SolveVolume > 0 ) Sfx.Play2D( Sfx.Solved, (uint)Room.Number, SolveVolume );
	}

	/// <summary>
	/// The puzzle kills him: a ragdoll thrown by `impulse` (kg in/s; Visitor.Mass = 80), the room's `cause` code
	/// (DeathCause), Deaths and DeathsHere counted. He comes back at the room's arrival spot DeadTime later, and the show
	/// gets OnReset(). Only a living visitor is killed.
	/// </summary>
	protected void KillVisitor( Visitor v, Vector3 impulse, int cause )
	{
		if ( !v.Living || Solved ) return;   // a solved room never kills (PACING.md 3)
		CountDeath( cause );
		Stall.w = Time.Now + 0.5f;   // the Kill message lands next tick: don't count it again as a fall
		v.Kill( impulse );
	}

	/// <summary>At the solve: Fast (under par) and Clean (under par, no deaths, no hint past the nudge, not skipped).</summary>
	void Judge()
	{
		float par = Pars[Math.Clamp( Room.Number, 1, 9 ) - 1];
		SolveTime = OccupiedFor;
		SetBit( 16, !Skipped && OccupiedFor <= par );
		SetBit( 32, Fast && Tally[0] == 0 && HintTier <= 0 );
	}

	/// <summary>The room showed its danger's tell (for the narrator's first-time lines).</summary>
	protected void Tell() => Tally[2]++;

	/// <summary>The room's secondary story beat (one per room: the narrator's line for it).</summary>
	protected void Moment() => Tally[3]++;

	/// <summary>The visitor came back to life in this room (after a death here, or sent here): put the puzzle back to its start.</summary>
	protected virtual void OnReset() { }

	/// <summary>The room woke (a visitor came near): set the show up.</summary>
	protected virtual void OnWake() { }
	/// <summary>The room fell asleep (everyone left, and Wake reached 0): park the show; it costs nothing from now on.</summary>
	protected virtual void OnSleep() { }
	/// <summary>The first visitor came in.</summary>
	protected virtual void OnEnter() { }
	/// <summary>The last visitor left.</summary>
	protected virtual void OnExit() { }
	/// <summary>Every tick while awake (gameplay: Time.Delta is the tick).</summary>
	protected virtual void OnShowTick() { }
	/// <summary>Every frame while awake (cameras, views, lights: Time.Delta is the frame).</summary>
	protected virtual void OnShowFrame() { }
}
