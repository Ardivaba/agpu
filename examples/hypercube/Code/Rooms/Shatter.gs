/// <summary>
/// Room 5, The Shatter: the four walls are lined, floor to ceiling, with about 16,000 physics bricks laid in running
/// bond, two deep. A brick costs nothing while it is part of a wall: it is a static body. Left click fires a
/// shockwave where you look. It blows the bricks round it out of the wall into the room, and from then on the wall
/// falls by its own rules: a brick with nothing static left under it drops, and a brick that has lost one of its two
/// supports may drop too, so a hole climbs the wall as a ragged arch and sometimes brings the whole wall down. Falling
/// bricks rain on the visitor (Peril, from their speed and how close they come over his head; enough of them on his
/// head at once kills him), raise dust where they land, and uncover the shell's glowing panels behind, so the room's
/// light changes as the walls fall. Walking into a wall knocks its bricks out. When the room falls asleep, every
/// brick goes back into its wall and turns static again. Bodies and scene instances are spawned on the GPU at fixed
/// slots (Pool.., Inst..), so nothing is in scene.json; the bitmasks and rings live in sg_state (ROOMS.md registry).
/// </summary>
[Title( "The Shatter" ), Category( "Hypercube" ), Icon( "grid_on" )]
public sealed class Shatter : RoomShow
{
	// ---- the walls (one place to tune the counts): 4 walls x Layers deep x Rows x up to Cols bricks
	public const int Walls = 4, Layers = 2, Rows = 64, Cols = 33;
	public const float BrickLength = 12, BrickHeight = 6, BrickDepth = 6;
	public const int Slots = Walls * Layers * Rows * Cols;          // brick ids (a few unused: doorways, short rows)
	/// <summary>First physics body and scene instance slot (ROOMS.md registry: 8192..~30000).</summary>
	/// <summary>Physics body slots: a recycled pool of Ring bodies, ring entry e = body Pool + e (ROOMS.md registry).</summary>
	public const uint Pool = 2592;
	/// <summary>Scene instance slots: one per brick id, Inst + id (ROOMS.md registry).</summary>
	public const uint Inst = 8192;
	const int BuildPerTick = 2048;          // spawns (and resets) per tick
	const int FreePerTick = 110;            // bricks turned dynamic per tick, at most (each is serial work on the show's one thread: 400 in a tick hitched the first blast for four frames)
	const int MaxLive = 1200;               // dynamic bricks at once, at most: the walls wait while the rubble settles
	public const int Ring = 4096;                  // the freed bricks, newest last: watched for Peril, dust, sound and settling
	const uint FrozenBit = 0x80000000;      // a ring entry whose brick has settled and is static again
	/// <summary>
	/// A frozen entry still for DeepAfter s gives its body up: the brick's instance lies where it settled and costs the
	/// physics nothing (rubble bodies were most of the room's cost after a collapse). A blast near it, a visitor wading into
	/// it, or the doorway's sweep gives it a body again.
	/// </summary>
	const uint GoneBit = 0x40000000;
	const uint EntryBits = FrozenBit | GoneBit;
	const float DeepAfter = 4;
	const int Clacks = 24;                  // impact sounds
	const float BlastRadius = 64;
	/// <summary>How far a shockwave reaches: it lands on the first face along the look, or in the air this far out.</summary>
	const float BlastRange = 190;
	// ---- the puzzle (PUZZLES.md 5): the exit is bricked over; clear its doorway (|across| < 48, under 96 in up) to open it.
	// Every 20 s the room shudders and drops what hangs on one support
	public const int CauseBricks = 1, CauseBlast = 2;
	const float DoorHalf = 48, DoorTop = 96, ShockEvery = 20, ShockTell = 1.5f;
	const float Lining = Layers * BrickDepth;
	const float Inner = Half - Lining;      // the lining's room-side face, from the centre

	// ---- sg_state words (ROOMS.md registry: Shatter 2,445,000 .. 2,461,383)
	public const int StateBase = 2445000;
	const int WStatic = StateBase;                         // per (wall, layer, row): 2 words, bit c = brick c is static
	const int WGap = WStatic + Walls * Layers * Rows * 2;  // the same shape: a doorway (counts as support, never falls)
	const int WFall = WGap + Walls * Layers * Rows * 2;     // Ring: brick ids
	const int WFallAt = WFall + Ring;                      // Ring: when it was freed
	const int WFallSpeed = WFallAt + Ring;                 // Ring: its speed last tick (in/s) << 8 | ticks it has been at rest
	const int WClackAt = WFallSpeed + Ring;                // Clacks: time, position (3), loudness
	const int WClackPos = WClackAt + Clacks;
	const int WClackLoud = WClackPos + Clacks * 3;
	const int WTotal = WClackLoud + Clacks;               // the crew's sums for the tick (atomics), read and cleared by the show:
	const int TMoving = 0, TLanded = 1, TPeril = 2, TCrush = 3, TCrushDir = 4, TFrozen = 7, TClackNext = 9;
	public const int StateEnd = WTotal + 10;       // < 2,461,384
	[Glsl( "sgStateF({0})" )] static float GetF( int w ) => 0;
	[Glsl( "sgStateU({0})" )] static uint GetU( int w ) => 0;
	[Glsl( "sgStateV3({0})" )] static Vector3 GetV3( int w ) => default;
	[Glsl( "sgSetF({0}, {1})" )] static void SetF( int w, float v ) { }
	[Glsl( "sgSetU({0}, {1})" )] static void SetU( int w, uint v ) { }
	[Glsl( "sgSetV3({0}, {1})" )] static void SetV3( int w, Vector3 v ) { }
	[Glsl( "int(atomicAdd(sg_state[{0}], uint({1})))" )] static int Add( int w, int v ) => 0;
	[Glsl( "atomicMax(sg_state[{0}], floatBitsToUint(max({1}, 0.0)))" )] static void Max( int w, float v ) { }
	[Glsl( "sgStateI({0})" )] static int GetI( int w ) => 0;

	// ---- engine GLSL (bodies and instances at explicit slots, as examples/landslide does)
	[Glsl( "{0}" )] static Rigidbody BodyAt( uint index ) => default;
	[Glsl( "sgBodyAlive({0})" )] static bool Alive( uint body ) => false;
	[Glsl( "int(sg_meshes.length())" )] static int MeshCount => 0;
	[Glsl( "(sg_meshes[{0}].aabbMax.xyz - sg_meshes[{0}].aabbMin.xyz)" )] static Vector3 MeshSize( int mesh ) => default;
	[Glsl( "sg_instances[{0}].mesh" )] static uint MeshOf( uint slot ) => 0;
	[Glsl( "sg_instances[{0}].material" )] static uint MaterialOf( uint slot ) => 0;
	[Glsl( "sg_instances[{0}].flags" )] static uint FlagsOf( uint slot ) => 0;
	[Glsl( "int(sgSceneInstanceCapacity())" )] static int InstanceCapacity => 0;
	[Glsl( "(sg_instances[{0}].position = vec4(sgSboxToWorld({1}), 0.0), sg_instances[{0}].rotation = vec4(0.0, 0.0, 0.0, 1.0), sg_instances[{0}].scale = vec4({2}, uintBitsToFloat(packUnorm4x8(clamp({3}, 0.0, 1.0)))), sg_instances[{0}].mesh = {4}, sg_instances[{0}].material = {5}, sg_instances[{0}].entityId = 0u, sg_instances[{0}].flags = 11u)" )]
	static void Show( uint slot, Vector3 pos, Vector3 scale, Color tint, uint mesh, uint material ) { }   // no shadow while it stands in its wall (15k casters cost ~6 ms)
	/// <summary>A brick casts a shadow once it falls (bit 4), and stops when it goes back into its wall.</summary>
	[Glsl( "(sg_instances[{0}].flags = {1} ? (sg_instances[{0}].flags | 4u) : (sg_instances[{0}].flags & ~4u))" )]
	static void Shadow( uint slot, bool on ) { }
	[Glsl( "(sgSpawnBodyEx({0}, 2, 2u, sgSboxToWorld({2}), vec4(0.0, 0.0, 0.0, 1.0), sgSboxExtentsToWorld({3}), -({4}), 0.75, 0.05, sgSboxToWorld({5}), sgSboxDirToWorld({6}), 1.0, 0u, 0u, {1}), sgSetBodyFlags({0}, 1024u, 0u))" )]
	static void SpawnDynamic( uint body, uint instance, Vector3 pos, Vector3 half, float mass, Vector3 vel, Vector3 spin ) { }
	[Glsl( "(sgSpawnBodyEx({0}, 2, 2u, sgSboxToWorld({2}), sgSboxQuatToWorld({3}), sgSboxExtentsToWorld({4}), -({5}), 0.75, 0.05, sgSboxToWorld({6}), vec3(0.0), 1.0, 0u, 0u, {1}), sgSetBodyFlags({0}, 1024u, 0u))" )]
	static void SpawnAt( uint body, uint instance, Vector3 pos, Rotation rot, Vector3 half, float mass, Vector3 vel ) { }
	[Glsl( "sgWorldToSbox(sg_instances[{0}].position.xyz)" )] static Vector3 InstPos( uint slot ) => default;
	[Glsl( "sgWorldQuatToSbox(sg_instances[{0}].rotation)" )] static Rotation InstRot( uint slot ) => default;
	/// <summary>Remove a brick's body but keep its slot out of the free list (the slot range is this room's).</summary>
	[Glsl( "sgPhysCommand(SG_PHYS_CMD_DESTROY, {0}, 1u, 0u, vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0))" )]
	static void Unbody( uint body ) { }
	[Glsl( "(sg_instances[{0}].position = vec4(sgSboxToWorld({1}), 0.0), sg_instances[{0}].rotation = vec4(0.0, 0.0, 0.0, 1.0))" )]
	static void Place( uint slot, Vector3 pos ) { }
	[Glsl( "sgSetBodyType({0}, 2, -({1}))" )] static void MakeDynamic( uint body, float mass ) { }
	[Glsl( "sgSetBodyType({0}, 0, 0.0)" )] static void MakeStatic( uint body ) { }
	/// <summary>Unlink an instance from the body that drove it (the body slot goes to another brick).</summary>
	[Glsl( "(sg_instances[{0}].position.w = 0.0)" )] static void Unlink( uint slot ) { }
	static void Clack( Vector3 p, float loud )
	{
		int k = Add( WTotal + TClackNext, 1 ) % Clacks;
		SetF( WClackAt + k, Time.Now );
		SetV3( WClackPos + k * 3, p );
		SetF( WClackLoud + k, loud );
	}

	// ---- state
	[State] public Vector3 Blast;
	[State] public float BlastAt = -100;
	[State] public int Moving;             // falling bricks moving faster than 60 in/s
	[State] public int Down;               // bricks out of the walls
	[State] public float Rumble;           // 0..1 for the sound
	/// <summary>Bit 0: a wall is coming down; 1: this tick's collapse pass is an aftershock; 2: the sound heard that collapse; 3: he has stepped out of the safe spot since he (re)arrived.</summary>
	[State] int Flags;
	/// <summary>Bricks still standing in the exit's doorway (0: Solve), of DoorTotal.</summary>
	[State] public int DoorLeft, DoorTotal;
	/// <summary>Seconds to the next aftershock, and whether this tick's collapse pass is one.</summary>
	/// <summary>The aftershocks: x seconds to the next one, y when the last one struck; z when he was last hit.</summary>
	[State] public Vector3 Shock = new Vector3( ShockEvery, -100, -100 );
	/// <summary>
	/// The false victory (PACING.md 4.5, turn 2): x the phase (0 waiting, 1 the arch shudders, 2 it has fallen, 3 over or
	/// skipped), y when the phase began, z when the dust settled afterwards (the narrator's SH-WELL; -100 until then).
	/// </summary>
	[State] public Vector3 Turn = new Vector3( 0, 0, -100 );
	[State] float Crush;                   // bricks on his head, recently (decays)
	[Local] Vector3 CrushDir;              // which way they were going (the body is thrown that way)
	[Local] int BlastLeft;                 // ticks the last blast still frees bricks
	[Local] public int Built;                     // brick ids spawned so far (Slots = all)
	[Local] int Resetting = -1;            // the next brick id to put back in its wall (-1: none)
	[Local] public int FallNext, FallCount;
	[State] int Dirty = 255;               // bit w * Layers + l: that wall layer may have bricks left without support
	[Local] int Epoch;
	[Local] uint BrickMesh, BrickMaterial;
	[Local] Vector3 MeshExtent;
	[Local] int FirstId = -1;              // the first brick spawned (its instance tells a scene reset)
	[Local] int Bricks;                    // spawned bricks (the count to report)
	[State] public int Frozen;             // fallen bricks at rest, static again (rubble)
	[Local] int SweepAt;
	[Local] public int BlastTick = -1;   // the tick of the last shockwave (the crew kicks the fallen bricks near it)
	/// <summary>The fallen bricks in the ring (the crew tends entries [0, Fallen)).</summary>
	public int Fallen => Math.Min( FallCount, Ring );
	/// <summary>The exit's outward normal (the crew keeps its doorway clear).</summary>
	public Vector3 ExitNormal => Normal( Room.Next );

	// ---- the bricks' layout

	static int WallOf( int id ) => id / (Layers * Rows * Cols);
	static int LayerOf( int id ) => id / (Rows * Cols) % Layers;
	static int RowOf( int id ) => id / Cols % Rows;
	static int ColOf( int id ) => id % Cols;
	static int Id( int w, int l, int r, int c ) => ((w * Layers + l) * Rows + r) * Cols + c;
	static int RowWord( int w, int l, int r ) => ((w * Layers + l) * Rows + r) * 2;

	/// <summary>Bricks along wall w: the X walls (0, 1) run the full width; the Y walls fit between them.</summary>
	static int Count( int w ) => w < 2 ? 32 : 30;
	static float Span( int w ) => w < 2 ? 2 * Half : 2 * Half - 2 * Lining;
	static Vector3 Normal( int w ) => Room.Faces[w];
	static Vector3 Along( int w ) => w < 2 ? Vector3.Left : Vector3.Forward;
	/// <summary>Running bond: odd courses start with a half brick, and so have one brick more.</summary>
	static bool Odd( int l, int r ) => (r + l) % 2 == 1;
	static int InRow( int w, int l, int r ) => Odd( l, r ) ? Count( w ) + 1 : Count( w );

	/// <summary>Brick (w, l, r, c): its centre along the wall (u, from the wall's middle) and its length.</summary>
	static Vector2 Extent( int w, int l, int r, int c )
	{
		float L = Span( w ) / Count( w );
		float a = -Span( w ) / 2;
		if ( !Odd( l, r ) ) return new Vector2( a + (c + 0.5f) * L, L );
		if ( c == 0 ) return new Vector2( a + L / 4, L / 2 );
		if ( c == Count( w ) ) return new Vector2( -a - L / 4, L / 2 );
		return new Vector2( a + c * L, L );
	}

	/// <summary>The brick's place in its wall (room axes) and half extents (s&amp;box axes, no rotation).</summary>
	Vector3 Home( int w, int l, int r, int c ) => Home( w, l, r, c, Extent( w, l, r, c ) );
	Vector3 Home( int w, int l, int r, int c, Vector2 e )
	{
		float depth = Half - BrickDepth * (l + 0.5f);
		return Normal( w ) * depth + Along( w ) * e.x + new Vector3( 0, 0, -Half + (r + 0.5f) * BrickHeight );
	}
	static Vector3 HalfSize( int w, float length )
	{
		var a = Along( w ).Abs() * (length / 2 - 0.02f);
		var n = Normal( w ).Abs() * (BrickDepth / 2 - 0.02f);
		return a + n + new Vector3( 0, 0, BrickHeight / 2 - 0.02f );
	}

	/// <summary>An open doorway in wall w: the entry always, the exit once solved (bricks there are left out and count as support).</summary>
	bool InDoor( int w, Vector2 e, int r )
	{
		if ( !Room.OnTour( w ) || w == Room.Next && !Solved ) return false;
		float top = -Half + 2 * Room.HatchHalf + 6;
		float z0 = -Half + r * BrickHeight;
		return z0 < top && MathF.Abs( e.x ) - e.y / 2 < Room.HatchHalf + 4;
	}

	/// <summary>The entry hatch's mouth (60 in deep): the safe place to watch from.</summary>
	bool SafeHere( Visitor v ) => InSafeSpot( v );

	/// <summary>The narrator's nudge ladder (PUZZLE_RESEARCH.md 6.3): tier 0 the door's glow flares, tier 2 a crack of light runs along its bottom course.</summary>
	public void Nudge( int tier ) => Nudged = Math.Max( Nudged, tier );
	protected override void OnNudge( int tier ) => Nudge( tier );
	[Local] public int Nudged = -1;

	/// <summary>Brick (w, e, r) stands in the exit's doorway: its cells must all come down.</summary>
	bool DoorCell( int w, Vector2 e, int r ) =>
		w == Room.Next && -Half + r * BrickHeight < -Half + DoorTop && MathF.Abs( e.x ) - e.y / 2 < DoorHalf;

	static float Mass => BrickLength * BrickHeight * BrickDepth * 0.012f;

	bool IsStatic( int w, int l, int r, int c )
	{
		uint word = GetU( WStatic + RowWord( w, l, r ) + c / 32 );
		return ((word >> (c % 32)) & 1) != 0;
	}
	bool Holds( int w, int l, int r, int c )
	{
		int k = RowWord( w, l, r ) + c / 32;
		uint word = GetU( WStatic + k ) | GetU( WGap + k );
		return ((word >> (c % 32)) & 1) != 0;
	}
	void SetBit( int at, int c, bool on )
	{
		int k = at + c / 32;
		uint bit = 1u << (c % 32);
		uint word = GetU( k );
		SetU( k, on ? word | bit : word & ~bit );
	}

	// ---- lifetime

	protected override void OnWake()
	{
		if ( Built == 0 || FlagsOf( Inst + (uint)FirstId ) == 0 ) Begin();
	}

	void Begin()
	{
		Built = 0;
		Bricks = 0;
		DoorTotal = 0; DoorLeft = 0;
		Resetting = -1;
		// the scene's 24 x 12 x 12 brick box, scaled per brick
		BrickMesh = 0xFFFFFFFF;
		for ( int m = 0; m < 64; m++ )
		{
			if ( m >= MeshCount ) break;
			var s = MeshSize( m );
			if ( MathF.Abs( s.x - 0.6096f ) < 0.01f && MathF.Abs( s.y - 0.3048f ) < 0.01f && MathF.Abs( s.z - 0.3048f ) < 0.01f ) BrickMesh = (uint)m;
		}
		MeshExtent = BrickMesh != 0xFFFFFFFF ? MeshSize( (int)BrickMesh ) : Vector3.One;
		BrickMaterial = 0xFFFFFFFF;
		for ( int s = 0; s < 4096; s++ )
		{
			if ( s >= InstanceCapacity ) break;
			if ( FlagsOf( (uint)s ) != 0 && MeshOf( (uint)s ) == BrickMesh ) { BrickMaterial = MaterialOf( (uint)s ); break; }
		}
		for ( int k = 0; k < Walls * Layers * Rows * 2; k++ ) { SetU( WStatic + k, 0 ); SetU( WGap + k, 0 ); }
		FallNext = 0; FallCount = 0; Dirty = 255;
		for ( int k = 0; k < Clacks; k++ ) SetF( WClackAt + k, -100 );
		for ( int k = 0; k < 10; k++ ) SetU( WTotal + k, 0 );
	}

	/// <summary>Spawn the next bricks (BuildPerTick a tick): static bodies, each driving its own scene instance.</summary>
	void BuildSome()
	{
		for ( int n = 0; n < BuildPerTick; n++ )
		{
			if ( Built >= Slots ) break;
			int id = Built;
			Built++;
			int w = WallOf( id ), l = LayerOf( id ), r = RowOf( id ), c = ColOf( id );
			if ( c >= InRow( w, l, r ) ) continue;
			var e = Extent( w, l, r, c );
			if ( InDoor( w, e, r ) ) { SetBit( WGap + RowWord( w, l, r ), c, true ); continue; }
			uint body = Inst + (uint)id;   // its scene instance (a body comes when it falls)
			var at = WorldPosition + Home( w, l, r, c, e );
			var half = HalfSize( w, e.y );
			Show( body, at, Scale( half - (Vector3.One - Normal( w ).Abs()) * 0.35f ), Tint( id, r ), BrickMesh, BrickMaterial );   // mortar lines
			if ( FirstId < 0 ) FirstId = id;
			SetBit( WStatic + RowWord( w, l, r ), c, true );
			Bricks++;
			if ( DoorCell( w, e, r ) ) { DoorTotal++; DoorLeft++; }
		}
	}

	/// <summary>Instance scale for s&amp;box half extents (the mesh's axes are physics space: x = -y, y = z, z = -x).</summary>
	Vector3 Scale( Vector3 half ) => new Vector3( 2 * half.y * 0.0254f / MeshExtent.x, 2 * half.z * 0.0254f / MeshExtent.y, 2 * half.x * 0.0254f / MeshExtent.z );

	Color Tint( int id, int r )
	{
		uint h = Random.Hash( 55, id );
		float v = Random.Float( h );
		var c = Color.Lerp( new Color( 1, 0.92f, 0.86f, 1 ), new Color( 0.72f, 0.56f, 0.5f, 1 ), v );
		if ( Random.Float( h + 1 ) < 0.06f ) c = c * 0.55f;                 // the odd burnt brick
		float soot = 1 - 0.25f * MathF.Exp( -r * 0.15f );                   // darker near the floor
		return new Color( c.r * soot, c.g * soot, c.b * soot, 1 );
	}

	/// <summary>He came back to life in here (PUZZLES.md 5): every brick back in its wall, the door bricked again.</summary>
	protected override void OnReset()
	{
		if ( Built < Slots ) return;
		Resetting = 0;
		Rumble = 0; Moving = 0; Crush = 0; Flags = 0;
	}

	protected override void OnSleep()
	{
		if ( Built > 0 ) Resetting = 0;
		Rumble = 0; Moving = 0; Crush = 0; Flags &= ~11;
	}

	/// <summary>Asleep: put the bricks back in their walls, a few thousand a tick, so a sleeping room costs nothing.</summary>
	protected override void OnFixedUpdate()
	{
		base.OnFixedUpdate();
		if ( !Awake && Resetting >= 0 ) ResetSome();
	}

	void ResetSome()
	{
		for ( int n = 0; n < BuildPerTick; n++ )
		{
			if ( Resetting >= Built ) { Resetting = -1; Down = 0; Frozen = 0; Shock = new Vector3( ShockEvery, Shock.y, Shock.z ); break; }
			int id = Resetting;
			Resetting++;
			if ( id < Ring && id < FallCount ) Unbody( Pool + (uint)id );   // the pool slot (body), not the brick
			int w = WallOf( id ), l = LayerOf( id ), r = RowOf( id ), c = ColOf( id );
			if ( c >= InRow( w, l, r ) || IsStatic( w, l, r, c ) ) continue;
			var e = Extent( w, l, r, c );
			if ( InDoor( w, e, r ) ) { SetBit( WGap + RowWord( w, l, r ), c, true ); continue; }
			if ( DoorCell( w, e, r ) )
			{
				// learned progress is kept: a door brick that came down stays down (out of sight), and holds up what's above
				Unlink( Inst + (uint)id );
				Place( Inst + (uint)id, WorldPosition + new Vector3( 0, 0, -4000 ) );
				SetBit( WGap + RowWord( w, l, r ), c, true );
				continue;
			}
			Unlink( Inst + (uint)id );
			Shadow( Inst + (uint)id, false );
			Place( Inst + (uint)id, WorldPosition + Home( w, l, r, c, e ) );
			SetBit( WStatic + RowWord( w, l, r ), c, true );
		}
		if ( Resetting < 0 ) { FallNext = 0; FallCount = 0; Dirty = 255; }
	}

	// ---- every tick

	protected override void OnShowTick()
	{
		if ( Resetting >= 0 ) { ResetSome(); if ( Resetting >= 0 ) return; }
		if ( Built < Slots ) { BuildSome(); return; }
		int budget = FreePerTick;

		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Living || !Inside( v.Centre ) ) continue;
			if ( Players.Input( v.Slot ).Pressed( "Attack1" ) )
			{
				Blast = Aim( v.Eye, v.Forward );
				BlastAt = Time.Now;
				Raise( EvA );
				var fromBlast = v.Centre - Blast;
				if ( fromBlast.Length < 48 ) KillVisitor( v, (fromBlast.WithZ( 0 ).Normal + Vector3.Up * 0.4f) * 600 * Visitor.Mass, CauseBlast );   // point blank
				BlastTick = Time.Tick;
				BlastLeft = 8;   // the blast frees its bricks over the next few ticks (FreePerTick each)
			}
			// shouldering into a wall knocks its bricks out
			budget -= Burst( v.Centre, Visitor.Radius + 4, 60, budget );
		}

		if ( BlastLeft > 0 )
		{
			int freed = Burst( Blast, BlastRadius, 900, budget );
			budget -= freed;
			BlastLeft = freed > 0 ? BlastLeft - 1 : 0;
		}
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.Living && Inside( v.Centre ) && !InSafeSpot( v ) ) Flags |= 8;
		Aftershocks();
		FalseVictory();
		budget = Math.Min( budget, MaxLive - (Down - Frozen) );
		if ( budget > 0 ) budget -= Collapse( budget );
		Flags &= ~2;
		if ( !Solved && DoorTotal > 0 )
		{
			Progress = MathF.Max( Progress, 0.9f * (1 - (float)DoorLeft / DoorTotal) );
			if ( DoorLeft <= 0 )
			{
				if ( Hanging() < 0.15f ) Moment();   // "You took the roof off first"
				Solve();
			}
		}
		Gather();

		bool falling = Moving >= 20;
		if ( falling && (Flags & 1) == 0 ) Raise( EvB );     // story: the wall came down
		Flags = falling ? Flags | 1 : Flags & ~1;
		Rumble = Rumble.Approach( MathF.Min( Moving / 400.0f, 1 ), Time.Delta * 3 );
		Sounds();
	}

	// ---- the recorded sound (Code/Sfx.gs, SOUND.md): the shockwave, bricks landing, a wall coming down

	[Local] Vector3 Snd = new Vector3( -100, -100, 0 );   // x: the blast last heard, y: the collapse last heard, z: the hit budget

	void Sounds()
	{
		float duck = Sfx.Duck( Duck ) * Wake;
		if ( BlastAt > Snd.x )
		{
			Snd.x = BlastAt;
			Sfx.Play2D( Sfx.Shockwave, (uint)EventCount[EvA], 0.85f * duck );   // the visitor's own blast: felt, not placed
		}
		bool collapsing = (Flags & 1) != 0, was = (Flags & 4) != 0;
		if ( collapsing && !was && Time.Now - Snd.y > 3 )
		{
			Snd.y = Time.Now;
			var at = Time.Now - BlastAt < 4 ? Blast : Floor;
			Sfx.At( Sfx.Collapse, (uint)EventCount[EvB], at, duck, 1, 2400 );
		}
		if ( !collapsing && was && Time.Now - Snd.y < 12 && !PreHush )
			Sfx.At( Sfx.Debris, (uint)EventCount[EvB], Time.Now - BlastAt < 8 ? Blast : Floor, 0.7f * duck, 1, 2000 );
		Flags = collapsing ? Flags | 4 : Flags & ~4;
		// bricks landing (the clack ring, written by the crew): the loudest new ones, a budget of 14 a second (4 at once;
		// a collapse lands hundreds, and the Collapse take carries the mass). A played clack's loudness is negated, so it
		// plays once
		Snd.z = MathF.Min( Snd.z + Time.Delta * 14, 4 );
		if ( !PreHush )
		for ( int played = 0; played < 4; played++ )
		{
			if ( Snd.z < 1 ) break;
			int best = -1;
			float loudest = 0;
			for ( int k = 0; k < Clacks; k++ )
			{
				float l = GetF( WClackLoud + k );
				if ( l > loudest && Time.Now - GetF( WClackAt + k ) < 0.3f ) { loudest = l; best = k; }
			}
			if ( best < 0 ) break;
			SetF( WClackLoud + best, -loudest );
			Snd.z -= 1;
			var p = GetV3( WClackPos + best * 3 );
			uint seed = (uint)(GetF( WClackAt + best ) * 60) * 32u + (uint)best;
			if ( loudest > 0.45f ) Sfx.At( Sfx.BrickThud, seed, p, (0.4f + 0.6f * loudest) * duck, 1, 2000 );
			else Sfx.At( Sfx.BrickHit, seed, p, (0.3f + loudest) * duck, 1, 1600 );
		}
	}

	/// <summary>
	/// Turn 2 (PACING.md 4.5): 2.5 s after the solve, if he is at least 100 in from the door, the arch over it shudders for
	/// 1.5 s and falls in front of the door (never on him: a solved room never kills; the crew keeps the doorway clear).
	/// When the dust has settled, Turn.z is stamped (SH-WELL). A fast player who is already at the door skips it.
	/// </summary>
	void FalseVictory()
	{
		if ( !Solved || Turn.x >= 3 ) return;
		float since = Time.Now - SolvedAt;
		if ( Turn.x == 0 && since >= 2.5f )
		{
			float near = 1e9f;
			foreach ( var v in Scene.All<Visitor>() )
				if ( v.Living ) near = MathF.Min( near, (v.Centre - Room.Door( Room.Next )).WithZ( 0 ).Length );
			if ( near < 100 ) { Turn = new Vector3( 3, Time.Now, -100 ); return; }
			Turn = new Vector3( 1, Time.Now, -100 );
			Shock = new Vector3( Shock.x, Time.Now, Shock.z );   // the shudder: tremor
			Sfx.Play2D( Sfx.Rumble, (uint)EventCount[EvB] + 77u, 0.9f * Sfx.Duck( Duck ) * Wake );
		}
		else if ( Turn.x == 1 && Time.Now - Turn.y >= 1.5f )
		{
			Turn = new Vector3( 2, Time.Now, -100 );
			Shock = new Vector3( Shock.x, Time.Now, Shock.z );
			ArchFall();
			Sfx.At( Sfx.Collapse, (uint)EventCount[EvB] + 78u, Room.Door( Room.Next ), Sfx.Duck( Duck ) * Wake, 1, 2400 );
		}
		else if ( Turn.x == 2 && Time.Now - Turn.y > 4 && Moving < 5 )
			Turn = new Vector3( 3, Turn.y, Time.Now );   // the dust has settled
	}

	/// <summary>The arch over the exit comes down at once, falling into the room in front of the door.</summary>
	void ArchFall()
	{
		int w = Room.Next;
		var n = Normal( w );
		int r0 = (int)(DoorTop / BrickHeight);
		int budget = 900;
		for ( int l = Layers - 1; l >= 0; l-- )
			for ( int r = r0; r < Rows; r++ )
			{
				if ( r > r0 + 28 ) break;
				for ( int c = 0; c < Cols; c++ )
				{
					if ( c >= InRow( w, l, r ) || budget <= 0 ) break;
					var e = Extent( w, l, r, c );
					float reach = DoorHalf + 30 - (r - r0) * 2.5f;   // a rough arch, narrowing as it rises
					if ( MathF.Abs( e.x ) > reach || !IsStatic( w, l, r, c ) ) continue;
					uint h = Random.Hash( Id( w, l, r, c ), 21 );
					Free( w, l, r, c, -n * Random.Float( h, 60, 160 ) + Along( w ) * Random.Float( h + 1, -40, 40 ), 4 );
					budget--;
				}
			}
	}

	/// <summary>How much of the wall over the exit (16 courses above the doorway, a brick either side) still stands, 0..1.</summary>
	float Hanging()
	{
		int w = Room.Next, up = 0, all = 0;
		int r0 = (int)(DoorTop / BrickHeight);
		for ( int l = 0; l < Layers; l++ )
			for ( int r = r0; r < r0 + 16; r++ )
			{
				if ( r >= Rows ) break;
				for ( int c = 0; c < Cols; c++ )
				{
					if ( c >= InRow( w, l, r ) ) break;
					var e = Extent( w, l, r, c );
					if ( MathF.Abs( e.x ) - e.y / 2 > DoorHalf + BrickLength ) continue;
					all++;
					if ( IsStatic( w, l, r, c ) ) up++;
				}
			}
		return all > 0 ? (float)up / all : 0;
	}

	/// <summary>The pre-hush: the half second before an aftershock's rumble, when the room goes quiet.</summary>
	bool PreHush => Down > 0 && Shock.x > ShockTell && Shock.x <= ShockTell + 0.5f && SteppedOut;
	/// <summary>He has stepped out of the safe spot since he (re)arrived: until then the room is dead calm (PACING.md 4.5).</summary>
	bool SteppedOut => (Flags & 8) != 0;

	/// <summary>
	/// The room's own aftershocks: every ShockEvery s (while anything is down), a ShockTell s rumble and tremor, then one
	/// collapse pass in which a brick with a single support left drops for certain.
	/// </summary>
	void Aftershocks()
	{
		if ( Down == 0 || !SteppedOut || Solved ) { Shock.x = ShockEvery; return; }
		float was = Shock.x;
		Shock.x -= Time.Delta;
		if ( was > ShockTell && Shock.x <= ShockTell )
		{
			Sfx.Play2D( Sfx.Rumble, (uint)Tells + 31u, 0.9f * Sfx.Duck( Duck ) * Wake );
			Tell();
		}
		if ( Shock.x <= 0 )
		{
			Shock.x = ShockEvery;
			Shock.y = Time.Now;
			Flags |= 2;
			Dirty = 255;
		}
	}

	/// <summary>Where the visitor's look meets the lining (or the floor or ceiling), at most 400 in away.</summary>
	Vector3 Aim( Vector3 eye, Vector3 dir )
	{
		var p = Local( eye );
		float best = BlastRange;
		for ( int w = 0; w < 4; w++ )
		{
			var n = Normal( w );
			float d = dir.Dot( n );
			if ( d <= 0.001f ) continue;
			float t = (Inner - p.Dot( n )) / d;
			if ( t > 0 && t < best ) best = t;
		}
		if ( dir.z < -0.001f ) best = MathF.Min( best, (-Half - p.z) / dir.z );
		if ( dir.z > 0.001f ) best = MathF.Min( best, (Half - p.z) / dir.z );
		return eye + dir * MathF.Max( best, 20 );
	}

	/// <summary>Free the static bricks within radius of p, flung away from it at up to `speed`. Returns how many.</summary>
	int Burst( Vector3 p, float radius, float speed, int budget )
	{
		var q = Local( p );
		int freed = 0;
		for ( int w = 0; w < Walls; w++ )
		{
			var n = Normal( w );
			var a = Along( w );
			for ( int l = 0; l < Layers; l++ )
			{
				float depth = Half - BrickDepth * (l + 0.5f);
				float dn = q.Dot( n ) - depth;
				if ( MathF.Abs( dn ) > radius ) continue;
				float rr = MathF.Sqrt( radius * radius - dn * dn );
				int r0 = Math.Max( (int)((q.z - rr + Half) / BrickHeight), 0 );
				int r1 = Math.Min( (int)((q.z + rr + Half) / BrickHeight), Rows - 1 );
				float u = q.Dot( a ) + Span( w ) / 2;
				float L = Span( w ) / Count( w );
				int c0 = Math.Max( (int)((u - rr) / L) - 1, 0 );
				int c1 = Math.Min( (int)((u + rr) / L) + 1, Cols - 1 );
				for ( int r = r0; r <= r1; r++ )
				{
					if ( r - r0 > 24 ) break;
					for ( int c = c0; c <= c1; c++ )
					{
						if ( c - c0 > 16 || freed >= budget ) break;
						if ( c >= InRow( w, l, r ) || !IsStatic( w, l, r, c ) ) continue;
						var home = Home( w, l, r, c );
						var away = home - q;
						float d = away.Length;
						if ( d > radius ) continue;
						float k = 1 - d / radius;
						var side = away - n * MathF.Max( away.Dot( n ), 0 );
						var vel = side.Normal * speed * k - n * speed * 0.5f * k + new Vector3( 0, 0, speed * 0.2f * k );
						Free( w, l, r, c, vel, speed * 0.02f * k );
						freed++;
					}
				}
			}
		}
		return freed;
	}

	/// <summary>Turn one brick dynamic (it keeps its scene instance; physics now moves it).</summary>
	void Free( int w, int l, int r, int c, Vector3 vel, float spin )
	{
		int id = Id( w, l, r, c );
		uint body = Pool + (uint)FallNext;
		if ( FallCount >= Ring )
		{
			uint old = GetU( WFall + FallNext );
			if ( (old & FrozenBit) != 0 ) Frozen--;
			Unlink( Inst + (old & ~EntryBits) );   // that brick stays where it lies, without a body
		}
		SetBit( WStatic + RowWord( w, l, r ), c, false );
		var e = Extent( w, l, r, c );
		Shadow( Inst + (uint)id, true );
		SpawnDynamic( body, Inst + (uint)id, WorldPosition + Home( w, l, r, c, e ), HalfSize( w, e.y ), Mass * e.y / BrickLength, vel, Random.InSphere( Random.Hash( id, Time.Tick ) ) * spin );
		SetU( WFall + FallNext, (uint)id );
		SetF( WFallAt + FallNext, Time.Now );
		SetU( WFallSpeed + FallNext, (uint)MathF.Min( vel.Length, 60000 ) << 8 );
		FallNext = (FallNext + 1) % Ring;
		FallCount++;
		Down++;
		if ( Down * 2 > Bricks && (Down - 1) * 2 <= Bricks ) Raise( EvC );   // story: half the room is down
		Dirty |= 1 << (w * Layers + l);
		if ( DoorCell( w, e, r ) ) DoorLeft--;
	}

	/// <summary>The walls fall by their own weight: one course a tick, top down, against last tick's course below.</summary>
	int Collapse( int budget )
	{
		int freed = 0;
		int epoch = Down / 64;
		if ( epoch != Epoch ) { Epoch = epoch; Dirty = 255; }   // a new roll for the half-supported bricks
		for ( int w = 0; w < Walls; w++ )
			for ( int l = 0; l < Layers; l++ )
			{
				int bit = 1 << (w * Layers + l);
				if ( (Dirty & bit) == 0 ) continue;
				Dirty &= ~bit;                                       // Free() sets it again
				for ( int r = Rows - 1; r >= 1; r-- )
				{
					if ( freed >= budget ) { Dirty |= bit; return freed; }
					int k = RowWord( w, l, r );
					uint s0 = GetU( WStatic + k ), s1 = GetU( WStatic + k + 1 );
					if ( (s0 | s1) == 0 ) continue;
					int kb = RowWord( w, l, r - 1 );
					uint b0 = GetU( WStatic + kb ) | GetU( WGap + kb ), b1 = GetU( WStatic + kb + 1 ) | GetU( WGap + kb + 1 );
					int nb = InRow( w, l, r - 1 );
					uint full0 = nb >= 32 ? 0xFFFFFFFF : (1u << nb) - 1, full1 = nb > 32 ? 1u : 0u;
					if ( b0 == full0 && b1 == full1 ) continue;          // the course below is whole
					var n = Normal( w );
					int nr = InRow( w, l, r );
					for ( int c = 0; c < Cols; c++ )
					{
						if ( c >= nr ) break;
						if ( !IsStatic( w, l, r, c ) ) continue;
						// the two bricks under it (one, at the ends of an odd course)
						int lo = Odd( l, r ) ? c - 1 : c;
						int hi = Odd( l, r ) ? c : c + 1;
						int under = 0, holding = 0;
						if ( lo >= 0 && lo < nb ) { under++; if ( Bit( lo < 32 ? b0 : b1, lo % 32 ) ) holding++; }
						if ( hi >= 0 && hi < nb ) { under++; if ( Bit( hi < 32 ? b0 : b1, hi % 32 ) ) holding++; }
						bool drop = holding == 0 || holding < under && ((Flags & 2) != 0 || Random.Float( Random.Hash( Id( w, l, r, c ), Down / 64 ) ) < 0.22f);
						if ( !drop ) continue;
						uint h = Random.Hash( Id( w, l, r, c ), 9 );
						bool behind = l + 1 < Layers && c < InRow( w, l + 1, r ) && IsStatic( w, l + 1, r, c );
						var vel = -n * (behind ? 0 : Random.Float( h, 10, 70 )) + Along( w ) * Random.Float( h + 1, -20, 20 );
						Free( w, l, r, c, vel, 3 );
						freed++;
						if ( freed == 1 && Time.Tick % 30 == 0 )
						{
							Sfx.At( Sfx.Crack, (uint)Id( w, l, r, c ), WorldPosition + Home( w, l, r, c ), 0.6f * Sfx.Duck( Duck ) * Wake, 1, 1800 );
						}
						if ( freed >= budget ) return freed;
					}
				}
			}
		return freed;
	}

	static bool Bit( uint word, int i ) => ((word >> i) & 1) != 0;

	/// <summary>
	/// One fallen brick's share of the tick (ring entry e). The crew (ShatterCrew) runs it for every entry in parallel; with
	/// no crew the show runs it for a few entries a tick. It throws the brick if a shockwave went off near it, turns it
	/// static once it has lain still for a moment (rubble costs the solver nothing), wakes rubble a visitor wades into,
	/// and while it falls: counts it as moving, sees it land (dust, a clack) and how it threatens a visitor's head.
	/// </summary>
	public static void Tend( int e, Vector3 centre, Vector3 exitN, bool blasted, Vector3 blast, float now )
	{
		uint raw = GetU( WFall + e );
		uint id = raw & ~EntryBits;
		bool frozen = (raw & FrozenBit) != 0, gone = (raw & GoneBit) != 0;
		uint body = Pool + (uint)e;
		var rb = BodyAt( body );
		var p = gone ? InstPos( Inst + id ) : rb.Position;
		if ( blasted )
		{
			var away = p - blast;
			float d = away.Length;
			if ( d < BlastRadius * 1.6f )
			{
				float s = 1 - d / (BlastRadius * 1.6f);
				var kick = away.Normal * 900 * s + new Vector3( 0, 0, 300 * s );
				if ( frozen ) { WakeEntry( e, id, gone, body ); frozen = false; }
				rb.SetVelocity( (gone ? Vector3.Zero : rb.Velocity) + kick, Random.InSphere( Random.Hash( (int)id, Time.Tick ) ) * 10 * s );
				rb.Wake();
				return;
			}
		}
		// in the exit's doorway (or its tunnel): pushed back into the room, so the way out is never blocked
		var lp = p - centre;
		var across = lp - exitN * lp.Dot( exitN );
		if ( lp.Dot( exitN ) > Inner - 30 && across.WithZ( 0 ).Length < DoorHalf + 16 && lp.z < -Half + DoorTop + 10 && rb.Velocity.Length < 120 )
		{
			if ( frozen ) WakeEntry( e, id, gone, body );
			rb.SetVelocity( -exitN * 160 + Vector3.Up * 60, gone ? Vector3.Zero : rb.AngularVelocity );
			rb.Wake();
			return;
		}
		if ( frozen )
		{
			foreach ( var v in Scene.All<Visitor>() )
			{
				if ( !v.Living || v.Velocity.WithZ( 0 ).Length < 20 ) continue;
				var d = p - (v.Centre + v.Velocity.WithZ( 0 ) * 0.3f);
				if ( d.WithZ( 0 ).Length > 60 || MathF.Abs( d.z ) > 60 ) continue;
				WakeEntry( e, id, gone, body );
				return;
			}
			// still for a while: give the body up (the instance stays where it lies, without its shadow)
			if ( !gone && now - GetF( WFallAt + e ) > DeepAfter )
			{
				Unbody( body );
				Unlink( Inst + id );
				Shadow( Inst + id, false );
				SetU( WFall + e, id | EntryBits );
			}
			return;
		}
		var vel = rb.Velocity;
		float speed = vel.Length;
		uint packed = GetU( WFallSpeed + e );
		float was = packed >> 8;
		uint still = packed & 255;
		bool slow = speed < 25 && rb.AngularVelocity.Length < 1.5f;
		still = slow ? Math.Min( still + 1, 255u ) : 0;
		if ( still >= 20 )
		{
			MakeStatic( body );
			SetU( WFall + e, id | FrozenBit );
			SetF( WFallAt + e, now );   // when it froze (DeepAfter counts from here)
			Add( WTotal + TFrozen, 1 );
			return;
		}
		SetU( WFallSpeed + e, ((uint)MathF.Min( speed, 60000 ) << 8) | still );
		if ( speed > 60 ) Add( WTotal + TMoving, 1 );
		// landing: a clack
		if ( was > 220 && speed < was * 0.45f && Add( WTotal + TLanded, 1 ) < 8 )
		{
			Clack( p, MathF.Min( was / 900, 1 ) );
		}
		if ( vel.z > -80 && speed < 300 ) return;
		foreach ( var vis in Scene.All<Visitor>() )
		{
			if ( !vis.Living ) continue;
			var l = vis.Centre - centre;
			if ( MathF.Max( MathF.Abs( l.x ), MathF.Abs( l.y ) ) > Half ) continue;
			var rel = p - vis.Eye;
			float side = rel.WithZ( 0 ).Length;
			if ( side > 48 ) continue;
			// on his head now: bricks coming down (the ones a shockwave flings sideways only frighten him)
			if ( side < Visitor.Radius + 6 && rel.z > -24 && rel.z < 14 && vel.z < -250 && now - GetF( WFallAt + e ) > 0.9f )   // not in the first 0.9 s: Peril leads every kill by a second
			{
				Add( WTotal + TCrush, (int)(-vel.z / 0.8f) );
				var push = vel.WithZ( 0 ) * 0.5f - rel.WithZ( 0 );
				Add( WTotal + TCrushDir, (int)push.x ); Add( WTotal + TCrushDir + 1, (int)push.y );
			}
			if ( rel.z < 0 || vel.z > -80 ) continue;
			Max( WTotal + TPeril, (1 - (rel.z / -vel.z / 0.9f)).Clamp( 0, 1 ) * (1 - side / 48) );
		}
	}

	/// <summary>A frozen ring entry moves again: a static body turns dynamic; a gone one gets a new body where its brick lies.</summary>
	static void WakeEntry( int e, uint id, bool gone, uint body )
	{
		if ( gone )
		{
			int w = WallOf( (int)id ), l = LayerOf( (int)id ), r = RowOf( (int)id ), c = ColOf( (int)id );
			var ext = Extent( w, l, r, c );
			SpawnAt( body, Inst + id, InstPos( Inst + id ), InstRot( Inst + id ), HalfSize( w, ext.y ), Mass * ext.y / BrickLength, Vector3.Zero );
			Shadow( Inst + id, true );
		}
		else MakeDynamic( body, Mass );
		SetU( WFall + e, id );
		Add( WTotal + TFrozen, -1 );
	}

	/// <summary>The crew's sums from the last tick (or, with no crew, a few entries tended here), then cleared for this tick.</summary>
	void Gather()
	{
		if ( Scene.Count<ShatterCrew>() == 0 )
		{
			int n = Fallen;
			for ( int k = 0; k < 96; k++ )
			{
				if ( k >= n ) break;
				SweepAt = (SweepAt + 1) % n;
				Tend( SweepAt, WorldPosition, ExitNormal, BlastTick == Time.Tick, Blast, Time.Now );
			}
		}
		Moving = GetI( WTotal + TMoving );
		Frozen += GetI( WTotal + TFrozen );
		Crush += GetI( WTotal + TCrush ) / 1000.0f;
		CrushDir += new Vector3( GetI( WTotal + TCrushDir ), GetI( WTotal + TCrushDir + 1 ), 0 );
		float worst = GetF( WTotal + TPeril );
		for ( int k = 0; k < 8; k++ ) SetU( WTotal + k, 0 );
		Crush = MathF.Max( Crush - Time.Delta * 2.5f, 0 );
		// a wall coming down near him (a second's warning before its bricks arrive)
		if ( Moving >= 20 || Time.Now - Shock.y < 2 )
			foreach ( var vis in Scene.All<Visitor>() )
			{
				if ( !vis.Living || !Inside( vis.Centre ) || SafeHere( vis ) ) continue;
				var l = Local( vis.Centre ).Abs();
				float toWall = Inner - MathF.Max( l.x, l.y );
				if ( toWall < 110 ) worst = MathF.Max( worst, 0.45f + 0.5f * (1 - toWall / 110) );
			}
		Peril = Peril.Approach( MathF.Max( worst, Crush * 0.4f ).Clamp( 0, 1 ), Time.Delta * 5 );
		if ( Crush > 2.2f && !Solved )
		{
			Crush = 0;
			Shock.z = Time.Now;
			foreach ( var vis in Scene.All<Visitor>() )
				if ( vis.Living && Inside( vis.Centre ) ) KillVisitor( vis, (Vector3.Down * 200 + CrushDir.Normal * 150) * Visitor.Mass, CauseBricks );
			CrushDir = Vector3.Zero;
		}
	}

	// ---- the room's light: dim and brick-red while the walls stand, brighter and hotter as they come down (the shell's
	// glowing panels show through), flickering while bricks fall, dulled by the dust. Runs after Room's OnUpdate (by name).

	protected override void OnShowFrame()
	{
		if ( Bricks <= 0 ) return;
		float down = (float)Down / Bricks;
		float flicker = 1 - 0.25f * Rumble * (0.5f + 0.5f * MathF.Sin( Time.Now * 37 ) * MathF.Sin( Time.Now * 23 ));
		var tint = Color.Lerp( new Color( 1, 0.45f, 0.3f, 1 ), Color.White, down );
		float level = (0.45f + 0.8f * MathF.Sqrt( down )) * flicker;
		Scene.SetLight( Room.Light, WorldPosition + new Vector3( 0, 0, 40 ), Room.Glow() * tint * 2 * (0.3f + 0.7f * Wake) * level, 300 + 120 * down );
	}

	// ---- the screen: the shockwave, the dust haze lit by what the fallen walls uncover, a hit

	[Draw( After = Stage.Lighting )]
	Color Haze( in ScreenPixel px )
	{
		if ( !Awake || Seen < 0.01f ) return px.Color;
		var col = px.Color;
		// the aftershock's tremor: the picture shakes through the rumble and the shock
		float tremor = Shock.x < ShockTell && Down > 0 ? (1 - Shock.x / ShockTell) : 0;
		tremor = MathF.Max( tremor, MathF.Exp( -(Time.Now - Shock.y) * 3 ) );
		if ( tremor > 0.01f )
		{
			var shake = new Vector2( MathF.Sin( Time.Now * 61 ), MathF.Sin( Time.Now * 47 + 1 ) ) * 0.004f * tremor;
			col = Scene.Color.Sample( px.Uv + shake );
		}
		col += Seams( px.WorldPosition );
		// the shockwave
		float since = Time.Now - BlastAt;
		if ( since < 0.6f )
		{
			var s = Render.WorldToScreen( Blast );
			float aspect = px.Pixel.x / MathF.Max( px.Uv.x, 1e-4f ) / MathF.Max( px.Pixel.y / MathF.Max( px.Uv.y, 1e-4f ), 1 );
			float ring = MathF.Exp( -MathF.Abs( ((px.Uv - s) * new Vector2( aspect, 1 )).Length - since * 0.6f ) * 120 ) * (1 - since / 0.6f);
			col += Room.Tint * ring * 2.5f + new Color( 1, 0.9f, 0.8f, 0 ) * MathF.Exp( -since * 12 ) * 0.4f;
		}
		// danger over his head: the edges darken, a hit flashes
		var edge = px.Uv - new Vector2( 0.5f, 0.5f );
		float vign = (edge.Length * 1.5f).Clamp( 0, 1 );
		col *= 1 - vign * vign * Peril * 0.5f;
		col = Color.Lerp( col, new Color( 0.9f, 0.85f, 0.8f, 1 ), MathF.Exp( -(Time.Now - Shock.z) * 6 ) * 0.3f );
		return Color.Lerp( px.Color, col, Seen );
	}

	/// <summary>
	/// The exit behind the bricks, glowing amber through the mortar of the inner course: the one glow in the room, the way
	/// out. Only on standing bricks' faces: a hole shows the shell's own hatch.
	/// </summary>
	Color Seams( Vector3 world )
	{
		if ( Solved ) return new Color( 0, 0, 0, 0 );
		var q = Local( world );
		float pulse = 0.75f + 0.25f * MathF.Sin( Time.Now * 2.2f );
		var glow = new Color( 0, 0, 0, 0 );
		for ( int w = 0; w < 4; w++ )
		{
			if ( w != Room.Next ) continue;
			var n = Normal( w );
			if ( MathF.Abs( q.Dot( n ) - Inner ) > 0.8f ) continue;
			float u = q.Dot( Along( w ) );
			float z = q.z + Half;
			float edgeU = MathF.Abs( u ) - DoorHalf, edgeZ = z - DoorTop;
			if ( edgeU > 10 || edgeZ > 10 ) continue;
			// the mortar: course joints every BrickHeight, head joints every brick length, offset on odd courses
			int row = (int)(z / BrickHeight);
			float L = Span( w ) / Count( w );
			float su = u + Span( w ) / 2 + (Odd( Layers - 1, row ) ? L / 2 : 0);
			float dz = MathF.Abs( MathX.Fract( z / BrickHeight + 0.5f ) - 0.5f ) * BrickHeight;
			float du = MathF.Abs( MathX.Fract( su / L + 0.5f ) - 0.5f ) * L;
			float seam = MathF.Exp( -MathF.Min( dz, du ) * 2.2f );
			float inside = (1 - (MathF.Max( edgeU, edgeZ ) / 10).Clamp( 0, 1 ));
			var c = new Color( 1, 0.55f, 0.12f, 0 ) * (Nudged >= 0 ? 4.5f : 2.2f);
			glow += c * seam * inside * pulse;
			// the tier-2 nudge: a crack of light running along the door's bottom course
			if ( Nudged >= 2 && z < BrickHeight * 1.5f )
			{
				float run = MathX.Fract( Time.Now * 0.5f ) * 2 * DoorHalf - DoorHalf;
				glow += new Color( 1, 0.8f, 0.4f, 0 ) * 6 * MathF.Exp( -MathF.Abs( u - run ) * 0.15f ) * seam;
			}
		}
		return glow;
	}

	// ---- the GPU's own sound: the rumble of a falling wall, following how many bricks are moving (the boom, the bricks
	// and the collapse are recorded: Sounds())

	protected override Vector2 OnAudio( float t )
	{
		if ( !Awake ) return Vector2.Zero;
		var sound = Vector2.Zero;
		float rumble = Rumble;
		if ( rumble > 0.001f )
		{
			float n = Audio.Noise();
			float lo = MathF.Sin( MathF.Tau * Audio.Oscillator( 1, 31 ) ) * 0.5f + MathF.Sin( MathF.Tau * Audio.Oscillator( 2, 47 ) ) * 0.35f;
			float r = (lo * (0.7f + 0.3f * n) + n * 0.18f) * rumble * 0.5f * Bed;   // the falling walls' rumble is the room's bed (PACING.md 6.1)
			sound += new Vector2( r, r );
		}
		return sound * Wake * Sfx.Duck( Duck );
	}
}
