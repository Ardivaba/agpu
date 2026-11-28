/// <summary>
/// Room 4, The Rewind: a physics chaos room that runs backwards while you hold R. A chrome sweeper arm turns across
/// the floor and knocks about 150 balls, crates and shards around, and floor vents throw them in the air. Every tick
/// the room writes each body's position and rotation, the arm's angle and its impacts into a 10 s history ring on the
/// GPU. Hold R and the room plays the tape backwards: every body is put back on its recorded path, moving towards the
/// frame before, the arm turns back, the impact flashes shrink back to nothing, and the sound runs backwards:
/// each recorded impact plays reversed, ending as the playhead reaches it (Sfx, SOUND.md). Let go and time runs forward from that
/// moment: a new branch, and the old future is cut off. The arm kills a visitor whose feet it sweeps through. Rewinding
/// as it comes for you sends it back again (EvC). Bodies and scene instances are spawned on the GPU at fixed slots
/// (Base..), so nothing is in scene.json.
/// </summary>
[Title( "The Rewind" ), Category( "Hypercube" ), Icon( "fast_rewind" )]
public sealed class Rewind : RoomShow
{
	// ---- counts (one place to tune them)
	public const int Spheres = 28, Crates = 44, Shards = 72;
	public const int Spawned = Spheres + Crates + Shards;
	/// <summary>Bodies on the tape: the spawned ones plus the room's own scene balls.</summary>
	public const int MaxTrack = 176;
	/// <summary>History ring length in ticks (10 s at 60 Hz).</summary>
	public const int Frames = 600;
	const int Stride = 7;                  // floats per body per frame: position xyz, rotation xyzw
	const int MaxEvents = 48;              // impacts and vents, for the flashes and the sound
	const int TrailBodies = 16, TrailSteps = 4, TrailGap = 3;
	/// <summary>First physics body and scene instance slot of this room (ROOMS.md, slot registry).</summary>
	public const uint Base = 1024;
	const uint ArmSlot = Base + Spawned, StaticSlot = ArmSlot + 1, CrateSlot = StaticSlot + 6;
	/// <summary>The arm's blades reach 175 in each way: no safe edge, only the hub (under 10 in).</summary>
	const float ArmHalf = 150, ArmHeight = 9, ArmTop = 16;
	// ---- the puzzle (PUZZLES.md 4, PUZZLE_RESEARCH.md 7.3.4): the exit stands open while he is more than SlamNear away. Come
	// closer and the corner vent throws the crate: it slams the exit, and the exit stays shut until he backs off past
	// OpenFar. Every state is on the tape, so the room run backwards opens it again; let go there and the vent hisses
	// (Window s) before it throws again: that is the moment to step through
	const float SlamNear = 120, OpenFar = 160, Window = 1.5f, Flight = 0.3f;
	/// <summary>The arm waits this long after he first comes in (June's question, R-ASK, wants a standing jump).</summary>
	const float ArmAfter = 15;
	const float CrateHalf = 12, CrateMass = 70;
	public const int CauseArm = 1;
	/// <summary>The exit's state: 0 open, 1 the vent hissing (the window), 2 the crate in the air, 3 shut.</summary>
	public const int ExitOpen = 0, ExitHiss = 1, ExitThrown = 2, ExitShut = 3;
	/// <summary>The crate's vent, in the exit wall's corner (out of the arm's reach: 204 in from the hub).</summary>
	static readonly Vector3 CrateVent = new Vector3( -170, 112, 0 );
	const float Tick = 1.0f / 60;

	// ---- story hooks: EvA rewind started, EvB rewound for over 3 s, EvC survived by rewinding, EvD solved (RoomShow)
	[State] public bool Rewinding;
	[State] public float Since;
	[State] public float RewindFx;         // eased 0..1 while rewinding (screen, sound)
	[State] public float HistTime;          // the tape's clock (s): the playhead; the sound is a function of it
	[State] public float Sweep;             // the arm's angle (radians, unwound)
	[State] public float SweepRate;         // its signed rate (rad/s)
	[State] public float HitAt = -100;      // the arm hit a visitor
	[State] float SaveFrom = -1;   // a rewind started with the arm coming (EvC if Peril then drops); -1: none
	[State] bool TapeOut;
	/// <summary>The exit's state (ExitOpen..ExitShut) and the seconds it has been in it: both on the tape.</summary>
	[State] public int Exit_;
	[State] public float ExitFor;
	/// <summary>The exit is shut (or the crate is on its way).</summary>
	public bool Shut => Exit_ >= ExitThrown;
	[Local] public int Nudged = -1;
	[Local] Vector2 OpenAgo = new Vector2( -1, -100 );   // x: seconds back to the last open frame (-1: none); y: when that was worked out
	/// <summary>Slams of the exit by the crate (the narrator's R-SHUT on the first).</summary>
	[State] public int Slams;
	[Local] int Told;                       // bit 0: the arm's tell this life, bit 1: the vent's first hiss, bit 2: he has stepped out of the safe spot (since he came back)

	// ---- the tape (each machine records its own; physics is replicated)
	[Local] public bool Built;
	[Local] public int NTrack;
	[Local] public int Play, Head, Oldest;          // absolute frame numbers; ring index = f % Frames
	/// <summary>This tick's orders for the crew (RewindCrew): job 1 records the frame, 2 puts the bodies on the frame moving to the next one back, 3 resumes from the frame.</summary>
	[Local, Size( 4 )] public int[] Job;   // 0 the job (1 record, 2 put back, 3 resume), 1 its tick, 2 the frame, 3 the frame it moves to
	/// <summary>Part k of this tick's order (the crew reads it: another component's array is read an element at a time).</summary>
	public int JobPart( int k ) => Job[k];
	/// <summary>The floor vent firing: xyz where, w the tick it fires (the crew throws what sits on it).</summary>
	[Local] public Vector4 Vent_ = new Vector4( 0, 0, 0, -1 );
	[Local] Vector3 CamFwd;
	[Property] public Texture Digits { get; set; } = "textures/digits.png";
	[Property] public Texture Glyphs { get; set; } = "textures/glyphs.png";
	/// <summary>The arrival demonstration (x the phase: 0 waiting, 1 slammed, 2 the room rewinds itself, 3 released, 4 over; y when the phase began).</summary>
	[Local] Vector2 DemoAt;
	bool DemoOn => DemoAt.x > 0 && DemoAt.x < 4;
	// the stencil font's codes (Room.CharOf: 0 space, 1-26 A-Z, 27-36 0-9, 37 -, 38 >, 39 <)
	static readonly int[] HoldR = { 8, 15, 12, 4, 0, 18 };
	static readonly int[] Reverse = { 39, 39, 0, 18, 5, 22, 5, 18, 19, 5 };

	// ---- the tape lives in the project's sg_state words (ROOMS.md registry: Rewind 1,700,000 .. 2,444,999)
	public const int StateBase = 1700000;
	const int WTape = StateBase;                                   // Frames x MaxTrack x Stride floats
	const int WSweep = WTape + Frames * MaxTrack * Stride;         // Frames floats: the arm's angle
	const int WTrack = WSweep + Frames;                            // MaxTrack body slots
	const int WLastVel = WTrack + MaxTrack;                        // MaxTrack x 3
	const int WEvTime = WLastVel + MaxTrack * 3;                   // MaxEvents
	const int WEvPos = WEvTime + MaxEvents;                        // MaxEvents x 3
	const int WEvLoud = WEvPos + MaxEvents * 3;
	const int WEvKind = WEvLoud + MaxEvents;
	const int WTrail = WEvKind + MaxEvents;                        // TrailBodies x TrailSteps x 3
	const int WEvNext = WTrail + TrailBodies * TrailSteps * 3;     // the event ring's cursor (atomic)
	const int WEvMade = WEvNext + 1;                               // impacts recorded this tick (atomic, at most 3)
	const int WHatch = WEvMade + 1;                                // Frames words: the exit's clock, + 100 once shut
	public const int StateEnd = WHatch + Frames;   // < 2,445,000
	[Glsl( "sgStateF({0})" )] public static float GetF( int w ) => 0;
	[Glsl( "sgStateU({0})" )] public static uint GetU( int w ) => 0;
	[Glsl( "sgStateI({0})" )] public static int GetI( int w ) => 0;
	[Glsl( "sgStateV3({0})" )] public static Vector3 GetV3( int w ) => default;
	[Glsl( "sgSetF({0}, {1})" )] public static void SetF( int w, float v ) { }
	[Glsl( "sgSetU({0}, {1})" )] public static void SetU( int w, uint v ) { }
	[Glsl( "sgSetI({0}, {1})" )] public static void SetI( int w, int v ) { }
	[Glsl( "sgSetV3({0}, {1})" )] public static void SetV3( int w, Vector3 v ) { }
	[Glsl( "int(atomicAdd(sg_state[{0}], 1u))" )] static int Bump( int w ) => 0;

	// ---- engine GLSL (physics bodies and scene instances at explicit slots, as examples/landslide does)
	[Glsl( "{0}" )] public static Rigidbody BodyAt( uint index ) => default;
	[Glsl( "sgBodyAlive({0})" )] static bool Alive( uint body ) => false;
	[Glsl( "int(sgBodyCount())" )] static int BodyCount => 0;
	[Glsl( "int(sgBodyShape({0}))" )] static int ShapeOf( uint body ) => 0;
	[Glsl( "sgBodyEntity({0})" )] static uint EntityOf( uint body ) => 0;
	[Glsl( "sgSceneFindEntity({0})" )] static uint SlotOf( uint entity ) => 0;
	[Glsl( "int(sg_meshes.length())" )] static int MeshCount => 0;
	[Glsl( "(sg_meshes[{0}].aabbMax.xyz - sg_meshes[{0}].aabbMin.xyz)" )] static Vector3 MeshSize( int mesh ) => default;
	[Glsl( "sg_instances[{0}].mesh" )] static uint MeshOf( uint slot ) => 0;
	[Glsl( "sg_instances[{0}].material" )] static uint MaterialOf( uint slot ) => 0;
	[Glsl( "int(sgSceneInstanceCapacity())" )] static int InstanceCapacity => 0;
	[Glsl( "vec4({0}, {1}, {2}, {3})" )] public static Rotation Quat( float x, float y, float z, float w ) => default;
	[Glsl( "(sg_instances[{0}].position = vec4(sgSboxToWorld({1}), 0.0), sg_instances[{0}].rotation = sgSboxQuatToWorld({2}), sg_instances[{0}].scale = vec4({3}, uintBitsToFloat(packUnorm4x8(clamp({4}, 0.0, 1.0)))), sg_instances[{0}].mesh = {5}, sg_instances[{0}].material = {6}, sg_instances[{0}].entityId = 0u, sg_instances[{0}].flags = 15u)" )]
	static void Show( uint slot, Vector3 pos, Rotation rot, Vector3 scale, Color tint, uint mesh, uint material ) { }
	[Glsl( "(sgSpawnBodyEx({0}, {1}, uint({2}), sgSboxToWorld({3}), sgSboxQuatToWorld({4}), sgSboxExtentsToWorld({5}), -({6}), {7}, {8}, sgSboxToWorld({9}), vec3(0.0), {10}, 0u, 0u, {11}), sgSetBodyFlags({0}, {12}, 0u))" )]
	static void Spawn( uint body, int type, int shape, Vector3 pos, Rotation rot, Vector3 half, float mass, float friction, float restitution, Vector3 vel, float gravity, uint user, uint flags ) { }

	const int ShapeSphere = 0, ShapeBox = 2;
	const uint Export = 1024;               // the body drives scene instance `user` (physics writes its transform)

	// ---- lifetime

	protected override void OnWake()
	{
		if ( !Built || !Alive( Base ) ) Build();
		FreshTape();
	}

	/// <summary>He came back to life in here (PUZZLES.md 4): the tape cleared, the exit open again, the arm at its start, the bodies respawned.</summary>
	protected override void OnReset()
	{
		Build();
		Rewinding = false; RewindFx = 0; Since = 0;
		Told &= ~4;   // back in the safe spot: the arm waits for him to step out again
		FreshTape();
	}

	/// <summary>The narrator's nudge ladder (PUZZLE_RESEARCH.md 6.3): tier 0 the exit's lights flicker green under a rewind, tier 2 a counter.</summary>
	public void Nudge( int tier ) => Nudged = Math.Max( Nudged, tier );
	protected override void OnNudge( int tier ) => Nudge( tier );

	void FreshTape()
	{
		Sweep = StartSweep;
		Exit_ = ExitOpen; ExitFor = 0;
		if ( !Solved ) OpenHatch( Room.Next, 1 );
		Play = 0; Head = 0; Oldest = 0;
		HistTime = 0;
		for ( int e = 0; e < MaxEvents; e++ ) SetF( WEvTime + (e), -100 );
		SetU( WEvNext, 0 );
		for ( int k = 0; k < MaxTrack; k++ ) SetV3( WLastVel + (k) * 3, Vector3.Zero );
		SetU( WEvMade, 0 );
		SetF( WSweep + Ring( Head ), Sweep );
		SetF( WHatch + Ring( Head ), ExitWord );
		Order( 1, Head, Head );
	}

	protected override void OnSleep()
	{
		Rewinding = false;
		RewindFx = 0;
		SweepRate = 0;
		for ( int k = 0; k < MaxTrack; k++ )
		{
			if ( k >= NTrack ) break;
			BodyAt( GetU( WTrack + (k) ) ).SetVelocity( Vector3.Zero, Vector3.Zero );
		}
	}

	/// <summary>Spawn the room's bodies (once, or again after a reset), and find the scene's balls already in it.</summary>
	void Build()
	{
		Built = true;
		// the meshes: the scene's 24 x 12 x 12 brick box and its 12 in ball, scaled per body
		int box = -1, ball = -1;
		for ( int m = 0; m < 64; m++ )
		{
			if ( m >= MeshCount ) break;
			var s = MeshSize( m );
			if ( MathF.Abs( s.x - 0.6096f ) < 0.01f && MathF.Abs( s.y - 0.3048f ) < 0.01f && MathF.Abs( s.z - 0.3048f ) < 0.01f ) box = m;
			if ( MathF.Abs( s.x - 0.6096f ) < 0.02f && MathF.Abs( s.y - 0.6096f ) < 0.02f && MathF.Abs( s.z - 0.6096f ) < 0.02f ) ball = m;
		}
		var boxSize = box >= 0 ? MeshSize( box ) : Vector3.One;
		float ballRadius = ball >= 0 ? MeshSize( ball ).x / 2 : 1;

		// the scene's balls in this room go on the tape too; their materials dress the spawned ones
		NTrack = 0;
		uint matA = 0xFFFFFFFF, matB = 0xFFFFFFFF, matC = 0xFFFFFFFF, matBrick = 0xFFFFFFFF;
		for ( int b = 0; b < (int)Base; b++ )   // the scene's own bodies sit below the room slots
		{
			if ( b >= BodyCount ) break;
			uint body = (uint)b;
			if ( !Alive( body ) ) continue;
			var rb = BodyAt( body );
			uint slot = SlotOf( EntityOf( body ) );
			if ( slot != 0xFFFFFFFF && box >= 0 && MeshOf( slot ) == (uint)box && matBrick == 0xFFFFFFFF ) matBrick = MaterialOf( slot );
			if ( rb.Type != BodyType.Dynamic || !Inside( rb.Position ) || NTrack >= MaxTrack - Spawned ) continue;
			SetU( WTrack + (NTrack), body );
			NTrack++;
			if ( slot == 0xFFFFFFFF ) continue;
			uint mat = MaterialOf( slot );
			if ( matA == 0xFFFFFFFF ) matA = mat;
			else if ( matB == 0xFFFFFFFF && mat != matA ) matB = mat;
			else if ( matC == 0xFFFFFFFF && mat != matA && mat != matB ) matC = mat;
		}
		if ( matB == 0xFFFFFFFF ) matB = matA;
		if ( matC == 0xFFFFFFFF ) matC = matB;
		if ( matBrick == 0xFFFFFFFF ) matBrick = matC;

		// spheres (the shell gives soft rooms' spheres their gravity), crates and shards (world gravity)
		for ( int i = 0; i < Spawned; i++ )
		{
			uint body = Base + (uint)i;
			uint seed = Random.Hash( 4, i );
			var at = new Vector3( Random.Float( seed, -150, 150 ), Random.Float( seed + 1, -150, 150 ), Random.Float( seed + 2, -120, 150 ) );
			var rot = Rotation.From( Random.Float( seed + 3, 0, 360 ), Random.Float( seed + 4, 0, 360 ), Random.Float( seed + 5, 0, 360 ) );
			var vel = Random.InSphere( seed + 6 ) * 200;
			if ( i < Spheres )
			{
				float r = Random.Float( seed + 7, 5, 12 );
				uint mat = i % 3 == 0 ? matA : i % 3 == 1 ? matB : matC;
				Show( body, WorldPosition + at, rot, Vector3.One * (r * 0.0254f / ballRadius), Color.White, (uint)ball, mat );
				Spawn( body, (int)BodyType.Dynamic, ShapeSphere, WorldPosition + at, rot, Vector3.One * r, r * r * r * 0.012f, 0.5f, 0.55f, vel, 0, body, Export );
			}
			else
			{
				bool crate = i < Spheres + Crates;
				var half = crate
					? new Vector3( Random.Float( seed + 7, 6, 12 ), Random.Float( seed + 8, 6, 12 ), Random.Float( seed + 9, 6, 11 ) )
					: new Vector3( Random.Float( seed + 7, 1.5f, 4 ), Random.Float( seed + 8, 2, 6 ), Random.Float( seed + 9, 0.6f, 1.4f ) );
				var tint = crate
					? Color.Lerp( new Color( 1, 0.8f, 0.55f ), new Color( 0.55f, 0.35f, 0.25f ), Random.Float( seed + 10 ) )
					: Color.Lerp( new Color( 1, 0.45f, 0.85f ), new Color( 0.5f, 0.9f, 1 ), Random.Float( seed + 10 ) );
				// the box mesh's local axes are physics space (x = s&box -y, y = z, z = -x): scale per axis
				var scale = new Vector3( 2 * half.y * 0.0254f / boxSize.x, 2 * half.z * 0.0254f / boxSize.y, 2 * half.x * 0.0254f / boxSize.z );
				Show( body, WorldPosition + at, rot, scale, tint, (uint)box, crate ? matBrick : matA );
				float mass = 8 * half.x * half.y * half.z * (crate ? 0.006f : 0.03f);
				Spawn( body, (int)BodyType.Dynamic, ShapeBox, WorldPosition + at, rot, half, mass, 0.6f, crate ? 0.2f : 0.35f, vel, 1, body, Export );
			}
			SetU( WTrack + (NTrack), body );
			NTrack++;
		}

		// the sweeper arm: a kinematic chrome bar across the floor, turning about the room's axis
		var armHalf = new Vector3( ArmHalf, 5, 7 );
		Show( ArmSlot, ArmCentre, Rotation.FromYaw( 0 ), new Vector3( 2 * armHalf.y * 0.0254f / boxSize.x, 2 * armHalf.z * 0.0254f / boxSize.y, 2 * armHalf.x * 0.0254f / boxSize.z ),
			new Color( 1, 0.55f, 0.9f ), (uint)box, matA );
		Spawn( ArmSlot, (int)BodyType.Kinematic, ShapeBox, ArmCentre, Rotation.FromYaw( 0 ), armHalf, 0, 0.3f, 0.3f, Vector3.Zero, 0, ArmSlot, Export );
		Sweep = StartSweep;

		// the crate the vent throws at the exit: a heavy box on the tape like the rest
		var ch = Vector3.One * CrateHalf;
		Show( CrateSlot, CrateHome, Rotation.Identity, new Vector3( 2 * ch.y * 0.0254f / boxSize.x, 2 * ch.z * 0.0254f / boxSize.y, 2 * ch.x * 0.0254f / boxSize.z ),
			new Color( 0.95f, 0.55f, 0.2f ), (uint)box, matBrick );
		Spawn( CrateSlot, (int)BodyType.Dynamic, ShapeBox, CrateHome, Rotation.Identity, ch, CrateMass, 0.7f, 0.1f, Vector3.Zero, 1, CrateSlot, Export );
		SetU( WTrack + NTrack, CrateSlot );
		NTrack++;

		// static walls for the boxes (the soft membrane only holds spheres; the visitor, kinematic, walks through statics)
		for ( int f = 0; f < 6; f++ )
		{
			var n = Room.Faces[f];
			var half = (Vector3.One - n.Abs()) * (Half + 20) + n.Abs() * 10;
			Spawn( StaticSlot + (uint)f, (int)BodyType.Static, ShapeBox, WorldPosition + n * (Half + 10), Rotation.Identity, half, 0, 0.6f, 0.3f, Vector3.Zero, 0, 0xFFFFFFFF, 0 );
		}
	}

	Vector3 ArmCentre => WorldPosition + new Vector3( 0, 0, ArmHeight - Half );
	Vector3 CrateHome => Floor + CrateVent + new Vector3( 0, 0, CrateHalf + 0.5f );
	/// <summary>The arm's start: just past the arrival spot (the -Y hatch), so he has a full half turn to learn it.</summary>
	static float StartSweep => -MathF.PI / 2 + 0.35f;

	// ---- the tape

	public static int Ring( int f ) => ((f % Frames) + Frames) % Frames;
	static int At( int f, int k ) => (Ring( f ) * MaxTrack + k) * Stride;
	public static Vector3 TapePos( int f, int k ) { int a = At( f, k ); return new Vector3( GetF( WTape + (a) ), GetF( WTape + (a + 1) ), GetF( WTape + (a + 2) ) ); }
	static Rotation TapeRot( int f, int k ) { int a = At( f, k ); return Quat( GetF( WTape + (a + 3) ), GetF( WTape + (a + 4) ), GetF( WTape + (a + 5) ), GetF( WTape + (a + 6) ) ); }

	/// <summary>One body's share of this tick (the crew runs it in parallel; with no crew the show runs it for every body).</summary>
	public static void Work( int k, int job, int f, int to, float histTime, bool vent, Vector3 ventAt, int play )
	{
		var rb = BodyAt( GetU( WTrack + k ) );
		if ( job == 1 )
		{
			var p = rb.Position;
			var q = rb.Rotation;
			int a = At( f, k );
			SetF( WTape + a, p.x ); SetF( WTape + a + 1, p.y ); SetF( WTape + a + 2, p.z );
			SetF( WTape + a + 3, q.x ); SetF( WTape + a + 4, q.y ); SetF( WTape + a + 5, q.z ); SetF( WTape + a + 6, q.w );
			// an impact (its velocity jumped): a flash and a sound on the tape's clock
			var v = rb.Velocity;
			float dv = (v - GetV3( WLastVel + k * 3 )).Length;
			SetV3( WLastVel + k * 3, v );
			if ( dv > 160 && Bump( WEvMade ) < 3 )
			{
				int i = (int)(GetU( WTrack + k ) - Base);
				AddEvent( p, MathF.Min( dv / 700, 1 ), i < 0 || i < Spheres ? 0 : i < Spheres + Crates ? 1 : 2, histTime );
			}
			// a floor vent fired: what sits on it goes up
			if ( vent )
			{
				var d = p - ventAt;
				if ( d.WithZ( 0 ).Length < 80 && d.z < 70 )
				{
					rb.SetVelocity( v + new Vector3( d.x * 3, d.y * 3, 900 + Random.Float( Random.Hash( play, k ), 0, 400 ) ), rb.AngularVelocity + Random.InSphere( Random.Hash( k, play ) ) * 8 );
					rb.Wake();
				}
			}
		}
		else if ( job == 2 )
		{
			var p = TapePos( f, k );
			var q = TapeRot( f, k );
			rb.SetTransform( p, q );
			rb.SetVelocity( (TapePos( to, k ) - p) / Tick, Spin( q, TapeRot( to, k ) ) );
			rb.Wake();
		}
		else if ( job == 3 )
			rb.SetVelocity( (TapePos( f, k ) - TapePos( to, k )) / Tick, Spin( TapeRot( to, k ), TapeRot( f, k ) ) );
	}

	/// <summary>A flash and a sound at p on the tape's clock (any thread: the slot is taken with an atomic).</summary>
	public static void AddEvent( Vector3 p, float loud, int kind, float histTime )
	{
		int e = Bump( WEvNext ) % MaxEvents;
		SetF( WEvTime + e, histTime );
		SetV3( WEvPos + e * 3, p );
		SetF( WEvLoud + e, loud );
		SetI( WEvKind + e, kind );
	}

	/// <summary>Give the crew this tick's job, or do it here when there is no crew.</summary>
	void Order( int job, int frame, int to )
	{
		Job[0] = job; Job[1] = Time.Tick; Job[2] = frame; Job[3] = to;
		if ( Scene.Count<RewindCrew>() > 0 ) return;
		for ( int k = 0; k < MaxTrack; k++ )
		{
			if ( k >= NTrack ) break;
			Work( k, job, frame, to, HistTime, (int)Vent_.w == Time.Tick, Vent_.xyz, Play );
		}
	}

	/// <summary>Angular velocity (rad/s, s&amp;box axes) that turns a into b in one tick.</summary>
	static Vector3 Spin( Rotation a, Rotation b )
	{
		var d = b * a.Inverse;
		float s = d.w < 0 ? -1 : 1;
		return new Vector3( d.x, d.y, d.z ) * (2 * s / Tick);
	}

	static float Omega( float h ) => 0.75f + 0.75f * MathF.Max( 0, MathF.Sin( h * 0.45f ) );

	// ---- every tick

	protected override void OnShowTick()
	{
		if ( !Built ) return;
		bool held = false;
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Living && Inside( v.Centre ) && Players.Input( v.Slot ).KeyDown( Keys.R ) ) held = true;
		if ( held ) DemoAt = new Vector2( 4, Time.Now );   // he found R himself: no demonstration
		held = held || Demonstrate();
		if ( held && !Rewinding )
		{
			Rewinding = true; Since = 0; TapeOut = false;
			if ( !DemoOn ) Raise( EvA );
			if ( Peril > 0.6f ) SaveFrom = Time.Now;
		}
		else if ( !held && Rewinding )
		{
			// a new branch: the recorded future is gone. If the exit is open here, the vent hisses: the window to step through
			if ( !Shut && !Solved ) { Exit_ = ExitHiss; ExitFor = 0; HissSound(); }
			Rewinding = false; Since = 0;
			Head = Play;
			for ( int e = 0; e < MaxEvents; e++ ) if ( GetF( WEvTime + (e) ) > HistTime ) SetF( WEvTime + (e), -100 );
			Order( 3, Play, Play > Oldest ? Play - 1 : Play );
		}
		float before = Since;
		Since += Time.Delta;
		if ( Rewinding && before < 3 && Since >= 3 ) Raise( EvB );
		RewindFx = RewindFx.Approach( Rewinding ? 1 : 0, Time.Delta * (Rewinding ? 6 : 3) );

		if ( Rewinding )
		{
			if ( Play > Oldest )
			{
				Play--;
				Order( 2, Play, Play > Oldest ? Play - 1 : Play );
				float a = GetF( WSweep + (Ring( Play )) ), b = GetF( WSweep + (Ring( Play > Oldest ? Play - 1 : Play )) );
				SweepRate = (b - a) / Tick;
				Sweep = a;
				BodyAt( ArmSlot ).SetKinematicTarget( ArmCentre, Rotation.FromYaw( b * 57.29578f ) );
				float hw = GetF( WHatch + Ring( Play ) );
				Exit_ = (int)(hw / 100);
				ExitFor = hw - Exit_ * 100;
			}
			else
			{
				TapeOut = true;
				Order( 2, Play, Play );
				SweepRate = 0;
			}
		}
		else
		{
			Play++;
			Head = Play;
			if ( Head - Oldest >= Frames ) Oldest = Head - Frames + 1;
			SetF( WSweep + Ring( Play ), Sweep );
			ExitStep();
			SetF( WHatch + Ring( Play ), ExitWord );
			Vents();
			SetU( WEvMade, 0 );
			Order( 1, Play, Play );
			foreach ( var v in Scene.All<Visitor>() )
				if ( v.Living && Inside( v.Centre ) && !InSafeSpot( v ) ) Told |= 4;
			float spin = Solved ? MathF.Max( 1 - (Time.Now - SolvedAt) / 1.5f, 0 ) : 1;   // on the solve the arm spins down
			float w = ArmOn ? Omega( HistTime ) * spin : 0;
			Sweep += w * Tick;
			SweepRate = w;
			BodyAt( ArmSlot ).SetKinematicTarget( ArmCentre, Rotation.FromYaw( Sweep * 57.29578f ) );
		}
		HistTime = Play * Tick;
		Threat();
		if ( !Solved ) OpenHatch( Room.Next, Shut ? 0 : 1 );
		Crossing();
		Sounds();
	}

	// ---- the exit's cycle (forwards only: backwards it comes off the tape)

	Vector3 Exit => Room.Door( Room.Next );
	/// <summary>The arm turns once he has stepped out of the safe spot and June's question has had its time (PACING.md 4.4); after a revive it waits for him to step out again.</summary>
	bool ArmOn => (Told & 4) != 0 && (OccupiedFor > ArmAfter || Deaths > 0 || Solved);

	/// <summary>The hatches' mouths (60 in deep): the entry is the safe place to watch from, the exit's is where to wait.</summary>
	bool SafeHere( Visitor v ) =>
		InSafeSpot( v ) || (v.Centre - Exit).WithZ( 0 ).Length < 60 + Visitor.Radius;

	float ExitWord => Exit_ * 100 + MathF.Min( ExitFor, 99 );

	void HissSound()
	{
		Sfx.At( Sfx.VentHiss, (uint)Slams + 7u, Floor + CrateVent, 0.8f * Sfx.Duck( Duck ) * Wake, 1, 1800 );
	}

	/// <summary>He is within d of the exit (nearest living visitor in the room).</summary>
	float NearestToExit()
	{
		float best = 1e9f;
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Living && Inside( v.Centre ) ) best = MathF.Min( best, (v.Centre - Exit).WithZ( 0 ).Length );
		return best;
	}

	/// <summary>The exit, forwards (backwards it comes off the tape).</summary>
	void ExitStep()
	{
		if ( Solved ) return;
		ExitFor += Tick;
		var crate = BodyAt( CrateSlot );
		float near = NearestToExit();
		if ( Exit_ == ExitOpen && near < SlamNear ) Throw( crate );
		else if ( Exit_ == ExitHiss && ExitFor >= Window ) Throw( crate );
		else if ( Exit_ == ExitThrown )
		{
			// the slam: the crate reaches the hatch (or misses it: the hatch shuts anyway)
			var cl = Local( crate.Position );
			bool atDoor = cl.x < -Half + CrateHalf + 26 && MathF.Abs( cl.y ) < 70 && cl.z < -Half + 120;
			if ( atDoor || ExitFor > Flight + 0.3f )
			{
				Exit_ = ExitShut; ExitFor = 0;
				if ( !DemoOn ) { Slams++; if ( Slams == 1 ) Moment(); }   // R-SHUT (his first slam, not the demonstration's)
				AddEvent( Exit, 1, 5, HistTime );
				Sfx.At( Sfx.CrateSlam, (uint)Slams, Exit, Sfx.Duck( Duck ) * Wake, 1, 2400 );
			}
		}
		else if ( Exit_ == ExitShut && near > OpenFar && ExitFor > (DemoAt.x == 1 || DemoAt.x == 2 ? 99 : 1) )
		{
			// he backed off: the exit opens again, the crate is back on its vent
			Exit_ = ExitOpen; ExitFor = 0;
			crate.SetTransform( CrateHome, Rotation.Identity );
			crate.SetVelocity( Vector3.Zero, Vector3.Zero );
			crate.Wake();
		}
	}

	/// <summary>
	/// The arrival demonstration (the playtest: the room has to explain itself). His first time in, while he stands in the safe
	/// spot: the vent throws the crate and slams the exit, and then the room rewinds itself (the tape look, the counter on
	/// the exit's wall running back) until the exit is open again, and lets go (the vent hisses: the window, then it slams
	/// again). Stepping out, or pressing R, ends it. Returns true while it holds the room's R.
	/// </summary>
	bool Demonstrate()
	{
		if ( DemoAt.x >= 4 ) return false;
		if ( Solved || Deaths > 0 || (Told & 4) != 0 ) { DemoAt = new Vector2( 4, Time.Now ); return false; }
		float since = Time.Now - DemoAt.y;
		if ( DemoAt.x == 0 && OccupiedFor > 3 && Exit_ == ExitOpen ) { Throw( BodyAt( CrateSlot ) ); DemoAt = new Vector2( 1, Time.Now ); }
		else if ( DemoAt.x == 1 && Exit_ == ExitShut && since > 1.6f ) DemoAt = new Vector2( 2, Time.Now );
		else if ( DemoAt.x == 2 && (!Shut && since > 1 || since > 3.5f) ) DemoAt = new Vector2( 3, Time.Now );
		else if ( DemoAt.x == 3 && since > 3 ) DemoAt = new Vector2( 4, Time.Now );
		return DemoAt.x == 2;
	}

	/// <summary>The vent throws the crate across the corner at the exit (it lands on the hatch in about Flight s).</summary>
	void Throw( Rigidbody crate )
	{
		Exit_ = ExitThrown; ExitFor = 0;
		if ( (Told & 2) == 0 ) { Told |= 2; Tell(); }
		var from = crate.Position;
		var to = Exit + new Vector3( 8, 0, -6 ) - from;
		var vel = new Vector3( to.x / Flight, to.y / Flight, (to.z + 400 * Flight * Flight) / Flight );
		crate.SetVelocity( vel, new Vector3( 0, 0, 4 ) );
		crate.Wake();
		AddEvent( Floor + CrateVent, 1, 3, HistTime );
	}

	/// <summary>Walking through the open exit solves it; the crate in flight kills; Progress for the narrator.</summary>
	void Crossing()
	{
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Living ) continue;
			var l = Local( v.Centre );
			if ( !Solved && !Shut && l.x < -Half + 8 && MathF.Abs( l.y ) < Room.HatchHalf ) { Solve(); continue; }
			if ( !Inside( v.Centre ) ) continue;
			if ( Solved ) continue;
			float near = (v.Centre - Exit).WithZ( 0 ).Length;
			float p = near < SlamNear ? 0.3f : 0.1f;
			if ( near < SlamNear && Slams > 0 ) p = 0.5f;
			if ( near < SlamNear && Exit_ == ExitHiss ) p = 0.8f;
			Progress = MathF.Max( Progress, p );
		}
	}

	// ---- the recorded sound (Code/Sfx.gs, SOUND.md): the tape's impacts forwards, and reversed while it runs back

	[Local] Vector4 Snd = new Vector4( 0, -100, 0, 0 );   // x: heard up to (tape s), y: the arm swing's sweep, z: the next bed segment, w: the hit budget
	[Local] int Heard, BedK, WhineK;
	[Local] float WhineAt;
	[Local] bool WasRewinding, WasTapeOut;

	void Sounds()
	{
		float duck = Sfx.Duck( Duck ) * Wake;
		float h = HistTime;
		if ( Rewinding != WasRewinding )
		{
			WasRewinding = Rewinding;
			if ( Rewinding ) { Sfx.Play2D( Sfx.RewindStart, (uint)EventCount[EvA], 0.7f * duck ); Snd.z = Time.Now + 0.5f; }
			else if ( !TapeOut ) Sfx.Play2D( Sfx.RewindStop, (uint)EventCount[EvA], 0.7f * duck );
			Snd.x = h;
		}
		if ( TapeOut && !WasTapeOut ) Sfx.Play2D( Sfx.TapeOut, (uint)EventCount[EvA], 0.8f * duck );
		WasTapeOut = TapeOut;
		// the arm's whine as it comes for him: its loop, louder and higher with Peril
		if ( Peril > 0.15f && !Rewinding && Exit_ != ExitHiss && Time.Now >= WhineAt )
		{
			if ( WhineAt < Time.Now - Sfx.SegPeriod ) WhineAt = Time.Now;
			Sfx.Seg2D( Sfx.ArmWhineSeg, WhineK++, (0.3f + 0.7f * Peril) * duck, 0.85f + 0.4f * Peril );
			WhineAt += Sfx.SegPeriod;
		}
		// the transport while rewinding: reversed tape chatter, 2 s segments
		if ( Rewinding && !TapeOut && Time.Now >= Snd.z )
		{
			if ( Snd.z < Time.Now - Sfx.SegPeriod ) Snd.z = Time.Now;
			Sfx.Seg2D( Sfx.RewindLoopSeg, BedK++, 0.9f * duck, 1 );
			Snd.z += Sfx.SegPeriod;
		}

		// impacts: forwards, each new event of the ring (its cursor); backwards, an event whose time the playhead is
		// about to reach: the reversed take ends on the hit, so it starts RevLen before. The chaos makes up to 180 a
		// second: a budget of 14 a second (4 at once) plays the loud ones and lets the soft ones go
		int made = (int)GetU( WEvNext );
		Snd.w = MathF.Min( Snd.w + Time.Delta * 14, 4 );
		if ( !Rewinding )
		{
			for ( int i = 0; i < MaxEvents; i++ )
			{
				int n = made - 1 - i;
				if ( n < Heard || Snd.w < 1 ) break;
				int e = n % MaxEvents;
				int kind = GetI( WEvKind + (e) );
				if ( kind < 3 && GetF( WEvLoud + (e) ) < 0.3f ) continue;
				Hit( e, kind, false, duck );
				Snd.w -= 1;
			}
		}
		else
		{
			for ( int e = 0; e < MaxEvents; e++ )
			{
				float te = GetF( WEvTime + (e) );
				if ( te < 0 || Snd.w < 1 ) continue;
				int kind = GetI( WEvKind + (e) );
				float lead = kind == 3 ? Sfx.VentBlastRevLen : Sfx.BallHitRevLen;
				if ( kind < 3 && GetF( WEvLoud + (e) ) < 0.3f ) continue;
				if ( te + lead >= h && te + lead < Snd.x ) { Hit( e, kind, true, duck ); Snd.w -= 1; }
			}
		}
		Heard = made;
		Snd.x = h;

		// the arm passing the camera: a whoosh timed to the bar's crossing (both ends sweep), backwards while rewinding
		var d = Camera.Main.WorldPosition - ArmCentre;
		float rate = MathF.Abs( SweepRate );
		if ( rate > 0.2f && d.WithZ( 0 ).Length < ArmHalf + 160 && d.z < 160 )
		{
			float rel = Sweep - MathF.Atan2( d.y, d.x );
			float r = rel - MathF.Floor( rel / MathF.PI + 0.5f ) * MathF.PI;       // -π/2..π/2: 0 when the bar points at him
			float ahead = SweepRate > 0 ? -r : r;                                     // how far the bar has still to turn
			if ( ahead > 0 && ahead < rate * 0.4f && MathF.Abs( Sweep - Snd.y ) > 1 && Exit_ != ExitHiss )   // the vent's hiss stands alone
			{
				Snd.y = Sweep;
				var u = new Vector3( MathF.Cos( Sweep ), MathF.Sin( Sweep ), 0 );
				var at = ArmCentre + u * MathX.Clamp( d.Dot( u ), -ArmHalf, ArmHalf );
				Sfx.At( Rewinding ? Sfx.ArmSwingRev : Sfx.ArmSwing, (uint)(Sweep * 10), at, 0.6f * MathF.Min( rate / 1.5f, 1 ) * duck, 0.9f + 0.15f * MathF.Min( rate, 1.5f ), 1400 );
			}
		}
	}

	/// <summary>Event e of the ring as a recorded hit: balls, crates, shards, a vent's blast, the arm hitting a visitor.</summary>
	void Hit( int e, int kind, bool reversed, float duck )
	{
		var p = GetV3( WEvPos + (e) * 3 );
		float loud = GetF( WEvLoud + (e) );
		uint seed = (uint)(GetF( WEvTime + (e) ) * 60) * 64u + (uint)e;
		float v = (0.2f + 0.35f * loud) * duck;   // many at once, often within Near of the camera: headroom
		if ( kind == 0 ) Sfx.At( reversed ? Sfx.BallHitRev : Sfx.BallHit, seed, p, v, 1, 1400 );
		else if ( kind == 1 ) Sfx.At( reversed ? Sfx.CrateHitRev : Sfx.CrateHit, seed, p, v, 1, 1400 );
		else if ( kind == 2 ) Sfx.At( reversed ? Sfx.CrateHitRev : Sfx.CrateHit, seed, p, 0.7f * v, 1.3f, 1400 );    // shards: smaller, brighter
		else if ( kind == 3 ) Sfx.At( reversed ? Sfx.VentBlastRev : Sfx.VentBlast, seed, p, 0.5f * duck, 1, 1600 );
		else Sfx.At( reversed ? Sfx.BallHitRev : Sfx.BrickThud, seed, p, 0.7f * duck, 0.75f, 1600 );                          // the arm hits a visitor
	}

	Vector3 Vent( int i ) => Floor + new Vector3( i % 2 == 0 ? 110 : -110, i < 2 ? 110 : -110, 0 );

	/// <summary>Every 2.4 s of tape a floor vent fires and throws what sits on it up in the air (the crew does the throwing).</summary>
	void Vents()
	{
		if ( Play % 144 != 0 ) return;
		var at = Vent( (Play / 144) % 4 );
		Vent_ = new Vector4( at.x, at.y, at.z, Time.Tick );
		AddEvent( at, 1, 3, HistTime );
	}

	/// <summary>Peril: the arm coming for a visitor's feet. It kills when it sweeps through them.</summary>
	void Threat()
	{
		float worst = 0;
		float rate = MathF.Abs( SweepRate );
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Living || !Inside( v.Centre ) || SafeHere( v ) ) continue;
			var p = Local( v.Feet );
			float r = p.WithZ( 0 ).Length;
			float low = p.z + Half;   // feet above the floor
			if ( r < 10 || r > ArmHalf + Visitor.Radius ) continue;
			float phi = MathF.Atan2( p.y, p.x );
			float ahead = SweepRate >= 0 ? phi - Sweep : Sweep - phi;           // the arm moves towards larger `ahead` ... gap to it
			float gap = Glsl.mod( ahead, MathF.PI );                            // two arms: every half turn
			float width = (Visitor.Radius + 5) / r;
			float behind = MathF.PI - gap;
			bool touching = gap < width || behind < width * 0.5f;
			float eta = rate > 0.01f ? MathF.Max( gap - width, 0 ) / rate : 99;
			float danger = (1 - (eta / 1.6f).Clamp( 0, 1 )) * (low < ArmTop + 30 ? 1 : 0.3f);
			if ( touching && low < ArmTop && !Rewinding && SweepRate > 0.05f && Time.Now - HitAt > 2 )
			{
				HitAt = Time.Now;
				AddEvent( v.Feet, 1, 4, HistTime );
				var tangent = new Vector3( -MathF.Sin( phi ), MathF.Cos( phi ), 0 ) * MathF.Sign( SweepRate );
				KillVisitor( v, (tangent * rate * r + Vector3.Up * 150) * Visitor.Mass, CauseArm );   // the arm sweeps him off and throws him
			}
			worst = MathF.Max( worst, danger );
		}
		Peril = Peril.Approach( worst, Time.Delta * 4 );
		if ( Peril > 0.5f && (Told & 1) == 0 ) { Told |= 1; Tell(); }
		if ( Peril < 0.1f ) Told &= ~1;
		if ( SaveFrom >= 0 )
		{
			if ( Time.Now - HitAt < 0.1f || Time.Now - SaveFrom > 6 ) SaveFrom = -1;
			else if ( Peril < 0.25f ) { SaveFrom = -1; Raise( EvC ); }
		}
	}

	// ---- every frame: the camera, the nudge's counter, the light

	protected override void OnShowFrame()
	{
		if ( !Built ) return;
		CamFwd = Camera.Main.WorldRotation.Forward;
		if ( Nudged >= 2 && !Solved && Time.Now - OpenAgo.y > 0.15f )
		{
			OpenAgo = new Vector2( -1, Time.Now );
			if ( Shut )
				for ( int k = 1; k < Frames; k++ )
				{
					int fr = Play - k;
					if ( fr < Oldest ) break;
					if ( GetF( WHatch + Ring( fr ) ) < ExitThrown * 100 ) { OpenAgo = new Vector2( k * Tick, OpenAgo.y ); break; }
				}
		}
		// the room's light goes cold and stutters while the tape runs back (after Room's OnUpdate, by name)
		if ( RewindFx > 0.001f )
		{
			float stutter = 1 + 0.08f * RewindFx * MathF.Sin( Time.Now * 31 ) * MathF.Sin( Time.Now * 13 );
			var cold = Color.Lerp( Color.White, new Color( 0.55f, 0.75f, 1.6f, 1 ), RewindFx );
			Scene.SetLight( Room.Light, WorldPosition, Room.Glow() * cold * 2 * (0.3f + 0.7f * Wake) * stutter, 300 );
		}
	}

	// ---- the screen: trails, impact flashes, and the rewind's tape look

	[Draw( After = Stage.Lighting )]
	Color Warp( in ScreenPixel px )
	{
		if ( !Awake || Seen < 0.01f || !Built ) return px.Color;
		float t = Time.Now;
		float fx = RewindFx;
		var col = px.Color;
		var uv = px.Uv;
		float aspect = px.Pixel.x / MathF.Max( px.Uv.x, 1e-4f ) / MathF.Max( px.Pixel.y / MathF.Max( px.Uv.y, 1e-4f ), 1 );

		if ( fx > 0.001f )
		{
			// a rewinding tape, kept crisp: the colours split a hair, fine scanlines, one tracking line rolling up the picture
			float band = MathX.Fract( uv.y * 0.5f + t * 0.6f );
			float track = MathF.Exp( -band * 90 );
			var c = new Vector2( 0.0018f * fx, 0 );
			var u = uv + new Vector2( track * 0.006f * fx, 0 );
			float r = Scene.Color.Sample( u + c ).r, g = Scene.Color.Sample( u ).g, b = Scene.Color.Sample( u - c ).b;
			var tape = new Color( r, g, b, 1 );
			float grey = r * 0.3f + g * 0.59f + b * 0.11f;
			tape = Color.Lerp( tape, new Color( grey * 0.9f, grey * 1.0f, grey * 1.15f, 1 ), 0.3f );
			tape *= 0.92f + 0.08f * MathF.Sin( px.Pixel.y * 3.14159f );
			tape += new Color( 1, 1, 1, 0 ) * track * 0.06f;
			col = Color.Lerp( col, tape, fx );
		}

		// the room's signage, on its walls: the exit's state bar and tape counter, the HOLD R placard
		col += Signs( px.WorldPosition, t, fx );

		if ( !Solved && Nudged >= 2 && OpenAgo.x > 0 )
			col = OpenCounter( col, px, uv, aspect );

		// danger: the edges pulse red as the arm comes; a hit flashes
		var edge = uv - new Vector2( 0.5f, 0.5f );
		float vign = (edge.Length * 1.6f).Clamp( 0, 1 );
		col += new Color( 1, 0.08f, 0.05f, 0 ) * vign * vign * vign * Peril * 0.35f;
		float hit = MathF.Exp( -(t - HitAt) * 8 );
		col = Color.Lerp( col, new Color( 1, 0.1f, 0.05f, 1 ) * 0.8f, hit * 0.25f );

		if ( fx > 0.001f ) col = Overlay( col, px, fx, t );
		return Color.Lerp( px.Color, col, Seen );
	}

	/// <summary>
	/// The room's signage, drawn where the pixel's surface is (crisp, no glow):
	/// <list type="bullet">
	/// <item>over the exit, a light bar and its frame: green open, red shut, amber blinking through the vent's window;</item>
	/// <item>above it, while the room runs back, a tape counter: &lt;&lt; and the seconds;</item>
	/// <item>on the far wall, facing the arrival spot, a stencilled placard: HOLD R / &lt;&lt; REVERSE (it pulses after the
	/// first slam until he has used R).</item>
	/// </list>
	/// </summary>
	Color Signs( Vector3 world, float t, float fx )
	{
		var none = new Color( 0, 0, 0, 0 );
		var q = Local( world );
		// the exit's wall
		var n = Room.Faces[Room.Next];
		if ( !Solved && MathF.Abs( q.Dot( n ) - Half ) < 5 )
		{
			var a = Room.Faces[Room.Next < 2 ? 3 : 1];   // along the wall
			float u = q.Dot( a ), z = q.z + Half;
			float top = 2 * Room.HatchHalf;
			var state = Exit_ == ExitHiss ? (MathF.Sin( t * 40 ) > 0 ? new Color( 1, 0.6f, 0.08f, 0 ) * 3 : none)
				: Shut ? new Color( 1, 0.08f, 0.05f, 0 ) * 2 : new Color( 0.15f, 1, 0.3f, 0 ) * 2;
			bool bar = MathF.Abs( u ) < Room.HatchHalf + 6 && z > top + 4 && z < top + 10;
			bool side = MathF.Abs( u ) > Room.HatchHalf + 1 && MathF.Abs( u ) < Room.HatchHalf + 5 && z < top + 10;
			if ( bar || side ) return state;
			// the tape counter above it while the room runs back: << and the seconds back
			if ( fx > 0.05f && z > 40 && z < 58 && MathF.Abs( u ) < 40 )   // on the door itself (gone when it opens)
			{
				float cw = 12;
				float lu = (u + 40) / cw - (int)((u + 40) / cw);
				int k = (int)((u + 40) / cw);
				int cs = (int)(MathF.Min( Since, 9.9f ) * 10);
				int code = k == 0 || k == 1 ? 39 : k == 3 ? 27 + cs / 10 : k == 5 ? 27 + cs % 10 : 0;
				if ( k == 4 && lu > 0.4f && lu < 0.6f && z < 43 ) return new Color( 0.75f, 0.9f, 1, 0 ) * 2 * fx;   // the point
				if ( code > 0 && k < 6 )
				{
					float ink = Glyphs.Sample( new Vector2( (code + lu) / 40, 1 - (z - 40) / 18 ) ).r;
					return new Color( 0.75f, 0.9f, 1, 0 ) * 2 * ink * fx;
				}
			}
		}
		// the placard on the wall he faces as he arrives
		int far = Room.Prev == 2 ? 3 : Room.Prev == 3 ? 2 : Room.Prev == 0 ? 1 : 0;
		var fn = Room.Faces[far];
		if ( MathF.Abs( q.Dot( fn ) - Half ) < 5 && Deaths + (Solved ? 99 : 0) < 99 )
		{
			var a = Room.Faces[far < 2 ? 3 : 1];
			float u = q.Dot( a );
			float z = q.z + Half;
			bool nag = Slams > 0 && EventCount[EvA] == 0;
			float glow = nag ? 1.4f + 0.8f * MathF.Sin( t * 5 ) : 1;
			var ink = new Color( 1, 0.86f, 0.62f, 0 ) * 1.6f * glow;
			// HOLD R: 22 in letters, 15 in apart, centred
			if ( z > 92 && z < 114 && MathF.Abs( u ) < 45 )
			{
				float x = (u + 45) / 15;
				int k = (int)x;
				if ( k < 6 ) return ink * Glyphs.Sample( new Vector2( (HoldR[k] + x - k) / 40, 1 - (z - 92) / 22 ) ).r;
			}
			// << REVERSE: 11 in letters
			if ( z > 76 && z < 87 && MathF.Abs( u ) < 37.5f )
			{
				float x = (u + 37.5f) / 7.5f;
				int k = (int)x;
				if ( k < 10 ) return ink * 0.7f * Glyphs.Sample( new Vector2( (Reverse[k] + x - k) / 40, 1 - (z - 76) / 11 ) ).r;
			}
		}
		return none;
	}

	/// <summary>The tier-2 nudge: a green bar and the seconds back to the last open moment, over the exit.</summary>
	Color OpenCounter( Color col, in ScreenPixel px, Vector2 uv, float aspect )
	{
		var at = Exit + new Vector3( 4, 0, Room.HatchHalf + 26 );
		if ( (at - Render.CameraPosition).Dot( CamFwd ) < 10 ) return col;
		var s = Render.WorldToScreen( at );
		float sh = px.Pixel.y / MathF.Max( px.Uv.y, 1e-4f );
		var o = (px.Uv - s) * sh;                                   // pixels from the counter's centre
		o = new Vector2( o.x * aspect, -o.y ) + new Vector2( 60, 16 );
		if ( o.x < 0 || o.x >= 120 || o.y < 0 || o.y >= 32 ) return col;
		var green = new Color( 0.3f, 1, 0.45f, 1 ) * 2;
		int cell = (int)(o.x / 20);
		float lx = o.x - cell * 20;
		int cs = (int)(MathF.Min( OpenAgo.x, 9.9f ) * 10);
		int digit = cell == 1 ? cs / 10 : cell == 3 ? cs % 10 : -1;
		if ( cell == 0 && MathF.Abs( o.y - 16 ) < 2 && lx > 4 && lx < 16 ) return Color.Lerp( col, green, 0.9f );   // the minus
		if ( cell == 2 && lx > 8 && lx < 12 && o.y < 5 ) return Color.Lerp( col, green, 0.9f );                      // the point
		if ( cell == 4 && lx < 14 && o.y > 8 && o.y < 26 ) return Color.Lerp( col, green, 0.5f );                    // an "open" block
		if ( digit < 0 ) return col;
		float ink = Digits.Sample( new Vector2( (digit + lx / 21) / 10, 1 - o.y / 32 ) ).r;
		return Color.Lerp( col, green, ink * 0.9f );
	}

	/// <summary>A soft screen-space glow round a world point (0 behind the camera).</summary>
	float Glow( Vector3 p, Vector2 uv, float aspect, float radius )
	{
		if ( (p - Render.CameraPosition).Dot( CamFwd ) < 10 ) return 0;
		float d = ((uv - Render.WorldToScreen( p )) * new Vector2( aspect, 1 )).Length;
		return MathF.Exp( -d * d / (radius * radius) );
	}

	/// <summary>The tape's counter: a blinking ◀◀, the seconds rewound, and how much tape is left.</summary>
	Color Overlay( Color col, in ScreenPixel px, float fx, float t )
	{
		float sh = px.Pixel.y / MathF.Max( px.Uv.y, 1e-4f );          // screen height in pixels
		var p = px.Pixel / sh * 1080;                                 // 1080p-normalised pixels
		bool blink = MathF.Sin( t * 7 ) > -0.3f;
		var white = new Color( 1, 1, 1, 1 ) * 2.2f;
		// ◀◀ at the top left
		for ( int k = 0; k < 2; k++ )
		{
			var q = p - new Vector2( 80 + k * 46, 90 );
			float x = q.x + 22, y = MathF.Abs( q.y );
			if ( x > 0 && x < 44 && y < x * 0.55f && blink ) col = Color.Lerp( col, white, fx );
		}
		// -SS.FF: how far back from the moment you pressed R
		float back = MathF.Min( Since, 99.99f );
		var o = p - new Vector2( 190, 66 );
		if ( o.y >= 0 && o.y < 48 && o.x >= -30 && o.x < 6 * 30 )
		{
			if ( o.x < 0 ) { if ( MathF.Abs( o.y - 24 ) < 3 && o.x > -24 && o.x < -6 ) col = Color.Lerp( col, white, fx ); }
			else
			{
				int cell = (int)(o.x / 30);
				float lx = o.x - cell * 30;
				int digit = -1;
				int cs = (int)(back * 100);
				if ( cell == 0 ) digit = (cs / 1000) % 10;
				if ( cell == 1 ) digit = (cs / 100) % 10;
				if ( cell == 3 ) digit = (cs / 10) % 10;
				if ( cell == 4 ) digit = cs % 10;
				if ( cell == 2 && lx > 12 && lx < 18 && o.y < 8 ) col = Color.Lerp( col, white, fx );
				if ( digit >= 0 && lx < 30 )
				{
					float ink = Digits.Sample( new Vector2( (digit + lx / 32) / 10, 1 - o.y / 48 ) ).r;
					col = Color.Lerp( col, white, ink * fx );
				}
			}
		}
		// the tape left behind the playhead: a bar under the counter that empties as you go back
		float TapeLeft = (float)(Play - Oldest) / Frames;   // of the history ring, still behind the playhead
		var bar = p - new Vector2( 60, 130 );
		if ( bar.y > 0 && bar.y < 8 && bar.x > 0 && bar.x < 300 )
		{
			bool full = bar.x < 300 * TapeLeft;
			var c = full ? (TapeLeft < 0.15f && blink ? new Color( 1, 0.2f, 0.1f, 1 ) * 2 : Room.Tint * 1.8f) : new Color( 0.1f, 0.1f, 0.12f, 1 );
			col = Color.Lerp( col, c, fx * 0.9f );
		}
		return col;
	}

	// ---- the GPU's own sound: the arm's motor, its phase the arm's angle, so it whines backwards too (the impacts, the
	// arm's whoosh and the tape transport are recorded: Sounds())

	protected override Vector2 OnAudio( float t )
	{
		if ( !Awake || !Built ) return Vector2.Zero;
		var sound = Vector2.Zero;
		float x = Sweep * 520;
		float hum = (MathF.Sin( x ) + 0.5f * MathF.Sin( 2 * x ) + 0.3f * MathF.Sin( 3 * x )) * 0.05f * MathF.Min( MathF.Abs( SweepRate ), 1.5f ) * (Exit_ == ExitHiss ? 0 : 1);
		sound += Audio.At( ArmCentre, hum * Bed, 900 );   // the arm's motor is the room's bed (PACING.md 6.1)
		return sound * Wake * Sfx.Duck( Duck );
	}
}
