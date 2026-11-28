using static Sandbox.Gpu.Glsl;

/// <summary>
/// Something that is heard where it stands, all the time and quietly: a loop of project.json's sounds (SyntySounds: a
/// set made as a loop by tools/make-sounds.mjs) kept playing At on a voice of its own. An aquarium's pump and bubbles.
/// </summary>
[Title( "Synty hum" ), Category( "Synty" ), Icon( "graphic_eq" ), Order( 33 )]
public sealed class SyntyHum : GpuComponent
{
	[Property] public Vector3 At { get; set; }
	[Property] public int Loop { get; set; } = SyntySounds.Aquarium;
	[Property] public int Voice { get; set; } = 49;
	[Property] public float Volume { get; set; } = 0.22f;
	[Property] public float Tone { get; set; } = 1f;
	[Property] public float Carries { get; set; } = 9f;

	protected override void OnFixedUpdate()
	{
		Sound.Loop( Voice, Loop, Isl.ToSbox( PlanetSpace.ToWorld( At ) ), Volume, Tone, Carries / Isl.Inch );
	}
}
