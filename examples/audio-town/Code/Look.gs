using static Sandbox.Gpu.Glsl;

/// <summary>
/// The town's indirect light (graphics, owned by assets). The engine lights every surface with the sun (shadowed),
/// the lamps and one flat ambient colour, the same in a cellar as in the meadow: that is what made the town flat. The
/// scene's own ambient is set near zero and this pass, after the scene's lighting, adds the light that comes from
/// everywhere else:
///  - outdoors, sky light from above (blue) and the sunlit ground's bounce from below (warm), by the surface normal;
///  - inside a room (the places of Places.gs that are not outdoors, with a soft edge so doorways blend), a dim warm
///    fill: the light that came in through the windows and off the lamps, bounced about the room;
///  - both darkened by screen-space ambient occlusion (the thin G-buffer's depth and normals: creases, under
///    furniture, the ground round every prop), which also darkens the direct light a little (contact shadows).
/// Everything in s&box space (inches, +z up), as the G-buffer gives it.
/// </summary>
[Title( "Town look" ), Category( "Graphics" ), Icon( "wb_sunny" )]
public sealed class Look : GpuComponent
{
	[Property] public bool Active { get; set; } = true;
	/// <summary>Sky light on a surface facing straight up (linear radiance).</summary>
	[Property] public Color Sky { get; set; } = new Color( 0.20f, 0.27f, 0.40f );
	/// <summary>Bounce from the sunlit ground on a surface facing straight down.</summary>
	[Property] public Color Ground { get; set; } = new Color( 0.20f, 0.14f, 0.08f );
	/// <summary>The bounced fill inside rooms.</summary>
	[Property] public Color Indoor { get; set; } = new Color( 0.075f, 0.062f, 0.05f );
	/// <summary>How far round a point blockers count (inches).</summary>
	[Property, Range( 4f, 120f )] public float AoRadius { get; set; } = 40f;
	/// <summary>How dark a fully blocked point's indirect light gets (0 none, 1 black).</summary>
	[Property, Range( 0f, 1f )] public float AoStrength { get; set; } = 0.85f;
	/// <summary>How much of that darkening the direct light gets as well (contact shadows).</summary>
	[Property, Range( 0f, 1f )] public float AoDirect { get; set; } = 0.3f;
	/// <summary>Soft edge of a room's box (inches): a doorway blends over this distance.</summary>
	[Property, Range( 1f, 100f )] public float RoomEdge { get; set; } = 30f;
	const int Samples = 8;

	/// <summary>How far inside an indoor place a point is: 1 well inside, 0 outdoors.</summary>
	static float Inside( Vector3 p, float edge )
	{
		float best = 0f;
		for ( int i = 0; i < Loop.Rolled( Places.Boxes ); i++ )
		{
			if ( Places.Outdoor[Places.BoxRoom[i]] != 0 ) continue;
			float dx = MathF.Max( MathF.Max( Places.BoxMin[i * 3] - p.x, p.x - Places.BoxMax[i * 3] ), 0f );
			float dy = MathF.Max( MathF.Max( Places.BoxMin[i * 3 + 1] - p.y, p.y - Places.BoxMax[i * 3 + 1] ), 0f );
			float dz = MathF.Max( MathF.Max( Places.BoxMin[i * 3 + 2] - p.z, p.z - Places.BoxMax[i * 3 + 2] ), 0f );
			float d = MathF.Sqrt( dx * dx + dy * dy + dz * dz );
			best = MathF.Max( best, 1f - smoothstep( 0f, edge, d ) );
		}
		return best;
	}

	[Draw( After = Stage.Lighting )]
	Color Indirect( in ScreenPixel px )
	{
		if ( !Active ) return px.Color;
		if ( px.Depth > 1e29f ) return px.Color;
		var uv0 = px.Uv;
		var albedo = Scene.Albedo.Sample( uv0 );
		if ( albedo.a < 0.5f ) return px.Color;
		var n = Scene.Normal.Sample( uv0 );
		if ( n.Length < 0.5f ) return px.Color;
		n = n.Normal;
		var p = px.WorldPosition;
		var cam = Render.CameraPosition;
		float dist = (p - cam).Length;

		// screen-space ambient occlusion: cosine-weighted points in the hemisphere, each tested against the depth
		// the screen holds along its pixel; the pattern turns per pixel and per frame for the temporal pass
		float radius = MathF.Min( AoRadius, 3f + dist * 0.12f );
		var pix = px.Pixel;
		float noise = fract( 52.9829189f * fract( 0.06711056f * pix.x + 0.00583715f * pix.y ) + Time.Now * 0.613f );
		var t = (MathF.Abs( n.z ) < 0.9f ? Vector3.Cross( n, new Vector3( 0f, 0f, 1f ) ) : Vector3.Cross( n, new Vector3( 1f, 0f, 0f ) )).Normal;
		var b = Vector3.Cross( n, t );
		float blocked = 0f, total = 0f;
		for ( int i = 0; i < Samples; i++ )
		{
			float a = (i + noise) * 2.3999632f;
			float u = (i + 0.5f + noise) / Samples;
			float s = MathF.Sqrt( u );
			float r = (0.2f + 0.8f * u * u) * radius;
			var dir = (t * MathF.Cos( a ) + b * MathF.Sin( a )) * MathF.Sqrt( 1f - s * s ) + n * s;
			var q = p + n * 1.5f + dir * r;
			var uv = Render.WorldToScreen( q );
			if ( uv.x <= 0f || uv.y <= 0f || uv.x >= 1f || uv.y >= 1f ) continue;
			float seen = Scene.Color.Depth( uv );
			float behind = (q - cam).Length - seen;
			total += 1f;
			if ( behind > 2f ) blocked += smoothstep( 0f, 1f, radius * 1.5f / MathF.Max( behind, 1e-3f ) );
		}
		float occ = total > 0f ? blocked / total : 0f;
		float ao = 1f - AoStrength * occ;

		// indirect light: sky above, ground bounce below; a warm dim fill inside rooms
		float up = n.z * 0.5f + 0.5f;
		var outdoor = Sky.Rgb * (0.35f + 0.65f * up) + Ground.Rgb * (1f - up);
		float inside = Inside( p, RoomEdge );
		var fill = outdoor * (1f - inside) + Indoor.Rgb * inside;
		float metal = Scene.Metalness.Sample( uv0 );
		var add = albedo.Rgb * (1f - metal) * fill * ao + fill * (metal * 0.25f * ao);
		float direct = 1f - AoDirect * occ;
		return new Color( px.Color.r * direct + add.x, px.Color.g * direct + add.y, px.Color.b * direct + add.z, px.Color.a );
	}
}
