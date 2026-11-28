using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace GSharp.Gsx;

/// <summary>
/// Lowered code under construction: generated text and stretches of the .gsx file, in order. The stretches keep
/// their source positions (GsxLowering.Render maps them with #line), so errors in the GPU# of a .gsx file point at it.
/// </summary>
sealed class Frag
{
	public readonly List<(string Gen, int Start, int End)> Pieces = new();

	public Frag G( string text ) { if ( !string.IsNullOrEmpty( text ) ) Pieces.Add( (text, 0, 0) ); return this; }
	public Frag O( int start, int end ) { if ( end > start ) Pieces.Add( (null, start, end) ); return this; }
	public Frag A( Frag other ) { if ( other is not null ) Pieces.AddRange( other.Pieces ); return this; }
	public bool IsEmpty => Pieces.Count == 0;
}

/// <summary>The method (or local function, accessor) JSX and hooks are written in: its identity scope and call sites.</summary>
sealed class FunctionCtx
{
	public string Name;
	public string ScopeVar;
	public int Sites;
	public bool NeedsScope;
	public readonly HashSet<string> Setters = new( StringComparer.Ordinal );
}

enum RewriteMode { File, Statements, Expression }

/// <summary>
/// One stretch of GPU# code with its JSX replaced by placeholders and parsed by Roslyn, so the lowering knows the
/// statement every element sits in. The result is the code again with the elements built before the statements that
/// use them, hooks keyed by their call sites, state setters called, and conditional elements built in their branch.
/// </summary>
sealed class Rewriter
{
	abstract class Host { public readonly List<Func<Frag>> Pre = new(); }

	sealed class StatementHost : Host
	{
		public StatementSyntax Node;
		public Func<Frag> Body;
		public ExpressionSyntax Value;
		public Func<ExpressionSyntax, Frag, Frag> Sink;
		public Func<Frag> Lead;
		public bool Split;
	}

	sealed class ArrowHost : Host
	{
		public ArrowExpressionClauseSyntax Node;
		public FunctionCtx Function;
		public bool Used;
	}

	sealed class RootHostT : Host { }

	sealed class Edit
	{
		public int Start, End, Rank, Level, Seq;
		public Func<Frag> Make;
	}

	readonly GsxLowering _l;
	readonly CodeSpan _span;
	readonly RewriteMode _mode;
	readonly string _yieldTo;
	readonly bool _yieldRules;
	readonly int _wrap;
	readonly List<(int PStart, int PEnd, JsxElement El)> _holes = new();
	readonly List<Edit> _edits = new();
	readonly Dictionary<SyntaxNode, StatementHost> _statements = new();
	readonly Dictionary<SyntaxNode, ArrowHost> _arrows = new();
	readonly Dictionary<SyntaxNode, List<Func<Frag>>> _leaves = new();
	readonly HashSet<SyntaxNode> _splits = new();
	readonly RootHostT _rootHost = new();
	readonly FunctionCtx _outer;

	public readonly SyntaxNode Root;
	public readonly bool Failed;

	static readonly CSharpParseOptions ParseOptions = new( LanguageVersion.Preview, DocumentationMode.None );

	public Rewriter( GsxLowering lowering, CodeSpan span, RewriteMode mode, FunctionCtx function, string yieldTo = null, bool yieldRules = false )
	{
		_l = lowering;
		_span = span;
		_mode = mode;
		_outer = function;
		_yieldTo = yieldTo;
		_yieldRules = yieldRules;

		var text = _l.Text;
		var sb = new System.Text.StringBuilder();
		if ( mode == RewriteMode.Statements ) { sb.Append( '{' ); _wrap = 1; }
		int cur = span.Start;
		int index = 0;
		foreach ( var el in span.Roots.OrderBy( r => r.Start ) )
		{
			if ( el.Start < cur ) continue;
			sb.Append( text, cur, el.Start - cur );
			int ps = sb.Length;
			sb.Append( "__gsx_" ).Append( index++ ).Append( "__" );
			if ( mode != RewriteMode.Expression && el.AtStatement && NextChar( el.End, span.End ) != ';' ) sb.Append( ';' );
			_holes.Add( (ps, sb.Length, el) );
			cur = el.End;
		}
		sb.Append( text, cur, span.End - cur );
		if ( mode == RewriteMode.Statements ) sb.Append( "\n}" );
		var p = sb.ToString();

		switch ( mode )
		{
			case RewriteMode.File:
				Root = CSharpSyntaxTree.ParseText( p, ParseOptions ).GetRoot();
				break;
			case RewriteMode.Statements:
				Root = SyntaxFactory.ParseStatement( p, options: ParseOptions );
				Failed = Root is not BlockSyntax;
				break;
			default:
				if ( p.Trim().Length == 0 ) { Failed = true; break; }
				Root = SyntaxFactory.ParseExpression( p, options: ParseOptions );
				Failed = Root.ContainsDiagnostics;
				break;
		}
		if ( Root is not null && !(mode == RewriteMode.Expression && Failed) ) Visit( Root, _outer, 0 );
	}

	char NextChar( int from, int end )
	{
		for ( int i = from; i < end; i++ )
			if ( !char.IsWhiteSpace( _l.Text[i] ) ) return _l.Text[i];
		return '\0';
	}

	// ---------------------------------------------------------------- positions

	/// <summary>A position of the placeholder text as a position of the .gsx file.</summary>
	int Orig( int p )
	{
		p -= _wrap;
		int delta = 0;
		foreach ( var (ps, pe, el) in _holes )
		{
			if ( p <= ps - _wrap ) break;
			if ( p < pe - _wrap ) return el.End;
			delta += (el.End - el.Start) - (pe - ps);
		}
		return Math.Min( _span.Start + p + delta, _span.End );
	}

	int Start( SyntaxNode n ) => Orig( n.SpanStart );
	int End( SyntaxNode n ) => Orig( n.Span.End );
	int Start( SyntaxToken t ) => Orig( t.SpanStart );
	int End( SyntaxToken t ) => Orig( t.Span.End );

	JsxElement HoleOf( SyntaxNode n )
	{
		if ( n is not IdentifierNameSyntax id || !id.Identifier.Text.StartsWith( "__gsx_", StringComparison.Ordinal ) ) return null;
		foreach ( var (ps, pe, el) in _holes )
			if ( ps == n.SpanStart ) return el;
		return null;
	}

	// ---------------------------------------------------------------- edits

	/// <summary>Level 0: a statement or a member body; 1: a name or a call inside one (the outer edit wins a shared range).</summary>
	Edit Replace( int start, int end, Func<Frag> make, int level = 1 )
	{
		var e = new Edit { Start = start, End = end, Rank = 2, Level = level, Seq = _edits.Count, Make = make };
		_edits.Add( e );
		return e;
	}

	/// <summary>Text after what ends at <paramref name="at"/> (it stays with the code before it).</summary>
	void InsertAfter( int at, Func<Frag> make ) => _edits.Add( new Edit { Start = at, End = at, Rank = 0, Seq = _edits.Count, Make = make } );

	/// <summary>Text before what starts at <paramref name="at"/>.</summary>
	void InsertBefore( int at, Func<Frag> make ) => _edits.Add( new Edit { Start = at, End = at, Rank = 1, Seq = _edits.Count, Make = make } );

	/// <summary>The code of [start, end) of the .gsx file with the edits inside it applied.</summary>
	public Frag Slice( int start, int end ) => Slice( start, end, null );

	Frag Slice( int start, int end, Edit skip )
	{
		var f = new Frag();
		int cur = start;
		foreach ( var e in _edits.Where( e => e != skip && e.Start >= start && e.End <= end ).OrderBy( e => e.Start ).ThenBy( e => e.Rank ).ThenByDescending( e => e.End ).ThenBy( e => e.Level ).ThenBy( e => e.Seq ).ToList() )
		{
			if ( e.Start < cur ) continue;
			if ( e.Rank == 0 && e.Start == start ) continue;
			if ( e.Rank == 1 && e.Start == end ) continue;
			f.O( cur, e.Start );
			f.A( e.Make() );
			cur = e.End;
		}
		f.O( cur, end );
		return f;
	}

	public Frag Slice( SyntaxNode n ) => Slice( Start( n ), End( n ) );

	/// <summary>The whole code, lowered.</summary>
	public Frag All() => Slice( _span.Start, _span.End );

	/// <summary>Statements to run before the expression of an Expression rewrite (elements it uses, hook scopes).</summary>
	public Frag RootPre()
	{
		var f = new Frag();
		foreach ( var pre in _rootHost.Pre ) f.A( pre() );
		return f;
	}

	// ---------------------------------------------------------------- hosts

	static ExpressionSyntax Unparen( ExpressionSyntax e )
	{
		while ( e is ParenthesizedExpressionSyntax p ) e = p.Expression;
		return e;
	}

	static bool IsNothing( ExpressionSyntax e ) => e.Kind() is SyntaxKind.NullLiteralExpression or SyntaxKind.TrueLiteralExpression
		or SyntaxKind.FalseLiteralExpression or SyntaxKind.DefaultLiteralExpression;

	StatementHost HostOf( StatementSyntax s )
	{
		if ( _statements.TryGetValue( s, out var h ) ) return h;
		h = new StatementHost { Node = s };
		_statements[s] = h;
		switch ( s )
		{
			case ReturnStatementSyntax r when r.Expression is not null:
				h.Value = r.Expression;
				h.Sink = ( _, x ) => new Frag().G( "return " ).A( x ).G( ";\n" );
				break;
			case LocalDeclarationStatementSyntax d when d.Declaration.Variables.Count == 1 && d.Declaration.Variables[0].Initializer is not null:
				{
					var v = d.Declaration.Variables[0];
					var type = d.Declaration.Type.IsVar ? "Element" : d.Declaration.Type.ToString();
					h.Value = v.Initializer.Value;
					h.Lead = () => new Frag().G( $"{type} {v.Identifier.Text};\n" );
					h.Sink = ( _, x ) => new Frag().G( v.Identifier.Text + " = " ).A( x ).G( ";\n" );
					break;
				}
			case ExpressionStatementSyntax es when es.Expression is AssignmentExpressionSyntax a && a.IsKind( SyntaxKind.SimpleAssignmentExpression ):
				h.Value = a.Right;
				h.Sink = ( _, x ) => Slice( a.Left ).G( " = " ).A( x ).G( ";\n" );
				break;
		}
		Edit edit = null;
		edit = Replace( Start( s ), End( s ), () =>
		{
			var body = h.Body is not null ? h.Body()
				: h.Split ? (h.Lead?.Invoke() ?? new Frag()).A( EmitValue( h.Value, h.Sink, false ) )
				: LeafBuilds( h.Value ).A( Slice( Start( s ), End( s ), edit ) );
			bool leaves = h.Value is not null && _leaves.ContainsKey( Unparen( h.Value ) );
			if ( h.Pre.Count == 0 && h.Body is null && !h.Split && !leaves ) return body;
			bool embedded = s.Parent is not (BlockSyntax or SwitchSectionSyntax or GlobalStatementSyntax);
			var f = new Frag();
			if ( embedded ) f.G( "{\n" );
			foreach ( var pre in h.Pre ) f.A( pre() );
			f.A( body );
			if ( embedded ) f.G( "\n}" );
			return f;
		}, 0 );
		return h;
	}

	Frag LeafBuilds( ExpressionSyntax value )
	{
		var f = new Frag();
		if ( value is not null && _leaves.TryGetValue( Unparen( value ), out var builds ) )
			foreach ( var b in builds ) f.A( b() );
		return f;
	}

	ArrowHost HostOf( ArrowExpressionClauseSyntax arrow, FunctionCtx fn )
	{
		if ( _arrows.TryGetValue( arrow, out var h ) ) return h;
		h = new ArrowHost { Node = arrow, Function = fn };
		_arrows[arrow] = h;
		var owner = arrow.Parent;
		bool isVoid = owner switch
		{
			MethodDeclarationSyntax m => m.ReturnType is PredefinedTypeSyntax p && p.Keyword.IsKind( SyntaxKind.VoidKeyword ),
			LocalFunctionStatementSyntax lf => lf.ReturnType is PredefinedTypeSyntax p && p.Keyword.IsKind( SyntaxKind.VoidKeyword ),
			AccessorDeclarationSyntax acc => !acc.IsKind( SyntaxKind.GetAccessorDeclaration ),
			ConstructorDeclarationSyntax => true,
			_ => false,
		};
		var semicolon = owner switch
		{
			MethodDeclarationSyntax m => m.SemicolonToken,
			LocalFunctionStatementSyntax lf => lf.SemicolonToken,
			AccessorDeclarationSyntax acc => acc.SemicolonToken,
			ConstructorDeclarationSyntax c => c.SemicolonToken,
			PropertyDeclarationSyntax pr => pr.SemicolonToken,
			_ => default,
		};
		int end = semicolon.IsKind( SyntaxKind.SemicolonToken ) && !semicolon.IsMissing ? End( semicolon ) : End( arrow );
		Edit edit = null;
		edit = Replace( Start( arrow ), end, () =>
		{
			if ( !h.Used ) return Slice( Start( arrow ), end, edit );
			var f = new Frag();
			bool property = owner is PropertyDeclarationSyntax;
			f.G( property ? "{ get {\n" : "{\n" );
			if ( fn.NeedsScope ) f.G( $"uint {fn.ScopeVar} = Gsx.Scope();\n" );
			foreach ( var pre in h.Pre ) f.A( pre() );
			f.A( EmitValue( arrow.Expression, ( _, x ) => new Frag().G( isVoid ? "" : "return " ).A( x ).G( ";\n" ), false ) );
			f.G( property ? "} }" : "}" );
			return f;
		}, 0 );
		return h;
	}

	/// <summary>
	/// The statements that produce a value: a conditional whose branches hold elements becomes an if / else that
	/// builds only the taken branch; with the rules of JSX children, <c>a &amp;&amp; b</c> too and nothing for null / false.
	/// </summary>
	Frag EmitValue( ExpressionSyntax e, Func<ExpressionSyntax, Frag, Frag> sink, bool yieldRules )
	{
		var u = Unparen( e );
		if ( u is ConditionalExpressionSyntax c && (yieldRules || _splits.Contains( c )) )
			return new Frag().G( "if ( " ).A( Slice( c.Condition ) ).G( " )\n{\n" ).A( EmitValue( c.WhenTrue, sink, yieldRules ) )
				.G( "}\nelse\n{\n" ).A( EmitValue( c.WhenFalse, sink, yieldRules ) ).G( "}\n" );
		if ( yieldRules && u is BinaryExpressionSyntax b && b.IsKind( SyntaxKind.LogicalAndExpression ) )
			return new Frag().G( "if ( " ).A( Slice( b.Left ) ).G( " )\n{\n" ).A( EmitValue( b.Right, sink, true ) ).G( "}\n" );
		if ( yieldRules && IsNothing( u ) ) return new Frag();
		return LeafBuilds( u ).A( sink( u, Slice( u ) ) );
	}

	/// <summary>The expression an element's statements go right before, or null when it sits in a condition.</summary>
	ExpressionSyntax LeafOf( ExpressionSyntax value, SyntaxNode at, bool yieldRules )
	{
		var cur = value;
		while ( true )
		{
			var u = Unparen( cur );
			if ( u is ConditionalExpressionSyntax c )
			{
				if ( c.Condition.Span.Contains( at.Span ) ) return null;
				if ( !yieldRules ) _splits.Add( c );
				cur = c.WhenTrue.Span.Contains( at.Span ) ? c.WhenTrue : c.WhenFalse;
				continue;
			}
			if ( yieldRules && u is BinaryExpressionSyntax b && b.IsKind( SyntaxKind.LogicalAndExpression ) )
			{
				if ( b.Left.Span.Contains( at.Span ) ) return null;
				cur = b.Right;
				continue;
			}
			return u;
		}
	}

	/// <summary>Puts statements before the code that evaluates <paramref name="at"/>.</summary>
	void Hoist( SyntaxNode at, FunctionCtx fn, Func<Frag> build, bool leafPlaced )
	{
		for ( var n = at.Parent; n is not null; n = n.Parent )
		{
			switch ( n )
			{
				case StatementSyntax s when !(_mode == RewriteMode.Statements && s == Root):
					{
						bool inLoopTest = s switch
						{
							WhileStatementSyntax w => w.Condition.Span.Contains( at.Span ),
							DoStatementSyntax d => d.Condition.Span.Contains( at.Span ),
							ForStatementSyntax f => (f.Condition?.Span.Contains( at.Span ) ?? false) || f.Incrementors.Any( i => i.Span.Contains( at.Span ) ),
							_ => false,
						};
						if ( inLoopTest ) { _l.Error( Start( at ), "an element or a hook can't be in a loop's condition: it would be built once, before the loop" ); return; }
						var h = HostOf( s );
						if ( leafPlaced && h.Value is not null && h.Value.Span.Contains( at.Span ) && LeafOf( h.Value, at, false ) is ExpressionSyntax leaf )
						{
							if ( Unparen( h.Value ) != leaf ) h.Split = true;
							AddLeaf( leaf, build );
						}
						else h.Pre.Add( build );
						return;
					}
				case ArrowExpressionClauseSyntax arrow:
					{
						var h = HostOf( arrow, fn );
						h.Used = true;
						if ( leafPlaced && LeafOf( arrow.Expression, at, false ) is ExpressionSyntax leaf ) AddLeaf( leaf, build );
						else h.Pre.Add( build );
						return;
					}
				case AnonymousFunctionExpressionSyntax lambda when lambda.ExpressionBody is not null:
					if ( _mode == RewriteMode.Expression && Unparen( (ExpressionSyntax)Root ) == lambda ) { _rootHost.Pre.Add( build ); return; }
					_l.Error( Start( at ), "an element in a lambda needs the lambda to have a { } body" );
					return;
			}
		}
		if ( _mode == RewriteMode.Expression )
		{
			if ( leafPlaced && _yieldRules && LeafOf( (ExpressionSyntax)Root, at, true ) is ExpressionSyntax leaf ) AddLeaf( leaf, build );
			else _rootHost.Pre.Add( build );
			return;
		}
		_l.Error( Start( at ), "an element or a hook must be inside a method" );
	}

	void AddLeaf( SyntaxNode leaf, Func<Frag> build )
	{
		if ( !_leaves.TryGetValue( leaf, out var list ) ) _leaves[leaf] = list = new List<Func<Frag>>();
		list.Add( build );
	}

	// ---------------------------------------------------------------- the walk

	static bool IsFunction( SyntaxNode n ) => n is MethodDeclarationSyntax or LocalFunctionStatementSyntax or ConstructorDeclarationSyntax
		or AccessorDeclarationSyntax || (n is PropertyDeclarationSyntax p && p.ExpressionBody is not null);

	static string FunctionName( SyntaxNode n )
	{
		var name = n switch
		{
			MethodDeclarationSyntax m => m.Identifier.Text,
			LocalFunctionStatementSyntax lf => lf.Identifier.Text,
			PropertyDeclarationSyntax p => p.Identifier.Text,
			AccessorDeclarationSyntax a => (a.Parent?.Parent as PropertyDeclarationSyntax)?.Identifier.Text + "." + a.Keyword.Text,
			_ => ".ctor",
		};
		for ( var p = n.Parent; p is not null; p = p.Parent )
		{
			if ( p is TypeDeclarationSyntax t ) name = t.Identifier.Text + "." + name;
			else if ( p is MethodDeclarationSyntax m ) name = m.Identifier.Text + "." + name;
			else if ( p is LocalFunctionStatementSyntax lf ) name = lf.Identifier.Text + "." + name;
		}
		return name;
	}

	static bool IsStateDeclaration( SyntaxNode n, out string value, out string setter, out InvocationExpressionSyntax call )
	{
		value = setter = null; call = null;
		if ( n is not ExpressionStatementSyntax { Expression: AssignmentExpressionSyntax a } || !a.IsKind( SyntaxKind.SimpleAssignmentExpression ) ) return false;
		if ( a.Left is not DeclarationExpressionSyntax { Designation: ParenthesizedVariableDesignationSyntax pv } || pv.Variables.Count != 2 ) return false;
		if ( pv.Variables[0] is not SingleVariableDesignationSyntax v0 || pv.Variables[1] is not SingleVariableDesignationSyntax v1 ) return false;
		if ( a.Right is not InvocationExpressionSyntax { Expression: IdentifierNameSyntax id } inv || id.Identifier.Text is not ("UseState" or "UseRef") ) return false;
		value = v0.Identifier.Text; setter = v1.Identifier.Text; call = inv;
		return true;
	}

	void CollectSetters( SyntaxNode body, FunctionCtx fn )
	{
		foreach ( var n in body.DescendantNodes( d => d == body || !IsFunction( d ) ) )
			if ( IsStateDeclaration( n, out _, out var setter, out _ ) ) fn.Setters.Add( setter );
	}

	void Visit( SyntaxNode node, FunctionCtx fn, int depth )
	{
		if ( IsFunction( node ) )
		{
			var f = new FunctionCtx { Name = FunctionName( node ), ScopeVar = depth == 0 ? "__gsx" : "__gsx" + depth };
			CollectSetters( node, f );
			foreach ( var child in node.ChildNodes() ) Visit( child, f, depth + 1 );
			var block = node switch
			{
				BaseMethodDeclarationSyntax m => m.Body,
				LocalFunctionStatementSyntax lf => lf.Body,
				AccessorDeclarationSyntax a => a.Body,
				_ => null,
			};
			if ( block is not null && f.NeedsScope )
				InsertAfter( End( block.OpenBraceToken ), () => new Frag().G( $"\nuint {f.ScopeVar} = Gsx.Scope();" ) );
			var arrow = node switch
			{
				BaseMethodDeclarationSyntax m => m.ExpressionBody,
				LocalFunctionStatementSyntax lf => lf.ExpressionBody,
				AccessorDeclarationSyntax a => a.ExpressionBody,
				PropertyDeclarationSyntax p => p.ExpressionBody,
				_ => null,
			};
			if ( arrow is not null && f.NeedsScope ) HostOf( arrow, f ).Used = true;
			return;
		}

		switch ( node )
		{
			case ClassDeclarationSyntax cls:
				{
					bool Has( string name ) => cls.Members.OfType<MethodDeclarationSyntax>().Any( m => m.Identifier.Text == name );
					var render = cls.Members.OfType<MethodDeclarationSyntax>().FirstOrDefault( m => m.Identifier.Text == "Render" && m.ParameterList.Parameters.Count == 0 );
					if ( render is not null && !Has( "OnUpdate" ) && !cls.CloseBraceToken.IsMissing )
						InsertBefore( Start( cls.CloseBraceToken ), () => new Frag().G( "\n\tprotected override void OnUpdate()\n\t{\n\t\tUi.Begin();\n\t\tif ( Gsx.Begin() ) Gsx.Mount( Render() );\n\t\tUi.End();\n\t}\n" ) );
					// a mount needs the arena Gsx.Begin claims
					foreach ( var m in cls.Members.OfType<MethodDeclarationSyntax>() )
					{
						var text = m.ToString();
						if ( text.Contains( "Gsx.Mount" ) && !text.Contains( "Gsx.Begin" ) )
							_l.Error( Start( m.Identifier ), "call Gsx.Begin() after Ui.Begin (or Ui.BeginWorld) and build the tree only when it is true: if ( Gsx.Begin() ) Gsx.Mount( ... );" );
					}
					break;
				}
			case IdentifierNameSyntax id when HoleOf( id ) is JsxElement el:
				Placeholder( id, el, fn );
				return;
			case ExpressionStatementSyntax es when IsStateDeclaration( es, out var value, out var setter, out var call ):
				{
					if ( fn is null ) { _l.Error( Start( es ), "UseState must be inside a method" ); return; }
					fn.NeedsScope = true;
					var key = _l.Key( fn, null );
					var h = HostOf( es );
					h.Body = () => new Frag().G( $"var {setter} = Gsx.UseState( {key}, " )
						.A( call.ArgumentList.Arguments.Count > 0 ? Slice( call.ArgumentList.Arguments[0] ) : new Frag().G( "0" ) )
						.G( $" ); var {value} = {setter}.Value;" );
					foreach ( var arg in call.ArgumentList.Arguments ) Visit( arg, fn, depth );
					return;
				}
			case InvocationExpressionSyntax inv when inv.Expression is IdentifierNameSyntax callee:
				if ( Invocation( inv, callee.Identifier.Text, fn, depth ) ) return;
				break;
			case ExpressionStatementSyntax es when _yieldTo is not null && es.Expression is InvocationExpressionSyntax yielded
				&& !(yielded.Expression is IdentifierNameSyntax yn && (fn?.Setters.Contains( yn.Identifier.Text ) == true || yn.Identifier.Text.StartsWith( "Use", StringComparison.Ordinal ))):
				{
					var key = _l.Key( fn, null );
					HostOf( es ).Body = () => new Frag().G( $"Gsx.Enter( {key} );\nGsx.Add( {_yieldTo}, " ).A( Slice( yielded ) ).G( " );" );
					break;
				}
		}
		foreach ( var child in node.ChildNodes() ) Visit( child, fn, depth );
	}

	void Placeholder( IdentifierNameSyntax id, JsxElement el, FunctionCtx fn )
	{
		if ( fn is null ) { _l.Error( el.Start, "an element must be inside a method" ); return; }
		fn.NeedsScope = true;
		var v = _l.NewVar();
		Replace( Start( id ), End( id ), () => new Frag().G( v ) );
		Func<Frag> build = () => _l.Element( el, v, fn );
		if ( id.Parent is ExpressionStatementSyntax es && es.Expression == id )
		{
			if ( _yieldTo is null ) { _l.Error( el.Start, "an element here does nothing: return it, keep it in a variable or put it inside another element" ); return; }
			HostOf( es ).Body = () => build().G( $"Gsx.Add( {_yieldTo}, {v} );" );
			return;
		}
		Hoist( id, fn, build, true );
	}

	/// <summary>Hooks and state setters. True when the call and what is inside it are done.</summary>
	bool Invocation( InvocationExpressionSyntax inv, string name, FunctionCtx fn, int depth )
	{
		var args = inv.ArgumentList.Arguments;
		if ( fn is not null && fn.Setters.Contains( name ) )
		{
			if ( args.Count == 1 && args[0].Expression is SimpleLambdaExpressionSyntax { ExpressionBody: not null } update )
			{
				var p = update.Parameter.Identifier.Text;
				foreach ( var use in update.ExpressionBody.DescendantNodesAndSelf().OfType<IdentifierNameSyntax>().Where( i => i.Identifier.Text == p ) )
					Replace( Start( use ), End( use ), () => new Frag().G( name + ".Value" ) );
				Replace( Start( inv ), End( inv ), () => new Frag().G( name + ".Set( " ).A( Slice( update.ExpressionBody ) ).G( " )" ) );
				Visit( update.ExpressionBody, fn, depth );
				return true;
			}
			Replace( Start( inv.Expression ), End( inv.Expression ), () => new Frag().G( name + ".Set" ) );
			return false;
		}
		switch ( name )
		{
			case "UseState":
			case "UseRef":
			case "UseAnimation":
				{
					if ( fn is null ) { _l.Error( Start( inv ), name + " must be inside a method" ); return false; }
					fn.NeedsScope = true;
					var key = _l.Key( fn, null );
					Replace( Start( inv.Expression ), End( inv.Expression ), () => new Frag().G( name == "UseAnimation" ? "Gsx.UseAnimation" : "Gsx.UseState" ) );
					InsertAfter( End( inv.ArgumentList.OpenParenToken ), () => new Frag().G( " " + key + "," ) );
					return false;
				}
			case "UseEffect":
				{
					if ( fn is null || inv.Parent is not ExpressionStatementSyntax es || args.Count == 0 || args[0].Expression is not AnonymousFunctionExpressionSyntax effect )
					{
						_l.Error( Start( inv ), "UseEffect is a statement: UseEffect( () => { ... }, [dependencies] );" );
						return false;
					}
					fn.NeedsScope = true;
					var key = _l.Key( fn, null );
					var deps = new List<ExpressionSyntax>();
					bool listed = args.Count > 1;
					foreach ( var a in args.Skip( 1 ) )
					{
						if ( a.Expression is CollectionExpressionSyntax list )
							deps.AddRange( list.Elements.OfType<ExpressionElementSyntax>().Select( x => x.Expression ) );
						else if ( a.Expression is ImplicitArrayCreationExpressionSyntax arr ) deps.AddRange( arr.Initializer.Expressions );
						else if ( a.Expression is ArrayCreationExpressionSyntax arr2 && arr2.Initializer is not null ) deps.AddRange( arr2.Initializer.Expressions );
						else deps.Add( a.Expression );
					}
					HostOf( es ).Body = () =>
					{
						var f = new Frag();
						if ( listed )
						{
							if ( deps.Count == 0 ) f.G( $"if ( Gsx.UseMount( {key} ) )\n" );
							else
							{
								f.G( $"if ( Gsx.UseChanged( {key}, " );
								foreach ( var _ in deps ) f.G( "Gsx.Dep( " );
								f.G( "0u" );
								foreach ( var d in deps ) f.G( ", " ).A( Slice( d ) ).G( " )" );
								f.G( " ) )\n" );
							}
						}
						f.G( "{\n" );
						if ( effect.Block is not null ) f.A( Slice( End( effect.Block.OpenBraceToken ), Start( effect.Block.CloseBraceToken ) ) );
						else f.A( Slice( effect.ExpressionBody ) ).G( ";" );
						f.G( "\n}" );
						return f;
					};
					foreach ( var a in args ) Visit( a, fn, depth );
					return true;
				}
			case "UseMemo":
			case "UseCallback":
				_l.Error( Start( inv ), name + " isn't needed: a render runs every frame on the GPU, compute the value where you use it" );
				return false;
			case "UseContext":
			case "UseReducer":
				_l.Error( Start( inv ), name + " isn't supported: keep the value in a field of the component or in UseState" );
				return false;
		}
		if ( name.Length > 3 && name.StartsWith( "Use", StringComparison.Ordinal ) && char.IsUpper( name[3] ) && fn is not null )
		{
			fn.NeedsScope = true;
			var key = _l.Key( fn, null );
			Hoist( inv, fn, () => new Frag().G( $"Gsx.Enter( {key} );\n" ), false );
		}
		return false;
	}

	// ---------------------------------------------------------------- JSX children

	/// <summary>The statements of a <c>{expression}</c> child: what it evaluates to is added to <paramref name="parent"/>.</summary>
	public Frag Yield( string parent, FunctionCtx fn )
	{
		var f = RootPre();
		f.A( EmitValue( (ExpressionSyntax)Root, ( node, x ) =>
		{
			var add = new Frag();
			if ( node.DescendantNodesAndSelf().OfType<InvocationExpressionSyntax>().Any() )
				add.G( $"Gsx.Enter( {_l.Key( fn, null )} );\n" );
			return add.G( $"Gsx.Add( {parent}, " ).A( x ).G( " );\n" );
		}, true ) );
		return f;
	}
}
