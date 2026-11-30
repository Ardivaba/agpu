using System.Collections.Immutable;
using System.Globalization;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace GSharp;

/// <summary>One generated component: its GLSL (the A&amp;GPU component format) and the .gs file that declares it.</summary>
public sealed record GsOutput( string TypeName, string SourceShown, string Glsl );

public sealed class GsResult
{
	public List<GsDiagnostic> Diagnostics { get; } = new();
	public List<GsOutput> Outputs { get; } = new();
	public bool Success => !Diagnostics.Any( d => d.Severity == Severity.Error );
}

/// <summary>
/// The GPU# compiler: .gs sources (C# syntax, bound with Roslyn against GSharp.Api) → one GLSL component file per
/// concrete GpuComponent class. GPU#'s semantics live in <see cref="Translator"/> and <see cref="Rules"/>; Roslyn only
/// parses and binds.
/// </summary>
public static class GsCompiler
{
	public const string Version = "gsharp-1";

	/// <summary>
	/// Roslyn binds on several threads (its default). False binds on the calling thread: for a host without threads to
	/// wait for (gsc.web, the compiler in a web page). The output is the same either way.
	/// </summary>
	public static bool ConcurrentBuild { get; set; } = true;

#if !GSHARP_ANALYZER
	static ImmutableArray<MetadataReference> _references;

	/// <summary>The stub API and the .NET reference set (cached across compilations: the server mode reuses them).</summary>
	public static ImmutableArray<MetadataReference> References
	{
		get
		{
			if ( !_references.IsDefault ) return _references;
			var list = new List<MetadataReference>();
			var tpa = (AppContext.GetData( "TRUSTED_PLATFORM_ASSEMBLIES" ) as string ?? "").Split( Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries );
			foreach ( var path in tpa )
			{
				var name = Path.GetFileNameWithoutExtension( path );
				if ( IsReferencedFramework( name ) )
					list.Add( MetadataReference.CreateFromFile( path ) );
			}
			list.Add( MetadataReference.CreateFromFile( typeof( Sandbox.Gpu.GpuComponent ).Assembly.Location ) );
			_references = list.ToImmutableArray();
			return _references;
		}
	}

	/// <summary>Path of the stub API assembly (for IDE project references).</summary>
	public static string ApiAssemblyPath => typeof( Sandbox.Gpu.GpuComponent ).Assembly.Location;

	public static GsResult Compile( GsProject project ) => Compile( project, References );
#endif

	/// <summary>
	/// The .NET assemblies GPU# code binds against (besides the stub API): what gsc references, so a compilation given
	/// other references (the IDE analyzer's) can be cut down to the same set.
	/// </summary>
	public static bool IsReferencedFramework( string assemblyName ) => assemblyName is "System.Runtime" or "System.Private.CoreLib"
		or "System.Collections" or "netstandard" or "System.Linq" or "System.Runtime.Extensions" or "System.Console";

	/// <summary>Compiles against <paramref name="references"/> (the stub API and the framework set).</summary>
	public static GsResult Compile( GsProject project, IEnumerable<MetadataReference> references )
	{
		var result = new GsResult();
		var parse = new CSharpParseOptions( LanguageVersion.Preview, DocumentationMode.Parse );
		var trees = new List<SyntaxTree>();
		var shownOf = new Dictionary<SyntaxTree, string>();

		trees.Add( CSharpSyntaxTree.ParseText( GlobalUsings, parse, path: "<gsharp usings>" ) );

		var sources = new List<GsSource>( project.Sources );
#if !GSHARP_ANALYZER
		result.Diagnostics.AddRange( project.LoadDiagnostics );
		sources.AddRange( Gsx.GsxFrontend.Lower( project, result.Diagnostics ) );
		if ( !result.Success ) return result;
#endif
		// the code root of every file (a lowered .gsx keeps the name of its .gsx file)
		var rootOf = new Dictionary<string, string>();
		foreach ( var src in project.GsxSources.Concat( project.Sources ) ) rootOf[src.Shown] = src.Root;
		var declared = new Dictionary<string, (string Root, string Where)>();
		foreach ( var glsl in project.GlslComponents )
		{
			var name = Path.GetFileNameWithoutExtension( glsl.Path );
			if ( !declared.ContainsKey( name ) ) declared[name] = (null, glsl.Shown);
		}
		foreach ( var src in sources )
		{
#if GSHARP_ANALYZER
			var text = src.Text;
#else
			var text = UiParts.Split( src.Text, src.Shown, parse );   // a big screen UI in parts (UiParts.cs)
#endif
			var tree = CSharpSyntaxTree.ParseText( text, parse, path: src.Shown, encoding: Encoding.UTF8 );
			trees.Add( tree );
			shownOf[tree] = src.Shown;
			rootOf.TryGetValue( src.Shown, out var root );
			RootClashes( tree, src.Root ?? root, declared, result.Diagnostics );
		}
		if ( !result.Success ) return result;

#if !GSHARP_ANALYZER
		// a [NetInput] struct: the synthetic CPU component that captures it (NetInput.cs)
		var netCapture = NetInputLayout.SyntheticSource( trees, result.Diagnostics );
		if ( !result.Success ) return result;
		if ( netCapture is not null ) trees.Add( CSharpSyntaxTree.ParseText( netCapture, parse, path: "<net input>" ) );
#endif
		var interop = InteropDeclarations( project );
		if ( interop.Length > 0 ) trees.Add( CSharpSyntaxTree.ParseText( interop, parse, path: "<glsl components>" ) );

		var compilation = CSharpCompilation.Create( "gsharp", trees, references,
			new CSharpCompilationOptions( OutputKind.DynamicallyLinkedLibrary, nullableContextOptions: NullableContextOptions.Disable, allowUnsafe: false, concurrentBuild: ConcurrentBuild ) );

		foreach ( var d in compilation.GetDiagnostics() )
		{
			if ( d.Severity != DiagnosticSeverity.Error && !(d.Severity == DiagnosticSeverity.Warning && ReportedWarnings.Contains( d.Id )) ) continue;
			if ( IgnoredErrors.Contains( d.Id ) ) continue;
			result.Diagnostics.Add( FromRoslyn( d ) );
		}
		if ( !result.Success ) return result;

		var translator = new Translator( compilation, project, result.Diagnostics );
		translator.Run( result.Outputs );
		result.Diagnostics.Sort( ( a, b ) =>
		{
			int c = string.CompareOrdinal( a.File, b.File );
			if ( c != 0 ) return c;
			c = a.Line.CompareTo( b.Line );
			return c != 0 ? c : a.Column.CompareTo( b.Column );
		} );
		return result;
	}

	/// <summary>
	/// A project's Code folder and the Code folders of its libraries are one compilation, so a type name can be declared
	/// in one of them only. A second declaration in another root is reported here, naming both files (C# itself would
	/// say CS0101 about one of them).
	/// </summary>
	static void RootClashes( SyntaxTree tree, string root, Dictionary<string, (string Root, string Where)> declared, List<GsDiagnostic> diagnostics )
	{
		static string Owner( string r ) => r is null ? "the project's Code" : $"library '{r}'";
		foreach ( var node in tree.GetRoot().DescendantNodes( n => n is CompilationUnitSyntax or BaseNamespaceDeclarationSyntax ) )
		{
			SyntaxToken id;
			if ( node is BaseTypeDeclarationSyntax type ) id = type.Identifier;
			else if ( node is DelegateDeclarationSyntax del ) id = del.Identifier;
			else continue;
			var space = string.Join( ".", node.Ancestors().OfType<BaseNamespaceDeclarationSyntax>().Reverse().Select( n => n.Name.ToString() ) );
			var name = space.Length > 0 ? space + "." + id.Text : id.Text;
			var span = id.GetLocation().GetMappedLineSpan();
			var where = $"{span.Path}:{span.StartLinePosition.Line + 1}";
			if ( !declared.TryGetValue( name, out var first ) ) { declared[name] = (root, where); continue; }
			if ( first.Root == root ) continue;   // within one root: C#'s own rules (partial types, CS0101)
			diagnostics.Add( new GsDiagnostic( span.Path, span.StartLinePosition.Line + 1, span.StartLinePosition.Character + 1, Severity.Error,
				$"'{name}' is declared in two code roots: here ({Owner( root )}) and in {first.Where} ({Owner( first.Root )}). A project and its libraries compile together, so a type name can be used once: rename one of them", id.Span.Length ) );
		}
	}

	// Random: the deterministic Sandbox.Gpu.Random, not System.Random (which GPU code can't use anyway)
	const string GlobalUsings = "global using Sandbox;\nglobal using Sandbox.Gpu;\nglobal using System;\nglobal using Random = Sandbox.Gpu.Random;\n";

	/// <summary>Warnings worth showing (unused variables are noise in game code, unreachable code isn't).</summary>
	static readonly HashSet<string> ReportedWarnings = new() { "CS0162", "CS0108", "CS0114", "CS1717", "CS0665" };

	/// <summary>Errors that don't apply to GPU# (missing bodies of [Glsl]-bound externs).</summary>
	static readonly HashSet<string> IgnoredErrors = new() { };

	public static GsDiagnostic FromRoslyn( Diagnostic d )
	{
		var span = d.Location.GetMappedLineSpan();
		var file = d.Location.IsInSource ? span.Path : "";
		return new GsDiagnostic( file, span.StartLinePosition.Line + 1, span.StartLinePosition.Character + 1,
			d.Severity == DiagnosticSeverity.Error ? Severity.Error : Severity.Warning, d.GetMessage( CultureInfo.InvariantCulture ) + DoubleLiteralHint( d ) + $" ({d.Id})",
			d.Location.IsInSource ? d.Location.SourceSpan.Length : 0, d.Id );
	}

	/// <summary>
	/// GPU# floats are C#'s: an unsuffixed floating literal (1.0) is a double, which C# won't turn into a float
	/// implicitly (CS0664, CS0266, CS1503). The IDE reports the same errors; gsc names the fix for the literals involved.
	/// </summary>
	static string DoubleLiteralHint( Diagnostic d )
	{
		if ( d.Id is not ("CS0664" or "CS0266" or "CS1503") || !d.Location.IsInSource ) return "";
		var node = d.Location.SourceTree.GetRoot().FindNode( d.Location.SourceSpan );
		var literals = node.DescendantTokens().Where( IsDoubleLiteral ).Select( t => t.Text ).Distinct().Take( 3 ).ToList();
		if ( literals.Count == 0 ) return "";
		return $": GPU# has no doubles, write {string.Join( ", ", literals.Select( x => x + "f" ) )}";
	}

	/// <summary>A floating literal without a suffix: a double in C# (and so in GPU#).</summary>
	public static bool IsDoubleLiteral( SyntaxToken t ) => t.IsKind( SyntaxKind.NumericLiteralToken ) && t.Value is double
		&& !t.Text.EndsWith( "d", StringComparison.OrdinalIgnoreCase );

	/// <summary>C# declarations of the project's GLSL components, so .gs code can read them and send them messages.</summary>
	public static string InteropDeclarations( GsProject project )
	{
		var sb = new StringBuilder();
		foreach ( var src in project.GlslComponents )
		{
			var fields = GlslComponentScanner.Scan( src.Text );
			if ( fields is null ) continue;
			var name = Path.GetFileNameWithoutExtension( src.Path );
			if ( !SyntaxFacts.IsValidIdentifier( name ) ) continue;
			sb.Append( "[Sandbox.Gpu.GlslComponent( \"" ).Append( src.Shown.Replace( "\\", "\\\\" ).Replace( "\"", "\\\"" ) ).Append( "\" )] public sealed class " ).Append( name ).Append( " : Sandbox.Gpu.GpuComponent {\n" );
			foreach ( var f in fields )
			{
				var t = GlslComponentScanner.CSharpType( f.GlslType );
				if ( t is null ) continue;
				var attr = f.Kind == "Property" ? "Sandbox.Property" : f.Kind == "State" ? "Sandbox.Gpu.State" : "Sandbox.Gpu.Local";
				var size = f.ArrayLength > 0 ? $", Sandbox.Gpu.Size( {f.ArrayLength} )" : "";
				sb.Append( "  [" ).Append( attr ).Append( size ).Append( "] public " ).Append( t ).Append( f.ArrayLength > 0 ? "[]" : "" ).Append( ' ' ).Append( f.Name ).Append( " { get; set; }\n" );
			}
			foreach ( var m in GlslComponentScanner.ScanMessages( src.Text ) )
			{
				var ps = m.Params.Select( p => (Type: GlslComponentScanner.CSharpType( p.Type ), p.Name) ).ToList();
				if ( ps.Any( p => p.Type is null ) || !SyntaxFacts.IsValidIdentifier( m.Name ) ) continue;
				var attr = m.Attribute == "Message" ? "Sandbox.Gpu.Message" : "Sandbox.Gpu.Rpc";
				sb.Append( "  [" ).Append( attr ).Append( "] public void " ).Append( m.Name ).Append( "( " )
					.Append( string.Join( ", ", ps.Select( p => p.Type + " @" + p.Name ) ) ).Append( " ) { }\n" );
			}
			sb.Append( "}\n" );
		}
		return sb.ToString();
	}
}
