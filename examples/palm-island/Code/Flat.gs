using static Sandbox.Gpu.Glsl;

/// <summary>
/// The flat world: this project has no planet. The island's code (the ragdolls, the walker) asks PlanetSpace for its
/// frame and chart transforms and WalkableDeck for the ground; here the chart is the world itself, in metres with +Y
/// up, every transform is the identity and the ground is the ray scene's first surface under the feet. These are the
/// island's signatures with their flat branches only, so the shared code is copied unchanged.
/// </summary>
public struct PlanetFrame
{
	public bool Flat;
}

/// <summary>The island's planet body, never present here: every query of it takes the flat branch (IsValid() is false).</summary>
[Title( "Planet body (absent)" ), Category( "Synty" )]
public sealed class PlanetBody : GpuComponent
{
	[Property] public bool Active { get; set; } = false;
	[Property] public bool AuthoredLand { get; set; } = false;
}

public static class PlanetSpace
{
	public static bool FlatWorld() => true;
	public static bool OnSceneBody() => true;
	public static PlanetBody ActiveBody() => GameObject.None.Get<PlanetBody>();
	public static PlanetBody SceneBody() => GameObject.None.Get<PlanetBody>();
	public static PlanetFrame Frame()
	{
		var frame = new PlanetFrame();
		frame.Flat = true;
		return frame;
	}
	public static Vector3 ToWorld( Vector3 chart ) => chart;
	public static Vector3 ToLocal( Vector3 world ) => world;
	public static Vector3 ToWorldIn( PlanetFrame frame, Vector3 chart ) => chart;
	public static Vector3 ToLocalIn( PlanetFrame frame, Vector3 world ) => world;
	public static Vector3 CameraLocal() => Isl.FromSbox( Camera.Main.WorldPosition );
	public static Vector3 DirectionToWorld( Vector3 p, Vector3 v ) => v;
	public static Vector3 DirectionToWorldIn( PlanetFrame frame, Vector3 p, Vector3 v ) => v;
	public static Vector3 DirectionToLocal( Vector3 p, Vector3 v ) => v;
	public static Vector3 DirectionToLocalIn( PlanetFrame frame, Vector3 p, Vector3 v ) => v;
	public static Vector3 NormalToWorld( Vector3 p, Vector3 n ) => n;
	public static Vector3 NormalToWorldIn( PlanetFrame frame, Vector3 p, Vector3 n ) => n;
	public static Vector3 NormalToLocal( Vector3 p, Vector3 n ) => n;
	/// <summary>A camera orientation from a world forward and up, in the engine's public coordinate system.</summary>
	public static Rotation CameraRotation( Vector3 worldForward, Vector3 worldUp )
	{
		var f = normalize( Isl.DirToSbox( worldForward ) );
		var u = normalize( Isl.DirToSbox( worldUp ) );
		var q = Rotation.LookAt( f );
		var desired = normalize( u - f * dot( u, f ) );
		float twist = atan( dot( cross( q.Up, desired ), f ), dot( q.Up, desired ) );
		return Rotation.FromAxis( f, degrees( twist ) ) * q;
	}
}

/// <summary>The ground: the ray scene's first surface down from just above the feet.</summary>
public static class WalkableDeck
{
	/// <summary>The first surface down from 0.6 m over the feet (-1000 m: none within 80 m).</summary>
	public static float FlatGround( Vector2 xz, float feetHeight )
	{
		var from = new Vector3( xz.x, feetHeight + 0.6f, xz.y );
		var hit = Scene.Trace( Isl.ToSbox( from ), Isl.DirToSbox( new Vector3( 0f, -1f, 0f ) ), 80f / Isl.Inch );
		return PalmLift.Ground( xz, feetHeight, hit.Hit ? Isl.FromSbox( hit.Position ).y : -1000f );
	}
	public static float GroundAt( Vector2 xz, float feetHeight ) => FlatGround( xz, feetHeight );
	public static float GroundOn( PlanetBody body, Vector2 xz, float feetHeight ) => FlatGround( xz, feetHeight );
}

/// <summary>The island's geography on a flat world: the ground under a chart point (a figure's spot is found by a ray from 50 m up).</summary>
public static class PlanetGeography
{
	public static float Height( Vector2 p )
	{
		float g = WalkableDeck.FlatGround( p, 50f );
		return g > -999f ? g : 0f;
	}
}

/// <summary>Units and the engine's coordinate conversions (the engine's public space is s&box's: inches, +Z up).</summary>
public static class Isl
{
	public const float EyeHeight = 1.65f;
	public const float Inch = 0.0254f;
	public static Vector3 FromSbox( Vector3 p ) => sgFromSbox( p );
	public static Vector3 DirFromSbox( Vector3 d ) => sgDirFromSbox( d );
	public static Vector3 ToSbox( Vector3 p ) => sgToSbox( p );
	public static Vector3 DirToSbox( Vector3 d ) => sgDirToSbox( d );
}
