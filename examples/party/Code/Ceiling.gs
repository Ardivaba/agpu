using static Sandbox.Gpu.Glsl;

/// <summary>
/// A part of the building that hangs over a storey's wing: the terrace above it, or a beam under that. While the
/// match plays on the storey underneath it is put away, so the camera looks down into the wing and not onto a roof.
/// </summary>
[Title( "Ceiling" ), Category( "Party" ), Icon( "roofing" ), Order( 13 )]
public sealed class Ceiling : GpuComponent
{
	/// <summary>The storey it hangs over.</summary>
	[Property] public int Over { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Vector3 Size;
	[Local] public float Away;

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		if ( !Started ) { Started = true; Home = Isl.FromSbox( WorldPosition ); Size = WorldScale; }
		bool under = party.Floor == Over && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		Away = mix( Away, under ? 1f : 0f, 1f - exp( -6f * min( Time.Delta, 0.05f ) ) );
		if ( Away > 0.98f ) { WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -600f, 0f ) ); WorldScale = Size * 0.004f; return; }
		WorldPosition = Isl.ToSbox( Home + new Vector3( -9f * Away, 0f, 0f ) );
		WorldScale = Size;
	}
}
