/// <summary>
/// The draw gate: screen and traced passes of types whose instances don't draw (ShouldDraw false, or disabled) are
/// skipped on the GPU. RedTint is asleep, GreenTint and BlueTint draw: the image has no red (the gated chain of
/// screen passes keeps the right image through skipped passes).
/// </summary>
[Order( 1 )]
public sealed class RedTint : GpuComponent
{
	protected override bool ShouldDraw() => false;

	[Draw( After = Stage.Lighting )]
	Color Tint( in ScreenPixel px ) => px.Color + new Color( 0.6f, 0, 0, 0 );
}

[Order( 2 )]
public sealed class GreenTint : GpuComponent
{
	[Property] public bool Awake { get; set; } = true;
	protected override bool ShouldDraw() => Awake;

	[Draw( After = Stage.Lighting )]
	Color Tint( in ScreenPixel px ) => px.Color + new Color( 0, 0.5f, 0, 0 );
}

[Order( 3 )]
public sealed class BlueTint : GpuComponent
{
	[Draw( After = Stage.Lighting )]
	Color Tint( in ScreenPixel px ) => px.Color + new Color( 0, 0, 0.4f, 0 );
}

/// <summary>Two traced types: the first always draws its pass; the second is asleep, its big magenta ball isn't drawn.</summary>
[Order( -2 )]
public sealed class BallOn : GpuComponent
{
	[Draw]
	bool Ball( in Ray ray, ref float hitT, ref Vector3 color )
	{
		var h = Intersect.Sphere( ray.Position, ray.Forward, WorldPosition, 8 );
		if ( !h.Hit || h.Near <= 0 || h.Near >= hitT ) return false;
		hitT = h.Near;
		color = new Vector3( 4, 4, 0 );
		return true;
	}
}

[Order( -1 )]
public sealed class BallOff : GpuComponent
{
	protected override bool ShouldDraw() => false;

	[Draw]
	bool Ball( in Ray ray, ref float hitT, ref Vector3 color )
	{
		var h = Intersect.Sphere( ray.Position, ray.Forward, WorldPosition, 60 );
		if ( !h.Hit || h.Near <= 0 || h.Near >= hitT ) return false;
		hitT = h.Near;
		color = new Vector3( 4, 0, 4 );
		return true;
	}
}
