using Sandbox.Gpu;

namespace Sandbox
{
	/// <summary>A rectangle in UI units: x, y (top left), width, height (GLSL vec4). Like s&amp;box's Rect.</summary>
	[GlslType( "vec4" )]
	public struct Rect
	{
		[Glsl( "vec4({0}, {1}, {2}, {3})" )] public Rect( float x, float y, float width, float height ) { }
		[Glsl( "vec4({0}, {1})" )] public Rect( Vector2 position, Vector2 size ) { }

		[Glsl( "{this}.x", Lvalue = true )] public float Left;
		[Glsl( "{this}.y", Lvalue = true )] public float Top;
		[Glsl( "{this}.z", Lvalue = true )] public float Width;
		[Glsl( "{this}.w", Lvalue = true )] public float Height;
		[Glsl( "{this}.xy", Lvalue = true )] public Vector2 Position;
		[Glsl( "{this}.zw", Lvalue = true )] public Vector2 Size;
		[Glsl( "({this}.x + {this}.z)" )] public float Right => 0;
		[Glsl( "({this}.y + {this}.w)" )] public float Bottom => 0;
		[Glsl( "sgRectCenter({this})" )] public Vector2 Center => default;

		[Glsl( "sgRectContains({this}, {0})" )] public bool IsInside( Vector2 point ) => false;
		/// <summary>Smaller by the same amount on every side (padding).</summary>
		[Glsl( "sgRectShrink({this}, {0})" )] public Rect Shrink( float all ) => default;
		[Glsl( "sgRectShrink({this}, {0}, {1}, {2}, {3})" )] public Rect Shrink( float left, float top, float right, float bottom ) => default;
		[Glsl( "sgRectGrow({this}, {0})" )] public Rect Grow( float all ) => default;
		/// <summary>The left / right / top / bottom slice of the given size.</summary>
		[Glsl( "sgRectTakeLeft({this}, {0})" )] public Rect TakeLeft( float width ) => default;
		[Glsl( "sgRectTakeRight({this}, {0})" )] public Rect TakeRight( float width ) => default;
		[Glsl( "sgRectTakeTop({this}, {0})" )] public Rect TakeTop( float height ) => default;
		[Glsl( "sgRectTakeBottom({this}, {0})" )] public Rect TakeBottom( float height ) => default;
		/// <summary>What is left after cutting a slice off the left / right / top / bottom.</summary>
		[Glsl( "sgRectSkipLeft({this}, {0})" )] public Rect SkipLeft( float width ) => default;
		[Glsl( "sgRectSkipRight({this}, {0})" )] public Rect SkipRight( float width ) => default;
		[Glsl( "sgRectSkipTop({this}, {0})" )] public Rect SkipTop( float height ) => default;
		[Glsl( "sgRectSkipBottom({this}, {0})" )] public Rect SkipBottom( float height ) => default;
		/// <summary>Cell <paramref name="index"/> of <paramref name="count"/> equal columns (side by side) / rows (stacked).</summary>
		[Glsl( "sgRectColumn({this}, {0}, {1}, {2})" )] public Rect Column( int index, int count, float gap = 0 ) => default;
		[Glsl( "sgRectRow({this}, {0}, {1}, {2})" )] public Rect Row( int index, int count, float gap = 0 ) => default;
		/// <summary>A column from x (relative to the left edge) of the given width, full height (table cells).</summary>
		[Glsl( "sgRectSpan({this}, {0}, {1})" )] public Rect Span( float x, float width ) => default;
		/// <summary>
		/// A rect of <paramref name="size"/> placed inside this one: <paramref name="anchor"/> (0..1 per axis) is both the
		/// point of this rect and the pivot of the placed one ((0, 0) top left, (0.5, 0.5) centred, (1, 0) top right),
		/// moved by <paramref name="offset"/>.
		/// </summary>
		[Glsl( "sgRectAnchor({this}, {0}, {1}, {2})" )] public Rect Place( Vector2 anchor, Vector2 size, Vector2 offset ) => default;
		[Glsl( "sgRectAnchor({this}, {0}, {1}, vec2(0.0))" )] public Rect Place( Vector2 anchor, Vector2 size ) => default;
	}
}

namespace Sandbox.Gpu
{
	/// <summary>Text alignment flags (combine one horizontal, one vertical, and Wrap).</summary>
	public enum TextAlign
	{
		Left = 0, Center = 1, Right = 2,
		Top = 0, Middle = 4, Bottom = 8,
		/// <summary>Break lines at spaces to fit the width.</summary>
		Wrap = 16,
		TopLeft = 0, TopCenter = 1, TopRight = 2,
		MiddleLeft = 4, MiddleCenter = 5, MiddleRight = 6,
		BottomLeft = 8, BottomCenter = 9, BottomRight = 10,
	}

	/// <summary>
	/// How a box and its text look (GLSL SgUiStyle). Colours are display (sRGB) colours, as in s&amp;box's UI. Start from a
	/// preset and change what you need: <c>UiStyle.Panel with { Radius = 4, Background = Color.Black.WithAlpha( 0.5f ) }</c>.
	/// </summary>
	[GlslType( "SgUiStyle" )]
	public struct UiStyle
	{
		[Glsl( "{this}.bg", Lvalue = true )] public Color Background;
		/// <summary>With a non-zero alpha: the background is a vertical gradient from Background (top) to this.</summary>
		[Glsl( "{this}.bg2", Lvalue = true )] public Color GradientTo;
		[Glsl( "{this}.border", Lvalue = true )] public Color BorderColor;
		[Glsl( "{this}.borderWidth", Lvalue = true )] public float BorderWidth;
		[Glsl( "{this}.radius", Lvalue = true )] public float BorderRadius;
		[Glsl( "{this}.shadow", Lvalue = true )] public Color ShadowColor;
		[Glsl( "{this}.shadowBlur", Lvalue = true )] public float ShadowBlur;
		[Glsl( "{this}.shadowOffset", Lvalue = true )] public Vector2 ShadowOffset;
		[Glsl( "{this}.text", Lvalue = true )] public Color FontColor;
		/// <summary>The em size in UI units.</summary>
		[Glsl( "{this}.fontSize", Lvalue = true )] public float FontSize;
		/// <summary>0 regular .. 1 bold (the glyphs' edge moves out).</summary>
		[Glsl( "{this}.weight", Lvalue = true )] public float FontWeight;
		/// <summary>0 = the built-in font (Roboto), else <c>Ui.Font( "fonts/x.ttf" )</c>.</summary>
		[Glsl( "{this}.font", Lvalue = true )] public int Font;
		[Glsl( "{this}.align", Lvalue = true )] public TextAlign TextAlign;
		[Glsl( "{this}.lineHeight", Lvalue = true )] public float LineHeight;
		/// <summary>Left, top, right, bottom (text inside the box).</summary>
		[Glsl( "{this}.padding", Lvalue = true )] public Vector4 Padding;
		[Glsl( "{this}.opacity", Lvalue = true )] public float Opacity;
		/// <summary>A line around the glyphs (readable text over anything).</summary>
		[Glsl( "{this}.outline", Lvalue = true )] public Color OutlineColor;
		/// <summary>The outline's width in UI units (0 = none).</summary>
		[Glsl( "{this}.outlineWidth", Lvalue = true )] public float OutlineWidth;
		/// <summary>A soft copy of the text under it (alpha 0 = none).</summary>
		[Glsl( "{this}.textShadow", Lvalue = true )] public Color TextShadowColor;
		[Glsl( "{this}.textShadowOffset", Lvalue = true )] public Vector2 TextShadowOffset;
		[Glsl( "{this}.textShadowBlur", Lvalue = true )] public float TextShadowBlur;
		/// <summary>Extra space between letters, UI units.</summary>
		[Glsl( "{this}.tracking", Lvalue = true )] public float LetterSpacing;

		/// <summary>Nothing drawn but text (white, 28 units).</summary>
		[Glsl( "sgUiStyleText()" )] public static UiStyle Text => default;
		/// <summary>A dark rounded card with a soft shadow and 24 units of padding.</summary>
		[Glsl( "sgUiStylePanel()" )] public static UiStyle Panel => default;
		[Glsl( "sgUiStyleButton()" )] public static UiStyle Button => default;
		[Glsl( "sgUiStyleField()" )] public static UiStyle Field => default;
		[Glsl( "sgUiStyleNone()" )] public static UiStyle None => default;
		/// <summary>Subtitles: 36 units, white with a dark outline and a soft shadow, centred at the bottom, wrapped.</summary>
		[Glsl( "sgUiStyleSubtitle()" )] public static UiStyle Subtitle => default;
		/// <summary>Title cards and signs: 84 units, bold, letter-spaced, a soft shadow, centred.</summary>
		[Glsl( "sgUiStyleTitle()" )] public static UiStyle Title => default;
	}

	/// <summary>
	/// The GPU UI kit (immediate mode). Call it from <c>OnUpdate</c>: <c>Ui.Begin()</c>, widgets, <c>Ui.End()</c>. Every
	/// call lays out, reacts to the mouse and keyboard and draws, on the GPU, every frame; widgets return what happened
	/// (<c>if ( Ui.Button( "Play" ) ) ...</c>) and take the values they show (<c>Volume = Ui.Slider( "Volume", Volume, 0, 1 )</c>),
	/// which your component keeps in its fields. UI units: a screen is 1080 tall; top-left origin, y down. See
	/// docs/gsharp.md "UI".
	/// </summary>
	[Include( "sgpu_ui.glsl" )]
	public static class Ui
	{
		// ---------------------------------------------------------------- frame
		/// <summary>Screen UI for this component instance, 1080 units tall (scales with the window).</summary>
		[Glsl( "sgUiBegin({typehash} ^ (EntityId * 0x9E3779B1u))" )] public static void Begin() { }
		[Glsl( "sgUiBegin({typehash} ^ (EntityId * 0x9E3779B1u), {0})" )] public static void Begin( float unitsTall ) { }
		/// <summary>
		/// A world panel (like s&amp;box's WorldPanel): <paramref name="size"/> UI units centred on the transform, facing its
		/// Forward, <paramref name="inchesPerUnit"/> big. Mouse picking casts the pointer (the screen centre while the
		/// mouse is captured) into the world. Several panels per instance: give each its own <paramref name="id"/>.
		/// </summary>
		[Glsl( "sgUiBeginWorldT(({typehash} ^ (EntityId * 0x9E3779B1u)) + uint({3}) * 0x632BE5ABu, {0}, {1}, {2})" )]
		public static void BeginWorld( Transform transform, Vector2 size, float inchesPerUnit = 0.1f, int id = 0 ) { }
		[Glsl( "sgUiBeginWorld(({typehash} ^ (EntityId * 0x9E3779B1u)) + uint({4}) * 0x632BE5ABu, {0}, {1}, {2}, {3})" )]
		public static void BeginWorld( Vector3 position, Rotation rotation, Vector2 size, float inchesPerUnit = 0.1f, int id = 0 ) { }
		/// <summary>Ends the UI of this frame (stores hover, focus and transitions for the next one).</summary>
		[Glsl( "sgUiEnd()" )] public static void End() { }
		// (the compiler's UI parts, Compiler/UiParts.cs: a split OnUpdate stashes the UI state into the hidden field
		// SgUiStash_ and a part's kernel takes it back; not for game code)
		[Glsl( "SG_UI_STASH_SAVE(SgUiStash_)" )] public static void Stash_() { }
		[Glsl( "SG_UI_STASH_LOAD(SgUiStash_)" )] public static void Unstash_() { }

		// ---------------------------------------------------------------- state
		/// <summary>The space to lay out in: the screen's safe area (all of it on a desktop; on a phone what the notch,
		/// corners and home indicator leave: Sandbox.Screen.SafeArea in UI units) or the world panel.</summary>
		[Glsl( "sgUiScreen()" )] public static Rect Screen => default;
		/// <summary>The whole screen, under a phone's notch too (backgrounds, full-bleed pictures).</summary>
		[Glsl( "sgUiFullScreen()" )] public static Rect FullScreen => default;
		[Glsl( "sgUiMouse()" )] public static Vector2 MousePosition => default;
		[Glsl( "sgUiMouseOver({0})" )] public static bool IsMouseOver( Rect rect ) => false;
		/// <summary>The mouse pointer for this frame: its place in project.json's "cursors", -1 the arrow. The last call of a frame counts, and without one it is the arrow. The system draws it,
		/// so it is never behind the mouse; a change may be a frame or two late.</summary>
		[Glsl( "sgEmit(1118u, uint({0}), 0u, 0u, vec4(0.0))" )] public static void Cursor( int number ) { }
		/// <summary>Notches the mouse wheel turned this frame (positive away from the user).</summary>
		[Glsl( "sgUiWheel()" )] public static float Wheel => 0;
		/// <summary>The game holds the pointer (it is locked: the panel pointer is the screen centre). Escape gives it back.</summary>
		[Glsl( "sgUiPointerLocked()" )] public static bool PointerLocked => false;
		/// <summary>The mouse was over UI last frame (don't shoot through a menu).</summary>
		[Glsl( "sgUiHovered()" )] public static bool IsHovered => false;
		/// <summary>Escape or Backspace this frame (not while typing): go back a page.</summary>
		[Glsl( "sgUiBack()" )] public static bool Back => false;
		/// <summary>A text entry has the keyboard (game keys should be ignored).</summary>
		[Glsl( "sgUiTyping()" )] public static bool IsTyping => false;
		/// <summary>The arrows / Tab moved the focus (a focus ring shows) and the mouse hasn't moved since.</summary>
		[Glsl( "sgUiKeyboardNav()" )] public static bool IsKeyboardNavigating => false;
		/// <summary>The highlight colour of buttons, sliders, toggles and focus rings.</summary>
		[Glsl( "sgUiAccent()" ), GlslSet( "sgUiSetAccent({value})" )] public static Color Accent { get => default; set { } }
		/// <summary>Multiplies the alpha of everything drawn after it (fades).</summary>
		[Glsl( "_sgUi.opacity" ), GlslSet( "sgUiSetOpacity({value})" )] public static float Opacity { get => 0; set { } }
		/// <summary>The next widget's id (stable state for widgets that come and go).</summary>
		[Glsl( "sgUiSetId({0})" )] public static void Id( int id ) { }
		/// <summary>A font of project.json "sgpu": {"ui": {"fonts": [...]}} by its path (compile time): for UiStyle.Font.</summary>
		[Glsl( "{0:font}" )] public static int Font( string path ) => 0;
		/// <summary>A CSS colour (#rgb, #rrggbb, #rrggbbaa) at compile time.</summary>
		[Glsl( "{0:hex}" )] public static Color Hex( string css ) => default;
		/// <summary>A world position on the screen in UI units (1080 tall); z = 1 when it is in front of the camera.</summary>
		[Glsl( "sgUiWorldToScreen({0}, 1080.0)" )] public static Vector3 WorldToScreen( Vector3 position ) => default;
		/// <summary>A value per key that eases towards target at rate per second (transitions).</summary>
		[Glsl( "sgUiAnimate({0}, {1}, {2})" )] public static float Animate( int key, float target, float rate = 10f ) => 0;

		// ---------------------------------------------------------------- layout
		/// <summary>Widgets without a rect stack top to bottom in this rect, gap units apart.</summary>
		[Glsl( "sgUiBeginColumn({0}, {1})" )] public static void BeginColumn( Rect rect, float gap = 8f ) { }
		/// <summary>Widgets without a rect go left to right (as wide as their text).</summary>
		[Glsl( "sgUiBeginRow({0}, {1})" )] public static void BeginRow( Rect rect, float gap = 8f ) { }
		[Glsl( "sgUiEndLayout()" )] public static void EndLayout() { }
		/// <summary>The next rect of the current column (size = height) or row (size = width); 0 = all that is left.</summary>
		[Glsl( "sgUiNext({0})" )] public static Rect Next( float size = 0f ) => default;
		[Glsl( "sgUiSpace({0})" )] public static void Space( float size ) { }
		[Glsl( "sgUiRemaining()" )] public static Rect Remaining => default;
		/// <summary>A panel (blocks the mouse for what is under it) whose padded inside is a column.</summary>
		[Glsl( "sgUiBeginPanel({0}, {1}, {2})" )] public static void BeginPanel( Rect rect, UiStyle style, float gap = 10f ) { }
		[Glsl( "sgUiBeginPanel({0}, sgUiStylePanel(), 10.0)" )] public static void BeginPanel( Rect rect ) { }
		[Glsl( "sgUiEndPanel()" )] public static void EndPanel() { }
		/// <summary>From here to End the UI is modal: the keyboard focus stays in it; draw a full-screen Panel first to block clicks.</summary>
		[Glsl( "sgUiBeginModal()" )] public static void BeginModal() { }
		/// <summary>Cuts what is drawn after it to the rect (nested clips intersect); returns the clip to restore with PopClip.</summary>
		[Glsl( "sgUiPushClip({0})" )] public static Vector4 PushClip( Rect rect ) => default;
		[Glsl( "sgUiSetClip({0})" )] public static void PopClip( Vector4 previous ) { }
		/// <summary>The size of a single line of text with a style's font, size and padding.</summary>
		[Glsl( "sgUiMeasure({0}, {1})" )] public static Vector2 MeasureText( string text, UiStyle style ) => default;

		// ---------------------------------------------------------------- drawing
		[Glsl( "sgUiBox({0}, {1})" )] public static void Box( Rect rect, UiStyle style ) { }
		[Glsl( "sgUiPanel({0}, {1})" )] public static void Panel( Rect rect, UiStyle style ) { }
		[Glsl( "sgUiPanel({0}, sgUiStylePanel())" )] public static void Panel( Rect rect ) { }
		[Glsl( "sgUiFill({0}, {1}, {2})" )] public static void Fill( Rect rect, Color color, float radius = 0f ) { }
		[Glsl( "sgUiOutline({0}, {1}, {2}, {3})" )] public static void Outline( Rect rect, Color color, float width = 1f, float radius = 0f ) { }
		[Glsl( "sgUiText({0}, {1}, {2})" )] public static void Text( Rect rect, string text, UiStyle style ) { }
		/// <summary>Responsive text: one line at the style's size, or smaller so it fits the rect's width (never under
		/// minSize). Titles and buttons that must fit a phone in portrait. Long text wraps instead: TextAlign.Wrap.</summary>
		[Glsl( "sgUiTextFit({0}, {1}, {2}, {3})" )] public static void FitText( Rect rect, string text, UiStyle style, float minSize = 12f ) { }
		/// <summary>The font size FitText would use (to size what goes around the text).</summary>
		[Glsl( "sgUiFitFontSize({0}, {1}, {2}, {3})" )] public static float FitFontSize( Rect rect, string text, UiStyle style, float minSize = 12f ) => 0;
		[Glsl( "sgUiText({0}, {1}, sgUiStyleText())" )] public static void Text( Rect rect, string text ) { }
		/// <summary>Text in the next rect of the current layout.</summary>
		[Glsl( "sgUiTextAuto({0}, {1})" )] public static void Text( string text, UiStyle style ) { }
		[Glsl( "sgUiTextAuto({0}, sgUiStyleText())" )] public static void Text( string text ) { }
		/// <summary>A texture property (a file, or "view:k": a camera feed; flip a feed with uv (0, 1, 1, 0)).</summary>
		[Glsl( "sgUiImage({0}, {1:texslot})" )] public static void Image( Rect rect, Texture texture ) { }
		[Glsl( "sgUiImage({0}, {1:texslot}, {2}, {3}, vec4(0.0, 0.0, 1.0, 1.0))" )] public static void Image( Rect rect, Texture texture, Color tint, float radius = 0f ) { }
		[Glsl( "sgUiImage({0}, {1:texslot}, {2}, {3}, {4})" )] public static void Image( Rect rect, Texture texture, Color tint, float radius, Vector4 uv ) { }
		/// <summary>A camera feed (a "view:k" Texture property): upright and tonemapped like the screen.</summary>
		[Glsl( "sgUiFeed({0}, {1:texslot}, vec4(1.0), {2})" )] public static void Feed( Rect rect, Texture feed, float radius = 0f ) { }
		/// <summary>A bar filled to fraction (0..1): health, loading, timers.</summary>
		[Glsl( "sgUiProgressBar({0}, {1}, sgUiAccent())" )] public static void ProgressBar( Rect rect, float fraction ) { }
		[Glsl( "sgUiProgressBar({0}, {1}, {2})" )] public static void ProgressBar( Rect rect, float fraction, Color fill ) { }
		[Glsl( "sgUiProgress({0}, {1}, {2}, {3}, {4})" )] public static void ProgressBar( Rect rect, float fraction, Color fill, Color back, float radius ) { }

		/// <summary>A subtitle at the bottom centre (wrapped at 1400 units); opacity 0..1 fades it.</summary>
		[Glsl( "sgUiSubtitle({0}, {1}, sgUiStyleSubtitle())" )] public static void Subtitle( string text, float opacity = 1f ) { }
		[Glsl( "sgUiSubtitle({0}, {1}, {2})" )] public static void Subtitle( string text, float opacity, UiStyle style ) { }
		/// <summary>A title card centred across the screen at height y: the title and a smaller line under it.</summary>
		[Glsl( "sgUiTitleCard({0}, {1}, {2}, {3}, sgUiStyleTitle())" )] public static void TitleCard( string title, string line, float y = 360f, float opacity = 1f ) { }
		[Glsl( "sgUiTitleCard({0}, {1}, {2}, {3}, {4})" )] public static void TitleCard( string title, string line, float y, float opacity, UiStyle style ) { }

		// ---------------------------------------------------------------- widgets (mouse + keyboard: arrows / Tab, Enter / Space)
		/// <summary>A button in the next rect of the layout (sized by its text); true on the frame it is clicked.</summary>
		[Glsl( "sgUiButtonAuto({0})" )] public static bool Button( string label ) => false;
		[Glsl( "sgUiButton({0}, {1})" )] public static bool Button( Rect rect, string label ) => false;
		[Glsl( "sgUiButton({0}, {1}, {2})" )] public static bool Button( Rect rect, string label, UiStyle style ) => false;
		/// <summary>A button that shows a selected state in the accent colour (tabs, choices).</summary>
		[Glsl( "sgUiButtonEx({0}, {1}, sgUiStyleButton(), {2})" )] public static bool Button( Rect rect, string label, bool selected ) => false;
		/// <summary>A list row: highlighted when selected; true when clicked.</summary>
		[Glsl( "sgUiSelectable({0}, {1}, {2})" )] public static bool Selectable( Rect rect, string label, bool selected ) => false;
		[Glsl( "sgUiSelectableAuto({0}, {1})" )] public static bool Selectable( string label, bool selected ) => false;
		/// <summary>A switch with its label on the left; returns the new value.</summary>
		[Glsl( "sgUiToggleEx({0}, {1}, {2})" )] public static bool Toggle( Rect rect, string label, bool value ) => false;
		[Glsl( "sgUiToggleAuto({0}, {1})" )] public static bool Toggle( string label, bool value ) => false;
		/// <summary>A slider; returns the new value (step 0 = continuous; Left / Right move it when focused).</summary>
		[Glsl( "sgUiSliderEx({0}, {1}, {2}, {3}, {4})" )] public static float Slider( Rect rect, float value, float min, float max, float step = 0f ) => 0;
		/// <summary>Label on the left, the slider, the value on the right.</summary>
		[Glsl( "sgUiSliderLabeled({0}, {1}, {2}, {3}, {4}, {5}, {6})" )] public static float Slider( Rect rect, string label, float value, float min, float max, float step = 0f, int decimals = 2 ) => 0;
		[Glsl( "sgUiSliderAuto({0}, {1}, {2}, {3}, {4}, {5})" )] public static float Slider( string label, float value, float min, float max, float step = 0f, int decimals = 2 ) => 0;
		/// <summary>A one-line text field (32 characters, kept by the UI); returns its text.</summary>
		[Glsl( "sgUiTextEntry({0}, {1}, sgUiStyleField())" )] public static string TextEntry( Rect rect, string placeholder ) => null;
		[Glsl( "sgUiTextEntryAuto({0})" )] public static string TextEntry( string placeholder ) => null;
	}

	/// <summary>Numbers and times as text (GPU# strings are values of up to 128 characters).</summary>
	public static class Format
	{
		/// <summary>The letter at a place of a text (its byte: ASCII and Latin-1 as they are), 0 past its end: to send a text out with sgEmit.</summary>
		[Glsl( "int(sgTextAt({0}, uint({1})))" )] public static int CharAt( string text, int index ) => 0;
		/// <summary>Up to sixteen letters out of four numbers, the first one in the lowest byte of a; a 0 ends it: a name that is kept in int fields. CharAt takes a text apart the same way.</summary>
		[Glsl( "sgTextLetters({0}, {1}, {2}, {3})" )] public static string Letters( int a, int b, int c, int d ) => null;
		/// <summary>Seconds as m:ss (h:mm:ss from an hour).</summary>
		[Glsl( "sgTextTime({0})" )] public static string Time( float seconds ) => null;
		/// <summary>Seconds as m:ss.cc.</summary>
		[Glsl( "sgTextTimeMs({0})" )] public static string TimeMs( float seconds ) => null;
		/// <summary>With thousands separators: 1,234,567.</summary>
		[Glsl( "sgTextNumber({0}, {1})" )] public static string Number( float value, int decimals = 0 ) => null;
		[Glsl( "sgTextFixed({0}, {1})" )] public static string Fixed( float value, int decimals ) => null;
		/// <summary>0.5 → 50%.</summary>
		[Glsl( "sgTextPercent({0}, {1})" )] public static string Percent( float value, int decimals = 0 ) => null;
		/// <summary>The first count characters (a typewriter: Reveal( line, seconds * 30 )).</summary>
		[Glsl( "sgTextReveal({0}, {1})" )] public static string Reveal( string text, float count ) => null;
		/// <summary>The first count words (word-timed subtitles).</summary>
		[Glsl( "sgTextWords({0}, {1})" )] public static string Words( string text, int count ) => null;
		[Glsl( "sgTextWordCount({0})" )] public static int WordCount( string text ) => 0;
		/// <summary>Zero padded: Int( 7, 2 ) → 07.</summary>
		[Glsl( "sgTextIntPad({0}, {1})" )] public static string Int( int value, int minDigits = 1 ) => null;
	}
}
