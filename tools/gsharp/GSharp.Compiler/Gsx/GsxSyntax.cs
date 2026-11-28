using System.Text;

namespace GSharp.Gsx;

/// <summary>A stretch of GPU# code of a .gsx file (the file, or the inside of a <c>{ }</c> in JSX) and the JSX in it.</summary>
sealed class CodeSpan
{
	public int Start, End;
	public List<JsxElement> Roots = new();

	public CodeSpan Sub( int start, int end ) => new() { Start = start, End = end, Roots = Roots.Where( r => r.Start >= start && r.End <= end ).ToList() };
}

abstract class JsxNode { public int Start, End; }

sealed class JsxText : JsxNode { public string Value; }

sealed class JsxCode : JsxNode { public CodeSpan Code; }

enum JsxAttrKind { Flag, String, Code }

sealed class JsxAttr
{
	public string Name;
	public int Start, End;
	public JsxAttrKind Kind;
	public string Text;
	public int ValueStart;
	public CodeSpan Code;
}

sealed class JsxElement : JsxNode
{
	/// <summary>Null for a fragment (<c>&lt;&gt;</c>).</summary>
	public string Name;
	public int NameStart;
	public List<JsxAttr> Attrs = new();
	public List<JsxNode> Children = new();
	/// <summary>The element stands where a statement starts (<c>for ( ... ) &lt;Row /&gt;</c>).</summary>
	public bool AtStatement;

	public bool IsComponent => Name is not null && (char.IsUpper( Name[0] ) || Name.Contains( '.' ));
	public JsxAttr Attr( string name ) => Attrs.FirstOrDefault( a => a.Name == name );
}

/// <summary>
/// Finds the JSX of a .gsx file. GPU# is lexed just enough to know where an expression can start: a <c>&lt;</c>
/// there, followed by a name, opens an element (C# has no prefix <c>&lt;</c>), anywhere else it is the operator or a
/// generic argument list.
/// </summary>
sealed class GsxScanner
{
	readonly string _text;
	readonly Action<int, string> _error;

	public GsxScanner( string text, Action<int, string> error )
	{
		_text = text;
		_error = error;
	}

	static readonly HashSet<string> NotOperands = new( StringComparer.Ordinal )
	{
		"return", "else", "case", "in", "throw", "do", "when", "yield", "await", "is", "as", "and", "or", "not", "out", "ref", "var",
	};

	static readonly HashSet<string> ControlWords = new( StringComparer.Ordinal ) { "if", "for", "foreach", "while", "switch", "using", "lock", "fixed", "catch" };

	char At( int i ) => i < _text.Length ? _text[i] : '\0';

	static bool IsIdentStart( char c ) => char.IsLetter( c ) || c == '_';
	static bool IsIdentPart( char c ) => char.IsLetterOrDigit( c ) || c == '_';

	public CodeSpan ScanFile() => ScanCode( 0, false, out _ );

	/// <summary>Scans code from <paramref name="start"/> to the end of the file, or to the <c>}</c> that closes it.</summary>
	CodeSpan ScanCode( int start, bool untilBrace, out int end )
	{
		var span = new CodeSpan { Start = start };
		int i = start, depth = 0;
		bool operand = false, statement = true;
		string word = null;
		var parens = new Stack<bool>();
		while ( i < _text.Length )
		{
			char c = _text[i];
			if ( char.IsWhiteSpace( c ) ) { i++; continue; }
			if ( c == '/' && At( i + 1 ) == '/' ) { while ( i < _text.Length && _text[i] != '\n' ) i++; continue; }
			if ( c == '/' && At( i + 1 ) == '*' )
			{
				int close = _text.IndexOf( "*/", i + 2, StringComparison.Ordinal );
				i = close < 0 ? _text.Length : close + 2;
				continue;
			}
			if ( c == '#' && OnlySpaceBefore( i ) ) { while ( i < _text.Length && _text[i] != '\n' ) i++; continue; }
			if ( c == '"' || ((c == '$' || c == '@') && StringAhead( i )) )
			{
				i = SkipString( i, span );
				operand = true; statement = false; word = null;
				continue;
			}
			if ( c == '\'' )
			{
				i++;
				while ( i < _text.Length && _text[i] != '\'' && _text[i] != '\n' ) i += _text[i] == '\\' ? 2 : 1;
				i++;
				operand = true; statement = false; word = null;
				continue;
			}
			if ( IsIdentStart( c ) || (c == '@' && IsIdentStart( At( i + 1 ) )) )
			{
				int s = i;
				i++;
				while ( i < _text.Length && IsIdentPart( _text[i] ) ) i++;
				word = _text.Substring( s, i - s );
				operand = !NotOperands.Contains( word );
				statement = word is "else" or "do";
				continue;
			}
			if ( char.IsDigit( c ) )
			{
				bool hex = c == '0' && At( i + 1 ) is 'x' or 'X';
				i++;
				while ( i < _text.Length && (IsIdentPart( _text[i] ) || _text[i] == '.' && char.IsDigit( At( i + 1 ) )
					|| !hex && (_text[i] is '+' or '-') && (_text[i - 1] is 'e' or 'E')) ) i++;
				operand = true; statement = false; word = null;
				continue;
			}
			switch ( c )
			{
				case '(':
					parens.Push( word is not null && ControlWords.Contains( word ) );
					operand = false; statement = false; word = null; i++;
					continue;
				case ')':
					{
						bool control = parens.Count > 0 && parens.Pop();
						operand = !control; statement = control; word = null; i++;
						continue;
					}
				case ']':
					operand = true; statement = false; word = null; i++;
					continue;
				case '{':
					depth++;
					operand = false; statement = true; word = null; i++;
					continue;
				case '}':
					if ( depth == 0 && untilBrace ) { span.End = i; end = i; return span; }
					depth--;
					operand = false; statement = true; word = null; i++;
					continue;
				case ';':
					operand = false; statement = true; word = null; i++;
					continue;
				case '+' when At( i + 1 ) == '+':
				case '-' when At( i + 1 ) == '-':
					i += 2;
					continue;
				case '<':
					if ( !operand && (IsIdentStart( At( i + 1 ) ) || At( i + 1 ) == '>') )
					{
						var el = ParseElement( ref i );
						el.AtStatement = statement;
						span.Roots.Add( el );
						operand = true; statement = false; word = null;
						continue;
					}
					break;
			}
			operand = false; statement = false; word = null; i++;
		}
		if ( untilBrace ) _error( start, "this '{' is never closed" );
		span.End = _text.Length;
		end = _text.Length;
		return span;
	}

	bool OnlySpaceBefore( int i )
	{
		for ( int k = i - 1; k >= 0 && _text[k] != '\n'; k-- )
			if ( !char.IsWhiteSpace( _text[k] ) ) return false;
		return true;
	}

	bool StringAhead( int i )
	{
		while ( At( i ) is '$' or '@' ) i++;
		return At( i ) == '"';
	}

	/// <summary>Skips a string literal of any kind; the holes of an interpolated string are scanned as code.</summary>
	int SkipString( int i, CodeSpan span )
	{
		bool verbatim = false;
		int dollars = 0;
		while ( At( i ) is '$' or '@' ) { if ( _text[i] == '@' ) verbatim = true; else dollars++; i++; }
		int quotes = 0;
		while ( At( i + quotes ) == '"' ) quotes++;
		if ( quotes >= 3 )
		{
			var close = _text.IndexOf( new string( '"', quotes ), i + quotes, StringComparison.Ordinal );
			if ( close < 0 ) return _text.Length;
			close += quotes;
			while ( At( close ) == '"' ) close++;
			return close;
		}
		i++;
		while ( i < _text.Length )
		{
			char c = _text[i];
			if ( c == '"' )
			{
				if ( verbatim && At( i + 1 ) == '"' ) { i += 2; continue; }
				return i + 1;
			}
			if ( c == '\\' && !verbatim ) { i += 2; continue; }
			if ( c == '\n' && !verbatim ) return i;
			if ( dollars > 0 && c == '{' )
			{
				if ( At( i + 1 ) == '{' ) { i += 2; continue; }
				var hole = ScanCode( i + 1, true, out int close );
				span.Roots.AddRange( hole.Roots );
				i = close + 1;
				continue;
			}
			i++;
		}
		return i;
	}

	void SkipSpace( ref int i )
	{
		while ( i < _text.Length )
		{
			if ( char.IsWhiteSpace( _text[i] ) ) { i++; continue; }
			if ( _text[i] == '/' && At( i + 1 ) == '*' )
			{
				int close = _text.IndexOf( "*/", i + 2, StringComparison.Ordinal );
				i = close < 0 ? _text.Length : close + 2;
				continue;
			}
			break;
		}
	}

	JsxElement ParseElement( ref int i )
	{
		var el = new JsxElement { Start = i };
		i++;
		if ( At( i ) == '>' )
		{
			i++;
			ParseChildren( el, ref i );
			el.End = i;
			return el;
		}
		el.NameStart = i;
		while ( i < _text.Length && (IsIdentPart( _text[i] ) || _text[i] is '.' or '-') ) i++;
		el.Name = _text.Substring( el.NameStart, i - el.NameStart );
		while ( true )
		{
			SkipSpace( ref i );
			if ( i >= _text.Length ) { _error( el.Start, $"<{el.Name}> is never closed" ); break; }
			char c = _text[i];
			if ( c == '/' && At( i + 1 ) == '>' ) { i += 2; break; }
			if ( c == '>' ) { i++; ParseChildren( el, ref i ); break; }
			if ( c == '{' )
			{
				_error( i, "spread attributes ({...props}) aren't supported: pass each one" );
				ScanCode( i + 1, true, out int close );
				i = close + 1;
				continue;
			}
			if ( !IsIdentStart( c ) ) { _error( i, $"unexpected '{c}' in <{el.Name}>" ); i++; continue; }
			var attr = new JsxAttr { Start = i };
			while ( i < _text.Length && (IsIdentPart( _text[i] ) || _text[i] is '-' or ':' or '.') ) i++;
			attr.Name = _text.Substring( attr.Start, i - attr.Start );
			SkipSpace( ref i );
			if ( At( i ) == '=' )
			{
				i++;
				SkipSpace( ref i );
				char q = At( i );
				if ( q is '"' or '\'' )
				{
					int close = _text.IndexOf( q, i + 1 );
					if ( close < 0 ) { _error( i, "this string is never closed" ); close = _text.Length - 1; }
					attr.Kind = JsxAttrKind.String;
					attr.ValueStart = i + 1;
					attr.Text = DecodeEntities( _text.Substring( i + 1, close - i - 1 ) );
					i = close + 1;
				}
				else if ( q == '{' )
				{
					attr.Kind = JsxAttrKind.Code;
					attr.ValueStart = i + 1;
					attr.Code = ScanCode( i + 1, true, out int close );
					i = close + 1;
				}
				else _error( i, $"the value of '{attr.Name}' must be a \"string\" or an {{expression}}" );
			}
			attr.End = i;
			el.Attrs.Add( attr );
		}
		el.End = i;
		return el;
	}

	void ParseChildren( JsxElement el, ref int i )
	{
		while ( true )
		{
			if ( i >= _text.Length ) { _error( el.Start, el.Name is null ? "<> is never closed" : $"<{el.Name}> is never closed" ); return; }
			char c = _text[i];
			if ( c == '<' && At( i + 1 ) == '/' )
			{
				int s = i + 2;
				int close = _text.IndexOf( '>', s );
				if ( close < 0 ) { _error( i, "this closing tag is never finished" ); i = _text.Length; return; }
				var name = _text.Substring( s, close - s ).Trim();
				if ( name != (el.Name ?? "") ) _error( i, el.Name is null ? $"</{name}> closes a fragment: expected </>" : $"</{name}> closes <{el.Name}>" );
				i = close + 1;
				return;
			}
			if ( c == '<' ) { el.Children.Add( ParseElement( ref i ) ); continue; }
			if ( c == '{' )
			{
				var code = new JsxCode { Start = i };
				code.Code = ScanCode( i + 1, true, out int close );
				i = close + 1;
				code.End = i;
				el.Children.Add( code );
				continue;
			}
			int start = i;
			while ( i < _text.Length && _text[i] != '<' && _text[i] != '{' ) i++;
			var value = CollapseText( _text.Substring( start, i - start ) );
			if ( value.Length > 0 ) el.Children.Add( new JsxText { Start = start, End = i, Value = DecodeEntities( value ) } );
		}
	}

	/// <summary>JSX's whitespace rule: lines are trimmed and joined by one space, blank lines vanish, a single line stays as written.</summary>
	static string CollapseText( string raw )
	{
		if ( raw.IndexOf( '\n' ) < 0 ) return raw;
		var lines = raw.Replace( "\r", "" ).Split( '\n' );
		var sb = new StringBuilder();
		for ( int k = 0; k < lines.Length; k++ )
		{
			var line = lines[k];
			if ( k > 0 ) line = line.TrimStart();
			if ( k < lines.Length - 1 ) line = line.TrimEnd();
			if ( line.Length == 0 ) continue;
			if ( sb.Length > 0 ) sb.Append( ' ' );
			sb.Append( line );
		}
		return sb.ToString();
	}

	static string DecodeEntities( string s )
	{
		if ( s.IndexOf( '&' ) < 0 ) return s;
		return s.Replace( "&nbsp;", " " ).Replace( "&lt;", "<" ).Replace( "&gt;", ">" ).Replace( "&quot;", "\"" ).Replace( "&apos;", "'" )
			.Replace( "&#123;", "{" ).Replace( "&#125;", "}" ).Replace( "&amp;", "&" );
	}
}
