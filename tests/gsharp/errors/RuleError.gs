public sealed class RuleError : GpuComponent
{
	[Property] public float Speed { get; set; } = 1;
	[Property] public RuleError Other { get; set; }

	protected override void OnUpdate()
	{
		float a = Speed;
		while ( a < 10 ) a += 1;
		Other.Speed = a;
	}
}
