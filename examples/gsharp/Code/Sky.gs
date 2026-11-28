/// <summary>Sky and floor for rays sent on by black holes and wormholes (continuation rays see no meshes).</summary>
[Title( "Continuation Sky" ), Category( "GPU# Example" ), Icon( "wb_twilight" ), Order( 100 )]
public sealed class Sky : GpuComponent
{
	[Property, Range( 0, 4 )] public float Brightness { get; set; } = 1;
	[Property, Group( "Floor" ), Range( 0, 10000 )] public float FloorSize { get; set; } = 0;
	[Property, Group( "Floor" )] public Color FloorColor { get; set; } = new Color( 0.32f, 0.34f, 0.38f );
	[Property, Group( "Floor" )] public Color Ambient { get; set; } = new Color( 0.18f, 0.2f, 0.26f );

	[Draw]
	bool Background( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( Render.RayLevel == 0 || hitT < 1e29f ) return false;

		var t = Intersect.Plane( ray.Position, ray.Forward, WorldPosition, Vector3.Up );
		var floor = ray.Project( t ) - WorldPosition;
		if ( t > 0f && MathF.Abs( floor.x ) < FloorSize && MathF.Abs( floor.y ) < FloorSize )
		{
			var sun = Render.SunColor * MathF.Max( Render.SunDirection.z, 0f ) / MathF.PI;
			color = FloorColor.Rgb * (sun + Ambient.Rgb);
			hitT = t;
			return true;
		}

		color = Render.Background( ray.Forward ) * Brightness;
		return true;
	}
}
