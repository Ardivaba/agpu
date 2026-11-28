using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Operations;

namespace GSharp;

/// <summary>A specialized clone's parameter bound to a frame invariant (GLSL text and the functions it calls). Dirty: the
/// struct fields the caller may have changed: the clone keeps the parameter and only its other fields are invariant.</summary>
sealed record InvBinding( string Text, List<FuncKey> Deps, string[] Dirty )
{
	public bool Partial => Dirty.Length > 0;
}

/// <summary>
/// Frame-invariant expressions beyond whole calls (InvariantCall):
/// <list type="bullet">
/// <item>Hoisting: a maximal pure subexpression whose leaves are frame invariants (parameterless static calls such as
/// Weather.Read(), locals assigned once from one, their struct fields, constants), e.g. mix( zen, hor, e.RainAmount ),
/// becomes a synthetic frame slot <c>sgx_&lt;hash&gt;_v</c> that the Prelude computes once per frame. The call site is the
/// macro <c>sgx_&lt;hash&gt;(original)</c>: it loads the slot where the frame constants are bound (Unit.WriteHoistMacro) and
/// is the original expression everywhere else, so compute programs keep their exact per-thread semantics.</item>
/// <item>Specialization: a call that passes a frame invariant to a by-value parameter, e.g. Light.SkyIrradiance( e, n ) or
/// gi.TraceScene( e, ... ), calls a clone (<c>F_sgs</c>, key Variant "sgs:...") that binds the parameter on entry, so the
/// palettes inside it hoist too. Graphics programs only (SG_SPEC: compute calls the original with the caller's value).</item>
/// </list>
/// </summary>
sealed partial class FuncEmitter
{
	/// <summary>Bound parameters of a specialized clone: GLSL of the frame invariant and the functions it calls.</summary>
	readonly Dictionary<IParameterSymbol, InvBinding> _invParams = new( SymbolEqualityComparer.Default );
	/// <summary>Translating a hoisted expression's frame-invariant form: locals and bound parameters become their values.</summary>
	bool _subst;
	bool _hoisting;
	readonly Dictionary<(ISymbol, string), (bool Ok, bool Leaf)> _invSymbols = new();
	readonly Dictionary<ISymbol, (bool Whole, HashSet<string> Fields)> _writes = new( SymbolEqualityComparer.Default );

	/// <summary>GSC_HOIST=1 / 0 overrides the project's sgpu.gsharp.hoistExpressions (A/B measurements).</summary>
	static readonly string HoistOverride = Environment.GetEnvironmentVariable( "GSC_HOIST" );
	bool HoistOn => (HoistOverride is null or "" ? T.Project.HoistExpressions : HoistOverride != "0") && F is not null && T.Project.MemoizeInvariants && T.Project.FrameInvariants;

	static readonly HashSet<string> PureValueTypes = new( StringComparer.Ordinal )
	{ "Vector2", "Vector3", "Vector4", "Vector2Int", "Vector3Int", "Vector4Int", "Color", "MathF", "Math", "MathX" };

	static bool PureLibraryType( ITypeSymbol t ) => t is not null && !t.InSource() && (t.Has( "GlslBuiltins" ) || PureValueTypes.Contains( t.Name ));

	/// <summary>Writes to a local or parameter in the current method: whole-value writes, and first-level fields written.</summary>
	(bool Whole, HashSet<string> Fields) WritesOf( ISymbol s )
	{
		if ( _writes.TryGetValue( s, out var known ) ) return known;
		LoadBody();
		bool whole = _bodyOperation is null;
		var fields = new HashSet<string>( StringComparer.Ordinal );
		void Target( IOperation t )
		{
			string first = null;
			while ( t is not null )
			{
				switch ( t )
				{
					case IConversionOperation c: t = c.Operand; continue;
					case IFieldReferenceOperation f: first = f.Field.Name; t = f.Instance; continue;
					case ILocalReferenceOperation l when SymbolEqualityComparer.Default.Equals( l.Local, s ):
					case IParameterReferenceOperation p when SymbolEqualityComparer.Default.Equals( p.Parameter, s ):
						if ( first is null ) whole = true; else fields.Add( first );
						return;
					case IPropertyReferenceOperation pr: first = null; t = pr.Instance; continue;   // a setter: conservative
					case IArrayElementReferenceOperation a: first = null; t = a.ArrayReference; continue;
					default: return;
				}
			}
		}
		if ( _bodyOperation is not null )
			foreach ( var o in _bodyOperation.Descendants() )
			{
				switch ( o )
				{
					case IDeconstructionAssignmentOperation: whole = true; break;
					case IAssignmentOperation a: Target( a.Target ); break;
					case IIncrementOrDecrementOperation id: Target( id.Target ); break;
					case IArgumentOperation arg when arg.Parameter?.RefKind is RefKind.Ref or RefKind.Out: Target( arg.Value ); break;

					// a struct method may change its receiver
					case IInvocationOperation inv when inv.Instance is not null && inv.Instance.Type?.IsValueType == true: Target( inv.Instance ); break;
				}
			}
		// a field written through a path counts as a write of that first-level field; whole-value writes poison everything
		var r = (whole, fields);
		_writes[s] = r;
		return r;
	}

	void LoadBody()
	{
		if ( _bodyLoaded ) return;
		_bodyLoaded = true;
		var node = F?.Key.Symbol?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
		if ( node is not null ) _bodyOperation = T.Model( node.SyntaxTree ).GetOperation( node );
	}

	/// <summary>A local or bound parameter (or one first-level field of it, <paramref name="field"/>) holds a frame invariant.</summary>
	bool InvSymbol( ISymbol s, string field, out bool leaf )
	{
		leaf = false;
		if ( _invSymbols.TryGetValue( (s, field), out var known ) ) { leaf = known.Leaf; return known.Ok; }
		_invSymbols[(s, field)] = (false, false);   // cycles
		var (whole, fields) = WritesOf( s );
		bool ok = !whole && (field is null ? fields.Count == 0 : !fields.Contains( field ));
		if ( ok )
		{
			if ( s is IParameterSymbol p ) { ok = _invParams.TryGetValue( p, out var pb ) && (field is null ? !pb.Partial : !pb.Dirty.Contains( field )); leaf = true; }
			else if ( s is ILocalSymbol l && DeclaredInit( l ) is IOperation init )
			{
				bool alu = false, inner = false;
				ok = Inv( init, ref alu, ref inner, 0 );
				leaf = inner;
			}
			else ok = false;
		}
		_invSymbols[(s, field)] = (ok, leaf);
		return ok;
	}

	/// <summary>The initializer of a local declared exactly once (writes are checked separately), else null.</summary>
	IOperation DeclaredInit( ILocalSymbol local )
	{
		LoadBody();
		if ( _bodyOperation is null ) return null;
		IOperation init = null;
		int declared = 0;
		foreach ( var o in _bodyOperation.Descendants() )
			if ( o is IVariableDeclaratorOperation d && SymbolEqualityComparer.Default.Equals( d.Symbol, local ) ) { declared++; init = d.Initializer?.Value; }
		return declared == 1 ? init : null;
	}

	/// <summary>
	/// Whether op is a pure expression of frame invariants. <paramref name="alu"/>: it computes something (an operator or a
	/// call with arguments); <paramref name="leaf"/>: it reads a non-constant invariant (else it is a constant the driver folds).
	/// </summary>
	bool Inv( IOperation op, ref bool alu, ref bool leaf, int depth )
	{
		if ( op is null || depth > 64 ) return false;
		if ( op.ConstantValue.HasValue ) return true;
		switch ( op )
		{
			case ILiteralOperation: return true;
			case IParenthesizedOperation p: return Inv( p.Operand, ref alu, ref leaf, depth + 1 );
			case IConversionOperation c: return c.OperatorMethod is null && Inv( c.Operand, ref alu, ref leaf, depth + 1 );
			case ILocalReferenceOperation l:
				{
					if ( !InvSymbol( l.Local, null, out var lf ) ) return false;
					leaf |= lf;
					return true;
				}
			case IParameterReferenceOperation p:
				{
					if ( !InvSymbol( p.Parameter, null, out var lf ) ) return false;
					leaf |= lf;
					return true;
				}
			case IFieldReferenceOperation f:
				{
					if ( f.Field.IsStatic || f.Instance is null || f.Instance.Type?.IsValueType != true ) return false;
					var inst = f.Instance is IConversionOperation ic && ic.Conversion.IsIdentity ? ic.Operand : f.Instance;
					ISymbol root = inst switch { ILocalReferenceOperation l => l.Local, IParameterReferenceOperation p => p.Parameter, _ => null };
					if ( root is not null )
					{
						if ( !InvSymbol( root, f.Field.Name, out var lf ) ) return false;
						leaf |= lf;
						return true;
					}
					return Inv( inst, ref alu, ref leaf, depth + 1 );
				}
			case IPropertyReferenceOperation pr:
				{
					if ( pr.Arguments.Length != 0 || pr.Property.GetMethod is null ) return false;
					if ( pr.Instance is null )
					{
						var g = pr.Property.GetMethod;
						if ( !g.InSource() || !g.IsStatic || pr.Property.ContainingType.IsGlslInterop() || pr.Type.IsComponentRef() || pr.Type is IArrayTypeSymbol ) return false;
						leaf = true;
						return true;
					}
					if ( !PureLibraryType( pr.Property.ContainingType ) ) return false;
					alu = true;
					return Inv( pr.Instance, ref alu, ref leaf, depth + 1 );
				}
			case IInvocationOperation inv:
				{
					var m = inv.TargetMethod;
					if ( m.ReturnsVoid || m.IsGenericMethod || m.ReturnType is IArrayTypeSymbol || m.ReturnType.IsComponentRef() || m.ReturnType.IsEntityStruct() ) return false;
					foreach ( var p in m.Parameters )
						if ( p.RefKind is not (RefKind.None or RefKind.In) || p.Type.IsComponentRef() || p.Type.IsEntityStruct() || p.Type is IArrayTypeSymbol ) return false;
					if ( m.InSource() )
					{
						if ( !m.IsStatic || inv.Instance is not null || m.MethodKind == MethodKind.LocalFunction || m.ContainingType.IsGlslInterop() ) return false;
					}
					else if ( !PureLibraryType( m.ContainingType ) ) return false;
					if ( inv.Instance is not null && !Inv( inv.Instance, ref alu, ref leaf, depth + 1 ) ) return false;
					foreach ( var a in inv.Arguments ) if ( !Inv( a.Value, ref alu, ref leaf, depth + 1 ) ) return false;
					if ( m.InSource() && m.Parameters.Length == 0 ) leaf = true; else alu = true;
					return true;
				}
			case IBinaryOperation b:
				if ( b.OperatorMethod is { } bm && !(bm.InSource() ? bm.IsStatic : PureLibraryType( bm.ContainingType )) ) return false;
				alu = true;
				return Inv( b.LeftOperand, ref alu, ref leaf, depth + 1 ) && Inv( b.RightOperand, ref alu, ref leaf, depth + 1 );
			case IUnaryOperation u:
				if ( u.OperatorMethod is { } um && !(um.InSource() ? um.IsStatic : PureLibraryType( um.ContainingType )) ) return false;
				alu = true;
				return Inv( u.Operand, ref alu, ref leaf, depth + 1 );
			case IObjectCreationOperation oc:
				{
					if ( oc.Initializer is not null || oc.Type is null || !oc.Type.IsValueType ) return false;
					if ( !PureLibraryType( oc.Type ) && !(oc.Type.InSource() && !oc.Type.IsComponentRef() && !oc.Type.IsEntityStruct()) ) return false;
					foreach ( var a in oc.Arguments ) if ( !Inv( a.Value, ref alu, ref leaf, depth + 1 ) ) return false;
					return true;
				}
			case IConditionalOperation c when c.WhenFalse is not null && c.Type is not null:
				alu = true;
				return Inv( c.Condition, ref alu, ref leaf, depth + 1 ) && Inv( c.WhenTrue, ref alu, ref leaf, depth + 1 ) && Inv( c.WhenFalse, ref alu, ref leaf, depth + 1 );
		}
		return false;
	}

	/// <summary>A maximal frame-invariant subexpression as its frame slot macro, or null.</summary>
	string TryHoist( IOperation op )
	{
		if ( !HoistOn || _subst || _hoisting || op.Type is null ) return null;
		if ( op is not (IInvocationOperation or IBinaryOperation or IUnaryOperation or IConditionalOperation or IPropertyReferenceOperation) ) return null;
		// a whole call of a user function: InvariantCall (shared sginv_ slots)
		if ( op is IInvocationOperation ui && ui.TargetMethod.InSource() ) return null;
		if ( op.Type.IsComponentRef() || op.Type.IsEntityStruct() || op.Type is IArrayTypeSymbol || op.Type.SpecialType == SpecialType.System_String ) return null;
		bool alu = false, leaf = false;
		if ( !Inv( op, ref alu, ref leaf, 0 ) || !alu || !leaf ) return null;
		// one scalar operation is cheaper to redo than a slot of the 128-word window: vectors, or two operations and more
		int ops = op.DescendantsAndSelf().Count( d => d is IBinaryOperation or IUnaryOperation or IConditionalOperation
			|| (d is IInvocationOperation di && !(di.TargetMethod.InSource() && di.TargetMethod.Parameters.Length == 0))
			|| (d is IPropertyReferenceOperation dp && dp.Instance is not null) );
		bool vector = op.Type is INamedTypeSymbol { IsValueType: true } nt && PureValueTypes.Contains( nt.Name );
		if ( ops < 2 && !vector ) return null;
		int outN = _out.Count, preN = _pre.Count;
		var calls = new HashSet<FuncKey>( F.Calls );
		string orig, inv;
		_hoisting = true;
		try
		{
			orig = Expr( op );
			_subst = true;
			inv = Expr( op );
		}
		finally { _subst = false; _hoisting = false; }
		if ( _out.Count != outN || _pre.Count != preN )
		{
			_out.RemoveRange( outN, _out.Count - outN );
			_pre.RemoveRange( preN, _pre.Count - preN );
			return null;
		}
		var type = TypeName( op.Type, op.Syntax.GetLocation() );
		var name = "sgx_" + StableHash( type + " " + inv );
		var fn = name + "_v";
		if ( !U.HasHelper( fn ) )
		{
			var h = U.Helper( fn, new[] { $"{type} {fn}_sgeval() {{ return {inv}; }}" } );
			h.InvariantType = type;
			h.HoistMacro = name;
			h.HoistText = inv;
			U.GlobalNames.Add( name );
			foreach ( var c in F.Calls ) if ( !calls.Contains( c ) ) h.Calls.Add( c );
			foreach ( var b in _invParams.Values ) foreach ( var d in b.Deps ) h.Calls.Add( d );
		}
		bool inLoop = false;
		for ( var a = op.Parent; a is not null && !inLoop; a = a.Parent ) inLoop = a is ILoopOperation;
		var hf = U.Helper( fn, Array.Empty<string>() );
		hf.HoistRank = Math.Max( hf.HoistRank, (inLoop ? 2 : 0) + (vector ? 1 : 0) );
		F.Calls.Add( Unit.HelperKey( fn ) );
		return $"{name}({orig})";
	}

	/// <summary>The frame-invariant form of a local or bound parameter (inside a hoisted expression), else null.</summary>
	string SubstSymbol( ISymbol s )
	{
		if ( !_subst ) return null;
		if ( s is IParameterSymbol p && _invParams.TryGetValue( p, out var b ) ) return P( b.Text );
		if ( s is ILocalSymbol l && DeclaredInit( l ) is IOperation init ) return P( Expr( init ) );
		return null;
	}

	/// <summary>
	/// A call that passes frame invariants (calls, or locals / bound parameters holding one) to by-value parameters of a
	/// user function: SG_SPEC( clone with them bound, the original call ).
	/// </summary>
	string SpecializedCall( Func f, IMethodSymbol m, IEnumerable<string> lead, IReadOnlyList<string> texts, IReadOnlyList<IOperation> ops )
	{
		if ( !HoistOn || _subst || _hoisting || ops is null || f.Root || f.Key.Variant is not null || f.Key.Symbol is not IMethodSymbol fm ) return null;
		if ( texts.Count != ops.Count || Bind( fm, ops ) is not { } bind ) return null;
		if ( TakesCompanions( m, f ) ) { WithCompanions( m, texts, ops, out var known ); if ( !known ) return null; }
		var variant = Variant( bind );
		var vf = U.Request( f.Key with { Variant = variant } );
		foreach ( var b in bind.Values ) foreach ( var d in b.Deps ) vf.Calls.Add( d );
		F.Calls.Add( vf.Key );
		// reference parameters carry their instance index too (FuncEmitter.Resolve.cs): the clone keeps those
		var full = texts.ToList();
		var rest = new List<string>();
		if ( TakesCompanions( m, f ) )
		{
			full = WithCompanions( m, texts, ops, out var complete );
			if ( !complete ) return null;
			for ( int i = 0, j = 0; i < fm.Parameters.Length; i++ )
			{
				if ( !(bind.TryGetValue( i, out var bi ) && !bi.Partial) ) rest.Add( full[j] );
				j++;
				if ( CompanionParam( fm.Parameters[i] ) ) rest.Add( full[j++] );
			}
		}
		else rest.AddRange( texts.Where( ( _, i ) => !(bind.TryGetValue( i, out var bi ) && !bi.Partial) ) );
		return $"SG_SPEC({vf.Name}({string.Join( ", ", lead.Concat( rest ) )}), {f.Name}({string.Join( ", ", lead.Concat( full ) )}))";
	}

	/// <summary>The parameters of a call that receive frame invariants (null: none, or a method that can't be cloned).</summary>
	SortedDictionary<int, InvBinding> Bind( IMethodSymbol fm, IReadOnlyList<IOperation> ops )
	{
		if ( fm.MethodKind is MethodKind.LocalFunction or MethodKind.Constructor || fm.IsGenericMethod || ops is null || ops.Count != fm.Parameters.Length ) return null;
		var bind = new SortedDictionary<int, InvBinding>();
		for ( int i = 0; i < ops.Count; i++ )
		{
			var p = fm.Parameters[i];
			if ( p.RefKind is not (RefKind.None or RefKind.In) || p.Type.IsComponentRef() || p.Type.IsEntityStruct() || p.Type is IArrayTypeSymbol ) continue;
			if ( ops[i] is null || ops[i].ConstantValue.HasValue ) continue;
			var deps = new List<FuncKey>();
			var dirty = Array.Empty<string>();
			var t = InvariantArg( ops[i], p.Type, deps, 0 ) ?? PartialArg( ops[i], p.Type, deps, out dirty );
			if ( t is null || deps.Count == 0 ) continue;
			bind[i] = new InvBinding( t, deps, dirty );
		}
		return bind.Count > 0 ? bind : null;
	}

	/// <summary>The clone's FuncKey.Variant for a binding (registered with the unit).</summary>
	string Variant( SortedDictionary<int, InvBinding> bind )
	{
		var variant = "sgs:" + string.Join( ";", bind.Select( kv => kv.Key + "=" + kv.Value.Text + (kv.Value.Partial ? "!" + string.Join( ",", kv.Value.Dirty ) : "") ) );
		if ( !U.Variants.ContainsKey( variant ) ) U.Variants[variant] = bind.ToDictionary( kv => kv.Key, kv => kv.Value );
		U.UsesSpecialization = true;
		return variant;
	}

	/// <summary>
	/// gs_callr_C_M (a call on a resolved reference, FuncEmitter.Resolve.cs) with frame invariants bound: SG_SPEC( a twin
	/// helper calling the clone, <paramref name="orig"/> ).
	/// </summary>
	string SpecializedResolved( IMethodSymbol m, IMethodSymbol impl, ResolvedRecv rr, IOperation at, List<string> full, IReadOnlyList<IOperation> ops, string orig )
	{
		if ( !HoistOn || _subst || _hoisting || Bind( impl, ops ) is not { } bind ) return orig;
		var variant = Variant( bind );
		var name = $"gs_callr_{rr.C.Name}_{m.Name}_sgs{StableHash( variant )}";
		if ( NeedHelper( name ) )
		{
			var loc = at.Syntax.GetLocation();
			var ps = new List<string> { "uint i" };
			var pn = new List<string>();
			foreach ( var p in m.Parameters )
			{
				if ( bind.TryGetValue( p.Ordinal, out var b ) && !b.Partial ) continue;
				var mod = p.RefKind switch { RefKind.Ref => "inout ", RefKind.Out => "out ", _ => "" };
				ps.Add( $"{mod}{TypeName( p.Type, loc )} a_{p.Name}" );
				pn.Add( "a_" + p.Name );
				if ( CompanionParam( p ) ) { ps.Add( $"uint a_{p.Name}{CompanionSuffix}" ); pn.Add( $"a_{p.Name}{CompanionSuffix}" ); }
			}
			var hf = U.Helper( name, Array.Empty<string>() );
			var f = U.Request( new FuncKey( impl, FuncMode.Remote, rr.C, variant ) );
			foreach ( var b in bind.Values ) foreach ( var d in b.Deps ) f.Calls.Add( d );
			hf.Calls.Add( f.Key );
			var call = TakesCompanions( impl, f ) ? pn : pn.Where( x => !x.EndsWith( CompanionSuffix, StringComparison.Ordinal ) ).ToList();
			var lines = new List<string>
			{
				"#ifndef SGPU_COMPUTE",
				$"{TypeName( m.ReturnType, loc )} {name}({string.Join( ", ", ps )})",
				"{",
				$"    if (i != SG_NONE) return {f.Name}({string.Join( ", ", new[] { "i" }.Concat( call ) )});",
			};
			foreach ( var p in m.Parameters.Where( p => p.RefKind == RefKind.Out ) )
				lines.Add( $"    a_{p.Name} = {DefaultOf( p.Type, at )};" );
			lines.Add( $"    return {DefaultOf( m.ReturnType, at )};" );
			lines.Add( "}" );
			lines.Add( "#endif" );
			hf.Raw = lines;
		}
		var rest = new List<string>();
		for ( int i = 0, j = 0; i < m.Parameters.Length; i++ )
		{
			if ( !(bind.TryGetValue( i, out var bi ) && !bi.Partial) ) rest.Add( full[j] );
			j++;
			if ( CompanionParam( m.Parameters[i] ) ) rest.Add( full[j++] );
		}
		return $"SG_SPEC({name}({string.Join( ", ", new[] { rr.Inst }.Concat( rest ) )}), {orig})";
	}

	/// <summary>
	/// A struct local or bound parameter that holds a frame invariant except for fields written along the way (e.Night =
	/// ...): its GLSL invariant and those fields, or null (no fields written: InvariantArg binds it whole).
	/// </summary>
	string PartialArg( IOperation op, ITypeSymbol type, List<FuncKey> deps, out string[] dirty )
	{
		dirty = Array.Empty<string>();
		if ( op is IConversionOperation c && c.Conversion.IsIdentity ) op = c.Operand;
		if ( !SymbolEqualityComparer.Default.Equals( op.Type, type ) || type.TypeKind != TypeKind.Struct || !type.InSource() ) return null;
		ISymbol s;
		string text;
		IEnumerable<string> inherited = Array.Empty<string>();
		if ( op is ILocalReferenceOperation l && DeclaredInit( l.Local ) is IOperation init ) { s = l.Local; text = InvariantArg( init, type, deps, 1 ); }
		else if ( op is IParameterReferenceOperation pr && _invParams.TryGetValue( pr.Parameter, out var b ) ) { s = pr.Parameter; text = b.Text; deps.AddRange( b.Deps ); inherited = b.Dirty; }
		else return null;
		if ( text is null ) return null;
		var (whole, fields) = WritesOf( s );
		if ( whole ) return null;
		dirty = fields.Concat( inherited ).Distinct().OrderBy( x => x, StringComparer.Ordinal ).ToArray();
		return dirty.Length > 0 ? text : null;
	}

	/// <summary>A specialized clone's bound parameters (declared as locals on entry).</summary>
	Dictionary<int, InvBinding> Bindings() =>
		F?.Key.Variant is string v && v.StartsWith( "sgs:", StringComparison.Ordinal ) && U.Variants.TryGetValue( v, out var b ) ? b : null;
}
