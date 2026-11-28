public sealed class UiParticleProbe : GpuComponent
{
	[State] public int Ticks;
	[State] public int UiFrames;
	[State] public int ValidEmitterTicks;
	[State] public int FixedBursts;
	[State] public int Clicks;
	[State] public float MaximumAlive;

	protected override void OnFixedUpdate()
	{
		Ticks++;
		var emitter = Particles.Emitter( GameObject );
		if ( emitter.IsValid() ) ValidEmitterTicks++;
		MaximumAlive = MathF.Max( MaximumAlive, emitter.Count );
		if ( Ticks == 4 )
		{
			Particles.BurstAt( GameObject, 64, new Vector3( 0f, 0f, 40f ), Vector3.Up );
			FixedBursts++;
		}
	}

	protected override void OnUpdate()
	{
		UiFrames++;
		Ui.Begin();
		Ui.Box( new Rect( 120f, 120f, 480f, 360f ), UiStyle.None with { Background = new Color( 0.1f, 0.8f, 0.2f, 1f ) } );
		if ( Ui.Button( new Rect( 900f, 120f, 600f, 360f ), "BURST" ) )
		{
			Clicks++;
			Particles.BurstAt( GameObject, 32, new Vector3( 0f, 0f, 40f ), Vector3.Up );
		}
		Ui.End();
	}
}

public sealed class StartupParticleProbe : GpuComponent
{
	[State] public int Ticks;
	[State] public float MaximumAlive;
	protected override void OnFixedUpdate()
	{
		Ticks++;
		MaximumAlive = MathF.Max( MaximumAlive, Particles.Emitter( GameObject ).Count );
	}
}
