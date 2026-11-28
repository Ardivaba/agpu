using static Sandbox.Gpu.Glsl;

public struct PlanetPatchFrame
{
	public Vector2 Uv;
	public bool WithinRange;
	public bool Aligned;
}

/// <summary>Body-fixed terrain clipmaps shared by every solid world, stitched to the displaced globe.</summary>
[Title( "Near Planet Terrain" ), Category( "Island" ), Icon( "terrain" )]
public sealed class PlanetTerrainPatch : GpuComponent
{
	[Property] public bool Active { get; set; } = true;
	public const float ActivationHalfWidth = 192f;
	public const int Levels = 6, Charts = 4;
	public const int ChartCells = 96560;
	public const int PointCapacity = 98968;
	[Local] public Vector2 ClipUv;
	[Local] public bool ClipReady;
	[Local] public int ClipBodyId;
	[Local] public bool ClipAligned;

	protected override void OnUpdate()
	{
		// Prepare the body-fixed clipmap once after the camera, not for every fragment.
		var planetFrame = PlanetSpace.Frame();
		var frame = FrameIn( planetFrame );
		ClipUv = frame.Uv; ClipReady = Active && frame.WithinRange; ClipBodyId = planetFrame.ObserverBodyId; ClipAligned = frame.Aligned;
		// Vertex positions are absolute. Keep only the broad culling volume with the observer.
		WorldPosition = Camera.Main.WorldPosition;
		GameObject.CurvedBounds = false;
	}

	public static PlanetPatchFrame Frame()
	{
		return FrameIn( PlanetSpace.Frame() );
	}
	public static PlanetPatchFrame FrameIn( PlanetFrame planetFrame )
	{
		var frame = new PlanetPatchFrame();
		var body = PlanetSpace.ActiveBody();
		if ( !body.IsValid() || !body.HasSurface ) return frame;
		var relative = PlanetSpace.WorldToBodyRelativeIn( planetFrame, Isl.FromSbox( Camera.Main.WorldPosition ) );
		float radius = body.SafeRadius(), altitude = relative.Length - radius;
		// Near authored land (finer than the map) the lattice resolves its 0.31 m heights; elsewhere it is aligned to the
		// map's nodes, so the drawn triangles are the ones collision intersects.
		frame.Aligned = !(body.AuthoredLand && relative.Normal.y > cos( (450f + 2f * ActivationHalfWidth) / radius ));
		float range = min( ActivationHalfWidth, radius * 0.35f );
		var geography = Scene.First<PlanetGeography>();
		frame.WithinRange = altitude < body.SurfaceHeightLimit + range * 8f && altitude > -radius * 0.75f
			&& geography.IsValid() && geography.PrepareQuery().RenderReady;
		frame.Uv = PlanetGlobeTerrain.Coordinates( relative.Normal ) * PlanetGlobeTerrain.Grid;
		return frame;
	}

	public PlanetPatchFrame PreparedFrame()
	{
		var frame = new PlanetPatchFrame(); frame.Uv = ClipUv; frame.WithinRange = ClipReady; frame.Aligned = ClipAligned; return frame;
	}
	public bool OwnsCoarseCell( int bodyId, Vector2 cellCentre ) => Active && ClipReady && ClipBodyId == bodyId && CoversLevel( PreparedFrame(), cellCentre, LevelCount( PreparedFrame() ) - 1 );

	// A fixed physical lattice for each height source: authored land resolves its 0.31 m heights; map land uses the
	// exact 2051-map nodes. Both spend the budget on stable visible coverage.
	public static int LevelCount( PlanetPatchFrame frame ) => frame.Aligned ? 4 : Levels;
	public static float LevelStep( PlanetPatchFrame frame, int level ) => exp2( level - (frame.Aligned ? 4f : 6f) );
	public static int LevelCells( PlanetPatchFrame frame, int level ) => level == 0 ? 256 : level == 1 ? 140 : level == 2 ? 80 : level == 3 ? 52 : level == 4 ? 36 : 32;
	public static int LevelStart( PlanetPatchFrame frame, int level ) => level == 0 ? 0 : level == 1 ? 65536 : level == 2 ? 85136 : level == 3 ? 91536 : level == 4 ? 94240 : 95536;
	public static int PointStart( int level ) => level == 0 ? 0 : level == 1 ? 66564 : level == 2 ? 86728 : level == 3 ? 93452 : level == 4 ? 96368 : 97812;
	public static int VertexLevel( PlanetPatchFrame frame, uint index )
	{
		int cell = (int)(index / 6u);
		return cell < 65536 ? 0 : cell < 85136 ? 1 : cell < 91536 ? 2 : cell < 94240 ? 3 : cell < 95536 ? 4 : 5;
	}
	// Each representative contributes only its intersection with the atlas. The sum of all
	// four clipped cell rectangles is bounded by one full square, including at every pole.
	public static Vector4 Region( PlanetPatchFrame frame, int level, int chart )
	{
		float step = LevelStep( frame, level ), cells = LevelCells( frame, level );
		var centre = LevelCenter( frame, level, chart ) / step;
		var low = clamp( centre - cells * 0.5f, new Vector2( 0f ), new Vector2( PlanetGlobeTerrain.Grid / step ) );
		var high = clamp( centre + cells * 0.5f, new Vector2( 0f ), new Vector2( PlanetGlobeTerrain.Grid / step ) );
		return new Vector4( low.x, low.y, high.x - low.x, high.y - low.y );
	}
	public static bool DecodeCell( PlanetPatchFrame frame, uint index, out int level, out int chart, out Vector2 cell )
	{
		level = VertexLevel( frame, index ); chart = 0; cell = Vector2.Zero;
		if ( index >= ChartCells * 6u || level >= LevelCount( frame ) ) return false;
		uint local = index / 6u - (uint)LevelStart( frame, level );
		for ( int candidate = 0; candidate < Charts; candidate++ )
		{
			var region = Region( frame, level, candidate ); uint count = (uint)(region.z * region.w);
			if ( local < count )
			{
				chart = candidate; cell = new Vector2( region.x + local % (uint)region.z, region.y + local / (uint)region.z ); return true;
			}
			local -= count;
		}
		return false;
	}
	public static uint CellIndex( PlanetPatchFrame frame, int chart, int level, Vector2 cell )
	{
		float step = LevelStep( frame, level );
		var absolute = LevelCenter( frame, level, chart ) / step - LevelCells( frame, level ) * 0.5f + cell;
		var region = Region( frame, level, chart ); var local = absolute - new Vector2( region.x, region.y );
		if ( min( local.x, local.y ) < 0f || local.x >= region.z || local.y >= region.w ) return 0xffffffffu;
		uint offset = (uint)LevelStart( frame, level );
		for ( int i = 0; i < chart; i++ ) { var r = Region( frame, level, i ); offset += (uint)(r.z * r.w); }
		return (offset + (uint)(local.y * region.z + local.x)) * 6u;
	}
	public int PointCount() => PointCapacity;
	public bool PointInfo( uint index, out Vector2 uv, out int level )
	{
		var frame = PreparedFrame(); uv = Vector2.Zero;
		level = index < 66564u ? 0 : index < 86728u ? 1 : index < 93452u ? 2 : index < 96368u ? 3 : index < 97812u ? 4 : 5;
		if ( !frame.WithinRange || index >= PointCapacity || level >= LevelCount( frame ) ) return false;
		uint local = index - (uint)PointStart( level );
		for ( int chart = 0; chart < Charts; chart++ )
		{
			var region = Region( frame, level, chart );
			uint width = (uint)region.z + 1u, count = min( region.z, region.w ) > 0f ? width * ((uint)region.w + 1u) : 0u;
			if ( local < count )
			{
				var point = new Vector2( region.x + local % width, region.y + local / width );
				float step = LevelStep( frame, level ); uv = point * step / PlanetGlobeTerrain.Grid;
				for ( int y = 0; y < 2; y++ ) for ( int x = 0; x < 2; x++ )
					if ( OwnsCellIn( frame, (point + new Vector2( x - 0.5f, y - 0.5f )) * step, level, chart ) ) return true;
				return false;
			}
			local -= count;
		}
		return false;
	}
	public Vector4 PointDescriptor( uint index )
	{
		Vector2 uv; int level; bool valid = PointInfo( index, out uv, out level );
		return new Vector4( uv.x, uv.y, level, valid ? 1f : 0f );
	}
	public int PointIndex( uint index )
	{
		var frame = PreparedFrame(); int level, chart; Vector2 cell;
		if ( !DecodeCell( frame, index, out level, out chart, out cell ) ) return -1;
		var point = cell + PlanetGlobeTerrain.TriangleCorner( index / 3u, index % 3u );
		int offset = PointStart( level );
		for ( int i = 0; i < chart; i++ ) { var r = Region( frame, level, i ); if ( min( r.z, r.w ) > 0f ) offset += (int)((r.z + 1f) * (r.w + 1f)); }
		var region = Region( frame, level, chart );
		return offset + (int)((point.y - region.y) * (region.z + 1f) + point.x - region.x);
	}
	public static Vector2 ChartCenter( PlanetPatchFrame frame, Vector2 centre, int chart )
	{
		float extent = PlanetGlobeTerrain.Grid;
		if ( chart == 1 ) return new Vector2( frame.Uv.x < extent * 0.5f ? -centre.x : 2f * extent - centre.x, extent - centre.y );
		if ( chart == 2 ) return new Vector2( extent - centre.x, frame.Uv.y < extent * 0.5f ? -centre.y : 2f * extent - centre.y );
		if ( chart == 3 ) return centre + new Vector2( frame.Uv.x < extent * 0.5f ? extent : -extent, frame.Uv.y < extent * 0.5f ? extent : -extent );
		return centre;
	}
	public static Vector2 LevelCenter( PlanetPatchFrame frame, int level, int chart )
	{
		float step = LevelStep( frame, level ) * 2f;
		return ChartCenter( frame, floor( frame.Uv / step ) * step, chart );
	}
	static bool InsideLevel( PlanetPatchFrame frame, Vector2 point, int level, int chart )
	{
		var delta = abs( point - LevelCenter( frame, level, chart ) );
		return max( delta.x, delta.y ) < LevelCells( frame, level ) * 0.5f * LevelStep( frame, level );
	}
	// Adjacent atlas edges are mirrored identifications of the same physical edge.
	// Folding is used only for a one-cell neighbourhood, never for generating overlapping geometry.
	static Vector2 FoldGridPoint( Vector2 point )
	{
		float extent = PlanetGlobeTerrain.Grid;
		if ( point.x < 0f ) point = new Vector2( -point.x, extent - point.y );
		else if ( point.x > extent ) point = new Vector2( 2f * extent - point.x, extent - point.y );
		if ( point.y < 0f ) point = new Vector2( extent - point.x, -point.y );
		else if ( point.y > extent ) point = new Vector2( extent - point.x, 2f * extent - point.y );
		return point;
	}
	public static bool CoversLevel( PlanetPatchFrame frame, Vector2 point, int level )
	{
		point = FoldGridPoint( point );
		for ( int chart = 0; chart < Charts; chart++ )
			if ( InsideLevel( frame, point, level, chart ) ) return true;
		return false;
	}
	/// <summary>Only complete body-fixed globe cells belong to the outer clipmap.</summary>
	public static bool ContainsGlobeUv( PlanetPatchFrame frame, Vector2 uv ) => frame.WithinRange && CoversLevel( frame, uv * PlanetGlobeTerrain.Grid, LevelCount( frame ) - 1 );
	public static Vector2 TriangleUv( PlanetPatchFrame frame, uint index )
	{
		int level, chart; Vector2 cell;
		if ( !DecodeCell( frame, index, out level, out chart, out cell ) ) return Vector2.Zero;
		return (cell + PlanetGlobeTerrain.TriangleCorner( index / 3u, index % 3u )) * LevelStep( frame, level ) / PlanetGlobeTerrain.Grid;
	}
	public static bool OwnsCellIn( PlanetPatchFrame frame, Vector2 centre, int level, int chart )
	{
		if ( min( centre.x, centre.y ) <= 0f || max( centre.x, centre.y ) >= PlanetGlobeTerrain.Grid || !InsideLevel( frame, centre, level, chart ) ) return false;
		for ( int other = 0; other < chart; other++ ) if ( InsideLevel( frame, centre, level, other ) ) return false;
		return level == 0 || !CoversLevel( frame, centre, level - 1 );
	}
	public static bool TriangleOwned( PlanetPatchFrame frame, uint index )
	{
		int level, chart; Vector2 cell;
		return DecodeCell( frame, index, out level, out chart, out cell ) && OwnsCellIn( frame, (cell + 0.5f) * LevelStep( frame, level ), level, chart );
	}
	/// <summary>A narrow continuous transition for samples absent from the parent grid. The two-cell
	/// snap margin reaches the parent before ownership changes; all interior and parent-grid samples stay fixed.</summary>
	public static float ParentWeight( PlanetPatchFrame frame, Vector2 point, int level )
	{
		float distance = 1e30f;
		for ( int chart = 0; chart < Charts; chart++ )
		{
			var delta = abs( point - ChartCenter( frame, frame.Uv, chart ) );
			distance = min( distance, max( delta.x, delta.y ) );
		}
		float end = LevelCells( frame, level ) * 0.5f - 2f;
		return smoothstep( end - 2f, end, distance / LevelStep( frame, level ) );
	}
	/// <summary>The normal footprint follows the same parent transition as geometry. At an odd
	/// boundary vertex interpolate the parent endpoints too, so both sides agree along the shared edge.</summary>
	public static float NormalCellSpan( PlanetPatchFrame frame, Vector2 uv, int level )
	{
		float step = LevelStep( frame, level );
		var point = uv * PlanetGlobeTerrain.Grid;
		float weight = ParentWeight( frame, point, level );
		float fine = PlanetGlobeTerrain.NormalCellSpan( uv, step );
		if ( weight <= 0f ) return fine;
		float parent = fine * 2f;
		var parity = mod( floor( point / step + 0.5f ), new Vector2( 2f ) );
		if ( parity.x > 0f || parity.y > 0f )
		{
			var delta = parity.x == parity.y ? new Vector2( step, -step )
				: parity.x > 0f ? new Vector2( step, 0f ) : new Vector2( 0f, step );
			parent = (PlanetGlobeTerrain.NormalCellSpan( (point - delta) / PlanetGlobeTerrain.Grid, step * 2f )
				+ PlanetGlobeTerrain.NormalCellSpan( (point + delta) / PlanetGlobeTerrain.Grid, step * 2f )) * 0.5f;
		}
		return mix( fine, parent, weight );
	}
	/// <summary>Blend fixed fine samples to the exact parent triangle, including its diagonal midpoint.
	/// The parent field is body-fixed; changing observer windows never resamples it. At the outer edge,
	/// the result already equals the parent, so a snapped window cannot introduce a surface jump.</summary>
	public static Vector3 StitchPointIn( PlanetFrame planetFrame, PlanetPatchFrame frame, PlanetGlobeTerrain globe, PlanetBody body, Vector2 uv, int level )
	{
		var point = uv * PlanetGlobeTerrain.Grid;
		float step = LevelStep( frame, level );
		var parity = mod( floor( point / step + 0.5f ), new Vector2( 2f ) );
		// Samples: the two parent endpoints (an odd vertex inside the blend) and/or the vertex itself.
		// One VertexPointIn expansion serves all of them.
		float weight = 0f;
		var delta = Vector2.Zero;
		bool blend = false;
		if ( parity.x > 0f || parity.y > 0f )
		{
			weight = ParentWeight( frame, point, level );
			blend = weight > 0f;
			delta = parity.x == parity.y ? new Vector2( step, -step )
				: parity.x > 0f ? new Vector2( step, 0f ) : new Vector2( 0f, step );
		}
		int first = blend ? 0 : 2, last = blend && weight >= 1f ? 2 : 3;
		var a = Vector3.Zero; var b = Vector3.Zero; var own = Vector3.Zero;
		for ( int i = first; i < last; i++ )
		{
			var at = i == 0 ? (point - delta) / PlanetGlobeTerrain.Grid : i == 1 ? (point + delta) / PlanetGlobeTerrain.Grid : uv;
			var sample = globe.VertexPointIn( body, planetFrame, at, true );
			if ( i == 0 ) a = sample; else if ( i == 1 ) b = sample; else own = sample;
		}
		if ( !blend ) return own;
		var parent = (a + b) * 0.5f;
		if ( weight >= 1f ) return parent;
		return mix( own, parent, weight );
	}
	public static Vector3 VertexPointIn( PlanetFrame planetFrame, PlanetPatchFrame frame, PlanetGeographyQuery geography, PlanetGlobeTerrain globe, PlanetBody body, uint index )
	{
		int level = VertexLevel( frame, index );
		return StitchPointIn( planetFrame, frame, globe, body, TriangleUv( frame, index ), level );
	}

	// The patch no longer draws (its entity has no mesh): PlanetGlobeTerrain draws every body's ground on the virtual grid
	// and reads this component's clip window. Its draw hooks were removed so they no longer cost shader compile time.

}
