using System.Diagnostics;
using System.Runtime.CompilerServices;

namespace Agpu.Host;

/// <summary>
/// Builds a plugin's project. Two ways, the result is the same bin/agpu/&lt;AssemblyName&gt;.dll:
/// <list type="bullet">
/// <item><b>dotnet build</b> (MSBuild): restores the NuGet packages, compiles, copies the dependencies and writes the
/// .deps.json. Used the first time and whenever the project file changed. It also records what the compiler was
/// given (obj/agpu.compile.txt).</item>
/// <item><b>Roslyn in the host</b>: for a source edit, the SDK's own compiler runs inside this process on those
/// recorded inputs (<see cref="FastCompiler"/>). Tens of milliseconds, no child process, nothing left running.</item>
/// </list>
/// </summary>
static class Builder
{
	public sealed record Result( bool Ok, string Assembly, string Error, long Ms, string How );

	static readonly string Dotnet = Environment.ProcessPath ?? "dotnet";
	static readonly string SdkDir = Path.GetFullPath( Environment.GetEnvironmentVariable( "AGPU_SDK_DOTNET" )
		?? Path.Combine( AppContext.BaseDirectory, "..", "..", "..", "sdk", "dotnet" ) );

	public static Result Build( Slot slot, bool force )
	{
		lock ( slot.BuildLock )
		{
			var project = FindProject( slot );
			if ( project == null ) return new( false, "", $"no .csproj in {slot.Dir}", 0, "" );
			var assembly = Path.Combine( slot.Dir, "bin", "agpu", Path.GetFileNameWithoutExtension( project ) + ".dll" );
			var inputsFile = Path.Combine( slot.Dir, "obj", "agpu.compile.txt" );
			var projectChanged = ProjectChanged( slot.Dir, inputsFile );
			if ( !projectChanged ) slot.Inputs = Inputs( slot, inputsFile );
			if ( !projectChanged && slot.Inputs != null ) assembly = Path.Combine( slot.Dir, "bin", "agpu", slot.Inputs.Assembly + ".dll" );
			if ( !force && !projectChanged && IsFresh( slot.Dir, assembly ) ) return new( true, assembly, "", 0, "up to date" );

			var watch = Stopwatch.StartNew();
			if ( !projectChanged && slot.Inputs is { Fast: true } inputs && RoslynLocator.Available && File.Exists( Path.ChangeExtension( assembly, ".deps.json" ) ) )
			{
				var (ok, error) = InProcess( slot, inputs, assembly );
				var took = watch.ElapsedMilliseconds;
				if ( ok ) Program.Log( $"{slot.Id}: compiled in {took} ms (Roslyn in the host)" );
				return new( ok, assembly, error, took, "roslyn in the host" );
			}
			return MsBuild( slot, project, assembly, inputsFile, watch );
		}
	}

	/// <summary>
	/// After host.init: compiles the plugin once in the background and throws the result away, so the compiler is
	/// loaded, jitted and has its caches when the first edit comes. Without it the first reload pays for that.
	/// </summary>
	public static void WarmUp( Slot slot )
	{
		if ( Environment.GetEnvironmentVariable( "AGPU_WARM" ) == "0" ) return;
		var thread = new Thread( () =>
		{
			try
			{
				lock ( slot.BuildLock )
				{
					var inputsFile = Path.Combine( slot.Dir, "obj", "agpu.compile.txt" );
					if ( ProjectChanged( slot.Dir, inputsFile ) ) return;
					slot.Inputs = Inputs( slot, inputsFile );
					if ( slot.Inputs is not { Fast: true } inputs || !RoslynLocator.Available ) return;
					var watch = Stopwatch.StartNew();
					Compile( slot, inputs, write: null );
					Program.Log( $"{slot.Id}: compiler warmed up in {watch.ElapsedMilliseconds} ms" );
				}
			}
			catch ( Exception e ) { Program.Log( $"{slot.Id}: warm-up: {e.Message}" ); }
		} ) { IsBackground = true, Priority = ThreadPriority.BelowNormal, Name = $"warm-up {slot.Id}" };
		thread.Start();
	}

	static (bool ok, string error) InProcess( Slot slot, CompileInputs inputs, string assembly )
	{
		try { return Compile( slot, inputs, assembly ); }
		catch ( Exception e )
		{
			// The compiler itself failed (not the sources): say so; the next reload after a project change goes through MSBuild.
			Program.Log( $"{slot.Id}: the in-process compiler failed: {e}" );
			return (false, $"the in-process compiler failed: {e.GetType().Name}: {e.Message} (set AGPU_DOTNET_FAST=0 to build with dotnet build only)");
		}
	}

	// The only method that touches FastCompiler: the compiler's assemblies are loaded when this is first jitted.
	[MethodImpl( MethodImplOptions.NoInlining )]
	static (bool ok, string error) Compile( Slot slot, CompileInputs inputs, string? write )
	{
		var cache = (FastCompiler.Cache)( slot.CompilerCache ??= new FastCompiler.Cache() );
		var result = FastCompiler.Compile( inputs, slot.Dir, cache );
		if ( !result.Ok ) return (false, result.Error);
		if ( write != null )
		{
			// To disk as well, so the next start of the host finds an up-to-date assembly and builds nothing.
			File.WriteAllBytes( Path.ChangeExtension( write, ".pdb" ), result.Pdb );
			File.WriteAllBytes( write, result.Assembly );
		}
		return (true, "");
	}

	static Result MsBuild( Slot slot, string project, string assembly, string inputsFile, Stopwatch watch )
	{
		var args = new List<string> { "build", project, "-nologo", "-v:q", "-clp:NoSummary;ErrorsOnly", "-nodeReuse:false" };
		// No compiler server or MSBuild nodes are left behind unless asked for.
		var server = Environment.GetEnvironmentVariable( "AGPU_DOTNET_BUILD_SERVER" ) == "1";
		args.Add( $"-p:UseSharedCompilation={( server ? "true" : "false" )}" );
		if ( server ) UsedServer = true;
		// Packages are restored only when the project file changed since the last restore.
		var assets = Path.Combine( slot.Dir, "obj", "project.assets.json" );
		if ( File.Exists( assets ) && File.GetLastWriteTimeUtc( assets ) >= File.GetLastWriteTimeUtc( project ) ) args.Add( "--no-restore" );
		// The SDK is built with the host; skip checking it on every build.
		if ( File.Exists( Path.Combine( SdkDir, "bin", "Debug", "net10.0", "Agpu.Editor.Sdk.dll" ) ) ) args.Add( "-p:BuildProjectReferences=false" );

		var (code, output) = Run( args, slot.Dir );
		var ms = watch.ElapsedMilliseconds;
		if ( code != 0 ) return new( false, assembly, Errors( output, slot.Dir ), ms, "dotnet build" );

		slot.Inputs = null;
		slot.Inputs = Inputs( slot, inputsFile );
		slot.CompilerCache = null;
		if ( slot.Inputs != null ) assembly = Path.Combine( slot.Dir, "bin", "agpu", slot.Inputs.Assembly + ".dll" );
		if ( !File.Exists( assembly ) )
			return new( false, assembly, $"the build succeeded but {assembly} is missing (does the project import Agpu.Plugin.props?)", ms, "dotnet build" );
		Program.Log( $"{slot.Id}: built in {ms} ms (dotnet build)" );
		return new( true, assembly, "", ms, "dotnet build" );
	}

	/// <summary>The recorded compiler inputs, read again when the file changed (our own build, or an IDE's).</summary>
	static CompileInputs? Inputs( Slot slot, string inputsFile )
	{
		if ( !File.Exists( inputsFile ) ) return null;
		if ( slot.Inputs is { } have && have.File == inputsFile && have.Stamp == File.GetLastWriteTimeUtc( inputsFile ) ) return have;
		var inputs = CompileInputs.Read( inputsFile );
		// A fresh record (MSBuild just wrote it): note whether the sources it lists are exactly the default glob.
		if ( inputs is { HasGlobbed: false } ) inputs.MarkGlobbed( slot.Dir );
		return inputs;
	}

	static string? FindProject( Slot slot )
	{
		if ( (string?)slot.Manifest["project"] is { } named )
		{
			var path = Path.Combine( slot.Dir, named );
			return File.Exists( path ) ? path : null;
		}
		if ( !Directory.Exists( slot.Dir ) ) return null;
		var found = Directory.GetFiles( slot.Dir, "*.csproj" );
		if ( found.Length == 0 ) found = Directory.GetFiles( slot.Dir, "*.fsproj" );
		return found.Length == 1 ? found[0] : null;
	}

	/// <summary>A project file is newer than what the last MSBuild build recorded (or nothing was recorded): MSBuild has to run.</summary>
	static bool ProjectChanged( string dir, string inputsFile )
	{
		if ( !File.Exists( inputsFile ) ) return true;
		var recorded = File.GetLastWriteTimeUtc( inputsFile );
		foreach ( var file in Directory.EnumerateFiles( dir ) )
		{
			var name = Path.GetFileName( file );
			var ext = Path.GetExtension( file );
			var isProjectFile = ext is ".csproj" or ".fsproj" or ".props" or ".targets" || name is "packages.lock.json" or "nuget.config" or "NuGet.Config" or "global.json";
			if ( isProjectFile && File.GetLastWriteTimeUtc( file ) > recorded ) return true;
		}
		var props = Path.Combine( SdkDir, "Agpu.Plugin.props" );
		return File.Exists( props ) && File.GetLastWriteTimeUtc( props ) > recorded;
	}

	/// <summary>The built assembly is newer than every source file of the project.</summary>
	static bool IsFresh( string dir, string assembly )
	{
		if ( !File.Exists( assembly ) ) return false;
		var built = File.GetLastWriteTimeUtc( assembly );
		foreach ( var file in Directory.EnumerateFiles( dir, "*", SearchOption.AllDirectories ) )
		{
			var rel = Path.GetRelativePath( dir, file );
			if ( rel.StartsWith( "bin" + Path.DirectorySeparatorChar ) || rel.StartsWith( "obj" + Path.DirectorySeparatorChar ) ) continue;
			var ext = Path.GetExtension( file );
			if ( ext is ".cs" or ".fs" or ".resx" && File.GetLastWriteTimeUtc( file ) > built ) return false;
		}
		return true;
	}

	/// <summary>True once a build ran with the shared compiler (AGPU_DOTNET_BUILD_SERVER=1): that server outlives the build.</summary>
	static volatile bool UsedServer;

	/// <summary>
	/// When the host goes away: stop the compiler server our builds started, so nothing .NET outlives the editor. Only
	/// when we used one (by default every build runs with -nodeReuse:false and UseSharedCompilation=false, and source
	/// edits compile inside this process), and at most <paramref name="budget"/> long: host.shutdown must exit in 2 s.
	/// </summary>
	public static void StopServers( TimeSpan budget )
	{
		if ( !UsedServer ) return;
		UsedServer = false;
		try
		{
			var info = new ProcessStartInfo { FileName = Dotnet, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true };
			foreach ( var a in new[] { "build-server", "shutdown", "--msbuild", "--vbcscompiler" } ) info.ArgumentList.Add( a );
			info.Environment["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1";
			info.Environment["DOTNET_NOLOGO"] = "1";
			using var process = Process.Start( info )!;
			if ( !process.WaitForExit( (int)budget.TotalMilliseconds ) ) Program.Log( "build-server shutdown is still running; leaving it to finish" );
		}
		catch ( Exception e ) { Program.Log( $"build-server shutdown failed: {e.Message}" ); }
	}

	static (int code, string output) Run( List<string> args, string dir )
	{
		var info = new ProcessStartInfo { WorkingDirectory = dir, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true, UseShellExecute = false };
		// The team's build lock (CONTRACT.md): taken only when the environment names it, see README.md.
		if ( Environment.GetEnvironmentVariable( "AGPU_BUILD_LOCK" ) is { Length: > 0 } lockFile )
		{
			info.FileName = "lockf";
			info.ArgumentList.Add( "-k" );
			info.ArgumentList.Add( lockFile );
			info.ArgumentList.Add( Dotnet );
		}
		else info.FileName = Dotnet;
		foreach ( var a in args ) info.ArgumentList.Add( a );
		info.Environment["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1";
		info.Environment["DOTNET_NOLOGO"] = "1";
		info.Environment["AgpuSdk"] = SdkDir; // MSBuild reads it as the property the plugin's project imports the SDK from
		info.Environment["DOTNET_SKIP_FIRST_TIME_EXPERIENCE"] = "1";
		info.Environment["MSBUILDDISABLENODEREUSE"] = "1";
		info.Environment["DOTNET_CLI_UI_LANGUAGE"] = "en";
		using var process = Process.Start( info )!;
		process.StandardInput.Close();
		var err = process.StandardError.ReadToEndAsync();
		var output = process.StandardOutput.ReadToEnd();
		process.WaitForExit();
		return (process.ExitCode, output + err.Result);
	}

	/// <summary>The compiler's error lines, once each, with paths relative to the plugin.</summary>
	static string Errors( string output, string dir )
	{
		var seen = new List<string>();
		foreach ( var raw in output.Split( '\n' ) )
		{
			var line = raw.Trim();
			if ( !line.Contains( "error", StringComparison.OrdinalIgnoreCase ) ) continue;
			var at = line.LastIndexOf( " [", StringComparison.Ordinal ); // the trailing [project path]
			if ( at > 0 && line.EndsWith( ']' ) ) line = line[..at];
			line = line.Replace( dir + Path.DirectorySeparatorChar, "" );
			if ( !seen.Contains( line ) ) seen.Add( line );
			if ( seen.Count == 8 ) break;
		}
		return seen.Count > 0 ? string.Join( "\n", seen ) : output.Trim();
	}
}
