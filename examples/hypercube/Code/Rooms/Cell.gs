/// <summary>
/// Room 1, The Cell: "Feed it" (PUZZLES.md 1). The Cube's soft room, hungry. Its Danger climbs on its own while you're
/// inside (Room.HungerSeconds from nothing to the bite); at 1 the walls bite: they swell in hard and crush whoever is in
/// the room. Feed it instead: it has a mouth, a hungry ring of light on the floor (later low on the walls). Punch a ball
/// (left mouse) and it shoots off along your look; one that rolls or flies into the mouth is swallowed (Room.Eaten), comes
/// back in from the ceiling, and the room calms a little (Danger -0.15); the mouth closes and opens somewhere harder.
/// Five eaten and it's fed: the next hatch opens. Punching the floor or walls still dents them (the drum bounces balls);
/// banging (right mouse) makes it angrier. The shell does the mouth, the launch, the eating and the stencil (FEED n OF 5);
/// the show drives the bite, the kill, the story events, the pacing (PACING.md 4, room 1) and the reset.
/// </summary>
[Title( "The Cell" ), Category( "Hypercube" ), Icon( "grid_view" )]
public sealed class Cell : RoomShow
{
	/// <summary>Balls the floor has to eat.</summary>
	public const int Feed = 5;
	/// <summary>DeathCause codes.</summary>
	public const int CauseCrush = 1;
	/// <summary>Seconds from the bite to the crush (the walls are already on him by then).</summary>
	const float CrushAfter = 0.35f;
	/// <summary>The suck-out before the bite: this long of nothing at all (PACING.md 4: Peak).</summary>
	const float SuckOut = 0.9f;

	[State] public float Entered;
	[State] int Holes = -1;
	[State] float LastDanger;
	[State] float BiteStarted = -100;
	[State] bool Told;
	[State] bool Shown;          // the free demonstration gulp (once)
	[State] float BeatAt;        // the racing heart's next segment (after the solve: its next slowing beat)
	[State] int BeatK;
	[State] int SeenEaten;       // Room.Eaten last tick
	[State] float HushAt = -100; // the suck-out began (Danger 0.97); the bite follows SuckOut later
	[State] int SlowK;           // the heartbeat slowing after the solve
	[State] int NearMisses;      // Room.Shots.y seen
	/// <summary>When the room flicked its demonstration ball into its mouth (-100: not yet). The narrator's C-FEED-INTRO.</summary>
	[State] public float DemoAt = -100;

	/// <summary>The suck-out: the shell's hum and heartbeat and every bed cut at once (RoomShow.Silence).</summary>
	public override float Silence => Time.Now - HushAt < SuckOut ? 1 : 0;

	protected override void OnEnter()
	{
		Entered = Time.Now;
		if ( !Solved && Room.Danger < 0.2f ) { Room.SetDanger( 0.2f ); LastDanger = 0.2f; }   // it starts a little hungry (not a bang: EvB)
	}

	protected override void OnShowTick()
	{
		var room = Room;
		// story events: a hole punched (the shell's next hole moved on; not the room's own demonstration), a bang (Danger
		// jumped), Danger past half
		var hole = room.NewestHole;
		if ( Holes >= 0 && room.NextHole != Holes )
		{
			Raise( EvA );
			Sfx.At( Sfx.HolePunch, (uint)EventCount[EvA] + (uint)room.NextHole * 31u, hole, Sfx.Duck( Duck ) );   // layered on the visitor's punch
		}
		Holes = room.NextHole;
		if ( room.Danger - LastDanger > 0.22f ) Raise( EvB );   // a bang (+0.25), not its own resets
		// his shots at the mouth: the first ball he launched (Moment), and every near miss (EvC: it passed close, didn't go in)
		if ( room.Shots.x >= 1 && Moments == 0 ) Moment();
		if ( (int)room.Shots.y > NearMisses ) { NearMisses = (int)room.Shots.y; Raise( EvC ); }
		LastDanger = room.Danger;

		// the puzzle: fed five, it's done
		Progress = MathF.Min( room.Eaten, Feed ) / (float)Feed;
		// the hunger waits until he engages (his first step out of the safe spot), or the spine has finished (25 s)
		room.SetHungry( !Solved && (Engaged || OccupiedFor > 25) );
		// the demonstration, 12 s in (the narrator plays C-FEED-INTRO over it: DemoAt): the room flicks a ball from its pile into
		// its own mouth (free); the ball comes back in from the ceiling in front of him, on the way to the mouth
		if ( !Shown && Occupied && !Solved && OccupiedFor > 12 ) { Shown = true; DemoAt = Time.Now; room.Demo(); }
		// each ball eaten: the shell pulls the walls back 20 in (Room.Stamps.w); the racing heart skips a beat
		if ( room.Eaten > SeenEaten ) BeatAt = MathF.Max( BeatAt, Time.Now ) + Sfx.SegPeriod;
		SeenEaten = room.Eaten;
		if ( Solved )
		{
			Peril = 0;
			HushAt = -100;
			// the heartbeat slows over about 3 s and stops
			if ( SlowK < 4 && Time.Now >= BeatAt )
			{
				Sfx.Play2D( Sfx.Heartbeat, (uint)SlowK + 41u, (0.45f - 0.1f * SlowK) * Sfx.Duck( Duck ), 1 - 0.06f * SlowK );
				BeatAt = Time.Now + 0.5f + 0.25f * SlowK;
				SlowK++;
			}
			return;
		}
		if ( room.Eaten >= Feed )
		{
			Solve();
			room.Exhale();                                                                          // the walls exhale 60 in over 1.5 s
			Sfx.At( Sfx.WallGroan, (uint)Deaths + 11, WorldPosition, 0.8f, 0.7f, 2000 );            // a sigh
			BeatAt = Time.Now + 0.4f;
			SlowK = 0;
			return;
		}

		// the tell: the walls lean in from 0.85 (the shell's ThrobGain), the heartbeat races
		Peril = MathX.SmoothStep( 0.7f, 1, room.Danger );
		if ( room.Danger >= 0.85f && !Told ) { Told = true; Tell(); Sfx.At( Sfx.WallGroan, (uint)Tells, WorldPosition, 0.9f * Sfx.Duck( Duck ), 1, 1600 ); }
		// the racing heart while it's close: 2 s segments, none started past 0.94 so the suck-out is truly silent
		if ( Peril > 0.5f && Seen > 0.5f && Time.Now >= BeatAt && room.Danger < 0.94f && HushAt < 0 && BiteStarted < 0 )
		{
			if ( BeatAt < Time.Now - 1 ) BeatAt = Time.Now;
			Sfx.Seg2D( Sfx.HeartbeatFastSeg, BeatK, 0.6f * Peril * Bed, 1 );
			BeatK++;
			BeatAt += Sfx.SegPeriod;
		}

		// the suck-out: at 0.97 nothing at all for 0.9 s (the beds, the hum, the heart), then the bite. Fed in time, it's off.
		if ( room.Danger >= 0.97f && HushAt < 0 && BiteStarted < 0 ) { HushAt = Time.Now; Hush( Time.Now, Time.Now + SuckOut, 0 ); }
		if ( HushAt >= 0 && room.Danger < 0.9f ) HushAt = -100;
		// the bite: the walls swell in; a moment later whoever is in the room is crushed
		if ( HushAt >= 0 && Time.Now - HushAt >= SuckOut && BiteStarted < 0 )
		{
			BiteStarted = Time.Now;
			HushAt = -100;
			room.Bite();
			Sfx.At( Sfx.WallGroan, (uint)Deaths + 7, WorldPosition, 1, 0.8f, 2000 );
		}
		if ( BiteStarted >= 0 && Time.Now - BiteStarted >= CrushAfter )
		{
			foreach ( var v in Scene.All<Visitor>() )
				if ( v.Living && Inside( v.Centre ) ) { Sfx.Play2D( Sfx.Crush, (uint)Deaths, 1 ); KillVisitor( v, Vector3.Up * 300 * Visitor.Mass, CauseCrush ); }
			room.SetDanger( 0.5f );   // sated for now
			BiteStarted = -100;
		}
	}

	/// <summary>He's back at the door after a death: the room starts hungry again. What it has eaten stays eaten.</summary>
	protected override void OnReset()
	{
		Room.SetDanger( 0.2f );
		BiteStarted = -100;
		HushAt = -100;
		Peril = 0;
	}

	/// <summary>The hint ladder (RoomShow): the nudge makes the mouth flare; tier 2 lays a line of light to it from the nearest ball.</summary>
	protected override void OnNudge( int tier )
	{
		if ( tier == 0 ) Room.SetMouthCue( 1 );
		if ( tier >= 2 ) Room.SetMouthCue( 2 );
	}

	protected override void OnSleep()
	{
		BiteStarted = -100;
		HushAt = -100;
		Peril = 0;
	}
}
