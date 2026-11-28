// What the shared GSharp.Compiler sources use from newer .NET than netstandard2.0 (language support types and a few
// BCL members), for the analyzer build only.

namespace System.Runtime.CompilerServices
{
	static class IsExternalInit { }
}

namespace System
{
	readonly struct Index
	{
		readonly int _value;

		public Index( int value, bool fromEnd = false ) => _value = fromEnd ? ~value : value;

		public static implicit operator Index( int value ) => new( value );

		public int GetOffset( int length ) => _value < 0 ? length + _value + 1 : _value;
	}

	readonly struct Range
	{
		public Index Start { get; }
		public Index End { get; }

		public Range( Index start, Index end )
		{
			Start = start;
			End = end;
		}

		public static Range StartAt( Index start ) => new( start, new Index( 0, true ) );
		public static Range EndAt( Index end ) => new( new Index( 0 ), end );
		public static Range All => new( new Index( 0 ), new Index( 0, true ) );
	}

	static class HashCode
	{
		public static int Combine<T1, T2>( T1 a, T2 b ) => Mix( Mix( 17, a?.GetHashCode() ?? 0 ), b?.GetHashCode() ?? 0 );
		public static int Combine<T1, T2, T3>( T1 a, T2 b, T3 c ) => Mix( Combine( a, b ), c?.GetHashCode() ?? 0 );
		public static int Combine<T1, T2, T3, T4>( T1 a, T2 b, T3 c, T4 d ) => Mix( Combine( a, b, c ), d?.GetHashCode() ?? 0 );

		static int Mix( int h, int v ) => unchecked(h * 31 + v);
	}

	static class Polyfills
	{
		public static bool EndsWith( this string s, char c ) => s.Length > 0 && s[s.Length - 1] == c;
		public static bool StartsWith( this string s, char c ) => s.Length > 0 && s[0] == c;
		public static bool Contains( this string s, char c ) => s.IndexOf( c ) >= 0;
		public static string[] Split( this string s, char c, StringSplitOptions options = StringSplitOptions.None ) => s.Split( new[] { c }, options );
		public static Collections.Generic.HashSet<T> ToHashSet<T>( this Collections.Generic.IEnumerable<T> items ) => new( items );
	}
}
