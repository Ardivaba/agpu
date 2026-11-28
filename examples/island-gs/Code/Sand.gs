using static Sandbox.Gpu.Glsl;

/// <summary>
/// The sand that keeps footprints: a 2048 x 2048 grid of 2.5 cm cells (a 51 m window that follows the walker) holding
/// how far the sand is pressed in (negative) or pushed up (a print's rim, positive). It wraps round: a cell stands for
/// the world point nearest the walker that maps to it, and its tag says which, so cells scrolling in start flat. The
/// swash smooths prints away fast, rain slowly, the wind over many minutes.
/// </summary>
[Title( "Sand" ), Category( "Island" ), Icon( "footprint" ), Order( 0 )]
public sealed class Sand : GpuComponent
{
	public const int N = 2048;
	public const float Cell = 0.025f;

	[Buffer( N * N )] public float[] Depth;
	[Buffer( N * N )] public uint[] Tag;
	/// <summary>The same depths as a wrapping image (texel = world cell mod N): bilinear and bicubic reads in a few fetches.</summary>
	[Property, Filter( "linear" ), Wrap( "repeat" )] public Texture PrintMap { get; set; } = "image:prints:2048x2048";

	static uint TileTag( Vector2Int I )
	{
		int tx = (int)MathF.Floor( I.x / (float)N ), ty = (int)MathF.Floor( I.y / (float)N );
		return (uint)((tx + 512) | ((ty + 512) << 10));
	}

	/// <summary>A bare foot in its own frame (x across, y forward, metres): heel, arch, ball and toes. &lt; 1 inside.</summary>
	static float FootShape( Vector2 q, float side )
	{
		q /= 1.15f;                              // a man's bare foot, ~28 cm
		q.x *= side > 0.5f ? -1f : 1f;           // the right foot is the left one mirrored
		q.x -= q.y * 0.12f;                      // feet point a little outwards
		float heel = ((q - new Vector2( 0f, -0.085f )) / new Vector2( 0.042f, 0.052f )).Length;
		float arch = ((q - new Vector2( 0.012f, -0.01f )) / new Vector2( 0.03f, 0.06f )).Length;
		float ball = ((q - new Vector2( 0.004f, 0.065f )) / new Vector2( 0.05f, 0.045f )).Length;
		float toe1 = ((q - new Vector2( -0.03f, 0.125f )) / new Vector2( 0.016f, 0.018f )).Length;
		float toes = ((q - new Vector2( 0.012f, 0.118f )) / new Vector2( 0.034f, 0.012f )).Length;
		return MathF.Min( MathF.Min( heel, ball ), MathF.Min( MathF.Min( toe1, toes ), arch * 0.95f ) );
	}

	[Kernel( Threads = N * N, Local = 256 )]
	void Step( uint id )
	{
		if ( !Terrain.CameraOnTile() ) return;
		var player = Scene.First<IslandPlayer>();
		var e = Weather.Read();
		var g = new Vector2Int( (int)(id % N), (int)(id / N) );
		var feet = player.IsValid() ? player.Feet : Vector3.Zero;
		var pc = new Vector2( feet.x, feet.z ) / Cell;
		var I = new Vector2Int( g.x + N * (int)MathF.Round( (pc.x - g.x) / N ), g.y + N * (int)MathF.Round( (pc.y - g.y) / N ) );   // the world cell nearest the walker
		uint tag = TileTag( I );
		float dep = Tag[id] == tag ? Depth[id] : 0f;
		var w = new Vector2( I.x, I.y ) * Cell;

		// a new footprint this tick
		if ( player.IsValid() && player.StampTick == Time.Tick )
		{
			var s = player.Stamp;
			var dlt = w - new Vector2( s.x, s.y );
			if ( dot( dlt, dlt ) < 0.09f )
			{
				float c = MathF.Cos( s.z ), sn = MathF.Sin( s.z );
				var q = new Vector2( dot( dlt, new Vector2( c, -sn ) ), dot( dlt, new Vector2( sn, c ) ) );   // into the foot's frame
				float d = FootShape( q, s.w );
				float press = -0.019f * (1f - smoothstep( 0.4f, 1.3f, d ));   // a soft floor, gently sloping walls
				float rim = 0.008f * smoothstep( 1f, 1.4f, d ) * (1f - smoothstep( 1.4f, 2.4f, d ));
				float toeDig = -0.008f * (1f - smoothstep( 0f, 1f, ((q - new Vector2( 0f, 0.11f )) / new Vector2( 0.05f, 0.03f )).Length ));
				dep = MathF.Min( dep, press + toeDig ) + (press > -0.001f ? rim : 0f);
			}
		}
		if ( dep != 0f )
		{
			var land = Scene.First<Terrain>();
			float ground = land.IsValid() ? land.HeightAt( w ) : 0f;
			// the swash: waves run up the beach to about 0.4 m and smooth what they cover
			float decay = 0f;
			if ( ground < Runup( e, w ) ) decay += 2f;
			decay += e.RainAmount * 0.02f;
			decay += 0.0004f + e.WindStrength * 0.00004f;
			dep *= MathF.Exp( -decay * Time.Delta );
			if ( MathF.Abs( dep ) < 1e-4f ) dep = 0f;
		}
		// Untouched flat sand (almost every cell, every tick) already holds exactly this: write only what changes.
		if ( Tag[id] == tag && Depth[id] == dep ) return;
		Depth[id] = dep;
		Tag[id] = tag;
		PrintMap.Store( g, new Vector4( dep, 0f, 0f, 0f ) );
	}

	/// <summary>How high the swash runs up the beach here, now.</summary>
	public static float Runup( Env e, Vector2 p ) => 0.25f + 0.2f * MathF.Sin( e.Now * 1.1f + p.x * 0.05f + p.y * 0.04f ) + 0.15f * MathF.Sin( e.Now * 0.37f + p.y * 0.02f );

	float At( int ix, int iy )
	{
		var I = new Vector2Int( ix, iy );
		int gx = ix - (int)MathF.Floor( ix / (float)N ) * N, gy = iy - (int)MathF.Floor( iy / (float)N ) * N;
		int k = gy * N + gx;
		return Tag[k] == TileTag( I ) ? Depth[k] : 0f;
	}

	/// <summary>A cheap bilinear read of the prints (inside the parallax and shadow marches).</summary>
	public float PrintsLin( Vector2 w ) => PrintMap.SampleLinear( (w / Cell + 0.5f) / N ).r;

	/// <summary>A smooth (cubic B-spline) read of the prints, from four bilinear fetches: soft, curved walls instead of texel steps.</summary>
	public float Prints( Vector2 w )
	{
		var x = w / Cell + 0.5f;          // in texels, centres at +0.5
		var c = x - 0.5f;
		var i = floor( c );
		var f = c - i;
		var f2 = f * f;
		var f3 = f2 * f;
		var w0 = (1f - f) * (1f - f) * (1f - f) / 6f;
		var w1 = (3f * f3 - 6f * f2 + 4f) / 6f;
		var w2 = (-3f * f3 + 3f * f2 + 3f * f + 1f) / 6f;
		var w3 = f3 / 6f;
		var s0 = w0 + w1;
		var s1 = w2 + w3;
		var p0 = (i - 0.5f + w1 / s0) / N;
		var p1 = (i + 1.5f + w3 / s1) / N;
		float a = PrintMap.SampleLinear( new Vector2( p0.x, p0.y ) ).r, b = PrintMap.SampleLinear( new Vector2( p1.x, p0.y ) ).r;
		float cc = PrintMap.SampleLinear( new Vector2( p0.x, p1.y ) ).r, d = PrintMap.SampleLinear( new Vector2( p1.x, p1.y ) ).r;
		return s0.y * (s0.x * a + s1.x * b) + s1.y * (s0.x * cc + s1.x * d);
	}
}
