using Sandbox;

namespace Sandbox.Gpu
{
	/// <summary>
	/// A node of a GSX tree: what a JSX expression evaluates to. <c>default</c> is nothing (it renders as nothing).
	/// Elements live for one frame: build them in a render method, return them, pass them as <c>children</c>.
	/// </summary>
	[GlslType( "uint" )]
	public struct Element
	{
		/// <summary>The pointer is over the element (or something inside it) and nothing drawn later covers it.</summary>
		[Glsl( "((sgGsxInteract({this}) & SG_GSX_I_HOVER) != 0u)" )] public bool IsHovered => false;
		/// <summary>The mouse button went down on it and is still held.</summary>
		[Glsl( "((sgGsxInteract({this}) & SG_GSX_I_ACTIVE) != 0u)" )] public bool IsActive => false;
		[Glsl( "({this} != 0u)" )] public bool IsValid => false;
	}

	/// <summary>A CSS length: UI units (a float converts by itself), a percentage of the parent, or auto.</summary>
	[GlslType( "vec2" )]
	public struct Length
	{
		[Glsl( "vec2({0}, 1.0)" )] public static implicit operator Length( float units ) => default;
		[Glsl( "vec2(float({0}), 1.0)" )] public static implicit operator Length( int units ) => default;
		[Glsl( "vec2({0}, 2.0)" )] public static Length Percent( float percent ) => default;
		[Glsl( "vec2(0.0)" )] public static Length Auto => default;
	}

	/// <summary>A float kept between frames by <see cref="Gsx.UseState(uint, float)"/> (in a .gsx file: <c>UseState( 0f )</c>).</summary>
	[GlslType( "SgGsxState" )]
	public struct FloatState
	{
		[Glsl( "uintBitsToFloat({this}.v.x)" ), GlslSet( "sgGsxSetState({this}, {value})" )] public float Value { get => 0; set { } }
		/// <summary>Stores the value: renders from the next frame on read it.</summary>
		[Glsl( "sgGsxSetState({this}, {0})" )] public void Set( float value ) { }
		[Glsl( "uintBitsToFloat({0}.v.x)" )] public static implicit operator float( FloatState s ) => 0;
	}

	[GlslType( "SgGsxState" )]
	public struct IntState
	{
		[Glsl( "int({this}.v.x)" ), GlslSet( "sgGsxSetState({this}, {value})" )] public int Value { get => 0; set { } }
		[Glsl( "sgGsxSetState({this}, {0})" )] public void Set( int value ) { }
		[Glsl( "int({0}.v.x)" )] public static implicit operator int( IntState s ) => 0;
	}

	[GlslType( "SgGsxState" )]
	public struct BoolState
	{
		[Glsl( "({this}.v.x != 0u)" ), GlslSet( "sgGsxSetState({this}, {value})" )] public bool Value { get => false; set { } }
		[Glsl( "sgGsxSetState({this}, {0})" )] public void Set( bool value ) { }
		[Glsl( "({0}.v.x != 0u)" )] public static implicit operator bool( BoolState s ) => false;
	}

	[GlslType( "SgGsxState" )]
	public struct Vector2State
	{
		[Glsl( "uintBitsToFloat({this}.v.xy)" ), GlslSet( "sgGsxSetState({this}, {value})" )] public Vector2 Value { get => default; set { } }
		[Glsl( "sgGsxSetState({this}, {0})" )] public void Set( Vector2 value ) { }
	}

	[GlslType( "SgGsxState" )]
	public struct Vector3State
	{
		[Glsl( "uintBitsToFloat({this}.v.xyz)" ), GlslSet( "sgGsxSetState({this}, {value})" )] public Vector3 Value { get => default; set { } }
		[Glsl( "sgGsxSetState({this}, {0})" )] public void Set( Vector3 value ) { }
	}

	[GlslType( "SgGsxState" )]
	public struct ColorState
	{
		[Glsl( "uintBitsToFloat({this}.v)" ), GlslSet( "sgGsxSetState({this}, {value})" )] public Color Value { get => default; set { } }
		[Glsl( "sgGsxSetState({this}, {0})" )] public void Set( Color value ) { }
	}

	/// <summary>
	/// The GSX runtime (docs/gsx.md): what the JSX of a .gsx file compiles to. Elements are built, laid out with flexbox
	/// and painted on the GPU inside a UI context (<see cref="Ui.Begin()"/> .. <see cref="Ui.End"/>). Game code mostly
	/// calls <see cref="Mount(Element)"/>; the rest is the compiler's target.
	/// </summary>
	[Include( "sgpu_gsx.glsl" )]
	public static class Gsx
	{
		// ---------------------------------------------------------------- mounting
		/// <summary>
		/// Starts GSX in the current UI context (after <see cref="Ui.Begin()"/> or <see cref="Ui.BeginWorld(Transform, Vector2, float, int)"/>,
		/// before any element is built). False when there is nothing to build into: skip the tree.
		/// </summary>
		[Glsl( "sgGsxBegin()" )] public static bool Begin() => false;
		/// <summary>Lays the tree out over the whole space of the current UI context and paints it.</summary>
		[Glsl( "sgGsxMount({0})" )] public static void Mount( Element root ) { }
		/// <summary>Lays the tree out in a rect (UI units) and paints it; the root fills the rect unless it has a size.</summary>
		[Glsl( "sgGsxMount({0}, {1})" )] public static void Mount( Element root, Rect rect ) { }
		/// <summary>Non-zero when last frame's tree did not fit: 1 elements, 2 persistent records, 4 texts.</summary>
		[Glsl( "sgGsxStatus()" )] public static uint Status => 0;

		// ---------------------------------------------------------------- identity
		[Glsl( "sgGsxScope()" )] public static uint Scope() => 0;
		[Glsl( "sgGsxEnter({0})" )] public static void Enter( uint scope ) { }
		[Glsl( "sgGsxKey({0}, {1})" )] public static uint Key( uint scope, uint site ) => 0;
		[Glsl( "sgGsxKey({0}, {1}, {2})" )] public static uint Key( uint scope, uint site, int key ) => 0;
		[Glsl( "sgGsxKey({0}, {1}, {2})" )] public static uint Key( uint scope, uint site, uint key ) => 0;
		[Glsl( "sgGsxKey({0}, {1}, {2})" )] public static uint Key( uint scope, uint site, string key ) => 0;

		// ---------------------------------------------------------------- elements
		/// <summary>Opens an element: the style setters that follow fill it, until the next element is opened.</summary>
		[Glsl( "sgGsxOpen({0}, {1})" )] public static Element Open( uint kind, uint key ) => default;
		[Glsl( "sgGsxFragment()" )] public static Element Fragment() => default;
		/// <summary>A new text under parent.</summary>
		[Glsl( "sgGsxText({0}, {1})" )] public static Element Text( Element parent, string text ) => default;
		/// <summary>Adds an element, or the elements of a fragment; nothing for <c>default</c>.</summary>
		[Glsl( "sgGsxAdd({0}, {1})" )] public static void Add( Element parent, Element child ) { }
		/// <summary>Adds an element that was just opened and is not a fragment (what the compiler knows of a tag).</summary>
		[Glsl( "sgGsxAddNode({0}, {1})" )] public static void AddNode( Element parent, Element child ) { }
		/// <summary>Text: it joins the text before it in the parent, so words and values flow as one text.</summary>
		[Glsl( "sgGsxAddText({0}, {1})" )] public static void Add( Element parent, string text ) { }
		[Glsl( "sgGsxAddText({0}, sgTextFloat({1}))" )] public static void Add( Element parent, float number ) { }
		[Glsl( "sgGsxAddText({0}, sgTextInt({1}))" )] public static void Add( Element parent, int number ) { }
		[Glsl( "sgGsxAddText({0}, sgTextUint({1}))" )] public static void Add( Element parent, uint number ) { }
		/// <summary>Booleans render as nothing, as in React.</summary>
		[Glsl( "sgGsxAdd({0}, 0u)" )] public static void Add( Element parent, bool nothing ) { }
		/// <summary>A list with the item at its end (collect children in a variable: <c>rows = Gsx.Append( rows, row )</c>).</summary>
		[Glsl( "sgGsxAppend({0}, {1})" )] public static Element Append( Element list, Element item ) => default;

		// ---------------------------------------------------------------- style of the element opened last (property codes: Gsx.N, Gsx.E)
		[Glsl( "sgGsxSetF({0}, {1})" )] public static void SetF( uint property, float value ) { }
		[Glsl( "sgGsxSetF({0}, {1}, {2})" )] public static void SetF( uint property, float value, float amount ) { }
		[Glsl( "sgGsxSetI({0}, {1})" )] public static void SetI( uint property, int value ) { }
		[Glsl( "sgGsxSetI({0}, {1}, {2})" )] public static void SetI( uint property, int value, float amount ) { }
		[Glsl( "sgGsxSetC({0}, {1})" )] public static void SetC( uint property, Color value ) { }
		[Glsl( "sgGsxSetC({0}, {1}, {2})" )] public static void SetC( uint property, Color value, float amount ) { }
		[Glsl( "sgGsxSetL({0}, {1})" )] public static void SetL( uint property, Length value ) { }
		[Glsl( "sgGsxSetL({0}, {1}, {2})" )] public static void SetL( uint property, Length value, float amount ) { }
		[Glsl( "sgGsxSetEdges({0}, vec4({1}))" )] public static void SetEdges( uint property, float all ) { }
		[Glsl( "sgGsxSetEdges({0}, vec4({1}), {2})" )] public static void SetEdges( uint property, float all, float amount ) { }
		[Glsl( "sgGsxSetEdges({0}, vec4({1}, {2}, {3}, {4}))" )] public static void SetEdges( uint property, float left, float top, float right, float bottom ) { }
		[Glsl( "sgGsxSetEdges({0}, vec4({1}, {2}, {3}, {4}), {5})" )] public static void SetEdges( uint property, float left, float top, float right, float bottom, float amount ) { }
		[Glsl( "sgGsxSetE({0}, {1})" )] public static void SetE( uint field, int value ) { }
		[Glsl( "sgGsxSetE({0}, {1}, {2})" )] public static void SetE( uint field, int value, float amount ) { }
		[Glsl( "sgGsxSetE({0}, {1})" )] public static void SetE( uint field, bool value ) { }
		[Glsl( "sgGsxSetE({0}, {1}, {2})" )] public static void SetE( uint field, bool value, float amount ) { }
		/// <summary>The texture of an &lt;img&gt;: a Texture property (a file, or a "view:k" camera feed).</summary>
		[Glsl( "sgGsxSetTexture({0:texslot})" )] public static void Image( Texture texture ) { }

		// ---------------------------------------------------------------- interaction (of last frame's layout)
		/// <summary>
		/// What the pointer and the keyboard did to an element, asked once per element: the state the functions below read.
		/// </summary>
		[Glsl( "sgGsxInteract({0})" )] public static uint Interact( Element e ) => 0;
		[Glsl( "(({0} & SG_GSX_I_CLICK) != 0u)" )] public static bool Clicked( uint state ) => false;
		[Glsl( "(({0} & SG_GSX_I_HOVER) != 0u)" )] public static bool Hovered( uint state ) => false;
		[Glsl( "(({0} & SG_GSX_I_ACTIVE) != 0u)" )] public static bool Active( uint state ) => false;
		[Glsl( "(({0} & SG_GSX_I_PRESS) != 0u)" )] public static bool Pressed( uint state ) => false;
		[Glsl( "(({0} & SG_GSX_I_FOCUS) != 0u)" )] public static bool Focused( uint state ) => false;
		/// <summary>The element exists for the first frame (it was not in last frame's tree).</summary>
		[Glsl( "(({0} & SG_GSX_I_FRESH) != 0u)" )] public static bool Mounted( uint state ) => false;
		/// <summary>An input's value changed under the pointer or the keyboard last frame.</summary>
		[Glsl( "(({0} & SG_GSX_I_CHANGED) != 0u)" )] public static bool Changed( uint state ) => false;
		/// <summary>1 on the frame the pointer enters the element, 2 when it leaves.</summary>
		[Glsl( "sgGsxHoverEdge({0})" )] public static int HoverEdge( uint state ) => 0;
		/// <summary>0..1: how hovered the element is, eased over <paramref name="seconds"/> (a CSS transition).</summary>
		[Glsl( "sgGsxHoverAmount({0}, {1})" )] public static float HoverAmount( uint state, float seconds = 0f ) => 0;
		[Glsl( "sgGsxActiveAmount({0}, {1})" )] public static float ActiveAmount( uint state, float seconds = 0f ) => 0;
		[Glsl( "sgGsxFocusAmount({0})" )] public static float FocusAmount( uint state ) => 0;
		/// <summary>1 when the element opened last is disabled.</summary>
		[Glsl( "sgGsxDisabledAmount()" )] public static float DisabledAmount() => 0;
		// drag and drop: an element with a payload is dragged onto an element that takes drops
		/// <summary>Makes the element draggable: pressing on it and moving starts a drag carrying <paramref name="payload"/>.</summary>
		[Glsl( "sgGsxDraggable({0}, {1})" )] public static void Draggable( uint state, uint payload ) { }
		[Glsl( "sgGsxDraggable({0}, uint({1}))" )] public static void Draggable( uint state, int payload ) { }
		/// <summary>The element is the one being dragged.</summary>
		[Glsl( "(({0} & SG_GSX_I_DRAGGED) != 0u)" )] public static bool Dragged( uint state ) => false;
		/// <summary>Something is being dragged over the element.</summary>
		[Glsl( "(({0} & SG_GSX_I_OVER) != 0u)" )] public static bool DragOver( uint state ) => false;
		/// <summary>What was dragged has just been let go on the element.</summary>
		[Glsl( "(({0} & SG_GSX_I_DROP) != 0u)" )] public static bool Dropped( uint state ) => false;
		[Glsl( "(({0} & SG_GSX_I_RCLICK) != 0u)" )] public static bool RightClicked( uint state ) => false;
		[Glsl( "(({0} & SG_GSX_I_OVER) != 0u ? 1.0 : 0.0)" )] public static float OverAmount( uint state ) => 0;
		[Glsl( "(({0} & SG_GSX_I_DRAGGED) != 0u ? 1.0 : 0.0)" )] public static float DraggedAmount( uint state ) => 0;
		/// <summary>A drag is under way (the pointer moved away with the button held on something draggable).</summary>
		[Glsl( "(_sgGsxDrag == 2u)" )] public static bool Dragging => false;
		/// <summary>The payload of what is being dragged.</summary>
		[Glsl( "int(_sgGsxDragData)" )] public static int DragPayload => 0;
		/// <summary>Where the pointer went down on what is being dragged, UI units.</summary>
		[Glsl( "_sgGsxDragFrom" )] public static Vector2 DragFrom => default;
		/// <summary>The pointer in the UI's units.</summary>
		[Glsl( "_sgUi.mouse" )] public static Vector2 Pointer => default;
		/// <summary>The element opened last keeps where it is painted (for <see cref="Rect"/> and <see cref="Local"/> next frame).</summary>
		[Glsl( "sgGsxTrack()" )] public static void Track() { }
		/// <summary>A text field's Interact: Focused while it is typed in, Changed on the frame a key changed it.</summary>
		[Glsl( "sgGsxEntry({0})" )] public static uint Entry( Element element ) => 0;
		[Glsl( "sgGsxEntryText({0})" )] public static string EntryText( uint state ) => null;
		[Glsl( "sgGsxEntryValue({0}, {1})" )] public static void EntryValue( uint state, string value ) { }
		[Glsl( "sgGsxEntryShow({0}, {1}, {2})" )] public static void EntryShow( Element element, uint state, string placeholder ) { }
		/// <summary>Where a tracked element was painted last frame.</summary>
		[Glsl( "sgGsxRect({0})" )] public static Rect Rect( uint state ) => default;
		/// <summary>The pointer from a tracked element's top left corner.</summary>
		[Glsl( "sgGsxLocal({0})" )] public static Vector2 Local( uint state ) => default;
		/// <summary>The part of its texture an &lt;img&gt; shows: (u0, v0, u1, v1), for icons of an atlas.</summary>
		[Glsl( "sgGsxSetUv({0})" )] public static void Uv( Vector4 rect ) { }
		/// <summary>The value an input has after last frame's interaction.</summary>
		[Glsl( "sgGsxValue({0})" )] public static float Value( uint state ) => 0;
		[Glsl( "(sgGsxValue({0}) > 0.5)" )] public static bool Checked( uint state ) => false;

		// ---------------------------------------------------------------- hooks (keyed by scope and call site)
		[Glsl( "sgGsxUseState({0}, {1})" )] public static FloatState UseState( uint key, float initial ) => default;
		[Glsl( "sgGsxUseState({0}, {1})" )] public static IntState UseState( uint key, int initial ) => default;
		[Glsl( "sgGsxUseState({0}, {1})" )] public static BoolState UseState( uint key, bool initial ) => default;
		[Glsl( "sgGsxUseState({0}, {1})" )] public static Vector2State UseState( uint key, Vector2 initial ) => default;
		[Glsl( "sgGsxUseState({0}, {1})" )] public static Vector3State UseState( uint key, Vector3 initial ) => default;
		[Glsl( "sgGsxUseState({0}, {1})" )] public static ColorState UseState( uint key, Color initial ) => default;
		/// <summary>A value that eases towards <paramref name="target"/> at <paramref name="rate"/> per second.</summary>
		[Glsl( "sgGsxUseAnimation({0}, {1}, {2})" )] public static float UseAnimation( uint key, float target, float rate = 10f ) => 0;
		/// <summary>True when the hook mounts and whenever <paramref name="deps"/> changed since the last render.</summary>
		[Glsl( "sgGsxUseChanged({0}, {1})" )] public static bool UseChanged( uint key, uint deps ) => false;
		[Glsl( "sgGsxUseMount({0})" )] public static bool UseMount( uint key ) => false;
		[Glsl( "sgGsxDep({0}, {1})" )] public static uint Dep( uint hash, float value ) => 0;
		[Glsl( "sgGsxDep({0}, {1})" )] public static uint Dep( uint hash, int value ) => 0;
		[Glsl( "sgGsxDep({0}, {1})" )] public static uint Dep( uint hash, uint value ) => 0;
		[Glsl( "sgGsxDep({0}, {1})" )] public static uint Dep( uint hash, bool value ) => 0;
		[Glsl( "sgGsxDep({0}, {1})" )] public static uint Dep( uint hash, Vector2 value ) => 0;
		[Glsl( "sgGsxDep({0}, {1})" )] public static uint Dep( uint hash, Vector3 value ) => 0;
		[Glsl( "sgGsxDep({0}, {1})" )] public static uint Dep( uint hash, Vector4 value ) => 0;
		[Glsl( "sgGsxDep({0}, {1})" )] public static uint Dep( uint hash, Color value ) => 0;
		[Glsl( "sgGsxDep({0}, {1})" )] public static uint Dep( uint hash, string value ) => 0;

		/// <summary>Element kinds (<see cref="Open"/>).</summary>
		public static class K
		{
			[Glsl( "SG_GSX_BOX" )] public static uint Box => 0;
			[Glsl( "SG_GSX_IMAGE" )] public static uint Image => 0;
			[Glsl( "SG_GSX_RANGE" )] public static uint Range => 0;
			[Glsl( "SG_GSX_CHECKBOX" )] public static uint Checkbox => 0;
			[Glsl( "SG_GSX_BUTTON" )] public static uint Button => 0;
			[Glsl( "SG_GSX_BOX" )] public static uint Entry => 0;
		}

		/// <summary>Property codes of the value setters (SetF, SetI, SetC, SetL, SetEdges).</summary>
		public static class N
		{
			[Glsl( "SG_GSX_N_WIDTH" )] public static uint Width => 0;
			[Glsl( "SG_GSX_N_HEIGHT" )] public static uint Height => 0;
			[Glsl( "SG_GSX_N_MINW" )] public static uint MinWidth => 0;
			[Glsl( "SG_GSX_N_MINH" )] public static uint MinHeight => 0;
			[Glsl( "SG_GSX_N_MAXW" )] public static uint MaxWidth => 0;
			[Glsl( "SG_GSX_N_MAXH" )] public static uint MaxHeight => 0;
			[Glsl( "SG_GSX_N_BASIS" )] public static uint FlexBasis => 0;
			[Glsl( "SG_GSX_N_LEFT" )] public static uint Left => 0;
			[Glsl( "SG_GSX_N_TOP" )] public static uint Top => 0;
			[Glsl( "SG_GSX_N_RIGHT" )] public static uint Right => 0;
			[Glsl( "SG_GSX_N_BOTTOM" )] public static uint Bottom => 0;
			[Glsl( "SG_GSX_N_GROW" )] public static uint FlexGrow => 0;
			[Glsl( "SG_GSX_N_SHRINK" )] public static uint FlexShrink => 0;
			[Glsl( "SG_GSX_N_ROWGAP" )] public static uint RowGap => 0;
			[Glsl( "SG_GSX_N_COLGAP" )] public static uint ColumnGap => 0;
			[Glsl( "SG_GSX_N_PADDING" )] public static uint Padding => 0;
			[Glsl( "(SG_GSX_N_PADDING + 0u)" )] public static uint PaddingLeft => 0;
			[Glsl( "(SG_GSX_N_PADDING + 1u)" )] public static uint PaddingTop => 0;
			[Glsl( "(SG_GSX_N_PADDING + 2u)" )] public static uint PaddingRight => 0;
			[Glsl( "(SG_GSX_N_PADDING + 3u)" )] public static uint PaddingBottom => 0;
			[Glsl( "SG_GSX_N_MARGIN" )] public static uint Margin => 0;
			[Glsl( "(SG_GSX_N_MARGIN + 0u)" )] public static uint MarginLeft => 0;
			[Glsl( "(SG_GSX_N_MARGIN + 1u)" )] public static uint MarginTop => 0;
			[Glsl( "(SG_GSX_N_MARGIN + 2u)" )] public static uint MarginRight => 0;
			[Glsl( "(SG_GSX_N_MARGIN + 3u)" )] public static uint MarginBottom => 0;
			[Glsl( "SG_GSX_N_BG" )] public static uint Background => 0;
			[Glsl( "SG_GSX_N_BG2" )] public static uint GradientTo => 0;
			[Glsl( "SG_GSX_N_BORDER" )] public static uint BorderColor => 0;
			[Glsl( "SG_GSX_N_BORDERW" )] public static uint BorderWidth => 0;
			[Glsl( "SG_GSX_N_RADIUS" )] public static uint BorderRadius => 0;
			[Glsl( "SG_GSX_N_SHADOW" )] public static uint ShadowColor => 0;
			[Glsl( "SG_GSX_N_SHADOWBLUR" )] public static uint ShadowBlur => 0;
			[Glsl( "SG_GSX_N_SHADOWX" )] public static uint ShadowX => 0;
			[Glsl( "SG_GSX_N_SHADOWY" )] public static uint ShadowY => 0;
			[Glsl( "SG_GSX_N_OPACITY" )] public static uint Opacity => 0;
			[Glsl( "SG_GSX_N_COLOR" )] public static uint Color => 0;
			[Glsl( "SG_GSX_N_FONTSIZE" )] public static uint FontSize => 0;
			[Glsl( "SG_GSX_N_WEIGHT" )] public static uint FontWeight => 0;
			[Glsl( "SG_GSX_N_LINEH" )] public static uint LineHeight => 0;
			[Glsl( "SG_GSX_N_TRACKING" )] public static uint LetterSpacing => 0;
			[Glsl( "SG_GSX_N_FONT" )] public static uint Font => 0;
			[Glsl( "SG_GSX_N_OUTLINE" )] public static uint OutlineColor => 0;
			[Glsl( "SG_GSX_N_OUTLINEW" )] public static uint OutlineWidth => 0;
			[Glsl( "SG_GSX_N_TSHADOW" )] public static uint TextShadowColor => 0;
			[Glsl( "SG_GSX_N_TSHADOWBLUR" )] public static uint TextShadowBlur => 0;
			[Glsl( "SG_GSX_N_TSHADOWX" )] public static uint TextShadowX => 0;
			[Glsl( "SG_GSX_N_TSHADOWY" )] public static uint TextShadowY => 0;
			[Glsl( "SG_GSX_N_ACCENT" )] public static uint AccentColor => 0;
			[Glsl( "SG_GSX_N_TRANSX" )] public static uint TranslateX => 0;
			[Glsl( "SG_GSX_N_TRANSY" )] public static uint TranslateY => 0;
			[Glsl( "SG_GSX_N_SCALE" )] public static uint Scale => 0;
			[Glsl( "SG_GSX_N_TINT" )] public static uint Tint => 0;
			[Glsl( "SG_GSX_N_VALUE" )] public static uint Value => 0;
			[Glsl( "SG_GSX_N_MIN" )] public static uint Min => 0;
			[Glsl( "SG_GSX_N_MAX" )] public static uint Max => 0;
			[Glsl( "SG_GSX_N_STEP" )] public static uint Step => 0;
			[Glsl( "SG_GSX_N_GRIDCELL" )] public static uint GridCell => 0;
			[Glsl( "SG_GSX_N_GRIDW" )] public static uint GridWidth => 0;
			[Glsl( "SG_GSX_N_GRIDCOLOR" )] public static uint GridColor => 0;
		}

		/// <summary>Field codes of the keyword setters (SetE).</summary>
		public static class E
		{
			[Glsl( "SG_GSX_E_HIDDEN" )] public static uint Hidden => 0;
			[Glsl( "SG_GSX_E_ROW" )] public static uint Row => 0;
			[Glsl( "SG_GSX_E_WRAP" )] public static uint Wrap => 0;
			[Glsl( "SG_GSX_E_JUSTIFY" )] public static uint Justify => 0;
			[Glsl( "SG_GSX_E_ALIGN" )] public static uint Align => 0;
			[Glsl( "SG_GSX_E_SELF" )] public static uint AlignSelf => 0;
			[Glsl( "SG_GSX_E_ABSOLUTE" )] public static uint Absolute => 0;
			[Glsl( "SG_GSX_E_CLIP" )] public static uint Clip => 0;
			[Glsl( "SG_GSX_E_TEXTALIGN" )] public static uint TextAlign => 0;
			[Glsl( "SG_GSX_E_NOWRAP" )] public static uint NoWrap => 0;
			[Glsl( "SG_GSX_E_NOPOINTER" )] public static uint NoPointer => 0;
			[Glsl( "SG_GSX_E_DISABLED" )] public static uint Disabled => 0;
			[Glsl( "SG_GSX_E_FOCUSABLE" )] public static uint Focusable => 0;
			[Glsl( "SG_GSX_E_LAYER" )] public static uint Layer => 0;
		}
	}
}
