using static Sandbox.Gpu.Glsl;

/// <summary>A measured sitting position on an existing Synty furnishing. Offsets are scaled model metres.</summary>
[Title( "Palm casino seat" ), Category( "Palm Island" ), Order( 18 )]
public sealed class PalmCasinoStation : GpuComponent
{
	/// <summary>0 ordinary seat, 1 slot machine, 2 blackjack.</summary>
	[Property] public int Kind { get; set; }
	[Property] public Vector3 EyeLocal { get; set; }
	[Property] public Vector3 FrontLocal { get; set; } = new Vector3( 0f, 0f, 1f );
	[Property] public float Reach { get; set; } = 1.65f;
	public Vector3 Eye() => Isl.FromSbox( WorldPosition + WorldRotation * Isl.ToSbox( EyeLocal ) );
	public Vector3 Front() => Isl.DirFromSbox( WorldRotation * Isl.DirToSbox( FrontLocal ) ).Normal;
}
