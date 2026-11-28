using static Sandbox.Gpu.Glsl;

/// <summary>Backlit Synty signage retains its original coloured artwork at night.</summary>
[Title( "Palm casino sign" ), Category( "Palm Island" )]
public sealed class PalmSign : GpuComponent
{
	[Property] public float Power { get; set; } = .8f;
	[Draw]
	Color Shade( in Surface s )
	{
		if ( Render.IsDepthPass ) return Color.White;
		var lit = Lighting.Standard( s );
		return new Color( lit.Rgb + s.Albedo * Power * PalmNight.Amount(), lit.a );
	}
}
