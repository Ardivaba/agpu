using System.Globalization;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Operations;

namespace GSharp;

sealed partial class FuncEmitter
{
	void Stmt( IOperation s )
	{
		var saved = _stmt;
		_stmt = s;
		try { StmtInner( s ); }
		finally { _stmt = saved; }
	}

	void Block( IOperation s )
	{
		Brace( "{" );
		_indent++;
		if ( s is IBlockOperation b ) foreach ( var x in b.Operations ) Stmt( x );
		else Stmt( s );
		_indent--;
		Brace( "}" );
	}

	/// <summary>A brace: joins the current output line (no position of its own).</summary>
	void Brace( string text ) => _out.Add( new GLine( null, 0, _indent, text ) );

	void StmtInner( IOperation s )
	{
		switch ( s )
		{
			case IBlockOperation b:
				Line( "{" );
				_indent++;
				foreach ( var x in b.Operations ) Stmt( x );
				_indent--;
				Brace( "}" );
				return;

			case IVariableDeclarationGroupOperation g:
				foreach ( var d in g.Declarations )
					foreach ( var v in d.Declarators ) LocalDeclaration( v, d );
				return;

			case IExpressionStatementOperation e:
				Line( StatementExpression( e.Operation ) + ";" );
				return;

			case IReturnOperation r:
				if ( r.Kind != OperationKind.Return ) { Error( r, "iterators (yield) aren't supported" ); return; }
				Line( r.ReturnedValue is null ? "return;" : $"return {Expr( r.ReturnedValue )};" );
				return;

			case IConditionalOperation c:
				If( c, elseIf: false );
				return;

			case IForLoopOperation f:
				For( f );
				return;

			case IForEachLoopOperation fe:
				ForEach( fe );
				return;

			case IWhileLoopOperation w:
				Error( w, "while/do loops aren't allowed: GPU loops must be bounded. Use a for loop with a limit (for ( int i = 0; i < Max && condition; i++ ))" );
				return;

			case IBranchOperation br:
				if ( br.BranchKind == BranchKind.Break ) Line( "break;" );
				else if ( br.BranchKind == BranchKind.Continue ) Line( "continue;" );
				else Error( br, "goto isn't supported" );
				return;

			case ISwitchOperation sw:
				Switch( sw );
				return;

			case ILocalFunctionOperation:
				return;   // emitted when called

			case IEmptyOperation:
				return;

			case IThrowOperation:
				Error( s, "exceptions aren't supported on the GPU" );
				return;

			case ITryOperation:
			case IUsingOperation:
			case ILockOperation:
			case IUsingDeclarationOperation:
				Error( s, $"'{FirstWord( s )}' isn't supported on the GPU" );
				return;

			case ILabeledOperation:
				Error( s, "labels aren't supported" );
				return;
		}
		Error( s, $"statement '{FirstWord( s )}' isn't supported by GPU# ({s.Kind})" );
	}

	static string FirstWord( IOperation s )
	{
		var t = s.Syntax.ToString();
		var i = t.IndexOfAny( new[] { ' ', '(', '\n' } );
		return i > 0 ? t[..i] : t;
	}

	/// <summary>An expression used as a statement: assignments through setters and message sends are allowed here.</summary>
	string StatementExpression( IOperation e ) => e switch
	{
		ISimpleAssignmentOperation a => Assign( a, statement: true ),
		ICompoundAssignmentOperation c => CompoundAssign( c, statement: true ),
		IIncrementOrDecrementOperation i => Increment( i, statement: true ),
		IInvocationOperation inv => Invocation( inv, statement: true ),
		_ => Expr( e ),
	};

	void LocalDeclaration( IVariableDeclaratorOperation v, IVariableDeclarationOperation d )
	{
		var local = v.Symbol;
		var loc = v.Syntax.GetLocation();
		if ( IsTexture( local.Type ) ) { Error( v, "textures can't be stored in local variables: use the property directly" ); return; }
		if ( local.IsRef ) { Error( v, "ref locals aren't supported" ); return; }
		var init = v.Initializer?.Value ?? d.Initializer?.Value;
		string value = init is null ? null : Expr( init );
		var name = Declare( local );
		var type = TypeName( local.Type, loc, value );
		if ( local.Type is IArrayTypeSymbol )
		{
			if ( value is null ) { Error( v, "arrays need an initializer: new float[4] or new[] { ... }" ); return; }
			var open = type.IndexOf( '[' );
			Line( $"{type[..open]} {name}{type[open..]} = {value};", v );
			return;
		}
		Line( value is null ? $"{type} {name};" : $"{type} {name} = {value};", v );
		// a resolved reference: its instance index, kept in step by every assignment (FuncEmitter.Resolve.cs)
		if ( ResolvedType( local.Type ) is INamedTypeSymbol c && !_noResolve.Contains( local ) )
		{
			var companion = CompanionName( name );
			_resolved[local] = companion;
			var known = init is null ? null : KnownCompanion( init, c );
			Line( $"uint {companion} = {(value is null ? "SG_NONE" : known ?? $"{c.Name}_Find({name})")};", v );
		}
	}

	void If( IConditionalOperation c, bool elseIf, string precomputed = null )
	{
		var cond = precomputed ?? Expr( c.Condition );
		Line( (elseIf ? "else if (" : "if (") + cond + ")", c );
		Block( c.WhenTrue );
		if ( c.WhenFalse is null ) return;
		if ( c.WhenFalse is IConditionalOperation n && n.Type is null )
		{
			var saved = _stmt;
			_stmt = n;
			var ncond = Expr( n.Condition );
			if ( _pre.Count == 0 ) If( n, elseIf: true, ncond );
			else
			{
				// the condition needs temporaries: else { temps; if (...) }
				var pending = _pre.ToList();
				_pre.Clear();
				Line( "else", n );
				Brace( "{" );
				_indent++;
				_pre.AddRange( pending );
				If( n, elseIf: false, ncond );
				_indent--;
				Brace( "}" );
			}
			_stmt = saved;
			return;
		}
		Line( "else", c.WhenFalse );
		Block( c.WhenFalse );
	}

	void For( IForLoopOperation f )
	{
		if ( f.Condition is null ) { Error( f, "a for loop needs a condition (GPU loops must be bounded)" ); return; }
		string init = "";
		var wrap = false;
		if ( f.Before.Length == 1 && f.Before[0] is IVariableDeclarationGroupOperation g && g.Declarations.Length == 1 )
		{
			var parts = new List<string>();
			string type = null;
			foreach ( var v in g.Declarations[0].Declarators )
			{
				var value = v.Initializer?.Value ?? g.Declarations[0].Initializer?.Value;
				var t = TypeName( v.Symbol.Type, v.Syntax.GetLocation() );
				type ??= t;
				parts.Add( value is null ? Declare( v.Symbol ) : $"{Declare( v.Symbol )} = {Expr( value )}" );
			}
			init = $"{type} {string.Join( ", ", parts )}";
		}
		else if ( f.Before.Length > 0 )
		{
			if ( f.Before.All( b => b is IExpressionStatementOperation ) )
				init = string.Join( ", ", f.Before.Select( b => StatementExpression( ((IExpressionStatementOperation)b).Operation ) ) );
			else
			{
				wrap = true;
				Line( "{", f );
				_indent++;
				foreach ( var b in f.Before ) Stmt( b );
			}
		}
		_inLoopCondition = true;
		var cond = Expr( f.Condition );
		var step = string.Join( ", ", f.AtLoopBottom.Select( a => StatementExpression( a is IExpressionStatementOperation es ? es.Operation : a ) ) );
		_inLoopCondition = false;
		var control = LoopControl( f.Condition, out var fromAttribute );
		if ( control == "dont_unroll" && fromAttribute && T.Project.OpaqueRolledLoops )
		{
			U.UsesRolledZero = true;
			cond = $"{P( cond )} && (sgRolledZero == 0)";
		}
		Line( $"{(control is null ? "" : $"[[{control}]] ")}for ({init}; {cond}; {step})", f );
		Block( f.Body );
		if ( wrap )
		{
			_indent--;
			Brace( "}" );
		}
	}

	void ForEach( IForEachLoopOperation fe )
	{
		var coll = fe.Collection;
		while ( coll is IConversionOperation c ) coll = c.Operand;
		var loopVar = (fe.LoopControlVariable as IVariableDeclaratorOperation)?.Symbol
			?? ((fe.LoopControlVariable as IVariableDeclarationOperation)?.Declarators.FirstOrDefault()?.Symbol);
		if ( loopVar is null ) { Error( fe, "unsupported foreach variable (deconstruction?)" ); return; }

		if ( coll is IInvocationOperation inv && inv.TargetMethod.GlslIntrinsic() == "All" )
		{
			var t = inv.TargetMethod.TypeArguments[0];
			var name = Declare( loopVar );
			var cs = T.ConcreteOf( t );
			if ( cs.Count == 0 ) Warning( fe, $"there are no {t.Name} component types: this loop never runs" );
			foreach ( var c in cs )
			{
				var i = Tmp( "sg_i" );
				Line( $"for (uint {i} = 0u; {i} < {c.Name}_Count(); {i}++)", fe );
				Brace( "{" );
				_indent++;
				Line( $"if (!{c.Name}_Get_Enabled({i})) continue;", fe );
				Line( $"uint {name} = {c.Name}_Get_Entity({i});", fe );
				_bound[loopVar] = new InstRecv( c, i, name );
				if ( fe.Body is IBlockOperation b ) foreach ( var x in b.Operations ) Stmt( x );
				else Stmt( fe.Body );
				_bound.Remove( loopVar );
				_indent--;
				Brace( "}" );
			}
			return;
		}

		if ( coll.Type is IArrayTypeSymbol arr )
		{
			var a = Expr( coll );
			if ( !IsAtomic( a ) || a.Contains( '(' ) )
			{
				var tmpName = Tmp( "sg_a" );
				var at = TypeName( arr, fe.Syntax.GetLocation(), a );
				var open = at.IndexOf( '[' );
				Line( $"{at[..open]} {tmpName}{at[open..]} = {a};", fe );
				a = tmpName;
			}
			var k = Tmp( "sg_k" );
			var name = Declare( loopVar );
			var control = LoopControl( null, out _ );
			var bound = control == "dont_unroll" && T.Project.OpaqueRolledLoops ? $"{a}.length() + sgRolledZero" : $"{a}.length()";
			if ( bound != $"{a}.length()" ) U.UsesRolledZero = true;
			Line( $"{(control is null ? "" : $"[[{control}]] ")}for (int {k} = 0; {k} < {bound}; {k}++)", fe );
			Brace( "{" );
			_indent++;
			Line( $"{TypeName( arr.ElementType, fe.Syntax.GetLocation() )} {name} = {a}[{k}];", fe );
			if ( fe.Body is IBlockOperation b ) foreach ( var x in b.Operations ) Stmt( x );
			else Stmt( fe.Body );
			_indent--;
			Brace( "}" );
			return;
		}

		if ( coll is IInvocationOperation cinv && cinv.TargetMethod.GlslIntrinsic() == "Contacts" )
		{
			// Physics.Contacts( body ): the body's list of the last physics step (sgpu_components.glsl sgContact*)
			var b = Tmp( "sg_cb" );
			var k = Tmp( "sg_ck" );
			var n = Tmp( "sg_cn" );
			var name = Declare( loopVar );
			Line( $"uint {b} = {Expr( cinv.Arguments[0].Value )};", fe );
			Line( $"for (uint {k} = sgContactFirst({b}), {n} = 0u; {k} != SG_NONE && {n} < SG_CONTACTS_MAX_WALK; {k} = sgContactNext({k}, {b}), {n}++)", fe );
			Brace( "{" );
			_indent++;
			Line( $"SgCollision {name} = sgContactAt({k}, {b});", fe );
			if ( fe.Body is IBlockOperation cb ) foreach ( var x in cb.Operations ) Stmt( x );
			else Stmt( fe.Body );
			_indent--;
			Brace( "}" );
			return;
		}

		Error( fe, "foreach works over Scene.All<T>(), Physics.Contacts( body ) and arrays only" );
	}

	/// <summary>
	/// The loop's unrolling control: "dont_unroll" for a Loop.Rolled bound (or a [Rolled] method), "unroll" for Loop.Unrolled
	/// (or [Unrolled]), null otherwise. <paramref name="fromAttribute"/>: it comes from the method's attribute (the bound has no
	/// Loop.Rolled to hide the count in).
	/// </summary>
	string LoopControl( IOperation condition, out bool fromAttribute )
	{
		fromAttribute = false;
		string control = null;
		if ( condition is not null )
			foreach ( var d in condition.DescendantsAndSelf() )
				if ( d is IInvocationOperation inv && inv.TargetMethod.GlslIntrinsic() is "Rolled" or "Unrolled" )
				{
					control = inv.TargetMethod.GlslIntrinsic() == "Rolled" ? "dont_unroll" : "unroll";
					break;
				}
		if ( control is null && F?.Key.Symbol is IMethodSymbol m )
		{
			if ( m.Has( "Rolled" ) ) control = "dont_unroll";
			else if ( m.Has( "Unrolled" ) ) control = "unroll";
			fromAttribute = control is not null;
		}
		if ( control is not null ) U.UsesLoopControl = true;
		return control;
	}

	void Switch( ISwitchOperation sw )
	{
		var vt = sw.Value.Type;
		var simple = SimpleGlsl( vt );
		if ( simple is not ("int" or "uint") ) { Error( sw, "switch works on int, uint and enums (use if/else for other types)" ); return; }
		foreach ( var c in sw.Cases )
			foreach ( var cl in c.Clauses )
				if ( cl is not (ISingleValueCaseClauseOperation or IDefaultCaseClauseOperation) || (cl is ISingleValueCaseClauseOperation sv && !sv.Value.ConstantValue.HasValue) )
				{
					Error( cl, "switch cases must be constants (patterns: use if/else)" );
					return;
				}
		Line( $"switch ({Expr( sw.Value )})", sw );
		Brace( "{" );
		foreach ( var c in sw.Cases )
		{
			foreach ( var cl in c.Clauses )
				Line( cl is ISingleValueCaseClauseOperation sv ? $"case {Expr( sv.Value )}:" : "default:", cl );
			_indent++;
			foreach ( var x in c.Body ) Stmt( x );
			_indent--;
		}
		Brace( "}" );
	}

	void Warning( IOperation at, string message ) => T.Warning( at.Syntax.GetLocation(), message );
}
