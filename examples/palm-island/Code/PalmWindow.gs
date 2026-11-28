using static Sandbox.Gpu.Glsl;

/// <summary>Closed glazing blocks walking independently of visibility and lighting rays.
/// The frame's static body handles loose props; this plane handles the ray-based walker.</summary>
/// <remarks>Also used for open balustrades: their bars remain transparent to
/// visibility rays while their physical envelope blocks walking.</remarks>
[Title( "Palm closed window" ), Category( "Palm Island" )]
public sealed class PalmWindow : GpuComponent
{
	[Property] public Vector3 Center { get; set; }
	[Property] public Vector3 Normal { get; set; } = new Vector3( 0f, 0f, 1f );
	[Property] public float Width { get; set; } = 2.5f;
	[Property] public float Height { get; set; } = 3f;

	// World metres, Y up. Called only by movement, never by light/visibility queries.
	public static float Cast( Vector3 origin, Vector3 direction, float far, out Vector3 normal )
	{
		normal = new Vector3( 0f, 1f, 0f );
		foreach ( var window in Scene.All<PalmWindow>() )
		{
			var n = window.Normal;
			float facing = dot( direction, n );
			if ( abs( facing ) < .00001f ) continue;
			float distance = dot( window.Center - origin, n ) / facing;
			if ( distance < 0f || distance >= far ) continue;
			var at = origin + direction * distance - window.Center;
			var tangent = new Vector3( n.z, 0f, -n.x );
			if ( abs( dot( at, tangent ) ) > window.Width * .5f || abs( at.y ) > window.Height * .5f ) continue;
			far = distance;
			normal = facing < 0f ? n : -n;
		}
		return far;
	}
}
