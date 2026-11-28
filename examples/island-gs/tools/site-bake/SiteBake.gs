using static Sandbox.Gpu.Glsl;

/// <summary>
/// OFFLINE ONLY (tools/bake-sites.mjs copies this into a temporary bake project; the game never contains it): decides
/// every site of the observed body with <see cref="SiteJudge"/> over each layer's whole-body cube of grid cells, the
/// roads of the POIs, and every kept part of every site, into lists the bake tool reads from a component dump and
/// writes to sites/placed.bin (PlacedSites).
/// </summary>
[Title( "Site Bake" ), Category( "Tools" ), Icon( "build" ), Order( 59 )]
public sealed class SiteBake : GpuComponent
{
	public const int MaxCells = 131072;
	public const int MaxSites = 65536;
	public const int MaxParts = 65536;
	public const int EvaluatePerFrame = 4096;
	/// <summary>0 waiting for the ground, 1 deciding, 2 roads, 3 parts, 4 done.</summary>
	[Local] public int Phase;
	[Local] public int TotalCells;
	[Local] public int Evaluated;
	[Local] int EvaluateBase;
	[Local] int EvaluateCount;
	[Local] int RoadThreads;
	[Local] int PartThreads;
	[Local] public int SiteCount;
	[Local] public int PartCount;
	[Local] public int Overflow;
	[Local] public float Radius;
	[Local] public int Seed;
	[Local, Size( 8 )] public int[] LayerFirst;
	[Local, Size( 8 )] public int[] LayerHalf;
	[Buffer( MaxCells )] int[] CellSite;
	[Buffer( MaxSites )] public Vector4[] SiteDirection;
	[Buffer( MaxSites )] public Vector4[] SiteInfo;
	[Buffer( MaxSites )] public Vector4[] SiteLanding;
	[Buffer( MaxSites )] public Vector4[] SiteExtra;
	[Buffer( MaxParts )] public Vector4[] PartDirection;
	[Buffer( MaxParts )] public Vector4[] PartInfo;
	[Buffer( MaxParts )] public int[] PartMesh;

	protected override void OnUpdate()
	{
		EvaluateCount = 0; RoadThreads = 0; PartThreads = 0;
		var geography = Scene.First<PlanetGeography>();
		var body = PlanetSpace.ActiveBody();
		var b = BiomeComposition.Of( body );
		if ( Phase == 0 )
		{
			if ( !geography.IsValid() || !geography.Ready || !b.CbComposed ) return;
			Radius = b.CbRadius; Seed = b.CbSeed;
			int first = 0;
			for ( int layer = 0; layer < Loop.Rolled( 8 ); layer++ )
			{
				LayerFirst[layer] = first;
				float size = BiomeComposition.CellSize( layer );
				LayerHalf[layer] = layer < BiomeComposition.LayerCount ? (int)ceil( (Radius + size * 0.5f) / size ) : 0;
				if ( layer < BiomeComposition.LayerCount ) { int k = 2 * LayerHalf[layer]; first += k * k * k; }
			}
			TotalCells = min( first, MaxCells );
			Phase = 1;
		}
		if ( Phase == 1 )
		{
			if ( Evaluated >= TotalCells ) { Phase = 2; RoadThreads = MaxSites; return; }
			EvaluateBase = Evaluated;
			EvaluateCount = min( EvaluatePerFrame, TotalCells - Evaluated );
			Evaluated += EvaluateCount;
			return;
		}
		if ( Phase == 2 ) { Phase = 3; PartThreads = MaxSites; return; }
		if ( Phase == 3 ) Phase = 4;
	}

	int LayerOf( int cell )
	{
		int layer = 0;
		for ( int l = 1; l < Loop.Rolled( BiomeComposition.LayerCount ); l++ ) if ( cell >= LayerFirst[l] ) layer = l;
		return layer;
	}
	int CellIndex( int layer, int x, int y, int z )
	{
		int half = LayerHalf[layer], k = 2 * half;
		x += half; y += half; z += half;
		if ( x < 0 || y < 0 || z < 0 || x >= k || y >= k || z >= k ) return -1;
		return LayerFirst[layer] + x + y * k + z * k * k;
	}

	[Kernel( Threads = EvaluatePerFrame, Local = 64, Stage = KernelStage.Frame, Count = nameof( EvaluateCount ) )]
	void Decide( uint id )
	{
		if ( id >= (uint)EvaluateCount ) return;
		int cell = EvaluateBase + (int)id;
		int layer = LayerOf( cell );
		int half = LayerHalf[layer], k = 2 * half, local = cell - LayerFirst[layer];
		int x = local % k - half, y = (local / k) % k - half, z = local / (k * k) - half;
		var s = SiteJudge.SiteAt( BiomeComposition.Of( PlanetSpace.ActiveBody() ), layer, x, y, z );
		if ( !s.CsValid ) { CellSite[cell] = -1; return; }
		int at = Atomic.Add( ref SiteCount, 1 );
		if ( at >= MaxSites ) { CellSite[cell] = -1; Atomic.Add( ref Overflow, 1 ); return; }
		CellSite[cell] = at;
		SiteDirection[at] = new Vector4( s.CsDirection, (float)s.CsKit );
		SiteInfo[at] = new Vector4( s.CsYaw, s.CsRadius, s.CsGround, (float)layer );
		SiteLanding[at] = new Vector4( s.CsLanding, s.CsLandingGround );
		SiteExtra[at] = new Vector4( (float)(s.CsSeed & 0xFFFFu), (float)(s.CsSeed >> 16), 0f, (float)cell );
	}

	CompositionSite Site( int at )
	{
		var s = new CompositionSite();
		var d = SiteDirection[at]; var info = SiteInfo[at]; var l = SiteLanding[at]; var extra = SiteExtra[at];
		s.CsValid = true; s.CsKit = (int)d.w; s.CsDirection = new Vector3( d.x, d.y, d.z );
		s.CsYaw = info.x; s.CsRadius = info.y; s.CsGround = info.z; s.CsLayer = (int)info.w;
		s.CsLanding = new Vector3( l.x, l.y, l.z ); s.CsLandingGround = l.w;
		s.CsSeed = (uint)extra.x | ((uint)extra.y << 16);
		return s;
	}

	/// <summary>The roads of each Sites-tier POI to its six lattice neighbours (both exist, close, the route on land).</summary>
	[Kernel( Threads = MaxSites, Local = 64, Stage = KernelStage.Frame, Count = nameof( RoadThreads ) )]
	void Roads( uint id )
	{
		int at = (int)id;
		if ( at >= min( SiteCount, MaxSites ) ) return;
		var here = Site( at );
		if ( here.CsLayer != BiomeComposition.Sites ) return;
		var b = BiomeComposition.Of( PlanetSpace.ActiveBody() );
		int c = (int)SiteExtra[at].w, half = LayerHalf[BiomeComposition.Sites], k = 2 * half, local = c - LayerFirst[BiomeComposition.Sites];
		int cx = local % k - half, cy = (local / k) % k - half, cz = local / (k * k) - half;
		int mask = 0;
		for ( int axis = 0; axis < Loop.Rolled( 6 ); axis++ )
		{
			int sign = axis < 3 ? 1 : -1, a = axis % 3;
			int n = CellIndex( BiomeComposition.Sites, cx + (a == 0 ? sign : 0), cy + (a == 1 ? sign : 0), cz + (a == 2 ? sign : 0) );
			if ( n < 0 || CellSite[n] < 0 ) continue;
			var there = Site( CellSite[n] );
			float length = (here.CsLanding - there.CsLanding).Length * b.CbRadius;
			if ( length > BiomeComposition.CellSize( BiomeComposition.Sites ) * 1.6f || length < 1f ) continue;
			if ( SiteJudge.RoadOnLand( b, here, there ) ) mask |= 1 << axis;
		}
		var e = SiteExtra[at];
		SiteExtra[at] = new Vector4( e.x, e.y, (float)mask, e.w );
	}

	/// <summary>Every kept part of every site (its keep probability, variant group and jitter by the site's seed).</summary>
	[Kernel( Threads = MaxSites, Local = 64, Stage = KernelStage.Frame, Count = nameof( PartThreads ) )]
	void Parts( uint id )
	{
		int at = (int)id;
		if ( at >= min( SiteCount, MaxSites ) ) return;
		var s = Site( at );
		for ( int part = 0; part < Loop.Rolled( BiomeKits.MaxParts ); part++ )
		{
			if ( part >= BiomeKits.KitParts[s.CsKit] ) break;
			int index = BiomeKits.KitFirst[s.CsKit] + part;
			uint h = Random.Hash( s.CsSeed ^ (uint)(part + 1) * 0x9E3779B1u );
			var extra = BiomeKits.PartExtra[index];
			if ( Random.Float( h ) >= extra.w ) continue;
			var group = BiomeKits.PartGroup[index];
			if ( group.x > 0f )
			{
				float roll = Random.Float( Random.Hash( s.CsSeed ^ (uint)group.x * 0x85EBCA77u ) );
				if ( (int)floor( roll * group.z ) != (int)group.y ) continue;
			}
			int to = Atomic.Add( ref PartCount, 1 );
			if ( to >= MaxParts ) { Atomic.Add( ref Overflow, 1 ); continue; }
			var place = BiomeKits.PartPlace[index];
			var seat = BiomeKits.PartSeat[index];
			float x = place.x + (Random.Float( h + 1u ) - 0.5f) * 2f * extra.y;
			float z = place.z + (Random.Float( h + 2u ) - 0.5f) * 2f * extra.y;
			float yaw = s.CsYaw + place.y + (Random.Float( h + 3u ) - 0.5f) * 2f * extra.z;
			float scale = place.w * (1f + (Random.Float( h + 4u ) - 0.5f) * 2f * seat.z);
			var direction = BiomeComposition.LocalToDirection( s, Radius, x, z );
			PartDirection[to] = new Vector4( direction, scale );
			PartInfo[to] = new Vector4( yaw, extra.x, seat.x + 4f * seat.y, (float)at );
			PartMesh[to] = BiomeKits.PartMesh[index];
		}
	}
}
