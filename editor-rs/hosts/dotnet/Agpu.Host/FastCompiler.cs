using System.Collections.Concurrent;
using System.Collections.Immutable;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.Loader;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.Diagnostics;
using Microsoft.CodeAnalysis.Emit;
using Microsoft.CodeAnalysis.Text;

namespace Agpu.Host;

/// <summary>What MSBuild gave the compiler the last time it built a plugin: obj/agpu.compile.txt, written by Agpu.Plugin.props.</summary>
sealed class CompileInputs
{
	public string File = "", Assembly = "", Lang = "", Nullable = "";
	public bool Unsafe, Optimize, Checked, Globbed, HasGlobbed;
	public DateTime Stamp;
	public int Resources;
	public readonly List<string> Defines = new(), NoWarn = new(), References = new(), Sources = new(), Analyzers = new();

	public static CompileInputs? Read( string file )
	{
		if ( !System.IO.File.Exists( file ) ) return null;
		var c = new CompileInputs { File = file };
		foreach ( var line in System.IO.File.ReadLines( file ) )
		{
			var eq = line.IndexOf( '=' );
			if ( eq < 0 ) continue;
			var value = line[( eq + 1 )..];
			switch ( line[..eq] )
			{
				case "assembly": c.Assembly = value; break;
				case "lang": c.Lang = value; break;
				case "nullable": c.Nullable = value; break;
				case "unsafe": c.Unsafe = value.Equals( "true", StringComparison.OrdinalIgnoreCase ); break;
				case "optimize": c.Optimize = value.Equals( "true", StringComparison.OrdinalIgnoreCase ); break;
				case "checked": c.Checked = value.Equals( "true", StringComparison.OrdinalIgnoreCase ); break;
				case "globbed": c.Globbed = value == "true"; c.HasGlobbed = true; break;
				case "resources": int.TryParse( value, out c.Resources ); break;
				case "define": c.Defines.AddRange( value.Split( ';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries ) ); break;
				case "nowarn": c.NoWarn.AddRange( value.Split( [';', ','], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries ) ); break;
				case "ref": c.References.Add( value ); break;
				case "src": c.Sources.Add( value ); break;
				case "analyzer": c.Analyzers.Add( value ); break;
			}
		}
		c.Stamp = System.IO.File.GetLastWriteTimeUtc( file );
		return c.Assembly == "" ? null : c;
	}

	/// <summary>The project's own .cs files as the SDK's default glob sees them: everything under the folder but bin/ and obj/.</summary>
	public static List<string> Glob( string dir )
	{
		var found = new List<string>();
		foreach ( var file in Directory.EnumerateFiles( dir, "*.cs", SearchOption.AllDirectories ) )
			if ( IsOwn( dir, file ) ) found.Add( file );
		found.Sort( StringComparer.Ordinal );
		return found;
	}

	public static bool IsOwn( string dir, string file )
	{
		if ( !file.StartsWith( dir + Path.DirectorySeparatorChar, StringComparison.Ordinal ) ) return false;
		var rel = file[( dir.Length + 1 )..];
		return !rel.StartsWith( "bin" + Path.DirectorySeparatorChar ) && !rel.StartsWith( "obj" + Path.DirectorySeparatorChar );
	}

	/// <summary>
	/// Whether the host may compile this project itself: plain C# sources picked up by the default glob (so a file
	/// added later is found without asking MSBuild) and nothing MSBuild has to produce at each build.
	/// </summary>
	public bool Fast => Globbed && Resources == 0;

	/// <summary>Called right after an MSBuild build: notes whether the compiled sources are exactly the default glob.</summary>
	public void MarkGlobbed( string dir )
	{
		var own = Sources.Where( s => IsOwn( dir, s ) ).OrderBy( s => s, StringComparer.Ordinal );
		Globbed = own.SequenceEqual( Glob( dir ) );
		HasGlobbed = true;
		System.IO.File.AppendAllText( File, $"globbed={( Globbed ? "true" : "false" )}\n" );
		Stamp = System.IO.File.GetLastWriteTimeUtc( File );
	}
}

/// <summary>
/// Finds the .NET SDK's Roslyn and makes its assemblies loadable. Kept apart from <see cref="FastCompiler"/>, which
/// cannot even be loaded before this has run (its members use the compiler's types).
/// </summary>
static class RoslynLocator
{
	static string? s_roslynDir;
	static int s_hooked;

	/// <summary>The SDK folder with Microsoft.CodeAnalysis.CSharp.dll, or null: then plugins are built with `dotnet build` only.</summary>
	public static string? RoslynDir()
	{
		if ( s_roslynDir != null ) return s_roslynDir == "" ? null : s_roslynDir;
		string? found = null;
		// The SDK the host was built with.
		foreach ( var m in typeof( RoslynLocator ).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>() )
			if ( m.Key == "RoslynDir" && m.Value is { } v && File.Exists( Path.Combine( v, "Microsoft.CodeAnalysis.CSharp.dll" ) ) ) found = v;
		// Otherwise the newest SDK beside the running dotnet.
		if ( found == null && Path.GetDirectoryName( Environment.ProcessPath ) is { } root && Directory.Exists( Path.Combine( root, "sdk" ) ) )
			found = Directory.GetDirectories( Path.Combine( root, "sdk" ) )
				.Select( d => Path.Combine( d, "Roslyn", "bincore" ) )
				.Where( d => File.Exists( Path.Combine( d, "Microsoft.CodeAnalysis.CSharp.dll" ) ) )
				.OrderByDescending( d => d, StringComparer.Ordinal ).FirstOrDefault();
		s_roslynDir = found ?? "";
		if ( found != null && Interlocked.Exchange( ref s_hooked, 1 ) == 0 )
		{
			// The compiler's assemblies are not next to the host: resolve them from the SDK when first needed.
			AssemblyLoadContext.Default.Resolving += ( context, name ) =>
			{
				if ( name.Name == null || !name.Name.StartsWith( "Microsoft.CodeAnalysis", StringComparison.Ordinal ) ) return null;
				var path = Path.Combine( found, name.Name + ".dll" );
				return File.Exists( path ) ? context.LoadFromAssemblyPath( path ) : null;
			};
		}
		return found;
	}

	public static bool Available => Environment.GetEnvironmentVariable( "AGPU_DOTNET_FAST" ) != "0" && RoslynDir() != null;
}

/// <summary>
/// Compiles a plugin inside the host with the .NET SDK's own Roslyn, from the inputs MSBuild recorded. A warm compile
/// of a small plugin takes tens of milliseconds (against well over a second for `dotnet build`), because nothing
/// starts: the compiler is loaded and jitted, the reference assemblies are read once, unchanged files are not parsed
/// again, and source generators keep their caches.
/// </summary>
static class FastCompiler
{
	public sealed record Result( bool Ok, byte[] Assembly, byte[] Pdb, string Error );

	/// <summary>What is kept per plugin between compiles.</summary>
	public sealed class Cache
	{
		public readonly Dictionary<string, (DateTime time, long size, SyntaxTree tree)> Trees = new();
		public GeneratorDriver? Generators;
		public string GeneratorKey = "";
	}

	static readonly ConcurrentDictionary<string, (DateTime time, MetadataReference reference)> References = new();
	static readonly ConcurrentDictionary<string, ImmutableArray<ISourceGenerator>> GeneratorsOf = new();
	/// <summary>Compiles the project's sources as they are now. Never throws for errors in the sources.</summary>
	public static Result Compile( CompileInputs inputs, string dir, Cache cache )
	{
		LanguageVersion version = LanguageVersion.Default;
		if ( inputs.Lang != "" ) LanguageVersionFacts.TryParse( inputs.Lang, out version );
		var parse = new CSharpParseOptions( version, DocumentationMode.None, SourceCodeKind.Regular, inputs.Defines );

		// Sources: what MSBuild generated (obj/) or was given from elsewhere, plus the project's own files as they are now.
		var files = inputs.Sources.Where( s => !CompileInputs.IsOwn( dir, s ) && File.Exists( s ) ).ToList();
		files.AddRange( CompileInputs.Glob( dir ) );
		var trees = new List<SyntaxTree>( files.Count );
		var seen = new HashSet<string>();
		foreach ( var file in files )
		{
			if ( !seen.Add( file ) ) continue;
			var info = new FileInfo( file );
			if ( cache.Trees.TryGetValue( file, out var had ) && had.time == info.LastWriteTimeUtc && had.size == info.Length && had.tree.Options.Equals( parse ) )
			{
				trees.Add( had.tree );
				continue;
			}
			using var stream = File.OpenRead( file );
			var tree = CSharpSyntaxTree.ParseText( SourceText.From( stream, canBeEmbedded: false ), parse, file );
			cache.Trees[file] = (info.LastWriteTimeUtc, info.Length, tree);
			trees.Add( tree );
		}
		foreach ( var gone in cache.Trees.Keys.Where( k => !seen.Contains( k ) ).ToList() ) cache.Trees.Remove( gone );

		var references = new List<MetadataReference>( inputs.References.Count );
		foreach ( var path in inputs.References )
		{
			if ( !File.Exists( path ) ) return new( false, [], [], $"a referenced assembly is missing: {path}" );
			var time = File.GetLastWriteTimeUtc( path );
			if ( !References.TryGetValue( path, out var r ) || r.time != time )
				References[path] = r = (time, MetadataReference.CreateFromFile( path ));
			references.Add( r.reference );
		}

		var nullable = inputs.Nullable.ToLowerInvariant() switch
		{
			"enable" => NullableContextOptions.Enable,
			"warnings" => NullableContextOptions.Warnings,
			"annotations" => NullableContextOptions.Annotations,
			_ => NullableContextOptions.Disable,
		};
		var suppressed = inputs.NoWarn.Select( id => new KeyValuePair<string, ReportDiagnostic>( int.TryParse( id, out var n ) ? $"CS{n:0000}" : id, ReportDiagnostic.Suppress ) );
		var options = new CSharpCompilationOptions( OutputKind.DynamicallyLinkedLibrary,
			optimizationLevel: inputs.Optimize ? OptimizationLevel.Release : OptimizationLevel.Debug,
			allowUnsafe: inputs.Unsafe, checkOverflow: inputs.Checked, nullableContextOptions: nullable,
			deterministic: true, concurrentBuild: true,
			specificDiagnosticOptions: suppressed, assemblyIdentityComparer: DesktopAssemblyIdentityComparer.Default );
		Compilation compilation = CSharpCompilation.Create( inputs.Assembly, trees, references, options );

		// Source generators the project uses (the framework's own: JSON, regular expressions, interop; and any from packages).
		var generators = Generators( inputs );
		var problems = ImmutableArray<Diagnostic>.Empty;
		if ( generators.Length > 0 )
		{
			var key = string.Join( "|", inputs.Analyzers ) + "|" + inputs.Lang + "|" + string.Join( ";", inputs.Defines );
			if ( cache.Generators == null || cache.GeneratorKey != key )
			{
				cache.Generators = CSharpGeneratorDriver.Create( generators, parseOptions: parse );
				cache.GeneratorKey = key;
			}
			cache.Generators = cache.Generators.RunGeneratorsAndUpdateCompilation( compilation, out compilation, out problems );
		}

		using var pe = new MemoryStream();
		using var pdb = new MemoryStream();
		var emitted = compilation.Emit( pe, pdb, options: new EmitOptions( debugInformationFormat: DebugInformationFormat.PortablePdb ) );
		if ( emitted.Success ) return new( true, pe.ToArray(), pdb.ToArray(), "" );

		var lines = new List<string>();
		foreach ( var d in problems.Concat( emitted.Diagnostics ) )
		{
			if ( d.Severity != DiagnosticSeverity.Error || d.IsSuppressed ) continue;
			var at = d.Location.GetLineSpan();
			var where = at.Path is { Length: > 0 } p ? $"{Path.GetRelativePath( dir, p )}({at.StartLinePosition.Line + 1},{at.StartLinePosition.Character + 1}): " : "";
			var line = $"{where}error {d.Id}: {d.GetMessage()}";
			if ( !lines.Contains( line ) ) lines.Add( line );
			if ( lines.Count == 8 ) break;
		}
		return new( false, [], [], lines.Count > 0 ? string.Join( "\n", lines ) : "the compiler failed without an error message" );
	}

	static ImmutableArray<ISourceGenerator> Generators( CompileInputs inputs )
	{
		var all = ImmutableArray.CreateBuilder<ISourceGenerator>();
		foreach ( var path in inputs.Analyzers )
		{
			all.AddRange( GeneratorsOf.GetOrAdd( path, static p =>
			{
				try
				{
					// Reads the assembly's metadata first and loads it only if it has generators (most are plain analyzers).
					return File.Exists( p ) ? new AnalyzerFileReference( p, Loader.Instance ).GetGenerators( LanguageNames.CSharp ) : [];
				}
				catch ( Exception e )
				{
					Program.Log( $"source generators of {Path.GetFileName( p )} are not used: {e.Message}" );
					return [];
				}
			} ) );
		}
		return all.ToImmutable();
	}

	sealed class Loader : IAnalyzerAssemblyLoader
	{
		public static readonly Loader Instance = new();
		public void AddDependencyLocation( string fullPath ) { }
		public Assembly LoadFromPath( string fullPath ) => AssemblyLoadContext.Default.LoadFromAssemblyPath( fullPath );
	}
}
