using static Sandbox.Gpu.Glsl;

/// <summary>
/// Ambient occlusion, Synty style: one screen pass after the scene's lighting darkens every lit pixel by how much of
/// the hemisphere over it is blocked nearby (creases, the ground under props, the inside of the tower), from the thin
/// G-buffer's depth and normal: a few sample points in the hemisphere, each tested against the depth the screen holds
/// there (a point behind the visible surface is blocked), the pattern turned per pixel and per frame so the engine's
/// temporal pass averages it. Multiplies the whole colour (a flat, painted darkening: the palette look), before the
/// lamps add their light (RenderOrder).
/// </summary>
[Title( "Synty ambient occlusion" ), Category( "Synty" ), Icon( "blur_on" ), Order( 60 ), RenderOrder( 90 )]
public sealed class SyntyAmbientOcclusion : GpuComponent
{
	[Property] public bool Active { get; set; } = true;
	/// <summary>How far round a point blockers count (metres).</summary>
	[Property, Range( 0.1f, 4f )] public float Radius { get; set; } = 1.1f;
	/// <summary>How dark a fully blocked point gets (0 none, 1 black).</summary>
	[Property, Range( 0f, 1f )] public float Strength { get; set; } = 0.55f;
	/// <summary>A sample this close behind the visible surface does not count (metres), against self-occlusion on flat faces.</summary>
	[Property, Range( 0f, 0.5f )] public float Bias { get; set; } = 0.06f;
	const int Samples = 8;

	[Draw( After = Stage.Lighting )]
	Color Occlude( in ScreenPixel px )
	{
		if ( !Active ) return px.Color;
		var fx = Scene.First<SyntyEffects>();   // the effects panel's switch (F1)
		if ( fx.IsValid() && fx.AmbientOcclusionOff ) return px.Color;
		float depth = Scene.Color.Depth( px.Uv );
		if ( depth > 1e29f ) return px.Color;
		var albedo = Scene.Albedo.Sample( px.Uv );
		if ( albedo.a < 0.5f ) return px.Color;
		var n = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
		if ( n.Length < 0.5f ) return px.Color;
		n = n.Normal;
		var p = Isl.FromSbox( Scene.Color.WorldPosition( px.Uv ) );
		var cam = Isl.FromSbox( Render.CameraPosition );
		float dist = (p - cam).Length;
		// the radius shrinks with distance so far pixels test a few texels, not half the screen's depth history
		float radius = MathF.Min( Radius, 0.08f + dist * 0.12f );
		// a per-pixel, per-frame turn of the pattern (interleaved gradient noise)
		var pix = px.Uv * Scene.Resolution;
		float noise = fract( 52.9829189f * fract( 0.06711056f * pix.x + 0.00583715f * pix.y ) + Time.Now * 0.613f );
		var t = (MathF.Abs( n.y ) < 0.9f ? Vector3.Cross( n, new Vector3( 0f, 1f, 0f ) ) : Vector3.Cross( n, new Vector3( 1f, 0f, 0f ) )).Normal;
		var b = Vector3.Cross( n, t );
		float blocked = 0f, total = 0f;
		for ( int i = 0; i < Samples; i++ )
		{
			float a = (i + noise) * 2.3999632f;   // the golden angle spreads the samples round the hemisphere
			float u = (i + 0.5f + noise) / Samples;
			float s = MathF.Sqrt( u );                 // cosine-weighted: more samples near the normal
			float r = (0.25f + 0.75f * u) * radius;    // and spread over the radius
			var dir = (t * MathF.Cos( a ) + b * MathF.Sin( a )) * MathF.Sqrt( 1f - s * s ) + n * s;
			var q = p + dir * r;
			var uv = Render.WorldToScreen( Isl.ToSbox( q ) );
			if ( uv.x <= 0f || uv.y <= 0f || uv.x >= 1f || uv.y >= 1f ) continue;
			float seen = Scene.Color.Depth( uv ) * Isl.Inch;   // the surface the screen holds along that pixel's ray
			float mine = (q - cam).Length;
			float behind = mine - seen;                          // the sample sits this far behind the visible surface
			total += 1f;
			if ( behind > Bias ) blocked += smoothstep( 0f, 1f, radius / MathF.Max( behind, 1e-3f ) );   // far blockers (a wall far behind) count less
		}
		if ( total <= 0f ) return px.Color;
		float ao = 1f - Strength * (blocked / total);
		return new Color( px.Color.r * ao, px.Color.g * ao, px.Color.b * ao, px.Color.a );
	}
}
