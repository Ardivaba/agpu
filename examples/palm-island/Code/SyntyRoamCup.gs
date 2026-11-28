using static Sandbox.Gpu.Glsl;

/// <summary>
/// The cup of somebody who roams (SyntyRoamer with this Person): where they have it, it is (on the counter, in their
/// hand and tipped as they drink, where they left it), turned as it stood.
/// </summary>
[Title( "Synty roamer's cup" ), Category( "Synty" ), Icon( "coffee" ), Order( 33 )]
public sealed class SyntyRoamCup : GpuComponent
{
	[Property] public int Person { get; set; } = 0;
	[State] public Rotation Stood;
	[State] public int Begun;

	protected override void OnUpdate()
	{
		if ( Begun == 0 ) { Begun = 1; Stood = WorldRotation; }
		foreach ( var roamer in Scene.All<SyntyRoamer>() )
		{
			if ( roamer.Person != Person || roamer.Begun == 0 ) continue;
			WorldPosition = Isl.ToSbox( PlanetSpace.ToWorld( roamer.CupAt ) );
			WorldRotation = Stood * Rotation.FromAxis( Isl.DirToSbox( new Vector3( 1f, 0f, 0f ) ), roamer.CupTip );
		}
	}
}
