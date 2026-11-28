using System.Collections.Immutable;
using System.Runtime.CompilerServices;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Diagnostics;
using Microsoft.CodeAnalysis.Text;

namespace GSharp;

/// <summary>
/// GPU#'s rules in the IDE: runs the GPU# compiler front end (the same code as gsc) over the project's .gs files and
/// reports what gsc would, at the same spans: GS0001 errors and GS0002 warnings of GPU#'s own rules, GS0003 C# errors
/// that only gsc's compilation has (it references less of .NET than the IDE project). The project's .glsl components,
/// project.json and ProjectSettings/Input.config come in as AdditionalFiles, like gsc reads them from disk.
/// </summary>
[DiagnosticAnalyzer( LanguageNames.CSharp )]
public sealed class GSharpAnalyzer : DiagnosticAnalyzer
{
	const string Category = "GPU#";

	public static readonly DiagnosticDescriptor Rule = new( "GS0001", "Not supported by GPU#", "{0}", Category,
		DiagnosticSeverity.Error, isEnabledByDefault: true, description: "Valid C# that GPU# can't run on the GPU (gsc reports the same error)." );

	public static readonly DiagnosticDescriptor RuleWarning = new( "GS0002", "GPU# warning", "{0}", Category,
		DiagnosticSeverity.Warning, isEnabledByDefault: true );

	public static readonly DiagnosticDescriptor CSharpError = new( "GS0003", "C# error in GPU#", "{0}", Category,
		DiagnosticSeverity.Error, isEnabledByDefault: true, description: "A C# error of the GPU# compiler's own compilation, which references only part of .NET." );

	public override ImmutableArray<DiagnosticDescriptor> SupportedDiagnostics => ImmutableArray.Create( Rule, RuleWarning, CSharpError );

	/// <summary>One GPU# compilation per C# compilation, shared by every document's analysis (and analyzer driver). Weakly
	/// keyed, so it doesn't keep compilations alive (what RS1008 guards against).</summary>
#pragma warning disable RS1008
	static readonly ConditionalWeakTable<Compilation, Lazy<GsResult>> Results = new();
#pragma warning restore RS1008

	public override void Initialize( AnalysisContext context )
	{
		context.ConfigureGeneratedCodeAnalysis( GeneratedCodeAnalysisFlags.None );
		context.EnableConcurrentExecution();
		context.RegisterCompilationStartAction( start =>
		{
			if ( !start.Compilation.SyntaxTrees.Any( IsGs ) ) return;
			var files = start.Options.AdditionalFiles;
			var compilation = start.Compilation;
			var result = Results.GetValue( compilation, c => new Lazy<GsResult>( () => Run( c, files ) ) );
			start.RegisterSemanticModelAction( m =>
			{
				if ( IsGs( m.SemanticModel.SyntaxTree ) ) Report( m, result.Value );
			} );
		} );
	}

	static bool IsGs( SyntaxTree tree ) => tree.FilePath.EndsWith( ".gs", StringComparison.OrdinalIgnoreCase );

	/// <summary>The GPU# compiler over the compilation's .gs texts (unsaved edits included).</summary>
	public static GsResult Run( Compilation compilation, ImmutableArray<AdditionalText> files )
	{
		var project = new GsProject();
		foreach ( var tree in compilation.SyntaxTrees.Where( IsGs ) )
			project.Sources.Add( new GsSource( tree.FilePath, tree.FilePath, tree.GetText().ToString() ) );

		foreach ( var (name, key) in GsProject.DefaultActions ) project.Actions[name] = key;
		AdditionalText inputConfig = null;
		foreach ( var file in files.OrderBy( f => f.Path, StringComparer.Ordinal ) )
		{
			var name = Path.GetFileName( file.Path );
			if ( name.EndsWith( ".glsl", StringComparison.OrdinalIgnoreCase ) )
				project.GlslComponents.Add( new GsSource( file.Path, file.Path, file.GetText()?.ToString() ?? "" ) );
			else if ( name.Equals( "project.json", StringComparison.OrdinalIgnoreCase ) )
				project.ApplyProjectJson( file.GetText()?.ToString() );
			else if ( name.Equals( "Input.config", StringComparison.OrdinalIgnoreCase ) && (inputConfig is null || file.Path.Length > inputConfig.Path.Length) )
				inputConfig = file;
		}
		if ( inputConfig is not null ) project.ApplyInputConfig( inputConfig.GetText()?.ToString() );

		var references = compilation.References.Where( r =>
		{
			var name = Path.GetFileNameWithoutExtension( (r as PortableExecutableReference)?.FilePath ?? r.Display ?? "" );
			return name == "GSharp.Api" || GsCompiler.IsReferencedFramework( name );
		} ).ToList();

		try
		{
			return GsCompiler.Compile( project, references );
		}
		catch ( Exception e )
		{
			var failed = new GsResult();
			failed.Diagnostics.Add( new GsDiagnostic( "", 0, 0, Severity.Warning, $"the GPU# compiler failed: {e.GetType().Name}: {e.Message}" ) );
			return failed;
		}
	}

	static void Report( SemanticModelAnalysisContext context, GsResult result )
	{
		var tree = context.SemanticModel.SyntaxTree;
		var text = tree.GetText( context.CancellationToken );
		HashSet<(string, int)> ideErrors = null;

		foreach ( var d in result.Diagnostics )
		{
			if ( string.IsNullOrEmpty( d.File ) || !d.File.EndsWith( ".gs", StringComparison.OrdinalIgnoreCase ) )
			{
				// not about a .gs position (the compiler failing, a generated declaration): on the first line of each file
				context.ReportDiagnostic( Diagnostic.Create( d.Severity == Severity.Error ? Rule : RuleWarning, Location.Create( tree, default ), d.Message ) );
				continue;
			}
			if ( d.File != tree.FilePath || d.Line < 1 || d.Line > text.Lines.Count ) continue;
			var line = text.Lines[d.Line - 1];
			var start = Math.Min( line.Start + Math.Max( d.Column - 1, 0 ), line.End );
			var span = new TextSpan( start, Math.Max( Math.Min( d.Length, text.Length - start ), 0 ) );
			var location = Location.Create( tree, span );

			if ( d.Id is not null )
			{
				// a C# error: the IDE shows its own, unless only gsc's compilation has it
				if ( d.Severity != Severity.Error ) continue;
				ideErrors ??= new HashSet<(string, int)>( context.SemanticModel.GetDiagnostics( cancellationToken: context.CancellationToken )
					.Concat( context.SemanticModel.SyntaxTree.GetDiagnostics( context.CancellationToken ) )
					.Select( x => (x.Id, x.Location.GetLineSpan().StartLinePosition.Line + 1) ) );
				if ( !ideErrors.Contains( (d.Id, d.Line) ) ) context.ReportDiagnostic( Diagnostic.Create( CSharpError, location, d.Message ) );
				continue;
			}

			context.ReportDiagnostic( Diagnostic.Create( d.Severity == Severity.Error ? Rule : RuleWarning, location, d.Message ) );
		}
	}
}
