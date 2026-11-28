using static Sandbox.Gpu.Glsl;

/// <summary>
/// The chart lamps near the camera, binned by chart cell every frame (a 1024 m square of 16 m cells, eight lamps a
/// cell): a surface reads its own cell's lamps, so a city's hundreds of lights cost a few lamp evaluations per
/// pixel wherever the pixel is.
/// </summary>
[Title( "Light grid" ), Category( "Island" ), Icon( "grid_on" ), Order( 62 )]
public sealed class LightGrid : GpuComponent
{
	public const int Cells = 64, Slots = 8, MaxLamps = 2048;
	public const float Cell = 16f;
	[Property] public bool Active { get; set; } = true;
	[Local] public bool GridReady;
	[Local] public Vector2 GridOrigin;   // the chart (x, z) of the grid's corner
	[Local] public int ClearCount;
	[Local] public int BinCount;
	[Local] public int LampTotal;
	[Buffer( Cells * Cells )] public int[] CellCount;
	[Buffer( Cells * Cells * Slots )] public Vector4[] CellLamp;   // chart x, y, z, range
	[Buffer( Cells * Cells * Slots )] public Vector4[] CellTint;   // rgb, intensity
	[Buffer( Cells * Cells * Slots )] public Vector4[] CellCone;   // spot axis xyz, cos outer (0: a point light)

	protected override void OnUpdate()
	{
		ClearCount = 0; BinCount = 0; GridReady = false;
		if ( !Active || !PlanetSpace.OnSceneBody() ) return;
		int lamps = 0;
		foreach ( var lamp in Scene.All<ChartLamp>() ) if ( lamp.Active ) lamps++;
		LampTotal = min( lamps, MaxLamps );
		if ( LampTotal == 0 ) return;
		var camera = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		GridOrigin = floor( new Vector2( camera.x, camera.z ) / Cell - Cells * 0.5f ) * Cell;
		ClearCount = Cells * Cells;
		BinCount = LampTotal;
		GridReady = true;
	}

	[Kernel( Threads = Cells * Cells, Local = 64, Stage = KernelStage.Frame, Count = nameof( ClearCount ) )]
	void Clear( uint id )
	{
		CellCount[(int)id] = 0;
	}

	/// <summary>Each thread takes one lamp and drops it into every cell its range reaches.</summary>
	[Kernel( Threads = MaxLamps, Local = 64, Stage = KernelStage.Frame, Count = nameof( BinCount ) )]
	void Bin( uint id )
	{
		int index = 0;
		var chart = Vector3.Zero; var tint = Vector3.Zero; var axis = Vector3.Zero;
		float intensity = 0f, range = 0f, cone = 0f;
		bool found = false;
		foreach ( var lamp in Scene.All<ChartLamp>() )
		{
			if ( !lamp.Active ) continue;
			if ( index == (int)id ) { chart = lamp.Chart; tint = lamp.Tint.Rgb; intensity = lamp.Intensity; range = lamp.Range; axis = lamp.Direction; cone = lamp.Cone; found = true; break; }
			index++;
		}
		if ( !found || intensity <= 0f ) return;
		var lo = floor( (new Vector2( chart.x, chart.z ) - range - GridOrigin) / Cell );
		var hi = floor( (new Vector2( chart.x, chart.z ) + range - GridOrigin) / Cell );
		int x0 = Math.Clamp( (int)lo.x, 0, Cells - 1 ), x1 = Math.Clamp( (int)hi.x, 0, Cells - 1 );
		int z0 = Math.Clamp( (int)lo.y, 0, Cells - 1 ), z1 = Math.Clamp( (int)hi.y, 0, Cells - 1 );
		if ( hi.x < 0f || hi.y < 0f || lo.x >= Cells || lo.y >= Cells ) return;
		var direction = axis.Length > 1e-4f ? axis.Normal : Vector3.Zero;
		for ( int z = z0; z <= z1; z++ )
		{
			for ( int x = x0; x <= x1; x++ )
			{
				int cell = z * Cells + x;
				int slot = Atomic.Add( ref CellCount[cell], 1 );
				if ( slot >= Slots ) continue;
				int at = cell * Slots + slot;
				CellLamp[at] = new Vector4( chart, range );
				CellTint[at] = new Vector4( tint, intensity );
				CellCone[at] = new Vector4( direction, cone );
			}
		}
	}

	/// <summary>The lamps of the cell holding a chart point (Light.LampSurface): the first index and the count.</summary>
	public int CellAt( Vector3 chart, out int count )
	{
		count = 0;
		if ( !GridReady ) return 0;
		var c = floor( (new Vector2( chart.x, chart.z ) - GridOrigin) / Cell );
		if ( c.x < 0f || c.y < 0f || c.x >= Cells || c.y >= Cells ) return 0;
		int cell = (int)c.y * Cells + (int)c.x;
		count = min( CellCount[cell], Slots );
		return cell * Slots;
	}
}
