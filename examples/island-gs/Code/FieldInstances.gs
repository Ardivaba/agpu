using static Sandbox.Gpu.Glsl;

/// <summary>
/// The field's placed instances: <see cref="VegetationField"/>'s trees, palms, bushes, rocks, ferns and stones as Nanite
/// instances on every land, authored land included. Built like UE5's foliage path and past it: every instance
/// persists, a tile hierarchy culls them, Nanite culls and simplifies their clusters, and nothing is ever dropped by
/// distance or by a budget.
/// - Planting: the terrain's octahedral planting tiles (VegetationField: a pure function of the tile). For trees, palms,
///   bushes and rocks the whole body is planted once per bake (every tile of their level has a slot). Small species
///   keep a window around the camera wide enough that they are below a pixel before its edge.
/// - Culling (the instance hierarchy): each slot keeps the bounding sphere of its plants; CullSlots skips a slot whose
///   plants are all out of the view or all below a pixel, so empty slots (the ocean, the far side) cost one test.
/// - Drawing: every instance in the visible slots that covers a pixel gets a copy of the mesh's virtual geometry (its
///   full cluster hierarchy, traversed, culled and LOD-selected on its own). The live count goes to the engine
///   (GameObject.VirtualCopies), which seeds only those, so the copies are a ceiling (MaxCopies), never a budget. An
///   instance stops drawing only below a pixel, dithered from 2 to 1 px.
/// Shading is the props' (<see cref="PlacedLight"/>). See docs/placed-instances.md.
/// The planted slots (the candidates, the slots' tiles, generations, spheres and ranks) live in the scene's one
/// <see cref="FieldPool"/> entities (Pool, at Base), which also plant them (FieldPool.PlantSlots): a [Buffer] is sized
/// per type, and sizing every entity for the grass's window cost 3.9 GB where the species need 1.3 GB in all.
/// </summary>
[Title( "Field Instances" ), Category( "Island" ), Icon( "forest" ), Order( 60 )]
public sealed class FieldInstances : GpuComponent
{
	/// <summary>Planting window: at most MaxWindow x MaxWindow tiles of VegetationField.Candidates( species ) = 16. Where
	/// a species' tiles cover the whole octahedral map within it (trees, palms, bushes and rocks on our bodies: 256 x 256
	/// at level 8) the body is planted whole, once per bake, and nothing is ever planted or dropped by distance; small
	/// species keep a window around the camera so wide that they are below a pixel before its edge.</summary>
	public const int MaxWindow = 768;
	/// <summary>Slots an entity can address at most (the kernels' Threads); its own capacity is CapSlots (FieldPool.CapWindow( Species )).</summary>
	public const int MaxSlots = MaxWindow * MaxWindow;
	/// <summary>Mesh copies: Copies must not exceed the scene mesh's "virtualCopies". Only the live ones cost anything
	/// (GameObject.VirtualCopies: the engine seeds and draws those), so this is a ceiling, not a budget.</summary>
	public const int MaxCopies = 32768;
	/// <summary>Candidates that cover a pixel this frame, listed by CountSizes so Select visits only them (the visible
	/// slots hold up to millions of candidates; a few percent survive). Past this many, Select visits every candidate.</summary>
	public const int MaxSurvivors = MaxCopies * 4;
	/// <summary>Size classes for ordering the copies: quarter octaves of projected pixels from MinPixels up.</summary>
	public const int SizeBins = 64;
	/// <summary>Slots planted per frame at most: planting runs the whole field and site chain per candidate, so a whole
	/// body (up to 262144 slots) fills in over the first second after a load or a bake instead of in one dispatch.</summary>
	public const int PlantPerFrame = 4096;
	[Property] public int Species { get; set; } = VegetationField.Broadleaf;
	/// <summary>The share of the species' variants this entity draws (two meshes can split one species).</summary>
	[Property] public float VariantMin { get; set; }
	[Property] public float VariantMax { get; set; } = 1f;
	[Property] public int Copies { get; set; } = 1024;
	[Property] public int VerticesPerCopy { get; set; } = 1;
	[Property] public float BaseScale { get; set; } = 1f;
	[Property] public float AssetHeight { get; set; } = 5f;
	[Property] public float RootRadius { get; set; } = 0.2f;
	[Property, Filter( "mipmap" ), Wrap( "repeat" )] public Texture Albedo { get; set; } = "";
	[Property, Filter( "mipmap" ), Wrap( "repeat" )] public Texture Normal { get; set; } = "";
	[Property] public bool Atlas { get; set; }
	[Property] public int LeafMaterials { get; set; }
	[Property] public float AlphaCutoff { get; set; } = 0.35f;
	/// <summary>Pixels of geometric error a plant tolerates before its clusters refine: 1, the scene's (and UE5's) target.</summary>
	[Property] public float LodBias { get; set; } = 1f;
	/// <summary>How far leaf materials move to the species' leaf tint (the island props use 0.94 for bushes and ferns).</summary>
	[Property] public float LeafMix { get; set; } = 0.7f;
	/// <summary>Snow dusting (0..1) of a cold-biome mesh: up-facing parts turn white where the ground holds snow.</summary>
	[Property] public float SnowDust { get; set; }
	/// <summary>Albedo multiplier of the mesh (a straw-dry grass, a sun-bleached cactus), linear.</summary>
	[Property] public Vector3 Tone { get; set; } = new Vector3( 1f, 1f, 1f );
	/// <summary>The mesh casts shadows: its plants around the camera stay drawn outside the view (their shadows fall into
	/// it). A shadowless species (grass, flowers, pebbles) draws only what the view holds.</summary>
	[Property] public bool Shadows { get; set; } = true;
	/// <summary>Distance thinning for the densest species (metres; 0: none). Past it a plant draws while its rank (a stable
	/// hash) is below k = (ThinStart / distance)^2, and the survivors widen by 1 / sqrt( k ), so the field's cover and
	/// colour hold while its count stays near the copies: the meadow reaches as far as a clump covers a pixel, sparser
	/// and broader with distance, with no ring. The rank's margin dithers each plant out (a continuous function of
	/// distance, staggered per plant). UE5's Nanite foliage has no such thinning; this is the classic open-world answer.</summary>
	[Property] public float ThinStart { get; set; }
	/// <summary>Debug view: 1 a solid magenta probe, 2 the unlit albedo.</summary>
	[Property] public int Debug { get; set; }
	[Local] public bool Active;
	/// <summary>The observed body is an airless regolith world (Terrain.Regolith): its rocks and stones are planted from the
	/// regolith field (craters, ejecta, boulder fields) and lit by the lunar law.</summary>
	[Local] public bool Regolith;
	/// <summary>The window covers the species' whole tile map: the body is planted whole (slot = tile).</summary>
	[Local] public bool Full;
	[Local] public int SlotCount;
	/// <summary>The slots FieldPool.PlantSlots planted for this entity last frame (FieldPool.FieldPlanted).</summary>
	[Local] public int PlantedThisFrame;
	/// <summary>This entity among the scene's FieldInstances (Scene.All's order; FieldPool's per-entity tables), the
	/// pool that holds its slots and its first slot there: the entities take the pools first-fit in the scene's order,
	/// so no two overlap. All are recomputed every frame from the scene, so an entity added or removed can move the ones
	/// after it (they replant).</summary>
	[Local] public int Index;
	[Local] public FieldPool Pool;
	[Local] public int Base;
	/// <summary>The planting window this entity can hold, slots per side and in all (FieldPool.CapWindow( Species )).</summary>
	[Local] public int CapWindow;
	[Local] public int CapSlots;
	/// <summary>PlantSlots' dispatch: every slot while planting is pending (a new bake, body or level; the window moved or
	/// resized; the last pass used its whole PlantPerFrame budget), else nothing. It ran over every slot of every entity each
	/// frame (one dispatch serves all entities at the largest count: 13 million threads) only to find nothing to plant.</summary>
	[Local] public int PlantCount;
	[Local] bool PlantPending = true;
	[Local] uint PlantGeneration;
	[Local] int PlantOriginX;
	[Local] int PlantOriginY;
	[Local] int PlantWindow;
	[Local] int PlantBase;
	[Local] FieldPool PlantPool;
	[Local] public int VisibleSlotCount;
	[Local] public int VisibleCandidates;
	[Local] public int CopyCount;
	/// <summary>Candidates CountSizes found on screen this frame (SurvivorIds holds the first MaxSurvivors).</summary>
	[Local] public int Survivors;
	/// <summary>Select's dispatch: every visible slot when the survivors did not fit, else nothing (one dispatch serves
	/// every entity at the kernel's Threads, so an idle Select still launched millions of threads).</summary>
	[Local] public int FullSelect;
	[Local] public int Live;
	[Local] public int Overflow;
	[Local] public int Planted;
	/// <summary>Size classes below this one did not fit the copies this frame (0: every instance in view drew).</summary>
	[Local] public int Cut;
	/// <summary>The fade edge in size classes, following Cut smoothly, so even an exhausted ceiling never cuts a ring.</summary>
	[Local] public float CutSmooth;
	/// <summary>How far a plant of this mesh can still cover MinPixels (or the horizon), metres.</summary>
	[Local] public float Reach;
	/// <summary>A windowed species whose window cannot hold the whole reach: the radius the window guarantees (plants
	/// shrink into the ground over its last quarter; 1e9: none).</summary>
	[Local] public float WindowReach;
	[Local] public int Window;
	/// <summary>The planting window's size, sticky across view changes (see OnUpdate).</summary>
	[Local] int WindowSize;
	[Local] public int Level;
	[Local] public int OriginX;
	[Local] public int OriginY;
	[Local] public int CamTileX;
	[Local] public int CamTileY;
	[Local] public uint Generation;
	[Local] int LastBake;
	[Local] int LastBody;
	[Local] int LastLevel;
	[Local] Vector3 CameraWorld;
	/// <summary>The camera relative to the body's centre: screen sizes use the true distance over the body. The render
	/// bends the planet around the observer, and far round the curve its world positions are no measure of distance (the
	/// far side's pebbles counted as near and filled every copy). Everything placed here is body-relative: the body's
	/// solar-system position is never added (at Earth's orbital distance that sum keeps centimetres at best and changes
	/// every tick, which shook every instance).</summary>
	[Local] Vector3 CameraRelative;
	[Local] Vector3 CameraForward;
	[Local] Vector3 CameraRight;
	[Local] Vector3 CameraUp;
	[Local] float TanX;
	/// <summary>Radians per pixel of the main view, from the camera's field of view and the resolution. Render.PixelAngle
	/// comes from the frame's projection, which update and kernel programs do not have (it read 0 there: every size test
	/// said "huge" and the frustum test compared against NaN, so nothing was ever culled).</summary>
	[Local] float PixelAngle;
	[Local] float TanY;
	// The candidates (slot * 16 + index), the slots' tiles, generations, bounding spheres and thinning ranks: FieldPool,
	// from Base (Pool.Plant( (Base + slot) * 16 + k ), Pool.SlotSphere[Base + slot]...).
	/// <summary>This frame's slots in view whose plants can still cover a pixel (CullSlots): the slot in the low 20 bits,
	/// how many of its first candidates can still pass OnScreen in the bits above (CandidatesInReach).</summary>
	[Buffer( MaxSlots )] public int[] VisibleSlots;
	/// <summary>This frame's on-screen candidates (candidate index), in CountSizes' order.</summary>
	[Buffer( MaxSurvivors )] public int[] SurvivorIds;
	/// <summary>This frame's candidates in view per size class (cleared by Threshold).</summary>
	[Buffer( SizeBins )] public int[] Sizes;
	/// <summary>Per size class, its first copy (the largest classes first) and how many it has taken this frame.</summary>
	[Buffer( SizeBins )] public int[] BinStart;
	[Buffer( SizeBins )] public int[] BinFill;
	// Per copy, this frame: world root and scale, the rotated frame (w: screen weight, wind sway, 0).
	[Buffer( MaxCopies )] public Vector4[] WorldRoots;
	[Buffer( MaxCopies )] public Vector4[] WorldRight;
	[Buffer( MaxCopies )] public Vector4[] WorldUp;
	[Buffer( MaxCopies )] public Vector4[] WorldForward;

	/// <summary>Airless worlds: the regolith field's boulders grow to this multiple of a plant's size (a power law of sizes),
	/// its stones to RegolithStoneScale (PlantSlots).</summary>
	public const float RegolithRockScale = 1.7f;
	public const float RegolithStoneScale = 1.6f;
	/// <summary>The largest size multiplier a plant of this entity gets (VegetationField.MaxScale, times the regolith
	/// growth): the tallest plant is AssetHeight x BaseScale x this, exactly what PlantSlots seats.</summary>
	float ScaleCeiling() => VegetationField.MaxScale * (Regolith ? (Species == VegetationField.Rock ? RegolithRockScale : RegolithStoneScale) : 1f);

	/// <summary>A planted root's w: the yaw in 1024 steps (integer part) and the scale / 8 (fraction).</summary>
	public static float Pack( float yaw, float scale ) => floor( fract( yaw / 6.2831853f ) * 1023.99f ) + clamp( scale / 8f, 0.0005f, 0.9995f );
	public static float ScaleOf( float packed ) => fract( packed ) * 8f;
	public static float YawOf( float packed ) => floor( packed ) * (6.2831853f / 1024f);

	protected override void OnUpdate()
	{
		GameObject.CurvedBounds = true;
		// This entity's place in the pools: every entity, in the scene's order, takes the first pool with room for its
		// capacity (the same first-fit on every entity), so the entities before this one fix its pool and base.
		Index = 0; Base = 0;
		CapWindow = FieldPool.CapWindow( Species );
		CapSlots = CapWindow * CapWindow;
		int pools = Math.Min( (int)Scene.Count<FieldPool>(), FieldPool.MaxPools );
		var taken = new int[FieldPool.MaxPools];
		for ( int k = 0; k < Loop.Rolled( FieldPool.MaxPools ); k++ ) taken[k] = 0;
		int poolIndex = -1;
		foreach ( var field in Scene.All<FieldInstances>() )
		{
			int need = FieldPool.CapSlots( field.Species ), chosen = -1;
			for ( int k = 0; k < pools; k++ )
				if ( chosen < 0 && taken[k] + need <= FieldPool.PoolSlots ) chosen = k;
			if ( field == this )
			{
				poolIndex = chosen;
				if ( chosen >= 0 ) Base = taken[chosen];
				break;
			}
			if ( chosen >= 0 ) taken[chosen] += need;
			Index++;
		}
		Pool = Scene.First<FieldPool>();
		int at = 0;
		foreach ( var candidate in Scene.All<FieldPool>() )
		{
			if ( at == poolIndex ) Pool = candidate;
			at++;
		}
		var pool = Pool;
		bool pooled = poolIndex >= 0 && pool.IsValid() && Index < FieldPool.MaxFields;
		PlantedThisFrame = pooled ? pool.FieldPlanted[Index] : 0;
		Planted = pooled ? pool.FieldPlantedTotal[Index] : 0;
		// last frame's pass planted everything still missing when it stayed under its budget
		if ( PlantPending && PlantCount > 0 && PlantedThisFrame < PlantPerFrame ) PlantPending = false;
		SlotCount = 0; VisibleSlotCount = 0; VisibleCandidates = 0; Overflow = 0; Survivors = 0; FullSelect = 0; PlantCount = 0;
		CopyCount = Math.Min( Copies, MaxCopies );
		var geography = Scene.First<PlanetGeography>();
		var body = PlanetSpace.ActiveBody();
		Regolith = body.IsValid() && Terrain.Regolith( body.ReadSurfaceBody() );
		bool stones = Species == VegetationField.Rock || Species == VegetationField.Pebble;
		Active = pooled && geography.IsValid() && geography.Ready && VerticesPerCopy > 0
			&& (Regolith ? stones : VegetationField.BodyHasVegetation( body ));
		if ( !Active ) { GameObject.Visible = false; return; }
		float radius = VegetationField.BodyRadius( body );
		CameraWorld = Isl.FromSbox( Camera.Main.WorldPosition );
		CameraForward = Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ).Normal;
		CameraRight = Isl.DirFromSbox( Camera.Main.WorldRotation.Right ).Normal;
		CameraUp = Isl.DirFromSbox( Camera.Main.WorldRotation.Up ).Normal;
		float fov = Camera.Main.FieldOfView;
		float rows = iResolution.y > 1f ? iResolution.y : 1080f, columns = iResolution.x > 1f ? iResolution.x : 1920f;
		TanY = tan( radians( fov > 1f ? fov : 60f ) * 0.5f );
		TanX = TanY * columns / rows;
		PixelAngle = 2f * TanY / rows;
		var frame = PlanetSpace.Frame();
		CameraRelative = PlanetSpace.WorldToBodyRelativeIn( frame, CameraWorld );
		var direction = normalize( CameraRelative );
		// How far the tallest plant can still cover MinPixels: a windowed species' window holds that. No horizon limit: the
		// render bends the planet flat around the observer, so far more is visible than the physical horizon (it capped
		// the trees at ~700 m from the ground while the far coast was in view).
		float tallest = max( AssetHeight * BaseScale * ScaleCeiling(), 0.1f );
		Reach = tallest / (VegetationField.MinPixels * PixelAngle);
		GameObject.Visible = true;
		Level = VegetationField.PlantLevel( body, Species );
		// The window is sized for the walker's view (72 degrees), never for this frame's field of view, and it only shrinks
		// once it is half again too large: a window that followed the view remapped every slot to another tile when boarding
		// or leaving the ship (the cockpit is 64 degrees), and the whole window replanted over seconds (the grass blinked out
		// and back in). In a narrower view the plants at the window's edge, a few pixels tall, shrink into the ground over
		// its last quarter as always. The window is sized by the map's smallest tiles (VegetationField.TileEdgeMin: the
		// poles, where the home island stands).
		float plantingReach = tallest / (VegetationField.MinPixels * 2f * tan( radians( 36f ) ) / rows);
		// A windowed species whose MaxWindow tiles cannot reach its pixel limit plants on coarser tiles, down to the coarsest
		// its density allows (CoarsestPlantLevel); each level doubles the window's reach. Grass (7 / m^2) planted at level 13
		// reached 122 m at the home island, where a 0.4 m clump still covers 1.9 px at 720p and 2.9 px at 1080p: the meadow
		// ended in view. At level 12 the window reaches 244 m: 1.0 px at 720p, 1.5 px at 1080p.
		int coarsest = VegetationField.CoarsestPlantLevel( body, Species );
		for ( int step = 0; step < Loop.Rolled( 4 ); step++ )
		{
			if ( (1 << Level) <= CapWindow || Level <= coarsest ) break;
			if ( 2 * (int)ceil( plantingReach / (VegetationField.TileEdge( body, Level ) * VegetationField.TileEdgeMin) ) + 3 <= CapWindow ) break;
			Level--;
		}
		int n = 1 << Level;
		var uv = PlanetGlobeTerrain.Coordinates( direction );
		CamTileX = Math.Clamp( (int)floor( uv.x * n ), 0, n - 1 );
		CamTileY = Math.Clamp( (int)floor( uv.y * n ), 0, n - 1 );
		int bodyId = body.IsValid() ? body.BodyId : 0;
		int needed = Math.Clamp( 2 * (int)ceil( plantingReach / (VegetationField.TileEdge( body, Level ) * VegetationField.TileEdgeMin) ) + 3, 3, CapWindow );
		if ( needed > WindowSize || needed * 3 < WindowSize * 2 || bodyId != LastBody || Level != LastLevel ) WindowSize = needed;
		Window = WindowSize;
		// A species whose whole tile map fits is planted whole, whatever the camera does (no mode switch, no replanting).
		Full = n <= CapWindow;
		if ( Full )
		{
			// The whole body: every tile of the species' level has its own slot, planted once per bake.
			Window = n; OriginX = 0; OriginY = 0;
			WindowReach = 1e9f;
		}
		else
		{
			float guaranteed = (Window / 2 - 1) * VegetationField.TileEdge( body, Level ) * VegetationField.TileEdgeMin;
			WindowReach = guaranteed < plantingReach ? guaranteed : 1e9f;
			OriginX = CamTileX - Window / 2;
			OriginY = CamTileY - Window / 2;
		}
		if ( geography.Bakes != LastBake || bodyId != LastBody || Level != LastLevel )
		{
			LastBake = geography.Bakes; LastBody = bodyId; LastLevel = Level;
			Generation++;
		}
		// The entity stands at the camera's ground point: its mesh bounds (a large box) then always cover the copies.
		WorldPosition = Isl.ToSbox( PlanetSpace.BodyRelativeToWorldIn( frame, direction * radius ) );
		SlotCount = Window * Window;
		if ( Generation != PlantGeneration || OriginX != PlantOriginX || OriginY != PlantOriginY || Window != PlantWindow || Base != PlantBase || Pool != PlantPool )
		{
			PlantPending = true;
			PlantGeneration = Generation; PlantOriginX = OriginX; PlantOriginY = OriginY; PlantWindow = Window; PlantBase = Base; PlantPool = Pool;
		}
		PlantCount = PlantPending ? SlotCount : 0;
	}

	/// <summary>The tile a window slot holds this frame: on a whole-body map the slot is the tile; in a window it is
	/// toroidal (tiles past the map's border are mirrored).</summary>
	uint SlotTile( int slot ) => SlotTileOf( Level, Full, Window, OriginX, OriginY, slot );
	public static uint SlotTileOf( int level, bool full, int window, int originX, int originY, int slot )
	{
		int n = 1 << level;
		if ( full ) return VegetationField.TileCode( level, slot % n, slot / n );
		int sx = slot % window, sy = slot / window;
		int ix = originX + (((sx - originX) % window) + window) % window;
		int iy = originY + (((sy - originY) % window) + window) % window;
		// The octahedral square's border identifications: (-u, 1-v), (2-u, 1-v), (1-u, -v), (1-u, 2-v).
		if ( ix < 0 ) { ix = -1 - ix; iy = n - 1 - iy; }
		else if ( ix >= n ) { ix = 2 * n - 1 - ix; iy = n - 1 - iy; }
		if ( iy < 0 ) { iy = -1 - iy; ix = n - 1 - ix; }
		else if ( iy >= n ) { iy = 2 * n - 1 - iy; ix = n - 1 - ix; }
		return VegetationField.TileCode( level, Math.Clamp( ix, 0, n - 1 ), Math.Clamp( iy, 0, n - 1 ) );
	}

	/// <summary>How many of a slot's first candidates can still pass OnScreen's rank test: those whose stored rank floor is
	/// below the largest keep any plant of the slot can have (its nearest point to the camera, with a metre of slack;
	/// ThinKeep falls with distance). Every candidate behind them has a rank at or above it: thinned out for certain.
	/// Without thinning (ThinStart 0) it is the slot's planted count.</summary>
	int CandidatesInReach( FieldPool pool, int slot, float nearest )
	{
		float keepMax = ThinKeep( max( nearest - 1f, 0f ) ) * 255f;
		int count = 0;
		for ( int w = 0; w < Loop.Rolled( 4 ); w++ )
		{
			uint word = pool.SlotRanks[(Base + slot) * 4 + w];
			for ( int b = 0; b < Loop.Rolled( 4 ); b++ )
				if ( (float)((word >> (b * 8)) & 255u) < keepMax ) count = w * 4 + b + 1;
		}
		return count;
	}

	/// <summary>Per workgroup of CullSlots: the slots it lists, their run's start, and their candidates.</summary>
	[Shared( 3 )] int[] GroupSlots;

	/// <summary>CullSlots' threads: each tests SlotsPerThread slots (id, id + CullThreads, ...). The dispatch is sized by
	/// Threads for every entity (one dispatch per kernel): a thread per possible slot launched 13.5 million threads a
	/// frame over the 23 entities, 10 million of them past the whole-body species' 65536 slots.</summary>
	public const int SlotsPerThread = 4;
	public const int CullThreads = MaxSlots / SlotsPerThread;

	/// <summary>The instance hierarchy's tile level: a slot whose plants are all out of the view, or all below a pixel,
	/// is skipped whole (empty slots, the ocean and the far side, cost one sphere test). The rest are listed, each
	/// workgroup's run with one atomic (a list atomic per visible slot serialised at the memory system: 5.6 ms a frame
	/// standing in the meadow, where every slot of three grass entities' windows is in view).</summary>
	[Kernel( Threads = CullThreads, Local = 64, Stage = KernelStage.Frame, Count = nameof( SlotCount ) )]
	void CullSlots( uint id )
	{
		var pool = Pool;
		int lane = (int)Kernel.LocalIndex;
		if ( lane < 3 ) GroupSlots[lane] = 0;
		Kernel.Barrier();
		// A thread past the count (or whose slots are culled) keeps running to the barriers with nothing to add.
		var entries = new int[SlotsPerThread];
		int kept = 0, candidates = 0;
		for ( int k = 0; k < Loop.Rolled( SlotsPerThread ); k++ )
		{
			int slot = (int)id + k * CullThreads;
			entries[k] = slot < SlotCount ? SlotEntry( pool, slot ) : -1;
			if ( entries[k] >= 0 ) { kept++; candidates += entries[k] >> 20; }
		}
		int local = 0;
		if ( kept > 0 )
		{
			local = Atomic.Add( ref GroupSlots[0], kept );
			Atomic.Add( ref GroupSlots[2], candidates );
		}
		Kernel.Barrier();
		if ( lane == 0 && GroupSlots[0] > 0 )
		{
			GroupSlots[1] = Atomic.Add( ref VisibleSlotCount, GroupSlots[0] );
			Atomic.Add( ref VisibleCandidates, GroupSlots[2] );
		}
		Kernel.Barrier();
		if ( kept == 0 ) return;
		int at = GroupSlots[1] + local;
		for ( int k = 0; k < Loop.Rolled( SlotsPerThread ); k++ )
		{
			if ( entries[k] < 0 ) continue;
			VisibleSlots[at] = entries[k];
			at++;
		}
	}

	/// <summary>A slot's VisibleSlots entry this frame (the slot with its reachable prefix above bit 20), or -1 when
	/// nothing of it can be seen.</summary>
	int SlotEntry( FieldPool pool, int slot )
	{
		var sphere = pool.SlotSphere[Base + slot];
		if ( sphere.w <= 0f ) return -1;
		// not planted for its current tile yet (the first second after a load or a bake): nothing to draw from it
		if ( pool.SlotTiles[Base + slot] != SlotTile( slot ) || pool.SlotGeneration[Base + slot] != Generation ) return -1;
		var relative = new Vector3( sphere.x, sphere.y, sphere.z );
		float distance = (relative - CameraRelative).Length;
		// The tallest plant of the slot at the sphere's nearest point.
		float height = AssetHeight * BaseScale * ScaleCeiling();
		if ( Pixels( height, max( distance - sphere.w, 0.1f ) ) < VegetationField.MinPixels ) return -1;
		if ( WindowReach < 1e8f && distance - sphere.w > WindowReach ) return -1;
		// The sphere against the view's four side planes, where the render draws it (a shadow caster's slots around the
		// camera stay: their shadows reach into view). The slot's plants are each placed through the planet chart, which
		// stretches a body-space sphere azimuthally far round the curve (the flat chart on foot: x1.1 at 1 km, x1.5 at
		// 2 km, x3 at 3 km), so the sphere is transported through the chart (PlanetVirtualBounds.ProjectSphere), as the
		// terrain's and the sea's are. The body-space radius with a 5 % pad culled slots whose outer trees were on screen.
		if ( distance > sphere.w + (Shadows ? 40f : 1f) )
		{
			var projected = PlanetVirtualBounds.ProjectSphere( PlanetSpace.Frame(), relative, sphere.w );
			var d = new Vector3( projected.x, projected.y, projected.z ) - CameraWorld;
			float z = dot( d, CameraForward ), r = projected.w;
			if ( z < -r ) return -1;
			if ( abs( dot( d, CameraRight ) ) > z * TanX + r * sqrt( 1f + TanX * TanX ) ) return -1;
			if ( abs( dot( d, CameraUp ) ) > z * TanY + r * sqrt( 1f + TanY * TanY ) ) return -1;
		}
		int reach = CandidatesInReach( pool, slot, max( distance - sphere.w, 0f ) );
		if ( reach <= 0 ) return -1;
		return slot | (reach << 20);
	}

	/// <summary>The share of plants kept at a distance (ThinStart), floored where the survivors would grow more than
	/// sixteen times as wide.</summary>
	float ThinKeep( float distance )
	{
		if ( ThinStart <= 0f ) return 1f;
		float k = ThinStart / max( distance, ThinStart );
		return max( k * k, 1f / 256f );
	}
	/// <summary>A plant's thinning rank (a stable hash of its stored root): kept at a distance while below ThinKeep.</summary>
	public static float ThinRank( Vector4 root ) => Isl.Hash13( new Vector3( root.x, root.y, root.z ) * 1.7f + new Vector3( 0.31f, 0.17f, 0.53f ) );
	/// <summary>A planted candidate's projected height in pixels this frame, 0 when it cannot be seen: out of the view
	/// (with a margin; a shadow caster never near the camera, whose shadows fall into view), smaller than MinPixels or
	/// thinned out (ThinStart). growth: the share of its size it is drawn at (a windowed species shrinks into the ground
	/// towards WindowReach); widen: its width scale (the thinning's compensation); thin: its fade (the rank's margin).</summary>
	float OnScreen( Vector4 root, out Vector3 world, out float growth, out float widen, out float thin )
	{
		var relative = new Vector3( root.x, root.y, root.z );
		// The cheap rejections first (the window's reach, the thinning's rank, the pixel size: body-relative distances
		// alone); the render transform only for the few candidates that survive them. CountSizes visited every candidate
		// of every visible slot, millions for the grass, and transformed each one before rejecting most; now it visits
		// only each slot's reachable prefix (CandidatesInReach), the rest fail the rank test for certain.
		world = Vector3.Zero;
		float distance = (relative - CameraRelative).Length;
		widen = 1f; thin = 1f;
		growth = WindowReach > 1e8f ? 1f : 1f - smoothstep( WindowReach * 0.75f, WindowReach, distance );
		if ( growth <= 0.02f ) return 0f;
		float keep = ThinKeep( distance );
		if ( keep < 1f )
		{
			float rank = ThinRank( root );
			if ( rank >= keep ) return 0f;
			thin = clamp( (keep - rank) / (keep * 0.15f), 0f, 1f );
			widen = 1f / sqrt( keep );
		}
		float height = AssetHeight * ScaleOf( root.w ) * growth;
		float pixels = Pixels( height, distance );
		if ( pixels < VegetationField.MinPixels ) return 0f;
		world = PlanetSpace.BodyRelativeToWorldIn( PlanetSpace.Frame(), relative );
		// The plant's bounding sphere against the view's four side planes. The plant is placed rigidly in the render world
		// (PlaceVertex: its axes at the root), so its body-space size is its render size; a thinned plant is widen x wider.
		float near = height * 3f + (Shadows ? 40f : 1f);
		if ( distance > near )
		{
			var d = world - CameraWorld;
			float z = dot( d, CameraForward ), slack = height * 1.5f * widen + 2f;
			if ( z < -slack ) return 0f;
			if ( abs( dot( d, CameraRight ) ) > z * TanX + slack * sqrt( 1f + TanX * TanX ) ) return 0f;
			if ( abs( dot( d, CameraUp ) ) > z * TanY + slack * sqrt( 1f + TanY * TanY ) ) return 0f;
		}
		return pixels;
	}

	/// <summary>Pixels an object of this height covers at this distance in the main view.</summary>
	float Pixels( float height, float distance ) => height / max( distance * PixelAngle, 1e-6f );

	/// <summary>A plant's size class, continuous: quarter octaves of projected pixels above MinPixels.</summary>
	static float SizeLevel( float pixels ) => log2( max( pixels / VegetationField.MinPixels, 1f ) ) * 4f;
	static int SizeBin( float pixels ) => Math.Clamp( (int)floor( SizeLevel( pixels ) ), 0, SizeBins - 1 );

	/// <summary>Per workgroup of CountSizes: the size-class histogram, the survivors' count and their run's start.</summary>
	[Shared( SizeBins )] int[] GroupSizes;
	[Shared( 2 )] int[] GroupSurvivors;

	/// <summary>Counts the planted candidates of the visible slots per size class: a thread per visible slot, over the
	/// slot's reachable prefix (VisibleSlots). Each workgroup aggregates its slots' plants in shared memory (one atomic
	/// per size class and one for the survivors' run, instead of two global atomics per surviving candidate on the same
	/// few addresses: millions of them over the grass serialised at the memory system). The totals are the same; the
	/// survivors are listed in group runs. A thread per slot instead of one per candidate: the dispatch is sized by the
	/// kernel's Threads for every entity whose count is not zero, and 16 threads per slot launched 217 million mostly
	/// idle threads a frame over the 23 entities (the kernel's whole cost, 1.2 ms); a slot's prefix is a short loop.</summary>
	[Kernel( Threads = MaxSlots, Local = 256, Stage = KernelStage.Frame, Count = nameof( VisibleSlotCount ) )]
	void CountSizes( uint id )
	{
		var pool = Pool;
		int lane = (int)Kernel.LocalIndex;
		if ( lane < SizeBins ) GroupSizes[lane] = 0;
		if ( lane < 2 ) GroupSurvivors[lane] = 0;
		Kernel.Barrier();
		// A thread past the count (or without a plant on screen) keeps running to the barriers with nothing to add.
		int slot = -1, reach = 0, mask = 0, kept = 0;
		if ( id < (uint)VisibleSlotCount && id < (uint)Kernel.Count )
		{
			int entry = VisibleSlots[(int)id];
			slot = entry & 0xFFFFF;
			reach = entry >> 20;
		}
		for ( int j = 0; j < reach; j++ )
		{
			var root = pool.Plant( (Base + slot) * 16 + j );
			if ( root.w <= 0f ) continue;
			Vector3 world;
			float growth, widen, thin;
			float pixels = OnScreen( root, out world, out growth, out widen, out thin );
			if ( pixels <= 0f ) continue;
			Atomic.Add( ref GroupSizes[SizeBin( pixels )], 1 );
			mask |= 1 << j;
			kept++;
		}
		int local = 0;
		if ( kept > 0 ) local = Atomic.Add( ref GroupSurvivors[0], kept );
		Kernel.Barrier();
		if ( lane < SizeBins && GroupSizes[lane] > 0 ) Atomic.Add( ref Sizes[lane], GroupSizes[lane] );
		if ( lane == 0 && GroupSurvivors[0] > 0 ) GroupSurvivors[1] = Atomic.Add( ref Survivors, GroupSurvivors[0] );
		Kernel.Barrier();
		if ( kept == 0 ) return;
		int at = GroupSurvivors[1] + local;
		for ( int j = 0; j < reach; j++ )
		{
			if ( (mask & (1 << j)) == 0 ) continue;
			if ( at < MaxSurvivors ) SurvivorIds[at] = slot * 16 + j;
			at++;
		}
	}

	/// <summary>Gives every size class its own run of copies, the largest first (the order never depends on which thread
	/// wins an atomic race; only past MaxCopies would the smallest go, faded); publishes the live count to the engine,
	/// which seeds and draws only those copies. Clears the counts.</summary>
	[Kernel( Threads = 1, Local = 32, Stage = KernelStage.Frame )]
	void Threshold( uint id )
	{
		if ( id != 0u ) return;
		int budget = CopyCount, admitted = 0;
		Cut = 0;
		for ( int b = SizeBins - 1; b >= 0; b-- )
		{
			int count = Sizes[b];
			Sizes[b] = 0;
			BinStart[b] = admitted;
			BinFill[b] = 0;
			if ( admitted + count > budget && Cut == 0 ) Cut = b + 1;
			admitted += count;
		}
		Live = min( admitted, budget );
		FullSelect = Survivors > MaxSurvivors ? VisibleSlotCount : 0;
		GameObject.VirtualCopies = Live;
		float target = (float)Cut;
		CutSmooth = target > CutSmooth ? min( target, CutSmooth + 0.25f ) : max( target, CutSmooth - 0.05f );
	}

	/// <summary>Empties the copies: a class that takes fewer copies than it counted (dithered out) leaves holes.</summary>
	[Kernel( Threads = MaxCopies, Local = 64, Stage = KernelStage.Frame, Count = nameof( CopyCount ) )]
	void ClearCopies( uint id )
	{
		WorldRoots[(int)id] = Vector4.Zero;
	}

	/// <summary>Every candidate on screen, each in its size class's run of copies: the survivors CountSizes listed. Only
	/// when there were more than MaxSurvivors does Select visit every reachable candidate of the visible slots instead.</summary>
	[Kernel( Threads = MaxSurvivors, Local = 64, Stage = KernelStage.Frame, Count = nameof( Survivors ) )]
	void SelectSurvivors( uint id )
	{
		if ( Survivors > MaxSurvivors || id >= (uint)Survivors ) return;
		var pool = Pool;
		SelectCandidate( pool, SurvivorIds[(int)id] );
	}

	[Kernel( Threads = MaxSlots, Local = 256, Stage = KernelStage.Frame, Count = nameof( FullSelect ) )]
	void Select( uint id )
	{
		if ( id >= (uint)FullSelect ) return;
		var pool = Pool;
		int entry = VisibleSlots[(int)id];
		int slot = entry & 0xFFFFF, reach = entry >> 20;
		for ( int j = 0; j < reach; j++ ) SelectCandidate( pool, slot * 16 + j );
	}

	/// <summary>candidate: this entity's candidate index (slot * 16 + index); the pool holds it at Base * 16 + candidate.</summary>
	void SelectCandidate( FieldPool pool, int candidate )
	{
		var root = pool.Plant( Base * 16 + candidate );
		if ( root.w <= 0f ) return;
		Vector3 world;
		float growth, widen, thin;
		float pixels = OnScreen( root, out world, out growth, out widen, out thin );
		if ( pixels <= 0f ) return;
		// A soft dither over the smallest sizes drawn (2 -> 1 px: below what the eye can see change), over a thinned
		// plant's rank margin, and over the four classes above the ceiling's edge should it ever be reached.
		float weight = VegetationField.ScreenWeight( pixels ) * thin * smoothstep( CutSmooth, CutSmooth + 4f, SizeLevel( pixels ) );
		if ( weight <= 0f ) return;
		int bin = SizeBin( pixels );
		int copy = BinStart[bin] + Atomic.Add( ref BinFill[bin], 1 );
		if ( copy >= CopyCount ) { Atomic.Add( ref Overflow, 1 ); return; }
		var relative = new Vector3( root.x, root.y, root.z );
		var frame = PlanetSpace.Frame();
		var up = normalize( relative );
		var right = cross( up, abs( up.y ) < 0.9f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f ) ).Normal;
		var forward = cross( right, up ).Normal;
		float yaw = YawOf( root.w );
		float s = sin( yaw ), c = cos( yaw );
		WorldRoots[copy] = new Vector4( world, ScaleOf( root.w ) * growth );
		// The width scale rides in the horizontal axes' length (PlaceVertex, Envelope).
		WorldRight[copy] = new Vector4( PlanetSpace.BodyRelativeDirectionToWorldIn( frame, relative, right * c - forward * s ) * widen, weight );
		float sway = Species == VegetationField.Rock || Species == VegetationField.Pebble ? 0f : sin( Time.Now * 1.7f + relative.x * 0.03f + relative.z * 0.07f ) * 0.025f;
		WorldUp[copy] = new Vector4( PlanetSpace.BodyRelativeDirectionToWorldIn( frame, relative, up ), sway );
		WorldForward[copy] = new Vector4( PlanetSpace.BodyRelativeDirectionToWorldIn( frame, relative, right * s + forward * c ) * widen, 0f );
	}

	int CopyOf( uint index ) => (int)(index / (uint)Math.Max( VerticesPerCopy, 1 ));
	bool CopyLive( int copy ) => copy < min( Live, min( Copies, MaxCopies ) ) && WorldRoots[copy].w > 0f;

	/// <summary>Each copy's clusters, placed where its plant stands: unused copies are excluded whole.</summary>
	[Draw( TwoSided = true )]
	GeometryBounds Envelope( in GeometryBounds bounds )
	{
		var b = bounds;
		int copy = CopyOf( bounds.SourceMin );
		if ( !CopyLive( copy ) ) { b.Valid = true; b.Visible = false; return b; }
		var root = WorldRoots[copy];
		var r = WorldRight[copy]; var u = WorldUp[copy]; var f = WorldForward[copy];
		var local = Isl.FromSbox( bounds.Center ) - Isl.FromSbox( WorldPosition );
		var world = new Vector3( root.x, root.y, root.z )
			+ (new Vector3( r.x, r.y, r.z ) * local.x + new Vector3( u.x, u.y, u.z ) * local.y + new Vector3( f.x, f.y, f.z ) * local.z) * root.w;
		// The wind bend moves a vertex by at most |sway| * height; the chart projection stretches by a few per mille.
		float bend = abs( u.w ) * max( AssetHeight, 0.1f ) * root.w;
		b.Center = Isl.ToSbox( world );
		// The LOD sees the rest pose (static radius and error); the bend widens culling only, so the cut never breathes
		// with the wind (UE5: world position offset grows the culling bounds, never the LOD error).
		float widen = max( new Vector3( r.x, r.y, r.z ).Length, 1f );
		b.Radius = bounds.Radius * root.w * widen * 1.01f;
		b.Error = bounds.Error * root.w * widen * 1.01f / max( LodBias, 0.25f );
		b.CullPad = bend * 1.01f / Isl.Inch;
		b.Valid = true;
		return b;
	}

	[Draw( TwoSided = true )]
	VertexOutput PlaceVertex( in Vertex vertex )
	{
		int copy = CopyOf( vertex.Index );
		if ( !CopyLive( copy ) ) return Render.Project( WorldPosition, vertex.Normal );   // collapsed: no area
		var root = WorldRoots[copy];
		var p = Isl.FromSbox( vertex.Position ) - Isl.FromSbox( WorldPosition );
		var n = Isl.DirFromSbox( vertex.Normal );
		var r = WorldRight[copy]; var u = WorldUp[copy]; var f = WorldForward[copy];
		p.x += u.w * p.y * p.y / max( AssetHeight, 0.1f );
		var world = new Vector3( root.x, root.y, root.z )
			+ (new Vector3( r.x, r.y, r.z ) * p.x + new Vector3( u.x, u.y, u.z ) * p.y + new Vector3( f.x, f.y, f.z ) * p.z) * root.w;
		// A widened copy (ThinStart) scales its horizontal axes: its normals take the inverse scale.
		float wide2 = max( dot( new Vector3( r.x, r.y, r.z ), new Vector3( r.x, r.y, r.z ) ), 1e-6f );
		var normal = (new Vector3( r.x, r.y, r.z ) * n.x + new Vector3( f.x, f.y, f.z ) * n.z) / wide2 + new Vector3( u.x, u.y, u.z ) * n.y;
		var o = Render.Project( Isl.ToSbox( world ), Isl.DirToSbox( normal ) );
		// The screen weight rides in the uv's integer part (64 per step; the textures repeat or the atlas takes fract).
		o.Uv = new Vector2( vertex.Uv.x, vertex.Uv.y + 64f * round( VegetationField.QuantizeWeight( r.w ) * VegetationField.WeightSteps ) );
		return o;
	}

	/// <summary>The props' material and lighting (PlacedLight), with the species' leaf tint and the biome's snow.</summary>
	// Deferred: the material and its lighting run once per visible pixel (2.25 ms at the start view). The leaf face normal
	// and the footprint use the surface's captured gradients (Render.SurfaceDx), never a 2x2 quad's other plants.
	[Draw( TwoSided = true, Deferred = true )]
	Color Shade( in Surface surface )
	{
		float level = floor( (surface.Uv.y + 32f) / 64f );
		float weight = level / VegetationField.WeightSteps;
		float slot = floor( (surface.Uv.x + 500f) / 1000f );
		var uv = new Vector2( surface.Uv.x - slot * 1000f, surface.Uv.y - level * 64f );
		var duvx = Render.SurfaceUvDx; var duvy = Render.SurfaceUvDy;
		var world = Isl.FromSbox( surface.Position );
		float footprint = max( Render.SurfaceDx.Length, Render.SurfaceDy.Length ) * Isl.Inch;
		if ( weight < 0.999f && VegetationField.DitherAt( world, footprint ) >= weight ) Render.Discard();
		// The albedo (its alpha is the cutout) first; the normal map only for the fragments that survive the cutout and
		// the depth passes: a leaf's or a blade's discarded fragments (most of a clump's, in the prepass and the shadow map
		// too) paid a second fetch for nothing.
		var sampleUv = uv;
		var sampleDx = duvx;
		var sampleDy = duvy;
		if ( Atlas )
		{
			var org = new Vector2( (int)slot & 1, (int)slot >> 1 ) * 0.5f;
			float m = 1.5f / (Albedo.Size.x * 0.5f);
			var t = clamp( fract( uv ), new Vector2( m ), new Vector2( 1f - m ) );
			sampleUv = org + t * 0.5f; sampleDx = duvx * 0.5f; sampleDy = duvy * 0.5f;
		}
		Vector4 A = Albedo.SampleGrad( sampleUv, sampleDx, sampleDy );
		float detail = PlacedLight.MaterialDetail( duvx, duvy, Atlas ? Albedo.Size.x * 0.5f : Albedo.Size.x );
		if ( A.w < PlacedLight.Cutoff( AlphaCutoff, detail ) ) Render.Discard();
		if ( Render.IsShadowPass || Render.IsDepthPass ) return new Color( 0f, 0f, 0f, 1f );
		Vector4 M = Normal.SampleGrad( sampleUv, sampleDx, sampleDy );
		var e = Weather.Read();
		var N = Isl.DirFromSbox( surface.Normal ).Normal;
		var v = Isl.DirFromSbox( surface.ViewDir ).Normal;
		// leaves are seen from both sides
		if ( dot( N, v ) < 0f ) N = -N;
		bool leafy = (LeafMaterials & (1 << (int)slot)) != 0;
		// A leaf keeps its texture normal on its own side (PlacedLight.MapNormal's facing clamp against N, not the view):
		// Lit turns it to the sky side, and both faces then light alike.
		var n = PlacedLight.FarNormal( N, PlacedLight.MapNormal( world, N, leafy ? N : v, duvx, duvy, M ), detail );
		var albedo = Isl.ToLinear( PlacedLight.FarAlbedo( A, detail ) );
		// A grass clump is the ground's grass stood up: its colour is the species tint shaded by the atlas, never brighter
		// than the tint (the ground's grass material), so a meadow at night is as dark as the ground it stands on.
		float lumaScale = clamp( Isl.Luma( albedo ) / 0.2f, 0.45f, Species == VegetationField.GrassClump ? 1f : 1.5f );
		if ( leafy ) albedo = mix( albedo, VegetationField.LeafTint( Species, 0.5f ) * lumaScale, LeafMix );
		albedo *= Tone;
		if ( SnowDust > 0f )
		{
			// Snow on the up-facing needles and branches, as much as the ground under the plant holds.
			var snowBody = PlanetSpace.ActiveBody();
			if ( snowBody.IsValid() )
			{
				var up = PlanetSpace.WorldToBodyRelativeIn( PlanetSpace.Frame(), world ).Normal;
				float cover = Biome.SnowCover( Biome.Temperature( PlanetGeography.SampleCachedDirection( snowBody, up ) ) + 1.5f, 0f, 0f ) * SnowDust;
				float facing = dot( PlanetSpace.WorldDirectionToCanonical( world, n ).Normal, up );
				albedo = mix( albedo, new Vector3( 0.78f, 0.8f, 0.85f ), cover * smoothstep( 0.1f, 0.6f, facing ) );
			}
		}
		if ( Regolith )
		{
			// Airless: regolith-dusted grey stone under the white sun above the air, the lunar photometric law the ground uses
			// (PlanetTerrain.ShadeSolidRelative), black shadows lit only by the ground's bounce and planetshine.
			var stone = new Vector3( 0.17f, 0.165f, 0.155f ) * clamp( Isl.Luma( albedo ) / 0.3f, 0.6f, 1.35f );
			Lighting.SetSurface( new Surface( Vector3.Zero, Vector3.Zero, stone, 0.9f, Vector3.Zero ) );
			var chart = PlanetSpace.ToLocal( world );
			float NoL = max( dot( n, Isl.SunDir ), 0f ), NoV = max( dot( n, v ), 1e-3f );
			float g = MathF.Acos( clamp( dot( Isl.SunDir, v ), -1f, 1f ) ) * 57.29578f;
			float lunar = clamp( 1f - 0.019f * g + 2.42e-4f * g * g - 1.46e-6f * g * g * g, 0f, 1f );
			float law = 2f * lunar * NoL / MathF.Max( NoL + NoV, 1e-4f ) + (1f - lunar) * NoL;
			var tangentNormal = PlanetSpace.DirectionToLocal( chart, n );
			float lit = Light.MeshShadow( chart, tangentNormal ) * PlanetTerrain.SunVisibility( world, PlanetSpace.Radius() );
			var airless = stone * Light.SunAboveAir * law * lit;
			airless += stone * Light.SunAboveAir * 0.012f * (0.5f - 0.5f * tangentNormal.y) * PlacedLight.FarAo( M, detail );
			var airBody = PlanetSpace.ActiveBody();
			airless += stone * PlanetLight.Planetshine( e, PlanetSpace.WorldToCanonical( world ), PlanetSpace.WorldDirectionToCanonical( world, n ).Normal, airBody.BodyId );
			return new Color( airless.x, airless.y, airless.z, 1f );
		}
		var col = PlacedLight.Lit( e, world, N, n, v, albedo, PlacedLight.FarRough( M, detail ), PlacedLight.FarAo( M, detail ), leafy, 1f );
		if ( Debug == 1 ) return new Color( 1f, 0f, 1f, 1f );
		if ( Debug == 2 ) return new Color( albedo.x, albedo.y, albedo.z, 1f );
		col = PlacedLight.Haze( e, col, world );
		return new Color( col.x, col.y, col.z, 1f );
	}
}
