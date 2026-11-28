using static Sandbox.Gpu.Glsl;

public static partial class Isl { public static float Luma( Vector3 p ) => dot( p, new Vector3( 0.2126f, 0.7152f, 0.0722f ) ); }
public sealed class PlanetBody : GpuComponent
{
	[Property] public int Identifier { get; set; } = 1;
	[Property] public float Radius { get; set; } = 1300f;
	[Property] public int Seed { get; set; } = 3;
	[Property] public int Kind { get; set; } = 1;
	[Property] public int MaterialStyle { get; set; }
	[Property] public bool Home { get; set; }
	[Property] public Vector3 Tint { get; set; } = new Vector3( 0.6f, 0.3f, 0.18f );
	public int BodyId => Identifier;
	public bool HasSurface => Kind >= 0 && Kind <= 2;
	public bool HasVegetation => Kind == 0;
	public float SafeRadius() => max( Radius, 0.01f );
	public float SurfaceHeightLimit => Radius * 0.08f;
	protected override void OnUpdate()
	{
		if ( Identifier == 2 && Scene.First<LightingSetup>().Changes && Time.Tick == 96 ) Tint = new Vector3( 0.12f, 0.44f, 0.7f );
	}
}
public static class PlanetSpace
{
	public static PlanetBody ActiveBody()
	{
		var setup = Scene.First<LightingSetup>();
		return (setup.Changes && Time.Tick >= 48 ? setup.BodyB : setup.BodyA).Get<PlanetBody>();
	}
}
[Order( -100 )]
public sealed class LightingSetup : GpuComponent
{
	[Property] public GameObject BodyA { get; set; }
	[Property] public GameObject BodyB { get; set; }
	[Property] public bool Changes { get; set; }
	[Property] public bool Flat { get; set; }
	[Property] public bool AuthoredHome { get; set; }
	[State] public int Generation;
	protected override void OnUpdate()
	{
		if ( !Changes ) return;
		if ( Time.Tick == 144 ) Generation++;
	}
}
public sealed class PlanetGeography : GpuComponent
{
	public const int Width = 128;
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Map { get; set; } = "image:lighting-test-height:128x128";
	[Local] public bool Ready;
	[Local] public float DetailBlend = 1f;
	[Local] public int GroundBody;
	[Local] public int Bakes;
	[Local] public int BakeCount;
	[Local] public float SeaThreshold;
	[Local] int LastGeneration = -1;
	protected override void OnUpdate()
	{
		BakeCount = 0;
		var body = PlanetSpace.ActiveBody(); var setup = Scene.First<LightingSetup>();
		if ( !Ready || GroundBody != body.BodyId || LastGeneration != setup.Generation )
		{
			GroundBody = body.BodyId; LastGeneration = setup.Generation; Ready = false; Bakes++; BakeCount = Width * Width;
		}
	}
	[Kernel( Threads = Width * Width, Local = 64, Stage = KernelStage.Frame, Count = nameof( BakeCount ) )]
	void BakeField( uint id )
	{
		var pixel = new Vector2Int( (int)(id % Width), (int)(id / Width) );
		var up = PlanetGlobeTerrain.Direction( (new Vector2( pixel.x, pixel.y ) - 1f) / (Width - 3f) );
		var body = PlanetSpace.ActiveBody(); var setup = Scene.First<LightingSetup>();
		float h = setup.Flat ? 0f : (sin( up.x * 24f + up.y * 8f ) * cos( up.z * 19f ) + sin( up.y * 31f - up.z * 7f ) * 0.3f) * body.SafeRadius() * 0.025f;
		if ( setup.AuthoredHome )
		{
			float angle = atan( new Vector2( up.x, up.z ).Length, up.y );
			var chart = new Vector2( up.x, up.z ) / max( new Vector2( up.x, up.z ).Length, 1e-8f ) * angle * body.SafeRadius();
			h = chart.Length < 450f ? mix( Isl.Height( chart ), -32f, smoothstep( 280f, 450f, chart.Length ) ) : -32f;
		}
		Map.Store( pixel, new Vector4( h, 0.5f + up.y * 0.3f, 0.5f + up.z * 0.3f, 0f ) );
		if ( id == 0u ) Ready = true;
	}
}
public static class PlanetGlobeTerrain
{
	public static Vector2 Coordinates( Vector3 direction )
	{
		var n = direction / max( abs( direction.x ) + abs( direction.y ) + abs( direction.z ), 1e-12f );
		var p = new Vector2( n.x, n.z );
		if ( n.y < 0f ) p = new Vector2( (1f - abs( p.y )) * (p.x >= 0f ? 1f : -1f), (1f - abs( p.x )) * (p.y >= 0f ? 1f : -1f) );
		return p * 0.5f + 0.5f;
	}
	public static Vector3 Direction( Vector2 uv )
	{
		var p = uv * 2f - 1f;
		var n = new Vector3( p.x, 1f - abs( p.x ) - abs( p.y ), p.y );
		if ( n.y < 0f ) n = new Vector3( (1f - abs( p.y )) * (p.x >= 0f ? 1f : -1f), n.y, (1f - abs( p.x )) * (p.y >= 0f ? 1f : -1f) );
		return n.Normal;
	}
}
