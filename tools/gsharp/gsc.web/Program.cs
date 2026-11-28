using System.Collections.Immutable;
using System.Reflection;
using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.CodeAnalysis;

// gsc.web — the GPU# compiler in a web page (web/playground/gsc/gsc.js loads it).
//
//   GscWeb.Compile( filesJson ) -> resultJson, synchronous.
//       filesJson: the project's files, path (relative to the project folder, '/' separators) -> text:
//           { "Code/Spinner.gs": "...", "Code/Glow.glsl": "...", "project.json": "...", "ProjectSettings/Input.config": "..." }
//       What gsc reads from a project folder natively (GsProject.Load) is read from this map: the .gs, .gsx, .glsl and
//       .css files of the code folder (project.json sgpu.components, default "Code"; folders and files starting with
//       '.' are skipped), project.json and Input.config. A path is shown (in #line and diagnostics) as it is given.
//       Options ride along under the key "?": { "code": "Code" } names the code folder.
//       resultJson: { ok, version, hash, outputs: [{ type, source, glsl }],
//                     diagnostics: [{ file, line, column, severity, message, length, id }],
//                     diagnosticsText, manifest }
//       diagnosticsText and manifest are byte for byte what native gsc writes to diagnostics.txt and manifest.json.

namespace GSharp.Web;

public static partial class GscWeb
{
	public static void Main() { }

	// one thread in the page: Roslyn must not hand work to others and wait for them
	static GscWeb() => GsCompiler.ConcurrentBuild = false;

	static ImmutableArray<MetadataReference> _references;

	/// <summary>The stub API and the .NET reference set, from the embedded bytes (kept across compilations).</summary>
	static ImmutableArray<MetadataReference> References
	{
		get
		{
			if ( !_references.IsDefault ) return _references;
			var asm = typeof( GscWeb ).Assembly;
			var list = new List<MetadataReference>();
			// GSharp.Api last, as in GsCompiler.References
			foreach ( var name in asm.GetManifestResourceNames().Where( n => n.StartsWith( "ref/", StringComparison.Ordinal ) )
				.OrderBy( n => n == "ref/GSharp.Api.dll" ? 1 : 0 ).ThenBy( n => n, StringComparer.Ordinal ) )
			{
				using var s = asm.GetManifestResourceStream( name );
				var bytes = new byte[s.Length];
				s.ReadExactly( bytes );
				list.Add( MetadataReference.CreateFromImage( bytes, filePath: name[4..] ) );
			}
			_references = list.ToImmutableArray();
			return _references;
		}
	}

	[JSExport]
	public static string Version() => GsCompiler.Version;

	/// <summary>Loads the references and runs one small compilation, so the first real one is not the slowest.</summary>
	[JSExport]
	public static void Warm()
	{
		var p = new GsProject();
		foreach ( var (n, k) in GsProject.DefaultActions ) p.Actions[n] = k;
		p.Sources.Add( new GsSource( "Code/Warm.gs", "Code/Warm.gs",
			"public class Warm : GpuComponent\n{\n\t[Property] public float Speed { get; set; } = 1f;\n\t[State] public float Angle { get; set; }\n\tpublic override void OnUpdate()\n\t{\n\t\tAngle += Speed * Time.Delta;\n\t\tWorldPosition = new Vector3( MathF.Cos( Angle ), 0f, MathF.Sin( Angle ) );\n\t}\n}\n" ) );
		GsCompiler.Compile( p, References );
	}

	[JSExport]
	public static string Compile( string filesJson )
	{
		try
		{
			return Run( filesJson ).ToJsonString();
		}
		catch ( Exception e )
		{
			var text = "error: gsc: " + e.Message.Replace( '\n', ' ' ) + "\n";
			return new JsonObject
			{
				["ok"] = false,
				["version"] = GsCompiler.Version,
				["outputs"] = new JsonArray(),
				["diagnostics"] = new JsonArray( new JsonObject { ["file"] = "", ["line"] = 0, ["column"] = 0, ["severity"] = "error", ["message"] = "gsc: " + e.Message.Replace( '\n', ' ' ), ["length"] = 0, ["id"] = null } ),
				["diagnosticsText"] = text,
				["detail"] = e.ToString(),
			}.ToJsonString();
		}
	}

	/// <summary>GsProject.Load, from a map of files instead of a folder.</summary>
	public static GsProject Load( IEnumerable<KeyValuePair<string, string>> files, string codeDir )
	{
		var map = new Dictionary<string, string>( StringComparer.Ordinal );
		// File.ReadAllText drops a byte order mark; text read in JavaScript may still carry it
		foreach ( var f in files ) map[f.Key.Replace( '\\', '/' ).TrimStart( '/' )] = f.Value.Length > 0 && f.Value[0] == '\uFEFF' ? f.Value[1..] : f.Value;

		map.TryGetValue( "project.json", out var projectJson );
		if ( codeDir is null && projectJson is not null )
		{
			try { codeDir = (string)JsonNode.Parse( projectJson, documentOptions: new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true } )?["sgpu"]?["components"]; } catch { }
		}
		codeDir = (codeDir ?? "Code").Replace( '\\', '/' ).Trim( '/' );
		var prefix = codeDir.Length == 0 || codeDir == "." ? "" : codeDir + "/";

		var p = new GsProject();
		// the order of Directory.EnumerateFiles( codeDir ) sorted by ordinal full path
		foreach ( var (path, text) in map.Where( f => f.Key.StartsWith( prefix, StringComparison.Ordinal ) ).OrderBy( f => f.Key, StringComparer.Ordinal ) )
		{
			var rel = path[prefix.Length..];
			if ( rel.Split( '/' ).Any( s => s.StartsWith( '.' ) ) ) continue;
			var ext = Path.GetExtension( path );
			var list = ext.Equals( ".gs", StringComparison.OrdinalIgnoreCase ) ? p.Sources
				: ext.Equals( ".glsl", StringComparison.OrdinalIgnoreCase ) ? p.GlslComponents
				: ext.Equals( ".gsx", StringComparison.OrdinalIgnoreCase ) ? p.GsxSources
				: ext.Equals( ".css", StringComparison.OrdinalIgnoreCase ) ? p.Stylesheets : null;
			list?.Add( new GsSource( "/" + path, path, text ) );
		}

		foreach ( var (name, key) in GsProject.DefaultActions ) p.Actions[name] = key;
		// ProjectSettings/Input.config of the project, or of its parent (for a gpu/ subfolder)
		if ( map.TryGetValue( "ProjectSettings/Input.config", out var input ) || map.TryGetValue( "../ProjectSettings/Input.config", out input ) )
			p.ApplyInputConfig( input );
		if ( projectJson is not null ) p.ApplyProjectJson( projectJson );
		return p;
	}

	static JsonObject Run( string filesJson )
	{
		var files = new List<KeyValuePair<string, string>>();
		string codeDir = null;
		foreach ( var (key, value) in JsonNode.Parse( filesJson ).AsObject() )
		{
			if ( key == "?" ) { codeDir = (string)value?["code"]; continue; }
			if ( value is JsonValue v && v.TryGetValue<string>( out var text ) ) files.Add( new( key, text ) );
		}

		var p = Load( files, codeDir );
		var result = GsCompiler.Compile( p, References );

		// the same manifest native gsc writes (gsc/Program.cs Run)
		var diag = new StringBuilder();
		foreach ( var d in result.Diagnostics ) diag.Append( d ).Append( '\n' );
		var hash = p.Hash();
		var manifest = new JsonObject
		{
			["version"] = GsCompiler.Version,
			["hash"] = hash,
			["ok"] = result.Success,
			["diagnostics"] = diag.ToString(),
		};
		var types = new JsonArray();
		var outputs = new JsonArray();
		if ( result.Success )
		{
			foreach ( var o in result.Outputs )
			{
				types.Add( new JsonObject { ["name"] = o.TypeName, ["source"] = o.SourceShown } );
				outputs.Add( new JsonObject { ["type"] = o.TypeName, ["source"] = o.SourceShown, ["glsl"] = o.Glsl } );
			}
		}
		manifest["types"] = types;

		var diagnostics = new JsonArray();
		foreach ( var d in result.Diagnostics )
		{
			diagnostics.Add( new JsonObject
			{
				["file"] = d.File ?? "",
				["line"] = d.Line,
				["column"] = d.Column,
				["severity"] = d.Severity == Severity.Error ? "error" : "warning",
				["message"] = d.Message,
				["length"] = d.Length,
				["id"] = d.Id,
			} );
		}

		return new JsonObject
		{
			["ok"] = result.Success,
			["version"] = GsCompiler.Version,
			["hash"] = hash,
			["outputs"] = outputs,
			["diagnostics"] = diagnostics,
			["diagnosticsText"] = diag.ToString(),
			["manifest"] = manifest.ToJsonString( new JsonSerializerOptions { WriteIndented = true } ),
		};
	}
}
