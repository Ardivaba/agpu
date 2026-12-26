using System.Globalization;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Operations;

namespace GSharp;

sealed partial class FuncEmitter
{
	// ------------------------------------------------------------------ expressions

	public string Expr( IOperation op )
	{
		if ( op is null ) return "";
		if ( op.ConstantValue.HasValue && op is not IVariableDeclaratorOperation ) return Constant( op );
		if ( TryHoist( op ) is string hoisted ) return hoisted;

		switch ( op )
		{
			case ILiteralOperation l: return Constant( l );
			case IConversionOperation c: return Conversion( c );
			case IParenthesizedOperation p: return P( Expr( p.Operand ) );
			case ILocalReferenceOperation l:
				if ( l.Local.Type.IsDisplayStringTexture() ) { }
				return SubstSymbol( l.Local ) ?? NameOf( l.Local );
			case IParameterReferenceOperation p: return SubstSymbol( p.Parameter ) ?? NameOf( p.Parameter );
			case IInstanceReferenceOperation i: return ThisValue( i );
			case IFieldReferenceOperation f when f.Field.ContainingType?.SpecialType == SpecialType.System_String && f.Field.Name == "Empty": return TextLiteral( "", f );
			case IFieldReferenceOperation f: return FieldGet( f );
			case IPropertyReferenceOperation p when p.Property.ContainingType?.SpecialType == SpecialType.System_String:
				if ( p.Property.Name == "Length" ) return $"int({P( Expr( p.Instance ) )}.len)";
				Error( p, $"string.{p.Property.Name} isn't supported on the GPU" ); return "0";
			case IPropertyReferenceOperation p: return PropertyGet( p );
			case IInvocationOperation inv: return Invocation( inv, statement: false );
			case IBinaryOperation b: return Binary( b );
			case IUnaryOperation u: return Unary( u );
			case IConditionalOperation c when c.WhenFalse is not null && c.Type is not null:
				return $"{P( Expr( c.Condition ) )} ? {P( Expr( c.WhenTrue ) )} : {P( Expr( c.WhenFalse ) )}";
			case ISimpleAssignmentOperation a: return Assign( a, statement: false );
			case ICompoundAssignmentOperation ca: return CompoundAssign( ca, statement: false );
			case IIncrementOrDecrementOperation id: return Increment( id, statement: false );
			case IObjectCreationOperation oc: return ObjectCreation( oc );
			case IDefaultValueOperation d: return DefaultOf( d.Type, d );
			case IArrayElementReferenceOperation ae:
				if ( ae.Indices.Length != 1 ) { Error( ae, "only one-dimensional arrays are supported" ); return "0"; }
				return RemoteElement( ae ) ?? StringTableElement( ae ) ?? Element( P( Expr( ae.ArrayReference ) ), ae );
			case IArrayCreationOperation ac: return ArrayCreation( ac );
			case IDeclarationExpressionOperation de: return DeclarationExpression( de );
			case IIsTypeOperation it: return (it.IsNegated ? "!" : "") + P( TypeTest( Expr( it.ValueOperand ), it.TypeOperand, it ) );
			case IIsPatternOperation ip: return Pattern( ip.Value, Expr( ip.Value ), ip.Pattern );
			case ISwitchExpressionOperation se: return SwitchExpression( se );
			case IWithOperation w: return With( w );
			case INameOfOperation: Error( op, "nameof is only allowed in attributes" ); return "0";
			case IInterpolatedStringOperation iso: return Interpolated( iso );
			case IAnonymousFunctionOperation: case IDelegateCreationOperation: Error( op, "lambdas and delegates aren't supported on the GPU" ); return "0";
			case IThrowOperation: Error( op, "exceptions aren't supported on the GPU" ); return "0";
			case ICoalesceOperation: case IConditionalAccessOperation: Error( op, "?? and ?. aren't supported (there is no null on the GPU: test with IsValid())" ); return "0";
			case ITupleOperation: Error( op, "tuples aren't supported: use a struct" ); return "0";
			case IAwaitOperation: Error( op, "await isn't supported on the GPU" ); return "0";
			case IInvalidOperation: Error( op, "invalid expression" ); return "0";
		}
		Error( op, $"'{op.Syntax}' isn't supported by GPU# ({op.Kind})" );
		return "0";
	}

	string Constant( IOperation op )
	{
		var v = op.ConstantValue.Value;
		var t = op.Type;
		if ( v is null )
		{
			if ( t is null || t.IsComponentRef() || t.IsEntityStruct() || t.IsReferenceType ) return "0u";
			Error( op, "null isn't supported here" );
			return "0";
		}
		if ( t?.TypeKind == TypeKind.Enum )
			return TypeName( t, op.Syntax.GetLocation() ) == "uint" ? Convert.ToUInt32( v, CultureInfo.InvariantCulture ) + "u" : Convert.ToInt32( v, CultureInfo.InvariantCulture ).ToString( CultureInfo.InvariantCulture );
		switch ( v )
		{
			case float f: return Symbols.FloatLiteral( f );
			case double d:
				Error( op, op.Syntax is LiteralExpressionSyntax lit ? $"'{lit.Token.Text}' is a double, which the GPU doesn't have: write {lit.Token.Text}f" : "double isn't supported on the GPU: use float" );
				return Symbols.FloatLiteral( (float)d );
			case int i: return i == int.MinValue ? "(-2147483647 - 1)" : i.ToString( CultureInfo.InvariantCulture );
			case uint u: return u.ToString( CultureInfo.InvariantCulture ) + "u";
			case bool b: return b ? "true" : "false";
			case string s: return TextLiteral( s, op );
			case long or ulong or short or ushort or byte or sbyte or char or decimal:
				Error( op, $"'{t?.ToDisplayString()}' isn't supported on the GPU: use int, uint or float" );
				return Convert.ToString( v, CultureInfo.InvariantCulture );
		}
		Error( op, $"constant of type {v.GetType().Name} isn't supported" );
		return "0";
	}

	string ThisValue( IInstanceReferenceOperation i )
	{
		if ( _structSelf ) return "self";
		if ( Mode == FuncMode.Remote ) return $"{RemoteType.Name}_Get_Entity(sg_inst)";
		return "EntityId";
	}

	// ------------------------------------------------------------------ receivers

	Recv ReceiverOf( IOperation inst )
	{
		switch ( inst )
		{
			case null: return new StaticRecv();
			case IInstanceReferenceOperation:
				if ( _structSelf ) return new ValRecv( "self" );
				if ( Mode == FuncMode.Remote ) return new InstRecv( RemoteType, "sg_inst", $"{RemoteType.Name}_Get_Entity(sg_inst)" );
				return new SelfRecv();
			case ILocalReferenceOperation l when _bound.TryGetValue( l.Local, out var b ): return b;
			case IConversionOperation c when c.Conversion.IsReference || c.Conversion.IsIdentity:
				if ( c.Operand is ILocalReferenceOperation l2 && _bound.TryGetValue( l2.Local, out var b2 ) ) return b2;
				if ( c.Operand is IInstanceReferenceOperation ) return ReceiverOf( c.Operand );
				break;
		}
		if ( inst.Type.IsComponentRef() ) return (Recv)ResolvedReceiver( inst ) ?? new EntRecv( inst.Type, Expr( inst ) );
		return new ValRecv( Expr( inst ) );
	}

	string EntityOf( Recv r ) => r switch
	{
		SelfRecv => "EntityId",
		InstRecv i => i.Entity,
		EntRecv e => e.Entity,
		ValRecv v => v.Text,
		_ => "0u",
	};

	static bool IsComponentField( ISymbol m ) => m switch
	{
		IFieldSymbol f => !f.IsStatic && !f.IsConst && f.AssociatedSymbol is null && f.ContainingType.IsComponent(),
		IPropertySymbol p => !p.IsStatic && p.ContainingType.IsComponent() && Unit.IsAutoProperty( p ),
		_ => false,
	};

	static ITypeSymbol MemberType( ISymbol m ) => m switch { IFieldSymbol f => f.Type, IPropertySymbol p => p.Type, IMethodSymbol mm => mm.ReturnType, _ => null };

	static bool IsTexture( ITypeSymbol t ) => t?.ToDisplayString() is "Sandbox.Texture" or "Sandbox.DataTexture";

	// ------------------------------------------------------------------ member reads

	string FieldGet( IFieldReferenceOperation f )
	{
		var field = f.Field;
		var tmpl = field.GlslTemplate();
		U.IncludeFrom( field );
		if ( field.IsStatic )
		{
			if ( tmpl is not null ) return Expand( tmpl, f, null, null, Array.Empty<IOperation>() );
			if ( field.ContainingType.Has( "GlslBuiltins" ) && !field.IsConst ) return field.Name;
			if ( field.IsReadOnly && field.InSource() ) return U.GlobalConst( field, f.Syntax.GetLocation() );
			Error( f, $"static field '{field.Name}' isn't a constant: GPU# has no global mutable state (use 'const' or 'static readonly', or a component field)" );
			return "0";
		}
		var r = ReceiverOf( f.Instance );
		if ( IsComponentField( field ) ) return ComponentFieldGet( r, field, f );
		if ( tmpl is not null ) return ApplyMember( field, r, f, Array.Empty<IOperation>() );
		// plain struct member (user struct or an API struct's own field)
		var recv = r is ValRecv v ? v.Text : EntityOf( r );
		var name = field.InSource() ? Symbols.Member( field.Name ) : field.Name;
		return $"{P( recv )}.{name}";
	}

	string PropertyGet( IPropertyReferenceOperation p )
	{
		var prop = p.Property;
		if ( prop.IsIndexer ) { Error( p, "indexers aren't supported" ); return "0"; }
		U.IncludeFrom( prop );
		var tmpl = prop.GlslTemplate();
		var intrinsic = prop.GlslIntrinsic();
		if ( intrinsic is not null ) { Error( p, $"'{prop.Name}' needs a call" ); return "0"; }
		if ( prop.IsStatic )
		{
			if ( IsKernelApi( prop ) ) NoteKernelUse( p, "Kernel." + prop.Name );
			if ( tmpl is not null ) return Expand( tmpl, p, null, null, Array.Empty<IOperation>() );
			// (a [GlslBuiltins] class of the project's own: its properties name GLSL globals or macros, their C# bodies are stubs)
			if ( prop.ContainingType.Has( "GlslBuiltins" ) ) return prop.Name;
			if ( prop.InSource() && Unit.IsAutoProperty( prop ) )
			{
				if ( prop.SetMethod is not null && prop.SetMethod.DeclaredAccessibility != Accessibility.Private && !prop.SetMethod.IsInitOnly )
					Error( p, $"static property '{prop.Name}' isn't a constant: GPU# has no global mutable state" );
				return U.GlobalConst( prop, p.Syntax.GetLocation() );
			}
			if ( prop.InSource() && prop.GetMethod is not null ) return CallUser( prop.GetMethod, new StaticRecv(), p, Array.Empty<IOperation>(), isVirtual: false );
			Error( p, $"'{prop.ToDisplayString()}' has no GPU mapping" );
			return "0";
		}
		if ( prop.Name == "Length" && p.Instance?.Type is IArrayTypeSymbol )
		{
			// a fixed array: its length is a compile-time constant (fields: their declared size; [Buffer] ones too)
			var inst = p.Instance;
			while ( inst is IConversionOperation c && c.Conversion.IsIdentity ) inst = c.Operand;
			var fm = inst switch { IFieldReferenceOperation f => (ISymbol)f.Field, IPropertyReferenceOperation pp => pp.Property, _ => null };
			if ( fm is not null && IsComponentField( fm ) )
			{
				var rr = ReceiverOf( inst switch { IFieldReferenceOperation f => f.Instance, IPropertyReferenceOperation pp => pp.Instance, _ => null } );
				if ( rr is SelfRecv && U.FieldByName.TryGetValue( fm.Name, out var lf ) ) return lf.ArrayLength.ToString( CultureInfo.InvariantCulture );
				var len = (fm.Attr( "Buffer" ) ?? fm.Attr( "Shared" ) ?? fm.Attr( "Size" ))?.ConstructorArguments.FirstOrDefault().Value;
				if ( len is not null ) return Convert.ToInt32( len, CultureInfo.InvariantCulture ).ToString( CultureInfo.InvariantCulture );
			}
			return $"{P( Expr( p.Instance ) )}.length()";
		}
		var r = ReceiverOf( p.Instance );
		if ( IsComponentField( prop ) ) return ComponentFieldGet( r, prop, p );
		if ( tmpl is not null || prop.GlslRemote() is not null ) return ApplyMember( prop, r, p, Array.Empty<IOperation>() );
		if ( prop.InSource() )
		{
			if ( Unit.IsAutoProperty( prop ) )
			{
				var recv = r is ValRecv v ? v.Text : EntityOf( r );
				return $"{P( recv )}.{Symbols.Member( prop.Name )}";
			}
			if ( prop.GetMethod is null ) { Error( p, $"'{prop.Name}' has no getter" ); return "0"; }
			return CallUser( prop.GetMethod, r, p, Array.Empty<IOperation>(), isVirtual: prop.IsVirtual || prop.IsAbstract || prop.IsOverride );
		}
		if ( prop.ContainingType.Attr( "GlslType" ) is not null && r is ValRecv vr ) return $"{P( vr.Text )}.{prop.Name}";
		Error( p, $"'{prop.ToDisplayString()}' has no GPU mapping" );
		return "0";
	}

	/// <summary>
	/// other.Field[k] for another component's array field ([Buffer] ones included): one element through
	/// T_Get_Field_At(instance, k), without copying the array.
	/// </summary>
	string RemoteElement( IArrayElementReferenceOperation ae )
	{
		var arr = ae.ArrayReference;
		while ( arr is IConversionOperation c && c.Conversion.IsIdentity ) arr = c.Operand;
		var (member, inst) = arr switch
		{
			IFieldReferenceOperation f => ((ISymbol)f.Field, f.Instance),
			IPropertyReferenceOperation p => (p.Property, p.Instance),
			_ => (null, null),
		};
		if ( member is null || !IsComponentField( member ) ) return null;
		var r = ReceiverOf( inst );
		var idx = Expr( ae.Indices[0] );
		var elem = (MemberType( member ) as IArrayTypeSymbol)?.ElementType;
		switch ( r )
		{
			case InstRecv i:
				if ( IsSharedField( i.C, member.Name ) ) { Error( ae, $"'{member.Name}' is workgroup memory of {i.C.Name}'s kernels" ); return "0"; }
				return $"{i.C.Name}_Get_{member.Name}_At({i.Inst}, {idx})";
			case ResolvedRecv rr when HasField( rr.C, member.Name ):
				if ( IsSharedField( rr.C, member.Name ) ) { Error( ae, $"'{member.Name}' is workgroup memory of {rr.C.Name}'s kernels" ); return "0"; }
				return ResolvedElementHelper( rr, member, elem, idx, ae );
			case EntRecv e:
			{
				var name = $"gs_get_{e.S.Name}_{member.Name}_at";
				var type = TypeName( elem, ae.Syntax.GetLocation() );
				if ( NeedHelper( name ) )
				{
					var lines = new List<string> { $"{type} {name}(uint e, int k)", "{", "    uint i;" };
					foreach ( var c in T.ConcreteOf( e.S ) )
					{
						if ( !HasField( c, member.Name ) ) continue;
						if ( IsSharedField( c, member.Name ) ) { Error( ae, $"'{member.Name}' is workgroup memory of {c.Name}'s kernels" ); return "0"; }
						lines.Add( $"    i = {c.Name}_Find(e); if (i != SG_NONE) return {c.Name}_Get_{member.Name}_At(i, k);" );
					}
					lines.Add( $"    return {DefaultOfGlsl( type, elem, ae )};" );
					lines.Add( "}" );
					U.Helper( name, lines );
				}
				return $"{name}({e.Entity}, {idx})";
			}
		}
		return null;
	}

	/// <summary>
	/// An element of a static readonly string[] table at a run-time index: a call of the table's generated switch
	/// (Unit.StringTableAt) instead of indexing its const array. Text is a struct of 33 words, so a table is a large const
	/// array of structs, and indexing one at run time hangs NVIDIA GPUs under Windows (device lost: Last Lumen's 138 sound
	/// names, ~18 KB). A constant index, and every other use of the table, still use the const array.
	/// </summary>
	string StringTableElement( IArrayElementReferenceOperation ae )
	{
		if ( ae.Indices[0].ConstantValue.HasValue ) return null;
		var arr = ae.ArrayReference;
		while ( arr is IConversionOperation c && c.Conversion.IsIdentity ) arr = c.Operand;
		ISymbol table = arr switch
		{
			IFieldReferenceOperation { Field: { IsStatic: true, IsReadOnly: true } f } when f.InSource() && f.GlslTemplate() is null && !f.ContainingType.Has( "GlslBuiltins" ) => f,
			IPropertyReferenceOperation { Property: { IsStatic: true } p } when p.InSource() && Unit.IsAutoProperty( p ) && p.GlslTemplate() is null && !p.ContainingType.Has( "GlslBuiltins" ) => p,
			_ => null,
		};
		if ( table is null || MemberType( table ) is not IArrayTypeSymbol { ElementType.SpecialType: SpecialType.System_String } ) return null;
		var name = U.StringTableAt( table, ae.Syntax.GetLocation() );
		if ( name is null ) return null;
		U.IncludeFrom( table );
		F?.Calls.Add( Unit.HelperKey( name ) );
		return $"{name}(int({Expr( ae.Indices[0] )}))";
	}

	/// <summary>
	/// The index of an element of this component's array field, clamped to the array (min(uint(i), n - 1)): an index past
	/// the end reads and writes the last element instead of the neighbouring fields (GPU memory has no bounds checks).
	/// A constant index out of range is a compile error. Every other array (a static readonly table, a local, a struct's) is
	/// clamped by its own length in the same way (Element): what lies behind a table is anything on one graphics card and a lost
	/// device on another.
	/// </summary>
	string Element( string array, IArrayElementReferenceOperation ae )
	{
		var index = CheckedIndex( ae );
		// (already limited, or known; and only what can be named twice without being worked out twice)
		if ( ae.Indices[0].ConstantValue.HasValue || index.StartsWith( "min(uint(" ) || !array.All( c => char.IsLetterOrDigit( c ) || c is '_' or '.' ) ) return $"{array}[{index}]";
		return $"{array}[min(uint({index}), uint({array}.length()) - 1u)]";
	}

	string CheckedIndex( IArrayElementReferenceOperation ae )
	{
		var idx = ae.Indices[0];
		var arr = ae.ArrayReference;
		while ( arr is IConversionOperation c && c.Conversion.IsIdentity ) arr = c.Operand;
		var (member, inst) = arr switch
		{
			IFieldReferenceOperation f => ((ISymbol)f.Field, f.Instance),
			IPropertyReferenceOperation p => (p.Property, p.Instance),
			_ => (null, null),
		};
		if ( member is null || !IsComponentField( member ) || inst is not IInstanceReferenceOperation || _structSelf || Mode == FuncMode.Remote
			|| !U.FieldByName.TryGetValue( member.Name, out var fi ) || fi.ArrayLength <= 0 )
			return Expr( idx );
		if ( idx.ConstantValue.HasValue )
		{
			var k = Convert.ToInt64( idx.ConstantValue.Value, CultureInfo.InvariantCulture );
			if ( k < 0 || k >= fi.ArrayLength ) { Error( idx, $"index {k} is outside '{member.Name}' (length {fi.ArrayLength})" ); return "0"; }
			return Expr( idx );
		}
		return $"min(uint({Expr( idx )}), {fi.ArrayLength - 1}u)";
	}

	static bool IsSharedField( INamedTypeSymbol c, string name )
	{
		for ( var t = c; t is not null; t = t.BaseType )
			foreach ( var m in t.GetMembers( name ) ) if ( IsComponentField( m ) && m.Has( "Shared" ) ) return true;
		return false;
	}

	/// <summary>Kernel-only things (Kernel.*, [Shared] fields): Unit.MarkComputeOnly reports them outside kernel code.</summary>
	void NoteKernelUse( IOperation at, string what ) => F?.KernelUses.Add( (at.Syntax.GetLocation(), what) );

	static bool IsKernelApi( ISymbol m ) => m?.ContainingType is { Name: "Kernel" } k && k.ContainingNamespace?.ToDisplayString() == "Sandbox.Gpu";

	/// <summary>A component field: this instance's storage, or another instance's through accessors.</summary>
	string ComponentFieldGet( Recv r, ISymbol field, IOperation at )
	{
		var tex = IsTexture( MemberType( field ) );
		switch ( r )
		{
			case SelfRecv:
				if ( !U.FieldByName.TryGetValue( field.Name, out var fi ) ) { Error( at, $"'{field.Name}' isn't a field of {U.Name}" ); return "0"; }
				if ( fi.Kind == FieldKind.Shared ) NoteKernelUse( at, field.Name );
				if ( fi.Kind == FieldKind.Buffer && !(at.Parent is IArrayElementReferenceOperation pe && pe.ArrayReference == at)
					&& !(at.Parent is IPropertyReferenceOperation { Property.Name: "Length" }) && !(at.Parent is IArgumentOperation) )
				{
					Error( at, $"[Buffer] field '{field.Name}' is used element by element ({field.Name}[i], {field.Name}.Length)" );
					return "0";
				}
				return field.Name;
			case InstRecv i:
				return tex ? $"sgTexture({i.C.Name}_Get_{field.Name}({i.Inst}))" : $"{i.C.Name}_Get_{field.Name}({i.Inst})";
			case ResolvedRecv rr when HasField( rr.C, field.Name ) && MemberType( field ) is not IArrayTypeSymbol:
				{
					// gs_get_S_F's value on a resolved instance: the field, or the type's default when the entity has no C
					var type = tex ? "uint" : TypeName( MemberType( field ), at.Syntax.GetLocation() );
					var v = $"({rr.Inst} != SG_NONE ? {rr.C.Name}_Get_{field.Name}({rr.Inst}) : {DefaultOfGlsl( type, MemberType( field ), at )})";
					return tex ? $"sgTexture({v})" : v;
				}
			case EntRecv e:
				var h = RemoteFieldHelper( e.S, field, at );
				return tex ? $"sgTexture({h}({e.Entity}))" : $"{h}({e.Entity})";
		}
		Error( at, $"can't read '{field.Name}' here" );
		return "0";
	}

	/// <summary>gs_get_S_F(uint entity): the field of whichever concrete type the entity has (zero if none).</summary>
	string RemoteFieldHelper( ITypeSymbol s, ISymbol field, IOperation at )
	{
		var name = $"gs_get_{s.Name}_{field.Name}";
		if ( !NeedHelper( name ) ) return name;
		var tex = IsTexture( MemberType( field ) );
		var type = tex ? "uint" : TypeName( MemberType( field ), at.Syntax.GetLocation() );
		if ( type.Contains( '[' ) ) { Error( at, $"read another component's array one element at a time: other.{field.Name}[k]" ); return name; }
		var lines = new List<string> { $"{type} {name}(uint e)", "{", "    uint i;" };
		foreach ( var c in T.ConcreteOf( s ) )
		{
			if ( !HasField( c, field.Name ) ) continue;
			lines.Add( $"    i = {c.Name}_Find(e); if (i != SG_NONE) return {c.Name}_Get_{field.Name}(i);" );
		}
		lines.Add( $"    return {DefaultOfGlsl( type, MemberType( field ), at )};" );
		lines.Add( "}" );
		U.Helper( name, lines );
		return name;
	}

	static bool HasField( INamedTypeSymbol c, string name )
	{
		for ( var t = c; t is not null; t = t.BaseType )
			if ( t.GetMembers( name ).Any( m => IsComponentField( m ) ) ) return true;
		return false;
	}

	/// <summary>An API member with a [Glsl] template (and a Remote template when applied to another component).</summary>
	string ApplyMember( ISymbol member, Recv r, IOperation at, IReadOnlyList<IOperation> args, string value = null )
	{
		var tmpl = member.GlslTemplate();
		var remote = member.GlslRemote();
		switch ( r )
		{
			case SelfRecv:
				return Expand( tmpl, at, "EntityId", null, args, value );
			case InstRecv i:
				if ( remote is null ) { Error( at, $"'{member.Name}' isn't available on another component" ); return "0"; }
				return Expand( remote, at, i.Entity, i, args, value );
			case EntRecv e:
				if ( remote is null ) { Error( at, $"'{member.Name}' isn't available on another component" ); return "0"; }
				if ( !remote.Contains( "{inst}" ) && !remote.Contains( "{type}" ) ) return Expand( remote, at, e.Entity, new InstRecv( null, null, e.Entity ), args, value );
				if ( e is ResolvedRecv rr && value is null && args.Count == 0 ) return ResolvedMemberHelper( rr, member, remote, at );
				return RemoteMemberHelper( e, member, remote, at );
			case ValRecv v:
				return Expand( tmpl, at, v.Text, null, args, value );
			case StaticRecv:
				return Expand( tmpl, at, null, null, args, value );
		}
		return "0";
	}

	string RemoteMemberHelper( EntRecv e, ISymbol member, string remote, IOperation at )
	{
		var name = $"gs_get_{e.S.Name}_{member.Name}";
		var type = TypeName( MemberType( member ), at.Syntax.GetLocation() );
		if ( NeedHelper( name ) )
		{
			var lines = new List<string> { $"{type} {name}(uint e)", "{", "    uint i;" };
			foreach ( var c in T.ConcreteOf( e.S ) )
			{
				var body = Expand( remote, at, "e", new InstRecv( c, "i", "e" ), Array.Empty<IOperation>() );
				lines.Add( $"    i = {c.Name}_Find(e); if (i != SG_NONE) return {body};" );
			}
			lines.Add( $"    return {DefaultOfGlsl( type, MemberType( member ), at )};" );
			lines.Add( "}" );
			U.Helper( name, lines );
		}
		return $"{name}({e.Entity})";
	}

	// ------------------------------------------------------------------ templates

	/// <summary>
	/// Expands a [Glsl] template: {this}, {N}, {N:kind}, {value}, {entity}, {inst}, {type}, {action:Name}.
	/// </summary>
	string Expand( string tmpl, IOperation at, string self, InstRecv remote, IReadOnlyList<IOperation> args, string value = null, IMethodSymbol method = null )
	{
		var sb = new StringBuilder();
		for ( int i = 0; i < tmpl.Length; i++ )
		{
			var c = tmpl[i];
			if ( c != '{' ) { sb.Append( c ); continue; }
			var end = tmpl.IndexOf( '}', i );
			if ( end < 0 ) { sb.Append( c ); continue; }
			var key = tmpl[(i + 1)..end];
			i = end;
			string s;
			if ( key == "this" ) { if ( self is null ) { Error( at, "template needs a receiver" ); s = "0"; } else s = P( self ); }
			else if ( key == "value" ) s = P( value ?? "0" );
			else if ( key == "entity" ) s = P( remote?.Entity ?? self ?? "0u" );
			else if ( key == "inst" ) s = P( remote?.Inst ?? "0u" );
			else if ( key == "type" ) s = remote?.C?.Name ?? U.Name;
			else if ( key == "typehash" ) s = "0x" + GsProject.Fnv1a( U.Name ).ToString( "x8", CultureInfo.InvariantCulture ) + "u";
			else if ( key.StartsWith( "action:" ) ) s = ActionKey( key[7..], at ).ToString( CultureInfo.InvariantCulture );
			else
			{
				var parts = key.Split( ':' );
				if ( !int.TryParse( parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out var idx ) || idx >= args.Count ) { Error( at, $"bad template placeholder {{{key}}}" ); s = "0"; }
				else if ( parts.Length > 1 && parts[1] == "texslot" ) s = TextureSlot( args[idx] );
				else if ( parts.Length > 1 ) s = StringArg( args[idx], parts[1], parts.Length > 2 ? parts[2] : "", at );
				else if ( method is not null && idx < method.Parameters.Length && method.Parameters[idx].RefKind is RefKind.Ref or RefKind.Out )
				{
					// a ref argument (Atomic.Add( ref Count, 1 )): the memory itself, a write of this component's
					var t = Target( args[idx] );
					if ( t.Kind != TargetKind.Lvalue ) { Error( args[idx], "this argument must be a field, array element or local of this component" ); s = "0"; }
					else s = t.Text;
				}
				else s = P( Expr( args[idx] ) );
			}
			sb.Append( s );
		}
		return sb.ToString();
	}

	string StringArg( IOperation arg, string kind, string suffix, IOperation at )
	{
		var o = arg;
		while ( o is IConversionOperation c ) o = c.Operand;
		if ( o?.ConstantValue.Value is not string str )
		{
			Error( arg, $"this argument must be a string literal (a {kind} name known at compile time)" );
			return "0";
		}
		str += suffix;
		switch ( kind )
		{
			case "key": return ActionKey( str, arg ).ToString( CultureInfo.InvariantCulture );
			case "hash": return "0x" + GsProject.Fnv1a( str ).ToString( "x8", CultureInfo.InvariantCulture ) + "u";
			case "font":
				if ( str.Length == 0 ) return "0";
				var fi = T.Project.Fonts.FindIndex( s => string.Equals( s.Replace( '\\', '/' ), str.Replace( '\\', '/' ), StringComparison.OrdinalIgnoreCase ) );
				if ( fi < 0 ) { Error( arg, $"font \"{str}\" isn't in project.json sgpu.ui.fonts" ); return "0"; }
				return (fi + 1).ToString( CultureInfo.InvariantCulture );
			case "hex": return HexColor( str, arg );
			case "scene":
				var si = T.Project.Scenes.FindIndex( s => string.Equals( s, str, StringComparison.OrdinalIgnoreCase ) );
				if ( si < 0 ) { Error( arg, $"scene \"{str}\" isn't in project.json sgpu.scenes" ); return "0"; }
				return si.ToString( CultureInfo.InvariantCulture );
			case "acoustic":
				var ai = T.Project.AcousticMaterials.FindIndex( s => string.Equals( s, str, StringComparison.OrdinalIgnoreCase ) );
				if ( ai < 0 ) { Error( arg, $"acoustic material \"{str}\" is neither built in nor in project.json sgpu.audio.materials (known: {string.Join( ", ", T.Project.AcousticMaterials )})" ); return "0"; }
				return ai.ToString( CultureInfo.InvariantCulture );
			case "sound":
				var idx = T.Project.Sounds.FindIndex( s => string.Equals( s.Replace( '\\', '/' ), str.Replace( '\\', '/' ), StringComparison.OrdinalIgnoreCase ) );
				if ( idx < 0 ) { Error( arg, $"sound \"{str}\" isn't in project.json sgpu.events.sounds" ); return "0"; }
				return idx.ToString( CultureInfo.InvariantCulture );
		}
		Error( at, $"unknown string kind '{kind}'" );
		return "0";
	}

	// ------------------------------------------------------------------ text values (GPU# strings: sgpu_ui.glsl SgText)

	/// <summary>Code points GPU# text stores as the bytes 128.. (keep in step with src/ui/ui_module.c k_extra).</summary>
	static readonly int[] TextExtras = { 0x2022, 0x2026, 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x20AC,
		0x2190, 0x2191, 0x2192, 0x2193, 0x2122, 0x2713, 0x2715, 0x25B2, 0x25BC, 0x25B6, 0x25C0, 0x2605, 0x2665 };

	/// <summary>A string literal as an SgText constant (a constructor of constants, so it also works in const tables).</summary>
	string TextLiteral( string s, IOperation at )
	{
		U.UseInclude( "sgpu_ui.glsl" );
		var bytes = TextBytes( s, at );
		var vecs = new List<string>();
		for ( int w = 0; w < 8; w++ ) vecs.Add( TextWords( bytes, w * 16 ) );
		return $"SgText({bytes.Count}u, uvec4[8]({string.Join( ", ", vecs )}))";
	}

	/// <summary>16 characters from <paramref name="from"/> on as four words (0 past the end).</summary>
	static string TextWords( List<byte> bytes, int from )
	{
		var u = new string[4];
		for ( int k = 0; k < 4; k++ )
		{
			uint word = 0;
			for ( int b = 0; b < 4; b++ )
			{
				int at = from + k * 4 + b;
				if ( at < bytes.Count ) word |= (uint)bytes[at] << (b * 8);
			}
			u[k] = word == 0 ? "0u" : "0x" + word.ToString( "x", CultureInfo.InvariantCulture ) + "u";
		}
		return u.All( x => x == "0u" ) ? "uvec4(0u)" : $"uvec4({string.Join( ", ", u )})";
	}

	/// <summary>A string as the bytes GPU# text stores.</summary>
	List<byte> TextBytes( string s, IOperation at )
	{
		var bytes = new List<byte>();
		for ( int i = 0; i < s.Length; i++ )
		{
			int c = s[i];
			if ( char.IsHighSurrogate( s[i] ) && i + 1 < s.Length ) { c = char.ConvertToUtf32( s[i], s[i + 1] ); i++; }
			if ( c == '\n' || (c >= 32 && c < 127) || (c >= 160 && c < 256) ) bytes.Add( (byte)c );
			else
			{
				int k = Array.IndexOf( TextExtras, c );
				if ( k < 0 ) Warning( at, $"character U+{c:X4} isn't in the UI fonts' set (ASCII, Latin-1 and a few symbols): drawn as '?'" );
				bytes.Add( k >= 0 ? (byte)(128 + k) : (byte)'?' );
			}
		}
		if ( bytes.Count > 128 ) { Error( at, $"text of {bytes.Count} characters: GPU# strings hold up to 128 (split it)" ); bytes.RemoveRange( 128, bytes.Count - 128 ); }
		return bytes;
	}

	// ---- joined texts
	// Every sgTextCat gives back a text of 132 bytes, and an array that is indexed by a variable lives in the driver's
	// scratch memory: a screen that joins a hundred pieces had 18 KB of it a lane, and a driver that sets that aside for
	// every lane of the card at once (AMD: times 114,688) took 2 GB for it. So a joined text is written into ONE place, a
	// shared variable, and every piece is appended there. A function has a place for each depth its joined texts are
	// nested in; as GLSL knows no recursion no two texts are ever written into the same place at the same time.
	// ( p_0(), p_L(5u, uvec4(..)), p_I(x, 1, 0u), p ) is still an expression, evaluated from left to right.

	static readonly bool InPlaceOff = Environment.GetEnvironmentVariable( "GSC_TEXT_IN_PLACE" ) == "0";
	int _textDepth;

	/// <summary>One piece: L a literal, I an integer (digits, separator), X a fixed-point number (decimals, separator), A any text.</summary>
	readonly record struct TextPart( char Kind, string Text, int Digits = 0, string Separator = "0u" );

	bool TextInPlace => !InPlaceOff && F is not null && !U.Type.IsCpuComponent() && !U.Type.IsMixedComponent();

	/// <summary>The pieces of a text that is joined from others, in order (nested + and $"..." are taken apart).</summary>
	void TextParts( IOperation op, string fmt, IOperation at, List<TextPart> parts )
	{
		while ( op is IConversionOperation c && (c.Type?.SpecialType == SpecialType.System_Object || c.Type?.SpecialType == SpecialType.System_String && c.Operand.Type?.SpecialType == SpecialType.System_String) ) op = c.Operand;
		if ( op.Type?.SpecialType == SpecialType.System_String && op.ConstantValue is { HasValue: true, Value: string s } ) { parts.Add( new TextPart( 'L', s ) ); return; }
		if ( op is IInterpolatedStringOperation iso )
		{
			foreach ( var part in iso.Parts )
			{
				if ( part is IInterpolatedStringTextOperation tx ) parts.Add( new TextPart( 'L', tx.Text.ConstantValue.Value as string ?? "" ) );
				else if ( part is IInterpolationOperation ip )
				{
					var f = ip.FormatString?.ConstantValue.Value as string;
					if ( ip.Alignment?.ConstantValue.Value is int al && al > 0 ) parts.Add( new TextPart( 'A', $"sgTextPadLeft({Formatted( ip.Expression, f, ip )}, {al}, 32u)" ) );
					else TextParts( ip.Expression, f, ip, parts );
				}
				else Error( part, "this part of an interpolated string isn't supported" );
			}
			return;
		}
		if ( op is IBinaryOperation { OperatorKind: BinaryOperatorKind.Add, OperatorMethod: null } b && b.Type?.SpecialType == SpecialType.System_String )
		{
			TextParts( b.LeftOperand, null, b, parts );
			TextParts( b.RightOperand, null, b, parts );
			return;
		}
		var kind = op.Type?.SpecialType;
		char form = string.IsNullOrEmpty( fmt ) ? '\0' : char.ToUpperInvariant( fmt[0] );
		if ( kind == SpecialType.System_Int32 && form is '\0' or 'D' && kind == SpecialType.System_Int32 ) { parts.Add( new TextPart( 'I', Expr( op ), form == 'D' ? FormatDigits( fmt, 1 ) : 1 ) ); return; }
		if ( kind == SpecialType.System_Int32 && form == 'N' && FormatDigits( fmt, 0 ) == 0 ) { parts.Add( new TextPart( 'I', Expr( op ), 1, "44u" ) ); return; }
		if ( kind == SpecialType.System_Single && form is 'F' or 'N' && kind == SpecialType.System_Single ) { parts.Add( new TextPart( 'X', Expr( op ), FormatDigits( fmt, 2 ), form == 'N' ? "44u" : "0u" ) ); return; }
		parts.Add( new TextPart( 'A', Formatted( op, fmt, at ) ) );
	}

	/// <summary>The pieces written into this function's place for the depth, one after the other. <paramref name="first"/>: a text variable the pieces are added to.</summary>
	string TextJoined( IOperation at, Action<List<TextPart>> pieces, string first = null )
	{
		U.UseInclude( "sgpu_ui.glsl" );
		int depth = _textDepth++;
		var parts = new List<TextPart>();
		pieces( parts );
		_textDepth--;
		var p = U.TextPlace( F, depth );
		F.Calls.Add( Unit.HelperKey( p ) );
		var sb = new StringBuilder( "(" ).Append( first is null ? $"{p}_0()" : $"{p}_B({first})" );
		for ( int i = 0; i < parts.Count; i++ )
		{
			var part = parts[i];
			switch ( part.Kind )
			{
				case 'L':
					var text = part.Text;
					while ( i + 1 < parts.Count && parts[i + 1].Kind == 'L' ) text += parts[++i].Text;
					var bytes = TextBytes( text, at );
					for ( int k = 0; k < bytes.Count; k += 16 ) sb.Append( $", {p}_L({Math.Min( 16, bytes.Count - k )}u, {TextWords( bytes, k )})" );
					break;
				case 'I': sb.Append( $", {p}_I({part.Text}, {part.Digits}, {part.Separator})" ); break;
				case 'X': sb.Append( $", {p}_X({part.Text}, {part.Digits}, {part.Separator})" ); break;
				default: sb.Append( $", {p}_A({part.Text})" ); break;
			}
		}
		return sb.Append( ", " ).Append( p ).Append( ')' ).ToString();
	}

	/// <summary>$"..." as a chain of sgTextCat: literal parts, formatted holes ({x}, {x:F1}, {n:D3}, {v:N0}, {f:P0}, {x,5}).</summary>
	string Interpolated( IInterpolatedStringOperation s )
	{
		if ( TextInPlace && s.Parts.Length > 1 ) return TextJoined( s, parts => TextParts( s, null, s, parts ) );
		string acc = null;
		foreach ( var part in s.Parts )
		{
			string t;
			if ( part is IInterpolatedStringTextOperation tx ) t = TextLiteral( tx.Text.ConstantValue.Value as string ?? "", tx );
			else if ( part is IInterpolationOperation ip )
			{
				t = Formatted( ip.Expression, ip.FormatString?.ConstantValue.Value as string, ip );
				if ( ip.Alignment?.ConstantValue.Value is int al && al > 0 ) t = $"sgTextPadLeft({t}, {al}, 32u)";
			}
			else { Error( part, "this part of an interpolated string isn't supported" ); continue; }
			acc = acc is null ? t : $"sgTextCat({acc}, {t})";
		}
		return acc ?? TextLiteral( "", s );
	}

	/// <summary>A value as text, with a C# format string (null = the default).</summary>
	string Formatted( IOperation op, string fmt, IOperation at )
	{
		U.UseInclude( "sgpu_ui.glsl" );
		while ( op is IConversionOperation c && c.Type?.SpecialType == SpecialType.System_Object ) op = c.Operand;
		var t = op.Type;
		if ( t?.TypeKind == TypeKind.Enum ) return IntText( $"int({Expr( op )})", fmt, at );
		switch ( t?.SpecialType )
		{
			case SpecialType.System_String: return Expr( op );
			case SpecialType.System_Boolean: return $"sgTextBool({Expr( op )})";
			case SpecialType.System_Int32: return IntText( Expr( op ), fmt, at );
			case SpecialType.System_UInt32: return string.IsNullOrEmpty( fmt ) ? $"sgTextUint({Expr( op )})" : IntText( $"int({Expr( op )})", fmt, at );
			case SpecialType.System_Single: return FloatText( Expr( op ), fmt, at );
		}
		Error( at, $"'{t?.ToDisplayString()}' can't be turned into text (int, uint, float, bool and string can)" );
		return TextLiteral( "", at );
	}

	static int FormatDigits( string fmt, int dflt ) =>
		fmt.Length > 1 && int.TryParse( fmt.Substring( 1 ), NumberStyles.Integer, CultureInfo.InvariantCulture, out var n ) ? n : dflt;

	string IntText( string v, string fmt, IOperation at )
	{
		if ( string.IsNullOrEmpty( fmt ) ) return $"sgTextInt({v})";
		switch ( char.ToUpperInvariant( fmt[0] ) )
		{
			case 'D': return $"sgTextIntPad({v}, {FormatDigits( fmt, 1 )})";
			case 'N': return FormatDigits( fmt, 0 ) == 0 ? $"sgTextIntSep({v})" : $"sgTextNumber(float({v}), {FormatDigits( fmt, 0 )})";
			case 'F': return $"sgTextFixed(float({v}), {FormatDigits( fmt, 2 )})";
			case '0': return $"sgTextIntPad({v}, {fmt.TakeWhile( ch => ch == '0' ).Count()})";
		}
		Error( at, $"format \"{fmt}\" isn't supported for integers (D<n>, N<n>, F<n>, 000)" );
		return $"sgTextInt({v})";
	}

	string FloatText( string v, string fmt, IOperation at )
	{
		if ( string.IsNullOrEmpty( fmt ) ) return $"sgTextFloat({v})";
		switch ( char.ToUpperInvariant( fmt[0] ) )
		{
			case 'F': return $"sgTextFixed({v}, {FormatDigits( fmt, 2 )})";
			case 'N': return $"sgTextNumber({v}, {FormatDigits( fmt, 2 )})";
			case 'P': return $"sgTextPercent({v}, {FormatDigits( fmt, 2 )})";
			case 'G': return $"sgTextFloat({v})";
		}
		if ( fmt.All( ch => ch == '0' || ch == '#' || ch == '.' ) )
		{
			var dot = fmt.IndexOf( '.' );
			return $"sgTextFixed({v}, {(dot < 0 ? 0 : fmt.Length - dot - 1)})";
		}
		Error( at, $"format \"{fmt}\" isn't supported for floats (F<n>, N<n>, P<n>, 0.00)" );
		return $"sgTextFloat({v})";
	}

	/// <summary>string methods and ToString() on numbers; null when <paramref name="m"/> isn't one.</summary>
	string StringCall( IMethodSymbol m, IInvocationOperation inv, List<IOperation> args )
	{
		var owner = m.ContainingType?.SpecialType;
		if ( m.Name == "ToString" && inv.Instance is not null && owner is SpecialType.System_Int32 or SpecialType.System_UInt32 or SpecialType.System_Single or SpecialType.System_Boolean or SpecialType.System_String )
		{
			var fmt = args.Count > 0 ? args[0].ConstantValue.Value as string : null;
			if ( args.Count > 0 && fmt is null ) { Error( inv, "ToString's format must be a string literal" ); return "0"; }
			return Formatted( inv.Instance, fmt, inv );
		}
		if ( owner != SpecialType.System_String ) return null;
		U.UseInclude( "sgpu_ui.glsl" );
		string Self() => Expr( inv.Instance );
		switch ( m.Name )
		{
			case "ToUpper": case "ToUpperInvariant": return $"sgTextUpper({Self()})";
			case "Substring" when args.Count == 1: return $"sgTextSub({Self()}, {Expr( args[0] )}, 128)";
			case "Substring" when args.Count == 2: return $"sgTextSub({Self()}, {Expr( args[0] )}, {Expr( args[1] )})";
			case "PadLeft" when args.Count == 1: return $"sgTextPadLeft({Self()}, {Expr( args[0] )}, 32u)";
			case "Equals" when args.Count == 1 && inv.Instance is not null: return $"sgTextEquals({Self()}, {Formatted( args[0], null, inv )})";
			case "IsNullOrEmpty" when args.Count == 1: return $"({P( Expr( args[0] ) )}.len == 0u)";
			case "Concat" when args.Count >= 2:
				if ( TextInPlace ) return TextJoined( inv, parts => { foreach ( var a in args ) TextParts( a, null, inv, parts ); } );
				var acc = Formatted( args[0], null, inv );
				for ( int i = 1; i < args.Count; i++ ) acc = $"sgTextCat({acc}, {Formatted( args[i], null, inv )})";
				return acc;
		}
		Error( inv, $"string.{m.Name} isn't supported on the GPU (+, $\"...\", Length, Substring, ToUpper, PadLeft, Equals are)" );
		return "0";
	}

	/// <summary>The texture slot of a Texture property of this component ({N:texslot}: the UI's images).</summary>
	string TextureSlot( IOperation arg )
	{
		var o = arg;
		while ( o is IConversionOperation c ) o = c.Operand;
		ISymbol member = o switch { IPropertyReferenceOperation p => p.Property, IFieldReferenceOperation f => f.Field, _ => null };
		var inst = o switch { IPropertyReferenceOperation p => p.Instance, IFieldReferenceOperation f => f.Instance, _ => null };
		if ( member is null || member.IsStatic || inst is not IInstanceReferenceOperation || Mode == FuncMode.Remote )
		{
			Error( arg, "this must be a Texture property of this component (its slot is what the UI draws)" );
			return "0u";
		}
		return $"{U.Name}_Get_{member.Name}(_sgIndex)";
	}

	/// <summary>"#rgb", "#rrggbb" or "#rrggbbaa" as a vec4 (display colour, 0..1).</summary>
	string HexColor( string css, IOperation at )
	{
		var h = css.TrimStart( '#' );
		if ( h.Length == 3 || h.Length == 4 ) h = string.Concat( h.Select( ch => $"{ch}{ch}" ) );
		if ( (h.Length != 6 && h.Length != 8) || !uint.TryParse( h, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var v ) )
		{
			Error( at, $"\"{css}\" isn't a CSS colour (#rgb, #rrggbb, #rrggbbaa)" );
			return "vec4(1.0)";
		}
		if ( h.Length == 6 ) v = (v << 8) | 0xFF;
		string C( int shift ) => Symbols.FloatLiteral( ((v >> shift) & 0xFF) / 255f );
		return $"vec4({C( 24 )}, {C( 16 )}, {C( 8 )}, {C( 0 )})";
	}

	int ActionKey( string name, IOperation at )
	{
		if ( T.Project.Actions.TryGetValue( name, out var k ) ) return k;
		var key = GsProject.KeyCode( name );
		if ( key > 0 ) return key;
		Error( at, $"unknown input action or key \"{name}\" (actions come from ProjectSettings/Input.config; keys are names like \"W\", \"space\", \"shift\", \"mouse1\")" );
		return 0;
	}

	// ------------------------------------------------------------------ operators

	/// <summary>sin( x ) * a large constant: the classic shader "random" (fract of it), which differs between GPUs.</summary>
	static bool IsSinHash( IBinaryOperation b )
	{
		if ( b.OperatorKind != BinaryOperatorKind.Multiply ) return false;
		static IOperation Strip( IOperation o ) { while ( o is IConversionOperation c ) o = c.Operand; return o; }
		bool IsSin( IOperation o ) => Strip( o ) is IInvocationOperation i && i.TargetMethod.Name is "Sin" or "sin";
		bool IsBig( IOperation o ) => Strip( o ).ConstantValue is { HasValue: true, Value: var v } && System.Convert.ToDouble( v, CultureInfo.InvariantCulture ) >= 1000;
		return (IsSin( b.LeftOperand ) && IsBig( b.RightOperand )) || (IsSin( b.RightOperand ) && IsBig( b.LeftOperand ));
	}

	string Binary( IBinaryOperation b )
	{
		if ( IsSinHash( b ) && !Rules.IsDrawFunc( F ) )
			Warning( b, "sin( x ) * a large constant isn't deterministic: GPU sin of large arguments differs between drivers, so native, web and other machines can disagree. Use Random.Float( seed ) / Random.Hash (integer hashes, the same on every GPU)" );
		if ( b.OperatorMethod is IMethodSymbol om )
		{
			var tmpl = om.GlslTemplate();
			if ( tmpl is not null ) return Expand( tmpl, b, null, null, new[] { b.LeftOperand, b.RightOperand } );
			if ( om.InSource() ) return $"{UserStatic( om, b )}({Expr( b.LeftOperand )}, {Expr( b.RightOperand )})";
		}
		if ( b.Type?.SpecialType == SpecialType.System_String || b.LeftOperand.Type?.SpecialType == SpecialType.System_String || b.RightOperand.Type?.SpecialType == SpecialType.System_String )
		{
			switch ( b.OperatorKind )
			{
				case BinaryOperatorKind.Add when TextInPlace: return TextJoined( b, parts => TextParts( b, null, b, parts ) );
				case BinaryOperatorKind.Add: return $"sgTextCat({Formatted( b.LeftOperand, null, b )}, {Formatted( b.RightOperand, null, b )})";
				case BinaryOperatorKind.Equals: return $"sgTextEquals({Formatted( b.LeftOperand, null, b )}, {Formatted( b.RightOperand, null, b )})";
				case BinaryOperatorKind.NotEquals: return $"!sgTextEquals({Formatted( b.LeftOperand, null, b )}, {Formatted( b.RightOperand, null, b )})";
			}
			Error( b, $"operator {b.OperatorKind} isn't supported on strings (+, == and != are)" );
			return "0";
		}
		var l = Expr( b.LeftOperand );
		var r = Expr( b.RightOperand );
		var lt = b.LeftOperand.Type;
		bool isBool = lt?.SpecialType == SpecialType.System_Boolean;
		bool isFloat = b.Type?.SpecialType == SpecialType.System_Single || (b.LeftOperand.Type?.Attr( "GlslType" )?.StringArg()?.StartsWith( "vec" ) ?? false);
		string op;
		switch ( b.OperatorKind )
		{
			case BinaryOperatorKind.Add: op = "+"; break;
			case BinaryOperatorKind.Subtract: op = "-"; break;
			case BinaryOperatorKind.Multiply: op = "*"; break;
			case BinaryOperatorKind.Divide: op = "/"; break;
			case BinaryOperatorKind.Remainder:
				if ( isFloat ) return $"{P( l )} - {P( r )} * trunc({P( l )} / {P( r )})";   // C#'s truncated remainder (GLSL mod floors)
				// signed ints too: GLSL's % is undefined for negative operands (Vulkan floors: -7 % 3 is 2, C# says -1),
				// integer division truncates everywhere. Unsigned % is the same in both.
				if ( SignedInt( b.Type ) || SignedInt( b.LeftOperand.Type ) ) return $"{P( l )} - {P( r )} * ({P( l )} / {P( r )})";
				op = "%"; break;
			case BinaryOperatorKind.LeftShift: op = "<<"; break;
			case BinaryOperatorKind.RightShift: op = ">>"; break;
			case BinaryOperatorKind.And: op = isBool ? "&&" : "&"; break;
			case BinaryOperatorKind.Or: op = isBool ? "||" : "|"; break;
			case BinaryOperatorKind.ExclusiveOr: op = isBool ? "!=" : "^"; break;
			case BinaryOperatorKind.ConditionalAnd: op = "&&"; break;
			case BinaryOperatorKind.ConditionalOr: op = "||"; break;
			case BinaryOperatorKind.Equals: op = "=="; break;
			case BinaryOperatorKind.NotEquals: op = "!="; break;
			case BinaryOperatorKind.LessThan: op = "<"; break;
			case BinaryOperatorKind.LessThanOrEqual: op = "<="; break;
			case BinaryOperatorKind.GreaterThan: op = ">"; break;
			case BinaryOperatorKind.GreaterThanOrEqual: op = ">="; break;
			default: Error( b, $"operator {b.OperatorKind} isn't supported" ); return "0";
		}
		return $"{P( l )} {op} {P( r )}";
	}

	string Unary( IUnaryOperation u )
	{
		if ( u.OperatorMethod is IMethodSymbol om )
		{
			var tmpl = om.GlslTemplate();
			if ( tmpl is not null ) return Expand( tmpl, u, null, null, new[] { u.Operand } );
			if ( om.InSource() ) return $"{UserStatic( om, u )}({Expr( u.Operand )})";
		}
		var e = P( Expr( u.Operand ) );
		return u.OperatorKind switch
		{
			UnaryOperatorKind.Minus => "-" + e,
			UnaryOperatorKind.Plus => e,
			UnaryOperatorKind.Not => "!" + e,
			UnaryOperatorKind.BitwiseNegation => "~" + e,
			_ => Fail( u, $"operator {u.OperatorKind} isn't supported" ),
		};
	}

	string Fail( IOperation at, string message ) { Error( at, message ); return "0"; }

	string Conversion( IConversionOperation c )
	{
		if ( c.OperatorMethod is IMethodSymbol om )
		{
			var tmpl = om.GlslTemplate();
			if ( tmpl is not null ) return Expand( tmpl, c, null, null, new[] { c.Operand } );
			if ( om.InSource() ) return $"{UserStatic( om, c )}({Expr( c.Operand )})";
		}
		var from = c.Operand.Type;
		var to = c.Type;
		var inner = Expr( c.Operand );
		if ( c.IsTryCast )
		{
			if ( to.IsComponentRef() ) return $"{P( TypeTest( inner, to, c ) )} ? {P( inner )} : 0u";
			Error( c, "'as' is only supported for component references" );
			return inner;
		}
		if ( from is null || to is null || SymbolEqualityComparer.Default.Equals( from, to ) ) return inner;
		if ( from.IsValueType && to.IsReferenceType ) { Error( c, $"boxing ({from.ToDisplayString()} → object) isn't supported on the GPU" ); return inner; }
		var gf = SimpleGlsl( from );
		var gt = SimpleGlsl( to );
		if ( gf is not null && gt is not null && gf != gt ) return $"{gt}({inner})";
		return inner;
	}

	/// <summary>GLSL scalar type of numeric/bool/enum types (null otherwise).</summary>
	static string SimpleGlsl( ITypeSymbol t )
	{
		if ( t.TypeKind == TypeKind.Enum ) t = ((INamedTypeSymbol)t).EnumUnderlyingType;
		return t.SpecialType switch
		{
			SpecialType.System_Single => "float",
			SpecialType.System_Double => "float",
			SpecialType.System_Int32 => "int",
			SpecialType.System_UInt32 => "uint",
			SpecialType.System_Boolean => "bool",
			_ => null,
		};
	}

	/// <summary>Whether entity expression <paramref name="e"/> has a component of type t (or a subclass).</summary>
	string TypeTest( string e, ITypeSymbol t, IOperation at )
	{
		if ( t.IsComponentRef() )
		{
			var cs = T.ConcreteOf( t );
			if ( cs.Count == 0 ) return "false";
			return string.Join( " || ", cs.Select( c => $"{c.Name}_Has({e})" ) );
		}
		Error( at, $"type tests are only supported for component types" );
		return "false";
	}

	// ------------------------------------------------------------------ assignment

	enum TargetKind { Lvalue, Setter, Invalid }

	/// <summary>An assignment target: an lvalue text, or a setter template / setter call.</summary>
	(TargetKind Kind, string Text, Func<string, string> Set) Target( IOperation t )
	{
		switch ( t )
		{
			case ILocalReferenceOperation l:
				if ( _bound.ContainsKey( l.Local ) ) { Error( t, "a foreach variable is read-only" ); return (TargetKind.Invalid, "0", null); }
				return (TargetKind.Lvalue, NameOf( l.Local ), null);
			case IParameterReferenceOperation p: return (TargetKind.Lvalue, NameOf( p.Parameter ), null);
			case IArrayElementReferenceOperation ae:
				var arr = Target( ae.ArrayReference );
				if ( arr.Kind != TargetKind.Lvalue ) { Error( t, "can't assign an element of this array" ); return (TargetKind.Invalid, "0", null); }
				return (TargetKind.Lvalue, Element( arr.Text, ae ), null);
			case IFieldReferenceOperation f: return MemberTarget( f.Field, f.Instance, t );
			case IPropertyReferenceOperation p: return MemberTarget( p.Property, p.Instance, t );
			case IInstanceReferenceOperation when _structSelf: return (TargetKind.Lvalue, "self", null);
			case IConversionOperation c when c.Conversion.IsIdentity: return Target( c.Operand );
		}
		Error( t, $"can't assign to '{t.Syntax}'" );
		return (TargetKind.Invalid, "0", null);
	}

	(TargetKind, string, Func<string, string>) MemberTarget( ISymbol m, IOperation instance, IOperation at )
	{
		if ( m.IsStatic )
		{
			// an engine API setter (Ui.Accent, Ui.Opacity: per-thread state of an engine include) is a call, not a global
			var apiSet = m.InSource() ? null : m.GlslSet();
			if ( apiSet is not null )
			{
				U.IncludeFrom( m );
				var get = m.GlslTemplate() is string g ? Expand( g, at, null, null, Array.Empty<IOperation>() ) : null;
				return (TargetKind.Setter, get, value => Expand( apiSet, at, null, null, Array.Empty<IOperation>(), value ));
			}
			Error( at, $"'{m.Name}' is static: GPU# has no global mutable state (use a component field)" );
			return (TargetKind.Invalid, "0", null);
		}
		var r = ReceiverOf( instance );
		var setter = m.GlslSet();
		var tmpl = m.GlslTemplate();
		if ( IsComponentField( m ) )
		{
			if ( r is SelfRecv )
			{
				NoteWrite( at, m.Name );
				if ( m.Has( "Shared" ) ) NoteKernelUse( at, m.Name );
				return (TargetKind.Lvalue, m.Name, null);
			}
			CrossWrite( at, m.Name, r );
			return (TargetKind.Invalid, "0", null);
		}
		if ( tmpl is not null && m.GlslLvalue() && setter is null )
		{
			if ( r is InstRecv or EntRecv ) { CrossWrite( at, m.Name, r ); return (TargetKind.Invalid, "0", null); }
			if ( r is SelfRecv ) NoteWrite( at, m.Name );
			if ( r is ValRecv v )
			{
				var inner = Target( instance );
				if ( inner.Kind != TargetKind.Lvalue ) { Error( at, $"can't assign '{m.Name}' of a temporary value" ); return (TargetKind.Invalid, "0", null); }
				return (TargetKind.Lvalue, Expand( tmpl, at, inner.Text, null, Array.Empty<IOperation>() ), null);
			}
			return (TargetKind.Lvalue, ApplyMember( m, r, at, Array.Empty<IOperation>() ), null);
		}
		if ( setter is not null )
		{
			if ( r is InstRecv or EntRecv ) { CrossWrite( at, m.Name, r ); return (TargetKind.Invalid, "0", null); }
			var self = r switch { ValRecv v => v.Text, SelfRecv => "EntityId", _ => null };
			var get = tmpl is not null ? ApplyMember( m, r, at, Array.Empty<IOperation>() ) : null;
			if ( r is SelfRecv ) NoteWrite( at, m.Name );
			return (TargetKind.Setter, get, value => Expand( setter, at, self, null, Array.Empty<IOperation>(), value ));
		}
		if ( m.InSource() )
		{
			if ( m is IFieldSymbol || (m is IPropertySymbol ap && Unit.IsAutoProperty( ap )) )
			{
				// a user struct member
				var inner = Target( instance );
				if ( inner.Kind != TargetKind.Lvalue ) { Error( at, $"can't assign '{m.Name}' of a temporary value" ); return (TargetKind.Invalid, "0", null); }
				return (TargetKind.Lvalue, $"{inner.Text}.{Symbols.Member( m.Name )}", null);
			}
			if ( m is IPropertySymbol prop && prop.SetMethod is not null )
			{
				if ( r is InstRecv or EntRecv ) { CrossWrite( at, m.Name, r ); return (TargetKind.Invalid, "0", null); }
				var getter = prop.GetMethod is not null ? CallUser( prop.GetMethod, r, at, Array.Empty<IOperation>(), prop.IsVirtual || prop.IsOverride ) : null;
				return (TargetKind.Setter, getter, value => CallUserText( prop.SetMethod, r, at, new[] { value }, prop.IsVirtual || prop.IsOverride ));
			}
		}
		if ( !m.InSource() && m is IFieldSymbol && m.ContainingType.Attr( "GlslType" ) is not null )
		{
			var inner = Target( instance );
			if ( inner.Kind != TargetKind.Lvalue ) { Error( at, $"can't assign '{m.Name}' of a temporary value" ); return (TargetKind.Invalid, "0", null); }
			return (TargetKind.Lvalue, $"{inner.Text}.{m.Name}", null);
		}
		Error( at, $"'{m.Name}' can't be assigned" );
		return (TargetKind.Invalid, "0", null);
	}

	void CrossWrite( IOperation at, string member, Recv r )
	{
		var who = r switch { InstRecv i => i.C?.Name, EntRecv e => e.S.Name, _ => "component" };
		if ( Mode == FuncMode.Remote && r is InstRecv ir && ir.Inst == "sg_inst" )
			Error( at, $"'{member}' can't be changed here: this method is running on another {who} (read-only); change it through a [Message] method" );
		else
			Error( at, $"can't change '{member}' of another {who}: components only write their own fields. Give {who} a [Message] (or [Rpc]) method that does it and call that" );
	}

	void NoteWrite( IOperation at, string what )
	{
		F?.Writes.Add( (at.Syntax.GetLocation(), what) );
	}

	string Assign( ISimpleAssignmentOperation a, bool statement )
	{
		if ( AssignResolved( a, statement ) is string resolved ) return resolved;
		var t = Target( a.Target );
		var v = Expr( a.Value );
		if ( t.Kind == TargetKind.Setter )
		{
			if ( !statement ) { Error( a, "this assignment can only be a statement" ); return "0"; }
			return t.Set( v );
		}
		return $"{t.Text} = {v}";
	}

	string CompoundAssign( ICompoundAssignmentOperation c, bool statement )
	{
		if ( c.Target.Type?.SpecialType == SpecialType.System_String )
		{
			var st = Target( c.Target );
			if ( c.OperatorKind != BinaryOperatorKind.Add || st.Kind != TargetKind.Lvalue ) { Error( c, "only += on a local string or struct member is supported" ); return "0"; }
			var cat = TextInPlace ? $"{st.Text} = {TextJoined( c, parts => TextParts( c.Value, null, c, parts ), st.Text )}" : $"{st.Text} = sgTextCat({st.Text}, {Formatted( c.Value, null, c )})";
			return statement ? cat : P( cat );
		}
		var t = Target( c.Target );
		var rhs = Expr( c.Value );
		string combined = null;
		if ( c.OperatorMethod is IMethodSymbol om )
		{
			var tmpl = om.GlslTemplate();
			if ( tmpl is not null ) combined = ExpandText( tmpl, t.Text, rhs );
			else if ( om.InSource() ) combined = $"{UserStatic( om, c )}({t.Text}, {rhs})";
		}
		bool isFloat = c.Target.Type?.SpecialType == SpecialType.System_Single;
		if ( combined is null && c.OperatorKind == BinaryOperatorKind.Remainder && isFloat )
			combined = $"{P( t.Text )} - {P( rhs )} * trunc({P( t.Text )} / {P( rhs )})";
		if ( combined is null && c.OperatorKind == BinaryOperatorKind.Remainder && SignedInt( c.Target.Type ) )
			combined = $"{P( t.Text )} - {P( rhs )} * ({P( t.Text )} / {P( rhs )})";
		var isBool = c.Target.Type?.SpecialType == SpecialType.System_Boolean;
		var op = c.OperatorKind switch
		{
			BinaryOperatorKind.Add => "+",
			BinaryOperatorKind.Subtract => "-",
			BinaryOperatorKind.Multiply => "*",
			BinaryOperatorKind.Divide => "/",
			BinaryOperatorKind.Remainder => "%",
			BinaryOperatorKind.LeftShift => "<<",
			BinaryOperatorKind.RightShift => ">>",
			BinaryOperatorKind.And => isBool ? "&&" : "&",
			BinaryOperatorKind.Or => isBool ? "||" : "|",
			BinaryOperatorKind.ExclusiveOr => isBool ? "!=" : "^",
			_ => null,
		};
		if ( op is null ) { Error( c, $"operator {c.OperatorKind}= isn't supported" ); return "0"; }
		if ( c.InConversion.Exists && !c.InConversion.IsIdentity || c.OutConversion.Exists && !c.OutConversion.IsIdentity )
		{
			// e.g. int += float: compute in the operator's type, convert back
			var tt = TypeName( c.Target.Type, c.Syntax.GetLocation() );
			var opType = c.OperatorMethod is null ? SimpleGlsl( c.Value.Type ) : null;
			combined ??= opType is not null ? $"{tt}({opType}({t.Text}) {op} {P( rhs )})" : null;
		}
		if ( t.Kind == TargetKind.Setter )
		{
			if ( !statement ) { Error( c, "this assignment can only be a statement" ); return "0"; }
			return t.Set( combined ?? $"{P( t.Text )} {(isBool && op.Length == 2 ? op : op)} {P( rhs )}" );
		}
		if ( combined is not null ) return $"{t.Text} = {combined}";
		if ( isBool ) return $"{t.Text} = {P( t.Text )} {op} {P( rhs )}";
		return $"{t.Text} {op}= {rhs}";
	}

	/// <summary>int and the like, and the integer vectors (GLSL ivecN): where % must be written as C#'s truncated remainder.</summary>
	static bool SignedInt( ITypeSymbol t ) => t is not null && (t.SpecialType is SpecialType.System_Int32 or SpecialType.System_Int16 or SpecialType.System_SByte or SpecialType.System_Int64
		|| (t.Attr( "GlslType" )?.StringArg()?.StartsWith( "ivec" ) ?? false));

	static string ExpandText( string tmpl, string a, string b ) => tmpl.Replace( "{0}", P( a ) ).Replace( "{1}", P( b ) );

	string Increment( IIncrementOrDecrementOperation i, bool statement )
	{
		var t = Target( i.Target );
		var inc = i.Kind == OperationKind.Increment ? "++" : "--";
		if ( t.Kind == TargetKind.Setter )
		{
			if ( !statement ) { Error( i, "this increment can only be a statement" ); return "0"; }
			var one = SimpleGlsl( i.Target.Type ) switch { "float" => "1.0", "uint" => "1u", _ => "1" };
			return t.Set( $"{P( t.Text )} {(inc == "++" ? "+" : "-")} {one}" );
		}
		return i.IsPostfix ? t.Text + inc : inc + t.Text;
	}

	// ------------------------------------------------------------------ objects, arrays, with

	string ObjectCreation( IObjectCreationOperation oc )
	{
		var ctor = oc.Constructor;
		var type = oc.Type;
		if ( type.IsReferenceType ) { Error( oc, $"'new {type.Name}' allocates: GPU# has no heap objects (use structs)" ); return "0"; }
		string value;
		var tmpl = ctor?.GlslTemplate();
		var args = oc.Arguments.Select( a => a.Value ).ToList();
		if ( tmpl is not null ) value = Expand( tmpl, oc, null, null, args );
		else if ( ctor is not null && ctor.InSource() && !ctor.IsImplicitlyDeclared )
			value = CallFunc( UserStaticFunc( ctor ), ctor, Array.Empty<string>(), args.Select( Expr ).ToList(), args );
		else if ( args.Count == 0 ) value = DefaultOf( type, oc );
		else
		{
			var g = TypeName( type, oc.Syntax.GetLocation() );
			value = $"{g}({string.Join( ", ", args.Select( Expr ) )})";
		}
		if ( oc.Initializer is null || oc.Initializer.Initializers.Length == 0 ) return value;
		return WithMembers( type, value, oc.Initializer.Initializers, oc );
	}

	string With( IWithOperation w ) => WithMembers( w.Type, Expr( w.Operand ), w.Initializer.Initializers, w );

	/// <summary>A copy of a struct value with some members replaced: a generated helper function per member set.</summary>
	string WithMembers( ITypeSymbol type, string value, IEnumerable<IOperation> inits, IOperation at )
	{
		var g = TypeName( type, at.Syntax.GetLocation() );
		var members = new List<(ISymbol M, IOperation V)>();
		foreach ( var i in inits )
		{
			if ( i is ISimpleAssignmentOperation a && a.Target is IMemberReferenceOperation mr ) members.Add( (mr.Member, a.Value) );
			else { Error( i, "only 'Member = value' initializers are supported" ); return value; }
		}
		var name = $"gs_with_{g}_{string.Join( "_", members.Select( m => m.M.Name ) )}";
		if ( NeedHelper( name ) )
		{
			var ps = new List<string> { $"{g} s" };
			var body = new List<string>();
			foreach ( var (m, _) in members )
			{
				var mt = TypeName( MemberType( m ), at.Syntax.GetLocation() );
				ps.Add( $"{mt} v_{m.Name}" );
				var tmpl = m.GlslTemplate();
				var target = tmpl is not null ? tmpl.Replace( "{this}", "s" ) : $"s.{(m.InSource() ? Symbols.Member( m.Name ) : m.Name)}";
				body.Add( $"    {target} = v_{m.Name};" );
				if ( tmpl is null && IsCompanionMember( m ) ) body.Add( $"    {target}{CompanionSuffix} = {ResolvedType( MemberType( m ) ).Name}_Find(v_{m.Name});" );
			}
			var lines = new List<string> { $"{g} {name}({string.Join( ", ", ps )})", "{" };
			lines.AddRange( body );
			lines.Add( "    return s;" );
			lines.Add( "}" );
			U.Helper( name, lines );
		}
		return $"{name}({value}, {string.Join( ", ", members.Select( m => Expr( m.V ) ) )})";
	}

	string ArrayCreation( IArrayCreationOperation ac )
	{
		var arr = (IArrayTypeSymbol)ac.Type;
		var e = TypeName( arr.ElementType, ac.Syntax.GetLocation() );
		if ( ac.DimensionSizes.Length != 1 ) { Error( ac, "only one-dimensional arrays are supported" ); return "0"; }
		if ( ac.Initializer is not null )
			return $"{e}[{ac.Initializer.ElementValues.Length}]({string.Join( ", ", ac.Initializer.ElementValues.Select( Expr ) )})";
		if ( !ac.DimensionSizes[0].ConstantValue.HasValue ) { Error( ac, "array sizes must be constants" ); return "0"; }
		var n = Convert.ToInt32( ac.DimensionSizes[0].ConstantValue.Value, CultureInfo.InvariantCulture );
		if ( n <= 0 || n > 4096 ) { Error( ac, "array size must be 1..4096" ); return "0"; }
		var zero = DefaultOf( arr.ElementType, ac );
		return $"{e}[{n}]({string.Join( ", ", Enumerable.Repeat( zero, n ) )})";
	}

	string DeclarationExpression( IDeclarationExpressionOperation de )
	{
		if ( de.Expression is ILocalReferenceOperation l )
		{
			var name = Declare( l.Local );
			Pre( $"{TypeName( l.Local.Type, de.Syntax.GetLocation() )} {name};" );
			return name;
		}
		Error( de, "deconstruction isn't supported" );
		return "0";
	}

	// ------------------------------------------------------------------ patterns and switch expressions

	string Pattern( IOperation valueOp, string v, IPatternOperation p )
	{
		switch ( p )
		{
			case IConstantPatternOperation c: return $"{P( v )} == {P( Expr( c.Value ) )}";
			case IRelationalPatternOperation r:
				var op = r.OperatorKind switch
				{
					BinaryOperatorKind.LessThan => "<",
					BinaryOperatorKind.LessThanOrEqual => "<=",
					BinaryOperatorKind.GreaterThan => ">",
					BinaryOperatorKind.GreaterThanOrEqual => ">=",
					BinaryOperatorKind.Equals => "==",
					BinaryOperatorKind.NotEquals => "!=",
					_ => "==",
				};
				return $"{P( v )} {op} {P( Expr( r.Value ) )}";
			case IBinaryPatternOperation b:
				return $"{P( Pattern( valueOp, v, b.LeftPattern ) )} {(b.OperatorKind == BinaryOperatorKind.And ? "&&" : "||")} {P( Pattern( valueOp, v, b.RightPattern ) )}";
			case INegatedPatternOperation n: return "!" + P( Pattern( valueOp, v, n.Pattern ) );
			case IDiscardPatternOperation: return "true";
			case ITypePatternOperation tp: return TypeTest( v, tp.MatchedType, p );
			case IDeclarationPatternOperation dp:
				if ( dp.DeclaredSymbol is ILocalSymbol ls )
				{
					var name = Declare( ls );
					Pre( $"uint {name} = {v};" );
				}
				return dp.MatchesNull || dp.MatchedType is null || SymbolEqualityComparer.Default.Equals( dp.MatchedType, valueOp.Type ) ? $"{P( v )} != 0u" : TypeTest( v, dp.MatchedType, p );
		}
		Error( p, "this pattern isn't supported" );
		return "false";
	}

	string SwitchExpression( ISwitchExpressionOperation se )
	{
		var v = Expr( se.Value );
		if ( !IsAtomic( v ) ) { var t = Tmp(); Pre( $"{TypeName( se.Value.Type, se.Syntax.GetLocation() )} {t} = {v};" ); v = t; }
		string result = null;
		foreach ( var arm in se.Arms.Reverse() )
		{
			var val = Expr( arm.Value );
			var cond = Pattern( se.Value, v, arm.Pattern );
			if ( arm.Guard is not null ) cond = $"{P( cond )} && {P( Expr( arm.Guard ) )}";
			result = result is null ? val : $"{P( cond )} ? {P( val )} : {P( result )}";
		}
		return result ?? "0";
	}
}

static class TypeExtensions
{
	public static bool IsDisplayStringTexture( this ITypeSymbol t ) => t?.ToDisplayString() is "Sandbox.Texture" or "Sandbox.DataTexture";
}
