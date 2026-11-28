using System.Collections.Immutable;
using System.Composition;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CodeActions;
using Microsoft.CodeAnalysis.CodeFixes;
using Microsoft.CodeAnalysis.CSharp;

namespace GSharp;

/// <summary>
/// "Add f suffix": GPU# floats are C#'s, so 1.0 is a double that doesn't convert to float (CS0664, CS0266, CS1503).
/// Suffixes the unsuffixed floating literals inside the diagnostic's span; fix-all does a document, project or solution.
/// </summary>
[ExportCodeFixProvider( LanguageNames.CSharp, Name = nameof( FloatSuffixCodeFix ) ), Shared]
public sealed class FloatSuffixCodeFix : CodeFixProvider
{
	public const string Title = "Add f suffix (GPU# floats)";

	public override ImmutableArray<string> FixableDiagnosticIds => ImmutableArray.Create( "CS0664", "CS0266", "CS1503" );

	public override FixAllProvider GetFixAllProvider() => WellKnownFixAllProviders.BatchFixer;

	public override async Task RegisterCodeFixesAsync( CodeFixContext context )
	{
		var root = await context.Document.GetSyntaxRootAsync( context.CancellationToken ).ConfigureAwait( false );
		if ( root is null ) return;

		foreach ( var diagnostic in context.Diagnostics )
		{
			if ( !Literals( root, diagnostic ).Any() ) continue;
			context.RegisterCodeFix( CodeAction.Create( Title, ct => Fix( context.Document, diagnostic, ct ), equivalenceKey: Title ), diagnostic );
		}
	}

	static IEnumerable<SyntaxToken> Literals( SyntaxNode root, Diagnostic diagnostic )
	{
		var node = root.FindNode( diagnostic.Location.SourceSpan );
		return node.DescendantTokens().Where( t => t.IsKind( SyntaxKind.NumericLiteralToken ) && t.Value is double
			&& !t.Text.EndsWith( "d", StringComparison.OrdinalIgnoreCase ) && diagnostic.Location.SourceSpan.Contains( t.Span ) );
	}

	static async Task<Document> Fix( Document document, Diagnostic diagnostic, CancellationToken ct )
	{
		var root = await document.GetSyntaxRootAsync( ct ).ConfigureAwait( false );
		var tokens = Literals( root, diagnostic ).ToList();
		var fixedRoot = root.ReplaceTokens( tokens, ( t, _ ) => SyntaxFactory.Literal( t.LeadingTrivia, t.Text + "f", (float)(double)t.Value, t.TrailingTrivia ) );
		return document.WithSyntaxRoot( fixedRoot );
	}
}
