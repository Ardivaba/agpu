using static Sandbox.Gpu.Glsl;

/// <summary>
/// The planted slots of the scene's <see cref="FieldInstances"/> entities, pooled: each entity's candidates (16 roots
/// per slot), its slots' tiles, generations, bounding spheres and thinning ranks live in one pool entity at the
/// entity's base offset (FieldInstances.Pool, Base), and this type's PlantSlots plants them for every entity of the
/// pool in one dispatch. A [Buffer] is sized per type at compile time, so sizing FieldInstances for its largest window
/// (768 x 768 slots, the grass) gave every entity that window: 23 entities x 171 MiB = 3.9 GB of slots, of which the
/// whole-body species (trees, palms, rocks at 256 x 256, bushes, flowers and pebbles at 512 x 512) used a tenth. A pool
/// holds <see cref="PoolSlots"/> slots, and the island scene's two pools hold the sum of what its 23 entities need
/// (<see cref="CapWindow"/>: 1.3 GB in all); each entity takes the first pool with room (FieldInstances.OnUpdate, the
/// same first-fit on every entity), and one past every pool's end is inactive. One pool cannot hold them all: the
/// engine caps a type's [Buffer] blocks at 1 GB per instance and a field at 64M scalars (the candidates are banked).
/// Planted data is written only here (a component writes only its own fields), the entities read it: their culling,
/// size counting and selection index the pool through their base. Runs before FieldInstances ([Order]: its planting
/// precedes their culling in the same frame).
/// </summary>
[Title( "Field Pool" ), Category( "Island" ), Icon( "grid_view" ), Order( 59 )]
public sealed class FieldPool : GpuComponent
{
	/// <summary>Entities the pools serve at most (the per-entity tables), and pool entities a scene can have.</summary>
	public const int MaxFields = 32;
	public const int MaxPools = 4;
	/// <summary>The planting window an entity of a species can hold (slots per side): a whole-body species gets its
	/// tile map (the island's level 8 and 9 maps: 256 and 512), a windowed one (grass, ferns) the largest window
	/// (FieldInstances.MaxWindow). On a body larger than the island a whole-body species whose map outgrows this plants
	/// a window of this size around the camera instead (FieldInstances: Full).</summary>
	public static int CapWindow( int species )
	{
		if ( species == VegetationField.GrassClump || species == VegetationField.Fern ) return FieldInstances.MaxWindow;
		if ( species == VegetationField.Bush || species == VegetationField.Flower || species == VegetationField.Pebble ) return 512;
		return 256;
	}
	public static int CapSlots( int species ) => CapWindow( species ) * CapWindow( species );
	/// <summary>Slots of one pool: half the island scene's entities (6 palms, 7 broadleaf and 1 rock at 256 x 256 = 14
	/// units of 65536 slots; 2 bushes, 2 flowers and 1 pebble at 512 x 512 = 4 units each; 3 grasses and 1 fern at
	/// 768 x 768 = 9 units each: 70 units, 35 per pool, which the first-fit packs exactly). 648 MiB per pool.</summary>
	public const int PoolSlots = 35 * 65536;
	/// <summary>The candidates in banks of at most 64M scalars (16M roots: 1048576 slots): the bank is the candidate's
	/// index >> 24, its place the low 24 bits.</summary>
	public const int BankSlots = 1 << 20;
	public const int BankCandidates = BankSlots * 16;
	public const int LastBankCandidates = (PoolSlots - 2 * BankSlots) * 16;

	/// <summary>Per candidate (slot * 16 + index): body-relative root, w = FieldInstances.Pack( yaw, scale ) (0 = nothing).
	/// Read with Plant( candidate ), written with SetPlant.</summary>
	[Buffer( BankCandidates )] public Vector4[] PlantsA;
	[Buffer( BankCandidates )] public Vector4[] PlantsB;
	[Buffer( LastBankCandidates )] public Vector4[] PlantsC;
	/// <summary>Per slot: the tile it holds and the generation it was planted for, and the bounding sphere of its plants
	/// (body-relative centre, radius over their full height; 0 = no plants: the slot is culled at once).</summary>
	[Buffer( PoolSlots )] public uint[] SlotTiles;
	[Buffer( PoolSlots )] public uint[] SlotGeneration;
	[Buffer( PoolSlots )] public Vector4[] SlotSphere;
	/// <summary>Per slot, its planted candidates' thinning ranks in ascending order, 8 bits each (4 words; 255 = no plant),
	/// rounded down (FieldInstances.CandidatesInReach).</summary>
	[Buffer( PoolSlots * 4 )] public uint[] SlotRanks;

	public Vector4 Plant( int candidate )
	{
		int bank = candidate >> 24, at = candidate & 0xFFFFFF;
		if ( bank == 0 ) return PlantsA[at];
		if ( bank == 1 ) return PlantsB[at];
		return PlantsC[at];
	}
	void SetPlant( int candidate, Vector4 root )
	{
		int bank = candidate >> 24, at = candidate & 0xFFFFFF;
		if ( bank == 0 ) PlantsA[at] = root;
		else if ( bank == 1 ) PlantsB[at] = root;
		else PlantsC[at] = root;
	}

	/// <summary>This frame's planting runs, one per entity of this pool with slots to plant (Gather): the run's first
	/// thread, and the entity's planting parameters (Ints: base, level, full, window, origin x and y, generation,
	/// species, regolith, its index; Floats: variant min and max, base scale, root radius, asset height).</summary>
	public const int IntsPerField = 12;
	public const int FloatsPerField = 8;
	[Buffer( MaxFields )] public int[] RunStart;
	[Buffer( MaxFields * IntsPerField )] public int[] RunInts;
	[Buffer( MaxFields * FloatsPerField )] public float[] RunFloats;
	/// <summary>Per entity (FieldInstances.Index): the slots PlantSlots planted this frame (the per-entity budget,
	/// FieldInstances.PlantPerFrame) and in all. The entity reads last frame's count in its OnUpdate.</summary>
	[Buffer( MaxFields )] public int[] FieldPlanted;
	[Buffer( MaxFields )] public int[] FieldPlantedTotal;
	/// <summary>PlantSlots' dispatch: the pool's entities' PlantCount summed (Gather).</summary>
	[Local] public int PlantCount;
	[Local] public int RunCount;
	/// <summary>The pool's entities and the slots they take (Gather; the inspector).</summary>
	[Local] public int Fields;
	[Local] public int SlotsTaken;

	/// <summary>Lists this frame's planting runs of this pool's entities from their OnUpdate (which ran before this
	/// frame's kernels) and clears their per-frame counts.</summary>
	[Kernel( Threads = 1, Local = 32, Stage = KernelStage.Frame )]
	void Gather( uint id )
	{
		if ( id != 0u ) return;
		int total = 0, runs = 0, fields = 0, taken = 0;
		foreach ( var field in Scene.All<FieldInstances>() )
		{
			int f = field.Index;
			if ( f < 0 || f >= MaxFields || field.Pool != this ) continue;
			FieldPlanted[f] = 0;
			fields++;
			taken += field.CapSlots;
			if ( !field.Active || field.PlantCount <= 0 || runs >= MaxFields ) continue;
			RunStart[runs] = total;
			total += field.PlantCount;
			int i = runs * IntsPerField;
			RunInts[i] = field.Base;
			RunInts[i + 1] = field.Level;
			RunInts[i + 2] = field.Full ? 1 : 0;
			RunInts[i + 3] = field.Window;
			RunInts[i + 4] = field.OriginX;
			RunInts[i + 5] = field.OriginY;
			RunInts[i + 6] = (int)field.Generation;
			RunInts[i + 7] = field.Species;
			RunInts[i + 8] = field.Regolith ? 1 : 0;
			RunInts[i + 9] = f;
			int j = runs * FloatsPerField;
			RunFloats[j] = field.VariantMin;
			RunFloats[j + 1] = field.VariantMax;
			RunFloats[j + 2] = field.BaseScale;
			RunFloats[j + 3] = field.RootRadius;
			RunFloats[j + 4] = field.AssetHeight;
			runs++;
		}
		RunCount = runs;
		PlantCount = total;
		Fields = fields;
		SlotsTaken = taken;
	}

	/// <summary>Plants the 16 candidates of every slot whose tile changed (once per bake on a whole-body map; the tiles
	/// entering a window as the camera moves) and keeps the slot's bounding sphere for the culling, for every entity of
	/// the pool in one dispatch (a thread per slot of every planting run). The planted ones are packed to the front of
	/// the slot's run in ascending thinning rank (the empty candidates behind them), and their ranks are kept per slot
	/// (SlotRanks): the thinning keeps a plant while its rank is below keep( distance ), which falls with distance, so
	/// the candidates of a slot that can pass are a prefix of its run, and FieldInstances.CullSlots bounds that prefix
	/// from the slot's nearest point without visiting a candidate (CandidatesInReach). The ranks are those OnScreen
	/// computes, from the same stored roots (ThinRank), rounded down to 8 bits: never above the true rank.</summary>
	[Kernel( Threads = PoolSlots, Local = 64, Stage = KernelStage.Frame, Count = nameof( PlantCount ) )]
	void PlantSlots( uint id )
	{
		if ( id >= (uint)PlantCount ) return;
		// the run this thread belongs to: the last whose start is at or before it (an empty run never holds a thread)
		int run = 0;
		for ( int r = 1; r < RunCount; r++ ) if ( (int)id >= RunStart[r] ) run = r;
		int slot = (int)id - RunStart[run];
		int i = run * IntsPerField;
		int baseSlot = RunInts[i], level = RunInts[i + 1], window = RunInts[i + 3], originX = RunInts[i + 4], originY = RunInts[i + 5];
		bool full = RunInts[i + 2] != 0, regolith = RunInts[i + 8] != 0;
		uint generation = (uint)RunInts[i + 6];
		int species = RunInts[i + 7], field = RunInts[i + 9];
		int j = run * FloatsPerField;
		float variantMin = RunFloats[j], variantMax = RunFloats[j + 1], baseScale = RunFloats[j + 2], rootRadius = RunFloats[j + 3], assetHeight = RunFloats[j + 4];
		uint code = FieldInstances.SlotTileOf( level, full, window, originX, originY, slot );
		int g = baseSlot + slot;
		if ( SlotTiles[g] == code && SlotGeneration[g] == generation ) return;
		if ( Atomic.Add( ref FieldPlanted[field], 1 ) >= FieldInstances.PlantPerFrame ) return;   // the rest next frame
		SlotTiles[g] = code;
		SlotGeneration[g] = generation;
		var body = PlanetSpace.ActiveBody();
		var query = Scene.First<PlanetGeography>().PrepareBodyQuery( body );
		var lo = new Vector3( 1e9f ); var hi = new Vector3( -1e9f );
		float tallest = 0f;
		int count = 0;
		var roots = new Vector4[16];
		for ( int k = 0; k < Loop.Rolled( 16 ); k++ )
		{
			roots[k] = Vector4.Zero;
			var plant = regolith ? RegolithStones.RegolithInstance( body, query, code, species, k ) : VegetationField.Instance( body, code, species, k );
			// airless boulder fields: a power law of sizes, from fist-sized stones to boulders taller than the walker
			if ( regolith ) plant.Scale *= species == VegetationField.Rock ? mix( 0.25f, FieldInstances.RegolithRockScale, plant.Rank * plant.Rank ) : FieldInstances.RegolithStoneScale;
			if ( !plant.Valid || plant.Variant < variantMin || plant.Variant >= variantMax ) continue;
			Vector4 root;
			if ( !VegetationField.Seat( body, plant, baseScale, rootRadius, out root ) ) continue;
			var p = new Vector3( root.x, root.y, root.z );
			roots[count] = new Vector4( p, FieldInstances.Pack( plant.Yaw, root.w ) );
			lo = min( lo, p ); hi = max( hi, p );
			tallest = max( tallest, assetHeight * root.w );
			count++;
		}
		// The ranks from the stored roots, as OnScreen reads them: the same loads feed the same hash in both kernels.
		var ranks = new float[16];
		for ( int k = 0; k < Loop.Rolled( 16 ); k++ )
		{
			SetPlant( g * 16 + k, roots[k] );
			ranks[k] = k < count ? FieldInstances.ThinRank( Plant( g * 16 + k ) ) : 2f;
		}
		var words = new uint[4];
		for ( int w = 0; w < Loop.Rolled( 4 ); w++ ) words[w] = 0xFFFFFFFFu;
		for ( int k = 0; k < Loop.Rolled( 16 ); k++ )
		{
			if ( k >= count ) continue;
			// its place in ascending rank (ties by index: a permutation)
			int at = 0;
			for ( int m = 0; m < Loop.Rolled( 16 ); m++ )
				if ( m < count && (ranks[m] < ranks[k] || (ranks[m] == ranks[k] && m < k)) ) at++;
			SetPlant( g * 16 + at, roots[k] );
			uint q = (uint)clamp( floor( ranks[k] * 255f ), 0f, 254f );
			int word = at >> 2, shift = (at & 3) * 8;
			words[word] = (words[word] & ~(255u << shift)) | (q << shift);
		}
		for ( int w = 0; w < Loop.Rolled( 4 ); w++ ) SlotRanks[g * 4 + w] = words[w];
		Atomic.Add( ref FieldPlantedTotal[field], count );
		SlotSphere[g] = count == 0 ? Vector4.Zero : new Vector4( (lo + hi) * 0.5f, (hi - lo).Length * 0.5f + tallest + 0.5f );
	}
}
