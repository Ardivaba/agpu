using Microsoft.CodeAnalysis;

namespace GSharp;

/// <summary>
/// Declares the project's .glsl components to the IDE compilation (from the AdditionalFiles), exactly as gsc declares
/// them to its own: .gs code that reads a GLSL component's fields or sends it messages binds in the IDE too.
/// </summary>
[Generator( LanguageNames.CSharp )]
public sealed class GlslComponentsGenerator : IIncrementalGenerator
{
	public void Initialize( IncrementalGeneratorInitializationContext context )
	{
		var glsl = context.AdditionalTextsProvider
			.Where( f => f.Path.EndsWith( ".glsl", StringComparison.OrdinalIgnoreCase ) )
			.Select( ( f, ct ) => (f.Path, Text: f.GetText( ct )?.ToString() ?? "") )
			.Collect();

		context.RegisterSourceOutput( glsl, ( spc, files ) =>
		{
			var project = new GsProject();
			foreach ( var (path, text) in files.OrderBy( f => f.Path, StringComparer.Ordinal ) )
				project.GlslComponents.Add( new GsSource( path, path, text ) );
			var source = GsCompiler.InteropDeclarations( project );
			if ( source.Length > 0 ) spc.AddSource( "GlslComponents.g.cs", source );
		} );
	}
}
