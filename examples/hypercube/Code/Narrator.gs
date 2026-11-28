using static Sandbox.Gpu.Glsl;

/// <summary>
/// The voice on the intercom: "Observation", who is really June (STORY.md). She reacts to what Terry does in each room.
/// Her lines are rules matched against the rooms' story events (RoomShow.EventCount, ROOMS.md "Events for the
/// narrator"), the visitor's state and the room's peril. Specific lines come before generic fallbacks, each line plays
/// once, a reactive line that can't play within 2.5 s is dropped rather than played late, barks only go into silence,
/// and nothing ever overlaps (STORY_RESEARCH.md P20-P25).
///
/// Closeness: Interest grows with what Terry does (surviving a room +1, a near-miss +1, doing what she asked +1, a hidden
/// achievement +1.5). Tier 0 Specimen .. 4 Personal follows it, clamped by a floor and a cap per room, and every step up
/// plays a chime and warms the screen (STORY.md §2).
///
/// The narrator follows the host's visitor (slot 0) and runs on the tick, so its state is [State]. The line table is
/// generated: Code/NarratorLines.gs (Voice) and Code/NarratorSubtitles.gs (the subtitles: their tables, and the components
/// NarratorSubtitles0-2 that draw them).
/// </summary>
[Title( "Narrator" ), Category( "Hypercube" ), Icon( "record_voice_over" )]
public sealed class Narrator : GpuComponent
{
	[Property, Range( 0, 2 )] public float Volume { get; set; } = 1;
	[Property] public bool ShowSubtitles { get; set; } = true;
	/// <summary>Seconds of silence a bark (an idle line) waits for.</summary>
	[Property, Range( 0, 30 )] public float BarkQuiet { get; set; } = 6;

	// ---- what other components read (STORY.md §6) ----
	/// <summary>SG-ASK has played: room 9's horizon may now be punched open (sent on as Room.SetAsked).</summary>
	[State] public bool Asked;
	/// <summary>0..1 while she speaks (eased), and her closeness (tier / 4, plus a pulse on a tier-up): sent to every
	/// room as Room.SetMood (the room's audio ducks by 1 - 0.5 * Duck, its light warms with Warmth).</summary>
	[State] public float Duck, Warmth;
	[State] float SentDuck = -1, SentWarmth = -1;
	/// <summary>A line is playing.</summary>
	[State] public bool Speaking;
	/// <summary>Closeness tier 0 Specimen .. 4 Personal (STORY.md §2).</summary>
	[State] public int Tier;
	[State] public float Interest;
	/// <summary>The line playing (or the last one), and when it started and ends.</summary>
	[State] public int Line = -1;
	[State] public float LineAt = -100, LineEnd = -100;

	// ---- playback ----
	[State, Size( 8 )] uint[] Played;               // a bit per line (Voice.Count <= 256), set once it has played (or been queued, for spine lines)
	[State, Size( 8 )] int[] Queue;                 // spine lines, in order
	[State] int Queued;
	[State] int Fresh = -1;                         // a reactive line waiting for a gap
	[State] float FreshAt;
	[State] float TierUpAt = -100;
	/// <summary>Nobody speaks before this (PACING.md: the held breath after a solve, the dark in room 9).</summary>
	[State] float HoldUntil;

	// ---- what she has seen ----
	[State, Size( 8 )] int[] Seen;                  // the current room's EventCount, last tick
	[State, Size( 8 )] int[] AtEntry;               // and when the visitor came in
	[State] bool Rebase;                            // just arrived: take the new room's counts without reacting
	[State] bool Started;
	[State] int Here, Deepest;                      // the room the visitor is in, the furthest reached
	[State] float HereAt;                           // when they came in
	[State] float Still;                            // seconds standing still
	[State] float RespawnSeen;
	[State] int Ask = -1;                           // a question waiting for a jump (R-ASK, FR-ASK), and when its window opened
	[State] float AskOpen;
	[State] float WaitFrom = -1;                    // SH-WAIT: when the wait began
	[State] int Barks;                              // barks in this room
	[State] float Peril, PerilHighAt = -100;        // the room's peril now, when it was last above 0.8
	[State] bool PerilHigh, WentUnder;
	[State] float AskedAt = -1;
	[State] bool Finale;
	[State] int SeenDeaths, SeenTells, SeenMoments;  // the current room's puzzle counters, last tick
	[State] bool SeenSolved, SameSaid, AnyQuick;
	[State] int SeenHint;
	[State] int PendDie = -1, PendSame = -1, PendHint = -1;  // death, same-cause and hint lines waiting for him to be up and safe
	[State] float DeathAt = -100;                   // the last puzzle death (the revive that follows isn't voiced again)
	[State] bool Rest;                              // the room the visitor is in is resting (RoomShow.Rest): barks may play
	/// <summary>The line the unfold cut, when it started and when it was cut (its subtitle fades out: NarratorSubtitles).</summary>
	[State] public int CutLine = -1;
	[State] public float CutLineAt, CutAt = -100;

	/// <summary>June's voice has its own sound channel: a new line cuts the one playing (60 ms fade; the unfold's SG-OPEN).</summary>
	const int VoiceChannel = 1;

	static readonly int[] Floor = { 0, 0, 1, 2, 2, 3, 3, 4, 4 };
	static readonly int[] Cap = { 0, 1, 1, 2, 3, 3, 4, 4, 4 };

	protected override void OnFixedUpdate()
	{
		float now = Time.Now, dt = Time.Delta;
		Visitor v = null;
		foreach ( var x in Scene.All<Visitor>() )
			if ( x.Slot == 0 ) v = x;
		if ( !v.IsValid() ) return;

		if ( !Started )
		{
			Started = true; Rebase = true;
			RespawnSeen = v.RespawnedAt;
			Here = v.InRoom; Deepest = Here; HereAt = now;
		}

		// the visitor
		var flat = v.Velocity - v.Up * v.Velocity.Dot( v.Up );
		Still = flat.Length < 8 ? Still + dt : 0;
		if ( v.InRoom != 0 && v.InRoom != Here ) Arrive( v.InRoom, now );
		if ( v.RespawnedAt != RespawnSeen )
		{
			// a revive after a real death (a teleport or the guide also stamps RespawnedAt); a puzzle death was voiced when it happened
			bool died = v.DiedAt > RespawnSeen && v.RespawnedAt - v.DiedAt < 5;
			RespawnSeen = v.RespawnedAt;
			if ( died && now - DeathAt > 4 ) Died();
		}
		if ( v.Autopilot ) Say( Voice.G_AUTO );
		if ( v.ReportShown && Finale ) Say( Voice.G_REPORT );   // she signs the lab report (after the finale; an F12 peek earlier stays silent)

		// the room's story events: react to every count that moved
		float peril = 0;
		bool safe = false;
		Rest = true;
		foreach ( var show in Scene.All<RoomShow>() )
		{
			int n = show.Room.Number;
			if ( n != Here ) continue;
			peril = show.Peril;
			safe = show.InSafeSpot( v );
			Rest = show.Rest;
			if ( Rebase ) { SeenDeaths = show.DeathsHere; SeenTells = show.Tells; SeenMoments = show.Moments; SeenSolved = show.Solved; SeenHint = show.HintTier; }
			for ( int k = 0; k < 8; k++ )
			{
				int c = show.EventCount[k];
				if ( Rebase ) { Seen[k] = c; AtEntry[k] = c; continue; }
				if ( c != Seen[k] ) { Seen[k] = c; Event( n, k, c - AtEntry[k] ); }
			}
			Rebase = false;
			// the puzzle (PUZZLES.md §0): deaths in this visit, the first danger tell, the room's secondary beat, progress
			if ( show.Solved && !SeenSolved ) { SeenSolved = true; Solved( n, show.Skipped, show.Clean ); }   // Clean: under par, no deaths, no hint above the nudge (the research's fast solve)
			if ( show.HintTier > SeenHint ) { SeenHint = show.HintTier; HintAt( n, SeenHint ); }
			if ( show.SameCause >= 3 && !SameSaid ) { SameSaid = true; PendSame = Tier <= 2 ? Voice.G_SAME0 : Voice.G_SAME3; }
			if ( n == 8 && show.Progress >= 0.32f ) Say( Voice.IN_PIANO );          // the confession, one line per round
			if ( n == 8 && show.Progress >= 0.65f ) Say( Voice.IN_CONFESS );
			if ( n == 3 && show.Progress >= 0.75f && !show.Solved ) SayLater( Voice.S_PLATE );   // the plate three-quarters lit
			if ( show.DeathsHere > SeenDeaths ) { SeenDeaths = show.DeathsHere; DeathAt = now; PuzzleDeath( n, SeenDeaths, show.DeathCause ); }
			if ( show.DeathsHere < SeenDeaths ) SeenDeaths = show.DeathsHere;
			if ( show.Tells > SeenTells ) { SeenTells = show.Tells; SayNext( TellLine[n - 1] ); }
			if ( show.Moments > SeenMoments ) { SeenMoments = show.Moments; SayNext( MomentLine[n - 1] ); }
			if ( n == 1 && show.Progress >= 0.19f ) SayLater( Voice.C_EAT1 );
			if ( n == 1 && show.Progress >= 0.59f ) SayLater( Voice.C_FEED_3 );
		}
		if ( Players.Input( v.Slot ).KeyPressed( Keys.F ) ) Say( Voice.G_SPECT );
		if ( Still > 60 ) { Say( Voice.G_IDLE2 ); Say( Voice.G_IDLE4 ); }

		// the room's peril, and near-misses (above 0.8, then below 0.3 within 4 s)
		Peril = Here == 1 ? MathF.Max( peril, CellDanger() ) : peril;
		if ( Peril > 0.8f ) { PerilHigh = true; PerilHighAt = now; }
		bool nearMiss = false;
		if ( PerilHigh && Peril < 0.3f ) { PerilHigh = false; nearMiss = now - PerilHighAt < 4 && v.Living && now - v.DiedAt > 4; }   // a death isn't a near-miss
		if ( v.Dead ) PerilHigh = false;

		Rules( v, now - HereAt, nearMiss );
		// death, same-cause and hint lines: 2 s after the respawn (never over the ragdoll), out of danger or from the safe spot
		if ( (PendDie >= 0 || PendSame >= 0 || PendHint >= 0) && v.Living && now - v.RespawnedAt > 2 && (peril < 0.5f || safe) )
		{
			SayNext( PendHint ); SayNext( PendSame ); SayNext( PendDie );   // each to the front: the death line first, then same cause, then the hint
			PendDie = -1; PendSame = -1; PendHint = -1;
		}

		// closeness
		float t = Interest;
		int want = t >= 9 ? 4 : t >= 6.5f ? 3 : t >= 4 ? 2 : t >= 2 ? 1 : 0;
		if ( Here >= 1 ) want = MathX.Clamp( want, Floor[Here - 1], Cap[Here - 1] );
		if ( want > Tier ) { Tier = want; Cue(); }
		Warmth = Tier * 0.25f + 0.5f * MathF.Exp( -(now - TierUpAt) );

		// playback: one line at a time; a fresh reactive line first, then the spine
		if ( Fresh >= 0 && now - FreshAt > 2.5f ) Fresh = -1;
		// an answer or first waiting at the front of the queue (SayNext) goes before a fresh reaction; then fresh, then the spine
		bool answer = Queued > 0 && (Voice.Priority[Queue[0]] == 2 || IsSolveLine( Queue[0] ));   // a solve line waits for no reaction
		int next = answer ? Queue[0] : Fresh >= 0 ? Fresh : Queued > 0 ? Queue[0] : -1;
		// room 9's lines never play anywhere else (a teleport, a walk back): dropped
		if ( next >= 0 && Here != 9 && NinthOnly( next ) )
		{
			if ( !answer && next == Fresh ) Fresh = -1;
			else { for ( int i = 1; i < Queued; i++ ) Queue[i - 1] = Queue[i]; Queued--; }
			next = -1;
		}
		// silent at the peak (PACING.md 6.2): while the room's Peril is over 0.6 only warnings, first tells and the spine play
		if ( next >= 0 && peril > 0.6f && Hushed( next ) ) next = !answer && next == Fresh && Queued > 0 && !Hushed( Queue[0] ) ? Queue[0] : -1;
		if ( next >= 0 && now >= LineEnd + Gap( next ) && now >= HoldUntil )
		{
			if ( !answer && next == Fresh ) Fresh = -1;
			else { for ( int i = 1; i < Queued; i++ ) Queue[i - 1] = Queue[i]; Queued--; }
			Play( next, now );
		}
		Speaking = now < LineEnd;
		// her intimate lines hush the rooms (PACING.md 6.1: beds x0.15, one-shots x0.6) for their length
		bool close = Speaking && IsIntimate( Line );
		foreach ( var r in Scene.All<Room>() ) if ( r.Intimate != close ) r.SetIntimate( close );
		Duck = Duck.LerpTo( Speaking ? 1 : 0, 1 - MathF.Exp( -(Speaking ? 12 : 3) * dt ) );
		if ( MathF.Abs( Duck - SentDuck ) > 0.03f || MathF.Abs( Warmth - SentWarmth ) > 0.02f )
		{
			SentDuck = Duck; SentWarmth = Warmth;
			foreach ( var r in Scene.All<Room>() ) r.SetMood( Duck, MathF.Min( Warmth, 1 ) );
		}
	}

	// ---- the rules ----------------------------------------------------------------------------------------------

	/// <summary>Count since entering this room of event k in room n.</summary>
	int Ev( int n, int k ) => n == Here ? Seen[k] - AtEntry[k] : 0;

	/// <summary>A room's event count changed (count is since the visitor came into the room).</summary>
	void Event( int n, int k, int count )
	{
		if ( n != Here ) return;
		if ( k == RoomShow.EvSolved ) return;   // the solve is read from show.Solved (a room still on its old EvD can't fake one)
		if ( n == 1 )
		{
			if ( k == RoomShow.EvA ) { if ( count >= 12 ) Say( Voice.C_PUNCH12 ); else if ( count >= 6 ) Say( Voice.C_PUNCH6 ); else Say( Voice.C_PUNCH1 ); }
			if ( k == RoomShow.EvB ) { if ( count >= 3 ) Say( Voice.C_MGMT ); else Say( Voice.C_BANG1 ); }
		}
		if ( n == 2 && k == RoomShow.EvA ) Say( Voice.F_FLOAT1 );
		if ( n == 2 && k == RoomShow.EvB ) SayNext( Voice.F_RISE );   // the pour came back after the chest-height stop (turn 1)
		if ( n == 3 && k == RoomShow.EvB ) Settled();   // raised in the tick of its Solve(): S-STILL after the held breath, then S-NAME
		if ( n == 4 && k == RoomShow.EvA ) { if ( count >= 3 ) Say( Voice.R_SAME ); else Say( Voice.R_HOLD1 ); }
		if ( n == 4 && k == RoomShow.EvB ) Say( Voice.R_SAME );
		if ( n == 4 && k == RoomShow.EvC ) { Interest += 1; Say( Voice.R_ME ); }       // survived by rewinding: he can undo things, she can't
		if ( n == 5 && k == RoomShow.EvA ) { if ( count >= 3 ) Say( Voice.SH_BLAST3 ); else Say( Voice.SH_BLAST1 ); }
		if ( n == 6 && (k == RoomShow.EvA || k == RoomShow.EvC) ) Say( Voice.I_SELF );   // the window, or down the endless corridor
		if ( n == 6 && k == RoomShow.EvB ) { if ( count >= 4 ) Say( Voice.I_PORTAL4 ); else Say( Voice.I_PORTAL1 ); }
		if ( n == 7 && k == RoomShow.EvC ) SayLater( Voice.FR_ON );                        // first stood on the fractal: after I-EXIT and the entry lines, never dropped
		if ( n == 7 && k == RoomShow.EvB ) Say( Voice.FR_FALL );
		if ( n == 8 && k == RoomShow.EvA ) Say( Voice.IN_NOTE1 );
		if ( n == 9 && k == RoomShow.EvA && Ev( 9, RoomShow.EvB ) == 0 ) Say( Voice.SG_PULL );
		if ( n == 9 && k == RoomShow.EvB && Asked && count == 1 ) Say( Voice.SG_HIT1 );
		if ( n == 9 && k == RoomShow.EvC && Asked && !Finale ) Opened();
	}

	/// <summary>Every tick: the timed and state rules of the room the visitor is in.</summary>
	void Rules( Visitor v, float t, bool nearMiss )
	{
		float now = Time.Now;
		var input = Players.Input( v.Slot );

		// a question (jump for yes): the window opens when the question ends
		if ( Ask >= 0 && now > AskOpen )
		{
			bool yes = v.StandingJumpAt > AskOpen - 0.5f;   // a standing jump on safe ground (Visitor): running or falling is no answer
			if ( yes || now > AskOpen + 8 )
			{
				if ( Ask == Voice.R_ASK ) SayNext( yes ? Voice.R_YES : Voice.R_NO );
				if ( Ask == Voice.FR_ASK ) SayNext( yes ? Voice.FR_YES : Voice.FR_NO );
				if ( Ask == Voice.G_SKIP && yes ) foreach ( var r in Scene.All<Room>() ) if ( r.Number == Here ) r.Skip();
				Ask = -1;
			}
		}

		if ( Here == 1 )
		{
			if ( t > 2 ) { Say( Voice.OP_01 ); Say( Voice.OP_02 ); Say( Voice.OP_03 ); Say( Voice.C_ODDS ); Say( Voice.C_FEED_INTRO ); }
			if ( Peril > 0.7f ) Say( Voice.C_PERIL );
			if ( nearMiss ) Say( Voice.C_NEAR );
			if ( Still > 40 ) Say( Voice.C_IDLE2 ); else if ( Still > 20 ) Say( Voice.C_IDLE1 );
			if ( t > 45 ) Say( Voice.C_BARK2 ); else if ( t > 30 ) Say( Voice.C_BARK1 );
		}
		else if ( Here == 2 )
		{
			if ( Peril > 0.4f ) { WentUnder = true; Say( Voice.F_UNDER ); }
			if ( Peril > 0.8f ) Say( Voice.F_DEEP );
			if ( IsPlayed( Voice.F_DEEP ) && Peril < 0.2f ) Say( Voice.F_SURFACE );
			if ( Still > 15 ) Say( Voice.F_HATE );
			if ( t > 35 ) Say( Voice.F_BARK ); else if ( t > 20 ) Say( Voice.F_2006 );
		}
		else if ( Here == 3 )
		{
			if ( input.KeyDown( Keys.Shift ) && Peril > 0.5f ) Say( Voice.S_RUN );
			if ( Peril > 0.8f ) Say( Voice.S_PERIL );
			if ( nearMiss ) Say( Voice.S_NEAR );
			if ( Still > 12 ) Say( Voice.S_RAIN );
			if ( t > 25 ) Say( Voice.S_BARK );
		}
		else if ( Here == 4 )
		{
			// R-ENTER over the room teaching itself (its demo rewind: the demo raises no EvA), or 12 s in; R-ODDS after it;
			// R-ASK once the demo is over (it runs about 3-11 s in, while he waits in the safe spot)
			foreach ( var rw in Scene.All<Rewind>() ) if ( rw.Rewinding && rw.EventCount[RoomShow.EvA] == 0 ) SayNext( Voice.R_ENTER );
			if ( t > 12 ) SayNext( Voice.R_ENTER );
			if ( t > 12 && IsPlayed( Voice.R_ODDS ) ) Say( Voice.R_ASK );
			if ( Ev( 4, RoomShow.EvA ) >= 2 || t > 20 ) Say( Voice.R_ME );
			if ( t > 30 ) Say( Voice.R_UNDO );
			if ( Still > 15 ) Say( Voice.R_STILL );
		}
		else if ( Here == 5 )
		{
			if ( t > 4 ) Say( Voice.SH_WAIT );
			if ( t > 15 ) SayNext( Voice.SH_FIND );   // at 15 s, after the line playing (not behind the whole spine)
			foreach ( var sh in Scene.All<Shatter>() )
			{
				// the false victory (turn 2): the arch came down after the solve; SH-WELL 4 s after its dust settles (or 4 s after
				// the solve when a fast player skipped the turn), then SH-MGMT
				if ( sh.Turn.x == 2 ) SayNext( Voice.SH_FALL1 );
				bool settled = sh.Turn.z > -50 ? now > sh.Turn.z + 4 : sh.Turn.x >= 3 && now > sh.SolvedAt + 4;
				if ( sh.Solved && !sh.Skipped && settled ) SayNext( Voice.SH_WELL );
			}
			if ( WaitFrom > 0 && now > WaitFrom )
			{
				if ( Still < 0.1f && now - WaitFrom > 0.6f ) { SayNext( Voice.SH_NOWAIT ); WaitFrom = -1; }
				else if ( now - WaitFrom > 4 ) { SayNext( Voice.SH_WAITED ); WaitFrom = -1; }
			}
			if ( nearMiss ) Say( Voice.SH_NEAR );
			if ( t > 20 ) { Say( Voice.SH_BARK1 ); Say( Voice.SH_BARK2 ); }
		}
		else if ( Here == 6 )
		{
			if ( t > 25 ) Say( Voice.I_PORTAL4 );
			if ( t > 15 ) Say( Voice.I_WINDOW );
			if ( Still > 15 ) Say( Voice.I_STAND );
		}
		else if ( Here == 7 )
		{
			if ( t > 10 ) Say( Voice.FR_ASK );
			if ( Peril > 0.8f ) Say( Voice.FR_FALL );
			if ( IsPlayed( Voice.FR_FALL ) ) Say( Voice.FR_FUDGE );
			if ( t > 25 ) Say( Voice.FR_NAME );
		}
		else if ( Here == 8 )
		{
			foreach ( var ins in Scene.All<Instrument>() ) if ( ins.Round == 0 && ins.PhraseAt > -50 ) SayNext( Voice.IN_LISTEN );   // round 1 starts
			if ( t > 30 ) Say( Voice.IN_BARK );
		}
		else if ( Here == 9 && !Finale )
		{
			// turn 6: the dark (Singularity.DarkAt), her line as the light comes back
			foreach ( var sg in Scene.All<Singularity>() ) if ( sg.DarkAt > -50 && now >= sg.DarkAt + Singularity.DarkFor ) SayNext( Voice.SG_DARK );
			if ( Peril > 0.6f && Ev( 9, RoomShow.EvB ) == 0 ) Say( Voice.SG_PULL );   // not once he has hit it: a hit's surge is meant
			if ( Asked && Ev( 9, RoomShow.EvB ) == 0 )
			{
				if ( now - AskedAt > 30 ) Say( Voice.SG_ASK3 );
				else if ( now - AskedAt > 12 ) Say( Voice.SG_ASK2 );
			}
		}
	}

	/// <summary>The visitor came into room n.</summary>
	void Arrive( int n, float now )
	{
		int from = Here;
		if ( from >= 1 && n == from + 1 )   // walked on through the hatch (an F-key jump or a respawn elsewhere says nothing)
		{
			Interest += 1;                                   // survived a room
			if ( from == 1 && Ev( 1, RoomShow.EvA ) == 0 ) Say( Voice.C_SECRET );
			if ( from == 2 && !WentUnder ) Say( Voice.F_SECRET );
			if ( from == 3 ) Say( Voice.S_NAME_LATE );
			if ( from == 4 && Ev( 4, RoomShow.EvA ) == 0 ) Say( Voice.R_NEVER );
			if ( from == 5 ) Say( Voice.SH_MGMT );
			if ( from == 1 ) Say( Voice.C_EXIT );
			if ( from == 2 ) Say( Voice.F_EXIT );
			if ( from == 3 ) Say( Voice.S_EXIT );
			if ( from == 4 ) Say( Voice.R_EXIT );
			if ( from == 5 ) Say( Voice.SH_EXIT );
			if ( from == 6 ) Say( Voice.I_EXIT );
			if ( from == 7 ) Say( Voice.FR_EXIT );
			if ( from == 8 ) Say( Voice.IN_EXIT );
		}
		if ( from >= 1 && n == from - 1 ) { Say( Voice.G_BACK0 ); Say( Voice.G_BACK2 ); }

		Unmark( Voice.G_SKIP ); Unmark( Voice.G_SAME0 ); Unmark( Voice.G_SAME3 );
		SameSaid = false; PendDie = -1; PendSame = -1; PendHint = -1; Fresh = -1;
		Here = n; HereAt = now; Barks = 0; Still = 0; PerilHigh = false; Ask = -1; WaitFrom = -1; Rebase = true;
		if ( n <= Deepest ) return;
		Deepest = n;
		if ( n == 2 ) { Say( Voice.F_ENTER ); Say( Voice.F_ODDS ); }
		if ( n == 3 ) { Say( Voice.S_ENTER ); Say( Voice.S_ODDS ); }
		if ( n == 4 ) { }   // R-ENTER waits for the demo rewind (Rules), R-ODDS follows it
		if ( n == 5 ) { Say( Voice.SH_ENTER ); Say( Voice.SH_ODDS ); }
		if ( n == 6 ) { Say( Voice.I_ENTER ); Say( Voice.I_ODDS ); }
		if ( n == 7 ) { Say( Voice.FR_ENTER ); Say( Voice.FR_ODDS ); }
		if ( n == 8 ) Say( Voice.IN_ENTER );   // IN-LISTEN waits for round 1 (Rules)
		if ( n == 9 ) { Say( Voice.SG_ENTER ); Say( Voice.SG_WHAT ); Say( Voice.SG_ME ); Say( Voice.SG_YOU ); Say( Voice.SG_ASK ); }
	}

	/// <summary>
	/// The swarm settled round him (or he stood still among them): the name beat has to land now, while they glow. The
	/// room's entry and odds lines, if still waiting, are dropped; S-STILL, S-NAME and S-NAME2 go into the spine queue
	/// (so they can't go stale) ahead of everything except the Flood's "...Huh." (huh, then the name).
	/// </summary>
	void Settled()
	{
		if ( IsPlayed( Voice.S_STILL ) ) return;
		HoldUntil = MathF.Max( HoldUntil, Time.Now + 1.8f );   // the held breath (PACING.md 6.2), even if the solve lands a tick later
		Drop( Voice.S_ENTER ); Drop( Voice.S_ODDS );
		int at = 0;
		for ( int i = 0; i < Queued; i++ ) if ( Queue[i] == Voice.F_EXIT ) at = i + 1;
		SayAt( Voice.S_NAME2, at ); SayAt( Voice.S_NAME, at ); SayAt( Voice.S_STILL, at );
	}

	/// <summary>
	/// The horizon opened: everything waiting is dropped and SG-OPEN starts at once, cutting the line she was saying (its
	/// subtitle fades out in 0.25 s, and its audio is cut on her channel with a 60 ms fade); the rest of the finale follows
	/// over the unfold.
	/// </summary>
	void Opened()
	{
		Finale = true;
		Queued = 0; Fresh = -1;
		float now = Time.Now;
		if ( Line >= 0 && now < LineEnd ) { CutLine = Line; CutLineAt = LineAt; CutAt = now; }
		Play( Voice.SG_OPEN, now );
		Say( Voice.SG_HI ); Say( Voice.SG_STOP ); Say( Voice.SG_END );
	}

	// ---- the puzzles (PUZZLES.md): per room, by Room.Number - 1 ---------------------------------------------------------

	static readonly int[] DieLine = { Voice.C_DIE_1, Voice.F_DIE_1, Voice.S_DIE_1, Voice.R_DIE_1, Voice.SH_DIE_1, Voice.I_DIE_1, Voice.FR_DIE_1, Voice.IN_DIE_1, Voice.SG_DEATH };
	static readonly int[] Hint1 = { Voice.C_HINT_1, Voice.F_HINT_1, Voice.S_HINT_1, Voice.R_HINT_1, Voice.SH_HINT_1, Voice.I_HINT_1, Voice.FR_HINT_1, Voice.IN_HINT_1, Voice.SG_HINT_1 };
	static readonly int[] Hint2 = { Voice.C_HINT_2, Voice.F_HINT_2, Voice.S_HINT_2, Voice.R_HINT_2, Voice.SH_HINT_2, Voice.I_HINT_2, Voice.FR_HINT_2, Voice.IN_HINT_2, Voice.SG_HINT_2 };
	/// <summary>The room's first danger tell (-1: none).</summary>
	static readonly int[] TellLine = { Voice.C_FEED_NEAR, -1, Voice.S_WATCH, -1, -1, Voice.I_GAP, Voice.FR_MOVE, Voice.IN_BURN, Voice.SG_SURGE };
	/// <summary>The room's secondary beat, its first Moment (-1: none).</summary>
	static readonly int[] MomentLine = { -1, Voice.F_VALVE, -1, Voice.R_SHUT, -1, Voice.I_CAUGHT, -1, Voice.IN_WRONG, Voice.SG_BLOCK };

	/// <summary>
	/// The puzzle killed him (DeathsHere is the count this visit). Only the first death gets a joke, the room's DIE-1; from
	/// the second on, what she says carries information, and that comes from the hint ladder and the same-cause count, not
	/// from the death itself (PUZZLE_RESEARCH Q17). Room 9 has no skip: at the 4th death she holds the hole (SG-HOLD).
	/// Everything waits for the respawn (see the delivery in OnFixedUpdate).
	/// </summary>
	void PuzzleDeath( int n, int d, int cause )
	{
		Interest += Tier >= 2 ? 0.25f : 0;
		if ( d == 1 && (n != 3 || cause == 1) ) PendDie = DieLine[n - 1];   // S-DIE-1 is about being seen: the Swarm's cause 1, smothered
		if ( n == 9 && d == 4 ) PendDie = Voice.SG_HOLD;
	}

	/// <summary>The room's hint tier rose (stall time or deaths): 1 names the object, 2 the action, 3 offers the skip (not room 9).</summary>
	void HintAt( int n, int tier )
	{
		if ( tier == 1 ) PendHint = Hint1[n - 1];
		if ( tier == 2 ) PendHint = Hint2[n - 1];
		if ( tier >= 3 && n != 9 ) PendHint = Voice.G_SKIP;
	}

	/// <summary>
	/// The room was solved. The solve is the story beat where there is one (the Swarm's name, the Shatter's first praise,
	/// the Instrument's confession, the Singularity's finale). A skipped room gets her skip line instead of praise; a fast
	/// one (under par, no deaths, no hints) gets a fast line for her tier band, the first with the chime.
	/// </summary>
	void Solved( int n, bool skipped, bool fast )
	{
		// the held breath: nobody speaks for 1.8 s after a solve (4 s in the Shatter, for the dust)
		HoldUntil = MathF.Max( HoldUntil, Time.Now + (n == 5 ? 4 : 1.8f) );
		if ( skipped ) SayNext( Tier <= 1 ? Voice.G_SKIP0 : Tier <= 3 ? Voice.G_SKIP2 : Voice.G_SKIP4 );
		else Interest += 1;
		// the room's solve line goes to the front of the queue (it plays right after the held breath, not behind the spine),
		// and the quick line straight after it
		if ( n == 1 ) { Drop( Voice.C_FEED_INTRO ); Drop( Voice.C_EAT1 ); Drop( Voice.C_FEED_3 ); }   // stale once it's fed
		int line = skipped ? -1 : n == 1 ? Voice.C_SOLVED : n == 2 ? Voice.F_SOLVED : n == 4 ? Voice.R_SOLVED : n == 6 ? Voice.I_SOLVED : n == 7 ? Voice.FR_SOLVED : n == 8 ? Voice.IN_SOLVED : -1;
		int was = Queued;
		SayNext( line );
		if ( fast && !skipped && n != 9 )
		{
			if ( !AnyQuick ) { AnyQuick = true; Cue(); }
			int quick = Tier <= 1 ? Voice.G_QUICK0 : Tier <= 3 ? Voice.G_QUICK2 : Voice.G_QUICK4;
			if ( Tier >= Voice.TierMin[quick] && Tier <= Voice.TierMax[quick] ) SayAt( quick, Queued > was ? 1 : 0 );
		}
		if ( n == 3 ) { if ( skipped ) Say( Voice.S_NAME_LATE ); else Settled(); }   // "Oh. They've never done that." → "Terry."
		if ( n == 5 && skipped ) Say( Voice.SH_MGMT );   // solved: SH-WELL after the turn's dust (Rules), then SH-MGMT
		if ( n == 6 ) SayLater( Voice.I_PORTAL4 );   // "We." in the exhale, if not yet
		if ( n == 8 ) { Say( Voice.IN_PIANO ); Say( Voice.IN_CONFESS ); Say( Voice.IN_NEED ); Say( Voice.IN_WHY ); }
		if ( n == 9 && !Finale ) Opened();
	}

	void Died()
	{
		Interest += Tier >= 2 ? 0.25f : 0;
		if ( Here == 9 ) { Say( Voice.SG_DEATH ); return; }
		if ( Tier == 0 ) { if ( IsPlayed( Voice.G_DEATH0 ) ) Say( Voice.G_DEATH0B ); else Say( Voice.G_DEATH0 ); }
		else if ( Tier == 1 ) Say( Voice.G_DEATH1 );
		else if ( Tier == 2 ) Say( Voice.G_DEATH2 );
		else if ( Tier == 3 ) Say( Voice.G_DEATH3 );
		else Say( Voice.G_DEATH4 );
		if ( Here == 7 ) Say( Voice.FR_FUDGE );
	}

	/// <summary>The Cell's walls closing in (its Danger), part of its peril.</summary>
	float CellDanger()
	{
		foreach ( var r in Scene.All<Room>() ) if ( r.Number == 1 ) return r.Danger;
		return 0;
	}

	// ---- playback -------------------------------------------------------------------------------------------------

	/// <summary>Ask for a line: spine lines queue (once), reactive lines wait up to 2.5 s for a gap, barks only go into silence.</summary>
	void Say( int id )
	{
		if ( IsPlayed( id ) ) return;
		int p = Voice.Priority[id];
		if ( p == 3 )
		{
			if ( Queued < 8 ) { Queue[Queued] = id; Queued++; Mark( id ); }
			return;
		}
		if ( Tier < Voice.TierMin[id] || Tier > Voice.TierMax[id] ) return;
		if ( p == 1 && (!Rest || Speaking || Queued > 0 || Fresh >= 0 || Time.Now - LineEnd < BarkQuiet || Barks >= 2 || Ask >= 0 || WaitFrom > 0) ) return;
		if ( Fresh >= 0 && Voice.Priority[Fresh] > p ) return;
		Fresh = id;
		FreshAt = Time.Now;
	}

	/// <summary>
	/// A reactive line that must not be lost (an answer to her question, a one-time first): it goes to the front of the
	/// spine queue and plays as soon as the current line ends, instead of going stale after 2.5 s. Tier-gated like Say.
	/// </summary>
	void SayNext( int id )
	{
		if ( id < 0 ) return;
		if ( Tier < Voice.TierMin[id] || Tier > Voice.TierMax[id] ) return;
		SayAt( id, 0 );
	}

	/// <summary>A one-time first that must not be lost but shouldn't jump the spine: it queues after what's waiting. Tier-gated.</summary>
	void SayLater( int id )
	{
		if ( id < 0 ) return;
		if ( Tier < Voice.TierMin[id] || Tier > Voice.TierMax[id] ) return;
		SayAt( id, Queued );
	}

	/// <summary>Put a line into the spine queue at position at (once), ahead of what's waiting there.</summary>
	void SayAt( int id, int at )
	{
		if ( IsPlayed( id ) || Queued >= 8 ) return;
		for ( int i = Queued; i > at; i-- ) Queue[i] = Queue[i - 1];
		Queue[at] = id; Queued++; Mark( id );
	}

	/// <summary>Take a waiting line out of the queue: it won't play.</summary>
	void Drop( int id )
	{
		int j = 0;
		for ( int i = 0; i < Queued; i++ ) if ( Queue[i] != id ) { Queue[j] = Queue[i]; j++; }
		Queued = j;
		Mark( id );
	}

	bool IsPlayed( int id ) => ((Played[id >> 5] >> (id & 31)) & 1u) != 0;
	void Mark( int id ) => Played[id >> 5] |= 1u << (id & 31);
	void Unmark( int id ) => Played[id >> 5] &= ~(1u << (id & 31));

	/// <summary>A line that waits out a peak (Peril > 0.6): reactive lines and barks, but not warnings or first tells.</summary>
	static bool Hushed( int id )
	{
		if ( Voice.Priority[id] >= 3 ) return false;
		for ( int i = 0; i < 9; i++ ) if ( TellLine[i] == id ) return false;
		return id != Voice.F_DEEP && id != Voice.F_UNDER && id != Voice.SG_PULL && id != Voice.C_PERIL && id != Voice.S_PERIL && id != Voice.S_RUN && id != Voice.FR_FALL;
	}

	/// <summary>A room's solve line (Solved() puts it at the front of the queue).</summary>
	static bool IsSolveLine( int id ) => id == Voice.C_SOLVED || id == Voice.F_SOLVED || id == Voice.R_SOLVED || id == Voice.I_SOLVED || id == Voice.FR_SOLVED || id == Voice.IN_SOLVED;

	/// <summary>Room 9's own lines (the Singularity): they never play outside it.</summary>
	static bool NinthOnly( int id ) => id >= Voice.SG_ENTER && id <= Voice.SG_DEATH || id >= Voice.SG_SURGE && id <= Voice.SG_HINT_2 || id == Voice.SG_HOLD;

	/// <summary>The intimate lines (PACING.md 6.2): the rooms hush under them.</summary>
	static bool IsIntimate( int id ) => id == Voice.S_NAME || id == Voice.SH_MGMT || id == Voice.FR_YES || id == Voice.IN_CONFESS || id == Voice.IN_NEED
		|| id == Voice.IN_WHY || id == Voice.SG_ENTER || id == Voice.SG_ME || id == Voice.SG_YOU || id == Voice.SG_DARK || id == Voice.SG_HI
		|| id == Voice.SG_END || id == Voice.G_REPORT;

	/// <summary>Seconds of silence before a line (the finale breathes).</summary>
	static float Gap( int id )
	{
		if ( id == Voice.SG_HI ) return 1.5f;
		if ( id == Voice.SG_STOP ) return 2;
		if ( id == Voice.SG_END ) return 2.5f;
		if ( id == Voice.G_REPORT ) return 3;
		if ( id == Voice.IN_WHY || id == Voice.SH_MGMT ) return 3;
		return 0.6f;
	}

	void Play( int id, float now )
	{
		Mark( id );
		Line = id; LineAt = now; LineEnd = now + Voice.Seconds[id];
		Sound.Play2D( Voice.First + id, Volume, 1, VoiceChannel );   // her own channel: a new line cuts the last (SG-OPEN)
		if ( Voice.Priority[id] == 1 ) Barks++;
		if ( Voice.Hidden[id] != 0 ) Interest += 1.5f;
		// what the line does to the story
		if ( id == Voice.C_NEAR || id == Voice.S_NEAR || id == Voice.SH_NEAR || id == Voice.FR_FALL ) Interest += 1;
		if ( id == Voice.F_SURFACE ) Interest += 2;
		if ( id == Voice.R_YES || id == Voice.FR_YES ) Interest += 1;
		if ( id == Voice.S_STILL || id == Voice.SH_WAITED ) Interest += 1.5f;
		if ( id == Voice.S_STILL ) { Say( Voice.S_NAME ); Say( Voice.S_NAME2 ); }
		if ( id == Voice.S_NAME || id == Voice.S_NAME_LATE ) { Mark( Voice.S_NAME ); Mark( Voice.S_NAME_LATE ); Cue(); }
		if ( id == Voice.R_ASK || id == Voice.FR_ASK || id == Voice.G_SKIP ) { Ask = id; AskOpen = LineEnd; }
		if ( id == Voice.SH_WAIT ) WaitFrom = LineEnd;
		if ( id == Voice.SH_WELL ) Say( Voice.SH_MGMT );   // the midpoint follows her first praise
		if ( id == Voice.R_ENTER ) SayLater( Voice.R_ODDS );   // the odds after the room has shown itself
		if ( id == Voice.SG_ASK )
		{
			Asked = true; AskedAt = LineEnd;
			foreach ( var r in Scene.All<Room>() ) if ( r.Number == 9 ) r.SetAsked( true );
		}
	}

	/// <summary>A closeness step: the chime and a warm pulse (STORY.md §2, P15).</summary>
	void Cue()
	{
		TierUpAt = Time.Now;
		Sound.Play2D( Voice.Chime, 0.6f * Volume );
	}

	// The subtitles are drawn by NarratorSubtitles0-2 (Code/NarratorSubtitles.gs, generated), components on this GameObject
	// that each hold a third of the subtitle tables and read Line, LineAt, LineEnd and the Cut* fields.
}
