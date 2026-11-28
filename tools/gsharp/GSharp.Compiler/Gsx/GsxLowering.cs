using System.Globalization;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace GSharp.Gsx;

/// <summary>
/// GSX → GPU#: every JSX element of a .gsx file becomes the statements that build it with the runtime
/// (Sandbox.Gpu.Gsx, sgpu_gsx.glsl). The rest of the file is GPU# and passes through; #line directives keep its
/// positions, so the compiler's errors point into the .gsx file. See docs/gsx.md.
/// </summary>
sealed class GsxLowering
{
	public readonly string Text;
	readonly string _shown;
	readonly GsxCss _css;
	readonly Func<string, int> _font;
	readonly List<GsDiagnostic> _diagnostics;
	readonly List<int> _lines = new() { 0 };
	int _vars;

	GsxLowering( string text, string shown, GsxCss css, Func<string, int> font, List<GsDiagnostic> diagnostics )
	{
		Text = text;
		_shown = shown;
		_css = css;
		_font = font;
		_diagnostics = diagnostics;
		for ( int i = 0; i < text.Length; i++ )
			if ( text[i] == '\n' ) _lines.Add( i + 1 );
	}

	public static string Lower( string text, string shown, GsxCss css, Func<string, int> font, List<GsDiagnostic> diagnostics )
	{
		var l = new GsxLowering( text, shown, css, font, diagnostics );
		var file = new GsxScanner( text, l.Error ).ScanFile();
		return l.Render( new Rewriter( l, file, RewriteMode.File, null ).All() );
	}

	// ---------------------------------------------------------------- diagnostics, names

	(int Line, int Column) Position( int at )
	{
		int line = _lines.BinarySearch( at );
		if ( line < 0 ) line = ~line - 1;
		return (line + 1, at - _lines[line] + 1);
	}

	public void Error( int at, string message ) => Report( at, Severity.Error, message );
	public void Warning( int at, string message ) => Report( at, Severity.Warning, message );

	void Report( int at, Severity severity, string message )
	{
		var (line, column) = Position( at );
		_diagnostics.Add( new GsDiagnostic( _shown, line, column, severity, message ) );
	}

	public string NewVar() => "__e" + (_vars++).ToString( CultureInfo.InvariantCulture );

	/// <summary>The identity of a call site: stable while the method's elements and hooks before it stay.</summary>
	public string Key( FunctionCtx fn, string key )
	{
		var site = GsProject.Fnv1a( _shown + "#" + fn.Name + "#" + fn.Sites++ );
		return $"Gsx.Key( {fn.ScopeVar}, 0x{site:x8}u{(key is null ? "" : ", " + key)} )";
	}

	Frag KeyFrag( FunctionCtx fn, Frag key )
	{
		if ( key is null ) return new Frag().G( Key( fn, null ) );
		var text = Key( fn, "\u0001" ).Split( '\u0001' );
		return new Frag().G( text[0] ).A( key ).G( text[1] );
	}

	static string Quote( string s )
	{
		var sb = new StringBuilder( "\"" );
		foreach ( var c in s )
			sb.Append( c switch { '\\' => "\\\\", '"' => "\\\"", '\n' => "\\n", '\r' => "", '\t' => " ", _ => c.ToString() } );
		return sb.Append( '"' ).ToString();
	}

	// ---------------------------------------------------------------- output

	/// <summary>The lowered file: every stretch of the .gsx file starts a line under a #line that maps it back.</summary>
	string Render( Frag frag )
	{
		var sb = new StringBuilder();
		var file = _shown.Replace( "\\", "/" ).Replace( "\"", "" );
		foreach ( var (gen, start, end) in frag.Pieces )
		{
			if ( gen is not null ) { sb.Append( gen ); continue; }
			if ( sb.Length > 0 && sb[^1] != '\n' ) sb.Append( '\n' );
			var (l0, c0) = Position( start );
			var (l1, c1) = Position( end );
			if ( l1 == l0 && c1 <= c0 ) c1 = c0 + 1;
			sb.Append( CultureInfo.InvariantCulture, $"#line ({l0},{c0})-({l1},{c1}) \"{file}\"\n" );
			sb.Append( Text, start, end - start );
		}
		return sb.ToString();
	}

	// ---------------------------------------------------------------- embedded code

	Frag Expr( CodeSpan code, FunctionCtx fn, Frag pre, out Rewriter rw )
	{
		rw = new Rewriter( this, code, RewriteMode.Expression, fn );
		if ( rw.Root is null ) { Error( code.Start, "an expression is expected here" ); return new Frag().G( "default" ); }
		if ( rw.Failed ) return new Frag().O( code.Start, code.End );
		pre.A( rw.RootPre() );
		return rw.Slice( rw.Root );
	}

	Frag AttrValue( JsxAttr attr, FunctionCtx fn, Frag pre ) => attr.Kind switch
	{
		JsxAttrKind.Flag => new Frag().G( "true" ),
		JsxAttrKind.String => new Frag().G( Quote( attr.Text ) ),
		_ => Expr( attr.Code, fn, pre, out _ ),
	};

	static ExpressionSyntax Unparen( ExpressionSyntax e )
	{
		while ( e is ParenthesizedExpressionSyntax p ) e = p.Expression;
		return e;
	}

	static bool IsString( ExpressionSyntax e, out string value )
	{
		value = null;
		if ( e is not LiteralExpressionSyntax lit || !lit.IsKind( SyntaxKind.StringLiteralExpression ) ) return false;
		value = lit.Token.ValueText;
		return true;
	}

	// ---------------------------------------------------------------- elements

	static readonly HashSet<string> RowTags = new( StringComparer.Ordinal )
	{
		"span", "p", "label", "b", "strong", "i", "em", "a", "small", "h1", "h2", "h3", "h4", "h5", "h6", "button", "li", "row",
	};

	/// <summary>The statements that build an element into the variable <paramref name="v"/>.</summary>
	public Frag Element( JsxElement el, string v, FunctionCtx fn )
	{
		var f = new Frag();
		if ( el.Name is null )
		{
			f.G( $"Element {v} = Gsx.Fragment();\n" );
			Children( el, v, fn, f );
			return f;
		}
		return el.IsComponent ? Component( el, v, fn, f ) : HostElement( el, v, fn, f );
	}

	Frag Component( JsxElement el, string v, FunctionCtx fn, Frag f )
	{
		var args = new List<Frag>();
		Frag key = null;
		foreach ( var attr in el.Attrs )
		{
			if ( attr.Name == "key" ) { key = AttrValue( attr, fn, f ); continue; }
			if ( !SyntaxFacts.IsValidIdentifier( attr.Name ) ) { Error( attr.Start, $"'{attr.Name}' can't be a parameter of {el.Name}" ); continue; }
			args.Add( new Frag().G( attr.Name + ": " ).A( AttrValue( attr, fn, f ) ) );
		}
		if ( el.Children.Any( c => c is not JsxText t || t.Value.Trim().Length > 0 ) )
		{
			var c = NewVar();
			f.G( $"Element {c} = Gsx.Fragment();\n" );
			Children( el, c, fn, f );
			args.Add( new Frag().G( "children: " + c ) );
		}
		f.G( "Gsx.Enter( " ).A( KeyFrag( fn, key ) ).G( " );\n" );
		f.G( $"Element {v} = " ).O( el.NameStart, el.NameStart + el.Name.Length ).G( "( " );
		for ( int i = 0; i < args.Count; i++ ) f.G( i > 0 ? ", " : "" ).A( args[i] );
		return f.G( " );\n" );
	}

	abstract record ClassPlan;
	sealed record ClassNames( List<string> Names ) : ClassPlan;
	sealed record ClassChoice( string Test, ClassPlan Then, ClassPlan Else ) : ClassPlan;

	/// <summary>An attribute's value where no element may be built: the setters after it fill the element opened last.</summary>
	Frag Plain( JsxAttr attr, FunctionCtx fn )
	{
		var pre = new Frag();
		var value = AttrValue( attr, fn, pre );
		if ( !pre.IsEmpty ) Error( attr.Start, $"an element can't be built inside '{attr.Name}': build it before, in a variable" );
		return value;
	}

	static readonly HashSet<string> Events = new( StringComparer.Ordinal ) { "onClick", "onPress", "onMouseDown", "onMouseEnter", "onMouseLeave", "onChange", "onInput", "onDrop", "onDragOver", "onContextMenu", "draggable" };

	bool HasStates( ClassPlan plan ) => plan switch
	{
		ClassNames names => names.Names.Any( n => _css.Find( "." + n )?.States.Count > 0 ),
		ClassChoice choice => HasStates( choice.Then ) || HasStates( choice.Else ),
		_ => false,
	};

	Frag HostElement( JsxElement el, string v, FunctionCtx fn, Frag f )
	{
		var tag = el.Name;
		var type = el.Attr( "type" )?.Text;
		var kind = tag switch
		{
			"button" => "Button",
			"img" => "Image",
			"input" => type switch { "range" => "Range", "checkbox" => "Checkbox", "text" or null => "Entry", _ => null },
			_ => "Box",
		};
		if ( kind is null )
		{
			Error( el.Start, "<input> is a slider (type=\"range\"), a switch (type=\"checkbox\") or a text field (type=\"text\")" );
			kind = "Box";
		}
		Frag key = el.Attr( "key" ) is JsxAttr keyAttr ? AttrValue( keyAttr, fn, f ) : null;

		// what the class attributes choose between is known before the element is opened: from there to its
		// children every setter fills it
		var plans = new List<ClassPlan>();
		foreach ( var attr in el.Attrs )
		{
			if ( attr.Name is "class" or "className" ) plans.Add( ClassAttr( attr, fn, f ) );
			else if ( attr.Name.StartsWith( "class:", StringComparison.Ordinal ) )
			{
				var test = NewVar() + "c";
				f.G( $"bool {test} = " ).A( Plain( attr, fn ) ).G( ";\n" );
				plans.Add( new ClassChoice( test, new ClassNames( new List<string> { attr.Name[6..] } ), new ClassNames( new List<string>() ) ) );
				if ( _css.Find( "." + attr.Name[6..] ) is null ) Warning( attr.Start, $"no stylesheet rule for class '{attr.Name[6..]}'" );
			}
		}
		plans.RemoveAll( p => p is null );
		var id = el.Attr( "id" ) is { Kind: JsxAttrKind.String } idAttr ? "#" + idAttr.Text : null;

		f.G( $"Element {v} = Gsx.Open( Gsx.K.{kind}, " ).A( KeyFrag( fn, key ) ).G( " );\n" );
		if ( RowTags.Contains( tag ) ) f.G( "Gsx.SetE( Gsx.E.Row, 1 );\n" );
		switch ( tag )
		{
			case "button": f.G( "Gsx.SetE( Gsx.E.Justify, 1 ); Gsx.SetE( Gsx.E.Align, 2 );\n" ); break;
			case "p": f.G( "Gsx.SetE( Gsx.E.Wrap, 1 );\n" ); break;
			case "b": case "strong": f.G( "Gsx.SetF( Gsx.N.FontWeight, 1f );\n" ); break;
			case "h1": f.G( "Gsx.SetF( Gsx.N.FontSize, 48f ); Gsx.SetF( Gsx.N.FontWeight, 1f );\n" ); break;
			case "h2": f.G( "Gsx.SetF( Gsx.N.FontSize, 36f ); Gsx.SetF( Gsx.N.FontWeight, 1f );\n" ); break;
			case "h3": f.G( "Gsx.SetF( Gsx.N.FontSize, 28f ); Gsx.SetF( Gsx.N.FontWeight, 1f );\n" ); break;
		}
		// a text field as it comes: a dark box with a border, its text on one line; the stylesheet's rules follow
		if ( kind == "Entry" )
			f.G( "Gsx.SetE( Gsx.E.Row, 1 ); Gsx.SetE( Gsx.E.Align, 2 ); Gsx.SetE( Gsx.E.Clip, 1 ); Gsx.SetL( Gsx.N.Height, 48f ); Gsx.SetEdges( Gsx.N.Padding, 14f, 0f, 14f, 0f );\n"
				+ "Gsx.SetC( Gsx.N.Background, new Color( 0.04f, 0.05f, 0.07f, 0.9f ) ); Gsx.SetF( Gsx.N.BorderWidth, 1f ); Gsx.SetC( Gsx.N.BorderColor, new Color( 1f, 1f, 1f, 0.16f ) ); Gsx.SetF( Gsx.N.BorderRadius, 6f );\n" );

		// stylesheet rules: the tag's, the classes' in stylesheet order, the id's; then their states
		void Rules( int phase )
		{
			Rule( tag, phase, v, f );
			foreach ( var plan in plans ) Classes( plan, phase, v, f );
			if ( id is not null ) Rule( id, phase, v, f );
		}
		Rules( 0 );
		foreach ( var attr in el.Attrs )
		{
			if ( attr.Name == "disabled" ) f.G( "Gsx.SetE( Gsx.E.Disabled, " ).A( Plain( attr, fn ) ).G( " );\n" );
			else if ( attr.Name == "hidden" ) f.G( "Gsx.SetE( Gsx.E.Hidden, " ).A( Plain( attr, fn ) ).G( " );\n" );
		}
		// one question to the runtime per element that reacts: its state rules and handlers read the answer
		bool reacts = _css.Find( tag )?.States.Count > 0 || (id is not null && _css.Find( id )?.States.Count > 0)
			|| plans.Any( HasStates ) || el.Attrs.Any( x => Events.Contains( x.Name ) ) || kind == "Entry";
		var state = v + "s";
		if ( reacts )
		{
			f.G( $"uint {state} = Gsx.{(kind == "Entry" ? "Entry" : "Interact")}( {v} );\n" );
			Rules( 1 );
		}

		JsxAttr enter = null, leave = null;
		foreach ( var attr in el.Attrs )
		{
			var name = attr.Name;
			if ( name is "key" or "class" or "className" or "id" or "type" or "disabled" or "hidden" || name.StartsWith( "class:", StringComparison.Ordinal ) ) continue;
			switch ( name )
			{
				case "style": Style( attr, v, fn, f ); continue;
				case "src": f.G( "Gsx.Image( " ).A( Plain( attr, fn ) ).G( " );\n" ); continue;
				case "value" when kind == "Entry": continue;
				case "checked": f.G( "Gsx.SetF( Gsx.N.Value, (" ).A( Plain( attr, fn ) ).G( ") ? 1f : 0f );\n" ); continue;
				case "tabIndex": case "tabindex": f.G( "Gsx.SetE( Gsx.E.Focusable, 1 );\n" ); continue;
				case "modal":
					// a menu: the UI keeps the keyboard focus and the player hands the pointer over while it is shown
					if ( attr.Kind == JsxAttrKind.Flag ) f.G( "Ui.BeginModal();\n" );
					else f.G( "if ( " ).A( Plain( attr, fn ) ).G( " ) Ui.BeginModal();\n" );
					continue;
				case "onClick": Handler( attr, $"Gsx.Clicked( {state} )", null, fn, f ); continue;
				case "draggable": f.G( $"Gsx.Draggable( {state}, " ).A( Plain( attr, fn ) ).G( " );\n" ); continue;
				case "onDrop":
					// the payload, and where on the element it was dropped
					f.G( "Gsx.Track();\n" );
					Handler( attr, $"Gsx.Dropped( {state} )", "Gsx.DragPayload", fn, f, $"Gsx.Local( {state} )" );
					continue;
				case "onDragOver":
					// every frame something is dragged over the element: what, and where on it
					f.G( "Gsx.Track();\n" );
					Handler( attr, $"Gsx.DragOver( {state} )", "Gsx.DragPayload", fn, f, $"Gsx.Local( {state} )" );
					continue;
				case "onContextMenu":
					f.G( "Gsx.Track();\n" );
					Handler( attr, $"Gsx.RightClicked( {state} )", $"Gsx.Local( {state} )", fn, f );
					continue;
				case "uv": f.G( "Gsx.Uv( " ).A( Plain( attr, fn ) ).G( " );\n" ); continue;
				case "onPress": case "onMouseDown": Handler( attr, $"Gsx.Pressed( {state} )", null, fn, f ); continue;
				case "onMouseEnter": enter = attr; continue;
				case "onMouseLeave": leave = attr; continue;
				case "onChange":
				case "onInput":
					if ( kind == "Range" ) Handler( attr, $"Gsx.Changed( {state} )", $"Gsx.Value( {state} )", fn, f );
					else if ( kind == "Entry" ) Handler( attr, $"Gsx.Changed( {state} )", $"Gsx.EntryText( {state} )", fn, f );
					else if ( kind == "Checkbox" ) Handler( attr, $"Gsx.Changed( {state} )", $"Gsx.Checked( {state} )", fn, f );
					else Error( attr.Start, $"{name} works on an <input>" );
					continue;
				case "title": case "alt": case "href": case "role": case "name": case "htmlFor": case "for": case "placeholder": continue;
			}
			if ( name.StartsWith( "aria-", StringComparison.Ordinal ) || name.StartsWith( "data-", StringComparison.Ordinal ) ) continue;
			if ( name.Length > 2 && name.StartsWith( "on", StringComparison.Ordinal ) && char.IsUpper( name[2] ) )
			{
				Error( attr.Start, $"'{name}' isn't an event GSX has: use onClick, onPress, onMouseEnter, onMouseLeave, onChange, onDrop or onContextMenu" );
				continue;
			}
			var css = GsxProps.CssName( name );
			if ( GsxProps.Find( css ) is null ) { Warning( attr.Start, $"<{tag}> has no attribute or style '{name}'" ); continue; }
			if ( attr.Kind == JsxAttrKind.Flag ) { Error( attr.Start, $"'{name}' needs a value" ); continue; }
			if ( attr.Kind == JsxAttrKind.String ) StyleText( css, attr.Text, attr.ValueStart, v, f );
			else StyleCode( css, attr.Code, v, fn, f );
		}
		if ( enter is not null || leave is not null )
		{
			var edge = NewVar() + "h";
			f.G( $"int {edge} = Gsx.HoverEdge( {state} );\n" );
			if ( enter is not null ) Handler( enter, $"{edge} == 1", null, fn, f );
			if ( leave is not null ) Handler( leave, $"{edge} == 2", null, fn, f );
		}

		if ( kind == "Entry" )
		{
			// a controlled field: the value it is given, after the handler had its say; then what it shows
			if ( el.Attr( "value" ) is JsxAttr value ) f.G( $"Gsx.EntryValue( {state}, " ).A( Plain( value, fn ) ).G( " );\n" );
			f.G( $"Gsx.EntryShow( {v}, {state}, " );
			if ( el.Attr( "placeholder" ) is JsxAttr hint && hint.Kind != JsxAttrKind.Flag ) f.A( Plain( hint, fn ) );
			else f.G( "\"\"" );
			f.G( " );\n" );
			return f;
		}
		Children( el, v, fn, f );
		return f;
	}

	void Rule( string selector, int phase, string v, Frag f )
	{
		var c = _css.Find( selector );
		if ( c is null ) return;
		if ( phase == 0 ) f.G( $"{GsxCss.TypeName}.B_{c.Method}();\n" );
		else if ( c.States.Count > 0 ) f.G( $"{GsxCss.TypeName}.S_{c.Method}( {v}s );\n" );
	}

	void Classes( ClassPlan plan, int phase, string v, Frag f )
	{
		if ( plan is ClassNames names )
		{
			foreach ( var c in names.Names.Select( n => _css.Find( "." + n ) ).Where( c => c is not null ).OrderBy( c => c.Order ) )
				Rule( c.Selector, phase, v, f );
			return;
		}
		var choice = (ClassChoice)plan;
		var then = new Frag();
		var other = new Frag();
		Classes( choice.Then, phase, v, then );
		Classes( choice.Else, phase, v, other );
		if ( then.IsEmpty && other.IsEmpty ) return;
		f.G( $"if ( {choice.Test} )\n{{\n" ).A( then ).G( "}\n" );
		if ( !other.IsEmpty ) f.G( "else\n{\n" ).A( other ).G( "}\n" );
	}

	ClassNames ClassList( string text, int at )
	{
		var names = text.Split( new[] { ' ', '\t', '\n', '\r' }, StringSplitOptions.RemoveEmptyEntries ).ToList();
		foreach ( var n in names )
			if ( _css.Find( "." + n ) is null ) Warning( at, $"no stylesheet rule for class '{n}'" );
		return new ClassNames( names );
	}

	ClassPlan ClassAttr( JsxAttr attr, FunctionCtx fn, Frag f )
	{
		if ( attr.Kind == JsxAttrKind.String ) return ClassList( attr.Text, attr.ValueStart );
		if ( attr.Kind == JsxAttrKind.Flag ) return null;
		var rw = new Rewriter( this, attr.Code, RewriteMode.Expression, fn );
		ClassPlan Plan( ExpressionSyntax e )
		{
			e = Unparen( e );
			if ( IsString( e, out var text ) ) return ClassList( text, attr.ValueStart );
			if ( e is ConditionalExpressionSyntax c )
			{
				var test = NewVar() + "c";
				f.G( $"bool {test} = " ).A( rw.Slice( c.Condition ) ).G( ";\n" );
				return new ClassChoice( test, Plan( c.WhenTrue ), Plan( c.WhenFalse ) );
			}
			Error( attr.ValueStart, "class takes names in a string, or a choice of them: class={open ? \"panel open\" : \"panel\"}; or use class:open={open}" );
			return new ClassNames( new List<string>() );
		}
		if ( rw.Root is null || rw.Failed ) { Error( attr.ValueStart, "class takes names in a string" ); return null; }
		f.A( rw.RootPre() );
		return Plan( (ExpressionSyntax)rw.Root );
	}

	// ---------------------------------------------------------------- styles

	void StyleText( string css, string value, int at, string v, Frag f )
	{
		var lines = new List<string>();
		if ( !GsxProps.Apply( css, value, v, null, _font, lines, out var error ) ) { Error( at, error ); return; }
		if ( lines.Count > 0 ) f.G( string.Join( " ", lines ) + "\n" );
	}

	void StyleCode( string css, CodeSpan code, string v, FunctionCtx fn, Frag f )
	{
		var prop = GsxProps.Find( css );
		if ( prop is null ) { Error( code.Start, $"'{css}' isn't a style property GSX knows" ); return; }
		var rw = new Rewriter( this, code, RewriteMode.Expression, fn );
		if ( rw.Root is null ) { Error( code.Start, $"'{css}' needs a value" ); return; }
		if ( rw.Failed ) { f.O( code.Start, code.End ).G( ";\n" ); return; }
		if ( !rw.RootPre().IsEmpty ) { Error( code.Start, $"an element can't be built inside the style '{css}': build it before, in a variable" ); return; }
		var root = Unparen( (ExpressionSyntax)rw.Root );
		if ( IsString( root, out var text ) ) { StyleText( css, text, code.Start, v, f ); return; }
		// a computed background is a colour (a gradient is written as a string)
		if ( css == "background" ) prop = GsxProps.Find( "background-color" );

		bool failed = false;
		Frag Value( ExpressionSyntax e )
		{
			e = Unparen( e );
			if ( IsString( e, out var literal ) )
			{
				if ( GsxProps.Literal( prop, literal, _font, out var expr, out var error ) ) return new Frag().G( expr );
				Error( code.Start, error );
				failed = true;
				return new Frag().G( "default" );
			}
			if ( e is ConditionalExpressionSyntax c && prop.Kind is not (PropKind.Composite or PropKind.Edges) )
				return new Frag().G( "(" ).A( rw.Slice( c.Condition ) ).G( " ? " ).A( Value( c.WhenTrue ) ).G( " : " ).A( Value( c.WhenFalse ) ).G( ")" );
			return rw.Slice( e );
		}
		var value = Value( root );
		if ( failed ) return;
		var lines = new List<string>();
		if ( !GsxProps.ApplyExpression( prop, v, "\u0001", lines, out var problem ) ) { Error( code.Start, problem ); return; }
		foreach ( var line in lines )
		{
			var parts = line.Split( '\u0001' );
			f.G( parts[0] );
			for ( int i = 1; i < parts.Length; i++ ) f.A( value ).G( parts[i] );
			f.G( "\n" );
		}
	}

	/// <summary>Top-level pieces of [start, end) separated by <paramref name="separator"/> (not inside brackets or strings).</summary>
	List<(int Start, int End)> SplitTop( int start, int end, char separator )
	{
		var list = new List<(int, int)>();
		int depth = 0, from = start;
		for ( int i = start; i < end; i++ )
		{
			char c = Text[i];
			if ( c is '"' or '\'' )
			{
				for ( i++; i < end && Text[i] != c; i++ ) if ( Text[i] == '\\' ) i++;
				continue;
			}
			if ( c is '(' or '[' or '{' ) depth++;
			else if ( c is ')' or ']' or '}' ) depth--;
			else if ( c == separator && depth == 0 ) { list.Add( (from, i) ); from = i + 1; }
		}
		list.Add( (from, end) );
		return list;
	}

	void Style( JsxAttr attr, string v, FunctionCtx fn, Frag f )
	{
		if ( attr.Kind == JsxAttrKind.String )
		{
			foreach ( var decl in attr.Text.Split( ';' ) )
			{
				int colon = decl.IndexOf( ':' );
				if ( colon > 0 ) StyleText( decl[..colon].Trim().ToLowerInvariant(), decl[(colon + 1)..], attr.ValueStart, v, f );
			}
			return;
		}
		if ( attr.Kind != JsxAttrKind.Code ) return;
		int s = attr.Code.Start, e = attr.Code.End;
		while ( s < e && char.IsWhiteSpace( Text[s] ) ) s++;
		while ( e > s && char.IsWhiteSpace( Text[e - 1] ) ) e--;
		if ( e - s < 2 || Text[s] != '{' || Text[e - 1] != '}' )
		{
			Error( attr.ValueStart, "style takes {{ Name = value, ... }} or a CSS string: style={{ Padding = 16, Color = \"#fff\" }}" );
			return;
		}
		foreach ( var (ps, pe) in SplitTop( s + 1, e - 1, ',' ) )
		{
			int ns = ps;
			while ( ns < pe && char.IsWhiteSpace( Text[ns] ) ) ns++;
			if ( ns == pe ) continue;
			int ne = ns;
			while ( ne < pe && (char.IsLetterOrDigit( Text[ne] ) || Text[ne] is '_' or '-') ) ne++;
			int sep = ne;
			while ( sep < pe && char.IsWhiteSpace( Text[sep] ) ) sep++;
			if ( ne == ns || sep >= pe || Text[sep] is not ('=' or ':') || (sep + 1 < pe && Text[sep + 1] == '=') )
			{
				Error( ns, "a style is Name = value" );
				continue;
			}
			var css = GsxProps.CssName( Text.Substring( ns, ne - ns ) );
			if ( GsxProps.Find( css ) is null ) { Error( ns, $"'{Text.Substring( ns, ne - ns )}' isn't a style property GSX knows" ); continue; }
			StyleCode( css, attr.Code.Sub( sep + 1, pe ), v, fn, f );
		}
	}

	// ---------------------------------------------------------------- events

	/// <summary>Runs the handler when <paramref name="test"/> holds; a lambda's parameter is <paramref name="argument"/>.</summary>
	void Handler( JsxAttr attr, string test, string argument, FunctionCtx fn, Frag f, string second = null )
	{
		if ( attr.Kind != JsxAttrKind.Code ) { Error( attr.Start, $"{attr.Name} takes a handler: {attr.Name}={{() => ...}}" ); return; }
		var rw = new Rewriter( this, attr.Code, RewriteMode.Expression, fn );
		if ( rw.Root is null ) { Error( attr.ValueStart, $"{attr.Name} takes a handler" ); return; }
		f.G( $"if ( {test} )\n{{\n" );
		if ( rw.Failed ) { f.O( attr.Code.Start, attr.Code.End ).G( ";\n}\n" ); return; }
		f.A( rw.RootPre() );
		var root = Unparen( (ExpressionSyntax)rw.Root );
		if ( root is AnonymousFunctionExpressionSyntax lambda )
		{
			var parameter = lambda switch
			{
				SimpleLambdaExpressionSyntax simple => simple.Parameter.Identifier.Text,
				ParenthesizedLambdaExpressionSyntax p when p.ParameterList.Parameters.Count > 0 => p.ParameterList.Parameters[0].Identifier.Text,
				_ => null,
			};
			if ( parameter is not null && argument is not null ) f.G( $"var {parameter} = {argument};\n" );
			if ( second is not null && lambda is ParenthesizedLambdaExpressionSyntax two && two.ParameterList.Parameters.Count > 1 )
				f.G( $"var {two.ParameterList.Parameters[1].Identifier.Text} = {second};\n" );
			if ( lambda.Block is not null ) f.A( rw.Slice( lambda.Block ) );
			else f.A( rw.Slice( lambda.ExpressionBody ) ).G( ";" );
		}
		else if ( root is IdentifierNameSyntax or MemberAccessExpressionSyntax ) f.A( rw.Slice( root ) ).G( argument is null ? "();" : $"( {argument} );" );
		else f.A( rw.Slice( root ) ).G( ";" );
		f.G( "\n}\n" );
	}

	// ---------------------------------------------------------------- children

	static readonly string[] StatementWords = { "for", "foreach", "while", "if", "switch", "do" };

	void Children( JsxElement el, string parent, FunctionCtx fn, Frag f )
	{
		for ( int i = 0; i < el.Children.Count; i++ )
		{
			switch ( el.Children[i] )
			{
				case JsxText text:
					{
						// space between two values is text; space around elements is layout
						if ( text.Value.Trim().Length == 0 )
						{
							bool between = i > 0 && i + 1 < el.Children.Count && el.Children[i - 1] is JsxCode && el.Children[i + 1] is JsxCode;
							if ( !between ) continue;
						}
						// after an element (or first) the text is a new one; after text or a value it joins it
						bool joins = i > 0 && el.Children[i - 1] is not JsxElement;
						foreach ( var run in Runs( text.Value ) )
						{
							f.G( joins ? $"Gsx.Add( {parent}, {Quote( run )} );\n" : $"Gsx.Text( {parent}, {Quote( run )} );\n" );
							joins = true;
						}
						break;
					}
				case JsxElement child:
					{
						var c = NewVar();
						f.A( Element( child, c, fn ) ).G( child.Name is null || child.IsComponent ? $"Gsx.Add( {parent}, {c} );\n" : $"Gsx.AddNode( {parent}, {c} );\n" );
						break;
					}
				case JsxCode code:
					Yield( code.Code, parent, fn, f );
					break;
			}
		}
	}

	/// <summary>A GPU# string holds 128 characters: longer text is cut at spaces into runs.</summary>
	static IEnumerable<string> Runs( string text )
	{
		const int Max = 120;
		while ( text.Length > Max )
		{
			int cut = text.LastIndexOf( ' ', Max );
			if ( cut <= 0 ) cut = Max;
			yield return text[..(cut + 1)];
			text = text[(cut + 1)..];
		}
		if ( text.Length > 0 ) yield return text;
	}

	string FirstWord( CodeSpan code, out bool empty )
	{
		int i = code.Start;
		while ( i < code.End )
		{
			if ( char.IsWhiteSpace( Text[i] ) ) { i++; continue; }
			if ( Text[i] == '/' && i + 1 < code.End && Text[i + 1] == '/' ) { while ( i < code.End && Text[i] != '\n' ) i++; continue; }
			if ( Text[i] == '/' && i + 1 < code.End && Text[i + 1] == '*' )
			{
				int close = Text.IndexOf( "*/", i + 2, StringComparison.Ordinal );
				i = close < 0 || close > code.End ? code.End : close + 2;
				continue;
			}
			break;
		}
		empty = i >= code.End;
		if ( empty ) return "";
		if ( Text[i] == '{' ) return "{";
		int e = i;
		while ( e < code.End && char.IsLetter( Text[e] ) ) e++;
		return Text.Substring( i, e - i );
	}

	void Yield( CodeSpan code, string parent, FunctionCtx fn, Frag f )
	{
		var word = FirstWord( code, out bool empty );
		if ( empty ) return;
		if ( word == "{" || Array.IndexOf( StatementWords, word ) >= 0 )
		{
			var statements = new Rewriter( this, code, RewriteMode.Statements, fn, parent );
			f.G( "{\n" ).A( statements.All() ).G( "\n}\n" );
			return;
		}
		var rw = new Rewriter( this, code, RewriteMode.Expression, fn, null, true );
		if ( rw.Failed )
		{
			// {value:F1}: an interpolation with a format
			var raw = Text.Substring( code.Start, code.End - code.Start ).Trim();
			var probe = SyntaxFactory.ParseExpression( "$\"{" + raw + "}\"" );
			if ( code.Roots.Count == 0 && !probe.ContainsDiagnostics ) f.G( $"Gsx.Add( {parent}, $\"{{{raw}}}\" );\n" );
			else f.G( $"Gsx.Add( {parent}, " ).O( code.Start, code.End ).G( " );\n" );
			return;
		}
		f.A( rw.Yield( parent, fn ) );
	}
}

/// <summary>The GSX part of a compilation: the project's .gsx files and stylesheets as GPU# sources.</summary>
public static class GsxFrontend
{
	public static List<GsSource> Lower( GsProject project, List<GsDiagnostic> diagnostics )
	{
		var sources = new List<GsSource>();
		if ( project.GsxSources.Count == 0 ) return sources;
		int Font( string name )
		{
			string Norm( string s ) => new string( s.Where( char.IsLetterOrDigit ).ToArray() ).ToLowerInvariant();
			for ( int i = 0; i < project.Fonts.Count; i++ )
				if ( Norm( Path.GetFileNameWithoutExtension( project.Fonts[i] ) ) == Norm( name ) ) return i + 1;
			return Norm( name ) is "roboto" or "sansserif" or "default" ? 0 : -1;
		}
		var css = new GsxCss( diagnostics, Font );
		foreach ( var sheet in project.Stylesheets ) css.Parse( sheet.Shown, sheet.Text );
		foreach ( var src in project.GsxSources )
			sources.Add( new GsSource( src.Path, src.Shown, GsxLowering.Lower( src.Text, src.Shown, css, Font, diagnostics ) ) );
		if ( css.Any ) sources.Add( new GsSource( "<gsx stylesheets>", "<gsx stylesheets>", css.Generate() ) );
		return sources;
	}
}
