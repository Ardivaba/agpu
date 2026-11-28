using static Sandbox.Gpu.Glsl;

// Compare every pixel after both real Grass instances have executed their frame kernels.
// One uses the scrolling cache; the other independently marches its whole field each frame.
[Order( 50 )]
public sealed class VisibilityAudit : GpuComponent
{
	[State] public int Frames;
	[State] public int Mismatches;

	[Kernel( Threads = 512 * 512, Local = 64, Stage = KernelStage.Frame )]
	void Compare( uint id )
	{
		var px = new Vector2Int( (int)(id % 512), (int)(id / 512) );
		var first = Scene.First<Grass>();
		var expected = first.SunVis.Load( px );
		int index = 0;
		foreach ( var grass in Scene.All<Grass>() )
		{
			if ( index > 0 )
			{
				var actual = grass.SunVis.Load( px );
				if ( expected.r != actual.r || expected.g != actual.g ) Atomic.Add( ref Mismatches, 1 );
			}
			index++;
		}
		if ( id == 0 ) Frames++;
	}
}
