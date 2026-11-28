using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace GSharp;

enum FieldKind { Property, State, Local, Buffer, Shared }

/// <summary>A per-instance field of a component (an auto-property or instance field).</summary>
sealed class FieldInfo
{
	public string Name;
	public ISymbol Symbol;
	public FieldKind Kind;
	public string GlslType;        // as written in the component format: float, vec3, Entity, Texture...
	public string ValueType;       // GLSL type of the value in code (Texture → sampler2D, Entity → uint)
	public int ArrayLength;
	public List<string> Attrs = new();
	public string Default;
	public Location Location;
}

/// <summary>How a function body is compiled.</summary>
enum FuncMode
{
	/// <summary>Code of the instance being run (fields are this instance's).</summary>
	Self,
	/// <summary>A component's method run on another instance of a known concrete type (read-only).</summary>
	Remote,
	/// <summary>Static methods, struct methods, local functions.</summary>
	Static,
}

sealed record FuncKey( ISymbol Symbol, FuncMode Mode, INamedTypeSymbol Remote, string Variant = null )
{
	public bool Equals( FuncKey o ) => o is not null && SymbolEqualityComparer.Default.Equals( Symbol, o.Symbol ) && Mode == o.Mode
		&& SymbolEqualityComparer.Default.Equals( Remote, o.Remote ) && Variant == o.Variant;
	public override int GetHashCode() => HashCode.Combine( SymbolEqualityComparer.Default.GetHashCode( Symbol ), Mode, Remote is null ? 0 : SymbolEqualityComparer.Default.GetHashCode( Remote ), Variant );
}

/// <summary>A line of generated GLSL, with the .gs position it came from (for #line).</summary>
readonly record struct GLine( string File, int Line, int Indent, string Text );

sealed class Func
{
	public FuncKey Key;
	public string Name;
	public string Header;              // "float foo(vec3 a)" (with any [Message]/[Draw(...)] prefix)
	public List<GLine> Body = new();
	public Location Location;
	public string File;
	public int Line;
	public HashSet<FuncKey> Calls = new();
	public List<(Location Where, string What)> Writes = new();
	public List<(Location Where, string What)> Sends = new();
	public List<(Location Where, string What)> UiCalls = new();
	/// <summary>Uses of what only [Kernel] code may use ([Shared] fields, Kernel.*).</summary>
	public List<(Location Where, string What)> KernelUses = new();
	/// <summary>Emitted under #ifdef SGPU_COMPUTE: reached only from [Kernel] methods (graphics programs never see it).</summary>
	public bool ComputeOnly;
	/// <summary>The engine calls it by name (a root of the call graph); IsKernel: a [Kernel] method.</summary>
	public bool Root, IsKernel;
	/// <summary>A MixedComponent's OnCpu* method: what it reaches is the type's CPU side (Unit.Build's SGPU_CPU guards).</summary>
	public bool CpuRoot;
	/// <summary>ComputeOnly code that the OnAudio program doesn't reach (it reads fields from a private copy) stays out of it too.</summary>
	public bool NotAudio;
	public bool Done;
	/// <summary>Generated helpers: the whole function as lines.</summary>
	public List<string> Raw;
	/// <summary>A generated helper whose lines define Name_sgeval() returning this type; Unit writes Name() around it
	/// (cached per invocation or loaded from the frame constants, like a memoizable function).</summary>
	public string InvariantType;
	/// <summary>A hoisted frame-invariant expression (FuncEmitter.Hoist.cs): the call sites' macro, HoistMacro(original).</summary>
	public string HoistMacro;
	/// <summary>Which hoisted expressions get the frame window first: 2 when used inside a loop (the driver holds what it
	/// lifts out of one through the whole loop), +1 for a vector.</summary>
	public int HoistRank;
	/// <summary>The hoisted expression's frame-invariant GLSL (the second Prelude phase loads the frame slots it calls).</summary>
	public string HoistText;
}

/// <summary>
/// GPU# semantics: walks the bound C# (Roslyn IOperation trees) and writes GLSL in the A&amp;GPU component format.
/// One <see cref="Unit"/> per concrete component class.
/// </summary>
sealed partial class Translator
{
	public readonly CSharpCompilation Compilation;
	public readonly GsProject Project;
	readonly List<GsDiagnostic> _diagnostics;
	readonly HashSet<string> _seenDiag = new();

	/// <summary>Every component class in the sources (abstract ones included) and the GLSL interop ones.</summary>
	public readonly List<INamedTypeSymbol> Components = new();
	/// <summary>Concrete component types: one GLSL component each (interop ones are compiled from their .glsl).</summary>
	public readonly List<INamedTypeSymbol> Concrete = new();
	HashSet<string> _kernelTypes;
	/// <summary>Component types with a [Kernel] method: their state can change while a kernel stage runs, so compute
	/// programs don't load frame invariants that read it (Unit.FrameSlots).</summary>
	public HashSet<string> KernelTypes => _kernelTypes ??= new HashSet<string>(
		Concrete.Where( t => { for ( var c = t; c is not null && !c.IsGpuComponentBase(); c = c.BaseType ) if ( c.GetMembers().OfType<IMethodSymbol>().Any( m => m.Attr( "Kernel" ) is not null ) ) return true; return false; } )
			.Select( t => t.Name ), StringComparer.Ordinal );

	public Translator( CSharpCompilation compilation, GsProject project, List<GsDiagnostic> diagnostics )
	{
		Compilation = compilation;
		Project = project;
		_diagnostics = diagnostics;
	}

	public void Error( Location where, string message ) => Report( where, Severity.Error, message );
	public void Warning( Location where, string message ) => Report( where, Severity.Warning, message );

	void Report( Location where, Severity sev, string message )
	{
		string file = "";
		int line = 0, col = 0;
		if ( where is not null && where.IsInSource )
		{
			var span = where.GetMappedLineSpan();
			file = span.Path;
			line = span.StartLinePosition.Line + 1;
			col = span.StartLinePosition.Character + 1;
		}
		if ( !_seenDiag.Add( $"{file}:{line}:{col}:{message}" ) ) return;
		_diagnostics.Add( new GsDiagnostic( file, line, col, sev, message, where?.IsInSource == true ? where.SourceSpan.Length : 0 ) );
	}

	public SemanticModel Model( SyntaxTree tree ) => Compilation.GetSemanticModel( tree );

	public void Run( List<GsOutput> outputs )
	{
		var types = new List<INamedTypeSymbol>();
		Collect( Compilation.GlobalNamespace, types );

		foreach ( var t in types )
		{
			if ( t.IsComponent() )
			{
				Components.Add( t );
				if ( !t.IsAbstract ) Concrete.Add( t );
				continue;
			}
			if ( !t.InSource() || t.IsGlslInterop() ) continue;
			CheckSupportType( t );
		}

		var names = new Dictionary<string, INamedTypeSymbol>();
		foreach ( var c in Concrete )
		{
			if ( names.TryGetValue( c.Name, out var other ) )
				Error( c.Locations.FirstOrDefault(), $"component type '{c.Name}' is also declared at {Where( other )}: component type names must be unique" );
			else names[c.Name] = c;
		}

		// Every name the engine will #define in some component module (fields, texture slots, implicit members): source
		// struct members must never share one (Symbols.Member), or the macro rewrites them in that module.
		var macroNames = new HashSet<string>( StringComparer.Ordinal ) { "Body", "ComponentIndex", "EntityId", "InstanceSlot" };
		foreach ( var c in Components )
			for ( var t = c; t is not null && t.InSource(); t = t.BaseType )
				foreach ( var m in t.GetMembers() )
					if ( !m.IsStatic && m is IFieldSymbol or IPropertySymbol ) { macroNames.Add( m.Name ); macroNames.Add( m.Name + "_Slot" ); }
		Symbols.MacroNames = macroNames;

		foreach ( var c in Concrete )
		{
			if ( c.IsGlslInterop() ) continue;
			if ( c.TypeParameters.Length > 0 ) { Error( c.Locations.FirstOrDefault(), "generic components aren't supported" ); continue; }
			var unit = new Unit( this, c );
			var glsl = unit.Build();
			if ( glsl is not null ) outputs.Add( new GsOutput( c.Name, unit.File, glsl ) );
		}
	}

	static void Collect( INamespaceSymbol ns, List<INamedTypeSymbol> into )
	{
		foreach ( var m in ns.GetMembers() )
		{
			if ( m is INamespaceSymbol n ) Collect( n, into );
			else if ( m is INamedTypeSymbol t && (t.InSource() || t.IsGlslInterop()) ) CollectType( t, into );
		}
	}

	static void CollectType( INamedTypeSymbol t, List<INamedTypeSymbol> into )
	{
		into.Add( t );
		foreach ( var n in t.GetTypeMembers() ) CollectType( n, into );
	}

	static string Where( ISymbol s )
	{
		var span = s.Locations.FirstOrDefault()?.GetMappedLineSpan();
		return span is null ? s.Name : $"{span.Value.Path}:{span.Value.StartLinePosition.Line + 1}";
	}

	/// <summary>Non-component types: static classes (helpers, constants), structs and enums only.</summary>
	/// <summary>The implicit members of a GLSL component (macros for the instance's storage in its programs).</summary>
	static readonly HashSet<string> ImplicitMemberNames = new( StringComparer.Ordinal ) { "Position", "Rotation", "Scale", "EntityId", "Body", "Enabled", "ComponentIndex" };

	void CheckSupportType( INamedTypeSymbol t )
	{
		var loc = t.Locations.FirstOrDefault();
		switch ( t.TypeKind )
		{
			case TypeKind.Struct:
				// (a struct keeps its name in the GLSL, where these are macros of every component's implicit members)
				if ( ImplicitMemberNames.Contains( t.Name ) )
					Error( loc, $"struct '{t.Name}': the name is taken in component GLSL (the implicit member '{t.Name}' is a macro there): rename the struct" );
				return;
			case TypeKind.Enum:
				return;
			case TypeKind.Class when t.IsStatic:
				return;
			case TypeKind.Class:
				Error( loc, $"class '{t.Name}' isn't a GpuComponent: GPU# has no heap objects. Use a struct for data, a static class for helpers, or derive from GpuComponent" );
				return;
			case TypeKind.Interface:
				Error( loc, $"interface '{t.Name}': interfaces aren't supported (use an abstract component base class)" );
				return;
			case TypeKind.Delegate:
				Error( loc, $"delegate '{t.Name}': delegates aren't supported on the GPU" );
				return;
		}
	}

	/// <summary>Concrete component types a reference of static type <paramref name="t"/> can be.</summary>
	public List<INamedTypeSymbol> ConcreteOf( ITypeSymbol t )
	{
		var list = new List<INamedTypeSymbol>();
		foreach ( var c in Concrete )
			if ( t.IsGpuComponentBase() || IsSubtype( c, t ) ) list.Add( c );
		return list;
	}

	public static bool IsSubtype( ITypeSymbol c, ITypeSymbol t )
	{
		for ( var b = c; b is not null; b = b.BaseType )
			if ( SymbolEqualityComparer.Default.Equals( b, t ) ) return true;
		return false;
	}

	/// <summary>The &lt;summary&gt; of a symbol's XML doc comment, single line.</summary>
	public static string DocSummary( ISymbol s )
	{
		var xml = s.GetDocumentationCommentXml();
		if ( string.IsNullOrWhiteSpace( xml ) ) return null;
		try
		{
			var summary = XElement.Parse( xml ).Element( "summary" );
			if ( summary is null ) return null;
			var text = string.Concat( summary.Nodes().Select( n => n is XElement e ? (string)e.Attribute( "cref" ) ?? e.Value : n.ToString() ) );
			text = Regex.Replace( System.Net.WebUtility.HtmlDecode( text ), @"\s+", " " ).Trim();
			return text.Length == 0 ? null : text;
		}
		catch ( Exception ) { return null; }
	}

	public static string Quote( string s ) => "\"" + (s ?? "").Replace( "\\", "\\\\" ).Replace( "\"", "\\\"" ).Replace( "\n", " " ) + "\"";
}
