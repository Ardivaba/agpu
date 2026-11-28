using static Sandbox.Gpu.Glsl;

/// <summary>
/// The island's shared math: island space (metres, y up, the sea at rest at y = 0: the engine's own world space),
/// hashes and noise, the island's shape, and the conversions to and from s&amp;box space (inches, z up) at the edges.
/// </summary>
public static class Isl
{
	public const float TerrExt = 320f;      // the terrain bake covers [-TerrExt, TerrExt]^2
	public const float EyeHeight = 1.65f;
	public const float Inch = 0.0254f;

	/// <summary>A late afternoon sun: normalize(0.75, 0.36, 0.45).</summary>
	public static Vector3 SunDir => PlanetSpace.CanonicalVectorToWorld( PlanetSpace.CanonicalSunDirection );

	// ---- spaces ----------------------------------------------------------------------------------------------------
	public static Vector3 FromSbox( Vector3 p ) => sgFromSbox( p );
	public static Vector3 DirFromSbox( Vector3 d ) => sgDirFromSbox( d );
	public static Vector3 ToSbox( Vector3 p ) => sgToSbox( p );
	public static Vector3 DirToSbox( Vector3 d ) => sgDirToSbox( d );

	// ---- hashes and noise (Dave Hoskins' hashes without sine) -------------------------------------------------------
	public static float Hash11( float p ) { p = fract( p * 0.1031f ); p *= p + 33.33f; p *= p + p; return fract( p ); }
	public static float Hash12( Vector2 p )
	{
		var p3 = fract( new Vector3( p.x, p.y, p.x ) * 0.1031f );
		p3 += dot( p3, new Vector3( p3.y, p3.z, p3.x ) + 33.33f );
		return fract( (p3.x + p3.y) * p3.z );
	}
	public static float Hash13( Vector3 p3 )
	{
		p3 = fract( p3 * 0.1031f );
		p3 += dot( p3, new Vector3( p3.z, p3.y, p3.x ) + 31.32f );
		return fract( (p3.x + p3.y) * p3.z );
	}
	public static Vector2 Hash22( Vector2 p )
	{
		var p3 = fract( new Vector3( p.x, p.y, p.x ) * new Vector3( 0.1031f, 0.1030f, 0.0973f ) );
		p3 += dot( p3, new Vector3( p3.y, p3.z, p3.x ) + 33.33f );
		return fract( (new Vector2( p3.x, p3.x ) + new Vector2( p3.y, p3.z )) * new Vector2( p3.z, p3.y ) );
	}
	public static Vector4 Hash42( Vector2 p )
	{
		var p4 = fract( new Vector4( p.x, p.y, p.x, p.y ) * new Vector4( 0.1031f, 0.1030f, 0.0973f, 0.1099f ) );
		p4 += dot( p4, new Vector4( p4.w, p4.z, p4.x, p4.y ) + 33.33f );
		return fract( (new Vector4( p4.x, p4.x, p4.y, p4.z ) + new Vector4( p4.y, p4.z, p4.z, p4.w )) * new Vector4( p4.z, p4.y, p4.w, p4.x ) );
	}

	public static float Noise( Vector2 p )
	{
		var i = floor( p );
		var f = fract( p );
		var u = f * f * (3f - 2f * f);
		return mix( mix( Hash12( i ), Hash12( i + new Vector2( 1, 0 ) ), u.x ), mix( Hash12( i + new Vector2( 0, 1 ) ), Hash12( i + new Vector2( 1, 1 ) ), u.x ), u.y );
	}
	/// <summary>Value noise and its gradient (x = value, yz = d/dx, d/dy).</summary>
	public static Vector3 NoiseD( Vector2 p )
	{
		var i = floor( p );
		var f = fract( p );
		var u = f * f * (3f - 2f * f);
		var du = 6f * f * (1f - f);
		float a = Hash12( i ), b = Hash12( i + new Vector2( 1, 0 ) ), c = Hash12( i + new Vector2( 0, 1 ) ), d = Hash12( i + new Vector2( 1, 1 ) );
		float k = a - b - c + d;
		var g = du * (new Vector2( b - a, c - a ) + k * new Vector2( u.y, u.x ));
		return new Vector3( a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, g.x, g.y );
	}
	public static float Noise3( Vector3 p )
	{
		var i = floor( p );
		var f = fract( p );
		var u = f * f * (3f - 2f * f);
		float a = Hash13( i ), b = Hash13( i + new Vector3( 1, 0, 0 ) ), c = Hash13( i + new Vector3( 0, 1, 0 ) ), d = Hash13( i + new Vector3( 1, 1, 0 ) );
		float e = Hash13( i + new Vector3( 0, 0, 1 ) ), f1 = Hash13( i + new Vector3( 1, 0, 1 ) ), g = Hash13( i + new Vector3( 0, 1, 1 ) ), h = Hash13( i + new Vector3( 1, 1, 1 ) );
		return mix( mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y ), mix( mix( e, f1, u.x ), mix( g, h, u.x ), u.y ), u.z );
	}
	/// <summary>Octaves of value noise, each rotated and doubled (the matrix 1.6 1.2 / -1.2 1.6).</summary>
	public static float Fbm( Vector2 p, int oct )
	{
		float s = 0f, a = 0.5f, norm = 0f;
		for ( int i = 0; i < oct; i++ )
		{
			s += a * Noise( p );
			norm += a;
			p = new Vector2( 1.6f * p.x - 1.2f * p.y, 1.2f * p.x + 1.6f * p.y );
			a *= 0.5f;
		}
		return s / norm;
	}

	// ---- the island's shape -----------------------------------------------------------------------------------------
	/// <summary>
	/// A warped, slightly elongated island ~120 m in radius: hills inland, a wide beach, a turquoise lagoon shelf,
	/// then the drop-off into deep water.
	/// </summary>
	public static float Height( Vector2 p )
	{
		var q = p * 0.0045f;
		var warp = new Vector2( Fbm( q + new Vector2( 1.7f, 9.2f ), 3 ), Fbm( q + new Vector2( 8.3f, 2.8f ), 3 ) ) - 0.5f;
		float r = length( p * new Vector2( 1f, 1.25f ) + warp * 110f );
		float d = r / 150f;
		float hills = Fbm( p * 0.011f + 4f, 5 );
		float inland = 1f - smoothstep( 0.12f, 0.74f, d );
		float h = mix( 2.6f, -2.2f, smoothstep( 0.58f, 1f, d ) );
		h += inland * inland * (3f + 30f * hills * hills);
		h -= 24f * smoothstep( 1f, 1.7f, d );
		h += (Fbm( p * 0.08f, 2 ) - 0.5f) * 0.7f * smoothstep( 1.05f, 0.6f, d );
		// An asymmetric inland ridge and a windward shoulder give the island a recognisable skyline.
		// These are part of the shared heightfield, so walking, terrain shadows and prop planting agree.
		var ridge = (p - new Vector2( -28f, -12f )) / new Vector2( 48f, 28f );
		float mass = 1f - smoothstep( 0.22f, 1f, ridge.Length );
		h += 14f * mass;
		var shoulder = (p - new Vector2( 30f, -64f )) / new Vector2( 30f, 22f );
		h += 7f * (1f - smoothstep( 0.2f, 1f, shoulder.Length ));
		// A shallow inlet interrupts the otherwise uniform beach. Keep the inland walking plateau intact.
		var inlet = (p - new Vector2( 105f, 43f )) / new Vector2( 48f, 28f );
		h -= 3.2f * (1f - smoothstep( 0.35f, 1f, inlet.Length )) * (1f - smoothstep( 3f, 5f, h ));
		// The cave is cut into this earthen shoulder. Height remains the OUTER surface, including its roof;
		// CaveShelter supplies the three-dimensional excavation and the separate walking floor beneath it.
		var embankment = (p - new Vector2( 18f, 28f )) / new Vector2( 15f, 12f );
		float mound = 1f - smoothstep( 0.35f, 1f, embankment.Length );
		float crest = 16.8f + 0.38f * MathF.Sin( 0.19f * p.x + 0.6f ) * MathF.Sin( 0.23f * p.y - 1.1f )
			+ 0.16f * MathF.Sin( 0.37f * p.x - 0.21f * p.y );
		h = mix( h, MathF.Max( h, crest ), mound );
		float approach = (1f - smoothstep( 3.3f, 5.5f, MathF.Abs( p.x - 18f ) )) * smoothstep( 35.8f, 39f, p.y );
		approach *= 1f - smoothstep( 41.5f, 45f, p.y );
		h = mix( h, 10.2f, approach );
		return h;
	}
	/// <summary>Vegetation: where the island rises above the beach (soil and grass instead of sand).</summary>
	public static float PathDistance( Vector2 p, Vector2 a, Vector2 b )
	{
		var ab = b - a;
		return (p - a - ab * Math.Clamp( dot( p - a, ab ) / dot( ab, ab ), 0f, 1f )).Length;
	}
	/// <summary>The landing path links the pier, camp, inland grove and lookout; furniture has worn standing clearings.</summary>
	public static float Clearing( Vector2 p )
	{
		float d = MathF.Min( PathDistance( p, new Vector2( 77f, 50f ), new Vector2( 58f, 68f ) ), PathDistance( p, new Vector2( 58f, 68f ), new Vector2( 24f, 43f ) ) );
		d = MathF.Min( d, PathDistance( p, new Vector2( 24f, 43f ), new Vector2( -20f, 5f ) ) );
		d = MathF.Min( d, PathDistance( p, new Vector2( -20f, 5f ), new Vector2( -19.5f, -2.9f ) ) );
		d = MathF.Min( d, PathDistance( p, new Vector2( 24f, 43f ), new Vector2( 18f, 34f ) ) );
		float path = 1f - smoothstep( 1.1f, 2.4f, d + (Noise( p * 0.45f ) - 0.5f) * 0.5f );
		float camp = 1f - smoothstep( 6.5f, 9.5f, (p - new Vector2( 58f, 68f )).Length );
		var cave = abs( p - new Vector2( 18f, 38f ) ) - new Vector2( 3.8f, 3.5f );
		float shelter = 1f - smoothstep( 0f, 1.5f, MathF.Max( cave.x, cave.y ) );
		// Bare ground under the lookout bench and its short approach; keep a soft, uneven grassy fringe.
		var seat = abs( p - new Vector2( -19.5f, -5f ) ) - new Vector2( 1.6f, 1.9f );
		float lookout = 1f - smoothstep( 0f, 0.8f, MathF.Max( seat.x, seat.y ) + (Noise( p * 0.8f ) - 0.5f) * 0.12f );
		return MathF.Max( MathF.Max( path, camp ), MathF.Max( shelter, lookout ) );
	}
	public static float VegMask( Vector2 p, float h ) => smoothstep( 3.2f, 6f, h + 2.5f * (Fbm( p * 0.05f, 3 ) - 0.5f) )
		* (1f - Clearing( p )) * smoothstep( 0f, 0.18f, CaveShelter.VoidDistance( new Vector3( p.x, h, p.y ) ) );

	// ---- colour -----------------------------------------------------------------------------------------------------
	public static float Luma( Vector3 c ) => dot( c, new Vector3( 0.2126f, 0.7152f, 0.0722f ) );
	/// <summary>Fast sRGB to linear.</summary>
	public static Vector3 ToLinear( Vector3 c ) => c * c * (c * 0.305306f + 0.682171f) + c * 0.012522f;
}
