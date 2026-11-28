using static Sandbox.Gpu.Glsl;

[Order( 100 )]
public sealed class PatchProbe : GpuComponent
{
	[Property] public Vector2 Site { get; set; } = new Vector2( 340f, -2200f );
	[Local] public uint Samples;
	[Local] public uint Invalid;
	[Local] public uint MaximumErrorBits;
	[Local] public uint MaximumCloseErrorBits;
	[Local] public int Work = 65536;
	[Local] int Frames;
	protected override void OnUpdate()
	{
		var eye = new Vector3( Site.x, PlanetGeography.Height( Site ) + 1.65f, Site.y );
		var direction = PlanetSpace.DirectionToWorld( eye, new Vector3( 0f, -0.4f, -1f ).Normal );
		Camera.Set( Isl.ToSbox( PlanetSpace.ToWorld( eye ) ), PlanetSpace.CameraRotation( direction, PlanetSpace.DirectionToWorld( eye, new Vector3( 0f, 1f, 0f ) ) ), 72f, 0.5f, 1000000f );
		Frames++;
		if ( Frames > 2 ) Work = 0;
	}
	[Kernel( Threads = 65536, Local = 256, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Compare( uint id )
	{
		int x = (int)(id % 248u), y = (int)(id / 248u);
		if ( y >= 256 ) return;
		var geography = Scene.First<PlanetGeography>();
		var frame = PlanetTerrainPatch.Frame();
		var lower = new Vector2( x / 248f * 2f - 1f, y / 256f * 2f - 1f ) * 192f;
		var size = new Vector2( 384f / 248f, 384f / 256f );
		float u = (Random.Hash( id * 3u ) >> 8) / 16777216f;
		float v = (Random.Hash( id * 3u + 1u ) >> 8) / 16777216f;
		var a = PlanetTerrainPatch.SurfacePoint( frame, lower, geography );
		var b = PlanetTerrainPatch.SurfacePoint( frame, lower + new Vector2( size.x, 0f ), geography );
		var c = PlanetTerrainPatch.SurfacePoint( frame, lower + new Vector2( 0f, size.y ), geography );
		var d = PlanetTerrainPatch.SurfacePoint( frame, lower + size, geography );
		// The actual strip diagonal, sampled in barycentric coordinates instead of re-evaluating the height.
		var point = u + v < 1f ? a * (1f - u - v) + b * u + c * v : d * (u + v - 1f) + b * (1f - v) + c * (1f - u);
		var chart = PlanetSpace.ToLocalAt( point, frame.Radius );
		float error = MathF.Abs( chart.y - geography.HeightAt( new Vector2( chart.x, chart.z ) ) );
		if ( error != error ) Atomic.Add( ref Invalid, 1u );
		Atomic.Max( ref MaximumErrorBits, floatBitsToUint( error ) );
		if ( (lower + size * new Vector2( u, v )).Length < 8f ) Atomic.Max( ref MaximumCloseErrorBits, floatBitsToUint( error ) );
		Atomic.Add( ref Samples, 1u );
	}
}
