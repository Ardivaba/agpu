using System.Globalization;
using System.Text;

namespace GSharp;

/// <summary>
/// A small JSON reader for the project files the compiler looks at (project.json, Input.config): objects become
/// <see cref="Dictionary{TKey,TValue}"/>, arrays <see cref="List{T}"/>, numbers double. Self-contained so the IDE
/// analyzer (netstandard2.0) shares the same code without System.Text.Json.
/// </summary>
static class Json
{
	/// <summary>The parsed value, or null when the text isn't JSON.</summary>
	public static object Parse( string text )
	{
		if ( text is null ) return null;
		int i = 0;
		try
		{
			var v = Value( text, ref i );
			Space( text, ref i );
			return i == text.Length ? v : null;
		}
		catch ( FormatException ) { return null; }
		catch ( IndexOutOfRangeException ) { return null; }
	}

	/// <summary>obj["a"]["b"]..., or null.</summary>
	public static object Get( object obj, params string[] path )
	{
		foreach ( var key in path )
		{
			if ( obj is not Dictionary<string, object> d || !d.TryGetValue( key, out obj ) ) return null;
		}
		return obj;
	}

	static void Space( string s, ref int i )
	{
		while ( i < s.Length && char.IsWhiteSpace( s[i] ) ) i++;
	}

	static object Value( string s, ref int i )
	{
		Space( s, ref i );
		char c = s[i];
		if ( c == '{' )
		{
			var d = new Dictionary<string, object>( StringComparer.Ordinal );
			i++;
			Space( s, ref i );
			if ( s[i] == '}' ) { i++; return d; }
			while ( true )
			{
				Space( s, ref i );
				if ( s[i] != '"' ) throw new FormatException();
				var key = Str( s, ref i );
				Space( s, ref i );
				if ( s[i++] != ':' ) throw new FormatException();
				d[key] = Value( s, ref i );
				Space( s, ref i );
				if ( s[i] == ',' ) { i++; continue; }
				if ( s[i++] == '}' ) return d;
				throw new FormatException();
			}
		}
		if ( c == '[' )
		{
			var l = new List<object>();
			i++;
			Space( s, ref i );
			if ( s[i] == ']' ) { i++; return l; }
			while ( true )
			{
				l.Add( Value( s, ref i ) );
				Space( s, ref i );
				if ( s[i] == ',' ) { i++; continue; }
				if ( s[i++] == ']' ) return l;
				throw new FormatException();
			}
		}
		if ( c == '"' ) return Str( s, ref i );
		if ( Word( s, ref i, "true" ) ) return true;
		if ( Word( s, ref i, "false" ) ) return false;
		if ( Word( s, ref i, "null" ) ) return null;

		int start = i;
		while ( i < s.Length && (char.IsDigit( s[i] ) || s[i] is '-' or '+' or '.' or 'e' or 'E') ) i++;
		if ( i == start ) throw new FormatException();
		return double.Parse( s.Substring( start, i - start ), NumberStyles.Float, CultureInfo.InvariantCulture );
	}

	static bool Word( string s, ref int i, string w )
	{
		if ( string.CompareOrdinal( s, i, w, 0, w.Length ) != 0 ) return false;
		i += w.Length;
		return true;
	}

	static string Str( string s, ref int i )
	{
		var sb = new StringBuilder();
		i++;
		while ( true )
		{
			char c = s[i++];
			if ( c == '"' ) return sb.ToString();
			if ( c != '\\' ) { sb.Append( c ); continue; }
			c = s[i++];
			switch ( c )
			{
				case 'n': sb.Append( '\n' ); break;
				case 't': sb.Append( '\t' ); break;
				case 'r': sb.Append( '\r' ); break;
				case 'b': sb.Append( '\b' ); break;
				case 'f': sb.Append( '\f' ); break;
				case 'u':
					sb.Append( (char)int.Parse( s.Substring( i, 4 ), NumberStyles.HexNumber, CultureInfo.InvariantCulture ) );
					i += 4;
					break;
				default: sb.Append( c ); break;
			}
		}
	}
}
