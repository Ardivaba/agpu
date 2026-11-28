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
	internal Dictionary<string, NodeHandler>? Handlers;

	internal Node( string t ) { Props["t"] = t; }

	/// <summary>The node's type (<c>t</c>).</summary>
	public string Type => (string)Props["t"]!;

	/// <summary>The node's id, or null. Required on anything that sends events; must be stable between renders.</summary>
	public string? Id => (string?)Props["id"];

	/// <summary>Sets any property by its wire name. For vocabulary newer than this SDK.</summary>
	public Node Prop( string name, JsonNode? value ) { Props[name] = value; return this; }

	/// <summary>Attaches a handler for an event kind by its wire name (<c>click</c>, <c>change</c>, <c>select</c>, <c>submit</c>).</summary>
	public Node On( string kind, NodeHandler handler ) { (Handlers ??= new())[kind] = handler; return this; }

	internal Node On( string kind, Action<JsonNode?> handler ) =>
		On( kind, v => { handler( v ); return Task.CompletedTask; } );

	/// <summary>The node as the JSON the editor draws.</summary>
	public JsonObject ToJson()
	{
		var o = (JsonObject)Props.DeepClone();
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
	public ButtonNode OnClick( Action handler ) { On( "click", _ => handler() ); return this; }
	public ButtonNode OnClick( Func<Task> handler ) { On( "click", _ => handler() ); return this; }
}

public sealed class ToggleNode : Node
{
	internal ToggleNode( string id, string text, bool value ) : base( "toggle" ) { Props["id"] = id; Props["text"] = text; Props["value"] = value; }
	public ToggleNode OnChange( Action<bool> handler ) { On( "change", v => handler( Wire.Bool( v ) ) ); return this; }
	public ToggleNode OnChange( Func<bool, Task> handler ) { On( "change", v => handler( Wire.Bool( v ) ) ); return this; }
}

public sealed class FieldNode : Node
{
	internal FieldNode( string id, string value ) : base( "field" ) { Props["id"] = id; Props["value"] = value; }
	public FieldNode Label( string label ) { Props["label"] = label; return this; }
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

public sealed class ListNode : Node
{
	internal ListNode( string id, IEnumerable<string> items ) : base( "list" ) { Props["id"] = id; Props["items"] = Wire.Strings( items ); }
	public ListNode Selected( int? index ) { if ( index is { } i && i >= 0 ) Props["selected"] = i; else Props.Remove( "selected" ); return this; }
	public ListNode OnSelect( Action<int> handler ) { On( "select", v => handler( (int)Wire.Num( v ) ) ); return this; }
	public ListNode OnSelect( Func<int, Task> handler ) { On( "select", v => handler( (int)Wire.Num( v ) ) ); return this; }
}

/// <summary>
/// The builders of the UI vocabulary, named after the wire types. With <c>using static Agpu.Editor.Ui;</c> (the
/// plugin props add it) a view reads as a tree:
/// <code>
/// Column(
///     Text( "Hello" ).Title(),
///     Button( "inc", "+1" ).OnClick( () => State.Count++ ) );
/// </code>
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
	public static Node Separator() => new( "separator" );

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
	public static double Num( JsonNode? v ) => v is JsonValue j && j.TryGetValue<double>( out var d ) ? d : 0;
	public static JsonArray Strings( IEnumerable<string> items )
	{
		var a = new JsonArray();
		foreach ( var s in items ) a.Add( s );
		return a;
	}
}
