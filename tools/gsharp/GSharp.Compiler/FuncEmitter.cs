using System.Globalization;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Operations;

namespace GSharp;

/// <summary>What a member access is applied to.</summary>
abstract record Recv;
/// <summary>This instance (field names are its storage).</summary>
sealed record SelfRecv : Recv;
/// <summary>An instance of a known concrete component type: index and entity expressions.</summary>
sealed record InstRecv( INamedTypeSymbol C, string Inst, string Entity ) : Recv;
/// <summary>A component reference of static type S (entity id), concrete type known at run time only.</summary>
record EntRecv( ITypeSymbol S, string Entity ) : Recv;
/// <summary>
/// A reference whose static type has one concrete type C, already resolved: <paramref name="Inst"/> is C_Find(entity)
/// (SG_NONE when the entity has no C). Accesses guard on it and read through it, with the defaults of the entity
/// lookups (a miss reads the default value). Everything without a resolved path falls back to the EntRecv behaviour.
/// </summary>
sealed record ResolvedRecv( ITypeSymbol S, string Entity, INamedTypeSymbol C, string Inst ) : EntRecv( S, Entity );
/// <summary>A value (struct) receiver.</summary>
sealed record ValRecv( string Text ) : Recv;
sealed record StaticRecv : Recv;

/// <summary>Translates one function body (or a constant expression) from Roslyn IOperations to GLSL.</summary>
sealed partial class FuncEmitter
{
	readonly Unit U;
	readonly Translator T;
	readonly Func F;
	readonly Dictionary<ISymbol, string> _names = new( SymbolEqualityComparer.Default );
	readonly HashSet<string> _taken = new( StringComparer.Ordinal );
	readonly Dictionary<ISymbol, InstRecv> _bound = new( SymbolEqualityComparer.Default );
	readonly List<GLine> _out = new();
	readonly List<GLine> _pre = new();
	int _indent = 1;
	int _tmp;
	IOperation _stmt;
	bool _inLoopCondition;
	bool _structSelf;

	FuncMode Mode => F?.Key.Mode ?? FuncMode.Self;
	INamedTypeSymbol RemoteType => F?.Key.Remote;

	public FuncEmitter( Unit u, Func f )
	{
		U = u;
		T = u.T;
		F = f;
		foreach ( var n in u.FieldByName.Keys ) _taken.Add( n );
	}

	void Error( IOperation at, string message ) => U.Error( (at ?? _stmt)?.Syntax?.GetLocation(), message );
	void Error( Location at, string message ) => U.Error( at, message );

	// ------------------------------------------------------------------ function

	public void Emit()
	{
		var sym = F.Key.Symbol;
		var method = sym as IMethodSymbol;
		var node = sym.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
		if ( method is null || node is null ) { Error( sym.Locations.FirstOrDefault(), $"'{sym.Name}' can't be compiled for the GPU" ); return; }
		if ( method.IsGenericMethod ) { Error( sym.Locations.FirstOrDefault(), "generic methods aren't supported" ); return; }
		if ( method.IsAsync ) { Error( sym.Locations.FirstOrDefault(), "async methods aren't supported on the GPU" ); return; }

		var model = T.Model( node.SyntaxTree );
		IOperation body = model.GetOperation( node );
		if ( body is IMethodBodyOperation mb ) body = (IOperation)mb.BlockBody ?? mb.ExpressionBody;
		else if ( body is ILocalFunctionOperation lf ) body = lf.Body;
		else if ( body is IConstructorBodyOperation cb ) body = cb.BlockBody ?? cb.ExpressionBody;
		if ( body is null ) { Error( sym.Locations.FirstOrDefault(), $"'{sym.Name}' has no body" ); return; }

		// header
		var ps = new List<string>();
		var traced = F.Name.EndsWith( "_" ) && method.Parameters.FirstOrDefault()?.Type.ToDisplayString() == "Sandbox.Gpu.Ray" && method.Parameters.Length == 3;
		if ( Mode == FuncMode.Remote ) ps.Add( "uint sg_inst" );
		var structMethod = Mode == FuncMode.Static && !method.IsStatic && method.ContainingType.TypeKind == TypeKind.Struct;
		var ctor = method.MethodKind == MethodKind.Constructor;
		string structName = null;
		if ( structMethod || ctor )
		{
			structName = TypeName( method.ContainingType, sym.Locations.FirstOrDefault() );
			_structSelf = true;
			if ( structMethod ) ps.Add( (Mutates( body ) ? "inout " : "") + structName + " self" );
		}
		// resolved references: by-value reference parameters carry their instance index (C_Find of the entity) as a
		// companion parameter; engine-called roots keep their signature and resolve on entry
		ScanNoResolve( body );
		var companions = TakesCompanions( method, F );
		var wrapParams = new List<string>( ps );
		var wrapArgs = ps.Select( x => x.Substring( x.LastIndexOf( ' ' ) + 1 ) ).ToList();
		var entryResolves = new List<string>();
		// a specialized clone (FuncEmitter.Hoist.cs): bound parameters become locals holding their frame invariant
		var bindings = Bindings();
		var boundDecls = new List<string>();
		foreach ( var p in method.Parameters )
		{
			if ( bindings is not null && bindings.TryGetValue( p.Ordinal, out var bound ) )
			{
				_invParams[p] = bound;
				// partly bound (fields the caller changes): the parameter stays, its other fields read as invariants
				if ( !bound.Partial )
				{
					boundDecls.Add( $"{TypeName( p.Type, p.Locations.FirstOrDefault() )} {Declare( p )} = {bound.Text};" );
					continue;
				}
			}
			var name = Declare( p );
			var mod = p.RefKind switch { RefKind.Ref => "inout ", RefKind.Out => "out ", _ => "" };
			if ( p.Type is IArrayTypeSymbol ) { Error( p.Locations.FirstOrDefault(), "array parameters aren't supported (pass the elements, or keep the array in a field)" ); continue; }
			var decl = mod + TypeName( p.Type, p.Locations.FirstOrDefault() ) + " " + name;
			ps.Add( decl );
			wrapParams.Add( decl );
			wrapArgs.Add( name );
			if ( !CompanionParam( p ) ) continue;
			var c = ResolvedType( p.Type );
			if ( companions )
			{
				var cn = CompanionName( name );
				ps.Add( "uint " + cn );
				wrapArgs.Add( $"{c.Name}_Find({name})" );
				if ( !_noResolve.Contains( p ) ) _resolved[p] = cn;
			}
			else if ( F.Root && !_noResolve.Contains( p ) )
			{
				var cn = CompanionName( name );
				entryResolves.Add( $"uint {cn} = {c.Name}_Find({name});" );
				_resolved[p] = cn;
			}
		}
		var ret = ctor ? structName : method.ReturnsVoid ? "void" : TypeName( method.ReturnType, sym.Locations.FirstOrDefault() );
		F.Header += $"{ret} {F.Name}({string.Join( ", ", ps )})";
		_ = traced;
		if ( companions )
		{
			// F_sgr(...): the same call for callers without the indices at hand (each argument evaluated once)
			var w = U.Helper( F.Name + ResolveWrapperSuffix, new[]
			{
				$"{ret} {F.Name}{ResolveWrapperSuffix}({string.Join( ", ", wrapParams )})",
				"{",
				$"    {(ret == "void" ? "" : "return ")}{F.Name}({string.Join( ", ", wrapArgs )});",
				"}",
			} );
			w.Calls.Add( F.Key );
		}

		_indent = 1;
		foreach ( var r in entryResolves ) Line( r, body );
		foreach ( var d in boundDecls ) Line( d, body );
		if ( ctor ) Line( $"{structName} self = {DefaultOf( method.ContainingType, body )};", body );
		if ( body is IBlockOperation block ) foreach ( var s in block.Operations ) Stmt( s );
		else Stmt( body );
		if ( ctor ) Line( "return self;", body );
		F.Body.AddRange( _out );
	}

	/// <summary>A constant-ish expression (field defaults, globals): the same translation, no statements.</summary>
	public string ConstantExpression( IOperation op ) => Expr( op );

	static bool Mutates( IOperation body ) =>
		body.Descendants().Any( d => d switch
		{
			ISimpleAssignmentOperation a => RootIsThis( a.Target ),
			ICompoundAssignmentOperation c => RootIsThis( c.Target ),
			IIncrementOrDecrementOperation i => RootIsThis( i.Target ),
			IArgumentOperation arg when arg.Parameter?.RefKind is RefKind.Ref or RefKind.Out => RootIsThis( arg.Value ),
			_ => false,
		} );

	static bool RootIsThis( IOperation t )
	{
		while ( true )
		{
			switch ( t )
			{
				case IInstanceReferenceOperation: return true;
				case IFieldReferenceOperation f: t = f.Instance; break;
				case IPropertyReferenceOperation p: t = p.Instance; break;
				case IArrayElementReferenceOperation a: t = a.ArrayReference; break;
				default: return false;
			}
			if ( t is null ) return false;
		}
	}

	// ------------------------------------------------------------------ names and types

	string Declare( ISymbol local )
	{
		if ( _names.TryGetValue( local, out var n ) ) return n;
		n = Symbols.Safe( local.Name, _taken );
		if ( U.GlobalNames.Contains( n ) ) n += "_";
		_names[local] = n;
		_taken.Add( n );
		return n;
	}

	string NameOf( ISymbol local ) => _names.TryGetValue( local, out var n ) ? n : Declare( local );

	string Tmp( string hint = "sg_t" ) => $"{hint}{_tmp++}";

	/// <summary>Records a call to helper <paramref name="name"/>; true when it still has to be defined.</summary>
	bool NeedHelper( string name )
	{
		F?.Calls.Add( Unit.HelperKey( name ) );
		return !U.HasHelper( name );
	}

	/// <summary>GLSL type of a C# type (arrays: element + "[N]" when <paramref name="sizedFrom"/> gives a size).</summary>
	public string TypeName( ITypeSymbol t, Location at, string sizedFrom = null )
	{
		switch ( t.SpecialType )
		{
			case SpecialType.System_Single: return "float";
			case SpecialType.System_Int32: return "int";
			case SpecialType.System_UInt32: return "uint";
			case SpecialType.System_Boolean: return "bool";
			case SpecialType.System_Void: return "void";
			case SpecialType.System_Double: Error( at, "double isn't supported on the GPU: use float (and float literals: 1.0f)" ); return "float";
			case SpecialType.System_String: U.UseInclude( "sgpu_ui.glsl" ); return "SgText";
			case SpecialType.System_Int64:
			case SpecialType.System_UInt64:
			case SpecialType.System_Int16:
			case SpecialType.System_UInt16:
			case SpecialType.System_Byte:
			case SpecialType.System_SByte:
			case SpecialType.System_Char:
			case SpecialType.System_Decimal:
				Error( at, $"'{t.ToDisplayString()}' isn't supported on the GPU: use int, uint or float" ); return "int";
		}
		if ( t.TypeKind == TypeKind.Enum ) return (t as INamedTypeSymbol)?.EnumUnderlyingType?.SpecialType == SpecialType.System_UInt32 ? "uint" : "int";
		if ( t is IArrayTypeSymbol arr )
		{
			var e = TypeName( arr.ElementType, at );
			if ( arr.Rank != 1 ) Error( at, "only one-dimensional arrays are supported" );
			int len = sizedFrom is not null ? ArrayLength( sizedFrom ) : 0;
			return len > 0 ? $"{e}[{len}]" : $"{e}[]";
		}
		var g = t.Attr( "GlslType" )?.StringArg();
		if ( g is not null ) return g;
		if ( t.IsComponentRef() ) return "uint";
		if ( t is INamedTypeSymbol n && n.TypeKind == TypeKind.Struct && n.InSource() ) return U.StructName( n, at );
		Error( at, $"'{t.ToDisplayString()}' can't be used on the GPU (no allocation: use structs, GPU# math types and component references)" );
		return "int";
	}

	/// <summary>The length of an array constructor "T[N](...)" / "T[](a, b)" text.</summary>
	static int ArrayLength( string ctor )
	{
		var o = ctor.IndexOf( '[' );
		var c = o < 0 ? -1 : ctor.IndexOf( ']', o );
		if ( o < 0 || c < 0 ) return 0;
		var inner = ctor[(o + 1)..c];
		if ( inner.Length > 0 && int.TryParse( inner, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n ) ) return n;
		// count top-level arguments
		var open = ctor.IndexOf( '(', c );
		if ( open < 0 ) return 0;
		int depth = 0, count = 0;
		bool any = false;
		for ( int i = open + 1; i < ctor.Length; i++ )
		{
			var ch = ctor[i];
			if ( ch is '(' or '[' ) depth++;
			else if ( ch is ')' or ']' ) { if ( depth == 0 ) break; depth--; }
			else if ( ch == ',' && depth == 0 ) count++;
			else if ( !char.IsWhiteSpace( ch ) ) any = true;
		}
		return any ? count + 1 : 0;
	}

	/// <summary>GLSL zero value of a type.</summary>
	public string DefaultOf( ITypeSymbol t, IOperation at )
	{
		var g = TypeName( t, at?.Syntax?.GetLocation() );
		return DefaultOfGlsl( g, t, at );
	}

	string DefaultOfGlsl( string g, ITypeSymbol t, IOperation at )
	{
		switch ( g )
		{
			case "float": return "0.0";
			case "int": return "0";
			case "uint": return "0u";
			case "bool": return "false";
			case "vec2": case "vec3": case "vec4": return g + "(0.0)";
			case "ivec2": case "ivec3": case "ivec4": return g + "(0)";
			case "uvec2": case "uvec3": case "uvec4": return g + "(0u)";
			case "mat4": return "mat4(0.0)";
			case "SgTransform": return "SgTransform(vec3(0.0), vec4(0.0, 0.0, 0.0, 1.0), vec3(1.0))";
			case "SgRay": return "SgRay(vec3(0.0), vec3(1.0, 0.0, 0.0))";
		}
		if ( t is INamedTypeSymbol n && n.TypeKind == TypeKind.Struct && n.InSource() )
		{
			var parts = new List<string>();
			foreach ( var m in n.GetMembers() )
			{
				if ( m.IsStatic || m.IsImplicitlyDeclared ) continue;
				ITypeSymbol mt = m switch { IFieldSymbol f when f.AssociatedSymbol is null => f.Type, IPropertySymbol p when Unit.IsAutoProperty( p ) => p.Type, _ => null };
				if ( mt is null ) continue;
				if ( mt is IArrayTypeSymbol ) { Error( at, $"struct '{n.Name}' with an array member can't be default-constructed" ); return g + "(0)"; }
				parts.Add( DefaultOf( mt, at ) );
				if ( ResolvedType( mt ) is not null ) parts.Add( "SG_NONE" );   // the reference's instance index: C_Find(0u)
			}
			return $"{g}({string.Join( ", ", parts )})";
		}
		Error( at, $"no default value for '{t?.ToDisplayString() ?? g}'" );
		return g + "(0)";
	}

	// ------------------------------------------------------------------ output

	void Line( string text, IOperation at = null )
	{
		var syntax = (at ?? _stmt)?.Syntax;
		string file = null;
		int line = 0;
		if ( syntax is not null )
		{
			var span = syntax.GetLocation().GetMappedLineSpan();
			file = span.Path;
			line = span.StartLinePosition.Line + 1;
		}
		if ( _pre.Count > 0 )
		{
			foreach ( var p in _pre ) _out.Add( p with { Indent = _indent } );
			_pre.Clear();
		}
		_out.Add( new GLine( file, line, _indent, text ) );
	}

	void Pre( string text )
	{
		if ( _inLoopCondition ) Error( (IOperation)null, "this expression needs a temporary and can't be used in a loop condition: compute it in the loop body" );
		var syntax = _stmt?.Syntax;
		var span = syntax?.GetLocation().GetMappedLineSpan();
		_pre.Add( new GLine( span?.Path, (span?.StartLinePosition.Line ?? -1) + 1, _indent, text ) );
	}

	/// <summary>Wraps an expression in parentheses unless it is a single operand.</summary>
	public static string P( string e )
	{
		if ( IsAtomic( e ) ) return e;
		return "(" + e + ")";
	}

	static bool IsAtomic( string e )
	{
		if ( string.IsNullOrEmpty( e ) ) return true;
		if ( e[0] == '-' || e[0] == '!' || e[0] == '~' ) return false;
		int depth = 0;
		for ( int i = 0; i < e.Length; i++ )
		{
			var c = e[i];
			if ( c is '(' or '[' ) depth++;
			else if ( c is ')' or ']' ) depth--;
			else if ( depth == 0 && " +-*/%<>=!&|^?:,".IndexOf( c ) >= 0 )
			{
				// exponent sign inside a float literal (1e-08)
				if ( (c == '-' || c == '+') && i > 0 && (e[i - 1] == 'e' || e[i - 1] == 'E') && i > 1 && char.IsDigit( e[i - 2] ) ) continue;
				return false;
			}
		}
		return true;
	}
}
