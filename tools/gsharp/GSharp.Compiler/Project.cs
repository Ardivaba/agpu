using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace GSharp;

public enum Severity { Error, Warning }

/// <summary>
/// A message about a .gs (or generated) source position, printed as <c>file:line:col: error: message</c>. <paramref name="Length"/>
/// is the source span's length (for IDE squiggles); <paramref name="Id"/> is the C# diagnostic id when Roslyn reported it
/// (null for GPU#'s own rules).
/// </summary>
public sealed record GsDiagnostic( string File, int Line, int Column, Severity Severity, string Message, int Length = 0, string Id = null )
{
	public override string ToString()
	{
		var level = Severity == Severity.Error ? "error" : "warning";
		if ( string.IsNullOrEmpty( File ) ) return $"{level}: {Message}";
		return Column > 0 ? $"{File}:{Line}:{Column}: {level}: {Message}" : $"{File}:{Line}: {level}: {Message}";
	}
}

/// <summary>
/// One source file of the compilation. <paramref name="Root"/> is the code root it came from: null for the project's
/// own Code folder, a library's name for a file of a library's Code folder.
/// </summary>
public sealed record GsSource( string Path, string Shown, string Text, string Root = null );

/// <summary>An extra code root of a compilation: the Code folder of a library the project uses.</summary>
public sealed record GsRoot( string Name, string Dir );

/// <summary>
/// What a compilation needs: the .gs sources, the project's GLSL components (so .gs code can reference them), the
/// input actions (action name → JS key code) and the sound list (for compile-time string lookups).
/// </summary>
public sealed class GsProject
{
	/// <summary>The .gs files.</summary>
	public List<GsSource> Sources { get; } = new();

	/// <summary>.glsl component files of the same Code folder (their fields become C# declarations).</summary>
	public List<GsSource> GlslComponents { get; } = new();

	/// <summary>The .gsx files: GPU# with JSX (docs/gsx.md), lowered to GPU# before the compilation.</summary>
	public List<GsSource> GsxSources { get; } = new();

	/// <summary>The .css files of the Code folder: the rules the class, tag and id of a GSX element apply.</summary>
	public List<GsSource> Stylesheets { get; } = new();

	/// <summary>Input action name (case-insensitive) → JS key code.</summary>
	public Dictionary<string, int> Actions { get; } = new( StringComparer.OrdinalIgnoreCase );

	/// <summary>project.json sgpu.events.sounds, in order.</summary>
	public List<string> Sounds { get; } = new();
	/// <summary>
	/// The acoustic simulation's built-in materials, in the order of k_defs[] in src/audio/acoustics_materials.c: a
	/// material's index is its place here (tests/audio-lab checks the two lists agree).
	/// </summary>
	public static readonly string[] AcousticBuiltins =
	{
		"generic", "concrete", "brick", "stone", "plaster", "wood", "glass", "metal", "carpet", "curtain", "tile", "grass",
		"dirt", "water", "foliage", "asphalt", "fabric", "foam", "gravel", "snow", "sand", "open",
	};
	/// <summary>
	/// Acoustic material names by index (Acoustics.SetMaterial): the built-ins, then the keys of project.json
	/// sgpu.audio.materials that aren't built-in names, in file order (a key that is a built-in name overrides it in place).
	/// </summary>
	public List<string> AcousticMaterials { get; } = new( AcousticBuiltins );
	/// <summary>The names of project.json sgpu.scenes, in order: a scene's index is its place here (Scene.Load).</summary>
	public List<string> Scenes { get; } = new();

	/// <summary>project.json sgpu.ui.fonts, in order (UI font n + 1; 0 is the built-in font).</summary>
	public List<string> Fonts { get; } = new();

	/// <summary>
	/// Resolve component references to their instance once per assignment or parameter instead of on every member
	/// access (project.json <c>sgpu.gsharp.resolveReferences</c>, default true). False emits the per-access entity
	/// lookups of earlier versions: an A/B switch for the generated code, the values are the same either way.
	/// </summary>
	public bool ResolveReferences { get; set; } = true;
	/// <summary>
	/// Pure parameterless functions are evaluated once per graphics invocation and reused at every later call
	/// (Unit.Memoizable) — project.json <c>sgpu.gsharp.memoizeInvariants</c>, default true.
	/// </summary>
	public bool MemoizeInvariants { get; set; } = true;
	/// <summary>
	/// Memoizable static functions that read nothing view- or pass-specific are computed once per frame by a generated
	/// Prelude kernel into the type's frame constants, and graphics code loads them (Unit.FrameSlots) — project.json
	/// <c>sgpu.gsharp.frameInvariants</c>, default true (needs memoizeInvariants).
	/// </summary>
	public bool FrameInvariants { get; set; } = true;

	/// <summary>
	/// Frame-invariant expressions (FuncEmitter.Hoist.cs): maximal pure subexpressions of frame invariants become frame slots,
	/// and calls passing them are specialized — project.json <c>sgpu.gsharp.hoistExpressions</c>, default false (on the island
	/// it trims 0.4-1.3 % SASS from the big pixel programs but the larger Prelude kernels cost +0.27 ms; GSC_HOIST=1/0 overrides).
	/// </summary>
	public bool HoistExpressions { get; set; }

	/// <summary>
	/// <c>Loop.Rolled</c> / <c>[Rolled]</c> loops also hide their trip count from the driver (project.json
	/// <c>sgpu.gsharp.rolledLoops</c> = <c>"opaque"</c>; default <c>"hint"</c>: only <c>[[dont_unroll]]</c>): the bound reads a
	/// word of the component table that is always 0, so the loop can't be fully unrolled even where the driver ignores the hint.
	/// </summary>
	public bool OpaqueRolledLoops { get; set; }

	/// <summary>project.json <c>sgpu.net.mode</c> ("off", "rollback", "sync"): for networking diagnostics.</summary>
	public string NetMode { get; set; } = "off";

#if !GSHARP_ANALYZER
	/// <summary>
	/// Loads every .gs (and .glsl component) file under <paramref name="codeDir"/>. <paramref name="shownPrefix"/> is
	/// prepended to paths relative to codeDir in diagnostics and #line directives (e.g. "Code/").
	/// <paramref name="projectDir"/> (optional) holds project.json and ProjectSettings/Input.config.
	/// </summary>
	/// <remarks>
	/// <paramref name="roots"/>: the Code folders of the libraries the project uses, compiled together with codeDir.
	/// Null = read them from <c>&lt;projectDir&gt;/.sgpu/libraries.json</c> (written by the agpu resolver from agpu.json;
	/// no such file = no libraries); an empty list = none. A library file is shown by its full path in diagnostics.
	/// </remarks>
	public static GsProject Load( string codeDir, string shownPrefix, string projectDir, IReadOnlyList<GsRoot> roots = null )
	{
		var p = new GsProject();
		codeDir = Path.GetFullPath( codeDir );
		projectDir ??= Path.GetDirectoryName( codeDir );
		p.LoadRoot( codeDir, shownPrefix, null );
		foreach ( var root in roots ?? LibraryRoots( projectDir, p.LoadDiagnostics ) )
		{
			var dir = Path.GetFullPath( root.Dir );
			if ( SamePath( dir, codeDir ) ) continue;   // a library compiled as a project of its own
			if ( p.Roots.Any( r => SamePath( r.Dir, dir ) ) ) continue;
			if ( !Directory.Exists( dir ) )
			{
				p.LoadDiagnostics.Add( new GsDiagnostic( "", 0, 0, Severity.Error, $"the Code folder of library '{root.Name}' doesn't exist: {dir} (run `agpu resolve` in the project)" ) );
				continue;
			}
			p.Roots.Add( new GsRoot( root.Name, dir ) );
			p.LoadRoot( dir, dir.Replace( '\\', '/' ).TrimEnd( '/' ) + "/", root.Name );
		}

		p.LoadInputActions( projectDir );
		p.LoadSounds( projectDir );
		return p;
	}

	/// <summary>The libraries' code roots that were loaded besides the project's own Code folder.</summary>
	public List<GsRoot> Roots { get; } = new();

	/// <summary>What loading the sources found wrong (a missing library folder, a file kind a library can't hold).</summary>
	public List<GsDiagnostic> LoadDiagnostics { get; } = new();

	static bool SamePath( string a, string b ) => string.Equals( a.TrimEnd( '/', '\\' ), b.TrimEnd( '/', '\\' ),
		OperatingSystem.IsLinux() ? StringComparison.Ordinal : StringComparison.OrdinalIgnoreCase );

	void LoadRoot( string dir, string shownPrefix, string root )
	{
		if ( !Directory.Exists( dir ) ) return;
		foreach ( var file in Directory.EnumerateFiles( dir, "*.*", SearchOption.AllDirectories ).OrderBy( x => x, StringComparer.Ordinal ) )
		{
			var rel = Path.GetRelativePath( dir, file ).Replace( '\\', '/' );
			if ( rel.Split( '/' ).Any( s => s.StartsWith( '.' ) ) ) continue;
			var ext = Path.GetExtension( file );
			if ( ext.Equals( ".gs", StringComparison.OrdinalIgnoreCase ) )
				Sources.Add( new GsSource( file, shownPrefix + rel, File.ReadAllText( file ), root ) );
			else if ( ext.Equals( ".glsl", StringComparison.OrdinalIgnoreCase ) )
			{
				// the runtime finds hand-written GLSL components only in the project's own Code folder
				if ( root is null ) GlslComponents.Add( new GsSource( file, shownPrefix + rel, File.ReadAllText( file ) ) );
				else if ( GlslComponentScanner.Scan( File.ReadAllText( file ) ) is not null )
					LoadDiagnostics.Add( new GsDiagnostic( shownPrefix + rel, 1, 0, Severity.Warning, $"a GLSL component in library '{root}' is not loaded: a library's Code holds GPU# (.gs, .gsx, .css); write it in GPU# or copy the file into the project's Code" ) );
			}
			else if ( ext.Equals( ".gsx", StringComparison.OrdinalIgnoreCase ) )
				GsxSources.Add( new GsSource( file, shownPrefix + rel, File.ReadAllText( file ), root ) );
			else if ( ext.Equals( ".css", StringComparison.OrdinalIgnoreCase ) )
				Stylesheets.Add( new GsSource( file, shownPrefix + rel, File.ReadAllText( file ), root ) );
		}
	}

	/// <summary>
	/// The code roots <c>&lt;projectDir&gt;/.sgpu/libraries.json</c> lists (<c>{"libraries": [{"name", "code"}]}</c>,
	/// <c>code</c> null for a library without game code). No file: no libraries.
	/// </summary>
	public static List<GsRoot> LibraryRoots( string projectDir, List<GsDiagnostic> diagnostics = null )
	{
		var roots = new List<GsRoot>();
		if ( projectDir is null ) return roots;
		var path = Path.Combine( projectDir, ".sgpu", "libraries.json" );
		if ( !File.Exists( path ) ) return roots;
		if ( Json.Get( Json.Parse( File.ReadAllText( path ) ), "libraries" ) is not List<object> list )
		{
			diagnostics?.Add( new GsDiagnostic( "", 0, 0, Severity.Error, $"{path.Replace( '\\', '/' )} is not readable: run `agpu resolve` in the project" ) );
			return roots;
		}
		foreach ( var entry in list )
		{
			if ( Json.Get( entry, "name" ) is string name && Json.Get( entry, "code" ) is string code && code.Length > 0 )
				roots.Add( new GsRoot( name, code ) );
		}
		return roots;
	}

	void LoadInputActions( string projectDir )
	{
		foreach ( var (name, key) in DefaultActions ) Actions[name] = key;
		if ( projectDir is null ) return;

		// ProjectSettings/Input.config of the project (or of its parent, for a gpu/ subfolder)
		foreach ( var dir in new[] { projectDir, Path.GetDirectoryName( projectDir ) } )
		{
			if ( dir is null ) continue;
			var path = Path.Combine( dir, "ProjectSettings", "Input.config" );
			if ( !File.Exists( path ) ) continue;
			ApplyInputConfig( File.ReadAllText( path ) );
			break;
		}
	}

	void LoadSounds( string projectDir )
	{
		if ( projectDir is null ) return;
		var path = Path.Combine( projectDir, "project.json" );
		if ( File.Exists( path ) ) ApplyProjectJson( File.ReadAllText( path ) );
	}
#endif

	/// <summary>Adds the input actions of an Input.config (JSON) text to <see cref="Actions"/> (over the defaults).</summary>
	public void ApplyInputConfig( string text )
	{
		if ( Json.Get( Json.Parse( text ), "Actions" ) is not List<object> actions ) return;
		foreach ( var a in actions )
		{
			var name = Json.Get( a, "Name" ) as string;
			var code = Json.Get( a, "KeyboardCode" ) as string;
			if ( string.IsNullOrEmpty( name ) || string.IsNullOrEmpty( code ) ) continue;
			var key = KeyCode( code );
			if ( key > 0 ) Actions[name] = key;
		}
	}

	/// <summary>Reads the sound list (sgpu.events.sounds) of a project.json text into <see cref="Sounds"/>.</summary>
	public void ApplyProjectJson( string text )
	{
		var root = Json.Parse( text );
		if ( Json.Get( root, "sgpu", "gsharp", "resolveReferences" ) is bool resolve ) ResolveReferences = resolve;
		if ( Json.Get( root, "sgpu", "net", "mode" ) is string netMode ) NetMode = netMode;
		if ( Json.Get( root, "sgpu", "gsharp", "memoizeInvariants" ) is bool memoize ) MemoizeInvariants = memoize;
		if ( Json.Get( root, "sgpu", "gsharp", "frameInvariants" ) is bool frameInv ) FrameInvariants = frameInv;
		if ( Json.Get( root, "sgpu", "gsharp", "hoistExpressions" ) is bool hoist ) HoistExpressions = hoist;
		if ( Json.Get( root, "sgpu", "gsharp", "rolledLoops" ) is string rolled ) OpaqueRolledLoops = rolled == "opaque";
		if ( Json.Get( root, "sgpu", "scenes" ) is Dictionary<string, object> scenes )
			foreach ( var s in scenes ) Scenes.Add( s.Key );
		if ( Json.Get( root, "sgpu", "ui", "fonts" ) is List<object> fonts )
			foreach ( var f in fonts ) Fonts.Add( f as string ?? "" );
		if ( Json.Get( root, "sgpu", "audio", "materials" ) is Dictionary<string, object> materials )
			foreach ( var m in materials )
				if ( !AcousticMaterials.Contains( m.Key, StringComparer.OrdinalIgnoreCase ) ) AcousticMaterials.Add( m.Key );
		if ( Json.Get( root, "sgpu", "events", "sounds" ) is not List<object> sounds ) return;
		foreach ( var s in sounds ) Sounds.Add( s as string ?? "" );
	}

	/// <summary>s&amp;box's default input actions (used when the project has no Input.config, or lacks one).</summary>
	public static readonly (string Name, int Key)[] DefaultActions =
	{
		("Forward", 'W'), ("Backward", 'S'), ("Left", 'A'), ("Right", 'D'), ("Jump", 32), ("Run", 16), ("Walk", 18),
		("Duck", 17), ("Attack1", 1), ("Attack2", 2), ("Reload", 'R'), ("Use", 'E'), ("Flashlight", 'F'), ("Score", 9),
		("Menu", 'Q'), ("Chat", 13), ("Voice", 'V'), ("Drop", 'G'), ("View", 'C'),
		("Slot1", '1'), ("Slot2", '2'), ("Slot3", '3'), ("Slot4", '4'), ("Slot5", '5'), ("Slot6", '6'), ("Slot7", '7'),
		("Slot8", '8'), ("Slot9", '9'), ("Slot0", '0'),
	};

	/// <summary>An s&amp;box key name ("W", "space", "shift", "mouse1"...) as a JS key code, or 0.</summary>
	public static int KeyCode( string name )
	{
		if ( string.IsNullOrEmpty( name ) ) return 0;
		var n = name.Trim().ToLowerInvariant();
		if ( n.Length == 1 && n[0] is >= 'a' and <= 'z' ) return char.ToUpperInvariant( n[0] );
		if ( n.Length == 1 && n[0] is >= '0' and <= '9' ) return n[0];
		if ( n.Length >= 2 && n[0] == 'f' && int.TryParse( n[1..], NumberStyles.Integer, CultureInfo.InvariantCulture, out var f ) && f is >= 1 and <= 24 ) return 111 + f;
		if ( n.StartsWith( "kp_" ) && n.Length == 4 && n[3] is >= '0' and <= '9' ) return 96 + (n[3] - '0');
		return n switch
		{
			"space" => 32,
			"shift" or "lshift" or "rshift" => 16,
			"ctrl" or "control" or "lctrl" or "rctrl" => 17,
			"alt" or "lalt" or "ralt" => 18,
			"enter" or "return" => 13,
			"tab" => 9,
			"escape" or "esc" => 27,
			"backspace" => 8,
			"capslock" => 20,
			"mouse1" or "mouseleft" => 1,
			"mouse2" or "mouseright" => 2,
			"mouse3" or "mousemiddle" => 4,
			"up" or "uparrow" => 38,
			"down" or "downarrow" => 40,
			"left" or "leftarrow" => 37,
			"right" or "rightarrow" => 39,
			"delete" or "del" => 46,
			"insert" or "ins" => 45,
			"home" => 36,
			"end" => 35,
			"pgup" or "pageup" => 33,
			"pgdn" or "pagedown" => 34,
			"semicolon" => 186,
			"comma" => 188,
			"period" => 190,
			"slash" => 191,
			"minus" => 189,
			"equals" => 187,
			"lbracket" => 219,
			"rbracket" => 221,
			"backslash" => 220,
			"apostrophe" => 222,
			"backquote" or "tilde" => 192,
			"pause" => 19,
			_ => 0,
		};
	}

	/// <summary>FNV-1a 32 of a string's UTF-8 bytes (the clip-name hash sgAnimFindClip takes).</summary>
	public static uint Fnv1a( string s )
	{
		uint h = 2166136261;
		foreach ( var b in Encoding.UTF8.GetBytes( s ) ) { h ^= b; h *= 16777619; }
		return h;
	}

	/// <summary>A stable hash of every input that affects the output (the native module's cache key matches this).</summary>
#if !GSHARP_ANALYZER
	public string Hash()
	{
		var sb = new StringBuilder();
		foreach ( var s in Sources ) sb.Append( s.Shown ).Append( '\0' ).Append( s.Text ).Append( '\0' );
		foreach ( var s in GlslComponents ) sb.Append( s.Shown ).Append( '\0' ).Append( s.Text ).Append( '\0' );
		foreach ( var s in GsxSources ) sb.Append( s.Shown ).Append( '\0' ).Append( s.Text ).Append( '\0' );
		foreach ( var s in Stylesheets ) sb.Append( s.Shown ).Append( '\0' ).Append( s.Text ).Append( '\0' );
		foreach ( var a in Actions.OrderBy( x => x.Key, StringComparer.OrdinalIgnoreCase ) ) sb.Append( a.Key ).Append( '=' ).Append( a.Value ).Append( ';' );
		foreach ( var s in Sounds ) sb.Append( s ).Append( ';' );
		foreach ( var s in Scenes ) sb.Append( "scene:" ).Append( s ).Append( ';' );
		foreach ( var f in Fonts ) sb.Append( "font:" ).Append( f ).Append( ';' );
		foreach ( var m in AcousticMaterials.Skip( AcousticBuiltins.Length ) ) sb.Append( "acoustic:" ).Append( m ).Append( ';' );
		return Convert.ToHexString( System.Security.Cryptography.SHA256.HashData( Encoding.UTF8.GetBytes( sb.ToString() ) ) )[..16].ToLowerInvariant();
	}
#endif
}

/// <summary>
/// Minimal reader of a GLSL component file's field declarations (<c>[Property, ...] type Name = ...;</c>), enough to
/// declare it to C# for interop. The native parser stays the authority on GLSL components.
/// </summary>
public static class GlslComponentScanner
{
	static readonly Regex Field = new( @"^\s*\[(?<attrs>[^\]]*)\]\s*(?<type>[A-Za-z_][A-Za-z0-9_]*)\s+(?<name>[A-Za-z_][A-Za-z0-9_]*)\s*(?<arr>\[\s*\d+\s*\])?", RegexOptions.Multiline | RegexOptions.Compiled );
	static readonly Regex Lifecycle = new( @"\bvoid\s+(OnStart|OnUpdate|OnFixedUpdate|OnDestroy)\s*\(|\bbool\s+OnRenderPixel\s*\(", RegexOptions.Compiled );

	public sealed record ScannedField( string Name, string GlslType, int ArrayLength, string Kind );

	/// <summary>A [Message]/[Rpc(...)] function of a GLSL component: its attribute text and parameters (GLSL type, name).</summary>
	public sealed record ScannedMessage( string Name, string Attribute, List<(string Type, string Name)> Params );

	static readonly Regex Message = new( @"\[\s*(?<attr>Message|Rpc[^\]]*)\]\s*void\s+(?<name>[A-Za-z_][A-Za-z0-9_]*)\s*\((?<params>[^)]*)\)", RegexOptions.Compiled );

	/// <summary>The [Message]/[Rpc] functions of a component file (other components send them with T_Send_Name).</summary>
	public static List<ScannedMessage> ScanMessages( string text )
	{
		var list = new List<ScannedMessage>();
		foreach ( Match m in Message.Matches( StripComments( text ) ) )
		{
			var ps = new List<(string, string)>();
			foreach ( var part in m.Groups["params"].Value.Split( ',' ) )
			{
				var words = part.Trim().Split( ' ', StringSplitOptions.RemoveEmptyEntries );
				if ( words.Length < 2 ) continue;
				ps.Add( (words[^2], words[^1]) );
			}
			list.Add( new ScannedMessage( m.Groups["name"].Value, m.Groups["attr"].Value.Trim(), ps ) );
		}
		return list;
	}

	/// <summary>The fields of a component file, or null when the file isn't a component (a shared include).</summary>
	public static List<ScannedField> Scan( string text )
	{
		var fields = new List<ScannedField>();
		foreach ( Match m in Field.Matches( StripComments( text ) ) )
		{
			var attrs = m.Groups["attrs"].Value;
			string kind = Regex.IsMatch( attrs, @"\bProperty\b" ) ? "Property" : Regex.IsMatch( attrs, @"\bState\b" ) ? "State" : Regex.IsMatch( attrs, @"\bLocal\b" ) ? "Local" : null;
			if ( kind is null ) continue;
			var arr = m.Groups["arr"].Success ? int.Parse( m.Groups["arr"].Value.Trim( '[', ']', ' ' ), CultureInfo.InvariantCulture ) : 0;
			fields.Add( new ScannedField( m.Groups["name"].Value, m.Groups["type"].Value, arr, kind ) );
		}
		if ( fields.Count == 0 && !Lifecycle.IsMatch( text ) ) return null;
		return fields;
	}

	static string StripComments( string s )
	{
		s = Regex.Replace( s, @"/\*.*?\*/", m => new string( '\n', m.Value.Count( c => c == '\n' ) ), RegexOptions.Singleline );
		return Regex.Replace( s, @"//[^\n]*", "" );
	}

	/// <summary>C# type of a GLSL field type, or null.</summary>
	public static string CSharpType( string glsl ) => glsl switch
	{
		"float" => "float",
		"int" => "int",
		"uint" => "uint",
		"bool" => "bool",
		"vec2" => "Vector2",
		"vec3" => "Vector3",
		"vec4" => "Vector4",
		"ivec2" => "Vector2Int",
		"ivec3" => "Vector3Int",
		"Entity" => "GameObject",
		"Texture" => "Texture",
		"DataTexture" => "DataTexture",
		_ => null,
	};
}
