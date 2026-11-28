/// <summary>A constant index outside a component array is a compile error.</summary>
public sealed class IndexError : GpuComponent
{
	[State, Size( 4 )] public int[] Small;

	protected override void OnFixedUpdate()
	{
		Small[4] = 1;
	}
}
