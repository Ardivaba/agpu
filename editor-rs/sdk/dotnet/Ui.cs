using System.Text.Json.Nodes;

namespace Agpu.Editor;

/// <summary>What an event handler on a node receives: the event's value as JSON (null for a click).</summary>
public delegate Task NodeHandler( JsonNode? value );

/// <summary>
/// One node of a UI tree: <c>{"t": type, "id"?: string, ...props, "children"?: [node]}</c>. Built with the functions
/// of <see cref="Ui"/>; handlers attached to a node stay in the host and are called when the editor sends the event.
/// </summary>
public class Node
{
	internal readonly JsonObject Props = new();
	internal List<Node>? Kids;
	internal List<Node>? Head;      // a section's `header`: nodes too, their handlers are found
	internal Dictionary<string, NodeHandler>? Handlers;

	internal Node( string t ) { Props["t"] = t; }

	/// <summary>The node's type (<c>t</c>).</summary>
	public string Type => (string)Props["t"]!;

	/// <summary>The node's id, or null. Required on anything that sends events; must be stable between renders.</summary>
	public string? Id => (string?)Props["id"];

	/// <summary>Sets any property by its wire name. For vocabulary newer than this SDK.</summary>
	public Node Prop( string name, JsonNode? value ) { Props[name] = value; return this; }

	/// <summary>Attaches a handler for an event kind by its wire name (<c>click</c>, <c>change</c>, <c>select</c>, <c>submit</c>, <c>toggle</c>).</summary>
	public Node On( string kind, NodeHandler handler ) { (Handlers ??= new())[kind] = handler; return this; }

	internal Node On( string kind, Action<JsonNode?> handler ) =>
		On( kind, v => { handler( v ); return Task.CompletedTask; } );

	/// <summary>The node as the JSON the editor draws.</summary>
	public JsonObject ToJson()
	{
		var o = (JsonObject)Props.DeepClone();
		if ( Head != null )
		{
			var a = new JsonArray();
			foreach ( var k in Head ) a.Add( k.ToJson() );
			o["header"] = a;
		}
		if ( Kids != null )
		{
			var a = new JsonArray();
			foreach ( var k in Kids ) a.Add( k.ToJson() );
			o["children"] = a;
		}
		return o;
	}

	internal void CollectHandlers( Dictionary<(string id, string kind), NodeHandler> into )
	{
		if ( Handlers != null && Id is { } id )
			foreach ( var (kind, h) in Handlers ) into[(id, kind)] = h;
		if ( Head != null )
			foreach ( var k in Head ) k.CollectHandlers( into );
		if ( Kids != null )
			foreach ( var k in Kids ) k.CollectHandlers( into );
	}
}

/// <summary>A node with children: <c>column</c>, <c>row</c>, <c>scroll</c>.</summary>
public sealed class Container : Node
{
	internal Container( string t, IEnumerable<Node?> children ) : base( t )
	{
		Kids = new();
		foreach ( var c in children ) if ( c != null ) Kids.Add( c );
	}

	/// <summary>The space between children.</summary>
	public Container Gap( double gap ) { Props["gap"] = gap; return this; }

	/// <summary>Appends children (null entries are skipped, so <c>cond ? node : null</c> works).</summary>
	public Container Add( params Node?[] children )
	{
		foreach ( var c in children ) if ( c != null ) Kids!.Add( c );
		return this;
	}
}

public sealed class TextNode : Node
{
	internal TextNode( string text ) : base( "text" ) { Props["text"] = text; }
	public TextNode Style( string style ) { Props["style"] = style; return this; }
	public TextNode Title() => Style( "title" );
	public TextNode Dim() => Style( "dim" );
	public TextNode Mono() => Style( "mono" );
}

public sealed class ButtonNode : Node
{
	internal ButtonNode( string id, string text ) : base( "button" ) { Props["id"] = id; Props["text"] = text; }
	/// <summary><c>ghost</c> or <c>danger</c> (v0.1).</summary>
	public ButtonNode Style( string style ) { Props["style"] = style; return this; }
	public ButtonNode Ghost() => Style( "ghost" );
	public ButtonNode Danger() => Style( "danger" );
	public ButtonNode OnClick( Action handler ) { On( "click", _ => handler() ); return this; }
	public ButtonNode OnClick( Func<Task> handler ) { On( "click", _ => handler() ); return this; }
}

public sealed class ToggleNode : Node
{
	internal ToggleNode( string id, string text, bool value ) : base( "toggle" ) { Props["id"] = id; Props["text"] = text; Props["value"] = value; }
	/// <summary>The value differs across a multi-selection (v0.1).</summary>
	public ToggleNode Mixed( bool mixed = true ) { Props["mixed"] = mixed; return this; }
	public ToggleNode OnChange( Action<bool> handler ) { On( "change", v => handler( Wire.Bool( v ) ) ); return this; }
	public ToggleNode OnChange( Func<bool, Task> handler ) { On( "change", v => handler( Wire.Bool( v ) ) ); return this; }
}

public sealed class FieldNode : Node
{
	internal FieldNode( string id, string value ) : base( "field" ) { Props["id"] = id; Props["value"] = value; }
	public FieldNode Label( string label ) { Props["label"] = label; return this; }
	/// <summary>Shown while the field is empty (v0.1).</summary>
	public FieldNode Placeholder( string placeholder ) { Props["placeholder"] = placeholder; return this; }
	public FieldNode OnChange( Action<string> handler ) { On( "change", v => handler( Wire.Str( v ) ) ); return this; }
	public FieldNode OnChange( Func<string, Task> handler ) { On( "change", v => handler( Wire.Str( v ) ) ); return this; }
	public FieldNode OnSubmit( Action<string> handler ) { On( "submit", v => handler( Wire.Str( v ) ) ); return this; }
	public FieldNode OnSubmit( Func<string, Task> handler ) { On( "submit", v => handler( Wire.Str( v ) ) ); return this; }
}

public sealed class NumberNode : Node
{
	internal NumberNode( string t, string id, double value ) : base( t ) { Props["id"] = id; Props["value"] = value; }
	public NumberNode Label( string label ) { Props["label"] = label; return this; }
	public NumberNode Min( double min ) { Props["min"] = min; return this; }
	public NumberNode Max( double max ) { Props["max"] = max; return this; }
	public NumberNode Step( double step ) { Props["step"] = step; return this; }
	/// <summary>With <c>Min</c> and <c>Max</c>: a box to type in plus a track (v0.1).</summary>
	public NumberNode Slider( bool slider = true ) { Props["slider"] = slider; return this; }
	/// <summary>Whole numbers only (v0.1).</summary>
	public NumberNode Integer( bool integer = true ) { Props["integer"] = integer; return this; }
	/// <summary>The value differs across a multi-selection (v0.1).</summary>
	public NumberNode Mixed( bool mixed = true ) { Props["mixed"] = mixed; return this; }
	/// <summary>A <c>slider</c>'s width in points (v0.2): without it a slider inside a <c>row</c> gets no room.</summary>
	public NumberNode Width( double width ) { Props["width"] = width; return this; }
	public NumberNode OnChange( Action<double> handler ) { On( "change", v => handler( Wire.Num( v ) ) ); return this; }
	public NumberNode OnChange( Func<double, Task> handler ) { On( "change", v => handler( Wire.Num( v ) ) ); return this; }
}

public sealed class DropdownNode : Node
{
	internal DropdownNode( string id, IEnumerable<string> options, string value ) : base( "dropdown" )
	{
		Props["id"] = id; Props["options"] = Wire.Strings( options ); Props["value"] = value;
	}
	public DropdownNode Label( string label ) { Props["label"] = label; return this; }
	public DropdownNode OnChange( Action<string> handler ) { On( "change", v => handler( Wire.Str( v ) ) ); return this; }
	public DropdownNode OnChange( Func<string, Task> handler ) { On( "change", v => handler( Wire.Str( v ) ) ); return this; }
}

/// <summary>A <c>list</c> row: a plain string, or (v0.1) a text with a detail, a badge and more badges. Made with
/// <see cref="Ui.Item"/>; a string converts by itself.</summary>
public sealed class ListItem
{
	internal readonly JsonNode Json;
	internal ListItem( JsonNode json ) { Json = json; }
	public static implicit operator ListItem( string text ) => new( JsonValue.Create( text ) );
}

public sealed class ListNode : Node
{
	internal ListNode( string id, IEnumerable<string> items ) : base( "list" ) { Props["id"] = id; Props["items"] = Wire.Strings( items ); }
	internal ListNode( string id, IEnumerable<ListItem> items ) : base( "list" )
	{
		var a = new JsonArray();
		foreach ( var i in items ) a.Add( i.Json.DeepClone() );
		Props["id"] = id; Props["items"] = a;
	}
	public ListNode Selected( int? index ) { if ( index is { } i && i >= 0 ) Props["selected"] = i; else Props.Remove( "selected" ); return this; }
	/// <summary>Several selected rows (v0.1).</summary>
	public ListNode Selected( IEnumerable<int> indices )
	{
		var a = new JsonArray();
		foreach ( var i in indices ) a.Add( i );
		Props["selected"] = a;
		return this;
	}
	/// <summary>Cmd-click and Shift-click send <c>select</c> with a mode (v0.1): see <c>OnSelect( (index, mode) => ... )</c>.</summary>
	public ListNode Multi( bool multi = true ) { Props["multi"] = multi; return this; }
	public ListNode OnSelect( Action<int> handler ) { On( "select", v => handler( Index( v ) ) ); return this; }
	public ListNode OnSelect( Func<int, Task> handler ) { On( "select", v => handler( Index( v ) ) ); return this; }
	/// <summary>The row and how it was clicked: null for a plain click, <c>toggle</c> (Cmd) or <c>range</c> (Shift) on a <c>Multi</c> list.</summary>
	public ListNode OnSelect( Action<int, string?> handler ) { On( "select", v => handler( Index( v ), (string?)( v as JsonObject )?["mode"] ) ); return this; }

	static int Index( JsonNode? v ) => (int)Wire.Num( v is JsonObject o ? o["index"] : v );
}

/// <summary>A collapsible section (v0.1): children below a title row, <c>Header</c> nodes at the right of that row.</summary>
public sealed class SectionNode : Node
{
	internal SectionNode( string id, string title, IEnumerable<Node?> children ) : base( "section" )
	{
		Props["id"] = id; Props["title"] = title;
		Kids = new();
		foreach ( var c in children ) if ( c != null ) Kids.Add( c );
	}
	/// <summary>How it starts (default: open). The editor keeps the open state itself afterwards.</summary>
	public SectionNode Open( bool open = true ) { Props["open"] = open; return this; }
	/// <summary>Nodes drawn at the right of the title row: badges, toggles, buttons, a picker. Their handlers work.</summary>
	public SectionNode Header( params Node?[] nodes )
	{
		Head ??= new();
		foreach ( var n in nodes ) if ( n != null ) Head.Add( n );
		return this;
	}
	public SectionNode Add( params Node?[] children )
	{
		foreach ( var c in children ) if ( c != null ) Kids!.Add( c );
		return this;
	}
	/// <summary>The section was opened (true) or closed. For information: the editor draws it either way.</summary>
	public SectionNode OnToggle( Action<bool> handler ) { On( "toggle", v => handler( Wire.Bool( v ) ) ); return this; }
	public SectionNode OnToggle( Func<bool, Task> handler ) { On( "toggle", v => handler( Wire.Bool( v ) ) ); return this; }
}

/// <summary>A small coloured label (v0.1).</summary>
public sealed class BadgeNode : Node
{
	internal BadgeNode( string text, string? color ) : base( "badge" ) { Props["text"] = text; if ( color != null ) Props["color"] = color; }
	/// <summary>green, blue, purple, red, yellow, orange, gray or <c>#rrggbb</c> (the editor: green = GPU, blue = CPU, purple = Mixed).</summary>
	public BadgeNode Color( string color ) { Props["color"] = color; return this; }
}

/// <summary>Two to four numbers in a row (v0.1), each scrubbed by its label; <c>change</c> carries the whole array.</summary>
public sealed class VectorNode : Node
{
	internal VectorNode( string t, string id, IEnumerable<double> value ) : base( t ) { Props["id"] = id; Props["value"] = Wire.Numbers( value ); }
	public VectorNode Label( string label ) { Props["label"] = label; return this; }
	/// <summary>The numbers' own labels (default X Y Z W).</summary>
	public VectorNode Labels( params string[] labels ) { Props["labels"] = Wire.Strings( labels ); return this; }
	/// <summary>The change per pixel of scrubbing (default 0.01).</summary>
	public VectorNode Step( double step ) { Props["step"] = step; return this; }
	public VectorNode Min( double min ) { Props["min"] = min; return this; }
	public VectorNode Max( double max ) { Props["max"] = max; return this; }
	/// <summary>Which numbers differ across a multi-selection (shown as a dash).</summary>
	public VectorNode Mixed( params bool[] mixed )
	{
		var a = new JsonArray();
		foreach ( var m in mixed ) a.Add( m );
		Props["mixed"] = a;
		return this;
	}
	public VectorNode OnChange( Action<double[]> handler ) { On( "change", v => handler( Wire.Doubles( v ) ) ); return this; }
	public VectorNode OnChange( Func<double[], Task> handler ) { On( "change", v => handler( Wire.Doubles( v ) ) ); return this; }
}

/// <summary>A <c>picker</c> option: a plain string, or a value with what its row shows. Made with <see cref="Ui.Option"/>;
/// a string converts by itself.</summary>
public sealed class PickerOption
{
	internal readonly JsonNode Json;
	internal PickerOption( JsonNode json ) { Json = json; }
	public static implicit operator PickerOption( string text ) => new( JsonValue.Create( text ) );
}

/// <summary>A button that opens a searchable list (v0.1); <c>change</c> carries the chosen option's value.</summary>
public sealed class PickerNode : Node
{
	internal PickerNode( string id, string text, IEnumerable<PickerOption> options ) : base( "picker" )
	{
		var a = new JsonArray();
		foreach ( var o in options ) a.Add( o.Json.DeepClone() );
		Props["id"] = id; Props["text"] = text; Props["options"] = a;
	}
	public PickerNode Label( string label ) { Props["label"] = label; return this; }
	/// <summary>A search box that filters the options (default: on).</summary>
	public PickerNode Search( bool search = true ) { Props["search"] = search; return this; }
	public PickerNode Placeholder( string placeholder ) { Props["placeholder"] = placeholder; return this; }
	public PickerNode Wide( bool wide = true ) { Props["wide"] = wide; return this; }
	public PickerNode OnChange( Action<string> handler ) { On( "change", v => handler( Wire.Str( v ) ) ); return this; }
	public PickerNode OnChange( Func<string, Task> handler ) { On( "change", v => handler( Wire.Str( v ) ) ); return this; }
}

/// <summary>A read-only labelled value in line with the editable rows (v0.1).</summary>
public sealed class ValueNode : Node
{
	internal ValueNode( string label, string text ) : base( "value" ) { Props["label"] = label; Props["text"] = text; }
	/// <summary><c>live</c>, <c>warn</c> or <c>dim</c>.</summary>
	public ValueNode Style( string style ) { Props["style"] = style; return this; }
	public ValueNode Live() => Style( "live" );
	public ValueNode Warn() => Style( "warn" );
	public ValueNode Dim() => Style( "dim" );
	public ValueNode Badge( string badge, string? color = null )
	{
		Props["badge"] = badge;
		if ( color != null ) Props["color"] = color;
		return this;
	}
	public ValueNode Color( string color ) { Props["color"] = color; return this; }
}

/// <summary>
/// The builders of the UI vocabulary, named after the wire types. With <c>using static Agpu.Editor.Ui;</c> (the
/// plugin props add it) a view reads as a tree:
/// <code>
/// Column(
///     Text( "Hello" ).Title(),
///     Button( "inc", "+1" ).OnClick( () => State.Count++ ) );
/// </code>
/// Argument order is the same in every A&amp;GPU SDK: the id first, then the main property; optional properties are
/// fluent methods on the node.
/// </summary>
public static class Ui
{
	public static Container Column( params Node?[] children ) => new( "column", children );
	public static Container Column( IEnumerable<Node?> children ) => new( "column", children );
	public static Container Row( params Node?[] children ) => new( "row", children );
	public static Container Row( IEnumerable<Node?> children ) => new( "row", children );
	public static Container Scroll( params Node?[] children ) => new( "scroll", children );
	public static TextNode Text( string text ) => new( text );
	public static ButtonNode Button( string id, string text ) => new( id, text );
	public static ToggleNode Toggle( string id, string text, bool value ) => new( id, text, value );
	public static FieldNode Field( string id, string value ) => new( id, value );
	public static NumberNode Number( string id, double value ) => new( "number", id, value );
	public static NumberNode Slider( string id, double value, double min, double max ) => new NumberNode( "slider", id, value ).Min( min ).Max( max );
	public static DropdownNode Dropdown( string id, IEnumerable<string> options, string value ) => new( id, options, value );
	public static ListNode List( string id, IEnumerable<string> items ) => new( id, items );
	/// <summary>A list whose rows are <see cref="Item"/>s (strings convert by themselves).</summary>
	public static ListNode List( string id, IEnumerable<ListItem> items ) => new( id, items );
	public static Node Separator() => new( "separator" );

	// ---- v0.1 vocabulary ----

	public static SectionNode Section( string id, string title, params Node?[] children ) => new( id, title, children );
	public static SectionNode Section( string id, string title, IEnumerable<Node?> children ) => new( id, title, children );
	public static BadgeNode Badge( string text, string? color = null ) => new( text, color );
	public static VectorNode Vector( string id, IEnumerable<double> value ) => new( "vector", id, value );
	public static VectorNode Vector( string id, params double[] value ) => new( "vector", id, value );
	/// <summary>A colour swatch: <c>[r, g, b]</c> or <c>[r, g, b, a]</c>, 0..1; <c>change</c> carries an array of the same length.</summary>
	public static VectorNode Color( string id, IEnumerable<double> value ) => new( "color", id, value );
	public static VectorNode Color( string id, params double[] value ) => new( "color", id, value );
	/// <summary><paramref name="text"/> is the caption: the current choice, or an action such as "Add component".</summary>
	public static PickerNode Picker( string id, string text, IEnumerable<PickerOption> options ) => new( id, text, options );
	public static PickerNode Picker( string id, string text, IEnumerable<string> options ) => new( id, text, options.Select( o => (PickerOption)o ) );
	public static PickerNode Picker( string id, string text, params PickerOption[] options ) => new( id, text, options );
	public static ValueNode Value( string label, string text ) => new( label, text );
	/// <summary>Takes the free room of a row.</summary>
	public static Node Spacer() => new( "spacer" );

	/// <summary>A <c>list</c> row with more than its text.</summary>
	public static ListItem Item( string text, string? detail = null, string? badge = null, string? color = null, params BadgeNode[] badges )
	{
		var o = new JsonObject { ["text"] = text };
		if ( detail != null ) o["detail"] = detail;
		if ( badge != null ) o["badge"] = badge;
		if ( color != null ) o["color"] = color;
		if ( badges.Length > 0 )
		{
			var a = new JsonArray();
			foreach ( var b in badges )
			{
				var one = new JsonObject { ["text"] = b.Props["text"]?.DeepClone() };
				if ( b.Props["color"] is { } c ) one["color"] = c.DeepClone();
				a.Add( one );
			}
			o["badges"] = a;
		}
		return new ListItem( o );
	}

	/// <summary>A <c>picker</c> option: the value its <c>change</c> event carries, and what the row shows.</summary>
	public static PickerOption Option( string value, string? text = null, string? detail = null, string? badge = null, string? color = null )
	{
		var o = new JsonObject { ["value"] = value, ["text"] = text ?? value };
		if ( detail != null ) o["detail"] = detail;
		if ( badge != null ) o["badge"] = badge;
		if ( color != null ) o["color"] = color;
		return new PickerOption( o );
	}

	/// <summary>A raw node: any type and properties, for vocabulary newer than this SDK (<c>Node( "gauge", "g" ).Prop( "value", 3 )</c>).</summary>
	public static Node Node( string t, string? id = null ) => Custom( t, id );

	/// <summary>A node of a type this SDK has no builder for yet.</summary>
	public static Node Custom( string t, string? id = null )
	{
		var n = new Node( t );
		if ( id != null ) n.Props["id"] = id;
		return n;
	}
}

internal static class Wire
{
	public static bool Bool( JsonNode? v ) => v is JsonValue j && j.TryGetValue<bool>( out var b ) && b;
	public static string Str( JsonNode? v ) => v is JsonValue j && j.TryGetValue<string>( out var s ) ? s : v?.ToJsonString() ?? "";
	public static double Num( JsonNode? v ) => NumOrNull( v ) ?? 0;
	public static long Long( JsonNode? v ) => (long)Num( v );
	public static string? StrOrNull( JsonNode? v ) => v is JsonValue j && j.TryGetValue<string>( out var s ) ? s : null;
	/// <summary>A number, whatever it holds: a parsed JSON number, or an int / long / float / decimal a plugin put in a node.</summary>
	public static double? NumOrNull( JsonNode? v ) =>
		v is JsonValue j && j.GetValueKind() == System.Text.Json.JsonValueKind.Number
		&& double.TryParse( j.ToJsonString(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d ) ? d : null;
	public static JsonArray Strings( IEnumerable<string> items )
	{
		var a = new JsonArray();
		foreach ( var s in items ) a.Add( s );
		return a;
	}
	public static JsonArray Numbers( IEnumerable<double> items )
	{
		var a = new JsonArray();
		foreach ( var n in items ) a.Add( n );
		return a;
	}
	public static double[] Doubles( JsonNode? v )
	{
		if ( v is not JsonArray a ) return [];
		var r = new double[a.Count];
		for ( int i = 0; i < r.Length; i++ ) r[i] = Num( a[i] );
		return r;
	}
	public static List<string> StringList( JsonNode? v )
	{
		var r = new List<string>();
		if ( v is JsonArray a ) foreach ( var s in a ) r.Add( Str( s ) );
		return r;
	}
}
