/// <summary>A vertex hook that lifts its mesh by 1 m, traced deformed ([Draw( Trace = true )]): the ray scene must see the lifted box.</summary>
public sealed class Bender : GpuComponent
{
	[Draw( Trace = true )]
	VertexOutput Lift( in Vertex v ) => Render.Project( v.Position + new Vector3( 0, 0, 39.37008f ) );
}
