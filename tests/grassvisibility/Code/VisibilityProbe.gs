using static Sandbox.Gpu.Glsl;

[Order( -5 )]
public sealed class VisibilityProbe : GpuComponent
{
	[State] public float BeforeCloudChange;
	[State] public float AfterCloudChange;
	[State] public int Samples;

	protected override void OnFixedUpdate()
	{
		if ( Time.Tick == 53 ) BeforeCloudChange = MeanVisibility();
		if ( Time.Tick == 56 ) AfterCloudChange = MeanVisibility();
		Samples++;
	}
	float MeanVisibility()
	{
		var grass = Scene.First<Grass>();
		float sum = 0f;
		for ( int i = 0; i < 16; i++ )
		{
			var sample = grass.SunVis.SampleLinear( (new Vector2( i % 4, i / 4 ) + 0.5f) / 4f );
			sum += sample.r;
		}
		return sum / 16f;
	}
	protected override void OnUpdate()
	{
		float x = 18f + (Time.Tick >= 12 ? 0.2f : 0f) + (Time.Tick >= 16 ? 1.5f : 0f)
			- (Time.Tick >= 40 ? 3f : 0f) + (Time.Tick >= 52 ? 1.5f : 0f);
		float z = 36f + (Time.Tick >= 44 ? 1.5f : 0f) - (Time.Tick >= 48 ? 3f : 0f) + (Time.Tick >= 52 ? 1.5f : 0f);
		if ( Time.Tick >= 56 && Time.Tick < 60 ) { x += 111f; z -= 111f; }
		Camera.Main.WorldPosition = Isl.ToSbox( new Vector3( x, 11.85f, z ) );
		Camera.Main.WorldRotation = Rotation.LookAt( Isl.DirToSbox( Time.Tick >= 8 ? new Vector3( 0.2f, -0.1f, -1f ) : new Vector3( 0f, 0f, -1f ) ) );
	}
	[Draw( After = Stage.Lighting )]
	Color ShowMap( in ScreenPixel px )
	{
		var grass = Scene.First<Grass>();
		float shadow = grass.SunVis.SampleLinear( px.Pixel / iResolution.xy ).r;
		return new Color( shadow, shadow, shadow, 1f );
	}
}
