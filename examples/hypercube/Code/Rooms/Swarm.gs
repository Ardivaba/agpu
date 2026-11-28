/// <summary>
/// The swarm's GPU block (Code/Rooms/swarm_sim.glsl), as GPU# sees it: every member is that file's GLSL function or
/// macro of the same name, reading or writing the same sg_state words the compute passes simulate in.
/// </summary>
[GlslBuiltins, Include( "Code/Rooms/swarm_sim.glsl" )]
public static class Sw
{
	public static int SW_N => 0;
	public static int SW_S_PART => 0;
	public static int SW_S_SETTLED => 0;
	public static int SW_S_SMOTHER => 0;
	public static int SW_S_AUDW => 0;
	public static int SW_S_AUDSPD => 0;
	public static int SW_S_AUDPAN => 0;
	public static int SW_S_AUDFL => 0;
	public static int SW_S_AUDSYNC => 0;
	public static int SW_S_NEAR => 0;
	public static int SW_S_SPEED => 0;
	public static int SW_S_CLOSE => 0;
	public static int SW_S_CLOSEX => 0;
	public static bool swReady() => false;
	public static float swStat( int k ) => 0;
	public static Vector3 swComposite( Vector2 uv, float depth, Vector3 world, float exposure ) => default;
	public static void swControl( Vector3 centre, float clock, float wake, float light ) { }
	public static void swVisitor( Vector3 feet, Vector3 eye, Vector3 vel, bool present ) { }
	public static void swMood( float gather, float attack, float sync, float warmth ) { }
	public static void swPulse( Vector3 world, float strength ) { }
	public static void swListener( Vector3 world, Vector3 right ) { }
	public static void swMoodCycle( float mood, float clockStart, float watch, float dim, float plate ) { }
	public static float swWatchFlash() => 0;
	public static Vector3 swPalette( float h ) => default;
	public static void swSleep() { }
	public static void swReset() { }
}

/// <summary>
/// Room 3, The Swarm: **Don't move while they watch** (PUZZLES.md 3). A hundred thousand glowing moths wheel through
/// the room in a real flock on the GPU, in a cycle of three moods: Asleep (7 s: the lights drift out of phase, the room
/// is dim), Stirring (1.5 s, the tell: the lights fall into step on one 2 Hz clock, the wing bed swells into a choir,
/// their heads turn to him) and Watching (4 s: they hang facing him and flash together). Walking is fine while they
/// sleep; moving while they watch (or running, or punching, at any time) provokes them, and a provoked swarm smothers
/// him. The exit is locked behind a dark glass plate: stand still at it through a whole Watching phase and they ring
/// him in light, their light fills the plate, and it breaks into moths (the solve, then the name: S-STILL, S-NAME).
///
/// The swarm runs in the room's compute passes (Code/Rooms/sw_*.glsl) in one block of GPU memory
/// (Code/Rooms/swarm_sim.glsl): a hash grid sorted every tick, boids over the 27 cells round each creature, curl-noise
/// wander, Kuramoto-coupled firefly phases (locked onto the mood's 2 Hz clock while they stir and watch); each frame
/// every creature is splatted as a motion streak, a flapping moth or (in its ring) a long arc of light, and bloomed.
///
///   OnShowTick       the mood cycle (a harmless demo from the safe spot, then live from his first step + 2.5 s),
///                    Agitation, Peril and the smother (KillVisitor), the plate, Solve, the sound cues
///   [Draw] screen    the creatures, their bloom, their light on the walls; the dim of the sleeping room; the glass
///                    plate and its fill; the hint ring on the floor; the smother closing in
///   OnAudio          the close flutter and, under the rings, a sound like rain (the recorded beds: Sound.Loop2D)
///
/// Nothing is read back to the CPU or copied: the passes, the screen, the gameplay and the audio read the same words.
/// </summary>
[Title( "The Swarm" ), Category( "Hypercube" ), Icon( "flutter_dash" )]
public sealed class Swarm : RoomShow
{
	/// <summary>Seconds the visitor inside has stood still.</summary>
	[State] public float Still;
	/// <summary>0..1.2: how provoked the swarm is (moving while they watch; running, punching, jumping at any time).</summary>
	[State] public float Agitation;
	/// <summary>The swarm's behaviour, 0..1: coming in to orbit him, going for him, the rings' fireflies in step.</summary>
	[State] public float Gather, Attack, Sync;
	/// <summary>Seconds the smother has been at its worst (he dies at SmotherDeath).</summary>
	[State] public float Smother;
	[State] public float PulseAt = -100;
	[State] bool Parted;
	/// <summary>The smother's drag on the visitor (Pull): his velocity, and how hard they hold him.</summary>
	[State] public Vector3 HeldVelocity;
	[State] public float Hold;
	[State] public int Scatters;
	/// <summary>The mood: x the phase (0 Asleep, 1 Stirring, 2 Watching), y when it began, z when the shared 2 Hz clock started, w the demo (0 not yet, 1 showing, 2 shown).</summary>
	[State] public Vector4 Cycle = new Vector4( 0, 0, -100, 0 );
	/// <summary>The plate: x its fill 0..1, y the fill kept across a death (0, or 0.5 once he got it past half), z when it broke, w the hint tier reached (OnNudge).</summary>
	[State] public Vector4 Plate = new Vector4( 0, 0, -100, -1 );
	/// <summary>Cues: x the next watch pulse, y the next flyby, z when the rings last closed (Settle), w a counter for seeds.</summary>
	[State] public Vector4 Cues = new Vector4( -100, -100, -100, 0 );
	/// <summary>For the screen: x he stands still by the hatch (0..1, eased), y the mood level (eased), z the room's dim (eased); w the last revive handled.</summary>
	[State] public Vector4 Look;

	public const float AsleepSeconds = 7, StirSeconds = 1.5f, WatchSeconds = 4, FillSeconds = 3.6f;
	public const float SmotherDeath = 1.6f;
	/// <summary>DeathCause: smothered.</summary>
	public const int CauseSmother = 1;
	/// <summary>Sound.Loop2D slots (SOUND.md, the slot registry: room 3 has 30-39): the wing bed, the stirring choir.</summary>
	public const int BedSlot = 30, ChoirSlot = 31;

	protected override float SolveVolume => 0.5f;
	protected override float BuildBed => 0.4f;

	/// <summary>They are watching (the puzzle's danger phase).</summary>
	public bool Watching => !Solved && Cycle.x > 1.5f;
	/// <summary>They are stirring (the tell).</summary>
	public bool Stirring => !Solved && Cycle.x > 0.5f && Cycle.x < 1.5f;
	/// <summary>0 asleep .. 1 watching: rises through the Stirring.</summary>
	public float MoodLevel => Solved ? 0 : Cycle.x > 1.5f ? 1 : Cycle.x > 0.5f ? MathX.Clamp( (Time.Now - Cycle.y) / StirSeconds, 0, 1 ) : 0;
	/// <summary>The locked exit's centre (world).</summary>
	public Vector3 ExitDoor => Room.Door( Room.Next );
	/// <summary>Where he should stand: in front of the exit, on the floor.</summary>
	public Vector3 StandSpot => ExitDoor - Room.Faces[Math.Max( Room.Next, 0 )] * 80 + Vector3.Down * (Room.HatchHalf - 0.5f);
	bool AtHatch( Visitor v ) => Room.Next >= 0 && (v.Feet - ExitDoor).WithZ( 0 ).Length < 110;

	protected override void OnWake()
	{
		Calm();
		Parted = false;
		Cycle = new Vector4( 0, Time.Now, -100, 0 );
		Plate = new Vector4( 0, 0, -100, -1 );
		Cues = new Vector4( -100, -100, -100, 0 );
		foreach ( var v in Scene.All<Visitor>() ) Look.w = MathF.Max( Look.w, v.RespawnedAt );   // revives before this wake are not ours
		Sw.swReset();                                     // the passes respawn the swarm on their next tick
	}

	/// <summary>He revived in here: the cycle restarts Asleep (and holds until his first step), the plate keeps what he earned.</summary>
	protected override void OnReset() => Revived();

	void Revived()
	{
		Calm();
		Cycle = new Vector4( 0, Time.Now, -100, 2 );          // no demo after a death: he has seen it for real
		Plate.x = Plate.y;
		Cues.z = -100;
	}

	void Calm()
	{
		Still = Agitation = Gather = Attack = Sync = Smother = Hold = 0;
		PulseAt = -100;
		Peril = 0;
	}

	protected override void OnSleep()
	{
		Sw.swSleep();                                     // the passes stop: a dispatch each that returns at once
		Peril = 0;
	}

	protected override void OnNudge( int tier ) => Plate.w = tier;

	protected override void OnShowTick()
	{
		float dt = Time.Delta, now = Time.Now;
		Cycler( now );

		float pulse = 0;
		var pulseAt = WorldPosition;
		bool found = false, near = false;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( found || !v.Living || !Inside( v.Centre ) ) continue;
			found = true;
			if ( v.RespawnedAt > Look.w + 0.01f ) { Look.w = v.RespawnedAt; Revived(); }   // (also when the base misses the revive)
			var input = Players.Input( v.Slot );
			float speed = v.Velocity.WithZ( 0 ).Length;          // his feet only: looking round is free
			bool still = speed < 15 && v.Grounded;
			bool safe = InSafeSpot( v );
			bool running = input.Down( "Run" ) && speed > 180;
			bool atHatch = AtHatch( v );
			Still = still ? Still + dt : 0;
			near = atHatch && still;

			// provoked: a punch bursts them apart from in front of him, a jump from his feet; running excites them; and
			// moving at all while they watch. Nothing he does in the safe spot counts
			if ( input.Pressed( "Attack1" ) ) { pulse = 1; pulseAt = v.Eye + v.Forward * 24; if ( !safe ) Agitation += 0.3f; }
			if ( input.Pressed( "Jump" ) && v.Grounded ) { pulse = MathF.Max( pulse, 0.7f ); pulseAt = v.Feet + Vector3.Up * 24; if ( !safe ) Agitation += 0.2f; }
			bool seen = Watching && !safe && speed > 15;
			if ( running && !safe ) Agitation += 0.32f * dt;
			if ( seen ) Agitation += 1.2f * dt;
			else Agitation -= (still ? 0.4f : (running ? 0 : 0.15f)) * dt;
			Agitation = MathX.Clamp( Agitation, 0, 1.2f );

			// story: they part round him the first time he walks into them (EvA)
			if ( !Parted && speed > 40 && Sw.swStat( Sw.SW_S_PART ) > 120 ) { Parted = true; Raise( EvA ); Sfx.At( Sfx.Scatter, (uint)Scatters++, v.Centre, 0.6f * Sfx.Duck( Duck ) ); }

			// the smother: how many of them are on him; past its worst for SmotherDeath, he's gone, dragged into them
			Peril = Solved ? 0 : MathX.Clamp( (Sw.swStat( Sw.SW_S_SMOTHER ) - 100) / 3500, 0, 1 );   // a solved room never threatens
			if ( Peril > 0.97f && Agitation > 0.5f ) Smother += dt;
			else Smother = MathF.Max( Smother - dt * 2, 0 );
			HeldVelocity = v.Velocity.WithZ( 0 );
			Hold = Peril * Attack;
			if ( Smother > SmotherDeath && !Solved )
			{
				var into = (WorldPosition - v.Centre).WithZ( 0 );
				var toward = into.Length > 30 ? into.Normal : -v.Forward.WithZ( 0 ).Normal;
				KillVisitor( v, (toward * 150 + Vector3.Up * 200) * Visitor.Mass, CauseSmother );
				Smother = 0;
				Agitation = 0;
				pulse = 1.2f;                                       // and they burst away from him
				pulseAt = v.Centre;
			}

			// the plate: still at the hatch while they watch, their light fills it (4 s); move and it drains
			if ( !Solved && Room.Next >= 0 )
			{
				if ( Watching && atHatch && still && Agitation < 0.35f ) Plate.x = MathF.Min( 1, Plate.x + dt / FillSeconds );
				else if ( Watching && atHatch && !still ) Plate.x = MathF.Max( Plate.y, Plate.x - dt * 0.5f );
				if ( Plate.x >= 0.5f ) Plate.y = 0.5f;                     // learned: half of it stays across a death
				float cross = MathX.Clamp( 1 - ((v.Feet - ExitDoor).WithZ( 0 ).Length - 110) / 220, 0, 1 );
				Progress = Plate.x > 0 ? 0.5f + 0.5f * Plate.x : 0.45f * cross;   // S-PLATE at 0.75 (half full)
				if ( Plate.x >= 1 )
				{
					Solve();
					Raise( EvB );                                         // the name beat (S-STILL, S-NAME)
					Plate.z = now;
					Cycle = new Vector4( 0, now, -100, 2 );
					pulse = 1;                                            // the plate breaks into moths
					pulseAt = ExitDoor - Room.Faces[Room.Next] * 8;
					Sfx.At( Sfx.GlassShatter, (uint)Room.Number, ExitDoor, 0.5f );
					Sfx.Play2D( Sfx.Settle, (uint)Cues.w++, 0.5f * Sfx.DuckLight( Duck ) );
				}
			}
			Sw.swVisitor( v.Feet, v.Eye, v.Velocity, true );
		}
		if ( !found )
		{
			Still = 0;
			Agitation = MathF.Max( Agitation - 0.3f * dt, 0 );
			Peril = 0;
			Smother = 0;
			Hold = 0;
			Sw.swVisitor( WorldPosition, WorldPosition, Vector3.Zero, false );
		}

		// what the flock does: provoked, they come for him; still by the hatch (or anywhere once solved), they ring him
		Attack = MathX.SmoothStep( 0.35f, 0.9f, Agitation );
		float gatherWant = (Solved || near) ? MathX.SmoothStep( 0.6f, 2.6f, Still ) * (1 - MathX.SmoothStep( 0.15f, 0.45f, Agitation )) : 0;
		Gather = Gather.Approach( gatherWant, dt * (gatherWant > Gather ? 0.7f : 1.4f) );
		float syncWant = Gather * (Solved ? 0.25f + 0.75f * MathX.SmoothStep( 0, 2.5f, now - SolvedAt ) : 0.25f + 0.75f * Plate.x);
		Sync = Sync.Approach( syncWant, dt * 0.6f );
		if ( Gather > 0.8f && now - Cues.z > 20 ) { Cues.z = now; Sfx.Play2D( Sfx.Settle, (uint)Cues.w++, 0.45f * Sfx.DuckLight( Duck ) ); }   // the rings close
		if ( pulse > 0 )
		{
			PulseAt = now;
			Sfx.At( Sfx.Scatter, (uint)Scatters++, pulseAt, MathF.Min( pulse, 1 ) * Sfx.Duck( Duck ) );   // a flurry of thousands of wings
		}

		// for the screen
		float ease = 1 - MathF.Exp( -4 * dt );
		Look.x = Look.x.LerpTo( near && !Solved ? 1 : 0, ease );
		Look.y = Look.y.LerpTo( MoodLevel, ease * 2 );
		Look.z = Look.z.LerpTo( Solved ? 0 : 1 - MoodLevel, ease );

		Sounds( now );
		var glow = Room.Glow();
		float light = MathX.Clamp( (glow.r + glow.g + glow.b) / 3, 0, 1 );
		Sw.swControl( WorldPosition, now, Wake, light );
		Sw.swMood( Gather, Attack, Sync, Warmth );
		Sw.swMoodCycle( MoodLevel, Cycle.z, Watching ? 1 : 0, Look.z, Plate.x );
		Sw.swPulse( pulseAt, pulse );
		Sw.swListener( Camera.Main.WorldPosition, -Camera.Main.WorldRotation.Left );
	}

	/// <summary>
	/// The mood cycle. Before his first step out of the safe spot: one harmless demo Stirring and Watching once June has
	/// had her say (about 8 s in), then it holds Asleep. From his first step: the first live Stirring 2.5 s later (it
	/// catches him mid-room), then Asleep 7 s, Stirring 1.5 s, Watching 4 s, round again. A breather (CanEscalate false)
	/// is one more Asleep. While he is dead it holds; once solved it stays Asleep.
	/// </summary>
	void Cycler( float now )
	{
		if ( Solved || Pace == PaceDead ) return;
		float age = now - Cycle.y;
		if ( Cycle.x < 0.5f )
		{
			bool start = false;
			if ( Engaged ) start = now >= (Cycle.y < EngagedAt ? EngagedAt + 2.5f : Cycle.y + AsleepSeconds);
			else if ( Cycle.w < 0.5f && Occupied && OccupiedFor > 8 ) { start = true; Cycle.w = 1; }   // the demo
			if ( start && Engaged && !CanEscalate ) { Cycle.y = now; start = false; }                       // a breather
			if ( start )
			{
				Cycle.x = 1;
				Cycle.y = now;
				Cycle.z = now;                                   // the shared clock: flashes at z + k / 2
				if ( Tells == 0 ) Tell();                         // S-WATCH: "They're looking. Be furniture."
			}
		}
		else if ( Cycle.x < 1.5f )
		{
			if ( age >= StirSeconds ) { Cycle.x = 2; Cycle.y = now; Cues.x = now; Plate.x = Plate.y; }
		}
		else if ( age >= WatchSeconds )
		{
			Cycle.x = 0;
			Cycle.y = now;
			if ( Cycle.w > 0.5f && Cycle.w < 1.5f ) Cycle.w = 2;
			if ( Plate.x < 1 ) Plate.x = Plate.y;             // a watch not stood through: the plate empties to what was earned
		}
	}

	/// <summary>The recorded beds (true loops, volume per tick), the watch pulse at 2 Hz, flybys past his ear.</summary>
	void Sounds( float now )
	{
		float density = 1 - MathF.Exp( -Sw.swStat( Sw.SW_S_AUDW ) / 120 );
		float pitch = 0.9f + 0.2f * MathX.SmoothStep( 30, 240, Sw.swStat( Sw.SW_S_AUDSPD ) );
		// the wing bed: the room's pacing bed, but down to 0.1 while they watch (they're listening)
		float bed = Watching ? 0.1f : Bed;
		Sound.Loop2D( BedSlot, Sfx.Variation( Sfx.Wings, 0 ), (0.2f + 0.8f * density) * bed * Wake * Sfx.Duck( Duck ), pitch );
		// the choir swells through the Stirring (the tell), then cuts to a breath as they watch
		float choir = Stirring ? 0.2f + 0.75f * MoodLevel : Watching ? 0.06f : 0;
		Sound.Loop2D( ChoirSlot, Sfx.Variation( Sfx.WingsChoir, 0 ), choir * Wake * Sfx.Duck( Duck ), 1 );
		// the watch pulse: a deep flutter thump on each shared flash
		if ( Watching && now >= Cues.x )
		{
			Sfx.Play2D( Sfx.WatchPulse, (uint)Cues.w++, 0.6f * Sfx.DuckLight( Duck ) );
			Cues.x += 0.5f;
		}
		// flybys: a moth flutters past his ear (not while they hang watching)
		if ( !Watching && now >= Cues.y && Sw.swStat( Sw.SW_S_CLOSE ) > 0 )
		{
			var off = new Vector3( Sw.swStat( Sw.SW_S_CLOSEX ), Sw.swStat( Sw.SW_S_CLOSEX + 1 ), Sw.swStat( Sw.SW_S_CLOSEX + 2 ) );
			Sfx.At( Sfx.Flyby, (uint)Cues.w++, Camera.Main.WorldPosition + off, 0.5f * Sfx.DuckLight( Duck ) );
			Cues.y = now + 0.8f + Random.Float( Random.Hash( (uint)Cues.w, 77u ) ) * 1.6f;
		}
	}

	/// <summary>The smother holds him back (a pull hook: an acceleration against his walking).</summary>
	public override Vector3 Pull( Vector3 p ) => -HeldVelocity * 5 * Hold;

	[Draw( After = Stage.Lighting )]
	Color Glow( in ScreenPixel px )
	{
		if ( !Awake || !Sw.swReady() ) return px.Color;
		var col = px.Color.Rgb;
		float now = Time.Now;
		// the sleeping room is dim; their shared flash lights it while they watch
		col *= 1 - 0.3f * Look.z * Seen;
		// the smother: the room's light closes in round the edges
		if ( Peril > 0.01f && Seen > 0.01f )
		{
			var d = px.Uv - new Vector2( 0.5f, 0.5f );
			float edge = MathX.SmoothStep( 0.15f, 0.75f, d.Length * (1.3f - 0.5f * Peril) );
			col = col * (1 - 0.85f * Peril * edge * Seen);
		}
		col += Sw.swComposite( px.Uv, px.Depth, px.WorldPosition, 1 );
		col = Plates( col, px.WorldPosition, px.Depth, now );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}

	/// <summary>The dark glass plate in the exit's frame and its fill of their light; the hint ring on the floor in front of it.</summary>
	Vector3 Plates( Vector3 col, Vector3 world, float depth, float now )
	{
		int f = Room.Next;
		if ( f < 0 || f >= 4 ) return col;
		float broke = now - Plate.z;
		if ( Solved && broke > 0.5f ) return col;
		var n = Room.Faces[f];
		var door = ExitDoor;
		var cam = Render.CameraPosition;
		var dir = (world - cam).Normal;
		var gold = Sw.swPalette( 0.6f );
		// the hint (tier 2): a ring of their light on the floor where he should stand
		if ( !Solved && Plate.w >= 2 && MathF.Abs( world.z - StandSpot.z ) < 2 )
		{
			float rr = (world - StandSpot).WithZ( 0 ).Length;
			float ring = MathF.Exp( -(rr - 30) * (rr - 30) / 6 );
			col += gold * ring * (0.6f + 0.4f * MathF.Sin( now * 3 )) * 1.4f;
		}
		float den = dir.Dot( n );
		if ( MathF.Abs( den ) < 1e-4f ) return col;
		var plane = door - n * 1.5f;
		float t = (plane - cam).Dot( n ) / den;
		if ( t <= 0 || t > depth + 3 ) return col;
		var h = cam + dir * t;
		var tan = Vector3.Cross( n, Vector3.Up ).Normal;
		float u = (h - door).Dot( tan ), vz = h.z - door.z;
		float hw = Room.HatchHalf - 2;
		if ( MathF.Abs( u ) > hw || MathF.Abs( vz ) > hw ) return col;
		float alpha = Solved ? 1 - broke / 0.5f : 1;
		// dark glass: the room dimly behind it, a cold sheen
		var glass = col * 0.28f + new Vector3( 0.015f, 0.025f, 0.03f ) + new Vector3( 0.05f, 0.07f, 0.08f ) * MathX.SmoothStep( hw - 3, hw, MathF.Max( MathF.Abs( u ), MathF.Abs( vz ) ) );
		// the fill: their light gathers from the bottom up, a bright meniscus, moths twinkling in it
		float shown = MathF.Max( Plate.x, 0.12f * Look.x * (Plate.w >= 0 ? 1 : 0) );     // the nudge: a faint first fill while he stands there
		float level = -hw + 2 * hw * shown;
		if ( shown > 0.001f && vz < level )
		{
			// a soft shimmer of their light (slow interfering waves, no blocks), deeper amber low down, a bright meniscus
			float sh = 0.5f + 0.25f * MathF.Sin( u * 0.21f + now * 1.7f ) * MathF.Sin( vz * 0.17f - now * 1.3f ) + 0.25f * MathF.Sin( (u - vz) * 0.11f + now * 2.3f );
			float depthIn = MathX.Clamp( (level - vz) / (2 * hw), 0, 1 );
			float meniscus = MathF.Exp( -(level - vz) * (level - vz) / 6 );
			var amber = Vector3.Lerp( new Vector3( 1.0f, 0.62f, 0.18f ), new Vector3( 0.9f, 0.38f, 0.08f ), depthIn );
			glass += amber * (0.18f + 0.22f * sh + 1.6f * meniscus) * (0.7f + 0.9f * Sw.swWatchFlash());
		}
		return Vector3.Lerp( col, glass, alpha );
	}

	// ------------------------------------------------------------------------------------------------ sound
	static float Whisper( uint frame, float rate, uint salt )
	{
		// value noise at `rate` changes a second: white noise smoothed with no state (soft, airy, not hiss)
		float x = frame * rate / 48000;
		float i = MathF.Floor( x ), f = x - i;
		float a = Random.Float( Random.Hash( (uint)(int)i, salt ) ) * 2 - 1;
		float b = Random.Float( Random.Hash( (uint)(int)i + 1, salt ) ) * 2 - 1;
		return MathX.Lerp( a, b, f * f * (3 - 2 * f) );
	}

	protected override Vector2 OnAudio( float t )
	{
		if ( !Awake || !Sw.swReady() ) return Vector2.Zero;
		uint fr = Audio.Frame;
		float w = Sw.swStat( Sw.SW_S_AUDW );
		float speed = Sw.swStat( Sw.SW_S_AUDSPD );
		float pan = MathX.Clamp( Sw.swStat( Sw.SW_S_AUDPAN ), -1, 1 );
		float near = 1 - MathF.Exp( -w / 50 );
		float bright = MathX.SmoothStep( 30, 240, speed );

		// the close flutter (the part that must follow them sample by sample, under the recorded bed): airy noise, brighter
		// the faster they fly, beating at a handful of wingbeat rates; a dense crowd blurs the beats into a steady hush
		float rate = 1800 + 7000 * bright;
		float l = Whisper( fr, rate, 1 ) * 0.6f + Whisper( fr, 700 + 900 * bright, 2 ) * 0.4f + Audio.Noise() * 0.1f * bright;
		float r = Whisper( fr, rate, 3 ) * 0.6f + Whisper( fr, 700 + 900 * bright, 4 ) * 0.4f + Audio.Noise() * 0.1f * bright;
		float beats = 0;
		for ( int k = 0; k < 6; k++ )
		{
			float hz = 15 + 4.3f * k + 2 * MathF.Sin( t * 0.31f + k );
			float s = 0.5f + 0.5f * MathF.Sin( MathF.Tau * hz * t + k * 1.7f );
			beats += s * s * s;
		}
		beats /= 6;
		float crowd = MathX.SmoothStep( 20, 260, w );
		float am = MathX.Lerp( 0.25f + 1.5f * beats, 0.75f + 0.3f * beats, crowd );
		float loud = near * near * am * (0.3f + 0.7f * bright) * 0.35f * (Watching ? 0.15f : 1);   // they hold their breath while they watch
		var sound = new Vector2( l * MathF.Sqrt( 0.5f * (1 - 0.8f * pan) ), r * MathF.Sqrt( 0.5f * (1 + 0.8f * pan) ) ) * loud;

		// under the settled rings they sound like rain: soft ticks, more of them the more of the ring is in step
		float rain = Gather * (0.3f + 0.7f * Sync) * near;
		for ( int layer = 0; layer < 3; layer++ )
		{
			float slot = 0.0042f + 0.0023f * layer;
			float bucket = MathF.Floor( t / slot );
			uint seed = Random.Hash( (uint)(int)bucket, (uint)(layer + 21) );
			if ( Random.Float( seed ) > rain * 0.75f ) continue;
			float a = t - bucket * slot;
			float hz = Random.Float( seed + 1, 1800, 5200 );
			float tick = MathF.Sin( MathF.Tau * hz * a ) * MathF.Exp( -a * 1100 );
			float side = Random.Float( seed + 2 ) * 2 - 1;
			sound += new Vector2( 1 - 0.6f * side, 1 + 0.6f * side ) * tick * 0.09f;
		}
		return sound * (1 - 0.5f * Duck) * Wake;
	}
}
