using static Sandbox.Gpu.Glsl;

/// <summary>Range units for the Ringgate raster overview: m, km, Mm, Gm and Tm.</summary>
public static class RinggateRaster
{
	public static int RangeUnit( float range ) => range >= 1e12f ? 4 : range >= 1e9f ? 3 : range >= 1e6f ? 2 : range >= 1e3f ? 1 : 0;
}
