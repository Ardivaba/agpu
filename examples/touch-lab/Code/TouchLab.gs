using static Sandbox.Gpu.Glsl;

/// <summary>
/// Draws what the engine knows about fingers, gestures and device motion (docs/touch.md): each finger as a ring with a
/// line back to where it began, the last tap, swipe and long press, a grid that a pinch zooms and turns and a pan moves,
/// the tilt as a spirit level, the on-screen stick's value, and a keyboard request on a double tap.
/// </summary>
[Title( "Touch Lab" ), Category( "Touch" ), Icon( "touch_app" )]
public sealed class TouchLab : GpuComponent
{
	[State] public float Zoom;
	[State] public float Spin;
	[State] public Vector2 Offset;
	[State] public int Taps;
	[State] public int DoubleTaps;
	[State] public int Swipes;
	[State] public int LongPresses;
	[State] public Vector2 TapAt;
	[State] public float TapAge;
	[State] public Vector2 SwipeDir;
	[State] public float SwipeSpeed;
	[State] public float SwipeAge;
	[State] public Vector2 PressAt;
	[State] public float PressAge;
	[State] public int Keyboard;
	[State] public int Typed;
	[State] public int Started;

	// render pixels (bottom-left origin) -> UI units (top-left origin)
	Vector2 ToUi( Vector2 p, float k ) => new Vector2( p.x * k, (iResolution.y - p.y) * k );

	protected override void OnUpdate()
	{
		if ( Started == 0 ) { Zoom = 1; TapAge = 99; SwipeAge = 99; PressAge = 99; Started = 1; }
		var pinch = Input.Pinch;
		if ( pinch.Active ) { Zoom = MathF.Min( MathF.Max( Zoom * pinch.Delta, 0.25f ), 6f ); Spin += pinch.Rotation; }
		var pan = Input.Pan;
		if ( pan.Active ) Offset += pan.Delta;
		var tap = Input.Tap;
		if ( tap.Happened )
		{
			if ( tap.Count == 2 ) { DoubleTaps += 1; Keyboard = 1 - Keyboard; }
			else Taps += 1;
			TapAt = tap.Position; TapAge = 0;
		}
		var swipe = Input.Swipe;
		if ( swipe.Happened ) { Swipes += 1; SwipeDir = swipe.Direction; SwipeSpeed = swipe.Speed; SwipeAge = 0; }
		var press = Input.LongPress;
		if ( press.Happened ) { LongPresses += 1; PressAt = press.Position; PressAge = 0; }
		if ( Input.TypedChar != 0 ) Typed = Input.TypedChar;
		TapAge += Time.Delta; SwipeAge += Time.Delta; PressAge += Time.Delta;
		Input.ShowKeyboard( Keyboard != 0 );
		Input.SetTouchControl( TouchControl.Buttons, !pinch.Active );   // the on-screen buttons step aside during a pinch

		Ui.Begin();
		Rect screen = Ui.Screen;
		float k = screen.Height / MathF.Max( iResolution.y, 1f );
		Vector2 centre = new Vector2( screen.Width * 0.5f, screen.Height * 0.5f ) + new Vector2( Offset.x, -Offset.y ) * k;

		// the grid: pinch zooms and turns it, pan moves it
		float step = 90f * Zoom;
		float c = MathF.Cos( Spin * 0.0174533f ), s = MathF.Sin( Spin * 0.0174533f );
		for ( int i = -6; i <= 6; i++ )
		{
			for ( int j = -6; j <= 6; j++ )
			{
				Vector2 q = new Vector2( i * step, j * step );
				Vector2 r = new Vector2( q.x * c - q.y * s, q.x * s + q.y * c );
				Vector2 p = centre + new Vector2( r.x, -r.y );
				bool axis = i == 0 || j == 0;
				Ui.Fill( new Rect( p.x - 3, p.y - 3, 6, 6 ), axis ? Ui.Hex( "#5fb3ff" ) : Ui.Hex( "#3a4252" ), 3 );
			}
		}

		// fingers
		var touches = Input.Touches;
		int n = touches.Count;
		for ( int i = 0; i < n; i++ )
		{
			var t = touches.Get( i );
			Vector2 p = ToUi( t.Position, k );
			Vector2 a = ToUi( t.StartPosition, k );
			for ( int d = 1; d < 12; d++ )
			{
				Vector2 m = a + (p - a) * (d / 12f);
				Ui.Fill( new Rect( m.x - 2, m.y - 2, 4, 4 ), Ui.Hex( "#ffffff80" ), 2 );
			}
			Ui.Fill( new Rect( a.x - 6, a.y - 6, 12, 12 ), Ui.Hex( "#ffffffa0" ), 6 );
			float r = 46f + t.Pressure * 6f;
			Ui.Outline( new Rect( p.x - r, p.y - r, r * 2, r * 2 ), t.Down ? Ui.Hex( "#ffb347" ) : Ui.Hex( "#ff5050" ), 4, r );
			Ui.Text( new Rect( p.x - 60, p.y - r - 34, 120, 28 ), $"#{t.Id} {t.Time:F1}s" );
		}

		// the last tap (a ripple), long press (a square), swipe (an arrow of dots)
		if ( TapAge < 0.6f )
		{
			Vector2 p = ToUi( TapAt, k );
			float r = 20f + TapAge * 160f;
			Ui.Outline( new Rect( p.x - r, p.y - r, r * 2, r * 2 ), Ui.Hex( "#7CFC9A" ), 3, r );
		}
		if ( PressAge < 1.0f )
		{
			Vector2 p = ToUi( PressAt, k );
			Ui.Outline( new Rect( p.x - 40, p.y - 40, 80, 80 ), Ui.Hex( "#c792ea" ), 4, 8 );
		}
		if ( SwipeAge < 1.0f )
		{
			for ( int d = 0; d < 10; d++ )
			{
				Vector2 p = new Vector2( screen.Width * 0.5f, screen.Height * 0.5f ) + new Vector2( SwipeDir.x, -SwipeDir.y ) * (d * 22f);
				float sz = 6f + d * 1.5f;
				Ui.Fill( new Rect( p.x - sz, p.y - sz, sz * 2, sz * 2 ), Ui.Hex( "#7CFC9A" ), sz );
			}
		}

		// the spirit level: the bubble runs uphill
		Vector3 tilt = Input.Tilt;
		Rect level = new Rect( screen.Width - 230, 30, 200, 200 );
		Ui.Outline( level, Ui.Hex( "#ffffff60" ), 2, 100 );
		Vector2 bubble = new Vector2( level.Left + 100 - tilt.x * 90f, level.Top + 100 - tilt.y * 90f );
		Ui.Fill( new Rect( bubble.x - 18, bubble.y - 18, 36, 36 ), Input.HasMotion ? Ui.Hex( "#7CFC9A" ) : Ui.Hex( "#555555" ), 18 );

		// readouts
		Ui.BeginColumn( new Rect( 110, 200, MathF.Max( screen.Width - 140, 300 ), 420 ), 4 );
		Ui.Text( Ui.Next( 40 ), "Touch Lab", UiStyle.Text with { FontSize = 36, FontColor = Ui.Hex( "#ffd27a" ) } );
		Ui.Text( Ui.Next( 26 ), $"fingers {n}   taps {Taps}   double {DoubleTaps}" );
		Ui.Text( Ui.Next( 26 ), $"swipes {Swipes}   long {LongPresses}" );
		Ui.Text( Ui.Next( 26 ), $"pinch {Zoom:F2}x  {Spin:F0} deg" );
		Ui.Text( Ui.Next( 26 ), $"pan {Offset.x:F0}, {Offset.y:F0}" );
		Ui.Text( Ui.Next( 26 ), $"swipe {SwipeDir.x:F2}, {SwipeDir.y:F2}  {SwipeSpeed:F0} px/s" );
		Ui.Text( Ui.Next( 26 ), $"tilt {tilt.x:F2} {tilt.y:F2} {tilt.z:F2}" );
		Ui.Text( Ui.Next( 26 ), $"stick {Input.Stick.x:F2}, {Input.Stick.y:F2}   K {(Players.Input( Players.Local ).KeyDown( 75 ) ? 1 : 0)}" );
		Ui.Text( Ui.Next( 26 ), $"touch screen {(Input.HasTouchScreen ? 1 : 0)}   keyboard {(Input.KeyboardVisible ? 1 : 0)}" );
		Ui.Text( Ui.Next( 26 ), $"typed {Typed}" );
		Ui.EndLayout();
		Ui.End();
	}
}
