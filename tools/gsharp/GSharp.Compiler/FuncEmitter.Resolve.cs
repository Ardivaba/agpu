using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Operations;

namespace GSharp;

/// <summary>
/// Resolved component references. A reference (entity id) whose static type has exactly one concrete component type C
/// carries a companion: its instance index, C_Find(entity), computed once where the reference gets its value (a local's
/// declaration or assignment, a parameter at the call, a struct member when it is set) instead of in every member
/// access. Every use reproduces the entity lookups exactly: a field read is <c>i != SG_NONE ? C_Get_F(i) : default</c>
/// (gs_get_S_F), IsValid is <c>C_AliveAt(i)</c> (C_Has), a method call runs only when i != SG_NONE with the out
/// parameters defaulted (gs_call_S_M). The entity→instance maps change only between dispatches (instance rebuilds), so
/// an index stays the lookup's result for the whole invocation. Off with project.json sgpu.gsharp.resolveReferences.
/// </summary>
sealed partial class FuncEmitter
{
	/// <summary>Locals and parameters with a companion: symbol → the GLSL name of its instance index.</summary>
	readonly Dictionary<ISymbol, string> _resolved = new( SymbolEqualityComparer.Default );

	/// <summary>Locals and parameters passed by ref/out in this body: the callee may change them without their index.</summary>
	readonly HashSet<ISymbol> _noResolve = new( SymbolEqualityComparer.Default );

	/// <summary>Suffix of companion names: locals, parameters, struct members (<c>body_sgx</c>, <c>query.Surface_sgx</c>).</summary>
	public const string CompanionSuffix = "_sgx";

	/// <summary>Suffix of the wrapper that resolves the companions itself (callers that have none at hand).</summary>
	const string ResolveWrapperSuffix = "_sgr";

	static readonly Regex PlainText = new( @"^(?:[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*|\d+u?)$", RegexOptions.CultureInvariant );

	/// <summary>Text that reads a variable, a member path or a literal: evaluating it twice is the same as once.</summary>
	static bool IsPlainText( string s ) => s is not null && PlainText.IsMatch( s );

	INamedTypeSymbol ResolvedType( ITypeSymbol t ) => U.ResolvedType( t );

	/// <summary>The parameter carries a companion index (by-value or in parameters of a resolvable reference type).</summary>
	bool CompanionParam( IParameterSymbol p ) => p.RefKind is RefKind.None or RefKind.In && ResolvedType( p.Type ) is not null;

	/// <summary>
	/// Whether calls to <paramref name="m"/> (emitted as <paramref name="f"/>) pass companion indices. Engine-called roots keep
	/// their signatures (they resolve on entry); operators keep theirs (their callers build the argument lists themselves).
	/// </summary>
	bool TakesCompanions( IMethodSymbol m, Func f ) => f is not null && !f.Root && f.Raw is null && m is not null
		&& m.MethodKind is MethodKind.Ordinary or MethodKind.LocalFunction or MethodKind.Constructor or MethodKind.PropertyGet or MethodKind.PropertySet
		&& m.Parameters.Any( CompanionParam );

	string CompanionName( string name )
	{
		var n = name + CompanionSuffix;
		while ( _taken.Contains( n ) || U.GlobalNames.Contains( n ) || U.FieldByName.ContainsKey( n ) ) n += "_";
		_taken.Add( n );
		return n;
	}

	/// <summary>Locals and parameters handed to ref/out parameters lose their companion (their value can change under it).</summary>
	void ScanNoResolve( IOperation body )
	{
		foreach ( var d in body.Descendants() )
		{
			if ( d is not IArgumentOperation a || a.Parameter?.RefKind is not (RefKind.Ref or RefKind.Out) ) continue;
			var v = a.Value;
			while ( v is IConversionOperation c ) v = c.Operand;
			if ( v is ILocalReferenceOperation l ) _noResolve.Add( l.Local );
			else if ( v is IParameterReferenceOperation p ) _noResolve.Add( p.Parameter );
			else if ( v is IMemberReferenceOperation mr && IsCompanionMember( mr.Member ) )
				Error( a, $"'{mr.Member.Name}' (a component reference in a struct) can't be passed by ref/out: copy it to a local, pass that, and assign it back" );
		}
	}

	/// <summary>A user struct's own field / auto-property of a resolvable reference type: it has a companion member.</summary>
	bool IsCompanionMember( ISymbol m )
	{
		if ( m is null || m.IsStatic || !m.InSource() || m.ContainingType?.TypeKind != TypeKind.Struct ) return false;
		ITypeSymbol t = m switch { IFieldSymbol f when f.AssociatedSymbol is null => f.Type, IPropertySymbol p when Unit.IsAutoProperty( p ) => p.Type, _ => null };
		return t is not null && t is not IArrayTypeSymbol && ResolvedType( t ) is not null;
	}

	static IOperation StripReferenceConversions( IOperation op )
	{
		while ( op is IConversionOperation c && !c.IsTryCast && c.OperatorMethod is null && (c.Conversion.IsIdentity || c.Conversion.IsReference) ) op = c.Operand;
		return op;
	}

	/// <summary>A struct value whose text can be repeated: locals, parameters, self, and member paths of those.</summary>
	bool IsPlainPath( IOperation op )
	{
		op = op is IConversionOperation c && c.Conversion.IsIdentity ? c.Operand : op;
		return op switch
		{
			ILocalReferenceOperation l => !_bound.ContainsKey( l.Local ),
			IParameterReferenceOperation => true,
			IInstanceReferenceOperation => _structSelf,
			IFieldReferenceOperation f => !f.Field.IsStatic && f.Field.InSource() && f.Field.ContainingType?.TypeKind == TypeKind.Struct && f.Instance is not null && IsPlainPath( f.Instance ),
			IPropertyReferenceOperation p => !p.Property.IsStatic && p.Property.InSource() && Unit.IsAutoProperty( p.Property ) && p.Property.ContainingType?.TypeKind == TypeKind.Struct && p.Instance is not null && IsPlainPath( p.Instance ),
			_ => false,
		};
	}

	/// <summary>The companion of a reference-valued operation when one is at hand (resolved local, parameter, struct member), for C.</summary>
	string KnownCompanion( IOperation op, INamedTypeSymbol c )
	{
		if ( op is null || c is null ) return null;
		op = StripReferenceConversions( op );
		if ( !SymbolEqualityComparer.Default.Equals( ResolvedType( op.Type ), c ) ) return null;
		switch ( op )
		{
			case ILocalReferenceOperation l when _resolved.TryGetValue( l.Local, out var n ): return n;
			case IParameterReferenceOperation p when _resolved.TryGetValue( p.Parameter, out var n ): return n;
			case IMemberReferenceOperation mr when IsCompanionMember( mr.Member ) && mr.Instance is not null && IsPlainPath( mr.Instance ):
				return $"{P( Expr( mr.Instance ) )}.{Symbols.Member( mr.Member.Name )}{CompanionSuffix}";
			// `this` is the running instance: its index is already known (own fields read _sgD[_sgIndex] directly), so
			// passing it on needs no C_Find(EntityId) hash probe.
			case IInstanceReferenceOperation when !_structSelf && Mode != FuncMode.Static:
				return Mode == FuncMode.Remote ? "sg_inst" : "_sgIndex";
		}
		return null;
	}

	/// <summary>The receiver of a resolved reference (null when the operation has no companion).</summary>
	ResolvedRecv ResolvedReceiver( IOperation inst )
	{
		if ( inst?.Type is null ) return null;
		var c = ResolvedType( inst.Type );
		if ( c is null ) return null;
		var companion = KnownCompanion( inst, c );
		return companion is null ? null : new ResolvedRecv( inst.Type, Expr( inst ), c, companion );
	}

	/// <summary>
	/// The arguments of a call to <paramref name="m"/> with each companion after its reference argument. The companion is the
	/// argument's own (a resolved local, parameter or member) or C_Find of plain argument text; <paramref name="complete"/>
	/// is false when an argument has neither (the caller then uses the resolving wrapper).
	/// </summary>
	List<string> WithCompanions( IMethodSymbol m, IReadOnlyList<string> texts, IReadOnlyList<IOperation> ops, out bool complete )
	{
		complete = true;
		var list = new List<string>();
		for ( int i = 0; i < texts.Count; i++ )
		{
			list.Add( texts[i] );
			if ( i >= m.Parameters.Length || !CompanionParam( m.Parameters[i] ) ) continue;
			var c = ResolvedType( m.Parameters[i].Type );
			var known = ops is not null && i < ops.Count ? KnownCompanion( ops[i], c ) : null;
			if ( known is null && IsPlainText( texts[i] ) ) known = $"{c.Name}_Find({texts[i]})";
			if ( known is null ) complete = false;
			list.Add( known ?? "SG_NONE" );
		}
		return list;
	}

	/// <summary>A call of user function <paramref name="f"/> (method <paramref name="m"/>), companions included.</summary>
	string CallFunc( Func f, IMethodSymbol m, IEnumerable<string> lead, IReadOnlyList<string> texts, IReadOnlyList<IOperation> ops )
	{
		if ( SpecializedCall( f, m, lead, texts, ops ) is string specialized ) return specialized;
		if ( !TakesCompanions( m, f ) ) return $"{f.Name}({string.Join( ", ", lead.Concat( texts ) )})";
		var full = WithCompanions( m, texts, ops, out var complete );
		if ( complete ) return $"{f.Name}({string.Join( ", ", lead.Concat( full ) )})";
		var w = f.Name + ResolveWrapperSuffix;
		F?.Calls.Add( Unit.HelperKey( w ) );
		return $"{w}({string.Join( ", ", lead.Concat( texts ) )})";
	}

	/// <summary>
	/// A resolved local / parameter / struct member assigned: the companion follows its reference. Null when the target
	/// has no companion (the assignment is emitted as before).
	/// </summary>
	string AssignResolved( ISimpleAssignmentOperation a, bool statement )
	{
		var target = a.Target is IConversionOperation tc && tc.Conversion.IsIdentity ? tc.Operand : a.Target;
		var c = ResolvedType( target.Type );
		if ( c is null ) return null;
		string companion = target switch
		{
			ILocalReferenceOperation l when _resolved.TryGetValue( l.Local, out var n ) => n,
			IParameterReferenceOperation p when _resolved.TryGetValue( p.Parameter, out var n ) => n,
			_ => null,
		};
		if ( companion is null && target is IMemberReferenceOperation mr && IsCompanionMember( mr.Member ) && mr.Instance is not null )
		{
			if ( !IsPlainPath( mr.Instance ) )
			{
				// a member of a struct reached through an indexed or computed lvalue: set both in one helper (the path is evaluated once)
				var inner = Target( mr.Instance );
				if ( inner.Kind != TargetKind.Lvalue ) return null;   // reported by the ordinary path
				var st = TypeName( mr.Instance.Type, a.Syntax.GetLocation() );
				var member = Symbols.Member( mr.Member.Name );
				var name = $"gs_setref_{st}_{member}";
				if ( NeedHelper( name ) )
					U.Helper( name, new[] { $"uint {name}(inout {st} s, uint v) {{ s.{member} = v; s.{member}{CompanionSuffix} = {c.Name}_Find(v); return v; }}" } );
				return $"{name}({inner.Text}, {Expr( a.Value )})";
			}
			companion = $"{P( Expr( mr.Instance ) )}.{Symbols.Member( mr.Member.Name )}{CompanionSuffix}";
		}
		if ( companion is null ) return null;
		var t = Target( a.Target );
		if ( t.Kind != TargetKind.Lvalue ) return null;
		var v = Expr( a.Value );
		var known = KnownCompanion( a.Value, c );
		var set = $"{t.Text} = {v}, {companion} = {known ?? $"{c.Name}_Find({t.Text})"}";
		return statement ? set : $"({set}, {t.Text})";
	}

	/// <summary>gs_callr_C_M(uint i, ...): M on resolved instance i of C, with gs_call_S_M's defaults when i is SG_NONE.</summary>
	string ResolvedCallHelper( IMethodSymbol m, ResolvedRecv rr, IOperation at, IReadOnlyList<string> args, IReadOnlyList<IOperation> ops )
	{
		var impl = Symbols.Implementation( rr.C, m );
		if ( m.ReturnsVoid || impl is null || rr.C.IsGlslInterop() ) return RemoteCallHelper( m, rr, at, args );
		var full = WithCompanions( m, args, ops, out var complete );
		if ( !complete ) return RemoteCallHelper( m, rr, at, args );
		var name = $"gs_callr_{rr.C.Name}_{m.Name}";
		if ( NeedHelper( name ) )
		{
			var loc = at.Syntax.GetLocation();
			var ps = new List<string> { "uint i" };
			var pn = new List<string>();
			foreach ( var p in m.Parameters )
			{
				var mod = p.RefKind switch { RefKind.Ref => "inout ", RefKind.Out => "out ", _ => "" };
				ps.Add( $"{mod}{TypeName( p.Type, loc )} a_{p.Name}" );
				pn.Add( "a_" + p.Name );
				if ( CompanionParam( p ) ) { ps.Add( $"uint a_{p.Name}{CompanionSuffix}" ); pn.Add( $"a_{p.Name}{CompanionSuffix}" ); }
			}
			var hf = U.Helper( name, Array.Empty<string>() );
			var f = U.Request( new FuncKey( impl, FuncMode.Remote, rr.C ) );
			hf.Calls.Add( f.Key );
			var call = TakesCompanions( impl, f ) ? pn : pn.Where( x => !x.EndsWith( CompanionSuffix, StringComparison.Ordinal ) ).ToList();
			var lines = new List<string>
			{
				$"{TypeName( m.ReturnType, loc )} {name}({string.Join( ", ", ps )})",
				"{",
				$"    if (i != SG_NONE) return {f.Name}({string.Join( ", ", new[] { "i" }.Concat( call ) )});",
			};
			// a missing receiver returns defaults; ref parameters retain their incoming values (as gs_call_S_M)
			foreach ( var p in m.Parameters.Where( p => p.RefKind == RefKind.Out ) )
				lines.Add( $"    a_{p.Name} = {DefaultOf( p.Type, at )};" );
			lines.Add( $"    return {DefaultOf( m.ReturnType, at )};" );
			lines.Add( "}" );
			hf.Raw = lines;
		}
		return SpecializedResolved( m, impl, rr, at, full, ops, $"{name}({string.Join( ", ", new[] { rr.Inst }.Concat( full ) )})" );
	}

	/// <summary>gs_getr_C_F_at(uint i, int k): element k of another C's array field (gs_get_S_F_at for a resolved C).</summary>
	string ResolvedElementHelper( ResolvedRecv rr, ISymbol member, ITypeSymbol elem, string idx, IOperation at )
	{
		var name = $"gs_getr_{rr.C.Name}_{member.Name}_at";
		var type = TypeName( elem, at.Syntax.GetLocation() );
		if ( NeedHelper( name ) )
			U.Helper( name, new[]
			{
				$"{type} {name}(uint i, int k)",
				"{",
				$"    if (i != SG_NONE) return {rr.C.Name}_Get_{member.Name}_At(i, k);",
				$"    return {DefaultOfGlsl( type, elem, at )};",
				"}",
			} );
		return $"{name}({rr.Inst}, {idx})";
	}

	/// <summary>gs_getr_C_M(uint i, uint e): an API member's remote template on resolved instance i (gs_get_S_M's default on a miss).</summary>
	string ResolvedMemberHelper( ResolvedRecv rr, ISymbol member, string remote, IOperation at )
	{
		var name = $"gs_getr_{rr.C.Name}_{member.Name}";
		var type = TypeName( MemberType( member ), at.Syntax.GetLocation() );
		if ( NeedHelper( name ) )
		{
			var body = Expand( remote, at, "e", new InstRecv( rr.C, "i", "e" ), Array.Empty<IOperation>() );
			U.Helper( name, new[]
			{
				$"{type} {name}(uint i, uint e)",
				"{",
				$"    if (i != SG_NONE) return {body};",
				$"    return {DefaultOfGlsl( type, MemberType( member ), at )};",
				"}",
			} );
		}
		return $"{name}({rr.Inst}, {rr.Entity})";
	}
}
