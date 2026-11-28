using static Sandbox.Gpu.Glsl;

/// <summary>
/// The wad of notes a workstation's batch is (SyntyCounter with this Station): where the counting has it, it is,
/// turned as the hand that holds it or as it was laid, its far edge tipped down into the machine's hopper; between
/// batches it is not to be seen. A wad lies along its own z.
/// </summary>
[Title( "Synty wad" ), Category( "Synty" ), Icon( "payments" ), Order( 35 )]
public sealed class SyntyWad : GpuComponent
{
	[Property] public int Station { get; set; }

	protected override void OnUpdate()
	{
		bool shown = false;
		foreach ( var work in Scene.All<SyntyCounter>() )
		{
			if ( work.Station != Station || work.WadOut == 0 ) continue;
			shown = true;
			WorldPosition = Isl.ToSbox( PlanetSpace.ToWorld( work.WadAt ) );
			WorldRotation = Rotation.FromAxis( Isl.DirToSbox( new Vector3( 0f, 1f, 0f ) ), work.Yaw + work.WadTurn ) * Rotation.FromAxis( Isl.DirToSbox( new Vector3( 0f, 0f, 1f ) ), work.WadTilt );
		}
		GameObject.Visible = shown;
	}
}
