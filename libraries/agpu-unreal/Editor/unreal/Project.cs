using System.IO.Compression;
using System.Text.Json;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Versions;

/// <summary>One package of the source as the index keeps it.</summary>
public class PackageInfo
{
	public string Path { get; set; } = "";              // inside the source, '/' separators: Content/Props/SM_Crate.uasset
	public long Size { get; set; }
	public string Stamp { get; set; } = "";             // changes when the file does: the item's revision
	public string Class { get; set; } = "";             // the class of the asset it holds: SkeletalMesh, Texture2D...
	public bool Cooked { get; set; }
	public bool Thumbnail { get; set; }
	public List<string> Imports { get; set; } = [];     // the packages it references: /Game/Props/M_Wood
	public string? Error { get; set; }
}

public class ProjectIndex
{
	public int Version { get; set; } = Project.IndexVersion;
	public string Revision { get; set; } = "";
	public string Game { get; set; } = "";
	public List<PackageInfo> Packages { get; set; } = [];
}

/// <summary>
/// An Unreal project, content folder or a .zip of one, read in place. A folder is read from disk; a zip entry is
/// read straight out of the archive (a zip can be read at random), so nothing is unpacked to list or fetch.
/// The index (every package's class, references and whether it has a thumbnail) is made once by reading each
/// package's header with CUE4Parse and kept in the mount's cache folder.
/// </summary>
public sealed class Project : IDisposable
{
	public const int IndexVersion = 2;
	public readonly string Location;
	public readonly EGame Game;
	public ProjectIndex Index = new();
	readonly ZipArchive? _zip;
	readonly object _zipLock = new();
	readonly string? _folder;
	DefaultFileProvider? _cooked;                                     // cooked .pak / .utoc containers in the folder: UNTESTED (no sample)
	readonly Dictionary<string, PackageInfo> _byPath = new( StringComparer.OrdinalIgnoreCase );
	readonly Dictionary<string, string> _byGamePath = new( StringComparer.OrdinalIgnoreCase );   // /Game/A/B -> Content/A/B.uasset
	static readonly Lazy<DefaultFileProvider> Empty = new( () => MakeProvider( Directory.CreateDirectory( Path.Combine( Path.GetTempPath(), "agpu-unreal-provider" ) ).FullName, EGame.GAME_UE5_3 ) );

	public static DefaultFileProvider MakeProvider( string folder, EGame game )
	{
		var provider = new DefaultFileProvider( folder, SearchOption.AllDirectories, true, new VersionContainer( game ) );
		provider.Initialize();
		return provider;
	}

	public Project( string location, string? engine )
	{
		Location = location;
		if ( File.Exists( location ) && location.EndsWith( ".uproject", StringComparison.OrdinalIgnoreCase ) )
			location = System.IO.Path.GetDirectoryName( location )!;
		if ( Directory.Exists( location ) ) _folder = System.IO.Path.GetFullPath( location );
		else if ( File.Exists( location ) ) _zip = ZipFile.OpenRead( location );
		else throw new FileNotFoundException( $"no such folder or file: {location}" );
		Game = ParseGame( string.IsNullOrWhiteSpace( engine ) ? EngineOfProject() : engine );
	}

	/// <summary>
	/// A folder of cooked containers (a shipped game's Paks folder: .pak, or .utoc / .ucas IoStore) mounted through
	/// CUE4Parse. UNTESTED: this machine has no cooked content and none was downloaded. Encrypted containers need
	/// the AES key (option `aes`, hex), Oodle-compressed ones the user's Oodle library (option `oodle`); games with
	/// unversioned properties also need a mappings file, which is not wired. Cooked packages are listed; their import
	/// answers that cooked data is not converted yet.
	/// </summary>
	public bool MountCooked( string? aes, string? oodle )
	{
		if ( _folder == null ) return false;
		var containers = Directory.EnumerateFiles( _folder, "*.*", SearchOption.AllDirectories )
			.Any( f => f.EndsWith( ".pak", StringComparison.OrdinalIgnoreCase ) || f.EndsWith( ".utoc", StringComparison.OrdinalIgnoreCase ) );
		if ( !containers ) return false;
		if ( !string.IsNullOrWhiteSpace( oodle ) && File.Exists( oodle ) ) CUE4Parse.Compression.OodleHelper.Initialize( oodle );
		var provider = new DefaultFileProvider( _folder, SearchOption.AllDirectories, new VersionContainer( Game ), StringComparer.OrdinalIgnoreCase );
		provider.Initialize();
		var key = string.IsNullOrWhiteSpace( aes ) ? new CUE4Parse.Encryption.Aes.FAesKey( new byte[32], true ) : new CUE4Parse.Encryption.Aes.FAesKey( aes.Trim() );
		provider.SubmitKey( new CUE4Parse.UE4.Objects.Core.Misc.FGuid(), key );
		provider.PostMount();
		_cooked = provider;
		return true;
	}

	public void Dispose() => _zip?.Dispose();

	/// <summary>"5.3" -> GAME_UE5_3; anything unknown -> UE 5.3 (the version this was built against).</summary>
	public static EGame ParseGame( string? engine )
	{
		var text = (engine ?? "").Trim().Replace( "GAME_UE", "" ).Replace( '.', '_' );
		return Enum.TryParse<EGame>( "GAME_UE" + text, out var game ) ? game : EGame.GAME_UE5_3;
	}

	/// <summary>The EngineAssociation of the .uproject, when the source has one.</summary>
	string? EngineOfProject()
	{
		try
		{
			string? text = null;
			if ( _folder != null )
			{
				var file = Directory.EnumerateFiles( _folder, "*.uproject" ).FirstOrDefault();
				if ( file != null ) text = File.ReadAllText( file );
			}
			else
			{
				var entry = _zip!.Entries.FirstOrDefault( e => e.FullName.EndsWith( ".uproject", StringComparison.OrdinalIgnoreCase ) );
				if ( entry != null ) lock ( _zipLock ) { using var reader = new StreamReader( entry.Open() ); text = reader.ReadToEnd(); }
			}
			return text == null ? null : JsonDocument.Parse( text ).RootElement.TryGetProperty( "EngineAssociation", out var v ) ? v.GetString() : null;
		}
		catch { return null; }
	}

	/// <summary>(path, size, stamp) of every .uasset and .umap, without reading any.</summary>
	IEnumerable<(string path, long size, string stamp)> Files()
	{
		if ( _cooked != null )
		{
			foreach ( var (path, file) in _cooked.Files )
				if ( file.Extension is "uasset" or "umap" ) yield return (path, file.Size, $"{file.Size}-cooked");
			yield break;
		}
		if ( _folder != null )
		{
			foreach ( var file in Directory.EnumerateFiles( _folder, "*.*", SearchOption.AllDirectories ) )
			{
				if ( !file.EndsWith( ".uasset", StringComparison.OrdinalIgnoreCase ) && !file.EndsWith( ".umap", StringComparison.OrdinalIgnoreCase ) ) continue;
				var info = new FileInfo( file );
				yield return (System.IO.Path.GetRelativePath( _folder, file ).Replace( '\\', '/' ), info.Length, $"{info.Length}-{info.LastWriteTimeUtc.Ticks / 10_000_000}");
			}
		}
		else
		{
			foreach ( var entry in _zip!.Entries )
			{
				if ( !entry.FullName.EndsWith( ".uasset", StringComparison.OrdinalIgnoreCase ) && !entry.FullName.EndsWith( ".umap", StringComparison.OrdinalIgnoreCase ) ) continue;
				yield return (entry.FullName.Replace( '\\', '/' ), entry.Length, $"{entry.Length}-{entry.Crc32:x8}");
			}
		}
	}

	public byte[] Read( string path )
	{
		if ( _cooked != null ) return _cooked.SaveAsset( path );
		if ( _folder != null ) return File.ReadAllBytes( System.IO.Path.Combine( _folder, path ) );
		lock ( _zipLock )
		{
			var entry = _zip!.GetEntry( path ) ?? throw new FileNotFoundException( path );
			using var stream = entry.Open();
			var data = new byte[entry.Length];
			stream.ReadExactly( data );
			return data;
		}
	}

	public string SourceRevision()
	{
		if ( _folder != null )
		{
			long count = 0, newest = 0, bytes = 0;
			foreach ( var (_, size, stamp) in Files() ) { count++; bytes += size; newest = Math.Max( newest, long.Parse( stamp.Split( '-' )[1] ) ); }
			return $"{count}-{bytes}-{newest}";
		}
		var info = new FileInfo( Location );
		return $"{info.Length}-{info.LastWriteTimeUtc.Ticks / 10_000_000}";
	}

	/// <summary>A package from its bytes; only the header is read until an export is asked for.</summary>
	public Package Load( string path, byte[] data ) => new( System.IO.Path.GetFileNameWithoutExtension( path ), data, null, null, null, Empty.Value, true );

	public void BuildIndex( string cache, Action<int, int>? progress, CancellationToken cancel )
	{
		var file = System.IO.Path.Combine( cache, "index.json" );
		var revision = SourceRevision();
		try
		{
			var saved = JsonSerializer.Deserialize<ProjectIndex>( File.ReadAllText( file ) );
			if ( saved != null && saved.Version == IndexVersion && saved.Revision == revision && saved.Game == Game.ToString() ) { Index = saved; Remember(); return; }
		}
		catch { /* no index yet, or an old one */ }
		var files = Files().ToList();
		var index = new ProjectIndex { Revision = revision, Game = Game.ToString() };
		var done = 0;
		foreach ( var (path, size, stamp) in files )
		{
			cancel.ThrowIfCancellationRequested();
			if ( done++ % 64 == 0 ) progress?.Invoke( done, files.Count );
			var info = new PackageInfo { Path = path, Size = size, Stamp = stamp };
			if ( path.EndsWith( ".umap", StringComparison.OrdinalIgnoreCase ) ) info.Class = "World";     // a level: listed, never opened (they are large)
			else if ( _cooked != null )
			{
				info.Cooked = true;
				try { info.Class = _cooked.LoadPackage( path ).GetExports().FirstOrDefault()?.ExportType ?? ""; }
				catch ( Exception error ) { info.Error = $"{error.GetType().Name}: {error.Message.Split( '\n' )[0]}"; }
			}
			else
			{
				try
				{
					var package = Load( path, Read( path ) );
					var name = System.IO.Path.GetFileNameWithoutExtension( path );
					var main = package.ExportMap.FirstOrDefault( e => string.Equals( e.ObjectName.Text, name, StringComparison.OrdinalIgnoreCase ) )
						?? package.ExportMap.FirstOrDefault( e => e.IsAsset ) ?? package.ExportMap.FirstOrDefault();
					info.Class = main?.ClassName ?? "";
					info.Cooked = package.Summary.PackageFlags.HasFlag( CUE4Parse.UE4.Objects.UObject.EPackageFlags.PKG_FilterEditorOnly );
					info.Thumbnail = package.Summary.ThumbnailTableOffset > 0;
					info.Imports = package.ImportMap.Where( i => i.ClassName.Text == "Package" && i.ObjectName.Text.StartsWith( "/Game/" ) )
						.Select( i => i.ObjectName.Text ).Distinct().ToList();
				}
				catch ( Exception error ) { info.Error = $"{error.GetType().Name}: {error.Message.Split( '\n' )[0]}"; }
			}
			index.Packages.Add( info );
		}
		index.Packages.Sort( ( a, b ) => string.Compare( a.Path, b.Path, StringComparison.OrdinalIgnoreCase ) );
		Directory.CreateDirectory( cache );
		File.WriteAllText( file + ".tmp", JsonSerializer.Serialize( index ) );
		File.Move( file + ".tmp", file, true );
		Index = index;
		Remember();
	}

	void Remember()
	{
		_byPath.Clear();
		_byGamePath.Clear();
		foreach ( var package in Index.Packages )
		{
			_byPath[package.Path] = package;
			var at = package.Path.IndexOf( "Content/", StringComparison.OrdinalIgnoreCase );
			if ( at >= 0 ) _byGamePath["/Game/" + package.Path[(at + 8)..package.Path.LastIndexOf( '.' )]] = package.Path;
		}
	}

	public PackageInfo? Find( string id ) => _byPath.GetValueOrDefault( id );

	/// <summary>The items a package references that are in this source, each once.</summary>
	public List<string> References( PackageInfo package ) =>
		package.Imports.Select( i => _byGamePath.GetValueOrDefault( i ) ).Where( p => p != null && p != package.Path ).Select( p => p! ).Distinct().ToList();

	/// <summary>
	/// The package's editor thumbnail and its extension ("png" or "jpg"), or null. The editor stores it in the header
	/// as (int32 width, int32 height, int32 size, bytes); a negative height means JPEG (UE 5 writes opaque previews of
	/// meshes and materials as JPEG, textures with alpha as PNG).
	/// </summary>
	public static (byte[] data, string extension)? ThumbnailOf( byte[] data, int headerSize )
	{
		var limit = Math.Min( data.Length - 16, Math.Max( headerSize, 0 ) + 16 );
		for ( var at = 12; at < limit; at++ )
		{
			var png = data[at] == 0x89 && data[at + 1] == 0x50 && data[at + 2] == 0x4E && data[at + 3] == 0x47;
			var jpg = data[at] == 0xFF && data[at + 1] == 0xD8 && data[at + 2] == 0xFF;
			if ( !png && !jpg ) continue;
			var width = BitConverter.ToInt32( data, at - 12 );
			var height = BitConverter.ToInt32( data, at - 8 );
			var size = BitConverter.ToInt32( data, at - 4 );
			if ( width <= 0 || width > 4096 || height == 0 || Math.Abs( height ) > 4096 || size <= 0 || at + (long)size > data.Length ) continue;
			if ( png && height > 0 ) return (data.AsSpan( at, size ).ToArray(), "png");
			if ( jpg && height < 0 && data[at + size - 2] == 0xFF && data[at + size - 1] == 0xD9 ) return (data.AsSpan( at, size ).ToArray(), "jpg");
		}
		return null;
	}

	/// <summary>The PNG stream that starts at `start`, by walking its chunks to IEND; null when it is not a whole PNG.</summary>
	public static byte[]? PngAt( byte[] data, int start )
	{
		var cursor = start + 8;
		while ( cursor + 12 <= data.Length )
		{
			var length = (data[cursor] << 24) | (data[cursor + 1] << 16) | (data[cursor + 2] << 8) | data[cursor + 3];
			var end = data[cursor + 4] == 'I' && data[cursor + 5] == 'E' && data[cursor + 6] == 'N' && data[cursor + 7] == 'D';
			if ( length < 0 || cursor + 12L + length > data.Length ) return null;
			cursor += 12 + length;
			if ( end ) return data.AsSpan( start, cursor - start ).ToArray();
		}
		return null;
	}
}
