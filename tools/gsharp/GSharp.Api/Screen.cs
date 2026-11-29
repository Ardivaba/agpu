using Sandbox.Gpu;

namespace Sandbox
{
	/// <summary>
	/// The screen the game is shown on: its size, the safe area a phone's notch, rounded corners and home indicator leave
	/// free, how many pixels make a point (DPI), and which way the device is held. The host says it (sgpu.h
	/// sg_view_set_display; the Android and iOS players do, sgpu-player --scale / --safe-area / --orientation simulates
	/// it); a desktop window has scale 1 and no insets. Pixels are the render target's (iResolution), top-left origin.
	/// The UI keeps out of the unsafe parts by itself: <see cref="Ui.Screen"/> is the safe area, <see cref="Ui.FullScreen"/>
	/// the whole screen. GPU code only (not CPU components).
	/// </summary>
	public static class Screen
	{
		/// <summary>Width and height in pixels.</summary>
		[Glsl( "iResolution.xy" )] public static Vector2 Size => default;
		/// <summary>Width / height.</summary>
		[Glsl( "(iResolution.x / max(iResolution.y, 1.0))" )] public static float Aspect => 0;
		/// <summary>The safe area in pixels from the top left (x, y, width, height): the whole screen on a desktop.</summary>
		[Glsl( "vec4(iSafeArea.x, iSafeArea.y, max(iResolution.x - iSafeArea.x - iSafeArea.z, 1.0), max(iResolution.y - iSafeArea.y - iSafeArea.w, 1.0))" )]
		public static Rect SafeArea => default;
		/// <summary>The insets of the safe area in pixels: left, top, right, bottom (x, y, z, w).</summary>
		[Glsl( "iSafeArea" )] public static Vector4 Insets => default;
		/// <summary>Pixels per point: 1 on a plain desktop display, 2-3 on a phone or a Retina display. A thumb is ~44 points.</summary>
		[Glsl( "iScreenScale" )] public static float Scale => 0;
		/// <summary>0 unknown, 1 portrait, 2 landscape (home indicator on the right), 3 portrait upside down, 4 landscape right.</summary>
		[Glsl( "iOrientation" )] public static int Orientation => 0;
		/// <summary>Taller than wide (held upright).</summary>
		[Glsl( "(iResolution.y > iResolution.x)" )] public static bool IsPortrait => false;
	}
}
