using System.Collections.Generic;
using System.Linq;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace GSharp;

/// <summary>
/// A big screen UI in parts. A GPU component whose <c>OnUpdate</c> ends by drawing one of several whole screens
/// (<c>Ui.Begin(); ... if ( Page == 2 ) Hud(); else Menu(); Ui.End();</c>) compiles to one compute program holding every
/// screen: UI Kit's GameUi.OnUpdate is 226 KB of SPIR-V in 152 functions, which the Android emulator's driver takes 12
/// minutes over and then refuses. So the compiler splits it, source to source, before anything else sees the code:
/// <list type="bullet">
/// <item>each screen call in tail position (the last statement before the closing <c>Ui.End()</c>, through if / else
/// arms and blocks; a method of the class taking no arguments) becomes <c>{ SgUiPart_ = k; Ui.Stash_(); }</c>, and that
/// <c>Ui.End()</c> runs only when no part was taken;</item>
/// <item>each screen gets a kernel, <c>[Kernel( Threads = 1, Local = 1, Stage = KernelStage.Frame )]</c>, which runs
/// right after the frame's OnUpdate, takes the stashed UI state back (context, layout stack, the records it reserved),
/// draws the screen and ends the UI, as the event would have.</item>
/// <item>a screen's own method is split the same way at ITS last statement (a page inside a screen: UI Kit's Hud ends
/// with the Scoreboard, its Menu with the Settings page), its arguments carried in hidden [Local] fields (int, float,
/// uint, bool, vectors, Color; a Rect as a Vector4, passed by name). A screen called from anywhere but its split tails
/// stays whole.</item>
/// </list>
/// The event program then holds only what comes before the screens, and each screen is a program of its own. The
/// pictures are the same; what changes is when the screen's own state changes land within the frame (after every type's
/// OnUpdate instead of during this one's). Applies to GPU components (not CPU or mixed ones: kernels are GPU-only) with
/// at least two screens, when the UI code OnUpdate reaches is big (BigUi) or the class says [UiParts]; the stash is two hidden [Local] fields (an int and 128 words). SGPU_UI_PARTS=0 turns it off
/// (comparisons). UI Kit: 226 KB in one program -> the event and four parts, pixel-identical pictures.
/// </summary>
static class UiParts
{
	public static string Split( string text, string shown, CSharpParseOptions parse )
	{
		if ( !text.Contains( "Ui.End" ) || System.Environment.GetEnvironmentVariable( "SGPU_UI_PARTS" ) == "0" ) return text;   // (=0: off, for comparisons)
		var tree = CSharpSyntaxTree.ParseText( text, parse );
		var root = tree.GetRoot();
		var edits = new List<(int Start, int Length, string Text)>();
		foreach ( var cls in root.DescendantNodes().OfType<ClassDeclarationSyntax>() )
		{
			var bases = cls.BaseList?.Types.Select( t => t.Type.ToString() ).ToList() ?? new List<string>();
			if ( !bases.Any( b => b == "GpuComponent" || b.EndsWith( ".GpuComponent" ) ) ) continue;
			// [UiParts] / [UiParts( false )] decide; without it only a big UI is split (its timing changes: see the summary)
			var attr = cls.AttributeLists.SelectMany( l => l.Attributes ).FirstOrDefault( x => x.Name.ToString() is "UiParts" or "UiPartsAttribute" );
			bool? forced = attr is null ? null : !(attr.ArgumentList?.Arguments.FirstOrDefault()?.Expression.ToString() == "false");
			if ( forced == false ) continue;
			var methods = cls.Members.OfType<MethodDeclarationSyntax>().ToList();
			var update = methods.FirstOrDefault( m => m.Identifier.Text == "OnUpdate" && m.ParameterList.Parameters.Count == 0 && m.Body is not null );
			if ( update is null ) continue;
			// what a screen call may name: the class's own void instance methods with plain value parameters, declared
			// once (no overloads), called nowhere but from the tail it is split at
			var byName = methods.GroupBy( m => m.Identifier.Text ).Where( g => g.Count() == 1 ).ToDictionary( g => g.Key, g => g.First() );
			var screens = new HashSet<string>( byName.Values
				.Where( m => m.ReturnType.ToString() == "void" && m.Body is not null && m.TypeParameterList is null
					&& !m.Modifiers.Any( SyntaxKind.StaticKeyword ) && !m.AttributeLists.Any() && m.Identifier.Text != "OnUpdate"
					&& m.ParameterList.Parameters.All( p => p.Modifiers.Count == 0 && p.Default is null && p.Type is not null && FieldTypes.Contains( p.Type.ToString() ) ) )
				.Select( m => m.Identifier.Text ) );
			var uses = new Dictionary<string, int>();
			foreach ( var inv in cls.DescendantNodes().OfType<InvocationExpressionSyntax>() )
				if ( inv.Expression is IdentifierNameSyntax id ) uses[id.Identifier.Text] = uses.TryGetValue( id.Identifier.Text, out var n ) ? n + 1 : 1;
			foreach ( var name in cls.DescendantNodes().OfType<IdentifierNameSyntax>() )   // a method group passed around: not a screen
				if ( name.Parent is not InvocationExpressionSyntax && screens.Contains( name.Identifier.Text ) ) screens.Remove( name.Identifier.Text );
			// the last top-level Ui.End(); and the statement before it
			var top = update.Body.Statements;
			if ( top.Count < 2 || !IsUiEnd( top[^1] ) ) continue;
			var first = new List<ExpressionStatementSyntax>();
			Tail( top[^2], screens, first );
			if ( first.Select( Callee ).Distinct().Count() < 2 ) continue;
			// parts: each screen method once; a part's own method is split again at its tail (a screen inside a screen)
			var parts = new List<string>();
			var local = new List<(ExpressionStatementSyntax Call, string Callee)>();
			var queue = new Queue<List<ExpressionStatementSyntax>>();
			queue.Enqueue( first );
			bool ok = true;
			while ( queue.Count > 0 && ok )
			{
				foreach ( var c in queue.Dequeue() )
				{
					var callee = Callee( c );
					int calls = local.Count( l => l.Callee == callee ) + 1;
					if ( !parts.Contains( callee ) )
					{
						parts.Add( callee );
						var m = byName[callee];
						if ( m.Body.Statements.Count > 0 )
						{
							var inner = new List<ExpressionStatementSyntax>();
							Tail( m.Body.Statements[^1], screens, inner );
							inner.RemoveAll( x => parts.Contains( Callee( x ) ) || Callee( x ) == callee );   // (no cycles)
							if ( inner.Count > 0 ) queue.Enqueue( inner );
						}
					}
					var ps0 = byName[callee].ParameterList.Parameters;
					var as0 = ((InvocationExpressionSyntax)c.Expression).ArgumentList.Arguments;
					if ( as0.Count != ps0.Count ) ok = false;
					for ( int a = 0; a < ps0.Count && ok; a++ )
						if ( ps0[a].Type.ToString() == "Rect" && as0[a].Expression is not IdentifierNameSyntax ) ok = false;   // (read four times)
					local.Add( (c, callee) );
				}
			}
			// a screen called from anywhere else than its split tails stays whole (its callers would lose it)
			foreach ( var p in parts.ToList() )
				if ( (uses.TryGetValue( p, out var u ) ? u : 0) != local.Count( l => l.Callee == p ) ) ok = false;
			if ( !ok || parts.Count < 2 ) continue;
			if ( forced != true && Reachable( update, byName ) < BigUi ) continue;
			// the calls: the arguments into the part's fields, the UI state into the stash
			foreach ( var (c, callee) in local )
			{
				int k = parts.IndexOf( callee ) + 1;
				var args = ((InvocationExpressionSyntax)c.Expression).ArgumentList.Arguments;
				var sb2 = new StringBuilder( "{ " );
				var types = byName[callee].ParameterList.Parameters;
				for ( int a = 0; a < args.Count; a++ )
					sb2.Append( types[a].Type.ToString() == "Rect"
						? $"SgUiArg{k}_{a}_ = new Vector4( {args[a].Expression}.Left, {args[a].Expression}.Top, {args[a].Expression}.Width, {args[a].Expression}.Height ); "
						: $"SgUiArg{k}_{a}_ = {args[a].Expression}; " );
				sb2.Append( $"SgUiPart_ = {k}; Ui.Stash_(); }}" );
				edits.Add( (c.SpanStart, c.Span.Length, sb2.ToString()) );
			}
			edits.Add( (top[^1].SpanStart, top[^1].Span.Length, "if ( SgUiPart_ == 0 ) Ui.End();") );
			// the parts, before the class's closing brace, then the file's own line numbers again
			var add = new StringBuilder( "\n#line hidden\n" );
			add.Append( "\t[Local] public int SgUiPart_;\n\t[Local, Size( 128 )] public uint[] SgUiStash_;\n" );
			for ( int k = 1; k <= parts.Count; k++ )
			{
				var m = byName[parts[k - 1]];
				var ps = m.ParameterList.Parameters;
				for ( int a = 0; a < ps.Count; a++ ) add.Append( $"\t[Local] public {(ps[a].Type.ToString() == "Rect" ? "Vector4" : ps[a].Type.ToString())} SgUiArg{k}_{a}_;\n" );
				string Arg( int a ) => ps[a].Type.ToString() == "Rect" ? $" new Rect( SgUiArg{k}_{a}_.x, SgUiArg{k}_{a}_.y, SgUiArg{k}_{a}_.z, SgUiArg{k}_{a}_.w )" : $" SgUiArg{k}_{a}_";
				var call = $"{parts[k - 1]}({string.Join( ",", Enumerable.Range( 0, ps.Count ).Select( Arg ) )}{(ps.Count > 0 ? " " : "")})";
				add.Append( $"\t[Kernel( Threads = 1, Local = 1, Stage = KernelStage.Frame )] void SgUiPart{k}_() {{ if ( SgUiPart_ != {k} ) return; SgUiPart_ = 0; Ui.Unstash_(); {call}; if ( SgUiPart_ == 0 ) Ui.End(); }}\n" );
			}
			int braceLine = tree.GetLineSpan( cls.CloseBraceToken.Span ).StartLinePosition.Line + 1;
			add.Append( $"#line {braceLine} \"{shown.Replace( "\\", "/" )}\"\n" );
			edits.Add( (cls.CloseBraceToken.SpanStart, 0, add.ToString()) );
		}
		if ( edits.Count == 0 ) return text;
		var sb = new StringBuilder( text );
		foreach ( var e in edits.OrderByDescending( e => e.Start ) ) sb.Remove( e.Start, e.Length ).Insert( e.Start, e.Text );
		return sb.ToString();
	}

	/// <summary>Parameter types a part can carry in a [Local] field (a Rect as a Vector4).</summary>
	static readonly HashSet<string> FieldTypes = new() { "int", "float", "uint", "bool", "Vector2", "Vector3", "Vector4", "Color", "Rect" };

	/// <summary>
	/// How much code OnUpdate reaches (characters of the bodies of this class's methods it calls, transitively) before a UI
	/// counts as big: about 128 KB of SPIR-V. UI Kit's GameUi reaches 8 100 characters for 226 KB.
	/// </summary>
	const int BigUi = 4500;

	static int Reachable( MethodDeclarationSyntax start, Dictionary<string, MethodDeclarationSyntax> byName )
	{
		var seen = new HashSet<string>();
		var stack = new Stack<MethodDeclarationSyntax>();
		stack.Push( start );
		int total = 0;
		while ( stack.Count > 0 )
		{
			var m = stack.Pop();
			if ( !seen.Add( m.Identifier.Text ) || m.Body is null ) continue;
			total += m.Body.Span.Length;
			foreach ( var inv in m.Body.DescendantNodes().OfType<InvocationExpressionSyntax>() )
				if ( inv.Expression is IdentifierNameSyntax id && byName.TryGetValue( id.Identifier.Text, out var c ) ) stack.Push( c );
		}
		return total;
	}

	static bool IsUiEnd( StatementSyntax s ) => s is ExpressionStatementSyntax { Expression: InvocationExpressionSyntax inv } && inv.ArgumentList.Arguments.Count == 0 && inv.Expression.ToString() == "Ui.End";

	static string Callee( ExpressionStatementSyntax s ) => ((IdentifierNameSyntax)((InvocationExpressionSyntax)s.Expression).Expression).Identifier.Text;

	/// <summary>The screen calls a statement ends with on every path that ends with one.</summary>
	static void Tail( StatementSyntax s, HashSet<string> screens, List<ExpressionStatementSyntax> calls )
	{
		switch ( s )
		{
			case BlockSyntax b when b.Statements.Count > 0: Tail( b.Statements[^1], screens, calls ); break;
			case IfStatementSyntax i: Tail( i.Statement, screens, calls ); if ( i.Else is not null ) Tail( i.Else.Statement, screens, calls ); break;
			case ExpressionStatementSyntax { Expression: InvocationExpressionSyntax { Expression: IdentifierNameSyntax id } } e
				when screens.Contains( id.Identifier.Text ): calls.Add( e ); break;
		}
	}
}
