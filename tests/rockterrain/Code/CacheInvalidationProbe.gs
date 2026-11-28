using static Sandbox.Gpu.Glsl;

/// <summary>Actual persistent-cache updates: change a continental threshold, hold, restore and hold.</summary>
[Order( 100 )]
public sealed class CacheInvalidationProbe : GpuComponent
{
	[Local] int Work = 64;
	[Local] int Frames;
	[Buffer( 64 )] public float[] InitialHeight;
	[State] public uint FramesChecked;
	[State] public uint Samples;
	[State] public uint Invalid;
	[State] public uint BakeErrors;
	[State] public uint OracleErrorBits;
	[State] public uint ChangedHeightBits;
	[State] public uint RestoredErrorBits;
	protected override void OnUpdate() { Frames++; if ( Frames > 5 ) Work = 0; }
	[Kernel( Threads = 64, Local = 64, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Check( uint id )
	{
		var body = Scene.First<PlanetBody>(); var cache = body.GameObject.Get<PlanetGlobeTerrain>();
		if ( id == 0u )
		{
			int expected = body.Kind == 0 ? (Frames == 1 ? 1 : Frames <= 3 ? 2 : 3) : 1;
			bool rebake = Frames == 1 || (body.Kind == 0 && (Frames == 2 || Frames == 4));
			if ( cache.Bakes != expected || cache.BakeCount != (rebake ? PlanetGlobeTerrain.Size * PlanetGlobeTerrain.Size : 0) ) Atomic.Add( ref BakeErrors, 1u );
			if ( !cache.Ready ) Atomic.Add( ref Invalid, 1u );
			Atomic.Add( ref FramesChecked, 1u );
		}
		var cell = new Vector2Int( (int)(id * 73u % 510u) + 1, (int)(id * 193u % 510u) + 1 );
		var direction = PlanetGlobeTerrain.Direction( (new Vector2( cell.x, cell.y ) - 1f) / (PlanetGlobeTerrain.Size - 3f) );
		float expectedHeight = PlanetGeography.AuthoredField( body, direction ).x;
		float actualHeight = cache.Map.Load( cell ).r;
		Atomic.Max( ref OracleErrorBits, floatBitsToUint( abs( actualHeight - expectedHeight ) / body.SurfaceHeightLimit ) );
		if ( Frames == 1 ) InitialHeight[id] = actualHeight;
		else if ( Frames <= 3 ) Atomic.Max( ref ChangedHeightBits, floatBitsToUint( abs( actualHeight - InitialHeight[id] ) ) );
		else Atomic.Max( ref RestoredErrorBits, floatBitsToUint( abs( actualHeight - InitialHeight[id] ) ) );
		if ( !(abs( actualHeight ) <= body.SurfaceHeightLimit) ) Atomic.Add( ref Invalid, 1u );
		Atomic.Add( ref Samples, 1u );
	}
}
