/// <summary>Out-of-range array indices: past the end clamps to the last element, a constant one is a compile error.</summary>
public sealed class Overflow : GpuComponent
{
	[State, Size( 4 )] public int[] Small;
	[State] public int After = 7;
	[State] public int Read5;

	protected override void OnFixedUpdate()
	{
		for ( int i = 0; i < 6; i++ ) Small[i] = 100 + i;   // i = 4, 5 land on Small[3], not on After
		int k = 5;
		Read5 = Small[k];
	}
}
