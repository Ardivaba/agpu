using static Sandbox.Gpu.Glsl;

/// <summary>
/// The mirror spray: hold Q and sweep the crosshair over any surface to turn it into a mirror; X clears. Sprayed spots
/// live in a sparse voxel hash in the body chart (4 cm cells, so the paint stays where it was sprayed on the curved
/// world and survives the camera moving away): while Q is held, every voxel of a disc round the crosshair's hit point,
/// in the surface's plane, is marked. Surfaces read their coverage with an 8-voxel trilinear lookup (soft edges);
/// covered pixels shade as silver mirrors (ChartMesh's deferred shading drops their diffuse, ScreenReflections traces
/// them as roughness 0.02, metalness 1, F0 0.95), so a sprayed wall reflects through the reflection pipeline: the
/// screen, the panoramic capture and the ray scene.
/// </summary>
[Title( "Mirror spray" ), Category( "Island" ), Icon( "format_paint" ), Order( 109 ), RenderOrder( 97 )]
public sealed class MirrorSpray : GpuComponent
{
	const int Cells = 1 << 20;            // hash slots
	const int Probes = 12;                // linear probes per lookup
	const int Reach = 10;                 // the brush's voxel half extent
	const int BrushThreads = (2 * Reach + 1) * (2 * Reach + 1) * (2 * Reach + 1);
	public const float Voxel = 0.04f;     // metres

	[Property] public bool Active { get; set; } = true;
	/// <summary>The brush radius (metres).</summary>
	[Property, Range( 0.05f, 0.4f )] public float Radius { get; set; } = 0.4f;
	/// <summary>How far the spray reaches from the camera (metres).</summary>
	[Property] public float Range { get; set; } = 40f;
	/// <summary>The mirror's reflectance (silver about 0.95).</summary>
	[Property, Range( 0.5f, 1f )] public float Reflectance { get; set; } = 0.95f;
	/// <summary>Tests: spray at the crosshair until this tick, as if Q were held (0 off).</summary>
	[Property] public int TestSprayUntilTick { get; set; } = 0;

	/// <summary>Per slot: the voxel's key (0 empty) and a second hash that confirms it.</summary>
	[Buffer( Cells )] public uint[] KeyA;
	[Buffer( Cells )] public uint[] KeyB;
	/// <summary>[0]: voxels marked so far (0: nothing sprayed, every lookup returns at once).</summary>
	[Buffer( 1 )] public uint[] Marked;

	[Local] public int BrushCount;
	[Local] public int ClearCount;
	[Local] public int Spraying;

	protected override void OnUpdate()
	{
		bool on = Active && PlanetSpace.OnSceneBody();
		Spraying = on && (sgKeyDown( Keys.Q ) || Time.Tick < TestSprayUntilTick) ? 1 : 0;
		BrushCount = Spraying != 0 ? BrushThreads : 0;
		ClearCount = on && sgKeyPressed( Keys.X ) > 0.5f ? Cells : 0;
	}

	// ---- the hash ----------------------------------------------------------------------------------------------------
	static uint Mix( uint h )
	{
		h ^= h >> 16; h *= 0x7feb352du; h ^= h >> 15; h *= 0x846ca68bu; h ^= h >> 16;
		return h;
	}
	static uint HashA( Vector3Int c ) => Mix( (uint)c.x * 73856093u ^ (uint)c.y * 19349663u ^ (uint)c.z * 83492791u ) | 1u;
	static uint HashB( Vector3Int c ) => Mix( (uint)c.x * 2654435761u + Mix( (uint)c.y * 2246822519u + (uint)c.z * 3266489917u ) ) | 1u;
	static Vector3Int CellOf( Vector3 chart ) => new Vector3Int( (int)MathF.Floor( chart.x / Voxel ), (int)MathF.Floor( chart.y / Voxel ), (int)MathF.Floor( chart.z / Voxel ) );

	/// <summary>Whether a voxel is marked.</summary>
	bool Has( Vector3Int c )
	{
		uint a = HashA( c ), b = HashB( c );
		uint slot = a & (uint)(Cells - 1);
		for ( int k = 0; k < Probes; k++ )
		{
			int i = (int)((slot + (uint)k) & (uint)(Cells - 1));
			uint key = KeyA[i];
			if ( key == 0u ) return false;
			if ( key == a && KeyB[i] == b ) return true;
		}
		return false;
	}
	/// <summary>Mark a voxel (claims a slot with a compare-exchange; a voxel already there is left as it is).</summary>
	void Mark( Vector3Int c )
	{
		uint a = HashA( c ), b = HashB( c );
		uint slot = a & (uint)(Cells - 1);
		for ( int k = 0; k < Probes; k++ )
		{
			int i = (int)((slot + (uint)k) & (uint)(Cells - 1));
			uint old = Atomic.CompareExchange( ref KeyA[i], a, 0u );
			if ( old == 0u ) { KeyB[i] = b; Atomic.Add( ref Marked[0], 1u ); return; }
			if ( old == a && KeyB[i] == b ) return;
		}
	}

	/// <summary>How much of a surface point is mirror (0..1): the 8 voxels round it, trilinearly.</summary>
	public static float Coverage( Vector3 sboxWorld )
	{
		var spray = Scene.First<MirrorSpray>();
		if ( !spray.IsValid() || !spray.Active || spray.Marked[0] == 0u ) return 0f;
		var p = ScreenRadiance.ChartPoint( sboxWorld ) / Voxel - new Vector3( 0.5f, 0.5f, 0.5f );
		var b = new Vector3Int( (int)MathF.Floor( p.x ), (int)MathF.Floor( p.y ), (int)MathF.Floor( p.z ) );
		var f = p - new Vector3( b.x, b.y, b.z );
		float sum = 0f;
		for ( int k = 0; k < 8; k++ )
		{
			int dx = k & 1, dy = (k >> 1) & 1, dz = (k >> 2) & 1;
			if ( !spray.Has( new Vector3Int( b.x + dx, b.y + dy, b.z + dz ) ) ) continue;
			sum += (dx == 1 ? f.x : 1f - f.x) * (dy == 1 ? f.y : 1f - f.y) * (dz == 1 ? f.z : 1f - f.z);
		}
		// a painted surface lies inside one layer of marked voxels: the lookup straddles it, so scale the half up
		return Math.Clamp( sum * 2f, 0f, 1f );
	}

	/// <summary>A sprayed surface as a material: rougness toward a mirror's, metal, a silver base colour.</summary>
	public static void Apply( Vector3 sboxWorld, ref Color albedo, ref float rough, ref float metal )
	{
		float m = Coverage( sboxWorld );
		if ( m <= 0f ) return;
		var spray = Scene.First<MirrorSpray>();
		rough = mix( rough, 0.02f, m );
		metal = mix( metal, 1f, m );
		var silver = new Vector3( spray.Reflectance, spray.Reflectance, spray.Reflectance );
		var c = mix( albedo.Rgb, silver, m );
		albedo = new Color( c.x, c.y, c.z, albedo.a );
	}

	// ---- the brush ---------------------------------------------------------------------------------------------------
	/// <summary>One thread per voxel of the brush's cube round the crosshair's hit: marks those within the radius and in
	/// the surface's plane.</summary>
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = BrushThreads, Local = 64, Count = nameof( BrushCount ) )]
	void Brush( uint id )
	{
		var uv = new Vector2( 0.5f, 0.5f );
		if ( Scene.Color.Depth( uv ) > 1e29f ) return;
		var world = Scene.Color.WorldPosition( uv );
		if ( (world - Render.CameraPosition).Length * Isl.Inch > Range ) return;
		var p = ScreenRadiance.ChartPoint( world );
		var n = ScreenRadiance.ChartDirection( p, Scene.Normal.Sample( uv ) );
		int side = 2 * Reach + 1;
		int i = (int)id;
		var o = new Vector3Int( i % side - Reach, (i / side) % side - Reach, i / (side * side) - Reach );
		var c0 = CellOf( p );
		var cell = new Vector3Int( c0.x + o.x, c0.y + o.y, c0.z + o.z );
		var centre = (new Vector3( cell.x, cell.y, cell.z ) + new Vector3( 0.5f, 0.5f, 0.5f )) * Voxel;
		var d = centre - p;
		if ( d.Length > Radius || MathF.Abs( dot( d, n ) ) > Voxel * 0.9f ) return;
		Mark( cell );
	}

	[Kernel( Stage = KernelStage.AfterOpaque, Threads = Cells, Local = 256, Count = nameof( ClearCount ) )]
	void Clear( uint id )
	{
		KeyA[(int)id] = 0u;
		KeyB[(int)id] = 0u;
		if ( id == 0u ) Marked[0] = 0u;
	}

	/// <summary>The crosshair while spraying: a thin ring the brush's size would cover at the hit.</summary>
	[Draw( After = Stage.Lighting )]
	Color Crosshair( in ScreenPixel px )
	{
		if ( !Active || !PlanetSpace.OnSceneBody() ) return px.Color;
		var d = (px.Uv - new Vector2( 0.5f, 0.5f )) * Scene.Resolution;
		float r = d.Length;
		float ring = Spraying != 0 ? 7f : 4f;
		float a = 1f - smoothstep( 0.6f, 1.4f, MathF.Abs( r - ring ) );
		if ( a <= 0f ) return px.Color;
		var tint = Spraying != 0 ? new Vector3( 0.8f, 0.95f, 1.6f ) : new Vector3( 1.2f, 1.2f, 1.2f );
		var c = mix( px.Color.Rgb, tint, a * 0.8f );
		return new Color( c.x, c.y, c.z, px.Color.a );
	}
}
