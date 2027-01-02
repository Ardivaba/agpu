using System.Globalization;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Operations;

namespace GSharp;

/// <summary>The GLSL of one concrete component type: header, fields, then helpers and functions, callees first.</summary>
sealed class Unit
{
	public readonly Translator T;
	public readonly INamedTypeSymbol Type;
	public readonly string Name;
	public readonly string File;
	public readonly List<FieldInfo> Fields = new();
	public readonly Dictionary<string, FieldInfo> FieldByName = new( StringComparer.Ordinal );
	public readonly HashSet<string> GlobalNames = new( StringComparer.Ordinal );

	readonly Dictionary<FuncKey, Func> _funcs = new();
	readonly Queue<Func> _queue = new();
	readonly List<string> _includes = new();
	IMethodSymbol _relevance;
	readonly List<string> _playerEvents = new();   // OnPlayerJoined / OnPlayerLeft overridden
	bool _userFixed;                               // the type's own OnFixedUpdate, renamed OnFixedUpdate_sgUser
	float _netRadius;                              // [Network( Radius = r )]
	readonly List<(FieldInfo F, bool Owner, bool Reliable)> _netFields = new();   // [Sync( FromOwner / Reliable )]
	readonly List<string> _extraFields = new();    // hidden fields the networking code needs (GLSL declarations)
	bool _relevanceMask;                           // the type computes SgNetRelevant (per-client relevancy, host only)
	bool NeedsFixedWrapper => _playerEvents.Count > 0 || _netFields.Count > 0 || _relevanceMask;
	public NetInputLayout NetInput;                // the synthetic capture component's struct (its "//@ netinput" line)   // [Network( Relevance = ... )]: emitted under its own name (a root)
	readonly List<GLine> _structs = new();
	readonly HashSet<ITypeSymbol> _structSeen = new( SymbolEqualityComparer.Default );
	readonly List<GLine> _globals = new();
	readonly Dictionary<ISymbol, string> _globalSymbols = new( SymbolEqualityComparer.Default );
	readonly Dictionary<ISymbol, string> _stringTables = new( SymbolEqualityComparer.Default );   // StringTableAt
	readonly List<(string Root, Func F)> _traced = new();
	bool _failed;
	/// <summary>Loop.Rolled / [Rolled] / Loop.Unrolled: the GLSL needs GL_EXT_control_flow_attributes (and sgRolledZero when opaque).</summary>
	public bool UsesLoopControl, UsesRolledZero;

	static readonly string[] Lifecycle = { "OnStart", "OnFixedUpdate", "OnUpdate", "OnDestroy", "OnPhysicsStep" };

	public Unit( Translator t, INamedTypeSymbol type )
	{
		T = t;
		Type = type;
		Name = type.Name;
		var loc = type.Locations.FirstOrDefault( l => l.IsInSource );
		File = loc?.GetMappedLineSpan().Path ?? "";
	}

	public void Error( Location where, string message ) { T.Error( where, message ); _failed = true; }

	/// <summary>
	/// A member of a user helper type (a static class or struct with [Include], e.g. [GlslBuiltins] externs of a GLSL
	/// file) is used: its type's (and enclosing types') includes go into this component's GLSL too.
	/// </summary>
	public void IncludeFrom( ISymbol member )
	{
		// an API member backed by its own engine include (Network's session members: sgpu_net_ui.glsl)
		if ( member is not null && member.ContainingType?.IsComponent() != true )
			foreach ( var a in member.GetAttributes().Where( a => a.AttributeClass?.Name == "IncludeAttribute" ) )
				if ( a.StringArg() is string minc && !_includes.Contains( minc ) ) _includes.Add( minc );
		for ( var t = member?.ContainingType; t is not null; t = t.ContainingType )
		{
			// user helper types, and API classes backed by an engine include (Ui: sgpu_ui.glsl)
			if ( t.IsComponent() ) continue;
			foreach ( var a in t.GetAttributes().Where( a => a.AttributeClass?.Name == "IncludeAttribute" ) )
				if ( a.StringArg() is string inc && !_includes.Contains( inc ) ) _includes.Add( inc );
		}
	}

	/// <summary>An engine include this component's GLSL needs (e.g. sgpu_ui.glsl for strings).</summary>
	public void UseInclude( string inc )
	{
		if ( !_includes.Contains( inc ) ) _includes.Add( inc );
	}

	/// <summary>The chain from the topmost user base class down to this type.</summary>
	public List<INamedTypeSymbol> Chain()
	{
		var list = new List<INamedTypeSymbol>();
		for ( var t = Type; t is not null && !t.IsGpuComponentBase(); t = t.BaseType ) list.Add( t );
		list.Reverse();
		return list;
	}

	public string Build()
	{
		var sb = new StringBuilder();
		Header( sb );
		CollectFields();
		NetFields();
		foreach ( var c in Chain() )
			foreach ( var a in c.GetAttributes().Where( a => a.AttributeClass?.Name == "IncludeAttribute" ) )
				if ( a.StringArg() is string inc && !_includes.Contains( inc ) ) _includes.Add( inc );

		Roots();
		while ( _queue.Count > 0 )
		{
			var f = _queue.Dequeue();
			if ( f.Done ) continue;
			f.Done = true;
			new FuncEmitter( this, f ).Emit();
		}
		Rules.Check( this, _funcs.Values.ToList() );
		MarkComputeOnly();
		if ( _failed ) return null;
		// (code that also compiles as C++ for the CPU stays plain: no per-program caches of invariants)
		bool onCpu = Type.IsCpuComponent() || Type.IsMixedComponent();
		_memo = T.Project.MemoizeInvariants && !onCpu ? Memoizable() : new HashSet<Func>();
		if ( T.Project.MemoizeInvariants && T.Project.FrameInvariants && !onCpu ) FrameSlots();
		var side = Sides();

		sb.Append( "// Generated by GPU# from " ).Append( File ).Append( ": edit the .gs file, not this one.\n" );
		sb.Append( "#include \"sgpu_gsharp.glsl\"\n" );
		foreach ( var inc in _includes ) sb.Append( "#include " ).Append( Translator.Quote( inc ) ).Append( '\n' );
		if ( UsesLoopControl ) sb.Append( "#extension GL_EXT_control_flow_attributes : enable\n" );
		// a zero the driver can't see through (sg_comp_table global entry 3's w is always 0): hidden trip counts
		// specialized calls (FuncEmitter.Hoist.cs): the clone in graphics programs, the original call in compute programs
		if ( UsesSpecialization )
			sb.Append( "#ifndef SG_SPEC\n#ifdef SGPU_COMPUTE\n#define SG_SPEC(clone, original) original\n#else\n#define SG_SPEC(clone, original) clone\n#endif\n#endif\n" );
		if ( UsesRolledZero ) sb.Append( "#ifndef sgRolledZero\n#define sgRolledZero int(sg_comp_table[3].w)\n#endif\n" );

		// fields carry their .gs lines too: the native schema reports them (the inspector's go-to-source)
		var w = new LineWriter( sb );
		foreach ( var f in Fields )
		{
			var span = f.Location?.IsInSource == true ? f.Location.GetMappedLineSpan() : default;
			w.Write( f.Location?.IsInSource == true ? new GLine( span.Path, span.StartLinePosition.Line + 1, 0, FieldDecl( f ) ) : new GLine( "", 0, 0, FieldDecl( f ) ) );
		}
		foreach ( var x in _extraFields ) w.Write( new GLine( "", 0, 0, x ) );
		w.Write( _structs );
		w.Write( _globals );
		foreach ( var l in _frameCode ) w.Write( l );
		foreach ( var f in Ordered() )
		{
			w.Write( Item( f.Name ) );
			// a MixedComponent: CPU-side code only in the C++ build, GPU-side code only in the shaders
			string sideGuard = side.TryGetValue( f, out var sg ) ? sg : null;
			if ( sideGuard is not null ) w.Write( new GLine( "", 0, 0, sideGuard ) );
			if ( f.Raw is not null && f.InvariantType is not null )
			{
				if ( f.ComputeOnly ) w.Write( new GLine( "", 0, 0, ComputeGuard( f ) ) );
				foreach ( var l in f.Raw ) w.Write( new GLine( "", 0, 0, l ) );
				// pure: cached or hoisted like a memoizable function; impure (a synthetic call reaching a write): straight through
				if ( _memo.Contains( f ) ) WriteInvariantWrapper( w, f, f.InvariantType );
				else w.Write( new GLine( "", 0, 0, $"{f.InvariantType} {f.Name}() {{ return {f.Name}_sgeval(); }}" ) );
				if ( f.ComputeOnly ) w.Write( new GLine( "", 0, 0, "#endif" ) );
				if ( f.HoistMacro is not null ) WriteHoistMacro( w, f );
				if ( sideGuard is not null ) w.Write( new GLine( "", 0, 0, "#endif" ) );
				continue;
			}
			if ( _memo.Contains( f ) )
			{
				if ( f.ComputeOnly ) w.Write( new GLine( "", 0, 0, ComputeGuard( f ) ) );
				WriteMemoized( w, f );
				if ( f.ComputeOnly ) w.Write( new GLine( "", 0, 0, "#endif" ) );
				if ( sideGuard is not null ) w.Write( new GLine( "", 0, 0, "#endif" ) );
				continue;
			}
			if ( f.Raw is not null )
			{
				if ( f.ComputeOnly ) w.Write( new GLine( "", 0, 0, ComputeGuard( f ) ) );
				foreach ( var l in f.Raw ) w.Write( new GLine( "", 0, 0, l ) );
				if ( f.ComputeOnly ) w.Write( new GLine( "", 0, 0, "#endif" ) );
				if ( sideGuard is not null ) w.Write( new GLine( "", 0, 0, "#endif" ) );
				continue;
			}
			// kernel-only code compiles into the compute programs only (graphics programs have no workgroups)
			if ( f.ComputeOnly ) w.Write( new GLine( "", 0, 0, ComputeGuard( f ) ) );
			// specialized clones serve graphics programs only (SG_SPEC: compute programs call the original)
			bool clone = f.Key.Symbol is not null && f.Key.Variant is not null;
			if ( clone ) w.Write( new GLine( "", 0, 0, "#ifndef SGPU_COMPUTE" ) );
			w.Write( new GLine( f.File, f.Line, 0, f.Header ) );
			w.Write( new GLine( null, 0, 0, "{" ) );
			w.Write( f.Body );
			w.Write( new GLine( null, 0, 0, "}" ) );
			if ( clone ) w.Write( new GLine( "", 0, 0, "#endif" ) );
			if ( f.ComputeOnly ) w.Write( new GLine( "", 0, 0, "#endif" ) );
			if ( sideGuard is not null ) w.Write( new GLine( "", 0, 0, "#endif" ) );
		}
		if ( _traced.Count > 0 ) TracedDispatcher( w );
		if ( _frame.Count > 0 ) WritePrelude( w );
		if ( NeedsFixedWrapper ) NetWrapper( w );
		w.Write( new GLine( "", 0, 0, ItemsEnd ) );
		w.Flush();
		if ( NetInput is not null ) sb.Insert( 0, NetInput.Directive() );
		return sb.ToString();
	}

	/// <summary>
	/// Marks the start of a top-level declaration (struct, global constant, function) named <paramref name="name"/>:
	/// the native runtime keeps in each program only the items its entry point reaches (by name, transitively), so an
	/// edit to code a program can't call leaves that program's source, and its cached SPIR-V, unchanged. The items run
	/// up to <see cref="ItemsEnd"/>; each starts with its own #line, so dropping one keeps the others' positions.
	/// </summary>
	public static GLine Item( string name ) => new( "", 0, 0, "//@item " + name );
	public const string ItemsEnd = "//@items-end";

	// ------------------------------------------------------------------ header and fields

	void Header( StringBuilder sb )
	{
		// the runtime compiles this file's code for the CPU instead of into shaders (comp_parse.c "//@ cpu")
		if ( Type.IsCpuComponent() ) sb.Append( "//@ cpu\n" );
		// both: the OnCpu* methods and what they reach are compiled for the CPU, everything else into shaders
		if ( Type.IsMixedComponent() ) sb.Append( "//@ mixed\n" );
		var title = Type.Attr( "Title" )?.StringArg();
		var category = Type.Attr( "Category" )?.StringArg();
		var icon = Type.Attr( "Icon" )?.StringArg();
		var description = Type.Attr( "Description" )?.StringArg() ?? Translator.DocSummary( Type );
		var orderAttr = Type.Attr( "Order" ) ?? Type.Attr( "RenderOrder" );
		if ( title is not null ) sb.Append( "//@ title " ).Append( Translator.Quote( title ) ).Append( '\n' );
		if ( category is not null ) sb.Append( "//@ category " ).Append( Translator.Quote( category ) ).Append( '\n' );
		if ( icon is not null ) sb.Append( "//@ icon " ).Append( Translator.Quote( icon ) ).Append( '\n' );
		if ( description is not null ) sb.Append( "//@ description " ).Append( Translator.Quote( description ) ).Append( '\n' );
		if ( orderAttr is not null && orderAttr.ConstructorArguments.Length > 0 )
			sb.Append( "//@ order " ).Append( Convert.ToInt32( orderAttr.ConstructorArguments[0].Value, CultureInfo.InvariantCulture ) ).Append( '\n' );
		// [Network( NetMode.Local, KeepLocal = true, Rate = 10, Radius = 2000, Relevance = nameof( M ) )] (comp_parse.c "//@ net")
		var netAttr = Type.Attr( "Network" );
		if ( netAttr is not null )
		{
			int mode = netAttr.ConstructorArguments.Length > 0 && netAttr.ConstructorArguments[0].Value is int mv ? mv : 0;
			sb.Append( "//@ net " ).Append( mode switch { 1 => "rollback", 2 => "sync", 3 => "local", _ => "default" } );
			foreach ( var na in netAttr.NamedArguments )
			{
				switch ( na.Key )
				{
					case "KeepLocal": if ( na.Value.Value is true ) sb.Append( " keeplocal" ); break;
					case "Rate": sb.Append( " rate=" ).Append( Num2( na.Value.Value ) ); break;
					case "Radius": sb.Append( " radius=" ).Append( Num2( na.Value.Value ) ); _netRadius = Convert.ToSingle( na.Value.Value, CultureInfo.InvariantCulture ); break;
					case "Relevance":
						{
							var rel = na.Value.Value as string;
							var rm = rel is null ? null : Chain().SelectMany( c => c.GetMembers( rel ) ).OfType<IMethodSymbol>().FirstOrDefault();
							if ( rm is null || rm.ReturnType.SpecialType != SpecialType.System_Boolean || rm.Parameters.Length != 1 || rm.Parameters[0].Type.SpecialType != SpecialType.System_Int32 )
								Error( Type.Locations.FirstOrDefault(), $"[Network( Relevance = \"{rel}\" )]: {Name} needs a method 'bool {rel}( int slot )'" );
							else { sb.Append( " relevance=" ).Append( rel ); _relevance = rm; }
							break;
						}
				}
			}
			sb.Append( '\n' );
		}
		// [Animation( Joints = 96, Poses = 8 )]: the scratch the native side gives a type with Animate (comp_parse.c)
		var animAttr = Type.Attr( "Animation" );
		if ( animAttr is not null )
		{
			int joints = 96, poses = 8;
			bool rootMotion = false;
			foreach ( var na in animAttr.NamedArguments )
			{
				if ( na.Key == "RootMotion" ) rootMotion = na.Value.Value is true;
				if ( na.Key == "Joints" ) joints = Convert.ToInt32( na.Value.Value, CultureInfo.InvariantCulture );
				if ( na.Key == "Poses" ) poses = Convert.ToInt32( na.Value.Value, CultureInfo.InvariantCulture );
			}
			sb.Append( "//@ anim joints=" ).Append( joints ).Append( " poses=" ).Append( poses );
			if ( rootMotion ) sb.Append( " rootmotion=1" );
			sb.Append( '\n' );
		}
	}

	// ------------------------------------------------------------------ networking (docs/multiplayer.md)

	/// <summary>[Sync( FromOwner / Reliable )] fields and per-client relevancy: hidden fields, generated RPCs, the
	/// OnFixedUpdate wrapper (NetWrapper).</summary>
	void NetFields()
	{
		// a CPU / mixed component's CPU-side state is not saved by rollback (no save / restore hook yet): say so
		if ( (Type.IsCpuComponent() || Type.IsMixedComponent()) && T.Project.NetMode == "rollback" )
		{
			int mode = Type.Attr( "Network" ) is AttributeData na && na.ConstructorArguments.Length > 0 && na.ConstructorArguments[0].Value is int m ? m : 0;
			if ( mode is 0 or 1 )
				Warning( Type.Locations.FirstOrDefault(), $"{Name} runs on the CPU, whose state rollback does not rewind yet: in a rollback game mark it [Network( NetMode.Local )] (presentation) or keep its state in a GpuComponent" );
		}
		var owner = Fields.FirstOrDefault( f => f.Attrs.Contains( "Owner" ) );
		foreach ( var f in Fields )
		{
			bool fo = f.Attrs.Contains( "FromOwner" ), rel = f.Attrs.Contains( "Reliable" );
			if ( !fo && !rel ) continue;
			if ( f.ArrayLength > 0 || f.GlslType is "Texture" or "DataTexture" ) { Error( f.Location, $"[Sync( FromOwner / Reliable )] on '{f.Name}': scalars and vectors only (send arrays with an [Rpc])" ); continue; }
			if ( fo && owner is null ) { Error( f.Location, $"[Sync( SyncFlags.FromOwner )] on '{f.Name}': {Name} needs an [Owner] field (whose machine is the authority)" ); continue; }
			if ( fo && !f.Attrs.Any( a => a.StartsWith( "Predicted" ) ) ) f.Attrs.Add( "Predicted" );   // the owner keeps its value over snapshots
			if ( rel ) _extraFields.Add( $"[Local] {f.GlslType} SgPrev_{f.Name};" );
			_netFields.Add( (f, fo, rel) );
		}
		if ( _netRadius > 0 || _relevance is not null )
		{
			_relevanceMask = true;
			_extraFields.Add( "[State] uint SgNetRelevant[8];" );   // bit s: client slot s gets this instance (net_module.c)
			if ( _netRadius > 0 ) UseInclude( "sgpu_net_ui.glsl" );
		}
		if ( _netFields.Count > 0 || _relevanceMask ) UseInclude( "sgpu_net.glsl" );
	}

	void NetWrapper( LineWriter w )
	{
		var owner = Fields.FirstOrDefault( f => f.Attrs.Contains( "Owner" ) );
		// the generated RPCs: FromOwner (owner -> host, unreliable, newest wins) and Reliable (host -> others, in order)
		foreach ( var (f, fo, rel) in _netFields )
		{
			var t = f.ValueType ?? f.GlslType;
			if ( fo )
			{
				w.Write( Item( "SgOwn_" + f.Name ) );
				w.Write( new GLine( "", 0, 0, $"[Rpc(Host, Unreliable)] void SgOwn_{f.Name}({t} v) {{ {f.Name} = v; }}" ) );
			}
			if ( rel )
			{
				w.Write( Item( "SgRel_" + f.Name ) );
				w.Write( new GLine( "", 0, 0, $"[Rpc(Others)] void SgRel_{f.Name}({t} v) {{ {f.Name} = v; SgPrev_{f.Name} = v; }}" ) );
			}
		}
		w.Write( Item( "OnFixedUpdate" ) );
		w.Write( new GLine( "", 0, 0, "void OnFixedUpdate()" ) );
		w.Write( new GLine( null, 0, 0, "{" ) );
		if ( _playerEvents.Count > 0 )
		{
			w.Write( new GLine( "", 0, 1, "for (int s = 0; s < sgNetMaxPlayers(); s++)" ) );
			w.Write( new GLine( "", 0, 1, "{" ) );
			w.Write( new GLine( "", 0, 2, "uint f = sgNetSlotFlags(s);" ) );
			if ( _playerEvents.Contains( "OnPlayerJoined" ) ) w.Write( new GLine( "", 0, 2, "if ((f & 4u) != 0u) OnPlayerJoined(s);" ) );
			if ( _playerEvents.Contains( "OnPlayerLeft" ) ) w.Write( new GLine( "", 0, 2, "if ((f & 8u) != 0u) OnPlayerLeft(s);" ) );
			w.Write( new GLine( "", 0, 1, "}" ) );
		}
		if ( _userFixed ) w.Write( new GLine( "", 0, 1, "OnFixedUpdate_sgUser();" ) );
		foreach ( var (f, fo, rel) in _netFields )
		{
			// the owner's machine reports its value to the host about 20 times a second
			if ( fo ) w.Write( new GLine( "", 0, 1, $"if (iNetRole == 2 && int({owner.Name}) == iPlayer && (iTick % 3) == 0) {Name}_Send_SgOwn_{f.Name}(EntityId, {f.Name});" ) );
			// the host sends every change, in order
			if ( rel ) w.Write( new GLine( "", 0, 1, $"if (iNetRole == 1 && {f.Name} != SgPrev_{f.Name}) {{ SgPrev_{f.Name} = {f.Name}; {Name}_Send_SgRel_{f.Name}(EntityId, {f.Name}); }}" ) );
		}
		if ( _relevanceMask )
		{
			// host: which clients get this instance in their snapshots (its owner always does)
			w.Write( new GLine( "", 0, 1, "if (iNetRole == 1)" ) );
			w.Write( new GLine( "", 0, 1, "{" ) );
			w.Write( new GLine( "", 0, 2, "for (int k = 0; k < 8; k++) SgNetRelevant[k] = 0u;" ) );
			w.Write( new GLine( "", 0, 2, "for (int s = 0; s < min(sgNetMaxPlayers(), 256); s++)" ) );
			w.Write( new GLine( "", 0, 2, "{" ) );
			w.Write( new GLine( "", 0, 3, "bool r = true;" ) );
			if ( _netRadius > 0 ) w.Write( new GLine( "", 0, 3, $"vec3 sg_v; if (sgNetViewerOf(s, sg_v)) r = distance(sgEntityPosition(EntityId), sg_v) <= {Num2( _netRadius )};" ) );
			if ( _relevance is not null ) w.Write( new GLine( "", 0, 3, $"r = r && {_relevance.Name}(s);" ) );
			if ( owner is not null ) w.Write( new GLine( "", 0, 3, $"if (int({owner.Name}) == s) r = true;" ) );
			w.Write( new GLine( "", 0, 3, "if (r) SgNetRelevant[s >> 5] |= 1u << uint(s & 31);" ) );
			w.Write( new GLine( "", 0, 2, "}" ) );
			w.Write( new GLine( "", 0, 1, "}" ) );
		}
		w.Write( new GLine( null, 0, 0, "}" ) );
	}

	void CollectFields()
	{
		foreach ( var c in Chain() )
		{
			foreach ( var m in c.GetMembers() )
			{
				if ( m.IsStatic || m.IsImplicitlyDeclared ) continue;
				ITypeSymbol type;
				ExpressionSyntax init = null;
				if ( m is IFieldSymbol fs )
				{
					if ( fs.IsConst || fs.AssociatedSymbol is not null ) continue;
					type = fs.Type;
					var decl = fs.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() as VariableDeclaratorSyntax;
					init = decl?.Initializer?.Value;
				}
				else if ( m is IPropertySymbol ps )
				{
					if ( !IsAutoProperty( ps ) ) continue;
					type = ps.Type;
					var decl = ps.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() as PropertyDeclarationSyntax;
					init = decl?.Initializer?.Value;
				}
				else continue;

				var loc = m.Locations.FirstOrDefault();
				if ( FieldByName.TryGetValue( m.Name, out var dup ) )
				{
					Error( loc, $"'{m.Name}' is already a field of {Name} (declared in a base class): fields can't be hidden" );
					continue;
				}
				var f = new FieldInfo { Name = m.Name, Symbol = m, Location = loc };
				f.Kind = m.Has( "Buffer" ) ? FieldKind.Buffer : m.Has( "Shared" ) ? FieldKind.Shared
					: m.Has( "Property" ) ? FieldKind.Property : (m.Has( "State" ) || m.Has( "Sync" ) || m.Has( "Cpu" )) ? FieldKind.State : FieldKind.Local;
				if ( f.Kind is FieldKind.Buffer or FieldKind.Shared && (m.Has( "Property" ) || m.Has( "State" ) || m.Has( "Sync" ) || m.Has( "Local" ) || (m.Has( "Buffer" ) && m.Has( "Shared" ))) )
				{
					Error( loc, $"[{f.Kind}] field '{m.Name}' can't also be [Property], [State], [Local] or [{(f.Kind == FieldKind.Buffer ? "Shared" : "Buffer")}]" );
					continue;
				}
				if ( !FieldTypeOf( type, f, loc ) ) continue;
				if ( f.Kind == FieldKind.Buffer && f.ArrayLength == 0 ) { Error( loc, $"[Buffer] field '{m.Name}' must be an array: [Buffer( n )] public float[] {m.Name};" ); continue; }
				if ( f.Kind is FieldKind.Buffer or FieldKind.Shared && f.GlslType is "bool" or "Texture" or "DataTexture" )
				{
					Error( loc, $"a [{f.Kind}] field can't hold {f.GlslType} (use int/uint for flags)" );
					continue;
				}
				if ( Symbols.Reserved.Contains( f.Name ) && f.Name != "Body" ) Warning( loc, $"field name '{f.Name}' is a GLSL/engine name; it may clash in the generated GLSL" );
				FieldAttributes( m, f, type );
				if ( init is not null ) f.Default = DefaultValue( init, f );
				if ( f.Kind is FieldKind.Buffer or FieldKind.Shared && f.Default is not null )
					Error( loc, $"a [{f.Kind}] field starts zeroed: no initial values (initialise it from a kernel or OnStart)" );
				Fields.Add( f );
				FieldByName[f.Name] = f;
			}
		}
		if ( Fields.Count > MaxFields )
		{
			// the runtime's per-type limit (src/components/comp.h COMP_MAX_FIELDS): say it here, with the base classes' share
			var parts = Fields.GroupBy( f => f.Symbol.ContainingType, SymbolEqualityComparer.Default )
				.Select( g => $"{g.Key.Name} {g.Count()} ({string.Join( ", ", g.Select( f => f.Name ) )})" );
			Error( Type.Locations.FirstOrDefault( l => l.IsInSource ),
				$"{Name} has {Fields.Count} fields, more than the {MaxFields} a component type can hold (inherited ones count): {string.Join( "; ", parts )}. Pack related values into arrays" );
		}
	}

	/// <summary>Fields per component type, base classes' included (the runtime's COMP_MAX_FIELDS).</summary>
	public const int MaxFields = 512;

	void Warning( Location loc, string message ) => T.Warning( loc, message );

	public static bool IsAutoProperty( IPropertySymbol p )
	{
		if ( p.IsIndexer || p.IsAbstract ) return false;
		var decl = p.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() as PropertyDeclarationSyntax;
		if ( decl is null || decl.ExpressionBody is not null || decl.AccessorList is null ) return false;
		return decl.AccessorList.Accessors.All( a => a.Body is null && a.ExpressionBody is null );
	}

	/// <summary>The component-format type of a field (float, vec3, Entity, Texture...).</summary>
	bool FieldTypeOf( ITypeSymbol type, FieldInfo f, Location loc )
	{
		if ( type is IArrayTypeSymbol arr )
		{
			var size = f.Symbol.Attr( "Size" );
			// [Buffer( n )] / [Shared( n )] carry the length themselves
			var own = f.Kind is FieldKind.Buffer or FieldKind.Shared ? f.Symbol.Attr( f.Kind.ToString() ) : null;
			if ( own is not null && own.ConstructorArguments.Length > 0 ) size = own;
			var len = size is not null ? Convert.ToInt32( size.ConstructorArguments[0].Value, CultureInfo.InvariantCulture ) : ArrayLengthOfInit( f.Symbol );
			if ( len <= 0 ) { Error( loc, $"array field '{f.Name}' needs a fixed length: [Size( n )] or '= new {arr.ElementType.Name}[n]'" ); return false; }
			f.ArrayLength = len;
			type = arr.ElementType;
		}
		var g = FieldGlsl( type );
		if ( g is null )
		{
			Error( loc, $"'{type.ToDisplayString()}' can't be a component field type (use float, int, uint, bool, Vector2/3/4, Color, Rotation, Angles, a GameObject or component reference, Texture, DataTexture, or a fixed array of those)" );
			return false;
		}
		f.GlslType = g;
		f.ValueType = g == "Entity" ? "uint" : g is "Texture" or "DataTexture" ? "sampler2D" : g;
		if ( g is "Texture" or "DataTexture" )
		{
			if ( f.Kind != FieldKind.Property ) { Error( loc, $"{g} fields must be [Property]" ); return false; }
			if ( f.ArrayLength > 0 ) { Error( loc, $"{g} fields can't be arrays" ); return false; }
		}
		return true;
	}

	public string FieldGlsl( ITypeSymbol type )
	{
		if ( type.TypeKind == TypeKind.Enum ) return "int";
		switch ( type.SpecialType )
		{
			case SpecialType.System_Single: return "float";
			case SpecialType.System_Int32: return "int";
			case SpecialType.System_UInt32: return "uint";
			case SpecialType.System_Boolean: return "bool";
		}
		if ( type.IsComponentRef() || type.IsEntityStruct() ) return "Entity";
		var name = type.ToDisplayString();
		return name switch
		{
			"Sandbox.Vector2" => "vec2",
			"Sandbox.Vector3" => "vec3",
			"Sandbox.Vector4" => "vec4",
			"Sandbox.Color" => "vec4",
			"Sandbox.Rotation" => "vec4",
			"Sandbox.Angles" => "vec3",
			"Sandbox.Vector2Int" => "ivec2",
			"Sandbox.Vector3Int" => "ivec3",
			"Sandbox.Texture" => "Texture",
			"Sandbox.DataTexture" => "DataTexture",
			_ => null,
		};
	}

	int ArrayLengthOfInit( ISymbol s )
	{
		var node = s.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
		var init = node switch { PropertyDeclarationSyntax p => p.Initializer?.Value, VariableDeclaratorSyntax v => v.Initializer?.Value, _ => null };
		if ( init is null ) return 0;
		var op = InitializerValue( init );
		while ( op is IConversionOperation c ) op = c.Operand;
		if ( op is IArrayCreationOperation ac && ac.DimensionSizes.Length == 1 && ac.DimensionSizes[0].ConstantValue.HasValue )
			return Convert.ToInt32( ac.DimensionSizes[0].ConstantValue.Value, CultureInfo.InvariantCulture );
		return 0;
	}

	/// <summary>[Size( Seats * Things )]: the factors, so that a stored game finds its rows again when one of them has grown (comp_module.c save_rows).</summary>
	string ShapeOf( FieldInfo f )
	{
		if ( f.ArrayLength <= 0 || f.Symbol.Attr( "Size" )?.ApplicationSyntaxReference?.GetSyntax() is not AttributeSyntax a ) return null;
		var e = a.ArgumentList?.Arguments.FirstOrDefault()?.Expression;
		if ( e is null ) return null;
		var model = T.Model( e.SyntaxTree );
		var parts = new List<long>();
		bool Split( ExpressionSyntax x )
		{
			while ( x is ParenthesizedExpressionSyntax p ) x = p.Expression;
			if ( x is BinaryExpressionSyntax b && b.IsKind( SyntaxKind.MultiplyExpression ) ) return Split( b.Left ) && Split( b.Right );
			var v = model.GetConstantValue( x );
			if ( !v.HasValue || v.Value is not int n || n <= 0 ) return false;
			parts.Add( n );
			return true;
		}
		if ( !Split( e ) || parts.Count < 2 || parts.Count > 4 || parts.Aggregate( 1L, ( x, y ) => x * y ) != f.ArrayLength ) return null;
		return $"Shape({string.Join( ", ", parts )})";
	}

	void FieldAttributes( ISymbol m, FieldInfo f, ITypeSymbol type )
	{
		f.Attrs.Add( f.Kind.ToString() );
		if ( f.Kind == FieldKind.State && ShapeOf( f ) is string shape ) f.Attrs.Add( shape );
		foreach ( var a in m.GetAttributes() )
		{
			var n = a.AttributeClass?.Name ?? "";
			if ( n.EndsWith( "Attribute" ) ) n = n[..^9];
			string Num( int i ) => i < a.ConstructorArguments.Length ? Symbols.FloatLiteral( Convert.ToSingle( a.ConstructorArguments[i].Value, CultureInfo.InvariantCulture ) ).Replace( ".0e", "e" ) : "0";
			string Str( int i ) => Translator.Quote( a.StringArg( i ) );
			switch ( n )
			{
				case "Property": case "State": case "Local": case "Size": case "Buffer": case "Shared": break;
				case "Sync":
					{
						// [Sync( SyncFlags.Interpolate | SyncFlags.FromOwner, Rate = 10 )]: per-field replication (comp_parse.c)
						int flags = a.ConstructorArguments.Length > 0 && a.ConstructorArguments[0].Value is int fv ? fv : 0;
						if ( (flags & 1) != 0 ) f.Attrs.Add( "Interpolate" );
						if ( (flags & 2) != 0 ) f.Attrs.Add( "FromOwner" );
						if ( (flags & 8) != 0 ) f.Attrs.Add( "Reliable" );
						if ( a.Named( "Rate" ) is object rate && Convert.ToSingle( rate, CultureInfo.InvariantCulture ) > 0 ) f.Attrs.Add( $"SyncRate({Num2( rate )})" );
						if ( (flags & 1) != 0 && f.GlslType is not ("float" or "vec2" or "vec3" or "vec4") )
							Warning( m.Locations.FirstOrDefault(), $"[Sync( SyncFlags.Interpolate )] on '{m.Name}': only float / vector fields are blended (a rotation is a Vector4 / Rotation field); this one is shown as the newest value" );
						break;
					}
				case "NetHash":
					if ( f.GlslType is not ("uint" or "int") || f.ArrayLength > 0 || f.Kind != FieldKind.State )
						Error( m.Locations.FirstOrDefault(), $"[NetHash] marks a uint [State] field (the type's own state hash): '{m.Name}' is {f.GlslType}" );
					else f.Attrs.Add( "NetHash" );
					break;
				case "Owner": f.Attrs.Add( "Owner" ); break;
				case "Cpu": f.Attrs.Add( "Cpu" ); break;   // a MixedComponent's field the CPU owns (the GPU reads it)
				case "Predicted":
					var tol = a.Named( "Tolerance" );
					f.Attrs.Add( tol is null ? "Predicted" : $"Predicted(Tolerance = {Num2( tol )})" );
					break;
				case "Range": f.Attrs.Add( $"Range({Num( 0 )}, {Num( 1 )})" ); break;
				case "Step": f.Attrs.Add( $"Step({Num( 0 )})" ); break;
				case "Title": f.Attrs.Add( $"Title({Str( 0 )})" ); break;
				case "Group": f.Attrs.Add( $"Group({Str( 0 )})" ); break;
				case "Description": f.Attrs.Add( $"Description({Str( 0 )})" ); break;
				case "Hide": f.Attrs.Add( "Hide" ); break;
				case "Wrap": f.Attrs.Add( $"Wrap({Str( 0 )})" ); break;
				case "Filter": f.Attrs.Add( $"Filter({Str( 0 )})" ); break;
				case "ColorPicker": f.Attrs.Add( "Color" ); break;
				default:
					Warning( m.Locations.FirstOrDefault(), $"attribute [{n}] has no meaning on a GPU component field (ignored)" );
					break;
			}
		}
		if ( type.ToDisplayString() == "Sandbox.Color" && !f.Attrs.Contains( "Color" ) ) f.Attrs.Add( "Color" );
		// an enum field: its members for the inspector's drop-down (schema "options"), in chunks the runtime's attribute
		// arguments hold (comp_parse.c: 160 characters each)
		if ( type.TypeKind == TypeKind.Enum )
		{
			var chunk = new StringBuilder();
			foreach ( var e in type.GetMembers().OfType<IFieldSymbol>().Where( x => x.HasConstantValue ) )
			{
				var item = $"{e.Name}={Convert.ToInt64( e.ConstantValue, CultureInfo.InvariantCulture )}";
				if ( chunk.Length > 0 && chunk.Length + 1 + item.Length > 150 ) { f.Attrs.Add( $"Options({Translator.Quote( chunk.ToString() )})" ); chunk.Clear(); }
				if ( chunk.Length > 0 ) chunk.Append( ';' );
				chunk.Append( item );
			}
			if ( chunk.Length > 0 ) f.Attrs.Add( $"Options({Translator.Quote( chunk.ToString() )})" );
		}
		if ( !m.Has( "Description" ) && Translator.DocSummary( m ) is string doc ) f.Attrs.Add( $"Description({Translator.Quote( doc )})" );
	}

	static string Num2( object v ) => Symbols.FloatLiteral( Convert.ToSingle( v, CultureInfo.InvariantCulture ) );

	string DefaultValue( ExpressionSyntax init, FieldInfo f )
	{
		var op = InitializerValue( init );
		if ( f.GlslType is "Texture" or "DataTexture" )
		{
			var o = op;
			while ( o is IConversionOperation c ) o = c.Operand;
			if ( o?.ConstantValue.Value is string path ) return Translator.Quote( path );
			Error( init.GetLocation(), $"the default of a {f.GlslType} property is a path string literal" );
			return null;
		}
		if ( f.ArrayLength > 0 )
		{
			var o = op;
			while ( o is IConversionOperation c ) o = c.Operand;
			if ( o is IArrayCreationOperation ac && ac.Initializer is null ) return null;   // zeros
		}
		var e = new FuncEmitter( this, null );
		var text = e.ConstantExpression( op );
		return text;
	}

	string FieldDecl( FieldInfo f )
	{
		var sb = new StringBuilder();
		sb.Append( '[' ).Append( string.Join( ", ", f.Attrs ) ).Append( "] " ).Append( f.GlslType ).Append( ' ' ).Append( f.Name );
		if ( f.ArrayLength > 0 ) sb.Append( '[' ).Append( f.ArrayLength ).Append( ']' );
		if ( f.Default is not null ) sb.Append( " = " ).Append( f.Default );
		sb.Append( ';' );
		return sb.ToString();
	}

	// ------------------------------------------------------------------ roots

	void Roots()
	{
		var baseType = Chain()[0].BaseType;   // GpuComponent (the virtuals are its, also under CpuComponent)
		while ( baseType.ToDisplayString() != Symbols.GpuComponent && baseType.BaseType is not null ) baseType = baseType.BaseType;
		// OnPlayerJoined / OnPlayerLeft( int slot ): dispatched at the start of OnFixedUpdate from the tick's slot flags
		// (joins and leaves are tick-stamped in the input stream, so they replay in a re-simulation like everything else)
		foreach ( var name in new[] { "OnPlayerJoined", "OnPlayerLeft" } )
		{
			var virt = baseType.GetMembers( name ).OfType<IMethodSymbol>().FirstOrDefault();
			var impl = virt is null ? null : Symbols.Implementation( Type, virt );
			if ( impl is null || !impl.InSource() ) continue;
			if ( Type.IsCpuComponent() ) { Error( impl.Locations.FirstOrDefault(), $"{name} runs on the GPU: a CpuComponent can't have it yet (use a GpuComponent or a MixedComponent)" ); continue; }
			Request( new FuncKey( impl, FuncMode.Self, null ), forcedName: name );
			_playerEvents.Add( name );
		}
		if ( _relevance is not null ) Request( new FuncKey( _relevance, FuncMode.Self, null ), forcedName: _relevance.Name );
		foreach ( var name in Lifecycle )
		{
			var virt = baseType.GetMembers( name ).OfType<IMethodSymbol>().FirstOrDefault();
			var impl = virt is null ? null : Symbols.Implementation( Type, virt );
			if ( impl is null || !impl.InSource() ) continue;
			if ( name == "OnFixedUpdate" && NeedsFixedWrapper ) { _userFixed = true; Request( new FuncKey( impl, FuncMode.Self, null ), forcedName: "OnFixedUpdate_sgUser" ); continue; }
			Request( new FuncKey( impl, FuncMode.Self, null ), forcedName: name );
		}

		// a MixedComponent's CPU side: its virtuals are MixedComponent's own
		if ( Type.IsMixedComponent() )
		{
			var mixed = Chain()[0].BaseType;
			while ( mixed.ToDisplayString() != Symbols.MixedComponent && mixed.BaseType is not null ) mixed = mixed.BaseType;
			foreach ( var name in new[] { "OnCpuStart", "OnCpuFixedUpdate", "OnCpuUpdate" } )
			{
				var virt = mixed.GetMembers( name ).OfType<IMethodSymbol>().FirstOrDefault();
				var impl = virt is null ? null : Symbols.Implementation( Type, virt );
				if ( impl is null || !impl.InSource() ) continue;
				Request( new FuncKey( impl, FuncMode.Self, null ), forcedName: name ).CpuRoot = true;
			}
		}

		foreach ( var name in new[] { "OnCollisionStart", "OnCollisionStop" } )
		{
			var virt = baseType.GetMembers( name ).OfType<IMethodSymbol>().FirstOrDefault();
			var impl = virt is null ? null : Symbols.Implementation( Type, virt );
			if ( impl is not null && impl.InSource() ) Request( new FuncKey( impl, FuncMode.Self, null ), forcedName: name );
		}

		var up = baseType.GetMembers( "OnUpAt" ).OfType<IMethodSymbol>().FirstOrDefault();
		var upImpl = up is null ? null : Symbols.Implementation( Type, up );
		if ( upImpl is not null && upImpl.InSource() ) Request( new FuncKey( upImpl, FuncMode.Self, null ), forcedName: "OnUpAt" );

		// OnPhysicsBody( StepBody body ) and its cull box, ShouldDraw(): by name (GLSL detects them the same way)
		foreach ( var name in new[] { "OnPhysicsBody", "PhysicsBodyBounds", "ShouldDraw", "Animate" } )
		{
			var virt = baseType.GetMembers( name ).OfType<IMethodSymbol>().FirstOrDefault();
			var impl = virt is null ? null : Symbols.Implementation( Type, virt );
			if ( impl is not null && impl.InSource() ) Request( new FuncKey( impl, FuncMode.Self, null ), forcedName: name );
		}

		// TraceBounds( [int part,] out mins, out maxs ): the traced draws' screen culling box(es); both overloads keep the
		// name (GLSL overloads them; the engine detects the form by its parameters)
		foreach ( var virt in baseType.GetMembers( "TraceBounds" ).OfType<IMethodSymbol>() )
		{
			var impl = Symbols.Implementation( Type, virt );
			if ( impl is not null && impl.InSource() ) Request( new FuncKey( impl, FuncMode.Self, null ), forcedName: "TraceBounds" );
		}

		var particle = baseType.GetMembers( "OnParticle" ).OfType<IMethodSymbol>().FirstOrDefault();
		var particleImpl = particle is null ? null : Symbols.Implementation( Type, particle );
		if ( particleImpl is not null && particleImpl.InSource() ) Request( new FuncKey( particleImpl, FuncMode.Self, null ), forcedName: "OnParticle" );

		var audio = baseType.GetMembers( "OnAudio" ).OfType<IMethodSymbol>().FirstOrDefault();
		var audioImpl = audio is null ? null : Symbols.Implementation( Type, audio );
		if ( audioImpl is not null && audioImpl.InSource() ) Request( new FuncKey( audioImpl, FuncMode.Self, null ), forcedName: "OnAudio" );

		var render = baseType.GetMembers( "OnRenderPixel" ).OfType<IMethodSymbol>().FirstOrDefault();
		var renderImpl = render is null ? null : Symbols.Implementation( Type, render );
		if ( renderImpl is not null && renderImpl.InSource() )
			_traced.Add( ("OnRenderPixel", Request( new FuncKey( renderImpl, FuncMode.Self, null ), forcedName: "RenderPixel_" )) );

		// [Draw], [Message], [Rpc] methods of the chain (the most derived implementation of each)
		var seen = new HashSet<string>();
		foreach ( var c in Chain().AsEnumerable().Reverse() )
		{
			foreach ( var m in c.GetMembers().OfType<IMethodSymbol>() )
			{
				if ( m.MethodKind != MethodKind.Ordinary || !m.InSource() ) continue;
				var impl = Symbols.Implementation( Type, m );
				if ( impl is null || !SymbolEqualityComparer.Default.Equals( impl, m ) ) continue;
				var draw = m.Attr( "Draw" ) ?? Inherited( m, "Draw" );
				var message = m.Attr( "Message" ) ?? Inherited( m, "Message" );
				var rpc = m.Attr( "Rpc" ) ?? Inherited( m, "Rpc" );
				var kernel = m.Attr( "Kernel" ) ?? Inherited( m, "Kernel" );
				if ( kernel is not null && seen.Add( m.Name ) ) KernelRoot( m, kernel );
				else if ( draw is not null && seen.Add( m.Name ) ) DrawRoot( m, draw );
				else if ( (message is not null || rpc is not null) && seen.Add( m.Name ) ) MessageRoot( m, message, rpc );
			}
		}
	}

	static AttributeData Inherited( IMethodSymbol m, string name )
	{
		for ( var o = m.OverriddenMethod; o is not null; o = o.OverriddenMethod )
			if ( o.Attr( name ) is AttributeData a ) return a;
		return null;
	}

	void DrawRoot( IMethodSymbol m, AttributeData draw )
	{
		var loc = m.Locations.FirstOrDefault();
		var p0 = m.Parameters.FirstOrDefault()?.Type.ToDisplayString();
		var target = draw.StringArg();
		if ( target is not null && !FieldByName.TryGetValue( target, out var tf ) )
		{
			Error( loc, $"[Draw( \"{target}\" )]: {Name} has no field '{target}' (name a ModelRenderer/SkinnedModelRenderer/GameObject property)" );
			return;
		}
		if ( target is not null && FieldByName[target].GlslType != "Entity" ) { Error( loc, $"[Draw( {target} )]: '{target}' isn't a GameObject/renderer reference" ); return; }
		bool twoSided = draw.Named( "TwoSided" ) is true;
		/* Trace: the mesh's place in the scene's ray scene (Scene.Trace): true = its vertex hook's deformed geometry,
		   false = left out; unset = left out when a vertex hook deforms it, else the mesh as authored */
		object traceArg = draw.Named( "Trace" );
		bool deferred = draw.Named( "Deferred" ) is true;
		var drawArgs = new List<string>();
		if ( target is not null ) drawArgs.Add( target );
		if ( twoSided ) drawArgs.Add( "TwoSided" );
		if ( traceArg is bool traceOn ) drawArgs.Add( traceOn ? "Trace" : "Trace = false" );
		if ( deferred ) drawArgs.Add( "Deferred" );
		if ( deferred && p0 != "Sandbox.Gpu.Surface" ) Error( loc, "Deferred applies to mesh pixel [Draw] methods (in Surface)" );
		string meshPrefix = drawArgs.Count == 0 ? "[Draw] " : $"[Draw({string.Join( ", ", drawArgs )})] ";
		if ( twoSided && p0 is not ("Sandbox.Gpu.Vertex" or "Sandbox.Gpu.SkinnedVertex" or "Sandbox.Gpu.Surface" or "Sandbox.Gpu.GeometryBounds") )
			Error( loc, "TwoSided applies to mesh [Draw] methods (in Vertex / in Surface / in GeometryBounds)" );
		switch ( p0 )
		{
			case "Sandbox.Gpu.GeometryBounds":
				if ( m.ReturnType.ToDisplayString() != "Sandbox.Gpu.GeometryBounds" || m.Parameters.Length != 1 || m.Parameters[0].RefKind != RefKind.In ) { Error( loc, "a geometry bounds [Draw] method is 'GeometryBounds Name( in GeometryBounds bounds )'" ); return; }
				Request( new FuncKey( m, FuncMode.Self, null ), forcedName: m.Name, prefix: meshPrefix );
				return;
			case "Sandbox.Gpu.Ray":
				if ( m.Parameters.Length != 3 || m.ReturnType.SpecialType != SpecialType.System_Boolean || m.Parameters[1].RefKind != RefKind.Ref || m.Parameters[2].RefKind != RefKind.Ref
					|| m.Parameters[1].Type.SpecialType != SpecialType.System_Single || m.Parameters[2].Type.ToDisplayString() != "Sandbox.Vector3" )
				{
					Error( loc, "a traced [Draw] method is 'bool Name( in Ray ray, ref float hitT, ref Vector3 color )'" );
					return;
				}
				if ( target is not null ) Error( loc, "a traced [Draw] method draws the component itself: no target" );
				_traced.Add( (m.Name, Request( new FuncKey( m, FuncMode.Self, null ), forcedName: Symbols.Safe( m.Name ) + "_" )) );
				return;
			case "Sandbox.Gpu.Vertex":
			case "Sandbox.Gpu.SkinnedVertex":
				if ( m.ReturnType.ToDisplayString() != "Sandbox.Gpu.VertexOutput" || m.Parameters.Length != 1 ) { Error( loc, "a vertex [Draw] method is 'VertexOutput Name( in Vertex v )' (or in SkinnedVertex)" ); return; }
				Request( new FuncKey( m, FuncMode.Self, null ), forcedName: m.Name, prefix: meshPrefix );
				return;
			case "Sandbox.Gpu.Surface":
				if ( m.ReturnType.ToDisplayString() is not ("Sandbox.Color" or "Sandbox.Vector3" or "Sandbox.Vector4") || m.Parameters.Length != 1 ) { Error( loc, "a pixel [Draw] method is 'Color Name( in Surface s )'" ); return; }
				Request( new FuncKey( m, FuncMode.Self, null ), forcedName: m.Name, prefix: meshPrefix );
				return;
			case "Sandbox.Gpu.ScreenPixel":
				if ( m.ReturnType.ToDisplayString() is not ("Sandbox.Color" or "Sandbox.Vector4") || m.Parameters.Length != 1 ) { Error( loc, "a screen [Draw] method is 'Color Name( in ScreenPixel px )'" ); return; }
				if ( target is not null ) Error( loc, "a screen [Draw] method has no target: use [Draw( After = Stage.Lighting )]" );
				Request( new FuncKey( m, FuncMode.Self, null ), forcedName: m.Name, prefix: "[Draw(AfterLighting)] " );
				return;
			default:
				Error( loc, "a [Draw] method takes 'in Ray' (+ ref float hitT, ref Vector3 color), 'in Vertex'/'in SkinnedVertex', 'in GeometryBounds', 'in Surface' or 'in ScreenPixel'" );
				return;
		}
	}

	/// <summary>Sandbox.Gpu.KernelStage's members by value.</summary>
	static readonly string[] KernelStages = { "Tick", "AfterPhysics", "Frame", "AfterOpaque" };

	/// <summary>[Kernel( Threads = n, Local = 64, Stage = ..., Count = nameof( Field ) )] void M( uint id )</summary>
	void KernelRoot( IMethodSymbol m, AttributeData k )
	{
		var loc = m.Locations.FirstOrDefault();
		if ( !m.ReturnsVoid ) { Error( loc, $"[Kernel] method '{m.Name}' must return void" ); return; }
		if ( m.Parameters.Length > 1 || (m.Parameters.Length == 1 && (m.Parameters[0].RefKind != RefKind.None
			|| m.Parameters[0].Type.SpecialType is not (SpecialType.System_UInt32 or SpecialType.System_Int32))) )
		{
			Error( loc, $"[Kernel] method '{m.Name}' takes no parameter or one 'uint id' (the thread index, 0..Threads-1)" );
			return;
		}
		if ( m.IsStatic ) { Error( loc, "a [Kernel] method is an instance method (it runs on this component's instances)" ); return; }
		var threads = k.ConstructorArguments.Length > 0 ? Convert.ToInt64( k.ConstructorArguments[0].Value, CultureInfo.InvariantCulture ) : 0;
		if ( k.Named( "Threads" ) is object t ) threads = Convert.ToInt64( t, CultureInfo.InvariantCulture );
		long local = k.Named( "Local" ) is object l ? Convert.ToInt64( l, CultureInfo.InvariantCulture ) : 64;
		var stage = k.Named( "Stage" ) is object s ? KernelStages[Convert.ToInt32( s, CultureInfo.InvariantCulture )] : "Tick";
		/* AfterOpaque kernels without Threads run one thread per pixel of the view (id = y * width + x) */
		bool perPixel = stage == "AfterOpaque" && threads == 0;
		if ( threads <= 0 && !perPixel ) { Error( loc, $"[Kernel] '{m.Name}' needs Threads = n (threads per instance)" ); return; }
		if ( local <= 0 || local > 1024 || (local & (local - 1)) != 0 ) { Error( loc, $"[Kernel] '{m.Name}': Local must be a power of two up to 1024" ); return; }
		if ( (threads + local - 1) / local > 65535 ) { Error( loc, $"[Kernel] '{m.Name}': {threads} threads in workgroups of {local} is more than 65535 workgroups (raise Local)" ); return; }
		var count = k.Named( "Count" ) as string;
		if ( count is not null )
		{
			if ( !FieldByName.TryGetValue( count, out var cf ) || cf.ArrayLength > 0 || cf.GlslType is not ("int" or "uint") || cf.Kind is FieldKind.Buffer or FieldKind.Shared )
			{
				Error( loc, $"[Kernel( Count = \"{count}\" )]: '{count}' must be an int or uint field of {Name} (Count = nameof( Field ))" );
				return;
			}
		}
		var prefix = $"[Kernel(Threads = {threads}, Local = {local}, Stage = {stage}{(count is null ? "" : $", Count = {count}")})] ";
		var f = Request( new FuncKey( m, FuncMode.Self, null ), forcedName: m.Name, prefix: prefix );
		f.IsKernel = true;
	}

	/// <summary>
	/// Functions reached only from [Kernel] methods go under #ifdef SGPU_COMPUTE; [Shared] fields and Kernel.* are
	/// errors in code that something else (a lifecycle method, a draw...) reaches.
	/// </summary>
	void MarkComputeOnly()
	{
		var byKey = _funcs.Values.ToDictionary( f => f.Key );
		var other = new HashSet<Func>();
		var stack = new Stack<Func>();
		foreach ( var f in _funcs.Values ) if ( !f.IsKernel && IsRoot( f ) ) stack.Push( f );
		while ( stack.Count > 0 )
		{
			var f = stack.Pop();
			if ( !other.Add( f ) ) continue;
			foreach ( var c in f.Calls ) if ( byKey.TryGetValue( c, out var cf ) ) stack.Push( cf );
		}
		foreach ( var f in _funcs.Values )
		{
			if ( f.Raw is not null || !other.Contains( f ) ) continue;
			foreach ( var (where, what) in f.KernelUses )
				Error( where, $"'{what}' is kernel-only: use it in [Kernel] methods (and what only they call), not in '{f.Key.Symbol?.Name ?? f.Name}'" );
		}
		// Graphics programs (mesh, traced and screen draws) compile the type's whole file but only call its draw methods:
		// everything they don't reach goes under #ifdef SGPU_COMPUTE, so gameplay code may use what graphics stages
		// can't compile (atomics on fields, workgroup memory) and the draw programs stay small.
		var graphics = new HashSet<Func>();
		foreach ( var f in _funcs.Values ) if ( f.Root && (f.Header.StartsWith( "[Draw" ) || _traced.Any( t => t.F == f )) ) stack.Push( f );
		while ( stack.Count > 0 )
		{
			var f = stack.Pop();
			if ( !graphics.Add( f ) ) continue;
			foreach ( var c in f.Calls ) if ( byKey.TryGetValue( c, out var cf ) ) stack.Push( cf );
		}
		// the OnAudio program reads fields from a private copy: code it doesn't reach stays out of it too (atomics)
		var audio = new HashSet<Func>();
		foreach ( var f in _funcs.Values ) if ( f.Root && f.Name == "OnAudio" ) stack.Push( f );
		while ( stack.Count > 0 )
		{
			var f = stack.Pop();
			if ( !audio.Add( f ) ) continue;
			foreach ( var c in f.Calls ) if ( byKey.TryGetValue( c, out var cf ) ) stack.Push( cf );
		}
		foreach ( var f in _funcs.Values )
		{
			if ( graphics.Contains( f ) ) continue;
			f.ComputeOnly = true;
			f.NotAudio = !audio.Contains( f );
		}
	}

	/// <summary>
	/// A MixedComponent's two sides: a function only the OnCpu* methods reach goes under #ifdef SGPU_CPU (the C++ build
	/// defines it), one only the GPU's roots reach under #ifndef SGPU_CPU, and one both reach is left for both.
	/// </summary>
	Dictionary<Func, string> Sides()
	{
		var guards = new Dictionary<Func, string>();
		if ( !Type.IsMixedComponent() ) return guards;
		var byKey = _funcs.Values.ToDictionary( f => f.Key );
		HashSet<Func> Reach( Func<Func, bool> root )
		{
			var seen = new HashSet<Func>();
			var stack = new Stack<Func>( _funcs.Values.Where( root ) );
			while ( stack.Count > 0 )
			{
				var f = stack.Pop();
				if ( !seen.Add( f ) ) continue;
				foreach ( var c in f.Calls ) if ( byKey.TryGetValue( c, out var cf ) ) stack.Push( cf );
			}
			return seen;
		}
		var cpu = Reach( f => f.CpuRoot );
		var gpu = Reach( f => f.Root && !f.CpuRoot );
		foreach ( var f in _funcs.Values )
		{
			if ( cpu.Contains( f ) && !gpu.Contains( f ) ) guards[f] = "#ifdef SGPU_CPU";
			else if ( !cpu.Contains( f ) ) guards[f] = "#ifndef SGPU_CPU";
		}
		return guards;
	}

	static string ComputeGuard( Func f ) => f.NotAudio ? "#if defined(SGPU_COMPUTE) && !defined(SG_COMP_AUDIO)" : "#ifdef SGPU_COMPUTE";

	// ------------------------------------------------------------------ invariant memoization

	/// <summary>Text in a function body that makes it unsafe to evaluate once and reuse: writes, sends, atomics, and
	/// implicit-derivative sampling (a cached first call inside divergent control flow would change its meaning).</summary>
	static readonly string[] ImpureTokens = { "sgImageStore", "imageStore", "atomic", "sgMsgPost", "sgRpcSend", "_Send_", "dFdx", "dFdy", "fwidth", "texture(", "discard", "sgDiscard", "debugPrintf" };

	/// <summary>
	/// Functions whose result is the same at every call within one graphics invocation (a pixel, a vertex, a ray of a
	/// traced draw): no parameters, a return value, and nothing in them or anything they call that writes, sends,
	/// discards or takes derivatives. Graphics programs can't change component state, so everything such a function
	/// reads (fields, the scene, time, the camera) is fixed for the whole invocation, and the 35th PlanetSpace.Frame()
	/// in a pixel can return the first one's result.
	/// </summary>
	HashSet<Func> Memoizable()
	{
		var byKey = _funcs.Values.ToDictionary( f => f.Key );
		var impure = new Dictionary<Func, bool>();
		bool Impure( Func f, int depth )
		{
			if ( impure.TryGetValue( f, out var known ) ) return known;
			impure[f] = true;   // cycles (recursion is an error anyway) count as impure
			bool bad = f.Writes.Count > 0 || f.Sends.Count > 0 || f.UiCalls.Count > 0 || f.KernelUses.Count > 0 || depth > 200;
			var lines = f.Raw ?? f.Body.Select( l => l.Text );
			if ( !bad ) foreach ( var l in lines ) if ( ImpureTokens.Any( t => l.Contains( t, StringComparison.Ordinal ) ) ) { bad = true; break; }
			if ( !bad ) foreach ( var c in f.Calls ) if ( byKey.TryGetValue( c, out var cf ) && Impure( cf, depth + 1 ) ) { bad = true; break; }
			impure[f] = bad;
			return bad;
		}
		var set = new HashSet<Func>();
		foreach ( var f in _funcs.Values )
		{
			// generated helpers that evaluate an invariant (Scene.First searches, invariant-argument calls): when pure
			// (compute-only ones too: kernels load them from the frame invariants when they're compute-safe)
			if ( f.Raw is not null && f.InvariantType is not null ) { if ( !Impure( f, 0 ) ) set.Add( f ); continue; }
			if ( f.Root || f.Raw is not null || f.Key.Symbol is not IMethodSymbol m ) continue;
			if ( m.Parameters.Length != 0 || m.ReturnsVoid || m.ReturnType is IArrayTypeSymbol ) continue;
			if ( f.Key.Mode is not (FuncMode.Static or FuncMode.Self) ) continue;
			if ( !f.Header.EndsWith( " " + f.Name + "()", StringComparison.Ordinal ) || f.Header.StartsWith( "void ", StringComparison.Ordinal ) ) continue;
			if ( Impure( f, 0 ) ) continue;
			set.Add( f );
		}
		return set;
	}

	HashSet<Func> _memo = new();
	/// <summary>Frame invariants: word offset and GLSL type of each in the type's frame constants.</summary>
	readonly Dictionary<Func, (int Offset, string Type)> _frame = new();
	/// <summary>Frame invariants that read the view's unrolled flag: two values (flag off, then on) at Offset and Offset + words.</summary>
	readonly Dictionary<Func, int> _frameUnrolled = new();
	/// <summary>Frame invariants that read the frame time: vertex programs keep them per invocation (G-buffer motion vectors
	/// re-run vertex hooks at the previous render's time, comp_codegen.c), every other graphics program loads them.</summary>
	readonly HashSet<Func> _frameTimed = new();
	/// <summary>Frame invariants that compute programs load too: they read no state a kernel can change mid-stage (no
	/// fields of types with kernels, no textures or images); the Prelude runs before every kernel stage.</summary>
	readonly HashSet<Func> _frameCompute = new();

	bool ComputeSafe( Func f, Dictionary<FuncKey, Func> byKey, HashSet<Func> seen )
	{
		if ( !seen.Add( f ) ) return true;
		var lines = f.Raw ?? f.Body.Select( l => l.Text );
		foreach ( var raw in lines )
		{
			// which instances exist and are enabled doesn't change mid-stage (Scene.First searches read only that)
			var l = raw.Replace( "_Get_Enabled(", "_sgEnabled(" ).Replace( "_Get_Entity(", "_sgEntity(" );
			if ( l.Contains( "texture", StringComparison.Ordinal ) || l.Contains( "texel", StringComparison.Ordinal ) || l.Contains( "image", StringComparison.OrdinalIgnoreCase )
				|| l.Contains( "sgTex", StringComparison.Ordinal ) ) return false;
			foreach ( var k in T.KernelTypes )
				if ( l.Contains( k + "_Get_", StringComparison.Ordinal ) || l.Contains( k + "_B_", StringComparison.Ordinal ) || l.Contains( k + "_LBuf", StringComparison.Ordinal )
					|| l.Contains( k + "_Buf", StringComparison.Ordinal ) ) return false;
		}
		foreach ( var c in f.Calls ) if ( byKey.TryGetValue( c, out var cf ) && !ComputeSafe( cf, byKey, seen ) ) return false;
		return true;
	}
	readonly List<GLine> _frameCode = new();
	/// <summary>Words per type in the scene's frame user words (native comp.h COMP_FRAME_USER_WORDS_PER_TYPE).</summary>
	const int MaxFrameWords = 128;
	string FrameBase => "SG_FRAME_BASE_" + Name;

	static string ReturnType( Func f ) => f.InvariantType ?? f.Header[..f.Header.LastIndexOf( ' ' + f.Name + "()", StringComparison.Ordinal )];

	/// <summary>
	/// T f() becomes T f_sgeval() plus, in graphics programs, either a load from the frame constants (computed once per
	/// frame by the Prelude kernel) or a per-invocation cache: the first call evaluates, later calls return the stored
	/// value. Compute programs (which can write the state it reads between calls) call through.
	/// </summary>
	void WriteMemoized( LineWriter w, Func f )
	{
		var eval = f.Name + "_sgeval";
		GlobalNames.Add( eval );
		w.Write( new GLine( f.File, f.Line, 0, $"{ReturnType( f )} {eval}()" ) );
		w.Write( new GLine( null, 0, 0, "{" ) );
		w.Write( f.Body );
		w.Write( new GLine( null, 0, 0, "}" ) );
		WriteInvariantWrapper( w, f, ReturnType( f ) );
	}

	void WriteInvariantWrapper( LineWriter w, Func f, string type )
	{
		var eval = f.Name + "_sgeval";
		void Memo()
		{
			// per instance: one invocation can visit several instances (OnRenderPixel loops over every sphere of a type
			// for its pixel), and a value cached for the first must not answer for the next (tests/gsharp traced)
			w.Write( new GLine( "", 0, 0, $"uint {f.Name}_sgfor = 0xFFFFFFFFu;" ) );
			w.Write( new GLine( "", 0, 0, $"{type} {f.Name}_sgvalue;" ) );
			w.Write( new GLine( "", 0, 0, $"{type} {f.Name}() {{ if ({f.Name}_sgfor != _sgIndex) {{ {f.Name}_sgvalue = {eval}(); {f.Name}_sgfor = _sgIndex; }} return {f.Name}_sgvalue; }}" ) );
		}
		w.Write( new GLine( "", 0, 0, "#ifdef SGPU_COMPUTE" ) );
		if ( _frame.TryGetValue( f, out var cslot ) && _frameCompute.Contains( f ) )
		{
			// kernel programs (which run after their stage's Prelude, SG_LOAD_FRAME_INVARIANTS) load what it computed; lifecycle
			// events, the Prelude itself, audio and everything else evaluate
			w.Write( new GLine( "", 0, 0, $"#if defined(SG_LOAD_FRAME_INVARIANTS) && defined({FrameBase})" ) );
			w.Write( new GLine( "", 0, 0, $"{type} {f.Name}() {{ uint sg_o = {FrameBase} + {cslot.Offset}u; return sgfc_getc_{PackName( type )}(sg_o); }}" ) );
			w.Write( new GLine( "", 0, 0, "#else" ) );
			w.Write( new GLine( "", 0, 0, $"{type} {f.Name}() {{ return {eval}(); }}" ) );
			w.Write( new GLine( "", 0, 0, "#endif" ) );
		}
		else w.Write( new GLine( "", 0, 0, $"{type} {f.Name}() {{ return {eval}(); }}" ) );
		if ( _frame.TryGetValue( f, out var slot ) )
		{
			if ( _frameTimed.Contains( f ) ) { w.Write( new GLine( "", 0, 0, "#elif defined(SG_COMP_MESH_VERTEX)" ) ); Memo(); }
			// render programs with the frame user words read the value from the uniform bank; anything else caches per invocation
			w.Write( new GLine( "", 0, 0, $"#elif defined(SG_FRAME_USER) && defined({FrameBase})" ) );
			// a constant offset: every field is a constant-bank operand (the unrolled views' values sit at the same offsets
			// in the other half of the words, which the scene copies in for those views)
			w.Write( new GLine( "", 0, 0, $"{type} {f.Name}() {{ uint sg_o = {FrameBase} + {slot.Offset}u; return sgfc_get_{PackName( type )}(sg_o); }}" ) );
			w.Write( new GLine( "", 0, 0, "#else" ) );
			Memo();
		}
		else if ( T.Project.MemoizeInvariants ) { w.Write( new GLine( "", 0, 0, "#else" ) ); Memo(); }
		else { w.Write( new GLine( "", 0, 0, "#else" ) ); w.Write( new GLine( "", 0, 0, $"{type} {f.Name}() {{ return {eval}(); }}" ) ); }
		w.Write( new GLine( "", 0, 0, "#endif" ) );
	}

	// ------------------------------------------------------------------ frame invariants (the Prelude kernel)

	/// <summary>GLSL that differs between views, passes or invocations: a function reading it stays per-invocation.</summary>
	static readonly string[] ViewTokens = { "gl_", "sgCameraPos", "sgPixelAngle", "sgOpaqueDistance", "sgViewUnrolled", "sgRayLevel", "sgInView",
		"sgWorldToScreen", "sgWorldDirToScreen", "sgProject", "sgFrontFacing", "sgIsShadowPass", "sgIsDepthPass", "sgSurfaceDx", "sgSurfaceDy", "sgSurfaceUvDx", "sgSurfaceUvDy", "sgBehind", "sgCanContinue",
		"sgShowView", "sgSkyColor", "iResolution", "sgViewDir", "sgViewEnabled", "sgViewFov", "sgViewMark", "sgViewPosition", "sgViewRotation", "sgViewSky", "sgViewDefaults", "sgScene", "sgFrag", "sgPixel", "sgSurface",
		/* the vertex hook clock (G-buffer motion vectors re-run hooks at the previous time) and the render-only helpers that
		   compute programs stub as constants (comp_codegen.c) */
		"iTime", "sgSunDir", "sgSunColor" };

	/// <summary>The view/pass tokens a function (or anything it calls) reads.</summary>
	void ViewInputs( Func f, Dictionary<FuncKey, Func> byKey, HashSet<Func> seen, HashSet<string> found )
	{
		if ( !seen.Add( f ) ) return;
		var lines = f.Raw ?? f.Body.Select( l => l.Text );
		foreach ( var l in lines ) foreach ( var t in ViewTokens ) if ( l.Contains( t, StringComparison.Ordinal ) ) found.Add( t );
		foreach ( var c in f.Calls ) if ( byKey.TryGetValue( c, out var cf ) ) ViewInputs( cf, byKey, seen, found );
	}

	/// <summary>GLSL struct members as written (type, name, array length) from the emitted struct declarations.</summary>
	Dictionary<string, List<(string Type, int Count)>> StructLayouts()
	{
		var map = new Dictionary<string, List<(string, int)>>( StringComparer.Ordinal );
		string current = null;
		var text = new StringBuilder();
		foreach ( var l in _structs )
		{
			var t = l.Text.Trim();
			if ( t.StartsWith( "struct ", StringComparison.Ordinal ) ) { current = t[7..].Trim(); text.Clear(); continue; }
			if ( current is null || t.StartsWith( "#", StringComparison.Ordinal ) || t.StartsWith( "//", StringComparison.Ordinal ) || t == "{" ) continue;
			if ( t == "};" )
			{
				var members = new List<(string, int)>();
				foreach ( var decl in text.ToString().Split( ';' ).Select( x => x.Trim() ).Where( x => x.Length > 0 ) )
				{
					var parts = decl.Split( ' ', StringSplitOptions.RemoveEmptyEntries );
					if ( parts.Length != 2 ) { members = null; break; }
					int count = 1, b = parts[1].IndexOf( '[' );
					if ( b >= 0 && !int.TryParse( parts[1][(b + 1)..^1], out count ) ) { members = null; break; }
					members.Add( (parts[0], count) );
				}
				if ( members is not null ) map[current] = members;
				current = null;
				continue;
			}
			text.Append( t ).Append( ' ' );
		}
		return map;
	}

	static readonly Dictionary<string, (string Scalar, int N)> Vectors = new( StringComparer.Ordinal )
	{
		["float"] = ("float", 1), ["int"] = ("int", 1), ["uint"] = ("uint", 1), ["bool"] = ("bool", 1),
		["vec2"] = ("float", 2), ["vec3"] = ("float", 3), ["vec4"] = ("float", 4),
		["ivec2"] = ("int", 2), ["ivec3"] = ("int", 3), ["ivec4"] = ("int", 4),
		["uvec2"] = ("uint", 2), ["uvec3"] = ("uint", 3), ["uvec4"] = ("uint", 4),
		["bvec2"] = ("bool", 2), ["bvec3"] = ("bool", 3), ["bvec4"] = ("bool", 4),
	};

	static string PackName( string type ) => type;

	int Words( string type, Dictionary<string, List<(string Type, int Count)>> structs, int depth = 0 )
	{
		if ( depth > 16 ) return -1;
		if ( Vectors.TryGetValue( type, out var v ) ) return v.N;
		if ( !structs.TryGetValue( type, out var members ) ) return -1;
		int sum = 0;
		foreach ( var (mt, count) in members ) { int n = Words( mt, structs, depth + 1 ); if ( n < 0 ) return -1; sum += n * count; }
		return sum;
	}

	/// <summary>
	/// Chooses the frame invariants: memoizable static functions (and Scene.First searches) that read nothing view-, pass-
	/// or invocation-specific and whose values pack into words. Adds the hidden [Buffer] field and the pack/unpack code.
	/// </summary>
	void FrameSlots()
	{
		var byKey = _funcs.Values.ToDictionary( f => f.Key );
		var structs = StructLayouts();
		var candidates = _memo.Where( f => f.Key.Mode == FuncMode.Static )
			.Concat( _memo.Where( f => f.Raw is not null ) ).Distinct()
			// hoisted expressions (FuncEmitter.Hoist.cs) take what the calls leave of the window: those in loops, vectors first
			.OrderBy( f => f.HoistMacro is null ? 0 : 4 - f.HoistRank )
			.ThenBy( f => f.Name, StringComparer.Ordinal );
		int words = 0;
		var types = new HashSet<string>( StringComparer.Ordinal );
		foreach ( var f in candidates )
		{
			var inputs = new HashSet<string>( StringComparer.Ordinal );
			ViewInputs( f, byKey, new HashSet<Func>(), inputs );
			// the editor's unrolled view is the only view input a frame invariant may have: both variants are stored
			if ( Environment.GetEnvironmentVariable( "GSC_DEBUG_FRAME" ) == "1" ) Console.Error.WriteLine( $"[frame] {Name}.{f.Name}: {string.Join( ",", inputs )}" );
			bool unrolled = inputs.Remove( "sgViewUnrolled" );
			bool timed = inputs.Remove( "iTime" );
			if ( inputs.Count > 0 ) continue;
			if ( timed ) _frameTimed.Add( f );
			var type = ReturnType( f );
			int n = Words( type, structs );
			int need = n;
			if ( n <= 0 || words + need > MaxFrameWords ) continue;
			_frame[f] = (words, type);
			if ( unrolled ) _frameUnrolled[f] = n;
			if ( ComputeSafe( f, byKey, new HashSet<Func>() ) ) _frameCompute.Add( f );
			words += need;
			types.Add( type );
		}
		if ( _frame.Count == 0 ) return;
		// unpack (graphics programs: the uniform bank) and pack (the Prelude kernel: the components' frame user buffer)
		var done = new HashSet<string>( StringComparer.Ordinal );
		void Emit( string type )
		{
			if ( !done.Add( type ) ) return;
			var get = new List<string>();
			var put = new List<string>();
			if ( Vectors.TryGetValue( type, out var v ) )
			{
				string Load( int i ) => v.Scalar switch
				{
					"float" => $"uintBitsToFloat(sgFrameWord(o + {i}u))",
					"int" => $"int(sgFrameWord(o + {i}u))",
					"bool" => $"(sgFrameWord(o + {i}u) != 0u)",
					_ => $"sgFrameWord(o + {i}u)",
				};
				string Store( string x ) => v.Scalar switch { "float" => $"floatBitsToUint({x})", "int" => $"uint({x})", "bool" => $"({x} ? 1u : 0u)", _ => x };
				string[] comp = { "x", "y", "z", "w" };
				var args = string.Join( ", ", Enumerable.Range( 0, v.N ).Select( Load ) );
				get.Add( $"{type} sgfc_get_{type}(inout uint o) {{ {type} r = {type}({args}); o += {v.N}u; return r; }}" );
				var stores = string.Join( " ", Enumerable.Range( 0, v.N ).Select( i => $"sgFrameWordSet(o + {i}u, {Store( v.N == 1 ? "v" : "v." + comp[i] )});" ) );
				put.Add( $"void sgfc_put_{type}(inout uint o, {type} v) {{ {stores} o += {v.N}u; }}" );
			}
			else
			{
				var members = structs[type];
				foreach ( var (mt, _) in members ) Emit( mt );
				// struct members in declaration order; arrays element by element
				var names = StructMemberNames( type );
				var g = new StringBuilder( $"{type} sgfc_get_{type}(inout uint o) {{ {type} r; " );
				var p = new StringBuilder( $"void sgfc_put_{type}(inout uint o, {type} v) {{ " );
				for ( int i = 0; i < members.Count; i++ )
				{
					var (mt, count) = members[i];
					if ( count == 1 ) { g.Append( $"r.{names[i]} = sgfc_get_{mt}(o); " ); p.Append( $"sgfc_put_{mt}(o, v.{names[i]}); " ); }
					else for ( int k = 0; k < count; k++ ) { g.Append( $"r.{names[i]}[{k}] = sgfc_get_{mt}(o); " ); p.Append( $"sgfc_put_{mt}(o, v.{names[i]}[{k}]); " ); }
				}
				g.Append( "return r; }" );
				p.Append( '}' );
				get.Add( g.ToString() );
				put.Add( p.ToString() );
			}
			_frameCode.Add( Item( "sgfc_get_" + type ) );
			_frameCode.Add( new GLine( "", 0, 0, "#ifdef SG_FRAME_USER" ) );
			foreach ( var l in get ) _frameCode.Add( new GLine( "", 0, 0, l ) );
			_frameCode.Add( new GLine( "", 0, 0, "#endif" ) );
			// compute programs: the same unpack from the components' frame user buffer (sgFrameWordC)
			_frameCode.Add( Item( "sgfc_getc_" + type ) );
			_frameCode.Add( new GLine( "", 0, 0, "#ifdef SGPU_COMPUTE" ) );
			foreach ( var l in get ) _frameCode.Add( new GLine( "", 0, 0, l.Replace( "sgfc_get_", "sgfc_getc_" ).Replace( "sgFrameWord(", "sgFrameWordC(" ) ) );
			_frameCode.Add( new GLine( "", 0, 0, "#endif" ) );
			_frameCode.Add( Item( "sgfc_put_" + type ) );
			_frameCode.Add( new GLine( "", 0, 0, "#ifdef SGPU_COMPUTE" ) );
			foreach ( var l in put ) _frameCode.Add( new GLine( "", 0, 0, l ) );
			_frameCode.Add( new GLine( "", 0, 0, "#endif" ) );
		}
		foreach ( var t in types.OrderBy( t => t, StringComparer.Ordinal ) ) Emit( t );
	}

	List<string> StructMemberNames( string type )
	{
		var names = new List<string>();
		bool inside = false;
		var text = new StringBuilder();
		foreach ( var l in _structs )
		{
			var t = l.Text.Trim();
			if ( t == "struct " + type ) { inside = true; continue; }
			if ( !inside || t.StartsWith( "#", StringComparison.Ordinal ) || t == "{" ) continue;
			if ( t == "};" ) break;
			text.Append( t ).Append( ' ' );
		}
		foreach ( var decl in text.ToString().Split( ';' ).Select( x => x.Trim() ).Where( x => x.Length > 0 ) )
		{
			var n = decl.Split( ' ', StringSplitOptions.RemoveEmptyEntries )[1];
			var b = n.IndexOf( '[' );
			names.Add( b >= 0 ? n[..b] : n );
		}
		return names;
	}

	/// <summary>The Prelude kernel: every frame after the Frame kernels, before rendering, it evaluates the frame
	/// invariants once and packs them into the frame constants the graphics programs load.</summary>
	void WritePrelude( LineWriter w )
	{
		// Phase one: the frame invariants proper. Phase two (sg_prelude2, a second Prelude dispatch the scheduler orders after
		// the first: it reads the window the first writes): the hoisted expressions (FuncEmitter.Hoist.cs), with every
		// phase-one value they name loaded from the words instead of evaluated again, so each job is a few operations.
		WritePreludeKernel( w, "sg_prelude", _frame.Where( p => p.Key.HoistMacro is null ), null );
		var hoisted = _frame.Where( p => p.Key.HoistMacro is not null ).ToList();
		if ( hoisted.Count == 0 ) return;
		var loads = _frame.Where( p => p.Key.HoistMacro is null ).OrderBy( p => p.Key.Name, StringComparer.Ordinal ).ToList();
		var lines = new List<string>();
		foreach ( var t in loads.Select( p => p.Value.Type ).Distinct().OrderBy( t => t, StringComparer.Ordinal ) )
			lines.Add( $"{t} sgfc_at_{t}(uint o) {{ return sgfc_getc_{PackName( t )}(o); }}" );
		var evals = new Dictionary<Func, string>();
		foreach ( var p in hoisted )
		{
			var text = p.Key.HoistText;
			// the half the job writes: both halves hold the same value unless the slot reads the unrolled flag
			foreach ( var g in loads )
				text = ReplaceCall( text, g.Key.Name, $"sgfc_at_{g.Value.Type}({FrameBase} + {g.Value.Offset}u + (sgViewUnrolled ? SG_FRAME_USER_HALF : 0u))" );
			var name = p.Key.Name + "_p2";
			lines.Add( $"{p.Value.Type} {name}() {{ return {text}; }}" );
			evals[p.Key] = name;
		}
		w.Write( Item( "sg_prelude2" ) );
		w.Write( new GLine( "", 0, 0, $"#if defined(SGPU_COMPUTE) && defined({FrameBase})" ) );
		foreach ( var l in lines ) w.Write( new GLine( "", 0, 0, l ) );
		w.Write( new GLine( "", 0, 0, "#endif" ) );
		WritePreludeKernel( w, "sg_prelude2", hoisted, evals, item: false );
	}

	/// <summary>text with every call name() (a whole identifier) replaced by repl.</summary>
	static string ReplaceCall( string text, string name, string repl )
	{
		var call = name + "()";
		var sb = new StringBuilder();
		int i = 0;
		for ( int at; (at = text.IndexOf( call, i, StringComparison.Ordinal )) >= 0; i = at + call.Length )
		{
			sb.Append( text, i, at - i );
			bool whole = at == 0 || !(char.IsLetterOrDigit( text[at - 1] ) || text[at - 1] == '_');
			sb.Append( whole ? repl : call );
		}
		return sb.Append( text, i, text.Length - i ).ToString();
	}

	void WritePreludeKernel( LineWriter w, string kernel, IEnumerable<KeyValuePair<Func, (int Offset, string Type)>> slots, Dictionary<Func, string> evals, bool item = true )
	{
		// One job per slot (two for a slot that depends on the unrolled view: one per half), each job its own workgroup of
		// one thread, so the slots run side by side on separate warps instead of one after another on a single thread.
		var jobs = new List<string>();
		foreach ( var p in slots.OrderBy( p => p.Value.Offset ) )
		{
			// F() (not F_sgeval): compute programs call straight through, and the program keeps the items it names
			var value = evals is not null && evals.TryGetValue( p.Key, out var e ) ? e : p.Key.Name;
			var put = $"sgfc_put_{PackName( p.Value.Type )}(sg_o, {value}());";
			// both halves of the words: the second is what the views drawn unrolled (flat) read
			if ( _frameUnrolled.ContainsKey( p.Key ) )
			{
				jobs.Add( $"sgViewUnrolled = false; sg_o = {FrameBase} + {p.Value.Offset}u; {put}" );
				jobs.Add( $"sgViewUnrolled = true; sg_o = {FrameBase} + SG_FRAME_USER_HALF + {p.Value.Offset}u; {put}" );
			}
			else jobs.Add( $"sg_o = {FrameBase} + {p.Value.Offset}u; {put} sg_o = {FrameBase} + SG_FRAME_USER_HALF + {p.Value.Offset}u; {put}" );
		}
		if ( item ) w.Write( Item( kernel ) );
		w.Write( new GLine( "", 0, 0, "#ifdef SGPU_COMPUTE" ) );
		w.Write( new GLine( "", 0, 0, $"[Kernel(Threads = {Math.Max( 1, jobs.Count )}, Local = 1, Stage = Prelude)] void {kernel}(uint id)" ) );
		w.Write( new GLine( "", 0, 0, "{" ) );
		// one instance computes the type's frame invariants (they don't depend on it)
		w.Write( new GLine( "", 0, 0, $"#ifdef {FrameBase}" ) );
		w.Write( new GLine( "", 0, 1, "if (_sgIndex != 0u) return;" ) );
		w.Write( new GLine( "", 0, 1, "uint sg_o;" ) );
		w.Write( new GLine( "", 0, 1, "switch (id) {" ) );
		for ( int i = 0; i < jobs.Count; i++ )
			w.Write( new GLine( "", 0, 1, $"case {i}u: {jobs[i]} break;" ) );
		w.Write( new GLine( "", 0, 1, "}" ) );
		w.Write( new GLine( "", 0, 0, "#endif" ) );
		w.Write( new GLine( "", 0, 0, "}" ) );
		w.Write( new GLine( "", 0, 0, "#endif" ) );
	}

	/// <summary>A function the engine calls by name (lifecycle, hooks, draws, messages): everything else is reached from one.</summary>
	static bool IsRoot( Func f ) => f.Root;

	/// <summary>Sandbox.Gpu.RpcTarget's members by value (the IDE analyzer build doesn't reference GSharp.Api).</summary>
	public static readonly string[] RpcTargets = { "All", "Owner", "Host", "Others" };

	void MessageRoot( IMethodSymbol m, AttributeData message, AttributeData rpc )
	{
		var loc = m.Locations.FirstOrDefault();
		if ( m.ReturnsVoid == false ) { Error( loc, $"[{(rpc is not null ? "Rpc" : "Message")}] method '{m.Name}' must return void (it runs later, on the receiver)" ); return; }
		int words = 0;
		foreach ( var p in m.Parameters )
		{
			if ( p.RefKind != RefKind.None && p.RefKind != RefKind.In ) { Error( p.Locations.FirstOrDefault(), "message parameters are passed by value (no ref/out)" ); return; }
			var g = FieldGlsl( p.Type );
			if ( g is null or "Texture" or "DataTexture" ) { Error( p.Locations.FirstOrDefault(), $"message parameter type '{p.Type.ToDisplayString()}' isn't supported (scalars, vectors, GameObject/component references)" ); return; }
			words += g switch { "vec2" or "ivec2" => 2, "vec3" or "ivec3" => 3, "vec4" => 4, _ => 1 };
		}
		if ( words > 11 ) Error( loc, $"message '{m.Name}' carries {words} 32-bit words; the limit is 11" );
		string prefix;
		if ( rpc is not null )
		{
			var to = rpc.Named( "To" ) ?? (rpc.ConstructorArguments.Length > 0 ? rpc.ConstructorArguments[0].Value : null);
			var target = to is null ? "All" : RpcTargets[Convert.ToInt32( to, CultureInfo.InvariantCulture )];
			prefix = rpc.Named( "Reliable" ) is false ? $"[Rpc({target}, Unreliable)] " : $"[Rpc({target})] ";
		}
		else prefix = "[Message] ";
		Request( new FuncKey( m, FuncMode.Self, null ), forcedName: m.Name, prefix: prefix );
	}

	// ------------------------------------------------------------------ functions

	/// <summary>Get (and queue for emission) the function for a key.</summary>
	public Func Request( FuncKey key, string forcedName = null, string prefix = null )
	{
		if ( _funcs.TryGetValue( key, out var f ) ) return f;
		f = new Func { Key = key };
		var loc = key.Symbol.Locations.FirstOrDefault( l => l.IsInSource );
		f.Location = loc;
		var span = loc?.GetMappedLineSpan();
		f.File = span?.Path;
		f.Line = (span?.StartLinePosition.Line ?? 0) + 1;
		f.Name = forcedName ?? UniqueName( BaseName( key ) + (key.Symbol is not null && key.Variant is not null ? "_sgs" : "") );
		f.Root = forcedName is not null;   // the engine calls it by name (lifecycle, hooks, draws, messages, kernels)
		GlobalNames.Add( f.Name );
		f.Header = prefix ?? "";
		_funcs[key] = f;
		_queue.Enqueue( f );
		return f;
	}

	string BaseName( FuncKey key )
	{
		var s = key.Symbol;
		var name = s.Name;
		if ( s is IMethodSymbol m && m.MethodKind == MethodKind.LocalFunction )
			return Symbols.Safe( (m.ContainingSymbol?.Name ?? "local") + "_" + name ).Replace( "get_", "get" );
		if ( key.Mode == FuncMode.Remote ) return $"{key.Remote.Name}_remote_{name}";
		if ( key.Mode == FuncMode.Static ) return $"{s.ContainingType.Name}_{name}";
		// a base implementation that the concrete type overrides (reached through base.M())
		if ( s is IMethodSymbol bm && !SymbolEqualityComparer.Default.Equals( s.ContainingType, Type ) )
		{
			var final = bm.AssociatedSymbol is IPropertySymbol bp ? Symbols.Implementation( Type, bp )?.GetMethod : Symbols.Implementation( Type, bm );
			if ( final is not null && !SymbolEqualityComparer.Default.Equals( final, bm ) ) return $"{s.ContainingType.Name}_{name}";
		}
		return Symbols.Safe( name, FieldByName.Keys.ToHashSet() );
	}

	public string UniqueName( string name )
	{
		var n = name;
		for ( int i = 2; GlobalNames.Contains( n ) || FieldByName.ContainsKey( n ); i++ ) n = name + "_" + i;
		GlobalNames.Add( n );
		return n;
	}

	/// <summary>Callees before callers (the call graph is acyclic: recursion is an error).</summary>
	IEnumerable<Func> Ordered()
	{
		var done = new HashSet<Func>();
		var list = new List<Func>();
		void Visit( Func f, int depth )
		{
			if ( done.Contains( f ) || depth > 200 ) return;
			done.Add( f );
			foreach ( var c in f.Calls ) if ( _funcs.TryGetValue( c, out var cf ) ) Visit( cf, depth + 1 );
			list.Add( f );
		}
		foreach ( var f in _funcs.Values ) Visit( f, 0 );
		return list;
	}

	void TracedDispatcher( LineWriter w )
	{
		w.Write( Item( "OnRenderPixel" ) );
		w.Write( new GLine( "", 0, 0, "bool OnRenderPixel(vec3 sg_ro, vec3 sg_rd, inout float hitT, inout vec3 color)" ) );
		w.Write( new GLine( "", 0, 0, "{" ) );
		w.Write( new GLine( "", 0, 1, "SgRay sg_ray = SgRay(sg_ro, sg_rd);" ) );
		if ( _traced.Count == 1 ) w.Write( new GLine( "", 0, 1, $"return {_traced[0].F.Name}(sg_ray, hitT, color);" ) );
		else
		{
			w.Write( new GLine( "", 0, 1, "bool sg_any = false;" ) );
			foreach ( var (_, f) in _traced ) w.Write( new GLine( "", 0, 1, $"sg_any = {f.Name}(sg_ray, hitT, color) || sg_any;" ) );
			w.Write( new GLine( "", 0, 1, "return sg_any;" ) );
		}
		w.Write( new GLine( "", 0, 0, "}" ) );
	}

	// ------------------------------------------------------------------ shared declarations (structs, globals, helpers)

	/// <summary>Declares a user struct type (and the structs its fields use) once.</summary>
	public string StructName( INamedTypeSymbol s, Location use )
	{
		var name = s.ContainingType is null ? s.Name : s.ContainingType.Name + "_" + s.Name;
		if ( !_structSeen.Add( s ) ) return name;
		var members = new List<(string Type, string Name, int Line, string File)>();
		foreach ( var m in s.GetMembers() )
		{
			if ( m.IsStatic || m.IsImplicitlyDeclared ) continue;
			ITypeSymbol t = m switch { IFieldSymbol f when f.AssociatedSymbol is null => f.Type, IPropertySymbol p when IsAutoProperty( p ) => p.Type, _ => null };
			if ( t is null ) continue;
			var g = new FuncEmitter( this, null ).TypeName( t, m.Locations.FirstOrDefault() );
			var span = m.Locations.First().GetMappedLineSpan();
			members.Add( (g, Symbols.Member( m.Name ), span.StartLinePosition.Line + 1, span.Path) );
			// a resolved reference member: its instance index follows it (kept in step by every write of the member)
			if ( t is not IArrayTypeSymbol && ResolvedType( t ) is not null )
				members.Add( ("uint", Symbols.Member( m.Name ) + FuncEmitter.CompanionSuffix, span.StartLinePosition.Line + 1, span.Path) );
		}
		if ( members.Count == 0 ) { Error( s.Locations.FirstOrDefault(), $"struct '{s.Name}' has no fields (GLSL structs need at least one)" ); return name; }
		var sspan = s.Locations.First().GetMappedLineSpan();
		_structs.Add( Item( name ) );
		_structs.Add( new GLine( sspan.Path, sspan.StartLinePosition.Line + 1, 0, $"struct {name}" ) );
		_structs.Add( new GLine( null, 0, 0, "{" ) );
		foreach ( var (t, n, line, file) in members )
		{
			var arr = t.IndexOf( '[' );
			_structs.Add( arr < 0 ? new GLine( file, line, 1, $"{t} {n};" ) : new GLine( file, line, 1, $"{t[..arr]} {n}{t[arr..]};" ) );
		}
		_structs.Add( new GLine( "", 0, 0, "};" ) );
		return name;
	}

	/// <summary>A static readonly field (or get-only static auto-property) as a global GLSL const.</summary>
	public string GlobalConst( ISymbol s, Location use )
	{
		if ( _globalSymbols.TryGetValue( s, out var n ) ) return n;
		var node = s.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
		var init = node switch { VariableDeclaratorSyntax v => v.Initializer?.Value, PropertyDeclarationSyntax p => p.Initializer?.Value, _ => null };
		var type = s is IFieldSymbol f ? f.Type : ((IPropertySymbol)s).Type;
		if ( init is null ) { Error( use, $"static '{s.Name}' has no initializer: GPU# statics are constants" ); return "0"; }
		var inSelfChain = Chain().Any( c => SymbolEqualityComparer.Default.Equals( c, s.ContainingType ) );
		n = UniqueName( inSelfChain ? Symbols.Safe( s.Name ) : $"{s.ContainingType.Name}_{s.Name}" );
		_globalSymbols[s] = n;
		var e = new FuncEmitter( this, null );
		var value = e.Expr( InitializerValue( init ) );
		var tn = e.TypeName( type, use, value );
		var span = s.Locations.First().GetMappedLineSpan();
		var arr = tn.IndexOf( '[' );
		var decl = arr < 0 ? $"const {tn} {n} = {value};" : $"const {tn[..arr]} {n}{tn[arr..]} = {value};";
		_globals.Add( Item( n ) );
		_globals.Add( new GLine( span.Path, span.StartLinePosition.Line + 1, 0, decl ) );
		return n;
	}

	/// <summary>
	/// A static readonly string[] table as a function of the index, `SgText Name_at(int i)`: a switch with a return per
	/// element; an index outside the table reads the last element (as component array fields clamp). Null when the
	/// initializer isn't an array initializer (the caller then indexes the const array). FuncEmitter.StringTableElement
	/// says why.
	/// </summary>
	public string StringTableAt( ISymbol s, Location use )
	{
		if ( _stringTables.TryGetValue( s, out var n ) ) return n;
		var node = s.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
		var init = node switch { VariableDeclaratorSyntax v => v.Initializer?.Value, PropertyDeclarationSyntax p => p.Initializer?.Value, _ => null };
		if ( init is null ) return null;
		var value = InitializerValue( init );
		while ( value is IConversionOperation c ) value = c.Operand;
		if ( value is not IArrayCreationOperation { Initializer: { ElementValues: { Length: > 0 } elems } } ) return null;
		n = UniqueName( $"{s.ContainingType.Name}_{s.Name}_at" );
		_stringTables[s] = n;
		var e = new FuncEmitter( this, null );
		var type = e.TypeName( ((IArrayTypeSymbol)(s is IFieldSymbol f ? f.Type : ((IPropertySymbol)s).Type)).ElementType, use );
		var lines = new List<string> { $"{type} {n}(int i)", "{", "    switch (i)", "    {" };
		for ( int k = 0; k < elems.Length - 1; k++ ) lines.Add( $"        case {k}: return {e.Expr( elems[k] )};" );
		lines.Add( "    }" );
		lines.Add( $"    return {e.Expr( elems[^1] )};" );
		lines.Add( "}" );
		Helper( n, lines );
		return n;
	}

	/// <summary>The converted value of a field/property initializer (Roslyn puts the conversion on the initializer).</summary>
	public IOperation InitializerValue( ExpressionSyntax init )
	{
		var model = T.Model( init.SyntaxTree );
		if ( init.Parent is EqualsValueClauseSyntax clause && model.GetOperation( clause ) is ISymbolInitializerOperation si ) return si.Value;
		return model.GetOperation( init );
	}

	public static FuncKey HelperKey( string name ) => new( null, FuncMode.Static, null, name );

	/// <summary>Adds a generated helper function (raw lines) once, by name; it is ordered like any function.</summary>
	public Func Helper( string name, IEnumerable<string> lines )
	{
		var key = HelperKey( name );
		if ( _funcs.TryGetValue( key, out var f ) ) return f;
		f = new Func { Key = key, Name = name, Raw = lines.ToList(), Done = true };
		GlobalNames.Add( name );
		_funcs[key] = f;
		return f;
	}

	readonly Dictionary<(FuncKey, int), string> _textPlaces = new();

	/// <summary>
	/// Where function <paramref name="f"/> writes the joined texts nested <paramref name="depth"/> deep: a shared variable
	/// and what appends to it (FuncEmitter.TextJoined says why). _0 empties it, _B begins with a text, _L adds up to 16
	/// characters of a literal, _A a text, _I an integer, _X a fixed-point number (as sgTextFixedEx_ in sgpu_ui.glsl).
	/// </summary>
	public string TextPlace( Func f, int depth )
	{
		if ( _textPlaces.TryGetValue( (f.Key, depth), out var p ) ) return p;
		p = UniqueName( $"{Name}_text{_textPlaces.Count}" );
		_textPlaces[(f.Key, depth)] = p;
		Helper( p, new[]
		{
			$"SgText {p};",
			$"bool {p}_0() {{ {p}.len = 0u; {p}.c = uvec4[8](uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u), uvec4(0u)); return true; }}",
			$"bool {p}_B(SgText a) {{ {p} = a; return true; }}",
			$"bool {p}_L(uint n, uvec4 w)",
			"{",
			$"    uint L = {p}.len, s = (L & 3u) * 8u, d = L >> 2u, before = 0u;",
			$"    _sgTextInto = {p};",
			"    for (uint k = 0u; k < 5u; k++) {",
			"        uint now = k < 4u ? w[k & 3u] : 0u, v = (now << s) | (s != 0u ? before >> (32u - s) : 0u);",
			$"        if (d + k < 32u) SG_TEXT_OR(d + k, v);",
			"        before = now;",
			"    }",
			$"    {p} = _sgTextInto;",
			$"    {p}.len = min(L + n, SG_TEXT_MAX);",
			"    return true;",
			"}",
			$"bool {p}_A(SgText b)",
			"{",
			$"    _sgTextRead = b; _sgTextInto = {p};",
			$"    uint L = {p}.len, n = min(b.len, SG_TEXT_MAX - L), s = (L & 3u) * 8u, d = L >> 2u;",
			"    for (uint w = 0u; w < (n + 3u) >> 2u; w++) {",
			"        uint v = SG_TEXT_WORD(w);",
			"        if (w * 4u + 4u > n) v &= 0xFFFFFFFFu >> ((w * 4u + 4u - n) * 8u);",
			$"        SG_TEXT_OR(d + w, v << s);",
			$"        if (s != 0u && d + w + 1u < 32u) SG_TEXT_OR(d + w + 1u, v >> (32u - s));",
			"    }",
			$"    {p} = _sgTextInto;",
			$"    {p}.len = L + n;",
			"    return true;",
			"}",
			$"void {p}_P(uint ch)",
			"{",
			$"    uint i = {p}.len;",
			"    if (i >= SG_TEXT_MAX) return;",
			$"    _sgTextInto = {p}; SG_TEXT_OR(i >> 2u, (ch & 0xFFu) << ((i & 3u) * 8u)); {p} = _sgTextInto;",
			$"    {p}.len = i + 1u;",
			"}",
			$"void {p}_U(uint v, int least, uint sep)",
			"{",
			"    int digits = 1;",
			"    for (uint x = v / 10u; x > 0u; x /= 10u) digits++;",
			"    digits = max(digits, min(least, 10));",
			"    for (int d = digits - 1; d >= 0; d--) {",
			"        uint p = 1u;",
			"        for (int k = 0; k < d; k++) p *= 10u;",
			$"        {p}_P(48u + (v / p) % 10u);",
			$"        if (sep != 0u && d > 0 && d % 3 == 0) {p}_P(sep);",
			"    }",
			"}",
			$"bool {p}_I(int v, int least, uint sep) {{ if (v < 0) {p}_P(45u); {p}_U(v < 0 ? uint(-(v + 1)) + 1u : uint(v), least, sep); return true; }}",
			$"bool {p}_X(float v, int decimals, uint sep)",
			"{",
			$"    if (isnan(v)) return {p}_L(3u, uvec4(0x4e614eu, 0u, 0u, 0u));",
			"    decimals = clamp(decimals, 0, 6);",
			"    float scale = 1.0;",
			"    for (int k = 0; k < decimals; k++) scale *= 10.0;",
			"    float a = min(abs(v), 4.0e9), whole = floor(a), part = floor((a - whole) * scale + 0.5);",
			"    if (part >= scale) { whole += 1.0; part = 0.0; }",
			$"    if (v < 0.0 && (whole > 0.0 || part > 0.0)) {p}_P(45u);",
			$"    {p}_U(uint(whole), 1, sep);",
			$"    if (decimals > 0) {{ {p}_P(46u); {p}_U(uint(part), decimals, 0u); }}",
			"    return true;",
			"}",
		} );
		return p;
	}

	public bool HasHelper( string name ) => _funcs.ContainsKey( HelperKey( name ) );

	/// <summary>Specialized clones' parameter bindings by FuncKey.Variant (FuncEmitter.Hoist.cs).</summary>
	public readonly Dictionary<string, Dictionary<int, InvBinding>> Variants = new( StringComparer.Ordinal );
	public bool UsesSpecialization;

	/// <summary>
	/// sgx_h(x), the call sites of a hoisted expression: the frame slot where the program loads frame invariants (like
	/// WriteInvariantWrapper), else the original expression x (compute programs keep their per-thread values exactly).
	/// </summary>
	void WriteHoistMacro( LineWriter w, Func f )
	{
		var m = f.HoistMacro;
		void Def( string body ) => w.Write( new GLine( "", 0, 0, $"#define {m}(x) {body}" ) );
		w.Write( Item( m ) );
		if ( !_frame.ContainsKey( f ) ) { Def( "(x)" ); return; }
		var load = f.Name + "()";
		w.Write( new GLine( "", 0, 0, "#ifdef SGPU_COMPUTE" ) );
		if ( _frameCompute.Contains( f ) )
		{
			w.Write( new GLine( "", 0, 0, $"#if defined(SG_LOAD_FRAME_INVARIANTS) && defined({FrameBase})" ) );
			Def( load );
			w.Write( new GLine( "", 0, 0, "#else" ) );
			Def( "(x)" );
			w.Write( new GLine( "", 0, 0, "#endif" ) );
		}
		else Def( "(x)" );
		if ( _frameTimed.Contains( f ) ) { w.Write( new GLine( "", 0, 0, "#elif defined(SG_COMP_MESH_VERTEX)" ) ); Def( "(x)" ); }
		w.Write( new GLine( "", 0, 0, $"#elif defined(SG_FRAME_USER) && defined({FrameBase})" ) );
		Def( load );
		w.Write( new GLine( "", 0, 0, "#else" ) );
		Def( "(x)" );
		w.Write( new GLine( "", 0, 0, "#endif" ) );
	}

	readonly Dictionary<ITypeSymbol, INamedTypeSymbol> _resolvedTypes = new( SymbolEqualityComparer.Default );

	/// <summary>
	/// The one concrete component type a reference of static type <paramref name="t"/> can be (null for other types, for
	/// references with several concrete types or a GLSL component, and with resolveReferences off): such references carry
	/// their instance index (FuncEmitter.Resolve.cs).
	/// </summary>
	public INamedTypeSymbol ResolvedType( ITypeSymbol t )
	{
		if ( t is null || !T.Project.ResolveReferences || !t.IsComponentRef() ) return null;
		if ( _resolvedTypes.TryGetValue( t, out var c ) ) return c;
		var cs = T.ConcreteOf( t );
		c = cs.Count == 1 && !cs[0].IsGlslInterop() ? cs[0] : null;
		_resolvedTypes[t] = c;
		return c;
	}
}

/// <summary>
/// Writes GLine lists with #line directives so glslang reports .gs positions. Pieces from the same .gs line share one
/// output line; pieces without a position (File null: braces) join the current line; File "" is a standalone line.
/// </summary>
sealed class LineWriter
{
	readonly StringBuilder _sb;
	string _file;
	int _next = -1;
	readonly StringBuilder _cur = new();
	string _curFile;
	int _curLine;
	bool _open;

	public LineWriter( StringBuilder sb ) { _sb = sb; }

	public void Write( IEnumerable<GLine> lines ) { foreach ( var l in lines ) Write( l ); }

	public void Write( GLine l )
	{
		// item markers (Unit.Item) stand alone: nothing joins them, and the next positioned line restates its #line
		if ( l.File == "" && l.Text.StartsWith( "//@item", StringComparison.Ordinal ) )
		{
			Flush();
			_sb.Append( l.Text ).Append( '\n' );
			_next = -1;
			return;
		}
		if ( l.File is null && _open ) { _cur.Append( ' ' ).Append( l.Text ); return; }
		if ( _open && l.File == _curFile && l.Line == _curLine && !string.IsNullOrEmpty( l.File ) ) { _cur.Append( ' ' ).Append( l.Text ); return; }
		Flush();
		_open = true;
		_curFile = l.File;
		_curLine = l.Line;
		_cur.Append( ' ', l.Indent * 4 ).Append( l.Text );
	}

	public void Flush()
	{
		if ( !_open ) return;
		if ( !string.IsNullOrEmpty( _curFile ) )
		{
			if ( _curFile != _file || _curLine != _next )
				_sb.Append( "#line " ).Append( _curLine ).Append( ' ' ).Append( Translator.Quote( _curFile ) ).Append( '\n' );
			_file = _curFile;
			_next = _curLine + 1;
		}
		else _next = -1;
		_sb.Append( _cur ).Append( '\n' );
		_cur.Clear();
		_open = false;
	}
}
