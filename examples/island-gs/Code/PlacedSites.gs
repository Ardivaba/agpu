using static Sandbox.Gpu.Glsl;

/// <summary>
/// The composed sites of a body as placed content (sites.md; docs/one-world.md): decided offline by
/// tools/bake-sites.mjs and written to sites/placed.bin, read here. Like the island's set pieces, every site part is a
/// placed instance; it is seated on the ground once when the land is loaded (as a Prop plants itself) and drawn by its
/// mesh's <see cref="Prop"/> entity with the island props' shading. Nothing about a site is decided at runtime.
///
/// sites/placed.bin (a DataTexture: int32 width, int32 height, RGBA float32 texels, row-major):
/// - texel 0: cells, sites, parts, meshes; texel 1: the body's radius and seed, catalogued sites, layers;
///   texels 2..3: each layer's first cell; texels 4..5: each layer's cube half edge; texel 6: section starts
///   (cells, sites, meshes, parts);
/// - cells: one site index per cell of every layer's whole-body cube of grid cells (4 per texel; -1 none);
/// - sites (4 texels each, the major, natural, site and minor tiers first: the catalogue): direction + kit; yaw,
///   clearing radius, ground, layer; landing direction + its ground; seed (low, high 16 bits), road mask, cell;
/// - meshes (1 texel each): first part, part count;
/// - parts (2 texels each, sorted by mesh): direction + scale; yaw, height above the seat, seat + 4 x tilt, site.
/// </summary>
[Title( "Placed Sites" ), Category( "Island" ), Icon( "place" ), Order( 58 )]
public sealed class PlacedSites : GpuComponent
{
	[Property] public DataTexture Data { get; set; } = "sites/placed.bin";
	public const int MaxInstances = 65536;
	public const int MaxMeshes = 256;
	/// <summary>The placed sites belong to the observed body (the file's radius and seed) and its ground is ready.</summary>
	[Local] public bool Active;
	/// <summary>The parts are seated on this body's current ground.</summary>
	[Local] public bool Ready;
	[Local] public int Sites;
	[Local] public int Parts;
	[Local] public int Meshes;
	[Local] public int CatalogueCount;
	[Local] int CellBase;
	[Local] int SiteBase;
	[Local] int MeshBase;
	[Local] int PartBase;
	[Local] int SeatThreads;
	[Local] int SeatedBake = -1;
	[Local] int SeatedBody = -1;
	/// <summary>The camera relative to the body's centre, in the body's own axes (no solar-system position is ever added
	/// to a part; the parts are body-fixed and turn with the planet).</summary>
	[Local] public Vector3 CameraRelative;
	[Local] public float SitesRadius;
	[Local, Size( 8 )] public int[] LayerFirst;
	[Local, Size( 8 )] public int[] LayerHalf;
	/// <summary>The seated parts, by mesh: body-relative root + scale, up (w: 0), forward (w: 0).</summary>
	[Buffer( MaxInstances )] public Vector4[] EntryRoot;
	[Buffer( MaxInstances )] public Vector4[] EntryUp;
	[Buffer( MaxInstances )] public Vector4[] EntryForward;
	/// <summary>Site lamps (template light anchors) nearest the camera, in the body chart (Light.LampSurface reads
	/// them like IslandLamps): xyz chart position, w range; tint in LampTint (w: intensity). Rebuilt each frame.</summary>
	public const int MaxLamps = 8;
	[Local] public int LampCount;
	[Local] int LampThreads;
	[Buffer( MaxLamps )] public Vector4[] LampChart;
	[Buffer( MaxLamps )] public Vector4[] LampTint;

	Vector4 Texel( int index )
	{
		int width = max( (int)Data.Size.x, 1 );
		return Data.Load( index % width, index / width );
	}

	protected override void OnUpdate()
	{
		SeatThreads = 0; LampThreads = 0;
		var geography = Scene.First<PlanetGeography>();
		var body = PlanetSpace.ActiveBody();
		var b = BiomeComposition.Of( body );
		var head = Texel( 0 );
		var info = Texel( 1 );
		Active = geography.IsValid() && geography.Ready && b.CbComposed && head.y > 0f
			&& abs( info.x - b.CbRadius ) < 0.01f && (int)info.y == b.CbSeed;
		if ( !Active ) { Ready = false; LampCount = 0; return; }
		Sites = (int)head.y; Parts = min( (int)head.z, MaxInstances ); Meshes = min( (int)head.w, MaxMeshes );
		CatalogueCount = (int)info.z;
		var firsts = Texel( 2 ); var firsts2 = Texel( 3 ); var halves = Texel( 4 ); var halves2 = Texel( 5 );
		LayerFirst[0] = (int)firsts.x; LayerFirst[1] = (int)firsts.y; LayerFirst[2] = (int)firsts.z; LayerFirst[3] = (int)firsts.w; LayerFirst[4] = (int)firsts2.x;
		LayerHalf[0] = (int)halves.x; LayerHalf[1] = (int)halves.y; LayerHalf[2] = (int)halves.z; LayerHalf[3] = (int)halves.w; LayerHalf[4] = (int)halves2.x;
		var sections = Texel( 6 );
		CellBase = (int)sections.x; SiteBase = (int)sections.y; MeshBase = (int)sections.z; PartBase = (int)sections.w;
		SitesRadius = b.CbRadius;
		CameraRelative = PlanetSpace.WorldToBodyRelativeIn( PlanetSpace.Frame(), Isl.FromSbox( Camera.Main.WorldPosition ) );
		// Seat the parts once per body and per ground bake (the ground they stand on), like a Prop's planting.
		int bodyId = body.IsValid() ? body.BodyId : 0;
		if ( SeatedBake != geography.Bakes || SeatedBody != bodyId )
		{
			SeatedBake = geography.Bakes; SeatedBody = bodyId;
			SeatThreads = Parts;
		}
		Ready = true;
		LampThreads = 64;
	}

	/// <summary>A mesh's run of the parts: x first, y count.</summary>
	public Vector2Int MeshRun( int mesh )
	{
		if ( !Ready || mesh < 0 || mesh >= Meshes ) return new Vector2Int( 0, 0 );
		var t = Texel( MeshBase + mesh );
		return new Vector2Int( (int)t.x, min( (int)t.y, max( MaxInstances - (int)t.x, 0 ) ) );
	}

	/// <summary>The site of a layer's grid cell (Valid = false: none there).</summary>
	public CompositionSite CachedSite( int layer, int x, int y, int z )
	{
		var none = new CompositionSite();
		none.CsValid = false;
		if ( !Ready || layer < 0 || layer > 4 ) return none;
		int half = LayerHalf[layer], k = 2 * half;
		x += half; y += half; z += half;
		if ( x < 0 || y < 0 || z < 0 || x >= k || y >= k || z >= k ) return none;
		int cell = LayerFirst[layer] + x + y * k + z * k * k;
		var t = Texel( CellBase + cell / 4 );
		int lane = cell % 4;
		float index = lane == 0 ? t.x : lane == 1 ? t.y : lane == 2 ? t.z : t.w;
		if ( index < 0f ) return none;
		return SiteOf( (int)index );
	}

	/// <summary>A placed site by index (the catalogue is the first CatalogueCount: the major to minor tiers).</summary>
	public CompositionSite SiteOf( int index )
	{
		var s = new CompositionSite();
		var d = Texel( SiteBase + index * 4 );
		var info = Texel( SiteBase + index * 4 + 1 );
		var l = Texel( SiteBase + index * 4 + 2 );
		var extra = Texel( SiteBase + index * 4 + 3 );
		s.CsValid = d.w >= 0f;
		s.CsKit = (int)d.w;
		s.CsDirection = new Vector3( d.x, d.y, d.z );
		s.CsYaw = info.x; s.CsRadius = info.y; s.CsGround = info.z; s.CsLayer = (int)info.w;
		s.CsLanding = new Vector3( l.x, l.y, l.z ); s.CsLandingGround = l.w;
		s.CsSeed = (uint)extra.x | ((uint)extra.y << 16);
		s.CsRoads = (int)extra.z;
		return s;
	}

	/// <summary>Seats every part on the (terraformed) ground of the body it stands on.</summary>
	[Kernel( Threads = MaxInstances, Local = 64, Stage = KernelStage.Frame, Count = nameof( SeatThreads ) )]
	void SeatParts( uint id )
	{
		int part = (int)id;
		if ( part >= Parts ) return;
		var a = Texel( PartBase + part * 2 );
		var p = Texel( PartBase + part * 2 + 1 );
		var direction = new Vector3( a.x, a.y, a.z );
		float scale = a.w, yaw = p.x, above = p.y;
		int seat = (int)p.z % 4;
		bool tilt = (int)p.z >= 4;
		var s = SiteOf( (int)p.w );
		var body = PlanetSpace.ActiveBody();
		float ground = 0f;
		if ( seat == 2 ) ground = s.CsGround;
		else if ( seat != 1 )
		{
			// The lowest of the centre and four contacts 1.2 m x scale out: nothing floats on a slope.
			var r0 = BiomeComposition.Right( direction ); var f0 = BiomeComposition.Forward( direction );
			ground = 1e9f;
			for ( int i = 0; i < Loop.Rolled( 5 ); i++ )
			{
				float angle = i * 1.5707963f;
				var contact = i == 4 ? direction : normalize( direction * SitesRadius + (r0 * cos( angle ) + f0 * sin( angle )) * (1.2f * scale) );
				ground = min( ground, PlanetGeography.HeightOnRelative( body, contact * (SitesRadius + s.CsGround) ) );
			}
		}
		var root = direction * (SitesRadius + ground + above);
		var up = direction;
		// Body-fixed: the body spins, so a map direction is not an inertial axis (PlanetGeography.*OnRelative).
		if ( tilt ) up = normalize( mix( direction, PlanetGeography.NormalOnRelative( body, direction * (SitesRadius + ground) ), 0.7f ) );
		var f = BiomeComposition.Right( direction ) * sin( yaw ) + BiomeComposition.Forward( direction ) * cos( yaw );
		f = normalize( f - up * dot( f, up ) );
		EntryRoot[part] = new Vector4( root, scale );
		EntryUp[part] = new Vector4( up, 0f );
		EntryForward[part] = new Vector4( f, 0f );
	}

	/// <summary>The nearest lit sites' lamps (one thread: the catalogue holds every site that can carry lights).</summary>
	[Kernel( Threads = 64, Local = 64, Stage = KernelStage.Frame, Count = nameof( LampThreads ) )]
	void Lamps( uint id )
	{
		if ( id != 0u ) return;
		int n = 0;
		var frame = PlanetSpace.Frame();
		int count = CatalogueCount;
		for ( int i = 0; i < Loop.Rolled( 4096 ); i++ )
		{
			if ( i >= count || n >= MaxLamps ) break;
			var s = SiteOf( i );
			int lights = BiomeKits.KitLights[s.CsKit];
			if ( lights == 0 ) continue;
			if ( (s.CsDirection * SitesRadius - CameraRelative).Length > 260f ) continue;
			for ( int j = 0; j < Loop.Rolled( 4 ); j++ )
			{
				if ( j >= lights || n >= MaxLamps ) break;
				var place = BiomeKits.LightPlace[BiomeKits.KitLightFirst[s.CsKit] + j];
				var at = BiomeComposition.LocalToDirection( s, SitesRadius, place.x, place.z ) * (SitesRadius + s.CsGround + place.y);
				var chart = PlanetSpace.ToLocal( PlanetSpace.BodyRelativeToWorldIn( frame, at ) );
				var tint = BiomeKits.LightColor[BiomeKits.KitLightFirst[s.CsKit] + j];
				// Fires flicker; electric lights hold steady (blue-white tints).
				float flicker = tint.z < 0.8f ? 0.85f + 0.15f * sin( Time.Now * 11f + (float)(s.CsSeed & 63u) ) * sin( Time.Now * 7.3f + (float)j ) : 1f;
				LampChart[n] = new Vector4( chart, place.w );
				LampTint[n] = new Vector4( tint.x, tint.y, tint.z, 3f * flicker );
				n++;
			}
		}
		LampCount = n;
	}
}
