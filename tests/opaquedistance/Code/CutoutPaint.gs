public sealed class CutoutPaint : GpuComponent
{
	[Property] public bool Cutout { get; set; } = true;
	[Draw( TwoSided = true )]
	Color Paint( in Surface surface )
	{
		var local = WorldRotation.Inverse * (surface.Position - WorldPosition);
		var p = new Vector3( -local.y, local.z, -local.x ) * 0.0254f;
		if ( Cutout && MathF.Abs( p.x ) < 0.18f && MathF.Abs( p.y ) < 0.18f ) Render.Discard();
		return new Color( 4f, 0.5f, 0.25f, 1f );
	}
}
