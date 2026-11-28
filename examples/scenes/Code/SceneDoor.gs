/// <summary>Space loads the project's other scene.</summary>
public sealed class SceneDoor : GpuComponent
{
	protected override void OnFixedUpdate()
	{
		if ( Input.Pressed( "Jump" ) )
		{
			if ( Scene.Index == 0 ) Scene.Load( "blue" );
			else Scene.Load( "red" );
		}
	}
}
