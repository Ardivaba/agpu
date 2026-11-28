/// <summary>
/// A world-space panel (s&amp;box's WorldPanel, on the GPU): the same widgets drawn on a surface in the scene, turned
/// towards the camera. Click its button through the world with the mouse.
/// </summary>
[Title( "Kiosk" ), Category( "UI Kit" ), Icon( "touch_app" )]
public sealed class Kiosk : GpuComponent
{
	[Local] public int Presses;
	[Local] public float Charge;

	protected override void OnUpdate()
	{
		var face = Camera.Main.WorldPosition - WorldPosition;
		var rotation = Rotation.LookAt( face.WithZ( 0 ) );
		Ui.BeginWorld( WorldPosition, rotation, new Vector2( 520, 360 ), 0.1f );
		var all = Ui.Screen;
		Ui.Box( all, UiStyle.Panel with { BorderRadius = 24, GradientTo = Ui.Hex( "#1b2a4a" ), Background = Ui.Hex( "#0d1424" ) } );
		var inner = all.Shrink( 28 );
		Ui.Text( inner.TakeTop( 56 ), "KIOSK", UiStyle.Text with { Font = Ui.Font( "fonts/Poppins-Bold.ttf" ), FontSize = 44, FontColor = Ui.Hex( "#7fb2ff" ) } );
		Ui.Text( inner.SkipTop( 60 ).TakeTop( 40 ), $"Pressed {Presses} times", UiStyle.Text with { FontSize = 30 } );
		Charge = MathF.Max( Charge - Time.Delta * 0.35f, 0 );
		Ui.ProgressBar( inner.SkipTop( 112 ).TakeTop( 18 ), Charge );
		if ( Ui.Button( inner.TakeBottom( 84 ).Shrink( 40, 6, 40, 6 ), "PRESS ME", UiStyle.Button with { FontSize = 34 } ) )
		{
			Presses++;
			Charge = 1;
		}
		Ui.End();
	}
}
