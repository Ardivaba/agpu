using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using GSharp;

// gsc — the GPU# compiler.
//
//   gsc <codeDir> --out <dir> [--shown-prefix Code/] [--project <projectDir>] [--root <library>=<codeDir>]... [--no-libraries]
//       Compiles every .gs and .gsx under codeDir; writes <dir>/<Type>.glsl per component, <dir>/manifest.json and, on
//       success, <dir>/ok. Diagnostics go to stdout as "file:line:col: error: message". Exit 0 ok, 1 errors, 2 usage.
//       Libraries: the Code folders of the libraries a project uses compile together with codeDir. Without --root they
//       are read from <projectDir>/.sgpu/libraries.json (written by `agpu resolve`); --no-libraries compiles codeDir alone.
//   gsc --server
//       Persistent mode (keeps Roslyn warm): one JSON request per stdin line
//       {"code": dir, "out": dir, "shown": "Code/", "project": dir, "roots": [{"name", "dir"}] (optional, as --root)}, one JSON reply per line on stdout
//       {"ok": bool, "diagnostics": "...", "types": [...]}. An empty line, EOF or a minute without requests ends it.
//   gsc --check <file.gs>...    Compile files and print diagnostics + GLSL to stdout (debugging).
//   gsc --api                   Print the path of the stub API assembly (GSharp.Api.dll) for IDE projects.

namespace GSharp.Cli;

static class Program
{
	static int Main( string[] args )
	{
		Console.OutputEncoding = new UTF8Encoding( false );
		if ( args.Length == 0 ) return Usage();
		if ( args[0] == "--api" ) { Console.WriteLine( GsCompiler.ApiAssemblyPath ); return 0; }
		if ( args[0] == "--server" ) return Server();
		if ( args[0] == "--check" ) return Check( args.Skip( 1 ).ToArray() );
		if ( args[0] == "--version" ) { Console.WriteLine( GsCompiler.Version ); return 0; }

		string code = null, outDir = null, shown = null, project = null;
		List<GsRoot> roots = null;
		for ( int i = 0; i < args.Length; i++ )
		{
			switch ( args[i] )
			{
				case "--out": outDir = args[++i]; break;
				case "--shown-prefix": shown = args[++i]; break;
				case "--project": project = args[++i]; break;
				case "--no-libraries": roots ??= new(); break;
				case "--root":
					{
						var parts = args[++i].Split( '=', 2 );
						if ( parts.Length != 2 ) return Usage();
						( roots ??= new() ).Add( new GsRoot( parts[0], parts[1] ) );
						break;
					}
				default: code = args[i]; break;
			}
		}
		if ( code is null || outDir is null ) return Usage();
		var r = Run( code, outDir, shown ?? "Code/", project, roots );
		Console.Write( r.Diagnostics );
		return r.Ok ? 0 : 1;
	}

	static int Usage()
	{
		Console.Error.WriteLine( "usage: gsc <codeDir> --out <dir> [--shown-prefix Code/] [--project <dir>] [--root <library>=<codeDir>]... [--no-libraries] | --server | --check [--lowered] <file.gs|.gsx|.css>... | --api" );
		return 2;
	}

	sealed record RunResult( bool Ok, string Diagnostics, List<string> Types );

	static RunResult Run( string code, string outDir, string shown, string project, List<GsRoot> roots = null )
	{
		var p = GsProject.Load( code, shown, project, roots );
		var result = GsCompiler.Compile( p );
		var diag = new StringBuilder();
		foreach ( var d in result.Diagnostics ) diag.Append( d ).Append( '\n' );

		// write into a temporary folder, then swap it in: readers never see a half-written output
		var tmp = outDir.TrimEnd( '/', '\\' ) + ".tmp" + Environment.ProcessId;
		if ( Directory.Exists( tmp ) ) Directory.Delete( tmp, true );
		Directory.CreateDirectory( tmp );
		var manifest = new JsonObject
		{
			["version"] = GsCompiler.Version,
			["hash"] = p.Hash(),
			["ok"] = result.Success,
			["diagnostics"] = diag.ToString(),
		};
		var types = new JsonArray();
		if ( result.Success )
		{
			foreach ( var o in result.Outputs )
			{
				File.WriteAllText( Path.Combine( tmp, o.TypeName + ".glsl" ), o.Glsl, new UTF8Encoding( false ) );
				types.Add( new JsonObject { ["name"] = o.TypeName, ["source"] = o.SourceShown } );
			}
		}
		manifest["types"] = types;
		File.WriteAllText( Path.Combine( tmp, "manifest.json" ), manifest.ToJsonString( new JsonSerializerOptions { WriteIndented = true } ) );
		File.WriteAllText( Path.Combine( tmp, "diagnostics.txt" ), diag.ToString() );
		if ( result.Success ) File.WriteAllText( Path.Combine( tmp, "ok" ), GsCompiler.Version );
		try
		{
			if ( Directory.Exists( outDir ) ) Directory.Delete( outDir, true );
			Directory.CreateDirectory( Path.GetDirectoryName( Path.GetFullPath( outDir ) ) );
			Directory.Move( tmp, outDir );
		}
		catch ( IOException )
		{
			// another compiler finished the same output first: keep theirs
			if ( Directory.Exists( tmp ) ) Directory.Delete( tmp, true );
		}
		return new RunResult( result.Success, diag.ToString(), result.Outputs.Select( o => o.TypeName ).ToList() );
	}

	static int Server()
	{
		using var stdin = new StreamReader( Console.OpenStandardInput(), Encoding.UTF8 );
		using var stdout = new StreamWriter( Console.OpenStandardOutput(), new UTF8Encoding( false ) ) { AutoFlush = true, NewLine = "\n" };
		_ = GsCompiler.References;   // warm up
									 // exits after a minute without requests: the engine restarts it when needed, and an idle server doesn't keep
									 // build/gsharp/*.dll locked against rebuilds
		while ( true )
		{
			var read = stdin.ReadLineAsync();
			if ( !read.Wait( TimeSpan.FromSeconds( 60 ) ) ) break;
			var line = read.Result;
			if ( string.IsNullOrEmpty( line ) ) break;
			JsonObject reply;
			try
			{
				var req = JsonNode.Parse( line );
				var roots = req["roots"] is JsonArray list ? list.Select( x => new GsRoot( (string)x["name"], (string)x["dir"] ) ).ToList() : null;
				var r = Run( (string)req["code"], (string)req["out"], (string)req["shown"] ?? "Code/", (string)req["project"], roots );
				reply = new JsonObject { ["ok"] = r.Ok, ["diagnostics"] = r.Diagnostics, ["types"] = new JsonArray( r.Types.Select( t => (JsonNode)t ).ToArray() ) };
			}
			catch ( Exception e )
			{
				reply = new JsonObject { ["ok"] = false, ["diagnostics"] = "error: gsc: " + e.Message.Replace( '\n', ' ' ) + "\n" };
			}
			stdout.WriteLine( reply.ToJsonString() );
		}
		return 0;
	}

	static int Check( string[] files )
	{
		var p = new GsProject();
		bool lowered = files.Contains( "--lowered" );
		foreach ( var f in files.Where( f => f != "--lowered" ) )
		{
			var source = new GsSource( Path.GetFullPath( f ), f.Replace( '\\', '/' ), File.ReadAllText( f ) );
			var list = Path.GetExtension( f ).ToLowerInvariant() switch { ".gsx" => p.GsxSources, ".css" => p.Stylesheets, ".glsl" => p.GlslComponents, _ => p.Sources };
			list.Add( source );
		}
		foreach ( var (n, k) in GsProject.DefaultActions ) p.Actions[n] = k;
		if ( lowered )
		{
			// the GPU# a .gsx file becomes (with the #line directives that map it back)
			var diagnostics = new List<GsDiagnostic>();
			foreach ( var s in GSharp.Gsx.GsxFrontend.Lower( p, diagnostics ) ) { Console.WriteLine( $"// ===== {s.Shown}" ); Console.WriteLine( s.Text ); }
			foreach ( var d in diagnostics ) Console.WriteLine( d );
			return diagnostics.Any( d => d.Severity == Severity.Error ) ? 1 : 0;
		}
		var r = GsCompiler.Compile( p );
		foreach ( var d in r.Diagnostics ) Console.WriteLine( d );
		foreach ( var o in r.Outputs ) { Console.WriteLine( $"// ===== {o.TypeName}.glsl" ); Console.WriteLine( o.Glsl ); }
		return r.Success ? 0 : 1;
	}
}
