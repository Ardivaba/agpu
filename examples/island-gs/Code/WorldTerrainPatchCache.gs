using static Sandbox.Gpu.Glsl;

public struct TerrainPreparedVertex
{
	public bool Valid;
	public Vector3 World;
	public Vector3 Normal;
	public float Span;
	public float NearWeight;
}

/// <summary>Prepare each used body-fixed terrain grid point once per frame. Projection stays in the draw hook.</summary>
[Title( "Terrain vertex preparation" ), Category( "Island" ), Order( 110 )]
public sealed class WorldTerrainPatchCache : GpuComponent
{
	public const int Capacity = 131072;
	[Property] public bool Active { get; set; } = true;
	[Local] public int Work;
	[Local] public int RequestedFrame;
	[Local] public int PreparedFrame;
	[Local] public int PreparedBody;
	[Local] public float NearWeight;
	[Local] public float ViewCurvature;
	// Position stores heights before projection. Parent endpoints must be projected
	// separately before averaging: projection of their average is a different surface.
	[Buffer( Capacity )] public Vector4[] Heights;
	[Buffer( Capacity )] public Vector4[] NormalSpan;

	protected override void OnUpdate()
	{
		RequestedFrame = Time.Frame;
		Work = 0;
		var patch = Scene.First<PlanetTerrainPatch>();
		var body = PlanetSpace.ActiveBody();
		if ( !Active || !patch.IsValid() || !patch.Active || !patch.ClipReady || !body.IsValid() || patch.ClipBodyId != body.BodyId ) return;
		var globe = body.GameObject.Get<PlanetGlobeTerrain>();
		if ( !globe.IsValid() || !globe.Ready ) return;
		int count = patch.PointCount();
		if ( count <= 0 || count > Capacity ) return;
		Work = count;
		var frame = PlanetSpace.Frame();
		ViewCurvature = frame.CurvatureRadius;
		NearWeight = PlanetMeshNormals.NearWeight( frame, body );
	}

	static Vector2 ParentDelta( Vector2 point, float step )
	{
		var parity = mod( floor( point / step + 0.5f ), new Vector2( 2f ) );
		return parity.x == parity.y ? new Vector2( step, -step )
			: parity.x > 0f ? new Vector2( step, 0f ) : new Vector2( 0f, step );
	}
	[Kernel( Threads = Capacity, Local = 128, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Prepare( uint index )
	{
		// Every dispatched slot is explicitly invalidated before any ownership early-out.
		Heights[index] = new Vector4( 0f, 0f, 0f, -1f );
		var patch = Scene.First<PlanetTerrainPatch>();
		var body = PlanetSpace.ActiveBody();
		if ( index == 0u ) { PreparedFrame = RequestedFrame; PreparedBody = body.BodyId; }
		var descriptor = patch.PointDescriptor( index );
		if ( descriptor.w < 0.5f ) return;
		var uv = new Vector2( descriptor.x, descriptor.y ); int level = (int)descriptor.z;
		var geography = Scene.First<PlanetGeography>();
		if ( !geography.IsValid() ) return;
		var query = geography.PrepareBodyQuery( body );
		if ( !query.RenderReady ) return;
		var frame = patch.PreparedFrame();
		float step = PlanetTerrainPatch.LevelStep( frame, level );
		var point = uv * PlanetGlobeTerrain.Grid;
		var parity = mod( floor( point / step + 0.5f ), new Vector2( 2f ) );
		float weight = parity.x > 0f || parity.y > 0f ? PlanetTerrainPatch.ParentWeight( frame, point, level ) : 0f;
		float fine = 0f, a = 0f, b = 0f;
		if ( weight < 1f ) fine = PlanetGeography.CachedDirectionIn( query, PlanetGlobeTerrain.Direction( uv ) ).x;
		if ( weight > 0f )
		{
			var delta = ParentDelta( point, step );
			a = PlanetGeography.CachedDirectionIn( query, PlanetGlobeTerrain.Direction( (point - delta) / PlanetGlobeTerrain.Grid ) ).x;
			b = PlanetGeography.CachedDirectionIn( query, PlanetGlobeTerrain.Direction( (point + delta) / PlanetGlobeTerrain.Grid ) ).x;
		}
		var normal = PlanetMeshNormals.Stitched( frame, query, uv, level );
		float span = PlanetTerrainPatch.NormalCellSpan( frame, uv, level );
		Heights[index] = new Vector4( fine, a, b, weight );
		NormalSpan[index] = new Vector4( normal.x, normal.y, normal.z, span );
	}

	static Vector3 ProjectHeight( PlanetFrame frame, PlanetBody body, Vector2 uv, float height )
	{
		return PlanetSpace.BodyRelativeToWorldIn( frame, PlanetGlobeTerrain.Direction( uv ) * (body.SafeRadius() + height) );
	}
	public TerrainPreparedVertex Read( PlanetTerrainPatch patch, PlanetFrame planetFrame, PlanetBody body, uint streamIndex )
	{
		var result = new TerrainPreparedVertex();
		// Disabled/edit-mode/missing-kernel frames must use the uncached path. The frame
		// marker is written only by the dispatched kernel, never by OnUpdate.
		if ( !Active || Work <= 0 || PreparedFrame != RequestedFrame || PreparedFrame != Time.Frame || PreparedBody != body.BodyId ) return result;
		int index = patch.PointIndex( streamIndex );
		if ( index < 0 || index >= Work ) return result;
		var heights = Heights[index];
		if ( heights.w < 0f ) return result;
		var frame = patch.PreparedFrame();
		var uv = PlanetTerrainPatch.TriangleUv( frame, streamIndex );
		int level = PlanetTerrainPatch.VertexLevel( frame, streamIndex );
		var fine = heights.w < 1f ? ProjectHeight( planetFrame, body, uv, heights.x ) : Vector3.Zero;
		result.World = fine;
		if ( heights.w > 0f )
		{
			var point = uv * PlanetGlobeTerrain.Grid;
			var delta = ParentDelta( point, PlanetTerrainPatch.LevelStep( frame, level ) );
			var parent = (ProjectHeight( planetFrame, body, (point - delta) / PlanetGlobeTerrain.Grid, heights.y )
				+ ProjectHeight( planetFrame, body, (point + delta) / PlanetGlobeTerrain.Grid, heights.z )) * 0.5f;
			result.World = heights.w >= 1f ? parent : mix( fine, parent, heights.w );
		}
		var packed = NormalSpan[index]; result.Span = packed.w;
		// Shadow/unrolled views can select a different projection than the preparation
		// pass. Preserve that view's original near weight; intrinsic normals remain valid.
		result.NearWeight = planetFrame.CurvatureRadius == ViewCurvature ? NearWeight : PlanetMeshNormals.NearWeight( planetFrame, body );
		result.Normal = result.NearWeight > 0f ? new Vector3( packed.x, packed.y, packed.z ) : PlanetGlobeTerrain.Direction( uv );
		result.Valid = true; return result;
	}
}
