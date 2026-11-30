using System.Globalization;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Operations;

namespace GSharp;

sealed partial class FuncEmitter
{
	static List<IOperation> ArgsInOrder( IEnumerable<IArgumentOperation> args ) =>
		args.OrderBy( a => a.Parameter?.Ordinal ?? 0 ).Select( a => a.Value ).ToList();

	string Invocation( IInvocationOperation inv, bool statement )
	{
		var m = inv.TargetMethod;
		var args = ArgsInOrder( inv.Arguments );
		U.IncludeFrom( m );

		var intrinsic = m.GlslIntrinsic();
		if ( intrinsic is not null ) return Intrinsic( intrinsic, inv, args );
		if ( m.ContainingType?.Name == "Ui" && m.ContainingType.ContainingNamespace?.ToDisplayString() == "Sandbox.Gpu" && m.Name is not ("Hex" or "Font") )
			F?.UiCalls.Add( (inv.Syntax.GetLocation(), "Ui." + m.Name) );
		var text = StringCall( m, inv, args );
		if ( text is not null ) return text;

		var tmpl = m.GlslTemplate();
		if ( tmpl is not null )
		{
			if ( m.IsExtensionMethod || (m.IsStatic && m.Parameters.FirstOrDefault()?.IsThis == true) )
				return Expand( tmpl, inv, Expr( args[0] ), null, args.Skip( 1 ).ToList() );
			if ( IsKernelApi( m ) ) NoteKernelUse( inv, "Kernel." + m.Name );
			if ( m.IsStatic ) return Expand( tmpl, inv, null, null, args, method: m );
			return ApplyMember( m, ReceiverOf( inv.Instance ), inv, args );
		}

		if ( m.ContainingType?.Has( "GlslBuiltins" ) == true ) return $"{m.Name}({string.Join( ", ", args.Select( Expr ) )})";

		var math = MathCall( m, args, inv );
		if ( math is not null ) return math;

		if ( m.InSource() && !m.ContainingType.IsGlslInterop() )
		{
			if ( m.IsGenericMethod ) { Error( inv, "generic methods aren't supported" ); return "0"; }
			if ( m.MethodKind == MethodKind.LocalFunction )
			{
				var lf = U.Request( new FuncKey( m, Mode, RemoteType ) );
				F?.Calls.Add( lf.Key );
				return CallFunc( lf, m, LocalFunctionLead(), args.Select( Expr ).ToList(), args );
			}
			if ( m.IsStatic )
			{
				if ( InvariantCall( m, inv, args ) is string hoisted ) return hoisted;
				return CallFunc( UserStaticFunc( m ), m, Array.Empty<string>(), args.Select( Expr ).ToList(), args );
			}
			var r = ReceiverOf( inv.Instance );
			return CallUser( m, r, inv, args, inv.IsVirtual, statement );
		}

		if ( m.ContainingType.IsGlslInterop() && !m.IsStatic && MessageKind( m ) is not null ) return CallUser( m, ReceiverOf( inv.Instance ), inv, args, isVirtual: false, statement );
		if ( m.ContainingType.IsGlslInterop() ) { Error( inv, $"'{m.Name}' belongs to a GLSL component: only its fields and [Message]/[Rpc] functions are visible to GPU#" ); return "0"; }
		Error( inv, $"'{m.ToDisplayString()}' isn't available on the GPU" );
		return "0";
	}

	/// <summary>
	/// A static user call whose arguments are all frame invariants (constants, parameterless static calls, or locals
	/// assigned once from one and never written again), e.g. Light.SunColor( e ) after var e = Weather.Read(): the whole
	/// call becomes a synthetic parameterless helper, which Unit caches per invocation or hoists into the frame
	/// constants like any memoizable function (only if it, and everything it calls, turns out pure).
	/// </summary>
	string InvariantCall( IMethodSymbol m, IInvocationOperation inv, List<IOperation> args )
	{
		if ( !T.Project.MemoizeInvariants || F is null || args.Count == 0 || m.ReturnsVoid || m.IsGenericMethod ) return null;
		if ( m.ReturnType is IArrayTypeSymbol || m.ReturnType.IsComponentRef() || m.ReturnType.IsEntityStruct() ) return null;
		for ( int i = 0; i < m.Parameters.Length; i++ )
		{
			var p = m.Parameters[i];
			if ( p.RefKind is not (RefKind.None or RefKind.In) || p.Type.IsComponentRef() || p.Type.IsEntityStruct() || p.Type is IArrayTypeSymbol ) return null;
		}
		if ( args.Count != m.Parameters.Length ) return null;
		var parts = new List<string>();
		var deps = new List<FuncKey>();
		for ( int i = 0; i < args.Count; i++ )
		{
			var t = InvariantArg( args[i], m.Parameters[i].Type, deps, 0 );
			if ( t is null ) return null;
			parts.Add( t );
		}
		var fn = UserStaticFunc( m );
		var call = $"{fn.Name}({string.Join( ", ", parts )})";
		var name = "sginv_" + fn.Name + "_" + StableHash( call );
		if ( !U.HasHelper( name ) )
		{
			var type = TypeName( m.ReturnType, inv.Syntax.GetLocation() );
			var h = U.Helper( name, new[] { $"{type} {name}_sgeval() {{ return {call}; }}" } );
			h.InvariantType = type;
			h.Calls.Add( fn.Key );
			foreach ( var d in deps ) h.Calls.Add( d );
		}
		F.Calls.Add( Unit.HelperKey( name ) );
		return $"{name}()";
	}

	static string StableHash( string s )
	{
		uint h = 2166136261;
		foreach ( var c in s ) { h ^= c; h *= 16777619; }
		return h.ToString( "x8" );
	}

	/// <summary>The GLSL of an argument that is a frame invariant of exactly the parameter's type, or null.</summary>
	string InvariantArg( IOperation op, ITypeSymbol paramType, List<FuncKey> deps, int depth )
	{
		if ( depth > 4 || op is null ) return null;
		if ( op is IConversionOperation conv && conv.Conversion.IsIdentity ) op = conv.Operand;
		if ( !SymbolEqualityComparer.Default.Equals( op.Type, paramType ) ) return null;
		if ( op.ConstantValue.HasValue ) return Expr( op );
		if ( op is IInvocationOperation call && call.Arguments.Length == 0 && call.Instance is null )
		{
			var g = call.TargetMethod;
			if ( !g.IsStatic || !g.InSource() || g.IsGenericMethod || g.ReturnsVoid || g.Parameters.Length != 0 || g.ContainingType.IsGlslInterop() ) return null;
			if ( g.ReturnType.IsComponentRef() || g.ReturnType is IArrayTypeSymbol ) return null;
			var gf = UserStaticFunc( g );
			deps.Add( gf.Key );
			return gf.Name + "()";
		}
		if ( op is ILocalReferenceOperation lr && SingleAssignment( lr.Local ) is IOperation init )
			return InvariantArg( init, paramType, deps, depth + 1 );
		// a parameter of a specialized clone bound to a frame invariant (FuncEmitter.Hoist.cs), never written
		if ( op is IParameterReferenceOperation pr && _invParams.TryGetValue( pr.Parameter, out var bound ) && !bound.Partial )
		{
			var (whole, fields) = WritesOf( pr.Parameter );
			if ( whole || fields.Count > 0 ) return null;
			deps.AddRange( bound.Deps );
			return bound.Text;
		}
		return null;
	}

	readonly Dictionary<ILocalSymbol, IOperation> _singleAssignment = new( SymbolEqualityComparer.Default );
	IOperation _bodyOperation;
	bool _bodyLoaded;

	/// <summary>The initializer of a local declared once and never written again in the current method, else null.</summary>
	IOperation SingleAssignment( ILocalSymbol local )
	{
		if ( _singleAssignment.TryGetValue( local, out var known ) ) return known;
		if ( !_bodyLoaded )
		{
			_bodyLoaded = true;
			var node = F?.Key.Symbol?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
			if ( node is not null ) _bodyOperation = T.Model( node.SyntaxTree ).GetOperation( node );
		}
		IOperation result = null;
		if ( _bodyOperation is not null )
		{
			int declared = 0, writes = 0;
			foreach ( var o in _bodyOperation.Descendants() )
			{
				switch ( o )
				{
					case IVariableDeclaratorOperation d when SymbolEqualityComparer.Default.Equals( d.Symbol, local ):
						declared++;
						result = d.Initializer?.Value;
						break;
					case IAssignmentOperation a when a.Target is ILocalReferenceOperation t && SymbolEqualityComparer.Default.Equals( t.Local, local ):
					case IIncrementOrDecrementOperation id when id.Target is ILocalReferenceOperation t2 && SymbolEqualityComparer.Default.Equals( t2.Local, local ):
						writes++;
						break;
					case IArgumentOperation arg when arg.Parameter?.RefKind is RefKind.Ref or RefKind.Out && arg.Value is ILocalReferenceOperation t3 && SymbolEqualityComparer.Default.Equals( t3.Local, local ):
						writes++;
						break;
					case IDeconstructionAssignmentOperation:
						writes++;   // conservative
						break;
				}
			}
			// a field written (e.Lightning = 0) changes the value too
			var (whole, fields) = WritesOf( local );
			if ( declared != 1 || writes > 0 || whole || fields.Count > 0 ) result = null;
		}
		_singleAssignment[local] = result;
		return result;
	}

	IEnumerable<string> LocalFunctionLead()
	{
		if ( Mode == FuncMode.Remote ) yield return "sg_inst";
		if ( _structSelf ) yield return "self";
	}

	/// <summary>A static user method / operator / struct constructor as a function name (queued for emission).</summary>
	string UserStatic( IMethodSymbol m, IOperation at ) => UserStaticFunc( m ).Name;

	Func UserStaticFunc( IMethodSymbol m )
	{
		var f = U.Request( new FuncKey( m, FuncMode.Static, null ) );
		F?.Calls.Add( f.Key );
		return f;
	}

	/// <summary>An instance method (or property accessor) of user code on a receiver.</summary>
	string CallUser( IMethodSymbol m, Recv r, IOperation at, IReadOnlyList<IOperation> args, bool isVirtual, bool statement = false )
	{
		var message = MessageKind( m );
		if ( message is not null ) return Send( m, r, at, args.Select( Expr ).ToList(), message, statement );
		return CallUserText( m, r, at, args.Select( Expr ).ToList(), isVirtual, args );
	}

	/// <summary>A call of user method m on a receiver; <paramref name="ops"/> (when known) are the argument operations of <paramref name="args"/>.</summary>
	string CallUserText( IMethodSymbol m, Recv r, IOperation at, IReadOnlyList<string> args, bool isVirtual, IReadOnlyList<IOperation> ops = null )
	{
		switch ( r )
		{
			case SelfRecv:
				{
					var impl = isVirtual ? Symbols.Implementation( U.Type, m ) : m;
					if ( impl is null ) { Error( at, $"'{m.Name}' is abstract in {U.Name}" ); return "0"; }
					var f = U.Request( new FuncKey( impl, FuncMode.Self, null ) );
					F?.Calls.Add( f.Key );
					return CallFunc( f, impl, Array.Empty<string>(), args, ops );
				}
			case InstRecv i:
				{
					if ( i.C.IsGlslInterop() ) { Error( at, $"'{m.Name}' belongs to a GLSL component: only its fields are visible to GPU#" ); return "0"; }
					var impl = isVirtual ? Symbols.Implementation( i.C, m ) : m;
					if ( impl is null ) { Error( at, $"'{m.Name}' is abstract in {i.C.Name}" ); return "0"; }
					if ( impl.ReturnsVoid ) { Error( at, $"'{m.Name}' on another {i.C.Name} does nothing but change it: make it a [Message] method" ); return "0"; }
					var f = U.Request( new FuncKey( impl, FuncMode.Remote, i.C ) );
					F?.Calls.Add( f.Key );
					return CallFunc( f, impl, new[] { i.Inst }, args, ops );
				}
			case ResolvedRecv rr:
				return ResolvedCallHelper( m, rr, at, args, ops );
			case EntRecv e:
				return RemoteCallHelper( m, e, at, args );
			case ValRecv v:
				{
					var f = U.Request( new FuncKey( m, FuncMode.Static, null ) );
					F?.Calls.Add( f.Key );
					return CallFunc( f, m, new[] { v.Text }, args, ops );
				}
			case StaticRecv:
				{
					var f = U.Request( new FuncKey( m, FuncMode.Static, null ) );
					F?.Calls.Add( f.Key );
					return CallFunc( f, m, Array.Empty<string>(), args, ops );
				}
		}
		Error( at, $"can't call '{m.Name}' here" );
		return "0";
	}

	/// <summary>gs_call_S_M(uint e, ...): runs M of whichever concrete type entity e has, on that instance.</summary>
	string RemoteCallHelper( IMethodSymbol m, EntRecv e, IOperation at, IReadOnlyList<string> args )
	{
		if ( m.ReturnsVoid ) { Error( at, $"'{m.Name}' on another {e.S.Name} does nothing but change it: make it a [Message] method" ); return "0"; }
		var name = $"gs_call_{e.S.Name}_{m.Name}";
		if ( NeedHelper( name ) )
		{
			var loc = at.Syntax.GetLocation();
			var ret = TypeName( m.ReturnType, loc );
			var ps = new List<string> { "uint e" };
			var pn = new List<string>();
			foreach ( var p in m.Parameters )
			{
				var mod = p.RefKind switch { RefKind.Ref => "inout ", RefKind.Out => "out ", _ => "" };
				ps.Add( $"{mod}{TypeName( p.Type, loc )} a_{p.Name}" );
				pn.Add( "a_" + p.Name );
			}
			var lines = new List<string> { $"{ret} {name}({string.Join( ", ", ps )})", "{", "    uint i;" };
			// reserve the name first: the per-type remote functions are requested while building it
			var hf = U.Helper( name, Array.Empty<string>() );
			foreach ( var c in T.ConcreteOf( e.S ) )
			{
				if ( c.IsGlslInterop() ) continue;
				var impl = Symbols.Implementation( c, m );
				if ( impl is null ) continue;
				var f = U.Request( new FuncKey( impl, FuncMode.Remote, c ) );
				hf.Calls.Add( f.Key );
				// the remote function takes the reference arguments' instance indices too (resolved here, once per call)
				var fargs = TakesCompanions( impl, f ) ? WithCompanions( impl, pn, null, out _ ) : pn;
				lines.Add( $"    i = {c.Name}_Find(e); if (i != SG_NONE) return {f.Name}({string.Join( ", ", new[] { "i" }.Concat( fargs ) )});" );
			}
			// A missing receiver returns defaults; ref parameters retain their incoming values.
			foreach ( var p in m.Parameters.Where( p => p.RefKind == RefKind.Out ) )
				lines.Add( $"    a_{p.Name} = {DefaultOf( p.Type, at )};" );
			lines.Add( $"    return {DefaultOf( m.ReturnType, at )};" );
			lines.Add( "}" );
			hf.Raw = lines;
		}
		return $"{name}({string.Join( ", ", new[] { e.Entity }.Concat( args ) )})";
	}

	/// <summary>"Message" / "Rpc" when a method (or what it overrides) is a message, else null.</summary>
	static string MessageKind( IMethodSymbol m )
	{
		for ( var o = m; o is not null; o = o.OverriddenMethod )
		{
			if ( o.Has( "Rpc" ) ) return "Rpc";
			if ( o.Has( "Message" ) ) return "Message";
		}
		return null;
	}

	/// <summary>A [Message]/[Rpc] call: a direct call for a message to this instance, otherwise T_Send_M(entity, ...).</summary>
	string Send( IMethodSymbol m, Recv r, IOperation at, List<string> args, string kind, bool statement )
	{
		if ( !statement ) { Error( at, $"[{kind}] '{m.Name}' returns nothing and runs later: call it as a statement" ); return "0"; }
		if ( Mode == FuncMode.Remote ) { Error( at, "can't send messages from a method running on another instance" ); return "0"; }
		F?.Sends.Add( (at.Syntax.GetLocation(), m.Name) );
		switch ( r )
		{
			case SelfRecv when kind == "Message":
				{
					var impl = Symbols.Implementation( U.Type, m );
					var f = U.Request( new FuncKey( impl, FuncMode.Self, null ) );
					F?.Calls.Add( f.Key );
					return $"{f.Name}({string.Join( ", ", args )})";
				}
			case SelfRecv:
				return $"{U.Name}_Send_{m.Name}({string.Join( ", ", new[] { "EntityId" }.Concat( args ) )})";
			case InstRecv i:
				return $"{i.C.Name}_Send_{m.Name}({string.Join( ", ", new[] { i.Entity }.Concat( args ) )})";
			case EntRecv e:
				{
					var cs = T.ConcreteOf( e.S );
					if ( cs.Count == 1 ) return $"{cs[0].Name}_Send_{m.Name}({string.Join( ", ", new[] { e.Entity }.Concat( args ) )})";
					var name = $"gs_send_{e.S.Name}_{m.Name}";
					if ( NeedHelper( name ) )
					{
						var loc = at.Syntax.GetLocation();
						var ps = new List<string> { "uint e" };
						var pn = new List<string>();
						foreach ( var p in m.Parameters ) { ps.Add( $"{TypeName( p.Type, loc )} a_{p.Name}" ); pn.Add( "a_" + p.Name ); }
						var lines = new List<string> { $"void {name}({string.Join( ", ", ps )})", "{" };
						foreach ( var c in cs ) lines.Add( $"    if ({c.Name}_Has(e)) {{ {c.Name}_Send_{m.Name}({string.Join( ", ", new[] { "e" }.Concat( pn ) )}); return; }}" );
						lines.Add( "}" );
						U.Helper( name, lines );
					}
					return $"{name}({string.Join( ", ", new[] { e.Entity }.Concat( args ) )})";
				}
		}
		Error( at, $"can't send '{m.Name}' here" );
		return "0";
	}

	// ------------------------------------------------------------------ intrinsics

	string Intrinsic( string name, IInvocationOperation inv, List<IOperation> args )
	{
		var m = inv.TargetMethod;
		switch ( name )
		{
			case "All":
				Error( inv, "Scene.All<T>() can only be used directly in a foreach" );
				return "0";
			case "Contacts":
				Error( inv, "Physics.Contacts( body ) can only be used directly in a foreach (Physics.ContactCount( body ) counts them)" );
				return "0";
			case "Count":
				{
					var cs = T.ConcreteOf( m.TypeArguments[0] );
					return cs.Count == 0 ? "0u" : string.Join( " + ", cs.Select( c => $"{c.Name}_Count()" ) );
				}
			case "Rolled":
			case "Unrolled":
				{
					// Loop.Rolled( n ): the count itself (For() puts the loop attribute on a loop whose bound it is)
					var n = Expr( args[0] );
					if ( name != "Rolled" || !T.Project.OpaqueRolledLoops ) return n;
					U.UsesRolledZero = true;
					return m.ReturnType.SpecialType == SpecialType.System_UInt32 ? $"({P( n )} + uint(sgRolledZero))" : $"({P( n )} + sgRolledZero)";
				}
			case "NetInput":
			case "NetPack":
				{
					// Network.Input<T>( slot ) / the capture component's Network.SgPack<T>( value ): NetInput.cs
					if ( m.TypeArguments[0] is not INamedTypeSymbol t || !t.Has( "NetInput" ) )
					{
						Error( inv, $"Network.Input<{m.TypeArguments[0].Name}>(): {m.TypeArguments[0].Name} isn't the project's [NetInput] struct" );
						return "0";
					}
					var layout = NetInputLayout.Of( t, ( l, msg ) => U.T.Error( l, msg ) );
					if ( layout is null ) return "0";
					var sname = U.StructName( t, inv.Syntax.GetLocation() );
					var fn = (name == "NetInput" ? "sgNetInput_" : "sgNetPack_") + sname;
					if ( NeedHelper( fn ) ) U.Helper( fn, name == "NetInput" ? layout.Unpack( fn, sname ) : layout.Pack( fn, sname ) );
					if ( name == "NetPack" ) U.NetInput = layout;
					return $"{fn}({Expr( args[0] )})";
				}
			case "First":
				{
					var t = m.TypeArguments[0];
					var hname = $"gs_first_{t.Name}";
					var lines = new List<string> { $"uint {hname}_sgeval()", "{" };
					foreach ( var c in T.ConcreteOf( t ) )
						lines.Add( $"    for (uint i = 0u; i < {c.Name}_Count(); i++) if ({c.Name}_Get_Enabled(i)) return {c.Name}_Get_Entity(i);" );
					lines.Add( "    return 0u;" );
					lines.Add( "}" );
					// graphics programs can't change which instances are enabled: Unit writes gs_first_T() around the
					// search (once per invocation, or once per frame in the prelude)
					if ( NeedHelper( hname ) ) U.Helper( hname, lines ).InvariantType = "uint";
					return $"{hname}()";
				}
			case "Get":
				{
					var t = m.TypeArguments[0];
					string e = m.IsExtensionMethod ? Expr( args[0] ) : EntityOf( ReceiverOf( inv.Instance ) );
					if ( t.IsEntityStruct() ) return e;
					if ( t.ToDisplayString() == "Sandbox.Rigidbody" ) return $"sgEntityBody({e})";
					if ( t.IsComponentRef() )
					{
						if ( !IsAtomic( e ) ) { var tmp = Tmp(); Pre( $"uint {tmp} = {e};" ); e = tmp; }
						return $"{P( TypeTest( e, t, inv ) )} ? {e} : 0u";
					}
					Error( inv, $"Get<{t.Name}>(): {t.Name} isn't a component type" );
					return "0u";
				}
			case "IsValid":
				{
					var receiver = m.IsExtensionMethod ? args[0] : inv.Instance;
					// The extension accepts GpuComponent, but its implicit argument conversion must not erase
					// the reference's actual static type. Otherwise Terrain.IsValid() tests every component
					// type, and even succeeds after Terrain is removed if another component remains there.
					if ( m.IsExtensionMethod )
						while ( receiver is IConversionOperation { IsImplicit: true } conversion
							&& (conversion.Conversion.IsReference || conversion.Conversion.IsIdentity) )
							receiver = conversion.Operand;
					Recv r = ReceiverOf( receiver );
					var type = receiver?.Type;
					switch ( r )
					{
						case SelfRecv: return "true";
						case InstRecv: return "true";
						case ResolvedRecv rr: return $"{rr.C.Name}_AliveAt({rr.Inst})";
						case EntRecv er: return P( TypeTest( er.Entity, er.S, inv ) );
					}
					var ev = EntityOf( r );
					if ( type?.ToDisplayString() == "Sandbox.GameObject" ) return $"sgEntityExists({ev})";
					return $"sgEntitySlot({ev}) != SG_NONE";
				}
		}
		Error( inv, $"unknown intrinsic {name}" );
		return "0";
	}

	// ------------------------------------------------------------------ System.MathF / Math / float

	string MathCall( IMethodSymbol m, List<IOperation> args, IOperation at )
	{
		var type = m.ContainingType?.ToDisplayString();
		if ( type is not ("System.MathF" or "System.Math" or "float" or "System.Single" or "int" or "System.Int32") ) return null;
		foreach ( var p in m.Parameters )
			if ( p.Type.SpecialType == SpecialType.System_Double ) { Error( at, $"Math.{m.Name}(double) isn't supported on the GPU: use MathF (float)" ); return "0"; }
		var a = args.Select( Expr ).ToList();
		string A( int i ) => i < a.Count ? a[i] : "0";
		switch ( m.Name )
		{
			case "Abs": return $"abs({A( 0 )})";
			case "Acos": return $"acos({A( 0 )})";
			case "Asin": return $"asin({A( 0 )})";
			case "Atan": return $"atan({A( 0 )})";
			case "Atan2": return $"atan({A( 0 )}, {A( 1 )})";
			case "Ceiling": return $"ceil({A( 0 )})";
			case "Floor": return $"floor({A( 0 )})";
			case "Truncate": return $"trunc({A( 0 )})";
			case "Round" when a.Count == 1: return $"roundEven({A( 0 )})";   // C# rounds half to even
			case "Cos": return $"cos({A( 0 )})";
			case "Sin": return $"sin({A( 0 )})";
			case "Tan": return $"tan({A( 0 )})";
			case "Cosh": return $"cosh({A( 0 )})";
			case "Sinh": return $"sinh({A( 0 )})";
			case "Tanh": return $"tanh({A( 0 )})";
			case "Exp": return $"exp({A( 0 )})";
			case "Log" when a.Count == 1: return $"log({A( 0 )})";
			case "Log" when a.Count == 2: return $"log({A( 0 )}) / log({A( 1 )})";
			case "Log2": return $"log2({A( 0 )})";
			case "Log10": return $"log({A( 0 )}) * 0.4342944819";
			case "Pow": return $"pow({A( 0 )}, {A( 1 )})";
			case "Sqrt": return $"sqrt({A( 0 )})";
			case "Cbrt": return $"sign({A( 0 )}) * pow(abs({A( 0 )}), 1.0 / 3.0)";
			case "ReciprocalSqrtEstimate": return $"inversesqrt({A( 0 )})";
			case "Min": return $"min({A( 0 )}, {A( 1 )})";
			case "Max": return $"max({A( 0 )}, {A( 1 )})";
			case "Clamp": return $"clamp({A( 0 )}, {A( 1 )}, {A( 2 )})";
			case "FusedMultiplyAdd": return $"fma({A( 0 )}, {A( 1 )}, {A( 2 )})";
			case "Sign":
				return m.Parameters[0].Type.SpecialType == SpecialType.System_Single ? $"int(sign({A( 0 )}))" : $"sign({A( 0 )})";
			case "IsNaN": return $"isnan({A( 0 )})";
			case "IsInfinity": return $"isinf({A( 0 )})";
			case "IsFinite": return $"!isinf({A( 0 )}) && !isnan({A( 0 )})";
			case "Lerp": return $"mix({A( 0 )}, {A( 1 )}, {A( 2 )})";
		}
		Error( at, $"{m.ContainingType.Name}.{m.Name} isn't available on the GPU" );
		return "0";
	}
}
