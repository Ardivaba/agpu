using static Sandbox.Gpu.Glsl;

/// <summary>One deformed, alpha-tested sheet shared by the forward and shadow passes.</summary>
public sealed class Cutout : GpuComponent
{
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture Mask { get; set; } = "mask.png";
	[Property] public bool SolidShadow { get; set; }
	[State] public int Ticks;
	// The whole pixel method is parsed in this compute program too: derivative wrappers must be legal there.
	protected override void OnFixedUpdate() { Ticks++; }

	[Draw( TwoSided = true )]
	VertexOutput Bend( in Vertex v ) => Render.Project( v.Position + new Vector3( 0, 0, v.Uv.x * 18f ), v.Normal );

	[Draw( TwoSided = true )]
	Color Shade( in Surface s )
	{
		// Only the control's shadow is solid; its visible sheet has identical cutouts in all three images.
		if ( Render.IsShadowPass && SolidShadow ) return Color.White;
		if ( Mask.SampleGrad( s.Uv, dFdx( s.Uv ), dFdy( s.Uv ) ).a < 0.5f ) Render.Discard();
		if ( Render.IsShadowPass ) return Color.White;
		return Lighting.Standard( s );
	}
}
