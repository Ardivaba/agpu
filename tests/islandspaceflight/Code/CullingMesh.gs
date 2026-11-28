/// <summary>A visible custom mesh whose authored and rendered bounds are deliberately far apart.</summary>
public sealed class CullingMesh : GpuComponent
{
	[Property] public bool Curved { get; set; } = true;
	[Property] public float Radius { get; set; } = 300f;
	[Property] public bool Rebased { get; set; }
	protected override void OnFixedUpdate() { GameObject.CurvedBounds = Curved; }
	protected override void OnUpdate() { Camera.CurvatureRadius = (Rebased ? PlanetSpace.Radius() : Radius) / Isl.Inch; }
	[Draw( TwoSided = true )]
	VertexOutput Project( in Vertex vertex )
	{
		var p = Isl.FromSbox( vertex.Position );
		p = Rebased ? PlanetSpace.ToWorld( p ) : PlanetSpace.ToWorldAt( p, Render.Unrolled ? 0f : Radius );
		return Render.Project( Isl.ToSbox( p ), vertex.Normal );
	}
	[Draw( TwoSided = true )]
	Color Paint( in Surface surface ) => new Color( 3f, 0.1f, 0.04f, 1f );
}
