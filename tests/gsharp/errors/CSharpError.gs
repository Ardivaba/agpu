public sealed class CSharpError : GpuComponent
{
	protected override void OnUpdate()
	{
		WorldPosition += Vector3.Up * notDeclared;
	}
}
