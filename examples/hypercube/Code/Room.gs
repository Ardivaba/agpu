/// <summary>
/// One room of the Hypercube: the shell every room shares (the Cube's room, ported). It owns the walls (drawn, felt and
/// heard through one function, Well()), the hatches between consecutive rooms, the room's number and name etched on its
/// walls, the signs and chevrons that lead the way 1 → 9, the arrival transition, the light and the hum, and whether the
/// room is awake. The room's show (a RoomShow on the same GameObject, Code/Rooms/*.gs) runs only while it is awake.
/// See ROOMS.md.
/// </summary>
[Title( "Room" ), Category( "Hypercube" ), Icon( "view_in_ar" )]
public sealed class Room : GpuComponent
{
	public const float Half = 192, HatchHalf = 48, Pitch = 416, G = 800;
	/// <summary>The wall hatches sit on the floor: their centre is this far above the room's centre (below it).</summary>
	public const float HatchZ = HatchHalf - Half;
	/// <summary>How near (inches) a visitor has to come to one of this room's open hatches, from either side, to wake it and open the door.</summary>
	public const float Reach = 170;
	static readonly Vector3 Down = new Vector3( 0, 0, -1 );
	public static readonly Vector3[] Faces =
		{ Vector3.Backward, Vector3.Forward, Vector3.Right, Vector3.Left, Vector3.Down, Vector3.Up };

	/// <summary>Where the room is in the tour, 1..9.</summary>
	[Property, Range( 1, 9 )] public int Number { get; set; } = 1;
	/// <summary>The room's name, 16 characters packed 4 to a float (base 40: tools/make-scene.mjs encode()). Read it with Char().</summary>
	[Property] public Vector4 Title { get; set; }
	[Property] public Color Tint { get; set; } = new Color( 1, 0.6f, 0.25f );
	[Property] public Vector3 Serial { get; set; } = new Vector3( 566, 472, 737 );
	[Property] public int Light { get; set; }
	/// <summary>The face (0 -X, 1 +X, 2 -Y, 3 +Y) whose hatch leads on to room Number + 1; -1 for the last room.</summary>
	[Property] public int Next { get; set; } = -1;
	/// <summary>The face whose hatch leads back to room Number - 1; -1 for the first room.</summary>
	[Property] public int Prev { get; set; } = -1;
	/// <summary>The walls are the Cube's soft membrane for this room's bodies (spheres): holes, bounces, the room's gravity.</summary>
	[Property] public bool Soft { get; set; }
	/// <summary>How far Danger climbs while visitors are inside (0: a calm room; the Cell's walls breathe and redden).</summary>
	[Property, Range( 0, 1 )] public float Dread { get; set; }
	/// <summary>A wall (face) that shows view camera WindowView instead of its panels while the room is awake; -1 none.</summary>
	[Property] public int Window { get; set; } = -1;
	[Property, Range( 0, 7 )] public int WindowView { get; set; }
	/// <summary>
	/// The room has no floor (The Fractal): the walls stop at the floor's edge, the visitor falls, and the column under the
	/// room (down 1500 in) still belongs to it. The hatch tunnels keep their floors.
	/// </summary>
	[Property] public bool Pit { get; set; }
	public const float PitDepth = 1500;
	/// <summary>
	/// A gap in the floor (PUZZLES.md 0): local x min, x max, y min, y max (zero: none). Like Pit, but only there: the
	/// walls don't hold the floor inside it, the mesh drops it, and the column under it (PitDepth) is still the room's.
	/// A visitor who falls 300 in below the floor dies (Visitor).
	/// </summary>
	[Property] public Vector4 FloorGap { get; set; }
	/// <summary>The room has a puzzle: its next hatch stays shut until the show solves it (RoomShow.Solve).</summary>
	[Property] public bool Puzzle { get; set; }
	/// <summary>The puzzle is solved (or there is none): the next hatch opens as you come near it, as before.</summary>
	[State] public bool Solved;
	// ---- the Cell's puzzle (PUZZLES.md 1, "Feed it"): the soft walls eat balls sunk deep in a floor hole and spit them
	// back from the ceiling; every one eaten feeds the room (Danger down). In a puzzle room with Dread, Danger climbs on
	// its own while someone is inside and the puzzle isn't solved; at 1 the walls bite (Bite, from the show)
	/// <summary>Balls the floor has eaten since the room was made (the Cell's Progress reads it; kept across deaths).</summary>
	[State] public int Eaten;
	/// <summary>When the walls last bit (the swell: Throb x20 for 0.6 s).</summary>
	/// <summary>When the walls last bit (the swell: Throb x20 for 0.6 s).</summary>
	public float BiteAt => Stamps.y;
	[State, Size( 8 )] int[] EatSlots;
	// ---- the Cell's mouth (PUZZLES.md 1): a glowing ring on the soft surface; a ball that touches its disc is swallowed.
	// It reopens at the next spot after each feed (MouthSpot: the floor, then the lower walls)
	/// <summary>The mouth: xyz its centre (room axes, on the surface), w when it (re)opens.</summary>
	[State] public Vector4 Mouth = new Vector4( 0, -115, -Half, 0 );
	/// <summary>The punch at a ball (Visitor): where it came from, and its direction (w: when; -100 none).</summary>
	[State] Vector3 PunchFrom;
	[State] Vector4 Punch = new Vector4( 0, 0, 0, -100 );
	/// <summary>The last launched ball: x its body, y its closest pass by the mouth, z when it was launched (-100 none).</summary>
	[State] Vector4 Shot = new Vector4( -1, 1000, -100, 0 );
	/// <summary>Shots: x balls he launched, y near misses at the mouth, z the demonstration's flick (its eat is free), w the last near miss.</summary>
	[State] public Vector4 Shots = new Vector4( 0, 0, -100, -100 );
	/// <summary>The resting ball nearest the mouth (room axes: the hint ladder's line of light).</summary>
	[State] Vector3 Nearest;
	/// <summary>The mouth's radius (in).</summary>
	public const float MouthR = 30;
	/// <summary>Seconds of nobody feeding it from 0 to 1 (the Cell's clock).</summary>
	public const float HungerSeconds = 70;
	/// <summary>Times (packed): x the locked hatch last rattled, y the walls last bit, z the wall clock last changed, w the walls last exhaled (fed).</summary>
	[State] Vector4 Stamps = new Vector4( -100, -100, -100, -100 );
	[Property] public Texture Digits { get; set; } = "textures/digits.png";
	[Property] public Texture Glyphs { get; set; } = "textures/glyphs.png";
	[Property, Wrap( "repeat" )] public Texture Grime { get; set; } = "textures/grime.png";

	// ---- awake (the show runs) and who is here
	[State] public bool Awake;
	/// <summary>0 asleep .. 1 awake: rises in 0.4 s as a visitor comes near, falls in 1 s after they leave.</summary>
	[State] public float Wake;
	[State] public int Occupants;
	/// <summary>Flags (packed): 1 fell asleep this tick (a soft room stills its bodies once), 2 was solved last tick, 4 rescan the members,
	/// 8 skipped, 16 hungry, 32 intimate, 64 the Cell's demonstration is wanted, 256 &lt;&lt; h hole h has eaten its ball, 4096 &lt;&lt; h hole h is the demonstration's.</summary>
	[State] int Flags = 4;
	[State] public float Danger;
	/// <summary>The show's Silence (RoomShow.Silence: room 9's blackout), mirrored each tick for the audio.</summary>
	[State] public float Silent;
	[State, Size( 6 )] public float[] Hatch;
	// the neighbours' texts, gathered at start (Texts: 0 next's name, 1 previous's name, 2 next's tag, 3 next's risk line,
	// 4 previous's tag, 5 previous's risk line) and the lengths of the lines drawn (Lengths: 0 Title, 1 Tag, 2-5 as Texts)
	// (packed: a component has at most 64 fields, comp.h COMP_MAX_FIELDS)
	[State, Size( 6 )] int[] Lengths;
	// ---- the hatch plates: an equipment tag, never the room's name (the name shows only on arrival, in the title card).
	// Three lines per room, from one table (tools/make-scene.mjs SERIALS): "CHAMBER 07", "HX-0773-X CL VII", a risk line
	/// <summary>The plate's tag and risk lines, packed like Title (16 characters each); its first line, CHAMBER 0N, is the number.</summary>
	// the serial table (one row per room, Number - 1): the plate's tag and its risk line, packed like Title; and their lengths
	static readonly Vector4[] Tags = {
		new Vector4( 1852168, 444350, 19320, 9 ),   // HX-131-F CL I
		new Vector4( 1916168, 444591, 19320, 369 ),   // HX-247-F CL II
		new Vector4( 1980168, 764672, 19320, 14769 ),   // HX-359-K CL III
		new Vector4( 2044168, 764628, 19320, 889 ),   // HX-418-K CL IV
		new Vector4( 2108168, 1212393, 19320, 22 ),   // HX-562-R CL V
		new Vector4( 2172168, 1212587, 19320, 382 ),   // HX-607-R CL VI
		new Vector4( 2236168, 1596434, 19320, 14782 ),   // HX-773-X CL VII
		new Vector4( 2300168, 1596555, 19320, 590782 ),   // HX-886-X CL VIII
		new Vector4( 2364168, 1724676, 19320, 969 ),   // HX-999-Z CL IX
	};
	static readonly Vector4[] Risks = {
		new Vector4( 734778, 856560, 770169, 0 ),   // RISK NOMINAL
		new Vector4( 734778, 196840, 352645, 4 ),   // RISK ACCEPTED
		new Vector4( 734778, 1304560, 472480, 6607 ),   // RISK NOT LOGGED
		new Vector4( 734778, 151240, 279255, 165 ),   // RISK UNBOUNDED
		new Vector4( 734778, 1288720, 342761, 4 ),   // RISK RETAINED
		new Vector4( 734778, 855240, 1374445, 6618 ),   // RISK UNMEASURED
		new Vector4( 1437659, 770489, 727240, 933414 ),   // SURVIVAL UNKNOWN
		new Vector4( 896604, 1152815, 1176125, 4 ),   // DO NOT RECORD
		new Vector4( 1152614, 1186405, 979214, 264287 ),   // NO RETURN LOGGED
	};
	static readonly int[] TagLengths = { 13, 14, 15, 14, 13, 14, 15, 16, 14 };
	static readonly int[] RiskLengths = { 12, 13, 15, 14, 13, 15, 16, 13, 16 };

	// ---- the soft walls (the Cube's)
	[State, Size( 4 )] public Vector3[] Holes;
	[State, Size( 4 )] public float[] HoleAge;
	[State] public int NextHole;
	[State] float Deepest;
	[Local] int Substep;
	/// <summary>The room's clock rate: 1 real time, below 1 slow motion, negative runs the room backwards (SetClock).</summary>
	[State] public float TimeScale = 1;
	/// <summary>x: last tick's TimeScale, y: the clock the show asked for (SetClock).</summary>
	[State] Vector2 ClockKeep = new Vector2( 1, 1 );
	[State] public float Clock;
	[State] float Bulge;
	[State, Size( 4 )] Vector3[] Hearts;
	// ---- what the room's show and the narrator ask of the shell (messages: ShowHatch, SetMood, SetAsked, SetWallClock)
	/// <summary>How far the show wants each hatch open (0..1; Opens/OpenHatch). A hatch is passable above 0.98.</summary>
	[State, Size( 6 )] public float[] ShowHatch;
	/// <summary>The narrator: Duck (0..1) quietens the room's audio by up to half; Warmth (0..1) warms its colour by up to 10%.</summary>
	[State] public Vector2 Mood;
	public float Duck => Mood.x;
	public float Warmth => Mood.y;
	/// <summary>The narrator has asked its question (room 9's handshake: the Singularity reads it).</summary>
	[State] public bool Asked;
	/// <summary>The wall clock, in minutes past midnight: stuck at 4:40 (280) everywhere; room 9 sets 4:41 after the unfold.</summary>
	[State] public int WallClock = 280;
	public float WallClockAt => Stamps.z;
	/// <summary>Soft rooms: how many balls have sunk deep into a floor hole (the floor "ate" them), counted each tick.</summary>
	// ---- the soft walls' bodies: a list of the slots in or near the room, rebuilt by a scan spread over the substeps
	// (ScanPerStep slots each, a cheap box test), and in one go when the room wakes, so the per-sphere work (Contains,
	// Push, Well) runs for the room's own bodies only, never for every slot up to the physics high-water mark
	public const int MaxMembers = 384, ScanPerStep = 256, MaxSlots = 32768;
	[State, Size( 384 )] int[] Members;
	[State, Size( 384 )] int[] Found;
	/// <summary>Counters (packed): 0 members, 1 found by the scan, 2 the scan's cursor, 3 balls eaten this tick, 4 bounces, 5 hearts, 6 the locked sign's hum segment.</summary>
	[State, Size( 8 )] int[] Counts;
	// the hardest ball impacts on the soft walls since the last tick (played by OnFixedUpdate: at most 4 a tick)
	[State, Size( 4 )] Vector3[] BouncePos;
	[State, Size( 4 )] float[] BounceSpeed;
	// ---- this machine's camera
	[Local] public float Presence;          // the camera is in this room (0..1, eased)
	[Local] float ArrivedAt = -100;         // when the camera came in (the transition and the title card)
	[Local] bool CameraHere;

	protected override void OnStart()
	{
		for ( int i = 0; i < 4; i++ ) HoleAge[i] = 99;
		foreach ( var room in Scene.All<Room>() )
		{
		}
		Lengths[0] = LengthOf( Title );
	}

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		int inside = 0;
		bool near = false;
		Counts[5] = 0;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Alive ) continue;
			if ( Contains( v.Centre ) ) inside++;
			else near = near || NearHatch( v.Centre );
			if ( Counts[5] < 4 && v.Centre.Distance( WorldPosition ) < Pitch + 64 ) { Hearts[Counts[5]] = v.Centre; Counts[5]++; }
		}
		Occupants = inside;
		bool awake = inside > 0 || near;
		Flags = Soft && Awake && !awake ? Flags | 1 : Flags & ~1;
		if ( awake && !Awake ) Flags |= 4;
		Awake = awake;
		Wake = Wake.Approach( awake ? 1 : 0, dt * (awake ? 2.5f : 1) );

		if ( Puzzle && Soft && Dread > 0 && !Solved && inside > 0 && (Flags & 16) != 0 ) Danger = MathF.Min( Danger + dt / HungerSeconds, 1 );   // hungry (the show: past the safe spot)
		else if ( Puzzle && Soft && Dread > 0 && !Solved && inside > 0 ) { }   // he's at the door: it waits
		else if ( Puzzle && Soft && Dread > 0 && Solved ) Danger = MathF.Max( Danger - dt * 0.3f, 0 );                   // fed: it calms
		else Danger = (Danger + 0.1f * (Dread * MathF.Min( inside, 2 ) * 0.5f - Danger) * dt).Clamp( 0, 1 );
		// the balls the walls swallowed this tick: back in from the ceiling, and the room is fed
		for ( int k = 0; k < 8; k++ )
		{
			if ( k >= Counts[3] ) break;
			int slot = EatSlots[k];
			bool free = slot < 0;                     // the demonstration's ball: shown, not counted
			var b = BodyAt( free ? -1 - slot : slot );
			uint seed = (uint)(Eaten * 8 + k) + (free ? 977u : 0u);
			// back in from the ceiling, over the way from the door to the next mouth (the room hands him his next shot)
			var lane = Puzzle && Dread > 0 && Eaten + (free ? 0 : 1) < 5 ? Vector3.Lerp( ArrivalFloor(), MouthFloor( MouthSpot( Eaten + (free ? 0 : 1) ) ), 0.5f ) : Vector3.Zero;
			var drop = WorldPosition + new Vector3( lane.x + (Random.Float( Random.Hash( seed, 3u ) ) - 0.5f) * 4, lane.y + (Random.Float( Random.Hash( seed, 5u ) ) - 0.5f) * 4, Half - 30 );
			b.SetTransform( drop, Rotation.Identity );
			b.SetVelocity( Vector3.Zero, Vector3.Zero );
			if ( !free ) { Eaten++; Danger = MathF.Max( Danger - 0.15f, 0.05f ); }
			if ( (free ? -1 - slot : slot) == (int)Shot.x ) Shot.z = -100;   // that shot went in
			var gulp = WorldPosition + new Vector3( Mouth.x, Mouth.y, Mouth.z );
			Sfx.At( Sfx.FloorGulp, (uint)Eaten + 40u, gulp, 1, 0.75f );        // the big gulp, at the mouth
			Mouth = new Vector4( MouthSpot( Eaten ), Time.Now + 1.4f );        // it closes, and opens again over there
			Flags &= ~256;
			Stamps.w = Time.Now;   // the walls exhale: they pull back from him for a moment
			Counts[7] = 0;
		}
		Counts[3] = 0;
		// a launched ball that came close to the mouth and didn't go in: a near miss (the narrator's "almost")
		if ( Shot.z > -50 && Time.Now - Shot.z > 2.5f )
		{
			if ( Shot.y < MouthR + 45 ) { Shots.y++; Shots.w = Time.Now; }
			Shot.z = -100;
		}
		ClockKeep.x = TimeScale;
		TimeScale = ClockKeep.y;
		for ( int f = 0; f < 6; f++ )
		{
			float was = Hatch[f];
			Hatch[f] = Hatch[f].Approach( MathF.Max( Opens( f ) ? 1 : 0, ShowHatch[f] ), dt * (Opens( f ) ? 2.5f : 1.5f) );
			// the doors' sound: a shared doorway plays once, from the lower-numbered room (f != Prev)
			if ( f != Prev && was <= 0.001f && Hatch[f] > 0.001f ) Sfx.At( Sfx.HatchOpen, (uint)(Number * 6 + f) + Sfx.Tick, Door( f ), Sfx.Duck( Duck ) );
			if ( f != Prev && was >= 0.999f && Hatch[f] < 0.999f ) Sfx.At( Sfx.HatchClose, (uint)(Number * 6 + f) + Sfx.Tick, Door( f ), Sfx.Duck( Duck ) );
		}
		for ( int i = 0; i < 4; i++ ) HoleAge[i] = MathF.Max( HoleAge[i] + dt * TimeScale, 0 );
		Clock += dt * TimeScale;
		for ( int b = 0; b < 4; b++ )
		{
			if ( b >= Counts[4] ) break;
			Sfx.At( Sfx.BallBounce, (uint)b + Sfx.Tick, BouncePos[b], MathF.Min( BounceSpeed[b] / 700, 1 ) * Sfx.DuckLight( Duck ) );
		}
		Counts[4] = 0;
		// the puzzle's lock: the solve unlocks with a sound at the door; a visitor at the shut door hears it rattle
		if ( Solved && (Flags & 2) == 0 && Next >= 0 && Skipped ) Sfx.Play2D( Sfx.Solved, (uint)Number, 0.9f );   // a skip unlocks with the solve's sound (a real solve plays it in RoomShow.Solve)
		Flags = Solved ? Flags | 2 : Flags & ~2;
		int hum = (int)(Time.Now / Sfx.SegPeriod);
		if ( Locked && Next >= 0 && Occupants > 0 && hum != Counts[6] ) { Counts[6] = hum; Sfx.SegAt( Sfx.SignHumSeg, hum, Door( Next ), 0.4f, 1, 700 ); }
		if ( Locked && Next >= 0 && Time.Now - Stamps.x > 2 )
			foreach ( var v in Scene.All<Visitor>() )
				if ( v.Living && v.Centre.Distance( Door( Next ) ) < 70 ) { Stamps.x = Time.Now; Sfx.At( Sfx.Locked, Sfx.Tick, Door( Next ), 1 ); }
		var show = GetComponent<RoomShow>();
		Silent = show.IsValid() ? show.Silence : 0;
		Substep = 0;
		Deepest = 0;
		foreach ( var room in Scene.All<Room>() )
		{
			float apart = room.WorldPosition.Distance( WorldPosition );
			if ( apart > 1 && apart < Pitch * 1.2f ) Deepest = MathF.Max( Deepest, room.Sink() );
		}
		Bulge = Sink() + Danger * 14 + 2;
	}

	/// <summary>The centre of the hatch in face f (world).</summary>
	public Vector3 Door( int f ) => WorldPosition + Faces[f] * Half + HatchCentre( f );

	/// <summary>Where a face's hatch sits across the face (room axes): the wall hatches on the floor, the others in the middle.</summary>
	public static Vector3 HatchCentre( int f ) => f < 4 ? new Vector3( 0, 0, HatchZ ) : Vector3.Zero;

	/// <summary>A hatch on the tour (to the next or the previous room): the only ones that open.</summary>
	public bool OnTour( int f ) => f == Next || f == Prev;

	bool NearHatch( Vector3 p ) =>
		Next >= 0 && p.Distance( Door( Next ) ) < Reach || Prev >= 0 && p.Distance( Door( Prev ) ) < Reach;

	/// <summary>A tour hatch opens while a visitor is near it (from either side: both rooms' doors slide open together).</summary>
	bool Opens( int f )
	{
		if ( !OnTour( f ) || f == Next && Locked ) return false;
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Alive && v.Centre.Distance( Door( f ) ) < Reach + 30 ) return true;
		return false;
	}

	public bool IsOpen( int face ) => Hatch[face] > 0.98f;

	/// <summary>The next hatch is shut by the puzzle (Puzzle and not yet Solved).</summary>
	public bool Locked => Puzzle && !Solved;

	/// <summary>l (room axes) is over the floor gap.</summary>
	public bool InGap( Vector3 l ) =>
		FloorGap.y > FloorGap.x && l.x > FloorGap.x && l.x < FloorGap.y && l.y > FloorGap.z && l.y < FloorGap.w;

	/// <summary>How far this room's holes can sink its walls right now: the bound of Well.</summary>
	public float Sink()
	{
		float reach = 0;
		for ( int i = 0; i < 4; i++ )
			if ( HoleAge[i] < 30 ) reach += 82 * MathF.Exp( -1.2f * MathF.Max( HoleAge[i], 0 ) );
		return reach;
	}

	/// <summary>
	/// How deep the wall at p has sunk, `later` seconds from now: every hole is a damped drumskin with a ripple.
	/// The walls draw this, balls and visitors bounce on it, the screen bends round it, the sound rings with it.
	/// </summary>
	public float Well( Vector3 p, float later )
	{
		float sunk = 0;
		for ( int i = 0; i < 4; i++ )
		{
			float a = HoleAge[i] + later * TimeScale, d = (p - WorldPosition - Holes[i]).Length;
			if ( a < 0 || a > 30 ) continue;
			float drum = 70 * MathF.Sin( 8 * a ) * MathF.Exp( -d * d / 5000 );
			float ripple = 12 * MathF.Sin( d / 14 - 12 * a ) * (1 - MathX.SmoothStep( 0, 40, d - 200 * a ));
			sunk += (drum + ripple) * MathF.Exp( -1.2f * a );
		}
		return sunk * Held( p );
	}

	/// <summary>
	/// A drumskin is held by its frame: the walls stay still along the room's edges and round each hatch (the wall
	/// hatches sit on the floor), and sink freely in between.
	/// </summary>
	float Held( Vector3 p )
	{
		var c = p - WorldPosition;
		var a = c.Abs();
		float u = c.x, v = c.y, hv = 0;
		if ( a.x >= a.y && a.x >= a.z ) { u = c.y; v = c.z; hv = HatchZ; }
		else if ( a.y >= a.z ) { u = c.x; v = c.z; hv = HatchZ; }
		float frame = MathF.Max( MathF.Abs( u ), MathF.Abs( v - hv ) ) - HatchHalf;
		float edge = Half - MathF.Max( MathF.Abs( u ), MathF.Abs( v ) );
		return MathX.SmoothStep( 0, 40, frame ) * MathX.SmoothStep( 0, 40, edge );
	}

	/// <summary>How far the wall at p swells into the room, `later` seconds from now: with Danger the walls breathe towards nearby visitors.</summary>
	public float Throb( Vector3 p, float later )
	{
		if ( Danger < 0.01f ) return 0;
		float swell = 0, t = Clock + later * TimeScale;
		for ( int i = 0; i < Counts[5]; i++ )
		{
			float d = Hearts[i].Distance( p );
			if ( d > 255 ) continue;
			float near = MathF.Exp( -d * d / 14000 ) * MathX.SmoothStep( 30, 90, d );
			swell += Danger * 7 * ThrobGain() * near * (1 + MathF.Sin( d * 0.12f - t * 7 ));
		}
		// fed: the walls exhale, pulling back from wherever they were for 0.9 s
		float fed = Time.Now - Stamps.w;
		bool big = Counts[7] != 0;                       // the solve's long exhale: 60 in over 1.5 s; a ball: 20 in over 0.9 s
		float span = big ? 1.5f : 0.9f;
		if ( Puzzle && fed >= 0 && fed < span ) swell -= (big ? 60 : 20) * MathF.Sin( fed / span * MathF.PI ) * Held( p );
		return swell * Held( p );
	}

	/// <summary>Where a sphere at p (radius r) has to be to stay inside the walls: open hatches, wells, the throb and all.</summary>
	public Vector3 Push( Vector3 p, float r, float later )
	{
		var c = p - WorldPosition;
		float k = HatchHalf - r;
		for ( int f = 0; f < 6; f++ )
		{
			var n = Faces[f];
			float depth = c.Dot( n );
			var across = c - n * depth;
			if ( depth < Half - r - Bulge ) continue;   // far from this wall: nothing it does reaches p
			if ( f == 4 && Pit && MathF.Max( MathF.Abs( c.x ), MathF.Abs( c.y ) ) < Half ) continue;   // no floor (but in the tunnels)
			if ( f == 4 && InGap( c ) ) continue;                                                        // a gap in the floor
			var off = across - HatchCentre( f );
			// a wall hatch's sill is the floor: its opening reaches on down (the floor, face 4, holds the feet up in the tunnel)
			float lo = f < 4 ? -Half : -k;
			bool hatch = IsOpen( f ) && MathF.Max( MathF.Abs( off.x ), MathF.Abs( off.y ) ) < k && off.z < k && off.z > lo;
			if ( IsOpen( f ) && depth > Half )
				across = HatchCentre( f ) + new Vector3( Math.Clamp( off.x, -k, k ), Math.Clamp( off.y, -k, k ), Math.Clamp( off.z, lo, k ) );
			else if ( !hatch )
			{
				var wall = WorldPosition + across + n * Half;
				depth = MathF.Min( depth, Half - r + Well( wall, later ) - Throb( wall, later ) );
			}
			c = n * depth + across;
		}
		return WorldPosition + c;
	}

	/// <summary>Punch a bouncy hole where `local` (room axes) hit the wall (soft rooms; the visitor's left click).</summary>
	[Rpc]
	public void Dent( Vector3 local )
	{
		if ( Time.Now - Shot.z < 0.1f ) return;   // the punch hit a ball instead (PunchBall)
		var a = local.Abs();
		var axis = a.x >= a.y && a.x >= a.z ? new Vector3( 1, 0, 0 ) : a.y >= a.z ? new Vector3( 0, 1, 0 ) : new Vector3( 0, 0, 1 );
		var across = local - axis * local.Dot( axis );
		var c = across.Abs();
		float frame = MathF.Max( MathF.Max( c.x, c.y ), c.z );
		if ( frame < 1 ) { across = Vector3.One - axis; frame = 1; }
		Holes[NextHole] = across * (Math.Clamp( frame, HatchHalf + 30, Half - 50 ) / frame) + axis * local.Dot( axis );
		HoleAge[NextHole] = 0;
		NextHole = (NextHole + 1) % 4;
	}

	[Rpc( To = Rpc.Host )] public void Provoke() => Danger = MathF.Min( Danger + 0.25f, 1 );

	/// <summary>The walls bite (the Cell, at Danger 1): they swell in hard for 0.6 s.</summary>
	[Message] public void Bite() { Stamps.y = Time.Now; Mouth.w = MathF.Max( Mouth.w, Time.Now + 5 ); }   // the mouth shuts while it bites, sated for 5 s

	/// <summary>Let Danger climb on its own (the Cell, once he's past its safe spot), or not.</summary>
	[Message] public void SetHungry( bool hungry ) => Flags = hungry ? Flags | 16 : Flags & ~16;

	/// <summary>The walls exhale (the Cell's solve: 60 in over 1.5 s; Counts[7] marks the long one).</summary>
	[Message]
	public void Exhale()
	{
		Stamps.w = Time.Now;
		Counts[7] = 1;
	}

	/// <summary>The Cell's free demonstration (PACING.md 4, room 1): the room flicks a resting ball into its own mouth. It
	/// doesn't count towards Eaten.</summary>
	[Message] public void Demo() => Flags |= 64;

	/// <summary>The hint ladder's cue on the mouth (the Cell's OnNudge): 0 none, 1 it flares, 2 also a line of light from the nearest ball.</summary>
	[Message] public void SetMouthCue( int cue ) => Flags = (Flags & ~(512 | 1024)) | (cue >= 1 ? 512 : 0) | (cue >= 2 ? 1024 : 0);

	/// <summary>He punched at a ball (left mouse, Visitor): the first ball along the ray is launched along his look.</summary>
	[Rpc]
	public void PunchBall( Vector3 from, Vector3 dir )
	{
		PunchFrom = from;
		Punch = new Vector4( dir.x, dir.y, dir.z, Time.Now );
	}

	/// <summary>The mouth is open (it closes for 1.4 s after each feed, and once the room is fed).</summary>
	public bool MouthOpen => Puzzle && Dread > 0 && !Solved && Time.Now >= Mouth.w;
	/// <summary>Mouth k's centre (room axes): three floor spots, then two low on the walls, each harder to reach.</summary>
	public static Vector3 MouthSpot( int k ) => k <= 0 ? new Vector3( 0, -115, -Half ) : k == 1 ? new Vector3( 70, 100, -Half )
		: k == 2 ? new Vector3( 120, -10, -Half ) : k == 3 ? new Vector3( 100, Half, -Half + 22 ) : new Vector3( Half, 110, -Half + 22 );
	/// <summary>Where a mouth meets the floor (a wall mouth sits on the seam: 25 in out from its wall), room axes.</summary>
	public static Vector3 MouthFloor( Vector3 c ) => c.z < -Half + 1 ? c : new Vector3( c.x, c.y, -Half ) + MouthNormal( c ) * 25;
	/// <summary>The arrival spot on the floor (room axes): 70 in in from the hatch he came in by (as InSafeSpot).</summary>
	public Vector3 ArrivalFloor()
	{
		var back = Prev >= 0 ? Faces[Prev] : Faces[Math.Max( Next, 0 )] * -1;
		return new Vector3( back.x, back.y, 0 ) * (Half - 70) + new Vector3( 0, 0, -Half );
	}
	/// <summary>The surface normal at a mouth centre (into the room).</summary>
	public static Vector3 MouthNormal( Vector3 c ) => c.z < -Half + 1 ? new Vector3( 0, 0, 1 ) : MathF.Abs( c.x ) > Half - 1 ? new Vector3( -MathF.Sign( c.x ), 0, 0 ) : new Vector3( 0, -MathF.Sign( c.y ), 0 );

	/// <summary>Set Danger (the Cell: after a bite, and on its reset).</summary>
	[Message] public void SetDanger( float danger ) => Danger = MathX.Clamp( danger, 0, 1 );

	[Glsl( "uint({0})" )] static Rigidbody BodyAt( int index ) => default;

	/// <summary>How hard the walls breathe: x1, up to x6 past Danger 0.85, x20 in a bite.</summary>
	float ThrobGain()
	{
		float bite = Time.Now - BiteAt;
		float biting = bite >= 0 && bite < 0.6f ? MathF.Sin( bite / 0.6f * MathF.PI ) : 0;
		return 1 + 5 * MathX.SmoothStep( 0.85f, 1, Danger ) + 19 * biting;
	}

	/// <summary>
	/// A show sets the room's clock: 1 real time, 0.2 slow motion, -1 backwards (the soft walls' bodies turn round and
	/// retrace their flight; the holes ring backwards). Applied at the start of the next tick.
	/// </summary>
	[Message]
	public void SetClock( float scale ) => ClockKeep.y = MathF.Abs( scale ) < 0.05f ? 0.05f * MathF.Sign( scale + 1e-6f ) : scale;

	/// <summary>The show opens (0..1) or shuts (0) the hatch in face f (any face: Flood pours through the ceiling, drains through the floor). RoomShow.OpenHatch sends it.</summary>
	[Message] public void SetHatch( int face, float open ) => ShowHatch[face] = MathX.Clamp( open, 0, 1 );

	/// <summary>The show solved the puzzle (RoomShow.Solve), or a debug cheat did (ForceSolve): the next hatch unlocks.</summary>
	[Message] public void SetSolved( bool solved ) => Solved = solved;

	/// <summary>Debug (N, the guide): solve this room's puzzle so the guide can walk on.</summary>
	[Message] public void ForceSolve() => Solved = true;

	/// <summary>The narrator's skip (he took her offer): solved, marked Skipped (ASSISTED in the lab report).</summary>
	[Message]
	public void Skip()
	{
		Solved = true;
		Flags |= 8;
	}

	/// <summary>The room was skipped (Skip).</summary>
	public bool Skipped => (Flags & 8) != 0;

	/// <summary>The narrator's mood for this room: Duck (0..1) quietens it, Warmth (0..1) warms its light and seams.</summary>
	[Message]
	public void SetMood( float duck, float warmth )
	{
		Mood = new Vector2( MathX.Clamp( duck, 0, 1 ), MathX.Clamp( warmth, 0, 1 ) );
	}

	/// <summary>The narrator asked (or withdrew) its question in this room: the show reads Asked (room 9's handshake).</summary>
	[Message] public void SetAsked( bool asked ) => Asked = asked;

	/// <summary>The narrator's intimate lines (PACING.md 6.1): beds x0.15, non-essential one-shots x0.6 in the shows.</summary>
	[Message] public void SetIntimate( bool intimate ) => Flags = intimate ? Flags | 32 : Flags & ~32;

	/// <summary>The narrator is Intimate (SetIntimate).</summary>
	public bool Intimate => (Flags & 32) != 0;

	/// <summary>Set the wall clock (minutes past midnight). It flips to the new time with a flicker.</summary>
	[Message]
	public void SetWallClock( int minutes )
	{
		if ( minutes == WallClock ) return;
		WallClock = minutes;
		Stamps.z = Time.Now;
	}

	/// <summary>
	/// p is this room's: its own cell, plus the hollow of its sunken walls where a deep hole reaches past the cell (and
	/// minus the hollows of its neighbours' holes). Exactly one room owns every point (visitors, bodies, the camera).
	/// </summary>
	public bool Contains( Vector3 p )
	{
		var l = (p - WorldPosition).Abs();
		if ( Pit && p.z < WorldPosition.z - Half && p.z > WorldPosition.z - Half - PitDepth && MathF.Max( l.x, l.y ) < Pitch / 2 ) return true;
		if ( p.z < WorldPosition.z - Half && p.z > WorldPosition.z - Half - PitDepth && InGap( p - WorldPosition ) ) return true;
		float depth = MathF.Max( MathF.Max( l.x, l.y ), l.z );
		if ( depth >= Pitch / 2 ) return InHollow( p );
		if ( depth < Pitch / 2 - 4 - Deepest ) return true;
		foreach ( var room in Scene.All<Room>() )
			if ( room.InHollow( p ) ) return false;
		return true;
	}

	public bool InHollow( Vector3 p )
	{
		var c = p - WorldPosition;
		var l = c.Abs();
		float depth = MathF.Max( MathF.Max( l.x, l.y ), l.z );
		if ( depth < Pitch / 2 || depth > Half + 100 ) return false;
		var n = l.x >= depth ? new Vector3( MathF.Sign( c.x ), 0, 0 ) : l.y >= depth ? new Vector3( 0, MathF.Sign( c.y ), 0 ) : new Vector3( 0, 0, MathF.Sign( c.z ) );
		return depth < Half + 16 + Well( p - n * (depth - Half), 0 );
	}

	bool Swallowed( Vector3 p )
	{
		foreach ( var room in Scene.All<Room>() )
			if ( room.InHollow( p ) ) return true;
		return false;
	}

	/// <summary>
	/// The soft walls (Soft rooms, while awake): the room's gravity on its spheres, the membrane they bounce off, the
	/// room's clock (slow motion, backwards). A room falling asleep stills its bodies once, so nothing drifts while no
	/// one watches. Rooms that aren't soft cost nothing here.
	/// </summary>
	protected override void OnPhysicsStep()
	{
		if ( !Soft || !Awake && (Flags & 1) == 0 ) return;
		float h = PhysicsStep.Delta;
		Substep++;
		float at = MathF.Min( Substep * h - Time.FixedDelta, 0 );
		bool turn = Substep == 1 && TimeScale * ClockKeep.x < 0;
		float k = TimeScale, ease = MathF.Pow( MathF.Abs( TimeScale ) / MathF.Max( MathF.Abs( ClockKeep.x ), 0.01f ), h / Time.FixedDelta );
		Scan();
		var aim = new Vector3( Punch.x, Punch.y, Punch.z );
		int best = -1;
		float bestT = 1e9f, nearest = 1e9f;
		var mouth = new Vector3( Mouth.x, Mouth.y, Mouth.z );
		var mn = MouthNormal( mouth );
		for ( int m = 0; m < MaxMembers; m++ )
		{
			if ( m >= Counts[0] ) break;
			int i = Members[m];
			if ( i >= PhysicsStep.BodyCount ) continue;
			var body = PhysicsStep.Body( i );
			var q = body.Position;
			if ( body.Mass <= 0 || body.Rigidbody.IsBox || !Contains( q ) ) continue;
			if ( (Flags & 1) != 0 ) { body.Velocity = Vector3.Zero; body.AngularVelocity = Vector3.Zero; continue; }
			var l = q - WorldPosition;
			var off = l - mouth;
			float above = off.Dot( mn ), across = (off - mn * above).Length;
			bool resting = body.Velocity.Length < 40 && l.z < -Half + body.Radius + 4;
			if ( Substep == 1 && Punch.w > -50 )
			{
				// the punch: the first ball along his look (within its radius + 9 in of the ray) is the one he hit
				float t = (q - PunchFrom).Dot( aim );
				if ( t > 0 && t < bestT && (q - PunchFrom - aim * t).Length < body.Radius + 9 ) { best = i; bestT = t; }
			}
			if ( Substep == 1 && resting && across < nearest ) { nearest = across; Nearest = l; }
			if ( Substep == 1 && (Flags & 64) != 0 && MouthOpen && resting && off.WithZ( 0 ).Length > 70 && off.WithZ( 0 ).Length < 240 )
			{
				// the demonstration: the room flicks this ball into its own mouth (lofted: it lands on the disc 0.9 s later)
				body.Velocity = (-off).WithZ( 0 ) / 0.9f - Down * (0.5f * G * 0.9f);
				Shots.z = Time.Now;
				Flags &= ~64;
			}
			// the mouth: a ball low over its disc (a hopping ball counts: within 24 in of the surface, well inside the ring) is
			// swallowed, one per opening: only his shot (the ball he last punched, for 2.5 s) or the demonstration's, so a ball
			// knocked about by a bite or a dent never feeds it by accident; its lip sucks his shot in a little as it passes
			if ( Substep == 1 && MouthOpen && (Flags & 256) == 0 && Counts[3] < 8 && (i == (int)Shot.x && Shot.z > -50 || Time.Now - Shots.z < 2.5f) && above < body.Radius + 24 && above > -body.Radius - 30 && across < MouthR - 0.3f * body.Radius )
			{
				Flags |= 256;
				EatSlots[Counts[3]] = Time.Now - Shots.z < 2.5f ? -1 - i : i;   // the demonstration's ball is free
				if ( Time.Now - Shots.z < 2.5f ) Shots.z = -100;
				Counts[3]++;
			}
			if ( Substep == 1 && i == (int)Shot.x && Shot.z > -50 && above < 60 ) Shot.y = MathF.Min( Shot.y, across );
			if ( turn ) { body.Velocity = -body.Velocity; body.AngularVelocity = -body.AngularVelocity; }
			if ( ease != 1 ) { body.Velocity = body.Velocity * ease; body.AngularVelocity = body.AngularVelocity * ease; }
			var rattle = new Vector3( MathF.Sin( i + Time.Now * 31 ), MathF.Cos( i + Time.Now * 37 ), 0 );
			var fall = new Vector3( Slope( q, Vector3.Forward, at ), Slope( q, Vector3.Left, at ), Slope( q, Vector3.Up, at ) );
			var lip = MouthOpen && i == (int)Shot.x && Shot.z > -50 && above < 50 && across > 1 && across < MouthR + 24 ? (mn * above - off).Normal * 700 - mn * 500 : Vector3.Zero;
			body.AddForce( (Down * G + rattle * Danger * Danger * 600 + fall * 1500 + lip) * k * k * body.Mass );

			var to = Push( q, body.Radius, at );
			if ( (to - q).Length < 0.001f ) continue;
			var n = (to - q).Normal;
			var wall = (to - Push( q, body.Radius, at - h )) / h;
			var rel = body.Velocity - wall;
			float into = rel.Dot( n );
			if ( -into > 180 ) Bounce( q, -into, i );
			var slide = (rel - n * into) * (1 - 5 * h);
			body.Velocity = wall + slide + n * (MathF.Max( -0.5f * into, into ) + (to - q).Length * 10);
			body.AngularVelocity = n.Cross( slide ) / body.Radius;
		}
		if ( Substep == 1 && Punch.w > -50 )
		{
			if ( best >= 0 )
			{
				// launched along his look, hard, a little lofted: looking down at it, it skims and rolls; looking up, it flies
				var b = PhysicsStep.Body( best );
				b.Velocity = aim * 520 - Down * 150;
				b.AngularVelocity = Vector3.Zero;
				Shot = new Vector4( best, 1000, Time.Now, 0 );
				Shots.x++;
				int newest = (NextHole + 3) % 4;
				if ( HoleAge[newest] < 0.1f ) HoleAge[newest] = 100;   // the punch hit the ball, not the floor
				Sfx.At( Sfx.BallBounce, (uint)best + Sfx.Tick, b.Position, 1 );
			}
			Punch.w = -100;
		}
	}

	/// <summary>Where the newest hole is (world): what the Cell's hole and gulp sounds play from.</summary>
	public Vector3 NewestHole => WorldPosition + Holes[(NextHole + 3) % 4];

	/// <summary>Keep the four hardest impacts of the tick (the soft walls' ball bounces).</summary>
	void Bounce( Vector3 p, float speed, int body )
	{
		int slot = Counts[4];
		if ( Counts[4] >= 4 )
		{
			// replace the softest one if this is harder
			slot = 0;
			for ( int b = 1; b < 4; b++ ) if ( BounceSpeed[b] < BounceSpeed[slot] ) slot = b;
			if ( BounceSpeed[slot] >= speed ) return;
		}
		else Counts[4]++;
		BouncePos[slot] = p;
		BounceSpeed[slot] = speed;
	}

	/// <summary>
	/// The member scan: ScanPerStep slots per substep (all of them in the substep after the room wakes), each a box test
	/// against the room grown by its deepest hole; the finished pass becomes the member list.
	/// </summary>
	void Scan()
	{
		int count = PhysicsStep.BodyCount;
		bool rescan = (Flags & 4) != 0;
		int span = rescan ? MaxSlots : ScanPerStep;
		if ( rescan ) { Counts[2] = 0; Counts[1] = 0; }
		for ( int j = 0; j < MaxSlots; j++ )
		{
			int i = Counts[2] + j;
			if ( j >= span || i >= count ) break;
			var b = PhysicsStep.Body( i );
			var l = (b.Position - WorldPosition).Abs();
			if ( MathF.Max( MathF.Max( l.x, l.y ), l.z ) < Half + 120 && Counts[1] < MaxMembers ) { Found[Counts[1]] = i; Counts[1]++; }
		}
		Counts[2] = Math.Min( Counts[2] + span, count );
		if ( Counts[2] < count ) return;
		for ( int m = 0; m < MaxMembers; m++ )
		{
			if ( m >= Counts[1] ) break;
			Members[m] = Found[m];
		}
		Counts[0] = Counts[1];
		Counts[1] = 0;
		Counts[2] = 0;
		Flags &= ~4;
	}

	float Slope( Vector3 q, Vector3 axis, float at ) => (Well( q + axis, at ) - Well( q - axis, at )) / 2;

	protected override void OnUpdate()
	{
		bool here = Contains( Camera.Main.WorldPosition );
		if ( here && !CameraHere ) { ArrivedAt = Time.Now; Sfx.Play2D( Sfx.Arrival, (uint)Number, 0.8f * Sfx.Duck( Duck ) ); }
		CameraHere = here;
		Presence = Presence.LerpTo( here ? 1 : 0, 1 - MathF.Exp( -4 * Time.Delta ) );
		// a sleeping room is dim; it powers up as it wakes
		Scene.SetLight( Light, WorldPosition, Glow() * 2 * (0.3f + 0.7f * Wake), 300 );
	}

	// ---- the room's name ---------------------------------------------------------------------------------------------

	/// <summary>Character k of a packed name (0 space, 1-26 A-Z, 27-36 0-9, 37 '-', 38 '>', 39 '<').</summary>
	public static int CharOf( Vector4 title, int k )
	{
		if ( k < 0 || k >= 16 ) return 0;
		int n = (int)(k < 4 ? title.x : k < 8 ? title.y : k < 12 ? title.z : title.w);
		for ( int i = 0; i < k % 4; i++ ) n /= 40;
		return n % 40;
	}

	public static int LengthOf( Vector4 title )
	{
		int length = 0;
		for ( int k = 0; k < 16; k++ ) if ( CharOf( title, k ) != 0 ) length = k + 1;
		return length;
	}

	/// <summary>The glyph code of a digit.</summary>
	public const int Zero = 27;

	/// <summary>Ink of glyph `code` at q (one glyph: x 0..1 across, y 0..1 up).</summary>
	float Ink( int code, Vector2 q )
	{
		if ( code == 0 || q.x < 0 || q.x >= 1 || q.y < 0 || q.y >= 1 ) return 0;
		return Glyphs.Sample( new Vector2( (code + q.x) / 40, 1 - q.y ) ).r;
	}

	/// <summary>Ink of a packed line of text centred on `centre` (face uv, inches), letters `height` tall.</summary>
	float Line( Vector4 text, int length, Vector2 uv, Vector2 centre, float height )
	{
		if ( length <= 0 || MathF.Abs( uv.y - centre.y ) > height * 0.5f ) return 0;
		var q = (uv - centre) / new Vector2( height * 2 / 3, height ) + new Vector2( length * 0.5f, 0.5f );
		if ( q.x < 0 || q.x >= length || q.y < 0 || q.y >= 1 ) return 0;
		int k = (int)q.x;
		return Ink( CharOf( text, k ), new Vector2( q.x - k, q.y ) );
	}

	/// <summary>Where a hatch's plate sits over it (face uv): the CHAMBER line; the tag and the risk line under it.</summary>
	static Vector2 PlateAt => new Vector2( 0, HatchZ + HatchHalf + 44 );

	/// <summary>The plate over a tour hatch: the room it leads to as an equipment tag (sign 1 the next, -1 the previous).</summary>
	float DoorPlate( int sign, Vector2 uv )
	{
		var at = PlateAt;
		if ( MathF.Abs( uv.x ) > 110 || uv.y < at.y - 34 || uv.y > at.y + 8 ) return 0;
		int t = Math.Clamp( Number + sign, 1, 9 ) - 1;
		float ink = Chamber( Number + sign, uv, at, 12 );
		ink += Line( Tags[t], TagLengths[t], uv, at - new Vector2( 0, 14 ), 8 ) * 0.8f;
		ink += Line( Risks[t], RiskLengths[t], uv, at - new Vector2( 0, 25 ), 6 ) * 0.6f;
		return ink;
	}

	/// <summary>"CHAMBER 0N" centred on `centre`, letters `height` tall.</summary>
	float Chamber( int n, Vector2 uv, Vector2 centre, float height )
	{
		if ( MathF.Abs( uv.y - centre.y ) > height * 0.5f ) return 0;
		var q = (uv - centre) / new Vector2( height * 2 / 3, height ) + new Vector2( 5, 0.5f );
		if ( q.x < 0 || q.x >= 10 || q.y < 0 || q.y >= 1 ) return 0;
		int k = (int)q.x;
		// C H A M B E R _ 0 n
		int code = k == 0 ? 3 : k == 1 ? 8 : k == 2 ? 1 : k == 3 ? 13 : k == 4 ? 2 : k == 5 ? 5 : k == 6 ? 18 : k == 8 ? Zero : k == 9 ? Zero + n % 10 : 0;
		return Ink( code, new Vector2( q.x - k, q.y ) );
	}

	// ---- drawing -----------------------------------------------------------------------------------------------------

	static float Beat( float phase )
	{
		float f = MathX.Fract( phase );
		return MathF.Exp( -f * 18 ) + 0.7f * MathF.Exp( -MathF.Abs( f - 0.25f ) * 30 );
	}

	float Pulse => 1 + Danger * Beat( Time.Now * (1 + 2 * Danger) );
	public Color Glow() => Color.Lerp( Color.Lerp( Tint, Color.Red, Danger * Danger ), new Color( 1, 0.86f, 0.7f ), 0.1f * Warmth ) * Pulse;

	static Vector2 FaceUv( Vector3 l, int face )
	{
		var uv = face < 2 ? new Vector2( l.y, l.z ) : face < 4 ? new Vector2( l.x, l.z ) : new Vector2( l.x, l.y );
		return face == 1 || face == 2 || face == 5 ? new Vector2( -uv.x, uv.y ) : uv;
	}

	[Draw]
	VertexOutput Walls( in Vertex v )
	{
		var p = v.Position;
		int face = (int)(v.Uv.y + 0.5f);
		var slide = (face < 2 ? Vector3.Left : Vector3.Forward) * (v.Uv.x < 10.5f ? -1 : 1);
		if ( v.Uv.x >= 10 ) return Render.Project( p + slide * Hatch[face] * HatchHalf );
		if ( v.Uv.x > 1 ) return Render.Project( p );
		var t1 = face < 2 ? Vector3.Left : Vector3.Forward;
		var t2 = face < 4 ? Vector3.Up : Vector3.Left;
		var normal = (Sunk( p + t1 * 4, v.Normal ) - Sunk( p, v.Normal )).Cross( Sunk( p + t2 * 4, v.Normal ) - Sunk( p, v.Normal ) );
		normal = normal.Normal * MathF.Sign( normal.Dot( v.Normal ) );
		float swell = Throb( p, Shown );
		p = Sunk( p, v.Normal ) + v.Normal * swell;
		return Render.Project( p, normal );
	}

	Vector3 Sunk( Vector3 p, Vector3 normal ) => p - normal * Well( p, Shown );

	static float Shown => (Time.TickAlpha - 1) * Time.FixedDelta;

	[Draw]
	Color Panels( in Surface s )
	{
		var l = s.Position - WorldPosition;
		int part = (int)(s.Uv.x + 0.5f), face = (int)(s.Uv.y + 0.5f);
		var uv = FaceUv( l, face );
		var hc = face < 4 ? new Vector2( 0, HatchZ ) : Vector2.Zero;
		var dh = uv - hc;
		bool pocket = part >= 10 && MathF.Max( MathF.Abs( dh.x ), MathF.Abs( dh.y ) ) > HatchHalf + 0.5f;
		if ( pocket || part == 3 && Swallowed( s.Position ) || face == 4 && (Pit || InGap( l )) ) Render.Discard();
		// a window wall shows its view while the room is awake (The Infinite)
		if ( face == Window && part == 0 && Wake > 0.02f && MathF.Abs( uv.x ) < 132 && uv.y > -64 && uv.y < 168 ) return Render.ShowView( WindowView );

		var glow = Glow().Rgb * (0.35f + 0.65f * Wake);
		var grime = Grime.Sample( uv / 300 );
		var albedo = new Vector3( 0.3f, 0.31f, 0.32f ) * (0.55f + 0.7f * grime.r);
		var light = Vector3.Zero;
		// the hatch lights: green on the way on (pulsing), dim green back, red where the hatch never opens
		float next = face == Next ? 1 : 0;
		float beckon = next * (0.6f + 0.4f * MathF.Sin( Time.Now * 4 ));
		var red = new Vector3( 1, 0.06f, 0.02f );
		var green = new Vector3( 0.1f, 1, 0.3f ) * (OnTour( face ) ? 0.5f + 1.5f * next + beckon : 0);
		bool locked = face == Next && Locked;
		var hatchLight = OnTour( face ) && !locked ? Vector3.Lerp( green * 0.6f, green, Hatch[face] ) : red * (locked ? 0.8f + 0.4f * MathF.Sin( Time.Now * 2 ) : 1);

		if ( part >= 10 )
			light = hatchLight * 3 * (1 - MathX.SmoothStep( 0.5f, 1.5f, MathF.Abs( MathF.Abs( dh.x ) - 30 ) ));
		else if ( part == 2 )
		{
			bool stripe = MathX.Fract( (uv.x + uv.y + l.Dot( Faces[face] )) / 16 ) < 0.5f;
			albedo = stripe ? new Vector3( 0.6f, 0.45f, 0.05f ) : Vector3.One * 0.04f;
			light = hatchLight * 0.15f * (stripe ? 1 : 0);
		}
		else
		{
			var cell = new Vector2( MathX.Fract( uv.x / 96 + 0.5f ), MathX.Fract( uv.y / 96 + 0.5f ) ) - 0.5f;
			float edge = MathF.Max( MathF.Abs( cell.x ), MathF.Abs( cell.y ) );
			float seam = 1 - MathX.SmoothStep( 0, 1.4f, (0.5f - edge) * 96 );
			float etch = 1 - MathX.SmoothStep( 0.3f, 1.2f, MathF.Abs( edge - 0.36f ) * 96 );
			float vein = 1 - MathX.SmoothStep( 0, 0.012f, MathF.Abs( Grime.Sample( uv / 110 ).g - 0.5f ) );
			float veins = edge < 0.33f ? vein * Danger * Danger : 0;
			float frame = MathF.Abs( MathF.Max( MathF.Abs( dh.x ), MathF.Abs( dh.y ) ) - HatchHalf - 6 );
			float marks = part == 3 ? 0 : Etched( uv, face );
			light = glow * (seam * 0.6f + etch * 0.2f + veins + marks) * (part == 3 ? 0.1f : 1);
			light += hatchLight * 2 * (1 - MathX.SmoothStep( 0.5f, 1.5f, frame ));
			// a shut puzzle hatch: a red bar struck through its sign
			if ( face == Next && Locked && MathF.Abs( uv.x ) < 52 && MathF.Abs( uv.y - PlateAt.y ) < 1.3f ) light += new Vector3( 1, 0.06f, 0.02f ) * 2.5f;
			light += glow * MathF.Abs( Well( s.Position, Shown ) ) * 0.008f;
			if ( Puzzle && Dread > 0 && !Solved ) light += MouthLight( s.Position - WorldPosition );
			if ( face == Window && Wake > 0.02f )
				light += Tint.Rgb * 3 * (1 - MathX.SmoothStep( 0.5f, 2, MathF.Abs( MathF.Max( MathF.Abs( uv.x ) / 132, MathF.Abs( uv.y - 52 ) / 116 ) - 1 ) * 120 ));
			albedo *= 1 - 0.6f * seam - 0.5f * MathF.Min( marks, 1 );
		}
		var lit = s with { Albedo = albedo, Roughness = 0.3f + 0.5f * grime.r, Metalness = 0.7f, Emissive = light };
		return Lighting.Standard( lit );
	}

	/// <summary>
	/// The mouth (the Cell's target): a hungry ring of light on the soft surface with a dark iris, breathing; it flares at the
	/// hint ladder's nudge, and at tier 2 a line of light runs along the floor to it from the nearest ball.
	/// </summary>
	Vector3 MouthLight( Vector3 l )
	{
		var c = new Vector3( Mouth.x, Mouth.y, Mouth.z );
		var n = MouthNormal( c );
		var off = l - c;
		float above = off.Dot( n ), d = (off - n * above).Length;
		float open = MathX.SmoothStep( Mouth.w, Mouth.w + 0.8f, Time.Now );
		float breath = 0.5f + 0.5f * MathF.Sin( Time.Now * 2.4f );
		float flare = (Flags & 512) != 0 ? 1 + 1.5f * (0.5f + 0.5f * MathF.Sin( Time.Now * 7 )) : 1;
		var hot = new Vector3( 0.9f, 0.03f, 0.01f );                         // the ring: a deep red
		var core = new Vector3( 1, 0.32f, 0.08f );                           // the throat: hotter, nearly orange
		var light = Vector3.Zero;
		if ( MathF.Abs( above ) < 40 && open > 0.001f )
		{
			float r = MouthR * open * (0.9f + 0.1f * breath);
			float ring = MathF.Exp( -(d - r) * (d - r) / 14 );
			float iris = 1 - MathX.SmoothStep( r * 0.1f, r * 0.85f, d );
			float throat = 1 - MathX.SmoothStep( 0, r * 0.35f, d );
			float halo = MathF.Exp( -MathF.Max( d - r, 0 ) / 18 ) * 0.2f;
			light += (hot * (ring * (1.5f + 0.9f * breath) + halo * breath + iris * 0.25f * breath) + core * throat * (0.6f + 0.9f * breath)) * open * flare;
		}
		// tier 2: the way there, from the nearest resting ball (on the floor)
		if ( (Flags & 1024) != 0 && l.z < -Half + 2 )
		{
			var a = new Vector2( Nearest.x, Nearest.y );
			var bxy = new Vector2( c.x, c.y ) - new Vector2( n.x, n.y ) * 10;
			var ab = bxy - a;
			float u = MathX.Clamp( (new Vector2( l.x, l.y ) - a).Dot( ab ) / MathF.Max( ab.Dot( ab ), 1 ), 0, 1 );
			float far = (new Vector2( l.x, l.y ) - (a + ab * u)).Length;
			float dash = 0.5f + 0.5f * MathF.Sin( u * ab.Length / 6 - Time.Now * 6 );
			light += hot * (1 - MathX.SmoothStep( 1.5f, 3.5f, far )) * (0.4f + 0.6f * dash) * 0.9f;
		}
		return light;
	}

	/// <summary>
	/// What is etched into a wall: the room's number (big) and name on every side wall, a sign over each tour hatch
	/// ("> 04 THE REWIND" on, "< 02 THE FLOOD" back), the serial numbers by the hatches, and on the floor a trail of
	/// chevrons flowing towards the next hatch.
	/// </summary>
	float Etched( Vector2 uv, int face )
	{
		if ( face >= 4 )
		{
			float ink = Stencil( uv ) * 1.5f;
			if ( face == 4 && Next >= 0 && Puzzle && Dread > 0 && !Solved ) ink += FeedInk( uv ) * (1.2f + 0.6f * MathF.Sin( Time.Now * 3 ));
			if ( face == 4 && Next >= 0 )
			{
				var d = new Vector2( Faces[Next].x, Faces[Next].y );
				float along = uv.Dot( d ), across = MathF.Abs( uv.x * d.y - uv.y * d.x );
				if ( along > -20 && along < Half - 24 && across < 30 )
				{
					float chevron = MathX.Fract( (along + across * 0.9f) / 48 - Time.Now * 0.6f );
					float on = MathX.SmoothStep( 0.0f, 0.03f, chevron ) * (1 - MathX.SmoothStep( 0.14f, 0.18f, chevron ));
					ink += on * 0.9f * MathX.SmoothStep( -20, 30, along ) * (1 - MathX.SmoothStep( 22, 30, across ));
				}
			}
			return ink;
		}
		float mark = Ink( Zero + Number, (uv - new Vector2( -32, 4 )) / new Vector2( 64, 96 ) ) * 1.6f;
		mark += Line( Tags[Math.Clamp( Number, 1, 9 ) - 1], TagLengths[Math.Clamp( Number, 1, 9 ) - 1], uv, new Vector2( 0, -26 ), 12 ) * 1.2f;   // the room's own serial under its number (no name)
		if ( face == Next ) mark += DoorPlate( 1, uv ) * (Locked ? 0.7f : 1.6f + 0.8f * MathF.Sin( Time.Now * 4 ));
		if ( face == Prev ) mark += DoorPlate( -1, uv ) * 0.8f;
		mark += Stencil( new Vector2( uv.x - 130, uv.y - HatchZ + 30 ) );
		if ( face == Prev || Prev < 0 && face == Next ) mark += WallClockInk( uv - new Vector2( 0, 150 ) ) * 1.4f;
		return mark;
	}

	/// <summary>The wall clock: "4:40" in stencil digits, 20 in tall, over the hatch you came in by; it flickers when it changes.</summary>
	float WallClockInk( Vector2 p )
	{
		if ( MathF.Abs( p.y ) > 10 || MathF.Abs( p.x ) > 30 ) return 0;
		var q = (p + new Vector2( 30, 10 )) / new Vector2( 13.3f, 20 );   // 4.5 glyphs: H : M M
		int hours = WallClock / 60, minutes = WallClock % 60;
		float ink = 0;
		int k = (int)q.x;
		var f = new Vector2( q.x - k, q.y );
		if ( k == 0 ) ink = Ink( Zero + hours % 10, f );
		else if ( k == 1 ) ink = (new Vector2( f.x - 0.5f, f.y - 0.3f ).Length < 0.09f || new Vector2( f.x - 0.5f, f.y - 0.7f ).Length < 0.09f) ? 1 : 0;
		else if ( k == 2 ) ink = Ink( Zero + minutes / 10, f );
		else if ( k == 3 ) ink = Ink( Zero + minutes % 10, f );
		float since = Time.Now - WallClockAt;
		float flicker = since < 1.2f ? (MathX.Fract( since * 9 ) < 0.5f ? 0.2f : 1.6f) : 1;
		return ink * flicker;
	}

	/// <summary>"FEED n OF 5" stencilled on the floor in front of the shut hatch, reading towards it (the Cell).</summary>
	float FeedInk( Vector2 uv )
	{
		var d = new Vector2( Faces[Next].x, Faces[Next].y );
		var right = new Vector2( d.y, -d.x );
		var p = uv - d * (Half - 70);
		const float height = 14;
		var q = new Vector2( p.Dot( right ) / (height * 2 / 3) + 6, p.Dot( d ) / height + 0.5f );
		if ( q.x < 0 || q.x >= 12 || q.y < 0 || q.y >= 1 ) return 0;
		int k = (int)q.x;
		int n = Math.Min( Eaten, 5 );
		// F E E D _ n _ O F _ 5
		int code = k == 0 ? 6 : k == 1 ? 5 : k == 2 ? 5 : k == 3 ? 4 : k == 5 ? Zero + n : k == 7 ? 15 : k == 8 ? 6 : k == 10 ? Zero + 5 : 0;
		return Ink( code, new Vector2( q.x - k, q.y ) );
	}

	float Stencil( Vector2 uv )
	{
		var q = new Vector2( uv.x + 66, uv.y + HatchHalf + 26 );
		int k = (int)(q.x / 12);
		if ( q.x < 0 || q.x >= 132 || q.y < 0 || q.y >= 16 || k % 4 == 3 ) return 0;
		float n = k < 4 ? Serial.x : k < 8 ? Serial.y : Serial.z;
		int digit = (int)(n / MathF.Pow( 10, 2 - k % 4 )) % 10;
		return Digits.Sample( new Vector2( (digit + MathX.Fract( q.x / 12 )) / 10, 1 - q.y / 16 ) ).r;
	}

	/// <summary>
	/// The room you are in, on your screen: the Cube's dread (chromatic split, scanlines, vignette, a lens round the
	/// newest hole) as Danger rises; and on arrival a scan sweeping down the view in the room's colour, then the room's
	/// number and name typed in at the bottom left.
	/// </summary>
	[Draw( After = Stage.Lighting )]
	Color Arrival( in ScreenPixel px )
	{
		float since = CameraHere ? Time.Now - ArrivedAt : 99;
		if ( Presence < 0.01f && since > 6 ) return px.Color;
		var col = px.Color;
		var c = px.Uv - 0.5f;
		float dread = Presence * Danger;
		if ( dread > 0.01f || Soft && Presence > 0.01f )
		{
			float beat = Beat( Time.Now * (1 + 2 * Danger) );
			var toHole = Render.WorldToScreen( WorldPosition + Holes[(NextHole + 3) % 4] ) - px.Uv;
			var uv = px.Uv + toHole.Normal * MathF.Min( toHole.Length, 0.5f ) * MathX.Clamp( Well( px.WorldPosition, Shown ) / 600, 0, 0.1f );
			var split = c * (0.002f + 0.02f * dread * (1 + beat));
			var bent = new Color( Scene.Color.Sample( uv + split ).r, Scene.Color.Sample( uv ).g, Scene.Color.Sample( uv - split ).b );
			if ( dread > 0.01f ) bent += Scene.Color.SampleBlur( px.Uv, 12 ) * 0.3f * Danger;
			bent *= 1 - 0.3f * dread * (0.5f + 0.5f * MathF.Sin( px.Pixel.y * 1.6f + Time.Now * 30 ));
			bent *= 1 - 0.8f * MathX.SmoothStep( 0.3f, 0.8f, c.Length * (1 + 0.4f * dread * (1 + beat)) ) * dread;
			col = Color.Lerp( col, bent, Presence );
		}
		if ( since < 1.2f )
		{
			// the threshold: a split that relaxes, and a bright scan line sweeping down in the room's colour
			float k = 1 - MathX.SmoothStep( 0, 1.2f, since );
			var split = c * 0.025f * k * k;
			var shifted = new Color( Scene.Color.Sample( px.Uv + split ).r, Scene.Color.Sample( px.Uv ).g, Scene.Color.Sample( px.Uv - split ).b );
			float line = 1.1f - MathX.SmoothStep( 0, 0.7f, since ) * 1.3f;
			float scan = MathF.Exp( -MathF.Abs( px.Uv.y - line ) * 60 ) + 0.25f * MathF.Exp( -MathF.Abs( px.Uv.y - line ) * 8 );
			col = Color.Lerp( col, shifted, k ) + Tint * scan * 1.5f * k;
			col *= 1 - 0.5f * k * MathX.SmoothStep( 0.2f, 0.75f, c.Length );
		}
		if ( since > 0.3f && since < 5 )
		{
			// the title card: the number, then the name typed in
			var res = px.Pixel / new Vector2( MathF.Max( px.Uv.x, 1e-5f ), MathF.Max( px.Uv.y, 1e-5f ) );
			float aspect = res.x / res.y;
			var p = new Vector2( (px.Uv.x - 0.05f) * aspect, px.Uv.y - 0.07f );
			float fade = MathX.SmoothStep( 0.3f, 0.6f, since ) * (1 - MathX.SmoothStep( 4, 5, since ));
			float ink = Card( p / 0.07f, since );
			col = Color.Lerp( col, Tint * 2.2f, ink * fade * 0.9f );
		}
		return col;
	}

	/// <summary>The title card's ink at q (units: the number's height): "0N" big, the name under it, typed in.</summary>
	float Card( Vector2 q, float since )
	{
		var big = q / new Vector2( 2.0f / 3, 1 ) - new Vector2( 0, 0.55f );
		float ink = 0;
		if ( big.x >= 0 && big.x < 2 && big.y >= 0 && big.y < 1 )
		{
			int k = (int)big.x;
			ink = Ink( k == 0 ? Zero : Zero + Number, new Vector2( big.x - k, big.y ) );
		}
		var small = q / new Vector2( 0.4f * 2 / 3, 0.4f ) - new Vector2( 0, 0.2f );
		if ( small.x >= 0 && small.y >= 0 && small.y < 1 )
		{
			int k = (int)small.x;
			if ( since > 0.6f + k * 0.05f ) ink = MathF.Max( ink, Ink( CharOf( Title, k ), new Vector2( small.x - k, small.y ) ) );
		}
		return ink;
	}

	protected override Vector2 OnAudio( float t )
	{
		var near = Audio.ListenerPosition.Distance( WorldPosition );
		if ( near > Pitch * 1.6f ) return Vector2.Zero;
		float hum = Audio.Oscillator( 0, 46 + 60 * Danger + 4 * Number );
		float tone = MathF.Sin( MathF.Tau * hum ) + 0.4f * (0.3f + Danger) * MathF.Sin( MathF.Tau * hum * 3 );
		var sound = Audio.At( WorldPosition, tone * (0.03f + 0.05f * Wake + 0.12f * Danger), 900 );
		// the Cell's mouth hums, faintly, breathing with its glow
		if ( Puzzle && Dread > 0 && !Solved && Wake > 0.01f )
		{
			float m = Audio.Oscillator( 3, 92 );
			float open = MathX.SmoothStep( Mouth.w, Mouth.w + 0.8f, t ), breath = 0.5f + 0.5f * MathF.Sin( t * 2.4f );
			float voice = MathF.Sin( MathF.Tau * m ) + 0.3f * MathF.Sin( MathF.Tau * m * 2.01f );
			sound += Audio.At( WorldPosition + new Vector3( Mouth.x, Mouth.y, Mouth.z ), voice * 0.025f * open * (0.4f + 0.6f * breath) * Wake, 500 );
		}
		// one slow clock: the Cell's heartbeat, or every two seconds the way on calls
		float pulse = Audio.Oscillator( 2, Dread > 0 ? 1 + 2 * Danger : 0.5f );
		if ( Occupants > 0 && Next >= 0 )
		{
			// the way on chimes: a soft two-note call from the next hatch
			float phase = MathX.Fract( pulse );
			float env = MathF.Exp( -phase * 9 ) + 0.6f * MathF.Exp( -MathF.Abs( phase - 0.12f ) * 40 ) * (phase > 0.12f ? 1 : 0);
			float chime = MathF.Sin( MathF.Tau * Audio.Oscillator( 1, phase < 0.12f ? 660 : 990 ) );
			sound += Audio.At( Door( Next ), chime * env * 0.08f, 700 );
		}
		float beat = Beat( pulse );
		return (sound + Vector2.One * beat * MathF.Sin( MathF.Tau * hum ) * Presence * Danger * 0.6f) * (1 - 0.5f * Duck) * (1 - Silent);
	}
}
