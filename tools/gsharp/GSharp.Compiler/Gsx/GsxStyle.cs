using System.Globalization;
using System.Text;

namespace GSharp.Gsx;

enum PropKind { Length, Float, Color, Keyword, Font, Edges, Composite, Ignored }

sealed record Prop( string Name, PropKind Kind, string Code, (string Word, int Value)[] Words = null );

/// <summary>
/// The style properties GSX knows, by their CSS names, and how a value of each becomes calls of the runtime's
/// setters. Shared by the stylesheets (GsxCss) and the style attributes of elements.
/// </summary>
static class GsxProps
{
	static readonly Dictionary<string, Prop> Table = Build();

	static Dictionary<string, Prop> Build()
	{
		var list = new List<Prop>();
		void Lengths( params (string, string)[] items ) { foreach ( var (n, c) in items ) list.Add( new Prop( n, PropKind.Length, "Gsx.N." + c ) ); }
		void Floats( params (string, string)[] items ) { foreach ( var (n, c) in items ) list.Add( new Prop( n, PropKind.Float, "Gsx.N." + c ) ); }
		void Colors( params (string, string)[] items ) { foreach ( var (n, c) in items ) list.Add( new Prop( n, PropKind.Color, "Gsx.N." + c ) ); }
		void Words( string n, string c, params (string, int)[] words ) => list.Add( new Prop( n, PropKind.Keyword, "Gsx.E." + c, words ) );

		Lengths( ("width", "Width"), ("height", "Height"), ("min-width", "MinWidth"), ("min-height", "MinHeight"), ("max-width", "MaxWidth"),
			("max-height", "MaxHeight"), ("flex-basis", "FlexBasis"), ("left", "Left"), ("top", "Top"), ("right", "Right"), ("bottom", "Bottom") );
		Floats( ("flex-grow", "FlexGrow"), ("flex-shrink", "FlexShrink"), ("row-gap", "RowGap"), ("column-gap", "ColumnGap"),
			("border-width", "BorderWidth"), ("border-radius", "BorderRadius"), ("opacity", "Opacity"), ("font-size", "FontSize"),
			("font-weight", "FontWeight"), ("line-height", "LineHeight"), ("letter-spacing", "LetterSpacing"),
			("padding-left", "PaddingLeft"), ("padding-top", "PaddingTop"), ("padding-right", "PaddingRight"), ("padding-bottom", "PaddingBottom"),
			("margin-left", "MarginLeft"), ("margin-top", "MarginTop"), ("margin-right", "MarginRight"), ("margin-bottom", "MarginBottom"),
			("scale", "Scale"), ("translate-x", "TranslateX"), ("translate-y", "TranslateY"), ("value", "Value"), ("min", "Min"), ("max", "Max"), ("step", "Step") );
		Colors( ("background-color", "Background"), ("border-color", "BorderColor"), ("color", "Color"), ("tint", "Tint"), ("accent-color", "AccentColor") );
		Words( "display", "Hidden", ("flex", 0), ("block", 0), ("inline", 0), ("inline-block", 0), ("inline-flex", 0), ("none", 1) );
		Words( "flex-direction", "Row", ("column", 0), ("row", 1) );
		Words( "flex-wrap", "Wrap", ("nowrap", 0), ("wrap", 1) );
		Words( "justify-content", "Justify", ("flex-start", 0), ("start", 0), ("normal", 0), ("center", 1), ("flex-end", 2), ("end", 2),
			("space-between", 3), ("space-around", 4), ("space-evenly", 5) );
		Words( "align-items", "Align", ("stretch", 0), ("normal", 0), ("flex-start", 1), ("start", 1), ("baseline", 1), ("center", 2), ("flex-end", 3), ("end", 3) );
		Words( "align-self", "AlignSelf", ("auto", 0), ("stretch", 1), ("flex-start", 2), ("start", 2), ("baseline", 2), ("center", 3), ("flex-end", 4), ("end", 4) );
		Words( "position", "Absolute", ("static", 0), ("relative", 0), ("absolute", 1), ("fixed", 1) );
		Words( "overflow", "Clip", ("visible", 0), ("hidden", 1), ("clip", 1), ("scroll", 3), ("auto", 3) );
		Words( "overflow-y", "Clip", ("visible", 0), ("hidden", 1), ("clip", 1), ("scroll", 3), ("auto", 3) );
		Words( "text-align", "TextAlign", ("left", 0), ("start", 0), ("center", 1), ("right", 2), ("end", 2) );
		Words( "white-space", "NoWrap", ("normal", 0), ("nowrap", 1), ("pre", 1) );
		Words( "pointer-events", "NoPointer", ("auto", 0), ("all", 0), ("none", 1) );
		list.Add( new Prop( "font-family", PropKind.Font, "Gsx.N.Font" ) );
		list.Add( new Prop( "padding", PropKind.Edges, "Gsx.N.Padding" ) );
		list.Add( new Prop( "margin", PropKind.Edges, "Gsx.N.Margin" ) );
		foreach ( var n in new[] { "gap", "flex", "border", "background", "box-shadow", "text-shadow", "text-stroke", "-webkit-text-stroke", "transform", "inset", "z-index", "grid" } )
			list.Add( new Prop( n, PropKind.Composite, null ) );
		foreach ( var n in new[] { "cursor", "user-select", "box-sizing", "transition", "font-style", "text-decoration", "outline", "will-change",
			"-webkit-font-smoothing", "content", "border-style", "text-transform", "vertical-align", "list-style", "appearance" } )
			list.Add( new Prop( n, PropKind.Ignored, null ) );
		return list.ToDictionary( p => p.Name );
	}

	/// <summary>A style name as written in code (BackgroundColor, backgroundColor) or CSS as its CSS name.</summary>
	public static string CssName( string name )
	{
		if ( name.Contains( '-' ) ) return name.ToLowerInvariant();
		var sb = new StringBuilder();
		for ( int i = 0; i < name.Length; i++ )
		{
			if ( char.IsUpper( name[i] ) && i > 0 ) sb.Append( '-' );
			sb.Append( char.ToLowerInvariant( name[i] ) );
		}
		return sb.ToString();
	}

	public static Prop Find( string cssName ) => Table.TryGetValue( cssName, out var p ) ? p : null;

	public static string F( double v ) => ((float)v).ToString( "R", CultureInfo.InvariantCulture ) + "f";

	/// <summary>A setter of the element opened last (<paramref name="e"/> names it for the reader of the callers).</summary>
	static string Call( string fn, string e, string code, string value, string amount ) =>
		$"{fn}( {code}, {value}{(amount is null ? "" : ", " + amount)} );";

	/// <summary>The statement that gives element <paramref name="e"/> the value of a single-valued property.</summary>
	public static string Setter( Prop p, string e, string value, string amount ) => p.Kind switch
	{
		PropKind.Length => Call( "Gsx.SetL", e, p.Code, value, amount ),
		PropKind.Float => Call( "Gsx.SetF", e, p.Code, value, amount ),
		PropKind.Color => Call( "Gsx.SetC", e, p.Code, value, amount ),
		PropKind.Keyword => Call( "Gsx.SetE", e, p.Code, value, amount ),
		PropKind.Font => Call( "Gsx.SetI", e, p.Code, value, amount ),
		PropKind.Edges => Call( "Gsx.SetEdges", e, p.Code, value, amount ),
		_ => null,
	};

	/// <summary>Statements for a property given as a GPU# expression (a style attribute's computed value).</summary>
	public static bool ApplyExpression( Prop p, string e, string value, List<string> lines, out string error )
	{
		error = null;
		if ( p.Kind == PropKind.Ignored ) return true;
		if ( p.Kind != PropKind.Composite ) { lines.Add( Setter( p, e, value, null ) ); return true; }
		switch ( p.Name )
		{
			case "gap":
				lines.Add( $"Gsx.SetF( Gsx.N.RowGap, {value} );" );
				lines.Add( $"Gsx.SetF( Gsx.N.ColumnGap, {value} );" );
				return true;
			case "flex":
				lines.Add( $"Gsx.SetF( Gsx.N.FlexGrow, {value} );" );
				lines.Add( $"Gsx.SetF( Gsx.N.FlexShrink, 1f );" );
				lines.Add( $"Gsx.SetL( Gsx.N.FlexBasis, 0f );" );
				return true;
			case "background":
				lines.Add( $"Gsx.SetC( Gsx.N.Background, {value} );" );
				return true;
			case "z-index":
				lines.Add( $"Gsx.SetE( Gsx.E.Layer, ({value}) > 0 );" );
				return true;
			case "inset":
				foreach ( var side in new[] { "Left", "Top", "Right", "Bottom" } ) lines.Add( $"Gsx.SetL( Gsx.N.{side}, {value} );" );
				return true;
		}
		error = $"'{p.Name}' takes a CSS value in a string here (\"{Example( p.Name )}\"), or set its parts one by one";
		return false;
	}

	static string Example( string name ) => name switch
	{
		"border" => "1px solid #fff",
		"box-shadow" => "0 4px 12px rgba(0, 0, 0, 0.5)",
		"text-shadow" => "0 2px 4px #000",
		"transform" => "translate(0, 8px) scale(1.1)",
		_ => "2px #000",
	};

	/// <summary>A CSS value of a single-valued property as a GPU# expression.</summary>
	public static bool Literal( Prop p, string value, Func<string, int> font, out string expr, out string error )
	{
		expr = null; error = null;
		value = value.Trim();
		switch ( p.Kind )
		{
			case PropKind.Length:
				if ( value is "auto" or "none" or "fit-content" or "max-content" ) { expr = "Length.Auto"; return true; }
				if ( value.EndsWith( "%" ) && Number( value[..^1], out var pc ) ) { expr = $"Length.Percent( {F( pc )} )"; return true; }
				if ( Units( value, out var len ) ) { expr = F( len ); return true; }
				error = $"'{value}' isn't a length: use units (24, 24px), a percentage (50%) or auto";
				return false;
			case PropKind.Float:
				if ( p.Name == "font-weight" ) return Weight( value, out expr, out error );
				if ( p.Name == "line-height" && value == "normal" ) { expr = "1.25f"; return true; }
				if ( p.Name == "line-height" && value.EndsWith( "px" ) ) { error = "line-height is a multiple of the font size here (1.25), not a length"; return false; }
				if ( p.Name is "opacity" or "scale" && value.EndsWith( "%" ) && Number( value[..^1], out var pct ) ) { expr = F( pct / 100 ); return true; }
				if ( p.Name == "letter-spacing" && value == "normal" ) { expr = "0f"; return true; }
				if ( Units( value, out var f ) ) { expr = F( f ); return true; }
				error = $"'{value}' isn't a number";
				return false;
			case PropKind.Color:
				if ( Color( value, out var c ) ) { expr = ColorExpr( c ); return true; }
				error = $"'{value}' isn't a colour: use #rgb, #rrggbb, #rrggbbaa, rgb(), rgba(), hsl() or a basic colour name";
				return false;
			case PropKind.Keyword:
				foreach ( var (word, v) in p.Words )
					if ( word == value ) { expr = v.ToString( CultureInfo.InvariantCulture ); return true; }
				error = $"'{value}' isn't a value of {p.Name}: use {string.Join( ", ", p.Words.Select( w => w.Word ) )}";
				return false;
			case PropKind.Font:
				{
					var name = value.Split( ',' )[0].Trim().Trim( '"', '\'' );
					int index = font?.Invoke( name ) ?? -1;
					if ( index < 0 ) { error = $"font '{name}' isn't in project.json \"sgpu\": {{\"ui\": {{\"fonts\": [...]}}}}"; return false; }
					expr = index.ToString( CultureInfo.InvariantCulture );
					return true;
				}
		}
		error = $"'{p.Name}' has no single value";
		return false;
	}

	static bool Weight( string value, out string expr, out string error )
	{
		expr = null; error = null;
		if ( value is "normal" or "regular" ) { expr = "0f"; return true; }
		if ( value == "bold" ) { expr = "1f"; return true; }
		if ( value is "bolder" or "semibold" ) { expr = "0.6f"; return true; }
		if ( value is "lighter" or "light" ) { expr = "0f"; return true; }
		if ( Number( value, out var w ) )
		{
			// CSS weights (100..900) map 400 → 0 and 700 → 1; small numbers are the runtime's own 0..1
			expr = F( w > 1.0 ? Math.Clamp( (w - 400.0) / 300.0, 0.0, 1.0 ) : w );
			return true;
		}
		error = $"'{value}' isn't a font weight";
		return false;
	}

	/// <summary>Statements for a property given as CSS text. <paramref name="amount"/> blends towards it (state rules).</summary>
	public static bool Apply( string name, string value, string e, string amount, Func<string, int> font, List<string> lines, out string error )
	{
		error = null;
		value = value.Trim();
		if ( value.EndsWith( "!important" ) ) value = value[..^10].Trim();
		var p = Find( name );
		if ( p is null ) { error = $"'{name}' isn't a style property GSX knows"; return false; }
		if ( p.Kind == PropKind.Ignored ) return true;
		if ( value is "inherit" or "initial" or "unset" ) return true;
		string T( string fn, string code, string v ) => Call( fn, e, code, v, amount );

		if ( p.Kind == PropKind.Edges )
		{
			var parts = Split( value );
			var v = new double[4];
			if ( parts.Count is < 1 or > 4 ) { error = $"{name} takes 1 to 4 lengths"; return false; }
			for ( int i = 0; i < parts.Count; i++ )
				if ( parts[i] == "auto" ) v[i] = 0;
				else if ( !Units( parts[i], out v[i] ) ) { error = $"'{parts[i]}' isn't a length in units"; return false; }
			// CSS order: top, right, bottom, left
			double top = v[0], right = parts.Count > 1 ? v[1] : top, bottom = parts.Count > 2 ? v[2] : top, left = parts.Count > 3 ? v[3] : right;
			lines.Add( T( "Gsx.SetEdges", p.Code, $"{F( left )}, {F( top )}, {F( right )}, {F( bottom )}" ) );
			return true;
		}
		if ( p.Kind != PropKind.Composite )
		{
			if ( !Literal( p, value, font, out var expr, out error ) ) return false;
			lines.Add( Setter( p, e, expr, amount ) );
			return true;
		}

		var words = Split( value );
		switch ( name )
		{
			case "gap":
				{
					if ( words.Count is < 1 or > 2 || !Units( words[0], out var row ) ) { error = "gap takes one or two lengths in units"; return false; }
					double col = row;
					if ( words.Count == 2 && !Units( words[1], out col ) ) { error = $"'{words[1]}' isn't a length in units"; return false; }
					lines.Add( T( "Gsx.SetF", "Gsx.N.RowGap", F( row ) ) );
					lines.Add( T( "Gsx.SetF", "Gsx.N.ColumnGap", F( col ) ) );
					return true;
				}
			case "flex":
				{
					double grow = 1, shrink = 1;
					string basis = "0f";
					if ( value == "none" ) { grow = 0; shrink = 0; basis = "Length.Auto"; }
					else if ( value == "auto" ) basis = "Length.Auto";
					else
					{
						if ( !Number( words[0], out grow ) ) { error = $"'{words[0]}' isn't a flex grow factor"; return false; }
						if ( words.Count > 1 && !Number( words[1], out shrink ) ) { error = $"'{words[1]}' isn't a flex shrink factor"; return false; }
						if ( words.Count > 2 && !Literal( Find( "flex-basis" ), words[2], font, out basis, out error ) ) return false;
					}
					lines.Add( T( "Gsx.SetF", "Gsx.N.FlexGrow", F( grow ) ) );
					lines.Add( T( "Gsx.SetF", "Gsx.N.FlexShrink", F( shrink ) ) );
					lines.Add( T( "Gsx.SetL", "Gsx.N.FlexBasis", basis ) );
					return true;
				}
			case "border":
				{
					double width = value == "none" ? 0 : 1;
					(double, double, double, double)? colour = null;
					foreach ( var w in words )
					{
						if ( w is "solid" or "none" or "dashed" or "dotted" ) continue;
						if ( Units( w, out var bw ) ) width = bw;
						else if ( Color( w, out var bc ) ) colour = bc;
						else { error = $"'{w}' isn't a border width or colour"; return false; }
					}
					lines.Add( T( "Gsx.SetF", "Gsx.N.BorderWidth", F( width ) ) );
					if ( colour is not null ) lines.Add( T( "Gsx.SetC", "Gsx.N.BorderColor", ColorExpr( colour.Value ) ) );
					return true;
				}
			case "background":
				{
					if ( value is "none" or "transparent" )
					{
						lines.Add( T( "Gsx.SetC", "Gsx.N.Background", "new Color( 0f, 0f, 0f, 0f )" ) );
						lines.Add( T( "Gsx.SetC", "Gsx.N.GradientTo", "new Color( 0f, 0f, 0f, 0f )" ) );
						return true;
					}
					if ( value.StartsWith( "linear-gradient(" ) && value.EndsWith( ")" ) )
					{
						var stops = SplitArgs( value[16..^1] ).Where( s => !s.StartsWith( "to " ) && !s.EndsWith( "deg" ) ).ToList();
						if ( stops.Count != 2 || !Color( Split( stops[0] )[0], out var a ) || !Color( Split( stops[1] )[0], out var b ) )
						{
							error = "a gradient here runs from top to bottom between two colours: linear-gradient(#a, #b)";
							return false;
						}
						lines.Add( T( "Gsx.SetC", "Gsx.N.Background", ColorExpr( a ) ) );
						lines.Add( T( "Gsx.SetC", "Gsx.N.GradientTo", ColorExpr( b ) ) );
						return true;
					}
					if ( !Color( value, out var bg ) ) { error = $"'{value}' isn't a colour or a linear-gradient(top, bottom)"; return false; }
					lines.Add( T( "Gsx.SetC", "Gsx.N.Background", ColorExpr( bg ) ) );
					return true;
				}
			case "box-shadow":
			case "text-shadow":
				{
					bool box = name == "box-shadow";
					string c = box ? "Gsx.N.ShadowColor" : "Gsx.N.TextShadowColor", x = box ? "Gsx.N.ShadowX" : "Gsx.N.TextShadowX",
						y = box ? "Gsx.N.ShadowY" : "Gsx.N.TextShadowY", blur = box ? "Gsx.N.ShadowBlur" : "Gsx.N.TextShadowBlur";
					if ( value == "none" ) { lines.Add( T( "Gsx.SetC", c, "new Color( 0f, 0f, 0f, 0f )" ) ); return true; }
					var nums = new List<double>();
					(double, double, double, double) colour = (0, 0, 0, 0.5);
					foreach ( var w in words )
					{
						if ( Units( w, out var n ) ) nums.Add( n );
						else if ( Color( w, out var sc ) ) colour = sc;
						else { error = $"'{w}' isn't a shadow offset, blur or colour"; return false; }
					}
					if ( nums.Count < 2 ) { error = $"{name} takes x, y, an optional blur and a colour"; return false; }
					lines.Add( T( "Gsx.SetF", x, F( nums[0] ) ) );
					lines.Add( T( "Gsx.SetF", y, F( nums[1] ) ) );
					lines.Add( T( "Gsx.SetF", blur, F( nums.Count > 2 ? nums[2] : 0 ) ) );
					lines.Add( T( "Gsx.SetC", c, ColorExpr( colour ) ) );
					return true;
				}
			case "text-stroke":
			case "-webkit-text-stroke":
				{
					double width = 1;
					(double, double, double, double) colour = (0, 0, 0, 1);
					foreach ( var w in words )
					{
						if ( Units( w, out var n ) ) width = n;
						else if ( Color( w, out var sc ) ) colour = sc;
						else { error = $"'{w}' isn't a stroke width or colour"; return false; }
					}
					lines.Add( T( "Gsx.SetF", "Gsx.N.OutlineWidth", F( width ) ) );
					lines.Add( T( "Gsx.SetC", "Gsx.N.OutlineColor", ColorExpr( colour ) ) );
					return true;
				}
			case "transform":
				{
					double tx = 0, ty = 0, scale = 1;
					if ( value != "none" )
						foreach ( var fn in words )
						{
							int open = fn.IndexOf( '(' );
							if ( open < 0 || !fn.EndsWith( ")" ) ) { error = $"'{fn}' isn't a transform"; return false; }
							var args = SplitArgs( fn[(open + 1)..^1] );
							var v = new double[2];
							for ( int i = 0; i < Math.Min( args.Count, 2 ); i++ )
								if ( !Units( args[i], out v[i] ) ) { error = $"'{args[i]}' isn't a number of units"; return false; }
							switch ( fn[..open] )
							{
								case "translate": tx += v[0]; ty += v[1]; break;
								case "translatex": case "translateX": tx += v[0]; break;
								case "translatey": case "translateY": ty += v[0]; break;
								case "scale": scale *= v[0]; break;
								default: error = $"'{fn[..open]}' isn't supported: use translate(), translateX(), translateY() and scale()"; return false;
							}
						}
					lines.Add( T( "Gsx.SetF", "Gsx.N.TranslateX", F( tx ) ) );
					lines.Add( T( "Gsx.SetF", "Gsx.N.TranslateY", F( ty ) ) );
					lines.Add( T( "Gsx.SetF", "Gsx.N.Scale", F( scale ) ) );
					return true;
				}
			case "inset":
				{
					if ( words.Count is < 1 or > 4 ) { error = "inset takes 1 to 4 lengths"; return false; }
					var sides = new[] { "top", "right", "bottom", "left" };
					var picks = words.Count switch { 1 => new[] { 0, 0, 0, 0 }, 2 => new[] { 0, 1, 0, 1 }, 3 => new[] { 0, 1, 2, 1 }, _ => new[] { 0, 1, 2, 3 } };
					for ( int i = 0; i < 4; i++ )
						if ( !Apply( sides[i], words[picks[i]], e, amount, font, lines, out error ) ) return false;
					return true;
				}
			case "grid":
				{
					// a grid of lines over the box: the cell, then the line's width and colour
					double cell = 0, width = 1;
					(double, double, double, double) colour = (1, 1, 1, 0.2);
					int numbers = 0;
					foreach ( var w in words )
					{
						if ( Units( w, out var n ) ) { if ( numbers++ == 0 ) cell = n; else width = n; }
						else if ( Color( w, out var gc ) ) colour = gc;
						else { error = $"'{w}' isn't a grid cell, line width or colour"; return false; }
					}
					if ( cell <= 0 ) { error = "grid takes the cell's size, then the line's width and colour: grid: 64px 1px rgba(255, 255, 255, 0.1)"; return false; }
					lines.Add( T( "Gsx.SetF", "Gsx.N.GridCell", F( cell ) ) );
					lines.Add( T( "Gsx.SetF", "Gsx.N.GridWidth", F( width ) ) );
					lines.Add( T( "Gsx.SetC", "Gsx.N.GridColor", ColorExpr( colour ) ) );
					return true;
				}
			case "z-index":
				{
					if ( value != "auto" && !Number( value, out _ ) ) { error = $"'{value}' isn't a z-index"; return false; }
					Number( value, out var z );
					lines.Add( T( "Gsx.SetE", "Gsx.E.Layer", z > 0 ? "1" : "0" ) );
					return true;
				}
		}
		error = $"'{name}' isn't supported";
		return false;
	}

	// ---------------------------------------------------------------- CSS values

	public static bool Number( string s, out double v ) => double.TryParse( s.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out v );

	/// <summary>A number of UI units: bare, or with px.</summary>
	public static bool Units( string s, out double v )
	{
		s = s.Trim();
		if ( s.EndsWith( "px" ) ) s = s[..^2];
		return Number( s, out v );
	}

	/// <summary>Seconds of a CSS time (0.2s, 150ms).</summary>
	public static bool Seconds( string s, out double v )
	{
		v = 0;
		if ( s.EndsWith( "ms" ) ) { if ( !Number( s[..^2], out v ) ) return false; v /= 1000; return true; }
		return s.EndsWith( "s" ) && Number( s[..^1], out v );
	}

	/// <summary>Space separated values; parentheses keep their content together.</summary>
	public static List<string> Split( string value ) => SplitAt( value, c => char.IsWhiteSpace( c ) );

	public static List<string> SplitArgs( string value ) => SplitAt( value, c => c == ',' );

	static List<string> SplitAt( string value, Func<char, bool> separator )
	{
		var list = new List<string>();
		int depth = 0, start = 0;
		for ( int i = 0; i <= value.Length; i++ )
		{
			char c = i < value.Length ? value[i] : '\0';
			if ( c == '(' ) depth++;
			if ( c == ')' ) depth--;
			if ( i == value.Length || (depth == 0 && separator( c )) )
			{
				var part = value.Substring( start, i - start ).Trim();
				if ( part.Length > 0 ) list.Add( part );
				start = i + 1;
			}
		}
		return list;
	}

	static readonly Dictionary<string, uint> Named = new()
	{
		["black"] = 0x000000, ["white"] = 0xffffff, ["red"] = 0xff0000, ["green"] = 0x008000, ["blue"] = 0x0000ff, ["yellow"] = 0xffff00,
		["cyan"] = 0x00ffff, ["aqua"] = 0x00ffff, ["magenta"] = 0xff00ff, ["fuchsia"] = 0xff00ff, ["gray"] = 0x808080, ["grey"] = 0x808080,
		["silver"] = 0xc0c0c0, ["orange"] = 0xffa500, ["purple"] = 0x800080, ["pink"] = 0xffc0cb, ["maroon"] = 0x800000, ["navy"] = 0x000080,
		["teal"] = 0x008080, ["olive"] = 0x808000, ["lime"] = 0x00ff00, ["gold"] = 0xffd700, ["brown"] = 0xa52a2a,
	};

	public static string ColorExpr( (double r, double g, double b, double a) c ) => $"new Color( {F( c.r )}, {F( c.g )}, {F( c.b )}, {F( c.a )} )";

	public static bool Color( string s, out (double r, double g, double b, double a) c )
	{
		c = (0, 0, 0, 0);
		s = s.Trim().ToLowerInvariant();
		if ( s == "transparent" ) return true;
		if ( Named.TryGetValue( s, out var rgb ) ) { c = (((rgb >> 16) & 255) / 255.0, ((rgb >> 8) & 255) / 255.0, (rgb & 255) / 255.0, 1); return true; }
		if ( s.StartsWith( "#" ) )
		{
			var h = s[1..];
			if ( h.Length is 3 or 4 ) h = string.Concat( h.Select( ch => $"{ch}{ch}" ) );
			if ( h.Length is not (6 or 8) || !uint.TryParse( h, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var v ) ) return false;
			if ( h.Length == 6 ) v = (v << 8) | 0xff;
			c = ((v >> 24) / 255.0, ((v >> 16) & 255) / 255.0, ((v >> 8) & 255) / 255.0, (v & 255) / 255.0);
			return true;
		}
		int open = s.IndexOf( '(' );
		if ( open < 0 || !s.EndsWith( ")" ) ) return false;
		var fn = s[..open];
		var args = s[(open + 1)..^1].Replace( "/", " " ).Replace( ",", " " ).Split( ' ', StringSplitOptions.RemoveEmptyEntries );
		if ( args.Length is not (3 or 4) ) return false;
		double Part( string t, double scale ) => t.EndsWith( "%" ) && Number( t[..^1], out var p ) ? p / 100.0 : Number( t, out var n ) ? n / scale : double.NaN;
		double a = args.Length == 4 ? Part( args[3], 1 ) : 1;
		if ( fn is "rgb" or "rgba" )
		{
			c = (Part( args[0], 255 ), Part( args[1], 255 ), Part( args[2], 255 ), a);
			return !(double.IsNaN( c.r ) || double.IsNaN( c.g ) || double.IsNaN( c.b ) || double.IsNaN( a ));
		}
		if ( fn is "hsl" or "hsla" )
		{
			if ( !Number( args[0].Replace( "deg", "" ), out var hue ) ) return false;
			double sat = Part( args[1], 100 ), light = Part( args[2], 100 );
			if ( double.IsNaN( sat ) || double.IsNaN( light ) || double.IsNaN( a ) ) return false;
			double k( double n ) => (n + hue / 30.0) % 12.0;
			double f( double n ) => light - sat * Math.Min( light, 1 - light ) * Math.Max( -1, Math.Min( Math.Min( k( n ) - 3, 9 - k( n ) ), 1 ) );
			c = (f( 0 ), f( 8 ), f( 4 ), a);
			return true;
		}
		return false;
	}
}

/// <summary>One declaration of a stylesheet rule and where it is written.</summary>
sealed record CssDecl( string Name, string Value, string File, int Line, int Column );

sealed class CssClass
{
	public string Selector;
	public string Method;
	public int Order;
	public double Transition;
	public List<CssDecl> Base = new();
	public Dictionary<string, List<CssDecl>> States = new();
}

/// <summary>
/// The stylesheets of a project (the .css files of its Code folder): rules for classes, tags and ids, with the
/// :hover / :active / :focus / :disabled states. Every selector becomes a GPU# function that styles the element
/// opened last.
/// </summary>
sealed class GsxCss
{
	public const string TypeName = "__GsxCss";
	static readonly string[] StateOrder = { "hover", "focus", "active", "drag-over", "dragging", "disabled" };

	readonly Dictionary<string, CssClass> _classes = new( StringComparer.Ordinal );
	readonly List<GsDiagnostic> _diagnostics;
	readonly Func<string, int> _font;

	public GsxCss( List<GsDiagnostic> diagnostics, Func<string, int> font )
	{
		_diagnostics = diagnostics;
		_font = font;
	}

	public bool Any => _classes.Count > 0;
	public CssClass Find( string selector ) => _classes.TryGetValue( selector, out var c ) ? c : null;

	void Report( string file, string text, int at, Severity severity, string message )
	{
		int line = 1, column = 1;
		for ( int i = 0; i < at && i < text.Length; i++ )
			if ( text[i] == '\n' ) { line++; column = 1; } else column++;
		_diagnostics.Add( new GsDiagnostic( file, line, column, severity, message ) );
	}

	public void Parse( string file, string text )
	{
		// comments become spaces so positions stay those of the file
		var chars = text.ToCharArray();
		for ( int i = 0; i + 1 < chars.Length; i++ )
		{
			if ( chars[i] != '/' || chars[i + 1] != '*' ) continue;
			int close = text.IndexOf( "*/", i + 2, StringComparison.Ordinal );
			close = close < 0 ? chars.Length : close + 2;
			for ( int k = i; k < close; k++ ) if ( chars[k] != '\n' ) chars[k] = ' ';
			i = close - 1;
		}
		var css = new string( chars );
		int pos = 0;
		while ( pos < css.Length )
		{
			int open = css.IndexOf( '{', pos );
			if ( open < 0 ) break;
			int close = Close( css, open );
			var selectors = css.Substring( pos, open - pos );
			int selectorAt = pos + (selectors.Length - selectors.TrimStart().Length);
			if ( selectors.TrimStart().StartsWith( "@" ) )
				Report( file, css, selectorAt, Severity.Warning, $"'{selectors.Trim().Split( ' ' )[0]}' rules aren't supported and were skipped" );
			else
			{
				var decls = Declarations( file, css, open + 1, close );
				int at = pos;
				foreach ( var raw in selectors.Split( ',' ) )
				{
					var sel = raw.Trim();
					int selAt = at + (raw.Length - raw.TrimStart().Length);
					at += raw.Length + 1;
					if ( sel.Length == 0 ) continue;
					if ( !Selector( sel, out var key, out var state ) )
					{
						Report( file, css, selAt, Severity.Warning, $"selector '{sel}' isn't supported and was skipped: use a class, a tag or an id, alone, with :hover, :active, :focus, :drag-over, :dragging or :disabled" );
						continue;
					}
					if ( !_classes.TryGetValue( key, out var c ) )
						_classes[key] = c = new CssClass { Selector = key, Method = Mangle( key ), Order = _classes.Count };
					var target = c.Base;
					if ( state is not null && !c.States.TryGetValue( state, out target ) ) c.States[state] = target = new List<CssDecl>();
					foreach ( var d in decls )
					{
						if ( d.Name == "transition" )
						{
							foreach ( var word in GsxProps.Split( d.Value.Replace( ",", " " ) ) )
								if ( GsxProps.Seconds( word, out var seconds ) ) { c.Transition = seconds; break; }
							continue;
						}
						target.Add( d );
					}
				}
			}
			pos = close + 1;
		}
	}

	static int Close( string css, int open )
	{
		int depth = 0;
		for ( int i = open; i < css.Length; i++ )
		{
			if ( css[i] == '{' ) depth++;
			if ( css[i] == '}' && --depth == 0 ) return i;
		}
		return css.Length;
	}

	List<CssDecl> Declarations( string file, string css, int start, int end )
	{
		var list = new List<CssDecl>();
		int pos = start;
		while ( pos < end )
		{
			int semi = css.IndexOf( ';', pos );
			if ( semi < 0 || semi > end ) semi = end;
			var decl = css.Substring( pos, semi - pos );
			int colon = decl.IndexOf( ':' );
			if ( colon > 0 )
			{
				var name = decl[..colon].Trim().ToLowerInvariant();
				var value = decl[(colon + 1)..].Trim();
				int at = pos + (decl.Length - decl.TrimStart().Length);
				int line = 1, column = 1;
				for ( int i = 0; i < at; i++ )
					if ( css[i] == '\n' ) { line++; column = 1; } else column++;
				if ( decl.Contains( '{' ) ) _diagnostics.Add( new GsDiagnostic( file, line, column, Severity.Warning, "nested rules aren't supported and were skipped" ) );
				else list.Add( new CssDecl( name, value, file, line, column ) );
			}
			pos = semi + 1;
		}
		return list;
	}

	static bool Selector( string sel, out string key, out string state )
	{
		key = sel; state = null;
		int colon = sel.IndexOf( ':' );
		if ( colon >= 0 )
		{
			state = sel[(colon + 1)..].TrimStart( ':' );
			key = sel[..colon];
			if ( Array.IndexOf( StateOrder, state ) < 0 ) return false;
		}
		if ( key.Length == 0 ) return false;
		var name = key[0] is '.' or '#' ? key[1..] : key;
		return name.Length > 0 && name.All( c => char.IsLetterOrDigit( c ) || c is '-' or '_' ) && !char.IsDigit( name[0] );
	}

	static string Mangle( string selector )
	{
		var sb = new StringBuilder( selector[0] == '.' ? "c_" : selector[0] == '#' ? "i_" : "t_" );
		foreach ( var c in selector[0] is '.' or '#' ? selector[1..] : selector ) sb.Append( char.IsLetterOrDigit( c ) ? c : '_' );
		return sb.ToString();
	}

	void Emit( StringBuilder sb, List<CssDecl> decls, string amount, string indent )
	{
		foreach ( var d in decls )
		{
			var lines = new List<string>();
			if ( !GsxProps.Apply( d.Name, d.Value, "e", amount, _font, lines, out var error ) )
			{
				_diagnostics.Add( new GsDiagnostic( d.File, d.Line, d.Column, Severity.Error, error ) );
				continue;
			}
			if ( lines.Count == 0 ) continue;
			sb.Append( "#line " ).Append( d.Line ).Append( " \"" ).Append( d.File ).Append( "\"\n" );
			sb.Append( indent ).Append( string.Join( " ", lines ) ).Append( '\n' );
		}
	}

	/// <summary>The GPU# source of the rules: per selector a function for its plain rules and one for its states.</summary>
	public string Generate()
	{
		var sb = new StringBuilder();
		sb.Append( "static class " ).Append( TypeName ).Append( "\n{\n" );
		foreach ( var c in _classes.Values.OrderBy( c => c.Order ) )
		{
			sb.Append( "\tpublic static void B_" ).Append( c.Method ).Append( "()\n\t{\n" );
			Emit( sb, c.Base, null, "\t\t" );
			sb.Append( "\t}\n" );
			if ( c.States.Count == 0 ) continue;
			sb.Append( "\tpublic static void S_" ).Append( c.Method ).Append( "( uint s )\n\t{\n\t\tfloat t;\n" );
			foreach ( var state in StateOrder )
			{
				if ( !c.States.TryGetValue( state, out var decls ) ) continue;
				var amount = state switch
				{
					"hover" => $"Gsx.HoverAmount( s, {GsxProps.F( c.Transition )} )",
					"active" => $"Gsx.ActiveAmount( s, {GsxProps.F( c.Transition )} )",
					"focus" => "Gsx.FocusAmount( s )",
					"drag-over" => "Gsx.OverAmount( s )",
					"dragging" => "Gsx.DraggedAmount( s )",
					_ => "Gsx.DisabledAmount()",
				};
				sb.Append( "\t\tt = " ).Append( amount ).Append( ";\n\t\tif ( t > 0f )\n\t\t{\n" );
				Emit( sb, decls, "t", "\t\t\t" );
				sb.Append( "\t\t}\n" );
			}
			sb.Append( "\t}\n" );
		}
		sb.Append( "}\n" );
		return sb.ToString();
	}
}
